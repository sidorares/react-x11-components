// A page's promise rejected with nothing to handle it (HTML 8.1.6.3):
// `unhandledrejection`, and `rejectionhandled` once something handles it.
// WPT's html/webappapis/scripting/processing-model-2/unhandled-promise-
// rejections is the check.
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

test('a rejection handled after the page was told of it is rejectionhandled, and what its handler throws is reported', async () => {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>' +
        'var reason = new Error("e");' +
        'window.onerror = function (m, f, l, c, error) { console.log("onerror " + error.message); };' +
        'window.onunhandledrejection = function (e) { console.log("unhandled " + (e.reason === reason)); };' +
        'window.onrejectionhandled = function (e) {' +
        '  console.log("handled " + (e.promise === p) + " " + (e.reason === reason) + " " + e.cancelable);' +
        '  throw new Error("e2"); };' +
        'var p = Promise.reject(reason);' +
        'setTimeout(function () { setTimeout(function () { p.catch(function () {}); }, 0); }, 0);' +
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
  while (logs.length < 3 && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, [
    'unhandled true',
    'handled true true false',
    'onerror e2',
  ]);
});
