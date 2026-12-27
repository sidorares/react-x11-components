// Fragmented MP4 written by hand, as YouTube's is, for the tests of what a
// page appends to a `MediaSource` of H.264 and AAC (`src/html/scripts/
// fmp4.ts`, `feeds.ts`): an initialization segment of one track — `avc1` with
// its `avcC`, or `mp4a` with its `esds` — with the edit list YouTube's video
// starts a frame in with, and media segments whose `tfhd` says the default
// duration and whose `trun` (version 0) says each sample's size, flags and
// composition offset. Nothing here is decoded; each sample's bytes are its
// own, so a test can tell them apart.

import { createCipheriv } from 'node:crypto';

import {
  ascii,
  box,
  fullBox,
  MATRIX,
  u16,
  u32,
  zeros,
} from '../src/html/scripts/mp4.js';

export interface FixtureTrack {
  /** How its samples are encrypted, where they are. */
  crypt?: FixtureCrypt;
  kind: 'video' | 'audio';
  timescale: number;
  width?: number;
  height?: number;
  /** The edit list's media time: what every time is taken back by. */
  shift?: number;
  /** An empty edit ahead of that, in the movie's ticks: how much later the
   *  track starts. */
  delay?: number;
  /** H.264's level, which names the codec: `avc1.4d40<level>`. */
  level?: number;
  /** The stream's length in the movie's ticks, in `mehd`. */
  duration?: number;
}

function sampleEntry(track: FixtureTrack): Uint8Array {
  if (track.kind === 'video') {
    const sps = [0x67, 0x4d, 0x40, track.level ?? 0x1f, 0xaa];
    const pps = [0x68, 0xee, 0x3c, 0x80];
    return box(
      'avc1',
      zeros(6),
      u16(1),
      zeros(16),
      u16(track.width ?? 640),
      u16(track.height ?? 360),
      u32(0x00480000),
      u32(0x00480000),
      u32(0),
      u16(1),
      zeros(32),
      u16(0x18),
      u16(0xffff),
      box(
        'avcC',
        [1, 0x4d, 0x40, track.level ?? 0x1f, 0xff, 0xe1],
        u16(sps.length),
        sps,
        [1],
        u16(pps.length),
        pps,
      ),
    );
  }
  // ES_Descriptor > DecoderConfigDescriptor (AAC) > AudioSpecificConfig
  // 0x1210, AAC LC at 44.1 kHz in two channels, and an SLConfig
  const esds = fullBox(
    'esds',
    0,
    0,
    [0x03, 25, 0, 1, 0],
    [0x04, 17, 0x40, 0x15, 0, 0, 0],
    u32(0),
    u32(0),
    [0x05, 2, 0x12, 0x10],
    [0x06, 1, 2],
  );
  return box(
    'mp4a',
    zeros(6),
    u16(1),
    zeros(8),
    u16(2),
    u16(16),
    zeros(4),
    u32(track.timescale * 0x10000),
    esds,
  );
}

/** How a track's samples are encrypted (Common Encryption): each in counter
 *  mode from a vector of its own (`cenc`), or in chained blocks, one in ten,
 *  from one vector between them (`cbcs`). */
export interface FixtureCrypt {
  scheme: 'cenc' | 'cbcs';
  kid: Uint8Array;
  key: Uint8Array;
  /** Where each sample's vector and parts are: in a `senc` box, or in one
   *  nobody knows, which `saiz` and `saio` point into. */
  aux?: 'senc' | 'saio';
}

const CBCS_IV = Array.from({ length: 16 }, (_, i) => 0xa0 + i);

/** A sample entry sealed: `encv` or `enca`, with what it was and how it is
 *  encrypted in a box at its end. */
function sealedEntry(entry: Uint8Array, crypt: FixtureCrypt): Uint8Array {
  const was = [...entry.subarray(4, 8)];
  const cbcs = crypt.scheme === 'cbcs';
  const sinf = box(
    'sinf',
    box('frma', was),
    fullBox('schm', 0, 0, ascii(crypt.scheme), u32(0x10000)),
    box(
      'schi',
      fullBox(
        'tenc',
        cbcs ? 1 : 0,
        0,
        [0, cbcs ? 0x19 : 0, 1, cbcs ? 0 : 8],
        crypt.kid,
        cbcs ? [16, ...CBCS_IV] : [],
      ),
    ),
  );
  const out = join([entry, sinf]);
  out.set(u32(out.length));
  out.set(ascii(was[0] === 0x61 && was[1] === 0x76 ? 'encv' : 'enca'), 4);
  return out;
}

/** A sample sealed: its vector, its parts — three bytes clear, half the rest
 *  encrypted, five clear, and the rest — and its bytes. */
function sealed(data: Uint8Array, n: number, crypt: FixtureCrypt) {
  const cbcs = crypt.scheme === 'cbcs';
  const iv = Uint8Array.from([...u32(crypt.kid[0]), ...u32(n + 1)]);
  const first = Math.floor((data.length - 8) / 2);
  const parts = [
    [3, first],
    [5, data.length - 8 - first],
  ];
  const out = data.slice();
  const counter = createCipheriv(
    'aes-128-ctr',
    crypt.key,
    Uint8Array.from([...iv, ...zeros(8)]),
  );
  let at = 0;
  for (const [clear, size] of parts) {
    at += clear;
    if (cbcs) {
      const chain = createCipheriv(
        'aes-128-cbc',
        crypt.key,
        Uint8Array.from(CBCS_IV),
      );
      chain.setAutoPadding(false);
      for (let b = at; b + 16 <= at + size; b += 160) {
        out.set(chain.update(data.subarray(b, b + 16)), b);
      }
    } else {
      out.set(counter.update(data.subarray(at, at + size)), at);
    }
    at += size;
  }
  const aux = [
    ...(cbcs ? [] : iv),
    ...u16(parts.length),
    ...parts.flatMap(([clear, size]) => [...u16(clear), ...u32(size)]),
  ];
  return { data: out, aux };
}

/** The `pssh` box a track sealed by `kid` asks a licence with: the Common
 *  SystemID's, which lists the key IDs. */
export const psshOf = (kid: Uint8Array): Uint8Array =>
  fullBox(
    'pssh',
    1,
    0,
    [0x10, 0x77, 0xef, 0xec, 0xc0, 0xb2, 0x4d, 0x02],
    [0xac, 0xe3, 0x3c, 0x1e, 0x52, 0xe2, 0xfb, 0x4b],
    u32(1),
    kid,
    u32(0),
  );

function trackBox(track: FixtureTrack, at: number): Uint8Array {
  const video = track.kind === 'video';
  return box(
    'trak',
    fullBox(
      'tkhd',
      0,
      3,
      u32(0),
      u32(0),
      u32(at + 1),
      u32(0),
      u32(0),
      zeros(8),
      u16(0),
      u16(0),
      u16(video ? 0 : 0x0100),
      u16(0),
      MATRIX,
      u32((track.width ?? 0) * 0x10000),
      u32((track.height ?? 0) * 0x10000),
    ),
    ...(track.shift || track.delay
      ? [
          box(
            'edts',
            fullBox(
              'elst',
              0,
              0,
              u32(track.delay ? 2 : 1),
              ...(track.delay
                ? [u32(track.delay), u32(0xffffffff), u32(0x00010000)]
                : []),
              u32(0),
              u32(track.shift ?? 0),
              u32(0x00010000),
            ),
          ),
        ]
      : []),
    box(
      'mdia',
      fullBox(
        'mdhd',
        0,
        0,
        u32(0),
        u32(0),
        u32(track.timescale),
        u32(0),
        u16(0x55c4),
        u16(0),
      ),
      fullBox(
        'hdlr',
        0,
        0,
        u32(0),
        ascii(video ? 'vide' : 'soun'),
        zeros(12),
        [0],
      ),
      box(
        'minf',
        video
          ? fullBox('vmhd', 0, 1, zeros(8))
          : fullBox('smhd', 0, 0, zeros(4)),
        box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1))),
        box(
          'stbl',
          fullBox(
            'stsd',
            0,
            0,
            u32(1),
            track.crypt
              ? sealedEntry(sampleEntry(track), track.crypt)
              : sampleEntry(track),
          ),
          fullBox('stts', 0, 0, u32(0)),
          fullBox('stsc', 0, 0, u32(0)),
          fullBox('stsz', 0, 0, u32(0), u32(0)),
          fullBox('stco', 0, 0, u32(0)),
        ),
      ),
    ),
  );
}

/** An initialization segment: `ftyp`, then a `moov` of its tracks, their ids
 *  from 1. */
export function fmp4Init(...tracks: FixtureTrack[]): Uint8Array {
  const [track] = tracks;
  return join([
    box('ftyp', ascii('dash'), u32(0), ascii('iso6'), ascii('mp41')),
    box(
      'moov',
      fullBox(
        'mvhd',
        0,
        0,
        u32(0),
        u32(0),
        u32(track.timescale),
        u32(track.duration ?? 0),
        u32(0x00010000),
        u16(0x0100),
        zeros(10),
        MATRIX,
        zeros(24),
        u32(tracks.length + 1),
      ),
      box(
        'mvex',
        ...(track.duration ? [fullBox('mehd', 0, 0, u32(track.duration))] : []),
        ...tracks.map((_, i) =>
          fullBox('trex', 0, 0, u32(i + 1), u32(1), u32(0), u32(0), u32(0)),
        ),
      ),
      ...tracks.map(trackBox),
      ...tracks.flatMap((t) => (t.crypt ? [psshOf(t.crypt.kid)] : [])),
    ),
  ]);
}

/** A sample a segment holds, in its track's ticks. */
export interface FixtureSample {
  duration: number;
  cto?: number;
  sync: boolean;
  data: Uint8Array;
}

/**
 * A media segment of track 1, as YouTube's are: a `tfhd` with the default
 * duration where every sample lasts as long, a version-0 `trun` of sizes,
 * flags and composition offsets, and the `mdat`.
 */
export function fmp4Segment(
  sequence: number,
  decodeTime: number,
  samples: FixtureSample[],
  crypt?: FixtureCrypt,
): Uint8Array {
  return fmp4Fragment(sequence, [[decodeTime, samples]], crypt);
}

/** And one of several tracks, from 1, each where it starts and its samples,
 *  whose data is one track's after another's; of one track alone where it
 *  is encrypted. */
export function fmp4Fragment(
  sequence: number,
  tracks: [decodeTime: number, samples: FixtureSample[]][],
  crypt?: FixtureCrypt,
): Uint8Array {
  const shut = crypt
    ? tracks[0][1].map((s, i) => sealed(s.data, sequence * 1000 + i, crypt))
    : null;
  const sizes = tracks.map(([, samples]) =>
    samples.reduce((n, s) => n + s.data.length, 0),
  );
  const points = crypt?.aux === 'saio';
  /** The boxes that say how each sample is encrypted, `at` where `saio` is
   *  to say they are. */
  const how = (at: number): Uint8Array[] => {
    if (!shut) return [];
    const all = shut.flatMap((s) => s.aux);
    const senc = fullBox('senc', 0, 2, u32(shut.length), all);
    if (!points) return [senc];
    senc.set(ascii('uuid'), 4);
    return [
      fullBox('saiz', 0, 0, [shut[0].aux.length], u32(shut.length)),
      fullBox('saio', 0, 0, u32(1), u32(at)),
      senc,
    ];
  };
  const moof = (offset: number, auxiliary = 0) =>
    box(
      'moof',
      fullBox('mfhd', 0, 0, u32(sequence)),
      ...tracks.map(([decodeTime, samples], i) => {
        const same = samples.every((s) => s.duration === samples[0].duration);
        const flags = 0x1 | 0x200 | 0x400 | 0x800 | (same ? 0 : 0x100);
        const entries = samples.flatMap((s) => [
          ...(same ? [] : u32(s.duration)),
          ...u32(s.data.length),
          ...u32(s.sync ? 0x02000000 : 0x01010000),
          ...u32(s.cto ?? 0),
        ]);
        const at = sizes.slice(0, i).reduce((n, size) => n + size, offset);
        return box(
          'traf',
          fullBox(
            'tfhd',
            0,
            0x20002 | (same ? 0x8 : 0),
            u32(i + 1),
            u32(1),
            ...(same ? [u32(samples[0].duration)] : []),
          ),
          fullBox('tfdt', 0, 0, u32(decodeTime)),
          fullBox('trun', 0, flags, u32(samples.length), u32(at), entries),
          ...how(auxiliary),
        );
      }),
    );
  const size = moof(0).length;
  // what `saio` points at is the fragment's last box, past its head and count
  const auxiliary = shut
    ? size - shut.reduce((n, s) => n + s.aux.length, 0)
    : 0;
  const head = moof(size + 8, auxiliary);
  const bytes = sizes.reduce((n, size) => n + size, 0);
  return join([
    head,
    new Uint8Array([...u32(bytes + 8), ...ascii('mdat')]),
    ...(shut ?? tracks.flatMap(([, samples]) => samples)).map((s) => s.data),
  ]);
}

/** A sample's bytes that say which it is: its track, its number and some
 *  more, so that two are never alike. */
export function sampleBytes(track: string, n: number, size = 24): Uint8Array {
  const out = new Uint8Array(size);
  out[0] = track.charCodeAt(0);
  out[1] = (n >> 16) & 0xff;
  out[2] = (n >> 8) & 0xff;
  out[3] = n & 0xff;
  for (let i = 4; i < size; i += 1) out[i] = (n * 31 + i * 7) & 0xff;
  return out;
}

/**
 * A video's frames from `first`: `count` of them, `frame` ticks each, a key
 * frame every `gop`, in decode order, each B-frame-like pair after a key
 * frame shown out of order as H.264's are, so that a presentation is its
 * decode plus a composition offset of one or two frames.
 */
export function videoSamples(
  first: number,
  count: number,
  frame: number,
  gop: number,
): FixtureSample[] {
  const out: FixtureSample[] = [];
  for (let i = 0; i < count; i += 1) {
    const n = first + i;
    const inGop = n % gop;
    // I P B B P B B …: a P shows two frames on, its B-frames one back
    const cto = inGop === 0 ? frame : inGop % 3 === 1 ? 3 * frame : 0;
    out.push({
      duration: frame,
      cto,
      sync: inGop === 0,
      data: sampleBytes('v', n, 24 + (n % 7)),
    });
  }
  return out;
}

/** An audio track's frames from `first`: `count` of `frame` ticks, every
 *  one of them a sync sample. */
export function audioSamples(
  first: number,
  count: number,
  frame: number,
): FixtureSample[] {
  return Array.from({ length: count }, (_, i) => ({
    duration: frame,
    sync: true,
    data: sampleBytes('a', first + i, 16),
  }));
}

export function join(pieces: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const piece of pieces) {
    out.set(piece, at);
    at += piece.length;
  }
  return out;
}
