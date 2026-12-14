// <Html scripts>' Image Capture (`ImageCapture`, in
// `src/html/scripts/dom.ts`): a video track's next frame as an
// `ImageBitmap`, and as a still a PNG, read from what the track's source
// hands out (`mdKeep`, `mdPixels`), here a canvas's `captureStream()`.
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

test("ImageCapture grabs a canvas track's frame and makes a still of it, and refuses a track that gives none", async () => {
  const out = await inPage(
    '<canvas id="a" width="10" height="10"></canvas><canvas id="b" width="10" height="10"></canvas>',
    `
    const name = (p) => p.then(() => 'resolved', (e) => e.name);
    const throws = (f) => { try { f(); return 'ok'; } catch (e) { return e.name; } };
    const a = document.getElementById('a').getContext('2d');
    a.fillStyle = 'rgb(255, 0, 0)';
    a.fillRect(0, 0, 10, 10);
    a.fillStyle = 'rgb(0, 0, 255)';
    a.fillRect(5, 0, 5, 10);
    const track = document.getElementById('a').captureStream().getVideoTracks()[0];
    const capture = new ImageCapture(track);
    const bitmap = await capture.grabFrame();
    const b = document.getElementById('b').getContext('2d');
    b.drawImage(bitmap, 0, 0);
    const left = Array.from(b.getImageData(1, 1, 1, 1).data);
    const right = Array.from(b.getImageData(8, 8, 1, 1).data);
    const photo = await capture.takePhoto();
    const head = Array.from(new Uint8Array(await photo.slice(1, 4).arrayBuffer()));
    const readonly = (capture.track = track.clone(), capture.track === track);
    const disabled = track.clone();
    disabled.enabled = false;
    const ended = track.clone();
    ended.stop();
    const audio = new AudioContext().createMediaStreamDestination().stream.getAudioTracks()[0];
    return {
      size: [bitmap.width, bitmap.height],
      left, right,
      photo: [photo.type, String.fromCharCode.apply(null, head)],
      readonly,
      kind: Object.prototype.toString.call(capture),
      disabled: await name(new ImageCapture(disabled).grabFrame()),
      ended: await name(new ImageCapture(ended).grabFrame()),
      endedPhoto: await name(new ImageCapture(ended).takePhoto()),
      audio: throws(() => new ImageCapture(audio)),
      notTrack: [throws(() => new ImageCapture()), throws(() => new ImageCapture({}))],
      settings: await capture.getPhotoSettings(),
      // gathered a task later, by when the track has ended
      stoppedWhile: await (() => {
        const t = track.clone();
        const p = new ImageCapture(t).getPhotoCapabilities();
        t.stop();
        return name(p);
      })(),
      // pan, tilt and zoom are no range in getUserMedia
      ranges: [
        await name(navigator.mediaDevices.getUserMedia({ video: { pan: { min: 1 } } })),
        await name(navigator.mediaDevices.getUserMedia({ video: { advanced: [{ zoom: { exact: 2 } }] } })),
      ],
    };
  `,
  );
  // a canvas's source hands out I420, so a colour comes back a level or
  // two off, as WPT's own test allows for
  const { left, right, ...rest } = out as Record<string, number[]>;
  const near = (got: number[], want: number[]) =>
    assert.ok(
      got.every((v, i) => Math.abs(v - want[i]) <= 5),
      `${got} is not ${want}`,
    );
  near(left, [255, 0, 0, 255]);
  near(right, [0, 0, 255, 255]);
  assert.deepEqual(rest, {
    size: [10, 10],
    photo: ['image/png', 'PNG'],
    readonly: true,
    kind: '[object ImageCapture]',
    disabled: 'InvalidStateError',
    ended: 'InvalidStateError',
    endedPhoto: 'InvalidStateError',
    audio: 'NotSupportedError',
    notTrack: ['TypeError', 'TypeError'],
    settings: { redEyeReduction: false, imageHeight: 10, imageWidth: 10 },
    stoppedWhile: 'OperationError',
    ranges: ['TypeError', 'TypeError'],
  });
});
