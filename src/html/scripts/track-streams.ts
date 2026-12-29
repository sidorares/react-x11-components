// MediaStreamTrack Insertable Media Processing using Streams, as a page's
// scripts and its dedicated workers see it: `MediaStreamTrackProcessor`,
// whose `readable` is a track's frames, and `VideoTrackGenerator`, whose
// `writable` makes a track of frames. `MediaStreamTrackGenerator` is Chrome's
// from before the specification, a track that has its `writable` itself, of
// sound as well as of video, and Chrome has it and the processor in a window
// too, which is where pages that blur a background look for them.
//
// **This function is source text**, as `installDom` is (`dom.ts`): the
// engine hands it to the context through `Function.prototype.toString()`,
// so it closes over nothing.
//
// The frames are the host's (`track-frames.ts`): a track is read, and a
// frame written, by its source's number, through `mediastream.ts`. Nothing
// is read of a track before a processor of it is made, and no frame crosses
// for a generator nobody reads.

/** What `installDom` hands this. */
export interface TrackStreamsDeps {
  DOMException: unknown;
  /** The streams' own operations (`StreamsInternals`), past a page's. */
  streams: unknown;
  /** WebCodecs' (`WebCodecsInternals`), read as a frame is. */
  codecs(): unknown;
  /** Media Capture's (`MediaStreamsInternals`), and `MediaStreamTrack`. */
  media: unknown;
  MediaStreamTrack: unknown;
  bytesOfBase64(text: string): Uint8Array;
  base64OfBytes(bytes: Uint8Array): string;
}

/** What `mediastream.ts` makes of a frame as it crosses. */
export interface TrackFrameCodec {
  /** A frame the host told, as a `VideoFrame` or an `AudioData`. */
  decode(text: string): unknown;
  /** One as the host takes it. */
  encode(value: unknown): string;
  clone(value: unknown): unknown;
  close(value: unknown): void;
}

export function installTrackStreams(deps: TrackStreamsDeps): {
  interfaces: Record<string, unknown>;
  codec: TrackFrameCodec;
} {
  'use strict';
  type Any = any;
  const D: Any = deps;
  const DOMException: Any = D.DOMException;
  const streams: Any = D.streams;
  const media: Any = D.media;
  const MediaStreamTrack: Any = D.MediaStreamTrack;
  const codecs: Any = D.codecs;

  const slots = new WeakMap<object, Any>();
  const slotOf = (self: Any, what: string): Any => {
    const s =
      self !== null && typeof self === 'object' ? slots.get(self) : undefined;
    if (!s || !s[what]) throw new TypeError('Illegal invocation');
    return s;
  };

  // --- frames as they cross --------------------------------------------------

  const SPACES: Record<string, string[]> = {
    bt709: ['bt709', 'bt709', 'bt709'],
    bt601: ['smpte170m', 'smpte170m', 'smpte170m'],
    bt2020: ['bt2020', 'bt709', 'bt2020-ncl'],
  };
  const decode = (text: string): Any => {
    const bar = text.lastIndexOf('|');
    const head = JSON.parse(text.slice(0, bar));
    const data = D.bytesOfBase64(text.slice(bar + 1));
    if (head.audio) {
      return codecs().make({
        what: 'AudioData',
        format: 'f32-planar',
        sampleRate: head.sampleRate,
        numberOfFrames: head.frames,
        numberOfChannels: head.channels,
        timestamp: head.timestamp,
        data,
      });
    }
    const { format, width, height } = head;
    const rgb = format === 'BGRA';
    const space = SPACES[head.colour] ?? SPACES.bt601;
    return codecs().make({
      what: 'VideoFrame',
      resFormat: format,
      resWidth: width,
      resHeight: height,
      layout: head.layout,
      data,
      format,
      codedWidth: width,
      codedHeight: height,
      visible: { x: 0, y: 0, width, height },
      displayWidth: width,
      displayHeight: height,
      timestamp: head.timestamp,
      duration: null,
      colorSpace: rgb
        ? {
            primaries: 'bt709',
            transfer: 'iec61966-2-1',
            matrix: 'rgb',
            fullRange: true,
          }
        : {
            primaries: space[0],
            transfer: space[1],
            matrix: space[2],
            fullRange: head.range === 'full',
          },
      rotation: 0,
      flip: false,
      metadata: {},
    });
  };

  /** The formats a frame crosses in as it is: any other is drawn first. */
  const PLAIN: Record<string, string> = {
    I420: 'I420',
    NV12: 'NV12',
    BGRA: 'BGRA',
    BGRX: 'BGRA',
    RGBA: 'RGBA',
    RGBX: 'RGBA',
  };
  const encode = (value: Any): string => {
    const text = (head: Any, bytes: Uint8Array): string =>
      `${JSON.stringify(head)}|${D.base64OfBytes(bytes)}`;
    const c = codecs();
    if (!c.isFrame(value)) {
      const p = c.partsOf(value);
      const channels: number = p.numberOfChannels;
      const frames: number = p.numberOfFrames;
      const all = new Float32Array(frames * channels);
      for (let i = 0; i < channels; i++) {
        value.copyTo(all.subarray(i * frames, (i + 1) * frames), {
          planeIndex: i,
          format: 'f32-planar',
        });
      }
      return text(
        {
          audio: true,
          sampleRate: p.sampleRate,
          frames,
          channels,
          timestamp: p.timestamp,
        },
        new Uint8Array(all.buffer),
      );
    }
    const p = c.partsOf(value);
    const format = PLAIN[p.resFormat];
    const whole =
      p.visible.x === 0 &&
      p.visible.y === 0 &&
      p.visible.width === p.resWidth &&
      p.visible.height === p.resHeight &&
      p.displayWidth === p.resWidth &&
      p.displayHeight === p.resHeight &&
      !p.rotation &&
      !p.flip;
    if (format && whole) {
      const matrix = p.colorSpace.matrix;
      return text(
        {
          format,
          width: p.resWidth,
          height: p.resHeight,
          layout: p.layout,
          colour:
            matrix === 'bt709'
              ? 'bt709'
              : matrix === 'bt2020-ncl'
                ? 'bt2020'
                : 'bt601',
          range: p.colorSpace.fullRange ? 'full' : 'video',
          timestamp: p.timestamp,
        },
        p.data,
      );
    }
    const drawn = c.framePixels(value);
    return text(
      {
        format: 'RGBA',
        width: drawn.width,
        height: drawn.height,
        layout: [{ offset: 0, stride: drawn.width * 4 }],
        timestamp: p.timestamp,
      },
      new Uint8Array(
        drawn.data.buffer,
        drawn.data.byteOffset,
        drawn.data.byteLength,
      ),
    );
  };
  const codec: TrackFrameCodec = {
    decode,
    encode,
    clone: (v) => codecs().clone(v),
    close: (v) => codecs().close(v),
  };

  // --- the processor ---------------------------------------------------------

  /** How many frames a processor holds that nobody has read, where the page
   *  says nothing: the newest picture, and a tenth of a second or so of
   *  sound. */
  const HELD: Record<string, number> = { video: 1, audio: 10 };

  class MediaStreamTrackProcessor {
    constructor(init: Any) {
      const where = "Failed to construct 'MediaStreamTrackProcessor'";
      if (arguments.length < 1) {
        throw new TypeError(
          `${where}: 1 argument required, but only 0 present.`,
        );
      }
      if (init !== undefined && init !== null && Object(init) !== init) {
        throw new TypeError(
          `${where}: The provided value is not of type 'MediaStreamTrackProcessorInit'.`,
        );
      }
      const most = init?.maxBufferSize;
      let size = 0;
      if (most !== undefined) {
        const n = Number(most);
        size = Math.trunc(n);
        if (!Number.isFinite(n) || size < 0 || size > 65535) {
          throw new TypeError(
            `${where}: Failed to read the 'maxBufferSize' property from 'MediaStreamTrackProcessorInit': Value is outside the 'unsigned short' value range.`,
          );
        }
      }
      const track = init?.track;
      if (!media.isTrack(track)) {
        throw new TypeError(
          `${where}: Failed to read the 'track' property from 'MediaStreamTrackProcessorInit': ${track === undefined ? 'Required member is undefined.' : "Failed to convert value to 'MediaStreamTrack'."}`,
        );
      }
      if (media.output(track) === 'ended') {
        throw new DOMException(
          `${where}: The input track has ended.`,
          'InvalidStateError',
        );
      }
      const kind = media.kindOf(track);
      const s: Any = {
        processor: true,
        readable: null,
        total: 0,
        discarded: 0,
        max: Math.max(1, size || HELD[kind]),
        held: [],
        /** Whether a read waits. */
        asked: false,
        done: false,
      };
      const quit = (): void => {
        if (s.done) return;
        s.done = true;
        unread();
        unwatch();
        for (const value of s.held) codec.close(value);
        s.held = [];
      };
      s.readable = streams.readable(
        () => undefined,
        () => {
          if (s.held.length) controller.enqueue(s.held.shift());
          else s.asked = true;
          return Promise.resolve();
        },
        () => {
          quit();
          return Promise.resolve();
        },
        0,
      );
      const controller = streams.controllerOf(s.readable);
      const unread = media.readFrames(track, (value: Any) => {
        // a track turned off gives a processor nothing
        if (s.done || media.output(track) !== 'enabled') {
          codec.close(value);
          return;
        }
        s.total += 1;
        if (s.asked) {
          s.asked = false;
          controller.enqueue(value);
          return;
        }
        s.held.push(value);
        if (s.held.length > s.max) {
          codec.close(s.held.shift());
          s.discarded += 1;
        }
      });
      const unwatch = media.watchOutput(track, () => {
        if (media.output(track) !== 'ended' || s.done) return;
        quit();
        controller.close();
      });
      slots.set(this, s);
    }
    get readable(): Any {
      return slotOf(this, 'processor').readable;
    }
    get discardedFrames(): number {
      return slotOf(this, 'processor').discarded;
    }
    get totalFrames(): number {
      return slotOf(this, 'processor').total;
    }
  }

  // --- the generators --------------------------------------------------------

  /** The stream a page writes a track's frames to: each is the track's from
   *  then on, and closed; one of another kind is a `TypeError`. It closes
   *  once the track, and every clone of it, has stopped. */
  const writableOf = (track: Any, kind: string, muted: () => boolean): Any => {
    const writable = streams.writable(
      () => undefined,
      (value: Any) => {
        const c = codecs();
        const right =
          !!c &&
          c.transferable(value) &&
          c.isFrame(value) === (kind === 'video');
        if (!right || c.closed(value)) {
          return Promise.reject(
            new TypeError(
              right
                ? 'The frame is closed.'
                : `The value written is not ${kind === 'video' ? 'a VideoFrame' : 'an AudioData'}.`,
            ),
          );
        }
        if (!muted()) media.writeFrame(track, value);
        c.close(value);
        return Promise.resolve();
      },
      () => {
        media.endPushed(track);
        return Promise.resolve();
      },
      () => {
        media.endPushed(track);
        return Promise.resolve();
      },
    );
    media.onGone(track, () => streams.closeWritable(writable));
    return writable;
  };

  class VideoTrackGenerator {
    constructor() {
      const track = media.pushTrack('video');
      const s: Any = { generator: true, track, muted: false, writable: null };
      s.writable = writableOf(track, 'video', () => s.muted);
      slots.set(this, s);
    }
    get writable(): Any {
      return slotOf(this, 'generator').writable;
    }
    get muted(): boolean {
      return slotOf(this, 'generator').muted;
    }
    set muted(value: boolean) {
      const s = slotOf(this, 'generator');
      if (s.muted === !!value) return;
      s.muted = !!value;
      media.mutePushed(s.track, s.muted);
    }
    get track(): Any {
      return slotOf(this, 'generator').track;
    }
  }

  class MediaStreamTrackGenerator extends MediaStreamTrack {
    constructor(init: Any) {
      const where = "Failed to construct 'MediaStreamTrackGenerator'";
      const kind = init !== null && typeof init === 'object' ? init.kind : init;
      if (init === undefined || kind === undefined) {
        throw new TypeError(`${where}: the track's kind is required.`);
      }
      const value = String(kind);
      if (value !== 'audio' && value !== 'video') {
        throw new TypeError(
          `${where}: '${value}' is not a kind of track: 'audio' or 'video'.`,
        );
      }
      super(media.token);
      media.pushTrack(value, this);
      slots.set(this, {
        chrome: true,
        writable: writableOf(this, value, () => false),
      });
    }
    get writable(): Any {
      return slotOf(this, 'chrome').writable;
    }
  }

  const interfaces: Record<string, Any> = {
    MediaStreamTrackProcessor,
    VideoTrackGenerator,
    MediaStreamTrackGenerator,
  };
  for (const name of Object.keys(interfaces)) {
    const proto = interfaces[name].prototype;
    for (const key of Object.getOwnPropertyNames(proto)) {
      if (key === 'constructor') continue;
      const d = Object.getOwnPropertyDescriptor(proto, key)!;
      Object.defineProperty(proto, key, { ...d, enumerable: true });
    }
    Object.defineProperty(proto, Symbol.toStringTag, {
      value: name,
      configurable: true,
    });
  }
  return { interfaces, codec };
}
