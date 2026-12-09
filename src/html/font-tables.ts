// A face's OpenType tables, read from its own bytes where no text engine
// here reads them: ntk's faces carry the fontkit font they were opened as
// (`fk`), which knows where each table is and inflates a WOFF's, and nothing
// else is asked of it. A face that carries none — CoreText's,
// DirectWrite's — has no table to read.

/** A fontkit font, as far as this reads it: where a table's bytes are. */
interface FontkitLike {
  unitsPerEm: number;
  directory?: { tables?: Record<string, { length: number } | undefined> };
  _getTableStream?(tag: string): { buffer: Uint8Array; pos: number } | null;
}

function fileOf(face: unknown): FontkitLike | null {
  if (!face || typeof face !== 'object') return null;
  const fk = (face as { fk?: FontkitLike }).fk;
  return fk && typeof fk._getTableStream === 'function' ? fk : null;
}

/** A table's bytes, or null where the face has no such table, or carries
 *  no file to read it from. */
export function tableBytesOf(face: unknown, tag: string): Uint8Array | null {
  const fk = fileOf(face);
  const entry = fk?.directory?.tables?.[tag];
  if (!fk || !entry) return null;
  const stream = fk._getTableStream!(tag);
  if (!stream) return null;
  return stream.buffer.subarray(stream.pos, stream.pos + entry.length);
}

/** A face's units to the em, or 0 where it carries no file. */
export function unitsPerEmOf(face: unknown): number {
  return fileOf(face)?.unitsPerEm ?? 0;
}

/**
 * A glyph's advance down a vertical line, in its face's units, from the
 * face's `vhea` and `vmtx` tables; null where it has neither, or carries no
 * file to read them from. fontkit's own `advanceHeight` reads `vhea`'s
 * version as 16 bits where it is a Fixed, so every field after it a field
 * late, and the count of metrics 0: every advance it answers is 0, in
 * every font with a `vhea` (CSSHWOrientationTest.otf, WPT's, among them).
 * Fixed upstream by foliojs/fontkit#419, which windowkit/fontkit's master
 * has and its v2.0.4-windowkit.5, the release ntk 8.30.3 vendors, does
 * not: once ntk vendors a release with it, this reads `advanceHeight`
 * instead and the reach for `vhea` and `vmtx` goes.
 */
export function verticalAdvanceOf(face: unknown, glyph: number): number | null {
  if (!face || typeof face !== 'object') return null;
  let metrics = VERTICAL.get(face);
  if (metrics === undefined) {
    metrics = readVertical(face);
    VERTICAL.set(face, metrics);
  }
  if (!metrics) return null;
  const { bytes, count } = metrics;
  const at = 4 * Math.min(glyph, count - 1);
  return at >= 0 && at + 2 <= bytes.byteLength
    ? (bytes[at] << 8) | bytes[at + 1]
    : null;
}

interface VerticalMetrics {
  bytes: Uint8Array;
  /** numberOfLongVerMetrics: past it, a glyph has the last one's advance. */
  count: number;
}

const VERTICAL = new WeakMap<object, VerticalMetrics | null>();

function readVertical(face: unknown): VerticalMetrics | null {
  try {
    const vhea = tableBytesOf(face, 'vhea');
    const vmtx = tableBytesOf(face, 'vmtx');
    if (!vhea || !vmtx || vhea.byteLength < 36) return null;
    const count = (vhea[34] << 8) | vhea[35];
    return count > 0 ? { bytes: vmtx, count } : null;
  } catch {
    return null;
  }
}
