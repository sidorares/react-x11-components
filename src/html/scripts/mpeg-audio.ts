// Raw MPEG audio as a page appends it to a `SourceBuffer` (MSE's MPEG audio
// byte stream format): MP3's frames one after another for `audio/mpeg`, and
// AAC's in ADTS for `audio/aac`, with the tags such files carry between them.
//
// **Its frames say nothing of when they play**, so a buffer of them makes
// their times itself, one after another (`SourceStore`, MSE's generate
// timestamps flag), and each here is at 0.
//
// **The player is handed AAC's as fragmented MP4 all the same** (`feeds.ts`):
// a frame's bytes without its header, under a sample entry made from the
// first header (`esds`). **MP3's go as they came**, in HLS's packed audio
// (RFC 8216, 3.4), each segment the frames after a tag that says when they
// start (`packedStart`): AVFoundation refuses MP3 in an MP4 of HLS
// (`-16170`). Nothing is decoded.

import { box, fullBox, u16, u32, zeros } from './mp4.js';
import type { Fmp4Item, Fmp4Track } from './fmp4.js';

/** What a frame's header says of it. */
interface Header {
  /** How many bytes the frame is, its header among them. */
  size: number;
  /** How many bytes the header is, where the frame goes on without it. */
  skip: number;
  /** How many samples it decodes to. */
  samples: number;
  sampleRate: number;
  channels: number;
  /** `esds`'s object type indication, and its decoder's configuration. */
  oti: number;
  config: number[];
  codec: string;
  /** An encoder's note at the start of a file, `Xing` or `Info`, which is no
   *  sound: where in the frame it would be. */
  note: number;
}

/** MP3, as an HLS playlist and an `esds` name it. */
export const MP3_CODEC = 'mp4a.40.34';

/** What a segment of packed audio starts with (RFC 8216, 3.4): an ID3 tag
 *  of one `PRIV` frame, when its first sample plays in MPEG-2's 90 kHz
 *  ticks, 33 bits of them. */
export function packedStart(seconds: number): Uint8Array {
  const owner = 'com.apple.streaming.transportStreamTimestamp';
  const ticks = Math.round(seconds * 90_000);
  const held = owner.length + 1 + 8;
  return Uint8Array.from([
    ...[0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 10 + held],
    ...[0x50, 0x52, 0x49, 0x56, 0, 0, 0, held, 0, 0],
    ...Array.from(owner, (c) => c.charCodeAt(0)),
    0,
    ...u32(Math.floor(ticks / 0x1_0000_0000) & 1),
    ...u32(ticks % 0x1_0000_0000),
  ]);
}

/** Kilobits a second by a frame's bitrate index: MPEG-1's layers I to III,
 *  then MPEG-2's and 2.5's layer I, and their II and III. */
const BITRATES = [
  [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
];
const MPEG_RATES = [44100, 48000, 32000];
const ADTS_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025,
  8000, 7350,
];
/** How many bytes a header needs to be read by. */
const MPEG_HEAD = 4;
const ADTS_HEAD = 7;
/** An Icecast header past this is none. */
const MOST_ICY = 4096;

/** An MPEG audio frame's header (ISO/IEC 11172-3, 2.4.1.3), or null where
 *  these four bytes are none. */
function mpegHeader(b: Uint8Array, at: number): Header | null {
  if (b[at] !== 0xff || (b[at + 1] & 0xe0) !== 0xe0) return null;
  const version = (b[at + 1] >> 3) & 3;
  const layer = 4 - ((b[at + 1] >> 1) & 3);
  const rate = (b[at + 2] >> 2) & 3;
  const index = b[at + 2] >> 4;
  // a reserved version, layer or rate, and a bitrate that is none or is not
  // said, by which no frame's end is known
  if (version === 1 || layer === 4 || rate === 3) return null;
  if (index === 0 || index === 15) return null;
  const first = version === 3;
  const table = first ? layer - 1 : layer === 1 ? 3 : 4;
  const bits = BITRATES[table][index] * 1000;
  const sampleRate = MPEG_RATES[rate] / (first ? 1 : version === 2 ? 2 : 4);
  const padding = (b[at + 2] >> 1) & 1;
  const samples = layer === 1 ? 384 : layer === 3 && !first ? 576 : 1152;
  const size =
    layer === 1
      ? (Math.floor((12 * bits) / sampleRate) + padding) * 4
      : Math.floor(((samples / 8) * bits) / sampleRate) + padding;
  const mono = b[at + 3] >> 6 === 3;
  return {
    size,
    skip: 0,
    samples,
    sampleRate,
    channels: mono ? 1 : 2,
    oti: first ? 0x6b : 0x69,
    config: [],
    codec: MP3_CODEC,
    note:
      layer === 3 ? MPEG_HEAD + (first ? (mono ? 17 : 32) : mono ? 9 : 17) : 0,
  };
}

/** An ADTS frame's header (ISO/IEC 14496-3, 1.A.2.2), or null where these
 *  seven bytes are none. */
function adtsHeader(b: Uint8Array, at: number): Header | null {
  if (b[at] !== 0xff || (b[at + 1] & 0xf6) !== 0xf0) return null;
  const skip = b[at + 1] & 1 ? 7 : 9;
  const type = (b[at + 2] >> 6) + 1;
  const rate = (b[at + 2] >> 2) & 15;
  const layout = ((b[at + 2] & 1) << 2) | (b[at + 3] >> 6);
  const size = ((b[at + 3] & 3) << 11) | (b[at + 4] << 3) | (b[at + 5] >> 5);
  // a rate that is none, channels the stream would say itself, and several
  // blocks in a frame, which no sample of an MP4 holds
  if (rate >= ADTS_RATES.length || !layout || b[at + 6] & 3) return null;
  if (size <= skip) return null;
  return {
    size,
    skip,
    samples: 1024,
    sampleRate: ADTS_RATES[rate],
    channels: layout === 7 ? 8 : layout,
    oti: 0x40,
    // an `AudioSpecificConfig` of the same type, rate and channels
    config: [(type << 3) | (rate >> 1), ((rate & 1) << 7) | (layout << 3)],
    codec: `mp4a.40.${type}`,
    note: 0,
  };
}

/** A sample entry around what a header says, `mp4a` with its `esds`. */
function entryOf(h: Header): Uint8Array {
  const specific = h.config.length ? [5, h.config.length, ...h.config] : [];
  return box(
    'mp4a',
    zeros(6),
    u16(1),
    zeros(8),
    u16(h.channels),
    u16(16),
    zeros(4),
    u32(h.sampleRate < 0x10000 ? h.sampleRate * 0x10000 : 0),
    fullBox(
      'esds',
      0,
      0,
      [3, 3 + 2 + 13 + specific.length + 3, 0, 1, 0],
      [4, 13 + specific.length, h.oti, 0x15, 0, 0, 0],
      u32(0),
      u32(0),
      specific,
      [6, 1, 2],
    ),
  );
}

const startsWith = (b: Uint8Array, at: number, text: string): boolean => {
  for (let i = 0; i < text.length; i += 1) {
    if (b[at + i] !== text.charCodeAt(i)) return false;
  }
  return true;
};

/** Whether a tag starts there, before a file's frames or after them. */
const tagAt = (b: Uint8Array, at: number): boolean =>
  startsWith(b, at, 'ID3') || startsWith(b, at, 'TAG');

/** What `Fmp4Reader` is to fragmented MP4, to MPEG audio. */
export class MpegAudioReader {
  /** Why what arrived cannot be read any further, once it cannot. */
  failed: string | null = null;

  private readonly _head: number;
  private readonly _read: (b: Uint8Array, at: number) => Header | null;
  private _bytes: Uint8Array = new Uint8Array(0);
  /** What of a tag has still to come, and is passed over as it does. */
  private _skipping = 0;
  /** Whether what is held is the start of a frame. */
  private _inFrame = false;
  /** The track the last frame was one of, by what its header said. */
  private _track: string | null = null;

  constructor(essence: string) {
    const adts = essence === 'audio/aac';
    this._head = adts ? ADTS_HEAD : MPEG_HEAD;
    this._read = adts ? adtsHeader : mpegHeader;
  }

  /** MSE's append state PARSING_MEDIA_SEGMENT: part of a frame is here. A
   *  part of a tag is nothing's (the format's 5, "metadata frames"). */
  get parsing(): boolean {
    return this._inFrame;
  }

  reset(): void {
    this._bytes = new Uint8Array(0);
    this._skipping = 0;
    this._inFrame = false;
  }

  push(chunk: Uint8Array): Fmp4Item[] {
    const out: Fmp4Item[] = [];
    let b = chunk;
    if (this._bytes.length) {
      b = new Uint8Array(this._bytes.length + chunk.length);
      b.set(this._bytes);
      b.set(chunk, this._bytes.length);
    }
    this._inFrame = false;
    let at = 0;
    while (at < b.length) {
      const next = this._step(b, at, out);
      if (next === at) break;
      at = next;
    }
    this._bytes = b.slice(at);
    return out;
  }

  /** Past what starts at `at`, or `at` itself where more of it has to
   *  arrive. */
  private _step(b: Uint8Array, at: number, out: Fmp4Item[]): number {
    const held = b.length - at;
    if (this._skipping) {
      const n = Math.min(this._skipping, held);
      this._skipping -= n;
      return at + n;
    }
    if (held < 4) {
      this._inFrame = b[at] === 0xff;
      return at;
    }
    if (startsWith(b, at, 'ID3')) {
      if (held < 10) return at;
      // its size is seven bits a byte, and a footer is as long as its head
      const size =
        ((b[at + 6] & 127) << 21) |
        ((b[at + 7] & 127) << 14) |
        ((b[at + 8] & 127) << 7) |
        (b[at + 9] & 127);
      this._skipping = 10 + size + (b[at + 5] & 0x10 ? 10 : 0);
      return this._step(b, at, out);
    }
    if (startsWith(b, at, 'TAG')) {
      this._skipping = b[at + 3] === 0x2b ? 227 : 128;
      return this._step(b, at, out);
    }
    if (startsWith(b, at, 'ICY ')) {
      for (let i = at + 4; i < b.length - 1; i += 1) {
        if (b[i] !== 10) continue;
        if (b[i + 1] === 10) return i + 2;
        if (b[i + 1] === 13 && b[i + 2] === 10) return i + 3;
      }
      return held < MOST_ICY ? at : at + 4;
    }
    if (held < this._head) {
      this._inFrame = b[at] === 0xff;
      return at;
    }
    const header = this._read(b, at);
    if (!header) return this._lost(b, at + 1);
    if (held < header.size) {
      this._inFrame = true;
      return at;
    }
    const { note } = header;
    if (
      !note ||
      note + 4 > header.size ||
      !(startsWith(b, at + note, 'Xing') || startsWith(b, at + note, 'Info'))
    ) {
      this._frame(b, at, header, out);
    }
    return at + header.size;
  }

  /** The next place past what is no frame that one, a tag or their start may
   *  be: a header with another or a tag after it, where that is here to be
   *  read. */
  private _lost(b: Uint8Array, from: number): number {
    for (let at = from; at < b.length; at += 1) {
      if (b[at] === 0xff) {
        if (b.length - at < this._head) return at;
        const header = this._read(b, at);
        if (!header) continue;
        const next = at + header.size;
        if (next + this._head > b.length || this._read(b, next)) return at;
        if (tagAt(b, next)) return at;
      } else if (tagAt(b, at)) {
        return at;
      }
    }
    return b.length;
  }

  /** A frame, after the initialization segment its header stands for where
   *  that is not the last one's. */
  private _frame(b: Uint8Array, at: number, h: Header, out: Fmp4Item[]): void {
    const said = [h.sampleRate, h.channels, h.oti, ...h.config].join();
    if (said !== this._track) {
      this._track = said;
      const track: Fmp4Track = {
        id: 1,
        kind: 'audio',
        timescale: h.sampleRate,
        entry: entryOf(h),
        format: 'mp4a',
        codec: h.codec,
        width: 0,
        height: 0,
        shift: 0,
        defaults: { duration: 0, size: 0, flags: 0 },
      };
      out.push({ init: { tracks: [track], duration: null } });
    }
    out.push({
      sample: {
        track: 1,
        dts: 0,
        pts: 0,
        duration: h.samples,
        sync: true,
        data: b.slice(at + h.skip, at + h.size),
      },
    });
  }
}
