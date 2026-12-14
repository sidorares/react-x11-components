// `<Html scripts>` and the Geolocation API over a host's position source
// (`devices.geolocation`): what a page is handed, what it is asked, and what
// it comes to with none.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type {
  HtmlDevices,
  HtmlGeolocationCoordinates,
  HtmlPermissionState,
} from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

async function page(
  markup: string,
  devices: HtmlDevices | undefined,
  permission: HtmlPermissionState,
) {
  const logs: string[] = [];
  const asked: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${markup}</body></html>`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        ...(devices && { devices }),
        permissions: {
          state: () => permission,
          request: async (name: string) => {
            asked.push(name);
            permission = 'granted';
            return 'granted' as const;
          },
        },
        log: (_level: string, text: string) => void logs.push(text),
      },
    }),
    FONTS ? { width: 300, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  return {
    asked,
    async until(prefix: string) {
      const end = Date.now() + 5000;
      const found = () => logs.find((l) => l.startsWith(`${prefix} `));
      while (!found() && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 5)));
      }
      const line = found();
      assert.ok(line, `no "${prefix}" in:\n${logs.join('\n')}`);
      logs.splice(logs.indexOf(line), 1);
      return line.slice(prefix.length + 1);
    },
  };
}

const ASK = `<script>
  const g = navigator.geolocation;
  const say = (tag) => [
    (p) => console.log(tag, JSON.stringify(p.coords), typeof p.timestamp),
    (e) => console.log(tag, 'error', e.code),
  ];
  g.getCurrentPosition(...say('precise'));
  g.getCurrentPosition(...say('approximate'), { accuracyMode: 'approximate' });
  try { g.getCurrentPosition(() => {}, null, { accuracyMode: 'exact' }); }
  catch (e) { console.log('mode', e.name); }
</script>`;

test('with no source, a granted request is POSITION_UNAVAILABLE and nobody is asked', async () => {
  const shown = await page(ASK, undefined, 'prompt');
  assert.equal(await shown.until('mode'), 'TypeError');
  // a permission not granted, with nothing to give for a yes
  assert.equal(await shown.until('precise'), 'error 1');
  assert.deepEqual(shown.asked, []);
  const granted = await page(ASK, undefined, 'granted');
  assert.equal(await granted.until('precise'), 'error 2');
});

test('a source’s position is handed over, asked for first, and watched', async () => {
  let at: HtmlGeolocationCoordinates | null = {
    latitude: 51.478,
    longitude: -0.166,
    accuracy: 100,
    altitude: 53,
    heading: 10,
    speed: 0,
  };
  const modes: string[] = [];
  const listeners = new Set<() => void>();
  const devices: HtmlDevices = {
    geolocation: {
      position: (mode) => (modes.push(mode), at),
      watch: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
  };
  const shown = await page(
    `${ASK}<script>
      const seen = [];
      const id = navigator.geolocation.watchPosition(
        (p) => console.log('watch', p.coords.latitude),
        (e) => console.log('watch', 'error', e.code));
    </script>`,
    devices,
    'prompt',
  );
  // speed 0: the heading is null; approximate: no altitude, heading or speed
  assert.equal(
    await shown.until('precise'),
    '{"accuracy":100,"latitude":51.478,"longitude":-0.166,"altitude":53,"altitudeAccuracy":null,"heading":null,"speed":0} number',
  );
  assert.equal(
    await shown.until('approximate'),
    '{"accuracy":100,"latitude":51.478,"longitude":-0.166,"altitude":null,"altitudeAccuracy":null,"heading":null,"speed":null} number',
  );
  assert.ok(shown.asked.includes('geolocation'));
  assert.ok(modes.includes('approximate') && modes.includes('precise'));
  assert.equal(await shown.until('watch'), '51.478');
  at = { latitude: -33.865, longitude: 151.209, accuracy: 120 };
  for (const l of [...listeners]) l();
  assert.equal(await shown.until('watch'), '-33.865');
  at = null;
  for (const l of [...listeners]) l();
  assert.equal(await shown.until('watch'), 'error 2');
});
