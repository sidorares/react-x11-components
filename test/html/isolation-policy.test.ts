// What keeps a document apart from others of its origin: a
// Document-Isolation-Policy, and a credentialless iframe's storage. And what
// a `<template for src>` fetches into the markers it names.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { CookieJar, Html, preloadHtmlScripts } from '../../src/html/index.js';
import type { HtmlScripts } from '../../src/html/index.js';
import { agentClusterOf } from '../../src/html/scripts/agent-cluster.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type {
  FetchRequest,
  FetchResponse,
} from '../../src/html/scripts/host.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const APP = 'https://app.test/';

interface Served {
  body: string;
  headers?: [string, string][];
  chunks?: string[];
  /** What it waits for. */
  after?: Promise<unknown>;
}

async function page(
  body: string,
  served: Record<string, Served>,
  headers: [string, string][] = [],
  more: Partial<HtmlScripts> = {},
) {
  const logs: string[] = [];
  const asked: FetchRequest[] = [];
  const fetch = async (request: FetchRequest): Promise<FetchResponse> => {
    asked.push(request);
    const url = request.url.split('#')[0];
    const found = served[url];
    await found?.after;
    const encoder = new TextEncoder();
    return {
      url,
      status: found ? 200 : 404,
      statusText: '',
      redirected: false,
      headers: found?.headers ?? [['content-type', 'text/html']],
      body: found?.chunks ? '' : (found?.body ?? 'missing'),
      ...(found?.chunks && {
        chunks: (async function* () {
          for (const chunk of found.chunks!) yield encoder.encode(chunk);
        })(),
      }),
    };
  };
  await renderX11(
    h(Html, {
      source: `<!doctype html><html><body>${body}</body></html>`,
      partial: false,
      baseUrl: APP,
      headers,
      scripts: {
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
        fetch,
        ...more,
      },
      style: { flexGrow: 1 },
    }),
    FONTS
      ? { width: 320, height: 200, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  return {
    asked,
    async until(prefix: string): Promise<string> {
      const end = Date.now() + 5000;
      for (;;) {
        const line = logs.find((l) => l.startsWith(`log: ${prefix}`));
        if (line) return line.slice(`log: ${prefix}`.length).trim();
        assert.ok(Date.now() < end, `no "${prefix}" in:\n${logs.join('\n')}`);
        await act(() => new Promise((r) => setTimeout(r, 10)));
      }
    },
  };
}

test('a document under an isolation policy is a cluster of its own, keyed by its origin, and places that origin for no other', () => {
  const group = {};
  const plain = agentClusterOf(group, 'https://a.test', null, false);
  const isolated = agentClusterOf(
    group,
    'https://a.test',
    null,
    false,
    'require-corp',
  );
  assert.equal(isolated.originKeyed, true);
  assert.notEqual(isolated.key, plain.key);
  assert.deepEqual(agentClusterOf(group, 'https://a.test', null, false), plain);
  assert.notEqual(
    agentClusterOf(group, 'https://a.test', null, false, 'credentialless').key,
    isolated.key,
  );
});

test('a frame under another isolation policy is none of its page to reach, and its own frames of no response have its policy', async () => {
  const s = await page(
    `<iframe id="f" src="${APP}f"></iframe><iframe id="g" src="${APP}g"></iframe><script>
      onload = () => {
        const reach = (w) => { try { return typeof w.document; } catch (e) { return e.name; } };
        console.log('policed ' + reach(f.contentWindow) + ' ' + f.contentDocument);
        console.log('plain ' + reach(g.contentWindow));
      };
      onmessage = (e) => console.log('frame ' + e.data);
    </script>`,
    {
      [`${APP}f`]: {
        body: `<iframe srcdoc="<script>top.postMessage(originAgentCluster + ' ' + typeof parent.document, '*')</script>"></iframe>`,
        headers: [
          ['content-type', 'text/html'],
          ['document-isolation-policy', 'isolate-and-require-corp'],
        ],
      },
      [`${APP}g`]: { body: '<script>1</script>' },
    },
  );
  assert.equal(await s.until('policed'), 'SecurityError null');
  assert.equal(await s.until('plain'), 'object');
  assert.equal(await s.until('frame'), 'true object');
});

test('a credentialless iframe says so, and has storage and cookies of its own, shared by every one in the page', async () => {
  const jar = new CookieJar();
  const frame = `<script>onmessage = (e) => e.source.postMessage(
    [window.credentialless, localStorage.getItem('k'), document.cookie, open('${APP}w')].join(), '*');
    if (location.search) { localStorage.setItem('k', 'apart'); document.cookie = 'c=apart'; }</script>`;
  const s = await page(
    `<script>
      localStorage.setItem('k', 'page'); document.cookie = 'c=page';
      const ask = (src, credentialless) => new Promise((done) => {
        const f = document.createElement('iframe');
        f.credentialless = credentialless;
        f.src = src;
        f.onload = () => {
          onmessage = (e) => done(e.data);
          f.contentWindow.postMessage('?', '*');
        };
        document.body.append(f);
      });
      (async () => {
        console.log('one ' + await ask('${APP}f?set', true));
        console.log('two ' + await ask('${APP}f', true));
        console.log('page ' + [window.credentialless, localStorage.getItem('k'), document.cookie]);
      })();
    </script>`,
    { [`${APP}f?set`]: { body: frame }, [`${APP}f`]: { body: frame } },
    [],
    { cookies: jar, popups: { open: () => true } } as Partial<HtmlScripts>,
  );
  assert.equal(await s.until('one'), 'true,apart,c=apart,');
  assert.equal(await s.until('two'), 'true,apart,c=apart,');
  assert.equal(await s.until('page'), 'false,page,c=page');
  assert.equal(s.asked.find((r) => r.url === `${APP}f`)?.credentials, 'omit');
});

test('a <template for src> patches its markers with what it fetches, sanitized unless it says unsafe, and a response of another type leaves them', async () => {
  const fragment: [string, string][] = [['content-type', 'text/fragment']];
  // the last one's response, held until its template has gone
  let release = () => {};
  const gone = new Promise<void>((resolve) => (release = resolve));
  const markup =
    '<b onclick="x()" data-k>ok</b><script>console.log("ran " + document.currentScript.parentNode.id)</script>';
  const s = await page(
    `<p id="a"><?start name="a">old<?end></p><template for="a" src="a"></template>
     <p id="b"><?start name="b">old<?end></p><template for="b" src="b" sanitize="UNSAFE" referrerpolicy="no-referrer"></template>
     <p id="c"><?start name="c">old<?end></p><template id="t" for="c" src="c"></template>
     <svg id="d"><?start name="d">old<?end></svg><template for="d" src="a"></template>
     <p id="e"><?start name="e">old<?end></p><template id="gone" for="e" src="e"></template>
     <script>
       gone.remove(); console.log('gone');
       const done = () => b.querySelector('script') && a.textContent === 'ok' && a.childNodes.length === 1;
       const tell = () => done() && console.log('html ' + [a.innerHTML, b.textContent.slice(0, 2), c.textContent, t.isConnected, d.textContent, e.textContent, t.sanitize === ''].join('|'));
       const poll = setInterval(() => { if (done()) { clearInterval(poll); tell(); } }, 5);
     </script>`,
    {
      [`${APP}a`]: { body: markup, headers: fragment },
      [`${APP}b`]: {
        body: '',
        headers: fragment,
        chunks: [markup.slice(0, 20), markup.slice(20)],
      },
      [`${APP}c`]: { body: markup },
      [`${APP}e`]: { body: markup, headers: fragment, after: gone },
    },
  );
  await s.until('gone');
  release();
  assert.equal(
    await s.until('html'),
    '<b data-k="">ok</b>|ok|old|true|old|old|true',
  );
  assert.equal(await s.until('ran'), 'b');
  assert.deepEqual(
    s.asked.map((r) => r.url).sort(),
    ['a', 'b', 'c', 'e'].map((n) => APP + n),
  );
});

test('a scheme a page registers is told to the host, and a link of it goes to the URL the host says handles it', async () => {
  const told: string[] = [];
  const went: string[] = [];
  const s = await page(
    `<a id="a" href="web+tea:a b/\u00e9'">tea</a><script>
      navigator.registerProtocolHandler('web+tea', '/brew?q=%s#f', 'Tea');
      navigator.unregisterProtocolHandler('web+tea', '/old/%s');
      for (const url of ['https://other.test/%s', '/none']) {
        try { navigator.registerProtocolHandler('web+tea', url, ''); } catch (e) { console.log('threw ' + e.name); }
      }
      a.click();
      console.log('clicked');
    </script>`,
    {},
    [],
    {
      protocolHandlers: {
        register: ({ scheme, url, origin, title }) =>
          void told.push([scheme, url, origin, title].join(' ')),
        unregister: ({ url }) => void told.push(`not ${url}`),
        handler: (scheme) =>
          scheme === 'web+tea' ? `${APP}brew?q=%s#f` : null,
      },
      navigate: (url) => void went.push(url),
    },
  );
  await s.until('clicked');
  assert.deepEqual(told, [
    `web+tea ${APP}brew?q=%s#f https://app.test Tea`,
    `not ${APP}old/%s`,
  ]);
  const end = Date.now() + 5000;
  while (!went.length && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(went, [`${APP}brew?q=web%2Btea%3Aa%20b%2F%25C3%25A9%27#f`]);
});
