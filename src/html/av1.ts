// What an AV1 stream says its pictures' colours are in, read off its
// sequence header (AV1 Bitstream & Decoding Process, 5.5), since libav.js
// hands a decoded picture back without it. Pure, over one chunk's bytes.

import type { ColourNames } from './platform-webcodecs.js';

/** H.273's numbers for what WebCodecs has a name for. */
const PRIMARIES: Record<number, string> = {
  1: 'bt709',
  5: 'bt470bg',
  6: 'smpte170m',
  9: 'bt2020',
  12: 'smpte432',
};
const TRANSFERS: Record<number, string> = {
  1: 'bt709',
  6: 'smpte170m',
  8: 'linear',
  13: 'iec61966-2-1',
  // BT.2020's two are BT.709's curve
  14: 'bt709',
  15: 'bt709',
  16: 'pq',
  18: 'hlg',
};
const MATRICES: Record<number, string> = {
  0: 'rgb',
  1: 'bt709',
  5: 'bt470bg',
  6: 'smpte170m',
  9: 'bt2020-ncl',
};

const SEQUENCE_HEADER = 1;

/** The colour space of a chunk's sequence header, a name null where it says
 *  none WebCodecs has; or null for a chunk with no such header, or one cut
 *  short. */
export function av1Colour(chunk: Uint8Array): ColourNames | null {
  let at = 0;
  while (at < chunk.length) {
    const head = chunk[at++];
    if (head & 4) at++;
    let size = chunk.length - at;
    if (head & 2) {
      size = 0;
      for (let i = 0; i < 8; i++) {
        const byte = chunk[at++] ?? 0;
        size += (byte & 127) * 2 ** (7 * i);
        if (!(byte & 128)) break;
      }
    }
    if (((head >> 3) & 15) === SEQUENCE_HEADER) {
      return sequenceColour(chunk.subarray(at, at + size));
    }
    at += size;
  }
  return null;
}

function sequenceColour(b: Uint8Array): ColourNames | null {
  let at = 0;
  const f = (n: number): number => {
    let v = 0;
    for (let i = 0; i < n; i++, at++) {
      v = v * 2 + (((b[at >> 3] ?? 0) >> (7 - (at & 7))) & 1);
    }
    return v;
  };
  const profile = f(3);
  f(1);
  const still = f(1);
  if (still) {
    f(5);
  } else {
    let delay = 0;
    if (f(1)) {
      // timing_info(), and decoder_model_info() after it
      f(64);
      if (f(1)) {
        let zeros = 0;
        while (at < b.length * 8 && !f(1)) zeros++;
        f(zeros);
      }
      if (f(1)) {
        delay = f(5) + 1;
        f(42);
      }
    }
    const display = f(1);
    for (let points = f(5) + 1; points > 0; points--) {
      f(12);
      if (f(5) > 7) f(1);
      if (delay && f(1)) f(2 * delay + 1);
      if (display && f(1)) f(4);
    }
  }
  const across = f(4) + 1;
  const down = f(4) + 1;
  f(across + down);
  if (!still && f(1)) f(7);
  f(3);
  if (!still) {
    f(4);
    const order = f(1);
    if (order) f(2);
    const screen = f(1) ? 2 : f(1);
    if (screen && !f(1)) f(1);
    if (order) f(3);
  }
  f(3);
  // color_config()
  const high = f(1);
  if (profile === 2 && high) f(1);
  if (profile !== 1) f(1);
  const [primaries, transfer, matrix] = f(1) ? [f(8), f(8), f(8)] : [2, 2, 2];
  const srgb = primaries === 1 && transfer === 13 && matrix === 0;
  const fullRange = srgb || f(1) === 1;
  if (at > b.length * 8) return null;
  return {
    primaries: PRIMARIES[primaries] ?? null,
    transfer: TRANSFERS[transfer] ?? null,
    matrix: MATRICES[matrix] ?? null,
    fullRange,
  };
}
