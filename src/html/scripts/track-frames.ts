// A track's frames on the host's side, for a page that handles them itself
// (MediaStreamTrack Insertable Media Processing using Streams,
// `track-streams.ts`): how a frame crosses to the page's realm and back, and
// the source a page's own frames come from.
//
// A frame crosses as one string, its header as JSON, a `|` and its planes as
// base64, one after another. Audio is the same, its channels 32-bit floats.

import type {
  MediaAudioData,
  MediaSourceEvents,
  MediaSourceLike,
  MediaVideoFrame,
} from '../media-devices.js';
import { i420Of } from './media-sources.js';
import type { BufferClass } from './platform.js';

declare const Buffer: BufferClass;

/** A frame's header as it crosses: what `track-streams.ts` writes and
 *  reads. */
interface VideoHead {
  format: string;
  width: number;
  height: number;
  /** Where each plane starts in the bytes, and its bytes a row. */
  layout: { offset: number; stride: number }[];
  colour?: 'bt709' | 'bt601' | 'bt2020';
  range?: 'video' | 'full';
  timestamp: number;
}
interface AudioHead {
  audio: true;
  sampleRate: number;
  frames: number;
  channels: number;
  timestamp: number;
}

/** The largest side and the most samples a page's frame may say it has: a
 *  header is the page's to write. */
const MOST = 16384;

/** A source's frame as the page is told it. */
export function frameToText(frame: MediaVideoFrame | MediaAudioData): string {
  const parts: Uint8Array[] = [];
  let head: VideoHead | AudioHead;
  if ('channels' in frame) {
    for (const c of frame.channels) {
      parts.push(new Uint8Array(c.buffer, c.byteOffset, frame.frames * 4));
    }
    head = {
      audio: true,
      sampleRate: frame.sampleRate,
      frames: frame.frames,
      channels: frame.channels.length,
      timestamp: Math.round(frame.timestamp),
    };
  } else {
    let offset = 0;
    const layout = frame.planes.map((plane, i) => {
      parts.push(plane);
      const at = { offset, stride: frame.strides[i] };
      offset += plane.byteLength;
      return at;
    });
    head = {
      format: frame.format ?? 'I420',
      width: frame.width,
      height: frame.height,
      layout,
      colour: frame.colorSpace ?? 'bt601',
      range: frame.range ?? 'video',
      timestamp: Math.round(frame.timestamp),
    };
  }
  const size = parts.reduce((n, p) => n + p.byteLength, 0);
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  const text = Buffer.from(all.buffer, 0, size).toString('base64');
  return `${JSON.stringify(head)}|${text}`;
}

/** A frame a page wrote, or null for what is none: its sizes are held to
 *  the bytes that came with them. */
export function frameFromText(
  text: string,
): MediaVideoFrame | MediaAudioData | null {
  const bar = text.lastIndexOf('|');
  if (bar < 0) return null;
  let head: Partial<VideoHead & AudioHead>;
  try {
    head = JSON.parse(text.slice(0, bar)) as typeof head;
  } catch {
    return null;
  }
  const raw = Buffer.from(text.slice(bar + 1), 'base64');
  // a copy at its own start, since a float array wants one aligned
  const bytes = new Uint8Array(raw.byteLength);
  bytes.set(raw);
  const whole = (n: unknown, most: number): number =>
    typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= most ? n : 0;
  const timestamp = Number(head.timestamp) || 0;
  if (head.audio) {
    const frames = whole(head.frames, 1 << 24);
    const channels = whole(head.channels, 32);
    const sampleRate = Number(head.sampleRate);
    if (!frames || !channels || !(sampleRate > 0)) return null;
    if (bytes.byteLength < frames * channels * 4) return null;
    return {
      sampleRate,
      frames,
      channels: Array.from(
        { length: channels },
        (_, i) => new Float32Array(bytes.buffer, i * frames * 4, frames),
      ),
      timestamp,
    };
  }
  const width = whole(head.width, MOST);
  const height = whole(head.height, MOST);
  const layout = head.layout;
  if (!width || !height || !Array.isArray(layout)) return null;
  const cw = (width + 1) >> 1;
  const ch = (height + 1) >> 1;
  const SIZES: Record<string, [number, number][]> = {
    I420: [
      [width, height],
      [cw, ch],
      [cw, ch],
    ],
    NV12: [
      [width, height],
      [cw * 2, ch],
    ],
    BGRA: [[width * 4, height]],
    RGBA: [[width * 4, height]],
  };
  const format = String(head.format);
  const sizes = Object.hasOwn(SIZES, format) ? SIZES[format] : null;
  if (!sizes || layout.length < sizes.length) return null;
  const planes: Uint8Array[] = [];
  const strides: number[] = [];
  for (let i = 0; i < sizes.length; i++) {
    const [across, rows] = sizes[i];
    const offset = Number(layout[i]?.offset);
    const stride = Number(layout[i]?.stride);
    const end = offset + stride * (rows - 1) + across;
    if (!(offset >= 0 && stride >= across && end <= bytes.byteLength)) {
      return null;
    }
    planes.push(bytes.subarray(offset, offset + stride * rows));
    strides.push(stride);
  }
  if (format === 'RGBA') {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      const from = y * strides[0];
      data.set(planes[0].subarray(from, from + width * 4), y * width * 4);
    }
    return { format: 'I420', ...i420Of({ width, height, data }), timestamp };
  }
  return {
    format: format as 'I420' | 'NV12' | 'BGRA',
    width,
    height,
    planes,
    strides,
    colorSpace:
      head.colour === 'bt709' || head.colour === 'bt2020'
        ? head.colour
        : 'bt601',
    range: head.range === 'full' ? 'full' : 'video',
    timestamp,
  };
}

/** A source a page's own frames come from. */
export interface PushSource extends MediaSourceLike {
  /** A frame, to whatever reads the source: nothing keeps it otherwise. */
  push(frame: MediaVideoFrame | MediaAudioData): void;
  mute(muted: boolean): void;
}

/**
 * The source of a generator's track, and of a track handed over from
 * another realm, whose frames come from there: `wanted` is told as something
 * comes to read it and as nothing does any more, so that no frame crosses
 * for nobody, and `gone` as the last track of it stops.
 */
export function pushSource(
  kind: 'audio' | 'video',
  wanted: (on: boolean) => void,
  gone: () => void,
): PushSource {
  let events: MediaSourceEvents | null = null;
  let stopped = false;
  let muted = false;
  let size: { width?: number; height?: number } = {};
  return {
    kind,
    label: '',
    listen(next) {
      const had = !!(events?.video || events?.audio);
      events = next;
      if (stopped) return;
      next.muted(muted);
      const has = !!(next.video || next.audio);
      if (has !== had) wanted(has);
    },
    push(frame) {
      if (stopped) return;
      if ('channels' in frame) {
        if (kind === 'audio') events?.audio?.(frame);
      } else if (kind === 'video') {
        size = { width: frame.width, height: frame.height };
        events?.video?.(frame);
      }
    },
    mute(on) {
      muted = on;
      if (!stopped) events?.muted(on);
    },
    settings: () => size,
    capabilities: () => ({}),
    reconfigure: () => Promise.resolve(false),
    stop() {
      if (stopped) return;
      stopped = true;
      events = null;
      gone();
    },
  };
}
