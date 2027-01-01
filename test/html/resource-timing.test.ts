// Resource Timing 2: the entry a fetch makes (`src/html/resource-timing.ts`)
// and what a page's scripts read of it (`src/html/scripts/resource-timing.ts`).
// WPT's resource-timing/ is the check; these hold the rules a host decides —
// what another origin lets a page see — and the buffer a page reads.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import type { ResourceRequest } from '../../src/html/index.js';
import {
  contentEncodingOf,
  minimizedMimeType,
  navigationFields,
  resourceEntry,
  serverTimingOf,
} from '../../src/html/resource-timing.js';
import { scriptedPage } from './harness.js';
import type { ResourceClock } from '../../src/html/resource-timing.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type {
  FetchRequest,
  FetchResponse,
} from '../../src/html/scripts/host.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const PAGE = 'https://example.test/dir/page.html';
const ORIGIN = 'https://example.test';

/** A fetch of one request: sent at 10, answered at 20, its body in at 30. */
const once = (
  url: string,
  headers: [string, string][] = [],
  status = 200,
): ResourceClock => ({
  start: 5,
  hops: [{ url, sent: 10, answered: 20, status, headers }],
  end: 30,
  bytes: 100,
});

nodeTest(
  'an own-origin fetch shows its timing, its status and its sizes',
  () => {
    const entry = resourceEntry(
      once(`${ORIGIN}/a.js`, [['content-type', 'application/javascript']]),
      {
        name: `${ORIGIN}/a.js`,
        initiatorType: 'script',
        origin: ORIGIN,
        mode: 'no-cors',
      },
    )!;
    assert.equal(entry.startTime, 5);
    assert.equal(entry.fetchStart, 5);
    assert.equal(entry.requestStart, 10);
    assert.equal(entry.responseStart, 20);
    assert.equal(entry.responseEnd, 30);
    assert.equal(entry.duration, 25);
    assert.equal(entry.responseStatus, 200);
    assert.equal(entry.contentType, 'text/javascript');
    assert.equal(entry.decodedBodySize, 100);
    assert.ok(entry.transferSize > 100);
    assert.equal(entry.secureConnectionStart, 5, 'over https, a connection');
    assert.equal(entry.nextHopProtocol, 'http/1.1');
  },
);

nodeTest(
  'another origin with no Timing-Allow-Origin hides the timing, and a no-cors one the response too',
  () => {
    const url = 'https://other.test/a.png';
    const entry = resourceEntry(once(url, [['content-type', 'image/png']]), {
      name: url,
      initiatorType: 'img',
      origin: ORIGIN,
      mode: 'no-cors',
    })!;
    for (const name of [
      'requestStart',
      'responseStart',
      'domainLookupStart',
      'connectStart',
      'secureConnectionStart',
      'transferSize',
      'responseStatus',
      'decodedBodySize',
    ] as const) {
      assert.equal(entry[name], 0, name);
    }
    assert.equal(entry.fetchStart, entry.startTime);
    assert.equal(entry.responseEnd, 30);
    assert.equal(entry.contentType, '');
    assert.equal(entry.nextHopProtocol, '');
  },
);

nodeTest(
  'Timing-Allow-Origin lets the timing be seen, not an opaque response',
  () => {
    const url = 'https://other.test/a.png';
    const entry = resourceEntry(
      once(url, [['timing-allow-origin', ORIGIN]], 404),
      { name: url, initiatorType: 'img', origin: ORIGIN, mode: 'no-cors' },
    )!;
    assert.equal(entry.requestStart, 10);
    assert.ok(entry.transferSize > 0);
    assert.equal(entry.responseStatus, 0, 'an opaque response says no status');
    const cors = resourceEntry(
      once(
        url,
        [
          ['timing-allow-origin', '*'],
          ['access-control-allow-origin', '*'],
        ],
        404,
      ),
      {
        name: url,
        initiatorType: 'fetch',
        origin: ORIGIN,
        mode: 'cors',
      },
    )!;
    assert.equal(cors.responseStatus, 404);
  },
);

nodeTest(
  'a redirect is timed where every hop allows it, and an origin it left asks as null',
  () => {
    const redirected: ResourceClock = {
      start: 5,
      hops: [
        { url: `${ORIGIN}/r`, sent: 6, answered: 8, status: 302, headers: [] },
        {
          url: 'https://other.test/x',
          sent: 9,
          answered: 12,
          status: 302,
          headers: [['timing-allow-origin', ORIGIN]],
        },
        {
          url: `${ORIGIN}/x`,
          sent: 13,
          answered: 15,
          status: 200,
          headers: [['timing-allow-origin', ORIGIN]],
        },
      ],
      end: 20,
      bytes: 1,
    };
    const context = {
      name: `${ORIGIN}/r`,
      initiatorType: 'fetch',
      origin: ORIGIN,
      mode: 'cors' as const,
    };
    assert.equal(resourceEntry(redirected, context)!.redirectStart, 0);
    redirected.hops[2].headers = [['timing-allow-origin', 'null']];
    const allowed = resourceEntry(redirected, context)!;
    assert.equal(allowed.redirectStart, 5);
    assert.equal(allowed.redirectEnd, 12);
    assert.equal(allowed.fetchStart, 13);
    assert.equal(allowed.requestStart, 13);
  },
);

nodeTest('a network error is an entry with nothing of a response', () => {
  const entry = resourceEntry(
    { start: 5, hops: [], end: 9, failed: true },
    {
      name: `${ORIGIN}/x`,
      initiatorType: 'fetch',
      origin: ORIGIN,
      mode: 'cors',
    },
  )!;
  assert.equal(entry.responseStatus, 0);
  assert.equal(entry.responseEnd, 9);
  assert.equal(entry.requestStart, 0);
});

nodeTest('only a fetch over HTTP makes an entry', () => {
  assert.equal(
    resourceEntry(once('data:,x'), {
      name: 'data:,x',
      initiatorType: 'img',
      origin: ORIGIN,
      mode: 'no-cors',
    }),
    null,
  );
});

nodeTest(
  'a navigation entry tells of its own response, and of its redirects only where all are of its origin',
  () => {
    const hop = (url: string, sent: number, status: number) => ({
      url,
      sent,
      answered: sent + 5,
      status,
      headers: [] as [string, string][],
    });
    const clock = (first: string): ResourceClock => ({
      start: 2,
      hops: [hop(first, 3, 302), hop(`${ORIGIN}/page`, 10, 200)],
      end: 20,
      bytes: 50,
    });
    const own = navigationFields(clock(`${ORIGIN}/old`), ORIGIN)!;
    assert.deepEqual(
      [own.redirectCount, own.redirectStart, own.redirectEnd],
      [1, 2, 8],
    );
    assert.deepEqual(
      [own.fetchStart, own.requestStart, own.responseStart, own.responseEnd],
      [10, 10, 15, 20],
    );
    assert.equal(own.nextHopProtocol, 'http/1.1');
    assert.equal(own.encodedBodySize, 50);
    assert.ok(own.transferSize > own.encodedBodySize);
    // one through another origin: its own response all the same, and none
    // of the redirect
    const away = navigationFields(clock('https://other.test/old'), ORIGIN)!;
    assert.deepEqual(
      [away.redirectCount, away.redirectStart, away.redirectEnd],
      [0, 0, 0],
    );
    assert.equal(away.responseStart, 15);
    assert.equal(navigationFields({ start: 1, hops: [] }, ORIGIN), null);
  },
);

nodeTest(
  "an informational response's arrival is the navigation's response start, and the final headers' their own",
  () => {
    const fields = navigationFields(
      {
        start: 2,
        hops: [
          {
            url: `${ORIGIN}/page`,
            sent: 3,
            interimAt: 9,
            answered: 15,
            status: 200,
            headers: [],
          },
        ],
        end: 20,
        bytes: 50,
      },
      ORIGIN,
    )!;
    assert.deepEqual(
      [
        fields.requestStart,
        fields.firstInterimResponseStart,
        fields.responseStart,
        fields.finalResponseHeadersStart,
      ],
      [3, 9, 9, 15],
    );
  },
);

nodeTest('a type is minimized as Fetch has it', () => {
  const of = (value: string) => minimizedMimeType([['content-type', value]]);
  assert.equal(of('application/x-javascript'), 'text/javascript');
  assert.equal(of('application/ld+json'), 'application/json');
  assert.equal(of('text/example+xml; charset=utf-8'), 'application/xml');
  assert.equal(of('image/svg+xml'), 'image/svg+xml');
  assert.equal(of('TEXT/HTML;CHARSET=GBK'), 'text/html');
  assert.equal(of('text/html;x=",";charset=gbk'), 'text/html');
  assert.equal(of('text/plain, */*'), 'text/plain');
  assert.equal(of('image/jpe'), '');
  assert.equal(minimizedMimeType([]), '');
});

nodeTest('a coding is named, or many, or one not known', () => {
  const of = (value: string) =>
    contentEncodingOf([['content-encoding', value]]);
  assert.equal(of('gZip '), 'gzip');
  assert.equal(of('br'), 'br');
  assert.equal(of('gzip, deflate'), 'multiple');
  assert.equal(of('gzip, '), 'multiple');
  assert.equal(of('identity'), '@unknown');
  assert.equal(of(''), '');
  assert.equal(contentEncodingOf([]), '');
});

/** A page whose `fetch` and resources are answered by the test, and what
 *  its scripts log. */
async function hosted(
  body: string,
  answer: (url: string) => FetchResponse,
  /** What the host answers a resource with: nothing where it says none. */
  resource?: (request: ResourceRequest) => unknown,
  /** More of the document's props: the response it came in. */
  more: Record<string, unknown> = {},
) {
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      ...more,
      source: `<!doctype html><html><head></head><body>${body}</body></html>`,
      partial: false,
      baseUrl: PAGE,
      onResource: (request: ResourceRequest) =>
        (resource?.(request) ?? null) as null,
      scripts: {
        log: (level: string, text: string) => void logs.push(text),
        fetch: async (request: FetchRequest) => answer(request.url),
      },
    }),
    { backend: 'mock' },
  );
  return {
    async until(done: (log: string) => boolean): Promise<string> {
      const end = Date.now() + 5000;
      while (!done(logs.join(' ')) && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 10)));
      }
      return logs.join(' ');
    },
  };
}

const ok = (url: string, headers: [string, string][] = []): FetchResponse => ({
  url,
  status: 200,
  statusText: 'OK',
  redirected: false,
  headers,
  body: 'hello',
});

test("what a frame's document fetches is on the frame's own timeline, whether or not it runs a script", async () => {
  // WPT's srcset/avoid-reload-on-resize reads the entries of a frame with
  // no script in it
  const doc = await hosted(
    // a view shown in place of another asks again, which a host's cache would
    // answer: each name once
    '<script>function names(w) { return Array.from(new Set(w.performance.getEntriesByType("resource").map(function (e) {' +
      '  return e.initiatorType + ":" + e.name.split("/").pop(); }))).join(); }' +
      'function look() {' +
      '  var a = names(plain.contentWindow), b = names(run.contentWindow);' +
      '  if (!a || !b) return void setTimeout(look, 20);' +
      '  console.log("plain[" + a + "]run[" + b + "]page[" + names(window) + "]"); }' +
      'onload = look;</script>' +
      `<iframe id="plain" srcdoc="<img src=plain.png>"></iframe>` +
      `<iframe id="run" srcdoc="<script>var here = 1;</script><img src=in.png>"></iframe>`,
    (url) => ok(url),
    (request) => {
      if (request.kind !== 'image') return null;
      const at = performance.now();
      request.timing?.hops.push({
        url: request.url,
        sent: at,
        answered: at,
        status: 200,
        headers: [],
      });
      return null;
    },
  );
  assert.match(
    await doc.until((log) => log.includes('page[')),
    /plain\[img:plain\.png\]run\[img:in\.png\]page\[\]/,
  );
});

test("an Early Hints response's preload is the entry of what the document asks for, by early-hints, and the final response's same link no second one", async () => {
  const asked: string[] = [];
  const doc = await hosted(
    '<script>' +
      "window.onload = function () { var s = document.createElement('script'); s.src = 'hinted.js'; s.onload = function () { setTimeout(function () { console.log('entries:' + performance.getEntriesByType('resource').map(function (e) { return e.initiatorType + ':' + e.name.split('/').pop() }).sort().join(',')) }, 20) }; document.body.appendChild(s) };" +
      '</script>',
    (url) => ok(url),
    (request) => {
      if (request.kind !== 'script') return null;
      asked.push(request.url.split('/').pop()!);
      return { kind: 'script', text: '', url: request.url };
    },
    {
      earlyHints: [
        ['link', '<hinted.js>; rel=preload; as=script'],
        // held to the 103's own policy, which the final response's is not
        ['content-security-policy', "script-src 'self' 'unsafe-inline'"],
        ['link', '<https://other.test/refused.js>; rel=preload; as=script'],
      ],
      headers: [['link', '<hinted.js>; rel=preload; as=script']],
    },
  );
  assert.equal(
    await doc.until((l) => l.includes('entries')),
    'entries:early-hints:hinted.js',
  );
  assert.deepEqual(asked, ['hinted.js']);
});

test('an Early Hints preload with no `as`, or one no destination is, preloads nothing, where it was asked for as a sheet', async () => {
  const asked: string[] = [];
  const doc = await hosted(
    "<script>window.onload = function () { setTimeout(function () { console.log('entries:' + performance.getEntriesByType('resource').length) }, 50) };</script>",
    (url) => ok(url),
    (request) => {
      asked.push(`${request.kind}:${request.url.split('/').pop()}`);
      return null;
    },
    {
      earlyHints: [
        ['link', '<bare.js>; rel=preload'],
        ['link', '<odd.js>; rel=preload; as=invalid'],
      ],
    },
  );
  assert.equal(await doc.until((l) => l.includes('entries')), 'entries:0');
  assert.deepEqual(asked, []);
});

test("a 103's preloads under another embedder policy than the final response's are let go, and a script the page asks for itself is held to the document's policy", async () => {
  const asked: string[] = [];
  const doc = await hosted(
    '<script>' +
      "window.onload = function () { var s = document.createElement('script'); s.src = 'https://other.test/x.js'; s.onload = function () { setTimeout(function () { console.log('entries:' + performance.getEntriesByType('resource').map(function (e) { return e.initiatorType }).join(',')) }, 20) }; document.body.appendChild(s) };" +
      '</script>',
    (url) => ok(url),
    (request) => {
      if (request.kind !== 'script') return null;
      asked.push(`${request.url.split('/').pop()}:${!!request.requireCorp}`);
      return { kind: 'script', text: '', url: request.url };
    },
    {
      earlyHints: [
        ['cross-origin-embedder-policy', 'unsafe-none'],
        ['link', '<https://other.test/x.js>; rel=preload; as=script'],
      ],
      headers: [['cross-origin-embedder-policy', 'require-corp']],
    },
  );
  assert.equal(await doc.until((l) => l.includes('entries')), 'entries:script');
  // asked for once, by the element, under the final response's policy
  assert.deepEqual(asked, ['x.js:true']);
});

test("a page's fetch and XMLHttpRequest are entries a PerformanceObserver hears", async () => {
  const doc = await hosted(
    '<script>' +
      "new PerformanceObserver(function (list) { list.getEntries().forEach(function (e) { console.log(e.initiatorType + ':' + e.name.split('/').pop() + ':' + e.responseStatus + ':' + e.contentType + ':' + (e instanceof PerformanceResourceTiming)) }) }).observe({ type: 'resource' });" +
      "fetch('a.txt').then(function (r) { return r.text() }).then(function () { var x = new XMLHttpRequest(); x.open('GET', 'b.txt'); x.send(); });" +
      '</script>',
    (url) => ok(url, [['content-type', 'text/plain']]),
  );
  assert.equal(
    await doc.until((l) => l.includes('xmlhttprequest')),
    'fetch:a.txt:200:text/plain:true xmlhttprequest:b.txt:200:text/plain:true',
  );
});

test('the buffer holds what its size lets it, and tells the page once it is full', async () => {
  const doc = await hosted(
    '<script>' +
      'performance.setResourceTimingBufferSize(1);' +
      "performance.onresourcetimingbufferfull = function () { console.log('full:' + performance.getEntriesByType('resource').length); performance.setResourceTimingBufferSize(3) };" +
      "Promise.all([fetch('a'), fetch('b')]).then(function () { setTimeout(function () { console.log('after:' + performance.getEntriesByType('resource').length) }, 50) });" +
      '</script>',
    (url) => ok(url),
  );
  assert.equal(await doc.until((l) => l.includes('after')), 'full:1 after:2');
});

test("an image the document asks for is an entry, and another origin's says none of its timing", async () => {
  const doc = await hosted(
    '<script>' +
      "new PerformanceObserver(function (list) { list.getEntries().forEach(function (e) { console.log(e.initiatorType + ':' + e.requestStart + ':' + e.responseStatus) }) }).observe({ type: 'resource' });" +
      "var img = new Image(); img.src = 'https://other.test/x.png'; document.body.appendChild(img);" +
      '</script>',
    (url) => ok(url),
    (request) => {
      // what `HtmlNetwork` would stamp of the fetch
      request.timing?.hops.push({
        url: request.url,
        sent: performance.now(),
        answered: performance.now(),
        status: 200,
        headers: [],
      });
    },
  );
  assert.equal(await doc.until((l) => l.includes('img')), 'img:0:0');
});

test('a response the host answers with no body still settles the fetch, and is timed', async () => {
  // what a service worker's answer may be: a head and nothing else
  const doc = await hosted(
    '<script>' +
      "fetch('empty').then(function (r) { console.log('status:' + r.status + ':' + performance.getEntriesByType('resource').length) }, function (e) { console.log('failed:' + e) });" +
      '</script>',
    (url) =>
      ({
        url,
        status: 204,
        statusText: 'No Content',
        redirected: false,
        headers: [],
      }) as unknown as FetchResponse,
  );
  assert.equal(await doc.until((l) => /status|failed/.test(l)), 'status:204:1');
});

test('what an iframe’s src sends it to is an entry of its container’s document, by its element, and what the frame is sent to by its location none', async () => {
  const html = (url: string): FetchResponse =>
    ok(url, [['content-type', 'text/html']]);
  const doc = await hosted(
    '<script>' +
      "var f = document.createElement('iframe');" +
      "var names = function () { return performance.getEntriesByType('resource').map(function (e) { return e.initiatorType + ':' + e.name.split('/').pop() }).join(',') };" +
      "f.onload = function () { f.onload = function () { f.onload = function () { console.log('entries:' + names()) }; f.contentWindow.location.replace('c.html') }; f.src = 'b.html' };" +
      "f.src = 'a.html'; document.body.appendChild(f);" +
      '</script>',
    html,
  );
  assert.equal(
    await doc.until((l) => l.includes('entries:')),
    'entries:iframe:a.html,iframe:b.html',
  );
});

test('a frame’s document’s navigation entry tells of the fetch that brought it, whoever sent the frame there', async () => {
  const html = (url: string): FetchResponse =>
    ok(url, [['content-type', 'text/html']]);
  const doc = await hosted(
    '<script>' +
      "var f = document.createElement('iframe');" +
      "var nav = function () { var e = f.contentWindow.performance.getEntriesByType('navigation')[0]; return e.name.split('/').pop() + ':' + (e.fetchStart > 0) + ':' + (e.requestStart >= e.fetchStart) + ':' + (e.responseEnd >= e.responseStart && e.responseStart > 0) };" +
      "f.onload = function () { var first = nav(); f.onload = function () { console.log('navs:' + first + ',' + nav()) }; f.contentWindow.location.replace('c.html') };" +
      "f.src = 'a.html'; document.body.appendChild(f);" +
      '</script>',
    html,
  );
  assert.equal(
    await doc.until((l) => l.includes('navs:')),
    'navs:a.html:true:true:true,c.html:true:true:true',
  );
});

test('what a frame’s document asks for is an entry of its own and none of its container’s, and its scripts take what its own preloads fetched', async () => {
  const frame =
    '<link rel=stylesheet href="s.css"><link rel=preload as=script href="p.js">' +
    '<body><img src="i.png"><script src="a.js"></script>' +
    '<script>onload = function () {' +
    "var s = document.createElement('script'); s.src = 'p.js'; s.onload = function look() {" +
    "var of = function (w) { return w.performance.getEntriesByType('resource').map(function (e) { return e.initiatorType + ':' + e.name.split('/').pop() }).sort().join(',') };" +
    "if (of(window).split(',').length < 4 || !of(parent)) return setTimeout(look, 5);" +
    "console.log('own:' + of(window) + ' page:' + of(parent)) }; document.body.append(s) }</script>";
  const asked: string[] = [];
  const doc = await hosted(
    '<iframe src="f.html"></iframe>',
    (url) => ({
      ...ok(url, [
        ['content-type', 'text/html'],
        ['link', '<h.js>;rel=preload;as=script'],
      ]),
      body: frame,
    }),
    ({ url, kind }) => {
      asked.push(url.split('/').pop()!);
      if (kind === 'script') return { kind, text: '' };
      if (kind === 'stylesheet') return { kind, text: '' };
      return null;
    },
  );
  const said = await doc.until((l) => l.includes('page:'));
  assert.equal(
    said.slice(said.indexOf('own:')),
    'own:link:h.js,link:p.js,link:s.css,script:a.js page:iframe:f.html',
  );
  assert.equal(asked.filter((name) => name === 'p.js').length, 1);
});

test('a frame’s document draws what its own blob URL holds, which no host could fetch', async () => {
  const doc = await hosted('<iframe src="f.html"></iframe>', (url) => ({
    ...ok(url, [['content-type', 'text/html']]),
    body:
      '<img id=i><script>' +
      `var url = URL.createObjectURL(new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"/>'], { type: 'image/svg+xml' }));` +
      "i.onload = function () { console.log('drew ' + i.naturalWidth + 'x' + i.naturalHeight) };" +
      "i.onerror = function () { console.log('drew nothing') }; i.src = url;</script>",
  }));
  const said = await doc.until((l) => l.includes('drew'));
  assert.match(said, /drew 30x20/);
});

test('a page’s fetch is an entry of what its network says of it: its first informational response, and the cache that answered it', async () => {
  const doc = await hosted(
    '<script>' +
      "Promise.all(['new', 'interim', 'kept', 'checked'].map(function (name) { return fetch(name).then(function (r) { return r.text() }) })).then(function () { setTimeout(function () {" +
      "console.log('entries:' + performance.getEntriesByType('resource').map(function (e) { return e.name.split('/').pop() + ' ' + (e.firstInterimResponseStart > 0 && e.responseStart === e.firstInterimResponseStart) + ' ' + (e.deliveryType || '-') + ' ' + (e.transferSize > 0) }).sort().join(',')) }, 20) });" +
      '</script>',
    (url) => ({
      ...ok(url),
      ...(url.endsWith('interim') && { interimAt: performance.now() }),
      ...(url.endsWith('kept') && { cached: 'disk' as const }),
      ...(url.endsWith('checked') && { cached: 'revalidated' as const }),
    }),
  );
  assert.equal(
    await doc.until((l) => l.includes('entries:')),
    'entries:checked false cache true,interim true - true,kept false cache false,new false - true',
  );
});

test('a frame sent to what is saved and not shown, an attachment or a type of no document, is a download, and makes no entry and hears no load', async () => {
  // WPT's iframe-with-download
  const saved: string[] = [];
  const doc = await hosted(
    '<script>' +
      "['page.html', 'file.bin', 'notes.txt'].forEach(function (name) {" +
      "  var f = document.createElement('iframe'); f.src = name;" +
      "  f.onload = function () { console.log('loaded:' + name) };" +
      '  document.body.appendChild(f); });' +
      "setInterval(function () { console.log('entries:' + performance.getEntriesByType('resource').map(function (e) { return e.name.split('/').pop() }).join()) }, 20);" +
      '</script>',
    (url) => ({
      ...ok(
        url,
        url.endsWith('.bin')
          ? [['content-type', 'application/octet-stream']]
          : url.endsWith('.txt')
            ? [
                ['content-type', 'text/plain'],
                ['content-disposition', 'attachment; filename="notes.txt"'],
              ]
            : [['content-type', 'text/html']],
      ),
      body: '12312313',
    }),
    undefined,
    {
      onDownload: (request: { url: string }) =>
        void saved.push(request.url.split('/').pop()!),
    },
  );
  // both saved and the page's own in, and the page has looked a few times more
  const looks = (l: string) => l.split('entries:').length;
  let from = 0;
  const said = await doc.until((l) => {
    if (!l.includes('loaded:') || saved.length < 2) return false;
    from ||= looks(l);
    return looks(l) > from + 3;
  });
  assert.deepEqual(saved.sort(), ['file.bin', 'notes.txt']);
  assert.deepEqual(said.match(/loaded:\S+/g), ['loaded:page.html']);
  assert.equal(said.split(' ').pop(), 'entries:page.html');
});

test('a frame taken out while its document is on its way holds its container’s load no more', async () => {
  const doc = await hosted(
    '<iframe id=f src="never.html"></iframe>' +
      '<script>' +
      "addEventListener('load', function () { console.log('loaded') });" +
      "setTimeout(function () { document.getElementById('f').remove() }, 0);" +
      '</script>',
    (url) =>
      url.endsWith('never.html')
        ? (new Promise(() => {}) as unknown as FetchResponse)
        : ok(url),
  );
  assert.equal(await doc.until((l) => l.includes('loaded')), 'loaded');
});

test('a preload as=fetch or as=track is an entry the link is the initiator of, and one as=video none', async () => {
  const doc = await hosted(
    '<script>' +
      "var loads = ['video', 'fetch', 'track'].map(function (as) { var l = document.createElement('link'); l.rel = 'preload'; l.as = as; l.href = as + '.txt'; document.head.append(l); return new Promise(function (go) { l.onload = go }) });" +
      // the video's is told nothing, and comes no later than the others
      "Promise.all(loads.slice(1)).then(function () { console.log('entries:' + performance.getEntriesByType('resource').map(function (e) { return e.initiatorType + ':' + e.name.split('/').pop() }).sort().join(',')) });" +
      '</script>',
    (url) => ok(url, [['content-type', 'text/plain']]),
  );
  assert.equal(
    await doc.until((l) => l.includes('entries')),
    'entries:link:fetch.txt,link:track.txt',
  );
});

test('a page’s fetch of what a preload as=fetch preloaded takes its response: one request, one entry, and a fetch of another key its own', async () => {
  const sent: string[] = [];
  const doc = await hosted(
    '<script>' +
      "function preload(href, cors) { var l = document.createElement('link'); l.rel = 'preload'; l.as = 'fetch'; l.href = href; if (cors) l.crossOrigin = cors; document.head.append(l); return new Promise(function (go) { l.onload = go }) }" +
      // one with `crossorigin` is a CORS request, which a `fetch()` of its
      // mode takes; one with none is `no-cors` with credentials, which only
      // such a `fetch()` takes
      "Promise.all([preload('p.txt', 'anonymous'), preload('n.txt')]).then(function () { return fetch('p.txt') }).then(function (r) { return r.text() }).then(function (text) {" +
      "  return fetch('p.txt').then(function () { return fetch('p.txt', { mode: 'no-cors' }) })" +
      "    .then(function () { return fetch('n.txt') }).then(function () { return fetch('n.txt', { mode: 'no-cors', credentials: 'include' }) }).then(function () {" +
      "    console.log('got:' + text + ':' + performance.getEntriesByType('resource').map(function (e) { return e.initiatorType + ':' + e.name.split('/').pop() }).join(','))" +
      '  }) });' +
      '</script>',
    (url) => {
      sent.push(url.split('/').pop()!);
      return ok(url, [['content-type', 'text/plain']]);
    },
  );
  // the second fetch of p.txt is its own, as are one of it in another mode
  // and a CORS fetch of n.txt; the no-cors one of n.txt takes its preload
  assert.equal(
    await doc.until((l) => l.includes('got:')),
    'got:hello:link:p.txt,link:n.txt,fetch:p.txt,fetch:p.txt,fetch:n.txt',
  );
  assert.deepEqual(sent.sort(), ['n.txt', 'n.txt', 'p.txt', 'p.txt', 'p.txt']);
});

test('a preload as=fetch with no crossorigin of another origin is a no-cors request, answered opaque, which a no-cors fetch takes', async () => {
  const sent: string[] = [];
  const doc = await hosted(
    '<script>' +
      "var l = document.createElement('link'); l.rel = 'preload'; l.as = 'fetch'; l.href = 'https://other.test/o.txt'; document.head.append(l);" +
      "l.onerror = function () { console.log('got:error') };" +
      "l.onload = function () { fetch('https://other.test/o.txt', { mode: 'no-cors', credentials: 'include' }).then(function (r) { return r.text().then(function (t) {" +
      "  console.log('got:' + r.type + ':' + JSON.stringify(t) + ':' + performance.getEntriesByType('resource').length) }) }) };" +
      '</script>',
    (url) => {
      sent.push(url);
      return ok(url);
    },
  );
  assert.equal(await doc.until((l) => l.includes('got:')), 'got:opaque:"":1');
  assert.deepEqual(sent, ['https://other.test/o.txt']);
});

/** A page whose scripts and fonts the test answers, counting each URL's
 *  requests: a script's text, a font's bytes, or nothing for a URL the
 *  test refuses, as a host answers a 404. */
async function preloading(body: string, refused: string[] = []) {
  const asked: string[] = [];
  const doc = await hosted(
    body,
    (url) => ok(url),
    (request) => {
      if (request.kind !== 'script' && request.kind !== 'font') return null;
      const name = request.url.split('/').pop()!;
      asked.push(name);
      if (refused.includes(name)) return null;
      return request.kind === 'script'
        ? { kind: 'script', text: SCRIPT }
        : { kind: 'font', bytes: new Uint8Array(4) };
    },
  );
  return { doc, asked };
}

const SCRIPT = "console.log('ran')";
const SCRIPT_SRI = `sha256-${createHash('sha256').update(SCRIPT).digest('base64')}`;
const PRELOAD =
  "function preload(href, as, attrs) { var l = document.createElement('link'); l.rel = 'preload'; l.as = as; l.href = href; Object.assign(l, attrs || {}); document.head.append(l); return new Promise(function (go) { l.onload = function () { go('load') }; l.onerror = function () { go('error') } }) }" +
  "function run(src, attrs) { var s = document.createElement('script'); s.src = src; Object.assign(s, attrs || {}); document.body.append(s); return new Promise(function (go) { s.onload = function () { go('load') }; s.onerror = function () { go('error') } }) }";

test('a script a preload preloaded is taken by the script of its key: one request, where a script naming another integrity asks again', async () => {
  const { doc, asked } = await preloading(
    '<script>' +
      PRELOAD +
      "Promise.all([preload('a.js', 'script'), preload('b.js', 'script')])" +
      // a.js is taken whole; b.js's script names integrity its preload did
      // not, and is a request of its own (HTML 4.6.7.12)
      `.then(function () { return run('a.js') }).then(function () { return run('b.js', { integrity: '${SCRIPT_SRI}' }) })` +
      ".then(function (outcome) { console.log('done:' + outcome) });" +
      '</script>',
  );
  assert.equal(
    await doc.until((l) => l.includes('done:')),
    'ran ran done:load',
  );
  assert.deepEqual(asked.sort(), ['a.js', 'b.js', 'b.js']);
});

test('a font preload is taken by a face only where its crossorigin makes it the CORS request a font is', async () => {
  const { doc, asked } = await preloading(
    '<script>' +
      PRELOAD +
      "Promise.all([preload('c.ttf', 'font', { crossOrigin: 'anonymous' }), preload('n.ttf', 'font'), preload('u.ttf', 'font', { crossOrigin: 'use-credentials' })])" +
      ".then(function () { return Promise.all(['c', 'n', 'u'].map(function (f) { return new FontFace(f, 'url(' + f + '.ttf)').load().catch(function () {}) })) })" +
      ".then(function () { console.log('done') });" +
      '</script>',
  );
  await doc.until((l) => l.includes('done'));
  // a font is `anonymous` CORS (CSS Fonts 4, 4.8.2): a preload with no
  // `crossorigin` is `no-cors`, and one `use-credentials` sends cookies
  assert.deepEqual(asked.sort(), ['c.ttf', 'n.ttf', 'n.ttf', 'u.ttf', 'u.ttf']);
});

test('a preload that fails, or fails its integrity, is a network error to what takes it, which asks for nothing', async () => {
  const { doc, asked } = await preloading(
    '<script>' +
      PRELOAD +
      "Promise.all([preload('w.js', 'script', { integrity: 'sha256-wrongwrongwrongwrongwrongwrongwrongvalue=' }), preload('gone.js', 'script'), preload('r.js', 'script', { integrity: '" +
      SCRIPT_SRI +
      "' })])" +
      ".then(function (preloads) { return Promise.all([run('w.js'), run('gone.js'), run('r.js', { integrity: '" +
      SCRIPT_SRI +
      "' })]).then(function (runs) { console.log('done:' + preloads + ':' + runs) }) });" +
      '</script>',
    ['gone.js'],
  );
  // the one whose integrity holds runs, from its preload
  assert.equal(
    await doc.until((l) => l.includes('done:')),
    'Failed to load the script https://example.test/dir/w.js. Failed to load the script https://example.test/dir/gone.js. ran done:error,error,load:error,error,load',
  );
  assert.deepEqual(asked.sort(), ['gone.js', 'r.js', 'w.js']);
});

test('a buffer size set in the full event lets no waiting entry in until the event is over', async () => {
  const doc = await hosted(
    '<script>' +
      'performance.setResourceTimingBufferSize(1);' +
      // what is in the secondary buffer is copied once the event is
      // dispatched (Resource Timing 2, 4.4), not by the setter inside it
      "performance.onresourcetimingbufferfull = function () { performance.setResourceTimingBufferSize(3); console.log('inside:' + performance.getEntriesByType('resource').length) };" +
      "Promise.all([fetch('a'), fetch('b')]).then(function () { setTimeout(function () { console.log('after:' + performance.getEntriesByType('resource').length) }, 50) });" +
      '</script>',
    (url) => ok(url),
  );
  assert.equal(await doc.until((l) => l.includes('after')), 'inside:1 after:2');
});

test('an entry of a worker’s is on the clock its performance.now() reads, which starts as the worker is made and not as its thread did', async () => {
  const doc = await hosted(
    '<script>' +
      "new Worker('w.js').onmessage = function (e) { console.log('worker:' + e.data) };" +
      '</script>',
    (url) =>
      url.endsWith('/w.js')
        ? {
            ...ok(url, [['content-type', 'text/javascript']]),
            body:
              "var before = performance.now(); importScripts('i.js');" +
              "var one = performance.getEntriesByType('resource')[0];" +
              'postMessage([one.startTime >= before, one.responseEnd >= one.startTime,' +
              ' one.responseEnd <= performance.now() + 1].join())',
          }
        : { ...ok(url, [['content-type', 'text/javascript']]), body: '' },
  );
  assert.equal(
    await doc.until((l) => l.includes('worker:')),
    'worker:true,true,true',
  );
});

test('a dedicated worker’s own script is an entry of the document that made it, and what it imports an entry of its own', async () => {
  const doc = await hosted(
    '<script>' +
      "new Worker('w.js').onmessage = function (e) { console.log('worker:' + e.data + ' page:' + performance.getEntriesByType('resource').map(function (e) { return e.initiatorType + ':' + e.name.split('/').pop() }).join(',')) };" +
      '</script>',
    (url) =>
      url.endsWith('/w.js')
        ? {
            ...ok(url, [['content-type', 'text/javascript']]),
            body: "importScripts('i.js'); postMessage(performance.getEntriesByType('resource').map(function (e) { return e.initiatorType + ':' + e.name.split('/').pop() }).join(','))",
          }
        : { ...ok(url, [['content-type', 'text/javascript']]), body: '' },
  );
  assert.equal(
    await doc.until((l) => l.includes('worker:')),
    'worker:other:i.js page:other:w.js',
  );
});

test('an entry says what asked for it: the document, the script that called or set the timer, and a library it calls for none', async () => {
  const doc = await hosted(
    `<script src="lib.js"></script><script src="own.js"></script>
     <script>
       get('by-document');
       Promise.resolve().then(function () { get('by-promise'); });
       setTimeout(fromTimer, 0);
       requestAnimationFrame(function () { get('by-frame'); });
       var img = new Image(); img.src = 'by-document.png';
       setTimeout(function look() {
         var all = performance.getEntriesByType('resource').map(function (e) { return e.name.split('/').pop() + '<' + e.initiatorUrl.split('/').pop(); });
         if (all.length < 9) return void setTimeout(look, 10);
         console.log('by:' + all.sort().join(' '));
       }, 50);
     </script><img src="own.png">`,
    (url) => ok(url),
    (request) => {
      const at = performance.now();
      request.timing?.hops.push({
        url: request.url,
        sent: at,
        answered: at,
        status: 200,
        headers: [],
      });
      if (request.kind !== 'script') return null;
      return {
        kind: 'script',
        text: request.url.endsWith('lib.js')
          ? "function get(name) { fetch(name); } function fromTimer() { fetch('by-timer'); }"
          : "fetch('by-script'); setTimeout(function () { get('by-script-timer'); });",
      };
    },
  );
  assert.equal(
    await doc.until((l) => l.includes('by:')),
    'by:by-document.png<page.html by-document<page.html by-frame<page.html by-promise<page.html by-script-timer<own.js by-script<own.js by-timer<page.html lib.js<page.html own.js<page.html own.png<page.html',
  );
});

nodeTest('a response CORS keeps from the page says nothing of itself', () => {
  const url = 'https://other.test/a.woff';
  const of = (headers: [string, string][]) =>
    resourceEntry(once(url, headers, 404), {
      name: url,
      initiatorType: 'css',
      origin: ORIGIN,
      mode: 'cors',
    })!.responseStatus;
  assert.equal(of([['timing-allow-origin', '*']]), 0);
  assert.equal(of([['access-control-allow-origin', '*']]), 404);
  assert.equal(of([['access-control-allow-origin', ORIGIN]]), 404);
});

nodeTest('a cache is named only where the timing is told', () => {
  const url = 'https://other.test/a.js';
  const of = (headers: [string, string][]) =>
    resourceEntry(
      { ...once(url, headers), cache: 'memory' },
      { name: url, initiatorType: 'script', origin: ORIGIN, mode: 'no-cors' },
    )!.deliveryType;
  assert.equal(of([['x-a', 'b']]), '');
  assert.equal(of([['timing-allow-origin', '*']]), 'cache');
});

nodeTest('Server-Timing is read a character at a time', () => {
  const of = (value: string) =>
    serverTimingOf([['server-timing', value]]).map((m) =>
      [m.name, m.duration, m.description].join('|'),
    );
  assert.deepEqual(of('a;desc="x;,=\\"y";dur=1.5'), ['a|1.5|x;,="y']);
  // a backslash is no token, and a string that does not end no value
  assert.deepEqual(of('a;desc=\\, b;desc="no end'), ['a|0|', 'b|0|']);
  // what stands after a value or a name goes, to the next of its parts
  assert.deepEqual(of('a;desc=d1 d2;dur=2;dur=3'), ['a|2|d1']);
  assert.deepEqual(of('a==  ""x, b'), ['a|0|', 'b|0|']);
});

test('the resource timing interfaces are Web IDL’s', async () => {
  const page = await scriptedPage(
    '<script>' +
      'const R = PerformanceResourceTiming, P = Performance.prototype;' +
      'const keys = (p) => { const out = []; for (const k in p) out.push(k); return out };' +
      'const bad = (f) => { try { f(); return "none" } catch (e) { return e.name } };' +
      'console.log("idl", R.length, PerformanceServerTiming.length,' +
      ' keys(R.prototype).includes("toJSON"), keys(P).includes("onresourcetimingbufferfull"),' +
      ' bad(() => P.clearResourceTimings.call(null)), bad(() => P.setResourceTimingBufferSize.call({}, 1)),' +
      ' bad(() => performance.clearResourceTimings()))</script>',
  );
  assert.match(
    await page.until('idl'),
    /idl 0 0 true true TypeError TypeError none/,
  );
});
