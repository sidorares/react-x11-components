// <Html> — scroll marker groups made of links (CSS Overflow 5, 3.1.2):
// `scroll-target-group: auto`, and `:target-current`, `:target-before` and
// `:target-after` on the links in it, as where their targets are scrolled
// to says (`scroll-target-group.ts`, `HtmlViewNode._noteScrollMarkers`).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, fireEvent } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';

import type { HtmlViewNode } from '../../src/html/index.js';
import type { Box, BoxTree } from '../../src/html/layout/boxes.js';
import { boxOf, findById, paneOf, renderScrolled } from './harness.js';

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

/** A carousel of three slides 100px wide, each with a `::scroll-marker` in
 *  a group after it, the active one blue and those before and after it
 *  their own colours. */
const CAROUSEL =
  '<style>body{margin:0}#c{display:flex;overflow-x:auto;width:100px;' +
  'height:40px;scroll-marker-group:after}#c>div{flex:0 0 100%}' +
  '#c::scroll-marker-group{display:flex;height:8px}' +
  '#c>div::scroll-marker{content:"";width:8px;height:8px;' +
  'background-color:rgb(0,0,0)}' +
  '#c>div::scroll-marker:target-current{background-color:rgb(0,0,255)}' +
  '#c>div::scroll-marker:target-before{background-color:rgb(255,0,0)}' +
  '#c>div::scroll-marker:target-after{background-color:rgb(0,255,0)}' +
  '</style><div id="c"><div id="a">1</div><div>2</div><div>3</div></div>';

/** Each `::scroll-marker`'s background, in the group's order. */
function markerColours(node: HtmlViewNode): string[] {
  type Laid = {
    pseudo?: string;
    style: { backgroundColor: string };
    children: Laid[];
  };
  const out: string[] = [];
  const walk = (box: Laid): void => {
    if (box.pseudo === 'scroll-marker') out.push(box.style.backgroundColor);
    for (const child of box.children) walk(child);
  };
  walk((node as unknown as { _tree: { root: Laid } })._tree.root);
  return out;
}

test("a carousel's ::scroll-marker for what it is scrolled to is :target-current, and those before and after it :target-before and :target-after", async () => {
  // CSS Overflow 5, 3.1.7: each `::scroll-marker`'s target is its element,
  // and the pseudo-classes after it are its own, not its element's
  const { el: node } = await renderScrolled(CAROUSEL, 300);
  await settle();
  const BLUE = 'rgb(0, 0, 255)';
  const RED = 'rgb(255, 0, 0)';
  const GREEN = 'rgb(0, 255, 0)';
  const colours = (): string[] =>
    markerColours(node).map((c) =>
      c === '#0000ff' || c === BLUE
        ? 'current'
        : c === '#ff0000' || c === RED
          ? 'before'
          : c === '#00ff00' || c === GREEN
            ? 'after'
            : c,
    );
  assert.deepEqual(colours(), ['current', 'after', 'after']);
  const c = findById(node.document, 'c')!;
  node.scrollElementTo(c, { x: 100 });
  await settle();
  assert.deepEqual(colours(), ['before', 'current', 'after']);
  node.scrollElementTo(c, { x: 1000 });
  await settle();
  assert.deepEqual(colours(), ['before', 'before', 'current']);
  // the slide itself takes none of it: `:target-current` is the marker's
  const slide = node.computedStyle(findById(node.document, 'a')!)!;
  assert.equal(slide['background-color'], 'rgba(0, 0, 0, 0)');
});

test("scroll-marker-group takes a mode after its side, links or tabs, and computes with it said, as Chrome's does", async () => {
  // CSS Overflow 5, 3.1.3, as WPT's scroll-markers-computed.tentative and
  // scroll-markers-invalid.tentative hold it: the side first, `links` the
  // mode where none is said, and no mode alone
  const cases: [string, boolean, string][] = [
    ['after', true, 'after links'],
    ['before', true, 'before links'],
    ['after tabs', true, 'after tabs'],
    ['before links', true, 'before links'],
    ['none', true, 'none'],
    ['tabs', false, 'none'],
    ['tabs after', false, 'none'],
    ['after after', false, 'none'],
  ];
  for (const [value, valid, computed] of cases) {
    const { el: node } = await renderScrolled(
      '<style>p{color:rgb(0,0,0)}' +
        `@supports (scroll-marker-group: ${value}){p{color:rgb(255,0,0)}}</style>` +
        `<div id="d" style="overflow:auto;scroll-marker-group:${value}"></div><p id="p">x</p>`,
      100,
    );
    const d = findById(node.document, 'd')!;
    assert.equal(
      node.computedStyle(d)!['scroll-marker-group'],
      computed,
      `computed ${value}`,
    );
    assert.equal(
      node.computedStyle(findById(node.document, 'p')!)!.color,
      valid ? 'rgb(255, 0, 0)' : 'rgb(0, 0, 0)',
      `supports ${value}`,
    );
    cleanup();
  }
});

test('a carousel in tabs mode has its group and markers as one in links mode does', async () => {
  const { el: node } = await renderScrolled(
    CAROUSEL.replace(
      'scroll-marker-group:after',
      'scroll-marker-group:after tabs',
    ),
    300,
  );
  await settle();
  assert.equal(markerColours(node).length, 3);
});

/** A click at the middle of the first box made for `pseudo`, the
 *  `index`th, through the element's own handlers. */
async function clickPseudo(
  node: HtmlViewNode,
  pseudo: string,
  index = 0,
): Promise<void> {
  type Laid = {
    pseudo?: string;
    x: number;
    y: number;
    width: number;
    height: number;
    children: Laid[];
  };
  const found: Laid[] = [];
  const walk = (box: Laid): void => {
    if (box.pseudo === pseudo) found.push(box);
    for (const child of box.children) walk(child);
  };
  walk((node as unknown as { _tree: { root: Laid } })._tree.root);
  const box = found[index];
  assert.ok(box, `no ${pseudo} ${index}`);
  const t = node as unknown as DrawnNode;
  const dx = box.x + box.width / 2 - t.abs.width / 2;
  const dy = box.y + box.height / 2 - t.abs.height / 2;
  await act(async () => {
    fireEvent.mouseDown(t, { dx, dy });
    fireEvent.mouseUp(t, { dx, dy });
  });
  await settle();
}

/** How far the carousel is scrolled across, in CSS pixels. */
function scrolledAcross(node: HtmlViewNode): number {
  const c = findById(node.document, 'c')!;
  return node.scrollElementTo(c, {}, true)?.x ?? NaN;
}

test("a click on a carousel's ::scroll-marker scrolls its slide to the start of the scroller, and the marker becomes :target-current", async () => {
  // CSS Overflow 5, 3.1.5: the marker's target scrolled into view, `start`
  // on both axes, in the scroll container of its group
  const { el: node } = await renderScrolled(CAROUSEL, 300, 400, {
    animate: false,
  });
  await settle();
  await clickPseudo(node, 'scroll-marker', 2);
  assert.equal(scrolledAcross(node), 200);
  assert.deepEqual(
    markerColours(node).map((c) => (c === '#0000ff' ? 'current' : 'other')),
    ['other', 'other', 'current'],
  );
  await clickPseudo(node, 'scroll-marker', 0);
  assert.equal(scrolledAcross(node), 0);
});

test("a scroller's buttons and marker group go when a change takes them away", async () => {
  // both are boxes beside the scroller's, which a build of the scroller
  // alone left where they were (WPT's css-overflow/scroll-markers
  // scroll-buttons-dynamic-create-remove and
  // scroll-marker-group-scroll-container-change-002)
  const { el: node } = await renderScrolled(
    '<style>#c{overflow:hidden;height:40px}' +
      '.on::scroll-button(right){content:"r"}' +
      '#c::scroll-marker-group{display:block}' +
      '#i::scroll-marker{content:"";display:block;height:10px}</style>' +
      '<section id="p"><p>before</p><div id="c"><div id="i">a</div></div>' +
      '<p>after</p></section>',
    300,
  );
  const c = findById(node.document, 'c')!;
  const beside = () => {
    const found: string[] = [];
    const walk = (box: Box): void => {
      if (box.pseudo) found.push(box.pseudo);
      box.children.forEach(walk);
    };
    walk(boxOf(node, 'p') as unknown as Box);
    return found.join(' ');
  };
  const set = async (attributeName: string, value: string) => {
    const oldValue = c.attribs[attributeName] ?? null;
    c.attribs[attributeName] = value;
    await act(async () =>
      node.touchDocument([
        { type: 'attributes', target: c, attributeName, oldValue },
      ]),
    );
  };
  assert.equal(beside(), '');
  await set('class', 'on');
  assert.equal(beside(), 'scroll-button');
  await set('class', '');
  assert.equal(beside(), '', 'the button goes with its class');
  await set('style', 'scroll-marker-group:after');
  assert.equal(beside(), 'scroll-marker-group scroll-marker');
  await set('style', 'scroll-marker-group:after;overflow:visible');
  assert.equal(beside(), '', 'the group with the scroll container');
});

test('a click on an enabled ::scroll-button() scrolls its element a page its way, and on a disabled one does nothing', async () => {
  // CSS Overflow 5, 4: a page, 85% of the scrollport, as in Chrome
  const { el: node } = await renderScrolled(
    CAROUSEL.replace(
      '</style>',
      '#c::scroll-button(*){content:"";display:block;width:10px;height:10px}</style>',
    ),
    300,
    400,
    { animate: false },
  );
  await settle();
  // block-start, inline-start, inline-end, block-end: inline-start is
  // disabled at the start, then inline-end, then back
  await clickPseudo(node, 'scroll-button', 1);
  assert.equal(scrolledAcross(node), 0);
  await clickPseudo(node, 'scroll-button', 2);
  assert.equal(scrolledAcross(node), 85);
  await clickPseudo(node, 'scroll-button', 1);
  assert.equal(scrolledAcross(node), 0);
});

test("a ::scroll-marker holds what its content says, counted over its group, in a link's colour, and a slide placed from outside the scroller has none", async () => {
  const { el: node } = await renderScrolled(
    '<style>body{margin:0}#c{overflow:hidden;height:40px;scroll-marker-group:before}' +
      '#c::scroll-marker-group{display:block;height:20px}' +
      '#c>*::scroll-marker{content:counter(n) attr(data-t);counter-increment:n}' +
      '#out{position:absolute}</style>' +
      '<div id="c"><p data-t="a"></p><p data-t="b"></p><p id="out" data-t="c"></p>' +
      '<p data-t="d"></p></div><a id="l" href="#">l</a>',
    300,
  );
  const tree = (node as unknown as { _tree: { root: Box; text: string } })
    ._tree;
  const texts: string[] = [];
  let colour = '';
  const walk = (box: Box): void => {
    if (box.pseudo === 'scroll-marker') {
      texts.push(box.children.map((c) => c.text).join(''));
      colour = box.style.color;
    }
    for (const child of box.children) walk(child);
  };
  walk(tree.root);
  assert.deepEqual(texts, ['1a', '2b', '3d']);
  const styles = (node as unknown as { _tree: BoxTree })._tree.styles;
  const link = styles.get(findById(node.document, 'l')!)!.style;
  assert.equal(colour, link.color);
});

test('a ::scroll-marker-group in the flow takes no room for its markers, and one out of it is as large as they are', async () => {
  for (const [position, height] of [
    ['static', 0],
    ['absolute', 20],
  ] as const) {
    const { el: node } = await renderScrolled(
      '<style>#c{overflow:hidden;height:40px;scroll-marker-group:before}' +
        `#c::scroll-marker-group{contain:none;position:${position}}` +
        '#c>p::scroll-marker{content:"";display:block;height:20px}</style>' +
        '<div id="c"><p></p></div>',
      300,
    );
    const { root } = (node as unknown as { _tree: BoxTree })._tree;
    const groups: number[] = [];
    const walk = (box: Box): void => {
      if (box.pseudo === 'scroll-marker-group') groups.push(box.height);
      for (const child of box.children) walk(child);
    };
    walk(root);
    assert.deepEqual(groups, [height], position);
  }
});

test('a press on the marker of a slide the scroller cannot bring to its start lights it all the same, until it is scrolled elsewhere', async () => {
  // CSS Overflow 5, 3.1.6, the current scroll target: three slides a fifth
  // of the scroller wide at its end, which one scroll reaches together
  const { el: node } = await renderScrolled(
    CAROUSEL.replace(
      '</style>',
      '#c>div{flex:0 0 40px!important}#c{width:100px!important}</style>',
    ),
    300,
    400,
    { animate: false },
  );
  await settle();
  const active = () =>
    markerColours(node)
      .map((c) => (c === '#0000ff' ? 1 : 0))
      .join('');
  await clickPseudo(node, 'scroll-marker', 1);
  assert.equal(active(), '010');
  await clickPseudo(node, 'scroll-marker', 2);
  assert.equal(active(), '001');
  await act(() => {
    node.scrollElementTo(findById(node.document, 'c')!, { x: 0 });
  });
  await settle();
  assert.equal(active(), '100');
});
