// Document Policy (`src/html/scripts/document-policy.ts`): what a document's
// response turns on or off for it, and what its frames' documents have to have.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type { FetchRequest } from '../../src/html/index.js';
import { HtmlNetwork } from '../../src/html/network.js';
import {
  bothRequired,
  documentPolicyOf,
  meetsRequired,
  parseDocumentPolicy,
  policyText,
} from '../../src/html/scripts/document-policy.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;
const APP = 'https://app.example';

nodeTest(
  'a policy is read by its configuration points, and two required of one document are the stricter of each',
  () => {
    const said = (text: string) => policyText(parseDocumentPolicy(text));
    assert.equal(
      said('sync-xhr=?0, force-load-at-top'),
      'force-load-at-top, sync-xhr=?0',
    );
    assert.equal(
      said('sync-xhr=?0;report-to="one", nobody-knows, sync-xhr=1.0'),
      'sync-xhr=?0',
    );
    assert.equal(
      said('constructor, force-load-at-top=?1'),
      'force-load-at-top',
    );
    assert.equal(
      documentPolicyOf(
        [['Document-Policy', 'sync-xhr=?0;report-to=one']],
        'document-policy',
      ).get('sync-xhr')?.reportTo,
      'one',
    );
    const off = parseDocumentPolicy('sync-xhr=?0');
    assert.equal(
      policyText(bothRequired(parseDocumentPolicy('sync-xhr'), off)),
      'sync-xhr=?0',
    );
    assert.equal(
      policyText(bothRequired(off, parseDocumentPolicy('sync-xhr'))),
      'sync-xhr=?0',
    );
    assert.equal(meetsRequired(off, off), true);
    // synchronous requests are on where nothing says, and loading at the top is not
    assert.equal(meetsRequired(new Map(), off), false);
    assert.equal(
      meetsRequired(new Map(), parseDocumentPolicy('force-load-at-top=?0')),
      true,
    );
    assert.equal(
      meetsRequired(new Map(), parseDocumentPolicy('force-load-at-top')),
      true,
    );
  },
);

interface Answer {
  headers?: [string, string][];
  body?: string;
}

async function page(
  body: string,
  headers: [string, string][],
  answers: Record<string, Answer> = {},
) {
  const logs: string[] = [];
  const asked: FetchRequest[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><body><script>
        addEventListener('message', (e) => console.log(e.data));
        new ReportingObserver((all) => {
          for (const r of all) console.log('report: ' + JSON.stringify([r.type, r.body]));
        }, { types: ['document-policy-violation'] }).observe();
      <\/script>${body}</body>`,
      partial: false,
      baseUrl: `${APP}/`,
      scripts: {
        headers: [['reporting-endpoints', 'one="/one"'], ...headers],
        syncNetwork: new HtmlNetwork().syncNetwork(),
        log: (_level, text) => void logs.push(text),
        fetch: async (request) => {
          asked.push(request);
          const answer = answers[new URL(request.url).pathname] ?? {};
          return {
            url: request.url,
            status: 200,
            statusText: '',
            redirected: false,
            headers: answer.headers ?? [['content-type', 'text/html']],
            body: answer.body ?? '',
          };
        },
      },
    }),
    { backend: 'mock' as const },
  );
  const until = async <T>(what: string, find: () => T | undefined) => {
    for (const end = Date.now() + 4000; ;) {
      const found = find();
      if (found !== undefined) return found;
      assert.ok(Date.now() < end, `no ${what}, in:\n${logs.join('\n')}`);
      await act(() => new Promise((r) => setTimeout(r, 5)));
    }
  };
  return {
    logs,
    asked,
    until,
    said: async (name: string) =>
      (
        await until(name, () => logs.find((l) => l.startsWith(`${name}: `)))
      ).slice(name.length + 2),
  };
}

const requiredOf = (request: FetchRequest) =>
  request.headers.find(
    ([name]) => name.toLowerCase() === 'sec-required-document-policy',
  )?.[1] ?? null;

test('a document whose policy turns synchronous requests off makes none, and is told of it', async () => {
  const p = await page(
    `<script>
      const x = new XMLHttpRequest();
      x.open('GET', '/made', false);
      try { x.send(); console.log('sent: yes'); } catch (e) { console.log('sent: ' + e.name); }
    <\/script>`,
    [['document-policy', 'sync-xhr=?0;report-to=one']],
  );
  assert.equal(await p.said('sent'), 'NetworkError');
  const [type, body] = JSON.parse(await p.said('report'));
  assert.equal(type, 'document-policy-violation');
  assert.equal(body.featureId, 'sync-xhr');
  assert.equal(body.disposition, 'enforce');
  assert.equal(body.sourceFile, `${APP}/`);
  assert.equal(typeof body.lineNumber, 'number');
  const sent = await p.until('report sent', () =>
    p.asked.find((r) => r.destination === 'report'),
  );
  assert.equal(sent.url, `${APP}/one`);
});

test('a document under network-efficiency-guardrails is told of the JSON that came uncompressed, and of no other', async () => {
  const json: [string, string] = ['content-type', 'application/json'];
  const p = await page(
    `<script>
      (async () => {
        for (const at of ['/small', '/text', '/plain']) await (await fetch(at)).text();
        console.log('done: yes');
      })();
    <\/script>`,
    [['document-policy-report-only', 'network-efficiency-guardrails']],
    {
      '/small': { headers: [json, ['content-encoding', 'gzip']], body: '{}' },
      '/text': { headers: [['content-type', 'text/plain']], body: 'a' },
      '/plain': { headers: [json], body: '{}' },
    },
  );
  await p.said('done');
  const body = JSON.parse(await p.said('report'))[1];
  assert.equal(body.featureId, 'network-efficiency-guardrails');
  assert.equal(body.disposition, 'report');
  assert.equal(body.sourceFile, `${APP}/plain`);
  assert.equal(p.logs.filter((l) => l.startsWith('report: ')).length, 1);
});

test('a frame asks for the policy its document has to have, its own and what is around it, and shows none that has not', async () => {
  const says = (name: string) =>
    `<script>top.postMessage('${name}: shown', '*')<\/script>`;
  const has: [string, string][] = [
    ['content-type', 'text/html'],
    ['document-policy', 'sync-xhr=?0'],
  ];
  const p = await page(
    `<iframe src="/plain"></iframe>
     <iframe src="/own" policy="force-load-at-top=?0"></iframe>
     <iframe src="/without"></iframe>
     <iframe src="/around"></iframe>`,
    [['require-document-policy', 'sync-xhr=?0']],
    {
      '/plain': { headers: has, body: says('plain') },
      '/own': { headers: has, body: says('own') },
      '/without': { body: says('without') },
      '/around': { headers: has, body: `<iframe src="/inner"></iframe>` },
      '/inner': { headers: has, body: says('inner') },
    },
  );
  for (const name of ['plain', 'own', 'inner']) {
    assert.equal(await p.said(name), 'shown');
  }
  const refused = await p.until('a refusal', () =>
    p.logs.find((l) => l.includes('document policy')),
  );
  assert.match(refused, /\/without/);
  assert.ok(!p.logs.some((l) => l.startsWith('without: ')));
  const asked = Object.fromEntries(
    p.asked.map((r) => [new URL(r.url).pathname, requiredOf(r)]),
  );
  assert.deepEqual(asked, {
    '/plain': 'sync-xhr=?0',
    '/own': 'force-load-at-top=?0, sync-xhr=?0',
    '/without': 'sync-xhr=?0',
    '/around': 'sync-xhr=?0',
    '/inner': 'sync-xhr=?0',
  });
});

test('a frame in a page that requires nothing asks for nothing but its own policy', async () => {
  const p = await page(
    `<iframe src="/plain"></iframe><iframe src="/own" policy="sync-xhr"></iframe>`,
    [['document-policy', 'sync-xhr=?0']],
  );
  await p.until('both frames', () => (p.asked.length === 2 ? true : undefined));
  assert.deepEqual(p.asked.map(requiredOf), [null, 'sync-xhr']);
});
