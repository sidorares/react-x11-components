// <Html scripts>' DOM as WPT's `dom/` holds a page to it: `DOMTokenList`
// (DOM 7.1), Node's constants and a disconnected node's position (4.4),
// one mutation record a replacement (4.2.3), a range over a processing
// instruction (5.5), `attachShadow` on what is no HTML element (4.9), a
// made document's URL (4.5), and a copy of a customized built-in.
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
    `<div id="box"></div><script>
     var out;
     try { out = (function () {${code}})(); } catch (e) { out = 'threw ' + e; }
     console.log('out ' + JSON.stringify(out));
     </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

/** What an async function of the page's comes to, through JSON. */
async function laterInPage(code: string): Promise<unknown> {
  const page = await scriptedPage(
    `<div id="box"></div><script>
     var task = function () { return new Promise(function (r) { setTimeout(r); }); };
     (async function () {${code}})().then(
       function (out) { console.log('out ' + JSON.stringify(out)); },
       function (e) { console.log('out ' + JSON.stringify('threw ' + e)); });
     </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

const name = (f: string): string =>
  `(function () { try { ${f}; return 'none'; } catch (e) { return e.name; } })()`;

test('an element’s part names are a token list over its part attribute', async () => {
  // CSS Shadow 1, 4.1; WPT css-shadow/part/part-name-idl and
  // invalidation-change-part-name-idl-*
  const out = await inPage(
    `var el = document.createElement('span');
     var empty = [el.part.length, el.part === el.part];
     el.part.add('a', 'b');
     var added = el.getAttribute('part');
     el.part = 'c d';
     return [empty, added, el.getAttribute('part'), Array.from(el.part),
       'part' in Element.prototype];`,
  );
  assert.deepEqual(out, [[0, true], 'a b', 'c d', ['c', 'd'], true]);
});

test(':link is an <a> or an <area> with an href, and :required a control required applies to', async () => {
  // HTML 16.1; WPT selectors/pseudo-classes/link and required-optional-hidden
  const out = await inPage(
    `document.body.insertAdjacentHTML('beforeend',
       '<a id="a1" href="x"></a><area id="a2" href="x"><link id="a3" href="x">' +
       '<a id="a4"></a><input id="i1" required><input id="i2" type="hidden" required>' +
       '<input id="i3" type="checkbox" required>');
     var links = Array.from(document.querySelectorAll(':link, :any-link'),
       function (e) { return e.id; });
     var i2 = document.getElementById('i2');
     var req = [i2.matches(':required'), i2.matches(':optional')];
     i2.type = 'text';
     req.push(i2.matches(':required'),
       document.getElementById('i1').matches(':required'),
       document.getElementById('i3').matches(':required'));
     return [links, req];`,
  );
  assert.deepEqual(out, [
    ['a1', 'a2'],
    [false, true, true, true, true],
  ]);
});

test('a class list is an ordered set of the attribute’s tokens', async () => {
  const out = await inPage(
    `var el = document.createElement('p');
     el.setAttribute('class', ' a b  a ');
     var list = el.classList;
     var read = [list.length, list[0], list[1], list[2], list.value,
       Object.keys(list), Array.from(list.entries())];
     list.add('c');
     var added = el.getAttribute('class');
     var bare = document.createElement('p');
     bare.classList.remove('x');
     var errors = [${name("list.add('')")}, ${name("list.add('a b')")},
       ${name("list.replace('a', '')")}, ${name('list.contains()')}];
     list.replace('c', 'a');
     return [read, added, bare.hasAttribute('class'), errors,
       el.getAttribute('class'), list.toggle('z', false), String(list),
       list.supports === undefined, ${name("list.supports('a')")}];`,
  );
  assert.deepEqual(out, [
    [
      2,
      'a',
      'b',
      null,
      ' a b  a ',
      ['0', '1'],
      [
        [0, 'a'],
        [1, 'b'],
      ],
    ],
    'a b c',
    false,
    ['SyntaxError', 'InvalidCharacterError', 'SyntaxError', 'TypeError'],
    'a b',
    false,
    'a b',
    false,
    'TypeError',
  ]);
});

test('a date and time is read normalized, and a list of addresses stripped address by address', async () => {
  // HTML 2.3.5.5 and 4.10.5.1.5; WPT forms/the-input-element/datetime-local
  // and email
  const out = await inPage(
    `function v(type, value, multiple) {
       var i = document.createElement('input'); i.type = type;
       if (multiple) i.multiple = true;
       i.value = value; return i.value;
     }
     return [v('datetime-local', '2014-01-01 11:11'),
       v('datetime-local', '2014-01-01T00:00:00.000'),
       v('datetime-local', '2022-04-19T12:34:56.010'),
       v('datetime-local', '2022-04-19T12:34:05'),
       v('email', ' a@b.c , d@e.f ', true),
       v('email', ' a@b.c ')];`,
  );
  assert.deepEqual(out, [
    '2014-01-01T11:11',
    '2014-01-01T00:00',
    '2022-04-19T12:34:56.01',
    '2022-04-19T12:34:05',
    'a@b.c,d@e.f',
    'a@b.c',
  ]);
});

test('Node’s constants are fixed, and two trees have an order', async () => {
  const out = await inPage(
    `var d = Object.getOwnPropertyDescriptor(Node, 'DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC');
     var p = Object.getOwnPropertyDescriptor(Node.prototype, 'ELEMENT_NODE');
     var a = document.createElement('a'), b = document.createElement('b');
     var ab = a.compareDocumentPosition(b), ba = b.compareDocumentPosition(a);
     return [d.value, d.writable, d.configurable, d.enumerable, p && p.value,
       Node.NOTATION_NODE, (ab | ba) === (1 | 32 | 2 | 4), ab & 1, ab & 32];`,
  );
  assert.deepEqual(out, [32, false, false, true, 1, 12, true, 1, 32]);
});

test('isEqualNode compares what DOM compares: namespaces, attributes in any order, a target, and no document’s properties', async () => {
  const out = await inPage(
    `var p = document.createElement('div');
     var q = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
     var r = document.createElementNS('x', 'div');
     var a = document.createElement('p'), b = document.createElement('p');
     a.setAttributeNS('n1', 'x', '1'); b.setAttributeNS('n2', 'x', '1');
     var c = document.createElement('p'), d = document.createElement('p');
     c.setAttribute('a', '1'); c.setAttribute('b', '2');
     d.setAttribute('b', '2'); d.setAttribute('a', '1');
     var x = document.implementation.createDocument(null, 'r');
     var h1 = document.implementation.createHTMLDocument('t');
     var h2 = new DOMParser().parseFromString(
       '<!DOCTYPE html><html><head><title>t</title></head><body></body></html>', 'text/html');
     return [p.isEqualNode(q), p.isEqualNode(r), a.isEqualNode(b), c.isEqualNode(d),
       x.createProcessingInstruction('a', 'd').isEqualNode(x.createProcessingInstruction('b', 'd')),
       h1.isEqualNode(h2)];`,
  );
  assert.deepEqual(out, [true, false, false, true, false, true]);
});

test('a <style> is CSS only where its type is none, empty or text/css in any case, exactly', async () => {
  // HTML 4.2.6, "update a style block"; WPT the-style-element/style_type_html
  const out = await inPage(
    `var seen = [], before = document.styleSheets.length;
     ['', 'TEXT/CsS', ' text/css ', 'text/css; charset=utf-8', 'text/less'].forEach(
       function (type) {
         var s = document.createElement('style');
         s.type = type; s.textContent = '#box { color: rgb(0, 128, 0) }';
         document.head.append(s);
         seen.push(getComputedStyle(box).color === 'rgb(0, 128, 0)',
           document.styleSheets.length - before);
         s.remove();
       });
     return seen;`,
  );
  assert.deepEqual(out, [true, 1, true, 1, false, 0, false, 0, false, 0]);
});

test('replaceChild and a fragment each make the records a browser makes', async () => {
  const out = await inPage(
    `var box = document.getElementById('box');
     box.innerHTML = '<i></i><b></b>';
     var records = [];
     var mo = new MutationObserver(function () {});
     mo.observe(box, { childList: true });
     box.replaceChild(box.lastChild, box.firstChild);
     var internal = mo.takeRecords().map(function (r) {
       return [r.addedNodes.length, r.removedNodes.length];
     });
     var frag = document.createDocumentFragment();
     frag.append(document.createElement('u'), document.createElement('s'));
     mo.observe(frag, { childList: true });
     box.appendChild(frag);
     var moved = mo.takeRecords().map(function (r) {
       return [r.target === frag, r.addedNodes.length, r.removedNodes.length];
     });
     box.replaceChildren(box.firstChild);
     var all = mo.takeRecords().map(function (r) {
       return [r.addedNodes.length, r.removedNodes.length];
     });
     return [internal, moved, all];`,
  );
  assert.deepEqual(out, [
    [
      [0, 1],
      [1, 1],
    ],
    [
      [true, 0, 2],
      [false, 2, 0],
    ],
    [[1, 3]],
  ]);
});

test('a subtree removed from an observed one is observed until the observers are notified, takeRecords or not', async () => {
  const out = await laterInPage(
    `var box = document.getElementById('box');
     var child = document.createElement('i'), grand = document.createElement('b');
     child.append(grand); box.append(child);
     var said = function (records) {
       return records.map(function (r) {
         return r.type + ' ' + r.target.localName + ' +' + r.addedNodes.length +
           ' -' + r.removedNodes.length + (r.attributeName ? ' ' + r.attributeName : '');
       });
     };
     var mo = new MutationObserver(function () {});
     mo.observe(box, { childList: true, attributes: true, subtree: true });
     child.remove();
     child.append(document.createElement('u'));
     var first = said(mo.takeRecords());
     grand.setAttribute('data-x', '');
     var taken = said(mo.takeRecords());
     await task();
     child.append(document.createElement('s'));
     var after = said(mo.takeRecords());
     // observed again, the registration's transient observers go with it
     var p = document.createElement('p'), q = document.createElement('q');
     p.append(q); box.append(p); await task();
     q.remove();
     mo.observe(box, { childList: true, subtree: true });
     q.append(document.createElement('a'));
     var again = said(mo.takeRecords());
     return [first, taken, after, again];`,
  );
  assert.deepEqual(out, [
    ['childList div +0 -1', 'childList i +1 -0'],
    ['attributes b +0 -0 data-x'],
    [],
    ['childList p +0 -1'],
  ]);
});

test('the observers’ microtask is queued as a record is, or a removed node is observed, and not before', async () => {
  const out = await laterInPage(
    `var order = [];
     var t = document.createElement('div');
     var mo = new MutationObserver(function () { order.push('observer'); });
     mo.observe(t, { attributes: true });
     document.createElement('div').append('text');
     Promise.resolve().then(function () { order.push('promise'); });
     t.setAttribute('data-x', '');
     await task();
     var first = order.splice(0);
     var p = document.createElement('p'), c = document.createElement('i');
     p.append(c);
     var mo2 = new MutationObserver(function () { order.push('observer'); });
     mo2.observe(p, { attributes: true, subtree: true });
     c.remove();
     Promise.resolve().then(function () { order.push('promise'); });
     c.setAttribute('data-y', '');
     await task();
     return [first, order];`,
  );
  assert.deepEqual(out, [
    ['promise', 'observer'],
    ['observer', 'promise'],
  ]);
});

test('nodes moved out of an observed subtree again and again in one task are observed once each', async () => {
  // each move took on what every node around it was observed by, so the
  // list doubled a move until the op overflowed (WPT's
  // input-events-exec-command)
  const out = await laterInPage(
    `var box = document.getElementById('box'), heard = 0;
     var mo = new MutationObserver(function (list) { heard += list.length; });
     mo.observe(document, { childList: true, subtree: true });
     var a = document.createElement('i'), b = document.createElement('b');
     box.append(a, b);
     for (var turn = 0; turn < 30; turn++) {
       a.append(b); box.append(b); b.append(a); box.append(a);
     }
     await task();
     return [heard, box.childNodes.length];`,
  );
  assert.deepEqual(out, [241, 2]);
});

test('what the parser puts in between two scripts is one batch of records to an observer', async () => {
  // WPT's dom/nodes/MutationObserver-document, which heard the first node
  // alone and the rest after the next script had disconnected it
  const page = await scriptedPage(
    `<script>
     var heard = [];
     var mo = new MutationObserver(function (list) {
       heard.push(list.map(function (r) {
         return r.target.nodeName + '+' + r.addedNodes[0].nodeName; }).join());
     });
     mo.observe(document, { subtree: true, childList: true });
     </script><p></p><script>
     mo.disconnect();
     console.log('out ' + JSON.stringify(heard));
     </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, ['BODY+P,BODY+SCRIPT,SCRIPT+#text']);
});

test('the parser writes on to the text just before it, whatever came between, and a style and a textarea are the texts straight in them', async () => {
  // HTML 13.2.6.1, "insert a character"; WPT's
  // parser-text-node-coalescing-and-mutations
  const page = await scriptedPage(
    `<div id="box">before<script>document.currentScript.remove();</script>after</div>
     <p id="off">a<!-- c -->b</p>
     <style id="st">#box { color: rgb(1, 2, </style><table><script>
     document.getElementById('st').appendChild(document.querySelector('table'));</script>3); }</table>
     <textarea id="ta">initial </textarea><script>
     var i = document.createElement('i'); i.textContent = 'no';
     document.getElementById('ta').append(i, 'more');
     var box = document.getElementById('box');
     console.log('out ' + JSON.stringify([box.childNodes.length, box.textContent,
       document.getElementById('off').childNodes.length,
       document.getElementById('st').sheet.cssRules.length, getComputedStyle(box).color,
       document.getElementById('ta').value]));
     </script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    1,
    'beforeafter',
    3,
    1,
    'rgb(1, 2, 3)',
    'initial more',
  ]);
  page.result.unmount();
});

test('a textarea’s value has line feeds, and wrap=hard breaks what a form sends at its cols', async () => {
  // HTML 4.10.11; WPT forms/the-textarea-element/wrapping-transformation
  const out = await inPage(
    `var form = document.createElement('form');
     var t = document.createElement('textarea');
     t.name = 't'; t.cols = 10; form.append(t); document.body.append(form);
     t.textContent = 'a\\nb\\rc\\r\\nd';
     var plain = [t.value, new FormData(form).get('t')];
     t.setAttribute('wrap', 'HaRd');
     t.value = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
     var cut = new FormData(form).get('t');
     t.value = 'Some text that is too long';
     var words = new FormData(form).get('t');
     t.value = words;
     return [plain, cut, words, new FormData(form).get('t') === words];`,
  );
  assert.deepEqual(out, [
    ['a\nb\nc\nd', 'a\nb\nc\nd'],
    'ABCDEFGHIJ\nKLMNOPQRST\nUVWXYZ',
    'Some text \nthat is \ntoo long',
    true,
  ]);
});

test("a TreeWalker's currentNode takes a node and nothing else", async () => {
  const out = await inPage(`
    var w = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    var threw = [null, {}, window, 'x', undefined].map(function (v) {
      try { w.currentNode = v; return 'none'; } catch (e) { return e.name; }
    });
    var kept = w.currentNode === document.body;
    w.currentNode = document.documentElement;
    return [threw.join(), kept, w.currentNode === document.documentElement];
  `);
  assert.deepEqual(out, [Array(5).fill('TypeError').join(), true, true]);
});

test('a range counts a processing instruction’s data, and surrounds nothing in a text', async () => {
  const out = await inPage(
    `var xml = document.implementation.createDocument(null, 'r', null);
     var pi = xml.createProcessingInstruction('t', 'abcd');
     xml.documentElement.appendChild(pi);
     var range = xml.createRange();
     range.setStart(pi, 4);
     range.setEnd(pi, 4);
     var bad = null;
     try { range.setStart(pi, 5); } catch (e) { bad = e.name; }
     var r2 = document.createRange();
     var t = document.createTextNode('xy');
     document.getElementById('box').append(t);
     r2.setStart(t, 0); r2.setEnd(t, 1);
     var surround = ${name("r2.surroundContents(document.createTextNode('n'))")};
     return [range.startOffset, bad, surround];`,
  );
  assert.deepEqual(out, [4, 'IndexSizeError', 'HierarchyRequestError']);
});

test('a range expands to the word, the sentence, the block or the document around it, and stays in its tree', async () => {
  // Blink's and WebKit's, which no specification has; WPT's
  // Range-expand-shadow
  const out = await inPage(
    `document.getElementById('box').innerHTML =
       '<p id="p">One <b id="b">two</b>three. Four  five!<br>six</p>' +
       '<p id="q">x<span id="host"></span>world</p>' +
       '<div id="empty" style="display:flex"></div><p id="none" style="display:none">hid</p>';
     var root = document.getElementById('host').attachShadow({ mode: 'open' });
     root.innerHTML = '<span>in side</span>';
     var by = function (id) { return document.getElementById(id); };
     var at = function (node, offset, unit, end) {
       var r = document.createRange();
       r.setStart(node, offset);
       if (end) r.setEnd(end[0], end[1]);
       r.expand(unit);
       return r;
     };
     var tail = by('b').nextSibling;
     return [
       ['word', 'Sentence', 'block'].map(function (unit) {
         return at(by('b').firstChild, 1, unit).toString();
       }),
       at(by('p').firstChild, 1, 'word', [by('b').firstChild, 1]).toString(),
       at(tail, 8, 'sentence').toString(),
       // no unit of its own, nothing around it, and the end of a paragraph
       [at(tail, 1, 'line'), at(tail, 1), at(by('empty'), 0, 'word'),
        at(by('none').firstChild, 1, 'word'), at(by('p').lastChild, 3, 'word')]
         .map(function (r) { return r.collapsed; }),
       ['word', 'sentence'].map(function (unit) {
         return at(by('q').lastChild, 0, unit).toString();
       }),
       ['word', 'sentence', 'block', 'document'].map(function (unit) {
         var r = at(root.firstChild.firstChild, 4, unit);
         return r.startContainer.getRootNode() === root &&
           r.endContainer.getRootNode() === root && r.toString();
       }),
       /six.*world/.test(at(by('q').firstChild, 0, 'document').toString()),
       at(document.createTextNode('two words'), 5, 'word').toString()];`,
  );
  assert.deepEqual(out, [
    ['twothree', 'One twothree. ', 'One twothree. Four  five!six'],
    'One twothree',
    'Four  five!',
    [true, true, true, true, true],
    ['world', 'xworld'],
    ['side', 'in side', 'in side', 'in side'],
    true,
    '',
  ]);
});

test('a processing instruction’s target is an XML Name, and its data has no ?>', async () => {
  const out = await inPage(
    `var made = function (t, d) {
       try { document.createProcessingInstruction(t, d); return 'made'; }
       catch (e) { return e.name; }
     };
     return [made('-A', 'x'), made('0A', 'x'), made('A B', 'x'), made('\\u00b7A', 'x'),
       made('A', '?>'), made('xml:fail', 'x'), made('A\\u00b7A', 'x'), made('_0', 'x')];`,
  );
  assert.deepEqual(out, [
    'InvalidCharacterError',
    'InvalidCharacterError',
    'InvalidCharacterError',
    'InvalidCharacterError',
    'InvalidCharacterError',
    'made',
    'made',
    'made',
  ]);
});

test('a link’s rel is split on ASCII white space, which a vertical tab is not', async () => {
  // HTML 2.3.8; WPT the-link-element/link-rel-attribute-tokenization: a
  // sheet is the document's once its `load` is told
  const page = await scriptedPage(
    `<script>
     var before = document.styleSheets.length, seen = [];
     var count = function () { seen.push(document.styleSheets.length - before); };
     var link = document.createElement('link');
     link.href = 'data:text/css,'; document.head.append(link);
     var loaded = function (rel) {
       return new Promise(function (r) { link.onload = r; link.rel = rel; });
     };
     link.onload = function () { seen.push('loaded'); };
     link.rel = 'test\\u000bstylesheet';
     setTimeout(function () {
       count();
       loaded('test\\u000cstylesheet').then(function () {
         count();
         link.rel = ''; count();
         getComputedStyle(document.body).color;
         return loaded('\\t\\nstylesheet\\r ');
       }).then(function () {
         count(); console.log('out ' + JSON.stringify(seen));
       });
     }, 0);</script>`,
    5000,
    {},
    1,
    '<!doctype html>',
    {},
    {
      onResource: () =>
        Promise.resolve({ kind: 'stylesheet' as const, text: '' }),
    },
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [0, 1, 0, 1]);
});

test('only an HTML element hosts a shadow root, by its local name whatever its prefix', async () => {
  // DOM 4.9, "valid shadow host name": an `xhtml:div` an XML document wrote
  // is a `div` (WPT's shadow-dom/host-with-namespace)
  const out = await inPage(
    `var svg = document.createElementNS('http://www.w3.org/2000/svg', 'div');
     var html = 'http://www.w3.org/1999/xhtml';
     return [${name("svg.attachShadow({ mode: 'open' })")},
       ${name("document.createElement('div').attachShadow({ mode: 'open' })")},
       ${name("document.createElementNS(html, 'x:div').attachShadow({ mode: 'open' })")},
       ${name("document.createElementNS(html, 'x:my-el').attachShadow({ mode: 'open' })")},
       ${name("document.createElementNS(html, 'x:img').attachShadow({ mode: 'open' })")}];`,
  );
  assert.deepEqual(out, [
    'NotSupportedError',
    'none',
    'none',
    'none',
    'NotSupportedError',
  ]);
});

test('a noscript is hidden where scripts run, and an element of its name in another namespace is not', async () => {
  // HTML 15.3.1; WPT's non-html-noscript
  const out = await inPage(
    `return ['http://www.w3.org/1999/xhtml', 'http://www.w3.org/2000/svg', 'urn:x'].map(function (ns) {
       return getComputedStyle(document.body.appendChild(document.createElementNS(ns, 'noscript'))).display;
     });`,
  );
  assert.deepEqual(out, ['none', 'inline', 'inline']);
});

test('dir=auto reads a field’s value only where it is text, and a slot in a shadow tree as its host', async () => {
  // HTML 3.2.6.4; WPT global-attributes/dir-auto-form-associated and
  // dir-slots-directionality
  const out = await inPage(
    `function dir(el) { return el.matches(':dir(rtl)') ? 'rtl' : 'ltr'; }
     var seen = [];
     ['text', 'checkbox', 'radio'].forEach(function (type) {
       var i = document.createElement('input');
       i.type = type; i.dir = 'auto'; i.value = '\\u05d0';
       document.body.append(i); seen.push(dir(i));
     });
     var host = document.createElement('div');
     host.dir = 'rtl'; host.textContent = 'abc';
     document.body.append(host);
     var root = host.attachShadow({ mode: 'open' });
     root.innerHTML = '<span dir="auto"><slot></slot></span>';
     seen.push(dir(root.firstChild));
     host.dir = 'ltr'; host.textContent = '\\u05d0';
     seen.push(dir(root.firstChild));
     return seen;`,
  );
  assert.deepEqual(out, ['rtl', 'ltr', 'ltr', 'rtl', 'ltr']);
});

test('a document made by a script is at about:blank', async () => {
  const out = await inPage(
    `var impl = document.implementation;
     return [impl.createDocument(null, null, null).URL,
       impl.createHTMLDocument('x').documentURI, new Document().URL,
       document.URL === 'about:blank'];`,
  );
  assert.deepEqual(out, ['about:blank', 'about:blank', 'about:blank', false]);
});

test('an element’s HTML-ness is its document’s: tagName and a new tag list follow an adoption, and a live list keeps its own', async () => {
  const out = await inPage(
    `var x = document.implementation.createDocument('http://www.w3.org/1999/xhtml', 'div', null);
     var t = document.createElement('t');
     var before = t.tagName;
     x.documentElement.appendChild(t);
     var p = document.createElement('div');
     var c = [document.createElementNS('http://www.w3.org/1999/xhtml', 'a'),
       document.createElementNS('http://www.w3.org/1999/xhtml', 'A'),
       document.createElementNS('', 'a'), document.createElementNS('', 'A')];
     c.forEach(function (e) { p.append(e); });
     var live = p.getElementsByTagName('A');
     var at = function (l) { return Array.from(l).map(function (e) { return c.indexOf(e); }).join(); };
     var first = at(live);
     x.documentElement.appendChild(p);
     return [before, t.tagName, first, at(live), at(p.getElementsByTagName('A'))];`,
  );
  assert.deepEqual(out, ['T', 't', '0,3', '0,3', '1,3']);
});

test('what append() and its kin are handed several of is gathered in a fragment of the node document of where it goes, and adopted no further', async () => {
  // DOM 4.2.6, "convert nodes into a node", given this's node document: the
  // fragment was made in the page's document, so an element appended beside
  // a string in the document it was in already was adopted into the page's
  // and back, and heard both
  const out = await inPage(
    `var r = [];
     customElements.define('x-adopted', class extends HTMLElement {
       adoptedCallback(from, to) { r.push(to === d ? 'in' : 'out'); }
     });
     var d = document.implementation.createHTMLDocument();
     var el = document.createElement('x-adopted');
     d.body.append(el);
     d.body.append(el, 'a');
     d.body.prepend('b', el);
     el.before(d.createElement('i'), 'c');
     el.after('e', 'f');
     el.replaceWith(el, 'g');
     d.body.replaceChildren(el, 'h');
     r.push(d.body.lastChild.ownerDocument === d, d.body.textContent);
     return r;`,
  );
  assert.deepEqual(out, ['in', true, 'h']);
});

test('new Document() is an XML document whose interface is Document, and no XMLDocument', async () => {
  const out = await inPage(
    `var d = new Document();
     return [d instanceof XMLDocument, Object.getPrototypeOf(d) === Document.prototype,
       d.contentType, d.createElement('DIV').localName,
       document.implementation.createDocument(null, 'x') instanceof XMLDocument];`,
  );
  assert.deepEqual(out, [false, true, 'application/xml', 'DIV', true]);
});

test('a script’s and a title’s text is that of their Text children, a CDATA section among them, and of no element', async () => {
  // DOM 4.11, "child text content"; WPT's script-text-xhtml
  const out = await inPage(
    `var doc = new DOMParser().parseFromString(
       '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>a<![CDATA[<b>]]></title></head><body><script type="x">1<x>2</x><![CDATA[3]]></scr' + 'ipt></body></html>',
       'application/xhtml+xml');
     return [doc.querySelector('script').text, doc.querySelector('title').text];`,
  );
  assert.deepEqual(out, ['13', 'a<b>']);
});

test('document.implementation is one DOMImplementation, which no page constructs', async () => {
  const out = await inPage(
    `var i = document.implementation;
     var made;
     try { new DOMImplementation(); made = 'made'; } catch (e) { made = e.name; }
     return [i === document.implementation, i instanceof DOMImplementation, made,
       DOMImplementation.prototype.createDocument.length,
       i.createHTMLDocument('x').title];`,
  );
  assert.deepEqual(out, [true, true, 'TypeError', 2, 'x']);
});

test('a focus told inside a script runs none of its microtasks, and a custom element is connected after its constructor', async () => {
  // HTML 8.1.4.4: microtasks wait for the stack to empty. Speedometer's
  // TodoMVC web components app upgrades an app whose constructor appends a
  // topbar that focuses its input as it is connected; the `focusin` the host
  // told ran the backup queue, and the app's `connectedCallback` with it.
  const out = await inPage(
    `var r = [];
     var input = box.appendChild(document.createElement('input'));
     input.addEventListener('focusin', function () { r.push('focusin'); });
     Promise.resolve().then(function () { r.push('microtask'); });
     input.focus();
     r.push('after focus');
     var input2 = box.appendChild(document.createElement('input'));
     customElements.define('x-bar', class extends HTMLElement {
       connectedCallback() { input2.focus(); r.push('bar in'); }
     });
     box.appendChild(document.createElement('x-app'));
     customElements.define('x-app', class extends HTMLElement {
       constructor() {
         super();
         this.attachShadow({ mode: 'open' }).append(
           document.createElement('x-bar'),
         );
         this.ready = true;
       }
       connectedCallback() { r.push('app in ' + this.ready); }
     });
     return r;`,
  );
  assert.deepEqual(out, ['focusin', 'after focus', 'bar in', 'app in true']);
});

test('a message’s listeners each run the microtasks they queued before the next one, and those of an event a script dispatches wait for the script', async () => {
  // WPT's checkpoint-after-window-onerror; the stack is empty after a
  // callback of a task's own event, and not of a `dispatchEvent()`'s
  const out = await laterInPage(
    `var r = [];
     var on = function (at, type, name) {
       at.addEventListener(type, function () {
         r.push(name);
         Promise.resolve().then(function () { r.push(name + ' promise'); });
       });
     };
     on(window, 'message', 'a'); on(window, 'message', 'b');
     postMessage('x', '*');
     await task(); await task();
     var c = new MessageChannel();
     on(c.port1, 'message', 'c'); on(c.port1, 'message', 'd');
     c.port1.start(); c.port2.postMessage('y');
     await task(); await task();
     on(box, 'z', 'e'); on(box, 'z', 'f');
     box.dispatchEvent(new Event('z'));
     r.push('dispatched');
     await task();
     return r.join(', ');`,
  );
  assert.equal(
    out,
    'a, a promise, b, b promise, c, c promise, d, d promise, e, f, dispatched, e promise, f promise',
  );
});

test('a copy of a customized built-in is one, however it was made', async () => {
  const out = await inPage(
    `var K = class extends HTMLParagraphElement {};
     customElements.define('my-p', K, { extends: 'p' });
     var made = document.createElement('p', { is: 'my-p' });
     var newed = new K();
     return [made.constructor === K, made.cloneNode().constructor === K,
       newed.cloneNode(true).constructor === K];`,
  );
  assert.deepEqual(out, [true, true, true]);
});

test('a copy of an input keeps the checkedness a script set on it, and that it is dirty', async () => {
  // HTML 4.10.5, the cloning steps; WPT forms/the-input-element/cloning-steps
  const out = await inPage(
    `var a = document.createElement('input'); a.checked = true;
     var b = document.createElement('input'); b.checked = false;
     var c = b.cloneNode(); c.setAttribute('checked', '');
     var box = document.createElement('div'); box.append(a);
     return [a.cloneNode().checked, c.checked,
       box.cloneNode(true).firstChild.checked];`,
  );
  assert.deepEqual(out, [true, false, true]);
});

test('a detached checkbox or radio a click ticks tells no input and no change', async () => {
  const out = await inPage(
    `var told = [];
     ['checkbox', 'radio'].forEach(function (type) {
       var i = document.createElement('input');
       i.type = type;
       var n = 0;
       i.oninput = function () { n++; };
       i.onchange = function () { n++; };
       i.click();
       told.push(type + ' ' + n + ' ' + i.checked);
       document.body.append(i);
       i.checked = false;
       i.click();
       told.push(type + ' ' + n);
     });
     return told;`,
  );
  assert.deepEqual(out, [
    'checkbox 0 true',
    'checkbox 2',
    'radio 0 true',
    'radio 2',
  ]);
});

test('an is value given before its definition is kept, written and upgraded by', async () => {
  const out = await inPage(
    `var made = document.createElement('p', { is: 'later-p' });
     var ns = document.createElementNS('http://www.w3.org/1999/xhtml', 'p',
       { is: 'later-p' });
     var holder = document.createElement('div');
     holder.append(made);
     var markup = holder.innerHTML;
     var copy = made.cloneNode();
     made.setAttribute('is', 'other-p');
     var before = [made.matches(':defined'), ns.matches(':defined'),
       document.createElement('p', { is: '' }).matches(':defined')];
     var K = class extends HTMLParagraphElement {};
     customElements.define('later-p', K, { extends: 'p' });
     document.body.append(holder, ns, copy);
     return [markup, before, made instanceof K, ns instanceof K,
       copy instanceof K, made.matches(':defined')];`,
  );
  assert.deepEqual(out, [
    '<p is="later-p"></p>',
    [false, false, false],
    true,
    true,
    true,
    true,
  ]);
});

test('a source sizes the img it is chosen for in a style read as the page is parsed', async () => {
  // before any image has been chosen for, which had no viewport to choose
  // for (WPT's dimension-attributes)
  const out = await inPage(`
    const box = document.getElementById('box');
    box.style.display = 'none';
    box.innerHTML = '<picture><source srcset="/a.png" width="200" height="20%"><img></picture>';
    const style = getComputedStyle(box.querySelector('img'));
    return [style.width, style.height];
  `);
  assert.deepEqual(out, ['200px', '20%']);
});

test('a select’s options are cut to a length past the most it makes, and no more are made', async () => {
  const out = await inPage(`
    const select = document.createElement('select');
    select.options.length = 100001;
    const refused = select.options.length;
    select.options.length = 100000;
    select.append(new Option(), new Option());
    select.options.length = 100001;
    return [refused, select.options.length];
  `);
  assert.deepEqual(out, [0, 100001]);
});

test('the window’s operations and attributes are as Web IDL has them, and Window constructs nothing', async () => {
  const out = await inPage(`
    const kind = (name) => typeof Object.getOwnPropertyDescriptor(window, name).get;
    const threw = (f) => { try { f(); return 'no'; } catch (e) { return e.name; } };
    return [
      [open, alert, confirm, prompt, postMessage].map((f) => f.length),
      ['navigation', 'customElements'].map(kind),
      threw(() => new Window()), threw(() => Document.parseHTML()),
      threw(() => Document.parseHTMLUnsafe()),
      navigation === window.navigation && customElements instanceof CustomElementRegistry,
      threw(() => Document.prototype.doctype), document.doctype.name,
      Object.getOwnPropertyDescriptor(Document.prototype, 'onvisibilitychange').get.name,
    ];
  `);
  assert.deepEqual(out, [
    [0, 0, 0, 0, 1],
    ['function', 'function'],
    'TypeError',
    'TypeError',
    'TypeError',
    true,
    'TypeError',
    'html',
    'get onvisibilitychange',
  ]);
});

test('a button in a select is a plain button, as one that runs a command is', async () => {
  // customizable select; WPT forms/the-button-element/button-type
  const out = await inPage(
    `var select = document.createElement('select');
     var a = document.createElement('button'), b = document.createElement('button');
     var c = document.createElement('button');
     select.append(a); b.setAttribute('command', '--x');
     c.setAttribute('type', 'reset'); select.append(c);
     return [a.type, b.type, document.createElement('button').type, c.type];`,
  );
  assert.deepEqual(out, ['button', 'button', 'submit', 'reset']);
});

test('a query asks its argument, and a pseudo-element matches nothing', async () => {
  const out = await inPage(
    `var box = document.getElementById('box');
     return [${name('document.querySelector()')}, ${name('box.matches()')},
       ${name('box.closest()')}, document.querySelector('#box::before'),
       document.querySelectorAll('#box:first-line, #box').length,
       ${name("document.querySelector('#box::nope')")},
       ${name("box.toggleAttribute('')")}, box.toggleAttribute("it's"),
       ${name('box.insertBefore(document.createElement("i"))')}];`,
  );
  assert.deepEqual(out, [
    'TypeError',
    'TypeError',
    'TypeError',
    null,
    1,
    'SyntaxError',
    'InvalidCharacterError',
    true,
    'TypeError',
  ]);
});

test('an attribute selector folds its name for an HTML element, and matches it as written on any other', async () => {
  // Selectors 4, 6.6 (dom/nodes/querySelector-mixed-case): a script's
  // `viewBox` on a drawing keeps its case, and what the parser made of one
  // has the name it adjusts to
  const out = await inPage(`
    var svgNs = 'http://www.w3.org/2000/svg';
    var box = document.createElement('div');
    box.innerHTML = '<svg id="parsed" viewBox="0 0 1 1"></svg>' +
      '<i id="html" dataIndex="0" TYPE="Text"></i>';
    var made = document.createElementNS(svgNs, 'svg');
    made.id = 'made';
    made.setAttribute('viewBox', 'v');
    made.setAttribute('dataIndex', '1');
    made.setAttribute('type', 'Text');
    box.append(made);
    document.body.append(box);
    var ids = function (selector) {
      return Array.from(box.querySelectorAll(selector), function (el) {
        return el.id;
      }).join();
    };
    var style = document.createElement('style');
    style.textContent = '#made[viewBox] { width: 7px }' +
      '#made[viewbox] { width: 8px } i[dataINDEX] { color: rgb(1, 2, 3) }';
    document.head.append(style);
    return [
      ids('[viewBox]'), ids('[VIEWBOX]'), ids('[dataIndex]'), ids('[dataindex]'),
      ids('[DataIndex]'), ids('[dataIndex="1"]'), ids('[ viewBox ^= "0" ]'),
      ids(':is(svg)[viewBox="V" i]'), ids(':not([dataIndex])'),
      ids('[TYPE="text"]'),
      getComputedStyle(made).width,
      getComputedStyle(document.getElementById('html')).color,
    ];
  `);
  assert.deepEqual(out, [
    'parsed,made',
    '',
    'html,made',
    'html',
    'html',
    'made',
    'parsed',
    'made',
    'parsed',
    'html',
    '7px',
    'rgb(1, 2, 3)',
  ]);
});

test("an attribute selector's i folds ASCII's letters and no other's", async () => {
  const out = await inPage(`
    var div = document.createElement('div');
    div.setAttribute('foo', '\\u00c4B');
    return ["[foo='\\u00e4b' i]", "[foo='\\u00c4b' i]", '[foo^="\\u00c4" i]',
      "[foo$='\\u00e4B' i]", "[foo*='b' i]"].map(function (selector) {
        return div.matches(selector);
      }).join();
  `);
  assert.strictEqual(out, 'false,true,true,false,true');
});

test('a query takes what a sheet takes: :host() and ::part() states match nothing, and :has(123) is no selector', async () => {
  // Selectors 4, 4.3 and 4.5 (`:has()` and `:not()` forgive nothing), CSS
  // Scoping 1, 3.2.1, CSS Shadow Parts 1, 4.2; WPT's parse-has, parse-not,
  // parse-is-where, parse-part and attribute-case/syntax
  const out = await inPage(
    `var box = document.getElementById('box');
     box.setAttribute('foo', 'BAR');
     var q = function (s) { try { return document.querySelectorAll(s).length; } catch (e) { return e.name; } };
     return [q(':has(123)'), q(':has(.a, 123)'), q(':not(:not())'), q('.foo*'),
       q('#box:not(:host(.a))'), q(':host(:is(div))'), q(':host(:state(--x))'),
       q('::part(foo):is(:focus)'), q('::part(foo):dir(ltr)'),
       q("[foo='bar' /**/ i]"), q("[foo='bar'/**/i/**/]"), q('[foo*=B]'),
       q('#box:has(> a, + b)')];`,
  );
  assert.deepEqual(out, [
    'SyntaxError',
    'SyntaxError',
    'SyntaxError',
    'SyntaxError',
    1,
    0,
    0,
    0,
    0,
    1,
    1,
    1,
    0,
  ]);
});

test('a form a submit button sends tells each control that is not valid, and is not sent', async () => {
  // HTML 4.10.21.3, "interactively validate the constraints"; WPT
  // forms/form-submission-0/historical
  const out = await inPage(
    `var form = document.createElement('form'), heard = [], sent = 0;
     form.innerHTML = '<input required name="a"><input required name="b" value="x">' +
       '<input type="submit">';
     document.body.append(form);
     form.addEventListener('invalid', function (e) { heard.push('form ' + e.target.name); });
     form.querySelector('[name=a]').oninvalid = function (e) { heard.push(e.target.name); };
     form.onsubmit = function (e) { sent++; e.preventDefault(); };
     form.querySelector('[type=submit]').click();
     form.noValidate = true;
     form.querySelector('[type=submit]').click();
     return [heard, sent];`,
  );
  assert.deepEqual(out, [['a'], 1]);
});

test('a form a button submits tells a custom control that is not valid', async () => {
  // WPT custom-elements/form-associated/ElementInternals-validation
  const out = await inPage(`
    customElements.define('x-f', class extends HTMLElement {
      static formAssociated = true;
      constructor() { super(); this.i = this.attachInternals(); }
    });
    const box = document.getElementById('box'), said = [];
    box.innerHTML = '<form><input type="submit"><x-f tabindex="0"></x-f></form>';
    const form = box.firstChild, el = form.lastChild;
    el.addEventListener('invalid', () => said.push('invalid'));
    form.addEventListener('submit', (e) => { e.preventDefault(); said.push('submit'); });
    el.i.setValidity({ valueMissing: true }, 'Fill it in');
    form.firstChild.click();
    el.i.setValidity({});
    form.firstChild.click();
    return said;
  `);
  assert.deepEqual(out, ['invalid', 'submit']);
});

test('a custom element’s internals have ARIA, and its form value is submitted', async () => {
  const out = await inPage(
    `var C = class extends HTMLElement {
       static get formAssociated() { return true; }
       constructor() { super(); this.i = this.attachInternals(); }
     };
     customElements.define('my-field', C);
     var form = document.createElement('form');
     form.innerHTML = '<my-field name="n"></my-field><my-field></my-field>';
     document.body.append(form);
     var fields = form.querySelectorAll('my-field');
     var i = fields[0].i;
     var before = [i.role, i.ariaLabel, i.ariaControlsElements, 'role' in i];
     i.role = 'slider';
     i.ariaControlsElements = [form];
     fields[0].i.setFormValue('v');
     var pairs = new FormData();
     pairs.append('a', '1'); pairs.append('b', '2');
     fields[1].i.setFormValue(pairs);
     var sent = Array.from(new FormData(form).entries());
     return [before, i.role, i.ariaControlsElements[0] === form,
       Object.isFrozen(i.ariaControlsElements), sent];`,
  );
  assert.deepEqual(out, [
    [null, null, null, true],
    'slider',
    true,
    true,
    [
      ['n', 'v'],
      ['a', '1'],
      ['b', '2'],
    ],
  ]);
});

test('a constructor a frame’s window defines constructs in its document, with NewTarget’s prototype as it is then', async () => {
  // HTML 3.2.3, [HTMLConstructor]; WPT custom-elements/htmlconstructor/
  // newtarget, enqueue-custom-element-callback-reactions-inside-another-callback
  const page = await scriptedPage(
    `<script>
     var frame = document.createElement('iframe');
     frame.srcdoc = '';
     frame.onload = function () {
       var w = frame.contentWindow;
       var log = [];
       class Parent extends w.HTMLElement {
         connectedCallback() { log.push('begin'); this.firstChild.remove(); log.push('end'); }
       }
       class Child extends w.HTMLElement {
         connectedCallback() { log.push('connected'); }
         disconnectedCallback() { log.push('disconnected'); }
       }
       w.customElements.define('p-a', Parent);
       w.customElements.define('c-a', Child);
       var parent = new Parent();
       parent.appendChild(new Child());
       w.document.body.appendChild(parent);
       // a prototype read as the element is made, and one that is no
       // object leaves the element its interface's
       var before = true, notObject = false;
       var later = { later: true };
       function T() { return Reflect.construct(w.HTMLElement, [], new.target); }
       var P = new Proxy(T, { get: function (t, n) {
         if (n !== 'prototype') return t[n];
         return notObject ? null : before ? {} : later;
       } });
       w.customElements.define('t-p', P);
       before = false;
       var made = new P();
       notObject = true;
       var plain = new P();
       console.log('out ' + JSON.stringify([log,
         parent.ownerDocument === w.document,
         Object.getPrototypeOf(made) === later,
         Object.getPrototypeOf(plain) === HTMLElement.prototype,
         plain.localName]));
     };
     document.body.appendChild(frame);
     </script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    ['begin', 'connected', 'disconnected', 'end'],
    true,
    true,
    true,
    't-p',
  ]);
  page.result.unmount();
});

test('what innerHTML makes in a tree of its own is upgraded as it returns, and a template’s contents are not', async () => {
  // HTML 13.2.6.1, "create an element for the token"; WPT
  // custom-elements/reactions/ShadowRoot, form-disabled-callback
  const out = await inPage(
    `var log = [];
     class U extends HTMLElement {
       constructor() { super(); log.push('constructed'); }
       connectedCallback() { log.push('connected'); }
     }
     customElements.define('u-p', U);
     var host = document.createElement('div');
     var root = host.attachShadow({ mode: 'closed' });
     root.innerHTML = '<u-p></u-p>';
     var steps = [log.splice(0), root.firstChild instanceof U];
     var box = document.createElement('fieldset');
     box.innerHTML = '<fieldset><u-p></u-p><template><u-p></u-p></template></fieldset>';
     steps.push(log.splice(0), box.querySelector('u-p') instanceof U,
       box.querySelector('template').content.firstChild instanceof U);
     document.body.append(host);
     steps.push(log.splice(0));
     var doc = document.implementation.createHTMLDocument('');
     doc.body.innerHTML = '<u-p></u-p>';
     steps.push(doc.body.firstChild instanceof U, log.splice(0));
     return steps;`,
  );
  assert.deepEqual(out, [
    ['constructed'],
    true,
    ['constructed'],
    true,
    false,
    ['connected'],
    false,
    [],
  ]);
});

test('a form-associated custom element hears its form owner change, after it hears it was connected', async () => {
  // HTML 4.10.17.3 and 4.13.5; WPT custom-elements/form-associated
  // form-associated-callback, -order and -form-attribute-removal
  const out = await inPage(
    `var log = [];
     customElements.define('f-a', class extends HTMLElement {
       static formAssociated = true;
       connectedCallback() { log.push(this.id + ' connected'); }
       disconnectedCallback() { log.push(this.id + ' disconnected'); }
       formAssociatedCallback(f) { log.push(this.id + ' form ' + (f ? f.id : null)); }
     });
     var form = document.createElement('form');
     form.id = 'f1';
     document.body.append(form);
     var a = document.createElement('f-a');
     a.id = 'a';
     var wrap = document.createElement('div');
     var b = document.createElement('f-a');
     b.id = 'b';
     var c = document.createElement('f-a');
     c.id = 'c';
     wrap.append(b, c);
     form.append(a);
     form.append(wrap);
     wrap.remove();
     var steps = [log.splice(0)];
     // a form attribute, and the forms with its id coming and going
     var one = document.createElement('form');
     one.id = 'dup';
     var two = document.createElement('form');
     two.id = 'dup';
     a.setAttribute('form', 'dup');
     document.body.append(one, two);
     steps.push(log.splice(0));
     one.remove();
     steps.push(log.splice(0), [a.attachInternals().form === two]);
     two.removeAttribute('id');
     a.removeAttribute('form');
     steps.push(log.splice(0));
     return steps;`,
  );
  assert.deepEqual(out, [
    [
      'a connected',
      'a form f1',
      'b connected',
      'b form f1',
      'c connected',
      'c form f1',
      'b disconnected',
      'b form null',
      'c disconnected',
      'c form null',
    ],
    ['a form null', 'a form dup'],
    ['a form dup'],
    [true],
    ['a form null', 'a form f1'],
  ]);
});

test('a form-associated custom element hears it is disabled, upgraded or not, and the parser’s form pointer is none of its', async () => {
  // HTML 4.13.5 step 12 and 13.2.6.1; WPT custom-elements/form-associated
  // form-disabled-callback, form-disabled-legend, form-upgrade-reactions
  const out = await inPage(
    `var log = [];
     var D = class extends HTMLElement {
       static formAssociated = true;
       static observedAttributes = ['disabled'];
       connectedCallback() { log.push('connected'); }
       attributeChangedCallback(n, was, now) { log.push('attribute ' + now); }
       formAssociatedCallback(f) { log.push('form ' + (f ? f.localName : null)); }
       formDisabledCallback(d) { log.push('disabled ' + d); }
     };
     customElements.define('f-d', D);
     var lone = new D();
     lone.setAttribute('disabled', '');
     lone.setAttribute('disabled', 'again');
     lone.removeAttribute('disabled');
     var steps = [log.splice(0)];
     var box = document.createElement('div');
     box.innerHTML = '<fieldset disabled><legend><f-d></f-d></legend><f-d></f-d></fieldset>';
     document.body.append(box);
     var shielded = box.querySelectorAll('f-d')[0];
     steps.push(log.splice(0));
     box.firstChild.prepend(document.createElement('legend'));
     steps.push(log.splice(0), [shielded.matches(':disabled')]);
     // upgraded where it already stands: what it is told after its
     // attribute and its being connected
     var form = document.createElement('form');
     var later = document.createElement('f-later');
     later.setAttribute('disabled', '');
     form.append(later);
     document.body.append(form);
     customElements.define('f-later', class extends D {});
     steps.push(log.splice(0));
     return steps;`,
  );
  assert.deepEqual(out, [
    [
      'attribute ',
      'disabled true',
      'attribute again',
      'attribute null',
      'disabled false',
    ],
    // upgraded as innerHTML returns, in the fieldset before it is in
    // the document, so disabled before it is connected
    ['disabled true', 'connected', 'connected'],
    ['disabled true'],
    [true],
    ['attribute ', 'connected', 'form form', 'disabled true'],
  ]);
  // the parser's form pointer gives a table's rows a form, and not a
  // form-associated custom element in them
  const page = await scriptedPage(
    `<script>
     customElements.define('f-p', class extends HTMLElement {
       static formAssociated = true;
       constructor() { super(); this.i = this.attachInternals(); }
     });
     </script>
     <table><form id="tf"><tr><td><f-p id="cell"></f-p></td></tr>
     <tr><td><input id="in"></td></tr></form></table>
     <script>
     var tf = document.getElementById('tf');
     console.log('out ' + JSON.stringify([
       document.getElementById('cell').i.form,
       document.getElementById('in').form === tf, tf.elements.length]));
     </script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [null, true, 1]);
  page.result.unmount();
});

test('a form’s reset reaches its form-associated custom elements, their internals have its labels, and one disabled takes no focus', async () => {
  // HTML 4.10.22, 4.10.2 and 6.6.2; WPT custom-elements/form-associated
  // form-reset-callback, ElementInternals-labels, focusability
  const out = await inPage(
    `var log = [];
     customElements.define('f-r', class extends HTMLElement {
       static formAssociated = true;
       constructor() { super(); this.i = this.attachInternals(); }
       formResetCallback() { log.push('reset ' + this.parentNode.lastChild.value); }
     });
     document.body.insertAdjacentHTML('beforeend',
       '<form id="rf"><label id="l">x <f-r></f-r></label>' +
       '<input type="reset"><output>default</output></form>');
     var form = document.getElementById('rf');
     var field = form.querySelector('f-r');
     var output = form.querySelector('output');
     output.value = 'updated';
     form.appendChild(field);
     form.appendChild(output);
     form.reset();
     var steps = [log.splice(0)];
     form.querySelector('[type=reset]').click();
     steps.push(log.splice(0));
     var label = document.getElementById('l');
     label.appendChild(field);
     steps.push([field.i.labels.length, field.i.labels[0] === label,
       label.form === form]);
     // disabled, it is no focusable area, whatever its tabindex
     field.tabIndex = 0;
     field.setAttribute('disabled', '');
     field.focus();
     var refused = document.activeElement === field;
     field.removeAttribute('disabled');
     field.focus();
     steps.push([refused, document.activeElement === field]);
     return steps;`,
  );
  assert.deepEqual(out, [
    ['reset default'],
    [],
    [1, true, true],
    [false, true],
  ]);
});

test('createElementNS gives a custom element its prefix after its constructor, a range constructs the copies it makes in tree order, and HTMLElement refuses what HTML refuses', async () => {
  // DOM 4.9 "create an element" 6.1.3.9 and 5.5; HTML 3.2.3; WPT
  // custom-elements Document-createElementNS-prefix-timing,
  // range-and-constructors, HTMLElement-constructor, upgrading/Node-cloneNode
  // and upgrading-parser-created-element
  const out = await inPage(
    `var seen = [];
     class P extends HTMLElement {
       constructor() { super(); seen.push([this.prefix, this.tagName]); }
     }
     customElements.define('pre-fixed', P);
     var made = document.createElementNS('http://www.w3.org/1999/xhtml', 'p:pre-fixed');
     var steps = [seen.splice(0)];
     // a copy is made with its prefix, and upgraded after
     var copy = made.cloneNode(false);
     steps.push(seen.splice(0), made.prefix, made.tagName,
       copy instanceof P, copy.prefix, copy.tagName);
     var order = [];
     customElements.define('r-c', class extends HTMLElement {
       constructor() { super(); order.push(this.id); }
     });
     var box = document.getElementById('box');
     box.innerHTML = '<r-c id="a"><r-c id="b"><r-c id="c"></r-c><i id="s"></i></r-c></r-c><r-c id="d"></r-c><i id="e"></i>';
     order.length = 0;
     var range = new Range();
     range.setStart(document.getElementById('s'), 0);
     range.setEnd(document.getElementById('e'), 0);
     range.cloneContents();
     steps.push(order.splice(0));
     range.extractContents();
     steps.push(order.splice(0));
     var thrown = function (f) { try { f(); return 'none'; } catch (e) { return e.name; } };
     customElements.define('h-e', HTMLElement);
     class Para extends HTMLParagraphElement {}
     customElements.define('not-a-para', Para);
     // an upgrade's second super() finds the element already constructed
     var waiting = document.createElement('t-w');
     var reported = [];
     window.onerror = function (m, s, l, c, e) { reported.push(e.name); return true; };
     customElements.define('t-w', class extends HTMLElement {
       constructor() { super(); super(); }
     });
     customElements.upgrade(waiting);
     window.onerror = null;
     steps.push(thrown(function () { new HTMLElement(); }),
       thrown(function () { new Para(); }), reported);
     return steps;`,
  );
  assert.deepEqual(out, [
    [[null, 'PRE-FIXED']],
    [['p', 'P:PRE-FIXED']],
    'p',
    'P:PRE-FIXED',
    true,
    'p',
    'P:PRE-FIXED',
    ['a', 'b', 'd'],
    ['a', 'b'],
    'TypeError',
    'TypeError',
    ['TypeError'],
  ]);
});

test('what a script writes into a frame’s document is in it as write returns, and is upgraded with its own reactions alone', async () => {
  // HTML 8.4.3 and 4.13.5; WPT custom-elements
  // upgrading/upgrading-enqueue-reactions and custom-element-reaction-queue
  const page = await scriptedPage(
    `<script>
     customElements.define('w-e', class extends HTMLElement {});
     var f = document.createElement('iframe');
     f.srcdoc = '';
     f.onload = function () {
       // once: a document written and closed tells its frame load again
       f.onload = null;
       var w = f.contentWindow, d = w.document;
       d.write('<w-e id="one">');
       d.write('<w-e id="two">');
       var one = d.getElementById('one'), two = d.getElementById('two');
       var log = [];
       class E extends w.HTMLElement {
         constructor() {
           super();
           log.push('made ' + this.id);
           if (this === one) {
             two.setAttribute('title', 'x');
             two.removeAttribute('title');
             two.setAttribute('class', 'y');
           }
         }
         connectedCallback() { log.push('connected ' + this.id); }
         attributeChangedCallback(n, was, now) { log.push(this.id + ' ' + n + '=' + now); }
         static get observedAttributes() { return ['id', 'class', 'title']; }
       }
       w.customElements.define('w-e', E);
       console.log('out ' + JSON.stringify([!!one, !!two, log]));
     };
     document.body.append(f);
     </script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    true,
    true,
    [
      'made one',
      'one id=one',
      'connected one',
      'made two',
      'two id=two',
      'two class=y',
      'connected two',
    ],
  ]);
  page.result.unmount();
});

test("a script of a frame's document a page writes is that document's currentScript while it runs", async () => {
  const page = await scriptedPage(
    `<iframe id="f"></iframe><script>
     addEventListener('load', () => {
       const doc = document.getElementById('f').contentDocument;
       doc.open();
       doc.write('<p id="p">a<script id="s">window.ran = document.currentScript && document.currentScript.id; document.currentScript.remove();<\\/script>b</p>');
       const inner = doc.defaultView.ran, after = doc.currentScript;
       doc.close();
       console.log('out ' + JSON.stringify([inner, after, doc.getElementById('p').childNodes.length]));
     });
     </script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out')), ['s', null, 1]);
  page.result.unmount();
});

test('a customized built-in extends no element whose interface is HTMLUnknownElement', async () => {
  // HTML 4.13.4, define(), step 7: `bgsound`, `blink` and a name nothing
  // has are HTMLUnknownElement, and `div` and `marquee` are not (WPT's
  // custom-elements/registries/define-customized-builtins)
  const out = await inPage(
    `var thrown = function (f) { try { f(); return 'none'; } catch (e) { return e.name; } };
     return ['bgsound', 'blink', 'spacer', 'nosuchelement', 'div', 'marquee'].map(function (name) {
       return thrown(function () {
         customElements.define('x-' + name, class {}, { extends: name });
       });
     });`,
  );
  assert.deepEqual(out, [
    'NotSupportedError',
    'NotSupportedError',
    'NotSupportedError',
    'NotSupportedError',
    'none',
    'none',
  ]);
});

test('a custom element hears an attribute of another namespace set and taken away, with the namespace', async () => {
  // HTML 4.13.6: an attribute in a namespace with no prefix, which
  // `EXTRA_ATTRIBUTES` keeps apart from HTML's, is changed as any is
  // (WPT's custom-elements/attribute-changed-callback)
  const page = await scriptedPage(
    `<script>
     var log = [];
     customElements.define('x-n', class extends HTMLElement {
       static observedAttributes = ['title'];
       attributeChangedCallback(n, was, now, ns) { log.push([n, was, now, ns].join(',')); }
     });
     var el = document.createElement('x-n');
     el.setAttributeNS('http://www.w3.org/2000/svg', 'title', 'one');
     el.setAttributeNS('http://www.w3.org/2000/svg', 'title', 'two');
     el.removeAttributeNS('http://www.w3.org/2000/svg', 'title');
     console.log('out ' + JSON.stringify(log));
     </script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    'title,,one,http://www.w3.org/2000/svg',
    'title,one,two,http://www.w3.org/2000/svg',
    'title,two,,http://www.w3.org/2000/svg',
  ]);
  page.result.unmount();
});

test('getName() refuses what is no function, and names the definition of one', async () => {
  // HTML 4.13.4: its argument is a CustomElementConstructor, which Web IDL
  // refuses where it is not callable, a name it returned among them (WPT's
  // custom-elements/CustomElementRegistry-getName)
  const out = await inPage(
    `var thrown = function (f) { try { return f(); } catch (e) { return e.name; } };
     class Named extends HTMLElement {}
     customElements.define('n-d', Named);
     return [
       thrown(function () { return customElements.getName(undefined); }),
       thrown(function () { return customElements.getName('n-d'); }),
       thrown(function () { return customElements.getName(Named); }),
       thrown(function () { return customElements.getName(class extends HTMLElement {}); }),
     ];`,
  );
  assert.deepEqual(out, ['TypeError', 'TypeError', 'n-d', null]);
});

test('define() checks the name before it reads the prototype, reads it once, and converts what lists attributes as a sequence', async () => {
  // HTML 4.13.4, define(): IsConstructor reads nothing of the constructor,
  // so a proxy that logs what is read sees the prototype once, after a bad
  // name is refused, and a number for observedAttributes is no sequence
  // (WPT's custom-elements/CustomElementRegistry)
  const out = await inPage(
    `var read = [];
     var logging = function (extra) {
       return new Proxy(function () {}, {
         get: function (target, name) {
           if (typeof name === 'string') read.push(name);
           if (name === 'prototype') {
             return { attributeChangedCallback: function () {} };
           }
           return extra[name];
         },
       });
     };
     var thrown = function (f) { try { f(); return 'none'; } catch (e) { return e.name; } };
     var bad = thrown(function () { customElements.define('Bad', logging({})); });
     var steps = [bad, read.splice(0)];
     var throwing = new Proxy(function () {}, {
       get: function (t, name) { if (name === 'prototype') throw new RangeError(); },
     });
     steps.push(thrown(function () { customElements.define('t-p', throwing); }));
     steps.push(thrown(function () {
       customElements.define('o-a', logging({ observedAttributes: 1 }));
     }), read.splice(0));
     customElements.define('o-b', logging({ observedAttributes: ['x'] }));
     steps.push(read.splice(0));
     return steps;`,
  );
  assert.deepEqual(out, [
    'SyntaxError',
    [],
    'RangeError',
    'TypeError',
    ['prototype', 'observedAttributes'],
    ['prototype', 'observedAttributes', 'disabledFeatures', 'formAssociated'],
  ]);
});

test('a declarative shadow root under a custom element whose definition disables shadow is an ordinary template', async () => {
  // HTML 13.2.6.4.4 and DOM 4.2.14, "attach a shadow root"; WPT
  // shadow-dom/declarative/declarative-with-disabled-shadow
  const page = await scriptedPage(
    `<script>
     customElements.define('no-shadow', class extends HTMLElement {
       static get disabledFeatures() { return ['shadow']; }
     });
     customElements.define('with-shadow', class extends HTMLElement {});
     </script>
     <no-shadow id="off"><template shadowrootmode="open"><i></i></template></no-shadow>
     <with-shadow id="on"><template shadowrootmode="open"><i></i></template></with-shadow>
     <script>
     var off = document.getElementById('off'), on = document.getElementById('on');
     console.log('out ' + JSON.stringify([
       !!off.shadowRoot, !!off.querySelector('template'),
       !!on.shadowRoot, !!on.querySelector('template')]));
     </script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    false,
    true,
    true,
    false,
  ]);
  page.result.unmount();
});

test('the parser constructs a custom element its page defined as it meets the start tag, past a script and in a document.write', async () => {
  // HTML 13.2.6.1, "create an element for the token"; WPT
  // custom-elements/parser/*, microtasks-and-constructors,
  // parser-constructs-custom-element-in-document-write
  const page = await scriptedPage(
    `<script>
     var log = [];
     class X extends HTMLElement {
       static observedAttributes = ['a'];
       constructor() {
         super();
         log.push('made ' + this.attributes.length + ' ' +
           document.getElementById('box').childNodes.length + ' ' +
           (document.getElementById('after') === null));
       }
       attributeChangedCallback(n, was, now) {
         log.push('attribute ' + n + '=' + now + ' ' + this.isConnected);
       }
       connectedCallback() { log.push('connected ' + this.childNodes.length); }
     }
     customElements.define('x-p', X);
     customElements.define('x-bad', class extends HTMLElement {
       constructor() {
         super();
         // run as the constructor returns, the stack empty: the element it
         // made has an attribute by the time it is checked
         Promise.resolve().then(() => this.setAttribute('late', ''));
       }
     });
     customElements.define('x-w', class extends HTMLElement {
       constructor() {
         super();
         try { document.write('<i></i>'); } catch (e) { log.push(e.name); }
       }
     });
     customElements.define('d-p', class extends HTMLDivElement {
       constructor() { super(); log.push('built-in ' + this.attributes.length); }
     }, { extends: 'div' });
     // one that takes what it was to go in into itself: the insertion is
     // aborted, and the parse goes on (WPT custom-button-abort-insertion-crash)
     customElements.define('b-x', class extends HTMLButtonElement {
       constructor() {
         super();
         window.taker = this;
         this.appendChild(document.getElementById('f'));
       }
     }, { extends: 'button' });
     </script><form id="f"><button is="b-x"></button></form><div id="box"><span></span><x-p a="1"><b></b></x-p><x-bad></x-bad><x-w></x-w><div is="d-p" title="t"></div></div><p id="after"><a name="n"></a></p>
     <script>
     document.write('<x-p a="2"><b></b></x-p>');
     console.log('out ' + JSON.stringify([log,
       document.querySelector('x-bad') instanceof HTMLUnknownElement,
       !!document.querySelector('i'),
       document.querySelector('[is=d-p]').title,
       document.anchors.length,
       taker.firstChild.id, taker.parentNode]));
     </script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    [
      'made 0 1 true',
      'attribute a=1 false',
      'connected 0',
      'InvalidStateError',
      'built-in 0',
      'made 0 5 false',
      'attribute a=2 false',
      'connected 0',
    ],
    true,
    false,
    't',
    1,
    'f',
    null,
  ]);
  page.result.unmount();
});

test('a customized built-in its constructor put somewhere has the token’s attributes there, and then goes where the parser is', async () => {
  // WPT custom-elements/parser/parser-sets-attributes-after-built-in-constructor
  const page = await scriptedPage(
    `<div id="box"></div><script>
     var log = [], seen = document.getElementsByClassName('c');
     var told = [], watch = new MutationObserver(function (r) { told.push.apply(told, r); });
     watch.observe(document.getElementById('box'), { subtree: true, attributes: true });
     customElements.define('d-c', class extends HTMLDivElement {
       static observedAttributes = ['class'];
       constructor() {
         super();
         document.getElementById('box').append(this);
         log.push(seen.length);
       }
       attributeChangedCallback() {
         log.push(this.parentNode.id, seen.length, document.anchors.length);
       }
     }, { extends: 'div' });
     </script><p id="to"><a name="n"></a></p><section id="in"><div is="d-c" class="c"></div></section>
     <script>
     console.log('out ' + JSON.stringify([log, told.concat(watch.takeRecords()).map((r) => r.attributeName),
       document.querySelector('.c').parentNode.id]));
     </script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    [0, 'box', 1, 1],
    ['is', 'class'],
    'in',
  ]);
  page.result.unmount();
});

test('an input’s list is the datalist its list attribute names first in its tree, where list applies', async () => {
  // HTML 4.10.5.3.9; WPT forms/the-input-element/input-list
  const out = await inPage(
    `document.body.insertAdjacentHTML('beforeend',
       '<datalist id="dl"></datalist><p id="p"></p><datalist id="p"></datalist>' +
       '<input id="a" list="dl"><input id="b" list="p"><input id="c" list="nope">' +
       '<input id="d" type="hidden" list="dl"><input id="e">');
     return ['a', 'b', 'c', 'd', 'e'].map(function (id) {
       var l = document.getElementById(id).list;
       return l ? l.id : l;
     });`,
  );
  assert.deepEqual(out, ['dl', null, null, null, null]);
});

test('a wheel or touch listener on the page as a whole is passive, and isTrusted is each event’s own accessor', async () => {
  // DOM 2.7, "default passive value": on the window, the document, its root
  // or its body a `wheel`, `mousewheel`, `touchstart` or `touchmove`
  // listener is passive unless it says, and so cannot cancel; elsewhere it
  // is not. `isTrusted` is `[LegacyUnforgeable]`: an accessor of the
  // event's own, one getter for all (WPT's passive-by-default,
  // Event-isTrusted)
  const out = await inPage(
    `var r = [];
     function probe(target, options) {
       var seen;
       var fn = function (e) { e.preventDefault(); seen = e.defaultPrevented; };
       target.addEventListener('wheel', fn, options);
       target.dispatchEvent(new WheelEvent('wheel', { cancelable: true }));
       target.removeEventListener('wheel', fn, options);
       return seen;
     }
     var box = document.getElementById('box');
     r.push(probe(window), probe(document), probe(document.body),
       probe(box), probe(window, { passive: false }));
     var a = Object.getOwnPropertyDescriptor(new Event('x'), 'isTrusted');
     var b = Object.getOwnPropertyDescriptor(new Event('y'), 'isTrusted');
     r.push(typeof a.get, a.get === b.get, new Event('x').isTrusted);
     return r;`,
  );
  assert.deepEqual(out, [
    false,
    false,
    false,
    true,
    true,
    'function',
    true,
    false,
  ]);
});

test('Touch, TouchList and TouchEvent are a page’s, and a TouchEvent it makes is not cancelable', async () => {
  // Touch Events 2 (WPT's synthetic-events-cancelable): a page makes a
  // `Touch` with an identifier and a target, no `TouchList`, and a
  // `TouchEvent` of touches; the window has no `ontouchstart`, as Chrome on
  // a desktop with no touch screen has it, which pages read as one
  const out = await inPage(
    `var box = document.getElementById('box');
     var t = new Touch({ identifier: 3, target: box, clientX: 4, force: 0.1 });
     var e = new TouchEvent('touchstart', { touches: [t], changedTouches: [t], ctrlKey: true });
     var errors = [];
     try { new Touch({ target: box }); } catch (x) { errors.push(x.name); }
     try { new TouchList(); } catch (x) { errors.push(x.name); }
     try { new TouchEvent('x', { touches: [1] }); } catch (x) { errors.push(x.name); }
     var seen = null;
     addEventListener('touchstart', function (ev) { ev.preventDefault(); seen = ev.defaultPrevented; });
     var go = dispatchEvent(new TouchEvent('touchstart'));
     return [t.identifier, t.target === box, t.clientX, t.force === Math.fround(0.1),
       t.touchType, e.cancelable, e.touches.length, e.touches[0] === t,
       e.touches.item(0) === t, e.touches.item(1), e.targetTouches.length,
       [...e.changedTouches].length, e.ctrlKey, e.getModifierState('Control'),
       e instanceof UIEvent, errors, seen, go, 'ontouchstart' in window];`,
  );
  assert.deepEqual(out, [
    3,
    true,
    4,
    true,
    'direct',
    false,
    1,
    true,
    true,
    null,
    0,
    1,
    true,
    true,
    true,
    ['TypeError', 'TypeError', 'TypeError'],
    false,
    true,
    false,
  ]);
});

test('innerText and outerText take null for the empty string', async () => {
  // `[LegacyNullToEmptyString]`; WPT the-innertext-and-outertext-properties
  const out = await inPage(
    `var p = document.createElement('p'); p.textContent = 'x';
     p.innerText = null;
     var box = document.createElement('div'), q = document.createElement('q');
     box.append('a', q, 'b'); q.outerText = null;
     return [p.textContent, p.childNodes.length, box.textContent];`,
  );
  assert.deepEqual(out, ['', 0, 'ab']);
});

test('a node has no own enumerable property, so copying a node’s keys makes no alias of it', async () => {
  // video.js ingests a `<video-js>` with `Object.keys(el).forEach(k =>
  // tech[k] = el[k])`: with `_id` among the keys the new `<video>` was the
  // player, and appending one to the other threw HierarchyRequestError
  // (Brightcove on villagecinemas.com.au, which showed its error page)
  const out = await inPage(
    `var a = document.getElementById('box');
     var b = document.createElement('video');
     var keys = Object.keys(a);
     Object.keys(a).forEach(function (k) { try { b[k] = a[k]; } catch (e) {} });
     a.appendChild(b);
     return [keys, b !== a, b.parentNode === a, b.tagName];`,
  );
  assert.deepEqual(out, [[], true, true, 'VIDEO']);
});

test('an event’s own enumerable key is isTrusted alone, so one at the window comes to JSON', async () => {
  // a browser's event keeps what it is told as nothing of its own: WPT's
  // dispatcher sends the `pageshow` event a remote context awaited as
  // JSON, and with the target a field of it, the window's `window` threw
  // "Converting circular structure to JSON" for each back-forward cache test
  const out = await inPage(
    `var r = [];
     var e = new Event('x', { bubbles: true });
     r.push(Object.keys(e), JSON.stringify(e));
     var seen;
     addEventListener('x', function (ev) { seen = ev; });
     dispatchEvent(e);
     r.push(seen === e, JSON.stringify(seen), e.target === window,
       e.eventPhase);
     var mine = new Event('y');
     mine.mine = 1;
     function Sub() {
       var made = Reflect.construct(Event, ['z'], Sub);
       made.extra = 2;
       return made;
     }
     Object.setPrototypeOf(Sub.prototype, Event.prototype);
     r.push(JSON.stringify(mine), JSON.stringify(new Sub()));
     var c = new Event('c', { cancelable: true });
     c.preventDefault();
     r.push(c.defaultPrevented, c.cancelable, c.type);
     var p = new PageTransitionEvent('pageshow', { persisted: true });
     r.push(JSON.stringify(p), p.persisted);
     return r;`,
  );
  assert.deepEqual(out, [
    ['isTrusted'],
    '{"isTrusted":false}',
    true,
    '{"isTrusted":false}',
    true,
    0,
    '{"isTrusted":false,"mine":1}',
    '{"isTrusted":false,"extra":2}',
    true,
    true,
    'c',
    '{"isTrusted":false}',
    true,
  ]);
});

test('a focus event the user agent fires is composed, and its view is the window', async () => {
  // HTML 6.6.4, "fire a focus event"; WPT interaction/focus/composed and
  // focus-management/focus-event-view
  const out = await inPage(
    `var i = document.createElement('input'), seen = [];
     document.body.appendChild(i);
     ['focus', 'focusin', 'blur', 'focusout'].forEach(function (t) {
       i.addEventListener(t, function (e) {
         seen.push([e.type, e.composed, e.view === window]);
       });
     });
     i.focus(); i.blur();
     return seen;`,
  );
  assert.deepEqual(out, [
    ['focus', true, true],
    ['focusin', true, true],
    ['blur', true, true],
    ['focusout', true, true],
  ]);
});

test('the pageshow event a page hears comes to JSON as a browser’s does', async () => {
  const page = await scriptedPage(
    `<script>
     addEventListener('pageshow', function (e) {
       var out;
       try {
         out = [JSON.stringify(e), e.persisted, e.target === document, e.currentTarget === window];
       } catch (err) {
         out = 'threw ' + err.name;
       }
       console.log('shown ' + JSON.stringify(out));
     });
     </script>`,
  );
  const out = JSON.parse(await page.until('shown'));
  page.result.unmount();
  // its target the document, by DOM's legacy target override, and heard
  // at the window
  assert.deepEqual(out, ['{"isTrusted":true}', false, true, true]);
});

test('moveBefore keeps what a remove and an insert would undo, and tells a custom element it moved', async () => {
  const out = await inPage(
    `var box = document.getElementById('box');
     var to = box.appendChild(document.createElement('section'));
     var pop = box.appendChild(document.createElement('div'));
     pop.setAttribute('popover', 'manual');
     pop.showPopover();
     var dialog = box.appendChild(document.createElement('dialog'));
     dialog.showModal();
     to.moveBefore(pop, null);
     to.moveBefore(dialog, null);
     var kept = [pop.matches(':popover-open'), dialog.matches(':modal')];
     var div = box.appendChild(document.createElement('div'));
     div.setAttribute('nonce', 'abc');
     to.moveBefore(div, null);
     var nonce = div.getAttribute('nonce');
     window.ran = false;
     var script = box.appendChild(document.createElement('script'));
     var code = box.appendChild(document.createTextNode('window.ran = true'));
     script.moveBefore(code, null);
     var r = [];
     customElements.define('x-moved', class extends HTMLElement {
       connectedCallback() { r.push('in'); }
       disconnectedCallback() { r.push('out'); }
       connectedMoveCallback() { r.push('moved ' + this.isConnected); }
     });
     customElements.define('x-plain', class extends HTMLElement {
       connectedCallback() { r.push('plain in'); }
       disconnectedCallback() { r.push('plain out'); }
     });
     var moved = box.appendChild(document.createElement('x-moved'));
     var plain = box.appendChild(document.createElement('x-plain'));
     r.length = 0;
     to.moveBefore(moved, null);
     to.moveBefore(plain, null);
     to.insertBefore(pop, null);
     return [kept, nonce, window.ran, r, pop.matches(':popover-open')];`,
  );
  assert.deepEqual(out, [
    [true, true],
    'abc',
    false,
    ['moved true', 'plain out', 'plain in'],
    false,
  ]);
});

test('an element taken out with the focus has it no more, with nothing told, and a focus given back to it is told', async () => {
  const out = await inPage(
    `var b = document.createElement('button'); b.id = 'b';
     var s1 = document.createElement('section'), s2 = document.createElement('section');
     s1.append(b); document.body.append(s1, s2);
     var log = [];
     document.addEventListener('focusin', function (e) { log.push('in:' + e.target.id); });
     document.addEventListener('focusout', function (e) { log.push('out:' + e.target.id); });
     b.focus();
     s2.moveBefore(b, null);
     var moved = document.activeElement.id;
     s1.append(b);
     var appended = document.activeElement.localName;
     b.focus();
     return [moved, appended, document.activeElement.id, log];`,
  );
  assert.deepEqual(out, ['b', 'body', 'b', ['in:b', 'in:b']]);
});

test('moveBefore keeps an element’s CSS animation, where taking it out and putting it back starts another', async () => {
  // DOM 4.2.3, "move": the removing steps, which cancel what runs, are
  // not run for it (CSS Animations 1, 3)
  const out = await inPage(
    `var style = document.head.appendChild(document.createElement('style'));
     style.textContent = '@keyframes k { from { opacity: 0.5 } to { opacity: 0.5 } }' +
       ' .a { animation: k 10s linear infinite }';
     var box = document.getElementById('box');
     var to = box.appendChild(document.createElement('section'));
     var el = box.appendChild(document.createElement('div'));
     el.className = 'a';
     var first = el.getAnimations()[0];
     to.moveBefore(el, null);
     var moved = el.getAnimations()[0];
     box.insertBefore(el, null);
     var put = el.getAnimations()[0];
     return [!!first, moved === first, !!put, put === first];`,
  );
  assert.deepEqual(out, [true, true, true, false]);
});

test('a <base> whose URL is data: or javascript: is none, and the document’s own address stands', async () => {
  // HTML 2.4.1, "set the frozen base URL"; WPT the-base-element/base-data
  const out = await inPage(
    `var a = document.createElement('a'), seen = [];
     var base = document.createElement('base');
     document.head.prepend(base);
     ['data:/,x', 'javascript:/x', 'https://example.com/'].forEach(function (h) {
       base.href = h; a.href = 'blah'; seen.push(a.href);
     });
     base.remove();
     return seen;`,
  );
  const page = 'https://example.test/blah';
  assert.deepEqual(out, [page, page, 'https://example.com/blah']);
});

test('a document’s clone is at its URL, with its base URL where it has no <base>, and only an HTML <base> counts', async () => {
  const out = await inPage(
    `var B = 'http://example.com/foo/bar';
     var d = new DOMParser().parseFromString('<!DOCTYPE html><base href="' + B + '">', 'text/html');
     var shallow = d.cloneNode(false);
     d.querySelector('base').remove();
     var rel = new DOMParser().parseFromString('<!DOCTYPE html><base href="sub/">', 'text/html');
     var sub = new URL('sub/', rel.URL).href;
     var xml = new DOMParser().parseFromString('<root><base href="' + B + '"/></root>', 'application/xml');
     var blank = document.implementation.createHTMLDocument('');
     var inserted = shallow.cloneNode(false);
     var base = inserted.createElement('base');
     base.setAttribute('href', 'http://example.org/other/');
     inserted.appendChild(base);
     return [
       shallow.URL === d.URL, shallow.baseURI === B,
       rel.cloneNode(true).baseURI === sub, rel.cloneNode(false).baseURI === sub,
       xml.baseURI === xml.URL, xml.cloneNode(true).baseURI === xml.URL,
       blank.cloneNode(false).baseURI, inserted.baseURI,
     ];`,
  );
  assert.deepEqual(out, [
    true,
    true,
    true,
    true,
    true,
    true,
    'about:blank',
    'http://example.org/other/',
  ]);
});

test('an element named for a property of Object.prototype is an element like any', async () => {
  // WPT html/syntax/parsing/Object-prototype-names
  const out = await inPage(
    `return ['constructor', 'hasOwnProperty', '__proto__', 'toString'].map(
       function (n) {
         var html = document.createElement(n);
         var xml = document.createElementNS('https://example.com/', n);
         return [html.localName, html.constructor === HTMLUnknownElement,
           xml.localName, xml.constructor === Element];
       });`,
  );
  assert.deepEqual(out, [
    ['constructor', true, 'constructor', true],
    ['hasownproperty', true, 'hasOwnProperty', true],
    ['__proto__', true, '__proto__', true],
    ['tostring', true, 'toString', true],
  ]);
});

test('a selector of any namespace finds an attribute of one with no prefix, in any case on an HTML element', async () => {
  // Selectors 4, 6.4.3 (WPT's dom/nodes/Element-matches, `[*|TiTlE]`)
  const out = await inPage(
    `document.body.insertAdjacentHTML('beforeend', '<i id="attr-i"></i>');
     var i = document.getElementById('attr-i');
     i.setAttributeNS('http://www.example.org/ns', 'title', '');
     return ['[*|TiTlE]', '[*|title]', '[title]', '[*|other]'].map(function (s) { return i.matches(s); });`,
  );
  assert.deepEqual(out, [true, true, false, false]);
});

test('an attribute in a namespace is no HTML attribute, and two may share a name, in the order they were set', async () => {
  const out = await inPage(
    `var ns = 'https://example.com/attributes';
     var d = document.createElement('div');
     d.setAttributeNS(ns, 'style', 'before');
     d.setAttributeNS(null, 'style', 'color: green');
     d.setAttributeNS(ns, 'style', 'after');
     var f = document.createElement('form');
     f.id = 'owner';
     f.setAttributeNS(ns, 'id', 'unrelated');
     document.body.append(f);
     var p = document.createElement('p');
     p.setAttributeNS('foo', 'x', 'first');
     p.setAttributeNS('foo2', 'x', 'second');
     p.setAttribute('x', 'changed');
     var copy = d.cloneNode(false);
     var q = document.createElement('p');
     q.setAttribute('x', 'first');
     q.setAttributeNS('foo', 'x', 'second');
     q.removeAttribute('x');
     return [
       d.style.color, d.getAttribute('style'), d.getAttributeNS(ns, 'style'),
       d.attributes.length, d.outerHTML,
       document.getElementById('owner') === f, document.getElementById('unrelated'),
       p.getAttributeNS('foo', 'x'), p.getAttributeNS('foo2', 'x'),
       copy.getAttributeNS(ns, 'style'),
       q.attributes.length, q.getAttribute('x'), q.getAttributeNS(null, 'x'),
     ];`,
  );
  assert.deepEqual(out, [
    'green',
    'after',
    'after',
    2,
    '<div style="after" style="color: green"></div>',
    true,
    null,
    'changed',
    'second',
    'after',
    1,
    'second',
    null,
  ]);
});

test('names are DOM’s: ASCII white space alone excluded, setAttributeNS validated and extracted, and an XML document’s createElement keeps a colon in its local name', async () => {
  const out = await inPage(
    `var tried = function (f) { try { f(); return 'ok'; } catch (e) { return e.name; } };
     var el = document.createElement('p');
     var x = document.implementation.createDocument(null, 'r');
     var e = x.createElement('f:oo');
     return [
       tried(function () { document.createElement('a\\u000b'); }),
       tried(function () { document.createElement('a b'); }),
       tried(function () { document.createAttribute('a"b'); }),
       tried(function () { el.setAttributeNS('a', 'b:', 'x'); }),
       tried(function () { el.setAttributeNS('', 'aa:bb', 'x'); }),
       tried(function () { el.setAttributeNS('a', 'xmlns', 'x'); }),
       tried(function () { document.createAttributeNS('a', 'xml:bb'); }),
       e.localName + '|' + e.prefix, x.createAttribute('X').localName,
     ];`,
  );
  assert.deepEqual(out, [
    'ok',
    'InvalidCharacterError',
    'ok',
    'InvalidCharacterError',
    'NamespaceError',
    'NamespaceError',
    'NamespaceError',
    'f:oo|null',
    'X',
  ]);
});

test('an event constructor and its legacy initializer take what their IDL says, and a report of an exception runs none of its getters', async () => {
  // HTML 8.1.6.1, 8.1.6.3 and 9.2.1; WPT's document-synthetic-errorevent,
  // promise-rejection-event-constructor and messageevent-constructor
  const out = await inPage(
    `var p = Promise.resolve();
     var m = new MessageEvent('x', { ports: [] }), before = m.ports;
     m.initMessageEvent('y', true, false, 'd', 'o', 'i', null, []);
     // and reporting an exception runs none of its getters
     var ran = false, seen;
     addEventListener('error', function (e) { seen = e.error; }, { once: true });
     var thrown = { get name() { ran = true; }, get message() { ran = true; },
       get stack() { ran = true; } };
     reportError(thrown);
     return [new ErrorEvent('e').error === undefined, ran, seen === thrown,
       new ErrorEvent('e', { error: null }).error === null,
       ${name("new PromiseRejectionEvent('r', {})")},
       new PromiseRejectionEvent('r', { promise: p }).promise === p,
       ${name("new MessageEvent('x', { ports: null })")},
       Object.isFrozen(before), m.ports !== before, m.ports === m.ports,
       [m.type, m.bubbles, m.data, m.origin, m.lastEventId].join(),
       MessageEvent.prototype.initMessageEvent.length,
       ${name("m.initMessageEvent('z', false, false, null, '', '', null, null)")}];`,
  );
  assert.deepEqual(out, [
    true,
    false,
    true,
    true,
    'TypeError',
    true,
    'TypeError',
    true,
    true,
    true,
    'y,true,d,o,i',
    1,
    'TypeError',
  ]);
});

test('outerHTML and insertAdjacentHTML go by the parent: none, a document, a fragment', async () => {
  // HTML 8.5; WPT domparsing/outerhtml-0*, insert-adjacent-parent-errors
  const out = await inPage(
    `var lone = document.createElement('div');
     lone.textContent = 'kept';
     lone.outerHTML = '<p>new</p>';
     var frag = document.createDocumentFragment(), inFrag = frag.appendChild(
       document.createElement('i'));
     inFrag.outerHTML = '<body><b>x</b></body>';
     var root = document.documentElement;
     return [lone.outerHTML,
       ${name("root.outerHTML = '<html></html>'")},
       ${name("document.createElement('span').insertAdjacentHTML('beforebegin', 'x')")},
       ${name("document.createElement('span').insertAdjacentHTML('afterend', 'x')")},
       ${name("root.insertAdjacentHTML('beforebegin', 'x')")},
       ${name("root.insertAdjacentHTML('afterEnd', 'x')")},
       ${name("document.createElement('span').insertAdjacentHTML('nowhere', 'x')")},
       ${name("lone.insertAdjacentHTML('afterbegin', 'a')")},
       frag.firstChild.outerHTML, lone.textContent];`,
  );
  assert.deepEqual(out, [
    '<div>kept</div>',
    'NoModificationAllowedError',
    'NoModificationAllowedError',
    'NoModificationAllowedError',
    'NoModificationAllowedError',
    'NoModificationAllowedError',
    'SyntaxError',
    'none',
    '<b>x</b>',
    'akept',
  ]);
});

test('outerHTML replaces its element with the fragment as one record', async () => {
  const out = await inPage(
    `var d = document.createElement('div');
     d.innerHTML = '<p>old</p>';
     document.body.append(d);
     var mo = new MutationObserver(function () {});
     mo.observe(d, { childList: true });
     var old = d.firstChild;
     old.outerHTML = '<p>next</p><i>x</i>';
     var r = mo.takeRecords();
     return [r.length, r[0].removedNodes[0] === old, r[0].addedNodes.length, d.innerHTML];`,
  );
  assert.deepEqual(out, [1, true, 2, '<p>next</p><i>x</i>']);
});

test("a navigator's productSub and vendor are its compatibility mode's, as its user agent says it, and clientInformation is it", async () => {
  // WPT the-navigator-object/navigator.any and clientinformation.window
  const out = await inPage(
    `var ua = navigator.userAgent;
     var mode = ua.includes('Chrome') ? 'chrome' : ua.includes('WebKit') ? 'webkit' : 'gecko';
     var want = { chrome: ['20030107', 'Google Inc.'],
       webkit: ['20030107', 'Apple Computer, Inc.'], gecko: ['20100101', ''] }[mode];
     var same = [navigator.productSub === want[0], navigator.vendor === want[1],
       navigator.vendorSub === '',
       ('oscpu' in navigator) === (mode === 'gecko'),
       ('taintEnabled' in navigator) === (mode === 'gecko'),
       window.clientInformation === navigator];
     window.clientInformation = 1;
     return same.concat(window.clientInformation === 1);`,
  );
  assert.deepEqual(out, [true, true, true, true, true, true, true]);
});

test('atob takes off one or two = only where the length is a multiple of four, and refuses one left anywhere', async () => {
  // WPT html/webappapis/atob/base64.any: Infra's forgiving-base64 decode
  const out = await inPage(
    `return [' abcd===', 'ab=', 'a', 'YQ', ' YQ== ', 'YR==', 'abc=', 'ab==='].map(
       function (s) { try { return atob(s); } catch (e) { return e.name; } });`,
  );
  assert.deepEqual(out, [
    'InvalidCharacterError',
    'InvalidCharacterError',
    'InvalidCharacterError',
    'a',
    'a',
    'a',
    'i·',
    'InvalidCharacterError',
  ]);
});

test('an event is set up by initEvent and refused by dispatchEvent while it is dispatched or never was', async () => {
  // DOM 2.5, 2.7 and 2.9; WPT dom/events/Event-initEvent, CustomEvent,
  // EventTarget-dispatchEvent, Event-init-while-dispatching,
  // EventListenerOptions-capture and AddEventListenerOptions-signal
  const out = await inPage(
    `var r = [];
     var made = document.createEvent('Event');
     r.push(${name('document.dispatchEvent(made)')});
     made.initEvent('one', true, true);
     made.stopPropagation(); made.preventDefault();
     made.initEvent('two', false, false);
     r.push(made.type, made.cancelBubble, made.defaultPrevented);
     r.push(${name('made.initEvent()')});
     var custom = document.createEvent('CustomEvent');
     r.push(${name('custom.initCustomEvent()')});
     custom.initCustomEvent('three');
     r.push(custom.detail, custom.bubbles);
     var div = document.createElement('div');
     div.addEventListener('three', function (e) {
       r.push(${name('div.dispatchEvent(e)')});
       e.initCustomEvent('four', true, true, 1);
       r.push(e.type, e.detail);
     });
     r.push(div.dispatchEvent(custom));
     // a capture that is no boolean and no object is one as a boolean
     var phases = [];
     var outer = document.createElement('p'); outer.appendChild(div);
     outer.addEventListener('five', function (e) { phases.push(e.eventPhase); }, 2.3);
     div.dispatchEvent(new Event('five', null));
     r.push(phases.join(' '));
     // the options are read whatever the callback is
     var read = [];
     div.addEventListener('six', null, {
       get capture() { read.push('capture'); },
       get once() { read.push('once'); },
       get passive() { read.push('passive'); },
       get signal() { read.push('signal'); },
     });
     div.removeEventListener('six', null, {
       get capture() { read.push('capture'); },
       get passive() { read.push('passive'); },
     });
     r.push(read.join(' '));
     r.push(${name("div.addEventListener('seven', function () {}, { signal: null })")});
     return r;`,
  );
  assert.deepEqual(out, [
    'InvalidStateError',
    'two',
    false,
    false,
    'TypeError',
    'TypeError',
    null,
    false,
    'InvalidStateError',
    'three',
    null,
    true,
    '1',
    'capture once passive signal capture',
    'TypeError',
  ]);
});

test('a query finds what the DOM finds, by data- attribute and by any selector, in tree order', async () => {
  // a `[data-…="…"]` is a lookup of the attribute, and every query a walk
  // of what the root holds (`firstUnder`, `allUnder`): held here to a
  // filter of `getElementsByTagName`, which is tree order by definition,
  // over a generated document of nested elements whose values differ in
  // case, from the document and from an element in it
  const out = await inPage(
    `var seed = 12345;
     function next() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
     var values = ['a', 'A', 'b', 'a b', ''];
     var tags = ['div', 'span', 'p', 'li', 'b'];
     function grow(parent, depth) {
       var n = 2 + Math.floor(next() * 3);
       for (var i = 0; i < n; i++) {
         var el = document.createElement(tags[Math.floor(next() * tags.length)]);
         if (next() < 0.6) el.setAttribute('data-id', values[Math.floor(next() * values.length)]);
         if (next() < 0.2) el.setAttribute('data-other', 'a');
         if (next() < 0.3) parent.appendChild(document.createTextNode('t'));
         parent.appendChild(el);
         if (depth < 4) grow(el, depth + 1);
       }
     }
     var box = document.getElementById('box');
     grow(box, 0);
     var bad = [];
     var roots = [document, box, box.firstElementChild];
     var selectors = [
       ['[data-id="a"]', 'data-id', 'a'],
       ["[data-id='A']", 'data-id', 'A'],
       ['[ DATA-ID = "a b" ]', 'data-id', 'a b'],
       ['[data-id=""]', 'data-id', ''],
       ['[data-id=a]', 'data-id', 'a'],
       ['[data-other="a"]', 'data-other', 'a'],
       ['span[data-id="b"]', 'data-id', 'b', 'SPAN'],
     ];
     roots.forEach(function (root, r) {
       var all = Array.prototype.slice.call(
         (root === document ? document : root).getElementsByTagName('*'));
       selectors.forEach(function (s) {
         var want = all.filter(function (el) {
           return el.getAttribute(s[1]) === s[2] && (!s[3] || el.tagName === s[3]);
         });
         var got = Array.prototype.slice.call(root.querySelectorAll(s[0]));
         var one = root.querySelector(s[0]);
         var same = got.length === want.length &&
           got.every(function (el, i) { return el === want[i]; });
         if (!same || one !== (want[0] || null)) {
           bad.push(r + ' ' + s[0] + ' ' + got.length + '/' + want.length);
         }
       });
     });
     return [bad, document.querySelectorAll('[data-id]').length];`,
  );
  const [bad, count] = out as [string[], number];
  assert.deepEqual(bad, []);
  assert.ok(count > 40, `${count} elements with a data-id`);
});

test('a query finds nothing a <template> holds, from around it or from the template, and its content finds it', async () => {
  // what a template holds is its content's, which `firstUnder` and
  // `allUnder` keep in the template's own list of children: walked as any
  // element's, a clone's nested template answered for the element after it
  // (WPT's custom-elements/registries/Document-importNode)
  const out = await inPage(
    `var template = document.createElement('template');
     template.innerHTML = '<div><i class="x" id="in"></i></div>' +
       '<template><i class="x" id="deep"></i></template><i class="x" id="out"></i>';
     var clone = document.importNode(template.content, true);
     var box = document.getElementById('box');
     box.appendChild(template);
     var nested = clone.querySelector('template');
     var ids = function (list) {
       return Array.prototype.map.call(list, function (el) { return el.id; }).join(',');
     };
     return [
       ids(clone.querySelectorAll('.x')),
       clone.querySelector('#out') === null ? '' : 'out',
       clone.querySelector('.x:not(#in)').id,
       ids(nested.querySelectorAll('.x')),
       nested.querySelector('.x'),
       ids(nested.content.querySelectorAll('.x')),
       ids(box.querySelectorAll('.x')),
       box.querySelector('i'),
     ];`,
  );
  assert.deepEqual(out, ['in,out', 'out', 'out', '', null, 'deep', '', null]);
});

test("replaceWith() replaces the document's element in one step, and the element it is replaced with is the root", async () => {
  // the new element went in before the old came out, which a document
  // refuses: two elements (DOM 4.2.8; WPT's color-scheme-should-apply-to-root)
  const out = await inPage(`
    var style = document.createElement('style');
    style.textContent = ':root { color-scheme: dark }';
    document.head.append(style);
    var root = document.createElement('div');
    root.append(...document.documentElement.childNodes);
    document.documentElement.replaceWith(root);
    return [
      document.documentElement === root,
      document.documentElement.matches(':root'),
      getComputedStyle(root).colorScheme,
      root.getBoundingClientRect().left,
    ];
  `);
  assert.deepEqual(out, [true, true, 'dark', 0]);
});

test('getElementById finds an id whole and with its case, and getElementsByClassName folds ASCII case in quirks mode', async () => {
  // DOM 4.2.4 and 4.2.6.2: an id is compared as it is whatever the mode,
  // and no element has an empty one; a class with no regard to ASCII case
  // in a quirks document alone
  const markup =
    '<svg id="s"><g id="Inner"></g></svg><p class="K"></p>' +
    '<p class="k"></p><p class="&#x212a;" id="kelvin"></p><p id="A"></p>';
  const code = `
    var fragment = document.createDocumentFragment();
    fragment.append(document.createElement('div'), document.createElement('b'));
    fragment.firstChild.id = '';
    fragment.lastChild.id = 'Foo';
    var svg = document.getElementById('s');
    console.log('out ' + JSON.stringify([
      fragment.getElementById(''), fragment.getElementById('foo'),
      fragment.getElementById('Foo') === fragment.lastChild,
      svg.getElementById('inner'), svg.getElementById('Inner') !== null,
      document.getElementById(''), document.getElementById('a'),
      document.getElementsByClassName('k').length,
      document.getElementsByClassName('\\u212a').length,
    ]));`;
  for (const [doctype, classes] of [
    ['<!doctype html>', 1],
    ['', 2],
  ] as const) {
    const page = await scriptedPage(
      `${markup}<script>${code}</script>`,
      5000,
      {},
      1,
      doctype,
    );
    assert.deepEqual(
      JSON.parse(await page.until('out')),
      [null, null, true, null, true, null, null, classes, 1],
      doctype || 'quirks mode',
    );
    page.result.unmount();
  }
});

test('a node’s text and data take what Web IDL has them take, and before() and after() may be handed the node itself', async () => {
  // WPT dom/nodes/Node-textContent, CharacterData-*, ChildNode-before,
  // ChildNode-after, insert-adjacent, Node-removeChild
  const out = await inPage(`
    const threw = (f) => { try { f(); return 'no'; } catch (e) { return e.name; } };
    const doc = document.implementation.createHTMLDocument('');
    doc.textContent = 'x'; doc.doctype.textContent = 'x';
    const el = document.createElement('div');
    el.textContent = 'a'; el.textContent = undefined;
    const text = document.createTextNode('t');
    text.data = undefined; const data = text.data; text.nodeValue = undefined;
    el.innerHTML = '<a></a><b></b><i></i>';
    const [a, b, i] = el.children;
    b.before(a, b); b.after(i, b);
    const order = Array.from(el.children, (k) => k.localName).join('');
    b.before(b, i);
    const pi = document.createProcessingInstruction('p', 'data');
    pi.deleteData(0, 2);
    return [doc.textContent, doc.doctype.textContent, doc.head.lastChild.childNodes.length,
      document.implementation.createHTMLDocument('a\\rb').title.length,
      el.textContent, data, text.data, order,
      Array.from(el.children, (k) => k.localName).join(''), pi.data,
      new DOMParser().parseFromString('<r><![CDATA[a' + String.fromCharCode(0xd83c) + ']]></r>', 'text/xml').documentElement.textContent,
      threw(() => text.appendData()), threw(() => text.substringData(0)),
      threw(() => el.contains()), threw(() => el.removeChild(null)),
      threw(() => new StaticRange({ startContainer: el, endContainer: el, endOffset: 0 })),
      document.createElement('p').insertAdjacentElement('beforebegin', a)];
  `);
  assert.deepEqual(out, [
    null,
    null,
    1,
    3,
    '',
    'undefined',
    '',
    'aib',
    'abi',
    'ta',
    'a\ufffd',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    null,
  ]);
});

test('a mutation record says an attribute’s namespace and local name, and an Attr looks a namespace up, is copied and is adopted with it', async () => {
  // DOM 4.3.4 and 4.9; WPT MutationObserver-attributes, Node-lookupNamespaceURI,
  // Document-importNode, attributes, name-validation
  const out = await inPage(`
    const el = document.createElement('div');
    const all = new MutationObserver(() => {}), some = new MutationObserver(() => {});
    all.observe(el, { attributes: true }); some.observe(el, { attributeFilter: ['lang'] });
    el.setAttributeNS('urn:n', 'x:lang', 'a'); el.setAttribute('lang', 'b');
    el.removeAttributeNS('urn:n', 'lang');
    const said = (o) => o.takeRecords().map((r) => r.attributeName + ' ' + r.attributeNamespace);
    el.setAttributeNS('urn:o', 'p:q', 'v');
    const attr = el.getAttributeNodeNS('urn:o', 'q');
    const doc = document.implementation.createHTMLDocument('');
    const copy = doc.importNode(attr, true);
    const before = attr.lookupNamespaceURI('xml');
    doc.adoptNode(attr);
    el.setAttributeNS('urn:e', '=:r', '1');
    const f = document.createElement('div');
    f.setAttribute('foo', ''); f.setAttributeNS('', 'FOO', '');
    f.setAttributeNS('urn:a', 'foo', ''); f.setAttributeNS('urn:b', 'd:foo', '');
    f.removeAttributeNS('', 'FOO');
    return [said(all).slice(0, 3), said(some), copy.namespaceURI, copy.localName,
      copy.ownerDocument === doc, before, attr.ownerDocument === doc, attr.ownerElement,
      el.getAttributeNS('urn:e', 'r'), f.getAttributeNames()];
  `);
  assert.deepEqual(out, [
    ['lang urn:n', 'lang null', 'lang urn:n'],
    ['lang null'],
    'urn:o',
    'q',
    true,
    'http://www.w3.org/XML/1998/namespace',
    true,
    null,
    '1',
    ['foo', 'foo', 'd:foo'],
  ]);
});

test('an element’s name is in ASCII case alone, its interface is by it, and a table’s rows are HTML’s', async () => {
  // WPT Document-createElement, html/semantics/interfaces, table-rows, rowIndex
  const out = await inPage(`
    const kind = (n) => { const e = document.createElement(n);
      return [e.localName, e.tagName, e.constructor.name].join(' '); };
    const table = document.createElement('table');
    const odd = document.createElementNS('urn:n', 'tbody');
    odd.append(document.createElement('tr'));
    table.append(odd, document.createElement('tr'));
    return [kind('A\u00c7'), kind('mar\u212a'), kind('svg'), kind('image'),
      kind('listing'), kind('xmp'), kind('foo-bar'), kind('\u00e5-bar'),
      document.createElementNS('http://www.w3.org/1999/xhtml', 'foo-BAR').constructor.name,
      table.rows.length, odd.firstChild.rowIndex, table.lastChild.rowIndex];
  `);
  assert.deepEqual(out, [
    'a\u00c7 A\u00c7 HTMLUnknownElement',
    'mar\u212a MAR\u212a HTMLUnknownElement',
    'svg SVG HTMLUnknownElement',
    'image IMAGE HTMLUnknownElement',
    'listing LISTING HTMLPreElement',
    'xmp XMP HTMLPreElement',
    'foo-bar FOO-BAR HTMLElement',
    '\u00e5-bar \u00e5-BAR HTMLUnknownElement',
    'HTMLUnknownElement',
    1,
    -1,
    0,
  ]);
});

test('a page’s selector is held to its identifiers, its escapes and its words, and :empty and :root are what browsers have them', async () => {
  // WPT ParentNode-querySelector-All, -escapes and -hyphen-prefix
  const out = await inPage(`
    const threw = (s) => { try { document.querySelector(s); return 'no'; } catch (e) { return e.name; } };
    const box = document.createElement('div');
    box.innerHTML = '<p id="hello" class=""></p><p> </p><p><!-- c --></p>';
    const zero = document.createElement('i'); zero.id = 'z\ufffd'; box.append(zero);
    const root = document.createDocumentFragment(); root.append(document.createElement('b'));
    return [['', ' ', '.5cm', '..test', '.a..b', '.-1', '#1'].map(threw).join(),
      box.querySelectorAll('p:empty').length, box.querySelector('[class~=""]'),
      box.querySelector('#hel\\\\6C o') !== null, box.querySelector('#hel\\\\6c\\\\6F') !== null,
      ['#z\\\\0', '#z\\\\110000', '#z\\\\d800', '#z\u0000'].map((s) => box.querySelector(s) === zero),
      box.querySelector('[id=".5"], .a\\\\.5') , root.querySelector(':root'),
      document.querySelector(':root') === document.documentElement];
  `);
  assert.deepEqual(out, [
    Array(7).fill('SyntaxError').join(),
    2,
    null,
    true,
    true,
    [true, true, true, true],
    null,
    null,
    true,
  ]);
});

test('the DOM’s interfaces are Web IDL’s: members enumerable, held to what they are called on and with how much', async () => {
  // WPT dom/idlharness
  const out = await inPage(`
    const threw = (f) => { try { f(); return 'no'; } catch (e) { return e.name; } };
    const shown = (K, k) => Object.getOwnPropertyDescriptor(K.prototype, k).enumerable;
    const event = new CustomEvent('x', { detail: 1 });
    event.initCustomEvent('y', false, false, 2);
    return [[[Event, 'preventDefault'], [Range, 'setStart'], [TreeWalker, 'nextNode'],
        [MutationRecord, 'target'], [AbortController, 'abort'], [DocumentType, 'name'],
        [CustomEvent, 'detail'], [NamedNodeMap, 'item']].every(([K, k]) => shown(K, k)),
      event.detail, Object.keys(event).join(),
      threw(() => document.createRange().setStart(document.body)),
      threw(() => AbstractRange.prototype.startContainer),
      threw(() => Node.prototype.isSameNode.call({}, null)),
      threw(() => document.isEqualNode()), threw(() => document.addEventListener('x')),
      document.doctype.name];
  `);
  assert.deepEqual(out, [
    true,
    2,
    'isTrusted',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'html',
  ]);
});

test('a text, a comment and a fragment of a frame’s document are of its window’s classes, whatever made them', async () => {
  // WPT dom/nodes/node-realm-preserved-across-adoption
  const out = await inPage(`
    const frame = document.body.appendChild(document.createElement('iframe'));
    const inner = frame.contentWindow, doc = frame.contentDocument;
    const box = doc.createElement('div');
    box.innerHTML = 'text<!--comment-->';
    const [text, comment] = box.childNodes;
    document.body.appendChild(box);
    const made = new inner.Text('a');
    return [text instanceof inner.Text, comment instanceof inner.Comment,
      doc.createTextNode('') instanceof inner.Text,
      doc.createDocumentFragment() instanceof inner.DocumentFragment,
      made instanceof inner.Text, made instanceof Text, made.ownerDocument === doc];
  `);
  assert.deepEqual(out, [true, true, true, true, true, true, true]);
});

test('normalize() merges a text at a time, and only takes out an empty one', async () => {
  // DOM 4.4; WPT's Node-normalize
  const out = await inPage(
    `var box = document.getElementById('box');
     box.append('a', 'b', '', 'c');
     var seen = new MutationObserver(function () {});
     seen.observe(box, { childList: true, characterData: true, subtree: true });
     box.normalize();
     return [box.childNodes.length, box.firstChild.data, seen.takeRecords().map(
       function (r) { return r.removedNodes.length ? '-' + r.removedNodes[0].data : r.type; })];`,
  );
  assert.deepEqual(out, [
    1,
    'abc',
    ['characterData', '-b', '-', 'characterData', '-c'],
  ]);
});

test('a processing instruction’s pseudo-attributes are read from its data and written into it', async () => {
  // DOM 4.13; WPT's processing-instruction-attributes
  const out = await inPage(
    `var pi = function (data) { return document.createProcessingInstruction('t', data); };
     var p = pi(' a = "b&amp;&#x43;"  x=\\'y\\' ');
     var read = [p.getAttributeNames(), p.getAttribute('a'), p.getAttribute('A')];
     p.setAttribute('x', '<"'); p.toggleAttribute('z'); p.removeAttribute('none');
     var written = p.data;
     p.removeAttribute('x');
     var none = ['a=b', 'a="1" a="2"', 'a="1" junk', 'a="1"b="2"', 'a="<"', 'a="&no;"', 'a="1">']
       .filter(function (d) { return pi(d).hasAttributes(); });
     return [read, written, p.data, p.hasAttribute('z'), none,
       ${name("p.setAttribute('a$', '')")}, ${name("p.setAttribute('a', '\\f')")}];`,
  );
  assert.deepEqual(out, [
    [['a', 'x'], 'b&C', null],
    'a="b&amp;C" x="&lt;&quot;" z=""',
    'a="b&amp;C" z=""',
    true,
    [],
    'InvalidCharacterError',
    'InvalidCharacterError',
  ]);
});

test('replaceChildren on a document looks at what goes in alone, and createDocument at what it is handed', async () => {
  // DOM 4.2.6 and 4.5.1; WPT's ParentNode-replaceChildren and
  // DOMImplementation-createDocument
  const out = await inPage(
    `var make = function () { return document.implementation.createHTMLDocument('t'); };
     var d = make(), a = d.createElement('a');
     d.replaceChildren(a);
     var e = make(), type = e.doctype.cloneNode();
     e.replaceChildren(type);
     var f = make();
     var xml = document.implementation;
     return [d.childNodes.length, d.firstChild === a, e.childNodes.length, e.firstChild === type,
       ${name("f.replaceChildren(f.createElement('a'), f.createElement('b'))")}, f.childNodes.length,
       xml.createDocument(null, undefined).documentElement.localName,
       xml.createDocument(null, null).documentElement,
       ${name('xml.createDocument(null, null, false)')}];`,
  );
  assert.deepEqual(out, [
    1,
    true,
    1,
    true,
    'HierarchyRequestError',
    2,
    'undefined',
    null,
    'TypeError',
  ]);
});

test('a click a page dispatches ticks a disabled box, and one on what a box holds ticks the box', async () => {
  // DOM 2.9 and HTML 4.10.5.1.15; WPT's Event-dispatch-click
  const out = await inPage(
    `var box = function (off) { var i = document.createElement('input'); i.type = 'checkbox'; i.disabled = off; return i; };
     var off = box(true), stopped = box(true), around = box(false), during = [];
     off.dispatchEvent(new MouseEvent('click'));
     stopped.onclick = function (e) { during.push(stopped.checked); e.preventDefault(); };
     stopped.dispatchEvent(new MouseEvent('click', { cancelable: true }));
     var text = around.appendChild(new Text('in'));
     text.dispatchEvent(new MouseEvent('click'));
     var alone = around.checked;
     text.dispatchEvent(new MouseEvent('click', { bubbles: true }));
     var clicked = box(true); clicked.click();
     var outer = box(false);
     outer.innerHTML = '<details><summary>s</summary></details>';
     document.body.append(outer);
     outer.querySelector('summary').click();
     return [off.checked, during, stopped.checked, alone, around.checked, clicked.checked,
       outer.checked, outer.firstChild.open];`,
  );
  assert.deepEqual(out, [true, [true], false, false, true, false, false, true]);
});

test('a link has its sheet once it is in, and a default-style pragma chooses the alternates of its title', async () => {
  // CSSOM 6.3 and HTML 4.2.5.3; WPT dom/nodes/insertion-removing-steps
  const sheet = 'https://example.com/late.css';
  const page = await scriptedPage(
    `<link rel="alternate stylesheet" title="alt" href="https://example.com/alt.css">
     <div id="box">x</div><script>
     addEventListener('load', function () {
       var seen = [];
       var link = document.createElement('link');
       link.rel = 'stylesheet';
       link.href = '${sheet}';
       var before = document.styleSheets.length;
       link.onload = function () {
         seen.push(link.sheet !== null, document.styleSheets.length - before);
         // another of the address that is in already has none of its own yet
         var twin = link.cloneNode();
         document.head.append(twin);
         seen.push(twin.sheet);
         twin.remove();
         window.shown = [];
         var ask = 'shown.push(getComputedStyle(box).display)';
         var early = document.createElement('script');
         early.textContent = ask;
         var late = document.createElement('script');
         late.textContent = ask;
         var meta = document.createElement('meta');
         meta.httpEquiv = 'default-style';
         meta.content = 'alt';
         document.head.append(early, meta, late);
         console.log('out ' + JSON.stringify(seen.concat(shown)));
       };
       document.head.append(link);
       seen.push(link.sheet, document.styleSheets.length - before);
     });
     </script>`,
    5000,
    {},
    1,
    undefined,
    {
      [sheet]: 'p{color:red}',
      'https://example.com/alt.css': '#box{display:none}',
    },
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    null,
    0,
    true,
    1,
    null,
    'block',
    'none',
  ]);
  page.result.unmount();
});
