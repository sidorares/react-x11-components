// A <link rel=prefetch>, the document's own request, told by its load or error.

import assert from 'node:assert/strict';
import { policed, scripted } from './csp-harness.js';

scripted(
  'a <link rel=prefetch> is the document’s request, heard of by its load, and held to its policies',
  async () => {
    const page = await policed(
      '',
      `<script>
      var out = [];
      function prefetch(href) {
        return new Promise(function (done) {
          var l = document.createElement('link');
          l.rel = 'prefetch';
          l.href = href;
          l.onload = function () { done('load'); };
          l.onerror = function () { done('error'); };
          document.head.appendChild(l);
        });
      }
      Promise.all([prefetch('https://example.test/p'), prefetch('https://other.test/q')])
        .then(function (r) { console.log('out ' + [document.createElement('link').relList.supports('prefetch')].concat(r).join('|')); });
    </script>`,
      [['Content-Security-Policy', "default-src 'self' 'unsafe-inline'"]],
    );
    assert.equal(await page.until('out'), 'true|load|error');
    assert.ok(page.sent.some((r) => r.url === 'https://example.test/p'));
    assert.ok(!page.sent.some((r) => r.url === 'https://other.test/q'));
    page.unmount();
  },
);

scripted(
  'a <link rel=prefetch> of another origin is asked for, its mode by its crossorigin',
  async () => {
    // a `no-cors` request follows its redirects or none, and the prefetch
    // named no `redirect`: every prefetch of another origin failed to fetch
    // (WPT's fetch/metadata element-link-prefetch)
    const page = await policed(
      '',
      `<script>
      function prefetch(href, cors) {
        return new Promise(function (done) {
          var l = document.createElement('link');
          l.rel = 'prefetch';
          l.href = href;
          if (cors !== undefined) l.setAttribute('crossorigin', cors);
          l.onload = function () { done('load'); };
          l.onerror = function () { done('error'); };
          document.head.appendChild(l);
        });
      }
      Promise.all([prefetch('https://other.test/a'), prefetch('https://other.test/b', '')])
        .then(function (r) { console.log('out ' + r.join('|')); });
    </script>`,
      [],
    );
    await page.until('out');
    const a = page.sent.find((r) => r.url === 'https://other.test/a');
    const b = page.sent.find((r) => r.url === 'https://other.test/b');
    assert.ok(a, page.sent.map((r) => r.url).join(' '));
    assert.equal(a.mode, 'no-cors');
    assert.ok(b, page.sent.map((r) => r.url).join(' '));
    assert.equal(b.mode, 'cors');
    page.unmount();
  },
);
