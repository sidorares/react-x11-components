// What an XMLHttpRequest tells, and in what order (XHR 3.6.6, 3.6.7): the
// upload's events between `loadstart` and the answer, a request's "request
// error steps" on an abort, an error or a timeout, a second `open()` saying
// nothing, and a timeout counted from `send()` whenever it was set. WPT's
// xhr/abort-*, event-*, open-open-* and xmlhttprequest-timeout-* are the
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

const RECORD =
  'var events = [];' +
  'function record(x) {' +
  '  x.onreadystatechange = function () { events.push(x.readyState) };' +
  '  ["loadstart","progress","abort","timeout","error","load","loadend"].forEach(function (t) {' +
  '    x.addEventListener(t, function (e) { events.push(t + "(" + e.loaded + "," + e.total + "," + e.lengthComputable + ")") });' +
  '    x.upload.addEventListener(t, function (e) { events.push("upload." + t + "(" + e.loaded + "," + e.total + "," + e.lengthComputable + ")") });' +
  '  });' +
  '}';

/** Runs a page's script with a network answering `body` after `delayMs`, or
 *  failing where `fail` is set, and gives back what it logged. */
async function run(
  script: string,
  options: {
    delayMs?: number;
    fail?: boolean;
    headers?: [string, string][];
  } = {},
): Promise<string> {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source: `<!doctype html><html><body><script>${RECORD}${script}</script></body></html>`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          await new Promise((r) => setTimeout(r, options.delayMs ?? 0));
          if (options.fail) throw new TypeError('lost');
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: options.headers ?? [['content-length', '12']],
            body: 'Test Message',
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

test("an upload's events come between loadstart and the answer", async () => {
  const got = await run(
    'var x = new XMLHttpRequest(); record(x); x.open("POST", "a");' +
      'x.onloadend = function () { console.log(events.join(" ")) };' +
      'x.send("Test Message");',
  );
  assert.equal(
    got,
    '1 loadstart(0,0,false) upload.loadstart(0,12,true)' +
      ' upload.progress(12,12,true) upload.load(12,12,true) upload.loadend(12,12,true)' +
      ' 2 3 progress(12,12,true) 4 load(12,12,true) loadend(12,12,true)',
  );
});

test('a compressed body says no total, and counts what it decodes to', async () => {
  // XHR's progress-events-response-data-gzip: a body handed over decoded
  // cannot count its bytes on the wire against the length its header gives
  const got = await run(
    'var x = new XMLHttpRequest(); record(x); x.open("GET", "a");' +
      'x.onloadend = function () { console.log(events.join(" ")) };' +
      'x.send();',
    {
      headers: [
        ['content-length', '6'],
        ['content-encoding', 'gzip'],
      ],
    },
  );
  assert.equal(
    got,
    '1 loadstart(0,0,false) 2 3 progress(12,0,false) 4 load(12,0,false) loadend(12,0,false)',
  );
});

test('an upload listened to only after send() hears nothing', async () => {
  const got = await run(
    'var x = new XMLHttpRequest(); var heard = 0; x.open("POST", "a"); x.send("abc");' +
      'x.upload.onprogress = x.upload.onload = function () { heard += 1 };' +
      'x.onloadend = function () { console.log(heard) };',
  );
  assert.equal(got, '0');
});

test('an abort while the body is going tells the upload first', async () => {
  const got = await run(
    'var x = new XMLHttpRequest(); record(x); x.open("POST", "a");' +
      'x.onloadend = function () { setTimeout(function () { console.log(events.join(" ") + " " + x.readyState) }, 50) };' +
      'x.send("Test Message"); x.abort();',
    { delayMs: 20 },
  );
  assert.equal(
    got,
    '1 loadstart(0,0,false) upload.loadstart(0,12,true) 4' +
      ' upload.abort(0,0,false) upload.loadend(0,0,false)' +
      ' abort(0,0,false) loadend(0,0,false) 0',
  );
});

test('a lost request tells error, the upload first', async () => {
  const got = await run(
    'var x = new XMLHttpRequest(); record(x); x.open("POST", "a");' +
      'x.onloadend = function () { console.log(events.join(" ")) };' +
      'x.send("Test Message");',
    { fail: true },
  );
  assert.equal(
    got,
    '1 loadstart(0,0,false) upload.loadstart(0,12,true) 4' +
      ' upload.error(0,0,false) upload.loadend(0,0,false)' +
      ' error(0,0,false) loadend(0,0,false)',
  );
});

test('a second open() changes no state and says nothing', async () => {
  const got = await run(
    'var x = new XMLHttpRequest(); var states = [];' +
      'x.onreadystatechange = function () { states.push(x.readyState) };' +
      'x.open("GET", "a"); x.open("GET", "a");' +
      'x.onloadend = function () { console.log(states.join(",")) }; x.send();',
  );
  assert.equal(got, '1,2,3,4');
});

test('an abort in LOADING ends it there, once', async () => {
  const got = await run(
    'var x = new XMLHttpRequest(); var states = [];' +
      'x.onreadystatechange = function () { states.push(x.readyState); if (x.readyState === 3) x.abort(); };' +
      'x.onloadend = function () { setTimeout(function () { console.log(states.join(",") + " " + x.readyState + " " + x.status) }, 50) };' +
      'x.open("GET", "a"); x.send();',
  );
  assert.equal(got, '1,2,3,4 0 0');
});

test('a timeout set after send() counts from send(), and wins over a load', async () => {
  const got = await run(
    'var x = new XMLHttpRequest(); x.open("GET", "a");' +
      'x.onload = function () { console.log("load") };' +
      'x.ontimeout = function () { console.log("timeout " + x.readyState) };' +
      'x.send(); setTimeout(function () { x.timeout = 10 }, 30);',
    { delayMs: 200 },
  );
  assert.equal(got, 'timeout 4');
});

test('window.stop() aborts a request in a task of its own, which open() takes back', async () => {
  const got = await run(
    'var a = new XMLHttpRequest(); var told = [];' +
      'a.onabort = function () { told.push("a.abort " + a.status) };' +
      'a.open("GET", "a"); a.send();' +
      'var b = new XMLHttpRequest();' +
      'b.onabort = b.onloadend = function (e) { told.push("b." + e.type) };' +
      'b.open("GET", "b"); b.send();' +
      'window.stop(); told.push("sync " + a.readyState); b.open("GET", "b");' +
      'setTimeout(function () { console.log(told.join(", ")) }, 100);',
    { delayMs: 50 },
  );
  assert.equal(got, 'sync 1, a.abort 0');
});

test("an upload listened to as send() begins makes another origin's server answer a preflight first, and one listened to after does not", async () => {
  const logs: string[] = [];
  const asked: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><html><body><script>' +
        'function post(path, early) { return new Promise(function (go) {' +
        '  var x = new XMLHttpRequest(); x.open("POST", "https://other.test/" + path);' +
        '  if (early) x.upload.onloadstart = function () {};' +
        '  x.onloadend = function () { go(x.status) }; x.send("body");' +
        '  if (!early) x.upload.onloadstart = function () {}; }) }' +
        'post("early", true).then(function (a) { return post("late", false).then(function (b) {' +
        '  console.log(a + " " + b) }) });' +
        '</script></body></html>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          asked.push(`${request.method} ${new URL(request.url).pathname}`);
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [
              ['access-control-allow-origin', '*'],
              ['access-control-allow-methods', 'POST'],
            ],
            body: '',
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
  assert.equal(logs[0], '200 200');
  assert.deepEqual(asked, ['OPTIONS /early', 'POST /early', 'POST /late']);
});
