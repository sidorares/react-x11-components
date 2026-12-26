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
            setTimeout(function () {
              import('./m.js').then(function () { console.log('imported'); });
            }, 400);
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
