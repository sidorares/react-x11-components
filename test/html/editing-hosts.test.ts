// <Html scripts>' editing at the edges of an editing host: what it keeps once
// emptied, an inline block's own lines, an element with nothing in it, and a button's own Space (WPT's `editing/`).
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, fireEvent, screen } from 'react-x11/test';
import { XK_BACKSPACE, XK_SPACE } from 'react-x11/keysyms';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** The page's helpers: `out` writes a line, `caret` puts the caret at a
 *  text's or an element's offset, and `run` makes a command and says what
 *  `#host` then holds. */
const HELPERS = `
  var host = document.getElementById('host');
  function out(x) { console.log('out ' + JSON.stringify(x)); }
  function caret(node, at) { getSelection().collapse(node, at); }
  function last(node) { while (node.lastChild) node = node.lastChild; return node; }
  function run(name, value) { document.execCommand(name, false, value); return host.innerHTML; }`;

/** What a function of the page's comes to, through JSON. */
async function inPage(
  code: string,
  markup = '<div id="host" contenteditable></div>',
): Promise<unknown> {
  const page = await scriptedPage(
    `${markup}<script>${HELPERS}
     try { out((function () {${code}})()); } catch (e) { out('threw ' + e); }
     </script>`,
  );
  const said = JSON.parse(await page.until('out'));
  page.result.unmount();
  return said;
}

test('a deletion that empties an editing host leaves it a <br> and no inline element, and one of its blocks keeps its own', async () => {
  const said = await inPage(
    `return ['<span>a</span>', '<b><i>a</i></b>', '<p><b>a</b></p>',
             '<p>x</p><b>a</b>'].map(function (html) {
       host.innerHTML = html;
       caret(last(host), 1);
       return run('delete');
     });`,
  );
  assert.deepEqual(said, [
    '<br>',
    '<br>',
    '<p><b><br></b></p>',
    '<p>x</p><b><br></b>',
  ]);
});

test('a space a deletion leaves at the end of an inline-block editing host is kept, whatever text is after it', async () => {
  const said = await inPage(
    `host.textContent = 'a b';
     caret(host.firstChild, 3);
     return run('delete');`,
    '<span id="host" contenteditable style="display:inline-block"></span>text',
  );
  assert.strictEqual(said, 'a&nbsp;');
});

test('a line a deletion empties after a kept line feed is held by a <br>, which goes with the feed', async () => {
  const said = await inPage(
    `host.textContent = 'a\\nb\\nc';
     caret(host.firstChild, 5);
     return [run('delete'), run('delete'), run('delete')];`,
    '<pre id="host" contenteditable="plaintext-only"></pre>',
  );
  assert.deepEqual(said, ['a\nb\n<br>', 'a\nb', 'a\n<br>']);
});

test('what a deletion empties before a last line feed is held by the feed, with no <br> after it', async () => {
  // WPT's trailing-linebreak-of-inline-editing-host, 16 of whose subtests
  // were down since #4672: the <br> is for a caret after the feed
  const said = await inPage(
    `host.textContent = 'ab\\n';
     caret(host.firstChild, 2);
     var back = [run('delete'), run('delete'), run('delete')];
     host.textContent = 'ab\\n';
     var r = document.createRange();
     r.setStart(host.firstChild, 0); r.setEnd(host.firstChild, 2);
     getSelection().removeAllRanges(); getSelection().addRange(r);
     return back.concat(run('delete'));`,
    '<span id="host" contenteditable style="white-space: pre"></span>',
  );
  assert.deepEqual(said, ['a\n', '\n', '\n', '\n']);
});

test('an image deleted from among no-break spaces rebalances the text after it alone, and both where a space is among them', async () => {
  const said = await inPage(
    `return ['a&nbsp;&nbsp;&nbsp;<img>&nbsp;&nbsp;&nbsp;b',
             'a&nbsp;&nbsp;&nbsp;<img>b', 'a <img> b'].map(function (html) {
       host.innerHTML = html;
       caret(host, 2);
       var back = run('delete');
       host.innerHTML = html;
       caret(host.firstChild, host.firstChild.length);
       return [back, run('forwarddelete')];
     });`,
  );
  const both = (html: string) => [html, html];
  assert.deepEqual(said, [
    both('a&nbsp;&nbsp;&nbsp;&nbsp; &nbsp;b'),
    both('a&nbsp;&nbsp;&nbsp;b'),
    both('a b'),
  ]);
});

test('undo takes a block Enter made out wherever the page has moved it', async () => {
  const said = await inPage(
    `document.execCommand('defaultParagraphSeparator', false, 'div');
     function split() {
       host.innerHTML = '<div>abcdef</div>';
       caret(host.firstChild.firstChild, 3);
       document.execCommand('insertParagraph');
       return [host.firstChild, host.lastChild];
     }
     var a = split();
     a[0].insertBefore(a[1], a[0].firstChild);
     var into = run('undo');
     var b = split();
     b[1].appendChild(b[0]);
     return [into, run('undo'), b[0].innerHTML];`,
  );
  assert.deepEqual(said, ['<div>abcdef</div>', '', 'abcdef']);
});

/** A page that goes on to its next step at each key's release, once the
 *  key has done what it does, and says which it is at. */
const STEPS = `
  var at = 0;
  function next() { steps[at++](); console.log('step ' + at + '.'); }
  document.addEventListener('keyup', function () {
    requestAnimationFrame(function () { setTimeout(next, 0); });
  });`;

const press = (sym: number) => act(async () => fireEvent.key(sym));

test('Backspace in an editing host with nothing in it takes nothing, and tells no selectionchange', async () => {
  const page = await scriptedPage(
    `<div id="host" contenteditable>\n  </div><script>${HELPERS}
     var told = 0;
     host.focus();
     var steps = [function () {
       document.addEventListener('selectionchange', function () { told += 1; });
     }, function () { out([told, host.innerHTML]); }];${STEPS}
     requestAnimationFrame(function () { setTimeout(next, 0); });
     </script>`,
  );
  await page.until('step 1.');
  await press(XK_BACKSPACE);
  assert.deepEqual(JSON.parse(await page.until('out')), [0, '\n  ']);
});

test('Space on an editable button or summary that has the focus presses it, and is a letter of a button in the host that has it', async () => {
  const page = await scriptedPage(
    `<button id="own" contenteditable>ab</button>
     <div id="host" contenteditable><button id="in">ab</button></div>
     <details id="d"><summary id="s" contenteditable>ab</summary>x</details>
     <script>${HELPERS}
     var said = [];
     function get(id) { return document.getElementById(id); }
     ['own', 'in', 's'].forEach(function (id) {
       get(id).addEventListener('click', function () { said.push('click ' + id); });
     });
     function say(id) { said.push(get(id).textContent); }
     var steps = [
       function () { get('own').focus(); caret(get('own').firstChild, 1); },
       function () { say('own'); host.focus(); caret(get('in').firstChild, 1); },
       function () { say('in'); get('in').textContent = 'ab'; get('in').focus(); },
       function () { say('in'); get('s').focus(); caret(get('s').firstChild, 1); },
       function () { say('s'); said.push(get('d').open); out(said); },
     ];${STEPS}
     next();</script>`,
  );
  for (let step = 1; step < 5; step += 1) {
    await page.until(`step ${step}.`);
    await press(XK_SPACE);
  }
  assert.deepEqual(JSON.parse(await page.until('out')), [
    'click own',
    'ab',
    'a b',
    'click in',
    'ab',
    'click s',
    'ab',
    true,
  ]);
});

test('a press on an element with nothing in it puts the caret in it, and what is inserted goes there', async (t) => {
  if (!FONTS) return t.skip('no fonts');
  const page = await scriptedPage(
    `<style>strong{display:inline-block;padding:20px}p{margin:0}</style>
     <div id="host" contenteditable><p><strong></strong></p></div>
     <p>text</p><script>${HELPERS}
     host.addEventListener('mouseup', function () { out(run('insertText', 'a')); });
     console.log('ready');</script>`,
  );
  await page.until('ready');
  const root = screen.all((n) => n.kind === 'htmlview')[0];
  const at = {
    dx: 20 - root.abs.width / 2,
    dy: 20 - root.abs.height / 2,
  };
  await act(async () => {
    fireEvent.mouseDown(root, at);
    fireEvent.mouseUp(root, at);
  });
  assert.strictEqual(
    JSON.parse(await page.until('out')),
    '<p><strong>a</strong></p>',
  );
});
