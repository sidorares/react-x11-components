// Service workers, end to end: a real server on the loopback, which a page
// served from is a secure context of, an `HtmlNetwork` and an
// `HtmlServiceWorkers` as a browser's tab holds them, and each worker a real
// thread. A test takes the server away to see what a worker kept.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test as nodeTest } from 'node:test';

import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import {
  CookieJar,
  Html,
  HtmlNetwork,
  HtmlProfile,
  HtmlServiceWorkers,
  useHtmlHandle,
  useHtmlNetwork,
} from '../../src/html/index.js';
import type { HtmlHandle, HtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { MemoryIndexedDB } from '../../src/html/scripts/idb-memory.js';
import { defaultStorage } from '../../src/html/storage.js';
import { FONTS } from './harness.js';

const h = React.createElement;
const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

await preloadHtmlScripts();

afterEach(() => cleanup());

/** A site, as a test writes it: each path's type and body, or a function of
 *  the request for one that answers by what it was asked. */
type Page =
  | string
  | [type: string, body: string | Uint8Array]
  | [type: string, body: string | Uint8Array, headers: Record<string, string>];

interface Site {
  url(path: string): string;
  /** What was asked for, in order. */
  asked: string[];
  /** The headers each path was last asked for with. */
  headers: Map<string, IncomingMessage['headers']>;
  /** The headers each path was first asked for with. */
  first: Map<string, IncomingMessage['headers']>;
  pages: Map<string, Page>;
  /** The server gone, as a network that is off. */
  down(): Promise<void>;
}

const TYPES: Record<string, string> = {
  html: 'text/html',
  js: 'text/javascript',
  css: 'text/css',
};

async function serve(
  pages: Record<string, Page>,
  t: { after(fn: () => unknown): void },
): Promise<Site> {
  const site: Site = {
    url: (path) => `http://localhost:${port}${path}`,
    asked: [],
    headers: new Map(),
    first: new Map(),
    pages: new Map(Object.entries(pages)),
    down: () =>
      new Promise((done) => {
        if (!server.listening) {
          done();
          return;
        }
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
  const server: Server = createServer(
    (request: IncomingMessage, response: ServerResponse) => {
      const path = (request.url ?? '/').split('?')[0];
      site.asked.push(path);
      site.headers.set(path, request.headers);
      if (!site.first.has(path)) site.first.set(path, request.headers);
      const page = site.pages.get(path);
      if (page === undefined) {
        response.writeHead(404, { 'content-type': 'text/plain' });
        response.end('no such page');
        return;
      }
      const [type, body, more = {}] =
        typeof page === 'string'
          ? [TYPES[path.split('.').pop() ?? 'html'] ?? 'text/html', page]
          : page;
      // a redirect, to where its body says
      if (type === 'redirect') {
        response.writeHead(302, { location: String(body), ...more });
        response.end();
        return;
      }
      response.writeHead(200, { 'content-type': type, ...more });
      response.end(body);
    },
  );
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const port = (server.address() as AddressInfo).port;
  t.after(() => site.down());
  return site;
}

interface Shown {
  handle: HtmlHandle;
  logs: string[];
  /** The text of an element, once `ready` holds of it. */
  text(id: string, ready?: (text: string) => boolean): Promise<string>;
}

function textOf(node: unknown): string {
  const n = node as { type?: string; data?: string; children?: unknown[] };
  if (n.type === 'text') return n.data ?? '';
  return (n.children ?? []).map(textOf).join('');
}

function byId(node: unknown, id: string): unknown {
  const n = node as { attribs?: Record<string, string>; children?: unknown[] };
  if (n.attribs?.id === id) return n;
  for (const child of n.children ?? []) {
    const found = byId(child, id);
    if (found) return found;
  }
  return null;
}

/** A document, as a tab shows one: its network's answer, whoever gave it, in
 *  an `<Html>` with its worker's keeper. */
async function show(
  url: string,
  network: HtmlNetwork,
  keeper: HtmlServiceWorkers,
  extra: HtmlScripts = {},
  /** Whether more of it may come, so that its parse never ends. */
  partial = true,
  /** What it is rendered on: a mock, which registers no font. */
  on: Parameters<typeof renderX11>[1] = { backend: 'mock' },
): Promise<Shown> {
  const doc = await network.html(url);
  const logs: string[] = [];
  let shownHandle: HtmlHandle;
  function Page() {
    const handle = useHtmlHandle();
    shownHandle = handle;
    const net = useHtmlNetwork(doc.url, network);
    return h(Html, {
      source: doc.source,
      partial,
      baseUrl: doc.url,
      ref: handle.ref,
      onResource: net.onResource,
      scripts: {
        fetch: net.fetch,
        serviceWorkers: keeper,
        log: (level, text) => void logs.push(`${level}: ${text}`),
        ...extra,
      } as HtmlScripts,
    });
  }
  await renderX11(h(Page), { width: 400, height: 300, ...on });
  return {
    get handle() {
      return shownHandle;
    },
    logs,
    async text(id, ready = (text) => text !== '') {
      // from the last it was seen to change: a page that writes as it goes is
      // given up on once it stops
      let until = Date.now() + 15000;
      let last = '';
      for (;;) {
        await act(async () => {
          await new Promise((go) => setTimeout(go, 10));
        });
        const el = byId(shownHandle.document, id);
        const text = el ? textOf(el) : '';
        if (ready(text)) return text;
        if (text !== last) {
          last = text;
          until = Date.now() + 15000;
        }
        assert.ok(
          Date.now() < until,
          `#${id} read '${text}'\n${logs.join('\n')}`,
        );
      }
    },
  };
}

const SHELL = `<!doctype html>
<link rel="stylesheet" href="/style.css">
<p id="out"></p><p id="state"></p>
<script src="/app.js"></script>`;
/** The page's script: it says it ran, and registers. */
const APP = `
document.getElementById('out').textContent = 'app ' + (navigator.serviceWorker.controller ? 'controlled' : 'free');
navigator.serviceWorker.register('/sw.js').then(function (r) {
  return navigator.serviceWorker.ready;
}).then(function () {
  document.getElementById('state').textContent = 'ready';
});`;
/** Caches its shell as it installs, and answers from there. */
const OFFLINE_WORKER = `
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open('shell').then(function (c) {
    return c.addAll(['/', '/app.js', '/style.css']);
  }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(clients.claim());
});
self.addEventListener('fetch', function (e) {
  e.respondWith(caches.match(e.request).then(function (hit) {
    return hit || fetch(e.request);
  }));
});`;

test('a page that caches its shell as its worker installs loads it again with the network off', async (t) => {
  const site = await serve(
    {
      '/': SHELL,
      '/app.js': APP,
      '/style.css': 'p { color: red }',
      '/sw.js': OFFLINE_WORKER,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const first = await show(site.url('/'), network, keeper);
  assert.equal(await first.text('out'), 'app free');
  await first.text('state', (text) => text === 'ready');
  cleanup();
  await site.down();
  network.clear();
  const second = await show(site.url('/'), network, keeper);
  assert.equal(await second.text('out'), 'app controlled');
});

/** A page that says what its worker said back. */
const ANSWERED = `<!doctype html><p id="out"></p><script>
fetch('/made').then(function (r) { return r.text(); }).then(function (text) {
  document.getElementById('out').textContent = text;
});
</script>`;

/** Registers a worker, and has its scope ready for the page after it. */
async function installed(
  site: Site,
  keeper: HtmlServiceWorkers,
  network: HtmlNetwork,
): Promise<void> {
  const page = await show(site.url('/register'), network, keeper);
  await page.text('state', (text) => text === 'ready');
  cleanup();
}

/** Registers `/sw.js` and says `ready` once its worker is activated.
 *  `navigator.serviceWorker.ready` is the registration's active worker,
 *  which it has from the start of `activating`, before what the activate
 *  handler's `waitUntil` holds is done: a subscription, a cache it fills.
 *  Said at `ready`, a test went on before them, as often as not on a slow
 *  runner. */
const REGISTER = `<!doctype html><p id="state"></p><script>
navigator.serviceWorker.register('/sw.js').then(function () {
  return navigator.serviceWorker.ready;
}).then(function (registration) {
  var worker = registration.active;
  function done() {
    if (worker.state === 'activated') {
      document.getElementById('state').textContent = 'ready';
    }
  }
  worker.addEventListener('statechange', done);
  done();
});
</script>`;

test("a worker's answer takes the network's place, and one it leaves alone goes to the network", async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': ANSWERED,
      '/made': ['text/plain', 'the network'],
      '/sw.js': `self.addEventListener('fetch', function (e) {
        if (new URL(e.request.url).search === '?left') return;
        if (new URL(e.request.url).pathname === '/made') {
          e.respondWith(new Response('the worker: ' + e.request.mode + ' ' + e.request.destination + ' ' + (e.clientId ? 'a client' : 'none')));
        }
      });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), 'the worker: cors  a client');
  assert.ok(!site.asked.includes('/made'), 'the network never heard');
});

(FONTS ? test : nodeTest.skip)(
  "another origin's font and module script a worker answers with are the page's, though their headers no longer say so",
  async (t) => {
    // a worker's answer carries the headers a page may read, and
    // `Access-Control-Allow-Origin` is none of them: the CORS check was the
    // worker's fetch's, and made again here it refused every such font
    const allow = { 'access-control-allow-origin': '*' };
    const face = readFileSync(
      new URL(
        '../../node_modules/katex/dist/fonts/KaTeX_Main-Regular.ttf',
        import.meta.url,
      ),
    );
    const other = await serve(
      {
        '/f.ttf': ['font/ttf', face, allow],
        '/m.js': [
          'text/javascript',
          "document.getElementById('out').textContent = 'module ran';",
          allow,
        ],
        '/c.js': [
          'text/javascript',
          "document.getElementById('classic').textContent = 'classic ran';",
          allow,
        ],
      },
      t,
    );
    const site = await serve(
      {
        '/register': REGISTER,
        '/page':
          '<!doctype html><p id="out"></p><p id="classic"></p><p id="face"></p>' +
          `<style>@font-face { font-family: F; src: url(${other.url('/f.ttf')}) }</style>` +
          `<script>document.fonts.load('16px F').then(function (faces) {
           document.getElementById('face').textContent = 'face ' + faces.map(function (f) { return f.status; });
         }, function (e) { document.getElementById('face').textContent = 'face ' + e.name; });</script>` +
          `<script crossorigin src="${other.url('/c.js')}"></script>` +
          `<script type="module" src="${other.url('/m.js')}"></script>`,
        '/sw.js': `self.addEventListener('fetch', function (e) {
        if (new URL(e.request.url).origin !== self.location.origin) {
          e.respondWith(fetch(e.request));
        }
      });`,
      },
      t,
    );
    const keeper = new HtmlServiceWorkers();
    const network = new HtmlNetwork({ serviceWorkers: keeper });
    await installed(site, keeper, network);
    // parsed to its end, which a module waits for, and on a display that
    // registers fonts
    const page = await show(site.url('/page'), network, keeper, {}, false, {
      fonts: FONTS!,
    });
    assert.equal(await page.text('classic'), 'classic ran');
    assert.equal(await page.text('out'), 'module ran');
    assert.equal(await page.text('face'), 'face loaded');
  },
);

test("a navigation preload is the worker's at its head, its redirect opaque and followed by the navigation, and its fetch an entry of the worker's", async (t) => {
  // WPT's navigation-preload: a redirect was followed out of the worker's
  // sight, a body that broke off was no response at all, the request did not
  // say Upgrade-Insecure-Requests, and nothing timed it
  const site = await serve(
    {
      '/register': REGISTER,
      '/plain': ['text/plain', 'the network'],
      '/moved': ['redirect', '/there'],
      '/there': '<!doctype html><p id="out">there</p>',
      // cut short of the length it says, and its connection closed
      '/broken': [
        'text/plain',
        'some',
        { 'content-length': '100', connection: 'close' },
      ],
      '/sw.js': `
        self.addEventListener('activate', function (e) {
          e.waitUntil(self.registration.navigationPreload.enable());
        });
        var seen = '';
        function shown(text) {
          return new Response('<!doctype html><p id="out">' + text + '</p>',
            { headers: { 'content-type': 'text/html' } });
        }
        self.onfetch = function (e) {
          var path = new URL(e.request.url).pathname;
          if (path === '/plain') {
            e.respondWith(e.preloadResponse.then(function (r) {
              return r.text().then(function (text) {
                var made = performance.getEntriesByName(e.request.url);
                var one = made[0];
                return shown([r.type, r.status, text, made.length,
                  one && one.initiatorType, one && one.decodedBodySize,
                  one && one.startTime > 0 &&
                    one.responseStart >= one.requestStart &&
                    one.responseEnd >= one.responseStart &&
                    one.responseEnd <= performance.now()].join(', '));
              });
            }));
          } else if (path === '/moved') {
            e.respondWith(e.preloadResponse.then(function (r) {
              seen = [r.type, r.status, r.url === e.request.url,
                Array.from(r.headers).length].join(', ');
              return r;
            }));
          } else if (path === '/seen') e.respondWith(shown(seen));
          else if (path === '/broken') {
            e.respondWith(e.preloadResponse.then(function (r) {
              return r.text().then(
                function () { return shown('whole'); },
                function () { return shown(r.status + ', broken off'); });
            }, function () { return shown('no response'); }));
          }
        };`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const reads = async (path: string): Promise<string> => {
    const page = await show(site.url(path), network, keeper);
    const text = await page.text('out');
    cleanup();
    return text;
  };
  assert.equal(
    await reads('/plain'),
    'basic, 200, the network, 1, navigation, 11, true',
  );
  const said = site.headers.get('/plain')!;
  assert.equal(said['upgrade-insecure-requests'], '1');
  assert.equal(said['service-worker-navigation-preload'], 'true');
  assert.equal(await reads('/moved'), 'there');
  assert.equal(await reads('/seen'), 'opaqueredirect, 0, true, 0');
  assert.equal(await reads('/broken'), '200, broken off');
});

test("a prefetch of a page the worker controls is a fetch event that says Sec-Purpose and makes no client, and its answer is the navigation's", async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/sw.js': `self.addEventListener('fetch', function (e) {
        if (new URL(e.request.url).pathname !== '/next') return;
        e.respondWith(new Response(
          'purpose=' + e.request.headers.get('sec-purpose') +
            ' resulting=' + JSON.stringify(e.resultingClientId),
          { headers: { 'content-type': 'text/plain' } }));
      });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const key = network.prefetch({
    url: site.url('/next'),
    referrer: site.url('/register'),
    initiator: site.url('/register'),
  });
  assert.equal(await network.prefetchStatus(key), 'ready');
  const page = await network.html(site.url('/next'), {
    source: {
      origin: new URL(site.url('/')).origin,
      user: false,
      prefetched: [key],
    },
  });
  assert.equal(page.source, 'purpose=prefetch resulting=""');
  assert.equal(page.prefetched, true);
  assert.ok(!site.asked.includes('/next'), 'the network never heard');
});

test("a service worker's global is its own interface's, with no XMLHttpRequest or blob URL, and its serviceWorker and registration are only read", async (t) => {
  // WPT's interface-requirements-sw, global-serviceworker and
  // immutable-prototype-serviceworker
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': ANSWERED,
      '/sw.js': `
        var chain = [];
        for (var o = Object.getPrototypeOf(self); o; o = Object.getPrototypeOf(o)) {
          chain.push(o.constructor.name);
        }
        var before = self.serviceWorker;
        self.serviceWorker = null;
        self.registration = null;
        var report = [
          chain.join('>'),
          'XMLHttpRequest' in self,
          'createObjectURL' in URL,
          'onclick' in self,
          'onmessage' in self,
          self.serviceWorker === before && before instanceof ServiceWorker,
          self.registration instanceof ServiceWorkerRegistration,
        ].join('|');
        self.addEventListener('fetch', function (e) {
          if (new URL(e.request.url).pathname === '/made') {
            e.respondWith(new Response(report));
          }
        });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    'ServiceWorkerGlobalScope>WorkerGlobalScope>EventTarget>Object|false|false|false|true|true|true',
    page.logs.join('\n'),
  );
});

test("a worker's global inherits WorkerGlobalScope's members, and what returns a promise rejects where it would throw", async (t) => {
  // WPT's fetch-on-the-right-interface and service-workers/idlharness
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': ANSWERED,
      '/sw.js': `
        var scope = Object.getPrototypeOf(Object.getPrototypeOf(self));
        function place(name) {
          return name + ' ' + (self.hasOwnProperty(name) ? 'own' : scope.hasOwnProperty(name) ? 'inherited' : 'none');
        }
        function refusal(made) {
          return made.then(function () { return 'kept'; }, function (err) { return err.name; });
        }
        var places = ['fetch', 'setTimeout', 'caches', 'performance', 'self', 'importScripts',
          'clients', 'skipWaiting', 'registration', 'onfetch'].map(place);
        var clientsGetter = typeof Object.getOwnPropertyDescriptor(self, 'clients').get;
        self.origin = 'replaced';
        self.onfetch = function (e) {
          if (new URL(e.request.url).pathname !== '/made') return;
          e.respondWith(caches.open('one').then(function (cache) {
            return Promise.all([
              refusal(fetch.call({}, '/')),
              refusal(skipWaiting.call({})),
              refusal(Clients.prototype.matchAll.call(null)),
              refusal(cache.match()),
              refusal(ServiceWorkerRegistration.prototype.update.call({})),
              String(cache),
              [Cache, CacheStorage, ServiceWorker, Clients, cache.keys, cache.match, serviceWorker.postMessage]
                .map(function (f) { return f.length; }).join(''),
              self.origin,
            ]);
          }).then(function (said) {
            return new Response(places.concat(clientsGetter, said).join(', '));
          }));
        };`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    'fetch inherited, setTimeout inherited, caches inherited, performance inherited, ' +
      'self inherited, importScripts inherited, clients own, skipWaiting own, ' +
      'registration own, onfetch own, function, TypeError, TypeError, TypeError, ' +
      'TypeError, TypeError, [object Cache], 0000011, replaced',
    page.logs.join('\n'),
  );
});

test('an undefined posted either way between a page and its worker is undefined heard, a post to a redundant worker is dropped, and setHeaderValue needs its argument', async (t) => {
  // WPT's navigation-preload/get-state and postmessage: an undefined was
  // null by the time it was heard, and a redundant worker's postMessage threw
  const site = await serve(
    {
      '/page': `<!doctype html><p id="out"></p><script>
        var r = [];
        navigator.serviceWorker.onmessage = function (e) {
          r.push('page heard ' + typeof e.data);
          navigator.serviceWorker.getRegistration().then(function (reg) {
            return reg.navigationPreload.setHeaderValue().then(
              function () { r.push('set'); },
              function (err) { r.push(err.name); });
          }).then(function () {
            return navigator.serviceWorker.register('/two.js');
          }).then(function (reg) {
            var next = reg.installing;
            return new Promise(function (go) {
              next.onstatechange = function () { if (next.state === 'activated') go(); };
            });
          }).then(function () {
            try { first.postMessage('late'); r.push(first.state + ' dropped'); }
            catch (err) { r.push(err.name); }
            document.getElementById('out').textContent = r.join(', ');
          });
        };
        var first;
        navigator.serviceWorker.register('/one.js').then(function (reg) {
          first = reg.installing;
          return new Promise(function (go) {
            first.onstatechange = function () { if (first.state === 'activated') go(); };
          });
        }).then(function () { first.postMessage(undefined); });
        </script>`,
      '/one.js': `self.onmessage = function (e) {
        e.source.postMessage(e.data === undefined ? undefined : 'not undefined: ' + e.data);
      };`,
      '/two.js': `self.oninstall = function () { self.skipWaiting(); };`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    'page heard undefined, TypeError, redundant dropped',
    page.logs.join('\n'),
  );
});

test('a service worker told of a message it cannot read hears whose it was', async (t) => {
  // a module is its agent cluster's, which no service worker is in
  const site = await serve(
    {
      '/page': `<!doctype html><p id="out"></p><script>
        navigator.serviceWorker.onmessage = function (e) {
          document.getElementById('out').textContent = e.data;
        };
        navigator.serviceWorker.register('/sw.js').then(function (reg) {
          reg.installing.postMessage(
            new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])));
        });
        </script>`,
      '/sw.js': `self.onmessageerror = function (e) {
        e.source.postMessage([e.data, e.origin === self.origin, e.ports.length].join());
      };`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), ',true,0', page.logs.join('\n'));
});

test("a page hears its service worker's messages from after its DOMContentLoaded, or in tasks after it asks for them", async (t) => {
  // WPT's postmessage-to-client-message-queue: a message that came while the
  // parse waited at a script was heard before the window's DOMContentLoaded
  // listener, and one asked for inside the script that asked
  const site = await serve(
    {
      '/register': REGISTER,
      '/sw.js': `onmessage = function (e) { e.source.postMessage(e.data); };
        onfetch = function (e) {
          if (e.request.url.indexOf('slow.js') < 0) return;
          e.respondWith(clients.get(e.clientId).then(function (c) {
            c.postMessage('early');
            c.postMessage('second');
            return new Promise(function (go) { setTimeout(go, 50); });
          }).then(function () {
            return new Response('order.push(state); state = "parsed";',
              { headers: { 'content-type': 'text/javascript' } });
          }));
        };`,
      '/waits': `<!doctype html><p id="out"></p><script>
        var state = 'init', order = [];
        addEventListener('DOMContentLoaded', function () { state = 'loaded'; });
        navigator.serviceWorker.addEventListener('message', function (e) {
          order.push(e.data + ':' + state);
          if (e.data === 'second') {
            document.getElementById('out').textContent = order.join(' ');
          }
        });
        </script><script src="/slow.js"></script>`,
      '/asks': `<!doctype html><p id="out"></p><script>
        var state = 'init', order = [];
        navigator.serviceWorker.addEventListener('message', function (e) {
          order.push(e.data + ':' + state);
          Promise.resolve().then(function () { order.push('after ' + e.data); });
          if (e.data === 'second') {
            Promise.resolve().then(function () {
              document.getElementById('out').textContent = order.join(' '); });
          }
        });
        </script><script src="/slow.js"></script><script>
        navigator.serviceWorker.startMessages();
        state = 'asked';
        Promise.resolve().then(function () { order.push('microtask'); });
        </script>`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  t.after(() => keeper.dispose());
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const waits = await show(site.url('/waits'), network, keeper, {}, false);
  assert.equal(
    await waits.text('out'),
    'init early:loaded second:loaded',
    waits.logs.join('\n'),
  );
  const asks = await show(site.url('/asks'), network, keeper, {}, false);
  assert.equal(
    await asks.text('out'),
    'init microtask early:asked after early second:asked after second',
    asks.logs.join('\n'),
  );
});

test('a port a worker posts to itself is heard at both its ends, and one sent along it too', async (t) => {
  // WPT's ServiceWorkerGlobalScope/postmessage: both ends of the wire were
  // kept in the worker's realm under one name, so neither heard the other.
  // And the page hears its own port while its document is still loading,
  // which this one is throughout, as no message to the client waits before
  // it. The worker posts to itself as it starts as well, whose view of it, of
  // before its install began, is no state of its by then
  // (global-serviceworker)
  const site = await serve(
    {
      '/page': `<!doctype html><p id="out"></p><script>
        var heard = [];
        navigator.serviceWorker.register('/sw.js').then(function () {
          return navigator.serviceWorker.ready;
        }).then(function (reg) {
          var channel = new MessageChannel();
          channel.port1.onmessage = function (e) {
            heard.push(e.data);
            if (heard.length === 3) {
              document.getElementById('out').textContent = heard.join(', ');
            }
          };
          reg.active.postMessage({ port: channel.port2 }, [channel.port2]);
        });
        </script>`,
      '/sw.js': `
        var installing;
        serviceWorker.postMessage({});
        self.oninstall = function () { installing = serviceWorker.state; };
        self.onmessage = function (e) {
          if (e.data.port) {
            var page = e.data.port;
            var channel = new MessageChannel();
            channel.port1.onmessage = function (e) {
              page.postMessage(e.data.said);
              if (e.data.inner) {
                e.data.inner.onmessage = function (e) { page.postMessage(e.data + ' ' + installing); };
                e.data.inner.postMessage('there');
              }
            };
            self.registration.active.postMessage({ ping: channel.port2 }, [channel.port2]);
            channel.port1.postMessage('near');
            return;
          }
          var far = e.data.ping;
          if (!far) return;
          far.onmessage = function (e) {
            var inner = new MessageChannel();
            inner.port1.onmessage = function (e) { inner.port1.postMessage('back from ' + e.data); };
            far.postMessage({ said: 'far heard ' + e.data });
            far.postMessage({ said: 'a port', inner: inner.port2 }, [inner.port2]);
          };
        };`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    'far heard near, a port, back from there installing',
    page.logs.join('\n'),
  );
});

test('a service worker reads a blob URL a client of its origin made, and none that was revoked', async (t) => {
  // WPT's postmessage-blob-url: a worker has no page of its own, and the
  // blob URL store is the agent's
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p><script>
        var made = URL.createObjectURL(new Blob(['from the client']));
        var gone = URL.createObjectURL(new Blob(['gone']));
        URL.revokeObjectURL(gone);
        navigator.serviceWorker.onmessage = function (e) {
          document.getElementById('out').textContent = e.data;
        };
        navigator.serviceWorker.ready.then(function (r) {
          r.active.postMessage([made, gone]);
        });
        </script>`,
      '/sw.js': `self.onmessage = function (e) {
        var read = function (url) {
          return fetch(url).then(function (r) { return r.text(); }, function (err) { return err.name; });
        };
        Promise.all(e.data.map(read)).then(function (texts) {
          e.source.postMessage(texts.join('|'));
        });
      };`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    'from the client|TypeError',
    page.logs.join('\n'),
  );
});

test("a dedicated worker's script reaches the controller as a worker's, same-origin", async (t) => {
  // WPT's fetch/api/request/destination/fetch-destination-worker: every
  // request a worker made went to the controller as a fetch()'s, cors and
  // with no destination
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p><script>
new Worker('/w.js').onmessage = function (e) {
  document.getElementById('out').textContent = e.data;
};
</script>`,
      '/sw.js': `self.addEventListener('fetch', function (e) {
        if (new URL(e.request.url).pathname !== '/w.js') return;
        e.respondWith(new Response(
          'postMessage(' + JSON.stringify(e.request.mode + ' ' + e.request.destination) + ')',
          { headers: { 'content-type': 'text/javascript' } }));
      });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), 'same-origin worker');
  assert.ok(!site.asked.includes('/w.js'), 'the network never heard');
});

test("a worker's own script is its page's request and the worker's to be, runs from no other origin's answer, and a claim reaches a worker made of a blob", async (t) => {
  // WPT's worker-interception and claim-worker-fetch: the request was the
  // new worker's own, a script fetched by CORS from another origin ran, and
  // a blob URL is under no scope, so no claim reached such a worker
  const other = await serve(
    {
      '/far.js': [
        'text/javascript',
        "self.onconnect = function (e) { e.ports[0].postMessage('ran'); }; if (self.postMessage) postMessage('ran');",
        { 'access-control-allow-origin': '*' },
      ],
    },
    t,
  );
  const site = await serve(
    {
      '/sw.js': `var ids = [];
        onmessage = function (e) {
          if (e.data === 'who') e.source.postMessage({ you: e.source.id, ids: ids });
          else e.waitUntil(clients.claim().then(function () { e.source.postMessage({ claimed: true }); }));
        };
        onfetch = function (e) {
          var path = new URL(e.request.url).pathname;
          if (path === '/in/w.js') {
            ids.push(e.clientId, e.resultingClientId.length > 0 && e.resultingClientId !== e.clientId);
            e.respondWith(new Response("postMessage('made')",
              { headers: { 'content-type': 'text/javascript' } }));
          }
          if (path === '/in/cors.js') e.respondWith(fetch('${other.url('/far.js')}'));
          if (path === '/in/opaque.js') {
            e.respondWith(fetch('${other.url('/far.js')}', { mode: 'no-cors' }));
          }
          if (path === '/in/said') e.respondWith(new Response('intercepted'));
        };`,
      '/in/said': ['text/plain', 'network'],
      '/in/page': `<!doctype html><p id="out"></p><script>
        var sw = navigator.serviceWorker;
        // written as it goes, so the test's wait is for the next worker and
        // not for all six, each a thread to start on a busy machine
        var told = { said: [], push: function () {
          this.said.push.apply(this.said, arguments);
          document.getElementById('out').textContent = this.said.join(' ');
        } };
        var heard = function (post) {
          return new Promise(function (go) {
            sw.addEventListener('message', function (e) { go(e.data); }, { once: true });
            post();
          });
        };
        var first = function (w) {
          return new Promise(function (go) {
            (w.port || w).onmessage = function (e) { go(e.data); };
            w.onerror = function () { go('error'); };
          });
        };
        var blob = new Worker(URL.createObjectURL(new Blob([
          'onmessage = function (e) { fetch(e.data).then(function (r) { return r.text(); }).then(postMessage); };',
        ])));
        var ask = function () {
          var answer = first(blob);
          blob.postMessage(location.origin + '/in/said');
          return answer;
        };
        var active;
        ask().then(function (said) {
          told.push(said);
          return sw.register('/sw.js', { scope: '/in/' });
        }).then(function (r) {
          var w = active = r.installing;
          return new Promise(function (go) {
            w.onstatechange = function () { if (w.state === 'activated') go(); };
          });
        }).then(function () {
          sw.startMessages();
          return heard(function () { active.postMessage('claim'); });
        }).then(ask).then(function (said) {
          told.push(said);
          return first(new Worker('/in/w.js'));
        }).then(function (said) {
          told.push(said);
          return heard(function () { active.postMessage('who'); });
        }).then(function (m) {
          told.push(m.ids[0] === m.you, m.ids[1]);
          return first(new Worker('/in/cors.js'));
        }).then(function (said) {
          told.push(said);
          return first(new SharedWorker('/in/cors.js?shared'));
        }).then(function (said) {
          told.push(said);
          return first(new Worker('/in/opaque.js'));
        }).then(function (said) {
          told.push(said, 'done');
        });
      </script>`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  t.after(() => keeper.dispose());
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/in/page'), network, keeper);
  assert.equal(
    await page.text('out', (text) => text.endsWith('done')),
    'network intercepted made true true error error error done',
    page.logs.join('\n'),
  );
});

test("a page's JSON, CSS and text modules reach its worker as their types' destinations, and a script's as a script's", async (t) => {
  // WPT's fetch/api/request/destination/fetch-destination: every module
  // went to the controller as a script, so a worker that answers by
  // destination refused the JSON, the CSS and the text one
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p><script>
Promise.all([['/m?j', 'json'], ['/m?c', 'css'], ['/m?x', 'text'], ['/s.js']].map(
  function (a) {
    return import(a[0], a[1] ? { with: { type: a[1] } } : undefined).then(
      function (m) { return a[1] === 'css' ? m.default.cssRules[0].cssText : m.default; },
      function (e) { return 'failed'; });
  })).then(function (all) {
  document.getElementById('out').textContent = all.join(' | ');
});
</script>`,
      '/sw.js': `self.addEventListener('fetch', function (e) {
        var u = new URL(e.request.url);
        var d = e.request.destination;
        if (u.pathname === '/m') {
          var body = d === 'json' ? JSON.stringify(d)
            : d === 'style' ? 'p { color: red }'
            : d;
          var type = d === 'json' ? 'application/json'
            : d === 'style' ? 'text/css' : 'text/plain';
          e.respondWith(new Response(body, { headers: { 'content-type': type } }));
        } else if (u.pathname === '/s.js') {
          e.respondWith(new Response('export default ' + JSON.stringify(d),
            { headers: { 'content-type': 'text/javascript' } }));
        }
      });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    'json | p { color: red; } | text | script',
  );
});

test("a fetch event's request says its Accept, its element's integrity, and the stylesheet that named it as its referrer", async (t) => {
  // WPT's fetch-event, fetch-request-xhr, fetch-request-resources and
  // fetch-request-css-base-url: a worker read no Accept, no integrity, and
  // the document as what referred every image
  const sheet = 'i { background: url(pic.png) }';
  // the sheet's own, or it would style nothing and name no image
  const held = `sha384-${createHash('sha384').update(sheet).digest('base64')}`;
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html>
        <link rel="stylesheet" href="/css/s.css" integrity=" ${held} ">
        <p id="out"></p><i></i>
        <script>
          var s = document.createElement('script');
          s.src = '/a.js';
          s.integrity = 'sha256-foo sha256-abc';
          document.head.appendChild(s);
          fetch('/mine', { headers: { Accept: 'text/mine' } });
          var left = setInterval(function () {
            fetch('/made').then(function (r) { return r.text(); }).then(function (text) {
              if (text.split('; ').length < 5) return;
              clearInterval(left);
              document.getElementById('out').textContent = text;
            });
          }, 50);
        </script>`,
      '/sw.js': `
        var said = {};
        self.onfetch = function (e) {
          var url = new URL(e.request.url);
          if (url.pathname === '/page') return;
          said[url.pathname] = [
            url.pathname,
            (e.request.headers.get('accept') || 'none').split(',')[0],
            '[' + e.request.integrity + ']',
            new URL(e.request.referrer).pathname,
          ].join(' ');
          if (url.pathname === '/made') {
            e.respondWith(new Response(Object.keys(said).sort().map(function (k) { return said[k]; }).join('; ')));
          } else if (url.pathname === '/css/s.css') {
            e.respondWith(new Response('${sheet}', { headers: { 'content-type': 'text/css' } }));
          } else e.respondWith(new Response(''));
        };`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    '/a.js */* [sha256-foo sha256-abc] /page; ' +
      '/css/pic.png image/webp [] /css/s.css; ' +
      `/css/s.css text/css [ ${held} ] /page; ` +
      '/made */* [] /page; /mine text/mine [] /page',
    page.logs.join('\n'),
  );
});

test("a navigation's fetch event names no client, a reload's says so and asks the server again, and a fetch's keepalive and only-if-cached reach the worker", async (t) => {
  // WPT's fetch-event: a frame's navigation named the page around it as its
  // client and said no Accept, a reload read as any navigation, keepalive was
  // always false, and an `only-if-cached` request was never answered
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p>
        <script>
          var frame = document.createElement('iframe');
          var said = [];
          function read() {
            return frame.contentDocument.body.textContent;
          }
          frame.onload = function () {
            said.push(read());
            if (said.length === 1) return frame.contentWindow.location.reload();
            fetch('/made', {
              cache: 'only-if-cached',
              mode: 'same-origin',
              keepalive: true,
            }).then(function (r) { return r.text(); }).then(function (text) {
              said.push(text);
              document.getElementById('out').textContent = said.join('; ');
            });
          };
          frame.src = '/inner';
          document.body.appendChild(frame);
        </script>`,
      '/sw.js': `
        self.onfetch = function (e) {
          var path = new URL(e.request.url).pathname;
          if (path !== '/inner' && path !== '/made') return;
          e.respondWith(new Response([
            path,
            (e.request.headers.get('accept') || 'none').split(',')[0],
            e.clientId ? 'a client' : 'no client',
            e.request.cache,
            'reload ' + e.request.isReloadNavigation,
            'keepalive ' + e.request.keepalive,
            // a navigation's alone, which a worker tells one by
            'upgrade ' + e.request.headers.get('upgrade-insecure-requests'),
          ].join(' '), { headers: { 'content-type': 'text/html' } }));
        };`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    '/inner text/html no client default reload false keepalive false upgrade 1; ' +
      '/inner text/html no client no-cache reload true keepalive false upgrade 1; ' +
      '/made */* a client only-if-cached reload false keepalive true upgrade null',
    page.logs.join('\n'),
  );
});

test("a worker reads the credentials of a request's URL, caches by them, and fetches it as the page would have", async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p><script>
          function ask(user, password) {
            return new Promise(function (done) {
              var xhr = new XMLHttpRequest();
              xhr.open('GET', '/made', true, user, password);
              xhr.onloadend = function () { done(xhr.responseText); };
              xhr.send();
            });
          }
          ask('a', 'b').then(function (first) {
            return ask().then(function (second) {
              document.getElementById('out').textContent = first + ', ' + second;
            });
          });
        </script>`,
      '/made': ['text/plain', 'made'],
      '/sw.js': `self.onfetch = function (e) {
        if (!/made$/.test(e.request.url)) return;
        e.respondWith((async function () {
          var cache = await caches.open('x');
          await cache.put(e.request, await fetch(e.request));
          var hit = await cache.match(e.request);
          var urls = (await cache.keys()).map(function (r) { return r.url.split('//')[1].split('localhost')[0]; });
          return new Response(await hit.text() + ' ' + JSON.stringify(urls));
        })());
      };`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), 'made ["a:b@"], made ["a:b@",""]');
});

test("what a worker answers with is timed as its own, and an object's document goes past it", async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p><script>
          fetch('https://b.example/made', { mode: 'no-cors' }).then(function (r) {
            return r.arrayBuffer();
          }).then(function () {
            return new Promise(function (loaded) {
              if (document.readyState === 'complete') loaded();
              else onload = loaded;
            });
          }).then(function () {
            setTimeout(function () {
              var e = performance.getEntriesByName('https://b.example/made')[0];
              var held = document.querySelector('object').contentDocument;
              document.getElementById('out').textContent =
                [e.decodedBodySize, e.encodedBodySize, '[' + e.nextHopProtocol + ']', held.body.textContent].join(' ');
            }, 0);
          });
        </script><object data="/held" type="text/html"></object>`,
      '/held': '<!doctype html><body>network',
      '/sw.js': `self.onfetch = function (e) {
        if (/made$/.test(e.request.url)) {
          e.respondWith(new Response('abc'));
        } else if (/held$/.test(e.request.url)) {
          e.respondWith(new Response('<!doctype html><body>worker', { headers: { 'content-type': 'text/html' } }));
        }
      };`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper, {}, false);
  assert.equal(await page.text('out'), '3 3 [] network');
});

test('a navigation a worker passes on, or preloads, is asked for as whoever made it', async (t) => {
  const pages: Record<string, Page> = {
    '/register': REGISTER,
    '/pass': `<!doctype html><script>parent.postMessage('', '*')</script>`,
    '/pre': `<!doctype html><script>parent.postMessage('', '*')</script>`,
    '/sw.js': `
      self.onactivate = function (e) { e.waitUntil(registration.navigationPreload.enable()); };
      self.onfetch = function (e) {
        var path = new URL(e.request.url).pathname;
        if (path === '/pass') e.respondWith(fetch(e.request));
        if (path === '/pre') e.respondWith(e.preloadResponse);
      };`,
  };
  const site = await serve(pages, t);
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  // the same server by another name, which is another site's, whose frames
  // send themselves here
  const other = site.url('/sends').replace('localhost', '127.0.0.1');
  site.pages.set(
    '/sends',
    `<!doctype html><script>location.href = '${site.url('')}' + location.search.slice(1);</script>`,
  );
  site.pages.set(
    '/outer',
    `<!doctype html><p id="out"></p><script>
      var came = 0;
      onmessage = function () {
        if (++came === 2) document.getElementById('out').textContent = 'both';
      };
      </script><iframe src="${other}?/pass"></iframe><iframe src="${other}?/pre"></iframe>`,
  );
  const page = await show(site.url('/outer'), network, keeper, {}, false);
  await page.text('out');
  for (const path of ['/pass', '/pre']) {
    const sent = site.headers.get(path)!;
    assert.deepEqual(
      [
        sent['sec-fetch-site'],
        sent['sec-fetch-mode'],
        sent['sec-fetch-dest'],
        sent.referer,
      ],
      [
        'cross-site',
        'navigate',
        path === '/pre' ? 'iframe' : 'empty',
        new URL('/', other).href,
      ],
      path,
    );
  }
});

test("a module worker's script and what it imports are asked for with no cookies", async (t) => {
  const site = await serve(
    {
      '/register': [
        'text/html',
        REGISTER.replace("'/sw.js'", "'/sw.js', { type: 'module' }"),
        { 'set-cookie': 'a=1; Path=/' },
      ],
      '/sw.js': "import '/dep.js';",
      '/dep.js': '',
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({
    serviceWorkers: keeper,
    cookies: new CookieJar(),
  });
  await installed(site, keeper, network);
  await network.html(site.url('/register'));
  assert.equal(site.headers.get('/register')?.cookie, 'a=1');
  assert.deepEqual(
    ['/sw.js', '/dep.js'].map((path) => site.headers.get(path)?.cookie),
    [undefined, undefined],
  );
});

test("a worker reads a frame's step through the history, keeps it with what it caches, and hears that it was handled", async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p><script>
          var said = [];
          var frame = document.createElement('iframe');
          frame.onload = function () {
            said.push(frame.contentDocument.body.textContent);
            console.log(said.join('; '));
            // after its load, or it takes the place of the first
            if (said.length === 1) setTimeout(function () { frame.src = '/plain'; }, 0);
            else if (said.length === 2) {
              setTimeout(function () { history.back(); }, 0);
            } else fetch('/told').then(function (r) { return r.text(); }).then(function (text) {
              document.getElementById('out').textContent = said.concat(text).join('; ');
            });
          };
          frame.src = '/inner';
          onload = function () { document.body.appendChild(frame); };
        </script>`,
      '/plain': '<!doctype html>plain',
      '/sw.js': `
        var told = [];
        self.onfetch = function (e) {
          var path = new URL(e.request.url).pathname;
          if (path === '/plain') {
            e.handled.then(function () { told.push('handled'); }, function () { told.push('not'); });
          }
          if (path === '/told') {
            e.respondWith(clients.openWindow('http://[').catch(function (error) {
              return new Response([told.join(), 'close' in self, error.name].join(' '));
            }));
          }
          if (path !== '/inner') return;
          e.respondWith(caches.open('a').then(function (cache) {
            return cache.put(e.request, new Response('x')).then(function () {
              return cache.keys();
            });
          }).then(function (keys) {
            return new Response(e.request.isHistoryNavigation + ' ' + keys[0].isHistoryNavigation,
              { headers: { 'content-type': 'text/html' } });
          }));
        };`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper, {}, false);
  assert.equal(
    await page.text('out'),
    'false false; plain; true true; handled false TypeError',
    page.logs.join('\n'),
  );
});

test("a worker's script is referred by the page that registered it, and a controlled page's request reaches its worker with the referrer its policy made", async (t) => {
  // WPT's referrer-toplevel-script-fetch and fetch-event-referrer-policy: a
  // worker's script was referred by its scope's page, and a request's
  // `referrer` reached the worker as the page's whole address whatever its
  // `referrerPolicy`
  const site = await serve(
    {
      '/register': REGISTER,
      '/sw.js': `self.addEventListener('fetch', function (e) {
        if (new URL(e.request.url).pathname !== '/r') return;
        e.respondWith(new Response(e.request.referrer + ' ' + e.request.referrerPolicy));
      });`,
      '/page': `<!doctype html><p id="out"></p><script>
fetch('/r', { referrerPolicy: 'origin' }).then(function (r) { return r.text(); }).then(function (a) {
  return fetch('/r').then(function (r) { return r.text(); }).then(function (b) {
    document.getElementById('out').textContent = a + ' | ' + b;
  });
});
</script>`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  assert.equal(site.headers.get('/sw.js')?.referer, site.url('/register'));
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    `${site.url('/')} origin | ${site.url('/page')} strict-origin-when-cross-origin`,
  );
});

test("a module worker's imports are referred by the module that imports them, a static one under its page's policy and an import() under the worker's own", async (t) => {
  // WPT's workers/modules/dedicated-worker-import-referrer: every import was
  // referred by the page, under the default policy
  const js = (body: string, headers: Record<string, string> = {}): Page => [
    'text/javascript',
    body,
    headers,
  ];
  const site = await serve(
    {
      '/page': `<!doctype html><meta name="referrer" content="no-referrer"><p id="out"></p><script>
new Worker('/m.js', { type: 'module' }).onmessage = function (e) {
  document.getElementById('out').textContent = e.data;
};
</script>`,
      '/m.js': js(
        `import '/static.js'; import('/dynamic.js').then(function () { postMessage('done'); });`,
        { 'referrer-policy': 'origin' },
      ),
      '/static.js': js(''),
      '/dynamic.js': js(''),
    },
    t,
  );
  const network = new HtmlNetwork({});
  const page = await show(site.url('/page'), network, new HtmlServiceWorkers());
  assert.equal(await page.text('out'), 'done');
  assert.equal(site.headers.get('/static.js')?.referer, undefined);
  assert.equal(site.headers.get('/dynamic.js')?.referer, site.url('/'));
});

test('a worker whose microtask throws as its script runs is registered, and one whose script throws is not', async (t) => {
  // WPT's queue-microtask-exceptions.any.serviceworker: whatever the script
  // reported before it ended failed the registration
  const site = await serve(
    {
      '/page': `<!doctype html><p id="out"></p><script>
function register(url, scope) {
  return navigator.serviceWorker.register(url, { scope: scope }).then(function (r) {
    return r.scope.slice(location.origin.length);
  }, function (e) { return e.name; });
}
Promise.all([register('/reports.js', '/a/'), register('/throws.js', '/b/')])
  .then(function (said) { document.getElementById('out').textContent = said.join(' '); });
</script>`,
      '/reports.js': [
        'text/javascript',
        `importScripts('/part.js');
        queueMicrotask(function () { throw new Error('its own'); });`,
      ],
      '/part.js': [
        'text/javascript',
        `queueMicrotask(function () { throw new Error("its part's"); });`,
      ],
      '/throws.js': ['text/javascript', `throw new Error('the script');`],
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), '/a/ TypeError');
});

test('a module worker whose script throws is not registered, nor one that waits at a top-level await', async (t) => {
  // WPT's registration-script-module and update-registration-with-type
  const module = (code: string): [string, string] => ['text/javascript', code];
  const site = await serve(
    {
      '/page': `<!doctype html><p id="out"></p><script>
Promise.all(['fine', 'throws', 'undefined', 'waits'].map(function (name) {
  return navigator.serviceWorker
    .register('/' + name + '.js', { scope: '/' + name + '/', type: 'module' })
    .then(function () { return name; }, function (e) { return e.name; });
})).then(function (said) {
  document.getElementById('out').textContent = said.join(' ');
});
</script>`,
      '/fine.js': module('self.x = 1;'),
      '/throws.js': module(`throw new Error('the script');`),
      '/undefined.js': module('foo.bar;'),
      '/waits.js': module('await Promise.resolve(1);'),
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/page'), network, keeper);
  // only a runtime that tells a module's top-level await is held to it
  const { SourceTextModule } = (await import('node:vm')) as unknown as {
    SourceTextModule: { prototype: object };
  };
  const tells = 'hasAsyncGraph' in SourceTextModule.prototype;
  assert.equal(
    await page.text('out'),
    `fine TypeError TypeError ${tells ? 'TypeError' : 'waits'}`,
  );
});

test('a sandboxed srcdoc frame of no origin has navigator.serviceWorker, and no controller', async (t) => {
  // WPT's srcdoc-iframe: its address read about:srcdoc, and it had none
  const site = await serve(
    {
      '/page': `<!doctype html><p id="out"></p><script>
onmessage = function (e) { document.getElementById('out').textContent = e.data; };
var frame = document.createElement('iframe');
frame.sandbox = 'allow-scripts';
frame.srcdoc = "<script>var said;" +
  "try { said = navigator.serviceWorker.controller ? 'one' : 'none'; }" +
  "catch (e) { said = e.name; } parent.postMessage(said, '*');<" + "/script>";
document.body.append(frame);
</script>`,
    },
    t,
  );
  const page = await show(
    site.url('/page'),
    new HtmlNetwork({}),
    new HtmlServiceWorkers(),
  );
  assert.equal(await page.text('out'), 'none');
});

test("a worker is held to the Content Security Policy its script's response said, which its registry keeps and starts it with", async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p><script>
fetch('/made').then(function (r) { return r.text(); }).then(function (text) {
  document.getElementById('out').textContent = text;
}, function (e) { document.getElementById('out').textContent = 'failed ' + e; });
</script>`,
      '/sw.js': [
        'text/javascript',
        `self.addEventListener('fetch', function (e) {
          if (new URL(e.request.url).pathname !== '/made') return;
          var said;
          try { said = 'ran ' + eval('1 + 1'); } catch (err) { said = err.name; }
          e.respondWith(new Response(said));
        });`,
        { 'content-security-policy': "script-src 'self'" },
      ],
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), 'EvalError');
});

test("a registration its document's worker-src refuses rejects with a SecurityError and tells the document of the violation", async (t) => {
  // WPT's content-security-policy/worker-src/service-none and
  // service-worker-src-child-fallback-blocked: a service worker's script is
  // the document's to fetch, so its policies' to allow, and nothing held one
  // to them
  const site = await serve(
    {
      '/page': `<!doctype html>
<meta http-equiv="Content-Security-Policy" content="worker-src 'none'">
<p id="out"></p><script>
var seen = '';
document.addEventListener('securitypolicyviolation', function (e) {
  seen = e.effectiveDirective;
});
navigator.serviceWorker.register('/sw.js').then(function () {
  document.getElementById('out').textContent = 'registered';
}, function (e) {
  setTimeout(function () {
    document.getElementById('out').textContent = e.name + ' ' + seen;
  }, 50);
});
</script>`,
      '/sw.js': ['text/javascript', `self.oninstall = function () {};`],
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), 'SecurityError worker-src');
  assert.ok(!site.asked.includes('/sw.js'), 'its script was never asked for');
});

test("a module service worker's import its document's worker-src refuses fails the registration and tells the document of the violation", async (t) => {
  // WPT's content-security-policy/worker-src/service-worker-static-import-
  // blocked: the graph is fetched under the client that registered it, so
  // its policies hold every import to worker-src, where they held only the
  // main script
  const other = await serve(
    { '/dep.js': ['text/javascript', 'export const x = 1;'] },
    t,
  );
  const site = await serve(
    {
      '/page': `<!doctype html>
<meta http-equiv="Content-Security-Policy" content="worker-src 'self'">
<p id="out"></p><script>
var seen = '';
document.addEventListener('securitypolicyviolation', function (e) {
  seen = e.effectiveDirective + ' ' + e.blockedURI;
});
navigator.serviceWorker.register('/sw.js', { type: 'module' }).then(function () {
  document.getElementById('out').textContent = 'registered';
}, function (e) {
  setTimeout(function () {
    document.getElementById('out').textContent = e.name + ' ' + seen;
  }, 50);
});
</script>`,
      '/sw.js': [
        'text/javascript',
        `import { x } from '${other.url('/dep.js')}'; self.oninstall = function () {};`,
      ],
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    `TypeError worker-src ${other.url('/dep.js')}`,
  );
  assert.ok(!other.asked.includes('/dep.js'), 'its import was never asked for');
});

test('a worker routes what it added routes for to the network and to its cache, and hears the rest', async (t) => {
  if (
    typeof (globalThis as { URLPattern?: unknown }).URLPattern !== 'function'
  ) {
    t.skip('this runtime has no URLPattern');
    return;
  }
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p><script>
Promise.all(['/direct', '/cached', '/refused', '/other'].map(function (path) {
  return fetch(path).then(function (r) { return r.text(); }, function (e) { return path + ' ' + e; });
})).then(function (texts) {
  document.getElementById('out').textContent = texts.join(' | ');
});
</script>`,
      '/direct': ['text/plain', 'the network'],
      '/cached': ['text/plain', 'the network, not the cache'],
      '/other': ['text/plain', 'the network, not the worker'],
      '/sw.js': `self.addEventListener('install', function (e) {
        var routed = e.addRoutes([
          { condition: { urlPattern: '/direct' }, source: 'network' },
          {
            condition: { or: [{ urlPattern: new URLPattern({ pathname: '/cached' }), requestMethod: 'get' }, { urlPattern: '/refused' }] },
            source: 'cache',
          },
        ]);
        var refused = e.addRoutes({ condition: {}, source: 'network' }).then(
          function () { return 'nothing'; },
          function (error) { return error.name; },
        );
        e.waitUntil(Promise.all([caches.open('v1'), refused, routed]).then(function (made) {
          return Promise.all([
            made[0].put('/cached', new Response('the cache')),
            made[0].put('/refused', new Response(made[1] + ' refused')),
          ]);
        }));
      });
      self.addEventListener('fetch', function (e) {
        if (new URL(e.request.url).pathname === '/other') {
          e.respondWith(new Response('the worker'));
        }
      });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    'the network | the cache | TypeError refused | the worker',
  );
  assert.ok(site.asked.includes('/direct'), 'the network heard of /direct');
  assert.ok(!site.asked.includes('/cached'), 'nor of what the cache had');
});

test('a module worker imports a JSON and a text module statically, and nothing with import()', async (t) => {
  const site = await serve(
    {
      '/register': REGISTER.replace("'/sw.js'", "'/sw.js', { type: 'module' }"),
      '/page': ANSWERED,
      '/data.json': ['application/json', '{"word":"hi"}'],
      // a text module is text whatever its response says it is
      '/note.txt': ['image/png', 'there'],
      '/sw.js': `import data from '/data.json' with { type: 'json' };
        import note from '/note.txt' with { type: 'text' };
        self.addEventListener('fetch', function (e) {
          if (new URL(e.request.url).pathname !== '/made') return;
          e.respondWith(import('/data.json', { with: { type: 'json' } }).then(
            function () { return 'imported'; },
            function (error) { return error.name; },
          ).then(function (got) { return new Response(data.word + ' ' + note + ' ' + got); }));
        });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    'hi there TypeError',
    page.logs.join('\n'),
  );
  // the static imports' requests, which come first: what asks for the
  // same URL after them, the refused `import()` and an update's check of
  // the worker's scripts, asks with Accept of its own
  assert.equal(
    site.first.get('/data.json')?.accept,
    'application/json,*/*;q=0.5',
  );
  assert.equal(site.first.get('/note.txt')?.accept, 'text/plain,*/*;q=0.5');
});

test('what a frame left behind as it was taken out asks the registry nothing, and posts nothing', async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/frame': '<!doctype html><p>frame</p>',
      '/page': `<!doctype html><p id="out"></p><script>
        const frame = document.createElement('iframe');
        frame.onload = () => {
          const w = frame.contentWindow;
          const made = w.DOMException;
          w.navigator.serviceWorker.getRegistration('/').then((registration) => {
            const worker = registration.active;
            frame.remove();
            let answered = 0;
            registration.update().then(() => (answered += 1), () => {});
            registration.unregister().then(() => (answered += 1), () => {});
            let thrown = 'none';
            try {
              worker.postMessage('');
            } catch (e) {
              thrown = e.name + ' ' + (e instanceof made);
            }
            setTimeout(() => {
              navigator.serviceWorker.getRegistration('/').then((still) => {
                document.getElementById('out').textContent =
                  answered + ' ' + thrown + ' ' + !!still;
              });
            }, 100);
          });
        };
        frame.src = '/frame';
        document.body.appendChild(frame);
      </script>`,
      '/sw.js': '',
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), '0 InvalidStateError true true');
});

test('what a worker hands back whole or as it comes reaches an image and a sheet', async (t) => {
  const pixel = Uint8Array.from(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  );
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><link rel="stylesheet" href="/sheet.css">
        <img id="i" src="/pixel.png"><p id="out"></p><script>
        var i = document.getElementById('i');
        function say() {
          var w = getComputedStyle(document.getElementById('out')).color;
          document.getElementById('out').textContent = i.naturalWidth + ' ' + w;
        }
        if (i.complete) say(); else i.onload = say;
        </script>`,
      '/pixel.png': ['image/png', pixel],
      '/sw.js': `self.addEventListener('fetch', function (e) {
        var path = new URL(e.request.url).pathname;
        if (path === '/sheet.css') {
          e.respondWith(new Response(new ReadableStream({
            start: function (c) {
              c.enqueue(new TextEncoder().encode('p { color: '));
              c.enqueue(new TextEncoder().encode('rgb(1, 2, 3) }'));
              c.close();
            },
          }), { headers: { 'content-type': 'text/css' } }));
        } else if (path === '/pixel.png') e.respondWith(fetch(e.request));
      });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), '1 rgb(1, 2, 3)');
  assert.ok(!site.asked.includes('/sheet.css'), 'the network never heard');
});

test('a response that clears its site’s storage unregisters its service workers at once, controlled pages and all', async (t) => {
  // WPT's unregister-immediately: Clear-Site-Data left the registrations
  // as they were
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p><script>
        var sw = navigator.serviceWorker, said = [];
        var worker = sw.controller;
        var changed = new Promise(function (go) { sw.oncontrollerchange = go; });
        var gone = new Promise(function (go) {
          worker.onstatechange = function () { if (worker.state === 'redundant') go(); };
        });
        function made() {
          return fetch('/made').then(function (r) { return r.text(); });
        }
        made().then(function (text) {
          said.push(text);
          return Promise.all([fetch('/clear'), changed, gone]);
        }).then(function () {
          said.push(String(sw.controller), worker.state);
          return sw.getRegistrations();
        }).then(function (left) {
          said.push(left.length);
          return made();
        }).then(function (text) {
          said.push(text);
          document.getElementById('out').textContent = said.join(', ');
        });
        </script>`,
      '/made': ['text/plain', 'the network'],
      '/clear': ['text/plain', '', { 'clear-site-data': '"storage"' }],
      '/sw.js': `self.onfetch = function (e) {
        if (new URL(e.request.url).pathname === '/made') {
          e.respondWith(new Response('the worker'));
        }
      };`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    'the worker, null, redundant, 0, the network',
    page.logs.join('\n'),
  );
  assert.deepEqual(keeper.store.scopes(new URL(site.url('/')).origin), []);
});

test('a hard reload asks past the worker, and what it brings is uncontrolled', async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p><script>
        document.getElementById('out').textContent =
          navigator.serviceWorker.controller ? 'controlled' : 'free';
        </script>`,
      '/sw.js': `self.addEventListener('fetch', function (e) {
        e.respondWith(fetch(e.request));
      });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const soft = await show(site.url('/page'), network, keeper);
  assert.equal(await soft.text('out'), 'controlled');
  cleanup();
  await network.document(
    site.url('/page'),
    new AbortController().signal,
    null,
    {
      serviceWorkers: 'bypass',
    },
  );
  const hard = await show(site.url('/page'), network, keeper);
  assert.equal(await hard.text('out'), 'free');
});

test("a service worker's databases are the page's, where the host keeps any past the document", async (t) => {
  // WPT's service-workers/indexeddb: the page reads what its worker put
  const site = await serve(
    {
      '/': `<!doctype html><p id="out"></p><script>
        navigator.serviceWorker.register('/sw.js').then(function (r) {
          return navigator.serviceWorker.ready;
        }).then(function (r) {
          navigator.serviceWorker.onmessage = function (e) {
            var open = indexedDB.open('db');
            open.onsuccess = function () {
              var get = open.result.transaction('s').objectStore('s').get('k');
              get.onsuccess = function () {
                document.getElementById('out').textContent = e.data + ' ' + get.result;
              };
            };
          };
          r.active.postMessage('go');
        });
      </script>`,
      '/sw.js': `onmessage = function (e) {
        e.waitUntil(new Promise(function (resolve) {
          var open = indexedDB.open('db');
          open.onupgradeneeded = function () { open.result.createObjectStore('s'); };
          open.onsuccess = function () {
            var tx = open.result.transaction('s', 'readwrite');
            tx.objectStore('s').put('value', 'k');
            tx.oncomplete = function () {
              open.result.close();
              e.source.postMessage('put');
              resolve();
            };
          };
        }));
      };`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  t.after(() => keeper.dispose());
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/'), network, keeper, {
    storage: { ...defaultStorage(), indexedDB: new MemoryIndexedDB() },
  });
  assert.equal(await page.text('out'), 'put value');
});

test('a worker and what it cached outlive the process, and answer the first navigation of the next', async (t) => {
  const site = await serve(
    {
      '/': SHELL,
      '/app.js': APP,
      '/style.css': 'p { color: red }',
      '/sw.js': OFFLINE_WORKER,
    },
    t,
  );
  const dir = mkdtempSync(join(tmpdir(), 'service-workers-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const open = async () => {
    const profile = await HtmlProfile.open(dir);
    if (!profile?.serviceWorkers) return null;
    const keeper = new HtmlServiceWorkers({ store: profile.serviceWorkers });
    const network = new HtmlNetwork({ serviceWorkers: keeper });
    return { profile, keeper, network };
  };
  const first = await open();
  if (!first) {
    t.skip('this runtime has no SQLite');
    return;
  }
  const page = await show(site.url('/'), first.network, first.keeper, {
    storage: first.profile.storage,
  });
  await page.text('state', (text) => text === 'ready');
  cleanup();
  first.keeper.dispose();
  first.profile.close();
  await site.down();

  // the next run: a new registry, nothing in memory, and no network
  const next = await open();
  t.after(() => {
    next!.keeper.dispose();
    next!.profile.close();
  });
  const again = await show(site.url('/'), next!.network, next!.keeper, {
    storage: next!.profile.storage,
  });
  assert.equal(await again.text('out'), 'app controlled');
});

test('a page finds a PushManager that checks its key and subscribes to no push service, and the sync managers', async (t) => {
  // Push API 3.3: a page that finds no PushManager takes a path no browser
  // takes, so it is there as Notification is with no seam, and refuses to
  // subscribe for want of a push service; what the sync managers do is
  // held by a test of their own
  const site = await serve(
    {
      '/register': `<!doctype html><p id="state"></p><p id="out"></p><p id="push"></p><script>
        navigator.serviceWorker.register('/sw.js').then(function (r) {
          document.getElementById('out').textContent = [
            'PushManager' in window, 'SyncManager' in window,
            'PeriodicSyncManager' in window, 'pushManager' in r, 'sync' in r,
            'periodicSync' in r,
            PushManager.supportedContentEncodings.indexOf('aes128gcm') >= 0,
            r.pushManager === r.pushManager].join(' ');
          return navigator.serviceWorker.ready.then(function () {
            var said = [];
            function tell(e) { said.push(e.name); }
            return r.pushManager.subscribe({ applicationServerKey: '' })
              .catch(tell)
              .then(function () {
                return r.pushManager.subscribe({ applicationServerKey: '!' });
              }).catch(tell)
              .then(function () { return r.pushManager.getSubscription(); })
              .then(function (s) {
                said.push(String(s));
                document.getElementById('push').textContent = said.join(' ');
                document.getElementById('state').textContent = 'ready';
              });
          });
        });</script>`,
      '/sw.js': '',
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/register'), network, keeper);
  assert.equal(
    await page.text('out'),
    'true true true true true true true true',
  );
  assert.equal(
    await page.text('push'),
    'InvalidAccessError InvalidCharacterError null',
  );
});

/** A register page that says what became of the worker: `activated`, or
 *  `redundant` where its install failed or its thread died. */
const INSTALLS = `<!doctype html><p id="state"></p><script>
navigator.serviceWorker.register('/sw.js').then(function (r) {
  var w = r.installing || r.waiting || r.active;
  function say() { document.getElementById('state').textContent = w.state; }
  w.addEventListener('statechange', say);
  say();
});
</script>`;

test("a worker's addAll hands each body to the host as it comes, so what it caches is never in its heap at once", async (t) => {
  // vscode.dev's worker caches its whole workbench in one `addAll`, 2,194
  // files and some 250 MB, and every body went to the host as base64 in one
  // message: the thread died of its heap limit. This is that in small, 48 MB
  // under a limit of 160, which the one message took a thread past at 256 as
  // well, and which the bodies one at a time keep under at 96
  const PARTS = 24;
  const SIZE = 2 * 1024 * 1024;
  const part = (p: number): Uint8Array => {
    const bytes = new Uint8Array(SIZE);
    for (let i = 0; i < SIZE; i++) bytes[i] = (p * 31 + i) & 255;
    return bytes;
  };
  const pages: Record<string, Page> = {
    '/register': INSTALLS,
    '/page': ANSWERED,
    '/sw.js': `var PARTS = ${PARTS};
      var urls = [];
      for (var i = 0; i < PARTS; i++) urls.push('/part' + i + '.bin');
      self.addEventListener('install', function (e) {
        e.waitUntil(caches.open('big').then(function (c) { return c.addAll(urls); }));
      });
      self.addEventListener('fetch', function (e) {
        if (new URL(e.request.url).pathname !== '/made') return;
        e.respondWith(caches.open('big').then(function (c) {
          return Promise.all([c.keys(), c.match('/part' + (PARTS - 1) + '.bin')]);
        }).then(function (got) {
          return got[1].arrayBuffer().then(function (buffer) {
            var bytes = new Uint8Array(buffer);
            var p = PARTS - 1;
            var same = bytes[0] === ((p * 31) & 255) &&
              bytes[bytes.length - 1] === ((p * 31 + bytes.length - 1) & 255);
            return new Response(got[0].length + ' ' + bytes.length + ' ' + same);
          });
        }));
      });`,
  };
  for (let p = 0; p < PARTS; p++) {
    pages[`/part${p}.bin`] = ['application/octet-stream', part(p)];
  }
  const site = await serve(pages, t);
  const { workerResourceLimits } =
    await import('../../src/html/scripts/workers.js');
  const limits = { ...workerResourceLimits };
  workerResourceLimits.maxOldGenerationSizeMb = 160;
  t.after(() => void Object.assign(workerResourceLimits, limits));
  const keeper = new HtmlServiceWorkers();
  t.after(() => keeper.dispose());
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const register = await show(site.url('/register'), network, keeper);
  const state = await register.text(
    'state',
    (text) => text === 'activated' || text === 'redundant',
  );
  assert.equal(state, 'activated', register.logs.join('\n'));
  cleanup();
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), `${PARTS} ${SIZE} true`);
});

test("a worker's scripts are fetched as Service Workers 1 has them: past the HTTP cache by updateViaCache, an import from a data: URL or through a redirect, and none that a redirect or another origin's Service-Worker-Allowed brought", async (t) => {
  // WPT's import-scripts-data-url, registration-updateviacache,
  // registration-scope-module-static-import, update-import-scripts,
  // update-not-allowed, register-default-scope, registration-security-error
  // and Service-Worker-Allowed-header
  const fresh = { 'cache-control': 'max-age=1000' };
  const worker = (version: string) => `
    importScripts('data:text/javascript,var fromData = "data"', '/moved.js', '/lib.js');
    var updating;
    self.oninstall = function (e) {
      self.skipWaiting();
      e.waitUntil(registration.update().then(
        function () { updating = 'updated'; },
        function (err) { updating = err.name; }));
    };
    self.onfetch = function (e) {
      if (new URL(e.request.url).pathname === '/made') {
        e.respondWith(new Response(['${version}', fromData, moved, lib, updating].join(' ')));
      }
    };`;
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': ANSWERED,
      '/sw.js': ['text/javascript', worker('one'), fresh],
      '/moved.js': ['redirect', '/far.js'],
      '/far.js': 'var moved = "moved";',
      '/lib.js': ['text/javascript', 'var lib = "first";', fresh],
      '/scope/sw.js': ['text/javascript', 'importScripts("/there.js");'],
      '/there.js': 'self.there = true;',
      '/scope/moved.js': ['redirect', '/scope/sw.js'],
      '/scope/allowed.js': [
        'text/javascript',
        '',
        { 'service-worker-allowed': 'http://127.0.0.1/scope/' },
      ],
      '/update': `<!doctype html><p id="out"></p><script>
        var said = [];
        function refused(url, options) {
          return navigator.serviceWorker.register(url, options).then(
            function () { said.push('registered'); },
            function (err) { said.push(err.name); });
        }
        navigator.serviceWorker.getRegistration('/').then(function (reg) {
          return reg.update();
        }).then(function () { return refused('/scope/moved.js'); })
          .then(function () { return refused('/scope/allowed.js'); })
          .then(function () { return refused('/scope/sw.js', { scope: null }); })
          .then(function () {
            return navigator.serviceWorker.register('/scope/sw.js', { updateViaCache: 'none' });
          }).then(function (reg) {
            var first = reg.installing;
            return new Promise(function (go) {
              first.onstatechange = function () { if (first.state === 'activated') go(); };
            }).then(function () { return fetch('/gone'); })
              .then(function () { return reg.update(); })
              .then(function () { said.push('gone ' + !!reg.installing); });
          }).then(function () {
            document.getElementById('out').textContent = said.join(', ');
          });
        </script>`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    'one data moved first InvalidStateError',
    page.logs.join('\n'),
  );
  cleanup();

  // both new on the server and fresh in the cache: the main script is asked
  // for again and its import is not. And an import that is there no more is
  // no new worker
  site.pages.set('/sw.js', ['text/javascript', worker('two'), fresh]);
  site.pages.set('/lib.js', ['text/javascript', 'var lib = "second";', fresh]);
  const gone = site.pages.get.bind(site.pages);
  site.pages.get = (path) => {
    if (path === '/gone') site.pages.delete('/there.js');
    return gone(path);
  };
  const update = await show(site.url('/update'), network, keeper);
  assert.equal(
    await update.text('out'),
    'SecurityError, SecurityError, SecurityError, gone false',
    update.logs.join('\n'),
  );
  cleanup();
  const after = await show(site.url('/page'), network, keeper);
  assert.equal(
    await after.text('out'),
    'two data moved first InvalidStateError',
    after.logs.join('\n'),
  );
});

test("what a service worker imports through a redirect to another origin throws it a NetworkError, and nothing of the script's", async (t) => {
  // HTML 8.1.4.6, a script's muted errors (WPT's importScripts/catch.sub.any
  // in a service worker): whose it is, is where it landed
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': ANSWERED,
      '/sw.js': [
        'text/javascript',
        `var said = [];
         ['/moved.js', '/own.js'].forEach(function (url) {
           try { importScripts(url); } catch (e) { said.push(e.name + ' ' + /secret/.test(e.message)); }
         });
         self.onfetch = function (e) {
           if (new URL(e.request.url).pathname === '/made') e.respondWith(new Response(said.join(', ')));
         };`,
      ],
      '/far.js': 'secret.of.another.origin;',
      '/own.js': ['redirect', '/far.js'],
    },
    t,
  );
  site.pages.set('/moved.js', [
    'redirect',
    site.url('/far.js').replace('localhost', '127.0.0.1'),
  ]);
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    'NetworkError false, ReferenceError true',
    page.logs.join('\n'),
  );
});

test('an update of a script that redirects now rejects with a TypeError and leaves the worker there is, where a register() of one is a SecurityError', async (t) => {
  // WPT's update ("a response for the main script is redirect") and
  // registration-security-error ("Registering redirected script")
  const site = await serve(
    {
      '/register': REGISTER,
      '/sw.js': 'self.onfetch = null;',
      '/far.js': 'self.far = true;',
      '/moved.js': ['redirect', '/far.js'],
      '/page': `<!doctype html><p id="out"></p><script>
        navigator.serviceWorker.getRegistration('/').then(async function (reg) {
          var said = [], failed = function (e) { said.push(e.constructor === TypeError, e.name); };
          await reg.update().then(function () { said.push('updated'); }, failed);
          said.push(!!reg.installing, !!reg.waiting, new URL(reg.active.scriptURL).pathname, reg.active.state);
          await navigator.serviceWorker.register('/moved.js').then(function () { said.push('registered'); }, failed);
          document.getElementById('out').textContent = said.join(' ');
        });
        </script>`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  t.after(() => keeper.dispose());
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  site.pages.set('/sw.js', ['redirect', '/far.js']);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    'true TypeError false false /sw.js activated false SecurityError',
    page.logs.join('\n'),
  );
});

test('a worker with nothing to do gives its thread up, and comes back for what it hears', async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': ANSWERED,
      '/sw.js': `var runs = (self.runs || 0) + 1;
        self.addEventListener('fetch', function (e) {
          if (new URL(e.request.url).pathname === '/made') {
            e.respondWith(new Response('up ' + runs));
          }
        });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers({ idleMs: 20 });
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const { registryOf } = await import('../../src/html/scripts/sw-registry.js');
  const registry = registryOf(keeper);
  const until = Date.now() + 5000;
  while (registry.running > 0 && Date.now() < until) {
    await new Promise((go) => setTimeout(go, 10));
  }
  assert.equal(registry.running, 0, 'the thread went');
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), 'up 1');
});

test('a worker whose script changed waits for the pages of the one before, unless it skips waiting and claims them', async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p><script>
        navigator.serviceWorker.addEventListener('controllerchange', function () {
          fetch('/made').then(function (r) { return r.text(); }).then(function (text) {
            document.getElementById('out').textContent = text;
          });
        });
        navigator.serviceWorker.getRegistration().then(function (r) { r.update(); });
        </script>`,
      '/sw.js': `self.addEventListener('fetch', function (e) {
        if (new URL(e.request.url).pathname === '/made') {
          e.respondWith(new Response('first'));
        }
      });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  site.pages.set(
    '/sw.js',
    `self.addEventListener('install', function () { skipWaiting(); });
     self.addEventListener('activate', function (e) { e.waitUntil(clients.claim()); });
     self.addEventListener('fetch', function (e) {
       if (new URL(e.request.url).pathname === '/made') {
         e.respondWith(new Response('second'));
       }
     });`,
  );
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), 'second');
});

test("a waiting worker's matchAll lists none of the clients the active one controls, and may navigate none of them", async (t) => {
  // WPT's clients-matchall-exact-controller: both versions of a registration
  // answered with the active one's clients
  const site = await serve(
    {
      '/page': `<!doctype html><p id="out"></p><script>
        function state(worker, want) {
          return new Promise(function (go) {
            function look() { if (worker.state === want) go(); }
            worker.addEventListener('statechange', look);
            look();
          });
        }
        function ask(worker) {
          return new Promise(function (go) {
            var channel = new MessageChannel();
            channel.port1.onmessage = function (e) { go(e.data); };
            worker.postMessage({ port: channel.port2 }, [channel.port2]);
          });
        }
        var said = [];
        navigator.serviceWorker.onmessage = null;
        navigator.serviceWorker.register('/sw.js?claims').then(function (reg) {
          return state(reg.installing, 'activated');
        }).then(function () {
          return navigator.serviceWorker.register('/sw.js?waits');
        }).then(function (reg) {
          return state(reg.installing, 'installed').then(function () {
            return ask(reg.active);
          }).then(function (text) {
            said.push('active ' + text);
            return ask(reg.waiting);
          });
        }).then(function (text) {
          said.push('waiting ' + text);
          document.getElementById('out').textContent = said.join(', ');
        });
        </script>`,
      '/sw.js': `
        var claims = location.search === '?claims';
        self.onactivate = function (e) { e.waitUntil(clients.claim()); };
        self.onmessage = function (e) {
          var port = e.data.port;
          e.waitUntil(clients.matchAll().then(function (own) {
            return clients.matchAll({ includeUncontrolled: true }).then(function (all) {
              var text = own.length + ' of ' + all.length;
              if (claims) return text;
              return all[0].navigate('/elsewhere').then(
                function () { return text + ' navigated'; },
                function (err) { return text + ' ' + err.name; });
            });
          }).then(function (text) { port.postMessage(text); }));
        };`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    'active 1 of 1, waiting 0 of 1 TypeError',
    page.logs.join('\n'),
  );
});

test("a worker's matchAll lists the windows in the order they last had the focus, navigate() goes nowhere a navigation would fail, and a container's method acts in its own realm", async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><iframe src="/sub/a"></iframe><iframe src="/sub/b"></iframe><iframe src="/sub/c"></iframe>
        <p id="out"></p><script>
        onload = function () {
          var said = [];
          [0, 2, 1].forEach(function (i) { frames[i].focus(); });
          var channel = new MessageChannel();
          navigator.serviceWorker.controller.postMessage({ port: channel.port2 }, [channel.port2]);
          channel.port1.onmessage = function (e) {
            said.push(e.data);
            var theirs = frames[0].navigator.serviceWorker;
            navigator.serviceWorker.register.call(theirs, 'own.js').then(function (r) {
              said.push(new URL(r.scope).pathname);
              return navigator.serviceWorker.getRegistration.call(theirs, 'deep');
            }).then(function (r) {
              said.push(new URL(r.scope).pathname);
              return navigator.serviceWorker.register.call({}, 'own.js');
            }).catch(function (e) { said.push(e.name); }).then(function () {
              document.getElementById('out').textContent = said.join(', ');
            });
          };
        };
        </script>`,
      '/sub/a': '<!doctype html><script>1</script>a',
      '/sub/b': '<!doctype html><script>1</script>b',
      '/sub/c': '<!doctype html><script>1</script>c',
      '/sub/own.js': '',
      '/sw.js': `self.onmessage = function (e) {
        var port = e.data.port;
        e.waitUntil(clients.matchAll().then(function (all) {
          var text = all.map(function (c) { return c.url.split('/').pop(); }).join(' ');
          return Promise.all(['about:blank', 'file:///', 'view-source://x'].map(function (to) {
            return all[0].navigate(to).then(
              function () { return 'went'; }, function (err) { return err.name; });
          }).concat(['about:blank', '/page'].map(function (to) {
            return clients.openWindow(to).catch(function (err) { return err.name; });
          }))).then(function (went) { port.postMessage(text + ': ' + went.join(' ')); });
        }));
      };`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper, {}, false);
  assert.equal(
    await page.text('out'),
    'b c a page: TypeError TypeError TypeError TypeError InvalidAccessError, /sub/, /sub/, TypeError',
    page.logs.join('\n'),
  );
});

test("a registration whose origin's storage is cleared as its script runs is aborted, and a worker that breaks its pages is asked about again", async (t) => {
  const site = await serve(
    {
      '/page': `<!doctype html><p id="out"></p><script>
        var sw = navigator.serviceWorker;
        Promise.all([
          sw.register('/loops.js').then(String, function (e) { return e.name; }),
          fetch('/clear'),
        ]).then(function (all) {
          return sw.getRegistrations().then(function (left) {
            document.getElementById('out').textContent = all[0] + ' ' + left.length;
          });
        });
        </script>`,
      '/loops.js': 'for (;;);',
      '/clear': ['text/plain', '', { 'clear-site-data': '"storage"' }],
      '/register': REGISTER,
      '/broken': '<!doctype html><p id="out">shown</p>',
      '/sw.js':
        'onfetch = function (e) { e.respondWith(Promise.reject(new Error())); };',
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), 'AbortError 0', page.logs.join('\n'));
  cleanup();
  await installed(site, keeper, network);
  site.pages.set('/sw.js', '');
  await assert.rejects(show(site.url('/broken'), network, keeper));
  const mended = async (): Promise<Shown> => {
    for (const end = Date.now() + 15000; ;) {
      try {
        return await show(site.url('/broken'), network, keeper);
      } catch (error) {
        if (Date.now() > end) throw error;
        await new Promise((go) => setTimeout(go, 20));
      }
    }
  };
  // asked about once, by the navigation that failed
  for (const end = Date.now() + 15000; ;) {
    if (site.asked.filter((path) => path === '/sw.js').length > 1) break;
    assert.ok(Date.now() < end, 'its script was never asked for again');
    await new Promise((go) => setTimeout(go, 10));
  }
  assert.equal(await (await mended()).text('out'), 'shown');
});

test("a frame the scope of a worker holds is that worker's client", async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/sw.js': '',
      '/framed': `<!doctype html><p id="out"></p><script>
        var f = document.createElement('iframe');
        f.src = '/inner';
        f.onload = function () {
          var w = f.contentWindow;
          document.getElementById('out').textContent =
            w.navigator.serviceWorker.controller.scriptURL;
        };
        document.body.appendChild(f);
        </script>`,
      '/inner': '<!doctype html><title>nothing runs here</title>',
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/framed'), network, keeper);
  assert.equal(await page.text('out'), site.url('/sw.js'));
});

test("a frame of another site's page finds none of its origin's first-party registrations, and what it registers is its own", async (t) => {
  // WPT's service-workers/service-worker/partitioned*: a third party's frame
  // was controlled by, found and claimed by the worker its first-party pages
  // had registered, and registering the same scope made no worker of its own
  const site = await serve(
    {
      '/register': REGISTER,
      '/sw.js': '',
      '/top': `<!doctype html><p id="out"></p><script>
        var said = [];
        addEventListener('message', function (e) {
          said.push(e.data);
          document.getElementById('out').textContent = said.join(' | ');
        });
        var f = document.createElement('iframe');
        f.src = 'http://localhost:' + location.port + '/third';
        document.body.appendChild(f);
        </script>`,
      '/third': `<!doctype html><script>
        var sw = navigator.serviceWorker;
        sw.getRegistrations().then(function (all) {
          parent.postMessage(all.length + ' ' + (sw.controller ? 'controlled' : 'free'), '*');
          return sw.register('/sw.js');
        }).then(function () {
          return sw.getRegistrations();
        }).then(function (all) {
          parent.postMessage(all.length + ' registered', '*');
        });
        </script>`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const top = site.url('/top').replace('//localhost:', '//127.0.0.1:');
  const page = await show(top, network, keeper);
  assert.equal(
    await page.text('out', (text) => text.includes('registered')),
    '0 free | 1 registered',
  );
  // and the store keeps the first party's alone
  assert.equal(keeper.store.scopes(new URL(site.url('/')).origin).length, 1);
});

test("estimate() counts a storage key's caches, registrations and files, in a page as in its worker, and none of them in a third party's frame", async (t) => {
  // WPT's storage/estimate-usage-details-* and partitioned-estimate-*: a
  // worker's caches counted nothing, registrations were not counted, and
  // caches and the file system were an origin's whoever was around its frame
  const ESTIMATE = `function details() {
    return navigator.storage.estimate().then(function (e) {
      var d = e.usageDetails;
      var sum = 0;
      for (var k in d) sum += d[k];
      return [d.caches, d.serviceWorkerRegistrations > 0, d.fileSystem, sum === e.usage].join(',');
    });
  }`;
  const site = await serve(
    {
      '/register': REGISTER,
      '/sw.js': '',
      '/estimate.js': ESTIMATE,
      '/worker.js': `importScripts('/estimate.js');
        details().then(function (d) { postMessage(d); });`,
      '/first': `<!doctype html><p id="out"></p><script src="/estimate.js"></script><script>
        caches.open('c').then(function (c) {
          return c.put('/kept', new Response('x'.repeat(1000)));
        }).then(function () {
          return navigator.storage.getDirectory();
        }).then(function (root) {
          return root.getFileHandle('f', { create: true });
        }).then(function (file) {
          return file.createWritable();
        }).then(function (w) {
          return w.write('12345').then(function () { return w.close(); });
        }).then(details).then(function (mine) {
          new Worker('/worker.js').onmessage = function (e) {
            document.getElementById('out').textContent = mine + ' | ' + e.data;
          };
        });
        </script>`,
      '/top': `<!doctype html><p id="out"></p><script>
        onmessage = function (e) {
          document.getElementById('out').textContent = e.data;
        };
        var f = document.createElement('iframe');
        f.src = 'http://localhost:' + location.port + '/third';
        document.body.appendChild(f);
        </script>`,
      '/third': `<!doctype html><script src="/estimate.js"></script><script>
        details().then(function (d) { parent.postMessage(d, '*'); });
        </script>`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const first = await show(site.url('/first'), network, keeper);
  assert.equal(await first.text('out'), '1000,true,5,true | 1000,true,5,true');
  cleanup();
  const top = site.url('/top').replace('//localhost:', '//127.0.0.1:');
  const page = await show(top, network, keeper);
  assert.equal(await page.text('out'), ',false,,true');
});

test("a client's url is the address its document was created at, which a pushState, a replaceState and a fragment leave it at", async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/sw.js': `self.addEventListener('message', function (e) {
        var source = e.source;
        e.waitUntil(clients.matchAll().then(function (all) {
          var mine = all.filter(function (c) { return c.id === source.id; });
          source.postMessage(source.url + ' ' + mine.map(function (c) { return c.url; }).join(','));
        }));
      });`,
      '/page': `<!doctype html><p id="moved"></p><p id="out"></p><script>
        history.pushState({}, '', '/page?pushed');
        history.replaceState({}, '', '/page?replaced');
        location.hash = '#fragment';
        document.getElementById('moved').textContent = location.href;
        navigator.serviceWorker.onmessage = function (e) {
          document.getElementById('out').textContent = e.data;
        };
        navigator.serviceWorker.controller.postMessage('url');
        </script>`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  // the document did move, and its client stays where it was made
  assert.equal(await page.text('moved'), site.url('/page?replaced#fragment'));
  assert.equal(
    await page.text('out'),
    `${site.url('/page')} ${site.url('/page')}`,
  );
});

test("a frame's redirect the network follows into a worker's scope is that worker's to answer, and the worker is asked about its script after it", async (t) => {
  // WPT's navigation-redirect and update-after-navigation-redirect: the
  // network followed the redirect to the end, and the worker whose scope
  // held where it went heard nothing of it
  const site = await serve(
    {
      '/in/register': `<!doctype html><p id="state"></p><script>
        navigator.serviceWorker.register('/in/sw.js', { scope: '/in/' }).then(function () {
          return navigator.serviceWorker.ready;
        }).then(function () {
          document.getElementById('state').textContent = 'ready';
        });
        </script>`,
      '/in/sw.js': `self.addEventListener('fetch', function (e) {
        if (new URL(e.request.url).pathname !== '/in/page') return;
        e.respondWith(new Response('<title>the worker ' + e.request.mode + ' ' + e.request.referrer + '</title>',
          { headers: { 'content-type': 'text/html' } }));
      });`,
      '/framed': `<!doctype html><p id="out"></p><script>
        var f = document.createElement('iframe');
        f.referrerPolicy = 'origin';
        f.src = '/away#frag';
        f.onload = function () {
          document.getElementById('out').textContent =
            f.contentDocument.title + ' at ' + f.contentWindow.location.pathname +
            f.contentWindow.location.hash;
        };
        document.body.appendChild(f);
        </script>`,
      '/away': ['redirect', '/in/page'],
      '/in/page': '<!doctype html><title>the network</title>',
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const register = await show(site.url('/in/register'), network, keeper);
  await register.text('state', (text) => text === 'ready');
  cleanup();
  const asked = site.asked.filter((path) => path === '/in/sw.js').length;
  const page = await show(site.url('/framed'), network, keeper);
  // referred as its policy says, at the hop the worker hears: the page's
  // whole address went to the worker, whatever the frame's policy
  assert.equal(
    await page.text('out'),
    `the worker navigate ${site.url('/')} at /in/page#frag`,
    page.logs.join('\n'),
  );
  assert.ok(site.asked.includes('/away'));
  assert.ok(!site.asked.includes('/in/page'), 'the network never heard');
  // and soft updated, as a navigation into the scope is (Service Workers 1,
  // "Handle Fetch")
  await page.text(
    'out',
    () => site.asked.filter((path) => path === '/in/sw.js').length > asked,
  );
});

test("a frame a worker answers is timed from when the worker was asked, and a redirect's Referrer-Policy says what the rest of its way is referred as", async (t) => {
  // WPT's navigation-timing, navigation-timing-sizes and
  // referrer-policy-header: such a frame's entry said nothing at all, and its
  // document was referred by the page's whole address
  const site = await serve(
    {
      '/page': `<!doctype html><p id="out"></p><script>
        var frame = function (url) {
          return new Promise(function (resolve) {
            var f = document.createElement('iframe');
            f.src = url;
            f.onload = function () {
              var e = f.contentWindow.performance.getEntriesByType('navigation')[0];
              var mine = performance.getEntriesByType('resource').filter(function (r) {
                return r.name.indexOf(url) >= 0; })[0];
              resolve([
                e.workerStart > 0 && e.workerStart <= e.fetchStart &&
                  e.fetchStart <= e.requestStart && e.requestStart <= e.responseStart &&
                  e.responseStart <= e.responseEnd,
                e.encodedBodySize, e.decodedBodySize, mine && mine.encodedBodySize,
                f.contentDocument.referrer.replace(location.origin, '')].join(' '));
            };
            document.body.append(f);
          });
        };
        navigator.serviceWorker.register('/sw.js', { scope: '/in/' }).then(function (r) {
          var w = r.installing;
          return new Promise(function (go) {
            w.onstatechange = function () { if (w.state === 'activated') go(); };
          });
        }).then(function () {
          return frame('/in/plain');
        }).then(function (plain) {
          return frame('/in/moved').then(function (moved) {
            return frame('/in/skipped').then(function (skipped) {
              document.getElementById('out').textContent =
                [plain, moved, skipped].join('|');
            });
          });
        });
      </script>`,
      '/sw.js': `onfetch = function (e) {
        if (e.request.url.indexOf('skipped') < 0) e.respondWith(fetch(e.request));
      };`,
      '/in/plain': '<p>12345',
      '/in/moved': ['redirect', '/in/plain', { 'referrer-policy': 'origin' }],
      '/in/skipped': '<p>1234',
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  t.after(() => keeper.dispose());
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    ['true 8 8 8 /page', 'true 8 8 8 /', 'true 7 7 7 /page'].join('|'),
    page.logs.join('\n'),
  );
});

test('a frame a worker answers with a redirect its own fetch saw goes where that redirect said, from where it was, kept by a cache and a clone', async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/framed': `<!doctype html><p id="out"></p><script>
        var out = [], hows = ['plain', 'clone', 'cache'];
        hows.forEach(function (how) {
          var f = document.createElement('iframe');
          f.src = '/sub/frame?how=' + how;
          f.onload = function () {
            out.push(how + ':' + f.contentWindow.location.pathname);
            done();
          };
          document.body.appendChild(f);
        });
        // and a page's own fetch sees it only where it asked to see one
        ['follow', 'manual'].forEach(function (mode) {
          fetch('/sub/frame?how=plain', { redirect: mode }).then(function (r) {
            out.push(mode + ':' + r.type + ':' + r.url.replace(location.origin, ''));
          }, function (e) {
            out.push(mode + ':' + e.name);
          }).then(done);
        });
        function done() {
          if (out.length === 5) {
            document.getElementById('out').textContent = out.sort().join(' ');
          }
        }
        </script>`,
      '/dir/away': ['redirect', 'landed'],
      '/dir/landed': '<!doctype html><title>where the redirect said</title>',
      '/sub/landed': '<!doctype html><title>where the frame was</title>',
      '/sw.js': `self.addEventListener('fetch', function (e) {
        var u = new URL(e.request.url);
        if (u.pathname !== '/sub/frame') return;
        var how = u.searchParams.get('how');
        e.respondWith(fetch('/dir/away', { redirect: 'manual' }).then(function (r) {
          if (r.type !== 'opaqueredirect' || r.headers.has('location')) {
            return new Response('told ' + r.type);
          }
          if (how === 'clone') return r.clone();
          if (how === 'cache') {
            return caches.open('c').then(function (c) {
              return c.put('/kept-' + how, r).then(function () {
                return c.match('/kept-' + how);
              });
            });
          }
          return r;
        }));
      });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/framed'), network, keeper);
  assert.equal(
    await page.text('out'),
    'cache:/dir/landed clone:/dir/landed follow:TypeError manual:opaqueredirect:/dir/away plain:/dir/landed',
  );
  // and a tab's document the same
  const doc = await network.html(site.url('/sub/frame?how=plain'));
  assert.equal(doc.url, site.url('/dir/landed'));
  assert.ok(!site.asked.includes('/sub/landed'));
});

test("a navigation's request is a manual redirect's, so a worker that passes it through its own fetch answers with the opaque redirect the navigation follows", async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/framed': `<!doctype html><p id="out"></p><script>
        var f = document.createElement('iframe');
        f.src = '/sub/away';
        f.onload = function () {
          document.getElementById('out').textContent =
            f.contentWindow.location.pathname + ' ' + f.contentDocument.title;
        };
        document.body.appendChild(f);
        </script>`,
      '/sub/away': ['redirect', 'landed'],
      '/sub/landed': '<!doctype html><title>landed</title>',
      '/sw.js': `self.addEventListener('fetch', function (e) {
        var u = new URL(e.request.url);
        if (u.pathname !== '/sub/away') return;
        var said = e.request.redirect;
        e.respondWith(fetch(e.request).then(function (r) {
          return r.type === 'opaqueredirect' && said === 'manual'
            ? r
            : new Response('<title>' + said + ' ' + r.type + '</title>',
                { headers: { 'content-type': 'text/html' } });
        }));
      });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/framed'), network, keeper);
  assert.equal(await page.text('out'), '/sub/landed landed');
  // and a tab's document the same
  const doc = await network.html(site.url('/sub/away'));
  assert.equal(doc.url, site.url('/sub/landed'));
});

test("another origin's image goes through a worker, into its cache and out again, with no script reading a byte of it", async (t) => {
  const pixel = Uint8Array.from(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  );
  const images = await serve({ '/pixel.png': ['image/png', pixel] }, t);
  const other = images.url('/pixel.png').replace('localhost', '127.0.0.1');
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p><script>
        var i = new Image();
        i.onload = function () { document.getElementById('out').textContent = 'drawn ' + i.naturalWidth; };
        i.onerror = function () { document.getElementById('out').textContent = 'failed'; };
        i.src = ${JSON.stringify(other)};
        </script>`,
      '/sw.js': `self.addEventListener('fetch', function (e) {
        if (e.request.url.indexOf('pixel') < 0) return;
        e.respondWith(caches.open('images').then(function (c) {
          return c.match(e.request).then(function (hit) {
            if (hit) return hit;
            return fetch(e.request).then(function (r) {
              self.seen = r.type + ' ' + r.status;
              return c.put(e.request, r.clone()).then(function () { return r; });
            });
          });
        }));
      });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), 'drawn 1');
  cleanup();
  await images.down();
  const again = await show(site.url('/page'), network, keeper);
  assert.equal(await again.text('out'), 'drawn 1');
});

test('what a worker answers an image with taints a canvas by its type, whatever the image was asked for, and through its cache', async (t) => {
  const pixel = Uint8Array.from(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  );
  const images = await serve({ '/pixel.png': ['image/png', pixel] }, t);
  const other = images.url('/pixel.png').replace('localhost', '127.0.0.1');
  const site = await serve(
    {
      '/register': REGISTER,
      '/pixel.png': ['image/png', pixel],
      '/page': `<!doctype html><p id="out"></p><script>
        var heard = [];
        function said(line) {
          heard.push(line);
          if (heard.length === 5) {
            document.getElementById('out').textContent = heard.sort().join(', ');
          }
        }
        function read(name, src, cors) {
          var i = new Image();
          if (cors) i.crossOrigin = cors;
          i.onerror = function () { said(name + ' failed'); };
          i.onload = function () {
            var x = document.createElement('canvas').getContext('2d');
            x.drawImage(i, 0, 0);
            try { x.getImageData(0, 0, 1, 1); said(name + ' read'); }
            catch (e) { said(name + ' ' + e.name); }
          };
          i.src = src;
        }
        read('basic', ${JSON.stringify(other + '?own')});
        read('opaque', '/opaque.png');
        read('refused', '/opaque.png?cors', 'anonymous');
        read('cached', '/cached.png');
        read('own', '/pixel.png');
        </script>`,
      '/sw.js': `self.addEventListener('fetch', function (e) {
        var url = new URL(e.request.url);
        var theirs = ${JSON.stringify(other)};
        if (url.search === '?own') e.respondWith(fetch('/pixel.png'));
        else if (url.pathname === '/opaque.png') {
          e.respondWith(fetch(theirs, { mode: 'no-cors' }));
        } else if (url.pathname === '/cached.png') {
          e.respondWith(fetch(theirs, { mode: 'no-cors' }).then(function (r) {
            return caches.open('c').then(function (c) {
              return c.put('/cached.png', r).then(function () {
                return c.match('/cached.png');
              });
            });
          }));
        }
      });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  // another origin's address, answered with this origin's response; this
  // origin's, answered with another's that no CORS let through, which is no
  // answer to a CORS request at all, and is the same out of a cache
  assert.equal(
    await page.text('out'),
    'basic read, cached SecurityError, opaque SecurityError, own read, refused failed',
  );
});

test("a page cannot read another origin's opaque body by writing the number it is held by", async (t) => {
  const images = await serve({ '/secret': ['text/plain', 'the secret'] }, t);
  const other = images.url('/secret').replace('localhost', '127.0.0.1');
  const site = await serve(
    {
      '/page': `<!doctype html><p id="out"></p><script>
        var out = document.getElementById('out');
        fetch(${JSON.stringify(other)}, { mode: 'no-cors' }).then(function (r) {
          var forged = new Response('');
          forged._held = r._held;
          return caches.open('c').then(function (c) {
            return c.put('/mine', forged).then(function () {
              return c.match('/mine');
            });
          });
        }).then(function (r) {
          return r.text().then(function (text) {
            out.textContent = r.type + ':' + text + ':' + r.status;
          });
        }).catch(function (e) { out.textContent = 'threw ' + e; });
        </script>`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), 'opaque::0');
});

test("a cache's match under an embedder policy rejects another origin's opaque answer that policy keeps out, and gives one whose CORP lets it in", async (t) => {
  // WPT's credentialless/cache-storage: a require-corp document matched what
  // an unsafe-none one had put
  const images = await serve(
    {
      '/plain': ['text/plain', 'plain'],
      '/open': [
        'text/plain',
        'open',
        { 'cross-origin-resource-policy': 'cross-origin' },
      ],
    },
    t,
  );
  const other = (path: string) =>
    images.url(path).replace('localhost', '127.0.0.1');
  const site = await serve(
    {
      '/store': `<!doctype html><p id="out"></p><script>
        caches.open('c').then(function (c) {
          return Promise.all(${JSON.stringify([other('/plain'), other('/open')])}.map(function (url) {
            var request = new Request(url, { mode: 'no-cors' });
            return fetch(request).then(function (r) { return c.put(request, r); });
          }));
        }).then(function () { document.getElementById('out').textContent = 'stored'; },
          function (e) { document.getElementById('out').textContent = 'threw ' + e; });
        </script>`,
      '/read': [
        'text/html',
        `<!doctype html><p id="out"></p><script>
        caches.open('c').then(function (c) {
          return Promise.all(${JSON.stringify([other('/plain'), other('/open')])}.map(function (url) {
            return c.match(url).then(function (r) { return r.type; }, function (e) { return e.name; });
          }));
        }).then(function (said) { document.getElementById('out').textContent = said.join(' '); });
        </script>`,
        { 'cross-origin-embedder-policy': 'require-corp' },
      ],
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const store = await show(site.url('/store'), network, keeper);
  assert.equal(await store.text('out'), 'stored');
  const read = await show(site.url('/read'), network, keeper, {
    headers: [['cross-origin-embedder-policy', 'require-corp']],
  });
  assert.equal(await read.text('out'), 'TypeError opaque');
});

test("another origin's opaque answer a service worker gives a page is refused by the page's own embedder policy, from the network and from a cache", async (t) => {
  // Fetch 4.3 (WPT's none-sw-from-require-corp and
  // coep-on-response-from-service-worker): the worker may have it, and the
  // page may not
  const images = await serve(
    {
      '/plain': ['text/plain', 'plain'],
      '/open': [
        'text/plain',
        'open',
        { 'cross-origin-resource-policy': 'cross-origin' },
      ],
    },
    t,
  );
  const other = images.url('/').replace('localhost', '127.0.0.1');
  const site = await serve(
    {
      '/register': REGISTER,
      '/sw.js': `self.addEventListener('fetch', function (e) {
        var url = new URL(e.request.url);
        if (url.pathname.indexOf('/via/') !== 0) return;
        var asked = new Request(${JSON.stringify(other)} + url.pathname.slice(5), { mode: 'no-cors' });
        if (!url.search) return e.respondWith(fetch(asked));
        e.respondWith(caches.open('c').then(function (c) {
          return fetch(asked).then(function (r) { return c.put(asked, r); })
            .then(function () { return c.match(asked); });
        }));
      });`,
      '/page': `<!doctype html><p id="out"></p><script>
        Promise.all(['/via/plain', '/via/open', '/via/plain?kept', '/via/open?kept'].map(function (url) {
          return fetch(url, { mode: 'no-cors' }).then(function (r) { return r.type; }, function (e) { return e.name; });
        })).then(function (said) { document.getElementById('out').textContent = said.join(' '); });
        </script>`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const first = await show(site.url('/register'), network, keeper);
  await first.text('state', (text) => text === 'ready');
  const free = await show(site.url('/page'), network, keeper);
  assert.equal(await free.text('out'), 'opaque opaque opaque opaque');
  const held = await show(site.url('/page'), network, keeper, {
    headers: [['cross-origin-embedder-policy', 'require-corp']],
  });
  assert.equal(await held.text('out'), 'TypeError opaque TypeError opaque');
});

test("a service worker under require-corp imports no script of another origin's that names no Cross-Origin-Resource-Policy", async (t) => {
  // WPT's require-corp-sw
  const scripts = await serve(
    {
      '/plain.js': ['text/javascript', ''],
      '/open.js': [
        'text/javascript',
        '',
        { 'cross-origin-resource-policy': 'cross-origin' },
      ],
    },
    t,
  );
  const other = (path: string) =>
    scripts.url(path).replace('localhost', '127.0.0.1');
  const coep = { 'cross-origin-embedder-policy': 'require-corp' };
  const site = await serve(
    {
      '/page': `<!doctype html><p id="out"></p><script>
        var try1 = function (url, scope) {
          return navigator.serviceWorker.register(url, { scope: scope })
            .then(function () { return 'registered'; }, function (e) { return e.name; });
        };
        try1('/plain-sw.js', '/a/').then(function (a) {
          return try1('/open-sw.js', '/b/').then(function (b) {
            document.getElementById('out').textContent = a + ' ' + b;
          });
        });
        </script>`,
      '/plain-sw.js': [
        'text/javascript',
        `importScripts(${JSON.stringify(other('/plain.js'))});`,
        coep,
      ],
      '/open-sw.js': [
        'text/javascript',
        `importScripts(${JSON.stringify(other('/open.js'))});`,
        coep,
      ],
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), 'TypeError registered');
});

test("a registration's cookie change subscriptions are kept with it, held to its scope, and gone with it", async (t) => {
  // WPT's cookiestore/cookieStoreManager_getSubscriptions_*,
  // cookieStore_subscribe_arguments and the subscriptions' reset:
  // registration.cookies was undefined
  const site = await serve(
    {
      '/register': REGISTER,
      '/sw.js': '',
      '/page': `<!doctype html><p id="out"></p><script>
      var out = [];
      var said = function (sub) { return ('name' in sub ? sub.name : '-') + '@' + sub.url.replace(location.origin, ''); };
      var w = new Worker(URL.createObjectURL(new Blob(
        ['postMessage(typeof CookieStoreManager + " " + ("ServiceWorkerRegistration" in self && "cookies" in ServiceWorkerRegistration.prototype))'],
        { type: 'text/javascript' })));
      var dedicated = new Promise(function (go) { w.onmessage = function (e) { go(e.data); }; });
      navigator.serviceWorker.ready.then(function (r) {
        out.push(r.cookies === r.cookies, r.cookies.constructor.name);
        return r.cookies.subscribe([{ name: ' a\\t' }, { url: r.scope + 'sub' }, {}, { name: ' a\\t' }]).then(function () {
          return r.cookies.subscribe([{ url: 'https://example.com/' }]).then(function () { out.push('elsewhere taken'); },
            function (e) { out.push('elsewhere ' + e.name); });
        }).then(function () {
          return r.cookies.unsubscribe([{}]);
        }).then(function () {
          return r.cookies.getSubscriptions();
        }).then(function (subs) {
          out.push(subs.map(said).join(','));
          return dedicated;
        }).then(function (d) {
          out.push(d);
          return r.unregister();
        }).then(function () {
          return navigator.serviceWorker.register('/sw.js');
        }).then(function (again) {
          return again.cookies.getSubscriptions();
        }).then(function (subs) {
          out.push('again ' + subs.length);
          document.getElementById('out').textContent = out.join(' | ');
        });
      }).catch(function (e) { document.getElementById('out').textContent = 'threw ' + e; });
      </script>`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    'true | CookieStoreManager | elsewhere TypeError | a@/,-@/sub | undefined false | again 0',
  );
});

test("a worker's cookieStore is its page's jar, its own origin's cookies and no others, and none HttpOnly", async (t) => {
  // WPT's cookiestore/*.serviceworker.html: a worker's host had no jar, so
  // every set was "The cookie was not set." and every list empty
  const site = await serve({ '/register': REGISTER }, t);
  const other = site.url('/').replace('localhost', '127.0.0.1');
  site.pages.set(
    '/sw.js',
    `self.addEventListener('fetch', function (e) {
      if (new URL(e.request.url).pathname !== '/cookies') return;
      e.respondWith(cookieStore.set('worker', 'w').then(function () {
        return cookieStore.getAll();
      }).then(function (list) {
        var said = list.map(function (c) { return c.name + '=' + c.value; }).sort().join(' ');
        return cookieStore.set({ name: 'away', value: 'x', domain: 'example.com' }).then(
          function () { return said + ' away-set'; },
          function (err) { return said + ' away-' + err.name; });
      }).then(function (said) {
        // past the realm's own check: a URL that says another origin's
        var Real = self.URL;
        self.URL = function () { return new Real(${JSON.stringify(other)}); };
        var back = function (out) { self.URL = Real; return out; };
        return cookieStore.getAll({ url: ${JSON.stringify(other)} }).then(
          function (l) { return back(said + ' other:' + l.map(function (c) { return c.name; }).join(',')); },
          function (err) { return back(said + ' other-' + err.name); });
      }).then(function (said) {
        return new Response(said);
      }));
    });`,
  );
  site.pages.set(
    '/page',
    `<!doctype html><p id="out"></p><script>
    // a dedicated worker has none (\`[Exposed=(ServiceWorker,Window)]\`)
    var w = new Worker(URL.createObjectURL(new Blob(
      ['postMessage(typeof cookieStore + " " + typeof CookieStore)'],
      { type: 'text/javascript' })));
    var dedicated = new Promise(function (go) { w.onmessage = function (e) { go(e.data); }; });
    fetch('/cookies').then(function (r) { return r.text(); }).then(function (text) {
      return dedicated.then(function (d) {
        document.getElementById('out').textContent = text + ' | ' + document.cookie + ' | ' + d;
      });
    });
    </script>`,
  );
  const jar = new CookieJar();
  const http = { http: true, sameSite: true };
  jar.store(site.url('/'), ['page=p', 'hidden=h; HttpOnly'], http);
  jar.store(other, ['secret=s'], http);
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper, cookies: jar });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper, {
    cookies: jar,
  });
  const said = await page.text('out');
  // the control: its own origin's, set and listed, which the page reads
  assert.match(said, /^page=p worker=w away-TypeError other/);
  assert.match(said, /\| page=p; worker=w \| undefined undefined$/);
  // and what it may not reach: another origin's, and an HttpOnly one
  assert.ok(!said.includes('secret'), said);
  assert.ok(!said.includes('hidden'), said);
  assert.ok(
    !jar.all().some((c) => c.name === 'away'),
    'nothing set for another host',
  );
});

test('a worker has the events of a payment handler, and what a script makes of one is refused', async (t) => {
  // WPT's web-based-payment-handler: neither event was defined
  const site = await serve(
    {
      '/register': REGISTER,
      '/sw.js': `
      self.addEventListener('fetch', function (e) {
        if (new URL(e.request.url).pathname !== '/heard') return;
        var pay = new PaymentRequestEvent('paymentrequest', {
          cancelable: true, topOrigin: 'https://a.test', methodData: [{ supportedMethods: 'https://p.test' }] });
        var can = new CanMakePaymentEvent('canmakepayment');
        var said = [pay.isTrusted, pay.cancelable, pay.topOrigin, pay.methodData.length,
          Object.isFrozen(pay.modifiers), pay.shippingOptions, 'onpaymentrequest' in self,
          registration.paymentManager === registration.paymentManager, typeof PaymentManager];
        [pay, can].forEach(function (ev) {
          try { ev.respondWith({}); } catch (error) { said.push(error.name); }
        });
        e.respondWith(pay.openWindow('/x').catch(function (error) {
          return new Response(said.concat(error.name).join(' '));
        }));
      });`,
    },
    t,
  );
  site.pages.set(
    '/page',
    `<!doctype html><p id="out"></p><script>
    fetch('/heard').then(function (r) { return r.text(); }).then(function (text) {
      document.getElementById('out').textContent = text;
    });
    </script>`,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper, {});
  assert.equal(
    await page.text('out'),
    'false true https://a.test 1 true  true true undefined InvalidStateError InvalidStateError InvalidStateError',
  );
});

test("a worker hears a cookiechange for each change its registration's subscriptions match, from whoever made it, and none of another name", async (t) => {
  // WPT's cookiestore/serviceworker_cookiechange_*: nothing woke a worker
  // for a cookie, and ExtendableCookieChangeEvent was not defined
  const site = await serve(
    {
      '/register': REGISTER,
      '/sw.js': `
      self.addEventListener('activate', function (e) {
        e.waitUntil(registration.cookies.subscribe([{ name: 'watched', url: registration.scope }]));
      });
      // kept where a thread started again for the next event finds it
      self.addEventListener('cookiechange', function (e) {
        var said = [
          e instanceof ExtendableCookieChangeEvent && e instanceof ExtendableEvent,
          e.changed.map(function (c) { return c.name + '=' + c.value; }).join(','),
          e.deleted.map(function (c) { return c.name; }).join(','),
        ].join(' ');
        // in the order the events came: a thread started again has another
        // clock origin but a later Date.now(), and two in one millisecond
        // are told apart by the thread's own clock
        var key = '/e/' + String(Date.now()).padStart(16, '0') +
          performance.now().toFixed(3).padStart(16, '0');
        e.waitUntil(caches.open('heard').then(function (c) {
          return c.put(key, new Response(said));
        }));
      });
      self.addEventListener('fetch', function (e) {
        if (new URL(e.request.url).pathname === '/heard') {
          e.respondWith(caches.open('heard').then(function (c) {
            return c.keys().then(function (keys) {
              keys.sort(function (a, b) { return a.url < b.url ? -1 : 1; });
              return Promise.all(keys.map(function (k) { return c.match(k).then(function (r) { return r.text(); }); }));
            });
          }).then(function (all) { return new Response(all.join(' | ')); }));
        }
      });`,
    },
    t,
  );
  site.pages.set(
    '/page',
    `<!doctype html><p id="out"></p><script>
    var tries = 0;
    function ask() {
      fetch('/heard').then(function (r) { return r.text(); }).then(function (text) {
        if (text.split(' | ').length < 2 && ++tries < 600) { setTimeout(ask, 20); return; }
        document.getElementById('out').textContent = text;
      });
    }
    ask();
    </script>`,
  );
  const jar = new CookieJar();
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper, cookies: jar });
  await installed(site, keeper, network);
  // set over HTTP, beside one of another name, and then gone
  const http = { http: true, sameSite: true };
  jar.store(site.url('/'), ['watched=1', 'other=2'], http);
  // a task apart, so the two are two events and not one change
  await new Promise((go) => setImmediate(go));
  jar.store(site.url('/'), ['watched=; Max-Age=0'], http);
  const page = await show(site.url('/page'), network, keeper, {
    cookies: jar,
  });
  assert.equal(await page.text('out'), 'true watched=1  | true  watched');
});

test('a second process finds what the first registered, in the same profile, and each runs its own worker', async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': ANSWERED,
      '/sw.js': `self.addEventListener('fetch', function (e) {
        if (new URL(e.request.url).pathname === '/made') {
          e.respondWith(caches.open('c').then(function (c) {
            return c.match('/note');
          }).then(function (hit) {
            return hit || new Response('nothing kept');
          }));
        }
      });
      self.addEventListener('activate', function (e) {
        e.waitUntil(caches.open('c').then(function (c) {
          return c.put('/note', new Response('kept by the first'));
        }));
      });`,
    },
    t,
  );
  const dir = mkdtempSync(join(tmpdir(), 'service-workers-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const open = async () => {
    const profile = await HtmlProfile.open(dir);
    if (!profile?.serviceWorkers) return null;
    const keeper = new HtmlServiceWorkers({ store: profile.serviceWorkers });
    const network = new HtmlNetwork({ serviceWorkers: keeper });
    t.after(() => {
      keeper.dispose();
      profile.close();
    });
    return { profile, keeper, network };
  };
  const first = await open();
  const second = await open();
  if (!first || !second) {
    t.skip('this runtime has no SQLite');
    return;
  }
  const registering = await show(
    site.url('/register'),
    first.network,
    first.keeper,
    { storage: first.profile.storage },
  );
  await registering.text('state', (text) => text === 'ready');
  cleanup();
  const page = await show(site.url('/page'), second.network, second.keeper, {
    storage: second.profile.storage,
  });
  assert.equal(await page.text('out'), 'kept by the first');
});

test("a media element's request is its worker's, its Range kept as the request is copied and dropped as its headers change", async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p><script>
        navigator.serviceWorker.onmessage = function (e) {
          document.getElementById('out').textContent = e.data;
        };
        var a = document.createElement('audio');
        a.src = '/sound.wav';
        document.body.appendChild(a);
      </script>`,
      '/sw.js': `self.addEventListener('fetch', function (e) {
        var r = e.request;
        if (new URL(r.url).pathname !== '/sound.wav') return;
        var copied = new Request(r).headers;
        var changed = new Request(r).headers;
        changed.append('Accept', 'x');
        var told = [r.mode, r.destination, r.headers.get('Range'),
          copied.get('Range'), new Request(r, { mode: 'no-cors' }).headers.get('Range'),
          changed.get('Range')].join(',');
        e.waitUntil(clients.matchAll().then(function (all) {
          all.forEach(function (c) { c.postMessage(told); });
        }));
        e.respondWith(new Response(''));
      });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), 'no-cors,audio,bytes=0-,bytes=0-,,');
  assert.ok(!site.asked.includes('/sound.wav'), 'the network never heard');
});

/** A page its worker controls, which runs `body` and writes what it answers. */
const controlled = (body: string): string => `<!doctype html><p id="out"></p>
<script>
  navigator.serviceWorker.register('/sw.js');
  navigator.serviceWorker.ready.then(function () {
    if (navigator.serviceWorker.controller) return;
    return new Promise(function (go) { navigator.serviceWorker.oncontrollerchange = go; });
  }).then(async function () { ${body} }).then(function (said) {
    document.getElementById('out').textContent = said;
  }, function (e) { document.getElementById('out').textContent = 'threw ' + e; });
</script>`;

/** A worker that answers `/go` with a redirect it makes, `/raw` with one whose
 *  address is relative, and tells what it heard at `/heard`. */
const REDIRECTS = `
  var heard = [];
  oninstall = function () { skipWaiting(); };
  onactivate = function (e) { e.waitUntil(clients.claim()); };
  onfetch = function (e) {
    var url = new URL(e.request.url);
    if (url.pathname === '/heard') {
      e.respondWith(new Response(heard.join(' '))); heard = []; return;
    }
    heard.push(url.pathname + (e.resultingClientId ? ':' + e.resultingClientId : ''));
    if (url.pathname === '/go') e.respondWith(Response.redirect(url.searchParams.get('to')));
    if (url.pathname === '/raw') {
      e.respondWith(new Response('', { status: 302, headers: { location: 'there.txt' } }));
    }
    if (url.pathname === '/made.txt') e.respondWith(new Response('made'));
  };`;

test('a request follows a redirect its worker answers with, which the worker hears again, as its redirect mode has it', async (t) => {
  // Fetch 4.3 and 4.4 (WPT's redirected-response)
  const site = await serve(
    {
      '/': controlled(`
        var out = [];
        var ask = async function (url, mode) {
          try {
            var r = await fetch(url, { redirect: mode });
            out.push([r.type, r.redirected, new URL(r.url || location.href).pathname, (await r.text()).slice(0, 8)].join(','));
          } catch (e) { out.push(e.name); }
          out.push('[' + (await (await fetch('/heard')).text()) + ']');
        };
        await ask('/go?to=/there.txt', 'follow');
        await ask('/go?to=/made.txt', 'follow');
        await ask('/go?to=/there.txt', 'error');
        await ask('/go?to=/there.txt', 'manual');
        await ask('/raw', 'follow');
        await ask('/go?to=/go%3Fto=/gone%3Fx', 'follow');
        return out.join(' ');`),
      '/sw.js': REDIRECTS,
      '/there.txt': ['text/plain', 'there'],
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  t.after(() => keeper.dispose());
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/'), network, keeper, {}, false);
  assert.equal(
    await page.text('out'),
    'basic,true,/there.txt,there [/go /there.txt] ' +
      'basic,true,/made.txt,made [/go /made.txt] ' +
      'TypeError [/go] opaqueredirect,false,/go, [/go] TypeError [/raw] ' +
      'basic,true,/gone,no such  [/go /go /gone]',
  );
});

test("a worker's script and an image come by the redirect the page's worker answers them with, and one to another origin starts no worker", async (t) => {
  // WPT's worker-interception-redirect
  const site = await serve(
    {
      '/': controlled(`
        var out = [];
        var start = function (url) {
          return new Promise(function (go) {
            var w = new Worker(url);
            w.onmessage = function (e) { go(e.data); };
            w.onerror = function (e) { e.preventDefault(); go('error'); };
          });
        };
        out.push(await start('/go?to=/dir/work.js'));
        out.push(await start('/go?to=' + encodeURIComponent('http://127.0.0.1:' + location.port + '/dir/work.js')));
        out.push(await new Promise(function (go) {
          var i = new Image();
          i.onload = function () { go(i.naturalWidth); };
          i.onerror = function () { go('broken'); };
          i.src = '/go?to=/dot.svg';
        }));
        return out.join(' ');`),
      '/sw.js': REDIRECTS,
      '/dir/work.js': 'postMessage(location.pathname);',
      '/dot.svg': [
        'image/svg+xml',
        '<svg xmlns="http://www.w3.org/2000/svg" width="7" height="7"/>',
      ],
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  t.after(() => keeper.dispose());
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/'), network, keeper, {}, false);
  assert.equal(await page.text('out'), '/dir/work.js error 7');
});

test("a frame's document is the one client its workers were told it makes, across the redirects of its way", async (t) => {
  // WPT's navigation-redirect: each hop was told another, and what landed
  // out of scope was none of them
  const site = await serve(
    {
      '/': controlled(`
        await new Promise(function (go) {
          var f = document.createElement('iframe');
          f.onload = go; f.src = '/go?to=/made.txt'; document.body.append(f);
        });
        var ids = (await (await fetch('/heard')).text()).split(' ').filter(function (s) { return s.includes(':'); });
        return ids.map(function (s) { return s.split(':')[0]; }).join() + ' ' +
          (new Set(ids.map(function (s) { return s.split(':')[1]; })).size);`),
      '/sw.js': REDIRECTS,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  t.after(() => keeper.dispose());
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  const page = await show(site.url('/'), network, keeper, {}, false);
  assert.equal(await page.text('out'), '/go,/made.txt 1');
});

test('a one-off sync is told to its worker, and a periodic sync and a background fetch are refused as a browser refuses them', async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p><script>
        (async () => {
          const out = [];
          const said = (p) => p.then((v) => JSON.stringify(v), (e) => e.name);
          const heard = new Promise((go) => {
            navigator.serviceWorker.onmessage = (e) => go(e.data);
          });
          const r = await navigator.serviceWorker.ready;
          out.push(r.sync instanceof SyncManager && r.sync === r.sync);
          out.push(await said(r.sync.register('outbox')));
          out.push(await heard);
          for (;;) {
            const tags = await r.sync.getTags();
            if (!tags.length) break;
            await new Promise((go) => setTimeout(go, 5));
          }
          out.push(await said(r.periodicSync.register('news', { minInterval: 1 })));
          out.push(await said(r.periodicSync.register('news', { minInterval: -1 })));
          out.push(await said(r.periodicSync.unregister('news')));
          out.push(await said(r.backgroundFetch.fetch('id', ['/made'])));
          out.push(await said(r.backgroundFetch.fetch('id', [])));
          out.push(await said(r.backgroundFetch.getIds()));
          out.push(await said(r.backgroundFetch.get('')));
          const none = await navigator.serviceWorker.register('/slow.js', { scope: '/slow/' });
          out.push(await said(none.sync.register('early')));
          out.push(await said(none.periodicSync.register('early')));
          out.push(await said(none.backgroundFetch.fetch('id', '/made')));
          document.getElementById('out').textContent = out.join(' ');
        })();
      </script>`,
      '/slow.js': `oninstall = (e) => e.waitUntil(new Promise(() => {}));`,
      '/sw.js': `onsync = (e) => {
        e.waitUntil(clients.matchAll({ includeUncontrolled: true }).then((all) => {
          for (const c of all) c.postMessage([e.tag, e.lastChance, e instanceof SyncEvent, e.isTrusted].join('-'));
        }));
      };`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  // one of its workers never ends its install, which holds its thread
  t.after(() => keeper.dispose());
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    'true  outbox-false-true-true NotAllowedError TypeError  NotAllowedError TypeError [] TypeError InvalidStateError InvalidStateError TypeError',
  );
});

test("a registration's index keeps what its site says can be read offline, and refuses what is not in its scope", async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p><script>
        (async () => {
          const out = [];
          const said = (p) => p.then((v) => JSON.stringify(v), (e) => e.name);
          const r = await navigator.serviceWorker.ready;
          const entry = (more) => ({ id: 'a', title: 't', description: 'd', url: '/read', ...more });
          out.push(r.index instanceof ContentIndex && r.index === r.index);
          out.push(await said(r.index.add(entry({ category: 'poem' }))));
          out.push(await said(r.index.add(entry({ title: '' }))));
          out.push(await said(r.index.add(entry({ icons: [{ src: 'file:///a.png' }] }))));
          out.push(await said(r.index.add(entry({ url: 'https://elsewhere.test/' }))));
          out.push(await said(r.index.getAll()));
          await r.index.add(entry({ title: 'first' }));
          await r.index.add(entry({ category: 'article', icons: [{ src: '/a.png' }] }));
          await r.index.add(entry({ id: 'b' }));
          await r.index.delete('b');
          await r.index.delete('nobody');
          const [only, ...rest] = await r.index.getAll();
          out.push(rest.length, only.id, only.title, only.category, only.url, JSON.stringify(only.icons));
          document.getElementById('out').textContent = out.join(' ');
        })();
      </script>`,
      '/sw.js': `onfetch = () => {};`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  t.after(() => keeper.dispose());
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(
    await page.text('out'),
    'true TypeError TypeError TypeError TypeError [] 0 a t article /read [{"src":"/a.png"}]',
  );
});

test('a sync whose work failed is told again as it is asked for again', async (t) => {
  const site = await serve(
    {
      '/register': REGISTER,
      '/page': `<!doctype html><p id="out"></p><script>
        (async () => {
          const heard = [];
          navigator.serviceWorker.onmessage = (e) => heard.push(e.data);
          const until = async (n) => {
            while (heard.length < n) await new Promise((go) => setTimeout(go, 5));
          };
          const r = await navigator.serviceWorker.ready;
          await r.sync.register('outbox');
          await until(1);
          await new Promise((go) => setTimeout(go, 50));
          const kept = await r.sync.getTags();
          await r.sync.register('outbox');
          await until(2);
          document.getElementById('out').textContent = [kept, heard].join(' ');
        })();
      </script>`,
      '/sw.js': `let n = 0;
      onsync = (e) => e.waitUntil(clients.matchAll({ includeUncontrolled: true }).then((all) => {
        n += 1;
        for (const c of all) c.postMessage(n);
        if (n === 1) throw new Error('offline');
      }));`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const page = await show(site.url('/page'), network, keeper);
  assert.equal(await page.text('out'), 'outbox 1,2');
});

test("a worker's answer to a quirks-mode document's own stylesheet is one whatever its type", async (t) => {
  // WPT's fetch-request-css-base-url, `new Response(text)`
  const body = `<link rel="stylesheet" href="/sheet.css"><p id="out"></p><script>
    onload = function () { var out = document.getElementById('out'); out.textContent = getComputedStyle(out).color; };
    </script>`;
  const site = await serve(
    {
      '/register': REGISTER,
      '/quirks': body,
      '/standard': `<!doctype html>${body}`,
      '/sw.js': `self.addEventListener('fetch', function (e) {
        if (new URL(e.request.url).pathname === '/sheet.css') {
          e.respondWith(new Response('p { color: rgb(1, 2, 3) }'));
        }
      });`,
    },
    t,
  );
  const keeper = new HtmlServiceWorkers();
  const network = new HtmlNetwork({ serviceWorkers: keeper });
  await installed(site, keeper, network);
  const quirks = await show(site.url('/quirks'), network, keeper, {}, false);
  assert.equal(await quirks.text('out'), 'rgb(1, 2, 3)');
  const standard = await show(
    site.url('/standard'),
    network,
    keeper,
    {},
    false,
  );
  assert.notEqual(await standard.text('out'), 'rgb(1, 2, 3)');
});
