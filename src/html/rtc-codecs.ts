// What a page's peer connections offer: the codecs and the RTP header
// extensions, as a browser offers them, with Chrome's payload types and
// extension ids. `getCapabilities` is synchronous, so this answers it before
// any stack is loaded; the werift adapter (`./werift.ts`) configures its
// connections from the same table, so the two cannot disagree.
//
// What is here is what the stack can carry and the media pipeline will
// encode (docs/prd-webrtc.md): Opus, G.711 and DTMF's `telephone-event`;
// VP8 and VP9; and H.264 in each profile the platform's codecs have, at
// Chrome's payload types (`./platform-codecs.ts`), which X11, Wayland and
// the mock have none of. A sender's capabilities are what the platform
// encodes and a receiver's what it decodes, and an offer lists both.
//
// Light on purpose: `<Html>` reaches it whether or not a document runs
// scripts.

import { h264Formats } from './platform-codecs.js';
import type { H264Format } from './platform-codecs.js';
import type { RTCCapabilitiesLike, RTCCodecLike } from './rtc.js';

/** A codec this offers, with the payload type it is offered at. */
export interface OfferedCodec extends RTCCodecLike {
  payloadType: number;
  /** RTCP feedback, as `a=rtcp-fb` lines name it. */
  rtcpFeedback?: { type: string; parameter?: string }[];
}

/** An RTP header extension this offers, with the id it is offered at. */
export interface OfferedExtension {
  uri: string;
  id: number;
  /** Not offered until a page asks for it, with
   *  `setHeaderExtensionsToNegotiate` or in an offer it changed: what
   *  `getHeaderExtensionsToNegotiate` lists as `stopped`. It is answered
   *  wherever an offer has it, as Chrome answers it. */
  stoppedByDefault?: boolean;
}

const VIDEO_FEEDBACK = [
  { type: 'goog-remb' },
  { type: 'transport-cc' },
  { type: 'ccm', parameter: 'fir' },
  { type: 'nack' },
  { type: 'nack', parameter: 'pli' },
];

/** The codecs of each kind, in the order an offer lists them. */
export const OFFERED_CODECS: Record<'audio' | 'video', OfferedCodec[]> = {
  audio: [
    {
      mimeType: 'audio/opus',
      clockRate: 48000,
      channels: 2,
      sdpFmtpLine: 'minptime=10;useinbandfec=1',
      payloadType: 111,
      rtcpFeedback: [{ type: 'transport-cc' }],
    },
    { mimeType: 'audio/PCMU', clockRate: 8000, channels: 1, payloadType: 0 },
    { mimeType: 'audio/PCMA', clockRate: 8000, channels: 1, payloadType: 8 },
    {
      mimeType: 'audio/telephone-event',
      clockRate: 8000,
      channels: 1,
      payloadType: 126,
    },
  ],
  video: [
    {
      mimeType: 'video/VP8',
      clockRate: 90000,
      payloadType: 96,
      rtcpFeedback: VIDEO_FEEDBACK,
    },
    {
      mimeType: 'video/VP9',
      clockRate: 90000,
      sdpFmtpLine: 'profile-id=0',
      payloadType: 98,
      rtcpFeedback: VIDEO_FEEDBACK,
    },
    // a resend stream for each, at Chrome's payload types: Meet reads the
    // `a=ssrc-group:FID` an offer pairs a video sender's SSRCs in, and an
    // offer with none throws in its client before it ever asks for a call
    {
      mimeType: 'video/rtx',
      clockRate: 90000,
      sdpFmtpLine: 'apt=96',
      payloadType: 97,
    },
    {
      mimeType: 'video/rtx',
      clockRate: 90000,
      sdpFmtpLine: 'apt=98',
      payloadType: 99,
    },
  ],
};

const AUDIO_LEVEL = 'urn:ietf:params:rtp-hdrext:ssrc-audio-level';
const ABS_SEND_TIME =
  'http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time';
const TRANSPORT_CC =
  'http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01';
const MID = 'urn:ietf:params:rtp-hdrext:sdes:mid';
const RID = 'urn:ietf:params:rtp-hdrext:sdes:rtp-stream-id';
const REPAIRED_RID = 'urn:ietf:params:rtp-hdrext:sdes:repaired-rtp-stream-id';
/** When a frame was captured, in the sender's NTP clock, and how far the
 *  sender's clock is from the capture system's: what a receiver's
 *  `captureTimestamp` and `senderCaptureTimeOffset` are read from. */
const ABS_CAPTURE_TIME =
  'http://www.webrtc.org/experiments/rtp-hdrext/abs-capture-time';
/** Samples of a frame as it was encoded, for a receiver to compare
 *  (`corruption-detection.ts`). */
const CORRUPTION_DETECTION =
  'http://www.webrtc.org/experiments/rtp-hdrext/corruption-detection';
const VIDEO_ORIENTATION = 'urn:3gpp:video-orientation';

/** The header extensions of each kind, at Chrome's ids. */
export const OFFERED_EXTENSIONS: Record<'audio' | 'video', OfferedExtension[]> =
  {
    audio: [
      { uri: AUDIO_LEVEL, id: 1 },
      { uri: ABS_SEND_TIME, id: 2 },
      { uri: TRANSPORT_CC, id: 3 },
      { uri: MID, id: 4 },
      { uri: ABS_CAPTURE_TIME, id: 6, stoppedByDefault: true },
    ],
    video: [
      { uri: ABS_SEND_TIME, id: 2 },
      { uri: TRANSPORT_CC, id: 3 },
      { uri: MID, id: 4 },
      { uri: RID, id: 10 },
      { uri: REPAIRED_RID, id: 11 },
      { uri: ABS_CAPTURE_TIME, id: 6, stoppedByDefault: true },
      { uri: CORRUPTION_DETECTION, id: 7, stoppedByDefault: true },
      { uri: VIDEO_ORIENTATION, id: 13 },
    ],
  };

/** The H.264 formats as codecs, each followed by none: its rtx goes with
 *  the other rtx, after every media codec, as `OFFERED_CODECS` has them. */
function h264Codecs(formats: H264Format[]): {
  media: OfferedCodec[];
  rtx: OfferedCodec[];
} {
  return {
    media: formats.map((f) => ({
      mimeType: 'video/H264',
      clockRate: 90000,
      sdpFmtpLine: f.fmtp,
      payloadType: f.payloadType,
      rtcpFeedback: VIDEO_FEEDBACK,
    })),
    rtx: formats.map((f) => ({
      mimeType: 'video/rtx',
      clockRate: 90000,
      sdpFmtpLine: `apt=${f.payloadType}`,
      payloadType: f.rtxPayloadType,
    })),
  };
}

/**
 * The codecs a connection is configured with, for a kind: `OFFERED_CODECS`,
 * and for video the H.264 formats the platform encodes or decodes, after
 * VP8 and VP9 and before their rtx. Worked out as it is asked, since the
 * platform's codecs are the app's, which a test changes.
 */
export function offeredCodecs(kind: 'audio' | 'video'): OfferedCodec[] {
  const base = OFFERED_CODECS[kind];
  if (kind !== 'video') return base;
  const formats = h264Formats();
  if (!formats.length) return base;
  const { media, rtx } = h264Codecs(formats);
  const isRtx = (c: OfferedCodec) => c.mimeType === 'video/rtx';
  return [
    ...base.filter((c) => !isRtx(c)),
    ...media,
    ...base.filter(isRtx),
    ...rtx,
  ];
}

/** What `RTCRtpSender.getCapabilities` and `RTCRtpReceiver.getCapabilities`
 *  answer for a kind: the same for either side but for H.264, which a
 *  sender has where the platform encodes it and a receiver where it
 *  decodes it. */
export function offeredCapabilities(
  kind: 'audio' | 'video',
  side?: 'sender' | 'receiver',
): RTCCapabilitiesLike {
  let codecs = offeredCodecs(kind);
  if (side && kind === 'video') {
    const left = new Set(
      h264Formats()
        .filter((f) => (side === 'sender' ? !f.encode : !f.decode))
        .flatMap((f) => [f.payloadType, f.rtxPayloadType]),
    );
    if (left.size) codecs = codecs.filter((c) => !left.has(c.payloadType));
  }
  return {
    codecs: codecs.map((c) => ({
      mimeType: c.mimeType,
      clockRate: c.clockRate,
      ...(c.channels !== undefined ? { channels: c.channels } : {}),
      ...(c.sdpFmtpLine !== undefined ? { sdpFmtpLine: c.sdpFmtpLine } : {}),
    })),
    headerExtensions: OFFERED_EXTENSIONS[kind].map((e) => ({ uri: e.uri })),
  };
}
