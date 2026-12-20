// An image's embedded ICC profile, as the transform that makes its samples
// sRGB's (CSS Color 4, 4.1, "tagged images"; PNG 3, 11.3.2.7, iCCP; JPEG's
// APP2 ICC_PROFILE). Core's decoders read no profile, so a photograph tagged
// Display P3 was drawn paler than a browser draws it, and an image whose
// profile swaps its primaries was drawn in the wrong colours (WPT's
// css-color/tagged-images-*).
//
// Only the matrix-and-curves profiles are read: an RGB profile whose
// connection space is XYZ, with a colourant and a tone curve a channel. That
// is what a camera, an editor and a browser write for an RGB image. A profile
// of lookup tables, a grey or a CMYK one, and one that comes to sRGB within a
// level, are no transform, and the image is drawn as decoded.

/** Linear samples from each channel's code values, and the matrix that
 *  makes them linear sRGB. */
export interface ColourTransform {
  curves: [Float64Array, Float64Array, Float64Array];
  matrix: readonly number[];
}

/** XYZ, relative to a D50 white as a profile's connection space is, to
 *  linear sRGB: CSS Color 4's `XYZ_TO_LINEAR_SRGB` after its Bradford
 *  `D50_TO_D65`, as an ICC profile's colourants are adapted to D50 by
 *  Bradford (ICC.1, Annex E). */
const XYZ_D50_TO_LINEAR_SRGB = [
  3.1341358529001173, -1.6173859980180427, -0.4906622179110973,
  -0.9787954765557777, 1.9162543773959886, 0.0334428733903669,
  0.07195539255794736, -0.22897675981518203, 1.4053860351131182,
];

let srgbCurve: Float64Array | null = null;

/** sRGB's own tone curve, a code value to its linear sample. */
export function srgbLinear(): Float64Array {
  if (!srgbCurve) {
    srgbCurve = new Float64Array(256);
    for (let i = 0; i < 256; i += 1) {
      const x = i / 255;
      srgbCurve[i] = x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    }
  }
  return srgbCurve;
}

/** The transform a profile's bytes say, or null where it is none this
 *  reads, or one that comes to sRGB's. */
export function profileTransform(icc: Uint8Array): ColourTransform | null {
  if (icc.length < 132) return null;
  const view = new DataView(icc.buffer, icc.byteOffset, icc.byteLength);
  const tag4 = (at: number): string =>
    String.fromCharCode(icc[at], icc[at + 1], icc[at + 2], icc[at + 3]);
  if (tag4(16) !== 'RGB ' || tag4(20) !== 'XYZ ') return null;
  const count = view.getUint32(128);
  if (count > 1000 || 132 + count * 12 > icc.length) return null;
  const tags = new Map<string, [number, number]>();
  for (let i = 0; i < count; i += 1) {
    const at = 132 + i * 12;
    const offset = view.getUint32(at + 4);
    const size = view.getUint32(at + 8);
    if (offset + size > icc.length || size < 8) continue;
    tags.set(tag4(at), [offset, size]);
  }
  const xyz = (name: string): number[] | null => {
    const tag = tags.get(name);
    if (!tag || tag[1] < 20 || tag4(tag[0]) !== 'XYZ ') return null;
    return [0, 1, 2].map((k) => view.getInt32(tag[0] + 8 + k * 4) / 65536);
  };
  const r = xyz('rXYZ');
  const g = xyz('gXYZ');
  const b = xyz('bXYZ');
  if (!r || !g || !b) return null;
  const curves = ['rTRC', 'gTRC', 'bTRC'].map((name) => {
    const tag = tags.get(name);
    return tag ? toneCurve(view, tag[0], tag[1]) : null;
  });
  if (!curves[0] || !curves[1] || !curves[2]) return null;
  const toXyz = [r[0], g[0], b[0], r[1], g[1], b[1], r[2], g[2], b[2]];
  const matrix = multiply(XYZ_D50_TO_LINEAR_SRGB, toXyz);
  const transform: ColourTransform = {
    curves: curves as [Float64Array, Float64Array, Float64Array],
    matrix,
  };
  return isSrgb(transform) ? null : transform;
}

/** A `curv` or a `para` tone curve, sampled at each code value. */
function toneCurve(
  view: DataView,
  at: number,
  size: number,
): Float64Array | null {
  const type = String.fromCharCode(
    view.getUint8(at),
    view.getUint8(at + 1),
    view.getUint8(at + 2),
    view.getUint8(at + 3),
  );
  const out = new Float64Array(256);
  if (type === 'curv') {
    const n = view.getUint32(at + 8);
    if (12 + n * 2 > size) return null;
    if (n === 0) {
      for (let i = 0; i < 256; i += 1) out[i] = i / 255;
    } else if (n === 1) {
      const gamma = view.getUint16(at + 12) / 256;
      for (let i = 0; i < 256; i += 1) out[i] = (i / 255) ** gamma;
    } else {
      for (let i = 0; i < 256; i += 1) {
        const x = (i / 255) * (n - 1);
        const lo = Math.floor(x);
        const hi = Math.min(n - 1, lo + 1);
        const a = view.getUint16(at + 12 + lo * 2) / 65535;
        const b = view.getUint16(at + 12 + hi * 2) / 65535;
        out[i] = a + (b - a) * (x - lo);
      }
    }
    return out;
  }
  if (type === 'para') {
    const fn = view.getUint16(at + 8);
    const counts = [1, 3, 4, 5, 7];
    if (fn > 4 || 12 + counts[fn] * 4 > size) return null;
    const p = Array.from(
      { length: counts[fn] },
      (_, k) => view.getInt32(at + 12 + k * 4) / 65536,
    );
    const [g, a = 1, b = 0, c = 0, d = 0, e = 0, f = 0] = p;
    for (let i = 0; i < 256; i += 1) {
      const x = i / 255;
      let y: number;
      switch (fn) {
        case 0:
          y = x ** g;
          break;
        case 1:
          y = x >= -b / a ? (a * x + b) ** g : 0;
          break;
        case 2:
          y = x >= -b / a ? (a * x + b) ** g + c : c;
          break;
        case 3:
          y = x >= d ? (a * x + b) ** g : c * x;
          break;
        default:
          y = x >= d ? (a * x + b) ** g + e : c * x + f;
      }
      out[i] = Number.isFinite(y) ? y : 0;
    }
    return out;
  }
  return null;
}

function multiply(a: readonly number[], b: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      out.push(
        a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j],
      );
    }
  }
  return out;
}

/** Whether a transform changes no code value by more than a hair: sRGB's
 *  own profile, which most photographs that carry one carry. */
function isSrgb(t: ColourTransform): boolean {
  const lin = srgbLinear();
  for (let k = 0; k < 9; k += 1) {
    if (Math.abs(t.matrix[k] - (k % 4 === 0 ? 1 : 0)) > 0.002) return false;
  }
  for (const curve of t.curves) {
    for (let i = 0; i < 256; i += 1) {
      if (Math.abs(curve[i] - lin[i]) > 0.002) return false;
    }
  }
  return true;
}

/** A JPEG's ICC profile, its APP2 `ICC_PROFILE` segments joined in their
 *  order; null where it has none, or before its image data. */
export function jpegProfile(bytes: Uint8Array): Uint8Array | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const parts: [number, Uint8Array][] = [];
  for (let at = 2; at + 4 <= bytes.length;) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    // the image data, or its end: what is after it is nobody's profile
    if (marker === 0xda || marker === 0xd9) break;
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    const body = at + 4;
    if (length < 2 || body + length - 2 > bytes.length) return null;
    if (
      marker === 0xe2 &&
      length > 16 &&
      String.fromCharCode(...bytes.subarray(body, body + 11)) === 'ICC_PROFILE'
    ) {
      parts.push([
        bytes[body + 12],
        bytes.subarray(body + 14, at + 2 + length),
      ]);
    }
    at += 2 + length;
  }
  if (!parts.length) return null;
  parts.sort((a, b) => a[0] - b[0]);
  const total = parts.reduce((sum, [, part]) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const [, part] of parts) {
    out.set(part, off);
    off += part.length;
  }
  return out;
}
