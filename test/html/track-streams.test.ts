// MediaStreamTrack Insertable Media Processing using Streams
// (`src/html/scripts/track-streams.ts`, `track-frames.ts`): a track's frames
// read as a stream and a track made of frames, in a page and in its worker,
// over the fake devices. WPT's `mediacapture-insertable-streams` holds the
// rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import {
  Html,
  fakeMediaDevices,
  preloadHtmlScripts,
} from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import {
  frameFromText,
  frameToText,
} from '../../src/html/scripts/track-frames.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();
const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What the page and its worker both have: a frame of one colour. */
const SHARED =
  'function frame(t, rgb, w, h) { var c = new OffscreenCanvas(w || 32, h || 16); var x = c.getContext("2d"); x.fillStyle = rgb || "rgb(50,100,150)"; x.fillRect(0, 0, 32, 16); return new VideoFrame(c, { timestamp: t }); }' +
  'function pause(ms) { return new Promise(function (go) { setTimeout(go, ms); }); }' +
  'function near(px, rgb) { return rgb.every(function (v, i) { return Math.abs(px[i] - v) < 6; }); }';

/** A page's script, run until it logs `done`: every line it logged. */
async function run(script: string, worker = ''): Promise<string[]> {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source:
        `<video id="v" width="32" height="16" muted></video><script>${SHARED}` +
        'function log() { console.log([].slice.call(arguments).join("|")); }' +
        `var W = ${JSON.stringify(SHARED + worker).replace(/</g, '\\u003c')};` +
        'function start() { return new Worker(URL.createObjectURL(new Blob([W], { type: "text/javascript" }))); }' +
        'function heard(w) { return new Promise(function (go) { w.onmessage = function (e) { go(e.data); }; }); }' +
        `(async function () { try { ${script} } catch (e) { log("failed", e.name, e.message); } log("done"); })();` +
        '</script>',
      partial: false,
      baseUrl: 'https://page.test/',
      scripts: {
        mediaDevices: fakeMediaDevices(),
        log: (_level: string, text: string) => void logs.push(text),
      },
    }),
    FONTS ? { width: 100, height: 50, fonts: FONTS } : { backend: 'mock' },
  );
  const end = Date.now() + 15000;
  while (!logs.includes('done') && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.ok(
    logs.includes('done') && !logs.some((l) => l.startsWith('failed')),
    `the page failed:\n${logs.join('\n')}`,
  );
  return logs.slice(0, -1);
}

test('a processor reads a camera’s frames and a microphone’s sound, and closes as the track stops', async () => {
  const logs = await run(`
    var stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    for (var track of stream.getTracks()) {
      var reader = new MediaStreamTrackProcessor({ track: track }).readable.getReader();
      var got = await reader.read();
      log(track.kind, Object.prototype.toString.call(got.value), (got.value.codedWidth || got.value.numberOfFrames) > 0);
      got.value.close();
      track.stop();
      await reader.closed;
      log('closed', (await reader.read()).done);
    }
    try { new MediaStreamTrackProcessor({ track: track }); } catch (e) { log(e.name); }
    try { new MediaStreamTrackProcessor({}); } catch (e) { log(e.name); }
  `);
  assert.deepStrictEqual(logs.sort(), [
    'InvalidStateError',
    'TypeError',
    'audio|[object AudioData]|true',
    'closed|true',
    'closed|true',
    'video|[object VideoFrame]|true',
  ]);
});

test('a frame written to a generator is its track’s and closed, one of another kind is a TypeError, and the last track stopped closes the stream', async () => {
  const logs = await run(`
    var g = new MediaStreamTrackGenerator('video');
    log(g instanceof MediaStreamTrack, g.kind, g.readyState, typeof VideoTrackGenerator);
    var reader = new MediaStreamTrackProcessor({ track: g }).readable.getReader();
    var w = g.writable.getWriter();
    var f = frame(7);
    await w.write(f);
    log('closed', f.codedWidth);
    var out = (await reader.read()).value;
    var c = new OffscreenCanvas(32, 16), x = c.getContext('2d');
    x.drawImage(out, 0, 0);
    log('read', out.timestamp, out.displayWidth, out.displayHeight, near(x.getImageData(9, 9, 1, 1).data, [50, 100, 150]));
    log('size', g.getSettings().width);
    var copy = g.clone();
    g.stop();
    await w.write(frame(8));
    copy.stop();
    await w.closed;
    await w.write(frame(9)).catch(function (e) { log('late', e.name); });
    var bad = new MediaStreamTrackGenerator({ kind: 'audio' });
    await bad.writable.getWriter().write(frame(1)).catch(function (e) { log('kind', e.name); });
    for (var init of [undefined, 'text', {}]) try { new MediaStreamTrackGenerator(init); } catch (e) { log(e.name); }
  `);
  assert.deepStrictEqual(logs, [
    'true|video|live|undefined',
    'closed|0',
    'read|7|32|16|true',
    'size|32',
    'late|TypeError',
    'kind|TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
  ]);
});

test('a processor holds as many frames as it is told, the newest, and none of a disabled track', async () => {
  const logs = await run(`
    var g = new MediaStreamTrackGenerator('video');
    var one = new MediaStreamTrackProcessor({ track: g });
    var three = new MediaStreamTrackProcessor({ track: g, maxBufferSize: 3 });
    var w = g.writable.getWriter();
    for (var i = 1; i <= 4; i++) await w.write(frame(i));
    await pause(0);
    log('one', one.totalFrames, one.discardedFrames, (await one.readable.getReader().read()).value.timestamp);
    var r = three.readable.getReader(), seen = [];
    for (i = 0; i < 3; i++) seen.push((await r.read()).value.timestamp);
    log('three', three.discardedFrames, seen);
    g.enabled = false;
    var next = r.read();
    await w.write(frame(5));
    await pause(0);
    g.enabled = true;
    await w.write(frame(6));
    log('enabled', (await next).value.timestamp);
    g.stop();
  `);
  assert.deepStrictEqual(logs, ['one|4|3|4', 'three|1|2,3,4', 'enabled|6']);
});

test('a worker’s generator’s track is shown by a <video> of the page it is handed to, and stops it from there', async () => {
  const logs = await run(
    `
    var w = start(), first = heard(w);
    var track = await first;
    var v = document.getElementById('v');
    v.srcObject = new MediaStream([track]);
    var shown = new Promise(function (go) { v.requestVideoFrameCallback(go); });
    v.play();
    await shown;
    var c = document.createElement('canvas'); c.width = 32; c.height = 16;
    var x = c.getContext('2d');
    x.drawImage(v, 0, 0);
    log('shown', v.videoWidth, v.videoHeight, near(x.getImageData(9, 9, 1, 1).data, [50, 100, 150]));
    var over = heard(w);
    track.stop();
    log(await over);
  `,
    `var g = new VideoTrackGenerator(), w = g.writable.getWriter();
     w.write(frame(1));
     w.closed.then(function () { postMessage('closed'); });
     postMessage(g.track, [g.track]);`,
  );
  assert.deepStrictEqual(logs, ['shown|32|16|true', 'closed']);
});

test('a camera’s track handed to a worker is read there, and a generator muted there drops what it is written', async () => {
  const logs = await run(
    `
    var stream = await navigator.mediaDevices.getUserMedia({ video: true });
    var track = stream.getVideoTracks()[0];
    var w = start(), answer = heard(w);
    w.postMessage(track, [track]);
    log(await answer);
  `,
    `onmessage = async function (e) {
       var reader = new MediaStreamTrackProcessor({ track: e.data }).readable.getReader();
       var out = [(await reader.read()).value.codedWidth > 0];
       e.data.stop();
       await reader.closed;
       var g = new VideoTrackGenerator(), w = g.writable.getWriter();
       var read = new MediaStreamTrackProcessor(g).readable.getReader();
       var muted = new Promise(function (go) { g.track.onmute = go; });
       g.muted = true;
       w.write(frame(1));
       await muted;
       out.push(g.track.muted);
       g.muted = false;
       w.write(frame(2));
       out.push((await read.read()).value.timestamp);
       postMessage(out.join());
     };`,
  );
  assert.deepStrictEqual(logs, ['true,true,2']);
});

nodeTest(
  'a frame crosses as it was, and a header that lies is no frame',
  () => {
    const planes = [
      Uint8Array.from({ length: 12 }, (_, i) => i),
      new Uint8Array([90, 91]),
      new Uint8Array([120, 121]),
    ];
    const frame = {
      format: 'I420' as const,
      width: 3,
      height: 3,
      planes: [planes[0], new Uint8Array([90, 91, 92, 93]), new Uint8Array(4)],
      strides: [4, 2, 2],
      colorSpace: 'bt709' as const,
      range: 'full' as const,
      timestamp: 5,
    };
    assert.deepStrictEqual(frameFromText(frameToText(frame)), frame);
    const sound = {
      sampleRate: 48000,
      frames: 2,
      channels: [new Float32Array([0.5, -1]), new Float32Array([0, 1])],
      timestamp: 9,
    };
    assert.deepStrictEqual(frameFromText(frameToText(sound)), sound);
    const [head, bytes] = frameToText(frame).split('|');
    for (const lie of [
      { width: 300 },
      { height: 1e9 },
      { format: 'constructor' },
      { layout: [{ offset: -8, stride: 4 }] },
    ]) {
      const text = JSON.stringify({ ...JSON.parse(head), ...lie });
      assert.strictEqual(frameFromText(`${text}|${bytes}`), null, text);
    }
    assert.strictEqual(frameFromText('nothing'), null);
  },
);
