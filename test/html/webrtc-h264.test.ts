// H.264 through the platform's codecs (`src/html/platform-codecs.ts`,
// docs/prd-platform-codecs.md), over react-x11/test's `fakeVideoCodecs`,
// whose bytes are Annex-B shaped like H.264's and whose decoder answers a
// grey picture of the size its SPS says: what is offered and to which side,
// the profile a format names, codec preferences that tell one profile from
// another, the codecs `media-codecs.ts` makes of the platform's, and a call
// over werift that sends H.264 into a remote <video>. No platform has no H.264, and an offer is what it was.
//
// The page tests are skipped where werift is not installed, and on Node
// before 22, which werift does not run on.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, fakeVideoCodecs, renderX11 } from 'react-x11/test';

import { Html, HtmlNetwork, preloadHtmlScripts } from '../../src/html/index.js';
import { videoDecoder, videoEncoder } from '../../src/html/media-codecs.js';
import type { MediaVideoFrame } from '../../src/html/media-devices.js';
import {
  h264Formats,
  h264Profile,
  platformCodecs,
} from '../../src/html/platform-codecs.js';
import type { PlatformVideoCodecs } from '../../src/html/platform-codecs.js';
import {
  OFFERED_CODECS,
  offeredCapabilities,
  offeredCodecs,
} from '../../src/html/rtc-codecs.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { narrowToPreferences } from '../../src/html/werift-codecs.js';
import { loadWerift } from '../../src/html/werift.js';
import { FONTS, h } from './harness.js';

const source = platformCodecs.source;
afterEach(() => {
  platformCodecs.source = source;
  cleanup();
});
await preloadHtmlScripts();

const runtime = process as unknown as {
  versions: { node: string; bun?: string };
};
const supported =
  !!runtime.versions.bun || Number(runtime.versions.node.split('.')[0]) >= 22;
const werift = supported ? await loadWerift() : null;
const pageTest = SCRIPTS_CONTAINED && werift ? nodeTest : nodeTest.skip;
const test = nodeTest;

type Fake = ReturnType<typeof fakeVideoCodecs>;

/** Whether a fake codec was closed: the fake keeps it, and core's
 *  declarations of the fake do not say so. */
const closed = (codec: object): boolean =>
  (codec as { closed?: boolean }).closed === true;

/** The platform's codecs, faked: H.264 each way unless told otherwise. */
function fake(
  options: { encode?: ('h264' | 'hevc')[]; decode?: ('h264' | 'hevc')[] } = {},
): Fake {
  const codecs = fakeVideoCodecs({} as never, {
    encode: options.encode ?? ['h264'],
    decode: options.decode ?? ['h264'],
  });
  platformCodecs.source = () => codecs as unknown as PlatformVideoCodecs;
  return codecs;
}

/** An I420 frame of one grey. */
function grey(width: number, height: number): MediaVideoFrame {
  const cw = (width + 1) >> 1;
  const ch = (height + 1) >> 1;
  return {
    format: 'I420',
    width,
    height,
    planes: [
      new Uint8Array(width * height).fill(90),
      new Uint8Array(cw * ch).fill(128),
      new Uint8Array(cw * ch).fill(128),
    ],
    strides: [width, cw, cw],
    timestamp: 0,
  };
}

const naluTypes = (data: Uint8Array): number[] => {
  const types: number[] = [];
  for (let i = 0; i + 4 < data.length; i++) {
    if (!data[i] && !data[i + 1] && !data[i + 2] && data[i + 3] === 1) {
      types.push(data[i + 4] & 0x1f);
      i += 3;
    }
  }
  return types;
};

test('a platform with no codecs offers no H.264, and the offer is what it was', () => {
  platformCodecs.source = () => null;
  assert.deepEqual(h264Formats(), []);
  assert.deepEqual(offeredCodecs('video'), OFFERED_CODECS.video);
  for (const side of ['sender', 'receiver'] as const) {
    assert.ok(
      !offeredCapabilities('video', side).codecs.some(
        (c) => c.mimeType === 'video/H264',
      ),
    );
  }
  platformCodecs.source = () => {
    throw new Error('no app');
  };
  assert.deepEqual(h264Formats(), [], 'asking that throws is no codecs');
});

test('the platform’s H.264: each profile in packetization mode 1 at Chrome’s payload types, each with an rtx, VP8 still first', () => {
  fake();
  const video = offeredCodecs('video');
  assert.equal(video[0].mimeType, 'video/VP8');
  const h264 = video.filter((c) => c.mimeType === 'video/H264');
  assert.deepEqual(
    h264.map((c) => `${c.payloadType} ${c.sdpFmtpLine}`),
    [
      '102 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42001f',
      '125 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f',
      '124 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=4d001f',
      '123 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=64001f',
    ],
  );
  const types = video.map((c) => c.payloadType);
  assert.equal(new Set(types).size, types.length, 'no payload type twice');
  const rtx = video.filter((c) => c.mimeType === 'video/rtx');
  for (const c of h264) {
    assert.ok(
      rtx.some((r) => r.sdpFmtpLine === `apt=${c.payloadType}`),
      `an rtx for ${c.payloadType}`,
    );
  }
  // every media codec before every rtx, as Meet reads an offer
  const firstRtx = video.findIndex((c) => c.mimeType === 'video/rtx');
  assert.ok(
    video.slice(firstRtx).every((c) => c.mimeType === 'video/rtx'),
    video.map((c) => c.mimeType).join(),
  );
  assert.ok(
    h264.every((c) => c.rtcpFeedback?.some((f) => f.parameter === 'pli')),
  );
});

test('a sender has the H.264 the platform encodes and a receiver what it decodes; an offer lists both', () => {
  fake({ encode: ['h264'], decode: [] });
  const sends = offeredCapabilities('video', 'sender').codecs;
  const receives = offeredCapabilities('video', 'receiver').codecs;
  assert.equal(sends.filter((c) => c.mimeType === 'video/H264').length, 4);
  assert.equal(receives.filter((c) => c.mimeType === 'video/H264').length, 0);
  assert.equal(
    receives.filter((c) => c.mimeType === 'video/rtx').length,
    2,
    'no rtx left for an H.264 the receiver has not',
  );
  assert.ok(offeredCodecs('video').some((c) => c.mimeType === 'video/H264'));
});

test('a profile-level-id names a profile', () => {
  assert.equal(h264Profile('42e01f'), 'constrained-baseline');
  assert.equal(h264Profile('42E01F'), 'constrained-baseline');
  assert.equal(h264Profile('42001f'), 'baseline');
  assert.equal(h264Profile('4de01f'), 'constrained-baseline');
  assert.equal(h264Profile('4d0032'), 'main');
  assert.equal(h264Profile('640c34'), 'high');
  assert.equal(h264Profile('f4001f'), null, 'High 4:4:4, which none names');
  assert.equal(h264Profile('42e0'), null);
  assert.equal(h264Profile(undefined), null);
});

test('codec preferences of one H.264 format keep that format and its rtx, not every H.264', () => {
  fake();
  const codecs = offeredCodecs('video').map((c) => ({
    mimeType: c.mimeType,
    clockRate: c.clockRate,
    payloadType: c.payloadType,
    parameters: c.sdpFmtpLine,
  }));
  const kept = narrowToPreferences(codecs, [
    {
      mimeType: 'video/H264',
      clockRate: 90000,
      sdpFmtpLine:
        'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f',
    },
    { mimeType: 'video/rtx', clockRate: 90000 },
  ]);
  assert.deepEqual(
    kept.map((c) => c.payloadType),
    [125, 107],
  );
});

test('media-codecs makes the platform’s H.264: Annex-B with its parameter sets, decoded to its size, named as the platform names it', async () => {
  const codecs = fake();
  const encoder = await videoEncoder(
    'H264',
    'packetization-mode=1;profile-level-id=42e01f',
  );
  assert.ok(encoder);
  assert.equal(encoder.implementation, 'fake');
  assert.equal(encoder.powerEfficient, false);
  const first = await encoder.encode(grey(320, 180), false, 0);
  assert.equal(first.length, 1);
  assert.equal(first[0].key, true, 'a new encoder begins with a key frame');
  assert.deepEqual(naluTypes(first[0].data), [7, 8, 5]);
  const second = await encoder.encode(grey(320, 180), false, 3000);
  assert.deepEqual(naluTypes(second[0].data), [1]);
  const asked = await encoder.encode(grey(320, 180), true, 6000);
  assert.equal(asked[0].key, true);
  assert.equal(codecs.encoders.length, 1);
  assert.equal(codecs.encoders[0].config.profile, 'constrained-baseline');
  // another size is another encoder, which begins with a key frame
  const bigger = await encoder.encode(grey(640, 360), false, 9000);
  assert.equal(bigger[0].key, true);
  assert.equal(codecs.encoders.length, 2);
  assert.equal(closed(codecs.encoders[0]), true);
  encoder.close();
  assert.equal(closed(codecs.encoders[1]), true);
  assert.deepEqual(await encoder.encode(grey(640, 360), false, 0), []);

  const decoder = await videoDecoder('H264');
  assert.ok(decoder);
  assert.equal(decoder.implementation, 'fake');
  await assert.rejects(
    decoder.decode(second[0].data),
    'a delta frame before any parameter sets does not decode',
  );
  const [picture] = await decoder.decode(first[0].data);
  assert.equal(picture.format, 'I420');
  assert.equal(picture.width, 320);
  assert.equal(picture.height, 180);
  decoder.close();
  assert.equal(closed(codecs.decoders[0]), true);
});

test('a profile the platform has not, or no platform, makes no codec; a format that names no profile is Constrained Baseline', async () => {
  const codecs = fake({ encode: ['h264'], decode: [] });
  const high = await videoEncoder(
    'H264',
    'packetization-mode=1;profile-level-id=64001f',
  );
  assert.ok(high);
  await high.encode(grey(64, 64), false, 0);
  assert.equal(codecs.encoders[0].config.profile, 'high');
  high.close();
  const unnamed = await videoEncoder('H264', 'packetization-mode=1');
  assert.ok(unnamed);
  await unnamed.encode(grey(64, 64), false, 0);
  assert.equal(codecs.encoders[1].config.profile, 'constrained-baseline');
  unnamed.close();
  assert.equal(
    await videoEncoder('H264', 'profile-level-id=f4001f;packetization-mode=1'),
    null,
    'High 4:4:4',
  );
  assert.equal(await videoDecoder('H264'), null, 'it decodes none');
  platformCodecs.source = () => null;
  assert.equal(await videoEncoder('H264'), null);
});

// --- a call -------------------------------------------------------------------

/** A page's scripts over werift: what they log, once one line starts with
 *  `done` or `failed`. */
async function run(script: string): Promise<string[]> {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source:
        '<script>' +
        'function log() { console.log([].slice.call(arguments).join("|")); }' +
        `(async function () { try { ${script} } catch (e) { log("failed", e.name, e.message); } })();` +
        '</script>',
      partial: false,
      baseUrl: 'https://page.test/',
      scripts: {
        webRTC: new HtmlNetwork().webRTC,
        timeout: 10000,
        log: (_level: string, text: string) => void logs.push(text),
      },
    }),
    FONTS ? { width: 100, height: 50, fonts: FONTS } : { backend: 'mock' },
  );
  let heard = 0;
  let end = 0;
  while (!logs.some((l) => /^(done|failed)\|?/.test(l))) {
    if (logs.length > heard || !end) {
      heard = logs.length;
      end = Date.now() + 20000;
    }
    if (Date.now() >= end) break;
    await act(() => new Promise((r) => setTimeout(r, 20)));
  }
  return logs;
}

/** A canvas sent from one connection to another, its codec held to the
 *  H.264 format `fmtp` names, into a remote <video>. */
const H264_CALL = (fmtp: string) => `
  function wait(what, test, ms) {
    var end = Date.now() + (ms || 15000);
    return new Promise(function (resolve, reject) {
      (function look() {
        var got = test();
        if (got) return resolve(got);
        if (Date.now() > end) return reject(new Error('timed out waiting for ' + what));
        setTimeout(look, 20);
      })();
    });
  }
  var canvas = document.createElement('canvas');
  canvas.width = 320; canvas.height = 240;
  document.documentElement.appendChild(canvas);
  var g = canvas.getContext('2d');
  var n = 0;
  var timer = setInterval(function () {
    n++;
    g.fillStyle = 'rgb(' + (n * 20 % 255) + ',80,120)';
    g.fillRect(0, 0, 320, 240);
  }, 100);
  var stream = canvas.captureStream();
  var pc1 = new RTCPeerConnection(), pc2 = new RTCPeerConnection();
  var t = pc1.addTransceiver(stream.getVideoTracks()[0], { streams: [stream] });
  var h264 = RTCRtpSender.getCapabilities('video').codecs.filter(function (c) {
    return c.mimeType === 'video/H264' && c.sdpFmtpLine === '${fmtp}';
  });
  log('capability', h264.length);
  t.setCodecPreferences(h264);
  var video = document.createElement('video');
  video.autoplay = true;
  document.documentElement.appendChild(video);
  var metadata = new Promise(function (r) { video.onloadedmetadata = r; });
  var remote = null;
  pc2.ontrack = function (e) { remote = e.track; video.srcObject = e.streams[0]; };
  pc1.onicecandidate = function (e) { pc2.addIceCandidate(e.candidate); };
  pc2.onicecandidate = function (e) { pc1.addIceCandidate(e.candidate); };
  await pc1.setLocalDescription();
  var offered = pc1.localDescription.sdp.split('\\r\\n').filter(function (l) {
    return /^a=rtpmap:\\d+ H264/.test(l);
  });
  log('offered', offered.length);
  await pc2.setRemoteDescription(pc1.localDescription);
  await pc2.setLocalDescription();
  await pc1.setRemoteDescription(pc2.localDescription);
  await wait('unmute', function () { return remote && !remote.muted; });
  await Promise.race([metadata, wait('metadata', function () { return false; })]);
  log('metadata', video.videoWidth, video.videoHeight);
  var stats = await pc2.getStats();
  var inbound = [...stats.values()].find(function (x) { return x.type === 'inbound-rtp'; });
  var codec = stats.get(inbound.codecId);
  log('received', codec.mimeType, codec.sdpFmtpLine === '${fmtp}', inbound.framesDecoded > 0, inbound.keyFramesDecoded > 0);
  var sent = await pc1.getStats();
  var out = [...sent.values()].find(function (x) { return x.type === 'outbound-rtp'; });
  log('sent', sent.get(out.codecId).mimeType, out.framesEncoded > 0, out.keyFramesEncoded > 0);
  clearInterval(timer);
  pc1.close(); pc2.close();
  log('done');
`;

for (const [profileLevelId, profile] of [
  ['42e01f', 'constrained-baseline'],
  ['64001f', 'high'],
] as const) {
  const fmtp = `level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=${profileLevelId}`;
  pageTest(
    `H.264 ${profileLevelId}, preferred, flows from a canvas into a remote <video> at the canvas’s size, encoded in that profile`,
    async () => {
      const codecs = fake();
      const logs = await run(H264_CALL(fmtp));
      if (process.env.WERIFT_LOGS) console.log(logs.join('\n'));
      for (const line of [
        'capability|1',
        'offered|1',
        'metadata|320|240',
        'received|video/H264|true|true|true',
        'sent|video/H264|true|true',
        'done',
      ]) {
        assert.ok(logs.includes(line), `missing ${line}:\n${logs.join('\n')}`);
      }
      assert.equal(codecs.encoders[0]?.config.profile, profile);
      assert.ok(
        codecs.encoders.every(closed) && codecs.decoders.every(closed),
        'the codecs close with the call',
      );
    },
  );
}
