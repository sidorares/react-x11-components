// A WebM file written as it is recorded (Matroska, RFC 9559, and WebM's
// subset of it), for `MediaRecorder` (`scripts/recorders.ts`): its header
// once every track says what it is, then clusters of simple blocks, each a
// frame's bytes at a time on a millisecond clock. The segment and each
// cluster have an unknown size, as a live recording's do, so what has been
// written is never written again: each part a recorder hands a page follows
// the one before it, and together they are the file.

/** A track the file holds: its number in the file, from 1. */
export interface WebmTrack {
  number: number;
  kind: 'video' | 'audio';
  /** Matroska's codec id: `V_VP8`, `V_VP9`, `A_OPUS`. */
  codec: string;
  width?: number;
  height?: number;
  sampleRate?: number;
  channels?: number;
  /** What the codec needs said before its first frame: an `OpusHead`. */
  codecPrivate?: Uint8Array;
}

/** An element's id and its body, its size written before it. */
function element(
  id: number,
  body: Uint8Array | readonly Uint8Array[],
): Uint8Array {
  const parts = body instanceof Uint8Array ? [body] : body;
  let length = 0;
  for (const part of parts) length += part.length;
  const head = idBytes(id);
  const size = sizeBytes(length);
  const out = new Uint8Array(head.length + size.length + length);
  out.set(head, 0);
  out.set(size, head.length);
  let at = head.length + size.length;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** An element whose size is unknown, as a live segment's and cluster's
 *  are: its id and the size of all ones. */
function openElement(id: number): Uint8Array {
  const head = idBytes(id);
  const out = new Uint8Array(head.length + 8);
  out.set(head, 0);
  out.set([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], head.length);
  return out;
}

/** An id's bytes: its marker bit is in it already. */
function idBytes(id: number): Uint8Array {
  const out: number[] = [];
  for (let v = id; v > 0; v = Math.floor(v / 256)) out.unshift(v & 0xff);
  return Uint8Array.from(out);
}

/** A size as a variable-length integer, in the fewest bytes, short of the
 *  value of all ones each length keeps for an unknown size. */
function sizeBytes(size: number): Uint8Array {
  for (let length = 1; length <= 8; length++) {
    if (size < 2 ** (7 * length) - 1) {
      const out = new Uint8Array(length);
      let v = size;
      for (let i = length - 1; i >= 0; i--) {
        out[i] = v % 256;
        v = Math.floor(v / 256);
      }
      out[0] |= 0x80 >> (length - 1);
      return out;
    }
  }
  throw new RangeError('An element too large to write.');
}

function uint(id: number, value: number): Uint8Array {
  const bytes: number[] = [];
  let v = Math.max(0, Math.floor(value));
  do {
    bytes.unshift(v % 256);
    v = Math.floor(v / 256);
  } while (v > 0);
  return element(id, Uint8Array.from(bytes));
}

function float(id: number, value: number): Uint8Array {
  const body = new Uint8Array(8);
  new DataView(body.buffer).setFloat64(0, value);
  return element(id, body);
}

function string(id: number, value: string): Uint8Array {
  return element(id, ascii(value));
}

/** The EBML header, and the segment opened with its info and its tracks. */
export function webmHeader(tracks: readonly WebmTrack[]): Uint8Array {
  const ebml = element(0x1a45dfa3, [
    uint(0x4286, 1), // EBMLVersion
    uint(0x42f7, 1), // EBMLReadVersion
    uint(0x42f2, 4), // EBMLMaxIDLength
    uint(0x42f3, 8), // EBMLMaxSizeLength
    string(0x4282, 'webm'), // DocType
    uint(0x4287, 4), // DocTypeVersion
    uint(0x4285, 2), // DocTypeReadVersion
  ]);
  const info = element(0x1549a966, [
    uint(0x2ad7b1, 1_000_000), // TimestampScale: a millisecond
    string(0x4d80, 'react-x11'), // MuxingApp
    string(0x5741, 'react-x11'), // WritingApp
  ]);
  const entries = tracks.map((track) => {
    const parts: Uint8Array[] = [
      uint(0xd7, track.number), // TrackNumber
      uint(0x73c5, track.number), // TrackUID
      uint(0x83, track.kind === 'video' ? 1 : 2), // TrackType
      string(0x86, track.codec), // CodecID
    ];
    if (track.codecPrivate) parts.push(element(0x63a2, track.codecPrivate));
    if (track.kind === 'video') {
      parts.push(
        element(0xe0, [
          uint(0xb0, track.width ?? 0), // PixelWidth
          uint(0xba, track.height ?? 0), // PixelHeight
        ]),
      );
    } else {
      parts.push(
        element(0xe1, [
          float(0xb5, track.sampleRate ?? 48000), // SamplingFrequency
          uint(0x9f, track.channels ?? 1), // Channels
        ]),
      );
    }
    return element(0xae, parts); // TrackEntry
  });
  const segment = openElement(0x18538067);
  const trackList = element(0x1654ae6b, entries);
  return concat([ebml, segment, info, trackList]);
}

/** A cluster opened at a time, in milliseconds. */
export function webmCluster(time: number): Uint8Array {
  return concat([openElement(0x1f43b675), uint(0xe7, time)]);
}

/** A frame of a track, `offset` milliseconds into its cluster, which a
 *  simple block holds as a signed 16-bit number. */
export function webmBlock(
  track: number,
  offset: number,
  key: boolean,
  data: Uint8Array,
): Uint8Array {
  const head = new Uint8Array(4);
  head[0] = 0x80 | track;
  new DataView(head.buffer).setInt16(1, offset);
  head[3] = key ? 0x80 : 0;
  return element(0xa3, [head, data]);
}

/** An `OpusHead` (RFC 7845, 5.1): what Matroska's `A_OPUS` codec private
 *  is, for a stream of `channels` at a rate it was recorded at. */
export function opusHead(channels: number, inputRate: number): Uint8Array {
  const out = new Uint8Array(19);
  out.set(ascii('OpusHead'), 0);
  const view = new DataView(out.buffer);
  out[8] = 1; // version
  out[9] = channels;
  view.setUint16(10, 312, true); // pre-skip, libopus's at 48 kHz
  view.setUint32(12, inputRate, true);
  view.setInt16(16, 0, true); // output gain
  out[18] = 0; // channel mapping family
  return out;
}

/** A string of ASCII as bytes: every name this writes is one. */
function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0x7f;
  return out;
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
