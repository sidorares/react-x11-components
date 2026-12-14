// The Compute Pressure API, in a page's realm: `PressureObserver` and
// `PressureRecord`, told what the host's pressure seam
// (`HtmlDevices.pressure`) says of a source's state. With no seam, no source
// is supported, and `observe()` rejects with `NotSupportedError`.
//
// One connection a source a realm, shared by its observers, as the platform
// collector is (Compute Pressure, 5): an update reaches each observer that
// observes the source, through the specification's "should dispatch" test —
// a state that changed, or, with a `sampleInterval`, one that is at least
// that long after the last record, an update that comes sooner held until
// then. Nothing reaches a document that is hidden, or whose focus is in a
// frame of another origin.
//
// What crosses is primitives and JSON: the host's half is the `pressure` op
// and the `__pressure` entry.

/** What `installDom` hands this. */
export interface PressureDeps {
  call(op: string, a?: unknown, b?: unknown, c?: unknown): unknown;
  entry(name: string, fn: () => unknown): void;
  input(): unknown;
  DOMException: unknown;
  /** Queue a task. */
  task(fn: () => void): void;
  /** Run a function in `ms` milliseconds; answers how to cancel it. */
  after(fn: () => void, ms: number): () => void;
  /** Whether the realm's document may use a policy-controlled feature. */
  allowed(feature: string): boolean;
  /** Whether the realm's document (a worker's owner's) is fully active. */
  active(): boolean;
  /** Whether readings may reach the realm now. */
  exposing(): boolean;
  /** The realm's `performance.timeOrigin`. */
  timeOrigin(): number;
  /** Now, on the clock the host's times are on: `timeOrigin + now()`. */
  now(): number;
  /** Report an exception a callback threw. */
  report(error: unknown): void;
}

/** What `installDom` has of this. */
export interface PressureInternals {
  /** The interfaces this global has, by name. */
  interfaces(secure: boolean, service: boolean): Record<string, unknown>;
  /** Every interface name this may define. */
  names: readonly string[];
}

export function installPressure(deps: PressureDeps): PressureInternals {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const call: Any = D.call;
  const DOMException: Any = D.DOMException;
  const task: Any = D.task;
  const freeze: Any = Object.freeze;

  const SOURCES = ['cpu'];
  const STATES = ['nominal', 'fair', 'serious', 'critical'];
  const knownSources = freeze([...SOURCES]);

  const sourceOf = (value: Any, method: string): string => {
    const v = String(value);
    if (!SOURCES.includes(v)) {
      throw new TypeError(
        `Failed to execute '${method}' on 'PressureObserver': The provided value '${v}' is not a valid enum value of type PressureSource.`,
      );
    }
    return v;
  };
  /** `[EnforceRange] unsigned long` (Web IDL 3.2.4.9). */
  const intervalOf = (options: Any): number => {
    if (options === undefined || options === null) return 0;
    if (typeof options !== 'object' && typeof options !== 'function') {
      throw new TypeError(
        "Failed to execute 'observe' on 'PressureObserver': The provided value is not of type 'PressureObserverOptions'.",
      );
    }
    const v = options.sampleInterval;
    if (v === undefined) return 0;
    const n = Number(v);
    if (!Number.isFinite(n)) {
      throw new TypeError(
        "Failed to execute 'observe' on 'PressureObserver': Failed to read the 'sampleInterval' property from 'PressureObserverOptions': Value is not finite.",
      );
    }
    const t = Math.trunc(n);
    if (t < 0 || t > 4294967295) {
      throw new TypeError(
        "Failed to execute 'observe' on 'PressureObserver': Failed to read the 'sampleInterval' property from 'PressureObserverOptions': Value is outside the 'unsigned long' value range.",
      );
    }
    return t;
  };

  /** One connection a source: the observers it is told to, its newest
   *  state, and the host's watch of it. */
  interface Connection {
    source: string;
    id: number;
    observers: Set<Any>;
    latest: { state: string; time: number } | null;
  }
  const connections = new Map<string, Connection>();
  const byId = new Map<number, Connection>();
  let nextId = 1;

  const slots = new WeakMap<object, Any>();
  const slot = (self: Any): Any => {
    const s = slots.get(self);
    if (!s) throw new TypeError('Illegal invocation');
    return s;
  };

  let makingRecord = false;
  class PressureRecord {
    constructor() {
      if (!makingRecord) throw new TypeError('Illegal constructor');
    }
    get source(): string {
      return slot(this).source;
    }
    get state(): string {
      return slot(this).state;
    }
    get time(): number {
      return slot(this).time;
    }
    toJSON(): Any {
      const s = slot(this);
      return { source: s.source, state: s.state, time: s.time };
    }
  }
  const record = (source: string, state: string, time: number): Any => {
    makingRecord = true;
    let made: Any;
    try {
      made = new PressureRecord();
    } finally {
      makingRecord = false;
    }
    slots.set(made, { source, state, time: time - D.timeOrigin() });
    return made;
  };

  /** Hand an observer what its callback is told of, in a task. */
  const queueRecord = (observer: Any, rec: Any): void => {
    const s = slot(observer);
    s.records.push(rec);
    if (s.queued) return;
    s.queued = true;
    task(() => {
      s.queued = false;
      if (!s.records.length) return;
      const records = s.records;
      s.records = [];
      try {
        s.callback.call(observer, records, observer);
      } catch (error) {
        D.report(error);
      }
    });
  };
  /** Compute Pressure, "data delivery": a state of a source to one of its
   *  observers, where it should be dispatched now, or held until its
   *  sample interval has passed. */
  const offer = (observer: Any, source: string): void => {
    const s = slots.get(observer);
    const c = connections.get(source);
    if (!s || !c?.latest || !s.observing.has(source)) return;
    const { state, time } = c.latest;
    const last = s.last.get(source);
    if (!D.exposing()) return;
    if (last) {
      const interval = s.interval.get(source) ?? 0;
      if (!interval && last.state === state) return;
      if (interval && last.fromTime === time) return;
      if (interval && time - last.time < interval) {
        // too soon: the newest is told once the interval has passed, as
        // the collector samples it then
        if (s.held.has(source)) return;
        const wait = last.time + interval - D.now();
        s.held.set(
          source,
          D.after(
            () => {
              s.held.delete(source);
              const now = connections.get(source)?.latest;
              if (!now || !s.observing.has(source)) return;
              deliver(
                observer,
                source,
                now.state,
                last.time + interval,
                now.time,
              );
            },
            Math.max(0, wait),
          ),
        );
        return;
      }
    }
    deliver(observer, source, state, time, time);
  };
  const deliver = (
    observer: Any,
    source: string,
    state: string,
    at: number,
    fromTime: number,
  ): void => {
    const s = slot(observer);
    s.last.set(source, { state, time: at, fromTime });
    queueRecord(observer, record(source, state, at));
  };
  D.entry('__pressure', (): void => {
    const { id, state, time } = D.input();
    const c = byId.get(Number(id));
    if (!c || !STATES.includes(String(state))) return;
    c.latest = { state: String(state), time: Number(time) };
    for (const observer of [...c.observers]) offer(observer, c.source);
  });

  const connect = (observer: Any, source: string): void => {
    let c = connections.get(source);
    if (!c) {
      c = { source, id: nextId++, observers: new Set(), latest: null };
      connections.set(source, c);
      byId.set(c.id, c);
      c.observers.add(observer);
      call('pressure', 'watch', source, c.id);
      return;
    }
    c.observers.add(observer);
    // what the collector read already is this one's too
    if (c.latest) offer(observer, source);
  };
  const disconnectFrom = (observer: Any, source: string): void => {
    const c = connections.get(source);
    if (!c) return;
    c.observers.delete(observer);
    if (c.observers.size) return;
    connections.delete(source);
    byId.delete(c.id);
    call('pressure', 'stop', c.id);
  };
  /** Stop observing a source: what is pending of it rejects, and what was
   *  told of it is forgotten. */
  const drop = (observer: Any, source: string): void => {
    const s = slot(observer);
    for (const pending of [...s.pending]) {
      if (pending.source !== source) continue;
      s.pending.delete(pending);
      pending.reject(
        new DOMException('Called unobserve method.', 'AbortError'),
      );
    }
    if (s.observing.delete(source)) disconnectFrom(observer, source);
    s.last.delete(source);
    s.held.get(source)?.();
    s.held.delete(source);
    s.records = s.records.filter((r: Any) => slot(r).source !== source);
  };

  class PressureObserver {
    constructor(callback: Any) {
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to construct 'PressureObserver': 1 argument required, but only 0 present.",
        );
      }
      if (typeof callback !== 'function') {
        throw new TypeError(
          "Failed to construct 'PressureObserver': parameter 1 is not of type 'Function'.",
        );
      }
      slots.set(this, {
        callback,
        observing: new Set<string>(),
        interval: new Map<string, number>(),
        last: new Map<string, Any>(),
        held: new Map<string, () => void>(),
        pending: new Set<Any>(),
        records: [] as Any[],
        queued: false,
      });
    }
    observe(source: Any, options: Any = undefined): Promise<void> {
      return new Promise((resolve, reject) => {
        const s = slot(this);
        if (arguments.length < 1) {
          throw new TypeError(
            "Failed to execute 'observe' on 'PressureObserver': 1 argument required, but only 0 present.",
          );
        }
        const name = sourceOf(source, 'observe');
        const interval = intervalOf(options);
        if (!D.active()) {
          throw new DOMException(
            'The document is not fully active.',
            'NotSupportedError',
          );
        }
        if (!D.allowed('compute-pressure')) {
          throw new DOMException(
            'Access to the feature "compute-pressure" is disallowed by permissions policy.',
            'NotAllowedError',
          );
        }
        s.interval.set(name, interval);
        if (s.observing.has(name)) {
          resolve();
          return;
        }
        const pending = { source: name, resolve, reject };
        s.pending.add(pending);
        task(() => {
          if (!s.pending.has(pending)) return;
          s.pending.delete(pending);
          if (!D.active()) {
            reject(
              new DOMException(
                'The document is not fully active.',
                'NotSupportedError',
              ),
            );
            return;
          }
          if (call('pressure', 'supported', name) !== true) {
            reject(
              new DOMException(
                `The "${name}" pressure source is not supported.`,
                'NotSupportedError',
              ),
            );
            return;
          }
          if (!s.observing.has(name)) {
            s.observing.add(name);
            connect(this, name);
          }
          resolve();
        });
      });
    }
    unobserve(source: Any): void {
      slot(this);
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to execute 'unobserve' on 'PressureObserver': 1 argument required, but only 0 present.",
        );
      }
      drop(this, sourceOf(source, 'unobserve'));
    }
    disconnect(): void {
      const s = slot(this);
      for (const name of new Set([
        ...s.observing,
        ...[...s.pending].map((p: Any) => p.source),
      ])) {
        drop(this, name);
      }
    }
    takeRecords(): Any[] {
      const s = slot(this);
      const records = s.records;
      s.records = [];
      return records;
    }
    static get knownSources(): readonly string[] {
      return knownSources;
    }
  }

  const exposed = new Map<string, Any>([
    ['PressureObserver', PressureObserver],
    ['PressureRecord', PressureRecord],
  ]);
  for (const Kind of exposed.values()) {
    Object.defineProperty(Kind.prototype, Symbol.toStringTag, {
      value: Kind.name,
      configurable: true,
    });
    for (const key of Object.getOwnPropertyNames(Kind.prototype)) {
      if (key === 'constructor') continue;
      const d = Object.getOwnPropertyDescriptor(Kind.prototype, key)!;
      Object.defineProperty(Kind.prototype, key, { ...d, enumerable: true });
    }
  }
  const known = Object.getOwnPropertyDescriptor(
    PressureObserver,
    'knownSources',
  )!;
  Object.defineProperty(PressureObserver, 'knownSources', {
    ...known,
    enumerable: true,
  });

  return {
    names: [...exposed.keys()],
    interfaces(secure: boolean, service: boolean): Record<string, unknown> {
      const out: Record<string, unknown> = {};
      if (!secure || service) return out;
      for (const [name, Kind] of exposed) out[name] = Kind;
      return out;
    },
  };
}
