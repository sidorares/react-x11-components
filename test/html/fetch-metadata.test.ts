import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

import { Element } from 'domhandler';

import {
  metadataHeaders,
  plainSite,
  trustworthy,
} from '../../src/html/fetch-metadata.js';
import type { ResourceClock } from '../../src/html/resource-timing.js';
import { HtmlNetwork } from '../../src/html/network.js';
import type { HtmlTransport } from '../../src/html/network.js';
import { keepingFetchMode } from '../../src/html/undici.js';

const PAGE = 'https://a.example/page';

test('Sec-Fetch-Site is reckoned over every URL on the way, and none goes to an insecure URL', () => {
  const fetch = {
    mode: 'cors' as const,
    destination: '',
    origin: 'https://a.example',
  };
  assert.deepEqual(metadataHeaders('https://a.example/x', fetch, []), {
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
  });
  assert.equal(
    metadataHeaders('https://www.a.example/x', fetch, [])['sec-fetch-site'],
    'same-site',
  );
  assert.equal(
    metadataHeaders('https://b.example/x', fetch, [])['sec-fetch-site'],
    'cross-site',
  );
  // back home after leaving the site is still a request that left it
  assert.equal(
    metadataHeaders('https://a.example/x', fetch, ['https://b.example/r'])[
      'sec-fetch-site'
    ],
    'cross-site',
  );
  assert.equal(
    metadataHeaders('https://a.example/x', fetch, ['https://www.a.example/r'])[
      'sec-fetch-site'
    ],
    'same-site',
  );
  // a site is its scheme too
  assert.equal(
    metadataHeaders(
      'https://a.example/x',
      { ...fetch, origin: 'http://a.example' },
      [],
    )['sec-fetch-site'],
    'cross-site',
  );
  // an opaque origin is the same as nothing
  assert.equal(
    metadataHeaders('https://a.example/x', { ...fetch, origin: 'null' }, [])[
      'sec-fetch-site'
    ],
    'cross-site',
  );
  assert.deepEqual(metadataHeaders('http://a.example/x', fetch, []), {});
  assert.ok(trustworthy('http://127.0.0.1:8/'));
  assert.ok(trustworthy('http://app.localhost/'));
  assert.ok(!trustworthy('http://a.example/'));
  assert.equal(plainSite('wss://x.y.example:9/'), 'https://y.example');
});

test("a navigation the user made is no site's, and says the user made it", () => {
  const headers = metadataHeaders(
    'https://a.example/',
    { mode: 'navigate', destination: 'document', origin: null, user: true },
    [],
  );
  assert.deepEqual(headers, {
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'none',
    'sec-fetch-user': '?1',
  });
  // only a navigation says so
  assert.equal(
    metadataHeaders(
      'https://a.example/',
      {
        mode: 'cors',
        destination: '',
        origin: 'https://a.example',
        user: true,
      },
      [],
    )['sec-fetch-user'],
    undefined,
  );
});

/** A network over a transport that answers from `routes` and notes what each
 *  request carried. */
function recording(routes: Record<string, string>): {
  network: HtmlNetwork;
  seen: Map<string, Record<string, string>>;
} {
  const seen = new Map<string, Record<string, string>>();
  const fetch: HtmlTransport = async (url, init) => {
    seen.set(url, { ...init.headers });
    const to = routes[url];
    if (to) {
      return new Response(null, { status: 302, headers: { location: to } });
    }
    return new Response('x', { headers: { 'content-type': 'image/png' } });
  };
  return { network: new HtmlNetwork({ fetch }), seen };
}

test('each hop of a resource says what it is for, and a redirect off the site or to insecure ground changes what it says', async () => {
  const { network, seen } = recording({
    'https://a.example/img': 'https://b.example/img',
    'https://b.example/img': 'http://c.example/img',
  });
  await network.resource('https://a.example/img', 'image', PAGE);
  assert.deepEqual(
    {
      dest: seen.get('https://a.example/img')!['sec-fetch-dest'],
      mode: seen.get('https://a.example/img')!['sec-fetch-mode'],
      site: seen.get('https://a.example/img')!['sec-fetch-site'],
    },
    { dest: 'image', mode: 'no-cors', site: 'same-origin' },
  );
  assert.equal(
    seen.get('https://b.example/img')!['sec-fetch-site'],
    'cross-site',
  );
  // a secure page's image is upgraded at an insecure hop (Mixed Content),
  // and so says what it is for there too
  assert.equal(seen.has('http://c.example/img'), false);
  assert.equal(
    seen.get('https://c.example/img')!['sec-fetch-site'],
    'cross-site',
  );
  // an insecure page's goes where it was sent, which hears none of it
  const plain = recording({ 'https://a.example/img': 'http://a.example/img' });
  await plain.network.resource(
    'https://a.example/img',
    'image',
    'http://a.example/page',
  );
  const insecure = plain.seen.get('http://a.example/img')!;
  assert.equal(
    Object.keys(insecure).some((k) => k.startsWith('sec-fetch-')),
    false,
    'an insecure URL hears none of it',
  );
});

test("a stylesheet's mode is its link's crossorigin to say, and what a link saves is no navigation", async () => {
  const { network, seen } = recording({});
  const mode = (path: string) => seen.get(`https://a.example/${path}`)!;
  for (const [path, attribs] of [
    ['plain.css', {}],
    ['cors.css', { crossorigin: '' }],
  ] as const) {
    await network.resource(
      `https://a.example/${path}`,
      'stylesheet',
      PAGE,
      undefined,
      undefined,
      undefined,
      { element: new Element('link', { ...attribs }) },
    );
  }
  assert.equal(mode('plain.css')['sec-fetch-mode'], 'no-cors');
  assert.equal(mode('cors.css')['sec-fetch-mode'], 'cors');
  await network.download(
    { url: 'https://a.example/file', filename: '' },
    new AbortController().signal,
    PAGE,
  );
  assert.equal(mode('file')['sec-fetch-mode'], 'no-cors');
  assert.equal(mode('file')['sec-fetch-dest'], 'empty');
});

test("a font is asked for by CORS whoever serves it, and a page's request says what the page made it as", async () => {
  const { network, seen } = recording({});
  await network.resource('https://a.example/f.woff2', 'font', PAGE);
  assert.equal(
    seen.get('https://a.example/f.woff2')!['sec-fetch-mode'],
    'cors',
  );
  assert.equal(
    seen.get('https://a.example/f.woff2')!['sec-fetch-dest'],
    'font',
  );

  await network.request(
    {
      url: 'https://www.a.example/w.js',
      method: 'GET',
      headers: [],
      body: null,
      mode: 'same-origin',
      destination: 'worker',
      // the host followed a redirect from another site here
      through: ['https://b.example/r'],
    },
    PAGE,
    new AbortController().signal,
  );
  const worker = seen.get('https://www.a.example/w.js')!;
  assert.deepEqual(
    [
      worker['sec-fetch-dest'],
      worker['sec-fetch-mode'],
      worker['sec-fetch-site'],
    ],
    ['worker', 'same-origin', 'cross-site'],
  );

  await network.request(
    { url: 'https://a.example/api', method: 'GET', headers: [], body: null },
    PAGE,
    new AbortController().signal,
  );
  const api = seen.get('https://a.example/api')!;
  assert.deepEqual(
    [api['sec-fetch-dest'], api['sec-fetch-mode'], api['sec-fetch-site']],
    ['empty', 'cors', 'same-origin'],
  );
  // what a page writes is no metadata of the browser's
  await network.request(
    {
      url: 'https://a.example/forged',
      method: 'GET',
      headers: [['sec-fetch-site', 'same-origin']],
      body: null,
    },
    'https://b.example/',
    new AbortController().signal,
  );
  assert.equal(
    seen.get('https://a.example/forged')!['sec-fetch-site'],
    'cross-site',
  );
});

test('a document the browser navigated to is no site’s, and one a page navigated to is reckoned from it', async () => {
  const { network, seen } = recording({});
  const signal = new AbortController().signal;
  await network.document('https://a.example/one', signal);
  const typed = seen.get('https://a.example/one')!;
  assert.deepEqual(
    [typed['sec-fetch-site'], typed['sec-fetch-user'], typed['sec-fetch-dest']],
    ['none', '?1', 'document'],
  );
  await network.document('https://a.example/two', signal, null, {
    initiator: 'https://b.example/',
  });
  const linked = seen.get('https://a.example/two')!;
  assert.deepEqual(
    [
      linked['sec-fetch-site'],
      linked['sec-fetch-user'],
      linked['sec-fetch-mode'],
    ],
    ['cross-site', undefined, 'navigate'],
  );
});

test('a request a redirect through another origin tainted is still of its origin for Sec-Fetch-Site', async () => {
  const { network, seen } = recording({});
  await network.request(
    {
      url: 'https://a.example/back',
      method: 'GET',
      headers: [],
      body: null,
      mode: 'no-cors',
      // tainted from here on, as Fetch has it
      opaqueOrigin: true,
      origin: 'https://a.example',
      through: ['https://a.example/x', 'https://www.a.example/r'],
    },
    PAGE,
    new AbortController().signal,
  );
  const back = seen.get('https://a.example/back')!;
  // a GET outside CORS says no `Origin` at all (Fetch 3.1)
  assert.equal(back.origin, undefined);
  assert.equal(back['sec-fetch-site'], 'same-site');
  assert.equal(back['sec-fetch-mode'], 'no-cors');
});

test("the runtime's fetch sends the Sec-Fetch-Mode a request says, not the cors it writes over it", async (t) => {
  const seen = new Map<string, string | undefined>();
  const server = createServer((req, res) => {
    const mode = req.headers['sec-fetch-mode'];
    seen.set(req.url ?? '', Array.isArray(mode) ? mode.join() : mode);
    res.setHeader('content-type', 'text/html');
    res.end('<!doctype html>');
  });
  await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
  t.after(() => server.close());
  // a loopback address is potentially trustworthy, so it is told the mode
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const network = new HtmlNetwork();
  const signal = new AbortController().signal;
  await network.request(
    {
      url: `${at}/no-cors`,
      method: 'GET',
      headers: [],
      body: null,
      mode: 'no-cors',
      origin: at,
    },
    `${at}/page`,
    signal,
  );
  await network.document(`${at}/navigate`, signal, null, {});
  assert.equal(seen.get('/no-cors'), 'no-cors');
  assert.equal(seen.get('/navigate'), 'navigate');
});

test('a request that says no Sec-Fetch-Mode leaves with none', () => {
  const sent: Array<{ headers?: unknown }> = [];
  const inner = {
    dispatch(options: { headers?: unknown }) {
      sent.push(options);
      return true;
    },
  };
  keepingFetchMode(() => inner, undefined).dispatch(
    { headers: { 'sec-fetch-mode': 'cors', accept: '*/*' } },
    {},
  );
  keepingFetchMode(() => inner, 'same-origin').dispatch(
    { headers: ['Sec-Fetch-Mode', 'cors', 'accept', '*/*'] },
    {},
  );
  assert.deepEqual(sent[0].headers, { accept: '*/*' });
  assert.deepEqual(sent[1].headers, [
    'accept',
    '*/*',
    'sec-fetch-mode',
    'same-origin',
  ]);
});

test("a worklet's module says it is the worklet's, and what an <embed> or an <object> asks for is a navigation of it", async () => {
  const { network, seen } = recording({});
  await network.resource(
    'https://a.example/w.js',
    'script',
    PAGE,
    undefined,
    { origin: 'https://a.example', mode: 'anonymous' },
    undefined,
    { destination: 'audioworklet' },
  );
  assert.equal(
    seen.get('https://a.example/w.js')!['sec-fetch-dest'],
    'audioworklet',
  );
  for (const tag of ['embed', 'object']) {
    const url = `https://a.example/${tag}.png`;
    await network.resource(
      url,
      'image',
      PAGE,
      undefined,
      undefined,
      undefined,
      {
        element: new Element(tag, {}),
      },
    );
    assert.deepEqual(
      [seen.get(url)!['sec-fetch-dest'], seen.get(url)!['sec-fetch-mode']],
      [tag, 'navigate'],
    );
  }
});

test("an <object>'s request is made once, for the image the store asks for and the frame a host loads", async () => {
  // WPT's fetch/metadata/object: the store's request and the frame's were
  // two, and record-header.py answers a key it has recorded with a 500
  const sent: string[] = [];
  const network = new HtmlNetwork({
    fetch: async (url) => {
      sent.push(url);
      return new Response('<p>hi', {
        headers: { 'content-type': 'text/html' },
      });
    },
  });
  const url = 'https://b.example/doc';
  const image = await network.resource(
    url,
    'image',
    PAGE,
    undefined,
    undefined,
    undefined,
    {
      element: new Element('object', {}),
    },
  );
  const frame = await network.request(
    {
      url,
      method: 'GET',
      headers: [],
      body: null,
      mode: 'navigate',
      destination: 'object',
      credentials: 'include',
    },
    PAGE,
    new AbortController().signal,
  );
  assert.deepEqual(sent, [url]);
  assert.equal(image?.type, 'text/html');
  assert.equal(new TextDecoder().decode(frame.bytes), '<p>hi');
  // and only once: a third asks again
  await network.request(
    {
      url,
      method: 'GET',
      headers: [],
      body: null,
      mode: 'navigate',
      destination: 'object',
      credentials: 'include',
    },
    PAGE,
    new AbortController().signal,
  );
  assert.equal(sent.length, 2);
});

test("the second asker of an <object>'s shared request is timed through the redirects it went through, where it saw the final hop alone", async () => {
  // WPT's resource-timing response-status-code.cross-origin-redirect: the
  // frame's entry said the final status where a redirect through another
  // origin makes it 0
  const network = new HtmlNetwork({
    fetch: async (url) =>
      url.endsWith('/start')
        ? new Response(null, {
            status: 302,
            headers: { location: 'https://b.example/end' },
          })
        : new Response('<p>hi', { headers: { 'content-type': 'text/html' } }),
  });
  const clock: ResourceClock = { start: 0, hops: [] };
  await network.resource(
    'https://a.example/start',
    'image',
    PAGE,
    undefined,
    undefined,
    undefined,
    { element: new Element('object', {}), timing: clock },
  );
  const told: string[] = [];
  await network.request(
    {
      url: 'https://a.example/start',
      method: 'GET',
      headers: [],
      body: null,
      mode: 'navigate',
      destination: 'object',
      credentials: 'include',
      nextHop: (to: string) => {
        told.push(to);
        return to;
      },
    },
    PAGE,
    new AbortController().signal,
  );
  assert.deepEqual(
    clock.hops.map((hop) => hop.url),
    ['https://a.example/start', 'https://b.example/end'],
  );
  assert.deepEqual(told, ['https://b.example/end']);
});

test("an <object>'s navigation to a download is not read whole to share it, so cancelling it leaves the rest unsent", async () => {
  // WPT's iframe_sandbox_navigation_download_block_downloads: the server
  // marks a download done once it has sent all of it, and read whole for a
  // second asker, a download the sandbox refused was sent to its end
  let finished = false;
  const network = new HtmlNetwork({
    fetch: async () => {
      let sent = 0;
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          await new Promise((r) => setTimeout(r, 20));
          controller.enqueue(new Uint8Array([10]));
          if (++sent === 10) {
            finished = true;
            controller.close();
          }
        },
      });
      return new Response(body, {
        headers: {
          'content-type': 'text/html',
          'content-disposition': 'attachment',
        },
      });
    },
  });
  const answer = await network.request(
    {
      url: 'https://b.example/download',
      method: 'GET',
      headers: [],
      body: null,
      stream: true,
      mode: 'navigate',
      destination: 'object',
      credentials: 'include',
    },
    PAGE,
    new AbortController().signal,
  );
  // the host refuses the download at its first chunk
  for await (const _ of answer.chunks ?? []) break;
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(finished, false);
});

test('a cross-site request that carries its cookies says Sec-Fetch-Storage-Access: none, and nothing else does', async () => {
  // WPT's fetch/metadata/generated: an image of another site's, a fetch of
  // one with credentials included, a frame's document
  const { network, seen } = recording({
    'https://www.a.example/hop': 'https://b.example/hop',
  });
  const access = (url: string) => seen.get(url)!['sec-fetch-storage-access'];
  await network.resource('https://b.example/img', 'image', PAGE);
  assert.equal(access('https://b.example/img'), 'none');
  await network.resource('https://www.a.example/img', 'image', PAGE);
  assert.equal(access('https://www.a.example/img'), undefined, 'same-site');
  // a hop that left the site says so from there on
  await network.resource('https://www.a.example/hop', 'image', PAGE);
  assert.equal(access('https://www.a.example/hop'), undefined);
  assert.equal(access('https://b.example/hop'), 'none');
  // CORS without credentials carries no cookies of another origin's
  await network.resource('https://b.example/f.woff2', 'font', PAGE, undefined, {
    origin: 'https://a.example',
    mode: 'anonymous',
  });
  assert.equal(access('https://b.example/f.woff2'), undefined);
  const ask = (url: string, credentials: 'include' | 'same-origin') =>
    network.request(
      { url, method: 'GET', headers: [], body: null, credentials },
      PAGE,
      new AbortController().signal,
    );
  await ask('https://b.example/included', 'include');
  assert.equal(access('https://b.example/included'), 'none');
  await ask('https://b.example/own', 'same-origin');
  assert.equal(access('https://b.example/own'), undefined);
  // a top-level navigation's cookies are its own site's
  await network.html('https://b.example/top', {
    source: { origin: 'https://a.example', user: false },
  });
  assert.equal(access('https://b.example/top'), undefined);
});

test("a form's POST a redirect through another origin tainted says Origin: null at the hops after, and one that never left keeps its origin", async () => {
  const seen = new Map<string, Record<string, string>>();
  const routes: Record<string, string> = {
    'https://a.example/out': 'https://b.example/r',
    'https://b.example/r': 'https://a.example/back',
    'https://a.example/stay': 'https://a.example/stayed',
  };
  const fetch: HtmlTransport = async (url, init) => {
    seen.set(url, { ...init.headers });
    const to = routes[url];
    if (to) {
      return new Response(null, { status: 308, headers: { location: to } });
    }
    return new Response('<!doctype html>', {
      headers: { 'content-type': 'text/html' },
    });
  };
  const network = new HtmlNetwork({ fetch });
  const post = (url: string) =>
    network.request(
      {
        url,
        method: 'POST',
        headers: [['content-type', 'application/x-www-form-urlencoded']],
        body: 'a=1',
        mode: 'navigate',
        destination: 'iframe',
        credentials: 'include',
      },
      'https://a.example/page',
      new AbortController().signal,
    );
  await post('https://a.example/out');
  assert.deepEqual(
    [
      'https://a.example/out',
      'https://b.example/r',
      'https://a.example/back',
    ].map((u) => seen.get(u)?.origin),
    ['https://a.example', 'https://a.example', 'null'],
  );
  await post('https://a.example/stay');
  assert.equal(
    seen.get('https://a.example/stayed')?.origin,
    'https://a.example',
  );
});
