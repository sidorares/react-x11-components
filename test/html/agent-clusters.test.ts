// Agent clusters (HTML 7.1.2.2) as <Html scripts> keeps them: which documents
// of a group share one — by site, or by origin where a response's
// `Origin-Agent-Cluster: ?1` asked first — and what that decides: what
// `originAgentCluster` reads, whether `document.domain` relaxes anything, and
// whether a `WebAssembly.Module` posted between two windows arrives or is a
// `messageerror`. What WPT's `html/browsers/origin/origin-keyed-agent-clusters/`
// reads.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type { HtmlScripts } from '../../src/html/index.js';
import {
  agentClusterOf,
  registrableSite,
  requestsOriginKeying,
} from '../../src/html/scripts/agent-cluster.js';
import { itemIsTrue } from '../../src/html/scripts/coop.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type {
  FetchRequest,
  FetchResponse,
} from '../../src/html/scripts/host.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test('only the boolean true asks for an origin-keyed cluster, and only of a secure context', () => {
  const asks = (value: string, secure = true) =>
    requestsOriginKeying([['origin-agent-cluster', value]], secure);
  assert.deepEqual(
    [
      '?1',
      ' ?1 ',
      '?1;a;b=c',
      '',
      '?0',
      'true',
      '"?1"',
      '1',
      '?2',
      '(?1)',
      '?1, ?1',
    ].map((v) => asks(v)),
    [true, true, true, false, false, false, false, false, false, false, false],
  );
  assert.equal(asks('?1', false), false);
  assert.equal(requestsOriginKeying([], true), false);
  assert.equal(itemIsTrue('?12'), false);
});

test('a group places an origin once, by its origin or its site, whatever the next document of it asks', () => {
  const group = {};
  const parent = agentClusterOf(group, 'https://a.test', null, false);
  assert.equal(parent.originKeyed, false);
  // the same origin asking later is placed where the first of it was
  const again = agentClusterOf(group, 'https://a.test', null, true);
  assert.deepEqual(again, parent);
  // a subdomain is of the site's cluster, unless it is the first and asks
  const sub = agentClusterOf(group, 'https://www.a.test', null, false);
  assert.equal(sub.key, parent.key);
  const keyed = agentClusterOf(group, 'https://x.a.test', null, true);
  assert.equal(keyed.originKeyed, true);
  assert.notEqual(keyed.key, parent.key);
  assert.equal(
    agentClusterOf(group, 'https://x.a.test', null, false).key,
    keyed.key,
  );
  // another group's same site is another cluster
  assert.notEqual(
    agentClusterOf({}, 'https://a.test', null, false).key,
    parent.key,
  );
  // and an opaque origin is a cluster of its own, keyed by its origin
  const opaque = {};
  const one = agentClusterOf(group, 'null', opaque, false);
  assert.equal(one.originKeyed, true);
  assert.equal(agentClusterOf(group, 'null', opaque, false).key, one.key);
  assert.notEqual(agentClusterOf(group, 'null', {}, false).key, one.key);
  assert.equal(registrableSite('www.a.test'), 'a.test');
  assert.equal(registrableSite('127.0.0.1'), '127.0.0.1');
});

const APP = 'https://app.test/';
const SUB = 'https://www.app.test/';

/** A frame page that answers the parent's questions, as WPT's
 *  `send-oac-header.py` does. */
const FRAME = `<!doctype html><script>
  onmessage = (e) => {
    if (e.data instanceof WebAssembly.Module) {
      e.source.postMessage('module ' + (e.data.constructor === WebAssembly.Module), '*');
    } else if (e.data instanceof OffscreenCanvas) {
      const x = e.data.getContext('2d');
      x.fillStyle = '#00ff00';
      x.fillRect(0, 0, 4, 2);
      e.source.postMessage('canvas ' + e.data.width + 'x' + e.data.height, '*');
    } else if (e.data instanceof ImageBitmap) {
      e.source.postMessage('bitmap ' + e.data.width + 'x' + e.data.height, '*');
    } else if (e.data === 'cluster?') {
      e.source.postMessage('cluster ' + self.originAgentCluster, '*');
    } else if (e.data[0] === 'domain') {
      document.domain = e.data[1];
      e.source.postMessage('domain set', '*');
    }
  };
  onmessageerror = (e) => e.source.postMessage('messageerror', '*');
</script>`;

/** The bytes of the smallest module there is: its magic and its version. */
const WASM = '[0, 97, 115, 109, 1, 0, 0, 0]';

async function page(
  body: string,
  frames: Record<string, [string, string][]>,
  headers: [string, string][] = [],
  /** How long a line may take: a worker's first is its thread's too. */
  wait = 5000,
): Promise<{ until(prefix: string): Promise<string> }> {
  const logs: string[] = [];
  const fetch = async (request: FetchRequest): Promise<FetchResponse> => {
    const url = request.url.split('#')[0];
    const headers = frames[url];
    return {
      url,
      status: headers ? 200 : 404,
      statusText: '',
      redirected: false,
      headers: [['content-type', 'text/html'], ...(headers ?? [])],
      body: headers ? FRAME : 'missing',
    };
  };
  const scripts: HtmlScripts = {
    log: (level, text) => void logs.push(`${level}: ${text}`),
    fetch,
  };
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${body}</body></html>`,
      partial: false,
      baseUrl: APP,
      headers,
      scripts,
      style: { flexGrow: 1 },
    }),
    FONTS
      ? { width: 320, height: 200, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  return {
    async until(prefix) {
      const end = Date.now() + wait;
      for (;;) {
        const line = logs.find((l) => l.startsWith(`log: ${prefix}`));
        if (line) return line.slice(`log: ${prefix}`.length).trim();
        assert.ok(Date.now() < end, `no "${prefix}" in:\n${logs.join('\n')}`);
        await act(() => new Promise((r) => setTimeout(r, 10)));
      }
    },
  };
}

/** A page with a frame of `src` that asks it each question in turn, logging
 *  each answer under `name`. */
const ASK = (src: string) => `<iframe src="${src}"></iframe><script>
  const f = document.querySelector('iframe');
  const answer = () => new Promise((done) => {
    const heard = (e) => {
      if (e.source !== f.contentWindow) return;
      removeEventListener('message', heard);
      done(e.data);
    };
    addEventListener('message', heard);
  });
  f.onload = async () => {
    f.contentWindow.postMessage('cluster?', '*');
    console.log('frame ' + await answer());
    console.log('page cluster ' + self.originAgentCluster);
    document.domain = document.domain;
    f.contentWindow.postMessage(['domain', document.domain], '*');
    await answer();
    let reached = 'reached';
    try { f.contentWindow.document; } catch (e) { reached = e.name; }
    console.log('reach ' + reached);
    f.contentWindow.postMessage(await WebAssembly.compile(new Uint8Array(${WASM})), '*');
    console.log('sent ' + await answer());
  };
</script>`;

test("a subdomain of the page's site that asks for nothing shares its cluster: a module arrives, and document.domain relaxes", async () => {
  const s = await page(ASK(SUB), { [SUB]: [] });
  assert.equal(await s.until('frame'), 'cluster false');
  assert.equal(await s.until('page cluster'), 'false');
  assert.equal(await s.until('reach'), 'reached');
  assert.equal(await s.until('sent'), 'module true');
});

test('a subdomain that asks for its origin is a cluster of its own: a module is a messageerror, and document.domain does nothing', async () => {
  const s = await page(ASK(SUB), {
    [SUB]: [['origin-agent-cluster', '?1']],
  });
  assert.equal(await s.until('frame'), 'cluster true');
  assert.equal(await s.until('reach'), 'SecurityError');
  assert.equal(await s.until('sent'), 'messageerror');
});

test('a module crosses to a realm of its own origin as a module of that realm, the constructor’s as much as a compiled one', async () => {
  const s = await page(
    `<script>
      (async () => {
        const module = await WebAssembly.compile(new Uint8Array(${WASM}));
        const copy = structuredClone(module);
        console.log('copy ' + (copy instanceof WebAssembly.Module) + ' ' + (copy !== module));
        let made = 'cloned';
        try { structuredClone(new WebAssembly.Module(new Uint8Array(${WASM}))); } catch (e) { made = e.name; }
        console.log('constructed ' + made);
      })();
    </script>`,
    {},
  );
  assert.equal(await s.until('copy'), 'true true');
  // the constructor keeps what it was made of, as compile does
  assert.equal(await s.until('constructed'), 'cloned');
});

/** A page that transfers a canvas's control, and a bitmap, to a frame. */
const SEND = (
  src: string,
) => `<canvas width="4" height="2"></canvas><iframe src="${src}"></iframe><script>
  const f = document.querySelector('iframe'), shown = document.querySelector('canvas');
  const post = (value) => new Promise((done) => {
    addEventListener('message', (e) => done(e.data), { once: true });
    f.contentWindow.postMessage(value, '*', [value]);
  });
  f.onload = async () => {
    const oc = shown.transferControlToOffscreen();
    let thrown = 'posted';
    try { f.contentWindow.postMessage([oc, () => {}], '*', [oc]); } catch (e) { thrown = e.name; }
    console.log('thrown ' + thrown + ' ' + oc.width);
    console.log('canvas ' + await post(oc) + ' ' + oc.width);
    const bitmap = await createImageBitmap(new ImageData(3, 2));
    console.log('bitmap ' + await post(bitmap) + ' ' + bitmap.width);
    const c = document.createElement('canvas'), x = c.getContext('2d');
    for (let i = 0; i < 200; i++) {
      x.drawImage(shown, 0, 0);
      const d = Array.from(x.getImageData(1, 1, 1, 1).data).join();
      if (d !== '0,0,0,0') { console.log('shows ' + d); break; }
      await new Promise(requestAnimationFrame);
    }
  };
</script>`;

test('an OffscreenCanvas and a bitmap go to a frame of the page’s own cluster, and the canvas shows what the frame draws', async () => {
  // of its origin, whose realm is linked to this one, and of its site, which
  // is reached by a string: WPT's offscreencanvas.transferrable.agent-cluster
  for (const src of [`${APP}frame`, SUB]) {
    const s = await page(SEND(src), { [src]: [] });
    assert.equal(await s.until('thrown'), 'DataCloneError 4', src);
    assert.equal(await s.until('canvas'), 'canvas 4x2 0', src);
    assert.equal(await s.until('bitmap'), 'bitmap 3x2 0', src);
    assert.equal(await s.until('shows'), '0,255,0,255', src);
    await cleanup();
  }
});

test('a canvas that goes by a port through another agent cluster is a messageerror at the port it was sent to', async () => {
  // the shared worker between the two cannot make it, and told nobody
  const s = await page(
    `<script>
      const inner = 'onmessage = (e) => { const p = e.ports[0]; p.onmessage = () => p.postMessage("message"); p.onmessageerror = () => p.postMessage("messageerror"); p.postMessage("ready"); };';
      const shared = 'onconnect = (c) => { const p = c.ports[0]; p.onmessage = (e) => { const w = new Worker(URL.createObjectURL(new Blob([' + JSON.stringify(inner) + ']))); w.postMessage(null, [e.ports[0]]); }; };';
      const w = new SharedWorker(URL.createObjectURL(new Blob([shared])));
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = (e) => {
        if (e.data !== 'ready') { console.log('relayed ' + e.data); return; }
        const oc = new OffscreenCanvas(4, 2);
        port1.postMessage(oc, [oc]);
      };
      w.port.postMessage(null, [port2]);
    </script>`,
    {},
    [],
    20000,
  );
  assert.equal(await s.until('relayed'), 'messageerror');
});

test("an OffscreenCanvas sent to another cluster's frame is a messageerror there", async () => {
  const s = await page(SEND(SUB), { [SUB]: [['origin-agent-cluster', '?1']] });
  assert.equal(await s.until('canvas'), 'messageerror 0');
});

/** A page that logs whether it and its frame have the `SharedArrayBuffer`
 *  constructor, and whether either says it is cross-origin isolated. */
const SAB = `<iframe src="${APP}frame"></iframe><script>
  const has = (w) => typeof w.SharedArrayBuffer + ' ' + ('SharedArrayBuffer' in w) + ' ' + w.crossOriginIsolated;
  console.log('page ' + has(self));
  const f = document.querySelector('iframe');
  f.onload = () => console.log('frame ' + has(f.contentWindow));
</script>`;

test("a group no top-level document isolated has no SharedArrayBuffer constructor, in the page or its frames, and a shared memory's buffer is still no message's", async () => {
  const s = await page(
    SAB +
      `<script>
        const sab = new WebAssembly.Memory({ shared: true, initial: 1, maximum: 1 }).buffer;
        let sent = 'sent';
        try { postMessage(sab, '*'); } catch (e) { sent = e.name; }
        console.log('post ' + sent + ' ' + Object.prototype.toString.call(sab));
      </script>`,
    { [`${APP}frame`]: [] },
  );
  assert.equal(await s.until('page'), 'undefined false false');
  assert.equal(await s.until('frame'), 'undefined false false');
  assert.equal(
    await s.until('post'),
    'DataCloneError [object SharedArrayBuffer]',
  );
});

test('a top-level document with COOP and COEP keeps the constructor for its group, in the logical mode, where crossOriginIsolated is false', async () => {
  const s = await page(
    SAB,
    { [`${APP}frame`]: [['cross-origin-embedder-policy', 'require-corp']] },
    [
      ['cross-origin-opener-policy', 'same-origin'],
      ['cross-origin-embedder-policy', 'require-corp'],
    ],
  );
  assert.equal(await s.until('page'), 'function true false');
  assert.equal(await s.until('frame'), 'function true false');
});

test("a module the constructor made posts: another cluster's frame hears a messageerror, and the sender throws nothing", async () => {
  const s = await page(
    `<iframe src="${SUB}"></iframe><script>
      const f = document.querySelector('iframe');
      addEventListener('message', (e) => console.log('heard ' + e.data));
      f.onload = () => {
        let thrown = 'none';
        try {
          f.contentWindow.postMessage(new WebAssembly.Module(new Uint8Array(${WASM})), '*');
        } catch (e) { thrown = e.name; }
        console.log('thrown ' + thrown);
      };
    </script>`,
    { [SUB]: [['origin-agent-cluster', '?1']] },
  );
  assert.equal(await s.until('thrown'), 'none');
  assert.equal(await s.until('heard'), 'messageerror');
});

test('a listener that is postMessage bound posts as the window that added it, whichever window hears the event', async () => {
  // HTML's backup incumbent settings object (WPT's
  // EventListener-incumbent-global-1 and -2): with no script of its own in
  // the listener, the message was from the window whose event it heard
  const s = await page(
    `<iframe srcdoc="<!doctype html><body><script>
       function own() { return postMessage.bind(window, 'its own', '*', undefined); }
       onmessage = (e) => parent.console.log(e.data + ' ' + (e.source === parent ? 'page' : e.source === self ? 'frame' : 'other'));
     </script>"></iframe><script>
      const f = document.querySelector('iframe');
      f.onload = () => {
        const w = f.contentWindow;
        const click = (listener) => {
          w.document.body.addEventListener('click', listener, { once: true });
          w.eval('document.body.click()');
        };
        click(w.postMessage.bind(w, 'taken', '*', undefined));
        click(w.own());
        w.eval("document.body.addEventListener('click', own(), { once: true }); document.body.click(); setTimeout(() => { document.body.addEventListener('click', postMessage.bind(window, 'late', '*', undefined), { once: true }); document.body.click(); })");
        w.document.body.addEventListener('keyup', w.postMessage.bind(w, 'later', '*', undefined));
        w.eval("setTimeout(() => document.body.dispatchEvent(new Event('keyup')), 20)");
      };
    </script>`,
    {},
  );
  assert.equal(await s.until('taken'), 'page');
  assert.equal(await s.until('its own'), 'page');
  assert.equal(await s.until('late'), 'frame');
  assert.equal(await s.until('later'), 'page');
});
