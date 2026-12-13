// `<Html scripts>` and Encrypted Media Extensions (`src/html/scripts/eme.ts`):
// Clear Key alone, a configuration supported where a media element plays its
// container, and the sessions a page asks for keys and hands licences to.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** A host whose player plays MP4, and nothing else. */
const playsMp4 = (type: string): '' | 'maybe' =>
  /^(audio|video)\/mp4$/.test(type) ? 'maybe' : '';

/** A page whose scripts run, and what they log. */
async function page(
  script: string,
  options: { url?: string; canPlayType?: (type: string) => '' | 'maybe' } = {},
) {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body><video id=v></video><video id=w></video><script>${script}</script></body></html>`,
      partial: false,
      baseUrl: options.url ?? 'https://example.test/page.html',
      scripts: {
        canPlayType: 'canPlayType' in options ? options.canPlayType : playsMp4,
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
      },
    }),
    FONTS ? { width: 300, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  return {
    logs,
    async until(prefix: string) {
      const end = Date.now() + 5000;
      const found = () => logs.find((l) => l.startsWith(`log: ${prefix} `));
      while (!found() && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 5)));
      }
      const line = found();
      assert.ok(line, `no "${prefix}" in:\n${logs.join('\n')}`);
      return JSON.parse(line.slice(`log: ${prefix} `.length));
    },
  };
}

const MP4 = `{
  initDataTypes: ['keyids'],
  audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }],
  videoCapabilities: [{ contentType: 'video/mp4;codecs="avc1.4d401e"' }],
}`;

test('requestMediaKeySystemAccess takes Clear Key alone, and what a media element plays', async () => {
  const doc = await page(`
    const ask = (system, configs) =>
      navigator.requestMediaKeySystemAccess(system, configs).then(
        (a) => [a.keySystem, a.getConfiguration()],
        (e) => e.name,
      );
    Promise.all([
      ask('org.w3.clearkey', [${MP4}]),
      ask('com.widevine.alpha', [${MP4}]),
      ask('org.w3.clearkey', [{ ...${MP4}, persistentState: 'required' }]),
      ask('org.w3.clearkey', [{ ...${MP4}, distinctiveIdentifier: 'required' }]),
      ask('org.w3.clearkey', [{ ...${MP4}, sessionTypes: ['persistent-license'] }]),
      ask('org.w3.clearkey', [{ audioCapabilities: [{ contentType: 'audio/webm; codecs="opus"' }] }]),
      ask('org.w3.clearkey', [{ audioCapabilities: [{ contentType: 'audio/mp4; codecs="avc1.4d401e"' }] }]),
      ask('org.w3.clearkey', [{}]),
      ask('', [${MP4}]),
      ask('org.w3.clearkey', []),
      ask('org.w3.clearkey', [{}, 6]),
    ]).then((all) => console.log('asked', JSON.stringify(all)));
  `);
  assert.deepEqual(await doc.until('asked'), [
    [
      'org.w3.clearkey',
      {
        initDataTypes: ['keyids'],
        audioCapabilities: [
          {
            contentType: 'audio/mp4; codecs="mp4a.40.2"',
            encryptionScheme: null,
            robustness: '',
          },
        ],
        videoCapabilities: [
          {
            contentType: 'video/mp4;codecs="avc1.4d401e"',
            encryptionScheme: null,
            robustness: '',
          },
        ],
        distinctiveIdentifier: 'not-allowed',
        persistentState: 'not-allowed',
        sessionTypes: ['temporary'],
        label: '',
      },
    ],
    'NotSupportedError',
    'NotSupportedError',
    'NotSupportedError',
    'NotSupportedError',
    // a container no media element here plays
    'NotSupportedError',
    // a video codec where audio was asked for
    'NotSupportedError',
    'NotSupportedError',
    'TypeError',
    'TypeError',
    'TypeError',
  ]);
});

test('a page with no player supports no configuration, and an insecure one has no keys', async () => {
  const bare = await page(
    `navigator.requestMediaKeySystemAccess('org.w3.clearkey', [${MP4}])
      .then(() => 'granted', (e) => e.name)
      .then((r) => console.log('bare', JSON.stringify(r)));`,
    { canPlayType: undefined },
  );
  assert.equal(await bare.until('bare'), 'NotSupportedError');
  cleanup();
  const insecure = await page(
    `console.log('insecure', JSON.stringify([
      typeof navigator.requestMediaKeySystemAccess, typeof MediaKeys,
      'mediaKeys' in HTMLMediaElement.prototype, typeof MediaEncryptedEvent,
      'onencrypted' in HTMLMediaElement.prototype,
      new MediaEncryptedEvent('encrypted', { initDataType: 'cenc' }).initDataType,
    ]));`,
    { url: 'http://example.test/page.html' },
  );
  assert.deepEqual(await insecure.until('insecure'), [
    'undefined',
    'undefined',
    false,
    'function',
    true,
    'cenc',
  ]);
});

test('a session asks for the keys its initialization data names, takes a licence and closes', async () => {
  const doc = await page(`
    const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/=+$/, '').replace(/\\+/g, '-').replace(/\\//g, '_');
    const bytes = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
    const kid = new Uint8Array(16).map((_, i) => i + 1);
    const out = [];
    (async () => {
      const access = await navigator.requestMediaKeySystemAccess('org.w3.clearkey', [${MP4}]);
      const keys = await access.createMediaKeys();
      try { keys.createSession('persistent-license'); } catch (e) { out.push(e.name); }
      out.push(await keys.setServerCertificate(new Uint8Array(4)));
      const session = keys.createSession();
      out.push(session.sessionId, Number.isNaN(session.expiration));
      await session.update(new Uint8Array(2)).catch((e) => out.push(e.name));
      const message = new Promise((ok) => (session.onmessage = ok));
      await session.generateRequest('keyids', bytes(JSON.stringify({ kids: [b64(kid)] })));
      const event = await message;
      out.push(event instanceof MediaKeyMessageEvent, event.messageType,
        JSON.parse(String.fromCharCode(...new Uint8Array(event.message))),
        session.sessionId !== '');
      await session.update(bytes('not a licence')).catch((e) => out.push(e.name));
      const changed = new Promise((ok) => (session.onkeystatuseschange = ok));
      await session.update(bytes(JSON.stringify({ keys: [{ kty: 'oct', kid: b64(kid), k: b64(new Uint8Array(16)) }] })));
      await changed;
      out.push(session.keyStatuses.size, session.keyStatuses.get(kid),
        session.keyStatuses.has(kid.subarray(1)), [...session.keyStatuses.values()]);
      await session.close();
      out.push(await session.closed, session.keyStatuses.size);
      // a cenc pssh box of the Common SystemID names its key IDs
      const cenc = keys.createSession();
      const named = new Promise((ok) => (cenc.onmessage = ok));
      await cenc.generateRequest('cenc', new Uint8Array([
        0, 0, 0, 52, 0x70, 0x73, 0x73, 0x68, 1, 0, 0, 0,
        0x10, 0x77, 0xef, 0xec, 0xc0, 0xb2, 0x4d, 0x02, 0xac, 0xe3, 0x3c, 0x1e, 0x52, 0xe2, 0xfb, 0x4b,
        0, 0, 0, 1, ...kid, 0, 0, 0, 0,
      ]));
      out.push(JSON.parse(String.fromCharCode(...new Uint8Array((await named).message))).kids);
      await keys.createSession().generateRequest('cenc', new Uint8Array(40)).catch((e) => out.push(e.name));
    })().catch((e) => out.push('threw ' + e)).then(() => console.log('session', JSON.stringify(out)));
  `);
  assert.deepEqual(await doc.until('session'), [
    'NotSupportedError',
    false,
    '',
    true,
    'InvalidStateError',
    true,
    'license-request',
    { kids: ['AQIDBAUGBwgJCgsMDQ4PEA'], type: 'temporary' },
    true,
    'TypeError',
    1,
    'usable',
    false,
    ['usable'],
    'closed-by-application',
    0,
    ['AQIDBAUGBwgJCgsMDQ4PEA'],
    'TypeError',
  ]);
});

test('setMediaKeys attaches keys to a media element, one request at a time', async () => {
  const doc = await page(`
    const v = document.getElementById('v');
    const w = document.getElementById('w');
    const out = [v.mediaKeys];
    (async () => {
      const access = await navigator.requestMediaKeySystemAccess('org.w3.clearkey', [${MP4}]);
      const [a, b, c] = await Promise.all([access.createMediaKeys(), access.createMediaKeys(), access.createMediaKeys()]);
      await v.setMediaKeys(new Date()).catch((e) => out.push(e.name));
      const settled = await Promise.all([a, b, c].map((k) => v.setMediaKeys(k).then(() => 1, (e) => e.name)));
      out.push(settled, v.mediaKeys === a);
      await w.setMediaKeys(a);
      out.push(w.mediaKeys === a);
      await v.setMediaKeys(null);
      out.push(v.mediaKeys);
    })().catch((e) => out.push('threw ' + e)).then(() => console.log('attached', JSON.stringify(out)));
  `);
  assert.deepEqual(await doc.until('attached'), [
    null,
    'TypeError',
    [1, 'InvalidStateError', 'InvalidStateError'],
    true,
    true,
    null,
  ]);
});
