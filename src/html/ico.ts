// A Windows icon (`.ico`), as the one image a browser shows of it.
//
// Every browser shows an icon wherever an image goes, and no decoder of
// core's ladder reads one: an `<img src="favicon.ico">` failed, and a
// `<source type="image/x-icon">` was passed over. A file is a directory of
// images, each a PNG or a bitmap with no file header and a mask of one bit a
// pixel after it, so what is here is the choice among them and the mask, and
// `bmp.ts` and the PNG decoder do the rest. A cursor (`.cur`) is the same
// file, and read the same.

import { decodeBmp } from './bmp.js';
import type { DecodedBmp } from './bmp.js';

const u16 = (b: Uint8Array, at: number): number => b[at] | (b[at + 1] << 8);
const u32 = (b: Uint8Array, at: number): number =>
  (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

const PNG = [0x89, 0x50, 0x4e, 0x47];

/** One image of the directory: its bytes, and its size as they say it. */
interface Entry {
  bytes: Uint8Array;
  png: boolean;
  width: number;
  height: number;
}

/** The largest image of the directory, the deepest of those as large, or
 *  null where the bytes are no icon. */
function best(b: Uint8Array): Entry | null {
  // reserved, then the type: 1 an icon, 2 a cursor
  if (b.length < 22 || u16(b, 0) !== 0) return null;
  const type = u16(b, 2);
  const count = u16(b, 4);
  if ((type !== 1 && type !== 2) || !count) return null;
  let found: Entry | null = null;
  let depth = 0;
  for (let i = 0; i < count && 22 + i * 16 <= b.length; i += 1) {
    const at = 6 + i * 16;
    const start = u32(b, at + 12);
    const bytes = b.subarray(start, start + u32(b, at + 8));
    if (bytes.length < 40) continue;
    const png = PNG.every((byte, n) => bytes[n] === byte);
    // the directory's own sizes are a byte each, 0 for 256, and a file may
    // say what its images do not
    const width = png
      ? ((bytes[18] << 8) | bytes[19]) >>> 0
      : u32(bytes, 4) | 0;
    const height = png
      ? ((bytes[22] << 8) | bytes[23]) >>> 0
      : // a bitmap's height counts its mask's rows as well
        (u32(bytes, 8) | 0) >> 1;
    if (width <= 0 || height <= 0) continue;
    const bits = png ? 32 : u16(bytes, 14);
    const area = found ? found.width * found.height : 0;
    if (width * height > area || (width * height === area && bits > depth)) {
      found = { bytes, png, width, height };
      depth = bits;
    }
  }
  return found;
}

/** What an icon's image says of its size, or null for no icon. */
export function icoSize(
  b: Uint8Array,
): { width: number; height: number } | null {
  const entry = best(b);
  return entry && { width: entry.width, height: entry.height };
}

/**
 * An icon's image: the bytes of a PNG, for its decoder, or a bitmap's
 * pixels, transparent where its mask says so — but for one of 32 bits with
 * an alpha channel, whose mask no browser reads. Null where the bytes are no
 * icon, or its bitmap is one `bmp.ts` does not read.
 */
export function decodeIco(
  b: Uint8Array,
): { png: Uint8Array } | DecodedBmp | null {
  const entry = best(b);
  if (!entry) return null;
  if (entry.png) return { png: entry.bytes };
  const { bytes, width, height } = entry;
  const head = u32(bytes, 0);
  const bits = u16(bytes, 14);
  const colours = bits <= 8 ? u32(bytes, 32) || 1 << bits : 0;
  // the bitmap with the file header it lacks, its height its image's alone
  const file = new Uint8Array(14 + bytes.length);
  file.set(bytes, 14);
  const view = new DataView(file.buffer);
  view.setUint16(0, 0x424d);
  view.setUint32(2, file.length, true);
  view.setUint32(10, 14 + head + colours * 4, true);
  view.setInt32(22, height, true);
  const image = decodeBmp(file);
  if (!image) return null;
  const pixels = head + colours * 4;
  const stride = ((bits * width + 31) >>> 5) * 4;
  if (bits === 32) {
    let alpha = false;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const a = bytes[pixels + (height - 1 - y) * stride + x * 4 + 3];
        image.data[(y * width + x) * 4 + 3] = a;
        if (a) alpha = true;
      }
    }
    if (alpha) return image;
  }
  // one bit a pixel, set where nothing is drawn, its rows from the bottom
  const mask = pixels + stride * height;
  const row = ((width + 31) >>> 5) * 4;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const byte = bytes[mask + (height - 1 - y) * row + (x >> 3)] ?? 0;
      const out = (y * width + x) * 4;
      if ((byte >> (7 - (x & 7))) & 1) image.data.fill(0, out, out + 4);
      else image.data[out + 3] = 255;
    }
  }
  return image;
}
