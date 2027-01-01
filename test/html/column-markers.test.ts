// `::column::scroll-marker` (CSS Overflow 5, 5.1): a marker for each column a
// multicol container's layout comes to, which no build knows before it.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { act, cleanup } from 'react-x11/test';
import type { Element, HtmlViewNode } from '../../src/html/index.js';
import { findById, metric, renderScrolled } from './harness.js';
import type { LaidBox } from './harness.js';
import { workOf } from './work.js';

afterEach(cleanup);

const CSS =
  'body{margin:0;font-size:10px;line-height:20px}' +
  '#c{overflow:hidden;columns:3;column-fill:auto;gap:0;width:300px;' +
  'height:100px;scroll-marker-group:before}' +
  '#c::scroll-marker-group{display:flex;height:20px}' +
  '#c::column::scroll-marker{content:"";display:block;width:20px;height:20px;' +
  'background-color:rgb(255,0,0)}' +
  '#c::column::scroll-marker:target-current{background-color:rgb(0,128,0)}';

const page = (css: string, height: number, inner = '') =>
  `<style>${css}</style><div id="c">${inner}` +
  `<div id="tall" style="height:${height}px"></div></div><p id="after">x</p>`;

type Marker = LaidBox & { style: { backgroundColor: string | null } };

/** The marker boxes, in their group's order. */
function markers(el: HtmlViewNode): Marker[] {
  const found: Marker[] = [];
  const walk = (box: LaidBox): void => {
    if (box.pseudo === 'scroll-marker') found.push(box as Marker);
    for (const child of box.children) walk(child);
  };
  walk((el as unknown as { _tree: { root: LaidBox } })._tree.root);
  return found;
}

/** Which of the markers are drawn as the active one. */
const active = (el: HtmlViewNode): number[] =>
  markers(el).flatMap((m, i) =>
    m.style.backgroundColor === '#008000' ? [i] : [],
  );

const scrollLeft = (el: HtmlViewNode): number =>
  el.scrollStateOf(findById(el.document, 'c')!)!.x;

function resize(el: HtmlViewNode, id: string, height: number): void {
  const target = findById(el.document, id) as Element;
  target.attribs.style = `height:${height}px`;
  el.touchDocument([{ type: 'attributes', target, attributeName: 'style' }]);
}

test('a multicol scroll container has a ::column::scroll-marker for each column, as many as its layout comes to', async () => {
  const { el } = await renderScrolled(page(CSS, 450), 400, 400);
  await act();
  assert.strictEqual(markers(el).length, 5, 'five columns of 100');
  assert.deepStrictEqual(
    markers(el).map((m) => m.x),
    [0, 20, 40, 60, 80],
  );
  await act(() => resize(el, 'tall', 750));
  assert.strictEqual(markers(el).length, 8, 'and more as it grows');
  await act(() => resize(el, 'tall', 150));
  assert.strictEqual(markers(el).length, 2, 'and fewer');
});

test("a click on a ::column::scroll-marker scrolls to its column, whose marker is the active one, and Tab goes on from the column's first stop", async () => {
  const { el } = await renderScrolled(
    page(
      CSS,
      750,
      '<div style="height:200px"></div><a id="in" href="#x">x</a>',
    ),
    400,
    400,
  );
  await act();
  assert.deepStrictEqual(active(el), [0]);
  const press = (i: number) =>
    act(() => {
      const m = markers(el)[i];
      el.activateScrollControlAt(el.abs.x + m.x + 5, el.abs.y + m.y + 5);
    });
  await press(2);
  await act();
  assert.strictEqual(scrollLeft(el), 200);
  assert.deepStrictEqual(active(el), [2]);
  assert.deepStrictEqual(
    (el.startingPoint as unknown as { next: Element }).next,
    findById(el.document, 'in'),
  );
  // the last columns cannot come to the start, and light all the same
  await press(8);
  await act();
  assert.strictEqual(scrollLeft(el), 700);
  assert.deepStrictEqual(active(el), [8]);
});

test('an element scrolled into view lights the marker of the column it is in', async () => {
  const { el } = await renderScrolled(
    page(CSS, 250, '<div style="height:320px"></div><b id="b">x</b>'),
    400,
    400,
  );
  await act();
  await act(() => {
    el.scrollElementTo(
      findById(el.document, 'c')!,
      { x: 300, y: 0 },
      false,
      findById(el.document, 'b'),
    );
  });
  await act();
  assert.deepStrictEqual(active(el), [3]);
});

test('columns that the room their own markers take changes settle, and nothing goes on once they have', async () => {
  // an in-flow group has size containment, so nothing it holds moves the
  // scroller; one out of the flow has not, and is measured here: each marker
  // is 20 tall, more of them a shorter scroller, which has more columns
  const css = CSS.replace(
    'height:100px;',
    'position:absolute;top:0;height:calc(300px - anchor-size(--g height));',
  ).replace(
    'display:flex;height:20px',
    'position:absolute;left:320px;anchor-name:--g',
  );
  const source = page(css, 500);
  const { el, result } = await renderScrolled(source, 400, 400);
  await act();
  console.log(
    markers(el).map((m) => [m.x, m.y]),
    el.scrollStateOf(findById(el.document, 'c')!),
  );
  assert.ok(markers(el).length > 1);
  assert.strictEqual(
    el.scrollStateOf(findById(el.document, 'c')!)!.clientHeight,
    300 - 20 * markers(el).length,
  );
  const still = await workOf(el, result.app, () => act());
  assert.deepStrictEqual(
    [still.boxes, still.laid, still.paints],
    [0, 0, 0],
    'nothing goes on',
  );
  const grown = await workOf(el, result.app, () =>
    act(() => resize(el, 'tall', 900)),
  );
  // two layouts before they agree: four columns of 260, then five of 200
  assert.strictEqual(markers(el).length, 5);
  const state = el.scrollStateOf(findById(el.document, 'c')!)!;
  assert.deepStrictEqual([state.clientHeight, state.width], [200, 500]);
  // some fifteen boxes here, so each build is counted in that
  assert.ok(grown.boxes < 60, `${grown.boxes} boxes built`);
});

test("a ::scroll-marker-group is moved by its offsets, and a multicol scroll container reaches as far as its last column's width", async () => {
  const { el } = await renderScrolled(
    page(
      CSS +
        '#c::scroll-marker-group{position:relative;left:30px}#tall{width:10px}',
      450,
    ),
    400,
    400,
  );
  await act();
  assert.strictEqual(markers(el)[0].x, 30);
  assert.strictEqual(
    el.scrollStateOf(findById(el.document, 'c')!)!.width,
    500,
    'five columns, though what is in them is 10 wide',
  );
});

metric(
  'work budget: a multicol carousel with no ::column rule is laid out once as its columns change, and builds no box',
  async (t) => {
    const plain = CSS.replaceAll(
      '::column::scroll-marker',
      '>div::scroll-marker',
    );
    const { el, result } = await renderScrolled(page(plain, 450), 400, 400);
    await act();
    const work = await workOf(el, result.app, () =>
      act(() => resize(el, 'tall', 750)),
    );
    t.diagnostic(JSON.stringify(work));
    assert.strictEqual(markers(el).length, 1);
    assert.strictEqual(work.boxes, 0, 'no box is built');
    assert.ok(work.laid <= 2, `${work.laid} boxes laid out`);
    assert.ok(work.styles <= 1, `${work.styles} styled`);
  },
);
