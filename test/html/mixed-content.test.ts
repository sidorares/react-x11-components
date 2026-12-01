// Mixed Content: what a secure page's scripts ask an insecure URL for.

import assert from 'node:assert/strict';
import { policed, scripted } from './csp-harness.js';

scripted(
  'Mixed Content: a secure page’s fetch of an insecure URL is a TypeError and never sent, and this machine’s is not insecure',
  async () => {
    const page = await policed(
      '',
      `<script>
      var out = [];
      function tried(url) {
        // no-cors, as what is asked here is whether it is sent at all
        return fetch(url, { mode: 'no-cors' }).then(function () { return 'sent'; },
          function (e) { return e.name; });
      }
      Promise.all([tried('http://other.test/x'), tried('http://localhost/y'), tried('https://other.test/z')])
        .then(function (r) { console.log('out ' + r.join('|')); });
    </script>`,
    );
    assert.equal(await page.until('out'), 'TypeError|sent|sent');
    assert.ok(!page.sent.some((r) => r.url === 'http://other.test/x'));
    page.unmount();
  },
);

scripted(
  'Mixed Content: a worker a secure page makes of a data: URL is held to it as its owner is, its address being none of it',
  async () => {
    const page = await policed(
      '',
      `<script>
      var src = "fetch('http://other.test/x', { mode: 'no-cors' }).then(" +
        "function () { postMessage('sent'); }, function (e) { postMessage(e.name); });";
      var w = new Worker('data:text/javascript,' + encodeURIComponent(src));
      w.onmessage = function (e) { console.log('out ' + e.data); };
      w.onerror = function () { console.log('out error'); };
    </script>`,
    );
    assert.equal(await page.until('out'), 'TypeError');
    assert.ok(!page.sent.some((r) => r.url === 'http://other.test/x'));
    page.unmount();
  },
);

scripted(
  'Mixed Content: a secure page’s audio and video ask an insecure URL over https, and this machine’s as it is',
  async () => {
    // a media element's request is upgradeable (Mixed Content 2, 3.1), as
    // an image's is, where it reads its source itself: WPT's mixed-content
    // audio-tag and video-tag, from the page and from a data: frame in it
    const page = await policed(
      '',
      `<script>
      var a = document.createElement('audio');
      a.src = 'http://other.test/a.wav';
      document.body.appendChild(a);
      var v = document.createElement('video');
      v.src = 'http://localhost/v.mp4';
      document.body.appendChild(v);
      console.log('out');
    </script>`,
    );
    await page.until('out');
    const end = Date.now() + 5000;
    const asked = () => page.sent.map((r) => r.url);
    while (
      !(
        asked().includes('https://other.test/a.wav') &&
        asked().includes('http://localhost/v.mp4')
      ) &&
      Date.now() < end
    ) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(asked().includes('https://other.test/a.wav'), asked().join(' '));
    assert.ok(!asked().includes('http://other.test/a.wav'), asked().join(' '));
    assert.ok(asked().includes('http://localhost/v.mp4'), asked().join(' '));
    page.unmount();
  },
);
