// The host's half of a page's WebCodecs codecs (`webcodecs-codecs.ts`): what
// the specification does "in parallel". A codec is opened under the number
// the page's realm gave it, its inputs decoded one after another as they are
// asked for, and what each comes to told back through `__codec`, by the
// number of the ask, as primitives and base64, which is all that crosses.
//
// The coding is libav.js's, on the codecs' thread a page's peer connections
// code on (`media-codecs.ts`): a WebCodecs codec is opened there with its
// configuration where a call's is opened with its name.

import {
  libavAvailable,
  webAudioDecoder,
  webVideoDecoder,
} from '../media-codecs.js';
import type {
  WebAudioConfig,
  WebAudioOutput,
  WebVideoConfig,
  WebVideoOutput,
} from '../media-codecs.js';
import type { BufferClass } from './platform.js';

declare const Buffer: BufferClass;

/** How what the host tells reaches the page's realm. */
type Tell = (id: number, kind: string, said: unknown) => void;

const base64Of = (bytes: Uint8Array): string =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
    'base64',
  );
const bytesOf = (text: string): Uint8Array => Buffer.from(text, 'base64');

/** Any codec the host opens for a page: what it decodes comes back as
 *  outputs the realm reads. */
interface HostCodec {
  open(): Promise<string | null>;
  decode(data: Uint8Array): Promise<unknown[]>;
  flush(): Promise<unknown[]>;
  close(): void;
}

/** What a page's config says, read with no trust: the realm's JSON is a
 *  page's to forge, so what the host opens a codec with is checked again
 *  here, and anything else is no codec. */
type Opened =
  | { kind: 'audio-decoder'; config: WebAudioConfig }
  | { kind: 'video-decoder'; config: WebVideoConfig };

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
      kind: Opened['kind'];
      codec: Promise<HostCodec | null>;
      work: Promise<unknown>;
    }
  >();
  private _disposed = false;

  constructor(private readonly _tell: Tell) {}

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
        this._queue(id, Number(b), (codec) => codec.decode(bytesOf(String(c))));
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
        (c.kind === 'video-decoder' && (c.codec === 'vp8' || c.codec === 'vp9'))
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
    const codec: Promise<HostCodec | null> =
      opened.kind === 'video-decoder'
        ? webVideoDecoder(opened.config)
        : webAudioDecoder(opened.config);
    const ready = codec.then(async (made) =>
      made ? made.open() : 'libav.js is not installed.',
    );
    this._codecs.set(id, { kind: opened.kind, codec, work: ready });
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
    work: (codec: HostCodec) => Promise<unknown[]>,
  ): void {
    const held = this._codecs.get(id);
    if (!held) return;
    held.work = held.work.then(async () => {
      const codec = await held.codec;
      if (!codec || this._disposed || !this._codecs.has(id)) return;
      try {
        const outputs = await work(codec);
        if (this._disposed || !this._codecs.has(id)) return;
        for (const out of outputs) {
          this._tell(id, 'output', outputOf(held.kind, out, run));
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

  private _close(id: number): void {
    const held = this._codecs.get(id);
    if (!held) return;
    this._codecs.delete(id);
    void held.codec.then((codec) => codec?.close());
  }

  /** The page went: every codec of it goes too. */
  dispose(): void {
    this._disposed = true;
    for (const id of [...this._codecs.keys()]) this._close(id);
  }
}
