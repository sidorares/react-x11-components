// The stroke of text whose engine hands over no outlines: a band along the
// edges of its coverage, for a canvas's `strokeText` and for
// `-webkit-text-stroke` on the native backends.
import { SDF_CUTOFF, distanceField } from '../internal/sdf.js';

/**
 * The band of a pen of width `pen` along a coverage's edges, from its distance
 * field. An engine hands over no outlines on every backend, so a join here
 * is round whatever the context's is, and no dash is drawn.
 */
export function strokeOf(
  alpha: Uint8Array,
  width: number,
  height: number,
  pen: number,
): Uint8Array {
  const half = pen / 2;
  // a field reaches a quarter as far inside as out, and each has to reach
  // past the pen's edge
  const radius = (half + 1) / SDF_CUTOFF;
  // a field measures from an edge that falls between two texels as though it
  // ran through the centre of the one past it, half a texel out; one with no
  // antialiased texel has every edge so, and its stroke was a texel thin
  const off = alpha.some((v) => v > 0 && v < 255) ? 0 : 0.5;
  const field = distanceField(alpha, width, height, radius, 1, 0);
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i += 1) {
    const distance = radius * (1 - field[i] / 255 - SDF_CUTOFF);
    const reach = half + 0.5 + off - Math.abs(distance);
    out[i] = reach >= 1 ? 255 : reach <= 0 ? 0 : reach * 255;
  }
  return out;
}
