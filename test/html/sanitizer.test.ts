// The HTML Sanitizer API: `Sanitizer`'s configuration, and what `setHTML`,
// `setHTMLUnsafe` and `Document.parseHTML` keep of what they parse.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseFragment } from '../../src/html/index.js';
import { sanitizeNodes } from '../../src/html/sanitize.js';
import { policed, scripted } from './csp-harness.js';
import { getOuterHTML } from 'domutils';
import type { Element } from 'domhandler';

test('sanitizeNodes: removes, replaces with children, and drops what the configuration does not allow', () => {
  const nodes = parseFragment(
    '<p class="a" title="t">x<b>y</b><script>z</script><!--c--></p><a href=" javascript:go()">l</a>',
  );
  const kept = sanitizeNodes(nodes, {
    removeElements: [
      { name: 'script', namespace: 'http://www.w3.org/1999/xhtml' },
    ],
    replaceWithChildrenElements: [
      { name: 'b', namespace: 'http://www.w3.org/1999/xhtml' },
    ],
    removeAttributes: [{ name: 'class', namespace: null }],
    comments: false,
    javascriptURLs: false,
  });
  assert.equal(getOuterHTML(kept), '<p title="t">xy</p><a>l</a>');
  // as a parse that sanitizes leaves it, one text (WPT's
  // sethtml-tree-construction)
  assert.equal((kept[0] as Element).children.length, 1);
});

scripted(
  'setHTML keeps what the default allows, a Sanitizer narrows it, and setHTMLUnsafe sanitizes only where one is named',
  async () => {
    const page = await policed(
      '',
      `<div id="d"></div><script>
      var out = [], d = document.getElementById('d');
      d.setHTML('<p onclick="x()" title="t">a<script>b<\\/script><iframe></iframe><b data-x="1">c</b></p>');
      out.push(d.innerHTML);
      var s = new Sanitizer({ elements: ['p'], comments: true });
      d.setHTML('<p><b>c</b><!--k--></p>', { sanitizer: s });
      out.push(d.innerHTML);
      d.setHTMLUnsafe('<p onclick="x()">u</p>');
      out.push(d.innerHTML);
      d.setHTMLUnsafe('<p onclick="x()">u</p><i>i</i>', { sanitizer: { removeElements: ['i'] } });
      out.push(d.innerHTML);
      var doc = Document.parseHTML('<p>p<script>s<\\/script></p>');
      out.push(doc.body.innerHTML);
      try { new Sanitizer({ elements: ['p'], removeElements: ['b'] }); } catch (e) { out.push(e.name); }
      out.push(JSON.stringify(new Sanitizer({ removeElements: ['b', 'a'] }).get().removeElements.map(function (e) { return e.name; })));
      console.log('out ' + out.join('|'));
    </script>`,
    );
    assert.equal(
      await page.until('out'),
      [
        '<p title="t">a<b>c</b></p>',
        '<p><!--k--></p>',
        '<p onclick="x()">u</p>',
        '<p onclick="x()">u</p>',
        '<p>p</p>',
        'TypeError',
        '["a","b"]',
      ].join('|'),
    );
    page.unmount();
  },
);

test('sanitizeNodes: an SVG attribute matches the configuration in its own case, as the parser keeps it', () => {
  const SVG = 'http://www.w3.org/2000/svg';
  const nodes = parseFragment(
    '<svg viewBox="0 0 1 1" foo="x"><set attributeName="href"></set></svg>',
  );
  const kept = sanitizeNodes(nodes, {
    elements: [
      { name: 'svg', namespace: SVG, removeAttributes: [] },
      { name: 'set', namespace: SVG, removeAttributes: [] },
    ],
    attributes: [
      { name: 'viewBox', namespace: null },
      { name: 'attributeName', namespace: null },
    ],
    dataAttributes: false,
    comments: false,
    javascriptURLs: false,
  });
  assert.equal(getOuterHTML(kept), '<svg viewBox="0 0 1 1"><set/></svg>');
});

scripted(
  'appendHTML and its kin insert parsed markup in and beside a node, the safe forms sanitized, the Unsafe forms running scripts only when asked',
  async () => {
    const page = await policed(
      '',
      `<div id="d"><p id="m">m</p></div><template id="t"></template><script>
      var out = [], d = document.getElementById('d'), m = document.getElementById('m');
      window.ran = 0;
      d.appendHTML('<b onclick="x()">a</b><script>ran++<\\/script>');
      d.prependHTML('<i>p</i>');
      m.beforeHTML('<u>b</u>');
      m.afterHTML('<s>f</s>');
      out.push(d.innerHTML);
      m.firstChild.replaceWithHTML('<em>t</em>');
      m.replaceWithHTML('<q>r</q>');
      out.push(d.innerHTML);
      d.appendHTMLUnsafe('<span onclick="y()">u</span><script>ran++<\\/script>');
      out.push(String(ran));
      d.appendHTMLUnsafe('<script>ran++<\\/script>', { runScripts: true });
      out.push(String(ran));
      document.getElementById('t').appendHTML('<p>in</p>');
      out.push(document.getElementById('t').content.childNodes.length + ',' + document.getElementById('t').childNodes.length);
      var lone = document.createElement('p');
      lone.afterHTML('<b>x</b>');
      try { document.documentElement.appendHTML('<p>x</p>'); } catch (e) { out.push(e.name); }
      try { document.body.parentNode.firstChild.afterHTML('<p>x</p>'); } catch (e) { out.push(e.name); }
      out.push(Object.getOwnPropertyNames(Element.prototype).filter(function (n) { return /HTML/.test(n); }).sort().join(' '));
      out.push(Object.getOwnPropertyNames(ShadowRoot.prototype).filter(function (n) { return /HTML/.test(n); }).sort().join(' '));
      console.log('out ' + out.join('|'));
    </script>`,
    );
    const out = (await page.until('out')).split('|');
    assert.equal(out[0], '<i>p</i><u>b</u><p id="m">m</p><s>f</s><b>a</b>');
    assert.equal(out[1], '<i>p</i><u>b</u><q>r</q><s>f</s><b>a</b>');
    assert.equal(out[2], '0', 'an Unsafe script runs only when asked');
    assert.equal(out[3], '1');
    assert.equal(out[4], '1,0', "a template's contents take it");
    assert.equal(out[5], 'HierarchyRequestError');
    assert.equal(out[6], 'HierarchyRequestError');
    assert.equal(
      out[7],
      'afterHTML afterHTMLUnsafe appendHTML appendHTMLUnsafe beforeHTML beforeHTMLUnsafe getHTML innerHTML insertAdjacentHTML outerHTML prependHTML prependHTMLUnsafe replaceWithHTML replaceWithHTMLUnsafe setHTML setHTMLUnsafe streamAfterHTML streamAfterHTMLUnsafe streamAppendHTML streamAppendHTMLUnsafe streamBeforeHTML streamBeforeHTMLUnsafe streamHTML streamHTMLUnsafe streamPrependHTML streamPrependHTMLUnsafe streamReplaceWithHTML streamReplaceWithHTMLUnsafe',
    );
    assert.equal(
      out[8],
      'appendHTML appendHTMLUnsafe getHTML innerHTML prependHTML prependHTMLUnsafe setHTML setHTMLUnsafe streamAppendHTML streamAppendHTMLUnsafe streamHTML streamHTMLUnsafe streamPrependHTML streamPrependHTMLUnsafe',
    );
    page.unmount();
  },
);

scripted(
  'a stream of HTML puts in what each chunk settles, before the child it was made to go before, and errors when that child moves',
  async () => {
    const page = await policed(
      '',
      `<div id="d"><p id="m">m</p></div><div id="e"><i id="k">k</i></div><script>
      (async function () {
        var out = [], d = document.getElementById('d'), m = document.getElementById('m');
        var w = m.streamBeforeHTML().getWriter();
        await w.write('<b>one</b><b>tw');
        out.push(d.innerHTML);
        await w.write('o</b><scr');
        await w.write('ipt>window.ran = 1<\\/script>');
        await w.close();
        out.push(d.innerHTML.replace(/<script>.*<\\/script>/, 'S') + ',' + (window.ran || 0));
        var s = d.streamHTML();
        out.push(String(d.childNodes.length));
        var sw = s.getWriter(); await sw.write('<u>x</u>'); await sw.close();
        out.push(d.innerHTML);
        var e = document.getElementById('e'), k = document.getElementById('k');
        var w2 = e.streamPrependHTML().getWriter();
        k.remove();
        try { await w2.write('<b>z</b>'); } catch (err) { out.push(err.name); }
        var w3 = document.getElementById('e').streamAppendHTMLUnsafe({ runScripts: true }).getWriter();
        await w3.write('<script>window.ran = 2<\\/script>');
        await w3.close();
        out.push(String(window.ran));
        console.log('out ' + out.join('|'));
      })();
    </script>`,
    );
    const out = (await page.until('out')).split('|');
    assert.equal(
      out[0],
      '<b>one</b><p id="m">m</p>',
      'an open last node waits',
    );
    assert.equal(
      out[1],
      '<b>one</b><b>two</b><p id="m">m</p>,0',
      'a safe stream keeps no script',
    );
    assert.equal(out[2], '0', 'streamHTML empties the node at once');
    assert.equal(out[3], '<u>x</u>');
    assert.equal(out[4], 'HierarchyRequestError');
    assert.equal(out[5], '2');
    page.unmount();
  },
);

scripted(
  'a <template for> streamed in patches the markers already in the document, and one with no markers is put in inert',
  async () => {
    const page = await policed(
      '',
      `<section id="s"><?start name="r">Loading…<?end></section><div id="m"><?marker name="k"></div><script>
      (async function () {
        var out = [], s = document.getElementById('s'), m = document.getElementById('m');
        out.push(s.firstChild.nodeType + ',' + s.firstChild.target + ',' + s.firstChild.data);
        var w = document.body.streamAppendHTMLUnsafe().getWriter();
        await w.write('<template for="r"><p>H');
        await w.write('i</p></template><template for="k"><b>k</b></template><template for="none">x</template>');
        await w.close();
        out.push(s.innerHTML);
        out.push(m.innerHTML);
        out.push(document.querySelectorAll('template[for]').length);
        m.appendHTMLUnsafe('<?marker name="z">');
        m.afterHTMLUnsafe('<template for="z"><i>z</i></template>');
        out.push(m.innerHTML);
        console.log('out ' + out.join('|'));
      })();
    </script>`,
    );
    const out = (await page.until('out')).split('|');
    assert.equal(out[0], '7,start,name="r"');
    assert.equal(out[1], '<p>Hi</p>');
    assert.equal(out[2], '<b>k</b>');
    assert.equal(out[3], '1', 'the unmatched template stays');
    // what an insertion method parses patches its own markers alone
    assert.equal(out[4], '<b>k</b><?marker name="z"?>');
    page.unmount();
  },
);

scripted(
  'a fragment parsed for a document whose scripts run holds a <noscript> as text, and one a page made has no scripts to run',
  async () => {
    const page = await policed(
      '',
      `<div id="d"></div><script>
      var out = [], d = document.getElementById('d');
      var shape = function (el) {
        return el.childNodes.length + ' ' + JSON.stringify(el.firstChild.textContent);
      };
      d.setHTMLUnsafe('<noscript><p>x</noscript>y');
      out.push(shape(d));
      d.innerHTML = '<noscript><p>x</noscript>y';
      out.push(shape(d));
      d.setHTML('<noscript><p>x</noscript>y');
      out.push(d.innerHTML);
      var made = document.implementation.createHTMLDocument('');
      made.body.innerHTML = '<noscript><p>x</noscript>y';
      out.push(made.body.firstChild.firstChild.nodeName);
      console.log('out ' + out.join('|'));
    </script>`,
    );
    assert.equal(
      await page.until('out'),
      ['2 "<p>x"', '2 "<p>x"', 'y', 'P'].join('|'),
    );
    page.unmount();
  },
);

scripted(
  'a stream puts in a last node that is closed at once, and a template patches the marker a page moved or renamed meanwhile',
  async () => {
    // WPT's template-for-duplicate-scope-and-mutations
    const page = await policed(
      '',
      `<div id="c"></div><script>
      (async function () {
        var out = [], c = document.getElementById('c');
        var w = c.streamAppendHTMLUnsafe().getWriter();
        await w.write('<i id="a"><?marker name="d"></i><i id="b"><?marker name="d"></i>');
        out.push(c.childNodes.length);
        var a = c.querySelector('#a'), b = c.querySelector('#b');
        c.insertBefore(b, a);
        await w.write('<template for="d">in</template>text');
        out.push(c.childNodes.length);
        await w.close();
        out.push(b.textContent, a.textContent, c.lastChild.data);
        console.log('out ' + out.join('|'));
      })();
    </script>`,
    );
    // the template in the markers' place, and the text at once (HTML
    // 13.2.6.1, "flush pending text")
    assert.equal(await page.until('out'), '2|3|in||text');
    page.unmount();
  },
);

scripted(
  'a sanitizer judges the template a shadow root was declared by, and a policy is handed a copy of it',
  async () => {
    const page = await policed(
      '',
      `<div id="d"></div><script>
      var out = [], d = document.getElementById('d');
      var html = '<p><template shadowrootmode="open"><b>s</b></template>l</p>';
      var show = function () {
        var p = d.firstElementChild;
        out.push((p && p.shadowRoot ? p.shadowRoot.innerHTML : '-') + ' ' + d.innerHTML);
      };
      d.setHTMLUnsafe(html, { sanitizer: {} }); show();
      d.setHTMLUnsafe(html, { sanitizer: { removeElements: ['template'] } }); show();
      d.setHTMLUnsafe(html, { sanitizer: { replaceWithChildrenElements: ['template'] } }); show();
      d.setHTMLUnsafe(html, { sanitizer: { removeAttributes: ['shadowrootmode'] } }); show();
      console.log('out ' + out.join('|'));
    </script>`,
    );
    assert.deepEqual((await page.until('out')).split('|'), [
      '<b>s</b> <p>l</p>',
      '- <p>l</p>',
      '- <p>l</p>',
      '- <p><template><b>s</b></template>l</p>',
    ]);
    page.unmount();
  },
);

test('sanitizeNodes: no animation of an href is kept, whatever its prefix', () => {
  const nodes = parseFragment(
    '<svg><set attributeName="y:href"></set><set attributeName="a:href:b"></set></svg>',
  );
  const kept = sanitizeNodes(nodes, { comments: false, javascriptURLs: false });
  assert.equal(
    getOuterHTML(kept),
    '<svg><set/><set attributeName="a:href:b"/></svg>',
  );
});
