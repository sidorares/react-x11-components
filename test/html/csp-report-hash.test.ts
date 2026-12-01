// A script's hash reported where a policy asks (CSP 3, "potentially report
// hash"), the integrity check it stands beside (SRI), and the navigation
// entry's `Server-Timing` that WPT's tests of both read their ids from.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';
import { Html } from '../../src/html/index.js';
import { integrityMatches } from '../../src/html/scripts/integrity.js';
import type { FetchRequest } from '../../src/html/scripts/host.js';
import type { ResourceRequest } from '../../src/html/resources.js';
import { PAGE_URL, scripted } from './csp-harness.js';

afterEach(cleanup);

const BODY = 'window.ran = (window.ran || 0) + 1;';
const hash = (algorithm: string) =>
  createHash(algorithm).update(BODY, 'utf8').digest('base64');

test('integrity holds where the strongest hash it names matches, of a response that may be checked', () => {
  const s256 = `sha256-${hash('sha256')}`;
  const s512 = `sha512-${hash('sha512')}`;
  assert.equal(integrityMatches(s256, BODY, true), true);
  assert.equal(integrityMatches('sha256-wrong', BODY, true), false);
  // the strongest decides: a right sha256 beside a wrong sha512 fails
  assert.equal(integrityMatches(`${s256} sha512-wrong`, BODY, true), false);
  assert.equal(integrityMatches(`sha256-wrong ${s512}`, BODY, true), true);
  // options are read as nothing, and a hash it does not know as no metadata
  assert.equal(integrityMatches(`${s256}?opt`, BODY, true), true);
  assert.equal(integrityMatches('md5-abc', BODY, true), true);
  assert.equal(integrityMatches('', BODY, false), true);
  // another origin's response with no CORS cannot be checked
  assert.equal(integrityMatches(s256, BODY, false), false);
  // bytes are hashed as they are, and padding left off still matches
  assert.equal(
    integrityMatches(s512, new TextEncoder().encode(BODY), true),
    true,
  );
  assert.equal(integrityMatches(s512.replace(/=+$/, ''), BODY, true), true);
});

/** A page whose scripts come from `onResource`, its reports and logs. */
async function page(head: string, headers: [string, string][]) {
  const logs: string[] = [];
  const sent: FetchRequest[] = [];
  const result = await renderX11(
    React.createElement(Html, {
      source: `<!doctype html><html><head>${head}</head><body></body></html>`,
      partial: false,
      baseUrl: PAGE_URL,
      onResource: (request: ResourceRequest) =>
        request.kind === 'script'
          ? {
              kind: 'script' as const,
              text: BODY,
              url: request.url,
              headers: [['access-control-allow-origin', '*']] as [
                string,
                string,
              ][],
            }
          : null,
      scripts: {
        headers,
        log: (level: string, text: string) =>
          void logs.push(`${level}: ${text}`),
        fetch: async (request: FetchRequest) => {
          sent.push(request);
          return {
            url: request.url,
            status: 204,
            statusText: 'No Content',
            redirected: false,
            headers: [],
            body: '',
          };
        },
      },
    }),
    { backend: 'mock' },
  );
  const until = async (done: () => boolean) => {
    const end = Date.now() + 5000;
    while (!done() && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
  };
  return { logs, sent, until, unmount: () => result.unmount() };
}

scripted(
  "a script a policy asks the hash of is reported to its report-to group, by the strongest it names, and one of another origin's with no CORS by no hash",
  async () => {
    const p = await page(
      '<script src="https://example.test/a.js"></script>' +
        '<script src="https://other.test/b.js"></script>' +
        '<script src="https://other.test/c.js" crossorigin></script>',
      [
        ['reporting-endpoints', 'e="https://example.test/report"'],
        [
          'content-security-policy',
          "script-src * 'unsafe-inline' 'report-sha256' 'report-sha384'; report-to e",
        ],
      ],
    );
    await p.until(() => p.sent.length >= 3);
    const reports = p.sent
      .filter((r) => r.url === 'https://example.test/report')
      .map((r) => JSON.parse(String(r.body))[0]);
    const of = (url: string) =>
      reports.find((r) => r.body.subresourceURL === url);
    assert.equal(reports.length, 3);
    assert.equal(reports[0].type, 'csp-hash');
    assert.deepEqual(of('https://example.test/a.js').body, {
      documentURL: PAGE_URL,
      subresourceURL: 'https://example.test/a.js',
      hash: `sha384-${hash('sha384')}`,
      destination: 'script',
      type: 'subresource',
    });
    assert.equal(of('https://other.test/b.js').body.hash, '');
    assert.equal(
      of('https://other.test/c.js').body.hash,
      `sha384-${hash('sha384')}`,
    );
    p.unmount();
  },
);

scripted(
  'a script whose integrity does not match runs nothing and is reported by nobody, and the navigation entry says what Server-Timing did',
  async () => {
    const p = await page(
      `<script src="https://example.test/a.js" integrity="sha256-wrong" onerror="console.log('failed')"></script>` +
        `<script src="https://example.test/b.js" integrity="sha256-${hash('sha256')}"></script>` +
        '<script>addEventListener("load", function () { console.log("ran " + window.ran + " " +' +
        ' JSON.stringify(performance.getEntriesByType("navigation")[0].serverTiming.map(' +
        '   function (m) { return [m.name, m.duration, m.description]; }))); });</script>',
      [
        ['reporting-endpoints', 'e="https://example.test/report"'],
        [
          'content-security-policy',
          "script-src * 'unsafe-inline' 'report-sha256'; report-to e",
        ],
        ['server-timing', 'uuid;desc="abc", cpu;dur=2.5'],
      ],
    );
    await p.until(() => p.logs.some((l) => l.startsWith('log: ran')));
    assert.ok(p.logs.includes('log: failed'), p.logs.join('\n'));
    assert.equal(
      p.logs.find((l) => l.startsWith('log: ran')),
      'log: ran 1 [["uuid",0,"abc"],["cpu",2.5,""]]',
    );
    const reported = p.sent
      .filter((r) => r.url === 'https://example.test/report')
      .map((r) => JSON.parse(String(r.body))[0].body.subresourceURL);
    assert.deepEqual(reported, ['https://example.test/b.js']);
    p.unmount();
  },
);
