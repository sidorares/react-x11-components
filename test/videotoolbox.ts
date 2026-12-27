// The Mac's own H.264 and H.265, as core's `videoCodecs(app)` answers them,
// for a test and for the conformance runner, whose app is the in-process X
// server's and has none. VideoToolbox needs no window and no NSApplication.
// Null where there is no such thing: another system, or no
// `@windowkit/appkit`, which react-x11 brings to a Mac alone.
import { createRequire } from 'node:module';

import type { PlatformVideoCodecs } from '../src/html/platform-codecs.js';

type Answer = (error: Error | null, out?: Record<string, unknown>) => void;

interface Native {
  videoCodecSupport(): ReturnType<PlatformVideoCodecs['capabilities']>;
  createVideoEncoder(config: object, answer: Answer): number;
  videoEncode(id: number, frame: object, time: number, how: object): boolean;
  videoEncoderConfigure(id: number, rates: object): void;
  closeVideoEncoder(id: number): void;
  createVideoDecoder(config: object, answer: Answer): number;
  videoDecode(id: number, data: Uint8Array, time: number): boolean;
  closeVideoDecoder(id: number): void;
}

/** One codec: each frame handed over is answered once, in order. */
function line(open: (answer: Answer) => number, shut: (id: number) => void) {
  type Waiting = { resolve(out: unknown): void; reject(error: Error): void };
  let waiting: Waiting[] = [];
  let closed = false;
  const id = open((error, out) => {
    const next = waiting.shift();
    if (error) next?.reject(error);
    else next?.resolve(!out || out.dropped ? null : out);
  });
  return {
    id,
    ask<T>(send: () => boolean): Promise<T | null> {
      if (closed) return Promise.reject(new Error('the codec is closed'));
      return new Promise((resolve, reject) => {
        const mine: Waiting = {
          resolve: resolve as Waiting['resolve'],
          reject,
        };
        waiting.push(mine);
        const refuse = (error: Error): void => {
          waiting = waiting.filter((w) => w !== mine);
          reject(error);
        };
        try {
          if (!send()) refuse(new Error('the codec is closed'));
        } catch (error) {
          refuse(error as Error);
        }
      });
    },
    close(): void {
      if (closed) return;
      closed = true;
      shut(id);
      for (const w of waiting) w.reject(new Error('the codec is closed'));
      waiting = [];
    },
  };
}

export function videoToolbox(): PlatformVideoCodecs | null {
  if (process.platform !== 'darwin') return null;
  let native: Native;
  try {
    const bridge = createRequire(import.meta.url)('@windowkit/appkit') as {
      native?: Native;
    };
    native = bridge.native ?? (bridge as unknown as Native);
    if (typeof native.videoCodecSupport !== 'function') return null;
  } catch {
    return null;
  }
  const support = native.videoCodecSupport();
  return {
    name: 'VideoToolbox',
    capabilities: () => support,
    encoder(config) {
      const l = line(
        (answer) => native.createVideoEncoder(config, answer),
        (id) => native.closeVideoEncoder(id),
      );
      return {
        encode: (frame, time, how) =>
          l.ask(() => native.videoEncode(l.id, frame, time, how ?? {})),
        configure: (rates) => native.videoEncoderConfigure(l.id, rates),
        close: l.close,
      };
    },
    decoder(config) {
      const l = line(
        (answer) => native.createVideoDecoder(config, answer),
        (id) => native.closeVideoDecoder(id),
      );
      return {
        decode: (data, time) =>
          l.ask(() => native.videoDecode(l.id, data, time)),
        close: l.close,
      };
    },
  };
}
