import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  clearsDictionaries,
  useAsDictionary,
} from '../../src/html/compression-dictionary.js';
import { HtmlNetwork } from '../../src/html/network.js';

// WPT's fetch/compression-dictionary/resources/compressed-data.py: "This is
// compressed test data using a test dictionary", coded `dcz` against the
// dictionary "This is a test dictionary.\n". Node's zlib reads no Brotli
// dictionary, so `dcb` is not offered and not tested here.
const DCZ = Uint8Array.from(
  (
    '5e2a4d1820000000' +
    '53969bcf5e960e0edbf0a4bdde6b0b3e9381e156de7f5b91ce8391624270f416' +
    '28b52ffd2434f5000098636f6d70726573736564617461207573696e67030059f97354462726109e99f2bc'
  )
    .match(/../g)!
    .map((byte) => parseInt(byte, 16)),
);
const DICTIONARY = 'This is a test dictionary.\n';
const HASH = ':U5abz16WDg7b8KS93msLPpOB4Vbef1uRzoORYkJw9BY=:';
const hasPatterns =
  typeof (await import('node:zlib')).zstdDecompressSync === 'function' &&
  typeof (globalThis as { URLPattern?: unknown }).URLPattern === 'function';

test('Use-As-Dictionary registers a match, its destinations and an id, and nothing else', () => {
  assert.deepEqual(useAsDictionary('match="/a/*", id="x"'), {
    match: '/a/*',
    dests: [],
    id: 'x',
  });
  assert.deepEqual(
    useAsDictionary('match="/a/*", match-dest=("script" "style"), type=raw'),
    { match: '/a/*', dests: ['script', 'style'], id: '' },
  );
  assert.equal(useAsDictionary('match="/a", type=bogus'), null, 'a type');
  assert.equal(useAsDictionary(`match="/a", id="${'a'.repeat(1025)}"`), null);
  assert.equal(useAsDictionary('id="x"'), null, 'no match');
  assert.equal(useAsDictionary('match=/a'), null, 'a match that is no string');
  assert.deepEqual(
    useAsDictionary('match="/a", unknown-option="v"')?.match,
    '/a',
    'an option it does not know is passed over',
  );
  assert.ok(clearsDictionaries('"cache"'));
  assert.ok(clearsDictionaries('"storage", "cookies"'));
  assert.ok(!clearsDictionaries('"storage"'));
});

test(
  'a dictionary a response registers is said by the next request it matches, and decodes what is coded against it',
  { skip: !hasPatterns && 'no URLPattern or no Zstandard' },
  async () => {
    const sent: { url: string; headers: Record<string, string> }[] = [];
    let clear = false;
    let mismatch = false;
    const network = new HtmlNetwork({
      fetch: async (url, init) => {
        sent.push({ url, headers: init.headers });
        const path = new URL(url).pathname;
        const headers = new Headers({ 'content-type': 'text/plain' });
        let body: Uint8Array = new TextEncoder().encode('ok');
        if (path === '/dictionary') {
          headers.set('use-as-dictionary', 'match="/data/*", id="one"');
          headers.set('cache-control', 'max-age=3600');
          body = new TextEncoder().encode(DICTIONARY);
        } else if (
          path.startsWith('/data/') &&
          init.headers['available-dictionary']
        ) {
          headers.set('content-encoding', 'dcz');
          body = DCZ.slice();
          if (mismatch) body.fill(0, 8, 40);
        }
        if (clear) headers.set('clear-site-data', '"cache"');
        return new Response(body, { status: 200, headers });
      },
    });
    const signal = new AbortController().signal;
    const get = (url: string) =>
      network.request(
        { url, method: 'GET', headers: [], body: null },
        'https://a.test/',
        signal,
      );
    const text = (response: { bytes: Uint8Array }) =>
      new TextDecoder().decode(response.bytes);

    assert.equal(text(await get('https://a.test/dictionary')), DICTIONARY);
    // the dictionary's hash is worked out once its body is in, which a
    // runner that is slow may take a while over: asked until it is said
    for (let i = 0; i < 200; i++) {
      await get('https://a.test/data/probe');
      if (sent.at(-1)!.headers['available-dictionary']) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    assert.equal(
      text(await get('https://a.test/data/x')),
      'This is compressed test data using a test dictionary',
    );
    const said = sent.at(-1)!.headers;
    assert.equal(said['available-dictionary'], HASH);
    assert.equal(said['dictionary-id'], '"one"');
    assert.match(said['accept-encoding']!, /dcz/);

    await get('https://a.test/other');
    assert.equal(
      sent.at(-1)!.headers['available-dictionary'],
      undefined,
      'a URL it does not match',
    );
    await get('https://b.test/data/x');
    assert.equal(
      sent.at(-1)!.headers['available-dictionary'],
      undefined,
      'another origin',
    );

    mismatch = true;
    await assert.rejects(
      get('https://a.test/data/y'),
      'a body naming another dictionary fails',
    );
    mismatch = false;

    clear = true;
    await get('https://a.test/other');
    clear = false;
    await get('https://a.test/data/x');
    assert.equal(
      sent.at(-1)!.headers['available-dictionary'],
      undefined,
      'Clear-Site-Data lets it go',
    );
  },
);

test(
  'a dictionary that is stale as it comes, may not be kept, or matches another origin, is not kept',
  { skip: !hasPatterns && 'no URLPattern or no Zstandard' },
  async () => {
    const sent: Record<string, string>[] = [];
    const network = new HtmlNetwork({
      fetch: async (url, init) => {
        sent.push(init.headers);
        const path = new URL(url).pathname;
        const headers = new Headers();
        if (path === '/stale') {
          headers.set('use-as-dictionary', 'match="/data/*"');
          headers.set('cache-control', 'max-age=3600');
          headers.set('age', '7200');
        } else if (path === '/unkept') {
          headers.set('use-as-dictionary', 'match="/data/*"');
          headers.set('cache-control', 'max-age=3600, no-store');
        } else if (path === '/revalidated') {
          headers.set('use-as-dictionary', 'match="/data/*"');
          headers.set(
            'cache-control',
            'max-age=0, must-revalidate, stale-while-revalidate=3600',
          );
        } else if (path === '/elsewhere') {
          headers.set('use-as-dictionary', 'match="https://b.test/data/*"');
          headers.set('cache-control', 'max-age=3600');
        }
        return new Response(DICTIONARY, { status: 200, headers });
      },
    });
    const signal = new AbortController().signal;
    for (const path of [
      '/stale',
      '/unkept',
      '/revalidated',
      '/elsewhere',
      '/data/x',
    ]) {
      await network.request(
        {
          url: `https://a.test${path}`,
          method: 'GET',
          headers: [],
          body: null,
        },
        'https://a.test/',
        signal,
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(sent.at(-1)!['available-dictionary'], undefined);
  },
);

test(
  'a dictionary that names the destination goes ahead of a longer match that names none',
  { skip: !hasPatterns && 'no URLPattern or no Zstandard' },
  async () => {
    const sent: Record<string, string>[] = [];
    const register: Record<string, string> = {
      '/longer': 'match="/:any/long*", id="longer"',
      '/named': 'match="/data/*", match-dest=(""), id="named"',
    };
    const network = new HtmlNetwork({
      fetch: async (url, init) => {
        sent.push(init.headers);
        const headers = new Headers();
        const said = register[new URL(url).pathname];
        if (said) {
          headers.set('use-as-dictionary', said);
          headers.set('cache-control', 'max-age=3600');
        }
        return new Response(said ? said : 'x', { status: 200, headers });
      },
    });
    const ask = async (path: string) => {
      await network.request(
        {
          url: `https://a.test${path}`,
          method: 'GET',
          headers: [],
          body: null,
        },
        'https://a.test/',
        new AbortController().signal,
      );
      return sent.at(-1)!['dictionary-id'];
    };
    await ask('/named');
    await ask('/longer');
    // each is kept once its body is in, in tasks of the network's own
    const until = async (path: string, want: string) => {
      for (const end = Date.now() + 5000; ;) {
        const id = await ask(path);
        if (id === want) return;
        assert.ok(Date.now() < end, `${path} said ${id}`);
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    await until('/data/short', '"named"');
    await until('/x/long', '"longer"');
    assert.equal(await ask('/data/longest'), '"named"');
  },
);
