// The platform's video codecs as WebCodecs has them: H.264 and H.265 through
// core's `videoCodecs(app)`, VideoToolbox on a Mac, for a page's
// `VideoDecoder` and `VideoEncoder`. A call's are in `./media-codecs.ts`.
//
// Core codes Annex B a frame at a time, in the order the frames went in. What
// WebCodecs asks besides is made here (`./nal.ts`): the `avc` and `hevc`
// forms, whose parameter sets are in a description beside the stream;
// pictures in the order they are shown; and an encoder's colours, written
// into the stream.
//
// Core's codecs are the app's, so they are the page process's: a worker's
// realm has none, and asks its page's process for them (`scripts/codecs.ts`).

import { h264Profile, platform, platformRow } from './platform-codecs.js';
import type { PlatformDecoder, PlatformEncoder } from './platform-codecs.js';
import {
  annexBUnits,
  holdsPicture,
  isParameterSet,
  lengthPrefixedUnits,
  readDescription,
  sequenceInfo,
  startsOver,
  toAnnexB,
  toLengthPrefixed,
  unitType,
  withColour,
  writeDescription,
} from './nal.js';
import type { NalCodec, NalColour, NalDescription } from './nal.js';

/** A colour space by WebCodecs' names. */
export interface ColourNames {
  primaries: string | null;
  transfer: string | null;
  matrix: string | null;
  fullRange: boolean;
}

/** What a page's `VideoDecoder` is configured with, for the platform. */
export interface PlatformDecoderConfig {
  codec: NalCodec;
  /** The whole codec string: `avc1.42001E`. */
  string: string;
  /** `avcC` or `hvcC`, or null for an Annex B stream. */
  description: Uint8Array | null;
  /** Each picture as it is decoded, none held for its order. */
  lowDelay: boolean;
}

/** What a page's `VideoEncoder` is configured with, for the platform. */
export interface PlatformEncoderConfig {
  codec: NalCodec;
  string: string;
  /** Annex B, or units with their lengths before them. */
  annexB: boolean;
  width: number;
  height: number;
  bitrate: number;
  framerate: number;
}

/** A picture, and the number of the chunk it was decoded from. */
export interface PlatformPictureOutput {
  format: 'I420';
  width: number;
  height: number;
  data: Uint8Array;
  layout: { offset: number; stride: number }[];
  index: number;
  colour: ColourNames | null;
}

/** A chunk, with the number of the picture it was made of, and its stream's
 *  description where that is new. */
export interface PlatformChunk {
  data: Uint8Array;
  key: boolean;
  layer: number;
  index: number;
  description?: Uint8Array;
}

/** The most pixels a decoded picture is handed on with, 8K at its widest: a
 *  picture crosses to the page as text, and one a stream made up the size of
 *  would take all of the process's memory. */
const LARGEST_PICTURE = 8192 * 4352;

// --- codec strings -----------------------------------------------------------

/** The levels H.264 has, by `level_idc`. */
const AVC_LEVELS = new Set([
  9, 10, 11, 12, 13, 20, 21, 22, 30, 31, 32, 40, 41, 42, 50, 51, 52, 60, 61, 62,
]);
/** The levels HEVC has, by `general_level_idc`. */
const HEVC_LEVELS = new Set([
  30, 60, 63, 90, 93, 120, 123, 150, 153, 156, 180, 183, 186,
]);

/** The profile a codec string names, as core names it, or null for one that
 *  names no profile core has a name for, or no level there is. */
export function platformProfile(
  codec: NalCodec,
  string: string,
): string | null {
  if (codec === 'h264') {
    const m = /^avc[13]\.([0-9a-f]{6})$/i.exec(string);
    if (!m || !AVC_LEVELS.has(parseInt(m[1].slice(4), 16))) return null;
    return h264Profile(m[1]);
  }
  // ISO/IEC 14496-15, E.3: the profile, its compatibility, the tier and
  // level, and up to six bytes of constraints
  const m =
    /^(?:hev1|hvc1)\.(\d{1,2})\.[0-9a-f]{1,8}\.[LH](\d{1,3})(?:\.[0-9a-f]{1,2}){0,6}$/i.exec(
      string,
    );
  if (!m || !HEVC_LEVELS.has(Number(m[2]))) return null;
  return Number(m[1]) === 1 ? 'main' : null;
}

/** Whether the platform decodes what a codec string names. */
export function platformDecodes(codec: NalCodec, string: string): boolean {
  const profile = platformProfile(codec, string);
  const row = platformRow(codec, 'decode');
  return !!profile && !!row?.profiles.includes(profile);
}

/** Core's encoder for a config, or null where it has none. */
function encoderFor(config: PlatformEncoderConfig): PlatformEncoder | null {
  // a size is written as blocks less a crop counted in chroma samples, two
  // of the picture's each way
  const { width, height } = config;
  if (width % 2 || height % 2) return null;
  // VideoToolbox makes an H.264 encoder of any size and then codes no frame
  // past 4096×2304, so what it takes is not what it says it takes
  if (
    config.codec === 'h264' &&
    (Math.max(width, height) > 4096 || width * height > 4096 * 2304)
  ) {
    return null;
  }
  const profile = platformProfile(config.codec, config.string);
  const row = platformRow(config.codec, 'encode');
  if (!profile || !row?.profiles.includes(profile)) return null;
  try {
    return (
      platform()?.encoder({
        codec: config.codec,
        profile,
        width,
        height,
        bitRate: config.bitrate,
        frameRate: config.framerate,
        // an encoder that holds frames back answers none until it is
        // flushed, which core's has no way to be
        realTime: true,
      }) ?? null
    );
  } catch {
    return null;
  }
}

/** Whether the platform encodes a config, which only making its encoder
 *  says: a size it does not take is refused there. */
export function platformEncodes(config: PlatformEncoderConfig): boolean {
  const encoder = encoderFor(config);
  encoder?.close();
  return encoder !== null;
}

// --- colours -----------------------------------------------------------------

/** WebCodecs' names for H.273's code points. */
const PRIMARIES: Record<number, string> = {
  1: 'bt709',
  5: 'bt470bg',
  6: 'smpte170m',
  9: 'bt2020',
  12: 'smpte432',
};
const TRANSFERS: Record<number, string> = {
  1: 'bt709',
  6: 'smpte170m',
  8: 'linear',
  13: 'iec61966-2-1',
  16: 'pq',
  18: 'hlg',
};
const MATRICES: Record<number, string> = {
  0: 'rgb',
  1: 'bt709',
  5: 'bt470bg',
  6: 'smpte170m',
  9: 'bt2020-ncl',
};
/** The code point of a name, or 2, which is unspecified. */
const pointOf = (names: Record<number, string>, name: unknown): number =>
  Number(Object.keys(names).find((k) => names[Number(k)] === name) ?? 2);

const namesOf = (c: NalColour | null | undefined): ColourNames | null =>
  c
    ? {
        primaries: PRIMARIES[c.primaries] ?? null,
        transfer: TRANSFERS[c.transfer] ?? null,
        matrix: MATRICES[c.matrix] ?? null,
        // core hands every picture over at video range, whichever it was
        // coded in
        fullRange: false,
      }
    : null;

// --- the decoder -------------------------------------------------------------

/** One of WebCodecs' video decoders over the platform's. */
export class PlatformWebVideoDecoder {
  private _decoder: PlatformDecoder | null = null;
  private _description: NalDescription | null = null;
  private _closed = false;
  private _count = 0;
  private _reorder = 0;
  private _colour: ColourNames | null = null;
  /** Pictures decoded and not yet shown, in the order they are shown. */
  private _held: { time: number; picture: PlatformPictureOutput }[] = [];

  constructor(private readonly _config: PlatformDecoderConfig) {}

  async open(): Promise<string | null> {
    const { codec, description, string } = this._config;
    if (description) {
      this._description = readDescription(codec, description);
      if (!this._description) return 'The description could not be read.';
      this._read(this._description.sets);
    }
    if (!platformDecodes(codec, string))
      return `${string} is not decoded here.`;
    try {
      this._decoder = platform()?.decoder({ codec }) ?? null;
    } catch (error) {
      return String((error as Error)?.message ?? error);
    }
    return this._decoder ? null : `${string} is not decoded here.`;
  }

  /** What the parameter sets among some units say, kept. */
  private _read(units: Uint8Array[]): void {
    const info = sequenceInfo(this._config.codec, units);
    if (!info) return;
    this._reorder = this._config.lowDelay ? 0 : info.reorder;
    this._colour = namesOf(info.colour);
  }

  /** The pictures a chunk brings out: a rejection is one that did not
   *  decode. */
  async decode(
    data: Uint8Array,
    key: boolean,
    time: number,
    index: number,
  ): Promise<PlatformPictureOutput[]> {
    const { codec } = this._config;
    const description = this._description;
    if (!this._decoder || this._closed) return [];
    let units = description
      ? lengthPrefixedUnits(data, description.lengthSize)
      : annexBUnits(data);
    if (!units || !holdsPicture(codec, units)) {
      throw new Error('The chunk holds no picture.');
    }
    const own = units.some((unit) => isParameterSet(codec, unit));
    if (own) this._read(units);
    else if (key && description) {
      // the platform's decoder is told the sets in the stream alone
      units = [
        ...description.sets.filter((unit) => isParameterSet(codec, unit)),
        ...units,
      ];
    }
    const shown = startsOver(codec, units) ? this._take(0) : [];
    const picture = await this._decoder.decode(toAnnexB(units), this._count++);
    if (this._closed) return [];
    if (picture) {
      const { width, height, planes, strides } = picture;
      if (width * height > LARGEST_PICTURE) {
        throw new Error(`A picture of ${width}×${height}.`);
      }
      const bytes = new Uint8Array(planes.reduce((n, p) => n + p.length, 0));
      let offset = 0;
      const layout = planes.map((plane, i) => {
        bytes.set(plane, offset);
        const at = { offset, stride: strides[i] };
        offset += plane.length;
        return at;
      });
      const held = {
        time,
        picture: {
          format: 'I420' as const,
          width,
          height,
          data: bytes,
          layout,
          index,
          colour: this._colour,
        },
      };
      let at = this._held.length;
      while (at > 0 && this._held[at - 1].time > time) at--;
      this._held.splice(at, 0, held);
    }
    return [...shown, ...this._take(this._reorder)];
  }

  /** The pictures next to be shown, all but as many as may yet be shown
   *  after one still to come. */
  private _take(keep: number): PlatformPictureOutput[] {
    return this._held
      .splice(0, Math.max(0, this._held.length - keep))
      .map((h) => h.picture);
  }

  async flush(): Promise<PlatformPictureOutput[]> {
    return this._closed ? [] : this._take(0);
  }

  close(): void {
    if (this._closed) return;
    this._closed = true;
    this._held = [];
    this._decoder?.close();
    this._decoder = null;
  }
}

// --- the encoder -------------------------------------------------------------

/** One of WebCodecs' video encoders over the platform's. */
export class PlatformWebVideoEncoder {
  private _encoder: PlatformEncoder | null = null;
  private _closed = false;
  private _count = 0;
  /** The description last handed over, as text to compare by. */
  private _said = '';

  constructor(private readonly _config: PlatformEncoderConfig) {}

  async open(): Promise<string | null> {
    this._encoder = encoderFor(this._config);
    return this._encoder ? null : `${this._config.string} is not encoded here.`;
  }

  /** Codes a picture of I420 at the configured size, its planes packed one
   *  after another. */
  async encode(
    picture: Uint8Array,
    key: boolean,
    index: number,
    colour: ColourNames | null,
  ): Promise<PlatformChunk[]> {
    if (!this._encoder || this._closed) return [];
    const { codec, width, height, framerate, annexB } = this._config;
    const across = (width + 1) >> 1;
    const luma = width * height;
    const chroma = across * ((height + 1) >> 1);
    const out = await this._encoder.encode(
      {
        format: 'I420',
        width,
        height,
        planes: [
          picture.subarray(0, luma),
          picture.subarray(luma, luma + chroma),
          picture.subarray(luma + chroma, luma + 2 * chroma),
        ],
        strides: [width, across, across],
      },
      // milliseconds, which its rate control counts in
      (this._count++ * 1000) / framerate,
      { key },
    );
    if (!out || this._closed) return [];
    let units = annexBUnits(out.data);
    if (codec === 'h264' && colour) {
      const points: NalColour = {
        primaries: pointOf(PRIMARIES, colour.primaries),
        transfer: pointOf(TRANSFERS, colour.transfer),
        matrix: pointOf(MATRICES, colour.matrix),
        fullRange: colour.fullRange,
      };
      units = units.map((unit) =>
        unitType(codec, unit) === 7 ? withColour(unit, points) : unit,
      );
    }
    const chunk = { key: out.key, layer: 0, index };
    if (annexB) return [{ ...chunk, data: toAnnexB(units) }];
    const sets = units.filter((unit) => isParameterSet(codec, unit));
    const data = toLengthPrefixed(units.filter((unit) => !sets.includes(unit)));
    const description = sets.length ? writeDescription(codec, sets) : null;
    if (!description || String(description) === this._said) {
      return [{ ...chunk, data }];
    }
    this._said = String(description);
    return [{ ...chunk, data, description }];
  }

  async flush(): Promise<PlatformChunk[]> {
    return [];
  }

  close(): void {
    if (this._closed) return;
    this._closed = true;
    this._encoder?.close();
    this._encoder = null;
  }
}
