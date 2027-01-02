// Signature-based integrity (src/html/sri-signatures.ts): which keys a
// response is signed with, and what a page that names one is handed.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { act } from 'react-x11/test';

import { HtmlNetwork } from '../../src/html/index.js';
import { requestMatches } from '../../src/html/csp.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import {
  acceptSignature,
  integrityKeys,
  signedKeys,
} from '../../src/html/sri-signatures.js';
import { scriptedPage } from './harness.js';

// RFC 9421's example key, and what it signed (WPT's, over its example)
const KEY = 'JrQLj5P/89iXES9+vFgrIy29clF9CC/oPPsw3c5D0bs=';
const OTHER = 'xDnP380zcL4rJ76rXYjeHlfMyPZEOqpJYjsjEppbuXE=';
const BODY = 'window.hello = `world`;';
const INPUT = `signature=("unencoded-digest";sf);keyid="${KEY}";tag="ed25519-integrity"`;
const SIGNED: [string, string][] = [
  [
    'unencoded-digest',
    'sha-256=:PZJ+9CdAAIacg7wfUe4t/RkDQJVKM0mCZ2K7qiRhHFc=:',
  ],
  [
    'signature',
    'signature=:c7bMDgqzbSrojbHC0ewzJBqcI7i0b/KgVFZFIOCS49mrSyxJj+Fqq0ioPySY4fvnq79rGpphAZ+9rYBW83vTCw==:',
  ],
  ['signature-input', INPUT],
];
/** The response's headers with one of them another. */
const but = (name: string, value: string | null): [string, string][] =>
  SIGNED.filter(([k]) => k !== name).concat(
    value === null ? [] : [[name, value]],
  );
const keysOf = (
  headers: [string, string][],
  more: { status?: number; method?: string; url?: string } = {},
) =>
  signedKeys({
    headers,
    status: 200,
    method: 'GET',
    url: 'https://x.test/a/b?c#d',
    ...more,
  });

/** What a key of the test's own signs, of the lines it is handed. */
async function signing() {
  const { subtle } = globalThis.crypto;
  const pair = (await subtle.generateKey('Ed25519', true, [
    'sign',
    'verify',
  ])) as { privateKey: CryptoKey; publicKey: CryptoKey };
  const base64 = (bytes: ArrayBuffer) => Buffer.from(bytes).toString('base64');
  const key = base64(await subtle.exportKey('raw', pair.publicKey));
  return {
    key,
    async headers(
      components: string,
      lines: string[],
      more = '',
    ): Promise<[string, string][]> {
      const params = `(${components});keyid="${key}";tag="ed25519-integrity"${more}`;
      const base = [...lines, `"@signature-params": ${params}`].join('\n');
      const signature = base64(
        await subtle.sign('Ed25519', pair.privateKey, Buffer.from(base)),
      );
      return [
        ['unencoded-digest', 'sha-256=:AA==:'],
        ['x-a', 'one, two'],
        ['signature-input', `s=${params.replace(/;keyid/, ' ; keyid')}`],
        ['signature', `s=:${signature}:`],
      ];
    },
  };
}

test('a response is signed by the keys its signatures verify with, and one that does not is refused', async () => {
  assert.deepEqual(await keysOf(SIGNED), [KEY]);
  // nothing signed, or nothing for integrity: no key, and no failure
  assert.deepEqual(await keysOf([]), []);
  assert.deepEqual(await keysOf(but('signature', null)), []);
  assert.deepEqual(
    await keysOf(
      but('signature-input', INPUT.replace('ed25519-integrity', 'x')),
    ),
    [],
  );
  assert.deepEqual(await keysOf(but('signature-input', 'signature=(((')), []);
  // it signed a header that did not come
  assert.equal(
    await keysOf(
      but('signature-input', INPUT.replace('(', '("x-extra-header" ')),
    ),
    null,
  );
  // what it signed is not what came, or another key did
  assert.equal(await keysOf(but('unencoded-digest', 'sha-256=:AA==:')), null);
  assert.equal(
    await keysOf(but('signature-input', INPUT.replace(KEY, OTHER))),
    null,
  );
});

test('a signature is of each component it names, of the response and of its request', async () => {
  const { key, headers } = await signing();
  const digest = '"unencoded-digest";sf: sha-256=:AA==:';
  const signed = await headers(
    '"unencoded-digest";sf "x-a" "@status" "@method";req "@scheme";req "@authority";req "@path";req "@query";req "@target-uri";req',
    [
      digest,
      '"x-a": one, two',
      '"@status": 200',
      '"@method";req: GET',
      '"@scheme";req: https',
      '"@authority";req: x.test:81',
      '"@path";req: /a/b',
      '"@query";req: ?c',
      '"@target-uri";req: https://x.test:81/a/b?c',
    ],
  );
  const url = 'https://x.test:81/a/b?c#d';
  assert.deepEqual(await keysOf(signed, { url }), [key]);
  assert.equal(await keysOf(signed, { url, status: 201 }), null);
  assert.equal(await keysOf(signed, { url, method: 'POST' }), null);
  assert.equal(await keysOf(signed, { url: url.replace('?c', '?d') }), null);
  // one past its time is none of its server's now
  assert.equal(
    await keysOf(
      await headers('"unencoded-digest";sf', [digest], ';expires=1'),
    ),
    null,
  );
  // one that does not sign the digest says nothing of the body
  assert.deepEqual(
    await keysOf(await headers('"x-a"', ['"x-a": one, two'])),
    [],
  );
});

test('integrity metadata asks for a signature by each key it names, once', () => {
  const metadata = `ed25519-${KEY} ed25519-??? sha256-AAAA ed25519-${OTHER} ed25519-${KEY}`;
  assert.deepEqual(integrityKeys(metadata), [KEY, OTHER]);
  assert.equal(
    acceptSignature(metadata),
    `sig0=("unencoded-digest";sf);keyid="${KEY}";tag="ed25519-integrity", ` +
      `sig1=("unencoded-digest";sf);keyid="${OTHER}";tag="ed25519-integrity"`,
  );
  assert.equal(acceptSignature('sha256-AAAA'), null);
});

(SCRIPTS_CONTAINED ? test : test.skip)(
  "a page's fetch and its script are held to the key their integrity names",
  async (t) => {
    const asked: string[] = [];
    const server = createServer((req, res) => {
      asked.push(`${req.url} ${req.headers['accept-signature'] ?? '-'}`);
      const headers = req.url!.startsWith('/bad')
        ? but('signature-input', INPUT.replace(KEY, OTHER))
        : req.url!.startsWith('/none')
          ? []
          : SIGNED;
      res.writeHead(200, {
        'content-type': 'text/javascript',
        'access-control-allow-origin': '*',
        ...Object.fromEntries(headers),
      });
      res.end(BODY);
    });
    await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const network = new HtmlNetwork({ connectTimeout: null });
    const resources = network.resources(`${at}/`);
    const logs: string[] = [];
    await scriptedPage(
      `<script>
      const key = 'ed25519-${KEY}', other = 'ed25519-${OTHER}';
      const get = (url, integrity) => fetch('${at}' + url, { integrity }).then((r) => r.status, (e) => e.name);
      const run = (url, integrity) => new Promise((go) => {
        const s = document.createElement('script');
        s.onload = () => go('ran'); s.onerror = () => go('failed');
        s.crossOrigin = 'anonymous'; s.integrity = integrity; s.src = '${at}' + url;
        document.body.append(s);
      });
      (async () => {
        for (const [name, ask] of [['fetch', get], ['script', run]]) {
          console.log(name, await ask('/a' + name, key), await ask('/b' + name, other + ' ' + key),
            await ask('/c' + name, other), await ask('/none' + name, key), await ask('/bad' + name, ''), await ask('/d' + name, ''));
        }
        console.log('done');
      })();
      </script>`,
      1,
      {},
      1,
      '<!doctype html>',
      {},
      {
        onResource: resources,
        scripts: {
          fetch: network.fetcher('https://example.test/'),
          log: (_level: string, text: string) => void logs.push(text),
        },
      },
    );
    for (const end = Date.now() + 10_000; Date.now() < end;) {
      if (logs.includes('done')) break;
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    const said = logs.filter((l) => !l.startsWith('Failed to load'));
    assert.deepEqual(said, [
      'fetch 200 200 TypeError TypeError TypeError 200',
      'script ran ran failed failed failed ran',
      'done',
    ]);
    assert.ok(asked.includes(`/ascript ${acceptSignature(`ed25519-${KEY}`)}`));
    // and asks no preflight for it
    assert.ok(asked.includes(`/afetch ${acceptSignature(`ed25519-${KEY}`)}`));
    assert.ok(asked.includes('/dfetch -'));
  },
);

test('a policy that names a key lets through a script that says it is signed with it', () => {
  const list = [`'ed25519-${KEY}'`];
  const allows = (integrity: string) =>
    requestMatches(
      list,
      {
        url: 'https://x.test/a.js',
        destination: 'script',
        nonce: '',
        integrity,
        parserInserted: false,
      },
      'https://x.test/a.js',
      'https://y.test',
    );
  assert.ok(allows(`ed25519-${KEY}`));
  assert.ok(!allows(`ed25519-${KEY} ed25519-${OTHER}`));
  assert.ok(!allows(''));
});
