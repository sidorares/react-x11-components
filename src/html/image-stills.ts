// The decoders of one frame at a time that an animated WebP and an animated
// PNG are drawn with (`webp.ts`, `apng.ts`): image-in-browser's, loaded the
// first time one arrives, since evaluating it takes some 140 ms that a
// document with none should not pay. A module of its own, so that the script
// host's `ImageDecoder` (`scripts/image-decoding.ts`) reaches them without
// reaching the document's resource store.

import type { DecodePng } from './apng.js';
import type { DecodeStill } from './webp.js';
import { p3ToSrgb, pngColourSpace } from './png-colour.js';

let stills: Promise<DecodeStill> | null = null;

/** image-in-browser's WebP decoder, for one frame at a time (`stillOf`):
 *  straight RGBA, or null for a frame that does not decode. */
export function webpStills(): Promise<DecodeStill> {
  stills ??= import('image-in-browser/lib/src/formats/webp-decoder.js').then(
    ({ WebPDecoder }) =>
      (bytes: Uint8Array) => {
        try {
          const decoded = new WebPDecoder().decode({ bytes, frameIndex: 0 });
          if (!decoded) return null;
          const { width, height } = decoded;
          // order 0 is ChannelOrder.rgba
          const data = decoded.getBytes({ order: 0 });
          return data.length === width * height * 4
            ? { width, height, data }
            : null;
        } catch {
          return null;
        }
      },
  );
  return stills;
}

let pngs: Promise<DecodePng> | null = null;

/** image-in-browser's PNG decoder, for one frame of an animated PNG at a
 *  time (`apng.ts`): straight RGBA, or null for a frame that does not
 *  decode. A frame of a palette, of grey or of 16 bits is converted to
 *  8-bit RGBA, its palette's transparency kept. */
export function pngStills(): Promise<DecodePng> {
  pngs ??= import('image-in-browser/lib/src/formats/png-decoder.js').then(
    ({ PngDecoder }) =>
      (bytes: Uint8Array) => {
        try {
          const decoded = new PngDecoder().decode({ bytes });
          if (!decoded) return null;
          // format 3 is Format.uint8; order 0 is ChannelOrder.rgba
          const rgba =
            decoded.format === 3 &&
            decoded.numChannels === 4 &&
            !decoded.hasPalette
              ? decoded
              : decoded.convert({ format: 3, numChannels: 4, alpha: 255 });
          const { width, height } = rgba;
          const data = rgba.getBytes({ order: 0 });
          if (data.length !== width * height * 4) return null;
          // a frame is in the space the file's `cICP` names, which every
          // frame's still carries (`stillOf`)
          if (pngColourSpace(bytes)) p3ToSrgb(data);
          return { width, height, data };
        } catch {
          return null;
        }
      },
  );
  return pngs;
}
