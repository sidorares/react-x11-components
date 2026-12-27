// Media Source Extensions, as a page's scripts see it: a `MediaSource`, which
// a media element opens through an object URL, and the `SourceBuffer`
// interface a player reads off the global before it makes one.
//
// **This function is source text**, as `installDom` is (`dom.ts`): the
// engine hands it to the context through `Function.prototype.toString()`,
// so it closes over nothing, and `installDom` calls it with what it reaches
// the element by.
//
// **What plays a page's media is a player the host mounts over the box, which
// opens a URL** (`videos.ts`, `sounds.ts`). So what a page appends of
// fragmented MP4 — H.264 and AAC, what YouTube streams — is handed to it as
// an HLS stream the host serves over loopback, a few seconds at a time as it
// is appended (`feeds.ts`), and `isTypeSupported` says yes to those types
// where the player reads HLS and to no other. YouTube's watch page plays
// nothing without them: its player gets no file it could play whole.
//
// **A clip is another matter.** Apple's product pages make a `MediaSource` in
// every browser that is not Safari, without asking, and `addSourceBuffer` a
// few seconds of VP9 in WebM that they fetched whole, which they scrub with
// the scroll. That is the one type `addSourceBuffer` takes, where the host's
// player plays VP9 (`clips.ts`): what is appended is kept on the host's side,
// and when the page ends the stream the host hands the player a file of it.
// Asked first, `isTypeSupported` still says no to it, since a streaming player
// would append and show nothing until its end.
//
// **A page's other types have the path they always had**: `addSourceBuffer`
// throws the `NotSupportedError` a browser throws for a type it cannot decode.
// A stream that ends with no `SourceBuffer` fails its element, as Chrome's
// does given no tracks.
//
// **A dedicated worker has it too, its element in a page** (MSE 3.4 and 4):
// the worker hands the page its `MediaSource`'s `handle`, which a `<video>`
// takes as its `srcObject`. What the page appends stays with the worker, whose
// host keeps the buffers and serves the player its stream; the page's realm
// has the element, its clock and its player. Between them is the port the
// handle was transferred with: what the source tells its element goes one way
// (`serve`), with all that `buffered` and `seekable` read of it, and where the
// element's clock is and what its player said the other (`attachAcross`). A
// shared worker's and a service worker's global have none of it.

/** What `installDom` hands this. */
export interface MseDeps {
  DOMException: unknown;
  QuotaExceededError: unknown;
  EventTarget: unknown;
  /** Sets a target's `on<type>` handler, which takes its place among
   *  its listeners as it is first set (HTML 8.1.8.1). */
  setHandler(target: unknown, type: string, value: unknown): void;
  Event: unknown;
  /** Dispatches an event the user agent fires. */
  fire(target: unknown, event: unknown): void;
  /** Runs a step in a task of its own, in order with the media element's
   *  (HTML's "queue a media element task"). */
  task(fn: () => void): void;
  /** Asks the host (`mse…`, `clips.ts`): a primitive each way. */
  host(op: string, a?: unknown, b?: unknown, c?: unknown): unknown;
  /** Bytes as base64, the form they cross to the host in. */
  base64(bytes: Uint8Array): string;
  /** Two ports of the realm's own, entangled, that no page holds, and one
   *  talked through: what a `MediaSourceHandle` is transferred with. */
  pair(): [unknown, unknown];
  /** The realm's own `Map`, whose methods no page replaces. */
  Table: unknown;
  cross(port: unknown): MsePort;
  /** A `TimeRanges` of `[start, end]` pairs, which it holds from then on. */
  timeRanges(ranges: readonly (readonly [number, number])[]): unknown;
  isTimeRanges(value: unknown): boolean;
}

/** A port as this talks through it: each message a type and its value. */
export interface MsePort {
  post(type: string, value: unknown): void;
  listen(
    message: (type: unknown, value: unknown) => void,
    error: () => void,
  ): void;
  close(): void;
}

/** The media element a source is attached to, as the source tells it. */
export interface MseElement {
  /** The element, as the host numbers it. */
  id: number;
  /** The URL its source was set as, which its player's news is told by. */
  src: string;
  /** Where its clock is, which what a full buffer evicts keeps clear of. */
  time(): number;
  durationChanged(duration: number): void;
  /** The stream ended with nothing to play, or with `error`: `'network'` or
   *  `'decode'`. */
  failed(error?: string): void;
  /** The stream's head has been read: its length and its picture's size. */
  metadata(duration: number, width: number, height: number): void;
  /** What is buffered moved. Where that is its first frame, `then` is called
   *  with `loadeddata` queued and what says it can play not yet. */
  buffered(then?: () => void): void;
  /** An initialization segment came with what a licence is asked by, its
   *  `pssh` boxes, as base64 (EME's `cenc` initialization data). */
  encrypted?(initData: string): void;
  /** The stream has ended, with something to play. */
  ended(): void;
  /** What its player said, in the page's own time, of a stream another
   *  realm's source hands it. */
  played(kind: string, value: string): void;
}

export interface MseInstalled {
  interfaces: Record<string, unknown>;
  isSource(value: unknown): boolean;
  /** MSE 3.15.1, attaching to a media element: false where the source is
   *  not closed, which is a failure of the element's. */
  attach(source: unknown, element: MseElement): boolean;
  /** MSE 3.15.2, detaching from a media element. */
  detach(source: unknown): void;
  /** What a source has buffered, as a `TimeRanges`. */
  buffered(source: unknown): unknown;
  /** What its element can seek in, as a `TimeRanges` (MSE's
   *  extension of `seekable`). */
  seekable(source: unknown): unknown;
  /** Whether it has `time`, and how far on it has it from there. */
  ahead(source: unknown, time: number): number;
  /** How far the element's clock may go from `time` before a frame no key
   *  opens (`eme.ts`), or null where none is in its way. */
  locked(source: unknown, time: number): number | null;
  /** Where what is buffered next starts, where that is a moment after
   *  `time`, which a seek to `time` lands before; else null. */
  late(source: unknown, time: number): number | null;
  /** The size of the picture at `time`, and when it next changes, of a
   *  stream whose picture has been more than one size; else null. */
  size(
    source: unknown,
    time: number,
  ): { width: number; height: number; until: number } | null;
  /** Whether a player plays what it holds as it is appended (`feeds.ts`),
   *  so that the element's clock is its player's from the start. */
  streams(source: unknown): boolean;
  /** Whether the page ended its stream. */
  ended(source: unknown): boolean;
  /** The element's clock was set: told to a source of another realm, whose
   *  host has the stream its player is sought in. */
  sought(source: unknown, time: number): void;
  /** What the player of such a source said, or false for any other's. */
  said(id: number, src: string, kind: string, value: string): boolean;
  /** What the player of an element in another realm is to play now. */
  show(id: number, url: string | null, at: number): void;
  isHandle(value: unknown): boolean;
  /** A handle was set as a `srcObject`, which no transfer takes after. */
  use(handle: unknown): void;
  /** Whether a handle is still its realm's to transfer. */
  movable(handle: unknown): boolean;
  /** A handle as it is transferred: the port it goes as, given up once the
   *  message is serialized (`commit`). */
  handleOut(handle: unknown): {
    ports: unknown[];
    commit(): void;
    abort(): void;
  };
  /** And one made here of such a port. */
  handleIn(port: unknown): unknown;
  /** This realm is a worker's: a dedicated one's has the interfaces this
   *  answers, and any other none. */
  worker(dedicated: boolean): Record<string, unknown>;
}

export function installMse(deps: MseDeps): MseInstalled {
  'use strict';
  type Any = any;
  const D: Any = deps;
  const DOMException: Any = D.DOMException;
  const QuotaExceededError: Any = D.QuotaExceededError;
  const EventTarget: Any = D.EventTarget;
  const setHandler: Any = D.setHandler;
  const Event: Any = D.Event;
  const fire: Any = D.fire;
  const task: Any = D.task;
  const host: Any = D.host;
  const base64: Any = D.base64;
  const Table: Any = D.Table;
  const parse: Any = JSON.parse;
  const stringify: Any = JSON.stringify;
  const isView: Any = ArrayBuffer.isView;
  const classOf: Any = Object.prototype.toString;
  const Uint8: Any = Uint8Array;

  const WM: Any = WeakMap;
  const wmGet: Any = WM.prototype.get;
  const wmSet: Any = WM.prototype.set;
  const apply: Any = Reflect.apply;
  const TOKEN = Object.freeze(Object.create(null));
  /** How late a stream may start and still play from 0, in seconds, as
   *  Chrome has it. */
  const START_GAP = 1;
  /** And how late after where a page seeks, as `feeds.ts`'s `START_SLACK`
   *  has its player start there. */
  const START_SLACK = 0.5;

  const typeError = (message: string): Any => new TypeError(message);
  const illegal = (): Any => typeError('Illegal invocation');
  const illegalConstructor = (name: string): Any =>
    typeError(`Failed to construct '${name}': Illegal constructor`);
  const failed = (method: string, message: string): string =>
    `Failed to execute '${method}' on 'MediaSource': ${message}`;
  const notOpen = (context: string): Any =>
    new DOMException(
      `${context}: The MediaSource's readyState is not 'open'.`,
      'InvalidStateError',
    );

  const slots = new WM();
  const slotsOf = (self: Any): Any =>
    self && typeof self === 'object' ? apply(wmGet, slots, [self]) : null;
  const slotOf = (self: Any, tag: string): Any => {
    const s =
      self && typeof self === 'object' ? apply(wmGet, slots, [self]) : null;
    if (!s || !s[tag]) throw illegal();
    return s;
  };

  /** Web IDL 3.7.6: an attribute of these interfaces read or set on an
   *  object that is none of them is a `TypeError`. */
  const branded = (self: Any): void => {
    if (!self || typeof self !== 'object' || !apply(wmGet, slots, [self])) {
      throw illegal();
    }
  };
  /** An event handler IDL attribute, which the realm's `EventTarget`
   *  runs from `_handlers` as it dispatches. */
  const handler = (proto: Any, name: string): void => {
    const get = function (this: Any) {
      branded(this);
      return this._handlers[name] ?? null;
    };
    const set = function (this: Any, fn: Any) {
      branded(this);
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

  class SourceBufferList extends EventTarget {
    constructor(token: Any = undefined) {
      super();
      if (token !== TOKEN) throw illegalConstructor('SourceBufferList');
      apply(wmSet, slots, [this, { list: true, items: [] }]);
    }
    get length(): number {
      return slotOf(this, 'list').items.length;
    }
  }
  handler(SourceBufferList.prototype, 'addsourcebuffer');
  handler(SourceBufferList.prototype, 'removesourcebuffer');
  // Web IDL 3.7.8: an interface with an indexed getter and a length
  Object.defineProperty(SourceBufferList.prototype, Symbol.iterator, {
    value: Array.prototype.values,
    writable: true,
    configurable: true,
  });

  /** A list's indexed getter: its items as its own numbered properties. */
  const listed = (list: Any): void => {
    const { items } = slotOf(list, 'list');
    // an `EventTarget`'s own fields are the realm's: only the numbers go
    for (let i = items.length; i in list; i += 1) delete list[i];
    items.forEach((item: Any, i: number) => {
      Object.defineProperty(list, i, {
        value: item,
        enumerable: true,
        configurable: true,
      });
    });
  };
  const addTo = (list: Any, item: Any, at?: number): void => {
    const { items } = slotOf(list, 'list');
    items.splice(at ?? items.length, 0, item);
    listed(list);
    task(() => fire(list, new Event('addsourcebuffer')));
  };
  const removeFrom = (list: Any, item: Any): void => {
    const s = slotOf(list, 'list');
    const at = s.items.indexOf(item);
    if (at < 0) return;
    s.items.splice(at, 1);
    listed(list);
    task(() => fire(list, new Event('removesourcebuffer')));
  };

  const timeRanges: Any = D.timeRanges;

  /** What of `a` is in none of `b`, each `[start, end]` in order. */
  const less = (a: Any, b: Any): [number, number][] => {
    const out: [number, number][] = [];
    for (const [start, end] of a) {
      let from = start;
      for (const [s, e] of b) {
        if (e <= from || s >= end) continue;
        if (s > from) out.push([from, s]);
        from = Math.max(from, e);
      }
      if (from < end) out.push([from, end]);
    }
    return out;
  };
  /** A buffer's `buffered` moved, which one of a `ManagedMediaSource` tells
   *  the page, with what came and what went (MSE 3, `bufferedchange`). */
  const setRanges = (buffer: Any, s: Any, ranges: Any): void => {
    const before = s.ranges;
    s.ranges = ranges;
    if (!s.managed) return;
    const added = less(ranges, before);
    const removed = less(before, ranges);
    if (!added.length && !removed.length) return;
    task(() =>
      fire(
        buffer,
        new BufferedChangeEvent('bufferedchange', {
          addedRanges: timeRanges(added),
          removedRanges: timeRanges(removed),
        }),
      ),
    );
  };

  /** How much is buffered ahead of the clock, in seconds, below which a
   *  managed source asks for more, and at which it has enough. */
  const MORE_BELOW = 10;
  const ENOUGH_AT = 30;
  /** MSE 3's managed source buffer monitoring: whether a
   *  `ManagedMediaSource` wants more of the page, told as it turns. One that
   *  has ended, or is detached, wants none. */
  const monitor = (source: Any, ahead?: number): void => {
    const s = slotOf(source, 'source');
    if (!s.managed) return;
    const wants =
      s.state === 'open' &&
      !!s.element &&
      (ahead ?? aheadOf(source, s.element.time())) <
        (s.streaming ? ENOUGH_AT : MORE_BELOW);
    if (wants === s.streaming) return;
    s.streaming = wants;
    task(() =>
      fire(source, new Event(wants ? 'startstreaming' : 'endstreaming')),
    );
  };
  const aheadOf = (source: Any, time: number): number => {
    for (const [i, [start, end]] of holds(source).entries()) {
      // what starts a little after 0, as a track an empty edit delays
      // does, plays from 0
      const from = i === 0 && start <= START_GAP ? 0 : start - 0.0005;
      if (time >= from && time < end) return end - time;
    }
    return -1;
  };

  const sbFailed = (method: string, message: string): string =>
    `Failed to execute '${method}' on 'SourceBuffer': ${message}`;
  const sbInvalid = (method: string, message: string): Any =>
    new DOMException(sbFailed(method, message), 'InvalidStateError');
  /** A `double` attribute's value (Web IDL 3.2.5): no infinity, no NaN. */
  const finite = (v: Any, name: string): number => {
    const n = +v;
    if (!Number.isFinite(n)) {
      throw typeError(
        `Failed to set the '${name}' property on 'SourceBuffer': The provided double value is non-finite.`,
      );
    }
    return n;
  };
  /** What an attribute of a buffer asks before it changes (MSE 3.2): the
   *  buffer still its source's, and nothing under way. */
  const unchanging = (s: Any, name: string): void => {
    const context = `Failed to set the '${name}' property on 'SourceBuffer'`;
    if (s.removed) {
      throw new DOMException(
        `${context}: This SourceBuffer has been removed from the parent media source.`,
        'InvalidStateError',
      );
    }
    if (s.updating) {
      throw new DOMException(
        `${context}: This SourceBuffer is still processing an 'appendBuffer' or 'remove' operation.`,
        'InvalidStateError',
      );
    }
  };
  /** And `mode` and `timestampOffset` besides: a source that has ended is
   *  open again (MSE 3.2, steps 3 and 4). */
  const settable = (s: Any, name: string): void => {
    unchanging(s, name);
    reopen(s.source);
    if (s.parsing) {
      throw new DOMException(
        `Failed to set the '${name}' property on 'SourceBuffer': The value may not be set while the SourceBuffer's append state is 'PARSING_MEDIA_SEGMENT'.`,
        'InvalidStateError',
      );
    }
  };
  /** A buffer's `mode` set (MSE 3.2, its setter's last steps): a `sequence`
   *  goes on from where the last group ended. */
  const become = (s: Any, mode: string): void => {
    if (mode === 'sequence') s.group = 'end';
    s.mode = mode;
  };
  /** MSE 3.2 and 3.5: "if the readyState attribute of the parent media source is in
   *  the 'ended' state": `open`, and `sourceopen` in a task. */
  const reopen = (source: Any): void => {
    const media = slotOf(source, 'source');
    if (media.state !== 'ended') return;
    media.state = 'open';
    measure(media, false);
    task(() => fire(source, new Event('sourceopen')));
  };

  /** Each buffer's `buffered` as it reads with the stream `ended` or not
   *  (MSE 3.2), and how far their frames go: where the last to show starts,
   *  and where the last ends. */
  const measure = (
    media: Any,
    ended: boolean,
  ): { last: number; end: number } => {
    let last = -Infinity;
    let end = 0;
    for (const b of slotOf(media.buffers, 'list').items) {
      const s = apply(wmGet, slots, [b]);
      const told = s.stream ? parse(host('mseMeasure', s.id, ended)) : null;
      // the same `buffered` object while it says the same
      if (told && stringify(told.ranges) !== stringify(s.ranges)) {
        setRanges(b, s, told.ranges);
      }
      if (told?.last !== undefined) last = Math.max(last, told.last);
      const until = told
        ? told.end
        : s.ranges.length
          ? s.ranges[s.ranges.length - 1][1]
          : undefined;
      if (until !== undefined) end = Math.max(end, until);
    }
    return { last, end };
  };
  /** MSE 3.5.8's last step: frames past the end of a stream make it that
   *  much longer. The element hears of it, once it has its metadata. */
  const longer = (media: Any, end: Any): void => {
    if (!(end > media.duration)) return;
    media.duration = end;
    if (media.metadata) media.element?.durationChanged(end);
  };
  /** The append or the removal under way stopped, by `abort()` or with its
   *  buffer taken out of its source: `abort`, and no `update` (MSE 3.5). */
  const stop = (buffer: Any, s: Any): void => {
    s.updating = false;
    s.aborted = s.run;
    task(() => {
      fire(buffer, new Event('abort'));
      fire(buffer, new Event('updateend'));
    });
  };
  /** A buffer with a selected track, in `activeSourceBuffers`, whose order is
   *  `sourceBuffers`' (MSE 3.3). */
  const activate = (media: Any, buffer: Any): void => {
    const { items } = slotOf(media.active, 'list');
    const order = slotOf(media.buffers, 'list').items;
    const at = order.indexOf(buffer);
    const before = items.findIndex((b: Any) => order.indexOf(b) > at);
    addTo(media.active, buffer, before < 0 ? items.length : before);
  };

  class SourceBuffer extends EventTarget {
    constructor(
      token: Any = undefined,
      source: Any = null,
      id = 0,
      stream = false,
      generates = false,
    ) {
      super();
      if (token !== TOKEN) throw illegalConstructor('SourceBuffer');
      apply(wmSet, slots, [
        this,
        {
          sourceBuffer: true,
          source,
          id,
          stream,
          updating: false,
          removed: false,
          /** Which append or removal is under way: one `abort()` stopped
           *  finds another, and fires `abort` for it. */
          run: 0,
          aborted: 0,
          initialized: false,
          /** MSE's active flag: in `activeSourceBuffers`. */
          activeFlag: false,
          init: null,
          /** MSE's generate timestamps flag, of a type whose frames have no
           *  times: `mode` is `sequence`, and stays so. */
          generates,
          mode: generates ? 'sequence' : 'segments',
          offset: 0,
          /** MSE's group start timestamp, where it was set since the last
           *  append, which takes it: a time, or `'end'` for the group end
           *  timestamp, which the host has. */
          group: undefined,
          /** Part of a media segment is appended (MSE's append state). */
          parsing: false,
          windowStart: 0,
          windowEnd: Infinity,
          ranges: [],
        },
      ]);
    }
    get updating(): boolean {
      return slotOf(this, 'sourceBuffer').updating;
    }
    /** MSE 3.2: none once removed; the same object while what it holds
     *  is. */
    get buffered(): Any {
      const s = slotOf(this, 'sourceBuffer');
      if (s.removed) {
        throw new DOMException(
          "Failed to read the 'buffered' property from 'SourceBuffer': This SourceBuffer has been removed from the parent media source.",
          'InvalidStateError',
        );
      }
      if (s.bufferedOf !== s.ranges) {
        s.bufferedOf = s.ranges;
        s.bufferedRanges = timeRanges(s.ranges);
      }
      return s.bufferedRanges;
    }
    get mode(): string {
      return slotOf(this, 'sourceBuffer').mode;
    }
    /** MSE 3.2, setting `mode`. */
    set mode(v: Any) {
      const s = slotOf(this, 'sourceBuffer');
      const mode = `${v}`;
      // an enumeration's attribute ignores what is none of its values
      if (mode !== 'segments' && mode !== 'sequence') return;
      unchanging(s, 'mode');
      if (s.generates && mode === 'segments') {
        throw typeError(
          "Failed to set the 'mode' property on 'SourceBuffer': The mode value provided (segments) is invalid for a byte stream format that uses generated timestamps.",
        );
      }
      settable(s, 'mode');
      become(s, mode);
    }
    get timestampOffset(): number {
      return slotOf(this, 'sourceBuffer').offset;
    }
    /** MSE 3.2, setting `timestampOffset`. */
    set timestampOffset(v: Any) {
      const s = slotOf(this, 'sourceBuffer');
      const offset = finite(v, 'timestampOffset');
      settable(s, 'timestampOffset');
      if (s.mode === 'sequence') s.group = offset;
      s.offset = offset;
    }
    get appendWindowStart(): number {
      return slotOf(this, 'sourceBuffer').windowStart;
    }
    /** MSE 3.2, setting `appendWindowStart`. */
    set appendWindowStart(v: Any) {
      const s = slotOf(this, 'sourceBuffer');
      const start = finite(v, 'appendWindowStart');
      unchanging(s, 'appendWindowStart');
      if (start < 0 || start >= s.windowEnd) {
        throw typeError(
          `Failed to set the 'appendWindowStart' property on 'SourceBuffer': The value provided (${start}) is outside the range [0, ${s.windowEnd}).`,
        );
      }
      s.windowStart = start;
    }
    get appendWindowEnd(): number {
      return slotOf(this, 'sourceBuffer').windowEnd;
    }
    /** MSE 3.2, setting `appendWindowEnd`. */
    set appendWindowEnd(v: Any) {
      const s = slotOf(this, 'sourceBuffer');
      const end = +v;
      unchanging(s, 'appendWindowEnd');
      if (end !== end) {
        throw typeError(
          "Failed to set the 'appendWindowEnd' property on 'SourceBuffer': The value provided is NaN.",
        );
      }
      if (end <= s.windowStart) {
        throw typeError(
          `Failed to set the 'appendWindowEnd' property on 'SourceBuffer': The value provided (${end}) is less than or equal to the minimum value (${s.windowStart}).`,
        );
      }
      s.windowEnd = end;
    }
    /** MSE 3.5, `appendBuffer`: the bytes on the host's side at once, and
     *  what they came to told a task later, as a parser's would be. */
    appendBuffer(data: Any): void {
      const s = slotOf(this, 'sourceBuffer');
      let bytes: Any = null;
      // a `BufferSource` with no [AllowShared]: a shared buffer is none,
      // and a detached one holds nothing
      if (isView(data)) {
        const tag = apply(classOf, data.buffer, []);
        if (tag === '[object ArrayBuffer]') {
          bytes =
            data.buffer.byteLength === 0 && data.byteLength === 0
              ? new Uint8(0)
              : new Uint8(data.buffer, data.byteOffset, data.byteLength);
        }
      } else if (apply(classOf, data, []) === '[object ArrayBuffer]') {
        bytes = data.byteLength === 0 ? new Uint8(0) : new Uint8(data);
      }
      if (!bytes) {
        throw typeError(
          sbFailed(
            'appendBuffer',
            "The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.",
          ),
        );
      }
      if (s.removed) {
        throw sbInvalid(
          'appendBuffer',
          'This SourceBuffer has been removed from the parent media source.',
        );
      }
      if (s.updating) {
        throw sbInvalid(
          'appendBuffer',
          "This SourceBuffer is still processing an 'appendBuffer' or 'remove' operation.",
        );
      }
      const media = slotOf(s.source, 'source');
      reopen(s.source);
      // a feed is told the buffer's attributes, which its frames are
      // processed by (MSE 3.5.8), and where the clock is
      const told = parse(
        host(
          'mseAppend',
          s.id,
          base64(bytes),
          s.stream
            ? stringify({
                offset: s.offset,
                mode: s.mode,
                windowStart: s.windowStart,
                windowEnd: s.windowEnd === Infinity ? null : s.windowEnd,
                time: media.element ? media.element.time() : 0,
                group: s.group,
              })
            : undefined,
        ),
      );
      // MSE 3.5.10's prepare append: too full even with what is behind the
      // clock evicted, and nothing of it is taken
      if (told.refused) {
        throw new QuotaExceededError(
          sbFailed(
            'appendBuffer',
            'The SourceBuffer is full, and cannot free space to append additional buffers.',
          ),
        );
      }
      s.group = undefined;
      s.parsing = told.parsing === true;
      s.updating = true;
      s.run += 1;
      const run = s.run;
      // one task for all of it: a page that reads and appends as a stream
      // arrives has a few hundred of these, each a turn of a busy thread
      task(() => {
        if (s.removed && s.aborted !== run) return;
        // whatever stopped it since, `updatestart` was owed from the start,
        // and an `abort()` as it is told stops it as well
        fire(this, new Event('updatestart'));
        if (s.removed) return;
        const aborted = s.aborted === run;
        if (!aborted) s.updating = false;
        setRanges(this, s, told.ranges);
        s.sizes = told.sizes;
        if (told.offset !== undefined) s.offset = told.offset;
        if (told.failed) {
          if (aborted) return;
          fire(this, new Event('error'));
          fire(this, new Event('updateend'));
          if (media.state === 'open') endStream(s.source, 'decode');
          return;
        }
        if (told.sealed) media.sealed = true;
        for (const data of told.initData ?? []) {
          media.element?.encrypted?.(data);
        }
        let moved = false;
        // MSE 3.5.7, the initialization segment received algorithm: the
        // first selects its tracks, so the buffer is active from then
        if ((told.init || told.width !== undefined) && !s.activeFlag) {
          s.activeFlag = true;
          activate(media, this);
        }
        if (told.init && !s.initialized) {
          s.initialized = true;
          s.init = told.init;
          // MSE 3.5.7, step 1: the stream's length is its first
          // initialization segment's, or no end where that says none
          if (media.duration !== media.duration) {
            media.duration =
              told.init.duration > 0 ? told.init.duration : Infinity;
          }
          longer(media, told.end);
          moved = initialized(media);
        }
        if (told.width !== undefined) {
          media.duration = told.duration;
          media.element?.metadata(told.duration, told.width, told.height);
        }
        longer(media, told.end);
        const done = (): void => {
          fire(this, new Event('update'));
          fire(this, new Event('updateend'));
        };
        // the element's `loadedmetadata` or `loadeddata`, queued as the
        // segment was processed, is told before it, and that it can play
        // after: a task of its own only then, for the reason above. The
        // buffer is updating no more by then (MSE 3.5.5), so a listener of
        // `loadedmetadata` may append again or end the stream
        let queued = false;
        const later = (): void => {
          if (queued || aborted) return;
          queued = true;
          task(() => {
            if (!s.removed) done();
          });
        };
        media.element?.buffered(later);
        if (moved) later();
        monitor(s.source);
        if (!queued && !aborted) done();
      });
    }
    /** MSE 3.5, `abort`: the append under way, whose bytes the host has
     *  already read, says `abort` and not `update`, and the parser starts
     *  again at the next segment. */
    abort(): void {
      const s = slotOf(this, 'sourceBuffer');
      if (s.removed || slotOf(s.source, 'source').state !== 'open') {
        throw sbInvalid(
          'abort',
          'This SourceBuffer has been removed from the parent media source.',
        );
      }
      if (s.updating && s.removing) {
        throw sbInvalid(
          'abort',
          "This SourceBuffer is still processing a 'remove' operation.",
        );
      }
      if (s.updating) stop(this, s);
      if (s.stream) host('mseAbort', s.id);
      // the reset parser state algorithm (MSE 3.5.2)
      s.parsing = false;
      if (s.mode === 'sequence') s.group = 'end';
      s.windowStart = 0;
      s.windowEnd = Infinity;
    }
    /** MSE 3.5: another type a feed takes, read from the next initialization
     *  segment on; nothing else is a type a clip's player takes. */
    changeType(type: Any): void {
      const s = slotOf(this, 'sourceBuffer');
      const named = `${type}`;
      if (!named) {
        throw typeError(sbFailed('changeType', 'The type provided is empty.'));
      }
      if (s.removed) {
        throw sbInvalid(
          'changeType',
          'This SourceBuffer has been removed from the parent media source.',
        );
      }
      if (s.updating) {
        throw sbInvalid(
          'changeType',
          "This SourceBuffer is still processing an 'appendBuffer' or 'remove' operation.",
        );
      }
      const taken = s.stream ? host('mseChangeType', s.id, named) : '';
      if (!taken) {
        throw new DOMException(
          sbFailed(
            'changeType',
            `The type provided ('${named}') is unsupported.`,
          ),
          'NotSupportedError',
        );
      }
      reopen(s.source);
      s.parsing = false;
      s.generates = taken === 'generates';
      become(s, s.generates ? 'sequence' : s.mode);
    }
    /** MSE 3.5, `remove`. */
    remove(start: Any, end: Any): void {
      const s = slotOf(this, 'sourceBuffer');
      const from = +start;
      const to = +end;
      if (s.removed) {
        throw sbInvalid(
          'remove',
          'This SourceBuffer has been removed from the parent media source.',
        );
      }
      if (s.updating) {
        throw sbInvalid(
          'remove',
          "This SourceBuffer is still processing an 'appendBuffer' or 'remove' operation.",
        );
      }
      const media = slotOf(s.source, 'source');
      if (!(from >= 0) || from > media.duration) {
        throw typeError(
          sbFailed(
            'remove',
            `The start provided (${from}) is outside the range (0, ${media.duration}).`,
          ),
        );
      }
      if (!(to > from)) {
        throw typeError(
          sbFailed(
            'remove',
            `The end value provided (${to}) must be greater than the start value provided (${from}).`,
          ),
        );
      }
      reopen(s.source);
      s.updating = true;
      s.removing = true;
      s.run += 1;
      const run = s.run;
      const told = parse(host('mseRemove', s.id, from, to));
      task(() => {
        s.removing = false;
        if (s.removed && s.aborted !== run) return;
        fire(this, new Event('updatestart'));
        if (s.removed) return;
        s.updating = false;
        setRanges(this, s, told.ranges);
        s.sizes = told.sizes;
        media.element?.buffered();
        monitor(s.source);
        fire(this, new Event('update'));
        fire(this, new Event('updateend'));
      });
    }
  }
  for (const name of ['updatestart', 'update', 'updateend', 'error', 'abort']) {
    handler(SourceBuffer.prototype, name);
  }

  /** MSE 3.5.7's last step: once every buffer has had an initialization
   *  segment, the element has its metadata, the stream's length and the
   *  picture's size. */
  const initialized = (media: Any): boolean => {
    if (media.metadata) return false;
    const buffers = slotOf(media.buffers, 'list').items.map((b: Any) =>
      apply(wmGet, slots, [b]),
    );
    if (!buffers.length || buffers.some((b: Any) => !b.initialized)) {
      return false;
    }
    media.metadata = true;
    const sized = buffers.find((b: Any) => b.init.width > 0)?.init;
    media.element?.metadata(
      media.duration,
      sized ? sized.width : 0,
      sized ? sized.height : 0,
    );
    return true;
  };
  /** Where each size of picture starts, of a source whose picture has been
   *  more than one. */
  const sizesOf = (source: Any): Any => {
    const s = slotsOf(source);
    if (s?.handle) return s.across?.sizes ?? null;
    for (const b of slotOf(s.buffers, 'list').items) {
      const { sizes } = apply(wmGet, slots, [b]);
      if (sizes) return sizes;
    }
    return null;
  };

  /** What all of a source's active buffers hold (MSE 2.4.5, `buffered`):
   *  the intersection of theirs, its last range to the highest end of any
   *  once the stream has ended. */
  const holds = (source: Any): [number, number][] => {
    const across = slotsOf(source)?.across;
    if (across) return across.ranges;
    const media = slotOf(source, 'source');
    const lists = slotOf(media.active, 'list').items.map(
      (b: Any) => apply(wmGet, slots, [b]).ranges as [number, number][],
    );
    if (!lists.length) return [];
    let out: [number, number][] = lists[0].map((r: Any) => [r[0], r[1]]);
    let highest = 0;
    for (const ranges of lists) {
      if (ranges.length)
        highest = Math.max(highest, ranges[ranges.length - 1][1]);
    }
    for (const ranges of lists.slice(1)) {
      const next: [number, number][] = [];
      let i = 0;
      let j = 0;
      while (i < out.length && j < ranges.length) {
        const start = Math.max(out[i][0], ranges[j][0]);
        const end = Math.min(out[i][1], ranges[j][1]);
        if (end > start) next.push([start, end]);
        if (out[i][1] < ranges[j][1]) i += 1;
        else j += 1;
      }
      out = next;
    }
    if (media.state === 'ended' && out.length) {
      out[out.length - 1][1] = Math.max(out[out.length - 1][1], highest);
    }
    return out;
  };

  /** The end of stream algorithm (MSE 3.15.7), which an append that failed
   *  runs too, whatever its source's other buffers are doing. */
  const endStream = (source: Any, error?: string): void => {
    const s = slotOf(source, 'source');
    s.state = 'ended';
    const { element } = s;
    task(() => fire(source, new Event('sourceended')));
    monitor(source);
    if (error !== undefined) {
      task(() => element.failed(error));
      return;
    }
    const buffers = slotOf(s.buffers, 'list').items;
    if (!buffers.length) {
      // the duration is where nothing ends, 0; the element, with no
      // tracks, fails, as Chrome's does, and hears of no new duration
      s.duration = 0;
      task(() => element.failed());
      return;
    }
    // the duration change algorithm, to the end of what is buffered
    for (const b of buffers) host('mseEnd', apply(wmGet, slots, [b]).id);
    const { end } = measure(s, true);
    if (end !== s.duration) {
      s.duration = end;
      element.durationChanged(end);
    }
    task(() => element.ended());
  };

  class ManagedSourceBuffer extends SourceBuffer {
    constructor(
      token: Any = undefined,
      source: Any = null,
      id = 0,
      on = false,
      generates = false,
    ) {
      if (token !== TOKEN) throw illegalConstructor('ManagedSourceBuffer');
      super(token, source, id, on, generates);
      slotOf(this, 'sourceBuffer').managed = true;
    }
  }
  handler(ManagedSourceBuffer.prototype, 'bufferedchange');

  class BufferedChangeEvent extends Event {
    constructor(type: Any, init: Any = {}) {
      if (arguments.length < 1) {
        throw typeError(
          "Failed to construct 'BufferedChangeEvent': 1 argument required, but only 0 present.",
        );
      }
      super(type, init);
      const member = (name: string): Any => {
        const value = init?.[name];
        if (value === undefined) return timeRanges([]);
        if (D.isTimeRanges(value)) return value;
        throw typeError(
          `Failed to construct 'BufferedChangeEvent': Failed to read the '${name}' property from 'BufferedChangeEventInit': Failed to convert value to 'TimeRanges'.`,
        );
      };
      const added = member('addedRanges');
      const removed = member('removedRanges');
      apply(wmSet, slots, [this, { change: true, added, removed }]);
    }
    get addedRanges(): Any {
      return slotOf(this, 'change').added;
    }
    get removedRanges(): Any {
      return slotOf(this, 'change').removed;
    }
  }

  class MediaSource extends EventTarget {
    constructor() {
      super();
      apply(wmSet, slots, [
        this,
        {
          source: true,
          state: 'closed',
          duration: NaN,
          element: null,
          /** Whether the element was told its metadata (`initialized`). */
          metadata: false,
          buffers: new SourceBufferList(TOKEN),
          active: new SourceBufferList(TOKEN),
          /** The live seekable range, `[start, end]`, or none. */
          live: null,
        },
      ]);
    }
    get sourceBuffers(): Any {
      return slotOf(this, 'source').buffers;
    }
    get activeSourceBuffers(): Any {
      return slotOf(this, 'source').active;
    }
    get readyState(): string {
      return slotOf(this, 'source').state;
    }
    get duration(): number {
      const s = slotOf(this, 'source');
      return s.state === 'closed' ? NaN : s.duration;
    }
    set duration(v: Any) {
      const s = slotOf(this, 'source');
      const duration = +v;
      const context = "Failed to set the 'duration' property on 'MediaSource'";
      if (duration !== duration) {
        throw typeError(`${context}: The duration is not a number.`);
      }
      if (duration < 0) {
        throw typeError(
          `${context}: The duration provided (${duration}) is less than the minimum bound (0).`,
        );
      }
      if (s.state !== 'open') throw notOpen(context);
      if (
        slotOf(s.buffers, 'list').items.some(
          (b: Any) => apply(wmGet, slots, [b]).updating === true,
        )
      ) {
        throw new DOMException(
          `${context}: The 'updating' attribute is true on one or more of this MediaSource's SourceBuffers.`,
          'InvalidStateError',
        );
      }
      // MSE 3.15.6, the duration change algorithm: never below where a
      // buffered frame starts, and no shorter than the frames last
      if (duration === s.duration) return;
      const { last, end } = measure(s, false);
      if (duration < last) {
        throw new DOMException(
          `${context}: Setting duration below highest presentation timestamp of any buffered coded frames is disallowed. Instead, first do asynchronous remove(newDuration, oldDuration) on all sourceBuffers, where newDuration < oldDuration.`,
          'InvalidStateError',
        );
      }
      const until = Math.max(duration, end);
      if (until === s.duration) return;
      s.duration = until;
      s.element.durationChanged(until);
    }
    /** MSE 3.3: a type the host keeps a clip of (`clips.ts`), and no other. */
    addSourceBuffer(type: Any): Any {
      const s = slotOf(this, 'source');
      if (arguments.length < 1) {
        throw typeError(
          failed('addSourceBuffer', '1 argument required, but only 0 present.'),
        );
      }
      const named = `${type}`;
      if (!named) {
        throw typeError(
          failed('addSourceBuffer', 'The type provided is empty'),
        );
      }
      // a type nothing takes before a closed source (MSE 3.3, steps 2
      // and 4)
      if (s.state === 'closed') {
        if (host('mseSupports', named) !== true) {
          throw new DOMException(
            failed(
              'addSourceBuffer',
              `The type provided ('${named}') is unsupported.`,
            ),
            'NotSupportedError',
          );
        }
        throw notOpen("Failed to execute 'addSourceBuffer' on 'MediaSource'");
      }
      const opened = parse(
        host('mseOpen', named, s.element.id, s.element.src, s.element.time()),
      );
      const id = Number(opened.id);
      if (!id) {
        throw new DOMException(
          failed(
            'addSourceBuffer',
            `The type provided ('${named}') is unsupported.`,
          ),
          'NotSupportedError',
        );
      }
      if (s.state !== 'open') {
        host('mseClose', id);
        throw notOpen("Failed to execute 'addSourceBuffer' on 'MediaSource'");
      }
      const Buffer = s.managed ? ManagedSourceBuffer : SourceBuffer;
      const buffer = new Buffer(
        TOKEN,
        this,
        id,
        opened.stream === true,
        opened.generates === true,
      );
      // in `activeSourceBuffers` only once an initialization segment has
      // selected a track of it (MSE 3.5.7)
      addTo(s.buffers, buffer);
      return buffer;
    }
    /** MSE 3.3. */
    removeSourceBuffer(sourceBuffer: Any): void {
      const s = slotOf(this, 'source');
      const held =
        sourceBuffer && typeof sourceBuffer === 'object'
          ? apply(wmGet, slots, [sourceBuffer])
          : null;
      if (!held?.sourceBuffer) {
        throw typeError(
          failed(
            'removeSourceBuffer',
            arguments.length < 1
              ? '1 argument required, but only 0 present.'
              : "parameter 1 is not of type 'SourceBuffer'.",
          ),
        );
      }
      if (
        held.source !== this ||
        !slotOf(s.buffers, 'list').items.includes(sourceBuffer)
      ) {
        throw new DOMException(
          failed(
            'removeSourceBuffer',
            'The SourceBuffer provided is not contained in this MediaSource.',
          ),
          'NotFoundError',
        );
      }
      held.removed = true;
      if (held.updating) stop(sourceBuffer, held);
      removeFrom(s.active, sourceBuffer);
      removeFrom(s.buffers, sourceBuffer);
      host('mseClose', held.id);
    }
    /** MSE 3.3, the end of stream algorithm: `ended`, and with something
     *  buffered the stream's length is as far as that goes, and the host
     *  hands the player what it kept. A stream with no tracks, or told of a
     *  failure, fails the element, a task after `sourceended`, as Chrome's
     *  does. */
    endOfStream(error: Any = undefined): void {
      const s = slotOf(this, 'source');
      if (error !== undefined && error !== 'network' && error !== 'decode') {
        throw typeError(
          failed(
            'endOfStream',
            `The provided value '${error}' is not a valid enum value of type EndOfStreamError.`,
          ),
        );
      }
      if (s.state !== 'open') {
        throw notOpen("Failed to execute 'endOfStream' on 'MediaSource'");
      }
      const buffers = slotOf(s.buffers, 'list').items;
      if (
        buffers.some((b: Any) => apply(wmGet, slots, [b]).updating === true)
      ) {
        throw new DOMException(
          failed(
            'endOfStream',
            "The 'updating' attribute is true on one or more of this MediaSource's SourceBuffers.",
          ),
          'InvalidStateError',
        );
      }
      endStream(this, error);
    }
    /** MSE 3.3: what an infinite stream's element can seek in, with what
     *  it has buffered (`seekable`). */
    setLiveSeekableRange(start: Any, end: Any): void {
      const s = slotOf(this, 'source');
      if (arguments.length < 2) {
        throw typeError(
          failed(
            'setLiveSeekableRange',
            `2 arguments required, but only ${arguments.length} present.`,
          ),
        );
      }
      const from = +start;
      const to = +end;
      if (!Number.isFinite(from) || !Number.isFinite(to)) {
        throw typeError(
          failed(
            'setLiveSeekableRange',
            'The provided double value is non-finite.',
          ),
        );
      }
      if (s.state !== 'open') {
        throw notOpen(
          "Failed to execute 'setLiveSeekableRange' on 'MediaSource'",
        );
      }
      if (from < 0 || from > to) {
        throw typeError(
          failed(
            'setLiveSeekableRange',
            `The start value provided (${from}) is outside the range [0, ${to}].`,
          ),
        );
      }
      s.live = [from, to];
      s.element?.buffered();
    }
    clearLiveSeekableRange(): void {
      const s = slotOf(this, 'source');
      if (s.state !== 'open') {
        throw notOpen(
          "Failed to execute 'clearLiveSeekableRange' on 'MediaSource'",
        );
      }
      s.live = null;
      s.element?.buffered();
    }
    static get canConstructInDedicatedWorker(): boolean {
      return true;
    }
    /** What a feed takes, where the player reads HLS (`feeds.ts`): never
     *  a clip's VP9, which plays only once the stream ends. */
    static isTypeSupported(type: Any): boolean {
      if (arguments.length < 1) {
        throw typeError(
          failed('isTypeSupported', '1 argument required, but only 0 present.'),
        );
      }
      return host('mseSupports', `${type}`) === true;
    }
  }
  for (const name of ['sourceopen', 'sourceended', 'sourceclose']) {
    handler(MediaSource.prototype, name);
  }

  /**
   * A `MediaSource`'s handle (MSE 4), which a worker's transfers to the page
   * whose element is to play it. Its source is the one it is
   * `of` in the realm that made it, and at the end of a port anywhere else.
   */
  class MediaSourceHandle {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw illegalConstructor('MediaSourceHandle');
      apply(wmSet, slots, [
        this,
        {
          handle: true,
          of: null,
          port: null,
          /** Transferred away, or set as an element's `srcObject` once, after
           *  either of which it is no transferable (MSE 4.1). */
          detached: false,
          used: false,
          /** What its source last said of itself, once an element is
           *  attached to it, and that element. */
          across: null,
          element: null,
        },
      ]);
    }
  }
  /** MSE 3's managed source: one that tells the page when to append more and
   *  when it has enough (`monitor`), and whose buffers tell each change of
   *  what they hold (`setRanges`). */
  class ManagedMediaSource extends MediaSource {
    constructor() {
      super();
      const s = slotOf(this, 'source');
      s.managed = true;
      s.streaming = false;
    }
    get streaming(): boolean {
      const s = slotOf(this, 'source');
      if (!s.managed) throw illegal();
      return s.streaming;
    }
  }
  for (const name of ['startstreaming', 'endstreaming']) {
    handler(ManagedMediaSource.prototype, name);
  }

  const interfaces = {
    MediaSource,
    ManagedMediaSource,
    ManagedSourceBuffer,
    BufferedChangeEvent,
    MediaSourceHandle,
    SourceBuffer,
    SourceBufferList,
  };
  idl(interfaces);
  /** Whether this realm has a handle at all (`worker`). */
  let handles = true;

  const attach = (source: Any, element: MseElement): boolean => {
    const s = slotOf(source, 'source');
    if (s.state !== 'closed') return false;
    s.state = 'open';
    s.element = element;
    task(() => fire(source, new Event('sourceopen')));
    if (s.managed) task(() => monitor(source));
    return true;
  };
  const detach = (source: Any): void => {
    const s = slotOf(source, 'source');
    s.state = 'closed';
    s.duration = NaN;
    s.element = null;
    monitor(source);
    s.metadata = false;
    for (const b of [...slotOf(s.buffers, 'list').items]) {
      const buffer = apply(wmGet, slots, [b]);
      buffer.removed = true;
      buffer.updating = false;
      host('mseClose', buffer.id);
    }
    slotOf(s.active, 'list').items.length = 0;
    slotOf(s.buffers, 'list').items.length = 0;
    listed(s.active);
    listed(s.buffers);
    task(() => fire(s.active, new Event('removesourcebuffer')));
    task(() => fire(s.buffers, new Event('removesourcebuffer')));
    task(() => fire(source, new Event('sourceclose')));
  };

  /** What shows the player of each element of another realm's what to play,
   *  by the number of what stands for that element here. */
  const shows = new Table();
  /**
   * A source whose element is another realm's, served down the port its
   * handle went with. An element here stands for that one: what the source
   * tells it is sent, each time with all the source says of itself, and what
   * the element's side says — its clock set, its player's news — is the
   * host's to make of the stream it has.
   */
  const serve = (source: Any, port: MsePort): void => {
    let element: Any = null;
    let at = 0;
    const post = (type: string, more: Any = {}): void => {
      const s = slotOf(source, 'source');
      port.post(type, {
        duration: s.duration,
        ranges: holds(source),
        live: s.live,
        sizes: sizesOf(source),
        ended: s.state === 'ended',
        managed: !!s.managed,
        ...more,
      });
    };
    port.listen(
      (type: Any, x: Any) => {
        if (type === 'attach') {
          if (element) return;
          const id = Number(host('mseStand', x.plays !== false));
          at = +x.time;
          const stand: MseElement = {
            id,
            src: '',
            time: () => at,
            durationChanged: () => post('duration'),
            failed: (error?: string) => post('failed', { error }),
            metadata: (_duration, width, height) =>
              post('metadata', { width, height, streams: streams(source) }),
            buffered: () => post('buffered'),
            ended: () => post('ended'),
            played: () => {},
          };
          if (!attach(source, stand)) {
            host('mseUnstand', id);
            post('refused');
            return;
          }
          element = stand;
          shows.set(id, (url: string | null, time: number) =>
            post('show', { url, at: time }),
          );
        } else if (!element) {
          return;
        } else if (type === 'detach') {
          const { id } = element;
          element = null;
          shows.delete(id);
          detach(source);
          host('mseUnstand', id);
          port.close();
        } else if (type === 'time') {
          at = +x.time;
          monitor(source);
        } else if (type === 'sought') {
          at = +x.time;
          const time = host('mseSeek', element.id, at);
          if (typeof time === 'number') post('seek', { time });
        } else if (type === 'said') {
          const said = parse(
            host('mseSaid', element.id, x.src, stringify([x.kind, x.value])) ??
              'null',
          );
          if (!said) return;
          if (said.kind === 'time') at = +said.value;
          post('played', { kind: said.kind, value: said.value });
        }
      },
      () => {},
    );
  };
  const streams = (source: Any): boolean => {
    // a worker's takes what plays as it is appended, and nothing else
    const s = slotsOf(source);
    if (s?.handle) return s.across?.streams !== false;
    return (
      slotOf(s.buffers, 'list').items.some(
        (b: Any) => apply(wmGet, slots, [b]).stream === true,
      ) && host('msePlays') !== false
    );
  };
  /** The elements here attached to another realm's source, by the host's
   *  number for them, and the handle each is attached by. */
  const attached = new Table();
  const attachAcross = (s: Any, element: MseElement): boolean => {
    if (s.detached || s.across || !s.port) return false;
    const across = {
      state: 'open',
      duration: NaN,
      ranges: [] as [number, number][],
      live: null as [number, number] | null,
      sizes: null as [number, number, number][] | null,
      /** Whether the worker's host has a player for it. */
      streams: true,
      /** A `ManagedMediaSource`, and the time it was last told. */
      managed: false,
      told: 0,
    };
    s.across = across;
    s.element = element;
    attached.set(element.id, s);
    host('mseRemote', element.id, true);
    s.talk = D.cross(s.port);
    s.talk.listen(
      (type: Any, x: Any) => {
        if (s.element !== element) return;
        across.duration = x.duration;
        across.ranges = x.ranges;
        across.live = x.live;
        across.sizes = x.sizes ?? null;
        across.managed = x.managed === true;
        across.state = x.ended ? 'ended' : 'open';
        if (type === 'duration') element.durationChanged(x.duration);
        else if (type === 'metadata') {
          across.streams = x.streams !== false;
          element.metadata(x.duration, x.width, x.height);
        } else if (type === 'buffered') element.buffered();
        else if (type === 'ended') element.ended();
        else if (type === 'failed') element.failed(x.error);
        else if (type === 'refused') element.failed();
        else if (type === 'played') element.played(x.kind, x.value);
        else if (type === 'show') host('mseShow', element.id, x.url, x.at);
        else if (type === 'seek') host('mseSought', element.id, x.time);
      },
      () => {},
    );
    s.talk.post('attach', {
      time: element.time(),
      plays: host('msePlays') !== false,
    });
    return true;
  };

  return {
    interfaces,
    isHandle: (value: Any): boolean => !!slotsOf(value)?.handle,
    use(handle: Any): void {
      slotOf(handle, 'handle').used = true;
    },
    movable(handle: Any): boolean {
      const s = slotOf(handle, 'handle');
      return !s.detached && !s.used;
    },
    handleOut(handle: Any) {
      const s = slotOf(handle, 'handle');
      if (s.port) {
        return {
          ports: [s.port],
          commit: () => {
            s.detached = true;
            s.port = null;
          },
          abort: () => {},
        };
      }
      const [near, far] = D.pair();
      const port: MsePort = D.cross(near);
      return {
        ports: [far],
        commit: () => {
          s.detached = true;
          if (s.of) serve(s.of, port);
        },
        abort: () => port.close(),
      };
    },
    handleIn(port: Any): Any {
      if (!handles) {
        throw new DOMException(
          'A MediaSourceHandle cannot be received here.',
          'DataCloneError',
        );
      }
      const handle = new MediaSourceHandle(TOKEN);
      slotOf(handle, 'handle').port = port;
      return handle;
    },
    worker(dedicated: boolean): Record<string, unknown> {
      handles = dedicated;
      if (!dedicated) return {};
      // `[SameObject]`, and a dedicated worker's alone (MSE 3)
      const get = function (this: Any): Any {
        const s = slotOf(this, 'source');
        if (!s.own) {
          s.own = new MediaSourceHandle(TOKEN);
          slotOf(s.own, 'handle').of = this;
        }
        return s.own;
      };
      Object.defineProperty(get, 'name', { value: 'get handle' });
      Object.defineProperty(MediaSource.prototype, 'handle', {
        get,
        set: undefined,
        enumerable: true,
        configurable: true,
      });
      return interfaces;
    },
    sought(source: Any, time: number): void {
      const s = slotsOf(source);
      if (s?.across) s.talk.post('sought', { time });
    },
    said(id: number, src: string, kind: string, value: string): boolean {
      const s = attached.get(id);
      if (!s) return false;
      s.talk.post('said', { src, kind, value });
      return true;
    },
    show(id: number, url: string | null, at: number): void {
      shows.get(id)?.(url, at);
    },
    isSource(value: Any): boolean {
      const s =
        value && typeof value === 'object'
          ? apply(wmGet, slots, [value])
          : null;
      return s?.source === true;
    },
    attach(source: Any, element: MseElement): boolean {
      const s = slotsOf(source);
      return s?.handle ? attachAcross(s, element) : attach(source, element);
    },
    detach(source: Any): void {
      const s = slotsOf(source);
      if (!s?.handle) {
        detach(source);
        return;
      }
      if (!s.element) return;
      const { id } = s.element;
      s.element = null;
      if (attached.get(id) === s) attached.delete(id);
      s.talk.post('detach', {});
      host('mseRemote', id, false);
    },
    buffered(source: Any): Any {
      return timeRanges(holds(source));
    },
    seekable(source: Any): Any {
      // MSE's extension of `seekable`: no duration, nothing; a
      // finite one, all of it; an infinite one, the live seekable range
      // with what is buffered, or what is buffered from 0
      const s = slotsOf(source)?.across ?? slotOf(source, 'source');
      const duration = s.state === 'closed' ? NaN : s.duration;
      if (duration !== duration) return timeRanges([]);
      if (duration !== Infinity) return timeRanges([[0, duration]]);
      const held = holds(source);
      if (s.live) {
        if (!held.length) return timeRanges([[s.live[0], s.live[1]]]);
        return timeRanges([
          [
            Math.min(s.live[0], held[0][0]),
            Math.max(s.live[1], held[held.length - 1][1]),
          ],
        ]);
      }
      return timeRanges(held.length ? [[0, held[held.length - 1][1]]] : []);
    },
    ahead(source: Any, time: number): number {
      const ahead = aheadOf(source, time);
      // asked at each quarter second of play, which is when a managed
      // source's clock takes it past what it has enough of
      const { across, talk } = slotsOf(source);
      if (!across) {
        monitor(source, ahead);
      } else if (across.managed && Math.abs(time - across.told) >= 1) {
        across.told = time;
        talk.post('time', { time });
      }
      return ahead;
    },
    locked(source: Any, time: number): number | null {
      // a worker's stream is asked of no keys: the element's are the page's,
      // and its frames the worker's
      if (slotsOf(source)?.handle) return null;
      const media = slotOf(source, 'source');
      if (!media.sealed || !media.element) return null;
      return host('mseLocked', media.element.id, time);
    },
    late(source: Any, time: number): number | null {
      const next = holds(source).find((r) => r[0] > time);
      return next && next[0] - time <= START_SLACK ? next[0] : null;
    },
    size(source: Any, time: number): Any {
      const sizes = sizesOf(source);
      if (!sizes?.length) return null;
      let i = sizes.length - 1;
      while (i > 0 && sizes[i][0] > time + 1e-7) i -= 1;
      const [, width, height] = sizes[i];
      return { width, height, until: sizes[i + 1]?.[0] ?? Infinity };
    },
    ended(source: Any): boolean {
      const s = slotsOf(source)?.across ?? slotOf(source, 'source');
      return s.state === 'ended';
    },
    streams,
  };
}
