// The example browser's emulation (`examples/browser/emulation.ts`) and the
// devtools' Emulation panel over it: what a page reads of the devices a tab
// emulates, and the panel's word on what is in force.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert';
import React, { useState } from 'react';
import { act, cleanup, renderX11, screen, userEvent } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';

import {
  NO_EMULATION,
  emulatedDevices,
  overrides,
} from '../examples/browser/emulation.js';
import type { Emulation } from '../examples/browser/emulation.js';
import { EmulationPanel } from '../examples/browser/devtools/emulation.js';
import { Html, preloadHtmlScripts, useHtmlHandle } from '../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../src/html/scripts/engine.js';
import { FONTS } from './html/harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const h = React.createElement;
const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

nodeTest(
  'the devices answer from the emulation, and its changes are told',
  () => {
    let e: Emulation = NO_EMULATION;
    const { devices, moved } = emulatedDevices(() => e);
    assert.strictEqual(devices.geolocation!.position('precise'), null);
    assert.strictEqual(devices.battery!(), null);
    assert.strictEqual(devices.sensors!.source('relative-orientation'), null);
    assert.strictEqual(devices.pressure!.supported('cpu'), false);
    let told = 0;
    devices.geolocation!.watch!(() => (told += 1));
    const heard: string[] = [];
    devices.watch!((what) => heard.push(what));
    const readings: unknown[] = [];
    devices.sensors!.watch('relative-orientation', 10, (r) => readings.push(r));
    const before = e;
    e = {
      ...e,
      geolocation: { latitude: 1, longitude: 2, accuracy: 3 },
      battery: { level: 0.5, charging: false },
      attitude: { alpha: 10, beta: 20, gamma: 30 },
      pressure: 'serious',
    };
    moved(before);
    assert.strictEqual(told, 1);
    assert.deepStrictEqual(heard, ['battery']);
    assert.deepStrictEqual(readings, [{ alpha: 10, beta: 20, gamma: 30 }]);
    assert.deepStrictEqual(devices.geolocation!.position('precise'), {
      latitude: 1,
      longitude: 2,
      accuracy: 3,
    });
    assert.strictEqual(devices.battery!()?.level, 0.5);
    assert.deepStrictEqual(devices.sensors!.source('absolute-orientation'), {
      connected: true,
    });
    assert.strictEqual(devices.pressure!.supported('cpu'), true);
    assert.strictEqual(overrides(e), 4);
    e = { ...e, geolocation: 'unavailable' };
    assert.strictEqual(devices.geolocation!.position('precise'), null);
  },
);

/** A tab's page and the panel beside it, over one emulation. */
function Tab({
  onEmulate,
  logs,
}: {
  onEmulate: (set: (change: Partial<Emulation>) => void) => void;
  logs: string[];
}) {
  const handle = useHtmlHandle();
  const [emulation, setEmulation] = useState<Emulation>(NO_EMULATION);
  const [{ now, emulated }] = useState(() => {
    const now = { current: NO_EMULATION };
    return { now, emulated: emulatedDevices(() => now.current) };
  });
  const emulate = (change: Partial<Emulation>) => {
    const before = now.current;
    now.current = { ...before, ...change };
    emulated.moved(before);
    setEmulation(now.current);
  };
  onEmulate(emulate);
  return h(
    'box',
    { style: { flexGrow: 1 } },
    h(Html, {
      ref: handle.ref,
      source: `<!doctype html><body><script>
        screen.orientation.onchange = () =>
          console.log('turned', screen.orientation.type);
        navigator.geolocation.watchPosition(
          (p) => console.log('at', p.coords.latitude),
          (e) => console.log('at', 'error', e.code));
      </script>`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      style: { height: 80 },
      screenOrientation: emulation.screenOrientation,
      scripts: {
        devices: emulated.devices,
        permissions: {
          state: () => 'granted' as const,
          request: async () => 'granted' as const,
        },
        log: (_level: string, text: string) => void logs.push(text),
      },
    }),
    h(
      'box',
      { style: { flexGrow: 1, minHeight: 0 } },
      h(EmulationPanel, { handle, emulation, onEmulate: emulate }),
    ),
  );
}

test('the panel’s emulation reaches the page at once, and Reset all ends it', async () => {
  const logs: string[] = [];
  let emulate: (change: Partial<Emulation>) => void = () => {};
  await renderX11(h(Tab, { logs, onEmulate: (set) => (emulate = set) }), {
    width: 900,
    height: 900,
    fonts: FONTS!,
  });
  const until = async (prefix: string) => {
    const end = Date.now() + 5000;
    const found = () => logs.find((l) => l.startsWith(`${prefix} `));
    while (!found() && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    const line = found();
    assert.ok(line, `no "${prefix}" in:\n${logs.join('\n')}`);
    logs.splice(logs.indexOf(line), 1);
    return line.slice(prefix.length + 1);
  };
  const shows = (words: string) =>
    assert.ok(screen.getByText(words, { exact: false }), words);
  // nothing emulated: the machine has no location service
  assert.strictEqual(await until('at'), 'error 2');
  shows('nothing is emulated');
  await act(async () =>
    emulate({
      geolocation: { latitude: 51.507351, longitude: -0.127758, accuracy: 150 },
      screenOrientation: { type: 'portrait-primary', natural: 'portrait' },
    }),
  );
  assert.strictEqual(await until('at'), '51.507351');
  assert.strictEqual(await until('turned'), 'portrait-primary');
  shows('2 overrides in force');
  const reset = screen.getByRole('button', { name: 'Reset all' }) as DrawnNode;
  assert.ok(reset, 'a Reset all button');
  await userEvent.click(reset);
  assert.strictEqual(await until('at'), 'error 2');
  assert.strictEqual(await until('turned'), 'landscape-primary');
  shows('nothing is emulated');
});
