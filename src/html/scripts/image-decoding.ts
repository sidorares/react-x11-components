// What a page's `ImageDecoder` decodes (WebCodecs 10), on the host: an
// image's bytes as the page hands them over, a chunk at a time, read for its
// frames, and a frame decoded to straight RGBA when the page asks for it.
//
// **The decoders are the document's** (`resources.ts`): a GIF, an animated PNG
// and an animated WebP are read and their frames composited as `<Html>` plays
// one (`gif.ts`, `apng.ts`, `webp.ts`), and a still image is decoded by the
// ladder an `<img>` is, which turns a JPEG by its EXIF orientation. So what
// `ImageDecoder.isTypeSupported` says yes to is what an `<img>` shows.
//
// **What the page has handed over so far is read again as it grows**, which
// is how a stream's frames are counted as they arrive: a GIF's frame counts
// once its image data has ended (`ended`), so a frame cut short at the end of
// what came is not one yet.

import * as ntk from 'react-x11/ntk';
import { GifCanvas, readGif } from '../gif.js';
import { ApngCanvas, readApng } from '../apng.js';
import { WebPCanvas, readAnimatedWebP } from '../webp.js';
import { headerSize } from '../image-header.js';
import { pngStills, webpStills } from '../image-stills.js';
import { jxlDecodes } from '../jxl.js';
import { decodeJxl, jxlAnimation } from '../jxl-image.js';
import { readJxlHeader } from '../jxl-header.js';
import type { BufferClass } from './platform.js';

declare const Buffer: BufferClass;

/** The types decoded, as `ImageDecoder.isTypeSupported` answers. */
const TYPES = new Set([
  'image/png',
  'image/apng',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

/** Whether a MIME type is one decoded here. */
export function imageTypeDecoded(type: string): boolean {
  const essence = type.trim().toLowerCase();
  // a JPEG XL, where its optional decoder is installed (`jxl.ts`)
  return TYPES.has(essence) || (essence === 'image/jxl' && jxlDecodes());
}

/** What the page is told of what it has handed over (WebCodecs 10.2,
 *  "decode track metadata"): nothing yet, an error, or its track. */
export interface ImageInfo {
  /** `waiting` is a track the host will tell of when it is asked for
   *  (`track`): a JPEG XL's frames are counted by a decoder still to load. */
  status: 'pending' | 'error' | 'ready' | 'waiting';
  width?: number;
  height?: number;
  /** Each frame's length, in milliseconds. */
  delays?: number[];
  /** How many times it plays after the first, `null` for for ever. */
  repetition?: number | null;
  animated?: boolean;
  /** How many of its frames can be decoded from what has come: a still
   *  image's none until all of it has. */
  decodable?: number;
}

/** How the host tells the page what a frame came to. */
export type ImageTell = (ask: number, kind: string, said: unknown) => void;

interface Held {
  type: string;
  chunks: Uint8Array[];
  bytes: Uint8Array;
  complete: boolean;
  /** What the bytes were read as, kept until more come. */
  read: Read | null;
  /** What a JPEG XL's frames will be read as. */
  reading: Promise<Read> | null;
}

/** The bytes read: its frames, and how one is drawn. */
interface Read {
  info: ImageInfo;
  /** The frame at `index`, straight RGBA at the image's size. */
  frame(index: number): Promise<{
    width: number;
    height: number;
    data: Uint8Array;
  } | null>;
}

/** Whether the sub-blocks of a GIF frame's image data starting at `at`
 *  end within the bytes. */
function ended(bytes: Uint8Array, at: number): boolean {
  while (at < bytes.length) {
    const n = bytes[at];
    if (n === 0) return true;
    at += n + 1;
  }
  return false;
}

/** How many times an image plays after its first, from how many times it
 *  plays: `null` for for ever. */
const repeats = (plays: number): number | null =>
  plays === Infinity ? null : Math.max(0, plays - 1);

/** All of a JPEG XL read: its frames, as its decoder counts them. */
async function readJxl(bytes: Uint8Array): Promise<Read> {
  if (readJxlHeader(bytes)?.ticks) {
    const source = await jxlAnimation(bytes);
    const { width, height, frames } = source;
    return {
      info: {
        status: 'ready',
        width,
        height,
        delays: frames.map((f) => f.delay),
        repetition: repeats(source.plays),
        animated: frames.length > 1,
        decodable: frames.length,
      },
      frame: async (index) =>
        index < frames.length
          ? { width, height, data: new Uint8Array(source.at(index)) }
          : null,
    };
  }
  const image = await decodeJxl(bytes);
  return {
    info: {
      status: 'ready',
      width: image.width,
      height: image.height,
      delays: [0],
      repetition: 0,
      animated: false,
      decodable: 1,
    },
    frame: async (index) => (index === 0 ? image : null),
  };
}

export class PageImageDecoders {
  private readonly _held = new Map<number, Held>();

  constructor(private readonly _tell: ImageTell) {}

  /** The `imageDecoder` op: what it is asked, and the decoder's number.
   *  `data` is handed a chunk as base64 and `'1'` or `'0'` — whether the
   *  stream has ended — before the type; `frame` an ask's number and the
   *  frame's index, as `<ask>,<index>`; `track` an ask's number, told once
   *  a track that was `waiting` is read. */
  op(
    what: string,
    a: unknown,
    b: unknown,
    c: unknown,
  ): string | boolean | null {
    switch (what) {
      case 'supports':
        return imageTypeDecoded(String(a));
      case 'data': {
        const tail = String(c);
        return JSON.stringify(
          this._data(Number(a), String(b), tail[0] === '1', tail.slice(1)),
        );
      }
      case 'frame': {
        const [ask, index] = String(b).split(',').map(Number);
        void this._frame(Number(a), ask, index);
        return null;
      }
      case 'track':
        void this._track(Number(a), Number(b));
        return null;
      case 'close':
        this._held.delete(Number(a));
        return null;
      default:
        return null;
    }
  }

  dispose(): void {
    this._held.clear();
  }

  private _data(
    id: number,
    base64: string,
    complete: boolean,
    type: string,
  ): ImageInfo {
    let held = this._held.get(id);
    if (!held) {
      held = {
        type: type.trim().toLowerCase(),
        chunks: [],
        bytes: new Uint8Array(0),
        complete: false,
        read: null,
        reading: null,
      };
      this._held.set(id, held);
    }
    if (base64) {
      const chunk = new Uint8Array(Buffer.from(base64, 'base64'));
      if (chunk.length) {
        const joined = new Uint8Array(held.bytes.length + chunk.length);
        joined.set(held.bytes);
        joined.set(chunk, held.bytes.length);
        held.bytes = joined;
        held.read = null;
      }
    }
    if (complete && !held.complete) {
      held.complete = true;
      held.read = null;
    }
    held.read ??= this._read(held);
    return held.read.info;
  }

  private _read(held: Held): Read {
    const { bytes, complete, type } = held;
    const pending: Read = {
      info: { status: complete ? 'error' : 'pending' },
      frame: async () => null,
    };
    try {
      if (type === 'image/gif') {
        const file = readGif(bytes);
        if (!file) return pending;
        const frames = complete
          ? file.frames
          : file.frames.filter((f) => ended(bytes, f.data));
        if (!frames.length) return pending;
        const shown = { ...file, frames };
        let canvas: GifCanvas | null = null;
        return {
          info: {
            status: 'ready',
            width: file.width,
            height: file.height,
            delays: frames.map((f) => f.delay),
            repetition: repeats(file.plays),
            animated: frames.length > 1,
            decodable: frames.length,
          },
          frame: async (index) => {
            if (index >= frames.length) return null;
            canvas ??= new GifCanvas(shown);
            return {
              width: file.width,
              height: file.height,
              data: new Uint8Array(canvas.at(index)),
            };
          },
        };
      }
      if (type === 'image/png' || type === 'image/apng') {
        const apng = readApng(bytes);
        if (apng && apng.frames.length > 0 && complete) {
          let canvas: ApngCanvas | null = null;
          return {
            info: {
              status: 'ready',
              width: apng.width,
              height: apng.height,
              delays: apng.frames.map((f) => f.delay),
              repetition: repeats(apng.plays),
              animated: apng.frames.length > 1,
              decodable: apng.frames.length,
            },
            frame: async (index) => {
              if (index >= apng.frames.length) return null;
              canvas ??= new ApngCanvas(apng, await pngStills());
              return {
                width: apng.width,
                height: apng.height,
                data: new Uint8Array(canvas.at(index)),
              };
            },
          };
        }
      }
      if (type === 'image/jxl') {
        if (!complete) return pending;
        held.reading = readJxl(bytes);
        // heard where the track is asked for
        held.reading.catch(() => {});
        return { ...pending, info: { status: 'waiting' } };
      }
      if (type === 'image/webp') {
        const webp = readAnimatedWebP(bytes);
        if (webp && complete) {
          let canvas: WebPCanvas | null = null;
          return {
            info: {
              status: 'ready',
              width: webp.width,
              height: webp.height,
              delays: webp.frames.map((f) => f.delay),
              repetition: repeats(webp.plays),
              animated: webp.frames.length > 1,
              decodable: webp.frames.length,
            },
            frame: async (index) => {
              if (index >= webp.frames.length) return null;
              canvas ??= new WebPCanvas(webp, await webpStills());
              return {
                width: webp.width,
                height: webp.height,
                data: new Uint8Array(canvas.at(index)),
              };
            },
          };
        }
      }
      // a still image: its size from its header, its pixels once all of it
      // has come, by the ladder an `<img>`'s are decoded by
      const size = headerSize(bytes);
      if (!size) return pending;
      return {
        info: {
          status: 'ready',
          width: size.width,
          height: size.height,
          delays: [0],
          repetition: 0,
          animated: false,
          decodable: complete ? 1 : 0,
        },
        frame: async (index) => {
          if (index !== 0 || !complete) return null;
          const image = await ntk.decodeImageBytes(bytes, { offThread: true });
          return {
            width: image.width,
            height: image.height,
            data: new Uint8Array(image.data),
          };
        },
      };
    } catch {
      return pending;
    }
  }

  private async _track(id: number, ask: number): Promise<void> {
    const held = this._held.get(id);
    try {
      const read = await held!.reading!;
      held!.read = read;
      this._tell(ask, 'track', read.info);
    } catch {
      this._tell(ask, 'track', { status: 'error' });
    }
  }

  private async _frame(id: number, ask: number, index: number): Promise<void> {
    const held = this._held.get(id);
    const read = held?.read;
    if (!held || !read || read.info.status !== 'ready') {
      this._tell(ask, 'error', null);
      return;
    }
    let out: { width: number; height: number; data: Uint8Array } | null = null;
    try {
      out = await read.frame(index);
    } catch {
      out = null;
    }
    if (!out || out.data.length !== out.width * out.height * 4) {
      this._tell(ask, 'error', null);
      return;
    }
    this._tell(ask, 'frame', {
      width: out.width,
      height: out.height,
      data: Buffer.from(
        out.data.buffer,
        out.data.byteOffset,
        out.data.length,
      ).toString('base64'),
    });
  }
}
