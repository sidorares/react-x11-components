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

import {
  holdCodecThread,
  libavAvailable,
  webAudioDecoder,
  webVideoDecoder,
  webVideoEncoder,
} from '../media-codecs.js';
import type {
  WebAudioConfig,
  WebAudioOutput,
  WebVideoChunk,
  WebVideoConfig,
  WebVideoEncoderConfig,
  WebVideoOutput,
} from '../media-codecs.js';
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

const base64Of = (bytes: Uint8Array): string =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
    'base64',
  );
const bytesOf = (text: string): Uint8Array => Buffer.from(text, 'base64');

/** Any codec the host opens for a page: what it codes comes back as
 *  outputs the realm reads. A decoder decodes and an encoder encodes. */
interface HostCodec {
  open(): Promise<string | null>;
  decode?(data: Uint8Array): Promise<unknown[]>;
  encode?(picture: Uint8Array, key: boolean, index: number): Promise<unknown[]>;
  flush(): Promise<unknown[]>;
  close(): void;
}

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
  | { kind: 'video-encoder'; config: WebVideoEncoderConfig };

const whole = (v: unknown, least: number, most: number): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n >= least && n <= most ? n : null;
};

function configOf(text: string): Opened | null {
  let c: Record<string, unknown>;
  try {
    c = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (c.kind === 'video-decoder') {
    return c.codec === 'vp8' || c.codec === 'vp9'
      ? { kind: 'video-decoder', config: { codec: c.codec } }
      : null;
  }
  if (c.kind === 'video-encoder') {
    if (c.codec !== 'vp8' && c.codec !== 'vp9') return null;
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
      width * height > LARGEST_AREA ||
      !(framerate > 0 && framerate <= 1000)
    ) {
      return null;
    }
    return {
      kind: 'video-encoder',
      config: { codec: c.codec, width, height, bitrate, framerate, layers },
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
  if (kind === 'video-encoder') {
    const chunk = out as WebVideoChunk;
    return {
      run,
      data: base64Of(chunk.data),
      key: chunk.key,
      layer: chunk.layer,
      index: chunk.index,
    };
  }
  if (kind === 'video-decoder') {
    const picture = out as WebVideoOutput;
    return {
      run,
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

  constructor(private readonly _tell: Tell) {}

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
    switch (what) {
      case 'supports':
        void this._supports(id, String(b));
        return null;
      case 'open':
        this._open(id, String(b));
        return null;
      case 'decode':
        this._queue(id, Number(b), (codec) => {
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
      if (
        (c.kind === 'audio-decoder' &&
          (c.codec === 'opus' || c.codec === 'flac')) ||
        ((c.kind === 'video-decoder' || c.kind === 'video-encoder') &&
          (c.codec === 'vp8' || c.codec === 'vp9'))
      ) {
        supported = await libavAvailable();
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
    this._holdThread();
    const codec: Promise<HostCodec | null> =
      opened.kind === 'video-encoder'
        ? webVideoEncoder(opened.config)
        : opened.kind === 'video-decoder'
          ? webVideoDecoder(opened.config)
          : webAudioDecoder(opened.config);
    const ready = codec.then(async (made) =>
      made ? made.open() : 'libav.js is not installed.',
    );
    this._codecs.set(id, { opened, codec, work: ready });
    void ready.then((error) => {
      if (this._disposed || !this._codecs.has(id)) return;
      if (error) {
        this._close(id);
        this._tell(id, 'refused', {
          name: 'NotSupportedError',
          message: String(error),
        });
        return;
      }
      this._tell(id, 'opened', null);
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
    if (!codec.encode || opened.kind !== 'video-encoder') {
      throw new Error('Not an encoder.');
    }
    const said = JSON.parse(text) as Record<string, unknown>;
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
    return codec.encode(picture, said.key === true, Number(said.index) || 0);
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
    for (const id of [...this._codecs.keys()]) this._close(id);
    this._letThreadGo(true);
  }
}
