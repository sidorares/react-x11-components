// The seams a page's WebRTC and media devices will be carried over
// (`src/html/rtc.ts`, `src/html/media-devices.ts`), their defaults, and the
// fake devices WPT's runner hands a page (`src/html/fake-media.ts`). The
// page's `RTCPeerConnection` and `MediaStream` are not built yet
// (docs/prd-webrtc.md); what is held here is what they will stand on.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  NO_MEDIA_DEVICES,
  NO_WEBRTC,
  fakeMediaDevices,
  idleSource,
} from '../../src/html/index.js';
import {
  canvasSource,
  i420Of,
  synthSource,
} from '../../src/html/scripts/media-sources.js';
import type {
  MediaAudioData,
  MediaSourceLike,
  MediaVideoFrame,
  RTCConnectionEvents,
} from '../../src/html/index.js';

const NO_EVENTS: RTCConnectionEvents = {
  candidate() {},
  candidateError() {},
  transport() {},
  sctp() {},
  dataChannel() {},
};

const REQUEST = {
  origin: 'https://example.test',
  iceServers: [],
  iceTransportPolicy: 'all' as const,
  bundlePolicy: 'balanced' as const,
  rtcpMuxPolicy: 'require' as const,
  iceCandidatePoolSize: 0,
  certificates: [],
};

/**
 * A wait the test holds the process open for, failing after five seconds.
 * A fake source's timer keeps no process alive, by design, so while a test
 * waits for its frames nothing else would: Node 20's and 22's runner then
 * ends the file with the test's promise still pending.
 */
function held<T>(what: string, wait: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} never came`)), 5000);
  });
  return Promise.race([wait, limit]).finally(() => clearTimeout(timer));
}

/** The next `count` frames a video source gives, copied, and the source
 *  stopped after them. */
function videoFrames(
  source: MediaSourceLike,
  count: number,
): Promise<MediaVideoFrame[]> {
  return held(
    `${count} frames`,
    new Promise((resolve) => {
      const frames: MediaVideoFrame[] = [];
      source.listen({
        video(frame) {
          if (frames.length === count) return;
          frames.push({
            ...frame,
            planes: frame.planes.map((p) =>
              p.slice(),
            ) as MediaVideoFrame['planes'],
          });
          if (frames.length === count) {
            source.stop();
            resolve(frames);
          }
        },
        muted() {},
        ended() {},
      });
    }),
  );
}

/** The next `count` chunks an audio source gives. */
function audioChunks(
  source: MediaSourceLike,
  count: number,
): Promise<MediaAudioData[]> {
  return held(
    `${count} chunks`,
    new Promise((resolve) => {
      const chunks: MediaAudioData[] = [];
      source.listen({
        audio(data) {
          if (chunks.length === count) return;
          chunks.push(data);
          if (chunks.length === count) {
            source.stop();
            resolve(chunks);
          }
        },
        muted() {},
        ended() {},
      });
    }),
  );
}

/** The frame number the pattern writes along a frame's bottom row. */
function frameNumber(frame: MediaVideoFrame): number {
  const cell = Math.floor(frame.width / 16);
  const row = (frame.height - 1) * frame.strides[0];
  let n = 0;
  for (let bit = 0; bit < 16; bit++) {
    n =
      (n << 1) |
      (frame.planes[0][row + bit * cell + (cell >> 1)] > 128 ? 1 : 0);
  }
  return n;
}

test('no devices by default: none listed, and opening one is NotFoundError', async () => {
  assert.deepEqual(await NO_MEDIA_DEVICES.devices(), []);
  await assert.rejects(NO_MEDIA_DEVICES.open('any', {}), (error: Error) => {
    assert.equal(error.name, 'NotFoundError');
    assert.match(error.message, /scripts\.mediaDevices/);
    return true;
  });
});

test('no stack by default: a connection takes transceivers, and its operations are NotSupportedError', async () => {
  const pc = NO_WEBRTC.connect(REQUEST, NO_EVENTS);
  const t = pc.addTransceiver({
    kind: 'video',
    direction: 'sendrecv',
    source: null,
    trackId: null,
    streams: [],
    sendEncodings: [],
  });
  assert.equal(t.kind, 'video');
  assert.equal(t.received.kind, 'video');
  let muted: boolean | null = null;
  t.received.listen({ muted: (m) => (muted = m), ended() {} });
  assert.equal(muted, true, "a receiver's source is muted until media comes");
  assert.equal(t.sendTone('1', 100), false);
  for (const operation of [
    () => pc.createOffer({ iceRestart: false }),
    () => pc.createAnswer(),
    () => pc.setLocalDescription('offer', ''),
    () => pc.setRemoteDescription('offer', 'v=0'),
    () => pc.addIceCandidate(null),
    () =>
      NO_WEBRTC.generateCertificate({ name: 'ECDSA', namedCurve: 'P-256' }, 0),
  ]) {
    await assert.rejects(operation(), (error: Error) => {
      assert.equal(error.name, 'NotSupportedError');
      assert.match(error.message, /scripts\.webRTC/);
      return true;
    });
  }
  assert.deepEqual(pc.descriptions(), {
    currentLocal: null,
    pendingLocal: null,
    currentRemote: null,
    pendingRemote: null,
  });
  assert.deepEqual(await pc.stats(), []);
  const channel = pc.createDataChannel({
    label: 'x',
    ordered: true,
    maxPacketLifeTime: null,
    maxRetransmits: null,
    protocol: '',
    negotiated: false,
    id: null,
    priority: 'low',
  });
  channel.send('never sent');
  channel.close();
  assert.equal(NO_WEBRTC.capabilities('audio', 'sender'), null);
  pc.close();
});

test('an idle source gives nothing, and is muted', async () => {
  const source = idleSource('audio', 'Remote');
  assert.equal(source.label, 'Remote');
  const told: boolean[] = [];
  source.listen({ muted: (m) => told.push(m), ended() {} });
  assert.deepEqual(told, [true]);
  assert.equal(await source.reconfigure({ sampleRate: 8000 }), false);
});

test('fake devices: a camera, a microphone and a speaker, each in its group', async () => {
  const devices = await fakeMediaDevices().devices();
  assert.deepEqual(
    devices.map((d) => [d.kind, d.label]),
    [
      ['videoinput', 'Fake camera'],
      ['audioinput', 'Fake microphone'],
      ['audiooutput', 'Fake speaker'],
    ],
  );
  assert.equal(devices[1].groupId, devices[2].groupId);
  assert.notEqual(devices[0].groupId, devices[1].groupId);
  const none = await fakeMediaDevices({
    camera: false,
    microphone: false,
  }).devices();
  assert.deepEqual(none, []);
});

test("fake camera: I420 frames at the size asked, each one's number drawn in it", async () => {
  const media = fakeMediaDevices();
  const camera = (await media.devices()).find((d) => d.kind === 'videoinput')!;
  const source = await media.open(camera.deviceId, {
    width: 320,
    height: 240,
    frameRate: 60,
  });
  assert.equal(source.kind, 'video');
  assert.deepEqual(
    { ...source.settings() },
    {
      ...camera.defaults,
      width: 320,
      height: 240,
      frameRate: 60,
    },
  );
  const frames = await videoFrames(source, 3);
  for (const frame of frames) {
    assert.equal(frame.width, 320);
    assert.equal(frame.height, 240);
    assert.deepEqual(frame.strides, [320, 160, 160]);
    assert.deepEqual(
      frame.planes.map((p) => p.length),
      [320 * 240, 160 * 120, 160 * 120],
    );
  }
  assert.deepEqual(frames.map(frameNumber), [0, 1, 2]);
  assert.notDeepEqual(frames[0].planes[0], frames[1].planes[0]);
  assert.ok(frames[1].timestamp >= frames[0].timestamp);
});

test('fake camera: an odd size has its chroma rounded up, and a size past it is held to it', async () => {
  const media = fakeMediaDevices();
  const odd = await media.open('fake-camera', { width: 33, height: 17 });
  const [frame] = await videoFrames(odd, 1);
  assert.deepEqual(frame.strides, [33, 17, 17]);
  assert.deepEqual(
    frame.planes.map((p) => p.length),
    [33 * 17, 17 * 9, 17 * 9],
  );
  const big = await media.open('fake-camera', { width: 5000, height: 5000 });
  assert.equal(big.settings().width, 1920);
  assert.equal(big.settings().height, 1080);
  big.stop();
});

test('fake camera: reconfigured, it draws at the new size', async () => {
  const media = fakeMediaDevices();
  const source = await media.open('fake-camera', {});
  assert.equal(await source.reconfigure({ width: 160, height: 120 }), true);
  const [frame] = await videoFrames(source, 1);
  assert.equal(frame.width, 160);
  assert.equal(frame.height, 120);
});

test('fake microphone: 10 ms chunks of a tone, a channel each as asked', async () => {
  const media = fakeMediaDevices();
  const source = await media.open('fake-microphone', { channelCount: 2 });
  assert.equal(source.kind, 'audio');
  const chunks = await audioChunks(source, 3);
  for (const chunk of chunks) {
    assert.equal(chunk.sampleRate, 48000);
    assert.equal(chunk.frames, 480);
    assert.equal(chunk.channels.length, 2);
    assert.deepEqual(chunk.channels[0], chunk.channels[1]);
  }
  assert.deepEqual(
    chunks.map((c) => c.timestamp),
    [0, 10000, 20000],
  );
  const peak = Math.max(...chunks[0].channels[0].map(Math.abs));
  assert.ok(peak > 0.09 && peak < 0.1 + 1e-6, `peak ${peak}`);
});

test('a stopped fake source gives no more frames, and tells no end', async () => {
  const media = fakeMediaDevices();
  const source = await media.open('fake-camera', { frameRate: 60 });
  let frames = 0;
  let ended = false;
  source.listen({
    video: () => {
      frames += 1;
    },
    muted() {},
    ended: () => (ended = true),
  });
  source.stop();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(frames, 0);
  assert.equal(ended, false);
});

test('fake devices: what is not there, or only plays, is NotFoundError', async () => {
  const media = fakeMediaDevices({ camera: false });
  for (const id of ['fake-camera', 'fake-speaker', 'nothing']) {
    await assert.rejects(media.open(id, {}), { name: 'NotFoundError' });
  }
});

test('fake devices: allowed until a test says otherwise', async () => {
  const media = fakeMediaDevices();
  const ask = {
    origin: 'https://example.test',
    camera: true,
    microphone: true,
    display: false,
  };
  assert.equal(media.permission!('camera', ask.origin), 'granted');
  assert.equal(await media.request!(ask), true);
  media.setPermission('microphone', 'denied');
  assert.equal(media.permission!('microphone', ask.origin), 'denied');
  assert.equal(await media.request!(ask), false);
  assert.equal(await media.request!({ ...ask, microphone: false }), true);
  const prompted = fakeMediaDevices({ permission: 'prompt' });
  assert.equal(prompted.permission!('camera', ask.origin), 'prompt');
  assert.equal(
    await prompted.request!(ask),
    true,
    "a prompt is answered as an automated browser's is",
  );
});

test('fake display: a 1280×720 screen, or none', async () => {
  const media = fakeMediaDevices();
  const ask = {
    origin: 'https://example.test',
    camera: false,
    microphone: false,
    display: true,
  };
  const got = await media.display!(ask);
  assert.ok(got && 'video' in got);
  const screen = got.video;
  assert.equal(screen.label, 'Fake screen');
  assert.equal(got.audio, null, 'no sound unless asked');
  const [frame] = await videoFrames(screen, 1);
  assert.equal(frame.width, 1280);
  assert.equal(frame.height, 720);
  assert.equal(screen.settings().displaySurface, 'monitor');
  // the surface a page prefers, and its sound
  const window = await media.display!(ask, {
    displaySurface: 'window',
    monitors: true,
    audio: true,
  });
  assert.ok(window && 'video' in window);
  assert.equal(window.video.settings().displaySurface, 'window');
  assert.equal(window.audio?.kind, 'audio');
  window.audio?.stop();
  assert.equal(fakeMediaDevices({ display: false }).display, undefined);
});

test('a canvas’s pixels are I420 at BT.601 video range, the chroma of an odd size rounded up', () => {
  const data = new Uint8ClampedArray(3 * 2 * 4);
  const paint = (i: number, rgb: number[]) => data.set([...rgb, 255], i * 4);
  // red, white, black / red, white, black
  for (const row of [0, 1]) {
    paint(row * 3, [255, 0, 0]);
    paint(row * 3 + 1, [255, 255, 255]);
    paint(row * 3 + 2, [0, 0, 0]);
  }
  const frame = i420Of({ width: 3, height: 2, data, version: 1 });
  assert.deepEqual(frame.strides, [3, 2, 2]);
  assert.deepEqual([...frame.planes[0]], [81, 235, 16, 81, 235, 16]);
  // the first chroma sample is red and white's mean, the second black's
  assert.deepEqual([...frame.planes[1]], [109, 128]);
  assert.deepEqual([...frame.planes[2]], [184, 128]);
});

/** A canvas the host has, which a test draws on. */
function canvasFeed(width: number, height: number) {
  let pixels: {
    width: number;
    height: number;
    data: Uint8ClampedArray;
    version: number;
  } | null = null;
  const listeners = new Set<() => void>();
  return {
    pixels: () => pixels,
    watch(changed: () => void) {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
    draw(value: number) {
      pixels = {
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4).fill(value),
        version: (pixels?.version ?? 0) + 1,
      };
      for (const l of [...listeners]) l();
    },
    listening: () => listeners.size,
  };
}

test('a canvas’s source gives a frame each time it changes, or only when asked at a rate of 0', (t) => {
  const feed = canvasFeed(4, 2);
  const every = canvasSource(feed, null);
  const frames: number[] = [];
  every.listen({
    video: (f) => frames.push(f.planes[0][0]),
    muted() {},
    ended() {},
  });
  assert.deepEqual(frames, [], 'nothing is drawn yet');
  feed.draw(0);
  feed.draw(255);
  assert.deepEqual(frames, [16, 235]);
  assert.deepEqual(every.settings(), { width: 4, height: 2 });
  every.stop();
  feed.draw(0);
  assert.deepEqual(frames, [16, 235], 'stopped, it gives none');
  assert.equal(feed.listening(), 0);

  const asked = canvasSource(feed, 0);
  const got: number[] = [];
  asked.listen({
    video: (f) => got.push(f.planes[0][0]),
    muted() {},
    ended() {},
  });
  assert.deepEqual(got, [16], 'a frame of what is there as it is first read');
  feed.draw(255);
  assert.deepEqual(got, [16], 'a change gives none at a rate of 0');
  asked.requestFrame();
  assert.deepEqual(got, [16, 235]);
  assert.equal(asked.settings().frameRate, 0);
  asked.stop();

  // on a clock the test holds: a runner that took 10 ms from the first frame
  // to the draws was right to give a second
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const rated = canvasSource(feed, 100);
  const timed: number[] = [];
  rated.listen({
    video: (f) => timed.push(f.timestamp),
    muted() {},
    ended() {},
  });
  feed.draw(0);
  feed.draw(255);
  t.mock.timers.tick(9);
  assert.equal(timed.length, 1, 'at most one frame each 10 ms');
  t.mock.timers.tick(1);
  assert.equal(timed.length, 2, 'and the change held back comes once it may');
  rated.stop();
});

test('a stream destination’s synth renders its voices in 10 ms chunks while its context runs, and nothing before', async () => {
  const synth = synthSource(48000);
  const chunks: Float32Array[] = [];
  synth.listen({
    audio: (d) => void chunks.push(d.channels[0].slice()),
    muted() {},
    ended() {},
  });
  synth.graph({ running: false, time: 0, voices: [] });
  await held('a quiet while', new Promise((r) => setTimeout(r, 30)));
  assert.equal(chunks.length, 0, 'a suspended context renders nothing');
  synth.graph({
    running: true,
    time: 0,
    voices: [
      {
        kind: 'oscillator',
        type: 'sine',
        frequency: 1000,
        detune: 0,
        real: null,
        imag: null,
        gain: 0.5,
        start: 0,
        stop: null,
      },
      { kind: 'constant', offset: 0.25, gain: 1, start: 0, stop: null },
    ],
  });
  await held('chunks', new Promise((r) => setTimeout(r, 40)));
  synth.stop();
  assert.ok(chunks.length >= 2, `${chunks.length} chunks`);
  const first = chunks[0];
  assert.equal(first.length, 480);
  // a 1 kHz sine at half scale over a quarter, at 48 samples a period
  assert.ok(Math.abs(first[0] - 0.25) < 1e-6);
  assert.ok(Math.abs(first[12] - 0.75) < 1e-4, String(first[12]));
  assert.ok(Math.abs(first[36] + 0.25) < 1e-4, String(first[36]));
});
