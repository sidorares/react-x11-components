import assert from 'node:assert/strict';
import { test } from 'node:test';

import React from 'react';
import { act, renderX11 } from 'react-x11/test';
import { Html } from '../../src/html/index.js';
import type { HtmlPrefetchRequest } from '../../src/html/index.js';
import { HtmlNetwork } from '../../src/html/network.js';
import type { HtmlTransport } from '../../src/html/network.js';
import {
  parseNoVarySearch,
  sameModuloSearch,
} from '../../src/html/no-vary-search.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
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
