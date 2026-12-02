// An XMLHttpRequest's user name and password (XHR 3.6.1, Fetch 4.5): what
// `open()` is given is its URL's credentials, sent only where a 401 asks
// for them, and kept as an authentication entry a later request under the
// same directory sends from the start. WPT's xhr/send-authentication-* and
// open-parameters-toString are the check.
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

/** A page's script over a server that asks for Basic authentication under
 *  `/auth/`, answering with the `Authorization` it was sent; and what it
 *  was asked, a line a request. */
async function run(script: string): Promise<{ log: string; asked: string[] }> {
  const logs: string[] = [];
  const asked: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source: `<!doctype html><html><body><script>${script}</script></body></html>`,
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          const authorization =
            request.headers.find(
              ([name]) => name.toLowerCase() === 'authorization',
            )?.[1] ?? '';
          asked.push(`${request.url} ${authorization}`.trim());
          const guarded = new URL(request.url).pathname.includes('/auth/');
          return guarded && !authorization
            ? {
                url: request.url,
                status: 401,
                statusText: 'Unauthorized',
                redirected: false,
                headers: [['www-authenticate', 'Basic realm="test"']],
                body: 'no',
              }
            : {
                url: request.url,
                status: 200,
                statusText: 'OK',
                redirected: false,
                headers: [],
                body: authorization,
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
  return { log: logs[0] ?? '', asked };
}

const GET =
  'function get(path, user, pass, header) { return new Promise(function (go) {' +
  '  var x = new XMLHttpRequest();' +
  '  if (user === undefined) x.open("GET", path); else x.open("GET", path, true, user, pass);' +
  '  if (header) x.setRequestHeader("Authorization", header);' +
  '  x.onload = function () { go(x.status + " " + x.responseText) }; x.send(); }) }';

const basic = (userinfo: string): string =>
  `Basic ${Buffer.from(userinfo).toString('base64')}`;

test("open()'s user name and password go only where a 401 asks for them, and are kept for the directory", async () => {
  const { log, asked } = await run(
    GET +
      'var r = [];' +
      'get("auth/one/a", "u1", "p1").then(function (x) { r.push(x);' +
      // the same directory, with no credentials: the entry, from the start
      '  return get("auth/one/b"); }).then(function (x) { r.push(x);' +
      // credentials of its own are no entry's to replace
      '  return get("auth/one/c", "u2", null); }).then(function (x) { r.push(x);' +
      // nor is an `Authorization` the page set
      '  return get("auth/one/d", undefined, undefined, "Basic mine"); }).then(function (x) { r.push(x);' +
      // and another directory has none
      '  return get("auth/two/e"); }).then(function (x) { r.push(x);' +
      '  console.log(r.join("|")); });',
  );
  assert.deepEqual(log.split('|'), [
    `200 ${basic('u1:p1')}`,
    `200 ${basic('u1:p1')}`,
    `200 ${basic('u2:')}`,
    '200 Basic mine',
    '401 no',
  ]);
  // no URL the network was handed has credentials in it
  assert.deepEqual(asked, [
    'https://example.test/auth/one/a',
    `https://example.test/auth/one/a ${basic('u1:p1')}`,
    `https://example.test/auth/one/b ${basic('u1:p1')}`,
    'https://example.test/auth/one/c',
    `https://example.test/auth/one/c ${basic('u2:')}`,
    'https://example.test/auth/one/d Basic mine',
    'https://example.test/auth/two/e',
  ]);
});

test("a URL's own credentials are sent as a 401 asks, and open()'s replace them a part at a time", async () => {
  const { log } = await run(
    GET +
      'var r = [];' +
      'get("https://a:b@example.test/auth/three/a").then(function (x) { r.push(x);' +
      '  return get("https://a:b@example.test/auth/four/a", null, "c"); }).then(function (x) { r.push(x);' +
      '  console.log(r.join("|")); });',
  );
  assert.deepEqual(log.split('|'), [
    `200 ${basic('a:b')}`,
    `200 ${basic('a:c')}`,
  ]);
});

test('open() converts its arguments in order, before any of its steps', async () => {
  const { log } = await run(
    'var r = []; var x = new XMLHttpRequest();' +
      'function named(n, v) { return { toString: function () { r.push(n); return v } } }' +
      'x.open(named("method", "get"), named("url", location.href),' +
      '  { valueOf: function () { r.push("async"); return true } },' +
      '  named("username", "u"), named("password", "p"));' +
      'console.log(r.join(","));',
  );
  assert.equal(log, 'method,url,username,password');
});
