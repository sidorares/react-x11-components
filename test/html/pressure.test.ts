// `<Html scripts>` and the Compute Pressure API (`pressure.ts`): what a
// page's observers are told of a host's `devices.pressure`, and what they are
// told with none.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type {
  HtmlDevices,
  HtmlPressure,
  HtmlPressureState,
} from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

async function page(markup: string, devices?: HtmlDevices) {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${markup}</body></html>`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        ...(devices && { devices }),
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

test('with no pressure source, observe() rejects with NotSupportedError', async () => {
  const shown = await page(`<script>
    const o = new PressureObserver(() => console.log('told'));
    console.log('sources', PressureObserver.knownSources.join(),
      Object.isFrozen(PressureObserver.knownSources),
      PressureObserver.knownSources === PressureObserver.knownSources);
    o.observe('cpu').catch((e) => console.log('observe', e.name));
    o.observe('gpu').catch((e) => console.log('bad', e.name));
    o.observe('cpu', { sampleInterval: -1 }).catch((e) => console.log('interval', e.name));
  </script>`);
  assert.equal(await shown.until('sources'), 'cpu true true');
  assert.equal(await shown.until('bad'), 'TypeError');
  assert.equal(await shown.until('interval'), 'TypeError');
  assert.equal(await shown.until('observe'), 'NotSupportedError');
});

test('a host’s source is told on change, at most once a sample interval', async () => {
  const listeners = new Set<(s: HtmlPressureState, t: number) => void>();
  let latest: [HtmlPressureState, number] | null = null;
  const pressure: HtmlPressure = {
    supported: () => true,
    watch(_source, listener) {
      listeners.add(listener);
      if (latest) listener(latest[0], latest[1]);
      return () => void listeners.delete(listener);
    },
  };
  const update = (state: HtmlPressureState) => {
    latest = [state, performance.timeOrigin + performance.now()];
    for (const l of [...listeners]) l(latest[0], latest[1]);
  };
  const shown = await page(
    `<script>
    const plain = new PressureObserver((records) => console.log('plain',
      records.map((r) => r.source + ':' + r.state).join(), records[0].time < performance.now(),
      JSON.stringify(Object.keys(records[0].toJSON()))));
    const slow = new PressureObserver((records) => console.log('slow',
      records[0].state, Math.round(records[0].time)));
    plain.observe('cpu').then(() => console.log('observing', 1));
    slow.observe('cpu', { sampleInterval: 200 });
    const gone = new PressureObserver(() => console.log('gone told'));
    const p = gone.observe('cpu');
    gone.disconnect();
    p.catch((e) => console.log('gone', e.name));
  </script>`,
    { pressure },
  );
  assert.equal(await shown.until('observing'), '1');
  assert.equal(await shown.until('gone'), 'AbortError');
  await act(async () => update('critical'));
  assert.equal(
    await shown.until('plain'),
    'cpu:critical true ["source","state","time"]',
  );
  const first = Number((await shown.until('slow')).split(' ')[1]);
  // the same state again: the plain observer hears nothing, and the slow one
  // hears it once its interval has passed, timed then
  await act(async () => update('critical'));
  const second = Number((await shown.until('slow')).split(' ')[1]);
  assert.ok(second - first >= 199, `${first} then ${second}`);
  assert.ok(
    !shown.logs.some((l) => l.startsWith('plain ')),
    shown.logs.join('\n'),
  );
  assert.ok(!shown.logs.includes('gone told'));
});
