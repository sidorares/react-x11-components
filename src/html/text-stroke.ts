// A text's stroke from what its glyphs cover, for an engine that hands over
// no outline of them (`strokePicture` in `paint.ts`): CoreText and
// DirectWrite. Pure, so what it draws is held with no display.

/**
 * How much of each pixel a line `stroke` wide along the edge of a shape
 * covers, half of it either side, from how much of each the shape does: a
 * byte a pixel, row by row, as `layout.coverage()` answers.
 *
 * A pixel the edge goes through says where in it by how much of it is
 * covered, so the edge is as far from another pixel's middle as that pixel
 * is, less that. The line is then the shape grown by half the stroke, less
 * the shape shrunk by as much. Added in squares, as a distance field adds
 * them, a pixel's part goes missing a pixel or two away, and the line comes
 * out stepped.
 */
export function strokeCoverage(
  shape: Uint8Array,
  width: number,
  height: number,
  stroke: number,
): Uint8Array {
  const half = stroke / 2;
  const reach = Math.ceil(half + 1);
  const count = width * height;
  // how far each pixel's middle is from the shape, and from what is not it,
  // below nothing for one past the edge
  const outer = new Float32Array(count);
  const inner = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const part = shape[i] / 255;
    outer[i] = part > 0 ? 0.5 - part : reach + 1;
    inner[i] = part < 1 ? part - 0.5 : reach + 1;
  }
  const around: [number, number, number][] = [];
  for (let dy = -reach; dy <= reach; dy += 1) {
    for (let dx = -reach; dx <= reach; dx += 1) {
      const far = Math.hypot(dx, dy);
      if (far > 0 && far <= reach + 0.5) around.push([dx, dy, far]);
    }
  }
  const out = new Uint8Array(count);
  for (let y = 0, i = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, i += 1) {
      const at = shape[i];
      // only a pixel at the edge says anything the ones past it do not
      if (
        (x === 0 || shape[i - 1] === at) &&
        (x === width - 1 || shape[i + 1] === at) &&
        (y === 0 || shape[i - width] === at) &&
        (y === height - 1 || shape[i + width] === at) &&
        (at === 0 || at === 255)
      ) {
        continue;
      }
      const part = at / 255;
      for (const [dx, dy, far] of around) {
        const px = x + dx;
        const py = y + dy;
        if (px < 0 || py < 0 || px >= width || py >= height) continue;
        const p = i + dy * width + dx;
        if (at > 0 && far + 0.5 - part < outer[p]) outer[p] = far + 0.5 - part;
        if (at < 255 && far + part - 0.5 < inner[p])
          inner[p] = far + part - 0.5;
      }
    }
  }
  for (let i = 0; i < count; i += 1) {
    const grown = Math.min(1, half - outer[i] + 0.5);
    const kept = Math.min(1, half - inner[i] + 0.5);
    if (grown > 0 && kept > 0 && grown + kept > 1) {
      out[i] = Math.round((grown + kept - 1) * 255);
    }
  }
  return out;
}
