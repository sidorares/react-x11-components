// <Html scripts> — Performance Timeline 2's `PerformanceObserver.observe()`:
// what it takes and refuses, what `entryTypes` and `type` each do to the
// types an observer hears, and the sorted lists its callback is handed.
// WPT's `performance-timeline/` holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test('observe() takes entryTypes or type and not both, keeps to the one it was told, and replaces its entryTypes', async () => {
  const page = await scriptedPage(
    `<script>
      var out = [];
      var threw = function (f) {
        try { f(); return 'none'; } catch (e) { return e.name; }
      };
      var o = new PerformanceObserver(function () {});
      out.push(threw(function () { o.observe({}); }));
      out.push(threw(function () { o.observe({ entryTypes: 'mark' }); }));
      out.push(threw(function () {
        o.observe({ entryTypes: ['mark'], type: 'mark' });
      }));
      o.observe({ entryTypes: ['mark'] });
      out.push(threw(function () { o.observe({ type: 'measure' }); }));
      o.disconnect();
      var seen = [];
      var p = new PerformanceObserver(function (list, obs) {
        seen.push(list instanceof PerformanceObserverEntryList);
        seen.push(list.getEntries().map(function (e) { return e.name; }).join());
        obs.disconnect();
        console.log('out ' + JSON.stringify(out.concat(seen)));
      });
      p.observe({ entryTypes: ['mark'] });
      p.observe({ entryTypes: ['measure'] });
      performance.mark('m');
      performance.measure('a');
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'TypeError',
    'TypeError',
    'TypeError',
    'InvalidModificationError',
    true,
    'a',
  ]);
});
