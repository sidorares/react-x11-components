// What a page's peer connections encode and decode their media with: VP8,
// VP9 and Opus through libav.js's `webm-vp9` build — FFmpeg's libavcodec
// with libvpx and libopus, compiled to WebAssembly — and G.711, which is a
// table, here. The werift adapter's media pipeline (`./werift-media.ts`)
// reads frames from a page's sources, encodes them with this and hands the
// packets to werift's RTP sender, and decodes what werift's receiver hands
// it back into a receiver's frames.
//
// libav.js is an optional peer, as werift is: some 19 megabytes installed,
// which an app that sends no media over a connection never wants, so it is
// never installed for anyone. It is reached by a dynamic `import()` whose
// specifier the compiler cannot see, the first time media must flow, and its
// types are written out here, structurally, so an app without it
// type-checks. Not installed, a connection still connects and negotiates
// its codecs, and sends and receives no Opus, VP8 or VP9: a receiver's track
// stays muted, as one whose peer sends nothing does. G.711 needs none of it.
//
// What a peer sends is parsed in WebAssembly, never in native code
// (docs/prd-webrtc.md, "Threat model"). One instance of libav.js serves
// every codec of the process, its calls one after another (`serial`): it is
// one WebAssembly memory, and each call runs to its end on the thread that
// made it. That thread is a worker of its own (`./media-codec-thread.ts`,
// "the codecs' thread" below), which holds the codecs by number: VP8 at
// 640×480 is some 4 to 8 ms a frame to encode, and a canvas's frame 2 ms
// more to make I420 of, which on the page's thread came out of every frame
// the page lays out, paints and runs its scripts in. What the page's thread
// does for a frame now is copy it once and post the copy, a third of a
// millisecond. Where no worker can be made — no `worker_threads`, or a
// bundle that left the entry behind — the codecs run on the page's thread,
// as they did, behind the same asynchronous interfaces (`VideoEncoderLike`
// and its kin), so where they run changes no caller.
//
// H.264 is the platform's, never libav.js's: core's `videoCodecs(app)`,
// VideoToolbox on a Mac (`./platform-codecs.ts`, docs/prd-platform-codecs.md).
// The platform's licence covers what it codes, and it codes in hardware, on
// threads of its own, answering by callback, so its codecs run on the page's
// thread, where the codecs' thread would only cost a copy. Where the platform
// has no H.264, nothing makes one, and an H.264 track is muted, as a VP8 one
// is with no libav.js.
//
// AV1 is another build of libav.js, `av1-opus`, over libaom, and an optional
// peer of its own: 32 megabytes that only a page's WebCodecs codecs of AV1
// ask for. Each build is loaded the first time one of its codecs is opened,
// so either may be there without the other, and a page that codes no AV1
// loads none of it.

import { av1Colour } from './av1.js';
import { toI420 } from './media-devices.js';
import { opusJoin } from './opus-packets.js';
import type { MediaVideoFrame } from './media-devices.js';
import type { ColourNames } from './platform-webcodecs.js';
import { h264Profile, platform, platformRow } from './platform-codecs.js';
import type {
  PlatformDecoder,
  PlatformEncoder,
  PlatformVideoCodecs,
} from './platform-codecs.js';
import { nodeModule, threadEntry } from './scripts/platform.js';
import type { WorkerLike, WorkerThreadsModule } from './scripts/platform.js';

// --- libav.js's shape, the slice read here ----------------------------------

/** A frame as libav.js hands it over and takes it: one array of bytes laid
 *  out by `layout` for video, an array or one array a channel for audio. */
interface LibAVFrame {
  data: unknown;
  format: number;
  layout?: { offset: number; stride: number }[];
  pts?: number;
  width?: number;
  height?: number;
  key_frame?: number;
  pict_type?: number;
  nb_samples?: number;
  channels?: number;
  channel_layout?: number;
  sample_rate?: number;
}

interface LibAVPacket {
  data: Uint8Array;
  pts?: number;
  flags?: number;
  side_data?: { type: number; data: Uint8Array }[] | null;
}

interface LibAVInstance {
  readonly AV_PIX_FMT_YUV420P: number;
  readonly AV_SAMPLE_FMT_FLT: number;
  readonly AV_SAMPLE_FMT_FLTP: number;
  readonly AVMEDIA_TYPE_AUDIO?: number;
  avcodec_find_decoder_by_name?(name: string): Promise<number>;
  AVCodecContext_codec_id?(ctx: number): Promise<number>;
  AVCodecContext_extradata?(ctx: number): Promise<number>;
  AVCodecContext_extradata_size?(ctx: number): Promise<number>;
  copyout_u8?(at: number, length: number): Promise<Uint8Array>;
  readonly AV_LOG_QUIET?: number;
  av_log_set_level?(level: number): Promise<void>;
  ff_init_encoder(
    name: string,
    opts: {
      ctx: Record<string, number>;
      time_base: [number, number];
      options?: Record<string, string>;
    },
  ): Promise<[number, number, number, number, number]>;
  ff_init_decoder(
    name: string,
    config?: { codecpar?: Record<string, number | Uint8Array> },
  ): Promise<[number, number, number, number]>;
  ff_encode_multi(
    ctx: number,
    frame: number,
    pkt: number,
    frames: LibAVFrame[],
    fin?: boolean,
  ): Promise<LibAVPacket[]>;
  ff_decode_multi(
    ctx: number,
    pkt: number,
    frame: number,
    packets: LibAVPacket[],
    config?: { fin?: boolean; ignoreErrors?: boolean },
  ): Promise<LibAVFrame[]>;
  ff_free_encoder(ctx: number, frame: number, pkt: number): Promise<void>;
  ff_free_decoder(ctx: number, pkt: number, frame: number): Promise<void>;
}

interface LibAVWrapper {
  LibAV(opts: {
    noworker: boolean;
    nothreads: boolean;
  }): Promise<LibAVInstance>;
}

/** The builds of libav.js codecs come from: libvpx's and Opus's, and
 *  libaom's, which codes AV1. */
export type LibAVBuild = 'webm-vp9' | 'av1-opus';

/** Where each build is found: a variable, so no bundler follows it. The
 *  record is a test's to point a build at nothing with. */
export const LIBAV_MODULES: Record<LibAVBuild, string> = {
  'webm-vp9': '@libav.js/variant-webm-vp9',
  'av1-opus': '@libav.js/variant-av1-opus',
};

const loading = new Map<LibAVBuild, Promise<LibAVInstance | null>>();

/** A build's own module, some 28 kilobytes that load no WebAssembly until
 *  they are asked for an instance: null where it is not installed. */
async function wrapperOf(build: LibAVBuild): Promise<LibAVWrapper | null> {
  const specifier = LIBAV_MODULES[build];
  try {
    const m = (await import(/* @vite-ignore */ specifier)) as {
      default?: LibAVWrapper;
      LibAV?: LibAVWrapper['LibAV'];
    };
    const wrapper = (m?.default ?? m) as LibAVWrapper;
    return typeof wrapper?.LibAV === 'function' ? wrapper : null;
  } catch {
    return null;
  }
}

/** A build of libav.js, where it is installed, or null: one instance a
 *  thread. */
export function loadLibAV(
  build: LibAVBuild = 'webm-vp9',
): Promise<LibAVInstance | null> {
  let instance = loading.get(build);
  if (!instance) {
    instance = wrapperOf(build)
      .then(async (wrapper) => {
        if (!wrapper) return null;
        const libav = await wrapper.LibAV({ noworker: true, nothreads: true });
        // it logs each codec's version to stderr as it opens one
        await libav.av_log_set_level?.(libav.AV_LOG_QUIET ?? -8);
        return libav;
      })
      .catch(() => null);
    loading.set(build, instance);
  }
  return instance;
}

/** What libav.js does one call at a time: one WebAssembly memory. */
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(run: () => Promise<T>): Promise<T> {
  const next = chain.then(run, run);
  chain = next.catch(() => {});
  return next;
}

// --- what the pipeline asks for ---------------------------------------------

/** A video codec this encodes and decodes, as werift names it. */
export type VideoCodecName = 'VP8' | 'VP9' | 'H264';
/** An audio codec this encodes and decodes, as werift names it. */
export type AudioCodecName = 'OPUS' | 'PCMU' | 'PCMA';

/** One encoded frame. */
export interface EncodedFrame {
  data: Uint8Array;
  key: boolean;
  /** The frame's PSNR in decibels, plane by plane, as the encoder measured
   *  what it reconstructs against what it was handed: where it measured. */
  psnr?: { y: number; u: number; v: number };
  /** The quantizer it was coded with, in the codec's own scale. */
  qp?: number;
}

export interface VideoEncoderLike {
  /** What codes it, as a sender's stats name it (`encoderImplementation`),
   *  and whether that is hardware (`powerEfficientEncoder`). */
  readonly implementation?: string;
  readonly powerEfficient?: boolean;
  /** Encodes one frame, a key frame where `key` asks for one, at a time on
   *  a 90 kHz clock: what it came to, nothing where the codec held it. At
   *  most at `cap` bits a second, where one is given (`maxBitrate`). */
  encode(
    frame: MediaVideoFrame,
    key: boolean,
    time: number,
    cap?: number,
  ): Promise<EncodedFrame[]>;
  close(): void;
}

export interface VideoDecoderLike {
  /** What decodes, as a receiver's stats name it, and whether that is
   *  hardware. */
  readonly implementation?: string;
  readonly powerEfficient?: boolean;
  /** Decodes one frame's bytes: the pictures it came to, I420. A rejection
   *  is a frame that did not decode, which asks the sender for a key
   *  frame. */
  decode(data: Uint8Array): Promise<MediaVideoFrame[]>;
  close(): void;
}

export interface AudioEncoderLike {
  /** The rate it takes samples at, and how many make a packet. */
  readonly sampleRate: number;
  readonly frameSize: number;
  /** Encodes one packet's samples, mono, `frameSize` of them. */
  encode(samples: Float32Array): Promise<Uint8Array[]>;
  close(): void;
}

export interface AudioDecoderLike {
  readonly sampleRate: number;
  /** Decodes one packet: its samples, one array a channel. */
  decode(data: Uint8Array): Promise<Float32Array[] | null>;
  close(): void;
}

/** The codec of a werift `mimeType` this handles, or null. */
export function videoCodecOf(mimeType: string): VideoCodecName | null {
  const name = mimeType.split('/')[1]?.toUpperCase();
  return name === 'VP8' || name === 'VP9' || name === 'H264' ? name : null;
}
export function audioCodecOf(mimeType: string): AudioCodecName | null {
  const name = mimeType.split('/')[1]?.toUpperCase();
  return name === 'OPUS' || name === 'PCMU' || name === 'PCMA' ? name : null;
}

/** Whether a codec needs libav.js: G.711 and H.264 do not. */
export const needsLibAV = (codec: VideoCodecName | AudioCodecName): boolean =>
  codec !== 'PCMU' && codec !== 'PCMA' && codec !== 'H264';

// --- video ------------------------------------------------------------------

/** What libvpx is told for a call: realtime, no frames held back, and a key
 *  frame only where one is asked for (a decoder that lost one asks). */
const VPX_OPTIONS: Record<string, string> = {
  deadline: 'realtime',
  'cpu-used': '8',
  'lag-in-frames': '0',
  'error-resilient': '1',
  // each packet carries the squared error of each plane
  // (`AV_PKT_DATA_QUALITY_STATS`), which a sender's stats read their PSNR
  // from; libvpx works it out as it reconstructs the frame anyway
  flags: '+psnr',
};

/** FFmpeg's `AV_PKT_DATA_QUALITY_STATS`, and what its quality is a
 *  quantizer times (`FF_QP2LAMBDA`). */
const QUALITY_STATS = 8;
const QP2LAMBDA = 118;

/**
 * What a packet's quality stats say of the frame in it: a 32-bit quality,
 * which is the quantizer times `QP2LAMBDA`, the picture type, how many
 * errors follow, two bytes of nothing, then each plane's sum of squared
 * errors as a 64-bit integer, from which its PSNR is worked out.
 */
export function qualityOf(
  packet: Pick<LibAVPacket, 'side_data'>,
  width: number,
  height: number,
): Pick<EncodedFrame, 'psnr' | 'qp'> {
  const stats = packet.side_data?.find((d) => d.type === QUALITY_STATS);
  if (!stats || stats.data.byteLength < 8) return {};
  const d = stats.data;
  const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const qp = Math.round(view.getUint32(0, true) / QP2LAMBDA);
  const count = view.getUint8(5);
  if (count < 3 || d.byteLength < 8 + 24) return { qp };
  const chroma = Math.ceil(width / 2) * Math.ceil(height / 2);
  const planes = [width * height, chroma, chroma];
  const db = (i: number): number => {
    const sse = Number(view.getBigUint64(8 + 8 * i, true));
    // a plane the encoder made exactly is as good as 8-bit samples measure
    if (sse <= 0) return 10 * Math.log10(255 * 255 * planes[i]);
    return 10 * Math.log10((255 * 255 * planes[i]) / sse);
  };
  return { qp, psnr: { y: db(0), u: db(1), v: db(2) } };
}

/** A bit rate for a size: about Chrome's start for a call, which it then
 *  adapts; nothing here adapts. */
export const bitRateFor = (width: number, height: number): number =>
  Math.max(150_000, Math.min(2_500_000, Math.round(width * height * 3)));

/** The rate a frame of a size is coded at, no more than `cap` where there
 *  is one, and never so little that an encoder is handed none. */
export const cappedRate = (
  width: number,
  height: number,
  cap?: number,
): number =>
  Math.max(10_000, Math.min(bitRateFor(width, height), cap ?? Infinity));

/** An I420 frame as one array libav.js takes, with the layout it reads. */
function packed(frame: MediaVideoFrame): LibAVFrame & { data: Uint8Array } {
  const f = toI420(frame);
  const [y, cb, cr] = f.planes;
  const [sy, sc, sr] = f.strides;
  const ch = (f.height + 1) >> 1;
  const sizes = [sy * f.height, sc * ch, sr * ch];
  const data = new Uint8Array(sizes[0] + sizes[1] + sizes[2]);
  data.set(y.subarray(0, sizes[0]), 0);
  data.set(cb.subarray(0, sizes[1]), sizes[0]);
  data.set(cr.subarray(0, sizes[2]), sizes[0] + sizes[1]);
  return {
    data,
    format: 0,
    width: f.width,
    height: f.height,
    layout: [
      { offset: 0, stride: sy },
      { offset: sizes[0], stride: sc },
      { offset: sizes[0] + sizes[1], stride: sr },
    ],
  };
}

class LibAVVideoEncoder implements VideoEncoderLike {
  readonly implementation = 'libvpx';
  readonly powerEfficient = false;
  private _open: Promise<[number, number, number] | null> | null = null;
  private _size = '';
  private _closed = false;

  constructor(
    private readonly _libav: LibAVInstance,
    private readonly _codec: VideoCodecName,
  ) {}

  private _ready(width: number, height: number, cap?: number) {
    const rate = cappedRate(width, height, cap);
    const size = `${width}x${height}@${rate}`;
    if (this._open && this._size === size) return this._open;
    this._release();
    this._size = size;
    const libav = this._libav;
    this._open = serial(async () => {
      const [, c, frame, pkt] = await libav.ff_init_encoder(
        this._codec === 'VP8' ? 'libvpx' : 'libvpx-vp9',
        {
          ctx: {
            width,
            height,
            pix_fmt: libav.AV_PIX_FMT_YUV420P,
            bit_rate: rate,
            gop_size: 1 << 30,
            keyint_min: 1 << 30,
          },
          time_base: [1, 90000],
          options: VPX_OPTIONS,
        },
      );
      return [c, frame, pkt] as [number, number, number];
    }).catch(() => null);
    return this._open;
  }

  async encode(
    frame: MediaVideoFrame,
    key: boolean,
    time: number,
    cap?: number,
  ): Promise<EncodedFrame[]> {
    if (this._closed) return [];
    const input = packed(frame);
    const open = await this._ready(input.width!, input.height!, cap);
    if (!open || this._closed) return [];
    const [c, f, p] = open;
    input.pts = time;
    if (key) {
      input.key_frame = 1;
      input.pict_type = 1;
    }
    const packets = await serial(() =>
      this._libav.ff_encode_multi(c, f, p, [input]),
    );
    return packets.map((packet) => {
      return {
        data: packet.data,
        key: ((packet.flags ?? 0) & 1) === 1,
        ...qualityOf(packet, input.width!, input.height!),
      };
    });
  }

  private _release(): void {
    const open = this._open;
    this._open = null;
    void open?.then((o) => {
      if (o) void serial(() => this._libav.ff_free_encoder(o[0], o[1], o[2]));
    });
  }

  close(): void {
    this._closed = true;
    this._release();
  }
}

class LibAVVideoDecoder implements VideoDecoderLike {
  readonly implementation = 'libvpx';
  readonly powerEfficient = false;
  private readonly _open: Promise<[number, number, number] | null>;
  private _closed = false;

  constructor(
    private readonly _libav: LibAVInstance,
    codec: VideoCodecName,
  ) {
    this._open = serial(async () => {
      const [, c, pkt, frame] = await _libav.ff_init_decoder(
        codec === 'VP8' ? 'libvpx' : 'libvpx-vp9',
      );
      return [c, pkt, frame] as [number, number, number];
    }).catch(() => null);
  }

  async decode(data: Uint8Array): Promise<MediaVideoFrame[]> {
    const open = await this._open;
    if (!open || this._closed) return [];
    const [c, p, f] = open;
    let frames: LibAVFrame[];
    try {
      frames = await serial(() =>
        this._libav.ff_decode_multi(c, p, f, [{ data }], {
          ignoreErrors: true,
        }),
      );
    } catch {
      return [];
    }
    const out: MediaVideoFrame[] = [];
    for (const frame of frames) {
      const bytes = frame.data as Uint8Array;
      const layout = frame.layout;
      const width = frame.width ?? 0;
      const height = frame.height ?? 0;
      if (!(bytes instanceof Uint8Array) || !layout || layout.length < 3) {
        continue;
      }
      if (frame.format !== this._libav.AV_PIX_FMT_YUV420P) continue;
      const ch = (height + 1) >> 1;
      const plane = (i: number, rows: number) =>
        bytes.subarray(
          layout[i].offset,
          layout[i].offset + layout[i].stride * rows,
        );
      out.push({
        format: 'I420',
        width,
        height,
        planes: [plane(0, height), plane(1, ch), plane(2, ch)],
        strides: [layout[0].stride, layout[1].stride, layout[2].stride],
        timestamp: 0,
      });
    }
    return out;
  }

  close(): void {
    if (this._closed) return;
    this._closed = true;
    void this._open.then((o) => {
      if (o) void serial(() => this._libav.ff_free_decoder(o[0], o[1], o[2]));
    });
  }
}

// --- the platform's -------------------------------------------------------

/**
 * H.264 encoded by the platform's codec. Core's encoder is of one size, so
 * a frame of another makes a new one, which begins with a key frame, as a
 * libvpx encoder made again does. What the negotiated format says — its
 * profile — is the encoder's for its life; another
 * format is another encoder (`videoEncoder`).
 */
class PlatformVideoEncoder implements VideoEncoderLike {
  readonly implementation: string;
  readonly powerEfficient: boolean;
  private _encoder: PlatformEncoder | null = null;
  private _size = '';
  private _closed = false;

  constructor(
    private readonly _codecs: PlatformVideoCodecs,
    private readonly _config: Record<string, unknown>,
    hardware: boolean,
  ) {
    this.implementation = _codecs.name;
    this.powerEfficient = hardware;
  }

  async encode(
    frame: MediaVideoFrame,
    key: boolean,
    time: number,
    cap?: number,
  ): Promise<EncodedFrame[]> {
    if (this._closed) return [];
    const f = toI420(frame);
    const rate = cappedRate(f.width, f.height, cap);
    const size = `${f.width}x${f.height}@${rate}`;
    if (!this._encoder || this._size !== size) {
      this._encoder?.close();
      this._encoder = null;
      try {
        this._encoder = this._codecs.encoder({
          ...this._config,
          width: f.width,
          height: f.height,
          frameRate: 30,
          bitRate: rate,
          realTime: true,
        });
      } catch {
        return [];
      }
      this._size = size;
      key = true;
    }
    const out = await this._encoder
      .encode(
        {
          format: 'I420',
          width: f.width,
          height: f.height,
          planes: f.planes,
          strides: f.strides,
        },
        time,
        { key },
      )
      .catch(() => null);
    return out && !this._closed ? [{ data: out.data, key: out.key }] : [];
  }

  close(): void {
    if (this._closed) return;
    this._closed = true;
    this._encoder?.close();
    this._encoder = null;
  }
}

/** H.264 decoded by the platform's codec: a picture a frame, I420, and a
 *  rejection for one that did not decode. */
class PlatformVideoDecoder implements VideoDecoderLike {
  readonly implementation: string;
  readonly powerEfficient: boolean;
  private _count = 0;
  private _closed = false;

  constructor(
    codecs: PlatformVideoCodecs,
    private readonly _decoder: PlatformDecoder,
    hardware: boolean,
  ) {
    this.implementation = codecs.name;
    this.powerEfficient = hardware;
  }

  async decode(data: Uint8Array): Promise<MediaVideoFrame[]> {
    if (this._closed) return [];
    const pic = await this._decoder.decode(data, this._count++);
    if (!pic || this._closed || pic.format !== 'I420') return [];
    return [
      {
        format: 'I420',
        width: pic.width,
        height: pic.height,
        planes: pic.planes,
        strides: pic.strides,
        timestamp: 0,
      },
    ];
  }

  close(): void {
    if (this._closed) return;
    this._closed = true;
    this._decoder.close();
  }
}

/** The platform's H.264 encoder for a negotiated format — its fmtp line —
 *  or null where the platform does not encode that profile. */
function platformH264Encoder(fmtp?: string): VideoEncoderLike | null {
  const codecs = platform();
  const row = platformRow('h264', 'encode');
  if (!codecs || !row) return null;
  // a format that names no profile is RFC 6184's default, 42000a, which
  // Constrained Baseline encodes; one that names a profile core has no name
  // for is none it makes
  const named = /profile-level-id=([^;]*)/i.exec(fmtp ?? '')?.[1]?.trim();
  const profile =
    named === undefined ? 'constrained-baseline' : h264Profile(named);
  if (!profile || !row.profiles.includes(profile)) return null;
  return new PlatformVideoEncoder(
    codecs,
    { codec: 'h264', profile },
    row.hardware,
  );
}

function platformH264Decoder(): VideoDecoderLike | null {
  const codecs = platform();
  const row = platformRow('h264', 'decode');
  if (!codecs || !row) return null;
  try {
    return new PlatformVideoDecoder(
      codecs,
      codecs.decoder({ codec: 'h264' }),
      row.hardware,
    );
  } catch {
    return null;
  }
}

// --- audio ------------------------------------------------------------------

/** Opus's rate, and a packet's samples at it: 20 ms. */
const OPUS_RATE = 48000;
const OPUS_FRAME = 960;

/** Opus as a call sends it: 48 kHz, 20 ms a packet, one channel. */
class OpusEncoder implements AudioEncoderLike {
  readonly sampleRate = OPUS_RATE;
  readonly frameSize = OPUS_FRAME;
  private readonly _open: Promise<[number, number, number] | null>;
  private _closed = false;
  private _pts = 0;

  constructor(private readonly _libav: LibAVInstance) {
    this._open = serial(async () => {
      const [, c, frame, pkt] = await _libav.ff_init_encoder('libopus', {
        ctx: {
          sample_rate: 48000,
          channel_layout: 4,
          channels: 1,
          sample_fmt: _libav.AV_SAMPLE_FMT_FLT,
          bit_rate: 32000,
        },
        time_base: [1, 48000],
        options: { application: 'voip' },
      });
      return [c, frame, pkt] as [number, number, number];
    }).catch(() => null);
  }

  async encode(samples: Float32Array): Promise<Uint8Array[]> {
    const open = await this._open;
    if (!open || this._closed) return [];
    const [c, f, p] = open;
    const pts = this._pts;
    this._pts += samples.length;
    const packets = await serial(() =>
      this._libav.ff_encode_multi(c, f, p, [
        {
          data: samples,
          format: this._libav.AV_SAMPLE_FMT_FLT,
          channel_layout: 4,
          channels: 1,
          sample_rate: 48000,
          nb_samples: samples.length,
          pts,
        },
      ]),
    );
    return packets.map((packet) => packet.data);
  }

  close(): void {
    if (this._closed) return;
    this._closed = true;
    void this._open.then((o) => {
      if (o) void serial(() => this._libav.ff_free_encoder(o[0], o[1], o[2]));
    });
  }
}

class OpusDecoder implements AudioDecoderLike {
  readonly sampleRate = OPUS_RATE;
  private readonly _open: Promise<[number, number, number] | null>;
  private _closed = false;

  constructor(private readonly _libav: LibAVInstance) {
    this._open = serial(async () => {
      const [, c, pkt, frame] = await _libav.ff_init_decoder('libopus');
      return [c, pkt, frame] as [number, number, number];
    }).catch(() => null);
  }

  async decode(data: Uint8Array): Promise<Float32Array[] | null> {
    const open = await this._open;
    if (!open || this._closed) return null;
    const [c, p, f] = open;
    let frames: LibAVFrame[];
    try {
      frames = await serial(() =>
        this._libav.ff_decode_multi(c, p, f, [{ data }], {
          ignoreErrors: true,
        }),
      );
    } catch {
      return null;
    }
    const channels: Float32Array[][] = [];
    for (const frame of frames) {
      const n = frame.nb_samples ?? 0;
      const count = frame.channels ?? 1;
      if (Array.isArray(frame.data)) {
        (frame.data as Float32Array[]).forEach((plane, i) => {
          (channels[i] ??= []).push(plane.subarray(0, n));
        });
      } else if (frame.data instanceof Float32Array) {
        // interleaved
        const all = frame.data;
        for (let ch = 0; ch < count; ch++) {
          const plane = new Float32Array(n);
          for (let i = 0; i < n; i++) plane[i] = all[i * count + ch];
          (channels[ch] ??= []).push(plane);
        }
      }
    }
    if (!channels.length) return null;
    return channels.map((parts) => {
      if (parts.length === 1) return parts[0];
      const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) {
        out.set(p, at);
        at += p.length;
      }
      return out;
    });
  }

  close(): void {
    if (this._closed) return;
    this._closed = true;
    void this._open.then((o) => {
      if (o) void serial(() => this._libav.ff_free_decoder(o[0], o[1], o[2]));
    });
  }
}

/** G.711 (ITU-T G.711), µ-law and A-law: 8 kHz, a byte a sample, 20 ms a
 *  packet. A table each way, and nothing loaded for it. */
function linearToMu(sample: number): number {
  const BIAS = 0x84;
  let s = Math.max(-32635, Math.min(32635, Math.round(sample * 32767)));
  const sign = s < 0 ? 0x80 : 0;
  if (s < 0) s = -s;
  s += BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (s & mask) === 0 && exponent > 0; mask >>= 1) {
    exponent--;
  }
  const mantissa = (s >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}
function muToLinear(byte: number): number {
  const u = ~byte & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  const s = (((mantissa << 3) + 0x84) << exponent) - 0x84;
  return (sign ? -s : s) / 32768;
}
function linearToA(sample: number): number {
  let s = Math.max(-32767, Math.min(32767, Math.round(sample * 32767)));
  const sign = s >= 0 ? 0x80 : 0;
  if (s < 0) s = -s;
  let out: number;
  if (s < 256) out = s >> 4;
  else {
    let exponent = 7;
    for (let mask = 0x4000; (s & mask) === 0 && exponent > 1; mask >>= 1) {
      exponent--;
    }
    out = (exponent << 4) | ((s >> (exponent + 3)) & 0x0f);
  }
  return (out | sign) ^ 0x55;
}
function aToLinear(byte: number): number {
  const a = byte ^ 0x55;
  const sign = a & 0x80;
  const exponent = (a >> 4) & 0x07;
  const mantissa = a & 0x0f;
  let s =
    exponent === 0
      ? (mantissa << 4) + 8
      : ((mantissa << 4) + 0x108) << (exponent - 1);
  if (!sign) s = -s;
  return s / 32768;
}

class G711Encoder implements AudioEncoderLike {
  readonly sampleRate = 8000;
  readonly frameSize = 160;
  constructor(private readonly _mu: boolean) {}
  encode(samples: Float32Array): Promise<Uint8Array[]> {
    const out = new Uint8Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      out[i] = this._mu ? linearToMu(samples[i]) : linearToA(samples[i]);
    }
    return Promise.resolve([out]);
  }
  close(): void {}
}

class G711Decoder implements AudioDecoderLike {
  readonly sampleRate = 8000;
  constructor(private readonly _mu: boolean) {}
  decode(data: Uint8Array): Promise<Float32Array[] | null> {
    const out = new Float32Array(data.length);
    for (let i = 0; i < data.length; i++) {
      out[i] = this._mu ? muToLinear(data[i]) : aToLinear(data[i]);
    }
    return Promise.resolve([out]);
  }
  close(): void {}
}

// --- WebCodecs' audio decoders ---------------------------------------------

/**
 * What a page's `AudioDecoder` is configured with, as the host hands it on
 * (`scripts/codecs.ts`): the codecs libav.js decodes for one, Opus and FLAC,
 * with the description its registration reads — Opus's `OpusHead`, FLAC's
 * `fLaC` and STREAMINFO — as libavcodec's extradata.
 */
export interface WebAudioConfig {
  codec: 'opus' | 'flac';
  sampleRate: number;
  numberOfChannels: number;
  description: Uint8Array | null;
}

/** What one of WebCodecs' audio decoders decodes to: float planes. */
export interface WebAudioOutput {
  planes: Float32Array[];
  sampleRate: number;
}

export interface WebAudioDecoderLike {
  /** Opens the codec: an error's message where it could not be. */
  open(): Promise<string | null>;
  decode(data: Uint8Array): Promise<WebAudioOutput[]>;
  /** What the codec holds, decoded, and the codec ready for more. */
  flush(): Promise<WebAudioOutput[]>;
  close(): void;
}

/** libavcodec's sample formats, by their numbers in `AVSampleFormat`. */
const SAMPLE_FMT = {
  U8: 0,
  S16: 1,
  S32: 2,
  FLT: 3,
  DBL: 4,
  U8P: 5,
  S16P: 6,
  S32P: 7,
  FLTP: 8,
  DBLP: 9,
};

/** A decoded frame's samples as float planes, whatever format the codec
 *  decoded them in. */
export function floatPlanes(frame: {
  data: unknown;
  format: number;
  nb_samples?: number;
  channels?: number;
}): Float32Array[] {
  const n = frame.nb_samples ?? 0;
  const scale = (f: number): number =>
    f === SAMPLE_FMT.S16 || f === SAMPLE_FMT.S16P
      ? 1 / 32768
      : f === SAMPLE_FMT.S32 || f === SAMPLE_FMT.S32P
        ? 1 / 2147483648
        : 1;
  const read = (array: ArrayLike<number>, i: number): number =>
    frame.format === SAMPLE_FMT.U8 || frame.format === SAMPLE_FMT.U8P
      ? (array[i] - 128) / 128
      : array[i] * scale(frame.format);
  if (Array.isArray(frame.data)) {
    return (frame.data as ArrayLike<number>[]).map((plane) => {
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = read(plane, i);
      return out;
    });
  }
  const all = frame.data as ArrayLike<number>;
  const count =
    frame.channels || Math.max(1, Math.round(all.length / (n || 1)));
  const planes: Float32Array[] = [];
  for (let c = 0; c < count; c++) {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = read(all, i * count + c);
    planes.push(out);
  }
  return planes;
}

/** One of WebCodecs' audio decoders over libav.js. */
class LibAVWebAudioDecoder implements WebAudioDecoderLike {
  private _open: Promise<[number, number, number] | string> | null = null;
  private _closed = false;

  constructor(
    private readonly _libav: LibAVInstance,
    private readonly _config: WebAudioConfig,
  ) {}

  open(): Promise<string | null> {
    const libav = this._libav;
    const config = this._config;
    const name = config.codec === 'opus' ? 'libopus' : 'flac';
    this._open ??= serial(async () => {
      // the codec's id, which its parameters have to say: libavcodec takes
      // every field of them, and an id of nothing is no codec
      const [, probe, probePkt, probeFrame] = await libav.ff_init_decoder(name);
      const id = (await libav.AVCodecContext_codec_id?.(probe)) ?? 0;
      await libav.ff_free_decoder(probe, probePkt, probeFrame);
      const codecpar: Record<string, number | Uint8Array> = {
        codec_type: libav.AVMEDIA_TYPE_AUDIO ?? 1,
        codec_id: id,
        sample_rate: config.sampleRate,
        channels: config.numberOfChannels,
      };
      if (config.description) codecpar.extradata = config.description;
      const [, c, pkt, frame] = await libav.ff_init_decoder(name, { codecpar });
      return [c, pkt, frame] as [number, number, number];
    }).catch((error: Error) => String(error?.message ?? error));
    return this._open.then((o) => (typeof o === 'string' ? o : null));
  }

  private async _decode(
    packets: { data: Uint8Array }[],
    fin: boolean,
  ): Promise<WebAudioOutput[]> {
    const open = await this.open().then(() => this._open);
    if (!open || typeof open === 'string' || this._closed) return [];
    const [c, p, f] = open;
    const frames = await serial(() =>
      this._libav.ff_decode_multi(c, p, f, packets, { fin }),
    );
    return frames
      .filter((frame) => (frame.nb_samples ?? 0) > 0)
      .map((frame) => ({
        planes: floatPlanes(frame),
        sampleRate: frame.sample_rate ?? this._config.sampleRate,
      }));
  }

  decode(data: Uint8Array): Promise<WebAudioOutput[]> {
    return this._decode([{ data }], false);
  }

  async flush(): Promise<WebAudioOutput[]> {
    const out = await this._decode([], true);
    // a decoder that was told its input ended takes no more, so the next
    // input after a flush has a codec of its own
    const open = this._open;
    this._open = null;
    void open?.then((o) => {
      if (typeof o !== 'string') {
        void serial(() => this._libav.ff_free_decoder(o[0], o[1], o[2]));
      }
    });
    return out;
  }

  close(): void {
    if (this._closed) return;
    this._closed = true;
    const open = this._open;
    this._open = null;
    void open?.then((o) => {
      if (typeof o !== 'string') {
        void serial(() => this._libav.ff_free_decoder(o[0], o[1], o[2]));
      }
    });
  }
}

// --- WebCodecs' video decoders ---------------------------------------------

/** The video codecs libav.js codes for a page's WebCodecs: libvpx's, and
 *  libaom's AV1. */
export type WebVideoCodec = 'vp8' | 'vp9' | 'av1';

/** The libavcodec codec of each, which both decodes and encodes it. */
const LIBRARIES: Record<WebVideoCodec, string> = {
  vp8: 'libvpx',
  vp9: 'libvpx-vp9',
  av1: 'libaom-av1',
};

/** What a page's `VideoDecoder` is configured with, as the host hands it
 *  on. */
export interface WebVideoConfig {
  codec: WebVideoCodec;
}

/** Either of WebCodecs' configurations a codec on the thread is opened
 *  with. */
export type WebCodecConfig =
  | WebAudioConfig
  | WebVideoConfig
  | WebVideoEncoderConfig
  | WebAudioEncoderConfig;

/** A picture one of WebCodecs' video decoders decoded: its planes in one
 *  buffer, laid out as WebCodecs' `PlaneLayout` has it. */
export interface WebVideoOutput {
  format: 'I420' | 'I422' | 'I444';
  width: number;
  height: number;
  data: Uint8Array;
  layout: { offset: number; stride: number }[];
  /** What the stream says its colours are in, where it says. */
  colour?: ColourNames | null;
}

export interface WebVideoDecoderLike {
  open(): Promise<string | null>;
  /** The pictures a chunk came to: a rejection is one that did not
   *  decode, which closes the page's decoder with an `EncodingError`. */
  decode(data: Uint8Array): Promise<WebVideoOutput[]>;
  flush(): Promise<WebVideoOutput[]>;
  close(): void;
}

/** libavcodec's planar YUV formats a page's frames have, by their numbers. */
const PICTURE_FORMATS: Record<number, WebVideoOutput['format']> = {
  0: 'I420',
  4: 'I422',
  5: 'I444',
  12: 'I420',
  13: 'I422',
  14: 'I444',
};

/** One of WebCodecs' video decoders over libav.js's libvpx or libaom. */
class LibAVWebVideoDecoder implements WebVideoDecoderLike {
  private _open: Promise<[number, number, number] | string> | null = null;
  private _closed = false;
  /** What an AV1 stream last said its colours are in. */
  private _colour: ColourNames | null = null;

  constructor(
    private readonly _libav: LibAVInstance,
    private readonly _config: WebVideoConfig,
  ) {}

  open(): Promise<string | null> {
    const libav = this._libav;
    const name = LIBRARIES[this._config.codec];
    this._open ??= serial(async () => {
      const [, c, pkt, frame] = await libav.ff_init_decoder(name);
      return [c, pkt, frame] as [number, number, number];
    }).catch((error: Error) => String(error?.message ?? error));
    return this._open.then((o) => (typeof o === 'string' ? o : null));
  }

  private async _decode(
    packets: { data: Uint8Array }[],
    fin: boolean,
  ): Promise<WebVideoOutput[]> {
    await this.open();
    const open = this._open;
    if (!open || this._closed) return [];
    const ready = await open;
    if (typeof ready === 'string') throw new Error(ready);
    const [c, p, f] = ready;
    const frames = await serial(() =>
      this._libav.ff_decode_multi(c, p, f, packets, { fin }),
    );
    return frames.map((frame) => {
      const format = PICTURE_FORMATS[frame.format];
      if (!format || !frame.layout || !(frame.data instanceof Uint8Array)) {
        throw new Error(`A picture of pixel format ${frame.format}.`);
      }
      return {
        format,
        width: frame.width ?? 0,
        height: frame.height ?? 0,
        data: frame.data,
        layout: frame.layout.slice(0, 3),
        colour: this._colour,
      };
    });
  }

  decode(data: Uint8Array): Promise<WebVideoOutput[]> {
    // a packet of nothing is libavcodec's end of input, and a chunk of
    // nothing is no picture
    if (!data.byteLength) return Promise.reject(new Error('An empty chunk.'));
    // libav.js drops it, and a VP9 header's is read where its chunk is
    // (`vp9Space`)
    if (this._config.codec === 'av1') {
      this._colour = av1Colour(data) ?? this._colour;
    }
    return this._decode([{ data }], false);
  }

  async flush(): Promise<WebVideoOutput[]> {
    const out = await this._decode([], true);
    const open = this._open;
    this._open = null;
    void open?.then((o) => {
      if (typeof o !== 'string') {
        void serial(() => this._libav.ff_free_decoder(o[0], o[1], o[2]));
      }
    });
    return out;
  }

  close(): void {
    if (this._closed) return;
    this._closed = true;
    const open = this._open;
    this._open = null;
    void open?.then((o) => {
      if (typeof o !== 'string') {
        void serial(() => this._libav.ff_free_decoder(o[0], o[1], o[2]));
      }
    });
  }
}

// --- WebCodecs' video encoders ---------------------------------------------

/** What a page's `VideoEncoder` is configured with, as the host hands it
 *  on: the codec, the picture's size, and how it spends its bits. */
export interface WebVideoEncoderConfig {
  codec: WebVideoCodec;
  width: number;
  height: number;
  /** Bits a second. */
  bitrate: number;
  /** Frames a second, which the rate control counts in. */
  framerate: number;
  /** Temporal layers, from `L1T1` to `L1T3`: one for AV1, whose layers
   *  libavcodec's libaom has no option for. */
  layers: number;
  /** Whether each picture says its own quantizer (`encode`), in place of a
   *  rate. */
  quantizer?: boolean;
}

/** The quantizer of a picture that says none, in the middle of VP9's and
 *  AV1's 0 to 63, as libvpx's own quality is where nothing sets it. */
const MIDDLE_QUANTIZER = 32;

/** A chunk one of WebCodecs' video encoders made: its bytes, whether it is
 *  a key frame, the temporal layer it is of, and the number of the picture
 *  it was made of, as the encoder was handed it. */
export interface WebVideoChunk {
  data: Uint8Array;
  key: boolean;
  layer: number;
  index: number;
}

export interface WebVideoEncoderLike {
  open(): Promise<string | null>;
  /** Codes a picture of I420 at the configured size, its planes packed one
   *  after another: the chunks it came to. `quantizer` is VP9's or AV1's,
   *  0 to 63, read where the configuration says so. */
  encode(
    picture: Uint8Array,
    key: boolean,
    index: number,
    quantizer?: number,
  ): Promise<WebVideoChunk[]>;
  flush(): Promise<WebVideoChunk[]>;
  close(): void;
}

/** libvpx's temporal layering modes, by the number of layers: which layer
 *  each picture of a period is of (FFmpeg's `ts_layering_mode`). */
const TEMPORAL_PATTERNS: Record<number, number[]> = {
  1: [0],
  2: [0, 1],
  3: [0, 2, 1, 2],
};

/** What libaom is told: its realtime mode at its fastest there, and no
 *  frames held back. */
const AOM_OPTIONS: Record<string, string> = {
  usage: 'realtime',
  'cpu-used': '8',
  'lag-in-frames': '0',
};

/** One of WebCodecs' video encoders over libav.js's libvpx or libaom. It
 *  codes in real time with no lag, so a picture comes out as it goes in, and a flush
 *  ends the library's input: the next picture opens an encoder of its own. So does
 *  one of another quantizer than the last, as a key frame, since libavcodec
 *  reads the quantizer only as it opens it. */
class LibAVWebVideoEncoder implements WebVideoEncoderLike {
  private _open: Promise<[number, number, number] | string> | null = null;
  private _closed = false;
  /** Pictures handed to the encoder open now, which says each one's
   *  temporal layer. */
  private _count = 0;
  /** The quantizer of the encoder open now, where pictures say theirs. */
  private _quantizer = MIDDLE_QUANTIZER;

  constructor(
    private readonly _libav: LibAVInstance,
    private readonly _config: WebVideoEncoderConfig,
  ) {}

  open(): Promise<string | null> {
    const libav = this._libav;
    const c = this._config;
    const layers = TEMPORAL_PATTERNS[c.layers] ? c.layers : 1;
    const options: Record<string, string> = {
      ...(c.codec === 'av1' ? AOM_OPTIONS : VPX_OPTIONS),
    };
    if (c.codec !== 'vp8') {
      // what a VP9 or an AV1 header says its pictures are in, which a
      // decoder told no colour space reads: BT.601 at limited range, as RGB
      // is converted (`encoder-picture.ts`)
      options.colorspace = 'smpte170m';
      options.color_range = 'tv';
    }
    if (c.codec === 'av1') {
      // its header says the other two as well
      options.color_primaries = options.color_trc = 'smpte170m';
    }
    if (c.quantizer) {
      options.qmin = options.qmax = options.crf = String(this._quantizer);
    }
    if (layers > 1) {
      // each layer's share of the rate, counted up from the base layer
      const shares = layers === 2 ? [0.6, 1] : [0.4, 0.6, 1];
      const rates = shares.map((x) =>
        Math.max(1, Math.round((c.bitrate * x) / 1000)),
      );
      options['ts-parameters'] =
        `ts_layering_mode=${layers}:ts_target_bitrate=${rates.join(',')}`;
    }
    this._open ??= serial(async () => {
      this._count = 0;
      const [, ctx, frame, pkt] = await libav.ff_init_encoder(
        LIBRARIES[c.codec],
        {
          ctx: {
            width: c.width,
            height: c.height,
            pix_fmt: libav.AV_PIX_FMT_YUV420P,
            // with a quantizer, no rate at all is libvpx's constant quality
            bit_rate: c.quantizer ? 0 : c.bitrate,
            gop_size: 1 << 30,
            keyint_min: 1 << 30,
          },
          // a picture is a unit of time: libvpx's rate control takes the
          // time base for the frame rate before it has seen two pictures,
          // and a page's own timestamps may repeat
          time_base: [1000, Math.max(1, Math.round(c.framerate * 1000))],
          options,
        },
      );
      return [ctx, frame, pkt] as [number, number, number];
    }).catch((error: Error) => String(error?.message ?? error));
    return this._open.then((o) => (typeof o === 'string' ? o : null));
  }

  private async _encode(
    frames: LibAVFrame[],
    fin: boolean,
  ): Promise<WebVideoChunk[]> {
    const failed = await this.open();
    if (failed !== null) throw new Error(failed);
    const ready = await this._open!;
    if (typeof ready === 'string' || this._closed) return [];
    const [c, f, p] = ready;
    const pattern =
      TEMPORAL_PATTERNS[this._config.layers] ?? TEMPORAL_PATTERNS[1];
    const packets = await serial(() =>
      this._libav.ff_encode_multi(c, f, p, frames, fin),
    );
    return packets.map((packet) => {
      const index = packet.pts ?? 0;
      return {
        data: packet.data,
        key: ((packet.flags ?? 0) & 1) === 1,
        layer: pattern[this._count++ % pattern.length],
        index,
      };
    });
  }

  encode(
    picture: Uint8Array,
    key: boolean,
    index: number,
    quantizer?: number,
  ): Promise<WebVideoChunk[]> {
    if (this._config.quantizer && quantizer !== undefined) {
      if (quantizer !== this._quantizer) this._release();
      this._quantizer = quantizer;
    }
    const { width, height } = this._config;
    const chroma = (width + 1) >> 1;
    const luma = width * height;
    const plane = chroma * ((height + 1) >> 1);
    const frame: LibAVFrame = {
      data: picture,
      format: 0,
      width,
      height,
      pts: index,
      layout: [
        { offset: 0, stride: width },
        { offset: luma, stride: chroma },
        { offset: luma + plane, stride: chroma },
      ],
    };
    if (key) {
      frame.key_frame = 1;
      frame.pict_type = 1;
    }
    return this._encode([frame], false);
  }

  async flush(): Promise<WebVideoChunk[]> {
    if (!this._open) return [];
    const out = await this._encode([], true);
    this._release();
    return out;
  }

  private _release(): void {
    const open = this._open;
    this._open = null;
    void open?.then((o) => {
      if (typeof o !== 'string') {
        void serial(() => this._libav.ff_free_encoder(o[0], o[1], o[2]));
      }
    });
  }

  close(): void {
    if (this._closed) return;
    this._closed = true;
    this._release();
  }
}

// --- WebCodecs' audio encoders ---------------------------------------------

/** What a page's `AudioEncoder` is configured with, as the host hands it
 *  on: libopus's options, the rate it codes at — one of Opus's — and the
 *  rate the page's samples are at, which they are resampled from. */
export interface WebAudioEncoderConfig {
  codec: 'opus';
  /** The rate libopus codes at, and the rate a page hands samples at. */
  sampleRate: number;
  inputRate: number;
  channels: number;
  bitrate: number;
  /** A packet's length, as libopus takes it: 2.5 to 120. */
  frameMs: number;
  /** How many of them a chunk is, where a page asked for a length libopus
   *  does not code (`opus-packets.ts`). */
  group: number;
  application: 'voip' | 'audio' | 'lowdelay';
  constant: boolean;
  complexity: number;
  packetLoss: number;
  fec: boolean;
  dtx: boolean;
}

/** A packet one of WebCodecs' audio encoders made: the number of libopus's
 *  first packet in it since the encoder was opened, which says where it
 *  starts, and how many of them it is, which says how long it lasts. */
export interface WebAudioChunk {
  data: Uint8Array;
  index: number;
  count: number;
}

export interface WebAudioEncoderLike {
  /** Opens it: its description (an `OpusHead`), or why it would not open. */
  open(): Promise<Uint8Array | string>;
  /** Codes samples interleaved, `frames` of them a channel, as they come:
   *  the packets they completed. */
  encode(samples: Float32Array, frames: number): Promise<WebAudioChunk[]>;
  /** Codes what it holds, padded to a packet, and ends libopus's input. */
  flush(): Promise<WebAudioChunk[]>;
  close(): void;
}

/** One of WebCodecs' audio encoders over libav.js's libopus. What a page
 *  hands it is resampled to the rate libopus codes at where the two differ,
 *  linearly, and cut into packets of the configured length; a packet DTX
 *  leaves empty is no packet, as a browser sends none. */
class LibAVWebAudioEncoder implements WebAudioEncoderLike {
  private _open: Promise<[number, number, number, number] | string> | null =
    null;
  private _closed = false;
  private _head: Uint8Array | null = null;
  /** Samples held for the next packet, interleaved, at the coding rate. */
  private _held = new Float32Array(0);
  private _fed = 0;
  private _packets = 0;
  /** libopus's packets for the chunk being made, where a chunk is more
   *  than one. */
  private _group: { data: Uint8Array; index: number }[] = [];
  /** Where resampling is in the page's samples, and the last of them. */
  private _at = 0;
  private _last: Float32Array | null = null;

  constructor(
    private readonly _libav: LibAVInstance,
    private readonly _config: WebAudioEncoderConfig,
  ) {}

  /** Mono and stereo have their layouts; more channels than two are coded
   *  apart, with no layout, under Opus's channel mapping family 255. */
  private get _layout(): number {
    const channels = this._config.channels;
    return channels === 1 ? 4 : channels === 2 ? 3 : 0;
  }

  open(): Promise<Uint8Array | string> {
    const libav = this._libav;
    const c = this._config;
    this._open ??= serial(async () => {
      this._fed = 0;
      this._packets = 0;
      this._group = [];
      this._held = new Float32Array(0);
      const [, ctx, frame, pkt, size] = await libav.ff_init_encoder('libopus', {
        ctx: {
          sample_rate: c.sampleRate,
          channel_layout: this._layout,
          channels: c.channels,
          sample_fmt: libav.AV_SAMPLE_FMT_FLT,
          bit_rate: c.bitrate,
        },
        time_base: [1, c.sampleRate],
        options: {
          frame_duration: String(c.frameMs),
          application: c.application,
          vbr: c.constant ? 'off' : 'on',
          compression_level: String(c.complexity),
          packet_loss: String(c.packetLoss),
          fec: c.fec ? '1' : '0',
          dtx: c.dtx ? '1' : '0',
          ...(c.channels > 2 ? { mapping_family: '255' } : {}),
        },
      });
      if (libav.AVCodecContext_extradata && libav.copyout_u8) {
        const at = await libav.AVCodecContext_extradata(ctx);
        const length = await libav.AVCodecContext_extradata_size!(ctx);
        this._head = at && length ? await libav.copyout_u8(at, length) : null;
      }
      return [ctx, frame, pkt, size] as [number, number, number, number];
    }).catch((error: Error) => String(error?.message ?? error));
    // a copy: what a call on the thread answers is moved back, and the
    // pre-skip is read from this one at the end (`_delay`)
    return this._open.then((o) =>
      typeof o === 'string' ? o : (this._head?.slice() ?? new Uint8Array(0)),
    );
  }

  /** libopus's lookahead at the coding rate, which its first packet starts
   *  that far before: the `OpusHead`'s pre-skip, which is at 48 kHz. */
  private _delay(): number {
    const head = this._head;
    if (!head || head.byteLength < 12) return 0;
    const preSkip = head[10] | (head[11] << 8);
    return Math.round((preSkip * this._config.sampleRate) / 48000);
  }

  /** The page's samples at the coding rate. */
  private _resample(samples: Float32Array, frames: number): Float32Array {
    const c = this._config;
    if (c.inputRate === c.sampleRate) return samples;
    const ch = c.channels;
    const step = c.inputRate / c.sampleRate;
    const last = this._last ?? samples.subarray(0, ch);
    const out: number[] = [];
    // `_at` is where the next sample out is, counted from the last sample
    // of the call before (-1 before the first)
    let at = this._at;
    while (at < frames - 1) {
      const i = Math.floor(at);
      const w = at - i;
      for (let k = 0; k < ch; k++) {
        const a = i < 0 ? last[k] : samples[i * ch + k];
        const b = samples[(i + 1) * ch + k];
        out.push(a + (b - a) * w);
      }
      at += step;
    }
    this._at = at - frames;
    this._last = samples.slice((frames - 1) * ch, frames * ch);
    return Float32Array.from(out);
  }

  private async _feed(
    samples: Float32Array,
    fin: boolean,
  ): Promise<WebAudioChunk[]> {
    const failed = await this.open();
    if (typeof failed === 'string') throw new Error(failed);
    const ready = await this._open!;
    if (typeof ready === 'string' || this._closed) return [];
    const [ctx, f, p, size] = ready;
    const c = this._config;
    const ch = c.channels;
    // at the end, silence enough that what libopus makes of what is held
    // and of its lookahead is whole chunks, as long as the page asked:
    // FFmpeg pads the last packet's samples and codes its lookahead after
    let pad = 0;
    const group = Math.max(1, c.group);
    if (fin && group > 1) {
      const fed = this._fed + (this._held.length + samples.length) / ch;
      const ahead = fed + this._delay();
      const made = Math.ceil(ahead / size);
      const whole = Math.ceil(made / group) * group;
      pad = Math.max(0, (whole - 1) * size + 1 - ahead) * ch;
    }
    const held = new Float32Array(this._held.length + samples.length + pad);
    held.set(this._held);
    held.set(samples, this._held.length);
    const frames: LibAVFrame[] = [];
    let at = 0;
    const take = (n: number) => {
      frames.push({
        data: held.slice(at * ch, (at + n) * ch),
        format: this._libav.AV_SAMPLE_FMT_FLT,
        channel_layout: this._layout,
        channels: ch,
        sample_rate: c.sampleRate,
        nb_samples: n,
        pts: this._fed,
      });
      this._fed += n;
      at += n;
    };
    const total = held.length / ch;
    while (total - at >= size) take(size);
    if (fin && total - at > 0) take(total - at);
    this._held = held.slice(at * ch);
    const packets = await serial(() =>
      this._libav.ff_encode_multi(ctx, f, p, frames, fin),
    );
    const out: WebAudioChunk[] = [];
    const emit = (part: { data: Uint8Array; index: number }[]) => {
      // a packet DTX left empty is two bytes at most
      if (c.dtx && part.every((p) => p.data.byteLength <= 2)) return;
      const joined = opusJoin(part.map((p) => p.data));
      if (joined) {
        out.push({ data: joined, index: part[0].index, count: part.length });
        return;
      }
      // packets of two configurations are no one packet: each goes alone
      for (const p of part) out.push({ ...p, count: 1 });
    };
    for (const packet of packets) {
      this._group.push({ data: packet.data, index: this._packets++ });
      if (this._group.length >= group) emit(this._group.splice(0));
    }
    if (fin && this._group.length) emit(this._group.splice(0));
    return out;
  }

  encode(samples: Float32Array, frames: number): Promise<WebAudioChunk[]> {
    return this._feed(this._resample(samples, frames), false);
  }

  async flush(): Promise<WebAudioChunk[]> {
    if (!this._open) return [];
    const out = await this._feed(new Float32Array(0), true);
    this._at = 0;
    this._last = null;
    this._release();
    return out;
  }

  private _release(): void {
    const open = this._open;
    this._open = null;
    void open?.then((o) => {
      if (typeof o !== 'string') {
        void serial(() => this._libav.ff_free_encoder(o[0], o[1], o[2]));
      }
    });
  }

  close(): void {
    if (this._closed) return;
    this._closed = true;
    this._release();
  }
}

/** One of WebCodecs' audio encoders, on the codecs' thread where one can
 *  be made, else here: null where libav.js is not installed. */
export async function webAudioEncoder(
  config: WebAudioEncoderConfig,
): Promise<WebAudioEncoderLike | null> {
  const there = await onThread(
    'web-audio-encoder',
    config,
    (t, id) => new ThreadWebAudioEncoder(t, id),
  );
  if (there) return there;
  const libav = await loadLibAV();
  return libav ? new LibAVWebAudioEncoder(libav, config) : null;
}

/** One of WebCodecs' video encoders, on the codecs' thread where one can
 *  be made, else here: null where its codec's build is not installed. */
export async function webVideoEncoder(
  config: WebVideoEncoderConfig,
): Promise<WebVideoEncoderLike | null> {
  const there = await onThread(
    'web-video-encoder',
    config,
    (t, id) => new ThreadWebVideoEncoder(t, id),
  );
  if (there) return there;
  const libav = await loadLibAV(buildOf(config));
  return libav ? new LibAVWebVideoEncoder(libav, config) : null;
}

/** One of WebCodecs' video decoders, on the codecs' thread where one can
 *  be made, else here: null where its codec's build is not installed. */
export async function webVideoDecoder(
  config: WebVideoConfig,
): Promise<WebVideoDecoderLike | null> {
  const there = await onThread(
    'web-video-decoder',
    config,
    (t, id) => new ThreadWebVideoDecoder(t, id),
  );
  if (there) return there;
  const libav = await loadLibAV(buildOf(config));
  return libav ? new LibAVWebVideoDecoder(libav, config) : null;
}

/** The build of libav.js a codec is of. */
export const buildOf = (
  codec: VideoCodecName | AudioCodecName | WebCodecConfig,
): LibAVBuild =>
  typeof codec !== 'string' && codec.codec === 'av1' ? 'av1-opus' : 'webm-vp9';

/** Whether a build of libav.js is installed, which is all WebCodecs' libav.js
 *  codecs need of the host to say they are supported. It loads none of the
 *  build's WebAssembly, which is the codecs' thread's to hold. */
export async function libavAvailable(build: LibAVBuild): Promise<boolean> {
  return (await wrapperOf(build)) !== null;
}

/** One of WebCodecs' audio decoders, on the codecs' thread where one can
 *  be made, else here: null where libav.js is not installed. */
export async function webAudioDecoder(
  config: WebAudioConfig,
): Promise<WebAudioDecoderLike | null> {
  const there = await onThread(
    'web-audio-decoder',
    config,
    (t, id) => new ThreadWebAudioDecoder(t, id),
  );
  if (there) return there;
  const libav = await loadLibAV();
  return libav ? new LibAVWebAudioDecoder(libav, config) : null;
}

// --- the codecs' thread -----------------------------------------------------

/** What a codec on the thread is: one of a call's, or one of WebCodecs'
 *  (`web-audio-decoder`), which is opened with its configuration. */
export type CodecKind =
  | 'video-encoder'
  | 'video-decoder'
  | 'audio-encoder'
  | 'audio-decoder'
  | 'web-audio-decoder'
  | 'web-video-decoder'
  | 'web-video-encoder'
  | 'web-audio-encoder';

/** Any of them. */
export type AnyCodec =
  | VideoEncoderLike
  | VideoDecoderLike
  | AudioEncoderLike
  | AudioDecoderLike
  | WebAudioDecoderLike
  | WebVideoDecoderLike
  | WebVideoEncoderLike
  | WebAudioEncoderLike;

/** What the page's thread posts to the codecs' thread: a build of libav.js
 *  to load, a codec opened under a number, a call of its `encode` or
 *  `decode`, and its end. */
export type ToCodecThread =
  | { op: 'load'; call: number; build: LibAVBuild; module: string }
  | {
      op: 'open';
      id: number;
      kind: CodecKind;
      codec: VideoCodecName | AudioCodecName | WebCodecConfig;
    }
  | {
      op: 'call';
      call: number;
      id: number;
      method: CodecMethod;
      args: unknown[];
    }
  | { op: 'close'; id: number };

/** What the codecs' thread posts back: that its modules are in, and what a
 *  call came to, nothing where it failed. A build's loading comes to whether
 *  it was to be had. */
export type FromCodecThread =
  { op: 'up' } | { op: 'done'; call: number; result: unknown };

/** What a codec on the thread is asked to do. */
export type CodecMethod = 'encode' | 'decode' | 'open' | 'flush';

/** One of libav.js's codecs, made on the thread this runs on. */
export function codecHere(
  libav: LibAVInstance,
  kind: CodecKind,
  codec: VideoCodecName | AudioCodecName | WebCodecConfig,
): AnyCodec | null {
  if (kind === 'web-audio-decoder') {
    return new LibAVWebAudioDecoder(libav, codec as WebAudioConfig);
  }
  if (kind === 'web-video-decoder') {
    return new LibAVWebVideoDecoder(libav, codec as WebVideoConfig);
  }
  if (kind === 'web-video-encoder') {
    return new LibAVWebVideoEncoder(libav, codec as WebVideoEncoderConfig);
  }
  if (kind === 'web-audio-encoder') {
    return new LibAVWebAudioEncoder(libav, codec as WebAudioEncoderConfig);
  }
  if (typeof codec !== 'string') return null;
  if (kind === 'video-encoder' || kind === 'video-decoder') {
    if (codec !== 'VP8' && codec !== 'VP9') return null;
    return kind === 'video-encoder'
      ? new LibAVVideoEncoder(libav, codec)
      : new LibAVVideoDecoder(libav, codec);
  }
  if (codec !== 'OPUS') return null;
  return kind === 'audio-encoder'
    ? new OpusEncoder(libav)
    : new OpusDecoder(libav);
}

/** The buffers under what a codec is handed or hands back, each once, to be
 *  transferred: frames, packets and samples, in arrays and objects a few
 *  deep. A shared buffer stays out, since it cannot be. */
export function buffersOf(value: unknown): ArrayBuffer[] {
  const found = new Set<ArrayBuffer>();
  const walk = (v: unknown, depth: number): void => {
    if (!v || typeof v !== 'object' || depth > 4) return;
    if (ArrayBuffer.isView(v)) {
      if (v.buffer instanceof ArrayBuffer) found.add(v.buffer);
      return;
    }
    for (const item of Array.isArray(v) ? v : Object.values(v)) {
      walk(item, depth + 1);
    }
  };
  walk(value, 0);
  return [...found];
}

/**
 * The thread, for a test: the entry's name beside this module, whether
 * codecs run on the page's thread from now on, and how many threads were
 * started and run now. A thread that cannot be made sets `pageThread`, so the
 * next codec does not try again.
 */
export const codecThreads = {
  entry: 'media-codec-thread',
  pageThread: false,
  started: 0,
  running: 0,
  /** The builds of libav.js a thread found not installed, whose codecs start
   *  no thread again. */
  absent: new Set<LibAVBuild>(),
};

/**
 * The worker the process's codecs run on, one at a time. It is made with the
 * first codec and ends with the last, and it holds the process open only
 * while an answer is due: as it starts, and while a call is on it. A
 * listener for `message` refs a `Worker` again, so its holding is set after
 * the listeners, each time it changes.
 *
 * It ends only once it has said its modules are in, a build's it was asked to
 * load among them: in Node 24.14 to 24.18,
 * 25.7 to 25.9 and 26.0 to 26.3, a thread terminated in the middle of the
 * native CommonJS lexer aborts the process (nodejs/node#63323, `PageWorkers`
 * has the same rule).
 */
class CodecThread {
  /** Whether its modules are in, once it says: false where it could not be
   *  made or ended before it said. */
  readonly up: Promise<boolean>;
  private _say: (up: boolean) => void = () => {};
  private _worker: WorkerLike | null = null;
  private _isUp = false;
  private _gone = false;
  private _codecs = 0;
  /** Each build it was asked to load: whether it was to be had. */
  private readonly _builds = new Map<LibAVBuild, Promise<boolean | null>>();
  private _loading = 0;
  private readonly _calls = new Map<number, (result: unknown) => void>();
  private _next = 0;

  constructor() {
    this.up = new Promise((say) => (this._say = say));
    codecThreads.started += 1;
    codecThreads.running += 1;
    void this._start();
  }

  private async _start(): Promise<void> {
    let worker: WorkerLike;
    try {
      const { Worker } =
        await nodeModule<WorkerThreadsModule>('worker_threads');
      const source = threadEntry(
        (import.meta as { url: string }).url,
        codecThreads.entry,
      )();
      worker = new Worker(source, {
        name: 'media codecs',
        eval: typeof source === 'string',
      });
    } catch {
      this._lost();
      return;
    }
    this._worker = worker;
    worker.on('message', (m: never) => this._heard(m as FromCodecThread));
    worker.on('error', () => this._lost());
    worker.on('exit', () => this._lost());
    this._hold();
  }

  private _heard(m: FromCodecThread): void {
    if (m.op === 'up') {
      this._isUp = true;
      this._say(true);
      if (this._codecs === 0) this._end();
    } else {
      const answer = this._calls.get(m.call);
      this._calls.delete(m.call);
      answer?.(m.result);
    }
    this._hold();
  }

  /** It holds the process open while an answer is due, and not otherwise. */
  private _hold(): void {
    const worker = this._worker;
    if (!worker || this._gone) return;
    if (!this._isUp || this._calls.size) worker.ref();
    else worker.unref();
  }

  /** A codec is to be made on it: it stays until that codec leaves. */
  enter(): number {
    this._codecs += 1;
    return (this._next += 1);
  }

  /** A codec that entered leaves, closed where it was opened. */
  leave(id: number, opened: boolean): void {
    if (opened) this.post({ op: 'close', id });
    this._codecs -= 1;
    if (this._codecs === 0) this._end();
  }

  /** A build of libav.js loaded on it, once: whether it is installed, or
   *  null where the thread went first. */
  load(build: LibAVBuild): Promise<boolean | null> {
    let loaded = this._builds.get(build);
    if (!loaded) {
      this._loading += 1;
      const call = (this._next += 1);
      loaded = this._answer(
        call,
        { op: 'load', call, build, module: LIBAV_MODULES[build] },
        [],
      ).then((there) => {
        this._loading -= 1;
        if (this._codecs === 0) this._end();
        return there === undefined ? null : there === true;
      });
      this._builds.set(build, loaded);
    }
    return loaded;
  }

  post(m: ToCodecThread, transfer: ArrayBuffer[] = []): boolean {
    const worker = this._worker;
    if (!worker || this._gone) return false;
    try {
      worker.postMessage(m, transfer);
    } catch {
      // a buffer that cannot be moved — WebAssembly's memory — is copied
      try {
        worker.postMessage(m);
      } catch {
        return false;
      }
    }
    return true;
  }

  /** A codec's `encode` or `decode` on the thread: what it came to, or
   *  undefined where the thread went before it answered. */
  call(
    id: number,
    method: CodecMethod,
    args: unknown[],
    transfer: ArrayBuffer[],
  ): Promise<unknown> {
    const call = (this._next += 1);
    return this._answer(call, { op: 'call', call, id, method, args }, transfer);
  }

  /** Something posted that is answered under a number. */
  private _answer(
    call: number,
    m: ToCodecThread,
    transfer: ArrayBuffer[],
  ): Promise<unknown> {
    return new Promise((answer) => {
      this._calls.set(call, answer);
      if (!this.post(m, transfer)) {
        this._calls.delete(call);
        answer(undefined);
        return;
      }
      this._hold();
    });
  }

  /** The last codec left: it goes, once it is up and loading nothing. */
  private _end(): void {
    if (!this._isUp || this._gone || this._loading) return;
    const worker = this._worker;
    this._lost();
    void worker?.terminate().catch(() => {});
  }

  /** It went, or never came: what was asked of it answers nothing, and the
   *  next codec makes another — or, where none ever came up, runs here. */
  private _lost(): void {
    if (this._gone) return;
    this._gone = true;
    codecThreads.running -= 1;
    if (current === this) current = null;
    if (!this._isUp) {
      codecThreads.pageThread = true;
      this._say(false);
    }
    for (const answer of this._calls.values()) answer(undefined);
    this._calls.clear();
    this._worker = null;
  }
}

let current: CodecThread | null = null;

/**
 * Holds the codecs' thread open with no codec on it, for as long as the
 * hold is not let go: a thread loads libav.js for its first codec and goes
 * with its last, which a page making WebCodecs' codecs one after another would
 * pay for at each. Idle, it holds no process open. Null where codecs run on
 * this thread, which there is nothing to hold.
 */
export function holdCodecThread(): (() => void) | null {
  if (codecThreads.pageThread) return null;
  const thread = (current ??= new CodecThread());
  const id = thread.enter();
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    thread.leave(id, false);
  };
}

/** A frame's planes copied into one buffer of its own, which is moved to
 *  the thread: a source's frame is read until its next and not after. */
function ownFrame(frame: MediaVideoFrame): MediaVideoFrame {
  let size = 0;
  for (const plane of frame.planes) size += plane.byteLength;
  const all = new Uint8Array(size);
  let at = 0;
  const planes = frame.planes.map((plane) => {
    all.set(plane, at);
    at += plane.byteLength;
    return all.subarray(at - plane.byteLength, at);
  });
  return {
    format: frame.format,
    width: frame.width,
    height: frame.height,
    planes,
    strides: frame.strides.slice(),
    colorSpace: frame.colorSpace,
    range: frame.range,
    timestamp: frame.timestamp,
  };
}

/** A codec on the thread, by its number. What it is handed is copied once
 *  and the copy moved there, so a caller keeps what it handed over; what it
 *  hands back was made there and is moved back. */
class ThreadCodec {
  private _closed = false;

  constructor(
    private readonly _thread: CodecThread,
    private readonly _id: number,
  ) {}

  protected async _ask<R>(
    method: CodecMethod,
    args: unknown[],
    empty: R,
  ): Promise<R> {
    if (this._closed) return empty;
    const result = await this._thread.call(
      this._id,
      method,
      args,
      buffersOf(args),
    );
    return this._closed || result === undefined ? empty : (result as R);
  }

  close(): void {
    if (this._closed) return;
    this._closed = true;
    this._thread.leave(this._id, true);
  }
}

class ThreadVideoEncoder extends ThreadCodec implements VideoEncoderLike {
  encode(
    frame: MediaVideoFrame,
    key: boolean,
    time: number,
    cap?: number,
  ): Promise<EncodedFrame[]> {
    return this._ask<EncodedFrame[]>(
      'encode',
      [ownFrame(frame), key, time, cap],
      [],
    );
  }
}

class ThreadVideoDecoder extends ThreadCodec implements VideoDecoderLike {
  decode(data: Uint8Array): Promise<MediaVideoFrame[]> {
    return this._ask<MediaVideoFrame[]>('decode', [new Uint8Array(data)], []);
  }
}

class ThreadAudioEncoder extends ThreadCodec implements AudioEncoderLike {
  readonly sampleRate = OPUS_RATE;
  readonly frameSize = OPUS_FRAME;
  encode(samples: Float32Array): Promise<Uint8Array[]> {
    return this._ask<Uint8Array[]>('encode', [samples.slice()], []);
  }
}

class ThreadAudioDecoder extends ThreadCodec implements AudioDecoderLike {
  readonly sampleRate = OPUS_RATE;
  decode(data: Uint8Array): Promise<Float32Array[] | null> {
    return this._ask<Float32Array[] | null>(
      'decode',
      [new Uint8Array(data)],
      null,
    );
  }
}

/** One of WebCodecs' audio decoders on the codecs' thread. */
class ThreadWebAudioDecoder extends ThreadCodec implements WebAudioDecoderLike {
  open(): Promise<string | null> {
    return this._ask<string | null>('open', [], 'The codec went away.');
  }
  decode(data: Uint8Array): Promise<WebAudioOutput[]> {
    return this._ask<WebAudioOutput[]>('decode', [new Uint8Array(data)], []);
  }
  flush(): Promise<WebAudioOutput[]> {
    return this._ask<WebAudioOutput[]>('flush', [], []);
  }
}

/** One of WebCodecs' video decoders on the codecs' thread. A picture it
 *  could not decode comes back as nothing at all, which is an error. */
class ThreadWebVideoDecoder extends ThreadCodec implements WebVideoDecoderLike {
  open(): Promise<string | null> {
    return this._ask<string | null>('open', [], 'The codec went away.');
  }
  async decode(data: Uint8Array): Promise<WebVideoOutput[]> {
    const out = await this._ask<WebVideoOutput[] | null>(
      'decode',
      [new Uint8Array(data)],
      null,
    );
    if (!out) throw new Error('The chunk did not decode.');
    return out;
  }
  flush(): Promise<WebVideoOutput[]> {
    return this._ask<WebVideoOutput[]>('flush', [], []);
  }
}

/** One of WebCodecs' video encoders on the codecs' thread. A picture it
 *  could not code comes back as nothing at all, which is an error. */
class ThreadWebVideoEncoder extends ThreadCodec implements WebVideoEncoderLike {
  open(): Promise<string | null> {
    return this._ask<string | null>('open', [], 'The codec went away.');
  }
  async encode(
    picture: Uint8Array,
    key: boolean,
    index: number,
    quantizer?: number,
  ): Promise<WebVideoChunk[]> {
    const out = await this._ask<WebVideoChunk[] | null>(
      'encode',
      [picture, key, index, quantizer],
      null,
    );
    if (!out) throw new Error('The picture did not encode.');
    return out;
  }
  flush(): Promise<WebVideoChunk[]> {
    return this._ask<WebVideoChunk[]>('flush', [], []);
  }
}

/** One of WebCodecs' audio encoders on the codecs' thread. Samples it
 *  could not code come back as nothing at all, which is an error. */
class ThreadWebAudioEncoder extends ThreadCodec implements WebAudioEncoderLike {
  open(): Promise<Uint8Array | string> {
    return this._ask<Uint8Array | string>('open', [], 'The codec went away.');
  }
  async encode(
    samples: Float32Array,
    frames: number,
  ): Promise<WebAudioChunk[]> {
    const out = await this._ask<WebAudioChunk[] | null>(
      'encode',
      [samples, frames],
      null,
    );
    if (!out) throw new Error('The samples did not encode.');
    return out;
  }
  flush(): Promise<WebAudioChunk[]> {
    return this._ask<WebAudioChunk[]>('flush', [], []);
  }
}

/**
 * A codec opened on the thread: what `make` makes of it, or undefined where
 * it is to be made on this thread instead. Entered at once, before anything
 * is awaited, so a codec that replaces another — the pipeline closes the old
 * one in a microtask — keeps the thread from ending between the two.
 */
async function onThread<T>(
  kind: CodecKind,
  codec: VideoCodecName | AudioCodecName | WebCodecConfig,
  make: (thread: CodecThread, id: number) => T,
): Promise<T | undefined> {
  const build = buildOf(codec);
  if (codecThreads.pageThread || codecThreads.absent.has(build))
    return undefined;
  const thread = (current ??= new CodecThread());
  const id = thread.enter();
  const there = (await thread.up) ? await thread.load(build) : null;
  if (!there) {
    // no such build there: none here either, most likely, which the page's
    // thread finds out at the cost of a failed import
    if (there === false) codecThreads.absent.add(build);
    thread.leave(id, false);
    return undefined;
  }
  thread.post({ op: 'open', id, kind, codec });
  return make(thread, id);
}

// --- what the pipeline is handed --------------------------------------------

/** Each kind's codecs, made where they can be — on the codecs' thread, or
 *  on this one where no thread can be made: null for one libav.js, not
 *  installed, would have made. */
export async function videoEncoder(
  codec: VideoCodecName,
  fmtp?: string,
): Promise<VideoEncoderLike | null> {
  if (codec === 'H264') return platformH264Encoder(fmtp);
  const there = await onThread(
    'video-encoder',
    codec,
    (t, id) => new ThreadVideoEncoder(t, id),
  );
  if (there) return there;
  const libav = await loadLibAV();
  return libav ? new LibAVVideoEncoder(libav, codec) : null;
}
export async function videoDecoder(
  codec: VideoCodecName,
): Promise<VideoDecoderLike | null> {
  if (codec === 'H264') return platformH264Decoder();
  const there = await onThread(
    'video-decoder',
    codec,
    (t, id) => new ThreadVideoDecoder(t, id),
  );
  if (there) return there;
  const libav = await loadLibAV();
  return libav ? new LibAVVideoDecoder(libav, codec) : null;
}
export async function audioEncoder(
  codec: AudioCodecName,
): Promise<AudioEncoderLike | null> {
  if (codec === 'PCMU' || codec === 'PCMA') {
    return new G711Encoder(codec === 'PCMU');
  }
  const there = await onThread(
    'audio-encoder',
    codec,
    (t, id) => new ThreadAudioEncoder(t, id),
  );
  if (there) return there;
  const libav = await loadLibAV();
  return libav ? new OpusEncoder(libav) : null;
}
export async function audioDecoder(
  codec: AudioCodecName,
): Promise<AudioDecoderLike | null> {
  if (codec === 'PCMU' || codec === 'PCMA') {
    return new G711Decoder(codec === 'PCMU');
  }
  const there = await onThread(
    'audio-decoder',
    codec,
    (t, id) => new ThreadAudioDecoder(t, id),
  );
  if (there) return there;
  const libav = await loadLibAV();
  return libav ? new OpusDecoder(libav) : null;
}

/**
 * Samples at one rate made samples at another, linearly, a chunk at a time:
 * where a chunk ends between two output samples is carried to the next. A
 * call's audio is speech at a codec's rate, and nobody hears this yet
 * (docs/prd-webrtc.md, "Audio"), so a filter would buy nothing.
 */
export class Resampler {
  /** Where the next output sample falls, in input samples from this chunk's
   *  first: from -1, the last chunk's last sample, on. */
  private _pos = 0;
  private _last = 0;

  constructor(
    readonly from: number,
    readonly to: number,
  ) {}

  push(input: Float32Array): Float32Array {
    if (this.from === this.to) return input;
    const n = input.length;
    const step = this.from / this.to;
    const out: number[] = [];
    let p = this._pos;
    while (p <= n - 1) {
      const i = Math.floor(p);
      const a = i < 0 ? this._last : input[i];
      const b = i + 1 < n ? input[i + 1] : a;
      out.push(a + (b - a) * (p - i));
      p += step;
    }
    this._pos = p - n;
    if (n) this._last = input[n - 1];
    return Float32Array.from(out);
  }
}
