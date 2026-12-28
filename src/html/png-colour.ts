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
// that over an `sRGB`, and that over a `gAMA` and a `cHRM` (11.3.2.6): so an
// image is converted by the first of them it has alone.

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

/** Linear sRGB to linear Display P3: `P3_TO_SRGB`'s inverse. */
const SRGB_TO_P3 = [
  0.8224621208803329, 0.17753787911966717, 0, 0.033194198850176386,
  0.9668058011498235, 0, 0.017082630655418535, 0.07239744066396332,
  0.9105199286806182,
];

/** How far past sRGB's gamut a linear sample has to be for its clipping to
 *  move it: half a level at the bottom of the curve, less at its top. */
const PAST = 0.5 / 255 / 12.92;

/**
 * Straight RGBA whose colours are Display P3's made sRGB's, in place, each
 * clipped to sRGB. Its alpha is left as it is. With `wide`, the colours as
 * they were where clipping moved one (what `toSrgb` answers).
 */
export function p3ToSrgb(
  data: Uint8Array | Uint8ClampedArray,
  wide = false,
): Uint8ClampedArray | null {
  const kept = wide ? new Uint8ClampedArray(data) : null;
  const lin = srgbLinear();
  p3 ??= { curves: [lin, lin, lin], matrix: P3_TO_SRGB };
  return toSrgb(data, p3, wide) ? kept : null;
}

/**
 * Straight RGBA made sRGB's by a transform, in place, each colour clipped
 * to sRGB. Its alpha is left as it is. A colour is worked out once however
 * many pixels have it, which is most of an image's pixels.
 *
 * With `wide`, the same colours in Display P3 (each clipped to it) where
 * clipping to sRGB moved one, which a display-p3 canvas draws the image
 * from (HTML 4.12.5.1.14 converts an image to the canvas's space, and
 * through sRGB that is the clipped colour); null where none was moved, as
 * the sRGB pixels then come to the same.
 */
export function toSrgb(
  data: Uint8Array | Uint8ClampedArray,
  transform: ColourTransform,
  wide = false,
): Uint8ClampedArray | null {
  const [lr, lg, lb] = transform.curves;
  const m = transform.matrix;
  const n = SRGB_TO_P3;
  const seen = new Map<number, number>();
  const seenWide = wide ? new Map<number, number>() : null;
  const p3 = wide ? new Uint8ClampedArray(data.length) : null;
  let clipped = false;
  let lastKey = -1;
  let last = 0;
  let lastWide = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    if (key !== lastKey) {
      let out = seen.get(key);
      let outWide = seenWide?.get(key);
      if (out === undefined || (seenWide && outWide === undefined)) {
        const r = lr[data[i]];
        const g = lg[data[i + 1]];
        const b = lb[data[i + 2]];
        const sr = m[0] * r + m[1] * g + m[2] * b;
        const sg = m[3] * r + m[4] * g + m[5] * b;
        const sb = m[6] * r + m[7] * g + m[8] * b;
        out = (encode(sr) << 16) | (encode(sg) << 8) | encode(sb);
        if (seen.size < 1 << 16) seen.set(key, out);
        if (seenWide) {
          if (
            sr < -PAST ||
            sg < -PAST ||
            sb < -PAST ||
            sr > 1 + PAST ||
            sg > 1 + PAST ||
            sb > 1 + PAST
          ) {
            clipped = true;
          }
          outWide =
            (encode(n[0] * sr + n[1] * sg + n[2] * sb) << 16) |
            (encode(n[3] * sr + n[4] * sg + n[5] * sb) << 8) |
            encode(n[6] * sr + n[7] * sg + n[8] * sb);
          if (seenWide.size < 1 << 16) seenWide.set(key, outWide);
        }
      }
      lastKey = key;
      last = out;
      lastWide = outWide ?? 0;
    }
    if (p3) {
      p3[i] = lastWide >> 16;
      p3[i + 1] = (lastWide >> 8) & 0xff;
      p3[i + 2] = lastWide & 0xff;
      p3[i + 3] = data[i + 3];
    }
    data[i] = last >> 16;
    data[i + 1] = (last >> 8) & 0xff;
    data[i + 2] = last & 0xff;
  }
  return clipped ? p3 : null;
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

/** sRGB's primaries and white as a `cHRM` writes them, and XYZ to linear
 *  sRGB (CSS Color 4). */
const SRGB_CHRM = [31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000];
const XYZ_TO_SRGB = [
  3.2409699419045226, -1.537383177570094, -0.4986107602930034,
  -0.9692436362808796, 1.8759675015077202, 0.04155505740717559,
  0.05563007969699366, -0.20397695888897652, 1.0569715142428786,
];

/**
 * What a PNG's `gAMA` and `cHRM` chunks say of its samples: a power, and
 * its primaries where they are not sRGB's (PNG 3, 11.3.2.1 and 11.3.2.2).
 * Null where a chunk that wins over them is there, or either is missing: a
 * `gAMA` alone is honoured by Chrome and not by Firefox. A white that is not
 * D65 is left unread, as it would have to be adapted to it.
 */
export function pngGamma(bytes: Uint8Array): ColourTransform | null {
  if (bytes.length < 33 || bytes[0] !== 0x89 || bytes[1] !== 0x50) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let gamma = 0;
  let chrm: number[] | null = null;
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = view.getUint32(at);
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (name === 'IDAT' || name === 'IEND') break;
    const body = at + 8;
    if (body + length > bytes.length) return null;
    if (name === 'cICP' || name === 'iCCP' || name === 'sRGB') return null;
    if (name === 'gAMA' && length === 4) gamma = view.getUint32(body);
    if (name === 'cHRM' && length === 32) {
      chrm = SRGB_CHRM.map((_, i) => view.getUint32(body + i * 4));
    }
    at = body + length + 4;
  }
  if (!gamma || !chrm) return null;
  const curve = new Float64Array(256);
  for (let i = 0; i < 256; i += 1) curve[i] = (i / 255) ** (100000 / gamma);
  const near = (from: number, to: number): boolean =>
    chrm
      .slice(from, to)
      .every((v, i) => Math.abs(v - SRGB_CHRM[from + i]) < 20);
  if (!near(0, 2)) return null;
  const matrix = near(2, 8)
    ? [1, 0, 0, 0, 1, 0, 0, 0, 1]
    : fromPrimaries(chrm.map((v) => v / 100000));
  return matrix && { curves: [curve, curve, curve], matrix };
}

/** Linear samples of a space of these white and primaries, each an x and a
 *  y, to linear sRGB; null where they enclose nothing. */
function fromPrimaries(c: number[]): number[] | null {
  const column = (at: number): number[] => [
    c[at] / c[at + 1],
    1,
    (1 - c[at] - c[at + 1]) / c[at + 1],
  ];
  if ([1, 3, 5, 7].some((at) => !(c[at] > 0))) return null;
  const [w, r, g, b] = [0, 2, 4, 6].map(column);
  const det = (x: number[], y: number[], z: number[]): number =>
    x[0] * (y[1] * z[2] - y[2] * z[1]) -
    y[0] * (x[1] * z[2] - x[2] * z[1]) +
    z[0] * (x[1] * y[2] - x[2] * y[1]);
  const all = det(r, g, b);
  if (Math.abs(all) < 1e-9) return null;
  // how much of each primary makes the white
  const by = [det(w, g, b) / all, det(r, w, b) / all, det(r, g, w) / all];
  const m = XYZ_TO_SRGB;
  const out: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    [r, g, b].forEach((p, j) => {
      const sum = m[i * 3] * p[0] + m[i * 3 + 1] * p[1] + m[i * 3 + 2] * p[2];
      out.push(sum * by[j]);
    });
  }
  return out;
}
