// A <link rel=compression-dictionary>, a dictionary the document asks for
// in CORS (RFC 9842, 3), told by its load or error, which the network keeps
// where its response says `Use-As-Dictionary`. WPT's
// fetch/compression-dictionary/dictionary-fetch-with-link-* are the check.

import assert from 'node:assert/strict';
import React from 'react';
import { act, renderX11 } from 'react-x11/test';
import { Html } from '../../src/html/index.js';
import type { FetchRequest } from '../../src/html/scripts/host.js';
import { policed, scripted } from './csp-harness.js';

scripted(
  'a <link rel=compression-dictionary> is asked for in CORS whatever its type, told of, and an href that does not parse asks for nothing',
  async () => {
    const page = await policed(
      '<link rel=compression-dictionary href="https://example.test/typed" type="text/css">',
      `<script>
      function dictionary(href, policy) {
        return new Promise(function (done) {
          var l = document.createElement('link');
          l.rel = 'compression-dictionary';
          if (policy) l.setAttribute('referrerpolicy', policy);
          l.href = href;
          l.onload = function () { done('load'); };
          l.onerror = function () { done('error'); };
          document.head.appendChild(l);
          setTimeout(function () { done('none'); }, 500);
        });
      }
      Promise.all([
        dictionary('https://example.test/d', 'no-referrer'),
        dictionary('https://other.test/refused'),
        dictionary('https://make:invalid/'),
      ]).then(function (r) {
        console.log('out ' + [document.createElement('link').relList.supports('compression-dictionary')].concat(r).join('|'));
      });
    </script>`,
      [['Content-Security-Policy', "connect-src 'self'"]],
    );
    assert.equal(await page.until('out'), 'true|load|error|none');
    const asked = page.sent.find((r) => r.url === 'https://example.test/d');
    assert.equal(asked?.mode, 'cors');
    assert.equal(asked?.referrer, null);
    assert.ok(page.sent.some((r) => r.url === 'https://example.test/typed'));
    assert.ok(!page.sent.some((r) => r.url.startsWith('https://other.test')));
    assert.ok(!page.sent.some((r) => r.url.includes('make')));
    page.unmount();
  },
);

scripted(
  "a dictionary a document's or a frame's response names in its Link header is asked for in CORS, against the response's URL",
  async () => {
    const sent: FetchRequest[] = [];
    const logs: string[] = [];
    const result = await renderX11(
      React.createElement(Html, {
        source:
          '<!doctype html><html><head><base href="https://example.test/based/"></head><body><iframe src="frame.html"></iframe><script>console.log("up")</script></body></html>',
        partial: false,
        baseUrl: 'https://example.test/dir/page.html',
        onResource: () => null,
        scripts: {
          headers: [
            ['Link', '</own-dict>; rel="compression-dictionary"'],
            ['Link', '<style.css>; rel=preload; as=style'],
          ],
          log: (level: string, text: string) =>
            void logs.push(`${level}: ${text}`),
          fetch: async (request: FetchRequest) => {
            sent.push(request);
            const frame = request.url.endsWith('/frame.html');
            return {
              url: request.url,
              status: 200,
              statusText: 'OK',
              redirected: false,
              headers: frame
                ? ([
                    ['Content-Type', 'text/html'],
                    ['Link', '<frame-dict>; rel=compression-dictionary'],
                  ] as [string, string][])
                : [],
              body: frame ? '<!doctype html><p>frame</p>' : '',
            };
          },
        },
      }),
      { backend: 'mock' },
    );
    const end = Date.now() + 5000;
    const asked = (url: string) => sent.find((r) => r.url === url);
    while (
      !(
        asked('https://example.test/own-dict') &&
        asked('https://example.test/based/frame-dict')
      ) &&
      Date.now() < end
    ) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    assert.equal(asked('https://example.test/own-dict')?.mode, 'cors');
    // the frame's response landed under the page's <base>, and its link is
    // resolved against that response's URL
    assert.equal(asked('https://example.test/based/frame-dict')?.mode, 'cors');
    // a link of another rel is no dictionary
    assert.ok(
      !sent.some((r) => r.url.endsWith('style.css') && r.mode === 'cors'),
    );
    result.unmount();
  },
);
