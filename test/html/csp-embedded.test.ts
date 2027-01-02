// `<iframe csp>` (Content Security Policy: Embedded Enforcement,
// `src/html/csp-subsumption.ts`), and what a policy and a dangling attribute
// hold back of a page's own windows and requests.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html, preloadHtmlScripts } from '../../src/html/index.js';
import type { FetchRequest } from '../../src/html/index.js';
import {
  evalMatches,
  matchesSourceList,
  parsePolicyList,
  prefetchAllowed,
  requestMatches,
  writtenUrl,
} from '../../src/html/csp.js';
import {
  allowsCspFrom,
  cspSubsumes,
  requiredCsp,
} from '../../src/html/csp-subsumption.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { h } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;
const APP = 'https://app.example';

interface Answer {
  headers?: [string, string][];
  body?: string;
}

async function page(source: string, answers: Record<string, Answer> = {}) {
  const logs: string[] = [];
  const asked: FetchRequest[] = [];
  await renderX11(
    h(Html, {
      source,
      partial: false,
      baseUrl: `${APP}/`,
      scripts: {
        log: (_level, text) => void logs.push(text),
        fetch: async (request) => {
          asked.push(request);
          const answer = answers[new URL(request.url).pathname] ?? {};
          return {
            url: request.url,
            status: 200,
            statusText: '',
            redirected: false,
            headers: [['content-type', 'text/html'], ...(answer.headers ?? [])],
            body: answer.body ?? '',
          };
        },
      },
    }),
    { backend: 'mock' as const },
  );
  return {
    asked,
    said: async (name: string) => {
      for (const end = Date.now() + 8000; ;) {
        const found = logs.find((l) => l.startsWith(`${name}: `));
        if (found) return found.slice(name.length + 2);
        assert.ok(Date.now() < end, `no ${name}, in:\n${logs.join('\n')}`);
        await act(() => new Promise((r) => setTimeout(r, 5)));
      }
    },
  };
}

nodeTest('a frame sends the policy it requires, and no other', () => {
  const text = "script-src 'unsafe-inline' 127.0.0.1:8000/path?query=string";
  assert.equal(requiredCsp(` ${text} `), text);
  assert.equal(requiredCsp('completely wrong csp'), 'completely wrong csp');
  assert.equal(requiredCsp(undefined), null);
  assert.equal(requiredCsp("script-src 'self', object-src 'none'"), null);
  assert.equal(requiredCsp("script-src 'self'; report-uri /r"), null);
  assert.equal(requiredCsp('i//nvalid http://example.com'), null);
  assert.equal(requiredCsp("img-src 'none'\r\nx: y"), null);
  assert.equal(requiredCsp(`style-src ${'a '.repeat(2050)}`), null);
  assert.equal(allowsCspFrom('*', APP), true);
  assert.equal(allowsCspFrom(APP, APP), true);
  assert.equal(allowsCspFrom('', APP), false);
  assert.equal(allowsCspFrom(null, APP), false);
});

nodeTest(
  'a policy is as strict as another where it lets through no more',
  () => {
    const rows: [string, string, boolean][] = [
      ["img-src 'self'", "img-src 'self'", true],
      ["img-src 'self'", 'img-src *', false],
      ["img-src 'self'", "script-src 'self'", false],
      ['img-src http://*.a.com', 'img-src https://b.a.com/c/', true],
      ['img-src http://a.com/b/', 'img-src http://a.com/', false],
      ['img-src http://a.com:80', 'img-src https://a.com:443', true],
      // several are what all of them let through
      ['img-src a.com', 'img-src a.com b.com, img-src a.com c.com', true],
      ["default-src 'none'", "default-src 'none'", true],
      ["script-src 'unsafe-inline'", "script-src 'nonce-a'", false],
      ["script-src 'nonce-a'", "script-src 'nonce-b'", true],
      ["script-src 'self'", "script-src 'self' 'unsafe-eval'", false],
      [
        "script-src 'strict-dynamic' 'nonce-a'",
        "script-src http: 'strict-dynamic' 'nonce-a'",
        true,
      ],
      ['sandbox allow-scripts', 'sandbox', true],
      ['sandbox', 'sandbox allow-scripts', false],
      ['trusted-types a', 'trusted-types a b', false],
    ];
    for (const [required, returned, want] of rows) {
      const policies = parsePolicyList(returned, 'enforce', 'header');
      assert.equal(
        cspSubsumes(
          required,
          policies.map((policy) => policy.directives),
          APP,
        ),
        want,
        `${required} | ${returned}`,
      );
    }
  },
);

nodeTest(
  "where a redirect led is held to a source's host and not its path",
  () => {
    const list = ['https://a.example/only/'];
    const url = 'https://a.example/else';
    assert.equal(matchesSourceList(list, url, APP), false);
    assert.equal(matchesSourceList(list, url, APP, true), true);
    assert.equal(
      matchesSourceList(list, 'https://b.example/only/', APP, true),
      false,
    );
  },
);

nodeTest(
  "a URL's hash is of the URL as the page wrote it, and leaves hosts no say",
  () => {
    const hash = (algorithm: 'sha256' | 'sha384' | 'sha512', text: string) =>
      createHash(algorithm).update(text).digest('base64');
    const asks = (
      list: string[],
      written: string | undefined,
      more: { parserInserted?: boolean } = {},
    ) =>
      requestMatches(
        list,
        {
          url: `${APP}/a.js`,
          written,
          destination: 'script',
          parserInserted: true,
          ...more,
        },
        `${APP}/a.js`,
        APP,
        hash,
      );
    const named = [`'url-sha256-${hash('sha256', 'a.js')}'`];
    assert.equal(asks(named, 'a.js'), true);
    assert.equal(asks(named, 'a.js#part'), true);
    assert.equal(asks(named, './a.js'), false);
    assert.equal(asks(named, undefined), false);
    assert.equal(asks([...named, "'self'"], './a.js'), false);
    const trusting = [...named, "'strict-dynamic-url'"];
    assert.equal(asks(trusting, './a.js'), false);
    assert.equal(asks(trusting, './a.js', { parserInserted: false }), true);
    const evals = ["'unsafe-eval'", `'eval-sha256-${hash('sha256', '1')}'`];
    assert.equal(evalMatches(evals, false, '1', hash), true);
    assert.equal(evalMatches(evals, false, '2', hash), false);
    assert.equal(evalMatches(["'unsafe-eval'"], false, '2', hash), true);
  },
);

nodeTest("an import's specifier is hashed whole where it is no URL", () => {
  const of = (specifier: string) =>
    writtenUrl({
      url: `${APP}/a.js`,
      destination: 'script',
      written: { specifier },
    });
  assert.equal(of('./a.js#x'), './a.js');
  assert.equal(of('https://a.example/a.js#x'), 'https://a.example/a.js');
  assert.equal(of('lib#x'), 'lib#x');
  assert.equal(of('#x'), '#x');
});

nodeTest(
  'a prefetch is let through by any directive that lets it through',
  () => {
    const asks = (text: string, url = `${APP}/a`) =>
      prefetchAllowed(
        parsePolicyList(text, 'enforce', 'header')[0].directives,
        url,
        APP,
      );
    assert.equal(asks("default-src 'none'"), false);
    assert.equal(asks("default-src 'none'; img-src *"), true);
    assert.equal(asks("default-src 'none'; base-uri *"), false);
    assert.equal(
      asks("default-src 'none'; font-src 'self'", 'https://b.example'),
      false,
    );
    assert.equal(asks("connect-src 'none'"), true);
  },
);

test('a frame with a csp shows what lets it impose the policy or has one as strict, and an error page for the rest', async () => {
  const inner = `<script>parent.postMessage('ran ' + location.pathname, '*')<\/script>
    <script nonce="a">parent.postMessage('nonce ' + location.pathname, '*')<\/script>`;
  const p = await page(
    `<!doctype html><body><script>
      const heard = [];
      addEventListener('message', (e) => heard.push(e.data));
      const frames = ['/allows', '/strict', '/neither'].map((at) => {
        const frame = document.createElement('iframe');
        frame.csp = "script-src 'nonce-a'";
        frame.src = at;
        return frame;
      });
      const loads = frames.map((f) => new Promise((r) => (f.onload = r)));
      document.body.append(...frames);
      Promise.all(loads).then(() => setTimeout(() => {
        console.log('heard: ' + heard.sort().join());
        console.log('reached: ' + frames.map((f) => !!f.contentDocument).join());
        console.log('csp: ' + frames[0].getAttribute('csp'));
      }, 0));
    <\/script>`,
    {
      '/allows': { headers: [['allow-csp-from', '*']], body: inner },
      '/strict': {
        headers: [['content-security-policy', "script-src 'nonce-a'"]],
        body: inner,
      },
      '/neither': { body: inner },
    },
  );
  assert.equal(await p.said('heard'), 'nonce /allows,nonce /strict');
  assert.equal(await p.said('reached'), 'true,true,false');
  assert.equal(await p.said('csp'), "script-src 'nonce-a'");
  assert.deepEqual(
    p.asked.map(
      (request) =>
        request.headers.find(
          ([name]) => name.toLowerCase() === 'sec-required-csp',
        )?.[1],
    ),
    Array(3).fill("script-src 'nonce-a'"),
  );
});

test("a frame's policy holds what its window evaluates, from whichever window it is asked", async () => {
  const p = await page(`<!doctype html><body>
    <iframe srcdoc="<meta http-equiv='Content-Security-Policy' content=&quot;script-src 'unsafe-inline'&quot;>"></iframe>
    <script>
      onload = () => {
        const win = frames[0];
        let threw = 'nothing';
        try { win.eval('1'); } catch (e) { threw = e.name; }
        console.log('eval: ' + threw);
        console.log('timers: ' + [
          win.setTimeout('0', 0),
          setTimeout.call(win, '0', 0),
          setInterval.call(win, '0', 0),
          win.setTimeout.call(window, '0', 0) > 0,
        ].join());
      };
    <\/script>`);
  assert.equal(await p.said('eval'), 'EvalError');
  assert.equal(await p.said('timers'), '0,0,0,true');
});

test('a compression dictionary is asked for once the page has loaded, as what it is, and held to connect-src', async () => {
  const p = await page(`<!doctype html><head>
    <meta http-equiv="content-security-policy" content="connect-src *:*/allowed">
    <link rel="compression-dictionary" href="/allowed">
    <link rel="compression-dictionary" href="/blocked">
    </head><body><script>
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        console.log(new URL(e.name).pathname + ': ' + (e.startTime >= loaded));
      }
    }).observe({ type: 'resource', buffered: true });
    let loaded = Infinity;
    onload = () => { loaded = performance.now(); };
    new ReportingObserver((reports) => {
      for (const { body } of reports) {
        console.log('blocked: ' + body.effectiveDirective + ' ' + body.blockedURL);
      }
    }, { types: ['csp-violation'], buffered: true }).observe();
  <\/script>`);
  assert.equal(await p.said('blocked'), `connect-src ${APP}/blocked`);
  assert.equal(await p.said('/allowed'), 'true');
  assert.deepEqual(
    p.asked.map((r) => [new URL(r.url).pathname, r.destination]),
    [['/allowed', 'compression-dictionary']],
  );
});

test("a frame's document with no script has its images held to its own policies, and tells what they refuse", async () => {
  const p = await page(
    `<!doctype html><body><iframe id="inherits" srcdoc="<!doctype html>"></iframe>
    <iframe id="own" src="/own"></iframe><script>
    const image = (doc, src) => new Promise((resolve) => {
      const img = doc.createElement('img');
      img.onload = img.onerror = (e) => resolve(e.type);
      img.src = src;
      doc.body.append(img);
    });
    onload = async () => {
      for (const frame of document.querySelectorAll('iframe')) {
        const doc = frame.contentDocument;
        const told = new Promise((resolve) => {
          doc.addEventListener('securitypolicyviolation', (e) => resolve(new URL(e.blockedURI).pathname));
        });
        if (frame.id === 'inherits') {
          const meta = doc.createElement('meta');
          meta.httpEquiv = 'content-security-policy';
          meta.content = "img-src 'none'";
          doc.head.append(meta);
        }
        console.log(frame.id + ': ' + await image(doc, '/' + frame.id + '.png') + ' ' + await told);
      }
    };
  <\/script>`,
    {
      '/own': {
        headers: [['content-security-policy', "img-src 'none'"]],
        body: '<!doctype html><body>own',
      },
    },
  );
  assert.equal(await p.said('inherits'), 'error /inherits.png');
  assert.equal(await p.said('own'), 'error /own.png');
});

test('a dangling attribute fetches nothing, and a form its text area was never closed in sends nothing', async () => {
  const p = await page(`<!doctype html><body>
    <script>
      addEventListener('message', (e) => console.log(e.data));
      const img = new Image();
      img.onerror = () => console.log('img: error');
      img.src = '/d?\\n<b';
    <\/script>
    <iframe id="f" srcdoc='<form action="/sent"><input type=submit><textarea name=a>secret<p>'></iframe>
    <script>
      onload = () => {
        const doc = document.getElementById('f').contentDocument;
        const form = doc.querySelector('form');
        form.onsubmit = () => console.log('form: submit');
        form.onerror = () => console.log('form: error');
        doc.querySelector('input').click();
      };
    <\/script>`);
  assert.equal(await p.said('img'), 'error');
  assert.equal(await p.said('form'), 'error');
  assert.equal(p.asked.length, 0);
});
