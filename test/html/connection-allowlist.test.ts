// `Connection-Allowlist` (WICG): the header read and what it lets through,
// pure, and then a page held to one wherever it connects, and what it is
// refused reported.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import {
  connectionAllowed,
  connectionAllowlistText,
  parseConnectionAllowlists,
} from '../../src/html/connection-allowlist.js';
import {
  Html,
  HtmlServiceWorkers,
  preloadHtmlScripts,
} from '../../src/html/index.js';
import type { HtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type {
  FetchRequest,
  FetchResponse,
} from '../../src/html/scripts/host.js';
import { FakeWebRTC } from '../fake-webrtc.js';

const h = React.createElement;
afterEach(cleanup);
await preloadHtmlScripts();
const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;
const PATTERNS = 'URLPattern' in globalThis;

const APP = 'https://app.test/';
const OTHER = 'https://other.test/';

nodeTest(
  'the header is a list of strings and `response-origin`, with parameters',
  () => {
    const [list, ...more] = parseConnectionAllowlists(
      String.raw`(response-origin "*://*:*/*\\?*&a=\"b\""); redirects=allow;report-to=e`,
      'https://app.test',
    );
    assert.equal(more.length, 0);
    assert.deepEqual(list, {
      patterns: ['https://app.test', String.raw`*://*:*/*\?*&a="b"`],
      redirects: true,
      webrtc: false,
      reportTo: 'e',
    });
    // handed on as a header, it reads as it did, whatever origin takes it
    assert.deepEqual(
      parseConnectionAllowlists(connectionAllowlistText(list), 'null'),
      [list],
    );
    for (const wrong of ['', 'response-origin', '(a', '(a) b', '(a),', '("a)'])
      assert.deepEqual(parseConnectionAllowlists(wrong, 'x'), [], wrong);
    assert.equal(parseConnectionAllowlists('(), ()', 'x').length, 2);
    // read in one pass, however long
    parseConnectionAllowlists(`(${'a'.repeat(50000)}!!`, 'x');
  },
);

nodeTest(
  'a list lets through what its patterns match, and what connects nowhere',
  () => {
    const [own] = parseConnectionAllowlists(
      '(response-origin)',
      'http://a.test',
    );
    const [none] = parseConnectionAllowlists('()', 'http://a.test');
    assert.equal(connectionAllowed(own, 'http://a.test/x?y#z'), true);
    assert.equal(connectionAllowed(own, 'ws://a.test/x'), true);
    assert.equal(connectionAllowed(own, 'https://a.test/'), false);
    assert.equal(connectionAllowed(own, 'http://www.a.test/'), false);
    assert.equal(connectionAllowed(none, 'http://a.test/'), false);
    for (const url of ['data:,x', 'about:blank', 'blob:http://a.test/1'])
      assert.equal(connectionAllowed(none, url), true, url);
    const [wide] = parseConnectionAllowlists('("*://:sub.a.test:*")', '');
    // refused where the runtime has nothing to read a pattern with
    assert.equal(connectionAllowed(wide, 'https://www.a.test:8/x'), PATTERNS);
    assert.equal(connectionAllowed(wide, 'https://a.test/'), false);
  },
);

/** A page under `headers` running `code`, and what it asked its host for. */
async function page(
  headers: [string, string][],
  code: string,
  more: Partial<HtmlScripts> = {},
): Promise<{ logs: string[]; asked: string[]; sent: FetchRequest[] }> {
  const logs: string[] = [];
  const asked: string[] = [];
  const sent: FetchRequest[] = [];
  await renderX11(
    h(Html, {
      source: `<!doctype html><body><script>(async () => { try { ${code} } catch (e) { console.log('failed ' + e); } console.log('done'); })()</script>`,
      partial: false,
      baseUrl: APP,
      headers,
      scripts: {
        headers,
        log: (_: string, text: string) => void logs.push(text),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          if (request.method === 'POST') sent.push(request);
          else asked.push(request.url);
          const away = request.url.endsWith('/redirect');
          return {
            url: request.url,
            status: away ? 302 : 200,
            statusText: '',
            redirected: false,
            headers: [
              ['access-control-allow-origin', '*'],
              ...(away
                ? [['location', `${APP}there`] as [string, string]]
                : []),
            ],
            body: 'x',
          };
        },
        ...more,
      },
      onResource: (request: { url: string }) => {
        asked.push(request.url);
        return null;
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.includes('done') && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  await act(() => new Promise((r) => setTimeout(r, 30)));
  return { logs, asked, sent };
}

const TRY = `const go = (url) => fetch(url).then(() => 'ok', (e) => e.name);`;

test('a page connects where its response said and nowhere else, whatever asks', async () => {
  const went: string[] = [];
  const { logs, asked } = await page(
    [['Connection-Allowlist', '(response-origin)']],
    `${TRY}
    console.log(await go('/a'), await go('${OTHER}a'), await go('data:,x'));
    const img = new Image();
    img.src = '${OTHER}i.png';
    await new Promise((r) => (img.onerror = r));
    document.head.insertAdjacentHTML('beforeend', '<link rel=" prefetch" href="${OTHER}p"><link rel=stylesheet href="${OTHER}s.css">');
    const frame = document.body.appendChild(document.createElement('iframe'));
    frame.src = '${OTHER}f';
    await new Promise((r) => (frame.onload = r));
    // its own document's, which it inherited the list by
    frame.contentDocument.body.innerHTML = '<link rel=prefetch href="${OTHER}q">';
    const worker = new Worker(URL.createObjectURL(new Blob(["importScripts('${OTHER}w.js')"])));
    await new Promise((r) => (worker.onerror = r));
    console.log(window.open('${OTHER}o') === null);
    location.href = '${OTHER}n';
    location.href = '/n';`,
    {
      navigate: (url) => void went.push(url),
      popups: { unblocked: true, open: () => true },
    } as Partial<HtmlScripts>,
  );
  // and then the worker's error, which it refused its import with
  assert.deepEqual(logs.slice(0, 3), ['ok TypeError ok', 'true', 'done']);
  assert.deepEqual(
    asked.filter((url) => url.startsWith(OTHER)),
    [],
  );
  assert.deepEqual(went, [`${APP}n`]);
});

test('a redirect is refused unless the list allows them, wherever it goes', async () => {
  const code = `${TRY} console.log(await go('/redirect'));`;
  const refused = await page(
    [['Connection-Allowlist', '(response-origin)']],
    code,
  );
  assert.deepEqual(refused.logs, ['TypeError', 'done']);
  const allowed = await page(
    [['Connection-Allowlist', '(response-origin);redirects=allow']],
    code,
  );
  assert.deepEqual(allowed.logs, ['ok', 'done']);
});

test('what is refused, or would be, is reported to the group and to the page', async () => {
  const { logs, sent } = await page(
    [
      ['Connection-Allowlist-Report-Only', '(response-origin);report-to=e'],
      ['Reporting-Endpoints', 'e="/report"'],
    ],
    `${TRY}
    history.replaceState(null, '', '/page#secret');
    const heard = new Promise((r) => new ReportingObserver((all) => r(all)).observe());
    console.log(await go('${OTHER}a?b#c'), await go('/redirect'));
    const [r] = await heard;
    console.log([r.type, r.url, r.body.connection, r.body.disposition, r.body.allowlist].join(' '));`,
  );
  assert.equal(logs[0], 'ok ok');
  assert.equal(
    logs[1],
    `connection-allowlist ${APP}page ${OTHER}a?b report https://app.test`,
  );
  const reports = sent.map((r) => JSON.parse(String(r.body))[0]);
  assert.deepEqual(
    reports.map((r) => [r.type, r.body.connection, r.body.url]),
    [
      ['connection-allowlist', `${OTHER}a?b`, `${APP}page`],
      // a redirect by the URL first asked for, once
      ['connection-allowlist', `${APP}redirect`, `${APP}page`],
    ],
  );
  assert.equal(sent[0].url, `${APP}report`);
});

test("an iframe's `connectionallowlist` is asked of its document, which is shown where it has no wider one or lets itself be held to it", async () => {
  const required: [string, string | undefined][] = [];
  const answer = async (request: FetchRequest): Promise<FetchResponse> => {
    const { searchParams } = new URL(request.url);
    required.push([
      request.url.split('?')[0],
      request.headers.find(
        ([name]) => name === 'Sec-Required-Connection-Allowlist',
      )?.[1],
    ]);
    return {
      url: request.url,
      status: 200,
      statusText: '',
      redirected: false,
      headers: [
        ['content-type', 'text/html'],
        ...[...searchParams].map(([k, v]): [string, string] => [k, v]),
      ],
      body: '<p>shown',
    };
  };
  const { logs, asked } = await page(
    [],
    `const shown = async (list, headers, name = '/f') => {
      const frame = document.createElement('iframe');
      frame.connectionAllowlist = list;
      frame.src = name + '?' + new URLSearchParams(headers);
      const loaded = new Promise((r) => (frame.onload = r));
      document.body.append(frame);
      await loaded;
      try { return !!frame.contentWindow.document.querySelector('p'); } catch (e) { return e.name; }
    };
    const own = '(response-origin)';
    console.log(await shown(own, {}),
      await shown(own, { 'Connection-Allowlist': own }),
      await shown(own, { 'Connection-Allowlist': '(response-origin "${OTHER}")' }),
      await shown(own, { 'Connection-Allowlist': '(response-origin);webrtc=allow' }),
      await shown(own, { 'Allow-Connection-Allowlist-From': 'https://no.test' }),
      await shown(own, { 'Allow-Connection-Allowlist-From': location.origin }),
      await shown('("x")\\nX: y', {}, '/broken'));
    await shown(own, { 'Allow-Connection-Allowlist-From': '*' });
    const held = frames[frames.length - 1].document;
    held.body.innerHTML = '<link rel=prefetch href="${OTHER}q"><link rel=prefetch href="/own">';`,
    { fetch: answer },
  );
  assert.equal(
    logs.find((line) => !line.startsWith('Refused')),
    'SecurityError true SecurityError SecurityError SecurityError true true',
  );
  assert.deepEqual(asked, []);
  const sent = new Map(required);
  assert.equal(sent.get(`${APP}f`), '(response-origin)');
  assert.equal(sent.get(`${APP}broken`), undefined);
  // and what let itself be held to the list connects nowhere else
  assert.equal(sent.has(`${APP}own`), true);
  assert.equal(sent.has(`${OTHER}q`), false);
});

test('a prefetch is held to the list at a redirect, told of by the URL first asked for', async () => {
  const hops: (string | null)[] = [];
  const { sent } = await page(
    [
      ['Connection-Allowlist', '(response-origin);report-to=main'],
      ['Reporting-Endpoints', 'main="/reports"'],
    ],
    `document.head.insertAdjacentHTML('beforeend', '<script type=speculationrules>{"prefetch":[{"urls":["/next"]}]}</scr' + 'ipt>');
    const rules = document.createElement('script');
    rules.type = 'speculationrules';
    rules.textContent = '{"prefetch":[{"urls":["/next"]}]}';
    document.head.append(rules);
    await new Promise((r) => setTimeout(r, 60));`,
    {
      prefetch: (request) => {
        hops.push(request.url, request.nextHop!(`${APP}there`));
        return 1;
      },
    },
  );
  assert.deepEqual(hops, [`${APP}next`, null]);
  const bodies = sent.map((r) => JSON.parse(String(r.body))[0].body);
  assert.deepEqual(
    bodies.map((b) => b.connection),
    [`${APP}next`],
  );
});

test("a function a frame of this realm declares is its window's, and the page keeps its own of that name", async () => {
  const { logs } = await page(
    [],
    `window.eval('function named() { return "page"; } var kept = 1;');
    const frame = document.body.appendChild(document.createElement('iframe'));
    const script = frame.contentDocument.createElement('script');
    script.textContent = 'function named() { return "frame"; } var kept = 2; kept += 1;';
    frame.contentDocument.head.append(script);
    console.log(named(), frame.contentWindow.named(), kept, frame.contentWindow.kept);`,
  );
  assert.equal(logs[0], 'page frame 1 3');
});

test("a service worker's script outside the list is a fetch that failed", async () => {
  const { logs, asked } = await page(
    [['Connection-Allowlist', '()']],
    `await navigator.serviceWorker.register('/sw.js').catch((e) => console.log(e.name));`,
    { serviceWorkers: new HtmlServiceWorkers() },
  );
  assert.deepEqual(logs, ['TypeError', 'done']);
  assert.deepEqual(asked, []);
});

const PEERS = `
  const a = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.test' }] });
  const b = new RTCPeerConnection();
  const states = [];
  a.oniceconnectionstatechange = () => states.push(a.iceConnectionState);
  let candidates = 0;
  a.onicecandidate = (e) => { if (e.candidate && e.candidate.candidate) candidates += 1; };
  a.createDataChannel('x');
  await a.setLocalDescription();
  await b.setRemoteDescription(a.localDescription);
  await b.setLocalDescription();
  await a.setRemoteDescription(b.localDescription);
  for (let i = 0; i < 200 && !states.length; i++) await new Promise((r) => setTimeout(r, 5));
  console.log(states[0], candidates, a.getConfiguration().iceServers.length, await a.addIceCandidate({ candidate: '', sdpMid: '0' }).catch(() => 'no'));`;

test("a peer connection a list or a policy's `webrtc` refuses fails with nothing sent", async () => {
  const cases: [string, string, string][] = [
    ['Connection-Allowlist', '(response-origin)', 'failed 0 0 undefined'],
    ['Content-Security-Policy', "webrtc 'block'", 'failed 0 0 undefined'],
    ['Connection-Allowlist', '();webrtc=allow', 'checking'],
    ['Content-Security-Policy', "webrtc 'allow'", 'checking'],
  ];
  for (const [name, value, expected] of cases) {
    const stack = new FakeWebRTC();
    // handed no candidate, a real stack has nothing to check and stays new
    const connect = stack.connect.bind(stack);
    if (expected.startsWith('failed')) {
      stack.connect = (request, events) =>
        connect(request, {
          ...events,
          transport: (id, state) => {
            if (state.iceState === 'new') events.transport(id, state);
          },
        });
    }
    const { logs } = await page([[name, value]], PEERS, { webRTC: stack });
    assert.ok(logs[0].startsWith(expected), `${name}: ${value}: ${logs}`);
    assert.equal(stack.connections.length, 2);
    await cleanup();
  }
});
