// <Html scripts>' Image Capture (`ImageCapture`, in
// `src/html/scripts/dom.ts`): a video track's next frame as an
// `ImageBitmap`, and as a still a PNG, read from what the track's source
// hands out (`mdKeep`, `mdPixels`), here a canvas's `captureStream()`.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup, waitFor } from 'react-x11/test';

import { fakeMediaDevices, preloadHtmlScripts } from '../../src/html/index.js';
import type {
  HtmlMediaDevices,
  PhotoControlSettings,
  PhotoSettings,
} from '../../src/html/index.js';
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

test("a camera's controls are a track's constraints, and its photos are the host's", async () => {
  const camera = { zoom: 1, torch: false, points: [{ x: 0.5, y: 0.5 }] };
  const taken: unknown[] = [];
  const asked: { panTiltZoom?: boolean }[] = [];
  let moves: 'granted' | 'denied' = 'granted';
  const step = 1;
  const controls = {
    state: async () => ({
      capabilities: { zoom: { min: 1, max: 10, step }, torch: true },
      settings: {
        zoom: camera.zoom,
        torch: camera.torch,
        pointsOfInterest: camera.points,
      },
      photo: {
        redEyeReduction: 'never' as const,
        imageWidth: { min: 100, max: 4000, step },
        fillLightMode: ['flash' as const],
      },
      photoSettings: { imageWidth: 2000 },
    }),
    set: async (s: PhotoControlSettings) => {
      camera.zoom = s.zoom ?? camera.zoom;
      camera.torch = s.torch ?? camera.torch;
      camera.points = s.pointsOfInterest ?? camera.points;
    },
    take: async (s: PhotoSettings) => {
      taken.push(s);
      return { type: 'image/jpeg', bytes: new Uint8Array(3) };
    },
  };
  const mediaDevices: HtmlMediaDevices = {
    ...fakeMediaDevices(),
    request: async (ask) => {
      asked.push(ask);
      return true;
    },
    panTiltZoom: () => moves,
    photo: (_source, deviceId) => (deviceId === undefined ? null : controls),
  };
  /** What `code` comes to on a page whose camera has these controls. */
  const said = async (code: string): Promise<unknown> => {
    const logs: string[] = [];
    const log = (_level: string, text: string) => void logs.push(text);
    const page = await scriptedPage(
      `<script>(async function () {
        const name = (p) => p.then(() => 'ok', (e) => e.name + ' ' + (e.constraint ?? ''));
        const open = async (video) => (await navigator.mediaDevices.getUserMedia({ video })).getVideoTracks()[0];
        ${code}
      })().catch((e) => String(e)).then((v) => console.log('out ' + JSON.stringify(v)))</script>`,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { scripts: { log, mediaDevices } },
    );
    const line = await waitFor(() => {
      const found = logs.find((l) => l.startsWith('out '));
      assert.ok(found, 'the page has said nothing yet');
      return found;
    });
    page.result.unmount();
    return JSON.parse(line.slice(4));
  };
  const out = await said(`
    const track = await open({ zoom: 2, width: 320 });
    const first = track.getSettings();
    const caps = track.getCapabilities();
    const out = [first.zoom, first.width, caps.zoom, caps.torch, 'iso' in caps];
    await track.applyConstraints({ advanced: [{ torch: true, pointsOfInterest: [{ x: 2, y: 0.1 }] }] });
    const set = track.getSettings();
    out.push(set.torch, set.zoom, set.pointsOfInterest);
    out.push(await name(track.applyConstraints({ zoom: { exact: 20 } })));
    out.push(await name(track.applyConstraints({ iso: { exact: 100 } })));
    const capture = new ImageCapture(track);
    const photo = await capture.takePhoto({ imageWidth: 1, fillLightMode: 'flash' });
    out.push(photo.type, photo.size, (await capture.getPhotoCapabilities()).imageWidth.max);
    out.push(await name(capture.takePhoto({ imageWidth: 1 })), (await capture.getPhotoSettings()).imageWidth);
    out.push((await navigator.permissions.query({ name: 'camera', panTiltZoom: true })).state);
    return out;`);
  assert.deepEqual(out, [
    2,
    320,
    { min: 1, max: 10, step },
    true,
    false,
    true,
    2,
    [{ x: 1, y: 0.1 }],
    'OverconstrainedError zoom',
    'OverconstrainedError iso',
    'image/jpeg',
    3,
    4000,
    'NotSupportedError ',
    2000,
    'granted',
  ]);
  assert.deepEqual(taken, [{ fillLightMode: 'flash', imageWidth: 1 }]);
  assert.equal(asked[0].panTiltZoom, true);
  // a constraint on a control chooses no camera, and refuses none
  camera.torch = false;
  assert.deepEqual(
    await said(`const s = (await open({ width: 320, torch: { exact: true }, iso: { exact: 1 } })).getSettings();
      return [s.width, s.torch];`),
    [320, true],
  );
  moves = 'denied';
  assert.equal(
    await said(`return 'zoom' in (await open(true)).getCapabilities();`),
    false,
  );
});
