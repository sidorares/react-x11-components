// HTML's serialization of a fragment (HTML 13.3), which `innerHTML`,
// `outerHTML` and `getHTML()` read: WPT's
// html/syntax/serializing-html-fragments is the check, and these are the
// rules dom-serializer, which was this before, had otherwise.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Document, Element, ProcessingInstruction, Text } from 'domhandler';

import { parseFragment } from '../../src/html/dom.js';
import { serializeHtml } from '../../src/html/scripts/serialize.js';

const inner = (html: string, scripting = true): string => {
  const holder = new Element('div', {}, parseFragment(html));
  for (const kid of holder.children) kid.parent = holder;
  return serializeHtml(holder, false, {
    scripting,
    doctypeName: () => 'html',
  });
};

test('an attribute escapes `<` and `>` as well as `&`, U+00A0 and `"`, and text its `<` and `>`', () => {
  assert.equal(
    inner('<a b="&lt;&gt;&amp;&quot;&nbsp;">x&lt;y&gt;&nbsp;</a>'),
    '<a b="&lt;&gt;&amp;&quot;&nbsp;">x&lt;y&gt;&nbsp;</a>',
  );
});

test('an SVG or MathML element is written with its end tag, and its adjusted attributes in their case', () => {
  assert.equal(
    inner('<svg viewBox="0 0 1 1" xlink:href="a"><path/></svg><math></math>'),
    '<svg viewBox="0 0 1 1" xlink:href="a"><path></path></svg><math></math>',
  );
});

test('a void element is written with no end tag, and what one holds as nothing', () => {
  assert.equal(inner('<br><img src="a">'), '<br><img src="a">');
  const br = new Element('br', {}, [new Text('x')]);
  br.children[0].parent = br;
  assert.equal(
    serializeHtml(br, false, { scripting: true, doctypeName: () => '' }),
    '',
  );
  assert.equal(
    serializeHtml(br, true, { scripting: true, doctypeName: () => '' }),
    '<br>',
  );
});

test("a <noscript>'s text is written as it is only where scripting is on, and never in a template's content", () => {
  /** An element holding the text `<b>`, in a `<div>`. */
  const holding = (...names: string[]): Element => {
    let node: Element | Text = new Text('<b>');
    for (const name of [...names].reverse()) {
      const el: Element = new Element(name, {}, [node]);
      node.parent = el;
      node = el;
    }
    const div = new Element('div', {}, [node]);
    node.parent = div;
    return div;
  };
  const write = (el: Element, scripting: boolean): string =>
    serializeHtml(el, false, { scripting, doctypeName: () => '' });
  assert.equal(write(holding('noscript'), true), '<noscript><b></noscript>');
  assert.equal(
    write(holding('noscript'), false),
    '<noscript>&lt;b&gt;</noscript>',
  );
  assert.equal(
    write(holding('template', 'noscript'), true),
    '<template><noscript>&lt;b&gt;</noscript></template>',
  );
  // a script's text, and a style's, as they are anywhere
  assert.equal(write(holding('script'), false), '<script><b></script>');
  assert.equal(write(holding('style'), false), '<style><b></style>');
});

test('a processing instruction is `<?target data?>`, and a doctype `<!DOCTYPE name>`', () => {
  const pi = new ProcessingInstruction('?target', 'data');
  const empty = new ProcessingInstruction('?target', '');
  const doctype = new ProcessingInstruction('!doctype', '!DOCTYPE html');
  const doc = new Document([doctype, pi, empty]);
  for (const kid of doc.children) kid.parent = doc;
  assert.equal(
    serializeHtml(doc, false, {
      scripting: true,
      doctypeName: () => 'html',
    }),
    '<!DOCTYPE html><?target data?><?target ?>',
  );
});
