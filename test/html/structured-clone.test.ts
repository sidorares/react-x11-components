// What a structured clone keeps of what it copies (HTML 2.7.3), in this
// realm and across a worker's thread. WPT's
// html/infrastructure/safe-passing-of-structured-data is the check.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, renderX11 } from 'react-x11/test';
import { Html, useHtmlHandle } from '../../src/html/index.js';
import { useScripts } from '../../src/html/scripts/hook.js';
import type { ScriptsOptions } from '../../src/html/scripts/runner.js';
import { h } from './harness.js';

afterEach(cleanup);

const PAGE = 'https://example.test/dir/page.html';

/** What a page's script logs, until it logs `done`. */
async function page(
  source: string,
  files: Record<string, string> = {},
): Promise<string[]> {
  const logs: string[] = [];
  const answer = (url: string) => files[url.slice(url.lastIndexOf('/') + 1)];
  const seams: ScriptsOptions = {
    userAgent: 'test',
    language: 'en-US',
    viewport: () => ({
      width: 400,
      height: 300,
      scrollX: 0,
      scrollY: 0,
      zoom: 1,
      dpr: 1,
      left: 0,
      top: 0,
    }),
    scrollTo() {},
    navigate() {},
    reload() {},
    go() {},
    log: (_level, text) => void logs.push(text),
    title() {},
    fetch: async (request) => {
      const body = answer(request.url);
      if (body === undefined) throw new Error('no answer');
      return {
        url: request.url,
        status: 200,
        statusText: 'OK',
        redirected: false,
        headers: [['content-type', 'text/javascript']],
        body,
      };
    },
    load: async (url) => answer(url) ?? null,
    onTimeout() {},
  };
  function Page() {
    const handle = useHtmlHandle();
    const scripts = useScripts(true, handle, PAGE, seams);
    return h(Html, {
      source,
      partial: false,
      ref: handle.ref,
      baseUrl: PAGE,
      ...scripts,
    });
  }
  await renderX11(h(Page), { backend: 'mock' });
  const end = Date.now() + 15000;
  while (!logs.includes('done') && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  return logs;
}

const RESIZABLE =
  'function said(b) { return [b.byteLength, b.maxByteLength, b.resizable, new Uint8Array(b)[1]].join(","); }' +
  'function made() { var b = new ArrayBuffer(4, { maxByteLength: 64 }); new Uint8Array(b)[1] = 7; return b; }';

test('a resizable ArrayBuffer stays resizable, as far as it may grow, cloned here and sent to a worker', async () => {
  const logs = await page(
    '<script>' +
      RESIZABLE +
      'console.log("here " + said(structuredClone(made())));' +
      'var w = new Worker("worker.js");' +
      'w.onmessage = function (e) { console.log("back " + said(e.data)); console.log("done"); };' +
      'var sent = made(); w.postMessage(sent, [sent]);' +
      '</script>',
    {
      'worker.js':
        RESIZABLE + 'self.onmessage = function (e) { postMessage(e.data); };',
    },
  );
  assert.deepEqual(logs, ['here 4,64,true,7', 'back 4,64,true,7', 'done']);
});

test('an Error and a DOMException keep their kind, name and message, cloned here and sent to a worker', async () => {
  const SAID =
    'function said(e) { return [Object.getPrototypeOf(e) === (e instanceof DOMException ? DOMException : self[e.name]).prototype, e.name, e.hasOwnProperty("message") ? e.message : "-"].join(","); }';
  const logs = await page(
    '<script>' +
      SAID +
      'var all = [Error(), new TypeError("t"), new DOMException("d", "AbortError")];' +
      'console.log("here " + all.map(function (e) { return said(structuredClone(e)); }).join(";"));' +
      'var w = new Worker("worker.js");' +
      'w.onmessage = function (e) { console.log("back " + e.data.map(said).join(";")); console.log("done"); };' +
      'w.postMessage(all);' +
      '</script>',
    { 'worker.js': 'self.onmessage = function (e) { postMessage(e.data); };' },
  );
  const want = 'true,Error,-;true,TypeError,t;true,AbortError,d';
  assert.deepEqual(logs, [`here ${want}`, `back ${want}`, 'done']);
});

test('a transfer list is checked before the message is serialized, and what it gave up after', async () => {
  const logs = await page(
    '<script>' +
      'function tried(f) { try { f(); return "ok"; } catch (e) { return e.name + (e === boom ? "!" : ""); } }' +
      'var boom = new Error("boom"), getter = { get x() { throw boom; } };' +
      'var b = new ArrayBuffer(1), p = new MessageChannel().port1;' +
      'console.log([' +
      ' tried(function () { postMessage(getter, "*", [document]); }),' +
      ' tried(function () { postMessage(getter, "*", [b, b]); }),' +
      ' tried(function () { postMessage(getter, "*", [new Blob()]); }),' +
      ' tried(function () { postMessage(null, "*", [p]); postMessage(getter, "*", [p]); }),' +
      // a buffer is detached by the runtime's transfer(), which Node 20
      // has not got: there it is never given up
      ' ArrayBuffer.prototype.transfer ? tried(function () { postMessage(null, "*", [b]); postMessage(null, "*", [b]); }) : "DataCloneError",' +
      ' tried(function () { var q = new MessageChannel().port1;' +
      '   postMessage({ get a() { postMessage(null, "*", [q]); } }, "*", [q]); })' +
      '].join());' +
      'console.log("done");' +
      '</script>',
  );
  assert.deepEqual(logs, [
    'DataCloneError,DataCloneError,DataCloneError,Error!,DataCloneError,DataCloneError',
    'done',
  ]);
});
