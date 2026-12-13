// Media Capabilities (`src/html/scripts/media-capabilities.ts`): what a page
// is told plays and codes here, each answer asked of what plays and codes it,
// and the configurations it is handed checked as the specification has them.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, useHtmlHandle } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, findById, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

function textOf(node: { children?: unknown[]; data?: string } | null): string {
  if (!node) return '';
  if (typeof node.data === 'string') return node.data;
  return (node.children ?? []).map((n) => textOf(n as never)).join('');
}

/** What a document whose script is `code` said through `out(value)`, as
 *  JSON, at `baseUrl`, with the media element's `canPlayType` answering
 *  as `canPlayType` does. */
async function said(
  code: string,
  baseUrl = 'https://example.test/',
  canPlayType?: (type: string) => '' | 'maybe' | 'probably',
): Promise<unknown> {
  let handle!: ReturnType<typeof useHtmlHandle>;
  function Doc() {
    handle = useHtmlHandle();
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
      baseUrl,
      scripts: canPlayType ? { canPlayType } : {},
    });
  }
  await renderX11(
    h(Doc),
    FONTS ? { width: 320, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  const deadline = Date.now() + 8000;
  for (;;) {
    await act(() => new Promise((r) => setTimeout(r, 15)));
    const text = textOf(findById(handle.document, 'out') as never);
    if (text) return JSON.parse(text);
    assert.ok(Date.now() < deadline, 'the page said nothing');
  }
}

const VIDEO = `{ contentType: 'video/webm; codecs="vp8"', width: 640, height: 480, bitrate: 1000000, framerate: 30 }`;

test('a configuration is checked as Media Capabilities has it, before anything is asked', async () => {
  const r = await said(`
    const mc = navigator.mediaCapabilities;
    const r = [mc === navigator.mediaCapabilities, mc instanceof MediaCapabilities, mc.decodingInfo.length];
    const video = ${VIDEO};
    for (const config of [undefined, {}, { video }, { type: 'mse', video }, { type: 'file' },
      { type: 'file', video: { ...video, framerate: 0 } },
      { type: 'file', video: { ...video, framerate: Infinity } },
      { type: 'file', video: { ...video, contentType: 'video/webm;' } },
      { type: 'file', video: { ...video, contentType: 'video/webm' } },
      { type: 'file', video: { ...video, contentType: 'video/webm; codecs="vp8, opus"' } },
      { type: 'file', video: { ...video, contentType: 'video/webm; codecs="vp8"; a=b' } },
      { type: 'file', video: { ...video, contentType: 'application/ogg; codecs=vorbis' } },
      { type: 'file', audio: { contentType: 'application/ogg; codecs=theora' } },
      { type: 'file', video: { ...video, colorGamut: true } },
      { type: 'webrtc', video: { ...video, contentType: 'video/VP8', transferFunction: 'pq' } },
      { type: 'file', video, keySystemConfiguration: { keySystem: 'org.w3.clearkey', audio: {} } },
      { type: 'file', video, keySystemConfiguration: { keySystem: 'k', sessionTypes: 'temporary' } }]) {
      try { await mc.decodingInfo(config); r.push('took'); } catch (e) { r.push(e.name); }
    }
    for (const config of [{ type: 'record', video: { ...video, scalabilityMode: 'L1T2' } },
      { type: 'record', video: { ...video, hdrMetadataType: 'smpteSt2086' } },
      { type: 'file', video }]) {
      try { await mc.encodingInfo(config); r.push('took'); } catch (e) { r.push(e.name); }
    }
    // a container that holds one codec says none, and a call's types carry
    // what parameters they will
    r.push((await mc.decodingInfo({ type: 'file', audio: { contentType: 'audio/mp3' } })).supported);
    r.push((await mc.decodingInfo({ type: 'webrtc', video: { ...video, contentType: 'video/H264; packetization-mode=1;profile-level-id=42e01f' } })).supported);
    out(r);
  `);
  assert.deepEqual(r, [
    true,
    true,
    1,
    ...Array(17).fill('TypeError'),
    'TypeError',
    'TypeError',
    'TypeError',
    false,
    false,
  ]);
});

test('what plays is asked of canPlayType, and an encrypted stream has no key system here', async () => {
  const r = await said(
    `
    const mc = navigator.mediaCapabilities;
    const video = ${VIDEO};
    const r = [];
    for (const contentType of ['video/webm; codecs="vp8"', 'video/mp4; codecs="avc1.42E01E"']) {
      r.push(await mc.decodingInfo({ type: 'file', video: { ...video, contentType } }));
    }
    r.push(await mc.decodingInfo({ type: 'file', audio: { contentType: 'audio/webm; codecs="opus"' } }));
    // what a VP9 string says of its colours is BT.709 where it says nothing
    r.push((await mc.decodingInfo({ type: 'file', video: { ...video, contentType: 'video/webm; codecs="vp09.00.10.08"', transferFunction: 'pq' } })).supported);
    r.push((await mc.decodingInfo({ type: 'file', video: { ...video, contentType: 'video/webm; codecs="vp09.00.10.08.00.09.16.09.00"', colorGamut: 'rec2020', transferFunction: 'pq' } })).supported);
    r.push(await mc.decodingInfo({ type: 'file', video, keySystemConfiguration: { keySystem: 'org.w3.clearkey' } }));
    r.push(await mc.encodingInfo({ type: 'record', video }));
    out(r);
  `,
    'https://example.test/',
    (type) => (/vp8|vp09|opus/.test(type) ? 'probably' : ''),
  );
  const none = { supported: false, smooth: false, powerEfficient: false };
  assert.deepEqual(r, [
    {
      supported: true,
      smooth: true,
      powerEfficient: false,
      keySystemAccess: null,
    },
    { ...none, keySystemAccess: null },
    {
      supported: true,
      smooth: true,
      powerEfficient: true,
      keySystemAccess: null,
    },
    false,
    true,
    { ...none, keySystemAccess: null },
    none,
  ]);
});

test('a key system configuration is a secure context’s', async () => {
  const r = await said(
    `
    try {
      await navigator.mediaCapabilities.decodingInfo({ type: 'file', video: ${VIDEO}, keySystemConfiguration: { keySystem: 'org.w3.clearkey' } });
      out('took');
    } catch (e) { out(e.name); }
  `,
    'http://example.test/',
  );
  assert.equal(r, 'SecurityError');
});
