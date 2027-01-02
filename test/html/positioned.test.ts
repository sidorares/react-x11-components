// <Html> — positioned boxes, stacking and translation.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import {
  act,
  cleanup,
  expectPixel,
  pixelAt,
  renderX11,
  screen,
} from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import { Html, useHtmlHandle } from '../../src/index.js';
import {
  appendChild,
  createHtmlElement as createElement,
  createText,
  removeNode,
} from '../../src/html/index.js';
import type { HtmlChange } from '../../src/html/dom.js';
import { setModal } from '../../src/html/dom.js';
import { parseColor } from '../../src/html/css/values.js';
import { CLAMPED } from '../../src/html/layout/boxes.js';
import { scrollBarsOf, thumbRect } from '../../src/html/layout/scroll.js';
import { onPage } from '../../src/html/layout/writing.js';
import type { Box, BoxTree } from '../../src/html/layout/boxes.js';
import { layered, layersWalked, stackingOf } from '../../src/html/paint.js';
import {
  blocksKept,
  boxLayoutsMade,
  containsOutOfFlow,
} from '../../src/html/layout/block.js';
import {
  areaTracks,
  parsePositionArea,
  parseTryFallbacks,
} from '../../src/html/css/anchor.js';
import type { WritingAxes } from '../../src/html/css/anchor.js';
import {
  anchoredHolds,
  parseContainerPrelude,
} from '../../src/html/css/containers.js';
import {
  FONTS,
  boxOf,
  bytesApart,
  clipsAround,
  fillsOf,
  findById,
  h,
  linesOf,
  metric,
  pathsOf,
  pixelsIn,
  pointIn,
  rebuilt,
  render,
  render2x,
  paneOf,
  renderScrolled,
  snapshot,
  treeLines,
  treeOf,
  view,
  windingAt,
} from './harness.js';
import type { LaidBox, PaintOp } from './harness.js';
import type { HtmlViewNode } from '../../src/html/node.js';
import { scrollStateOf } from '../../src/html/layout/scroll.js';

afterEach(cleanup);

metric(
  'a negative z-index is painted under the flow of its stacking context',
  async () => {
    // CSS 2.1 Appendix E: over the context's background, under all else in
    // it; a parent that is no stacking context does not hold it
    const { node } = await render(
      '<div style="background:#0000ff;height:20px">' +
        '<div style="position:absolute;z-index:-1;width:10px;height:10px;' +
        'background:#ff0000"></div></div>' +
        '<div style="position:relative;z-index:0;background:#00ffff">' +
        '<div style="position:absolute;z-index:-1;width:10px;height:10px;' +
        'background:#ff00ff"></div><div style="height:20px;' +
        'background:#00ff00"></div></div>',
    );
    const order = (await fillsOf(view(node))).map((f) => f.style);
    const at = (color: string) => order.indexOf(parseColor(color));
    assert.ok(
      at('#ff0000') < at('#0000ff'),
      'under a parent that is no context',
    );
    assert.ok(
      at('#00ffff') < at('#ff00ff') && at('#ff00ff') < at('#00ff00'),
      "over its context's background, under its flow",
    );
  },
);

metric(
  'an absolute box between two offsets shares what is left with its auto margins, or fills it',
  async () => {
    // CSS 2.1 10.3.7 and 10.6.4
    const { node } = await render(
      '<div id="c" style="position:relative;width:300px;height:100px">' +
        '<div id="a" style="position:absolute;left:0;right:0;width:100px;' +
        'height:10px;margin:0 auto"></div>' +
        '<div id="b" style="position:absolute;top:10px;bottom:20px;' +
        'left:0;width:10px"></div>' +
        '<div id="m" style="position:absolute;top:0;bottom:0;height:20px;' +
        'left:0;width:10px;margin:auto 0"></div></div>',
    );
    const el = view(node);
    const [c, a, b, m] = ['c', 'a', 'b', 'm'].map((id) => boxOf(el, id));
    assert.strictEqual(a.x - c.x, 100, 'centred between left and right');
    assert.strictEqual(b.height, 70, 'as tall as top and bottom leave it');
    assert.strictEqual(m.y - c.y, 40, 'centred between top and bottom');
  },
);

metric(
  'an absolute box with auto offsets is where the flow put it',
  async () => {
    // CSS 2.1 10.3.7 and 10.6.4: with neither `left` nor `right`, and neither
    // `top` nor `bottom`, the box takes its static position — where it would
    // have been in the flow — not its containing block's corner
    const { node } = await render(
      '<div id="c" style="padding:10px;margin:0 20px">' +
        '<p id="p" style="margin:0;height:30px">x</p>' +
        '<div id="a" style="position:absolute;width:5px;height:5px"></div>' +
        '<div id="b" style="position:absolute;top:0;width:5px;height:5px">' +
        '</div></div>',
    );
    const el = view(node);
    const [c, p, a, b] = ['c', 'p', 'a', 'b'].map((id) => boxOf(el, id));
    assert.deepStrictEqual([a.x, a.y], [c.x + 10, p.y + p.height]);
    assert.strictEqual(b.x, c.x + 10, 'one axis at a time');
    assert.strictEqual(b.y, 0);
  },
);

metric(
  'an absolute box after text is under its line, or after it on the line',
  async () => {
    // The static position among a paragraph's text (CSS 2.1 10.3.7,
    // 10.6.4): a block-level box would have broken the line, so it goes
    // under it, and an inline-level one goes where the text left the pen.
    // Both went at the paragraph's top, over its text. The second is in a
    // padded span, whose paragraph is laid out another way.
    const { node } = await render(
      '<style>body{margin:0} div{line-height:20px}</style>' +
        '<div id="p">Some text<div id="a" style="position:absolute;' +
        'width:5px;height:5px"></div></div>' +
        '<div id="q">Some <span style="padding-left:4px">text<span id="b" ' +
        'style="position:absolute;width:5px;height:5px"></span></span></div>',
    );
    const el = view(node);
    const [p, a, q, b] = ['p', 'a', 'q', 'b'].map((id) => boxOf(el, id));
    assert.deepStrictEqual([a.x, a.y], [p.x, p.y + 20], 'under the line');
    const [line] = linesOf(el, 'q');
    assert.strictEqual(b.y, q.y, 'on the line');
    const end = line.x + line.width;
    assert.ok(Math.abs(b.x - end) < 1, `after the text: ${b.x}, ${end}`);
  },
);

test('an absolute box that was inline-level ends where its line left the pen in a right-to-left paragraph', async () => {
  // CSS 2.1 10.3.7: with `direction: rtl` the static position sets
  // `right`, where the box would have stood in the flow — a neutral of the
  // bidi algorithm, which takes the paragraph's direction (UBA N1, N2): at
  // the end of what its line holds, past the left end of that content,
  // and before what follows it on the line. It ended at the line's right
  // end, over the content before it.
  const ib = (w: number) =>
    `<span style="display:inline-block;width:${w}px;height:10px"></span>`;
  const abs = (id: string) =>
    `<span id="${id}" style="position:absolute;width:5px;height:5px"></span>`;
  const { node } = await render(
    '<style>body{margin:0} div{direction:rtl;width:100px;line-height:20px}</style>' +
      `<div id="p">${ib(24)}${abs('end')}</div>` +
      `<div id="q">${ib(24)}${abs('between')}${ib(10)}</div>`,
  );
  const el = view(node);
  const at = (id: string, block: string) => {
    const b = boxOf(el, id);
    const p = boxOf(el, block);
    return [b.x - p.x + b.width, b.y - p.y];
  };
  assert.deepStrictEqual(
    at('end', 'p'),
    [76, 0],
    'left of what the line holds',
  );
  assert.deepStrictEqual(at('between', 'q'), [76, 0], 'before what follows it');
});

test("an absolute box that was inline-level with nothing before it starts past the first line's text-indent", async () => {
  // where it would have stood in the flow: on the first line, which
  // starts past its indent, with or without text after it, and not on a
  // line after a forced break, nor where it was block-level (WPT's
  // text-indent-with-absolute-pos-child)
  const abs = (id: string, display = 'inline') =>
    `<div id="${id}" style="display:${display};position:absolute;width:5px;height:5px"></div>`;
  const { node } = await render(
    '<style>body{margin:0} div.c{width:100px;text-indent:20px;line-height:10px}' +
      '.r{direction:rtl}</style>' +
      `<div class="c" id="a">${abs('alone')}</div>` +
      `<div class="c" id="b">${abs('before')}x</div>` +
      `<div class="c" id="c">x<br>${abs('broken')}</div>` +
      `<div class="c" id="d">${abs('block', 'block')}</div>` +
      `<div class="c r" id="e">${abs('rtl')}</div>`,
  );
  const el = view(node);
  const x = (id: string, block: string) => boxOf(el, id).x - boxOf(el, block).x;
  assert.strictEqual(x('alone', 'a'), 20, 'alone');
  assert.strictEqual(x('before', 'b'), 20, 'with text after it');
  assert.strictEqual(x('broken', 'c'), 0, 'after a forced break');
  assert.strictEqual(x('block', 'd'), 0, 'block-level');
  const rtl = boxOf(el, 'rtl');
  assert.strictEqual(rtl.x + rtl.width - boxOf(el, 'e').x, 80, 'right to left');
});

metric(
  'an absolute box that was inline-level is on a line of its own among blocks',
  async () => {
    // Among block siblings, a box that was `display: inline` before it was
    // positioned would have been in a line of its own: beside the floats
    // there, where the line's alignment and direction put it (CSS 2.1
    // 10.3.7, as browsers place it). It went at the block's start, under
    // the float, as a block-level one does.
    const row = (dir: string, align: string, side: string, id: string) =>
      `<div id="${id}c" style="position:relative;width:100px;direction:${dir};` +
      `text-align:${align}"><div style="height:10px"></div>` +
      `<div style="float:${side};width:40px;height:10px"></div>` +
      `<div id="${id}" style="display:inline;position:absolute;` +
      'width:10px;height:10px"></div></div>';
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        row('ltr', 'left', 'left', 'a') +
        row('ltr', 'center', 'left', 'b') +
        row('rtl', 'start', 'right', 'c') +
        row('ltr', 'right', 'right', 'd') +
        '<div id="ec" style="position:relative;width:100px"><div style="float:left;' +
        'width:40px;height:10px"></div><div id="e" style="position:absolute;' +
        'width:10px;height:10px"></div></div>',
    );
    const el = view(node);
    const x = (id: string) => boxOf(el, id).x - boxOf(el, `${id}c`).x;
    assert.strictEqual(x('a'), 40, 'after a left float');
    assert.strictEqual(x('b'), 70, 'from the middle of the room');
    // right to left, the box's right edge is at the point
    assert.strictEqual(x('c'), 50, 'before a right float, from the right');
    assert.strictEqual(x('d'), 60, 'the end of the room');
    assert.strictEqual(x('e'), 0, 'a block-level one at the start');
    assert.strictEqual(boxOf(el, 'a').y - boxOf(el, 'ac').y, 10, 'under');
  },
);

metric(
  "an inline box's border before an absolute box is its line's content",
  async () => {
    // CSS 2.1 9.4.2: a line with nothing on it but white space is no line,
    // and one with an inline box's margin or border on it is one, even
    // where the two add up to no width; a block-level absolute box after
    // the first goes at its top, and after the second under it
    const { node } = await render(
      '<style>body{margin:0} div{line-height:20px}</style>' +
        '<div id="p"><span> <div id="a" style="position:absolute;' +
        'width:5px;height:5px"></div></span></div>' +
        '<div id="q"><span style="border-left:10px solid;margin-left:-10px">' +
        '<div id="b" style="position:absolute;width:5px;height:5px"></div>' +
        '</span></div>',
    );
    const el = view(node);
    const [p, a, q, b] = ['p', 'a', 'q', 'b'].map((id) => boxOf(el, id));
    assert.strictEqual(a.y, p.y, 'at the top');
    assert.strictEqual(b.y, q.y + 20, 'under the line');
  },
);

metric(
  'an absolute box in a positioned inline box is placed against it',
  async () => {
    // CSS 2.1 10.1, item 4: a `position: relative` inline box is the
    // containing block of what is absolute in it, from the padding edge its
    // first fragment starts at. Read as a box that lays itself out, it was
    // a rectangle of no size at the page's corner, and a tooltip under its
    // link came up there.
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<p id="p" style="margin:0 0 0 30px;line-height:20px">Hover ' +
        '<a id="l" style="position:relative;padding-left:4px">here<span ' +
        'id="t" style="position:absolute;left:0;top:100%;width:10px;' +
        'height:10px"></span></a></p>',
    );
    const el = view(node);
    const [p, t] = ['p', 't'].map((id) => boxOf(el, id));
    const [line] = linesOf(el, 'p');
    // the link's, the one inline box on the line
    const start = line.edges!.find((e) => e.side === 'start')!;
    assert.strictEqual(t.x, start.x, "at the link's padding edge");
    assert.ok(t.x > p.x, 'not at the corner');
    assert.ok(t.y > p.y && t.y <= p.y + 20, `under its text: ${t.y}`);
  },
);

metric(
  'a positioned inline box with nothing in it is as high as a fragment on a line, and of no size on none',
  async () => {
    // Chrome 156 has each box here as high as the text beside it, whatever
    // the line and the font, and one on no line 0 tall. It stood at the top
    // of its line, as tall as its font, on a line or not.
    const { node } = await render(
      '<!doctype html><style>' +
        'body { margin: 0; font: 16px/20px serif }' +
        '.r { position: relative }' +
        '.t { position: absolute; left: 0; top: 0; width: 10px; height: 100% }' +
        '.big { font-size: 32px }' +
        '</style>' +
        '<div>text <span class="r"><i class="t" id="t1"></i></span><span id="e1">x</span></div>' +
        '<div><span class="r"><i class="t" id="t2"></i></span><span id="e2">x</span></div>' +
        '<div><span class="r big"><i class="t" id="t3"></i></span><span class="big" id="e3">x</span></div>' +
        '<div>one<br /><span class="r"><i class="t" id="t4"></i></span><span id="e4">x</span></div>' +
        '<div><span class="r"><i class="t" id="none"></i></span></div>',
    );
    const el = view(node);
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    for (const n of [1, 2, 3, 4]) {
      const [t, text] = [rect(`t${n}`), rect(`e${n}`)];
      assert.strictEqual(t.y, text.y, `${n}: the top of the fragment`);
      assert.strictEqual(t.height, text.height, `${n}: its height`);
    }
    assert.strictEqual(rect('none').height, 0);
  },
);

metric(
  "an inline box across two lines of a vertical-lr block holds what is positioned in it from its first line's start side to its last's end, as in vertical-rl",
  async () => {
    // CSS 2.1 10.1, item 4, and WPT's css-position/
    // position-absolute-in-inline-vertical-lr: the block's lines go left to
    // right, and the box was a line of nothing between the two
    const block = (mode: string, side: string) =>
      `<div style="writing-mode:${mode};position:relative;width:200px;` +
      'height:200px;font:16px/20px serif">a<br>b <span id="' +
      `${side}-s" style="position:relative">c<i id="${side}-a" ` +
      'style="position:absolute;inset:0"></i><i id="' +
      `${side}-first" style="position:absolute;width:3px;height:3px;` +
      'inset-block-start:0;inset-inline-start:0"></i><br>d e</span></div>';
    const { node } = await render(
      `<!doctype html><style>body{margin:0}</style>${block('vertical-lr', 'lr')}${block('vertical-rl', 'rl')}`,
    );
    const el = view(node);
    const find = (id: string) => findById(el.document, id)!;
    for (const side of ['lr', 'rl']) {
      const [first, last] = el.elementRects(find(`${side}-s`))!;
      const all = el.elementRect(find(`${side}-a`))!;
      const start = side === 'lr' ? first : last;
      const end = side === 'lr' ? last : first;
      assert.strictEqual(all.x, start.x, `${side}: its left`);
      assert.strictEqual(
        all.x + all.width,
        end.x + end.width,
        `${side}: right`,
      );
      assert.strictEqual(all.y, first.y, `${side}: where its first starts`);
      const at = el.elementRect(find(`${side}-first`))!;
      assert.strictEqual(
        side === 'lr' ? at.x : at.x + at.width,
        side === 'lr' ? first.x : first.x + first.width,
        `${side}: at its first line's start side`,
      );
    }
  },
);

metric('a relative box after an absolute one is painted over it', async () => {
  // both are positioned, and CSS paints positioned boxes in document order
  // after the flow (CSS 2.1 Appendix E); the relative one was painted with
  // the flow, under the absolute one
  const { node } = await render(
    '<div style="position:absolute;width:30px;height:30px;' +
      'background:#ff0000"></div>' +
      '<div style="position:relative;width:30px;height:30px;' +
      'background:#00ff00"></div><div style="height:10px;' +
      'background:#0000ff"></div>',
  );
  const fills = await fillsOf(view(node));
  const order = (color: string) =>
    fills.findIndex((f) => f.style === parseColor(color));
  assert.ok(order('#0000ff') < order('#ff0000'), 'the flow first');
  assert.ok(order('#ff0000') < order('#00ff00'), 'then in document order');
});

metric(
  'a positioned box in a box painted whole is painted with the others',
  async () => {
    // CSS 2.1 Appendix E: a stacking context paints every positioned box
    // in it after its flow, in document order, then by `z-index`, whatever
    // box it is in. One in an `overflow: hidden` box was painted with that
    // box, among the flow, and so under a positioned box before it; and a
    // menu with a `z-index` in a positioned header went under positioned
    // content after the header.
    const { node } = await render(
      '<div style="position:absolute;width:30px;height:30px;' +
        'background:#ff0000"></div>' +
        '<div style="overflow:hidden;width:30px;height:30px">' +
        '<div style="position:absolute;width:30px;height:30px;' +
        'background:#00ff00"></div></div>' +
        '<div style="position:relative;height:20px">' +
        '<div style="position:absolute;z-index:1;top:10px;width:30px;' +
        'height:40px;background:#0000ff"></div></div>' +
        '<div style="position:relative;height:40px;background:#ffff00"></div>',
    );
    const fills = await fillsOf(view(node));
    const order = (color: string) =>
      fills.findIndex((f) => f.style === parseColor(color));
    assert.ok(order('#ff0000') < order('#00ff00'), 'in document order');
    assert.ok(order('#ffff00') < order('#0000ff'), 'the z-index over it');
  },
);

/** A document in a box of a width, and what moves the width. */
async function atWidths(source: string, width = 400) {
  const doc = (at: number) =>
    h(
      'box',
      { style: { width: at, height: 600, flexDirection: 'column' } },
      h(Html, { source, partial: false, 'data-testname': 'doc' }),
    );
  const result = await renderX11(doc(width), {
    width: 500,
    height: 640,
    fonts: FONTS!,
  });
  await act();
  const el = view(screen.getByTestName('doc') as DrawnNode);
  return {
    el,
    tree: () => (el as unknown as { _tree: BoxTree })._tree,
    resize: async (at: number) => {
      await act(() => result.rerender(doc(at)));
      await act();
    },
    /** Tell the document a change, and let what it asks for run. */
    touch: async (changes: Parameters<typeof el.touchDocument>[0]) => {
      el.touchDocument(changes);
      await act();
    },
  };
}

/** Whether what a kept order says is what a whole build works out. */
async function layersAsWhole(
  el: ReturnType<typeof view>,
  tree: () => BoxTree,
  what: string,
): Promise<void> {
  const lines = () =>
    treeLines(tree()).filter((l) => /^(layers of|top layer)/.test(l));
  const kept = lines();
  (el as unknown as { _invalidate(stale: number): void })._invalidate(2);
  await act();
  assert.deepStrictEqual(kept, lines(), what);
}

const STACKED_ROWS =
  '<style>body{margin:0}.r{position:relative;height:20px}' +
  '.b{position:absolute;z-index:-1;inset:0}.t{position:absolute;right:0}' +
  '.o{opacity:.5}.n{position:relative;top:1px}</style>' +
  Array.from(
    { length: 40 },
    (_, i) =>
      `<div class="r"><div class="b"></div><span class="t">row ${i}</span>` +
      `<div class="o"><div class="r"></div></div>` +
      `<p>words <span class="n">moved</span> and more</p></div>`,
  ).join('');

metric(
  'a layout at another width walks none of the layers the first one worked out',
  async () => {
    // Nothing a width moves is in them: styles and the shape of the tree. A
    // mail page's two walks took 12,000 boxes at each of a drag's layouts.
    const { el, tree, resize } = await atWidths(STACKED_ROWS);
    const before = layersWalked();
    for (const width of [380, 300, 340, 400]) await resize(width);
    assert.strictEqual(layersWalked() - before, 0, 'boxes walked');
    await layersAsWhole(el, tree, 'after the widths');
  },
);

metric(
  'what an inline box that is a layer has on its lines follows the lines a layout makes',
  async () => {
    // The one part of the order a layout makes new: `LINES_APART` is by a
    // block's lines, so a layer is left with none of them, and its text
    // goes to the block.
    const { el, tree, resize } = await atWidths(
      '<style>body{margin:0}.n{position:relative;top:1px}</style>' +
        '<p>some words before <span class="n" id="n">moved a little ' +
        'and running on past the edge of a narrow box</span> and after</p>',
    );
    const inline = () => {
      const stack = [tree().root];
      while (stack.length) {
        const box = stack.pop()!;
        if (box.el?.attribs.id === 'n') return box;
        stack.push(...box.children);
      }
      throw new Error('no box');
    };
    const before = layersWalked();
    for (const width of [160, 90, 400]) {
      await resize(width);
      assert.ok(stackingOf(inline()).lines > 0, `at ${width}`);
    }
    assert.strictEqual(layersWalked() - before, 0, 'boxes walked');
    await layersAsWhole(el, tree, 'after the widths');
  },
);

metric(
  'a build of subtrees that touches no layer leaves the order of them as it was',
  async () => {
    const { el, tree, touch } = await atWidths(
      `${STACKED_ROWS}<div id="p"><p>a paragraph</p></div>`,
    );
    const p = findById(el.document, 'p')!;
    const added = createElement('p', {});
    appendChild(p, added);
    const was = tree();
    const before = layersWalked();
    await touch([
      { type: 'childList', target: p, addedNodes: [added], removedNodes: [] },
    ]);
    assert.ok(tree() !== was, 'no build');
    assert.strictEqual(layersWalked() - before, 0, 'boxes walked');
    await layersAsWhole(el, tree, 'after the build');
  },
);

metric(
  'a build of subtrees that puts a layer in a stacking context gathers that context',
  async () => {
    // A mail page's spinner is built again in its button at each step of a
    // drag: the button's layers are all there is to work out.
    const { el, tree, touch } = await atWidths(
      `${STACKED_ROWS}<div style="opacity:.5"><div id="c"><p>a</p></div></div>`,
    );
    const c = findById(el.document, 'c')!;
    const was = tree();
    const before = layersWalked();
    const added = createElement('div', {
      style: 'position:absolute;z-index:-1',
    });
    appendChild(c, added);
    await touch([
      { type: 'childList', target: c, addedNodes: [added], removedNodes: [] },
    ]);
    assert.ok(tree() !== was, 'no build');
    const walked = layersWalked() - before;
    assert.ok(walked > 0 && walked < 20, `${walked} boxes walked`);
    await layersAsWhole(el, tree, 'with the layer in');
    // and taking it out
    const also = tree();
    const taken = layersWalked();
    c.children.splice(c.children.indexOf(added), 1);
    await touch([
      { type: 'childList', target: c, addedNodes: [], removedNodes: [added] },
    ]);
    assert.ok(tree() !== also, 'no build');
    assert.ok(layersWalked() - taken < 20, 'boxes walked');
    await layersAsWhole(el, tree, 'with the layer out');
  },
);

metric(
  'a layout walks the layers where it moves what a clamp point or a cut hides of them',
  async () => {
    // The two things a layout decides that the order reads: a positioned
    // box past a clamp point is in no list, and it is past one at one width
    // and not at another. Kept, it would be painted past the point, or not
    // at all once the box had room.
    const { el, tree, resize } = await atWidths(
      '<style>body{margin:0}.l{line-clamp:2;position:relative}' +
        '.a{position:relative;height:6px}' +
        '.cut{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '.i{display:inline-block;position:relative;width:30px}</style>' +
        '<div class="l"><p>a line of words wraps</p>' +
        '<div class="a" id="a"></div></div>' +
        '<div class="cut">words <span class="i" id="i">x</span></div>',
      400,
    );
    for (const width of [40, 400, 60, 400]) {
      await resize(width);
      await layersAsWhole(el, tree, `at ${width}`);
    }
  },
);

metric(
  'a cut that hides what it hid at the last width walks none of the layers',
  async () => {
    // A mail page's row is cut at every width and hides the same icon, shown
    // for a moment each time as the line is cut again: that is no change.
    const { el, tree, resize } = await atWidths(
      '<style>body{margin:0}.a{position:relative;height:6px}' +
        '.cut{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '.i{display:inline-block;width:30px}</style><div class="a"></div>' +
        '<div class="cut">a run of words far wider than any of these ' +
        'widths, and on past the end of them <b class="i">x</b></div>',
      300,
    );
    const before = layersWalked();
    for (const width of [280, 240, 260]) await resize(width);
    assert.strictEqual(layersWalked() - before, 0, 'boxes walked');
    await layersAsWhole(el, tree, 'after the widths');
  },
);

metric(
  'a stacking context that is not positioned is painted and hit with the positioned boxes',
  async () => {
    // CSS 2.1 Appendix E, step 8, and CSS Color 4, 3.2: a box made a
    // stacking context by anything but a position is painted in the layer
    // of the positioned boxes with a `z-index` of 0, in the document's
    // order among them — a block, a float, a flex item and an inline-block
    // alike, as Chrome, Firefox and Safari paint and hit-test it. Painted
    // whole in its place instead, it went under the text of a block after
    // it that a negative margin drew up over it, and under a relative box
    // before it; and the hit test, which took it for a plain block of the
    // flow, found the box after it under the pointer where it was drawn.
    // Painted by its line, an inline-block went under the text after it.
    const doc = (makes: string) =>
      '<style>body{margin:0}section{height:60px}' +
      `.a{height:40px;background:#ff0000;${makes}}` +
      '.s{background:#00ff00}.r{position:relative;height:40px;' +
      'background:#0000ff}.f{display:flex}.f>div{flex:none;width:100px;' +
      'height:40px}</style>' +
      // the text of a block after it
      '<section><div class="a" id="a1"></div><div style="margin-top:-20px">' +
      '<span class="s" id="s1">xxxx</span></div></section>' +
      // a relative box before it
      '<section><div class="r" id="r2"></div>' +
      '<div class="a" id="a2" style="margin-top:-20px"></div></section>' +
      // a float, over the text beside it
      '<section><div class="a" id="a3" style="float:left;width:100px;' +
      'margin-right:-100px"></div><div><span class="s" id="s3">xxxx</span>' +
      '</div></section>' +
      // a flex item, over the one after it
      '<section class="f"><div class="a" id="a4" style="margin-right:-50px">' +
      '</div><div id="b4" style="background:#0000ff"></div></section>' +
      // an inline-block, over the text after it on its line
      '<section><span class="a" id="a5" style="display:inline-block;' +
      'vertical-align:top;width:100px;margin-right:-100px"></span>' +
      '<span class="s" id="s5">xxxx</span></section>' +
      // and over the text of a block after it
      '<section><div><span class="a" id="a6" style="display:inline-block;' +
      'vertical-align:top;width:100px"></span></div>' +
      '<div style="margin-top:-20px"><span class="s" id="s6">xxxx</span>' +
      '</div></section>';
    const points: [number, number, string, string][] = [
      [10, 30, 'a1', 's1'],
      [50, 90, 'a2', 'r2'],
      [10, 130, 'a3', 's3'],
      [75, 200, 'a4', 'b4'],
      [10, 250, 'a5', 's5'],
      [10, 330, 'a6', 's6'],
    ];
    for (const makes of [
      'opacity:.99',
      'contain:paint',
      'isolation:isolate',
      'clip-path:inset(0)',
      'mask-image:linear-gradient(#000,#000)',
      'transform:translateX(0)',
      '',
    ]) {
      const { node, result } = await render(doc(makes));
      const el = view(node);
      const { abs } = el as unknown as { abs: { x: number; y: number } };
      for (const [x, y, over, under] of points) {
        const want = makes ? over : under;
        const [r, g, b] = await pixelAt(result.ctx, abs.x + x, abs.y + y);
        assert.strictEqual(
          r > 200 && g < 100 && b < 100,
          want === over,
          `${makes || 'none'}: ${over} drawn at ${x},${y}: ${r},${g},${b}`,
        );
        assert.strictEqual(
          el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id,
          want,
          `${makes || 'none'}: under the pointer at ${x},${y}`,
        );
      }
    }
  },
);

metric(
  'a positioned inline-block is painted and hit with the positioned boxes',
  async () => {
    // CSS 2.1 Appendix E, step 8: a positioned box is painted after the
    // flow, by its stacking context, in `z-index` order and then the
    // document's — an inline-block as much as a block, as Chrome, Firefox
    // and Safari paint and hit-test it. Painted by its line, it went under
    // the text after it, under a relative box before it, and the hit test
    // found one set below its block's background over it.
    const { node, result } = await render(
      '<style>body{margin:0;font:20px/20px monospace}section{height:60px}' +
        '.a{display:inline-block;vertical-align:top;width:100px;' +
        'height:20px;position:relative;background:#ff0000}' +
        '.s{background:#00ff00;color:transparent}' +
        '.b{background:#0000ff;height:20px}</style>' +
        // the text after it on its line
        '<section><span class="a" id="a1" style="margin-right:-100px">' +
        '</span><span class="s" id="s1">xxxx</span></section>' +
        // a relative box before it
        '<section><div class="b" id="r2" style="position:relative"></div>' +
        '<div><span class="a" id="a2" style="margin-top:-10px"></span>' +
        '</div></section>' +
        // its block's background, which one set below the flow is under
        '<section><div class="b" id="b3" style="height:40px">' +
        '<span class="a" id="a3" style="z-index:-1"></span></div></section>' +
        // a z-index of 2, over a box after it with 1
        '<section><div><span class="a" id="a4" style="z-index:2;' +
        'height:40px"></span></div><div class="b" id="b4" style="' +
        'position:relative;z-index:1;margin-top:-20px"></div></section>' +
        // in a float, over the text beside the float
        '<section><div style="float:left;width:100px;margin-right:-100px">' +
        '<span class="a" id="a5"></span></div><div>' +
        '<span class="s" id="s5">xxxx</span></div></section>' +
        // in an inline box with a z-index, which paints it, over the text
        // after it there
        '<section><span style="position:relative;z-index:1">' +
        '<span class="a" id="a6" style="margin-right:-100px"></span>' +
        '<span class="s" id="s6">xxxx</span></span></section>',
    );
    const el = view(node);
    const { abs } = el as unknown as { abs: { x: number; y: number } };
    for (const [x, y, want] of [
      [10, 10, 'a1'],
      [10, 75, 'a2'],
      [10, 130, 'b3'],
      [10, 210, 'a4'],
      [10, 250, 'a5'],
      [10, 310, 'a6'],
    ] as const) {
      const [r, g, b] = await pixelAt(result.ctx, abs.x + x, abs.y + y);
      assert.strictEqual(
        r > 200 && g < 100 && b < 100,
        want.startsWith('a'),
        `drawn at ${x},${y}: ${r},${g},${b}`,
      );
      assert.strictEqual(
        el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id,
        want,
        `under the pointer at ${x},${y}`,
      );
    }
  },
);

metric(
  'a box painted with the positioned ones is hit among its stacking context’s, in their order',
  async () => {
    // What is under a point is what was painted there last, and a box
    // painted with the positioned ones is painted by its stacking context,
    // ordered by `z-index` and then the document, however deep it is in a
    // box that is no stacking context (`gatherLayers`) — each of these
    // found the other box, where paint drew this one over it. And a
    // stacking context's own box is under what it paints below its flow.
    const { node } = await render(
      // a whole document, whose root element is a box of its own
      '<html><head><style>html{height:400px}body{margin:0}' +
        'section{height:60px}' +
        '.r{position:relative;height:40px;background:#ff0000}' +
        '.q{position:relative;height:40px;width:60px;background:#ffff00}' +
        '.m{position:relative;height:40px;margin-top:-20px;' +
        'background:#0000ff}</style></head><body>' +
        // a z-index of 5 in a relative box with none, over a 3 after it
        '<section><div class="r"><div class="q" id="q1" style="z-index:5">' +
        '</div></div><div class="m" id="m1" style="z-index:3"></div>' +
        '</section>' +
        // and with none, under a relative box after it
        '<section><div class="r"><div class="q" id="q2"></div></div>' +
        '<div class="m" id="m2"></div></section>' +
        // a relative box in a float, over the text beside the float
        '<section><div style="float:left;width:100px;margin-right:-100px">' +
        '<div class="q" id="q3"></div></div><div>' +
        '<span style="background:#00ff00">xxxx</span></div></section>' +
        // in a translucent box: its box set below its flow over it, and
        // under the block in its flow
        '<section><div id="a4" style="opacity:.99;height:40px;' +
        'background:#ff0000"><div id="n4" style="position:relative;' +
        'z-index:-1;width:80px;height:40px;margin-bottom:-40px;' +
        'background:#00ff00"></div><div id="c4" style="width:40px;' +
        'height:20px;background:#0000ff"></div></div></section>' +
        // a float over the text of the float before it
        '<section><div style="float:left;width:100px;height:40px">' +
        '<span style="background:#00ff00">xxxx</span></div>' +
        '<div id="f5" style="float:left;width:100px;height:40px;' +
        'margin-left:-90px;background:#0000ff"></div></section>' +
        // below the body, a box set below the root's flow over the root
        '<div id="n6" style="position:absolute;top:320px;left:0;' +
        'z-index:-1;width:50px;height:30px;background:#00ff00"></div>' +
        '</body></html>',
    );
    const el = view(node);
    const { abs } = el as unknown as { abs: { x: number; y: number } };
    const at = (x: number, y: number) =>
      el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id;
    assert.strictEqual(at(30, 30), 'q1', 'its z-index is the page’s');
    assert.strictEqual(at(30, 90), 'm2', 'and the document’s order');
    assert.strictEqual(at(10, 130), 'q3', 'over the text');
    assert.strictEqual(at(60, 190), 'n4', 'over its stacking context');
    assert.strictEqual(at(20, 190), 'c4', 'under the flow');
    assert.strictEqual(at(20, 250), 'f5', 'the later float');
    assert.strictEqual(at(10, 330), 'n6', 'over the root element');
  },
);

metric(
  'the root element paints the boxes below its flow, over its own background',
  async () => {
    // CSS 2.1 Appendix E: the root element makes the root stacking
    // context, and a box with a negative `z-index` in it is painted over
    // its background and borders. It paints them itself (`hoistNegative`),
    // so it is painted whole and never as a plain block of the flow above
    // it, whose background and lines go with that flow's: taken for one,
    // the body set below the flow was never painted at all.
    const { node } = await render(
      '<html style="width:0;height:0;border:20px solid #ff0000">' +
        '<body style="border:20px solid #00ff00;margin:-20px;' +
        'position:relative;z-index:-1"></body></html>',
    );
    const fills = await fillsOf(view(node));
    const at = (color: string) =>
      fills.findIndex((f) => f.style === parseColor(color));
    assert.ok(at('#ff0000') >= 0, 'the root element’s border');
    assert.ok(at('#ff0000') < at('#00ff00'), 'and the body over it');
  },
);

metric(
  'a fixed box is a stacking context, and a box below its flow is not drawn over it',
  async () => {
    // CSS Positioned Layout 3: a fixed box is a stacking context with no
    // `z-index`, so a box in it set to `-1` goes over its background, not
    // behind the page. And a box set below the flow on a line, an
    // inline-block's canvas, is its stacking context's to draw there, and
    // was drawn by its line as well, over the box it was under.
    const { node } = await render(
      '<div style="position:fixed;left:0;top:0;width:30px;height:30px;' +
        'background:#ff0000"><div style="position:absolute;z-index:-1;' +
        'width:30px;height:30px;background:#00ff00"></div></div>' +
        '<div style="display:inline-block;width:40px;height:40px;' +
        'background:#0000ff"><canvas width="4" height="4" style="height:100%;' +
        'position:relative;z-index:-1;background:#ffff00"></canvas></div>',
    );
    const fills = await fillsOf(view(node));
    const at = (color: string) =>
      fills.findIndex((f) => f.style === parseColor(color));
    assert.ok(at('#ff0000') < at('#00ff00'), 'over the fixed box');
    const yellow = fills.filter((f) => f.style === parseColor('#ffff00'));
    assert.strictEqual(yellow.length, 1, 'drawn once');
    assert.ok(at('#ffff00') < at('#0000ff'), 'under the inline-block');
  },
);

metric(
  'isolation makes a stacking context, and a box below its flow goes over its background',
  async () => {
    // CSS Compositing 1, 3.2: `isolation: isolate` makes one, positioned or
    // not, so a box in it set to -1 is over its background and under its
    // text — bun.sh fills the inside of an outline button's frame so — where
    // it went behind the page and the button was its frame's colour
    // throughout. `auto` makes none.
    const { node } = await render(
      '<a style="position:relative;isolation:isolate;display:inline-block;' +
        'padding:4px;background:#ff0000">x<span style="position:absolute;' +
        'inset:2px;z-index:-1;background:#00ff00"></span></a>' +
        '<div style="isolation:isolate;height:20px;background:#0000ff">' +
        '<div style="position:absolute;z-index:-1;width:10px;height:10px;' +
        'background:#ffff00"></div></div>' +
        '<div style="isolation:auto;height:20px;background:#00ffff">' +
        '<div style="position:absolute;z-index:-1;width:10px;height:10px;' +
        'background:#ff00ff"></div></div>',
    );
    const ops: PaintOp[] = [];
    await fillsOf(view(node), ops);
    const at = (color: string) =>
      ops.findIndex((op) => op.op === 'fill' && op.style === parseColor(color));
    const text = ops.findIndex((op) => op.op === 'text');
    assert.ok(
      at('#ff0000') < at('#00ff00') && at('#00ff00') < text,
      'over the positioned box, under its text',
    );
    assert.ok(at('#0000ff') < at('#ffff00'), 'over the block in the flow');
    assert.ok(at('#ff00ff') < at('#00ffff'), 'auto: under the block');
  },
);

metric(
  'a positioned box its stacking context paints is clipped where it is',
  async () => {
    // painted after the flow, apart from the boxes around it, an absolute
    // box is still under the clip of a box its containing block is in, and
    // a relative one under every one it is in
    const { node } = await render(
      '<div id="o" style="position:relative;overflow:hidden;width:20px;' +
        'height:20px"><div style="position:absolute;left:10px;width:40px;' +
        'height:40px;background:#00ff00"></div></div>' +
        '<div id="p" style="overflow:hidden;width:20px;height:20px">' +
        '<div style="position:relative;left:10px;width:40px;height:40px;' +
        'background:#0000ff"></div></div>',
    );
    const el = view(node);
    const [o, p] = ['o', 'p'].map((id) => boxOf(el, id));
    const ops: PaintOp[] = [];
    await fillsOf(el, ops);
    const rect = (c: PaintOp) => c.op === 'clip' && [c.x, c.y, c.w, c.h];
    const [green] = clipsAround(ops, '#00ff00');
    assert.deepStrictEqual(green.map(rect), [
      [Math.round(o.x), Math.round(o.y), 20, 20],
    ]);
    const [blue] = clipsAround(ops, '#0000ff');
    assert.deepStrictEqual(blue.map(rect), [
      [Math.round(p.x), Math.round(p.y), 20, 20],
    ]);
  },
);

test('an absolute table between two insets is stretched where its alignment says stretch, and no shorter than its rows', async () => {
  // a table's automatic size is its content's (CSS Position 3, 4.1), but
  // `align-self: stretch` and `justify-self: stretch` fill what its insets
  // leave, as for any box; a table stretched shorter than its rows is as
  // tall as they are (WPT's css-align/abspos/table-align-self-stretch and
  // table-justify-self-stretch)
  const cell = (id: string, style: string, tall = 20) =>
    '<div style="position:relative;width:40px;height:40px">' +
    `<div id="${id}" style="position:absolute;inset:5px;display:table;${style}">` +
    `<div style="width:10px;height:${tall}px"></div></div></div>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      cell('normal', '') +
      cell('down', 'align-self:stretch') +
      cell('across', 'justify-self:stretch') +
      cell('rows', 'align-self:stretch', 60),
  );
  const el = view(node);
  const size = (id: string) => {
    const box = boxOf(el, id);
    return [box.width, box.height];
  };
  assert.deepStrictEqual(size('normal'), [10, 20], 'its content');
  assert.deepStrictEqual(size('down'), [10, 30], 'stretched down');
  assert.deepStrictEqual(size('across'), [30, 20], 'stretched across');
  assert.deepStrictEqual(size('rows'), [10, 60], 'no shorter than its rows');
});

test("an absolute box's stretch limits fill what its insets, or its static position, leave of its containing block", async () => {
  // CSS Sizing 4's `stretch` in `max-width` and `max-height` is what the
  // insets leave, an `auto` one none, and from the static position where
  // the box has neither, as `width: stretch` already was; the limits were
  // the whole containing block, 10px more here (WPT's
  // css-sizing/stretch/stretch-max-inline-size-001 and its kin)
  const cb =
    'position:relative;display:inline-block;width:50px;height:40px;' +
    'padding:3px 5px;vertical-align:top';
  const t =
    'position:absolute;width:70px;height:70px;max-width:stretch;' +
    'max-height:stretch;';
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      `<div style="${cb}"><div id="auto" style="${t}"></div></div>` +
      `<div style="${cb}"><div id="start" style="${t}left:10px"></div></div>` +
      `<div style="${cb}"><div id="end" style="${t}right:10px;bottom:4px"></div></div>` +
      `<div style="${cb}"><div id="past" style="${t}right:70px;top:60px"></div></div>`,
  );
  const el = view(node);
  const size = (id: string) => {
    const r = el.elementRect(findById(el.document, id)!)!;
    return [r.width, r.height];
  };
  // from its static position, the content box's corner: 60 - 5, 46 - 3
  assert.deepStrictEqual(size('auto'), [55, 43]);
  assert.deepStrictEqual(size('start'), [50, 43]);
  assert.deepStrictEqual(size('end'), [50, 42]);
  // an inset past the far edge leaves none
  assert.deepStrictEqual(size('past'), [0, 0]);
});

test("an explicit stretch fills what an absolute box's insets leave, its ratio or its own size the other way", async () => {
  // `normal` stretches no box with a ratio, and no replaced one, between two
  // insets; `stretch` does (CSS Box Alignment 3, 6.1): stretched down and
  // not across it is its ratio's width of the height, and stretched both
  // ways it fills both (WPT's css-align/abspos/stretch-intrinsic-size-*)
  const cell = (id: string, align: string, canvas = false) =>
    '<div style="position:relative;width:60px;height:60px">' +
    (canvas
      ? `<canvas id="${id}" width="10" height="10" style="position:absolute;inset:5px 10px;${align}"></canvas>`
      : `<div id="${id}" style="position:absolute;inset:5px 10px;aspect-ratio:1;min-width:20px;${align}"></div>`) +
    '</div>';
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      cell('start', 'justify-self:start;align-self:start') +
      cell('down', 'justify-self:start;align-self:stretch') +
      cell('both', 'justify-self:stretch;align-self:stretch') +
      cell('canvasAcross', 'justify-self:stretch;align-self:start', true) +
      cell('canvasDown', 'justify-self:start;align-self:stretch', true),
  );
  const el = view(node);
  const size = (id: string) => {
    const box = boxOf(el, id);
    return [box.width, box.height];
  };
  assert.deepStrictEqual(size('start'), [20, 20], 'its least');
  assert.deepStrictEqual(size('down'), [50, 50], 'its ratio of the height');
  assert.deepStrictEqual(size('both'), [40, 50], 'both filled');
  assert.deepStrictEqual(size('canvasAcross'), [40, 40]);
  assert.deepStrictEqual(size('canvasDown'), [50, 50]);
});

test('an over-constrained absolute box in a vertical-lr block keeps its block-start inset', async () => {
  // its block axis runs left to right, and of `left` and `right` both set
  // with a width the block end's gives way (CSS Position 3, 4.1), as
  // `bottom` does across: a vertical-lr frame is put back across before
  // the box is placed, and the frame's top, which had held, is the page's
  // right
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="position:relative;width:320px;height:320px;' +
      'writing-mode:vertical-lr">' +
      '<span id="lr" style="position:absolute;left:160px;right:160px;' +
      'width:80px;height:20px"></span>' +
      '<span id="rtl" dir="rtl" style="position:absolute;left:160px;' +
      'right:160px;width:80px;height:20px"></span></div>' +
      '<div style="position:relative;width:320px;height:320px;' +
      'writing-mode:vertical-rl">' +
      '<span id="rl" style="position:absolute;left:160px;right:160px;' +
      'width:80px;height:20px"></span></div>',
  );
  const el = view(node);
  const x = (id: string) => {
    const r = el.elementRect(findById(el.document, id)!)!;
    return r.x;
  };
  assert.strictEqual(x('lr'), 160, '`left` holds in vertical-lr');
  assert.strictEqual(x('rtl'), 160, 'whatever the direction');
  // and `right` in vertical-rl, whose block starts at the right
  assert.strictEqual(x('rl'), 80, '`right` holds in vertical-rl');
});

metric('clip shows the part of an absolute box it names', async () => {
  const { node } = await render(
    '<div id="a" style="position:absolute;top:0;left:0;width:40px;' +
      'height:40px;background:#ff0000;clip:rect(5px, 25px, auto, 5px)"></div>' +
      '<div style="position:absolute;width:40px;height:40px;' +
      'background:#00ff00;clip:rect(0, 0, 0, 0)"></div>',
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  const ops: PaintOp[] = [];
  const fills = await fillsOf(el, ops);
  const [red] = clipsAround(ops, '#ff0000');
  assert.deepStrictEqual(
    red.map((c) => c.op === 'clip' && [c.x, c.y, c.w, c.h]),
    [[a.x + 5, a.y + 5, 20, 35]],
    "its background too, and `auto` is the border box's edge",
  );
  assert.ok(
    !fills.some((f) => f.style === parseColor('#00ff00')),
    'an empty clip shows nothing',
  );
});

metric(
  'clip in a vertical flow names the part of the box on the page',
  async () => {
    // its edges are measured from the border box's top left on the page
    // (CSS 2.1 11.1.2), whatever the writing mode: in a vertical flow's
    // frame they were the frame's, turned, and cut the wrong quarter
    for (const mode of ['vertical-rl', 'vertical-lr', 'sideways-lr']) {
      const { node, result } = await render(
        '<style>body{margin:0;background:#ffffff}</style>' +
          `<div style="writing-mode:${mode};width:100px;height:100px">` +
          '<div style="position:absolute;top:0;left:0;width:40px;height:40px;' +
          'background:#ff0000;clip:rect(0, 20px, 20px, 0)"></div></div>',
      );
      const el = view(node);
      const { abs } = el as unknown as { abs: { x: number; y: number } };
      for (const [x, y, shown] of [
        [5, 5, true],
        [30, 5, false],
        [5, 30, false],
        [30, 30, false],
      ] as const) {
        const [r, g] = await pixelAt(result.ctx, abs.x + x, abs.y + y);
        assert.strictEqual(
          r > 200 && g < 100,
          shown,
          `${mode}: drawn at ${x},${y}`,
        );
      }
      await result.unmount();
    }
  },
);

metric(
  'what a clip cuts away is not under the pointer, and what paint draws past it is',
  async () => {
    // Nothing `clip` cuts away is drawn (CSS 2.1 11.1.2), so nothing of it
    // is hit: a label hidden for a screen reader alone, the older
    // `.sr-only`'s `clip: rect(0, 0, 0, 0)`, took the hover and the press
    // of the link drawn where it lay. What is cut is what paint cuts — the
    // box and all it holds, a fixed box among it, as every browser cuts one
    // (WPT's css-masking/clip/clip-fixed-pos-transform-descendant-001) — so
    // each answer here is held to the clip its fill was drawn under.
    const { node } = await render(
      '<style>body{margin:0}div,i,b{position:absolute;left:0;width:200px;' +
        'height:100px}b{position:fixed;left:40px;width:100px}</style>' +
        '<a id="under" href="#u" style="display:block;width:200px;' +
        'height:400px"></a>' +
        '<div id="hidden" style="top:0;clip:rect(0,0,0,0)">' +
        '<a id="in" href="#i" style="display:block;height:50px">label</a>' +
        '</div>' +
        '<div id="part" style="top:100px;clip:rect(0,60px,auto,0)">' +
        '<i id="abs" style="top:50px;height:50px;background:#0000ff"></i>' +
        '<b id="far" style="top:100px;height:40px;background:#ff0000"></b>' +
        '</div>' +
        '<div id="layer" style="top:200px;z-index:1;' +
        'clip:rect(0,60px,auto,0)">' +
        '<b id="kept" style="top:200px;background:#00ff00"></b></div>' +
        // one that clips its overflow as well, the point outside both
        '<div id="both" style="top:300px;width:50px;overflow:hidden;' +
        'clip:rect(0,20px,auto,0)">' +
        '<b id="out" style="top:300px;background:#ffff00"></b></div>',
    );
    const el = view(node);
    const { abs } = el as unknown as { abs: { x: number; y: number } };
    const at = (x: number, y: number) =>
      el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id;
    assert.strictEqual(at(50, 25), 'under', 'past an empty clip');
    assert.strictEqual(at(50, 75), 'under', 'and past the box it cuts');
    const ops: PaintOp[] = [];
    await fillsOf(el, ops);
    const clips = (color: string) =>
      clipsAround(ops, color).map((under) =>
        under.map((c) => c.op === 'clip' && [c.x, c.y, c.w, c.h]),
      );
    const shown = [0, 100, 60, 100];
    assert.strictEqual(at(30, 120), 'part', 'in the clip, the box');
    assert.deepStrictEqual(clips('#0000ff'), [[shown]]);
    assert.strictEqual(at(30, 170), 'abs', 'and what it holds');
    assert.strictEqual(at(180, 170), 'under', 'which the clip cuts with it');
    assert.strictEqual(at(180, 120), 'under', 'as it cuts the box');
    assert.deepStrictEqual(clips('#ff0000'), [[shown]], 'a fixed box as well');
    assert.strictEqual(at(50, 120), 'far', 'and is hit where it is drawn');
    assert.strictEqual(at(120, 120), 'under', 'and not where it is cut');
    assert.deepStrictEqual(
      clips('#00ff00'),
      [[[0, 200, 60, 100]]],
      'a stacking context cuts the fixed box it paints',
    );
    assert.strictEqual(at(50, 250), 'kept', 'hit in the clip');
    assert.strictEqual(at(120, 250), 'under', 'and not past it');
    // its overflow cuts no fixed box, and its `clip` does
    assert.deepStrictEqual(clips('#ffff00'), [[[0, 300, 20, 100]]]);
    assert.strictEqual(
      at(120, 350),
      'under',
      'past a clip and an edge at once',
    );
    assert.strictEqual(at(30, 350), 'under', 'in the edge, past the clip');
  },
);

metric(
  'a clip is measured in CSS pixels, and hit in them, at a display scale of 2',
  async () => {
    // The clip's lengths are the cascade's, device pixels, and so is the
    // box they are measured from; a pointer's point is logical. With the
    // document offset in its window, a device origin and a logical one
    // differ.
    const { node } = await render2x(
      '<style>body{margin:0}</style>' +
        '<div id="a" style="position:absolute;top:0;left:0;width:100px;' +
        'height:40px;background:#ff0000;clip:rect(0,auto,30px,50px)"></div>',
    );
    const el = view(node);
    const a = boxOf(el, 'a');
    const ops: PaintOp[] = [];
    await fillsOf(el, ops);
    const [red] = clipsAround(ops, '#ff0000');
    assert.deepStrictEqual(
      red.map((c) => c.op === 'clip' && [c.x, c.y, c.w, c.h]),
      [[a.x + 100, a.y, 100, 60]],
      'two device pixels to each of its own',
    );
    const { abs } = el as unknown as { abs: { x: number; y: number } };
    const at = (x: number, y: number) =>
      el.elementAtPoint(abs.x / 2 + x, abs.y / 2 + y)?.attribs.id;
    assert.strictEqual(at(60, 20), 'a', 'inside the clip');
    assert.notStrictEqual(at(40, 20), 'a', 'left of it');
    assert.notStrictEqual(at(60, 35), 'a', 'and under it');
  },
);

test('clip-path is read: a rectangle in a box, a box alone, and another shape', async () => {
  // CSS Masking 1, 5.1: a basic shape, a `<geometry-box>`, or both in
  // either order. The rectangles of CSS Shapes 1, 3.1 are read as they are
  // written, a percentage among their lengths having no pixels yet; a
  // shape that is neither a rectangle nor a polygon is read as a basic
  // shape, laid down as polygons in the box; and anything else leaves the
  // value before it standing.
  const { node } = await render(
    '<style>p { clip-path: inset(1px) } #kept { clip-path: inset(1px 2px 3px 4px 5px) }' +
      ' #none { clip-path: none } #circle { -webkit-clip-path: circle(40%) }</style>' +
      '<p id="one" style="clip-path:inset(50%)"></p>' +
      '<p id="two" style="clip-path:inset(1px -2px)"></p>' +
      '<p id="round" style="clip-path:inset(0 round 4px 8px / 50%) padding-box"></p>' +
      '<p id="rect" style="clip-path:content-box rect(auto 10px 50% 0)"></p>' +
      '<p id="xywh" style="clip-path:xywh(1px 2px 30% 4px round 5px)"></p>' +
      '<p id="box" style="clip-path:fill-box"></p>' +
      '<p id="kept"></p><p id="none"></p><p id="circle"></p>' +
      '<p id="auto" style="clip-path:inset(auto)"></p>' +
      '<p id="wide" style="clip-path:xywh(0 0 -1px 0)"></p>' +
      '<p id="twice" style="clip-path:border-box inset(0) padding-box"></p>',
  );
  const el = view(node);
  const path = (id: string) =>
    (boxOf(el, id) as unknown as { style: { clipPath: unknown } }).style
      .clipPath;
  const square = {
    radii: null,
    radiiY: null,
    points: null,
    fillRule: 'nonzero',
  };
  assert.deepStrictEqual(path('one'), {
    box: 'border-box',
    shape: 'inset',
    lengths: [{ pct: 50 }, { pct: 50 }, { pct: 50 }, { pct: 50 }],
    ...square,
  });
  assert.deepStrictEqual(
    path('two'),
    { box: 'border-box', shape: 'inset', lengths: [1, -2, 1, -2], ...square },
    'one to four insets, as a margin is written, and a negative one',
  );
  assert.deepStrictEqual(
    path('round'),
    {
      box: 'padding-box',
      shape: 'inset',
      lengths: [0, 0, 0, 0],
      radii: [4, 8, 4, 8],
      radiiY: [{ pct: 50 }, { pct: 50 }, { pct: 50 }, { pct: 50 }],
      points: null,
      fillRule: 'nonzero',
    },
    'round takes what border-radius takes',
  );
  assert.deepStrictEqual(path('rect'), {
    box: 'content-box',
    shape: 'rect',
    lengths: ['auto', 10, { pct: 50 }, 0],
    ...square,
  });
  assert.deepStrictEqual(path('xywh'), {
    box: 'border-box',
    shape: 'xywh',
    lengths: [1, 2, { pct: 30 }, 4],
    radii: [5, 5, 5, 5],
    radiiY: null,
    points: null,
    fillRule: 'nonzero',
  });
  assert.deepStrictEqual(
    path('box'),
    {
      box: 'content-box',
      shape: null,
      lengths: [0, 0, 0, 0],
      ...square,
      named: 'fill-box',
    },
    'a box alone, an SVG one the CSS box it stands for and the name a page reads: the box is the shape',
  );
  const inherited = {
    box: 'border-box',
    shape: 'inset',
    lengths: [1, 1, 1, 1],
    ...square,
  };
  assert.deepStrictEqual(path('kept'), inherited, 'five insets are no value');
  assert.deepStrictEqual(path('auto'), inherited, 'nor is an auto inset');
  assert.deepStrictEqual(path('wide'), inherited, 'nor a negative width');
  assert.deepStrictEqual(path('twice'), inherited, 'nor two boxes');
  assert.strictEqual(path('none'), null);
  assert.deepStrictEqual(
    path('circle'),
    {
      box: 'border-box',
      lengths: [0, 0, 0, 0],
      ...square,
      shape: 'basic',
      basic: { kind: 'circle', r: { pct: 40 }, at: [{ pct: 50 }, { pct: 50 }] },
      // and one that names no position reads back without one
      atGiven: false,
    },
    'a circle is a basic shape',
  );
});

test('clip-path: polygon() is read as its fill rule and its vertices', async () => {
  // CSS Shapes 1, 3.1: a fill rule and a comma, or neither, then one
  // vertex or more, each two lengths or percentages, and how far its corners
  // are rounded after the rule or in its place.
  const { node } = await render(
    '<style>p { clip-path: inset(1px) }</style>' +
      '<p id="cut" style="clip-path:polygon(0 0, 100% 0, 50% 4px)"></p>' +
      '<p id="odd" style="clip-path:polygon(evenodd, 1px 2px) content-box"></p>' +
      '<p id="first" style="clip-path:margin-box polygon(nonzero,0 0,1px 1px)">' +
      '</p>' +
      '<p id="empty" style="clip-path:polygon()"></p>' +
      '<p id="half" style="clip-path:polygon(0 0, 1px)"></p>' +
      '<p id="three" style="clip-path:polygon(0 0 0, 1px 1px)"></p>' +
      '<p id="trailing" style="clip-path:polygon(0 0, 1px 1px,)"></p>' +
      '<p id="joined" style="clip-path:polygon(evenodd 0 0, 1px 1px)"></p>' +
      '<p id="auto" style="clip-path:polygon(auto 0, 1px 1px)"></p>' +
      '<p id="round" style="clip-path:polygon(round 2px, 0 0, 1px 1px)"></p>' +
      '<p id="both" style="clip-path:polygon(evenodd round 2px, 1px 1px)">' +
      '</p><p id="square" style="clip-path:polygon(round 0, 1px 1px)"></p>' +
      '<p id="share" style="clip-path:polygon(round 2%, 1px 1px)"></p>' +
      '<p id="below" style="clip-path:polygon(round -2px, 1px 1px)"></p>' +
      '<p id="after" style="clip-path:polygon(round 2px evenodd, 1px 1px)">' +
      '</p>',
  );
  const el = view(node);
  const path = (id: string) =>
    (boxOf(el, id) as unknown as { style: { clipPath: unknown } }).style
      .clipPath;
  const polygon = {
    shape: 'polygon',
    lengths: [0, 0, 0, 0],
    radii: null,
    radiiY: null,
  };
  assert.deepStrictEqual(path('cut'), {
    box: 'border-box',
    ...polygon,
    points: [0, 0, { pct: 100 }, 0, { pct: 50 }, 4],
    fillRule: 'nonzero',
  });
  assert.deepStrictEqual(
    path('odd'),
    { box: 'content-box', ...polygon, points: [1, 2], fillRule: 'evenodd' },
    'one vertex is a polygon, of no area',
  );
  assert.deepStrictEqual(path('first'), {
    box: 'margin-box',
    ...polygon,
    points: [0, 0, 1, 1],
    fillRule: 'nonzero',
  });
  const one = { box: 'border-box', ...polygon, points: [1, 1] };
  assert.deepStrictEqual(path('round'), {
    ...one,
    points: [0, 0, 1, 1],
    fillRule: 'nonzero',
    round: 2,
  });
  assert.deepStrictEqual(path('both'), {
    ...one,
    fillRule: 'evenodd',
    round: 2,
  });
  assert.deepStrictEqual(path('square'), { ...one, fillRule: 'nonzero' });
  const inherited = {
    box: 'border-box',
    shape: 'inset',
    lengths: [1, 1, 1, 1],
    radii: null,
    radiiY: null,
    points: null,
    fillRule: 'nonzero',
  };
  for (const id of [
    'empty',
    'half',
    'three',
    'trailing',
    'joined',
    'auto',
    'share',
    'below',
    'after',
  ]) {
    assert.deepStrictEqual(path(id), inherited, `#${id} is no polygon`);
  }
});

/** The colour drawn at each place, an `<Html>` of `source` in a window. */
async function coloursAt(
  source: string,
  places: readonly (readonly [number, number])[],
): Promise<number[][]> {
  const { node, result } = await render(source);
  const { abs } = view(node);
  const out: number[][] = [];
  for (const [x, y] of places) {
    const px = await pixelAt(result.ctx, abs.x + x, abs.y + y);
    out.push([...px].slice(0, 3));
  }
  result.unmount();
  return out;
}

metric(
  'a polygon() has its corners rounded, by no more than half a side',
  async () => {
    // CSS Shapes 1, 3.1; WPT css-masking clip-path-polygon-014 and
    // css-shapes polygon-function-rounding-clamp
    const shape = (head: string) =>
      '<style>body{margin:0;background:#fff}div{width:100px;height:100px;' +
      `background:#008000;clip-path:polygon(${head}0 0,100% 0,100% 100%,0 100%)}` +
      '</style><div></div>';
    const green = [0, 128, 0];
    const white = [255, 255, 255];
    const places = [
      [3, 3],
      [12, 12],
      [50, 2],
      [96, 96],
    ] as const;
    assert.deepStrictEqual(await coloursAt(shape(''), places), [
      green,
      green,
      green,
      green,
    ]);
    assert.deepStrictEqual(await coloursAt(shape('round 20px, '), places), [
      white,
      green,
      green,
      white,
    ]);
    // a circle of 50, which 12 across and down is outside of
    assert.deepStrictEqual(
      await coloursAt(shape('evenodd round 400px, '), places),
      [white, white, green, white],
    );
  },
);

metric('a clip path on the root element cuts the canvas with it', async () => {
  // CSS Masking 1, 5.1 and CSS Compositing 1, 9.1.1: the canvas's
  // background is in the root element's group; WPT
  // clip-path-document-element
  const source = (path: string) =>
    `<!doctype html><html style="background:#ff0000;clip-path:${path}">` +
    '<body style="margin:0"><div style="width:90px;height:90px;' +
    'background:#008000"></div></body></html>';
  const places = [
    [10, 10],
    [40, 40],
    [95, 40],
    [150, 30],
  ] as const;
  const red = [255, 0, 0];
  assert.deepStrictEqual(await coloursAt(source('none'), places), [
    [0, 128, 0],
    [0, 128, 0],
    red,
    red,
  ]);
  const cut = await coloursAt(
    source('polygon(20px 20px, 99px 20px, 99px 99px, 20px 99px)'),
    places,
  );
  assert.notDeepStrictEqual(cut[0], [0, 128, 0]);
  assert.deepStrictEqual(cut.slice(1, 3), [[0, 128, 0], red]);
  assert.notDeepStrictEqual(cut[3], red);
  const gone = await coloursAt(source('inset(100%)'), places);
  for (const at of gone) assert.notDeepStrictEqual(at, red);
});

metric('a clip path is measured in the half-border box it names', async () => {
  // CSS Shapes 1, 3.2; WPT clip-path-halfBorderBox-1a and -2a
  const out = await coloursAt(
    '<style>body{margin:0;background:#fff}div{width:60px;height:60px;' +
      'border:solid #0000ff;border-width:10px 30px 20px 40px;' +
      'background:#008000;clip-path:half-border-box}</style><div></div>',
    [
      [60, 3],
      [60, 7],
      [18, 40],
      [22, 40],
      [113, 40],
      [117, 40],
      [60, 78],
      [60, 82],
    ],
  );
  const blue = [0, 0, 255];
  const white = [255, 255, 255];
  assert.deepStrictEqual(out, [
    white,
    blue,
    white,
    blue,
    blue,
    white,
    blue,
    white,
  ]);
});

metric(
  'a <clipPath>’s own transform is in user units, whatever its contents are in, and zoomed with them',
  async () => {
    // CSS Masking 1, 8.2; WPT clip-path-with-transform-and-zoom
    const out = await coloursAt(
      '<style>body{margin:0;background:#fff}div{width:50px;height:50px;' +
        'background:#008000;clip-path:url(#c);zoom:2}</style>' +
        '<svg width="0" height="0" style="position:absolute"><clipPath id="c" ' +
        'clipPathUnits="objectBoundingBox" transform="translate(25, 0)">' +
        '<rect width="0.5" height="1"/></clipPath></svg><div></div>',
      [
        [40, 50],
        [60, 10],
        [95, 90],
      ],
    );
    assert.deepStrictEqual(out, [
      [255, 255, 255],
      [0, 128, 0],
      [0, 128, 0],
    ]);
  },
);

metric(
  'clip-path: polygon() cuts a box and all it holds to its vertices, in the box it names',
  async () => {
    // CSS Masking 1, 5.1, CSS Shapes 1, 3.1: bun.sh's buttons cut a corner
    // off with `polygon(0 0, calc(100% - 7px) 0, 100% 7px, 100% 100%, 0
    // 100%)`, and a percentage is of the reference box's width across and
    // its height down. It cut nothing, and every button was square.
    const { node } = await render(
      '<style>body{margin:0}div{width:100px;height:60px}</style>' +
        '<div id="a" style="background:#ff0000;clip-path:polygon(0 0, ' +
        'calc(100% - 20px) 0, 100% 20px, 100% 100%, 0 100%)">' +
        '<div style="position:absolute;top:0;left:0;width:300px;' +
        'height:300px;background:#0000ff"></div></div>' +
        '<div id="b" style="padding:10px;border:5px solid;background:#00ff00;' +
        'clip-path:polygon(0 0, 100% 0, 0 100%) content-box"></div>' +
        '<div style="background:#800000;clip-path:polygon(10px 10px)"></div>' +
        '<div style="background:#008000;clip-path:polygon(0 0, 100% 100%)">' +
        '</div>',
    );
    const el = view(node);
    const [a, b] = ['a', 'b'].map((id) => boxOf(el, id));
    const { fills } = await pathsOf(el, {
      x: 0,
      y: 0,
      width: 400,
      height: 600,
    });
    const clipOf = (color: string) => {
      const fill = fills.find((f) => f.style === parseColor(color));
      assert.ok(fill, `${color} is drawn`);
      return fill.clips[fill.clips.length - 1];
    };
    const inside = (color: string, x: number, y: number) =>
      windingAt(clipOf(color), x, y) !== 0;
    assert.ok(inside('#ff0000', a.x + 50, a.y + 30), 'inside the polygon');
    assert.ok(inside('#ff0000', a.x + 75, a.y + 2), 'left of the cut');
    assert.ok(!inside('#ff0000', a.x + 97, a.y + 3), 'the corner cut off');
    assert.ok(inside('#ff0000', a.x + 97, a.y + 30), 'below the cut');
    assert.ok(
      !inside('#0000ff', a.x + 97, a.y + 3) &&
        !inside('#0000ff', a.x + 150, a.y + 30),
      'and what it holds with it, positioned from outside or not',
    );
    // the content box is 100 by 60, 15px in from the border box
    assert.ok(inside('#00ff00', b.x + 20, b.y + 20), 'in the content box');
    assert.ok(!inside('#00ff00', b.x + 10, b.y + 20), 'not in its padding');
    assert.ok(!inside('#00ff00', b.x + 100, b.y + 60), 'past the diagonal');
    assert.ok(inside('#00ff00', b.x + 60, b.y + 40), 'before it');
    for (const [color, why] of [
      ['#800000', 'one vertex leaves nothing'],
      ['#008000', 'nor do two'],
    ]) {
      assert.ok(!fills.some((f) => f.style === parseColor(color)), why);
    }
  },
);

metric(
  'clip-path: shape(), circle(), path() and a url() to a <clipPath> cut a box to their outlines',
  async () => {
    // CSS Shapes 2, 4.2 and CSS Masking 1, 5.1 and 6: each is laid down as
    // polygons in the border box, a shape's subpaths filled together by
    // its rule, and a `<clipPath>`'s shapes in CSS pixels from the box's
    // corner. A url() to no `<clipPath>` clips nothing. Every one of these
    // clipped nothing before, and WPT's shape tests drew whole squares.
    const { node } = await render(
      '<style>body{margin:0}div{width:100px;height:100px}</style>' +
        '<div id="s" style="background:#ff0000;clip-path:shape(evenodd from 10px 10px, ' +
        'hline by 80px, vline by 80px, hline by -80%, close, ' +
        'move to 30px 30px, hline by 40px, vline by 40px, hline by -40px, close)"></div>' +
        '<div id="c" style="background:#00ff00;clip-path:circle(50%)"></div>' +
        '<div id="p" style="background:#0000ff;clip-path:path(&quot;M0 0 L100 0 L0 100 Z&quot;)"></div>' +
        '<div id="u" style="background:#800000;clip-path:url(#half)"></div>' +
        '<div id="none" style="background:#008000;clip-path:url(#nothing)"></div>' +
        '<svg width="0" height="0"><clipPath id="half">' +
        '<rect x="0" y="0" width="50" height="100"/></clipPath></svg>',
    );
    const el = view(node);
    const [s, c, p, u, none] = ['s', 'c', 'p', 'u', 'none'].map((id) =>
      boxOf(el, id),
    );
    const { fills } = await pathsOf(el, {
      x: 0,
      y: 0,
      width: 400,
      height: 600,
    });
    const winding = (color: string, x: number, y: number) => {
      const fill = fills.find((f) => f.style === parseColor(color));
      assert.ok(fill, `${color} is drawn`);
      return windingAt(fill.clips[fill.clips.length - 1], x, y);
    };
    const odd = (color: string, x: number, y: number) =>
      winding(color, x, y) % 2 !== 0;
    assert.ok(odd('#ff0000', s.x + 20, s.y + 20), 'in the outer square');
    assert.ok(!odd('#ff0000', s.x + 50, s.y + 50), 'not in the hole');
    assert.ok(!odd('#ff0000', s.x + 5, s.y + 5), 'nor outside');
    assert.ok(winding('#00ff00', c.x + 50, c.y + 50), 'in the circle');
    assert.ok(!winding('#00ff00', c.x + 4, c.y + 4), 'not its corner');
    assert.ok(winding('#0000ff', p.x + 10, p.y + 10), 'in the triangle');
    assert.ok(!winding('#0000ff', p.x + 90, p.y + 90), 'not past it');
    assert.ok(winding('#800000', u.x + 25, u.y + 50), 'in the clipPath');
    assert.ok(!winding('#800000', u.x + 75, u.y + 50), 'not past its rect');
    assert.ok(
      winding('#008000', none.x + 95, none.y + 95),
      'a url() to nothing clips nothing',
    );
  },
);

metric(
  'a change in a <clipPath> or a <mask> a box names repaints the box',
  async () => {
    // a `url(#id)` is drawn for the box that names it, and a change in a
    // <clipPath> in a drawing of no size reached nothing but the drawing:
    // the box kept what was clipped of it before (WPT reference-mutated,
    // clip-path-svg-invalidate, mask-image-url-local-mask-mutated)
    const { result, node } = await render(
      '<style>body{margin:0}div{width:100px;height:50px}</style>' +
        '<div id="c" style="background:#008000;clip-path:url(#clip)"></div>' +
        '<div id="m" style="background:#000080;mask-image:url(#mask)"></div>' +
        '<svg width="0" height="0">' +
        '<clipPath id="clip"><rect id="r" width="50" height="50"/></clipPath>' +
        '<mask id="mask"><rect id="s" width="50" height="50" fill="white"/>' +
        '</mask></svg>',
    );
    await act();
    const el = view(node);
    const at = async (x: number, y: number) =>
      [...(await pixelAt(result.ctx, x, y))].slice(0, 3);
    assert.deepEqual(await at(75, 25), [255, 255, 255], 'clipped, before');
    assert.deepEqual(await at(75, 75), [255, 255, 255], 'masked, before');
    const changed = ['r', 's'].map((id) => {
      const target = findById(el.document, id)!;
      target.attribs.width = '100';
      return { type: 'attributes' as const, target, attributeName: 'width' };
    });
    await act(() => el.touchDocument(changed));
    await act();
    assert.deepEqual(await at(75, 25), [0, 128, 0], 'the clip, grown');
    assert.deepEqual(await at(75, 75), [0, 0, 128], 'the mask, grown');
  },
);

metric(
  'a url() to a <clipPath> lays its shapes down through its transform and theirs',
  async () => {
    // CSS Masking 1, 8.2: the element's own `transform`, and each shape's,
    // in its user units, before objectBoundingBox makes them fractions of
    // the box. Both were dropped, so a diamond of a hundred units scaled by
    // scale(0.01) was a hundred boxes wide and clipped nothing (WPT's
    // hit-test/clip-path-element-objectboundingbox-001)
    const { node } = await render(
      '<style>body{margin:0}div{width:100px;height:100px}</style>' +
        '<div id="d" style="background:#800000;clip-path:url(#diamond)"></div>' +
        '<div id="r" style="background:#008000;clip-path:url(#moved)"></div>' +
        '<svg width="0" height="0">' +
        '<clipPath id="diamond" clipPathUnits="objectBoundingBox" ' +
        'transform="scale(0.01, 0.01)">' +
        '<polygon points="50,0 100,50 50,100 0,50"/></clipPath>' +
        '<clipPath id="moved"><rect width="50" height="50" ' +
        'transform="translate(50 50)"/></clipPath></svg>',
    );
    const el = view(node);
    const [d, r] = ['d', 'r'].map((id) => boxOf(el, id));
    const { fills } = await pathsOf(el, {
      x: 0,
      y: 0,
      width: 200,
      height: 300,
    });
    const winding = (color: string, x: number, y: number) => {
      const fill = fills.find((f) => f.style === parseColor(color));
      assert.ok(fill, `${color} is drawn`);
      return windingAt(fill.clips[fill.clips.length - 1], x, y);
    };
    assert.ok(winding('#800000', d.x + 50, d.y + 50), 'in the diamond');
    assert.ok(!winding('#800000', d.x + 20, d.y + 20), 'not its corner');
    assert.ok(winding('#008000', r.x + 75, r.y + 75), 'where the rect moved');
    assert.ok(!winding('#008000', r.x + 25, r.y + 25), 'not where it was');
  },
);

metric(
  'a <clipPath> cuts a box by its text, its <use>s, and the clip paths on it and on its shapes, for the eye and the pointer',
  async () => {
    // CSS Masking 1, 6: what a <clipPath> holds is text and a <use> as well
    // as shapes, and it and each of them may be clipped in turn. Text and a
    // <use> cut the whole box away and a nested clip path cut nothing (WPT's
    // clip-path-nested-clippath-zoom, clip-path-svg-text-backdrop-filter and
    // clip-path-element-objectboundingbox-002)
    const { result, node } = await render(
      '<style>body{margin:0}div{width:40px;height:40px;background:#008000}' +
        '#sized{width:20px;height:40px}</style>' +
        '<div style="clip-path:url(#nested)"></div>' +
        '<div style="clip-path:url(#nested);zoom:2"></div>' +
        '<div style="clip-path:url(#used)"></div>' +
        '<div style="clip-path:url(#part)"></div>' +
        '<div style="clip-path:url(#ruled)"></div>' +
        '<div id="t" style="clip-path:url(#text)"></div>' +
        '<svg width="0" height="0">' +
        '<clipPath id="nested" clip-path="url(#left)">' +
        '<rect width="40" height="10"/><rect y="20" width="40" height="10"/></clipPath>' +
        '<clipPath id="left" clipPathUnits="objectBoundingBox"><rect width="0.5" height="1"/></clipPath>' +
        '<rect id="shape" width="20" height="20"/>' +
        '<clipPath id="used"><use href="#shape" x="20"/></clipPath>' +
        '<clipPath id="part"><rect width="40" height="40" clip-path="url(#left)"/>' +
        '<rect x="20" y="30" width="20" height="10"/></clipPath>' +
        '<clipPath id="ruled"><rect id="sized"/></clipPath>' +
        '<clipPath id="text"><text y="35" font-size="40">HHH</text></clipPath>' +
        '</svg>',
    );
    await act();
    const el = view(node);
    const green = async (x: number, y: number) => {
      const [r, g] = await pixelAt(result.ctx, x, y);
      const shown = r === 0 && g === 128;
      // and the pointer finds the box exactly where it shows
      const over = el.elementAtPoint(x, y);
      assert.equal(over?.name === 'div', shown, `the pointer at ${x},${y}`);
      return shown;
    };
    const ask = (points: readonly (readonly [number, number])[]) =>
      Promise.all(points.map(([x, y]) => green(x, y)));
    // two bars, cut to the left half of the box
    assert.deepEqual(
      await ask([
        [10, 5],
        [30, 5],
        [10, 15],
        [10, 25],
      ]),
      [true, false, false, true],
    );
    // and zoomed, from 40 down
    assert.deepEqual(
      await ask([
        [30, 50],
        [50, 50],
        [30, 70],
        [30, 90],
      ]),
      [true, false, false, true],
    );
    assert.deepEqual(
      await ask([
        [30, 130],
        [10, 130],
        [30, 150],
      ]),
      [true, false, false],
      'a <use>',
    );
    assert.deepEqual(
      await ask([
        [10, 180],
        [30, 170],
        [30, 195],
      ]),
      [true, false, true],
      'a shape cut in its turn beside one that is not',
    );
    assert.deepEqual(
      await ask([
        [10, 220],
        [30, 220],
      ]),
      [true, false],
      'one a rule sizes',
    );
    // some of the box shows through the letters, and not all of it
    const data = await pixelsIn(result.ctx, {
      x: 0,
      y: 240,
      width: 40,
      height: 40,
    });
    let shown = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 128) shown += 1;
    assert.ok(shown > 100 && shown < 1500, `${shown} pixels of the letters`);
  },
);

metric(
  'a clip-path circle() or ellipse() reaches the closest or the farthest corner',
  async () => {
    // CSS Shapes 1, 3.1.1: `closest-corner` and `farthest-corner` are each
    // radius's distance to that corner of the box. The value was refused,
    // and the box drawn whole (WPT clip-path-circle-closest-corner,
    // -farthest-corner and -ellipse-closest-farthest-corner)
    const { result } = await render(
      '<style>body{margin:0}div{width:200px;height:100px;background:#00ff00}</style>' +
        '<div style="clip-path:circle(closest-corner at 50px 40px)"></div>' +
        '<div style="clip-path:ellipse(farthest-corner closest-corner at 50px 40px)"></div>',
    );
    await act();
    const at = async (x: number, y: number) =>
      [...(await pixelsIn(result.ctx, { x, y, width: 1, height: 1 }))]
        .slice(0, 3)
        .join();
    const green = '0,255,0';
    const white = '255,255,255';
    // the closest corner is the top left, 64 away
    assert.strictEqual(await at(110, 40), green, 'past the closest side');
    assert.strictEqual(await at(120, 40), white, 'past the closest corner');
    // across to the farthest corner, 180 away, and down to the closest,
    // 64 away
    assert.strictEqual(await at(195, 140), green, 'across to 180');
    assert.strictEqual(await at(190, 195), white, 'and around between');
  },
);

metric('a clip-path circle() is set as a box rounded to it is', async () => {
  // A circle cut into chords of our own was a quarter of a pixel from the
  // context's own curves at the diagonals: 64 levels apart from a box
  // rounded to the same circle, where WPT allows 60 (clip-path-circle-001
  // to 009, and the reference boxes'). The context sets the curve now.
  const { result } = await render(
    '<style>body{margin:0}div{width:200px;height:200px;background:#008000}</style>' +
      '<div style="clip-path:circle()"></div>' +
      '<div style="border-radius:100px"></div>',
  );
  await act();
  const at = (y: number, height: number) =>
    pixelsIn(result.ctx, { x: 0, y, width: 200, height });
  const apart = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
    let most = 0;
    for (let i = 0; i < a.length; i++) {
      most = Math.max(most, Math.abs(a[i] - b[i]));
    }
    return most;
  };
  assert.strictEqual(apart(await at(0, 200), await at(200, 200)), 0);
});

metric('a polygon is placed on the pixels its box is drawn on', async () => {
  // A box laid out a fraction of a pixel down draws its background from
  // the row it falls nearest; a polygon along its edges is measured from
  // there too, or it cut a row of half coverage off the top and the
  // bottom of what it was meant to leave whole (WPT clip-path-polygon-001
  // to 013).
  const { node } = await render(
    '<style>body{margin:0}</style><div style="height:10.4px"></div>' +
      '<div id="a" style="width:100.6px;height:50px;background:#ff0000;' +
      'clip-path:polygon(0 0, 100% 0, 100% 100%, 0 100%)"></div>',
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  assert.ok(a.y % 1 !== 0, `laid out a fraction down: ${a.y}`);
  const { fills } = await pathsOf(el, {
    x: 0,
    y: 0,
    width: 400,
    height: 600,
  });
  const red = fills.find((f) => f.style === parseColor('#ff0000'))!;
  const edges = (outline: [number, number][]) => [
    Math.min(...outline.map(([x]) => x)),
    Math.min(...outline.map(([, y]) => y)),
    Math.max(...outline.map(([x]) => x)),
    Math.max(...outline.map(([, y]) => y)),
  ];
  const clip = red.clips[red.clips.length - 1][0];
  assert.deepStrictEqual(edges(clip), edges(red.outlines[0]));
  assert.ok(
    edges(clip).every((v) => Number.isInteger(v)),
    `${edges(clip)}`,
  );
});

metric(
  'a polygon on a box in a vertical flow is placed on the pixels its box is drawn on',
  async () => {
    // The same in a frame a vertical writing mode turns: the polygon was
    // laid down from where the frame has the box's corner, a fraction of a
    // pixel down, where its background is drawn from the row it falls
    // nearest (WPT clip-path-inline-002 and 003)
    const { node } = await render(
      '<style>body{margin:0}</style><div style="height:10.4px"></div>' +
        '<div style="writing-mode:vertical-rl;width:100px">' +
        '<span style="display:inline-block;width:30px;height:50.6px;' +
        'background:#ff0000;clip-path:polygon(0 0, 100% 0, 100% 50%, 0 50%)">' +
        '</span></div>',
    );
    const el = view(node);
    const { fills } = await pathsOf(el, {
      x: 0,
      y: 0,
      width: 400,
      height: 600,
    });
    const red = fills.find((f) => f.style === parseColor('#ff0000'))!;
    const clip = red.clips[red.clips.length - 1][0];
    const ys = clip.map(([, y]) => y);
    assert.ok(
      ys.every((v) => Number.isInteger(v)),
      `on whole pixels: ${ys}`,
    );
  },
);

metric(
  'what a polygon cuts away is not under the pointer, and its fill rule says what is inside',
  async () => {
    // a star, its five points joined every second one: its middle is
    // wound round twice, inside by `nonzero` and outside by `evenodd`
    const star = '50px 0, 79px 90px, 2px 34px, 98px 34px, 21px 90px';
    const { result, node } = await render(
      '<style>body{margin:0} b{position:absolute;top:0;width:100px;' +
        'height:100px;display:block}</style>' +
        '<a id="under" href="#u" style="display:block;width:300px;' +
        'height:100px;background:#0000ff"></a>' +
        `<b id="cut" style="left:0;background:#ff0000;clip-path:polygon(0 0, ` +
        'calc(100% - 20px) 0, 100% 20px, 100% 100%, 0 100%)"></b>' +
        `<b id="nonzero" style="left:100px;background:#00ff00;` +
        `clip-path:polygon(${star})"></b>` +
        `<b id="evenodd" style="left:200px;background:#00ff00;` +
        `clip-path:polygon(evenodd, ${star})"></b>`,
    );
    const el = view(node);
    const { abs } = el as unknown as { abs: { x: number; y: number } };
    const at = (x: number, y: number) =>
      el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id;
    assert.strictEqual(at(50, 50), 'cut');
    assert.strictEqual(at(97, 3), 'under', 'the corner cut off');
    assert.strictEqual(at(150, 50), 'nonzero', 'nonzero: the middle is in');
    assert.strictEqual(at(250, 50), 'under', 'evenodd: the middle is out');
    assert.strictEqual(at(250, 20), 'evenodd', 'and a point of the star in');
    // and drawn so: the fill rule reaches the context
    const pixel = async (x: number, y: number) => {
      const [r, g, b] = await pixelAt(
        result.ctx,
        Math.round(abs.x + x),
        Math.round(abs.y + y),
      );
      return r > 200 ? 'red' : g > 200 ? 'green' : b > 200 ? 'blue' : 'other';
    };
    assert.strictEqual(await pixel(97, 3), 'blue', 'the corner shows the link');
    assert.strictEqual(await pixel(50, 50), 'red');
    assert.strictEqual(await pixel(150, 50), 'green');
    assert.strictEqual(await pixel(250, 50), 'blue');
    assert.strictEqual(await pixel(250, 20), 'green');
  },
);

metric(
  'clip-path shows the part of a box its shape names, and of all the box holds',
  async () => {
    // CSS Masking 1, 5.1: the element shows through the shape, and so does
    // everything in it — an absolute box whose containing block is outside
    // too, which a box that clips its overflow lets out. It was not read:
    // Tailwind 4's `.sr-only`, `clip-path: inset(50%)` on a pixel square
    // that also clips its overflow, showed the one pixel, and a box hidden
    // by the path alone was drawn whole.
    const { node } = await render(
      '<style>body{margin:0}div{width:100px;height:60px}</style>' +
        '<div id="a" style="background:#ff0000;' +
        'clip-path:inset(10px 20px 30px 40px)">' +
        '<div style="position:absolute;top:0;left:0;width:300px;' +
        'height:300px;background:#0000ff"></div></div>' +
        '<div id="b" style="padding:10px;border:5px solid;' +
        'background:#00ff00;clip-path:inset(10% 25% round 8px) content-box">' +
        '</div>' +
        '<div id="c" style="background:#ffff00;' +
        'clip-path:rect(5px 50px auto 10px)"></div>' +
        '<div id="d" style="background:#00ffff;' +
        'clip-path:xywh(10px 50% 30% 20px)"></div>' +
        '<div id="e" style="border-radius:20px;padding:5px;' +
        'background:#ff00ff;clip-path:padding-box"></div>' +
        '<div style="background:#800000;clip-path:inset(50%)">hidden' +
        '<div style="position:fixed;top:0;left:0;background:#808000"></div>' +
        '</div>' +
        '<div style="background:#008000;clip-path:inset(75% 0)"></div>' +
        '<div style="background:#000080;clip-path:rect(40px 10px 20px 30px)">' +
        '</div>',
    );
    const el = view(node);
    const ops: PaintOp[] = [];
    const fills = await fillsOf(el, ops);
    const clip = (color: string, nth = 0) =>
      clipsAround(ops, color)[nth].map(
        (c) => c.op === 'clip' && [c.x, c.y, c.w, c.h, c.radii],
      );
    const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map((id) =>
      boxOf(el, id),
    );
    const inA = [[a.x + 40, a.y + 10, 40, 20, null]];
    assert.deepStrictEqual(clip('#ff0000'), inA, 'in from each edge');
    assert.deepStrictEqual(
      clip('#0000ff'),
      inA,
      'and what it holds with it, positioned from outside or not',
    );
    // the content box is 100 by 60, 15px in from the border box: 10% of
    // its height down, 25% of its width across
    assert.deepStrictEqual(
      clip('#00ff00'),
      [[b.x + 15 + 25, b.y + 15 + 6, 50, 48, [8, 8, 8, 8]]],
      'in the box it names, rounded',
    );
    assert.deepStrictEqual(
      clip('#ffff00'),
      [[c.x + 10, c.y + 5, 40, 55, null]],
      "rect()'s edges are from the top and the left, auto the box's own",
    );
    assert.deepStrictEqual(
      clip('#00ffff'),
      [[d.x + 10, d.y + 30, 30, 20, null]],
      'xywh() is a corner and a size',
    );
    assert.deepStrictEqual(
      clip('#ff00ff'),
      [[e.x, e.y, 110, 70, [20, 20, 20, 20]]],
      "a box alone is the shape, with the element's corners",
    );
    for (const [color, why] of [
      ['#800000', 'insets that meet leave nothing'],
      ['#808000', 'of what the box holds either, fixed or not'],
      ['#008000', 'nor do insets that pass each other'],
      ['#000080', 'nor a rect() whose edges cross'],
    ]) {
      assert.ok(!fills.some((f) => f.style === parseColor(color)), why);
    }
    assert.ok(!ops.some((op) => op.op === 'text'), 'and its text is not drawn');
  },
);

metric(
  'what a clip-path cuts away is not under the pointer, nor in the ink a repaint looks for',
  async () => {
    // Nothing the path cuts away is drawn, so nothing of it is hit: a
    // label hidden for a screen reader alone took the hover and the press
    // of the link drawn where it lay. And the box's ink ends at the path,
    // which is what a paint culls by.
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<a id="under" href="#u" style="display:block;width:200px;' +
        'height:100px"></a>' +
        '<div id="hidden" style="position:absolute;top:0;left:0;width:200px;' +
        'height:100px;clip-path:inset(50%)"><a id="in" href="#i" ' +
        'style="display:block;height:50px">label</a></div>' +
        '<div id="part" style="position:absolute;top:0;left:0;width:200px;' +
        'height:100px;clip-path:inset(0 0 50px 100px round 40px)">' +
        '<b id="far" style="position:fixed;top:0;left:0;width:300px;' +
        'height:300px"></b></div>',
    );
    const el = view(node);
    const { abs } = el as unknown as { abs: { x: number; y: number } };
    const at = (x: number, y: number) =>
      el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id;
    assert.strictEqual(at(50, 25), 'under', 'past every path');
    assert.strictEqual(at(50, 75), 'under', 'and past what one holds');
    assert.strictEqual(at(150, 25), 'far', 'in the path, what it holds');
    assert.strictEqual(at(102, 2), 'under', 'outside its rounded corner');
    assert.strictEqual(at(112, 12), 'far', 'and inside it');
    const bounds = (id: string) => {
      const box = boxOf(el, id) as unknown as Record<string, number>;
      return [box.boundsX, box.boundsY, box.boundsWidth, box.boundsHeight];
    };
    assert.deepStrictEqual(bounds('hidden'), [Infinity, Infinity, 0, 0]);
    assert.deepStrictEqual(bounds('part'), [100, 0, 100, 50]);
  },
);

metric(
  'a clip-path is measured in CSS pixels, and hit in them, at a display scale of 2',
  async () => {
    // The path's lengths are the cascade's, device pixels; a pointer's
    // point is logical. With the document offset in its window, a device
    // origin and a logical one differ.
    const { node } = await render2x(
      '<style>body{margin:0}</style>' +
        '<div id="a" style="width:100px;height:40px;background:#ff0000;' +
        'clip-path:inset(0 0 10px 50px)"></div>' +
        '<div id="p" style="width:100px;height:40px;background:#00ff00;' +
        'clip-path:polygon(0 0, calc(100% - 20px) 0, 100% 20px, 100% 100%, ' +
        '0 100%)"></div>',
    );
    const el = view(node);
    const a = boxOf(el, 'a');
    const ops: PaintOp[] = [];
    await fillsOf(el, ops);
    const [red] = clipsAround(ops, '#ff0000');
    assert.deepStrictEqual(
      red.map((c) => c.op === 'clip' && [c.x, c.y, c.w, c.h]),
      [[a.x + 100, a.y, 100, 60]],
      'two device pixels to each of its own',
    );
    const { abs } = el as unknown as { abs: { x: number; y: number } };
    const at = (x: number, y: number) =>
      el.elementAtPoint(abs.x / 2 + x, abs.y / 2 + y)?.attribs.id;
    assert.strictEqual(at(60, 20), 'a', 'inside the path');
    assert.notStrictEqual(at(40, 20), 'a', 'left of it');
    assert.notStrictEqual(at(60, 35), 'a', 'and under it');
    // a polygon's vertices are lengths too: its cut is 20 of its own
    // pixels from the corner, forty device ones
    assert.strictEqual(at(75, 42), 'p', 'left of the cut');
    assert.notStrictEqual(at(85, 43), 'p', 'the corner cut off');
    assert.strictEqual(at(97, 70), 'p', 'below the cut');
  },
);

test('an absolute box a max-width or max-height holds is centred by its auto margins', async () => {
  // CSS 2.1 10.4 and 10.7: with both offsets and an auto size, the box
  // fills what they leave — but a `max-width` or `max-height` that holds
  // it back makes a size like one set, and the rules run again with it,
  // where auto margins share what is left; it stayed at its start edge,
  // and at first did not take the `max-width` at all
  const { node } = await render(
    '<div style="position:relative;width:300px;height:200px">' +
      '<div id="a" style="position:absolute;left:0;right:0;top:0;bottom:0;' +
      'margin:auto;max-width:100px;max-height:50px"></div></div>',
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  const parent = (a as LaidBox & { parent: LaidBox }).parent;
  assert.deepStrictEqual(
    [a.width, a.height, a.x - parent.x, a.y - parent.y],
    [100, 50, 100, 75],
  );
});

test('insets that go past each other leave an absolute box an inset-modified containing block of no size, at its start', async () => {
  // CSS Position 3, 4.1: where an axis's insets leave less than nothing,
  // the end's gives way and the box is placed in none. `inset: 12px` in a
  // box 20px square left -4px for `auto` margins to centre an 18px box in,
  // where every engine centres it in none, and `margin: -10px` made a box
  // that fills them 4px where it is 20 (WPT's
  // position-absolute-with-negative-sized-imcb). Across, the start is the
  // right where the containing block is right to left.
  const cell = (id: string, style: string, rtl = false) =>
    '<div style="position:relative;width:20px;height:20px' +
    `${rtl ? ';direction:rtl' : ''}">` +
    `<div id="${id}" style="position:absolute;${style}"></div></div>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      cell('m', 'inset:12px;margin:auto;width:18px;height:18px') +
      cell('r', 'inset:12px;margin:auto;width:18px;height:18px', true) +
      cell('s', 'inset:18px;margin:auto;width:12px;height:12px') +
      cell('f', 'inset:18px;margin:-10px'),
  );
  const el = view(node);
  const at = (id: string) => {
    const box = boxOf(el, id);
    const parent = (box as LaidBox & { parent: LaidBox }).parent;
    return [box.x - parent.x, box.y - parent.y, box.width, box.height];
  };
  assert.deepStrictEqual(at('m'), [12, 3, 18, 18], 'centred down in none');
  assert.deepStrictEqual(at('r'), [-10, 3, 18, 18], 'from the right');
  assert.deepStrictEqual(at('s'), [18, 12, 12, 12]);
  assert.deepStrictEqual(at('f'), [8, 8, 20, 20], 'filling none less margins');
});

test('what is in an absolute box between two offsets takes its percentage heights of the height they leave', async () => {
  // CSS 2.1 10.6.4 makes the box as tall as `top` and `bottom` leave, and
  // CSS Sizing 3, 2.1 has that stretch-fit height definite, so `height:
  // 100%` in an `inset: 0` overlay fills it, as in Chrome, Firefox and
  // Safari. The box was stretched only after its content was laid out,
  // with no height to take a percentage of.
  const { node } = await render(
    '<style>body{margin:0}.w{position:relative;width:60px;height:60px}' +
      '.a{position:absolute;inset:4px}</style>' +
      '<div class="w"><div class="a"><div id="a" style="height:50%"></div>' +
      '</div></div>' +
      // of its content box
      '<div class="w"><div class="a" style="padding:5px 0;' +
      'box-sizing:border-box"><div id="b" style="height:100%"></div></div>' +
      '</div>' +
      // and of the height a limit holds it to
      '<div class="w"><div class="a" style="min-height:80px">' +
      '<div id="c" style="height:50%"></div></div></div>' +
      // with one offset, its height is its content's, and none to take
      '<div class="w"><div class="a" style="top:auto">' +
      '<div id="d" style="height:50%"></div></div></div>',
  );
  const el = view(node);
  const height = (id: string) => boxOf(el, id).height;
  assert.strictEqual(height('a'), 26, 'half of the 52 the offsets leave');
  assert.strictEqual(height('b'), 42, 'all of it inside the padding');
  assert.strictEqual(height('c'), 40, 'half of its min-height');
  assert.strictEqual(height('d'), 0, 'a percentage of nothing is auto');
});

test('an absolute replaced box with a ratio and no size fills what its insets leave, as a block would', async () => {
  // CSS 2.1 leaves it to the width a block would have, which between two
  // insets is what they leave of the containing block (CSS Position 3,
  // 4.1), as Blink, Gecko and WebKit size an `<svg viewBox>` there
  const { node } = await render(
    '<style>.c{position:relative;width:400px;height:200px}' +
      '.c > svg{position:absolute;bottom:0;margin:0 3px 0 9px;' +
      'padding:10px}</style>' +
      '<div class="c"><svg id="right" viewBox="0 0 100 10" ' +
      'style="right:0"></svg></div>' +
      '<div class="c"><svg id="both" viewBox="0 0 100 10" ' +
      'style="left:100px;right:100px"></svg></div>' +
      '<div class="c"><svg id="held" viewBox="0 0 100 10" ' +
      'style="left:100px;right:100px;max-width:100px"></svg></div>',
  );
  const el = view(node);
  const size = (id: string) =>
    [boxOf(el, id).width, boxOf(el, id).height].map(
      (n) => Math.round(n * 10) / 10,
    );
  assert.deepStrictEqual(size('right'), [388, 56.8], 'the whole block');
  assert.deepStrictEqual(size('both'), [188, 36.8], 'what the insets leave');
  assert.deepStrictEqual(size('held'), [120, 30], 'and within its limit');
});

test('an absolute form control with both offsets on an axis fills what they leave', async () => {
  // A form control is an inline block to CSS, whatever draws it (HTML's
  // rendering section), and Chrome sizes one positioned with both offsets
  // as it sizes any box (CSS 2.1 10.3.7, 10.6.4): to what they leave. It
  // was sized as a replaced element here, at its intrinsic size — so the
  // invisible `<select class="absolute inset-0 opacity-0">` a page lays
  // over a picker it draws, to take the press, covered only a corner of
  // it: nextjs.org's language switchers.
  const { node } = await render(
    '<style>body{margin:0}.w{position:relative;width:200px;height:40px}' +
      '.w>*{position:absolute;inset:0;margin:0}</style>' +
      '<div class="w"><select id="select"><option>One</option></select></div>' +
      '<div class="w"><input id="text"></div>' +
      '<div class="w"><textarea id="area"></textarea></div>' +
      '<div class="w"><input id="submit" type="submit" value="Go"></div>' +
      '<div class="w"><input id="check" type="checkbox" style="margin:3px">' +
      '</div>' +
      // a limit makes it a size like one set, and auto margins share the
      // rest (10.4)
      '<div class="w"><input id="held" style="max-width:100px;' +
      'box-sizing:border-box;margin:auto"></div>' +
      // one offset is no pair of them: the control's own size across
      '<div class="w"><input id="start" style="right:auto"></div>' +
      '<div><input id="plain" style="margin:0"></div>' +
      // and a replaced element keeps its own size (10.3.8, 10.6.5)
      '<div class="w"><img id="img" width="10" height="10"></div>',
  );
  const el = view(node);
  const rect = (id: string) => {
    const box = boxOf(el, id);
    const parent = (box as LaidBox & { parent: LaidBox }).parent;
    return [box.x - parent.x, box.y - parent.y, box.width, box.height];
  };
  for (const id of ['select', 'text', 'area', 'submit']) {
    assert.deepStrictEqual(rect(id), [0, 0, 200, 40], id);
  }
  assert.deepStrictEqual(rect('check'), [3, 3, 194, 34], 'inside its margins');
  assert.deepStrictEqual(rect('held'), [50, 0, 100, 40], 'held and centred');
  assert.deepStrictEqual(
    rect('start'),
    [0, 0, boxOf(el, 'plain').width, 40],
    'its own width, and the height its offsets leave',
  );
  assert.deepStrictEqual(rect('img'), [0, 0, 10, 10], 'an image is its size');
});

test('translate is read, with its depth', async () => {
  const { node } = await render(
    '<div id="a" style="translate:10px 20%"></div>' +
      '<div id="b" style="translate:5px"></div>' +
      '<div id="c" style="translate:5px;translate:none"></div>' +
      '<div id="d" style="translate:1px 2px 3px"></div>' +
      '<div id="e" style="translate:4px;translate:1px 2px 3%"></div>' +
      '<div id="f" style="font-size:10px;translate:0 0 -2em"></div>' +
      '<div id="l" style="--x:calc(calc(1/2 * 100%) * -1);' +
      'translate:var(--x) 0"></div>',
  );
  const el = view(node);
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: { translate: unknown } }).style;
  // across, down and toward the viewer, by nothing where it is not written
  assert.deepStrictEqual(style('a').translate, [10, { pct: 20 }, 0]);
  assert.deepStrictEqual(style('b').translate, [5, 0, 0]);
  assert.strictEqual(style('c').translate, null);
  assert.deepStrictEqual(style('d').translate, [1, 2, 3], 'in depth');
  assert.deepStrictEqual(
    style('e').translate,
    [4, 0, 0],
    'a depth is a length',
  );
  assert.deepStrictEqual(style('f').translate, [0, 0, -20], 'away from it');
  assert.deepStrictEqual(style('l').translate, [{ pct: -50, px: 0 }, 0, 0]);
});

test('a translated box is moved by a share of its own size', async () => {
  // `absolute left-1/2 -translate-x-1/2` and `translate(-50%, -50%)` were
  // dropped, and what they centre hung off to the right by half its width
  const { node } = await render(
    '<style>body{margin:0}.f{position:relative;width:300px;height:100px}' +
      '.c{position:absolute;width:80px;height:20px}</style>' +
      '<div class="f"><div id="a" class="c" style="top:50%;left:50%;' +
      'transform:translate(-50%, -50%)"></div>' +
      '<div id="b" class="c" style="top:0;left:50%;' +
      'translate:calc(calc(1/2 * 100%) * -1) 0"></div></div>' +
      '<div id="n" style="translate:10px 5px;height:10px"></div>',
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  assert.deepStrictEqual([a.x, a.y], [110, 40], 'centred');
  const b = boxOf(el, 'b');
  assert.deepStrictEqual([b.x, b.y], [110, 0]);
  const n = boxOf(el, 'n');
  assert.deepStrictEqual([n.x, n.y], [10, 105], 'after where it was laid out');
});

test('a transformed box holds the absolute boxes inside it', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style><div style="height:50px"></div>' +
      '<div style="transform:translate(0, 0);height:40px">' +
      '<div id="a" style="position:absolute;top:0;left:10px;width:5px;' +
      'height:5px"></div></div>',
  );
  const a = boxOf(view(node), 'a');
  assert.deepStrictEqual([a.x, a.y], [10, 50], 'against it, not the page');
});

test('a box that names a property in will-change holds what the property would hold: a transform the fixed boxes in it, a position the absolute ones, a filter even on an inline box, and a transform nothing on one', async () => {
  // CSS Will Change 1, 2: what a value of the property other than its
  // initial one would make of the element, on the boxes it applies to — a
  // transform not to an inline box, a filter to any
  const { node } = await render(
    '<style>body{margin:0}i{display:block;width:5px;height:5px}' +
      'section{height:40px}</style>' +
      '<div style="height:50px"></div>' +
      '<section style="will-change:transform">' +
      '<i id="f" style="position:fixed;top:0;left:10px"></i></section>' +
      '<section style="will-change:position">' +
      '<i id="a" style="position:absolute;top:0;left:10px"></i></section>' +
      '<section style="will-change:height">' +
      '<i id="n" style="position:absolute;top:0;left:10px"></i></section>' +
      '<span style="will-change:transform">' +
      '<i id="t" style="position:fixed;top:0;left:20px"></i></span>' +
      '<span style="will-change:filter;margin-left:30px">x' +
      '<i id="g" style="position:fixed;top:0;left:0"></i></span>',
  );
  const el = view(node);
  const at = (id: string) => [boxOf(el, id).x, boxOf(el, id).y];
  assert.deepStrictEqual(at('f'), [10, 50], 'against the transform');
  assert.deepStrictEqual(at('a'), [10, 90], 'against the position');
  assert.deepStrictEqual(at('n'), [10, 0], 'a height holds nothing');
  assert.deepStrictEqual(at('t'), [20, 0], 'an inline box takes no transform');
  const [x, y] = at('g');
  assert.ok(x >= 30 && y > 0, `${x}, ${y}: against the inline box's filter`);
});

test('a box that names a property in will-change is the stacking context it would make: an opacity on any box, a z-index only where one applies', async () => {
  // what has a negative `z-index` in a stacking context is painted over its
  // background, and in one that is not, under the flow it is in
  const { node } = await render(
    '<style>body{margin:0}div{width:20px;height:20px}</style>' +
      '<div style="will-change:opacity;background:#ff0000">' +
      '<div style="position:absolute;top:0;z-index:-1;' +
      'background:#00ff00"></div></div>' +
      '<div style="will-change:z-index;background:#0000ff">' +
      '<div style="position:absolute;top:20px;z-index:-1;' +
      'background:#ffff00"></div></div>',
  );
  const colours = ['#ff0000', '#00ff00', '#0000ff', '#ffff00'];
  const order = (await fillsOf(view(node)))
    .map((f) => f.style)
    .filter((c) => colours.includes(c as string));
  // yellow below the flow, blue in it, and red — a stacking context, so
  // with the positioned boxes — over both, with green in it over its red
  assert.deepStrictEqual(order, ['#ffff00', '#0000ff', '#ff0000', '#00ff00']);
});

test('a translated block is painted over the flow after it', async () => {
  const { node } = await render(
    '<style>body{margin:0}div{height:20px}</style>' +
      '<div style="translate:0 10px;background:#ff0000"></div>' +
      '<div style="background:#0000ff"></div>',
  );
  const fills = await fillsOf(view(node));
  const order = fills
    .map((f) => f.style)
    .filter((c) => c === '#ff0000' || c === '#0000ff');
  assert.deepStrictEqual(order, ['#0000ff', '#ff0000']);
});

test('a z-index does not order a transformed box that is not positioned', async () => {
  // a transformed box is painted with the positioned ones, in the
  // document's order: `z-index` applies to a positioned box, and the one
  // written on a box that is only transformed put it over the box after it
  const { node } = await render(
    '<style>body{margin:0}div{width:20px;height:20px}</style>' +
      '<div style="z-index:2;transform:translateX(0);background:#ff0000">' +
      '</div>' +
      '<div style="z-index:1;transform:translateY(-20px);' +
      'background:#0000ff"></div>',
  );
  const order = (await fillsOf(view(node)))
    .map((f) => f.style)
    .filter((c) => c === '#ff0000' || c === '#0000ff');
  assert.deepStrictEqual(order, ['#ff0000', '#0000ff']);
});

metric(
  'an absolute box with both offsets and an intrinsic width is centred by its margins',
  async () => {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="position:relative;width:400px;height:40px">' +
        '<div id="pop" style="position:absolute;left:0;right:0;margin:0 auto;' +
        'width:fit-content">A tooltip</div></div>',
    );
    const pop = boxOf(view(node), 'pop');
    assert.ok(pop.width < 200, `${pop.width}: not stretched`);
    assert.strictEqual(pop.x, (400 - pop.width) / 2);
  },
);

test('a sticky box is where a browser starts it, not moved by its insets', async () => {
  // Taken as `position: relative`, a sticky box was moved by its `top`
  // wherever it started: Wikipedia's contents, `top: 24px` well below the
  // top of the page, stood 24px lower than a browser draws it. At rest —
  // nothing here scrolls a box in the document, and the viewport starts at
  // the top — a box moves only as far as keeps it inside its scroll
  // container's scrollport less its insets, and inside its containing block
  const { node } = await render(
    '<style>body{margin:0}div{height:20px}.s{position:sticky}' +
      '.port{overflow:auto;height:50px}</style>' +
      '<div id="first" class="s" style="top:10px"></div>' +
      '<div style="height:100px"></div>' +
      '<div id="below" class="s" style="top:24px"></div>' +
      '<div class="port" style="border:3px solid"><div style="height:200px">' +
      '</div><div id="foot" class="s" style="bottom:0"></div></div>' +
      '<div class="port" style="height:40px"><div style="height:25px">' +
      '<div id="lim" class="s" style="top:30px;height:10px"></div></div>' +
      '<div style="height:200px"></div></div>',
  );
  const el = view(node);
  // within 10px of the top: moved down to it
  assert.strictEqual(boxOf(el, 'first').y, 10);
  // past it: where the flow put it
  assert.strictEqual(boxOf(el, 'below').y, 120);
  // at the foot of a scroller's content, up to the foot of its scrollport,
  // inside the border: 140 + 3 + 50 - 20
  assert.strictEqual(boxOf(el, 'foot').y, 173);
  // no further down than its containing block lets it: 196 + 25 - 10,
  // short of the 196 + 30 its `top` asks for
  assert.strictEqual(boxOf(el, 'lim').y, 211);
});

for (const [label, mount] of [
  ['', render],
  [', at 2x', render2x],
] as const) {
  metric(
    `a sticky inline box is where its lines have it, however many layouts ran${label}`,
    async () => {
      // No layout sets an inline box's rect, and a move adds up on it, so
      // read for where the box is, it was at the page's corner: moved by the
      // whole of its `top` at the first layout wherever it stood, which
      // stayed on the box as the place it was at, and by nothing at the
      // layout after
      const { node } = await mount(
        '<style>body{margin:0;font:16px/20px sans-serif}p{margin:0}' +
          '.s{position:sticky;top:10px}</style>' +
          '<p style="height:80px">word <span id="top" class="s">held</span></p>' +
          '<p>word <span id="far" class="s">here</span> ' +
          '<b id="beside">here</b></p><p>word <span id="rel" ' +
          'style="position:relative;top:4px">here</span></p>' +
          '<div style="height:300px"></div>',
      );
      const el = view(node);
      const stale = el as unknown as { _invalidate(stale: number): void };
      const at = (id: string) => el.elementRect(findById(el.document, id)!)!;
      const places = () =>
        ['top', 'far', 'rel'].flatMap((id) => [at(id).x, at(id).y]);
      const first = places();
      // as far down as its `top` asks, from the top of the viewport
      assert.strictEqual(first[1], 10, 'held down to its top');
      // and past it, where the text beside it is, moved by nothing
      assert.strictEqual(first[3], at('beside').y, 'where the flow has it');
      for (let layouts = 2; layouts <= 4; layouts += 1) {
        await act(async () => stale._invalidate(1));
        await act();
        assert.deepStrictEqual(places(), first, `after ${layouts} layouts`);
      }
    },
  );

  metric(
    `a sticky box nothing scrolls sticks where the flow has it, and its transform moves it from there${label}`,
    async () => {
      // No scroll places it again, so where a layout puts it at rest is
      // where it stays: all three engines' `r` is 10 less its own height,
      // and `q`, turned, 30 less that and what a turn adds to its rect
      const { node } = await mount(
        '<style>body{margin:0}.h{width:20px;height:20px;position:sticky}' +
          '</style><div style="height:400px">' +
          '<div class="h" id="r" style="top:10px;' +
          'transform:translateY(-100%)"></div>' +
          '<div class="h" id="q" style="top:30px;' +
          'transform:translateY(-100%) rotate(45deg)"></div>' +
          '<div class="h" id="x" style="left:10px;' +
          'transform:translateX(-100%)"></div></div>',
      );
      const el = view(node);
      const top = (id: string) =>
        Math.round(el.elementRect(findById(el.document, id)!)!.y * 10) / 10;
      assert.strictEqual(top('r'), -10);
      assert.strictEqual(top('q'), 5.9);
      assert.strictEqual(el.elementRect(findById(el.document, 'x')!)!.x, -10);
    },
  );
}

metric(
  'a sticky inline box stuck nowhere is drawn as the same box unpositioned is, its text over its background',
  async () => {
    // Given a size, it was painted as a rectangle after its lines were, and
    // its background covered its text, in a repaint of it as much as in the
    // first paint: only the same box not sticky says what should be there
    const drawn = async (position: string) => {
      const { result } = await render(
        '<style>body{margin:0;font:16px/20px sans-serif}p{margin:0}' +
          `span{position:${position};top:-100px;background:#ffcc00;` +
          'padding:2px 8px;border-radius:4px}</style>' +
          '<p>word <span>here</span> word</p>',
      );
      const pixels = await pixelsIn(result.ctx, {
        x: 0,
        y: 0,
        width: 200,
        height: 40,
      });
      await result.unmount();
      return pixels;
    };
    const want = await drawn('static');
    const got = await drawn('sticky');
    assert.ok(
      want.some((_, i) => i % 4 === 0 && want[i] < 100),
      'the text is drawn',
    );
    assert.strictEqual(bytesApart(got, want), 0, 'its pixels');
  },
);

/** A box `.s`, whose text and background are one red, so that it is that
 *  red edge to edge, and text `.b` that shows where it comes over the box. */
const POSITIONED_INLINE =
  '<style>body{margin:0;font:16px/20px sans-serif}p{margin:0}' +
  '.s{background:#ff0000;color:#ff0000}.b{color:#0000ff}</style>';

/** How many of a window region's pixels are not a colour, and how many are
 *  another, where the region is an element's box less a pixel all round:
 *  what is under a box painted over it has no way to show. */
async function pixelsOver(
  result: Awaited<ReturnType<typeof render>>['result'],
  el: ReturnType<typeof view>,
  id: string,
  scale = 1,
): Promise<{ other: number; all: number }> {
  const { abs } = el as unknown as DrawnNode;
  const r = el.elementRect(findById(el.document, id)!)!;
  const x = Math.ceil(abs.x + r.x * scale) + 1;
  const y = Math.ceil(abs.y + r.y * scale) + 1;
  const width = Math.floor(r.width * scale) - 2;
  const height = Math.floor(r.height * scale) - 2;
  const px = await pixelsIn(result.ctx, { x, y, width, height });
  let other = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i] !== 255 || px[i + 1] !== 0 || px[i + 2] !== 0) other += 1;
  }
  return { other, all: px.length / 4 };
}

for (const [label, mount, scale] of [
  ['', render, 1],
  [', at 2x', render2x, 2],
] as const) {
  metric(
    `an inline box an inset moves goes over what is after it in the flow, in pixels and to the pointer, as Chrome, WebKit and Firefox have it${label}`,
    async () => {
      // A positioned box paints after the flow (CSS 2.1 Appendix E, step
      // 8). Its text is on its block's lines, and painted by them it went
      // under the text of every line after it, of its own block or another
      const { result, node } = await mount(
        POSITIONED_INLINE +
          '<p><span id="s" class="s" style="position:relative;top:20px">' +
          'XXXXXXXX</span> <span id="n" class="b">XX</span></p>' +
          '<p id="b" class="b">XXXXXXXXXXXXXXXXXXXXXXXXXXXX</p>',
      );
      const el = view(node);
      await act();
      const { other, all } = await pixelsOver(result, el, 's', scale);
      assert.ok(all > 100, 'it has pixels to look at');
      assert.strictEqual(other, 0, 'nothing of the text under it shows');
      const { abs } = el as unknown as DrawnNode;
      const hit = (id: string, x: number) => {
        const r = el.elementRect(findById(el.document, id)!)!;
        return el.elementAtPoint(
          abs.x / scale + r.x + x,
          abs.y / scale + r.y + r.height / 2,
        )?.attribs.id;
      };
      assert.strictEqual(hit('s', 10), 's', 'over the text under it');
      // and what it does not cover is what it was, the rest of that line
      const past = el.elementRect(findById(el.document, 's')!)!;
      assert.strictEqual(hit('b', past.width + 10), 'b', 'past its end');
    },
  );

  metric(
    `a sticky inline box held over what scrolls under it is drawn on it, and takes the pointer there${label}`,
    async () => {
      // #1160 made a span stick, which put this in plain view: a span at
      // the top of a list had the paragraphs under it drawn over it
      const { result, node } = await mount(
        POSITIONED_INLINE +
          '<div id="list" style="height:100px;width:200px;overflow:auto">' +
          '<span id="s" class="s" style="position:sticky;top:0">XXXXXXXX' +
          '</span>' +
          '<p>x</p>'.repeat(5) +
          '<p id="b" class="b">XXXXXXXXXXXX</p>' +
          '<p>x</p>'.repeat(20) +
          '</div>',
      );
      const el = view(node);
      await act();
      el.scrollElementTo(findById(el.document, 'list')!, { y: 120 });
      await act();
      const { other, all } = await pixelsOver(result, el, 's', scale);
      assert.ok(all > 100, 'it has pixels to look at');
      assert.strictEqual(other, 0, 'nothing of the text under it shows');
      const s = el.elementRect(findById(el.document, 's')!)!;
      const b = el.elementRect(findById(el.document, 'b')!)!;
      assert.ok(Math.abs(s.y - b.y) < s.height, 'it is over the paragraph');
      const { abs } = el as unknown as DrawnNode;
      const at = el.elementAtPoint(
        abs.x / scale + s.x + 10,
        abs.y / scale + s.y + s.height / 2,
      );
      assert.strictEqual(at?.attribs.id, 's');
    },
  );
}

metric(
  'an inline box an inset moves takes its turn among the layers, as Chrome, WebKit and Firefox have it',
  async () => {
    // Over an absolute box before it, under one after it, by its `z-index`
    // over one after it, and below its context's flow with a negative one.
    // Every other way round was what painting it by its lines made of it
    const stage = '<div style="position:relative;width:200px;height:60px">';
    const span = (more: string, top = 'top:1px;') =>
      `<span id="s" class="s" style="position:relative;${top}${more}">` +
      'XXXXXXXX</span>';
    const abs = (more: string) =>
      `<div id="abs" style="position:absolute;inset:0;background:#00ff00;${more}"></div>`;
    for (const [source, want, label] of [
      [stage + abs('') + span(''), 's', 'over a box before it'],
      [stage + span('') + abs(''), 'abs', 'under a box after it'],
      [stage + span('z-index:2') + abs('z-index:1'), 's', 'by its z-index'],
      [
        '<div style="position:relative;z-index:0;width:200px;height:60px">' +
          span('z-index:-1') +
          '<p id="abs" style="margin-top:-20px;background:#00ff00;height:40px">' +
          '</p>',
        'abs',
        'under the flow, with a negative z-index',
      ],
      // and one a `z-index` places where no inset moves it
      [stage + abs('') + span('z-index:0', ''), 's', 'a z-index alone'],
      [
        stage + span('z-index:2', '') + abs('z-index:1'),
        's',
        'by its z-index alone',
      ],
      [
        '<div style="position:relative;z-index:0;width:200px;height:60px">' +
          span('z-index:-1', '') +
          '<p id="abs" style="margin-top:-20px;background:#00ff00;height:40px">' +
          '</p>',
        'abs',
        'under the flow, with a negative z-index alone',
      ],
    ] as const) {
      const { result, node } = await render(POSITIONED_INLINE + source);
      const el = view(node);
      await act();
      const { abs: at } = el as unknown as DrawnNode;
      const r = el.elementRect(findById(el.document, 's')!)!;
      const x = at.x + r.x + r.width / 2;
      const y = at.y + r.y + r.height / 2;
      assert.strictEqual(el.elementAtPoint(x, y)?.attribs.id, want, label);
      const { other } = await pixelsOver(result, el, 's');
      assert.strictEqual(other === 0, want === 's', `${label}: its pixels`);
      await result.unmount();
    }
  },
);

metric(
  'what an inline box an inset moves holds goes with it: another inside it, and an inline-block',
  async () => {
    const { result, node } = await render(
      POSITIONED_INLINE +
        '<p><span id="o" class="s" style="position:relative;top:20px">XX' +
        '<span id="i" style="position:relative;left:0;background:#00ff00;' +
        'color:#00ff00">XX</span>XX<i id="ib" style="display:inline-block;' +
        'width:40px;height:16px;background:#ff0000"></i></span></p>' +
        '<p id="b" class="b">XXXXXXXXXXXXXXXXXXXXXXXXXXXX</p>',
    );
    const el = view(node);
    await act();
    const { abs } = el as unknown as DrawnNode;
    for (const id of ['i', 'ib']) {
      const r = el.elementRect(findById(el.document, id)!)!;
      const at = el.elementAtPoint(
        abs.x + r.x + r.width / 2,
        abs.y + r.y + r.height / 2,
      );
      assert.strictEqual(at?.attribs.id, id);
    }
    assert.strictEqual((await pixelsOver(result, el, 'ib')).other, 0);
  },
);

metric(
  'an inline box an inset moves is cut by a box around it that clips, and a repaint of it alone draws it',
  async () => {
    // One culled by what it draws, which is not where its block is: a
    // repaint of a strip of it is none of its block's business
    const { result, node } = await render(
      POSITIONED_INLINE +
        '<div style="overflow:hidden;height:30px;width:300px">' +
        '<span id="s" class="s" style="position:relative;top:20px">XXXXXXXX' +
        '</span></div><p id="b" class="b">XXXXXXXXXXXXXXXXXXXXXXXX</p>' +
        '<p id="c" style="position:relative;top:-40px;color:#0000ff;' +
        'height:20px"></p>' +
        '<div style="height:40px"></div><p style="margin-top:0">' +
        '<span id="t" class="s" style="position:relative;top:40px">XXXXXXXX' +
        '</span></p><p class="b">XXXXXXXXXXXXXXXXXXXXXXXX</p>' +
        '<p class="b">XXXXXXXXXXXXXXXXXXXXXXXX</p>',
    );
    const el = view(node);
    await act();
    const { abs } = el as unknown as DrawnNode;
    const s = el.elementRect(findById(el.document, 's')!)!;
    const past = await pixelsIn(result.ctx, {
      x: abs.x + s.x + 2,
      y: abs.y + 31,
      width: 20,
      height: 8,
    });
    assert.ok(
      past.every((_, i) => i % 4 !== 0 || past[i] !== 255 || past[i + 2] > 0),
      'the box that clips it cut it',
    );
    const t = el.elementRect(findById(el.document, 't')!)!;
    const own = el as unknown as {
      invalidate(all: boolean, by: unknown, why: string): void;
    };
    own.invalidate(
      false,
      {
        x: abs.x + t.x + 4,
        y: abs.y + t.y + 4,
        width: t.width - 8,
        height: t.height - 8,
      },
      'props',
    );
    await act();
    assert.strictEqual((await pixelsOver(result, el, 't')).other, 0);
  },
);

metric(
  'an inline box painted among the layers is drawn as the same box on its lines is, once',
  async () => {
    // Text over its own background and under its rule, through two lines,
    // an atomic a word after it is drawn over and a selection: the same
    // layouts either way (`vertical-align: 0` lays a box's text apart and
    // moves nothing, and is on its lines), and anything of it drawn twice
    // is darker at every edge of a glyph
    const drawn = async (place: string, select: boolean) => {
      const { result, node } = await render(
        '<style>body{margin:0;font:16px/20px sans-serif}p{margin:0;width:150px}' +
          `.m{${place};background:#ffcc00;color:#203040;padding:1px 4px;` +
          'border:1px solid #806000;border-radius:4px;' +
          'text-shadow:1px 1px 0 #ff000080;text-decoration:underline}' +
          '.f{opacity:.5}' +
          'i{display:inline-block;width:30px;height:14px;background:#00a0a0;' +
          'margin-right:-20px}</style>' +
          '<p>word <span class="m">some words on <b>two</b> lines <i></i>over' +
          '</span> word</p><p>word <span class="m f">faded here</span> word' +
          '</p><p><span class="f">word <span class="m">in one</span></span></p>',
      );
      const el = view(node);
      await act();
      if (select) el.selectAll();
      const pixels = await snapshot(result, el);
      await result.unmount();
      return pixels;
    };
    for (const select of [false, true]) {
      const want = await drawn('vertical-align:0', select);
      const got = await drawn('position:relative;top:0', select);
      assert.ok(
        want.some((_, i) => i % 4 === 0 && want[i] < 100),
        'the text is drawn',
      );
      assert.strictEqual(bytesApart(got, want), 0, `selected: ${select}`);
    }
  },
);

for (const [label, named] of [
  ['', ''],
  [', where the fade is named in will-change', '#o{will-change:opacity}'],
] as const) {
  metric(
    `an inline box that stops being a layer in place keeps its text, drawn by its lines again${label}`,
    async () => {
      // A box in a faded inline box stays on its lines (`paintsApart`), and
      // a hover that fades the one around it says so with no build. Named
      // in `will-change` it says so with no gathering of the layers, which
      // one in transition or animated does at every frame: left to a layer
      // that was none now, its text was drawn by nothing
      const { result, node } = await render(
        '<style>body{margin:0;font:16px/20px sans-serif}p{margin:0}' +
          `${named}#o:hover{opacity:.5}` +
          '.m{position:relative;top:0;color:#000080}</style>' +
          '<p>word <span id="o">some <span id="m" class="m">words</span>' +
          '</span></p>',
      );
      const el = view(node);
      await act();
      const quiet = await snapshot(result, el);
      const tree = treeOf(el);
      el.setHover(...pointIn(el, 'm'));
      const hovered = await snapshot(result, el);
      assert.strictEqual(treeOf(el), tree, 'taken in place');
      assert.ok(bytesApart(hovered, quiet) > 0, 'the hover drew nothing');
      assert.strictEqual(
        bytesApart(hovered, await rebuilt(result, el)),
        0,
        'not the pixels a build draws',
      );
      el.setHover(-1, -1);
      assert.strictEqual(
        bytesApart(await snapshot(result, el), quiet),
        0,
        'and back',
      );
    },
  );
}

metric(
  'an inline box with no inset is no layer, and leaves its paragraph its one layout',
  async () => {
    // joshwcomeau.com has hundreds, to hold an absolute box each: they move
    // nowhere, and each would cost its paragraph a line at a time
    const { node } = await render(
      '<p id="a">word <span id="s" style="position:relative">word</span> word' +
        '</p>',
    );
    const el = view(node);
    await act();
    const lines = linesOf(el, 'a');
    assert.strictEqual(lines.length, 1);
    assert.strictEqual(lines[0].texts.length, 1, 'one layout');
    const a = boxOf(el, 'a') as unknown as Box;
    assert.ok(
      a.children.every((child) => !layered(a, child)),
      'no layer',
    );
  },
);

test('an empty inline box a relative offset moves is drawn where it went', async () => {
  // CSS 2.1 9.4.3. A box with no text is on its line by its edges alone,
  // and its line was told it held something moved only for a text: the
  // padding of an empty one was drawn where the line had it, its offset
  // dropped (position-relative-empty-inline.html)
  const { node } = await render(
    '<style>body{margin:0;font-size:0}div{width:100px;height:100px}</style>' +
      '<div><span style="position:relative;left:30px;top:40px;' +
      'padding:0 0 20px 50px;background:#008000"></span></div>' +
      // one inside another that moves, each by its own offset
      '<div><span style="position:relative;left:10px;top:5px">' +
      '<span style="position:relative;left:30px;top:40px;' +
      'padding:0 0 20px 50px;background:#800000"></span></span></div>' +
      // and one with text, which its line knew of already
      '<div><span style="position:relative;left:30px;top:40px;' +
      'font:10px/10px sans-serif;background:#000080">x</span></div>',
  );
  const fills = await fillsOf(view(node));
  const at = (colour: string) =>
    fills.filter((f) => f.style === colour).map((f) => [f.x, f.y, f.w, f.h]);
  assert.deepStrictEqual(at('#008000'), [[30, 40, 50, 20]]);
  assert.deepStrictEqual(at('#800000'), [[40, 145, 50, 20]]);
  const [text] = at('#000080');
  assert.deepStrictEqual([text[0], text[1] > 230], [30, true]);
});

metric(
  'an inline box a relative offset moves is moved by it once, at each width it is laid out at',
  async () => {
    // Its text comes off new lines at another width, with nothing on them,
    // and what the offset came to has to start from nothing with them: it
    // adds up as a sticky box is moved, and read on, the box was moved twice
    const { el, resize } = await renderScrolled(
      '<style>body{margin:0;font:16px/20px sans-serif}p{margin:0}</style>' +
        '<p><b id="beside">word</b> <span id="rel" style="position:relative;' +
        'top:4px">word</span></p>',
      200,
    );
    const at = (id: string) => el.elementRect(findById(el.document, id)!)!;
    const apart = () => at('rel').y - at('beside').y;
    assert.strictEqual(apart(), 4, 'at the width it started at');
    await resize(200, 300);
    assert.strictEqual(apart(), 4, 'narrower');
    await resize(200, 400);
    assert.strictEqual(apart(), 4, 'and back');
  },
);

test("a scroll container's end padding is past where the flow has a relatively offset child, as well as where it went", async () => {
  // CSS Overflow 3, 2.2: the alignment rectangle is laid out with no
  // relative offsets, and the padding is past it. A child offset far up
  // took its margin box with it, and the container scrolled no further
  // than its padding box (WPT's css-overflow/scrollable-overflow-padding)
  const { el } = await renderScrolled(
    '<style>body{margin:0}.s{width:100px;height:100px;overflow:scroll;' +
      'padding:10px 5px;line-height:0}.s>div{position:relative}</style>' +
      '<div class="s" id="down"><div style="width:0;height:200px;' +
      'margin-bottom:50px;top:-1000px"></div></div>' +
      '<div class="s" id="across"><div style="width:200px;height:0;' +
      'margin-right:50px;left:-1000px"></div></div>',
    300,
  );
  const state = (id: string) => el.scrollStateOf(findById(el.document, id)!);
  assert.strictEqual(state('down')?.height, 270);
  assert.strictEqual(state('across')?.width, 260);
});

test("a scroll container's end padding is past where the flow has a relatively offset child that a translation moved back", async () => {
  // Where the flow has a box is where neither its relative offset nor its
  // transform's translation put it: a float whose `top` took it 550px up
  // and a `translateY` 575px down sits 25px into its scroller, which does
  // not scroll. Taken back by its offset alone, it was 575px down, and the
  // scroller had that much past it (WPT's css-overflow/float-with-relpos-
  // and-transform)
  const { el } = await renderScrolled(
    '<style>body{margin:0}</style>' +
      '<div id="s" style="width:100px;height:100px;overflow:auto">' +
      '<div style="float:left;position:relative;width:50px;height:50px;' +
      'top:calc(50% - 100vh);transform:translateY(-50%) translateY(100vh)">' +
      '</div></div>',
    300,
  );
  const state = el.scrollStateOf(findById(el.document, 's')!);
  assert.strictEqual(state?.height, 100);
});

metric(
  'under a vertical-rl root a fixed box is placed in the viewport as the pane has it scrolled, and takes the option that fits there',
  async () => {
    // WPT's anchor-scroll-position-try-007 at a 400 by 300 viewport: the
    // root element's frame is no containing block of a fixed box, the
    // viewport is (CSS 2.1 9.6.1), and a scroll of the pane lays the
    // document out again
    const { el } = await renderScrolled(
      '<html style="writing-mode: vertical-rl"><style>body{margin:0;' +
        'width:800px;height:600px}#a{anchor-name:--a;width:100px;' +
        'height:100px;margin-block-start:400px;margin-inline-start:150px}' +
        '#f{position:fixed;width:100px;height:100px;position-anchor:--a;' +
        'position-try-fallbacks:--p1,--p2,--p3;' +
        'inset-block-start:anchor(end);inset-inline-start:anchor(end)}' +
        '@position-try --p1{inset:auto;inset-block-end:anchor(start);' +
        'inset-inline-start:anchor(end)}' +
        '@position-try --p2{inset:auto;inset-block-start:anchor(end);' +
        'inset-inline-end:anchor(start)}' +
        '@position-try --p3{inset:auto;inset-block-end:anchor(start);' +
        'inset-inline-end:anchor(start)}</style>' +
        '<div id="a"></div><div id="f"></div></html>',
      300,
    );
    await act();
    await act();
    const at = (id: string) => el.elementRect(findById(el.document, id)!)!;
    const where = () => {
      const a = at('a');
      const f = at('f');
      return [
        f.y + f.height === a.y
          ? 'top'
          : f.y === a.y + a.height
            ? 'bottom'
            : '?',
        f.x === a.x + a.width ? 'right' : f.x + f.width === a.x ? 'left' : '?',
      ].join(' ');
    };
    // no room to its left, nor below it, as Chrome has it
    assert.strictEqual(where(), 'top right', 'the last option, at first');
    type Pane = { scrollTo(to: { x?: number; y?: number }): void };
    const pane = paneOf(el) as unknown as Pane;
    // enough room below the anchor, and not to its left
    await act(() => pane.scrollTo({ x: el.scrollOriginX() - 150, y: 201 }));
    await act();
    await act();
    assert.strictEqual(where(), 'bottom right', 'the second, once scrolled');
  },
);

/** A box 300 by 200 positioned relative, with an anchor `--b` 60 by 30 at
 *  100, `top` down it, and what `css` and `more` say. */
function anchored(css: string, more: string, top = 20): string {
  return (
    '<style>body{margin:0}#wrap{position:relative;width:300px;height:200px}' +
    `#btn{position:absolute;left:100px;top:${top}px;width:60px;height:30px;` +
    `anchor-name:--b}${css}</style>` +
    `<div id="wrap"><div id="btn"></div>${more}</div>`
  );
}

test('an inline anchor broken around a block is all of it: its pieces, and the line the block is on', async () => {
  // WPT anchor-position-inline-008: the bounding rectangle of the anchor's
  // fragments (CSS Anchor Positioning 1, 2), the anonymous block around
  // the block it holds as wide as the line it stands in, as Chrome and
  // Firefox take it. Its first piece alone was one line of it.
  const { node } = await render(
    '<div style="font:20px/20px monospace;width:220px">' +
      '<div style="position:relative;margin-left:10px">' +
      '<span id="a" style="anchor-name:--a">dolor<div id="d" style="width:120px">sit</div>amet</span>' +
      '<span id="t" style="position:absolute;position-anchor:--a;top:anchor(top);' +
      'left:anchor(left);width:anchor-size(width);height:anchor-size(height)"></span></div></div>',
  );
  const el = view(node);
  const t = boxOf(el, 't');
  const d = boxOf(el, 'd');
  assert.equal(t.x, d.x, 'from the line the block is on');
  assert.equal(t.width, 210, 'across all of it');
  assert.ok(t.y < d.y, `from the first piece: ${t.y}, ${d.y}`);
  assert.ok(
    t.y + t.height > d.y + d.height,
    `to the last: ${t.y + t.height}, ${d.y + d.height}`,
  );
});

test('an inline box broken around blocks is the containing block of what is positioned in any of it, from its first piece', async () => {
  // CSS 2.1 10.1, item 4; WPT css-break/out-of-flow-in-multicolumn-085 to
  // 089. A filter makes the box contain the fixed box in the block it was
  // broken around, a piece after the first holds the absolute box, and
  // both are placed from where its first piece starts, as Chrome has them
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="font:20px/20px monospace;width:300px;padding:30px 0 0 40px">' +
      '<span id="s" style="filter:blur(0px);margin-left:10px">ab' +
      '<div style="height:50px"></div><div style="position:relative">' +
      '<div id="f" style="position:fixed;top:0;left:0;width:5px;height:5px"></div></div>' +
      '<div id="g" style="position:absolute;top:0;left:0;width:5px;height:5px"></div>' +
      'cd</span></div>',
  );
  const el = view(node);
  const [f, g] = ['f', 'g'].map((id) => boxOf(el, id));
  for (const [name, b] of [
    ['fixed', f],
    ['absolute', g],
  ] as const) {
    assert.equal(b.x, 50, `${name}: from the first piece's start`);
    assert.ok(b.y >= 25 && b.y < 30, `${name}: on its line: ${b.y}`);
  }
});

test('a broken inline box that is empty before its first block contains from where that block of it starts, whatever lays it out apart', async () => {
  // WPT css-break/out-of-flow-in-multicolumn-089. A filter, or an inset,
  // has the empty piece on a line of no height, and its rectangle started
  // the font's ascent above that line: in columns, in the one before
  const contained = async (css: string, columns: string) => {
    const { node } = await render(
      `<style>body{margin:0}#m{font:16px/20px serif;width:100px;height:100px;${columns}}` +
        '.a{position:absolute}#f{position:fixed;top:0;left:0;width:50px;height:200px}' +
        '</style><div id="m"><div style="height:200px"></div>' +
        `<span style="${css}"><div style="height:200px"></div><div class="a">` +
        '<div id="f"></div></div></span></div>',
    );
    const { x, y, width, height } = boxOf(view(node), 'f');
    return [x, y, width, height];
  };
  const columns = 'columns:2;column-gap:0;column-fill:auto';
  for (const css of [
    'filter:blur(0px)',
    'will-change:filter',
    'will-change:filter;position:relative;top:0',
  ]) {
    assert.deepEqual(await contained(css, ''), [0, 200, 50, 200], css);
    assert.deepEqual(await contained(css, columns), [100, 0, 100, 100], css);
  }
});

test('an anchor in a horizontal scroller in a vertical flow is followed and seen, and the scroller has its bar at the right', async () => {
  // WPT anchor-center-scroll-vertical-wm-001: the scroller is a frame in
  // the vertical flow's frame, which turns back what that one turned. What
  // clips the anchor is asked on the page, and its bar is drawn on the side
  // the page has at its right
  const { node } = await render(
    '<style>body{margin:0}#cb{position:relative;writing-mode:vertical-rl;width:400px;height:400px}' +
      '#s{writing-mode:horizontal-tb;width:400px;height:400px;overflow:auto}' +
      '#a{width:100px;height:100px;anchor-name:--a}' +
      '#t{position:absolute;position-anchor:--a;justify-self:anchor-center;left:0;width:50px;height:50px}' +
      '</style><div id="cb"><div id="s"><div style="height:100px"></div><div id="a"></div>' +
      '<div style="height:1000px"></div></div><div id="t"></div></div>',
  );
  const el = view(node);
  await act(() => el.scrollElementTo(findById(el.document, 's')!, { y: 100 }));
  await act();
  const rect = (id: string) => {
    const r = el.elementRect(findById(el.document, id)!)!;
    return [r.x, r.y, r.width, r.height];
  };
  assert.deepStrictEqual(rect('a'), [0, 0, 100, 100]);
  assert.deepStrictEqual(rect('t'), [0, 25, 50, 50]);
  assert.strictEqual(CLAMPED.has(boxOf(el, 't') as never), false, 'seen');
  const scroller = boxOf(el, 's') as unknown as Box;
  const bars = scrollBarsOf(scroller, 1);
  assert.strictEqual(bars.length, 1);
  const thumb = onPage(scroller, thumbRect(bars[0]));
  assert.ok(thumb.x > 380, `at the right: ${thumb.x}`);
  assert.ok(thumb.height > thumb.width, 'running down the page');
  assert.ok(thumb.y > 0 && thumb.y < 100, `a little way down: ${thumb.y}`);
});

test('anchor() and anchor-size() place a box against its anchor', async () => {
  const { node } = await render(
    anchored(
      '.t{position:absolute;width:20px;height:10px}' +
        '#below{top:anchor(--b bottom);left:anchor(--b left)}' +
        '#right{position-anchor:--b;left:anchor(right);top:anchor(center)}' +
        '#above{position-anchor:--b;bottom:anchor(top);right:anchor(right)}' +
        '#mid{position-anchor:--b;left:anchor(50%);top:anchor(outside)}' +
        '#sized{position-anchor:--b;width:anchor-size(width);' +
        'height:anchor-size(height);top:0;left:0}' +
        // no anchor of the name: the fallback, or `auto`
        '#lost{top:anchor(--nobody bottom, 7px);left:anchor(--nobody left)}',
      '<div class="t" id="below"></div><div class="t" id="right"></div>' +
        '<div class="t" id="above"></div><div class="t" id="mid"></div>' +
        '<div id="sized" style="position:absolute"></div>' +
        '<div class="t" id="lost"></div>',
    ),
  );
  const el = view(node);
  const at = (id: string) => {
    const b = boxOf(el, id);
    return [b.x, b.y, b.width, b.height];
  };
  assert.deepStrictEqual(at('below'), [100, 50, 20, 10]);
  assert.deepStrictEqual(at('right'), [160, 35, 20, 10]);
  // `bottom` and `right` from the containing block's far edges
  assert.deepStrictEqual(at('above'), [140, 10, 20, 10]);
  // a percentage across the anchor, and `outside` the side opposite
  assert.deepStrictEqual(at('mid'), [130, 50, 20, 10]);
  assert.deepStrictEqual(at('sized'), [0, 0, 60, 30]);
  assert.deepStrictEqual(at('lost'), [0, 7, 20, 10]);
});

test('an anchor is where its transforms, and those around it, draw it, and a transform changed in place places what is against it again', async () => {
  // CSS Anchor Positioning 1, 2: the anchor's position includes
  // transforms, by the bounding rectangle — its own, and those of the
  // boxes around it up to the anchored box's containing block
  const { node } = await render(
    anchored(
      '#btn{transform:scale(2);transform-origin:0 0}' +
        '#turned{position:absolute;left:0;top:120px;width:20px;height:40px;' +
        'transform:rotate(90deg);transform-origin:0 0}' +
        '#in{width:20px;height:40px;anchor-name:--c}' +
        '.t{position:absolute}' +
        '#below{position-anchor:--b;top:anchor(bottom);left:anchor(left);' +
        'width:anchor-size(width);height:5px}' +
        '#beside{position-anchor:--c;left:anchor(right);top:anchor(top);' +
        'width:anchor-size(width);height:anchor-size(height)}',
      '<div id="turned"><div id="in"></div></div>' +
        '<div class="t" id="below"></div><div class="t" id="beside"></div>',
    ),
  );
  const el = view(node);
  const at = (id: string) => {
    const b = boxOf(el, id);
    return [b.x, b.y, b.width, b.height];
  };
  // 60 by 30 at 100, 20, twice its size from its corner
  assert.deepStrictEqual(at('below'), [100, 80, 120, 5]);
  // a quarter turn about its corner lays 20 by 40 across, 40 by 20, to the
  // corner's left
  assert.deepStrictEqual(at('beside'), [0, 120, 40, 20]);
  const btn = findById(el.document, 'btn')!;
  // a scale for another, which is a restyle in place: the boxes stay
  btn.attribs.style = 'transform:scale(1.5)';
  await act(() =>
    el.touchDocument([
      { type: 'attributes', target: btn, attributeName: 'style' },
    ]),
  );
  assert.deepStrictEqual(at('below'), [100, 65, 90, 5], 'at the new scale');
});

test("a @position-try rule's declarations are a cascade origin of their own, over the element's normal declarations and under its !important ones and its animations, and the latest layer's rule of a name is the one it names", async () => {
  // CSS Anchor Positioning 1, 4.2: the position fallback origin, between
  // the author origin and the animation origin; and a name is cascaded as
  // an `@keyframes` name is
  const { node } = await render(
    '<style>body{margin:0}.cb{position:relative;width:100px;height:100px}' +
      // too wide for its containing block, so it takes its option
      '.t{position:absolute;left:0;top:0;width:150px;height:10px;' +
      'position-try-fallbacks:--pf}' +
      '@position-try --pf{width:50px;left:50px;top:50px}' +
      '#important{left:10px !important}' +
      '@keyframes held{from{top:20px}to{top:20px}}' +
      '#animated{animation:held 1000s paused}' +
      '@layer low,high;' +
      '@layer high{@position-try --layered{width:50px;left:30px}}' +
      '@layer low{@position-try --layered{width:50px;left:70px}}' +
      '#layered{position-try-fallbacks:--layered}</style>' +
      '<div class="cb"><div class="t" id="plain"></div></div>' +
      '<div class="cb"><div class="t" id="inline" style="left:20px"></div></div>' +
      '<div class="cb"><div class="t" id="important"></div></div>' +
      '<div class="cb"><div class="t" id="animated"></div></div>' +
      '<div class="cb"><div class="t" id="layered"></div></div>',
  );
  const el = view(node);
  // each in a containing block 100px tall, one under another
  const at = (id: string, i: number) => {
    const b = boxOf(el, id);
    return [b.x, b.y - 100 * i, b.width];
  };
  assert.deepStrictEqual(at('plain', 0), [50, 50, 50]);
  assert.deepStrictEqual(at('inline', 1), [50, 50, 50], 'over its own style');
  assert.deepStrictEqual(at('important', 2), [10, 50, 50], 'under !important');
  assert.deepStrictEqual(at('animated', 3), [50, 20, 50], 'under an animation');
  assert.deepStrictEqual(
    at('layered', 4),
    [30, 0, 50],
    "the later layer's rule, though it comes first",
  );
});

test('a transition of an anchored box runs between the lengths its anchor() and anchor-size() come to, as the default anchor changes, as the anchor moves, and as a position option is taken', async () => {
  // CSS Anchor Positioning 1, 3.2 and 6.5: an anchor() is the length it
  // comes to, and what starts a transition is that length moving, which
  // the value as written does not; held half-way by steps(2, start)
  const { node } = await render(
    '<style>body{margin:0}.cb{position:relative;width:250px;height:250px}' +
      '.a{width:100px}#a1{height:50px;anchor-name:--a1}' +
      '#a2{height:90px;anchor-name:--a2}' +
      '#t{position:absolute;width:anchor-size(width);height:anchor-size(height);' +
      'top:anchor(top);left:anchor(right);position-anchor:--a1;' +
      'transition:top 1000s steps(2,start),height 1000s steps(2,start)}' +
      '#m{position:absolute;left:60px;top:0;width:50px;height:10px;anchor-name:--m}' +
      '#u{position:absolute;top:20px;left:anchor(--m right);width:10px;height:10px;' +
      'transition:left 1000s steps(2,start)}' +
      '#f{position:absolute;top:0;left:300px;width:50px;height:50px;' +
      'transition:left 1000s steps(2,start)}' +
      '@position-try --200{left:200px}</style>' +
      '<div class="cb"><div class="a" id="a1"></div><div class="a" id="a2"></div>' +
      '<div id="t"></div></div>' +
      '<div class="cb"><div id="m"></div><div id="u"></div></div>' +
      '<div class="cb" id="fcb" style="width:400px"><div id="f"></div></div>',
  );
  const el = view(node);
  const change = async (id: string, style: string) => {
    const target = findById(el.document, id)!;
    target.attribs.style = style;
    await act(() =>
      el.touchDocument([
        { type: 'attributes', target, attributeName: 'style' },
      ]),
    );
  };
  const t = () => [boxOf(el, 't').y, boxOf(el, 't').height];
  assert.deepStrictEqual(t(), [0, 50]);
  // the default anchor: --a2 is 50 down and 90 tall
  await change('t', 'position-anchor:--a2');
  assert.deepStrictEqual(t(), [25, 70], 'half-way to --a2');
  // the anchor moves 20 across, and what is anchored to it follows half-way
  assert.strictEqual(boxOf(el, 'u').x, 110);
  await change('m', 'left:80px');
  assert.strictEqual(boxOf(el, 'u').x, 120, 'half-way to where it went');
  // a position option taken as the containing block narrows: from its own
  // 300 to the option's 200
  assert.strictEqual(boxOf(el, 'f').x, 300);
  await change('f', 'position-try-fallbacks:--200');
  await change('fcb', 'width:300px');
  assert.strictEqual(boxOf(el, 'f').x, 250, 'half-way to the option');
});

test("an animation runs an inset's anchor() and a size's anchor-size() between where each end puts the box, and a length it runs takes the place of the element's own anchor()", async () => {
  // CSS Anchor Positioning 1, 3.2: an anchor() is the length it comes to,
  // and animates as one; held half-way by steps(2, start)
  const { node } = await render(
    '<style>body{margin:0}#cb{position:relative;width:400px;height:400px}' +
      '.a{width:100px;height:100px}#a1{anchor-name:--a1}' +
      '#a2{anchor-name:--a2;width:200px}' +
      '.t{position:absolute;width:50px;height:50px;left:0}' +
      '@keyframes tops{from{top:anchor(--a1 top)}to{top:anchor(--a2 bottom)}}' +
      '@keyframes widths{from{width:anchor-size(--a1 width)}' +
      'to{width:anchor-size(--a2 width)}}' +
      '@keyframes plain{from{top:10px}to{top:30px}}' +
      '#tops{animation:tops 9999s steps(2,start)}' +
      '#widths{top:0;animation:widths 9999s steps(2,start)}' +
      '#plain{top:anchor(--a2 bottom);animation:plain 9999s steps(2,start)}' +
      '</style><div id="cb"><div class="a" id="a1"></div>' +
      '<div class="a" id="a2"></div><div class="t" id="tops"></div>' +
      '<div class="t" id="widths"></div><div class="t" id="plain"></div></div>',
  );
  const el = view(node);
  // from --a1's top at 0 to --a2's bottom at 200
  assert.strictEqual(boxOf(el, 'tops').y, 100);
  // from 100 wide to 200 wide
  assert.strictEqual(boxOf(el, 'widths').width, 150);
  // the animation's 20px, not the anchor's 200
  assert.strictEqual(boxOf(el, 'plain').y, 20);
});

test('an anchor a positioned box holds is laid out before a box anchored to it that comes first, as a browser lays them out', async () => {
  // CSS Anchor Positioning 1, 2.3: the anchor is acceptable, being in a
  // positioned box that is before the target among their containing
  // block's boxes; it is laid out with that box, as that box's
  // containing block ends its layout, before the target's does
  const { node } = await render(
    '<style>body{margin:0}.t{position:absolute;height:10px;' +
      'width:anchor-size(--a1 width)}.rel{position:relative}' +
      '#a{anchor-name:--a1;position:absolute;width:30px;height:10px}</style>' +
      '<div class="rel"><div class="t" id="first"></div><div>' +
      '<div class="rel"><div style="position:absolute"><div class="rel">' +
      '<div id="a"></div></div></div></div>' +
      '<div class="t" id="after"></div></div></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'first').width, 30);
  assert.strictEqual(boxOf(el, 'after').width, 30);
});

test("anchor-size() is a length in a box's least and greatest sizes, its insets and its margins, and an anchor() of the other axis is its fallback", async () => {
  // CSS Anchor Positioning 1, 5.1: anchor-size() is allowed in the sizing
  // properties, the insets and the margins, the axis it reads the
  // property's where it names none; one with no anchor is its fallback,
  // or the property's initial value, as getComputedStyle reads it; and
  // 3.2.1: an anchor() of a side of the other axis is invalid
  const { node } = await render(
    '<style>body{margin:0}#cb{position:relative;width:200px;height:200px}' +
      '#a{anchor-name:--a1;width:5px;height:7px}' +
      '.t{position:absolute;position-anchor:--a1}' +
      '#mn{min-width:anchor-size(width);height:1px}' +
      '#mx{max-height:anchor-size(width)}' +
      '#ins{left:anchor-size(height);top:anchor-size();width:1px;height:1px}' +
      '#mar{margin-left:anchor-size(width);margin-top:anchor-size();' +
      'left:0;top:0;width:1px;height:1px}' +
      '#cross{left:anchor(--a1 top, 13px);top:0;width:1px;height:1px}' +
      '#flow{width:100px;max-width:anchor-size(width, 28%);' +
      'margin-left:anchor-size(width, 6px)}' +
      '</style><div id="cb"><div id="a"></div>' +
      '<div class="t" id="mn"></div>' +
      '<div class="t" id="mx"><div style="height:100px"></div></div>' +
      '<div class="t" id="ins"></div><div class="t" id="mar"></div>' +
      '<div class="t" id="cross"></div><div id="flow"></div></div>',
  );
  const el = view(node);
  const at = (id: string) => {
    const b = boxOf(el, id);
    return [b.x, b.y, b.width, b.height];
  };
  const cs = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  assert.strictEqual(boxOf(el, 'mn').width, 5);
  assert.strictEqual(boxOf(el, 'mx').height, 5);
  assert.deepStrictEqual(at('ins'), [7, 7, 1, 1]);
  assert.deepStrictEqual(at('mar'), [5, 7, 1, 1]);
  assert.deepStrictEqual(
    [cs('mar')['margin-left'], cs('mar')['margin-top']],
    ['5px', '7px'],
  );
  assert.strictEqual(boxOf(el, 'cross').x, 13);
  // in the flow: the fallbacks
  assert.deepStrictEqual(
    [cs('flow')['max-width'], cs('flow')['margin-left']],
    ['28%', '6px'],
  );
});

test("what a box inherits of an anchored box's insets and sizes is what its anchor functions came to, and what a position option set", async () => {
  // CSS Anchor Positioning 1, 2.1 and 4.1: an anchor() is a length at
  // computed-value time, and an option's declarations a cascade origin, so
  // `inherit` takes what they came to (WPT anchor-inherited,
  // inherit-height-from-fallback), as getComputedStyle reads it
  const { node } = await render(
    '<style>body{margin:0}#cb{width:400px;height:400px;position:relative}' +
      '#a{width:100px;height:100px;top:10px;left:20px;position:absolute;' +
      'anchor-name:--a}' +
      '#p{position-anchor:--a;position:absolute;top:anchor(top);' +
      'left:anchor(left);width:anchor-size(width);height:anchor-size(height)}' +
      '#c{position:relative;top:inherit;left:inherit;width:inherit;' +
      'height:inherit}' +
      '#b{anchor-name:--b;width:0;height:100px}' +
      '#q{position:absolute;position-anchor:--b;position-area:left center;' +
      'position-try-fallbacks:--f;width:100px}' +
      '#d{height:inherit}' +
      '@position-try --f{position-area:right center;height:100px}' +
      '</style><div id="cb"><div id="a"></div><div id="p"><div id="c"></div>' +
      '</div></div><div style="position:relative"><div id="b"></div>' +
      '<div id="q"><div id="d"></div></div></div>',
  );
  const el = view(node);
  const at = (id: string) => {
    const b = boxOf(el, id);
    return [b.x, b.y, b.width, b.height];
  };
  assert.deepStrictEqual(at('c'), [40, 20, 100, 100]);
  const cs = el.computedStyle(findById(el.document, 'c')!)!;
  assert.deepStrictEqual(
    [cs.top, cs.left, cs.height],
    ['10px', '20px', '100px'],
  );
  assert.deepStrictEqual(at('q').slice(2), [100, 100]);
  assert.strictEqual(boxOf(el, 'd').height, 100);
});

test("an anchor()'s or an anchor-size()'s fallback may hold calls of its own, which find their anchors", async () => {
  // WPT css-anchor-position/anchor-query-fallback: a call with no anchor,
  // or reading a side of the other axis, comes to its fallback, and one
  // with calls in it comes to what they do — alone, or in a math function
  const { node } = await render(
    '<style>body{margin:0}#cb{position:relative;width:300px;height:300px}' +
      '#a1{anchor-name:--a1;position:absolute;left:0;top:0;' +
      'width:100px;height:50px}' +
      '#a2{anchor-name:--a2;position:absolute;left:0;top:100px;' +
      'width:100px;height:50px}' +
      '.t{position:absolute;width:1px;height:1px}</style>' +
      '<div id="cb"><div id="a1"></div><div id="a2"></div>' +
      '<div class="t" id="lone" style="top: anchor(--a1 left, anchor(--a2 top))"></div>' +
      '<div class="t" id="calc" style="top: anchor(--a1 left, calc((anchor(--a1 bottom) + anchor(--a2 top)) / 2))"></div>' +
      '<div class="t" id="deep" style="left: calc(anchor(--x left, calc(anchor(--x left, 20%) + 20px)) + 20px)"></div>' +
      '<div class="t" id="size" style="height: anchor-size(--x height, anchor-size(--a1 width))"></div>' +
      '</div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'lone').y, 100);
  assert.strictEqual(boxOf(el, 'calc').y, 75);
  assert.strictEqual(boxOf(el, 'deep').x, 100);
  assert.strictEqual(boxOf(el, 'size').height, 100);
});

test("getComputedStyle reads a box's insets against the cells of the position-area it was placed in", async () => {
  // CSS Anchor Positioning 1, 3.1.1: the cells are its containing block
  // (WPT position-area-anchor-getComputedStyle)
  const { node } = await render(
    '<style>#cb{width:200px;height:200px;border:5px solid;position:relative}' +
      '#a{anchor-name:--a;width:50px;height:50px;margin-left:75px}' +
      '.p{position:absolute;position-anchor:--a;width:25px;height:25px}' +
      '#tr{bottom:anchor(top);left:anchor(right);position-area:top right}' +
      '#bl{top:anchor(bottom);right:anchor(left);position-area:bottom left}' +
      '</style><div id="cb"><div style="height:75px"></div><div id="a"></div>' +
      '<div class="p" id="tr"></div><div class="p" id="bl"></div></div>',
  );
  const el = view(node);
  const cs = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  assert.deepStrictEqual(
    [cs('tr').bottom, cs('tr').left, cs('bl').top, cs('bl').right],
    ['0px', '0px', '0px', '0px'],
  );
});

test('an anchor in the top layer is no anchor of a box laid out before it', async () => {
  // 2.3: what is in the top layer is laid out after everything that is
  // not, in the order it went in
  const { node } = await render(
    '<style>body{margin:0}dialog{margin:0;border:0;padding:0;inset:auto}' +
      '#d{position:absolute;left:200px;top:300px;width:100px;height:100px;' +
      'anchor-name:--a}' +
      '#t{position:fixed;position-anchor:--a;top:anchor(bottom, 20px);' +
      'left:anchor(left, 30px);width:10px;height:10px}' +
      '</style><dialog id="d" open></dialog><div id="t"></div>',
  );
  const el = view(node);
  // open in the page, an anchor like any
  assert.deepStrictEqual([boxOf(el, 't').x, boxOf(el, 't').y], [200, 400]);
  const d = findById(el.document, 'd')!;
  setModal(d, true);
  el.touchDocument([
    { type: 'attributes', target: d, attributeName: '-rx-modal' },
    { type: 'attributes', target: d, attributeName: 'open' },
  ] as never);
  await act();
  assert.deepStrictEqual(
    [boxOf(el, 't').x, boxOf(el, 't').y],
    [30, 20],
    'the fallbacks',
  );
});

test('a ::before or an ::after is an anchor, as its element is', async () => {
  // CSS Anchor Positioning 1, 2.1: anchor-name applies to every element,
  // and to the tree-abiding pseudo-elements
  const { node } = await render(
    '<style>body{margin:0}.cb{position:relative;width:200px;height:200px}' +
      '#one::before,#two::after{display:block;width:100px;height:50px;content:""}' +
      '#one::before{anchor-name:--a}#two::after{anchor-name:--b}' +
      '.t{position:absolute;width:10px;height:10px;left:anchor(right);top:anchor(bottom)}' +
      '#ta{position-anchor:--a}#tb{position-anchor:--b}</style>' +
      '<div class="cb"><div id="one"></div><div class="t" id="ta"></div></div>' +
      '<div class="cb"><div id="two">x</div><div class="t" id="tb"></div></div>',
  );
  const el = view(node);
  const at = (id: string) => [boxOf(el, id).x, boxOf(el, id).y];
  assert.deepStrictEqual(at('ta'), [100, 50]);
  // the ::after after the line of text the element holds
  const text = boxOf(el, 'two');
  assert.deepStrictEqual(at('tb'), [100, text.y + text.height]);
});

test('a ::before or an ::after is anchored to its element, its implicit anchor, for auto, and for normal in a position-area', async () => {
  // CSS Anchor Positioning 1, 2.2 and `position-anchor`: `normal` is
  // `auto` in a `position-area` and `none` without; and no name is needed,
  // in a document with no `anchor-name` anywhere
  const { node } = await render(
    '<style>body{margin:0}' +
      '.a{margin:20px 0 0 50px;width:100px;height:40px}' +
      '.a::before,.a::after{content:"";position:absolute;width:10px;height:10px}' +
      '#auto::before{position-anchor:auto;left:anchor(right);top:anchor(bottom)}' +
      '#auto::after{position-anchor:auto;position-area:top left}' +
      '#normal::before{position-area:bottom center}' +
      // no default anchor: the fallback
      '#normal::after{left:anchor(right, 7px);top:anchor(top, 9px)}' +
      '#none::before{position-anchor:none;position-area:top left;left:3px;top:4px}' +
      '</style><div class="a" id="auto"></div><div class="a" id="normal"></div>' +
      '<div class="a" id="none"></div>',
  );
  const el = view(node);
  const pseudo = (id: string, which: string) => {
    const b = boxOf(el, id).children.find(
      (box) => (box as LaidBox & { pseudo?: string }).pseudo === which,
    )!;
    return [b.x, b.y];
  };
  assert.deepStrictEqual(pseudo('auto', 'before'), [150, 60]);
  assert.deepStrictEqual(pseudo('auto', 'after'), [40, 10]);
  assert.deepStrictEqual(pseudo('normal', 'before'), [95, 120]);
  assert.deepStrictEqual(pseudo('normal', 'after'), [7, 9]);
  assert.deepStrictEqual(pseudo('none', 'before'), [3, 4]);
});

test("a box is placed against where its anchor's relative offset moved it", async () => {
  // CSS Anchor Positioning 1, 2: an anchor's box is where layout put it,
  // relative positioning included, which is applied after the boxes
  // positioned against it are laid out; the anchor's and the boxes'
  // around it below the containing block, which move only the anchor
  const { node } = await render(
    '<style>body{margin:0}#cb{position:relative;width:400px;height:400px}' +
      '#wrap{position:relative;left:10px}' +
      '#a{position:relative;top:100px;left:100px;width:100px;height:100px;anchor-name:--a}' +
      '.t{position:absolute;position-anchor:--a;width:100px;height:200px}' +
      '#by{top:anchor(bottom);left:anchor(right)}' +
      // a fallback tried against the anchor where it is: above, it would
      // leave the containing block, and below it fits
      '#area{position-area:top center;position-try-fallbacks:flip-block}</style>' +
      '<div id="cb"><div id="wrap"><div id="a"></div></div>' +
      '<div class="t" id="by"></div><div class="t" id="area"></div></div>',
    500,
  );
  const el = view(node);
  const at = (id: string) => [boxOf(el, id).x, boxOf(el, id).y];
  assert.deepStrictEqual(at('by'), [210, 200]);
  assert.deepStrictEqual(at('area'), [110, 200]);
});

test('an anchor name, a position option name and anchor-scope are of the tree their rule was written in', async () => {
  // CSS Anchor Positioning 1, 2.1 and 2.4, CSS Shadow 1, 3.5: two shadow
  // trees' `--a` are two names; a shadow tree's reference does not find
  // the page's name on its host; a `@position-try` is looked for in the
  // tree whose rule named it and the trees around it; and an
  // `anchor-scope` set through `::part()` scopes the page's names in the
  // part, slotted ones included
  const tree = (n: number) =>
    `<div class="host" id="h${n}"><template shadowrootmode="open"><style>` +
    'div{width:100px;height:100px}.a{anchor-name:--a}' +
    '.t{position:fixed;left:anchor(--a left);top:anchor(--a bottom)}' +
    `</style><div class="a"></div><div class="t" id="t${n}"></div>` +
    '</template></div>';
  const { node } = await render(
    '<style>body{margin:0}.host{width:100px;height:100px}#h2{margin-left:200px}' +
      '@position-try --doc{left:100px}' +
      '.abs{position:absolute;width:10px;height:10px;left:999999px}' +
      '#doc-own{position-try-fallbacks:--own}' +
      '#scoped::part(scope){anchor-scope:--s}' +
      '#s{anchor-name:--s;width:10px;height:10px}' +
      '#under{position:absolute;top:anchor(--s bottom, 1px);width:5px;height:5px}' +
      '</style>' +
      tree(1) +
      tree(2) +
      '<div id="named" style="anchor-name:--h"><template shadowrootmode="open">' +
      '<style>div{position:absolute;left:anchor(--h left, 37px)}</style>' +
      '<div id="in"></div></template></div>' +
      '<div id="tries"><template shadowrootmode="open"><style>' +
      '@position-try --own{left:200px}' +
      '.abs{position:absolute;width:10px;height:10px;left:999999px}' +
      '#own{position-try-fallbacks:--own}#doc{position-try-fallbacks:--doc}' +
      '</style><div class="abs" id="own"></div><div class="abs" id="doc"></div>' +
      '</template></div><div class="abs" id="doc-own"></div>' +
      '<div id="s"></div><div id="scoped" style="position:relative">' +
      '<template shadowrootmode="open"><div part="scope"><slot></slot></div>' +
      '</template><div id="under"></div></div>',
  );
  const el = view(node);
  const at = (id: string) => [boxOf(el, id).x, boxOf(el, id).y];
  assert.deepStrictEqual(at('t1'), [0, 100]);
  assert.deepStrictEqual(at('t2'), [200, 200]);
  assert.strictEqual(boxOf(el, 'in').x, 37, 'the fallback');
  assert.strictEqual(boxOf(el, 'own').x, 200);
  assert.strictEqual(boxOf(el, 'doc').x, 100, 'from the tree around it');
  assert.strictEqual(boxOf(el, 'doc-own').x, 999999, "not a shadow tree's");
  const under = boxOf(el, 'under');
  const scoped = boxOf(el, 'scoped');
  assert.strictEqual(under.y - scoped.y, 1, 'scoped away: the fallback');
});

test('anchor-scope keeps an anchor name to the boxes inside the element that scopes it', async () => {
  // CSS Anchor Positioning 1, 2.4: the nearest element around the anchor,
  // itself included, that scopes its name, by the name or by `all`, has
  // to hold the box that looks for it as well
  const scoped = (body: string) =>
    '<style>body{margin:0}main{position:relative;width:100px;height:100px;border-top:1px solid}' +
    '.all{anchor-scope:all}.sa{anchor-scope:--a}.sb{anchor-scope:--b}' +
    '.anchor{anchor-name:--a;height:10px;margin-top:20px}' +
    '#t{position:absolute;position-anchor:--a;top:anchor(bottom);width:5px;height:5px}</style>' +
    `<main>${body}</main>`;
  const top = async (body: string) =>
    boxOf(view((await render(scoped(body), 300)).node), 't').y;
  const t = '<div id="t"></div>';
  // the element that names the anchor scopes it as well
  assert.strictEqual(
    await top(`<div class="sa anchor">${t}</div>`),
    31,
    'scoped by itself',
  );
  // outside, the box finds none, and stays where the flow had it
  assert.strictEqual(
    await top(`${t}<div class="sa"><div class="anchor"></div></div>`),
    1,
  );
  assert.strictEqual(
    await top(`${t}<div class="all"><div class="anchor"></div></div>`),
    1,
  );
  // another name's scope is no matter
  assert.strictEqual(
    await top(`${t}<div class="sb"><div class="anchor"></div></div>`),
    31,
  );
  assert.strictEqual(
    await top(`<div class="all"><div class="anchor"></div>${t}</div>`),
    31,
  );
});

test('a box anchored to something a scroller scrolls moves with it, on the axes its anchors share that scroller, and only an anchor laid out before it is one', async () => {
  const { node } = await render(
    '<style>body{margin:0}#cb{position:relative;width:400px;height:400px}' +
      '#s{width:100px;height:100px;overflow:scroll;position:relative}' +
      '#space{width:300px;height:300px}' +
      '.a{position:absolute;width:20px;height:20px}' +
      '#a1{anchor-name:--a1;left:10px;top:50px}' +
      '.t{position:absolute;width:10px;height:10px}' +
      // both axes against the default anchor
      '#t1{position-anchor:--a1;left:anchor(right);top:anchor(top)}' +
      // across against it, down against the scroller itself
      '#t2{position-anchor:--a1;left:anchor(right);top:anchor(--s bottom)}' +
      '#s{anchor-name:--s}' +
      // a later absolute box of the same name is laid out after it
      '#late{anchor-name:--a1;position:absolute;left:300px;top:300px;width:5px;height:5px}' +
      '</style><div id="cb"><div id="s"><div id="space"></div>' +
      '<div class="a" id="a1"></div></div>' +
      '<div class="t" id="t1"></div><div class="t" id="t2"></div>' +
      '<div id="late"></div></div>',
  );
  const el = view(node);
  const at = (id: string) => {
    const b = boxOf(el, id);
    return [b.x, b.y];
  };
  assert.deepStrictEqual(at('t1'), [30, 50], 'against #a1, not #late');
  assert.deepStrictEqual(at('t2'), [30, 100]);
  el.scrollElementTo(findById(el.document, 's')!, { x: 5, y: 20 });
  assert.deepStrictEqual(at('a1'), [5, 30]);
  assert.deepStrictEqual(at('t1'), [25, 30], 'with its anchor');
  assert.deepStrictEqual(at('t2'), [25, 100], 'across only');
});

test('a box anchored across a scroll follows it on an axis only where its anchors share the scroll container for that axis, as WPT has it', async () => {
  // #inner clips across and scrolls down, so across the two anchors are
  // in #outer both, and down they are not
  const { node } = await render(
    '<style>body{margin:0}.s{position:relative;width:200px;height:200px;overflow:scroll}' +
      '#inner{overflow-x:clip;overflow-y:scroll}' +
      '.space{width:500px;height:500px}' +
      '.a{position:absolute;top:100px;left:100px;width:10px;height:10px}' +
      '#d{anchor-name:--d}#t{anchor-name:--t}' +
      '#p{position:absolute;width:10px;height:10px;position-anchor:--d;' +
      'top:anchor(--t top);left:anchor(--t left)}' +
      '</style><div id="cb" style="position:relative">' +
      '<div class="s" id="outer"><div class="s" id="inner">' +
      '<div class="space"></div><div class="a" id="d"></div></div>' +
      '<div class="space"></div><div class="a" id="t"></div></div>' +
      '<div id="p"></div></div>',
  );
  const el = view(node);
  const at = (id: string) => {
    const b = boxOf(el, id);
    return [b.x, b.y];
  };
  assert.deepStrictEqual(at('p'), [100, 100]);
  el.scrollElementTo(findById(el.document, 'outer')!, { x: 50, y: 50 });
  assert.deepStrictEqual(at('p'), [50, 100], 'across only');
});

test('position-visibility hides a box whose anchor a scroll cuts away, or that overflows its containing block, with what it holds', async () => {
  const { node } = await render(
    '<style>body{margin:0}#s{width:300px;height:100px;overflow:hidden scroll}' +
      '#a{anchor-name:--a;height:100px}#space{height:100px}' +
      '.t{position:absolute;position-anchor:--a;position-area:bottom;width:50px;height:50px}' +
      '#always{position-visibility:always}' +
      '#cb{position:relative;width:200px;height:120px}' +
      '#b{anchor-name:--b;width:50px;height:100px}' +
      '#over{position:absolute;position-anchor:--b;position-area:bottom;' +
      'width:50px;height:50px;position-visibility:no-overflow}' +
      '</style><div id="s"><div id="a"></div><div id="space"></div>' +
      '<div class="t" id="seen"><div id="inner" style="position:absolute;z-index:1"></div></div>' +
      '<div class="t" id="always"></div></div>' +
      '<div id="cb"><div id="b"></div><div id="over"></div></div>',
  );
  const el = view(node);
  const hidden = (id: string) => CLAMPED.has(boxOf(el, id) as never);
  assert.strictEqual(hidden('seen'), false);
  // the anchor is 100 tall, and 70 of the 100 its containing block has
  // under it are what the box needs: it overflows
  assert.strictEqual(hidden('over'), true, 'no-overflow');
  el.scrollElementTo(findById(el.document, 's')!, { y: 100 });
  assert.strictEqual(hidden('seen'), true, 'its anchor scrolled away');
  assert.strictEqual(hidden('always'), false, 'always is always');
  el.scrollElementTo(findById(el.document, 's')!, { y: 50 });
  assert.strictEqual(hidden('seen'), false, 'and back');
});

test('a box anchored to an anchored box a scroll moves moves with it, and one anchored to a sticky box with where it sticks', async () => {
  // CSS Anchor Positioning 1, 3.3: a default anchor's remembered scroll
  // offset takes in what moves it with a scroll — a default scroll shift
  // of its own, where it is anchored itself (a chain), and `position:
  // sticky` — and a box anchored to it moves with it
  const { node } = await render(
    '<style>body{margin:0}div{width:100px;height:100px}' +
      '#s{overflow:scroll}#a{anchor-name:--a1;height:20px}' +
      '#one{position:absolute;position-anchor:--a1;left:anchor(left);' +
      'top:anchor(bottom);anchor-name:--a2}' +
      '#two{position:absolute;position-anchor:--a2;left:anchor(left);' +
      'top:anchor(bottom)}' +
      '#k{overflow:scroll;position:absolute;left:200px;top:0}' +
      '#stuck{anchor-name:--s;position:sticky;top:0;height:20px}' +
      '#under{position:absolute;position-anchor:--s;left:anchor(left);' +
      'top:anchor(bottom);height:10px}' +
      '</style><div id="s"><div style="height:230px"></div><div id="a"></div>' +
      '<div style="height:230px"></div></div>' +
      '<div id="one"></div><div id="two"></div>' +
      '<div id="k"><div style="height:50px"></div><div id="stuck"></div>' +
      '<div style="height:300px"></div></div><div id="under"></div>',
  );
  const el = view(node);
  const top = (id: string) => boxOf(el, id).y;
  assert.deepStrictEqual([top('one'), top('two')], [250, 350]);
  el.scrollElementTo(findById(el.document, 's')!, { y: 200 });
  assert.deepStrictEqual([top('one'), top('two')], [50, 150], 'the chain');
  assert.strictEqual(top('under'), 70);
  // scrolled past where it sticks: held at the scroller's top, and the
  // box below it with it
  el.scrollElementTo(findById(el.document, 'k')!, { y: 200 });
  assert.deepStrictEqual([top('stuck'), top('under')], [0, 20]);
});

test('position-visibility hides a box whose anchor is not seen: hidden by visibility, or in a box it hides', async () => {
  // 5.4: `anchors-visible` asks whether the default anchor is visible, so
  // a box anchored inside one `position-visibility` hid goes with it, and
  // `visibility` hiding the anchor hides it, and showing it shows it
  const { node } = await render(
    '<style>body{margin:0}#s{overflow:hidden scroll;width:300px;height:100px}' +
      '#a1{anchor-name:--a1;width:100px;height:100px}.space{height:100px}' +
      '.t{position:absolute;top:0;left:0;position-area:bottom;width:100px;' +
      'height:50px}#chained{position-anchor:--a1}' +
      '#a2{anchor-name:--a2;height:50px}#target{position-anchor:--a2}' +
      '#hid{visibility:hidden}#h{anchor-name:--h;height:20px}' +
      '#shy{position:absolute;position-anchor:--h;position-area:bottom;' +
      'width:20px;height:20px}' +
      '</style><div id="s"><div id="a1"></div><div class="space"></div>' +
      '<div class="t" id="chained"><div id="a2"></div></div>' +
      '<div class="t" id="target"></div></div>' +
      '<div id="hid"><div id="h"></div></div><div id="shy"></div>',
  );
  const el = view(node);
  const hidden = (id: string) => CLAMPED.has(boxOf(el, id) as never);
  assert.deepStrictEqual([hidden('chained'), hidden('target')], [false, false]);
  el.scrollElementTo(findById(el.document, 's')!, { y: 100 });
  assert.deepStrictEqual(
    [hidden('chained'), hidden('target')],
    [true, true],
    'its anchor in a box hidden with its own anchor',
  );
  assert.strictEqual(hidden('shy'), true, 'visibility: hidden');
  // and shown by a restyle that shows its anchor
  const hid = findById(el.document, 'hid') as unknown as {
    attribs: Record<string, string>;
  };
  hid.attribs.style = 'visibility:visible';
  await act(() =>
    el.touchDocument([
      { type: 'attributes', target: hid as never, attributeName: 'style' },
    ]),
  );
  await act();
  assert.strictEqual(hidden('shy'), false, 'shown');
});

test('a box anchored to something a scroller scrolls tries its position options again where a scroll leaves it overflowing, and keeps the one it has while it fits', async () => {
  // WPT anchor-scroll-position-try-001: the box keeps the option it was
  // last placed by while that fits, shifted by the scroll (CSS Anchor
  // Positioning 1, 6.5.1.1), and where it does not, each other option is
  // tried where the anchor is now (6.5) — its own first
  const { node } = await render(
    '<style>body{margin:0}#cb{position:relative;width:400px;height:399px;transform:scale(1)}' +
      '#s{width:400px;height:400px;overflow:scroll}' +
      '#a{width:100px;height:100px;anchor-name:--a;margin:300px 275px 300px 150px}' +
      '#t{position:absolute;width:100px;height:100px;position-anchor:--a;' +
      'position-try-fallbacks:--left, --right;left:anchor(left);bottom:anchor(top)}' +
      '@position-try --left { right: anchor(left); top: anchor(top); bottom: auto; left: auto }' +
      '@position-try --right { left: anchor(right); top: anchor(top); bottom: auto }' +
      '</style><div id="cb"><div id="s"><div id="a"></div></div><div id="t"></div></div>',
    600,
  );
  const el = view(node);
  const side = () => {
    const a = boxOf(el, 'a');
    const t = boxOf(el, 't');
    if (t.y + t.height === a.y && t.x === a.x) return 'top';
    if (t.x + t.width === a.x && t.y === a.y) return 'left';
    if (t.x === a.x + a.width && t.y === a.y) return 'right';
    return `nowhere: ${t.x},${t.y} by ${a.x},${a.y}`;
  };
  const scroller = findById(el.document, 's')!;
  const scrolled = async (x: number, y: number) => {
    el.scrollElementTo(scroller, { x, y });
    // the layout that tries them is the next frame's
    await act();
    return side();
  };
  assert.strictEqual(side(), 'top');
  assert.strictEqual(await scrolled(0, 200), 'top', 'touching the top');
  assert.strictEqual(await scrolled(0, 201), 'left', 'over it by a pixel');
  assert.strictEqual(await scrolled(0, 1), 'left', 'which still fits');
  assert.strictEqual(await scrolled(0, 0), 'top', 'which no longer does');
  assert.strictEqual(await scrolled(51, 249), 'right');
});

test('a box anchored in a scroller a transform scales follows its anchor as far as the scale carries the scroll, a sticky one too', async () => {
  // WPT transform-018..023: the default scroll shift is where the scroll
  // moves the anchor on the box's page, through the scroller's transform
  // (CSS Anchor Positioning 1, 3.3)
  const { node } = await render(
    '<style>body{margin:0}#s{overflow:hidden;width:200px;height:200px;' +
      'transform-origin:top left;transform:scale(2)}' +
      '.a{width:20px;height:30px}#a{anchor-name:--a}' +
      '#b{anchor-name:--b;position:sticky;top:0}' +
      '.t{position:absolute;width:10px;height:10px;top:anchor(top);left:anchor(right)}' +
      '#ta{position-anchor:--a}#tb{position-anchor:--b}</style>' +
      '<div id="s"><div style="height:100px"></div><div class="a" id="a"></div>' +
      '<div style="height:20px"></div><div class="a" id="b"></div>' +
      '<div style="height:1000px"></div></div>' +
      '<div class="t" id="ta"></div><div class="t" id="tb"></div>',
    600,
  );
  const el = view(node);
  const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
  const beside = (t: string, a: string) => {
    const at = rect(a);
    const by = rect(t);
    return [by.x - (at.x + at.width), by.y - at.y];
  };
  const scroller = findById(el.document, 's')!;
  assert.deepStrictEqual(beside('ta', 'a'), [0, 0]);
  assert.deepStrictEqual(beside('tb', 'b'), [0, 0]);
  for (const y of [40, 100, 160, 0]) {
    el.scrollElementTo(scroller, { x: 0, y });
    await act();
    assert.deepStrictEqual(beside('ta', 'a'), [0, 0], `scrolled ${y}`);
    assert.deepStrictEqual(beside('tb', 'b'), [0, 0], `stuck, at ${y}`);
  }
});

test('a box with a default anchor in a scroll container is placed in its scrollable containing block, and one without in its padding box', async () => {
  // WPT scrollable-containing-block-*: CSS Anchor Positioning 1, 2.4 and
  // CSS Position 4, 2.1 — the padding edge of the scrollable overflow area,
  // relative offsets and transforms of what it holds left out
  const { node } = await render(
    '<style>body{margin:0}.s{overflow:hidden;position:relative;width:80px;height:80px;' +
      'border:3px solid;padding:10px}.f{min-width:180px;min-height:180px}' +
      '.r{position:relative;left:20px;top:40px}.a{anchor-name:--a}' +
      '.t{position:absolute;inset:0}</style>' +
      '<div class="s"><div class="f r"><div class="a"></div></div>' +
      '<div class="t" id="anchored" style="position-anchor:--a"></div>' +
      '<div class="t" id="plain"></div></div>' +
      '<div class="s" id="s2" style="display:flex;flex-direction:column-reverse">' +
      '<div class="f"><div class="a" style="anchor-name:--b"></div></div>' +
      '<div class="t" id="up" style="position-anchor:--b"></div></div>',
    600,
  );
  const el = view(node);
  const size = (id: string) => {
    const b = boxOf(el, id);
    return [b.width, b.height];
  };
  assert.deepStrictEqual(size('anchored'), [200, 200]);
  assert.deepStrictEqual(size('plain'), [100, 100]);
  assert.deepStrictEqual(size('up'), [200, 200]);
  // past the top of the padding box, where the content is
  const s = boxOf(el, 'up').y - (boxOf(el, 's2').y + 3);
  assert.strictEqual(s, -100, 'grown up the page');
});

test('an anchored box past what its containing block shows is held to where the document can be scrolled, and not to the viewport', async () => {
  // WPT position-area-overflow-icb-001 and -004: the overflow limit rect
  // reaches without end down a document's scroll, and over the document's
  // scrollable overflow area for a fixed box anchored in it (CSS Box
  // Alignment 3, 4.4.1.2)
  const doc = (position: string) =>
    '<!doctype html><html><head><style>html{height:150vh}body{margin:0}' +
    '#a{anchor-name:--a;position:absolute;top:50%;left:50%;width:40px;height:40px}' +
    `#t{position:${position};position-anchor:--a;position-area:bottom center;` +
    'width:10px;height:60vh}</style></head><body><div id="a"></div><div id="t"></div>';
  for (const position of ['absolute', 'fixed']) {
    const { node } = await render(doc(position), 400);
    const el = view(node);
    const a = boxOf(el, 'a');
    assert.strictEqual(
      boxOf(el, 't').y,
      a.y + a.height,
      `${position}: below its anchor, not pushed up`,
    );
  }
});

test('anchor-valid hides a box that refers to a default anchor it has none of, no-overflow one with no anchor at all, and an anchor scoped by a display: contents element or in an inline containing block is found as by a box', async () => {
  // WPT position-visibility-anchor-valid-001, -no-overflow-without-anchor,
  // anchor-scope-display-contents, -anchors-visible-inline-cb, and
  // position-anchor: match-parent (CSS Anchor Positioning 1, 2.4, 5.4)
  const { node } = await render(
    '<style>body{margin:0}.cb{position:relative;width:100px;height:100px}' +
      '.t{position:absolute;width:20px;height:20px}' +
      '.v{position-visibility:anchor-valid}' +
      '.scope{anchor-scope:--s;display:contents}</style>' +
      '<div class="cb"><div style="anchor-name:--a;height:10px"></div>' +
      '<div class="t v" id="good" style="position-anchor:--a;top:anchor(bottom)"></div>' +
      '<div class="t v" id="lost" style="position-anchor:--gone;top:anchor(bottom,5px)"></div>' +
      '<div class="t v" id="named" style="position-anchor:--gone;top:anchor(--a bottom)"></div>' +
      '<div class="t" id="over" style="position-visibility:no-overflow;top:90px"></div></div>' +
      '<div class="cb" id="c2"><div class="scope"><div style="anchor-name:--s;height:30px"></div></div>' +
      '<div class="t" id="scoped" style="position-anchor:--s;top:anchor(bottom,7px)"></div></div>' +
      '<div class="cb"><span style="position:relative" id="span">' +
      '<div><div style="anchor-name:--i;width:50px;height:40px"></div></div>' +
      '<div class="t" id="inline" style="position-anchor:--i;top:anchor(top);left:anchor(right)"></div>' +
      '</span></div>' +
      '<div class="cb"><div id="m" style="anchor-name:--m;height:15px"></div>' +
      '<div style="position:fixed;position-anchor:--m;inset:0">' +
      '<div class="t" id="matched" style="position:fixed;position-anchor:match-parent;top:anchor(bottom,3px)"></div>' +
      '</div></div>',
    400,
  );
  const el = view(node);
  const hidden = (id: string) => CLAMPED.has(boxOf(el, id) as never);
  assert.strictEqual(hidden('good'), false, 'its default anchor is there');
  assert.strictEqual(hidden('lost'), true, 'it refers to one that is not');
  assert.strictEqual(hidden('named'), false, 'it refers to none by default');
  assert.strictEqual(hidden('over'), true, 'over its containing block');
  // the scope keeps the name in, and the fallback is taken
  assert.strictEqual(boxOf(el, 'scoped').y - boxOf(el, 'c2').y, 7);
  // inside the inline's element, if not its box: placed by it
  const anchor = boxOf(el, 'inline');
  assert.strictEqual(anchor.x, 50);
  // the parent's default anchor, 15px tall
  const m = boxOf(el, 'm');
  assert.strictEqual(boxOf(el, 'matched').y, m.y + m.height);
});

/** A document in a pane 400 by 200 that scrolls it. */
async function paned(source: string) {
  let handle: ReturnType<typeof useHtmlHandle> | null = null;
  function Doc() {
    handle = useHtmlHandle();
    return h(Html, {
      source,
      partial: false,
      ref: handle.ref,
      'data-testname': 'doc',
    });
  }
  const result = await renderX11(
    h(
      'box',
      {
        'data-testname': 'pane',
        style: { width: 400, height: 200, overflow: 'scroll' },
      },
      h(Doc),
    ),
    { width: 440, height: 300, fonts: FONTS! },
  );
  await act();
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const pane = screen.getByTestName('pane') as DrawnNode & {
    scrollTo(y: number): void;
  };
  const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
  const scrolled = async (y: number) => {
    await act(async () => pane.scrollTo(y));
    await act();
  };
  /** Set elements' `style` attributes, and tell the document so at once. */
  const restyled = async (styles: Record<string, string>) => {
    const changes = Object.entries(styles).map(([id, style]) => {
      const target = findById(el.document, id)!;
      target.attribs.style = style;
      return { type: 'attributes' as const, target, attributeName: 'style' };
    });
    await act(() => handle!.refresh(changes));
    await act();
  };
  const styled = (id: string, style: string) => restyled({ [id]: style });
  /** Tell the document what was changed in it. */
  const told = async (changes: HtmlChange[]) => {
    await act(() => handle!.refresh(changes));
    await act();
  };
  return { el, rect, scrolled, styled, restyled, told, result };
}

/** The pane's pixels, as the window has them. */
async function paneShot(
  result: Awaited<ReturnType<typeof render>>['result'],
): Promise<Uint8ClampedArray> {
  await act();
  return new Promise((ok, fail) =>
    (
      result.ctx as unknown as {
        getImageData(
          x: number,
          y: number,
          w: number,
          h: number,
          cb: (e: unknown, d: { data: Uint8ClampedArray }) => void,
        ): void;
      }
    ).getImageData(0, 0, 400, 200, (e, d) => (e ? fail(e) : ok(d.data))),
  );
}

/** `paneShot` once the document is built again and painted whole. */
async function paneRebuilt(
  result: Awaited<ReturnType<typeof render>>['result'],
  el: HtmlViewNode,
): Promise<Uint8ClampedArray> {
  (el as unknown as { _invalidate(stale: number): void })._invalidate(2);
  return paneShot(result);
}

/** Set the first text in an element, and the record of it. */
function written(el: HtmlViewNode, id: string, text: string): HtmlChange {
  const node = findById(el.document, id)!.children[0] as unknown as {
    data: string;
  };
  node.data = text;
  return {
    type: 'characterData',
    target: node as unknown as Extract<
      HtmlChange,
      { type: 'characterData' }
    >['target'],
  };
}

/** Set an element's `style` attribute, and the record of it. */
function styledSo(el: HtmlViewNode, id: string, style: string): HtmlChange {
  const target = findById(el.document, id)!;
  target.attribs.style = style;
  return { type: 'attributes', target, attributeName: 'style' };
}

/** A page tall enough to scroll by 100 past a wrapper `#c` at its top, with
 *  `#f` fixed at the viewport's corner, and a marker `#m` the scroll brings
 *  to (110, 90): read first, a frame that never followed the scroll shows. */
const BEHIND = (css: string, body: string) =>
  '<!doctype html><style>body{margin:0;height:900px;background:#fff}' +
  '#f{position:fixed;top:0;left:0;width:50px;height:40px;background:#c00}' +
  '#m{position:absolute;top:180px;left:100px;width:20px;height:20px;' +
  `background:#0c0}${css}</style>${body}<div id="m"></div>`;

const WRAPPED = '<div id="c"><div id="f"></div></div>';

metric(
  'a box fixed to the viewport in a wrapper that makes a stacking context is painted once the page has scrolled past the wrapper',
  async () => {
    // the wrapper's ink was laid out with the viewport at the document's
    // top, so a paint of the viewport scrolled past it passed it over, and
    // the box with it. An opacity is half red over the white behind it
    const half = '#e68080';
    const cases: [string, string, string][] = [
      ['#c{opacity:.5}', WRAPPED, half],
      ['#c{position:relative;z-index:1}', WRAPPED, '#cc0000'],
      ['#c{isolation:isolate}', WRAPPED, '#cc0000'],
      ['#c{mix-blend-mode:multiply}', WRAPPED, '#cc0000'],
      ['#c{will-change:opacity}', WRAPPED, '#cc0000'],
      ['#c{position:sticky;top:0}', WRAPPED, '#cc0000'],
      // cut to nothing by a box the fixed box is not in
      [
        '#o{overflow:hidden;height:20px}#c{position:relative;z-index:1}',
        `<div id="o">${WRAPPED}</div>`,
        '#cc0000',
      ],
      // two of them, one in the other
      [
        '#c{opacity:.5}#d{position:relative;z-index:1}',
        '<div id="c"><div id="d"><div id="f"></div></div></div>',
        half,
      ],
      // and a wrapper that is no block of the flow
      ['#c{opacity:.5}', '<span id="c">x<div id="f"></div></span>', half],
      ['#c{opacity:.5;float:left}', WRAPPED, half],
      [
        '#o{display:flex}#c{z-index:1}',
        `<div id="o">${WRAPPED}</div>`,
        '#cc0000',
      ],
    ];
    for (const [css, body, colour] of cases) {
      const { scrolled, result } = await paned(BEHIND(css, body));
      await expectPixel(result.ctx, 10, 10, colour, {
        tolerance: 2,
        message: `${css}: before the scroll`,
      });
      await scrolled(100);
      await expectPixel(result.ctx, 110, 90, '#00cc00', {
        message: `${css}: the page scrolled`,
      });
      await expectPixel(result.ctx, 10, 10, colour, {
        tolerance: 2,
        message: `${css}: the fixed box`,
      });
      cleanup();
    }
  },
);

metric(
  'a wrapper restyled once the page has scrolled past it paints the box fixed to the viewport in it again',
  async () => {
    // the claim of the wrapper's ink reached nothing of the box, which was
    // left as the last paint had it
    const over =
      '#o{position:fixed;top:0;left:0;width:30px;height:30px;' +
      'background:#00c;z-index:2}';
    for (const [css, body, styles, was, now] of [
      // in place: faded less, and drawn over a box beside it
      [
        '#c{opacity:.5}',
        WRAPPED,
        { c: 'opacity:.9' },
        [10, 10, '#e68080'],
        [[10, 10, '#d11a1a']],
      ],
      [
        `#c{position:relative;z-index:1}${over}`,
        `${WRAPPED}<div id="o"></div>`,
        { c: 'z-index:3' },
        [10, 10, '#0000cc'],
        [[10, 10, '#cc0000']],
      ],
      // and laid out again, the wrapper reshaped and the box moved with it
      [
        '#c{position:relative;z-index:1}',
        WRAPPED,
        { c: 'height:30px', f: 'left:100px' },
        [10, 10, '#cc0000'],
        [
          [10, 10, '#ffffff'],
          [110, 10, '#cc0000'],
        ],
      ],
    ] as [
      string,
      string,
      Record<string, string>,
      [number, number, string],
      [number, number, string][],
    ][]) {
      const { scrolled, restyled, result } = await paned(BEHIND(css, body));
      await scrolled(100);
      await expectPixel(result.ctx, 110, 90, '#00cc00', {
        message: `${css}: the page scrolled`,
      });
      await expectPixel(result.ctx, was[0], was[1], was[2], {
        tolerance: 2,
        message: `${css}: before`,
      });
      await restyled(styles);
      for (const [x, y, colour] of now) {
        await expectPixel(result.ctx, x, y, colour, {
          tolerance: 2,
          message: `${css}, ${JSON.stringify(styles)}: at (${x}, ${y})`,
        });
      }
      cleanup();
    }
  },
);

metric(
  'a change that builds the boxes again once the page has scrolled repaints the box fixed to the viewport where it was drawn',
  async () => {
    // the build takes what it replaces out of the tree, and nothing above
    // it says it was fixed; and what is claimed is not walked into, so the
    // fixed box in it was left as the last paint had it
    const glyphs = '<div id="f">WWWWWWWW</div>';
    const beside = `<div id="c">t${glyphs}</div>`;
    const above = `<div id="c">${glyphs}<div id="s" style="height:10px"></div></div>`;
    // a box out of the flow, claimed whole where it is built again alone
    // (`_rebuildFrame`), and what is fixed in it, drawn low in the viewport
    const wrapper =
      '#c{position:absolute;top:100px;left:300px;width:60px;height:20px}';
    const smaller = (el: HtmlViewNode) => styledSo(el, 'c', 'font-size:6px');
    const text = (el: HtmlViewNode) => written(el, 'f', 'x');
    const both = (el: HtmlViewNode) => [
      text(el),
      styledSo(el, 's', 'height:20px'),
    ];
    const removed = (el: HtmlViewNode, id = 'f'): HtmlChange => {
      const gone = findById(el.document, id)!;
      const target = gone.parent!;
      removeNode(gone);
      return {
        type: 'childList',
        target,
        addedNodes: [],
        removedNodes: [gone],
      };
    };
    const cases: [
      string,
      string,
      string,
      (el: HtmlViewNode) => HtmlChange | HtmlChange[],
    ][] = [
      ['its text, laid out alone', '', glyphs, text],
      ['its text, beside lines', '', beside, text],
      ['its text and a box beside it', '', above, both],
      [
        'its text and a box beside it, in a stacking context',
        '#c{position:relative;z-index:1}',
        above,
        both,
      ],
      ['taken out', '', beside, (el) => removed(el)],
      [
        'its wrapper, taken out',
        '#o{height:50px}',
        `<div id="o">${beside}</div>`,
        (el) => removed(el, 'c'),
      ],
      [
        'in a box out of the flow, restyled',
        wrapper + '#f{top:150px}',
        `<div id="c">abc${glyphs}</div>`,
        smaller,
      ],
      [
        'a ::before in a box out of the flow, restyled',
        wrapper +
          '#c::before{content:"WWWWWWWW";position:fixed;top:150px;left:0;' +
          'white-space:nowrap}',
        '<div id="c">abc</div>',
        smaller,
      ],
    ];
    for (const [name, css, body, change] of cases) {
      const { el, scrolled, told, result } = await paned(
        BEHIND(
          '#f{width:60px;white-space:nowrap;background:none;color:#000}' + css,
          body,
        ),
      );
      await scrolled(100);
      await expectPixel(result.ctx, 110, 90, '#00cc00', {
        message: `${name}: the page scrolled`,
      });
      const before = await paneShot(result);
      await told([change(el)].flat());
      const drawn = await paneShot(result);
      const want = await paneRebuilt(result, el);
      assert.ok(bytesApart(before, want) > 0, `${name}: the change shows`);
      assert.strictEqual(bytesApart(drawn, want), 0, name);
      cleanup();
    }
  },
);

metric(
  'a layout of a box out of the flow alone leaves the boxes fixed to the viewport and the sticky ones it holds where they were for the next scroll',
  async () => {
    // the build made a new tree, which kept none of the last layout's, so
    // the scroll's blit dragged a fixed box and left a sticky one behind
    const cases: [string, string, string, string][] = [
      ['a fixed box', '', '<div id="f">WWWWWWWW</div>', 'f'],
      [
        'a sticky one',
        '#s{position:sticky;top:0;height:30px;background:#00c}',
        '<div id="s"></div><div id="d" style="position:absolute;top:150px;' +
          'left:200px;width:60px;height:20px">WW</div>',
        'd',
      ],
    ];
    for (const [name, css, body, id] of cases) {
      const { el, scrolled, told, result } = await paned(
        BEHIND(
          '#f{width:60px;white-space:nowrap;background:none;color:#000}' + css,
          body,
        ),
      );
      await scrolled(100);
      await expectPixel(result.ctx, 110, 90, '#00cc00', {
        message: `${name}: the page scrolled`,
      });
      await told([written(el, id, 'x')]);
      await scrolled(130);
      await expectPixel(result.ctx, 110, 60, '#00cc00', {
        message: `${name}: scrolled on`,
      });
      const drawn = await paneShot(result);
      const want = await paneRebuilt(result, el);
      assert.strictEqual(bytesApart(drawn, want), 0, name);
      cleanup();
    }
  },
);

metric(
  'a wrapper that holds a box fixed to the viewport is blended, isolated and faded as the one group it makes',
  async () => {
    // a group is a surface the size of its ink, which a box fixed to the
    // viewport is drawn past, so no group was made: the wrapper's blend,
    // isolation and opacity were lost or fell on each thing by itself
    const grey = 'body{background:#808080}';
    // #c00 over the grey by their difference, and with nothing under it
    const blended = '#4c8080';
    const red = '#cc0000';
    const cases: [
      string,
      string,
      // where, before the scroll and after it
      [number, number, string][],
      [number, number, string][],
    ][] = [
      [
        '#c{mix-blend-mode:difference}',
        WRAPPED,
        [[10, 10, blended]],
        [[10, 10, blended]],
      ],
      // what blends in it meets the wrapper, not the page behind it
      [
        '#c{isolation:isolate}#b{position:absolute;top:110px;left:60px;' +
          'width:20px;height:20px;background:#ff0;mix-blend-mode:difference}',
        '<div id="c"><div id="f"></div><div id="b"></div></div>',
        [[70, 120, '#ffff00']],
        [[70, 20, '#ffff00']],
      ],
      // one group, at half: the blue hides the red it is on
      [
        '#c{opacity:.5}#g{width:25px;height:40px;background:#00c}',
        '<div id="c"><div id="f"><div id="g"></div></div></div>',
        [[10, 10, '#4040a6']],
        [[10, 10, '#4040a6']],
      ],
      // under a box that clips and does not cut the fixed box
      [
        '#o{overflow:hidden;height:20px}#c{mix-blend-mode:difference}',
        `<div id="o">${WRAPPED}</div>`,
        [[10, 30, blended]],
        [[10, 30, blended]],
      ],
      // and under one around the stacking context it is in, which holds
      // what blends in it, so it is its own colour there, and not cut
      [
        '#o{overflow:hidden;height:20px}#s{position:relative;z-index:0}' +
          '#c{mix-blend-mode:difference}',
        `<div id="o"><div id="s">${WRAPPED}</div></div>`,
        [[10, 30, red]],
        [[10, 30, red]],
      ],
    ];
    for (const [css, body, before, after] of cases) {
      const { scrolled, result } = await paned(BEHIND(grey + css, body));
      const read = async (at: [number, number, string][], when: string) => {
        for (const [x, y, colour] of at) {
          await expectPixel(result.ctx, x, y, colour, {
            tolerance: 2,
            message: `${css}, ${when}: at (${x}, ${y})`,
          });
        }
      };
      await read(before, 'before the scroll');
      await scrolled(100);
      await expectPixel(result.ctx, 110, 90, '#00cc00', {
        message: `${css}: the page scrolled`,
      });
      await read(after, 'scrolled');
      cleanup();
    }

    // and a part of it painted again is blended again
    const { scrolled, styled, result } = await paned(
      BEHIND(grey + '#c{mix-blend-mode:difference}', WRAPPED),
    );
    await scrolled(100);
    await styled('f', 'background:#0c0');
    await expectPixel(result.ctx, 10, 10, '#804c80', {
      tolerance: 2,
      message: 'the fixed box restyled',
    });
  },
);

test('a filter on the root element, a backdrop filter or either named in will-change, holds no box out of the flow, where on any other box it holds them all', async () => {
  // Filter Effects 1, 2: "unless the element it applies to is document
  // root element" (WPT's will-change-fixedpos-cb-003 and -006, whose fixed
  // box scrolled with the page)
  for (const rule of [
    'filter:blur(0px)',
    'backdrop-filter:blur(0px)',
    'will-change:filter',
    'will-change:backdrop-filter',
  ]) {
    const { node } = await render(
      `<!doctype html><style>html, #d {${rule}}</style><div id="d"></div>`,
    );
    const el = view(node);
    const div = boxOf(el, 'd') as unknown as Box;
    let root = div;
    while (root.parent && root.el?.name !== 'html') root = root.parent;
    assert.strictEqual(root.el?.name, 'html', 'the root element');
    for (const fixed of [true, false]) {
      assert.strictEqual(containsOutOfFlow(root, fixed), false, rule);
      assert.strictEqual(
        containsOutOfFlow(div, fixed),
        true,
        `${rule} on a div`,
      );
    }
    cleanup();
  }
});

metric(
  'a box fixed to the viewport follows an anchor the pane scrolls, and a box in the document a fixed anchor',
  async () => {
    // CSS Anchor Positioning 1, 3.3: the default scroll shift, which a
    // scroll of the pane makes as a scroll container's does, laying nothing
    // out; and the options tried again where it leaves the box overflowing
    // what it is placed in — at an edge of the viewport's, since the edges
    // that are the anchor's move with it
    const { rect, scrolled } = await paned(
      '<style>body{margin:0}#a{anchor-name:--a;margin:160px 0 0 50px;width:60px;height:20px}' +
        '#tip{position:fixed;position-anchor:--a;top:anchor(bottom);left:anchor(left);' +
        'width:40px;height:30px;position-try-fallbacks:flip-block}' +
        '#bar{position:fixed;top:20px;left:300px;width:10px;height:10px;anchor-name:--f}' +
        '#under{position:absolute;position-anchor:--f;top:anchor(bottom);left:anchor(left);' +
        'width:10px;height:10px}</style><div id="a"></div><div id="tip"></div>' +
        '<div id="bar"></div><div id="under"></div><div style="height:2000px"></div>',
    );
    const at = (id: string) => [rect(id).x, rect(id).y];
    // below the anchor is past the viewport's foot: above it
    assert.deepStrictEqual(at('tip'), [50, 130]);
    assert.deepStrictEqual(at('under'), [300, 30]);
    await scrolled(20);
    assert.deepStrictEqual(at('a'), [50, 160]);
    assert.deepStrictEqual(
      at('tip'),
      [50, 130],
      'with its anchor, still above',
    );
    assert.deepStrictEqual(at('under'), [300, 50], 'with the fixed one');
    // above it is over the viewport's top: below it
    await scrolled(140);
    assert.deepStrictEqual(at('tip'), [50, 180]);
    assert.deepStrictEqual(at('under'), [300, 170]);
    await scrolled(0);
    assert.deepStrictEqual(at('tip'), [50, 130], 'and back');
  },
);

metric(
  'a box fixed to the viewport anchored to a fixed box that follows an anchor the pane scrolls follows it as well',
  async () => {
    // WPT chained-anchor-scrolled: the default scroll shift of a box whose
    // anchor is an anchored box the pane's scroll shifts is that box's
    // (CSS Anchor Positioning 1, 3.3)
    const { rect, scrolled, styled } = await paned(
      '<style>body{margin:0}#base{anchor-name:--a;margin:300px 0 0 50px;width:50px;height:50px}' +
        '#a{anchor-name:--b;position:fixed;position-anchor:--a;position-area:bottom;width:50px;height:20px}' +
        '#b{position:fixed;position-anchor:--b;position-area:bottom;width:50px;height:20px}' +
        '</style><div id="base"></div><div id="t" style="display:none">' +
        '<div id="a"></div><div id="b"></div></div>' +
        '<div style="height:2000px"></div>',
    );
    const top = (id: string) => rect(id).y;
    const bottom = (id: string) => rect(id).y + rect(id).height;
    // laid out with the pane scrolled, where the area under #a is in the
    // viewport only where #a is where the scroll has it
    await scrolled(200);
    await styled('t', '');
    assert.strictEqual(top('a'), 350);
    assert.strictEqual(top('b'), bottom('a'));
    await scrolled(150);
    assert.strictEqual(top('a'), 350, 'with its anchor');
    assert.strictEqual(top('b'), bottom('a'), 'after a scroll');
    await scrolled(250);
    assert.strictEqual(top('b'), bottom('a'), 'and another');
    await scrolled(0);
    assert.strictEqual(top('b'), bottom('a'), 'and back');
  },
);

metric(
  'position-visibility hides a box fixed to the viewport whose anchor the pane scrolls out of it, or over its edge',
  async () => {
    const { el, scrolled } = await paned(
      '<style>body{margin:0}.a{height:20px;width:20px}#a{anchor-name:--a;margin-top:100px}' +
        '#b{anchor-name:--b;margin-top:20px}' +
        '.t{position:fixed;width:20px;height:20px;left:0}' +
        '#seen{position-anchor:--a;top:anchor(bottom)}' +
        '#fits{position-anchor:--b;bottom:anchor(top);position-visibility:no-overflow}' +
        '</style><div class="a" id="a"></div><div class="a" id="b"></div>' +
        '<div class="t" id="seen"></div><div class="t" id="fits"></div>' +
        '<div style="height:2000px"></div>',
    );
    const hidden = (id: string) => CLAMPED.has(boxOf(el, id) as never);
    assert.strictEqual(hidden('seen'), false);
    assert.strictEqual(hidden('fits'), false);
    // its anchor half out of the viewport's top
    await scrolled(110);
    assert.strictEqual(hidden('seen'), false);
    // and all of it out: anchors-visible, the initial value
    await scrolled(130);
    assert.strictEqual(hidden('seen'), true, 'its anchor scrolled away');
    await scrolled(120);
    assert.strictEqual(hidden('fits'), false, 'at the top of the viewport');
    await scrolled(121);
    assert.strictEqual(hidden('fits'), true, 'no-overflow: over it');
    await scrolled(0);
    assert.strictEqual(hidden('seen'), false, 'and back');
    assert.strictEqual(hidden('fits'), false);
  },
);

metric(
  'no-overflow keeps a box an area is too small for hidden through the refit after the layout that placed it',
  async () => {
    // WPT position-visibility-no-overflow-scroll-002: shown after its
    // anchor's container scrolled, a box over the edge of its area's cell
    // that moves with the anchor is held inside its containing block, and
    // stays over that edge wherever a scroll takes the two. The refit at
    // the next paint asked only of the edges that stay where they are, and
    // showed it again
    const { el, styled } = await paned(
      '<style>body{margin:0}#c{position:relative;width:400px;height:150px;overflow:hidden}' +
        '#s{overflow:hidden scroll;width:100%;height:100%}' +
        '.a{width:100px;height:100px;display:inline-block}' +
        '.t{position:absolute;position-visibility:no-overflow;width:100px;height:100px}</style>' +
        '<div id="c"><div id="s"><div class="a" style="anchor-name:--a1"></div>' +
        '<div class="a" style="anchor-name:--a2;position:relative;top:100px"></div>' +
        '<div id="t1" class="t" style="display:none"></div>' +
        '<div id="t2" class="t" style="display:none"></div>' +
        '<div style="height:300px"></div></div></div>',
    );
    await act(() => el.scrollElementTo(findById(el.document, 's')!, { y: 50 }));
    await act();
    await styled('t1', 'position-anchor:--a1;position-area:bottom');
    await styled('t2', 'position-anchor:--a2;position-area:top');
    await act();
    const hidden = (id: string) => CLAMPED.has(boxOf(el, id) as never);
    assert.strictEqual(hidden('t1'), false, 'fits under its anchor');
    assert.strictEqual(hidden('t2'), true, 'over its cell, above its anchor');
  },
);

test("an anchor is its element's own box, not the label inside it", async () => {
  const { node } = await render(
    '<style>body{margin:0}#wrap{position:relative;width:300px;height:200px}' +
      'button{position:absolute;left:100px;top:40px;width:80px;height:30px;' +
      'anchor-name:--b}' +
      '#tip{position:absolute;position-anchor:--b;position-area:bottom;' +
      'width:20px;height:10px}</style>' +
      '<div id="wrap"><button>Go</button><div id="tip"></div></div>',
  );
  const tip = boxOf(view(node), 'tip');
  // below the button's border box, centred on it
  assert.deepStrictEqual([tip.x, tip.y], [130, 70]);
});

test('position-area places a box in the cells around its anchor, aligned towards it', async () => {
  const { node } = await render(
    anchored(
      '.t{position:absolute;position-anchor:--b;width:20px;height:10px}' +
        '#top{position-area:top}' +
        '#br{position-area:bottom right}' +
        '#sl{position-area:span-left top}' +
        '#center{position-area:center}' +
        '#end{position-area:end}' +
        '#fit{position:absolute;position-anchor:--b;position-area:right}',
      '<div class="t" id="top"></div><div class="t" id="br"></div>' +
        '<div class="t" id="sl"></div><div class="t" id="center"></div>' +
        '<div class="t" id="end"></div>' +
        '<div id="fit"><span style="display:inline-block;width:30px;height:5px">' +
        '</span></div>',
    ),
  );
  const el = view(node);
  const at = (id: string) => {
    const b = boxOf(el, id);
    return [b.x, b.y];
  };
  // above the anchor, centred on it: the end of the row before it
  assert.deepStrictEqual(at('top'), [120, 10]);
  // below and right of it: the start of the cells after it
  assert.deepStrictEqual(at('br'), [160, 50]);
  // the left and the anchor's columns, at their end: the anchor's right
  assert.deepStrictEqual(at('sl'), [140, 10]);
  assert.deepStrictEqual(at('center'), [120, 30]);
  // `end` both ways, a block axis first: below and right
  assert.deepStrictEqual(at('end'), [160, 50]);
  // sized to its content in its cells, centred down the anchor's row
  const fit = boxOf(el, 'fit');
  assert.deepStrictEqual(
    [fit.x, fit.width, fit.y + fit.height / 2],
    [160, 30, 35],
  );
});

test('position-area aligns a box in its cells less its insets, towards the anchor or centred on it', async () => {
  // WPT position-area-align-justify: the cells are the containing block
  // the insets are against, and `normal` aligns the box in what they
  // leave — towards the anchor, or on its centre where the cells are all
  // three tracks of the axis (CSS Anchor Positioning 1, 4.1)
  const areas = [
    ['span-all', 145, 145],
    ['top left', 75, 70],
    ['top center', 150, 70],
    ['top right', 225, 70],
    ['center left', 75, 140],
    ['bottom right', 225, 210],
    ['top span-left', 175, 70],
    ['top span-right', 125, 70],
    ['span-top left', 75, 170],
    ['span-bottom left', 75, 110],
  ] as const;
  const { node } = await render(
    '<style>body{margin:0}#c{position:relative;width:300px;height:300px}' +
      '#a{position:absolute;left:100px;top:100px;width:100px;height:100px;anchor-name:--a}' +
      '.t{position:absolute;position-anchor:--a;width:10px;height:10px;' +
      'top:10px;right:15px;bottom:20px;left:25px}</style><div id="c"><div id="a"></div>' +
      areas
        .map(
          ([area], i) =>
            `<div class="t" id="t${i}" style="position-area:${area}"></div>`,
        )
        .join('') +
      '</div>',
    400,
  );
  const el = view(node);
  areas.forEach(([area, x, y], i) => {
    const b = boxOf(el, `t${i}`);
    assert.deepStrictEqual([b.x, b.y], [x, y], area);
  });
});

test('normal said outright aligns a box in a position-area as auto does, and is no stretch', async () => {
  // CSS Anchor Positioning 1, 4.1; WPT's popover-alignment-002
  const { node } = await render(
    '<style>body{margin:0}#c{position:relative;width:300px;height:300px}' +
      '#a{position:absolute;left:100px;top:100px;width:100px;height:100px;anchor-name:--a}' +
      '.t{position:absolute;position-anchor:--a;inset:0;position-area:left span-all}' +
      '.t div{width:20px;height:30px}</style><div id="c"><div id="a"></div>' +
      ['', 'align-self:normal', 'place-self:normal', 'place-self:stretch']
        .map(
          (css, i) =>
            `<div class="t" id="t${i}" style="${css}"><div></div></div>`,
        )
        .join('') +
      '</div>',
    400,
  );
  const el = view(node);
  const rect = (id: string) => {
    const b = boxOf(el, id);
    return [b.x, b.y, b.width, b.height];
  };
  for (const id of ['t0', 't1', 't2'])
    assert.deepStrictEqual(rect(id), [80, 135, 20, 30], id);
  assert.deepStrictEqual(rect('t3'), [0, 0, 100, 300]);
});

test("the position-area grid reaches an anchor past its containing block's edge", async () => {
  // WPT position-area-anchor-partially-outside: the grid's outer lines are
  // the containing block's, or the anchor's where it is further out
  // (3.1.1), so a box stretched in the cells reaches the anchor's far edge
  const areas = [
    ['span-all', 0, -50, 450, 450],
    ['left span-all', 0, -50, 350, 450],
    ['right span-all', 450, -50, 0, 450],
    ['top span-all', 0, -50, 450, 0],
    ['bottom span-all', 0, 50, 450, 350],
  ] as const;
  const { node } = await render(
    '<style>body{margin:0}#c{position:relative;width:400px;height:400px;margin:100px}' +
      '#a{position:absolute;right:-50px;top:-50px;width:100px;height:100px;anchor-name:--a}' +
      '.t{position:absolute;position-anchor:--a;place-self:stretch}</style>' +
      '<div id="c"><div id="a"></div>' +
      areas
        .map(
          ([area], i) =>
            `<div class="t" id="t${i}" style="position-area:${area}"></div>`,
        )
        .join('') +
      '</div>',
    700,
  );
  const el = view(node);
  areas.forEach(([area, x, y, w, h], i) => {
    const b = boxOf(el, `t${i}`);
    assert.deepStrictEqual(
      [b.x - 100, b.y - 100, b.width, b.height],
      [x, y, w, h],
      area,
    );
  });
});

test('anchor-center centres a box on its anchor in what its insets leave, as wide as its content there', async () => {
  // WPT anchor-center-htb-htb: an `auto` inset is nought, the box is as
  // wide as its content in the rectangle its insets leave, and it is
  // centred on the anchor as far as it can be inside that rectangle
  // (CSS Anchor Positioning 1, 4.2; CSS Box Alignment 3, 4.4.1.2)
  const cases = [
    ['', 100, 0],
    ['max-width:60px', 60, 35],
    ['left:20px', 80, 20],
    ['right:20px', 80, 0],
    ['right:-20px', 120, 0],
    ['max-width:100px;right:-20px', 100, 15],
    ['left:10px;right:20px', 70, 10],
    ['left:-10px;right:-50px', 160, -10],
  ] as const;
  // content 180px wide at most, which wraps to any width
  const content =
    '<div style="display:flex;flex-wrap:wrap">' +
    '<i style="display:block;flex:none;width:10px;height:5px"></i>'.repeat(18) +
    '</div>';
  const { node } = await render(
    '<style>body{margin:0}#c{width:100px;height:100px;border:3px solid;position:relative}' +
      '#a{anchor-name:--a;position:relative;width:50px;height:50px;left:40px;top:40px}' +
      '.t{position:absolute;position-anchor:--a;justify-self:anchor-center;' +
      'top:anchor(bottom);height:20px}</style><div id="c"><div id="a"></div>' +
      cases
        .map(
          ([css], i) =>
            `<div class="t" id="t${i}" style="${css}">${content}</div>`,
        )
        .join('') +
      '</div>',
    400,
  );
  const el = view(node);
  cases.forEach(([css, width, x], i) => {
    const b = boxOf(el, `t${i}`);
    assert.deepStrictEqual([b.width, b.x - 3, b.y - 3], [width, x, 90], css);
  });
});

test('anchor-center makes auto margins nought, and is center for a box with no default anchor', async () => {
  // WPT anchor-center-004 and no-anchor-anchor-center
  const { node } = await render(
    '<style>body{margin:0}#c{position:relative;width:200px;height:200px}' +
      '#a{anchor-name:--a;position:relative;width:50px;height:50px;left:30px;top:20px}' +
      '.t{position:absolute;width:24px;height:24px}' +
      '#justify{position-anchor:--a;justify-self:anchor-center;top:anchor(bottom);margin-inline:auto}' +
      '#align{position-anchor:--a;align-self:anchor-center;right:anchor(left);margin-block:auto}' +
      '#none{place-self:anchor-center;inset:0}' +
      '#both{position-anchor:--a;place-self:anchor-center}</style>' +
      '<div id="c"><div id="a"></div><div class="t" id="justify"></div>' +
      '<div class="t" id="align"></div><div class="t" id="none"></div>' +
      '<div class="t" id="both"></div></div>',
  );
  const el = view(node);
  const at = (id: string) => [boxOf(el, id).x, boxOf(el, id).y];
  // the anchor's centre is at 55, 45
  assert.strictEqual(at('justify')[0], 43);
  assert.strictEqual(at('align')[1], 33);
  assert.deepStrictEqual(at('none'), [88, 88], 'centred in its insets');
  assert.deepStrictEqual(at('both'), [43, 33]);
});

test('justify-self and align-self align an absolute box between two insets, as wide as its content', async () => {
  // CSS Position 3, 4.3: aligned in its inset-modified containing block
  // where neither inset is `auto`, and sized to its content there; one
  // `auto` inset places it as it always did, and `auto` margins take what
  // its size leaves (4.4)
  const { node } = await render(
    '<style>body{margin:0}#c{position:relative;width:300px;height:200px}' +
      '.t{position:absolute;inset:10px}i{display:block;width:40px;height:20px}' +
      '#centre{place-self:center}' +
      '#end{justify-self:end;align-self:end}' +
      '#margins{place-self:center;margin:auto 0 0 auto}' +
      '#one{place-self:center;inset:10px auto auto 10px}' +
      '#fill{place-self:stretch}</style><div id="c">' +
      '<div class="t" id="centre"><i></i></div><div class="t" id="end"><i></i></div>' +
      '<div class="t" id="margins"><i></i></div><div class="t" id="one"><i></i></div>' +
      '<div class="t" id="fill"><i></i></div></div>',
  );
  const el = view(node);
  const at = (id: string) => {
    const b = boxOf(el, id);
    return [b.x, b.y, b.width, b.height];
  };
  assert.deepStrictEqual(at('centre'), [130, 90, 40, 20]);
  assert.deepStrictEqual(at('end'), [250, 170, 40, 20]);
  // as big as its content, and the margins take what is left
  assert.deepStrictEqual(at('margins'), [250, 170, 40, 20]);
  assert.deepStrictEqual(at('one'), [10, 10, 40, 20], 'at its one inset');
  assert.deepStrictEqual(at('fill'), [10, 10, 280, 180]);
});

test('an anchor() in a math function is the edge it reads, and its fallback where there is no anchor', async () => {
  const { node } = await render(
    anchored(
      '.t{position:absolute;position-anchor:--b;width:20px;height:10px}' +
        '#gap{top:calc(anchor(bottom) + 8px);left:calc(anchor(left) - 1em);font-size:10px}' +
        '#mid{left:calc((anchor(left) + anchor(right)) / 2)}' +
        '#cap{top:max(anchor(top), 40px)}' +
        // no anchor of the name: the fallback in its place, or `auto`
        '#lost{top:calc(anchor(--nobody bottom, 7px) + 3px);left:calc(anchor(--nobody left) + 5px)}' +
        // and the calls flipped with the rest of the box
        '#flip{bottom:calc(anchor(top) + 5px);height:40px;position-try-fallbacks:flip-block}',
      '<div class="t" id="gap"></div><div class="t" id="mid"></div>' +
        '<div class="t" id="cap"></div><div class="t" id="lost"></div>' +
        '<div class="t" id="flip"></div>',
    ),
  );
  const el = view(node);
  const at = (id: string) => [boxOf(el, id).x, boxOf(el, id).y];
  assert.deepStrictEqual(at('gap'), [90, 58]);
  assert.strictEqual(at('mid')[0], 130);
  assert.strictEqual(at('cap')[1], 40);
  assert.deepStrictEqual(at('lost'), [0, 10]);
  // above the anchor is 15 - 40, over the top: below it, 5px past it
  assert.strictEqual(at('flip')[1], 55);
});

test('a box too big for its cells is held in its containing block, which is no position that fits', async () => {
  // CSS Anchor Positioning 1, 4.1 and 6.5: a box overflowing its cells
  // shifts to stay inside its containing block (CSS Box Alignment 3,
  // 4.4.1.2), and still overflows its inset-modified containing block,
  // which is what a position option has to fit — as are insets that go
  // past each other, which leave nought of it
  const { node } = await render(
    anchored(
      '.t{position:absolute;position-anchor:--b;width:40px;height:30px}' +
        '#held{position-area:top}' +
        '#cells{position-area:top;position-try-fallbacks:flip-block}' +
        '#past{top:anchor(bottom);bottom:anchor(top);position-try-fallbacks:--right}' +
        '@position-try --right { top: anchor(top); bottom: auto; left: anchor(right) }',
      '<div class="t" id="held"></div><div class="t" id="cells"></div>' +
        '<div class="t" id="past"></div>',
      10,
    ),
  );
  const el = view(node);
  // the 10px above the anchor's top are too few: at the top of the
  // containing block, over the anchor
  assert.strictEqual(boxOf(el, 'held').y, 0);
  // and with somewhere else to go, below it
  assert.strictEqual(boxOf(el, 'cells').y, 40);
  assert.deepStrictEqual([boxOf(el, 'past').x, boxOf(el, 'past').y], [160, 10]);
});

test('position-try-fallbacks places a box that overflows by the first option that fits, which anchored() asks', async () => {
  const blue = parseColor('#0000ff');
  const doc = (top: number, fallbacks: string) =>
    render(
      anchored(
        '#tip{position:absolute;position-anchor:--b;position-area:top;' +
          `width:80px;height:20px;position-try-fallbacks:${fallbacks};` +
          'container-type:anchored}' +
          '#arrow{color:#000000}' +
          '@container anchored(fallback: flip-block) { #arrow{color:#0000ff} }' +
          '@container anchored(fallback) { #any{color:#0000ff} }' +
          '@container anchored(fallback: none) { #none{color:#0000ff} }',
        '<div id="tip"><span id="arrow">v</span><span id="any">a</span>' +
          '<span id="none">n</span></div>',
        top,
      ),
    );
  const colour = (node: Parameters<typeof view>[0], id: string) =>
    (boxOf(view(node), id) as unknown as { style: { color: string } }).style
      .color;
  // room above the anchor: its own position
  const fits = await doc(30, 'flip-block');
  assert.deepStrictEqual(
    [boxOf(view(fits.node), 'tip').x, boxOf(view(fits.node), 'tip').y],
    [90, 10],
  );
  assert.notStrictEqual(colour(fits.node, 'arrow'), blue);
  assert.notStrictEqual(colour(fits.node, 'any'), blue);
  assert.strictEqual(colour(fits.node, 'none'), blue);
  // 10px above it: over the top of the containing block, so flipped below
  const flipped = await doc(10, 'flip-block');
  assert.deepStrictEqual(
    [boxOf(view(flipped.node), 'tip').x, boxOf(view(flipped.node), 'tip').y],
    [90, 40],
  );
  assert.strictEqual(colour(flipped.node, 'arrow'), blue);
  assert.strictEqual(colour(flipped.node, 'any'), blue);
  assert.notStrictEqual(colour(flipped.node, 'none'), blue);
  // the first option that fits: a position area to the right, after one
  // that does not fit either
  const area = await doc(10, 'flip-inline, right');
  assert.deepStrictEqual(
    [boxOf(view(area.node), 'tip').x, boxOf(view(area.node), 'tip').y],
    [160, 15],
  );
  assert.notStrictEqual(colour(area.node, 'arrow'), blue);
  assert.strictEqual(colour(area.node, 'any'), blue);
});

test('a @position-try rule is an option of its own', async () => {
  const { node } = await render(
    anchored(
      // the rule's insets in place of the box's own, `bottom` among them:
      // left as it was, it and `top` would leave the box no room at all,
      // which is no option that fits (CSS Anchor Positioning 1, 6.5)
      '@position-try --under { top: anchor(bottom); left: anchor(left);' +
        ' bottom: auto; position-area: none; color: red }' +
        '#tip{position:absolute;position-anchor:--b;bottom:anchor(top);' +
        'left:anchor(left);width:40px;height:20px;' +
        'position-try-fallbacks:--missing, --under}',
      '<div id="tip"></div>',
      10,
    ),
  );
  const tip = boxOf(view(node), 'tip');
  // above would be at -10: the rule's position under the anchor instead,
  // past one naming no rule
  assert.deepStrictEqual([tip.x, tip.y], [100, 40]);
});

/** Where each of a document's elements is drawn, in CSS pixels, by id. */
function drawnAt(node: Parameters<typeof view>[0]) {
  const el = view(node);
  return (id: string) => {
    const r = el.elementRect(findById(el.document, id)!)!;
    return [r.x, r.y, r.width, r.height];
  };
}

test("a box anchored in a vertical writing mode is placed in the page's axes, its logical sides its containing block's", async () => {
  // CSS Anchor Positioning 1, 3.2: an inset's physical side is the page's,
  // `start` and `end` the containing block's writing mode's and `self-start`
  // its own's; `anchor-size(inline)` the containing block's inline size.
  // The boxes are laid out in the frame the vertical flow turns
  // (`layout/writing.ts`), and placed where the page has them.
  const { node } = await render(
    '<style>body{margin:0}.cb{position:relative;width:600px;height:400px}' +
      '#a,#b{width:100px;height:50px}' +
      '#a{anchor-name:--a;margin:100px 200px 0 0}' +
      '#b{anchor-name:--b;margin:100px 0 0 200px}' +
      '.t{position:absolute;width:10px;height:10px}' +
      '#plain{left:30px;top:40px}' +
      '#phys{left:anchor(--a right);top:anchor(--a bottom)}' +
      '#logical{left:anchor(--a start);top:anchor(--a end)}' +
      '#self{writing-mode:horizontal-tb;left:anchor(--a self-start)}' +
      '#sized{width:anchor-size(--a inline);top:0;left:0}' +
      '#lr{left:anchor(--b start);top:anchor(--b start)}' +
      '</style>' +
      '<div class="cb" style="writing-mode:vertical-rl"><div id="a"></div>' +
      '<div class="t" id="plain"></div><div class="t" id="phys"></div>' +
      '<div class="t" id="logical"></div><div class="t" id="self"></div>' +
      '<div class="t" id="sized"></div></div>' +
      '<div class="cb" style="writing-mode:vertical-lr;direction:rtl">' +
      '<div id="b"></div><div class="t" id="lr"></div></div>',
  );
  const at = drawnAt(node);
  // the anchor 200px in from the right, where `vertical-rl` starts
  assert.deepStrictEqual(at('a'), [300, 100, 100, 50]);
  assert.deepStrictEqual(at('plain'), [30, 40, 10, 10]);
  assert.deepStrictEqual(at('phys'), [400, 150, 10, 10]);
  // across the block axis starts at the right, down the inline at the top
  assert.deepStrictEqual(at('logical'), [400, 150, 10, 10]);
  // its own writing mode is horizontal, and starts across at the left
  assert.deepStrictEqual(at('self').slice(0, 1), [300]);
  // its containing block's inline axis is down the page
  assert.deepStrictEqual(at('sized'), [0, 0, 50, 10]);
  // `vertical-lr` starts across at the left, and a right-to-left one down
  // at the bottom
  assert.deepStrictEqual(at('b'), [200, 750, 100, 50]);
  assert.deepStrictEqual(at('lr'), [200, 800, 10, 10]);
});

test("a position-area and the tactics read the containing block's writing mode, in the page's axes", async () => {
  // 3.1.1 and 4.1: `block-start` is the right in `vertical-rl`, and
  // `inline-end` the bottom; `flip-block` mirrors the box across, which is
  // its block axis
  const { node } = await render(
    '<style>body{margin:0}.cb{position:relative;width:400px;height:300px;' +
      'writing-mode:vertical-rl}' +
      '#a{anchor-name:--a;width:100px;height:100px;margin:100px 280px 0 0}' +
      '#area{position:absolute;position-anchor:--a;' +
      'position-area:block-start inline-end;width:10px;height:10px}' +
      '#flip{position:absolute;position-anchor:--a;right:anchor(left);' +
      'top:anchor(top);width:50px;height:10px;' +
      'position-try-fallbacks:flip-block}' +
      '</style>' +
      '<div class="cb"><div id="a"></div><div id="area"></div>' +
      '<div id="flip"></div></div>',
  );
  const at = drawnAt(node);
  assert.deepStrictEqual(at('a'), [20, 100, 100, 100]);
  // after the anchor across and down, towards it
  assert.deepStrictEqual(at('area'), [120, 200, 10, 10]);
  // left of the anchor it would be 30px past the containing block's edge:
  // mirrored to its right
  assert.deepStrictEqual(at('flip'), [120, 100, 50, 10]);
});

test("an element laid out in a vertical writing mode's frame is offset as the page has it", async () => {
  // CSSOM View 7: the offset attributes are in the page's axes, which the
  // frame's turn is no transform of the page's (`onPage`)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="cb" style="position:relative;writing-mode:vertical-rl;' +
      'width:300px;height:200px"><div id="a" style="width:30px;height:40px;' +
      'margin:5px 10px"></div></div>',
  );
  const el = view(node);
  const a = el.offsetRect(findById(el.document, 'a')!)!;
  assert.deepStrictEqual([a.x, a.y, a.width, a.height], [260, 5, 30, 40]);
});

test("a box in a vertical writing mode's scroll container is offset where it was laid out, whichever way it is scrolled", async () => {
  // CSSOM View 7: the offset attributes measure a box where layout put it,
  // before any scroll; the scroll moved the frame with what it holds down
  // the page, which the frame's turn has across (`laidOutOnPage`)
  const { node } = await render(
    '<style>body{margin:0}.s{position:relative;overflow:scroll;' +
      'width:200px;height:200px}.b{position:absolute;width:50px;height:50px}' +
      '.space{width:1000px;height:1000px}</style>' +
      '<div class="s" id="lr" style="writing-mode:vertical-lr">' +
      '<div class="b" id="a" style="left:0;top:150px"></div>' +
      '<div class="b" id="b" style="left:120px;top:30px"></div>' +
      '<div class="space"></div></div>' +
      '<div class="s" id="rl" style="writing-mode:vertical-rl">' +
      '<div class="b" id="c" style="left:0;top:150px"></div>' +
      '<div class="space"></div></div>',
  );
  const el = view(node);
  const offset = (id: string) => {
    const r = el.offsetRect(findById(el.document, id)!)!;
    return [r.x, r.y];
  };
  const before = [offset('a'), offset('b'), offset('c')];
  assert.deepStrictEqual(before.slice(0, 2), [
    [0, 150],
    [120, 30],
  ]);
  await act(() => {
    el.scrollElementTo(findById(el.document, 'lr')!, { x: 40, y: 150 });
    el.scrollElementTo(findById(el.document, 'rl')!, { y: 150 });
  });
  assert.deepStrictEqual(
    [offset('a'), offset('b'), offset('c')],
    before,
    'the offsets are where layout put the boxes',
  );
  // and the boxes were moved, which getBoundingClientRect reads
  const a = el.elementRect(findById(el.document, 'a')!)!;
  assert.deepStrictEqual([a.x, a.y], [-40, 0]);
});

test('a box placed by a position option has its style, which getComputedStyle reads, a ::before too', async () => {
  // CSS Anchor Positioning 1, 6.2: the option's styles are the box's
  // computed style, its tactics applied
  const { node } = await render(
    '<style>body{margin:0}#cb{position:relative;width:400px;height:400px}' +
      '@position-try --pf{left:50px;top:50px;min-width:1px;max-height:200px}' +
      '.t{position:absolute;left:99999px;width:30px;height:40px}' +
      '#plain{position-try-fallbacks:--pf}' +
      '#turned{position-try-fallbacks:--pf flip-start}' +
      '#g::before{content:"";position:absolute;left:99999px;width:10px;' +
      'height:10px;position-try-fallbacks:--pf}' +
      '</style><div id="cb"><div class="t" id="plain"></div>' +
      '<div class="t" id="turned"></div><div id="g"></div></div>',
  );
  const el = view(node);
  const cs = (id: string, pseudo: string | null = null) =>
    el.computedStyle(findById(el.document, id)!, pseudo)!;
  const plain = cs('plain');
  assert.deepStrictEqual(
    [plain.left, plain['min-width'], plain['max-height']],
    ['50px', '1px', '200px'],
  );
  const turned = cs('turned');
  assert.deepStrictEqual(
    [turned.width, turned.height, turned['min-height'], turned['max-width']],
    ['40px', '30px', '1px', '200px'],
  );
  const before = cs('g', 'before');
  assert.deepStrictEqual([before.left, before.top], ['50px', '50px']);
});

test('position-try-order tries the options that leave the most room first', async () => {
  // 6.3: sorted by the size of the inset-modified containing block each
  // leaves on the axis it names, `auto` insets nought, ties as written
  const doc = (order: string) =>
    render(
      '<style>body{margin:0}#cb{position:absolute;width:400px;height:400px}' +
        '#a{position:absolute;left:150px;top:200px;width:150px;height:150px;' +
        'anchor-name:--a}' +
        '@position-try --right{inset:unset;left:anchor(right)}' +
        '@position-try --left{inset:unset;right:anchor(left)}' +
        '@position-try --top{inset:unset;bottom:anchor(top)}' +
        `#t{position:absolute;left:450px;width:40px;height:40px;position-anchor:--a;position-try:${order}}` +
        '</style><div id="cb"><div id="a"></div><div id="t"></div></div>',
    );
  const at = async (order: string) => {
    const { node } = await doc(order);
    const b = boxOf(view(node), 't');
    return [b.x, b.y];
  };
  // the first that fits
  assert.deepStrictEqual(await at('--right, --left'), [300, 0]);
  // more room across to the anchor's left
  assert.deepStrictEqual(await at('most-width --right, --left'), [110, 0]);
  // the same room down: as written
  assert.deepStrictEqual(await at('most-height --right, --left'), [300, 0]);
  // more room across above the anchor than to its right
  assert.deepStrictEqual(await at('most-width --right, --top'), [0, 160]);
});

test('the option a layout places a box by is its last successful one only once it is rendered', async () => {
  // 6.5.1.1: HTML keeps the last successful position option as it gathers
  // the resize observations, once a rendering; a layout a script forces
  // before then tries what the last rendering had
  const { node } = await render(
    '<style>#cb{position:relative;width:400px;height:400px}' +
      '#a{position:relative;top:100px;left:100px;width:100px;height:100px;' +
      'anchor-name:--a}' +
      '#t{position:absolute;position-anchor:--a;position-area:top center;' +
      'position-try-fallbacks:flip-block;width:100px;height:200px}' +
      '</style><div id="cb"><div id="a"></div><div id="t"></div></div>',
  );
  const el = view(node);
  const a = findById(el.document, 'a') as unknown as {
    attribs: Record<string, string>;
  };
  const t = findById(el.document, 't')!;
  const top = () => el.offsetRect(t)!.y;
  // no room above the anchor: below it
  assert.strictEqual(top(), 200);
  const move = (y: number) => {
    a.attribs.style = `top:${y}px`;
    el.touchDocument([
      { type: 'attributes', target: a as never, attributeName: 'style' },
    ]);
  };
  // room above it now, and no rendering since
  move(200);
  assert.strictEqual(top(), 0);
  // room on neither side: the one rendered last, not the one forced,
  // held in the containing block
  move(150);
  assert.strictEqual(top(), 200);
});

test('position-area, position-try-fallbacks and anchored() are read', () => {
  const ltr = { mode: 'horizontal-tb', rtl: false } as const;
  const tracks = (
    value: string,
    cb: WritingAxes = ltr,
    own: WritingAxes = ltr,
  ) => {
    const area = parsePositionArea(value)!;
    return [area.text, areaTracks(area, cb, own)];
  };
  assert.deepStrictEqual(tracks('top'), [
    'top',
    { cols: [0, 2], rows: [0, 0] },
  ]);
  // either order, its text the canonical one
  assert.deepStrictEqual(tracks('bottom span-right'), [
    'span-right bottom',
    { cols: [1, 2], rows: [2, 2] },
  ]);
  // a logical keyword read against the containing block's writing mode,
  // and a `self-` one against the box's own: the inline axis down the page
  // where its lines are vertical, and the block axis from the right
  const rtl = { mode: 'horizontal-tb', rtl: true } as const;
  const vrl = { mode: 'vertical-rl', rtl: false } as const;
  const vlrRtl = { mode: 'vertical-lr', rtl: true } as const;
  assert.deepStrictEqual(tracks('block-end inline-start')[1], {
    cols: [0, 0],
    rows: [2, 2],
  });
  assert.deepStrictEqual(tracks('block-end inline-start', rtl)[1], {
    cols: [2, 2],
    rows: [2, 2],
  });
  assert.deepStrictEqual(tracks('block-end inline-start', vrl)[1], {
    cols: [0, 0],
    rows: [0, 0],
  });
  assert.deepStrictEqual(tracks('start start', vlrRtl)[1], {
    cols: [0, 0],
    rows: [2, 2],
  });
  assert.deepStrictEqual(tracks('x-start y-start', vrl)[1], {
    cols: [2, 2],
    rows: [0, 0],
  });
  assert.deepStrictEqual(tracks('self-start self-start', vrl, ltr)[1], {
    cols: [0, 0],
    rows: [0, 0],
  });
  assert.deepStrictEqual(tracks('self-x-start self-y-start', ltr, vrl)[1], {
    cols: [2, 2],
    rows: [0, 0],
  });
  assert.strictEqual(parsePositionArea('none'), null);
  assert.strictEqual(parsePositionArea('top bottom'), undefined);
  assert.strictEqual(parsePositionArea('left nowhere'), undefined);
  assert.deepStrictEqual(
    parseTryFallbacks(
      'flip-block, --a flip-inline, flip-start flip-block, top left',
    )!.map((o) => [o.name, o.tactics, o.area !== null, o.text]),
    [
      [null, ['flip-block'], false, 'flip-block'],
      ['--a', ['flip-inline'], false, '--a flip-inline'],
      [null, ['flip-start', 'flip-block'], false, 'flip-start flip-block'],
      [null, [], true, 'top left'],
    ],
  );
  assert.strictEqual(parseTryFallbacks('none'), null);
  assert.strictEqual(parseTryFallbacks('flip-block flip-block'), undefined);
  assert.deepStrictEqual(
    parseContainerPrelude('anchored(fallback: flip-block)'),
    [
      {
        name: null,
        condition: 'anchored(fallback: flip-block)',
        axes: 0,
        anchored: true,
      },
    ],
  );
  // what each answers, for an option applied and for none
  assert.strictEqual(anchoredHolds('fallback: flip-block', 'flip-block'), true);
  assert.strictEqual(
    anchoredHolds('fallback: flip-inline', 'flip-block'),
    false,
  );
  assert.strictEqual(anchoredHolds('fallback', 'flip-block'), true);
  assert.strictEqual(anchoredHolds('fallback: none', null), true);
  assert.strictEqual(anchoredHolds('not (fallback)', null), true);
  // order counts, and an area matches the cells it takes
  assert.strictEqual(
    anchoredHolds('fallback: flip-block flip-start', 'flip-start flip-block'),
    false,
  );
  assert.strictEqual(anchoredHolds('fallback: left top', 'top left'), true);
  assert.strictEqual(anchoredHolds('fallback: sideways', null), null);
  // `any` matches what is on its axis, and one keyword of an axis has it
  // on the other
  assert.strictEqual(anchoredHolds('fallback: any', 'span-bottom'), true);
  assert.strictEqual(
    anchoredHolds('fallback: any span-bottom', 'span-bottom'),
    true,
  );
  assert.strictEqual(
    anchoredHolds('fallback: span-end any', 'span-bottom'),
    true,
  );
  assert.strictEqual(
    anchoredHolds('fallback: span-bottom', 'right span-bottom'),
    true,
  );
  assert.strictEqual(
    anchoredHolds('fallback: right', 'right span-bottom'),
    true,
  );
  assert.strictEqual(
    anchoredHolds('fallback: left', 'right span-bottom'),
    false,
  );
  // a logical area read against the writing modes it was placed in
  const ownRtl = { mode: 'horizontal-tb' as const, rtl: true };
  const lr = { mode: 'vertical-lr' as const, rtl: false };
  assert.strictEqual(
    anchoredHolds('fallback: bottom right', 'block-end inline-end', {
      cb: lr,
      own: ownRtl,
    }),
    true,
  );
});

test("a box placed by a position option reads the option's insets, where both sides of an axis are lengths", async () => {
  const { node } = await render(
    '<!doctype html><html><head><style>@position-try --pt{left:300px}' +
      '#b{position:fixed;width:100px;height:100px;inset:0;left:9999px;' +
      'position-try-fallbacks:--pt}</style></head>' +
      '<body><div id="b"></div></body></html>',
    800,
  );
  const el = view(node);
  const b = findById(el.document, 'b')!;
  assert.strictEqual(el.elementRect(b)?.x, 300);
  assert.strictEqual(el.computedStyle(b)?.left, '300px');
});

test("a box placed by a position option reads the option's insets, where both sides of an axis are lengths", async () => {
  const { node } = await render(
    '<!doctype html><html><head><style>@position-try --pt{left:300px}' +
      '#b{position:fixed;width:100px;height:100px;inset:0;left:9999px;' +
      'position-try-fallbacks:--pt}</style></head>' +
      '<body><div id="b"></div></body></html>',
    800,
  );
  const el = view(node);
  const b = findById(el.document, 'b')!;
  assert.strictEqual(el.elementRect(b)?.x, 300);
  assert.strictEqual(el.computedStyle(b)?.left, '300px');
});

test('unset in a @position-try rule takes an inset back with its anchor(), and position-try-order sorts the base style with the options', async () => {
  const doc = (order: string) =>
    '<!doctype html><html><head><style>body{margin:0}' +
    '#a{anchor-name:--a;position:absolute;top:44px;width:100px;height:50px}' +
    '@position-try --below{top:anchor(bottom);bottom:unset}' +
    '#i{position:fixed;position-anchor:--a;width:100px;height:50px;' +
    `bottom:anchor(top);position-try:${order} --below}` +
    '</style></head><body><div id="a"></div><div id="i"></div></body></html>';
  for (const order of ['normal', 'most-height']) {
    const { node } = await render(doc(order), 800);
    const el = view(node);
    // above the anchor is 44 tall, which the box's 50 do not fit in
    assert.strictEqual(
      el.elementRect(findById(el.document, 'i')!)?.y,
      94,
      `${order}: below the anchor`,
    );
  }
});

test('a box in a position-area that is a grid item takes its cells of its grid area, and is held only within the grid, its original containing block', async () => {
  // WPT css-anchor-position/grid-position-area-basic: the anchor is past
  // the box's grid area, whose cells come to nothing beside it, and the
  // box stays on the anchor's edge, where held within the grid area it was
  // pushed back over the anchor
  const place = async (area: string) => {
    // a window wide enough for the grid, past the box on the anchor's edge
    const { el } = await renderScrolled(
      '<style>body{margin:0}#g{display:grid;grid:150px 100px / 200px 300px;' +
        'padding:20px;position:relative;border:1px solid}' +
        `#p{position:absolute;grid-column:1/2;grid-row:1/2;position-anchor:--f;position-area:${area};width:30px;height:10px}` +
        '#a{grid-column:2/3;grid-row:2/3;anchor-name:--f}</style>' +
        '<div id="g"><div id="a"></div><div id="p"></div></div>',
      400,
      900,
    );
    const box = boxOf(el, 'p');
    cleanup();
    return [box.x, box.y];
  };
  // the anchor is at 221, 171, 300 by 100
  assert.deepStrictEqual(await place('top right'), [521, 161]);
  assert.deepStrictEqual(await place('bottom left'), [191, 271]);
});

test('a box with position options is laid out again around an anchor a scroll moved, fitting or not, and one shown again starts from its own style', async () => {
  // WPT css-anchor-position/position-area-scrolling-005: determining the
  // options at each rendering is an anchor recalculation point (CSS Anchor
  // Positioning 1, 3.3 and 6.5), and an element that stops being rendered
  // forgets its last successful option (6.5.1.1)
  const { el } = await renderScrolled(
    '<style>body{margin:0}#p{position:absolute;box-sizing:border-box;border:solid;' +
      'position-anchor:--a;position-area:top left;width:50%;height:50%;' +
      'position-try-fallbacks:flip-block,flip-inline,flip-block flip-inline}</style>' +
      '<div style="position:relative;width:500px;height:500px">' +
      '<div id="s" style="overflow:scroll;scrollbar-width:none;width:500px;height:500px">' +
      '<div style="width:2000px;height:2000px"><div style="anchor-name:--a;' +
      'margin:200px;width:50px;height:50px"></div><div id="p"></div></div></div></div>',
    600,
    600,
  );
  const at = () => {
    const box = boxOf(el, 'p');
    return [box.x, box.y, box.width, box.height];
  };
  const scroller = findById(el.document, 's')!;
  const scroll = async (x: number, y: number) => {
    await act(() => el.scrollElementTo(scroller, { x, y }));
    await act();
    return at();
  };
  assert.deepStrictEqual(at(), [100, 100, 100, 100]);
  // it still fits its cells, which the anchor moving made smaller
  assert.deepStrictEqual(await scroll(40, 60), [80, 70, 80, 70]);
  // the top row has no room, and it flips down, where it stays
  assert.deepStrictEqual(await scroll(100, 200), [50, 50, 50, 225]);
  assert.deepStrictEqual(await scroll(0, 0), [100, 250, 100, 125]);
  const p = findById(el.document, 'p')!;
  const restyle = async (style: string) => {
    p.attribs.style = style;
    el.touchDocument([
      { type: 'attributes', target: p, attributeName: 'style' },
    ]);
    await act();
    await act();
  };
  await restyle('display:none');
  await restyle('');
  assert.deepStrictEqual(at(), [100, 100, 100, 100]);
});

test('justify-self left and right are the page’s sides in a right-to-left containing block, and flip-start takes them to the block axis by the box’s own direction', async () => {
  // CSS Box Alignment 3, 4.2; WPT css-anchor-position/try-tactic-alignment
  const { node } = await render(
    '<style>body{margin:0}.cb{position:relative;width:400px;height:400px}' +
      '.t{position:absolute;inset:0;width:40px;height:40px}' +
      '#f{left:450px;position-try-fallbacks:--pf flip-start}' +
      '@position-try --pf{inset:0;justify-self:left;align-self:start}</style>' +
      '<div class="cb" dir="rtl"><div id="l" class="t" style="justify-self:left"></div>' +
      '<div id="r" class="t" style="justify-self:right"></div>' +
      '<div id="s" class="t" style="justify-self:start"></div>' +
      '<div id="f" class="t"></div></div>',
  );
  const el = view(node);
  const x = (id: string) => boxOf(el, id).x;
  assert.deepStrictEqual([x('l'), x('r'), x('s')], [0, 360, 360]);
  // `left` is the inline end here, which the diagonal takes to the block
  // end: `align-self: self-end`
  assert.strictEqual(boxOf(el, 'f').y, 360);
});

test('an absolute box in an absolute box is not cut by a box that clips which the outer one is outside of', async () => {
  // CSS 2.1 11.1.1: the outer box's containing block is outside the box
  // that clips, so it shows whole, and so does what it holds; the walk up
  // from the inner one went by parents past the outer, and cut it. WPT
  // css-anchor-position/position-visibility-anchors-visible-clip's
  // reference drew no anchored box for it
  const { node } = await render(
    '<div style="overflow:hidden;border:2px solid #ff0000"><div style="position:absolute;' +
      'top:50px;width:100px;height:100px"><div style="height:20px"></div>' +
      '<div style="position:absolute;width:40px;height:20px;background:#00ff00">' +
      '</div></div></div>',
  );
  const el = view(node);
  const ops: PaintOp[] = [];
  await fillsOf(el, ops);
  const [green] = clipsAround(ops, '#00ff00');
  assert.deepStrictEqual(green, []);
});

test('a positioned box that escapes a clip is painted in its place in the order, not after the layers after it', async () => {
  // CSS 2.1 Appendix E: the fixed mask and the absolute picture are both
  // `z-index: auto` layers of the viewer, in tree order, so the picture is
  // over the mask. The mask escapes the viewer's `overflow: hidden`, and was
  // put off until the clip ended, over the picture: TDesign's image viewer,
  // a lightbox on hy.tencent.ai, showed its image under the grey mask
  const { node } = await render(
    '<style>body{margin:0}</style><p>text</p>' +
      '<div style="position:fixed;inset:0;z-index:3000;overflow:hidden">' +
      '<div style="position:fixed;inset:0;background:#00ff00"></div>' +
      '<div style="position:absolute;left:20px;top:20px;width:40px;height:40px;' +
      'background:#ff0000"></div>' +
      '<div style="position:absolute;left:300px;width:10px;height:10px;' +
      'background:#0000ff"></div></div>',
  );
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops);
  const at = (color: string) =>
    ops.findIndex((op) => op.op === 'fill' && op.style === parseColor(color));
  assert.ok(at('#00ff00') >= 0 && at('#00ff00') < at('#ff0000'));
  assert.ok(at('#ff0000') < at('#0000ff'));
  // the clip is lifted for the mask alone: what the viewer holds is still cut
  assert.deepStrictEqual(clipsAround(ops, '#00ff00'), [[]]);
  assert.notDeepStrictEqual(clipsAround(ops, '#0000ff'), [[]]);
});

test('a positioned box too big for all it can be in starts at the inline start, which is the right in a right-to-left containing block', async () => {
  // CSS Box Alignment 3, 4.4.1.2; WPT css-anchor-position/anchor-center-overflow-003
  const page = (dir: string) =>
    // in from the document's left, which nothing is placed past
    '<style>body{margin:0}.cb{position:relative;width:80px;height:80px;margin-left:50px}' +
    '.a{position:absolute;left:16px;top:16px;width:10px;height:10px;anchor-name:--a}' +
    '.t{position:absolute;inset:6px;width:90px;height:90px;' +
    'position-anchor:--a;justify-self:anchor-center}</style>' +
    `<div class="cb" dir="${dir}"><div class="a"></div><div id="t" class="t"></div></div>`;
  const at = async (dir: string) => {
    const { node } = await render(page(dir));
    const x = boxOf(view(node), 't').x;
    cleanup();
    return x;
  };
  assert.deepStrictEqual([await at('ltr'), await at('rtl')], [50, 40]);
});

test('a percentage height in an absolute box its offsets size is of that height, and the box shrinks to what it makes', async () => {
  // both offsets down set and `height: auto`: the box's height is definite,
  // so a canvas `height: 100%` in it is as tall, as wide as its ratio
  // makes that, and the box is as wide as the canvas (WPT's
  // css-sizing/intrinsic-percent-replaced-007)
  const { node } = await render(
    '<style>body{margin:0}#c{position:relative;height:200px}' +
      '#a{position:absolute;top:0;bottom:100px}canvas{height:100%}</style>' +
      '<div id="c"><div id="a"><canvas id="v" width="10" height="10">' +
      '</canvas></div></div>',
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  const v = boxOf(el, 'v');
  assert.deepStrictEqual([v.width, v.height], [100, 100]);
  assert.deepStrictEqual([a.width, a.height], [100, 100]);
});

test('a clip-path on an inline box cuts all its fragments by a shape measured in its first', async () => {
  // its text is painted apart from its lines, as one an inset moves is, and
  // under its clip; the shape is placed and sized from its first fragment,
  // as Blink has it (CSS Masking 1, 5.1; WPT's css-masking/clip-path/
  // clip-path-inline-001)
  const { node } = await render(
    '<style>body{margin:0}div{width:300px;font:20px/40px sans-serif}' +
      'span{background:#00ff00;clip-path:inset(0 50% 0 0)}</style>' +
      '<div>Hello <span>wide words that go on to the next line</span></div>',
  );
  const ops: PaintOp[] = [];
  const fills = await fillsOf(view(node), ops);
  const green = fills.filter((f) => f.style === parseColor('#00ff00'));
  assert.ok(green.length >= 2, 'a fragment on each line');
  const [around] = clipsAround(ops, '#00ff00');
  const clip = around?.find((c) => c.op === 'clip');
  assert.ok(clip && clip.op === 'clip', 'under a clip');
  assert.strictEqual(clip.x, Math.round(green[0].x), 'from its first fragment');
  assert.strictEqual(clip.w, Math.round(green[0].w / 2), 'half of it across');
});

test('a percentage `top` or `bottom` is of a height a flex box or a grid makes definite', async () => {
  // stretched, flexed, or an area's; every place is Chromium's, from the top
  // of its case
  const r = (id: string, style = 'top:50%') =>
    `<div class="r" id="${id}" style="${style}"></div>`;
  const cases: [string, string, number][] = [
    ['a', `<div class="f">${'<div>' + r('a') + '</div>'}</div>`, 30],
    [
      'b',
      `<div class="f"><div style="align-self:start">${r('b')}</div></div>`,
      0,
    ],
    [
      'c',
      `<div class="f" style="height:auto"><p></p><div>${r('c', 'top:-50%')}</div></div>`,
      -25,
    ],
    [
      'd',
      `<div class="f" style="flex-direction:column"><div style="flex:1">${r('d')}</div></div>`,
      30,
    ],
    [
      'e',
      `<div class="f" style="flex-direction:column"><div>${r('e', 'bottom:50%')}</div></div>`,
      -5,
    ],
    ['f', `<div class="g"><div>${r('f')}</div></div>`, 30],
    ['g', `<div class="g">${r('g')}</div>`, 30],
    [
      'h',
      `<div class="g" style="height:auto"><p></p><div style="grid-area:1/2">${r('h')}</div></div>`,
      25,
    ],
    [
      'i',
      `<div class="f"><div class="g" style="height:auto"><div>${r('i')}</div></div></div>`,
      30,
    ],
    ['j', `<div style="height:60px"><div>${r('j')}</div></div>`, 0],
  ];
  const { node } = await render(
    '<style>body,p{margin:0}p{height:50px}.f{display:flex;height:60px}' +
      '.g{display:grid;height:60px}.r{position:relative;width:20px;height:10px}' +
      'section{height:100px}</style>' +
      cases.map(([, html]) => `<section>${html}</section>`).join(''),
  );
  const el = view(node);
  assert.deepStrictEqual(
    cases.map(([id], i) => [id, boxOf(el, id).y - i * 100]),
    cases.map(([id, , y]) => [id, y]),
  );
});

test('a sticky box in a box fixed to the viewport sticks against the viewport at rest', async () => {
  // No scroll of the pane moves a fixed box, so the sticky boxes in it were
  // left where the flow put them; they keep to the viewport as it is at
  // rest, as Chromium places them (WPT's
  // css-position/sticky/position-sticky-fixed-ancestor*)
  for (const pos of ['static', 'absolute', 'fixed']) {
    const { el } = await renderScrolled(
      '<style>html,body,div{height:100%;margin:0;width:100%}' +
        `#c{position:${pos}}#s{position:sticky;bottom:0}</style>` +
        '<div id="c"><div>x</div><div id="s">y</div></div>',
      200,
    );
    const r = el.elementRect(findById(el.document, 's')!)!;
    assert.deepStrictEqual([r.y, r.height], [0, 200], pos);
    cleanup();
  }
});

test('an absolute table, or an aligned box, between insets is as big as its content, and auto margins centre it', async () => {
  // CSS Position 3, 4.1 and 4.4: a table's automatic size is fit-content,
  // and a box aligned other than normal or stretch is its content's size,
  // which its insets do not stretch; `auto` margins take what they leave
  // (WPT's position-absolute-fit-content-auto-margin)
  const box = (id: string, style: string) =>
    '<div style="position:relative;width:40px;height:40px">' +
    `<div id="${id}" style="position:absolute;inset:0;margin:auto;${style}">` +
    '<div style="width:20px;height:20px"></div></div></div>';
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      box('t', 'display:table') +
      box('a', 'align-self:start;justify-self:start') +
      box('m', 'align-self:start;margin-top:0') +
      box('s', 'align-self:stretch;justify-self:stretch'),
  );
  const el = view(node);
  const at = (id: string) => {
    const b = boxOf(el, id) as LaidBox & { parent: LaidBox };
    return [b.x - b.parent.x, b.y - b.parent.y, b.width, b.height];
  };
  assert.deepStrictEqual(at('t'), [10, 10, 20, 20], 'a table');
  assert.deepStrictEqual(at('a'), [10, 10, 20, 20], 'aligned to its start');
  assert.deepStrictEqual(at('m')[1], 0, 'its top margin no auto one');
  assert.deepStrictEqual(at('m')[3], 20);
  assert.deepStrictEqual(at('s'), [0, 0, 40, 40], 'stretched');
});

test('an absolute table shrinks to fit in no more room than its containing block has, a negative offset or static position whatever', async () => {
  // Chromium's (WPT's css-tables/absolute-tables-008 to -011): where `left`
  // or `right` is negative, or its static position is before the block's
  // start, the room CSS 2.1 10.3.7 gives a shrink-to-fit box is wider than
  // the block, and a table takes no more than the block
  const cell =
    '<td style="padding:0">' +
    '<div style="display:inline-block;width:20px;height:10px"></div> '.repeat(
      5,
    ) +
    '</td>';
  const table = (id: string, style: string) =>
    `<table id="${id}" style="position:absolute;border-spacing:0;${style}">` +
    `<tr>${cell}</tr></table>`;
  const wrap = (inner: string) =>
    '<div style="position:relative;width:50px;height:20px;margin-left:60px">' +
    `${inner}</div>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      wrap(table('l', 'left:-40px')) +
      wrap(table('lr', 'left:-40px;right:0')) +
      wrap(table('r', 'right:-40px')) +
      wrap(`<div style="margin-left:-40px">${table('s', '')}</div>`),
  );
  const el = view(node);
  for (const id of ['l', 'lr', 'r', 's']) {
    assert.strictEqual(boxOf(el, id).width, 50, id);
  }
  assert.strictEqual(boxOf(el, 'l').x, 60 - 40, 'at its offset');
  assert.strictEqual(boxOf(el, 'r').x, 60 + 50 + 40 - 50, 'and its right');
});

test('an absolute progress, meter or colour well with both offsets on an axis and no size fills what they leave', async () => {
  // HTML's rendering section sizes them as inline blocks, as it does every
  // form control: with no size of their own, the offsets stretch them, as
  // the UA sheet's would not (WPT's position-absolute-semi-replaced-stretch-other
  // and -input)
  const { node } = await render(
    '<style>body{margin:0}.w{position:relative;width:200px;height:40px}' +
      '.w>*{position:absolute;inset:3px;margin:0;width:auto;height:auto;' +
      'box-sizing:border-box}</style>' +
      '<div class="w"><progress id="progress" value="0.4"></progress></div>' +
      '<div class="w"><meter id="meter" value="0.4"></meter></div>' +
      '<div class="w"><input id="color" type="color"></div>',
  );
  const el = view(node);
  for (const id of ['progress', 'meter', 'color']) {
    const box = boxOf(el, id);
    const parent = (box as LaidBox & { parent: LaidBox }).parent;
    assert.deepStrictEqual(
      [box.x - parent.x, box.y - parent.y, box.width, box.height],
      [3, 3, 194, 34],
      id,
    );
  }
});

test('an absolute box its insets stretch is held by a least or a greatest height that is its content', async () => {
  // CSS Sizing 3, 3.2: `max-height: fit-content` is the height the box's
  // content comes to, which no stretch takes it past (WPT's
  // position-absolute-fit-content), and `min-height: max-content` the
  // height no stretch takes it under
  const { node } = await render(
    '<style>body{margin:0}.c{position:relative;width:100px;height:200px}' +
      '.a{position:absolute;inset:0}.c.short{height:20px}' +
      'i{display:block;height:100px}</style>' +
      '<div class="c"><div class="a" id="most" style="max-height:fit-content"><i></i></div></div>' +
      '<div class="c short"><div class="a" id="least" style="min-height:max-content"><i></i></div></div>' +
      '<div class="c"><div class="a" id="free"><i></i></div></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'most').height, 100);
  assert.strictEqual(boxOf(el, 'least').height, 100);
  assert.strictEqual(boxOf(el, 'free').height, 200, 'stretched');
});

test('a page reads a fixed box where the window is scrolled to, in the turn the scroll was noticed in', async () => {
  // WPT's css-anchor-position/anchor-scroll-position-try-009: a frame finds
  // the scroll and runs the page's callback before the layout it asked for
  const { el } = await renderScrolled(
    '<!DOCTYPE html><style>html{writing-mode:vertical-lr}body{margin:0;' +
      'width:800px;height:600px}#anchor{anchor-name:--a;width:50px;' +
      'height:50px;margin-block-start:400px;margin-inline-start:100px}' +
      '#box{position:fixed;width:50px;height:50px;position-anchor:--a;' +
      'position-try-fallbacks:--before;inset-block-start:anchor(end);' +
      'inset-inline-start:anchor(start)}@position-try --before{' +
      'inset-block-start:auto;inset-block-end:anchor(start)}</style>' +
      '<div id="anchor"></div><div id="box"></div>',
    300,
    400,
  );
  const across = () => {
    const x = (id: string) =>
      el.elementRect(findById(el.document, id) as never)!.x;
    return x('box') - x('anchor');
  };
  assert.equal(across(), -50, 'before it, where there is no room after it');
  await act();
  const pane = paneOf(el) as unknown as {
    scrollTo(to: { x: number; y: number }): void;
  };
  pane.scrollTo({ x: 400, y: 0 });
  // what aims a press follows the scroll and lays nothing out
  el.elementAtPoint(10, 10);
  assert.equal(across(), 50, 'after it, where there is now');
});

test('a sticky box in an absolute box that escapes a scroll container keeps to the viewport', async () => {
  // the scroll container a sticky box keeps to is the nearest one in its
  // containing block chain, which the absolute box placed against the
  // initial containing block leaves the scroller out of (CSS Position 3,
  // 3.4; csswg-drafts#3185, WPT's position-sticky-escape-scroller-004)
  const { rect, scrolled } = await paned(
    '<style>body{margin:0}</style>' +
      '<div style="width:200px;height:200px;overflow:scroll">' +
      '<div style="position:absolute;top:100px;height:2000px">' +
      '<div id="s" style="position:sticky;top:0;width:200px;height:200px"></div>' +
      '</div><div style="height:1000px"></div></div>' +
      '<div style="height:3000px"></div>',
  );
  assert.strictEqual(rect('s').y, 100, 'at rest, where the flow has it');
  await scrolled(1000);
  // held at the top of the viewport, which is 1000px down the document
  assert.strictEqual(rect('s').y, 1000);
});

metric(
  'a document with an anchor keeps the blocks no anchor places, and an anchored box follows its anchor where a change moved it',
  async () => {
    // a tree with anchors kept no block at all: chrome.dev/css-wrapped-2026,
    // whose demos anchor a few boxes, laid out all of its 9,900 boxes five
    // times over at every change a scroll made
    const sections = Array.from(
      { length: 8 },
      (_, i) =>
        `<section><p>section ${i} with a line of words in it</p></section>`,
    ).join('');
    const source = (more: string) =>
      '<style>body{margin:0;width:300px}p{margin:0 0 4px}' +
      '#a{anchor-name:--a;width:40px;height:10px}' +
      '#p{position:absolute;position-anchor:--a;top:anchor(bottom);' +
      'left:anchor(right);width:20px;height:20px}' +
      '#h{width:30px;position:absolute;position-area:bottom;' +
      'position-anchor:--a;position-try-fallbacks:flip-block}' +
      '#d{height:inherit}</style>' +
      `<section><p id="t">top${more}</p></section>` +
      sections +
      '<div id="a"></div><div id="p"></div><div id="h"><div id="d">x</div></div>' +
      sections;
    const { node } = await render(source(''), 300);
    const el = view(node);
    await act();
    const was = boxOf(el, 'a').y;
    const top = findById(el.document, 't')!;
    const text = createText(
      ' and enough more words to take another line or two',
    );
    appendChild(top, text);
    const before = boxLayoutsMade();
    const kept = blocksKept();
    el.touchDocument([
      {
        type: 'childList',
        target: top,
        addedNodes: [text],
        removedNodes: [],
        previousSibling: null,
        nextSibling: null,
      },
    ]);
    await act();
    const made = boxLayoutsMade() - before;
    // the paragraph, what holds it and what an anchor places, and the other
    // sections kept: where every box of the document was laid out again
    assert.ok(made <= 10, `${made} boxes laid out`);
    assert.ok(blocksKept() - kept >= 15, 'the other sections kept');
    const { node: fresh } = await render(
      source(' and enough more words to take another line or two'),
      300,
    );
    const whole = view(fresh);
    for (const id of ['a', 'p', 'h', 'd']) {
      const kept = boxOf(el, id);
      const laid = boxOf(whole, id);
      assert.deepStrictEqual(
        [kept.x, kept.y, kept.width, kept.height],
        [laid.x, laid.y, laid.width, laid.height],
        id,
      );
    }
    assert.ok(boxOf(el, 'a').y > was, 'the anchor moved down');
  },
);

test('a box centred about its static position shrinks to fit in twice the room there is to the nearer side', async () => {
  // CSS Position 3, 4.1 (WPT's position-absolute-center-001 and -002)
  const words =
    '<i style="display:inline-block;inline-size:50px;block-size:10px"></i>';
  const { node } = await render(
    '<style>.c{position:relative;width:100px;height:100px}' +
      '.f{display:flex;position:static}</style>' +
      '<div class="c"><div class="f" style="width:40px;margin-left:10px;justify-content:center">' +
      `<div id="a" style="position:absolute;top:0">${words} ${words}</div></div></div>` +
      '<div class="c"><div class="f" style="width:40px;margin-left:10px;justify-content:flex-end">' +
      `<div id="e" style="position:absolute;top:0">${words} ${words}</div></div></div>` +
      '<div class="c"><div style="height:10px"></div><div class="f" style="height:40px;align-items:center">' +
      `<div id="v" style="position:absolute;left:0;writing-mode:vertical-rl">${words} ${words}</div></div></div>`,
    400,
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').width, 60);
  assert.strictEqual(boxOf(el, 'e').width, 50);
  assert.strictEqual(boxOf(el, 'v').height, 60);
});

test('insets that leave less than nothing leave no room for fit-content either', async () => {
  // WPT's position-absolute-negative-sized-imcb-fit-content
  const item = '<i style="display:inline-block;width:10px;height:10px"></i>';
  const { node } = await render(
    '<div style="position:relative;width:20px;height:20px"><div id="a" ' +
      'style="position:absolute;inset:18px;margin:-10px;width:fit-content;' +
      `font-size:0">${item} ${item} ${item}</div></div>`,
    400,
  );
  assert.strictEqual(boxOf(view(node), 'a').width, 20);
});

test("a cell's relative offset down is a percentage of its row's own height", async () => {
  // WPT's position-relative-013: not of what its cells made the row
  const { node } = await render(
    '<table style="border-spacing:0"><tr id="ra" style="height:10px"><td id="a" ' +
      'style="position:relative;top:100%;padding:0"><div style="height:80px">' +
      '</div></td></tr><tr id="rb"><td id="b" style="position:relative;top:100%;' +
      'padding:0"><div style="height:30px"></div></td></tr></table>',
    400,
  );
  const el = view(node);
  const y = (id: string) => boxOf(el, id).y - boxOf(el, `r${id}`).y;
  assert.strictEqual(y('a'), 10);
  assert.strictEqual(y('b'), 0);
});

test('a box its hidden anchor hides is reached by what scrolls it all the same', async () => {
  // WPT's css-anchor-position/anchor-scroll-011: `position-visibility` hides
  // it as `visibility` would, where a box past a clamp point is nowhere
  const { node } = await render(
    '<style>#o{width:200px;height:200px;position:relative;overflow:scroll}' +
      '#i{width:100px;height:100px;overflow:scroll}#a{anchor-name:--a;height:20px}' +
      '#p{position:absolute;position-anchor:--a;left:anchor(left);top:anchor(bottom);width:100px;height:100px}</style>' +
      '<div id="o"><div id="i"><div style="height:330px"></div><div id="a"></div></div><div id="p"></div></div>',
  );
  const state = scrollStateOf(boxOf(view(node), 'o') as unknown as Box);
  assert.equal(state.height, 450);
});
