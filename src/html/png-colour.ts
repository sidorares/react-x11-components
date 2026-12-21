// What a PNG's `cICP` chunk says of the colour space its samples are in,
// and the samples made sRGB's, which is the space the document is drawn in.
//
// Core's decoder reads no colour chunk, so a PNG whose `cICP` names Display
// P3 had its samples drawn as though they were sRGB's, paler than a browser
// draws them (PNG 3, 11.3.2.6; WPT's png/cicp-chunk, png/cICP-wins and
// png/apng/fDAT-inherits-cICP). A browser draws them in the space they are
// in, so here they are converted to sRGB as they are decoded, each sample
// clipped to it, as every context here draws in sRGB.
//
// Only primaries whose transfer is sRGB's are converted: Display P3's
// (primaries 12, transfer 13), and sRGB's own (1, 13), which needs nothing.
// Any other — BT.2020's, a PQ or an HLG transfer — needs a tone mapping no
// context here does, and is drawn as it was. A `cICP` wins over an `iCCP`,
// a `gAMA`, a `cHRM` and an `sRGB` (11.3.2.6), none of which is read here,
// so an image with both is converted by its `cICP` alone.

import { srgbLinear } from './icc.js';
import type { ColourTransform } from './icc.js';

/** The space a PNG's samples are in where that is not sRGB and they can be
 *  made sRGB's (`p3ToSrgb`): null for every other PNG, and for bytes that are
 *  no PNG. Only the chunks before the image data are read. */
export function pngColourSpace(bytes: Uint8Array): 'display-p3' | null {
  if (bytes.length < 33 || bytes[0] !== 0x89 || bytes[1] !== 0x50) return null;
  for (let at = 8; at + 12 <= bytes.length;) {
    const length =
      ((bytes[at] << 24) |
        (bytes[at + 1] << 16) |
        (bytes[at + 2] << 8) |
        bytes[at + 3]) >>>
      0;
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (name === 'IDAT' || name === 'IEND') return null;
    const body = at + 8;
    if (body + length > bytes.length) return null;
    if (name === 'cICP') {
      if (length !== 4) return null;
      const [primaries, transfer, matrix, full] = bytes.subarray(
        body,
        body + 4,
      );
      // RGB only, at full range, as PNG has every image (11.3.2.6)
      return primaries === 12 && transfer === 13 && matrix === 0 && full === 1
        ? 'display-p3'
        : null;
    }
    at = body + length + 4;
  }
  return null;
}

/** Linear Display P3 to linear sRGB, which CSS Color 4's matrices come to
 *  (`P3_TO_XYZ` then `XYZ_TO_LINEAR_SRGB` in `css/color.ts`). */
const P3_TO_SRGB = [
  1.2249401762805598, -0.22494017628055996, 0, -0.04205695470968816,
  1.042056954709688, 0, -0.019637554590334432, -0.07863604555063189,
  1.0982736001409663,
];

/** Display P3's samples as `toSrgb` makes them sRGB's. */
let p3: ColourTransform | null = null;

function encode(x: number): number {
  const v = x <= 0 ? 0 : x >= 1 ? 1 : x;
  return Math.round(
    (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055) * 255,
  );
}

/**
 * Straight RGBA whose colours are Display P3's made sRGB's, in place, each
 * clipped to sRGB. Its alpha is left as it is.
 */
export function p3ToSrgb(data: Uint8Array | Uint8ClampedArray): void {
  const lin = srgbLinear();
  p3 ??= { curves: [lin, lin, lin], matrix: P3_TO_SRGB };
  toSrgb(data, p3);
}

/**
 * Straight RGBA made sRGB's by a transform, in place, each colour clipped
 * to sRGB. Its alpha is left as it is. A colour is worked out once however
 * many pixels have it, which is most of an image's pixels.
 */
export function toSrgb(
  data: Uint8Array | Uint8ClampedArray,
  transform: ColourTransform,
): void {
  const [lr, lg, lb] = transform.curves;
  const m = transform.matrix;
  const seen = new Map<number, number>();
  let lastKey = -1;
  let last = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    if (key !== lastKey) {
      let out = seen.get(key);
      if (out === undefined) {
        const r = lr[data[i]];
        const g = lg[data[i + 1]];
        const b = lb[data[i + 2]];
        out =
          (encode(m[0] * r + m[1] * g + m[2] * b) << 16) |
          (encode(m[3] * r + m[4] * g + m[5] * b) << 8) |
          encode(m[6] * r + m[7] * g + m[8] * b);
        if (seen.size < 1 << 16) seen.set(key, out);
      }
      lastKey = key;
      last = out;
    }
    data[i] = last >> 16;
    data[i + 1] = (last >> 8) & 0xff;
    data[i + 2] = last & 0xff;
  }
}

/**
 * A PNG's `iCCP` profile, still compressed, as its chunk holds it: null
 * where it has none before its image data, or a `cICP`, which wins over it
 * (PNG 3, 11.3.2.6), or for bytes that are no PNG.
 */
export function pngProfile(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 33 || bytes[0] !== 0x89 || bytes[1] !== 0x50) return null;
  let profile: Uint8Array | null = null;
  for (let at = 8; at + 12 <= bytes.length;) {
    const length =
      ((bytes[at] << 24) |
        (bytes[at + 1] << 16) |
        (bytes[at + 2] << 8) |
        bytes[at + 3]) >>>
      0;
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (name === 'IDAT' || name === 'IEND') break;
    const body = at + 8;
    if (body + length > bytes.length) return null;
    if (name === 'cICP') return null;
    if (name === 'iCCP' && !profile) {
      // a name of up to 79 bytes, its NUL, and the compression method,
      // which is deflate's alone
      const nul = bytes.subarray(body, body + Math.min(length, 81)).indexOf(0);
      if (nul > 0 && bytes[body + nul + 1] === 0) {
        profile = bytes.subarray(body + nul + 2, body + length);
      }
    }
    at = body + length + 4;
  }
  return profile;
}
