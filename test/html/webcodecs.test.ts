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
  audioEncoder,
  loadLibAV,
  videoEncoder,
} from '../../src/html/media-codecs.js';
import { FONTS, findById, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;
/** Where libav.js, the optional peer the host codes Opus and FLAC with, is
 *  installed. */
const libavTest =
  SCRIPTS_CONTAINED && (await loadLibAV()) ? nodeTest : nodeTest.skip;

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
