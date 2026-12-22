// MediaStream Recording, as a page's scripts see it: `MediaRecorder` and
// `BlobEvent`. The recorder's state, its checks and its events are here, in
// the order the specification has them; what it records is the host's
// (`recorders.ts`: the `recorder` op, told back through `__recorder`), which
// codes a stream's tracks as VP8 or VP9 and Opus and writes WebM.
//
// **This function is source text**, as `installDom` is (`dom.ts`): the
// engine hands it to the context through `Function.prototype.toString()`,
// so it closes over nothing.

/** What `installDom` hands this. */
export interface MediaRecorderDeps {
  call(op: string, a?: unknown, b?: unknown, c?: unknown, d?: unknown): unknown;
  entry(name: string, fn: () => unknown): void;
  input(): unknown;
  DOMException: unknown;
  EventTarget: unknown;
  Event: unknown;
  ErrorEvent: unknown;
  Blob: unknown;
  setHandler(target: unknown, type: string, value: unknown): void;
  /** Dispatches an event the user agent fires. */
  fire(target: unknown, event: unknown): void;
  /** Runs `fn` in a task of its own, which no page can cancel. */
  later(fn: () => void): void;
  bytesOfBase64(text: string): Uint8Array;
  now(): number;
  isStream(value: unknown): boolean;
  /** A stream's tracks, as the page cannot change what reads them: each
   *  one's kind, whether it is live, and its host source. */
  tracksOf(stream: unknown): {
    track: unknown;
    kind: 'audio' | 'video';
    live: boolean;
    source: number;
  }[];
  /** `fn` whenever a stream's tracks change, until the function it answers
   *  is called. */
  watch(stream: unknown, fn: () => void): () => void;
  /** Whether the document the realm runs is fully active: one whose frame
   *  went records nothing, and tells nothing. */
  alive(): boolean;
}

export function installMediaRecorder(deps: MediaRecorderDeps): {
  MediaRecorder: unknown;
  BlobEvent: unknown;
} {
  'use strict';
  type Any = any;
  const D: Any = deps;
  const call: Any = D.call;
  const DOMException: Any = D.DOMException;
  const EventTarget: Any = D.EventTarget;
  const Event: Any = D.Event;
  const ErrorEvent: Any = D.ErrorEvent;
  const Blob: Any = D.Blob;
  const later: Any = D.later;
  const fire: Any = D.fire;

  const WM: Any = WeakMap;
  const wmGet: Any = WM.prototype.get;
  const wmSet: Any = WM.prototype.set;
  const apply: Any = Reflect.apply;
  const stringify: Any = JSON.stringify;
  const typeError = (message: string): Any => new TypeError(message);
  const domError = (message: string, name: string): Any =>
    new DOMException(message, name);

  const slots = new WM();
  const slotOf = (self: Any, brand: string): Any => {
    const s =
      self && typeof self === 'object' ? apply(wmGet, slots, [self]) : null;
    if (!s || s.brand !== brand) throw typeError('Illegal invocation');
    return s;
  };

  // --- what is recorded ---------------------------------------------------

  /** The codecs that are named somewhere and that this does not record:
   *  a type naming one is turned down as it is made. Any codec neither
   *  this nor `RECORDED` names is one too new to know, which is turned down
   *  once recording starts (MediaStream Recording, 2.3, "start()"). */
  const KNOWN = [
    'vp8',
    'vp9',
    'av1',
    'av01',
    'avc1',
    'avc3',
    'h264',
    'hvc1',
    'hev1',
    'opus',
    'vorbis',
    'pcm',
    'mp4a',
    'aac',
    'flac',
  ];
  const VIDEO_CODECS = ['vp8', 'vp9'];
  const CONTAINERS = ['webm', 'x-matroska', 'matroska'];

  interface Parsed {
    kind: 'audio' | 'video';
    container: string;
    /** The codecs as named, their profiles left out, lower case. */
    codecs: string[];
  }

  /** A MIME type's container and codecs, or null where it is no type of a
   *  container this records. */
  const parse = (type: string): Parsed | null => {
    const [essence, ...params] = type.split(';');
    const m = /^\s*(audio|video)\/([a-z0-9.+-]+)\s*$/i.exec(essence);
    if (!m) return null;
    const container = m[2].toLowerCase();
    if (!CONTAINERS.includes(container)) return null;
    let codecs: string[] = [];
    for (const param of params) {
      const p = /^\s*codecs\s*=\s*(?:"([^"]*)"|'([^']*)'|(.*))\s*$/i.exec(
        param,
      );
      if (!p) continue;
      const list = p[1] ?? p[2] ?? p[3] ?? '';
      codecs = list
        .split(',')
        .map((c: string) => c.trim().toLowerCase().split('.')[0])
        .filter(Boolean);
    }
    return {
      kind: m[1].toLowerCase() as 'audio' | 'video',
      container,
      codecs,
    };
  };

  /** Whether a codec is one this records in a container of a kind. */
  const recorded = (kind: 'audio' | 'video', codec: string): boolean =>
    codec === 'opus' || (kind === 'video' && VIDEO_CODECS.includes(codec));

  /** Whether a type is one a recorder can be made with: of a container
   *  this records, and naming no codec this knows of and does not record.
   *  A codec too new to know is no reason to turn it down yet. */
  const makeable = (type: string): boolean => {
    const p = parse(type);
    if (!p) return false;
    return p.codecs.every((c) => !KNOWN.includes(c) || recorded(p.kind, c));
  };

  /** `isTypeSupported()`: makeable, and naming no codec too new to know. */
  const supported = (type: string): boolean => {
    if (type === '') return true;
    const p = parse(type);
    if (!p) return false;
    return p.codecs.every((c) => recorded(p.kind, c));
  };

  /** What a recording of `tracks` is with `type`: the codecs it codes in,
   *  the type the page is told, or why it cannot. */
  const plan = (
    type: string,
    kinds: { audio: boolean; video: boolean },
  ):
    | { video: string | null; audio: string | null; type: string }
    | 'mismatch'
    | 'NotSupportedError' => {
    const p = type ? parse(type) : null;
    const kind = p?.kind ?? (kinds.video ? 'video' : 'audio');
    const codecs = p?.codecs ?? [];
    // a codec too new to know is found out as recording starts, whatever
    // the tracks; an audio type and a video track at once
    if (!codecs.every((c) => recorded(kind, c) || KNOWN.includes(c))) {
      return 'NotSupportedError';
    }
    if (kind === 'audio' && kinds.video) return 'mismatch';
    if (!codecs.every((c) => recorded(kind, c))) return 'NotSupportedError';
    const video = kinds.video
      ? (codecs.find((c) => VIDEO_CODECS.includes(c)) ?? 'vp8')
      : null;
    const audio = kinds.audio ? 'opus' : null;
    if (type && codecs.length) return { video, audio, type };
    const named = [video, audio].filter(Boolean).join(',');
    const container = p?.container ?? 'webm';
    return { video, audio, type: `${kind}/${container};codecs=${named}` };
  };

  // --- the recorder -------------------------------------------------------

  const DEFAULT_AUDIO = 128000;
  const DEFAULT_VIDEO = 2500000;
  /** The least Opus codes at. */
  const LEAST_AUDIO = 500;

  let serial = 0;
  const recorders = new Map<number, Any>();

  class MediaRecorder extends EventTarget {
    constructor(stream: Any, options: Any = undefined) {
      if (arguments.length < 1) {
        throw typeError(
          "Failed to construct 'MediaRecorder': 1 argument required, but only 0 present.",
        );
      }
      if (!D.isStream(stream)) {
        throw typeError(
          "Failed to construct 'MediaRecorder': parameter 1 is not of type 'MediaStream'.",
        );
      }
      if (options !== undefined && options !== null) {
        if (typeof options !== 'object' && typeof options !== 'function') {
          throw typeError(
            "Failed to construct 'MediaRecorder': The provided value is not of type 'MediaRecorderOptions'.",
          );
        }
      }
      const o: Any = options ?? {};
      const bits = (v: Any): number | undefined =>
        v === undefined ? undefined : Number(v) >>> 0;
      const mimeType = o.mimeType === undefined ? '' : String(o.mimeType);
      const audioAsked = bits(o.audioBitsPerSecond);
      const videoAsked = bits(o.videoBitsPerSecond);
      const total = bits(o.bitsPerSecond);
      const mode =
        o.audioBitrateMode === undefined
          ? 'variable'
          : String(o.audioBitrateMode);
      if (mode !== 'constant' && mode !== 'variable') {
        throw typeError(
          `Failed to construct 'MediaRecorder': Failed to read the 'audioBitrateMode' property from 'MediaRecorderOptions': The provided value '${mode}' is not a valid enum value of type BitrateMode.`,
        );
      }
      super();
      // a key frame every so long and every so many frames cannot both be
      // asked for (2.3, step 13)
      if (
        o.videoKeyFrameIntervalDuration !== undefined &&
        o.videoKeyFrameIntervalCount !== undefined
      ) {
        throw domError(
          "Failed to construct 'MediaRecorder': Both videoKeyFrameIntervalDuration and videoKeyFrameIntervalCount can't be specified.",
          'NotSupportedError',
        );
      }
      if (mimeType !== '' && !makeable(mimeType)) {
        throw domError(
          `Failed to construct 'MediaRecorder': Unsupported mimeType: ${mimeType}`,
          'NotSupportedError',
        );
      }
      // the bits a second each kind is coded at (2.3, steps 7 to 12): what
      // `bitsPerSecond` asks for is shared out over every other ask
      let audio = audioAsked ?? DEFAULT_AUDIO;
      let video = videoAsked ?? DEFAULT_VIDEO;
      if (total !== undefined) {
        audio = Math.max(LEAST_AUDIO, Math.min(DEFAULT_AUDIO, total / 10));
        video = Math.max(1, total - audio);
      }
      const id = ++serial;
      apply(wmSet, slots, [
        this,
        {
          brand: 'MediaRecorder',
          id,
          stream,
          mimeType,
          constrained: mimeType,
          state: 'inactive',
          audio: Math.round(audio),
          video: Math.round(video),
          total: total ?? null,
          mode,
          tracks: null as Any,
          unwatch: null as Any,
          /** Whether the host is recording for this, and the parts and the
           *  end it tells come in order. */
          live: false,
        },
      ]);
    }

    static isTypeSupported(type: Any): boolean {
      if (arguments.length < 1) {
        throw typeError(
          "Failed to execute 'isTypeSupported' on 'MediaRecorder': 1 argument required, but only 0 present.",
        );
      }
      return supported(String(type));
    }

    get stream(): Any {
      return slotOf(this, 'MediaRecorder').stream;
    }
    get mimeType(): string {
      return slotOf(this, 'MediaRecorder').mimeType;
    }
    get state(): string {
      return slotOf(this, 'MediaRecorder').state;
    }
    get videoBitsPerSecond(): number {
      return slotOf(this, 'MediaRecorder').video;
    }
    get audioBitsPerSecond(): number {
      return slotOf(this, 'MediaRecorder').audio;
    }
    get audioBitrateMode(): string {
      return slotOf(this, 'MediaRecorder').mode;
    }

    start(timeslice: Any = undefined): void {
      const s = slotOf(this, 'MediaRecorder');
      if (s.state !== 'inactive') {
        throw domError(
          "Failed to execute 'start' on 'MediaRecorder': The MediaRecorder's state is '" +
            s.state +
            "'.",
          'InvalidStateError',
        );
      }
      if (!D.alive()) {
        throw domError(
          "Failed to execute 'start' on 'MediaRecorder': The MediaRecorder's execution context is going away.",
          'NotSupportedError',
        );
      }
      const tracks = D.tracksOf(s.stream);
      const live = tracks.filter((t: Any) => t.live);
      if (!live.length) {
        throw domError(
          "Failed to execute 'start' on 'MediaRecorder': The MediaRecorder cannot start because there are no audio or video tracks available.",
          'NotSupportedError',
        );
      }
      const kinds = {
        audio: live.some((t: Any) => t.kind === 'audio'),
        video: live.some((t: Any) => t.kind === 'video'),
      };
      const made = plan(s.constrained, kinds);
      // an audio type cannot record a video track: that the recorder knows
      // at once (2.3, "start()", step 9)
      if (made === 'mismatch') {
        throw domError(
          "Failed to execute 'start' on 'MediaRecorder': The MediaRecorder cannot record the stream with its mimeType.",
          'NotSupportedError',
        );
      }
      // the bits a second `bitsPerSecond` asked for are all of one kind's
      // where the stream holds only that kind (2.3, "start()", step 10)
      if (s.total !== null) {
        if (!kinds.video) {
          s.audio = s.total;
          s.video = 0;
        } else if (!kinds.audio) {
          s.video = s.total;
          s.audio = 0;
        }
      }
      const slice =
        timeslice === undefined ? null : Math.max(0, Number(timeslice) >>> 0);
      s.state = 'recording';
      s.tracks = tracks.map((t: Any) => t.track);
      const self = this;
      if (typeof made === 'string') {
        // a codec too new to know is turned down now, and the recorder
        // stops as it would on any failure (2.3, "start()", and 2.4)
        later(() => failed(self, s, made));
        return;
      }
      s.live = true;
      call(
        'recorder',
        'start',
        s.id,
        stringify({
          tracks: live.map((t: Any) => ({ source: t.source, kind: t.kind })),
          video: made.video,
          audio: made.audio,
          timeslice: slice,
        }),
      );
      recorders.set(s.id, { recorder: this, slot: s });
      // a track added or taken away fails the recording, and its last
      // ending stops it (2.4)
      s.unwatch = D.watch(s.stream, () => trackChange(self, s));
      later(() => {
        s.mimeType = made.type;
        s.started = true;
        call('recorder', 'started', s.id);
        fire(self, new Event('start'));
      });
    }

    stop(): void {
      const s = slotOf(this, 'MediaRecorder');
      if (s.state === 'inactive') return;
      s.state = 'inactive';
      endRecording(s);
    }

    pause(): void {
      const s = slotOf(this, 'MediaRecorder');
      if (s.state === 'inactive') {
        throw domError(
          "Failed to execute 'pause' on 'MediaRecorder': The MediaRecorder's state is 'inactive'.",
          'InvalidStateError',
        );
      }
      if (s.state === 'paused') return;
      s.state = 'paused';
      if (s.live) call('recorder', 'pause', s.id);
      const self = this;
      later(() => fire(self, new Event('pause')));
    }

    resume(): void {
      const s = slotOf(this, 'MediaRecorder');
      if (s.state === 'inactive') {
        throw domError(
          "Failed to execute 'resume' on 'MediaRecorder': The MediaRecorder's state is 'inactive'.",
          'InvalidStateError',
        );
      }
      if (s.state === 'recording') return;
      s.state = 'recording';
      if (s.live) call('recorder', 'resume', s.id);
      const self = this;
      later(() => fire(self, new Event('resume')));
    }

    requestData(): void {
      const s = slotOf(this, 'MediaRecorder');
      if (s.state === 'inactive') {
        throw domError(
          "Failed to execute 'requestData' on 'MediaRecorder': The MediaRecorder's state is 'inactive'.",
          'InvalidStateError',
        );
      }
      if (s.live) call('recorder', 'request', s.id);
    }
  }

  for (const name of [
    'start',
    'stop',
    'dataavailable',
    'pause',
    'resume',
    'error',
  ]) {
    const get = function (this: Any) {
      slotOf(this, 'MediaRecorder');
      return this._handlers?.[name] ?? null;
    };
    const set = function (this: Any, fn: Any) {
      slotOf(this, 'MediaRecorder');
      D.setHandler(
        this,
        name,
        typeof fn === 'function' || (typeof fn === 'object' && fn) ? fn : null,
      );
    };
    Object.defineProperty(get, 'name', { value: `get on${name}` });
    Object.defineProperty(set, 'name', { value: `set on${name}` });
    Object.defineProperty(MediaRecorder.prototype, 'on' + name, {
      get,
      set,
      enumerable: true,
      configurable: true,
    });
  }

  /** Stops the host, which hands over its last part and then says it is
   *  done: the recorder's `dataavailable` and `stop` (2.3, "stop()"). */
  const endRecording = (s: Any): void => {
    s.unwatch?.();
    s.unwatch = null;
    if (s.live) {
      s.live = false;
      s.ending = true;
      call('recorder', 'stop', s.id);
    }
  };

  /** A recording that could not go on: an error with `name`, and what was
   *  recorded, and the recorder stopped (2.4). */
  const failed = (recorder: Any, s: Any, name: string): void => {
    s.state = 'inactive';
    s.unwatch?.();
    s.unwatch = null;
    if (s.live) {
      s.live = false;
      call('recorder', 'drop', s.id);
      recorders.delete(s.id);
    }
    fire(
      recorder,
      new ErrorEvent('error', {
        error: domError('The recording failed.', name),
      }),
    );
    fire(
      recorder,
      new BlobEvent('dataavailable', {
        data: new Blob([], { type: s.mimeType }),
      }),
    );
    fire(recorder, new Event('stop'));
  };

  /** The stream's tracks changed under a recording: a track added or taken
   *  away fails it, and the last one ending stops it (2.4). */
  const trackChange = (recorder: Any, s: Any): void => {
    if (s.state === 'inactive' || !s.live) return;
    const now = D.tracksOf(s.stream);
    const same =
      now.length === s.tracks.length &&
      now.every((t: Any, i: number) => t.track === s.tracks[i]);
    if (!same) {
      // a recorder stopped before the task runs was stopped, and nothing
      // failed (MediaRecorder-stop's "stopped synchronously after a track is
      // removed")
      later(() => {
        if (s.state !== 'inactive') {
          failed(recorder, s, 'InvalidModificationError');
        }
      });
      return;
    }
    if (!now.some((t: Any) => t.live)) endRecording(s);
  };

  D.entry('__recorder', () => {
    const [id, kind, said] = D.input() as [number, string, string];
    const at = recorders.get(id);
    if (!at) return null;
    const { recorder, slot: s } = at;
    // a document whose frame went hears nothing more of its recorders
    if (!D.alive()) {
      if (kind !== 'data') recorders.delete(id);
      return null;
    }
    if (kind === 'data') {
      const bar = said.indexOf('|');
      const timecode = Number(said.slice(0, bar));
      const data = new Blob([D.bytesOfBase64(said.slice(bar + 1))], {
        type: s.mimeType,
      });
      later(() =>
        fire(recorder, new BlobEvent('dataavailable', { data, timecode })),
      );
    } else if (kind === 'done') {
      recorders.delete(id);
      later(() => {
        // a recording that ended because its tracks did is inactive only
        // now, as its `stop` is told
        s.state = 'inactive';
        s.ending = false;
        fire(recorder, new Event('stop'));
      });
    } else if (kind === 'error') {
      recorders.delete(id);
      later(() => failed(recorder, s, said || 'UnknownError'));
    }
    return null;
  });

  // --- BlobEvent ----------------------------------------------------------

  class BlobEvent extends Event {
    constructor(type: Any, init: Any) {
      if (arguments.length < 2) {
        throw typeError(
          `Failed to construct 'BlobEvent': 2 arguments required, but only ${arguments.length} present.`,
        );
      }
      if (init === null || init === undefined || typeof init !== 'object') {
        throw typeError(
          "Failed to construct 'BlobEvent': The provided value is not of type 'BlobEventInit'.",
        );
      }
      const data = init.data;
      if (!(data instanceof Blob)) {
        throw typeError(
          "Failed to construct 'BlobEvent': Failed to read the 'data' property from 'BlobEventInit': Required member is undefined.",
        );
      }
      const timecode =
        init.timecode === undefined ? NaN : Number(init.timecode);
      super(type, init);
      apply(wmSet, slots, [this, { brand: 'BlobEvent', data, timecode }]);
    }
    get data(): Any {
      return slotOf(this, 'BlobEvent').data;
    }
    get timecode(): number {
      return slotOf(this, 'BlobEvent').timecode;
    }
  }

  for (const [proto, tag] of [
    [MediaRecorder.prototype, 'MediaRecorder'],
    [BlobEvent.prototype, 'BlobEvent'],
  ] as const) {
    Object.defineProperty(proto, Symbol.toStringTag, {
      value: tag,
      configurable: true,
    });
  }

  // an interface's attributes and operations are enumerable (Web IDL 3.7.6,
  // 3.7.7), which a class's members are not
  for (const proto of [
    MediaRecorder.prototype,
    BlobEvent.prototype,
    MediaRecorder,
  ]) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor' || name === 'prototype' || name === 'length')
        continue;
      if (name === 'name') continue;
      const d = Object.getOwnPropertyDescriptor(proto, name)!;
      if (d.enumerable) continue;
      d.enumerable = true;
      Object.defineProperty(proto, name, d);
    }
  }

  return { MediaRecorder, BlobEvent };
}
