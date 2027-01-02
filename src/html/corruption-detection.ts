/**
 * The corruption-detection RTP header extension: a few samples of each
 * instrumented frame as it went into the encoder, which a receiver compares
 * with the frame it decoded
 * (webrtc.googlesource.com/src, docs/native-code/rtp-hdrext/corruption-detection).
 *
 * The samples are in a packet's header, which SRTP does not encrypt, so a
 * transceiver offers it only where a page asks (`stoppedByDefault`).
 */
import type { MediaVideoFrame } from './media-devices.js';
import { toI420 } from './media-devices.js';

declare const performance: { now(): number };

export const CORRUPTION_DETECTION =
  'http://www.webrtc.org/experiments/rtp-hdrext/corruption-detection';

/** Samples a message: three bytes of settings and these are the 16 a
 *  one-byte header extension holds. */
const SAMPLES = 13;
const INDEXES = 1 << 14;
/** How long between two instrumented frames that are no key frames. */
const EVERY_MS = 1000;
/** The mean squared difference past the thresholds taken for certain
 *  corruption. The extension leaves the scale to the receiver. */
const CERTAIN = 100;

export interface CorruptionMessage {
  /** Whether `index` is the top seven bits of the sequence, or the low. */
  top: boolean;
  index: number;
  stdDev: number;
  luma: number;
  chroma: number;
  samples: number[];
}

/** The `i`th number of a base's van der Corput sequence, 0 to 1. */
function halton(i: number, base: number): number {
  let value = 0;
  for (let place = 1 / base; i > 0; place /= base) {
    value += place * (i % base);
    i = Math.floor(i / base);
  }
  return value;
}

/** A sample of a frame and whether it is of its luma: the Halton sequence's
 *  place on the three planes, chroma stacked beside luma, blurred. */
function sampleAt(
  f: MediaVideoFrame,
  index: number,
  stdDev: number,
): { value: number; luma: boolean } {
  const cw = (f.width + 1) >> 1;
  const ch = (f.height + 1) >> 1;
  let row = Math.floor(halton(index, 2) * f.height);
  let col = Math.floor(halton(index, 3) * (f.width + cw));
  const luma = col < f.width;
  let plane = 0;
  if (!luma) {
    col -= f.width;
    plane = row < ch ? 1 : 2;
    if (plane === 2) row -= ch;
  }
  const data = f.planes[plane];
  const stride = f.strides[plane];
  if (!stdDev) return { value: data[row * stride + col], luma };
  const reach = Math.max(
    3,
    Math.ceil(Math.sqrt(-2 * Math.log(0.2) * stdDev * stdDev)) - 1,
  );
  const w = luma ? f.width : cw;
  const h = luma ? f.height : ch;
  let sum = 0;
  let weights = 0;
  for (let y = Math.max(0, row - reach); y <= row + reach && y < h; y++) {
    for (let x = Math.max(0, col - reach); x <= col + reach && x < w; x++) {
      const d = (y - row) ** 2 + (x - col) ** 2;
      const weight = Math.exp(-d / (2 * stdDev * stdDev));
      sum += data[y * stride + x] * weight;
      weights += weight;
    }
  }
  return { value: sum / weights, luma };
}

/** How much an encoder's quantizer blurs, and how far off its chroma may
 *  be: libwebrtc's own fits (generic_mapping_functions.cc). */
function settingsOf(
  codec: string,
  qp: number | undefined,
): { stdDev: number; chroma: number } {
  const exp = (a: number, b: number, c: number, q: number): number =>
    a * Math.exp(b * q - c);
  const ratio = (a: number, b: number, c: number, q: number): number =>
    (-a * q) / (q + b) + c;
  let stdDev: number;
  let chroma = 4;
  // with no quantizer told, one in the middle of its codec's range
  if (codec === 'vp8') {
    stdDev = exp(0.006, 0.01857465, -4.26470513, qp ?? 64);
    chroma = 6;
  } else if (codec === 'h264') {
    stdDev = exp(0.016, 0.13976962, -1.40179328, qp ?? 28);
    chroma = 2;
  } else if (codec === 'vp9') stdDev = ratio(1, -257, 0.3, qp ?? 128);
  else if (codec === 'av1') stdDev = ratio(0.69, -256, 0.42, qp ?? 128);
  else stdDev = ratio(1.6, -52, 0.1, qp ?? 28);
  return { stdDev: Math.min(40, Math.max(0, stdDev)), chroma };
}

export function readCorruption(data: Uint8Array): CorruptionMessage | null {
  if (data.length !== 1 && (data.length <= 3 || data.length > 16)) return null;
  return {
    top: data[0] >> 7 === 1,
    index: data[0] & 0x7f,
    stdDev: ((data[1] ?? 0) * 40) / 255,
    luma: (data[2] ?? 0) >> 4,
    chroma: (data[2] ?? 0) & 15,
    samples: [...data.subarray(3)],
  };
}

/** The sending half of one stream. */
export class CorruptionSampler {
  private _index = 0;
  private _last = -Infinity;

  /** The frame as it is now where it is to be instrumented, copied since a
   *  source may write over it while it is encoded. */
  keep(frame: MediaVideoFrame, key: boolean): MediaVideoFrame | null {
    if (!key && performance.now() - this._last < EVERY_MS) return null;
    const f = toI420(frame);
    return { ...f, planes: f.planes.map((p) => p.slice()) };
  }

  /** The extension's payload for a kept frame, coded at `qp`. */
  message(
    frame: MediaVideoFrame,
    key: boolean,
    codec: string,
    qp: number | undefined,
  ): Uint8Array {
    this._last = performance.now();
    // a key frame says the top bits alone, so its sequence starts where the
    // low ones are 0
    if (key) this._index = (Math.ceil(this._index / 128) * 128) % INDEXES;
    const { stdDev, chroma } = settingsOf(codec, qp);
    const out = new Uint8Array(3 + SAMPLES);
    out[0] = key ? 0x80 | (this._index >> 7) : this._index & 0x7f;
    out[1] = Math.round((stdDev / 40) * 255);
    out[2] = (5 << 4) | chroma;
    for (let i = 0; i < SAMPLES; i++) {
      const at = (this._index + i) % INDEXES;
      out[3 + i] = Math.floor(sampleAt(frame, at, stdDev).value);
    }
    this._index = (this._index + SAMPLES) % INDEXES;
    return out;
  }
}

/** The receiving half: where in the sequence its sender is. */
export class CorruptionJudge {
  private _index: number | null = null;

  /** A message's place in the sequence, asked of each in the order they
   *  come, or null for one with nothing to compare. */
  take(m: CorruptionMessage): number | null {
    if (m.top) this._index = m.index << 7;
    else if (this._index === null) return null;
    // the low bits alone: on to where they next are those
    else this._index += (m.index - this._index) & 0x7f;
    const at = this._index % INDEXES;
    this._index = (at + m.samples.length) % INDEXES;
    return m.samples.length ? at : null;
  }
}

/** How likely a decoded frame is corrupt, 0 to 1. */
export function corruptionOf(
  frame: MediaVideoFrame,
  m: CorruptionMessage,
  index: number,
): number {
  const f = toI420(frame);
  let sum = 0;
  m.samples.forEach((sent, i) => {
    const had = sampleAt(f, (index + i) % INDEXES, m.stdDev);
    const over = Math.abs(sent - had.value) - (had.luma ? m.luma : m.chroma);
    if (over > 0) sum += over * over;
  });
  return Math.min(1, sum / m.samples.length / CERTAIN);
}
