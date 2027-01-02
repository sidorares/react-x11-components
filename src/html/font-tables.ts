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

/** Whether a face's file lists a table; false where it carries no file. */
export function hasTable(face: unknown, tag: string): boolean {
  return fileOf(face)?.directory?.tables?.[tag] !== undefined;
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
 * has and its v2.0.4-windowkit.6, the release ntk 8.32.1 vendors, does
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

/**
 * How far a face's MVAR table moves one of its metrics (`undo`, the
 * underline offset, `unds`, its size, …), in its own units, at the axis
 * values given (OpenType's MVAR, item variation store and `avar`): 0 where
 * it has no such table or names no such metric, and at its default instance.
 * fontkit applies no MVAR, so a variable face's `post` reads its default
 * instance's underline at every value of its axes (WPT's
 * css-text-decor/text-decoration-thickness-from-font-variable).
 */
export function metricDeltaOf(
  face: unknown,
  tag: string,
  at: Readonly<Record<string, number>>,
): number {
  const mvar = tableBytesOf(face, 'MVAR');
  const fvar = mvar && tableBytesOf(face, 'fvar');
  if (!mvar || !fvar || mvar.byteLength < 12) return 0;
  const coords = normalizedCoords(fvar, tableBytesOf(face, 'avar'), at);
  if (!coords.some((c) => c !== 0)) return 0;
  const m = new DataView(mvar.buffer, mvar.byteOffset, mvar.byteLength);
  const recordSize = m.getUint16(6);
  const count = m.getUint16(8);
  const store = m.getUint16(10);
  for (let i = 0; i < count; i++) {
    const r = 12 + i * recordSize;
    if (r + 8 > mvar.byteLength) break;
    const name = String.fromCharCode(
      mvar[r],
      mvar[r + 1],
      mvar[r + 2],
      mvar[r + 3],
    );
    if (name !== tag) continue;
    return storeDelta(m, store, m.getUint16(r + 4), m.getUint16(r + 6), coords);
  }
  return 0;
}

/** The axis values given, in `fvar`'s order, each normalized to -1…1 from
 *  its default and mapped through `avar` where there is one. */
function normalizedCoords(
  fvar: Uint8Array,
  avar: Uint8Array | null,
  at: Readonly<Record<string, number>>,
): number[] {
  const f = new DataView(fvar.buffer, fvar.byteOffset, fvar.byteLength);
  const offset = f.getUint16(4);
  const axes = f.getUint16(8);
  const size = f.getUint16(10);
  const out: number[] = [];
  for (let i = 0; i < axes; i++) {
    const a = offset + i * size;
    if (a + 16 > fvar.byteLength) break;
    const tag = String.fromCharCode(
      fvar[a],
      fvar[a + 1],
      fvar[a + 2],
      fvar[a + 3],
    );
    const min = f.getInt32(a + 4) / 65536;
    const def = f.getInt32(a + 8) / 65536;
    const max = f.getInt32(a + 12) / 65536;
    const v = Math.min(max, Math.max(min, at[tag] ?? def));
    out.push(
      v < def
        ? def > min
          ? (v - def) / (def - min)
          : 0
        : max > def
          ? (v - def) / (max - def)
          : 0,
    );
  }
  if (!avar || avar.byteLength < 8) return out;
  const v = new DataView(avar.buffer, avar.byteOffset, avar.byteLength);
  let p = 8;
  for (let i = 0; i < Math.min(v.getUint16(6), out.length); i++) {
    const pairs = v.getUint16(p);
    p += 2;
    const map: [number, number][] = [];
    for (let k = 0; k < pairs && p + 4 <= avar.byteLength; k++, p += 4) {
      map.push([v.getInt16(p) / 16384, v.getInt16(p + 2) / 16384]);
    }
    const c = out[i];
    for (let k = 1; k < map.length; k++) {
      const [a0, b0] = map[k - 1];
      const [a1, b1] = map[k];
      if (c >= a0 && c <= a1) {
        out[i] = a1 === a0 ? b0 : b0 + ((c - a0) / (a1 - a0)) * (b1 - b0);
        break;
      }
    }
  }
  return out;
}

/** A delta set's value at normalized coordinates, from an item variation
 *  store at `store` in the table `m` views. */
function storeDelta(
  m: DataView,
  store: number,
  outer: number,
  inner: number,
  coords: readonly number[],
): number {
  const regionList = store + m.getUint32(store + 2);
  const dataCount = m.getUint16(store + 6);
  if (outer >= dataCount) return 0;
  const data = store + m.getUint32(store + 8 + outer * 4);
  const items = m.getUint16(data);
  const wordWord = m.getUint16(data + 2);
  const long = (wordWord & 0x8000) !== 0;
  const words = wordWord & 0x7fff;
  const regions = m.getUint16(data + 4);
  if (inner >= items) return 0;
  const indexes: number[] = [];
  for (let i = 0; i < regions; i++) indexes.push(m.getUint16(data + 6 + i * 2));
  const rowSize = words * (long ? 4 : 2) + (regions - words) * (long ? 2 : 1);
  let p = data + 6 + regions * 2 + inner * rowSize;
  const axisCount = m.getUint16(regionList);
  let sum = 0;
  for (let i = 0; i < regions; i++) {
    let delta: number;
    if (i < words) {
      delta = long ? m.getInt32(p) : m.getInt16(p);
      p += long ? 4 : 2;
    } else {
      delta = long ? m.getInt16(p) : m.getInt8(p);
      p += long ? 2 : 1;
    }
    let scalar = 1;
    const region = regionList + 4 + indexes[i] * axisCount * 6;
    for (let a = 0; a < axisCount && scalar !== 0; a++) {
      const start = m.getInt16(region + a * 6) / 16384;
      const peak = m.getInt16(region + a * 6 + 2) / 16384;
      const end = m.getInt16(region + a * 6 + 4) / 16384;
      const c = coords[a] ?? 0;
      if (start > peak || peak > end || peak === 0) continue;
      if (start < 0 && end > 0) continue;
      if (c === peak) continue;
      if (c <= start || c >= end) scalar = 0;
      else if (c < peak) scalar *= (c - start) / (peak - start);
      else scalar *= (end - c) / (end - peak);
    }
    sum += delta * scalar;
  }
  return sum;
}

/**
 * Whether a face has a glyph for a character followed by a variation
 * selector: whether its `cmap` lists the sequence (format 14), as the
 * character's own glyph or as another. False where it carries no file.
 */
export function hasSequence(
  face: unknown,
  point: number,
  selector: number,
): boolean {
  if (!face || typeof face !== 'object') return false;
  let known = SEQUENCES.get(face);
  if (known === undefined) {
    known = sequencesOf(face);
    SEQUENCES.set(face, known);
  }
  const { view, selectors } = known;
  const at = selectors.get(selector);
  if (!view || !at) return false;
  const u24 = (o: number): number =>
    (view.getUint8(o) << 16) | view.getUint16(o + 1);
  const [own, other] = at;
  if (own) {
    const count = view.getUint32(own);
    for (let i = 0, o = own + 4; i < count; i += 1, o += 4) {
      const start = u24(o);
      if (point >= start && point <= start + view.getUint8(o + 3)) return true;
    }
  }
  if (other) {
    const count = view.getUint32(other);
    for (let i = 0, o = other + 4; i < count; i += 1, o += 5) {
      if (u24(o) === point) return true;
    }
  }
  return false;
}

interface Sequences {
  view: DataView | null;
  /** By variation selector, where its two lists are, 0 for none. */
  selectors: Map<number, [number, number]>;
}
const SEQUENCES = new WeakMap<object, Sequences>();

function sequencesOf(face: object): Sequences {
  const selectors = new Map<number, [number, number]>();
  try {
    const cmap = tableBytesOf(face, 'cmap');
    if (!cmap) return { view: null, selectors };
    const view = new DataView(cmap.buffer, cmap.byteOffset, cmap.byteLength);
    for (let i = 0, n = view.getUint16(2); i < n; i += 1) {
      const table = view.getUint32(4 + 8 * i + 4);
      if (view.getUint16(table) !== 14) continue;
      for (let k = 0, m = view.getUint32(table + 6); k < m; k += 1) {
        const o = table + 10 + 11 * k;
        const own = view.getUint32(o + 3);
        const other = view.getUint32(o + 7);
        selectors.set((view.getUint8(o) << 16) | view.getUint16(o + 1), [
          own && table + own,
          other && table + other,
        ]);
      }
    }
    return { view, selectors };
  } catch {
    return { view: null, selectors: new Map() };
  }
}
