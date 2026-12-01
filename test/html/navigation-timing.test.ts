// <Html scripts> — Navigation Timing 2: the document's `navigation` entry
// is observable, queued once its `load` handlers have run, and
// `performance.navigation` is the legacy `PerformanceNavigation`, with the
// constants that name its types. WPT's `navigation-timing/` holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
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
