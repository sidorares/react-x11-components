// An image's size, read from the head of its file before it is decoded.
//
// A browser lays an image out at its size as soon as the bytes that say it
// are in, and decodes the pixels after (HTML 4.8.4.3, an image request is
// "partially available" once its width and height are known). The store
// waits for its pixels on a worker thread, or behind a decoder still
// loading, and an `<img>` that only its image sizes sat at the size of no
// image meanwhile, with everything below it laid out a picture's height too
// high: on Apple's MacBook Pro page, for two and a half seconds. So the
// store asks this first (`ResourceStore._decoding`), and the decode, when it
// lands, only has to bring the pixels.
//
// What is read is what the decoders read, and nothing more: a few bytes at
// fixed offsets, or a JPEG's segments walked by their lengths up to its
// frame header. A size this says that the decoder disagrees with is not an
// error: the decoded one wins, and the boxes laid out from this are built
// again. A module of its own, with nothing imported but the headers of the
// formats with a reader here (`bmp.ts`, `ico.ts`, `jxl-header.ts`), so that
// all of it is asserted with no display.

import { bmpSize } from './bmp.js';
import { icoSize } from './ico.js';
import { readJxlHeader } from './jxl-header.js';

/** A raster's size, in its pixels. */
export interface HeaderSize {
  width: number;
  height: number;
}

/**
 * The size an image's header says, or null where the bytes are no format
 * read here or are cut short of the size: PNG's IHDR, a JPEG's frame header
 * (SOF0 to SOF15), WebP's VP8, VP8L or VP8X chunk, GIF's logical screen,
 * a BMP's info header, a JPEG XL's image header.
 *
 * `orientation` is the EXIF Orientation of a JPEG, 1 to 8, as the decoder
 * reads it: one that turns a quarter (5 to 8) swaps the two sides, since
 * the decoder turns the pixels by it (ntk's `decodeImage`, as a browser's
 * `image-orientation: from-image`). Without it a JPEG is the size it is
 * stored at.
 */
export function headerSize(
  bytes: Uint8Array,
  orientation?: (bytes: Uint8Array) => number,
): HeaderSize | null {
  const size =
    pngSize(bytes) ??
    jpegSize(bytes, orientation) ??
    webpSize(bytes) ??
    gifSize(bytes) ??
    bmpSize(bytes) ??
    icoSize(bytes) ??
    readJxlHeader(bytes);
  return size && size.width > 0 && size.height > 0 ? size : null;
}

const ascii = (bytes: Uint8Array, at: number, text: string): boolean => {
  if (at + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[at + i] !== text.charCodeAt(i)) return false;
  }
  return true;
};

const u16be = (b: Uint8Array, at: number): number => (b[at] << 8) | b[at + 1];
const u16le = (b: Uint8Array, at: number): number => b[at] | (b[at + 1] << 8);
const u24le = (b: Uint8Array, at: number): number =>
  b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
const u32be = (b: Uint8Array, at: number): number =>
  ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;

/** The signature, then IHDR, which the format puts first. */
function pngSize(b: Uint8Array): HeaderSize | null {
  if (b.length < 24 || b[0] !== 0x89 || !ascii(b, 1, 'PNG\r\n\x1a\n')) {
    return null;
  }
  if (!ascii(b, 12, 'IHDR')) return null;
  return { width: u32be(b, 16), height: u32be(b, 20) };
}

/**
 * A JPEG's frame header: SOF0 to SOF15, which are C0 to CF but for C4
 * (DHT), C8 (JPG) and CC (DAC). Every segment before the first scan is
 * walked by its length, the 0xFF fill bytes a marker may follow skipped,
 * and the frame header always comes before the scan. A height of 0 is one a
 * DNL segment after the scan gives, and is not read here.
 */
function jpegSize(
  b: Uint8Array,
  orientation?: (bytes: Uint8Array) => number,
): HeaderSize | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let at = 2; at + 4 <= b.length;) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // markers with no length: TEM, the restarts, SOI
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    // the scan, or the end of the image, with no frame before it
    if (marker === 0xda || marker === 0xd9) return null;
    const length = u16be(b, at + 2);
    if (length < 2) return null;
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      // length, precision, then the height and the width
      if (at + 9 > b.length) return null;
      const height = u16be(b, at + 5);
      const width = u16be(b, at + 7);
      const turned = (orientation?.(b) ?? 1) >= 5;
      return turned ? { width: height, height: width } : { width, height };
    }
    at += 2 + length;
  }
  return null;
}

/**
 * A WebP's first chunk: a lossy VP8 frame's dimensions after its start
 * code, a lossless VP8L's packed after its signature, or an extended
 * file's canvas in VP8X — what an animation's frames are drawn on, and so
 * the size its decoder gives a still one too.
 */
function webpSize(b: Uint8Array): HeaderSize | null {
  if (b.length < 30 || !ascii(b, 0, 'RIFF') || !ascii(b, 8, 'WEBP')) {
    return null;
  }
  if (ascii(b, 12, 'VP8 ')) {
    // a frame tag, three bytes, then the start code
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    // fourteen bits each; the two above them are an upscaling no decoder
    // here applies
    return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
  }
  if (ascii(b, 12, 'VP8L')) {
    if (b[20] !== 0x2f) return null;
    // fourteen bits of the width less one, then fourteen of the height
    const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (ascii(b, 12, 'VP8X')) {
    return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  }
  return null;
}

/** GIF's logical screen, which every frame is drawn on (`gif.ts`). */
function gifSize(b: Uint8Array): HeaderSize | null {
  if (b.length < 10 || !(ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a'))) {
    return null;
  }
  return { width: u16le(b, 6), height: u16le(b, 8) };
}

/**
 * What a JPEG's EXIF says of the density it was made at (HTML's "preferred
 * density-corrected natural width and height"): its XResolution and
 * YResolution, in dots an inch, and the PixelXDimension and PixelYDimension
 * it says its pixels stand for. Null where the file has no EXIF, any of the
 * four is missing or not above 0, or its ResolutionUnit is not 2, inches.
 */
export interface ExifResolution {
  resolutionX: number;
  resolutionY: number;
  width: number;
  height: number;
}

/** EXIF's tags for what `ExifResolution` holds (EXIF 2.32, 4.6.4 and
 *  4.6.5): IFD0's, and the Exif IFD's IFD0 points to. */
const X_RESOLUTION = 0x011a;
const Y_RESOLUTION = 0x011b;
const RESOLUTION_UNIT = 0x0128;
const EXIF_IFD = 0x8769;
const PIXEL_X_DIMENSION = 0xa002;
const PIXEL_Y_DIMENSION = 0xa003;

export function exifResolution(b: Uint8Array): ExifResolution | null {
  const tiff = exifTiff(b);
  if (!tiff) return null;
  const [start, end] = tiff;
  if (end - start < 8) return null;
  const little = b[start] === 0x49 && b[start + 1] === 0x49;
  if (!little && !(b[start] === 0x4d && b[start + 1] === 0x4d)) return null;
  const u16 = (at: number): number =>
    little ? u16le(b, start + at) : u16be(b, start + at);
  const u32 = (at: number): number =>
    little
      ? (u16le(b, start + at) | (u16le(b, start + at + 2) << 16)) >>> 0
      : u32be(b, start + at);
  const size = end - start;
  // each entry's value, by tag: a SHORT or a LONG in the entry, a RATIONAL
  // at the offset the entry holds
  const read = (ifd: number, tags: Map<number, number>): void => {
    if (ifd + 2 > size) return;
    const count = u16(ifd);
    for (let i = 0; i < count; i += 1) {
      const entry = ifd + 2 + i * 12;
      if (entry + 12 > size) return;
      const tag = u16(entry);
      const type = u16(entry + 2);
      if (type === 3) tags.set(tag, u16(entry + 8));
      else if (type === 4) tags.set(tag, u32(entry + 8));
      else if (type === 5) {
        const at = u32(entry + 8);
        if (at + 8 > size) continue;
        const denominator = u32(at + 4);
        if (denominator > 0) tags.set(tag, u32(at) / denominator);
      }
    }
  };
  const ifd0 = new Map<number, number>();
  read(u32(4), ifd0);
  const pointer = ifd0.get(EXIF_IFD);
  if (pointer === undefined || ifd0.get(RESOLUTION_UNIT) !== 2) return null;
  const exif = new Map<number, number>();
  read(pointer, exif);
  const found = {
    resolutionX: ifd0.get(X_RESOLUTION) ?? 0,
    resolutionY: ifd0.get(Y_RESOLUTION) ?? 0,
    width: exif.get(PIXEL_X_DIMENSION) ?? 0,
    height: exif.get(PIXEL_Y_DIMENSION) ?? 0,
  };
  return found.resolutionX > 0 &&
    found.resolutionY > 0 &&
    found.width > 0 &&
    found.height > 0
    ? found
    : null;
}

/**
 * The size an image `width` by `height` pixels as its file stores them is
 * at the density its EXIF says: what PixelXDimension and PixelYDimension
 * say, where its pixels at XResolution and YResolution come to them, a dot
 * at 72 an inch being a CSS pixel; else null, and the image is its pixels'
 * size. Rounded as Chrome rounds it, so a resolution that comes to a
 * fraction of a pixel short of the dimensions still counts.
 */
export function densityCorrected(
  width: number,
  height: number,
  exif: ExifResolution | null,
): HeaderSize | null {
  if (!exif) return null;
  const across = Math.round((width * 72) / exif.resolutionX);
  const down = Math.round((height * 72) / exif.resolutionY);
  return across === exif.width && down === exif.height
    ? { width: exif.width, height: exif.height }
    : null;
}

/** Where a JPEG's EXIF TIFF structure is, after its APP1 segment's
 *  `Exif\0\0`: from and to, or null where the segments before the first
 *  scan hold none. */
function exifTiff(b: Uint8Array): [number, number] | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let at = 2; at + 4 <= b.length;) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) return null;
    const length = u16be(b, at + 2);
    if (length < 2) return null;
    if (marker === 0xe1 && ascii(b, at + 4, 'Exif\0\0')) {
      return [at + 10, Math.min(b.length, at + 2 + length)];
    }
    at += 2 + length;
  }
  return null;
}
