// `fetchLater()` in a page (Fetch 4.12 and 5.6): what it turns down, when it
// sends, and what a document and its frames may keep.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, cleanup } from 'react-x11/test';

import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type { FetchRequest } from '../../src/html/scripts/host.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);

const skip = !SCRIPTS_CONTAINED && 'needs --experimental-vm-modules';

/** What the page's requests reach, and a wait for one. */
function network(pages: Record<string, string> = {}) {
  const sent: string[] = [];
  const bodies: (string | null)[] = [];
  return {
    sent,
    bodies,
    fetch: async (request: FetchRequest) => {
      const html = pages[request.url];
      if (html === undefined) {
        sent.push(`${request.method} ${request.url}`);
        bodies.push(request.body);
      }
      return {
        url: request.url,
        status: 200,
        statusText: '',
        headers: [['content-type', 'text/html']] as [string, string][],
        redirected: false,
        body: html ?? '',
      };
    },
    async arrived(count: number): Promise<void> {
      const end = Date.now() + 5000;
      while (sent.length < count && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 5)));
      }
      assert.equal(sent.length, count, sent.join('\n'));
    },
  };
}

/** A page of `main`, an async function's body with `r` to push to, and what
 *  it left there. */
async function ran(
  main: string,
  { net = network(), body = '', headers = [] as [string, string][] } = {},
) {
  const heardLogs: string[] = [];
  const page = await scriptedPage(
    `${body}<script>(async function () { var r = [];
      var tried = function (f) { try { var v = f(); r.push(v && typeof v === 'object' ? 'ok' : v); }
        catch (e) { r.push(e.name + (e.quota === undefined ? '' : ' ' + e.quota + ' ' + e.requested)); } };
      try { ${main} } catch (e) { r.push('threw ' + e); }
      console.log('ran ' + JSON.stringify(r)); })();</script>`,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      scripts: {
        fetch: net.fetch,
        headers,
        log: (_level: string, text: string) => void heardLogs.push(text),
      },
    },
  );
  const end = Date.now() + 5000;
  const line = () => heardLogs.find((l) => l.startsWith('ran '));
  while (!line() && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 5)));
  }
  const text = line();
  assert.ok(text, `nothing in:\n${heardLogs.join('\n')}`);
  return { r: JSON.parse(text.slice(4)) as unknown[], page };
}

test(
  'fetchLater turns down what it cannot keep, and sends nothing as it is called',
  { skip },
  async () => {
    const net = network();
    const { r } = await ran(
      `
      var gone = new AbortController(); gone.abort();
      tried(function () { return fetchLater(); });
      tried(function () { return fetchLater('http://other.test/'); });
      tried(function () { return fetchLater('http://localhost/'); });
      tried(function () { return fetchLater('data:,a'); });
      tried(function () { return fetchLater('/a', { activateAfter: -1 }); });
      tried(function () { return fetchLater('/a', { signal: gone.signal }); });
      tried(function () { return fetchLater('/a', { method: 'POST', duplex: 'half', body: new ReadableStream() }); });
      tried(function () { return new FetchLaterResult(); });
      var kept = fetchLater('/a');
      r.push(kept instanceof FetchLaterResult, kept.activated, String(kept));`,
      { net },
    );
    assert.deepEqual(r, [
      'TypeError',
      'TypeError',
      'ok',
      'TypeError',
      'RangeError',
      'AbortError',
      'TypeError',
      'TypeError',
      true,
      false,
      '[object FetchLaterResult]',
    ]);
    assert.deepEqual(net.sent, []);
  },
);

test(
  'a deferred request goes once its time is up, or as its document goes, and an aborted one never',
  { skip },
  async () => {
    const net = network();
    const { r, page } = await ran(
      `
      var soon = fetchLater('/soon', { activateAfter: 0 });
      fetchLater('/last', { method: 'POST', body: 'x', activateAfter: 1e7 });
      var c = new AbortController();
      fetchLater('/never', { signal: c.signal }); c.abort();
      addEventListener('pagehide', function () { fetchLater('/hidden'); });
      await new Promise(function (go) { var look = function () { soon.activated ? go() : setTimeout(look, 1); }; look(); });
      r.push(soon.activated);`,
      { net },
    );
    assert.deepEqual(r, [true]);
    await net.arrived(1);
    await act(() => page.result.unmount());
    await net.arrived(3);
    assert.deepEqual(
      net.sent.map((line) => line.replace(/https:\/\/[^/]+/, '')),
      ['GET /soon', 'POST /last', 'GET /hidden'],
    );
    assert.equal(net.bodies[1], 'x');
  },
);

test(
  'a document keeps 64 KiB for an origin and 512 in all, and has back what it aborts',
  { skip },
  async () => {
    const { r } = await ran(`
      var post = function (at, size, signal) { return fetchLater(at, { method: 'POST', referrer: '', signal: signal,
        body: new Uint8Array(size) }); };
      var at = function (i) { return 'https://o' + i + '.test/'; };
      var all = 65536 - at(0).length, c = new AbortController();
      tried(function () { return post(at(0), all + 1); });
      tried(function () { return post(at(0), all, c.signal); });
      tried(function () { return post(at(0), 0); });
      c.abort();
      for (var i = 0; i < 9; i++) tried(function () { return post(at(i), all); });`);
    assert.deepEqual(r, [
      'QuotaExceededError 65536 65537',
      'ok',
      'QuotaExceededError 0 16',
      ...Array<string>(8).fill('ok'),
      'QuotaExceededError 0 65536',
    ]);
  },
);

/** A frame that defers `size` bytes and tells the page what came of it. */
const deferring = (size: number) =>
  `<!doctype html><script>var said; try { fetchLater('https://r.test/', { method: 'POST',
    referrer: '', body: new Uint8Array(${size} - 15) }); said = 'ok'; }
    catch (e) { said = e.name + ' ' + e.quota; } parent.postMessage(said, '*');</script>`;
const heard = (src: string, allow = '') =>
  `await new Promise(function (go) { var f = document.createElement('iframe');
    onmessage = function (e) { r.push(e.data); go(); };
    f.allow = ${JSON.stringify(allow)}; f.src = ${JSON.stringify(src)}; document.body.append(f); });`;

test(
  'a frame of another origin has 8 KiB of its own, or 64 where the page hands them over',
  { skip },
  async () => {
    const pages = {
      'https://f.test/8': deferring(8192),
      'https://f.test/9': deferring(8193),
      'https://f.test/64': deferring(65536),
      'https://g.test/65': deferring(65537),
    };
    const { r } = await ran(
      `fetchLater('https://r.test/', { method: 'POST', referrer: '', body: new Uint8Array(65536 - 15) });` +
        heard('https://f.test/8') +
        heard('https://f.test/8') +
        heard('https://f.test/9') +
        heard('https://f.test/64', 'deferred-fetch') +
        heard('https://g.test/65', 'deferred-fetch') +
        heard('https://f.test/8', "deferred-fetch-minimal 'none'"),
      { net: network(pages), body: '<div></div>' },
    );
    assert.deepEqual(r, [
      'ok',
      'ok',
      'QuotaExceededError 8192',
      'ok',
      'QuotaExceededError 65536',
      'QuotaExceededError 0',
    ]);
  },
);

test(
  'what a page keeps for a frame its `allow` hands 64 KiB is out of its own 512',
  { skip },
  async () => {
    const { r } = await ran(
      heard('https://f.test/64', 'deferred-fetch') +
        `for (var i = 0; i < 8; i++) tried(function () { var at = 'https://o' + i + '.test/';
          return fetchLater(at, { method: 'POST', referrer: '', body: new Uint8Array(65536 - at.length) }); });`,
      {
        net: network({ 'https://f.test/64': deferring(65536) }),
        body: '<div></div>',
      },
    );
    assert.deepEqual(r, [
      'ok',
      ...Array<string>(7).fill('ok'),
      'QuotaExceededError 0 65536',
    ]);
  },
);

test(
  'a page its Permissions-Policy denies deferred-fetch defers nothing, and its features name both',
  { skip },
  async () => {
    const { r } = await ran(
      `tried(function () { return fetchLater('/a', { referrer: '' }).activated; });
      r.push(document.permissionsPolicy.features().filter(function (f) { return /^deferred/.test(f); }).sort());`,
      { headers: [['permissions-policy', 'deferred-fetch=()']] },
    );
    assert.match(String(r[0]), /^QuotaExceededError 0 /);
    assert.deepEqual(r[1], ['deferred-fetch', 'deferred-fetch-minimal']);
  },
);
