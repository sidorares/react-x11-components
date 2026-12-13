// Media Capabilities, as a page's scripts and its workers see them:
// `navigator.mediaCapabilities`, `decodingInfo()` and `encodingInfo()`.
//
// **This function is source text**, as `installDom` is (`dom.ts`): the
// engine hands it to the context through `Function.prototype.toString()`, so
// it closes over nothing, and `installDom` calls it with what it asks the
// rest of the realm by.
//
// **What is supported is asked of what plays and codes here**, never made
// up: a file of what `canPlayType` says, a media source of what
// `MediaSource.isTypeSupported` says, a call of the codecs a peer
// connection offers. A recording is unsupported, since nothing here
// records, and so is an encrypted stream, since nothing here holds a key
// system: `keySystemAccess` is null whatever the page asks.

/** What `installDom` hands this. */
export interface MediaCapabilitiesDeps {
  DOMException: unknown;
  /** Whether the realm is a secure context. */
  secure(): boolean;
  /** `canPlayType`'s answer for a type, as a media element has it. */
  canPlay(type: string): string;
  /** `MediaSource.isTypeSupported`, where this realm has a `MediaSource`. */
  mediaSource(type: string): boolean;
  /** The MIME types of the codecs a peer connection receives, or sends, of
   *  a kind: none where this realm makes no peer connection. */
  rtc(kind: 'audio' | 'video', side: 'receiver' | 'sender'): string[];
}

/** What `installDom` has of this. */
export interface MediaCapabilitiesInternals {
  MediaCapabilities: unknown;
  /** The one `MediaCapabilities` of a navigator. */
  make(): unknown;
}

export function installMediaCapabilities(
  deps: MediaCapabilitiesDeps,
): MediaCapabilitiesInternals {
  'use strict';
  type Any = any;
  const D: Any = deps;
  const DOMException: Any = D.DOMException;
  const P: Any = Promise;
  const isObject = (v: Any): boolean =>
    v !== null && (typeof v === 'object' || typeof v === 'function');

  const fail = (method: string, why: string): Any =>
    new TypeError(
      `Failed to execute '${method}' on 'MediaCapabilities': ${why}`,
    );
  const dictionary = (v: Any, method: string, type: string): Any => {
    if (v === undefined || v === null) return {};
    if (!isObject(v)) {
      throw fail(method, `The provided value is not of type '${type}'.`);
    }
    return v;
  };
  const enumOf = (
    v: Any,
    allowed: string[],
    method: string,
    member: string,
  ): string => {
    const text = String(v);
    if (!allowed.includes(text)) {
      throw fail(
        method,
        `The provided value '${text}' is not a valid enum value of type ${member}.`,
      );
    }
    return text;
  };
  const required = (method: string, member: string, type: string): Any =>
    fail(
      method,
      `Failed to read the '${member}' property from '${type}': Required member is undefined.`,
    );

  // --- MIME types (MIME Sniffing 4.4, and Media Capabilities 2.1) ------------

  const TOKEN = "[!#$%&'*+\\-.^_`|~0-9A-Za-z]+";
  const VALID = new RegExp(
    `^(${TOKEN})/(${TOKEN})((?:[ \\t]*;[ \\t]*${TOKEN}=(?:${TOKEN}|"(?:[^"\\\\]|\\\\.)*"))*)[ \\t]*$`,
  );
  const PARAMETER = new RegExp(
    `;[ \\t]*(${TOKEN})=(${TOKEN}|"(?:[^"\\\\]|\\\\.)*")`,
    'g',
  );
  /** A valid MIME type string taken apart, or null for one that is not. */
  const parseMime = (
    text: string,
  ): { type: string; subtype: string; params: [string, string][] } | null => {
    const m = VALID.exec(text.trim());
    if (!m) return null;
    const params: [string, string][] = [];
    for (const p of m[3].matchAll(PARAMETER)) {
      let value = p[2];
      if (value.startsWith('"')) {
        value = value.slice(1, -1).replace(/\\(.)/g, '$1');
      }
      params.push([p[1].toLowerCase(), value]);
    }
    return {
      type: m[1].toLowerCase(),
      subtype: m[2].toLowerCase(),
      params,
    };
  };
  const VIDEO_CODEC =
    /^(vp8|vp9|vp0[89]\..+|av01\..+|avc[13](\..+)?|hev1\..+|hvc1\..+|dv[ha][1ev]\..+|theora|mp4v\..+)$/i;
  const AUDIO_CODEC =
    /^(opus|vorbis|flac|mp3|mp4a(\..+)?|alac|ulaw|alaw|pcm[-\w]*|ac-3|ec-3|aac|speex|1)$/i;
  /** Containers that hold one codec and so need no `codecs`. */
  const SINGLE = new Set([
    'audio/mp3',
    'audio/mpeg',
    'audio/flac',
    'audio/x-flac',
    'audio/aac',
    'audio/wav',
    'audio/x-wav',
    'audio/wave',
  ]);
  /** Containers of more than one codec, which have to say which. */
  const CONTAINERS = new Set([
    'webm',
    'mp4',
    'ogg',
    'x-matroska',
    'matroska',
    '3gpp',
    'quicktime',
  ]);

  /** Media Capabilities 2.1.4–2.1.6: whether a configuration's content type
   *  is a valid MIME type of the kind, a single codec of it. A call's types
   *  are RTP's, which carry what parameters they will. */
  const checkMime = (
    text: string,
    kind: 'audio' | 'video',
    rtp: boolean,
    method: string,
  ): Any => {
    const mime = parseMime(text);
    if (!mime) throw fail(method, `'${text}' is not a valid MIME type.`);
    const top = mime.type;
    if (top !== kind && top !== 'application') {
      throw fail(method, `'${text}' is not an ${kind} type.`);
    }
    if (rtp && top === kind && !CONTAINERS.has(mime.subtype)) return mime;
    if (mime.params.length > 1) {
      throw fail(method, `'${text}' has more than one parameter.`);
    }
    const codecs = mime.params[0];
    if (codecs && codecs[0] !== 'codecs') {
      throw fail(method, `'${text}' has a parameter that is not codecs.`);
    }
    if (!codecs) {
      if (SINGLE.has(`${top}/${mime.subtype}`)) return mime;
      if (CONTAINERS.has(mime.subtype) || top === 'application') {
        throw fail(method, `'${text}' does not say its codec.`);
      }
      return mime;
    }
    const list = codecs[1].split(',').map((c) => c.trim());
    if (list.length !== 1 || !list[0]) {
      throw fail(method, `'${text}' names more than one codec.`);
    }
    const other = kind === 'video' ? AUDIO_CODEC : VIDEO_CODEC;
    if (other.test(list[0])) {
      throw fail(method, `'${text}' names a codec of the other kind.`);
    }
    return mime;
  };

  // --- configurations (Media Capabilities 2.1) -------------------------------

  const HDR = ['smpteSt2086', 'smpteSt2094-10', 'smpteSt2094-40'];
  const GAMUTS = ['srgb', 'p3', 'rec2020'];
  const TRANSFERS = ['srgb', 'pq', 'hlg'];
  const REQUIREMENTS = ['required', 'optional', 'not-allowed'];

  /** A `VideoConfiguration` read, its members in their order. */
  const videoConfig = (v: Any, method: string, rtp: boolean): Any => {
    const type = 'VideoConfiguration';
    const d = dictionary(v, method, type);
    if (d.bitrate === undefined) throw required(method, 'bitrate', type);
    const bitrate = Number(d.bitrate);
    const colorGamut =
      d.colorGamut === undefined
        ? undefined
        : enumOf(d.colorGamut, GAMUTS, method, 'ColorGamut');
    if (d.contentType === undefined) {
      throw required(method, 'contentType', type);
    }
    const contentType = String(d.contentType);
    if (d.framerate === undefined) throw required(method, 'framerate', type);
    const framerate = Number(d.framerate);
    if (!Number.isFinite(framerate)) {
      throw fail(method, 'The framerate is not a finite number.');
    }
    const hasAlphaChannel =
      d.hasAlphaChannel === undefined ? undefined : !!d.hasAlphaChannel;
    const hdrMetadataType =
      d.hdrMetadataType === undefined
        ? undefined
        : enumOf(d.hdrMetadataType, HDR, method, 'HdrMetadataType');
    if (d.height === undefined) throw required(method, 'height', type);
    const height = Number(d.height);
    const scalabilityMode =
      d.scalabilityMode === undefined ? undefined : String(d.scalabilityMode);
    const spatialScalability =
      d.spatialScalability === undefined ? undefined : !!d.spatialScalability;
    const transferFunction =
      d.transferFunction === undefined
        ? undefined
        : enumOf(d.transferFunction, TRANSFERS, method, 'TransferFunction');
    if (d.width === undefined) throw required(method, 'width', type);
    const width = Number(d.width);
    if (!(framerate > 0)) {
      throw fail(method, 'The framerate is not more than zero.');
    }
    const mime = checkMime(contentType, 'video', rtp, method);
    return {
      contentType,
      mime,
      width,
      height,
      bitrate,
      framerate,
      hasAlphaChannel,
      hdrMetadataType,
      colorGamut,
      transferFunction,
      scalabilityMode,
      spatialScalability,
    };
  };

  /** An `AudioConfiguration` read, its members in their order. */
  const audioConfig = (v: Any, method: string, rtp: boolean): Any => {
    const type = 'AudioConfiguration';
    const d = dictionary(v, method, type);
    const bitrate = d.bitrate === undefined ? undefined : Number(d.bitrate);
    const channels = d.channels === undefined ? undefined : String(d.channels);
    if (d.contentType === undefined) {
      throw required(method, 'contentType', type);
    }
    const contentType = String(d.contentType);
    const samplerate =
      d.samplerate === undefined ? undefined : Number(d.samplerate);
    const spatialRendering =
      d.spatialRendering === undefined ? undefined : !!d.spatialRendering;
    const mime = checkMime(contentType, 'audio', rtp, method);
    return {
      contentType,
      mime,
      bitrate,
      channels,
      samplerate,
      spatialRendering,
    };
  };

  /** A `KeySystemTrackConfiguration` read. */
  const trackConfig = (v: Any, method: string): Any => {
    const d = dictionary(v, method, 'KeySystemTrackConfiguration');
    return {
      encryptionScheme:
        d.encryptionScheme === undefined || d.encryptionScheme === null
          ? null
          : String(d.encryptionScheme),
      robustness: d.robustness === undefined ? '' : String(d.robustness),
    };
  };

  /** A `MediaCapabilitiesKeySystemConfiguration` read, its members in their
   *  order. */
  const keySystemConfig = (v: Any, method: string): Any => {
    const type = 'MediaCapabilitiesKeySystemConfiguration';
    const d = dictionary(v, method, type);
    const audio =
      d.audio === undefined ? undefined : trackConfig(d.audio, method);
    const distinctiveIdentifier =
      d.distinctiveIdentifier === undefined
        ? 'optional'
        : enumOf(
            d.distinctiveIdentifier,
            REQUIREMENTS,
            method,
            'MediaKeysRequirement',
          );
    const initDataType =
      d.initDataType === undefined ? '' : String(d.initDataType);
    if (d.keySystem === undefined) throw required(method, 'keySystem', type);
    const keySystem = String(d.keySystem);
    const persistentState =
      d.persistentState === undefined
        ? 'optional'
        : enumOf(
            d.persistentState,
            REQUIREMENTS,
            method,
            'MediaKeysRequirement',
          );
    let sessionTypes: string[] | undefined;
    if (d.sessionTypes !== undefined) {
      const s = d.sessionTypes;
      if (!isObject(s) || typeof s[Symbol.iterator] !== 'function') {
        throw fail(method, 'sessionTypes is not a sequence.');
      }
      sessionTypes = Array.from(s as Iterable<unknown>, (t) => String(t));
    }
    const video =
      d.video === undefined ? undefined : trackConfig(d.video, method);
    return {
      keySystem,
      initDataType,
      distinctiveIdentifier,
      persistentState,
      sessionTypes,
      audio,
      video,
    };
  };

  /** Media Capabilities 2.1.1–2.1.3: a configuration read and checked, its
   *  members in their order. */
  const mediaConfig = (v: Any, method: string, decoding: boolean): Any => {
    const type = decoding
      ? 'MediaDecodingConfiguration'
      : 'MediaEncodingConfiguration';
    const d = dictionary(v, method, type);
    // the type first, since what is valid of the rest turns on it
    const rawType = d.type;
    const audioIn = d.audio;
    const videoIn = d.video;
    const keyIn = decoding ? d.keySystemConfiguration : undefined;
    if (rawType === undefined) throw required(method, 'type', type);
    const kind = enumOf(
      rawType,
      decoding ? ['file', 'media-source', 'webrtc'] : ['record', 'webrtc'],
      method,
      decoding ? 'MediaDecodingType' : 'MediaEncodingType',
    );
    const rtp = kind === 'webrtc';
    const audio =
      audioIn === undefined ? undefined : audioConfig(audioIn, method, rtp);
    const keySystemConfiguration =
      keyIn === undefined ? undefined : keySystemConfig(keyIn, method);
    const video =
      videoIn === undefined ? undefined : videoConfig(videoIn, method, rtp);
    if (!audio && !video) {
      throw fail(method, 'The configuration has no audio and no video.');
    }
    if (video && (rtp || !decoding)) {
      // HDR is a file's and a media source's alone
      if (video.hdrMetadataType || video.colorGamut || video.transferFunction) {
        throw fail(method, 'HDR members are not for this type.');
      }
    }
    if (video && !rtp && video.scalabilityMode !== undefined) {
      throw fail(method, 'scalabilityMode is for webrtc alone.');
    }
    if (keySystemConfiguration) {
      if (rtp) throw fail(method, 'A call has no key system.');
      if (keySystemConfiguration.audio && !audio) {
        throw fail(method, 'A key system audio configuration with no audio.');
      }
      if (keySystemConfiguration.video && !video) {
        throw fail(method, 'A key system video configuration with no video.');
      }
    }
    return { type: kind, audio, video, keySystemConfiguration };
  };

  // --- what is supported ---------------------------------------------------

  /** VP9's colour fields (VP9 codec ISOBMFF binding, 2.1), defaulted. */
  const vp9Colour = (codec: string): { cp: number; tc: number } | null => {
    const m =
      /^vp09\.\d\d\.\d\d\.\d\d(?:\.(\d\d)(?:\.(\d\d)(?:\.(\d\d))?)?)?/i.exec(
        codec,
      );
    if (!m) return null;
    return { cp: m[2] ? Number(m[2]) : 1, tc: m[3] ? Number(m[3]) : 1 };
  };
  /** Whether what a video configuration says of its colours fits what its
   *  codec string says: a VP9 string that says nothing is BT.709. */
  const coloursFit = (video: Any): boolean => {
    const codec = video.mime.params[0]?.[1] ?? '';
    const colour = vp9Colour(codec);
    if (!colour) return true;
    const gamut: Record<string, number[]> = {
      srgb: [1],
      p3: [11, 12],
      rec2020: [9],
    };
    const transfer: Record<string, number[]> = {
      srgb: [1, 13],
      pq: [16],
      hlg: [18],
    };
    if (video.colorGamut && !gamut[video.colorGamut].includes(colour.cp)) {
      return false;
    }
    if (
      video.transferFunction &&
      !transfer[video.transferFunction].includes(colour.tc)
    ) {
      return false;
    }
    return true;
  };

  const rtpType = (mime: Any): string => `${mime.type}/${mime.subtype}`;
  /** Whether a call sends or receives a track of a content type: its type
   *  among the codecs a peer connection offers. */
  const rtcHas = (
    kind: 'audio' | 'video',
    mime: Any,
    side: 'receiver' | 'sender',
  ): boolean => {
    if (CONTAINERS.has(mime.subtype)) return false;
    const wanted = rtpType(mime);
    return D.rtc(kind, side).some(
      (m: string) => String(m).toLowerCase() === wanted,
    );
  };

  const playable = (kind: string, track: Any): boolean => {
    if (kind === 'media-source')
      return D.mediaSource(track.contentType) === true;
    return D.canPlay(track.contentType) !== '';
  };

  /** The info a configuration comes to (Media Capabilities 2.3). */
  const infoOf = (config: Any, decoding: boolean): Any => {
    const side = decoding ? 'receiver' : 'sender';
    const has = (kind: 'audio' | 'video'): boolean => {
      const track = config[kind];
      if (!track) return true;
      if (config.type === 'webrtc') return rtcHas(kind, track.mime, side);
      // nothing here records
      if (config.type === 'record') return false;
      if (kind === 'video' && !coloursFit(track)) return false;
      return playable(config.type, track);
    };
    // an encrypted stream is decoded by a key system, and nothing here
    // holds one
    const supported =
      !config.keySystemConfiguration && has('audio') && has('video');
    const info: Any = {
      supported,
      smooth: supported,
      // what plays here is decoded in software, but sound is cheap
      powerEfficient: supported && !config.video,
    };
    if (decoding) info.keySystemAccess = null;
    return info;
  };

  class MediaCapabilities {
    constructor() {
      throw new TypeError('Illegal constructor');
    }
    decodingInfo(configuration: Any): Promise<Any> {
      const method = 'decodingInfo';
      if (!(this instanceof MediaCapabilities)) {
        return P.reject(new TypeError('Illegal invocation'));
      }
      let config: Any;
      try {
        if (arguments.length < 1) {
          throw fail(method, '1 argument required, but only 0 present.');
        }
        config = mediaConfig(configuration, method, true);
      } catch (error) {
        return P.reject(error);
      }
      if (config.keySystemConfiguration && !D.secure()) {
        return P.reject(
          new DOMException(
            'A key system configuration needs a secure context.',
            'SecurityError',
          ),
        );
      }
      return P.resolve().then(() => infoOf(config, true));
    }
    encodingInfo(configuration: Any): Promise<Any> {
      const method = 'encodingInfo';
      if (!(this instanceof MediaCapabilities)) {
        return P.reject(new TypeError('Illegal invocation'));
      }
      let config: Any;
      try {
        if (arguments.length < 1) {
          throw fail(method, '1 argument required, but only 0 present.');
        }
        config = mediaConfig(configuration, method, false);
      } catch (error) {
        return P.reject(error);
      }
      return P.resolve().then(() => infoOf(config, false));
    }
  }
  for (const key of ['decodingInfo', 'encodingInfo']) {
    const d = Object.getOwnPropertyDescriptor(
      MediaCapabilities.prototype,
      key,
    )!;
    Object.defineProperty(MediaCapabilities.prototype, key, {
      ...d,
      enumerable: true,
    });
  }
  Object.defineProperty(MediaCapabilities.prototype, Symbol.toStringTag, {
    value: 'MediaCapabilities',
    configurable: true,
  });
  const make = (): Any => Object.create(MediaCapabilities.prototype);
  return { MediaCapabilities, make };
}
