// `hidden=until-found` (HTML 6.1): what a fragment navigation finds in such
// an element, or in a closed `<details>`, is revealed first, by the ancestor
// revealing algorithm. WPT's html/editing/the-hidden-attribute is the check.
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

/** What a page's script logged, once `count` lines are in. */
async function logged(source: string, count: number): Promise<string[]> {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source,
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
  while (logs.length < count && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs;
}

test('a fragment navigation opens the details and shows the hidden=until-found elements around its target, firing beforematch first', async () => {
  const logs = await logged(
    '<!doctype html><body>' +
      '<details id=outer><div id=mid hidden=until-found>' +
      '<details id=inner hidden=until-found><summary>s</summary><p id=target>found</p></details>' +
      '</div></details><script>' +
      'function state() { return [outer.open, mid.hidden, inner.open, inner.hidden].join(","); }' +
      'inner.addEventListener("beforematch", function (e) { console.log("inner " + state()); });' +
      'mid.addEventListener("beforematch", function (e) { console.log("mid " + (e.target === mid ? "own " : "bubbled ") + state()); });' +
      'location.hash = "#target";' +
      'setTimeout(function () { console.log("after " + state()); }, 50);' +
      '</script>',
    4,
  );
  assert.deepEqual(logs, [
    // the inner details opened before its own beforematch, its hidden
    // taken off after it, and the outer details opened last
    'inner false,until-found,true,until-found',
    'mid bubbled false,until-found,true,until-found',
    'mid own false,until-found,true,false',
    'after true,false,true,false',
  ]);
});
