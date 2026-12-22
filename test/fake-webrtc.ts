// A WebRTC stack that connects nothing: an `HtmlWebRTC` (src/html/rtc.ts)
// that writes and reads SDP as far as an offer, an answer and their
// directions go, gathers one host candidate per transport, and connects two
// of its own connections the moment both descriptions are in. CI runs no
// werift on Node 20, so it is how the page's `RTCPeerConnection` — the
// operations chain, the signalling state, the events and their order — is
// held to WebRTC 1.0 on every runtime; `webrtc-werift.test.ts` holds the
// adapter.
import { idleSource } from '../src/html/media-devices.js';
import type {
  MediaAudioData,
  MediaSourceEvents,
  MediaSourceLike,
  MediaVideoFrame,
} from '../src/html/media-devices.js';
import { offeredCapabilities } from '../src/html/rtc-codecs.js';
import type {
  HtmlWebRTC,
  RTCCandidateLike,
  RTCConnectRequest,
  RTCConnectionEvents,
  RTCConnectionLike,
  RTCDataChannelEvents,
  RTCDataChannelInitLike,
  RTCDataChannelLike,
  RTCDescriptionsLike,
  RTCDirectionLike,
  RTCRtpSourceLike,
  RTCSessionState,
  RTCStatsLike,
  RTCTransceiverInit,
  RTCTransceiverLike,
  RTCTransportStateLike,
} from '../src/html/rtc.js';

type Direction = Exclude<RTCDirectionLike, 'stopped'>;

interface Section {
  kind: string;
  mid: string;
  port: number;
  direction: Direction;
  streams: string[];
}

function sectionsOf(sdp: string | null): Section[] {
  const out: Section[] = [];
  for (const line of (sdp ?? '').split(/\r?\n/)) {
    if (line.startsWith('m=')) {
      const [kind, port] = line.slice(2).split(' ');
      out.push({
        kind,
        mid: '',
        port: Number(port),
        direction: 'sendrecv',
        streams: [],
      });
    } else if (out.length && line.startsWith('a=mid:')) {
      out[out.length - 1].mid = line.slice(6);
    } else if (
      out.length &&
      /^a=(sendrecv|sendonly|recvonly|inactive)$/.test(line)
    ) {
      out[out.length - 1].direction = line.slice(2) as Direction;
    } else if (out.length && line.startsWith('a=msid:')) {
      const stream = line.slice(7).split(' ')[0];
      if (stream !== '-') out[out.length - 1].streams.push(stream);
    }
  }
  return out;
}

const reversed = (d: Direction): Direction =>
  d === 'sendonly' ? 'recvonly' : d === 'recvonly' ? 'sendonly' : d;
const sends = (d: string) => d === 'sendrecv' || d === 'sendonly';
const receives = (d: string) => d === 'sendrecv' || d === 'recvonly';
const intersect = (mine: Direction, offered: Direction): Direction => {
  const s = sends(mine) && receives(offered);
  const r = receives(mine) && sends(offered);
  return s && r ? 'sendrecv' : s ? 'sendonly' : r ? 'recvonly' : 'inactive';
};

/**
 * A receiver's source in the fake's media mode (`FakeWebRTC({ media: true
 * })`): muted until the paired sender's first frame arrives, and handing on
 * each frame to a listener that reads frames, as a stack's decoded frames
 * are; a synchronization source a frame.
 */
export class FakeReceived implements MediaSourceLike {
  readonly label = '';
  events: MediaSourceEvents | null = null;
  muted = true;
  frames = 0;
  heard: RTCRtpSourceLike[] = [];
  size = { width: 0, height: 0 };
  constructor(readonly kind: 'audio' | 'video') {}
  listen(events: MediaSourceEvents): void {
    this.events = events;
    events.muted(this.muted);
  }
  deliver(frame: MediaVideoFrame | MediaAudioData): void {
    this.frames += 1;
    this.heard = [
      {
        kind: 'synchronization',
        source: 1234,
        timestamp: performance.timeOrigin + performance.now(),
        rtpTimestamp: this.frames * 960,
        ...(this.kind === 'audio' ? { audioLevel: 0.5 } : {}),
      },
    ];
    if (this.muted) {
      this.muted = false;
      this.events?.muted(false);
    }
    if (this.kind === 'video') {
      const f = frame as MediaVideoFrame;
      if (f.width !== this.size.width || f.height !== this.size.height) {
        this.size = { width: f.width, height: f.height };
        this.events?.changed?.();
      }
      this.events?.video?.(f);
    } else this.events?.audio?.(frame as MediaAudioData);
  }
  quiet(): void {
    if (this.muted) return;
    this.muted = true;
    this.events?.muted(true);
  }
  settings() {
    return this.size.width ? { ...this.size } : {};
  }
  capabilities() {
    return {};
  }
  reconfigure() {
    return Promise.resolve(false);
  }
  stop(): void {
    this.events = null;
  }
}

export class FakeTransceiver implements RTCTransceiverLike {
  readonly received: MediaSourceLike;
  /** What its sender was handed to send, in the media mode. */
  source: MediaSourceLike | null = null;
  mid: string | null = null;
  currentDirection: RTCDirectionLike | null = null;
  stopping = false;
  stopped = false;
  streams: string[];
  trackId: string | null;
  /** Made by a remote offer that may still be rolled back. */
  fromRemote = false;
  remoteDirection: Direction | null = null;
  remoteStreams: string[] = [];
  constructor(
    readonly kind: 'audio' | 'video',
    public direction: Direction,
    streams: string[],
    trackId: string | null,
    media = false,
    private readonly _now: () => number = () => performance.now(),
  ) {
    this.received = media ? new FakeReceived(kind) : idleSource(kind);
    this.streams = streams;
    this.trackId = trackId;
  }
  setTrack(source: MediaSourceLike | null, trackId: string | null): void {
    this.trackId = trackId;
    this.source?.stop();
    this.source = source;
    this.onTrack?.();
  }
  /** Told as `setTrack` changes what it sends, in the media mode. */
  onTrack?: () => void;
  setDirection(direction: Direction): void {
    this.direction = direction;
  }
  setStreams(ids: string[]): void {
    this.streams = ids;
  }
  setCodecPreferences(): void {}
  setHeaderExtensionsToNegotiate(): void {}
  setParameters(): Promise<void> {
    return Promise.resolve();
  }
  stop(): void {
    this.stopping = true;
  }
  sources() {
    return this.received instanceof FakeReceived
      ? this.received.heard.map((x) => ({ ...x }))
      : [];
  }
  setJitterBufferTarget(): void {}
  /** The tones sent, each with its duration, in the order sent. */
  readonly tones: string[] = [];
  /** When each tone was sent, by the stack's `now`. */
  readonly toneTimes: number[] = [];
  sendTone(tone: string, duration: number): boolean {
    this.tones.push(`${tone}:${duration}`);
    this.toneTimes.push(this._now());
    return this.kind === 'audio';
  }
  /** A sender's or a receiver's stats, which the media mode selects from
   *  the connection's. */
  statsOf?: (side: 'sender' | 'receiver') => Promise<RTCStatsLike[]>;
  stats(side: 'sender' | 'receiver' = 'sender') {
    return this.statsOf ? this.statsOf(side) : Promise.resolve([]);
  }
}

class FakeChannel implements RTCDataChannelLike {
  events: RTCDataChannelEvents | null = null;
  sent: (string | Uint8Array)[] = [];
  constructor(readonly init: RTCDataChannelInitLike) {}
  listen(events: RTCDataChannelEvents): void {
    this.events = events;
    // a negotiated channel is open as soon as it is made, as one made once
    // the association is up is; a channel the fake would announce is not
    if (this.init.negotiated) {
      if (this.init.id !== null) events.id(this.init.id);
      events.open();
    }
  }
  send(data: string | Uint8Array): void {
    this.sent.push(data);
  }
  close(): void {
    // as a stack does, after the page's call: the stream is reset, and
    // its close told once it has been
    queueMicrotask(() => {
      this.events?.closing();
      this.events?.closed();
    });
  }
}

/** One connection of the fake stack. */
export class FakeConnection implements RTCConnectionLike {
  transceivers: FakeTransceiver[] = [];
  channels: FakeChannel[] = [];
  descriptions_: RTCDescriptionsLike = {
    currentLocal: null,
    pendingLocal: null,
    currentRemote: null,
    pendingRemote: null,
  };
  candidates: (RTCCandidateLike | null)[] = [];
  closed = false;
  private _mid = 0;
  private _ufrag = Math.random().toString(36).slice(2, 6);
  private _gathered = false;
  private _transport: RTCTransportStateLike = {
    iceState: 'new',
    gatheringState: 'new',
    role: 'unknown',
    dtlsState: 'new',
    remoteCertificates: [],
    selectedPair: null,
    localParameters: null,
    remoteParameters: null,
  };

  constructor(
    readonly stack: FakeWebRTC,
    readonly request: RTCConnectRequest,
    readonly events: RTCConnectionEvents,
  ) {}

  addTransceiver(init: RTCTransceiverInit): RTCTransceiverLike {
    const t = new FakeTransceiver(
      init.kind,
      init.direction,
      init.streams,
      init.trackId,
      this.stack.media,
      this.stack.now,
    );
    t.source = init.source;
    this._media(t);
    this.transceivers.push(t);
    return t;
  }

  private _media(t: FakeTransceiver): void {
    t.onTrack = () => this._pipe();
    t.statsOf = async (side) =>
      (await this.stats()).filter(
        (x) =>
          x.mid === t.mid &&
          x.type === (side === 'sender' ? 'outbound-rtp' : 'inbound-rtp'),
      );
  }

  /** The media mode's network: once connected, each sending transceiver's
   *  frames go to the receiver of the same mid on the other connection of
   *  the stack, read through the source it was handed. */
  private _piped = new Map<FakeTransceiver, MediaSourceLike>();
  private _connected = false;
  private _pipe(): void {
    if (!this.stack.media || !this._connected || this.closed) return;
    const peer = this.stack.connections.find(
      (c) => c !== this && !c.closed && c._connected,
    );
    for (const t of this.transceivers) {
      const source =
        t.source &&
        !t.stopping &&
        t.currentDirection &&
        sends(t.currentDirection)
          ? t.source
          : null;
      const to = peer?.transceivers.find((x) => x.mid === t.mid)?.received;
      if (this._piped.get(t) === source) continue;
      this._piped.delete(t);
      if (!source || !(to instanceof FakeReceived)) continue;
      this._piped.set(t, source);
      source.listen({
        muted() {},
        ended() {},
        ...(t.kind === 'video'
          ? { video: (f: MediaVideoFrame) => to.deliver(f) }
          : { audio: (d: MediaAudioData) => to.deliver(d) }),
      });
    }
  }

  private _write(type: 'offer' | 'answer'): string {
    const lines = ['v=0', 'o=- 1 1 IN IP4 0.0.0.0', 's=-', 't=0 0'];
    const remote = sectionsOf(this.descriptions_.pendingRemote);
    const live = this.transceivers.filter((t) => !t.stopped);
    const order =
      type === 'answer'
        ? remote.map((s) => ({ s, t: live.find((t) => t.mid === s.mid) }))
        : live.map((t) => ({ s: null as Section | null, t }));
    lines.push(
      `a=group:BUNDLE ${order.map(({ s, t }) => t?.mid ?? s?.mid ?? '').join(' ')}`.trimEnd(),
    );
    lines.push(
      `a=ice-ufrag:${this._ufrag}`,
      'a=ice-pwd:fakefakefakefakefakefake',
    );
    lines.push('a=ice-options:trickle', 'a=msid-semantic: WMS');
    let n = this._mid;
    for (const { s, t } of order) {
      if (!t) continue;
      const mid = t.mid ?? String(n++);
      const port = t.stopping ? 0 : 9;
      lines.push(`m=${t.kind} ${port} UDP/TLS/RTP/SAVPF 111`, `a=mid:${mid}`);
      const direction =
        type === 'answer' && s
          ? intersect(t.direction, s.direction)
          : t.direction;
      lines.push(`a=${t.stopping ? 'inactive' : direction}`);
      if (sends(direction)) {
        // a track in no stream is `-`'s, as a browser writes it
        for (const stream of t.streams.length ? t.streams : ['-']) {
          lines.push(`a=msid:${stream} ${t.trackId ?? 'track'}`);
        }
      }
    }
    const app =
      type === 'answer'
        ? remote.some((s) => s.kind === 'application')
        : this.channels.length > 0 ||
          sectionsOf(this.descriptions_.currentLocal).some(
            (s) => s.kind === 'application',
          );
    if (app) {
      lines.push('m=application 9 UDP/DTLS/SCTP webrtc-datachannel');
      lines.push(
        `a=mid:${type === 'answer' ? remote.find((s) => s.kind === 'application')!.mid : 'data'}`,
      );
      lines.push('a=sctp-port:5000', 'a=max-message-size:262144');
    }
    return lines.join('\r\n') + '\r\n';
  }

  async createOffer(): Promise<string> {
    return this._write('offer');
  }
  async createAnswer(): Promise<string> {
    return this._write('answer');
  }

  private _state(): RTCSessionState {
    return {
      transceivers: this.transceivers.map((t) => ({
        transceiver: t,
        mid: t.mid,
        direction: t.stopping ? 'stopped' : t.direction,
        currentDirection: t.currentDirection,
        remoteDirection: t.remoteDirection,
        stopped: t.stopped,
        sender: {
          transport: t.mid !== null ? 1 : null,
          // what a stack answers once a description gave the transceiver
          // an m-section, an offer's too: the page's realm takes it from
          // an answer only
          parameters: {
            codecs:
              t.mid !== null
                ? [
                    {
                      payloadType: 111,
                      mimeType: 'audio/opus',
                      clockRate: 48000,
                      channels: 2,
                      sdpFmtpLine: 'minptime=10;useinbandfec=1',
                    },
                    // DTMF's, which a browser negotiates beside its voice
                    ...(t.kind === 'audio'
                      ? [
                          {
                            payloadType: 126,
                            mimeType: 'audio/telephone-event',
                            clockRate: 8000,
                          },
                        ]
                      : []),
                  ]
                : [],
            headerExtensions: [],
            rtcp: { cname: 'fake', reducedSize: true },
          },
        },
        receiver: {
          transport: t.mid !== null ? 1 : null,
          parameters: {
            codecs: [],
            headerExtensions: [],
            rtcp: { cname: 'fake', reducedSize: true },
          },
          streams:
            t.remoteDirection && sends(t.remoteDirection)
              ? t.remoteStreams
              : [],
        },
        headerExtensions: [],
      })),
      // a stack makes its SCTP transport for a data m-section either side
      // offered
      sctp: [
        this.descriptions_.pendingLocal ?? this.descriptions_.currentLocal,
        this.descriptions_.pendingRemote ?? this.descriptions_.currentRemote,
      ].some((d) => sectionsOf(d).some((s) => s.kind === 'application'))
        ? { transport: 1, maxMessageSize: 262144, maxChannels: null }
        : null,
    };
  }

  private _tellTransport(next: Partial<RTCTransportStateLike>): void {
    this._transport = { ...this._transport, ...next };
    this.events.transport(1, this._transport);
  }

  /** One host candidate, then the end of them, a task after the first
   *  local description. */
  private _gather(): void {
    if (this._gathered) return;
    this._gathered = true;
    setTimeout(() => {
      if (this.closed) return;
      this._tellTransport({
        gatheringState: 'gathering',
        localParameters: {
          usernameFragment: this._ufrag,
          password: 'fakefakefakefakefakefake',
        },
      });
      this.events.candidate(1, {
        candidate: `candidate:1 1 udp 2122260223 192.0.2.1 ${40000 + this.stack.connections.indexOf(this)} typ host`,
        sdpMid: this.transceivers.find((t) => t.mid !== null)?.mid ?? 'data',
        sdpMLineIndex: 0,
        usernameFragment: this._ufrag,
      });
      setTimeout(() => {
        if (!this.closed) this._tellTransport({ gatheringState: 'complete' });
      }, 0);
    }, 0);
  }

  /** Connected, a task after both descriptions are in. */
  private _connectSoon(): void {
    setTimeout(() => {
      if (this.closed) return;
      this._tellTransport({ iceState: 'checking', dtlsState: 'new' });
      setTimeout(() => {
        if (this.closed) return;
        this._tellTransport({
          iceState: 'connected',
          dtlsState: 'connecting',
          role: 'controlling',
        });
        setTimeout(() => {
          if (this.closed) return;
          this._tellTransport({ dtlsState: 'connected' });
          this._connected = true;
          for (const c of this.stack.connections) c._pipe();
        }, 0);
      }, 0);
    }, 0);
  }

  async setLocalDescription(
    type: 'offer' | 'answer' | 'pranswer' | 'rollback',
    sdp: string,
  ): Promise<RTCSessionState> {
    const d = this.descriptions_;
    if (type === 'rollback') {
      d.pendingLocal = null;
      for (const t of this.transceivers) if (!t.currentDirection) t.mid = null;
      return this._state();
    }
    const sections = sectionsOf(sdp);
    if (type === 'offer') {
      d.pendingLocal = sdp;
      const live = this.transceivers.filter((t) => !t.stopped);
      sections
        .filter((s) => s.kind !== 'application')
        .forEach((s, i) => {
          const t = live[i];
          if (t && t.mid === null) t.mid = s.mid;
        });
      this._mid = Math.max(
        this._mid,
        ...sections.map((s) => Number(s.mid) + 1).filter(Number.isFinite),
      );
    } else {
      d.currentLocal = sdp;
      d.currentRemote = d.pendingRemote;
      d.pendingLocal = null;
      d.pendingRemote = null;
      for (const s of sections) {
        const t = this.transceivers.find((x) => x.mid === s.mid);
        if (!t) continue;
        t.fromRemote = false;
        if (s.port === 0) {
          t.stopped = true;
          t.currentDirection = 'stopped';
        } else t.currentDirection = s.direction;
      }
      this._connectSoon();
    }
    this._gather();
    return this._state();
  }

  async setRemoteDescription(
    type: 'offer' | 'answer' | 'pranswer' | 'rollback',
    sdp: string,
  ): Promise<RTCSessionState> {
    const d = this.descriptions_;
    if (type === 'rollback') {
      d.pendingRemote = null;
      this.transceivers = this.transceivers.filter((t) => !t.fromRemote);
      return this._state();
    }
    const sections = sectionsOf(sdp);
    if (type === 'offer') {
      d.pendingRemote = sdp;
      for (const s of sections) {
        if (s.kind === 'application') continue;
        let t = this.transceivers.find((x) => x.mid === s.mid);
        if (!t) {
          t = new FakeTransceiver(
            s.kind as 'audio' | 'video',
            'recvonly',
            [],
            null,
            this.stack.media,
            this.stack.now,
          );
          this._media(t);
          t.mid = s.mid;
          t.fromRemote = true;
          this.transceivers.push(t);
        }
        t.remoteDirection = s.direction;
        t.remoteStreams = s.streams;
        // a rejected m-section stops its transceiver (WebRTC 1.0, 4.4.1.6)
        if (s.port === 0) t.stopping = true;
      }
    } else {
      d.currentRemote = sdp;
      d.currentLocal = d.pendingLocal;
      d.pendingLocal = null;
      d.pendingRemote = null;
      for (const s of sections) {
        const t = this.transceivers.find((x) => x.mid === s.mid);
        if (!t) continue;
        t.remoteDirection = s.direction;
        t.remoteStreams = s.streams;
        if (s.port === 0 || t.stopping) {
          t.stopped = true;
          t.currentDirection = 'stopped';
        } else t.currentDirection = reversed(s.direction);
      }
      this._connectSoon();
    }
    return this._state();
  }

  async addIceCandidate(candidate: RTCCandidateLike | null): Promise<void> {
    this.candidates.push(candidate);
  }
  restartIce(): void {
    this._ufrag = Math.random().toString(36).slice(2, 6);
  }
  setConfiguration(): void {}
  descriptions(): RTCDescriptionsLike {
    return { ...this.descriptions_ };
  }
  createDataChannel(init: RTCDataChannelInitLike): RTCDataChannelLike {
    const ch = new FakeChannel(init);
    this.channels.push(ch);
    return ch;
  }
  async stats() {
    const out: RTCStatsLike[] = [
      { id: 'P', type: 'peer-connection', timestamp: 0 },
    ];
    // the media mode's streams: a stack names each by its mid, and knows
    // nothing of the page's track ids
    for (const t of this.transceivers) {
      if (t.mid === null || t.stopping) continue;
      if (this._piped.has(t)) {
        out.push({
          id: `OT${t.mid}`,
          type: 'outbound-rtp',
          timestamp: 0,
          kind: t.kind,
          mid: t.mid,
          ssrc: 1,
          mediaSourceId: `MS${t.mid}`,
        });
        out.push({
          id: `MS${t.mid}`,
          type: 'media-source',
          timestamp: 0,
          kind: t.kind,
          trackIdentifier: 'the stack’s own',
        });
      }
      if (t.received instanceof FakeReceived && t.received.frames) {
        out.push({
          id: `IT${t.mid}`,
          type: 'inbound-rtp',
          timestamp: 0,
          kind: t.kind,
          mid: t.mid,
          ssrc: 1234,
          trackIdentifier: 'the stack’s own',
          packetsReceived: t.received.frames,
        });
      }
    }
    return out;
  }
  close(): void {
    this.closed = true;
    for (const source of this._piped.values()) source.stop();
    this._piped.clear();
    // the far side hears no more, and mutes as a stack's receiver does
    for (const c of this.stack.connections) {
      if (c === this) continue;
      for (const t of c.transceivers) {
        if (t.received instanceof FakeReceived) t.received.quiet();
      }
    }
  }
}

/** The fake stack: every connection it made, in order. */
export class FakeWebRTC implements HtmlWebRTC {
  connections: FakeConnection[] = [];
  private _certificates = 0;
  /** Whether a connection carries its senders' frames to the other's
   *  receivers, as a stack with a media pipeline does. */
  readonly media: boolean;
  /** What a transceiver stamps a tone it is handed with: the wall clock, or
   *  a clock the test holds. */
  readonly now: () => number;
  constructor(options: { media?: boolean; now?: () => number } = {}) {
    this.media = !!options.media;
    this.now = options.now ?? (() => performance.now());
  }
  connect(
    request: RTCConnectRequest,
    events: RTCConnectionEvents,
  ): RTCConnectionLike {
    const c = new FakeConnection(this, request, events);
    this.connections.push(c);
    return c;
  }
  async generateCertificate(_keygen: unknown, expires: number) {
    return {
      id: ++this._certificates,
      expires,
      fingerprints: [{ algorithm: 'sha-256', value: 'AB:CD:EF' }],
    };
  }
  capabilities(kind: 'audio' | 'video', side?: 'sender' | 'receiver') {
    return offeredCapabilities(kind, side);
  }
}
