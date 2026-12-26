// A script or a style whose start tag named an attribute twice is not
// nonceable (HTML, "is element nonceable").

import assert from 'node:assert/strict';
import { act } from 'react-x11/test';
import { policed, scripted } from './csp-harness.js';

scripted(
  "a nonce a second <html> or <body> tag gives the first is hidden from a style rule, and is still the element's",
  async () => {
    // WPT's nonce-hiding/dangling-html-or-body: an injected `<html` with no
    // end takes the attributes of the script after it
    const page = await policed(
      '<style nonce="n">html[nonce*=n] { color: rgb(1, 2, 3) } body[nonce*=n] { color: rgb(4, 5, 6) }</style>' +
        '<script nonce="n">var first = 1;</script>',
      `<html <script nonce="n" src="a.js"></script>
     <script nonce="n">var root = document.documentElement;
       console.log('html ' + (getComputedStyle(root).color === 'rgb(1, 2, 3)' ? 'read' : 'hidden') + ' [' + root.getAttribute('nonce') + '] ' + root.nonce);</script>
     <body <script nonce="n" src="b.js"></script>
     <script nonce="n">var body = document.body;
       console.log('body ' + (getComputedStyle(body).color === 'rgb(4, 5, 6)' ? 'read' : 'hidden') + ' [' + body.getAttribute('nonce') + '] ' + body.nonce);
       body.setAttribute('nonce', 'own');</script>
     <p>more</p><script nonce="n">console.log('own ' + body.getAttribute('nonce'));</script>`,
      [['content-security-policy', "script-src 'nonce-n'"]],
    );
    await page.until('own');
    assert.deepEqual(
      page.logs.filter((l) => /^log: (html|body|own) /.test(l)),
      ['log: html hidden [] n', 'log: body hidden [] n', 'log: own own'],
    );
    page.unmount();
  },
);

scripted(
  'a script whose start tag named an attribute twice is not nonceable',
  async () => {
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="script-src 'nonce-n'">`,
      `<script attribute attribute nonce="n">console.log('ran twice-named');</script>
     <script nonce="n">console.log('ran once');</script>`,
    );
    await page.until('ran once');
    await act(() => new Promise((r) => setTimeout(r, 50)));
    assert.ok(!page.logs.includes('log: ran twice-named'));
    page.unmount();
  },
);
