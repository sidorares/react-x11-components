// Network Error Logging (`network-error-logging.ts`): what a server's `NEL`
// and `Report-To` headers have a network report, and that one no host told
// to reports nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { HtmlNetwork } from '../../src/html/index.js';
import { NetworkErrorLog } from '../../src/html/network-error-logging.js';

const SITE = 'https://shop.test';
const COLLECTOR = 'https://collect.test/report';

type Headers = [string, string][];

/** A policy's headers. */
const asks = (
  nel: Record<string, unknown> = {},
  group: Record<string, unknown> = {},
): Headers => [
  [
    'Report-To',
    JSON.stringify({
      group: 'g',
      max_age: 60,
      endpoints: [{ url: COLLECTOR }],
      ...group,
    }),
  ],
  ['NEL', JSON.stringify({ report_to: 'g', max_age: 60, ...nel })],
];

/** A log whose reports are kept, delivered to a collector that lets another
 *  origin through where `cors` says. */
function log(cors = true) {
  const sent: { method: string; url: string }[] = [];
  const reports: Record<string, unknown>[] = [];
  const made = new NetworkErrorLog(
    async (url, init) => {
      sent.push({ method: init.method, url });
      if (init.body) reports.push(...JSON.parse(init.body));
      return {
        status: 200,
        headers: {
          get: (name) =>
            cors && name === 'access-control-allow-origin'
              ? '*'
              : cors && name === 'access-control-allow-headers'
                ? 'Content-Type'
                : null,
        },
      };
    },
    () => 'TestAgent/1',
    () => 0.5,
    0,
  );
  return {
    sent,
    reports,
    note: async (
      url: string,
      status: number,
      headers: Headers = [],
      error?: unknown,
    ) => {
      made.note({
        url,
        method: 'GET',
        referrer: '',
        elapsed: 3,
        response: status ? { status, headers } : null,
        error,
      });
      await new Promise((go) => setTimeout(go, 10));
      return reports
        .splice(0)
        .map((r) => [r.url, (r.body as { type: string }).type].join(' '));
    },
  };
}

test('what a policy asks for is reported, the response that brought it among them', async () => {
  const l = log();
  assert.deepEqual(await l.note(`${SITE}/a`, 200), []);
  const policy = asks({ success_fraction: 1 });
  assert.deepEqual(await l.note(`${SITE}/b?x#frag`, 200, policy), [
    `${SITE}/b?x ok`,
  ]);
  assert.deepEqual(await l.note(`${SITE}/gone`, 404), [
    `${SITE}/gone http.error`,
  ]);
  assert.deepEqual(
    await l.note(`${SITE}/down`, 0, [], {
      cause: { code: 'ECONNREFUSED' },
    }),
    [`${SITE}/down tcp.refused`],
  );
  // the collector is another origin's, so each was asked for first
  assert.deepEqual(
    l.sent.slice(0, 2).map((s) => s.method),
    ['OPTIONS', 'POST'],
  );
  // and a max_age of 0 takes the policy away
  assert.deepEqual(await l.note(`${SITE}/c`, 200, asks({ max_age: 0 })), []);
  assert.deepEqual(await l.note(`${SITE}/gone`, 404), []);
});

test('a success is sampled, a failure is not, unless the policy says', async () => {
  const l = log();
  await l.note(`${SITE}/`, 200, asks({ success_fraction: 0.4 }));
  assert.deepEqual(await l.note(`${SITE}/ok`, 200), []);
  assert.equal((await l.note(`${SITE}/bad`, 500)).length, 1);
  await l.note(`${SITE}/`, 200, asks({ failure_fraction: 0 }));
  assert.deepEqual(await l.note(`${SITE}/bad`, 500), []);
});

test('a policy over subdomains covers where their names come to nothing, and nothing their servers say', async () => {
  const l = log();
  const policy = asks(
    { include_subdomains: true },
    { include_subdomains: true },
  );
  await l.note(`${SITE}/`, 200, policy);
  assert.deepEqual(await l.note('https://www.shop.test/x', 404), []);
  assert.deepEqual(
    await l.note('https://no.shop.test/x', 0, [], { code: 'ENOTFOUND' }),
    // and no more of the URL than whose name it was
    ['https://no.shop.test/ dns.name_not_resolved'],
  );
  assert.deepEqual(
    await l.note('https://other.test/x', 0, [], { code: 'ENOTFOUND' }),
    [],
  );
});

test("a policy's group may be one its response's Reporting-Endpoints names", async () => {
  const l = log();
  await l.note(`${SITE}/a`, 200, [
    ['NEL', '{"report_to":"g","max_age":60,"success_fraction":1}'],
    [
      'Reporting-Endpoints',
      'other="https://no.test/", g="https://collect.test/g"',
    ],
  ]);
  assert.equal(l.sent.at(-1)?.url, 'https://collect.test/g');
});

test('reports of one moment go together, one delivery an origin', async () => {
  // WPT's sends-report-on-subdomain-dns-failure looks at the first delivery
  // alone
  const l = log();
  const policy = asks({ success_fraction: 1 });
  await Promise.all([
    l.note(`${SITE}/a`, 200, policy),
    l.note(`${SITE}/b`, 404),
    l.note('https://two.test/c', 200, policy),
  ]);
  assert.deepEqual(
    l.sent.map((s) => s.method),
    ['OPTIONS', 'OPTIONS', 'POST', 'POST'],
  );
});

test('an insecure origin sets no policy, and a collector that lets nobody through is sent none', async () => {
  const insecure = log();
  const url = 'http://shop.test/x';
  assert.deepEqual(await insecure.note(url, 404, asks()), []);
  const closed = log(false);
  await closed.note(`${SITE}/x`, 404, asks());
  assert.deepEqual(
    closed.sent.map((s) => s.method),
    ['OPTIONS'],
  );
});

test('a network reports only where its host says so, and nothing of its reports', async () => {
  for (const on of [false, true]) {
    const sent: string[] = [];
    const network = new HtmlNetwork({
      ...(on && { networkErrorLogging: true }),
      userAgent: 'TestAgent/1',
      fetch: async (url, init) => {
        sent.push(`${init.method} ${url}`);
        const headers = new Headers(
          url === COLLECTOR
            ? [
                ['access-control-allow-origin', '*'],
                ['access-control-allow-headers', 'content-type'],
              ]
            : asks({ success_fraction: 1 }),
        );
        return new Response('ok', { headers }) as never;
      },
    });
    await network.fetcher(`${SITE}/page`)(
      { url: `${SITE}/api`, method: 'GET', headers: [], body: null },
      new AbortController().signal,
    );
    await new Promise((go) => setTimeout(go, on ? 250 : 10));
    assert.deepEqual(
      sent,
      on
        ? [`GET ${SITE}/api`, `OPTIONS ${COLLECTOR}`, `POST ${COLLECTOR}`]
        : [`GET ${SITE}/api`],
    );
  }
});
