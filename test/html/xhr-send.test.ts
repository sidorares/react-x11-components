// What an XMLHttpRequest sends (XHR 3.6.6, step 4): a Document as the
// fragment serialization of what it holds, HTML's or XML's, UTF-8 and typed
// as one or the other, and a Content-Type the page set for a document or a
// string made to say UTF-8. WPT's xhr/send-entity-body-document*,
// send-document-lone-surrogate and send-content-type-* are the check.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type {
  FetchRequest,
  FetchResponse,
} from '../../src/html/scripts/host.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** The name each request's `Content-Type` was sent under, in order. */
const typeNames: string[] = [];

/** A page's script over a server that answers each request with its
 *  `Content-Type` and its body, a line apiece; what it logged first. */
async function run(script: string): Promise<string> {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source: `<!doctype html><html><body><script>${script}</script></body></html>`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          const typed = request.headers.find(
            ([name]) => name.toLowerCase() === 'content-type',
          );
          if (typed) typeNames.push(typed[0]);
          const type = typed?.[1] ?? '';
          const body = request.bytes
            ? new TextDecoder().decode(request.bytes)
            : (request.body ?? '');
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', 'text/plain;charset=utf-8']],
            body: `${type}\n${body}`,
          };
        },
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.length && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs[0] ?? '';
}

const POST =
  'function post(body, type) { return new Promise(function (go) {' +
  '  var x = new XMLHttpRequest(); x.open("POST", "echo");' +
  '  if (type) x.setRequestHeader("Content-Type", type);' +
  '  x.onload = function () { go(x.responseText) }; x.send(body); }) }';

test('a document is sent as what it holds serialized, UTF-8, and typed by what it is', async () => {
  const got = await run(
    POST +
      'var html = document.implementation.createHTMLDocument("");' +
      'html.body.textContent = "a \\uD800 b";' +
      'var xml = document.implementation.createDocument(null, null, null);' +
      'var empty = document.implementation.createDocument(null, null, null);' +
      'xml.appendChild(xml.createElement("t:t")).setAttribute("x", "\\uD800");' +
      'Promise.all([post(html), post(xml), post(empty)]).then(function (r) { console.log(JSON.stringify(r)); });',
  );
  const [html, xml, empty] = JSON.parse(got) as string[];
  // the doctype as `createHTMLDocument` wrote it, which is no matter here
  assert.equal(
    html.replace(/<!doctype html>/i, '<!DOCTYPE html>'),
    'text/html;charset=UTF-8\n<!DOCTYPE html><html><head><title></title></head><body>a � b</body></html>',
  );
  assert.equal(xml, 'application/xml;charset=UTF-8\n<t:t x="�"/>');
  assert.equal(empty, 'application/xml;charset=UTF-8\n');
});

test("a type the page set for a string or a document names UTF-8 for its charset, and another body's is left", async () => {
  const got = await run(
    POST +
      'Promise.all([' +
      '  post("a", "text/plain;charset=shift-jis"),' +
      '  post("a", "YO/yo;charset=x;yo=YO; X=y"),' +
      '  post("a", "text/plain;charset=\\"utf-8\\""),' +
      '  post("a", "text/plain"),' +
      '  post(new Blob(["a"]), "text/plain;charset=shift-jis"),' +
      ']).then(function (r) { console.log(JSON.stringify(r.map(function (t) { return t.split("\\n")[0] }))); });',
  );
  assert.deepEqual(JSON.parse(got), [
    'text/plain;charset=UTF-8',
    'yo/yo;charset=UTF-8;yo=YO;x=y',
    'text/plain;charset="utf-8"',
    'text/plain',
    'text/plain;charset=shift-jis',
  ]);
});

test("a Content-Type the request makes is named as HTTP writes it, and a URLSearchParams' author charset is made UTF-8", async () => {
  // WPT's xhr/setrequestheader-content-type: the default went as
  // `content-type`, and a URLSearchParams is extracted as a string
  typeNames.length = 0;
  const got = await run(
    POST +
      'var q = function () { return new URLSearchParams("a=1") };' +
      'Promise.all([post("x"), post(q(), "application/xml;charset=ASCII"),' +
      '  post(q(), "application/xml")])' +
      '.then(function (r) { console.log(JSON.stringify(r)); });',
  );
  const [string, charset, bare] = (JSON.parse(got) as string[]).map(
    (line) => line.split('\n')[0],
  );
  assert.equal(string, 'text/plain;charset=UTF-8');
  assert.equal(charset, 'application/xml;charset=UTF-8');
  assert.equal(bare, 'application/xml');
  assert.deepEqual(typeNames, ['Content-Type', 'Content-Type', 'Content-Type']);
});

test('send() converts its argument before any step, so a send() the conversion calls is what the steps find', async () => {
  // WPT's xhr/send-data-unexpected-tostring
  const got = await run(
    'var x = new XMLHttpRequest(), said = [];' +
      'x.open("POST", "echo");' +
      'x.onload = function () { said.push(x.responseText.split("\\n")[1]); console.log(said.join(" ")); };' +
      'try { x.send({ toString: function () { x.send("bomb!"); return "late"; } }); }' +
      'catch (e) { said.push(e.name); }',
  );
  assert.equal(got, 'InvalidStateError bomb!');
});
