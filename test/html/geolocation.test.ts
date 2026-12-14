// `<Html scripts>` and `navigator.geolocation` (Geolocation API) with no
// position source: what refuses a request first is what a page hears, and
// nothing of the machine reaches it.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type {
  HtmlPermissions,
  HtmlPermissionState,
} from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { h } from './harness.js';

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
