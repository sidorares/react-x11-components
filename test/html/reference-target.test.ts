// <Html> — a shadow root's `referenceTarget` (the reference target proposal,
// WICG/webcomponents; WPT's shadow-dom/reference-target): what an id that
// names the host refers to, for labels, forms, popovers, commands and names.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup } from 'react-x11/test';

import {
  attachShadow,
  setReferenceTarget,
  shadowRootOf,
} from '../../src/html/dom.js';
import {
  controlsOf,
  formOwner,
  labeledControl,
  labelsFor,
} from '../../src/html/form.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { findById, render, scriptedPage, view } from './harness.js';

afterEach(cleanup);

const scripted = SCRIPTS_CONTAINED ? test : test.skip;

test('with no script, a label, a control and a name refer through a declarative reference target', async () => {
  const { node } = await render(
    '<label id="l" for="h">Name</label><div id="h">' +
      '<template shadowrootmode="open" shadowrootreferencetarget="i">' +
      '<input id="i"></template></div>' +
      '<button id="b" form="f">Go</button><div id="f">' +
      '<template shadowrootmode="open" shadowrootreferencetarget="g">' +
      '<form id="g"><input name="x"></form></template></div>',
  );
  const el = view(node);
  const at = (id: string) => findById(el.document, id)!;
  const input = findById(shadowRootOf(at('h'))!, 'i')!;
  assert.equal(labeledControl(at('l')), input);
  assert.deepEqual(labelsFor(input), [at('l')]);
  assert.equal(el.accessibility(input)?.name, 'Name');
  const form = findById(shadowRootOf(at('f'))!, 'g')!;
  assert.equal(formOwner(at('b')), form);
  assert.equal(controlsOf(form)[0], at('b'));
  // null is the host itself, and a target that is not there is none
  setReferenceTarget(shadowRootOf(at('f'))!, 'nowhere');
  assert.equal(formOwner(at('b')), null);
  setReferenceTarget(shadowRootOf(at('h'))!, null);
  assert.equal(labeledControl(at('l')), null);
});

scripted(
  'referenceTarget is read and set, hands a command and a popover on, and a control reads the host as its form',
  async () => {
    const page = await scriptedPage(
      `<button id="b" command="--go" commandfor="a">x</button>
       <button id="p" popovertarget="a">x</button>
       <button id="r" type="reset" form="f">x</button>
       <div id="a"></div><div id="f"></div><script>
       var by = function (id) { return document.getElementById(id); };
       var a = by('a').attachShadow({ mode: 'open', referenceTarget: 't',
         serializable: true });
       a.innerHTML = '<p id="t" popover>in</p>';
       var out = [a.referenceTarget,
         document.createElement('i').shadowRoot,
         by('a').getHTML({ shadowRoots: [a] })];
       var told = [];
       var hear = function (e) {
         told.push(e.type + ':' + e.target.id + ':' + e.source.id + ':' + e.composed);
       };
       ['command', 'beforetoggle'].forEach(function (type) {
         a.querySelector('p').addEventListener(type, hear);
         by('a').addEventListener(type, hear);
       });
       by('b').click();
       by('p').click();
       out.push(told.slice(), a.querySelector('p').matches(':popover-open'),
         by('p').popoverTargetElement === by('a'));
       var f = by('f').attachShadow({ mode: 'open', referenceTarget: 'g' });
       f.innerHTML = '<form id="g"><input value="one"></form>';
       var form = f.querySelector('form');
       var field = f.querySelector('input');
       field.value = 'two';
       out.push(by('r').form === by('f'), form.elements.length,
         form.elements[0] === by('r'));
       by('r').click();
       out.push(field.value);
       f.referenceTarget = null;
       out.push(by('r').form, form.elements.length, f.referenceTarget);
       var t = document.createElement('template');
       out.push(t.shadowRootReferenceTarget);
       t.shadowRootReferenceTarget = '';
       out.push(t.outerHTML);
       console.log('out ' + JSON.stringify(out));
       </script>`,
    );
    const out = JSON.parse(await page.until('out'));
    page.result.unmount();
    assert.deepEqual(out, [
      't',
      null,
      '<template shadowrootmode="open" shadowrootserializable="" ' +
        'shadowrootreferencetarget="t"><p id="t" popover="">in</p></template>',
      [
        'command:t:b:true',
        'command:a:b:true',
        'beforetoggle:t:p:true',
        'beforetoggle:a:p:true',
      ],
      true,
      true,
      ...[true, 2, true, 'one', null, 1, null, null],
      '<template shadowrootreferencetarget=""></template>',
    ]);
  },
);

scripted(
  'a submission is heard as far as the tree its button is in, and a shadow root answers the selection',
  async () => {
    const page = await scriptedPage(
      `<div id="h"></div><script>
       var h = document.getElementById('h');
       var root = h.attachShadow({ mode: 'open' });
       root.innerHTML = '<form><button>x</button></form>';
       var heard = [];
       var hear = function (e) { heard.push(this.nodeName); e.preventDefault(); };
       root.querySelector('form').addEventListener('submit', hear);
       root.addEventListener('submit', hear);
       h.addEventListener('submit', hear);
       root.querySelector('button').click();
       console.log('out ' + (root.getSelection() === getSelection()) + ' ' +
         heard.join());
       </script>`,
    );
    const out = await page.until('out');
    page.result.unmount();
    assert.match(out, /true FORM,#document-fragment$/);
  },
);

test('a shadow root of its own has no reference target', async () => {
  const { node } = await render('<div id="h"></div>');
  const el = view(node);
  const root = attachShadow(findById(el.document, 'h')!, { mode: 'open' })!;
  assert.equal(root.referenceTarget, null);
});
