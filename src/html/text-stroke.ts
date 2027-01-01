// The stroke of text whose engine hands over no outlines: a band along the
// edges of its coverage, for a canvas's `strokeText` and for
// `-webkit-text-stroke` on the native backends.
import { SDF_CUTOFF, SDF_EDGE, distanceField } from '../internal/sdf.js';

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
  // as they are: a byte of a wide pen's field is a third of a texel
  const exact = new Float32Array(width * height).fill(Infinity);
  const field = distanceField(alpha, width, height, radius, 1, 0, exact);
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i += 1) {
    const distance = Math.abs(exact[i]);
    let reach = half + 0.5 - distance;
    if (reach < 1 && reach > -1 && sharp(alpha, field, width, i, distance)) {
      reach += 0.5;
    }
    out[i] = reach >= 1 ? 255 : reach <= 0 ? 0 : reach * 255;
  }
  return out;
}

/**
 * Whether the edge nearest a texel falls between two, with none part covered.
 * A field measures from such an edge as though it ran through the centre of
 * the texel past it, half a texel out, and a stroke along one came out a texel
 * thin: a box's sides, where its top and bottom were right.
 */
function sharp(
  alpha: Uint8Array,
  field: Uint8Array,
  width: number,
  at: number,
  distance: number,
): boolean {
  const x = at % width;
  const y = (at - x) / width;
  const height = alpha.length / width;
  if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) return false;
  let nx = field[at + 1] - field[at - 1];
  let ny = field[at + width] - field[at - width];
  const length = Math.hypot(nx, ny);
  if (!length) return false;
  // the field rises to the edge from outside it, and on past it
  const way = field[at] > SDF_EDGE * 255 ? -1 : 1;
  nx *= way / length;
  ny *= way / length;
  const across = (ux: number, uy: number): boolean => {
    let least = 255;
    let most = 0;
    for (let step = -1.5; step <= 1; step += 1) {
      const ex = Math.round(x + ux * (distance + step));
      const ey = Math.round(y + uy * (distance + step));
      if (ex < 0 || ey < 0 || ex >= width || ey >= height) return false;
      const a = alpha[ey * width + ex];
      if (a > 0 && a < 255) return false;
      least = Math.min(least, a);
      most = Math.max(most, a);
    }
    return most - least === 255;
  };
  if (across(nx, ny)) return true;
  // as near to two edges, inside a corner, where the field rises to neither:
  // each is straight across or straight down
  return (
    Math.min(Math.abs(nx), Math.abs(ny)) > 0.3 &&
    (across(Math.sign(nx), 0) || across(0, Math.sign(ny)))
  );
}
