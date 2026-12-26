// Where a violation of inline script or style is told, and of which line
// (CSP 3, 5.5, "report a violation"): as the page sets it, in a shadow tree
// as much as the document's, and at the document where the element has left
// it for another since. WPT's securitypolicyviolation/targeting-for-inline-*.

import assert from 'node:assert/strict';
import { policed, scripted } from './csp-harness.js';

const POLICY = `<meta http-equiv="Content-Security-Policy" content="script-src 'nonce-n'; style-src 'self'">`;

scripted(
  'a handler in the markup a shadow tree is given, and a style put in one, are violations told as each is set',
  async () => {
    const page = await policed(
      POLICY,
      `<div id="host"></div><script nonce="n">
        const root = document.getElementById('host').attachShadow({ mode: 'closed' });
        const said = [];
        const tell = (at) => (e) => said.push(
          at + ' ' + e.effectiveDirective + ' ' + (e.lineNumber - first) + ' ' + (e.target.id || e.target.localName));
        const first = Number(/:(\\d+):\\d+\\)?$/.exec(new Error().stack.split('\\n').pop())[1]);
        root.innerHTML = '<a id=link onclick="void 0">a</a>';
        document.addEventListener('securitypolicyviolation', tell('document'));
        root.addEventListener('securitypolicyviolation', tell('tree'));
        const style = document.createElement('style');
        style.append('a { color: red }');

        root.append(style);
        setTimeout(() => console.log('out ' + said.join('|')), 100);
      </script>`,
    );
    assert.equal(
      await page.until('out'),
      [
        'tree script-src-attr 1 link',
        'document script-src-attr 1 host',
        'tree style-src-elem 7 style',
        'document style-src-elem 7 host',
      ].join('|'),
    );
    page.unmount();
  },
);

scripted(
  "a handler's violation is the document's it was set in, where its element has gone into a frame's since",
  async () => {
    const page = await policed(
      POLICY,
      `<iframe id="f"></iframe><script nonce="n">
        const said = [];
        const inner = document.getElementById('f').contentDocument;
        const el = document.createElement('div');
        el.setAttribute('onclick', 'void 0');
        el.addEventListener('securitypolicyviolation', () => said.push('element'));
        inner.addEventListener('securitypolicyviolation', () => said.push('frame'));
        document.addEventListener('securitypolicyviolation', (e) =>
          said.push('document ' + (e.target === document)));
        inner.body.append(el);
        setTimeout(() => console.log('out ' + said.join('|')), 100);
      </script>`,
    );
    assert.equal(await page.until('out'), 'document true');
    page.unmount();
  },
);

scripted(
  "a handler in a template's content is no violation until it is put in the document",
  async () => {
    // WPT's no-violation-for-inline-handler-in-document-without-browsing-context
    const page = await policed(
      POLICY,
      `<script nonce="n">
        const said = [];
        document.addEventListener('securitypolicyviolation', (e) =>
          said.push(e.effectiveDirective + ' ' + e.target.nodeName));
        const wait = () => new Promise((go) => setTimeout(go, 60));
        const written = document.createElement('template');
        written.innerHTML = '<div onclick="void 0"></div>';
        const set = document.createElement('template');
        set.content.append(document.createElement('p'));
        set.content.firstChild.setAttribute('onclick', 'void 0');
        wait().then(() => {
          said.push('then');
          document.body.append(written.content.firstChild, set.content.firstChild);
          document.querySelector('div').click();
          document.querySelector('p').click();
          return wait();
        }).then(() => console.log('out ' + said.join('|')));
      </script>`,
    );
    assert.equal(
      await page.until('out'),
      'then|script-src-attr DIV|script-src-attr P',
    );
    page.unmount();
  },
);

scripted(
  "a violation of a frame's own element is told in the frame, a handler's and a frame's put in there",
  async () => {
    // WPT's targeting-for-inline-handler-on-subframe-element and
    // inheritance/frame-src-javascript-url: each was told at the page
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="script-src 'nonce-n'; frame-src 'none'">`,
      `<iframe id="f"></iframe><script nonce="n">
        const said = [];
        const inner = document.getElementById('f').contentDocument;
        const tell = (where) => (e) =>
          said.push(where + ' ' + e.effectiveDirective + ' ' + e.target.nodeName);
        inner.addEventListener('securitypolicyviolation', tell('frame'));
        document.addEventListener('securitypolicyviolation', tell('page'));
        const el = inner.createElement('div');
        el.setAttribute('onclick', 'void 0');
        inner.body.append(el);
        const frame = inner.createElement('iframe');
        frame.src = 'https://example.test/other.html';
        inner.body.append(frame);
        setTimeout(() => console.log('out ' + said.sort().join('|')), 100);
      </script>`,
    );
    assert.equal(
      await page.until('out'),
      'frame frame-src IFRAME|frame script-src-attr DIV',
    );
    page.unmount();
  },
);

scripted(
  "what a frame's document refuses of its markup is told once the scripts before it are listening",
  async () => {
    // the frame's document is parsed whole, its image refused before any of
    // its scripts run
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="img-src 'none'">`,
      `<script>
        onmessage = (e) => console.log('out ' + e.data);
        const f = document.createElement('iframe');
        f.srcdoc = '<script>addEventListener("securitypolicyviolation", ' +
          'function (e) { parent.postMessage(e.effectiveDirective, "*"); });<\\/script>' +
          '<img src="a.png">';
        document.body.append(f);
      </script>`,
    );
    assert.equal(await page.until('out'), 'img-src');
    page.unmount();
  },
);
