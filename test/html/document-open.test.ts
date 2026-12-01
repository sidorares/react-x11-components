// `document.open()` (HTML 8.4.2, "document open steps"): what it does to the
// document it opens. WPT's
// html/webappapis/dynamic-markup-insertion/opening-the-input-stream is the
// check.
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
async function logged(script: string, count: number): Promise<string[]> {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source: `<!doctype html><html><body><script>${script}</script></body></html>`,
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

test('a frame’s document a script opens is at the opener’s address, and its window’s location with it', async () => {
  const logs = await logged(
    'var f = document.body.appendChild(document.createElement("iframe"));' +
      'var d = f.contentDocument;' +
      'console.log("before " + d.URL + " " + f.contentWindow.location.href);' +
      'console.log("same " + (d.open() === d));' +
      'console.log("after " + d.URL + " " + f.contentWindow.location.href);',
    3,
  );
  assert.deepEqual(logs, [
    'before about:blank about:blank',
    'same true',
    'after https://example.test/page.html https://example.test/page.html',
  ]);
});

test('a document no longer fully active keeps its address when it is opened', async () => {
  const logs = await logged(
    'var f = document.body.appendChild(document.createElement("iframe"));' +
      'var d = f.contentDocument; f.remove();' +
      'console.log("same " + (d.open() === d));' +
      'console.log("after " + d.URL);',
    2,
  );
  assert.deepEqual(logs, ['same true', 'after about:blank']);
});

test('a frame’s first document is in quirks mode, and one opened in no-quirks mode until its parser says otherwise', async () => {
  const logs = await logged(
    'function mode(d) { return d.compatMode === "BackCompat" ? "quirks" : "standards"; }' +
      'var f = document.body.appendChild(document.createElement("iframe"));' +
      'var d = f.contentDocument, seen = [mode(d)];' +
      'd.open(); seen.push(mode(d), d.readyState); d.close(); seen.push(mode(d));' +
      'd.open(); d.write("<!doctype html public"); seen.push(mode(d));' +
      'd.write(" \\"-//IETF//DTD HTML 3//\\">"); d.close(); seen.push(mode(d));' +
      'd.open(); d.write("<!doctype html>"); d.close(); seen.push(mode(d));' +
      'console.log(seen.join());',
    1,
  );
  assert.deepEqual(logs, [
    'quirks,standards,loading,quirks,standards,quirks,standards',
  ]);
});
