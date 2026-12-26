// A <link rel=preload> a page's script puts in, of what the host fetches:
// `as=fetch` and `as=track`, the page's own requests, and nothing at all for an `as` no preload is for or
// a `type` its destination does not take.

import assert from 'node:assert/strict';
import React from 'react';
import { act, renderX11 } from 'react-x11/test';
import { Html } from '../../src/html/index.js';
import type { ResourceRequest } from '../../src/html/index.js';
import { policed, scripted } from './csp-harness.js';
import { RED_PNG } from './harness.js';
import { preloadKind, preloadTypeSupported } from '../../src/html/dom.js';
import { parseDocument } from 'htmlparser2';
import type { Element } from 'domhandler';

scripted(
  'a preload as=fetch or as=track is requested and timed, and one as=video or of a type it does not take is not',
  async () => {
    const page = await policed(
      '',
      `<script>
      function preload(as, href, type) {
        return new Promise(function (done) {
          var l = document.createElement('link');
          l.rel = 'preload';
          l.as = as;
          if (type) l.type = type;
          l.href = href;
          l.onload = function () { done(as + ':load'); };
          l.onerror = function () { done(as + ':error'); };
          document.head.appendChild(l);
          setTimeout(function () { done(as + ':none'); }, 500);
        });
      }
      Promise.all([
        preload('fetch', 'https://example.test/f'),
        preload('track', 'https://example.test/t'),
        preload('video', 'https://example.test/v'),
        preload('track', 'https://example.test/g', 'text/foobar'),
      ]).then(function (r) {
        console.log('out ' + r.join('|'));
      });
    </script>`,
    );
    assert.equal(
      await page.until('out'),
      'fetch:load|track:load|video:none|track:none',
    );
    const sent = page.sent.map((r) => r.url);
    assert.ok(sent.includes('https://example.test/f'));
    assert.ok(sent.includes('https://example.test/t'));
    assert.ok(!sent.includes('https://example.test/v'));
    assert.ok(!sent.includes('https://example.test/g'));
    page.unmount();
  },
);

scripted(
  'a prefetch, a module preload and a preload as=fetch the markup wrote are each asked for once, and told of',
  async () => {
    const page = await policed(
      '<link rel=prefetch href="https://example.test/p" onload="window.p = 1">' +
        '<link rel=modulepreload href="https://example.test/m.js" onload="window.m = 1" onerror="window.m = 1">' +
        '<link rel=preload as=fetch href="https://example.test/f" onload="window.f = 1">',
      `<script>
      setTimeout(function () {
        console.log('out ' + [window.p, window.m, window.f].join('|'));
      }, 300);
    </script>`,
    );
    assert.equal(await page.until('out'), '1|1|1');
    const sent = page.sent.map((r) => r.url);
    for (const url of ['https://example.test/p', 'https://example.test/f']) {
      assert.equal(sent.filter((u) => u === url).length, 1, url);
    }
    // the module is the realm's module map's to ask for, once
    assert.equal(
      [...sent, ...page.asked].filter((u) => u === 'https://example.test/m.js')
        .length,
      1,
    );
    page.unmount();
  },
);

scripted(
  'a preload of a type its destination does not take preloads nothing',
  async () => {
    const link = (attrs: string) =>
      parseDocument(`<link rel=preload href=x ${attrs}>`)
        .children[0] as Element;
    assert.equal(
      preloadKind(link('as=script type="text/javascript"')),
      'script',
    );
    assert.equal(
      preloadKind(link('as=script type="application/foobar"')),
      null,
    );
    assert.equal(preloadKind(link('as=image type="image/png"')), 'image');
    assert.equal(preloadKind(link('as=font type="font/foobar"')), null);
    assert.ok(preloadTypeSupported('fetch', 'anything/at-all'));
    assert.ok(preloadTypeSupported('style', 'text/css; charset=utf-8'));
  },
);

scripted(
  'an image a preload fetched is held to a policy put in after it, as the element that shows it asks',
  async () => {
    const logs: string[] = [];
    const asked: string[] = [];
    const result = await renderX11(
      React.createElement(Html, {
        source: `<!doctype html><head><script>
          var out = [];
          document.addEventListener('securitypolicyviolation', function (e) {
            out.push('violation ' + e.effectiveDirective);
          });
          function show(src) {
            return new Promise(function (done) {
              var img = new Image();
              img.onload = img.onerror = function (e) { done(e.type); };
              img.src = src;
            });
          }
          async function preloaded() {
            out.push(await show('a.png'));
            var meta = document.createElement('meta');
            meta.httpEquiv = 'Content-Security-Policy';
            meta.content = "img-src 'none'";
            document.head.append(meta);
            out.push(await show('b.png'));
            setTimeout(function () { console.log('out ' + out.join('|')); }, 20);
          }
          var left = 2;
          function came() { if (!--left) preloaded(); }
        </script><link rel=preload as=image href=a.png onload="came()">
        <link rel=preload as=image href=b.png onload="came()"></head><body>`,
        partial: false,
        baseUrl: 'https://example.test/page.html',
        onResource: (request: ResourceRequest) => {
          asked.push(request.url.split('/').pop()!);
          return Promise.resolve({ kind: 'image' as const, bytes: RED_PNG });
        },
        scripts: { log: (_: string, text: string) => void logs.push(text) },
      }),
      { backend: 'mock' },
    );
    const found = () => logs.find((l) => l.startsWith('out '));
    const end = Date.now() + 5000;
    while (!found() && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    result.unmount();
    assert.equal(found(), 'out load|error|violation img-src', logs.join('\n'));
    assert.deepEqual(asked, ['a.png', 'b.png']);
  },
);
