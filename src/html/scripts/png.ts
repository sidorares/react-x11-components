// A canvas's bitmap as a PNG file: what HTML's "serialization of a bitmap
// as a file" comes to for `toDataURL`, `toBlob` and an `OffscreenCanvas`'s
// `convertToBlob` (`encodeImage` in `host.ts`), and the one type a page
// asks for that is always had. The bitmap is straight RGBA, as a canvas
// reads it out, and so is the file: colour type 6, eight bits a channel.
//
// Each row takes the filter whose bytes come to the least, as libpng
// chooses (PNG 3, 12.8), and node's zlib deflates them: the facade holds
// no compressor, and a canvas's flat fills come to a few hundred bytes
// where stored blocks would be its whole bitmap again.
import { jpegProfile, profileTransform } from '../icc.js';
import {
  p3ToSrgb,
  pngColourSpace,
  pngGamma,
  pngProfile,
  toSrgb,
} from '../png-colour.js';
import { nodeModule } from './platform.js';

interface ZlibModule {
  deflateSync(data: Uint8Array, options?: { level?: number }): Uint8Array;
  inflateSync(
    data: Uint8Array,
    options?: { finishFlush?: number; maxOutputLength?: number },
  ): Uint8Array;
  constants?: { Z_SYNC_FLUSH?: number };
}

const zlib = await nodeModule<ZlibModule>('zlib');
const { deflateSync } = zlib;

/**
 * A decoded image's straight RGBA made sRGB's, in place, by the colour
 * space its file tags it with — a PNG's `cICP`, `iCCP` or `gAMA`, a JPEG's ICC
 * profile — as a document's images are (`resources.ts`): what
 * `createImageBitmap` of a `Blob` decodes. Its colours in Display P3 where
 * making them sRGB's clipped one, else null (`toSrgb`).
 */
export function taggedColours(
  rgba: Uint8Array | Uint8ClampedArray,
  bytes: Uint8Array,
): Uint8ClampedArray | null {
  if (pngColourSpace(bytes)) return p3ToSrgb(rgba, true);
  let icc = jpegProfile(bytes);
  if (!icc) {
    const compressed = pngProfile(bytes);
    if (!compressed) {
      const gamma = pngGamma(bytes);
      return gamma ? toSrgb(rgba, gamma, true) : null;
    }
    try {
      icc = zlib.inflateSync(compressed, {
        finishFlush: zlib.constants?.Z_SYNC_FLUSH ?? 2,
        maxOutputLength: 1 << 24,
      });
    } catch {
      return null;
    }
  }
  const t = profileTransform(icc);
  return t ? toSrgb(rgba, t, true) : null;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array, from: number, to: number): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = from; i < to; i += 1) {
    c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Each row, its filter byte first, filtered by whichever of none, sub, up
 *  and Paeth leaves the least sum of bytes read as signed. */
function filtered(width: number, height: number, rgba: Uint8Array) {
  const stride = width * 4;
  const out = new Uint8Array((stride + 1) * height);
  const trial = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    const above = row - stride;
    let bestCost = Infinity;
    for (const filter of [0, 1, 2, 4]) {
      let cost = 0;
      for (let i = 0; i < stride; i += 1) {
        const x = rgba[row + i];
        const a = i >= 4 ? rgba[row + i - 4] : 0;
        const b = y > 0 ? rgba[above + i] : 0;
        let v: number;
        if (filter === 0) v = x;
        else if (filter === 1) v = x - a;
        else if (filter === 2) v = x - b;
        else {
          const c = y > 0 && i >= 4 ? rgba[above + i - 4] : 0;
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v = x - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
        }
        v &= 0xff;
        trial[i] = v;
        cost += v < 128 ? v : 256 - v;
        if (cost >= bestCost) break;
      }
      // a trial that came to more stopped early; one that came to less
      // ran the row through, and is written whole
      if (cost < bestCost) {
        bestCost = cost;
        out[y * (stride + 1)] = filter;
        out.set(trial, y * (stride + 1) + 1);
      }
    }
  }
  return out;
}

/** A PNG of a straight RGBA bitmap `width` by `height`. */
export function encodePng(
  width: number,
  height: number,
  rgba: Uint8Array,
  p3 = false,
): Uint8Array {
  const ihdr = new Uint8Array(13);
  const header = new DataView(ihdr.buffer);
  header.setUint32(0, width);
  header.setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const idat = deflateSync(filtered(width, height, rgba), { level: 6 });
  const chunks: [string, Uint8Array][] = [
    ['IHDR', ihdr],
    // Display P3's samples, which a `cICP` names: its primaries (12, P3
    // D65), sRGB's transfer (13), RGB and full range (PNG 3, 11.3.2.6)
    ...(p3
      ? [['cICP', new Uint8Array([12, 13, 0, 1])] as [string, Uint8Array]]
      : []),
    ['IDAT', idat],
    ['IEND', new Uint8Array(0)],
  ];
  let size = SIGNATURE.length;
  for (const [, data] of chunks) size += 12 + data.length;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  out.set(SIGNATURE, 0);
  let at = SIGNATURE.length;
  for (const [type, data] of chunks) {
    view.setUint32(at, data.length);
    for (let i = 0; i < 4; i += 1) out[at + 4 + i] = type.charCodeAt(i);
    out.set(data, at + 8);
    view.setUint32(
      at + 8 + data.length,
      crc32(out, at + 4, at + 8 + data.length),
    );
    at += 12 + data.length;
  }
  return out;
}

/** What `jpeg-js`'s encoder is, written out (it ships no types for it). */
type JpegEncode = (
  image: { data: Uint8Array; width: number; height: number },
  quality: number,
) => { data: Uint8Array };

const moduleApi = await nodeModule<{
  createRequire(url: string): (id: string) => unknown;
}>('module');

/** The encoder, required the first time a page asks for a JPEG: `jpeg-js`
 *  is ntk's decoder already, and this package's dependency for its
 *  encoder, which no page that asks for a PNG loads. */
let jpegEncode: JpegEncode | null | undefined;

/**
 * A bitmap as a JPEG at `quality`, from 0 to 1 (HTML 4.12.5, "a
 * serialization of the bitmap as a file"): made opaque over black first,
 * since the type has no alpha, and null where no encoder is to be had.
 */
export function encodeJpeg(
  width: number,
  height: number,
  rgba: Uint8Array,
  quality: number,
): Uint8Array | null {
  if (jpegEncode === undefined) {
    try {
      const require = moduleApi.createRequire(
        (import.meta as { url: string }).url,
      );
      jpegEncode = require('jpeg-js/lib/encoder.js') as JpegEncode;
    } catch {
      jpegEncode = null;
    }
  }
  if (!jpegEncode) return null;
  const data = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3] / 255;
    data[i] = Math.round(rgba[i] * a);
    data[i + 1] = Math.round(rgba[i + 1] * a);
    data[i + 2] = Math.round(rgba[i + 2] * a);
    data[i + 3] = 255;
  }
  const quality100 = Math.max(1, Math.round(quality * 100));
  return jpegEncode({ data, width, height }, quality100).data;
}
