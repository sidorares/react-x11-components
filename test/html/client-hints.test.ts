// Client hints (`client-hints.ts`): what a server asks for in `Accept-CH` and
// what it is then told, that another origin is told only what the page's
// policy delegates, and that a host that hands none in says nothing.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import {
  CookieJar,
  Html,
  HtmlClientHints,
  HtmlNetwork,
  preloadHtmlScripts,
} from '../../src/html/index.js';
import {
  acceptedHints,
  delegatedHints,
  userAgentHints,
} from '../../src/html/client-hints.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';

const h = React.createElement;
afterEach(cleanup);
await preloadHtmlScripts();
const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const APP = 'https://app.test';
const OTHER = 'https://other.test';
const AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const values = () => ({
  deviceMemory: 6,
  viewport: { width: 800, height: 600, devicePixelRatio: 2 },
  colorScheme: 'dark' as const,
  connection: { rtt: 87, downlink: 7.123, effectiveType: '4g' as const },
});

type Sent = { url: string; hints: Record<string, string> };

/** A network whose servers answer with `answers`' headers, and what each
 *  request said of hints: `sec-ch-*` and their old names. */
function network(
  answers: Record<string, Record<string, string>>,
  on = true,
): { network: HtmlNetwork; sent: Sent[]; cookies: CookieJar } {
  const sent: Sent[] = [];
  const cookies = new CookieJar();
  return {
    sent,
    cookies,
    network: new HtmlNetwork({
      userAgent: AGENT,
      cookies,
      ...(on && { clientHints: new HtmlClientHints({ values }) }),
      fetch: async (url, init) => {
        sent.push({
          url,
          hints: Object.fromEntries(
            Object.entries(init.headers as Record<string, string>).filter(
              ([name]) =>
                /^sec-ch-|^(device-memory|dpr|viewport-width|rtt|downlink|ect)$/.test(
                  name,
                ) && !/^sec-ch-ua/.test(name),
            ),
          ),
        });
        const headers = answers[url.replace(/\?.*/, '')] ?? {};
        return new Response(headers.location ? null : '<p>', {
          status: headers.location ? 302 : 200,
          headers: {
            'content-type': 'text/html',
            'access-control-allow-origin': '*',
            ...headers,
          },
        });
      },
    }),
  };
}

nodeTest('what a header and a `<meta>` ask for is a list, or nothing', () => {
  assert.deepEqual(acceptedHints('Sec-CH-DPR, DPR, nonsense'), [
    'sec-ch-dpr',
    'dpr',
  ]);
  for (const wrong of ['', 'dpr,', 'dpr rtt', ', dpr'])
    assert.deepEqual(acceptedHints(wrong), [], wrong);
  assert.deepEqual(
    [...delegatedHints('dpr https://a.test/x https://b.test; rtt; what')],
    [
      ['dpr', ['https://a.test', 'https://b.test']],
      ['rtt', []],
    ],
  );
  assert.equal(delegatedHints('sec-ch-dpr= sec-ch-width').size, 0);
  const ua = userAgentHints(AGENT);
  assert.equal(ua.platform, 'macOS');
  assert.ok(ua.brands.some((b) => b.brand === 'Google Chrome'));
});

nodeTest(
  'a site is told what it asked for from its next navigation on, until its data is cleared',
  async () => {
    const {
      network: net,
      sent,
      cookies,
    } = network({
      [`${APP}/asks`]: {
        'accept-ch': 'device-memory, rtt, downlink, viewport-width, dpr',
      },
      [`${APP}/fewer`]: { 'accept-ch': 'dpr' },
      [`${APP}/none`]: { 'accept-ch': '' },
      [`${APP}/clears`]: {
        'accept-ch': 'dpr',
        'clear-site-data': '"clientHints"',
      },
    });
    const go = async (url: string) => {
      await net.html(url);
      return sent.at(-1)!.hints;
    };
    assert.deepEqual(await go(`${APP}/asks`), {});
    assert.deepEqual(await go(`${APP}/`), {
      'device-memory': '8',
      rtt: '100',
      downlink: '7.1',
      'viewport-width': '800',
      dpr: '2',
    });
    // no other origin, and nothing sent in the clear
    assert.deepEqual(await go(`${OTHER}/`), {});
    assert.deepEqual(await go('http://app.test/'), {});
    await go(`${APP}/fewer`);
    assert.deepEqual(await go(`${APP}/`), { dpr: '2' });
    await go(`${APP}/none`);
    assert.deepEqual(await go(`${APP}/`), {});
    await go(`${APP}/clears`);
    assert.deepEqual(await go(`${APP}/`), {});
    // and what a host clears goes with the site's cookies
    await go(`${APP}/fewer`);
    cookies.clear('elsewhere.test');
    assert.deepEqual(await go(`${APP}/`), { dpr: '2' });
    cookies.clear('app.test');
    assert.deepEqual(await go(`${APP}/`), {});
  },
);

nodeTest(
  'a hint a page cannot do without is sent by asking again, once',
  async () => {
    const critical = { 'accept-ch': 'dpr, rtt', 'critical-ch': 'dpr' };
    const { network: net, sent } = network({
      [`${APP}/critical`]: critical,
      [`${APP}/away`]: { ...critical, location: `${OTHER}/critical` },
      [`${OTHER}/critical`]: critical,
      // one it did not ask for, and one nobody can say
      [`${APP}/not`]: { 'accept-ch': 'dpr', 'critical-ch': 'ect' },
      [`${APP}/unsaid`]: {
        'accept-ch': 'sec-ch-prefers-reduced-motion',
        'critical-ch': 'sec-ch-prefers-reduced-motion',
      },
    });
    const go = async (path: string) => {
      sent.length = 0;
      const page = await net.html(path);
      return { asked: sent.map((s) => 'dpr' in s.hints), page };
    };
    const first = await go(`${APP}/critical`);
    assert.deepEqual(first.asked, [false, true]);
    const { navigated, restarted, start } = first.page.timing!;
    // the navigation is the whole of it, and its fetch the second one
    assert.ok(navigated! <= restarted! && restarted! < start);
    assert.equal(first.page.timing!.hops.length, 1);
    assert.deepEqual((await go(`${APP}/critical`)).asked, [true]);
    // each origin on the way once
    net.clientHints!.clear();
    assert.deepEqual((await go(`${APP}/away`)).asked, [
      false,
      true,
      false,
      true,
    ]);
    net.clientHints!.clear();
    assert.equal((await go(`${APP}/not`)).asked.length, 1);
    assert.equal((await go(`${APP}/unsaid`)).asked.length, 1);
    // nor a form's POST, which would be sent twice
    net.clientHints!.clear();
    sent.length = 0;
    await net.html(`${APP}/critical`, {
      post: {
        body: 'a=1',
        contentType: 'application/x-www-form-urlencoded',
        from: `${APP}/`,
      },
    });
    assert.equal(sent.length, 1);
  },
);

/** The hints each URL a page fetched was asked for with. */
async function fetched(
  headers: Record<string, string>,
  urls: string[],
  more: { head?: string; on?: boolean; opaque?: boolean } = {},
): Promise<Record<string, string[]>> {
  const { network: net, sent } = network(
    {
      [`${APP}/page`]: headers,
      [`${APP}/away`]: { location: `${OTHER}/landed` },
    },
    more.on ?? true,
  );
  const doc = await net.html(`${APP}/page`);
  sent.length = 0;
  let done = false;
  await renderX11(
    h(Html, {
      source: `<!doctype html><head>${more.head ?? ''}</head><body><script>
        const m = document.querySelector('meta');
        if (m && m.content === '') m.content = 'dpr';
        document.head.insertAdjacentHTML('beforeend', '<meta http-equiv="Accept-CH" content="ect">');
        (async () => { for (const url of ${JSON.stringify(urls)}) await fetch(url).catch(() => {}); console.log('done'); })()</script>`,
      partial: false,
      baseUrl: doc.url,
      headers: doc.headers,
      scripts: {
        headers: doc.headers,
        fetch: net.fetcher(doc.url),
        clientHints: net.clientHints ?? undefined,
        userAgent: net.userAgent,
        log: () => (done = true),
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!done && Date.now() < end)
    await act(() => new Promise((r) => setTimeout(r, 5)));
  return Object.fromEntries(
    sent.map((s) => [s.url, Object.keys(s.hints).sort()]),
  );
}

test("a page's requests tell its own origin, and another only what its policy delegates", async () => {
  const urls = [`${APP}/a`, `${OTHER}/b`, `${APP}/away`];
  const asks = { 'accept-ch': 'dpr, rtt' };
  assert.deepEqual(await fetched(asks, urls), {
    [`${APP}/a`]: ['dpr', 'rtt'],
    [`${OTHER}/b`]: [],
    // and at each hop, by where it goes
    [`${APP}/away`]: ['dpr', 'rtt'],
    [`${OTHER}/landed`]: [],
  });
  assert.deepEqual(
    await fetched(
      {
        ...asks,
        'permissions-policy': `ch-dpr=(self "${OTHER}"), ch-rtt=()`,
      },
      urls,
    ),
    {
      [`${APP}/a`]: ['dpr'],
      [`${OTHER}/b`]: ['dpr'],
      [`${APP}/away`]: ['dpr'],
      [`${OTHER}/landed`]: ['dpr'],
    },
  );
});

test('a `<meta>` the parser met asks and delegates, and one a script wrote does not', async () => {
  const urls = [`${APP}/a`, `${OTHER}/b`];
  assert.deepEqual(
    await fetched({}, urls, {
      head: `<meta http-equiv="Delegate-CH" content="dpr ${OTHER}; rtt">`,
    }),
    { [`${APP}/a`]: ['dpr', 'rtt'], [`${OTHER}/b`]: ['dpr'] },
  );
  assert.deepEqual(
    await fetched({}, urls, {
      head: `<meta http-equiv="Accept-CH" content="">`,
    }),
    { [`${APP}/a`]: [], [`${OTHER}/b`]: [] },
  );
});

test('a sandboxed document says nothing, nor does a host that hands none in', async () => {
  const asks = { 'accept-ch': 'dpr' };
  assert.deepEqual(
    await fetched(
      { ...asks, 'content-security-policy': 'sandbox allow-scripts' },
      [`${APP}/a`],
    ),
    { [`${APP}/a`]: [] },
  );
  assert.deepEqual(await fetched(asks, [`${APP}/a`], { on: false }), {
    [`${APP}/a`]: [],
  });
});
