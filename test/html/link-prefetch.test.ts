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
      // and a prerender, which is fetched and no more
      var early = document.createElement('link');
      early.rel = 'prerender'; early.href = 'https://example.test/r';
      document.head.appendChild(early);
      var rels = document.createElement('link').relList;
      Promise.all([prefetch('https://example.test/p'), prefetch('https://other.test/q')])
        .then(function (r) { console.log('out ' + [['prefetch', 'prerender', 'canonical', 'search'].map(function (t) { return rels.supports(t); })].concat(r).join('|')); });
    </script>`,
      [['Content-Security-Policy', "default-src 'self' 'unsafe-inline'"]],
    );
    assert.equal(await page.until('out'), 'true,true,true,false|load|error');
    assert.ok(page.sent.some((r) => r.url === 'https://example.test/r'));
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

scripted(
  'a prefetch asks as a navigation does and says what it is, is told of any response, and is asked again as its href changes',
  async () => {
    const page = await policed(
      '',
      `<script>
      function told(l) {
        return new Promise(function (done) {
          l.onload = function () { done('load'); };
          l.onerror = function () { done('error'); };
        });
      }
      // what is told nothing, by the time a prefetch made after it is
      function toldBefore(l, after) {
        return Promise.race([told(l), told(prefetch(after)).then(function () {
          return new Promise(function (done) { setTimeout(done, 0, 'none'); });
        })]);
      }
      function prefetch(href) {
        var l = document.createElement('link');
        l.rel = 'prefetch';
        l.setAttribute('href', href);
        document.head.appendChild(l);
        return l;
      }
      (async function () {
        var out = [];
        out.push(await toldBefore(prefetch('https://example.com\u0000mozilla.org'), '/first'));
        var l = prefetch('/a');
        out.push(await told(l));
        l.href = '/b';
        out.push(await told(l));
        l.href = '/b';
        l.title = 'the same';
        out.push(await toldBefore(l, '/last'));
        console.log('out ' + out.join('|'));
      })();
    </script>`,
    );
    assert.equal(await page.until('out'), 'none|load|load|none');
    assert.deepEqual(
      page.sent.map((r) => r.url),
      ['first', 'a', 'b', 'last'].map((p) => `https://example.test/${p}`),
    );
    const headers = new Map(page.sent[0].headers);
    assert.equal(
      headers.get('accept'),
      'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    );
    assert.equal(headers.get('sec-purpose'), 'prefetch');
    page.unmount();
  },
);

scripted(
  'a prefetch and a preload of a blob URL read it as they are made, revoked straight after or not',
  async () => {
    const page = await policed(
      '',
      `<script>
      function link(rel, as, revoke) {
        var url = URL.createObjectURL(new Blob(['hello'], { type: 'text/plain' }));
        var l = document.createElement('link');
        l.rel = rel;
        if (as) l.as = as;
        l.href = url;
        var told = new Promise(function (done) {
          l.onload = l.onerror = function (e) { done(e.type); };
        });
        document.head.appendChild(l);
        if (revoke) URL.revokeObjectURL(url);
        return told;
      }
      var gone = URL.createObjectURL(new Blob(['x']));
      URL.revokeObjectURL(gone);
      var late = document.createElement('link');
      late.rel = 'prefetch';
      late.href = gone;
      var last = new Promise(function (done) {
        late.onload = late.onerror = function (e) { done(e.type); };
      });
      document.head.appendChild(late);
      Promise.all([link('preload', 'fetch'), link('preload', 'fetch', true),
        link('prefetch', ''), link('prefetch', '', true), last])
        .then(function (r) { console.log('out ' + r.join('|')); });
    </script>`,
    );
    assert.equal(await page.until('out'), 'load|load|load|load|error');
    assert.equal(page.sent.length, 0);
    page.unmount();
  },
);
