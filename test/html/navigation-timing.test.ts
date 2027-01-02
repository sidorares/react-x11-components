// <Html scripts> — Navigation Timing 2: the document's `navigation` entry
// is observable, queued once its `load` handlers have run, and
// `performance.navigation` is the legacy `PerformanceNavigation`, with the
// constants that name its types. WPT's `navigation-timing/` holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type { ResourceClock } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { DomHost } from '../../src/html/scripts/host.js';
import { mulberry32 } from '../mulberry32.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test('the navigation entry is queued to its observers after the load handlers, and buffered after that', async () => {
  const page = await scriptedPage(
    `<script>
      var out = [PerformanceObserver.supportedEntryTypes.includes('navigation')];
      var during = -1;
      addEventListener('load', function () {
        during = performance.getEntriesByType('navigation')[0].loadEventEnd;
      });
      new PerformanceObserver(function (list, obs) {
        var e = list.getEntries()[0];
        obs.disconnect();
        out.push(e.entryType, during, e.loadEventEnd >= e.loadEventStart, e.loadEventEnd > 0);
        new PerformanceObserver(function (again, o) {
          o.disconnect();
          out.push(again.getEntries().length);
          var nav = performance.navigation;
          out.push(nav instanceof PerformanceNavigation, nav.type,
            PerformanceNavigation.TYPE_RELOAD, nav.TYPE_BACK_FORWARD,
            JSON.stringify(nav));
          console.log('out ' + JSON.stringify(out));
        }).observe({ type: 'navigation', buffered: true });
      }).observe({ entryTypes: ['navigation'] });
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    true,
    'navigation',
    0,
    true,
    true,
    1,
    true,
    0,
    1,
    2,
    '{"type":0,"redirectCount":0}',
  ]);
});

test('performance.timing is one PerformanceTiming, and performance.toJSON holds it and the navigation by their own toJSON', async () => {
  const page = await scriptedPage(
    `<script>
      addEventListener('load', function () {
        setTimeout(function () {
          var t = performance.timing;
          var json = performance.toJSON();
          var mine = t.toJSON();
          var keys = Object.keys(mine);
          console.log('out ' + JSON.stringify([
            t === performance.timing,
            t instanceof PerformanceTiming,
            Object.prototype.toString.call(t),
            typeof t.toJSON,
            keys.length,
            keys.every(function (k) { return mine[k] === t[k] && json.timing[k] === t[k]; }),
            t.loadEventEnd > 0,
            json.timeOrigin === performance.timeOrigin,
            JSON.stringify(json.navigation),
            (function () { try { new PerformanceTiming(); return 'made'; } catch (e) { return e.name; } })(),
            (function () { try { return Object.getOwnPropertyDescriptor(PerformanceTiming.prototype, 'fetchStart').get.call({}); } catch (e) { return e.name; } })(),
          ]));
        }, 0);
      });
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    true,
    true,
    '[object PerformanceTiming]',
    'function',
    21,
    true,
    true,
    true,
    '{"type":0,"redirectCount":0}',
    'TypeError',
    'TypeError',
  ]);
});

test('the navigation entry and performance.timing say what the host timed the document’s fetch at, and a frame’s document none of it', async () => {
  const page = 'https://example.test/dir/page.html';
  // what `HtmlNetwork.document` stamps: a same-origin redirect, then the page
  const timing: ResourceClock = {
    start: 1,
    restarted: 1.5,
    hops: [
      {
        url: 'https://example.test/old',
        sent: 2,
        answered: 4,
        status: 301,
        headers: [],
      },
      {
        url: page,
        sent: 5,
        answered: 9,
        status: 200,
        headers: [['content-type', 'text/html']],
      },
    ],
    end: 12,
    bytes: 2000,
  };
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><iframe srcdoc="<script>parent.frameNav = performance.getEntriesByType(\'navigation\')[0].responseEnd</script>"></iframe><script>' +
        "addEventListener('load', function () { setTimeout(function () {" +
        "  var e = performance.getEntriesByType('navigation')[0], t = performance.timing;" +
        "  console.log('out ' + JSON.stringify([e.fetchStart, e.requestStart, e.responseStart, e.responseEnd, e.redirectCount, e.redirectStart, e.redirectEnd, e.nextHopProtocol, e.encodedBodySize, e.secureConnectionStart," +
        '    t.fetchStart - t.navigationStart, t.responseEnd - t.navigationStart, t.secureConnectionStart - t.navigationStart, performance.navigation.redirectCount, e.criticalCHRestart, Number.isInteger(t.fetchStart), typeof window.frameNav === "number" ? window.frameNav : "none"]))' +
        '}, 0) });' +
        '</script></body></html>',
      partial: false,
      baseUrl: page,
      onResource: () => null,
      scripts: {
        navigationTiming: timing,
        log: (_level: string, text: string) => void logs.push(text),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.some((l) => l.startsWith('out ')) && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  const out = JSON.parse(logs.find((l) => l.startsWith('out '))!.slice(4));
  assert.deepEqual(out, [
    // each as long after the navigation's start, which is at 1: a time that
    // is the start itself is still one, and not the 0 of none
    4,
    4,
    8,
    11,
    1,
    0.005,
    3,
    'http/1.1',
    2000,
    4,
    4,
    11,
    4,
    1,
    // a restart for a critical client hint is on the same clock
    0.5,
    // the older interface's times are whole milliseconds
    true,
    // the frame's document came in no fetch of the host's
    0,
  ]);
});

test('a navigation made again for a critical client hint starts where it first did', async () => {
  const at = performance.now();
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source: `<!doctype html><script>addEventListener('load', function () { setTimeout(function () {
         var e = performance.getEntriesByType('navigation')[0];
         console.log(JSON.stringify([e.startTime, e.criticalCHRestart, e.fetchStart]));
       }, 0); });</script>`,
      partial: false,
      baseUrl: 'https://example.test/',
      scripts: {
        log: (_level: string, text: string) => void logs.push(text),
        navigationTiming: {
          navigated: at - 9,
          restarted: at - 6,
          start: at - 5,
          hops: [
            {
              url: 'https://example.test/',
              sent: at - 5,
              answered: at - 2,
              status: 200,
              headers: [],
            },
          ],
          end: at - 1,
        },
      },
    }),
    { backend: 'mock' },
  );
  for (let i = 0; i < 1000 && !logs.length; i += 1) {
    await act(() => new Promise((r) => setTimeout(r, 5)));
  }
  const [start, restart, fetch] = JSON.parse(logs[0]!);
  assert.equal(start, 0);
  assert.ok(Math.abs(restart - 3) < 0.01, `restarted at ${restart}`);
  assert.ok(Math.abs(fetch - 4) < 0.01, `fetched at ${fetch}`);
});

test('performance.now() counts from the document’s own time origin, in the page and in each frame', async () => {
  // a process that has been running a while, which no document counts
  await new Promise((r) => setTimeout(r, 1500));
  const page = await scriptedPage(
    `<iframe srcdoc="<script>parent.inner = [performance.now(), performance.timeOrigin]</script>"></iframe>
    <script>
      var first = performance.now();
      addEventListener('load', function () {
        setTimeout(function () {
          var e = performance.getEntriesByType('navigation')[0];
          requestAnimationFrame(function (at) {
            console.log('out ' + JSON.stringify([first, inner[0], at,
              inner[1] >= performance.timeOrigin,
              performance.timeOrigin + performance.now(),
              new Event('x').timeStamp <= performance.now(), e.responseEnd < 1000]));
          });
        }, 0);
      });
    </script>`,
  );
  const [first, inner, frame, later, absolute, stamped, response] = JSON.parse(
    await page.until('out'),
  );
  page.result.unmount();
  for (const time of [first, inner, frame]) {
    assert.ok(time >= 0 && time < 1500, `${time} is past the document's start`);
  }
  // and `timeOrigin + now()` is still the instant it was
  const host = performance.timeOrigin + performance.now();
  assert.ok(Math.abs(host - absolute) < 1000, `${absolute} against ${host}`);
  assert.deepEqual([later, stamped, response], [true, true, true]);
});

test('a time the page read comes back from the host the time it was', () => {
  const random = mulberry32(1);
  for (let i = 0; i < 2000; i += 1) {
    const clockFrom = random() * 1e5;
    // `performance.now()` is to five microseconds
    const read = Math.ceil(random() * 1e6) / 200;
    const back = DomHost.prototype.local.call({ clockFrom }, read + clockFrom);
    assert.equal(back, read);
  }
});
