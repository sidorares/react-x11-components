// Where werift's codec negotiation differs from a browser's, and what the
// adapter (`./werift.ts`) does about each. Two are werift's choices of
// codecs, made inside its transceiver manager, so the adapter narrows what
// werift made there (`keepPreferredCodecs`); the rest is the remote SDP,
// which is put as werift reads it before it is handed over
// (`asWeriftReads`). And a remote answer is paired with every codec
// supported, as JSEP has it, where werift paired it with what was offered
// alone (`answersWithUnoffered`).
// docs/prd-webrtc.md has the table, with the werift issue for each.
//
// None of it changes an offer that nothing asked to change: a transceiver
// with no codec preferences offers what `OFFERED_CODECS` lists, rtx paired
// in an `a=ssrc-group:FID` as Meet reads it (`./rtc-codecs.ts`).

import type { RTCCodecLike } from './rtc.js';

/** A werift codec, the slice read here. */
export interface WCodecLike {
  payloadType?: number;
  mimeType: string;
  clockRate: number;
  channels?: number;
  parameters?: string;
  rtcpFeedback?: unknown[];
}

/** What of a werift transceiver its codecs are resolved on. */
interface ResolvedTransceiver {
  codecs: WCodecLike[];
  kind?: string;
  direction?: string;
}

const nameOf = (c: { mimeType: string }): string =>
  c.mimeType.toLowerCase().split('/')[1] ?? '';

/** Codecs that carry another codec's media, which name it as theirs. */
const AUXILIARY = new Set(['rtx', 'red', 'ulpfec', 'flexfec-03']);

/** The payload type an rtx's `apt` names, or null. */
function aptOf(c: WCodecLike): number | null {
  const m = /(?:^|;)\s*apt=(\d+)/.exec(c.parameters ?? '');
  return m ? Number(m[1]) : null;
}

/** The payload types a codec carries the media of: an rtx's `apt`, a
 *  red's `a/b`; none for ulpfec, which protects whatever it is sent with. */
function carries(c: WCodecLike): number[] {
  const name = nameOf(c);
  if (name === 'rtx') {
    const apt = aptOf(c);
    return apt === null ? [] : [apt];
  }
  if (name === 'red') {
    return (c.parameters ?? '')
      .split('/')
      .map(Number)
      .filter((n) => !Number.isNaN(n));
  }
  return [];
}

/** The fmtp parameters that tell formats of one MIME type apart, as
 *  werift's own pairing has them: H.264's profile and packetization mode
 *  (RFC 6184), VP9's and AV1's profile. */
const FORMAT_PARAMETERS: Record<string, string[]> = {
  h264: ['profile-level-id', 'packetization-mode'],
  vp9: ['profile-id'],
  av1: ['profile'],
};

/** A codec's format parameters, as text, lower-cased; an absent one is
 *  its default, which for H.264's mode is 0 and for the rest none. */
function formatOf(c: RTCCodecLike | WCodecLike): string[] {
  const line =
    'sdpFmtpLine' in c ? c.sdpFmtpLine : (c as WCodecLike).parameters;
  const params = new Map<string, string>();
  for (const part of (line ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0) {
      params.set(
        part.slice(0, at).trim().toLowerCase(),
        part
          .slice(at + 1)
          .trim()
          .toLowerCase(),
      );
    }
  }
  const name = nameOf(c);
  return (FORMAT_PARAMETERS[name] ?? []).map(
    (p) =>
      params.get(p) ??
      (name === 'h264' && p === 'packetization-mode' ? '0' : ''),
  );
}

/** Whether two codecs are the same media format, payload type apart: the
 *  same MIME type, clock rate and channels, and for H.264 the same profile
 *  and mode, which are other formats of one name. */
function sameFormat(a: RTCCodecLike | WCodecLike, b: WCodecLike): boolean {
  if (
    a.mimeType.toLowerCase() !== b.mimeType.toLowerCase() ||
    a.clockRate !== b.clockRate ||
    (a.channels ?? 1) !== (b.channels ?? 1)
  )
    return false;
  const x = formatOf(a);
  const y = formatOf(b);
  return x.every((v, i) => !v || !y[i] || v === y[i]);
}

/** Each werift transceiver's codec preferences, as the page set them: what
 *  `narrowToPreferences` holds werift's codecs to. */
const PREFERRED = new WeakMap<object, RTCCodecLike[]>();

/** `setCodecPreferences`, already checked: an empty list is none. */
export function notePreferences(t: object, codecs: RTCCodecLike[]): void {
  if (codecs.length) PREFERRED.set(t, codecs);
  else PREFERRED.delete(t);
}

/**
 * werift's codecs held to a transceiver's preferences, as a browser holds
 * them (WebRTC 1.0, 5.4 `setCodecPreferences`; JSEP 5.2.1, 5.3.1): a media
 * codec only if a preference names its format, and an rtx, a red or a
 * ulpfec only if a preference names its kind and every codec it carries is
 * kept. werift 0.26 matches a preference by its MIME type and clock rate
 * alone, so every rtx preference is the first rtx configured, the one at
 * apt=96, and it keeps the codec a preferred rtx carries: preferences of
 * every video codec but VP8 kept VP8, through `rtx apt=96`. And it adds back
 * every rtx whose codec is kept, so no preference list took rtx out. The
 * order is werift's, which is the preferences' (`applyCodecPreferences`).
 */
export function narrowToPreferences(
  codecs: WCodecLike[],
  preferences: RTCCodecLike[] | undefined,
): WCodecLike[] {
  if (!preferences?.length) return codecs;
  const kinds = new Set(preferences.map(nameOf));
  const media = codecs.filter(
    (c) =>
      !AUXILIARY.has(nameOf(c)) &&
      preferences.some((p) => !AUXILIARY.has(nameOf(p)) && sameFormat(p, c)),
  );
  // what nothing would carry the media of is no answer: werift's own
  if (media.length === 0) return codecs;
  const kept = new Set(media.map((c) => c.payloadType));
  return codecs.filter((c) => {
    const name = nameOf(c);
    if (!AUXILIARY.has(name)) return media.includes(c);
    if (!kinds.has(name)) return false;
    return carries(c).every((pt) => kept.has(pt));
  });
}

/** Codecs in the order of the first preference each answers to — a media
 *  codec's of its format, an rtx's or a red's of its kind — the rest after,
 *  as they were. */
function inPreferenceOrder(
  codecs: WCodecLike[],
  preferences: RTCCodecLike[],
): WCodecLike[] {
  const rank = (c: WCodecLike): number => {
    const at = preferences.findIndex((p) =>
      AUXILIARY.has(nameOf(c))
        ? nameOf(p) === nameOf(c)
        : !AUXILIARY.has(nameOf(p)) && sameFormat(p, c),
    );
    return at < 0 ? preferences.length : at;
  };
  return codecs
    .map((c, i) => ({ c, i, r: rank(c) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.c);
}

/** werift's transceiver manager, the methods that resolve a transceiver's
 *  codecs: for an offer, for an answer, and for a remote offer as it is
 *  set, which an answer is made from where nothing changed since. */
interface WTransceiverManager {
  assignTransceiverCodecs(t: ResolvedTransceiver): void;
  /** The configured codecs of a kind for a direction: what werift resolves
   *  a first offer's codecs from. */
  filterCodecsByDirection?(kind: string, direction: string): WCodecLike[];
  refreshAnswerCodecs(t: ResolvedTransceiver, remote: unknown): void;
  /** werift's configuration: the codecs it supports, by kind. */
  config?: { codecs?: Record<string, WCodecLike[] | undefined> };
  planRemoteRtpCodecs(
    remote: { type?: string },
    find: (media: unknown, index: number) => object | undefined,
  ): Map<number, WCodecLike[]>;
}

/** A transceiver with an offer of its own outstanding. */
interface OfferedTransceiver {
  kind?: string;
  pendingLocalOfferCodecs?: WCodecLike[];
}

/** The MIME types of the codecs that carry media, lower-cased. */
function primaryTypes(codecs: { mimeType: string }[]): Set<string> {
  return new Set(
    codecs
      .filter((c) => !AUXILIARY.has(nameOf(c)))
      .map((c) => c.mimeType.toLowerCase()),
  );
}

/**
 * The codecs an answer to an offer may pair with: what was offered, then
 * each codec supported (`configured`) of a MIME type the offer did not
 * list, with the rtx that carries it. JSEP lets an answer list "formats that
 * are locally supported but not present in the offer" (RFC 8829, 5.3.1),
 * and a browser sends with one: werift pairs an answer with what it offered
 * alone, and refuses one that lists only another as having no codec in
 * common.
 */
function withUnoffered(
  offered: WCodecLike[],
  configured: WCodecLike[],
): WCodecLike[] {
  const listed = primaryTypes(offered);
  const added = configured.filter(
    (c) => !AUXILIARY.has(nameOf(c)) && !listed.has(c.mimeType.toLowerCase()),
  );
  if (!added.length) return offered;
  const pts = new Set(offered.map((c) => c.payloadType));
  const media = added.filter((c) => !pts.has(c.payloadType));
  const carried = new Set(media.map((c) => c.payloadType));
  const rtx = configured.filter(
    (c) =>
      nameOf(c) === 'rtx' &&
      !pts.has(c.payloadType) &&
      carries(c).every((pt) => carried.has(pt)),
  );
  return [...offered, ...media, ...rtx];
}

/** werift's peer connection, what of it an answer is set through. */
interface WPeerWithTransceivers {
  setRemoteDescription(description: { type?: string }): Promise<unknown>;
  getTransceivers(): OfferedTransceiver[];
}

/** werift's session description manager, the check a remote answer goes
 *  through before it is applied. */
interface WSdpManager {
  pendingLocalDescription?: {
    media: { kind: string; port: number; rtp: { codecs: WCodecLike[] } }[];
  };
  assertRemoteAnswerCodecs(remote: {
    type?: string;
    media: { kind: string; port: number; rtp: { codecs: WCodecLike[] } }[];
  }): void;
}

/**
 * Lets a remote answer list a codec supported here that the offer did not
 * (`withUnoffered`): werift refuses, before it applies an answer, one whose
 * m-section has no codec of the offer's. The check is werift's still, with
 * the codecs configured for each kind counted as offered.
 */
function answersWithUnoffered(pc: unknown, tm: WTransceiverManager): void {
  const sdp = (pc as { sdpManager?: WSdpManager }).sdpManager;
  const peer = pc as WPeerWithTransceivers;
  if (
    !sdp ||
    typeof sdp.assertRemoteAnswerCodecs !== 'function' ||
    typeof peer.setRemoteDescription !== 'function' ||
    typeof peer.getTransceivers !== 'function'
  )
    return;
  // what werift pairs an answer with, and checks it has codecs in, is each
  // transceiver's offered codecs: widened while the answer is set, and put
  // back where werift did not take them up
  const set = peer.setRemoteDescription;
  peer.setRemoteDescription = async function (description) {
    const type = description?.type;
    if (type !== 'answer' && type !== 'pranswer')
      return set.call(this, description);
    const widened: {
      t: OfferedTransceiver;
      to: WCodecLike[];
      was: WCodecLike[];
    }[] = [];
    for (const t of peer.getTransceivers()) {
      const was = t.pendingLocalOfferCodecs;
      const supported = t.kind ? tm.config?.codecs?.[t.kind] : undefined;
      if (!was || !supported) continue;
      const to = withUnoffered(was, supported);
      if (to === was) continue;
      t.pendingLocalOfferCodecs = to;
      widened.push({ t, to, was });
    }
    try {
      return await set.call(this, description);
    } finally {
      for (const { t, to, was } of widened) {
        if (t.pendingLocalOfferCodecs === to) t.pendingLocalOfferCodecs = was;
      }
    }
  };
  const check = sdp.assertRemoteAnswerCodecs;
  sdp.assertRemoteAnswerCodecs = function (remote) {
    const offer = this.pendingLocalDescription;
    const configured = tm.config?.codecs;
    if (!offer || !configured) return check.call(this, remote);
    const media = offer.media.map((m) => {
      const supported = configured[m.kind];
      if (!supported || m.port === 0) return m;
      const codecs = withUnoffered(m.rtp.codecs, supported);
      return codecs === m.rtp.codecs ? m : { ...m, rtp: { ...m.rtp, codecs } };
    });
    this.pendingLocalDescription = { ...offer, media };
    try {
      return check.call(this, remote);
    } finally {
      this.pendingLocalDescription = offer;
    }
  };
}

/**
 * Holds what werift resolves a connection's transceivers' codecs to — for
 * an offer, and for an answer to a remote offer — to the page's
 * preferences (`narrowToPreferences`). The adapter reaches into werift's
 * transceiver manager for it: werift has no public way to say which rtx a
 * preference means. A werift without the methods is left as it is.
 */
export function keepPreferredCodecs(pc: unknown): void {
  const tm = (pc as { transceiverManager?: WTransceiverManager })
    .transceiverManager;
  if (
    !tm ||
    typeof tm.assignTransceiverCodecs !== 'function' ||
    typeof tm.refreshAnswerCodecs !== 'function' ||
    typeof tm.planRemoteRtpCodecs !== 'function'
  )
    return;
  answersWithUnoffered(pc, tm);
  const assign = tm.assignTransceiverCodecs;
  const refresh = tm.refreshAnswerCodecs;
  const plan = tm.planRemoteRtpCodecs;
  tm.planRemoteRtpCodecs = function (remote, find) {
    const found = new Map<number, object | undefined>();
    const planned = plan.call(this, remote, (media, index) => {
      const t = find(media, index);
      found.set(index, t);
      return t;
    });
    if (remote?.type !== 'offer') return planned;
    for (const [index, codecs] of planned) {
      const t = found.get(index);
      if (t && codecs.length) {
        planned.set(index, narrowToPreferences(codecs, PREFERRED.get(t)));
      }
    }
    return planned;
  };
  tm.assignTransceiverCodecs = function (t) {
    assign.call(this, t);
    const preferences = PREFERRED.get(t);
    if (!preferences) return;
    // werift takes, for each preference, the first configured codec of its
    // MIME type, so a preference of Constrained Baseline H.264 was Baseline,
    // configured first: narrowed from what werift took, the right format was
    // never there. So the configured codecs are narrowed instead, in the
    // preferences' order, as werift orders what it takes
    const configured =
      typeof this.filterCodecsByDirection === 'function' &&
      t.kind !== undefined &&
      t.direction !== undefined
        ? this.filterCodecsByDirection(t.kind, t.direction)
        : t.codecs;
    const kept = narrowToPreferences(configured, preferences);
    t.codecs =
      kept === configured
        ? narrowToPreferences(t.codecs, preferences)
        : inPreferenceOrder(kept, preferences);
  };
  tm.refreshAnswerCodecs = function (t, remote) {
    refresh.call(this, t, remote);
    t.codecs = narrowToPreferences(t.codecs, PREFERRED.get(t));
  };
}

/** The payload types RFC 3551 gives a format, which an m-section may list
 *  with no `a=rtpmap`. */
const STATIC_TYPES: Record<string, Record<number, string>> = {
  audio: {
    0: 'PCMU/8000',
    3: 'GSM/8000',
    4: 'G723/8000',
    8: 'PCMA/8000',
    9: 'G722/8000',
    13: 'CN/8000',
    18: 'G729/8000',
  },
  video: {
    26: 'JPEG/90000',
    31: 'H261/90000',
    32: 'MPV/90000',
    34: 'H263/90000',
  },
};

/**
 * A remote description as werift reads it: each m-section with an
 * `a=rtpmap` for a static payload type it lists with none, and its
 * `a=rtpmap` lines in the order its m-line lists the formats. werift knows
 * a codec only by its `a=rtpmap`, so `m=audio … 111 0` with no
 * `a=rtpmap:0` negotiated no PCMU; and it puts a remote answer's codecs in
 * the order of the `a=rtpmap` lines, where the m-line's is the answerer's
 * preference (RFC 3264, 6.1). A description whose sections are as werift
 * reads them comes back as it is, which a browser's always does.
 */
export function asWeriftReads(sdp: string): string {
  const lines = sdp.split('\r\n');
  let changed = false;
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const m = /^m=(\w+) \S+ \S+((?: \S+)*)$/.exec(line);
    if (!m) {
      out.push(line);
      i++;
      continue;
    }
    let end = i + 1;
    while (end < lines.length && !lines[end].startsWith('m=')) end++;
    const section = lines.slice(i, end);
    const formats = m[2].trim().split(' ').filter(Boolean);
    const shaped = shapeSection(section, m[1], formats);
    if (shaped !== section) changed = true;
    out.push(...shaped);
    i = end;
  }
  return changed ? out.join('\r\n') : sdp;
}

function shapeSection(
  section: string[],
  kind: string,
  formats: string[],
): string[] {
  const rtpmapOf = (l: string): string | null =>
    /^a=rtpmap:(\d+) /.exec(l)?.[1] ?? null;
  const mapped = new Set(section.map(rtpmapOf).filter((x) => x !== null));
  const statics = STATIC_TYPES[kind] ?? {};
  const added = formats
    .filter((f) => !mapped.has(f) && statics[Number(f)])
    .map((f) => `a=rtpmap:${f} ${statics[Number(f)]}`);
  const rtpmaps = section.filter((l) => rtpmapOf(l) !== null);
  const rank = (l: string): number => {
    const at = formats.indexOf(rtpmapOf(l)!);
    return at < 0 ? formats.length : at;
  };
  const sorted = [...rtpmaps, ...added].sort((a, b) => rank(a) - rank(b));
  if (!added.length && sorted.every((l, k) => l === rtpmaps[k])) return section;
  // the rtpmaps, in format order, where the first of them was; added ones
  // after the m-line's own attributes where there were none
  const first = section.findIndex((l) => rtpmapOf(l) !== null);
  const rest = section.filter((l) => rtpmapOf(l) === null);
  // nothing before the first rtpmap is one, so it stands at the same index
  // in what is left
  const at = first < 0 ? lastNonEmpty(rest) + 1 : first;
  return [...rest.slice(0, at), ...sorted, ...rest.slice(at)];
}

function lastNonEmpty(lines: string[]): number {
  for (let k = lines.length - 1; k >= 0; k--) if (lines[k] !== '') return k;
  return 0;
}
