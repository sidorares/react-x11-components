// <Html scripts>' `console` (the Console Standard): what it logs of a large
// array or typed array, folded as a browser's console folds one, and its
// labels converted as Web IDL converts a `DOMString` — what WPT's
// `console/console-log-large-array.any.js` and
// `console/console-label-conversion.any.js` read.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test('an array and a typed array show their first hundred items and how many more they hold', async () => {
  const page = await scriptedPage(
    `<script>
      console.log(new Array(250).fill(1));
      console.log(new Uint8Array(3));
      console.log(new Float64Array(101));
      console.log({ a: [1, 2], b: 'x' });
      console.log('end');
    </script>`,
  );
  await page.until('end');
  const logs = page.logs.filter((l) => l.startsWith('log: '));
  page.result.unmount();
  assert.equal(logs[0], `log: [${'1, '.repeat(100)}... 150 more items]`);
  assert.equal(logs[1], 'log: Uint8Array(3) [0, 0, 0]');
  assert.equal(
    logs[2],
    `log: Float64Array(101) [${'0, '.repeat(100)}... 1 more items]`,
  );
  assert.equal(logs[3], `log: { a: [1, 2], b: "x" }`);
});

test("a worker's log of ten million items is folded, and the worker goes on", async () => {
  const worker =
    'console.log(new Array(10000000).fill("x"));' +
    'console.log(new Uint8Array(10000000));' +
    'postMessage("logged");';
  const page = await scriptedPage(
    '<script>' +
      `var w = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}], { type: "text/javascript" })));` +
      'w.onmessage = function (e) { console.log("out " + e.data); };' +
      '</script>',
    20000,
  );
  assert.equal(await page.until('out'), 'logged');
  const folded = page.logs.filter((l) => l.includes('9999900 more items'));
  page.result.unmount();
  assert.equal(folded.length, 2);
});

test('each counting and timing method converts its label with toString, throws what it throws, and refuses a symbol', async () => {
  const page = await scriptedPage(
    `<script>
      var r = [];
      ['count', 'countReset', 'time', 'timeLog', 'timeEnd'].forEach(function (m) {
        var called = false;
        console[m]({ toString: function () { called = true; return 'L'; } });
        var thrown = 'none';
        try {
          console[m]({ toString: function () { throw new RangeError('no'); } });
        } catch (e) { thrown = e.name; }
        var symbol = 'none';
        try { console[m](Symbol('s')); } catch (e) { symbol = e.name; }
        r.push(m + ' ' + called + ' ' + thrown + ' ' + symbol);
      });
      // a label left out is 'default', and an object's is what it says
      console.count();
      console.count(undefined);
      console.count({ toString: function () { return 'mine'; } });
      console.log('out ' + JSON.stringify(r));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  const counted = page.logs.filter((l) => /^log: (default|mine): \d$/.test(l));
  page.result.unmount();
  assert.deepEqual(out, [
    'count true RangeError TypeError',
    'countReset true RangeError TypeError',
    'time true RangeError TypeError',
    'timeLog true RangeError TypeError',
    'timeEnd true RangeError TypeError',
  ]);
  assert.deepEqual(counted, [
    'log: default: 1',
    'log: default: 2',
    'log: mine: 1',
  ]);
});

test('a format string takes its arguments, and a label nothing counted or timed is warned of', async () => {
  // Console Standard 2.2, 1.2 and 1.4 (WPT's console-timing-missing-label-warnings
  // and console-number-format-specifiers-symbol)
  const page = await scriptedPage(
    `<script>
      console.log('%s has %d of %i, %f', 'a', '4.7', 9.9, '1.5x', 'more');
      console.log('%d%i%f', Symbol('s'), Symbol('s'), Symbol('s'));
      console.log('%cstyled', 'color: red');
      console.log('100% %s');
      console.log('%s %s', 'one');
      console.error('%s', 'bad');
      console.assert(false, '%s is wrong', 'it');
      console.assert(true, 'never');
      console.countReset('c');
      console.timeLog('t'); console.timeEnd('t');
      console.time('u'); console.time('u');
      console.timeLog('u', 'and', 7);
      console.log('out ' + [console.assert.length, console.count.length, console.timeLog.length]);
    </script>`,
  );
  assert.equal(await page.until('out'), '0,0,0');
  const logs = page.logs.map((l) => l.replace(/u: [\d.]+ ms/, 'u: N ms'));
  page.result.unmount();
  assert.deepEqual(logs.slice(0, -1), [
    'log: a has 4 of 9, 1.5 more',
    'log: NaNNaNNaN',
    'log: styled',
    'log: 100% %s',
    'log: one %s',
    'error: bad',
    'error: Assertion failed: it is wrong',
    "warn: Count for 'c' does not exist",
    "warn: Timer 't' does not exist",
    "warn: Timer 't' does not exist",
    "warn: Timer 'u' already exists",
    'log: u: N ms and 7',
  ]);
});
