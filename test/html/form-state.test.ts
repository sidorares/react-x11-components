// <Html scripts> — form controls as a page's script changes and reads them:
// groups, owners, validity, values and selections.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert';
import { act, cleanup, fireEvent, screen } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type { Element, HtmlViewNode } from '../../src/html/index.js';
import { PLAYING_AUDIO } from '../../src/html/dom.js';
import { boxOf, findById, scriptedPage } from './harness.js';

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

test('the user agent sheet keeps the spacing and the alignment around a control out of it, isolates a search, a legend and a rule, and maps an image button’s size to its ratio', async () => {
  // WPT's rendering resets, search-styles, legend, hr, align and
  // img-aspect-ratio
  assert.deepStrictEqual(
    await inPage(
      `<div style="letter-spacing:5px;word-spacing:5px;text-align:right">
         <input id="i"><select id="s" multiple></select>
         <textarea id="t"></textarea><input id="c" type="checkbox"></div>
       <search id="h"></search><hr id="r"><legend id="l"></legend>
       <input id="m" type="image" width="10" height="20">
       <img id="z" width="0" height="1"><img id="a" align="middle">`,
      `var css = function (id, name) {
         return getComputedStyle($(id)).getPropertyValue(name);
       };
       return [css('i', 'text-align'), css('i', 'overflow'),
               css('c', 'overflow'), css('s', 'letter-spacing'),
               css('s', 'word-spacing'), css('s', 'text-align'),
               css('t', 'text-align'), css('m', 'overflow-clip-margin'),
               ['h', 'r', 'l'].map(function (id) {
                 return css(id, 'unicode-bidi');
               }).join(), css('m', 'aspect-ratio'), css('z', 'aspect-ratio'),
               css('a', 'vertical-align')];`,
    ),
    [
      'start',
      'clip',
      'visible',
      'normal',
      '0px',
      'start',
      'start',
      'content-box',
      'isolate,isolate,isolate',
      'auto 10 / 20',
      'auto 0 / 1',
      '-webkit-baseline-middle',
    ],
  );
});

test("a <source>'s width and height size its image as it goes in and as they change, whatever draws it", async () => {
  // HTML 15.4.3's dimension attribute source (WPT's dimension-attributes
  // and picture-aspect-ratio)
  assert.deepStrictEqual(
    await inPage(
      `<div id="hidden" style="display:none"></div>
       <picture><source id="s" srcset="b.png" width="100" height="100">
         <img id="i" src="a.png"></picture>`,
      `var picture = document.createElement('picture');
       $('hidden').append(picture);
       var source = document.createElement('source');
       source.srcset = 'c.png';
       source.setAttribute('width', '200');
       picture.append(source);
       var img = document.createElement('img');
       picture.append(img);
       var out = [getComputedStyle(img).width,
                  getComputedStyle($('i')).aspectRatio];
       $('s').setAttribute('height', '300');
       out.push(getComputedStyle($('i')).aspectRatio,
                getComputedStyle($('i')).height);
       return out;`,
    ),
    ['200px', 'auto 100 / 100', 'auto 100 / 300', '300px'],
  );
});

test('an <audio controls> is a bar of a size, which a press plays and pauses', async () => {
  // WPT's audio-controls-001
  const page = await scriptedPage(
    '<audio id="a" controls></audio><script>' +
      'var r = document.getElementById("a").getBoundingClientRect();' +
      'console.log("size " + r.width + " " + r.height)</script>',
  );
  assert.strictEqual(await page.until('size'), '300 54');
  const node = screen.all((n) => n.kind === 'htmlview')[0] as DrawnNode;
  const el = node as unknown as HtmlViewNode;
  const audio = findById(el.document, 'a')! as unknown as Element;
  // its bar's button, which says what a press does
  const click = () => {
    const button = screen.all((n) =>
      ['Play', 'Pause'].includes(
        (n as unknown as { props: Record<string, string> }).props?.[
          'aria-label'
        ],
      ),
    )[0] as DrawnNode;
    return fireEvent.click(button);
  };
  const seen = [];
  for (let i = 0; i < 2; i++) {
    await act(async () => click());
    seen.push(PLAYING_AUDIO.has(audio));
  }
  assert.deepStrictEqual(seen, [true, false]);
  page.result.unmount();
});

test("a button's and a rendered legend's display read as they were written, and an input's overflow is the user agent's", async () => {
  // WPT's button-layout computed-style, legend-display and
  // legend-display-ruby
  assert.deepStrictEqual(
    await inPage(
      `<style>legend { width: initial }</style>
       <button id="b"></button><input id="i" type="submit">
       <fieldset><legend id="r">x</legend></fieldset>
       <fieldset><legend id="l">x</legend></fieldset>`,
      `var shown = function (id, value) {
         $(id).style.display = value;
         return getComputedStyle($(id)).display;
       };
       $('i').style.overflow = 'visible';
       var wide = getComputedStyle($('r')).width;
       return [['inline', 'table', 'table-cell', 'list-item'].map(
                 function (v) { return shown('b', v) + ' ' + shown('i', v); }),
               ['inline', 'table-column', 'ruby', 'ruby-text', 'block ruby'].map(
                 function (v) {
                   return shown('l', v) + ' ' +
                     (getComputedStyle($('l')).width === wide);
                 }),
               getComputedStyle($('i')).overflow];`,
    ),
    [
      [
        'inline inline',
        'table table',
        'table-cell table-cell',
        'list-item list-item',
      ],
      [
        'inline true',
        'table-column true',
        'ruby true',
        'ruby-text true',
        'block ruby true',
      ],
      'clip',
    ],
  );
});

test("a legend's align leaves its text alone, a bordercolor is its cells', and a field's line height is no less than normal", async () => {
  // WPT's legend-align-text-align, table-border-color-not-inherited and
  // input-line-height-computed
  assert.deepStrictEqual(
    await inPage(
      `<fieldset><legend id="l" align="right">x</legend></fieldset>
       <table border="1" bordercolor="red"><td id="c">x</td></table>
       <input id="i" style="line-height:1px">
       <input id="j" style="line-height:90px">`,
      `var css = function (id, name) { return getComputedStyle($(id))[name]; };
       return [css('l', 'textAlign'), css('c', 'borderTopColor'),
               parseFloat(css('i', 'lineHeight')) > 10,
               css('j', 'lineHeight'),
               $('i').computedStyleMap().get('line-height') + ''];`,
    ),
    ['start', 'rgb(255, 0, 0)', true, '90px', '1px'],
  );
});

nodeTest(
  'a pattern that would go back over its value for ever is finished',
  { skip: !SCRIPTS_CONTAINED || 'Bun' in globalThis },
  async () => {
    // WPT's infinite_backtracking: 40 digits, each twice the time of one less
    assert.deepStrictEqual(
      await inPage(
        `<input id="a" pattern="(\\d+)*$"
           value="12345678901234567890123456789123456789z">
         <input id="b" pattern="(\\d+)*$" value="123">
         <input id="c" pattern="[^a].\\p{L}" value="\u{1F600}xé">`,
        `return ['a', 'b', 'c'].map(function (id) {
           return $(id).validity.patternMismatch;
         });`,
      ),
      [true, false, false],
    );
  },
);

test('a text fragment opens the closed details that has its text', async () => {
  // WPT's auto-expand-details-text-fragment
  const page = await scriptedPage(
    '<details id="out"><summary>needle no</summary>' +
      '<details id="in"><summary>s</summary>some haystack</details></details>' +
      '<script>addEventListener("load", function () {' +
      '  requestAnimationFrame(function () { setTimeout(function () {' +
      '    console.log("open " + document.getElementById("out").open + " " +' +
      '      document.getElementById("in").open); }, 0); }); });</script>',
    5000,
    {},
    1,
    '<!doctype html>',
    {},
    { baseUrl: 'https://example.test/page.html#:~:text=haystack' },
  );
  assert.strictEqual(await page.until('open'), 'true true');
  page.result.unmount();
});

test('a select alone at base-select is drawn so with its picker, whose first option is checked until another is', async () => {
  // WPT's select-single-base-appearance-rendering and
  // select-appearance-default-button
  const page = await scriptedPage(
    '<select id="s" style="appearance:base-select;font:20px sans-serif">' +
      '<option id="a">one</option><option id="b">two</option></select>' +
      '<script>console.log("ready")</script>',
  );
  await page.until('ready');
  const node = screen.all((n) => n.kind === 'htmlview')[0] as DrawnNode;
  const el = node as unknown as HtmlViewNode;
  const marks = () =>
    ['a', 'b'].map((id) => {
      const box = boxOf(el, id) as unknown as {
        children: { style: { visibility: string } }[];
      };
      return box.children[0].style.visibility;
    });
  const s = findById(el.document, 's')! as unknown as Element;
  assert.strictEqual(el.computedStyle(s)!.display, 'inline-flex');
  await act(async () => void el.interactive!.showPicker(s));
  await act();
  assert.deepStrictEqual(marks(), ['visible', 'hidden']);
  await act(async () => el.interactive!.setControlValue(s, 'two'));
  await act();
  assert.deepStrictEqual(marks(), ['hidden', 'visible']);
  page.result.unmount();
});

test("a customizable select's picker shows text, an optgroup's label or its legend, and options in other elements; its button is tinted under the pointer and dimmed disabled", async () => {
  // WPT's select-picker-pseudo-highlight, select-appearance-optgroup-*,
  // select-appearance-hover and select-appearance-disabled, and
  // base-appearance-inheritance
  const page = await scriptedPage(
    '<style>body{color:#000}.b,.b::picker(select){appearance:base-select}</style>' +
      '<select id="s" class="b">loose<optgroup id="g" label="group">' +
      '<div><option id="o">one</option></div></optgroup>' +
      '<optgroup label="unseen"><legend id="l">legend</legend></optgroup>' +
      '<option id="outer">x<select><option id="nested"></option></select>' +
      '</option></select><select id="d" class="b" disabled></select>' +
      '<select id="v" class="b" style="writing-mode:vertical-rl"></select>' +
      '<select id="m" multiple><optgroup label="rows"><option>r' +
      '</optgroup><div><optgroup label="deeper"><option>q</option>' +
      '</optgroup></div></select>' +
      '<script>console.log("ready")</script>',
  );
  await page.until('ready');
  const el = screen.all(
    (n) => n.kind === 'htmlview',
  )[0] as unknown as HtmlViewNode & DrawnNode;
  const byId = (id: string) => findById(el.document, id)! as unknown as Element;
  const css = (id: string) => el.computedStyle(byId(id))!;
  await act(async () => void el.interactive!.showPicker(byId('s')));
  await act();
  assert.strictEqual(css('o').display, 'flex');
  assert.strictEqual(css('nested').display, 'block');
  const texts = JSON.stringify(boxTexts(boxOf(el, 's')));
  for (const shown of ['loose', 'group', 'one', 'legend']) {
    assert.ok(texts.includes(shown), `${shown} in ${texts}`);
  }
  assert.ok(!texts.includes('unseen'), 'a legend stands for the label');
  const rows = JSON.stringify(boxTexts(boxOf(el, 'm')));
  assert.ok(rows.includes('rows') && rows.includes('deeper'), rows);
  assert.match(css('d').color, /0\.5\)$/);
  assert.strictEqual(
    css('v')['padding-top'],
    '7px',
    'half an em, along its line',
  );
  page.result.unmount();
});

/** The text of every box in one. */
function boxTexts(box: unknown): string[] {
  const at = box as { text?: string; children: unknown[] };
  return [at.text ?? '', ...at.children.flatMap(boxTexts)].filter(Boolean);
}

test("a customizable select's picker scrolls: to its selected option as it opens, with the wheel and with the keys", async () => {
  // WPT's select-appearance-fallback-*-scroller
  const page = await scriptedPage(
    '<style>#s,#s::picker(select){appearance:base-select}' +
      '#s::picker(select){height:60px}</style><select id="s">' +
      Array.from({ length: 20 }, (_, i) =>
        i === 10
          ? '<option id="o10" selected>10</option>'
          : `<option id="o${i}">${i}</option>`,
      ).join('') +
      '</select><p style="height:80px"></p>' +
      '<script>console.log("ready")</script>',
    5000,
    {},
    1,
    '<!doctype html>',
    {},
    { scrollbars: 'classic' },
  );
  await page.until('ready');
  const el = screen.all(
    (n) => n.kind === 'htmlview',
  )[0] as unknown as HtmlViewNode & DrawnNode;
  const byId = (id: string) => findById(el.document, id)! as unknown as Element;
  await act(async () => void el.interactive!.showPicker(byId('s')));
  await act();
  const picker = () =>
    boxOf(el, 's').children.find(
      (c) => (c as { pseudo?: string }).pseudo === 'picker',
    )!;
  const place = (id: string) => boxOf(el, id).y - picker().y;
  const seen = place('o10');
  assert.ok(seen >= 0 && seen < 60, `the selected option shows: ${seen}`);
  assert.ok(
    boxOf(el, 'o10').width < picker().width - 10,
    'beside the bar of a picker that overflows',
  );
  const at = {
    dx: picker().x + 10 - el.abs.width / 2,
    dy: picker().y + 30 - el.abs.height / 2,
  };
  await act(async () => {
    fireEvent.wheel(el as unknown as DrawnNode, { ...at, deltaY: 1 });
  });
  await act();
  assert.ok(place('o10') < seen, 'the wheel scrolls it');
  page.result.unmount();
});

test('radios are grouped as they go in and out of trees and forms, and a click that does not bubble presses its target alone', async () => {
  // WPT's radio-disconnected-group-owner, radio-form-owner-reset,
  // button-click-submits and selection-start-end-extra
  assert.deepStrictEqual(
    await inPage(
      '',
      `var on = function (list) {
         return Array.prototype.map.call(list, function (r) {
           return +r.checked;
         }).join('');
       };
       var two = '<input type="radio" name="g" checked>' +
         '<input type="radio" name="g" checked>';
       var out = ['div', 'form'].map(function (name) {
         var el = document.createElement(name);
         el.innerHTML = two;
         return on(el.children);
       });
       var box = document.body.appendChild(document.createElement('div'));
       box.innerHTML = '<form id="far"></form><div><form>' +
         '<input type="radio" name="g">' +
         '<input type="radio" name="g" form="far"></form>' +
         '<input type="radio" name="g"></div>';
       var radios = box.querySelectorAll('input');
       radios.forEach(function (r) { r.checked = true; });
       box.lastElementChild.remove();
       out.push(on(radios));
       var form = document.body.appendChild(document.createElement('form'));
       form.innerHTML = '<button><b>x</b></button>';
       var sent = 0;
       form.onsubmit = function () { sent += 1; return false; };
       var b = form.querySelector('b');
       b.dispatchEvent(new MouseEvent('click', { bubbles: false }));
       out.push(sent);
       b.dispatchEvent(new MouseEvent('click', { bubbles: true }));
       out.push(sent);
       var area = document.createElement('textarea');
       area.append('foobar');
       area.setSelectionRange(3, 5);
       area.firstChild.remove();
       area.append('foobar');
       out.push(area.selectionStart + ' ' + area.selectionEnd);
       return out;`,
    ),
    ['11', '01', '011', 0, 1, '0 0'],
  );
});

test("a summary that is not its details' own, a form taken out as it is sent, a popover that takes no focus, and the focus given back by a dialog", async () => {
  // WPT's activation-behavior, form-submission-algorithm, popover-focus and
  // focus-after-close
  assert.deepStrictEqual(
    await inPage(
      '<input id="i"><dialog id="d"><button id="in">b</button></dialog>' +
        '<div popover id="p">text</div>' +
        '<details id="t"><summary>1</summary><summary id="two">2</summary></details>' +
        '<form id="f"><input name="a"></form>',
      `var id = function (n) { return document.getElementById(n); };
       var out = [];
       id('two').click();
       out.push(id('t').open);
       id('f').onformdata = function () { id('f').remove(); };
       id('f').submit();
       out.push(id('f') === null);
       id('i').focus();
       id('p').showPopover();
       id('p').focus();
       out.push(document.activeElement.id);
       id('p').hidePopover();
       id('d').popover = 'auto';
       id('d').showPopover();
       id('d').focus();
       out.push(document.activeElement.id);
       id('d').hidePopover();
       id('d').popover = null;
       id('i').blur();
       [true, false].forEach(function (modal) {
         var i = id('i');
         i.focus();
         if (modal) id('d').showModal(); else id('d').show();
         out.push(document.activeElement.id);
         document.body.appendChild(i);
         id('d').close();
         out.push(document.activeElement.id || document.activeElement.tagName);
         document.body.insertBefore(i, id('d'));
         i.focus();
         if (modal) id('d').showModal(); else id('d').show();
         var host = document.body.appendChild(document.createElement('div'));
         host.id = 'host';
         host.attachShadow({ mode: 'open' }).appendChild(i);
         id('d').close();
         out.push(document.activeElement.id || document.activeElement.tagName);
         document.body.insertBefore(i, id('d'));
         host.remove();
       });
       var area = document.createElement('textarea');
       area.textContent = 'foobar';
       area.selectionStart = 3;
       area.selectionEnd = 5;
       area.firstChild.remove();
       out.push(area.selectionStart, area.selectionEnd);
       area.appendChild(document.createTextNode('foobar'));
       out.push(area.selectionStart, area.selectionEnd);
       return out;`,
    ),
    [
      false,
      true,
      'i',
      'd',
      ...['in', 'i', 'host', 'in', 'i', 'host'],
      ...[0, 0, 0, 0],
    ],
  );
});

test('an email address has its domain in ASCII, and a button is a ruby where it says so', async () => {
  // WPT's email-value-idn and button-layout/computed-style
  assert.deepStrictEqual(
    await inPage(
      '<input id="e" type="email" value="a@ex\u00e4mle.com">' +
        '<button id="b" style="display: ruby-text">x</button>',
      `var e = document.getElementById('e');
       var out = [e.value, e.validity.valid];
       e.multiple = true;
       e.setAttribute('value', 'a@ex\u00e4mle.com, b@c.d,\u00e4');
       out.push(e.value);
       out.push(getComputedStyle(document.getElementById('b')).display);
       return out;`,
    ),
    [
      'a@xn--exmle-hra.com',
      true,
      'a@xn--exmle-hra.com,b@c.d,\u00e4',
      'ruby-text',
    ],
  );
});

test('a document in design mode is :read-write all through, and a details tells toggle once for each change of it, in the order they end', async () => {
  // WPT's readwrite-readonly and details/name-attribute
  const page = await scriptedPage(
    '<p id="p">x</p><input id="i" readonly><div id="box"></div><script>' +
      `var $ = function (id) { return document.getElementById(id); };
       var says = function () {
         return ['p', 'i'].map(function (id) {
           return +$(id).matches(':read-write');
         }).join('');
       };
       var out = [says()];
       document.designMode = 'on';
       out.push(says());
       document.designMode = 'off';
       out.push(says());
       var told = [];
       var watch = function (el) {
         el.addEventListener('toggle', function (e) {
           told.push(el.id + ':' + e.oldState + '-' + e.newState);
         });
         return el;
       };
       var made = document.createElement('details');
       made.id = 'e2';
       made.name = 'a';
       made.open = true;
       $('box').innerHTML = '<details name="a" id="e0" open></details>' +
         '<details name="a" id="e1"></details>';
       [$('e0'), $('e1'), made].forEach(watch);
       $('box').append(made);
       $('e1').open = true;
       setTimeout(function () {
         console.log('out ' + out.concat(told).join(' '));
       }, 60);</script>`,
  );
  assert.equal(
    await page.until('out'),
    '00 10 00 e2:closed-closed e1:closed-open e0:closed-closed',
  );
});
