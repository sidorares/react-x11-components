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
        '    t.fetchStart - t.navigationStart, t.responseEnd - t.navigationStart, t.secureConnectionStart - t.navigationStart, performance.navigation.redirectCount, typeof window.frameNav === "number" ? window.frameNav : "none"]))' +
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
    5,
    5,
    9,
    12,
    1,
    1,
    4,
    'http/1.1',
    2000,
    5,
    5,
    12,
    5,
    1,
    // the frame's document came in no fetch of the host's
    0,
  ]);
});
