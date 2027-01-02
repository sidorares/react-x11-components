// What keeps a document apart from others of its origin: a
// Document-Isolation-Policy, and a credentialless iframe's storage. And what
// a `<template for src>` fetches into the markers it names.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11, screen, userEvent } from 'react-x11/test';

import {
  CookieJar,
  Html,
  HtmlNetwork,
  preloadHtmlScripts,
} from '../../src/html/index.js';
import type { HtmlProps, HtmlScripts } from '../../src/html/index.js';
import {
  agentClusterOf,
  markIsolated,
} from '../../src/html/scripts/agent-cluster.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type {
  FetchRequest,
  FetchResponse,
} from '../../src/html/scripts/host.js';
import { parseWindowFeatures } from '../../src/html/popups.js';
import { FONTS, h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const APP = 'https://app.test/';

interface Served {
  body: string;
  headers?: [string, string][];
  chunks?: string[];
  status?: number;
  /** What it waits for. */
  after?: Promise<unknown>;
}

async function page(
  body: string,
  served: Record<string, Served>,
  headers: [string, string][] = [],
  more: Partial<HtmlScripts> = {},
  props: Partial<HtmlProps> = {},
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
      status: found ? (found.status ?? 200) : 404,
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
      ...props,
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
    press: () =>
      userEvent.click(screen.all((n) => n.kind === 'htmlview')[0], {
        dx: 0,
        dy: 80,
      }),
    async until(prefix: string, wait = 5000): Promise<string> {
      const end = Date.now() + wait;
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
  // but not in a group its top-level document isolated already
  const whole = {};
  markIsolated(whole, 'https://a.test');
  assert.equal(
    agentClusterOf(whole, 'https://a.test', null, false, 'require-corp').key,
    agentClusterOf(whole, 'https://a.test', null, false).key,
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
  assert.ok(s.asked.find((r) => r.url === `${APP}f`)?.cookiePartition);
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
      let title = 'not read';
      navigator.registerProtocolHandler('web+tea', '/brew?q=%s#f', { toString() { title = 'read'; } });
      navigator.unregisterProtocolHandler('web+tea', '/old/%s');
      for (const url of ['https://other.test/%s', '/none']) {
        try { navigator.registerProtocolHandler('web+tea', url); } catch (e) { console.log('threw ' + e.name); }
      }
      a.click();
      console.log('title ' + title);
    </script>`,
    {},
    [],
    {
      protocolHandlers: {
        register: ({ scheme, url, origin }) =>
          void told.push([scheme, url, origin].join(' ')),
        unregister: ({ url }) => void told.push(`not ${url}`),
        handler: (scheme) =>
          scheme === 'web+tea' ? `${APP}brew?q=%s#f` : null,
      },
      navigate: (url) => void went.push(url),
    },
  );
  assert.equal(await s.until('title'), 'not read');
  assert.deepEqual(told, [
    `web+tea ${APP}brew?q=%s#f https://app.test`,
    `not ${APP}old/%s`,
  ]);
  const end = Date.now() + 5000;
  while (!went.length && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(went, [`${APP}brew?q=web%2Btea%3Aa%20b%2F%25C3%25A9%27#f`]);
});

test('a message delegates fullscreen from a window the user pressed in, and no other way, and says its activation where it is asked to', async () => {
  const s = await page(
    `<iframe id="f" src="https://other.test/" allow="fullscreen"></iframe><script>
      const send = (options) => {
        try { f.contentWindow.postMessage('go', options); return 'sent'; } catch (e) { return e.name; }
      };
      const answer = () => new Promise((done) => { onmessage = (e) => done(e.data); });
      const to = 'https://other.test';
      f.onload = () => {
        console.log('unpressed ' + [send({ targetOrigin: to, delegate: 'popup' }), send({ targetOrigin: to, delegate: 'fullscreen' })]);
        onmessage = null;
      };
      onclick = async () => {
        const out = [send({ targetOrigin: '*', delegate: 'fullscreen' }), navigator.userActivation.isActive];
        send({ targetOrigin: to, includeUserActivation: true });
        out.push(await answer());
        send({ targetOrigin: to });
        out.push(await answer());
        out.push(send({ targetOrigin: to, delegate: 'fullscreen' }), navigator.userActivation.isActive);
        out.push(await answer());
        console.log('pressed ' + out);
      };
    </script>`,
    {
      'https://other.test/': {
        body: `<script>
          onmessage = (e) => { const a = e.userActivation; if (a) return top.postMessage([a.isActive, a.hasBeenActive, a instanceof UserActivation] + '', '*'); document.body.requestFullscreen().then(() => document.exitFullscreen()).then(() => 'full', () => 'refused').then((said) => top.postMessage(said, '*')); };
        </script>`,
      },
    },
  );
  assert.equal(await s.until('unpressed'), 'NotSupportedError,NotAllowedError');
  await s.press();
  assert.equal(
    await s.until('pressed'),
    'NotAllowedError,true,true,true,true,refused,sent,false,full',
  );
});

test('a dictionary of a page’s own words takes any iterable of strings, and spellcheck defaults by what an element is', async () => {
  const s = await page(
    `<div spellcheck="false"><textarea id="t"></textarea><input id="p" type="password"><i contenteditable id="h"><b id="b"></b></i><u id="u"></u></div><script>
      const d = document.spellCheckCustomDictionary, out = [];
      out.push(d === document.spellCheckCustomDictionary, d instanceof SpellCheckCustomDictionary, d.addWords(new Set(['a', 1])));
      for (const words of [null, 'word', {}]) { try { d.removeWords(words); } catch (e) { out.push(e.name); } }
      out.push(t.spellcheck, p.spellcheck, h.spellcheck, b.spellcheck, u.spellcheck);
      console.log('words ' + out);
    </script>`,
    {},
  );
  assert.equal(
    await s.until('words'),
    'true,true,,TypeError,TypeError,TypeError,true,false,true,true,false',
  );
});

test('a window asked for as a split view is a tab, unless it is a popup as well', () => {
  const popup = (features: string) => parseWindowFeatures(features).popup;
  assert.deepEqual(
    [
      'split,width=400',
      'split,popup',
      'split=0',
      'splitsize=30',
      'popup=0,split',
    ].map(popup),
    [false, true, true, true, false],
  );
});

test('a frame of another origin is a name of the window’s where its page gave it, and the window controls overlay is never visible', async () => {
  const s = await page(
    `<iframe name="far" src="https://other.test/"></iframe><iframe name="near" src="${APP}near"></iframe><script>
      onload = () => {
        const o = navigator.windowControlsOverlay, r = o.getTitlebarAreaRect();
        console.log('names ' + [typeof window.far, window.near === frames[1], 'far' in window, o.visible, r instanceof DOMRect, r.width, o.ongeometrychange]);
      };
    </script>`,
    {
      'https://other.test/': { body: 'far' },
      [`${APP}near`]: { body: 'near' },
    },
  );
  assert.equal(await s.until('names'), 'object,true,true,false,true,0,');
});

test('a worker’s frame callbacks each have their microtasks run before the next', async () => {
  const s = await page(
    `<script>
      const source = \`onmessage = () => {
        const out = [];
        for (const n of [1, 2]) requestAnimationFrame(() => { out.push(n); Promise.resolve().then(() => { out.push('m' + n); if (n === 2) postMessage(out.join()); }); });
        cancelAnimationFrame(requestAnimationFrame(() => out.push('cancelled')));
      }\`;
      const worker = new Worker(URL.createObjectURL(new Blob([source])));
      worker.onmessage = (e) => console.log('ran ' + e.data);
      worker.postMessage('');
    </script>`,
    {},
  );
  assert.equal(await s.until('ran', 20_000), '1,m1,2,m2');
});

test('an iframe a page puts into the document of a frame with a realm of its own loads there', async () => {
  for (const body of ['<script>1</script>', '']) {
    const s = await page(
      `<iframe id="f" src="${APP}f"></iframe><script>
        const child = document.createElement('iframe');
        child.onload = () => console.log('child ' + child.contentDocument.body.textContent);
        f.onload = () => {
          child.src = '/child';
          f.contentDocument.body.appendChild(child);
        };
      </script>`,
      { [`${APP}f`]: { body }, [`${APP}child`]: { body: 'loaded' } },
    );
    assert.equal(await s.until('child'), 'loaded');
    cleanup();
  }
});

test('window.stop() as a document is parsed ends its parse, and it is complete at once', async () => {
  const s = await page(
    `<iframe src="${APP}f"></iframe><script>
      const heard = [];
      onmessage = (e) => heard.push(e.data);
      onload = () => setTimeout(() => console.log('heard ' + heard.join() + ' ' + document.querySelector('iframe').contentDocument.body.innerHTML), 50);
    </script>`,
    {
      [`${APP}f`]: {
        body: `<body>a<script>
          const say = (what) => parent.postMessage(what, '*');
          document.onreadystatechange = () => say(document.readyState);
          document.addEventListener('DOMContentLoaded', () => say('content'));
          onload = () => say('load');
          window.stop();
          say('stopped');
          document.currentScript.remove();
        </script><b>b</b><script>say('second')</script>`,
      },
    },
  );
  assert.equal(await s.until('heard'), 'interactive,complete,stopped a');
});

test('a credentialless frame’s requests carry its partition’s cookies and no others', async (t) => {
  const jar = new CookieJar();
  jar.store(APP, ['own=1; Secure'], { http: true, sameSite: true });
  const sent: string[] = [];
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    sent.push(`${path} ${new Headers(init.headers).get('cookie')}`);
    const body =
      path === '/frame'
        ? `<script>
            document.cookie = 'apart=2; Secure';
            fetch('/fetched').then(() => {
              const img = new Image();
              img.onerror = () => parent.postMessage(document.cookie, '*');
              img.src = '/image';
            });
          </script>`
        : 'none';
    // whose own constructor takes no `Set-Cookie`
    return Object.defineProperty(new Response(body), 'headers', {
      value: new Headers({
        'content-type': path === '/image' ? 'image/png' : 'text/html',
        ...(path === '/fetched' && { 'set-cookie': 'got=3; Secure' }),
      }),
    });
  }) as typeof fetch;
  const network = new HtmlNetwork({ connectTimeout: null, cookies: jar });
  const s = await page(
    `<iframe credentialless src="${APP}frame"></iframe><script>
      onmessage = (e) => console.log('cookies ' + e.data);
    </script>`,
    {},
    [],
    {
      cookies: jar,
      fetch: async (request, signal) => ({
        body: '',
        ...(await network.request(request, APP, signal)),
      }),
    },
    { onResource: network.resources(APP) },
  );
  const read = await s.until('cookies');
  assert.deepEqual(sent, [
    '/frame null',
    '/fetched apart=2',
    '/image apart=2; got=3',
  ]);
  assert.equal(read, 'apart=2; got=3');
});

test('what an isolation policy keeps of an image, and of a cache after a redirect, is reported as asked for', async (t) => {
  const real = globalThis.fetch;
  t.after(() => void (globalThis.fetch = real));
  globalThis.fetch = (async (url: string) =>
    Object.defineProperty(
      new Response(url.includes('/go') ? null : 'x', {
        status: url.includes('/go') ? 302 : 200,
        headers: { location: 'https://other.test/landed' },
      }),
      'url',
      { value: url },
    )) as typeof fetch;
  const network = new HtmlNetwork({ connectTimeout: null });
  const s = await page(
    `<script>
      (async () => {
        const cache = await caches.open('c');
        await cache.add(new Request('/go', { mode: 'no-cors' })).catch(() => {});
        await cache.put('/kept', await fetch('/go', { mode: 'no-cors' }));
        const told = [];
        const observer = new ReportingObserver((list) => told.push(...list));
        observer.observe();
        await cache.match('/kept');
        const image = new Image();
        await new Promise((done) => {
          image.onload = image.onerror = done;
          image.src = 'https://other.test/image';
        });
        told.push(...observer.takeRecords());
        console.log('told ' + told.map((r) => r.type + ' ' + r.body.blockedURL + ' ' + r.body.disposition + ' ' + r.body.destination));
      })();
    </script>`,
    {},
    [['Document-Isolation-Policy-Report-Only', 'isolate-and-require-corp']],
    {
      fetch: async (request, signal) => ({
        body: '',
        ...(await network.request(request, APP, signal)),
      }),
    },
    { onResource: network.resources(APP) },
  );
  assert.equal(
    await s.until('told'),
    `dip ${APP}go reporting ,dip https://other.test/image reporting image`,
  );
});

test('each animation frame callback has its microtasks run before the next, all at the frame’s time', async () => {
  const s = await page(
    `<script>
      const out = [], times = new Set();
      const note = (what) => { out.push(what); times.add(document.timeline.currentTime); };
      for (const n of [1, 2, 3]) {
        requestAnimationFrame((t) => {
          times.add(t);
          note(n);
          Promise.resolve().then(() => note('m' + n));
          if (n === 1) cancelAnimationFrame(gone);
          if (n === 3) setTimeout(() => console.log('ran ' + out + ' ' + times.size));
        });
      }
      const gone = requestAnimationFrame(() => note('cancelled'));
    </script>`,
    {},
  );
  assert.equal(await s.until('ran'), '1,m1,2,m2,3,m3 1');
});

test('a <template for src> whose body is not what its integrity says patches nothing', async () => {
  const type: [string, string][] = [['content-type', 'text/fragment']];
  const right = createHash('sha256').update('right').digest('base64');
  const s = await page(
    `<p id="a"><?start name="a">first<?end></p><p id="b"><?start name="b">second<?end></p>
     <template for="a" src="/a" integrity="sha256-${right}"></template>
     <template for="b" src="/b" integrity="sha256-${right}"></template>
     <script>
       const timer = setInterval(() => {
         if (a.textContent !== 'right') return;
         clearInterval(timer);
         setTimeout(() => console.log('read ' + a.textContent + ' ' + b.textContent), 20);
       }, 5);
     </script>`,
    {
      [`${APP}a`]: { body: 'right', headers: type },
      [`${APP}b`]: { body: 'wrong', headers: type },
    },
  );
  assert.equal(await s.until('read'), 'right second');
});

test('a frame another frame’s function sends somewhere is referred from that frame', async () => {
  const s = await page(
    `<iframe name="to" src="${APP}to"></iframe><iframe name="by" src="${APP}by"></iframe><script>
      onload = () => frames.by.send(frames.to);
      onmessage = (e) => console.log('from ' + e.data);
    </script>`,
    {
      [`${APP}to`]: { body: '<script>1</script>' },
      [`${APP}by`]: {
        body: '<script>function send(w) { w.location = "/next"; }</script>',
      },
      [`${APP}next`]: {
        body: '<script>parent.postMessage(document.referrer, "*")</script>',
      },
    },
  );
  assert.equal(await s.until('from'), `${APP}by`);
});

test('a frame’s window is another once it turns credentialless, and a window it opened is opened by it', async () => {
  const s = await page(
    `<iframe id="f" src="${APP}gone"></iframe><script>
      f.contentWindow.modified = true;
      f.credentialless = true;
      f.onload = () => console.log('kept ' + f.contentWindow.credentialless + ' ' + f.contentWindow.modified);
      f.src = '/scripted';
      const g = document.createElement('iframe');
      g.src = '/blank';
      g.onload = () => {
        const opened = g.contentWindow.open('/blank');
        console.log('opened ' + (opened.opener === g.contentWindow) + ' ' + f.contentWindow.open('/blank'));
      };
      setTimeout(() => document.body.append(g), 50);
    </script>`,
    {
      [`${APP}blank`]: { body: '' },
      [`${APP}gone`]: { body: '', status: 204 },
    },
    [],
    { popups: { unblocked: true, open: () => true } },
  );
  assert.equal(await s.until('kept'), 'true undefined');
  assert.equal(await s.until('opened'), 'true null');
});

test('a link’s and a form’s windowfeatures open a window where there is no target, and make a popup of it only where they say so', async () => {
  // WPT's declarative-windowfeatures
  const opened: [string, boolean, number | undefined][] = [];
  let all = () => {};
  const every = new Promise<void>((resolve) => (all = resolve));
  const s = await page(
    `<a id="a" href="/a" rel="opener">a</a><form id="f" action="/f" rel="opener"></form><script>
      a.windowFeatures = 'split';
      a.click();
      a.windowFeatures = 'popup, width=400';
      a.click();
      a.target = '_blank';
      a.windowFeatures = 'width=400, toolbar=0';
      a.click();
      f.windowFeatures = 'split';
      f.submit();
      console.log('said ' + a.getAttribute('windowfeatures') + ' ' + f.getAttribute('windowfeatures'));
    </script>`,
    {},
    [],
    {
      popups: {
        unblocked: true,
        open: (popup) => {
          opened.push([
            new URL(popup.url).pathname,
            popup.features.popup,
            popup.features.width,
          ]);
          if (opened.length === 4) all();
          return true;
        },
      },
    },
  );
  assert.equal(await s.until('said'), 'width=400, toolbar=0 split');
  await every;
  assert.deepEqual(opened, [
    ['/a', false, undefined],
    ['/a', true, 400],
    ['/a', false, undefined],
    ['/f', false, undefined],
  ]);
});

test('document.open() ends a parse that waits at a script still to come, which never runs, and opens again a document being written', async () => {
  // WPT's abort-active-parser
  let come = (_: { kind: 'script'; text: string }) => {};
  const script = new Promise<{ kind: 'script'; text: string }>(
    (resolve) => (come = resolve),
  );
  const s = await page(
    `<iframe id="f" src="${APP}f"></iframe><iframe id="g"></iframe><script>
      window.ready = () => {
        const doc = f.contentDocument, win = f.contentWindow;
        const had = !!doc.getElementById('first');
        doc.open();
        const gone = !doc.getElementById('first');
        doc.write('<p id="from">open</p>');
        doc.close();
        console.log('opened ' + [had, gone]);
        setTimeout(() => console.log('after ' + [!!win.ran, !!doc.getElementById('rest'), doc.getElementById('from').textContent, doc.readyState]), 100);
      };
      const d = g.contentDocument;
      d.open();
      d.write('<div id="one"><span>unclosed');
      d.open();
      const cleared = !d.getElementById('one') && d.readyState === 'loading';
      d.write('<div id="two">ok</div>');
      d.close();
      console.log('again ' + cleared + ' ' + d.body.innerHTML);
    </script>`,
    {
      [`${APP}f`]: {
        body:
          '<!DOCTYPE html><div id="first"></div><script>setTimeout(() => parent.ready(), 0);</script>' +
          '<script src="/slow.js"></script><div id="rest"></div>',
      },
    },
    [],
    {},
    { onResource: (r) => (r.kind === 'script' ? script : null) },
  );
  assert.equal(await s.until('again'), 'true <div id="two">ok</div>');
  assert.equal(await s.until('opened'), 'true,true');
  come({ kind: 'script', text: 'window.ran = true' });
  assert.equal(await s.until('after'), 'false,false,open,complete');
});

test('what the adoption agency takes out of the tree takes live ranges, iterators and the selection with it, and is a slotchange', async () => {
  // WPT's adoption-agency-remove-steps
  const s = await page(
    `<iframe id="f"></iframe><script>
      const out = [];
      const start = (doc) => {
        doc.open();
        doc.write('<!doctype html><p>ab</p><div><b><section><span>cd</span>');
        const p = doc.querySelector('p'), section = doc.querySelector('section');
        doc.body.append(section);
        section.append(doc.querySelector('div'));
        return [p, section.firstChild];
      };
      const one = document.implementation.createHTMLDocument('');
      const [p, span] = start(one);
      const range = one.createRange();
      range.selectNodeContents(span);
      const walk = one.createNodeIterator(one.body, NodeFilter.SHOW_ELEMENT);
      while (walk.nextNode() !== span);
      one.write('</b>');
      one.close();
      out.push(span.isConnected, range.startContainer === one.body, range.collapsed, walk.referenceNode === p.firstChild);
      const two = f.contentDocument, sel = f.contentWindow.getSelection();
      const [q, held] = start(two);
      sel.setBaseAndExtent(q.firstChild, 0, held.firstChild, 2);
      two.write('</b>');
      two.close();
      out.push(sel.focusNode === two.body);
      const three = document.implementation.createHTMLDocument('');
      three.open();
      three.write('<div id="o"><b><section id="c">hello');
      const host = three.createElement('div'), c = three.getElementById('c');
      three.body.append(host);
      const slot = host.attachShadow({ mode: 'open' }).appendChild(three.createElement('slot'));
      host.append(c);
      setTimeout(() => {
        slot.addEventListener('slotchange', () => console.log('moved ' + out + ' ' + slot.assignedNodes().length));
        three.write('</b>');
        three.close();
      }, 0);
    </script>`,
    {},
  );
  assert.equal(await s.until('moved'), 'false,true,true,true,true 0');
});
