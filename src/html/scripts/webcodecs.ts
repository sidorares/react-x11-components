// WebCodecs' data, as a page's scripts and its dedicated workers see it:
// `VideoFrame`, `AudioData`, `EncodedVideoChunk`, `EncodedAudioChunk` and
// `VideoColorSpace`. None of it codes anything: a frame is planes of bytes in
// a pixel format, an `AudioData` samples in a sample format, a chunk bytes,
// and what each does — validate what it is made of, say how it is laid out,
// copy itself out converted, clone, close, cross to a worker — is arithmetic
// over those bytes, done here in the page's realm.
//
// **This function is source text**, as `installDom` is (`dom.ts`): the
// engine hands it to the context through `Function.prototype.toString()`, so
// it closes over nothing, and `installDom` calls it with what it reaches an
// image's pixels by.
//
// **A frame's bytes are its media resource's, which its clones share**
// (WebCodecs 9.4): a clone, a frame made of a frame and a frame posted within
// the realm are new frames over the same resource, and closing one closes it
// alone. A frame posted to a worker crosses as its bytes (`partsOf`, `make`).
// What a frame is made of is copied into a resource laid out tight at its
// coded size, whatever layout it came in, so every later step reads one
// layout.
//
// **A frame made of an image reads its pixels** (WebCodecs 9.4.2, "check the
// usability of the image argument"): `imagePixels` asks the host's
// origin-clean answer, as `drawImage` does, and an image of another origin
// that is not CORS-clean is a `SecurityError` there, before any pixel is
// read.

/** What `installDom` hands this. */
export interface WebCodecsDeps {
  DOMException: unknown;
  DOMRectReadOnly: unknown;
  /**
   * The pixels of a `CanvasImageSource` a frame is made of, RGBA at the
   * image's size, and whether it is opaque: throws an `InvalidStateError`
   * for one that is not usable and a `SecurityError` for one that is not
   * origin-clean, and answers null for what is no image source. A video
   * answers the time of its frame too, in microseconds.
   */
  imagePixels(source: unknown): {
    data: Uint8ClampedArray;
    width: number;
    height: number;
    opaque: boolean;
    timestamp?: number;
  } | null;
  /** RGBA bytes moved from one canvas colour space to another, in place. */
  convertPixels(data: Uint8ClampedArray, from: string, to: string): void;
}

/** What `installDom` reaches frames, audio data and chunks through. */
export interface WebCodecsInternals {
  interfaces: Record<string, unknown>;
  /** Whether a value is a `VideoFrame` of this realm's. */
  isFrame(value: unknown): boolean;
  /** Whether a value is a `VideoFrame` or an `AudioData`, which a message
   *  transfers (WebCodecs 9.4.7, 9.2.6). */
  transferable(value: unknown): boolean;
  /** Whether a frame or an audio data is closed. */
  closed(value: unknown): boolean;
  /** Closes a frame or an audio data, as transferring it does. */
  close(value: unknown): void;
  /** Whether a value is a frame, an audio data or a chunk, which a message
   *  serializes (`[Serializable]`). */
  serializable(value: unknown): boolean;
  /** A dictionary's `transfer`, checked, and its buffers detached. */
  transferList(list: unknown, where: string): ArrayBuffer[];
  detachAll(list: ArrayBuffer[]): void;
  /** A clone within this realm, over the same bytes: a `DataCloneError`
   *  for one closed. */
  clone(value: unknown): unknown;
  /** What a value is as plain data and bytes, for a message to another
   *  thread: a `DataCloneError` for one closed. */
  partsOf(value: unknown): Record<string, unknown>;
  /** A value made again of what `partsOf` answered. */
  make(parts: Record<string, unknown>): unknown;
  /** A frame's pixels as `drawImage` draws them, RGBA at its display size:
   *  an `InvalidStateError` for one closed. */
  framePixels(frame: unknown): {
    data: Uint8ClampedArray;
    width: number;
    height: number;
  };
}

export function installWebCodecs(deps: WebCodecsDeps): WebCodecsInternals {
  'use strict';
  type Any = any;
  const D: Any = deps;
  const DOMException: Any = D.DOMException;
  const DOMRectReadOnly: Any = D.DOMRectReadOnly;
  const imagePixels: Any = D.imagePixels;
  const convertPixels: Any = D.convertPixels;
  const INTERNAL = Symbol('internal');
  const toTag = (v: Any): string =>
    Object.prototype.toString.call(v).slice(8, -1);

  const slots = new WeakMap<object, Any>();
  const slotOf = (self: Any, what: string): Any => {
    const s =
      self !== null && typeof self === 'object' ? slots.get(self) : undefined;
    if (!s || s.what !== what) throw new TypeError('Illegal invocation');
    return s;
  };
  const isObject = (v: Any): boolean =>
    v !== null && (typeof v === 'object' || typeof v === 'function');

  // --- Web IDL's conversions ------------------------------------------------

  const fail = (where: string, why: string): Any =>
    new TypeError(`${where}: ${why}`);
  /** A dictionary: undefined and null are an empty one, any other object
   *  itself, and anything else a `TypeError`. */
  const dictionary = (v: Any, where: string, type: string): Any => {
    if (v === undefined || v === null) return {};
    if (!isObject(v)) {
      throw fail(where, `The provided value is not of type '${type}'.`);
    }
    return v;
  };
  const required = (where: string, member: string, type: string): Any =>
    fail(
      where,
      `Failed to read the '${member}' property from '${type}': Required member is undefined.`,
    );
  /** `[EnforceRange] unsigned long`, or `unsigned long long` with its
   *  range: a number that is not finite, or out of range, throws. */
  const enforced = (
    v: Any,
    where: string,
    member: string,
    max = 4294967295,
  ): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) {
      throw fail(
        where,
        `Failed to read the '${member}' property: Value is not a finite number.`,
      );
    }
    const t = Math.trunc(n);
    if (t < 0 || t > max) {
      throw fail(
        where,
        `Failed to read the '${member}' property: Value is outside the range.`,
      );
    }
    return t === 0 ? 0 : t;
  };
  /** `long long` (Web IDL 3.2.4.11): wraps rather than throws. */
  const longLong = (v: Any): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    let t = Math.trunc(n);
    const TWO64 = 18446744073709551616;
    const TWO63 = 9223372036854775808;
    if (t >= TWO63 || t < -TWO63) {
      t = ((t % TWO64) + TWO64) % TWO64;
      if (t >= TWO63) t -= TWO64;
    }
    return t === 0 ? 0 : t;
  };
  /** `double`: finite, or a `TypeError`. */
  const finite = (v: Any, where: string, member: string): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) {
      throw fail(
        where,
        `Failed to read the '${member}' property: The provided double value is non-finite.`,
      );
    }
    return n;
  };
  const enumValue = (
    v: Any,
    allowed: readonly string[],
    where: string,
    member: string,
    type: string,
  ): string => {
    const s = String(v);
    if (!allowed.includes(s)) {
      throw fail(
        where,
        `Failed to read the '${member}' property: The provided value '${s}' is not a valid enum value of type ${type}.`,
      );
    }
    return s;
  };

  /** The bytes of an `AllowSharedBufferSource`, as a view over what it is
   *  (nothing for one detached), or null for what is none. */
  const bytesOf = (v: Any): Uint8Array | null => {
    const tag = toTag(v);
    if (tag === 'ArrayBuffer' || tag === 'SharedArrayBuffer') {
      try {
        return new Uint8Array(v);
      } catch {
        return new Uint8Array(0);
      }
    }
    if (ArrayBuffer.isView(v)) {
      const view = v as ArrayBufferView;
      try {
        return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
      } catch {
        return new Uint8Array(0);
      }
    }
    return null;
  };
  const isBufferSource = (v: Any): boolean => {
    const tag = toTag(v);
    return (
      tag === 'ArrayBuffer' ||
      tag === 'SharedArrayBuffer' ||
      ArrayBuffer.isView(v)
    );
  };

  /**
   * A dictionary's `transfer`, as WebCodecs reads it (9.4.2, 9.2.2, 8.1.2):
   * a list of `ArrayBuffer`s, none twice and none detached, or a
   * `DataCloneError`. The buffers are detached by `detachAll` once the
   * value is made of them, and only then, so a constructor that throws
   * leaves them as they were.
   */
  const transferList = (v: Any, where: string): ArrayBuffer[] => {
    if (v === undefined) return [];
    if (!isObject(v) || typeof v[Symbol.iterator] !== 'function') {
      throw fail(
        where,
        "Failed to read the 'transfer' property: The provided value cannot be converted to a sequence.",
      );
    }
    const out: ArrayBuffer[] = [];
    for (const item of v) {
      if (toTag(item) !== 'ArrayBuffer') {
        throw fail(
          where,
          "Failed to read the 'transfer' property: Failed to convert value to 'ArrayBuffer'.",
        );
      }
      out.push(item);
    }
    const seen = new Set<ArrayBuffer>();
    for (const buffer of out) {
      if (seen.has(buffer)) {
        throw new DOMException(
          `${where}: Duplicate ArrayBuffers in transfer.`,
          'DataCloneError',
        );
      }
      seen.add(buffer);
      if ((buffer as Any).detached === true) {
        throw new DOMException(
          `${where}: Cannot transfer a detached ArrayBuffer.`,
          'DataCloneError',
        );
      }
    }
    return out;
  };
  /** The runtime's own detach, taken before a page could replace it: a
   *  runtime without it (Node 20) keeps the buffers. */
  const bufferTransfer: Any = (ArrayBuffer.prototype as Any).transfer;
  const detachAll = (list: ArrayBuffer[]): void => {
    if (typeof bufferTransfer !== 'function') return;
    for (const buffer of list) {
      try {
        bufferTransfer.call(buffer);
      } catch {}
    }
  };

  /** An interface's members as Web IDL has them: enumerable, and its name
   *  its `toStringTag`. */
  /** How many arguments an interface's operations and constructor require,
   *  where their methods here say fewer. */
  const REQUIRED: Record<string, number> = {
    'AudioData allocationSize': 1,
    'AudioData copyTo': 2,
  };
  const webIdl = (Kind: Any, name: string): void => {
    if (name !== 'VideoColorSpace') {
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
        const required = REQUIRED[`${name} ${key}`];
        if (d.value && required !== undefined) {
          Object.defineProperty(d.value, 'length', { value: required });
        }
        Object.defineProperty(on, key, { ...d, enumerable: true });
      }
    }
    Object.defineProperty(Kind.prototype, Symbol.toStringTag, {
      value: name,
      configurable: true,
    });
  };

  // --- VideoColorSpace (WebCodecs 9.9) --------------------------------------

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

  interface ColorSpace {
    primaries: string | null;
    transfer: string | null;
    matrix: string | null;
    fullRange: boolean | null;
  }
  /** A `VideoColorSpaceInit` read (members in lexicographic order). */
  const colorSpaceInit = (v: Any, where: string): ColorSpace => {
    const init = dictionary(v, where, 'VideoColorSpaceInit');
    const fullRange = init.fullRange;
    const matrix = init.matrix;
    const primaries = init.primaries;
    const transfer = init.transfer;
    return {
      fullRange:
        fullRange === undefined || fullRange === null ? null : !!fullRange,
      matrix:
        matrix === undefined || matrix === null
          ? null
          : enumValue(
              matrix,
              MATRICES,
              where,
              'matrix',
              'VideoMatrixCoefficients',
            ),
      primaries:
        primaries === undefined || primaries === null
          ? null
          : enumValue(
              primaries,
              PRIMARIES,
              where,
              'primaries',
              'VideoColorPrimaries',
            ),
      transfer:
        transfer === undefined || transfer === null
          ? null
          : enumValue(
              transfer,
              TRANSFERS,
              where,
              'transfer',
              'VideoTransferCharacteristics',
            ),
    };
  };
  const NO_COLOR: ColorSpace = {
    primaries: null,
    transfer: null,
    matrix: null,
    fullRange: null,
  };
  /** WebCodecs 9.9, the sRGB and REC709 colour spaces. */
  const SRGB: ColorSpace = {
    primaries: 'bt709',
    transfer: 'iec61966-2-1',
    matrix: 'rgb',
    fullRange: true,
  };
  const REC709: ColorSpace = {
    primaries: 'bt709',
    transfer: 'bt709',
    matrix: 'bt709',
    fullRange: false,
  };

  class VideoColorSpace {
    constructor(init: Any = undefined) {
      const space =
        init === INTERNAL
          ? (arguments[1] as ColorSpace)
          : colorSpaceInit(init, "Failed to construct 'VideoColorSpace'");
      slots.set(this, { what: 'VideoColorSpace', ...space });
    }
    get primaries(): string | null {
      return slotOf(this, 'VideoColorSpace').primaries;
    }
    get transfer(): string | null {
      return slotOf(this, 'VideoColorSpace').transfer;
    }
    get matrix(): string | null {
      return slotOf(this, 'VideoColorSpace').matrix;
    }
    get fullRange(): boolean | null {
      return slotOf(this, 'VideoColorSpace').fullRange;
    }
    toJSON(): Any {
      const s = slotOf(this, 'VideoColorSpace');
      return {
        primaries: s.primaries,
        transfer: s.transfer,
        matrix: s.matrix,
        fullRange: s.fullRange,
      };
    }
  }
  webIdl(VideoColorSpace, 'VideoColorSpace');
  const colorSpaceOf = (space: ColorSpace): Any =>
    new (VideoColorSpace as Any)(INTERNAL, { ...space });

  // --- the encoded chunks (WebCodecs 8.1, 8.2) ------------------------------

  const CHUNK_TYPES = ['key', 'delta'];
  /** An `EncodedAudioChunkInit` or an `EncodedVideoChunkInit` read: data,
   *  duration, timestamp, transfer, type, in that order. */
  const chunkSlot = (init: Any, what: string): Any => {
    const where = `Failed to construct '${what}'`;
    const type = `${what}Init`;
    const dict = dictionary(init, where, type);
    const data = dict.data;
    if (data === undefined) throw required(where, 'data', type);
    const bytes = bytesOf(data);
    if (!bytes) {
      throw fail(
        where,
        "Failed to read the 'data' property: The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.",
      );
    }
    const durationIn = dict.duration;
    const duration =
      durationIn === undefined
        ? null
        : enforced(durationIn, where, 'duration', Number.MAX_SAFE_INTEGER);
    const timestampIn = dict.timestamp;
    if (timestampIn === undefined) throw required(where, 'timestamp', type);
    const timestamp = longLong(timestampIn);
    const transfer = transferList(dict.transfer, where);
    const typeIn = dict.type;
    if (typeIn === undefined) throw required(where, 'type', type);
    const kind = enumValue(
      typeIn,
      CHUNK_TYPES,
      where,
      'type',
      `${what.replace('Chunk', '')}ChunkType`,
    );
    const copy = bytes.slice();
    detachAll(transfer);
    return { what, type: kind, timestamp, duration, data: copy };
  };
  /** A chunk's `copyTo`: a `TypeError` where it does not fit. */
  const chunkCopy = (s: Any, destination: Any, what: string): void => {
    const where = `Failed to execute 'copyTo' on '${what}'`;
    const into = bytesOf(destination);
    if (!into) {
      throw fail(
        where,
        "The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.",
      );
    }
    if (into.byteLength < s.data.byteLength) {
      throw fail(where, 'The destination buffer is not large enough.');
    }
    into.set(s.data);
  };

  class EncodedVideoChunk {
    constructor(init: Any = undefined) {
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to construct 'EncodedVideoChunk': 1 argument required, but only 0 present.",
        );
      }
      slots.set(
        this,
        init === INTERNAL ? arguments[1] : chunkSlot(init, 'EncodedVideoChunk'),
      );
    }
    get type(): string {
      return slotOf(this, 'EncodedVideoChunk').type;
    }
    get timestamp(): number {
      return slotOf(this, 'EncodedVideoChunk').timestamp;
    }
    get duration(): number | null {
      return slotOf(this, 'EncodedVideoChunk').duration;
    }
    get byteLength(): number {
      return slotOf(this, 'EncodedVideoChunk').data.byteLength;
    }
    copyTo(destination: Any): void {
      const s = slotOf(this, 'EncodedVideoChunk');
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to execute 'copyTo' on 'EncodedVideoChunk': 1 argument required, but only 0 present.",
        );
      }
      chunkCopy(s, destination, 'EncodedVideoChunk');
    }
  }
  webIdl(EncodedVideoChunk, 'EncodedVideoChunk');

  class EncodedAudioChunk {
    constructor(init: Any = undefined) {
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to construct 'EncodedAudioChunk': 1 argument required, but only 0 present.",
        );
      }
      slots.set(
        this,
        init === INTERNAL ? arguments[1] : chunkSlot(init, 'EncodedAudioChunk'),
      );
    }
    get type(): string {
      return slotOf(this, 'EncodedAudioChunk').type;
    }
    get timestamp(): number {
      return slotOf(this, 'EncodedAudioChunk').timestamp;
    }
    get duration(): number | null {
      return slotOf(this, 'EncodedAudioChunk').duration;
    }
    get byteLength(): number {
      return slotOf(this, 'EncodedAudioChunk').data.byteLength;
    }
    copyTo(destination: Any): void {
      const s = slotOf(this, 'EncodedAudioChunk');
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to execute 'copyTo' on 'EncodedAudioChunk': 1 argument required, but only 0 present.",
        );
      }
      chunkCopy(s, destination, 'EncodedAudioChunk');
    }
  }
  webIdl(EncodedAudioChunk, 'EncodedAudioChunk');

  // --- AudioData (WebCodecs 9.2) --------------------------------------------

  const SAMPLE_FORMATS = [
    'u8',
    's16',
    's32',
    'f32',
    'u8-planar',
    's16-planar',
    's32-planar',
    'f32-planar',
  ];
  const sampleBytes = (format: string): number =>
    format.startsWith('u8') ? 1 : format.startsWith('s16') ? 2 : 4;
  const isPlanar = (format: string): boolean => format.endsWith('-planar');
  const baseFormat = (format: string): string => format.replace('-planar', '');

  /**
   * One sample of a format read from bytes, at a sample index, and written:
   * little-endian, as every platform WebCodecs runs on lays them out.
   */
  const readSample = (view: DataView, base: string, i: number): number => {
    switch (base) {
      case 'u8':
        return view.getUint8(i);
      case 's16':
        return view.getInt16(i * 2, true);
      case 's32':
        return view.getInt32(i * 4, true);
      default:
        return view.getFloat32(i * 4, true);
    }
  };
  const writeSample = (
    view: DataView,
    base: string,
    i: number,
    v: number,
  ): void => {
    switch (base) {
      case 'u8':
        view.setUint8(i, v);
        return;
      case 's16':
        view.setInt16(i * 2, v, true);
        return;
      case 's32':
        view.setInt32(i * 4, v, true);
        return;
      default:
        view.setFloat32(i * 4, v, true);
    }
  };
  /**
   * A sample converted from one format to another, as Chromium's
   * `audio_sample_types` converts it: integers by shifting, so that the
   * least and the middle of each range meet exactly, a float to an integer
   * scaled by the range's half on its own side and floored, and an integer
   * to a float the other way. A float outside [-1, 1] is clamped.
   */
  const convertSample = (v: number, from: string, to: string): number => {
    if (from === to) return v;
    const BITS: Record<string, number> = { u8: 8, s16: 16, s32: 32 };
    if (from !== 'f32' && to !== 'f32') {
      // integer to integer: centred, then shifted
      const signed = from === 'u8' ? v - 128 : v;
      const shift = BITS[to] - BITS[from];
      const moved =
        shift >= 0 ? signed * 2 ** shift : Math.floor(signed / 2 ** -shift);
      return to === 'u8' ? moved + 128 : moved;
    }
    if (to === 'f32') {
      if (from === 'u8') return (v - 128) / (v < 128 ? 128 : 127);
      const half = 2 ** (BITS[from] - 1);
      return v < 0 ? v / half : v / (half - 1);
    }
    const f = v > 1 ? 1 : v < -1 ? -1 : v !== v ? 0 : v;
    if (to === 'u8') return Math.floor(128 + (f < 0 ? f * 128 : f * 127));
    const half = 2 ** (BITS[to] - 1);
    return Math.floor(f < 0 ? f * half : f * (half - 1));
  };

  /** An `AudioDataInit` read: data, format, numberOfChannels,
   *  numberOfFrames, sampleRate, timestamp, transfer. */
  const audioSlot = (init: Any): Any => {
    const where = "Failed to construct 'AudioData'";
    const type = 'AudioDataInit';
    const dict = dictionary(init, where, type);
    const data = dict.data;
    if (data === undefined) throw required(where, 'data', type);
    const bytes = bytesOf(data);
    if (!bytes) {
      throw fail(
        where,
        "Failed to read the 'data' property: The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.",
      );
    }
    const formatIn = dict.format;
    if (formatIn === undefined) throw required(where, 'format', type);
    const format = enumValue(
      formatIn,
      SAMPLE_FORMATS,
      where,
      'format',
      'AudioSampleFormat',
    );
    const channelsIn = dict.numberOfChannels;
    if (channelsIn === undefined) {
      throw required(where, 'numberOfChannels', type);
    }
    const numberOfChannels = enforced(channelsIn, where, 'numberOfChannels');
    const framesIn = dict.numberOfFrames;
    if (framesIn === undefined) throw required(where, 'numberOfFrames', type);
    const numberOfFrames = enforced(framesIn, where, 'numberOfFrames');
    const rateIn = dict.sampleRate;
    if (rateIn === undefined) throw required(where, 'sampleRate', type);
    const sampleRate = Math.fround(finite(rateIn, where, 'sampleRate'));
    const timestampIn = dict.timestamp;
    if (timestampIn === undefined) throw required(where, 'timestamp', type);
    const timestamp = longLong(timestampIn);
    const transfer = transferList(dict.transfer, where);
    // WebCodecs 9.2.2, "valid AudioDataInit"
    if (!(sampleRate > 0)) throw fail(where, 'Invalid sampleRate.');
    if (numberOfFrames === 0) throw fail(where, 'Invalid numberOfFrames.');
    if (numberOfChannels === 0) {
      throw fail(where, 'Invalid numberOfChannels.');
    }
    const size = numberOfFrames * numberOfChannels * sampleBytes(format);
    if (bytes.byteLength < size) {
      throw fail(where, 'data is too small for the given parameters.');
    }
    const copy = bytes.slice(0, size);
    detachAll(transfer);
    return {
      what: 'AudioData',
      format,
      sampleRate,
      numberOfFrames,
      numberOfChannels,
      timestamp,
      data: copy,
      closed: false,
    };
  };
  const audioOpen = (s: Any, method: string): void => {
    if (s.closed) {
      throw new DOMException(
        `Failed to execute '${method}' on 'AudioData': AudioData is closed.`,
        'InvalidStateError',
      );
    }
  };
  /** WebCodecs 9.2.5, "compute copy element count": what a copy's options
   *  come to, or the exception they are. */
  const copyCount = (s: Any, options: Any, method: string): Any => {
    const where = `Failed to execute '${method}' on 'AudioData'`;
    const dict = dictionary(options, where, 'AudioDataCopyToOptions');
    const formatIn = dict.format;
    const frameCountIn = dict.frameCount;
    const frameOffsetIn = dict.frameOffset;
    const planeIndexIn = dict.planeIndex;
    const format =
      formatIn === undefined
        ? s.format
        : enumValue(
            formatIn,
            SAMPLE_FORMATS,
            where,
            'format',
            'AudioSampleFormat',
          );
    const frameCount =
      frameCountIn === undefined
        ? undefined
        : enforced(frameCountIn, where, 'frameCount');
    const frameOffset =
      frameOffsetIn === undefined
        ? 0
        : enforced(frameOffsetIn, where, 'frameOffset');
    if (planeIndexIn === undefined) {
      throw required(where, 'planeIndex', 'AudioDataCopyToOptions');
    }
    const planeIndex = enforced(planeIndexIn, where, 'planeIndex');
    audioOpen(s, method);
    if (!isPlanar(format) && planeIndex > 0) {
      throw new RangeError(`${where}: planeIndex is out of range.`);
    }
    if (isPlanar(format) && planeIndex >= s.numberOfChannels) {
      throw new RangeError(`${where}: planeIndex is out of range.`);
    }
    if (frameOffset >= s.numberOfFrames) {
      throw new RangeError(`${where}: frameOffset is out of range.`);
    }
    let copyFrames = s.numberOfFrames - frameOffset;
    if (frameCount !== undefined) {
      if (frameCount > copyFrames) {
        throw new RangeError(`${where}: frameCount is out of range.`);
      }
      copyFrames = frameCount;
    }
    const elements = isPlanar(format)
      ? copyFrames
      : copyFrames * s.numberOfChannels;
    return { format, planeIndex, frameOffset, copyFrames, elements };
  };

  class AudioData {
    constructor(init: Any = undefined) {
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to construct 'AudioData': 1 argument required, but only 0 present.",
        );
      }
      slots.set(this, init === INTERNAL ? arguments[1] : audioSlot(init));
    }
    get format(): string | null {
      const s = slotOf(this, 'AudioData');
      return s.closed ? null : s.format;
    }
    get sampleRate(): number {
      const s = slotOf(this, 'AudioData');
      return s.closed ? 0 : s.sampleRate;
    }
    get numberOfFrames(): number {
      const s = slotOf(this, 'AudioData');
      return s.closed ? 0 : s.numberOfFrames;
    }
    get numberOfChannels(): number {
      const s = slotOf(this, 'AudioData');
      return s.closed ? 0 : s.numberOfChannels;
    }
    get duration(): number {
      const s = slotOf(this, 'AudioData');
      return s.closed ? 0 : Math.trunc((s.numberOfFrames / s.sampleRate) * 1e6);
    }
    get timestamp(): number {
      return slotOf(this, 'AudioData').timestamp;
    }
    allocationSize(options: Any = undefined): number {
      const s = slotOf(this, 'AudioData');
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to execute 'allocationSize' on 'AudioData': 1 argument required, but only 0 present.",
        );
      }
      const c = copyCount(s, options, 'allocationSize');
      return c.elements * sampleBytes(c.format);
    }
    copyTo(destination: Any, options: Any = undefined): void {
      const s = slotOf(this, 'AudioData');
      const where = "Failed to execute 'copyTo' on 'AudioData'";
      if (arguments.length < 2) {
        throw new TypeError(
          `${where}: 2 arguments required, but only ${arguments.length} present.`,
        );
      }
      const into = bytesOf(destination);
      if (!into) {
        throw fail(
          where,
          "The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.",
        );
      }
      const c = copyCount(s, options, 'copyTo');
      const size = c.elements * sampleBytes(c.format);
      if (into.byteLength < size) {
        throw new RangeError(`${where}: destination is not large enough.`);
      }
      const fromBase = baseFormat(s.format);
      const toBase = baseFormat(c.format);
      const src = new DataView(
        s.data.buffer,
        s.data.byteOffset,
        s.data.byteLength,
      );
      const dst = new DataView(into.buffer, into.byteOffset, into.byteLength);
      const channels = s.numberOfChannels;
      const frames = s.numberOfFrames;
      /** The index of a frame's sample of a channel in the source. */
      const at = (frame: number, channel: number): number =>
        isPlanar(s.format)
          ? channel * frames + frame
          : frame * channels + channel;
      if (isPlanar(c.format)) {
        for (let i = 0; i < c.copyFrames; i++) {
          const v = readSample(
            src,
            fromBase,
            at(c.frameOffset + i, c.planeIndex),
          );
          writeSample(dst, toBase, i, convertSample(v, fromBase, toBase));
        }
        return;
      }
      for (let i = 0; i < c.copyFrames; i++) {
        for (let ch = 0; ch < channels; ch++) {
          const v = readSample(src, fromBase, at(c.frameOffset + i, ch));
          writeSample(
            dst,
            toBase,
            i * channels + ch,
            convertSample(v, fromBase, toBase),
          );
        }
      }
    }
    clone(): Any {
      const s = slotOf(this, 'AudioData');
      audioOpen(s, 'clone');
      return new (AudioData as Any)(INTERNAL, { ...s });
    }
    close(): void {
      slotOf(this, 'AudioData').closed = true;
    }
  }
  webIdl(AudioData, 'AudioData');

  // --- VideoFrame (WebCodecs 9.4) -------------------------------------------

  interface PlaneInfo {
    /** Horizontal and vertical sub-sampling, and bytes a sample. */
    sw: number;
    sh: number;
    bytes: number;
  }
  interface FormatInfo {
    planes: PlaneInfo[];
    /** Whether a plane is alpha (its last), and what it is without. */
    alpha: boolean;
    opaque: string;
    rgb: boolean;
    /** Bits a sample holds. */
    bits: number;
  }
  const FORMATS: Record<string, FormatInfo> = {};
  {
    const yuv = (
      name: string,
      sw: number,
      sh: number,
      bits: number,
      alpha: string | null,
    ): void => {
      const bytes = bits > 8 ? 2 : 1;
      const planes = [
        { sw: 1, sh: 1, bytes },
        { sw, sh, bytes },
        { sw, sh, bytes },
      ];
      FORMATS[name] = { planes, alpha: false, opaque: name, rgb: false, bits };
      if (alpha) {
        FORMATS[alpha] = {
          planes: [...planes, { sw: 1, sh: 1, bytes }],
          alpha: true,
          opaque: name,
          rgb: false,
          bits,
        };
      }
    };
    for (const [prefix, sw, sh] of [
      ['I420', 2, 2],
      ['I422', 2, 1],
      ['I444', 1, 1],
    ] as [string, number, number][]) {
      yuv(prefix, sw, sh, 8, `${prefix}A`);
      yuv(`${prefix}P10`, sw, sh, 10, `${prefix}AP10`);
      yuv(`${prefix}P12`, sw, sh, 12, `${prefix}AP12`);
    }
    FORMATS.NV12 = {
      planes: [
        { sw: 1, sh: 1, bytes: 1 },
        { sw: 2, sh: 2, bytes: 2 },
      ],
      alpha: false,
      opaque: 'NV12',
      rgb: false,
      bits: 8,
    };
    for (const [name, opaque, alpha] of [
      ['RGBA', 'RGBX', true],
      ['RGBX', 'RGBX', false],
      ['BGRA', 'BGRX', true],
      ['BGRX', 'BGRX', false],
    ] as [string, string, boolean][]) {
      FORMATS[name] = {
        planes: [{ sw: 1, sh: 1, bytes: 4 }],
        alpha,
        opaque,
        rgb: true,
        bits: 8,
      };
    }
  }
  const PIXEL_FORMATS = Object.keys(FORMATS);
  const RGB_FORMATS = ['RGBA', 'RGBX', 'BGRA', 'BGRX'];

  interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
  }
  interface Layout {
    offset: number;
    stride: number;
  }
  /** A frame's media resource: planes laid out tight at its coded size. */
  interface Resource {
    format: string;
    width: number;
    height: number;
    data: Uint8Array;
    layout: Layout[];
  }

  /** A `DOMRectInit` read, as a frame's `visibleRect` or a copy's `rect`:
   *  every member a finite double, its sides more than nothing and its
   *  corner not less than nothing (WebCodecs 9.4.5, "validate"). */
  const rectInit = (v: Any, where: string, member: string): Rect => {
    const d = dictionary(v, where, 'DOMRectInit');
    const read = (name: string): number => {
      const x = d[name];
      return x === undefined ? 0 : Number(x);
    };
    const height = read('height');
    const width = read('width');
    const x = read('x');
    const y = read('y');
    if (![x, y, width, height].every(Number.isFinite)) {
      throw fail(where, `${member} is not finite.`);
    }
    if (x < 0 || y < 0) throw fail(where, `${member} has a negative origin.`);
    if (width <= 0 || height <= 0) {
      throw fail(where, `${member} has no area.`);
    }
    return { x, y, width, height };
  };
  /** WebCodecs 9.4.5, "verify rect offset alignment": the corner on each
   *  plane's samples. */
  const aligned = (format: string, rect: Rect): boolean =>
    FORMATS[format].planes.every(
      (p) => rect.x % p.sw === 0 && rect.y % p.sh === 0,
    );
  /** WebCodecs 9.4.5, "parse visible rect". */
  const parseRect = (
    defaultRect: Rect,
    override: Rect | undefined,
    codedWidth: number,
    codedHeight: number,
    format: string,
    where: string,
  ): Rect => {
    let rect = defaultRect;
    if (override) {
      if (override.x + override.width > codedWidth) {
        throw fail(where, 'The visible rect exceeds the coded width.');
      }
      if (override.y + override.height > codedHeight) {
        throw fail(where, 'The visible rect exceeds the coded height.');
      }
      rect = override;
    }
    if (!aligned(format, rect)) {
      throw fail(where, 'The rect is not sample-aligned.');
    }
    return rect;
  };

  interface PlaneLayout {
    sourceTop: number;
    sourceHeight: number;
    sourceLeftBytes: number;
    sourceWidthBytes: number;
    destinationOffset: number;
    destinationStride: number;
  }
  /** A `sequence<PlaneLayout>` read. */
  const layoutInit = (v: Any, where: string): Layout[] | undefined => {
    if (v === undefined) return undefined;
    if (!isObject(v) || typeof v[Symbol.iterator] !== 'function') {
      throw fail(
        where,
        "Failed to read the 'layout' property: The provided value cannot be converted to a sequence.",
      );
    }
    const out: Layout[] = [];
    for (const item of v) {
      const d = dictionary(item, where, 'PlaneLayout');
      const offsetIn = d.offset;
      if (offsetIn === undefined)
        throw required(where, 'offset', 'PlaneLayout');
      const offset = enforced(offsetIn, where, 'offset');
      const strideIn = d.stride;
      if (strideIn === undefined)
        throw required(where, 'stride', 'PlaneLayout');
      const stride = enforced(strideIn, where, 'stride');
      out.push({ offset, stride });
    }
    return out;
  };
  /** WebCodecs 9.4.5, "compute layout and allocation size". */
  const computeLayout = (
    rect: Rect,
    format: string,
    layout: Layout[] | undefined,
    where: string,
  ): { planes: PlaneLayout[]; size: number } => {
    const info = FORMATS[format];
    if (layout && layout.length !== info.planes.length) {
      throw fail(where, 'Invalid number of planes in layout.');
    }
    let size = 0;
    const planes: PlaneLayout[] = [];
    const ends: number[] = [];
    info.planes.forEach((p, i) => {
      const sourceTop = Math.floor(rect.y / p.sh);
      const sourceHeight = Math.ceil(
        (Math.ceil(rect.y + rect.height) - rect.y) / p.sh,
      );
      const sourceLeftBytes = Math.floor(rect.x / p.sw) * p.bytes;
      const sourceWidthBytes =
        Math.ceil((Math.ceil(rect.x + rect.width) - rect.x) / p.sw) * p.bytes;
      let destinationOffset: number;
      let destinationStride: number;
      if (layout) {
        if (layout[i].stride < sourceWidthBytes) {
          throw fail(where, `The stride of plane ${i} is too small.`);
        }
        destinationOffset = layout[i].offset;
        destinationStride = layout[i].stride;
      } else {
        destinationOffset = size;
        destinationStride = sourceWidthBytes;
      }
      const planeSize = destinationStride * sourceHeight;
      const planeEnd = planeSize + destinationOffset;
      if (planeSize > 4294967295 || planeEnd > 4294967295) {
        throw fail(where, 'The layout is too large.');
      }
      ends.push(planeEnd);
      size = Math.max(size, planeEnd);
      for (let j = 0; j < i; j++) {
        if (
          ends[i] <= planes[j].destinationOffset ||
          ends[j] <= destinationOffset
        ) {
          continue;
        }
        throw fail(where, 'The planes of the layout overlap.');
      }
      planes.push({
        sourceTop,
        sourceHeight,
        sourceLeftBytes,
        sourceWidthBytes,
        destinationOffset,
        destinationStride,
      });
    });
    return { planes, size };
  };

  /**
   * A resource made of the part `rect` holds of bytes laid out at the coded
   * size as `planes` says, copied tight at the rect's size: the frame a
   * buffer makes is its visible rect, as Chromium crops it, which WebCodecs
   * allows (9.4.2).
   */
  const resourceFrom = (
    bytes: Uint8Array,
    format: string,
    rect: Rect,
    planes: PlaneLayout[],
  ): Resource => {
    const info = FORMATS[format];
    const width = Math.ceil(rect.x + rect.width) - rect.x;
    const height = Math.ceil(rect.y + rect.height) - rect.y;
    const layout: Layout[] = [];
    let size = 0;
    info.planes.forEach((p) => {
      const stride = Math.ceil(width / p.sw) * p.bytes;
      layout.push({ offset: size, stride });
      size += stride * Math.ceil(height / p.sh);
    });
    const data = new Uint8Array(size);
    planes.forEach((plane, i) => {
      const p = info.planes[i];
      const top = Math.floor(rect.y / p.sh);
      const left = Math.floor(rect.x / p.sw) * p.bytes;
      const rows = Math.ceil(height / p.sh);
      for (let row = 0; row < rows; row++) {
        const from =
          plane.destinationOffset +
          (top + row) * plane.destinationStride +
          left;
        data.set(
          bytes.subarray(from, from + layout[i].stride),
          layout[i].offset + row * layout[i].stride,
        );
      }
    });
    return { format, width, height, data, layout };
  };
  /** RGBA pixels as a resource of a format, RGBA or RGBX. */
  const resourceOfPixels = (
    pixels: Uint8ClampedArray | Uint8Array,
    width: number,
    height: number,
    format: string,
  ): Resource => {
    const data = new Uint8Array(width * height * 4);
    data.set(pixels.subarray(0, data.length));
    return {
      format,
      width,
      height,
      data,
      layout: [{ offset: 0, stride: width * 4 }],
    };
  };

  /** A sample of a plane, at a sample's place, as 8 bits. */
  const sampleAt = (
    res: Resource,
    plane: number,
    x: number,
    y: number,
    byte = 0,
  ): number => {
    const info = FORMATS[res.format];
    const p = info.planes[plane];
    const l = res.layout[plane];
    const o = l.offset + y * l.stride + x * p.bytes;
    if (p.bytes === 1 || (plane === 1 && res.format === 'NV12')) {
      return res.data[o + byte];
    }
    const v = res.data[o] | (res.data[o + 1] << 8);
    return v / (1 << (info.bits - 8));
  };

  /** The Kr and Kb of a matrix (ITU-T H.273). */
  const coefficients = (matrix: string | null): [number, number] =>
    matrix === 'bt470bg' || matrix === 'smpte170m'
      ? [0.299, 0.114]
      : matrix === 'bt2020-ncl'
        ? [0.2627, 0.0593]
        : [0.2126, 0.0722];

  /**
   * A rectangle of a resource as RGBA, from whatever its format is: RGB
   * swizzled, YUV through the matrix and range its colour space says (the
   * rec709 one where it says nothing), and the alpha its alpha plane holds
   * or opaque.
   */
  const rgbaOf = (
    res: Resource,
    rect: Rect,
    space: ColorSpace,
    keepAlpha: boolean,
  ): Uint8ClampedArray => {
    const info = FORMATS[res.format];
    const w = Math.ceil(rect.x + rect.width) - rect.x;
    const h = Math.ceil(rect.y + rect.height) - rect.y;
    const out = new Uint8ClampedArray(w * h * 4);
    const x0 = Math.floor(rect.x);
    const y0 = Math.floor(rect.y);
    if (info.rgb) {
      const bgr = res.format.startsWith('BGR');
      const l = res.layout[0];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const o = l.offset + (y0 + y) * l.stride + (x0 + x) * 4;
          const d = (y * w + x) * 4;
          out[d] = res.data[o + (bgr ? 2 : 0)];
          out[d + 1] = res.data[o + 1];
          out[d + 2] = res.data[o + (bgr ? 0 : 2)];
          out[d + 3] = info.alpha && keepAlpha ? res.data[o + 3] : 255;
        }
      }
      return out;
    }
    const [kr, kb] = coefficients(space.matrix);
    const kg = 1 - kr - kb;
    const full = space.fullRange === true;
    const p = info.planes;
    const nv12 = res.format === 'NV12';
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const px = x0 + x;
        const py = y0 + y;
        const Y = sampleAt(res, 0, px, py);
        const cx = Math.floor(px / p[1].sw);
        const cy = Math.floor(py / p[1].sh);
        const U = nv12 ? sampleAt(res, 1, cx, cy, 0) : sampleAt(res, 1, cx, cy);
        const V = nv12 ? sampleAt(res, 1, cx, cy, 1) : sampleAt(res, 2, cx, cy);
        const yp = full ? Y : ((Y - 16) * 255) / 219;
        const cb = full ? U - 128 : ((U - 128) * 255) / 224;
        const cr = full ? V - 128 : ((V - 128) * 255) / 224;
        const r = yp + 2 * (1 - kr) * cr;
        const b = yp + 2 * (1 - kb) * cb;
        const g = (yp - kr * r - kb * b) / kg;
        const d = (y * w + x) * 4;
        out[d] = Math.round(r);
        out[d + 1] = Math.round(g);
        out[d + 2] = Math.round(b);
        out[d + 3] =
          info.alpha && keepAlpha ? Math.round(sampleAt(res, 3, px, py)) : 255;
      }
    }
    return out;
  };

  interface FrameSlot {
    what: 'VideoFrame';
    res: Resource | null;
    format: string | null;
    codedWidth: number;
    codedHeight: number;
    visible: Rect | null;
    displayWidth: number;
    displayHeight: number;
    timestamp: number;
    duration: number | null;
    colorSpace: ColorSpace;
    rotation: number;
    flip: boolean;
    metadata: Record<string, unknown>;
  }

  /** WebCodecs 9.4.5, "parse rotation": the nearest multiple of 90, ties
   *  upwards, as a turn of less than 360. */
  const parseRotation = (v: number): number => {
    // within a turn first, which `%` works out exactly at any size
    const aligned = Math.floor((v % 360) / 90 + 0.5) * 90;
    const turned = ((aligned % 360) + 360) % 360;
    return turned === 0 ? 0 : turned;
  };
  /** A `VideoFrameMetadata` copied (WebCodecs 9.4.5): only the members its
   *  registry names, which a dictionary's conversion keeps. */
  const metadataInit = (v: Any, where: string): Record<string, unknown> => {
    const d = dictionary(v, where, 'VideoFrameMetadata');
    const out: Record<string, unknown> = {};
    const rtp = d.rtpTimestamp;
    if (rtp !== undefined)
      out.rtpTimestamp = enforced(rtp, where, 'rtpTimestamp');
    return out;
  };
  /** The display size members of an init: both or neither, and neither of
   *  them nothing (WebCodecs 9.4.5, "validate VideoFrameInit"). */
  const displaySize = (
    width: Any,
    height: Any,
    where: string,
  ): [number, number] | null => {
    const w =
      width === undefined ? undefined : enforced(width, where, 'displayWidth');
    const h =
      height === undefined
        ? undefined
        : enforced(height, where, 'displayHeight');
    if ((w === undefined) !== (h === undefined)) {
      throw fail(
        where,
        'displayWidth and displayHeight must be given together.',
      );
    }
    if (w === undefined || h === undefined) return null;
    if (w === 0 || h === 0) {
      throw fail(where, 'displayWidth and displayHeight must be more than 0.');
    }
    return [w, h];
  };

  const rectOf = (r: Rect | null): Any =>
    r ? new DOMRectReadOnly(r.x, r.y, r.width, r.height) : null;

  const frameOpen = (s: FrameSlot, method: string): void => {
    if (!s.res) {
      throw new DOMException(
        `Failed to execute '${method}' on 'VideoFrame': VideoFrame is closed.`,
        'InvalidStateError',
      );
    }
  };
  const makeFrame = (slot: FrameSlot): Any =>
    new (VideoFrame as Any)(INTERNAL, slot);

  /** A frame made of a buffer (WebCodecs 9.4.2, the second constructor). */
  const frameOfBuffer = (data: Any, init: Any): FrameSlot => {
    const where = "Failed to construct 'VideoFrame'";
    const type = 'VideoFrameBufferInit';
    const bytes = bytesOf(data)!;
    const dict = dictionary(init, where, type);
    const codedHeightIn = dict.codedHeight;
    if (codedHeightIn === undefined) throw required(where, 'codedHeight', type);
    const codedHeight = enforced(codedHeightIn, where, 'codedHeight');
    const codedWidthIn = dict.codedWidth;
    if (codedWidthIn === undefined) throw required(where, 'codedWidth', type);
    const codedWidth = enforced(codedWidthIn, where, 'codedWidth');
    const colorSpaceIn = dict.colorSpace;
    const space =
      colorSpaceIn === undefined ? null : colorSpaceInit(colorSpaceIn, where);
    const display = displaySize(dict.displayWidth, dict.displayHeight, where);
    const durationIn = dict.duration;
    const duration =
      durationIn === undefined
        ? null
        : enforced(durationIn, where, 'duration', Number.MAX_SAFE_INTEGER);
    const flip = !!dict.flip;
    const formatIn = dict.format;
    if (formatIn === undefined) throw required(where, 'format', type);
    const format = enumValue(
      formatIn,
      PIXEL_FORMATS,
      where,
      'format',
      'VideoPixelFormat',
    );
    const layout = layoutInit(dict.layout, where);
    const metadataIn = dict.metadata;
    const metadata =
      metadataIn === undefined ? {} : metadataInit(metadataIn, where);
    const rotationIn = dict.rotation;
    const rotation =
      rotationIn === undefined
        ? 0
        : parseRotation(finite(rotationIn, where, 'rotation'));
    const timestampIn = dict.timestamp;
    if (timestampIn === undefined) throw required(where, 'timestamp', type);
    const timestamp = longLong(timestampIn);
    const transfer = transferList(dict.transfer, where);
    const visibleIn = dict.visibleRect;
    const override =
      visibleIn === undefined
        ? undefined
        : rectInit(visibleIn, where, 'visibleRect');
    // WebCodecs 9.4.5, "valid VideoFrameBufferInit"
    if (codedWidth === 0 || codedHeight === 0) {
      throw fail(where, 'Invalid coded size.');
    }
    const codedRect = { x: 0, y: 0, width: codedWidth, height: codedHeight };
    const visible = parseRect(
      codedRect,
      override,
      codedWidth,
      codedHeight,
      format,
      where,
    );
    const combined = computeLayout(codedRect, format, layout, where);
    if (bytes.byteLength < combined.size) {
      throw fail(where, 'data is not large enough.');
    }
    const res = resourceFrom(bytes, format, visible, combined.planes);
    detachAll(transfer);
    const quarter = rotation === 90 || rotation === 270;
    const [displayWidth, displayHeight] =
      display ??
      (quarter
        ? [visible.height, visible.width]
        : [visible.width, visible.height]);
    const picked = FORMATS[format].rgb ? SRGB : REC709;
    return {
      what: 'VideoFrame',
      res,
      format,
      codedWidth: res.width,
      codedHeight: res.height,
      visible: { x: 0, y: 0, width: visible.width, height: visible.height },
      displayWidth,
      displayHeight,
      timestamp,
      duration,
      colorSpace: space ? { ...space } : { ...picked },
      rotation,
      flip,
      metadata,
    };
  };

  /** A `VideoFrameInit` read, in the order its members are. */
  const frameInit = (init: Any, where: string): Any => {
    const dict = dictionary(init, where, 'VideoFrameInit');
    const alphaIn = dict.alpha;
    const alpha =
      alphaIn === undefined
        ? 'keep'
        : enumValue(
            alphaIn,
            ['keep', 'discard'],
            where,
            'alpha',
            'AlphaOption',
          );
    const display = displaySize(dict.displayWidth, dict.displayHeight, where);
    const durationIn = dict.duration;
    const duration =
      durationIn === undefined
        ? undefined
        : enforced(durationIn, where, 'duration', Number.MAX_SAFE_INTEGER);
    const flipIn = dict.flip;
    const flip = flipIn === undefined ? undefined : !!flipIn;
    const metadataIn = dict.metadata;
    const metadata =
      metadataIn === undefined ? undefined : metadataInit(metadataIn, where);
    const rotationIn = dict.rotation;
    const rotation =
      rotationIn === undefined
        ? undefined
        : parseRotation(finite(rotationIn, where, 'rotation'));
    const timestampIn = dict.timestamp;
    const timestamp =
      timestampIn === undefined ? undefined : longLong(timestampIn);
    const visibleIn = dict.visibleRect;
    const visibleRect =
      visibleIn === undefined
        ? undefined
        : rectInit(visibleIn, where, 'visibleRect');
    return {
      alpha,
      display,
      duration,
      flip,
      metadata,
      rotation,
      timestamp,
      visibleRect,
    };
  };

  /** A frame made of an image or another frame (WebCodecs 9.4.2, the first
   *  constructor). */
  const frameOfImage = (image: Any, init: Any): FrameSlot => {
    const where = "Failed to construct 'VideoFrame'";
    const other = isObject(image) ? slots.get(image) : undefined;
    if (other && other.what === 'VideoFrame') {
      // check the usability of the image argument: a closed frame
      if (!other.res) {
        throw new DOMException(
          `${where}: The VideoFrame has been closed.`,
          'InvalidStateError',
        );
      }
      const opts = frameInit(init, where);
      return frameOfFrame(other, opts, where);
    }
    const pixels = imagePixels(image);
    if (!pixels) {
      throw fail(
        where,
        "The provided value is not of type '(CSSImageValue or HTMLCanvasElement or HTMLImageElement or HTMLVideoElement or ImageBitmap or OffscreenCanvas or SVGImageElement or VideoFrame)'.",
      );
    }
    const opts = frameInit(init, where);
    let timestamp = opts.timestamp;
    if (timestamp === undefined) {
      if (pixels.timestamp === undefined) {
        throw fail(where, 'timestamp is required.');
      }
      timestamp = pixels.timestamp;
    }
    const format = opts.alpha === 'discard' || pixels.opaque ? 'RGBX' : 'RGBA';
    const res = resourceOfPixels(
      pixels.data,
      pixels.width,
      pixels.height,
      format,
    );
    const base: FrameSlot = {
      what: 'VideoFrame',
      res,
      format,
      codedWidth: res.width,
      codedHeight: res.height,
      visible: { x: 0, y: 0, width: res.width, height: res.height },
      displayWidth: res.width,
      displayHeight: res.height,
      timestamp,
      duration: null,
      colorSpace: { ...SRGB },
      rotation: 0,
      flip: false,
      metadata: {},
    };
    return frameOfFrame(base, { ...opts, timestamp }, where);
  };

  /** WebCodecs 9.4.5, "initialize frame from other frame". */
  const frameOfFrame = (
    other: FrameSlot,
    opts: Any,
    where: string,
  ): FrameSlot => {
    const res = other.res!;
    let format = other.format!;
    if (opts.alpha === 'discard') format = FORMATS[format].opaque;
    const visible = parseRect(
      other.visible!,
      opts.visibleRect,
      other.codedWidth,
      other.codedHeight,
      format,
      where,
    );
    // what the other frame's display size was of its visible rect, at the
    // turn it was shown at
    const otherQuarter = other.rotation === 90 || other.rotation === 270;
    const otherW = otherQuarter ? other.visible!.height : other.visible!.width;
    const otherH = otherQuarter ? other.visible!.width : other.visible!.height;
    const rotation =
      opts.rotation === undefined
        ? other.rotation
        : parseRotation(
            other.flip
              ? other.rotation - opts.rotation
              : other.rotation + opts.rotation,
          );
    const flip =
      opts.flip === undefined ? other.flip : other.flip !== opts.flip;
    let displayWidth: number;
    let displayHeight: number;
    if (opts.display) {
      [displayWidth, displayHeight] = opts.display;
    } else {
      const quarter = rotation === 90 || rotation === 270;
      const widthScale = other.displayWidth / otherW;
      const heightScale = other.displayHeight / otherH;
      const vw = quarter ? visible.height : visible.width;
      const vh = quarter ? visible.width : visible.height;
      displayWidth = Math.round(widthScale * vw);
      displayHeight = Math.round(heightScale * vh);
      if (displayWidth === 0 || displayHeight === 0) {
        throw fail(where, 'The display size rounds to nothing.');
      }
    }
    return {
      what: 'VideoFrame',
      res: format === res.format ? res : { ...res, format },
      format,
      codedWidth: other.codedWidth,
      codedHeight: other.codedHeight,
      visible,
      displayWidth,
      displayHeight,
      timestamp: opts.timestamp ?? other.timestamp,
      duration: opts.duration ?? other.duration,
      colorSpace: { ...other.colorSpace },
      rotation,
      flip,
      metadata: opts.metadata ?? { ...other.metadata },
    };
  };

  /** WebCodecs 9.4.5, "parse VideoFrameCopyToOptions": the layout a copy
   *  comes to, and the format and colour space it is in. */
  const copyOptions = (s: FrameSlot, options: Any, method: string): Any => {
    const where = `Failed to execute '${method}' on 'VideoFrame'`;
    const dict = dictionary(options, where, 'VideoFrameCopyToOptions');
    const colorSpaceIn = dict.colorSpace;
    const colorSpace =
      colorSpaceIn === undefined
        ? 'srgb'
        : enumValue(
            colorSpaceIn,
            ['srgb', 'display-p3'],
            where,
            'colorSpace',
            'PredefinedColorSpace',
          );
    const formatIn = dict.format;
    const format =
      formatIn === undefined
        ? undefined
        : enumValue(
            formatIn,
            PIXEL_FORMATS,
            where,
            'format',
            'VideoPixelFormat',
          );
    const layout = layoutInit(dict.layout, where);
    const rectIn = dict.rect;
    const override =
      rectIn === undefined ? undefined : rectInit(rectIn, where, 'rect');
    frameOpen(s, method);
    const rect = parseRect(
      s.visible!,
      override,
      s.codedWidth,
      s.codedHeight,
      s.format!,
      where,
    );
    let into = s.format!;
    if (format !== undefined && format !== s.format) {
      if (!RGB_FORMATS.includes(format)) {
        throw new DOMException(
          `${where}: Conversion to ${format} is not supported.`,
          'NotSupportedError',
        );
      }
      into = format;
    }
    const combined = computeLayout(rect, into, layout, where);
    return { rect, format: into, colorSpace, combined };
  };

  /** A copy's bytes written: planes as they are, or converted to RGB. */
  const copyInto = (s: FrameSlot, into: Uint8Array, c: Any): void => {
    const res = s.res!;
    if (c.format === res.format && c.colorSpace === 'srgb') {
      c.combined.planes.forEach((plane: PlaneLayout, i: number) => {
        const l = res.layout[i];
        for (let row = 0; row < plane.sourceHeight; row++) {
          const from =
            l.offset +
            (plane.sourceTop + row) * l.stride +
            plane.sourceLeftBytes;
          const width = Math.min(
            plane.sourceWidthBytes,
            l.stride - plane.sourceLeftBytes,
          );
          into.set(
            res.data.subarray(from, from + width),
            plane.destinationOffset + row * plane.destinationStride,
          );
          // an RGBX frame's padding byte is opaque in what it is copied to
          if (FORMATS[res.format].rgb && !FORMATS[res.format].alpha) {
            const at = plane.destinationOffset + row * plane.destinationStride;
            for (let x = 3; x < plane.sourceWidthBytes; x += 4) {
              into[at + x] = 255;
            }
          }
        }
      });
      return;
    }
    const rgba = rgbaOf(res, c.rect, s.colorSpace, true);
    if (c.colorSpace !== 'srgb') convertPixels(rgba, 'srgb', c.colorSpace);
    const plane: PlaneLayout = c.combined.planes[0];
    const w = plane.sourceWidthBytes / 4;
    const bgr = c.format.startsWith('BGR');
    const alpha = FORMATS[c.format].alpha;
    for (let y = 0; y < plane.sourceHeight; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const d = plane.destinationOffset + y * plane.destinationStride + x * 4;
        into[d] = rgba[o + (bgr ? 2 : 0)];
        into[d + 1] = rgba[o + 1];
        into[d + 2] = rgba[o + (bgr ? 0 : 2)];
        into[d + 3] = alpha ? rgba[o + 3] : 255;
      }
    }
  };

  /** A frame's pixels as `drawImage` reads them: its visible rect as RGBA,
   *  scaled to its display size, turned and flipped as it says. */
  const framePixels = (frame: Any): Any => {
    const s: FrameSlot = slotOf(frame, 'VideoFrame');
    if (!s.res) {
      throw new DOMException(
        'The VideoFrame has been closed.',
        'InvalidStateError',
      );
    }
    const v = s.visible!;
    const rgba = rgbaOf(s.res, v, s.colorSpace, true);
    const vw = Math.ceil(v.x + v.width) - v.x;
    const vh = Math.ceil(v.y + v.height) - v.y;
    const quarter = s.rotation === 90 || s.rotation === 270;
    const width = s.displayWidth;
    const height = s.displayHeight;
    // the visible rect stretched to the display size before it turns
    const sw = quarter ? height : width;
    const sh = quarter ? width : height;
    const out = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        // where the display pixel is in the unturned, unflipped picture: a
        // frame is turned clockwise, then mirrored across (WebCodecs 9.4.1)
        const fx = s.flip ? width - 1 - x : x;
        let ux = fx;
        let uy = y;
        if (s.rotation === 90) [ux, uy] = [y, width - 1 - fx];
        else if (s.rotation === 180)
          [ux, uy] = [width - 1 - fx, height - 1 - y];
        else if (s.rotation === 270) [ux, uy] = [height - 1 - y, fx];
        const sx = Math.min(vw - 1, Math.floor(((ux + 0.5) * vw) / sw));
        const sy = Math.min(vh - 1, Math.floor(((uy + 0.5) * vh) / sh));
        const o = (sy * vw + sx) * 4;
        const d = (y * width + x) * 4;
        out[d] = rgba[o];
        out[d + 1] = rgba[o + 1];
        out[d + 2] = rgba[o + 2];
        out[d + 3] = rgba[o + 3];
      }
    }
    return { data: out, width, height };
  };

  class VideoFrame {
    constructor(image: Any = undefined, init: Any = undefined) {
      if (image === INTERNAL) {
        slots.set(this, init);
        return;
      }
      if (arguments.length < 1) {
        throw new TypeError(
          "Failed to construct 'VideoFrame': 1 argument required, but only 0 present.",
        );
      }
      slots.set(
        this,
        isBufferSource(image)
          ? frameOfBuffer(image, init)
          : frameOfImage(image, init),
      );
    }
    get format(): string | null {
      const s = slotOf(this, 'VideoFrame');
      return s.res ? s.format : null;
    }
    get codedWidth(): number {
      const s = slotOf(this, 'VideoFrame');
      return s.res ? s.codedWidth : 0;
    }
    get codedHeight(): number {
      const s = slotOf(this, 'VideoFrame');
      return s.res ? s.codedHeight : 0;
    }
    get codedRect(): Any {
      const s = slotOf(this, 'VideoFrame');
      return s.res
        ? rectOf({ x: 0, y: 0, width: s.codedWidth, height: s.codedHeight })
        : null;
    }
    get visibleRect(): Any {
      const s = slotOf(this, 'VideoFrame');
      return s.res ? rectOf(s.visible) : null;
    }
    get rotation(): number {
      const s = slotOf(this, 'VideoFrame');
      return s.res ? s.rotation : 0;
    }
    get flip(): boolean {
      const s = slotOf(this, 'VideoFrame');
      return s.res ? s.flip : false;
    }
    get displayWidth(): number {
      const s = slotOf(this, 'VideoFrame');
      return s.res ? s.displayWidth : 0;
    }
    get displayHeight(): number {
      const s = slotOf(this, 'VideoFrame');
      return s.res ? s.displayHeight : 0;
    }
    get duration(): number | null {
      return slotOf(this, 'VideoFrame').duration;
    }
    get timestamp(): number {
      return slotOf(this, 'VideoFrame').timestamp;
    }
    get colorSpace(): Any {
      const s = slotOf(this, 'VideoFrame');
      return colorSpaceOf(s.res ? s.colorSpace : NO_COLOR);
    }
    metadata(): Any {
      const s = slotOf(this, 'VideoFrame');
      frameOpen(s, 'metadata');
      return { ...s.metadata };
    }
    allocationSize(options: Any = undefined): number {
      const s = slotOf(this, 'VideoFrame');
      return copyOptions(s, options, 'allocationSize').combined.size;
    }
    copyTo(destination: Any, options: Any = undefined): Promise<Any> {
      try {
        const s = slotOf(this, 'VideoFrame');
        const where = "Failed to execute 'copyTo' on 'VideoFrame'";
        if (arguments.length < 1) {
          throw new TypeError(
            `${where}: 1 argument required, but only 0 present.`,
          );
        }
        const into = bytesOf(destination);
        if (!into) {
          throw fail(
            where,
            "The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.",
          );
        }
        const c = copyOptions(s, options, 'copyTo');
        if (into.byteLength < c.combined.size) {
          throw fail(where, 'destination is not large enough.');
        }
        copyInto(s, into, c);
        return Promise.resolve(
          c.combined.planes.map((p: PlaneLayout) => ({
            offset: p.destinationOffset,
            stride: p.destinationStride,
          })),
        );
      } catch (error) {
        return Promise.reject(error);
      }
    }
    clone(): Any {
      const s = slotOf(this, 'VideoFrame');
      frameOpen(s, 'clone');
      return makeFrame({
        ...s,
        colorSpace: { ...s.colorSpace },
        metadata: { ...s.metadata },
      });
    }
    close(): void {
      const s = slotOf(this, 'VideoFrame');
      s.res = null;
    }
  }
  webIdl(VideoFrame, 'VideoFrame');

  // --- what installDom reaches them by ---------------------------------------

  const kindOf = (v: Any): string | null => {
    const s = isObject(v) ? slots.get(v) : undefined;
    return s ? s.what : null;
  };
  const cloneError = (what: string): Any =>
    new DOMException(`A closed ${what} could not be cloned.`, 'DataCloneError');

  return {
    interfaces: {
      VideoColorSpace,
      EncodedVideoChunk,
      EncodedAudioChunk,
      AudioData,
      VideoFrame,
    },
    isFrame: (v: Any) => kindOf(v) === 'VideoFrame',
    transferable: (v: Any) => {
      const kind = kindOf(v);
      return kind === 'VideoFrame' || kind === 'AudioData';
    },
    closed: (v: Any) => {
      const s = isObject(v) ? slots.get(v) : undefined;
      if (!s) return false;
      return s.what === 'VideoFrame' ? !s.res : !!s.closed;
    },
    close: (v: Any) => {
      const s = isObject(v) ? slots.get(v) : undefined;
      if (!s) return;
      if (s.what === 'VideoFrame') s.res = null;
      else if (s.what === 'AudioData') s.closed = true;
    },
    transferList,
    detachAll,
    serializable: (v: Any) => {
      const kind = kindOf(v);
      return (
        kind === 'VideoFrame' ||
        kind === 'AudioData' ||
        kind === 'EncodedVideoChunk' ||
        kind === 'EncodedAudioChunk'
      );
    },
    clone: (v: Any) => {
      const s = slots.get(v);
      switch (s.what) {
        case 'VideoFrame':
          if (!s.res) throw cloneError('VideoFrame');
          return makeFrame({
            ...s,
            colorSpace: { ...s.colorSpace },
            metadata: { ...s.metadata },
          });
        case 'AudioData':
          if (s.closed) throw cloneError('AudioData');
          return new (AudioData as Any)(INTERNAL, { ...s });
        case 'EncodedVideoChunk':
          return new (EncodedVideoChunk as Any)(INTERNAL, { ...s });
        default:
          return new (EncodedAudioChunk as Any)(INTERNAL, { ...s });
      }
    },
    partsOf: (v: Any) => {
      const s = slots.get(v);
      switch (s.what) {
        case 'VideoFrame':
          if (!s.res) throw cloneError('VideoFrame');
          return {
            what: s.what,
            format: s.format,
            codedWidth: s.codedWidth,
            codedHeight: s.codedHeight,
            visible: { ...s.visible },
            displayWidth: s.displayWidth,
            displayHeight: s.displayHeight,
            timestamp: s.timestamp,
            duration: s.duration,
            colorSpace: { ...s.colorSpace },
            rotation: s.rotation,
            flip: s.flip,
            metadata: { ...s.metadata },
            resFormat: s.res.format,
            resWidth: s.res.width,
            resHeight: s.res.height,
            layout: s.res.layout.map((l: Layout) => ({ ...l })),
            data: s.res.data,
          };
        case 'AudioData':
          if (s.closed) throw cloneError('AudioData');
          return {
            what: s.what,
            format: s.format,
            sampleRate: s.sampleRate,
            numberOfFrames: s.numberOfFrames,
            numberOfChannels: s.numberOfChannels,
            timestamp: s.timestamp,
            data: s.data,
          };
        default:
          return {
            what: s.what,
            type: s.type,
            timestamp: s.timestamp,
            duration: s.duration,
            data: s.data,
          };
      }
    },
    make: (p: Any) => {
      const data =
        p.data instanceof Uint8Array ? p.data : new Uint8Array(p.data ?? 0);
      switch (p.what) {
        case 'VideoFrame':
          return makeFrame({
            what: 'VideoFrame',
            res: {
              format: String(p.resFormat),
              width: Number(p.resWidth),
              height: Number(p.resHeight),
              data,
              layout: (p.layout as Layout[]).map((l) => ({
                offset: Number(l.offset),
                stride: Number(l.stride),
              })),
            },
            format: String(p.format),
            codedWidth: Number(p.codedWidth),
            codedHeight: Number(p.codedHeight),
            visible: { ...p.visible },
            displayWidth: Number(p.displayWidth),
            displayHeight: Number(p.displayHeight),
            timestamp: Number(p.timestamp),
            duration: p.duration === null ? null : Number(p.duration),
            colorSpace: { ...p.colorSpace },
            rotation: Number(p.rotation),
            flip: !!p.flip,
            metadata: { ...p.metadata },
          });
        case 'AudioData':
          return new (AudioData as Any)(INTERNAL, {
            what: 'AudioData',
            format: String(p.format),
            sampleRate: Number(p.sampleRate),
            numberOfFrames: Number(p.numberOfFrames),
            numberOfChannels: Number(p.numberOfChannels),
            timestamp: Number(p.timestamp),
            data,
            closed: false,
          });
        case 'EncodedVideoChunk':
          return new (EncodedVideoChunk as Any)(INTERNAL, {
            what: p.what,
            type: String(p.type),
            timestamp: Number(p.timestamp),
            duration: p.duration === null ? null : Number(p.duration),
            data,
          });
        default:
          return new (EncodedAudioChunk as Any)(INTERNAL, {
            what: 'EncodedAudioChunk',
            type: String(p.type),
            timestamp: Number(p.timestamp),
            duration: p.duration === null ? null : Number(p.duration),
            data,
          });
      }
    },
    framePixels,
  };
}
