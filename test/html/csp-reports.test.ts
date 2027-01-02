// Whose a violation is and what its report says (CSP 3, 5.3): of a document
// never shown, of a redirect, of a worker's own worker, and of a document
// `DOMParser` made.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type { FetchRequest } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;
const APP = 'https://app.example';

/** A source that allows a URL as it is written. */
const urlHash = (url: string): string =>
  `'url-sha256-${createHash('sha256').update(url).digest('base64')}'`;

interface Answer {
  headers?: [string, string][];
  body?: string;
  /** Where it redirects to, asked of the request as a network asks. */
  to?: string;
}

async function page(
  source: string,
  answers: Record<string, Answer> = {},
  headers: [string, string][] = [],
) {
  const logs: string[] = [];
  const asked: FetchRequest[] = [];
  await renderX11(
    h(Html, {
      source,
      partial: false,
      baseUrl: `${APP}/`,
      // a script, and a module a worklet imports, which the page's `fetch`
      // is not asked for
      onResource: (request: { kind: string; url: string }) => {
        const answer = answers[new URL(request.url).pathname];
        return request.kind === 'script' && answer
          ? { kind: 'script' as const, text: answer.body ?? '' }
          : null;
      },
      scripts: {
        headers,
        log: (_level, text) => void logs.push(text),
        fetch: async (request) => {
          asked.push(request);
          const { pathname } = new URL(request.url);
          const answer = answers[pathname] ?? {};
          let url = request.url;
          if (answer.to) {
            const next = request.nextHop
              ? request.nextHop(answer.to)
              : answer.to;
            if (next === null) throw new TypeError('Failed to fetch');
            url = next;
          }
          return {
            url,
            status: 200,
            statusText: '',
            redirected: !!answer.to,
            headers: [
              [
                'content-type',
                pathname.endsWith('.js')
                  ? 'text/javascript'
                  : pathname.endsWith('.json')
                    ? 'application/json'
                    : 'text/html',
              ],
              ...(answer.headers ?? []),
            ],
            body: answer.body ?? '',
          };
        },
      },
    }),
    { backend: 'mock' as const },
  );
  const until = async <T>(what: string, find: () => T | undefined) => {
    for (const end = Date.now() + 20000; ;) {
      const found = find();
      if (found !== undefined) return found;
      assert.ok(Date.now() < end, `no ${what}, in:\n${logs.join('\n')}`);
      await new Promise((go) => setTimeout(go, 5));
    }
  };
  return {
    asked,
    report: (path: string) =>
      until(`report to ${path}`, () =>
        asked.find((r) => new URL(r.url).pathname === path),
      ),
    said: (name: string) =>
      until(name, () =>
        logs.find((l) => l.startsWith(`${name}: `))?.slice(name.length + 2),
      ),
  };
}

test('the report of a document its frame-ancestors keeps from being shown tells nothing of what framed it', async () => {
  const { report } = await page('<iframe src="/framed"></iframe>', {
    '/framed': {
      headers: [
        ['content-security-policy', "frame-ancestors 'none'; report-uri /r"],
      ],
      body: '<p>framed</p>',
    },
  });
  const sent = await report('/r');
  const body = JSON.parse(String(sent.body))['csp-report'];
  assert.equal(body['effective-directive'], 'frame-ancestors');
  assert.equal(body.referrer, '');
  assert.equal(body['status-code'], 0);
  assert.ok(!('source-file' in body), 'no source file');
  assert.equal(sent.credentials, 'omit');
  assert.equal(sent.referrer, null);
});

test('a form sent to a frame is held to form-action where a redirect takes it, and a frame taken to an insecure URL tells block-all-mixed-content', async () => {
  const { said, report } = await page(
    `<iframe name=f></iframe>
     <form action="/go" method=post target=f><input name=a></form>
     <script>
       addEventListener('securitypolicyviolation', (e) =>
         console.log(e.effectiveDirective + ': ' + e.blockedURI));
       addEventListener('load', () => document.forms[0].submit());
     </script><iframe src="/insecure"></iframe>`,
    {
      '/go': { to: 'https://other.example/taken' },
      '/insecure': { to: 'http://other.example/taken' },
    },
    [
      [
        'content-security-policy',
        "form-action 'self'; block-all-mixed-content; report-uri /r",
      ],
    ],
  );
  assert.equal(await said('form-action'), `${APP}/go`);
  assert.equal(await said('block-all-mixed-content'), `${APP}/insecure`);
  await report('/r');
});

test("a module worker's graph is held to the policies of what made it, a JSON module to connect-src, and a worker's own worker's to the worker's", async () => {
  const { said } = await page(
    `<script>
       addEventListener('securitypolicyviolation', (e) =>
         console.log('page ' + e.effectiveDirective + ': ' + e.blockedURI));
       const json = new Worker('/json.js', { type: 'module' });
       json.onerror = (e) => console.log('json: ' + e.type);
       const outer = new Worker('/outer.js');
       outer.onmessage = (e) => console.log(e.data);
       outer.onerror = (e) => console.log('outer: error');
     </script>`,
    {
      '/json.js': { body: "import d from '/d.json' with { type: 'json' };" },
      '/d.json': { body: '{}' },
      '/outer.js': {
        headers: [['content-security-policy', "script-src 'self'"]],
        body: `addEventListener('securitypolicyviolation', (e) =>
            postMessage('inner: ' + e.effectiveDirective + ' ' + e.blockedURI));
          const inner = new Worker('/inner.js', { type: 'module' });
          inner.onerror = (e) => postMessage('inner error: ' + e.constructor.name);`,
      },
      '/inner.js': { body: "import 'https://other.example/ping.js';" },
    },
    [['content-security-policy', "connect-src 'none'"]],
  );
  assert.equal(await said('page connect-src'), `${APP}/d.json`);
  assert.equal(await said('json'), 'error');
  assert.equal(await said('inner'), 'worker-src https://other.example/ping.js');
  assert.equal(await said('inner error'), 'Event');
});

test("a document DOMParser made is under the policies of the page's own <meta>", async () => {
  const { said } = await page(
    `<html><head><meta http-equiv="Content-Security-Policy" content="style-src 'none'"></head><body>
     <script>
       const made = new DOMParser().parseFromString(
         '<div style="color: red"></div><style>a { color: red }</style>', 'text/html');
       console.log('parsed: ' + made.querySelector('div').style.color + '|' +
         made.querySelector('style').sheet);
     </script>`,
  );
  assert.equal(await said('parsed'), '|null');
});

test('the nonce a second html tag leaves on the first is hidden, once scripts have run', async () => {
  const { said } = await page(
    `<html><body><script>1</script><html nonce=secret>
     <script>
       const root = document.documentElement;
       console.log('nonce: ' + root.getAttribute('nonce') + '|' + root.nonce);
     </script>`,
    {},
    [['content-security-policy', "img-src 'none'"]],
  );
  assert.equal(await said('nonce'), '|secret');
});

test('a worklet is allowed by the hash of its URL as the page wrote it, and a JSON module it imports is held to connect-src', async () => {
  const { said } = await page(
    `<script nonce=n>
       addEventListener('securitypolicyviolation', (e) =>
         console.log('blocked ' + e.effectiveDirective + ': ' + e.blockedURI));
       const add = (name, url) => new AudioContext().audioWorklet.addModule(url)
         .then(() => 'added', (e) => e.name).then((r) => console.log(name + ': ' + r));
       add('dotted', './a.js').then(() => add('other', './a.js?')).then(() => add('json', './json.js'));
     </script>`,
    {
      '/a.js': { body: '' },
      '/json.js': { body: "import d from './d.json' with { type: 'json' };" },
      '/d.json': { body: '{}' },
    },
    [
      [
        'content-security-policy',
        `connect-src 'none'; script-src 'nonce-n' ${urlHash('./a.js')} ${urlHash('./json.js')}`,
      ],
    ],
  );
  assert.equal(await said('dotted'), 'added');
  assert.equal(await said('other'), 'AbortError');
  assert.equal(await said('json'), 'AbortError');
  assert.equal(await said('blocked connect-src'), `${APP}/d.json`);
});

test('a violation in a script whose sourceURL is no URL names no source file', async () => {
  const { said } = await page(
    `<script>
       addEventListener('securitypolicyviolation', (e) =>
         console.log('from ' + e.blockedURI.slice(-1) + ': ' + e.sourceFile));
       const ask = (at, name) => (0, eval)('fetch("/' + at + '").catch(() => {});\\n//# sourceURL=' + name);
       ask('a', 'named.js');
       ask('b', 'https://dummy.test/x.js#y');
     </script>`,
    {},
    [['content-security-policy', "connect-src 'none'"]],
  );
  assert.equal(await said('from a'), '');
  assert.equal(await said('from b'), 'https://dummy.test/x.js');
});
