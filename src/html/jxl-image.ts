// A JPEG XL as pixels: straight RGBA in sRGB, a frame at a time.
//
// jxl-oxide draws a frame into a PNG (`jxl.ts`), and leaves two things for
// whoever reads it. The samples are in the space the file is in, whatever
// it is asked, named by the PNG's `cICP` or by the ICC profile beside it,
// and are made sRGB's here as any tagged image's are. And colours
// premultiplied by their alpha are handed over so, where a PNG's are
// straight: only the file's header says which it is (`jxl-header.ts`).
//
// A still goes through core's ladder, off the JavaScript thread. A frame of
// an animation is wanted at once by the paint that shows it, so it goes
// through the decoder an animated PNG's frames do.

import * as ntk from 'react-x11/ntk';
import type { AnimationSource } from './animated.js';
import { profileTransform, srgbLinear } from './icc.js';
import type { ColourTransform } from './icc.js';
import { pngStills } from './image-stills.js';
import { openJxl } from './jxl.js';
import type { JxlFrame } from './jxl.js';
import { readJxlHeader } from './jxl-header.js';
import { p3ToSrgb, pngColourSpace, toSrgb } from './png-colour.js';

/** Straight RGBA, and the same colours in Display P3 where making them
 *  sRGB's clipped one (`toSrgb`). */
export interface JxlPixels {
  width: number;
  height: number;
  data: Uint8Array;
  wide: Uint8ClampedArray | null;
}

/** Linear BT.2020 to linear sRGB, by CSS Color 4's matrices. */
const REC2020_TO_SRGB = [
  1.6604910021084345, -0.5876411387885495, -0.07284986331988487,
  -0.12455047452159074, 1.1328998971259603, -0.00834942260436947,
  -0.018150763354905303, -0.10057889800800739, 1.1187296613629127,
];

let rec2020: ColourTransform | null = null;

/** BT.2020's samples made sRGB's, their transfer a power of 2.4, as
 *  `color(rec2020 …)` has it. */
function rec2020Transform(): ColourTransform {
  if (!rec2020) {
    const curve = Float64Array.from(srgbLinear(), (_, i) => (i / 255) ** 2.4);
    rec2020 = { curves: [curve, curve, curve], matrix: REC2020_TO_SRGB };
  }
  return rec2020;
}

/** The primaries and the transfer a PNG's `cICP` names, or null. */
function codePoints(png: Uint8Array): [number, number] | null {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  for (let at = 8; at + 12 <= png.length;) {
    const name = String.fromCharCode(...png.subarray(at + 4, at + 8));
    if (name === 'cICP') return [png[at + 8], png[at + 9]];
    if (name === 'IDAT') return null;
    at += 12 + view.getUint32(at);
  }
  return null;
}

/** A frame's samples made sRGB's, in place. */
function inSrgb(data: Uint8Array, frame: JxlFrame): Uint8ClampedArray | null {
  const named = codePoints(frame.png);
  if (!named) {
    const t = frame.icc.length ? profileTransform(frame.icc) : null;
    return t ? toSrgb(data, t, true) : null;
  }
  const [primaries, transfer] = named;
  // jxl-oxide writes JPEG XL's own number for P3's primaries, 11, for
  // Display P3, whose code point is 12
  if ((primaries === 11 || primaries === 12) && transfer === 13) {
    return p3ToSrgb(data, true);
  }
  // BT.2020 with BT.709's transfer, or its own two names for the same
  if (primaries === 9 && (transfer === 1 || transfer === 14 || transfer === 15))
    return toSrgb(data, rec2020Transform(), true);
  return null;
}

/** Colours divided by their alpha, in place. */
function straightened(data: Uint8Array): void {
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 255 || a === 0) continue;
    for (let k = i; k < i + 3; k += 1) {
      data[k] = Math.min(255, Math.round((data[k] * 255) / a));
    }
  }
}

/** A JPEG XL's first frame; rejects where the decoder is not installed or
 *  the bytes are no image it reads. */
export async function decodeJxl(bytes: Uint8Array): Promise<JxlPixels> {
  const file = await openJxl(bytes);
  let frame: JxlFrame;
  try {
    frame = file.frame(0);
  } finally {
    file.close();
  }
  const image = await ntk.decodeImageBytes(frame.png, { offThread: true });
  const data = new Uint8Array(image.data);
  if (readJxlHeader(bytes)?.premultiplied) straightened(data);
  return {
    width: image.width,
    height: image.height,
    wide: inSrgb(data, frame),
    data,
  };
}

/** An animated JPEG XL's frames; rejects as `decodeJxl` does. One with a
 *  single frame plays it once, and shows it for good. */
export async function jxlAnimation(
  bytes: Uint8Array,
): Promise<AnimationSource> {
  const header = readJxlHeader(bytes);
  if (!header?.ticks) throw new Error('not an animated JPEG XL');
  const { width, height, ticks, premultiplied } = header;
  const file = await openJxl(bytes);
  const decode = await pngStills();
  // what jxl-oxide says of a frame's length is its ticks multiplied by the
  // ticks a second, where it is to be divided by them
  const frames = Array.from({ length: file.frames }, (_, i) => ({
    delay: (file.length(i) / ticks / ticks) * 1000,
  }));
  let shown = -1;
  let pixels = new Uint8Array(width * height * 4);
  return {
    width,
    height,
    frames,
    plays: frames.length < 2 ? 1 : file.loops === 0 ? Infinity : file.loops,
    at(index) {
      if (index === shown) return pixels;
      const frame = file.frame(index);
      const still = decode(frame.png);
      if (!still || still.data.length !== pixels.length) return pixels;
      pixels = new Uint8Array(still.data);
      if (premultiplied) straightened(pixels);
      // the decoder has made Display P3's code point's sRGB's already
      if (!pngColourSpace(frame.png)) inSrgb(pixels, frame);
      shown = index;
      return pixels;
    },
  };
}
