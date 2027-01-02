// `<Html scripts>`'s WebCodecs data: `VideoFrame`, `AudioData`, the encoded
// chunks and `VideoColorSpace` (src/html/scripts/webcodecs.ts), as a page and
// its dedicated worker make, copy, draw, clone and post them.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, useHtmlHandle } from '../../src/html/index.js';
import type { HtmlHandle } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import {
  LIBAV_MODULES,
  audioEncoder,
  codecThreads,
  libavAvailable,
  loadLibAV,
  videoEncoder,
} from '../../src/html/media-codecs.js';
import { av1Colour } from '../../src/html/av1.js';
import { encoderPicture } from '../../src/html/scripts/encoder-picture.js';
import { opusFrames, opusJoin } from '../../src/html/opus-packets.js';
import { FONTS, findById, h } from './harness.js';
import { gifBytes } from '../gif-fixture.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;
/** Where libav.js, the optional peer the host codes Opus and FLAC with, is
 *  installed. */
const libavTest =
  SCRIPTS_CONTAINED && (await loadLibAV()) ? nodeTest : nodeTest.skip;

/** Where its other build, which codes AV1, is installed. */
const av1Test =
  SCRIPTS_CONTAINED && (await libavAvailable('av1-opus'))
    ? nodeTest
    : nodeTest.skip;

interface Page {
  handle: HtmlHandle;
  text(id: string): string;
}

function textOf(node: { children?: unknown[]; data?: string } | null): string {
  if (!node) return '';
  if (typeof node.data === 'string') return node.data;
  return (node.children ?? []).map((n) => textOf(n as never)).join('');
}

/** A document whose script is `code`, in which `out(value)` is what the
 *  test reads back, as JSON. */
async function page(code: string): Promise<Page> {
  let out!: Page;
  function Doc() {
    const handle = useHtmlHandle();
    out = {
      handle,
      text: (id) => textOf(findById(handle.document, id) as never),
    };
    return h(Html, {
      source:
        '<p id="out"></p><script>' +
        'function out(v) { document.getElementById("out").textContent = JSON.stringify(v); }' +
        '(async function () { try {' +
        code +
        '} catch (e) { out("threw " + e.name + ": " + e.message); } })();' +
        '</script>',
      partial: false,
      ref: handle.ref,
      baseUrl: 'https://example.test/',
      scripts: {},
    });
  }
  await renderX11(
    h(Doc),
    FONTS ? { width: 320, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  return out;
}

/** What the page's `out` said, once it said anything. */
async function said(doc: Page): Promise<unknown> {
  const deadline = Date.now() + 8000;
  for (;;) {
    await act(() => new Promise((r) => setTimeout(r, 15)));
    const text = doc.text('out');
    if (text) return JSON.parse(text);
    assert.ok(Date.now() < deadline, 'the page said nothing');
  }
}

test("an ImageDecoder reads a GIF's frames from a buffer and from a stream, and decodes each to a VideoFrame", async () => {
  // WebCodecs 10; WPT's image-decoder and image-decoder-animated-zero-delay
  const gif = gifBytes({
    width: 2,
    height: 2,
    palette: [
      [255, 0, 0],
      [0, 0, 255],
      [0, 0, 0],
      [0, 0, 0],
    ],
    frames: [
      { pixels: [0, 0, 0, 0], delay: 3 },
      { pixels: [1, 1, 1, 1], delay: 4 },
    ],
    loops: 5,
  });
  const doc = await page(
    `var bytes = Uint8Array.from(${JSON.stringify([...gif])});` +
      'var r = [await ImageDecoder.isTypeSupported("image/gif"), await ImageDecoder.isTypeSupported("image/avif")];' +
      'var d = new ImageDecoder({ data: bytes, type: "image/gif" });' +
      'await d.tracks.ready;' +
      'var t = d.tracks.selectedTrack;' +
      'r.push(d.tracks.length, d.tracks.selectedIndex, t.animated, t.frameCount, t.repetitionCount);' +
      'for (var i = 0; i < 2; i++) {' +
      '  var f = (await d.decode({ frameIndex: i })).image;' +
      '  var px = new Uint8Array(f.allocationSize());' +
      '  await f.copyTo(px);' +
      '  r.push(f.codedWidth, f.timestamp, f.duration, px[0], px[2]);' +
      '}' +
      'try { await d.decode({ frameIndex: 2 }) } catch (e) { r.push(e.name) }' +
      'await d.completed;' +
      // a stream, a byte at a time: frames counted as they end
      'var feed;' +
      'var s = new ImageDecoder({ type: "image/gif", data: new ReadableStream({ start: function (c) { feed = c } }) });' +
      'feed.enqueue(bytes.slice(0, bytes.length - 1));' +
      'await s.tracks.ready;' +
      'r.push(s.tracks.selectedTrack.frameCount, s.complete);' +
      'var late = s.decode({ frameIndex: 5 });' +
      's.close();' +
      'try { await late } catch (e) { r.push(e.name, s.type, s.tracks.length) }' +
      'var bad = new ImageDecoder({ data: bytes, type: "junk/type" });' +
      'try { await bad.decode() } catch (e) { r.push(e.name) }' +
      'out(r);',
  );
  assert.deepEqual(await said(doc), [
    true,
    false,
    1,
    0,
    true,
    2,
    5,
    2,
    0,
    30000,
    255,
    0,
    2,
    30000,
    40000,
    0,
    255,
    'RangeError',
    2,
    false,
    'AbortError',
    '',
    0,
    'NotSupportedError',
  ]);
});

test('a frame of I420 bytes says what it is, and copies itself out as it was laid out', async () => {
  const doc = await page(`
    const data = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const frame = new VideoFrame(data, { format: 'I420', timestamp: 7, codedWidth: 4, codedHeight: 2 });
    const into = new Uint8Array(frame.allocationSize());
    const layout = await frame.copyTo(into);
    const c = frame.colorSpace;
    const r = [frame.format, frame.codedWidth, frame.codedHeight, frame.displayWidth,
      frame.timestamp, frame.duration, c.primaries, c.matrix, c.fullRange,
      Array.from(into), layout];
    frame.close();
    r.push(frame.format, frame.codedWidth, frame.visibleRect, frame.timestamp);
    try { frame.clone(); } catch (e) { r.push(e.name); }
    out(r);
  `);
  assert.deepEqual(await said(doc), [
    'I420',
    4,
    2,
    4,
    7,
    null,
    'bt709',
    'bt709',
    false,
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    [
      { offset: 0, stride: 4 },
      { offset: 8, stride: 2 },
      { offset: 10, stride: 2 },
    ],
    null,
    0,
    null,
    7,
    'InvalidStateError',
  ]);
});

test('what a frame is made of is checked before anything is copied, a transfer included', async () => {
  const doc = await page(`
    const r = [];
    const thrown = (f) => { try { f(); r.push('made'); } catch (e) { r.push(e.name); } };
    const i420 = (init, data) => new VideoFrame(data ?? new Uint8Array(12), Object.assign({ format: 'I420', timestamp: 0, codedWidth: 4, codedHeight: 2 }, init));
    thrown(() => i420({ codedWidth: 0 }));
    thrown(() => i420({ format: 'XYZ' }));
    thrown(() => i420({}, new Uint8Array(8)));
    thrown(() => i420({ visibleRect: { x: 1, y: 0, width: 2, height: 2 } }));
    thrown(() => i420({ displayWidth: 4 }));
    thrown(() => i420({ layout: [{ offset: 0, stride: 1 }, { offset: 8, stride: 2 }, { offset: 10, stride: 2 }] }));
    const buffer = new ArrayBuffer(12);
    const view = new Uint8Array(buffer);
    thrown(() => i420({ transfer: [buffer, buffer] }, view));
    r.push(view.length);
    thrown(() => i420({ transfer: [buffer] }, view));
    // a runtime with no detach keeps the buffer
    r.push(typeof ArrayBuffer.prototype.transfer !== 'function' || view.length === 0);
    out(r);
  `);
  assert.deepEqual(await said(doc), [
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'DataCloneError',
    12,
    'made',
    true,
  ]);
});

test('a frame of a buffer is its visible rect, and a frame of a frame keeps its coded size and scales its display', async () => {
  const doc = await page(`
    const y = new Uint8Array(8 * 4).map((_, i) => i);
    const data = new Uint8Array(8 * 4 * 1.5);
    data.set(y);
    const frame = new VideoFrame(data, { format: 'I420', timestamp: 0, codedWidth: 8, codedHeight: 4,
      visibleRect: { x: 2, y: 2, width: 4, height: 2 } });
    const into = new Uint8Array(frame.allocationSize());
    await frame.copyTo(into);
    const wide = new VideoFrame(new Uint8Array(12), { format: 'I420', timestamp: 0, codedWidth: 4, codedHeight: 2, displayWidth: 8, displayHeight: 2 });
    const right = new VideoFrame(wide, { visibleRect: { x: 2, y: 0, width: 2, height: 2 } });
    out([frame.codedWidth, frame.codedHeight, frame.visibleRect.x, frame.visibleRect.width,
      Array.from(into.subarray(0, 8)),
      right.codedWidth, right.visibleRect.x, right.displayWidth, right.displayHeight]);
  `);
  assert.deepEqual(await said(doc), [
    4,
    2,
    0,
    4,
    [18, 19, 20, 21, 26, 27, 28, 29],
    4,
    2,
    4,
    2,
  ]);
});

test('a YUV frame copies out as RGB through its matrix, and draws as it copies', async () => {
  // BT.709 limited range's red, which comes back as nearly pure red
  const doc = await page(`
    const data = new Uint8Array(24);
    data.fill(63, 0, 16); data.fill(102, 16, 20); data.fill(240, 20, 24);
    const frame = new VideoFrame(data, { format: 'I420', timestamp: 0, codedWidth: 4, codedHeight: 4 });
    const rgba = new Uint8Array(frame.allocationSize({ format: 'RGBA' }));
    const layout = await frame.copyTo(rgba, { format: 'RGBA' });
    const c = new OffscreenCanvas(4, 4);
    const x = c.getContext('2d');
    x.drawImage(frame, 0, 0);
    const drawn = Array.from(x.getImageData(1, 1, 1, 1).data);
    const bitmap = await createImageBitmap(frame);
    let refused = null;
    try { await frame.copyTo(new Uint8Array(4), { format: 'NV12' }); } catch (e) { refused = e.name; }
    out([layout, Array.from(rgba.subarray(0, 4)), drawn, bitmap.width, refused]);
  `);
  const [layout, rgba, drawn, width, refused] = (await said(doc)) as [
    unknown,
    number[],
    number[],
    number,
    string,
  ];
  assert.deepEqual(layout, [{ offset: 0, stride: 16 }]);
  const near = (got: number[], what: string) =>
    [255, 0, 0, 255].forEach((v, i) =>
      assert.ok(Math.abs(got[i] - v) <= 2, `${what}: ${got}`),
    );
  near(rgba, 'copied');
  near(drawn, 'drawn');
  assert.equal(width, 4);
  assert.equal(refused, 'NotSupportedError');
});

test('a frame turned and mirrored draws turned clockwise, then mirrored', async () => {
  const doc = await page(`
    // y y r r / b b g g, as RGBX
    const c = { y: [255, 255, 0], r: [255, 0, 0], b: [0, 0, 255], g: [0, 255, 0] };
    const data = new Uint8Array(32);
    'yyrrbbgg'.split('').forEach((k, i) => data.set([...c[k], 255], i * 4));
    const frame = new VideoFrame(data, { format: 'RGBX', timestamp: 0, codedWidth: 4, codedHeight: 2, rotation: -315, flip: true });
    const canvas = new OffscreenCanvas(2, 4);
    const x = canvas.getContext('2d');
    x.drawImage(frame, 0, 0);
    const at = (px, py) => Array.from(x.getImageData(px, py, 1, 1).data.subarray(0, 3));
    out([frame.rotation, frame.displayWidth, frame.displayHeight, at(0, 0), at(1, 0), at(0, 3), at(1, 3)]);
  `);
  assert.deepEqual(await said(doc), [
    90,
    2,
    4,
    [255, 255, 0],
    [0, 0, 255],
    [255, 0, 0],
    [0, 255, 0],
  ]);
});

test("a frame is a source of WebGL's texture uploads, and a closed one an INVALID_OPERATION", async () => {
  const doc = await page(
    'const frame = new VideoFrame(new Uint8Array(16).fill(200), { format: "RGBA", codedWidth: 2, codedHeight: 2, timestamp: 0 });' +
      'const said = [];' +
      'for (const kind of ["webgl", "webgl2"]) {' +
      '  const gl = document.createElement("canvas").getContext(kind);' +
      '  const image = (f) => { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, f); return gl.getError(); };' +
      '  const sub = (f) => { gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, f); return gl.getError(); };' +
      '  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());' +
      '  const closed = frame.clone(); closed.close();' +
      '  said.push([image(frame), sub(frame), image(closed) === gl.INVALID_OPERATION, sub(closed) === gl.INVALID_OPERATION]);' +
      '}' +
      'out(said);',
  );
  assert.deepEqual(await said(doc), [
    [0, 0, true, true],
    [0, 0, true, true],
  ]);
});

test('an AudioData converts between its sample formats as it copies out', async () => {
  const doc = await page(`
    const data = new AudioData({ format: 's16', sampleRate: 8000, numberOfChannels: 2, numberOfFrames: 3,
      timestamp: 5, data: new Int16Array([-32768, 32767, 16383, -16384, 0, 0]) });
    const left = new Float32Array(3);
    data.copyTo(left, { planeIndex: 0, format: 'f32-planar' });
    const u8 = new Uint8Array(6);
    data.copyTo(u8, { planeIndex: 0, format: 'u8' });
    const tail = new Int16Array(2);
    data.copyTo(tail, { planeIndex: 0, frameOffset: 2, frameCount: 1 });
    const r = [data.duration, Array.from(left), Array.from(u8), Array.from(tail)];
    try { data.copyTo(left, { planeIndex: 1 }); } catch (e) { r.push(e.name); }
    const clone = data.clone();
    data.close();
    r.push(data.format, data.numberOfFrames, clone.numberOfFrames);
    try { new AudioData({ format: 'f32', sampleRate: 0, numberOfChannels: 1, numberOfFrames: 1, timestamp: 0, data: new Float32Array(1) }); } catch (e) { r.push(e.name); }
    out(r);
  `);
  assert.deepEqual(await said(doc), [
    375,
    [-1, Math.fround(16383 / 32767), 0],
    [0, 255, 191, 64, 128, 128],
    [0, 0],
    'RangeError',
    null,
    0,
    3,
    'TypeError',
  ]);
});

test('a chunk copies out where it fits, and a colour space says what it was given', async () => {
  const doc = await page(`
    const chunk = new EncodedVideoChunk({ type: 'key', timestamp: 10, duration: 3, data: new Uint8Array([7, 8, 9]) });
    const into = new Uint8Array(3);
    chunk.copyTo(into);
    const r = [chunk.type, chunk.timestamp, chunk.duration, chunk.byteLength, Array.from(into)];
    try { chunk.copyTo(new Uint8Array(2)); } catch (e) { r.push(e.name); }
    try { new EncodedAudioChunk({ type: 'other', timestamp: 0, data: new Uint8Array() }); } catch (e) { r.push(e.name); }
    r.push(new VideoColorSpace({ primaries: 'bt709', fullRange: true }).toJSON());
    r.push(Object.prototype.toString.call(chunk), Object.keys(VideoFrame.prototype).includes('copyTo'));
    out(r);
  `);
  assert.deepEqual(await said(doc), [
    'key',
    10,
    3,
    3,
    [7, 8, 9],
    'TypeError',
    'TypeError',
    { primaries: 'bt709', transfer: null, matrix: null, fullRange: true },
    '[object EncodedVideoChunk]',
    true,
  ]);
});

test('a clone shares what it shows, a transfer closes what it moves, and no store keeps one', async () => {
  const doc = await page(`
    const frame = new VideoFrame(new Uint8Array(16).fill(9), { format: 'RGBA', timestamp: 1, codedWidth: 2, codedHeight: 2 });
    const copy = structuredClone(frame);
    frame.close();
    const r = [copy.format, copy.codedWidth];
    const moved = structuredClone({ copy }, { transfer: [copy] }).copy;
    r.push(copy.format, moved.format);
    try { structuredClone(copy); } catch (e) { r.push(e.name); }
    try { history.pushState({ chunk: new EncodedAudioChunk({ type: 'key', timestamp: 0, data: new Uint8Array(1) }) }, ''); } catch (e) { r.push(e.name); }
    out(r);
  `);
  assert.deepEqual(await said(doc), [
    'RGBA',
    2,
    null,
    'RGBA',
    'DataCloneError',
    'DataCloneError',
  ]);
});

test('a frame and an audio data go to a dedicated worker and come back as they were', async () => {
  const doc = await page(`
    const worker = new Worker(URL.createObjectURL(new Blob([
      'onmessage = (e) => { const f = e.data.frame; const a = e.data.audio;' +
      ' const into = new Uint8Array(f.allocationSize()); f.copyTo(into).then(() =>' +
      ' postMessage({ frame: f, audio: a, seen: [typeof VideoFrame, f.format, f.timestamp, into[0], a.numberOfFrames] })); };'
    ], { type: 'application/javascript' })));
    const frame = new VideoFrame(new Uint8Array(16).fill(42), { format: 'RGBA', timestamp: 77, codedWidth: 2, codedHeight: 2 });
    const audio = new AudioData({ format: 'f32', sampleRate: 48000, numberOfChannels: 1, numberOfFrames: 4, timestamp: 0, data: new Float32Array(4) });
    worker.onmessage = (e) => out([e.data.seen, e.data.frame.codedWidth, e.data.audio.sampleRate, frame.format, audio.format]);
    worker.postMessage({ frame, audio }, [frame, audio]);
  `);
  assert.deepEqual(await said(doc), [
    ['function', 'RGBA', 77, 42, 4],
    2,
    48000,
    null,
    null,
  ]);
});

test('an AudioDecoder decodes linear PCM and G.711 in the page, to float planes', async () => {
  const doc = await page(`
    const outputs = [];
    const decoder = new AudioDecoder({
      output: (data) => {
        const left = new Float32Array(data.numberOfFrames);
        data.copyTo(left, { planeIndex: 0 });
        outputs.push([data.format, data.numberOfChannels, data.numberOfFrames, data.timestamp, Array.from(left)]);
        data.close();
      },
      error: (e) => outputs.push('error ' + e.name),
    });
    decoder.configure({ codec: 'pcm-s16', sampleRate: 8000, numberOfChannels: 2 });
    decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: 5, data: new Int16Array([-32768, 0, 16384, 0]) }));
    await decoder.flush();
    decoder.configure({ codec: 'ulaw', sampleRate: 8000, numberOfChannels: 1 });
    decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: 9, data: new Uint8Array([0xff, 0x00]) }));
    await decoder.flush();
    out([decoder.state, decoder.decodeQueueSize, outputs]);
  `);
  assert.deepEqual(await said(doc), [
    'configured',
    0,
    [
      ['f32-planar', 2, 2, 5, [-1, 0.5]],
      ['f32-planar', 1, 2, 9, [0, -32124 / 32768]],
    ],
  ]);
});

test("an AudioDecoder's config is checked as it is given, and what it cannot decode closes it", async () => {
  const doc = await page(`
    const r = [];
    const init = () => ({ output: () => r.push('output'), error: (e) => r.push('error ' + e.name + ' ' + decoder.state) });
    let decoder = new AudioDecoder(init());
    try { decoder.configure({ codec: 'pcm-u8', sampleRate: 0, numberOfChannels: 1 }); } catch (e) { r.push(e.name); }
    try { decoder.configure({ codec: ' ', sampleRate: 8000, numberOfChannels: 1 }); } catch (e) { r.push(e.name); }
    try { decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: 0, data: new Uint8Array(1) })); } catch (e) { r.push(e.name); }
    try { new AudioDecoder({ output: () => {} }); } catch (e) { r.push(e.name); }
    const support = await AudioDecoder.isConfigSupported({ codec: 'mp3', sampleRate: 48000, numberOfChannels: 1, future: 1 });
    r.push(support.supported, Object.keys(support.config).sort().join(','));
    decoder.configure({ codec: 'vorbis', sampleRate: 48000, numberOfChannels: 2 });
    r.push(decoder.state);
    await decoder.flush().catch((e) => r.push('flush ' + e.name));
    decoder = new AudioDecoder(init());
    decoder.configure({ codec: 'pcm-u8', sampleRate: 8000, numberOfChannels: 1 });
    try { decoder.decode(new EncodedAudioChunk({ type: 'delta', timestamp: 0, data: new Uint8Array(1) })); } catch (e) { r.push(e.name); }
    decoder.close();
    try { decoder.close(); } catch (e) { r.push(e.name); }
    out(r);
  `);
  assert.deepEqual(await said(doc), [
    'TypeError',
    'TypeError',
    'InvalidStateError',
    'TypeError',
    false,
    'codec,numberOfChannels,sampleRate',
    'configured',
    'error NotSupportedError closed',
    'flush NotSupportedError',
    'DataError',
    'InvalidStateError',
  ]);
});

test('an AudioDecoder tells its outputs a task each, and a reset drops what is still to come', async () => {
  const doc = await page(`
    const r = [];
    let decoder;
    decoder = new AudioDecoder({
      output: (data) => { r.push('output ' + data.timestamp); data.close(); decoder.reset(); },
      error: (e) => r.push('error ' + e.name),
    });
    let dequeued = 0;
    decoder.ondequeue = () => { dequeued += 1; };
    decoder.configure({ codec: 'pcm-u8', sampleRate: 8000, numberOfChannels: 1 });
    decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: 1, data: new Uint8Array(4) }));
    decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: 2, data: new Uint8Array(4) }));
    r.push(decoder.decodeQueueSize <= 2);
    await decoder.flush().catch((e) => r.push('flush ' + e.name));
    r.push(decoder.state, decoder.decodeQueueSize, dequeued > 0);
    out(r);
  `);
  assert.deepEqual(await said(doc), [
    true,
    'output 1',
    'flush AbortError',
    'unconfigured',
    0,
    true,
  ]);
});

libavTest(
  'an AudioDecoder decodes Opus on the host, at 48 kHz whatever it was told',
  async () => {
    // a packet of a tone, as a call sends one: 20 ms, one channel
    const encoder = (await audioEncoder('OPUS'))!;
    const tone = new Float32Array(960).map((_, i) => 0.3 * Math.sin(i / 8));
    let packet: Uint8Array | undefined;
    for (let i = 0; i < 4 && !packet; i++)
      packet = (await encoder.encode(tone))[0];
    encoder.close();
    assert.ok(packet, 'libav.js encoded nothing');
    const doc = await page(`
    const bytes = Uint8Array.from(atob('${Buffer.from(packet).toString('base64')}'), (c) => c.charCodeAt(0));
    const r = [await AudioDecoder.isConfigSupported({ codec: 'opus', sampleRate: 44100, numberOfChannels: 1 }).then((s) => s.supported)];
    const decoder = new AudioDecoder({
      output: (data) => { r.push([data.sampleRate, data.numberOfFrames, data.timestamp]); data.close(); },
      error: (e) => r.push('error ' + e.name),
    });
    decoder.configure({ codec: 'opus', sampleRate: 44100, numberOfChannels: 1 });
    decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: 100, data: bytes }));
    await decoder.flush();
    decoder.close();
    out(r);
  `);
    assert.deepEqual(await said(doc), [true, [48000, 960, 100]]);
  },
);

libavTest(
  'a VideoDecoder decodes VP8 on the host, to an I420 frame of the size coded',
  async () => {
    // a 32 by 16 grey picture, a key frame
    const encoder = (await videoEncoder('VP8'))!;
    const y = new Uint8Array(32 * 16).fill(180);
    const c = new Uint8Array(16 * 8).fill(128);
    let packet: Uint8Array | undefined;
    for (let i = 0; i < 4 && !packet; i++) {
      packet = (
        await encoder.encode(
          {
            width: 32,
            height: 16,
            planes: [y, c, c],
            strides: [32, 16, 16],
            timestamp: i * 3000,
          },
          true,
          i * 3000,
        )
      )[0]?.data;
    }
    encoder.close();
    assert.ok(packet, 'libav.js encoded nothing');
    const doc = await page(`
    const bytes = Uint8Array.from(atob('${Buffer.from(packet).toString('base64')}'), (c) => c.charCodeAt(0));
    const r = [await VideoDecoder.isConfigSupported({ codec: 'vp8' }).then((s) => s.supported),
      await VideoDecoder.isConfigSupported({ codec: 'avc9.42001E' }).then((s) => s.supported)];
    const decoder = new VideoDecoder({
      output: (frame) => {
        const pixel = new Uint8Array(frame.allocationSize());
        frame.copyTo(pixel).then(() => r.push(Math.abs(pixel[0] - 180) < 4));
        r.push([frame.format, frame.codedWidth, frame.codedHeight, frame.timestamp, frame.colorSpace.matrix]);
      },
      error: (e) => r.push('error ' + e.name),
    });
    decoder.configure({ codec: 'vp8' });
    try { decoder.decode(new EncodedVideoChunk({ type: 'delta', timestamp: 0, data: bytes })); }
    catch (e) { r.push(e.name); }
    decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: 33, data: bytes }));
    await decoder.flush();
    decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: 66, data: new Uint8Array(0) }));
    await decoder.flush().catch((e) => r.push('flush ' + e.name));
    r.push(decoder.state);
    out(r);
  `);
    assert.deepEqual(await said(doc), [
      true,
      false,
      'DataError',
      ['I420', 32, 16, 33, 'bt709'],
      true,
      'error EncodingError',
      'flush EncodingError',
      'closed',
    ]);
  },
);

test("an encoder's picture is the frame's visible rect at the size coded, RGB in BT.601 at limited range", () => {
  // 4 by 2 of RGBA: two red pixels, two blue, over two rows alike
  const rgba = new Uint8Array(4 * 2 * 4);
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 4; x++) {
      rgba.set(x < 2 ? [255, 0, 0, 255] : [0, 0, 255, 255], (y * 4 + x) * 4);
    }
  }
  const source = {
    format: 'RGBA',
    width: 4,
    height: 2,
    layout: [{ offset: 0, stride: 16 }],
    visible: { x: 0, y: 0, width: 4, height: 2 },
  };
  const picture = encoderPicture(source, rgba, 4, 2)!;
  // Y, then one row of Cb and one of Cr, two samples each
  assert.deepEqual(
    [...picture],
    [81, 81, 41, 41, 81, 81, 41, 41, 90, 240, 240, 110],
  );
  // BGRA is the same picture with its bytes the other way round
  const bgra = rgba.map((v, i) =>
    i % 4 === 3 ? v : rgba[i - (i % 4) + (2 - (i % 4))],
  );
  assert.deepEqual(
    [...encoderPicture({ ...source, format: 'BGRA' }, bgra, 4, 2)!],
    [...picture],
  );
  // its right half alone, scaled to 2 by 2: blue all over
  assert.deepEqual(
    [
      ...encoderPicture(
        { ...source, visible: { x: 2, y: 0, width: 2, height: 2 } },
        rgba,
        2,
        2,
      )!,
    ],
    [41, 41, 41, 41, 240, 110],
  );
  // I420 keeps its numbers, and NV12's chroma is read across
  const i420 = Uint8Array.from([10, 20, 30, 40, 100, 200]);
  const yuv = {
    format: 'I420',
    width: 2,
    height: 2,
    layout: [
      { offset: 0, stride: 2 },
      { offset: 4, stride: 1 },
      { offset: 5, stride: 1 },
    ],
    visible: { x: 0, y: 0, width: 2, height: 2 },
  };
  assert.deepEqual([...encoderPicture(yuv, i420, 2, 2)!], [...i420]);
  const nv12 = {
    ...yuv,
    format: 'NV12',
    layout: [
      { offset: 0, stride: 2 },
      { offset: 4, stride: 2 },
    ],
  };
  assert.deepEqual([...encoderPicture(nv12, i420, 2, 2)!], [...i420]);
  // ten bits of I420P10 are eight
  const p10 = new Uint8Array(12);
  new DataView(p10.buffer).setUint16(0, 1020, true);
  const deep = encoderPicture(
    {
      ...yuv,
      format: 'I420P10',
      layout: [
        { offset: 0, stride: 4 },
        { offset: 8, stride: 2 },
        { offset: 10, stride: 2 },
      ],
    },
    p10,
    2,
    2,
  )!;
  assert.equal(deep[0], 255);
  assert.equal(encoderPicture({ ...source, format: 'XYZW' }, rgba, 4, 2), null);
});

test("a VideoEncoder's config is checked as it is given, and what libvpx does not do is unsupported", async () => {
  const doc = await page(`
    const r = [];
    for (const config of [{ codec: 'vp8', width: 0, height: 4 }, { codec: ' ', width: 4, height: 4 },
      { codec: 'vp8', width: 4, height: 4, bitrate: 0 }, { codec: 'vp8', width: 4, height: 4, displayWidth: 0 }, { width: 4, height: 4 }]) {
      try { await VideoEncoder.isConfigSupported(config); r.push('took'); } catch (e) { r.push(e.name); }
    }
    for (const config of [{ codec: 'vp8', width: 64, height: 64, bitrateMode: 'quantizer' },
      { codec: 'vp8', width: 64, height: 64, hardwareAcceleration: 'prefer-hardware' },
      { codec: 'vp8', width: 64, height: 64, alpha: 'keep' },
      { codec: 'vp8', width: 64, height: 64, scalabilityMode: 'L2T1' },
      { codec: 'vp09.01.10.08', width: 64, height: 64 },
      { codec: 'vp8', width: 100000, height: 64 }]) {
      r.push((await VideoEncoder.isConfigSupported(config)).supported);
    }
    const { config } = await VideoEncoder.isConfigSupported({ codec: 'vp8', width: 64, height: 48, extra: 1, avc: { format: 'annexb' } });
    r.push(config);
    const encoder = new VideoEncoder({ output() {}, error: (e) => r.push('error ' + e.name) });
    try { encoder.encode(new VideoFrame(new Uint8Array(4 * 4 * 4), { format: 'RGBA', codedWidth: 4, codedHeight: 4, timestamp: 0 })); }
    catch (e) { r.push(e.name); }
    encoder.configure({ codec: 'bogus', width: 4, height: 4 });
    await encoder.flush().catch((e) => r.push('flush ' + e.name));
    r.push(encoder.state);
    out(r);
  `);
  assert.deepEqual(await said(doc), [
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    false,
    false,
    false,
    false,
    false,
    false,
    {
      codec: 'vp8',
      width: 64,
      height: 48,
      hardwareAcceleration: 'no-preference',
      alpha: 'discard',
      bitrateMode: 'variable',
      latencyMode: 'quality',
      avc: { format: 'annexb' },
    },
    'InvalidStateError',
    'error NotSupportedError',
    'flush NotSupportedError',
    'closed',
  ]);
});

libavTest(
  'a VideoEncoder codes VP8 on the host, says how to decode it, and keeps to its first orientation',
  async () => {
    const doc = await page(`
    const r = [];
    const frame = (timestamp, init) => {
      const canvas = new OffscreenCanvas(32, 32);
      const c = canvas.getContext('2d');
      c.fillStyle = 'rgb(200, 40, 40)';
      c.fillRect(0, 0, 32, 32);
      return new VideoFrame(canvas, { timestamp, duration: 10, ...init });
    };
    const chunks = [];
    const encoder = new VideoEncoder({
      output: (chunk, metadata) => chunks.push([chunk, metadata]),
      error: (e) => r.push('error ' + e.name),
    });
    encoder.configure({ codec: 'vp8', width: 16, height: 16, scalabilityMode: 'L1T2', displayWidth: 32, displayHeight: 16 });
    for (let i = 0; i < 4; i++) {
      const f = frame(i * 100, { rotation: 90 });
      encoder.encode(f, { keyFrame: i === 0 });
      f.close();
    }
    try { encoder.encode(frame(500)); } catch (e) { r.push(e.name); }
    await encoder.flush();
    r.push(chunks.map(([c, m]) => [c.type, c.timestamp, c.duration, m.svc.temporalLayerId]));
    const config = chunks[0][1].decoderConfig;
    r.push(config, chunks.slice(1).some(([, m]) => m.decoderConfig));
    // and back through a decoder told what the encoder said
    const decoder = new VideoDecoder({
      output: async (f) => {
        const rgba = new Uint8Array(f.allocationSize({ format: 'RGBA' }));
        await f.copyTo(rgba, { format: 'RGBA' });
        r.push([f.codedWidth, f.rotation, Math.abs(rgba[0] - 200) < 8, Math.abs(rgba[1] - 40) < 8]);
        f.close();
      },
      error: (e) => r.push('decoder ' + e.name),
    });
    decoder.configure(config);
    decoder.decode(chunks[0][0]);
    await decoder.flush();
    out(r);
  `);
    assert.deepEqual(await said(doc), [
      'DataError',
      [
        ['key', 0, 10, 0],
        ['delta', 100, 10, 1],
        ['delta', 200, 10, 0],
        ['delta', 300, 10, 1],
      ],
      {
        codec: 'vp8',
        codedWidth: 16,
        codedHeight: 16,
        displayAspectWidth: 32,
        displayAspectHeight: 16,
        colorSpace: {
          primaries: 'smpte170m',
          transfer: 'smpte170m',
          matrix: 'smpte170m',
          fullRange: false,
        },
        rotation: 90,
        flip: false,
      },
      false,
      [16, 90, true, true],
    ]);
  },
);

test('Opus packets come apart into their frames, and packets of one configuration go together', () => {
  // TOC: config 31 (CELT, fullband, 20 ms), stereo
  const toc = (31 << 3) | 4;
  const one = Uint8Array.from([toc, 1, 2, 3]);
  const two = Uint8Array.from([toc, 4, 5]);
  assert.deepEqual(
    opusFrames(one)!.frames.map((f) => [...f]),
    [[1, 2, 3]],
  );
  // code 1, two frames alike; code 2, the first one's length said
  assert.deepEqual(
    opusFrames(Uint8Array.from([toc | 1, 7, 8, 9, 10]))!.frames.map((f) => [
      ...f,
    ]),
    [
      [7, 8],
      [9, 10],
    ],
  );
  assert.deepEqual(
    opusFrames(Uint8Array.from([toc | 2, 1, 7, 8, 9]))!.frames.map((f) => [
      ...f,
    ]),
    [[7], [8, 9]],
  );
  // code 3 of constant size, padded by two bytes
  assert.deepEqual(
    opusFrames(Uint8Array.from([toc | 3, 0x40 | 2, 2, 1, 2, 0, 0]))!.frames.map(
      (f) => [...f],
    ),
    [[1], [2]],
  );
  const joined = opusJoin([one, two])!;
  assert.deepEqual([...joined], [toc | 3, 0x80 | 2, 3, 1, 2, 3, 4, 5]);
  assert.deepEqual(
    opusFrames(joined)!.frames.map((f) => [...f]),
    [
      [1, 2, 3],
      [4, 5],
    ],
  );
  // a frame of 300 bytes has its length in two
  const long = new Uint8Array(301);
  long[0] = toc;
  const big = opusJoin([long, two])!;
  assert.deepEqual([...big.subarray(0, 4)], [toc | 3, 0x82, 252, 12]);
  assert.equal(opusFrames(big)!.frames[0].byteLength, 300);
  // packets of another configuration, or of one channel, are no one packet
  assert.equal(opusJoin([one, Uint8Array.from([toc & ~4, 1])]), null);
  assert.equal(opusFrames(new Uint8Array(0)), null);
});

test("an AudioEncoder's config is checked as Opus's registration has it", async () => {
  const doc = await page(`
    const r = [];
    const base = { codec: 'opus', sampleRate: 48000, numberOfChannels: 2 };
    for (const config of [{ ...base, sampleRate: 0 }, { ...base, numberOfChannels: 0 }, { ...base, bitrate: 1 },
      { ...base, opus: { complexity: 11 } }, { ...base, opus: { frameDuration: 2501 } }, { ...base, opus: { packetlossperc: 101 } },
      { codec: 'opus', sampleRate: 48000 }]) {
      try { await AudioEncoder.isConfigSupported(config); r.push('took'); } catch (e) { r.push(e.name); }
    }
    for (const config of [{ ...base, sampleRate: 1 }, { ...base, numberOfChannels: 1024 }, { ...base, codec: 'mp4a.40.2' },
      { ...base, opus: { format: 'ogg' } }]) {
      r.push((await AudioEncoder.isConfigSupported(config)).supported);
    }
    r.push((await AudioEncoder.isConfigSupported({ ...base, opus: { frameDuration: 7500 }, other: 1 })).config);
    out(r);
  `);
  assert.deepEqual(await said(doc), [
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    false,
    false,
    false,
    false,
    {
      codec: 'opus',
      sampleRate: 48000,
      numberOfChannels: 2,
      bitrateMode: 'variable',
      opus: {
        application: 'audio',
        complexity: 9,
        format: 'opus',
        frameDuration: 7500,
        packetlossperc: 0,
        signal: 'auto',
        usedtx: false,
        useinbandfec: false,
      },
    },
  ]);
});

libavTest(
  'an AudioEncoder codes Opus on the host in chunks as long as asked, which decode as they were',
  async () => {
    const doc = await page(`
    const r = [];
    const tone = (timestamp, frames, rate, channels) => {
      const samples = new Float32Array(frames * channels);
      for (let c = 0; c < channels; c++) {
        for (let i = 0; i < frames; i++) samples[c * frames + i] = 0.5 * Math.sin((2 * Math.PI * 200 * i) / rate);
      }
      return new AudioData({ timestamp, data: samples, numberOfFrames: frames, numberOfChannels: channels, sampleRate: rate, format: 'f32-planar' });
    };
    const chunks = [];
    const encoder = new AudioEncoder({ output: (chunk, metadata) => chunks.push([chunk, metadata]), error: (e) => r.push('error ' + e.name) });
    encoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2, opus: { frameDuration: 7500 } });
    encoder.encode(tone(-5000, 4800, 48000, 2));
    encoder.encode(tone(95000, 4800, 48000, 2));
    await encoder.flush();
    const config = chunks[0][1].decoderConfig;
    const head = new Uint8Array(config.description);
    r.push(String.fromCharCode(...head.subarray(0, 8)), head[9], config.sampleRate);
    r.push(chunks[0][0].timestamp, chunks[1][0].timestamp, chunks.every(([c]) => c.duration === 7500 && c.type === 'key'));
    r.push(chunks.length * 7500 >= 200000, chunks.slice(1).some(([, m]) => m.decoderConfig));
    // through a decoder told what the encoder said
    let frames = 0;
    let loud = 0;
    const decoder = new AudioDecoder({
      output: (d) => {
        const pcm = new Float32Array(d.numberOfFrames * d.numberOfChannels);
        d.copyTo(pcm, { planeIndex: 0 });
        frames += d.numberOfFrames;
        loud = Math.max(loud, ...pcm.map(Math.abs));
        r.push(d.format);
        d.close();
      },
      error: (e) => r.push('decoder ' + e.name),
    });
    decoder.configure(config);
    for (const [chunk] of chunks) decoder.decode(chunk);
    await decoder.flush();
    // all of what was coded, less libopus's lookahead, which the decoder
    // takes off its start
    r.push(frames >= 9600 - 312 && frames <= chunks.length * 360, loud > 0.3);
    // a rate libopus does not code is resampled; data unlike the config closes it
    const odd = [];
    const other = new AudioEncoder({ output: (chunk) => odd.push(chunk.duration), error: (e) => r.push('other ' + e.name) });
    other.configure({ codec: 'opus', sampleRate: 13000, numberOfChannels: 1 });
    other.encode(tone(0, 1300, 13000, 1));
    await other.flush();
    r.push(odd.length > 0 && odd.every((d) => d === 20000));
    other.encode(tone(0, 1300, 13000, 2));
    await other.flush().catch((e) => r.push('flush ' + e.name));
    r.push(other.state);
    out(r);
  `);
    const r = (await said(doc)) as unknown[];
    assert.deepEqual(r.slice(0, 8), [
      'OpusHead',
      2,
      48000,
      -5000,
      2500,
      true,
      true,
      false,
    ]);
    assert.equal(r[8], 'f32');
    assert.deepEqual(r.slice(-6), [
      true,
      true,
      true,
      'other EncodingError',
      'flush EncodingError',
      'closed',
    ]);
  },
);

libavTest(
  'a VP9 VideoEncoder codes each frame at the quantizer it is handed',
  async () => {
    // WPT's per-frame-qp-encoding: bitrateMode "quantizer" was unsupported
    const doc = await page(`
    const config = { codec: 'vp09.00.10.08', width: 64, height: 64, bitrateMode: 'quantizer', framerate: 30 };
    const supported = async (more) =>
      (await VideoEncoder.isConfigSupported({ ...config, ...more })).supported;
    const r = [await supported({}), await supported({ codec: 'vp8' }), await supported({ scalabilityMode: 'L1T2' })];
    const chunks = [];
    const encoder = new VideoEncoder({ output: (c) => chunks.push(c), error: (e) => r.push('error ' + e.name) });
    encoder.configure(config);
    const noise = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < noise.length; i += 1) noise[i] = i % 4 === 3 ? 255 : (i * i * 31) >> 5;
    const encode = (at, quantizer) => {
      const frame = new VideoFrame(noise, { format: 'RGBA', codedWidth: 64, codedHeight: 64, timestamp: at });
      encoder.encode(frame, { vp9: { quantizer } });
      frame.close();
    };
    encode(0, 5); encode(1, 5); encode(2, 60);
    await encoder.flush();
    r.push(chunks.map((c) => c.type + c.timestamp).join());
    r.push(chunks[0].byteLength > 2 * chunks[2].byteLength);
    out(r);
  `);
    assert.deepEqual(await said(doc), [
      true,
      false,
      false,
      'key0,delta1,key2',
      true,
    ]);
  },
);

/** What a page finds of AV1's support, a codec string a line. */
const AV1_SUPPORT = `
    const size = { width: 64, height: 64 };
    const decodes = async (codec) => (await VideoDecoder.isConfigSupported({ codec })).supported;
    const encodes = async (codec, more) => (await VideoEncoder.isConfigSupported({ codec, ...size, ...more })).supported;
`;

test('an AV1 sequence header says its colours, whatever is in front of it', () => {
  const hex = (text: string) => Uint8Array.from(Buffer.from(text, 'hex'));
  // libaom's, its temporal delimiter in front: BT.601 at limited range, and
  // one that says nothing
  assert.deepEqual(av1Colour(hex('12000a0d00000002afff9b5f220c0c0c08')), {
    primaries: 'smpte170m',
    transfer: 'smpte170m',
    matrix: 'smpte170m',
    fullRange: false,
  });
  assert.deepEqual(av1Colour(hex('12000a0a00000002afff9b5f2008')), {
    primaries: null,
    transfer: null,
    matrix: null,
    fullRange: false,
  });
  // cut short, a frame alone, and nothing
  assert.equal(av1Colour(hex('0a0400000002')), null);
  assert.equal(av1Colour(hex('12003203001020')), null);
  assert.equal(av1Colour(new Uint8Array(0)), null);
});

av1Test(
  'AV1 is coded both ways, its colours read from its stream and each frame at its own quantizer',
  async () => {
    // WPT's full-cycle-test?av1 and per-frame-qp-encoding?av1
    const doc = await page(`${AV1_SUPPORT}
    const r = [];
    const main = 'av01.0.04M.08';
    r.push([await decodes(main), await decodes('av01.0.04M.08.0.110.09.16.09.0'), await decodes('av01.1.04M.08.0.000'), await encodes(main), await encodes(main, { bitrateMode: 'quantizer' })]);
    // ten bits, no tier, a high tier under level 4, a level that is none,
    // monochrome, another profile to encode and layers there are none of
    r.push([await decodes('av01.0.04M.10'), await decodes('av01.0.04.08'), await decodes('av01.0.04H.08'), await decodes('av01.0.24M.08'), await decodes('av01.0.04M.08.1'), await encodes('av01.1.04M.08'), await encodes(main, { scalabilityMode: 'L1T2' }), await encodes(main, { hardwareAcceleration: 'prefer-hardware' })]);
    const chunks = [];
    const encoder = new VideoEncoder({ output: (c, m) => chunks.push([c, m]), error: (e) => r.push('error ' + e.message) });
    const encode = (at, colour, options) => {
      const canvas = new OffscreenCanvas(64, 64);
      const c = canvas.getContext('2d');
      c.fillStyle = colour;
      c.fillRect(0, 0, 64, 64);
      const frame = new VideoFrame(canvas, { timestamp: at });
      encoder.encode(frame, options);
      frame.close();
    };
    encoder.configure({ codec: main, ...size });
    encode(0, 'rgb(200, 40, 40)');
    encode(1, 'rgb(40, 40, 200)');
    await encoder.flush();
    encoder.configure({ codec: main, ...size, bitrateMode: 'quantizer' });
    encode(2, 'green', { av1: { quantizer: 5 }, vp9: { quantizer: 9 } });
    encode(3, 'green', { av1: { quantizer: 5 }, vp9: { quantizer: 10 } });
    encode(4, 'green', { av1: { quantizer: 50 } });
    await encoder.flush();
    r.push(chunks.map(([c]) => c.type + c.timestamp).join());
    const decoder = new VideoDecoder({
      output: async (f) => {
        const { primaries, transfer, matrix, fullRange } = f.colorSpace;
        const rgba = new Uint8Array(f.allocationSize({ format: 'RGBA' }));
        await f.copyTo(rgba, { format: 'RGBA' });
        r.push([f.timestamp, f.format, f.codedWidth, primaries, transfer, matrix, fullRange, Math.abs(rgba[0] - (f.timestamp ? 40 : 200)) < 10]);
        f.close();
      },
      error: (e) => r.push('decoder ' + e.name),
    });
    // told no colour space
    decoder.configure({ codec: main });
    decoder.decode(chunks[0][0]);
    decoder.decode(chunks[1][0]);
    await decoder.flush();
    // a chunk that is no AV1 closes it
    decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: 9, data: new Uint8Array(40).fill(255) }));
    await decoder.flush().catch((e) => r.push('flush ' + e.name));
    r.push(decoder.state);
    out(r);
  `);
    const space = ['smpte170m', 'smpte170m', 'smpte170m', false, true];
    assert.deepEqual(await said(doc), [
      [true, true, true, true, true],
      [false, false, false, false, false, false, false, false],
      'key0,delta1,key2,delta3,key4',
      [0, 'I420', 64, ...space],
      [1, 'I420', 64, ...space],
      'decoder EncodingError',
      'flush EncodingError',
      'closed',
    ]);
  },
);

libavTest(
  'without the build that codes it AV1 is unsupported, and VP9 as it was',
  async (t) => {
    const module = LIBAV_MODULES['av1-opus'];
    LIBAV_MODULES['av1-opus'] = 'no-such-libav';
    t.after(() => {
      LIBAV_MODULES['av1-opus'] = module;
      codecThreads.absent.clear();
    });
    const doc = await page(`${AV1_SUPPORT}
    const r = [await decodes('av01.0.04M.08'), await encodes('av01.0.04M.08'), await decodes('vp09.00.10.08'), await encodes('vp09.00.10.08')];
    const decoder = new VideoDecoder({ output: () => {}, error: (e) => { r.push(e.name, decoder.state); out(r); } });
    decoder.configure({ codec: 'av01.0.04M.08' });
  `);
    assert.deepEqual(await said(doc), [
      false,
      false,
      true,
      true,
      'NotSupportedError',
      'closed',
    ]);
  },
);

test("WebCodecs' interfaces have the shapes their IDL gives them, and a CSS image makes no frame", async () => {
  // WPT's webcodecs/idlharness and videoFrame-canvasImageSource
  const doc = await page(`
    const get = (k, n) => Object.getOwnPropertyDescriptor(k.prototype, n).get.name;
    const r = [
      VideoEncoder.length, AudioData.length, VideoColorSpace.length,
      VideoDecoder.isConfigSupported.length, VideoDecoder.prototype.configure.length,
      AudioData.prototype.copyTo.length, VideoFrame.prototype.copyTo.length,
      get(AudioEncoder, 'encodeQueueSize'), get(VideoDecoder, 'ondequeue'),
    ];
    const p = document.getElementById('out');
    p.style.backgroundImage = 'url("data:image/gif;base64,")';
    try { new VideoFrame(p.computedStyleMap().get('background-image'), { timestamp: 0 }); }
    catch (e) { r.push(e.name); }
    out(r);
  `);
  assert.deepEqual(await said(doc), [
    1,
    1,
    0,
    1,
    1,
    2,
    1,
    'get encodeQueueSize',
    'get ondequeue',
    'SecurityError',
  ]);
});

test('an ImageDecoder takes the buffers it is transferred, and a context holds its tone mapping', async () => {
  const gif = gifBytes({
    width: 2,
    height: 2,
    palette: [
      [255, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ],
    frames: [{ pixels: [0, 0, 0, 0], delay: 3 }],
  });
  const doc = await page(
    `var bytes = Uint8Array.from(${JSON.stringify([...gif])});` +
      'var spare = new ArrayBuffer(4), r = [];' +
      'function threw(f) { try { f(); return "none" } catch (e) { return e.name } }' +
      'r.push(threw(function () { new ImageDecoder({ data: bytes, type: "image/gif", transfer: [spare, spare] }) }),' +
      '  threw(function () { new ImageDecoder({ data: new Uint8Array(0), type: "image/gif", transfer: [spare] }) }), spare.byteLength);' +
      'var d = new ImageDecoder({ data: bytes, type: "image/gif", transfer: [bytes.buffer, spare] });' +
      'r.push((await d.decode()).image.codedWidth);' +
      'var gl = document.createElement("canvas").getContext("webgl");' +
      'r.push(gl.drawingBufferToneMapping().mode, gl.drawingBufferToneMapping({ mode: "extended" }).mode,' +
      '  threw(function () { gl.drawingBufferToneMapping({ mode: "no" }) }), gl.drawingBufferToneMapping().mode,' +
      '  gl.drawingBufferToneMapping({}).mode);' +
      // and a texture is bound to the unit that is active
      'var tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.activeTexture(gl.TEXTURE1);' +
      'r.push(gl.getParameter(gl.TEXTURE_BINDING_2D)); gl.activeTexture(gl.TEXTURE0);' +
      'r.push(gl.getParameter(gl.TEXTURE_BINDING_2D) === tex);' +
      'out(r);',
  );
  assert.deepEqual(await said(doc), [
    'DataCloneError',
    'TypeError',
    4,
    2,
    'standard',
    'extended',
    'TypeError',
    'extended',
    'standard',
    null,
    true,
  ]);
});
