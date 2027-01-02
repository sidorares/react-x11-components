// <Html scripts>' document accessors WPT's `html/dom/documents/` reads:
// `document.title` set where there is a head to put one in (HTML 3.1.3), a
// title's `text` (4.2.2),
// `document.lastModified` (3.1.2), `DOMStringList`'s arguments, and a
// page's `:lang()` in a shadow tree.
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
    `<script>console.log("out " + JSON.stringify((function () {${code}})()));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

test('a selection’s text and a search find what the same task put in the document', async () => {
  const page = await scriptedPage(
    `<div id="d">some text</div><script>onload = () => {
      const sel = getSelection(), range = document.createRange();
      range.selectNode(d);
      sel.addRange(range);
      const before = sel.toString(), made = document.createElement('div');
      made.append('new text');
      d.append(made);
      const after = sel.toString();
      sel.removeAllRanges();
      made.append(' again');
      console.log('out ' + JSON.stringify([before, after, find('text again'), find('text again')]));
    };</script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    'some text',
    'some text\nnew text',
    true,
    false,
  ]);
});

test('what only an installed app’s window or a page on a screen may do is refused', async () => {
  const page = await scriptedPage(
    `<script>
      const why = (p) => p.then(() => 'ok', (e) => e.name);
      onload = async () => {
        const said = [];
        for (const name of ['maximize', 'minimize', 'restore']) said.push(await why(window[name]()));
        said.push(await why(setResizable(true)), await why(setResizable()), setResizable.length);
        said.push(await why(navigator.permissions.query({ name: 'whatever' })));
        const url = URL.createObjectURL(new Blob(['navigator.wakeLock.request("screen").catch((e) => postMessage([e.name, typeof WakeLock].join(" ")))']));
        new Worker(url).onmessage = (e) => console.log('out ' + [...said, e.data].join());
      };
    </script>`,
  );
  assert.equal(
    await page.until('out '),
    [
      ...Array(4).fill('InvalidStateError'),
      'TypeError',
      1,
      'TypeError',
      'NotAllowedError undefined',
    ].join(),
  );
});

test('a permission asked about by a page that is gone is refused for that, whatever it names', async () => {
  const page = await scriptedPage(
    `<iframe id="f" srcdoc="<script>parent.held = navigator.permissions;<\/script>"></iframe><script>
      onload = () => {
        f.remove();
        held.query({ name: 'whatever' }).catch((e) => console.log('out ' + e.name));
      };
    </script>`,
  );
  assert.equal(await page.until('out '), 'InvalidStateError');
});

test('a title is set only where the document element is HTML’s and has a head', async () => {
  const out = await inPage(
    `var xml = document.implementation.createDocument(null, 'foo', null);
     xml.title = 'fail';
     var headless = document.implementation.createHTMLDocument('x');
     headless.documentElement.removeChild(headless.head);
     headless.title = 'fail';
     var empty = document.implementation.createHTMLDocument('');
     empty.head.removeChild(empty.head.firstChild);
     empty.title = '';
     var made = empty.head.lastChild;
     return [xml.title, xml.documentElement.childNodes.length, headless.title,
       made.localName, made.firstChild];`,
  );
  assert.deepEqual(out, ['', 0, '', 'title', null]);
});

test('a title’s text is its text children’s, and setting it replaces all it holds', async () => {
  // HTML 4.2.2, `title.text`: child text content, so neither a comment nor
  // what an element in it holds; set, its children are the one text
  const out = await inPage(
    `var t = document.createElement('title');
     t.appendChild(document.createComment('COMMENT'));
     t.appendChild(document.createTextNode(' a  '));
     t.appendChild(document.createElement('b')).textContent = 'ELEMENT';
     t.appendChild(document.createTextNode('b'));
     var read = [t.text, t.textContent];
     t.text = ' c ';
     return read.concat([t.childNodes.length, t.firstChild.data, t.text]);`,
  );
  assert.deepEqual(out, [' a  b', ' a  ELEMENTb', 1, ' c ', ' c ']);
});

test('lastModified is now, as MM/DD/YYYY hh:mm:ss in local time', async () => {
  const out = (await inPage(`return [document.lastModified, Date.now()];`)) as [
    string,
    number,
  ];
  const match = /^(\d\d)\/(\d\d)\/(\d{4}) (\d\d):(\d\d):(\d\d)$/.exec(out[0]);
  assert.ok(match, out[0]);
  const [, mm, dd, yyyy, h, m, sec] = match.map(Number);
  const when = new Date(yyyy, mm - 1, dd, h, m, sec).getTime();
  assert.ok(Math.abs(when - out[1]) < 5000, `${out[0]} is not now`);
});

test('a DOMStringList’s methods want their argument', async () => {
  const page = await scriptedPage(
    `<script>
     var open = indexedDB.open('names' + Math.random());
     open.onupgradeneeded = function () {
       var db = open.result;
       db.createObjectStore('b');
       db.createObjectStore('a');
       var list = db.objectStoreNames;
       var thrown = [];
       ['item', 'contains'].forEach(function (name) {
         try { list[name](); } catch (e) { thrown.push(e instanceof TypeError); }
       });
       console.log('out ' + JSON.stringify([String(list), thrown, list.item(0),
         list.item(-1), list.contains('b'), list.contains('')]));
     };
     </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    '[object DOMStringList]',
    [true, true],
    'a',
    null,
    true,
    false,
  ]);
});

test('a :lang() query goes up from a shadow tree to its host', async () => {
  const out = await inPage(
    `var host = document.createElement('div');
     host.lang = 'en-AU';
     host.innerHTML = '<span></span>';
     document.body.append(host);
     var root = host.attachShadow({ mode: 'open' });
     root.innerHTML = '<slot></slot><b lang="fr"></b>';
     var slot = root.querySelector('slot');
     return [slot.matches(':lang(en-AU)'), slot.matches(':lang(en)'),
       host.firstChild.matches(':lang(en-AU)'),
       root.querySelector('b').matches(':lang(fr)'),
       slot.matches(':lang(fr)')];`,
  );
  assert.deepEqual(out, [true, true, true, true, false]);
});

test('a bare :host in a query asked from inside a shadow tree is its host, and from outside nothing', async () => {
  // CSS Scoping 1, 3.2.1 (WPT css-shadow/host-dom-001): it matched nothing
  // wherever it was asked, and `:host(.x)` no more than it does now
  const out = await inPage(
    `var host = document.createElement('div');
     host.className = 'x';
     document.body.append(host);
     var root = host.attachShadow({ mode: 'open' });
     root.innerHTML = '<div><i></i></div>';
     var div = root.firstElementChild;
     return [host.matches(':host'), div.matches(':host div'),
       div.matches(':host > div'), root.querySelector(':host div') === div,
       root.querySelectorAll(':host i').length,
       div.matches(':host(.x) div'), document.querySelector(':host div')];`,
  );
  assert.deepEqual(out, [false, true, true, true, 1, false, null]);
});

test("a slot's name, or an element's slot, changed by a script restyles what is assigned where", async () => {
  // CSS Scoping 1, 3.2 (WPT css-shadow/shadow-reassign-dynamic-003): the
  // element moved to the green slot kept the red one's colour
  const out = await inPage(
    `var host = document.createElement('div');
     host.innerHTML = '<span>x</span><b slot="a">y</b>';
     document.body.append(host);
     var root = host.attachShadow({ mode: 'open' });
     root.innerHTML = '<slot name="none" style="color: rgb(0, 128, 0)"></slot>' +
       '<slot style="color: rgb(255, 0, 0)"></slot>' +
       '<slot name="b" style="color: rgb(0, 0, 255)"></slot>';
     var span = host.firstChild, b = host.lastChild;
     var r = [getComputedStyle(span).color];
     root.querySelector('slot').removeAttribute('name');
     r.push(getComputedStyle(span).color);
     b.setAttribute('slot', 'b');
     r.push(getComputedStyle(b).color);
     return r;`,
  );
  assert.deepEqual(out, ['rgb(255, 0, 0)', 'rgb(0, 128, 0)', 'rgb(0, 0, 255)']);
});

test("a shadow root's children count one another as siblings in sibling-index() and sibling-count()", async () => {
  // CSS Values 5, 9 (WPT's calc-sibling-function-in-shadow-dom): every
  // child of a shadow root counted as the first of one
  const out = await inPage(
    `var host = document.createElement('div');
     document.body.append(host);
     var root = host.attachShadow({ mode: 'open' });
     root.innerHTML = '<style>p { z-index: sibling-index(); order: sibling-count() }</style><p></p><p></p>';
     var ps = root.querySelectorAll('p');
     return [getComputedStyle(ps[0]).zIndex, getComputedStyle(ps[1]).zIndex,
       getComputedStyle(ps[1]).order];`,
  );
  assert.deepEqual(out, ['2', '3', '3']);
});

test("document.head is the root's first <head> child in HTML's namespace, and getElementsByName finds HTML's elements alone", async () => {
  // WPT dom-tree-accessors/document.head-02,
  // document.getElementsByName-namespace
  const out = await inPage(
    `var HTML = 'http://www.w3.org/1999/xhtml';
     var head = document.head, seen = [head === document.querySelector('head')];
     var head2 = document.createElementNS(HTML, 'blah:head');
     document.documentElement.insertBefore(head2, head);
     seen.push(document.head === head2);
     var head3 = document.createElementNS('https://example.com/', 'blah:head');
     document.documentElement.insertBefore(head3, head2);
     seen.push(document.head === head2);
     head2.remove(); head3.remove();
     var div = document.createElement('div');
     div.innerHTML = '<p name="m"><math name="m"></math><svg name="m"></svg></p>';
     document.body.append(div);
     var named = document.getElementsByName('m');
     seen.push(named.length, named[0] === div.firstChild);
     div.firstChild.removeAttribute('name');
     seen.push(named.length);
     div.remove();
     return seen;`,
  );
  assert.deepEqual(out, [true, true, true, 1, true, 0]);
});
