import assert from 'node:assert/strict';
import { test } from 'node:test';

import React from 'react';
import { act, renderX11 } from 'react-x11/test';
import { Html } from '../../src/html/index.js';
import type { HtmlPrefetchRequest } from '../../src/html/index.js';
import { HtmlNetwork } from '../../src/html/network.js';
import type { HtmlTransport } from '../../src/html/network.js';
import type { HtmlServiceWorkers } from '../../src/html/service-workers.js';
import {
  parseNoVarySearch,
  sameModuloSearch,
} from '../../src/html/no-vary-search.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type { FetchRequest } from '../../src/html/scripts/host.js';
import { FONTS } from './harness.js';
import {
  matchesPredicate,
  parseRuleSet,
  speculationTags,
} from '../../src/html/scripts/speculation-rules.js';

const BASE = 'https://a.example/dir/page';
const ctx = {
  base: BASE,
  documentBase: () => BASE,
  validSelector: (s: string) => !s.includes('!'),
  pattern: (input: string | Record<string, string>) =>
    typeof input === 'string'
      ? { test: (url: string) => url.includes(input.replace('*', '')) }
      : null,
};

test('No-Vary-Search: what each header says, and what it makes the same', () => {
  const same = (nvs: string, a: string, b: string) =>
    sameModuloSearch(
      `https://a.example/p?${a}`,
      `https://a.example/p?${b}`,
      parseNoVarySearch(nvs),
    );
  // WPT's no-vary-search cases, a few of each kind
  assert.equal(same('params=("a")', 'a=2&b=3', 'b=3'), true);
  assert.equal(same('params("a")', 'a=2&b=3', 'b=2'), false);
  assert.equal(same('params=("a" "b")', 'a=2&b=3', 'b=2'), true);
  assert.equal(same('params', 'a=2&b=3', 'b=4&c=5'), true);
  assert.equal(same('key-order', 'c=4&b=3&a=2', 'a=2&c=5&b=3'), false);
  assert.equal(
    same('key-order', 'b=5&a=3&a=4&d=6&c=5&b=3', 'd=6&a=4&b=5&b=3&c=5&a=3'),
    false,
  );
  assert.equal(
    same('key-order=?1', 'b=5&a=3&a=4&d=6&c=5&b=3', 'd=6&a=3&b=5&b=3&c=5&a=4'),
    true,
  );
  assert.equal(same('key-order=?0', 'a=1&b=2', 'b=2&a=1'), false);
  assert.equal(same('params, except=("b")', 'a=1&b=2', 'b=2&c=3'), true);
  assert.equal(same('params, except=("b")', 'a=1&b=2', 'b=3'), false);
  // an `except` with no `params` says nothing, and so does a key it has not
  assert.equal(same('except=("b")', 'a=1', 'a=2'), false);
  assert.equal(same('params, other', 'a=1', 'a=2'), false);
  // a name is compared decoded
  assert.equal(same('params=("a%20b")', 'a+b=1', ''), true);
  // and the path is not the query
  assert.equal(
    sameModuloSearch(
      'https://a.example/p?a=1',
      'https://a.example/q?a=1',
      parseNoVarySearch('params'),
    ),
    false,
  );
});

test('a rule set: what is no rule is left out, and what is no rule set is an error', () => {
  const read = parseRuleSet(
    JSON.stringify({
      tag: 'set',
      prefetch: [
        {
          source: 'list',
          urls: ['next', 'javascript:x', 'https://b.example/'],
        },
        { urls: ['inferred'], tag: 'own', referrer_policy: 'no-referrer' },
        { source: 'list', urls: ['x'], invalid_key: 1 },
        { source: 'list', urls: ['x'], eagerness: 'soon' },
        { source: 'document', where: { selector_matches: 'a!' } },
        {
          where: {
            and: [
              { href_matches: '/dir/*' },
              { not: { selector_matches: '.no' } },
            ],
          },
          eagerness: 'immediate',
        },
      ],
    }),
    ctx,
  );
  assert.ok(!('error' in read));
  assert.deepEqual(
    read.prefetch.map((r) => [r.source, r.urls, r.tag, r.eagerness]),
    [
      [
        'list',
        ['https://a.example/dir/next', 'https://b.example/'],
        'set',
        'immediate',
      ],
      ['list', ['https://a.example/dir/inferred'], 'own', 'immediate'],
      ['document', [], 'set', 'immediate'],
    ],
  );
  assert.equal(read.prefetch[1].referrerPolicy, 'no-referrer');
  const where = read.prefetch[2].where!;
  assert.equal(
    matchesPredicate(where, 'https://a.example/dir/x', (s) => s === '.no'),
    false,
  );
  assert.equal(
    matchesPredicate(where, 'https://a.example/dir/x', () => false),
    true,
  );
  assert.ok('error' in parseRuleSet('[]', ctx));
  assert.ok('error' in parseRuleSet('{', ctx));
  assert.ok('error' in parseRuleSet('{"tag":"\\u00e9"}', ctx));
});

test('Sec-Speculation-Tags: deduped, sorted, null first and strings escaped', () => {
  assert.equal(speculationTags([null]), 'null');
  assert.equal(speculationTags(['b', 'a', 'b', null]), 'null, "a", "b"');
  assert.equal(speculationTags(['"\\']), '"\\"\\\\"');
});

test('a prefetch answers a navigation from the document that asked for it, once, by its URL or its No-Vary-Search', async () => {
  const sent: { url: string; purpose?: string; referer?: string }[] = [];
  const fetch: HtmlTransport = async (url, init) => {
    sent.push({
      url,
      purpose: init.headers['sec-purpose'],
      referer: init.headers.referer,
    });
    return new Response(`<p>${sent.length}`, {
      headers: {
        'content-type': 'text/html',
        'no-vary-search': 'params=("utm")',
      },
    });
  };
  const network = new HtmlNetwork({ fetch });
  const key = network.prefetch({
    url: 'https://a.example/next?x=1&utm=a',
    referrer: 'https://a.example/',
    initiator: 'https://a.example/',
    tags: 'null',
  });
  assert.equal(await network.prefetchStatus(key), 'ready');
  assert.deepEqual(sent, [
    {
      url: 'https://a.example/next?x=1&utm=a',
      purpose: 'prefetch',
      referer: 'https://a.example/',
    },
  ]);
  const source = { origin: 'https://a.example', user: false };
  // a navigation from a document that holds nothing goes to the network
  const other = await network.html('https://a.example/next?x=1&utm=a', {
    source,
  });
  assert.equal(other.source, '<p>2');
  // the one that asked is answered by it, at a URL that differs only where
  // the response says it does not vary
  const own = await network.html('https://a.example/next?x=1&utm=b#f', {
    source: { ...source, prefetched: [key] },
  });
  assert.equal(own.source, '<p>1');
  assert.equal(own.url, 'https://a.example/next?x=1&utm=b');
  // once
  const again = await network.html('https://a.example/next?x=1', {
    source: { ...source, prefetched: [key] },
  });
  assert.equal(again.source, '<p>3');
});

test('a prefetch keeps its tags to its own site, is over before the navigation it answers, and goes with its origin’s cache', async () => {
  const tags: Record<string, string | undefined> = {};
  const network = new HtmlNetwork({
    fetch: async (url, init) => {
      tags[url] = init.headers['sec-speculation-tags'];
      const { pathname } = new URL(url);
      if (pathname === '/away') {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://b.example/' },
        });
      }
      if (pathname === '/home') {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://a.example/back' },
        });
      }
      return new Response('<p>', {
        headers: {
          'content-type': 'text/html',
          ...(pathname.startsWith('/clear') && {
            'clear-site-data': `"${pathname.slice(7)}"`,
          }),
        },
      });
    },
  });
  const initiator = 'https://a.example/';
  const prefetch = async (url: string) => {
    const key = network.prefetch({
      url,
      referrer: null,
      initiator,
      tags: '"t"',
    });
    assert.equal(await network.prefetchStatus(key), 'ready');
    return key;
  };
  const go = (url: string, key: number) =>
    network.document(url, new AbortController().signal, null, {
      initiator,
      prefetched: [key],
    });

  await prefetch('https://a.example/away');
  await prefetch('https://b.example/x');
  // and home again through another site
  await prefetch('https://b.example/home');
  assert.deepEqual(tags, {
    'https://a.example/away': '"t"',
    'https://b.example/': undefined,
    'https://b.example/x': undefined,
    'https://b.example/home': undefined,
    'https://a.example/back': '"t"',
  });

  const url = 'https://a.example/next';
  const began = performance.now();
  const taken = await go(url, await prefetch(url));
  assert.equal(taken.prefetched, true);
  const [hop] = taken.timing!.hops;
  assert.equal(hop.sent, hop.answered);
  assert.ok(hop.sent >= began && hop.sent === taken.timing!.start);

  // cleared by its own origin's response, by either name, and by no other's
  for (const [from, kept] of [
    ['https://a.example/clear/prefetchCache', false],
    ['https://a.example/clear/cache', false],
    ['https://a.example/clear/cookies', true],
    ['https://b.example/clear/cache', true],
  ] as const) {
    const key = await prefetch(url);
    await network.document(from, new AbortController().signal);
    assert.equal(!!(await go(url, key)).prefetched, kept, from);
  }

  // nor by its own in another site's page, whose partition has none of them
  const key = await prefetch(url);
  await network.fetcher('https://b.example/')(
    {
      url: 'https://a.example/clear/prefetchCache',
      method: 'GET',
      headers: [],
      body: null,
      mode: 'navigate',
      destination: 'iframe',
      credentials: 'include',
    } as unknown as FetchRequest,
    new AbortController().signal,
  );
  assert.equal((await go(url, key)).prefetched, true);
});

test("under a service worker, a prefetch of the page's own origin goes through it with Sec-Purpose and answers the navigation, and one of another origin is not made", async () => {
  const sent: string[] = [];
  const heard: { url: string; purpose?: string; prefetch?: boolean }[] = [];
  const fetch: HtmlTransport = async (url, init) => {
    sent.push(`${url} ${init.headers['sec-purpose'] ?? ''}`);
    return new Response(`<p>${sent.length}`, {
      headers: { 'content-type': 'text/html' },
    });
  };
  // a worker over b.example/ whose fetch handler says nothing
  const workers = {
    bypassing: new Set<string>(),
    network: null,
    controls: (url: string) => url.startsWith('https://b.example/'),
    navigation: async (request: {
      url: string;
      headers: [string, string][];
      prefetch?: boolean;
    }) => {
      heard.push({
        url: request.url,
        purpose: request.headers.find(([k]) => k === 'sec-purpose')?.[1],
        prefetch: request.prefetch,
      });
      return null;
    },
  } as unknown as HtmlServiceWorkers;
  const network = new HtmlNetwork({ fetch, serviceWorkers: workers });
  // from another origin: no request at all, and a failure
  const away = network.prefetch({
    url: 'https://b.example/away',
    referrer: 'https://a.example/',
    initiator: 'https://a.example/',
  });
  assert.equal(await network.prefetchStatus(away), 'failure');
  assert.deepEqual(sent, []);
  assert.deepEqual(heard, []);
  // from its own: the worker hears it as a prefetch, and the network after
  const own = network.prefetch({
    url: 'https://b.example/next',
    referrer: 'https://b.example/',
    initiator: 'https://b.example/',
  });
  assert.equal(await network.prefetchStatus(own), 'ready');
  assert.deepEqual(heard, [
    { url: 'https://b.example/next', purpose: 'prefetch', prefetch: true },
  ]);
  assert.deepEqual(sent, ['https://b.example/next prefetch']);
  // and it answers the navigation of the document that asked
  const page = await network.html('https://b.example/next', {
    source: { origin: 'https://b.example', user: false, prefetched: [own] },
  });
  assert.equal(page.source, '<p>1');
  assert.equal(page.prefetched, true);
});

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a page with speculation rules: supports() says so, and its list and document rules are handed to the prefetch seam',
  { timeout: 60_000 },
  async () => {
    const asked: HtmlPrefetchRequest[] = [];
    const result = await renderX11(
      React.createElement(Html, {
        source:
          '<!doctype html><html><head><meta name=referrer content=origin></head><body>' +
          '<a href="doc-a">a</a><a class=no href="doc-b">b</a><a href="http://a.example/c">c</a>' +
          '<a href="#self">self</a>' +
          // one that swallowed markup, as an injected attribute does
          '<a href="/took?\n<input value=secret>">took</a>' +
          '<script>document.title = HTMLScriptElement.supports("speculationrules")</script>' +
          '<script type="speculationrules">{"tag":"t","prefetch":[' +
          '{"urls":["list-a","list-a#x"]},' +
          '{"where":{"not":{"selector_matches":".no"}},"eagerness":"immediate"},' +
          '{"where":{"href_matches":"*"}}]}</script>' +
          '</body></html>',
        partial: false,
        baseUrl: 'https://a.example/dir/page.html',
        scripts: {
          prefetch: (request) => {
            asked.push(request);
            return asked.length;
          },
        },
      }),
      { backend: 'mock' },
    );
    const end = Date.now() + 20_000;
    while (asked.length < 2 && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    await act(() => new Promise((r) => setTimeout(r, 50)));
    result.unmount();
    assert.deepEqual(
      asked.map((r) => [r.url, r.referrer, r.tags]),
      [
        ['https://a.example/dir/list-a', 'https://a.example/', '"t"'],
        ['https://a.example/dir/doc-a', 'https://a.example/', '"t"'],
      ],
    );
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a rule that waits for the pointer: eager on coming over the link, moderate on resting there, conservative on a press the page cancelled',
  { timeout: 60_000 },
  async () => {
    const asked: string[] = [];
    const style = 'body{margin:0}a{display:block;height:50px}';
    const links = ['eager', 'moderate', 'conservative']
      .map((e) => `<a href="/${e}">${e}</a>`)
      .join('');
    const rules = ['eager', 'moderate', 'conservative']
      .map((e) => `{"urls":["/${e}"],"eagerness":"${e}"}`)
      .join(',');
    const result = await renderX11(
      React.createElement(
        'box',
        { style: { width: 400, height: 300 } },
        React.createElement(Html, {
          source:
            `<!doctype html><html><head><style>${style}</style></head><body>${links}` +
            `<script>document.querySelector('[href="/conservative"]').addEventListener('pointerdown', (e) => e.preventDefault())</script>` +
            `<script type="speculationrules">{"prefetch":[${rules}]}</script></body></html>`,
          partial: false,
          baseUrl: 'https://a.example/page.html',
          scripts: {
            prefetch: (request) => {
              asked.push(new URL(request.url).pathname);
              return asked.length;
            },
          },
        }),
      ),
      { width: 400, height: 300, fonts: FONTS! },
    );
    const server = (
      result as unknown as {
        server: {
          injectPointerMove(x: number, y: number): void;
          injectButton(button: number, down: boolean): void;
        };
      }
    ).server;
    const wait = (ms: number) =>
      act(() => new Promise<void>((r) => setTimeout(r, ms)));
    await wait(300);
    assert.deepEqual(asked, [], 'nothing before the pointer');
    // over the eager link, and on at once to the moderate one: the eager
    // rule asks, and the moderate one has not had its rest
    server.injectPointerMove(20, 25);
    await wait(30);
    server.injectPointerMove(20, 75);
    await wait(60);
    assert.deepEqual(asked, ['/eager']);
    await wait(300);
    assert.deepEqual(asked, ['/eager', '/moderate']);
    // resting on the conservative link is not enough, and a press is, though
    // the page cancelled it
    server.injectPointerMove(20, 125);
    await wait(400);
    assert.deepEqual(asked, ['/eager', '/moderate']);
    server.injectButton(1, true);
    await wait(30);
    server.injectPointerMove(300, 280);
    server.injectButton(1, false);
    await wait(100);
    assert.deepEqual(asked, ['/eager', '/moderate', '/conservative']);
    result.unmount();
  },
);
