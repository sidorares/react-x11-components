// `<Html screenOrientation>`: what a page's `screen.orientation` says of the
// screen the host turned, the `change` it hears as the host turns it, and the
// readings a motion sensor made in the screen's frame turns with it.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import {
  Html,
  orientationAngle,
  preloadHtmlScripts,
} from '../../src/html/index.js';
import type {
  HtmlScreenOrientation,
  HtmlSensorReading,
  HtmlSensors,
} from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, h, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test('an orientation’s angle is from the screen’s natural one', () => {
  const at = (natural: 'landscape' | 'portrait', type: string) =>
    orientationAngle({ natural, type } as HtmlScreenOrientation);
  assert.deepEqual(
    [
      'landscape-primary',
      'portrait-primary',
      'landscape-secondary',
      'portrait-secondary',
    ].map((t) => at('landscape', t)),
    [0, 90, 180, 270],
  );
  assert.deepEqual(
    [
      'portrait-primary',
      'landscape-primary',
      'portrait-secondary',
      'landscape-secondary',
    ].map((t) => at('portrait', t)),
    [0, 90, 180, 270],
  );
  assert.equal(orientationAngle({ type: 'portrait-primary' }), 90);
  assert.equal(orientationAngle(null), null);
  assert.equal(
    orientationAngle({ type: 'sideways' } as unknown as HtmlScreenOrientation),
    null,
  );
});

test('a ScreenOrientation’s members are Web IDL’s', async () => {
  const page = await scriptedPage(
    `<script>
      const proto = ScreenOrientation.prototype;
      const threw = (f) => { try { f(); return 'none'; } catch (e) { return e.name; } };
      Promise.all([proto.lock.call({}, 'any'), screen.orientation.lock()].map((p) => p.catch((e) => e.name))).then((p) =>
        console.log('out ' + [...p, threw(() => proto.type), threw(() => proto.unlock()), proto.lock.length, ...Object.keys(proto)].join()));
    </script>`,
  );
  assert.equal(
    await page.until('out '),
    'TypeError,TypeError,TypeError,TypeError,1,type,angle,lock,unlock,onchange',
  );
});

test('screen.orientation follows the host, and a screen-frame sensor turns with it', async () => {
  const logs: string[] = [];
  let latest: { reading: HtmlSensorReading; time: number } | null = null;
  const listeners = new Set<(r: HtmlSensorReading, t: number) => void>();
  const sensors: HtmlSensors = {
    source: () => ({ connected: true }),
    watch(_type, _hz, listener) {
      listeners.add(listener);
      if (latest) listener(latest.reading, latest.time);
      return { frequency() {}, stop: () => void listeners.delete(listener) };
    },
  };
  const markup = `<!doctype html><html><body><script>
    const o = screen.orientation;
    console.log('first', o.type, o.angle);
    o.onchange = () => console.log('change', o.type, o.angle);
    const device = new Accelerometer();
    const screenFrame = new Accelerometer({ referenceFrame: 'screen' });
    screenFrame.onreading = () => console.log('read',
      device.x, device.y, screenFrame.x, screenFrame.y);
    device.start();
    screenFrame.start();
    screenFrame.onactivate = () => console.log('active', 1);
  </script></body></html>`;
  const view = (screenOrientation?: HtmlScreenOrientation) =>
    h(Html, {
      source: markup,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      ...(screenOrientation && { screenOrientation }),
      scripts: {
        devices: { sensors },
        permissions: {
          state: () => 'granted' as const,
          request: async () => 'granted' as const,
        },
        log: (_level: string, text: string) => void logs.push(text),
      },
    });
  const result = await renderX11(
    view(),
    FONTS ? { width: 300, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  const until = async (prefix: string) => {
    const end = Date.now() + 5000;
    const found = () => logs.find((l) => l.startsWith(`${prefix} `));
    while (!found() && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 5)));
    }
    const line = found();
    assert.ok(line, `no "${prefix}" in:\n${logs.join('\n')}`);
    logs.splice(logs.indexOf(line), 1);
    return line.slice(prefix.length + 1);
  };
  assert.equal(await until('first'), 'landscape-primary 0');
  await until('active');
  await act(() =>
    result.rerender(view({ natural: 'portrait', type: 'landscape-secondary' })),
  );
  assert.equal(await until('change'), 'landscape-secondary 270');
  latest = {
    reading: { x: 1, y: 2, z: 3 },
    time: performance.timeOrigin + performance.now(),
  };
  for (const l of [...listeners]) l(latest.reading, latest.time);
  assert.equal(await until('read'), '1 2 2 -1');
  // the host saying nothing again is a turn back to a desktop's display
  await act(() => result.rerender(view()));
  assert.equal(await until('change'), 'landscape-primary 0');
});

test('a page that only listens hears the screen turn', async () => {
  const logs: string[] = [];
  const view = (screenOrientation?: HtmlScreenOrientation) =>
    h(Html, {
      source: `<!doctype html><body><script>
        screen.orientation.addEventListener('change', () =>
          console.log('change', screen.orientation.type));
      </script>`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      ...(screenOrientation && { screenOrientation }),
      scripts: { log: (_level: string, text: string) => void logs.push(text) },
    });
  const result = await renderX11(
    view(),
    FONTS ? { width: 300, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  await act(() => new Promise((r) => setTimeout(r, 50)));
  await act(() => result.rerender(view({ type: 'portrait-primary' })));
  const end = Date.now() + 5000;
  while (!logs.includes('change portrait-primary') && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 5)));
  }
  assert.deepEqual(logs, ['change portrait-primary']);
});
