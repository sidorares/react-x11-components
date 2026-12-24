// Inline style a document's policy refuses: no sheet and no declarations,
// and only what the parser met after a <meta> policy held back.

import assert from 'node:assert/strict';
import { policed, scripted } from './csp-harness.js';

scripted(
  'inline style a policy refuses makes no sheet and no declarations, and what CSSOM writes after does',
  async () => {
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="style-src 'none'">`,
      `<style id="s">p { color: red }</style>
     <div id="d" style="color: red; width: 3px"></div>
     <script>
       var d = document.getElementById('d');
       var out = [document.styleSheets.length, document.getElementById('s').sheet,
         d.style.length, d.getAttribute('style')];
       d.style.color = 'blue';
       out.push(d.style.length, d.style.color);
       console.log('out ' + out.join('|'));
     </script>`,
    );
    assert.equal(await page.until('out'), '0||0|color: red; width: 3px|1|blue');
    page.unmount();
  },
);

scripted(
  'a <style> a policy refuses hears error, once a text, and an allowed one load',
  async () => {
    // WPT's style-src/style-src-error-event-fires: a refused one was in no
    // list the element told `load` or `error` from, so it heard nothing
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="style-src 'nonce-n'">
      <script>window.heard = [];</script>
      <style onerror="heard.push('refused error')" onload="heard.push('refused load')">p { color: red }</style>
      <style nonce="n" onerror="heard.push('allowed error')" onload="heard.push('allowed load')">p { color: blue }</style>`,
      `<script>setTimeout(function () { console.log('out ' + heard.sort().join('|')); }, 200);</script>`,
    );
    assert.equal(await page.until('out'), 'allowed load|refused error');
    page.unmount();
  },
);

scripted(
  'a <meta> policy holds back the inline style the parser meets after it, and none it met before',
  async () => {
    const page = await policed(
      `<title id="t" style="color: red">x</title><style id="early">p { color: red }</style>
      <meta http-equiv="Content-Security-Policy" content="style-src 'none'">
      <style id="late">p { color: blue }</style>`,
      `<p id="p" style="color: green">x</p>
      <script>
        console.log('out ' + [document.getElementById('t').style.length,
          !!document.getElementById('early').sheet, !!document.getElementById('late').sheet,
          document.getElementById('p').style.length].join('|'));
      </script>`,
    );
    assert.equal(await page.until('out'), '1|true|false|0');
    page.unmount();
  },
);

scripted(
  'a <style type=module> makes no sheet, and a policy that refuses its text says so',
  async () => {
    // A declarative CSS module's text is held to style-src as a sheet's is
    // (WPT's tentative style-element-csp-*), though it makes no sheet for
    // the document: the scan had passed over it since a `<style>` of a type
    // that is no CSS makes none (#2553), and the violation went untold
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="style-src 'nonce-s'; script-src 'nonce-n'">`,
      `<script nonce="n">
         document.addEventListener('securitypolicyviolation', function (e) {
           console.log('violated ' + e.violatedDirective);
         });
       </script>
       <style id="m" type="module" specifier="foo">p { color: red }</style>
       <script nonce="n">
         console.log('sheets ' + document.styleSheets.length);
       </script>`,
    );
    assert.equal(await page.until('sheets'), '0');
    assert.match(await page.until('violated'), /^style-src/);
    page.unmount();
  },
);

scripted(
  "a policy a page writes into a frame's about:blank holds back the frame's styles, and what a page reads of them",
  async () => {
    // A frame's document with no script in it is the page realm's, and its
    // styles are worked out by the page's host, with no view of its own
    // (`_frameComputed`): its `<meta>` had held back none of them, so every
    // "blocked" case of WPT's MathML style-src-attr-meta and
    // style-src-elem-meta applied the style it refused
    const page = await policed(
      '',
      `<script>
         function frame(policy) {
           var f = document.createElement('iframe');
           document.body.appendChild(f);
           var d = f.contentDocument;
           d.open();
           d.write('<!doctype html><html><head>' + (policy
             ? '<meta http-equiv="Content-Security-Policy" content="' + policy + '">'
             : '') + '</head><body><p id="p">x</p><i id="i">y</i></body></html>');
           d.close();
           var p = d.getElementById('p');
           p.setAttribute('style', 'color: rgb(0, 128, 0)');
           var s = d.createElement('style');
           s.textContent = 'i { color: rgb(0, 128, 0) }';
           d.head.appendChild(s);
           var green = 'rgb(0, 128, 0)';
           var w = f.contentWindow;
           return [w.getComputedStyle(p).color === green,
             w.getComputedStyle(d.getElementById('i')).color === green,
             p.style.color].join(',');
         }
         console.log('out ' + [frame(''), frame("style-src 'none'"),
           frame("style-src-attr 'none'"), frame("style-src-elem 'none'")].join('|'));
       </script>`,
    );
    assert.equal(
      await page.until('out'),
      'true,true,rgb(0, 128, 0)|false,false,|false,true,|true,false,rgb(0, 128, 0)',
    );
    page.unmount();
  },
);

scripted(
  "a frame's about:blank holds the policies of the page that made it",
  async () => {
    // A local document's policy container is its creator's (CSP 3, 4.2.1):
    // the page's `style-src 'none'` holds back what a page writes into its
    // frame's `about:blank` as it holds back the page's own
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="style-src-attr 'none'">`,
      `<script>
         var f = document.createElement('iframe');
         document.body.appendChild(f);
         var d = f.contentDocument;
         d.open();
         d.write('<!doctype html><p id="p">x</p>');
         d.close();
         var p = d.getElementById('p');
         p.setAttribute('style', 'color: rgb(0, 128, 0)');
         console.log('out ' + [
           f.contentWindow.getComputedStyle(p).color === 'rgb(0, 128, 0)',
           p.style.length].join(','));
       </script>`,
    );
    assert.equal(await page.until('out'), 'false,0');
    page.unmount();
  },
);
