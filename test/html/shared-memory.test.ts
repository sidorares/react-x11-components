// Shared memory that crosses realms and threads (`scripts/shared-memory.ts`),
// for a page its host's process may give the cross-origin isolated capability
// (`HtmlScripts.crossOriginIsolation`): what the page sees of it, who may not
// have it, and that no page reaches the host through it. What WPT's
// `html/infrastructure/safe-passing-of-structured-data/shared-array-buffers/`
// and `wasm/serialization/memory/` read.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type { HtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type {
  FetchRequest,
  FetchResponse,
} from '../../src/html/scripts/host.js';
import {
  SHARES_MEMORY,
  arrived,
  besideText,
  collect,
  leave,
  memoryWaiting,
} from '../../src/html/scripts/shared-memory.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED && SHARES_MEMORY ? nodeTest : nodeTest.skip;

const APP = 'https://app.test/';
const OTHER = 'https://other.test/';
const COEP: [string, string] = ['cross-origin-embedder-policy', 'require-corp'];
const ISOLATED: [string, string][] = [
  ['cross-origin-opener-policy', 'same-origin'],
  COEP,
];

type Served = { type?: string; body: string; headers?: [string, string][] };

async function page(
  script: string,
  served: Record<string, Served> = {},
  options: {
    grant?: boolean;
    headers?: [string, string][];
    body?: string;
  } = {},
): Promise<{ until(prefix: string): Promise<string>; logs: string[] }> {
  const logs: string[] = [];
  const fetch = async (request: FetchRequest): Promise<FetchResponse> => {
    const url = request.url.split('#')[0];
    const found = served[url];
    return {
      url,
      status: found ? 200 : 404,
      statusText: '',
      redirected: false,
      headers: [
        ['content-type', found?.type ?? 'text/javascript'],
        COEP,
        ['cross-origin-resource-policy', 'cross-origin'],
        ...(found?.headers ?? []),
      ],
      body: found?.body ?? 'missing',
    };
  };
  const scripts: HtmlScripts = {
    log: (level, text) => void logs.push(`${level}: ${text}`),
    fetch,
    ...(options.grant !== false && { crossOriginIsolation: 'concrete' }),
  };
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${options.body ?? ''}<script>${script}</script></body></html>`,
      partial: false,
      baseUrl: APP,
      headers: options.headers ?? ISOLATED,
      scripts,
      style: { flexGrow: 1 },
    }),
    FONTS
      ? { width: 320, height: 200, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  return {
    logs,
    async until(prefix) {
      const end = Date.now() + 20_000;
      for (;;) {
        const line = logs.find((l) => l.startsWith(`log: ${prefix}`));
        if (line) return line.slice(`log: ${prefix}`.length).trim();
        assert.ok(Date.now() < end, `no "${prefix}" in:\n${logs.join('\n')}`);
        await act(() => new Promise((r) => setTimeout(r, 10)));
      }
    },
  };
}

/** A worker that adds one to the memory it is posted, and posts it back. */
const ADDS = `onmessage = ({ data }) => {
  const view = new Uint8Array(data.memory ? data.memory.buffer : data.sab);
  view[0] += 1;
  if (data.grow) data.memory.grow(1);
  postMessage({ ...data, isolated: self.crossOriginIsolated, view });
};`;

test('memory a page shares with its worker is one memory, in both directions', async () => {
  const s = await page(
    `const sab = new SharedArrayBuffer(4);
     const view = new Uint8Array(sab);
     view[0] = 5;
     const worker = new Worker('adds.js');
     worker.onmessage = ({ data }) => {
       data.view[1] = 9;
       console.log('sab', crossOriginIsolated, data.isolated, view.join(),
         data.sab !== sab, data.sab === data.view.buffer,
         data.sab instanceof SharedArrayBuffer);
       const memory = new WebAssembly.Memory({ initial: 1, maximum: 3, shared: true });
       worker.onmessage = ({ data }) =>
         console.log('wasm', new Uint8Array(memory.buffer)[0],
           data.memory !== memory, data.memory instanceof WebAssembly.Memory);
       worker.postMessage({ memory });
     };
     worker.postMessage({ sab });`,
    { [`${APP}adds.js`]: { body: ADDS } },
  );
  assert.equal(await s.until('sab'), 'true true 6,9,0,0 true true true');
  assert.equal(await s.until('wasm'), '1 true true');
});

test('and with a frame, a worker of its worker, and what a port reaches', async () => {
  const s = await page(
    `const sab = new SharedArrayBuffer(4);
     const view = new Uint8Array(sab);
     const clone = structuredClone({ a: sab, b: sab });
     console.log('clone', clone.a === clone.b, clone.a !== sab,
       (new Uint8Array(clone.a)[3] = 7, view[3]));
     document.querySelector('iframe').onload = (e) => {
       onmessage = () => {
         const outer = new Worker('outer.js');
         const { port1, port2 } = new MessageChannel();
         port1.onmessage = () => console.log('nested', view.join());
         outer.postMessage(port2, [port2]);
         port1.postMessage(sab);
       };
       e.target.contentWindow.postMessage({ sab }, '*');
     };`,
    {
      [`${APP}frame.html`]: {
        type: 'text/html',
        body: `<!doctype html><script>
          onmessage = ({ data }) => {
            new Uint8Array(data.sab)[0] = 1;
            parent.postMessage('done', '*');
          };
        </script>`,
      },
      [`${APP}outer.js`]: {
        body: `onmessage = ({ data: port }) => {
          port.onmessage = ({ data: sab }) => {
            new Uint8Array(sab)[1] = 2;
            const inner = new Worker('inner.js');
            inner.onmessage = () => port.postMessage('done');
            inner.postMessage(sab);
          };
        };`,
      },
      [`${APP}inner.js`]: {
        body: `onmessage = ({ data }) => {
          new Uint8Array(data)[2] = 3;
          postMessage('done');
        };`,
      },
    },
    { body: '<iframe src="frame.html"></iframe>' },
  );
  assert.equal(await s.until('clone'), 'true true 7');
  assert.equal(await s.until('nested'), '1,2,3,7');
});

test('a frame of another origin is of another agent cluster, and has the capability only where its allow says so', async () => {
  const frame: Served = {
    type: 'text/html',
    body: `<!doctype html><script>
      onmessage = () => parent.postMessage('got', '*');
      onmessageerror = () => {
        let own = 'cloned';
        try { structuredClone(new SharedArrayBuffer(1)); } catch (e) { own = e.name; }
        parent.postMessage('messageerror ' + crossOriginIsolated + ' ' + own, '*');
      };
    </script>`,
  };
  const s = await page(
    `for (const f of document.querySelectorAll('iframe')) {
       f.onload = () => f.contentWindow.postMessage(new SharedArrayBuffer(1), '*');
     }
     onmessage = (e) => console.log(
       e.source === frames[0] ? 'plain' : 'allowed', e.data);`,
    { [`${OTHER}a`]: frame, [`${OTHER}b`]: frame },
    {
      body: `<iframe src="${OTHER}a"></iframe><iframe src="${OTHER}b" allow="cross-origin-isolated"></iframe>`,
    },
  );
  assert.equal(await s.until('plain'), 'messageerror false DataCloneError');
  assert.equal(await s.until('allowed'), 'messageerror true cloned');
});

const REFUSED = `const names = [];
  for (const go of [
    () => structuredClone(new SharedArrayBuffer(1)),
    () => postMessage(new SharedArrayBuffer(1), '*'),
    () => structuredClone(new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true })),
  ]) {
    try { go(); names.push('cloned'); } catch (e) { names.push(e.name); }
  }
  console.log('refused', crossOriginIsolated, names.join());`;

test('none of it without the host’s grant, nor without the page’s own headers', async () => {
  const ungranted = await page(REFUSED, {}, { grant: false });
  assert.equal(
    await ungranted.until('refused'),
    'false DataCloneError,DataCloneError,DataCloneError',
  );
  const unasked = await page(
    `console.log('unasked', crossOriginIsolated, typeof SharedArrayBuffer);`,
    {},
    { headers: [] },
  );
  assert.equal(await unasked.until('unasked'), 'false undefined');
});

test('no store keeps it, and a memory that is not shared is no clone', async () => {
  const s = await page(
    `const names = [];
     for (const go of [
       () => history.replaceState(new SharedArrayBuffer(1), ''),
       () => structuredClone(new WebAssembly.Memory({ initial: 1 })),
       () => structuredClone(new SharedArrayBuffer(1), { transfer: [new SharedArrayBuffer(1)] }),
     ]) {
       try { go(); names.push('cloned'); } catch (e) { names.push(e.name); }
     }
     console.log('kept', names.join());`,
  );
  assert.equal(
    await s.until('kept'),
    'DataCloneError,DataCloneError,DataCloneError',
  );
});

test('what a page is handed of it is its own realm’s, a memory another thread grew among them', async () => {
  // the runtime makes a grown memory's buffer in whichever realm is running
  // as it hears of the growth, which is the host's in a page that is waiting
  const s = await page(
    `const memory = new WebAssembly.Memory({ initial: 1, maximum: 3, shared: true });
     const first = memory.buffer;
     const mine = (o) => o.constructor.constructor === Function;
     const worker = new Worker('adds.js');
     worker.onmessage = ({ data }) => {
       const { buffer } = memory;
       console.log('grown', buffer.byteLength, buffer !== first,
         buffer === memory.buffer, Object.isFrozen(buffer), mine(buffer),
         mine(data.memory), mine(data.memory.buffer), mine(data.view),
         mine(structuredClone(new SharedArrayBuffer(1))));
     };
     worker.postMessage({ memory, grow: true });`,
    { [`${APP}adds.js`]: { body: ADDS } },
  );
  assert.equal(
    await s.until('grown'),
    '131072 true true true true true true true true',
  );
});

test('an object that says it is shared memory is none, and reaches nothing', async () => {
  const s = await page(
    `const names = [];
     class SAB { get [Symbol.toStringTag]() { return 'SharedArrayBuffer'; } }
     class Mem { get [Symbol.toStringTag]() { return 'WebAssembly.Memory'; } }
     for (const it of [
       new SAB(), new Mem(),
       new Proxy(new SharedArrayBuffer(1), {}),
     ]) {
       try { structuredClone(it); names.push('cloned'); } catch (e) {
         names.push(e.name + (e.constructor.constructor === Function));
       }
     }
     const get = Object.getOwnPropertyDescriptor(WebAssembly.Memory.prototype, 'buffer').get;
     for (const it of [{}, new Mem(), null]) {
       try { get.call(it); names.push('read'); } catch (e) {
         names.push(e.name + (e.constructor.constructor === Function));
       }
     }
     console.log('forged', names.join(' '));`,
  );
  assert.equal(
    await s.until('forged'),
    'DataCloneErrortrue DataCloneErrortrue DataCloneErrortrue TypeErrortrue TypeErrortrue TypeErrortrue',
  );
});

nodeTest(
  'only the agent cluster a value was left by collects it, once a message',
  () => {
    const start = memoryWaiting();
    const sab = new SharedArrayBuffer(1);
    const token = leave(sab, 'a', false);
    assert.equal(leave(sab, 'a', false), token, 'one value, one entry');
    assert.equal(collect(token, 'b'), null);
    assert.equal(collect(token, 'a'), sab);
    assert.equal(collect(token, 'a'), null, 'both messages were read');
    assert.equal(memoryWaiting(), start);
    // to another thread, beside the text that names it, and gone from this one
    const text = JSON.stringify({
      d: JSON.stringify({ h: leave(sab, 'a', false) }),
    });
    const beside = besideText(text)!;
    assert.deepEqual(
      beside.map(([, value, cluster]) => [value === sab, cluster]),
      [[true, 'a']],
    );
    assert.equal(memoryWaiting(), start);
    assert.equal(besideText(text), undefined);
    arrived(beside);
    assert.equal(collect(beside[0][0], null), null);
    assert.equal(memoryWaiting(), start);
    // a BroadcastChannel's is read by as many as hear it
    const all = leave(sab, 'a', true);
    assert.equal(collect(all, 'a'), sab);
    assert.equal(collect(all, 'a'), sab);
    // and what nobody ever reads is let go of in time
    for (let i = 0; i < 5000; i++) leave(new SharedArrayBuffer(1), 'a', false);
    assert.ok(memoryWaiting() <= 1024);
  },
);
