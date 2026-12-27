// <Html scripts> — form controls as a page's script changes and reads them:
// groups, owners, validity, values and selections.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert';
import { cleanup } from 'react-x11/test';
import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What a function of the page's comes to over `body`, through JSON. */
async function inPage(body: string, code: string): Promise<unknown> {
  const page = await scriptedPage(
    `${body}<script>
       var $ = function (id) { return document.getElementById(id); };
       function thrown(f) {
         try { f(); return 'none'; } catch (e) { return e.name; }
       }
       console.log("out " + JSON.stringify((function () {${code}})()));
     </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

test('a form in no document tells no submit, by its button or by requestSubmit()', async () => {
  // HTML 4.10.21.3, step 1 (WPT's button-click-submits, form-requestsubmit)
  assert.deepStrictEqual(
    await inPage(
      '',
      `var told = [];
       ['', 'novalidate'].forEach(function (attr) {
         var form = document.createElement('form');
         if (attr) form.setAttribute(attr, '');
         var button = form.appendChild(document.createElement('button'));
         form.addEventListener('submit', function (e) {
           e.preventDefault();
           told.push(form.isConnected);
         });
         button.click();
         form.requestSubmit();
         document.body.append(form);
         button.click();
       });
       return told;`,
    ),
    [true, true],
  );
});

test("a form's reset button resets it, and leaves its popovertarget be", async () => {
  // HTML 4.10.6, step 3 (WPT's button-type-popovertarget)
  assert.deepStrictEqual(
    await inPage(
      `<div id="p" popover>p</div><form id="f">
         <button id="b" type="reset" popovertarget="p"></button>
         <input id="i" type="reset" popovertarget="p"></form>
       <button id="out" type="reset" popovertarget="p"></button>`,
      `var resets = 0;
       $('f').onreset = function () { resets += 1; };
       var open = ['b', 'i', 'out'].map(function (id) {
         $(id).click();
         return $('p').matches(':popover-open');
       });
       return [resets, open];`,
    ),
    [2, [false, false, true]],
  );
});

test('a radio put in a group, or moved to one by an id, unchecks the others of it', async () => {
  // HTML 4.10.5.1.18 (WPT's radio-disconnected-group-owner and
  // radio-form-owner-reset)
  assert.deepStrictEqual(
    await inPage(
      `<input id="a" type="radio" name="g" checked>
       <form id="f"><input id="b" type="radio" name="g" checked></form>
       <form id="x"></form>
       <form id="x2"><input id="d" type="radio" name="g" checked></form>
       <input id="m" type="radio" name="g" form="x" checked>`,
      `var out = [];
       var state = function () {
         out.push(['a', 'b', 'd', 'm'].map(function (id) {
           return +(kept[id].checked);
         }).join(''));
       };
       var kept = { a: $('a'), b: $('b'), d: $('d'), m: $('m') };
       state();
       $('f').append(kept.a);
       state();
       $('x2').id = 'y';
       $('x').id = 'z';
       $('y').id = 'x';
       state();
       return out;`,
    ),
    ['1111', '1011', '1001'],
  );
});

test("reportValidity() tells each invalid control, and a control's validity is read as the engines read it", async () => {
  // WPT's form-validation-validate, select-validity and the constraints'
  // rangeUnderflow, stepMismatch and valueMissing
  assert.deepStrictEqual(
    await inPage(
      `<form id="f"><input id="one" required><input id="two" required></form>
       <input id="t" type="time" min="14:00" max="12:00" value="13:00">
       <input id="n" type="number" step="3e-15">
       <input id="n2" type="number" step="0.003" value="3.6">
       <input id="r" type="radio" required>
       <select id="s" size="2" required><option selected></select>
       <select id="s1" required><option selected></select>`,
      `var told = [];
       $('n').value = '17';
       $('f').addEventListener('invalid', function (e) {
         told.push(e.target.id);
       }, true);
       $('f').reportValidity();
       var flags = function (id) {
         var v = $(id).validity, on = [];
         for (var key in v) if (key !== 'valid' && v[key]) on.push(key);
         return on.sort().join();
       };
       return [told].concat(['t', 'n', 'n2', 'r', 's', 's1'].map(flags));`,
    ),
    [
      ['one', 'two'],
      'rangeOverflow,rangeUnderflow',
      'stepMismatch',
      '',
      '',
      '',
      'valueMissing',
    ],
  );
});

test("a value is sanitized as it is set and as the field's type changes, and a selection starts over with a type that has one", async () => {
  // HTML 4.10.5, "when an input element's type attribute changes state"
  // (WPT's type-change-state and number)
  assert.deepStrictEqual(
    await inPage(
      '',
      `var to = function (from, value, type) {
         var el = document.createElement('input');
         el.type = from;
         el.value = value;
         el.type = type;
         return [el.value, el.selectionStart, el.selectionEnd];
       };
       return [to('month', 'word', 'text'), to('email', 'a@b.c', 'text'),
               to('url', 'a:b', 'text'), to('number', '2e308', 'text')];`,
    ),
    [
      ['', 0, 0],
      ['a@b.c', 0, 0],
      ['a:b', 3, 3],
      ['', 0, 0],
    ],
  );
});

test("a text area's default value is its own text, and its selection goes with what is taken out of it", async () => {
  // HTML 4.10.11 (WPT's value-defaultValue-textContent and
  // selection-start-end-extra)
  assert.deepStrictEqual(
    await inPage(
      '',
      `var el = document.createElement('textarea');
       el.append('foo bar');
       var span = document.createElement('span');
       span.textContent = 'baz';
       el.append(span);
       var out = [el.defaultValue, el.value, el.textContent];
       el.setSelectionRange(3, 5);
       el.textContent = 'foo bar two';
       out.push(el.selectionStart, el.selectionEnd);
       el.setSelectionRange(3, 5);
       el.append('!');
       return out.concat(el.selectionStart, el.selectionEnd);`,
    ),
    ['foo bar', 'foo bar', 'foo barbaz', 0, 0, 3, 5],
  );
});

test('a cancelled click leaves a box as it was, whatever its listener made it, and other members read as HTML has them', async () => {
  // WPT's checkbox, option-text-spaces, labelable-elements, files,
  // imperative-invokers and form-autocomplete
  assert.deepStrictEqual(
    await inPage(
      `<input id="c" type="checkbox"><div id="p" popover></div>
       <input id="w" autocomplete="webauthn">
       <input id="f1" type="file"><input id="f2" type="file">`,
      `$('c').onclick = function (e) {
         this.indeterminate = true;
         e.preventDefault();
       };
       $('c').click();
       var option = document.createElement('option');
       option.textContent = ' \\u00a0a  b\\u00a0 ';
       var files = $('f2').files;
       $('f1').files = files;
       return [$('c').indeterminate, option.text,
               document.createElement('fieldset').labels === undefined,
               document.createElement('button').labels.length,
               $('f1').files === files,
               thrown(function () { $('p').showPopover({ source: null }); }),
               thrown(function () { $('p').togglePopover({ source: null }); }),
               $('w').autocomplete];`,
    ),
    [
      false,
      '\u00a0a b\u00a0',
      true,
      0,
      true,
      'TypeError',
      'TypeError',
      'webauthn',
    ],
  );
});
