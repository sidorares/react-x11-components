// <Html> — `CSSPseudoElement` beyond its boxes: its coordinates converted,
// the parts of a view transition's tree, and the `pseudoTarget` of a press
// on a marker, a backdrop or across a shadow tree (CSS Pseudo-Elements 4,
// 4; WPT's css-pseudo CSSPseudoElement-* and events-on-*).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, fireEvent } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';

import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);

/** The document's node in what a page was rendered as. */
function viewOf(n: unknown): DrawnNode {
  const find = (at: unknown): DrawnNode | null => {
    const node = at as { kind?: string; children?: unknown[] };
    if (node?.kind === 'htmlview') return node as unknown as DrawnNode;
    for (const c of node?.children ?? []) {
      const found = find(c);
      if (found) return found;
    }
    return null;
  };
  return find(n)!;
}

const scripted = SCRIPTS_CONTAINED ? test : test.skip;

scripted(
  'a pseudo-element converts points, rects and quads as an element does, and null where it has no box',
  async () => {
    const page = await scriptedPage(
      `<style>body { margin: 0 }
       #t { position: absolute; left: 40px; top: 20px; width: 100px; height: 50px }
       #t::before { content: ''; display: block; width: 20px; height: 10px;
         margin: 5px 0 0 10px; padding: 3px }</style>
       <div id="t"></div><script>
       var t = document.getElementById('t');
       var b = t.pseudo('::before');
       var p = b.convertPointFromNode({ x: 0, y: 0, z: 3, w: 2 }, t);
       var back = t.convertPointFromNode({ x: 1, y: 2 }, b);
       var q = b.convertRectFromNode(new DOMRect(10, 5, 4, 4), t,
         { toBox: 'content' });
       var rel = b.getBoxQuads({ relativeTo: t })[0].p1;
       console.log('out ' + JSON.stringify([p instanceof DOMPoint, p.x, p.y, p.z,
         p.w, back.x, back.y, q instanceof DOMQuad, q.p1.x, q.p3.y, rel.x, rel.y,
         t.pseudo('::after').convertPointFromNode({}, t),
         b.convertPointFromNode({}, t.pseudo('::after')),
         Object.keys(CSSPseudoElement.prototype).includes('selectorText')]));
       </script>`,
    );
    const out = JSON.parse(await page.until('out'));
    page.result.unmount();
    assert.deepEqual(out, [
      ...[true, -10, -5, 3, 2, 11, 7],
      ...[true, -3, 1, 10, 5, null, null, true],
    ]);
  },
);

scripted(
  "the parts of a view transition's tree are pseudo-elements in one another, by name",
  async () => {
    const page = await scriptedPage(
      `<script>
       var h = document.documentElement;
       var n = h.pseudo('::view-transition-new(Card)');
       var up = [n];
       while (up[up.length - 1].parent !== h) up.push(up[up.length - 1].parent);
       var vt = h.pseudo('::view-transition');
       var g = vt.pseudo('::view-transition-group(Card)');
       console.log('out ' + JSON.stringify([
         up.map(function (p) { return p.selectorText; }), n.type,
         up[3] === vt, up[2] === g, vt.pseudo('::view-transition-new(Card)'),
         g.pseudo('::view-transition-image-pair(other)'),
         h.pseudo('::VIEW-TRANSITION-OLD(\\\\31 23)').selectorText,
         vt.getBoxQuads().length]));
       </script>`,
    );
    const out = JSON.parse(await page.until('out'));
    page.result.unmount();
    assert.deepEqual(out, [
      [
        '::view-transition-new(Card)',
        '::view-transition-image-pair(Card)',
        '::view-transition-group(Card)',
        '::view-transition',
      ],
      '::view-transition-new',
      true,
      true,
      null,
      null,
      '::view-transition-old(\\31 23)',
      0,
    ]);
  },
);

scripted(
  'a click on a marker or a backdrop carries it, and none where the target is the host or the event is over',
  async () => {
    const page = await scriptedPage(
      `<style>body { margin: 0 } li { font: 20px/20px sans-serif }
       ul { margin: 0; padding-left: 60px }
       #c::before { content: 'x'; display: list-item; list-style: inside decimal }
       #h { width: 50px; height: 50px } dialog::backdrop { background: red }
       dialog { width: 10px; height: 10px; margin: 0; left: 300px; top: 200px }
       </style><ul><li id="a" style="list-style: outside decimal">a</li>
       <li id="b" style="list-style: inside decimal">b</li></ul>
       <div id="c"></div><div id="h"></div><dialog id="d"></dialog><script>
       var root = document.getElementById('h').attachShadow({ mode: 'open' });
       root.innerHTML = '<style>p { margin: 0 } p::before { content: ""; ' +
         'display: block; height: 50px }</style><p></p>';
       var saidOf = function (e) {
         return e.pseudoTarget && (e.pseudoTarget.parent === e.target ? '' :
           e.pseudoTarget.parent.selectorText) + e.pseudoTarget.selectorText;
       };
       var inner = 'unheard', clicks = 0;
       root.addEventListener('click', function (e) { inner = saidOf(e); });
       document.addEventListener('click', function (e) {
         var told = [e.target.id, saidOf(e), inner];
         clicks += 1;
         setTimeout(function () {
           console.log('c' + clicks + ' ' +
             JSON.stringify(told.concat(e.pseudoTarget)));
           if (clicks === 4) {
             document.getElementById('d').showModal();
             console.log('open');
           }
         });
       });
       var at = function (p) {
         var r = p.getBoxQuads()[0].getBounds();
         return [r.x + r.width / 2, r.y + r.height / 2];
       };
       var by = function (id) { return document.getElementById(id); };
       console.log('at ' + JSON.stringify([at(by('a').pseudo('::marker')),
         at(by('b').pseudo('::marker')),
         at(by('c').pseudo('::before').pseudo('::marker')),
         at(root.querySelector('p').pseudo('::before'))]));
       </script>`,
    );
    const points: number[][] = JSON.parse(await page.until('at'));
    const node = viewOf(page.result.windowNode);
    const told: unknown[] = [];
    const press = async ([x, y]: number[]): Promise<void> => {
      const at = { dx: x - node.abs.width / 2, dy: y - node.abs.height / 2 };
      await act(async () => {
        fireEvent.mouseMove(node, at);
        fireEvent.mouseDown(node, at);
        fireEvent.mouseUp(node, at);
      });
      told.push(JSON.parse(await page.until(`c${told.length + 1}`)));
    };
    for (const point of points) await press(point);
    await page.until('open');
    await act();
    await press([5, 5]);
    page.result.unmount();
    assert.deepEqual(told, [
      ['a', '::marker', 'unheard', null],
      ['b', '::marker', 'unheard', null],
      ['c', '::before::marker', 'unheard', null],
      ['h', null, '::before', null],
      ['d', '::backdrop', '::before', null],
    ]);
  },
);

scripted(
  "a click from a ::before's marker to the ::before is the ::before's",
  async () => {
    const page = await scriptedPage(
      `<style>body { margin: 0 }
       #c::before { content: 'text'; display: list-item; font: 20px/20px sans-serif;
         list-style: inside decimal }</style><div id="c"></div><script>
       var c = document.getElementById('c');
       c.addEventListener('click', function (e) {
         console.log('click ' + (e.pseudoTarget === c.pseudo('::before')));
       });
       var b = c.pseudo('::before');
       var r = b.pseudo('::marker').getBoxQuads()[0].getBounds();
       console.log('at ' + JSON.stringify([r.x + 2, r.right + 15, r.y + 10]));
       </script>`,
    );
    const [from, to, y]: number[] = JSON.parse(await page.until('at'));
    const node = viewOf(page.result.windowNode);
    const at = (x: number) => ({
      dx: x - node.abs.width / 2,
      dy: y - node.abs.height / 2,
    });
    await act(async () => {
      fireEvent.mouseMove(node, at(from));
      fireEvent.mouseDown(node, at(from));
      fireEvent.mouseMove(node, at(to));
      fireEvent.mouseUp(node, at(to));
    });
    const told = await page.until('click');
    page.result.unmount();
    assert.equal(told, 'true');
  },
);
