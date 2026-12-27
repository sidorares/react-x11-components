// <Html scripts>' editing where the root element is the editing host: a
// deletion of all there is leaves the document its body and its head (WPT's
// `editing/other/select-all-and-delete-in-html-element-having-contenteditable`).
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test('all there is selected in an editable document and deleted leaves its body and its head, by either delete and in design mode too', async () => {
  const page = await scriptedPage(
    `<script>
     var html = document.documentElement;
     var head = document.head.innerHTML;
     var said = [];
     ['contentEditable', 'designMode'].forEach(function (mode) {
       html.contentEditable = mode == 'contentEditable' ? 'true' : 'inherit';
       document.designMode = mode == 'designMode' ? 'on' : 'off';
       ['selectall', 'children'].forEach(function (how) {
         ['delete', 'forwarddelete'].forEach(function (name) {
           document.body.innerHTML = 'abc<p>def</p>';
           if (how == 'selectall') document.execCommand('selectall');
           else getSelection().selectAllChildren(html);
           document.execCommand(name);
           said.push([mode, how, name, html.children.length,
             document.head.innerHTML === head,
             document.body && document.body.innerHTML].join(' '));
         });
       });
     });
     console.log('out ' + JSON.stringify(said));
     </script>`,
  );
  const said = JSON.parse(await page.until('out'));
  const expected = ['contentEditable', 'designMode'].flatMap((mode) =>
    ['selectall', 'children'].flatMap((how) =>
      ['delete', 'forwarddelete'].map(
        (name) => `${mode} ${how} ${name} 2 true <br>`,
      ),
    ),
  );
  assert.deepEqual(said, expected);
});
