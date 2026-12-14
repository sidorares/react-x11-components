// `<Html scripts>` and `navigator.geolocation` (Geolocation API): with no
// position source, what refuses a request first is what a page hears, and
// nothing of the machine reaches it; with a host's (`devices.geolocation`),
// what a page is handed, what it is asked and what its watches hear.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type {
  HtmlDevices,
  HtmlGeolocationCoordinates,
  HtmlPermissions,
  HtmlPermissionState,
} from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const PAGE = 'https://example.test/page.html';

function permissions(
  held: Record<string, HtmlPermissionState>,
): HtmlPermissions {
  return {
    state: (name: string) => held[name] ?? 'prompt',
    request: (name: string) => Promise.resolve(held[name] ?? 'denied'),
    watch: () => () => {},
  };
}

async function page(
  markup: string,
  options: { permissions?: HtmlPermissions; url?: string } = {},
) {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${markup}</body></html>`,
      partial: false,
      baseUrl: options.url ?? PAGE,
      scripts: {
        ...(options.permissions && { permissions: options.permissions }),
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
      },
    }),
    { backend: 'mock' },
  );
  return {
    logs,
    async until(prefix: string) {
      const end = Date.now() + 5000;
      const found = () => logs.find((l) => l.startsWith(`log: ${prefix}`));
      while (!found() && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 5)));
      }
      const line = found();
      assert.ok(line, `no "${prefix}" in:\n${logs.join('\n')}`);
      return line.slice(`log: ${prefix}`.length).trim();
    },
  };
}

/** A request, and what its error callback hears: its code, whether it was
 *  told after the call returned, and whether it is the interface's. */
const ASK = `
  const ask = (label, how, options) => {
    let returned = false;
    const id = navigator.geolocation[how](
      () => console.log(label, 'position'),
      (e) => console.log(label, e.code, returned,
        e instanceof GeolocationPositionError, e.code === e.TIMEOUT ? 'timeout' : ''),
      options);
    returned = true;
    return id;
  };
`;

test('a page with no permission is denied, after the call returns', async () => {
  const shown = await page(`<script>${ASK}
    ask('current', 'getCurrentPosition');
    const id = ask('watch', 'watchPosition');
    console.log('id', typeof id, id > 0);
  </script>`);
  assert.equal(await shown.until('id'), 'number true');
  assert.equal(await shown.until('current'), '1 true true');
  assert.equal(await shown.until('watch'), '1 true true');
});

test('a page granted, with no position source, hears no position', async () => {
  const shown = await page(
    `<script>${ASK}
    ask('unavailable', 'getCurrentPosition');
    ask('timeout', 'getCurrentPosition', { timeout: 0 });
    ask('negative', 'watchPosition', { timeout: -100, maximumAge: -100 });
    const cleared = ask('cleared', 'watchPosition');
    navigator.geolocation.clearWatch(cleared);
    for (const id of [NaN, -1, 0, 2147483648, Infinity]) navigator.geolocation.clearWatch(id);
    setTimeout(() => console.log('done'), 50);
  </script>`,
    { permissions: permissions({ geolocation: 'granted' }) },
  );
  assert.equal(await shown.until('unavailable'), '2 true true');
  assert.equal(await shown.until('timeout'), '3 true true timeout');
  assert.equal(await shown.until('negative'), '3 true true timeout');
  await shown.until('done');
  assert.ok(!shown.logs.some((l) => l.includes('cleared')));
  assert.ok(!shown.logs.some((l) => l.includes('position')));
});

test('a page not in a secure context is denied, whatever is granted', async () => {
  const shown = await page(
    `<script>${ASK}
    ask('insecure', 'getCurrentPosition', { timeout: 0 });
    console.log('kinds', typeof Geolocation, typeof GeolocationPositionError,
      typeof GeolocationPosition, typeof GeolocationCoordinates);
  </script>`,
    {
      permissions: permissions({ geolocation: 'granted' }),
      url: 'http://example.test/page.html',
    },
  );
  assert.equal(
    await shown.until('kinds'),
    'function function undefined undefined',
  );
  assert.equal(await shown.until('insecure'), '1 true true');
});

test('what Web IDL converts is converted, and nothing is the page’s to make', async () => {
  const shown = await page(`<script>
    const tries = {
      none: () => navigator.geolocation.getCurrentPosition(),
      notFunction: () => navigator.geolocation.getCurrentPosition({}),
      badError: () => navigator.geolocation.getCurrentPosition(() => {}, 5),
      badOptions: () => navigator.geolocation.getCurrentPosition(() => {}, null, 5),
      made: () => new Geolocation(),
      madeError: () => new GeolocationPositionError(),
      borrowed: () => Geolocation.prototype.watchPosition.call({}, () => {}),
    };
    for (const [name, run] of Object.entries(tries)) {
      try { run(); console.log(name, 'ran'); }
      catch (e) { console.log(name, e.name); }
    }
    console.log('same', navigator.geolocation === navigator.geolocation,
      GeolocationPositionError.TIMEOUT, Object.prototype.toString.call(navigator.geolocation));
  </script>`);
  assert.equal(await shown.until('none'), 'TypeError');
  assert.equal(await shown.until('notFunction'), 'TypeError');
  assert.equal(await shown.until('badError'), 'TypeError');
  assert.equal(await shown.until('badOptions'), 'TypeError');
  assert.equal(await shown.until('made'), 'TypeError');
  assert.equal(await shown.until('madeError'), 'TypeError');
  assert.equal(await shown.until('borrowed'), 'TypeError');
  assert.equal(await shown.until('same'), 'true 3 [object Geolocation]');
});

// --- with a position source ----------------------------------------------

async function sourcedPage(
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

const MODES = `<script>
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
  const shown = await sourcedPage(MODES, undefined, 'prompt');
  assert.equal(await shown.until('mode'), 'TypeError');
  // a permission not granted, with nothing to give for a yes
  assert.equal(await shown.until('precise'), 'error 1');
  assert.deepEqual(shown.asked, []);
  const granted = await sourcedPage(MODES, undefined, 'granted');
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
  const shown = await sourcedPage(
    `${MODES}<script>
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
