// The host's half of a page's WebCodecs codecs (`webcodecs-codecs.ts`): what
// the specification does "in parallel". A codec is opened under the number
// the page's realm gave it, its inputs decoded one after another as they are
// asked for, and what each comes to told back through `__codec`, by the
// number of the ask, as primitives and base64, which is all that crosses.
//
// The coding is libav.js's, on the codecs' thread a page's peer connections
// code on (`media-codecs.ts`): a WebCodecs codec is opened there with its
// configuration where a call's is opened with its name. What a page's
// `VideoEncoder` is handed is made a picture here (`encoder-picture.ts`),
// since the page's realm is no place for a loop over every pixel.
//
// H.264 and H.265 are the platform's (`platform-webcodecs.ts`), which are the
// app's and so the page process's: a worker's host has none, and every op of
// such a codec goes to its page's process whole, whose `PageCodecs` answers
// the worker's realm by the same numbers.

import {
  holdCodecThread,
  libavAvailable,
  webAudioDecoder,
  webAudioEncoder,
  webVideoDecoder,
  webVideoEncoder,
} from '../media-codecs.js';
import type {
  WebAudioChunk,
  WebAudioConfig,
  WebAudioEncoderConfig,
  WebAudioOutput,
  WebVideoChunk,
  WebVideoCodec,
  WebVideoConfig,
  WebVideoEncoderConfig,
  WebVideoOutput,
} from '../media-codecs.js';
import {
  PlatformWebVideoDecoder,
  PlatformWebVideoEncoder,
  platformDecodes,
  platformEncodes,
} from '../platform-webcodecs.js';
import type {
  ColourNames,
  PlatformChunk,
  PlatformDecoderConfig,
  PlatformEncoderConfig,
  PlatformPictureOutput,
} from '../platform-webcodecs.js';
import { encoderPicture } from './encoder-picture.js';
import type { EncoderPictureSource } from './encoder-picture.js';
import type { BufferClass } from './platform.js';

declare const Buffer: BufferClass;
declare const setTimeout: (
  fn: () => void,
  ms: number,
) => { unref?(): void } | number;
declare const clearTimeout: (id: unknown) => void;

/** How long a page's codecs hold the codecs' thread once its last codec has
 *  closed, for the next it makes. */
const LINGER_MS = 3000;

/** How what the host tells reaches the page's realm. */
type Tell = (id: number, kind: string, said: unknown) => void;

/** An op of a platform codec's, for a worker's page's process to do. */
export type CodecRelay = [what: string, a: number, b: unknown, c: unknown];

const base64Of = (bytes: Uint8Array): string =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
    'base64',
  );
const bytesOf = (text: string): Uint8Array => Buffer.from(text, 'base64');

/** Any codec the host opens for a page: what it codes comes back as
 *  outputs the realm reads. A decoder decodes and an encoder encodes. */
interface HostCodec {
  /** Why it would not open, or nothing; or an encoder's description. */
  open(): Promise<string | Uint8Array | null>;
  decode?(data: Uint8Array): Promise<unknown[]>;
  flush(): Promise<unknown[]>;
  close(): void;
}

/** A video encoder and an audio encoder, as the host hands them input. */
interface HostVideoEncoder extends HostCodec {
  encode(
    picture: Uint8Array,
    key: boolean,
    index: number,
    quantizer?: number,
  ): Promise<unknown[]>;
}
interface HostAudioEncoder extends HostCodec {
  encode(samples: Float32Array, frames: number): Promise<unknown[]>;
}

/** The rates libopus codes at: any other is resampled to its highest. */
const OPUS_RATES = [8000, 12000, 16000, 24000, 48000];
/** The packet lengths libopus makes, in milliseconds. */
const OPUS_FRAMES = [2.5, 5, 10, 20, 40, 60, 80, 100, 120];

/** The largest picture an encoder is opened at: 8K either way, and no more
 *  of it than 8K at its widest, since each picture is made here. */
const LARGEST = 8192;
const LARGEST_AREA = 8192 * 4352;

/** What a page's config says, read with no trust: the realm's JSON is a
 *  page's to forge, so what the host opens a codec with is checked again
 *  here, and anything else is no codec. */
type Opened =
  | { kind: 'audio-decoder'; config: WebAudioConfig }
  | { kind: 'video-decoder'; config: WebVideoConfig }
  | { kind: 'video-encoder'; config: WebVideoEncoderConfig }
  | { kind: 'platform-decoder'; config: PlatformDecoderConfig }
  | { kind: 'platform-encoder'; config: PlatformEncoderConfig }
  | { kind: 'audio-encoder'; config: WebAudioEncoderConfig };

/** A video codec that is libav.js's to code. */
const isLibAVVideo = (codec: unknown): codec is WebVideoCodec =>
  codec === 'vp8' || codec === 'vp9' || codec === 'av1';

const whole = (v: unknown, least: number, most: number): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n >= least && n <= most ? n : null;
};

/** Whether a config the realm sent is of a codec that is the platform's. */
const isPlatforms = (text: string): boolean => {
  try {
    const c = JSON.parse(text) as Record<string, unknown>;
    return c.codec === 'h264' || c.codec === 'hevc';
  } catch {
    return false;
  }
};

/** A platform codec's config, read as the rest are. */
function platformConfigOf(
  c: Record<string, unknown>,
  codec: 'h264' | 'hevc',
): Opened | null {
  const string = String(c.string);
  if (c.kind === 'video-decoder') {
    return {
      kind: 'platform-decoder',
      config: {
        codec,
        string,
        description:
          typeof c.description === 'string' ? bytesOf(c.description) : null,
        lowDelay: c.lowDelay === true,
      },
    };
  }
  if (c.kind !== 'video-encoder') return null;
  const width = whole(c.width, 1, LARGEST);
  const height = whole(c.height, 1, LARGEST);
  const bitrate = whole(c.bitrate, 1, 1e9);
  const framerate = Number(c.framerate);
  if (
    width === null ||
    height === null ||
    bitrate === null ||
    width * height > LARGEST_AREA ||
    !(framerate > 0 && framerate <= 1000)
  ) {
    return null;
  }
  return {
    kind: 'platform-encoder',
    config: {
      codec,
      string,
      annexB: c.annexB === true,
      width,
      height,
      bitrate,
      framerate,
    },
  };
}

/** A colour space the realm named, as an encoder writes it. */
function colourOf(v: unknown): ColourNames | null {
  if (!v || typeof v !== 'object') return null;
  const c = v as Record<string, unknown>;
  const name = (n: unknown) => (typeof n === 'string' ? n : null);
  return {
    primaries: name(c.primaries),
    transfer: name(c.transfer),
    matrix: name(c.matrix),
    fullRange: c.fullRange === true,
  };
}

function configOf(text: string): Opened | null {
  let c: Record<string, unknown>;
  try {
    c = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (c.codec === 'h264' || c.codec === 'hevc') {
    return platformConfigOf(c, c.codec);
  }
  if (c.kind === 'video-decoder') {
    return isLibAVVideo(c.codec)
      ? { kind: 'video-decoder', config: { codec: c.codec } }
      : null;
  }
  if (c.kind === 'video-encoder') {
    if (!isLibAVVideo(c.codec)) return null;
    const width = whole(c.width, 1, LARGEST);
    const height = whole(c.height, 1, LARGEST);
    const bitrate = whole(c.bitrate, 1, 1e9);
    const framerate = Number(c.framerate);
    const layers = whole(c.layers, 1, 3);
    if (
      width === null ||
      height === null ||
      bitrate === null ||
      layers === null ||
      (c.codec === 'av1' && layers > 1) ||
      width * height > LARGEST_AREA ||
      !(framerate > 0 && framerate <= 1000)
    ) {
      return null;
    }
    return {
      kind: 'video-encoder',
      config: {
        codec: c.codec,
        width,
        height,
        bitrate,
        framerate,
        layers,
        quantizer: c.quantizer === true && c.codec !== 'vp8' && layers === 1,
      },
    };
  }
  if (c.kind === 'audio-encoder') {
    if (c.codec !== 'opus') return null;
    const inputRate = whole(c.sampleRate, 3000, 384000);
    const channels = whole(c.channels, 1, 255);
    const bitrate = whole(c.bitrate, 500, 510000 * 255);
    const complexity = whole(c.complexity, 0, 10);
    const packetLoss = whole(c.packetLoss, 0, 100);
    const frameMs = Number(c.frameMs);
    const group = whole(c.group, 1, 48);
    const application = String(c.application);
    if (
      inputRate === null ||
      channels === null ||
      bitrate === null ||
      complexity === null ||
      packetLoss === null ||
      !OPUS_FRAMES.includes(frameMs) ||
      group === null ||
      frameMs * group > 120 ||
      !['voip', 'audio', 'lowdelay'].includes(application)
    ) {
      return null;
    }
    return {
      kind: 'audio-encoder',
      config: {
        codec: 'opus',
        inputRate,
        sampleRate: OPUS_RATES.includes(inputRate) ? inputRate : 48000,
        channels,
        bitrate,
        frameMs,
        group,
        application: application as WebAudioEncoderConfig['application'],
        constant: c.constant === true,
        complexity,
        packetLoss,
        fec: c.fec === true,
        dtx: c.dtx === true,
      },
    };
  }
  if (c.kind !== 'audio-decoder') return null;
  if (c.codec !== 'opus' && c.codec !== 'flac') return null;
  const sampleRate = Number(c.sampleRate);
  const numberOfChannels = Number(c.numberOfChannels);
  if (
    !Number.isInteger(sampleRate) ||
    sampleRate <= 0 ||
    sampleRate > 768000 ||
    !Number.isInteger(numberOfChannels) ||
    numberOfChannels <= 0 ||
    numberOfChannels > 255
  ) {
    return null;
  }
  return {
    kind: 'audio-decoder',
    config: {
      codec: c.codec,
      sampleRate,
      numberOfChannels,
      description:
        typeof c.description === 'string' ? bytesOf(c.description) : null,
    },
  };
}

/** What an output is as the realm reads it. */
function outputOf(kind: Opened['kind'], out: unknown, run: number): unknown {
  if (kind === 'audio-encoder') {
    const chunk = out as WebAudioChunk;
    return {
      run,
      data: base64Of(chunk.data),
      index: chunk.index,
      count: chunk.count,
    };
  }
  if (kind === 'video-encoder' || kind === 'platform-encoder') {
    const chunk = out as WebVideoChunk & Partial<PlatformChunk>;
    return {
      run,
      data: base64Of(chunk.data),
      key: chunk.key,
      layer: chunk.layer,
      index: chunk.index,
      ...(chunk.description && { description: base64Of(chunk.description) }),
    };
  }
  if (kind === 'video-decoder' || kind === 'platform-decoder') {
    const picture = out as WebVideoOutput & Partial<PlatformPictureOutput>;
    return {
      run,
      index: picture.index,
      colour: picture.colour,
      format: picture.format,
      width: picture.width,
      height: picture.height,
      layout: picture.layout,
      data: base64Of(picture.data),
    };
  }
  const audio = out as WebAudioOutput;
  return {
    run,
    sampleRate: audio.sampleRate,
    planes: audio.planes.map((p) =>
      base64Of(new Uint8Array(p.buffer, p.byteOffset, p.byteLength)),
    ),
  };
}

export class PageCodecs {
  /** Each codec the page has, by its number, and the work it is doing, one
   *  thing after another. */
  private readonly _codecs = new Map<
    number,
    {
      opened: Opened;
      codec: Promise<HostCodec | null>;
      work: Promise<unknown>;
    }
  >();
  private _disposed = false;
  /** The codecs' thread, held while the page has a codec and a while
   *  after (`holdCodecThread`). */
  private _held: (() => void) | null = null;
  private _linger: unknown = null;

  /** The platform codecs opened in the page's process, by their numbers. */
  private readonly _elsewhere = new Set<number>();

  /** `_relay` does a platform codec's ops elsewhere: a worker's. */
  constructor(
    private readonly _tell: Tell,
    private readonly _relay?: (op: CodecRelay) => void,
  ) {}

  /** Whether an op is a platform codec's that is not this process's to do,
   *  and was sent on. */
  private _sentOn(what: string, id: number, b: unknown, c: unknown): boolean {
    if (!this._relay) return false;
    if (what === 'open' && isPlatforms(String(b))) this._elsewhere.add(id);
    const theirs =
      what === 'supports' ? isPlatforms(String(b)) : this._elsewhere.has(id);
    if (!theirs) return false;
    if (what === 'close') this._elsewhere.delete(id);
    this._relay([what, id, b ?? null, c ?? null]);
    return true;
  }

  private _holdThread(): void {
    if (this._linger !== null) clearTimeout(this._linger);
    this._linger = null;
    this._held ??= holdCodecThread();
  }

  private _letThreadGo(now: boolean): void {
    if (this._linger !== null) clearTimeout(this._linger);
    this._linger = null;
    if (!this._held) return;
    if (now) {
      this._held();
      this._held = null;
      return;
    }
    const timer = setTimeout(() => {
      this._linger = null;
      this._held?.();
      this._held = null;
    }, LINGER_MS);
    if (typeof timer === 'object') timer.unref?.();
    this._linger = timer;
  }

  /** The `codec` op. */
  op(what: string, a: unknown, b: unknown, c: unknown): null {
    const id = Number(a);
    if (this._sentOn(what, id, b, c)) return null;
    switch (what) {
      case 'supports':
        void this._supports(id, String(b));
        return null;
      case 'open':
        this._open(id, String(b));
        return null;
      case 'decode':
        this._queue(id, Number(b), (codec, opened) => {
          if (opened.kind === 'platform-decoder') {
            const said = JSON.parse(String(c)) as Record<string, unknown>;
            return (codec as unknown as PlatformWebVideoDecoder).decode(
              bytesOf(String(said.data ?? '')),
              said.key === true,
              Number(said.time) || 0,
              Number(b),
            );
          }
          if (!codec.decode) throw new Error('Not a decoder.');
          return codec.decode(bytesOf(String(c)));
        });
        return null;
      case 'encode':
        this._queue(id, Number(b), (codec, opened) =>
          this._encode(codec, opened, String(c)),
        );
        return null;
      case 'flush':
        this._queue(id, Number(b), (codec) => codec.flush());
        return null;
      case 'close':
        this._close(id);
        return null;
      default:
        return null;
    }
  }

  private async _supports(ask: number, text: string): Promise<void> {
    let supported = false;
    try {
      const c = JSON.parse(text) as Record<string, unknown>;
      const theirs = isPlatforms(text) ? configOf(text) : null;
      if (theirs?.kind === 'platform-decoder') {
        const { codec, string } = theirs.config;
        supported = platformDecodes(codec, string);
      } else if (theirs?.kind === 'platform-encoder') {
        supported = platformEncodes(theirs.config);
      } else if (
        (c.kind === 'audio-decoder' &&
          (c.codec === 'opus' || c.codec === 'flac')) ||
        ((c.kind === 'video-decoder' || c.kind === 'video-encoder') &&
          isLibAVVideo(c.codec)) ||
        (c.kind === 'audio-encoder' && c.codec === 'opus')
      ) {
        supported = await libavAvailable(
          c.codec === 'av1' ? 'av1-opus' : 'webm-vp9',
        );
      }
    } catch {}
    if (!this._disposed) this._tell(ask, 'answer', supported);
  }

  private _open(id: number, text: string): void {
    const opened = configOf(text);
    if (!opened || this._codecs.has(id)) {
      this._tell(id, 'refused', {
        name: 'NotSupportedError',
        message: 'Unsupported configuration.',
      });
      return;
    }
    let codec: Promise<HostCodec | null>;
    if (opened.kind === 'platform-decoder') {
      codec = Promise.resolve(
        new PlatformWebVideoDecoder(opened.config) as unknown as HostCodec,
      );
    } else if (opened.kind === 'platform-encoder') {
      codec = Promise.resolve(
        new PlatformWebVideoEncoder(opened.config) as unknown as HostCodec,
      );
    } else {
      this._holdThread();
      codec =
        opened.kind === 'audio-encoder'
          ? webAudioEncoder(opened.config)
          : opened.kind === 'video-encoder'
            ? webVideoEncoder(opened.config)
            : opened.kind === 'video-decoder'
              ? webVideoDecoder(opened.config)
              : webAudioDecoder(opened.config);
    }
    const ready = codec.then(async (made) =>
      made ? made.open() : 'libav.js is not installed.',
    );
    this._codecs.set(id, { opened, codec, work: ready });
    void ready.then((result) => {
      if (this._disposed || !this._codecs.has(id)) return;
      if (typeof result === 'string') {
        this._close(id);
        this._tell(id, 'refused', {
          name: 'NotSupportedError',
          message: result,
        });
        return;
      }
      // an encoder says how its output is decoded as it opens
      this._tell(
        id,
        'opened',
        result instanceof Uint8Array && result.byteLength
          ? { description: base64Of(result) }
          : null,
      );
    });
  }

  /** One thing a codec is asked to code, after what it was asked before. */
  private _queue(
    id: number,
    run: number,
    work: (codec: HostCodec, opened: Opened) => Promise<unknown[]>,
  ): void {
    const held = this._codecs.get(id);
    if (!held) return;
    held.work = held.work.then(async () => {
      const codec = await held.codec;
      if (!codec || this._disposed || !this._codecs.has(id)) return;
      try {
        const outputs = await work(codec, held.opened);
        if (this._disposed || !this._codecs.has(id)) return;
        for (const out of outputs) {
          this._tell(id, 'output', outputOf(held.opened.kind, out, run));
        }
        this._tell(id, 'done', { run });
      } catch (error) {
        if (this._disposed || !this._codecs.has(id)) return;
        this._tell(id, 'failed', {
          run,
          message: String((error as Error)?.message ?? error),
        });
      }
    });
  }

  /** A frame the realm handed over made the encoder's picture and coded:
   *  what it is made of is read with no trust, and a frame that is not one
   *  of WebCodecs' formats, or whose planes do not fit its bytes, is no
   *  picture. */
  private _encode(
    codec: HostCodec,
    opened: Opened,
    text: string,
  ): Promise<unknown[]> {
    const said = JSON.parse(text) as Record<string, unknown>;
    if (opened.kind === 'audio-encoder') {
      // interleaved float samples, as many a channel as it says, and no
      // more than its bytes hold
      const bytes = bytesOf(String(said.data ?? ''));
      const own = bytes.byteOffset % 4 ? bytes.slice() : bytes;
      const samples = new Float32Array(
        own.buffer,
        own.byteOffset,
        Math.floor(own.byteLength / 4),
      );
      const channels = opened.config.channels;
      const frames = Math.min(
        Math.max(0, Math.floor(Number(said.frames) || 0)),
        Math.floor(samples.length / channels),
      );
      return (codec as HostAudioEncoder).encode(
        samples.subarray(0, frames * channels),
        frames,
      );
    }
    if (opened.kind !== 'video-encoder' && opened.kind !== 'platform-encoder') {
      throw new Error('Not an encoder.');
    }
    const layout = Array.isArray(said.layout) ? said.layout : [];
    const visible = (said.visible ?? {}) as Record<string, unknown>;
    const source: EncoderPictureSource = {
      format: String(said.format),
      width: Number(said.width),
      height: Number(said.height),
      layout: layout.map((l: Record<string, unknown>) => ({
        offset: Number(l?.offset) || 0,
        stride: Number(l?.stride) || 0,
      })),
      visible: {
        x: Number(visible.x) || 0,
        y: Number(visible.y) || 0,
        width: Number(visible.width) || 0,
        height: Number(visible.height) || 0,
      },
    };
    const { width, height } = opened.config;
    const picture = encoderPicture(
      source,
      bytesOf(String(said.data ?? '')),
      width,
      height,
    );
    if (!picture) throw new Error(`A frame of format ${source.format}.`);
    if (opened.kind === 'platform-encoder') {
      return (codec as unknown as PlatformWebVideoEncoder).encode(
        picture,
        said.key === true,
        Number(said.index) || 0,
        colourOf(said.colour),
      );
    }
    return (codec as HostVideoEncoder).encode(
      picture,
      said.key === true,
      Number(said.index) || 0,
      whole(said.quantizer, 0, 63) ?? undefined,
    );
  }

  private _close(id: number): void {
    const held = this._codecs.get(id);
    if (!held) return;
    this._codecs.delete(id);
    void held.codec.then((codec) => codec?.close());
    if (!this._codecs.size && !this._disposed) this._letThreadGo(false);
  }

  /** The page went: every codec of it goes too. */
  dispose(): void {
    this._disposed = true;
    for (const id of this._elsewhere) this._relay?.(['close', id, null, null]);
    this._elsewhere.clear();
    for (const id of [...this._codecs.keys()]) this._close(id);
    this._letThreadGo(true);
  }
}
