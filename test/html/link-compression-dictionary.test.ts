// A <link rel=compression-dictionary>, a dictionary the document asks for
// in CORS (RFC 9842, 3), told by its load or error, which the network keeps
// where its response says `Use-As-Dictionary`. WPT's
// fetch/compression-dictionary/dictionary-fetch-with-link-* are the check.

import assert from 'node:assert/strict';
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
