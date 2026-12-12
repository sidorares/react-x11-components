// <Html> — scroll marker groups made of links (CSS Overflow 5, 3.1.2):
// `scroll-target-group: auto`, and `:target-current`, `:target-before` and
// `:target-after` on the links in it, as where their targets are scrolled
// to says (`scroll-target-group.ts`, `HtmlViewNode._noteScrollMarkers`).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup } from 'react-x11/test';

import type { HtmlViewNode } from '../../src/html/index.js';
import { findById, paneOf, renderScrolled } from './harness.js';

afterEach(cleanup);

const STATES =
  'a{color:rgb(0,0,0)}a:target-current{color:rgb(255,0,0)}' +
  'a:target-before{background-color:rgb(0,0,255)}' +
  'a:target-after{background-color:rgb(0,255,0)}';

/** A nav of four links, and a list 100px tall of four sections 80px tall,
 *  each 10px apart, that it names. */
const SPY =
  `<style>body{margin:0}${STATES}` +
  'nav{scroll-target-group:auto}#s{height:100px;overflow-y:auto}' +
  '.sec{height:80px;margin-bottom:10px}</style>' +
  '<nav><a id="l1" href="#s1">1</a><a id="l2" href="#s2">2</a>' +
  '<a id="l3" href="#s3">3</a><a id="l4" href="#s4">4</a></nav>' +
  '<div id="s"><div class="sec" id="s1"></div><div class="sec" id="s2"></div>' +
  '<div class="sec" id="s3"></div><div class="sec" id="s4"></div></div>';

/** What each link of `ids` reads as: `current`, `before`, `after` or ''. */
function states(node: HtmlViewNode, ids: string[]): string[] {
  return ids.map((id) => {
    const style = node.computedStyle(findById(node.document, id)!)!;
    if (style.color === 'rgb(255, 0, 0)') return 'current';
    if (style['background-color'] === 'rgb(0, 0, 255)') return 'before';
    if (style['background-color'] === 'rgb(0, 255, 0)') return 'after';
    return '';
  });
}

const LINKS = ['l1', 'l2', 'l3', 'l4'];

/** Two frames, and the microtask the states are told in. */
async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) await act();
}

test('scroll-target-group is supported, so a page shows no fallback for it', async () => {
  const { el: node } = await renderScrolled(
    '<style>p{color:rgb(0,0,0)}@supports (scroll-target-group: auto){p{color:rgb(255,0,0)}}' +
      '@supports selector(:target-current){p{background-color:rgb(0,0,255)}}</style><p id="p">x</p>',
    100,
  );
  const style = node.computedStyle(findById(node.document, 'p')!)!;
  assert.equal(style.color, 'rgb(255, 0, 0)');
  assert.equal(style['background-color'], 'rgb(0, 0, 255)');
});

test("a group's link to what its scroller is scrolled to is :target-current, those before it :target-before and those after :target-after", async () => {
  const { el: node } = await renderScrolled(SPY, 300);
  await settle();
  assert.deepEqual(states(node, LINKS), ['current', 'after', 'after', 'after']);
  const list = findById(node.document, 's')!;
  // the second section at the top of the scrollport
  node.scrollElementTo(list, { y: 90 });
  await settle();
  assert.deepEqual(states(node, LINKS), [
    'before',
    'current',
    'after',
    'after',
  ]);
  // the third's start in the first half of the scrollport, and the second
  // more than half a scrollport behind
  node.scrollElementTo(list, { y: 160 });
  await settle();
  assert.deepEqual(states(node, LINKS), [
    'before',
    'before',
    'current',
    'after',
  ]);
  // scrolled to the end: the last, which no scroll brings to the start
  node.scrollElementTo(list, { y: 1000 });
  await settle();
  assert.deepEqual(states(node, LINKS), [
    'before',
    'before',
    'before',
    'current',
  ]);
  // and back
  node.scrollElementTo(list, { y: 0 });
  await settle();
  assert.deepEqual(states(node, LINKS), ['current', 'after', 'after', 'after']);
});

test('a link outside any group, or to nothing in the document, is no scroll marker', async () => {
  const { el: node } = await renderScrolled(
    SPY.replace(
      '</nav>',
      '<a id="away" href="https://example.test/#s1">x</a><a id="none" href="#nothing">y</a></nav>',
    ) + '<a id="out" href="#s1">z</a>',
    300,
  );
  await settle();
  assert.deepEqual(states(node, ['away', 'none', 'out']), ['', '', '']);
  assert.deepEqual(states(node, LINKS), ['current', 'after', 'after', 'after']);
});

test('a group in a group holds its own links, each group with an active one', async () => {
  const nested = SPY.replace(
    '<a id="l3" href="#s3">3</a><a id="l4" href="#s4">4</a>',
    '<div style="scroll-target-group:auto"><a id="l3" href="#s3">3</a><a id="l4" href="#s4">4</a></div>',
  );
  const { el: node } = await renderScrolled(nested, 300);
  await settle();
  assert.deepEqual(states(node, LINKS), [
    'current',
    'after',
    'current',
    'after',
  ]);
  node.scrollElementTo(findById(node.document, 's')!, { y: 1000 });
  await settle();
  assert.deepEqual(states(node, LINKS), [
    'before',
    'current',
    'before',
    'current',
  ]);
});

test("targets the page scrolls are the viewport's, and a scroll of the pane moves the active link", async () => {
  const page =
    `<style>body{margin:0}${STATES}` +
    'nav{position:fixed;top:0;scroll-target-group:auto}.sec{height:400px}</style>' +
    '<nav><a id="l1" href="#s1">1</a><a id="l2" href="#s2">2</a>' +
    '<a id="l3" href="#s3">3</a><a id="l4" href="#s4">4</a></nav>' +
    '<div class="sec" id="s1"></div><div class="sec" id="s2"></div>' +
    '<div class="sec" id="s3"></div><div class="sec" id="s4"></div>';
  const { el: node } = await renderScrolled(page, 300);
  await settle();
  assert.deepEqual(states(node, LINKS), ['current', 'after', 'after', 'after']);
  await act(() =>
    (paneOf(node) as unknown as { scrollTo(to: { y: number }): void }).scrollTo(
      { y: 800 },
    ),
  );
  await settle();
  assert.deepEqual(states(node, LINKS), [
    'before',
    'before',
    'current',
    'after',
  ]);
});

test('a hash that names an id, then an `<a>` of that name, finds the element a walk of the document would', async () => {
  const { indicatedElement } = await import('../../src/html/dom.js');
  const { el: node } = await renderScrolled(
    SPY.replace(
      '<div class="sec" id="s4"></div></div>',
      '<div class="sec" id="s4"></div><a name="named"></a><div id="s5"></div></div>',
    ),
    300,
  );
  await settle();
  const document = node.document;
  assert.strictEqual(
    indicatedElement(document, 's2'),
    findById(document, 's2'),
    'the id',
  );
  assert.strictEqual(
    indicatedElement(document, 'named')?.attribs.name,
    'named',
    'the name, where no id is that',
  );
  assert.strictEqual(indicatedElement(document, 'nothing'), null);
  assert.deepEqual(states(node, LINKS), ['current', 'after', 'after', 'after']);
});

test('a document with no rule for a marker state works nothing out', async () => {
  const { el: node } = await renderScrolled(
    SPY.replace(STATES, 'a{color:rgb(0,0,0)}'),
    300,
  );
  await settle();
  const link = findById(node.document, 'l1')!;
  assert.equal(link.attribs['-rx-scroll-marker'], undefined);
  assert.equal(node.computedStyle(link)!.color, 'rgb(0, 0, 0)');
});
