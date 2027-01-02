import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

import {
  canPlayMedia,
  mixedContent,
  HtmlNetwork,
  HTML_USER_AGENT,
  readDataUrl,
  resourceResult,
  stallClock,
  videoSource,
} from '../../src/html/network.js';
import { Element } from 'domhandler';
import { CookieJar } from '../../src/html/cookies.js';
import { memoryStorage } from '../../src/html/storage.js';
import { MemoryIndexedDB } from '../../src/html/scripts/idb-memory.js';
import { dispositionOf } from '../../src/html/download.js';
import type { HtmlNetworkActivity } from '../../src/html/network.js';
import { FRAME_MS, holdClock } from '../held-clock.js';

test('a body past the limit is a failed request, where it was handed on cut short', async (t) => {
  // vscode.dev's workbench came back as its first 16 MiB, a 200 with no
  // sign of it, and failed with `Unexpected end of input` at its last line
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    res.end('x'.repeat(req.url === '/large.js' ? 2049 : 2048));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({ resourceBytes: 2048 });
  const activity: HtmlNetworkActivity[] = [];
  t.after(network.observe((event) => activity.push(event)));

  const fits = await network.resource(`${base}/fits.js`, 'script', `${base}/`);
  assert.equal(fits?.bytes.length, 2048, 'a body at the limit is whole');
  assert.equal(
    await network.resource(`${base}/large.js`, 'script', `${base}/`),
    null,
    'a body past it is no body at all',
  );
  const failed = activity.find((event) => event.type === 'failed');
  assert.equal(failed?.type, 'failed', 'and its observers hear that it failed');
  await assert.rejects(
    network.request(
      { url: `${base}/large.js`, method: 'GET', headers: [], body: null },
      `${base}/`,
      new AbortController().signal,
    ),
    { code: 'ERR_FILE_TOO_BIG' },
    'as a page does that asks for all of it at once',
  );
});

test('a body a page reads as it arrives has no limit, since nothing here holds it', async (t) => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('x'.repeat(4096));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({ resourceBytes: 2048 });
  const response = await network.request(
    {
      url: `${base}/events`,
      method: 'GET',
      headers: [],
      body: null,
      stream: true,
    },
    `${base}/`,
    new AbortController().signal,
  );
  let read = 0;
  for await (const chunk of response.chunks!) read += chunk.length;
  assert.equal(read, 4096);
});

test('a secure page has none of its stylesheets or fonts over an insecure connection, and its images over a secure one', () => {
  // W3C Mixed Content: a stylesheet or a font is blockable, an image is
  // upgradeable. The Zen Garden's older designs import Google Fonts over
  // http from an https page, and Chrome draws them in their fallbacks
  const page = 'https://example.com/a/';
  assert.equal(
    mixedContent('http://fonts.example/css?family=X', 'stylesheet', page),
    null,
    'an insecure stylesheet is not asked for',
  );
  assert.equal(
    mixedContent('http://fonts.example/x.ttf', 'font', page),
    null,
    'nor an insecure font',
  );
  assert.equal(
    mixedContent('http://img.example/a.png', 'image', page),
    'https://img.example/a.png',
    'an insecure image is asked for over https',
  );
  assert.equal(
    mixedContent('https://fonts.example/x.ttf', 'font', page),
    'https://fonts.example/x.ttf',
    'a secure one as it is',
  );
  for (const local of [
    'http://localhost:8080/a.css',
    'http://127.0.0.1/a.css',
    'http://dev.localhost/a.css',
  ]) {
    assert.equal(
      mixedContent(local, 'stylesheet', page),
      local,
      `a loopback host is trustworthy: ${local}`,
    );
  }
  for (const insecure of ['http://example.com/', 'file:///tmp/a.html']) {
    assert.equal(
      mixedContent('http://fonts.example/css', 'stylesheet', insecure),
      'http://fonts.example/css',
      `an insecure page asks for what it names: ${insecure}`,
    );
  }
});

test("a data: URL is read as Fetch's data: URL processor reads it", () => {
  const text = (url: string) => {
    const read = readDataUrl(url);
    return read && new TextDecoder().decode(read.bytes);
  };
  // Zen Garden 215's robot: a space after the comma, which forgiving-base64
  // drops, and which Bun's fetch refused
  const svg = readDataUrl('data:image/svg+xml;base64, PHN2Zz48L3N2Zz4=');
  assert.equal(svg?.type, 'image/svg+xml');
  assert.equal(new TextDecoder().decode(svg?.bytes), '<svg></svg>');
  assert.equal(
    text('data:image/svg+xml;BASE64,PHN2Zz48%0AL3N2Zz4'),
    '<svg></svg>',
    'white space anywhere in it, and no padding',
  );
  assert.equal(
    readDataUrl('data:image/png;base64,PH$N'),
    null,
    'a body that is not base64 is none',
  );
  const html = readDataUrl(
    'data:text/html;charset=UTF-8,%3Cp%3Eh%C3%AF%3C/p%3E',
  );
  assert.equal(html?.type, 'text/html');
  assert.equal(html?.charset, 'utf-8');
  assert.equal(new TextDecoder().decode(html?.bytes), '<p>hï</p>');
  assert.equal(text('data:text/plain,a#b'), 'a', 'a fragment is no body');
  const plain = readDataUrl('data:,Hello');
  assert.deepEqual(
    [plain?.type, plain?.charset],
    ['text/plain', 'us-ascii'],
    'no type is text/plain in US-ASCII',
  );
  assert.equal(readDataUrl('data:;charset=utf-8,x')?.type, 'text/plain');
  assert.equal(readDataUrl('data:nonsense,x')?.type, 'text/plain');
  assert.equal(readDataUrl('data:text/plain'), null, 'no comma, no body');
  assert.equal(readDataUrl('https://example.com/,x'), null);
});

test('a window sent to a blob: URL is answered by what the document that sent it handed over, and by nothing else', async () => {
  const network = new HtmlNetwork({
    fetch: () => Promise.reject(new Error('asked the network')),
  });
  const url = 'blob:https://app.test/0b1c2d3e';
  const page = await network.html(url, {
    source: {
      origin: 'https://app.test',
      user: false,
      blob: {
        type: 'text/html;charset=utf-8',
        bytes: new TextEncoder().encode('<p>h\u00ef</p>'),
      },
    },
  });
  assert.equal(page.url, url);
  assert.equal(page.status, 200);
  assert.equal(page.type, 'text/html');
  assert.equal(page.source, '<p>h\u00ef</p>');
  // with nothing handed over, a blob: URL is none a network can open
  await assert.rejects(
    network.html(url, { source: { origin: 'https://app.test', user: false } }),
    /blob: scheme/,
  );
});

test('the network reads a data: URL itself, for a resource and a page', async () => {
  const network = new HtmlNetwork();
  const real = globalThis.fetch;
  globalThis.fetch = () => Promise.reject(new Error('asked the network'));
  try {
    const image = await network.resource(
      'data:image/svg+xml;base64, PHN2Zz48L3N2Zz4=',
      'image',
      'https://example.com/',
    );
    assert.equal(new TextDecoder().decode(image?.bytes), '<svg></svg>');
    const page = await network.document(
      'data:text/html,%3Cp%3Ehi',
      new AbortController().signal,
    );
    assert.equal(page.type, 'text/html');
    const chunks: Uint8Array[] = [];
    for await (const chunk of page.body) chunks.push(chunk);
    assert.equal(new TextDecoder().decode(chunks[0]), '<p>hi');
  } finally {
    globalThis.fetch = real;
  }
});

/** A response whose head came and whose body stopped partway: what a fetch
 *  sees when its timeout runs out while the body is still arriving. */
function cutShort(head: string): Response {
  let started = false;
  const body = new ReadableStream<Uint8Array>({
    // the first chunk, and the timeout at the read after it: a head asked
    // for and let go of is a 200 like any other
    pull(controller) {
      if (!started) {
        started = true;
        controller.enqueue(new TextEncoder().encode(head));
        return;
      }
      controller.error(
        new DOMException(
          'The operation was aborted due to timeout',
          'TimeoutError',
        ),
      );
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/css' },
  });
}

test('the network says why a resource came back as nothing: not asked for, answered, or never answered', async (t) => {
  const site = 'https://site.example';
  const page = `${site}/blog`;
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = String(input);
    if (url === `${site}/a.css`) {
      return new Response('a{}', {
        status: 200,
        headers: { 'content-type': 'text/css' },
      });
    }
    if (url === `${site}/gone.css`) return new Response('', { status: 404 });
    if (url === `${site}/busy.css`) return new Response('', { status: 503 });
    if (url === `${site}/cut.css`) return cutShort('a{');
    throw new TypeError('fetch failed', {
      cause: Object.assign(new Error(`getaddrinfo ENOTFOUND ${url}`), {
        code: 'ENOTFOUND',
      }),
    });
  });
  const network = new HtmlNetwork();
  const why = async (url: string, signal?: AbortSignal) => {
    const loaded = await network.load(url, 'stylesheet', page, signal);
    if ('fetched' in loaded) {
      return new TextDecoder().decode(loaded.fetched.bytes);
    }
    if ('status' in loaded) return loaded.status;
    return 'refused' in loaded ? 'refused' : 'failed';
  };
  assert.equal(await why(`${site}/a.css`), 'a{}');
  assert.equal(await why(`${site}/gone.css`), 404, 'a server that has none');
  assert.equal(await why(`${site}/busy.css`), 503, 'a server that is busy');
  assert.equal(
    await why(`${site}/cut.css`),
    'failed',
    'a 200 whose body never all came is no answer, not a file of no kind',
  );
  assert.equal(await why('https://nowhere.example/a.css'), 'failed');
  const gone = new AbortController();
  gone.abort();
  assert.equal(
    await why(`${site}/a2.css`, gone.signal),
    'failed',
    'nor is a request whose page went away before it was made',
  );
  for (const url of [
    'http://site.example/a.css',
    'file:///etc/passwd',
    'ftp://site.example/a.css',
    'data:text/css;base64,YS$b',
  ]) {
    assert.equal(await why(url), 'refused', `not asked for: ${url}`);
  }

  // and a page is told what it always was: the body, or nothing
  const browser = new HtmlNetwork();
  const text = async (url: string) => {
    const fetched = await browser.resource(url, 'stylesheet', page);
    return fetched && new TextDecoder().decode(fetched.bytes);
  };
  assert.equal(await text(`${site}/a.css`), 'a{}');
  for (const url of [
    `${site}/gone.css`,
    `${site}/busy.css`,
    `${site}/cut.css`,
    'https://nowhere.example/a.css',
    'http://site.example/a.css',
  ]) {
    assert.equal(await text(url), null, `nothing for ${url}`);
  }
});

test('a sheet a <style> imports that is none by its type is one with no rules, and a <link>’s is a failure', async (t) => {
  // WPT's style-load-after-mutate: the <style> hears `load`, as in Blink
  const page = 'https://app.example/';
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response('<p>', { headers: { 'content-type': 'text/html' } }),
  );
  const load = new HtmlNetwork().resources(page);
  const ask = (tag: string) =>
    load({
      kind: 'stylesheet',
      url: `${page}blank.html`,
      element: new Element(tag, {}),
    });
  assert.deepEqual(await ask('style'), { kind: 'stylesheet', text: '' });
  assert.equal(await ask('link'), null);
});

test('a sheet of its own origin a quirks-mode document asks for is a sheet whatever its type, and nosniff takes only text/css', () => {
  // HTML 4.2.4, "process the linked resource"; Fetch 3.5, nosniff; WPT's
  // link-style-error-quirks and fetch/nosniff/stylesheet
  const fetched = (
    type: string,
    url = 'https://x.test/a.css',
    nosniff = false,
    through?: string[],
  ) => ({
    url,
    status: 200,
    type,
    charset: null,
    bytes: new Uint8Array([60, 112, 62]),
    ...(nosniff && {
      headers: [['x-content-type-options', 'nosniff']] as [string, string][],
    }),
    ...(through && { through }),
  });
  const page = 'https://x.test/page.html';
  const sheet = (f: ReturnType<typeof fetched>, quirks: string | null) =>
    resourceResult(f, 'stylesheet', quirks)?.kind ?? null;
  assert.equal(sheet(fetched('text/plain'), null), null, 'no quirks');
  assert.equal(sheet(fetched('text/plain'), page), 'stylesheet', 'quirks');
  assert.equal(
    sheet(fetched('text/plain', 'https://y.test/a.css'), page),
    null,
    'of another origin',
  );
  assert.equal(
    sheet(fetched('text/plain', page, false, ['https://y.test/a.css']), page),
    null,
    'through another origin',
  );
  assert.equal(
    resourceResult(
      fetched('text/plain', page, false, ['https://y.test/a.css']),
      'stylesheet',
      page,
      false,
      false,
      true,
    )?.kind,
    'stylesheet',
    'through another origin, by CORS (link-style-quirks-crossorigin)',
  );
  // a type that is no MIME type is none, and nosniff takes only CSS
  assert.equal(sheet(fetched('oops'), null), 'stylesheet');
  assert.equal(sheet(fetched('', page, true), null), null);
  assert.equal(sheet(fetched('text/plain', page, true), page), null);
  assert.equal(sheet(fetched('text/css', page, true), null), 'stylesheet');
});

test("a sheet served as anything but CSS is no sheet, and a page where an <object>'s image was asked for is a document", () => {
  const fetched = (type: string) => ({
    url: 'https://x.test/a',
    status: 200,
    type,
    charset: null,
    bytes: new Uint8Array([60, 112, 62]),
  });
  // Acid3 links a page served as text/html, which must not style it
  assert.equal(resourceResult(fetched('text/html'), 'stylesheet'), null);
  assert.equal(
    resourceResult(fetched('text/css'), 'stylesheet')?.kind,
    'stylesheet',
  );
  assert.equal(
    resourceResult(fetched(''), 'stylesheet')?.kind,
    'stylesheet',
    'a server that names no type is believed',
  );
  // an `<object>` of a page shows it, and not what it holds
  assert.deepEqual(resourceResult(fetched('text/html'), 'image'), {
    kind: 'document',
  });
  assert.equal(resourceResult(fetched('image/png'), 'image')?.kind, 'image');
  assert.equal(
    resourceResult(fetched('application/octet-stream'), 'image')?.kind,
    'image',
    'an image a server mislabels is still read as one',
  );
  // and an `<img>`'s, or a style's, is sniffed whatever it says it is, a
  // page and XML among them (WPT's fetch/nosniff/image)
  const png = (type: string) => ({
    ...fetched(type),
    bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  });
  for (const type of ['text/html', 'application/xml', 'application/a+xml']) {
    assert.equal(
      resourceResult(png(type), 'image', null, true)?.kind,
      'image',
      type,
    );
  }
  // but markup is no image by its signature: a drawing is one under its
  // own type alone (WPT's fetch/corb/img-svg-labeled-as-dash)
  for (const type of ['text/html', 'application/dash+xml', '']) {
    assert.equal(resourceResult(fetched(type), 'image', null, true), null);
  }
  assert.equal(
    resourceResult(fetched('image/svg+xml'), 'image', null, true)?.kind,
    'image',
  );
});

test("a page's request hands its body on as it arrives where it asks to, and sends bytes as bytes", async () => {
  const page = 'https://site.example/app';
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let cancelled = 0;
  const sent: {
    url: string;
    body: unknown;
    headers: Record<string, string>;
  }[] = [];
  const network = new HtmlNetwork({
    fetch: async (url, init) => {
      sent.push({ url, body: init.body, headers: init.headers });
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          controller.enqueue(new TextEncoder().encode('one '));
          await held;
          controller.enqueue(new TextEncoder().encode('two'));
          controller.close();
        },
        cancel() {
          cancelled += 1;
        },
      });
      return new Response(body, { status: 200 });
    },
  });
  const fetch = network.fetcher(page);
  const signal = new AbortController().signal;
  const streamed = await fetch(
    {
      url: `${page}/s`,
      method: 'POST',
      headers: [['range', 'bytes=0-1']],
      body: '',
      bytes: new Uint8Array([0, 255]),
      stream: true,
    },
    signal,
  );
  assert.ok(streamed.chunks, 'a body to read as it arrives');
  assert.equal(streamed.body, '');
  assert.deepEqual([...(sent[0].body as Uint8Array)], [0, 255]);
  const it = streamed.chunks[Symbol.asyncIterator]();
  const first = await it.next();
  assert.equal(new TextDecoder().decode(first.value), 'one ');
  release();
  const second = await it.next();
  assert.equal(new TextDecoder().decode(second.value), 'two');
  assert.equal((await it.next()).done, true);

  // one let go unread lets its connection go
  const dropped = await fetch(
    { url: `${page}/d`, method: 'GET', headers: [], body: null, stream: true },
    signal,
  );
  await dropped.chunks![Symbol.asyncIterator]().return!();
  assert.equal(cancelled, 1);

  // and one that does not ask is answered whole, as before
  const whole = await fetch(
    { url: `${page}/w`, method: 'GET', headers: [], body: null },
    signal,
  );
  assert.equal(whole.chunks, undefined);
  assert.equal(whole.body, 'one two');
});

test("a page's stream body is sent once: a 421 is its answer, where Node's fetch sends bytes again on a new connection", async (t) => {
  // HTTP/2's 421 Misdirected Request asks for the request on another
  // connection, and Fetch has a browser send it again where the body has a
  // source to be sent from — and a stream has none: WPT's
  // fetch/api/basic/request-upload.h2.any.js
  const seen: string[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      seen.push(
        `${req.url} ${req.headers['content-length']} ${Buffer.concat(chunks)}`,
      );
      res.writeHead(421, { 'content-type': 'text/plain' });
      res.end(`sent ${seen.length}`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const fetch = new HtmlNetwork({ connectTimeout: null }).fetcher(
    `${origin}/page`,
  );
  const signal = new AbortController().signal;
  const post = (path: string, body: string, streamedBody: boolean) =>
    fetch(
      {
        url: `${origin}${path}`,
        method: 'POST',
        headers: [],
        body,
        ...(streamedBody ? { streamedBody } : {}),
      },
      signal,
    );

  const streamed = await post('/stream', 'Test', true);
  assert.deepEqual([streamed.status, streamed.body], [421, 'sent 1']);
  // with its length, as its bytes went
  assert.deepEqual(seen, ['/stream 4 Test']);
  seen.length = 0;
  const empty = await post('/empty', '', true);
  assert.equal(empty.status, 421);
  assert.deepEqual(seen, ['/empty 0 ']);

  // the same bytes from a string are sent again, as Fetch lets them be
  seen.length = 0;
  const replayed = await post('/string', 'Test', false);
  assert.deepEqual([replayed.status, replayed.body], [421, 'sent 2']);
  assert.deepEqual(seen, ['/string 4 Test', '/string 4 Test']);
});

/** A site that logs in by cookie, as most do: a form POSTed to `/login`
 *  answers a 303 that sets the session, `/home` says whose it is, and every
 *  request is noted with the cookies it carried. */
async function cookieSite(t: { after(fn: () => void): void }) {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    seen.push(`${req.method} ${url.pathname} ${req.headers.cookie ?? '-'}`);
    if (url.pathname === '/login') {
      res.writeHead(303, {
        location: '/home',
        'set-cookie': [
          'session=alice; Path=/; HttpOnly; SameSite=Lax',
          'theme=dark; Path=/; Expires=Wed, 21 Oct 2037 07:28:00 GMT',
        ],
      });
      res.end();
      return;
    }
    if (url.pathname === '/hop') {
      res.writeHead(302, {
        location: url.searchParams.get('to') ?? '/home',
        'set-cookie': 'hopped=1; Path=/',
      });
      res.end();
      return;
    }
    if (url.pathname === '/loop') {
      res.writeHead(302, { location: '/loop' });
      res.end();
      return;
    }
    const who = /session=(\w+)/.exec(req.headers.cookie ?? '')?.[1];
    res.writeHead(200, {
      'content-type': 'text/plain',
      'access-control-allow-origin': req.headers.origin ?? '*',
      'access-control-allow-credentials': 'true',
    });
    res.end(who ? `hello ${who}` : 'who are you?');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    seen,
  };
}

async function readText(body: AsyncIterable<Uint8Array>): Promise<string> {
  let text = '';
  for await (const chunk of body) text += Buffer.from(chunk).toString();
  return text;
}

test('with a jar, a login’s cookies are kept from its redirect and sent on every request after', async (t) => {
  const { origin, seen } = await cookieSite(t);
  const jar = new CookieJar();
  const network = new HtmlNetwork({ connectTimeout: null, cookies: jar });
  const signal = new AbortController().signal;
  const home = await network.document(`${origin}/login`, signal, {
    body: 'user=alice',
    contentType: 'application/x-www-form-urlencoded',
    from: `${origin}/form`,
  });
  assert.equal(home.url, `${origin}/home`, 'the 303 is followed');
  assert.equal(home.redirected, true);
  assert.equal(await readText(home.body), 'hello alice');
  assert.deepEqual(seen, [
    'POST /login -',
    // the session set on the 303 goes with the GET it turned into
    'GET /home session=alice; theme=dark',
  ]);
  // a subresource, and a page's own fetch, carry it too
  seen.length = 0;
  const image = await network.load(
    `${origin}/a.png`,
    'image',
    `${origin}/home`,
  );
  assert.ok('fetched' in image);
  const fetched = await network.fetcher(`${origin}/home`)(
    { url: `${origin}/api`, method: 'GET', headers: [], body: null },
    signal,
  );
  assert.equal(fetched.body, 'hello alice');
  assert.deepEqual(seen, [
    'GET /a.png session=alice; theme=dark',
    'GET /api session=alice; theme=dark',
  ]);
  assert.equal(network.cookies, jar);
});

test('a request of sameSiteCookies: none carries no Lax or Strict cookie to its own site, and is set none there', async (t) => {
  // HTML's `WorkerOptions` `sameSiteCookies` (WPT's workers/same-site-cookies)
  const { origin, seen } = await cookieSite(t);
  const jar = new CookieJar();
  const network = new HtmlNetwork({ connectTimeout: null, cookies: jar });
  const signal = new AbortController().signal;
  const fetch = network.fetcher(`${origin}/page`);
  const get = (path: string, sameSiteCookies?: 'none') =>
    fetch(
      {
        url: `${origin}${path}`,
        method: 'GET',
        headers: [],
        body: null,
        credentials: 'include',
        ...(sameSiteCookies && { sameSiteCookies }),
      },
      signal,
    );
  await get('/login', 'none');
  assert.ok(
    !seen.some((line) => line.includes('session=')),
    'a Lax cookie is not set',
  );
  await get('/login');
  seen.length = 0;
  await get('/api');
  await get('/api', 'none');
  assert.match(seen[0], /session=alice/);
  assert.doesNotMatch(seen[1], /session=/);
});

test("a credentialless document's no-cors request of another origin carries no cookies, and one of its own does", async (t) => {
  // HTML 7.1.4, Fetch's "Cross-Origin-Embedder-Policy allows credentials":
  // the page is another port of the cookies' host, so another origin of
  // the same site, which would carry them (WPT's credentialless/image)
  const { origin, seen } = await cookieSite(t);
  const jar = new CookieJar();
  const network = new HtmlNetwork({ connectTimeout: null, cookies: jar });
  const signal = new AbortController().signal;
  await readText(
    (
      await network.document(`${origin}/login`, signal, {
        body: 'user=alice',
        contentType: 'application/x-www-form-urlencoded',
        from: `${origin}/form`,
      })
    ).body,
  );
  const page = 'http://127.0.0.1:1/page';
  const resources = network.resources(page);
  seen.length = 0;
  for (const [name, credentialless] of [
    ['plain', false],
    ['credentialless', true],
  ] as const) {
    await resources({
      url: `${origin}/${name}.png`,
      kind: 'image',
      element: new Element('img', {}),
      ...(credentialless && { credentialless: true }),
    });
  }
  assert.deepEqual(seen, [
    'GET /plain.png session=alice; theme=dark',
    'GET /credentialless.png -',
  ]);
});

test("a request with its page's credentials alone carries none once it has left the page's origin, though it comes back", async (t) => {
  // Fetch 4.1: its response tainting stays opaque (WPT's
  // credentialless/redirect)
  const { origin, seen } = await cookieSite(t);
  const other = await cookieSite(t);
  const jar = new CookieJar();
  const network = new HtmlNetwork({ connectTimeout: null, cookies: jar });
  const signal = new AbortController().signal;
  await readText((await network.document(`${origin}/login`, signal)).body);
  const resources = network.resources(`${origin}/page`);
  seen.length = 0;
  for (const url of [
    `${origin}/hop?to=/stayed.png`,
    `${other.origin}/hop?to=${origin}/back.png`,
  ]) {
    await resources({
      url,
      kind: 'image',
      element: new Element('img', {}),
      credentialless: true,
    });
  }
  assert.deepEqual(seen, [
    'GET /hop session=alice; theme=dark',
    'GET /stayed.png session=alice; theme=dark; hopped=1',
    'GET /back.png -',
  ]);
});

test('a page’s fetch carries cookies as its credentials mode says, and a redirect’s Set-Cookie is kept', async (t) => {
  const { origin, seen } = await cookieSite(t);
  const jar = new CookieJar();
  const network = new HtmlNetwork({ connectTimeout: null, cookies: jar });
  const signal = new AbortController().signal;
  await readText(
    (await network.document(`${origin}/hop?to=/home`, signal)).body,
  );
  assert.deepEqual(seen, ['GET /hop -', 'GET /home hopped=1']);
  seen.length = 0;
  const fetch = network.fetcher(`${origin}/page`);
  const ask = (credentials: 'omit' | 'same-origin' | 'include', page = fetch) =>
    page(
      {
        url: `${origin}/api`,
        method: 'GET',
        headers: [],
        body: null,
        credentials,
      },
      signal,
    );
  await ask('omit');
  await ask('same-origin');
  // from another origin's page: `same-origin` sends none, `include` all
  const other = network.fetcher('http://other.test/page');
  await ask('same-origin', other);
  await ask('include', other);
  assert.deepEqual(seen, [
    'GET /api -',
    'GET /api hopped=1',
    'GET /api -',
    'GET /api hopped=1',
  ]);
  // a page may not set its own Cookie header
  seen.length = 0;
  await fetch(
    {
      url: `${origin}/api`,
      method: 'GET',
      headers: [['cookie', 'forged=1']],
      body: null,
    },
    signal,
  );
  assert.deepEqual(seen, ['GET /api hopped=1']);
});

test("a response that clears its site's cookies forgets them, and keeps none it sets beside it", async (t) => {
  const server = createServer((req, res) => {
    if (req.url === '/set') {
      res.writeHead(200, { 'set-cookie': 'a=1', 'content-type': 'text/plain' });
    } else {
      res.writeHead(200, {
        'set-cookie': 'b=2',
        'clear-site-data': '"cookies"',
        'content-type': 'text/plain',
      });
    }
    res.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const jar = new CookieJar();
  const network = new HtmlNetwork({ connectTimeout: null, cookies: jar });
  await network.html(`${origin}/set`);
  assert.equal(jar.documentCookie(`${origin}/`, null), 'a=1');
  await network.html(`${origin}/clear`);
  assert.equal(jar.documentCookie(`${origin}/`, null), '');
});

test("a frame's request carries the frame's Origin and Referer, and its own origin's cookies, under the page's site", async (t) => {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/set') {
      res.writeHead(200, { 'set-cookie': 'id=1; Path=/' });
      res.end();
      return;
    }
    seen.push(
      [req.headers.origin, req.headers.referer, req.headers.cookie ?? '-'].join(
        ' ',
      ),
    );
    res.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({
    connectTimeout: null,
    cookies: new CookieJar(),
  });
  const signal = new AbortController().signal;
  await readText((await network.document(`${origin}/set`, signal)).body);
  // the page is another site's, and a frame on the server's origin is in it
  const fetch = network.fetcher('http://page.test/inbox');
  const ask = (client?: string, method = 'POST') =>
    fetch(
      {
        url: `${origin}/api`,
        method,
        headers: [],
        body: method === 'POST' ? '' : null,
        credentials: 'same-origin',
        ...(client ? { client } : {}),
      },
      signal,
    );
  await ask();
  await ask(`${origin}/frame?x=1#top`);
  // a GET of the frame's own origin has no `Origin` (Fetch 3.1), and one
  // of another origin's has the page's
  await ask(`${origin}/frame?x=1#top`, 'GET');
  await ask(undefined, 'GET');
  assert.deepEqual(seen, [
    'http://page.test http://page.test/ -',
    `${origin} ${origin}/frame?x=1 id=1`,
    ` ${origin}/frame?x=1 id=1`,
    'http://page.test http://page.test/ -',
  ]);
});

test("a cookie's name keeps the byte order mark it starts with, which a UTF-8 decoder takes off unless told to keep it", async () => {
  // WPT's cookiestore/encoding: `\uFEFFcookie=value` came to be `cookie`
  const jar = new CookieJar();
  const network = new HtmlNetwork({
    cookies: jar,
    fetch: async (url) => ({
      url,
      status: 200,
      statusText: 'OK',
      redirected: false,
      // the field as fetch hands it over, a byte a character
      headers: new Headers({
        'set-cookie':
          '\u00ef\u00bb\u00bfcookie=\u00ef\u00bb\u00bfvalue; Path=/',
      }),
      body: null,
    }),
  });
  await network.fetcher('https://app.example/')(
    {
      url: 'https://app.example/set',
      method: 'GET',
      headers: [],
      body: null,
      credentials: 'include',
    },
    new AbortController().signal,
  );
  assert.deepEqual(
    jar.all().map((c) => [c.name, c.value]),
    [['\uFEFFcookie', '\uFEFFvalue']],
  );
});

test("a request's site for cookies is the one it says, where its page is a top-level about:blank whose creator's it is", async () => {
  const jar = new CookieJar();
  jar.store(
    'https://app.example/',
    [
      'plain=1; Path=/',
      'lax=1; Path=/; SameSite=Lax',
      'strict=1; Path=/; SameSite=Strict',
    ],
    { http: true, sameSite: true, topLevel: true },
  );
  const seen: string[] = [];
  const network = new HtmlNetwork({
    cookies: jar,
    fetch: async (url, init) => {
      seen.push(init.headers.cookie ?? '-');
      return {
        url,
        status: 200,
        statusText: 'OK',
        redirected: false,
        headers: new Headers(),
        body: null,
      };
    },
  });
  const signal = new AbortController().signal;
  const ask = (site?: string) =>
    network.fetcher('about:blank')(
      {
        url: 'https://app.example/data',
        method: 'GET',
        headers: [],
        body: null,
        credentials: 'include',
        client: 'https://app.example/page',
        ...(site ? { site } : {}),
      },
      signal,
    );
  // the window's page is `about:blank`, of no site, and its host says its
  // creator's (`DomHost.top`)
  await ask();
  await ask('https://app.example/page');
  assert.deepEqual(seen, ['plain=1', 'plain=1; lax=1; strict=1']);
});

test("a frame's navigation sends and sets its own site's cookies, and another site's frame only those SameSite lets go with a nested navigation, at every hop after a cross-site one too", async () => {
  // what `_loadFrame` asks for a frame's document: a navigation, whose
  // credentials mode is `include` (Fetch 4.2), so the jar decides by
  // SameSite against the page's site (RFC 6265bis 5.8.3)
  const SET = [
    'plain=1; Path=/',
    'none=1; Path=/; SameSite=None; Secure',
    'lax=1; Path=/; SameSite=Lax',
    'strict=1; Path=/; SameSite=Strict',
  ];
  const run = async (jar: CookieJar) => {
    const seen: string[] = [];
    const network = new HtmlNetwork({
      cookies: jar,
      fetch: async (url, init) => {
        const at = new URL(url);
        // the cookies it was seeded with, and not those a response set
        const sent = (init.headers.cookie ?? '')
          .split('; ')
          .filter((c) => c && !c.startsWith('got-'))
          .join('; ');
        seen.push(`${at.host}${at.pathname} ${sent || '-'}`);
        const to = at.searchParams.get('to');
        return {
          url,
          status: to ? 302 : 200,
          statusText: to ? 'Found' : 'OK',
          redirected: false,
          headers: new Headers([
            ...(to ? [['location', to] as [string, string]] : []),
            // what the frame's response sets, each kind under a name of
            // its own
            ...SET.map((c): [string, string] => [
              'set-cookie',
              `got-${at.pathname.slice(1)}-${c}`,
            ]),
          ]),
          body: null,
        };
      },
    });
    jar.store('https://frames.example/', SET, {
      http: true,
      sameSite: true,
      topLevel: true,
    });
    const signal = new AbortController().signal;
    const frame = async (page: string, url: string) => {
      await network.fetcher(page)(
        {
          url,
          method: 'GET',
          headers: [],
          body: null,
          mode: 'navigate',
          credentials: 'include',
          destination: 'iframe',
        },
        signal,
      );
    };
    // a same-site frame of another origin
    await frame('https://app.frames.example/page', 'https://frames.example/a');
    // another site's frame
    await frame('https://page.example/inbox', 'https://frames.example/b');
    // a same-site frame sent home by way of another site
    await frame(
      'https://app.frames.example/page',
      'https://frames.example/c?to=' +
        encodeURIComponent(
          'https://other.example/d?to=https://frames.example/e',
        ),
    );
    const kept = jar
      .all()
      .map((c) => c.name)
      .filter((n) => n.startsWith('got-'))
      .sort();
    return { seen, kept };
  };
  const on = await run(new CookieJar());
  assert.deepEqual(on.seen, [
    'frames.example/a plain=1; none=1; lax=1; strict=1',
    'frames.example/b plain=1; none=1',
    'frames.example/c plain=1; none=1; lax=1; strict=1',
    'other.example/d -',
    // the hop after another site's is cross-site, whatever the page's site
    'frames.example/e plain=1; none=1',
  ]);
  assert.deepEqual(on.kept, [
    'got-a-lax',
    'got-a-none',
    'got-a-plain',
    'got-a-strict',
    'got-b-none',
    'got-b-plain',
    'got-c-lax',
    'got-c-none',
    'got-c-plain',
    'got-c-strict',
    'got-d-none',
    'got-d-plain',
    'got-e-none',
    'got-e-plain',
  ]);
  // with third-party cookies off, another site's frame, and the hop after
  // another site's, send and set none
  const off = await run(new CookieJar({ thirdParty: false }));
  assert.deepEqual(off.seen, [
    'frames.example/a plain=1; none=1; lax=1; strict=1',
    'frames.example/b -',
    'frames.example/c plain=1; none=1; lax=1; strict=1',
    'other.example/d -',
    'frames.example/e -',
  ]);
  assert.deepEqual(off.kept, [
    'got-a-lax',
    'got-a-none',
    'got-a-plain',
    'got-a-strict',
    'got-c-lax',
    'got-c-none',
    'got-c-plain',
    'got-c-strict',
  ]);
});

test("another site's frame with storage access sends its cookies to its own origin, and to nowhere else, where the jar blocks another site's", async () => {
  const seen: string[] = [];
  const jar = new CookieJar({ thirdParty: false });
  const network = new HtmlNetwork({
    cookies: jar,
    fetch: async (url, init) => {
      const at = new URL(url);
      seen.push(`${at.host}${at.pathname} ${init.headers.cookie ?? '-'}`);
      const to = at.searchParams.get('to');
      return {
        url,
        status: to ? 302 : 200,
        statusText: to ? 'Found' : 'OK',
        redirected: false,
        headers: new Headers(to ? [['location', to]] : []),
        body: null,
      };
    },
  });
  jar.store('https://frames.example/', ['u=1; SameSite=None; Secure'], {
    http: true,
    sameSite: true,
    topLevel: true,
  });
  jar.store('https://www.frames.example/', ['w=1; SameSite=None; Secure'], {
    http: true,
    sameSite: true,
    topLevel: true,
  });
  const signal = new AbortController().signal;
  const ask = (url: string, storageAccess: boolean, mode?: 'navigate') =>
    network.fetcher('https://page.example/inbox')(
      {
        url,
        method: 'GET',
        headers: [],
        body: null,
        credentials: 'include',
        client: 'https://frames.example/frame',
        ...(mode ? { mode, destination: 'iframe' } : {}),
        ...(storageAccess ? { storageAccess } : {}),
      },
      signal,
    );
  await ask('https://frames.example/a', false);
  await ask('https://frames.example/b', true);
  // another origin of its site, and its own origin by way of another
  await ask('https://www.frames.example/c', true);
  await ask('https://frames.example/d?to=https://www.frames.example/e', true);
  // a navigation that keeps a document's storage access goes where it does
  await ask('https://www.frames.example/f', true, 'navigate');
  assert.deepEqual(seen, [
    'frames.example/a -',
    'frames.example/b u=1',
    'www.frames.example/c -',
    'frames.example/d u=1',
    'www.frames.example/e -',
    'www.frames.example/f w=1',
  ]);
});

test("a page's request is answered from a response kept for another query where its No-Vary-Search says the query does not vary it", async (t) => {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(req.url ?? '');
    res.writeHead(200, {
      'cache-control': 'max-age=3600',
      'no-vary-search': 'params=("a")',
    });
    res.end(`body ${seen.length}`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({ connectTimeout: null });
  const signal = new AbortController().signal;
  const fetch = network.fetcher(`${origin}/page`);
  const get = async (query: string) => {
    const response = await fetch(
      {
        url: `${origin}/r?${query}`,
        method: 'GET',
        headers: [],
        body: null,
        mode: 'cors',
      },
      signal,
    );
    return response.body;
  };
  assert.equal(await get('a=1&b=2'), 'body 1');
  // `a` does not vary it, and `b` does
  assert.equal(await get('a=9&b=2'), 'body 1');
  assert.equal(await get('a=1&b=3'), 'body 2');
  assert.deepEqual(seen, ['/r?a=1&b=2', '/r?a=1&b=3']);
});

test('a response\'s Clear-Site-Data "cache" has what its origin kept before it asked for again, and what another origin kept stays', async (t) => {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(`${req.headers.host?.split(':')[0]}${req.url}`);
    res.writeHead(200, {
      'cache-control': 'max-age=3600',
      ...(req.url === '/clear' ? { 'clear-site-data': '"cache"' } : {}),
    });
    res.end(`body ${seen.length}`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const port = (server.address() as AddressInfo).port;
  const here = `http://127.0.0.1:${port}`;
  const there = `http://localhost:${port}`;
  const network = new HtmlNetwork({ connectTimeout: null });
  const signal = new AbortController().signal;
  const fetch = network.fetcher(`${here}/page`);
  const get = async (url: string) =>
    (
      await fetch(
        { url, method: 'GET', headers: [], body: null, mode: 'cors' },
        signal,
      )
    ).body;
  assert.equal(await get(`${here}/r`), 'body 1');
  assert.equal(await get(`${there}/r`), 'body 2');
  assert.equal(await get(`${here}/r`), 'body 1', 'kept');
  await get(`${here}/clear`);
  assert.equal(await get(`${here}/r`), 'body 4', 'asked for again');
  assert.equal(await get(`${there}/r`), 'body 2', "another origin's stays");
  assert.equal(await get(`${here}/clear`), 'body 5', 'nor is it kept');
  assert.deepEqual(seen, [
    '127.0.0.1/r',
    'localhost/r',
    '127.0.0.1/clear',
    '127.0.0.1/r',
    '127.0.0.1/clear',
  ]);
});

test('a response\'s Clear-Site-Data "storage" empties what its origin keeps, in the partition it was asked for in', async (t) => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'clear-site-data': '"storage"' });
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const port = (server.address() as AddressInfo).port;
  const here = `http://127.0.0.1:${port}`;
  const there = `http://localhost:${port}`;
  const indexedDB = new MemoryIndexedDB();
  const storage = { ...memoryStorage(), indexedDB };
  const keys = [here, there, `${there}^http://127.0.0.1^x`];
  for (const key of keys) {
    storage.local(key).set('a', '1');
    storage.session(key).set('a', '1');
    storage.caches!.create(key, 'c');
    indexedDB.commit(key, 'd', {
      version: 1,
      stores: [],
      next: 1,
      dropStores: [],
      dropIndexes: [],
      clear: [],
      delete: [],
      put: [],
      entries: [],
    });
  }
  const held = () =>
    keys.map((key) =>
      [
        storage.local(key).keys().length,
        storage.session(key).keys().length,
        storage.caches!.names(key).length,
        indexedDB.list(key).length,
      ].join(''),
    );
  assert.deepEqual(held(), ['1111', '1111', '1111']);
  const network = new HtmlNetwork({
    connectTimeout: null,
    cookies: new CookieJar(),
    storage,
  });
  const fetch = network.fetcher(`${here}/page`);
  const ask = (url: string) =>
    fetch(
      { url, method: 'GET', headers: [], body: null, mode: 'no-cors' },
      new AbortController().signal,
    );
  // another site's, asked for by this page: what it keeps under this page
  await ask(`${there}/clear`);
  assert.deepEqual(held(), ['1111', '1111', '0000']);
  await ask(`${here}/clear`);
  assert.deepEqual(held(), ['0000', '1111', '0000']);
});

test('a header value is read with no space or tab after it, as HTTP parses a field, which the runtime keeps', async (t) => {
  // RFC 9110, 5.5; WPT's cors/remote-origin: `Access-Control-Allow-Origin:
  // *` with spaces and a tab after it came through as no `*`
  const { createServer: createNetServer } = await import('node:net');
  const server = createNetServer((socket) => {
    socket.once('data', () => {
      socket.end(
        'HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin:  *  \t \r\n' +
          'X-Inside: a \t b \r\nX-Plain: c\r\nX-Twice:\r\nX-Twice:\r\n' +
          'Content-Length: 2\r\n\r\nok',
      );
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({ connectTimeout: null });
  const response = await network.fetcher(`${origin}/page`)(
    {
      url: `${origin}/r`,
      method: 'GET',
      headers: [],
      body: null,
      mode: 'cors',
    },
    new AbortController().signal,
  );
  const header = (name: string) =>
    response.headers.find(([n]) => n === name)?.[1];
  assert.equal(header('access-control-allow-origin'), '*');
  assert.equal(header('x-inside'), 'a \t b', 'white space inside it kept');
  assert.equal(header('x-plain'), 'c');
  assert.equal(header('x-twice'), ', ', 'two empty fields joined as they are');
  assert.equal(response.body, 'ok');
});

test("a page's request for one range of a complete response kept fresh is answered from it as a 206, and any other range goes to the server", async (t) => {
  // RFC 9111, 3.3, as Chrome answers it; WPT's fetch/http-cache/partial:
  // the whole response was answered, a 200, to a request for two bytes
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(`${req.url} ${req.headers.range ?? '-'}`);
    res.writeHead(200, { 'cache-control': 'max-age=3600' });
    res.end('0123456789A');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({ connectTimeout: null });
  const signal = new AbortController().signal;
  const fetch = network.fetcher(`${origin}/page`);
  const get = async (range?: string) => {
    const response = await fetch(
      {
        url: `${origin}/r`,
        method: 'GET',
        headers: range ? [['Range', range]] : [],
        body: null,
        mode: 'cors',
      },
      signal,
    );
    const header = (name: string) =>
      response.headers.find(([n]) => n === name)?.[1] ?? '-';
    return `${response.status} ${response.body} ${header('content-range')} ${header('content-length')}`;
  };
  assert.equal(await get(), '200 0123456789A - -');
  assert.equal(await get('bytes=0-1'), '206 01 bytes 0-1/11 2');
  assert.equal(await get('bytes=1-'), '206 123456789A bytes 1-10/11 10');
  assert.equal(await get('bytes=-1'), '206 A bytes 10-10/11 1');
  assert.equal(await get('bytes=8-50'), '206 89A bytes 8-10/11 3');
  assert.deepEqual(seen, ['/r -'], 'each from what was kept');
  // two ranges, and one past its end, are the server's to answer
  await get('bytes=0-1, 3-4');
  await get('bytes=50-');
  assert.deepEqual(seen.slice(1), ['/r bytes=0-1, 3-4', '/r bytes=50-']);
});

test("a request's Origin is its origin where CORS reads it, none for a GET outside CORS, and null where its referrer policy would send no referrer", async (t) => {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(req.headers.origin ?? 'none');
    res.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({ connectTimeout: null });
  const signal = new AbortController().signal;
  const fetch = network.fetcher('http://page.test/inbox');
  const ask = async (
    mode: 'cors' | 'no-cors' | 'navigate',
    method: string,
    referrerPolicy?: string,
    extra: Record<string, unknown> = {},
  ) => {
    await fetch(
      {
        url: `${origin}/api`,
        method,
        headers: [],
        body: method === 'POST' ? '' : null,
        credentials: 'omit',
        mode,
        ...(referrerPolicy ? { referrerPolicy } : {}),
        ...extra,
      },
      signal,
    );
  };
  await ask('no-cors', 'GET');
  await ask('navigate', 'GET');
  await ask('cors', 'GET');
  await ask('no-cors', 'POST');
  await ask('no-cors', 'POST', 'no-referrer');
  await ask('no-cors', 'POST', 'same-origin');
  await ask('cors', 'POST', 'same-origin');
  await ask('navigate', 'POST', 'unsafe-url');
  // a page's own origin, its request redirected through another and back:
  // tainted, and `null`
  await ask('no-cors', 'POST', undefined, {
    opaqueOrigin: true,
    origin: 'http://page.test',
    through: ['http://elsewhere.test/'],
  });
  assert.deepEqual(seen, [
    'none',
    'none',
    'http://page.test',
    'http://page.test',
    'null',
    'null',
    'http://page.test',
    'http://page.test',
    'null',
  ]);
});

test('a body that keeps arriving is read to its end however long it takes, and one that stops arriving is given up', async (t) => {
  // The limit runs on a clock the test holds, and the time between two
  // chunks is frames of it taken after the first arrived. The server is on
  // this thread, so on the wall clock a thread running late spent the limit
  // with the first chunk or the next still to come or still unread, and a
  // body that was arriving was given up.
  const limit = holdClock(t, stallClock);
  const arrivals = new EventEmitter();
  const serve = async (res: ServerResponse, stalls: boolean): Promise<void> => {
    res.writeHead(200, { 'content-type': 'text/css' });
    // a chunk every two frames, past a limit of three in all; or a first
    // chunk, and then nothing for three
    const gone = once(res, 'close');
    for (let sent = 0; sent < (stalls ? 1 : 8) && !res.destroyed; sent += 1) {
      const arrived = once(arrivals, 'chunk');
      res.write(`a${sent}{}`);
      await Promise.race([arrived, gone]);
      for (let frame = 0; frame < (stalls ? 3 : 2); frame += 1) {
        await limit.frame();
      }
    }
    res.end();
  };
  // a stall ends inside a frame, and a frame is an `act`, which the next
  // answer's frames may not overlap
  let serving = Promise.resolve();
  const server = createServer((req, res) => {
    serving = serve(res, req.url === '/stalls.css');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({
    connectTimeout: null,
    timeout: 3 * FRAME_MS,
  });
  // told of a chunk only once it has been through the limit
  network.observe((activity) => {
    if (activity.type === 'data') arrivals.emit('chunk');
  });
  const page = `${origin}/page`;
  const css = async (path: string) => {
    const loaded = await network.load(`${origin}${path}`, 'stylesheet', page);
    await serving;
    return 'fetched' in loaded
      ? new TextDecoder().decode(loaded.fetched.bytes)
      : 'failed' in loaded
        ? 'failed'
        : loaded;
  };
  const whole = 'a0{}a1{}a2{}a3{}a4{}a5{}a6{}a7{}';
  assert.equal(await css('/slow.css'), whole, 'a slow resource');
  assert.equal(await css('/stalls.css'), 'failed', 'a stalled resource');
  const signal = new AbortController().signal;
  const document = await network.document(`${origin}/slow2.css`, signal);
  assert.equal(await readText(document.body), whole, 'a slow document');
  const stalled = await network.document(`${origin}/stalls.css`, signal);
  await assert.rejects(readText(stalled.body), 'a stalled document');
  await serving;
});

test('a document a host refuses by its head is given up there, the rest of it never sent', async (t) => {
  // WPT's iframe_sandbox_anchor_download_block_downloads: the server sends
  // the rest of a download only while somebody is there
  let gone: Promise<unknown> | null = null;
  const server = createServer((req, res) => {
    const saved = req.url === '/saved';
    res.writeHead(200, {
      'content-type': 'text/html',
      ...(saved && { 'content-disposition': 'attachment' }),
    });
    res.write('<p>some');
    if (saved) gone = once(res, 'close');
    else res.end(' more');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork();
  const refuse = (response: { disposition?: string | null }) =>
    dispositionOf(response.disposition).attachment;
  await assert.rejects(network.html(`${origin}/saved`, { refuse }), {
    code: 'ERR_ABORTED',
  });
  assert.ok(gone, 'it was asked for');
  await gone;
  const shown = await network.html(`${origin}/shown`, { refuse });
  assert.equal(shown.source, '<p>some more');
});

test('a response a host holds does not stall while nobody reads it, and may once it is read', async (t) => {
  const limit = holdClock(t, stallClock);
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.write('some');
    // and the rest once a test says
    server.once('request-end', () => res.end(' more'));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({
    connectTimeout: null,
    timeout: 3 * FRAME_MS,
  });
  const signal = new AbortController().signal;

  // held: a dialog open for ten limits costs it nothing
  const held = await network.document(`${origin}/held`, signal);
  held.hold?.();
  for (let frame = 0; frame < 30; frame += 1) await limit.frame();
  assert.equal(signal.aborted, false);
  const reader = held.whole![Symbol.asyncIterator]();
  const first = await reader.next();
  assert.equal(new TextDecoder().decode(first.value), 'some');
  server.emit('request-end');
  let rest = '';
  for (let next = await reader.next(); !next.done; next = await reader.next()) {
    rest += new TextDecoder().decode(next.value);
  }
  assert.equal(rest, ' more');

  // not held: the same wait is a response that stalled
  const left = await network.document(`${origin}/left`, signal);
  for (let frame = 0; frame < 4; frame += 1) await limit.frame();
  await assert.rejects(readText(left.whole!), 'nobody read it, nobody held it');

  // and the clock runs again as it is read
  const stops = await network.document(`${origin}/stops`, signal);
  stops.hold?.();
  const stopping = stops.whole![Symbol.asyncIterator]();
  await stopping.next();
  const refused = assert.rejects(
    stopping.next(),
    'a read that nothing answers is a stall again',
  );
  for (let frame = 0; frame < 4; frame += 1) await limit.frame();
  await refused;
});

test("a page's request waits for its answer from when it is sent, and not while it waits for a slot", async (t) => {
  // vscode.dev's service worker caches its workbench in one `addAll`, 2,194
  // files from one host. On a cold network the 620th or so was given up as
  // timed out while it still waited behind the six that host had on their
  // way, never sent. Twelve requests here: each six answered two frames
  // after they arrive, under a limit of three, so the second six, sent two
  // frames in, are answered four frames after they were asked for.
  const limit = holdClock(t, stallClock);
  const arrived: ServerResponse[] = [];
  const arrivals = new EventEmitter();
  const server = createServer((_req, res) => {
    arrived.push(res);
    arrivals.emit('request');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({
    connectTimeout: null,
    timeout: 3 * FRAME_MS,
  });
  const signal = new AbortController().signal;
  // what came of a request, its status or the name of what it threw
  const ask = (path: string): Promise<number | string> =>
    network
      .request(
        { url: `${origin}${path}`, method: 'GET', headers: [], body: null },
        `${origin}/`,
        signal,
      )
      .then(
        (answer) => answer.status,
        (error: Error) => error.name,
      );
  const asked = Array.from({ length: 12 }, (_, i) => ask(`/${i}.js`));
  for (let batch = 0; batch < 2; batch += 1) {
    while (arrived.length < 6) await once(arrivals, 'request');
    for (let frame = 0; frame < 2; frame += 1) await limit.frame();
    for (const res of arrived.splice(0)) {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.end('x');
    }
  }
  assert.deepEqual(await Promise.all(asked), Array(12).fill(200));
  // and one that was sent and is never answered is still given up at it
  const unanswered = ask('/never.js');
  await once(arrivals, 'request');
  assert.ok(limit.pending, 'its limit is running');
  for (let frame = 0; frame < 3; frame += 1) await limit.frame();
  assert.equal(await unanswered, 'TimeoutError');
});

test('a local file says what it is, and is read only as it is asked for', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'network-files-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = (name: string) => pathToFileURL(join(dir, name)).href;
  const signal = new AbortController().signal;
  const network = new HtmlNetwork({ connectTimeout: null });
  for (const [name, type] of [
    ['a.pdf', 'application/pdf'],
    ['a.json', 'application/json'],
    ['a.xml', 'application/xml'],
    ['a.mp4', 'video/mp4'],
    ['a.webm', 'video/webm'],
    ['a.mp3', 'audio/mpeg'],
    ['a.m4a', 'audio/mp4'],
    ['a.flac', 'audio/flac'],
    ['a.ogg', 'audio/ogg'],
    ['a.txt', 'text/plain'],
    ['a.bin', 'application/octet-stream'],
  ]) {
    await writeFile(join(dir, name), 'x');
    const shown = await network.document(file(name), signal);
    assert.equal(shown.type, type, name);
    assert.equal(await readText(shown.body), 'x', name);
  }
  // 33 MB of nothing, past a document's limit: known at once, and refused
  // only by what would hold it
  const big = join(dir, 'big.mp4');
  await writeFile(big, '');
  await truncate(big, 33 * 1024 * 1024);
  const video = await network.document(file('big.mp4'), signal);
  assert.equal(video.size, 33 * 1024 * 1024);
  await assert.rejects(readText(video.body), { code: 'ERR_FILE_TOO_BIG' });
  let saved = 0;
  const again = await network.document(file('big.mp4'), signal);
  for await (const chunk of again.whole!) saved += chunk.length;
  assert.equal(saved, 33 * 1024 * 1024);
});

test('what is no file is opened as none', async () => {
  const signal = new AbortController().signal;
  await assert.rejects(
    new HtmlNetwork({ connectTimeout: null }).document(
      'file:///dev/zero',
      signal,
    ),
    { code: 'ERR_FILE' },
  );
});

test('a redirect followed by the network: a loop ends, and a POST’s 302 is a GET', async (t) => {
  const { origin } = await cookieSite(t);
  const network = new HtmlNetwork({
    connectTimeout: null,
    cookies: new CookieJar(),
  });
  const signal = new AbortController().signal;
  await assert.rejects(
    network.fetcher(`${origin}/page`)(
      { url: `${origin}/loop`, method: 'GET', headers: [], body: null },
      signal,
    ),
    /too many redirects/,
  );
  const answer = await network.fetcher(`${origin}/page`)(
    {
      url: `${origin}/hop?to=/echo`,
      method: 'POST',
      headers: [['content-type', 'text/plain']],
      body: 'x',
    },
    signal,
  );
  assert.equal(answer.status, 200);
  assert.equal(answer.redirected, true);
  assert.equal(answer.url, `${origin}/echo`);
});

test('a secure page’s image redirected to an insecure URL is asked for securely, and an object’s image not at all, as at the first hop', async (t) => {
  // Mixed Content is held at every hop a redirect makes (Fetch 4.1, "main
  // fetch"): WPT's mixed-content `swap-scheme` cases redirect an `https:`
  // request to `http:`, which an `<img>` upgrades and an `<object>` blocks
  const site = 'https://site.example';
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = String(input);
    asked.push(url);
    if (url.includes('/hop')) {
      return new Response(null, {
        status: 302,
        headers: {
          location: url.replace('https:', 'http:').replace('/hop', '/landed'),
        },
      });
    }
    return new Response('x', {
      status: 200,
      headers: { 'content-type': 'image/png' },
    });
  });
  const network = new HtmlNetwork({ connectTimeout: null });
  const resources = network.resources(`${site}/page`);
  const image = await resources({
    url: `${site}/hop1`,
    kind: 'image',
    element: new Element('img', {}),
  });
  assert.equal(image?.kind, 'image');
  const object = await resources({
    url: `${site}/hop2`,
    kind: 'image',
    element: new Element('object', {}),
  });
  assert.equal(object, null, 'an object’s image is blockable');
  assert.equal(
    mixedContent('http://img.example/a.png', 'image', `${site}/`, 'embed'),
    null,
    'at the first hop too',
  );
  assert.deepEqual(asked, [`${site}/hop1`, `${site}/landed1`, `${site}/hop2`]);
});

test('an image a server answers with an error status is its body where that is a picture, and nothing where it is not', async (t) => {
  const site = 'https://site.example';
  const png = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0,
  ]);
  t.mock.method(globalThis, 'fetch', async (input: string | URL) =>
    String(input).includes('/picture')
      ? new Response(png, {
          status: 404,
          headers: { 'content-type': 'image/png' },
        })
      : new Response('<p>not found</p>', {
          status: 404,
          headers: { 'content-type': 'text/html' },
        }),
  );
  const network = new HtmlNetwork({ connectTimeout: null });
  const resources = network.resources(`${site}/page`);
  const picture = await resources({
    url: `${site}/picture`,
    kind: 'image',
    element: new Element('img', {}),
  });
  assert.equal(picture?.kind, 'image');
  const page = await resources({
    url: `${site}/page404`,
    kind: 'image',
    element: new Element('img', {}),
  });
  assert.equal(page, null);
});

test('an image redirected lands at the fragment it carried, or at the one its Location names', async (t) => {
  // Fetch 4.4, "HTTP-redirect fetch", step 13: a `Location` with no
  // fragment takes the request's, and an SVG image's `:target` is where it
  // landed, which WPT's subresource-fragments reads
  const site = 'https://site.example';
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = new URL(String(input));
    if (url.pathname === '/hop') {
      return new Response(null, {
        status: 302,
        headers: { location: url.searchParams.get('to') ?? '/' },
      });
    }
    return new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', {
      status: 200,
      headers: { 'content-type': 'image/svg+xml' },
    });
  });
  const network = new HtmlNetwork({ connectTimeout: null });
  const resources = network.resources(`${site}/page`);
  const landed = async (url: string) => {
    const image = await resources({
      url,
      kind: 'image',
      element: new Element('img', {}),
    });
    return image && 'url' in image ? image.url : null;
  };
  assert.equal(
    await landed(`${site}/hop?to=/a.svg#green`),
    `${site}/a.svg#green`,
    'its own',
  );
  assert.equal(
    await landed(`${site}/hop?to=/b.svg%23green#red`),
    `${site}/b.svg#green`,
    "the Location's over its own",
  );
});

test('a secure page’s script redirected to an insecure URL is upgraded by the asker before Mixed Content looks, as upgrade-insecure-requests does', async (t) => {
  // WPT's upgrade-insecure-requests `cross-http-downgrade` worklet cases:
  // since each hop was held to Mixed Content (#2262), a hop to `http:` was
  // blocked before the page's policy could send it securely
  const site = 'https://site.example';
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = String(input);
    asked.push(url);
    if (url.includes('/hop')) {
      return new Response(null, {
        status: 302,
        headers: {
          location: url.replace('https:', 'http:').replace('/hop', '/landed'),
        },
      });
    }
    return new Response('1', {
      status: 200,
      headers: { 'content-type': 'text/javascript' },
    });
  });
  const network = new HtmlNetwork({ connectTimeout: null });
  const resources = network.resources(`${site}/page`);
  const upgraded = await resources({
    url: `${site}/hop1.js`,
    kind: 'script',
    element: new Element('script', {}),
    nextHop: (to: string) => to.replace(/^http:/, 'https:'),
  });
  assert.ok(upgraded, 'the upgraded hop is allowed');
  const held = await resources({
    url: `${site}/hop2.js`,
    kind: 'script',
    element: new Element('script', {}),
  });
  assert.equal(held, null, 'and with no upgrade it is blocked');
  assert.deepEqual(asked, [
    `${site}/hop1.js`,
    `${site}/landed1.js`,
    `${site}/hop2.js`,
  ]);
});

test('a redirect the asker refuses is never followed: a page’s fetch fails and a resource is none, and the server hears nothing of where it led', async (t) => {
  const heard: string[] = [];
  const server = createServer((req, res) => {
    heard.push(req.url ?? '');
    if (req.url?.startsWith('/hop')) {
      res.writeHead(302, { location: '/landed' + req.url.slice(4) });
      res.end();
    } else {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end('x');
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const signal = new AbortController().signal;
  const network = new HtmlNetwork({ connectTimeout: null });
  const asked: string[] = [];
  const refuse = (url: string): null => {
    asked.push(url);
    return null;
  };
  await assert.rejects(
    network.fetcher(`${origin}/page`)(
      {
        url: `${origin}/hop1`,
        method: 'GET',
        headers: [],
        body: null,
        nextHop: refuse,
      },
      signal,
    ),
    /refuses/,
  );
  const element = new Element('img', {});
  const image = await network.resources(`${origin}/page`)({
    url: `${origin}/hop2`,
    kind: 'image',
    element,
    nextHop: refuse,
  });
  assert.equal(image, null);
  assert.deepEqual(asked, [`${origin}/landed1`, `${origin}/landed2`]);
  assert.deepEqual(heard, ['/hop1', '/hop2']);
  // and one it lets through is followed as ever
  const allowed = await network.fetcher(`${origin}/page`)(
    {
      url: `${origin}/hop3`,
      method: 'GET',
      headers: [],
      body: null,
      nextHop: (url) => url,
    },
    signal,
  );
  assert.equal(allowed.url, `${origin}/landed3`);
});

test('a document says what redirected it, with a jar or without, and each hop what it said', async (t) => {
  const server = createServer((req, res) => {
    if (req.url === '/one') {
      res.writeHead(302, {
        location: '/two',
        'cross-origin-opener-policy': 'same-origin',
      });
      res.end();
    } else if (req.url === '/two') {
      res.writeHead(307, { location: '/end' });
      res.end();
    } else {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html>');
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const signal = new AbortController().signal;
  for (const network of [
    new HtmlNetwork({ connectTimeout: null }),
    new HtmlNetwork({ connectTimeout: null, cookies: new CookieJar() }),
  ]) {
    const doc = await network.document(`${origin}/one`, signal);
    assert.equal(doc.url, `${origin}/end`);
    assert.equal(doc.redirected, true);
    assert.deepEqual(
      doc.redirects?.map((hop) => hop.url),
      [`${origin}/one`, `${origin}/two`],
    );
    assert.ok(
      doc.redirects?.[0].headers.some(
        ([name, value]) =>
          name === 'cross-origin-opener-policy' && value === 'same-origin',
      ),
      'what the redirect said is kept',
    );
    await readText(doc.body);
    // and what each request on the way was timed at, the body's end as it
    // was read, for the document's navigation entry
    const hops = doc.timing?.hops ?? [];
    assert.deepEqual(
      hops.map((hop) => [hop.url, hop.status]),
      [
        [`${origin}/one`, 302],
        [`${origin}/two`, 307],
        [`${origin}/end`, 200],
      ],
    );
    assert.ok(
      hops.every((hop) => hop.answered! >= hop.sent) &&
        doc.timing!.end! >= hops[2].answered!,
      'each hop answered after it was sent, and the body after that',
    );
    assert.equal(doc.timing!.bytes, '<!doctype html>'.length);
    const page = await network.html(`${origin}/end`);
    assert.deepEqual(page.redirects, []);
    assert.equal(page.timing?.hops.length, 1);
  }
});

test('a network with no jar keeps no cookies, and follows redirects itself for what a request says at each hop', async () => {
  const asked: string[] = [];
  const network = new HtmlNetwork({
    fetch: async (url, init) => {
      asked.push(`${init.redirect} ${init.headers.cookie ?? '-'}`);
      return {
        url,
        status: 200,
        statusText: 'OK',
        redirected: false,
        headers: new Headers({ 'set-cookie': 'a=1' }),
        body: null,
      };
    },
  });
  const signal = new AbortController().signal;
  await network.fetcher('https://example.test/')(
    { url: 'https://example.test/a', method: 'GET', headers: [], body: null },
    signal,
  );
  await network.fetcher('https://example.test/')(
    { url: 'https://example.test/b', method: 'GET', headers: [], body: null },
    signal,
  );
  // each hop is the network's, since `Sec-Fetch-Site` is worked out again at
  // every one
  assert.deepEqual(asked, ['manual -', 'manual -']);
  assert.equal(network.cookies, null);
});

test('a Strict cookie stays home from a link on another site, and goes with one typed', async (t) => {
  const asked: unknown[][] = [];
  const server = createServer((req, res) => {
    if (req.url === '/set') {
      res.writeHead(200, {
        'set-cookie': ['strict=1; SameSite=Strict', 'lax=1; SameSite=Lax'],
      });
      res.end();
      return;
    }
    asked.push([req.headers['sec-fetch-site'], req.headers['sec-fetch-user']]);
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(req.headers.cookie ?? '-');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({
    connectTimeout: null,
    cookies: new CookieJar(),
  });
  const signal = new AbortController().signal;
  const go = async (initiator: string | null) =>
    readText(
      (await network.document(`${origin}/page`, signal, null, { initiator }))
        .body,
    );
  await readText((await network.document(`${origin}/set`, signal)).body);
  assert.equal(await go(null), 'strict=1; lax=1', 'typed, or a bookmark');
  assert.equal(
    await go(`${origin}/elsewhere`),
    'strict=1; lax=1',
    'a link of its own',
  );
  assert.equal(
    await go('https://news.example/'),
    'lax=1',
    'a link from another site',
  );
  // and a page's own reload of what such a link brought, which still says
  // where the window was sent from (WPT's fetch/metadata/window-open and
  // cookies/samesite's *-reload)
  const again = await network.html(`${origin}/page`, {
    source: { origin: 'https://news.example', user: false, reload: true },
  });
  assert.equal(again.source, 'strict=1; lax=1', 'a reload');
  assert.deepEqual(asked.at(-1), ['cross-site', undefined]);
});

test('the User-Agent can be set, and the next request carries the new one', async (t) => {
  // A host that lets a reader switch agents (the example browser's menu)
  // sets it on the running network; the next request sends it, where before
  // the agent was fixed at construction. An empty string falls back to the
  // default, so unsetting it is not a blank header.
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(req.headers['user-agent'] ?? '-');
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<p>ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({ connectTimeout: null });
  const signal = new AbortController().signal;

  assert.equal(network.userAgent, HTML_USER_AGENT, 'the default to begin');
  await network.document(`${origin}/a`, signal);

  network.userAgent =
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
  assert.equal(network.userAgent.includes('Chrome/141'), true, 'the new one');
  await network.document(`${origin}/b`, signal);

  network.userAgent = '';
  assert.equal(network.userAgent, HTML_USER_AGENT, 'empty is the default');
  await network.document(`${origin}/c`, signal);

  assert.deepEqual(
    seen.map((ua) => (ua.includes('Chrome/141') ? 'chrome' : 'default')),
    ['default', 'chrome', 'default'],
    'each request carried the agent set at the time',
  );
});

test('Global Privacy Control is Sec-GPC on every request, from the next one on', async (t) => {
  // GPC 3: what the user asks of every site goes with every request, a
  // document's and a resource's alike; none goes where it is off
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(`${req.url} ${req.headers['sec-gpc'] ?? '-'}`);
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<p>ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({ connectTimeout: null });
  const signal = new AbortController().signal;
  assert.equal(network.globalPrivacyControl, false, 'off to begin');
  await network.document(`${origin}/a`, signal);
  network.globalPrivacyControl = true;
  await network.document(`${origin}/b`, signal);
  await network.resources(`${origin}/b`)({
    kind: 'image',
    url: `${origin}/c`,
    element: new Element('img', {}),
  });
  assert.deepEqual(seen, ['/a -', '/b 1', '/c 1']);
});

test('an observer is told of each request as it goes: a resource, the same from memory, a document and a page fetch', async () => {
  const page = 'https://example.test/page.html';
  const network = new HtmlNetwork({
    connectTimeout: null,
    fetch: async (url, init) => {
      if (url.endsWith('/style.css')) {
        return new Response('p { color: red }', {
          status: 200,
          headers: {
            'content-type': 'text/css',
            'cache-control': 'max-age=60',
          },
        });
      }
      if (url.endsWith('/api')) {
        return new Response(JSON.stringify({ method: init.method }), {
          status: 201,
          statusText: 'Created',
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('<p>hi</p>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    },
  });
  const told: HtmlNetworkActivity[] = [];
  const stop = network.observe((activity) => told.push(activity));
  const of = (id: number) => told.filter((a) => a.id === id).map((a) => a.type);
  const body = (id: number) =>
    new TextDecoder().decode(
      concatBytes(
        told.flatMap((a) =>
          a.id === id && a.type === 'data' ? [a.chunk] : [],
        ),
      ),
    );

  await network.resource(`https://example.test/style.css`, 'stylesheet', page);
  const css = told.find((a) => a.type === 'request')!;
  assert.equal(css.type === 'request' && css.kind, 'stylesheet');
  assert.deepEqual(of(css.id), ['request', 'sent', 'response', 'data', 'end']);
  assert.equal(body(css.id), 'p { color: red }');

  // asked again, it is answered from memory with nothing sent
  await network.resource(`https://example.test/style.css`, 'stylesheet', page);
  await new Promise((r) => setTimeout(r, 0));
  const again = told.filter((a) => a.type === 'request')[1];
  assert.deepEqual(of(again.id), ['request', 'response', 'data', 'end']);
  const cached = told.find((a) => a.id === again.id && a.type === 'response');
  assert.equal(cached?.type === 'response' && cached.cache, 'memory');

  // a document is told as its body is read, and ends when it is
  const doc = await network.document(page, new AbortController().signal);
  let text = '';
  for await (const chunk of doc.body) text += new TextDecoder().decode(chunk);
  const nav = told.filter((a) => a.type === 'request')[2];
  assert.equal(nav.type === 'request' && nav.kind, 'document');
  assert.deepEqual(of(nav.id), ['request', 'sent', 'response', 'data', 'end']);
  assert.equal(body(nav.id), text);

  // and a page's fetch, its method, body and status
  await network.fetcher(page)(
    {
      url: 'https://example.test/api',
      method: 'POST',
      headers: [['content-type', 'text/plain']],
      body: 'ping',
    },
    new AbortController().signal,
  );
  const api = told.filter((a) => a.type === 'request')[3];
  assert.ok(api.type === 'request');
  assert.equal(api.kind, 'fetch');
  assert.equal(api.method, 'POST');
  assert.equal(api.body, 'ping');
  const answer = told.find((a) => a.id === api.id && a.type === 'response');
  assert.ok(answer?.type === 'response');
  assert.equal(answer.status, 201);
  assert.equal(answer.statusText, 'Created');
  assert.equal(body(api.id), '{"method":"POST"}');

  // stopped, it is told nothing more
  stop();
  const before = told.length;
  await network.resource(`https://example.test/style.css`, 'stylesheet', page);
  assert.equal(told.length, before);
});

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

test("a page's header names go in the case it gave them, and the network's as HTTP writes them", async (t) => {
  let raw: string[] = [];
  const server = createServer((req, res) => {
    raw = req.rawHeaders;
    res.end('ok');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const response = await new HtmlNetwork().request(
    {
      url: `${base}/a`,
      method: 'GET',
      headers: [
        ['X-Empty', ''],
        ['content-TYPE', 'x/x'],
      ],
      body: null,
      referrer: `${base}/page`,
    },
    `${base}/page`,
    new AbortController().signal,
  );
  assert.equal(response.status, 200);
  const names = raw.filter((_, i) => i % 2 === 0);
  for (const name of ['X-Empty', 'content-TYPE', 'User-Agent', 'Referer']) {
    assert.ok(names.includes(name), `${name} in ${names.join(', ')}`);
  }
});

test('a response the runtime cannot parse is read as a browser reads it, and a header it will not send is sent', async (t) => {
  // llhttp, under Node's and Bun's `fetch`, refuses a line that ends in a
  // bare LF, a control byte in a value and a `Content-Length` given twice,
  // which every browser reads: WPT's header-value-combining and
  // header-values were all `TypeError: fetch failed`
  const { createServer: createNetServer } = await import('node:net');
  const { gzipSync } = await import('node:zlib');
  const seen: string[] = [];
  const server = createNetServer((socket) => {
    let head = '';
    socket.on('data', (chunk) => {
      head += chunk.toString('latin1');
      if (!head.includes('\r\n\r\n')) return;
      seen.push(head);
      const path = head.split(' ')[1];
      if (path === '/bare-lf') {
        socket.end('HTTP/1.0 280 HELLO\nfoo-test: 1\nfoo-test: 2\n\n');
      } else if (path === '/mixed') {
        socket.end(
          'HTTP/1.1 200 OK\r\nContent-Length: 4\nX-After: lf\r\n\r\nTEST\n',
        );
      } else if (path === '/twice') {
        socket.end(
          'HTTP/1.1 200 OK\nContent-Length: 2\ncontent-length:\t2\n\nhi',
        );
      } else if (path === '/nan') {
        socket.end('HTTP/1.1 200 OK\nContent-Length: aaaah\n\nall of it');
      } else if (path === '/differ') {
        socket.end(
          'HTTP/1.1 200 OK\nContent-Length: 2\nContent-Length: 3\n\nhi!',
        );
      } else if (path === '/chunked') {
        const body = gzipSync('hello, chunks');
        socket.end(
          Buffer.concat([
            Buffer.from(
              'HTTP/1.1 200 OK\nTransfer-Encoding: chunked\nContent-Encoding: gzip\n' +
                `X-Odd: a\x01b\n\n${body.length.toString(16)}\r\n`,
              'latin1',
            ),
            body,
            Buffer.from('\r\n0\r\n\r\n'),
          ]),
        );
      } else {
        const echo = /x-control: ([^\r]*)/i.exec(head)?.[1] ?? '';
        socket.end(
          `HTTP/1.1 200 OK\r\nContent-Length: ${echo.length}\r\n\r\n${echo}`,
          'latin1',
        );
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork();
  const get = (path: string, headers: [string, string][] = []) =>
    network.request(
      { url: `${base}${path}`, method: 'GET', headers, body: null },
      `${base}/`,
      new AbortController().signal,
    );
  const text = (response: { bytes?: Uint8Array }) =>
    Buffer.from(response.bytes ?? []).toString('latin1');
  const header = (response: { headers: [string, string][] }, name: string) =>
    response.headers.find(([n]) => n === name)?.[1];

  const bare = await get('/bare-lf');
  assert.equal(bare.status, 280);
  assert.equal(bare.statusText, 'HELLO');
  assert.equal(header(bare, 'foo-test'), '1, 2', 'its fields combined');
  // a field line ended in a bare LF among CRLFs, as WPT's CORS tests serve
  // `cors-headers.asis` and every browser reads it
  const mixed = await get('/mixed');
  assert.equal(text(mixed), 'TEST', 'framed by the length on the LF line');
  assert.equal(header(mixed, 'x-after'), 'lf');

  const twice = await get('/twice');
  assert.equal(text(twice), 'hi', 'a length said twice alike is the length');
  assert.equal(header(twice, 'content-length'), '2, 2');
  await assert.rejects(get('/differ'), 'two lengths that differ fail');
  // and one that is no number is no length, so the body is all the
  // connection brings (Fetch, "extract a length"; WPT's
  // fetch/content-length/parsing)
  assert.equal(text(await get('/nan')), 'all of it');

  const chunked = await get('/chunked');
  assert.equal(text(chunked), 'hello, chunks', 'chunks, then gzip, decoded');
  assert.equal(header(chunked, 'x-odd'), 'a\x01b');

  const sent = await get('/echo', [['X-Control', 'x\x01\x7fy']]);
  assert.equal(text(sent), 'x\x01\x7fy', 'a control byte is sent as it is');
  // and white space a value ends with, as XHR combines an empty value
  // after another (WPT's xhr/setrequestheader-combining), or starts with,
  // which the runtime's `Headers` trims
  const spaced = await get('/echo', [['X-Control', ', , x\tx, ']]);
  assert.equal(text(spaced), ', , x\tx, ', 'a trailing space is sent');
  const led = await get('/echo', [['X-Control', '\tlead']]);
  assert.equal(text(led), '\tlead', 'a leading tab is sent');
  assert.match(seen.at(-1)!, /^GET \/echo HTTP\/1\.1\r\n/);
  assert.match(seen.at(-1)!, /\r\nConnection: close\r\n/);
});

test('a head the runtime refused is read leniently, and refused still where a browser refuses it', async (t) => {
  // What llhttp refused goes to `lenient-http.ts`, which read a NUL, a CR
  // that ends no line, a CR after a status line ended in LF and a field
  // line with no colon, all of which were network errors before it and are
  // in a browser: WPT's h1-parsing, header-value-null-byte and lone-cr
  const { parseResponseHead } = await import('../../src/html/lenient-http.js');
  const refused: [string, string][] = [
    ['a NUL in a value', 'HTTP/1.1 200 OK\r\nX: a\0b\r\n\r\n'],
    ['a NUL in the reason', 'HTTP/1.1 200 O\0K\r\n\r\n'],
    ['a CR that ends no line in the status line', 'HTTP/1.1 200\rOK\r\n\r\n'],
    ['a CR in a name', 'HTTP/1.1 200 OK\r\nX\r: a\r\n\r\n'],
    ['a CR at the end', 'HTTP/1.1 200 OK\nX: a\n\r'],
    ['a CR alone after CRLFs', 'HTTP/1.1 200 OK\r\nX: a\n\rY: b\r\n\r\n'],
    ['a tab after the version', 'HTTP/1.1\t200 OK\r\n\r\n'],
    ['two spaces before the code', 'HTTP/1.1  200 OK\r\n\r\n'],
    ['a tab after the code', 'HTTP/1.1 200\tOK\r\n\r\n'],
    ['white space before the first field', 'HTTP/1.1 200 OK\r\n X: a\r\n\r\n'],
    ['a line with no colon', 'HTTP/1.1 200 OK\r\nX-Frame\r\n\r\n'],
    ['a name with a space', 'HTTP/1.1 200 OK\r\nX Frame: a\r\n\r\n'],
    [
      'a name with a space before its colon',
      'HTTP/1.1 200 OK\r\nX : a\r\n\r\n',
    ],
    ['an empty name', 'HTTP/1.1 200 OK\r\n:X: a\r\n\r\n'],
  ];
  for (const [name, head] of refused) {
    assert.equal(parseResponseHead(head), null, name);
  }
  const read = (head: string) => {
    const parsed = parseResponseHead(head);
    assert.ok(parsed, JSON.stringify(head));
    return [parsed.status, parsed.statusText, [...parsed.headers.entries()]];
  };
  // a CR that ends no line in a value is a space (RFC 9110, 5.5), as
  // Chrome and Firefox read it: WPT's trusted-types tests serve a CSP
  // header with one
  assert.deepEqual(read('HTTP/1.1 200 OK\r\nX: a\r b\r\n\r\n'), [
    200,
    'OK',
    [['x', 'a  b']],
  ]);
  assert.deepEqual(read('HTTP/1.1 200 OK\nX: a\r\n\n'), [
    200,
    'OK',
    [['x', 'a']],
  ]);
  // every line ending in LF, and the connection's end for its blank line,
  // as WPT's status-code.py answers
  assert.deepEqual(read('HTTP/1.1 077 77\nheader-parsing: is sad\n'), [
    77,
    '77',
    [['header-parsing', 'is sad']],
  ]);
  assert.deepEqual(read('HTTP/1.1 200\n'), [200, '', []]);
  // and after a status line ended in CRLF a line may end in a bare LF, as
  // every browser reads it, h1-parsing's tentative cases of one among
  // CRLFs a network error in none of them
  assert.deepEqual(read('HTTP/1.1 200 OK\r\nX: a\nY: b\r\n\r\n'), [
    200,
    'OK',
    [
      ['x', 'a'],
      ['y', 'b'],
    ],
  ]);
  assert.deepEqual(read('HTTP/1.1 200 OK\r\n\n'), [200, 'OK', []]);
  // a tab in the reason and around and in a value, and a control byte
  assert.deepEqual(
    read('HTTP/1.1 200 \tOK\t\r\nX:\tDE\tNY \r\nY: a\x01b\r\n\r\n'),
    [
      200,
      '\tOK\t',
      [
        ['x', 'DE\tNY'],
        ['y', 'a\x01b'],
      ],
    ],
  );
  // a line that starts with white space after a field continues it
  assert.deepEqual(read('HTTP/1.1 200 OK\r\nX: a\r\n b\r\n\r\n'), [
    200,
    'OK',
    [['x', 'a b']],
  ]);

  // and through the network, which the runtime's parser sends here
  const { createServer: createNetServer } = await import('node:net');
  const server = createNetServer((socket) => {
    let head = '';
    socket.on('data', (chunk) => {
      head += chunk.toString('latin1');
      if (!head.includes('\r\n\r\n')) return;
      const path = head.split(' ')[1];
      const answer =
        path === '/nul'
          ? 'HTTP/1.1 200 OK\r\nX: a\0b\r\nContent-Length: 2\r\n\r\nhi'
          : 'HTTP/1.1 200 OK\nX: a\x01b\nContent-Length: 2\n\nhi';
      socket.end(answer, 'latin1');
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork();
  const get = (path: string) =>
    network.request(
      { url: `${base}${path}`, method: 'GET', headers: [], body: null },
      `${base}/`,
      new AbortController().signal,
    );
  // (what the runtime's parser reads itself is the runtime's: Node 20's
  // reads a head whose line ends differ, so only the table above holds that)
  await assert.rejects(get('/nul'), 'a NUL is a network error');
  const odd = await get('/odd');
  assert.equal(
    Buffer.from(odd.bytes ?? []).toString('latin1'),
    'hi',
    'a control byte in a head of bare LFs is read',
  );
});

test('a 101 to a request that asked for no upgrade is the response, with no body, and another 1xx then the end is a network error', async (t) => {
  // whatwg/fetch#1397, as Chrome has it: WPT's fetch/security/1xx-response.
  // undici's client asserts it never meets a 101 it did not ask for, and
  // its `fetch` fails, so a safe request goes to `lenient-http.ts`
  const { createServer: createNetServer } = await import('node:net');
  const server = createNetServer((socket) => {
    let head = '';
    socket.on('data', (chunk) => {
      head += chunk.toString('latin1');
      if (!head.includes('\r\n\r\n')) return;
      const status = head.split(' ')[1].slice(1);
      socket.end(
        `HTTP/1.1 ${status} Odd\r\nContent-Type: text/plain\r\nContent-Length: 5\r\n\r\nhello`,
        'latin1',
      );
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork();
  const get = (path: string) =>
    network.request(
      { url: `${base}${path}`, method: 'GET', headers: [], body: null },
      `${base}/`,
      new AbortController().signal,
    );
  const switched = await get('/101');
  assert.equal(switched.status, 101);
  assert.equal(Buffer.from(switched.bytes ?? []).toString('latin1'), '');
  await assert.rejects(get('/103'), 'a 103 and then no response');
});

test('a request says when its first informational response came, a 100 it never asked for among them, and which cache answered it', async (t) => {
  // WPT's resource-timing/interim-response-times: undici's client takes a
  // 100 no request expected for a bad response, and a browser goes past it
  const { createServer: createNetServer } = await import('node:net');
  const server = createNetServer((socket) => {
    let head = '';
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      head += chunk.toString('latin1');
      if (!head.includes('\r\n\r\n')) return;
      const interim = head.split(' ')[1].slice(1);
      head = '';
      if (interim !== 'none') {
        socket.write(`HTTP/1.1 ${interim} Interim\r\n\r\n`, 'latin1');
      }
      setTimeout(() => {
        socket.end(
          'HTTP/1.1 200 OK\r\nCache-Control: max-age=100\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi',
          'latin1',
        );
      }, 40);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork();
  const get = (path: string) =>
    network.request(
      { url: `${base}${path}`, method: 'GET', headers: [], body: null },
      `${base}/`,
      new AbortController().signal,
    );
  for (const interim of ['100', '103']) {
    const sent = performance.now();
    const answer = await get(`/${interim}`);
    const over = performance.now();
    assert.equal(answer.status, 200, interim);
    assert.equal(answer.cached, undefined);
    assert.ok(
      answer.interimAt! >= sent && answer.interimAt! < over - 20,
      `${interim}: ${sent} ${answer.interimAt} ${over}`,
    );
  }
  assert.equal((await get('/none')).interimAt, undefined);
  const again = await get('/none');
  assert.ok(again.cached === 'disk' || again.cached === 'memory');
});

test("an assertion undici's parser fails on a 101 it did not ask for is a parse failure, whatever its message says", async () => {
  // Node 24's undici asserts with no message, so the error says only
  // `false == true`, and its stack names the parser's `onUpgrade`: taken
  // for no parse failure, the 101 test above failed on Node 24 alone
  const { parseFailed } = await import('../../src/html/lenient-http.js');
  const failure = (message: string, stack: string) => {
    const cause = Object.assign(new Error(message), {
      code: 'ERR_ASSERTION',
      stack,
    });
    return Object.assign(new TypeError('fetch failed'), { cause });
  };
  assert.ok(
    parseFailed(
      failure(
        'false == true',
        'AssertionError: false == true\n    at Parser.onUpgrade (node:internal/deps/undici/undici:7616:9)',
      ),
    ),
    "Node 24's",
  );
  assert.ok(
    parseFailed(failure('assert(upgrade)', 'AssertionError')),
    'one that names the upgrade',
  );
  assert.ok(
    !parseFailed(
      failure('false == true', 'AssertionError\n    at Parser.onBody'),
    ),
    'and another assertion is not',
  );
});

test("a redirect's Location is read as bytes, each past ASCII percent-encoded as it is", async (t) => {
  // whatwg/fetch#883, as every browser does it: WPT's
  // redirect-location-escape read the UTF-8 of a snowman as three Latin-1
  // characters, and went to `%C3%A2%C2%98%C2%83`
  const { locationText, redirectOf } =
    await import('../../src/html/scripts/fetch-hops.js');
  assert.equal(locationText('top.txt?\xe2\x98\x83'), 'top.txt?%E2%98%83');
  assert.equal(locationText('top.txt?%\xe2\x98\x83'), 'top.txt?%%E2%98%83');
  assert.equal(locationText('top.txt?\xff'), 'top.txt?%FF', 'no UTF-8 at all');
  assert.equal(locationText('a?%e2%98%83'), 'a?%e2%98%83', 'as it is');
  assert.equal(locationText('a?☃'), 'a?%E2%98%83', 'decoded already');
  assert.equal(
    redirectOf(302, [['location', '/x?\xe9']]),
    '/x?%E9',
    'and a hop the page follows reads it so',
  );

  const server = createServer((req, res) => {
    if (req.url === '/from') {
      res.writeHead(302, { location: '/to?\xe2\x98\x83' });
      res.end();
    } else {
      res.end(req.url);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({ cookies: new CookieJar() });
  const response = await network.request(
    { url: `${base}/from`, method: 'GET', headers: [], body: null },
    `${base}/`,
    new AbortController().signal,
  );
  assert.equal(response.url, `${base}/to?%E2%98%83`);
});

test('a navigation a document starts is referred by it, under its policy, at each hop', async (t) => {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(`${req.url} ${req.headers.referer ?? '-'}`);
    if (req.url === '/hop') {
      res.writeHead(302, { location: '/end' });
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<p>end</p>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({ connectTimeout: null });
  const from = `${origin}/from?q=1`;
  await network.html(`${origin}/hop`, {
    source: {
      origin,
      user: true,
      referrer: from,
      referrerPolicy: 'unsafe-url',
    },
  });
  await network.html(`${origin}/end`, {
    source: { origin, user: true, referrer: from, referrerPolicy: 'origin' },
  });
  await network.html(`${origin}/end`, {
    source: { origin, user: true },
  });
  assert.deepEqual(seen, [
    `/hop ${from}`,
    `/end ${from}`,
    `/end ${origin}/`,
    '/end -',
  ]);
});

test('a redirect to a URL with a name in it is followed with no name in it, and a CORS request to another origin so is refused', async (t) => {
  // WPT's fetch/security/redirect-to-url-with-credentials: the runtime's
  // `fetch` takes no URL that has credentials, so every such redirect failed
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(`${req.url} ${req.headers.authorization ?? '-'}`);
    const port = (server.address() as AddressInfo).port;
    if (req.url === '/a.png') {
      res.writeHead(302, { location: `http://u:p@127.0.0.1:${port}/b.png` });
    } else if (req.url === '/away.png') {
      res.writeHead(302, { location: `http://u:p@localhost:${port}/b.png` });
    } else {
      res.writeHead(200, {
        'content-type': 'image/png',
        'access-control-allow-origin': '*',
      });
    }
    res.end();
  });
  await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({ connectTimeout: null });
  const loaded = await network.load(`${origin}/a.png`, 'image', `${origin}/`);
  assert.ok('fetched' in loaded, 'followed');
  assert.equal(loaded.fetched.url, `${origin}/b.png`);
  assert.deepEqual(seen, ['/a.png -', '/b.png -']);
  const cors = { origin, mode: 'anonymous' as const };
  const refused = await network.load(
    `${origin}/away.png`,
    'image',
    `${origin}/`,
    undefined,
    cors,
  );
  assert.ok(!('fetched' in refused), 'refused');
});

test('an image asked for with no CORS says the way its redirects took it, for the canvas it is drawn on', async (t) => {
  // WPT's fetch/images/canvas-remote-read-remote-image-redirect: the way
  // was recorded for a CORS request alone, so an image that left the
  // page's origin and came home read as the page's own
  const server = createServer((req, res) => {
    if (req.url === '/a.png') res.writeHead(302, { location: '/b.png' });
    else res.writeHead(200, { 'content-type': 'image/png' });
    res.end();
  });
  await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({ connectTimeout: null });
  const loaded = await network.load(`${origin}/a.png`, 'image', `${origin}/`);
  assert.ok('fetched' in loaded);
  assert.deepEqual(loaded.fetched.through, [`${origin}/a.png`]);
  const result = resourceResult(loaded.fetched, 'image');
  assert.equal(result?.kind, 'image');
  assert.deepEqual(result && 'redirects' in result && result.redirects, [
    `${origin}/a.png`,
  ]);
});

test("an <img>'s image the server says is a page is an image, and an <object>'s a document", async (t) => {
  // the network's `onResource` asks which element the request is for
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(Buffer.from('89504e470d0a1a0a', 'hex'));
  });
  await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const answer = new HtmlNetwork({ connectTimeout: null }).resources(
    `${origin}/`,
  );
  const as = async (name: string) =>
    (
      await answer({
        url: `${origin}/${name}.png`,
        kind: 'image',
        element: new Element(name, {}),
      })
    )?.kind;
  assert.equal(await as('img'), 'image');
  assert.equal(await as('object'), 'document');
});

test("a document a <use> names an element of is read whatever type its markup is served as, where an <img>'s is a broken image", async (t) => {
  // WPT's use-external-html-resource: a sprite in an HTML page
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><svg xmlns="http://www.w3.org/2000/svg"></svg></html>');
  });
  await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork({ connectTimeout: null });
  const as = async (markup: boolean) =>
    (
      await network.resources(`${origin}/`)({
        url: `${origin}/sprite.html`,
        kind: 'image',
        element: new Element('svg', {}),
        ...(markup && { markup: true as const }),
      })
    )?.kind ?? null;
  assert.equal(await as(true), 'image');
  assert.equal(await as(false), null);
});

test("another origin's image it labels a page or JSON under nosniff is blocked, as CORB has it", async (t) => {
  const server = createServer((req, res) => {
    const type = new URL(req.url!, 'http://x').searchParams.get('type')!;
    res.writeHead(200, {
      'content-type': type,
      ...(!req.url!.includes('sniff=no') && {
        'x-content-type-options': 'nosniff',
      }),
    });
    res.end(Buffer.from('89504e470d0a1a0a', 'hex'));
  });
  await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
  t.after(() => server.close());
  const port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;
  const network = new HtmlNetwork({ connectTimeout: null });
  const as = async (page: string, query: string) =>
    (
      await network.resources(page)({
        url: `${origin}/a.png?${query.replace(/\+/g, '%2B')}`,
        kind: 'image',
        element: new Element('img', {}),
      })
    )?.kind ?? null;
  const other = `http://localhost:${port}/`;
  for (const type of ['text/html', 'application/json', 'text/blah+xml']) {
    assert.equal(await as(other, `type=${type}`), null, type);
    // its own origin's is the page's already
    assert.equal(await as(`${origin}/`, `type=${type}`), 'image', type);
  }
  // a type CORB does not protect, and no nosniff, is sniffed as an image
  assert.equal(await as(other, 'type=application/dash+xml'), 'image');
  assert.equal(await as(other, 'type=x/x'), 'image');
  assert.equal(await as(other, 'type=text/html&sniff=no'), 'image');
});

test("a document's no-cors load of another origin's resource is refused where its Cross-Origin-Resource-Policy names its own origin or site", async (t) => {
  // WPT's fetch/cross-origin-resource-policy/image-loads and script-loads:
  // only a page's own `fetch` was held to it
  const server = createServer((req, res) => {
    const policy = new URL(req.url ?? '/', 'http://x').searchParams.get('p');
    res.writeHead(200, {
      'content-type': 'image/png',
      ...(policy && { 'cross-origin-resource-policy': policy }),
    });
    res.end();
  });
  await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
  t.after(() => server.close());
  const port = (server.address() as AddressInfo).port;
  const mine = `http://127.0.0.1:${port}`;
  const other = `http://localhost:${port}`;
  const network = new HtmlNetwork({ connectTimeout: null });
  const got = async (url: string, cors = false) =>
    'fetched' in
    (await network.load(
      url,
      'image',
      `${other}/page`,
      undefined,
      cors ? { origin: other, mode: 'anonymous' } : undefined,
    ));
  assert.equal(await got(`${mine}/a?p=same-origin`), false, 'same-origin');
  assert.equal(await got(`${mine}/b?p=same-site`), false, 'same-site');
  assert.equal(await got(`${mine}/c?p=cross-origin`), true, 'cross-origin');
  assert.equal(await got(`${mine}/d`), true, 'none said');
  assert.equal(await got(`${other}/e?p=same-origin`), true, 'its own');
});

test("under a require-corp embedder policy a document's no-cors load of another origin's resource that names no Cross-Origin-Resource-Policy is refused", async (t) => {
  // Fetch 3.7, step 4: the document's embedder policy stands in for the
  // response's own (WPT's require-corp-cached-images)
  const server = createServer((req, res) => {
    const policy = new URL(req.url ?? '/', 'http://x').searchParams.get('p');
    res.writeHead(200, {
      'content-type': 'image/png',
      ...(policy && { 'cross-origin-resource-policy': policy }),
    });
    res.end();
  });
  await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
  t.after(() => server.close());
  const port = (server.address() as AddressInfo).port;
  const mine = `http://127.0.0.1:${port}`;
  const other = `http://localhost:${port}`;
  const network = new HtmlNetwork({ connectTimeout: null });
  const got = async (url: string, requireCorp: boolean) =>
    'fetched' in
    (await network.load(
      url,
      'image',
      `${other}/page`,
      undefined,
      undefined,
      undefined,
      requireCorp ? { requireCorp: true } : {},
    ));
  assert.equal(await got(`${mine}/a`, false), true, 'none said, no policy');
  assert.equal(await got(`${mine}/b`, true), false, 'none said, require-corp');
  assert.equal(
    await got(`${mine}/c?p=cross-origin`, true),
    true,
    'cross-origin said',
  );
  assert.equal(await got(`${other}/d`, true), true, 'its own');
});

test("a subresource's URL credentials go as Basic where a 401 asks for them, and what got past it is sent for that directory from then on", async (t) => {
  // WPT's fetch/http-cache/basic-auth-cache-test: an `<img>` of
  // `http://user:pass@…` failed to load, since no transport takes a URL with
  // credentials in it, and one with none after it had no entry to send
  const seen: { url: string; auth: string | null }[] = [];
  const server = createServer((req, res) => {
    const auth = req.headers.authorization ?? null;
    seen.push({ url: req.url ?? '', auth });
    if (req.url?.startsWith('/locked/')) {
      if (auth !== 'Basic dGVzdHVzZXI6dGVzdHBhc3M=') {
        res.writeHead(401, { 'www-authenticate': 'Basic' });
        res.end();
        return;
      }
    }
    res.writeHead(200, { 'content-type': 'image/png' });
    res.end('ok');
  });
  await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
  t.after(() => server.close());
  const port = (server.address() as AddressInfo).port;
  const network = new HtmlNetwork({ connectTimeout: null });
  const page = `http://127.0.0.1:${port}/page`;
  const got = async (url: string) =>
    'fetched' in (await network.load(url, 'image', page));
  assert.equal(
    await got(`http://testuser:testpass@127.0.0.1:${port}/locked/a.png`),
    true,
    'loaded with the credentials its URL had',
  );
  assert.deepEqual(
    seen.map(({ url, auth }) => [url, auth]),
    [
      ['/locked/a.png', null],
      ['/locked/a.png', 'Basic dGVzdHVzZXI6dGVzdHBhc3M='],
    ],
    'asked with none first, then with them once a 401 asked',
  );
  seen.length = 0;
  assert.equal(
    await got(`http://127.0.0.1:${port}/locked/b.png`),
    true,
    'loaded with none in its URL',
  );
  assert.deepEqual(
    seen.map(({ auth }) => auth),
    ['Basic dGVzdHVzZXI6dGVzdHBhc3M='],
    'the entry sent from the start',
  );
  seen.length = 0;
  await got(`http://127.0.0.1:${port}/open/c.png`);
  assert.deepEqual(
    seen.map(({ auth }) => auth),
    [null],
    'and not outside its directory',
  );
});

test("a page's remote video reaches the player in byte ranges through the relay, whether its origin answers ranges or sends the whole file", async () => {
  // AVFoundation gives up on an MP4 whose server answers a range with the
  // whole file and a 200 ("Operation Stopped"), as chrome.dev's does
  const body = new Uint8Array(100_000).map((_, i) => i % 251);
  const seen: { path: string; range: string | null; cookie: string | null }[] =
    [];
  const server = createServer((req, res) => {
    const range = req.headers.range ?? null;
    seen.push({ path: req.url!, range, cookie: req.headers.cookie ?? null });
    const m =
      req.url!.startsWith('/ranged') &&
      range &&
      /bytes=(\d+)-(\d*)/.exec(range);
    if (m) {
      const a = Number(m[1]);
      const b = m[2] ? Number(m[2]) : body.length - 1;
      res.writeHead(206, {
        'content-type': 'video/mp4',
        'accept-ranges': 'bytes',
        'content-range': `bytes ${a}-${b}/${body.length}`,
        'content-length': b - a + 1,
      });
      res.end(body.subarray(a, b + 1));
      return;
    }
    res.writeHead(200, {
      'content-type': 'video/mp4',
      'content-length': body.length,
    });
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const jar = new CookieJar();
  jar.setDocumentCookie(`${origin}/`, 'session=1', null);
  const network = new HtmlNetwork({ cookies: jar });
  try {
    for (const kind of ['whole', 'ranged']) {
      const at = await network.playerUrl(
        `${origin}/${kind}/clip.mp4`,
        `${origin}/page`,
      );
      assert.match(at, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/clip\.mp4$/);
      assert.strictEqual(
        await network.playerUrl(`${origin}/${kind}/clip.mp4`, `${origin}/page`),
        at,
        'the same file is one relay',
      );
      const first = await fetch(at, { headers: { range: 'bytes=0-1' } });
      assert.strictEqual(first.status, 206, kind);
      assert.strictEqual(
        first.headers.get('content-range'),
        `bytes 0-1/${body.length}`,
      );
      assert.deepStrictEqual(
        [...new Uint8Array(await first.arrayBuffer())],
        [0, 1],
      );
      const middle = await fetch(at, {
        headers: { range: 'bytes=50000-50009' },
      });
      assert.strictEqual(middle.status, 206);
      assert.deepStrictEqual(
        [...new Uint8Array(await middle.arrayBuffer())],
        [...body.subarray(50000, 50010)],
      );
      const head = await fetch(at, {
        method: 'HEAD',
        headers: { range: 'bytes=0-' },
      });
      assert.strictEqual(
        head.headers.get('content-length'),
        String(body.length),
      );
    }
    // the origin that sends the whole file is asked once; the one that
    // answers ranges is asked each time, with the player's range
    const whole = seen.filter((s) => s.path.startsWith('/whole'));
    assert.strictEqual(whole.length, 1);
    const ranged = seen.filter((s) => s.path.startsWith('/ranged'));
    assert.deepStrictEqual(
      ranged.map((s) => s.range),
      ['bytes=0-1', 'bytes=50000-50009', 'bytes=0-'],
    );
    assert.ok(
      seen.every((s) => s.cookie === 'session=1'),
      "the page's cookies",
    );
  } finally {
    server.close();
  }
});

test("a video's sources and canPlayType go by what the platform's player says of a type's codecs, and by the container where it cannot say", async () => {
  // chrome.dev/css-wrapped-2026 lists each video's AV1 MP4 before its
  // H.264 one: a Mac with no AV1 decoder was handed the AV1 file and drew
  // nothing, where a browser plays the first source it can decode
  const AV1 = 'video/mp4; codecs="av01.0.05M.10"';
  const H264 = 'video/mp4; codecs="avc1.42E01E"';
  const page = 'https://example.test/';
  const url = 'https://example.test/v.mp4';
  const m1 = (type: string) => !/av01/.test(type);
  assert.strictEqual(videoSource(url, AV1, page, m1), null, 'passed over');
  assert.strictEqual(videoSource(url, H264, page, m1), url);
  assert.strictEqual(videoSource(url, undefined, page, m1), url, 'no type');
  assert.strictEqual(canPlayMedia(AV1, m1), '');
  assert.strictEqual(canPlayMedia(H264, m1), 'probably');
  assert.strictEqual(canPlayMedia('video/mp4', m1), 'maybe');
  // a player that cannot say leaves the container to decide, as before
  const unsure = () => null;
  assert.strictEqual(videoSource(url, AV1, page, unsure), url);
  assert.strictEqual(canPlayMedia(AV1, unsure), 'maybe');
  assert.strictEqual(canPlayMedia(AV1), 'maybe');
  // by its codecs where the player is not asked (WPT's canPlayType)
  assert.deepEqual(
    [
      H264,
      'video/mp4; codecs="mp4a.40.2, avc1.42E01E"',
      'audio/wav; codecs="1"',
      'video/mp4; codecs="avc1.42E01E, av01.0.05M.08"',
      'video/mp4;codecs=',
      'video/mp4; codecs="bogus"',
      'video/mp4; codecs="avc1.42E01E, bogus"',
      'video/webm; codecs="vp8"',
    ].map((type) => canPlayMedia(type)),
    ['probably', 'probably', 'probably', 'maybe', 'maybe', '', '', ''],
  );
  assert.strictEqual(canPlayMedia('video/webm', unsure), '');
  assert.strictEqual(canPlayMedia(''), '');
  // and the network's onResource hands the next source on, read through
  // the relay
  const network = new HtmlNetwork();
  const ask = network.resources(page, { video: true, canPlayType: m1 });
  assert.strictEqual(ask({ kind: 'video', url, type: AV1 } as never), null);
  const answer = (await ask({ kind: 'video', url, type: H264 } as never)) as {
    kind: string;
    src: string;
  };
  assert.strictEqual(answer.kind, 'video');
  assert.strictEqual(answer.src, await network.playerUrl(url, page));
});
