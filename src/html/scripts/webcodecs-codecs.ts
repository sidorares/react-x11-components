// WebCodecs' codecs, as a page's scripts and its dedicated workers see them:
// `AudioDecoder`, `VideoDecoder`, `AudioEncoder` and `VideoEncoder`, over the
// codec processing model every one of them shares (WebCodecs 2, "codec
// processing model").
//
// **This function is source text**, as `installDom` is (`dom.ts`): the
// engine hands it to the context through `Function.prototype.toString()`, so
// it closes over nothing, and `installDom` calls it with what it reaches the
// host and `webcodecs.ts`'s data by.
//
// **The model is here and the coding is the host's.** A codec's state, its
// control message queue, its queue size and `dequeue` events, its flushes
// and resets, and the order its outputs are told in are this realm's, in its
// order, as the specification writes them; what it does "in parallel" is the
// host's (`codecs.ts`, the `codec` op and the `__codec` entry), which codes on
// libav.js's thread (`media-codecs.ts`). Linear PCM and G.711 are a table or
// a scale, and are decoded here, with no host at all.
//
// **An output belongs to the reset it was coded under**: a reset and a
// close each move a codec's epoch, and an output of an earlier one is
// dropped where it lands, as the specification's "if the codec was reset"
// steps have it. A configure moves none, and an encoder's codes what it
// holds before it opens the next.

/** What `installDom` hands this. */
export interface WebCodecsCodecsDeps {
  DOMException: unknown;
  EventTarget: unknown;
  Event: unknown;
  setHandler(target: unknown, type: string, value: unknown): void;
  /** Dispatches an event the user agent fires. */
  fire(target: unknown, event: unknown): void;
  /** Runs a step in a task of its own (WebCodecs' "queue a task"). */
  task(fn: () => void): void;
  /** Reports an exception a callback threw (Web IDL, "invoke a callback
   *  function"). */
  report(error: unknown): void;
  call(op: string, a?: unknown, b?: unknown, c?: unknown, d?: unknown): unknown;
  entry(name: string, fn: () => unknown): void;
  input(): unknown;
  bytesOfBase64(text: string): Uint8Array;
  base64OfBytes(bytes: Uint8Array): string;
  /** `webcodecs.ts`'s internals: what a chunk is made of, and an
   *  `AudioData` made of its parts. */
  data: {
    partsOf(value: unknown): Record<string, unknown>;
    make(parts: Record<string, unknown>): unknown;
    serializable(value: unknown): boolean;
    /** A dictionary's `transfer` read and checked, and its buffers detached
     *  once what they made is made. */
    transferList(list: unknown, where: string): ArrayBuffer[];
    detachAll(list: ArrayBuffer[]): void;
  };
}

/** What `installDom` has of this. */
export interface WebCodecsCodecsInternals {
  interfaces: Record<string, unknown>;
}

export function installWebCodecsCodecs(
  deps: WebCodecsCodecsDeps,
): WebCodecsCodecsInternals {
  'use strict';
  type Any = any;
  const D: Any = deps;
  const DOMException: Any = D.DOMException;
  const EventTarget: Any = D.EventTarget;
  const Event: Any = D.Event;
  const setHandler: Any = D.setHandler;
  const fire: Any = D.fire;
  const task: Any = D.task;
  const report: Any = D.report;
  const call: Any = D.call;
  const entry: Any = D.entry;
  const input: Any = D.input;
  const bytesOfBase64: Any = D.bytesOfBase64;
  const base64OfBytes: Any = D.base64OfBytes;
  const data: Any = D.data;
  const P: Any = Promise;
  const toTag = (v: Any): string =>
    Object.prototype.toString.call(v).slice(8, -1);
  const isObject = (v: Any): boolean =>
    v !== null && (typeof v === 'object' || typeof v === 'function');

  const slots = new WeakMap<object, Any>();
  const slotOf = (self: Any, what: string): Any => {
    const s = isObject(self) ? slots.get(self) : undefined;
    if (!s || s.what !== what) throw new TypeError('Illegal invocation');
    return s;
  };

  // --- Web IDL's conversions ------------------------------------------------

  const fail = (where: string, why: string): Any =>
    new TypeError(`${where}: ${why}`);
  const required = (where: string, member: string, type: string): Any =>
    fail(
      where,
      `Failed to read the '${member}' property from '${type}': Required member is undefined.`,
    );
  const enforced = (v: Any, where: string, member: string): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) {
      throw fail(
        where,
        `Failed to read the '${member}' property: Value is not a finite number.`,
      );
    }
    const t = Math.trunc(n);
    if (t < 0 || t > 4294967295) {
      throw fail(
        where,
        `Failed to read the '${member}' property: Value is outside the 'unsigned long' value range.`,
      );
    }
    return t === 0 ? 0 : t;
  };
  const dictionary = (v: Any, where: string, type: string): Any => {
    if (v === undefined || v === null) return {};
    if (!isObject(v)) {
      throw fail(where, `The provided value is not of type '${type}'.`);
    }
    return v;
  };
  /** The bytes of an `AllowSharedBufferSource`, or null for what is none,
   *  and whether it was detached. */
  const bufferOf = (
    v: Any,
  ): { bytes: Uint8Array; detached: boolean } | null => {
    const tag = toTag(v);
    if (tag === 'ArrayBuffer' || tag === 'SharedArrayBuffer') {
      const detached = tag === 'ArrayBuffer' && v.detached === true;
      return {
        bytes: detached ? new Uint8Array(0) : new Uint8Array(v),
        detached,
      };
    }
    if (ArrayBuffer.isView(v)) {
      const view = v as ArrayBufferView;
      const detached = (view.buffer as Any).detached === true;
      return {
        bytes: detached
          ? new Uint8Array(0)
          : new Uint8Array(view.buffer, view.byteOffset, view.byteLength),
        detached,
      };
    }
    return null;
  };

  /** An interface's members as Web IDL has them: enumerable, and its name
   *  its `toStringTag`. */
  /** How many arguments an interface's operations and constructor require,
   *  where their methods here say fewer. */
  const REQUIRED: Record<string, number> = {
    configure: 1,
    isConfigSupported: 1,
    isTypeSupported: 1,
  };
  const webIdl = (Kind: Any, name: string): void => {
    if (name !== 'ImageTrack' && name !== 'ImageTrackList') {
      Object.defineProperty(Kind, 'length', { value: 1 });
    }
    for (const on of [Kind.prototype, Kind]) {
      for (const key of Object.getOwnPropertyNames(on)) {
        if (['constructor', 'prototype', 'length', 'name'].includes(key)) {
          continue;
        }
        const d = Object.getOwnPropertyDescriptor(on, key)!;
        if (!d.get && typeof d.value !== 'function') continue;
        // an attribute's functions are named for it (Web IDL 3.7.6), and an
        // operation's length counts what it requires (3.7.7), where an
        // argument with a default here is one its method checks for itself
        if (d.get)
          Object.defineProperty(d.get, 'name', { value: `get ${key}` });
        if (d.set)
          Object.defineProperty(d.set, 'name', { value: `set ${key}` });
        if (d.value && REQUIRED[key] !== undefined) {
          Object.defineProperty(d.value, 'length', { value: REQUIRED[key] });
        }
        Object.defineProperty(on, key, { ...d, enumerable: true });
      }
    }
    Object.defineProperty(Kind.prototype, Symbol.toStringTag, {
      value: name,
      configurable: true,
    });
  };

  // --- the host -------------------------------------------------------------

  /** What the host is waited on for, by the number each ask carries. */
  const waiting = new Map<number, (said: Any) => void>();
  let asks = 0;
  /** What each codec the host holds hears, by the codec's number. */
  const listening = new Map<number, (kind: string, said: Any) => void>();
  let codecs = 0;
  entry('__codec', () => {
    const [id, kind, said] = input() as [number, string, Any];
    if (kind === 'answer') {
      const settle = waiting.get(id);
      waiting.delete(id);
      settle?.(said);
      return true;
    }
    listening.get(id)?.(kind, said);
    return true;
  });
  /** Asks the host something whose answer comes later. */
  const ask = (what: string, config: Any): Promise<Any> =>
    new P((resolve: Any) => {
      const id = ++asks;
      waiting.set(id, resolve);
      try {
        call('codec', what, id, JSON.stringify(config));
      } catch {
        waiting.delete(id);
        resolve(false);
      }
    });

  // --- the codec processing model (WebCodecs 2) -----------------------------

  interface Impl {
    /** Codes one input: each output is handed to `emit`, then it settles;
     *  a rejection is an `EncodingError` the codec closes with. */
    run(item: Any, emit: (out: Any) => void): Promise<void>;
    /** Codes what it holds, the same way. */
    flush(emit: (out: Any) => void): Promise<void>;
    close(): void;
  }
  interface Kind {
    /** The interface's name, and its queue size attribute's. */
    name: string;
    queueName: string;
    /** A config read and checked, or a `TypeError`. */
    config(v: Any, where: string): Any;
    /** The config as `isConfigSupported` hands it back. */
    clone(config: Any): Any;
    /** Whether a config is supported, the host asked where it must be. */
    supported(config: Any): Promise<boolean>;
    /** An implementation for a config, or an exception to close with. */
    open(config: Any, s: Any): Promise<Impl | Any>;
    /** An output as the page is handed it. */
    output(out: Any, s: Any): Any[];
    /** What an output the page will not be handed is let go by. */
    drop(out: Any): void;
    /** Whether a configure codes what the codec holds before it opens the
     *  next, as an encoder's does. */
    flushOnConfigure?: boolean;
  }

  /** WebCodecs 2.4, "schedule dequeue event". */
  const scheduleDequeue = (s: Any): void => {
    if (s.dequeueScheduled) return;
    s.dequeueScheduled = true;
    task(() => {
      s.dequeueScheduled = false;
      const event = new Event('dequeue');
      fire(s.self, event);
    });
  };
  /** WebCodecs 2.4, "reset": what is queued and owed let go, with the
   *  exception the flushes are rejected with. */
  const resetCodec = (s: Any, exception: Any): void => {
    s.state = 'unconfigured';
    s.config = null;
    s.keyRequired = true;
    s.queue.length = 0;
    s.epoch += 1;
    if (s.queueSize > 0) {
      s.queueSize = 0;
      scheduleDequeue(s);
    }
    const flushes = s.flushes.splice(0);
    for (const settle of flushes) settle.reject(exception);
    s.impl?.close();
    s.impl = null;
    s.busy = false;
  };
  /** WebCodecs 2.4, "close": reset, closed, and the error callback told of
   *  any exception but an `AbortError`. */
  const closeCodec = (s: Any, exception: Any): void => {
    resetCodec(s, exception);
    s.state = 'closed';
    if (exception?.name !== 'AbortError') {
      try {
        s.error.call(undefined, exception);
      } catch (thrown) {
        // a callback's exception is reported, as Web IDL invokes one
        report(thrown);
      }
    }
  };
  /** An output told as a task of its own, to the configuration it was made
   *  under alone. */
  const tellOutput = (s: Any, epoch: number, out: Any): void => {
    task(() => {
      if (s.epoch !== epoch || s.state === 'closed') {
        s.kind.drop(out);
        return;
      }
      try {
        s.output.call(undefined, ...s.kind.output(out, s));
      } catch (thrown) {
        report(thrown);
      }
    });
  };
  /** WebCodecs 2.2, "process the control message queue": one message at a
   *  time, each waiting for the one before it to finish coding. */
  const processQueue = (s: Any): void => {
    while (!s.busy && s.queue.length) {
      const message = s.queue.shift();
      message();
    }
  };
  const busyWith = (s: Any, work: Promise<void>, epoch: number): void => {
    s.busy = true;
    work.then(
      () => {
        if (s.epoch !== epoch) return;
        s.busy = false;
        processQueue(s);
      },
      (error: Any) => {
        if (s.epoch !== epoch) return;
        task(() => {
          if (s.epoch !== epoch || s.state === 'closed') return;
          closeCodec(
            s,
            error && error.name
              ? new DOMException(String(error.message ?? ''), error.name)
              : new DOMException('Coding failed.', 'EncodingError'),
          );
        });
      },
    );
  };

  /** The class of one of the four codecs over a kind. */
  const codecClass = (kind: Kind): Any => {
    const name = kind.name;
    const where = (method: string) =>
      `Failed to execute '${method}' on '${name}'`;
    const notConfigured = (method: string): Any =>
      new DOMException(
        `${where(method)}: Cannot call '${method}' on an unconfigured codec.`,
        'InvalidStateError',
      );
    const closed = (method: string): Any =>
      new DOMException(
        `${where(method)}: Cannot call '${method}' on a closed codec.`,
        'InvalidStateError',
      );
    class Codec extends EventTarget {
      constructor(init: Any = undefined) {
        super();
        const ctor = `Failed to construct '${name}'`;
        if (arguments.length < 1) {
          throw new TypeError(
            `${ctor}: 1 argument required, but only 0 present.`,
          );
        }
        const dict = dictionary(init, ctor, `${name}Init`);
        const error = dict.error;
        if (error === undefined) throw required(ctor, 'error', `${name}Init`);
        if (typeof error !== 'function') {
          throw fail(ctor, "The 'error' property is not a function.");
        }
        const output = dict.output;
        if (output === undefined) {
          throw required(ctor, 'output', `${name}Init`);
        }
        if (typeof output !== 'function') {
          throw fail(ctor, "The 'output' property is not a function.");
        }
        slots.set(this, {
          what: name,
          kind,
          self: this,
          state: 'unconfigured',
          config: null,
          keyRequired: true,
          queue: [],
          queueSize: 0,
          flushes: [],
          dequeueScheduled: false,
          epoch: 0,
          busy: false,
          impl: null,
          output,
          error,
        });
      }
      get state(): string {
        return slotOf(this, name).state;
      }
      configure(config: Any = undefined): void {
        const s = slotOf(this, name);
        if (arguments.length < 1) {
          throw new TypeError(
            `${where('configure')}: 1 argument required, but only 0 present.`,
          );
        }
        const parsed = kind.config(config, where('configure'));
        if (s.state === 'closed') throw closed('configure');
        s.state = 'configured';
        s.keyRequired = true;
        // an encoder's frames are of the orientation of the first it is
        // handed after this (WebCodecs 6.5)
        s.orientation = null;
        s.queue.push(() => {
          const epoch = s.epoch;
          const before = s.impl;
          s.impl = null;
          const opened = (async () => {
            // an encoder's last input is coded under the configuration it
            // was handed under
            if (before && kind.flushOnConfigure) {
              await before.flush((out: Any) => tellOutput(s, epoch, out));
            }
            before?.close();
            if (!(await kind.supported(parsed))) {
              throw new DOMException(
                'Unsupported configuration.',
                'NotSupportedError',
              );
            }
            const made = await kind.open(parsed, s);
            if (!made || typeof made.run !== 'function') throw made;
            if (s.epoch !== epoch) {
              made.close();
              return;
            }
            s.impl = made;
            s.config = parsed;
          })();
          busyWith(s, opened, epoch);
        });
        processQueue(s);
      }
      reset(): void {
        const s = slotOf(this, name);
        if (s.state === 'closed') throw closed('reset');
        resetCodec(s, new DOMException('Aborted due to reset.', 'AbortError'));
      }
      close(): void {
        const s = slotOf(this, name);
        if (s.state === 'closed') throw closed('close');
        closeCodec(s, new DOMException('Aborted due to close.', 'AbortError'));
      }
      flush(): Promise<void> {
        let s: Any;
        try {
          s = slotOf(this, name);
        } catch (error) {
          return P.reject(error);
        }
        if (s.state !== 'configured') {
          return P.reject(
            s.state === 'closed' ? closed('flush') : notConfigured('flush'),
          );
        }
        s.keyRequired = true;
        let settle: Any;
        const promise = new P((resolve: Any, reject: Any) => {
          settle = { resolve, reject };
        });
        s.flushes.push(settle);
        s.queue.push(() => {
          const epoch = s.epoch;
          const flushed = (async () => {
            await s.impl?.flush((out: Any) => tellOutput(s, epoch, out));
          })();
          busyWith(s, flushed, epoch);
          flushed.then(
            () => {
              task(() => {
                const at = s.flushes.indexOf(settle);
                if (at < 0) return;
                s.flushes.splice(at, 1);
                settle.resolve(undefined);
              });
            },
            () => {},
          );
        });
        processQueue(s);
        return promise;
      }
      static isConfigSupported(config: Any = undefined): Promise<Any> {
        let parsed: Any;
        try {
          if (arguments.length < 1) {
            throw new TypeError(
              `Failed to execute 'isConfigSupported' on '${name}': 1 argument required, but only 0 present.`,
            );
          }
          parsed = kind.config(
            config,
            `Failed to execute 'isConfigSupported' on '${name}'`,
          );
        } catch (error) {
          return P.reject(error);
        }
        return kind
          .supported(parsed)
          .then((supported) => ({ supported, config: kind.clone(parsed) }));
      }
    }
    Object.defineProperty(Codec, 'name', { value: name });
    Object.defineProperty(Codec.prototype, kind.queueName, {
      get(this: Any) {
        return slotOf(this, name).queueSize;
      },
      enumerable: true,
      configurable: true,
    });
    Object.defineProperty(Codec.prototype, 'ondequeue', {
      get(this: Any) {
        slotOf(this, name);
        return this._handlers?.dequeue ?? null;
      },
      set(this: Any, value: Any) {
        slotOf(this, name);
        setHandler(this, 'dequeue', value);
      },
      enumerable: true,
      configurable: true,
    });
    webIdl(Codec, name);
    return Codec;
  };

  /** A codec's `decode` (WebCodecs 3.5, 4.5): the chunk checked, counted,
   *  and coded in its turn. */
  const decodeWith = (
    s: Any,
    chunk: Any,
    chunkType: string,
    method: string,
  ): void => {
    const where = `Failed to execute '${method}' on '${s.what}'`;
    if (!isObject(chunk) || !data.serializable(chunk)) {
      throw fail(where, `parameter 1 is not of type '${chunkType}'.`);
    }
    const parts = data.partsOf(chunk);
    if (parts.what !== chunkType) {
      throw fail(where, `parameter 1 is not of type '${chunkType}'.`);
    }
    if (s.state !== 'configured') {
      throw new DOMException(
        `${where}: Cannot call 'decode' on ${s.state === 'closed' ? 'a closed' : 'an unconfigured'} codec.`,
        'InvalidStateError',
      );
    }
    if (s.keyRequired) {
      if (parts.type !== 'key') {
        throw new DOMException(
          `${where}: A key frame is required after configure() or flush().`,
          'DataError',
        );
      }
      s.keyRequired = false;
    }
    s.queueSize += 1;
    s.queue.push(() => {
      const epoch = s.epoch;
      s.queueSize -= 1;
      scheduleDequeue(s);
      const item = {
        data: parts.data,
        type: parts.type,
        timestamp: parts.timestamp,
        duration: parts.duration,
      };
      const ran = (async () => {
        if (!s.impl) return;
        await s.impl.run(item, (out: Any) => tellOutput(s, epoch, out));
      })();
      busyWith(s, ran, epoch);
    });
    processQueue(s);
  };

  // --- AudioDecoder (WebCodecs 3) -------------------------------------------

  /** WebCodecs' linear PCM and G.711 registrations: bytes a sample, and a
   *  sample as a float. */
  const G711_U: number[] = [];
  const G711_A: number[] = [];
  for (let i = 0; i < 256; i++) {
    // ITU-T G.711, mu-law and A-law expanded
    let u = ~i & 0xff;
    const sign = u & 0x80;
    const exponent = (u >> 4) & 0x07;
    const mantissa = u & 0x0f;
    u = (((mantissa << 3) + 0x84) << exponent) - 0x84;
    G711_U[i] = (sign ? -u : u) / 32768;
    let a = i ^ 0x55;
    const aSign = a & 0x80;
    const aExp = (a & 0x70) >> 4;
    let t = (a & 0x0f) << 4;
    if (aExp === 0) t += 8;
    else t = (t + 0x108) << (aExp - 1);
    a = aSign ? t : -t;
    G711_A[i] = a / 32768;
  }
  const PCM: Record<
    string,
    { bytes: number; read(v: DataView, o: number): number }
  > = {
    'pcm-u8': { bytes: 1, read: (v, o) => (v.getUint8(o) - 128) / 128 },
    'pcm-s16': { bytes: 2, read: (v, o) => v.getInt16(o, true) / 32768 },
    'pcm-s24': {
      bytes: 3,
      read: (v, o) =>
        (((v.getUint8(o + 2) << 24) |
          (v.getUint8(o + 1) << 16) |
          (v.getUint8(o) << 8)) >>
          8) /
        8388608,
    },
    'pcm-s32': { bytes: 4, read: (v, o) => v.getInt32(o, true) / 2147483648 },
    'pcm-f32': { bytes: 4, read: (v, o) => v.getFloat32(o, true) },
    ulaw: { bytes: 1, read: (v, o) => G711_U[v.getUint8(o)] },
    alaw: { bytes: 1, read: (v, o) => G711_A[v.getUint8(o)] },
  };
  /** The audio codecs the host decodes, where it has libav.js. */
  const HOST_AUDIO = ['opus', 'flac'];

  /** An `AudioData` of float planes, as a decoder outputs one. */
  const audioOf = (
    planes: Float32Array[],
    sampleRate: number,
    timestamp: number,
    interleaved = false,
  ): Any => {
    const frames = planes[0]?.length ?? 0;
    const bytes = new Uint8Array(frames * planes.length * 4);
    const view = new Float32Array(bytes.buffer);
    if (interleaved) {
      const n = planes.length;
      planes.forEach((plane, i) => {
        for (let f = 0; f < frames; f++) view[f * n + i] = plane[f];
      });
    } else {
      planes.forEach((plane, i) => view.set(plane, i * frames));
    }
    return data.make({
      what: 'AudioData',
      format: interleaved ? 'f32' : 'f32-planar',
      sampleRate,
      numberOfFrames: frames,
      numberOfChannels: planes.length,
      timestamp,
      data: bytes,
    });
  };

  /** Linear PCM and G.711, decoded here: interleaved samples made planes. */
  const pcmImpl = (config: Any): Impl => {
    const format = PCM[config.codec];
    const channels = config.numberOfChannels;
    return {
      run: async (item, emit) => {
        const bytes: Uint8Array = item.data;
        const frames = Math.floor(bytes.byteLength / (format.bytes * channels));
        if (!frames) return;
        const view = new DataView(
          bytes.buffer,
          bytes.byteOffset,
          bytes.byteLength,
        );
        const planes: Float32Array[] = [];
        for (let c = 0; c < channels; c++)
          planes.push(new Float32Array(frames));
        for (let f = 0; f < frames; f++) {
          for (let c = 0; c < channels; c++) {
            planes[c][f] = format.read(view, (f * channels + c) * format.bytes);
          }
        }
        emit({
          planes,
          sampleRate: config.sampleRate,
          timestamp: item.timestamp,
        });
      },
      flush: async () => {},
      close: () => {},
    };
  };

  /** A codec the host holds: what it is asked to code, as base64, and what
   *  it codes told back through `__codec`, by the number of its ask. */
  const hostImpl = (
    config: Any,
    made: (said: Any, item: Any) => Any,
    send: (id: number, run: number, item: Any) => void = (id, run, item) =>
      call('codec', 'decode', id, run, base64OfBytes(item.data)),
  ): Promise<Impl | Any> =>
    new P((resolve: Any) => {
      const id = ++codecs;
      let runs = 0;
      const pending = new Map<
        number,
        { item: Any; emit: Any; done: Any; fail: Any }
      >();
      const impl: Impl = {
        run: (item, emit) =>
          new P((done: Any, failed: Any) => {
            const run = ++runs;
            pending.set(run, { item, emit, done, fail: failed });
            send(id, run, item);
          }),
        flush: (emit) =>
          new P((done: Any, failed: Any) => {
            const run = ++runs;
            pending.set(run, { item: null, emit, done, fail: failed });
            call('codec', 'flush', id, run);
          }),
        close: () => {
          listening.delete(id);
          for (const p of pending.values()) p.done();
          pending.clear();
          try {
            call('codec', 'close', id);
          } catch {}
        },
      };
      listening.set(id, (kind, said) => {
        if (kind === 'opened') {
          (impl as Any).said = said;
          resolve(impl);
          return;
        }
        if (kind === 'refused') {
          listening.delete(id);
          resolve(
            new DOMException(
              String(said?.message ?? ''),
              String(said?.name ?? 'NotSupportedError'),
            ),
          );
          return;
        }
        const run = pending.get(said?.run);
        if (!run) return;
        if (kind === 'output') run.emit(made(said, run.item));
        else if (kind === 'done') {
          pending.delete(said.run);
          run.done();
        } else if (kind === 'failed') {
          pending.delete(said.run);
          run.fail(
            new DOMException(
              String(said.message ?? 'Coding failed.'),
              'EncodingError',
            ),
          );
        }
      });
      try {
        call('codec', 'open', id, JSON.stringify(config));
      } catch (error) {
        listening.delete(id);
        resolve(error);
      }
    });

  /** WebCodecs 3.2, "valid AudioDecoderConfig". */
  const audioDecoderConfig = (v: Any, where: string): Any => {
    const type = 'AudioDecoderConfig';
    const dict = dictionary(v, where, type);
    const codecIn = dict.codec;
    if (codecIn === undefined) throw required(where, 'codec', type);
    const codec = String(codecIn);
    const descriptionIn = dict.description;
    let description: Uint8Array | undefined;
    if (descriptionIn !== undefined) {
      const buffer = bufferOf(descriptionIn);
      if (!buffer) {
        throw fail(
          where,
          "Failed to read the 'description' property: The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.",
        );
      }
      if (buffer.detached) throw fail(where, 'description is detached.');
      description = buffer.bytes.slice();
    }
    const channelsIn = dict.numberOfChannels;
    if (channelsIn === undefined)
      throw required(where, 'numberOfChannels', type);
    const numberOfChannels = enforced(channelsIn, where, 'numberOfChannels');
    const rateIn = dict.sampleRate;
    if (rateIn === undefined) throw required(where, 'sampleRate', type);
    const sampleRate = enforced(rateIn, where, 'sampleRate');
    if (!codec.trim()) throw fail(where, 'Invalid codec; codec is required.');
    if (!sampleRate) throw fail(where, 'Invalid sampleRate.');
    if (!numberOfChannels) throw fail(where, 'Invalid numberOfChannels.');
    return { codec, sampleRate, numberOfChannels, description };
  };

  /** Opus's pre-skip, from its description's `OpusHead` (RFC 7845, 5.1). */
  const preSkipOf = (description: Uint8Array | undefined): number =>
    description && description.byteLength >= 12
      ? description[10] | (description[11] << 8)
      : 0;

  const AudioDecoder = codecClass({
    name: 'AudioDecoder',
    queueName: 'decodeQueueSize',
    config: audioDecoderConfig,
    clone: (c: Any) => {
      const out: Any = {
        codec: c.codec,
        sampleRate: c.sampleRate,
        numberOfChannels: c.numberOfChannels,
      };
      if (c.description) out.description = c.description.slice().buffer;
      return out;
    },
    supported: async (c: Any) => {
      if (PCM[c.codec]) return true;
      if (!HOST_AUDIO.includes(c.codec)) return false;
      return (
        (await ask('supports', { kind: 'audio-decoder', codec: c.codec })) ===
        true
      );
    },
    open: async (c: Any, s: Any) => {
      if (PCM[c.codec]) return pcmImpl(c);
      // what the codec's registration requires of a description
      if (c.codec === 'flac' && !c.description) {
        return new DOMException(
          'flac requires a description.',
          'NotSupportedError',
        );
      }
      if (
        c.codec === 'opus' &&
        c.numberOfChannels > 2 &&
        (!c.description ||
          c.description.byteLength < 10 + 2 + c.numberOfChannels)
      ) {
        return new DOMException(
          'Opus with more than two channels requires a description.',
          'NotSupportedError',
        );
      }
      s.firstOut = true;
      const preSkip = c.codec === 'opus' ? preSkipOf(c.description) : 0;
      return hostImpl(
        {
          kind: 'audio-decoder',
          codec: c.codec,
          sampleRate: c.sampleRate,
          numberOfChannels: c.numberOfChannels,
          description: c.description ? base64OfBytes(c.description) : null,
        },
        (said: Any, item: Any) => {
          const planes = (said.planes as string[]).map((p) => {
            const b = bytesOfBase64(p);
            const own = b.byteOffset % 4 ? b.slice() : b;
            return new Float32Array(
              own.buffer,
              own.byteOffset,
              own.byteLength / 4,
            );
          });
          // Opus's pre-skip is taken off the start of a stream that starts
          // before zero, as Chromium shifts what is left of it
          let timestamp = item?.timestamp ?? 0;
          if (s.firstOut && timestamp < 0 && preSkip) {
            timestamp += Math.round((preSkip * 1e6) / 48000);
          }
          s.firstOut = false;
          return {
            planes,
            sampleRate: said.sampleRate,
            timestamp,
            interleaved: true,
          };
        },
      );
    },
    // what libavcodec decodes comes out interleaved, as Chromium's decoders
    // hand theirs, and what is decoded here in planes
    output: (out: Any) => [
      audioOf(out.planes, out.sampleRate, out.timestamp, !!out.interleaved),
    ],
    drop: () => {},
  });
  Object.defineProperty(AudioDecoder.prototype, 'decode', {
    value: function decode(this: Any, chunk: Any) {
      const s = slotOf(this, 'AudioDecoder');
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to execute 'decode' on 'AudioDecoder': 1 argument required, but only 0 present.",
        );
      }
      decodeWith(s, chunk, 'EncodedAudioChunk', 'decode');
    },
    writable: true,
    enumerable: true,
    configurable: true,
  });

  // --- VideoDecoder (WebCodecs 4) -------------------------------------------

  const PRIMARIES = ['bt709', 'bt470bg', 'smpte170m', 'bt2020', 'smpte432'];
  const TRANSFERS = [
    'bt709',
    'smpte170m',
    'iec61966-2-1',
    'linear',
    'pq',
    'hlg',
  ];
  const MATRICES = ['rgb', 'bt709', 'bt470bg', 'smpte170m', 'bt2020-ncl'];
  const enumOf = (
    v: Any,
    allowed: string[],
    where: string,
    member: string,
  ): string => {
    const text = String(v);
    if (!allowed.includes(text)) {
      throw fail(
        where,
        `The provided value '${text}' is not a valid enum value for '${member}'.`,
      );
    }
    return text;
  };
  /** A `VideoColorSpaceInit` read: its members, or null where one is not
   *  given. */
  const colorSpaceInit = (v: Any, where: string): Any => {
    const d = dictionary(v, where, 'VideoColorSpaceInit');
    const nullable = (x: Any, allowed: string[], member: string) =>
      x === undefined || x === null ? null : enumOf(x, allowed, where, member);
    const fullRange =
      d.fullRange === undefined || d.fullRange === null ? null : !!d.fullRange;
    const matrix = nullable(d.matrix, MATRICES, 'matrix');
    const primaries = nullable(d.primaries, PRIMARIES, 'primaries');
    const transfer = nullable(d.transfer, TRANSFERS, 'transfer');
    return { primaries, transfer, matrix, fullRange };
  };

  /** VP9's levels (VP9 codec ISOBMFF binding, 2.1). */
  const VP9_LEVELS = new Set([
    '10',
    '11',
    '20',
    '21',
    '30',
    '31',
    '40',
    '41',
    '50',
    '51',
    '52',
    '60',
    '61',
    '62',
  ]);
  /** A VP9 codec string's profile and bit depth, or null for what is
   *  none. */
  const vp9Of = (codec: string): { profile: number; depth: number } | null => {
    const m = /^vp09\.(\d\d)\.(\d\d)\.(\d\d)(?:\.\d\d){0,5}$/.exec(codec);
    if (!m) return null;
    const profile = Number(m[1]);
    const depth = Number(m[3]);
    if (profile > 3 || !VP9_LEVELS.has(m[2]) || ![8, 10, 12].includes(depth)) {
      return null;
    }
    return { profile, depth };
  };
  /** An AV1 codec string's profile and bit depth (AV1 codec ISOBMFF
   *  binding, 5), or null for what is none: a level of the specification's,
   *  its high tier only from level 4.0, and what follows the depth left out
   *  from any point on. A monochrome one is none that is decoded here. */
  const av1Of = (codec: string): { profile: number; depth: number } | null => {
    const m =
      /^av01\.([012])\.(\d\d)([MH])\.(08|10|12)(?:\.(0)(?:\.\d{3}(?:\.\d\d){0,3}(?:\.[01])?)?)?$/.exec(
        codec,
      );
    if (!m) return null;
    const level = Number(m[2]);
    if ((level > 23 && level !== 31) || (m[3] === 'H' && level < 8)) {
      return null;
    }
    return { profile: Number(m[1]), depth: Number(m[4]) };
  };
  /** The platform's codec a codec string is of, whose profile and level the
   *  host reads: H.264, or H.265. */
  const platformCodec = (codec: string): 'h264' | 'hevc' | null =>
    /^avc[13]\./.test(codec)
      ? 'h264'
      : /^(hev1|hvc1)\./.test(codec)
        ? 'hevc'
        : null;
  /** The video codec the host decodes a codec string with: VP8, VP9 and AV1
   *  of 8 bits, where libav.js is there, and the platform's. */
  const hostVideoCodec = (
    codec: string,
  ): 'vp8' | 'vp9' | 'av1' | 'h264' | 'hevc' | null => {
    if (codec === 'vp8') return 'vp8';
    const theirs = platformCodec(codec);
    if (theirs) return theirs;
    const av1 = av1Of(codec);
    if (av1) return av1.depth === 8 && av1.profile <= 1 ? 'av1' : null;
    const vp9 = vp9Of(codec);
    return vp9 && vp9.depth === 8 && vp9.profile <= 1 ? 'vp9' : null;
  };

  /** The colour space a VP9 key frame's header says its pictures are in
   *  (VP9 bitstream, 6.2 and 7.2.2), as Chromium maps one: null for a
   *  header that says nothing, or for a chunk that is no key frame. */
  const vp9Space = (b: Uint8Array): Any => {
    let at = 0;
    const read = (n: number): number => {
      let v = 0;
      for (let i = 0; i < n; i++, at++) {
        v = (v << 1) | (((b[at >> 3] ?? 0) >> (7 - (at & 7))) & 1);
      }
      return v;
    };
    if (b.length < 6 || read(2) !== 2) return null;
    const low = read(1);
    const profile = (read(1) << 1) | low;
    if (profile === 3) read(1);
    // a frame shown again, and one that is not a key frame
    if (read(1) || read(1)) return null;
    read(2);
    if (read(8) !== 0x49 || read(8) !== 0x83 || read(8) !== 0x42) return null;
    if (profile >= 2) read(1);
    const space = read(3);
    const fullRange = space === 7 || read(1) === 1;
    switch (space) {
      case 1:
      case 3:
        return {
          primaries: 'smpte170m',
          transfer: 'smpte170m',
          matrix: 'smpte170m',
          fullRange,
        };
      case 2:
        return {
          primaries: 'bt709',
          transfer: 'bt709',
          matrix: 'bt709',
          fullRange,
        };
      case 5:
        return {
          primaries: 'bt2020',
          transfer: 'bt709',
          matrix: 'bt2020-ncl',
          fullRange,
        };
      case 7:
        return {
          primaries: 'bt709',
          transfer: 'iec61966-2-1',
          matrix: 'rgb',
          fullRange: true,
        };
      default:
        return null;
    }
  };

  /** WebCodecs 4.2, "valid VideoDecoderConfig", its members read in their
   *  order. */
  const videoDecoderConfig = (v: Any, where: string): Any => {
    const type = 'VideoDecoderConfig';
    const dict = dictionary(v, where, type);
    const codecIn = dict.codec;
    if (codecIn === undefined) throw required(where, 'codec', type);
    const codec = String(codecIn);
    const codedHeight =
      dict.codedHeight === undefined
        ? undefined
        : enforced(dict.codedHeight, where, 'codedHeight');
    const codedWidth =
      dict.codedWidth === undefined
        ? undefined
        : enforced(dict.codedWidth, where, 'codedWidth');
    const colorSpace =
      dict.colorSpace === undefined
        ? undefined
        : colorSpaceInit(dict.colorSpace, where);
    let description: Uint8Array | undefined;
    if (dict.description !== undefined) {
      const buffer = bufferOf(dict.description);
      if (!buffer) {
        throw fail(
          where,
          "Failed to read the 'description' property: The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.",
        );
      }
      if (buffer.detached) throw fail(where, 'description is detached.');
      description = buffer.bytes.slice();
    }
    const displayAspectHeight =
      dict.displayAspectHeight === undefined
        ? undefined
        : enforced(dict.displayAspectHeight, where, 'displayAspectHeight');
    const displayAspectWidth =
      dict.displayAspectWidth === undefined
        ? undefined
        : enforced(dict.displayAspectWidth, where, 'displayAspectWidth');
    const flip = dict.flip === undefined ? undefined : !!dict.flip;
    const hardwareAcceleration =
      dict.hardwareAcceleration === undefined
        ? undefined
        : enumOf(
            dict.hardwareAcceleration,
            ['no-preference', 'prefer-hardware', 'prefer-software'],
            where,
            'hardwareAcceleration',
          );
    const optimizeForLatency =
      dict.optimizeForLatency === undefined
        ? undefined
        : !!dict.optimizeForLatency;
    const rotationIn = dict.rotation;
    let rotation: number | undefined;
    if (rotationIn !== undefined) {
      const n = Number(rotationIn);
      if (!Number.isFinite(n)) throw fail(where, 'rotation is not finite.');
      rotation = n;
    }
    if (!codec.trim()) throw fail(where, 'Invalid codec; codec is required.');
    if ((codedWidth === undefined) !== (codedHeight === undefined)) {
      throw fail(where, 'codedWidth and codedHeight must be given together.');
    }
    if (codedWidth === 0 || codedHeight === 0) {
      throw fail(where, 'Invalid coded size.');
    }
    if (
      (displayAspectWidth === undefined) !==
      (displayAspectHeight === undefined)
    ) {
      throw fail(
        where,
        'displayAspectWidth and displayAspectHeight must be given together.',
      );
    }
    if (displayAspectWidth === 0 || displayAspectHeight === 0) {
      throw fail(where, 'Invalid display aspect.');
    }
    return {
      codec,
      codedWidth,
      codedHeight,
      colorSpace,
      description,
      displayAspectWidth,
      displayAspectHeight,
      flip,
      hardwareAcceleration,
      optimizeForLatency,
      rotation,
    };
  };

  const VideoDecoder = codecClass({
    name: 'VideoDecoder',
    queueName: 'decodeQueueSize',
    config: videoDecoderConfig,
    clone: (c: Any) => {
      const out: Any = { codec: c.codec };
      for (const key of [
        'codedWidth',
        'codedHeight',
        'displayAspectWidth',
        'displayAspectHeight',
        'hardwareAcceleration',
        'optimizeForLatency',
        'rotation',
        'flip',
      ]) {
        if (c[key] !== undefined) out[key] = c[key];
      }
      if (c.colorSpace) out.colorSpace = { ...c.colorSpace };
      if (c.description) out.description = c.description.slice().buffer;
      return out;
    },
    supported: async (c: Any) => {
      const codec = hostVideoCodec(c.codec);
      if (!codec) return false;
      return (
        (await ask('supports', {
          kind: 'video-decoder',
          codec,
          string: c.codec,
        })) === true
      );
    },
    open: (c: Any) => {
      const codec = hostVideoCodec(c.codec);
      const theirs = codec === 'h264' || codec === 'hevc';
      // the platform's pictures come in the order they are shown, which is
      // not always the order their chunks came in: each chunk's times by
      // the number it was handed over under
      const times = new Map<number, Any>();
      // what the config says of a frame's colour space, else what a VP9
      // or an AV1 header said, else BT.709 at limited range
      let stream: Any = null;
      const spaceOf = (item: Any): Any => {
        if (codec === 'vp9' && item?.type === 'key' && item.data) {
          stream = vp9Space(item.data) ?? stream;
        }
        return {
          primaries: c.colorSpace?.primaries ?? stream?.primaries ?? 'bt709',
          transfer: c.colorSpace?.transfer ?? stream?.transfer ?? 'bt709',
          matrix: c.colorSpace?.matrix ?? stream?.matrix ?? 'bt709',
          fullRange: c.colorSpace?.fullRange ?? stream?.fullRange ?? false,
        };
      };
      // WebCodecs 9.4.5, "parse rotation", of the config's
      const turn = Math.floor(((c.rotation ?? 0) % 360) / 90 + 0.5) * 90;
      const rotation = ((turn % 360) + 360) % 360;
      return hostImpl(
        theirs
          ? {
              kind: 'video-decoder',
              codec,
              string: c.codec,
              description: c.description
                ? base64OfBytes(c.description)
                : undefined,
              lowDelay: !!c.optimizeForLatency,
            }
          : { kind: 'video-decoder', codec },
        (said: Any, chunk: Any) => {
          let item = chunk;
          if (theirs) {
            item = times.get(said.index);
            times.delete(said.index);
          }
          // the platform's and AV1's pictures say what their stream does
          stream = said.colour ?? stream;
          const width = Number(said.width);
          const height = Number(said.height);
          let displayWidth = width;
          let displayHeight = height;
          if (c.displayAspectWidth && c.displayAspectHeight) {
            displayWidth = Math.max(
              1,
              Math.round(
                (height * c.displayAspectWidth) / c.displayAspectHeight,
              ),
            );
          }
          if (rotation === 90 || rotation === 270) {
            [displayWidth, displayHeight] = [displayHeight, displayWidth];
          }
          return {
            what: 'VideoFrame',
            resFormat: said.format,
            resWidth: width,
            resHeight: height,
            layout: said.layout,
            data: bytesOfBase64(said.data),
            format: said.format,
            codedWidth: width,
            codedHeight: height,
            visible: { x: 0, y: 0, width, height },
            displayWidth,
            displayHeight,
            timestamp: item?.timestamp ?? 0,
            duration: item?.duration ?? null,
            colorSpace: spaceOf(item),
            rotation: rotation === 0 ? 0 : rotation,
            flip: !!c.flip,
            metadata: {},
          };
        },
        theirs
          ? (id: number, run: number, item: Any) => {
              times.set(run, {
                timestamp: item.timestamp,
                duration: item.duration,
              });
              call(
                'codec',
                'decode',
                id,
                run,
                JSON.stringify({
                  key: item.type === 'key',
                  time: item.timestamp,
                  data: base64OfBytes(item.data),
                }),
              );
            }
          : undefined,
      );
    },
    output: (parts: Any) => [data.make(parts)],
    drop: () => {},
  });
  Object.defineProperty(VideoDecoder.prototype, 'decode', {
    value: function decode(this: Any, chunk: Any) {
      const s = slotOf(this, 'VideoDecoder');
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to execute 'decode' on 'VideoDecoder': 1 argument required, but only 0 present.",
        );
      }
      decodeWith(s, chunk, 'EncodedVideoChunk', 'decode');
    },
    writable: true,
    enumerable: true,
    configurable: true,
  });

  // --- VideoEncoder (WebCodecs 6) -------------------------------------------

  /** The scalability modes libvpx codes here: temporal layers alone. */
  const SCALABILITY: Record<string, number> = { L1T1: 1, L1T2: 2, L1T3: 3 };
  /** The largest picture an encoder codes, as the host has it. */
  const LARGEST = 8192;
  const LARGEST_AREA = 8192 * 4352;
  /** The video codec the host encodes a codec string with: VP8, and VP9's
   *  and AV1's profile 0 at 8 bits, which is I420. */
  const hostVideoEncoderCodec = (
    codec: string,
  ): 'vp8' | 'vp9' | 'av1' | 'h264' | 'hevc' | null => {
    if (codec === 'vp8') return 'vp8';
    const theirs = platformCodec(codec);
    if (theirs) return theirs;
    const av1 = av1Of(codec);
    if (av1) return av1.depth === 8 && av1.profile === 0 ? 'av1' : null;
    const vp9 = vp9Of(codec);
    return vp9 && vp9.depth === 8 && vp9.profile === 0 ? 'vp9' : null;
  };
  /** A whole number of a member typed `[EnforceRange] unsigned long long`. */
  const enforcedLong = (v: Any, where: string, member: string): number => {
    const n = Number(v);
    const t = Math.trunc(n);
    if (!Number.isFinite(n) || t < 0 || t > Number.MAX_SAFE_INTEGER) {
      throw fail(
        where,
        `Failed to read the '${member}' property: Value is outside the 'unsigned long long' value range.`,
      );
    }
    return t === 0 ? 0 : t;
  };
  /** A codec's own dictionary, such as `avc` or `hevc`: its `format`. */
  const formatDictionary = (
    v: Any,
    where: string,
    type: string,
    allowed: string[],
    fallback: string,
  ): Any => {
    const d = dictionary(v, where, type);
    return {
      format:
        d.format === undefined
          ? fallback
          : enumOf(d.format, allowed, where, 'format'),
    };
  };

  /** WebCodecs 6.2, "valid VideoEncoderConfig", its members read in their
   *  order. */
  const videoEncoderConfig = (v: Any, where: string): Any => {
    const type = 'VideoEncoderConfig';
    const dict = dictionary(v, where, type);
    const alpha =
      dict.alpha === undefined
        ? 'discard'
        : enumOf(dict.alpha, ['keep', 'discard'], where, 'alpha');
    const avc =
      dict.avc === undefined
        ? undefined
        : formatDictionary(
            dict.avc,
            where,
            'AvcEncoderConfig',
            ['annexb', 'avc'],
            'avc',
          );
    const bitrate =
      dict.bitrate === undefined
        ? undefined
        : enforcedLong(dict.bitrate, where, 'bitrate');
    const bitrateMode =
      dict.bitrateMode === undefined
        ? 'variable'
        : enumOf(
            dict.bitrateMode,
            ['constant', 'variable', 'quantizer'],
            where,
            'bitrateMode',
          );
    if (dict.codec === undefined) throw required(where, 'codec', type);
    const codec = String(dict.codec);
    const contentHint =
      dict.contentHint === undefined ? undefined : String(dict.contentHint);
    const displayHeight =
      dict.displayHeight === undefined
        ? undefined
        : enforced(dict.displayHeight, where, 'displayHeight');
    const displayWidth =
      dict.displayWidth === undefined
        ? undefined
        : enforced(dict.displayWidth, where, 'displayWidth');
    let framerate: number | undefined;
    if (dict.framerate !== undefined) {
      framerate = Number(dict.framerate);
      if (!Number.isFinite(framerate)) {
        throw fail(
          where,
          "Failed to read the 'framerate' property: The provided double value is non-finite.",
        );
      }
    }
    const hardwareAcceleration =
      dict.hardwareAcceleration === undefined
        ? 'no-preference'
        : enumOf(
            dict.hardwareAcceleration,
            ['no-preference', 'prefer-hardware', 'prefer-software'],
            where,
            'hardwareAcceleration',
          );
    if (dict.height === undefined) throw required(where, 'height', type);
    const height = enforced(dict.height, where, 'height');
    const hevc =
      dict.hevc === undefined
        ? undefined
        : formatDictionary(
            dict.hevc,
            where,
            'HevcEncoderConfig',
            ['annexb', 'hevc'],
            'hevc',
          );
    const latencyMode =
      dict.latencyMode === undefined
        ? 'quality'
        : enumOf(
            dict.latencyMode,
            ['quality', 'realtime'],
            where,
            'latencyMode',
          );
    const scalabilityMode =
      dict.scalabilityMode === undefined
        ? undefined
        : String(dict.scalabilityMode);
    if (dict.width === undefined) throw required(where, 'width', type);
    const width = enforced(dict.width, where, 'width');
    if (!codec.trim()) throw fail(where, 'Invalid codec; codec is required.');
    if (width === 0 || height === 0) throw fail(where, 'Invalid size.');
    if (displayWidth === 0 || displayHeight === 0) {
      throw fail(where, 'Invalid display size.');
    }
    if (bitrate === 0) throw fail(where, 'Invalid bitrate.');
    return {
      codec,
      width,
      height,
      displayWidth,
      displayHeight,
      bitrate,
      framerate,
      hardwareAcceleration,
      alpha,
      scalabilityMode,
      bitrateMode,
      latencyMode,
      contentHint,
      avc,
      hevc,
    };
  };

  /** The colour space a frame is coded in: RGB is converted with BT.601's
   *  matrix at limited range (`encoder-picture.ts`), and YUV keeps its
   *  own. */
  const codedSpace = (parts: Any): Any => {
    if (/^(RGB|BGR)/.test(String(parts.resFormat))) {
      return {
        primaries: 'smpte170m',
        transfer: 'smpte170m',
        matrix: 'smpte170m',
        fullRange: false,
      };
    }
    const c = parts.colorSpace ?? {};
    return {
      primaries: c.primaries ?? 'bt709',
      transfer: c.transfer ?? 'bt709',
      matrix: c.matrix ?? 'bt709',
      fullRange: c.fullRange ?? false,
    };
  };

  /** The bits and the frames a second an encoder is asked for. */
  const ratesOf = (c: Any): Any => ({
    framerate: Math.min(1000, c.framerate ?? 30),
    bitrate: Math.min(
      1e9,
      c.bitrate ?? Math.max(200000, Math.round(c.width * c.height * 3)),
    ),
  });
  /** What the host opens the platform's encoder with. Whether its chunks
   *  are Annex B is the codec's own dictionary's to say. */
  const platformEncoder = (c: Any, codec: string): Any => ({
    kind: 'video-encoder',
    codec,
    string: c.codec,
    annexB: (codec === 'h264' ? c.avc : c.hevc)?.format === 'annexb',
    width: c.width,
    height: c.height,
    ...ratesOf(c),
  });

  const VideoEncoder = codecClass({
    name: 'VideoEncoder',
    queueName: 'encodeQueueSize',
    config: videoEncoderConfig,
    clone: (c: Any) => {
      const out: Any = { codec: c.codec, width: c.width, height: c.height };
      for (const key of [
        'displayWidth',
        'displayHeight',
        'bitrate',
        'framerate',
        'hardwareAcceleration',
        'alpha',
        'scalabilityMode',
        'bitrateMode',
        'latencyMode',
        'contentHint',
      ]) {
        if (c[key] !== undefined) out[key] = c[key];
      }
      if (c.avc) out.avc = { ...c.avc };
      if (c.hevc) out.hevc = { ...c.hevc };
      return out;
    },
    supported: async (c: Any) => {
      const codec = hostVideoEncoderCodec(c.codec);
      if (
        !codec ||
        c.width > LARGEST ||
        c.height > LARGEST ||
        c.width * c.height > LARGEST_AREA ||
        c.alpha === 'keep' ||
        // a quantizer a frame is VP9's and AV1's, and its layers' rates are
        // none
        (c.bitrateMode === 'quantizer' &&
          ((codec !== 'vp9' && codec !== 'av1') ||
            (SCALABILITY[c.scalabilityMode] ?? 1) > 1)) ||
        (c.scalabilityMode !== undefined && !SCALABILITY[c.scalabilityMode]) ||
        (c.framerate !== undefined && !(c.framerate > 0))
      ) {
        return false;
      }
      if (codec === 'h264' || codec === 'hevc') {
        // the platform's encoder has no temporal layers here
        return (
          (SCALABILITY[c.scalabilityMode] ?? 1) === 1 &&
          (await ask('supports', platformEncoder(c, codec))) === true
        );
      }
      // libaom's temporal layers are none libavcodec has an option for
      if (codec === 'av1' && (SCALABILITY[c.scalabilityMode] ?? 1) > 1) {
        return false;
      }
      // libvpx and libaom code in software alone
      if (c.hardwareAcceleration === 'prefer-hardware') return false;
      return (await ask('supports', { kind: 'video-encoder', codec })) === true;
    },
    open: (c: Any) => {
      const codec = hostVideoEncoderCodec(c.codec);
      const theirs = codec === 'h264' || codec === 'hevc';
      const { framerate, bitrate } = ratesOf(c);
      // each frame by the number it was handed to the host under, which
      // its chunk comes back with
      const items = new Map<number, Any>();
      let next = 0;
      let told = false;
      return hostImpl(
        theirs
          ? platformEncoder(c, codec)
          : {
              kind: 'video-encoder',
              codec,
              width: c.width,
              height: c.height,
              bitrate,
              framerate,
              layers: SCALABILITY[c.scalabilityMode] ?? 1,
              quantizer: c.bitrateMode === 'quantizer',
            },
        (said: Any, run: Any) => {
          const index = Number(said.index);
          const item = items.get(index) ?? run;
          items.delete(index);
          const metadata: Any = {};
          if ((!told || said.description) && item) {
            told = true;
            const decoderConfig: Any = {
              codec: c.codec,
              codedWidth: c.width,
              codedHeight: c.height,
              displayAspectWidth: c.displayWidth ?? c.width,
              displayAspectHeight: c.displayHeight ?? c.height,
              colorSpace: codedSpace(item.parts),
            };
            if (said.description) {
              decoderConfig.description = bytesOfBase64(
                said.description,
              ).buffer;
            }
            decoderConfig.rotation = Number(item.parts.rotation) || 0;
            decoderConfig.flip = !!item.parts.flip;
            metadata.decoderConfig = decoderConfig;
          }
          if (c.scalabilityMode !== undefined) {
            metadata.svc = { temporalLayerId: Number(said.layer) || 0 };
          }
          return {
            chunk: {
              what: 'EncodedVideoChunk',
              type: said.key ? 'key' : 'delta',
              timestamp: item?.parts.timestamp ?? 0,
              duration: item ? item.parts.duration : null,
              data: bytesOfBase64(said.data),
            },
            metadata,
          };
        },
        (id: number, run: number, item: Any) => {
          const index = next++;
          items.set(index, item);
          const p = item.parts;
          call(
            'codec',
            'encode',
            id,
            run,
            JSON.stringify({
              format: p.resFormat,
              width: p.resWidth,
              height: p.resHeight,
              layout: p.layout,
              visible: p.visible,
              key: item.key,
              quantizer: codec === 'av1' ? item.av1 : item.vp9,
              index,
              colour: theirs ? codedSpace(p) : undefined,
              data: base64OfBytes(p.data),
            }),
          );
        },
      );
    },
    output: (out: Any) => [data.make(out.chunk), out.metadata],
    drop: () => {},
    flushOnConfigure: true,
  });
  Object.defineProperty(VideoEncoder.prototype, 'encode', {
    value: function encode(this: Any, frame: Any, options: Any = undefined) {
      const s = slotOf(this, 'VideoEncoder');
      const where = "Failed to execute 'encode' on 'VideoEncoder'";
      if (arguments.length < 1) {
        throw new TypeError(
          `${where}: 1 argument required, but only 0 present.`,
        );
      }
      if (!isObject(frame) || !data.serializable(frame)) {
        throw fail(where, "parameter 1 is not of type 'VideoFrame'.");
      }
      const opts = dictionary(options, where, 'VideoEncoderEncodeOptions');
      // the AV1 and VP9 registrations' own options, read whatever the codec
      const quantizerOf = (v: Any, type: string): number | undefined => {
        const { quantizer } = dictionary(v, where, type);
        return quantizer === undefined || quantizer === null
          ? undefined
          : enforced(quantizer, where, 'quantizer');
      };
      const av1 = quantizerOf(opts.av1, 'VideoEncoderEncodeOptionsForAv1');
      const keyFrame = !!opts.keyFrame;
      const vp9 = quantizerOf(opts.vp9, 'VideoEncoderEncodeOptionsForVp9');
      let parts: Any;
      try {
        parts = data.partsOf(frame);
      } catch {
        // WebCodecs 6.5, step 1: a frame closed is no frame
        throw fail(where, 'The frame has been closed.');
      }
      if (parts.what !== 'VideoFrame') {
        throw fail(where, "parameter 1 is not of type 'VideoFrame'.");
      }
      if (s.state !== 'configured') {
        throw new DOMException(
          `${where}: Cannot call 'encode' on ${s.state === 'closed' ? 'a closed' : 'an unconfigured'} codec.`,
          'InvalidStateError',
        );
      }
      const orientation = `${Number(parts.rotation) || 0}/${!!parts.flip}`;
      if (s.orientation === null || s.orientation === undefined) {
        s.orientation = orientation;
      } else if (s.orientation !== orientation) {
        throw new DOMException(
          `${where}: The frame's orientation is not the first frame's since configure().`,
          'DataError',
        );
      }
      // the frame's clone: its resource is never written, so its parts
      // hold what it shows now whatever is done with the frame
      s.queueSize += 1;
      s.queue.push(() => {
        const epoch = s.epoch;
        s.queueSize -= 1;
        scheduleDequeue(s);
        const ran = (async () => {
          if (!s.impl) return;
          await s.impl.run({ parts, key: keyFrame, av1, vp9 }, (out: Any) =>
            tellOutput(s, epoch, out),
          );
        })();
        busyWith(s, ran, epoch);
      });
      processQueue(s);
    },
    writable: true,
    enumerable: true,
    configurable: true,
  });

  // --- AudioEncoder (WebCodecs 5) -------------------------------------------

  /** The rates and channels an Opus encoder takes here: libopus codes at
   *  one of its rates, and what is at any other is resampled. */
  const OPUS_LEAST_RATE = 3000;
  const OPUS_MOST_RATE = 384000;
  /** The packet lengths libopus makes, in microseconds, longest first: a
   *  page's frame duration is coded in the longest that divides it. */
  const OPUS_PACKETS = [
    120000, 100000, 80000, 60000, 40000, 20000, 10000, 5000, 2500,
  ];

  /** WebCodecs' Opus registration, "OpusEncoderConfig", its members read in
   *  their order and checked (valid AudioEncoderConfig, 5.2). */
  const opusConfig = (v: Any, where: string): Any => {
    const d = dictionary(v, where, 'OpusEncoderConfig');
    const application =
      d.application === undefined
        ? 'audio'
        : enumOf(
            d.application,
            ['voip', 'audio', 'lowdelay'],
            where,
            'application',
          );
    const complexity =
      d.complexity === undefined
        ? undefined
        : enforced(d.complexity, where, 'complexity');
    const format =
      d.format === undefined
        ? 'opus'
        : enumOf(d.format, ['opus', 'ogg'], where, 'format');
    const frameDuration =
      d.frameDuration === undefined
        ? 20000
        : enforcedLong(d.frameDuration, where, 'frameDuration');
    const packetlossperc =
      d.packetlossperc === undefined
        ? 0
        : enforced(d.packetlossperc, where, 'packetlossperc');
    const signal =
      d.signal === undefined
        ? 'auto'
        : enumOf(d.signal, ['auto', 'music', 'voice'], where, 'signal');
    const usedtx = d.usedtx === undefined ? false : !!d.usedtx;
    const useinbandfec =
      d.useinbandfec === undefined ? false : !!d.useinbandfec;
    if (complexity !== undefined && complexity > 10) {
      throw fail(where, 'Opus complexity is more than 10.');
    }
    if (packetlossperc > 100) {
      throw fail(where, 'Opus packetlossperc is more than 100.');
    }
    if (
      frameDuration < 2500 ||
      frameDuration > 120000 ||
      frameDuration % 2500 !== 0
    ) {
      throw fail(where, 'Opus frameDuration is no multiple of 2.5 ms.');
    }
    return {
      application,
      complexity,
      format,
      frameDuration,
      packetlossperc,
      signal,
      usedtx,
      useinbandfec,
    };
  };

  /** WebCodecs 5.2, "valid AudioEncoderConfig", its members read in their
   *  order. */
  const audioEncoderConfig = (v: Any, where: string): Any => {
    const type = 'AudioEncoderConfig';
    const dict = dictionary(v, where, type);
    const aac =
      dict.aac === undefined
        ? undefined
        : formatDictionary(
            dict.aac,
            where,
            'AacEncoderConfig',
            ['aac', 'adts'],
            'aac',
          );
    const bitrate =
      dict.bitrate === undefined
        ? undefined
        : enforcedLong(dict.bitrate, where, 'bitrate');
    const bitrateMode =
      dict.bitrateMode === undefined
        ? 'variable'
        : enumOf(
            dict.bitrateMode,
            ['constant', 'variable'],
            where,
            'bitrateMode',
          );
    if (dict.codec === undefined) throw required(where, 'codec', type);
    const codec = String(dict.codec);
    if (dict.numberOfChannels === undefined) {
      throw required(where, 'numberOfChannels', type);
    }
    const numberOfChannels = enforced(
      dict.numberOfChannels,
      where,
      'numberOfChannels',
    );
    const opus =
      dict.opus === undefined ? undefined : opusConfig(dict.opus, where);
    if (dict.sampleRate === undefined) {
      throw required(where, 'sampleRate', type);
    }
    const sampleRate = enforced(dict.sampleRate, where, 'sampleRate');
    if (!codec.trim()) throw fail(where, 'Invalid codec; codec is required.');
    if (sampleRate === 0) throw fail(where, 'Invalid sampleRate.');
    if (numberOfChannels === 0) throw fail(where, 'Invalid numberOfChannels.');
    if (bitrate === 0 || (bitrate ?? 0) > 4294967295) {
      throw fail(where, 'Invalid bitrate.');
    }
    if (
      codec === 'opus' &&
      bitrate !== undefined &&
      (bitrate < 6000 || bitrate > 510000 * numberOfChannels)
    ) {
      throw fail(where, 'Opus bitrate is out of range.');
    }
    return {
      codec,
      sampleRate,
      numberOfChannels,
      bitrate,
      bitrateMode,
      opus,
      aac,
    };
  };

  const AudioEncoder = codecClass({
    name: 'AudioEncoder',
    queueName: 'encodeQueueSize',
    config: audioEncoderConfig,
    clone: (c: Any) => {
      const out: Any = {
        codec: c.codec,
        sampleRate: c.sampleRate,
        numberOfChannels: c.numberOfChannels,
      };
      if (c.bitrate !== undefined) out.bitrate = c.bitrate;
      out.bitrateMode = c.bitrateMode;
      if (c.opus) out.opus = { ...c.opus, complexity: c.opus.complexity ?? 9 };
      if (c.aac) out.aac = { ...c.aac };
      return out;
    },
    supported: async (c: Any) => {
      if (
        c.codec !== 'opus' ||
        c.sampleRate < OPUS_LEAST_RATE ||
        c.sampleRate > OPUS_MOST_RATE ||
        c.numberOfChannels > 255 ||
        c.opus?.format === 'ogg'
      ) {
        return false;
      }
      return (
        (await ask('supports', { kind: 'audio-encoder', codec: 'opus' })) ===
        true
      );
    },
    open: (c: Any) => {
      const o = c.opus ?? {};
      const packet =
        OPUS_PACKETS.find((us) => (o.frameDuration ?? 20000) % us === 0) ??
        20000;
      let said: Any = null;
      // where the encoder's packets start: the first input's timestamp
      // after it opens, and after each flush, which opens libopus again
      let base: number | null = null;
      let told = false;
      return hostImpl(
        {
          kind: 'audio-encoder',
          codec: 'opus',
          sampleRate: c.sampleRate,
          channels: c.numberOfChannels,
          bitrate: c.bitrate ?? Math.min(510000, 64000 * c.numberOfChannels),
          frameMs: packet / 1000,
          group: (o.frameDuration ?? 20000) / packet,
          application: o.application ?? 'audio',
          constant: c.bitrateMode === 'constant',
          complexity: o.complexity ?? 9,
          packetLoss: o.packetlossperc ?? 0,
          fec: !!o.useinbandfec,
          dtx: !!o.usedtx,
        },
        (out: Any) => {
          const metadata: Any = {};
          if (!told) {
            told = true;
            const decoderConfig: Any = {
              codec: 'opus',
              sampleRate: c.sampleRate,
              numberOfChannels: c.numberOfChannels,
            };
            if (said?.description) {
              decoderConfig.description = bytesOfBase64(
                said.description,
              ).slice().buffer;
            }
            metadata.decoderConfig = decoderConfig;
          }
          return {
            chunk: {
              what: 'EncodedAudioChunk',
              type: 'key',
              timestamp: Math.round((base ?? 0) + Number(out.index) * packet),
              duration: packet * (Number(out.count) || 1),
              data: bytesOfBase64(out.data),
            },
            metadata,
          };
        },
        (id: number, run: number, item: Any) => {
          base ??= item.timestamp;
          call(
            'codec',
            'encode',
            id,
            run,
            JSON.stringify({
              frames: item.frames,
              data: base64OfBytes(item.samples),
            }),
          );
        },
      ).then((impl: Any) => {
        if (!impl || typeof impl.run !== 'function') return impl;
        said = impl.said;
        const flush = impl.flush;
        impl.flush = async (emit: Any) => {
          await flush(emit);
          base = null;
        };
        return impl;
      });
    },
    output: (out: Any) => [data.make(out.chunk), out.metadata],
    drop: () => {},
    flushOnConfigure: true,
  });
  Object.defineProperty(AudioEncoder.prototype, 'encode', {
    value: function encode(this: Any, audio: Any) {
      const s = slotOf(this, 'AudioEncoder');
      const where = "Failed to execute 'encode' on 'AudioEncoder'";
      if (arguments.length < 1) {
        throw new TypeError(
          `${where}: 1 argument required, but only 0 present.`,
        );
      }
      if (!isObject(audio) || !data.serializable(audio)) {
        throw fail(where, "parameter 1 is not of type 'AudioData'.");
      }
      let parts: Any;
      try {
        parts = data.partsOf(audio);
      } catch {
        // WebCodecs 5.5, step 1: data closed is no data
        throw fail(where, 'The AudioData has been closed.');
      }
      if (parts.what !== 'AudioData') {
        throw fail(where, "parameter 1 is not of type 'AudioData'.");
      }
      if (s.state !== 'configured') {
        throw new DOMException(
          `${where}: Cannot call 'encode' on ${s.state === 'closed' ? 'a closed' : 'an unconfigured'} codec.`,
          'InvalidStateError',
        );
      }
      s.queueSize += 1;
      s.queue.push(() => {
        const epoch = s.epoch;
        s.queueSize -= 1;
        scheduleDequeue(s);
        const ran = (async () => {
          if (!s.impl) return;
          const c = s.config;
          if (
            parts.sampleRate !== c.sampleRate ||
            parts.numberOfChannels !== c.numberOfChannels
          ) {
            // WebCodecs 5.5: data unlike the configuration closes the
            // encoder with an EncodingError
            throw new DOMException(
              'The AudioData does not match the configuration.',
              'EncodingError',
            );
          }
          const clone = data.make(parts);
          const samples = new Float32Array(
            parts.numberOfFrames * parts.numberOfChannels,
          );
          clone.copyTo(samples, { planeIndex: 0, format: 'f32' });
          clone.close();
          await s.impl.run(
            {
              samples: new Uint8Array(samples.buffer),
              frames: parts.numberOfFrames,
              timestamp: parts.timestamp,
            },
            (out: Any) => tellOutput(s, epoch, out),
          );
        })();
        busyWith(s, ran, epoch);
      });
      processQueue(s);
    },
    writable: true,
    enumerable: true,
    configurable: true,
  });

  // --- ImageDecoder (WebCodecs 10) ------------------------------------------
  //
  // The model is here and the decoding is the host's, as for the codecs: what
  // the page hands over goes to the host a chunk at a time (`imageDecoder`'s
  // `data`), which answers with the image's track as far as what came says
  // it, and a frame asked for is decoded there and told by `__imageDecoder`.
  // Decodes are answered one after another, in the order they were asked.

  /** What a frame ask waits on, by the ask's number. */
  const imageWaiting = new Map<number, (kind: string, said: Any) => void>();
  let imageAsks = 0;
  let imageDecoders = 0;
  entry('__imageDecoder', () => {
    const [ask, kind, said] = input() as [number, string, Any];
    const settle = imageWaiting.get(ask);
    imageWaiting.delete(ask);
    settle?.(kind, said);
    return true;
  });
  const TRACK_TOKEN = {};
  const imageClosed = (where: string): Any =>
    new DOMException(
      `${where}: The decoder has been closed.`,
      'InvalidStateError',
    );

  class ImageTrack {
    constructor(token: Any = undefined, decoder: Any = null) {
      if (token !== TRACK_TOKEN) throw new TypeError('Illegal constructor');
      slots.set(this, {
        what: 'ImageTrack',
        decoder,
        animated: false,
        frameCount: 0,
        repetitionCount: 0,
      });
    }
    get animated(): boolean {
      return slotOf(this, 'ImageTrack').animated;
    }
    get frameCount(): number {
      return slotOf(this, 'ImageTrack').frameCount;
    }
    get repetitionCount(): number {
      return slotOf(this, 'ImageTrack').repetitionCount;
    }
    get selected(): boolean {
      const t = slotOf(this, 'ImageTrack');
      const d = t.decoder && slots.get(t.decoder);
      return !!d && !d.closed && d.selected === this;
    }
    /** WebCodecs 10.7: selecting a track aborts what waits on the one
     *  selected before, and unselecting the selected one leaves none. */
    set selected(v: Any) {
      const t = slotOf(this, 'ImageTrack');
      const d = t.decoder && slots.get(t.decoder);
      if (!d || d.closed) return;
      const on = !!v;
      if (on === (d.selected === this)) return;
      d.selected = on ? this : null;
      abortDecodes(
        d,
        new DOMException('Aborted by a track change.', 'AbortError'),
      );
    }
  }
  webIdl(ImageTrack, 'ImageTrack');

  class ImageTrackList {
    constructor(token: Any = undefined, decoder: Any = null) {
      if (token !== TRACK_TOKEN) throw new TypeError('Illegal constructor');
      let resolve: Any;
      let reject: Any;
      const ready = new P((ok: Any, no: Any) => {
        resolve = ok;
        reject = no;
      });
      ready.catch(() => {});
      slots.set(this, {
        what: 'ImageTrackList',
        decoder,
        items: [] as Any[],
        ready,
        resolve,
        reject,
        settled: false,
      });
    }
    get length(): number {
      return slotOf(this, 'ImageTrackList').items.length;
    }
    /** A promise-typed attribute: on what is no track list, a rejection
     *  (Web IDL 3.7.6). */
    get ready(): Any {
      try {
        return slotOf(this, 'ImageTrackList').ready;
      } catch (error) {
        return P.reject(error);
      }
    }
    get selectedIndex(): number {
      const l = slotOf(this, 'ImageTrackList');
      const d = slots.get(l.decoder);
      return d && d.selected ? l.items.indexOf(d.selected) : -1;
    }
    get selectedTrack(): Any {
      const l = slotOf(this, 'ImageTrackList');
      const d = slots.get(l.decoder);
      return (d && d.selected) || null;
    }
  }
  webIdl(ImageTrackList, 'ImageTrackList');
  // `length` is an attribute here, which `webIdl` passes over as a
  // function's own
  Object.defineProperty(ImageTrackList.prototype, 'length', {
    ...Object.getOwnPropertyDescriptor(ImageTrackList.prototype, 'length'),
    enumerable: true,
  });
  /** A track list's indexed getter: its tracks as its own numbered
   *  properties. */
  const listTracks = (list: Any): void => {
    const { items } = slotOf(list, 'ImageTrackList');
    for (let i = items.length; i in list; i++) delete list[i];
    items.forEach((item: Any, i: number) =>
      Object.defineProperty(list, i, {
        value: item,
        enumerable: true,
        configurable: true,
      }),
    );
  };

  /** Rejects every decode waiting, and starts none of them. */
  const abortDecodes = (d: Any, error: Any): void => {
    const queue = d.queue.splice(0);
    d.epoch++;
    for (const q of queue) q.reject(error);
  };

  /** WebCodecs 10.2.4, "close ImageDecoder": everything waiting rejected
   *  with `error`, the tracks gone, the host let go. */
  const closeDecoder = (d: Any, error: Any): void => {
    if (d.closed) return;
    d.closed = true;
    d.type = '';
    d.selected = null;
    abortDecodes(d, error);
    const list = slots.get(d.tracks);
    for (const t of list.items) slots.get(t).decoder = null;
    list.items = [];
    listTracks(d.tracks);
    if (!list.settled) {
      list.settled = true;
      list.reject(error);
    }
    if (!d.completeSettled) {
      d.completeSettled = true;
      d.rejectCompleted(error);
    }
    d.reader?.cancel?.().catch?.(() => {});
    d.reader = null;
    try {
      call('imageDecoder', 'close', d.id);
    } catch {}
  };

  /** What the host says of the bytes so far: the track made, or brought
   *  up to date, and what waits on it gone on with. */
  const told = (d: Any, info: Any): void => {
    if (d.closed) return;
    if (info.status === 'error') {
      closeDecoder(
        d,
        new DOMException('The image could not be decoded.', 'EncodingError'),
      );
      return;
    }
    if (info.status === 'ready') {
      d.delays = info.delays;
      d.decodable = Number(info.decodable) || 0;
      const list = slots.get(d.tracks);
      let track = list.items[0];
      if (!track) {
        track = new (ImageTrack as Any)(TRACK_TOKEN, d.self);
        list.items.push(track);
        listTracks(d.tracks);
        d.selected = track;
      }
      const t = slots.get(track);
      t.frameCount = info.delays.length;
      t.animated = !!info.animated;
      t.repetitionCount =
        info.repetition === null ? Infinity : Number(info.repetition);
      if (!list.settled) {
        list.settled = true;
        list.resolve(undefined);
      }
    }
    if (d.complete && !d.completeSettled) {
      if (info.status === 'pending') {
        closeDecoder(
          d,
          new DOMException('The image could not be decoded.', 'EncodingError'),
        );
        return;
      }
      d.completeSettled = true;
      d.resolveCompleted(undefined);
    }
    runDecodes(d);
  };

  /** Hands the host a chunk and hears what it makes of the bytes. */
  const feed = (d: Any, bytes: Uint8Array | null, complete: boolean): void => {
    if (d.closed) return;
    if (complete) d.complete = true;
    let info: Any;
    try {
      info = JSON.parse(
        String(
          call(
            'imageDecoder',
            'data',
            d.id,
            bytes ? base64OfBytes(bytes) : '',
            (complete ? '1' : '0') + d.type,
          ),
        ),
      );
    } catch {
      info = { status: 'error' };
    }
    if (info.status === 'waiting') {
      const ask = ++imageAsks;
      imageWaiting.set(ask, (_kind: string, said: Any) => told(d, said));
      call('imageDecoder', 'track', d.id, ask);
      return;
    }
    told(d, info);
  };

  /** The decode at the head of the queue, where what it asks for is there:
   *  one at a time, in order (WebCodecs 10.2.4, "decode"). */
  const runDecodes = (d: Any): void => {
    if (d.closed || d.busy || !d.queue.length) return;
    const head = d.queue[0];
    // nothing is decoded before the tracks are established
    if (!slots.get(d.tracks).settled) return;
    if (!d.selected) {
      d.queue.shift();
      head.reject(
        new DOMException(
          "Failed to execute 'decode' on 'ImageDecoder': No track is selected.",
          'InvalidStateError',
        ),
      );
      runDecodes(d);
      return;
    }
    const count = slots.get(d.selected).frameCount;
    if (head.index >= count) {
      if (!d.complete) return;
      d.queue.shift();
      head.reject(
        new RangeError(
          `Failed to execute 'decode' on 'ImageDecoder': Frame index ${head.index} is out of range.`,
        ),
      );
      runDecodes(d);
      return;
    }
    // a frame that has not all come yet is waited for
    if (head.index >= d.decodable && !d.complete) return;
    d.busy = true;
    const epoch = d.epoch;
    const ask = ++imageAsks;
    imageWaiting.set(ask, (kind: string, said: Any) => {
      d.busy = false;
      if (d.closed || d.epoch !== epoch || d.queue[0] !== head) {
        runDecodes(d);
        return;
      }
      if (kind !== 'frame') {
        closeDecoder(
          d,
          new DOMException('The image could not be decoded.', 'EncodingError'),
        );
        return;
      }
      d.queue.shift();
      let timestamp = 0;
      for (let i = 0; i < head.index; i++) timestamp += d.delays[i] * 1000;
      const animated = slots.get(d.selected).animated;
      const w = Number(said.width);
      const h = Number(said.height);
      const image = data.make({
        what: 'VideoFrame',
        resFormat: 'RGBA',
        resWidth: w,
        resHeight: h,
        layout: [{ offset: 0, stride: w * 4 }],
        format: 'RGBA',
        codedWidth: w,
        codedHeight: h,
        visible: { x: 0, y: 0, width: w, height: h },
        displayWidth: w,
        displayHeight: h,
        timestamp,
        duration: animated ? d.delays[head.index] * 1000 : null,
        colorSpace: {
          primaries: 'bt709',
          transfer: 'iec61966-2-1',
          matrix: 'rgb',
          fullRange: true,
        },
        rotation: 0,
        flip: false,
        metadata: {},
        data: bytesOfBase64(String(said.data)),
      });
      head.resolve({ image, complete: true });
      runDecodes(d);
    });
    try {
      call('imageDecoder', 'frame', d.id, `${ask},${head.index}`);
    } catch {
      imageWaiting.delete(ask);
      d.busy = false;
      closeDecoder(
        d,
        new DOMException('The image could not be decoded.', 'EncodingError'),
      );
    }
  };

  /** Reads a page's stream into the decoder, a chunk at a time. */
  const pump = async (d: Any, reader: Any): Promise<void> => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (d.closed) return;
        if (done) {
          feed(d, null, true);
          return;
        }
        const tag = toTag(value);
        const bytes =
          tag === 'ArrayBuffer' || tag === 'SharedArrayBuffer'
            ? new Uint8Array(value.slice(0))
            : ArrayBuffer.isView(value)
              ? new Uint8Array(
                  (value as ArrayBufferView).buffer.slice(
                    (value as ArrayBufferView).byteOffset,
                    (value as ArrayBufferView).byteOffset +
                      (value as ArrayBufferView).byteLength,
                  ),
                )
              : null;
        if (!bytes) {
          closeDecoder(
            d,
            new DOMException('A chunk is not a BufferSource.', 'EncodingError'),
          );
          return;
        }
        feed(d, bytes, false);
      }
    } catch (error) {
      if (!d.closed) {
        closeDecoder(
          d,
          new DOMException('The stream could not be read.', 'EncodingError'),
        );
      }
    }
  };

  const supportedImageType = (type: string): boolean => {
    try {
      return call('imageDecoder', 'supports', type) === true;
    } catch {
      return false;
    }
  };

  class ImageDecoder {
    constructor(init: Any) {
      const where = "Failed to construct 'ImageDecoder'";
      if (arguments.length < 1) {
        throw fail(where, '1 argument required, but only 0 present.');
      }
      const opts = dictionary(init, where, 'ImageDecoderInit');
      if (opts.type === undefined)
        throw required(where, 'type', 'ImageDecoderInit');
      const type = String(opts.type);
      if (opts.data === undefined)
        throw required(where, 'data', 'ImageDecoderInit');
      const source = opts.data;
      const isStream =
        isObject(source) &&
        typeof source.getReader === 'function' &&
        toTag(source) === 'ReadableStream';
      let bytes: Uint8Array | null = null;
      if (!isStream) {
        const buffer = bufferOf(source);
        if (!buffer) {
          throw fail(
            where,
            "Failed to read the 'data' property from 'ImageDecoderInit': The provided value is not of type '(AllowSharedBufferSource or ReadableStream)'.",
          );
        }
        if (buffer.detached) {
          throw fail(where, 'The provided data has been detached.');
        }
        bytes = new Uint8Array(buffer.bytes);
        if (!bytes.length) throw fail(where, 'The provided data is empty.');
      } else if (source.locked) {
        throw fail(where, 'The provided stream is locked.');
      }
      // a valid MIME type, as `type` must be (WebCodecs 10.2.2)
      if (
        !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+\/[!#$%&'*+.^_`|~0-9A-Za-z-]+(?:\s*;.*)?$/.test(
          type.trim(),
        )
      ) {
        throw fail(
          where,
          `The type provided ('${type}') is not a valid MIME type.`,
        );
      }
      D.data.detachAll(D.data.transferList(opts.transfer, where));
      let resolveCompleted: Any;
      let rejectCompleted: Any;
      const completed = new P((ok: Any, no: Any) => {
        resolveCompleted = ok;
        rejectCompleted = no;
      });
      completed.catch(() => {});
      const d: Any = {
        what: 'ImageDecoder',
        self: this,
        id: ++imageDecoders,
        type,
        closed: false,
        complete: false,
        completeSettled: false,
        completed,
        resolveCompleted,
        rejectCompleted,
        selected: null,
        delays: [],
        decodable: 0,
        queue: [] as Any[],
        busy: false,
        epoch: 0,
        reader: null,
        tracks: null,
      };
      slots.set(this, d);
      d.tracks = new (ImageTrackList as Any)(TRACK_TOKEN, this);
      const supported = supportedImageType(type);
      if (isStream) d.reader = source.getReader();
      task(() => {
        if (d.closed) return;
        if (!supported) {
          closeDecoder(
            d,
            new DOMException(
              `The type provided ('${type}') is not supported.`,
              'NotSupportedError',
            ),
          );
          return;
        }
        if (bytes) feed(d, bytes, true);
        else void pump(d, d.reader);
      });
    }
    get type(): string {
      return slotOf(this, 'ImageDecoder').type;
    }
    get complete(): boolean {
      return slotOf(this, 'ImageDecoder').complete;
    }
    get completed(): Any {
      try {
        return slotOf(this, 'ImageDecoder').completed;
      } catch (error) {
        return P.reject(error);
      }
    }
    get tracks(): Any {
      return slotOf(this, 'ImageDecoder').tracks;
    }
    decode(options: Any = undefined): Any {
      let d: Any;
      try {
        d = slotOf(this, 'ImageDecoder');
      } catch (error) {
        return P.reject(error);
      }
      const where = "Failed to execute 'decode' on 'ImageDecoder'";
      let index = 0;
      try {
        const opts = dictionary(options, where, 'ImageDecodeOptions');
        if (opts.frameIndex !== undefined) {
          index = enforced(opts.frameIndex, where, 'frameIndex');
        }
      } catch (error) {
        return P.reject(error);
      }
      if (d.closed) return P.reject(imageClosed(where));
      return new P((resolve: Any, reject: Any) => {
        d.queue.push({ index, resolve, reject });
        runDecodes(d);
      });
    }
    reset(): void {
      const d = slotOf(this, 'ImageDecoder');
      if (d.closed) return;
      abortDecodes(d, new DOMException('Aborted by reset().', 'AbortError'));
    }
    close(): void {
      const d = slotOf(this, 'ImageDecoder');
      closeDecoder(d, new DOMException('Aborted by close().', 'AbortError'));
    }
    static isTypeSupported(type: Any): Any {
      if (arguments.length < 1) {
        return P.reject(
          new TypeError(
            "Failed to execute 'isTypeSupported' on 'ImageDecoder': 1 argument required, but only 0 present.",
          ),
        );
      }
      return P.resolve(supportedImageType(String(type)));
    }
  }
  webIdl(ImageDecoder, 'ImageDecoder');

  return {
    interfaces: {
      AudioDecoder,
      AudioEncoder,
      VideoDecoder,
      VideoEncoder,
      ImageDecoder,
      ImageTrackList,
      ImageTrack,
    },
  };
}
