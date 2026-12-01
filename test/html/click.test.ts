// What a script's `click()` does (HTML 6.4.1): a synthetic click, which an
// element runs once at a time, its click in progress flag holding a second
// one off until the first is over. WPT's
// html/dom/elements/elements-in-the-dom/click-in-progress-flag is the check.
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
async function logged(body: string, count: number): Promise<string[]> {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source: `<!doctype html><html><body>${body}</body></html>`,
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

test('click() from inside its own click does nothing, and runs again once it is over', async () => {
  const logs = await logged(
    '<div id="d"></div><script>' +
      'var d = document.getElementById("d"), n = 0;' +
      'd.addEventListener("click", function () { n++; d.click(); });' +
      'd.click(); d.click();' +
      'console.log("clicks " + n);' +
      '</script>',
    1,
  );
  assert.deepEqual(logs, ['clicks 2']);
});
