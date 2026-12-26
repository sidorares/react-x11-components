// <Html scripts>' join of two blocks of other white space, as Chromium and
// Gecko join them (WPT's `editing/other/join-different-white-space-style-*`):
// the second block's first line alone moves, in a `<span>` that keeps its
// white space (or on its element, where it is one), where the editing specification's reference moves all of
// it. A `<pre>`'s white space stays its element's, as `editing/run` has it,
// and only its first line moves, with no `<span>`.
// And the selection's boundary checks and `selectAllChildren` (Selection API).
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
async function inPage(code: string, head = ''): Promise<unknown> {
  const page = await scriptedPage(
    `${head}<div id="host" contenteditable></div><script>
     var host = document.getElementById('host');
     /** A join by delete with the caret at the start of the second
      *  block's first text, as Backspace there joins them. */
     function join(html) {
       host.innerHTML = html;
       var text = host.querySelector('[data-at]');
       var at = text.firstChild;
       while (at && at.nodeType != 3) at = at.firstChild;
       getSelection().collapse(at, 0);
       document.execCommand('delete');
       return host.innerHTML;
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

test('a block of other white space gives up its first line, in a span that keeps it', async () => {
  const out = await inPage(
    `return [
       join('<div>abc</div><div data-at style="white-space:pre">def\\nghi</div>'),
       join('<div>abc</div><div data-at style="white-space:pre-wrap">def<br>ghi</div>'),
       join('<div>abc</div><div data-at style="white-space:pre"><b>def\\nghi</b></div>'),
       join('<div>abc</div><div data-at style="white-space:pre">def</div>'),
     ];`,
  );
  assert.deepEqual(out, [
    '<div>abc<span style="white-space:pre">def</span></div><div data-at="" style="white-space:pre">ghi</div>',
    '<div>abc<span style="white-space:pre-wrap">def</span></div><div data-at="" style="white-space:pre-wrap">ghi</div>',
    '<div>abc<b style="white-space: pre;">def</b></div><div data-at="" style="white-space:pre"><b>ghi</b></div>',
    '<div>abc<span style="white-space:pre">def</span></div>',
  ]);
});

test('a line after a block, in an element of its own white space, moves into the block keeping it', async () => {
  const out = await inPage(
    `return [
       join('<div style="white-space:pre">abc</div><b data-at>def</b>'),
       join('<div>abc</div><span data-at style="white-space:pre">def\\nghi</span>'),
       join('<div>abc</div><span data-at class="keep"><b>def\\nghi</b>jkl</span>'),
     ];`,
    '<style>.keep { white-space: pre-line }</style>',
  );
  assert.deepEqual(out, [
    '<div style="white-space:pre">abc<b data-at="" style="white-space: normal;">def</b></div>',
    '<div>abc<span data-at="" style="white-space:pre">def</span></div><span data-at="" style="white-space:pre">ghi</span>',
    '<div>abc<span data-at="" class="keep" style="white-space: pre-line;"><b>def</b></span></div><span data-at="" class="keep"><b>ghi</b>jkl</span>',
  ]);
});

test("a line that joins a block's ends at a <br> inside an inline element, which is split there", async () => {
  // the reference looked for the break among the block's own children, and
  // moved every line the <b> holds
  const out = await inPage(
    `return [
       join('abc<div data-at><b>def<br>ghi</b></div>'),
       join('abc<div data-at><i><b>def<br></b></i>ghi</div>'),
       join('abc<div data-at><b>def</b><br>ghi</div>'),
       join('abc<div data-at><b>def<br></b></div>'),
       join('abc<div data-at><b>d<span contenteditable="false">e<br>f</span>g</b>h</div>'),
       emptyLine('abc<div><b><br></b></div>'),
       emptyLine('abc<div><i><b><br>ghi</b></i></div>'),
     ];
     function emptyLine(html) {
       host.innerHTML = html;
       getSelection().collapse(host, 1);
       document.execCommand('forwarddelete');
       return host.innerHTML;
     }`,
  );
  assert.deepEqual(out, [
    'abc<b>def</b><div data-at=""><b>ghi</b></div>',
    'abc<i><b>def</b></i><div data-at="">ghi</div>',
    'abc<b>def</b><div data-at="">ghi</div>',
    'abc<b>def</b>',
    // what is not editable is on its line whole, whatever breaks it holds
    'abc<b>d<span contenteditable="false">e<br>f</span>g</b>h',
    // a break that begins an element leaves no empty copy of it
    'abc',
    'abc<br><div><i><b>ghi</b></i></div>',
  ]);
});

test('blocks of one white space join as the reference joins them, and a <pre> gives up its first line alone, keeping no white space', async () => {
  // WPT's join-pre-and-other-block: the line moves with no <span>, and what
  // is after it stays in its block
  const out = await inPage(
    `return [
       join('<div>abc</div><div data-at>def<br>ghi</div>'),
       join('<div>abc</div><pre data-at>def</pre>'),
       join('<div>abc</div><pre data-at>def\\nghi</pre>'),
       join('<div>abc</div><pre data-at><b>def<br>ghi</b></pre>'),
       join('<pre>abc</pre><div data-at>def<br>ghi</div>'),
     ];`,
  );
  assert.deepEqual(out, [
    '<div>abcdef<br>ghi</div>',
    '<div>abcdef</div>',
    '<div>abcdef</div><pre data-at="">ghi</pre>',
    '<div>abc<b>def</b></div><pre data-at=""><b>ghi</b></pre>',
    '<pre>abcdef</pre><div data-at="">ghi</div>',
  ]);
});

test('text inserted at a caret in an element that can hold nothing goes before it, at the end of the text on its line', async () => {
  // WPT's insert-text-in-void-element: nothing went in, with true answered
  const out = await inPage(
    `var into = function (html, selector) {
       host.innerHTML = html;
       getSelection().collapse(host.querySelector(selector), 0);
       document.execCommand('insertText', false, 'xy');
       return host.innerHTML;
     };
     return [
       into('<div><img></div>', 'img'),
       into('<div>abc<img>def</div>', 'img'),
       into('<div><b>abc</b><img></div>', 'img'),
       into('<div>abc<b></b><img></div>', 'img'),
       into('<div><a href="x">abc</a><img></div>', 'img'),
       into('<div><b>abc</b><hr></div>', 'hr'),
       into('<div><br>def</div>', 'br'),
     ];`,
  );
  assert.deepEqual(out, [
    '<div>xy<img></div>',
    '<div>abcxy<img>def</div>',
    '<div><b>abcxy</b><img></div>',
    '<div>abcxy<b></b><img></div>',
    // a link keeps to its text, and a rule is on no line
    '<div><a href="x">abc</a>xy<img></div>',
    '<div><b>abc</b>xy<hr></div>',
    '<div>xy<br>def</div>',
  ]);
});

test('a selection’s offset in a processing instruction counts its data, and selectAllChildren its children', async () => {
  const out = await inPage(
    `var pi = document.createProcessingInstruction('t', 'abcd');
     host.append(pi);
     var s = getSelection();
     s.collapse(pi, 3);
     var at = s.focusOffset;
     var t = document.createTextNode('xyz');
     host.append(t);
     s.selectAllChildren(t);
     return [at, s.anchorOffset, s.focusOffset];`,
  );
  assert.deepEqual(out, [3, 0, 0]);
});

test('a run of white space an edit makes canonical is the browsers’ sequence, and white-space: nowrap keeps the reference’s', async () => {
  const out = await inPage(
    `function typed(html, offset, command, value) {
       host.innerHTML = html;
       var text = host.firstChild;
       while (text.nodeType != 3) text = text.firstChild;
       getSelection().collapse(text, offset);
       document.execCommand(command || 'insertText', false, value === undefined ? ' ' : value);
       return host.innerHTML;
     }
     var out = [
       typed('ab', 1),
       typed('a b', 2),
       typed('a&nbsp; b', 3),
       typed('a&nbsp; &nbsp;b', 4),
       typed('a&nbsp;', 2),
       typed('<div>a&nbsp;&nbsp;&nbsp; b</div>', 3, 'insertParagraph', ''),
     ];
     host.style.whiteSpace = 'nowrap';
     out.push(typed('a&nbsp;', 2));
     return out;`,
  );
  assert.deepEqual(out, [
    'a b',
    // a no-break space first, alternating
    'a&nbsp; b',
    'a&nbsp; &nbsp;b',
    'a&nbsp; &nbsp; b',
    // and one last where the line ends
    'a&nbsp;&nbsp;',
    // the run a split leaves at a block's end, made canonical again
    '<div>a&nbsp;&nbsp;</div><div>&nbsp; b</div>',
    // under nowrap, the reference's, as Chromium has it
    'a &nbsp;',
  ]);
});

test('a space typed between inline elements rebalances the text it goes in alone, and ends it with a no-break space', async () => {
  // the reference's walk went on into the text of the next element (WPT's
  // chrome-compat inserttext)
  const out = await inPage(
    `function typed(html, value) {
       host.innerHTML = html;
       var text = host.querySelector('span').firstChild;
       getSelection().collapse(text, text.length);
       document.execCommand('insertText', false, value);
       return host.innerHTML;
     }
     return [
       typed('a<span>b&nbsp;</span>c', ' '),
       typed('a<span>b</span>&nbsp;c', ' '),
       typed('a<span>b</span> c', ' '),
       typed('a<span>b</span><i contenteditable="false">c</i>', ' '),
       typed('a<span>b </span>&nbsp;c', ''),
     ];`,
  );
  assert.deepEqual(out, [
    'a<span>b&nbsp;&nbsp;</span>c',
    'a<span>b&nbsp;</span>&nbsp;c',
    'a<span>b&nbsp;</span> c',
    'a<span>b&nbsp;</span><i contenteditable="false">c</i>',
    // and an empty string at a caret changes nothing
    'a<span>b </span>&nbsp;c',
  ]);
});

test('an insertion at a caret leaves a run of no-break spaces as it is, and rebalances only what the browsers rebalance', async () => {
  const out = await inPage(
    `function inserted(html, offset, command, value) {
       host.innerHTML = html;
       var text = host.firstChild;
       while (text.nodeType != 3) text = text.firstChild;
       getSelection().collapse(text, offset);
       document.execCommand(command, false, value || '');
       return host.innerHTML;
     }
     return [
       inserted('<div>a&nbsp;&nbsp;&nbsp;&nbsp;b</div>', 3, 'insertParagraph'),
       inserted('a&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;b', 2, 'insertLineBreak'),
       inserted('a&nbsp;&nbsp;&nbsp;&nbsp;b', 4, 'insertImage', 'x'),
       inserted('a&nbsp;&nbsp;&nbsp;&nbsp;b', 3, 'insertHTML', '<i>i</i>'),
       inserted('<div>abc </div>', 3, 'insertParagraph'),
       inserted('<div>abc  </div>', 3, 'insertLineBreak'),
     ];`,
  );
  assert.deepEqual(out, [
    // a split leaves both halves of the run as they are
    '<div>a&nbsp;&nbsp;</div><div>&nbsp;&nbsp;b</div>',
    // a line break rebalances the line it starts and not the one it ends
    'a&nbsp;<br>&nbsp; &nbsp; b',
    // an element put in rebalances the text before it, ending with a
    // no-break space, and leaves the text after it
    'a&nbsp; &nbsp;<img src="x">&nbsp;b',
    'a&nbsp;&nbsp;<i>i</i>&nbsp;&nbsp;b',
    // and a space that collapses is taken out as the reference has it
    '<div>abc</div><div><br></div>',
    '<div>abc<br><br></div>',
  ]);
});

test('a deletion that leaves a line ending in a no-break space, or nothing on a line in an inline element, keeps the line as the browsers do', async () => {
  // the line the <b> was on went with it, and the <br> after a no-break
  // space, which holds the line by itself, stayed (WPT's
  // delete-chars-following-collapsible-white-space)
  const out = await inPage(
    `function deleted(html, data, from, command) {
       host.innerHTML = html;
       var walk = document.createTreeWalker(host, 4), text;
       while ((text = walk.nextNode()) && text.data != data);
       getSelection().setBaseAndExtent(text, from, text, command ? from : text.length);
       document.execCommand(command || 'delete');
       return host.innerHTML;
     }
     return [
       deleted('<p>abc</p><b> d</b>', ' d', 2, 'delete'),
       deleted('<p>abc</p><i><b>d</b></i><p>e</p>', 'd', 0, 'forwardDelete'),
       deleted('<p>abc</p><b>def</b><p>e</p>', 'def', 0),
       deleted('<p>abc d<br></p>', 'abc d', 5, 'delete'),
       deleted('<p>abc def<br></p>', 'abc def', 4),
       deleted('<p>a<b>d</b>c</p>', 'd', 1, 'delete'),
     ];`,
  );
  assert.deepEqual(out, [
    '<p>abc</p><b><br></b>',
    '<p>abc</p><i><b><br></b></i><p>e</p>',
    '<p>abc</p><b><br></b><p>e</p>',
    '<p>abc&nbsp;</p>',
    '<p>abc&nbsp;</p>',
    // where the line holds more, nothing is put in
    '<p>ac</p>',
  ]);
});

test('a tab a page inserts as text stays a tab, though it is drawn as a space', async () => {
  // WPT's editing/run/inserttext: a join in indented markup reads one as a
  // space, and an insertion put a space in its place
  const out = await inPage(
    `host.innerHTML = 'foobar';
     getSelection().collapse(host.firstChild, 3);
     document.execCommand('insertText', false, '\\t');
     return [host.innerHTML];`,
  );
  assert.deepEqual(out, ['foo\tbar']);
});
