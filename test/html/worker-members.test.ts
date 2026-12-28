// What a page's `Worker` takes and tells, and what a worker's global has of
// a window's and what it has not (HTML 10.2, 10.3; Navigation Timing 2).
// WPT's workers/ is the check.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What a page logs under `out`, its workers given a machine's time to come
 *  up. */
async function said(script: string): Promise<string> {
  const page = await scriptedPage(
    `<script>
      const from = (text) => URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
      ${script}
    </script>`,
    20000,
  );
  const out = await page.until('out');
  page.result.unmount();
  return out;
}

test("an error a worker's script did not catch has a null error where the page hears it, at the worker and then at the window", async () => {
  assert.equal(
    await said(`
      let at;
      const w = new Worker(from('throw new Error("hello")'));
      w.onerror = (e) => { at = [e.error === null, /hello/.test(e.message), e.lineno]; };
      window.onerror = (message, file, line, column, error) => {
        console.log('out ' + JSON.stringify([...at, /hello/.test(message), line, error === null]));
        return true;
      };
    `),
    '[true,true,1,true,1,true]',
  );
});

test("a Worker's options are a dictionary: a type or credentials of no known value is a TypeError, and nothing is started", async () => {
  assert.equal(
    await said(`
      const out = [];
      for (const options of [
        { type: '' }, { type: 'unknown' }, { credentials: 'none' }, 'module',
        { type: 'classic', credentials: 'omit' }, { type: undefined }, null, undefined,
      ]) {
        try { new Worker(from(''), options).terminate(); out.push('ok'); }
        catch (e) { out.push(e.name); }
      }
      console.log('out ' + out.join('|'));
    `),
    'TypeError|TypeError|TypeError|TypeError|ok|ok|ok|ok',
  );
});

test("a worker's performance has no navigation, timing or navigation entry, and a port a page left no start still hears", async () => {
  assert.equal(
    await said(`
      const w = new Worker(from(\`
        postMessage([typeof performance.timing, typeof performance.navigation,
          typeof performance.toJSON, 'PerformanceNavigationTiming' in self,
          performance.getEntriesByType('navigation').length,
          performance.getEntries().some((e) => e.entryType === 'navigation')].join('|'));
      \`));
      w.onmessage = (e) => {
        const { port1, port2 } = new MessageChannel();
        port2.start = 1;
        port2.onmessage = (m) => console.log('out ' + [e.data, port2.start, m.data,
          typeof performance.timing, performance.getEntriesByType('navigation').length].join('|'));
        port1.postMessage('heard');
      };
    `),
    'undefined|undefined|function|false|0|false|1|heard|object|1',
  );
});

test("a dedicated worker's global has no TimeRanges, a window's alone, though it has MediaSource", async () => {
  assert.equal(
    await said(`
      const w = new Worker(from("postMessage([typeof MediaSource, 'TimeRanges' in self].join('|'))"));
      w.onmessage = (e) => console.log('out ' + e.data + '|' + ('TimeRanges' in window));
    `),
    'function|false|true',
  );
});

test("a worker's global has none of the DOM's interfaces, nor those HTML has of a document alone", async () => {
  // WPT's dom/idlharness.any.worker and html/dom/idlharness.any.worker
  assert.equal(
    await said(`
      const w = new Worker(from(\`
        postMessage(['Node', 'NodeList', 'MutationObserver', 'Attr', 'Range',
          'Storage', 'CustomElementRegistry', 'History', 'ToggleEvent',
          'EventTarget', 'AbortController', 'CustomEvent', 'TextMetrics']
          .filter((name) => name in self).join());
      \`));
      w.onmessage = (e) => console.log('out ' + e.data);
    `),
    'EventTarget,AbortController,CustomEvent,TextMetrics',
  );
});
