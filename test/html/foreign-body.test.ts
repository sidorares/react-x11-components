// A request's or a response's body another realm of the page's made (Fetch 5,
// "extract a body"): a platform object is one whichever realm made it (Web
// IDL 3.2.16), so the page's stream handed to its frame's `fetch` is read as
// a stream. WPT's service-workers/service-worker/fetch-event.https.h2 is the
// check.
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

test("a body the page made is its frame's fetch's to send, and a frame's the page's Response's to hold, whatever kind it is", async () => {
  const logs: string[] = [];
  const text = (request: FetchRequest): string =>
    request.bytes
      ? new TextDecoder().decode(request.bytes)
      : (request.body ?? '');
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        'var f = document.createElement("iframe");' +
        'f.srcdoc = "<script>var own = 1;<\\/script>";' +
        'f.onload = async function () { try {' +
        '  var w = f.contentWindow, bytes = new TextEncoder().encode("from the page");' +
        '  var form = new FormData(); form.append("a", "1"); form.append("b", new File(["in it"], "it.txt", { type: "text/x-it" }));' +
        '  var bodies = {' +
        '    stream: new ReadableStream({ start: function (c) { c.enqueue(bytes.slice(0, 5)); c.enqueue(bytes.slice(5)); c.close(); } }),' +
        '    blob: new Blob([bytes], { type: "text/x-blob" }),' +
        '    buffer: bytes.slice().buffer, view: bytes, form: form,' +
        '    params: new URLSearchParams({ q: "a b" }) };' +
        '  for (var name in bodies) {' +
        '    var r = await w.fetch("/echo", { method: "POST", body: bodies[name], duplex: "half" });' +
        '    console.log(name + " " + await r.text()); }' +
        // and the other way round
        '  var back = new Response(new w.ReadableStream({ start: function (c) { c.enqueue(new w.TextEncoder().encode("from the frame")); c.close(); } }));' +
        '  console.log("back " + await back.text());' +
        '  console.log("blob back " + await new Response(new w.Blob(["framed"])).text());' +
        '} catch (e) { console.log("threw " + e); } console.log("done"); };' +
        'document.body.append(f);' +
        '</script></body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (_level: string, line: string) => void logs.push(line),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          const type =
            request.headers.find(
              ([k]) => k.toLowerCase() === 'content-type',
            )?.[1] ?? 'none';
          const boundary = /boundary=(.*)$/.exec(type)?.[1];
          const said = `${type}: ${text(request)}`;
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [],
            body: boundary ? said.replaceAll(boundary, 'B') : said,
          };
        },
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.includes('done') && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, [
    'stream none: from the page',
    'blob text/x-blob: from the page',
    'buffer none: from the page',
    'view none: from the page',
    'form multipart/form-data; boundary=B: ' +
      [
        '--B',
        'Content-Disposition: form-data; name="a"',
        '',
        '1',
        '--B',
        'Content-Disposition: form-data; name="b"; filename="it.txt"',
        'Content-Type: text/x-it',
        '',
        'in it',
        '--B--',
        '',
      ].join('\r\n'),
    'params application/x-www-form-urlencoded;charset=UTF-8: q=a+b',
    'back from the frame',
    'blob back framed',
    'done',
  ]);
});

test("a response a frame's fetch had is kept by the page's cache, an opaque one's body too, and one read already is not", async () => {
  // WPT's service-workers/service-worker/redirected-response
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        'var f = document.createElement("iframe");' +
        'f.srcdoc = "<script>var own = 1;<\\/script>";' +
        'f.onload = async function () { try {' +
        '  var w = f.contentWindow, cache = await caches.open("kept");' +
        '  var r = await w.fetch("/own"), again = r.clone();' +
        '  await cache.put("/own", r);' +
        '  var got = await cache.match("/own");' +
        '  console.log([r instanceof Response, r.bodyUsed, got instanceof Response, got.type,' +
        '    got.headers.get("x-said"), await got.text(), await again.text()].join(" "));' +
        '  await cache.put("/own", r).then(function () { console.log("kept twice"); },' +
        '    function (e) { console.log("used " + (e instanceof TypeError)); });' +
        '  var hidden = await w.fetch("https://other.test/x", { mode: "no-cors" });' +
        '  await cache.put("/hidden", hidden);' +
        '  got = await cache.match("/hidden");' +
        '  console.log(got.type + " " + got.status + " [" + await got.text() + "]");' +
        '  await cache.put("/x", { status: 200 }).catch(function (e) { console.log("no " + e.name); });' +
        '} catch (e) { console.log("threw " + e); } console.log("done"); };' +
        'document.body.append(f);' +
        '</script></body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (_level: string, line: string) => void logs.push(line),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => ({
          url: request.url,
          status: 200,
          statusText: 'OK',
          redirected: false,
          headers: [['x-said', 'it']],
          body: 'the body',
        }),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.includes('done') && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, [
    'false true true basic it the body the body',
    'used true',
    'opaque 0 []',
    'no TypeError',
    'done',
  ]);
});
