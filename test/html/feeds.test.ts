// A page's `MediaSource` of H.264 and AAC on its way to the platform's
// player: read as the page appends it (`fmp4.ts`), kept as MSE's track
// buffers and cut into the segments of a playlist the player reloads
// (`feeds.ts`), and served over loopback (`loopback.ts`). The bytes of each
// sample are the point, as for a clip (`clips.test.ts`): nothing is decoded,
// so what the player is handed has to be what the page appended.
import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { Element } from 'domhandler';
import {
  act,
  cleanup,
  createMockApp,
  fakeMediaPlayers,
  renderX11,
} from 'react-x11/test';

import { Html, useHtmlHandle } from '../../src/html/index.js';
import type { HtmlHandle } from '../../src/html/index.js';
import { canPlayMedia } from '../../src/html/network.js';
import { preloadHtmlScripts, useScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type { ScriptsOptions } from '../../src/html/scripts/runner.js';
import { findById, h } from './harness.js';

import {
  Fmp4Reader,
  initSegment,
  mediaSegment,
  readInit,
} from '../../src/html/scripts/fmp4.js';
import type { Fmp4Item, Fmp4Sample } from '../../src/html/scripts/fmp4.js';
import { Feeds, feedTakes, TARGET } from '../../src/html/scripts/feeds.js';
import { MpegAudioReader } from '../../src/html/scripts/mpeg-audio.js';
import { decryptSample } from '../../src/html/scripts/cenc.js';
import type { AppendParams, FeedReply } from '../../src/html/scripts/feeds.js';
import {
  audioSamples,
  fmp4Fragment,
  fmp4Init,
  fmp4Segment,
  join,
  psshOf,
  videoSamples,
} from '../fmp4-fixture.js';
import type { FixtureCrypt } from '../fmp4-fixture.js';
import { mulberry32 } from '../mulberry32.js';

await preloadHtmlScripts();

afterEach(cleanup);

/** A test of a page's scripts, which run only where the engine is
 *  contained (`SCRIPTS_CONTAINED`). */
const scriptedTest = SCRIPTS_CONTAINED ? test : test.skip;

/** YouTube's video: 15360 ticks a second, 30 frames, its first a frame in
 *  by its edit list, a key frame every 151 frames (some five seconds). */
const FRAME = 512;
const GOP = 151;
const VIDEO = {
  kind: 'video' as const,
  timescale: 15360,
  width: 640,
  height: 360,
  shift: FRAME,
};
/** And its audio: AAC's frames of 1024 at 44.1 kHz. */
const AUDIO = { kind: 'audio' as const, timescale: 44100 };
const AAC = 1024;

/** The video's `k`th segment: a GOP. */
const videoSegment = (k: number) =>
  fmp4Segment(k + 1, k * GOP * FRAME, videoSamples(k * GOP, GOP, FRAME, GOP));
/** The audio's `k`th segment: `count` frames, ten seconds where none said. */
const audioSegment = (k: number, count = 431) =>
  fmp4Segment(k + 1, k * count * AAC, audioSamples(k * count, count, AAC));

function read(bytes: Uint8Array, chunk = bytes.length) {
  const reader = new Fmp4Reader();
  const items: Fmp4Item[] = [];
  for (let at = 0; at < bytes.length; at += chunk) {
    items.push(...reader.push(bytes.subarray(at, at + chunk)));
  }
  const samples = items.flatMap((i) => ('sample' in i ? [i.sample] : []));
  return { reader, items, samples };
}

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

/** Ranges, as a page reads them, to a microsecond. */
function sameRanges(actual: [number, number][], expected: [number, number][]) {
  const round = (r: [number, number][]) =>
    r.map(([a, b]) => [Math.round(a * 1e6), Math.round(b * 1e6)]);
  assert.deepEqual(round(actual), round(expected));
}
const said = (s: Fmp4Sample) => [s.dts, s.pts, s.duration, s.sync, hex(s.data)];

test("an init segment says each track's codec, size, timescale and where its edit list starts it", () => {
  const video = readInit(
    fmp4Init({ ...VIDEO, duration: 634_567 }).subarray(24),
  );
  assert.ok(video);
  assert.equal(video.tracks.length, 1);
  const [v] = video.tracks;
  assert.deepEqual(
    [v.id, v.kind, v.format, v.codec, v.width, v.height, v.timescale, v.shift],
    [1, 'video', 'avc1', 'avc1.4d401f', 640, 360, 15360, FRAME],
  );
  // an empty edit ahead of it starts it that much later
  const late = readInit(fmp4Init({ ...VIDEO, delay: 7680 }).subarray(24))!;
  assert.equal(late.tracks[0].shift, FRAME - 7680);
  // `mehd`, in the movie's ticks
  assert.equal(video.duration, 634_567 / 15360);
  const [a] = readInit(fmp4Init(AUDIO).subarray(24))!.tracks;
  assert.deepEqual(
    [a.kind, a.format, a.codec, a.timescale, a.shift],
    ['audio', 'mp4a', 'mp4a.40.2', 44100, 0],
  );
});

test('samples come as their last byte arrives, wherever the stream is cut', () => {
  const bytes = join([fmp4Init(VIDEO), videoSegment(0), videoSegment(1)]);
  const whole = read(bytes);
  assert.equal(whole.reader.failed, null);
  assert.equal(whole.samples.length, 2 * GOP);
  // a fetch hands a page whatever arrived, as YouTube appends a segment in
  // pieces of ten kilobytes: in a box's head, its body, or a sample
  const random = mulberry32(7);
  for (let round = 0; round < 40; round += 1) {
    const reader = new Fmp4Reader();
    const samples: Fmp4Sample[] = [];
    for (let at = 0; at < bytes.length;) {
      const n = 1 + Math.floor(random() * (round < 20 ? 40 : 4000));
      for (const item of reader.push(bytes.subarray(at, at + n))) {
        if ('sample' in item) samples.push(item.sample);
      }
      at += n;
    }
    assert.equal(reader.failed, null, `round ${round}`);
    assert.deepEqual(
      samples.map(said),
      whole.samples.map(said),
      `round ${round}`,
    );
  }
  // and a sample is out as soon as its own bytes are, before the rest of
  // its `mdat`
  const init = fmp4Init(VIDEO);
  const segment = videoSegment(0);
  const reader = new Fmp4Reader();
  reader.push(init);
  const mdat =
    segment.length -
    videoSamples(0, GOP, FRAME, GOP).reduce((n, s) => n + s.data.length, 0);
  const firstTwo = 24 + 25;
  const out = reader.push(segment.subarray(0, mdat + firstTwo));
  assert.equal(out.length, 2);
});

test("a frame's times are its decode less the edit list's start, and its presentation its composition offset more", () => {
  const { samples } = read(join([fmp4Init(VIDEO), videoSegment(0)]));
  // I P B B: decode 0, 1, 2, 3 frames; shown 1, 4, 2, 3 frames; all a frame
  // earlier for the edit list
  assert.deepEqual(
    samples.slice(0, 4).map((s) => [s.dts / FRAME, s.pts / FRAME, s.sync]),
    [
      [-1, 0, true],
      [0, 3, false],
      [1, 1, false],
      [2, 2, false],
    ],
  );
  // the GOP's presentations are each frame once, from 0
  const shown = samples.map((s) => s.pts / FRAME).sort((x, y) => x - y);
  assert.deepEqual(
    shown,
    Array.from({ length: GOP }, (_, i) => i),
  );
});

test('a fragment with no tfdt goes on from where the last ended', () => {
  const segment = videoSegment(1);
  // the same fragment, its `tfdt` made a `free` box nobody reads
  const at = Buffer.from(segment).indexOf('tfdt');
  const bare = segment.slice();
  bare.set([0x66, 0x72, 0x65, 0x65], at);
  const { samples } = read(join([fmp4Init(VIDEO), videoSegment(0), bare]));
  assert.equal(samples[GOP].dts, GOP * FRAME - FRAME);
});

test("what follows a segment that is no box's head fails the stream, where a box nobody reads is passed over", () => {
  const box = (type: string) =>
    new Uint8Array([0, 0, 0, 12, ...Buffer.from(type), 1, 2, 3, 4]);
  const whole = [fmp4Init(VIDEO), videoSegment(0)];
  const over = read(join([...whole, box('emsg'), box('prft')]));
  assert.equal(over.reader.failed, null);
  const { reader, samples } = read(
    join([...whole, box('\u0001\u0002\u0003a')]),
  );
  assert.equal(samples.length, GOP);
  assert.equal(reader.failed, 'a box of no known type');
});

test('what no stream is fails it, and says why', () => {
  assert.match(
    read(videoSegment(0)).reader.failed ?? '',
    /media segment before an initialization segment/,
  );
  const segment = videoSegment(0);
  // a sample larger than its `mdat` has room for
  const short = join([
    fmp4Init(VIDEO),
    segment.subarray(0, segment.length - 30),
  ]);
  const view = new DataView(short.buffer, short.byteOffset);
  const mdatAt = Buffer.from(short).lastIndexOf('mdat') - 4;
  view.setUint32(mdatAt, short.length - mdatAt);
  assert.match(
    read(short).reader.failed ?? '',
    /past the end of its media data/,
  );
});

test("a segment of the player's reads back as the frames it was cut from, offsets less than nothing included", () => {
  const track = readInit(fmp4Init(VIDEO).subarray(24))!.tracks[0];
  const init = initSegment(track);
  const again = readInit(init.subarray(Buffer.from(init).indexOf('moov') - 4));
  assert.equal(again?.tracks[0].codec, 'avc1.4d401f');
  assert.equal(again?.tracks[0].shift, 0, 'no edit list of its own');
  const samples = [
    { duration: 512, cto: 0, sync: true, data: new Uint8Array([1, 2, 3]) },
    { duration: 512, cto: 1024, sync: false, data: new Uint8Array([4, 5]) },
    { duration: 512, cto: -512, sync: false, data: new Uint8Array([6]) },
  ];
  const { samples: back, reader } = read(
    join([init, ...mediaSegment(4, 2 ** 33, samples)]),
  );
  assert.equal(reader.failed, null);
  assert.deepEqual(
    back.map((s) => [s.dts - 2 ** 33, s.pts - 2 ** 33, s.sync, [...s.data]]),
    [
      [0, 0, true, [1, 2, 3]],
      [512, 1536, false, [4, 5]],
      [1024, 512, false, [6]],
    ],
  );
});

/** The key the video of an encrypted stream is sealed with. */
const SEALED: FixtureCrypt = {
  scheme: 'cenc',
  kid: Uint8Array.from({ length: 16 }, (_, i) => i + 1),
  key: Uint8Array.from({ length: 16 }, (_, i) => 0xf0 - i),
};
const SEALED_KEYS = new Map([[hex(SEALED.kid), SEALED.key]]);

test('an encrypted track is read as what it holds, and each sample decrypts to what it was, by either scheme and wherever its vectors are', () => {
  const samples = videoSamples(0, 12, FRAME, GOP).map((s, i) => ({
    ...s,
    data: Uint8Array.from({ length: 500 + i }, (_, b) => (b * 7 + i) & 255),
  }));
  for (const [scheme, aux] of [
    ['cenc', 'senc'],
    ['cenc', 'saio'],
    ['cbcs', 'senc'],
    ['cbcs', 'saio'],
  ] as const) {
    const crypt = { ...SEALED, scheme, aux };
    const { reader, samples: got } = read(
      join([fmp4Init({ ...VIDEO, crypt }), fmp4Segment(1, 0, samples, crypt)]),
    );
    const what = `${scheme} ${aux}`;
    assert.equal(reader.failed, null, what);
    const [track] = reader.init!.tracks;
    assert.deepEqual(
      [track.format, track.codec, track.crypt?.scheme],
      ['avc1', 'avc1.4d401f', scheme],
      what,
    );
    assert.equal(hex(reader.init!.pssh!), hex(psshOf(SEALED.kid)), what);
    // the player's segment is of the clear entry
    assert.equal(
      readInit(initSegment(track).subarray(28))!.tracks[0].codec,
      'avc1.4d401f',
    );
    assert.equal(got.length, samples.length, what);
    got.forEach((s, i) => {
      assert.equal(s.crypt!.kid, hex(SEALED.kid), what);
      assert.notEqual(hex(s.data), hex(samples[i].data), what);
      assert.equal(
        hex(decryptSample(s.data, s.crypt!, SEALED.key)),
        hex(samples[i].data),
        `${what} ${i}`,
      );
    });
  }
});

/** An MP3 frame, 128 kbit/s at 44.1 kHz in two channels: 417 bytes and
 *  1,152 samples. */
const mp3Frame = (n: number): Uint8Array => {
  const b = new Uint8Array(417).fill(n);
  b.set([0xff, 0xfb, 0x90, 0]);
  return b;
};
/** An ADTS frame of AAC LC at 44.1 kHz in two channels, `size` with its
 *  seven bytes of header. */
const adtsFrame = (n: number, size = 100): Uint8Array => {
  const b = new Uint8Array(size).fill(n);
  b.set([0xff, 0xf1, 0x50, 0x80 | (size >> 11), (size >> 3) & 255]);
  b.set([((size & 7) << 5) | 0x1f, 0xfc], 5);
  return b;
};
const text = (t: string) => new TextEncoder().encode(t);
/** An ID3v2 tag of `size` bytes after its ten. */
const id3 = (size: number): Uint8Array => {
  const b = new Uint8Array(10 + size);
  b.set([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, size >> 7, size & 127]);
  return b;
};

test('raw MPEG audio is read a frame at a time as it arrives, its tags and what is no frame passed over', () => {
  /** What a reader makes of `bytes` in pieces of `size`. */
  const read = (type: string, bytes: Uint8Array, size = bytes.length) => {
    const reader = new MpegAudioReader(type);
    const items = [];
    for (let at = 0; at < bytes.length; at += size) {
      items.push(...reader.push(bytes.subarray(at, at + size)));
    }
    const init = items.flatMap((i) => ('init' in i ? i.init.tracks : []));
    const samples = items.flatMap((i) => ('sample' in i ? [i.sample] : []));
    return { reader, init, samples };
  };
  const note = mp3Frame(0);
  note.set(text('Info'), 36);
  const tag = new Uint8Array(128).fill(0x20);
  tag.set(text('TAG'));
  const stream = join([
    text('ICY 200 OK\r\nicy-name: t\r\n\r\n'),
    id3(300),
    note,
    mp3Frame(1),
    mp3Frame(2),
    id3(5),
    new Uint8Array([1, 0xff, 2, 3]),
    mp3Frame(3),
    tag,
  ]);
  for (const size of [stream.length, 1, 100, 418]) {
    const { reader, init, samples } = read('audio/mpeg', stream, size);
    assert.deepEqual(
      samples.map((s) => [s.data.length, s.data[5], s.duration, s.sync]),
      [1, 2, 3].map((n) => [417, n, 1152, true]),
      `${size} at a time`,
    );
    assert.deepEqual(
      init.map((t) => [t.kind, t.timescale, t.codec]),
      [['audio', 44100, 'mp4a.40.34']],
    );
    assert.equal(reader.parsing, false);
  }
  const { reader, init, samples } = read(
    'audio/aac',
    join([adtsFrame(1), adtsFrame(2, 300).subarray(0, 9)]),
  );
  assert.deepEqual(
    samples.map((s) => [s.data.length, s.data[0], s.duration]),
    [[93, 1, 1024]],
    'without its header',
  );
  assert.equal(init[0].codec, 'mp4a.40.2');
  // the entry is one a reader of MP4 names the same
  const again = readInit(initSegment(init[0]).subarray(28));
  assert.deepEqual(
    [again?.tracks[0].codec, again?.tracks[0].timescale],
    ['mp4a.40.2', 44100],
  );
  assert.equal(reader.parsing, true, 'part of a frame is here');
  reader.reset();
  assert.equal(reader.parsing, false);
  reader.push(id3(200).subarray(0, 50));
  assert.equal(reader.parsing, false, 'and part of a tag is nothing');
});

test('a feed takes MP4 of H.264 and AAC, whatever else the type says, and no other', () => {
  for (const type of [
    'video/mp4; codecs="avc1.42001E"',
    'video/mp4; codecs="avc1.4D401F"; width=640',
    'video/mp4; codecs="avc1.4d401e"; decode-to-texture=true',
    'audio/mp4; codecs="mp4a.40.2"',
    'audio/mp4; codecs="mp4a.40.2"; channels=2',
    'video/mp4; codecs="avc1.42E01E,mp4a.40.2"',
    'video/mp4;codecs=avc1.64002A',
    'video/mp4',
    'audio/mpeg',
    'audio/aac',
  ]) {
    assert.equal(feedTakes(type), true, type);
  }
  for (const type of [
    'video/webm; codecs="vp9"',
    'video/mp4; codecs=av01.0.05M.08',
    'video/mp4; codecs="vp09.00.51.08.01.01.01.01.00"',
    'audio/webm; codecs="opus"',
    'audio/mp4; codecs="avc1.42001E"',
    'video/mp4; codecs="hev1.1.6.L93.B0"',
    'video/mp4; codecs=""',
    'video/mp2t; codecs="avc1.42E01E"',
    'audio/mp4; codecs="mp4a"',
    'audio/mp4; codecs="mp4a.40"',
    'audio/mpeg; codecs="mp3"',
    'audio/aac; codecs="mp4a.40.2"',
  ]) {
    assert.equal(feedTakes(type), false, type);
  }
});

// --- the host's half ----------------------------------------------------------

const PARAMS: AppendParams = {
  offset: 0,
  mode: 'segments',
  windowStart: 0,
  windowEnd: Infinity,
  time: 0,
};

/** A feed for one `<video>`, its player's URLs and requests kept. */
function feedFor(time = 0) {
  const shown: [string | null, number | undefined][] = [];
  let request:
    | ((
        path: string,
        q: Map<string, string>,
        gone: Promise<void>,
      ) => FeedReply | Promise<FeedReply>)
    | null = null;
  let served = 0;
  const unserved: string[] = [];
  const feeds = new Feeds({
    plays: () => true,
    show: (_el, url, at) => void shown.push([url, at]),
    serve: (_token, route) => {
      served += 1;
      request = route;
      return Promise.resolve('http://loopback');
    },
    unserve: (token) => void unserved.push(token),
  });
  const element = new Element('video', {});
  let next = 1;
  const open = (type = 'video/mp4') => {
    const id = next++;
    feeds.open(id, element, 'blob:page', time, type);
    return id;
  };
  /** A request under the token, by its path. */
  const get = async (
    path: string,
    query: Record<string, string> = {},
    gone = new Promise<void>(() => {}),
  ) => {
    assert.ok(request, 'served');
    return await request!(path, new Map(Object.entries(query)), gone);
  };
  const text = (r: FeedReply) => Buffer.concat(r.body ?? []).toString('latin1');
  return {
    feeds,
    element,
    open,
    shown,
    get,
    text,
    served: () => served,
    unserved,
    feed: () => feeds.of(element)!,
  };
}

/** Lets a promise the feed made settle. */
const tick = () => new Promise((r) => setTimeout(r, 0));

/** A playlist's segments, as `[EXTINF, URI]`, and its maps. */
function listed(text: string) {
  const lines = text.split('\n');
  const segments: [number, string][] = [];
  const maps: string[] = [];
  lines.forEach((line, i) => {
    if (line.startsWith('#EXTINF:'))
      segments.push([parseFloat(line.slice(8)), lines[i + 1]]);
    const m = /^#EXT-X-MAP:URI="([^"]+)"/.exec(line);
    if (m) maps.push(m[1]);
  });
  return { segments, maps, ended: text.includes('#EXT-X-ENDLIST') };
}

test("what is buffered grows a frame at a time, and a track's buffer is what its frames show", () => {
  const f = feedFor();
  const v = f.open();
  const init = f.feeds.append(v, fmp4Init(VIDEO), PARAMS);
  assert.deepEqual(init.init, { width: 640, height: 360, duration: null });
  assert.deepEqual(init.ranges, []);
  const segment = videoSegment(0);
  // a third of it: the frames whose bytes are all there
  const part = f.feeds.append(
    v,
    segment.subarray(0, segment.length / 3),
    PARAMS,
  );
  assert.equal(part.ranges.length, 1);
  assert.ok(
    part.ranges[0][1] > 0 && part.ranges[0][1] < GOP / 30,
    `${part.ranges}`,
  );
  const rest = f.feeds.append(v, segment.subarray(segment.length / 3), PARAMS);
  sameRanges(rest.ranges, [[0, (GOP * FRAME) / 15360]]);
});

/** A group of ten frames with B-frames that others are decoded from, as
 *  WPT's fixtures have them: shown 0, 4, 2, 1, 3, 8, 6, 5, 7 and 9. */
const pyramid = (k: number) =>
  fmp4Segment(
    k + 1,
    k * 10 * FRAME,
    [2, 5, 2, 0, 1, 5, 2, 0, 1, 2].map((ahead, i) => ({
      data: new Uint8Array([k, i]),
      duration: FRAME,
      cto: ahead * FRAME,
      sync: i === 0,
    })),
  );

test('a frame shown before one decoded ahead of it closes what was between them, so a B-pyramid is one range', () => {
  const f = feedFor();
  const v = f.open();
  f.feeds.append(v, fmp4Init(VIDEO), PARAMS);
  const s = (frames: number) => (frames * FRAME) / 15360;
  for (const k of [0, 1, 2]) {
    // its first is shown two frames in, less the edit list's one
    sameRanges(f.feeds.append(v, pyramid(k), PARAMS).ranges, [
      [s(1), s(1 + (k + 1) * 10)],
    ]);
  }
  // and how far they go: where the last to show starts, and ends
  const { ranges, last, end } = f.feeds.measure(v, false);
  sameRanges(ranges, [[s(1), s(31)]]);
  assert.ok(Math.abs(last! - s(30)) < 1e-6, `${last}`);
  assert.ok(Math.abs(end! - s(31)) < 1e-6, `${end}`);
});

test('a gap is two ranges; a removal takes what shows in it and on to the next key frame', () => {
  const f = feedFor();
  const v = f.open();
  f.feeds.append(v, fmp4Init(VIDEO), PARAMS);
  for (const k of [0, 1, 3]) f.feeds.append(v, videoSegment(k), PARAMS);
  const s = (frames: number) => (frames * FRAME) / 15360;
  sameRanges(f.feeds.append(v, new Uint8Array(), PARAMS).ranges, [
    [0, s(2 * GOP)],
    [s(3 * GOP), s(4 * GOP)],
  ]);
  // from the middle of the first GOP to the middle of the second: on to
  // the third's key frame, which is the second range's start, and the
  // frame shown 49th with it, a B-frame decoded after the P-frame shown
  // 51st, which went (MSE 3.5.9 step 3.4)
  sameRanges(f.feeds.remove(v, s(50), s(GOP + 50)).ranges, [
    [0, s(49)],
    [s(3 * GOP), s(4 * GOP)],
  ]);
});

test('an append over what is buffered takes its place, and a timestamp offset moves what comes', () => {
  const f = feedFor();
  const v = f.open();
  f.feeds.append(v, fmp4Init(VIDEO), PARAMS);
  f.feeds.append(v, videoSegment(0), PARAMS);
  f.feeds.append(v, videoSegment(1), PARAMS);
  // another quality of the first GOP: one more init, the same times
  f.feeds.append(
    v,
    fmp4Init({ ...VIDEO, width: 1280, height: 720, level: 0x20 }),
    PARAMS,
  );
  const again = f.feeds.append(v, videoSegment(0), PARAMS);
  const end = (2 * GOP * FRAME) / 15360;
  sameRanges(again.ranges, [[0, end]]);
  // and moved on by twenty seconds, as a page that splices does
  const moved = f.feeds.append(v, videoSegment(0), { ...PARAMS, offset: 20 });
  sameRanges(moved.ranges, [
    [0, end],
    [20, 20 + (GOP * FRAME) / 15360],
  ]);
});

test('an append window keeps out what shows past it, and abort() starts the parser at the next segment', () => {
  const f = feedFor();
  const v = f.open();
  f.feeds.append(v, fmp4Init(VIDEO), PARAMS);
  const until = (100 * FRAME) / 15360;
  const kept = f.feeds.append(v, videoSegment(0), {
    ...PARAMS,
    windowEnd: until,
  });
  sameRanges(kept.ranges, [[0, until]]);
  // half a segment, then abort: the half is all that is kept of it
  const segment = videoSegment(1);
  f.feeds.append(v, segment.subarray(0, 600), PARAMS);
  f.feeds.reset(v);
  const after = f.feeds.append(v, videoSegment(2), PARAMS);
  assert.equal(after.failed, undefined);
  assert.equal(after.ranges.length, 2);
});

test("a source's buffers are what each of them holds, and a full one refuses an append with nothing before the clock to let go", () => {
  const f = feedFor();
  const v = f.open();
  const a = f.open();
  f.feeds.append(v, fmp4Init(VIDEO), PARAMS);
  const audio = f.feeds.append(a, fmp4Init(AUDIO), PARAMS);
  assert.deepEqual(audio.init, { width: 0, height: 0, duration: null });
  f.feeds.append(a, audioSegment(0), PARAMS);
  sameRanges(f.feeds.append(a, new Uint8Array(), PARAMS).ranges, [
    [0, (431 * AAC) / 44100],
  ]);
  // twelve megabytes of audio, a twentieth of a second of it, with the
  // clock at its start: nothing can go
  const big = Array.from({ length: 6 }, (_, k) =>
    fmp4Segment(100 + k, (431 + k) * AAC, [
      { duration: AAC, sync: true, data: new Uint8Array(2 << 20) },
    ]),
  );
  const answers = big.map((b) => f.feeds.append(a, b, PARAMS));
  assert.ok(
    answers.some((r) => r.refused),
    'refused once it would not fit',
  );
  // with the clock past it, what is before the clock goes, and it fits
  const later = f.feeds.append(a, big[5], { ...PARAMS, time: 20 });
  assert.equal(later.refused, undefined);
});

test('the player is handed a playlist of two-second segments once four seconds of both tracks are listed', async () => {
  const f = feedFor();
  const v = f.open();
  const a = f.open();
  f.feeds.append(v, fmp4Init(VIDEO), PARAMS);
  f.feeds.append(a, fmp4Init(AUDIO), PARAMS);
  f.feeds.append(v, videoSegment(0), PARAMS);
  f.feeds.append(v, videoSegment(1), PARAMS);
  await tick();
  // a length, as an empty `deepEqual` would leave `shown` a `never[]`
  assert.equal(f.shown.length, 0, 'nothing with no audio to go with it');
  f.feeds.append(a, audioSegment(0), PARAMS);
  await tick();
  assert.equal(f.shown.length, 1);
  const [url, at] = f.shown[0];
  assert.match(url!, /^http:\/\/loopback\/[0-9a-f]{32}\/1\/master\.m3u8$/);
  assert.equal(at, 0);
  const path = url!.slice('http://loopback/'.length + 33);
  const master = f.text(await f.get(path));
  assert.match(master, /#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a".*URI="a\.m3u8"/);
  assert.match(
    master,
    /CODECS="avc1\.4d401f,mp4a\.40\.2",RESOLUTION=640x360,AUDIO="a"\nv\.m3u8/,
  );
  // its first playlist of each kind lists two segments, so that it starts
  // at the first; the next lists all that is there
  const first = listed(f.text(await f.get('1/v.m3u8')));
  assert.equal(first.segments.length, 2);
  assert.deepEqual(first.maps, ['vi0.mp4']);
  const all = listed(f.text(await f.get('1/v.m3u8')));
  assert.ok(all.segments.length > 2);
  for (const [extinf] of all.segments)
    assert.ok(extinf <= TARGET + 0.04, `${extinf}`);
  assert.equal(all.ended, false);
  assert.equal(listed(f.text(await f.get('1/a.m3u8'))).segments.length, 2);
  const audio = listed(f.text(await f.get('1/a.m3u8')));
  assert.deepEqual(
    audio.segments.map(([d]) => d),
    all.segments.map(([d]) => d),
    "the audio's spans are the video's",
  );
});

test("a segment holds the frames appended, from the session's start, first presentation at first decode", async () => {
  const f = feedFor();
  const v = f.open();
  const a = f.open();
  f.feeds.append(v, fmp4Init(VIDEO), PARAMS);
  f.feeds.append(a, fmp4Init(AUDIO), PARAMS);
  const appended = read(
    join([fmp4Init(VIDEO), videoSegment(0), videoSegment(1)]),
  ).samples;
  f.feeds.append(v, videoSegment(0), PARAMS);
  f.feeds.append(v, videoSegment(1), PARAMS);
  f.feeds.append(a, audioSegment(0), PARAMS);
  await tick();
  await f.get('1/v.m3u8');
  const playlist = listed(f.text(await f.get('1/v.m3u8')));
  const reader = new Fmp4Reader();
  const back: Fmp4Sample[] = [];
  for (const name of [
    ...playlist.maps,
    ...playlist.segments.map(([, u]) => u),
  ]) {
    const reply = await f.get(`1/${name}`);
    assert.equal(reply.status, 200, name);
    for (const item of reader.push(join(reply.body!))) {
      if ('sample' in item) back.push(item.sample);
    }
  }
  assert.equal(reader.failed, null);
  assert.ok(back.length >= GOP, `${back.length}`);
  // the bytes as appended, in order
  assert.deepEqual(
    back.map((s) => hex(s.data)),
    appended.slice(0, back.length).map((s) => hex(s.data)),
  );
  // decode from 0, the first presentation at it, and each frame shown as
  // far from the first as the page's was
  assert.equal(back[0].dts, 0);
  assert.equal(back[0].pts, 0);
  back.forEach((s, i) => {
    assert.equal(s.dts, appended[i].dts - appended[0].dts, `dts ${i}`);
    assert.equal(s.pts, appended[i].pts - appended[0].pts, `pts ${i}`);
  });
});

test('a blocking reload is held until its segment is listed, and let go with the player', async () => {
  const f = feedFor();
  const v = f.open();
  f.feeds.append(v, fmp4Init(VIDEO), PARAMS);
  f.feeds.append(v, videoSegment(0), PARAMS);
  await tick();
  await f.get('1/v.m3u8');
  const have = listed(f.text(await f.get('1/v.m3u8'))).segments.length;
  let answered: FeedReply | null = null;
  void Promise.resolve(f.get('1/v.m3u8', { _HLS_msn: String(have) })).then(
    (r) => {
      answered = r;
    },
  );
  await tick();
  await tick();
  assert.equal(answered, null, 'held: nothing new is listed');
  f.feeds.append(v, videoSegment(1), PARAMS);
  await tick();
  assert.ok(answered, 'answered once a segment is');
  assert.ok(listed(f.text(answered)).segments.length > have);
  // further than two ahead is no reload a player asks for
  assert.equal(
    (await f.get('1/v.m3u8', { _HLS_msn: String(have + 50) })).status,
    400,
  );
  let away = (): void => {};
  const gone = new Promise<void>((r) => (away = r));
  const now = listed(f.text(await f.get('1/v.m3u8'))).segments.length;
  const held = Promise.resolve(
    f.get('1/v.m3u8', { _HLS_msn: String(now) }, gone),
  );
  away();
  assert.equal((await held).status, 499);
});

test('what no key opens yet is not listed, and is once its key is here, decrypted', async () => {
  const f = feedFor();
  const v = f.open();
  const append = (bytes: Uint8Array) => f.feeds.append(v, bytes, PARAMS);
  // a clear GOP, some five seconds, and an encrypted one after it
  append(join([fmp4Init(VIDEO), videoSegment(0)]));
  const samples = videoSamples(GOP, GOP, FRAME, GOP);
  const told = append(
    join([
      fmp4Init({ ...VIDEO, crypt: SEALED }),
      fmp4Segment(2, GOP * FRAME, samples, SEALED),
    ]),
  );
  assert.equal(told.sealed, true);
  assert.deepEqual(told.initData?.map(hex), [hex(psshOf(SEALED.kid))]);
  assert.equal(told.ranges.length, 1, 'all of it is buffered');
  f.feeds.end(v);
  await tick();
  // the first read of a playlist is only its start (`HEAD_START`)
  await f.get('1/v.m3u8');
  const lead = listed(f.text(await f.get('1/v.m3u8')));
  const seconds = (l: ReturnType<typeof listed>) =>
    l.segments.reduce((n, [d]) => n + d, 0);
  assert.ok(Math.abs(seconds(lead) - (GOP * FRAME) / 15360) < 0.01);
  assert.equal(lead.ended, false, 'more of it is to come');
  // a player stops short of the end of what is listed, so it is asked for
  // well before the clock is there
  assert.ok(f.feeds.locked(f.element, 0)! <= 0);
  f.feeds.setKeys(f.element, SEALED_KEYS);
  assert.equal(f.feeds.locked(f.element, 0), null);
  const all = listed(f.text(await f.get('1/v.m3u8')));
  assert.ok(Math.abs(seconds(all) - (2 * GOP * FRAME) / 15360) < 0.01);
  assert.equal(all.ended, true);
  assert.equal(all.maps.length, 1, 'both are of one clear entry');
  const last = await f.get(`1/${all.segments.at(-1)![1]}`);
  assert.equal(
    hex(last.body!.at(-1)!),
    hex(samples.at(-1)!.data),
    'the player is handed what was encrypted',
  );
});

test('raw MPEG audio plays one frame after another from where its group starts, whatever its appends are', async () => {
  const f = feedFor();
  const a = f.open('audio/aac');
  const each = 1024 / 44100;
  const append = (bytes: Uint8Array, more: Partial<AppendParams>) =>
    f.feeds.append(a, bytes, { ...PARAMS, mode: 'sequence', ...more });
  const near = (got: number, want: number, what: string) =>
    assert.ok(Math.abs(got - want) < 1e-9, `${what}: ${got}, not ${want}`);
  const frames = join(Array.from({ length: 100 }, () => adtsFrame(1)));
  const first = append(frames.subarray(0, 9950), {});
  assert.equal(first.init?.duration, null);
  assert.equal(first.parsing, true, 'half a frame is here');
  near(first.offset!, 99 * each, 'the next frame goes after the last');
  const rest = append(frames.subarray(9950), { offset: first.offset });
  assert.equal(rest.parsing, undefined);
  assert.equal(rest.ranges.length, 1);
  near(rest.ranges[0][1], 100 * each, 'one range of all of them');
  // told where to go, and then to go on from there
  const moved = append(frames, { offset: rest.offset, group: 10 });
  assert.equal(moved.ranges.length, 2);
  near(moved.ranges[1][0], 10, 'a group starts where it was told');
  const on = append(frames, { offset: 0, group: 'end' });
  near(on.ranges[1][1], 10 + 200 * each, 'or where the last ended');
  // the player is told of AAC, and handed the frames without their headers
  const g = feedFor();
  const b = g.open('audio/aac');
  g.feeds.append(b, frames, { ...PARAMS, mode: 'sequence' });
  g.feeds.end(b);
  await tick();
  assert.match(g.text(await g.get('1/master.m3u8')), /CODECS="mp4a\.40\.2"/);
  const media = g.text(await g.get('1/a.m3u8'));
  const path = listed(media).segments[0]?.[1];
  assert.ok(path, media);
  const segment = await g.get(`1/${path}`);
  assert.equal(segment.body!.at(-1)!.length, 93);
  // and MP3 as it came, after a tag that says when it starts: no player of
  // macOS's takes it in an MP4
  const h = feedFor();
  const c = h.open('audio/mpeg');
  const mp3 = Array.from({ length: 200 }, (_, i) => mp3Frame(i & 63));
  h.feeds.append(c, join(mp3), { ...PARAMS, mode: 'sequence' });
  h.feeds.end(c);
  await tick();
  assert.match(h.text(await h.get('1/master.m3u8')), /CODECS="mp4a\.40\.34"/);
  await h.get('1/a.m3u8');
  const packed = h.text(await h.get('1/a.m3u8'));
  assert.doesNotMatch(packed, /EXT-X-MAP/);
  const names = listed(packed).segments.map(([, name]) => name);
  assert.deepEqual(names, ['a0.mp3', 'a1.mp3', 'a2.mp3']);
  const second = (await h.get('1/a1.mp3')).body!;
  assert.equal(second[0].length, 73);
  const at = new DataView(second[0].buffer).getUint32(69) / 90_000;
  const before = (await h.get('1/a0.mp3')).body!.length - 1;
  assert.ok(Math.abs(at - (before * 1152) / 44100) < 0.0001, `${at}`);
  assert.equal(hex(second[1]), hex(mp3[before]));
});

test("a sequence's group starts with the earliest of its segment's tracks, whichever comes first in the stream", () => {
  const f = feedFor();
  const v = f.open('video/mp4; codecs="avc1.4D401F,mp4a.40.2"');
  f.feeds.append(v, fmp4Init({ ...VIDEO, shift: 0 }, AUDIO), PARAMS);
  // the audio from 1 s, and the video, which comes first, from 1.1
  const video = videoSamples(0, 30, FRAME, 30).map((s) => ({ ...s, cto: 0 }));
  const segment = fmp4Fragment(1, [
    [1.1 * VIDEO.timescale, video],
    [AUDIO.timescale, audioSamples(0, 44, AAC)],
  ]);
  const told = f.feeds.append(v, segment, {
    ...PARAMS,
    mode: 'sequence',
    group: 'end',
  });
  assert.ok(Math.abs(told.offset! + 1) < 1e-9, `${told.offset}`);
  assert.ok(Math.abs(told.ranges[0][0] - 0.1) < 1e-9, `${told.ranges[0]}`);
});

test('a stream says where each size of its picture starts, once it has been more than one', () => {
  const f = feedFor();
  const v = f.open('video/mp4; codecs="avc1.4D401F"');
  const one = f.feeds.append(v, fmp4Init(VIDEO), PARAMS);
  f.feeds.append(v, videoSegment(0), PARAMS);
  assert.equal(one.sizes, undefined);
  const small = fmp4Init({ ...VIDEO, width: 320, height: 180 });
  f.feeds.append(v, small, PARAMS);
  const two = f.feeds.append(v, videoSegment(1), PARAMS);
  const at = f.feeds.append(v, fmp4Init(VIDEO), PARAMS).ranges[0][0];
  const next = (GOP * FRAME) / VIDEO.timescale;
  assert.deepEqual(two.sizes, [
    [at, 640, 360],
    [at + next, 320, 180],
  ]);
});

test("the page's end lists the rest and ends the playlist", async () => {
  const f = feedFor();
  const v = f.open();
  f.feeds.append(v, fmp4Init(VIDEO), PARAMS);
  f.feeds.append(v, videoSegment(0), PARAMS);
  f.feeds.end(v);
  await tick();
  await f.get('1/v.m3u8');
  const all = listed(f.text(await f.get('1/v.m3u8')));
  assert.equal(all.ended, true);
  const total = all.segments.reduce((n, [d]) => n + d, 0);
  assert.ok(Math.abs(total - (GOP * FRAME) / 15360) < 0.001, `${total}`);
});

test('a last frame that says it lasts no time ends the playlist a frame on, where it was listed again for good', async () => {
  // WPT's mp4/test-boxes-video.mp4 ends so, and the page's end listed a
  // segment of that frame alone, which took the session nowhere, until the
  // process ran out of heap
  const f = feedFor();
  const v = f.open();
  const samples = videoSamples(0, GOP, FRAME, GOP);
  samples[samples.length - 1] = { ...samples[samples.length - 1], duration: 0 };
  f.feeds.append(v, fmp4Init(VIDEO), PARAMS);
  f.feeds.append(v, fmp4Segment(1, 0, samples), PARAMS);
  f.feeds.end(v);
  await tick();
  await f.get('1/v.m3u8');
  const all = listed(f.text(await f.get('1/v.m3u8')));
  assert.equal(all.ended, true);
  const total = all.segments.reduce((n, [d]) => n + d, 0);
  assert.ok(Math.abs(total - (GOP * FRAME) / 15360) < 0.001, `${total}`);
});

test("a seek inside what the player has is the player's; one past it is a session of its own, which starts where the page went", async () => {
  const f = feedFor();
  const v = f.open();
  f.feeds.append(v, fmp4Init(VIDEO), PARAMS);
  for (let k = 0; k < 6; k += 1) f.feeds.append(v, videoSegment(k), PARAMS);
  await tick();
  const feed = f.feed();
  assert.equal(feed.seek(3), 3, 'the player is sought, in its own seconds');
  // past what the page has: a new session, the player let go at once, and
  // nothing for the player until the page appends where it went
  assert.equal(feed.seek(40), null);
  assert.deepEqual(f.shown.at(-1), [null, undefined]);
  await tick();
  assert.equal(f.shown.at(-1)![0], null);
  for (let k = 7; k < 10; k += 1) f.feeds.append(v, videoSegment(k), PARAMS);
  await tick();
  const [url, at] = f.shown.at(-1)!;
  assert.match(url!, /\/2\/master\.m3u8$/, 'a session of its own');
  // from the key frame before 40 s, the player sought to where 40 s is
  const key = (7 * GOP) / 30;
  assert.ok(Math.abs(at! - (40 - key)) < 0.000001, `${at}`);
  // what the old session's player says is nobody's now, and the new one's
  // is told in the page's seconds
  assert.equal(
    feed.playerSaid('http://loopback/x/1/master.m3u8', 'time', '4'),
    null,
  );
  const news = feed.playerSaid(url!, 'time', '1.5');
  assert.equal(news?.kind, 'time');
  assert.ok(Math.abs(Number(news?.value) - (key + 1.5)) < 0.000001);
  // and near the end of what is listed, where the player would not go,
  // a seek is a session of its own too, at once where the page has it
  assert.equal(feed.seek(44), null);
  await tick();
  assert.match(f.shown.at(-1)![0]!, /\/3\/master\.m3u8$/);
});

test("a player's failure starts its session again where it was, and reaches the page only once sessions keep failing", async () => {
  const f = feedFor();
  const v = f.open();
  f.feeds.append(v, fmp4Init(VIDEO), PARAMS);
  for (let k = 0; k < 4; k += 1) f.feeds.append(v, videoSegment(k), PARAMS);
  await tick();
  const feed = f.feed();
  let url = f.shown.at(-1)![0]!;
  assert.deepEqual(feed.playerSaid(url, 'time', '7'), {
    kind: 'time',
    value: '7',
  });
  for (let i = 0; i < 2; i += 1) {
    assert.equal(feed.playerSaid(url, 'error', 'Cannot Open'), null);
    await tick();
    const next = f.shown.at(-1)![0]!;
    assert.notEqual(next, url, 'a new session');
    url = next;
  }
  assert.deepEqual(feed.playerSaid(url, 'error', 'Cannot Open'), {
    kind: 'error',
    value: 'Cannot Open',
  });
});

test('a feed with all its buffers closed lets the server go', async () => {
  const f = feedFor();
  const v = f.open();
  f.feeds.append(v, fmp4Init(VIDEO), PARAMS);
  f.feeds.append(v, videoSegment(0), PARAMS);
  await tick();
  assert.equal(f.served(), 1);
  const token = f.feed().token;
  f.feeds.close(v);
  assert.deepEqual(f.unserved, [token]);
  assert.deepEqual(f.shown.at(-1), [null, undefined]);
  assert.equal(f.feeds.of(f.element), undefined);
});

// --- a page's, over loopback, to a player -------------------------------------

const PAGE_URL = 'https://example.test/watch';

/**
 * `source` in an `<Html>` over a mock app with a player that plays nothing,
 * its scripts run, the player reading HLS and MP4 (`canPlayType`), and
 * `files` its `fetch` answers, by the last part of the URL.
 */
async function mount(
  source: string,
  files: Record<string, Uint8Array>,
  player = true,
  network = false,
) {
  const app = createMockApp();
  const players = (player ? fakeMediaPlayers(app) : null)!;
  const out = {
    handle: null as unknown as HtmlHandle,
    exec: (_code: string): void => {},
  };
  const seams: ScriptsOptions = {
    userAgent: 'test',
    language: 'en-US',
    viewport: () => ({
      width: 400,
      height: 300,
      scrollX: 0,
      scrollY: 0,
      zoom: 1,
      dpr: 1,
      left: 0,
      top: 0,
    }),
    scrollTo: () => {},
    navigate: () => {},
    reload: () => {},
    go: () => {},
    log: () => {},
    title: () => {},
    fetch: async (request) => {
      const bytes = files[request.url.slice(request.url.lastIndexOf('/') + 1)];
      if (!bytes) throw new Error('no answer');
      return {
        url: request.url,
        status: 200,
        statusText: 'OK',
        redirected: false,
        headers: [['content-type', 'video/mp4']],
        body: '',
        bytes,
      };
    },
    load: async () => null,
    onTimeout: () => {},
    network,
    canPlayType: (type) => canPlayMedia(type),
  };
  function Page() {
    const handle = useHtmlHandle();
    out.handle = handle;
    const run = useScripts(true, handle, PAGE_URL, seams);
    out.exec = (code) => void run.runner?.()?.engine.exec(code, 'test', 0);
    return h(Html, {
      source,
      partial: false,
      ref: handle.ref,
      baseUrl: PAGE_URL,
      ...run,
      // as `useScriptedHtml` hands it to `<Html>`, an internal prop
      ...({ _onMediaEvent: run.mediaEvent } as object),
    });
  }
  await renderX11(h('box', { style: { width: 400 } }, h(Page)), {
    app,
    backend: 'mock',
  });
  const text = (id: string) => {
    const el = findById(out.handle.document, id) as unknown as {
      children: { data?: string }[];
    };
    return el?.children?.map((c) => c.data ?? '').join('') ?? '';
  };
  return {
    players,
    text,
    exec: (code: string) => act(() => out.exec(code)),
  };
}

async function settle(ms = 20) {
  for (let i = 0; i < 4; i += 1) {
    await act(() => new Promise((r) => setTimeout(r, ms / 4)));
  }
}

async function until(done: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) await settle();
}

/** What a page appends: the video's first four GOPs and twenty seconds
 *  of its audio, each a file its `fetch` gets. */
const FILES: Record<string, Uint8Array> = {
  'v-init': fmp4Init(VIDEO),
  'a-init': fmp4Init(AUDIO),
  ...Object.fromEntries(
    [0, 1, 2, 3, 7, 8, 9].map((k) => [`v-${k}`, videoSegment(k)]),
  ),
  ...Object.fromEntries([0, 1, 2, 4].map((k) => [`a-${k}`, audioSegment(k)])),
};

/** A page with a `MediaSource` of both, its element's events logged in
 *  `#out`, and `feed(sb, names)` to append files one after another. */
const PLAYER_PAGE =
  '<video id="v" style="display:block;width:320px;height:180px"></video><p id="out"></p><script>' +
  'var v = document.getElementById("v"), r = [], ms = new MediaSource(), vb, ab;' +
  'function log(x) { r.push(x); document.getElementById("out").textContent = JSON.stringify(r); }' +
  'log(["types", MediaSource.isTypeSupported(\'video/mp4; codecs="avc1.4D401F"\'),' +
  '  MediaSource.isTypeSupported(\'audio/mp4; codecs="mp4a.40.2"\'),' +
  '  MediaSource.isTypeSupported(\'video/webm; codecs="vp9"\')]);' +
  '["loadedmetadata", "canplay", "playing", "waiting", "seeking", "seeked"].forEach(function (e) {' +
  '  v.addEventListener(e, function () { log([e, v.readyState]); }); });' +
  'function feed(sb, names, then) { if (!names.length) { if (then) then(); return; }' +
  '  fetch(names[0]).then(function (res) { return res.arrayBuffer(); }).then(function (b) {' +
  '    sb.addEventListener("updateend", function f() { sb.removeEventListener("updateend", f); feed(sb, names.slice(1), then); });' +
  '    sb.appendBuffer(b); }); }' +
  'v.src = URL.createObjectURL(ms);' +
  'ms.addEventListener("sourceopen", function () {' +
  '  ms.duration = 600;' +
  '  vb = ms.addSourceBuffer(\'video/mp4; codecs="avc1.4D401F"\');' +
  '  ab = ms.addSourceBuffer(\'audio/mp4; codecs="mp4a.40.2"\');' +
  '  feed(vb, ["v-init"], function () { log(["one init", v.readyState]);' +
  '    feed(ab, ["a-init", "a-0", "a-1"], function () { feed(vb, ["v-0", "v-1", "v-2", "v-3"], function () { log(["appended"]); }); }); });' +
  '  v.play();' +
  '});' +
  '</script>';

const events = (doc: { text(id: string): string }) =>
  JSON.parse(doc.text('out') || '[]') as unknown[][];

for (const [late, ready] of [
  [0.1, 4],
  [0.8, 4],
  [3, 1],
]) {
  scriptedTest(
    `a stream whose video starts ${late}s in ${ready > 1 ? 'plays from 0, where it waited for good' : 'has nothing to play at 0'}`,
    async () => {
      const doc = await mount(PLAYER_PAGE, {
        ...FILES,
        'v-init': fmp4Init({ ...VIDEO, delay: 15360 * late }),
      });
      await until(() => events(doc).some((e) => e[0] === 'appended'));
      await doc.exec('log(["is", v.readyState, v.buffered.start(0)]);');
      const [, state, start] = events(doc).at(-1)!;
      assert.ok(Math.abs(Number(start) - late) < 0.05, `${start}`);
      assert.equal(state, ready);
      if (ready > 1) await until(() => doc.players.players.length > 0);
    },
  );
}

scriptedTest(
  "a page's MediaSource of H.264 and AAC is handed to the player as it is appended, a playlist over loopback of what the page appended",
  async () => {
    const doc = await mount(PLAYER_PAGE, FILES);
    await until(() => events(doc).some((e) => e[0] === 'appended'));
    const log = events(doc);
    // MSE where the player reads HLS, and still no VP9 to stream
    assert.deepEqual(log[0], ['types', true, true, false]);
    // its metadata once both buffers have had their init segment, and not
    // at the first
    const names = log.map((e) => e[0]);
    assert.ok(
      names.indexOf('one init') < names.indexOf('loadedmetadata'),
      `${names}`,
    );
    assert.deepEqual(
      log.find((e) => e[0] === 'one init'),
      ['one init', 0],
    );
    await until(() => doc.players.players.length > 0);
    const player = doc.players.last!;
    assert.match(
      player.src,
      /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/1\/master\.m3u8$/,
    );
    // what the player reads, over HTTP
    const master = await fetch(player.src);
    assert.equal(master.status, 200);
    assert.equal(
      master.headers.get('content-type'),
      'application/vnd.apple.mpegurl',
    );
    assert.match(await master.text(), /CODECS="avc1\.4d401f,mp4a\.40\.2"/);
    const base = player.src.slice(0, player.src.lastIndexOf('/') + 1);
    await fetch(base + 'v.m3u8');
    const playlist = listed(await (await fetch(base + 'v.m3u8')).text());
    const reader = new Fmp4Reader();
    const back: Fmp4Sample[] = [];
    for (const name of [
      ...playlist.maps,
      ...playlist.segments.map(([, u]) => u),
    ]) {
      const reply = await fetch(base + name);
      assert.equal(reply.status, 200, name);
      for (const item of reader.push(
        new Uint8Array(await reply.arrayBuffer()),
      )) {
        if ('sample' in item) back.push(item.sample);
      }
    }
    const appended = read(
      join([fmp4Init(VIDEO), ...[0, 1, 2, 3].map(videoSegment)]),
    ).samples;
    assert.ok(back.length > 2 * GOP, `${back.length}`);
    assert.deepEqual(
      back.map((s) => hex(s.data)),
      appended.slice(0, back.length).map((s) => hex(s.data)),
    );
    // a token that is not the feed's reads nothing
    assert.equal(
      (await fetch(player.src.replace(/[0-9a-f]{32}/, '0'.repeat(32)))).status,
      404,
    );
  },
);

scriptedTest(
  "its clock is its player's, and waits at the end of what is buffered until the page appends more",
  async () => {
    const doc = await mount(PLAYER_PAGE, FILES);
    await until(
      () =>
        events(doc).some((e) => e[0] === 'appended') &&
        doc.players.players.length > 0,
    );
    const player = doc.players.last!;
    const now = async () => {
      await doc.exec('log(["t", v.currentTime, v.readyState])');
      const t = events(doc)
        .filter((e) => e[0] === 't')
        .at(-1)!;
      return [t[1] as number, t[2] as number];
    };
    // no further than half a second past where the player last said, which
    // is nowhere yet
    const [before] = await now();
    assert.ok(before <= 0.5, `before ${before}`);
    await act(() => {
      player.ready({ duration: Infinity, width: 640, height: 360 });
      player.state(true);
      player.time(12);
    });
    await settle(60);
    const [at] = await now();
    assert.ok(at >= 12 && at <= 12.5, `${at}`);
    // the audio is buffered to twenty seconds: the player says it got there,
    // and the clock waits there
    // past the wait its `play()` told, with nothing appended yet
    const waits = () => events(doc).filter((e) => e[0] === 'waiting');
    const told = waits().length;
    await act(() => player.time(19.95));
    await until(() => waits().length > told, 3000);
    const waited = waits()[told];
    assert.ok(waited, JSON.stringify(events(doc).slice(-8)));
    assert.ok((waited[1] as number) <= 2, `ready ${waited[1]}`);
    const [held] = await now();
    assert.ok(held <= 20.02, `held ${held}`);
    // more audio, and it plays on
    const playing = events(doc).filter((e) => e[0] === 'playing').length;
    await doc.exec('feed(ab, ["a-2"])');
    await until(
      () => events(doc).filter((e) => e[0] === 'playing').length > playing,
      3000,
    );
    assert.ok(
      events(doc).filter((e) => e[0] === 'playing').length > playing,
      JSON.stringify(events(doc).slice(-8)),
    );
  },
);

scriptedTest(
  'a seek past what the player has is a new player, sought to where the page went once the page has appended it',
  async () => {
    const doc = await mount(PLAYER_PAGE, FILES);
    await until(
      () =>
        events(doc).some((e) => e[0] === 'appended') &&
        doc.players.players.length > 0,
    );
    const first = doc.players.last!;
    await doc.exec('v.currentTime = 40');
    await settle(60);
    assert.equal(first.released, true, 'the player of the old session goes');
    await doc.exec(
      'feed(ab, ["a-4"], function () { feed(vb, ["v-7", "v-8", "v-9"], function () { log(["there"]); }); })',
    );
    await until(
      () =>
        events(doc).some((e) => e[0] === 'there') &&
        doc.players.players.length > 1,
    );
    const second = doc.players.last!;
    assert.match(second.src, /\/2\/master\.m3u8$/);
    // from the key frame before 40 s
    const key = (7 * GOP) / 30;
    const sought = second.calls.find((c) => c[0] === 'seek');
    assert.ok(
      sought && Math.abs((sought[1] as number) - (40 - key)) < 0.001,
      JSON.stringify(second.calls),
    );
    await act(() => second.time(40 - key + 1));
    await settle(60);
    await doc.exec('log(["t", v.currentTime])');
    const t = events(doc)
      .filter((e) => e[0] === 't')
      .at(-1)![1] as number;
    assert.ok(t >= 41 && t <= 41.5, `${t}`);
  },
);

/** A page with a `MediaSource` of both, to be driven by a test: `files`
 *  read as `f`, and `log`. */
const BUFFER_PAGE =
  '<video id="v" style="display:block;width:320px;height:180px"></video><p id="out"></p><script>' +
  'var v = document.getElementById("v"), r = [], f = {}, ms = new MediaSource(), vb, ab;' +
  'function log(x) { r.push(x); document.getElementById("out").textContent = JSON.stringify(r); }' +
  'function append(sb, name) { return new Promise(function (go) {' +
  '  sb.addEventListener("updateend", go, { once: true }); sb.appendBuffer(f[name]); }); }' +
  'function name(fn) { try { fn(); return "none"; } catch (e) { return e.name; } }' +
  'Promise.all(["v-init", "a-init", "v-0", "v-1", "a-0"].map(function (n) {' +
  '  return fetch(n).then(function (x) { return x.arrayBuffer(); }).then(function (b) { f[n] = b; }); }))' +
  '  .then(function () { v.src = URL.createObjectURL(ms); });' +
  'ms.addEventListener("sourceopen", function () {' +
  '  vb = ms.addSourceBuffer(\'video/mp4; codecs="avc1.4D401F"\');' +
  '  ab = ms.addSourceBuffer(\'audio/mp4; codecs="mp4a.40.2"\');' +
  '  log(["open"]); }, { once: true });' +
  '</script>';

scriptedTest(
  'an append stopped by abort(), as it is made or as updatestart is told, or with its buffer taken out, tells updatestart, abort and updateend',
  async () => {
    const doc = await mount(BUFFER_PAGE, FILES);
    await until(() => events(doc).some((e) => e[0] === 'open'));
    await doc.exec(
      'var e = [];' +
        '["updatestart", "update", "abort", "error", "updateend"].forEach(function (t) {' +
        '  vb.addEventListener(t, function () { e.push(t); if (t === "updatestart" && window.again) { again = false; vb.abort(); e.push(vb.updating); } }); });' +
        'var tell = function () { log(["events", e]); e = []; };' +
        'vb.appendBuffer(f["v-init"]); vb.abort(); e.push(vb.updating);' +
        'vb.addEventListener("updateend", function () { setTimeout(function () { tell();' +
        '  window.again = true; vb.addEventListener("updateend", function () { setTimeout(function () { tell();' +
        '    vb.addEventListener("updateend", function () { setTimeout(tell); }, { once: true });' +
        '    vb.appendBuffer(f["v-init"]); ms.removeSourceBuffer(vb); e.push(vb.updating);' +
        '  }); }, { once: true });' +
        '  vb.appendBuffer(f["v-init"]);' +
        '}); }, { once: true });',
    );
    await until(
      () => events(doc).filter((e) => e[0] === 'events').length === 3,
    );
    assert.deepEqual(
      events(doc)
        .filter((e) => e[0] === 'events')
        .map((e) => e[1]),
      [
        [false, 'updatestart', 'abort', 'updateend'],
        ['updatestart', false, 'abort', 'updateend'],
        [false, 'updatestart', 'abort', 'updateend'],
      ],
    );
  },
);

scriptedTest(
  "a stream's duration goes no lower than its frames, grows with an append past it, takes the clock with it, and is the longest track's once the stream ends",
  async () => {
    const doc = await mount(BUFFER_PAGE, FILES);
    await until(() => events(doc).some((e) => e[0] === 'open'));
    await doc.exec(
      '(async function () {' +
        // the audio first: the active buffers are still in the source's order
        '  await append(ab, "a-init"); ms.duration = 1; await append(ab, "a-0");' +
        '  log(["longer", ms.duration > 1, ms.duration === ab.buffered.end(0)]);' +
        '  await append(vb, "v-init"); await append(vb, "v-0"); await append(vb, "v-1");' +
        '  log(["active", ms.activeSourceBuffers[0] === vb, ms.activeSourceBuffers[1] === ab]);' +
        '  ms.duration = 60;' +
        '  log(["below", name(function () { ms.duration = 5; }), ms.duration]);' +
        '  v.currentTime = 8;' +
        '  for (const sb of [vb, ab]) { await new Promise(function (go) {' +
        '    sb.addEventListener("updateend", go, { once: true }); sb.remove(4, Infinity); }); }' +
        '  var most = Math.max(vb.buffered.end(0), ab.buffered.end(0));' +
        // inside the last audio frame, which lasts 23 ms
        '  ms.duration = most - 0.01;' +
        '  log(["cut", ms.duration === most, v.duration === most, v.seeking, v.currentTime === most]);' +
        '  ms.endOfStream();' +
        '  log(["ended", ms.duration === most, v.buffered.end(0) === most]);' +
        '})().catch(function (e) { log(["failed", String(e)]); });',
    );
    await until(() =>
      events(doc).some((e) => e[0] === 'ended' || e[0] === 'failed'),
    );
    assert.deepEqual(events(doc).slice(1), [
      ['longer', true, true],
      ['active', true, true],
      ['below', 'InvalidStateError', 60],
      ['cut', true, true, true, true],
      ['ended', true, true],
    ]);
  },
);

/** `BUFFER_PAGE`'s element, its events logged by name, and its video and
 *  audio appended as far as `v-0` and `a-0`. */
const HEARD =
  'var heard = [], hear = function () { log(["heard", heard]); heard = []; };' +
  '["loadedmetadata", "loadeddata", "canplay", "playing", "waiting", "seeking", "seeked", "ended", "resize"].forEach(function (e) {' +
  '  v.addEventListener(e, function () { heard.push(e); }); });' +
  '[vb, ab].forEach(function (b) { b.addEventListener("updateend", function () { heard.push("updateend"); }); });' +
  'var wait = function (t, e) { return new Promise(function (go) { t.addEventListener(e, go, { once: true }); }); };' +
  'var turn = function () { return new Promise(function (go) { setTimeout(go, 30); }); };' +
  'var run = function (fn) { fn().catch(function (e) { log(["failed", String(e)]); }).then(function () { log(["done"]); }); };';
const heardOf = async (body: string) => {
  const doc = await mount(BUFFER_PAGE, FILES, false);
  await until(() => events(doc).some((e) => e[0] === 'open'));
  await doc.exec(`${HEARD}run(async function () {${body}});`);
  await until(() => events(doc).some((e) => e[0] === 'done'));
  assert.equal(events(doc).at(-1)![0], 'done', JSON.stringify(events(doc)));
  return events(doc).slice(1, -1);
};

scriptedTest(
  'an append that brings the metadata or the first frame is over once the element has said so',
  async () => {
    const said = await heardOf(
      'ms.removeSourceBuffer(ab); await append(vb, "v-init"); hear(); await append(vb, "v-0"); hear();',
    );
    assert.deepEqual(said, [
      ['heard', ['resize', 'loadedmetadata', 'updateend']],
      ['heard', ['loadeddata', 'updateend']],
    ]);
  },
);

scriptedTest(
  'a seek past what is buffered tells seeking before waiting, and seeked before it plays again',
  async () => {
    const said = await heardOf(
      'ms.removeSourceBuffer(ab); await append(vb, "v-init"); await append(vb, "v-0");' +
        'v.play(); await wait(v, "playing"); heard = [];' +
        'v.currentTime = vb.buffered.end(0) + 0.01; await wait(v, "waiting"); await turn(); hear();' +
        'log(["ready", v.readyState, v.seeking]);' +
        'append(vb, "v-1"); await wait(v, "playing"); hear(); v.pause();',
    );
    assert.deepEqual(said, [
      ['heard', ['seeking', 'waiting']],
      ['ready', 1, true],
      ['heard', ['updateend', 'seeked', 'canplay', 'playing']],
    ]);
  },
);

scriptedTest(
  'a seek to where a page then appends lands though the first frame there is a moment later',
  async () => {
    const said = await heardOf(
      'ms.removeSourceBuffer(ab); await append(vb, "v-init"); await append(vb, "v-0");' +
        'var end = vb.buffered.end(0); v.currentTime = end; await wait(v, "seeking");' +
        'vb.timestampOffset = 0.1; append(vb, "v-1"); await wait(v, "seeked");' +
        'log(["at", v.currentTime === end, vb.buffered.length, v.readyState]);' +
        // and plays over it
        'v.play(); await new Promise(function go(done) { v.currentTime > end + 0.2 ? done() : setTimeout(go, 20, done); });' +
        'log(["on", v.readyState]); v.pause();',
    );
    assert.deepEqual(said, [
      ['at', true, 2, 4],
      ['on', 4],
    ]);
  },
);

scriptedTest(
  'a page that seeks to the end as it hears timeupdate hears seeking, and ended once its stream ends there',
  async () => {
    const said = await heardOf(
      'ms.removeSourceBuffer(ab); await append(vb, "v-init"); await append(vb, "v-0"); ms.duration = vb.buffered.end(0);' +
        'v.play(); await wait(v, "playing"); heard = [];' +
        'await new Promise(function (go) { v.addEventListener("timeupdate", function () { v.currentTime = v.duration; go(); }, { once: true }); });' +
        'await wait(v, "seeking"); await turn(); hear(); log(["paused", v.paused]);' +
        'ms.endOfStream(); await wait(v, "ended"); hear();',
    );
    assert.deepEqual(said, [
      ['heard', ['seeking', 'waiting']],
      ['paused', false],
      ['heard', ['seeked', 'canplay', 'playing', 'ended']],
    ]);
  },
);

scriptedTest(
  "a stream's picture is the size of what is playing, and resize says as it changes",
  async () => {
    const said = await heardOf(
      'ms.removeSourceBuffer(ab); var size = function () { log(["size", v.videoWidth, v.videoHeight]); };' +
        'await append(vb, "v-init"); await append(vb, "v-0"); await turn(); size();' +
        // the size in the `tkhd` and the sample entry, taken from 640 by 360
        'var small = new Uint8Array(f["v-init"].slice(0)), b = new DataView(small.buffer);' +
        'for (var i = 0; i + 8 < small.length; i++) {' +
        '  if (b.getUint32(i) === 640 << 16 && b.getUint32(i + 4) === 360 << 16) { b.setUint32(i, 320 << 16); b.setUint32(i + 4, 180 << 16); }' +
        '  if (b.getUint16(i) === 640 && b.getUint16(i + 2) === 360) { b.setUint16(i, 320); b.setUint16(i + 2, 180); } }' +
        'f.small = small; heard = []; await append(vb, "small"); await append(vb, "v-1"); size();' +
        'v.currentTime = vb.buffered.end(0) - 0.3; await wait(v, "seeked"); size(); hear();' +
        'v.currentTime = 1; await wait(v, "seeked"); size();' +
        'ms.endOfStream(); v.playbackRate = 16; v.play(); await wait(v, "ended"); size();',
    );
    assert.deepEqual(said, [
      ['size', 640, 360],
      ['size', 640, 360],
      ['size', 320, 180],
      ['heard', ['updateend', 'updateend', 'seeking', 'resize', 'seeked']],
      ['size', 640, 360],
      ['size', 320, 180],
    ]);
  },
);

scriptedTest(
  'a URL revoked straight after it is set as the src opens its MediaSource, and a full buffer throws a QuotaExceededError of its own class',
  async () => {
    const said = await heardOf(
      'var other = new MediaSource(), u = URL.createObjectURL(other), w = document.createElement("video");' +
        'w.addEventListener("error", function () { log(["error"]); });' +
        'w.src = u; URL.revokeObjectURL(u); await wait(other, "sourceopen"); log(["open", other.readyState]);' +
        'try { ab.appendBuffer(new Uint8Array(13 << 20)); } catch (e) { log(["full", e.name, e.constructor === QuotaExceededError, ab.updating]); }',
    );
    assert.deepEqual(said, [
      ['open', 'open'],
      ['full', 'QuotaExceededError', true, false],
    ]);
  },
);

scriptedTest(
  'a ManagedMediaSource says when it wants more and when it has enough, and its buffers what came and went',
  async () => {
    // attached as hls.js attaches one: a `<source>` of its URL, and `load()`
    const page =
      '<video id="v" style="display:block;width:320px;height:180px"></video><p id="out"></p><script>' +
      'var v = document.getElementById("v"), r = [], f = {};' +
      'function log(x) { r.push(x); document.getElementById("out").textContent = JSON.stringify(r); }' +
      'function name(fn) { try { fn(); return "none"; } catch (e) { return e.name; } }' +
      'function pairs(t) { var o = []; for (var i = 0; i < t.length; i++) o.push([Math.round(t.start(i) * 100) / 100, Math.round(t.end(i) * 100) / 100]); return o; }' +
      'function done(b, fn) { return new Promise(function (go) { b.addEventListener("updateend", go, { once: true }); fn(); }); }' +
      'var ms = new ManagedMediaSource(), vb;' +
      'log(["made", ms instanceof MediaSource, ms.streaming, ms.onstartstreaming, name(function () { new ManagedSourceBuffer(); }),' +
      '  name(function () { new BufferedChangeEvent("x", { addedRanges: {}, removedRanges: v.buffered }); }),' +
      '  name(function () { Object.getOwnPropertyDescriptor(ManagedMediaSource.prototype, "streaming").get.call(new MediaSource()); })]);' +
      '["startstreaming", "endstreaming", "sourceclose"].forEach(function (e) {' +
      '  ms.addEventListener(e, function (ev) { log([e, ms.streaming, ev.constructor === Event]); }); });' +
      // once: a removal opens an ended source again, and tells it again
      'ms.onsourceopen = async function () {' +
      '  ms.onsourceopen = null; log(["open"]);' +
      '  vb = ms.addSourceBuffer(\'video/mp4; codecs="avc1.4D401F"\');' +
      '  log(["buffer", vb instanceof ManagedSourceBuffer, ms.sourceBuffers[0] === vb]);' +
      '  vb.onbufferedchange = function (e) { log(["changed", pairs(e.addedRanges), pairs(e.removedRanges), e.addedRanges === e.addedRanges, e.isTrusted]); };' +
      '  for (const n of ["v-init", "v-0", "v-1"]) f[n] = await (await fetch("https://example.test/" + n)).arrayBuffer();' +
      '  await done(vb, function () { vb.appendBuffer(f["v-init"]); });' +
      '  await done(vb, function () { vb.appendBuffer(f["v-0"]); });' +
      '  await done(vb, function () { vb.appendBuffer(f["v-1"]); });' +
      '  await done(vb, function () { vb.appendBuffer(f["v-1"]); });' +
      '  log(["appended", ms.streaming]);' +
      '};' +
      'var s = document.createElement("source"); s.type = "video/mp4"; s.src = URL.createObjectURL(ms);' +
      'v.disableRemotePlayback = true; v.appendChild(s); v.load();' +
      '</script>';
    const doc = await mount(page, FILES);
    const said = (name: string) => events(doc).filter((e) => e[0] === name);
    await until(() => said('appended').length > 0);
    await settle();
    const gop = Math.round(((GOP * FRAME) / 15360) * 100) / 100;
    const two = Math.round(((2 * GOP * FRAME) / 15360) * 100) / 100;
    assert.deepEqual(events(doc), [
      ['made', true, false, null, 'TypeError', 'TypeError', 'TypeError'],
      ['open'],
      ['buffer', true, true],
      ['startstreaming', true, true],
      // one a change: none for the init segment, nor for the same again
      ['changed', [[0, gop]], [], true, true],
      ['changed', [[gop, two]], [], true, true],
      ['appended', true],
    ]);
    // it has all there is, and then nothing at all
    await doc.exec('ms.endOfStream()');
    await until(() => said('endstreaming').length > 0);
    await doc.exec(`done(vb, function () { vb.remove(${gop}, Infinity); })`);
    await until(() => said('startstreaming').length > 1);
    await until(() => said('changed').length > 2);
    assert.deepEqual(said('changed')[2], [
      'changed',
      [],
      [[gop, two]],
      true,
      true,
    ]);
    // detached while it wanted more, it wants none, and says so first
    await doc.exec(
      'v.removeChild(v.firstChild); v.load(); log(["gone", ms.streaming])',
    );
    await until(() => said('sourceclose').length > 0);
    assert.deepEqual(events(doc).slice(-3), [
      ['gone', false],
      ['endstreaming', false, true],
      ['sourceclose', false, true],
    ]);
  },
);

/** A page whose worker has the `MediaSource`: the worker appends `names`
 *  once it is open, and the page's `<video>` takes its handle. */
const WORKER_PAGE =
  '<video id="v" style="display:block;width:320px;height:180px"></video><p id="out"></p><script>' +
  'var v = document.getElementById("v"), r = [];' +
  'function log(x) { r.push(x); document.getElementById("out").textContent = JSON.stringify(r); }' +
  'function name(fn) { try { fn(); return "none"; } catch (e) { return e.name; } }' +
  '["loadedmetadata", "durationchange", "seeking", "error"].forEach(function (e) {' +
  '  v.addEventListener(e, function () { log([e]); }); });' +
  'var w = new Worker(URL.createObjectURL(new Blob([`' +
  'var ms = new MediaSource(), sb;' +
  'function name(fn) { try { fn(); return "none"; } catch (e) { return e.name; } }' +
  'postMessage(["exposed", MediaSource.canConstructInDedicatedWorker, ms.handle === ms.handle,' +
  '  ms.handle instanceof MediaSourceHandle, name(function () { postMessage(ms.handle); })]);' +
  'postMessage({ handle: ms.handle }, [ms.handle]);' +
  'postMessage(["given", name(function () { postMessage(ms.handle, [ms.handle]); })]);' +
  'ms.onsourceclose = function () { postMessage(["closed", ms.readyState]); };' +
  'ms.onsourceopen = async function () {' +
  '  sb = ms.addSourceBuffer(\'video/mp4; codecs="avc1.4D401F"\');' +
  '  for (const n of ["v-init", "v-0", "v-1", "v-2"]) {' +
  '    const b = await (await fetch("https://example.test/" + n)).arrayBuffer();' +
  '    await new Promise(function (go) { sb.addEventListener("updateend", go, { once: true }); sb.appendBuffer(b); });' +
  '  }' +
  '  postMessage(["appended", ms.duration === Infinity]);' +
  '};' +
  'onmessage = function () { ms.endOfStream(); };' +
  '`])));' +
  'w.onerror = function (e) { log(["worker error", e.message]); };' +
  'w.onmessage = function (e) {' +
  '  if (!e.data.handle) { log(e.data); return; }' +
  '  window.handle = e.data.handle;' +
  '  log(["handle", handle instanceof MediaSourceHandle, "handle" in MediaSource.prototype, name(function () { w.postMessage(handle); })]);' +
  '  v.srcObject = handle;' +
  '  log(["taken", v.srcObject === handle, name(function () { w.postMessage(handle, [handle]); })]);' +
  '  v.play();' +
  '};' +
  '</script>';

scriptedTest(
  "a worker's MediaSource plays in the page's element, which takes its handle",
  async () => {
    const doc = await mount(WORKER_PAGE, FILES);
    const said = (name: string) => events(doc).filter((e) => e[0] === name);
    await until(
      () => said('appended').length > 0 && doc.players.players.length > 0,
      20000,
    );
    assert.deepEqual(
      events(doc).filter((e) =>
        ['exposed', 'given', 'handle', 'taken', 'appended', 'error'].includes(
          e[0] as string,
        ),
      ),
      [
        ['exposed', true, true, true, 'DataCloneError'],
        ['handle', true, false, 'DataCloneError'],
        ['taken', true, 'DataCloneError'],
        ['given', 'DataCloneError'],
        ['appended', true],
      ],
    );
    assert.equal(said('loadedmetadata').length, 1);
    // the stream is the worker's, over loopback, and the page says what it
    // has of it
    const player = doc.players.last!;
    assert.match(
      player.src,
      /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/1\/master\.m3u8$/,
    );
    assert.equal((await fetch(player.src)).status, 200);
    const end = (3 * GOP * FRAME) / 15360;
    await doc.exec('log(["has", v.videoWidth, v.buffered.end(0)])');
    const has = said('has')[0];
    assert.equal(has[1], 640);
    assert.ok(Math.abs((has[2] as number) - end) < 0.001, `${has[2]}`);
    // its clock is its player's
    await act(() => {
      player.ready({ duration: Infinity, width: 640, height: 360 });
      player.state(true);
      player.time(3);
    });
    const time = async () => {
      await doc.exec('log(["t", v.currentTime])');
      return said('t').at(-1)![1] as number;
    };
    let at = 0;
    const by = Date.now() + 5000;
    while (at < 3 && Date.now() < by) {
      await settle();
      at = await time();
    }
    assert.ok(at >= 3 && at <= 3.6, `${at}`);
    // the end of the stream is the element's
    const changes = said('durationchange').length;
    await doc.exec('w.postMessage("end")');
    await until(() => said('durationchange').length > changes);
    await doc.exec('log(["length", v.duration])');
    assert.ok(
      Math.abs((said('length')[0][1] as number) - end) < 0.001,
      `${said('length')[0]}`,
    );
    // let go of, the source closes and its player goes, and the handle opens
    // nothing again
    await doc.exec('v.srcObject = null; log(["none", v.srcObject])');
    await until(() => said('closed').length > 0);
    assert.deepEqual(said('closed'), [['closed', 'closed']]);
    assert.deepEqual(said('none'), [['none', null]]);
    assert.equal(doc.players.last!.released, true);
    await doc.exec('v.srcObject = handle');
    await until(() => said('error').length > 0);
    assert.equal(said('error').length, 1);
    await doc.exec('w.terminate()');
  },
);

scriptedTest(
  "a worker's MediaSource in an app with no player plays to its end by the page's clock, where its element failed",
  async () => {
    const doc = await mount(WORKER_PAGE, FILES, false);
    const said = (name: string) => events(doc).filter((e) => e[0] === name);
    await doc.exec(
      'v.playbackRate = v.defaultPlaybackRate = 16;' +
        'v.addEventListener("ended", function () { log(["ended", v.currentTime === v.duration]); });',
    );
    await until(() => said('appended').length > 0, 20000);
    await doc.exec('w.postMessage("end")');
    await until(() => said('ended').length > 0 || said('error').length > 0);
    assert.deepEqual(said('error'), []);
    assert.deepEqual(said('ended'), [['ended', true]]);
    await doc.exec('w.terminate()');
  },
);

scriptedTest(
  "an append that cannot be read ends the stream and fails its element, though the source's other buffer is still updating",
  async () => {
    const doc = await mount(BUFFER_PAGE, FILES);
    await until(() => events(doc).some((e) => e[0] === 'open'));
    await doc.exec(
      'vb.addEventListener("error", function () { log(["buffer", vb.updating, ab.updating]); });' +
        'ms.addEventListener("sourceended", function () { log(["ended"]); });' +
        'v.addEventListener("error", function () { log(["element", v.error.code]); });' +
        'vb.appendBuffer(new Uint8Array([0, 0, 0, 12, 1, 2, 3, 4, 5, 6, 7, 8]));' +
        'ab.appendBuffer(f["a-init"]);',
    );
    await until(() => events(doc).some((e) => e[0] === 'element'));
    assert.deepEqual(events(doc).slice(1), [
      ['buffer', false, true],
      ['ended'],
      ['element', 4],
    ]);
  },
);

scriptedTest(
  "a stream in an app with no player plays to its end by the page's own clock, as a file does, and hands nothing out",
  async () => {
    const doc = await mount(
      PLAYER_PAGE.replace('ms.duration = 600;', ''),
      FILES,
      false,
    );
    await doc.exec(
      '["error", "ended"].forEach(function (e) { v.addEventListener(e, function () { log([e, v.error && v.error.message]); }); });' +
        'v.playbackRate = 16;',
    );
    await until(() => events(doc).some((e) => e[0] === 'appended'));
    await doc.exec('ms.endOfStream();');
    await until(() =>
      events(doc).some((e) => e[0] === 'ended' || e[0] === 'error'),
    );
    const seen = events(doc).map((e) => e[0]);
    assert.ok(seen.includes('ended'), JSON.stringify(events(doc)));
    assert.ok(!seen.includes('error'), JSON.stringify(events(doc)));
    await doc.exec('log(["at", v.currentTime === ms.duration, v.paused]);');
    assert.deepEqual(events(doc).at(-1), ['at', true, true]);
  },
);

scriptedTest(
  'a media element at a blob URL that names nothing fails, whatever its preload',
  async () => {
    const doc = await mount(
      '<p id="out"></p><script>var r = [];' +
        '["auto", "none"].forEach(function (preload) {' +
        '  var v = document.createElement("video"), url = URL.createObjectURL(new MediaSource());' +
        '  URL.revokeObjectURL(url); v.preload = preload;' +
        '  v.onerror = function () { r.push([preload, v.error.code]); document.getElementById("out").textContent = JSON.stringify(r.sort()); };' +
        '  document.body.append(v); v.src = url; });</script>',
      FILES,
      false,
      true,
    );
    await until(() => events(doc).length === 2);
    assert.deepEqual(events(doc), [
      ['auto', 4],
      ['none', 4],
    ]);
  },
);

scriptedTest(
  "a buffer of raw MPEG audio is a sequence's, and none is moved in the middle of a frame",
  async () => {
    const doc = await mount(BUFFER_PAGE, {
      ...FILES,
      aac: join(Array.from({ length: 100 }, () => adtsFrame(1))),
    });
    await until(() => events(doc).some((e) => e[0] === 'open'));
    await doc.exec(
      '(async function () {' +
        '  f.aac = await (await fetch("aac")).arrayBuffer();' +
        '  log(["types", MediaSource.isTypeSupported("audio/aac"), MediaSource.isTypeSupported("audio/mpeg"), ab.mode]);' +
        '  ab.changeType("audio/aac");' +
        '  log(["mode", ab.mode, name(function () { ab.mode = "segments"; }), ab.mode]);' +
        '  ab.timestampOffset = 1;' +
        '  f.part = f.aac.slice(0, 150); f.rest = f.aac.slice(150);' +
        '  await append(ab, "part");' +
        '  log(["parsing", name(function () { ab.timestampOffset = 2; }), name(function () { ab.mode = "sequence"; })]);' +
        '  await append(ab, "rest");' +
        '  log(["held", ab.buffered.length, ab.buffered.start(0), ab.timestampOffset === ab.buffered.end(0),' +
        '    name(function () { ab.timestampOffset = 2; })]);' +
        '})().catch(function (e) { log(["failed", String(e)]); });',
    );
    await until(() =>
      events(doc).some((e) => e[0] === 'held' || e[0] === 'failed'),
    );
    assert.deepEqual(events(doc).slice(1), [
      ['types', true, true, 'segments'],
      ['mode', 'sequence', 'TypeError', 'sequence'],
      ['parsing', 'InvalidStateError', 'InvalidStateError'],
      ['held', 1, 1, true, 'none'],
    ]);
  },
);

scriptedTest(
  "a stream in an app with no player plays to its end by the page's own clock, as a file does, and hands nothing out",
  async () => {
    const doc = await mount(
      PLAYER_PAGE.replace('ms.duration = 600;', ''),
      FILES,
      false,
    );
    await doc.exec(
      '["error", "ended"].forEach(function (e) { v.addEventListener(e, function () { log([e, v.error && v.error.message]); }); });' +
        'v.playbackRate = 16;',
    );
    await until(() => events(doc).some((e) => e[0] === 'appended'));
    await doc.exec('ms.endOfStream();');
    await until(() =>
      events(doc).some((e) => e[0] === 'ended' || e[0] === 'error'),
    );
    const seen = events(doc).map((e) => e[0]);
    assert.ok(seen.includes('ended'), JSON.stringify(events(doc)));
    assert.ok(!seen.includes('error'), JSON.stringify(events(doc)));
    await doc.exec('log(["at", v.currentTime === ms.duration, v.paused]);');
    assert.deepEqual(events(doc).at(-1), ['at', true, true]);
  },
);

/** Base64url, as a JSON Web Key has its members. */
const base64url = (b: Uint8Array) => Buffer.from(b).toString('base64url');

scriptedTest(
  'an encrypted stream asks for a key as its init segment comes, waits where it has none, and plays to its end with one',
  async () => {
    const doc = await mount(
      BUFFER_PAGE,
      {
        ...FILES,
        'v-init': fmp4Init({ ...VIDEO, crypt: SEALED }),
        'v-0': fmp4Segment(1, 0, videoSamples(0, GOP, FRAME, GOP), SEALED),
      },
      false,
    );
    await until(() => events(doc).some((e) => e[0] === 'open'));
    await doc.exec(
      '["encrypted", "waitingforkey", "canplay", "playing", "ended", "error"].forEach(function (t) {' +
        '  v.addEventListener(t, function (e) { log([t, v.readyState, t === "encrypted" ? [e.initDataType, new Uint8Array(e.initData).length] : v.currentTime > 4]);' +
        '    if (t === "encrypted") window.data = e.initData; }); });' +
        'v.playbackRate = 16;' +
        '(async function () {' +
        '  var access = await navigator.requestMediaKeySystemAccess("org.w3.clearkey", [{ initDataTypes: ["cenc"], videoCapabilities: [{ contentType: \'video/mp4; codecs="avc1.4D401F"\' }] }]);' +
        '  window.keys = await access.createMediaKeys(); await v.setMediaKeys(keys);' +
        '  await append(vb, "v-init"); await append(vb, "v-0"); await append(ab, "a-init"); await append(ab, "a-0");' +
        '  ab.remove(5, Infinity); await new Promise(function (go) { ab.addEventListener("updateend", go, { once: true }); });' +
        '  ms.endOfStream(); v.play().catch(function () {}); log(["set"]);' +
        '})().catch(function (e) { log(["failed", String(e)]); });',
    );
    await until(() =>
      events(doc).some((e) => e[0] === 'set' || e[0] === 'failed'),
    );
    await until(() => events(doc).some((e) => e[0] === 'waitingforkey'));
    // a clock that ran, at sixteen times the rate, would have moved by then
    await doc.exec(
      '(function look(n) { if (n) requestAnimationFrame(function () { look(n - 1); }); else log(["still", v.currentTime, v.paused]); })(20);',
    );
    await until(() => events(doc).some((e) => e[0] === 'still'));
    assert.deepEqual(
      events(doc).slice(1),
      [
        ['encrypted', 0, ['cenc', psshOf(SEALED.kid).length]],
        ['waitingforkey', 1, false],
        ['set'],
        ['still', 0, false],
      ],
      'it waits, and has told the page once',
    );
    await doc.exec(
      '(async function () { var s = keys.createSession();' +
        's.addEventListener("message", function (e) {' +
        '  var kid = JSON.parse(new TextDecoder().decode(e.message)).kids[0];' +
        `  s.update(new TextEncoder().encode(JSON.stringify({ keys: [{ kty: "oct", kid: kid, k: ${JSON.stringify(base64url(SEALED.key))} }], type: "temporary" }))); });` +
        'await s.generateRequest("cenc", window.data); })().catch(function (e) { log(["failed", String(e)]); });',
    );
    await until(() =>
      events(doc).some((e) => e[0] === 'ended' || e[0] === 'failed'),
    );
    assert.deepEqual(events(doc).slice(5), [
      ['canplay', 4, false],
      ['playing', 4, false],
      ['ended', 4, true],
    ]);
  },
);
