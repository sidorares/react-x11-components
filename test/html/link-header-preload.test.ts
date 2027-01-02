// The preloads a response's `Link` header, or an Early Hints one's, names
// that are the realm's to fetch and keep: a `modulepreload`, and a preload
// `as=fetch` or `as=track`. WPT's preload/link-header-modulepreload and
// loading/early-hints are the check.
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
  let go!: () => void;
  const gone = new Promise<void>((done) => (go = done));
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
          // held until the test says so
          if (request.url.endsWith('/go')) await gone;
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
    go,
    async until(line: string | (() => boolean)) {
      const met = () =>
        typeof line === 'string' ? logs.includes(line) : line();
      const end = Date.now() + 20_000;
      while (!met() && Date.now() < end) {
        await act(() => new Promise((r) => setTimeout(r, 5)));
      }
      assert.ok(met(), `no "${line}" in ${logs.join(', ')}`);
    },
    unmount: () => result.unmount(),
  };
}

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
          fetch('go').then(function () {
            import('./m.js').then(function () { console.log('imported'); });
          });
        </script>`,
        how,
      );
      await shown.until(() => shown.modules().length > 0);
      assert.deepEqual(
        shown.modules().map((r) => r.url),
        ['https://example.test/dir/m.js'],
        `asked for before anything imports it, ${Object.keys(how)}`,
      );
      shown.go();
      await shown.until('imported');
      assert.equal(shown.modules().length, 1);
      shown.unmount();
    }
  },
);

scripted(
  "a prefetch in the response's Link header is made once, and one a 103 names is not",
  async () => {
    const link = (url: string): [string, string][] => [
      ['Link', `<${url}>;rel=prefetch;as=document`],
    ];
    const shown = await page(
      `<script>fetch('last').then(() => console.log('done'));</script>`,
      { headers: link('next.html'), earlyHints: link('early.html') },
    );
    await shown.until('done');
    await shown.until(() =>
      shown.fetched.includes('https://example.test/dir/next.html'),
    );
    assert.deepEqual(shown.fetched.slice().sort(), [
      'https://example.test/dir/last',
      'https://example.test/dir/next.html',
    ]);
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
            (function look() {
              var said = performance.getEntriesByName(new URL('d.txt', location).href);
              if (!said.length) return setTimeout(look, 5);
              console.log(text + ' ' + said.map(function (e) { return e.initiatorType; }));
            })();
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
