// <Html scripts>' insertParagraph where what a paragraph is split from is
// laid out inline, as Chromium has it (WPT's tentative
// `editing/other/insertparagraph-with-white-space-style`): an editing host
// laid out inline takes a line break, or a line feed where its white space
// keeps one, and a <div> or a <p> laid out inline is a part of a line,
// which is wrapped in a <div> and split, the element with it.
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
    `<div id="host" contenteditable></div><script>
     var host = document.getElementById('host');
     var out;
     try { out = (function () {${code}})(); } catch (e) { out = 'threw ' + e; }
     console.log('out ' + JSON.stringify(out));
     </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}
test('text typed on an empty line takes the place of the break that held it, and one after what it replaces stays', async () => {
  // WPT's inserttext-before-unnecessary-linebreak, and a `plaintext-only`
  // host's typing, which is the command's
  const out = await inPage(
    `var typed = function (html, setup) {
       host.innerHTML = html;
       setup(host.querySelector('p'));
       document.execCommand('insertText', false, 'x y');
       return host.innerHTML;
     };
     var caret = function (o) { return function (p) { getSelection().collapse(p, o); }; };
     var all = [
       typed('<p>abc<br><br></p>', caret(2)),
       typed('<p>abc<br></p>', caret(1)),
       typed('<p>abc<br></p>', function (p) { getSelection().selectAllChildren(p); getSelection().extend(p, 1); }),
       typed('<p><br><i>b</i></p>', caret(0)),
     ];
     host.contentEditable = 'plaintext-only';
     all.push(typed('<p>abc<br><br></p>', caret(2)));
     host.style.whiteSpace = 'pre';
     all.push(typed('<p>abc\\n\\n</p>', function (p) { getSelection().collapse(p.firstChild, 4); }));
     return all;`,
  );
  assert.deepEqual(out, [
    '<p>abc<br>x y</p>',
    '<p>abcx y<br></p>',
    '<p>x y<br></p>',
    // a break something follows is a line's end, and stays
    '<p>x y<br><i>b</i></p>',
    '<p>abc<br>x y</p>',
    '<p>abc\nx y</p>',
  ]);
});

test('a paragraph in a host laid out inline is a line break, and one in an inline <div> splits it', async () => {
  const out = await inPage(
    `var at = function (html, where) {
       host.innerHTML = html;
       var text = host.querySelector('[data-at]') || host;
       while (text.firstChild) text = text.firstChild;
       getSelection().collapse(text, where);
       document.execCommand('insertParagraph');
       return host.innerHTML;
     };
     host.style.cssText = 'display:inline; white-space:pre';
     var inline = at('abc', 1);
     host.style.cssText = '';
     return [inline,
       at('<div data-at style="display:inline">abc</div>', 1),
       at('<p data-at style="display:inline-block">abc</p>', 1)];`,
  );
  assert.deepEqual(out, [
    'a\nbc',
    '<div><div data-at="" style="display:inline">a</div></div><div><div data-at="" style="display:inline">bc</div></div>',
    '<div><p data-at="" style="display:inline-block">a</p></div><div><p data-at="" style="display:inline-block">bc</p></div>',
  ]);
});

test('the empty half of a paragraph split at the edge of its inline elements goes on in them, and what is typed there with it', async () => {
  // Enter at the end of a bold line started a plain one (WPT's
  // `editing/run/insertparagraph`)
  const out = await inPage(
    `var at = function (html, where, text) {
       host.innerHTML = html;
       var node = host.querySelector('[data-at]').firstChild;
       getSelection().collapse(node, where);
       document.execCommand('insertParagraph');
       var split = host.innerHTML;
       if (text) document.execCommand('insertText', false, text);
       return text ? host.innerHTML : split;
     };
     return [
       at('<p><i><b data-at id="x">foo</b></i></p>', 3),
       at('<p><b data-at>foo</b></p>', 3, 'a'),
       at('<p><b data-at>foo</b></p>', 0),
       at('<p><b data-at>foo</b></p>', 0, 'a'),
       at('<p><b data-at>foo</b></p>', 1, 'a'),
       at('<p><a href="x" data-at>foo</a></p>', 3),
       at('<p><a href="x"><b data-at>foo</b></a></p>', 3),
       at('<p><b><meter data-at>foo</meter></b></p>', 0),
       at('<p style="display:inline" data-at>foo</p>', 3),
     ];`,
  );
  assert.deepEqual(out, [
    '<p><i><b data-at="" id="x">foo</b></i></p><p><i><b data-at=""><br></b></i></p>',
    '<p><b data-at="">foo</b></p><p><b data-at="">a</b></p>',
    '<p><b data-at=""><br></b></p><p><b data-at="">foo</b></p>',
    '<p><b data-at=""><br></b></p><p><b data-at="">afoo</b></p>',
    '<p><b data-at="">f</b></p><p><b data-at="">aoo</b></p>',
    // a link ends with its text, and what is in it with it
    '<p><a href="x" data-at="">foo</a></p><p><br></p>',
    '<p><a href="x"><b data-at="">foo</b></a></p><p><br></p>',
    // and a widget is in one half alone (WPT's
    // insertparagraph-in-non-splittable-element)
    '<p><b><br></b></p><p><b><meter data-at="">foo</meter></b></p>',
    // a paragraph laid out inline is split itself, and not copied in its
    // copy (WPT's insertparagraph-with-white-space-style)
    '<div><p style="display:inline" data-at="">foo</p></div>' +
      '<div><p style="display:inline" data-at=""><br></p></div>',
  ]);
});

test('Enter in an element that cannot be two breaks its line, or starts one beside it', async () => {
  // it was split in two, a table with no row before the table (WPT's
  // insertparagraph-in-non-splittable-element)
  const out = await inPage(
    `var at = function (html, selector) {
       host.innerHTML = html;
       getSelection().collapse(host.querySelector(selector), 0);
       document.execCommand('insertParagraph');
       return host.innerHTML;
     };
     return [
       at('<div><button>a</button></div>', 'button'),
       at('<div><fieldset><legend>a</legend></fieldset></div>', 'legend'),
       at('<table><caption>a</caption><tbody><tr><td>b</td></tr></tbody></table>', 'caption'),
       at('<div><select><option>a</option></select></div>', 'option'),
       at('<div><iframe srcdoc="a"></iframe></div>', 'iframe'),
       at('<div>a<wbr>b</div>', 'wbr'),
       at('<div><table><tbody><tr><td>a</td></tr></tbody></table></div>', 'tr'),
       (function () {
         host.innerHTML = '<table><tbody><tr><td>a</td></tr><tr><td>b</td></tr></tbody></table>';
         getSelection().setBaseAndExtent(host.querySelector('tbody'), 0, host.querySelector('tbody'), 1);
         document.execCommand('insertParagraph');
         return host.innerHTML;
       })(),
     ];`,
  );
  assert.deepEqual(out, [
    '<div><button><br>a</button></div>',
    '<div><fieldset><legend><br>a</legend></fieldset></div>',
    '<table><caption><br>a</caption><tbody><tr><td>b</td></tr></tbody></table>',
    '<div><br></div><div><select><option>a</option></select></div>',
    '<div><br></div><div><iframe srcdoc="a"></iframe></div>',
    '<div>a</div><div><wbr>b</div>',
    '<div><br></div><div><table><tbody><tr><td>a</td></tr></tbody></table></div>',
    // and a row selected is emptied, with nothing put in
    '<table><tbody><tr><td><br></td></tr><tr><td>b</td></tr></tbody></table>',
  ]);
});
