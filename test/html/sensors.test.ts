// `<Html scripts>` and the Generic Sensor API (`sensors.ts`): what a page's
// sensors read from a host's `devices.sensors`, and what they say with none.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type {
  HtmlDevices,
  HtmlSensorReading,
  HtmlSensors,
} from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** A host's sensors, as the conformance runner's virtual ones are. */
function fakeSensors() {
  const made = new Map<
    string,
    {
      latest: { reading: HtmlSensorReading; time: number } | null;
      watches: Set<{
        frequency: number;
        listener: (r: HtmlSensorReading, t: number) => void;
      }>;
    }
  >();
  const sensors: HtmlSensors = {
    source: (type) => (made.has(type) ? { connected: true } : null),
    watch(type, frequency, listener) {
      const v = made.get(type)!;
      const w = { frequency, listener };
      v.watches.add(w);
      if (v.latest) listener(v.latest.reading, v.latest.time);
      return {
        frequency: (hz) => void (w.frequency = hz),
        stop: () => void v.watches.delete(w),
      };
    },
  };
  return {
    sensors,
    create: (type: string) =>
      made.set(type, { latest: null, watches: new Set() }),
    update(type: string, reading: HtmlSensorReading) {
      const v = made.get(type)!;
      const time = performance.timeOrigin + performance.now();
      v.latest = { reading, time };
      for (const w of [...v.watches]) w.listener(reading, time);
    },
    requested: (type: string) =>
      Math.max(0, ...[...made.get(type)!.watches].map((w) => w.frequency)),
  };
}

async function page(markup: string, devices?: HtmlDevices) {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${markup}</body></html>`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        ...(devices && { devices }),
        permissions: {
          state: () => 'granted' as const,
          request: async () => 'granted' as const,
        },
        log: (_level: string, text: string) => void logs.push(text),
      },
    }),
    FONTS ? { width: 300, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  return {
    logs,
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

test('with no sensors, a sensor fails to start with NotReadableError', async () => {
  const shown = await page(`<script>
    const s = new Accelerometer({ frequency: 30 });
    console.log('made', s.activated, s.hasReading, s.x, s.timestamp,
      typeof Sensor, typeof SensorErrorEvent);
    s.onerror = (e) => console.log('error', e.error.name, s.activated);
    s.start();
    try { new Accelerometer({ frequency: NaN }); } catch (e) { console.log('nan', e.name); }
    try { new Sensor(); } catch (e) { console.log('abstract', e.name); }
  </script>`);
  assert.equal(
    await shown.until('made'),
    'false false null null function function',
  );
  assert.equal(await shown.until('nan'), 'TypeError');
  assert.equal(await shown.until('abstract'), 'TypeError');
  assert.equal(await shown.until('error'), 'NotReadableError false');
});

test('a host’s sensor is read, rounded, shared, and held to the frequency asked', async () => {
  const fake = fakeSensors();
  fake.create('accelerometer');
  fake.create('relative-orientation');
  const shown = await page(
    `<script>
    const a = new Accelerometer({ frequency: 500 });
    const b = new Accelerometer({ frequency: 5 });
    a.onactivate = () => console.log('active', a.activated);
    a.onreading = () => console.log('a', a.x, a.y, a.z, a.timestamp > 0);
    a.start();
    b.onreading = () => console.log('b', b.x, b.timestamp === a.timestamp);
    b.start();
    const o = new RelativeOrientationSensor();
    o.onreading = () => {
      const m = new Float64Array(16);
      o.populateMatrix(m);
      console.log('o', o.quaternion.map((v) => Math.round(v * 1e6) / 1e6).join(','),
        m[5], Object.isFrozen(o.quaternion));
    };
    o.start();
    window.stopA = () => { a.stop(); console.log('stopped', a.x, a.hasReading, b.x); };
  </script>`,
    { sensors: fake.sensors },
  );
  assert.equal(await shown.until('active'), 'true');
  await act(() => new Promise((r) => setTimeout(r, 30)));
  assert.equal(fake.requested('accelerometer'), 60);
  await act(async () =>
    fake.update('accelerometer', { x: 1.12345, y: 2.16, z: -3 }),
  );
  assert.equal(await shown.until('a'), '1.1 2.2 -3 true');
  assert.equal(await shown.until('b'), '1.1 true');
  await act(async () =>
    fake.update('relative-orientation', { alpha: 0, beta: -180, gamma: 0 }),
  );
  assert.equal(await shown.until('o'), '-1,0,0,0 -1 true');
});

test('sensors in a same-origin frame read as the page’s do, at the same moment', async () => {
  const fake = fakeSensors();
  fake.create('gyroscope');
  fake.update('gyroscope', { x: 1, y: 2, z: 3 });
  const shown = await page(
    `<iframe id=f srcdoc="<script>window.ready = 1<\/script>"></iframe><script>
    onload = async () => {
      const s = new Gyroscope();
      const fs = new f.contentWindow.Gyroscope();
      const got = (x, n) => new Promise((r) => x.addEventListener(n, r, { once: true }));
      window.focus();
      const all = Promise.all([got(fs, 'activate'), got(fs, 'reading'),
        got(s, 'activate'), got(s, 'reading')]);
      fs.start();
      s.start();
      await all;
      const shifted = fs.timestamp + f.contentWindow.performance.timeOrigin - performance.timeOrigin;
      console.log('read', s.x === fs.x, Math.abs(shifted - s.timestamp) < 0.5);
    };
  </script>`,
    { sensors: fake.sensors },
  );
  assert.equal(await shown.until('read'), 'true true');
});

test('ambient light is told to the nearest 50 lux, and only where it moved by 25', async () => {
  const fake = fakeSensors();
  fake.create('ambient-light');
  const shown = await page(
    `<script>
    const s = new AmbientLightSensor();
    s.onactivate = () => console.log('active', s.illuminance);
    s.onreading = () => console.log('lux', s.illuminance, document.hidden);
    s.start();
  </script>`,
    { sensors: fake.sensors },
  );
  assert.equal(await shown.until('active'), 'null');
  await act(async () => fake.update('ambient-light', { illuminance: 127 }));
  assert.equal(await shown.until('lux'), '150 false');
  // within 25 lux of the last taken is no new reading, and one that rounds to
  // what the page has is none either
  await act(async () => fake.update('ambient-light', { illuminance: 140 }));
  await act(async () => fake.update('ambient-light', { illuminance: 165 }));
  await act(async () => fake.update('ambient-light', { illuminance: 24 }));
  assert.equal(await shown.until('lux'), '0 false');
  assert.ok(
    !shown.logs.some((l) => l.startsWith('lux ')),
    shown.logs.join('\n'),
  );
});

test('deviceorientation reads relative orientation, falls back to absolute, and is nulls with neither', async () => {
  const fake = fakeSensors();
  fake.create('absolute-orientation');
  fake.update('absolute-orientation', {
    alpha: 1.23456,
    beta: 2.2,
    gamma: 3.3,
  });
  const shown = await page(
    `<script>
    let sync = true;
    addEventListener('deviceorientation', (e) => console.log('o', sync,
      e.alpha, e.beta, e.gamma, e.absolute, e instanceof DeviceOrientationEvent), { once: true });
    ondeviceorientationabsolute = (e) => { console.log('abs', e.alpha, e.absolute); ondeviceorientationabsolute = null; };
    sync = false;
    console.log('made', document.createEvent('DeviceOrientationEvent').alpha,
      new DeviceMotionEvent('x', { acceleration: { x: 1 } }).acceleration.y);
  </script>`,
    { sensors: fake.sensors },
  );
  assert.equal(await shown.until('made'), 'null null');
  assert.equal(
    await shown.until('o'),
    'false 1.2000000000000002 2.2 3.3000000000000003 true true',
  );
  assert.equal(await shown.until('abs'), '1.2000000000000002 true');
});

test('devicemotion is told of every sensor there is, and nulls of the rest', async () => {
  const fake = fakeSensors();
  fake.create('linear-acceleration');
  fake.create('gyroscope');
  const shown = await page(
    `<script>
    addEventListener('devicemotion', (e) => console.log('m',
      e.acceleration.x, e.accelerationIncludingGravity.x, e.rotationRate.alpha,
      e.interval), { once: true });
  </script>`,
    { sensors: fake.sensors },
  );
  await act(() => new Promise((r) => setTimeout(r, 30)));
  await act(async () =>
    fake.update('linear-acceleration', { x: 1.04, y: 0, z: 0 }),
  );
  await act(() => new Promise((r) => setTimeout(r, 30)));
  assert.ok(
    !shown.logs.some((l) => l.startsWith('m ')),
    'waits for the gyroscope',
  );
  await act(async () => fake.update('gyroscope', { x: Math.PI, y: 0, z: 0 }));
  assert.equal(await shown.until('m'), '1 null 180 16');
});
