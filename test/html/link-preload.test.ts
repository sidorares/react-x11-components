// A <link rel=preload> a page's script puts in, of what the host fetches:
// `as=fetch` and `as=track`, the page's own requests, and nothing at all for an `as` no preload is for or
// a `type` its destination does not take.

import assert from 'node:assert/strict';
import { policed, scripted } from './csp-harness.js';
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
// A <link rel=preload> a page's script puts in, of what the host fetches:
// `as=fetch` and `as=track`, the page's own requests, and nothing at all for an `as` no preload is for or
// a `type` its destination does not take.

import assert from 'node:assert/strict';
import { policed, scripted } from './csp-harness.js';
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
