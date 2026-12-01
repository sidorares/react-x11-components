// A page's timers (HTML 8.6): a 0ms timeout is no 1ms one, and a timer set
// from timers nested past five levels waits 4ms at least. WPT's
// html/webappapis/timers is the check.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test('a 0ms timeout runs before a 1ms one set ahead of it, and a nesting past five levels is clamped to 4ms', async () => {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>' +
        'var order = [];' +
        'setTimeout(function () { order.push(2); }, 2);' +
        'setTimeout(function () { order.push(1); }, 1);' +
        'setTimeout(function () { order.push(0); }, 0);' +
        'var gaps = [], last = 0, depth = 0;' +
        'function nest() { var t = performance.now(); if (last) gaps.push(t - last); last = t;' +
        '  if (++depth < 10) setTimeout(nest, 0);' +
        // a clamped gap is 4ms, which libuv may fire a millisecond early
        // against its cached loop time, and an unclamped one some 1ms
        '  else console.log(order.join() + "|" + (gaps.slice(5).every(function (g) { return g >= 2.5; })));' +
        '}' +
        'setTimeout(nest, 20);' +
        '</script>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.length && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, ['0,1,2|true']);
});
