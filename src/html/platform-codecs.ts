// The platform's video codecs, as a page's peer connections see them:
// core's `videoCodecs(app)` — VideoToolbox on a Mac, Media Foundation on
// Windows once core has its rung — read for what it encodes and decodes,
// and the H.264 rows an offer lists for it (docs/prd-platform-codecs.md).
// The codecs themselves are made in `./media-codecs.ts`, beside libav.js's.
//
// Light on purpose, as `./rtc-codecs.ts` is: `getCapabilities` answers at
// once and before any stack is loaded, so what the platform has is asked
// synchronously, of an object core made as the app started, and nothing
// here opens a codec.
//
// A platform with no codecs — X11, Wayland, the mock, a Mac whose bridge is
// older than the verbs — offers no H.264. That is an ordinary state, as a
// machine with no libav.js is, and the offer is what it was.

import { videoCodecs } from 'react-x11';

/** A codec core codes, as its capabilities name it. */
export type PlatformCodec = 'h264' | 'hevc';

/** One row of what core's codecs say they have. */
export interface PlatformCapability {
  codec: string;
  profiles: string[];
  hardware: boolean;
}

/** A coded frame, as core's encoder answers it. */
export interface PlatformEncoded {
  data: Uint8Array;
  key: boolean;
  time: number;
}

/** A picture, as core's decoder answers it: I420. */
export interface PlatformPicture {
  format: string;
  width: number;
  height: number;
  planes: Uint8Array[];
  strides: number[];
  time: number;
}

/** Core's encoder, the slice used here. */
export interface PlatformEncoder {
  encode(
    frame: {
      format: 'I420';
      width: number;
      height: number;
      planes: Uint8Array[];
      strides: number[];
    },
    time: number,
    options?: { key?: boolean },
  ): Promise<PlatformEncoded | null>;
  configure?(rates: {
    bitRate?: number;
    maxBitRate?: number;
    frameRate?: number;
  }): void;
  close(): void;
}

/** Core's decoder, the slice used here. */
export interface PlatformDecoder {
  decode(data: Uint8Array, time: number): Promise<PlatformPicture | null>;
  close(): void;
}

/** What core's `videoCodecs(app)` answers, the slice used here. */
export interface PlatformVideoCodecs {
  readonly name: string;
  capabilities(): {
    encode: PlatformCapability[];
    decode: PlatformCapability[];
  };
  encoder(config: Record<string, unknown>): PlatformEncoder;
  decoder(config: Record<string, unknown>): PlatformDecoder;
}

/**
 * Where the platform's codecs come from: core's ladder, asked of the app
 * there is. A test sets `source` to codecs of its own — react-x11/test's
 * `fakeVideoCodecs` — as it sets `codecThreads.pageThread`.
 */
export const platformCodecs = {
  source: (): PlatformVideoCodecs | null =>
    (videoCodecs() as PlatformVideoCodecs | null) ?? null,
};

/** The platform's codecs, or null where it has none, or where asking threw:
 *  no codecs is never an error. */
export function platform(): PlatformVideoCodecs | null {
  try {
    return platformCodecs.source();
  } catch {
    return null;
  }
}

/** The row for a codec in a direction, or undefined where the platform has
 *  none. */
export function platformRow(
  codec: PlatformCodec,
  direction: 'encode' | 'decode',
): PlatformCapability | undefined {
  const codecs = platform();
  if (!codecs) return undefined;
  try {
    return codecs.capabilities()[direction].find((r) => r.codec === codec);
  } catch {
    return undefined;
  }
}

// --- H.264 ------------------------------------------------------------------

/** RFC 6184's `profile-level-id` for each profile core names, at level 3.1
 *  (`1f`), which is Chrome's in an offer: what its first two bytes say is
 *  the profile, its last the level. */
const PROFILE_LEVEL_IDS: Record<string, string> = {
  'constrained-baseline': '42e01f',
  baseline: '42001f',
  main: '4d001f',
  high: '64001f',
};

/** The order an offer lists the profiles in: Chrome's. */
const PROFILE_ORDER = ['baseline', 'constrained-baseline', 'main', 'high'];

/**
 * The payload types each H.264 profile is offered at, with its rtx:
 * Chrome's, so a page that compares an offer with Chrome's finds them where
 * it looks.
 */
const PAYLOAD_TYPES: Record<string, [number, number]> = {
  '42001f': [102, 121],
  '42e01f': [125, 107],
  '4d001f': [124, 119],
  '64001f': [123, 118],
};

/** One H.264 format an offer lists: a profile, in packetization mode 1. */
export interface H264Format {
  profileLevelId: string;
  payloadType: number;
  rtxPayloadType: number;
  fmtp: string;
  /** Whether the platform encodes it, and whether it decodes it. */
  encode: boolean;
  decode: boolean;
}

/**
 * The H.264 formats the platform has, in either direction: each profile it
 * names, `level-asymmetry-allowed` set, as Chrome offers them. Empty where
 * it has no H.264.
 *
 * Packetization mode 1 alone. Mode 0 sends each NAL unit as one packet, so
 * a sender has to hold its encoder's slices under a packet, and
 * VideoToolbox's hardware encoder ignores `MaxH264SliceBytes`: a noisy
 * 640×480 key frame was one slice of 155 KB whatever it was set to. A
 * sender that cannot hold to that does not offer mode 0, and Chrome's
 * offer has mode 1 beside every mode 0 it lists, which an answer takes.
 */
export function h264Formats(): H264Format[] {
  const enc = platformRow('h264', 'encode')?.profiles ?? [];
  const dec = platformRow('h264', 'decode')?.profiles ?? [];
  const out: H264Format[] = [];
  for (const profile of PROFILE_ORDER) {
    const encode = enc.includes(profile);
    const decode = dec.includes(profile);
    if (!encode && !decode) continue;
    const profileLevelId = PROFILE_LEVEL_IDS[profile];
    const [payloadType, rtxPayloadType] = PAYLOAD_TYPES[profileLevelId];
    out.push({
      profileLevelId,
      payloadType,
      rtxPayloadType,
      fmtp:
        'level-asymmetry-allowed=1;packetization-mode=1;' +
        `profile-level-id=${profileLevelId}`,
      encode,
      decode,
    });
  }
  return out;
}

/** An fmtp line's parameters, by name, lower-cased. */
export function fmtpOf(line: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (line ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    out[part.slice(0, at).trim().toLowerCase()] = part.slice(at + 1).trim();
  }
  return out;
}

/**
 * The profile a `profile-level-id` names, as core names it (RFC 6184, 8.1;
 * H.264, A.2): Baseline with `constraint_set1_flag` is Constrained
 * Baseline, as is Main with it; null for one core has no name for.
 */
export function h264Profile(profileLevelId: string | undefined): string | null {
  const id = (profileLevelId ?? '').toLowerCase();
  if (!/^[0-9a-f]{6}$/.test(id)) return null;
  const idc = parseInt(id.slice(0, 2), 16);
  const iop = parseInt(id.slice(2, 4), 16);
  const set1 = (iop & 0x40) !== 0;
  if (idc === 0x42) return set1 ? 'constrained-baseline' : 'baseline';
  if (idc === 0x4d) return set1 ? 'constrained-baseline' : 'main';
  if (idc === 0x64) return 'high';
  return null;
}
