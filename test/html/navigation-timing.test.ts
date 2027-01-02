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
import { navigationFields } from '../../src/html/resource-timing.js';
import { PAGE, scriptedPage } from './harness.js';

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
    // the frame's document came in no fetch of the host's
    0,
  ]);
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

test('a frame’s navigation entry has its document’s own times, the unload of the one before it where that was of its origin, and stays as it was once the frame is gone', async () => {
  const logs: string[] = [];
  const page = await scriptedPage(
    `<iframe id="f" src="one.html"></iframe>
    <script>
      var f = document.getElementById('f');
      var entry = function () { return f.contentWindow.performance.getEntriesByType('navigation')[0]; };
      var out = [];
      f.onload = function () {
        setTimeout(function () {
          var first = entry();
          out.push(first.unloadEventStart === 0, first.loadEventEnd >= first.domInteractive && first.domInteractive > 0);
          f.onload = function () {
            setTimeout(function () {
              var e = entry();
              var t = f.contentWindow.performance.timing;
              out.push(e.name, e.unloadEventStart > 0, e.unloadEventEnd >= e.unloadEventStart,
                e.loadEventEnd >= e.loadEventStart, e.loadEventStart >= e.domInteractive,
                t === f.contentWindow.performance.timing, t === performance.timing,
                t.loadEventEnd === performance.timeOrigin + e.loadEventEnd,
                e instanceof PerformanceResourceTiming, Object.keys(e).length,
                e.toJSON().loadEventEnd === e.loadEventEnd);
              f.remove();
              out.push(e.loadEventEnd > 0, e.type);
              console.log('out ' + JSON.stringify(out));
            }, 0);
          };
          f.src = 'two.html';
        }, 0);
      };
    </script>`,
    5000,
    {},
    1,
    '<!doctype html>',
    {},
    {
      scripts: {
        log: (_level: string, text: string) => void logs.push(text),
        fetch: async (request: { url: string }) => ({
          url: request.url,
          status: 200,
          statusText: 'OK',
          redirected: false,
          headers: [['content-type', 'text/html']],
          body: '<p>a page',
        }),
      },
    },
  );
  const end = Date.now() + 5000;
  while (!logs.some((l) => l.startsWith('out ')) && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  const out = JSON.parse(logs.find((l) => l.startsWith('out '))!.slice(4));
  page.result.unmount();
  assert.equal(new URL(out[2]).pathname.split('/').pop(), 'two.html');
  out[2] = 'two';
  assert.deepEqual(out, [
    ...[true, true, 'two', true, true, true, true],
    ...[true, false, true, true, 0, true, true, 'navigate'],
  ]);
});

test('a navigation’s redirects are told where each was of the document’s origin or let it see, and its response has no end while it arrives', () => {
  const to = (...urls: [string, string?][]) => ({
    start: 1,
    hops: urls.map(([url, allow], i) => ({
      url,
      sent: 2 + i * 2,
      answered: 3 + i * 2,
      status: i < urls.length - 1 ? 302 : 200,
      headers: allow
        ? [['Timing-Allow-Origin', allow] as [string, string]]
        : [],
    })),
    end: 20,
  });
  const own = 'https://a.test';
  const count = (clock: ResourceClock) =>
    navigationFields(clock, own)!.redirectCount;
  const end = `${own}/end`;
  assert.equal(count(to([`${own}/x`], [end])), 1);
  assert.equal(count(to(['https://b.test/x'], [end])), 0);
  assert.equal(count(to(['https://b.test/x', own], [end])), 1);
  assert.equal(count(to([`${own}/x`], ['https://b.test/x', own], [end])), 0);
  assert.equal(count(to(['https://b.test/x', '*'], [end])), 1);
  assert.equal(count(to(['https://b.test/x', 'https://c.test'], [end])), 0);
  assert.equal(
    count(to(['https://b.test/x'], ['https://b.test/y', own], [end])),
    0,
  );
  assert.equal(
    count({ ...to(['https://b.test/x', own], [end]), unreferred: true }),
    0,
  );
  const { end: _, ...arriving } = to([end]);
  const fields = navigationFields(arriving, own)!;
  assert.deepEqual([fields.responseStart, fields.responseEnd], [3, 0]);
});

test('a frame’s redirect of another origin is told where its response let the document see it', async () => {
  const logs: string[] = [];
  const page = await scriptedPage(
    `<iframe id="f"></iframe><script>
      var f = document.getElementById('f'), out = [];
      var go = function (src) { return new Promise(function (r) { f.onload = function () {
        out.push(f.contentWindow.performance.getEntriesByType('navigation')[0].redirectCount); r(); }; f.src = src; }); };
      onload = async function () { await go('https://b.test/seen'); await go('https://b.test/hidden');
        console.log('out ' + out); };
    </script>`,
    5000,
    {},
    1,
    '<!doctype html>',
    {},
    {
      scripts: {
        log: (_level: string, text: string) => void logs.push(text),
        fetch: async (request: {
          url: string;
          nextHop?: (to: string, from: object) => string | null;
        }) => {
          const to = new URL('end.html', PAGE).href;
          const headers = request.url.endsWith('seen')
            ? [['timing-allow-origin', '*']]
            : [];
          request.nextHop?.(to, { url: request.url, headers });
          return {
            url: to,
            status: 200,
            statusText: 'OK',
            redirected: true,
            headers: [['content-type', 'text/html']],
            body: '<p>a page',
          };
        },
      },
    },
  );
  const end = Date.now() + 5000;
  while (!logs.some((l) => l.startsWith('out ')) && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  page.result.unmount();
  assert.equal(
    logs.find((l) => l.startsWith('out ')),
    'out 1,0',
  );
});
