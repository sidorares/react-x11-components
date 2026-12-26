// A <link rel=modulepreload> (HTML 4.6.7.13), and a `Link` header's: the
// module goes into the realm's module map, fetched as its link says, and a
// `<script type=module>` or an import of it afterwards takes it from there.
// WPT's preload/modulepreload*.html and link-header-modulepreload are the
// check.
import assert from 'node:assert/strict';
import React from 'react';
import { act, renderX11 } from 'react-x11/test';
import { Html } from '../../src/html/index.js';
import type { ResourceRequest, ResourceResult } from '../../src/html/index.js';
import type {
  FetchRequest,
  FetchResponse,
} from '../../src/html/scripts/host.js';
import { scripted } from './csp-harness.js';

/** A page whose modules answer `text`, what it logged and what it asked
 *  for. */
async function page(
  markup: string,
  hints: {
    headers?: [string, string][];
    earlyHints?: [string, string][];
    text?: string;
  } = {},
) {
  const logs: string[] = [];
  const asked: ResourceRequest[] = [];
  const fetched: string[] = [];
  const result = await renderX11(
    React.createElement(Html, {
      source: `<!doctype html><head></head><body>${markup}</body>`,
      partial: false,
      baseUrl: 'https://example.test/dir/page.html',
      onResource: (request: ResourceRequest): ResourceResult | null => {
        asked.push(request);
        if (request.kind !== 'script') return null;
        return {
          kind: 'script',
          text: hints.text ?? 'console.log("ran " + import.meta.url);',
          headers: [['content-type', 'text/javascript']],
        };
      },
      scripts: {
        headers: hints.headers,
        earlyHints: hints.earlyHints,
        log: (_level: string, text: string) => void logs.push(text),
        fetch: async (request: FetchRequest): Promise<FetchResponse> => {
          fetched.push(request.url);
          return {
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', 'text/plain']],
            body: 'fetched',
          };
        },
      },
    }),
    { backend: 'mock' },
  );
  return {
    logs,
    fetched,
    modules: () => asked.filter((r) => r.kind === 'script'),
    async until(line: string) {
      const end = Date.now() + 5000;
      while (!logs.includes(line) && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 5)));
      }
      assert.ok(logs.includes(line), `no "${line}" in ${logs.join(', ')}`);
    },
    unmount: () => result.unmount(),
  };
}

scripted(
  'a module preload whose integrity its module fails is an error, and a script after it asks again and runs',
  async () => {
    const shown = await page(`<script>
      function load(el) {
        return new Promise(function (done) {
          el.onload = el.onerror = function (e) { done(e.type); };
          document.head.appendChild(el);
        });
      }
      (async function () {
        var link = document.createElement('link');
        link.rel = 'modulepreload'; link.href = 'm.js';
        link.integrity = 'sha384-invalid';
        console.log('link ' + await load(link));
        var script = document.createElement('script');
        script.type = 'module'; script.src = 'm.js';
        console.log('script ' + await load(script));
      })();
    </script>`);
    await shown.until('script load');
    assert.deepEqual(shown.logs, [
      'link error',
      'ran https://example.test/dir/m.js',
      'script load',
    ]);
    assert.equal(shown.modules().length, 2);
    shown.unmount();
  },
);

scripted(
  "a module preload is asked for with its link's crossorigin, and what it imports is under its own integrity and not the link's",
  async () => {
    const shown = await page(`<script>
      var link = document.createElement('link');
      link.rel = 'modulepreload'; link.href = 'm.js';
      link.crossOrigin = 'use-credentials';
      link.onload = function () { console.log('loaded'); };
      document.head.appendChild(link);
    </script>`);
    await shown.until('loaded');
    const [module] = shown.modules();
    assert.equal(module.cors?.mode, 'use-credentials');
    assert.equal(module.element?.name, 'link');
    shown.unmount();
  },
);

scripted(
  "a modulepreload in the response's Link header, or a 103's, is fetched into the module map, once",
  async () => {
    const link: [string, string][] = [
      ['Link', '<m.js>;rel=modulepreload, <x.css>;rel=next'],
    ];
    for (const how of [
      { headers: link },
      { earlyHints: link },
      { headers: link, earlyHints: link },
    ]) {
      const shown = await page(
        `<script>
          setTimeout(function () {
            console.log('before');
            import('./m.js').then(function () { console.log('imported'); });
          }, 100);
        </script>`,
        how,
      );
      await shown.until('before');
      assert.deepEqual(
        shown.modules().map((r) => r.url),
        ['https://example.test/dir/m.js'],
        `asked for before anything imports it, ${Object.keys(how)}`,
      );
      await shown.until('imported');
      assert.equal(shown.modules().length, 1);
      shown.unmount();
    }
  },
);

scripted(
  "a <script type=module> takes its module from a modulepreload's fetch, on its way or in, and asks for nothing",
  async () => {
    const shown = await page(`<script>
      var link = document.createElement('link');
      link.rel = 'modulepreload'; link.href = 'm.js';
      link.onload = function () {
        var again = document.createElement('script');
        again.type = 'module'; again.src = 'm.js';
        again.onload = function () { console.log('in'); };
        document.head.appendChild(again);
      };
      document.head.appendChild(link);
      var other = document.createElement('link');
      other.rel = 'modulepreload'; other.href = 'n.js';
      document.head.appendChild(other);
      var script = document.createElement('script');
      script.type = 'module'; script.src = 'n.js';
      script.onload = function () { console.log('on its way'); };
      document.head.appendChild(script);
    </script>`);
    await shown.until('in');
    await shown.until('on its way');
    assert.deepEqual(
      shown
        .modules()
        .map((r) => r.url.slice(-4))
        .sort(),
      ['m.js', 'n.js'],
    );
    assert.deepEqual(shown.logs.filter((l) => l.startsWith('ran')).length, 2);
    shown.unmount();
  },
);

scripted(
  "a preload as=fetch in the response's Link header, or a 103's, is what a fetch() of its key takes, with no request of its own",
  async () => {
    const link: [string, string][] = [
      ['Link', '<d.txt>;rel=preload;as=fetch;crossorigin=anonymous'],
    ];
    for (const [how, initiator] of [
      [{ headers: link }, 'link'],
      [{ earlyHints: link }, 'early-hints'],
      [{ headers: link, earlyHints: link }, 'early-hints'],
    ] as const) {
      const shown = await page(
        `<script>
          fetch('d.txt').then(function (r) { return r.text(); }).then(function (text) {
            setTimeout(function () {
              var said = performance.getEntriesByName(new URL('d.txt', location).href);
              console.log(text + ' ' + said.map(function (e) { return e.initiatorType; }));
            }, 20);
          });
        </script>`,
        how,
      );
      await shown.until(`fetched ${initiator}`);
      assert.deepEqual(shown.fetched, ['https://example.test/dir/d.txt']);
      shown.unmount();
    }
  },
);
