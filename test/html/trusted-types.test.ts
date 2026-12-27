// Trusted Types: the policies, the types they make, and the sinks
// require-trusted-types-for holds to them.

import assert from 'node:assert/strict';
import { act } from 'react-x11/test';
import type { FetchRequest } from '../../src/html/scripts/host.js';
import { LISTEN, policed, scripted } from './csp-harness.js';
import { scriptedPage } from './harness.js';

scripted(
  'Trusted Types: a policy makes each type from its callbacks, a value is told apart by what made it, and trusted-types holds the names',
  async () => {
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="trusted-types one 'allow-duplicates' default">${LISTEN}`,
      `<script nonce="n">
      var out = [];
      var p = trustedTypes.createPolicy('one', { createHTML: function (s, x) { return s + x; },
        createScriptURL: function () { return null; } });
      var html = p.createHTML('<b>', '!');
      out.push(p.name, String(html), trustedTypes.isHTML(html), trustedTypes.isScript(html),
        JSON.stringify({ h: html }), String(p.createScriptURL('x')),
        Object.prototype.toString.call(html), trustedTypes.isHTML('<b>!'));
      try { p.createScript('x'); } catch (e) { out.push(e.name); }
      try { new TrustedHTML(); } catch (e) { out.push(e.name); }
      trustedTypes.createPolicy('one', {});
      try { trustedTypes.createPolicy('two', {}); } catch (e) { out.push('two ' + e.name); }
      var d = trustedTypes.createPolicy('default', {});
      out.push(trustedTypes.defaultPolicy === d);
      out.push(trustedTypes.getAttributeType('IMG', 'onerror'), trustedTypes.getAttributeType('script', 'src'),
        trustedTypes.getAttributeType('div', 'data-x'), trustedTypes.getPropertyType('div', 'innerHTML'),
        trustedTypes.emptyHTML === trustedTypes.emptyHTML, String(trustedTypes.emptyScript));
      setTimeout(function () {
        out.push(JSON.stringify(seen.map(function (s) { return [s[0], s[1], s[8]]; })));
        console.log('out ' + out.join('|'));
      }, 50);
    </script>`,
    );
    assert.equal(
      await page.until('out'),
      [
        'one',
        '<b>!',
        'true',
        'false',
        '{"h":"<b>!"}',
        '',
        '[object TrustedHTML]',
        'false',
        'TypeError',
        'TypeError',
        'two TypeError',
        'true',
        'TrustedScript',
        'TrustedScriptURL',
        '',
        'TrustedHTML',
        'true',
        '',
        JSON.stringify([['trusted-types-policy', 'trusted-types', 'two']]),
      ].join('|'),
    );
    page.unmount();
  },
);

scripted(
  'require-trusted-types-for: a sink takes what a policy made, the default policy makes the rest, and a string none made is refused',
  async () => {
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'">${LISTEN}`,
      `<div id="d"></div><script nonce="n">
      var out = [], d = document.getElementById('d');
      var p = trustedTypes.createPolicy('p', { createHTML: function (s) { return s; } });
      d.innerHTML = p.createHTML('<b>made</b>');
      out.push(d.innerHTML);
      try { d.innerHTML = '<i>plain</i>'; } catch (e) { out.push(e.name); }
      out.push(d.innerHTML);
      trustedTypes.createPolicy('default', { createHTML: function (s, type, sink) {
        return s.indexOf('bad') < 0 ? s + ' ' + type + ' ' + sink : null; } });
      d.innerHTML = 'ok';
      out.push(d.textContent);
      try { d.insertAdjacentHTML('beforeend', 'bad'); } catch (e) { out.push(e.name); }
      var s = document.createElement('script');
      try { s.text = 'x()'; } catch (e) { out.push('script ' + e.name); }
      var q = trustedTypes.createPolicy('q', { createScript: function (s) { return s; } });
      s.textContent = q.createScript('a()');
      s.innerText = q.createScript('b()');
      out.push(s.textContent);
      try { s.textContent = 'y()'; } catch (e) { out.push('textContent ' + e.name); }
      try { s.setAttribute('src', '/a.js'); } catch (e) { out.push('src ' + e.name); }
      // an empty value toggled on is no sink's, and tells nothing
      d.toggleAttribute('onclick');
      out.push('toggled ' + d.hasAttribute('onclick'));
      setTimeout(function () {
        out.push(JSON.stringify(seen.map(function (v) { return [v[0], v[1], v[8]]; })));
        console.log('out ' + out.join('|'));
      }, 50);
    </script>`,
    );
    assert.equal(
      await page.until('out'),
      [
        '<b>made</b>',
        'TypeError',
        '<b>made</b>',
        'ok TrustedHTML Element innerHTML',
        'TypeError',
        'script TypeError',
        'b()',
        'textContent TypeError',
        'src TypeError',
        'toggled true',
        JSON.stringify([
          [
            'trusted-types-sink',
            'require-trusted-types-for',
            'Element innerHTML|<i>plain</i>',
          ],
          [
            'trusted-types-sink',
            'require-trusted-types-for',
            'Element insertAdjacentHTML|bad',
          ],
          [
            'trusted-types-sink',
            'require-trusted-types-for',
            'HTMLScriptElement text|x()',
          ],
          [
            'trusted-types-sink',
            'require-trusted-types-for',
            'HTMLScriptElement textContent|y()',
          ],
          [
            'trusted-types-sink',
            'require-trusted-types-for',
            'HTMLScriptElement src|/a.js',
          ],
        ]),
      ].join('|'),
    );
    page.unmount();
  },
);

scripted(
  "require-trusted-types-for: a script's src and a frame's srcdoc take a value a policy made through their IDL attributes, and refuse a string",
  async () => {
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'">`,
      `<script nonce="n">
      var out = [];
      var p = trustedTypes.createPolicy('p', {
        createScriptURL: function (s) { return s; },
        createHTML: function (s) { return s; } });
      var s = document.createElement('script');
      s.src = p.createScriptURL('/a.js');
      out.push(s.getAttribute('src'));
      try { s.src = '/b.js'; } catch (e) { out.push(e.name); }
      out.push(s.getAttribute('src'));
      var f = document.createElement('iframe');
      f.srcdoc = p.createHTML('<b>x</b>');
      out.push(f.getAttribute('srcdoc'));
      try { f.srcdoc = '<i>y</i>'; } catch (e) { out.push(e.name); }
      // a trusted value is its string wherever no sink takes it
      f.title = p.createHTML('t');
      out.push(f.title);
      console.log('out ' + out.join('|'));
    </script>`,
    );
    assert.equal(
      await page.until('out'),
      '/a.js|TypeError|/a.js|<b>x</b>|TypeError|t',
    );
    page.unmount();
  },
);

scripted(
  'require-trusted-types-for: eval runs a TrustedScript, and a string only as the default policy makes it, unchanged',
  async () => {
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'">`,
      `<script>
      var out = [];
      var p = trustedTypes.createPolicy('p', { createScript: function (s) { return s; } });
      out.push(eval(p.createScript('1 + 1')));
      try { eval('2 + 2'); } catch (e) { out.push(e.name); }
      trustedTypes.createPolicy('default', { createScript: function (s) {
        return s.indexOf('change') < 0 ? s : 'changed'; } });
      out.push(eval('3 + 3'));
      try { eval('"change"'); } catch (e) { out.push(e.name); }
      console.log('out ' + out.join('|'));
    </script>`,
    );
    assert.equal(await page.until('out'), '2|EvalError|6|EvalError');
    page.unmount();
  },
);

scripted(
  'require-trusted-types-for: a script whose text something other than a sink changed runs only as the default policy makes it',
  async () => {
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'">${LISTEN}`,
      `<div id="c"></div><script nonce="n">
      var out = [], c = document.getElementById('c');
      window.log = function (m) { out.push(m); };
      var p = trustedTypes.createPolicy('p', { createScript: function (s) { return s; } });
      var a = document.createElement('script');
      a.text = p.createScript('log("trusted")');
      c.appendChild(a);
      var b = document.createElement('script');
      b.appendChild(document.createTextNode('log("appended")'));
      c.appendChild(b);
      var d = document.createElement('script');
      d.text = p.createScript('log("x")');
      d.firstChild.data = 'log("changed")';
      c.appendChild(d);
      trustedTypes.createPolicy('default', { createScript: function (s, t, sink) {
        return 'log(' + JSON.stringify(sink) + ')'; } });
      var e = document.createElement('script');
      e.appendChild(document.createTextNode('log("again")'));
      c.appendChild(e);
      setTimeout(function () {
        out.push(JSON.stringify(seen.map(function (v) { return v[8]; })));
        console.log('out ' + out.join('|'));
      }, 100);
    </script>`,
    );
    assert.equal(
      await page.until('out'),
      [
        'trusted',
        'HTMLScriptElement text',
        JSON.stringify([
          'HTMLScriptElement text|log("appended")',
          'HTMLScriptElement text|log("changed")',
        ]),
      ].join('|'),
    );
    page.unmount();
  },
);

scripted(
  "require-trusted-types-for: a form's javascript: action, and a link aimed at its window's own name, are held to it as a navigation of the document is",
  async () => {
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'">${LISTEN}`,
      `<form id="f" action="javascript:go('form')"></form>
      <a id="a" href="javascript:go('link')" target="me">x</a>
      <script nonce="n">
      var out = [], f = document.getElementById('f'), a = document.getElementById('a');
      window.go = function (w) { out.push('ran ' + w); };
      window.went = function (w) { out.push('rewritten ' + w); };
      window.name = 'me';
      // a state, never a time: what a task or two later brings
      var until = function (test, then) {
        (function look() { if (test()) then(); else setTimeout(look, 10); })();
      };
      // no default policy: both refused, and told
      f.submit();
      a.click();
      until(function () { return seen.length === 2; }, function () {
        trustedTypes.createPolicy('default', { createScript: function (s, t, sink) {
          return s.replace('go', 'went'); } });
        f.submit();
        a.click();
        until(function () { return out.length === 2; }, function () {
          out.sort();
          out.push(JSON.stringify(seen.map(function (v) { return v[8]; }).sort()));
          console.log('out ' + out.join('|'));
        });
      });
    </script>`,
    );
    assert.equal(
      await page.until('out'),
      [
        'rewritten form',
        'rewritten link',
        JSON.stringify([
          "Location href|go('form')",
          "Location href|go('link')",
        ]),
      ].join('|'),
    );
    page.unmount();
  },
);

scripted(
  "a form's javascript: action runs its script in the form's document",
  async () => {
    const page = await policed(
      '',
      `<form id="f" action="javascript:go('form')"><input name="x" value="1"></form>
      <script>
      window.go = function (w) { console.log('out ' + w); };
      document.getElementById('f').submit();
    </script>`,
    );
    // its action as it is, a GET's with no entry list for a query
    assert.equal(await page.until('out'), 'form');
    page.unmount();
  },
);

scripted(
  'require-trusted-types-for: a script is held to it as it is prepared, before its type is read, under a policy the running script just brought, and one the default policy emptied never runs',
  async () => {
    // no policy in the markup: the first case brings it from a script
    const page = await policed(
      LISTEN,
      `<div id="c"></div><script nonce="n">
      var out = [], c = document.getElementById('c'), mode = '', flip;
      window.log = function (m) { out.push(m); };
      var p = trustedTypes.createPolicy('p', { createScript: function (s) { return s; } });
      // trusted text, text appended after it, then a policy that requires
      // Trusted Types, put in by this script: refused as it is prepared
      var a = document.createElement('script');
      a.text = p.createScript(';');
      a.appendChild(document.createTextNode('log("a")'));
      document.head.insertAdjacentHTML('beforeend',
        '<meta http-equiv="Content-Security-Policy" content="require-trusted-types-for \\'script\\'">');
      c.appendChild(a);
      trustedTypes.createPolicy('default', { createScript: function (s, t, sink) {
        log(sink);
        if (mode === 'flip') flip.removeAttribute('type');
        return mode === 'empty' ? '' : s;
      } });
      // a module the policy makes classic runs as one
      mode = 'flip';
      flip = document.createElement('script');
      flip.setAttribute('type', 'module');
      flip.appendChild(document.createTextNode(
        'try { undefined = 0; log("classic"); } catch (e) { log("module"); }'));
      c.appendChild(flip);
      // what the policy empties runs neither now nor later
      mode = 'empty';
      var e = document.createElement('script');
      e.appendChild(document.createTextNode('log("emptied")'));
      c.appendChild(e);
      mode = '';
      // text set through Node's textContent, and a copy, are untrusted
      var n = document.createElement('script');
      Object.getOwnPropertyDescriptor(Node.prototype, 'textContent').set.call(n, 'log("node")');
      c.appendChild(n);
      var t = document.createElement('script');
      t.text = p.createScript('log("copy")');
      c.appendChild(t.cloneNode(true));
      // the control: what a policy made runs, and the default one is not asked
      c.appendChild(t);
      // at the load, which a script a page's script put in delays; the
      // violation is told a task after the refusal
      addEventListener('load', function done() {
        if (!seen.length) return void setTimeout(done, 10);
        out.push(JSON.stringify(seen.map(function (v) { return v[8]; })));
        console.log('out ' + out.join('|'));
      });
    </script>`,
    );
    assert.equal(
      await page.until('out'),
      [
        'HTMLScriptElement text',
        'classic',
        'HTMLScriptElement text',
        'HTMLScriptElement text',
        'node',
        'HTMLScriptElement text',
        'copy',
        'copy',
        JSON.stringify(['HTMLScriptElement text|;log("a")']),
      ].join('|'),
    );
    page.unmount();
  },
);

scripted(
  'require-trusted-types-for: a timer, the Function constructors and a javascript: navigation take a string only as the default policy makes it',
  async () => {
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'">${LISTEN}`,
      `<script nonce="n">
      var out = [];
      var p = trustedTypes.createPolicy('p', { createScript: function (s) { return s; } });
      try { setTimeout('out.push("ran")'); } catch (e) { out.push('timer ' + e.name); }
      try { new Function('return 1'); } catch (e) { out.push('Function ' + e.name); }
      var Gen = Object.getPrototypeOf(function* () {}).constructor;
      try { new Gen('yield 1'); } catch (e) { out.push('Gen ' + e.name); }
      // a TrustedScript is read as what it holds, never as its toString
      var a = p.createScript('a'), body = p.createScript('return a * 2');
      body.toString = function () { return 'return 0'; };
      out.push(new Function(a, body)(4));
      window.go = function () { out.push('navigated'); };
      location.href = 'javascript:go()';
      setTimeout(function () {
        out.push(JSON.stringify(seen.map(function (v) { return v[8]; })));
        console.log('out ' + out.join('|'));
      }, 100);
    </script>`,
    );
    assert.equal(
      await page.until('out'),
      [
        'timer TypeError',
        'Function EvalError',
        'Gen EvalError',
        '8',
        JSON.stringify([
          'Window setTimeout|out.push("ran")',
          'Function|(\n) {\nreturn 1\n}',
          'Function|(\n) {\nyield 1\n}',
          'Location href|go()',
        ]),
      ].join('|'),
    );
    page.unmount();
  },
);

scripted(
  'require-trusted-types-for: parseHTMLUnsafe holds its markup to Trusted Types, and createContextualFragment asks once, under its own sink name',
  async () => {
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'">${LISTEN}`,
      `<p id="ctx"></p><script nonce="n">
      var out = [];
      var p = trustedTypes.createPolicy('p', { createHTML: function (s) { return s; } });
      out.push(Document.parseHTMLUnsafe(p.createHTML('<b>made</b>')).body.textContent);
      try { Document.parseHTMLUnsafe('<b>plain</b>'); } catch (e) { out.push(e.name); }
      var range = document.createRange();
      range.selectNodeContents(document.getElementById('ctx'));
      out.push(range.createContextualFragment(p.createHTML('<i>frag</i>')).textContent);
      try { range.createContextualFragment('<i>plain</i>'); } catch (e) { out.push(e.name); }
      var asked = [];
      trustedTypes.createPolicy('default', { createHTML: function (s, type, sink) {
        asked.push(sink); return s + '!'; } });
      out.push(Document.parseHTMLUnsafe('x').body.textContent,
        range.createContextualFragment('y').textContent, asked.join(','));
      setTimeout(function () {
        out.push(JSON.stringify(seen.map(function (s) { return s[8]; })));
        console.log('out ' + out.join('|'));
      }, 50);
    </script>`,
    );
    assert.equal(
      await page.until('out'),
      [
        'made',
        'TypeError',
        'frag',
        'TypeError',
        'x!',
        'y!',
        'Document parseHTMLUnsafe,Range createContextualFragment',
        JSON.stringify([
          'Document parseHTMLUnsafe|<b>plain</b>',
          'Range createContextualFragment|<i>plain</i>',
        ]),
      ].join('|'),
    );
    page.unmount();
  },
);

scripted(
  'require-trusted-types-for: writeln takes TrustedHTML parts whole, holds a string to the policy as Document writeln, adds its line feed after, and checks Trusted Types before the document',
  async () => {
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'">${LISTEN}`,
      `<script nonce="n">
      var out = [];
      var p = trustedTypes.createPolicy('p', { createHTML: function (s) { return s; } });
      document.writeln(p.createHTML('<i id="a">a</i>'), p.createHTML('<i id="b">b</i>'));
      out.push(JSON.stringify(document.getElementById('b').nextSibling.data));
      try { document.writeln('<i id="plain">plain</i>'); } catch (e) { out.push(e.name); }
      out.push(!!document.getElementById('plain'));
      var x = document.implementation.createDocument(null, 'r', null);
      try { x.write('s'); } catch (e) { out.push(e.name); }
      try { x.write(p.createHTML('s')); } catch (e) { out.push(e.name); }
      trustedTypes.createPolicy('default', { createHTML: function (s, type, sink) {
        out.push(sink + ' ' + JSON.stringify(s)); return s.replace('>c<', '>C<'); } });
      document.writeln('<i id="c">c</i>');
      out.push(document.getElementById('c').textContent,
        JSON.stringify(document.getElementById('c').nextSibling.data));
      setTimeout(function () {
        out.push(JSON.stringify(seen.map(function (s) { return [s[1], s[8]]; })));
        console.log('out ' + out.join('|'));
      }, 50);
    </script>`,
    );
    assert.equal(
      await page.until('out'),
      [
        '"\\n"',
        'TypeError',
        'false',
        'TypeError',
        'InvalidStateError',
        'Document writeln "<i id=\\"c\\">c</i>"',
        'C',
        '"\\n"',
        JSON.stringify([
          [
            'require-trusted-types-for',
            'Document writeln|<i id="plain">plain</i>',
          ],
          ['require-trusted-types-for', 'Document write|s'],
        ]),
      ].join('|'),
    );
    page.unmount();
  },
);

scripted(
  'require-trusted-types-for: an attribute is a sink by its namespace and its local name as written, and an attribute node is held before it is taken, on the element it is on after the default policy',
  async () => {
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'">${LISTEN}`,
      `<iframe id="f"></iframe><div id="d"></div><script nonce="n">
      var out = [], f = document.getElementById('f'), d = document.getElementById('d');
      var t = function (fn) { try { fn(); return 'ok'; } catch (e) { return e.name; } };
      // no sink: another namespace's, and one written in capitals
      out.push(t(function () { f.setAttributeNS('urn:x', 'srcdoc', 'a'); }),
        t(function () { f.setAttributeNS(null, 'SRCDOC', 'a'); }),
        t(function () { var a = document.createAttributeNS('urn:x', 'srcdoc'); a.value = 'a';
          f.setAttributeNode(a); }),
        t(function () { f.setAttribute('srcdoc', 'a'); }));
      // the check before the in-use check, and before the early return
      var a = document.createAttribute('onclick'); a.value = 'x()';
      var other = document.createElement('div');
      out.push(t(function () { other.setAttributeNode(a); }));
      trustedTypes.createPolicy('default', { createScript: function (s) {
        if (moving) { moving = false; d.removeAttributeNode(held); other.setAttributeNode(held); }
        return s + '!'; } });
      var moving = false;
      d.setAttribute('onclick', 'one()');
      var held = d.getAttributeNode('onclick');
      moving = true;
      held.value = 'two()';
      out.push(d.hasAttribute('onclick'), other.getAttribute('onclick'),
        trustedTypes.getAttributeType('div', 'onbegin'));
      console.log('out ' + out.join('|'));
    </script>`,
    );
    assert.equal(
      await page.until('out'),
      [
        'ok',
        'ok',
        'ok',
        'TypeError',
        'TypeError',
        'false',
        'two()!',
        'TrustedScript',
      ].join('|'),
    );
    page.unmount();
  },
);

scripted(
  "Trusted Types: a frame's window has a factory of its own, whose default policy is its own and whose types are the page's",
  async () => {
    // WPT's navigate-to-javascript-url-009 makes a default policy in the
    // page and in a frame's initial about:blank
    const page = await policed(
      '',
      `<script>
      var out = [];
      var f = document.createElement('iframe');
      document.body.appendChild(f);
      var w = f.contentWindow;
      out.push(typeof w.trustedTypes, w.trustedTypes === trustedTypes, w.trustedTypes === w.trustedTypes);
      var mine = trustedTypes.createPolicy('default', {});
      var theirs = w.trustedTypes.createPolicy('default', { createHTML: function (s) { return s + '!'; } });
      out.push(trustedTypes.defaultPolicy === mine, w.trustedTypes.defaultPolicy === theirs);
      var html = theirs.createHTML('a');
      out.push(String(html), trustedTypes.isHTML(html), html instanceof TrustedHTML);
      try { w.trustedTypes.createPolicy('default', {}); } catch (e) { out.push(e.name); }
      console.log('out ' + out.join('|'));
    </script>`,
    );
    assert.equal(
      await page.until('out'),
      'object|false|true|true|true|a!|true|true|TypeError',
    );
    page.unmount();
  },
);

scripted(
  'an attribute in a namespace is set though the default policy takes it away first',
  async () => {
    // WPT's set-attributes-mutations-in-callback
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'">`,
      `<script nonce="n">
      var X = 'http://www.w3.org/1999/xlink', el, on = false;
      trustedTypes.createPolicy('default', { createScriptURL: function (s) {
        if (on) el.removeAttributeNS(X, 'href'); return s + '!'; } });
      el = document.createElementNS('http://www.w3.org/2000/svg', 'script');
      el.setAttributeNS(X, 'href', 'a'); on = true; el.setAttributeNS(X, 'href', 'b');
      console.log('out ' + el.getAttributeNS(X, 'href') + ' ' + el.attributes.length);
    </script>`,
    );
    assert.equal(await page.until('out'), 'b! 1');
    page.unmount();
  },
);

scripted(
  "createParserOptions: an …HTMLUnsafe insertion's options are vetted, by a TrustedHTMLParserOptions or the default policy, and its markup with them",
  async () => {
    const page = await policed(
      `<meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'">${LISTEN}`,
      `<div id="d"><span id="r"></span></div><script nonce="n">
      var out = [], d = document.getElementById('d'), r = document.getElementById('r');
      var html = 0;
      trustedTypes.createPolicy('default', { createHTML: function (s) { html++; return s; } });
      // with no createParserOptions in the default policy: options that ask
      // for nothing pass, and markup is vetted by createHTML
      r.afterHTMLUnsafe('<i>a</i>');
      out.push(html);
      try { r.afterHTMLUnsafe('<i>b</i>', { runScripts: true }); } catch (e) { out.push(e.name); }
      var told = []; document.addEventListener('securitypolicyviolation', function (e) { told.push(e.sample); });
      try { d.lastChild.parentNode.setHTMLUnsafe('x', { sanitizer: { removeElements: [] } }); } catch (e) { out.push('set ' + e.name); }
      try { Document.parseHTMLUnsafe('x', { sanitizer: 'default' }); } catch (e) { out.push('parse ' + e.name); }
      Document.parseHTMLUnsafe('x', { runScripts: true, sanitizer: {} }); html--;
      var p = trustedTypes.createPolicy('p', { createParserOptions: function (o) {
        return { sanitizer: { removeElements: ['p'] }, runScripts: !!o.runScripts }; } });
      var vetted = p.createParserOptions({});
      out.push(vetted instanceof TrustedHTMLParserOptions, Object.prototype.toString.call(vetted));
      r.beforeHTMLUnsafe('<b>c</b><p>gone</p>', vetted);
      out.push(html, !!d.querySelector('p'), !!d.querySelector('b'));
      try { trustedTypes.createPolicy('q', { createParserOptions: function () { return 5; } }).createParserOptions({}); }
      catch (e) { out.push('q ' + e.name); }
      setTimeout(function () { console.log('out ' + out.concat(told).join('|')); }, 50);
    </script>`,
    );
    assert.equal(
      await page.until('out'),
      [
        '1',
        'TypeError',
        'set TypeError',
        'parse TypeError',
        'true',
        '[object TrustedHTMLParserOptions]',
        '1',
        'false',
        'true',
        'q TypeError',
        'Node afterHTMLUnsafe|',
        'Element setHTMLUnsafe|',
        'Document parseHTMLUnsafe|',
      ].join('|'),
    );
    page.unmount();
  },
);

scripted(
  'require-trusted-types-for: a <meta> a script puts in holds the line after it, and each sink is named by its interface, a null text and a command among them',
  async () => {
    const page = await policed(
      LISTEN,
      `<div id="d" contenteditable>x</div><script nonce="n">
      var out = [];
      var tried = function (f) { try { f(); return 'ok'; } catch (e) { return e.name; } };
      class Mine extends HTMLScriptElement {}
      customElements.define('my-script', Mine, { extends: 'script' });
      var d = document.getElementById('d');
      out.push(tried(function () { d.innerHTML = 'y'; }));
      var meta = document.createElement('meta');
      meta.httpEquiv = 'Content-Security-Policy';
      meta.content = "require-trusted-types-for 'script'";
      document.head.appendChild(meta);
      var s = document.createElement('script');
      out.push(tried(function () { d.innerHTML = 'z'; }), d.innerHTML,
        tried(function () { s.textContent = null; }),
        tried(function () { s.innerText = null; }),
        tried(function () { new Mine().src = 'a.js'; }),
        tried(function () { document.execCommand('insertHTML', false, '<b>b</b>'); }),
        tried(function () { document.execCommand('insertText', false, 't'); }),
        tried(function () { Object.getPrototypeOf(function* () {}).constructor('1'); }),
        tried(function () { d.innerHTML = 'H' + '\u{1D407}'.repeat(30); }));
      setTimeout(function () {
        console.log('out ' + JSON.stringify([out, seen.map(function (v) { return v[8]; })]));
      }, 50);
    </script>`,
    );
    assert.deepEqual(JSON.parse(await page.until('out')), [
      [
        'ok',
        'TypeError',
        'y',
        'TypeError',
        'TypeError',
        'TypeError',
        'TypeError',
        'ok',
        'EvalError',
        'TypeError',
      ],
      [
        'Element innerHTML|z',
        'HTMLScriptElement textContent|',
        'HTMLScriptElement innerText|',
        'HTMLScriptElement src|a.js',
        'Document execCommand|<b>b</b>',
        'Function|(\n) {\n1\n}',
        `Element innerHTML|H${'\u{1D407}'.repeat(20)}`,
      ],
    ]);
    page.unmount();
  },
);

scripted(
  "trusted-types: 'allow-duplicates' is in any case, and a name no directive can list is allowed by '*' alone",
  async () => {
    const made = async (policy: string, names: string[]): Promise<string> => {
      const page = await policed(
        '',
        `<script>
        console.log('out ' + ${JSON.stringify(names)}.map(function (name) {
          try { return trustedTypes.createPolicy(name, {}).name; } catch (e) { return e.name; }
        }).join('|'));
      </script>`,
        [['Content-Security-Policy', policy]],
      );
      const out = await page.until('out');
      page.unmount();
      return out;
    };
    assert.equal(
      await made("trusted-types one 'aLLow-dUPLIcates'", ['one', 'one', 'One']),
      'one|one|TypeError',
    );
    assert.equal(
      await made('trusted-types a*b a?b a!b a-#=_/@.%b', [
        'a*b',
        'a?b',
        'a!b',
        'a-#=_/@.%b',
      ]),
      'TypeError|TypeError|TypeError|a-#=_/@.%b',
    );
    assert.equal(await made('trusted-types *', ['a*b']), 'a*b');
  },
);

scripted(
  "an attribute is held to the policies of its element's document, whichever realm runs it, and an attribute node of another realm's is taken",
  async () => {
    const logs: string[] = [];
    const page = await scriptedPage(
      `<iframe id="f" src="/f.html"></iframe><script>
      var tried = function (f) { try { f(); return 'ok'; } catch (e) { return e.name; } };
      var meta = document.createElement('meta');
      meta.httpEquiv = 'Content-Security-Policy';
      meta.content = "require-trusted-types-for 'script'";
      document.head.appendChild(meta);
      onload = function () {
        var out = [], doc = f.contentDocument;
        // an element of the frame's, whose page requires none
        var theirs = doc.querySelector('iframe');
        var node = document.createAttribute('srcdoc');
        node.value = 'a';
        out.push(tried(function () { theirs.setAttributeNode(node); }),
          theirs.getAttribute('srcdoc'), node.ownerElement,
          tried(function () { theirs.setAttribute('srcdoc', 'b'); }));
        var attr = theirs.getAttributeNode('srcdoc');
        out.push(tried(function () { document.createElement('iframe').setAttributeNode(attr); }));
        document.body.append(theirs);
        out.push(tried(function () { theirs.setAttribute('srcdoc', 'c'); }), theirs.getAttribute('srcdoc'));
        // and one of the page's, moved into the frame's document
        var ours = document.createElement('iframe');
        out.push(tried(function () { ours.setAttribute('srcdoc', 'd'); }));
        doc.body.append(ours);
        out.push(tried(function () { ours.setAttribute('srcdoc', 'e'); }), ours.getAttribute('srcdoc'));
        console.log('out ' + out.join('|'));
      };
    </script>`,
      0,
      {},
      1,
      '<!doctype html>',
      {},
      {
        scripts: {
          log: (level: string, text: string) =>
            void logs.push(`${level}: ${text}`),
          fetch: async (request: FetchRequest) => ({
            url: request.url,
            status: 200,
            statusText: 'OK',
            redirected: false,
            headers: [['content-type', 'text/html']],
            body: '<!doctype html><body><iframe></iframe><script>window.x = 1;</script>',
          }),
        },
      },
    );
    const found = (): string | undefined =>
      logs.find((l) => l.startsWith('log: out '))?.slice(9);
    const end = Date.now() + 10_000;
    while (!found() && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    page.result.unmount();
    assert.equal(
      found(),
      'ok|a||ok|InUseAttributeError|TypeError|b|TypeError|ok|e',
      logs.join('\n'),
    );
  },
);
