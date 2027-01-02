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

test('a script a written document’s parser ends runs only where it is still in that document', async () => {
  // HTML 4.12.1.1, "prepare the script element": WPT's
  // svg/scripted/script-ancestor-disconnected-before-end-tag and
  // script-moved-to-another-document-before-end-tag. Each ran.
  const logs = await logged(
    'var end = "</" + "script>", frame = function () { return document.body.appendChild(document.createElement("iframe")); };' +
      'window.ran = [];' +
      'var d = frame().contentDocument, other = frame().contentDocument;' +
      'd.open(); d.write("<svg><script>parent.ran.push(1);" + end + "</svg><div id=d><script>document.getElementById(\'d\').remove();" + end +' +
      '  "<svg><script>parent.ran.push(2);" + end + "</svg><script>parent.ran.push(3);" + end + "</div><script>parent.ran.push(4);" + end);' +
      'd.write("<svg><script id=moved>"); other.body.append(d.getElementById("moved"));' +
      'd.write("parent.ran.push(5);" + end + "</svg><script>parent.ran.push(6);" + end); d.close();' +
      'console.log(window.ran.join());',
    1,
  );
  assert.deepEqual(logs, ['1,4,6']);
});

test('an import map written into a frame holds for the script after it, before any view draws the frame', async () => {
  // WPT's import-maps/import-maps-base-url: the map waited for the view of
  // the frame to mount, and a script that ran before then found none.
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source: `<!doctype html><html><body><script>
        const end = '</' + 'script>', f = document.body.appendChild(document.createElement('iframe'));
        const d = f.contentDocument;
        d.write('<script type=importmap>' + end + '<script>document.head.append(Object.assign(document.createElement("base"), { href: "/lib/" }));' + end);
        d.write('<script type=importmap>{"imports": {"bare": ');
        d.write('"./a.js"}}' + end + '<script>const s = document.createElement("script");' +
          's.textContent = "import(\\\\"bare\\\\").then((m) => parent.console.log(m.default), (e) => parent.console.log(String(e)))";' +
          'document.head.append(s);' + end);
        d.close();
      </script></body></html>`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      onResource: (request) =>
        request.kind === 'script'
          ? { kind: 'script', text: `export default 'from ${request.url}'` }
          : null,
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
  assert.deepEqual(logs, ['from https://example.test/lib/a.js']);
});

test('a script written into a frame may be a blob URL the page around it made, and holds the parse', async () => {
  // JetStream 3 writes each of its benchmarks into a frame in a frame, its
  // files blobs the page made: none ran, and the first said its class was
  // not defined
  const logs = await logged(
    'var end = "</" + "script>", outer = document.body.appendChild(document.createElement("iframe"));' +
      'outer.contentDocument.body.innerHTML = "<iframe></iframe>";' +
      'var d = outer.contentDocument.querySelector("iframe").contentDocument;' +
      'var src = URL.createObjectURL(new Blob(["class FromBlob {}"], { type: "text/javascript" }));' +
      'd.open(); d.write("<script>var first = 1;" + end + "<script src=\\"" + src + "\\">" + end +' +
      '  "<script>top.console.log(typeof FromBlob + \' \' + first)" + end); d.close();',
    1,
  );
  assert.deepEqual(logs, ['function 1']);
});
