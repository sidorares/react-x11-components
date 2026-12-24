// Web Audio, as a page's scripts see it: an `AudioContext` and its nodes,
// their parameters and their automation, and a `MediaStreamAudioDestinationNode`
// whose track is a host source (`media-sources.ts`'s synth) that renders
// the oscillators and constant sources reaching it.
//
// **This function is source text**, as `installDom` is (`dom.ts`): the
// engine hands it to the context through `Function.prototype.toString()`,
// so it closes over nothing, and `installDom` calls it with what it reaches
// the host by.
//
// **Nothing is heard.** Core has no audio output, so a context's
// `destination` plays nowhere, and every node a context makes keeps the
// state Web Audio gives it — its parameters and their automation, its
// connections, a scheduled source's start, stop and `ended`. A realtime
// context processes nothing but what a destination's track renders; an
// `OfflineAudioContext` renders its graph (`renderQuantum`). That is the
// posture a page that feature-detects `AudioContext` is owed: the whole
// API, never a stub that throws, and silence where a browser with no
// speakers would have silence. `decodeAudioData` reads WAV and rejects
// anything else with the `EncodingError` a browser gives what it cannot
// decode.
//
// What a destination's track renders is worked out here, from the graph:
// each oscillator and constant source that reaches it through gains, at
// the values its parameters have, told to the host whenever the graph or
// a value changes and again at each automation event's time. Anything else
// on a path — a filter, a buffer source, a stream's source — is silence
// there, which is what the host is told it is.
//
// A media element source plays its element's audio where that is a WAV the
// page may read (`elementQuantum`): the realm fetches the resource again
// in the element's CORS mode, so another origin's that answers opaque is
// silence, and nothing of it reaches the realm.

/** What `installDom` hands this. */
export interface WebAudioDeps {
  call(op: string, a?: unknown, b?: unknown, c?: unknown, d?: unknown): unknown;
  DOMException: unknown;
  EventTarget: unknown;
  /** Sets a target's `on<type>` handler, which takes its place among
   *  its listeners as it is first set (HTML 8.1.8.1). */
  setHandler(target: unknown, type: string, value: unknown): void;
  Event: unknown;
  /** Dispatches an event the user agent fires. */
  fire(target: unknown, event: unknown): void;
  /** A timer the page cannot see or cancel. */
  setTimer(fn: () => void, ms: number): unknown;
  /** Milliseconds, the page's own clock. */
  now(): number;
  /** The page's `MediaStream`. */
  MediaStream: unknown;
  /** Makes a track over a host source (`mediastream.ts`'s internals). */
  track(
    kind: 'audio' | 'video',
    source: number,
    label: string,
    muted: boolean,
  ): unknown;
  isStream(value: unknown): boolean;
  isTrack(value: unknown): boolean;
  /** The host source a track is over, or -1 (`mediastream.ts`'s
   *  internals). */
  sourceOf?(track: unknown): number;
  /** Bytes from base64, as the host hands an analyser its samples. */
  bytesOfBase64?(text: string): Uint8Array;
  /** Whether the document's frame turns `media-playback-while-not-visible`
   *  off, asked once, and whether a frame around it is hidden now (`dom.ts`'s
   *  `mediaHeldHidden`, WICG's iframe media pausing). */
  mediaPolicy?(): boolean;
  mediaHidden?(): boolean;
  /** A context's `audioWorklet`, made the first time it is asked for, at
   *  its sample rate (`worklets.ts`); null where the realm has none. */
  audioWorklet?(sampleRate: number, quantum?: number): unknown;
  /** Whether an audio worklet's scope has registered a processor's name. */
  workletRegistered?(worklet: unknown, name: string): boolean;
  /** The parameter descriptors a processor of a name registered with. */
  workletParams?(
    worklet: unknown,
    name: string,
  ): {
    name: string;
    defaultValue: number;
    minValue: number;
    maxValue: number;
    automationRate: string;
  }[];
  /** A value serialized as a message is, a `DataCloneError` for what may
   *  not be (`dom.ts`'s `serializeClone`). */
  serialize?(value: unknown): string;
  /** A processor made for a node in its worklet's scope, with its options
   *  serialized and the context's frame: the node's end of the port the
   *  processor has, and `failed` called where its constructor throws
   *  (`worklets.ts`). */
  workletProcessor?(
    worklet: unknown,
    name: string,
    options: string,
    frame: number,
    failed: (message: string) => void,
  ): unknown;
  /** A quantum of the processor behind a node's port, its input as JSON
   *  (`worklet-scope.ts`'s `__process`), and what it answers. */
  workletProcess?(
    worklet: unknown,
    port: unknown,
    frame: number,
    given: string,
  ): string | null;
  /** The page's `ErrorEvent`, which a `processorerror` is. */
  ErrorEvent?: unknown;
  /** A media element's resource, fetched as the element is, by its
   *  `crossorigin`: null where it fails or is another origin's that the
   *  page may not read, which a `MediaElementAudioSourceNode` is silence
   *  for (Web Audio 1, 1.21). */
  mediaBytes?(element: unknown): Promise<ArrayBuffer | null>;
  /** The page's `MessageChannel`, whose port an `AudioWorkletNode` has. */
  MessageChannel?: unknown;
  /** The frame's document a frame window's own constructor is making a
   *  context for, or null for the realm's own (`dom.ts`'s
   *  `constructingIn`). */
  owner?(): unknown;
  /** Whether a frame's document is fully active all the way up (HTML
   *  7.3.3). */
  active?(doc: unknown): boolean;
}

export function installWebAudio(deps: WebAudioDeps): Record<string, unknown> {
  'use strict';
  type Any = any;
  const D: Any = deps;
  const call: Any = D.call;
  const DOMException: Any = D.DOMException;
  const EventTarget: Any = D.EventTarget;
  const setHandler: Any = D.setHandler;
  const Event: Any = D.Event;
  const fire: Any = D.fire;
  const setTimer: Any = D.setTimer;
  const now: () => number = D.now;
  const MediaStream: Any = D.MediaStream;

  const P: Any = Promise;
  const WM: Any = WeakMap;
  const wmGet: Any = WM.prototype.get;
  const wmSet: Any = WM.prototype.set;
  const apply: Any = Reflect.apply;
  const stringify: Any = JSON.stringify;
  const F32: Any = Float32Array;
  /** Whether an `ArrayBuffer` is detached: a view on one cannot be made. */
  const detached = (buffer: Any): boolean => {
    try {
      new U8(buffer);
      return false;
    } catch {
      return true;
    }
  };
  const objectTag: Any = Object.prototype.toString;
  /** Whether a view is on a `SharedArrayBuffer`, which a Web IDL buffer
   *  source without `[AllowShared]` refuses. */
  const sharedView = (view: Any): boolean =>
    apply(objectTag, view.buffer, []) === '[object SharedArrayBuffer]';
  const U8: Any = Uint8Array;
  const {
    floor,
    ceil,
    round,
    max,
    min,
    exp,
    pow,
    abs,
    cos,
    sin,
    log10,
    PI,
    fround,
    sqrt,
  } = Math;
  const TOKEN = Object.freeze(Object.create(null));
  /** The largest finite float, which an unbounded parameter is held to. */
  const FLT_MAX = 3.4028234663852886e38;

  const typeError = (message: string): Any => new TypeError(message);
  const rangeError = (message: string): Any => new RangeError(message);
  const domError = (message: string, name: string): Any =>
    new DOMException(message, name);
  const illegal = (): Any => typeError('Illegal invocation');
  const illegalConstructor = (): Any => typeError('Illegal constructor');

  const slots = new WM();
  const slotOf = (self: Any, tag: string): Any => {
    const s =
      self && typeof self === 'object' ? apply(wmGet, slots, [self]) : null;
    if (!s || !s[tag]) throw illegal();
    return s;
  };
  const isA = (v: Any, tag: string): boolean => {
    const s = v && typeof v === 'object' ? apply(wmGet, slots, [v]) : null;
    return !!s?.[tag];
  };

  /** An event handler IDL attribute, which the realm's `EventTarget`
   *  runs from `_handlers` as it dispatches. */
  const handler = (proto: Any, name: string): void => {
    const get = function (this: Any) {
      return this._handlers[name] ?? null;
    };
    const set = function (this: Any, fn: Any) {
      setHandler(
        this,
        name,
        typeof fn === 'function' || (typeof fn === 'object' && fn) ? fn : null,
      );
    };
    Object.defineProperty(get, 'name', { value: `get on${name}` });
    Object.defineProperty(set, 'name', { value: `set on${name}` });
    Object.defineProperty(proto, 'on' + name, {
      get,
      set,
      enumerable: true,
      configurable: true,
    });
  };
  /** Classes made Web IDL interfaces: their members enumerable, as IDL's
   *  are, and their objects' class strings their names. */
  const idl = (classes: Record<string, Any>): void => {
    for (const name of Object.getOwnPropertyNames(classes)) {
      const C = classes[name];
      for (const on of [C.prototype, C]) {
        for (const key of Object.getOwnPropertyNames(on)) {
          if (['constructor', 'prototype', 'length', 'name'].includes(key)) {
            continue;
          }
          const d = Object.getOwnPropertyDescriptor(on, key)!;
          if (d.enumerable || (!d.get && typeof d.value !== 'function')) {
            continue;
          }
          Object.defineProperty(on, key, { ...d, enumerable: true });
        }
      }
      Object.defineProperty(C.prototype, Symbol.toStringTag, {
        value: name,
        configurable: true,
      });
    }
  };
  /** A finite number, as Web IDL's `float` and `double` take one. */
  const finite = (v: Any, what: string): number => {
    const n = +v;
    if (n !== n || n === 1 / 0 || n === -1 / 0) {
      throw typeError(`The provided ${what} is non-finite.`);
    }
    return n;
  };
  /** A Web IDL `float`: a finite number, rounded to single precision, and
   *  a `TypeError` where it rounds past the largest float (Web IDL 3.2.5),
   *  as `2 * FLT_MAX` does. */
  const float = (v: Any, what = 'float value'): number => {
    const f = fround(finite(v, what));
    if (f === 1 / 0 || f === -1 / 0) {
      throw typeError(`The provided ${what} is outside the range of a float.`);
    }
    return f;
  };
  const enumOf = (v: Any, values: string[], what: string): string => {
    const s = String(v);
    if (!values.includes(s)) {
      throw typeError(
        `The provided value '${s}' is not a valid enum value of type ${what}.`,
      );
    }
    return s;
  };
  const dict = (v: Any, what: string): Any => {
    if (v === undefined || v === null) return {};
    if (typeof v !== 'object' && typeof v !== 'function') {
      throw typeError(`The provided value is not of type '${what}'.`);
    }
    return v;
  };
  const contextOf = (v: Any, what: string): Any => {
    if (!isA(v, 'context')) {
      throw typeError(
        `Failed to construct '${what}': parameter 1 is not of type 'BaseAudioContext'.`,
      );
    }
    return apply(wmGet, slots, [v]);
  };

  // --- the clock -------------------------------------------------------------------

  /** A context's time, in render quanta (`renderQuantumSize`), while it runs: a
   *  device's on the wall clock, and an offline one's where its render has
   *  got to, which no clock moves. */
  const timeOf = (c: Any): number => {
    if (!c.realtime || c.state !== 'running') return c.time;
    const elapsed = (now() - c.since) / 1000;
    const frames = floor((elapsed * c.sampleRate) / c.quantum) * c.quantum;
    return c.time + frames / c.sampleRate;
  };
  /** Stops or starts a context's clock where its state changes, and tells
   *  `statechange` a task later (Web Audio 1, 1.2.3), so a promise its
   *  change resolves settles first. */
  const setState = (c: Any, state: string, told = true): void => {
    if (c.state === state) return;
    c.time = timeOf(c);
    c.since = now();
    c.state = state;
    if (told) setTimer(() => fire(c.self, new Event('statechange')), 0);
    for (const node of c.scheduled) scheduleEnd(node);
    renderAll(c);
    if (c.realtime && state === 'running') realtimePump(c);
  };
  /** Whether a context is closed, or will be once a `close()` asked for is
   *  done (its control thread state, Web Audio 1, 1.2.3). */
  const closing = (c: Any): boolean =>
    c.state === 'closed' || c.control === 'closed';

  /** Whether the document's media is held now: its frame's policy turns
   *  `media-playback-while-not-visible` off, and a frame around it is not
   *  rendered. */
  const heldHidden = (): boolean => !!D.mediaPolicy?.() && !!D.mediaHidden?.();
  /** A context under that policy follows its frame (WICG's iframe media
   *  pausing, Chrome's `interrupted` state): one that runs is interrupted
   *  while the frame is hidden, and runs again as it shows. Asked a tenth
   *  of a second at a time, and only where the policy holds, which is
   *  rare, until the context closes. */
  const watchHidden = (c: Any): void => {
    if (!D.mediaPolicy?.()) return;
    const look = (): void => {
      if (c.state === 'closed' || c.control === 'closed') return;
      const hidden = !!D.mediaHidden?.();
      if (hidden && c.state === 'running') setState(c, 'interrupted');
      else if (!hidden && c.state === 'interrupted' && !c.suspendedByPage) {
        setState(c, 'running');
      }
      setTimer(look, 100);
    };
    setTimer(look, 100);
  };

  // --- its document ------------------------------------------------------------------

  /** Whether a context's document is fully active (HTML 7.3.3): the realm's
   *  own here always, a frame's while its frame shows it, all the way up.
   *  A context of one that is not is closed, for good, as a browser closes
   *  a discarded document's, and tells nobody, its document being gone; so
   *  `state` reads `closed` straight after the frame is taken out. */
  const live = (c: Any): boolean => {
    if (!c.owner || D.active?.(c.owner) !== false) return true;
    if (c.state !== 'closed') setState(c, 'closed', false);
    return false;
  };
  const notFullyActive = (): Any =>
    domError('The document is not fully active.', 'InvalidStateError');
  /** The frame's document a frame window's own constructor makes a context
   *  for, which may be one no longer fully active already (Web Audio 1,
   *  1.2.2 and 1.3.1, step 1). */
  const ownerDocument = (): Any => {
    const owner = D.owner?.() ?? null;
    if (owner && D.active?.(owner) === false) throw notFullyActive();
    return owner;
  };

  // --- parameters --------------------------------------------------------------------

  interface ParamEvent {
    kind: 'set' | 'linear' | 'exponential' | 'target' | 'curve';
    time: number;
    value: number;
    timeConstant?: number;
    curve?: number[];
    duration?: number;
  }

  /** A parameter's value at a time, from its automation (Web Audio 1.6.1.3). */
  const valueAt = (p: Any, t: number): number =>
    min(p.maxValue, max(p.minValue, automatedAt(p, t)));
  /** What its automation comes to at a time, before its inputs are added and
   *  the sum is held to its nominal range. */
  const automatedAt = (p: Any, t: number): number => {
    let value = p.intrinsic;
    let prev: ParamEvent | null = null;
    let prevValue = value;
    for (let i = 0; i < p.events.length; i++) {
      const e: ParamEvent = p.events[i];
      if (e.time > t) {
        // a ramp reaching past `t` is under way at `t`
        if (e.kind === 'linear' || e.kind === 'exponential') {
          const t0 = prev ? prev.time : 0;
          const v0 = prevValue;
          if (t >= t0 && e.time > t0) {
            const f = (t - t0) / (e.time - t0);
            value =
              e.kind === 'linear'
                ? v0 + fround((e.value - v0) * f)
                : v0 === 0 || v0 * e.value < 0
                  ? v0
                  : v0 * pow(e.value / v0, f);
          }
        }
        break;
      }
      if (e.kind === 'set' || e.kind === 'linear' || e.kind === 'exponential') {
        value = e.value;
      } else if (e.kind === 'target') {
        const next = p.events[i + 1];
        const until = next && next.time <= t ? next.time : t;
        value =
          e.value +
          (prevValue - e.value) *
            exp(-(until - e.time) / (e.timeConstant || 1e-9));
      } else if (e.kind === 'curve') {
        const curve = e.curve!;
        const end = e.time + e.duration!;
        if (t >= end) value = curve[curve.length - 1];
        else {
          const k = ((t - e.time) / e.duration!) * (curve.length - 1);
          const i0 = floor(k);
          value =
            curve[i0] +
            (curve[min(i0 + 1, curve.length - 1)] - curve[i0]) * (k - i0);
        }
      }
      prev = e;
      prevValue = value;
    }
    return value;
  };

  /** An event at a time inside a value curve's interval, its start
   *  included, is refused (Web Audio 1, 1.6.2): the curve holds the
   *  parameter from its start to its end, and nothing is scheduled in
   *  between. A curve added over an event at its own start is not, which
   *  is `setValueCurveAtTime`'s own check. */
  const outsideCurves = (p: Any, t: number): void => {
    for (const e of p.events) {
      if (e.kind === 'curve' && t >= e.time && t < e.time + e.duration) {
        throw domError(
          `An event at ${t} falls inside a value curve from ${e.time} to ${e.time + e.duration}.`,
          'NotSupportedError',
        );
      }
    }
  };
  /** A start time, or the context's time where it has gone by. */
  const past = (p: Any, t: number): number =>
    p.owner ? max(t, timeOf(p.owner.context)) : t;
  const insertEvent = (p: Any, e: ParamEvent): void => {
    const at = p.events.findIndex((x: ParamEvent) => x.time > e.time);
    if (at < 0) p.events.push(e);
    else p.events.splice(at, 0, e);
    p.owner && graphChanged(p.owner.context);
    // the destinations are told again when it comes, as their values move
    const c = p.owner?.context;
    if (c) {
      const due = (e.time - timeOf(c)) * 1000;
      if (due > 0) setTimer(() => graphChanged(c), due);
    }
  };

  class AudioParam {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw illegalConstructor();
    }
    get value(): number {
      const p = slotOf(this, 'param');
      return fround(valueAt(p, timeOf(p.owner.context)));
    }
    set value(v: Any) {
      const p = slotOf(this, 'param');
      const n = float(v);
      p.intrinsic = n;
      // as setValueAtTime(value, currentTime) (Web Audio 1.6.2)
      const t = timeOf(p.owner.context);
      outsideCurves(p, t);
      p.events = p.events.filter(
        (e: ParamEvent) => e.time !== t || e.kind !== 'set',
      );
      insertEvent(p, { kind: 'set', time: t, value: n });
    }
    // each a `float` (Web Audio 1, 1.6.1), as what it is made with is a
    // number another interface works out, a biquad's `gain` range among them
    get defaultValue(): number {
      return fround(slotOf(this, 'param').defaultValue);
    }
    get minValue(): number {
      return fround(slotOf(this, 'param').minValue);
    }
    get maxValue(): number {
      return fround(slotOf(this, 'param').maxValue);
    }
    get automationRate(): string {
      return slotOf(this, 'param').rate;
    }
    set automationRate(v: Any) {
      const p = slotOf(this, 'param');
      const rate = enumOf(v, ['a-rate', 'k-rate'], 'AutomationRate');
      if (p.fixedRate && rate !== p.rate) {
        throw domError(
          'This parameter’s automation rate cannot change.',
          'InvalidStateError',
        );
      }
      p.rate = rate;
    }
    setValueAtTime(value: Any, startTime: Any): Any {
      const p = slotOf(this, 'param');
      const v = float(value);
      const t = finite(startTime, 'double value');
      if (t < 0) throw rangeError('startTime must not be negative.');
      // a time gone by is now (Web Audio 1, 1.6.2)
      outsideCurves(p, past(p, t));
      insertEvent(p, { kind: 'set', time: past(p, t), value: v });
      return this;
    }
    linearRampToValueAtTime(value: Any, endTime: Any): Any {
      const p = slotOf(this, 'param');
      const v = float(value);
      const t = finite(endTime, 'double value');
      if (t < 0) throw rangeError('endTime must not be negative.');
      // an end gone by is now, as a start is (Web Audio 1, 1.6.2)
      outsideCurves(p, past(p, t));
      insertEvent(p, { kind: 'linear', time: past(p, t), value: v });
      return this;
    }
    exponentialRampToValueAtTime(value: Any, endTime: Any): Any {
      const p = slotOf(this, 'param');
      const v = float(value);
      const t = finite(endTime, 'double value');
      if (v === 0) throw rangeError('An exponential ramp cannot reach 0.');
      if (t < 0) throw rangeError('endTime must not be negative.');
      outsideCurves(p, past(p, t));
      insertEvent(p, { kind: 'exponential', time: past(p, t), value: v });
      return this;
    }
    setTargetAtTime(target: Any, startTime: Any, timeConstant: Any): Any {
      const p = slotOf(this, 'param');
      const v = float(target);
      const t = finite(startTime, 'double value');
      const k = float(timeConstant);
      if (t < 0) throw rangeError('startTime must not be negative.');
      if (k < 0) throw rangeError('timeConstant must not be negative.');
      outsideCurves(p, past(p, t));
      insertEvent(p, {
        kind: 'target',
        time: past(p, t),
        value: v,
        timeConstant: k,
      });
      return this;
    }
    setValueCurveAtTime(values: Any, startTime: Any, duration: Any): Any {
      const p = slotOf(this, 'param');
      if (!values || typeof values[Symbol.iterator] !== 'function') {
        throw typeError('The provided values are not a sequence.');
      }
      const curve = [...values].map((x: Any) => float(x));
      const t = finite(startTime, 'double value');
      const d = finite(duration, 'double value');
      if (curve.length < 2) {
        throw domError(
          'A curve needs at least two values.',
          'InvalidStateError',
        );
      }
      if (t < 0) throw rangeError('startTime must not be negative.');
      if (d <= 0) throw rangeError('duration must be positive.');
      const start = past(p, t);
      const end = start + d;
      // nor does a curve meet another curve's interval
      if (
        p.events.some(
          (e: ParamEvent) =>
            (e.time > start && e.time < end) ||
            (e.kind === 'curve' &&
              start < e.time + (e as Any).duration &&
              e.time < end),
        )
      ) {
        throw domError(
          'The curve overlaps an event already scheduled.',
          'NotSupportedError',
        );
      }
      insertEvent(p, {
        kind: 'curve',
        time: start,
        value: curve[curve.length - 1],
        curve,
        duration: d,
      });
      return this;
    }
    cancelScheduledValues(cancelTime: Any): Any {
      const p = slotOf(this, 'param');
      const t = finite(cancelTime, 'double value');
      if (t < 0) throw rangeError('cancelTime must not be negative.');
      // what starts at it or after goes, and a curve it falls inside too
      // (Web Audio 1, 1.6.2)
      p.events = p.events.filter(
        (e: ParamEvent) =>
          e.time < t &&
          !(e.kind === 'curve' && e.time + (e as Any).duration > t),
      );
      graphChanged(p.owner.context);
      return this;
    }
    cancelAndHoldAtTime(cancelTime: Any): Any {
      const p = slotOf(this, 'param');
      const t = finite(cancelTime, 'double value');
      if (t < 0) throw rangeError('cancelTime must not be negative.');
      // what starts at it or after goes (Web Audio 1, 1.6.2); a ramp under
      // way at it ends there, at the value it has there, as a ramp of its
      // kind, and else the value the events kept come to is held
      const kept = p.events.filter((e: ParamEvent) => e.time < t);
      const next = p.events.find((e: ParamEvent) => e.time >= t);
      const ramp =
        next && (next.kind === 'linear' || next.kind === 'exponential')
          ? next.kind
          : null;
      let held: number;
      if (ramp) held = valueAt(p, t);
      else {
        const all = p.events;
        p.events = kept;
        held = valueAt(p, t);
        p.events = all;
      }
      p.events = kept;
      // a parameter's value is a float, and so is what it holds
      p.events.push({ kind: ramp ?? 'set', time: t, value: fround(held) });
      graphChanged(p.owner.context);
      return this;
    }
  }

  const param = (
    owner: Any,
    value: number,
    minValue = -FLT_MAX,
    maxValue = FLT_MAX,
    rate = 'a-rate',
    fixedRate = false,
  ): Any => {
    const self = new AudioParam(TOKEN);
    apply(wmSet, slots, [
      self,
      {
        param: true,
        owner,
        intrinsic: value,
        defaultValue: value,
        minValue,
        maxValue,
        rate,
        fixedRate,
        events: [] as ParamEvent[],
      },
    ]);
    return self;
  };
  const paramSlot = (p: Any): Any => apply(wmGet, slots, [p]);
  /**
   * An `AudioBuffer`'s content acquired (Web Audio 1, 1.4, "acquire the
   * content"): a copy of each channel, which nothing the page does to the
   * buffer after reaches; none at all where a channel's data was
   * detached, as a transfer of it does, which is silence. The buffer then
   * holds the content in new arrays, so what is written through the ones
   * `getChannelData` handed out before reaches neither it nor the node.
   * Those are left whole, as Chromium leaves them, since a page reads its
   * own arrays back after a source started.
   */
  const acquire = (buffer: Any): Any => {
    const b = apply(wmGet, slots, [buffer]);
    const channels: Any[] = [];
    for (const channel of b.channels) {
      if (channel.length !== b.length) return null;
      channels.push(new F32(channel));
    }
    for (let ch = 0; ch < b.channels.length; ch += 1) {
      b.channels[ch] = new F32(channels[ch]);
    }
    return { channels, length: b.length, sampleRate: b.sampleRate };
  };

  // --- nodes ------------------------------------------------------------------------

  interface NodeShape {
    inputs: number;
    outputs: number;
    channelCount: number;
    mode: string;
    interpretation: string;
    /** What its channel count, its mode and its interpretation may be set
     *  to, and the error for anything else (Web Audio 1, 1.5.4): the name
     *  of the error where it may not change from what it was made with,
     *  `maxCount` the most it may be and `maxError` the error past it, and
     *  `noMax` where its mode may not be `max` (a `NotSupportedError`). */
    countFixed?: string;
    maxCount?: number;
    maxError?: string;
    modeFixed?: string;
    noMax?: boolean;
    interpretationFixed?: string;
  }

  const MODES = ['max', 'clamped-max', 'explicit'];
  const INTERPRETATIONS = ['speakers', 'discrete'];
  /** A node's channel count set, as its rules have it. */
  const setCount = (n: Any, v: Any): void => {
    const count = +v >>> 0;
    const shape: NodeShape = n.shape;
    if (count === 0 || count > 32) {
      throw domError('channelCount must be from 1 to 32.', 'NotSupportedError');
    }
    if (shape.countFixed && count !== n.count) {
      throw domError(
        `This node’s channelCount is ${n.count} and cannot change.`,
        shape.countFixed,
      );
    }
    if (shape.maxCount && count > shape.maxCount) {
      throw domError(
        `This node’s channelCount is at most ${shape.maxCount}.`,
        shape.maxError ?? 'NotSupportedError',
      );
    }
    n.count = count;
  };
  /** A node's channel count mode set, a valid one, as its rules have it. */
  const setMode = (n: Any, mode: string): void => {
    const shape: NodeShape = n.shape;
    if (shape.modeFixed && mode !== n.mode) {
      throw domError(
        `This node’s channelCountMode is ${n.mode} and cannot change.`,
        shape.modeFixed,
      );
    }
    if (shape.noMax && mode === 'max') {
      throw domError(
        'This node’s channelCountMode cannot be max.',
        'NotSupportedError',
      );
    }
    n.mode = mode;
  };
  /** A node's channel interpretation set, a valid one. */
  const setInterpretation = (n: Any, interpretation: string): void => {
    const shape: NodeShape = n.shape;
    if (shape.interpretationFixed && interpretation !== n.interpretation) {
      throw domError(
        `This node’s channelInterpretation is ${n.interpretation} and cannot change.`,
        shape.interpretationFixed,
      );
    }
    n.interpretation = interpretation;
  };

  class AudioNode extends EventTarget {
    constructor(token: Any = undefined) {
      super();
      if (token !== TOKEN) throw illegalConstructor();
    }
    get context(): Any {
      return slotOf(this, 'node').context.self;
    }
    get numberOfInputs(): number {
      return slotOf(this, 'node').shape.inputs;
    }
    get numberOfOutputs(): number {
      return slotOf(this, 'node').shape.outputs;
    }
    get channelCount(): number {
      return slotOf(this, 'node').count;
    }
    set channelCount(v: Any) {
      setCount(slotOf(this, 'node'), v);
    }
    get channelCountMode(): string {
      return slotOf(this, 'node').mode;
    }
    set channelCountMode(v: Any) {
      const n = slotOf(this, 'node');
      const mode = String(v);
      // an invalid enum value is ignored, as a setter's is
      if (MODES.includes(mode)) setMode(n, mode);
    }
    get channelInterpretation(): string {
      return slotOf(this, 'node').interpretation;
    }
    set channelInterpretation(v: Any) {
      const n = slotOf(this, 'node');
      const interpretation = String(v);
      if (INTERPRETATIONS.includes(interpretation)) {
        setInterpretation(n, interpretation);
      }
    }
    connect(destination: Any, output: Any = 0, input: Any = 0): Any {
      const n = slotOf(this, 'node');
      const out = +output >>> 0;
      if (out >= n.shape.outputs) {
        throw domError('The output index is out of range.', 'IndexSizeError');
      }
      if (isA(destination, 'param')) {
        const p = paramSlot(destination);
        if (p.owner.context !== n.context) {
          throw domError(
            'The parameter is another context’s.',
            'InvalidAccessError',
          );
        }
        if (!n.connections.some((c: Any) => c.to === p && c.output === out)) {
          n.connections.push({ to: p, output: out, input: -1 });
        }
        // what a render reads the parameter's input from
        (p.inputs ??= new Set()).add(n);
        graphChanged(n.context);
        return undefined;
      }
      if (!isA(destination, 'node')) {
        throw typeError(
          "Failed to execute 'connect' on 'AudioNode': parameter 1 is not of type 'AudioNode'.",
        );
      }
      const d = apply(wmGet, slots, [destination]);
      if (d.context !== n.context) {
        throw domError('The node is another context’s.', 'InvalidAccessError');
      }
      const inp = +input >>> 0;
      if (inp >= d.shape.inputs) {
        throw domError('The input index is out of range.', 'IndexSizeError');
      }
      if (
        !n.connections.some(
          (c: Any) => c.to === d && c.output === out && c.input === inp,
        )
      ) {
        n.connections.push({ to: d, output: out, input: inp });
      }
      if (!n.ended) d.inputs.add(n);
      graphChanged(n.context);
      return destination;
    }
    disconnect(
      destinationOrOutput: Any = undefined,
      output: Any = undefined,
      input: Any = undefined,
    ): void {
      const n = slotOf(this, 'node');
      const before: Any[] = n.connections;
      if (destinationOrOutput === undefined) {
        n.connections = [];
      } else if (typeof destinationOrOutput === 'number') {
        const out = destinationOrOutput >>> 0;
        if (out >= n.shape.outputs) {
          throw domError('The output index is out of range.', 'IndexSizeError');
        }
        n.connections = n.connections.filter((c: Any) => c.output !== out);
      } else {
        const to =
          isA(destinationOrOutput, 'node') || isA(destinationOrOutput, 'param')
            ? apply(wmGet, slots, [destinationOrOutput])
            : null;
        if (!to)
          throw typeError(
            'The destination is not an AudioNode or an AudioParam.',
          );
        // an index out of range is that, before whether it is connected
        // (Web Audio 1, 1.5.3, disconnect)
        if (output !== undefined && +output >>> 0 >= n.shape.outputs) {
          throw domError('The output index is out of range.', 'IndexSizeError');
        }
        if (
          input !== undefined &&
          to.shape &&
          +input >>> 0 >= to.shape.inputs
        ) {
          throw domError('The input index is out of range.', 'IndexSizeError');
        }
        const matches = (c: Any) =>
          c.to === to &&
          (output === undefined || c.output === +output >>> 0) &&
          (input === undefined || c.input === +input >>> 0);
        if (!n.connections.some(matches)) {
          throw domError(
            'The node is not connected to it.',
            'InvalidAccessError',
          );
        }
        n.connections = n.connections.filter((c: Any) => !matches(c));
      }
      for (const link of before) {
        if (
          link.to.inputs &&
          !n.connections.some((c: Any) => c.to === link.to)
        ) {
          link.to.inputs.delete(n);
        }
      }
      graphChanged(n.context);
    }
  }

  /** A node of a context: its shape, and its connections out. */
  const makeNode = (
    self: Any,
    c: Any,
    shape: NodeShape,
    extra: Any = {},
  ): Any => {
    const n = {
      node: true,
      self,
      context: c,
      shape,
      count: shape.channelCount,
      mode: shape.mode,
      interpretation: shape.interpretation,
      connections: [] as Any[],
      /** The nodes connected to it, which a destination's graph is walked
       *  back over: a node nothing reaches is no one's to keep. */
      inputs: new Set<Any>(),
      ...extra,
    };
    apply(wmSet, slots, [self, n]);
    return n;
  };
  /** The channel options a node's constructor takes (Web Audio 1, 1.5.6):
   *  each through its attribute's rules, and an invalid enum value the
   *  dictionary's `TypeError`. */
  const channelOptions = (self: Any, o: Any): void => {
    const n = apply(wmGet, slots, [self]);
    if (o.channelCount !== undefined) setCount(n, o.channelCount);
    if (o.channelCountMode !== undefined) {
      setMode(n, enumOf(o.channelCountMode, MODES, 'ChannelCountMode'));
    }
    if (o.channelInterpretation !== undefined) {
      setInterpretation(
        n,
        enumOf(
          o.channelInterpretation,
          INTERPRETATIONS,
          'ChannelInterpretation',
        ),
      );
    }
  };
  const SHAPE = (
    inputs: number,
    outputs: number,
    count = 2,
    mode = 'max',
    more: Any = {},
  ): NodeShape => ({
    inputs,
    outputs,
    channelCount: count,
    mode,
    interpretation: 'speakers',
    ...more,
  });
  /** A node that takes at most stereo — a convolver, a compressor, a
   *  panner, a stereo panner: a count above 2, and the mode `max`, are
   *  each a `NotSupportedError` (Web Audio 1, 1.5.4). */
  const CLAMPED_TO_STEREO = { maxCount: 2, noMax: true };

  // --- scheduled sources -------------------------------------------------------------

  /** Fires `ended` at a source's end, once the context's clock gets there.
   *  An offline context renders on no clock, as fast as it can: what its
   *  render reaches ends with the render, in the order it ends
   *  (`endRendered`). A timer of its own raced the render's on the wall
   *  clock, and two sources the render passes in one quantum ended in the
   *  order their timers were armed rather than the order they stop. */
  const scheduleEnd = (n: Any): void => {
    const c = n.context;
    if (!c.realtime) return;
    if (n.ended || n.start === null || c.state !== 'running') return;
    const end = n.stop ?? n.natural?.();
    if (end === null || end === undefined) return;
    const due = (end - timeOf(c)) * 1000;
    const serial = ++n.serial;
    setTimer(
      () => {
        if (serial !== n.serial || n.ended || c.state !== 'running') return;
        if (timeOf(c) + 1e-9 < end) {
          scheduleEnd(n);
          return;
        }
        // and where the context renders what reaches it, once its render
        // has come to the end: a source a frame long ended at its time on
        // the clock before the pump rendered the quantum it plays in, and
        // a worklet it feeds heard none of it
        if (
          c.pumping &&
          c.frame !== undefined &&
          c.frame < end * c.sampleRate
        ) {
          setTimer(() => {
            n.serial += 1;
            scheduleEnd(n);
          }, 5);
          return;
        }
        endSource(n);
      },
      max(0, due),
    );
  };
  /** A source's end comes: it plays no more, and hears `ended`. */
  const endSource = (n: Any): void => {
    const c = n.context;
    n.ended = true;
    c.scheduled.delete(n);
    // what it was connected to no longer hears it, nor keeps it
    for (const link of n.connections) link.to.inputs?.delete(n);
    graphChanged(c);
    fire(n.self, new Event('ended'));
  };
  /** An offline context's render is done (`startRendering`): each source
   *  whose end it reached ends, ahead of `complete`, in the order the
   *  render came to each. Its sources have no timer of their own
   *  (`scheduleEnd`), so this is where they end. */
  const endRendered = (c: Any): void => {
    const reached: [Any, number][] = [];
    for (const n of c.scheduled) {
      if (n.ended || n.start === null) continue;
      const end = n.stop ?? n.natural?.();
      if (end !== null && end !== undefined && end <= c.time + 1e-9) {
        reached.push([n, end]);
      }
    }
    // in the order they ended, as the render came to each
    reached.sort((x, y) => x[1] - y[1]);
    for (const [n] of reached) {
      n.serial += 1;
      endSource(n);
    }
  };

  class AudioScheduledSourceNode extends AudioNode {
    start(when: Any = 0): void {
      const n = slotOf(this, 'scheduled');
      const t = finite(when, 'double value');
      if (n.start !== null) {
        throw domError('start() may be called only once.', 'InvalidStateError');
      }
      if (t < 0) throw rangeError('when must not be negative.');
      n.start = t;
      n.context.scheduled.add(n);
      scheduleEnd(n);
      graphChanged(n.context);
    }
    stop(when: Any = 0): void {
      const n = slotOf(this, 'scheduled');
      const t = finite(when, 'double value');
      if (n.start === null) {
        throw domError('stop() needs start() first.', 'InvalidStateError');
      }
      if (t < 0) throw rangeError('when must not be negative.');
      n.stop = max(t, n.start);
      scheduleEnd(n);
      graphChanged(n.context);
    }
  }
  handler(AudioScheduledSourceNode.prototype, 'ended');
  const scheduledExtra = () => ({
    scheduled: true,
    start: null,
    stop: null,
    ended: false,
    serial: 0,
  });

  const OSCILLATOR_TYPES = ['sine', 'square', 'sawtooth', 'triangle', 'custom'];

  class OscillatorNode extends AudioScheduledSourceNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'OscillatorNode');
      const o = dict(options, 'OscillatorOptions');
      // a PeriodicWave, which null is not (Web IDL's dictionary member)
      if (o.periodicWave !== undefined && !isA(o.periodicWave, 'wave')) {
        throw typeError(
          "Failed to read the 'periodicWave' property from 'OscillatorOptions': The provided value is not of type 'PeriodicWave'.",
        );
      }
      const type =
        o.type === undefined
          ? 'sine'
          : enumOf(o.type, OSCILLATOR_TYPES, 'OscillatorType');
      if (type === 'custom' && !o.periodicWave) {
        throw domError(
          'A custom oscillator needs a periodicWave.',
          'InvalidStateError',
        );
      }
      const nyquist = c.sampleRate / 2;
      const n = makeNode(this, c, SHAPE(0, 1), {
        ...scheduledExtra(),
        oscillator: true,
        type,
        wave: null,
      });
      n.frequency = param(
        n,
        o.frequency === undefined ? 440 : float(o.frequency),
        -nyquist,
        nyquist,
      );
      n.detune = param(
        n,
        o.detune === undefined ? 0 : float(o.detune),
        -153600,
        153600,
      );
      if (o.periodicWave) this.setPeriodicWave(o.periodicWave);
      channelOptions(this, o);
    }
    get type(): string {
      return slotOf(this, 'oscillator').type;
    }
    set type(v: Any) {
      const n = slotOf(this, 'oscillator');
      let type: string;
      try {
        type = enumOf(v, OSCILLATOR_TYPES, 'OscillatorType');
      } catch {
        return;
      }
      if (type === 'custom') {
        throw domError(
          'Use setPeriodicWave() for a custom oscillator.',
          'InvalidStateError',
        );
      }
      n.type = type;
      n.wave = null;
      graphChanged(n.context);
    }
    get frequency(): Any {
      return slotOf(this, 'oscillator').frequency;
    }
    get detune(): Any {
      return slotOf(this, 'oscillator').detune;
    }
    setPeriodicWave(wave: Any): void {
      const n = slotOf(this, 'oscillator');
      if (!isA(wave, 'wave')) {
        throw typeError(
          "Failed to execute 'setPeriodicWave' on 'OscillatorNode': parameter 1 is not of type 'PeriodicWave'.",
        );
      }
      n.type = 'custom';
      n.wave = apply(wmGet, slots, [wave]);
      graphChanged(n.context);
    }
  }

  class ConstantSourceNode extends AudioScheduledSourceNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'ConstantSourceNode');
      const o = dict(options, 'ConstantSourceOptions');
      const n = makeNode(this, c, SHAPE(0, 1), {
        ...scheduledExtra(),
        constant: true,
      });
      n.offset = param(n, o.offset === undefined ? 1 : float(o.offset));
    }
    get offset(): Any {
      return slotOf(this, 'constant').offset;
    }
  }

  class AudioBufferSourceNode extends AudioScheduledSourceNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'AudioBufferSourceNode');
      const o = dict(options, 'AudioBufferSourceOptions');
      const n = makeNode(this, c, SHAPE(0, 1), {
        ...scheduledExtra(),
        bufferSource: true,
        buffer: null,
        bufferSet: false,
        loop: !!o.loop,
        loopStart:
          o.loopStart === undefined ? 0 : finite(o.loopStart, 'double value'),
        loopEnd:
          o.loopEnd === undefined ? 0 : finite(o.loopEnd, 'double value'),
        offset: 0,
        length: null,
      });
      n.playbackRate = param(
        n,
        o.playbackRate === undefined ? 1 : float(o.playbackRate),
        -FLT_MAX,
        FLT_MAX,
        'k-rate',
        true,
      );
      n.detune = param(
        n,
        o.detune === undefined ? 0 : float(o.detune),
        -FLT_MAX,
        FLT_MAX,
        'k-rate',
        true,
      );
      // when a source with a buffer and no loop runs out of it, and one
      // started with none at the next quantum (`emptyEnd`)
      n.natural = () => {
        if (!n.buffer) return n.emptyEnd ?? null;
        if (n.loop) return null;
        const b = apply(wmGet, slots, [n.buffer]);
        const rate = abs(valueAt(paramSlot(n.playbackRate), timeOf(c))) || 1;
        const seconds = n.length ?? max(0, b.length / b.sampleRate - n.offset);
        return n.start + seconds / rate;
      };
      if (o.buffer !== undefined && o.buffer !== null) this.buffer = o.buffer;
    }
    get buffer(): Any {
      return slotOf(this, 'bufferSource').buffer;
    }
    set buffer(v: Any) {
      const n = slotOf(this, 'bufferSource');
      if (v !== null && !isA(v, 'audioBuffer')) {
        throw typeError("The provided value is not of type 'AudioBuffer'.");
      }
      if (v !== null && n.bufferSet) {
        throw domError('The buffer can be set only once.', 'InvalidStateError');
      }
      if (v !== null) n.bufferSet = true;
      n.buffer = v;
      if (n.start !== null) n.content = v === null ? null : acquire(v);
      scheduleEnd(n);
    }
    get playbackRate(): Any {
      return slotOf(this, 'bufferSource').playbackRate;
    }
    get detune(): Any {
      return slotOf(this, 'bufferSource').detune;
    }
    get loop(): boolean {
      return slotOf(this, 'bufferSource').loop;
    }
    set loop(v: Any) {
      const n = slotOf(this, 'bufferSource');
      n.loop = !!v;
      scheduleEnd(n);
    }
    get loopStart(): number {
      return slotOf(this, 'bufferSource').loopStart;
    }
    set loopStart(v: Any) {
      slotOf(this, 'bufferSource').loopStart = finite(v, 'double value');
    }
    get loopEnd(): number {
      return slotOf(this, 'bufferSource').loopEnd;
    }
    set loopEnd(v: Any) {
      slotOf(this, 'bufferSource').loopEnd = finite(v, 'double value');
    }
    override start(
      when: Any = 0,
      offset: Any = undefined,
      duration: Any = undefined,
    ): void {
      const n = slotOf(this, 'bufferSource');
      if (offset !== undefined) {
        const o = finite(offset, 'double value');
        if (o < 0) throw rangeError('offset must not be negative.');
        n.offset = o;
      }
      if (duration !== undefined) {
        const d = finite(duration, 'double value');
        if (d < 0) throw rangeError('duration must not be negative.');
        n.length = d;
      }
      super.start(when);
      if (n.buffer) n.content = acquire(n.buffer);
      // one started with no buffer has nothing to play, and ends at the
      // next quantum, whatever its start time, a buffer given it after
      // that going unplayed, as Chromium has it; one given before plays
      else {
        const c = n.context;
        n.emptyEnd = timeOf(c) + c.quantum / c.sampleRate;
        scheduleEnd(n);
      }
    }
  }

  class GainNode extends AudioNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'GainNode');
      const o = dict(options, 'GainOptions');
      const n = makeNode(this, c, SHAPE(1, 1), { gainNode: true });
      n.gain = param(n, o.gain === undefined ? 1 : float(o.gain));
      channelOptions(this, o);
    }
    get gain(): Any {
      return slotOf(this, 'gainNode').gain;
    }
  }

  class DelayNode extends AudioNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'DelayNode');
      const o = dict(options, 'DelayOptions');
      const maxDelay =
        o.maxDelayTime === undefined
          ? 1
          : finite(o.maxDelayTime, 'double value');
      if (maxDelay <= 0 || maxDelay >= 180) {
        throw domError(
          'maxDelayTime must be above 0 and below 180.',
          'NotSupportedError',
        );
      }
      const n = makeNode(this, c, SHAPE(1, 1), { delayNode: true });
      n.delayTime = param(
        n,
        o.delayTime === undefined ? 0 : float(o.delayTime),
        0,
        maxDelay,
      );
      channelOptions(this, o);
    }
    get delayTime(): Any {
      return slotOf(this, 'delayNode').delayTime;
    }
  }

  const BIQUAD_TYPES = [
    'lowpass',
    'highpass',
    'bandpass',
    'lowshelf',
    'highshelf',
    'peaking',
    'notch',
    'allpass',
  ];

  class BiquadFilterNode extends AudioNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'BiquadFilterNode');
      const o = dict(options, 'BiquadFilterOptions');
      const nyquist = c.sampleRate / 2;
      const n = makeNode(this, c, SHAPE(1, 1), {
        biquad: true,
        type:
          o.type === undefined
            ? 'lowpass'
            : enumOf(o.type, BIQUAD_TYPES, 'BiquadFilterType'),
      });
      n.frequency = param(
        n,
        o.frequency === undefined ? 350 : float(o.frequency),
        0,
        nyquist,
      );
      n.detune = param(
        n,
        o.detune === undefined ? 0 : float(o.detune),
        -153600,
        153600,
      );
      n.Q = param(n, o.Q === undefined ? 1 : float(o.Q));
      n.gain = param(
        n,
        o.gain === undefined ? 0 : float(o.gain),
        -FLT_MAX,
        // 40 log10 of the largest float, in floats (Web Audio 1, 1.13.2)
        40 * fround(log10(FLT_MAX)),
      );
      channelOptions(this, o);
    }
    get type(): string {
      return slotOf(this, 'biquad').type;
    }
    set type(v: Any) {
      try {
        slotOf(this, 'biquad').type = enumOf(
          v,
          BIQUAD_TYPES,
          'BiquadFilterType',
        );
      } catch {
        // ignored, as an invalid enum value's set is
      }
    }
    get frequency(): Any {
      return slotOf(this, 'biquad').frequency;
    }
    get detune(): Any {
      return slotOf(this, 'biquad').detune;
    }
    get Q(): Any {
      return slotOf(this, 'biquad').Q;
    }
    get gain(): Any {
      return slotOf(this, 'biquad').gain;
    }
    /** The filter's response at each frequency (Web Audio 1.13.6), from
     *  the Audio EQ Cookbook's coefficients, as a browser works it out. */
    getFrequencyResponse(
      frequencyHz: Any,
      magResponse: Any,
      phaseResponse: Any,
    ): void {
      const n = slotOf(this, 'biquad');
      for (const a of [frequencyHz, magResponse, phaseResponse]) {
        if (!(a instanceof F32))
          throw typeError('The arrays must be Float32Arrays.');
      }
      if (
        magResponse.length !== frequencyHz.length ||
        phaseResponse.length !== frequencyHz.length
      ) {
        throw domError(
          'The arrays must be of one length.',
          'InvalidAccessError',
        );
      }
      const t = timeOf(n.context);
      const fs = n.context.sampleRate;
      const f0 =
        valueAt(paramSlot(n.frequency), t) *
        pow(2, valueAt(paramSlot(n.detune), t) / 1200);
      const Q = valueAt(paramSlot(n.Q), t);
      const G = valueAt(paramSlot(n.gain), t);
      const A = pow(10, G / 40);
      const w0 = (2 * Math.PI * f0) / fs;
      const cw = Math.cos(w0);
      const sw = Math.sin(w0);
      const aQ = sw / (2 * (Q || 1e-9));
      const aQdB = sw / (2 * pow(10, Q / 20));
      const S = 1;
      const aS = (sw / 2) * Math.sqrt((A + 1 / A) * (1 / S - 1) + 2);
      let b0 = 1,
        b1 = 0,
        b2 = 0,
        a0 = 1,
        a1 = 0,
        a2 = 0;
      switch (n.type) {
        case 'lowpass':
          b0 = (1 - cw) / 2;
          b1 = 1 - cw;
          b2 = b0;
          a0 = 1 + aQdB;
          a1 = -2 * cw;
          a2 = 1 - aQdB;
          break;
        case 'highpass':
          b0 = (1 + cw) / 2;
          b1 = -(1 + cw);
          b2 = b0;
          a0 = 1 + aQdB;
          a1 = -2 * cw;
          a2 = 1 - aQdB;
          break;
        case 'bandpass':
          b0 = aQ;
          b1 = 0;
          b2 = -aQ;
          a0 = 1 + aQ;
          a1 = -2 * cw;
          a2 = 1 - aQ;
          break;
        case 'notch':
          b0 = 1;
          b1 = -2 * cw;
          b2 = 1;
          a0 = 1 + aQ;
          a1 = -2 * cw;
          a2 = 1 - aQ;
          break;
        case 'allpass':
          b0 = 1 - aQ;
          b1 = -2 * cw;
          b2 = 1 + aQ;
          a0 = 1 + aQ;
          a1 = -2 * cw;
          a2 = 1 - aQ;
          break;
        case 'peaking':
          b0 = 1 + aQ * A;
          b1 = -2 * cw;
          b2 = 1 - aQ * A;
          a0 = 1 + aQ / A;
          a1 = -2 * cw;
          a2 = 1 - aQ / A;
          break;
        case 'lowshelf': {
          const k = 2 * Math.sqrt(A) * aS;
          b0 = A * (A + 1 - (A - 1) * cw + k);
          b1 = 2 * A * (A - 1 - (A + 1) * cw);
          b2 = A * (A + 1 - (A - 1) * cw - k);
          a0 = A + 1 + (A - 1) * cw + k;
          a1 = -2 * (A - 1 + (A + 1) * cw);
          a2 = A + 1 + (A - 1) * cw - k;
          break;
        }
        case 'highshelf': {
          const k = 2 * Math.sqrt(A) * aS;
          b0 = A * (A + 1 + (A - 1) * cw + k);
          b1 = -2 * A * (A - 1 + (A + 1) * cw);
          b2 = A * (A + 1 + (A - 1) * cw - k);
          a0 = A + 1 - (A - 1) * cw + k;
          a1 = 2 * (A - 1 - (A + 1) * cw);
          a2 = A + 1 - (A - 1) * cw - k;
          break;
        }
      }
      responseOf(
        [b0 / a0, b1 / a0, b2 / a0],
        [1, a1 / a0, a2 / a0],
        fs,
        frequencyHz,
        magResponse,
        phaseResponse,
      );
    }
  }

  /** A filter's response, from its coefficients, at each frequency: NaN
   *  outside 0 to Nyquist. */
  const responseOf = (
    b: number[],
    a: number[],
    fs: number,
    freq: Any,
    mag: Any,
    phase: Any,
  ): void => {
    for (let i = 0; i < freq.length; i++) {
      const f = freq[i];
      if (!(f >= 0 && f <= fs / 2)) {
        mag[i] = NaN;
        phase[i] = NaN;
        continue;
      }
      const w = (2 * Math.PI * f) / fs;
      let nr = 0,
        ni = 0,
        dr = 0,
        di = 0;
      for (let k = 0; k < b.length; k++) {
        nr += b[k] * Math.cos(-k * w);
        ni += b[k] * Math.sin(-k * w);
      }
      for (let k = 0; k < a.length; k++) {
        dr += a[k] * Math.cos(-k * w);
        di += a[k] * Math.sin(-k * w);
      }
      const d = dr * dr + di * di;
      const re = (nr * dr + ni * di) / d;
      const im = (ni * dr - nr * di) / d;
      mag[i] = Math.sqrt(re * re + im * im);
      phase[i] = Math.atan2(im, re);
    }
  };

  class IIRFilterNode extends AudioNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'IIRFilterNode');
      const o = dict(options, 'IIRFilterOptions');
      const list = (v: Any, what: string): number[] => {
        if (!v || typeof v[Symbol.iterator] !== 'function') {
          throw typeError(
            `Failed to construct 'IIRFilterNode': required member ${what} is undefined.`,
          );
        }
        return [...v].map((x: Any) => finite(x, 'double value'));
      };
      const feedforward = list(o.feedforward, 'feedforward');
      const feedback = list(o.feedback, 'feedback');
      if (
        !feedforward.length ||
        feedforward.length > 20 ||
        !feedback.length ||
        feedback.length > 20
      ) {
        throw domError(
          'Each coefficient list has 1 to 20 values.',
          'NotSupportedError',
        );
      }
      if (feedforward.every((x) => x === 0)) {
        throw domError(
          'The feedforward coefficients cannot all be 0.',
          'InvalidStateError',
        );
      }
      if (feedback[0] === 0) {
        throw domError(
          'The first feedback coefficient cannot be 0.',
          'InvalidStateError',
        );
      }
      makeNode(this, c, SHAPE(1, 1), { iir: true, feedforward, feedback });
      channelOptions(this, o);
    }
    getFrequencyResponse(
      frequencyHz: Any,
      magResponse: Any,
      phaseResponse: Any,
    ): void {
      const n = slotOf(this, 'iir');
      for (const a of [frequencyHz, magResponse, phaseResponse]) {
        if (!(a instanceof F32))
          throw typeError('The arrays must be Float32Arrays.');
      }
      if (
        magResponse.length !== frequencyHz.length ||
        phaseResponse.length !== frequencyHz.length
      ) {
        throw domError(
          'The arrays must be of one length.',
          'InvalidAccessError',
        );
      }
      const a0 = n.feedback[0];
      responseOf(
        n.feedforward.map((x: number) => x / a0),
        n.feedback.map((x: number) => x / a0),
        n.context.sampleRate,
        frequencyHz,
        magResponse,
        phaseResponse,
      );
    }
  }

  class WaveShaperNode extends AudioNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'WaveShaperNode');
      const o = dict(options, 'WaveShaperOptions');
      makeNode(this, c, SHAPE(1, 1), {
        shaper: true,
        curve: null,
        oversample:
          o.oversample === undefined
            ? 'none'
            : enumOf(o.oversample, ['none', '2x', '4x'], 'OverSampleType'),
      });
      if (o.curve !== undefined && o.curve !== null) this.curve = o.curve;
      channelOptions(this, o);
    }
    get curve(): Any {
      return slotOf(this, 'shaper').curve;
    }
    set curve(v: Any) {
      const n = slotOf(this, 'shaper');
      if (v === null) {
        n.curve = null;
        return;
      }
      if (!v || typeof v[Symbol.iterator] !== 'function') {
        throw typeError("The provided value is not of type 'Float32Array'.");
      }
      const curve = new F32([...v]);
      if (curve.length < 2) {
        throw domError(
          'A curve needs at least two values.',
          'InvalidStateError',
        );
      }
      if (n.curve !== null) {
        throw domError('The curve can be set only once.', 'InvalidStateError');
      }
      n.curve = curve;
    }
    get oversample(): string {
      return slotOf(this, 'shaper').oversample;
    }
    set oversample(v: Any) {
      try {
        slotOf(this, 'shaper').oversample = enumOf(
          v,
          ['none', '2x', '4x'],
          'OverSampleType',
        );
      } catch {
        // ignored
      }
    }
  }

  class DynamicsCompressorNode extends AudioNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'DynamicsCompressorNode');
      const o = dict(options, 'DynamicsCompressorOptions');
      const n = makeNode(
        this,
        c,
        SHAPE(1, 1, 2, 'clamped-max', CLAMPED_TO_STEREO),
        { compressor: true },
      );
      const opt = (k: string, d: number) =>
        o[k] === undefined ? d : float(o[k]);
      n.threshold = param(n, opt('threshold', -24), -100, 0, 'k-rate', true);
      n.knee = param(n, opt('knee', 30), 0, 40, 'k-rate', true);
      n.ratio = param(n, opt('ratio', 12), 1, 20, 'k-rate', true);
      n.attack = param(n, opt('attack', 0.003), 0, 1, 'k-rate', true);
      n.release = param(n, opt('release', 0.25), 0, 1, 'k-rate', true);
      channelOptions(this, o);
    }
    get threshold(): Any {
      return slotOf(this, 'compressor').threshold;
    }
    get knee(): Any {
      return slotOf(this, 'compressor').knee;
    }
    get ratio(): Any {
      return slotOf(this, 'compressor').ratio;
    }
    get attack(): Any {
      return slotOf(this, 'compressor').attack;
    }
    get release(): Any {
      return slotOf(this, 'compressor').release;
    }
    /** The gain it takes off, in dB: none, as it hears nothing. */
    get reduction(): number {
      slotOf(this, 'compressor');
      return 0;
    }
  }

  class StereoPannerNode extends AudioNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'StereoPannerNode');
      const o = dict(options, 'StereoPannerOptions');
      const n = makeNode(
        this,
        c,
        SHAPE(1, 1, 2, 'clamped-max', CLAMPED_TO_STEREO),
        { stereo: true },
      );
      n.pan = param(n, o.pan === undefined ? 0 : float(o.pan), -1, 1);
      channelOptions(this, o);
    }
    get pan(): Any {
      return slotOf(this, 'stereo').pan;
    }
  }

  class PannerNode extends AudioNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'PannerNode');
      const o = dict(options, 'PannerOptions');
      const n = makeNode(
        this,
        c,
        SHAPE(1, 1, 2, 'clamped-max', CLAMPED_TO_STEREO),
        {
          panner: true,
          panningModel:
            o.panningModel === undefined
              ? 'equalpower'
              : enumOf(
                  o.panningModel,
                  ['equalpower', 'HRTF'],
                  'PanningModelType',
                ),
          distanceModel:
            o.distanceModel === undefined
              ? 'inverse'
              : enumOf(
                  o.distanceModel,
                  ['linear', 'inverse', 'exponential'],
                  'DistanceModelType',
                ),
          refDistance: 1,
          maxDistance: 10000,
          rolloffFactor: 1,
          coneInnerAngle: 360,
          coneOuterAngle: 360,
          coneOuterGain: 0,
        },
      );
      const opt = (k: string, d: number) =>
        o[k] === undefined ? d : float(o[k]);
      for (const [k, d] of [
        ['positionX', 0],
        ['positionY', 0],
        ['positionZ', 0],
        ['orientationX', 1],
        ['orientationY', 0],
        ['orientationZ', 0],
      ] as [string, number][]) {
        n[k] = param(n, opt(k, d));
      }
      for (const k of [
        'refDistance',
        'maxDistance',
        'rolloffFactor',
        'coneInnerAngle',
        'coneOuterAngle',
        'coneOuterGain',
      ]) {
        if (o[k] !== undefined) (this as Any)[k] = o[k];
      }
      channelOptions(this, o);
    }
    get panningModel(): string {
      return slotOf(this, 'panner').panningModel;
    }
    set panningModel(v: Any) {
      try {
        slotOf(this, 'panner').panningModel = enumOf(
          v,
          ['equalpower', 'HRTF'],
          'PanningModelType',
        );
      } catch {
        // ignored
      }
    }
    get distanceModel(): string {
      return slotOf(this, 'panner').distanceModel;
    }
    set distanceModel(v: Any) {
      try {
        slotOf(this, 'panner').distanceModel = enumOf(
          v,
          ['linear', 'inverse', 'exponential'],
          'DistanceModelType',
        );
      } catch {
        // ignored
      }
    }
    get positionX(): Any {
      return slotOf(this, 'panner').positionX;
    }
    get positionY(): Any {
      return slotOf(this, 'panner').positionY;
    }
    get positionZ(): Any {
      return slotOf(this, 'panner').positionZ;
    }
    get orientationX(): Any {
      return slotOf(this, 'panner').orientationX;
    }
    get orientationY(): Any {
      return slotOf(this, 'panner').orientationY;
    }
    get orientationZ(): Any {
      return slotOf(this, 'panner').orientationZ;
    }
    get refDistance(): number {
      return slotOf(this, 'panner').refDistance;
    }
    set refDistance(v: Any) {
      const d = finite(v, 'double value');
      if (d < 0) throw rangeError('refDistance must not be negative.');
      slotOf(this, 'panner').refDistance = d;
    }
    get maxDistance(): number {
      return slotOf(this, 'panner').maxDistance;
    }
    set maxDistance(v: Any) {
      const d = finite(v, 'double value');
      if (d <= 0) throw rangeError('maxDistance must be positive.');
      slotOf(this, 'panner').maxDistance = d;
    }
    get rolloffFactor(): number {
      return slotOf(this, 'panner').rolloffFactor;
    }
    set rolloffFactor(v: Any) {
      const d = finite(v, 'double value');
      if (d < 0) throw rangeError('rolloffFactor must not be negative.');
      slotOf(this, 'panner').rolloffFactor = d;
    }
    get coneInnerAngle(): number {
      return slotOf(this, 'panner').coneInnerAngle;
    }
    set coneInnerAngle(v: Any) {
      slotOf(this, 'panner').coneInnerAngle = finite(v, 'double value');
    }
    get coneOuterAngle(): number {
      return slotOf(this, 'panner').coneOuterAngle;
    }
    set coneOuterAngle(v: Any) {
      slotOf(this, 'panner').coneOuterAngle = finite(v, 'double value');
    }
    get coneOuterGain(): number {
      return slotOf(this, 'panner').coneOuterGain;
    }
    set coneOuterGain(v: Any) {
      const d = finite(v, 'double value');
      if (d < 0 || d > 1)
        throw domError(
          'coneOuterGain must be from 0 to 1.',
          'InvalidStateError',
        );
      slotOf(this, 'panner').coneOuterGain = d;
    }
    // its arguments `float`s, each converted before any is set
    setPosition(x: Any, y: Any, z: Any): void {
      const n = slotOf(this, 'panner');
      const at = [float(x), float(y), float(z)];
      this.positionX.value = at[0];
      this.positionY.value = at[1];
      this.positionZ.value = at[2];
      graphChanged(n.context);
    }
    setOrientation(x: Any, y: Any, z: Any): void {
      slotOf(this, 'panner');
      const to = [float(x), float(y), float(z)];
      this.orientationX.value = to[0];
      this.orientationY.value = to[1];
      this.orientationZ.value = to[2];
    }
  }

  class ChannelMergerNode extends AudioNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'ChannelMergerNode');
      const o = dict(options, 'ChannelMergerOptions');
      const inputs =
        o.numberOfInputs === undefined ? 6 : +o.numberOfInputs >>> 0;
      if (inputs < 1 || inputs > 32) {
        throw domError(
          'numberOfInputs must be from 1 to 32.',
          'IndexSizeError',
        );
      }
      makeNode(
        this,
        c,
        SHAPE(inputs, 1, 1, 'explicit', {
          countFixed: 'InvalidStateError',
          modeFixed: 'InvalidStateError',
        }),
        { merger: true },
      );
      channelOptions(this, o);
    }
  }

  class ChannelSplitterNode extends AudioNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'ChannelSplitterNode');
      const o = dict(options, 'ChannelSplitterOptions');
      const outputs =
        o.numberOfOutputs === undefined ? 6 : +o.numberOfOutputs >>> 0;
      if (outputs < 1 || outputs > 32) {
        throw domError(
          'numberOfOutputs must be from 1 to 32.',
          'IndexSizeError',
        );
      }
      makeNode(
        this,
        c,
        SHAPE(1, outputs, outputs, 'explicit', {
          interpretation: 'discrete',
          countFixed: 'InvalidStateError',
          modeFixed: 'InvalidStateError',
          interpretationFixed: 'InvalidStateError',
        }),
        {
          splitter: true,
        },
      );
      channelOptions(this, o);
    }
  }

  class ConvolverNode extends AudioNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'ConvolverNode');
      const o = dict(options, 'ConvolverOptions');
      makeNode(this, c, SHAPE(1, 1, 2, 'clamped-max', CLAMPED_TO_STEREO), {
        convolver: true,
        buffer: null,
        normalize: !o.disableNormalization,
      });
      if (o.buffer !== undefined && o.buffer !== null) this.buffer = o.buffer;
      channelOptions(this, o);
    }
    get buffer(): Any {
      return slotOf(this, 'convolver').buffer;
    }
    set buffer(v: Any) {
      const n = slotOf(this, 'convolver');
      if (v !== null && !isA(v, 'audioBuffer')) {
        throw typeError("The provided value is not of type 'AudioBuffer'.");
      }
      if (v !== null) {
        const b = apply(wmGet, slots, [v]);
        if (![1, 2, 4].includes(b.channels.length)) {
          throw domError(
            'A convolver’s buffer has 1, 2 or 4 channels.',
            'NotSupportedError',
          );
        }
        if (b.sampleRate !== n.context.sampleRate) {
          throw domError(
            'The buffer’s sample rate is not the context’s.',
            'NotSupportedError',
          );
        }
      }
      n.buffer = v;
      n.content = v === null ? null : acquire(v);
    }
    get normalize(): boolean {
      return slotOf(this, 'convolver').normalize;
    }
    set normalize(v: Any) {
      slotOf(this, 'convolver').normalize = !!v;
    }
  }

  class AnalyserNode extends AudioNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'AnalyserNode');
      const o = dict(options, 'AnalyserOptions');
      const n = makeNode(this, c, SHAPE(1, 1, 2, 'max'), {
        analyser: true,
        fftSize: 2048,
        minDecibels: -100,
        maxDecibels: -30,
        smoothingTimeConstant: 0.8,
      });
      // a render pulls it whether or not it reaches the destination
      // (Web Audio 1, 2.4, "AnalyserNode ... is actively processing")
      (c.pulled ??= new Set()).add(n);
      // and a running context renders its graph for what it hears, as it
      // does for a worklet node
      if (c.realtime) realtimePump(c);
      if (o.fftSize !== undefined) this.fftSize = o.fftSize;
      // the two together, each against the other as given (Web Audio 1,
      // 1.8.2: the pair, not each against the other's default)
      const low =
        o.minDecibels === undefined
          ? n.minDecibels
          : finite(o.minDecibels, 'double value');
      const high =
        o.maxDecibels === undefined
          ? n.maxDecibels
          : finite(o.maxDecibels, 'double value');
      if (low >= high) {
        throw domError(
          'minDecibels must be below maxDecibels.',
          'IndexSizeError',
        );
      }
      n.minDecibels = low;
      n.maxDecibels = high;
      if (o.smoothingTimeConstant !== undefined) {
        this.smoothingTimeConstant = o.smoothingTimeConstant;
      }
      channelOptions(this, o);
    }
    get fftSize(): number {
      return slotOf(this, 'analyser').fftSize;
    }
    set fftSize(v: Any) {
      const n = slotOf(this, 'analyser');
      const size = +v >>> 0;
      if (size < 32 || size > 32768 || (size & (size - 1)) !== 0) {
        throw domError(
          'fftSize must be a power of two from 32 to 32768.',
          'IndexSizeError',
        );
      }
      n.fftSize = size;
    }
    get frequencyBinCount(): number {
      return slotOf(this, 'analyser').fftSize / 2;
    }
    get minDecibels(): number {
      return slotOf(this, 'analyser').minDecibels;
    }
    set minDecibels(v: Any) {
      const n = slotOf(this, 'analyser');
      const d = finite(v, 'double value');
      if (d >= n.maxDecibels) {
        throw domError(
          'minDecibels must be below maxDecibels.',
          'IndexSizeError',
        );
      }
      n.minDecibels = d;
    }
    get maxDecibels(): number {
      return slotOf(this, 'analyser').maxDecibels;
    }
    set maxDecibels(v: Any) {
      const n = slotOf(this, 'analyser');
      const d = finite(v, 'double value');
      if (d <= n.minDecibels) {
        throw domError(
          'maxDecibels must be above minDecibels.',
          'IndexSizeError',
        );
      }
      n.maxDecibels = d;
    }
    get smoothingTimeConstant(): number {
      return slotOf(this, 'analyser').smoothingTimeConstant;
    }
    set smoothingTimeConstant(v: Any) {
      const d = finite(v, 'double value');
      if (d < 0 || d > 1) {
        throw domError(
          'smoothingTimeConstant must be from 0 to 1.',
          'IndexSizeError',
        );
      }
      slotOf(this, 'analyser').smoothingTimeConstant = d;
    }
    // what it hears is what reaches it from a page's media stream through
    // gains — a microphone a meter shows — and silence from anything else
    getFloatFrequencyData(array: Any): void {
      const n = slotOf(this, 'analyser');
      if (!(array instanceof F32))
        throw typeError('The array must be a Float32Array.');
      const db = frequencyData(n);
      const k = min(array.length, db.length);
      for (let i = 0; i < k; i++) array[i] = db[i];
    }
    getByteFrequencyData(array: Any): void {
      const n = slotOf(this, 'analyser');
      if (!(array instanceof U8))
        throw typeError('The array must be a Uint8Array.');
      const db = frequencyData(n);
      const k = min(array.length, db.length);
      const range = n.maxDecibels - n.minDecibels;
      for (let i = 0; i < k; i++) {
        const v = floor((255 / range) * (db[i] - n.minDecibels));
        array[i] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
    getFloatTimeDomainData(array: Any): void {
      const n = slotOf(this, 'analyser');
      if (!(array instanceof F32))
        throw typeError('The array must be a Float32Array.');
      const wave = heardWave(n);
      const k = min(array.length, wave.length);
      for (let i = 0; i < k; i++) array[i] = wave[i];
    }
    getByteTimeDomainData(array: Any): void {
      const n = slotOf(this, 'analyser');
      if (!(array instanceof U8))
        throw typeError('The array must be a Uint8Array.');
      const wave = heardWave(n);
      const k = min(array.length, wave.length);
      for (let i = 0; i < k; i++) {
        const v = floor(128 * (1 + wave[i]));
        array[i] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  }

  /**
   * A quantum of a stream source's track (Web Audio 1, 1.24): what the
   * host's source gave since the last, from the quantum the source was first
   * heard on, at the source's rate taken to the context's, and silence while
   * the track is not live and enabled or the host has not given enough yet.
   */
  const streamQuantum = (n: Any, frame0: number, rate: number): Bus => {
    const out = busOf(1);
    n.quantum = frame0;
    const track = n.track;
    // actively processing while its track is live, silence while it is
    // disabled
    if (track && track.readyState === 'live') n.playedAt = n.quantum;
    const heard = track && track.readyState === 'live' && track.enabled;
    const source = heard ? (D.sourceOf?.(track) ?? -1) : -1;
    if (source < 0 || !D.bytesOfBase64) {
      n.heardFrom = -1;
      return out;
    }
    if (n.heardFrom !== source) {
      // from what it gives from now on, not what it gave before
      n.heardFrom = source;
      n.since = Number.MAX_SAFE_INTEGER;
      n.queue = new F32(0);
      n.pos = 0;
      n.primed = false;
      n.cushion = 0.04;
    }
    const text = call('mdSince', source, n.since);
    if (typeof text === 'string' && text) {
      const comma = text.indexOf(',');
      const second = text.indexOf(',', comma + 1);
      n.sourceRate = +text.slice(0, comma) || rate;
      n.since = +text.slice(comma + 1, second);
      const body = text.slice(second + 1);
      if (body) {
        const got = new F32(D.bytesOfBase64(body).slice().buffer);
        const queue = new F32(n.queue.length + got.length);
        queue.set(n.queue);
        queue.set(got, n.queue.length);
        n.queue = queue;
      }
    }
    const step = (n.sourceRate ?? rate) / rate;
    const queue = n.queue;
    // a few hundredths of a second held before it plays, and again, twice
    // as many up to a quarter of a second, each time it runs dry: the host
    // gives its chunks when its timers run, and a queue played to its last
    // frame each time would be silence and sound by turns, which whatever
    // hears it takes for the stream going quiet
    const cushion = floor((n.sourceRate ?? rate) * n.cushion);
    if (!n.primed && queue.length >= cushion) n.primed = true;
    for (let i = 0; i < QUANTUM && n.primed; i += 1) {
      const whole = floor(n.pos);
      if (whole + 1 >= queue.length) {
        n.primed = false;
        n.cushion = min(n.cushion * 2, 0.25);
        break;
      }
      const frac = n.pos - whole;
      out[0][i] = queue[whole] + (queue[whole + 1] - queue[whole]) * frac;
      n.pos += step;
    }
    // what has been read goes, the frame it is between kept
    const used = min(floor(n.pos), queue.length);
    if (used > 0) {
      n.queue = queue.slice(used);
      n.pos -= used;
    }
    // no more than a second behind what the host gives
    if (n.queue.length > (n.sourceRate ?? rate)) {
      const drop = n.queue.length - floor((n.sourceRate ?? rate) / 10);
      n.queue = n.queue.slice(drop);
      n.pos = 0;
    }
    return out;
  };
  /** What reaches a node through gains from a page's media streams: the
   *  host source of each stream source's track while it is live and
   *  enabled, with the gain the path multiplies it by. */
  const streamsInto = (target: Any): { source: number; gain: number }[] => {
    const out: { source: number; gain: number }[] = [];
    const t = timeOf(target.context);
    const walk = (n: Any, gain: number, depth: number): void => {
      if (depth > 64) return;
      for (const from of n.inputs) {
        if (from.streamSource) {
          const track = from.track;
          const heard = track.readyState === 'live' && track.enabled;
          const source = heard ? (D.sourceOf?.(track) ?? -1) : -1;
          if (source >= 0) out.push({ source, gain });
        } else if (from.gainNode) {
          walk(from, gain * valueAt(paramSlot(from.gain), t), depth + 1);
        }
      }
    };
    walk(target, 1, 0);
    return out;
  };
  /** An analyser's newest `fftSize` samples, the streams that reach it
   *  summed: the host's, while its context runs. */
  const heardWave = (n: Any): Any => {
    const wave = new F32(n.fftSize);
    // what a render handed it, an offline one's or a running context's
    // pump's, which holds still while its context is suspended and holds
    // its streams' sources (`streamQuantum`); before the pump has rendered
    // any, a realtime context's hears its streams from the host
    if (n.recent) {
      const size = n.recent.length;
      for (let i = 0; i < n.fftSize; i += 1) {
        wave[i] = n.recent[(n.recentAt - n.fftSize + i + size) % size];
      }
      return wave;
    }
    if (n.context.state !== 'running' || !D.bytesOfBase64) return wave;
    for (const { source, gain } of streamsInto(n)) {
      const text = call('mdSamples', source, n.fftSize);
      if (typeof text !== 'string' || !text) continue;
      const samples = new F32(D.bytesOfBase64(text).slice().buffer);
      const k = min(samples.length, wave.length);
      for (let i = 0; i < k; i++) wave[i] += gain * samples[i];
    }
    return wave;
  };
  /**
   * Web Audio 1.8.5's frequency data: the newest samples under a Blackman
   * window, their transform's magnitudes over the size, smoothed over time
   * by `smoothingTimeConstant`, in decibels.
   */
  const frequencyData = (n: Any): Any => {
    const size = n.fftSize;
    const half = size / 2;
    if (!n.smoothed || n.smoothed.length !== half) {
      n.smoothed = new F32(half);
    }
    const wave = heardWave(n);
    const re = new F32(size);
    const im = new F32(size);
    const a0 = 0.42;
    const a1 = 0.5;
    const a2 = 0.08;
    for (let i = 0; i < size; i++) {
      const w =
        a0 - a1 * cos((2 * PI * i) / size) + a2 * cos((4 * PI * i) / size);
      re[i] = wave[i] * w;
    }
    // in place, radix 2: the size is a power of two
    for (let i = 1, j = 0; i < size; i++) {
      let bit = size >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        const r = re[i];
        re[i] = re[j];
        re[j] = r;
      }
    }
    for (let len = 2; len <= size; len <<= 1) {
      const angle = (-2 * PI) / len;
      const wr = cos(angle);
      const wi = sin(angle);
      for (let i = 0; i < size; i += len) {
        let cr = 1;
        let ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k;
          const b = a + len / 2;
          const tr = re[b] * cr - im[b] * ci;
          const ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
          const nr = cr * wr - ci * wi;
          ci = cr * wi + ci * wr;
          cr = nr;
        }
      }
    }
    const tau = n.smoothingTimeConstant;
    const db = new F32(half);
    for (let k = 0; k < half; k++) {
      const magnitude = (re[k] * re[k] + im[k] * im[k]) ** 0.5 / size;
      const smoothed = tau * n.smoothed[k] + (1 - tau) * magnitude;
      n.smoothed[k] = Number.isFinite(smoothed) ? smoothed : 0;
      db[k] = n.smoothed[k] > 0 ? 20 * log10(n.smoothed[k]) : -1 / 0;
    }
    return db;
  };

  /** `createScriptProcessor`'s node, deprecated in Web Audio and kept by
   *  every browser: a render hands it its input a block at a time, and it
   *  plays what `audioprocess` writes two blocks on (`processScript`). */
  class ScriptProcessorNode extends AudioNode {
    get bufferSize(): number {
      return slotOf(this, 'script').bufferSize;
    }
  }
  handler(ScriptProcessorNode.prototype, 'audioprocess');

  class AudioDestinationNode extends AudioNode {
    get maxChannelCount(): number {
      const n = slotOf(this, 'destination');
      return n.context.realtime ? 2 : n.shape.channelCount;
    }
  }

  class MediaStreamAudioDestinationNode extends AudioNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'MediaStreamAudioDestinationNode');
      if (!c.realtime) {
        throw domError(
          'A stream destination needs an AudioContext.',
          'NotSupportedError',
        );
      }
      const o = dict(options, 'AudioNodeOptions');
      const n = makeNode(this, c, SHAPE(1, 0, 2, 'explicit'), {
        streamDestination: true,
      });
      const source = call('mdSynth', c.sampleRate);
      n.source = typeof source === 'number' ? source : -1;
      const track = D.track(
        'audio',
        n.source,
        'MediaStreamAudioDestinationNode',
        false,
      );
      n.stream = new MediaStream([track]);
      c.destinations.add(n);
      channelOptions(this, o);
      render(n);
    }
    get stream(): Any {
      return slotOf(this, 'streamDestination').stream;
    }
  }

  class MediaStreamAudioSourceNode extends AudioNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'MediaStreamAudioSourceNode');
      const o = dict(options, 'MediaStreamAudioSourceOptions');
      if (!D.isStream(o.mediaStream)) {
        throw typeError(
          "Failed to construct 'MediaStreamAudioSourceNode': required member mediaStream is not a MediaStream.",
        );
      }
      const tracks = o.mediaStream.getAudioTracks();
      if (!tracks.length) {
        throw domError('The stream has no audio track.', 'InvalidStateError');
      }
      // its track, for its life: the audio track whose id sorts first by
      // code units (Web Audio 1, 1.24), whatever the stream comes to hold
      let track = tracks[0];
      for (const t of tracks) if (String(t.id) < String(track.id)) track = t;
      makeNode(this, c, SHAPE(0, 1), {
        streamSource: true,
        stream: o.mediaStream,
        track,
      });
    }
    get mediaStream(): Any {
      return slotOf(this, 'streamSource').stream;
    }
  }

  /** A track's audio, as a node (Web Audio 1, 1.25): the track it is
   *  handed, which must be an audio one, rendered as a stream source's is. */
  class MediaStreamTrackAudioSourceNode extends AudioNode {
    constructor(context: Any, options: Any) {
      super(TOKEN);
      const c = contextOf(context, 'MediaStreamTrackAudioSourceNode');
      const o = dict(options, 'MediaStreamTrackAudioSourceOptions');
      if (!D.isTrack(o.mediaStreamTrack)) {
        throw typeError(
          "Failed to construct 'MediaStreamTrackAudioSourceNode': required member mediaStreamTrack is not a MediaStreamTrack.",
        );
      }
      if (o.mediaStreamTrack.kind !== 'audio') {
        throw domError('The track is not an audio track.', 'InvalidStateError');
      }
      makeNode(this, c, SHAPE(0, 1), {
        streamSource: true,
        stream: null,
        track: o.mediaStreamTrack,
      });
    }
  }

  class MediaElementAudioSourceNode extends AudioNode {
    constructor(context: Any, options: Any = undefined) {
      super(TOKEN);
      const c = contextOf(context, 'MediaElementAudioSourceNode');
      const o = dict(options, 'MediaElementAudioSourceOptions');
      if (!o.mediaElement || typeof o.mediaElement !== 'object') {
        throw typeError(
          "Failed to construct 'MediaElementAudioSourceNode': required member mediaElement is undefined.",
        );
      }
      const n = makeNode(this, c, SHAPE(0, 1), {
        elementSource: true,
        element: o.mediaElement,
      });
      (c.elements ??= new Set()).add(n);
      elementAudio(n);
      if (c.realtime) realtimePump(c);
    }
    get mediaElement(): Any {
      return slotOf(this, 'elementSource').element;
    }
  }

  // --- buffers and waves --------------------------------------------------------------

  class AudioBuffer {
    constructor(options: Any) {
      const o = dict(options, 'AudioBufferOptions');
      if (o.length === undefined || o.sampleRate === undefined) {
        throw typeError(
          "Failed to construct 'AudioBuffer': required member length or sampleRate is undefined.",
        );
      }
      const channels =
        o.numberOfChannels === undefined ? 1 : +o.numberOfChannels >>> 0;
      const length = +o.length >>> 0;
      const rate = float(o.sampleRate);
      if (channels < 1 || channels > 32) {
        throw domError(
          'numberOfChannels must be from 1 to 32.',
          'NotSupportedError',
        );
      }
      if (length < 1)
        throw domError('length must be at least 1.', 'NotSupportedError');
      if (rate < 3000 || rate > 768000) {
        throw domError(
          'sampleRate must be from 3000 to 768000.',
          'NotSupportedError',
        );
      }
      const data: Any[] = [];
      for (let i = 0; i < channels; i++) data.push(new F32(length));
      apply(wmSet, slots, [
        this,
        { audioBuffer: true, channels: data, length, sampleRate: rate },
      ]);
    }
    get sampleRate(): number {
      return slotOf(this, 'audioBuffer').sampleRate;
    }
    get length(): number {
      return slotOf(this, 'audioBuffer').length;
    }
    get duration(): number {
      const b = slotOf(this, 'audioBuffer');
      return b.length / b.sampleRate;
    }
    get numberOfChannels(): number {
      return slotOf(this, 'audioBuffer').channels.length;
    }
    getChannelData(channel: Any): Any {
      const b = slotOf(this, 'audioBuffer');
      const i = +channel >>> 0;
      if (i >= b.channels.length) {
        throw domError('The channel index is out of range.', 'IndexSizeError');
      }
      return b.channels[i];
    }
    copyFromChannel(
      destination: Any,
      channelNumber: Any,
      bufferOffset: Any = 0,
    ): void {
      const b = slotOf(this, 'audioBuffer');
      if (!(destination instanceof F32) || sharedView(destination))
        throw typeError(
          'The destination must be a Float32Array on no SharedArrayBuffer.',
        );
      const i = +channelNumber >>> 0;
      if (i >= b.channels.length) {
        throw domError('The channel index is out of range.', 'IndexSizeError');
      }
      const from = +bufferOffset >>> 0;
      const src = b.channels[i];
      const n = max(0, min(destination.length, src.length - from));
      for (let k = 0; k < n; k++) destination[k] = src[from + k];
    }
    copyToChannel(
      source: Any,
      channelNumber: Any,
      bufferOffset: Any = 0,
    ): void {
      const b = slotOf(this, 'audioBuffer');
      if (!(source instanceof F32) || sharedView(source))
        throw typeError(
          'The source must be a Float32Array on no SharedArrayBuffer.',
        );
      const i = +channelNumber >>> 0;
      if (i >= b.channels.length) {
        throw domError('The channel index is out of range.', 'IndexSizeError');
      }
      const at = +bufferOffset >>> 0;
      const dst = b.channels[i];
      const n = max(0, min(source.length, dst.length - at));
      for (let k = 0; k < n; k++) dst[at + k] = source[k];
    }
  }

  class PeriodicWave {
    constructor(context: Any, options: Any = undefined) {
      contextOf(context, 'PeriodicWave');
      const o = dict(options, 'PeriodicWaveOptions');
      const read = (v: Any): number[] | null =>
        v === undefined ? null : [...v].map((x: Any) => float(x));
      let real = read(o.real);
      let imag = read(o.imag);
      if (real && imag && real.length !== imag.length) {
        throw domError(
          'real and imag must be of one length.',
          'IndexSizeError',
        );
      }
      if ((real && real.length < 2) || (imag && imag.length < 2)) {
        throw domError(
          'A wave needs at least two coefficients.',
          'IndexSizeError',
        );
      }
      const n = real?.length ?? imag?.length ?? 2;
      real = real ?? new Array(n).fill(0);
      imag = imag ?? [0, 1, ...new Array(max(0, n - 2)).fill(0)].slice(0, n);
      apply(wmSet, slots, [
        this,
        { wave: true, real, imag, normalize: !o.disableNormalization },
      ]);
    }
  }

  class AudioListener {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw illegalConstructor();
    }
    get positionX(): Any {
      return slotOf(this, 'listener').positionX;
    }
    get positionY(): Any {
      return slotOf(this, 'listener').positionY;
    }
    get positionZ(): Any {
      return slotOf(this, 'listener').positionZ;
    }
    get forwardX(): Any {
      return slotOf(this, 'listener').forwardX;
    }
    get forwardY(): Any {
      return slotOf(this, 'listener').forwardY;
    }
    get forwardZ(): Any {
      return slotOf(this, 'listener').forwardZ;
    }
    get upX(): Any {
      return slotOf(this, 'listener').upX;
    }
    get upY(): Any {
      return slotOf(this, 'listener').upY;
    }
    get upZ(): Any {
      return slotOf(this, 'listener').upZ;
    }
    setPosition(x: Any, y: Any, z: Any): void {
      slotOf(this, 'listener');
      const at = [float(x), float(y), float(z)];
      this.positionX.value = at[0];
      this.positionY.value = at[1];
      this.positionZ.value = at[2];
    }
    setOrientation(x: Any, y: Any, z: Any, xUp: Any, yUp: Any, zUp: Any): void {
      slotOf(this, 'listener');
      const to = [
        float(x),
        float(y),
        float(z),
        float(xUp),
        float(yUp),
        float(zUp),
      ];
      this.forwardX.value = to[0];
      this.forwardY.value = to[1];
      this.forwardZ.value = to[2];
      this.upX.value = to[3];
      this.upY.value = to[4];
      this.upZ.value = to[5];
    }
  }

  // --- what a destination's track renders ---------------------------------------------

  /** What reaches a node's input, through gains alone: each oscillator and
   *  constant source, with the gain the path multiplies it by. */
  const feeding = (c: Any, target: Any): Any[] => {
    const out: Any[] = [];
    const t = timeOf(c);
    const walk = (n: Any, gain: number, depth: number): void => {
      if (depth > 64) return;
      for (const from of n.inputs) {
        if (from.oscillator || from.constant) {
          if (from.start === null || from.ended) continue;
          out.push({ node: from, gain });
        } else if (from.gainNode) {
          walk(from, gain * valueAt(paramSlot(from.gain), t), depth + 1);
        }
        // anything else between is silence there
      }
    };
    walk(target, 1, 0);
    return out;
  };
  /** Tells the host what a stream destination renders now. */
  const render = (d: Any): void => {
    if (d.source < 0) return;
    const c = d.context;
    const t = timeOf(c);
    const voices = feeding(c, d).map(({ node, gain }) =>
      node.oscillator
        ? {
            kind: 'oscillator',
            type: node.type,
            frequency: valueAt(paramSlot(node.frequency), t),
            detune: valueAt(paramSlot(node.detune), t),
            real: node.wave?.real ?? null,
            imag: node.wave?.imag ?? null,
            gain,
            start: node.start,
            stop: node.stop,
          }
        : {
            kind: 'constant',
            offset: valueAt(paramSlot(node.offset), t),
            gain,
            start: node.start,
            stop: node.stop,
          },
    );
    const key = stringify({ running: c.state === 'running', voices });
    if (key === d.told) return;
    d.told = key;
    call(
      'mdSynthGraph',
      d.source,
      stringify({ running: c.state === 'running', time: t, voices }),
    );
  };
  const renderAll = (c: Any): void => {
    for (const d of c.destinations) render(d);
  };
  /** The graph or a value changed: what each destination renders, once
   *  this task is done. */
  const graphChanged = (c: Any): void => {
    if (!c || c.pending) return;
    c.pending = true;
    setTimer(() => {
      c.pending = false;
      renderAll(c);
    }, 0);
  };

  // --- contexts --------------------------------------------------------------------------

  class BaseAudioContext extends EventTarget {
    constructor(token: Any = undefined) {
      super();
      if (token !== TOKEN) throw illegalConstructor();
    }
    get destination(): Any {
      return slotOf(this, 'context').destination;
    }
    get sampleRate(): number {
      return slotOf(this, 'context').sampleRate;
    }
    get currentTime(): number {
      return timeOf(slotOf(this, 'context'));
    }
    get listener(): Any {
      return slotOf(this, 'context').listener;
    }
    get state(): string {
      const c = slotOf(this, 'context');
      live(c);
      return c.state;
    }
    get renderQuantumSize(): number {
      return slotOf(this, 'context').quantum;
    }
    /** Its worklet's (Web Audio 1, 1.1.2): one a context, made the first
     *  time it is asked for, whose modules no render thread runs. */
    get audioWorklet(): Any {
      const c = slotOf(this, 'context');
      return (c.worklet ??= D.audioWorklet?.(c.sampleRate, c.quantum) ?? null);
    }
    createGain(): Any {
      return new GainNode(this);
    }
    createOscillator(): Any {
      return new OscillatorNode(this);
    }
    createConstantSource(): Any {
      return new ConstantSourceNode(this);
    }
    createBufferSource(): Any {
      return new AudioBufferSourceNode(this);
    }
    createBuffer(numberOfChannels: Any, length: Any, sampleRate: Any): Any {
      return new AudioBuffer({ numberOfChannels, length, sampleRate });
    }
    createDelay(maxDelayTime: Any = 1): Any {
      return new DelayNode(this, { maxDelayTime });
    }
    createBiquadFilter(): Any {
      return new BiquadFilterNode(this);
    }
    createIIRFilter(feedforward: Any, feedback: Any): Any {
      return new IIRFilterNode(this, { feedforward, feedback });
    }
    createWaveShaper(): Any {
      return new WaveShaperNode(this);
    }
    createDynamicsCompressor(): Any {
      return new DynamicsCompressorNode(this);
    }
    createStereoPanner(): Any {
      return new StereoPannerNode(this);
    }
    createPanner(): Any {
      return new PannerNode(this);
    }
    createChannelMerger(numberOfInputs: Any = 6): Any {
      return new ChannelMergerNode(this, { numberOfInputs });
    }
    createChannelSplitter(numberOfOutputs: Any = 6): Any {
      return new ChannelSplitterNode(this, { numberOfOutputs });
    }
    createConvolver(): Any {
      return new ConvolverNode(this);
    }
    createAnalyser(): Any {
      return new AnalyserNode(this);
    }
    createPeriodicWave(
      real: Any,
      imag: Any,
      constraints: Any = undefined,
    ): Any {
      const o = dict(constraints, 'PeriodicWaveConstraints');
      return new PeriodicWave(this, {
        real,
        imag,
        disableNormalization: !!o.disableNormalization,
      });
    }
    createScriptProcessor(
      bufferSize: Any = 0,
      inputs: Any = 2,
      outputs: Any = 2,
    ): Any {
      const c = slotOf(this, 'context');
      const size = +bufferSize >>> 0;
      if (
        size !== 0 &&
        ![256, 512, 1024, 2048, 4096, 8192, 16384].includes(size)
      ) {
        throw domError(
          'bufferSize must be a power of two from 256 to 16384, or 0.',
          'IndexSizeError',
        );
      }
      const ins = +inputs >>> 0;
      const outs = +outputs >>> 0;
      if ((ins === 0 && outs === 0) || ins > 32 || outs > 32) {
        throw domError(
          'The channel counts are out of range.',
          'IndexSizeError',
        );
      }
      // its buffer is a whole number of the context's quanta, which a
      // `renderSizeHint` may make no power of two
      if (size !== 0 && size % c.quantum !== 0) {
        throw domError(
          `bufferSize ${size} is no multiple of the render quantum size ${c.quantum}.`,
          'NotSupportedError',
        );
      }
      const node = new ScriptProcessorNode(TOKEN);
      const n = makeNode(
        node,
        c,
        SHAPE(1, 1, ins || 1, 'explicit', {
          countFixed: 'NotSupportedError',
          modeFixed: 'NotSupportedError',
        }),
        {
          script: true,
          bufferSize: size || 1024,
          inputChannels: ins,
          outputChannels: outs,
        },
      );
      // a realtime context runs it as its clock goes
      (c.scripts ??= new Set()).add(n);
      if (c.realtime) realtimePump(c);
      return node;
    }
    /** Decodes nothing yet: what it is handed is refused as a browser
     *  refuses what it cannot decode. */
    decodeAudioData(
      audioData: Any,
      successCallback: Any = undefined,
      errorCallback: Any = undefined,
    ): Promise<Any> {
      let c: Any;
      try {
        c = slotOf(this, 'context');
      } catch (error) {
        return P.reject(error);
      }
      if (!live(c)) return P.reject(notFullyActive());
      if (!(audioData instanceof ArrayBuffer)) {
        return P.reject(
          typeError(
            "Failed to execute 'decodeAudioData': parameter 1 is not of type 'ArrayBuffer'.",
          ),
        );
      }
      // a detached buffer is a DataCloneError, told to its error callback
      // too (Web Audio 1, 1.1.8, decodeAudioData, step 3)
      if (detached(audioData)) {
        const error = domError(
          'Cannot decode a detached ArrayBuffer.',
          'DataCloneError',
        );
        if (typeof errorCallback === 'function') {
          setTimer(() => {
            try {
              errorCallback(error);
            } catch {
              // a callback's throw is the page's
            }
          }, 0);
        }
        return P.reject(error);
      }
      return new P((resolve: Any, reject: Any) => {
        const decoded = decodeWav(audioData, c.sampleRate);
        setTimer(() => {
          const callback = decoded ? successCallback : errorCallback;
          const error =
            decoded ??
            domError('Unable to decode audio data.', 'EncodingError');
          if (typeof callback === 'function') {
            try {
              callback(error);
            } catch {
              // a callback's throw is the page's
            }
          }
          if (decoded) resolve(decoded);
          else reject(error);
        }, 0);
      });
    }
  }
  handler(BaseAudioContext.prototype, 'statechange');

  /** An `AudioWorkletNode`'s parameters (Web Audio 1, 1.31): a read-only
   *  map, which a processor's descriptors fill, and no processor runs
   *  here to say any. */
  class AudioParamMap {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw illegalConstructor();
      apply(wmSet, slots, [this, { paramMap: true, entries: new Map() }]);
    }
    get size(): number {
      return slotOf(this, 'paramMap').entries.size;
    }
    get(key: Any): Any {
      return slotOf(this, 'paramMap').entries.get(String(key));
    }
    has(key: Any): boolean {
      return slotOf(this, 'paramMap').entries.has(String(key));
    }
    keys(): Any {
      return slotOf(this, 'paramMap').entries.keys();
    }
    values(): Any {
      return slotOf(this, 'paramMap').entries.values();
    }
    entries(): Any {
      return slotOf(this, 'paramMap').entries.entries();
    }
    forEach(callback: Any, thisArg: Any = undefined): void {
      for (const [k, v] of slotOf(this, 'paramMap').entries) {
        apply(callback, thisArg, [v, k, this]);
      }
    }
  }
  // a maplike's @@iterator is its `entries` (Web IDL 3.7.11)
  Object.defineProperty(AudioParamMap.prototype, Symbol.iterator, {
    value: AudioParamMap.prototype.entries,
    writable: true,
    configurable: true,
  });

  /**
   * A node over a processor an audio worklet's module registered (Web Audio
   * 1, 1.32.3): its name has to be one its context's worklet knows, and
   * what it would process is no sound here, so it is silent, as every node
   * is. Its `port` is a channel's, whose other end no processor holds.
   */
  class AudioWorkletNode extends AudioNode {
    constructor(context: Any, name: Any, options: Any = undefined) {
      super(TOKEN);
      if (arguments.length < 2) {
        throw typeError(
          `Failed to construct 'AudioWorkletNode': 2 arguments required, but only ${arguments.length} present.`,
        );
      }
      const c = contextOf(context, 'AudioWorkletNode');
      const processor = String(name);
      if (!c.worklet || !D.workletRegistered?.(c.worklet, processor)) {
        throw domError(
          `Failed to construct 'AudioWorkletNode': AudioWorkletNode cannot be created: The node name '${processor}' is not defined in AudioWorkletGlobalScope.`,
          'InvalidStateError',
        );
      }
      const o = dict(options, 'AudioWorkletNodeOptions');
      const inputs =
        o.numberOfInputs === undefined ? 1 : +o.numberOfInputs >>> 0;
      const outputs =
        o.numberOfOutputs === undefined ? 1 : +o.numberOfOutputs >>> 0;
      if (inputs === 0 && outputs === 0) {
        throw domError(
          'numberOfInputs and numberOfOutputs cannot both be 0.',
          'NotSupportedError',
        );
      }
      const n = makeNode(this, c, SHAPE(inputs, outputs), {
        workletNode: true,
      });
      channelOptions(this, o);
      // a parameter for each descriptor its processor registered with
      // (Web Audio 1, 1.32.3.1), each of the value `parameterData` gives it
      n.parameters = new AudioParamMap(TOKEN);
      const map = apply(wmGet, slots, [n.parameters]).entries;
      for (const d of D.workletParams?.(c.worklet, processor) ?? []) {
        const key = String(d.name);
        map.set(
          key,
          param(
            n,
            +d.defaultValue,
            +d.minValue,
            +d.maxValue,
            d.automationRate === 'k-rate' ? 'k-rate' : 'a-rate',
          ),
        );
      }
      if (o.parameterData !== undefined && o.parameterData !== null) {
        const data = dict(o.parameterData, 'record<DOMString, double>');
        for (const key of Object.keys(data)) {
          const value = finite(data[key], 'double value');
          const p = map.get(key);
          if (p) p.value = value;
        }
      }
      // what its processor is handed — the options it was given, its
      // counts filled in (Web Audio 1, 1.32.3.1) — is cloned as it is made,
      // and what cannot be, shared memory, which no realm here may share,
      // is its constructor's DataCloneError
      const handed: Any = { numberOfInputs: inputs, numberOfOutputs: outputs };
      for (const key of [
        'channelCount',
        'channelCountMode',
        'channelInterpretation',
        'outputChannelCount',
        'parameterData',
        'processorOptions',
      ]) {
        if (o[key] !== undefined) handed[key] = o[key];
      }
      const handedText = D.serialize?.(handed) ?? null;
      // its processor, made in its worklet's scope, whose port is the other
      // end of this one's, and what its constructor throws its
      // `processorerror` (1.32.4.2)
      const self = this;
      // and a `process` that throws, as a render reaches it, the same
      n.failed = (said: string) => {
        let init: Any = {};
        try {
          init = JSON.parse(said);
        } catch {}
        fire(
          self,
          D.ErrorEvent
            ? new D.ErrorEvent('processorerror', {
                message: String(init.message ?? ''),
                filename: String(init.filename ?? ''),
                lineno: Number(init.lineno) || 0,
                colno: Number(init.colno) || 0,
              })
            : new Event('processorerror'),
        );
      };
      n.port =
        handedText === null
          ? null
          : D.workletProcessor?.(
              c.worklet,
              processor,
              handedText,
              floor(timeOf(c) * c.sampleRate + 0.5),
              n.failed,
            );
      n.processed = !!n.port;
      if (!n.port) {
        const Channel = D.MessageChannel;
        n.port = Channel ? new Channel().port1 : null;
      }
      // each output's channels as the options give them (1.32.3.1)
      n.outputCounts = Array.isArray(o.outputChannelCount)
        ? o.outputChannelCount.map((x: Any) => +x >>> 0)
        : null;
      n.alive = true;
      n.names = [...map.keys()];
      // its processor runs whatever reaches it, from its context's render
      (c.worklets ??= new Set()).add(n);
      if (c.realtime) realtimePump(c);
    }
    get port(): Any {
      return slotOf(this, 'workletNode').port;
    }
    get parameters(): Any {
      return slotOf(this, 'workletNode').parameters;
    }
  }
  handler(AudioWorkletNode.prototype, 'processorerror');

  /**
   * A WAV file as an `AudioBuffer` at a context's rate, by straight-line
   * interpolation, and null for anything else: PCM of 8, 16, 24 or 32 bits,
   * or floats of 32. That is the one format with no decoder to bring, which
   * is the sound a page's interface makes: jspaint put a dialog over itself
   * for each it could not read. Everything else is the `EncodingError` a
   * browser gives what it cannot decode.
   */
  /** The element's resource a media element source plays, fetched again
   *  where the element's source has moved, and decoded where it is a WAV
   *  the page may read (`mediaBytes`). */
  const elementAudio = (n: Any): void => {
    const el = n.element;
    let url = '';
    try {
      url = String(el.currentSrc || el.src || '');
    } catch {
      // not a media element: silence
    }
    if (url === n.url) return;
    n.url = url;
    n.pcm = null;
    n.cursor = null;
    if (!url || !D.mediaBytes) return;
    D.mediaBytes(el).then(
      (bytes: Any) => {
        if (n.url !== url || !bytes) return;
        n.pcm = decodeWav(bytes, n.context.sampleRate);
      },
      () => {},
    );
  };
  /**
   * A quantum of what a media element plays (Web Audio 1, 1.21): its
   * resource from where the element was as it began to play, at its
   * volume, silence while it does not, and once begun played out to its
   * end however soon the element's clock says it ended. One the element's
   * clock has gone a long way from is sought to where the clock is.
   */
  const elementQuantum = (n: Any, rate: number): Bus => {
    const el = n.element;
    elementAudio(n);
    let paused = true;
    let ended = false;
    let at = 0;
    let gain = 1;
    let loop = false;
    try {
      paused = !!el.paused;
      ended = !!el.ended;
      at = +el.currentTime || 0;
      gain = el.muted ? 0 : +el.volume;
      loop = !!el.loop;
    } catch {
      return busOf(1);
    }
    if (!(gain >= 0)) gain = 1;
    const b = n.pcm ? apply(wmGet, slots, [n.pcm]) : null;
    const length = b ? b.length : 0;
    // where it was as it began to play, kept while it is paused, which its
    // resource arriving after the play does not move
    if (paused && !(ended && n.cursor !== null && n.cursor < length)) {
      n.held = at;
      n.cursor = null;
      return busOf(b ? b.channels.length : 1);
    }
    if (!b) return busOf(1);
    const out = busOf(b.channels.length);
    if (n.cursor === null) {
      n.cursor = floor((n.held ?? at) * rate);
    } else if (!ended && abs(at * rate - n.cursor) > rate / 2) {
      n.cursor = floor(at * rate);
    }
    for (let i = 0; i < QUANTUM; i += 1) {
      if (n.cursor >= length) {
        if (!loop || ended) break;
        n.cursor = 0;
      }
      for (let ch = 0; ch < out.length; ch += 1) {
        out[ch][i] = b.channels[ch][n.cursor] * gain;
      }
      n.cursor += 1;
    }
    return out;
  };
  const decodeWav = (data: Any, rate: number): Any => {
    const view = new DataView(data);
    const tag = (at: number): string =>
      String.fromCharCode(
        view.getUint8(at),
        view.getUint8(at + 1),
        view.getUint8(at + 2),
        view.getUint8(at + 3),
      );
    if (view.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') {
      return null;
    }
    let format = 0;
    let channels = 0;
    let fileRate = 0;
    let bits = 0;
    let start = -1;
    let bytes = 0;
    for (let at = 12; at + 8 <= view.byteLength;) {
      const size = view.getUint32(at + 4, true);
      if (tag(at) === 'fmt ' && at + 24 <= view.byteLength) {
        format = view.getUint16(at + 8, true);
        channels = view.getUint16(at + 10, true);
        fileRate = view.getUint32(at + 12, true);
        bits = view.getUint16(at + 22, true);
        // WAVE_FORMAT_EXTENSIBLE: the format is the sub-format's first word
        if (format === 0xfffe && at + 34 <= view.byteLength) {
          format = view.getUint16(at + 32, true);
        }
      } else if (tag(at) === 'data') {
        start = at + 8;
        bytes = Math.min(size, view.byteLength - start);
        break;
      }
      at += 8 + size + (size & 1);
    }
    const width = bits >> 3;
    const known =
      (format === 1 && [1, 2, 3, 4].includes(width)) ||
      (format === 3 && width === 4);
    if (!known || start < 0 || !channels || !fileRate) return null;
    const frames = floor(bytes / (width * channels));
    if (frames < 1) return null;
    const sample = (at: number): number => {
      if (format === 3) return view.getFloat32(at, true);
      if (width === 1) return (view.getUint8(at) - 128) / 128;
      if (width === 2) return view.getInt16(at, true) / 32768;
      if (width === 4) return view.getInt32(at, true) / 2147483648;
      const low = view.getUint16(at, true);
      return ((view.getInt8(at + 2) << 16) | low) / 8388608;
    };
    const length = max(1, floor((frames * rate) / fileRate));
    const out = new AudioBuffer({
      length,
      numberOfChannels: channels,
      sampleRate: rate,
    });
    for (let channel = 0; channel < channels; channel += 1) {
      const samples = out.getChannelData(channel);
      for (let i = 0; i < length; i += 1) {
        const place = (i * fileRate) / rate;
        const whole = floor(place);
        const next = whole + 1 < frames ? whole + 1 : whole;
        const a = sample(start + (whole * channels + channel) * width);
        const b = sample(start + (next * channels + channel) * width);
        samples[i] = a + (b - a) * (place - whole);
      }
    }
    return out;
  };

  const makeContext = (
    self: Any,
    sampleRate: number,
    realtime: boolean,
    channels = 2,
  ): Any => {
    const c: Any = {
      context: true,
      self,
      sampleRate,
      realtime,
      quantum: 128,
      state: 'suspended',
      time: 0,
      since: now(),
      scheduled: new Set<Any>(),
      destinations: new Set<Any>(),
      pending: false,
    };
    apply(wmSet, slots, [self, c]);
    const destination = new AudioDestinationNode(TOKEN);
    // a device's has its count from 1 to its most, and an offline one's
    // is its channels', for good (Web Audio 1, 1.5.4, 1.10); one input and
    // one output, as its table has it, though nothing reads the output
    makeNode(
      destination,
      c,
      SHAPE(
        1,
        1,
        channels,
        'explicit',
        realtime
          ? { maxCount: 2, maxError: 'IndexSizeError' }
          : { countFixed: 'InvalidStateError', modeFixed: 'InvalidStateError' },
      ),
      { destination: true },
    );
    c.destination = destination;
    const listener = new AudioListener(TOKEN);
    const l: Any = { listener: true };
    apply(wmSet, slots, [listener, l]);
    const owner = { context: c };
    for (const [k, v] of [
      ['positionX', 0],
      ['positionY', 0],
      ['positionZ', 0],
      ['forwardX', 0],
      ['forwardY', 0],
      ['forwardZ', -1],
      ['upX', 0],
      ['upY', 1],
      ['upZ', 0],
    ] as [string, number][]) {
      l[k] = param(owner, v);
    }
    c.listener = listener;
    return c;
  };

  /**
   * How a context's playback has gone (Web Audio 1, AudioPlaybackStats):
   * the time it has played, with no underrun, at its base latency once it
   * has played. A read takes the numbers for the rest of the task, a
   * microtask clearing them, so a page's script sees them hold still
   * however long it runs and move after an `await`.
   */
  class AudioPlaybackStats {
    constructor(token: Any = undefined, c: Any = undefined) {
      if (token !== TOKEN) throw illegalConstructor();
      apply(wmSet, slots, [this, { playbackStats: true, c, seen: null }]);
    }
    get underrunDuration(): number {
      return statsOf(this).underrunDuration;
    }
    get underrunEvents(): number {
      return statsOf(this).underrunEvents;
    }
    get totalDuration(): number {
      return statsOf(this).totalDuration;
    }
    get averageLatency(): number {
      return statsOf(this).averageLatency;
    }
    get minimumLatency(): number {
      return statsOf(this).minimumLatency;
    }
    get maximumLatency(): number {
      return statsOf(this).maximumLatency;
    }
    /** Starts the latencies over from the latency now, which is all of
     *  them then. */
    resetLatency(): void {
      const s = slotOf(this, 'playbackStats');
      s.seen = null;
    }
    toJSON(): Any {
      const seen = statsOf(this);
      return {
        underrunDuration: seen.underrunDuration,
        underrunEvents: seen.underrunEvents,
        totalDuration: seen.totalDuration,
        averageLatency: seen.averageLatency,
        minimumLatency: seen.minimumLatency,
        maximumLatency: seen.maximumLatency,
      };
    }
  }
  const statsOf = (self: Any): Any => {
    const s = slotOf(self, 'playbackStats');
    if (s.seen) return s.seen;
    const c = s.c;
    const total = timeOf(c);
    const latency = total > 0 ? c.baseLatency : 0;
    s.seen = {
      underrunDuration: 0,
      underrunEvents: 0,
      totalDuration: total,
      averageLatency: latency,
      minimumLatency: latency,
      maximumLatency: latency,
    };
    P.resolve().then(() => {
      s.seen = null;
    });
    return s.seen;
  };
  /** What a context plays to where that is no device (Web Audio 1,
   *  AudioSinkInfo): its `type`, `none`, a silent sink. */
  class AudioSinkInfo {
    constructor(token: Any = undefined, type: Any = undefined) {
      if (token !== TOKEN) throw illegalConstructor();
      apply(wmSet, slots, [this, { sinkInfo: true, type }]);
    }
    get type(): string {
      return slotOf(this, 'sinkInfo').type;
    }
  }
  /**
   * A `sinkId` as Web IDL reads `(DOMString or AudioSinkOptions)`: an
   * object is the dictionary, whose `type` is `none` or a `TypeError`, and
   * anything else a string. What it comes to is a sink id or a type.
   */
  const sinkIdOf = (v: Any): { id: string } | { type: string } => {
    if (v !== null && (typeof v === 'object' || typeof v === 'function')) {
      const type = v.type;
      if (type === undefined) {
        throw typeError(
          "Failed to read the 'type' property from 'AudioSinkOptions': Required member is undefined.",
        );
      }
      if (String(type) !== 'none') {
        throw typeError(
          `The provided value '${String(type)}' is not a valid enum value of type AudioSinkType.`,
        );
      }
      return { type: 'none' };
    }
    return { id: String(v) };
  };
  /** Whether a sink id names a sink there is: the default device alone,
   *  the empty string, since no output device is enumerated here (Web
   *  Audio 1, 1.2.4, step 4). */
  const sinkFound = (sink: { id: string } | { type: string }): boolean =>
    !('id' in sink) || sink.id === '';
  /** What `sinkId` reads for a sink: its id, or an `AudioSinkInfo`. */
  const sinkValue = (sink: { id: string } | { type: string }): Any =>
    'id' in sink ? sink.id : new AudioSinkInfo(TOKEN, sink.type);

  class AudioContext extends BaseAudioContext {
    constructor(options: Any = undefined) {
      super(TOKEN);
      const owner = ownerDocument();
      const o = dict(options, 'AudioContextOptions');
      if (
        o.latencyHint !== undefined &&
        typeof o.latencyHint !== 'number' &&
        !['interactive', 'balanced', 'playback'].includes(String(o.latencyHint))
      ) {
        throw typeError(
          `The provided value '${String(o.latencyHint)}' is not a valid enum value of type AudioContextLatencyCategory.`,
        );
      }
      const sink = o.sinkId === undefined ? { id: '' } : sinkIdOf(o.sinkId);
      const rate = o.sampleRate === undefined ? 48000 : float(o.sampleRate);
      if (rate < 3000 || rate > 768000) {
        throw domError(
          'sampleRate must be from 3000 to 768000.',
          'NotSupportedError',
        );
      }
      const quantum = renderSize(o.renderSizeHint, rate);
      const c = makeContext(this, rate, true);
      c.owner = owner;
      c.quantum = quantum;
      // a quantum of output, which a larger quantum makes later
      // a sink there is not is an `error` a task later, the default device
      // played to (Web Audio 1, 1.2.1, step 10)
      const found = sinkFound(sink);
      c.sink = found ? sink : { id: '' };
      c.sinkId = sinkValue(c.sink);
      c.sinkChanges = [];
      if (!found) setTimer(() => fire(this, new Event('error')), 0);
      c.baseLatency = quantum / rate;
      // allowed to start, as a context is where a page may play: it runs
      // once the task that made it is done, and says so (Web Audio 1.2.1),
      // or is interrupted where its frame holds it hidden
      setTimer(() => {
        if (c.state === 'suspended' && !c.suspendedByPage && !closing(c)) {
          setState(c, heldHidden() ? 'interrupted' : 'running');
        }
      }, 0);
      watchHidden(c);
    }
    get baseLatency(): number {
      return slotOf(this, 'context').baseLatency;
    }
    /** How far behind the output is: nothing, as there is no output. */
    get outputLatency(): number {
      slotOf(this, 'context');
      return 0;
    }
    getOutputTimestamp(): Any {
      const c = slotOf(this, 'context');
      return { contextTime: timeOf(c), performanceTime: now() };
    }
    resume(): Promise<void> {
      let c: Any;
      try {
        c = slotOf(this, 'context');
      } catch (error) {
        return P.reject(error);
      }
      if (!live(c)) return P.reject(notFullyActive());
      if (closing(c)) {
        return P.reject(
          domError('The context is closed.', 'InvalidStateError'),
        );
      }
      c.suspendedByPage = false;
      // a frame hidden around one its policy holds: interrupted, until the
      // frame shows, and the page told it cannot run now
      if (heldHidden()) {
        if (c.state === 'suspended') setState(c, 'interrupted');
        return P.reject(
          domError(
            "The AudioContext is interrupted: its frame's permissions policy disallows 'media-playback-while-not-visible'.",
            'InvalidStateError',
          ),
        );
      }
      return new P((resolve: Any) =>
        setTimer(() => {
          resolve(undefined);
          if (c.state === 'suspended' && !closing(c)) setState(c, 'running');
        }, 0),
      );
    }
    get playbackStats(): Any {
      const c = slotOf(this, 'context');
      return (c.stats ??= new AudioPlaybackStats(TOKEN, c));
    }
    get sinkId(): Any {
      return slotOf(this, 'context').sinkId;
    }
    /**
     * Plays to another sink (Web Audio 1, 1.2.3): one there is not is a
     * `NotFoundError`, the one it plays to already resolves at once, and
     * otherwise it changes a task later, a running context suspended
     * around it, its promise resolved before `sinkchange`. A context
     * closed before it changes rejects it.
     */
    setSinkId(sinkId: Any): Promise<void> {
      let c: Any;
      let sink: Any;
      try {
        c = slotOf(this, 'context');
        if (arguments.length < 1) {
          throw typeError(
            "Failed to execute 'setSinkId' on 'AudioContext': 1 argument required, but only 0 present.",
          );
        }
        sink = sinkIdOf(sinkId);
      } catch (error) {
        return P.reject(error);
      }
      if (!live(c)) return P.reject(notFullyActive());
      if (closing(c)) {
        return P.reject(
          domError('The context is closed.', 'InvalidStateError'),
        );
      }
      // a document `speaker-selection` is not allowed in chooses no sink
      // (Web Audio 1, 1.2.3, "sink identifier validation")
      if (
        call(
          'featureAllowed',
          'speaker-selection',
          c.owner ? c.owner._id : undefined,
        ) === false
      ) {
        return P.reject(
          domError(
            "Failed to execute 'setSinkId' on 'AudioContext': Access to the feature \"speaker-selection\" is disallowed by permissions policy.",
            'NotAllowedError',
          ),
        );
      }
      if (!sinkFound(sink)) {
        return P.reject(
          domError(`No audio output device is '${sink.id}'.`, 'NotFoundError'),
        );
      }
      const same =
        'id' in sink
          ? 'id' in c.sink && c.sink.id === sink.id
          : 'type' in c.sink && c.sink.type === sink.type;
      if (same) return P.resolve(undefined);
      return new P((resolve: Any, reject: Any) => {
        const change = { resolve, reject };
        c.sinkChanges.push(change);
        setTimer(() => {
          const at = c.sinkChanges.indexOf(change);
          if (at < 0) return;
          c.sinkChanges.splice(at, 1);
          const wasRunning = c.state === 'running';
          if (wasRunning) setState(c, 'suspended');
          c.sink = sink;
          c.sinkId = sinkValue(sink);
          resolve(undefined);
          setTimer(() => {
            fire(this, new Event('sinkchange'));
            if (wasRunning && c.state === 'suspended' && !closing(c)) {
              setState(c, 'running');
            }
          }, 0);
        }, 0);
      });
    }
    suspend(): Promise<void> {
      let c: Any;
      try {
        c = slotOf(this, 'context');
      } catch (error) {
        return P.reject(error);
      }
      if (!live(c)) return P.reject(notFullyActive());
      if (closing(c)) {
        return P.reject(
          domError('The context is closed.', 'InvalidStateError'),
        );
      }
      c.suspendedByPage = true;
      return new P((resolve: Any) =>
        setTimer(() => {
          resolve(undefined);
          if (
            (c.state === 'running' || c.state === 'interrupted') &&
            !closing(c)
          ) {
            setState(c, 'suspended');
          }
        }, 0),
      );
    }
    close(): Promise<void> {
      let c: Any;
      try {
        c = slotOf(this, 'context');
      } catch (error) {
        return P.reject(error);
      }
      if (!live(c)) return P.reject(notFullyActive());
      if (closing(c)) {
        return P.reject(
          domError('The context is closed.', 'InvalidStateError'),
        );
      }
      c.control = 'closed';
      for (const change of c.sinkChanges.splice(0)) {
        change.reject(domError('The context was closed.', 'InvalidStateError'));
      }
      return new P((resolve: Any) =>
        setTimer(() => {
          resolve(undefined);
          setState(c, 'closed');
        }, 0),
      );
    }
    createMediaStreamDestination(): Any {
      return new MediaStreamAudioDestinationNode(this);
    }
    createMediaStreamSource(mediaStream: Any): Any {
      return new MediaStreamAudioSourceNode(this, { mediaStream });
    }
    createMediaStreamTrackSource(mediaStreamTrack: Any): Any {
      return new MediaStreamTrackAudioSourceNode(this, { mediaStreamTrack });
    }
    createMediaElementSource(mediaElement: Any): Any {
      return new MediaElementAudioSourceNode(this, { mediaElement });
    }
  }

  /** What an offline rendering ends with (Web Audio 1, 1.4.2). */
  /** What a script processor's `audioprocess` carries (Web Audio 1, 1.34):
   *  its block of input, the buffer it is to fill, and when what it fills
   *  plays. */
  class AudioProcessingEvent extends Event {
    _playbackTime: number;
    _inputBuffer: Any;
    _outputBuffer: Any;
    constructor(type: Any, init: Any = undefined) {
      if (arguments.length < 2) {
        throw typeError(
          `Failed to construct 'AudioProcessingEvent': 2 arguments required, but only ${arguments.length} present.`,
        );
      }
      const d = dict(init, 'AudioProcessingEventInit');
      for (const key of ['inputBuffer', 'outputBuffer']) {
        if (!isA(d[key], 'audioBuffer')) {
          throw typeError(
            `Failed to construct 'AudioProcessingEvent': member ${key} is not of type 'AudioBuffer'.`,
          );
        }
      }
      super(type, init);
      this._playbackTime = finite(d.playbackTime, 'double value');
      this._inputBuffer = d.inputBuffer;
      this._outputBuffer = d.outputBuffer;
    }
    get playbackTime(): number {
      return this._playbackTime;
    }
    get inputBuffer(): Any {
      return this._inputBuffer;
    }
    get outputBuffer(): Any {
      return this._outputBuffer;
    }
  }

  class OfflineAudioCompletionEvent extends Event {
    _renderedBuffer: Any;
    constructor(type: Any, init: Any = undefined) {
      if (arguments.length < 2) {
        throw typeError(
          `Failed to construct 'OfflineAudioCompletionEvent': 2 arguments required, but only ${arguments.length} present.`,
        );
      }
      const d = dict(init, 'OfflineAudioCompletionEventInit');
      if (!isA(d.renderedBuffer, 'audioBuffer')) {
        throw typeError(
          "Failed to construct 'OfflineAudioCompletionEvent': member renderedBuffer is not of type 'AudioBuffer'.",
        );
      }
      super(type, init);
      this._renderedBuffer = d.renderedBuffer;
    }
    get renderedBuffer(): Any {
      return this._renderedBuffer;
    }
  }

  /**
   * A context that renders as fast as it can into a buffer (Web Audio 1,
   * 1.3): what it renders is silence, as every node here is, `length`
   * frames of it in as many channels as it was made with, handed over a
   * task after `startRendering`, with `complete`.
   */
  class OfflineAudioContext extends BaseAudioContext {
    constructor(
      contextOptions: Any,
      length: Any = undefined,
      sampleRate: Any = undefined,
    ) {
      super(TOKEN);
      const owner = ownerDocument();
      let channels: Any;
      let frames: Any;
      let rate: Any;
      let hint: Any;
      let unbounded = false;
      if (
        arguments.length === 1 &&
        contextOptions !== null &&
        typeof contextOptions === 'object'
      ) {
        const o = dict(contextOptions, 'OfflineAudioContextOptions');
        if (o.sampleRate === undefined) {
          throw typeError(
            "Failed to construct 'OfflineAudioContext': required member sampleRate is undefined.",
          );
        }
        channels = o.numberOfChannels === undefined ? 1 : o.numberOfChannels;
        // null, its default, is a render with no end, rendered a chunk at a
        // time (incremental rendering, `startRendering(chunkSize)`)
        frames = o.length;
        unbounded = frames === null || frames === undefined;
        rate = o.sampleRate;
        hint = o.renderSizeHint;
      } else {
        if (arguments.length < 3) {
          throw typeError(
            `Failed to construct 'OfflineAudioContext': 3 arguments required, but only ${arguments.length} present.`,
          );
        }
        channels = contextOptions;
        frames = length;
        rate = sampleRate;
      }
      const count = +channels >>> 0;
      const total = unbounded ? 1 : +frames >>> 0;
      const hz = float(rate);
      if (count < 1 || count > 32) {
        throw domError(
          'numberOfChannels must be from 1 to 32.',
          'NotSupportedError',
        );
      }
      if (total < 1) {
        throw domError('length must be at least 1.', 'NotSupportedError');
      }
      if (hz < 3000 || hz > 768000) {
        throw domError(
          'sampleRate must be from 3000 to 768000.',
          'NotSupportedError',
        );
      }
      const quantum = renderSize(hint, hz);
      const c = makeContext(this, hz, false, count);
      c.owner = owner;
      c.quantum = quantum;
      c.length = unbounded ? null : total;
      c.channels = count;
      /** Whether a render was ever asked for, which the first
       *  `startRendering` turns the context to `running` for. */
      c.rendering = false;
      /** The frames the renders asked for so far take up, and each render
       *  not yet done: where it starts, how many frames, and its promise. */
      c.committed = 0;
      c.queue = [];
      /** Its suspensions, each a frame and what resolves its promise. */
      c.suspends = new Map<number, Any>();
      c.paused = false;
    }
    get length(): number | null {
      return slotOf(this, 'context').length;
    }
    /**
     * Renders the next `chunkSize` frames, rounded up to whole quanta and
     * cut to what is left of a length, or with none given what is left, or
     * a quantum where there is no length (incremental rendering). Each call
     * is a buffer of its own frames, in the order asked; a call once every
     * frame is asked for is an `InvalidStateError`, and the context closes
     * once the last of a length is rendered, after its promise.
     */
    startRendering(chunkSize: Any = undefined): Promise<Any> {
      let c: Any;
      try {
        c = slotOf(this, 'context');
      } catch (error) {
        return P.reject(error);
      }
      if (!live(c)) return P.reject(notFullyActive());
      const left = c.length === null ? Infinity : c.length - c.committed;
      if (closing(c) || left <= 0) {
        return P.reject(
          domError(
            closing(c)
              ? 'The context is closed.'
              : 'The context has rendered all its frames already.',
            'InvalidStateError',
          ),
        );
      }
      const frames =
        chunkSize === undefined
          ? c.length === null
            ? c.quantum
            : left
          : min(left, max(1, ceil((+chunkSize >>> 0) / c.quantum)) * c.quantum);
      const start = c.committed;
      c.committed += frames;
      return new P((resolve: Any, reject: Any) => {
        c.queue.push({ start, frames, resolve, reject, out: null });
        if (!c.rendering) {
          c.rendering = true;
          // it runs at once, says so a task later, and only then renders
          // (Web Audio 1, 1.3.3: its control thread state is running)
          setState(c, 'running');
          setTimer(() => setTimer(() => renderOn(c), 0), 0);
        } else if (!c.busy) {
          setTimer(() => renderOn(c), 0);
        }
      });
    }
    /** Ends it (incremental rendering): each render not done is an
     *  `AbortError`, each suspension not reached an `InvalidStateError`,
     *  and nothing is `complete`. */
    close(): Promise<void> {
      let c: Any;
      try {
        c = slotOf(this, 'context');
      } catch (error) {
        return P.reject(error);
      }
      if (!live(c)) return P.reject(notFullyActive());
      if (closing(c)) {
        return P.reject(
          domError('The context is closed.', 'InvalidStateError'),
        );
      }
      c.control = 'closed';
      const queued = c.queue.splice(0);
      for (const chunk of queued) {
        chunk.reject(domError('The context was closed.', 'AbortError'));
      }
      const suspends = [...c.suspends.values()];
      c.suspends.clear();
      for (const s of suspends) {
        s.reject(domError('The context was closed.', 'InvalidStateError'));
      }
      return new P((resolve: Any) =>
        setTimer(() => {
          resolve(undefined);
          setState(c, 'closed');
        }, 0),
      );
    }
    resume(): Promise<void> {
      let c: Any;
      try {
        c = slotOf(this, 'context');
      } catch (error) {
        return P.reject(error);
      }
      if (!live(c)) return P.reject(notFullyActive());
      if (closing(c) || !c.rendering) {
        return P.reject(
          domError(
            c.rendering
              ? 'The context is closed.'
              : 'The context has not started rendering.',
            'InvalidStateError',
          ),
        );
      }
      return new P((resolve: Any) =>
        setTimer(() => {
          resolve(undefined);
          if (!c.paused) return;
          c.paused = false;
          setState(c, 'running');
          setTimer(() => renderOn(c), 0);
        }, 0),
      );
    }
    /** A suspension of its render at a time, rounded up to a render
     *  quantum (Web Audio 1, 1.3.3): one of a time that has gone, or of
     *  its end or past it, or of a quantum another suspension has, is an
     *  `InvalidStateError`, as a context closed is; and what is no time, a
     *  `TypeError`, as the promise's. */
    suspend(suspendTime: Any): Promise<void> {
      let c: Any;
      let frame: number;
      try {
        c = slotOf(this, 'context');
        if (!live(c)) return P.reject(notFullyActive());
        if (arguments.length < 1) {
          throw typeError(
            "Failed to execute 'suspend' on 'OfflineAudioContext': 1 argument required, but only 0 present.",
          );
        }
        frame =
          ceil(
            (finite(suspendTime, 'double value') * c.sampleRate) / c.quantum,
          ) * c.quantum;
      } catch (error) {
        return P.reject(error);
      }
      const at = round(c.time * c.sampleRate);
      const refused = closing(c)
        ? 'The context is closed.'
        : frame < 0
          ? 'A suspension cannot be at a negative time.'
          : frame < at || (frame === at && c.rendering)
            ? `A suspension cannot be at frame ${frame}, which the render has reached.`
            : c.length !== null && frame >= c.length
              ? `A suspension cannot be at frame ${frame}, at or past the end of the render.`
              : c.suspends.has(frame)
                ? `A suspension is at frame ${frame} already.`
                : '';
      if (refused) return P.reject(domError(refused, 'InvalidStateError'));
      return new P((resolve: Any, reject: Any) => {
        const told: Any = (value: Any) => resolve(value);
        told.reject = reject;
        c.suspends.set(frame, told);
      });
    }
  }
  // --- the offline render (Web Audio 1, 2.4) -------------------------------

  /** How many frames a render quantum is: the context's whose quantum is
   *  rendering (`renderQuantum` sets it), since one renders at a time. */
  let QUANTUM = 128;
  /**
   * A context's render quantum size, from its `renderSizeHint` (Web Audio
   * 1, AudioContextOptions): `default` and `hardware` are 128, and a number
   * is an `unsigned long`, honoured where it is at least 1 and no more than
   * six seconds of frames, and else refused. -1 is the largest `unsigned
   * long`, which is refused as such.
   */
  const renderSize = (hint: Any, rate: number): number => {
    if (hint === undefined) return 128;
    if (typeof hint !== 'number') {
      const name = String(hint);
      if (name === 'default' || name === 'hardware') return 128;
      throw typeError(
        `The provided value '${name}' is not a valid enum value of type AudioContextRenderSizeCategory.`,
      );
    }
    const n = hint >>> 0;
    if (!Number.isFinite(hint) || n < 1 || n > floor(6 * rate)) {
      throw domError(
        `renderSizeHint ${n} is not from 1 to ${floor(6 * rate)} frames.`,
        'NotSupportedError',
      );
    }
    return n;
  };
  /** A bus: a quantum's samples, a channel each. */
  type Bus = Any[];
  const busOf = (channels: number): Bus => {
    const bus: Bus = [];
    for (let i = 0; i < channels; i += 1) bus.push(new F32(QUANTUM));
    return bus;
  };
  const SPEAKERS = [1, 2, 4, 6];
  /** `input` added into `out`, up- or down-mixed to its channels as a
   *  node's channel interpretation has it (Web Audio 1, 1.5.5). */
  const mixInto = (out: Bus, input: Bus, interpretation: string): void => {
    const from = input.length;
    const to = out.length;
    const addTo = (o: Any, x: Any, k = 1): void => {
      for (let i = 0; i < QUANTUM; i += 1) o[i] += x[i] * k;
    };
    if (
      from === to ||
      interpretation === 'discrete' ||
      !SPEAKERS.includes(from) ||
      !SPEAKERS.includes(to)
    ) {
      // channel for channel, what is left over dropped or left silent
      for (let ch = 0; ch < min(from, to); ch += 1) addTo(out[ch], input[ch]);
      return;
    }
    const h = sqrt(0.5);
    if (from < to) {
      if (from === 1) {
        if (to === 6) addTo(out[2], input[0]);
        else {
          addTo(out[0], input[0]);
          addTo(out[1], input[0]);
        }
      } else if (from === 4 && to === 6) {
        // quad into 5.1: its surrounds into 5.1's, its centre and LFE
        // silent (Web Audio 1, 1.5.5)
        addTo(out[0], input[0]);
        addTo(out[1], input[1]);
        addTo(out[4], input[2]);
        addTo(out[5], input[3]);
      } else {
        // stereo into quad or 5.1: its channels where they are
        for (let ch = 0; ch < from; ch += 1) addTo(out[ch], input[ch]);
      }
      return;
    }
    // down: what the speakers' layouts make of it
    const [l, r, a, b, c, d] = input;
    if (to === 1) {
      if (from === 2) {
        addTo(out[0], l, 0.5);
        addTo(out[0], r, 0.5);
      } else if (from === 4) {
        for (const x of [l, r, a, b]) addTo(out[0], x, 0.25);
      } else {
        addTo(out[0], l, h);
        addTo(out[0], r, h);
        addTo(out[0], a);
        addTo(out[0], c, 0.5);
        addTo(out[0], d, 0.5);
      }
    } else if (to === 2) {
      if (from === 4) {
        addTo(out[0], l, 0.5);
        addTo(out[0], a, 0.5);
        addTo(out[1], r, 0.5);
        addTo(out[1], b, 0.5);
      } else {
        addTo(out[0], l);
        addTo(out[0], a, h);
        addTo(out[0], c, h);
        addTo(out[1], r);
        addTo(out[1], a, h);
        addTo(out[1], d, h);
      }
    } else {
      // 5.1 into quad
      addTo(out[0], l);
      addTo(out[0], a, h);
      addTo(out[1], r);
      addTo(out[1], a, h);
      addTo(out[2], c);
      addTo(out[3], d);
    }
  };

  /** A node's sources into one input, and the bus of each it reads. */
  const sourcesOf = (
    n: Any,
    input: number,
    outputsOf: (m: Any) => Bus[],
  ): Bus[] => {
    const buses: Bus[] = [];
    for (const m of n.inputs) {
      for (const link of m.connections) {
        if (link.to === n && link.input === input) {
          const bus = outputsOf(m)[link.output];
          // a scheduled source counts only for a quantum it plays part of,
          // its only time actively processing (Web Audio 1, 1.8), and so do
          // a merger, while something actively processing reaches it, a
          // convolver, until its response's tail has gone by, and a stream
          // source, while its track is live
          if (
            (m.scheduled || m.merger || m.convolver || m.streamSource) &&
            m.playedAt !== m.quantum
          ) {
            continue;
          }
          if (bus) buses.push(bus);
        }
      }
    }
    return buses;
  };
  /** An input's bus, its sources mixed to its computed number of channels
   *  (Web Audio 1, 1.5.4), or null where nothing is connected. */
  const inputBus = (
    n: Any,
    input: number,
    outputsOf: (m: Any) => Bus[],
  ): Bus | null => {
    const buses = sourcesOf(n, input, outputsOf);
    if (!buses.length) return null;
    let most = 1;
    for (const bus of buses) most = max(most, bus.length);
    const channels =
      n.mode === 'max'
        ? most
        : n.mode === 'clamped-max'
          ? min(most, n.count)
          : n.count;
    const out = busOf(channels);
    for (const bus of buses) mixInto(out, bus, n.interpretation);
    return out;
  };

  /** A parameter's values over a quantum (Web Audio 1, 1.6.3): its
   *  automation, and what is connected to it mixed down to one channel,
   *  added, the sum held to its nominal range; once per quantum where it
   *  is `k-rate`. */
  const paramValues = (
    p: Any,
    frame0: number,
    rate: number,
    outputsOf: (m: Any) => Bus[],
  ): Any => {
    const out = new F32(QUANTUM);
    let input: Any = null;
    if (p.inputs?.size) {
      const mono = busOf(1);
      for (const m of p.inputs) {
        for (const link of m.connections) {
          if (link.to !== p) continue;
          const bus = outputsOf(m)[link.output];
          if (bus) mixInto(mono, bus, 'speakers');
        }
      }
      input = mono[0];
    }
    const k = p.rate === 'k-rate';
    if (!p.events.length && !input) {
      out.fill(min(p.maxValue, max(p.minValue, p.intrinsic)));
      return out;
    }
    for (let i = 0; i < QUANTUM; i += 1) {
      if (k && i > 0) {
        out[i] = out[0];
        continue;
      }
      const v =
        (p.events.length ? automatedAt(p, (frame0 + i) / rate) : p.intrinsic) +
        (input ? input[i] : 0);
      // what is no number is its default (Web Audio 1, 1.6.3)
      out[i] = v !== v ? p.defaultValue : min(p.maxValue, max(p.minValue, v));
    }
    return out;
  };

  /** Whether a scheduled source plays at a frame: at or after its start,
   *  and before its stop. */
  const playsAt = (n: Any, frame: number, rate: number): boolean =>
    n.start !== null &&
    frame >= n.start * rate - 1e-6 &&
    (n.stop === null || frame < n.stop * rate - 1e-6);

  /** One period of a waveform its Fourier coefficients make, up to
   *  `harmonics` of them, kept by the wave and the count. */
  const TABLE = 4096;
  const tables = new WeakMap<object, Map<number, Any>>();
  const BASIC: Record<string, object> = {};
  const waveTable = (n: Any, harmonics: number): Any => {
    const key = n.type === 'custom' ? n.wave : (BASIC[n.type] ??= {});
    let byCount = tables.get(key);
    if (!byCount) tables.set(key, (byCount = new Map()));
    let table = byCount.get(harmonics);
    if (table) return table;
    table = new F32(TABLE);
    const real: number[] = [];
    const imag: number[] = [];
    for (let k = 1; k <= harmonics; k += 1) {
      let a = 0;
      let b = 0;
      if (n.type === 'custom') {
        a = n.wave.real[k] ?? 0;
        b = n.wave.imag[k] ?? 0;
      } else if (n.type === 'square') b = k % 2 ? 4 / (k * PI) : 0;
      else if (n.type === 'sawtooth') b = ((k % 2 ? 1 : -1) * 2) / (k * PI);
      else if (n.type === 'triangle') {
        b = k % 2 ? (8 * sin((k * PI) / 2)) / (k * PI) ** 2 : 0;
      }
      real.push(a);
      imag.push(b);
    }
    let peak = 0;
    for (let i = 0; i < TABLE; i += 1) {
      const x = (2 * PI * i) / TABLE;
      let v = 0;
      for (let k = 1; k <= harmonics; k += 1) {
        if (real[k - 1]) v += real[k - 1] * cos(k * x);
        if (imag[k - 1]) v += imag[k - 1] * sin(k * x);
      }
      table[i] = v;
      peak = max(peak, abs(v));
    }
    // a custom wave is normalized where it asked to be, and the built-in
    // ones always are (Web Audio 1, 1.30)
    const normalize = n.type !== 'custom' || n.wave.normalize;
    if (normalize && peak > 0) {
      for (let i = 0; i < TABLE; i += 1) table[i] /= peak;
    }
    byCount.set(harmonics, table);
    return table;
  };

  /** What a node puts out over a quantum: a bus for each output. */
  const processNode = (
    n: Any,
    frame0: number,
    rate: number,
    outputsOf: (m: Any) => Bus[],
  ): Bus[] => {
    const silence = (): Bus[] => {
      const outs: Bus[] = [];
      for (let o = 0; o < n.shape.outputs; o += 1) outs.push(busOf(1));
      return outs;
    };
    const values = (p: Any): Any =>
      paramValues(paramSlot(p), frame0, rate, outputsOf);
    if (n.scheduled) n.quantum = frame0;
    if (n.elementSource) return [elementQuantum(n, rate)];
    if (n.streamSource) return [streamQuantum(n, frame0, rate)];
    if (n.constant) {
      const offset = values(n.offset);
      const out = busOf(1);
      for (let i = 0; i < QUANTUM; i += 1) {
        if (playsAt(n, frame0 + i, rate)) {
          out[0][i] = offset[i];
          n.playedAt = frame0;
        }
      }
      return [out];
    }
    if (n.oscillator) {
      const frequency = values(n.frequency);
      const detune = values(n.detune);
      const out = busOf(1);
      const nyquist = rate / 2;
      n.phase ??= 0;
      for (let i = 0; i < QUANTUM; i += 1) {
        if (!playsAt(n, frame0 + i, rate)) continue;
        n.playedAt = frame0;
        const f = frequency[i] * pow(2, detune[i] / 1200);
        // a computed frequency past Nyquist is silence (Web Audio 1, 1.27)
        if (!(abs(f) < nyquist)) continue;
        if (n.type === 'sine') out[0][i] = sin(2 * PI * n.phase);
        else {
          const harmonics = f
            ? max(1, min(TABLE / 2, floor(nyquist / abs(f))))
            : 1;
          // a band of harmonics a power of two wide, so few tables are made
          const band = 2 ** floor(Math.log2(harmonics));
          const table = waveTable(n, band);
          const at = (n.phase - floor(n.phase)) * TABLE;
          const i0 = floor(at);
          const frac = at - i0;
          out[0][i] =
            table[i0 % TABLE] * (1 - frac) + table[(i0 + 1) % TABLE] * frac;
        }
        n.phase += f / rate;
        n.phase -= floor(n.phase);
      }
      return [out];
    }
    if (n.bufferSource) {
      const b = n.content;
      if (!b) return [busOf(1)];
      const out = busOf(b.channels.length);
      // its computed playback rate, at k-rate, what is connected to either
      // parameter added (Web Audio 1, 1.9.4)
      const speed =
        values(n.playbackRate)[0] * pow(2, values(n.detune)[0] / 1200);
      const step = (speed * b.sampleRate) / rate;
      const length = b.length;
      const duration = length / b.sampleRate;
      // its loop, its start clamped to the buffer and its end to its
      // duration, and the whole buffer where its end is none or not after
      // its start (Web Audio 1, 1.9.5, as WPT's negative rates have it)
      let loopStart = max(0, n.loopStart);
      let loopEnd = min(duration, n.loopEnd);
      if (!(n.loopEnd > 0) || !(loopStart < loopEnd)) {
        loopStart = 0;
        loopEnd = duration;
      }
      const ls = loopStart * b.sampleRate;
      // no further than the buffer, which seconds and back can pass by a
      // hair: (65201 / 48000) * 48000 is 65201.00000000001
      const le = min(length, loopEnd * b.sampleRate);
      for (let i = 0; i < QUANTUM; i += 1) {
        const frame = frame0 + i;
        if (n.done || !playsAt(n, frame, rate)) continue;
        if (n.pos === undefined) {
          // where it starts in the buffer, and how far into its first
          // frame its start falls (Web Audio 1, 1.9.5, sub-sample accuracy)
          n.pos = n.offset * b.sampleRate;
          // into its loop the way it plays: forwards from past its end, or
          // backwards from before its start, at its start; backwards from
          // past its end it plays down into it; and backwards with no loop
          // from past the buffer, at its end
          if (n.loop && step >= 0 && n.pos >= le) n.pos = ls;
          else if (n.loop && step < 0 && n.pos < ls) n.pos = ls;
          else if (!n.loop && step < 0 && n.pos > length) n.pos = length;
          // a start a hair past this frame, as seconds and back make one
          // ((90 / 44100) * 44100 is 90.00000000000001), starts at it, or the
          // position before the buffer would end it unplayed
          const into = max(0, frame - n.start * rate);
          n.pos += into * step;
          // how much of its duration that fraction of a frame already took
          n.played = into * abs(step);
        }
        if (n.length !== null && n.played >= n.length * b.sampleRate - 1e-9) {
          n.done = true;
          continue;
        }
        let pos = n.pos;
        if (n.loop && le > ls) {
          // wrapping the way it plays
          if (step >= 0) while (pos >= le) pos -= le - ls;
          else while (pos < ls) pos += le - ls;
        } else if (step < 0 && pos >= length) {
          // backwards from the buffer's end: silence until it is in it
          n.pos = pos + step;
          n.played += abs(step);
          continue;
        } else if (pos < 0 || pos >= length) {
          n.done = true;
          continue;
        }
        n.playedAt = frame0;
        const i0 = floor(pos);
        const frac = pos - i0;
        let i1 = i0 + 1;
        if (n.loop && le > ls && i1 >= le) i1 = floor(ls) + (i1 - ceil(le));
        for (let ch = 0; ch < out.length; ch += 1) {
          const data = b.channels[ch];
          const a = data[i0] ?? 0;
          // past its last frame, the line through the last two goes on, as
          // browsers have it, so buffers played one after another at
          // another rate meet where the wave does
          const next =
            i1 < length ? data[i1] : i0 > 0 ? 2 * a - data[i0 - 1] : 0;
          out[ch][i] = frac ? a + (next - a) * frac : a;
        }
        n.pos = pos + step;
        n.played += abs(step);
      }
      return [out];
    }
    if (n.splitter) {
      const input = inputBus(n, 0, outputsOf);
      const outs: Bus[] = [];
      for (let o = 0; o < n.shape.outputs; o += 1) {
        const bus = busOf(1);
        if (input && input[o]) bus[0].set(input[o]);
        outs.push(bus);
      }
      return outs;
    }
    if (n.merger) {
      n.quantum = frame0;
      const out = busOf(n.shape.inputs);
      for (let k = 0; k < n.shape.inputs; k += 1) {
        const input = inputBus(n, k, outputsOf);
        if (input) {
          out[k].set(input[0]);
          n.playedAt = frame0;
        }
      }
      return [out];
    }
    const input = n.shape.inputs ? inputBus(n, 0, outputsOf) : null;
    if (n.gainNode) {
      const gain = values(n.gain);
      if (!input) return [busOf(1)];
      for (const channel of input) {
        for (let i = 0; i < QUANTUM; i += 1) channel[i] *= gain[i];
      }
      return [input];
    }
    if (n.delayNode) {
      const delay = values(n.delayTime);
      const bus = input ?? busOf(1);
      const size = delayRing(n, bus.length, rate);
      // each frame written before it is read, as the loop below does
      const start = n.write;
      for (let i = 0; i < QUANTUM; i += 1) {
        delayWrite(n, bus, i, (start + i) % size);
      }
      const channels = delayChannels(n, delay, rate, size, 0, (i) => start + i);
      const out = busOf(channels);
      for (let i = 0; i < QUANTUM; i += 1) {
        const at = start + i - delay[i] * rate;
        const i0 = floor(at);
        const frac = at - i0;
        for (let ch = 0; ch < channels; ch += 1) {
          const ring = n.ring[ch];
          const a = ring[((i0 % size) + size) % size];
          const c2 = ring[(((i0 + 1) % size) + size) % size];
          out[ch][i] = a + (c2 - a) * frac;
        }
      }
      n.write = start + QUANTUM;
      return [out];
    }
    if (n.stereo) {
      const pan = values(n.pan);
      const out = busOf(2);
      if (!input) return [out];
      for (let i = 0; i < QUANTUM; i += 1) {
        const x = pan[i];
        if (input.length === 1) {
          const g = ((x + 1) / 2) * (PI / 2);
          out[0][i] = input[0][i] * cos(g);
          out[1][i] = input[0][i] * sin(g);
        } else if (x <= 0) {
          const g = (x + 1) * (PI / 2);
          out[0][i] = input[0][i] + input[1][i] * cos(g);
          out[1][i] = input[1][i] * sin(g);
        } else {
          const g = x * (PI / 2);
          out[0][i] = input[0][i] * cos(g);
          out[1][i] = input[1][i] + input[0][i] * sin(g);
        }
      }
      return [out];
    }
    if (n.shaper) {
      // silence, or nothing connected, is shaped too: a curve that is not
      // 0 at 0 makes something of it, as WPT's silent-inputs holds
      const curve = n.curve;
      if (!curve || !curve.length) return [input ?? busOf(1)];
      const bus = input ?? busOf(1);
      const last = curve.length - 1;
      for (const channel of bus) {
        for (let i = 0; i < QUANTUM; i += 1) {
          const v = (last * (channel[i] + 1)) / 2;
          if (v <= 0) channel[i] = curve[0];
          else if (v >= last) channel[i] = curve[last];
          else {
            const k = floor(v);
            channel[i] = curve[k] + (curve[k + 1] - curve[k]) * (v - k);
          }
        }
      }
      return [bus];
    }
    if (n.biquad) {
      const frequency = values(n.frequency);
      const detune = values(n.detune);
      const q = values(n.Q);
      const gain = values(n.gain);
      const bus = input ?? busOf(1);
      if (!n.state || n.state.length !== bus.length) {
        n.state = bus.map(() => new F32(4));
      }
      const out = busOf(bus.length);
      let coef: number[] = [];
      let key = '';
      for (let i = 0; i < QUANTUM; i += 1) {
        const f = frequency[i] * pow(2, detune[i] / 1200);
        const k = `${f} ${q[i]} ${gain[i]}`;
        if (k !== key) {
          key = k;
          coef = biquadCoefficients(n.type, f / (rate / 2), q[i], gain[i]);
        }
        const [b0, b1, b2, a1, a2] = coef;
        for (let ch = 0; ch < bus.length; ch += 1) {
          // x1, x2, y1, y2
          const st = n.state[ch];
          const x = bus[ch][i];
          const y = b0 * x + b1 * st[0] + b2 * st[1] - a1 * st[2] - a2 * st[3];
          st[1] = st[0];
          st[0] = x;
          st[3] = st[2];
          st[2] = y;
          out[ch][i] = y;
        }
      }
      return [out];
    }
    if (n.iir) {
      const bus = input ?? busOf(1);
      const b = n.feedforward;
      const a = n.feedback;
      const order = max(b.length, a.length);
      if (!n.history || n.history.length !== bus.length) {
        n.history = bus.map(() => ({
          x: new Float64Array(order),
          y: new Float64Array(order),
          at: 0,
        }));
      }
      const out = busOf(bus.length);
      for (let ch = 0; ch < bus.length; ch += 1) {
        const h = n.history[ch];
        for (let i = 0; i < QUANTUM; i += 1) {
          const x = bus[ch][i];
          let y = b[0] * x;
          for (let k = 1; k < order; k += 1) {
            const back = (h.at - k + order * 2) % order;
            if (k < b.length) y += b[k] * h.x[back];
            if (k < a.length) y -= a[k] * h.y[back];
          }
          y /= a[0];
          h.x[h.at] = x;
          h.y[h.at] = y;
          h.at = (h.at + 1) % order;
          out[ch][i] = y;
        }
      }
      return [out];
    }
    if (n.convolver) {
      // actively processing while its input is, and for its response's
      // length after (Web Audio 1, 1.19)
      n.quantum = frame0;
      if (input) n.heardAt = frame0;
      const tail = n.content ? n.content.length : 0;
      if (n.heardAt !== undefined && frame0 < n.heardAt + QUANTUM + tail) {
        n.playedAt = frame0;
      }
      const b = n.content;
      if (!b) return [busOf(1)];
      const response: Any[] = b.channels;
      const bus = input ?? busOf(1);
      // a stereo input, or a mono one where the response is more than mono
      // (Web Audio 1, 1.19.4)
      const inputs = convolverInputs(
        n,
        bus.length === 1 && response.length > 1 ? [bus[0], bus[0]] : bus,
      );
      const scale = n.normalize ? convolverScale(b) : 1;
      const m = b.length;
      // a long response is convolved a partition at a time in frequency
      if (m > 256) return [partitioned(n, b, inputs, scale)];
      if (!n.past || n.past[0].length !== m + QUANTUM) {
        n.past = inputs.map(() => new F32(m + QUANTUM));
      }
      // a channel the input gained holds the past as it is up-mixed
      while (n.past.length < inputs.length) {
        n.past.push(n.upmixes ? new F32(n.past[0]) : new F32(m + QUANTUM));
      }
      // what each input was, its last `m` frames before this quantum's
      const x = inputs.map((channel: Any, k: number) => {
        const past = n.past[k];
        past.copyWithin(0, QUANTUM);
        past.set(channel, m);
        return past;
      });
      const fir = (signal: Any, h: Any, out: Any): void => {
        for (let i = 0; i < QUANTUM; i += 1) {
          let y = 0;
          for (let k = 0; k < m; k += 1) {
            if (h[k]) y += h[k] * signal[m + i - k];
          }
          out[i] += y * scale;
        }
      };
      let out: Bus;
      if (response.length === 1) {
        out = busOf(x.length);
        for (let ch = 0; ch < x.length; ch += 1)
          fir(x[ch], response[0], out[ch]);
      } else if (response.length === 2) {
        out = busOf(2);
        fir(x[0], response[0], out[0]);
        fir(x[1], response[1], out[1]);
      } else {
        out = busOf(2);
        fir(x[0], response[0], out[0]);
        fir(x[1], response[2], out[0]);
        fir(x[0], response[1], out[1]);
        fir(x[1], response[3], out[1]);
      }
      return [out];
    }
    if (n.analyser) {
      // what it analyses is its input down-mixed to mono (Web Audio 1,
      // 1.8.1), its newest samples kept as far back as the largest size
      const bus = input ?? busOf(1);
      const mono = busOf(1);
      mixInto(mono, bus, 'speakers');
      if (!n.recent) {
        n.recent = new F32(32768);
        n.recentAt = 0;
      }
      for (let i = 0; i < QUANTUM; i += 1) {
        n.recent[n.recentAt] = mono[0][i];
        n.recentAt = (n.recentAt + 1) % n.recent.length;
      }
      return [bus];
    }
    if (n.script) return processScript(n, input, frame0, rate);
    if (n.workletNode) return processWorklet(n, frame0, outputsOf, values);
    if (n.panner) return processPanner(n, input, values);
    return silence();
  };
  /**
   * A panner's quantum (Web Audio 1, 1.26 and 6): the source's azimuth from
   * the listener, panned with equal power, and the gains of its distance
   * model and its cone, each frame where a position or an orientation moves
   * over the quantum. `HRTF` is panned with equal power too, since no
   * measured head-related responses are here, and then through each ear's
   * pinna as Brown and Duda's structural model has it (`pinna`), so a
   * source above sounds other than one below.
   */
  const processPanner = (
    n: Any,
    input: Bus | null,
    values: (p: Any) => Any,
  ): Bus[] => {
    const out = busOf(2);
    if (!input) return [out];
    const l = apply(wmGet, slots, [n.context.listener]);
    const read = (owner: Any, keys: string[]): Any[] =>
      keys.map((k) => values(owner[k]));
    const [px, py, pz, ox, oy, oz] = read(n, [
      'positionX',
      'positionY',
      'positionZ',
      'orientationX',
      'orientationY',
      'orientationZ',
    ]);
    const [lx, ly, lz, fx, fy, fz, ux, uy, uz] = read(l, [
      'positionX',
      'positionY',
      'positionZ',
      'forwardX',
      'forwardY',
      'forwardZ',
      'upX',
      'upY',
      'upZ',
    ]);
    const all = [px, py, pz, ox, oy, oz, lx, ly, lz, fx, fy, fz, ux, uy, uz];
    let still = true;
    for (const v of all) {
      for (let i = 1; i < QUANTUM && still; i += 1) still = v[i] === v[0];
    }
    let azimuth = 0;
    let elevation = 0;
    let gain = 1;
    const hrtf = n.panningModel === 'HRTF';
    const rate = n.context.sampleRate;
    for (let i = 0; i < QUANTUM; i += 1) {
      if (i === 0 || !still) {
        const at = (v: Any): number => v[i];
        const [az, el] = azimuthElevation(
          [at(px), at(py), at(pz)],
          [at(lx), at(ly), at(lz)],
          [at(fx), at(fy), at(fz)],
          [at(ux), at(uy), at(uz)],
        );
        azimuth = az;
        elevation = el;
        const dx = at(px) - at(lx);
        const dy = at(py) - at(ly);
        const dz = at(pz) - at(lz);
        gain =
          distanceGain(n, sqrt(dx * dx + dy * dy + dz * dz)) *
          coneGain(
            n,
            [at(px), at(py), at(pz)],
            [at(ox), at(oy), at(oz)],
            [at(lx), at(ly), at(lz)],
          );
      }
      // equal power over [-90, 90], what is behind folded to the front
      let az = azimuth;
      if (az > 90) az = 180 - az;
      else if (az < -90) az = -180 - az;
      if (input.length === 1) {
        const x = ((az + 90) / 180) * (PI / 2);
        out[0][i] = input[0][i] * cos(x) * gain;
        out[1][i] = input[0][i] * sin(x) * gain;
      } else if (az <= 0) {
        const x = ((az + 90) / 90) * (PI / 2);
        out[0][i] = (input[0][i] + input[1][i] * cos(x)) * gain;
        out[1][i] = input[1][i] * sin(x) * gain;
      } else {
        const x = (az / 90) * (PI / 2);
        out[0][i] = input[0][i] * cos(x) * gain;
        out[1][i] = (input[1][i] + input[0][i] * sin(x)) * gain;
      }
      if (hrtf) pinna(n, out, i, azimuth, elevation, rate);
    }
    return [out];
  };
  /** Brown and Duda's pinna echoes (A Structural Model for Binaural Sound
   *  Synthesis, 1998, table 1): each a reflection at a delay, in frames at
   *  44.1 kHz, that the source's azimuth from the ear and its elevation
   *  set. */
  const PINNA_RHO = [0.5, -1, 0.5, -0.25, 0.25];
  const PINNA_A = [1, 5, 5, 5, 5];
  const PINNA_B = [2, 4, 7, 11, 13];
  const PINNA_D = [1, 0.5, 0.5, 0.5, 0.5];
  const PINNA_FRAMES = 64;
  /** A frame of each ear through its pinna: what reached the ear, and the
   *  echoes of what reached it before, read from a short history. */
  const pinna = (
    n: Any,
    out: Bus,
    i: number,
    azimuth: number,
    elevation: number,
    rate: number,
  ): void => {
    n.pinna ??= [new F32(PINNA_FRAMES), new F32(PINNA_FRAMES)];
    n.pinnaAt = ((n.pinnaAt ?? 0) + 1) % PINNA_FRAMES;
    const scale = rate / 44100;
    for (let ear = 0; ear < 2; ear += 1) {
      const history = n.pinna[ear];
      const x = out[ear][i];
      history[n.pinnaAt] = x;
      // the azimuth from this ear: the left ear's is the source's mirrored
      const theta = ((ear ? azimuth : -azimuth) * PI) / 180;
      let y = x;
      for (let k = 0; k < PINNA_RHO.length; k += 1) {
        const tau =
          (PINNA_A[k] *
            cos(theta / 2) *
            sin((PINNA_D[k] * (90 - elevation) * PI) / 180) +
            PINNA_B[k]) *
          scale;
        const back = min(PINNA_FRAMES - 2, max(0, tau));
        const whole = floor(back);
        const frac = back - whole;
        const a = history[(n.pinnaAt - whole + PINNA_FRAMES) % PINNA_FRAMES];
        const b =
          history[(n.pinnaAt - whole - 1 + PINNA_FRAMES) % PINNA_FRAMES];
        y += PINNA_RHO[k] * (a + (b - a) * frac);
      }
      out[ear][i] = y;
    }
  };
  type Vec = number[];
  const dot = (a: Vec, b: Vec): number =>
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a: Vec, b: Vec): Vec => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const norm = (a: Vec): Vec => {
    const m = sqrt(dot(a, a));
    return m ? [a[0] / m, a[1] / m, a[2] / m] : [0, 0, 0];
  };
  /** A source's azimuth and elevation from the listener, in degrees (Web
   *  Audio 1, 6.2's "Azimuth and Elevation"). */
  const azimuthElevation = (
    source: Vec,
    listener: Vec,
    forward: Vec,
    upward: Vec,
  ): [number, number] => {
    const toSource = norm([
      source[0] - listener[0],
      source[1] - listener[1],
      source[2] - listener[2],
    ]);
    if (!toSource[0] && !toSource[1] && !toSource[2]) return [0, 0];
    const right = cross(forward, upward);
    if (!dot(right, right)) return [0, 0];
    const r = norm(right);
    const front = norm(forward);
    const up = cross(r, front);
    const along = dot(toSource, up);
    const projected = norm([
      toSource[0] - up[0] * along,
      toSource[1] - up[1] * along,
      toSource[2] - up[2] * along,
    ]);
    const clampCos = (x: number): number => min(1, max(-1, x));
    let azimuth = (180 * Math.acos(clampCos(dot(projected, r)))) / PI;
    if (dot(projected, front) < 0) azimuth = 360 - azimuth;
    azimuth = azimuth >= 0 && azimuth <= 270 ? 90 - azimuth : 450 - azimuth;
    let elevation = 90 - (180 * Math.acos(clampCos(dot(toSource, up)))) / PI;
    if (elevation > 90) elevation = 180 - elevation;
    else if (elevation < -90) elevation = -180 - elevation;
    return [azimuth, elevation];
  };
  /** A panner's distance gain by its model (Web Audio 1, 6.3). */
  const distanceGain = (n: Any, distance: number): number => {
    const ref = n.refDistance;
    const rolloff = n.rolloffFactor;
    if (n.distanceModel === 'linear') {
      const most = n.maxDistance;
      const d = min(max(distance, ref), most);
      if (most === ref) return 1;
      return 1 - (min(rolloff, 1) * (d - ref)) / (most - ref);
    }
    const d = max(distance, ref);
    const gain =
      n.distanceModel === 'exponential'
        ? pow(d / ref, -rolloff)
        : ref / (ref + rolloff * (d - ref));
    // a reference distance of 0 makes no number of it, which is no gain
    return Number.isFinite(gain) ? gain : 0;
  };
  /** A panner's cone gain (Web Audio 1, 6.4). */
  const coneGain = (
    n: Any,
    source: Vec,
    orientation: Vec,
    listener: Vec,
  ): number => {
    if (
      (!orientation[0] && !orientation[1] && !orientation[2]) ||
      (n.coneInnerAngle === 360 && n.coneOuterAngle === 360)
    ) {
      return 1;
    }
    const toListener = norm([
      listener[0] - source[0],
      listener[1] - source[1],
      listener[2] - source[2],
    ]);
    const angle = abs(
      (180 * Math.acos(min(1, max(-1, dot(toListener, norm(orientation)))))) /
        PI,
    );
    const inner = abs(n.coneInnerAngle) / 2;
    const outer = abs(n.coneOuterAngle) / 2;
    if (angle <= inner) return 1;
    if (angle >= outer) return n.coneOuterGain;
    const x = (angle - inner) / (outer - inner);
    return 1 - x + n.coneOuterGain * x;
  };
  /**
   * A quantum of an `AudioWorkletNode`'s processor (Web Audio 1, 1.32.4.3):
   * each input's channels, an unconnected one none, each parameter's
   * values, one where they hold over the quantum, and each output's
   * channels, handed to its `process` in its scope. It is called while it
   * asks to be kept or something is connected to it; one that throws hears
   * `processorerror` a task later and puts out silence for good.
   */
  const processWorklet = (
    n: Any,
    frame0: number,
    outputsOf: (m: Any) => Bus[],
    values: (p: Any) => Any,
  ): Bus[] => {
    const inputs: Bus[] = [];
    for (let k = 0; k < n.shape.inputs; k += 1) {
      inputs.push(inputBus(n, k, outputsOf) ?? []);
    }
    const counts: number[] =
      n.outputCounts ??
      (n.shape.inputs === 1 && n.shape.outputs === 1
        ? [max(1, inputs[0].length)]
        : new Array(n.shape.outputs).fill(1));
    const silent = (): Bus[] => counts.map((count) => busOf(count));
    const active = inputs.some((bus) => bus.length);
    if (!n.processed || n.dead || (!n.alive && !active)) return silent();
    const map = apply(wmGet, slots, [n.parameters]).entries;
    const params: Any = {};
    for (const name of n.names) {
      const v = values(map.get(name));
      let same = true;
      for (let i = 1; i < QUANTUM && same; i += 1) same = v[i] === v[0];
      params[name] = same ? [v[0]] : Array.from(v);
    }
    const said = D.workletProcess?.(
      n.context.worklet,
      n.port,
      frame0,
      stringify({
        i: inputs.map((bus) => bus.map((channel: Any) => Array.from(channel))),
        p: params,
        o: counts,
        n: QUANTUM,
      }),
    );
    let answer: Any = null;
    try {
      answer = said ? JSON.parse(said) : null;
    } catch {}
    if (!answer || answer.e) {
      n.dead = true;
      const error = stringify(
        answer?.e ?? { message: 'The processor failed.' },
      );
      setTimer(() => n.failed?.(error), 0);
      return silent();
    }
    n.alive = !!answer.a;
    return counts.map((count, k) => {
      const bus = busOf(count);
      const written = answer.o?.[k] ?? [];
      for (let ch = 0; ch < count; ch += 1) {
        if (written[ch]) bus[ch].set(written[ch].slice(0, QUANTUM));
      }
      return bus;
    });
  };
  /** An in-place radix-2 FFT of `re` and `im`, of a power-of-two length;
   *  `inverse` runs it the other way, scaled by the length. */
  const fft = (re: Any, im: Any, inverse: boolean): void => {
    const size = re.length;
    for (let i = 1, j = 0; i < size; i += 1) {
      let bit = size >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    for (let len = 2; len <= size; len <<= 1) {
      const angle = ((inverse ? 2 : -2) * PI) / len;
      const wr = cos(angle);
      const wi = sin(angle);
      for (let i = 0; i < size; i += len) {
        let cr = 1;
        let ci = 0;
        for (let k = 0; k < len / 2; k += 1) {
          const a = i + k;
          const b = a + len / 2;
          const tr = re[b] * cr - im[b] * ci;
          const ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
          const nr = cr * wr - ci * wi;
          ci = cr * wi + ci * wr;
          cr = nr;
        }
      }
    }
    if (inverse) {
      for (let i = 0; i < size; i += 1) {
        re[i] /= size;
        im[i] /= size;
      }
    }
  };
  /**
   * A convolver's inputs, as many channels as it has held since its
   * response was set: its convolution is linear, so a stereo tail goes on
   * when the input turns mono, which is up-mixed to it as its
   * interpretation has it (Web Audio 1, 1.19.4 and 1.5.5); and a channel it
   * gains starts from the past as it was up-mixed (`upmixes`).
   */
  const convolverInputs = (n: Any, inputs: Bus): Bus => {
    const before = n.held ?? inputs.length;
    const held = max(inputs.length, before);
    n.held = held;
    // speakers up-mix mono to stereo by copying it; discrete adds silence
    n.upmixes = n.interpretation === 'speakers' && before === 1;
    if (inputs.length === held) return inputs;
    const out: Bus = inputs.slice();
    const copy = inputs.length === 1 && n.interpretation === 'speakers';
    while (out.length < held) out.push(copy ? inputs[0] : new F32(QUANTUM));
    return out;
  };
  /**
   * A convolver's output where its response is long: uniformly partitioned
   * overlap-save, the response cut into quanta each transformed once
   * (`n.parts`, by the content it acquired), and each quantum of input
   * transformed with the one before it into a line of the last few, whose
   * products with the partitions are summed and transformed back.
   */
  const partitioned = (n: Any, b: Any, inputs: Bus, scale: number): Bus => {
    const size = QUANTUM * 2;
    const F64 = Float64Array;
    if (n.partsOf !== b) {
      n.partsOf = b;
      const count = ceil(b.length / QUANTUM);
      n.parts = b.channels.map((h: Any) => {
        const parts: Any[] = [];
        for (let p = 0; p < count; p += 1) {
          const re = new F64(size);
          const im = new F64(size);
          for (let k = 0; k < QUANTUM; k += 1) re[k] = h[p * QUANTUM + k] ?? 0;
          fft(re, im, false);
          parts.push([re, im]);
        }
        return parts;
      });
      n.line = null;
    }
    const count = n.parts[0].length;
    if (!n.line) {
      n.line = inputs.map(() => ({
        last: new F64(QUANTUM),
        spectra: [] as Any[],
      }));
    }
    // a channel the input gained holds the past as it is up-mixed
    while (n.line.length < inputs.length) {
      const first = n.line[0];
      n.line.push(
        n.upmixes
          ? {
              last: new F64(first.last),
              spectra: first.spectra.map(([re, im]: Any) => [
                new F64(re),
                new F64(im),
              ]),
            }
          : { last: new F64(QUANTUM), spectra: [] as Any[] },
      );
    }
    // each input's spectrum of its last two quanta, newest first
    for (let k = 0; k < inputs.length; k += 1) {
      const l = n.line[k];
      const re = new F64(size);
      const im = new F64(size);
      re.set(l.last, 0);
      for (let i = 0; i < QUANTUM; i += 1) re[QUANTUM + i] = inputs[k][i];
      l.last.set(inputs[k]);
      fft(re, im, false);
      l.spectra.unshift([re, im]);
      if (l.spectra.length > count) l.spectra.length = count;
    }
    const convolve = (k: number, h: Any[], out: Any): void => {
      const spectra = n.line[k].spectra;
      const re = new F64(size);
      const im = new F64(size);
      for (let p = 0; p < spectra.length; p += 1) {
        const [xr, xi] = spectra[p];
        const [hr, hi] = h[p];
        for (let i = 0; i < size; i += 1) {
          re[i] += xr[i] * hr[i] - xi[i] * hi[i];
          im[i] += xr[i] * hi[i] + xi[i] * hr[i];
        }
      }
      fft(re, im, true);
      for (let i = 0; i < QUANTUM; i += 1) out[i] += re[QUANTUM + i] * scale;
    };
    const parts = n.parts;
    if (parts.length === 1) {
      const out = busOf(inputs.length);
      for (let k = 0; k < inputs.length; k += 1) convolve(k, parts[0], out[k]);
      return out;
    }
    const out = busOf(2);
    if (parts.length === 2) {
      convolve(0, parts[0], out[0]);
      convolve(1, parts[1], out[1]);
    } else {
      convolve(0, parts[0], out[0]);
      convolve(1, parts[2], out[0]);
      convolve(0, parts[1], out[1]);
      convolve(1, parts[3], out[1]);
    }
    return out;
  };
  /** A response's normalization (Web Audio 1, 1.19.2, "calculate
   *  normalization scale"): its RMS power's reciprocal, calibrated. */
  const convolverScale = (b: Any): number => {
    let power = 0;
    for (const channel of b.channels) {
      for (let i = 0; i < b.length; i += 1) power += channel[i] * channel[i];
    }
    power = sqrt(power / (b.channels.length * b.length));
    if (!(power >= 0.000125)) power = 0.000125;
    let scale = (1 / power) * 0.00125 * (44100 / b.sampleRate);
    if (b.channels.length === 4) scale *= 0.5;
    return scale;
  };
  /** A biquad filter's coefficients, `b0 b1 b2 a1 a2` with `a0` divided
   *  out, at a frequency as a fraction of Nyquist (Web Audio 1, 1.13.2,
   *  and the Audio EQ Cookbook its formulas come from), with the limits of
   *  each type where its formula has none. */
  const biquadCoefficients = (
    type: string,
    freq: number,
    q: number,
    gain: number,
  ): number[] => {
    const norm = (
      b0: number,
      b1: number,
      b2: number,
      a0: number,
      a1: number,
      a2: number,
    ): number[] => [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
    const f = min(1, max(0, freq));
    const A = pow(10, gain / 40);
    const w0 = PI * f;
    const k = cos(w0);
    if (type === 'lowpass' || type === 'highpass') {
      if (f >= 1) return type === 'lowpass' ? [1, 0, 0, 0, 0] : [0, 0, 0, 0, 0];
      if (f <= 0 && type === 'highpass') return [1, 0, 0, 0, 0];
      const alpha = sin(w0) / (2 * pow(10, q / 20));
      const beta = type === 'lowpass' ? (1 - k) / 2 : (1 + k) / 2;
      const sign = type === 'lowpass' ? 1 : -1;
      return norm(beta, sign * 2 * beta, beta, 1 + alpha, -2 * k, 1 - alpha);
    }
    if (type === 'lowshelf' || type === 'highshelf') {
      const low = type === 'lowshelf';
      if (f >= 1) return [low ? A * A : 1, 0, 0, 0, 0];
      if (f <= 0) return [low ? 1 : A * A, 0, 0, 0, 0];
      const alpha = 0.5 * sin(w0) * sqrt(2);
      const k2 = 2 * sqrt(A) * alpha;
      const p = A + 1;
      const m = A - 1;
      return low
        ? norm(
            A * (p - m * k + k2),
            2 * A * (m - p * k),
            A * (p - m * k - k2),
            p + m * k + k2,
            -2 * (m + p * k),
            p + m * k - k2,
          )
        : norm(
            A * (p + m * k + k2),
            -2 * A * (m + p * k),
            A * (p + m * k - k2),
            p - m * k + k2,
            2 * (m - p * k),
            p - m * k - k2,
          );
    }
    // the rest are a band around the frequency
    if (!(f > 0 && f < 1)) {
      return type === 'bandpass' ? [0, 0, 0, 0, 0] : [1, 0, 0, 0, 0];
    }
    if (!(q > 0)) {
      if (type === 'bandpass') return [1, 0, 0, 0, 0];
      if (type === 'peaking') return [A * A, 0, 0, 0, 0];
      if (type === 'notch') return [0, 0, 0, 0, 0];
      return [-1, 0, 0, 0, 0];
    }
    const alpha = sin(w0) / (2 * q);
    if (type === 'bandpass') {
      return norm(alpha, 0, -alpha, 1 + alpha, -2 * k, 1 - alpha);
    }
    if (type === 'peaking') {
      return norm(
        1 + alpha * A,
        -2 * k,
        1 - alpha * A,
        1 + alpha / A,
        -2 * k,
        1 - alpha / A,
      );
    }
    if (type === 'notch') {
      return norm(1, -2 * k, 1, 1 + alpha, -2 * k, 1 - alpha);
    }
    return norm(1 - alpha, -2 * k, 1 + alpha, 1 + alpha, -2 * k, 1 - alpha);
  };
  /** A delay's ring, as many channels as it was ever fed, kept across
   *  quanta, with how many channels each frame was written with
   *  (`counts`), which none were where it is 0. */
  const delayRing = (n: Any, channels: number, rate: number): number => {
    const size = ceil(paramSlot(n.delayTime).maxValue * rate) + QUANTUM * 2;
    const want = max(channels, n.ring?.length ?? 0);
    if (!n.ring || n.ring.length !== want) {
      const ring: Any[] = [];
      for (let ch = 0; ch < want; ch += 1) {
        // a channel added to a mono ring holds its frames as speakers
        // up-mix them
        ring.push(
          n.ring?.[ch] ??
            (n.ring?.length === 1 ? new F32(n.ring[0]) : new F32(size)),
        );
      }
      n.ring = ring;
      n.counts ??= new Uint8Array(size);
      n.write ??= 0;
    }
    return size;
  };
  /** A frame of a delay's input into its ring: its channels as written,
   *  a mono frame into the rest as speakers up-mix it, and silence past a
   *  stereo one's. */
  const delayWrite = (n: Any, bus: Bus, i: number, at: number): void => {
    const mono = bus.length === 1;
    for (let ch = 0; ch < n.ring.length; ch += 1) {
      n.ring[ch][at] = ch < bus.length ? bus[ch][i] : mono ? bus[0][i] : 0;
    }
    n.counts[at] = bus.length;
  };
  /**
   * The channels a delay puts out for a quantum (Web Audio 1, 1.21: its
   * output has the channels of the input it is putting out): the most any
   * frame it reads was written with, and one, of silence, where it reads
   * nothing yet written.
   */
  const delayChannels = (
    n: Any,
    delay: Float32Array | number[],
    rate: number,
    size: number,
    floor0: number,
    write: (i: number) => number,
  ): number => {
    let most = 0;
    for (let i = 0; i < QUANTUM; i += 1) {
      const at = write(i) - max(floor0, delay[i] * rate);
      const i0 = floor(at);
      // the frame after, only where it reads between the two
      for (const k of at === i0 ? [i0] : [i0, i0 + 1]) {
        const c = n.counts[((k % size) + size) % size];
        if (c > most) most = c;
      }
    }
    return max(1, most);
  };
  /** What a delay in a cycle puts out: what it holds, a quantum back at
   *  least, read before it is fed this quantum's input (`delayFeed`). */
  const delayRead = (
    n: Any,
    frame0: number,
    rate: number,
    outputsOf: (m: Any) => Bus[],
  ): Bus[] => {
    const delay = paramValues(paramSlot(n.delayTime), frame0, rate, outputsOf);
    const size = delayRing(n, n.ring?.length ?? 1, rate);
    const channels = delayChannels(
      n,
      delay,
      rate,
      size,
      QUANTUM,
      (i) => n.write + i,
    );
    const out = busOf(channels);
    for (let i = 0; i < QUANTUM; i += 1) {
      const back = max(QUANTUM, delay[i] * rate);
      const at = n.write + i - back;
      const i0 = floor(at);
      const frac = at - i0;
      for (let ch = 0; ch < channels; ch += 1) {
        const ring = n.ring[ch];
        const a = ring[((i0 % size) + size) % size];
        const b = ring[(((i0 + 1) % size) + size) % size];
        out[ch][i] = a + (b - a) * frac;
      }
    }
    return [out];
  };
  const delayFeed = (n: Any, bus: Bus, rate: number): void => {
    const size = delayRing(n, bus.length, rate);
    for (let i = 0; i < QUANTUM; i += 1) {
      delayWrite(n, bus, i, (n.write + i) % size);
    }
    n.write += QUANTUM;
  };
  /**
   * The nodes a cycle with no delay in it holds, which put out silence
   * (Web Audio 1, 2.4: "a cycle ... without a DelayNode is muted"), found
   * as the strongly connected components of the graph that reaches its
   * destination.
   */
  const mutedCycles = (c: Any): Set<Any> & { delays: Set<Any> } => {
    const muted = new Set<Any>() as Set<Any> & { delays: Set<Any> };
    muted.delays = new Set<Any>();
    const index = new Map<Any, number>();
    const low = new Map<Any, number>();
    const stack: Any[] = [];
    const on = new Set<Any>();
    let next = 0;
    const sources = (n: Any): Any[] => {
      const out: Any[] = [...n.inputs];
      // and what feeds its parameters
      for (const key of Object.keys(n)) {
        const v = n[key];
        if (v && typeof v === 'object' && isA(v, 'param')) {
          const p = paramSlot(v);
          if (p.inputs) out.push(...p.inputs);
        }
      }
      return out;
    };
    const visit = (n: Any): void => {
      index.set(n, next);
      low.set(n, next);
      next += 1;
      stack.push(n);
      on.add(n);
      for (const m of sources(n)) {
        if (!index.has(m)) {
          visit(m);
          low.set(n, min(low.get(n)!, low.get(m)!));
        } else if (on.has(m)) low.set(n, min(low.get(n)!, index.get(m)!));
      }
      if (low.get(n) === index.get(n)) {
        const part: Any[] = [];
        let m: Any;
        do {
          m = stack.pop();
          on.delete(m);
          part.push(m);
        } while (m !== n);
        const loops = part.length > 1 || sources(n).includes(n);
        if (loops && !part.some((x) => x.delayNode)) {
          for (const x of part) muted.add(x);
        } else if (loops) {
          // a delay that breaks a cycle reads what it holds before it is
          // fed, so a quantum at least (Web Audio 1, 1.17)
          for (const x of part) if (x.delayNode) muted.delays.add(x);
        }
      }
    };
    visit(apply(wmGet, slots, [c.destination]));
    return muted;
  };

  /** A quantum of a context's render: its destination's input, pulled
   *  through the graph from what reaches it. A node in a cycle that no
   *  delay breaks gives silence. */
  const renderQuantum = (
    c: Any,
    frame0: number,
    muted: Set<Any> & { delays: Set<Any> },
  ): Bus => {
    QUANTUM = c.quantum;
    const memo = new Map<Any, Bus[]>();
    const busy = new Set<Any>();
    const outputsOf = (m: Any): Bus[] => {
      let outs = memo.get(m);
      if (outs) return outs;
      if (busy.has(m) || muted.has(m)) {
        outs = [];
        for (let o = 0; o < m.shape.outputs; o += 1) outs.push(busOf(1));
        return outs;
      }
      busy.add(m);
      outs = muted.delays.has(m)
        ? delayRead(m, frame0, c.sampleRate, outputsOf)
        : processNode(m, frame0, c.sampleRate, outputsOf);
      busy.delete(m);
      memo.set(m, outs);
      return outs;
    };
    const d = apply(wmGet, slots, [c.destination]);
    const out = busOf(c.channels);
    const input = inputBus(d, 0, outputsOf);
    if (input) mixInto(out, input, d.interpretation);
    // every worklet node runs, whether or not its output reaches the
    // destination (Web Audio 1, 2.4, "render a quantum": each node in the
    // ordered list)
    if (c.worklets) for (const m of c.worklets) outputsOf(m);
    // and so does every script processor, told `audioprocess` whatever it
    // is connected to
    if (c.scripts) for (const m of c.scripts) outputsOf(m);
    if (c.pulled) for (const m of c.pulled) outputsOf(m);
    // and the delays in cycles fed what reached them this quantum
    for (const m of muted.delays) {
      if (memo.has(m)) {
        delayFeed(m, inputBus(m, 0, outputsOf) ?? busOf(1), c.sampleRate);
      }
    }
    return out;
  };

  /**
   * A script processor's quantum (Web Audio 1, 1.34): its input kept until
   * a block of `bufferSize` is full, when `audioprocess` is told it with an
   * output buffer to fill, at once, within the render; what it fills plays
   * two blocks after the input began, as browsers have it.
   */
  const processScript = (
    n: Any,
    input: Bus | null,
    frame0: number,
    rate: number,
  ): Bus[] => {
    const size = n.bufferSize;
    const ins = max(1, n.inputChannels);
    const outs = max(1, n.outputChannels);
    if (!n.block) {
      n.block = busOfSize(ins, size);
      n.filled = 0;
      n.ring = busOfSize(outs, size * 4);
    }
    const bus = input ?? busOf(ins);
    for (let ch = 0; ch < ins; ch += 1) {
      if (bus[ch]) n.block[ch].set(bus[ch], n.filled);
    }
    const ringSize = size * 4;
    const out = busOf(outs);
    for (let ch = 0; ch < outs; ch += 1) {
      const ring = n.ring[ch];
      const at = frame0 % ringSize;
      out[ch].set(ring.subarray(at, at + QUANTUM));
      ring.fill(0, at, at + QUANTUM);
    }
    n.filled += QUANTUM;
    if (n.filled >= size) {
      const start = frame0 + QUANTUM - size;
      n.filled = 0;
      const inputBuffer = new AudioBuffer({
        numberOfChannels: ins,
        length: size,
        sampleRate: rate,
      });
      const ib = apply(wmGet, slots, [inputBuffer]);
      for (let ch = 0; ch < ins; ch += 1) ib.channels[ch].set(n.block[ch]);
      const outputBuffer = new AudioBuffer({
        numberOfChannels: outs,
        length: size,
        sampleRate: rate,
      });
      fire(
        n.self,
        new AudioProcessingEvent('audioprocess', {
          playbackTime: (start + size * 2) / rate,
          inputBuffer,
          outputBuffer,
        }),
      );
      const ob = apply(wmGet, slots, [outputBuffer]);
      // around the ring: a realtime context's first frame is a quantum's,
      // not a block's, so a block may start anywhere in it
      const to = (start + size * 2) % ringSize;
      const first = min(size, ringSize - to);
      for (let ch = 0; ch < outs; ch += 1) {
        const data = ob.channels[ch];
        if (data.length !== size) continue;
        n.ring[ch].set(data.subarray(0, first), to);
        if (first < size) n.ring[ch].set(data.subarray(first), 0);
      }
    }
    return [out];
  };
  const busOfSize = (channels: number, size: number): Bus => {
    const bus: Bus = [];
    for (let i = 0; i < channels; i += 1) bus.push(new F32(size));
    return bus;
  };
  /**
   * A realtime context's render, where it has worklet nodes, whose
   * processors a page waits on: each quantum its clock has reached, as the
   * clock reaches it, every few milliseconds while it runs. What it renders
   * is heard nowhere, as nothing here is. A context that falls far behind
   * goes on from where its clock is.
   */
  const realtimePump = (c: Any): void => {
    if (c.pumping) return;
    c.pumping = true;
    c.channels ??= apply(wmGet, slots, [c.destination]).count;
    const tick = (): void => {
      if (
        c.state !== 'running' ||
        (!c.worklets?.size &&
          !c.scripts?.size &&
          !c.pulled?.size &&
          !c.elements?.size) ||
        !live(c)
      ) {
        c.pumping = false;
        return;
      }
      QUANTUM = c.quantum;
      const due = floor((timeOf(c) * c.sampleRate) / QUANTUM) * QUANTUM;
      // from where the context's time was as it began to run, as a
      // device's render is, so what a page scheduled at its start plays in
      // the render: from the first tick, a source at time 0 was behind it
      c.frame ??= floor((c.time * c.sampleRate) / QUANTUM) * QUANTUM;
      if (due - c.frame > QUANTUM * 64) c.frame = due - QUANTUM * 64;
      if (c.frame < due) {
        const muted = mutedCycles(c);
        for (; c.frame < due; c.frame += QUANTUM) {
          renderQuantum(c, c.frame, muted);
        }
      }
      setTimer(tick, 10);
    };
    setTimer(tick, 0);
  };
  /**
   * An offline context's render, from where it is to its next suspension
   * or its end (Web Audio 1, 1.3.3). It renders silence, so all it does is
   * move its time there and end the sources that end on the way; at a
   * suspension it resolves its promise and is `suspended` until `resume()`,
   * and at its end it is `closed`, hears `complete` and resolves
   * `startRendering`'s promise with its buffer. Its time at the end is the
   * end of the last quantum it rendered, its length rounded up to one.
   */
  /** Renders an offline context's queued renders (`startRendering`), each
   *  from where the last ended, stopping at a suspension inside one: one at
   *  where a render ends is the next render's, before its first quantum. */
  const renderOn = (c: Any): void => {
    if (c.state !== 'running' || c.paused || closing(c) || c.busy) return;
    c.busy = true;
    try {
      for (;;) {
        const chunk = c.queue[0];
        if (!chunk || closing(c)) return;
        const q = c.quantum;
        const chunkEnd = chunk.start + chunk.frames;
        const stop = ceil(chunkEnd / q) * q;
        const at = round(c.time * c.sampleRate);
        let next = stop;
        for (const frame of c.suspends.keys()) {
          if (frame >= at && frame < next) next = frame;
        }
        // each quantum from where it is to there, into what it renders
        if (!chunk.out) {
          chunk.out = [];
          for (let ch = 0; ch < c.channels; ch += 1) {
            chunk.out.push(new F32(chunk.frames));
          }
        }
        const muted = mutedCycles(c);
        for (let frame = at; frame < next; frame += QUANTUM) {
          const bus = renderQuantum(c, frame, muted);
          const count = min(QUANTUM, chunkEnd - frame);
          if (count <= 0) break;
          for (let ch = 0; ch < c.channels; ch += 1) {
            chunk.out[ch].set(
              count === QUANTUM ? bus[ch] : bus[ch].subarray(0, count),
              frame - chunk.start,
            );
          }
        }
        c.time = next / c.sampleRate;
        endRendered(c);
        const suspended = next < stop ? c.suspends.get(next) : undefined;
        if (suspended) {
          c.suspends.delete(next);
          c.paused = true;
          suspended(undefined);
          setState(c, 'suspended');
          return;
        }
        c.queue.shift();
        const buffer = new AudioBuffer({
          numberOfChannels: c.channels,
          length: chunk.frames,
          sampleRate: c.sampleRate,
        });
        const rendered = apply(wmGet, slots, [buffer]);
        for (let ch = 0; ch < c.channels; ch += 1) {
          rendered.channels[ch].set(chunk.out[ch]);
        }
        chunk.out = null;
        const last = c.length !== null && chunkEnd >= c.length;
        // its promise first, which may ask for more, then the close that
        // the end of its length is
        chunk.resolve(buffer);
        if (last) {
          setState(c, 'closed');
          fire(
            c.self,
            new OfflineAudioCompletionEvent('complete', {
              renderedBuffer: buffer,
            }),
          );
          return;
        }
      }
    } finally {
      c.busy = false;
    }
  };
  handler(OfflineAudioContext.prototype, 'complete');

  idl({
    OfflineAudioContext,
    OfflineAudioCompletionEvent,
    AudioProcessingEvent,
    AudioWorkletNode,
    AudioParamMap,
  });
  handler(AudioContext.prototype, 'sinkchange');
  handler(AudioContext.prototype, 'error');
  idl({
    BaseAudioContext,
    AudioContext,
    AudioPlaybackStats,
    AudioSinkInfo,
    AudioNode,
    AudioParam,
    AudioScheduledSourceNode,
    OscillatorNode,
    ConstantSourceNode,
    AudioBufferSourceNode,
    GainNode,
    DelayNode,
    BiquadFilterNode,
    IIRFilterNode,
    WaveShaperNode,
    DynamicsCompressorNode,
    StereoPannerNode,
    PannerNode,
    ChannelMergerNode,
    ChannelSplitterNode,
    ConvolverNode,
    AnalyserNode,
    ScriptProcessorNode,
    AudioDestinationNode,
    MediaStreamAudioDestinationNode,
    MediaStreamAudioSourceNode,
    MediaStreamTrackAudioSourceNode,
    MediaElementAudioSourceNode,
    AudioBuffer,
    PeriodicWave,
    AudioListener,
  });

  return {
    BaseAudioContext,
    AudioContext,
    AudioPlaybackStats,
    AudioSinkInfo,
    OfflineAudioContext,
    OfflineAudioCompletionEvent,
    AudioProcessingEvent,
    AudioWorkletNode,
    AudioParamMap,
    AudioNode,
    AudioParam,
    AudioScheduledSourceNode,
    OscillatorNode,
    ConstantSourceNode,
    AudioBufferSourceNode,
    GainNode,
    DelayNode,
    BiquadFilterNode,
    IIRFilterNode,
    WaveShaperNode,
    DynamicsCompressorNode,
    StereoPannerNode,
    PannerNode,
    ChannelMergerNode,
    ChannelSplitterNode,
    ConvolverNode,
    AnalyserNode,
    ScriptProcessorNode,
    AudioDestinationNode,
    MediaStreamAudioDestinationNode,
    MediaStreamAudioSourceNode,
    MediaStreamTrackAudioSourceNode,
    MediaElementAudioSourceNode,
    AudioBuffer,
    PeriodicWave,
    AudioListener,
  };
}
