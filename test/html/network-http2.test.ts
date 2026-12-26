// HTTP/2 for `HtmlNetwork` (`src/html/undici.ts`), on the loopback: a
// `node:http2` server that also speaks HTTP/1.1, a certificate made for the
// run and trusted for it, and the network's requests over https. What WPT's
// `request-upload.h2` holds of a page, this holds of the network: the
// request goes over HTTP/2 where undici is installed, a page's stream is
// sent as it is, an empty body ends its request, and `http2: false` keeps
// to HTTP/1.1. And what WPT's `websockets/*?wpt_flags=h2` hold of a page's
// sockets: a `wss:` socket is an extended CONNECT (RFC 8441) where the
// server takes one, HTTP/1.1 where it does not, and a refused one fails.
//
// Skipped where the run cannot make a certificate (no `openssl`), cannot
// trust one (`tls.setDefaultCACertificates`, Node 22.19 and 24.5), or has
// no undici, the optional peer, or runs on Bun, which loads none of it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttpsServer } from 'node:https';
import { createSecureServer } from 'node:http2';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test as nodeTest } from 'node:test';
import tls from 'node:tls';

import { CookieJar } from '../../src/html/cookies.js';
import { HtmlNetwork, earlyHintsOf } from '../../src/html/network.js';
import type { ResourceClock } from '../../src/html/resource-timing.js';
import type { WebSocketConnectionLike } from '../../src/html/socket.js';
import {
  fixedVersion,
  loadHttp2Fetch,
  loadHttp2WebSocket,
  socketsVersion,
} from '../../src/html/undici.js';
import { wssServer } from '../ws-server.js';
import type { ServerHandlers, WsServer } from '../ws-server.js';

/** A key and a certificate for localhost, good for ten days. */
function certificate(): { key: string; cert: string } | null {
  const dir = mkdtempSync(join(tmpdir(), 'h2-cert-'));
  try {
    const made = spawnSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        '-nodes',
        '-keyout',
        join(dir, 'key.pem'),
        '-out',
        join(dir, 'cert.pem'),
        '-days',
        '10',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=DNS:localhost,IP:127.0.0.1',
      ],
      { stdio: 'ignore' },
    );
    if (made.status !== 0) return null;
    return {
      key: readFileSync(join(dir, 'key.pem'), 'utf8'),
      cert: readFileSync(join(dir, 'cert.pem'), 'utf8'),
    };
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const trusting = tls as typeof tls & {
  setDefaultCACertificates?(certs: string[]): void;
  getCACertificates?(kind: string): string[];
};
const canTrust =
  typeof trusting.setDefaultCACertificates === 'function' &&
  typeof trusting.getCACertificates === 'function';
const http2 = await loadHttp2Fetch();
const certs = canTrust && http2 ? certificate() : null;
const test = certs ? nodeTest : nodeTest.skip;
/** Where undici's `WebSocket` stands in for the runtime's: undici 8.11.2 or
 *  later, on a runtime with a `WebSocket` of its own. */
const socketTest =
  certs && (await loadHttp2WebSocket()) ? nodeTest : nodeTest.skip;

nodeTest(
  'an undici before 8.3.0, which leaves a request with an empty body open over HTTP/2, is not used',
  () => {
    for (const version of ['7.30.1', '8.0.0', '8.2.0', '', undefined, 'x']) {
      assert.equal(fixedVersion(version), false, String(version));
    }
    for (const version of ['8.3.0', '8.12.3', '9.0.0', '10.1.0-rc.1']) {
      assert.equal(fixedVersion(version), true, version);
    }
  },
);

nodeTest(
  "an undici before 8.11.2, whose refused extended CONNECT hung or was left open, carries no page's socket",
  () => {
    for (const version of ['7.30.2', '8.3.0', '8.10.2', '8.11.1', '', null]) {
      assert.equal(socketsVersion(version), false, String(version));
    }
    for (const version of ['8.11.2', '8.12.0', '8.13.1', '9.0.0']) {
      assert.equal(socketsVersion(version), true, version);
    }
  },
);

nodeTest(
  'a navigation keeps its first 103, which a redirect to another origin drops and after which none is read',
  () => {
    const hint = (n: number): [string, string][] => [
      ['link', `<${n}.js>; rel=preload; as=script`],
    ];
    const hop = (url: string, earlyHints?: [string, string][]) => ({
      url,
      sent: 0,
      ...(earlyHints && { earlyHints }),
    });
    const a = 'https://a.test';
    assert.equal(earlyHintsOf([hop(`${a}/`)]), null);
    assert.deepEqual(earlyHintsOf([hop(`${a}/`, hint(1))]), hint(1));
    // a same-origin redirect: the first stands, the second is not read
    assert.deepEqual(
      earlyHintsOf([hop(`${a}/r`, hint(1)), hop(`${a}/`, hint(2))]),
      hint(1),
    );
    // to another origin: what came before goes, and what comes after counts
    assert.deepEqual(
      earlyHintsOf([hop(`${a}/r`, hint(1)), hop('https://b.test/', hint(2))]),
      hint(2),
    );
    assert.equal(
      earlyHintsOf([hop(`${a}/r`, hint(1)), hop('https://b.test/')]),
      null,
    );
  },
);

/** A server that answers each request with the HTTP version it came in,
 *  and echoes its body; and the URL it is at, its certificate trusted for
 *  the test. */
async function serve(t: { after(fn: () => void): void }): Promise<string> {
  const server = createSecureServer(
    { ...certs!, allowHTTP1: true },
    (req, res) => {
      const parts: Buffer[] = [];
      req.on('data', (part: Buffer) => parts.push(part));
      req.on('end', () => {
        res.writeHead(200, {
          'content-type': 'text/plain',
          'x-version': req.httpVersion,
        });
        res.end(Buffer.concat(parts));
      });
    },
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const roots = trusting.getCACertificates!('default');
  trusting.setDefaultCACertificates!([...roots, certs!.cert]);
  t.after(() => {
    trusting.setDefaultCACertificates!(roots);
    server.close();
  });
  return `https://localhost:${(server.address() as AddressInfo).port}`;
}

const send = (
  network: HtmlNetwork,
  url: string,
  init: { method: string; body?: string; streamedBody?: boolean },
) =>
  network.request(
    { url, headers: [], body: null, ...init },
    `${new URL(url).origin}/`,
    new AbortController().signal,
  );

const versionOf = (response: { headers: [string, string][] }) =>
  response.headers.find(([name]) => name === 'x-version')?.[1];

test('a request over https goes over HTTP/2 where the server takes it', async (t) => {
  const base = await serve(t);
  const network = new HtmlNetwork();
  const got = await send(network, `${base}/`, { method: 'GET' });
  assert.equal(got.status, 200);
  assert.equal(versionOf(got), '2.0');
  const html = await network.html(`${base}/page`);
  assert.ok(html, 'a document comes over it too');
});

test("a document's Early Hints, a 103 over HTTP/2 which a fetch goes past, are kept with it", async (t) => {
  const server = createSecureServer({ ...certs! }, (req, res) => {
    if (req.url === '/hinted') {
      res.writeEarlyHints({ link: '</a.js>; rel=preload; as=script' });
      res.writeEarlyHints({ link: '</b.js>; rel=preload; as=script' });
    }
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><p>hi');
    }, 20);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const roots = trusting.getCACertificates!('default');
  trusting.setDefaultCACertificates!([...roots, certs!.cert]);
  t.after(() => {
    trusting.setDefaultCACertificates!(roots);
    server.close();
  });
  const base = `https://localhost:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork();
  const hinted = await network.html(`${base}/hinted`);
  assert.equal(hinted.status, 200);
  assert.deepEqual(
    hinted.earlyHints?.filter(([name]) => name === 'link'),
    [['link', '</a.js>; rel=preload; as=script']],
  );
  const hop = hinted.timing!.hops.at(-1)!;
  assert.ok(hop.interimAt! <= hop.answered!, 'the 103 came first');
  const plain = await network.html(`${base}/plain`);
  assert.equal(plain.earlyHints, undefined);
});

test('what a 103 preloads is asked for as it arrives, by a server that holds its document until it was, and is what the document takes', async (t) => {
  const asked: string[] = [];
  const held: (() => void)[] = [];
  const server = createSecureServer({ ...certs! }, (req, res) => {
    asked.push(req.url!);
    if (req.url === '/page' || req.url === '/policed') {
      res.writeEarlyHints({
        // each its own, as Node takes them, and one header on the wire
        link: [
          '</a.js>; rel=preload; as=script',
          '</b.css>; rel=preload; as=style; media=print',
          '</c>; rel=preload',
        ],
        ...(req.url === '/policed' && {
          'content-security-policy': "script-src 'none'",
        }),
      });
      const answer = () => {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<!doctype html><p>hi');
      };
      if (req.url === '/page') held.push(answer);
      else setTimeout(answer, 50);
      return;
    }
    // nothing of it may be kept, so only the preload itself can answer
    res.writeHead(200, {
      'content-type': 'text/javascript',
      'cache-control': 'no-store',
    });
    res.end('1');
    for (const answer of held.splice(0)) answer();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const roots = trusting.getCACertificates!('default');
  trusting.setDefaultCACertificates!([...roots, certs!.cert]);
  t.after(() => {
    trusting.setDefaultCACertificates!(roots);
    server.close();
  });
  const base = `https://localhost:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork();
  const page = await network.html(`${base}/page`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(page.status, 200, 'the document came once its script had');
  assert.deepEqual(asked, ['/page', '/a.js'], 'only what it is sure to want');
  const timing: ResourceClock = { start: performance.now(), hops: [] };
  const taken = await network.load(
    `${base}/a.js`,
    'script',
    page.url,
    undefined,
    undefined,
    undefined,
    { timing },
  );
  assert.ok('fetched' in taken, 'the document has what was fetched');
  assert.deepEqual(asked, ['/page', '/a.js'], 'in one request');
  assert.equal(timing.hops.length, 1, 'which its entry tells of');
  await network.load(`${base}/a.js`, 'script', page.url);
  assert.equal(asked.length, 3, 'and once: the next asks again');

  // one the 103 says a policy for waits for the document, which holds it to it
  await network.html(`${base}/policed`);
  assert.deepEqual(asked.slice(3), ['/policed']);
});

test("a page's stream is sent as it is over HTTP/2, and an empty one ends its request", async (t) => {
  const base = await serve(t);
  const network = new HtmlNetwork();
  const full = await send(network, `${base}/echo`, {
    method: 'POST',
    body: 'Test',
    streamedBody: true,
  });
  assert.equal(new TextDecoder().decode(full.bytes), 'Test');
  assert.equal(versionOf(full), '2.0');
  // undici's fetch over HTTP/2 left a request whose body it knew was empty
  // open before 8.3.0, and the server waited for the rest of it for good
  for (const streamedBody of [true, false]) {
    const empty = await send(network, `${base}/echo`, {
      method: 'POST',
      body: '',
      streamedBody,
    });
    assert.equal(empty.status, 200, `streamed: ${streamedBody}`);
    assert.equal(empty.bytes.length, 0);
    assert.equal(versionOf(empty), '2.0');
  }
});

test("a network made with http2: false leaves the request to the runtime's own fetch", async (t) => {
  const base = await serve(t);
  const network = new HtmlNetwork({ http2: false });
  const got = await send(network, `${base}/`, { method: 'GET' });
  // HTTP/1.1, unless the runtime's fetch offers HTTP/2 itself, as Node 26's
  // does
  const own = await fetch(`${base}/`);
  assert.equal(versionOf(got), own.headers.get('x-version'));
});

/** `wssServer` with the test's certificate, trusted for the test, which
 *  echoes text and binary, and stops after it. */
async function sockets(
  t: { after(fn: () => Promise<void> | void): void },
  extendedConnect: boolean,
  handlers: ServerHandlers = {},
): Promise<WsServer & { origin: string }> {
  const server = await wssServer(
    {
      text: (socket, text) => socket.sendText(`echo:${text}`),
      binary: (socket, bytes) =>
        socket.sendBinary(new Uint8Array([...bytes].reverse())),
      ...handlers,
    },
    { ...certs!, extendedConnect },
  );
  const roots = trusting.getCACertificates!('default');
  trusting.setDefaultCACertificates!([...roots, certs!.cert]);
  t.after(async () => {
    trusting.setDefaultCACertificates!(roots);
    await server.stop();
  });
  // onto the server itself, whose `connections` is a getter a copy would read
  // once
  return Object.assign(server, { origin: `https://localhost:${server.port}` });
}

/** A socket opened through `network`'s seam for a page at `origin`: what it
 *  heard, in order, and a wait for a line that starts with a prefix. */
function open(
  network: HtmlNetwork,
  origin: string,
  path: string,
  protocols: string[] = [],
): {
  heard: string[];
  socket: WebSocketConnectionLike;
  until(prefix: string): Promise<string>;
} {
  const heard: string[] = [];
  const socket = network.webSockets(`${origin}/page.html`).connect(
    { url: `${origin.replace(/^https/, 'wss')}${path}`, origin, protocols },
    {
      open: (info) => void heard.push(`open ${info.protocol}`),
      message: (data) =>
        void heard.push(
          typeof data === 'string'
            ? `text ${data}`
            : `binary ${data.join('.')}`,
        ),
      failed: () => void heard.push('failed'),
      closed: (code, reason, clean) =>
        void heard.push(`closed ${code} ${reason} ${clean}`),
    },
  );
  return {
    heard,
    socket,
    async until(prefix) {
      const end = Date.now() + 5000;
      const found = () => heard.find((l) => l.startsWith(prefix));
      while (!found() && Date.now() < end) {
        await new Promise((r) => setTimeout(r, 10));
      }
      const line = found();
      assert.ok(line, `no "${prefix}" in: ${heard.join(', ')}`);
      return line;
    },
  };
}

socketTest(
  "a page's wss: socket is an extended CONNECT over HTTP/2 where the server takes one, its handshake carrying Origin, User-Agent and cookies",
  async (t) => {
    const server = await sockets(t, true, {
      handshake: () => ({
        protocol: 'chat',
        headers: [['Set-Cookie', 'fromws=1; Path=/']],
      }),
    });
    const jar = new CookieJar();
    jar.store(`${server.origin}/`, ['sid=abc; Path=/'], {
      http: true,
      sameSite: true,
    });
    const network = new HtmlNetwork({ cookies: jar, userAgent: 'TestAgent/1' });
    const ws = open(network, server.origin, '/chat', ['chat', 'other']);
    assert.equal(await ws.until('open'), 'open chat');
    ws.socket.send('hi');
    ws.socket.send(new Uint8Array([1, 2, 3]));
    await ws.until('binary');
    ws.socket.close(1000, 'bye');
    await ws.until('closed');
    assert.deepEqual(ws.heard, [
      'open chat',
      'text echo:hi',
      'binary 3.2.1',
      'closed 1000 bye true',
    ]);
    const [shake] = server.handshakes;
    assert.equal(shake.http, '2');
    assert.equal(shake.path, '/chat');
    assert.equal(shake.headers.origin, server.origin);
    assert.equal(shake.headers['user-agent'], 'TestAgent/1');
    assert.equal(shake.headers.cookie, 'sid=abc');
    assert.equal(shake.headers['sec-websocket-protocol'], 'chat, other');
    // what the 200 set is kept, as a 101's is
    assert.match(
      jar.header(`${server.origin}/`, { http: true, sameSite: true }) ?? '',
      /fromws=1/,
    );
  },
);

socketTest(
  "each socket has an HTTP/2 connection of its own, as over HTTP/1.1, and not the page's",
  async (t) => {
    // one connection's flow-control window is every stream's on it, so a
    // socket on the page's would hold its requests back, and a server that
    // never gives the window back — WPT's — stops all of them at 64 KB
    const server = await sockets(t, true);
    const network = new HtmlNetwork();
    await send(network, `${server.origin}/`, { method: 'GET' });
    assert.equal(server.connections, 1);
    const a = open(network, server.origin, '/a');
    await a.until('open');
    const b = open(network, server.origin, '/b');
    await b.until('open');
    assert.equal(server.connections, 3);
    for (const ws of [a, b]) {
      ws.socket.send(new Uint8Array(20000));
      await ws.until('binary');
      ws.socket.close(1000, '');
      await ws.until('closed');
    }
    assert.deepEqual(
      server.handshakes.map((s) => s.http),
      ['2', '2'],
    );
  },
);

socketTest(
  'and over HTTP/1.1 where the HTTP/2 server takes no extended CONNECT',
  async (t) => {
    const server = await sockets(t, false);
    const ws = open(new HtmlNetwork(), server.origin, '/echo');
    await ws.until('open');
    ws.socket.send('hi');
    await ws.until('text');
    ws.socket.close(1000, '');
    await ws.until('closed');
    assert.deepEqual(ws.heard, ['open ', 'text echo:hi', 'closed 1000  true']);
    assert.deepEqual(
      server.handshakes.map((s) => s.http),
      ['1.1'],
    );
  },
);

socketTest(
  'an extended CONNECT the server refuses fails the socket, and does not leave it opening',
  async (t) => {
    const server = await sockets(t, true, { handshake: () => false });
    const ws = open(new HtmlNetwork(), server.origin, '/refused');
    await ws.until('failed');
    // what is told after a failure is nothing
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(ws.heard, ['failed']);
    assert.deepEqual(
      server.handshakes.map((s) => s.http),
      ['2'],
    );
  },
);

socketTest(
  "a network made with http2: false leaves a page's sockets to the runtime's own WebSocket",
  async (t) => {
    const server = await sockets(t, true);
    const url = `${server.origin.replace(/^https/, 'wss')}/own`;
    // what the runtime's own speaks: HTTP/1.1, unless it offers HTTP/2
    // itself, as an undici 8 in a runtime would
    await new Promise<void>((resolve) => {
      const own = new WebSocket(url);
      own.onopen = () => own.close();
      own.onclose = () => resolve();
    });
    const ws = open(new HtmlNetwork({ http2: false }), server.origin, '/net');
    await ws.until('open');
    ws.socket.close(1000, '');
    await ws.until('closed');
    const [own, net] = server.handshakes;
    assert.equal(net.path, '/net');
    assert.equal(net.http, own.http);
  },
);

test('over https to a server that speaks HTTP/1.1 alone, a header name goes in the case the page gave it', async (t) => {
  // WPT's fetch/api/basic/request-headers-case.any.serviceworker: the fetch
  // that may speak HTTP/2 was handed lower-cased names, and spoke HTTP/1.1
  // to WPT's https server, which offers no HTTP/2, with them
  const server = createHttpsServer(certs!, (req, res) => {
    res.end(req.rawHeaders.filter((_, i) => i % 2 === 0).join(','));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const roots = trusting.getCACertificates!('default');
  trusting.setDefaultCACertificates!([...roots, certs!.cert]);
  t.after(() => {
    trusting.setDefaultCACertificates!(roots);
    server.close();
  });
  const url = `https://localhost:${(server.address() as AddressInfo).port}/`;
  const got = await new HtmlNetwork().request(
    {
      url,
      method: 'GET',
      headers: [['THIS-is-A-test', '1, 2']],
      body: null,
    },
    url,
    new AbortController().signal,
  );
  const names = new TextDecoder().decode(got.bytes).split(',');
  assert.ok(names.includes('THIS-is-A-test'), names.join(','));
});

test('over https, a request sends the Sec-Fetch-Mode it says, whichever protocol the server speaks', async (t) => {
  // WPT's fetch/metadata: the names a page gave go to the fetch that may
  // speak HTTP/2 as pairs, which `fetchModeOf` read as a record and found no
  // mode in, so the mode undici writes was taken out and none went
  const echo = (
    req: { headers: Record<string, unknown> },
    res: { end(body: string): void },
  ) => res.end(String(req.headers['sec-fetch-mode'] ?? ''));
  const h1 = createHttpsServer(certs!, echo);
  const h2 = createSecureServer({ ...certs!, allowHTTP1: true }, echo);
  for (const server of [h1, h2]) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  }
  const roots = trusting.getCACertificates!('default');
  trusting.setDefaultCACertificates!([...roots, certs!.cert]);
  t.after(() => {
    trusting.setDefaultCACertificates!(roots);
    h1.close();
    h2.close();
  });
  for (const server of [h1, h2]) {
    const url = `https://localhost:${(server.address() as AddressInfo).port}/`;
    const got = await new HtmlNetwork().request(
      { url, method: 'GET', headers: [], body: null, mode: 'cors' },
      url,
      new AbortController().signal,
    );
    assert.equal(new TextDecoder().decode(got.bytes), 'cors');
  }
});
