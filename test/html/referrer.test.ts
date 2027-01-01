import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import {
  determineReferrer,
  referrerPolicyOfHeaders,
  referrerPolicyOfMeta,
} from '../../src/html/referrer.js';
import { HtmlNetwork } from '../../src/html/network.js';
import type { HtmlTransport } from '../../src/html/network.js';
import React from 'react';
import { act, renderX11, waitFor } from 'react-x11/test';
import { Html } from '../../src/html/index.js';
import type { FetchRequest, FetchResponse } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { findById, render, view } from './harness.js';

const PAGE = 'https://user:pw@a.example/dir/page?q=1#frag';

test('each policy says what it says, of the same origin, another and an insecure one', () => {
  const same = 'https://a.example/x';
  const other = 'https://b.example/x';
  const insecure = 'http://b.example/x';
  const full = 'https://a.example/dir/page?q=1';
  const origin = 'https://a.example/';
  const rows: [string, string | null, string | null, string | null][] = [
    // policy, same origin, another, an insecure one
    ['', full, origin, null],
    ['strict-origin-when-cross-origin', full, origin, null],
    ['no-referrer', null, null, null],
    ['no-referrer-when-downgrade', full, full, null],
    ['same-origin', full, null, null],
    ['origin', origin, origin, origin],
    ['strict-origin', origin, origin, null],
    ['origin-when-cross-origin', full, origin, origin],
    ['unsafe-url', full, full, full],
  ];
  for (const [policy, a, b, c] of rows) {
    const p = policy as Parameters<typeof determineReferrer>[2];
    assert.deepEqual(
      [
        determineReferrer(PAGE, same, p),
        determineReferrer(PAGE, other, p),
        determineReferrer(PAGE, insecure, p),
      ],
      [a, b, c],
      policy || '(none)',
    );
  }
  // nothing of a page that is not the web's
  assert.equal(determineReferrer('about:blank', same, 'unsafe-url'), null);
  // a blank is trustworthy, and another origin (Secure Contexts 3.1)
  assert.equal(
    determineReferrer(PAGE, 'about:blank', 'strict-origin-when-cross-origin'),
    `${new URL(PAGE).origin}/`,
  );
  assert.equal(determineReferrer('data:,x', same, 'unsafe-url'), null);
  // a URL past 4096 goes as its origin
  const long = `https://a.example/${'x'.repeat(5000)}`;
  assert.equal(determineReferrer(long, same, 'unsafe-url'), origin);
});

test("a header's last policy it knows is the one, and a meta's old words are read", () => {
  assert.equal(
    referrerPolicyOfHeaders([
      ['Referrer-Policy', 'no-referrer, origin'],
      ['referrer-policy', 'unsafe-url, a-policy-from-the-future'],
    ]),
    'unsafe-url',
  );
  assert.equal(referrerPolicyOfHeaders([['referrer-policy', 'nonsense']]), '');
  // a member that is no token fails the whole list, every field of it
  // (WPT referrer-policy/generic/multiple-headers-one-invalid)
  assert.equal(
    referrerPolicyOfHeaders([
      ['Referrer-Policy', 'origin'],
      ['Referrer-Policy', 'origin no-referrer'],
    ]),
    '',
  );
  assert.equal(
    referrerPolicyOfHeaders([['referrer-policy', ' , origin ,']]),
    'origin',
  );
  assert.equal(referrerPolicyOfMeta(' Never '), 'no-referrer');
  assert.equal(referrerPolicyOfMeta('always'), 'unsafe-url');
  assert.equal(
    referrerPolicyOfMeta('origin-when-crossorigin'),
    'origin-when-cross-origin',
  );
  assert.equal(referrerPolicyOfMeta('same-origin'), 'same-origin');
});

test("a resource's Referer is worked out at each hop, from what the one before came to, under a policy a redirect may change", async () => {
  const seen = new Map<string, string | undefined>();
  const routes: Record<string, [string, string?]> = {
    // same origin, then another, then home again
    'https://a.example/img': ['https://b.example/img'],
    'https://b.example/img': ['https://a.example/back'],
    // a redirect that says a policy of its own
    'https://a.example/says': ['https://a.example/after', 'no-referrer'],
  };
  const fetch: HtmlTransport = async (url, init) => {
    seen.set(url, init.headers.referer);
    const to = routes[url];
    if (to) {
      const headers: Record<string, string> = { location: to[0] };
      if (to[1]) headers['referrer-policy'] = to[1];
      return new Response(null, { status: 302, headers });
    }
    return new Response('x', { headers: { 'content-type': 'image/png' } });
  };
  const network = new HtmlNetwork({ fetch });
  const page = 'https://a.example/dir/page';
  await network.resource(
    'https://a.example/img',
    'image',
    page,
    undefined,
    undefined,
    undefined,
    {
      referrerPolicy: 'origin-when-cross-origin',
    },
  );
  assert.deepEqual(
    [
      seen.get('https://a.example/img'),
      seen.get('https://b.example/img'),
      // still the origin: the referrer is what the hop before came to
      seen.get('https://a.example/back'),
    ],
    [page, 'https://a.example/', 'https://a.example/'],
  );
  await network.resource('https://a.example/says', 'image', page);
  assert.deepEqual(
    [seen.get('https://a.example/says'), seen.get('https://a.example/after')],
    [page, undefined],
  );
});

test("a page's request sends the Referer its host worked out, and none where it said none", async () => {
  const seen = new Map<string, string | undefined>();
  const fetch: HtmlTransport = async (url, init) => {
    seen.set(url, init.headers.referer);
    return new Response('x');
  };
  const network = new HtmlNetwork({ fetch });
  const signal = new AbortController().signal;
  const page = 'https://a.example/dir/page';
  const ask = (url: string, referrer?: string | null) =>
    network.request(
      {
        url,
        method: 'GET',
        headers: [['referer', 'https://forged.example/']],
        body: null,
        ...(referrer !== undefined ? { referrer } : {}),
      },
      page,
      signal,
    );
  await ask('https://a.example/one');
  await ask('https://a.example/two', 'https://a.example/');
  await ask('https://a.example/three', null);
  assert.deepEqual(
    [
      seen.get('https://a.example/one'),
      seen.get('https://a.example/two'),
      seen.get('https://a.example/three'),
    ],
    [page, 'https://a.example/', undefined],
  );
});

test("a request that says the policy its Referer is made under has it worked out again at each redirect the network follows, and one that says none carries the first hop's", async () => {
  const seen = new Map<string, string | undefined>();
  const routes: Record<string, [string, string?]> = {
    'https://a.example/one': ['https://b.example/one'],
    'https://b.example/one': ['https://a.example/back'],
    'https://a.example/says': ['https://a.example/after', 'no-referrer'],
    'https://a.example/plain': ['https://b.example/plain'],
  };
  const fetch: HtmlTransport = async (url, init) => {
    seen.set(url, init.headers.referer);
    const to = routes[url];
    if (to) {
      const headers: Record<string, string> = { location: to[0] };
      if (to[1]) headers['referrer-policy'] = to[1];
      return new Response(null, { status: 302, headers });
    }
    return new Response('x');
  };
  const network = new HtmlNetwork({ fetch });
  const signal = new AbortController().signal;
  const page = 'https://a.example/dir/page';
  const ask = (url: string, more: { referrerPolicy?: string } = {}) =>
    network.request(
      {
        url,
        method: 'GET',
        headers: [],
        body: null,
        referrer: page,
        mode: 'no-cors',
        ...more,
      },
      page,
      signal,
    );
  await ask('https://a.example/one', {
    referrerPolicy: 'origin-when-cross-origin',
  });
  assert.deepEqual(
    [
      seen.get('https://a.example/one'),
      seen.get('https://b.example/one'),
      // the origin still: what the hop before came to
      seen.get('https://a.example/back'),
    ],
    [page, 'https://a.example/', 'https://a.example/'],
  );
  // a redirect's own policy over the request's
  await ask('https://a.example/says', { referrerPolicy: 'unsafe-url' });
  assert.deepEqual(
    [seen.get('https://a.example/says'), seen.get('https://a.example/after')],
    [page, undefined],
  );
  // a request that names no policy carries what it was handed throughout
  await ask('https://a.example/plain');
  assert.deepEqual(
    [seen.get('https://a.example/plain'), seen.get('https://b.example/plain')],
    [page, page],
  );
  // and one that names a policy and no referrer has its client's under it
  await network.request(
    {
      url: 'https://a.example/bare',
      method: 'GET',
      headers: [],
      body: null,
      referrerPolicy: 'origin',
    },
    page,
    signal,
  );
  assert.equal(seen.get('https://a.example/bare'), 'https://a.example/');
});

(SCRIPTS_CONTAINED ? test : test.skip)(
  "a worker's own script is asked for with its owner's Referer, under the policy its owner had as it made the worker: a shared worker's as a dedicated one's",
  { timeout: 60_000 },
  async () => {
    /** What each worker's script was asked for with, of a document whose
     *  head is `head` and whose script runs `script` first. */
    const run = async (head: string, script = '') => {
      const asked = new Map<string, FetchRequest>();
      const result = await renderX11(
        React.createElement(Html, {
          source:
            `<!doctype html><html><head>${head}</head><body><script>` +
            script +
            // from the root, since a moved address is what a relative URL
            // resolves against
            "new Worker('/dir/w.js'); new SharedWorker('/dir/s.js');" +
            // a policy the document says later, under which a second
            // connection to the shared worker asks for nothing again
            "document.head.insertAdjacentHTML('beforeend', '<meta name=referrer content=unsafe-url>');" +
            "new SharedWorker('/dir/s.js');" +
            '</script></body></html>',
          partial: false,
          baseUrl: 'https://a.example/dir/page.html?q=1#f',
          scripts: {
            fetch: async (request: FetchRequest): Promise<FetchResponse> => {
              const path = new URL(request.url).pathname;
              if (!asked.has(path)) asked.set(path, request);
              else asked.set(`${path} again`, request);
              return {
                url: request.url,
                status: 200,
                statusText: 'OK',
                redirected: false,
                headers: [['content-type', 'text/javascript']],
                body: '',
                type: 'basic',
              };
            },
          },
        }),
        { backend: 'mock' },
      );
      const end = Date.now() + 20_000;
      while (
        !(asked.has('/dir/w.js') && asked.has('/dir/s.js')) &&
        Date.now() < end
      ) {
        await act(() => new Promise((r) => setTimeout(r, 10)));
      }
      result.unmount();
      const of = (path: string) => {
        const request = asked.get(path);
        return request && [request.referrer, request.referrerPolicy];
      };
      assert.equal(asked.has('/dir/s.js again'), false);
      return [of('/dir/w.js'), of('/dir/s.js')];
    };
    // the document's <meta>
    assert.deepEqual(await run('<meta name="referrer" content="origin">'), [
      ['https://a.example/', 'origin'],
      ['https://a.example/', 'origin'],
    ]);
    assert.deepEqual(
      await run('<meta name="referrer" content="no-referrer">'),
      [
        [null, 'no-referrer'],
        [null, 'no-referrer'],
      ],
    );
    // and its address as its script left it, under the default policy
    const moved = 'https://a.example/' + 'A'.repeat(4100);
    assert.deepEqual(
      await run('', `history.replaceState(null, '', '/moved?x#y');`),
      [
        ['https://a.example/moved?x', ''],
        ['https://a.example/moved?x', ''],
      ],
    );
    // past 4096 characters, its origin
    assert.deepEqual(
      await run(
        '',
        `history.replaceState(null, '', ${JSON.stringify(moved)});`,
      ),
      [
        ['https://a.example/', ''],
        ['https://a.example/', ''],
      ],
    );
  },
);

test("<Html> asks for what an element loads under its referrerpolicy, else the document's: its <meta>, then its response's", async () => {
  const run = async (head: string, headers?: [string, string][]) => {
    const asked = new Map<string, string | undefined>();
    await render(
      `<html><head>${head}</head><body>` +
        '<img src="https://a.example/plain.png">' +
        '<img src="https://a.example/own.png" referrerpolicy="unsafe-url">' +
        // SVG 2, 12.3; WPT's svg/embedded/image-referrerpolicy
        '<svg><image href="https://a.example/drawn.png" ' +
        'referrerpolicy="same-origin" /></svg></body></html>',
      400,
      {
        baseUrl: 'https://a.example/',
        ...(headers ? { headers } : {}),
        onResource: (r: { url: string; referrerPolicy?: string }) => {
          asked.set(r.url, r.referrerPolicy);
          return null;
        },
      },
    );
    return [
      asked.get('https://a.example/plain.png'),
      asked.get('https://a.example/own.png'),
      asked.get('https://a.example/drawn.png'),
    ];
  };
  assert.deepEqual(await run(''), [undefined, 'unsafe-url', 'same-origin']);
  assert.deepEqual(await run('', [['referrer-policy', 'origin']]), [
    'origin',
    'unsafe-url',
    'same-origin',
  ]);
  // a <meta> over the response's, the last that says one
  assert.deepEqual(
    await run(
      '<meta name="referrer" content="never">' +
        '<meta name="referrer" content="nonsense">',
      [['referrer-policy', 'origin']],
    ),
    ['no-referrer', 'unsafe-url', 'same-origin'],
  );
});

test("what a fetched stylesheet names is asked for with the sheet as its referrer, under the sheet's own policy and not its document's", async () => {
  const asked = new Map<string, { referrer?: string; policy?: string }>();
  const sheets: Record<string, [string, [string, string][]]> = {
    'https://b.example/a.css': [
      "@import url('i.css');" +
        '.x { background-image: url(x.png) }' +
        "@font-face { font-family: F; src: url('f.woff') }" +
        '.y { fill: url(#local) }' +
        // and the document a drawing's paint server is in, which is asked
        // for without its fragment
        '.p { fill: url(paint.svg#g) }',
      [['Referrer-Policy', 'unsafe-url']],
    ],
    // a sheet that says no policy goes under the default, not its importer's
    'https://b.example/i.css': ['.z { background-image: url(z.png) }', []],
  };
  await render(
    '<html><head><meta name="referrer" content="never">' +
      '<link rel="stylesheet" href="https://b.example/a.css">' +
      '<style>.w { background-image: url(https://a.example/w.png) }</style>' +
      '</head><body><div class="x"></div><div class="z"></div>' +
      '<div class="w" style="font-family: F">F</div>' +
      '<svg width="20" height="20"><rect class="p" width="20" height="20"/></svg>' +
      '</body></html>',
    400,
    {
      baseUrl: 'https://a.example/',
      onResource: (r: {
        url: string;
        kind: string;
        referrer?: string;
        referrerPolicy?: string;
      }) => {
        asked.set(r.url, { referrer: r.referrer, policy: r.referrerPolicy });
        const sheet = sheets[r.url];
        return sheet && r.kind === 'stylesheet'
          ? { kind: 'stylesheet', text: sheet[0], headers: sheet[1] }
          : null;
      },
    },
  );
  const of = (referrer: string, policy: string) => ({ referrer, policy });
  // the sheet itself, under its document's
  assert.deepEqual(asked.get('https://b.example/a.css'), {
    referrer: undefined,
    policy: 'no-referrer',
  });
  assert.deepEqual(
    asked.get('https://b.example/i.css'),
    of('https://b.example/a.css', 'unsafe-url'),
  );
  assert.deepEqual(
    asked.get('https://b.example/x.png'),
    of('https://b.example/a.css', 'unsafe-url'),
  );
  assert.deepEqual(
    asked.get('https://b.example/f.woff'),
    of('https://b.example/a.css', 'unsafe-url'),
  );
  assert.deepEqual(
    asked.get('https://b.example/z.png'),
    of('https://b.example/i.css', 'strict-origin-when-cross-origin'),
  );
  await act(() => new Promise((ok) => setTimeout(ok, 20)));
  assert.deepEqual(
    asked.get('https://b.example/paint.svg'),
    of('https://b.example/a.css', 'unsafe-url'),
  );
  // a sheet the document holds is the document's
  assert.deepEqual(asked.get('https://a.example/w.png'), {
    referrer: undefined,
    policy: 'no-referrer',
  });
});

test("a url()'s referrer-policy() is its image's own policy, over its sheet's, its element's and its document's, and its cross-origin() asks by CORS", async () => {
  const asked = new Map<
    string,
    { referrer?: string; policy?: string; cors?: string }
  >();
  await render(
    '<html><head><meta name="referrer" content="never">' +
      '<link rel="stylesheet" href="https://b.example/a.css">' +
      '<style>.w { background-image: url("https://a.example/w.png" ' +
      'cross-origin(use-credentials) referrer-policy(unsafe-url)) }</style>' +
      '</head><body><div class="x"></div><div class="w"></div>' +
      '<img src="https://a.example/i.png" referrerpolicy="no-referrer" ' +
      'style="background-image: url(\'https://a.example/b.png\' referrer-policy(origin))">' +
      "<div style=\"background-image: image-set(url('https://c.example/s.png' " +
      'cross-origin(anonymous) referrer-policy(same-origin)) 1x)"></div>' +
      '</body></html>',
    400,
    {
      baseUrl: 'https://a.example/',
      onResource: (r: {
        url: string;
        kind: string;
        referrer?: string;
        referrerPolicy?: string;
        cors?: { mode: string };
      }) => {
        asked.set(r.url, {
          referrer: r.referrer,
          policy: r.referrerPolicy,
          cors: r.cors?.mode,
        });
        return r.url === 'https://b.example/a.css'
          ? {
              kind: 'stylesheet',
              text: '.x { background-image: url("x.png" referrer-policy(origin)) }',
              headers: [['Referrer-Policy', 'unsafe-url']],
            }
          : null;
      },
    },
  );
  // its sheet is still what referred it
  assert.deepEqual(asked.get('https://b.example/x.png'), {
    referrer: 'https://b.example/a.css',
    policy: 'origin',
    cors: undefined,
  });
  assert.deepEqual(asked.get('https://a.example/w.png'), {
    referrer: undefined,
    policy: 'unsafe-url',
    cors: 'use-credentials',
  });
  assert.equal(asked.get('https://a.example/b.png')?.policy, 'origin');
  assert.equal(asked.get('https://a.example/i.png')?.policy, 'no-referrer');
  assert.deepEqual(asked.get('https://c.example/s.png'), {
    referrer: undefined,
    policy: 'same-origin',
    cors: 'anonymous',
  });
});

(SCRIPTS_CONTAINED ? test : test.skip)(
  "a frame a redirect took to another origin says it was referred as that last request was, under the frame's policy",
  async () => {
    const logs: string[] = [];
    const sent: FetchRequest[] = [];
    const result = await renderX11(
      React.createElement(Html, {
        source:
          '<!doctype html><html><body><script>' +
          "addEventListener('message', function (e) { console.log('got ' + e.data); });" +
          '</script><iframe src="https://a.example/frame"></iframe></body></html>',
        partial: false,
        baseUrl: 'https://a.example/page?q',
        scripts: {
          log: (_level: string, text: string) => void logs.push(text),
          fetch: async (request: FetchRequest): Promise<FetchResponse> => {
            sent.push(request);
            return {
              url: 'https://b.example/landed',
              status: 200,
              statusText: 'OK',
              redirected: true,
              headers: [['content-type', 'text/html']],
              body: '<!doctype html><script>parent.postMessage(document.referrer, "*");</script>',
            };
          },
        },
      }),
      { backend: 'mock' },
    );
    const end = Date.now() + 5000;
    while (!logs.some((l) => l.startsWith('got ')) && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    // the first hop is the page's own origin's, the last another's
    const asked = sent.find((r) => r.url === 'https://a.example/frame');
    assert.equal(asked?.referrer, 'https://a.example/page?q');
    assert.equal(asked?.referrerPolicy, 'strict-origin-when-cross-origin');
    assert.ok(logs.includes('got https://a.example/'), logs.join('\n'));
    result.unmount();
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  "where a document's scripts run, what it asks for is under the policy its response said to the engine",
  async () => {
    const asked = new Map<string, string | undefined>();
    const result = await renderX11(
      React.createElement(Html, {
        source:
          '<!doctype html><html><body><img src="https://b.example/i.png">' +
          '</body></html>',
        partial: false,
        baseUrl: 'https://a.example/',
        onResource: (r: { url: string; referrerPolicy?: string }) => {
          asked.set(r.url, r.referrerPolicy);
          return null;
        },
        scripts: { headers: [['referrer-policy', 'no-referrer']] },
      }),
      { backend: 'mock' },
    );
    const end = Date.now() + 5000;
    while (!asked.has('https://b.example/i.png') && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    assert.equal(asked.get('https://b.example/i.png'), 'no-referrer');
    result.unmount();
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  "what a page asks for after its script moved its address is asked as the page's address is now, which its Referer says",
  async () => {
    const asked = new Map<string, string | undefined>();
    const result = await renderX11(
      React.createElement(Html, {
        source:
          '<!doctype html><html><body><script>' +
          "history.replaceState(null, '', '/moved/here?x#y');" +
          "var i = document.createElement('img'); i.src = '/late.png';" +
          'document.body.appendChild(i);' +
          '</script></body></html>',
        partial: false,
        baseUrl: 'https://a.example/first.html',
        onResource: (r: { url: string; client?: string }) => {
          asked.set(r.url, r.client);
          return null;
        },
        scripts: {},
      }),
      { backend: 'mock' },
    );
    const end = Date.now() + 5000;
    while (!asked.has('https://a.example/late.png') && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    assert.equal(
      asked.get('https://a.example/late.png'),
      'https://a.example/moved/here?x#y',
    );
    result.unmount();
  },
);

test('a stylesheet of another origin that was redirected refers what it names as it was asked for, and one CORS let through by where it landed', async () => {
  // WPT's service-workers fetch-request-css-base-url: where a redirect of
  // another origin led is not the page's to learn
  const asked = new Map<string, string | undefined>();
  await render(
    '<html><head>' +
      '<link rel="stylesheet" href="https://b.example/to-a">' +
      '<link rel="stylesheet" href="https://b.example/to-b" crossorigin>' +
      '</head><body><div class="a"></div><div class="b"></div></body></html>',
    400,
    {
      baseUrl: 'https://a.example/',
      documentOrigin: () => 'https://a.example',
      onResource: (r: { url: string; kind: string; referrer?: string }) => {
        asked.set(r.url, r.referrer);
        const name = /to-(.)$/.exec(r.url)?.[1];
        return name
          ? {
              kind: 'stylesheet',
              text: `.${name} { background-image: url(${name}.png) }`,
              url: `https://b.example/secret/${name}.css`,
              redirects: [r.url],
            }
          : null;
      },
    },
  );
  assert.equal(
    asked.get('https://b.example/secret/a.png'),
    'https://b.example/to-a',
  );
  assert.equal(
    asked.get('https://b.example/secret/b.png'),
    'https://b.example/secret/b.css',
  );
});

test("an @import's and a font's url() modifiers say how each is asked for, and an integrity() that its body is not refuses it", async () => {
  const asked = new Map<string, { policy?: string; cors?: string }>();
  const green = 'p { color: rgb(0, 128, 0) }';
  const hash = (text: string) =>
    `sha256-${createHash('sha256').update(text).digest('base64')}`;
  const { node } = await render(
    '<html><head><style>' +
      '@import url("https://b.example/a.css" cross-origin(use-credentials) ' +
      `referrer-policy(origin) integrity("${hash(green)}"));` +
      `@import url("https://a.example/b.css" integrity("${hash('other')}"));` +
      '@import url("https://b.example/c.css" cross-origin(anonymous));' +
      '@font-face { font-family: F; src: url("https://b.example/f.woff" ' +
      'cross-origin(use-credentials) referrer-policy(no-referrer)) }' +
      '@font-face { font-family: G; src: url("https://b.example/g.woff" ' +
      'cross-origin(never)), url("https://b.example/h.woff") }' +
      '</style></head><body><p id="p">x</p><i style="font-family: F">F</i>' +
      '<b style="font-family: G">G</b></body></html>',
    400,
    {
      baseUrl: 'https://a.example/',
      onResource: (r: {
        url: string;
        kind: string;
        referrerPolicy?: string;
        cors?: { mode: string };
      }) => {
        asked.set(r.url, { policy: r.referrerPolicy, cors: r.cors?.mode });
        const headers = [
          ['Access-Control-Allow-Origin', 'https://a.example'],
          ['Access-Control-Allow-Credentials', 'true'],
        ];
        if (r.url.endsWith('/a.css')) {
          return { kind: 'stylesheet', text: green, headers };
        }
        if (r.url.endsWith('/b.css')) {
          return { kind: 'stylesheet', text: 'p { color: red !important }' };
        }
        // another origin's that lets nobody have it
        return r.url.endsWith('/c.css')
          ? {
              kind: 'stylesheet',
              text: 'p { color: blue !important }',
              headers: [],
            }
          : null;
      },
    },
  );
  const el = view(node);
  await waitFor(() =>
    assert.equal(
      el.computedStyle(findById(el.document, 'p')!)?.color,
      'rgb(0, 128, 0)',
      'the sheet whose body is what its integrity() says is in',
    ),
  );
  assert.deepEqual(asked.get('https://b.example/a.css'), {
    policy: 'origin',
    cors: 'use-credentials',
  });
  assert.equal(asked.get('https://b.example/c.css')?.cors, 'anonymous');
  assert.deepEqual(asked.get('https://b.example/f.woff'), {
    policy: 'no-referrer',
    cors: 'use-credentials',
  });
  // a source whose modifiers are none is no source, and the next is tried
  assert.equal(asked.has('https://b.example/g.woff'), false);
  assert.equal(asked.get('https://b.example/h.woff')?.cors, 'anonymous');
});
