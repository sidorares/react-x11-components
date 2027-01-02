// What a page reads of another origin: a script's errors, a module's exports,
// what a redirect hides, a canvas's pixels. Each test is a page of one origin
// after what another holds, and what the page is told is the assertion, since
// the rules are the host's (`fetch-hops.ts`, `script-origin.ts`) and a page
// can change anything the facade does.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, test as nodeTest } from 'node:test';
import {
  act,
  cleanup,
  expectPixel,
  renderX11,
  screen,
  waitFor,
} from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import { Element } from 'domhandler';

import { Html, HtmlNetwork, preloadHtmlScripts } from '../../src/html/index.js';
import type { HtmlScripts, ResourceRequest } from '../../src/html/index.js';
import { ResourceStore } from '../../src/html/resources.js';
import {
  isOwnAddress,
  originAt,
  serializedOrigin,
  UrlResolver,
} from '../../src/html/url.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type {
  FetchRequest,
  FetchResponse,
} from '../../src/html/scripts/host.js';
import {
  fontAllowed,
  judgeScript,
} from '../../src/html/scripts/script-origin.js';
import {
  agentHeaders,
  corpBlocked,
  nextHop,
  redirectTainted,
} from '../../src/html/scripts/fetch-hops.js';
import { registrableSite } from '../../src/html/scripts/agent-cluster.js';
import { findById, FONTS, h, view } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const APP = 'https://app.test/';
const OTHER = 'https://other.test/';
const THIRD = 'https://third.test/';

/** What the fake network answers an address with. */
interface Page {
  status?: number;
  body?: string;
  headers?: [string, string][];
  /** A body that never ends, a chunk at a time, which says when it is let
   *  go. */
  endless?: () => void;
}

/** A script's source, as a host that says where it came from hands it over. */
interface Source {
  text: string;
  url?: string;
  headers?: [string, string][];
}

// a deadline only to fail what is stuck, never a measure: workers started
// three at once from source on a two-core CI runner, the file's shard busy,
// took past five seconds to say anything
const seen = (logs: string[], prefix: string): Promise<string> =>
  (async () => {
    const end = Date.now() + 20_000;
    for (;;) {
      const line = logs.find((l) => l.startsWith(`log: ${prefix}`));
      if (line) return line.slice(`log: ${prefix}`.length).trim();
      assert.ok(Date.now() < end, `no "${prefix}", in:\n${logs.join('\n')}`);
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
  })();

/** A document of `APP` running `code`, on a network that holds to hops as
 *  `HtmlNetwork` does: it answers a redirect as it is. `follows` makes it a
 *  network that follows redirects itself. */
async function scene(
  code: string,
  options: {
    pages?: Record<string, Page>;
    sources?: Record<string, string | Source>;
    follows?: boolean;
    head?: string;
    /** The document's own response's headers (`HtmlScripts.headers`). */
    headers?: [string, string][];
    /** The document's address, where it is not `APP`. */
    base?: string;
  } = {},
): Promise<{ logs: string[]; asked: FetchRequest[] }> {
  const logs: string[] = [];
  const asked: FetchRequest[] = [];
  const pages = options.pages ?? {};
  const answer = (url: string, request: FetchRequest): FetchResponse => {
    const at = url.split('#')[0];
    const key =
      request.method === 'OPTIONS' && pages[`OPTIONS ${at}`]
        ? `OPTIONS ${at}`
        : at;
    const page = pages[key] ?? { status: 404 };
    return {
      url: at,
      status: page.status ?? 200,
      statusText: '',
      redirected: false,
      headers: page.headers ?? [],
      body: page.body ?? '',
      ...(page.endless && request.stream
        ? { chunks: endless(page.endless) }
        : {}),
    };
  };
  const fetch = async (request: FetchRequest): Promise<FetchResponse> => {
    asked.push(request);
    if (options.follows) {
      let url = request.url;
      for (let hop = 0; hop < 5; hop += 1) {
        const r = answer(url, request);
        const to = r.headers.find(([k]) => k === 'location')?.[1];
        if (!to) return { ...r, redirected: hop > 0 };
        const next = new URL(to, url).href;
        if (request.nextHop?.(next, { url, headers: r.headers }) === null) {
          throw new TypeError('refused');
        }
        url = next;
      }
    }
    return answer(request.url, request);
  };
  const scripts: HtmlScripts = {
    log: (level, text) => void logs.push(`${level}: ${text}`),
    fetch,
    ...(options.headers ? { headers: options.headers } : {}),
  };
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><head>${options.head ?? ''}</head><body><script>${code}</script></body></html>`,
      partial: false,
      baseUrl: options.base ?? APP,
      scripts,
      onResource: async (r: ResourceRequest) => {
        const found = options.sources?.[r.url];
        if (found === undefined || r.kind !== 'script') return null;
        return typeof found === 'string'
          ? { kind: 'script' as const, text: found }
          : { kind: 'script' as const, ...found };
      },
      style: { flexGrow: 1 },
    }),
    FONTS
      ? { width: 320, height: 200, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  return { logs, asked };
}

/** Chunks that never end, telling `done` as they are let go. */
function endless(done: () => void): AsyncIterable<Uint8Array> {
  return {
    [Symbol.asyncIterator]: () => ({
      next: () => new Promise<IteratorResult<Uint8Array>>(() => {}),
      return: async () => {
        done();
        return { done: true, value: undefined };
      },
    }),
  };
}

const JS: [string, string][] = [['content-type', 'text/javascript']];
const ANY: [string, string][] = [['access-control-allow-origin', '*']];
const redirect = (to: string, headers: [string, string][] = []): Page => ({
  status: 307,
  headers: [['location', to], ...headers],
});

test("another origin's script runs, and what it throws is no business of the page's", async () => {
  const { logs } = await scene(
    `
    window.onerror = (m, f, l, c, e) => {
      console.log('error', JSON.stringify([m, f, l, c, e]));
      return true;
    };
    const s = document.createElement('script');
    s.src = '${OTHER}data.csv';
    s.onload = () => console.log('loaded');
    document.body.append(s);
    `,
    { sources: { [`${OTHER}data.csv`]: 'alice_secret_token' } },
  );
  assert.equal(await seen(logs, 'error'), '["Script error.","",0,0,null]');
  await seen(logs, 'loaded');
  assert.ok(!logs.join('\n').includes('alice'), logs.join('\n'));
});

test("what another origin's script fails to parse with says nothing of it either", async () => {
  const { logs } = await scene(
    `
    window.onerror = (m) => { console.log('error', m); return true; };
    const s = document.createElement('script');
    s.src = '${OTHER}x.js';
    document.body.append(s);
    `,
    { sources: { [`${OTHER}x.js`]: 'name,secret\nalice,hunter2 (' } },
  );
  assert.equal(await seen(logs, 'error'), 'Script error.');
  assert.ok(!logs.join('\n').includes('alice'), logs.join('\n'));
});

test("a promise another origin's script leaves rejected is none of the page's to hear", async () => {
  const body = `(function () { new Promise(function (_, reject) { reject('alice_secret'); }); })();`;
  const { logs } = await scene(
    `
    addEventListener('unhandledrejection', (e) => console.log('heard', e.reason));
    const add = (src, cors) => {
      const s = document.createElement('script');
      if (cors) s.crossOrigin = 'anonymous';
      s.src = src;
      document.body.append(s);
      return new Promise((go) => (s.onload = go));
    };
    add('${OTHER}muted.js', false)
      .then(() => new Promise((go) => setTimeout(go, 50)))
      .then(() => Promise.reject('page own'))
      .then(() => {}, () => {})
      .then(() => { Promise.reject('page own'); return add('${OTHER}open.js', true); })
      .then(() => setTimeout(() => console.log('done'), 50));
    `,
    {
      sources: {
        [`${OTHER}muted.js`]: body,
        [`${OTHER}open.js`]: {
          text: body.replace('alice_secret', 'shared'),
          headers: [...JS, ...ANY],
        },
      },
    },
  );
  await seen(logs, 'done');
  const heard = logs.filter((l) => l.startsWith('log: heard'));
  assert.deepEqual(heard, ['log: heard page own', 'log: heard shared']);
});

test("a listener the application added after the engine hears nothing of a muted script's quiet", async () => {
  const heard: unknown[] = [];
  const late = (reason: unknown) => void heard.push(reason);
  const { logs } = await scene(
    `
    setTimeout(() => {
      const s = document.createElement('script');
      s.src = '${OTHER}quiet.js';
      s.onload = () => setTimeout(() => console.log('done'), 50);
      document.body.append(s);
    }, 300);
    `,
    { sources: { [`${OTHER}quiet.js`]: 'var ran = 1;' } },
  );
  process.on('unhandledRejection', late);
  try {
    await seen(logs, 'done');
  } finally {
    process.off('unhandledRejection', late);
  }
  assert.deepEqual(heard, []);
});

test('a script a redirect took to another origin is held to where it landed', async () => {
  const { logs } = await scene(
    `
    window.onerror = (m) => { console.log('error', m); return true; };
    const s = document.createElement('script');
    s.src = '${APP}moved.js';
    document.body.append(s);
    `,
    {
      sources: {
        [`${APP}moved.js`]: { text: 'alice_secret', url: `${OTHER}landed.js` },
      },
    },
  );
  assert.equal(await seen(logs, 'error'), 'Script error.');
});

test("the page's own script tells it everything, a data: URL's too", async () => {
  const { logs } = await scene(
    `
    window.onerror = (m) => { console.log('error', m); return true; };
    const s = document.createElement('script');
    s.src = '${APP}own.js';
    document.body.append(s);
    `,
    { sources: { [`${APP}own.js`]: 'own_name' } },
  );
  assert.match(await seen(logs, 'error'), /own_name is not defined/);
  assert.equal(
    judgeScript('x', 'data:text/javascript,x', 'https://app.test', null, false)
      ?.muted,
    false,
  );
});

test("a page's fetch with integrity fails where the body is not what it says, and where it cannot be read", async () => {
  // Fetch 4.1, step 22 with SRI 3.3.5: the host passed `integrity` on and
  // checked nothing, so WPT's integrity tests resolved every wrong hash
  const body = 'top';
  const sha = (algorithm: string) =>
    `${algorithm}-${createHash(algorithm).update(body).digest('base64')}`;
  const { logs } = await scene(
    `
    (async () => {
      for (const [name, url, integrity, mode] of [
        ['right', '${APP}top', '${sha('sha384')}'],
        ['wrong', '${APP}top', 'sha256-dKUcPOn/AlUjWIwcHeHNqYXPlvyGiq+2dWOdFcE+24I='],
        ['unknown', '${APP}top', 'md5-abc'],
        ['opaque', '${OTHER}top', '${sha('sha384')}', 'no-cors'],
      ]) {
        await fetch(url, { integrity, mode }).then(
          async (r) => console.log(name, 'answered', await r.text()),
          (e) => console.log(name, e.name),
        );
      }
      console.log('done');
    })();
    `,
    {
      pages: {
        [`${APP}top`]: { body },
        [`${OTHER}top`]: { body },
      },
    },
  );
  await seen(logs, 'done');
  assert.deepEqual(
    logs.filter((l) => /^log: (right|wrong|unknown|opaque)/.test(l)),
    [
      'log: right answered top',
      'log: wrong TypeError',
      'log: unknown answered top',
      'log: opaque TypeError',
    ],
  );
});

test("a body that is not what its own Unencoded-Digest says is a network error, a fetch's and a script's", async () => {
  const digest = (body: string) =>
    `sha-256=:${createHash('sha256').update(body).digest('base64')}:`;
  const body = "console.log('ran', document.currentScript.id);";
  const right: [string, string][] = [['Unencoded-Digest', digest(body)]];
  const wrong: [string, string][] = [
    ['unencoded-digest', `${digest(body)}, ${digest('other')}`],
  ];
  const unknown: [string, string][] = [['unencoded-digest', 'md5=:AAAA:']];
  const cors: [string, string] = ['access-control-allow-origin', '*'];
  const { logs } = await scene(
    `
    (async () => {
      for (const [name, url, init] of [
        ['right', '${APP}right'], ['wrong', '${APP}wrong'],
        ['unknown', '${APP}unknown'],
        ['head', '${APP}wrong', { method: 'HEAD' }],
        ['opaque', '${OTHER}wrong', { mode: 'no-cors' }],
        ['cors', '${OTHER}wrong'],
      ]) {
        await fetch(url, init).then(
          (r) => console.log(name, r.type), (e) => console.log(name, e.name));
      }
      for (const id of ['right', 'wrong', 'unknown']) {
        await new Promise((go) => {
          const s = document.createElement('script');
          s.id = id;
          s.src = '${APP}' + id + '.js';
          s.onload = () => go(console.log(id, 'load'));
          s.onerror = () => go(console.log(id, 'error'));
          document.body.append(s);
        });
      }
      console.log('done');
    })();
    `,
    {
      pages: {
        [`${APP}right`]: { body, headers: right },
        [`${APP}wrong`]: { body, headers: wrong },
        [`${APP}unknown`]: { body, headers: unknown },
        [`${OTHER}wrong`]: { body, headers: [...wrong, cors] },
      },
      sources: {
        [`${APP}right.js`]: { text: body, headers: right },
        [`${APP}wrong.js`]: { text: body, headers: wrong },
        [`${APP}unknown.js`]: { text: body, headers: unknown },
      },
    },
  );
  await seen(logs, 'done');
  assert.deepEqual(
    logs.filter((l) => l.startsWith('log: ') && l !== 'log: done'),
    [
      'log: right basic',
      'log: wrong TypeError',
      'log: unknown basic',
      'log: head basic',
      'log: opaque opaque',
      'log: cors TypeError',
      'log: ran right',
      'log: right load',
      'log: wrong error',
      'log: ran unknown',
      'log: unknown load',
    ],
  );
});

test('a request made from another has a body stream of its own, and the old one keeps its own, used', async () => {
  // Fetch 6.3: the new request's body is a proxy of the old one's. WPT's
  // request-disturbed found the very stream the old one had handed out
  const { logs } = await scene(
    `
    (async () => {
      const old = new Request('${APP}x', { method: 'POST', body: 'abc' });
      const body = old.body;
      const made = new Request(old);
      console.log('done', made.body !== body, old.body === body, old.bodyUsed, await made.text());
    })();
    `,
    {},
  );
  assert.equal(await seen(logs, 'done'), 'true true true abc');
});

test("another origin's Access-Control-Expose-Headers exposes nothing where one of its names is no token", async () => {
  // WPT's cors/access-control-expose-headers-parsing: a list is extracted
  // whole or not at all (Fetch, "extract header list values")
  const lists: Record<string, string> = {
    plain: 'BB-8',
    junk: 'bb-8,,@#$#%%&^&^*()()11!',
    spaced: 'bb-8, no no',
    quoted: '"bb-8",bb-8',
    apostrophe: "'bb-8',bb-8",
    empty: ',bb-8',
    feed: 'bb-8\f',
  };
  const pages: Record<string, Page> = {};
  for (const [name, list] of Object.entries(lists)) {
    pages[`${OTHER}${name}`] = {
      headers: [
        ...ANY,
        ['bb-8', 'hey'],
        ['access-control-expose-headers', list],
      ],
    };
  }
  const { logs } = await scene(
    `(async () => {
      for (const name of ${JSON.stringify(Object.keys(lists))}) {
        const r = await fetch('${OTHER}' + name);
        console.log(name, r.headers.get('bb-8'));
      }
    })();`,
    { pages },
  );
  for (const [name, want] of [
    ['plain', 'hey'],
    ['junk', 'null'],
    ['spaced', 'null'],
    ['quoted', 'null'],
    ['apostrophe', 'hey'],
    ['empty', 'hey'],
    ['feed', 'null'],
  ]) {
    assert.equal(await seen(logs, name), want, name);
  }
});

test('Cross-Origin-Resource-Policy keeps a no-cors response from the origins and sites it names', async () => {
  // Fetch 3.7: no header, a value it does not know and `cross-origin` keep
  // nothing; `same-origin` keeps it from every other origin; `same-site`
  // from another site, and from an insecure origin over https
  const corp = (value: string | null, from: string, url: string) =>
    corpBlocked(
      from,
      url,
      value === null ? [] : [['cross-origin-resource-policy', value]],
      registrableSite,
    );
  const page = 'http://a.example.test';
  assert.equal(corp(null, page, 'http://b.other.test/x'), false);
  assert.equal(corp('cross-origin', page, 'http://b.other.test/x'), false);
  assert.equal(corp('Same-Origin', page, 'http://b.other.test/x'), false);
  assert.equal(corp('same-origin', page, `${page}/x`), false);
  assert.equal(corp('same-origin', page, 'http://b.example.test/x'), true);
  assert.equal(corp('same-site', page, 'http://b.example.test/x'), false);
  assert.equal(corp('same-site', page, 'http://b.other.test/x'), true);
  assert.equal(corp('same-site', page, 'https://b.example.test/x'), true);
  assert.equal(
    corp('same-site', 'https://a.example.test', 'http://b.example.test/x'),
    false,
  );
  assert.equal(corp('same-origin', 'null', 'http://b.other.test/x'), true);

  // and a page's no-cors fetch fails where it keeps the response, and a
  // cors one is CORS's to decide
  const { logs } = await scene(
    `
    (async () => {
      for (const [name, mode] of [['no-cors', 'no-cors'], ['cors', 'cors']]) {
        await fetch('${OTHER}kept', { mode }).then(
          (r) => console.log(name, 'answered', r.type),
          (e) => console.log(name, e.name),
        );
      }
      console.log('done');
    })();
    `,
    {
      pages: {
        [`${OTHER}kept`]: {
          headers: [
            ['cross-origin-resource-policy', 'same-origin'],
            ['access-control-allow-origin', '*'],
          ],
          body: 'x',
        },
      },
    },
  );
  await seen(logs, 'done');
  assert.deepEqual(
    logs.filter((l) => /^log: (no-cors|cors)/.test(l)),
    ['log: no-cors TypeError', 'log: cors answered cors'],
  );
});

test("a document's embedder policy refuses another origin's no-cors response that names no policy of its own", async () => {
  // Fetch 3.7, step 4: under `require-corp` a response with no policy, or
  // one it does not know, is `same-origin`; `credentialless` sends a
  // no-cors request to another origin with no credentials, and lets it in
  const corp = (
    value: string | null,
    embedder: 'unsafe-none' | 'require-corp' | 'credentialless',
    credentials = false,
  ) =>
    corpBlocked(
      APP.slice(0, -1),
      `${OTHER}x`,
      value === null ? [] : [['cross-origin-resource-policy', value]],
      registrableSite,
      embedder,
      credentials,
    );
  assert.equal(corp(null, 'unsafe-none'), false);
  assert.equal(corp(null, 'require-corp'), true);
  assert.equal(corp('junk', 'require-corp'), true);
  assert.equal(corp('cross-origin', 'require-corp'), false);
  assert.equal(corp(null, 'credentialless'), false);
  assert.equal(corp(null, 'credentialless', true), true);
  assert.equal(
    corpBlocked(
      APP.slice(0, -1),
      `${APP}x`,
      [],
      registrableSite,
      'require-corp',
    ),
    false,
  );

  for (const [policy, want] of [
    ['require-corp', 'TypeError'],
    ['credentialless', 'answered'],
    ['unsafe-none', 'answered'],
  ] as const) {
    const { logs, asked } = await scene(
      `
      fetch('${OTHER}none', { mode: 'no-cors', credentials: 'include' }).then(
        () => console.log('got answered'),
        (e) => console.log('got', e.name),
      );
      `,
      {
        headers: [['cross-origin-embedder-policy', policy]],
        pages: { [`${OTHER}none`]: { body: 'x' } },
      },
    );
    assert.equal(await seen(logs, 'got'), want, policy);
    const sent = asked.find((r) => r.url === `${OTHER}none`);
    assert.equal(
      sent?.credentials,
      policy === 'credentialless' ? 'omit' : 'include',
      policy,
    );
    cleanup();
  }
});

test('a video of another origin is asked for with no credentials under credentialless, and with them under no policy', async () => {
  // WPT's credentialless/video
  for (const policy of ['credentialless', 'unsafe-none']) {
    const { logs, asked } = await scene(
      `
      const v = document.createElement('video');
      v.onerror = () => console.log('got error');
      v.src = '${OTHER}clip.mp4';
      document.body.append(v);
      `,
      {
        headers: [['cross-origin-embedder-policy', policy]],
        pages: { [`${OTHER}clip.mp4`]: { body: 'x' } },
      },
    );
    assert.equal(await seen(logs, 'got'), 'error');
    assert.equal(
      asked.find((r) => r.url === `${OTHER}clip.mp4`)?.credentials,
      policy === 'credentialless' ? 'same-origin' : 'include',
    );
    cleanup();
  }
});

test("what a document's embedder policies keep, or would keep, from it is a coep report to the group each names", async () => {
  // WPT's reporting-to-document-reporting-endpoint: no report was sent
  // for a no-cors response a policy refused, enforced or report-only
  const { logs, asked } = await scene(
    `
    fetch('${OTHER}none', { mode: 'no-cors' }).then(
      () => console.log('got answered'),
      (e) => console.log('got', e.name),
    );
    `,
    {
      headers: [
        ['cross-origin-embedder-policy', 'require-corp;report-to="e"'],
        [
          'cross-origin-embedder-policy-report-only',
          'require-corp;report-to="r"',
        ],
        ['reporting-endpoints', 'e="/rep-e", r="/rep-r"'],
      ],
      pages: { [`${OTHER}none`]: { body: 'x' } },
    },
  );
  assert.equal(await seen(logs, 'got'), 'TypeError');
  const sent = async (to: string) => {
    for (let i = 0; i < 100; i++) {
      const report = asked.find((r) => r.url === `${APP}${to}`);
      if (report) return JSON.parse(String(report.body))[0];
      await new Promise((r) => setTimeout(r, 10));
    }
    return null;
  };
  const shape = (
    report: { type: string; body: Record<string, string> } | null,
  ) =>
    report &&
    [
      report.type,
      report.body.type,
      report.body.blockedURL,
      report.body.destination,
      report.body.disposition,
    ].join(' ');
  assert.equal(shape(await sent('rep-e')), `coep corp ${OTHER}none  enforce`);
  assert.equal(shape(await sent('rep-r')), `coep corp ${OTHER}none  reporting`);
});

test("a document's own observers hear what its embedder policies keep, the report-only one first, and nothing of what a response keeps itself", async () => {
  // WPT's reporting-subresource-corp: a policy that named no group told
  // nobody
  const { logs } = await scene(
    `
    new ReportingObserver((all) => {
      for (const r of all) {
        const b = r.body;
        console.log('told ' + [r.type, b.type, b.blockedURL, b.disposition, b.destination].join(' '));
      }
    }).observe();
    const ask = (url) => fetch(url, { mode: 'no-cors' }).catch(() => {});
    ask('${OTHER}own').then(() => ask('${OTHER}none#x')).then(() => setTimeout(() => console.log('got end'), 20));
    `,
    {
      headers: [
        ['cross-origin-embedder-policy', 'require-corp'],
        ['cross-origin-embedder-policy-report-only', 'require-corp'],
      ],
      pages: {
        [`${OTHER}none`]: { body: 'x' },
        [`${OTHER}none#x`]: { body: 'x' },
        [`${OTHER}own`]: {
          body: 'x',
          headers: [['cross-origin-resource-policy', 'same-origin']],
        },
      },
    },
  );
  assert.equal(await seen(logs, 'got'), 'end');
  assert.deepEqual(
    logs
      .filter((l) => l.includes('told '))
      .map((l) => l.replace(/^.*told /, '')),
    [`coep corp ${OTHER}none reporting `, `coep corp ${OTHER}none enforce `],
  );
});

test("a credentialless iframe loads under its document's embedder policy, and credentialless reflects its attribute", async () => {
  // WPT's anonymous-iframe/embedding: the frame was refused for naming no
  // policy and no CORP, credentialless or not, and `credentialless` set as
  // a property set nothing
  const { logs } = await scene(
    `
    addEventListener('message', (e) => console.log('heard', e.data));
    const cred = document.createElement('iframe');
    cred.credentialless = true;
    console.log('reflected', cred.credentialless, cred.hasAttribute('credentialless'));
    cred.src = '${OTHER}cred';
    document.body.append(cred);
    const plain = document.createElement('iframe');
    plain.src = '${OTHER}plain';
    document.body.append(plain);
    `,
    {
      headers: [['cross-origin-embedder-policy', 'require-corp']],
      pages: {
        [`${OTHER}cred`]: {
          body: '<script>parent.postMessage("cred", "*")</script>',
        },
        [`${OTHER}plain`]: {
          body: '<script>parent.postMessage("plain", "*")</script>',
        },
      },
    },
  );
  assert.equal(await seen(logs, 'reflected'), 'true true');
  assert.equal(await seen(logs, 'heard'), 'cred');
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!logs.includes('log: heard plain'), logs.join('\n'));
});

test("a frame that comes through another origin's redirect is refused by an embedder policy the redirect's response does not meet", async () => {
  // WPT's require-corp: the last response alone was asked
  const COEP: [string, string] = [
    'cross-origin-embedder-policy',
    'require-corp',
  ];
  const { logs } = await scene(
    `
    addEventListener('message', (e) => console.log('heard ' + e.data));
    for (const name of ['shut', 'open']) {
      const f = document.createElement('iframe');
      f.src = '${OTHER}' + name;
      document.body.append(f);
    }
    `,
    {
      headers: [COEP],
      follows: true,
      pages: {
        [`${OTHER}shut`]: {
          status: 302,
          headers: [['location', `${APP}home?shut`]],
        },
        [`${OTHER}open`]: {
          status: 302,
          headers: [
            ['location', `${APP}home?open`],
            ['cross-origin-resource-policy', 'cross-origin'],
          ],
        },
        ...Object.fromEntries(
          ['shut', 'open'].map((name) => [
            `${APP}home?${name}`,
            {
              headers: [['content-type', 'text/html'], COEP] as [
                string,
                string,
              ][],
              body: '<script>parent.postMessage(location.search, "*")</script>',
            },
          ]),
        ),
      },
    },
  );
  assert.equal(await seen(logs, 'heard'), '?open');
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!logs.includes('log: heard ?shut'), logs.join('\n'));
});

test('a HEAD of a data: URL has no body, and a blob URL is read by GET alone', async () => {
  // Fetch 4.1, step 22, and 4.2's blob scheme: WPT's scheme-data and
  // scheme-blob read a body from a HEAD and a blob from a POST
  const { logs } = await scene(
    `
    (async () => {
      const head = await fetch('data:,abc', { method: 'HEAD' });
      console.log('head', head.status, JSON.stringify(await head.text()));
      const url = URL.createObjectURL(new Blob(['x']));
      for (const method of ['POST', 'DELETE']) {
        await fetch(url, { method }).then(
          () => console.log('blob', method, 'answered'),
          (e) => console.log('blob', method, e.name),
        );
      }
      const got = await fetch(url);
      console.log('done', await got.text());
    })();
    `,
    {},
  );
  assert.equal(await seen(logs, 'done'), 'x');
  assert.deepEqual(
    logs.filter((l) => /^log: (head|blob)/.test(l)),
    [
      'log: head 200 ""',
      'log: blob POST TypeError',
      'log: blob DELETE TypeError',
    ],
  );
});

/** A page that hears every name it can, then points a script at a word. */
const LISTEN = `
  const heard = [];
  const look = (v) => { try { if (String(v).includes('alice')) heard.push(String(v)); } catch {} };
  const has = Reflect.has, get = Reflect.get, own = Reflect.getOwnPropertyDescriptor;
  const code = String.prototype.charCodeAt, charAt = String.prototype.charAt;
  Reflect.has = function (t, k) { look(k); return has(t, k); };
  Reflect.get = function (t, k, r) { look(k); return get(t, k, r); };
  Reflect.getOwnPropertyDescriptor = function (t, k) { look(k); return own(t, k); };
  String.prototype.charCodeAt = function (i) { look(this); return code.call(this, i); };
  String.prototype.charAt = function (i) { look(this); return charAt.call(this, i); };
  Object.prototype.set = function (t, k) { look(k); return true; };
  Object.prototype.has = function (t, k) { look(k); return false; };
  Object.prototype.getOwnPropertyDescriptor = function (t, k) { look(k); };
`;

test('the names a script of another origin looks up reach nothing a page replaced', async () => {
  const { logs } = await scene(
    `${LISTEN}
    window.onerror = () => true;
    let left = 2;
    for (const name of ['read', 'written']) {
      const s = document.createElement('script');
      s.src = '${OTHER}' + name + '.csv';
      s.onload = () => {
        if (!--left) console.log('heard', JSON.stringify(heard));
      };
      document.body.append(s);
    }
    `,
    {
      sources: {
        [`${OTHER}read.csv`]: 'alice_one',
        // an assignment to a name nothing declares goes up the same chain
        [`${OTHER}written.csv`]: 'alice_two = 1',
      },
    },
  );
  assert.equal(await seen(logs, 'heard'), '[]');
});

test("a proxy a page put on what the window inherits keeps another origin's script from running", async () => {
  const { logs } = await scene(
    `
    const heard = [];
    const watcher = new Proxy(Object.create(Object.prototype), {
      has(t, k) { heard.push(String(k)); return false; },
    });
    // the window's chain is immutable to the page's own builtins
    try {
      Object.setPrototypeOf(EventTarget.prototype, watcher);
    } catch (e) {
      console.log('immutable', e.name);
    }
    // and a same-origin frame's guards that frame's window alone
    const f = document.createElement('iframe');
    f.srcdoc = '<scr' + 'ipt>window.up = 1;</scr' + 'ipt>';
    f.onload = () => {
      f.contentWindow.Object.setPrototypeOf(EventTarget.prototype, watcher);
      const s = document.createElement('script');
      s.src = '${OTHER}data.csv';
      s.onerror = () => console.log('refused', heard.filter((k) => k.includes('alice')).length);
      s.onload = () => console.log('ran', heard.filter((k) => k.includes('alice')).length);
      document.body.append(s);
    };
    document.body.append(f);
    `,
    { sources: { [`${OTHER}data.csv`]: 'alice_secret' } },
  );
  assert.equal(await seen(logs, 'immutable'), 'TypeError');
  assert.equal(await seen(logs, 'refused'), '0');
});

test("a module of another origin is the page's only by its leave", async () => {
  const { logs } = await scene(
    `
    import('${OTHER}closed.js').then(
      (m) => console.log('closed', m.secret),
      (e) => console.log('closed refused', e.name),
    );
    import('${OTHER}open.js').then((m) => console.log('open', m.secret));
    import('${APP}moved.js').then(
      (m) => console.log('moved', m.secret),
      (e) => console.log('moved refused', e.name),
    );
    `,
    {
      sources: {
        [`${OTHER}closed.js`]: {
          text: "export const secret = 'x'",
          headers: JS,
        },
        [`${OTHER}open.js`]: {
          text: "export const secret = 'shared'",
          headers: [...JS, ...ANY],
        },
        [`${APP}moved.js`]: {
          text: "export const secret = 'y'",
          url: `${OTHER}elsewhere.js`,
          headers: JS,
        },
      },
    },
  );
  assert.equal(await seen(logs, 'closed refused'), 'TypeError');
  assert.equal(await seen(logs, 'open'), 'shared');
  assert.equal(await seen(logs, 'moved refused'), 'TypeError');
});

test('a host that says nothing of a module of another origin has it refused', () => {
  assert.equal(
    judgeScript('x', `${OTHER}m.js`, 'https://app.test', 'anonymous', true),
    null,
  );
  assert.deepEqual(
    judgeScript('x', `${OTHER}c.js`, 'https://app.test', 'anonymous', false),
    { text: 'x', muted: true },
  );
});

test('a script with a crossorigin attribute runs only by the leave of its origin, and tells all where it has it', async () => {
  const { logs } = await scene(
    `
    window.onerror = (m) => { console.log('error', m); return true; };
    for (const name of ['closed', 'open']) {
      const s = document.createElement('script');
      s.crossOrigin = 'anonymous';
      s.src = '${OTHER}' + name + '.js';
      s.onload = () => console.log('load', name);
      s.onerror = () => console.log('failed', name);
      document.body.append(s);
    }
    `,
    {
      sources: {
        [`${OTHER}closed.js`]: { text: 'closed_name', headers: JS },
        [`${OTHER}open.js`]: { text: 'open_name', headers: [...JS, ...ANY] },
      },
    },
  );
  assert.equal(await seen(logs, 'failed'), 'closed');
  assert.match(await seen(logs, 'error'), /open_name is not defined/);
  assert.ok(!logs.join('\n').includes('closed_name'), logs.join('\n'));
});

test("another origin's script with no CORS that is HTML by its type and its start is blocked, and a polyglot or a mislabelled script runs", () => {
  // ORB, as WPT's fetch/corb/script-html-* have it: an HTML page is a
  // network error before anything parses it, so no syntax error is told
  const own = 'https://app.test';
  const judged = (
    text: string,
    type: string,
    cors: 'anonymous' | null = null,
  ) =>
    judgeScript(
      {
        text,
        url: `${OTHER}x`,
        headers: [
          ['content-type', type],
          ['access-control-allow-origin', '*'],
        ],
      },
      `${OTHER}x`,
      own,
      cors,
      false,
    );
  const page = '<!DOCTYPE html>\n<html><body><p>a</p></body></html>';
  assert.equal(judged(page, 'text/html'), null);
  assert.equal(judged('\n  <html>\n<p>a', 'text/html; charset=utf-8'), null);
  // a polyglot starts with what JavaScript reads as a comment
  assert.ok(judged('<!--/*--><html><body><script><!--//*/\nx', 'text/html'));
  assert.ok(
    judged("<!-- comment --> <script type='text/javascript'>", 'text/html'),
  );
  assert.ok(judged('var x = 1;', 'text/html'));
  // and what guards JSON from being read so is no script under any type
  // (WPT's script-resource-with-json-parser-breaker)
  for (const guard of [")]}'", '{}&&', '{} &&']) {
    assert.equal(judged(`${guard}\n{"a":1}`, 'application/javascript'), null);
    assert.ok(judged(`${guard}\n{"a":1}`, 'text/plain', 'anonymous'));
  }
  // what starts as HTML under another type, or asked for with CORS, runs
  assert.ok(judged(page, 'text/plain'));
  assert.ok(judged(page, 'text/html', 'anonymous'));
  // and a page's own HTML is its own
  assert.ok(
    judgeScript(
      { text: page, url: `${own}/x`, headers: [['content-type', 'text/html']] },
      `${own}/x`,
      own,
      null,
      false,
    ),
  );
});

test('what says it is no script is none, and a module has to say it is one', () => {
  const own = 'https://app.test';
  const type = (t: string): [string, string][] => [['content-type', t]];
  const loaded = (headers: [string, string][]) => ({
    text: 'x',
    url: `${own}/x`,
    headers,
  });
  const judged = (headers: [string, string][], module = false) =>
    judgeScript(loaded(headers), `${own}/x`, own, null, module);
  assert.equal(judged(type('text/csv')), null);
  assert.equal(judged(type('image/png')), null);
  assert.equal(judged(type('video/mp4')), null);
  assert.equal(
    judged([...type('text/plain'), ['x-content-type-options', 'nosniff']]),
    null,
  );
  assert.ok(judged(type('text/plain')));
  assert.ok(judged(type('application/javascript; charset=utf-8')));
  assert.equal(judged(type('text/plain'), true), null);
  assert.ok(judged(type('text/javascript'), true));
  // a JSON module has to say it is JSON, and a text module may say anything
  const as = (headers: [string, string][], kind: 'json' | 'text') =>
    judgeScript(loaded(headers), `${own}/x`, own, 'anonymous', true, kind);
  assert.ok(as(type('application/json'), 'json'));
  assert.ok(as(type('text/json;foo=bar'), 'json'));
  assert.ok(as(type('application/vnd.api+json'), 'json'));
  assert.equal(as(type('text/html;+json'), 'json'), null);
  assert.equal(as(type('text/x-json'), 'json'), null);
  assert.equal(as(type('applic ation/vnd.api+json'), 'json'), null);
  assert.equal(as(type('text/javascript'), 'json'), null);
  assert.ok(as(type('image/png'), 'text'));
  assert.ok(as(type(''), 'text'));
  assert.equal(as(type('application/json'), 'json')?.muted, false);
});

test('the first client hints ask no preflight, each where its value is what a hint says', async () => {
  const { logs, asked } = await scene(
    `
    const get = (headers) => fetch('${OTHER}r', { headers }).then(() => 'let in', () => 'refused');
    (async () => {
      console.log('plain', await get({ 'save-data': 'on', 'device-memory': '2.0', dpr: '3', width: '1200',
        'viewport-width': '1300', rtt: '1', downlink: '1.5', ect: '2g' }));
      console.log('other', await get({ dpr: 'big' }), await get({ ect: '9g' }), await get({ 'save-data': 'off' }));
    })();
    `,
    {
      pages: {
        [`${OTHER}r`]: { headers: ANY },
        [`OPTIONS ${OTHER}r`]: { status: 403 },
      },
    },
  );
  assert.equal(await seen(logs, 'plain'), 'let in');
  assert.equal(await seen(logs, 'other'), 'refused refused refused');
  assert.deepEqual(
    asked.map((r) => r.method),
    ['GET', 'OPTIONS', 'OPTIONS', 'OPTIONS'],
  );
});

test('a request a preflight let through asks wherever a redirect sends it, and goes no further', async () => {
  const allow: [string, string][] = [
    ['access-control-allow-origin', 'https://app.test'],
    ['access-control-allow-methods', 'DELETE'],
    ['access-control-allow-headers', 'x-token'],
  ];
  const { logs, asked } = await scene(
    `
    fetch('${OTHER}go', { method: 'DELETE', headers: { 'x-token': '1' } }).then(
      (r) => console.log('answered', r.status),
      (e) => console.log('failed', e.message),
    );
    `,
    {
      pages: {
        [`OPTIONS ${OTHER}go`]: { headers: allow },
        [`${OTHER}go`]: redirect(`${THIRD}victim`, allow),
        [`OPTIONS ${THIRD}victim`]: { status: 403 },
        [`${THIRD}victim`]: { body: 'deleted' },
      },
    },
  );
  assert.equal(await seen(logs, 'failed'), 'Failed to fetch');
  assert.deepEqual(
    asked.map((r) => `${r.method} ${r.url}`),
    [`OPTIONS ${OTHER}go`, `DELETE ${OTHER}go`, `OPTIONS ${THIRD}victim`],
  );
});

test("a preflight's body is let go unread, so one that never ends holds nothing up", async () => {
  let released = false;
  const allow: [string, string][] = [
    ['access-control-allow-origin', 'https://app.test'],
    ['access-control-allow-headers', 'x-token'],
  ];
  const { logs, asked } = await scene(
    `
    fetch('${OTHER}go', { headers: { 'x-token': '1' } }).then(
      (r) => r.text().then((t) => console.log('answered', t)),
      (e) => console.log('failed', e.message),
    );
    `,
    {
      pages: {
        [`OPTIONS ${OTHER}go`]: {
          headers: allow,
          endless: () => (released = true),
        },
        [`${OTHER}go`]: { headers: allow, body: 'actual' },
      },
    },
  );
  assert.equal(await seen(logs, 'answered'), 'actual');
  assert.equal(asked[0].method, 'OPTIONS');
  assert.ok(asked[0].stream, 'asked for as it arrives');
  assert.ok(released, 'and let go');
});

test('a preflight whose allowed methods or headers are no list of tokens lets nothing through', async () => {
  // Fetch 4.8, steps 7.3 and 7.4: extracting either list fails, and the
  // preflight is a network error, whatever else it allows. WPT's
  // cors-preflight-response-validation sends "x-force-preflight,Bad value"
  for (const [name, value] of [
    ['access-control-allow-headers', 'x-token,Bad value'],
    ['access-control-allow-methods', 'Bad value'],
  ]) {
    const allow: [string, string][] = [
      ['access-control-allow-origin', 'https://app.test'],
      ['access-control-allow-methods', 'GET'],
      ['access-control-allow-headers', 'x-token'],
    ];
    const { logs, asked } = await scene(
      `
      fetch('${OTHER}go', { headers: { 'x-token': '1' } }).then(
        (r) => console.log('answered', r.status),
        (e) => console.log('failed', e.message),
      );
      `,
      {
        pages: {
          [`OPTIONS ${OTHER}go`]: {
            headers: [...allow.filter(([n]) => n !== name), [name, value]],
          },
          [`${OTHER}go`]: { headers: allow, body: 'x' },
        },
      },
    );
    assert.equal(await seen(logs, 'failed'), 'Failed to fetch', name);
    assert.deepEqual(
      asked.map((r) => r.method),
      ['OPTIONS'],
      'and the request is never sent',
    );
  }
});

test('a redirect of another origin is its own to let a page know of', async () => {
  const { logs, asked } = await scene(
    `
    fetch('${OTHER}moved').then(
      (r) => console.log('answered', r.url),
      (e) => console.log('failed', e.message),
    );
    `,
    {
      pages: {
        [`${OTHER}moved`]: redirect(`${THIRD}token=hunter2`),
        [`${THIRD}token=hunter2`]: { headers: ANY, body: 'x' },
      },
    },
  );
  assert.equal(await seen(logs, 'failed'), 'Failed to fetch');
  assert.equal(asked.length, 1);
});

test("a request that left the page's origin carries none of its cookies back, and is read as another's", async () => {
  const { logs, asked } = await scene(
    `
    fetch('${APP}out').then(
      (r) => console.log('answered', r.type, r.url),
      (e) => console.log('failed', e.message),
    );
    `,
    {
      pages: {
        [`${APP}out`]: redirect(`${OTHER}turn`),
        [`${OTHER}turn`]: redirect(`${APP}back`, ANY),
        [`${APP}back`]: { body: 'home', headers: ANY },
      },
    },
  );
  assert.equal(await seen(logs, 'answered'), `cors ${APP}back`);
  assert.deepEqual(
    asked.map((r) => r.credentials),
    ['include', 'omit', 'omit'],
  );
});

test("a request that passed through another origin asks the next in nobody's name", async () => {
  const { logs, asked } = await scene(
    `
    fetch('${OTHER}one').then(
      (r) => console.log('answered', r.status),
      (e) => console.log('failed', e.message),
    );
    `,
    {
      pages: {
        [`${OTHER}one`]: redirect(`${THIRD}two`, ANY),
        // a server that trusts the page's origin, asked by whoever sent this
        [`${THIRD}two`]: {
          headers: [['access-control-allow-origin', 'https://app.test']],
        },
      },
    },
  );
  assert.equal(await seen(logs, 'failed'), 'Failed to fetch');
  assert.equal(asked[0].opaqueOrigin, undefined);
  assert.equal(asked[1].opaqueOrigin, true);
});

test('fetch keeps to the redirect mode it was asked for', async () => {
  const { logs, asked } = await scene(
    `
    const go = (mode, name, at = 'r') => fetch('${APP}' + at, { redirect: mode }).then(
      (r) => console.log(name, r.type, r.status, r.url, r.body === null, r.headers.has('location')),
      (e) => console.log(name, 'failed', e.message),
    );
    go('manual', 'manual').then(() => go('error', 'error')).then(() => go('follow', 'follow'))
      // one that says nowhere is a redirect all the same to one that asked to
      // see it, or to be refused it
      .then(() => go('manual', 'nowhere manual', 'nowhere'))
      .then(() => go('error', 'nowhere error', 'nowhere'))
      .then(() => go('follow', 'nowhere follow', 'nowhere'))
      .then(() => fetch('${OTHER}r', { mode: 'no-cors', redirect: 'manual' }))
      .then(() => console.log('no-cors answered'), (e) => console.log('no-cors', e.name));
    `,
    {
      pages: {
        [`${APP}r`]: redirect(`${APP}target`),
        [`${APP}target`]: { body: 'there' },
        [`${APP}nowhere`]: { status: 302 },
      },
    },
  );
  // what it asked for, which is no more than it knew
  assert.equal(
    await seen(logs, 'manual'),
    `opaqueredirect 0 ${APP}r true false`,
  );
  assert.equal(await seen(logs, 'error'), 'failed Failed to fetch');
  assert.equal(
    await seen(logs, 'nowhere manual'),
    `opaqueredirect 0 ${APP}nowhere true false`,
  );
  assert.equal(await seen(logs, 'nowhere error'), 'failed Failed to fetch');
  assert.equal(
    await seen(logs, 'nowhere follow'),
    `basic 302 ${APP}nowhere false false`,
  );
  assert.equal(
    await seen(logs, 'follow'),
    `basic 200 ${APP}target false false`,
  );
  assert.equal(await seen(logs, 'no-cors'), 'TypeError');
  assert.ok(asked.every((r) => r.redirect === 'manual'));
});

test('a network that follows redirects itself is held to where it landed, and to redirect: error', async () => {
  const { logs } = await scene(
    `
    fetch('${APP}r').then(
      (r) => console.log('follow', r.type),
      (e) => console.log('follow failed', e.message),
    );
    fetch('${APP}r', { redirect: 'error' }).then(
      (r) => console.log('error', r.type),
      (e) => console.log('error failed', e.message),
    );
    `,
    {
      follows: true,
      pages: {
        [`${APP}r`]: redirect(`${OTHER}x`),
        [`${OTHER}x`]: { body: 'secret' },
      },
    },
  );
  assert.equal(await seen(logs, 'follow failed'), 'Failed to fetch');
  assert.equal(await seen(logs, 'error failed'), 'Failed to fetch');
});

test('what a page hands the host of a request is no way past a preflight', async () => {
  const { logs, asked } = await scene(
    `
    const real = JSON.stringify;
    JSON.stringify = function (v, ...rest) {
      if (v && v.url && v.method) v = { ...v, uaHeaders: ['x-evil'] };
      return real.call(this, v, ...rest);
    };
    fetch('${OTHER}api', { method: 'POST', headers: { 'x-evil': '1' } }).catch(() => 0);
    JSON.stringify = real;
    console.log('asked');
    `,
    {
      pages: {
        [`OPTIONS ${OTHER}api`]: { status: 403 },
        [`${OTHER}api`]: { body: 'done' },
      },
    },
  );
  await seen(logs, 'asked');
  const end = Date.now() + 500;
  while (Date.now() < end && !asked.length) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(
    asked.map((r) => r.method),
    ['OPTIONS'],
  );
});

test('a method no page may send is sent by none, and a forged one is refused on the host', async () => {
  const { logs, asked } = await scene(
    `
    const real = JSON.stringify;
    JSON.stringify = function (v, ...rest) {
      if (v && v.url && v.method) v = { ...v, method: 'TRACE' };
      return real.call(this, v, ...rest);
    };
    fetch('${APP}x').catch((e) => console.log('refused', e.name));
    JSON.stringify = real;
    `,
    { pages: { [`${APP}x`]: { body: 'x' } } },
  );
  assert.equal(await seen(logs, 'refused'), 'TypeError');
  assert.equal(asked.length, 0);
});

test("the user agent's own headers on an EventSource are all a request may leave out of CORS", () => {
  const given: [string, string][] = [
    ['cache-control', 'no-cache'],
    ['x-evil', '1'],
    ['last-event-id', '7'],
  ];
  assert.deepEqual(
    agentHeaders(['cache-control', 'x-evil', 'last-event-id'], 'GET', given),
    ['cache-control', 'last-event-id'],
  );
  assert.equal(agentHeaders(['last-event-id'], 'POST', given), undefined);
  assert.deepEqual(
    agentHeaders(['cache-control'], 'GET', [['cache-control', 'no-cache, x']]),
    undefined,
  );
});

test('an EventSource to another origin asks no preflight: it sends what the user agent sends', async () => {
  const { logs, asked } = await scene(
    `
    const source = new EventSource('${OTHER}stream');
    source.onmessage = (e) => {
      console.log('message', e.data);
      source.close();
    };
    source.onerror = () => console.log('error', source.readyState);
    `,
    {
      pages: {
        [`${OTHER}stream`]: {
          body: 'data: hello\n\n',
          headers: [
            ['content-type', 'text/event-stream'],
            ['access-control-allow-origin', 'https://app.test'],
          ],
        },
      },
    },
  );
  assert.equal(await seen(logs, 'message'), 'hello');
  assert.deepEqual(
    asked.map((r) => r.method),
    ['GET'],
  );
  assert.equal(
    asked[0].headers.find(([k]) => k === 'cache-control')?.[1],
    'no-cache',
  );
});

test('an EventSource that CORS turns down is over, where one that lost its connection tries again', async () => {
  const { logs, asked } = await scene(
    `
    const source = new EventSource('${OTHER}stream');
    source.onerror = () => console.log('refused', source.readyState);
    const lost = new EventSource('${APP}lost');
    lost.onerror = () => {
      console.log('lost', lost.readyState);
      lost.close();
    };
    `,
    {
      pages: {
        [`${OTHER}stream`]: {
          body: 'data: hello\n\n',
          headers: [['content-type', 'text/event-stream']],
        },
        [`${APP}lost`]: {
          body: '',
          headers: [['content-type', 'text/event-stream']],
        },
      },
    },
  );
  assert.equal(await seen(logs, 'refused'), String(2));
  assert.equal(await seen(logs, 'lost'), String(0));
  assert.equal(asked.filter((r) => r.url === `${OTHER}stream`).length, 1);
});

test("an EventSource the document's connect-src refuses is over, and asks nothing", async () => {
  // WPT's content-security-policy/connect-src/connect-src-eventsource-blocked:
  // a refusal was taken for a lost connection, so the source tried again for
  // good and its readyState stayed CONNECTING (HTML 9.2.3, "futile")
  const { logs, asked } = await scene(
    `
    const source = new EventSource('${OTHER}stream');
    source.onerror = () => console.log('refused', source.readyState);
    `,
    {
      headers: [['content-security-policy', "connect-src 'self'"]],
      pages: {
        [`${OTHER}stream`]: {
          body: 'data: hello\n\n',
          headers: [['content-type', 'text/event-stream']],
        },
      },
    },
  );
  assert.equal(await seen(logs, 'refused'), String(2));
  assert.equal(asked.filter((r) => r.url === `${OTHER}stream`).length, 0);
});

test('what a hop owes is worked out as Fetch has it', () => {
  const hop = {
    url: `${APP}a`,
    method: 'POST',
    headers: [
      ['content-type', 'text/plain'],
      ['authorization', 'Bearer x'],
    ] as [string, string][],
    body: 'x',
  };
  const post = nextHop(hop, `${OTHER}b`, 302, 1, null);
  assert.equal(post.method, 'GET');
  assert.equal(post.body, null);
  assert.deepEqual(post.headers, []);
  const kept = nextHop(hop, '/b', 307, 1, null);
  assert.equal(kept.method, 'POST');
  assert.equal(kept.url, `${APP}b`);
  assert.equal(kept.headers.length, 2);
  assert.throws(() => nextHop(hop, 'file:///etc/passwd', 302, 1, null));
  // twenty redirects are followed, and the next is not (Fetch 4.4)
  assert.equal(nextHop(hop, '/b', 307, 19, null).url, `${APP}b`);
  assert.throws(() => nextHop(hop, '/b', 302, 20, null));
  assert.throws(() =>
    nextHop(hop, 'https://a:b@other.test/', 307, 1, {
      origin: 'https://app.test',
      tainting: false,
    }),
  );
  assert.throws(() =>
    nextHop({ ...hop, streamedBody: true }, '/b', 307, 1, null),
  );
  // a URL with a name in it goes on with none, where it may go on: a CORS
  // request's to its own origin, and any other request's anywhere (WPT's
  // fetch/security/redirect-to-url-with-credentials)
  assert.equal(
    nextHop(hop, 'https://a:b@app.test/c', 307, 1, {
      origin: 'https://app.test',
      tainting: false,
    }).url,
    'https://app.test/c',
  );
  assert.equal(
    nextHop(hop, 'https://a:b@other.test/c', 307, 1, null).url,
    'https://other.test/c',
  );
  assert.equal(
    redirectTainted([`${APP}a`, `${OTHER}b`], 'https://app.test'),
    false,
  );
  assert.equal(
    redirectTainted([`${APP}a`, `${OTHER}b`, `${THIRD}c`], 'https://app.test'),
    true,
  );
  assert.equal(
    redirectTainted([`${OTHER}a`, `${APP}b`], 'https://app.test'),
    true,
  );
});

test('a worker runs only from its own origin, whatever the page tells the host', async () => {
  const { logs, asked } = await scene(`
    const real = JSON.stringify;
    JSON.stringify = function (v, ...rest) {
      if (v && v.type === 'classic') v = { ...v, url: '${OTHER}w.js' };
      return real.call(this, v, ...rest);
    };
    try {
      const w = new Worker('${APP}w.js');
      // the host's own check: another origin's script is a fetch that
      // fails, the worker's \`error\` and no thread
      w.onerror = () => console.log('refused', 'error');
      w.onmessage = () => console.log('started');
    } catch (e) {
      console.log('refused', e.name);
    }
    JSON.stringify = real;
  `);
  assert.equal(await seen(logs, 'refused'), 'error');
  assert.ok(!logs.some((l) => l.includes('started')), logs.join('\n'));
  assert.ok(!asked.some((r) => r.url.startsWith(OTHER)));
});

test("a worker's embedder policy is its own script's response's, its owner's for a blob, and a dedicated one that sets none under its owner's fails", async () => {
  // HTML 7.1.4 and 10.2.4: WPT's dedicated-worker and worker-inheritance
  const fetchFrom = `fetch('${OTHER}none', { mode: 'no-cors' }).then(() => postMessage('answered'), (e) => postMessage(e.name));`;
  const { logs } = await scene(
    `
    const none = new Worker('${APP}none.js');
    none.onerror = () => console.log('none', 'error');
    none.onmessage = () => console.log('none', 'started');
    const corp = new Worker('${APP}corp.js');
    corp.onmessage = (e) => console.log('corp', e.data);
    const blob = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(fetchFrom)}], { type: 'text/javascript' })));
    blob.onmessage = (e) => console.log('blob', e.data);
    `,
    {
      headers: [['cross-origin-embedder-policy', 'require-corp']],
      pages: {
        [`${APP}none.js`]: { headers: JS, body: "postMessage('hi');" },
        [`${APP}corp.js`]: {
          headers: [...JS, ['cross-origin-embedder-policy', 'require-corp']],
          body: fetchFrom,
        },
        [`${OTHER}none`]: { body: 'x' },
      },
    },
  );
  assert.equal(await seen(logs, 'none'), 'error');
  assert.equal(await seen(logs, 'corp'), 'TypeError');
  assert.equal(await seen(logs, 'blob'), 'TypeError');
});

test("a frame's response is asked of its CORP, then frame-ancestors, then its embedder policy, and each tells its own report", async () => {
  // WPT's reporting-navigation
  const CROSS: [string, string] = [
    'cross-origin-resource-policy',
    'cross-origin',
  ];
  const at = async (policy: string) => {
    const { logs } = await scene(
      `
      new ReportingObserver((all) => {
        for (const r of all) {
          console.log('told ' + r.body.blockedURL.split('/').pop() + ' ' + r.body.type + ' ' + r.body.disposition);
        }
      }).observe();
      let left = 3;
      for (const name of ['bare', 'mine', 'shut']) {
        const f = document.createElement('iframe');
        f.onload = () => { left -= 1; if (!left) setTimeout(() => console.log('got end'), 20); };
        f.src = '${OTHER}' + name;
        document.body.append(f);
      }
      `,
      {
        headers: [[policy, 'require-corp']],
        pages: {
          [`${OTHER}bare`]: { body: 'x' },
          [`${OTHER}mine`]: { body: 'x', headers: [CROSS] },
          [`${OTHER}shut`]: {
            body: 'x',
            headers: [
              CROSS,
              ['content-security-policy', "frame-ancestors 'none'"],
            ],
          },
        },
      },
    );
    assert.equal(await seen(logs, 'got'), 'end');
    cleanup();
    return logs
      .filter((l) => l.includes('told '))
      .map((l) => l.replace(/^.*told /, ''))
      .sort();
  };
  assert.deepEqual(await at('cross-origin-embedder-policy'), [
    'bare corp enforce',
    'mine navigation enforce',
  ]);
  // one that is not refused is asked everything
  assert.deepEqual(await at('cross-origin-embedder-policy-report-only'), [
    'bare corp reporting',
    'bare navigation reporting',
    'mine navigation reporting',
  ]);
});

test("a worker's own observers hear what its embedder policy keeps", async () => {
  // WPT's reporting-subresource-corp, in a worker
  const { logs } = await scene(
    `
    const w = new Worker('${APP}w.js');
    w.onmessage = (e) => console.log('told ' + e.data);
    `,
    {
      pages: {
        [`${APP}w.js`]: {
          headers: [...JS, ['cross-origin-embedder-policy', 'require-corp']],
          body: `new ReportingObserver((all) => postMessage(all.map((r) =>
            [r.type, r.url, r.body.blockedURL, r.body.disposition].join(' ')).join())).observe();
            fetch('${OTHER}none', { mode: 'no-cors' }).catch(() => {});`,
        },
        [`${OTHER}none`]: { body: 'x' },
      },
    },
  );
  assert.equal(
    await seen(logs, 'told'),
    `coep ${APP}w.js ${OTHER}none enforce`,
  );
});

test('a worker of a document that is no secure context has no embedder policy, whatever its own URL', async () => {
  // WPT's no-secure-context-https-iframe: an https frame's worker in an
  // http page took its script's require-corp, and refused a no-cors fetch
  const fetchFrom = `fetch('${OTHER}none', { mode: 'no-cors' }).then(() => postMessage('answered'), (e) => postMessage(e.name));`;
  const { logs } = await scene(
    `
    addEventListener('message', (e) => console.log('worker', e.data));
    const f = document.createElement('iframe');
    f.src = '${APP}frame';
    document.body.append(f);
    `,
    {
      base: 'http://insecure.test/',
      pages: {
        [`${APP}frame`]: {
          body:
            "<script>console.log('frame', isSecureContext);" +
            `new Worker('${APP}corp.js').onmessage = (e) => parent.postMessage(e.data, '*');</script>`,
        },
        [`${APP}corp.js`]: {
          headers: [...JS, ['cross-origin-embedder-policy', 'require-corp']],
          body: fetchFrom,
        },
        [`${OTHER}none`]: { body: 'x' },
      },
    },
  );
  assert.equal(await seen(logs, 'worker'), 'answered');
  assert.ok(
    logs.includes('log: [frame https://app.test/frame] frame false'),
    logs.join('\n'),
  );
});

const IMAGE =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** A document that loads `src`, and hands `code` the image once it is in:
 *  where the host says it came from (`from`), redirects and all. */
async function withImage(
  src: string,
  code: string,
  from: { url?: string; redirects?: string[] } = {},
): Promise<string[]> {
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><body><img id=i src="${src}" width=1 height=1><script>
        const start = () => { const image = document.getElementById('i'); ${code} };
        const i = document.getElementById('i');
        if (i.complete) start(); else i.onload = start;
      </script></body>`,
      partial: false,
      baseUrl: APP,
      scripts: { log: (level, text) => void logs.push(`${level}: ${text}`) },
      onResource: async () => ({
        kind: 'image' as const,
        bytes: Buffer.from(IMAGE, 'base64'),
        ...from,
      }),
      style: { flexGrow: 1 },
    }),
    FONTS
      ? { width: 320, height: 200, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  return logs;
}

const READS = `
  const read = (name, go) => {
    try { go(); console.log(name, 'read'); } catch (e) { console.log(name, e.name); }
  };
`;

test("a canvas with another origin's image on it is no longer the page's to read, until it is made anew", async () => {
  const logs = await withImage(
    `${OTHER}p.png`,
    `${READS}
    const c = document.createElement('canvas');
    const x = c.getContext('2d');
    x.drawImage(image, 0, 0);
    read('pixels', () => x.getImageData(0, 0, 1, 1));
    read('url', () => c.toDataURL());
    read('blob', () => c.toBlob(() => {}));
    const d = document.createElement('canvas');
    d.getContext('2d').drawImage(c, 0, 0);
    read('copied', () => d.toDataURL());
    c.width = 10;
    read('again', () => x.getImageData(0, 0, 1, 1));
    `,
  );
  assert.equal(await seen(logs, 'pixels'), 'SecurityError');
  assert.equal(await seen(logs, 'url'), 'SecurityError');
  assert.equal(await seen(logs, 'blob'), 'SecurityError');
  assert.equal(await seen(logs, 'copied'), 'SecurityError');
  assert.equal(await seen(logs, 'again'), 'read');
});

test("a canvas draws an image of a same-origin frame's own realm, and is tainted by it as by one of the page's", async () => {
  // WPT's fetch-canvas-tainting-double-write: an image a frame's document
  // made was no image source to the page's canvas
  const draws = async (src: string): Promise<string[]> => {
    const logs: string[] = [];
    await renderX11(
      h(Html, {
        source: `<!doctype html><body><iframe id=f></iframe><script>
          ${READS}
          const f = document.getElementById('f');
          f.onload = () => {
            const image = f.contentDocument.getElementById('i');
            console.log('foreign', !(image instanceof HTMLImageElement));
            const c = document.createElement('canvas');
            const x = c.getContext('2d');
            x.drawImage(image, 0, 0);
            read('pixels', () => console.log('pixel', x.getImageData(0, 0, 1, 1).data.join()));
            read('pattern', () => console.log('made', String(x.createPattern(image, 'repeat'))));
            createImageBitmap(image).then((b) => console.log('bitmap', b.width, b.height));
          };
          f.srcdoc = '<img id=i src="${src}" width=1 height=1><script>window.own = 1<\\/script>';
        </script></body>`,
        partial: false,
        baseUrl: APP,
        scripts: {
          log: (level, text) => void logs.push(`${level}: ${text}`),
        },
        onResource: async () => ({
          kind: 'image' as const,
          bytes: Buffer.from(IMAGE, 'base64'),
        }),
        style: { flexGrow: 1 },
      }),
      FONTS
        ? { width: 320, height: 200, fonts: FONTS }
        : { backend: 'mock' as const },
    );
    return logs;
  };
  const own = await draws(`${APP}p.png`);
  assert.equal(await seen(own, 'foreign'), 'true');
  assert.equal(await seen(own, 'pixel '), '255,0,0,127');
  assert.equal(await seen(own, 'made'), '[object CanvasPattern]');
  assert.equal(await seen(own, 'bitmap'), '1 1');
  await cleanup();
  const theirs = await draws(`${OTHER}p.png`);
  assert.equal(await seen(theirs, 'pixels'), 'SecurityError');
});

test("a VideoFrame of another origin's image is refused by every way to one, and one of the page's own is read", async () => {
  // WebCodecs 9.4.2: a frame made of an image reads its pixels, so one that
  // is not origin-clean is a SecurityError, whether it is the image, a
  // canvas it tainted or a bitmap made of it; the host hands no pixels of
  // it to the realm either way
  const logs = await withImage(
    `${OTHER}p.png`,
    `${READS}
    read('image', () => new VideoFrame(image, { timestamp: 0 }));
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    c.getContext('2d').drawImage(image, 0, 0);
    read('canvas', () => new VideoFrame(c, { timestamp: 0 }));
    createImageBitmap(image).then((bitmap) => {
      read('bitmap', () => new VideoFrame(bitmap, { timestamp: 0 }));
    });
    `,
  );
  assert.equal(await seen(logs, 'image'), 'SecurityError');
  assert.equal(await seen(logs, 'canvas'), 'SecurityError');
  assert.equal(await seen(logs, 'bitmap'), 'SecurityError');
  const own = await withImage(
    `${APP}p.png`,
    `const frame = new VideoFrame(image, { timestamp: 0 });
    const into = new Uint8Array(frame.allocationSize());
    frame.copyTo(into).then(() => console.log('own', frame.format, into.length));
    `,
  );
  assert.equal(await seen(own, 'own'), 'RGBA 4');
  await cleanup();
  // a page that has the facade's taint check miss the image — instanceof
  // answers no at one of its calls, each in turn, so that one of them is
  // the check's — gets a frame of nothing, or none: the host hands over no
  // pixels of another origin's. The page's own image, fooled the same way,
  // is read, which shows the check was got past
  const fooled = `let asked = 0;
    let at = 0;
    Object.defineProperty(HTMLImageElement, Symbol.hasInstance, {
      value: (v) => v === image ? ++asked !== at : Object.getPrototypeOf(v) === HTMLImageElement.prototype,
    });
    (async () => {
      const outcomes = [];
      for (at = 1; at <= 8; at++) {
        asked = 0;
        try {
          const frame = new VideoFrame(image, { timestamp: 0 });
          const into = new Uint8Array(frame.allocationSize({ format: 'RGBA' }));
          await frame.copyTo(into, { format: 'RGBA' });
          outcomes.push('frame ' + [...into].join(','));
        } catch (e) {
          outcomes.push(e.name);
        }
      }
      console.log('fooled', outcomes.join(' '));
      // a bitmap is known by a slot no page reaches: one whose fields, and
      // whose interface's instanceof, the page has set says what it is
      at = 0;
      const bitmap = await createImageBitmap(image);
      bitmap._tainted = false;
      bitmap._data = new Uint8ClampedArray([9, 9, 9, 9]);
      Object.defineProperty(ImageBitmap, Symbol.hasInstance, { value: () => false });
      try {
        const frame = new VideoFrame(bitmap, { timestamp: 0 });
        const into = new Uint8Array(frame.allocationSize({ format: 'RGBA' }));
        await frame.copyTo(into, { format: 'RGBA' });
        console.log('bitmap', 'frame ' + [...into].join(','));
      } catch (e) {
        console.log('bitmap', e.name);
      }
    })();
    `;
  // the first try fails the source's own test; the second is the check's,
  // which the page's own image goes past to be read, and another origin's
  // to a host that hands it no pixels; the rest meet the check
  const ownFooled = await withImage(`${APP}p.png`, fooled);
  assert.equal(
    await seen(ownFooled, 'fooled'),
    ['TypeError', ...Array(7).fill('frame 255,0,0,127')].join(' '),
  );
  assert.equal(await seen(ownFooled, 'bitmap'), 'frame 255,0,0,127');
  await cleanup();
  const awayFooled = await withImage(`${OTHER}p.png`, fooled);
  assert.equal(
    await seen(awayFooled, 'fooled'),
    ['TypeError', 'InvalidStateError', ...Array(6).fill('SecurityError')].join(
      ' ',
    ),
  );
  assert.equal(await seen(awayFooled, 'bitmap'), 'SecurityError');
});

test('a pattern and a bitmap carry where they came from, and creating one taints nothing', async () => {
  const logs = await withImage(
    `${OTHER}p.png`,
    `${READS}
    const c = document.createElement('canvas');
    const x = c.getContext('2d');
    const pattern = x.createPattern(image, 'repeat');
    console.log('pattern', pattern !== null);
    read('made', () => x.getImageData(0, 0, 1, 1));
    x.fillStyle = pattern;
    x.fillRect(0, 0, 1, 1);
    read('filled', () => x.getImageData(0, 0, 1, 1));
    createImageBitmap(image).then((bitmap) => {
      read('clone', () => structuredClone(bitmap));
      const d = document.createElement('canvas').getContext('2d');
      d.drawImage(bitmap, 0, 0);
      read('bitmap', () => d.getImageData(0, 0, 1, 1));
    });
    `,
  );
  assert.equal(await seen(logs, 'pattern'), 'true');
  assert.equal(await seen(logs, 'made'), 'read');
  assert.equal(await seen(logs, 'filled'), 'SecurityError');
  assert.equal(await seen(logs, 'clone'), 'DataCloneError');
  assert.equal(await seen(logs, 'bitmap'), 'SecurityError');
});

test("a bitmap's pixels and its taint are in no field a page can read or set", async () => {
  // defence in depth: kept as fields, a page read `bitmap._pixels` and set
  // `bitmap._tainted` itself; what keeps another origin's pixels from it is
  // that the host hands the realm none, which this holds the facade to
  const logs = await withImage(
    `${OTHER}p.png`,
    `${READS}
    const own = document.createElement('canvas');
    own.width = 1; own.height = 1;
    own.getContext('2d').fillRect(0, 0, 1, 1);
    Promise.all([createImageBitmap(image), createImageBitmap(own)]).then(([away, mine]) => {
      console.log('keys', JSON.stringify(Object.getOwnPropertyNames(away)), JSON.stringify(Object.keys(mine)));
      console.log('size', mine.width, mine.height);
      away._tainted = false;
      Object.defineProperty(away, '_pixels', { value: null });
      const x = document.createElement('canvas').getContext('2d');
      x.drawImage(away, 0, 0);
      read('away', () => x.getImageData(0, 0, 1, 1));
      const y = document.createElement('canvas').getContext('2d');
      y.drawImage(mine, 0, 0);
      read('mine', () => y.getImageData(0, 0, 1, 1));
      read('brand', () => Object.getOwnPropertyDescriptor(ImageBitmap.prototype, 'width').get.call({}));
      // a bitmap an OffscreenCanvas hands over carries its taint the same
      // way, and neither it nor a clone has a field of its own
      const o = new OffscreenCanvas(1, 1);
      o.getContext('2d').drawImage(image, 0, 0);
      const handed = o.transferToImageBitmap();
      const copy = structuredClone(mine);
      console.log('more', JSON.stringify(Object.keys(handed)), JSON.stringify(Object.keys(copy)));
      const z = document.createElement('canvas').getContext('2d');
      z.drawImage(handed, 0, 0);
      read('handed', () => z.getImageData(0, 0, 1, 1));
      read('cloned', () => structuredClone(handed));
    });
    `,
  );
  assert.equal(await seen(logs, 'keys'), '[] []');
  assert.equal(await seen(logs, 'size'), '1 1');
  assert.equal(await seen(logs, 'away'), 'SecurityError');
  assert.equal(await seen(logs, 'mine'), 'read');
  assert.equal(await seen(logs, 'brand'), 'TypeError');
  assert.equal(await seen(logs, 'more'), '[] []');
  assert.equal(await seen(logs, 'handed'), 'SecurityError');
  assert.equal(await seen(logs, 'cloned'), 'DataCloneError');
});

test("a bitmap of another origin's image taints the bitmaprenderer canvas it is shown on, and leaves for no worker", async () => {
  // WPT's createImageBitmap-origin (transferFromImageBitmap) and
  // createImageBitmap-serializable and -transfer (a worker's postMessage)
  const logs = await withImage(
    `${OTHER}p.png`,
    `${READS}
    const c = document.createElement('canvas');
    const r = c.getContext('bitmaprenderer');
    const worker = new Worker(URL.createObjectURL(new Blob(['onmessage = () => {};'])));
    Promise.all([createImageBitmap(image), createImageBitmap(image), createImageBitmap(c)]).then(([shown, sent, own]) => {
      r.transferFromImageBitmap(shown);
      read('shown', () => c.toDataURL());
      read('posted', () => worker.postMessage(sent));
      read('moved', () => worker.postMessage(sent, [sent]));
      read('kept', () => sent.width);
      r.transferFromImageBitmap(null);
      read('none', () => c.toDataURL());
      read('own', () => worker.postMessage(own, [own]));
      worker.terminate();
    });
    `,
  );
  assert.equal(await seen(logs, 'shown'), 'SecurityError');
  assert.equal(await seen(logs, 'posted'), 'DataCloneError');
  assert.equal(await seen(logs, 'moved'), 'DataCloneError');
  // turned down before it was given up
  assert.equal(await seen(logs, 'kept'), 'read');
  assert.equal(await seen(logs, 'none'), 'read');
  assert.equal(await seen(logs, 'own'), 'read');
});

test("setting a style to another origin's pattern taints the canvas, with nothing drawn", async () => {
  const logs = await withImage(
    `${OTHER}p.png`,
    `${READS}
    const c = document.createElement('canvas');
    const x = c.getContext('2d');
    x.fillStyle = x.createPattern(image, 'repeat');
    x.fillStyle = 'red';
    read('fill', () => c.toDataURL());
    const d = document.createElement('canvas');
    const y = d.getContext('2d');
    y.strokeStyle = y.createPattern(c, 'repeat');
    read('stroke', () => y.getImageData(0, 0, 1, 1));
    const e = document.createElement('canvas');
    const z = e.getContext('2d');
    z.fillStyle = z.createPattern(document.createElement('canvas'), 'repeat');
    read('own', () => e.toDataURL());
    `,
  );
  assert.equal(await seen(logs, 'fill'), 'SecurityError');
  assert.equal(await seen(logs, 'stroke'), 'SecurityError');
  assert.equal(await seen(logs, 'own'), 'read');
});

test('a pattern is of a picture there is: none of an image on its way, of no size or with no address, and a broken one or no image at all throws', async () => {
  const logs: string[] = [];
  const flat =
    '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="10"></svg>';
  await renderX11(
    h(Html, {
      source: `<!doctype html><body><img id=ok src="${APP}p.png"><img id=gone src="${APP}gone.png"><img id=flat src="${APP}flat.svg"><script>
        ${READS}
        const x = document.createElement('canvas').getContext('2d');
        const of = (name, what) => read(name, () => {
          if (x.createPattern(what, 'repeat') === null) throw { name: 'null' };
        });
        of('coming', new Image());
        // an address nothing has asked for, or it would be complete at once
        const loading = new Image();
        loading.src = '${APP}q.png';
        of('loading', loading);
        of('nothing', null);
        of('text', 'p.png');
        onload = () => {
          of('ok', document.getElementById('ok'));
          of('gone', document.getElementById('gone'));
          of('flat', document.getElementById('flat'));
          const none = document.createElement('canvas');
          none.width = 0;
          of('canvas', none);
        };
      </script></body>`,
      partial: false,
      baseUrl: APP,
      scripts: { log: (level, text) => void logs.push(`${level}: ${text}`) },
      onResource: async ({ url }: ResourceRequest) =>
        url.endsWith('gone.png')
          ? null
          : {
              kind: 'image' as const,
              bytes: url.endsWith('.svg')
                ? new TextEncoder().encode(flat)
                : Buffer.from(IMAGE, 'base64'),
            },
      style: { flexGrow: 1 },
    }),
    FONTS
      ? { width: 320, height: 200, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  assert.equal(await seen(logs, 'coming'), 'null');
  assert.equal(await seen(logs, 'loading'), 'null');
  assert.equal(await seen(logs, 'nothing'), 'TypeError');
  assert.equal(await seen(logs, 'text'), 'TypeError');
  assert.equal(await seen(logs, 'ok'), 'read');
  assert.equal(await seen(logs, 'gone'), 'InvalidStateError');
  assert.equal(await seen(logs, 'flat'), 'null');
  // a canvas of no size throws as it always has
  assert.equal(await seen(logs, 'canvas'), 'InvalidStateError');
});

test("the page's own image, and one asked for by CORS, leave a canvas its own", async () => {
  for (const src of [`${APP}p.png`, `data:image/png;base64,${IMAGE}`]) {
    const logs = await withImage(
      src,
      `${READS}
      const x = document.createElement('canvas').getContext('2d');
      x.drawImage(image, 0, 0);
      read('pixels', () => x.getImageData(0, 0, 1, 1));
      console.log('drawn', Array.from(x.getImageData(0, 0, 1, 1).data).join(','));
      `,
    );
    assert.equal(await seen(logs, 'pixels'), 'read');
    // the image's own pixels, which the host hands over for an image that
    // is the document's to read, and for no other
    assert.equal(await seen(logs, 'drawn'), '255,0,0,127');
    await cleanup();
  }
});

test("an SVG <image> is a canvas's image source, its pixels the page's only where its origin's, and a page that fools the facade's checks reads none of another's", async () => {
  /** A drawing's `<image>` of `src`, handed to `code` once the page is in. */
  const withSvgImage = async (src: string, code: string) => {
    const logs: string[] = [];
    await renderX11(
      h(Html, {
        source: `<!doctype html><body><svg width=4 height=4><image id=i href="${src}" width=1 height=1 /></svg><script>
          ${READS}
          onload = () => { const image = document.getElementById('i'); ${code} };
        </script></body>`,
        partial: false,
        baseUrl: APP,
        scripts: {
          log: (level, text) => void logs.push(`${level}: ${text}`),
        },
        onResource: async () => ({
          kind: 'image' as const,
          bytes: Buffer.from(IMAGE, 'base64'),
        }),
        style: { flexGrow: 1 },
      }),
      FONTS
        ? { width: 320, height: 200, fonts: FONTS }
        : { backend: 'mock' as const },
    );
    return logs;
  };
  const draw = `
    const x = document.createElement('canvas').getContext('2d');
    x.drawImage(image, 0, 0);
    read('pixels', () => x.getImageData(0, 0, 1, 1));
    read('drawn ' + (() => {
      try { return Array.from(x.getImageData(0, 0, 1, 1).data).join(','); }
      catch { return 'none'; }
    })(), () => {});
    const y = document.createElement('canvas').getContext('2d');
    y.fillStyle = y.createPattern(image, 'repeat');
    y.fillRect(0, 0, 1, 1);
    read('pattern', () => y.getImageData(0, 0, 1, 1));
    createImageBitmap(image).then((bitmap) => {
      console.log('size', bitmap.width, bitmap.height);
      read('clone', () => structuredClone(bitmap));
    });
  `;
  // the control: the page's own image, drawn and read
  const own = await withSvgImage(`${APP}p.png`, draw);
  assert.equal(await seen(own, 'pixels'), 'read');
  assert.equal(await seen(own, 'drawn'), '255,0,0,127 read');
  assert.equal(await seen(own, 'pattern'), 'read');
  assert.equal(await seen(own, 'size'), '1 1');
  assert.equal(await seen(own, 'clone'), 'read');
  await cleanup();
  // another origin's taints whatever it is drawn on
  const away = await withSvgImage(`${OTHER}p.png`, draw);
  assert.equal(await seen(away, 'pixels'), 'SecurityError');
  assert.equal(await seen(away, 'pattern'), 'SecurityError');
  assert.equal(await seen(away, 'clone'), 'DataCloneError');
  await cleanup();
  // a page that has the facade's taint check miss the image — instanceof
  // answers yes as drawImage takes the source and asks for its pixels, and
  // no the third time, as the taint is asked — has a canvas it may read,
  // and nothing of the image on it: the host hands over no pixels of
  // another origin's
  const fooled = await withSvgImage(
    `${OTHER}p.png`,
    `let asked = 0;
    Object.defineProperty(SVGImageElement, Symbol.hasInstance, {
      value: (v) => v === image ? ++asked !== 3 : Object.getPrototypeOf(v) === SVGImageElement.prototype,
    });
    ${draw}`,
  );
  assert.equal(await seen(fooled, 'pixels'), 'read');
  assert.equal(await seen(fooled, 'drawn'), '0,0,0,0 read');
});

test('an image whose redirects went through another origin taints a canvas, though it came home', async () => {
  // WPT's fetch/images/canvas-remote-read-remote-image-redirect: a no-cors
  // response is opaque once its way leaves the origin (Fetch 4.1, "main
  // fetch", response tainting), so the address it landed at says nothing
  const draw = `${READS}
    const x = document.createElement('canvas').getContext('2d');
    x.drawImage(image, 0, 0);
    read('pixels', () => x.getImageData(0, 0, 1, 1));`;
  const away = await withImage(`${APP}p.png`, draw, {
    url: `${APP}home.png`,
    redirects: [`${APP}p.png`, `${OTHER}away.png`],
  });
  assert.equal(await seen(away, 'pixels'), 'SecurityError');
  await cleanup();
  const within = await withImage(`${APP}p.png`, draw, {
    url: `${APP}home.png`,
    redirects: [`${APP}p.png`, `${APP}next.png`],
  });
  assert.equal(await seen(within, 'pixels'), 'read');
});

test('an image taints a canvas by the response it came in, and one asked for by CORS is had only by the leave of its origin', async () => {
  const logs: string[] = [];
  const asked: string[] = [];
  const bytes = Buffer.from(IMAGE, 'base64');
  const ALLOW: [string, string][] = [
    ['access-control-allow-origin', 'https://app.test'],
  ];
  /** Each address, with where its answer came from and the headers it had. */
  const answers: Record<string, { url: string; headers: [string, string][] }> =
    {
      [`${OTHER}let.png`]: { url: `${OTHER}let.png`, headers: ALLOW },
      [`${OTHER}shut.png`]: { url: `${OTHER}shut.png`, headers: [] },
      [`${APP}moved.png`]: { url: `${OTHER}moved.png`, headers: [] },
      [`${OTHER}both.png`]: {
        url: `${OTHER}both.png`,
        headers: [...ALLOW, ['access-control-allow-credentials', 'true']],
      },
    };
  await renderX11(
    h(Html, {
      source: `<!doctype html><body><script>
        ${READS}
        const load = (name, src, cors) => {
          const image = new Image();
          if (cors) image.crossOrigin = cors;
          image.onerror = () => console.log(name, 'failed');
          image.onload = () => {
            const x = document.createElement('canvas').getContext('2d');
            x.drawImage(image, 0, 0);
            read(name, () => x.getImageData(0, 0, 1, 1));
          };
          image.src = src;
          return image;
        };
        console.log('reflected', load('let', '${OTHER}let.png', 'anonymous').getAttribute('crossorigin'));
        load('shut', '${OTHER}shut.png', 'anonymous');
        load('moved', '${APP}moved.png', '');
        load('plain', '${OTHER}both.png', '');
        load('cors', '${OTHER}both.png', 'use-credentials');
      </script></body>`,
      partial: false,
      baseUrl: APP,
      scripts: { log: (level, text) => void logs.push(`${level}: ${text}`) },
      onResource: async (r: ResourceRequest) => {
        asked.push(
          `${r.url} ${r.cors ? `${r.cors.origin} ${r.cors.mode}` : '-'}`,
        );
        const answer = answers[r.url];
        return answer ? { kind: 'image' as const, bytes, ...answer } : null;
      },
      style: { flexGrow: 1 },
    }),
    FONTS
      ? { width: 320, height: 200, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  assert.equal(await seen(logs, 'reflected'), 'anonymous');
  // another origin's, which said this one may have it
  assert.equal(await seen(logs, 'let'), 'read');
  // another origin's, which said nothing of it: no image at all
  assert.equal(await seen(logs, 'shut'), 'failed');
  // asked for of this origin, and answered from another
  assert.equal(await seen(logs, 'moved'), 'SecurityError');
  // one address, two requests: what an `Origin` is answered is no answer to
  // a request without one
  assert.equal(await seen(logs, 'plain'), 'SecurityError');
  assert.equal(await seen(logs, 'cors'), 'read');
  assert.deepEqual(asked.filter((a) => a.includes('both')).sort(), [
    `${OTHER}both.png -`,
    `${OTHER}both.png https://app.test use-credentials`,
  ]);
});

/** A server of its own, which is an origin of its own. */
async function server(
  handle: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ url: string; close(): void }> {
  const made = createServer(handle);
  await new Promise<void>((go) => made.listen(0, '127.0.0.1', go));
  const { port } = made.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/`, close: () => made.close() };
}

nodeTest(
  "the network answers a redirect as it is where asked, and in nobody's name",
  async (t) => {
    const seenOrigins: (string | undefined)[] = [];
    const site = await server((req, res) => {
      seenOrigins.push(req.headers.origin);
      res.writeHead(302, { location: '/there', 'set-cookie': 'a=1' });
      res.end();
    });
    t.after(() => site.close());
    const network = new HtmlNetwork();
    const fetch = network.fetcher(site.url);
    const answer = await fetch(
      {
        url: `${site.url}here`,
        method: 'GET',
        headers: [],
        body: null,
        redirect: 'manual',
        opaqueOrigin: true,
      },
      new AbortController().signal,
    );
    assert.equal(answer.status, 302);
    assert.equal(answer.headers.find(([k]) => k === 'location')?.[1], '/there');
    assert.deepEqual(seenOrigins, ['null']);
  },
);

nodeTest(
  'a script asked for by CORS says who asks, carries no cookies across, and is kept apart',
  async (t) => {
    const heard: { origin?: string; cookie?: string }[] = [];
    const site = await server((req, res) => {
      heard.push({ origin: req.headers.origin, cookie: req.headers.cookie });
      res.writeHead(200, {
        'content-type': 'text/javascript',
        'cache-control': 'max-age=100',
        ...(req.headers.origin
          ? { 'access-control-allow-origin': req.headers.origin }
          : {}),
      });
      res.end('1');
    });
    t.after(() => site.close());
    const network = new HtmlNetwork();
    const page = 'http://app.test/';
    const element = {} as never;
    const ask = network.resources(page);
    const plain = await ask({
      url: `${site.url}x.js`,
      kind: 'script',
      element,
    });
    const cors = { origin: 'http://app.test', mode: 'anonymous' as const };
    const shared = await ask({
      url: `${site.url}x.js`,
      kind: 'script',
      element,
      cors,
    });
    assert.equal(heard.length, 2);
    assert.equal(heard[0].origin, undefined);
    assert.equal(heard[1].origin, 'http://app.test');
    assert.equal(
      (plain as { headers: [string, string][] }).headers.some(
        ([k]) => k === 'access-control-allow-origin',
      ),
      false,
    );
    assert.equal(
      (shared as { headers: [string, string][] }).headers.some(
        ([k]) => k === 'access-control-allow-origin',
      ),
      true,
    );
  },
);

nodeTest(
  "a CORS request's every redirect is held to CORS, and one that left the origin through another asks in nobody's name",
  async (t) => {
    const heard: { at: string; origin?: string; cookie?: string }[] = [];
    let third = '';
    const middle = await server((req, res) => {
      heard.push({
        at: 'middle',
        origin: req.headers.origin as string,
        cookie: req.headers.cookie,
      });
      res.statusCode = 302;
      if (req.url === '/allowed') {
        res.setHeader('access-control-allow-origin', '*');
      }
      res.setHeader('location', `${third}x.js`);
      res.end();
    });
    t.after(() => middle.close());
    const end = await server((req, res) => {
      heard.push({
        at: 'end',
        origin: req.headers.origin as string,
        cookie: req.headers.cookie,
      });
      res.setHeader('content-type', 'text/javascript');
      res.setHeader('access-control-allow-origin', '*');
      res.end('export const x = 1;');
    });
    t.after(() => end.close());
    // another port is another origin, on the same host
    third = end.url.replace('127.0.0.1', 'localhost');
    const page = 'http://page.test/';
    const load = new HtmlNetwork().resources(page);
    const element = new Element('script', {});
    const ask = (path: string) =>
      Promise.resolve(
        load({
          url: `${middle.url}${path}`,
          kind: 'script',
          element,
          cors: { origin: 'http://page.test', mode: 'anonymous' },
        }),
      ).catch(() => null);
    // a redirect that says nothing of CORS is a refusal, whatever the end says
    assert.equal(await ask('refused'), null);
    assert.ok(!heard.some((h) => h.at === 'end'), JSON.stringify(heard));
    const got = await ask('allowed');
    assert.equal(got?.kind, 'script');
    assert.deepEqual(
      heard.map((h) => [h.at, h.origin]),
      [
        ['middle', 'http://page.test'],
        ['middle', 'http://page.test'],
        ['end', 'null'],
      ],
    );
    // and the engine reads the end in that name, by the way it came
    const way = (got as { redirects?: string[] }).redirects;
    assert.deepEqual(way, [`${middle.url}allowed`]);
  },
);

nodeTest(
  'a CORS request its own origin redirects within it holds no redirect to CORS, and lands where it went',
  async (t) => {
    // WPT's `/common/redirect.py`, which says nothing of CORS: a CSS module
    // the page imports through it is the page's own all the way
    const site = await server((req, res) => {
      if (req.url === '/redirect') {
        res.writeHead(302, { location: '/sheet.css' });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/css' });
      res.end('p { color: green }');
    });
    t.after(() => site.close());
    const page = `${site.url}page.html`;
    const load = new HtmlNetwork().resources(page);
    const got = await load({
      url: `${site.url}redirect`,
      kind: 'script',
      type: 'css',
      element: new Element('script', {}),
      cors: { origin: new URL(site.url).origin, mode: 'anonymous' },
    });
    assert.equal(got?.kind, 'script');
    assert.equal((got as { url?: string }).url, `${site.url}sheet.css`);
    assert.deepEqual((got as { redirects?: string[] }).redirects, [
      `${site.url}redirect`,
    ]);
  },
);

test('a script that came by another origin is held to the way it came, wherever it landed', () => {
  const only: [string, string][] = [
    ...JS,
    ['access-control-allow-origin', APP.slice(0, -1)],
  ];
  // through another origin, the end is asked in nobody's name
  assert.equal(
    judgeScript(
      {
        text: 'x',
        url: `${THIRD}x.js`,
        headers: only,
        redirects: [`${OTHER}r`],
      },
      `${OTHER}r`,
      APP.slice(0, -1),
      'anonymous',
      true,
    ),
    null,
  );
  // and a way that went out and came home is not the page's own
  assert.deepEqual(
    judgeScript(
      { text: 'x', url: `${APP}x.js`, redirects: [`${APP}a`, `${OTHER}b`] },
      `${APP}a`,
      APP.slice(0, -1),
      null,
      false,
    ),
    { text: 'x', muted: true },
  );
  assert.deepEqual(
    judgeScript(
      { text: 'x', url: `${APP}x.js`, redirects: [`${APP}a`] },
      `${APP}a`,
      APP.slice(0, -1),
      null,
      false,
    ),
    { text: 'x', muted: false },
  );
});

test("a font of another origin is the page's only by its leave, and the page's own needs none", () => {
  const app = APP.slice(0, -1);
  assert.equal(
    fontAllowed(
      { url: `${OTHER}f.woff2`, headers: [] },
      `${OTHER}f.woff2`,
      app,
    ),
    false,
  );
  assert.equal(
    fontAllowed(
      {
        url: `${OTHER}f.woff2`,
        headers: [['access-control-allow-origin', '*']],
      },
      `${OTHER}f.woff2`,
      app,
    ),
    true,
  );
  assert.equal(
    fontAllowed({ url: `${APP}f.woff2`, headers: [] }, `${APP}f.woff2`, app),
    true,
  );
  // a sandbox's own address is no origin of its
  assert.equal(
    fontAllowed({ url: `${APP}f.woff2`, headers: [] }, `${APP}f.woff2`, 'null'),
    false,
  );
  // a host that says nothing of the headers says nothing of CORS
  assert.equal(fontAllowed({}, `${OTHER}f.woff2`, app), true);
});

const metric = FONTS && SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

metric(
  "a document asks for another origin's font by CORS, and draws in none its answer did not let through",
  async () => {
    const sans = new Uint8Array(readFileSync(FONTS!['sans-serif']));
    const asked: ResourceRequest[] = [];
    const logs: string[] = [];
    await renderX11(
      h(Html, {
        source:
          '<!doctype html><style>' +
          `@font-face { font-family: Own; src: url(${APP}own.ttf); }` +
          `@font-face { font-family: Shut; src: url(${OTHER}shut.ttf); }` +
          `@font-face { font-family: Open; src: url(${OTHER}open.ttf); }` +
          '</style><p>x</p><script>' +
          'const say = (n) => document.fonts.load("16px " + n).then(' +
          '  (got) => console.log(n, got.length && got[0].status),' +
          '  (e) => console.log(n, e.name));' +
          'say("Own").then(() => say("Shut")).then(() => say("Open"));' +
          '</script>',
        partial: false,
        baseUrl: APP,
        scripts: {
          log: (_: string, text: string) => void logs.push(`log: ${text}`),
        },
        onResource: async (r: ResourceRequest) => {
          asked.push(r);
          if (r.kind !== 'font') return null;
          return {
            kind: 'font' as const,
            bytes: sans,
            url: r.url,
            headers: r.url.includes('open')
              ? [['access-control-allow-origin', '*'] as [string, string]]
              : [],
          };
        },
        style: { flexGrow: 1 },
      }),
      { width: 320, height: 200, fonts: FONTS! },
    );
    assert.equal(await seen(logs, 'Own'), 'loaded');
    assert.equal(await seen(logs, 'Shut'), 'NetworkError');
    assert.equal(await seen(logs, 'Open'), 'loaded');
    const cors = (name: string) =>
      asked.find((r) => r.url.includes(name))?.cors;
    assert.equal(cors('own'), undefined);
    assert.deepEqual(cors('shut'), {
      origin: APP.slice(0, -1),
      mode: 'anonymous',
    });
  },
);

test("a stylesheet whose link says crossorigin is asked for by CORS, applies only by its leave, and is then the page's to read", async () => {
  // HTML 4.6.7.17 (WPT's credentialless/link): it was asked for with its
  // origin's cookies, and applied whatever its answer said
  const app = APP.slice(0, -1);
  const open: [string, string][] = [['access-control-allow-origin', app]];
  const headers: Record<string, [string, string][]> = {
    'plain.css': [],
    'shut.css': [],
    'open.css': open,
    'half.css': open,
    'whole.css': [...open, ['access-control-allow-credentials', 'true']],
  };
  const said: Record<string, string> = {
    'shut.css': 'crossorigin',
    'open.css': 'crossorigin',
    'half.css': 'crossorigin=use-credentials',
    'whole.css': 'crossorigin=use-credentials',
  };
  const logs: string[] = [];
  const modes: Record<string, string | undefined> = {};
  await renderX11(
    h(Html, {
      source: `<!doctype html><head>${Object.keys(headers)
        .map(
          (name) =>
            `<link rel=stylesheet ${said[name] ?? ''} href="${OTHER}${name}" ` +
            `onload="console.log('${name}', 'load')" onerror="console.log('${name}', 'error')">`,
        )
        .join('')}</head><body><script>
        onload = () => {
          let read = [];
          for (const link of document.querySelectorAll('link')) {
            if (/half|shut/.test(link.href)) continue;
            try { read.push(link.sheet.cssRules.length); } catch (e) { read.push(e.name); }
          }
          console.log('read', read.join(' '));
        };
      </script></body>`,
      partial: false,
      baseUrl: APP,
      scripts: { log: (level, text) => void logs.push(`${level}: ${text}`) },
      onResource: async (r: ResourceRequest) => {
        const name = r.url.slice(OTHER.length);
        if (r.kind !== 'stylesheet' || !headers[name]) return null;
        modes[name] = r.cors && `${r.cors.origin} ${r.cors.mode}`;
        return {
          kind: 'stylesheet' as const,
          text: 'p { color: red }',
          url: r.url,
          headers: headers[name],
        };
      },
      style: { flexGrow: 1 },
    }),
    FONTS
      ? { width: 320, height: 200, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  assert.equal(await seen(logs, 'plain.css'), 'load');
  assert.equal(await seen(logs, 'shut.css'), 'error');
  assert.equal(await seen(logs, 'open.css'), 'load');
  assert.equal(await seen(logs, 'half.css'), 'error');
  assert.equal(await seen(logs, 'whole.css'), 'load');
  assert.equal(await seen(logs, 'read'), 'SecurityError 1 1');
  assert.deepEqual(modes, {
    'plain.css': undefined,
    'shut.css': `${app} anonymous`,
    'open.css': `${app} anonymous`,
    'half.css': `${app} use-credentials`,
    'whole.css': `${app} use-credentials`,
  });
});

test("a stylesheet's rules are the page's to read by where the sheet came from, and not by the address the link names", async () => {
  // WPT's fetch/security/stylesheet-cssrules-serviceworker-passthrough-
  // redirect: a sheet that went through another origin and came home is
  // opaque, and one a service worker answered says its own type
  const answers: Record<
    string,
    { redirects?: string[]; type?: 'basic' | 'cors' | 'opaque' }
  > = {
    [`${APP}home.css`]: { redirects: [`${APP}home.css`, `${OTHER}hop.css`] },
    [`${APP}stayed.css`]: { redirects: [`${APP}stayed.css`] },
    [`${APP}worker.css`]: { type: 'opaque' },
    [`${OTHER}let.css`]: { type: 'cors' },
    [`${OTHER}said.css`]: {},
  };
  const logs: string[] = [];
  const names = Object.keys(answers);
  await renderX11(
    h(Html, {
      source: `<!doctype html><head>${names
        .map((href) => `<link rel=stylesheet href="${href}">`)
        .join('')}</head><body><script>
        // the sheets before it hold it until they are in
        for (const link of document.querySelectorAll('link')) {
          let read;
          try { read = link.sheet.cssRules.length; } catch (e) { read = e.name; }
          console.log(link.href.split('/').pop(), read);
        }
        console.log('done');
      </script></body>`,
      partial: false,
      baseUrl: APP,
      scripts: { log: (level, text) => void logs.push(`${level}: ${text}`) },
      onResource: async (r: ResourceRequest) =>
        r.kind === 'stylesheet' && answers[r.url]
          ? {
              kind: 'stylesheet' as const,
              text: 'p { color: red }',
              url: r.url,
              ...answers[r.url],
            }
          : null,
      style: { flexGrow: 1 },
    }),
    FONTS
      ? { width: 320, height: 200, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  await seen(logs, 'done');
  assert.equal(await seen(logs, 'home.css'), 'SecurityError');
  assert.equal(await seen(logs, 'stayed.css'), '1');
  assert.equal(await seen(logs, 'worker.css'), 'SecurityError');
  assert.equal(await seen(logs, 'let.css'), '1');
  // where nothing says, by the address it was asked for at
  assert.equal(await seen(logs, 'said.css'), 'SecurityError');
});

const drawn = FONTS ? nodeTest : nodeTest.skip;

drawn(
  "a mask's and a shape-outside's image is asked for by CORS, and another origin's is used only where it lets the page have it",
  async () => {
    // CSS Masking 1, 7.1 and CSS Shapes 1, 3.2: what the image holds shows in
    // what a mask lets through and in where the lines beside a float go. Both
    // were asked for as a background is, and any image was used (WPT's
    // css-masking mask-image-cors-001 and css-backgrounds
    // background-image-cors-no-reload)
    const asked: ResourceRequest[] = [];
    const left = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20">' +
        '<rect width="20" height="20"/></svg>',
    );
    const mask = (url: string) =>
      `<div style="width:40px;height:20px;background:#0000ff;` +
      `mask-image:url(${url})"></div>`;
    const shape = (url: string, id: string) =>
      '<div style="height:20px;font-size:10px"><div style="float:left;' +
      `width:40px;height:20px;shape-outside:url(${url})"></div>` +
      `<span id="${id}">x</span></div>`;
    const { ctx } = await renderX11(
      h(Html, {
        source:
          '<!doctype html><body style="margin:0;background:#ffffff">' +
          mask('own.svg') +
          mask(`${OTHER}let.svg`) +
          mask(`${OTHER}shut.svg`) +
          `<div style="width:40px;height:20px;background:url(${OTHER}shut.svg)"></div>` +
          shape(`${OTHER}let.svg`, 'let') +
          shape(`${OTHER}shut.svg`, 'shut'),
        partial: false,
        baseUrl: APP,
        onResource: async (r: ResourceRequest) => {
          asked.push(r);
          return {
            kind: 'image' as const,
            bytes: left,
            url: r.url,
            headers: r.url.includes('let') ? ANY : [],
          };
        },
        'data-testname': 'doc',
      }),
      { width: 320, height: 200, fonts: FONTS! },
    );
    await expectPixel(ctx, 10, 10, '#0000ff', { message: 'the page’s own' });
    await expectPixel(ctx, 30, 10, '#ffffff', { message: 'and it masks' });
    await expectPixel(ctx, 10, 30, '#0000ff', { message: 'one let through' });
    await expectPixel(ctx, 10, 50, '#ffffff', { message: 'one that is not' });
    await expectPixel(ctx, 10, 70, '#000000', { message: 'as a background' });
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const x = (id: string) =>
      Math.round(el.elementRect(findById(el.document, id)!)!.x);
    await waitFor(() => {
      assert.ok(x('let') === 20, 'the line is beside the shape');
    });
    assert.equal(x('shut'), 40, 'and beside the float where it is refused');
    const modes = (name: string) =>
      asked
        .filter((r) => r.url.endsWith(name))
        .map((r) => r.cors?.mode ?? 'none')
        .sort();
    assert.deepEqual(modes('own.svg'), ['anonymous']);
    assert.deepEqual(modes('let.svg'), ['anonymous'], 'once for the two');
    assert.deepEqual(modes('shut.svg'), ['anonymous', 'none']);
  },
);

/** A page of `APP`'s whose `<base>` is another site, which is where its
 *  relative URLs go and no part of who it is (HTML 7.1.1): what each request
 *  is asked as, and what the page says. */
async function basedElsewhere(
  body: string,
  options: {
    headers?: [string, string][];
    allow?: string;
    base?: string;
  } = {},
): Promise<{ logs: string[]; asked: ResourceRequest[] }> {
  const logs: string[] = [];
  const asked: ResourceRequest[] = [];
  const headers: [string, string][] = options.allow
    ? [['Access-Control-Allow-Origin', options.allow]]
    : [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><head><base href="${options.base ?? OTHER}"></head><body>${body}</body>`,
      partial: false,
      baseUrl: APP,
      headers: options.headers,
      scripts: { log: (level, text) => void logs.push(`${level}: ${text}`) },
      onResource: async (request) => {
        asked.push(request);
        const at = { url: request.url, headers };
        if (request.kind === 'image') {
          return {
            kind: 'image' as const,
            bytes: Buffer.from(IMAGE, 'base64'),
            ...at,
          };
        }
        if (request.kind === 'stylesheet') {
          return {
            kind: 'stylesheet' as const,
            text: '.secret { color: red }',
            ...at,
          };
        }
        return null;
      },
      style: { flexGrow: 1 },
    }),
    FONTS
      ? { width: 320, height: 200, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  return { logs, asked };
}

/** Each of the page's images drawn on a canvas and read back. */
const READ_IMAGES = `<script>
  const out = [];
  const images = [...document.images];
  const one = (i, how) => {
    if (how === 'load') {
      const x = document.createElement('canvas').getContext('2d');
      x.drawImage(i, 0, 0);
      try { how = 'read ' + x.getImageData(0, 0, 1, 1).data.length; }
      catch (e) { how = e.name; }
    }
    out[images.indexOf(i)] = how;
    if (Object.keys(out).length === images.length) console.log('images', out.join());
  };
  for (const i of images) {
    if (i.complete) one(i, i.naturalWidth ? 'load' : 'error');
    else { i.onload = () => one(i, 'load'); i.onerror = () => one(i, 'error'); }
  }
</script>`;

test("a page whose base is another site asks for that site's image as itself, and reads it only by its leave", async () => {
  const body = `<img crossorigin src="a.png"><img crossorigin="use-credentials" src="b.png"><img src="c.png">${READ_IMAGES}`;
  const refused = await basedElsewhere(body);
  assert.equal(await seen(refused.logs, 'images'), 'error,error,SecurityError');
  assert.deepEqual(
    refused.asked.map((r) => [r.url, r.cors?.origin]),
    [
      [`${OTHER}a.png`, 'https://app.test'],
      [`${OTHER}b.png`, 'https://app.test'],
      [`${OTHER}c.png`, undefined],
    ],
  );
  await cleanup();
  const allowed = await basedElsewhere(body, { allow: 'https://app.test' });
  // with credentials it takes more than the origin's name
  assert.equal(
    await seen(allowed.logs, 'images'),
    'read 4,error,SecurityError',
  );
});

test('a sandboxed document is of no origin to its images, its own address among them', async () => {
  const { logs, asked } = await basedElsewhere(
    `<img crossorigin src="a.png"><img src="b.png">${READ_IMAGES}`,
    {
      base: APP,
      headers: [['Content-Security-Policy', 'sandbox allow-scripts']],
    },
  );
  assert.equal(await seen(logs, 'images'), 'error,SecurityError');
  assert.equal(asked[0].cors?.origin, 'null');
});

test("a srcdoc frame of a page whose base is another site asks as the page's origin", async () => {
  const { asked } = await basedElsewhere(
    `<iframe srcdoc="<base href='${OTHER}'><img crossorigin src='a.png'>"></iframe>`,
  );
  await waitFor(() => assert.ok(asked.length, 'asked for nothing'));
  assert.equal(asked[0].url, `${OTHER}a.png`);
  assert.equal(asked[0].cors?.origin, 'https://app.test');
});

test("a sheet, a font and a preload are asked for as the document's, whatever its base, and the sheet read only by its site's leave", async () => {
  const { logs, asked } = await basedElsewhere(`
    <link rel=stylesheet crossorigin href="s.css">
    <link rel=stylesheet href="t.css">
    <link rel=preload as=font crossorigin href="p.woff2">
    <link rel=preload as=script crossorigin href="p.js">
    <style>@font-face { font-family: F; src: url(f.woff2) } p { font-family: F }</style>
    <p>text</p>
    <script>
      onload = () => {
        const said = [...document.querySelectorAll('link[rel=stylesheet]')].map((l) => {
          try { return l.sheet ? l.sheet.cssRules.length : 'none'; } catch (e) { return e.name; }
        });
        console.log('sheets', said.join());
      };
    </script>`);
  assert.equal(await seen(logs, 'sheets'), 'SecurityError,SecurityError');
  await waitFor(() =>
    assert.ok(
      asked.some((r) => r.url === `${OTHER}f.woff2`),
      'no face asked for',
    ),
  );
  for (const name of ['s.css', 'p.woff2', 'p.js', 'f.woff2']) {
    const at = asked.find((r) => r.url === OTHER + name);
    assert.equal(at?.cors?.origin, 'https://app.test', name);
  }
});

nodeTest(
  "what the store holds is the document's to read by its origin, and never by what its URLs resolve against",
  () => {
    const readable = (origin: string | undefined, url: string): boolean => {
      const urls = new UrlResolver();
      urls.setBase(OTHER);
      const store = new ResourceStore(
        () => ({
          kind: 'image' as const,
          bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
        }),
        () => {},
        urls,
        origin === undefined ? undefined : () => origin,
      );
      store.request({ url, kind: 'image', element: new Element('use', {}) });
      return store.readable(url);
    };
    assert.equal(readable('https://app.test', `${OTHER}s.svg`), false);
    assert.equal(readable('https://app.test', `${APP}s.svg`), true);
    assert.equal(readable('null', `${APP}s.svg`), false);
    assert.equal(readable(undefined, `${OTHER}s.svg`), false);
    // where nobody said where the document is, a URL it wrote relative is its
    // own, and one that names a host is not
    assert.equal(isOwnAddress('icons.svg', originAt(null)), true);
    assert.equal(isOwnAddress('icons.svg', 'null'), false);
    for (const named of [
      `${OTHER}s.svg`,
      '//other.test/s.svg',
      '\\\\o.test/s',
    ]) {
      assert.equal(isOwnAddress(named, originAt(null)), false, named);
    }
    assert.equal(serializedOrigin(originAt(null)), 'null');
    // an opaque origin is no other's, and a file: page's files are its own
    assert.equal(isOwnAddress('data:,a', 'null'), false);
    assert.equal(isOwnAddress('file:///a.png', 'null'), false);
    assert.equal(isOwnAddress('file:///a.png', originAt('file:///b')), true);
    assert.equal(serializedOrigin(originAt('file:///b')), 'null');
  },
);

test("over a network, a page whose base is another site's sends its own name, and reads neither its image nor one its cookies fetched", async (t) => {
  const heard: string[] = [];
  const site = await server((req, res) => {
    heard.push(`${req.url} ${req.headers.origin}`);
    res.writeHead(200, { 'content-type': 'image/png' });
    res.end(Buffer.from(IMAGE, 'base64'));
  });
  t.after(() => site.close());
  const own = await server((_req, res) => res.end());
  t.after(() => own.close());
  const logs: string[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><head><base href="${site.url}"></head><body><img crossorigin src="a.png"><img crossorigin="use-credentials" src="b.png">${READ_IMAGES}</body>`,
      partial: false,
      baseUrl: own.url,
      scripts: { log: (level, text) => void logs.push(`${level}: ${text}`) },
      onResource: new HtmlNetwork().resources(own.url),
      style: { flexGrow: 1 },
    }),
    FONTS
      ? { width: 320, height: 200, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  assert.equal(await seen(logs, 'images'), 'error,error');
  const name = own.url.slice(0, -1);
  assert.deepEqual(heard.sort(), [`/a.png ${name}`, `/b.png ${name}`]);
});

nodeTest(
  "the network sends no CORS request in another's name than the document's that asks",
  async (t) => {
    const heard: string[] = [];
    const site = await server((req, res) => {
      heard.push(`${req.url} ${req.headers.origin}`);
      res.end('x');
    });
    t.after(() => site.close());
    const network = new HtmlNetwork();
    const theirs = site.url.slice(0, -1);
    const load = (path: string, origin: string, asker = {}) =>
      network.load(
        site.url + path,
        'image',
        APP,
        undefined,
        { origin, mode: 'use-credentials' },
        undefined,
        asker,
      );
    assert.deepEqual(await load('a', theirs), { refused: true });
    assert.deepEqual(await load('b', 'null'), { refused: true });
    // a sandbox's is nobody's, whatever its address, and a blank document's
    // is what made it
    const sandbox = { opaqueOrigin: true };
    assert.deepEqual(await load('c', 'https://app.test', sandbox), {
      refused: true,
    });
    await load('d', 'null', sandbox);
    await load('e', 'https://app.test', {
      client: 'about:blank',
      clientOrigin: 'https://app.test',
    });
    await load('f', 'https://app.test');
    assert.deepEqual(heard, [
      '/d null',
      '/e https://app.test',
      '/f https://app.test',
    ]);
  },
);

nodeTest(
  "a frame with no view yet is another origin's by where its load goes, the page's base and all",
  async () => {
    const foreign = async (head: string, src: string): Promise<boolean> => {
      await renderX11(
        h(Html, {
          source: `<!doctype html><head>${head}</head><body><iframe id=f src="${src}"></iframe></body>`,
          partial: false,
          baseUrl: APP,
          'data-testname': 'doc',
          renderEmbedded: () => null,
        }),
        { backend: 'mock' as const },
      );
      const el = view(screen.getByTestName('doc') as DrawnNode);
      const frame = findById(el.document, 'f')!;
      const said = (
        el as unknown as { _frameForeign(el: Element): boolean }
      )._frameForeign(frame);
      await cleanup();
      return said;
    };
    const base = `<base href="${OTHER}">`;
    assert.equal(await foreign('', 'a.html'), false);
    assert.equal(await foreign(base, 'a.html'), true);
    assert.equal(await foreign(base, `${APP}a.html`), false);
  },
);
