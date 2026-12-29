// <Html scripts>' editing commands where the browsers keep more of what was
// there than the editing specification's reference does: the elements a
// deleted text was in, in the order they were, for what is typed over it; the
// text a caret was in, across a deletion; and `formatBlock` with a quotation
// or a section. WPT's `editing/run` and `editing/whitespaces` hold the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What a function of the page's comes to, through JSON. */
async function inPage(code: string): Promise<unknown> {
  const page = await scriptedPage(
    `<!DOCTYPE html><div id="host" contenteditable></div><script>
     var host = document.getElementById('host');
     /** The host holding \`html\`, its selection from the first \`[\` to the
      *  \`]\`, each in a text, or at a \`|\`; the commands run in turn. */
     function edit(html, ...commands) {
       host.innerHTML = html;
       var walk = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
       var ends = [];
       for (var t = walk.nextNode(); t; t = walk.nextNode()) {
         for (var at; (at = t.data.search(/[\\[\\]|]/)) >= 0; ) {
           t.deleteData(at, 1);
           ends.push([t, at]);
         }
       }
       var from = ends[0] || [host.querySelector('[data-at]'), 0];
       var to = ends[1] || from;
       getSelection().setBaseAndExtent(...from, ...to);
       for (var [name, value] of commands) document.execCommand(name, false, value);
       return host.innerHTML;
     }
     /** Where the caret is: its text, or its element's name, and offset. */
     function caret() {
       var s = getSelection();
       var n = s.focusNode;
       return (n.nodeType == 3 ? '"' + n.data.replace(/\\xa0/g, '_') + '"' : n.localName) + ' ' + s.focusOffset;
     }
     var out;
     try { out = (function () {${code}})(); } catch (e) { out = 'threw ' + e; }
     console.log('out ' + JSON.stringify(out));
     </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

test('what is typed over a selection is in the elements it was in, nested as they were', async () => {
  assert.deepEqual(
    await inPage(
      `var typed = [['delete'], ['insertText', 'd'], ['insertText', 'e']];
       return [
         edit('<div>abc<b><i>[def]</i></b>ghi</div>', ...typed),
         edit('<div>abc<i><b>[def]</b></i>ghi</div>', ...typed),
         edit('<div>abc<u><i><b>[def]</b></i></u>ghi</div>', ...typed),
         // beside what is left of them, in it, whatever was before them
         edit('<div>abc[<s></s><b><i>de]f</i></b>ghi</div>', ...typed.slice(1)),
         edit('<div>abc[<s></s><i><b>de]f</b></i>ghi</div>', ...typed.slice(1)),
         // an image has no style to go on in
         edit('<div>abc[<b><img>def</b>]ghi</div>', ...typed),
         // no elements to go by: the reference's order
         edit('<div>abc|</div>', ['bold'], ['italic'], ['insertText', 'd']),
       ];`,
    ),
    [
      '<div>abc<b><i>de</i></b>ghi</div>',
      '<div>abc<i><b>de</b></i>ghi</div>',
      '<div>abc<u><i><b>de</b></i></u>ghi</div>',
      '<div>abc<b><i>def</i></b>ghi</div>',
      '<div>abc<i><b>def</b></i>ghi</div>',
      '<div>abcdeghi</div>',
      '<div>abc<i><b>d</b></i></div>',
    ],
  );
});

test('Enter over a selection goes on in its style in the new paragraph', async () => {
  assert.deepEqual(
    await inPage(
      `var typed = [['insertParagraph'], ['insertText', 'd'], ['insertText', 'e']];
       return [
         edit('<div>abc<b>[def]</b>ghi</div>', ...typed),
         edit('<div>abc<b><i>[def]</i></b></div>', ...typed),
         edit('<div>abc[def]ghi</div>', ...typed),
         edit('<div>abc|ghi</div>', ...typed),
       ];`,
    ),
    [
      '<div>abc</div><div><b>de</b>ghi</div>',
      '<div>abc</div><div><b><i>de</i></b></div>',
      '<div>abc</div><div>deghi</div>',
      '<div>abc</div><div>deghi</div>',
    ],
  );
});

test('a deletion from a caret in a text leaves the caret in it', async () => {
  assert.deepEqual(
    await inPage(
      `return [
         [edit('&nbsp;|b', ['delete']), caret()],
         [edit('&nbsp;|&nbsp;b', ['delete']), caret()],
         [edit('|&nbsp;b', ['forwardDelete']), caret()],
         [edit('a|b', ['delete']), caret()],
         // joined blocks: at the end of the text before
         [edit('<p>foo</p><p><i>|bar</i></p>', ['delete']), caret()],
         [edit('<p>foo|</p><p><i>bar</i></p>', ['forwardDelete']), caret()],
       ];`,
    ),
    [
      ['b', '"b" 0'],
      ['&nbsp;b', '"_b" 0'],
      ['b', '"b" 0'],
      ['b', '"b" 0'],
      ['<p>foo<i>bar</i></p>', '"foo" 3'],
      ['<p>foo<i>bar</i></p>', '"foo" 3'],
    ],
  );
});

test('formatBlock makes a quotation or a section of a block, and a paragraph of either', async () => {
  assert.deepEqual(
    await inPage(
      `var as = (html, name) => {
         var out = edit(html, ['formatBlock', name]);
         return [out, document.queryCommandValue('formatBlock')];
       };
       return [
         as('<p>[foo]</p>', '<blockquote>'),
         as('<p>[foo]</p>', 'blockquote'),
         as('<blockquote>[foo]</blockquote>', '<p>'),
         as('<p>[foo</p><p>bar]</p><p>baz</p>', '<blockquote>'),
         as('<blockquote><p>[foo]</p><p>bar</p></blockquote>', '<blockquote>'),
         as('<section>[foo]</section>', '<article>'),
         as('<p>[foo]</p>', '<table>'),
       ];`,
    ),
    [
      ['<blockquote>foo</blockquote>', 'blockquote'],
      ['<blockquote>foo</blockquote>', 'blockquote'],
      ['<p>foo</p>', 'p'],
      [
        '<blockquote>foo</blockquote><blockquote>bar</blockquote><p>baz</p>',
        'blockquote',
      ],
      [
        '<blockquote><blockquote>foo</blockquote><p>bar</p></blockquote>',
        'blockquote',
      ],
      ['<article>foo</article>', 'article'],
      ['<p>foo</p>', 'p'],
    ],
  );
});

test('a list made of an empty paragraph has what is typed next in its item', async () => {
  assert.deepEqual(
    await inPage(
      `return [
         edit('<p data-at></p>', ['insertUnorderedList'], ['insertText', 'abc']),
         edit('<p>|foo</p>', ['insertOrderedList'], ['insertText', 'abc']),
       ];`,
    ),
    ['<ul><li data-at="">abc</li></ul>', '<ol><li>abcfoo</li></ol>'],
  );
});
