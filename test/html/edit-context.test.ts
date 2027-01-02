// <Html scripts>' EditContext API (W3C Editing; WPT's editing/edit-context):
// an element whose typed text is the page's own, and never in its DOM.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, fireEvent } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

const type = (key: string) => act(async () => void fireEvent.char(key));
const BACKSPACE = 0xff08;

test('what is typed in an element with an EditContext goes to the context', async () => {
  for (const tag of ['div', 'canvas']) {
    const page = await scriptedPage(
      `<${tag} id="d"></${tag}><script>
       var d = document.getElementById('d');
       var c = new EditContext({ text: 'ab', selectionStart: 1, selectionEnd: 1 });
       d.editContext = c;
       d.addEventListener('beforeinput', function (e) {
         console.log('before ' + e.inputType + ' ' + e.getTargetRanges().length);
       });
       d.addEventListener('input', function () { console.log('told input'); });
       c.oncontextrequest = function () {
         c.updateText(0, 9, 'wxyz');
         c.updateSelection(3, 1);
       };
       c.addEventListener('textupdate', function (e) {
         console.log('update ' + JSON.stringify([e.text, e.updateRangeStart,
           e.updateRangeEnd, e.selectionStart, c.text, d.childNodes.length]));
         if (c.text === 'ab') c.invalidate();
       });
       d.focus();
       console.log('ready ' + (document.activeElement === d) + d.isContentEditable);
       </script>`,
    );
    assert.match(await page.until('ready'), /truetrue/);
    await act(async () => {});
    await type('Z');
    await page.until('update ["Z"');
    await act(async () => void fireEvent.key(BACKSPACE));
    await page.until('update [""');
    await type('!');
    await page.until('update ["!"');
    const logs = page.logs
      .map((line) => line.replace(/^log: /, ''))
      .filter((line) => !line.startsWith('ready'));
    page.result.unmount();
    assert.deepEqual(logs, [
      `before insertText ${tag === 'canvas' ? 0 : 1}`,
      'update ["Z",1,1,2,"aZb",0]',
      'before deleteContentBackward 0',
      'update ["",1,2,1,"ab",0]',
      `before insertText ${tag === 'canvas' ? 0 : 1}`,
      // asked for its text again first, since it said that was stale
      'update ["!",1,3,2,"w!z",0]',
    ]);
  }
});

test('an EditContext is of one element, and no editing command reaches it', async () => {
  const page = await scriptedPage(
    `<div id="a">abc</div><div id="b"></div><script>
     var a = document.getElementById('a'), b = document.getElementById('b');
     var thrown = function (f) { try { f(); } catch (e) { return e.name; } };
     var c = new EditContext();
     a.editContext = c;
     var out = [
       thrown(function () { b.editContext = c; }),
       thrown(function () { b.editContext = 'x'; }),
       thrown(function () { document.createElement('input').editContext = new EditContext(); }),
       c.attachedElements()[0] === a,
       a.isContentEditable, 'editContext' in Element.prototype,
     ];
     a.focus();
     out.push(document.queryCommandEnabled('insertText'),
       document.execCommand('insertText', false, 'x'), a.textContent);
     a.editContext = null;
     out.push(a.isContentEditable, c.attachedElements().length);
     c.updateText(5, 0, 'abcdef');
     c.updateText(5, 2, 'ghi');
     c.updateSelection(9, 1);
     var r = new DOMRect(1, 2, 3, 4);
     c.updateCharacterBounds(2, [r]);
     r.x = 9;
     out.push(c.text, c.selectionStart, c.selectionEnd, c.characterBounds()[0].x,
       thrown(function () { c.updateControlBounds(1); }),
       thrown(function () { new TextFormat({ underlineStyle: 'Solid' }); }),
       new TextFormat({ underlineStyle: 'wavy' }).underlineStyle);
     console.log('out ' + JSON.stringify(out));
     </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'NotSupportedError',
    'TypeError',
    'NotSupportedError',
    true,
    true,
    false,
    ...[false, false, 'abc'],
    ...[false, 0],
    ...['abghif', 6, 1, 1, 'TypeError', 'TypeError', 'wavy'],
  ]);
});
