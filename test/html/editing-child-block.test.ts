// <Html scripts>' delete of a selection that ends in a block inside the one
// it starts in (WPT's `editing/other/delete-without-unwrapping-first-line-of-child-block`):
// what it held is deleted and the block is left whole, the caret at its
// start, where the editing specification's reference joined the block's
// first line to the line before it. A selection that holds nothing before
// the block still joins the two, as a Backspace there would.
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
     /** host's markup with a selection from its child at \`from\` to the
      *  child block's text at \`to\`, deleted, then "X" typed. */
     function run(html, from, to, command) {
       host.innerHTML = html;
       var text = document.getElementById('child').firstChild;
       var range = document.createRange();
       range.setStart(host, from);
       range.setEnd(text, to);
       getSelection().removeAllRanges();
       getSelection().addRange(range);
       document.execCommand(command);
       document.execCommand('insertText', false, 'X');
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

const html = 'abc<br><br><div id="child">def<br>ghi</div>';

test('a Backspace or a Delete between blocks in indented markup joins them, whatever line feeds are between', async () => {
  // the white space there is drawn nowhere: the reference took it for text,
  // so the key deleted it and nothing else, and a join kept it as a space
  const out = await inPage(
    `function key(html, command) {
       host.style.whiteSpace = '';
       host.innerHTML = html.replace('|', '<i id="at"></i>');
       var at = document.getElementById('at');
       var before = at.previousSibling, after = at.nextSibling;
       var node, offset;
       at.remove();
       if (before && before.nodeType == 3) {
         node = before; offset = before.length;
         if (after && after.nodeType == 3) { before.data += after.data; after.remove(); }
       } else { node = after; offset = 0; }
       getSelection().collapse(node, offset);
       document.execCommand(command);
       return host.innerHTML;
     }
     return [
       key('<div>\\n  abc\\n</div>\\n<div>\\n  |def\\n</div>', 'delete'),
       key('<div>\\n  abc|\\n</div>\\n<div>\\n  def\\n</div>', 'forwardDelete'),
       key('<div>abc</div>\\n<b>|def</b>', 'delete'),
       key('<div>abc|</div>\\n<b>def</b><i>g</i><div>h</div>', 'forwardDelete'),
       key('<ul>\\n<li>abc</li>\\n</ul>\\n|def', 'delete'),
       // one between two words is a space, which a key deletes
       key('ab\\n|cd', 'delete'),
       key('ab|\\ncd', 'forwardDelete'),
       // and one that white space keeps is a line's end
       key('<pre>ab\\n|cd</pre>', 'delete'),
     ];`,
  );
  assert.deepEqual(out, [
    '<div>\n  abcdef\n</div>',
    '<div>\n  abcdef\n</div>',
    '<div>abc<b>def</b></div>',
    '<div>abc<b>def</b><i>g</i></div><div>h</div>',
    // the list's last line feed was in what went, and drawn nowhere
    '<ul>\n<li>abcdef</li></ul>',
    'abcd',
    'abcd',
    '<pre>abcd</pre>',
  ]);
});

test('a selection into a child block deletes what it held and leaves the block whole', async () => {
  const out = await inPage(
    `return [run('${html}', 2, 0, 'delete'), run('${html}', 2, 1, 'forwardDelete')];`,
  );
  assert.deepEqual(out, [
    'abc<br><div id="child">Xdef<br>ghi</div>',
    'abc<br><div id="child">Xef<br>ghi</div>',
  ]);
});
