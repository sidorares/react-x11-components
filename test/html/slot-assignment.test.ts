// <Html scripts>' slot assignment as a page sees it change: `slotchange`
// at a slot whose assigned nodes changed (DOM 4.2.2.5), in the mutation
// observer microtask, and a shadow root whose `slotAssignment` is manual,
// whose slots are assigned what `slot.assign()` names (HTML 4.12.4).
// WPT's `shadow-dom/slotchange*.html` and `imperative-slot-api*.html`.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What a page's script logged as `out …`, once its promise settled. */
async function inPage(code: string): Promise<unknown> {
  const page = await scriptedPage(
    `<div id="host"></div><script>
     (async function () {${code}})().then(
       function (v) { console.log('out ' + JSON.stringify(v)); },
       function (e) { console.log('out ' + JSON.stringify('threw ' + e)); });
     </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

const tick = 'await new Promise(function (go) { setTimeout(go, 0); });';

test('a slot hears slotchange once a task its assigned nodes changed in', async () => {
  const out = await inPage(
    `var host = document.getElementById('host');
     var root = host.attachShadow({ mode: 'open' });
     root.innerHTML = '<slot id="a"></slot><slot id="b" name="b"></slot>';
     var heard = [];
     root.addEventListener('slotchange', function (e) {
       heard.push(e.target.id + ':' + e.bubbles + ':' + e.composed);
     });
     var x = document.createElement('span');
     host.append(x, document.createElement('i'));
     var sync = heard.length;
     ${tick}
     var first = heard.splice(0);
     x.slot = 'b';
     ${tick}
     var moved = heard.splice(0).sort();
     x.slot = 'nowhere';
     ${tick}
     var gone = heard.splice(0);
     x.id = 'still';
     ${tick}
     return [sync, first, moved, gone, heard];`,
  );
  assert.deepEqual(out, [
    0,
    ['a:true:false'],
    ['a:true:false', 'b:true:false'],
    ['b:true:false'],
    [],
  ]);
});

test("a shadow root's onslotchange hears its slots' slotchange", async () => {
  // DOM 4.8: ShadowRoot has an `onslotchange` (WPT's shadow-dom/slotchange)
  const out = await inPage(
    `var host = document.getElementById('host');
     var root = host.attachShadow({ mode: 'open' });
     root.innerHTML = '<slot id="a"></slot>';
     var heard = [];
     root.onslotchange = function (e) { heard.push(e.target.id); };
     var set = typeof root.onslotchange;
     host.append(document.createElement('span'));
     ${tick}
     return [set, heard];`,
  );
  assert.deepEqual(out, ['function', ['a']]);
});

test('a slot renamed, removed or given fallback is signalled', async () => {
  const out = await inPage(
    `var host = document.getElementById('host');
     var root = host.attachShadow({ mode: 'open' });
     root.innerHTML = '<slot id="a"></slot>';
     var a = root.getElementById('a');
     var heard = [];
     a.addEventListener('slotchange', function () { heard.push('a'); });
     host.append(document.createTextNode('t'));
     ${tick}
     var assigned = heard.splice(0);
     a.name = 'other';
     ${tick}
     var renamed = heard.splice(0);
     a.append(document.createElement('b'));
     ${tick}
     var fallback = heard.splice(0);
     a.name = '';
     ${tick}
     heard.splice(0);
     a.remove();
     ${tick}
     return [assigned, renamed, fallback, heard, a.assignedNodes().length];`,
  );
  assert.deepEqual(out, [['a'], ['a'], ['a'], ['a'], 0]);
});

test('slotchange comes after the mutation observers', async () => {
  const out = await inPage(
    `var host = document.getElementById('host');
     var root = host.attachShadow({ mode: 'open' });
     root.innerHTML = '<slot></slot>';
     var order = [];
     new MutationObserver(function () { order.push('observer'); })
       .observe(host, { childList: true });
     root.firstChild.onslotchange = function () { order.push('slotchange'); };
     host.append(document.createElement('p'));
     ${tick}
     return order;`,
  );
  assert.deepEqual(out, ['observer', 'slotchange']);
});

test('a manual root assigns what assign() names, in its order', async () => {
  const out = await inPage(
    `var host = document.getElementById('host');
     var bad = null;
     try { document.createElement('div').attachShadow({ mode: 'open', slotAssignment: 'other' }); }
     catch (e) { bad = e.name; }
     var root = host.attachShadow({ mode: 'open', slotAssignment: 'manual' });
     root.innerHTML = '<slot id="s1"></slot><slot id="s2"></slot>';
     var s1 = root.getElementById('s1'), s2 = root.getElementById('s2');
     var c1 = document.createElement('i'), c2 = document.createElement('b');
     var c3 = document.createTextNode('t');
     host.append(c1, c2, c3);
     var ids = function (slot) {
       return slot.assignedNodes().map(function (n) { return n.nodeName; });
     };
     var named = ids(s1);
     s1.assign(c3, c1);
     var first = [ids(s1), c1.assignedSlot === s1, c2.assignedSlot];
     s2.assign(c1, c2);
     var moved = [ids(s1), ids(s2)];
     c2.remove();
     var removed = ids(s2);
     host.append(c2);
     var back = ids(s2);
     var seq = null;
     try { s1.assign([c3]); } catch (e) { seq = e.name; }
     return [bad, root.slotAssignment, named, first, moved, removed, back, seq];`,
  );
  assert.deepEqual(out, [
    'TypeError',
    'manual',
    [],
    [['#text', 'I'], true, null],
    [['#text'], ['I', 'B']],
    ['I'],
    ['I', 'B'],
    'TypeError',
  ]);
});

test('a selection holds nothing no slot takes, and removeRange() of no Range is a TypeError', async () => {
  // WPT's selection/shadow-dom/selection-at-nodes-not-part-of-flattened-tree
  const out = await inPage(
    `var host = document.body.appendChild(document.createElement('div'));
     host.innerHTML = '<b>out</b><i slot="s">in</i>';
     host.attachShadow({ mode: 'closed' }).innerHTML = '<slot name="s"></slot>';
     var s = getSelection(), b = host.firstChild, i = host.lastChild;
     s.selectAllChildren(host);
     var said = [s.containsNode(b), s.containsNode(b.firstChild), s.containsNode(b, true), s.containsNode(i)];
     try { s.removeRange(null); } catch (e) { said.push(e instanceof TypeError); }
     return said;`,
  );
  assert.deepEqual(out, [false, false, false, true, true]);
});

test('a slot hears slotchange as assign() names it other nodes, though it shows none of them', async () => {
  // WPT's shadow-dom/imperative-slot-api-cross-shadow-root: a node of
  // another host's is its manually assigned node and none it is assigned
  const out = await inPage(
    `var make = function () {
       var host = document.body.appendChild(document.createElement('div'));
       var root = host.attachShadow({ mode: 'open', slotAssignment: 'manual' });
       return [host, root.appendChild(document.createElement('slot'))];
     };
     var x = make(), y = make(), heard = [];
     x[1].addEventListener('slotchange', function () { heard.push('x'); });
     y[1].addEventListener('slotchange', function () { heard.push('y'); });
     var n = x[0].appendChild(document.createElement('div'));
     x[1].assign(n);
     ${tick}
     var first = heard.splice(0);
     y[1].assign(n);
     ${tick}
     var moved = heard.splice(0).sort();
     y[1].assign(n, n);
     ${tick}
     return [first, moved, heard, y[1].assignedNodes().length, n.assignedSlot];`,
  );
  assert.deepEqual(out, [['x'], ['x', 'y'], [], 0, null]);
});

test('a clone of a manual root is manual', async () => {
  const out = await inPage(
    `var host = document.getElementById('host');
     var root = host.attachShadow({ mode: 'open', slotAssignment: 'manual', clonable: true });
     return host.cloneNode(false).shadowRoot.slotAssignment;`,
  );
  assert.equal(out, 'manual');
});

test('a slot a constructor makes hears slotchange for what it is assigned, before its listener and as the parser puts children in', async () => {
  // DOM 4.2.2.5, "signal a slot change"; WPT
  // shadow-dom/slotchange-customelements
  const page = await scriptedPage(
    `<up-made id="upgraded"><b></b></up-made>
     <script>
     var calls = [];
     class Made extends HTMLElement {
       constructor() {
         super();
         this.attachShadow({ mode: 'open' }).innerHTML = '<slot></slot>';
         // read as it is heard: the parser gives it its id after this
         var self = this;
         this.shadowRoot.firstChild.addEventListener('slotchange', function () {
           calls.push(self.id);
         });
       }
     }
     customElements.define('up-made', Made);
     class Later extends HTMLElement {
       connectedCallback() {
         this.attachShadow({ mode: 'open' }).innerHTML = '<slot></slot>';
         var id = this.id;
         this.shadowRoot.firstChild.addEventListener('slotchange', function () {
           calls.push(id);
         });
       }
     }
     customElements.define('later-made', Later);
     </script>
     <up-made id="parsed"><b></b></up-made>
     <later-made id="connected"><b></b></later-made>
     <script>console.log('out ' + JSON.stringify(calls.sort()));</script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    'connected',
    'parsed',
    'upgraded',
  ]);
  page.result.unmount();
});

(FONTS ? test : nodeTest.skip)(
  'what assign() gives a slot is drawn in place of its fallback',
  async () => {
    // HTML 4.12.4; WPT shadow-dom/imperative-slot-fallback-clear
    const out = await inPage(
      `var host = document.getElementById('host');
       host.appendChild(document.createElement('span'));
       var root = host.attachShadow({ mode: 'open', slotAssignment: 'manual' });
       root.innerHTML = '<slot>fallback</slot>';
       var before = host.offsetHeight;
       root.firstChild.assign(host.firstChild);
       return [before > 0, host.offsetHeight];`,
    );
    assert.deepEqual(out, [true, 0]);
  },
);

test('a slot moved into a ruby makes the blocks of a display: contents in it inline-level', async () => {
  // WPT's css-display/display-contents-slot-reassignment
  const page = await scriptedPage(
    '<div><template shadowrootmode="open"><slot name="b"></slot>' +
      '<div style="display:ruby"><slot name="r"></slot></div></template>' +
      '<div id="c" slot="b" style="display:contents"><div id="x"></div></div>' +
      '<span id="s" slot="b"><div id="y"></div></span></div><script>' +
      'var r=[],g=function(){r.push(getComputedStyle(x).display,' +
      'getComputedStyle(y).display)};g();c.slot=s.slot="r";g();' +
      'c.slot=s.slot="b";g();console.log("is "+r)</script>',
  );
  assert.equal(
    await page.until('is'),
    'block,block,inline-block,inline-block,block,block',
  );
});
