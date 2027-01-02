// <Html> — what of a scroll container is no element's own content: the
// pseudo-elements that scroll themselves, a marker group following its
// active marker, scroll buttons at a snap container's ends, and a
// fieldset's legend, outside what its overflow clips.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, fireEvent } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';

import type { HtmlViewNode } from '../../src/html/index.js';
import type { Box } from '../../src/html/layout/boxes.js';
import { parseColor } from '../../src/html/css/values.js';
import { fillsOf, findById, renderScrolled } from './harness.js';

afterEach(cleanup);

/** Two frames, and the microtask the states are told in. */
async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) await act();
}

const rootOf = (node: HtmlViewNode): Box =>
  (node as unknown as { _tree: { root: Box } })._tree.root;

function pseudosOf(node: HtmlViewNode, pseudo: string): Box[] {
  const out: Box[] = [];
  const walk = (box: Box): void => {
    if (box.pseudo === pseudo) out.push(box);
    box.children.forEach(walk);
  };
  walk(rootOf(node));
  return out;
}

test('the wheel scrolls a ::before that is a scroll container, which keeps its place over a build', async () => {
  // css-overflow/before-after-pseudo-element-scrolling
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#a::before{content:"1\\a 2\\a 3\\a 4\\a 5\\a 6";' +
      'white-space:pre;display:block;overflow:auto;width:80px;height:40px;' +
      'line-height:20px}</style><div id="a">x</div><p id="p">y</p>',
    300,
  );
  await settle();
  const first = (): number => pseudosOf(node, 'before')[0].lines![0].y;
  assert.equal(first(), 0);
  await act(async () => {
    fireEvent.wheel(node as unknown as DrawnNode, {
      dx: 20 - node.abs.width / 2,
      dy: 20 - node.abs.height / 2,
      deltaY: 1,
    });
  });
  await settle();
  const scrolled = first();
  assert.ok(scrolled < 0, `scrolled, at ${scrolled}`);
  const p = findById(node.document, 'p')!;
  p.attribs.style = 'padding:5px';
  await act(async () => node.touchDocument());
  await settle();
  assert.equal(first(), scrolled);
});

test('a ::scroll-marker-group that scrolls follows its active marker', async () => {
  // css-overflow/scroll-markers/scroll-marker-group-snap-aligns-to-active
  const slides = Array.from({ length: 8 }, (_, i) => `<i id="s${i}"></i>`);
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#c{width:100px;height:40px;overflow-x:auto;' +
      'display:flex;scroll-marker-group:after}' +
      '#c::scroll-marker-group{display:flex;width:100px;height:20px;overflow:auto}' +
      'i{flex:none;width:100px;height:20px}' +
      'i::scroll-marker{content:"";flex:none;width:40px;height:10px;background:red}' +
      'i::scroll-marker:target-current{background:green}</style>' +
      `<div id="c">${slides.join('')}</div>`,
    300,
  );
  await settle();
  const at = (i: number): number => pseudosOf(node, 'scroll-marker')[i].x;
  assert.equal(at(0), 0);
  await act(async () => {
    node.scrollElementTo(findById(node.document, 'c')!, { x: 500 });
  });
  await settle();
  // the sixth marker is 200 along, and its end is at the group's now
  assert.equal(at(5), 60);
});

test('a ::scroll-button() is disabled at the last snap position, and turned with its scroller', async () => {
  // css-overflow/scroll-markers/scroll-buttons-disabled-snapping and
  // scroll-buttons-disabled-vertical-ltr
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#c{width:50px;height:50px;box-sizing:border-box;' +
      'padding:0 20px;overflow:hidden;white-space:nowrap;' +
      'scroll-snap-type:x mandatory}' +
      '#c div{display:inline-block;width:45px;height:30px;margin:5px;' +
      'scroll-snap-align:center}' +
      '#c::scroll-button(*){content:"";display:block;width:10px;height:10px;' +
      'background:rgb(0,128,0)}' +
      '#c::scroll-button(*):disabled{background:rgb(128,128,128)}' +
      '#v{writing-mode:vertical-lr;width:40px;height:40px;overflow:auto}' +
      '#v div{width:200px;height:200px}' +
      '#v::scroll-button(inline-end){content:"";display:block;width:12px;' +
      'height:30px;background:rgb(0,0,255)}</style>' +
      '<div id="c"><div></div><div></div></div><div id="v"><div></div></div>',
    300,
  );
  await settle();
  const buttons = (): (string | null)[] =>
    pseudosOf(node, 'scroll-button')
      .slice(0, 4)
      .map((b) => b.style.backgroundColor);
  const OFF = '#808080';
  const ON = '#008000';
  // block-start, inline-start, inline-end, block-end
  assert.deepEqual(buttons().slice(1, 3), [OFF, ON]);
  await act(async () => {
    node.scrollElementTo(findById(node.document, 'c')!, { x: 1000 });
  });
  await settle();
  assert.deepEqual(buttons().slice(1, 3), [ON, OFF]);
});

test('the active marker is of the target lined up as its scroll-snap-align says, or of the one before what was scrolled to', async () => {
  // css-overflow/scroll-markers/scroll-marker-selection-in-padded-scroller
  // and targeted-scroll-marker-selection
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#c{width:300px;height:40px;overflow-x:auto;' +
      'display:flex;scroll-marker-group:after;scroll-snap-type:x mandatory}' +
      '#c>*{flex:none;width:100px;height:20px}#c>b{width:600px}' +
      'i{scroll-snap-align:center}' +
      'i::scroll-marker{content:"";background:rgb(255,0,0)}' +
      'i::scroll-marker:target-current{background:rgb(0,128,0)}</style>' +
      '<div id="c"><b></b><i></i><i id="i"></i><u id="u"></u><i></i><i></i><b></b></div>',
    300,
  );
  await settle();
  const c = findById(node.document, 'c')!;
  const current = (): number =>
    pseudosOf(node, 'scroll-marker').findIndex(
      (m) => m.style.backgroundColor === '#008000',
    );
  // the second slide centred: its start is 100 into the scrollport
  await act(async () => void node.scrollElementTo(c, { x: 600 }));
  await settle();
  assert.equal(current(), 1);
  // what is scrolled to has no marker: the one before it in the tree
  await act(
    async () =>
      void node.scrollElementTo(
        c,
        { x: 800 },
        false,
        findById(node.document, 'u')!,
      ),
  );
  await settle();
  assert.equal(current(), 1);
});

test("a fieldset's legend is outside what its overflow clips, and stays as it scrolls", async () => {
  // css-overflow/scroll-markers/scroll-marker-group-011
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}fieldset{margin:0;border:2px solid;padding:0;' +
      'height:60px;overflow:auto}legend{padding:0;background:rgb(1,2,3);' +
      'width:50px;height:20px}div{height:300px}</style>' +
      '<fieldset id="f"><legend id="l"></legend><div id="d"></div></fieldset>',
    300,
  );
  await settle();
  const f = findById(node.document, 'f')!;
  const l = findById(node.document, 'l')!;
  const d = findById(node.document, 'd')!;
  const top = (el: typeof f): number => node.elementRect(el)!.y;
  const [was, held] = [top(l), top(d)];
  const ink = parseColor('rgb(1,2,3)');
  const fill = (await fillsOf(node)).find((at) => at.style === ink);
  assert.deepEqual([fill?.w, fill?.h], [50, 20]);
  // what it scrolls is its content, and none of the legend
  assert.equal(node.scrollStateOf(f)!.height, 300);
  await act(async () => void node.scrollElementTo(f, { y: 30 }));
  await settle();
  assert.equal(top(d), held - 30);
  assert.equal(top(l), was);
});

test('a scroll marker is inert as its group is, and not as the element it is of', async () => {
  // css-overflow/scroll-markers/scroll-marker-inert-001 and -002
  const hit = async (
    css: string,
    content = '',
  ): Promise<string | undefined> => {
    const { el: node } = await renderScrolled(
      '<style>body{margin:0}#s{width:100px;height:100px;overflow-y:scroll;' +
        'scroll-marker-group:before}#s::scroll-marker-group{height:50px}' +
        '#i{height:300px}#i::scroll-marker{display:block;' +
        'font:20px/20px sans-serif;' +
        `content:"${content}";width:20px;height:20px}${css}</style>` +
        '<div id="s"><div id="i"></div></div>',
      300,
    );
    await settle();
    return node.elementAtPoint(node.abs.x + 10, node.abs.y + 10)?.attribs.id;
  };
  assert.equal(await hit(''), 'i');
  assert.equal(await hit('#i{interactivity:inert}'), 'i');
  const group = '#s::scroll-marker-group{interactivity:inert}';
  assert.notEqual(await hit(group), 'i');
  assert.equal(await hit(`${group}#i::scroll-marker{interactivity:auto}`), 'i');
  // and on its text, in a box of its own or in none (-003)
  assert.notEqual(await hit(group, 'XX'), 'i');
  const bare = '#i{interactivity:inert}#i::scroll-marker{display:contents}';
  assert.equal(await hit(bare, 'XX'), 'i');
  assert.notEqual(await hit(group + bare, 'XX'), 'i');
});

test('a click on the text of a scroll marker that makes no box scrolls to its element', async () => {
  // css-overflow/scroll-markers/scroll-marker-inert-003
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#s{width:100px;height:100px;overflow-y:scroll;' +
      'scroll-marker-group:before}#s::scroll-marker-group{height:50px;' +
      'font:20px/20px sans-serif}.i{height:300px}' +
      '.i::scroll-marker{content:"XX";display:contents}</style>' +
      '<div id="s"><div class="i" id="a"></div><div class="i"></div></div>',
    300,
  );
  await settle();
  const at = (): number => node.elementRect(findById(node.document, 'a')!)!.y;
  const was = at();
  await act(async () => {
    node.activateScrollControlAt(node.abs.x + 30, node.abs.y + 10);
  });
  await settle();
  assert.equal(at(), was - 300);
});

test('what a box clips away on one axis still reaches down the axis it does not clip', async () => {
  // css-overflow/clip-003
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}.s{overflow:auto;width:50px;height:50px}' +
      '.c{width:50px;height:50px}.i{position:relative;left:-10px;' +
      'top:-10px;width:1px;height:100px}#t .i{width:100px;height:1px}' +
      '</style><div class="s" id="s"><div class="c" style="overflow-x:clip">' +
      '<div class="i"></div></div></div><div class="s" id="t">' +
      '<div class="c" style="overflow-y:clip"><div class="i"></div></div>' +
      '</div>',
    300,
  );
  await settle();
  const down = node.scrollStateOf(findById(node.document, 's')!)!;
  assert.deepEqual([down.width, down.height], [50, 90]);
  const across = node.scrollStateOf(findById(node.document, 't')!)!;
  assert.deepEqual([across.width, across.height], [90, 50]);
});
