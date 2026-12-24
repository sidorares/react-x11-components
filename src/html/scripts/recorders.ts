// The host's half of a page's `MediaRecorder`s (MediaStream Recording): what
// a recorder reads of its tracks' sources (`PageSources.read`), coded by the
// codecs a peer connection sends with (`media-codecs.ts`: VP8 or VP9, and
// Opus), and written as WebM as it goes (`webm-writer.ts`). The page's realm
// keeps the recorder's state and its events (`mediarecorder.ts`); this hands
// it the file a part at a time through `__recorder`, as base64, which is all
// that crosses.

import {
  audioEncoder,
  holdCodecThread,
  Resampler,
  videoEncoder,
} from '../media-codecs.js';
import type { AudioEncoderLike, VideoEncoderLike } from '../media-codecs.js';
import type { MediaAudioData, MediaVideoFrame } from '../media-devices.js';
import type { PageSources } from './media-sources.js';
import {
  concat,
  opusHead,
  webmBlock,
  webmCluster,
  webmHeader,
} from '../webm-writer.js';
import type { WebmTrack } from '../webm-writer.js';
import type { BufferClass } from './platform.js';

declare const Buffer: BufferClass;
declare const setInterval: (fn: () => void, ms: number) => unknown;
declare const clearInterval: (id: unknown) => void;
declare const performance: { now(): number };

/** How what the host tells reaches the page's realm: a part of the file,
 *  `data`, with the time its first frame was taken; `error`, with an error's
 *  name; and `done`, once a stopped recording has handed over its last. */
type Tell = (id: number, kind: string, said: string) => void;

const base64Of = (bytes: Uint8Array): string =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
    'base64',
  );

/** The least a part covers where a page asks for parts more often: a part
 *  of a millisecond is a part of nothing. */
const LEAST_SLICE_MS = 10;
/** How far apart a video's key frames are, so a part of the file can be
 *  played from a key frame near where it starts. */
const KEY_EVERY_MS = 2000;
/** A cluster is begun again past this, short of the 32,767 milliseconds a
 *  simple block can be into one. */
const CLUSTER_MS = 5000;

/** What the realm asks to record with. */
interface RecordingAsk {
  tracks: { source: number; kind: 'audio' | 'video' }[];
  video: 'vp8' | 'vp9' | null;
  audio: 'opus' | null;
  timeslice: number | null;
}

interface VideoTrack {
  track: WebmTrack;
  encoder: Promise<VideoEncoderLike | null>;
  latest: { frame: MediaVideoFrame; at: number } | null;
  busy: Promise<void> | null;
  lastKey: number;
}

interface AudioTrack {
  track: WebmTrack;
  encoder: Promise<AudioEncoderLike | null>;
  resampler: Resampler | null;
  pending: Float32Array;
  /** Milliseconds of the recording the next packet starts at. */
  time: number | null;
  work: Promise<void>;
}

class Recording {
  readonly video: VideoTrack[] = [];
  readonly audio: AudioTrack[] = [];
  private readonly _unread: (() => void)[] = [];
  private readonly _started = performance.now();
  private _pausedFor = 0;
  private _pausedAt: number | null = null;
  private _header = false;
  private _cluster: number | null = null;
  private _out: Uint8Array[] = [];
  /** The time of the first frame of the part being made, in milliseconds
   *  of the recording. */
  private _partAt: number | null = null;
  private _first = true;
  /** Whether the page has been told the recording started. */
  started = false;
  private _timer: unknown = null;
  private _stopped = false;
  private readonly _release: (() => void) | null = holdCodecThread();

  constructor(
    readonly id: number,
    ask: RecordingAsk,
    sources: PageSources,
    private readonly _tell: Tell,
  ) {
    let number = 0;
    for (const { source, kind } of ask.tracks) {
      number += 1;
      if (kind === 'video' && ask.video) {
        const v: VideoTrack = {
          track: {
            number,
            kind: 'video',
            codec: ask.video === 'vp9' ? 'V_VP9' : 'V_VP8',
          },
          encoder: videoEncoder(ask.video === 'vp9' ? 'VP9' : 'VP8'),
          latest: null,
          busy: null,
          lastKey: -Infinity,
        };
        this.video.push(v);
        this._unread.push(
          sources.read(source, (frame) => {
            if ('planes' in frame) this._videoFrame(v, frame);
          }),
        );
      } else if (kind === 'audio' && ask.audio) {
        const a: AudioTrack = {
          track: {
            number,
            kind: 'audio',
            codec: 'A_OPUS',
            sampleRate: 48000,
            channels: 1,
            codecPrivate: opusHead(1, 48000),
          },
          encoder: audioEncoder('OPUS'),
          resampler: null,
          pending: new Float32Array(0),
          time: null,
          work: Promise.resolve(),
        };
        this.audio.push(a);
        this._unread.push(
          sources.read(source, (data) => {
            if ('channels' in data) this._audioData(a, data);
          }),
        );
      }
    }
    if (ask.timeslice !== null) {
      const every = Math.max(LEAST_SLICE_MS, ask.timeslice);
      this._timer = setInterval(() => this.request(false), every);
      (this._timer as { unref?(): void }).unref?.();
    }
  }

  /** Milliseconds of recording, the paused stretches left out. */
  private _now(): number {
    const now = this._pausedAt ?? performance.now();
    return Math.max(0, now - this._started - this._pausedFor);
  }

  pause(): void {
    if (this._pausedAt === null) this._pausedAt = performance.now();
  }

  resume(): void {
    if (this._pausedAt === null) return;
    this._pausedFor += performance.now() - this._pausedAt;
    this._pausedAt = null;
  }

  private _videoFrame(v: VideoTrack, frame: MediaVideoFrame): void {
    if (this._stopped || this._pausedAt !== null) return;
    if (v.track.width === undefined) {
      v.track.width = frame.width;
      v.track.height = frame.height;
    }
    // what a source hands is read until its next: what is coded later is
    // a copy
    v.latest = {
      frame: { ...frame, planes: frame.planes.map((p) => p.slice()) },
      at: this._now(),
    };
    if (!v.busy) v.busy = this._pumpVideo(v);
  }

  private async _pumpVideo(v: VideoTrack): Promise<void> {
    const encoder = await v.encoder;
    while (encoder && v.latest && !this._stopped) {
      const { frame, at } = v.latest;
      v.latest = null;
      const key = at - v.lastKey >= KEY_EVERY_MS;
      if (key) v.lastKey = at;
      let coded: { data: Uint8Array; key: boolean }[] = [];
      try {
        coded = await encoder.encode(frame, key, Math.round(at * 90));
      } catch {}
      for (const c of coded) this._write(v.track.number, at, c.key, c.data);
    }
    v.busy = null;
  }

  private _audioData(a: AudioTrack, data: MediaAudioData): void {
    if (this._stopped || this._pausedAt !== null) return;
    const at = this._now();
    a.time ??= at;
    // mono, the channels averaged
    const mono = new Float32Array(data.frames);
    const n = data.channels.length || 1;
    for (const channel of data.channels) {
      for (let i = 0; i < data.frames; i++) mono[i] += channel[i] / n;
    }
    a.work = a.work.then(async () => {
      const encoder = await a.encoder;
      if (!encoder || this._stopped) return;
      if (!a.resampler || a.resampler.from !== data.sampleRate) {
        a.resampler = new Resampler(data.sampleRate, encoder.sampleRate);
      }
      const samples = a.resampler.push(mono);
      const all = new Float32Array(a.pending.length + samples.length);
      all.set(a.pending, 0);
      all.set(samples, a.pending.length);
      const size = encoder.frameSize;
      let used = 0;
      for (; used + size <= all.length; used += size) {
        const time = a.time ?? 0;
        a.time = time + (size * 1000) / encoder.sampleRate;
        let packets: Uint8Array[] = [];
        try {
          packets = await encoder.encode(all.slice(used, used + size));
        } catch {}
        for (const p of packets) this._write(a.track.number, time, true, p);
      }
      a.pending = all.slice(used);
    });
  }

  /** A frame into the file, in a cluster that holds its time. */
  private _write(
    track: number,
    at: number,
    key: boolean,
    data: Uint8Array,
  ): void {
    if (this._stopped && !this._draining) return;
    const time = Math.round(at);
    this._partAt ??= at;
    const video = this.video.some((v) => v.track.number === track);
    if (
      this._cluster === null ||
      time - this._cluster >= CLUSTER_MS ||
      (video && key && time > this._cluster)
    ) {
      this._cluster = Math.max(time, this._cluster ?? 0);
      this._out.push(webmCluster(this._cluster));
    }
    const offset = Math.max(0, time - this._cluster);
    this._out.push(webmBlock(track, offset, key, data));
  }

  private _draining = false;

  /** What the file has come to since the part before, to the page: the
   *  header first, and a part of nothing where nothing came and `always`
   *  does not ask for one. */
  request(always: boolean): void {
    if (!always && !this._out.length) return;
    const parts: Uint8Array[] = [];
    // the header goes with the first frame, or the first part once the
    // page has been told the recording started: one asked for before that
    // is a part of nothing (MediaRecorder-requestData)
    if (!this._header && (this._out.length || this.started)) {
      this._header = true;
      parts.push(
        webmHeader(
          [
            ...this.video.map((v) => ({
              ...v.track,
              width: v.track.width ?? 0,
              height: v.track.height ?? 0,
            })),
            ...this.audio.map((a) => a.track),
          ].sort((x, y) => x.number - y.number),
        ),
      );
    }
    parts.push(...this._out);
    this._out = [];
    // a part's time is where in the recording its first frame was taken,
    // the first part's 0 (2.3, BlobEvent's `timecode`)
    const at = this._first ? 0 : (this._partAt ?? this._now());
    this._first = false;
    this._partAt = null;
    this._tell(this.id, 'data', `${at}|${base64Of(concat(parts))}`);
  }

  /** Stops reading, codes what is under way, and hands over the last part
   *  and `done`. */
  async stop(): Promise<void> {
    if (this._stopped) return;
    this._stopped = true;
    this._draining = true;
    if (this._timer !== null) clearInterval(this._timer);
    for (const unread of this._unread) unread();
    await Promise.all([
      ...this.video.map((v) => v.busy),
      ...this.audio.map((a) => a.work),
    ]);
    this._draining = false;
    this.request(true);
    this._tell(this.id, 'done', '');
    this.close();
  }

  close(): void {
    this._stopped = true;
    if (this._timer !== null) clearInterval(this._timer);
    for (const unread of this._unread) unread();
    this._unread.length = 0;
    for (const v of this.video) void v.encoder.then((e) => e?.close());
    for (const a of this.audio) void a.encoder.then((e) => e?.close());
    this._release?.();
  }
}

export class PageRecorders {
  private readonly _recordings = new Map<number, Recording>();

  constructor(
    private readonly _sources: () => PageSources,
    private readonly _tell: Tell,
  ) {}

  /** The `recorder` op. */
  op(what: string, a: unknown, b: unknown): null {
    const id = Number(a);
    const recording = this._recordings.get(id);
    switch (what) {
      case 'start': {
        let ask: RecordingAsk;
        try {
          ask = JSON.parse(String(b)) as RecordingAsk;
        } catch {
          return null;
        }
        this._recordings.set(
          id,
          new Recording(id, ask, this._sources(), this._tell),
        );
        return null;
      }
      case 'started':
        if (recording) recording.started = true;
        return null;
      case 'pause':
        recording?.pause();
        return null;
      case 'resume':
        recording?.resume();
        return null;
      case 'request':
        recording?.request(true);
        return null;
      case 'stop':
        if (recording) {
          this._recordings.delete(id);
          void recording.stop();
        } else this._tell(id, 'done', '');
        return null;
      case 'drop':
        recording?.close();
        this._recordings.delete(id);
        return null;
      default:
        return null;
    }
  }

  dispose(): void {
    for (const recording of this._recordings.values()) recording.close();
    this._recordings.clear();
  }
}
