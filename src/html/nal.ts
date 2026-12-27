// H.264's and H.265's bitstreams, as far as WebCodecs needs them read and
// written: the two ways their NAL units are framed, the description that goes
// beside the one with no parameter sets in it (`avcC` and `hvcC`, ISO/IEC
// 14496-15), and what a sequence parameter set says of its pictures.
//
// The platform's codecs take and make Annex B, with the parameter sets in
// front of every key frame (core's `videoCodecs`); a page may ask for either
// form, and the one it is given by default is the other. So a page's chunk is
// converted on its way in and out, here, with no codec and no display: all of
// it is bytes in and bytes out.

/** The codecs whose streams are NAL units. */
export type NalCodec = 'h264' | 'hevc';

/** What `avcC` or `hvcC` says: how many bytes each unit's length takes, and
 *  the parameter sets, in the order they are listed. */
export interface NalDescription {
  lengthSize: number;
  sets: Uint8Array[];
}

/** A stream's colours by their code points (ITU-T H.273). */
export interface NalColour {
  primaries: number;
  transfer: number;
  matrix: number;
  fullRange: boolean;
}

/** What a sequence parameter set says of its pictures. */
export interface SequenceInfo {
  /** How many pictures may come before one that is shown ahead of them. */
  reorder: number;
  colour: NalColour | null;
}

/** A unit's type. */
export const unitType = (codec: NalCodec, unit: Uint8Array): number =>
  codec === 'h264' ? unit[0] & 0x1f : (unit[0] >> 1) & 0x3f;

/** Whether a unit is a parameter set: an SPS or a PPS, or HEVC's VPS. */
export function isParameterSet(codec: NalCodec, unit: Uint8Array): boolean {
  const type = unitType(codec, unit);
  return codec === 'h264' ? type === 7 || type === 8 : type >= 32 && type <= 34;
}

const isSequence = (codec: NalCodec, unit: Uint8Array): boolean =>
  unitType(codec, unit) === (codec === 'h264' ? 7 : 33);

/** Whether a unit is a slice of a picture. */
const isSlice = (codec: NalCodec, unit: Uint8Array): boolean => {
  const type = unitType(codec, unit);
  return codec === 'h264' ? type >= 1 && type <= 5 : type < 32;
};

/** Whether an access unit holds any of a picture. */
export const holdsPicture = (codec: NalCodec, units: Uint8Array[]): boolean =>
  units.some((unit) => isSlice(codec, unit));

/** Whether an access unit's picture resets the order pictures are shown in,
 *  so that all before it are shown before it: an IDR, or any of HEVC's
 *  random access pictures. */
export const startsOver = (codec: NalCodec, units: Uint8Array[]): boolean =>
  units.some((unit) => {
    const type = unitType(codec, unit);
    return codec === 'h264' ? type === 5 : type >= 16 && type <= 21;
  });

/** The units of an Annex B stream, their start codes taken off. */
export function annexBUnits(data: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  let begin = -1;
  const end = (at: number): void => {
    if (begin < 0) return;
    let to = at;
    // the zeros before a start code are its own, or trailing ones
    while (to > begin && data[to - 1] === 0) to--;
    if (to > begin) out.push(data.subarray(begin, to));
  };
  for (let i = 0; i + 2 < data.length; i++) {
    if (data[i] !== 0 || data[i + 1] !== 0 || data[i + 2] !== 1) continue;
    end(i);
    begin = i + 3;
    i += 2;
  }
  end(data.length);
  return out;
}

/** The units of a chunk whose units have their lengths before them, or null
 *  where the lengths do not come out at its end. */
export function lengthPrefixedUnits(
  data: Uint8Array,
  lengthSize: number,
): Uint8Array[] | null {
  const out: Uint8Array[] = [];
  let at = 0;
  while (at < data.length) {
    if (at + lengthSize > data.length) return null;
    let length = 0;
    for (let i = 0; i < lengthSize; i++) length = length * 256 + data[at + i];
    at += lengthSize;
    if (length > data.length - at) return null;
    if (length) out.push(data.subarray(at, at + length));
    at += length;
  }
  return out;
}

function joined(units: Uint8Array[], head: (unit: Uint8Array) => number[]) {
  const out = new Uint8Array(units.reduce((n, u) => n + 4 + u.length, 0));
  let at = 0;
  for (const unit of units) {
    out.set(head(unit), at);
    out.set(unit, at + 4);
    at += 4 + unit.length;
  }
  return out;
}

/** Units as an Annex B stream. */
export const toAnnexB = (units: Uint8Array[]): Uint8Array =>
  joined(units, () => [0, 0, 0, 1]);

/** Units with their lengths before them, in four bytes each. */
export const toLengthPrefixed = (units: Uint8Array[]): Uint8Array =>
  joined(units, ({ length: n }) => [
    n >>> 24,
    (n >>> 16) & 255,
    (n >>> 8) & 255,
    n & 255,
  ]);

// --- a unit's bits -----------------------------------------------------------

/** A unit's payload with its emulation prevention bytes taken out. */
function payloadOf(unit: Uint8Array): Uint8Array {
  const out = new Uint8Array(unit.length);
  let n = 0;
  let zeros = 0;
  for (const byte of unit) {
    if (zeros >= 2 && byte === 3) {
      zeros = 0;
      continue;
    }
    out[n++] = byte;
    zeros = byte === 0 ? zeros + 1 : 0;
  }
  return out.subarray(0, n);
}

/** A payload as a unit: emulation prevention bytes put in. */
function unitOf(payload: Uint8Array): Uint8Array {
  const out: number[] = [];
  let zeros = 0;
  for (const byte of payload) {
    if (zeros >= 2 && byte <= 3) {
      out.push(3);
      zeros = 0;
    }
    out.push(byte);
    zeros = byte === 0 ? zeros + 1 : 0;
  }
  return Uint8Array.from(out);
}

/** Reads bits: past the end is an error, since a set cut short says
 *  nothing that can be gone by. */
class Bits {
  at = 0;
  constructor(readonly bytes: Uint8Array) {}
  bit(): number {
    if (this.at >= this.bytes.length * 8) throw new RangeError('cut short');
    const v = (this.bytes[this.at >> 3] >> (7 - (this.at & 7))) & 1;
    this.at++;
    return v;
  }
  read(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 2 + this.bit();
    return v;
  }
  skip(n: number): void {
    this.at += n;
  }
  /** `ue(v)`, an unsigned Exp-Golomb code. */
  ue(): number {
    let zeros = 0;
    while (!this.bit()) if (++zeros > 32) throw new RangeError('no code');
    return 2 ** zeros - 1 + this.read(zeros);
  }
  /** `se(v)`, a signed one. */
  se(): number {
    const v = this.ue();
    return v & 1 ? (v + 1) / 2 : -v / 2;
  }
}

// --- H.264's sequence parameter set ------------------------------------------

/** The profiles whose sets say a chroma format (H.264, 7.3.2.1.1). */
const HIGH_PROFILES = new Set([
  100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135,
]);

/** The most frames of macroblocks a level's decoder holds (H.264, table
 *  A-1's MaxDpbMbs), by `level_idc`. */
const DPB_BLOCKS: Record<number, number> = {
  9: 396,
  10: 396,
  11: 900,
  12: 2376,
  13: 2376,
  20: 2376,
  21: 4752,
  22: 8100,
  30: 8100,
  31: 18000,
  32: 20480,
  40: 32768,
  41: 32768,
  42: 34816,
  50: 110400,
  51: 184320,
  52: 184320,
  60: 696320,
  61: 696320,
  62: 696320,
};

interface AvcSequence {
  chroma: number;
  lumaDepth: number;
  chromaDepth: number;
  /** Where `vui_parameters_present_flag` is, in bits. */
  vuiAt: number;
  /** Where the colours' part of the VUI starts and ends, in bits, where
   *  there is a VUI. */
  colourAt: number;
  colourEnd: number;
  info: SequenceInfo;
}

function skipHrd(b: Bits): void {
  const count = b.ue() + 1;
  b.skip(8);
  for (let i = 0; i < count; i++) {
    b.ue();
    b.ue();
    b.skip(1);
  }
  b.skip(20);
}

/** `video_signal_type_present_flag` and what follows it, which H.264 and
 *  HEVC write alike. */
function readColour(b: Bits): NalColour | null {
  if (!b.bit()) return null;
  b.skip(3);
  const fullRange = b.bit() === 1;
  if (!b.bit()) return { primaries: 2, transfer: 2, matrix: 2, fullRange };
  return {
    primaries: b.read(8),
    transfer: b.read(8),
    matrix: b.read(8),
    fullRange,
  };
}

/** The VUI's head: the pixels' shape and the overscan. */
function skipAspect(b: Bits): void {
  if (b.bit() && b.read(8) === 255) b.skip(32);
  if (b.bit()) b.skip(1);
}

function readAvc(payload: Uint8Array): AvcSequence | null {
  try {
    const b = new Bits(payload);
    b.skip(8);
    const profile = b.read(8);
    const constraints = b.read(8);
    const level = b.read(8);
    b.ue();
    let chroma = 1;
    let lumaDepth = 8;
    let chromaDepth = 8;
    if (HIGH_PROFILES.has(profile)) {
      chroma = b.ue();
      if (chroma === 3) b.skip(1);
      lumaDepth = 8 + b.ue();
      chromaDepth = 8 + b.ue();
      b.skip(1);
      if (b.bit()) {
        for (let i = 0; i < (chroma === 3 ? 12 : 8); i++) {
          if (!b.bit()) continue;
          let last = 8;
          let next = 8;
          for (let j = 0; j < (i < 6 ? 16 : 64); j++) {
            if (next) next = (last + b.se() + 256) % 256;
            if (next) last = next;
          }
        }
      }
    }
    b.ue();
    const order = b.ue();
    if (order === 0) b.ue();
    else if (order === 1) {
      b.skip(1);
      b.se();
      b.se();
      const n = b.ue();
      for (let i = 0; i < n; i++) b.se();
    }
    b.ue();
    b.skip(1);
    const across = b.ue() + 1;
    const down = b.ue() + 1;
    const frames = b.bit();
    if (!frames) b.skip(1);
    b.skip(1);
    if (b.bit()) for (let i = 0; i < 4; i++) b.ue();
    const blocks = across * down * (frames ? 1 : 2);
    // what a set that does not say may reorder: nothing where the profile or
    // the order it counts in has no such pictures, else all a level holds
    // (H.264, E.2.1's inferred max_num_reorder_frames)
    const intraOnly =
      (constraints & 0x10) !== 0 &&
      [44, 86, 100, 110, 122, 244].includes(profile);
    let reorder =
      profile === 66 || order === 2 || intraOnly
        ? 0
        : Math.min(16, Math.floor((DPB_BLOCKS[level] ?? 696320) / blocks));
    const vuiAt = b.at;
    let colourAt = 0;
    let colourEnd = 0;
    let colour: NalColour | null = null;
    if (b.bit()) {
      skipAspect(b);
      colourAt = b.at;
      colour = readColour(b);
      colourEnd = b.at;
      if (b.bit()) {
        b.ue();
        b.ue();
      }
      if (b.bit()) b.skip(65);
      const nal = b.bit();
      if (nal) skipHrd(b);
      const vcl = b.bit();
      if (vcl) skipHrd(b);
      if (nal || vcl) b.skip(1);
      b.skip(1);
      if (b.bit()) {
        b.skip(1);
        for (let i = 0; i < 4; i++) b.ue();
        reorder = Math.min(16, b.ue());
      }
    }
    return {
      chroma,
      lumaDepth,
      chromaDepth,
      vuiAt,
      colourAt,
      colourEnd,
      info: { reorder, colour },
    };
  } catch {
    return null;
  }
}

// --- HEVC's ------------------------------------------------------------------

interface HevcSequence {
  /** `general_profile_space` to `general_level_idc`, twelve bytes, which
   *  `hvcC` repeats. */
  tier: Uint8Array;
  temporalLayers: number;
  nested: boolean;
  chroma: number;
  lumaDepth: number;
  chromaDepth: number;
  info: SequenceInfo;
}

function readHevc(payload: Uint8Array): HevcSequence | null {
  try {
    const b = new Bits(payload);
    b.skip(16);
    b.skip(4);
    const layers = b.read(3) + 1;
    const nested = b.bit() === 1;
    const tier = payload.slice(b.at >> 3, (b.at >> 3) + 12);
    if (tier.length < 12) return null;
    b.skip(96);
    const sub: [number, number][] = [];
    for (let i = 1; i < layers; i++) sub.push([b.bit(), b.bit()]);
    if (layers > 1) b.skip(2 * (9 - layers));
    for (const [profile, level] of sub) b.skip(88 * profile + 8 * level);
    b.ue();
    const chroma = b.ue();
    if (chroma === 3) b.skip(1);
    b.ue();
    b.ue();
    if (b.bit()) for (let i = 0; i < 4; i++) b.ue();
    const lumaDepth = 8 + b.ue();
    const chromaDepth = 8 + b.ue();
    b.ue();
    const each = b.bit();
    let reorder = 0;
    for (let i = each ? 0 : layers - 1; i < layers; i++) {
      b.ue();
      reorder = Math.min(16, b.ue());
      b.ue();
    }
    return {
      tier,
      temporalLayers: layers,
      nested,
      chroma,
      lumaDepth,
      chromaDepth,
      info: { reorder, colour: null },
    };
  } catch {
    return null;
  }
}

/** What the first sequence parameter set among some units says of its
 *  pictures, or null where there is none to read. HEVC's colours are not
 *  read. */
export function sequenceInfo(
  codec: NalCodec,
  units: Uint8Array[],
): SequenceInfo | null {
  const unit = units.find((u) => isSequence(codec, u));
  if (!unit) return null;
  const payload = payloadOf(unit);
  return (
    (codec === 'h264' ? readAvc(payload) : readHevc(payload))?.info ?? null
  );
}

/**
 * An H.264 sequence parameter set with what its pictures' colours are
 * written in it (H.264, E.1.1), for a decoder told nothing else: the
 * platform's encoder writes none. A set it cannot read is handed back as it
 * is.
 */
export function withColour(unit: Uint8Array, colour: NalColour): Uint8Array {
  const payload = payloadOf(unit);
  const read = readAvc(payload);
  if (!read) return unit;
  // the bits up to rbsp_trailing_bits' one
  let end = payload.length * 8;
  const at = (i: number): number => (payload[i >> 3] >> (7 - (i & 7))) & 1;
  while (end > 0 && !at(end - 1)) end--;
  end--;
  const bits: number[] = [];
  const put = (value: number, n: number): void => {
    for (let i = n - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  const copy = (from: number, to: number): void => {
    for (let i = from; i < to; i++) bits.push(at(i));
  };
  const signal = (): void => {
    put(1, 1);
    put(5, 3); // video_format: unspecified
    put(colour.fullRange ? 1 : 0, 1);
    put(1, 1);
    put(colour.primaries, 8);
    put(colour.transfer, 8);
    put(colour.matrix, 8);
  };
  if (read.colourAt) {
    copy(0, read.colourAt);
    signal();
    copy(read.colourEnd, end);
  } else {
    copy(0, read.vuiAt);
    put(1, 1);
    put(0, 2); // no aspect ratio, no overscan
    signal();
    put(0, 6); // chroma's place, timing, two HRDs, pic_struct, restrictions
  }
  bits.push(1);
  while (bits.length % 8) bits.push(0);
  const out = new Uint8Array(bits.length / 8);
  bits.forEach((bit, i) => {
    out[i >> 3] |= bit << (7 - (i & 7));
  });
  return unitOf(out);
}

// --- the descriptions --------------------------------------------------------

/** `avcC` or `hvcC` read, or null for bytes that are neither. */
export function readDescription(
  codec: NalCodec,
  data: Uint8Array,
): NalDescription | null {
  const sets: Uint8Array[] = [];
  let at = codec === 'h264' ? 5 : 22;
  const take = (count: number): boolean => {
    for (let i = 0; i < count; i++) {
      if (at + 2 > data.length) return false;
      const length = (data[at] << 8) | data[at + 1];
      at += 2;
      if (!length || at + length > data.length) return false;
      sets.push(data.slice(at, at + length));
      at += length;
    }
    return true;
  };
  if (data.length <= at || data[0] !== 1) return null;
  if (codec === 'h264') {
    if (!take(data[at++] & 0x1f)) return null;
    if (at >= data.length || !take(data[at++])) return null;
    return sets.length ? { lengthSize: (data[4] & 3) + 1, sets } : null;
  }
  const arrays = data[at++];
  for (let i = 0; i < arrays; i++) {
    if (at + 3 > data.length) return null;
    const count = (data[at + 1] << 8) | data[at + 2];
    at += 3;
    if (!take(count)) return null;
  }
  return sets.length ? { lengthSize: (data[21] & 3) + 1, sets } : null;
}

/** The description of a stream by its parameter sets, its units' lengths in
 *  four bytes: `avcC` or `hvcC`, or null where the sets do not say enough. */
export function writeDescription(
  codec: NalCodec,
  sets: Uint8Array[],
): Uint8Array | null {
  const sequence = sets.find((u) => isSequence(codec, u));
  if (!sequence) return null;
  const listed = (units: Uint8Array[]): number[] =>
    units.flatMap((u) => [u.length >> 8, u.length & 255, ...u]);
  const of = (type: number): Uint8Array[] =>
    sets.filter((u) => unitType(codec, u) === type);
  if (codec === 'h264') {
    const read = readAvc(payloadOf(sequence));
    if (!read) return null;
    const [sps, pps] = [of(7), of(8)];
    const out = [1, sequence[1], sequence[2], sequence[3], 0xff];
    out.push(0xe0 | sps.length, ...listed(sps), pps.length, ...listed(pps));
    if (![66, 77, 88].includes(sequence[1])) {
      out.push(
        0xfc | read.chroma,
        0xf8 | (read.lumaDepth - 8),
        0xf8 | (read.chromaDepth - 8),
        0,
      );
    }
    return Uint8Array.from(out);
  }
  const read = readHevc(payloadOf(sequence));
  if (!read) return null;
  const out = [1, ...read.tier, 0xf0, 0, 0xfc, 0xfc | read.chroma];
  out.push(0xf8 | (read.lumaDepth - 8), 0xf8 | (read.chromaDepth - 8), 0, 0);
  out.push((read.temporalLayers << 3) | (read.nested ? 4 : 0) | 3);
  const arrays = [32, 33, 34].filter((type) => of(type).length);
  out.push(arrays.length);
  for (const type of arrays) {
    const units = of(type);
    // complete: every set of the type is here
    out.push(0x80 | type, 0, units.length, ...listed(units));
  }
  return Uint8Array.from(out);
}
