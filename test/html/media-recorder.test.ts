// <Html scripts>' MediaStream Recording (`src/html/scripts/mediarecorder.ts`
// in the page, `recorders.ts` on the host): a canvas's `captureStream()`
// recorded as WebM, the recorder's states, checks and events, and the types
// it says it records.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What an async function of the page's comes to, through JSON. */
async function inPage(body: string, code: string): Promise<unknown> {
  const page = await scriptedPage(
    `${body}<script>(async function () {${code}})().then(
      function (v) { console.log("out " + JSON.stringify(v)); },
      function (e) { console.log("out " + JSON.stringify(String(e))); });</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

test('MediaRecorder records a canvas track as WebM, in the order of events the specification has, and says which types it records', async () => {
  const out = (await inPage(
    '<canvas id="c" width="16" height="16"></canvas>',
    `
    const throws = (f) => { try { f(); return 'ok'; } catch (e) { return e.name; } };
    const canvas = document.getElementById('c');
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream();
    let drawing = true;
    (function draw() {
      ctx.fillStyle = 'green';
      ctx.fillRect(0, 0, 16, 16);
      if (drawing) requestAnimationFrame(draw);
    })();
    const types = [
      '', 'video/webm', 'video/webm;codecs=vp8', 'video/webm; codecs="vp9.0, opus"',
      'audio/webm;codecs=opus', 'video/mp4;codecs=avc1.64003E', 'video/webm;codecs=av02',
      'video/pineapple',
    ].map((t) => MediaRecorder.isTypeSupported(t));
    const made = [
      throws(() => new MediaRecorder(stream, { mimeType: 'video/mp4' })),
      throws(() => new MediaRecorder(stream, { mimeType: 'video/webm;codecs=av02' })),
      throws(() => new MediaRecorder(new MediaStream()).start()),
      throws(() => new MediaRecorder(stream, { mimeType: 'audio/webm' }).start()),
    ];
    const recorder = new MediaRecorder(stream);
    const events = [];
    for (const type of ['start', 'pause', 'resume', 'dataavailable', 'stop', 'error']) {
      recorder.addEventListener(type, () => events.push(type + ':' + recorder.state));
    }
    const blobs = [];
    recorder.ondataavailable = (e) => blobs.push(e.data);
    const before = recorder.mimeType;
    recorder.start();
    const inactive = throws(() => recorder.start());
    await new Promise((r) => recorder.onstart = r);
    const after = recorder.mimeType;
    await new Promise((r) => setTimeout(r, 300));
    recorder.pause();
    recorder.resume();
    const stopped = new Promise((r) => recorder.onstop = r);
    recorder.stop();
    await stopped;
    drawing = false;
    const blob = blobs[blobs.length - 1];
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const text = String.fromCharCode.apply(null, Array.from(bytes));
    return {
      types, made, before, after, inactive, events,
      type: blob.type,
      magic: Array.from(bytes.slice(0, 4)),
      vp8: text.includes('V_VP8'),
      tag: Object.prototype.toString.call(recorder),
      idle: [throws(() => recorder.pause()), throws(() => recorder.requestData())],
    };
    `,
  )) as Record<string, unknown>;
  assert.deepEqual(out.types, [
    true,
    true,
    true,
    true,
    true,
    false,
    false,
    false,
  ]);
  // a codec too new to know is turned down only once recording starts
  assert.deepEqual(out.made, [
    'NotSupportedError',
    'ok',
    'NotSupportedError',
    'NotSupportedError',
  ]);
  assert.equal(out.before, '');
  assert.equal(out.after, 'video/webm;codecs=vp8');
  assert.equal(out.inactive, 'InvalidStateError');
  // pause and resume are told a task later, by when stop() has made the
  // recorder inactive
  assert.deepEqual(out.events, [
    'start:recording',
    'pause:inactive',
    'resume:inactive',
    'dataavailable:inactive',
    'stop:inactive',
  ]);
  assert.equal(out.type, 'video/webm;codecs=vp8');
  assert.deepEqual(out.magic, [0x1a, 0x45, 0xdf, 0xa3]);
  assert.equal(out.vp8, true);
  assert.equal(out.tag, '[object MediaRecorder]');
  assert.deepEqual(out.idle, ['InvalidStateError', 'InvalidStateError']);
});
