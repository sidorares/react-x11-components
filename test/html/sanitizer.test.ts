// The HTML Sanitizer API: `Sanitizer`'s configuration, and what `setHTML`,
// `setHTMLUnsafe` and `Document.parseHTML` keep of what they parse.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseFragment } from '../../src/html/index.js';
import { sanitizeNodes } from '../../src/html/sanitize.js';
import { policed, scripted } from './csp-harness.js';
import { getOuterHTML } from 'domutils';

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

test('sanitizeNodes: an SVG attribute the parser keeps in lower case matches the configuration in its own case', () => {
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
