// A JPEG XL's image header (ISO/IEC 18181-1, annex D), read for the four
// things jxl-oxide does not hand over, or says wrongly: the size before it
// is loaded, whether the image is animated, the length of an animation's
// tick, and whether its colours are premultiplied by its alpha.
//
// A header is a run of bits, least significant first, whose fields have no
// fixed place: each is read in its turn up to the alpha channel, and none
// after it. A module that imports nothing, so that it is asserted with no
// decoder installed.

/** What a JPEG XL's header says. */
export interface JxlHeader {
  /** Its size as it is shown, its orientation applied. */
  width: number;
  height: number;
  /** An animation's ticks a second, or null for a still image. */
  ticks: number | null;
  /** Whether its colours are premultiplied by its alpha ("associated"). */
  premultiplied: boolean;
}

/** Bits from the front of a codestream; past its end they throw. */
class Bits {
  private _at = 0;
  constructor(private readonly _bytes: Uint8Array) {}

  /** `n` bits, at most 32. */
  u(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i += 1, this._at += 1) {
      const byte = this._bytes[this._at >> 3];
      if (byte === undefined) throw new RangeError('a header cut short');
      if ((byte >> (this._at & 7)) & 1) v += 2 ** i;
    }
    return v;
  }

  bool(): boolean {
    return this.u(1) === 1;
  }

  /** `U32()`: two bits that pick one of four, each a number to add to so
   *  many bits. */
  u32(...of: readonly [number, number][]): number {
    const [add, bits] = of[this.u(2)];
    return add + this.u(bits);
  }

  /** `Enum()`. */
  enum(): number {
    return this.u32([0, 0], [1, 0], [2, 4], [18, 6]);
  }
}

/** The fixed ratios a size may say its width by, from 1. */
const RATIOS = [1, 1, 12 / 10, 4 / 3, 3 / 2, 16 / 9, 5 / 4, 2];

function sizeOf(bits: Bits): [number, number] {
  const small = bits.bool();
  const side = (): number =>
    small ? (bits.u(5) + 1) * 8 : bits.u32([1, 9], [1, 13], [1, 18], [1, 30]);
  const height = side();
  const ratio = bits.u(3);
  // the ratio of two whole numbers a hair under a whole product is that one
  const width = ratio ? Math.floor(height * RATIOS[ratio] + 1e-6) : side();
  return [width, height];
}

function skipPreview(bits: Bits): void {
  const div8 = bits.bool();
  const side = (): number =>
    div8
      ? bits.u32([16, 0], [32, 0], [1, 5], [33, 9])
      : bits.u32([1, 6], [65, 8], [321, 10], [1345, 12]);
  side();
  if (bits.u(3) === 0) side();
}

function skipBitDepth(bits: Bits): void {
  if (bits.bool()) {
    bits.u32([32, 0], [16, 0], [24, 0], [1, 6]);
    bits.u(4);
  } else {
    bits.u32([8, 0], [10, 0], [12, 0], [1, 6]);
  }
}

/** Whether the first alpha channel among the extra ones is premultiplied. */
function associatedAlpha(bits: Bits): boolean {
  const channels = bits.u32([0, 0], [1, 0], [2, 4], [1, 12]);
  for (let i = 0; i < channels; i += 1) {
    // all of it as by default: an 8-bit alpha channel, not premultiplied
    if (bits.bool()) return false;
    const type = bits.enum();
    skipBitDepth(bits);
    bits.u32([0, 0], [3, 0], [4, 0], [1, 3]);
    const name = bits.u32([0, 0], [0, 4], [16, 5], [48, 10]);
    for (let k = 0; k < name; k += 1) bits.u(8);
    if (type === 0) return bits.bool();
    // a spot colour's four half floats, and a colour filter array's channel
    if (type === 2) for (let k = 0; k < 4; k += 1) bits.u(16);
    else if (type === 5) bits.u32([1, 0], [0, 2], [3, 4], [19, 8]);
  }
  return false;
}

/** The codestream a file holds, or as much of its start as its first box of
 *  one does: all of it where it is bare. */
function codestream(bytes: Uint8Array): Uint8Array | null {
  if (bytes[0] === 0xff && bytes[1] === 0x0a) return bytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 0; at + 8 <= bytes.length;) {
    let size = view.getUint32(at);
    let body = at + 8;
    if (size === 1) {
      if (at + 16 > bytes.length) return null;
      size = view.getUint32(at + 8) * 2 ** 32 + view.getUint32(at + 12);
      body = at + 16;
    }
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const end = size === 0 ? bytes.length : at + size;
    if (end < body) return null;
    if (type === 'jxlc') return bytes.subarray(body, end);
    // one of several parts, its number before it
    if (type === 'jxlp') return bytes.subarray(body + 4, end);
    at = end;
  }
  return null;
}

/** The header of a JPEG XL, or null where the bytes are none, or are cut
 *  short of it. */
export function readJxlHeader(bytes: Uint8Array): JxlHeader | null {
  try {
    const stream = codestream(bytes);
    if (!stream || stream[0] !== 0xff || stream[1] !== 0x0a) return null;
    const bits = new Bits(stream.subarray(2));
    const [width, height] = sizeOf(bits);
    const out: JxlHeader = {
      width,
      height,
      ticks: null,
      premultiplied: false,
    };
    // all of the metadata as by default
    if (bits.bool()) return out;
    if (bits.bool()) {
      // an orientation past 4 turns the image on its side
      if (bits.u(3) >= 4) {
        out.width = height;
        out.height = width;
      }
      if (bits.bool()) sizeOf(bits);
      if (bits.bool()) skipPreview(bits);
      if (bits.bool()) {
        const num = bits.u32([100, 0], [1000, 0], [1, 10], [1, 30]);
        const den = bits.u32([1, 0], [1001, 0], [1, 8], [1, 10]);
        out.ticks = num / den;
        bits.u32([0, 0], [0, 3], [0, 16], [0, 32]);
        bits.bool();
      }
    }
    skipBitDepth(bits);
    bits.bool();
    out.premultiplied = associatedAlpha(bits);
    return out;
  } catch {
    return null;
  }
}
