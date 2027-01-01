// <Html> — vertical writing modes (CSS Writing Modes 4): a box whose lines
// run down the page is the root of a flow laid out in a frame turned a
// quarter (`layout/writing.ts`), and sized in the page's axes from what the
// frame came to; its logical properties map by its writing mode; and what
// its text sets upright is drawn upright.
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { cleanup, fireEvent, waitFor } from 'react-x11/test';
import { act, pixelAt, renderX11, screen } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import type { HtmlViewNode } from '../../src/html/index.js';
import { Html, useHtmlHandle } from '../../src/html/index.js';
import {
  FONTS,
  boxOf,
  edgesOf,
  fillsOf,
  findById,
  h,
  linesOf,
  metric,
  pixelsIn,
  pixelsPng,
  rebuilt,
  render,
  render2x,
  renderScrolled,
  renderWithBytes,
  scriptedPage,
  snapshot,
  bytesApart,
  treeOf,
  view,
} from './harness.js';
import { setModal } from '../../src/html/dom.js';
import type { PaintOp, Region } from './harness.js';
import type { DocumentRun, FontsLike } from '../../src/html/layout/inline.js';
import {
  FRAMES,
  uprightCells,
  uprightInMixed,
} from '../../src/html/layout/writing.js';

afterEach(cleanup);

const PAGE =
  '<style>html{background:#ffffff}body{margin:0;font:16px sans-serif;' +
  'color:#000000}</style>';

/** An element's rect, in the document's CSS pixels (`elementRect`). */
function rectOf(el: HtmlViewNode, id: string) {
  const target = findById(el.document, id);
  assert.ok(target, `#${id} is in the document`);
  const rect = el.elementRect(target);
  assert.ok(rect, `#${id} has a box`);
  return rect;
}

/** The element under the middle of another's rect: a logical window
 *  point, where the element's corner is a device one. */
function hitAtMiddleOf(
  el: HtmlViewNode,
  id: string,
  scale = 1,
): string | undefined {
  const r = rectOf(el, id);
  const { abs } = el as unknown as DrawnNode;
  return el.elementAtPoint(
    abs.x / scale + r.x + r.width / 2,
    abs.y / scale + r.y + r.height / 2,
  )?.attribs.id;
}

function computed(el: HtmlViewNode, id: string): Record<string, string> {
  const style = el.computedStyle(findById(el.document, id)!);
  assert.ok(style, `#${id} is styled`);
  return style;
}

/** The rectangle around the pixels of a window region darker than `below`
 *  in every channel, and how many there are. */
async function inkIn(
  ctx: unknown,
  region: Region,
  below = 128,
): Promise<{
  x: number;
  y: number;
  width: number;
  height: number;
  count: number;
  rows: number[];
}> {
  const { width, height } = region;
  const data = await pixelsIn(ctx, region);
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  let count = 0;
  const rows = new Array<number>(height).fill(0);
  for (let i = 0; i < width * height; i += 1) {
    if (data[i * 4] >= below || data[i * 4 + 1] >= below) continue;
    if (data[i * 4 + 2] >= below) continue;
    count += 1;
    const x = i % width;
    const y = Math.floor(i / width);
    rows[y] += 1;
    x1 = Math.min(x1, x);
    x2 = Math.max(x2, x);
    y1 = Math.min(y1, y);
    y2 = Math.max(y2, y);
  }
  return count
    ? {
        x: x1 + region.x,
        y: y1 + region.y,
        width: x2 - x1 + 1,
        height: y2 - y1 + 1,
        count,
        rows: rows.slice(y1, y2 + 1),
      }
    : { x: 0, y: 0, width: 0, height: 0, count, rows: [] };
}

test('writing-mode and text-orientation are read, by their old names and values too, and inherited', async () => {
  const { node } = await render(
    '<div id="a" style="writing-mode:vertical-rl"><span id="b">x</span></div>' +
      '<div id="c" style="-ms-writing-mode:tb-rl"></div>' +
      '<div id="d" style="-webkit-writing-mode:vertical-lr;' +
      'text-orientation:sideways-right"></div>' +
      '<div id="e" style="writing-mode:sideways-lr;' +
      '-webkit-text-orientation:upright"><i id="f">x</i></div>' +
      '<div id="g" style="writing-mode:vertical-rl;writing-mode:diagonal">' +
      '</div><div id="h" style="writing-mode:vertical-rl;' +
      'writing-mode:lr-tb"></div>',
  );
  const el = view(node);
  const mode = (id: string) => computed(el, id)['writing-mode'];
  const orientation = (id: string) => computed(el, id)['text-orientation'];
  assert.deepStrictEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(mode), [
    'vertical-rl',
    'vertical-rl',
    'vertical-rl',
    'vertical-lr',
    'sideways-lr',
    'sideways-lr',
    'vertical-rl',
    'horizontal-tb',
  ]);
  assert.deepStrictEqual(['a', 'd', 'e', 'f'].map(orientation), [
    'mixed',
    'sideways',
    'upright',
    'upright',
  ]);
});

test('a ch in a vertical line set upright is an em, the advance a glyph stands in there', async () => {
  // CSS Values 4, 6.1.1: the advance of the "0" along the inline axis
  // (WPT css-writing-modes/ch-units-vrl-*)
  const { node } = await render(
    '<style>div{font-size:20px;height:5ch;width:5ch}</style>' +
      '<div id="up" style="writing-mode:vertical-rl;text-orientation:upright"></div>' +
      '<div id="side" style="writing-mode:vertical-rl"></div>' +
      '<div id="flat"></div>',
  );
  const el = view(node);
  assert.deepStrictEqual(
    [rectOf(el, 'up').width, rectOf(el, 'up').height],
    [100, 100],
  );
  // not where the text is turned, which is the "0"'s width
  assert.notStrictEqual(rectOf(el, 'side').width, 100);
  assert.strictEqual(rectOf(el, 'side').width, rectOf(el, 'flat').width);
});

test('a line-clamp container in a vertical writing mode clamps its lines, and is as wide as those it keeps', async () => {
  // WPT's line-clamp-wm-vrl-001 and line-clamp-auto-wm-vrl-001: the clamp
  // counts the lines of the frame its content is turned in, and an `auto`
  // clamp fills the container's block size, which is its width
  const { node } = await render(
    '<style>body{margin:0} div{font:20px/1 monospace;inline-size:8ch;' +
      'writing-mode:vertical-rl}</style>' +
      '<div id="n" style="line-clamp:2">A<br>B<br>C<br>D</div>' +
      '<div id="a" style="line-clamp:auto;max-block-size:3lh">' +
      'A<br>B<br>C<br>D</div>' +
      '<div id="x">A<br>B<br>C<br>D</div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'x').width, 80);
  assert.strictEqual(boxOf(el, 'n').width, 40);
  assert.strictEqual(boxOf(el, 'a').width, 60);
});

test('logical properties map by the writing mode, wherever it is declared', async () => {
  // CSS Writing Modes 4, 6.4: the block axis starts at the right of
  // vertical-rl and at the left of vertical-lr and sideways-lr, and the
  // inline axis runs down the page, up it in sideways-lr
  const { node } = await render(
    '<style>body{margin:0}.m{margin-block-start:7px}' +
      '.v{writing-mode:vertical-rl}</style>' +
      '<div id="rl" style="writing-mode:vertical-rl;margin-block-start:10px;' +
      'margin-inline-start:4px;padding-block-end:3px;inline-size:50px;' +
      'block-size:20px;border-start-end-radius:6px"></div>' +
      '<div id="lr" style="writing-mode:vertical-lr;margin-block:1px 2px;' +
      'padding-inline-end:5px"></div>' +
      '<div id="up" style="writing-mode:sideways-lr;margin-inline-start:6px;' +
      'padding-block-start:8px"></div>' +
      '<div id="rtl" dir="rtl" style="writing-mode:vertical-rl;' +
      'margin-inline-start:9px"></div>' +
      '<div id="o" class="m v"></div>',
  );
  const el = view(node);
  const sides = (id: string, what: string) => {
    const s = computed(el, id);
    return ['top', 'right', 'bottom', 'left'].map(
      (side) => s[`${what}-${side}`],
    );
  };
  assert.deepStrictEqual(sides('rl', 'margin'), ['4px', '10px', '0px', '0px']);
  assert.deepStrictEqual(sides('rl', 'padding'), ['0px', '0px', '0px', '3px']);
  const rl = computed(el, 'rl');
  assert.deepStrictEqual(
    [rl.width, rl.height],
    ['20px', '50px'],
    'its inline size is its height',
  );
  assert.deepStrictEqual(
    edgesOf(boxOf(el, 'rl')).style.borderRadius,
    [0, 0, 6, 0],
    'block start and inline end are its bottom right',
  );
  assert.deepStrictEqual(sides('lr', 'margin'), ['0px', '2px', '0px', '1px']);
  assert.deepStrictEqual(sides('lr', 'padding'), ['0px', '0px', '5px', '0px']);
  assert.deepStrictEqual(sides('up', 'margin'), ['0px', '0px', '6px', '0px']);
  assert.deepStrictEqual(sides('up', 'padding'), ['0px', '0px', '0px', '8px']);
  assert.deepStrictEqual(
    sides('rtl', 'margin'),
    ['0px', '0px', '9px', '0px'],
    'right to left, the inline start is the bottom',
  );
  assert.deepStrictEqual(
    sides('o', 'margin'),
    ['0px', '7px', '0px', '0px'],
    'a rule before the one that sets the writing mode maps by it',
  );
});

test("the root element is laid out in its body's writing mode, and hands its own to what it holds", async () => {
  // CSS Writing Modes 4, 8: the principal writing mode is the body's; the
  // root takes it as its used value, and no orthogonal flow is made
  // between the two (WPT css-writing-modes/wm-propagation-body-*)
  const { node } = await render(
    '<html id="root"><style>html{writing-mode:vertical-lr}body{margin:0;' +
      'writing-mode:horizontal-tb}html::after{content:"a b c";display:block}' +
      '</style><div id="d" style="height:20px">x</div>',
  );
  const el = view(node);
  const d = rectOf(el, 'd');
  // the body fills the line, across the page
  assert.strictEqual(d.width, 400);
  assert.strictEqual(computed(el, 'd')['writing-mode'], 'horizontal-tb');
  // and the root's own writing mode is what it computes to
  assert.strictEqual(computed(el, 'root')['writing-mode'], 'vertical-lr');
  cleanup();
  // a vertical body puts its first block where its lines start: the right
  // of the page for vertical-rl
  const turned = await render(
    '<html><style>body{margin:0;writing-mode:vertical-rl}</style>' +
      '<body><div id="d" style="width:20px;height:20px"></div></body></html>',
  );
  const r = rectOf(view(turned.node), 'd');
  assert.strictEqual(r.x + r.width, 400, `at the right: ${r.x}`);
});

test("the user agent's margins and paddings are logical, and an element's own dir maps them", async () => {
  // HTML 15.3.3, 15.3.7, 15.3.8: a paragraph's margins are along its
  // block axis, a list's indent and a quotation's rule before its lines
  // start — on the left and right of a vertical paragraph, and on the
  // right of a list its `dir` makes right to left
  const { node } = await render(
    '<style>body{margin:0;font:10px sans-serif}</style>' +
      '<p id="p">a</p>' +
      '<p id="vp" style="writing-mode:vertical-lr">a</p>' +
      '<p id="rp" style="writing-mode:vertical-rl">a</p>' +
      '<ul id="ul"><li>a</li></ul>' +
      '<ul id="rtl" dir="rtl"><li>a</li></ul>' +
      '<blockquote id="q" dir="rtl">a</blockquote>' +
      '<dl><dd id="dd" style="writing-mode:vertical-rl">a</dd></dl>' +
      '<div dir="rtl"><ol id="in"><li>a</li></ol></div>',
  );
  const el = view(node);
  const sides = (id: string, what: string) => {
    const s = computed(el, id);
    return ['top', 'right', 'bottom', 'left'].map(
      (side) => s[`${what}-${side}${what === 'border' ? '-width' : ''}`],
    );
  };
  assert.deepStrictEqual(sides('p', 'margin'), ['10px', '0px', '10px', '0px']);
  assert.deepStrictEqual(
    sides('vp', 'margin'),
    ['0px', '10px', '0px', '10px'],
    "a vertical paragraph's margins are on its left and right",
  );
  assert.deepStrictEqual(sides('rp', 'margin'), ['0px', '10px', '0px', '10px']);
  assert.deepStrictEqual(sides('ul', 'padding'), ['0px', '0px', '0px', '40px']);
  assert.deepStrictEqual(
    sides('rtl', 'padding'),
    ['0px', '40px', '0px', '0px'],
    "a list's own dir puts its indent on the right",
  );
  assert.deepStrictEqual(sides('q', 'padding'), ['0px', '10px', '0px', '0px']);
  assert.deepStrictEqual(
    sides('q', 'border'),
    ['0px', '3px', '0px', '0px'],
    "and a quotation's rule",
  );
  assert.deepStrictEqual(
    sides('dd', 'margin'),
    ['40px', '0px', '0px', '0px'],
    "a vertical definition's indent is above it",
  );
  assert.deepStrictEqual(
    sides('in', 'padding'),
    ['0px', '40px', '0px', '0px'],
    'as it is for a direction inherited',
  );
});

test('an inline element in another writing mode than its parent is an inline-block', async () => {
  const { node } = await render(
    '<p>a <span id="s" style="writing-mode:vertical-rl">b</span> ' +
      '<span id="t" style="writing-mode:horizontal-tb">c</span></p>' +
      '<div style="writing-mode:vertical-rl"><span id="u">d</span></div>',
  );
  const el = view(node);
  assert.strictEqual(computed(el, 's').display, 'inline-block');
  assert.strictEqual(computed(el, 't').display, 'inline', 'the same mode');
  assert.strictEqual(computed(el, 'u').display, 'inline', 'as its parent');
});

test("an over-constrained relative box in a vertical-lr flow takes its left, which starts the flow's block axis", async () => {
  // CSS Position 3, 3.4: of two insets in an axis, the one at the start of
  // the containing block's axis wins; across a `vertical-lr` flow that is
  // `left`, which is the bottom of the frame it is laid out in (WPT's
  // css-writing-modes/overconstrained-rel-pos-ltr-left-right-vlr-005)
  for (const [mode, x] of [
    ['vertical-lr', 80],
    ['vertical-rl', -80],
  ] as const) {
    const { node } = await render(
      `<style>body{margin:0}#v{writing-mode:${mode};width:300px;height:100px}` +
        '#r{position:relative;left:80px;right:80px;width:50px;height:50px}' +
        `</style><div id="v"><div id="r"></div></div>`,
    );
    const el = view(node);
    const still = mode === 'vertical-lr' ? 0 : 250;
    assert.strictEqual(rectOf(el, 'r').x, still + x, mode);
    cleanup();
  }
});

test("an absolute box in a vertical writing mode is no taller than what its insets leave of its containing block's height", async () => {
  // CSS Position 3, 4.1: the room an orthogonal flow fits its content in is
  // its inset-modified containing block's (WPT css-anchor-position/
  // anchor-center-htb-vrl)
  const text = 'a a a a a a a a a a a a a a a a a a a a a a a a';
  const { node } = await render(
    '<style>body{margin:0}.cb{position:relative;width:100px;height:100px}' +
      '.t{position:absolute;writing-mode:vertical-rl;width:20px;left:0;' +
      'line-height:10px}</style>' +
      `<div class="cb"><div class="t" id="none">${text}</div></div>` +
      `<div class="cb"><div class="t" id="top" style="top:20px">${text}</div></div>` +
      `<div class="cb"><div class="t" id="both" style="top:10px;bottom:-20px">${text}</div></div>`,
  );
  const el = view(node);
  assert.deepStrictEqual(
    ['none', 'top', 'both'].map((id) => boxOf(el, id).height),
    [100, 80, 110],
  );
});

test('an absolute box that was inline-level is placed on its line in a vertical flow, where the pen stood, and a block-level one under it', async () => {
  // CSS 2.1 10.3.7 and 10.6.4 in the frame's axes (CSS Writing Modes 4,
  // 7.1; WPT css-writing-modes/abs-pos-non-replaced-vlr-003 and its kin):
  // a box's static position is where the flow would have put it, and an
  // inline one would have been after what the line held
  for (const [mode, line] of [
    ['vertical-lr', 80],
    ['vertical-rl', 220],
  ] as const) {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        `<div style="position:relative;writing-mode:${mode};width:320px;` +
        'height:320px;font:20px/20px sans-serif">' +
        '<div style="width:80px;height:160px"></div>' +
        '<span style="display:inline-block;width:10px;height:24px"></span>' +
        '<span id="inline" style="position:absolute">X</span>' +
        '<div id="block" style="position:absolute;width:10px;height:10px"></div>' +
        '</div>',
    );
    const el = view(node);
    const inline = rectOf(el, 'inline');
    assert.deepStrictEqual(
      [inline.x, inline.y],
      [line, 24],
      `${mode}, on the line`,
    );
    // a block would have broken the line: it goes under it, at its start
    const block = rectOf(el, 'block');
    assert.deepStrictEqual(
      [block.x, block.y],
      [mode === 'vertical-lr' ? line + 20 : line - 10, 0],
      `${mode}, after the line`,
    );
  }
});

metric(
  'an image, a background image and a gradient in a vertical flow are upright, level with the page',
  async () => {
    // they are physical (CSS Writing Modes 4, 7.1): only the lines turn. A
    // frame turns all it draws a quarter, and they were drawn turned with it
    const half = pixelsPng(20, 10, (_x, y) =>
      y < 5 ? [255, 0, 0] : [0, 255, 0],
    );
    const { result } = await renderWithBytes(
      '<style>body{margin:0}div{width:20px;height:10px}</style>' +
        '<div style="writing-mode:vertical-rl;width:100px;height:40px">' +
        '<img src="half.png" width="20" height="10" style="display:block">' +
        '<div style="background:url(half.png) no-repeat"></div>' +
        '<div style="background:linear-gradient(to bottom,#f00 50%,#0f0 50%)"></div>' +
        '</div>',
      { 'half.png': half },
      200,
    );
    // each is 20 wide and 10 tall on the page, from the right, the image's
    // red half at its top and its green half at its bottom
    for (const [what, x] of [
      ['image', 80],
      ['background', 60],
      ['gradient', 40],
    ] as const) {
      const top = await pixelsIn(result.ctx, {
        x: x + 10,
        y: 2,
        width: 1,
        height: 1,
      });
      const bottom = await pixelsIn(result.ctx, {
        x: x + 10,
        y: 7,
        width: 1,
        height: 1,
      });
      assert.deepStrictEqual(
        [[...top.slice(0, 3)], [...bottom.slice(0, 3)]],
        [
          [255, 0, 0],
          [0, 255, 0],
        ],
        what,
      );
    }
  },
);

test('a horizontal block in a vertical root, with no width to go by, is as wide as the initial containing block across the page', async () => {
  // CSS Writing Modes 4, 7.3.1: the room an orthogonal flow falls back to
  // is the initial containing block's along its inline axis, which runs
  // across the page for a horizontal box in a vertical flow's frame — the
  // viewport's width, whatever the body's margins leave (WPT's
  // css-writing-modes/sizing-orthog-htb-in-vlr-001)
  for (const mode of ['vertical-lr', 'vertical-rl']) {
    const { node } = await render(
      `<!doctype html><style>html{writing-mode:${mode}}body{margin:0 50px;font:10px/1 monospace}` +
        '#h{writing-mode:horizontal-tb}</style>' +
        `<div><div id="h">${'ab '.repeat(200)}</div></div>`,
    );
    assert.strictEqual(rectOf(view(node), 'h').width, 400, mode);
    cleanup();
  }
});

test('an orthogonal item its row stretches sets its lines along all of that height, in a grid and a flex box', async () => {
  // CSS Grid 1, 11.1 and CSS Flexbox 1, 9.4 step 11: a stretched item is
  // laid out at the size it is stretched to. Its lines kept the length its
  // content came to, so text that starts at the bottom, or is centred,
  // stayed at the top (WPT's subgrid/orthogonal-writing-mode-002 and -004).
  // Every place is Chrome's.
  const item = (id: string, style: string) =>
    `<p style="${style}"><b id="${id}"></b></p>`;
  const up = 'writing-mode:vertical-lr;direction:rtl';
  const centred = 'writing-mode:vertical-rl;text-align:center';
  const { node } = await render(
    '<style>body{margin:0;font:0/0 serif}p{margin:0}.g{display:grid;' +
      'grid:auto/auto auto}.f{display:flex}.g,.f{width:max-content;' +
      'height:max-content}b{display:inline-block;width:12px;height:14px}' +
      'i{display:block;width:9px;height:44px}</style>' +
      `<div class="g">${item('a', up)}<i></i></div>` +
      `<div class="g">${item('b', centred)}<i></i></div>` +
      `<div class="f">${item('c', up)}<i></i></div>` +
      `<div class="f">${item('d', centred)}<i></i></div>` +
      '<div class="g" style="writing-mode:vertical-rl">' +
      `${item('e', 'writing-mode:horizontal-tb')}` +
      '<i style="width:60px;height:9px"></i></div>',
  );
  const el = view(node);
  const at = (id: string) => {
    const r = el.elementRect(findById(el.document, id)!)!;
    return [r.x, r.y % 44];
  };
  assert.deepStrictEqual(['a', 'b', 'c', 'd'].map(at), [
    [0, 30],
    [0, 15],
    [0, 30],
    [0, 15],
  ]);
  assert.strictEqual(at('e')[0], 0, 'the left of an item 60 across');
});

test("an orthogonal flow's percentage of a size its containing block does not have is of the room it falls back to", async () => {
  // CSS Writing Modes 4, 7.3.1: `height: 50%` on a vertical box whose
  // containing block's height is `auto` is half the initial containing
  // block's, and `width: 50%` on a horizontal box in a vertical flow half
  // its width, as all three engines take it (WPT's
  // css-writing-modes/sizing-orthog-prct-vlr-in-htb-001 and
  // two-levels-of-orthogonal-flows-percentage)
  const { node } = await render(
    '<!doctype html><style>body{margin:0;font:10px/1 monospace}</style>' +
      '<div id="r" style="height:50vh"></div>' +
      `<div><div id="v" style="writing-mode:vertical-lr;height:50%">${'ab '.repeat(300)}</div></div>` +
      '<div style="writing-mode:vertical-rl"><div id="h" ' +
      `style="writing-mode:horizontal-tb;width:50%">${'ab '.repeat(300)}</div></div>`,
  );
  const el = view(node);
  const { height } = el.elementRect(findById(el.document, 'v')!)!;
  const { width } = rectOf(el, 'h');
  assert.strictEqual(width, 200, 'half the width across');
  assert.strictEqual(height, rectOf(el, 'r').height, 'half the height down');
});

test('a horizontal block in a vertical flow is a frame of its own, which turns back what the flow turned', async () => {
  // CSS Writing Modes 4, 7.3: an orthogonal flow inside an orthogonal flow
  // (WPT css-anchor-position/anchor-center-vrl-htb). Its width is the room
  // the page has across it, fit to its content, its text runs across the
  // page, and a page reads it as it is drawn
  const text = 'a a a a a a a a a a a a a a a a a a a a a a a a';
  const { node } = await render(
    '<style>body{margin:0}.cb{position:relative;writing-mode:vertical-rl;' +
      'width:100px;height:100px}.t{writing-mode:horizontal-tb;line-height:10px}' +
      '.abs{position:absolute;top:0}</style>' +
      `<div class="cb"><div class="t" id="flow">${text}</div></div>` +
      `<div class="cb"><div class="t abs" id="abs" style="left:20px">${text}</div></div>` +
      `<div class="cb"><div class="t abs" id="short" style="right:0">a a</div></div>`,
  );
  const el = view(node);
  const flow = rectOf(el, 'flow');
  // as wide as the vertical box across, and its lines stacked down the page
  assert.strictEqual(flow.width, 100);
  assert.ok(flow.height > 10, `its lines run across: ${flow.height}`);
  assert.strictEqual(flow.y, 0);
  // what its insets leave across the page
  const abs = rectOf(el, 'abs');
  assert.deepStrictEqual([abs.x - 0, abs.width], [20, 80]);
  // and no wider than what it holds, against its right
  const short = rectOf(el, 'short');
  assert.ok(short.width < 50, `fit to its content: ${short.width}`);
  assert.strictEqual(short.x + short.width, 100);
  assert.strictEqual(short.height, 10, 'one line, across the page');
});

metric(
  "vertical-align: middle in a vertical line sets a box's middle half the parent's x-height over its central baseline",
  async () => {
    // CSS Writing Modes 4, 7.5: in a vertical line set upright or mixed the
    // parent's dominant baseline is its central one, and `middle` is half its
    // x-height over that, towards the line's over side — the right of a
    // `vertical-rl` line (WPT's css-writing-modes/vertical-alignment-vrl-022)
    const { node } = await render(
      '<style>body{margin:0}#v{writing-mode:vertical-rl;font:40px/3 serif}' +
        'span{font-size:10px}</style>' +
        '<div id="v">x<span id="b">x</span><span id="m" style="vertical-align:middle">x</span></div>',
    );
    const el = view(node);
    const centre = (id: string) => {
      const r = rectOf(el, id);
      return r.x + r.width / 2;
    };
    const over = centre('m') - centre('b');
    assert.ok(over > 4 && over < 20, `over the central baseline: ${over}`);
  },
);

test("an inline-block's and an inline-table's baseline in a vertical-lr line are where the flow is put back to", async () => {
  // A `vertical-lr` flow is laid out as `vertical-rl` and put back across
  // (`reflectFrame`), the line moved whole and the lines inside an atomic
  // on it put back across the atomic: the line was lined up with the
  // atomic's other line, its first where its last was meant and its last
  // where its first was (WPT css-writing-modes/inline-block-alignment-003,
  // 005, 007 and inline-table-alignment-003, 005)
  const { node } = await render(
    '<style>body{margin:0}div{writing-mode:vertical-lr;font:20px/1 sans-serif}' +
      '.b{display:block}</style>' +
      '<div>A<span style="display:inline-block;font-size:40px">' +
      '<span class="b" id="bf">F</span><span class="b" id="bl">L</span></span>' +
      '<span id="bo">O</span></div>' +
      '<div>A<span style="display:inline-table;font-size:40px">' +
      '<span style="display:table-row" id="tf">F</span>' +
      '<span style="display:table-row" id="tl">L</span></span>' +
      '<span id="to">O</span></div>',
  );
  const el = view(node);
  const middle = (id: string) => {
    const r = rectOf(el, id);
    return r.x + r.width / 2;
  };
  // the inline-block's last line, which is at its right
  assert.ok(middle('bf') < middle('bl'), 'its lines left to right');
  assert.ok(
    Math.abs(middle('bo') - middle('bl')) < 1,
    `on its last line: ${middle('bo')} by ${middle('bl')}`,
  );
  // the inline-table's first row, which is at its left
  assert.ok(middle('tf') < middle('tl'), 'its rows left to right');
  assert.ok(
    Math.abs(middle('to') - middle('tf')) < 1,
    `on its first row: ${middle('to')} by ${middle('tf')}`,
  );
});

test('a baseline an item makes up in a vertical-lr flow set sideways is at the edge it is put back to', async () => {
  // Set sideways, a vertical line's baseline is the alphabetic one, and an
  // item with none makes one up at its line-under edge, its left. A
  // `vertical-lr` flow is laid out as `vertical-rl` and put back across
  // (`reflectFrame`), which moves the item in an inline grid or flex box
  // and not the line that box is on: the squares beside it were lined up
  // with the box's other side (WPT's css-grid/alignment/
  // grid-container-baseline-001). And in a flex box, an item's line is put
  // back whole, its baseline still at the line's left (css-flexbox/
  // baseline-synthesis-003).
  const { node } = await render(
    '<style>body{margin:0}.v{writing-mode:vertical-lr;' +
      'text-orientation:sideways;line-height:0}' +
      'b{display:inline-block;width:20px;height:10px}' +
      '.w{width:90px;height:20px}.n{width:40px;height:20px;' +
      'align-self:baseline}</style>' +
      '<div class="v"><b id="g"></b><div style="display:inline-grid;' +
      'grid-auto-flow:column"><div class="w"></div>' +
      '<div id="gi" class="n"></div></div></div>' +
      '<div class="v"><b id="f"></b><div style="display:inline-flex">' +
      '<div class="w"></div><div id="fi" class="n"></div></div></div>' +
      '<div class="v" style="display:flex;align-items:baseline">' +
      '<div id="e" class="w"></div><div id="l" class="w"><b></b></div></div>',
  );
  const el = view(node);
  const x = (id: string) => rectOf(el, id).x;
  assert.deepStrictEqual([x('g'), x('gi')], [0, 0], 'by an inline grid');
  assert.deepStrictEqual([x('f'), x('fi')], [0, 0], 'by an inline flex box');
  assert.deepStrictEqual([x('e'), x('l')], [0, 0], 'in a flex box');
});

test('an inline-block in a vertical-lr line keeps its left margin at its left, as in vertical-rl', async () => {
  // A line is moved whole when a `vertical-lr` flow is put back across, so
  // what is on it keeps the margins it has on the page: handed them in the
  // order a block put back takes them (`REFLECTED_MARGINS`), an inline-block
  // with a 12px left margin and a 6px right one stood 6px left of where it
  // goes (WPT css-grid/alignment/self-baseline/*-ref.html)
  for (const mode of ['vertical-lr', 'vertical-rl']) {
    const { node } = await render(
      `<style>body{margin:0}div{writing-mode:${mode};font:20px/1 sans-serif;` +
        'width:100px;height:100px}span{display:inline-block;width:10px;' +
        'height:10px;margin:0 6px 0 12px}</style><div><span id="s"></span></div>',
    );
    const el = view(node);
    const r = rectOf(el, 's');
    const used = computed(el, 's');
    assert.strictEqual(used['margin-left'], '12px', `${mode}: its left margin`);
    assert.strictEqual(
      used['margin-right'],
      '6px',
      `${mode}: its right margin`,
    );
    if (mode === 'vertical-lr') {
      // the line's left is the block's: the margin box starts there
      assert.strictEqual(r.x, 12, `${mode}: ${r.x}`);
    } else {
      assert.strictEqual(r.x, 100 - 6 - 10, `${mode}: ${r.x}`);
    }
    cleanup();
  }
});

test("a child's margin in a vertical flow is stopped by the border or padding on its own side of the box, whichever way the blocks run", async () => {
  // `vertical-lr` is laid out as `vertical-rl` and put back across, its
  // margins the other way round for it and its borders not, so a border at
  // the left let a left margin through and one at the right stopped it
  // (WPT's margin-collapse-vlr-023)
  for (const mode of ['vertical-lr', 'vertical-rl']) {
    const { node } = await render(
      `<style>body{margin:0}.t{writing-mode:${mode};width:200px;height:20px;` +
        'border:10px solid}.w>div{inline-size:20px;block-size:10px}' +
        '#a,#c{border-block-start:10px solid}#b{border-block-end:10px solid}' +
        '#a{block-size:40px}#a>div,#b>div,#c>div{margin-block-start:20px}' +
        '#d,#e{border-block-end:10px solid}#d>div,#e>div,#f>div{' +
        'margin-block-end:20px}#e{padding-block-end:5px}</style>' +
        ['a', 'b', 'c', 'd', 'e', 'f']
          .map(
            (id) =>
              `<div class="t"><div class="w" id="${id}"><div id="${id}i">` +
              `</div></div><div id="${id}n" style="inline-size:20px;` +
              'block-size:10px"></div></div>',
          )
          .join(''),
    );
    const el = view(node);
    /** How far a box starts from the block start of what it is in, and its
     *  size that way. */
    const at = (id: string) => {
      const { x, width } = rectOf(el, id);
      return [mode === 'vertical-lr' ? x - 10 : 210 - x - width, width];
    };
    // a border at the start keeps the margin in the box, whatever its size
    assert.deepStrictEqual(at('a'), [0, 50], mode);
    assert.deepStrictEqual(at('ai'), [30, 10], mode);
    assert.deepStrictEqual(at('c'), [0, 40], mode);
    // one at the end alone lets it through the start, and moves the box
    assert.deepStrictEqual(at('b'), [20, 20], mode);
    assert.deepStrictEqual(at('bi'), [20, 10], mode);
    // and the same at the end: kept in, and let through to what is after
    assert.deepStrictEqual(at('d'), [0, 40], mode);
    assert.deepStrictEqual(at('dn'), [40, 10], mode);
    assert.deepStrictEqual(at('e'), [0, 45], mode);
    assert.deepStrictEqual(at('f'), [0, 10], mode);
    assert.deepStrictEqual(at('fn'), [30, 10], mode);
  }
});

test('an absolute box in a vertical flow nothing positions is placed against what is around the flow', async () => {
  // The turn the flow is drawn through is a transform, and made its root the
  // containing block of all it holds (WPT's margin-collapse-vrl-022)
  for (const mode of ['vertical-lr', 'vertical-rl', 'sideways-lr']) {
    const abs =
      'position:absolute;top:4px;left:6px;width:50%;height:50%;margin:0';
    const flow = `writing-mode:${mode};height:50px;margin:11px;padding:3px`;
    const around = 'width:200px;height:100px;border:5px solid;margin:7px';
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        `<div style="position:relative;${around}"><div style="${flow}">` +
        `<p>x</p><div id="a" style="${abs}"></div></div></div>` +
        // a horizontal block in the flow is a flow of its own
        `<div style="position:relative;${around}"><div style="${flow}">` +
        '<div style="writing-mode:horizontal-tb;width:60px">' +
        `<div id="b" style="${abs}"></div></div></div></div>` +
        // the flow's root contains it where it is positioned or transformed
        `<div id="c" style="position:relative;${flow};width:90px">` +
        `<div id="ci" style="${abs}"></div></div>` +
        `<div id="d" style="transform:translate(0,0);${flow};width:90px">` +
        `<div id="di" style="${abs}"></div></div>` +
        // and with nothing around it, it is the initial containing block
        `<div style="${flow}"><div id="e" style="${abs}"></div></div>`,
    );
    const el = view(node);
    const rect = (id: string) => {
      const { x, y, width, height } = rectOf(el, id);
      return [x, y, width, height];
    };
    assert.deepStrictEqual(rect('a'), [18, 16, 100, 50], mode);
    // margins collapse between the two: 7, then 110 of the first, then 7
    assert.deepStrictEqual(rect('b'), [18, 133, 100, 50], mode);
    for (const id of ['c', 'd']) {
      const { x, y } = rectOf(el, id);
      assert.deepStrictEqual(
        rect(`${id}i`),
        [x + 6, y + 4, 48, 28],
        `${mode} ${id}`,
      );
    }
    assert.deepStrictEqual(rect('e').slice(0, 2), [6, 4], mode);
  }
});

test('an absolute horizontal box in a vertical-lr root is a frame of its own, its lines across the page', async () => {
  // A box out of the flow in a `vertical-lr` flow's frame is placed after
  // the frame is put back across (`placedAfterReflection`), so it holds a
  // frame that turns back what the flow turned, as one in `vertical-rl`
  // does: laid out turned with the flow, its text ran down the page (WPT's
  // css-writing-modes/sizing-orthog-vlr-in-htb-001, whose reference is so)
  for (const mode of ['vertical-lr', 'vertical-rl']) {
    const { node } = await render(
      `<!doctype html><style>html{writing-mode:${mode}}body{margin:0}` +
        'p{position:absolute;writing-mode:horizontal-tb;top:10px;left:20px;' +
        'margin:0;font:10px/1 monospace}</style><p id="p">aaa bbb ccc</p>',
    );
    const r = rectOf(view(node), 'p');
    assert.deepStrictEqual([r.x, r.y, r.height], [20, 10, 10], mode);
    assert.ok(r.width > 50, `${mode}: its line runs across: ${r.width}`);
    cleanup();
  }
});

test('a horizontal block in a vertical-lr flow is a frame of its own too, and holds its lines', async () => {
  // the flow is put back across after it is laid out (`reflectFrame`),
  // which moves the horizontal block whole and nothing in its own frame
  // (WPT css-writing-modes/sizing-orthog-htb-in-vlr-*)
  const { node } = await render(
    '<style>body{margin:0}.t{writing-mode:horizontal-tb;' +
      'border:3px solid blue}</style>' +
      '<div style="writing-mode:vertical-lr;height:100px">' +
      '<p style="margin:0" id="before">ab</p>' +
      '<div class="t" id="flow"><span id="text">a a a a</span></div>' +
      '<p style="margin:0" id="after">cd</p></div>',
  );
  const el = view(node);
  const flow = rectOf(el, 'flow');
  const text = rectOf(el, 'text');
  const before = rectOf(el, 'before');
  const after = rectOf(el, 'after');
  // left to right: the paragraph, the block, the paragraph
  assert.ok(before.x + before.width <= flow.x, 'the block is after the first');
  assert.ok(flow.x + flow.width <= after.x, 'and before the second');
  // its text across the page, inside its border
  assert.ok(text.width > text.height, `written across: ${text.width}`);
  assert.ok(
    text.x >= flow.x + 2.5 &&
      text.x + text.width <= flow.x + flow.width - 2.5 &&
      text.y >= flow.y &&
      text.y + text.height <= flow.y + flow.height,
    `its line is in its content box: ${JSON.stringify([text, flow])}`,
  );
});

test('a horizontal float in a vertical-lr flow is a frame of its own too, its lines across the page inside it', async () => {
  // a float is placed after the flow it is in is put back across
  // (`floatsPutBack`), and a frame of its own moves whole with it: laid out
  // turned with the flow, its text ran down the page and out of its border
  // (WPT css-writing-modes/float-lft-orthog-htb-in-vlr-002, and the
  // references of css-flexbox/flexbox-writing-mode-011 and -012)
  for (const side of ['left', 'right']) {
    const { node } = await render(
      '<style>body{margin:0}.f{writing-mode:horizontal-tb;width:60px;' +
        `float:${side};border:3px solid blue;font:10px/1 monospace}</style>` +
        '<div style="writing-mode:vertical-lr;height:100px">' +
        '<p style="margin:0" id="before">ab</p>' +
        '<div class="f" id="float"><span id="text">aaa bbb</span></div>' +
        '<p style="margin:0" id="after">cd</p></div>',
    );
    const el = view(node);
    const float = rectOf(el, 'float');
    const text = rectOf(el, 'text');
    assert.strictEqual(float.width, 66, `${side}: as wide as its width`);
    assert.ok(text.width > text.height, `${side}: written across`);
    assert.ok(
      text.x >= float.x + 2.5 &&
        text.x + text.width <= float.x + float.width - 2.5 &&
        // a span's content area is taller than its line, so its middle
        Math.abs(text.y + text.height / 2 - (float.y + float.height / 2)) < 1,
      `${side}: its lines are in its content box: ${JSON.stringify([text, float])}`,
    );
    cleanup();
  }
});

test('a document in no vertical writing mode makes no frame', async () => {
  const flat = await render(
    '<div style="writing-mode:horizontal-tb">a</div><p>b</p>',
  );
  assert.strictEqual(
    (treeOf(view(flat.node)) as { vertical: boolean }).vertical,
    false,
  );
  cleanup();
  const turned = await render('<div style="writing-mode:vertical-rl">a</div>');
  assert.strictEqual(
    (treeOf(view(turned.node)) as { vertical: boolean }).vertical,
    true,
  );
});

test("align-content sets a vertical block's lines across it", async () => {
  // WPT's align-content-block-float-vertical
  const at = async (mode: string, align: string) => {
    const box = (style: string, inside: string) =>
      `<div style="${style}">${inside}</div>`;
    const inner = '<div id="c" style="width:20px;height:30px"></div>';
    const { node, result } = await render(
      `<style>body{margin:0}</style>` +
        box(
          `writing-mode:${mode};width:100px;height:50px;align-content:${align}`,
          inner,
        ),
    );
    const x = rectOf(view(node), 'c').x;
    result.unmount();
    return Math.round(x);
  };
  assert.deepStrictEqual(
    [
      await at('vertical-rl', 'start'),
      await at('vertical-rl', 'center'),
      await at('vertical-rl', 'end'),
      await at('vertical-lr', 'center'),
      await at('vertical-lr', 'end'),
      await at('sideways-lr', 'end'),
    ],
    [80, 40, 0, 40, 80, 80],
  );
});

metric(
  'a vertical block is as wide as its line, not its container, and as tall as the line that runs down it',
  async () => {
    const { node } = await render(
      PAGE +
        '<div style="width:300px"><div id="v" style="writing-mode:vertical-rl">' +
        '<span id="t">Hello world</span></div></div>' +
        '<span id="h">Hello world</span>',
    );
    const el = view(node);
    const v = rectOf(el, 'v');
    const t = rectOf(el, 't');
    const h = rectOf(el, 'h');
    // its width is its block size, which is its content's (CSS Writing
    // Modes 4, 7.3.2): 18 in all three engines, a line of 16px text
    assert.ok(Math.abs(v.width - h.height) < 1, `${v.width} vs ${h.height}`);
    assert.ok(Math.abs(v.height - h.width) < 1, `${v.height} vs ${h.width}`);
    // its text is turned: as tall as the horizontal text is wide, as wide
    // as it is tall, and at the right, where vertical-rl's lines start
    assert.ok(Math.abs(t.height - h.width) < 1, `${t.height}`);
    assert.ok(Math.abs(t.width - h.height) < 1, `${t.width}`);
    assert.ok(
      Math.abs(t.x + t.width - (v.x + v.width)) < 1,
      `ends at ${t.x + t.width}`,
    );
    assert.strictEqual(hitAtMiddleOf(el, 't'), 't');
  },
);

metric(
  'a vertical block in a horizontal page is as wide as its lines and its edges, with every margin of its blocks, at 1x and 2x',
  async () => {
    // what Chromium, Firefox and WebKit make of it at both scales: 26, a
    // line and two borders; 73, its padding, its lines and its blocks'
    // margins, the last one's too, where it was 3 short of them; and 20,
    // the auto margins sharing what is left as Chromium and WebKit share
    // it, where Firefox leaves the block at the left
    const source =
      '<style>body{margin:0;font:16px/20px sans-serif}' +
      'p{margin:0;margin-block:10px 3px}</style>' +
      '<div id="a" style="writing-mode:vertical-lr;border:3px solid blue">' +
      '01 02 03 04 05 06 07 08 09 10</div>' +
      '<div id="b" style="writing-mode:vertical-rl;padding:0 5px">' +
      '<p>one</p><p>two</p></div>' +
      '<div id="c" style="writing-mode:vertical-rl;margin:0 auto">abc</div>';
    for (const scale of [1, 2]) {
      const { node } = await (scale === 1
        ? render(source, 400)
        : render2x(source, 400));
      const el = view(node);
      const a = rectOf(el, 'a');
      const b = rectOf(el, 'b');
      const c = rectOf(el, 'c');
      assert.ok(Math.abs(a.width - 26) < 0.01, `${scale}x: ${a.width}`);
      assert.ok(Math.abs(b.width - 73) < 0.01, `${scale}x: ${b.width}`);
      assert.ok(Math.abs(c.width - 20) < 0.01, `${scale}x: ${c.width}`);
      assert.ok(Math.abs(c.x - 190) < 0.01, `${scale}x: at ${c.x}`);
      cleanup();
    }
  },
);

metric(
  'a vertical body or root element starts its lines at the right of the viewport, as the engines do',
  async () => {
    // Its writing mode is the document's principal one, which a browser
    // lays the root element out in (CSS Writing Modes 4, 8): its lines
    // start at the right, the first 20 across from 392 in a viewport 400
    // wide with an 8px margin, its text from 373 to 391 in all three
    // engines, written or implied `<html>` alike: inside that line,
    // wherever a face's ascent and descent put it there
    const sheet = '<style>html{font:16px/20px sans-serif}</style>';
    for (const source of [
      `${sheet}<body style="writing-mode:vertical-rl"><span id="t">aaa bbb</span></body>`,
      `<html>${sheet}<body style="writing-mode:vertical-rl"><span id="t">aaa bbb</span></body></html>`,
      `<html style="writing-mode:vertical-rl">${sheet}<body><span id="t">aaa bbb</span></body></html>`,
    ]) {
      const { node } = await render(source, 400);
      const t = rectOf(view(node), 't');
      assert.ok(t.x >= 372 && t.x + t.width <= 392, `${source}: ${t.x}`);
      cleanup();
    }
    // and containment on the root keeps the body's to the body, which is
    // then a flow like any other, as wide as its line at the left: 20 at 8
    const { node } = await render(
      '<style>html{contain:paint;font:16px/20px sans-serif}</style>' +
        '<body id="b" style="writing-mode:vertical-rl"><span id="t">aaa bbb' +
        '</span></body>',
      400,
    );
    const b = rectOf(view(node), 'b');
    assert.ok(Math.abs(b.x - 8) < 0.01 && Math.abs(b.width - 20) < 0.01);
  },
);

metric(
  'an image on a vertical line is set by its middle on the central baseline, and by its edge where the text is set sideways',
  async () => {
    // A box with no baseline of its own has its central one made up at its
    // middle (CSS Inline 3), so an image 50 across is a line 50 across and
    // the block 150 of borders and 50, where it was the strut's descent
    // more; and one 30 across beside text a line 30 across, the strut in
    // the middle of it, in every face: so in all three engines in sans,
    // serif and monospace alike. Set sideways, the dominant baseline is
    // the alphabetic one, and it sits on it by its edge, the line wider by
    // the strut's descent: 55, 55.5 and 54.67 in Chromium, Firefox and
    // WebKit
    const edges = 'border-left:100px solid;border-right:50px solid';
    const { node } = await render(
      '<style>body{margin:0;font:16px/20px sans-serif}</style>' +
        `<div id="rl" style="writing-mode:vertical-rl;${edges}">` +
        '<img id="ri" width="50" height="50"></div>' +
        `<div id="lr" style="writing-mode:vertical-lr;${edges}">` +
        '<img id="li" width="50" height="50"></div>' +
        '<div id="s" style="writing-mode:vertical-rl">ab' +
        '<img id="si" width="30" height="30">cd</div>' +
        '<div id="w" style="writing-mode:vertical-rl;text-orientation:sideways">' +
        'ab<img width="50" height="50">cd</div>',
      400,
    );
    const el = view(node);
    for (const id of ['rl', 'lr']) {
      const box = rectOf(el, id);
      const img = rectOf(el, id[0] + 'i');
      assert.ok(Math.abs(box.width - 200) < 0.01, `${id}: ${box.width}`);
      assert.ok(Math.abs(img.x - box.x - 100) < 0.01, `${id}: ${img.x}`);
    }
    const s = rectOf(el, 's');
    assert.ok(Math.abs(s.width - 30) < 0.01, `${s.width}`);
    assert.ok(Math.abs(rectOf(el, 'si').x - s.x) < 0.01);
    const w = rectOf(el, 'w').width;
    assert.ok(w > 51, `sideways: ${w}`);
  },
);

metric(
  'a vertical flow wraps at the height it is given, its lines right to left in vertical-rl and left to right in vertical-lr',
  async () => {
    const words =
      '<span id="#a">aaaa</span> <span id="#b">bbbb</span> ' +
      '<span id="#c">cccc</span>';
    const { node } = await render(
      PAGE +
        '<style>div{height:60px;display:inline-block;margin:0 10px}</style>' +
        `<div id="rl" style="writing-mode:vertical-rl">${words.replace(/#/g, 'r')}</div>` +
        `<div id="lr" style="writing-mode:vertical-lr">${words.replace(/#/g, 'l')}</div>`,
    );
    const el = view(node);
    const rl = rectOf(el, 'rl');
    const lr = rectOf(el, 'lr');
    assert.strictEqual(rl.height, 60, 'as tall as it says');
    const lines = linesOf(el, 'rl');
    assert.strictEqual(lines.length, 3, 'a word to a line');
    // each is as wide as its lines side by side
    assert.ok(
      Math.abs(rl.width - lines.reduce((n, l) => n + l.height, 0)) < 1,
      `${rl.width}`,
    );
    const [ra, rb, rc] = ['ra', 'rb', 'rc'].map((id) => rectOf(el, id));
    assert.ok(ra.x > rb.x && rb.x > rc.x, 'right to left');
    assert.ok(Math.abs(ra.x + ra.width - (rl.x + rl.width)) < 1);
    for (const r of [ra, rb, rc]) {
      assert.ok(Math.abs(r.y - rl.y) < 1, 'each line starts at the top');
    }
    const [la, lb, lc] = ['la', 'lb', 'lc'].map((id) => rectOf(el, id));
    assert.ok(la.x < lb.x && lb.x < lc.x, 'left to right');
    // but for the line gap, which goes under a face whose ascent and
    // descent a vertical line takes in whole pixels (`ascentOnLine`)
    assert.ok(Math.abs(la.x - lr.x) < 2, `${la.x} vs ${lr.x}`);
    for (const id of ['ra', 'rb', 'rc', 'la', 'lb', 'lc']) {
      assert.strictEqual(hitAtMiddleOf(el, id), id);
    }
  },
);

metric('sideways-lr runs up the page, its lines left to right', async () => {
  const { node } = await render(
    PAGE +
      '<div id="s" style="writing-mode:sideways-lr;height:60px;' +
      'display:inline-block"><span id="a">aaaa</span> ' +
      '<span id="b">bbbb</span></div>',
  );
  const el = view(node);
  const s = rectOf(el, 's');
  const a = rectOf(el, 'a');
  const b = rectOf(el, 'b');
  assert.ok(Math.abs(a.y + a.height - (s.y + s.height)) < 1, 'from the bottom');
  assert.ok(a.x < b.x, 'its second line to the right of its first');
  assert.strictEqual(hitAtMiddleOf(el, 'b'), 'b');
});

metric(
  'a vertical inline-block is as wide as its line and stands on the baseline by its bottom margin edge',
  async () => {
    const { node } = await render(
      PAGE +
        '<p id="p">before <span id="l" style="writing-mode:vertical-rl;' +
        'margin-bottom:4px">Label</span> after</p><span id="h">Label</span>',
    );
    const el = view(node);
    const l = rectOf(el, 'l');
    const h = rectOf(el, 'h');
    assert.ok(Math.abs(l.width - h.height) < 1, `${l.width} vs ${h.height}`);
    assert.ok(Math.abs(l.height - h.width) < 1, `${l.height} vs ${h.width}`);
    const [line] = linesOf(el, 'p');
    const p = rectOf(el, 'p');
    assert.ok(
      Math.abs(
        p.y + line.y - boxOf(el, 'p').y + line.baseline - (l.y + l.height + 4),
      ) < 1,
      'its bottom margin edge on the baseline',
    );
  },
);

metric(
  'an inline-block whose last child is a vertical flow takes its baseline from its line, clipped or not',
  async () => {
    // the legacy rule that stands a block that clips on its bottom margin
    // edge is for a block in its parent's writing mode: a flow in another
    // has no baseline along the line (CSS Writing Modes 4, 4.3.2; WPT's
    // css-writing-modes/baseline-with-orthogonal-flow-001)
    const { node } = await render(
      PAGE +
        '<style>.ib{display:inline-block}' +
        '.v{writing-mode:vertical-rl;height:60px}</style>' +
        '<span id="a">aaa</span> ' +
        '<div class="ib"><span id="b">bbb</span><div class="v">vvv</div></div> ' +
        '<div class="ib"><span id="c">ccc</span>' +
        '<div class="v" style="overflow:hidden">ooo</div></div>',
    );
    const el = view(node);
    const a = rectOf(el, 'a').y;
    assert.ok(Math.abs(rectOf(el, 'b').y - a) < 0.5, 'bbb on the line');
    assert.ok(Math.abs(rectOf(el, 'c').y - a) < 0.5, 'ccc on the line');
  },
);

metric(
  'a table header cell set vertically is a line wide and as tall as its text, and turned half round reads up the page',
  async () => {
    const { node } = await render(
      PAGE +
        '<style>td,th{padding:0}th{writing-mode:vertical-rl}' +
        '.turned{transform:rotate(180deg)}</style>' +
        '<table cellspacing="0"><tr><th id="q"><span id="q1">Quantity</span>' +
        '</th><th id="n" class="turned"><span id="n1">Name</span> ' +
        '<span id="n2">x</span></th></tr>' +
        '<tr><td id="d">1</td><td>2</td></tr></table>' +
        '<span id="h">Quantity</span>' +
        // a row group's writing mode is no row's (CSS Writing Modes 4, 3.1):
        // its cells are each a flow of their own in the table's
        '<table cellspacing="0"><thead style="writing-mode:vertical-rl">' +
        '<tr><td id="g">Quantity</td></tr></thead></table>',
    );
    const el = view(node);
    const q = rectOf(el, 'q');
    const h = rectOf(el, 'h');
    assert.ok(Math.abs(q.width - h.height) < 1, `${q.width} vs ${h.height}`);
    assert.ok(q.height >= h.width - 1, `${q.height} vs ${h.width}`);
    assert.strictEqual(rectOf(el, 'd').width, q.width, 'and so is its column');
    const g = rectOf(el, 'g');
    assert.ok(Math.abs(g.width - h.height) < 1, `${g.width} vs ${h.height}`);
    // turned half round, its text runs from the bottom up
    const n1 = rectOf(el, 'n1');
    const n2 = rectOf(el, 'n2');
    assert.ok(n1.y > n2.y, `${n1.y} below ${n2.y}`);
    assert.strictEqual(hitAtMiddleOf(el, 'n1'), 'n1');
  },
);

metric(
  'a vertical table cell its row made taller sets its lines in all of that height',
  async () => {
    // its lines run down the row, so the row's height is its inline size,
    // which its text-align shares out (CSS Writing Modes 4, 7.3; WPT's
    // css-writing-modes/table-cell-align-006)
    const { node } = await render(
      PAGE +
        '<table style="border-spacing:0;font:20px/1 sans-serif"><tr>' +
        '<td style="height:100px;padding:0"></td>' +
        '<td style="writing-mode:vertical-rl;text-align:end;padding:0">' +
        '<span id="end">ab</span></td>' +
        '<td style="writing-mode:vertical-rl;text-align:center;padding:0">' +
        '<span id="middle">ab</span></td></tr></table>',
    );
    const el = view(node);
    const end = rectOf(el, 'end');
    assert.ok(Math.abs(end.y + end.height - 100) < 1, `${end.y}`);
    const middle = rectOf(el, 'middle');
    assert.ok(Math.abs(middle.y + middle.height / 2 - 50) < 1, `${middle.y}`);
  },
);

metric(
  'upright text sets each character in an em of its own, and mixed text turns Latin and keeps CJK upright',
  async () => {
    const { node } = await render(
      PAGE +
        '<style>span{display:inline-block;writing-mode:vertical-rl}</style>' +
        '<span id="u" style="text-orientation:upright">iii</span>' +
        '<span id="m">iii</span><span id="c">日本</span>' +
        '<span id="s" style="text-orientation:sideways">日本</span>' +
        '<i id="h">iii</i>',
    );
    const el = view(node);
    // each run's part of its line rounded up to a 64th of a pixel, as Blink
    // rounds it (`PARAGRAPH_FIT`)
    assert.ok(Math.abs(rectOf(el, 'u').height - 48) < 0.2, 'three ems');
    const m = rectOf(el, 'm').height;
    assert.ok(Math.abs(m - rectOf(el, 'h').width) < 1, `${m}`);
    assert.ok(Math.abs(rectOf(el, 'c').height - 32) < 0.2, 'two ems, upright');
  },
);

metric(
  'a vertical line as long as four ems holds four ideographs set upright',
  async () => {
    // each cell a hair over an em came to a 64th over it once the line's
    // part of each run was rounded, so the fourth did not fit
    const { node } = await render(
      PAGE +
        '<div id="v" style="writing-mode:vertical-rl;font-size:20px;' +
        'inline-size:4em;line-height:1">国国国国国国国国国</div>',
    );
    const el = view(node);
    const lines = linesOf(el, 'v') as unknown as {
      textStart: number;
      textEnd: number;
      width: number;
    }[];
    assert.deepStrictEqual(
      lines.map((line) => line.textEnd - line.textStart),
      [4, 4, 1],
    );
    for (const line of lines.slice(0, 2)) {
      assert.ok(line.width <= 80, `${line.width}`);
    }
  },
);

/**
 * A font's bytes with `vhea` and `vmtx` tables added, every glyph's
 * advance down a vertical line `fraction` of an em: one long metric, whose
 * advance every glyph after it takes. The tables are written as the OpenType spec
 * has them, `vhea`'s version a Fixed of 1.1, which fontkit reads as 16 bits.
 */
function withVerticalAdvances(file: Uint8Array, fraction: number): Uint8Array {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const count = view.getUint16(4);
  const tables: { tag: string; bytes: Uint8Array }[] = [];
  let unitsPerEm = 0;
  let glyphs = 1;
  for (let i = 0; i < count; i += 1) {
    const at = 12 + 16 * i;
    const tag = String.fromCharCode(...file.subarray(at, at + 4));
    const offset = view.getUint32(at + 8);
    const bytes = file.subarray(offset, offset + view.getUint32(at + 12));
    if (tag === 'head') unitsPerEm = (bytes[18] << 8) | bytes[19];
    if (tag === 'maxp') glyphs = (bytes[4] << 8) | bytes[5];
    tables.push({ tag, bytes });
  }
  const advance = Math.round(unitsPerEm * fraction);
  const vhea = new DataView(new ArrayBuffer(36));
  vhea.setUint32(0, 0x00011000);
  vhea.setInt16(4, advance / 2);
  vhea.setInt16(6, -advance / 2);
  vhea.setUint16(10, advance);
  vhea.setUint16(34, 1);
  // and a top side bearing for every glyph after it, as long as a table
  // fontkit reads every glyph's bearing from
  const vmtx = new DataView(new ArrayBuffer(2 + 2 * glyphs));
  vmtx.setUint16(0, advance);
  tables.push(
    { tag: 'vhea', bytes: new Uint8Array(vhea.buffer) },
    { tag: 'vmtx', bytes: new Uint8Array(vmtx.buffer) },
  );
  tables.sort((a, b) => (a.tag < b.tag ? -1 : 1));
  const head = 12 + 16 * tables.length;
  let size = head;
  for (const t of tables) size += (t.bytes.byteLength + 3) & ~3;
  const out = new Uint8Array(size);
  const write = new DataView(out.buffer);
  out.set(file.subarray(0, 4));
  write.setUint16(4, tables.length);
  let offset = head;
  tables.forEach((t, i) => {
    const at = 12 + 16 * i;
    for (let k = 0; k < 4; k += 1) out[at + k] = t.tag.charCodeAt(k);
    write.setUint32(at + 8, offset);
    write.setUint32(at + 12, t.bytes.byteLength);
    out.set(t.bytes, offset);
    offset += (t.bytes.byteLength + 3) & ~3;
  });
  return out;
}

metric(
  "an upright character advances down a vertical line by its face's vertical advance, an em where the face has none",
  async () => {
    const mono = new Uint8Array(readFileSync(FONTS!.monospace));
    const fonts: Record<string, Uint8Array> = {
      'short.ttf': withVerticalAdvances(mono, 0.25),
      'plain.ttf': mono,
    };
    const { node } = await render(
      PAGE +
        '<style>@font-face{font-family:Short;src:url(short.ttf)}' +
        '@font-face{font-family:Plain;src:url(plain.ttf)}' +
        'span{display:inline-block;writing-mode:vertical-rl;' +
        'text-orientation:upright;font-size:40px;line-height:1}</style>' +
        '<span id="short" style="font-family:Short">ABCD</span>' +
        '<span id="plain" style="font-family:Plain">ABCD</span>' +
        '<span id="spaced" style="font-family:Short">A B</span>' +
        '<span id="held" style="font-family:Short">&nbsp;B</span>' +
        '<span id="across" style="font-family:Plain">A B</span>',
      400,
      {
        baseUrl: 'https://example.test/',
        onResource: ({ url, kind }: { url: string; kind: string }) => {
          const bytes = fonts[url.slice(url.lastIndexOf('/') + 1)];
          return kind === 'font' && bytes ? { kind: 'font', bytes } : null;
        },
      },
    );
    const el = view(node);
    // CSS Writing Modes 4, 5.1, as Blink and Gecko step an upright glyph:
    // four of a quarter of an em each, where a face with no `vmtx` sets
    // each in an em
    await waitFor(() =>
      assert.ok(
        Math.abs(rectOf(el, 'plain').height - 160) < 1,
        `four ems: ${rectOf(el, 'plain').height}`,
      ),
    );
    await waitFor(() =>
      assert.ok(
        Math.abs(rectOf(el, 'short').height - 40) < 1,
        `an em: ${rectOf(el, 'short').height}`,
      ),
    );
    // a space among them, which a face says nothing of is as long as it is
    // across (WPT's text-orientation-upright-vrl-100)
    const { height: spaced } = rectOf(el, 'spaced');
    assert.ok(Math.abs(spaced - 30) < 1, `three quarters: ${spaced}`);
    const { height: held } = rectOf(el, 'held');
    assert.ok(Math.abs(held - 20) < 1, `a no-break one too: ${held}`);
    const { height: across } = rectOf(el, 'across');
    assert.ok(across > 90 && across < 115, `two ems and a space: ${across}`);
    // and drawn from the space's own glyph, not a no-break one's
    const drawn: number[] = [];
    type Laid = {
      lines?: { texts: { layout: never; layoutLine: number }[] }[];
      children: Laid[];
    };
    const walk = (box: Laid) => {
      for (const line of box.lines ?? []) {
        for (const text of line.texts) {
          const cells = uprightCells(text.layout);
          for (const { glyph } of cells?.[text.layoutLine] ?? []) {
            for (const { run } of glyph.lines[0].runs) {
              const { glyphs } = run as unknown as {
                glyphs: { codePoints: number[] }[];
              };
              drawn.push(...glyphs.flatMap((g) => g.codePoints));
            }
          }
        }
      }
      for (const child of box.children) walk(child);
    };
    walk(boxOf(el, 'spaced') as unknown as Laid);
    assert.deepStrictEqual(drawn, [0x41, 0x20, 0x42]);
  },
);

test('a mixed vertical line turns the fullwidth hyphen and comparison signs, and no other fullwidth form', () => {
  // Unicode's Vertical_Orientation has them R, where the forms around them
  // are U, Tu or Tr (WPT's text-orientation-mixed-vrl-100)
  const turned: string[] = [];
  for (let cp = 0xff01; cp <= 0xff60; cp += 1) {
    if (!uprightInMixed(cp)) turned.push(String.fromCodePoint(cp));
  }
  assert.strictEqual(turned.join(''), '－＜＝＞');
});

metric(
  "an upright character's glyph takes the features its text asks for over vert, and is one a face, a width and a feature set",
  async () => {
    // WPT's font-default-04: `"vert" 2` is a face's second alternate, and was
    // drawn as the first, or as whatever was asked of the letter before
    const { node } = await render(
      PAGE +
        '<p id="p" style="writing-mode:vertical-rl;text-orientation:upright">' +
        'A<span style="font-feature-settings:\'vert\' 2">A</span>' +
        '<span style="font-feature-settings:\'vert\' 0">A</span>' +
        '<span style="font-feature-settings:\'ss01\'">A</span>' +
        '<span style="font-stretch:75%">A</span>' +
        '<span style="font-variation-settings:\'wght\' 300">A</span>' +
        '<span style="font-synthesis-weight:none">A</span></p>',
      400,
    );
    const seen: Record<string, unknown>[] = [];
    const lines = linesOf(view(node), 'p') as unknown as {
      texts: { layout: never; layoutLine: number }[];
    }[];
    for (const line of lines) {
      for (const text of line.texts) {
        for (const cell of uprightCells(text.layout)?.[text.layoutLine] ?? []) {
          const drawn = cell.glyph as {
            lines: { runs: { span?: unknown }[] }[];
          };
          for (const run of drawn.lines[0].runs) {
            const span = run.span as DocumentRun;
            seen.push({
              features: { ...span.features },
              stretch: span.stretch,
              variations: span.variations && { ...span.variations },
              synthesizesBold: span.synthesizesBold,
            });
          }
        }
      }
    }
    const plain = {
      stretch: 100,
      variations: undefined,
      synthesizesBold: undefined,
    };
    assert.deepStrictEqual(seen, [
      { ...plain, features: { vert: 1 } },
      { ...plain, features: { vert: 2 } },
      { ...plain, features: { vert: 0 } },
      { ...plain, features: { vert: 1, ss01: 1 } },
      { ...plain, features: { vert: 1 }, stretch: 75 },
      { ...plain, features: { vert: 1 }, variations: { wght: 300 } },
      { ...plain, features: { vert: 1 }, synthesizesBold: false },
    ]);
  },
);

metric(
  "a ch set upright, and an ic in a vertical line, is its glyph's vertical advance, an em where the face has none",
  async () => {
    // CSS Values 4, 6.1.1, as an upright cell is laid out: WPT's
    // ch-unit-017 and ic-unit-002, whose faces step a glyph a quarter of
    // an em, where a `ch` and an `ic` were an em
    const mono = new Uint8Array(readFileSync(FONTS!.monospace));
    const fonts: Record<string, Uint8Array> = {
      'short.ttf': withVerticalAdvances(mono, 0.25),
      'plain.ttf': mono,
    };
    const { node } = await render(
      PAGE +
        '<style>@font-face{font-family:Short;src:url(short.ttf)}' +
        '@font-face{font-family:Plain;src:url(plain.ttf)}' +
        'div{writing-mode:vertical-rl;font-size:40px;height:10px}' +
        '.up{text-orientation:upright}</style>' +
        '<div id="ch" class="up" style="font-family:Short;width:4ch"></div>' +
        '<div id="ic" style="font-family:Short;width:4ic"></div>' +
        '<div id="plain" class="up" style="font-family:Plain;width:4ch"></div>' +
        // and a ch on its side is the "0" across
        '<div id="side" style="font-family:Plain;width:4ch"></div>',
      400,
      {
        baseUrl: 'https://example.test/',
        onResource: ({ url, kind }: { url: string; kind: string }) => {
          const bytes = fonts[url.slice(url.lastIndexOf('/') + 1)];
          return kind === 'font' && bytes ? { kind: 'font', bytes } : null;
        },
      },
    );
    const el = view(node);
    const width = (id: string) => rectOf(el, id).width;
    await waitFor(() =>
      assert.ok(Math.abs(width('ch') - 40) < 1, `ch: ${width('ch')}`),
    );
    assert.ok(Math.abs(width('ic') - 40) < 1, `ic: ${width('ic')}`);
    assert.ok(Math.abs(width('plain') - 160) < 1, `plain: ${width('plain')}`);
    assert.ok(width('side') < 159, `side: ${width('side')}`);
  },
);

metric(
  'text-combine-upright sets its text in one upright cell of an em, laid out across the page, and breaks no line inside it',
  async () => {
    const { node } = await render(
      PAGE +
        '<style>span{display:inline-block;writing-mode:vertical-rl;' +
        'font-size:20px}b{text-combine-upright:all;font-weight:normal}</style>' +
        '<span id="one"><b>12345</b></span>' +
        '<span id="two">あ<b>12</b>あ</span>' +
        '<span id="three" style="height:30px">あ<b>1 2</b></span>' +
        '<span id="feed" style="white-space:pre">あ<b>1\n2</b>あ</span>',
    );
    const el = view(node);
    // nor is a line feed white space keeps (WPT's
    // text-combine-upright-break-inside-001a)
    assert.ok(Math.abs(rectOf(el, 'feed').height - 60) < 0.2, 'one line');
    // CSS Writing Modes 4, 9.1: whatever its text, the composition is as
    // tall as an upright character, an em
    assert.ok(Math.abs(rectOf(el, 'one').height - 20) < 0.2, 'an em');
    assert.ok(Math.abs(rectOf(el, 'two').height - 60) < 0.2, 'three ems');
    // the space in it is no place to break, so it goes to the next line
    // whole, and the block is two lines wide
    assert.ok(
      rectOf(el, 'three').width > 1.5 * rectOf(el, 'one').width,
      'two lines',
    );
    // the cell's glyph is the text laid out across, not a column of them
    const cells = [] as { glyph: { width: number; height: number } }[];
    const walk = (box: {
      lines?: { texts: { layout: never; layoutLine: number }[] }[];
      children: unknown[];
    }) => {
      for (const line of box.lines ?? []) {
        for (const text of line.texts) {
          cells.push(...(uprightCells(text.layout)?.[text.layoutLine] ?? []));
        }
      }
      for (const child of box.children) walk(child as typeof box);
    };
    walk((el as unknown as { _tree: { root: never } })._tree.root);
    const wide = cells.find((c) => c.glyph.width > c.glyph.height);
    assert.ok(wide, 'a composition wider than it is tall');
  },
);

metric(
  'the letters either side of a combined text are drawn whole where it starts and ends inside a pixel',
  async () => {
    // the line is drawn on its side with the cell cut out of it, and the cut
    // fell where the cell does, a fraction into the row the next letter
    // starts on: faint there (WPT's text-combine-upright-layout-rules-001
    // and -decorations-001)
    const { node, result } = await render(
      PAGE +
        '<style>div{position:absolute;top:10.4px;writing-mode:vertical-rl;' +
        'font:40px/1 monospace}b{text-combine-upright:all;color:transparent}' +
        'i{display:inline-block;width:1em;height:1em}</style>' +
        '<div style="left:10px" id="cell">\u2588<b>12</b>\u2588</div>' +
        '<div style="left:110px" id="gap">\u2588<i id="g"></i>\u2588</div>',
    );
    const el = view(node);
    await act();
    const { abs } = node as unknown as DrawnNode;
    const drawn = (left: number) =>
      pixelsIn(result.ctx, {
        x: abs.x + left,
        y: abs.y,
        width: 60,
        height: Math.ceil(rectOf(el, 'cell').height) + 20,
      });
    const cell = await drawn(5);
    const gap = await drawn(105);
    const dark = cell.filter((v, i) => i % 4 === 0 && v < 128).length;
    assert.ok(dark > 200, `two blocks: ${dark}`);
    // the letters' own rows: a face's block may reach a little into the cell,
    // where it is cut, and DejaVu's does
    const { y, height } = rectOf(el, 'g');
    const rows = (pixels: Uint8ClampedArray) =>
      pixels.filter((_, i) => {
        const row = Math.floor(i / 240);
        return row < Math.round(y) || row >= Math.round(y + height);
      });
    assert.strictEqual(bytesApart(rows(cell), rows(gap)), 0);
  },
);

metric(
  'a line set upright that breaks at a soft hyphen ends in its hyphen, a cell a character, and draws nothing for one it does not break at',
  async () => {
    // The hyphen was in the style of the run the word ends in, whose cell is
    // drawn from that run's one glyph, and nothing drew it (WPT's
    // hyphens-vertical-002 and -004)
    const { node } = await render(
      PAGE +
        '<style>div{writing-mode:vertical-rl;text-orientation:upright;' +
        'font:20px/1 monospace;height:170px;hyphenate-character:"+="}' +
        '#d{hyphenate-character:auto}</style>' +
        '<div id="a">hyphen&shy;ation</div>' +
        '<div id="b">hyphen+=<br>ation</div>' +
        '<div id="c">hyp&shy;hen</div>' +
        '<div id="d">hyphen&shy;ation</div>',
    );
    const el = view(node);
    type Laid = {
      lines?: { texts: { layout: never; layoutLine: number }[] }[];
      children: Laid[];
    };
    const drawn = (id: string) => {
      const out: string[] = [];
      const walk = (box: Laid) => {
        for (const line of box.lines ?? []) {
          const shown: string[] = [];
          for (const text of line.texts) {
            const cells = uprightCells(text.layout)?.[text.layoutLine] ?? [];
            for (const { x, glyph } of cells) {
              const { glyphs } = glyph.lines[0].runs[0].run as unknown as {
                glyphs: { codePoints: number[] }[];
              };
              const ch = String.fromCodePoint(...glyphs[0].codePoints);
              shown.push(`${ch}${Math.round(x)}`);
            }
          }
          out.push(shown.join(' '));
        }
        for (const child of box.children) walk(child);
      };
      walk(boxOf(el, id) as unknown as Laid);
      return out;
    };
    assert.deepStrictEqual(drawn('a'), drawn('b'));
    assert.strictEqual(drawn('a')[0], 'h0 y20 p40 h60 e80 n100 +120 =140');
    assert.deepStrictEqual(drawn('c'), ['h0 y20 p40 h60 e80 n100']);
    assert.match(drawn('d')[0], / [-\u2010]120$/);
  },
);

metric(
  'a space combined upright is a cell of an em, mid-line and at its end alike',
  async () => {
    // a composition is one cell, which no line breaks inside or ends in, so
    // its space neither hangs nor is taken off (CSS Writing Modes 4, 9.1.1;
    // WPT's css-writing-modes/tcy-white-space-processing-003)
    const { node } = await render(
      PAGE +
        '<style>span{display:inline-block;writing-mode:vertical-rl;' +
        'font:20px/1 sans-serif}b{text-combine-upright:all;' +
        'font-weight:normal}</style>' +
        '<span id="v">あ<b> </b>あ<b> </b></span>' +
        '<span id="pre" style="white-space:pre">あ<b> </b>あ<b> </b></span>',
    );
    const el = view(node);
    assert.ok(Math.abs(rectOf(el, 'v').height - 80) < 0.5, 'four ems');
    assert.ok(Math.abs(rectOf(el, 'pre').height - 80) < 0.5, 'and as pre');
  },
);

metric(
  'a combined text is set in the order its bidi controls give it',
  async () => {
    const { result, node } = await render(
      PAGE +
        '<style>div{display:inline-block;vertical-align:top;' +
        'writing-mode:vertical-rl;font:40px sans-serif;width:60px;height:60px}' +
        'span{text-combine-upright:all}' +
        '.rtl{direction:rtl;unicode-bidi:bidi-override}' +
        '.ltr{direction:ltr;unicode-bidi:bidi-override}</style>' +
        '<div id="a"><span class="rtl">21</span></div>' +
        '<div id="b"><span>12</span></div>' +
        '<div id="c"><span>21</span></div>' +
        '<div id="d"><span>\u05d0\u05d1</span></div>' +
        '<div id="e"><span class="ltr">\u05d1\u05d0</span></div>',
    );
    const el = view(node);
    await act();
    const { abs } = el as unknown as DrawnNode;
    const drawn = (id: string) => {
      const r = rectOf(el, id);
      return pixelsIn(result.ctx, {
        x: abs.x + r.x,
        y: abs.y + r.y,
        width: r.width,
        height: r.height,
      });
    };
    // CSS Writing Modes 3, 2.4.2: `21` overridden right to left reads `12`,
    // and Hebrew written אב reads בא, as an override left to right sets
    // בא; and a plain `21` is not `12`, so the comparison draws something
    assert.strictEqual(bytesApart(await drawn('a'), await drawn('b')), 0);
    assert.strictEqual(bytesApart(await drawn('d'), await drawn('e')), 0);
    assert.ok(bytesApart(await drawn('b'), await drawn('c')) > 0);
  },
);

metric(
  'a vertical line with a cell set upright draws the glyphs on their sides at its ends as a line with none does',
  async () => {
    // `─` meets the edges of its advance, and the line starts at a
    // fraction of a pixel: a clip of what is set sideways that ended at
    // the line's start cut its glyph's first row there
    const { result, node } = await render(
      PAGE +
        '<style>div{display:inline-block;vertical-align:top;' +
        'writing-mode:vertical-rl;font:40px sans-serif;width:60px;' +
        'height:160px;padding-top:30.4px}' +
        'span{text-combine-upright:all}</style>' +
        '<div id="a">\u2500\u2500<span>1</span></div>' +
        '<div id="b">\u2500\u2500<b>1</b></div>',
    );
    const el = view(node);
    await act();
    const { abs } = el as unknown as DrawnNode;
    const start = (id: string) => {
      const r = rectOf(el, id);
      return pixelsIn(result.ctx, {
        x: abs.x + r.x,
        y: abs.y + r.y,
        width: r.width,
        height: 60,
      });
    };
    assert.strictEqual(bytesApart(await start('a'), await start('b')), 0);
  },
);

metric(
  'an outside marker text-combine-upright combines is one upright cell at the content’s edge, its suffix in it',
  async () => {
    const { result, node } = await render(
      PAGE +
        '<style>div{display:inline-block;vertical-align:top;' +
        'writing-mode:vertical-lr;font:16px serif;width:60px;height:120px}' +
        'ol{display:flow-root;margin:0;padding:60px 0 0}' +
        '.tcy ::marker{all:unset;white-space:pre;text-combine-upright:all}' +
        '.ref{list-style-type:none}' +
        '.ref span{display:inline-block;margin-top:-50px;height:50px;' +
        'text-align:end;white-space:pre;text-combine-upright:all}</style>' +
        '<div id="a" class="tcy"><ol><li>x</li></ol></div>' +
        '<div id="b"><ol class="ref"><li><span>1. </span>x</li></ol></div>' +
        '<div id="c"><ol><li>x</li></ol></div>',
    );
    const el = view(node);
    await act();
    const { abs } = el as unknown as DrawnNode;
    const drawn = (id: string) => {
      const r = rectOf(el, id);
      return pixelsIn(result.ctx, {
        x: abs.x + r.x,
        y: abs.y + r.y,
        width: r.width,
        height: r.height,
      });
    };
    // CSS Writing Modes 4, 9.1: the marker `1. ` combined is the span
    // `1. ` combined where it ends at the content's start; and a marker
    // set on its side is not, so the comparison draws something
    assert.strictEqual(bytesApart(await drawn('a'), await drawn('b')), 0);
    assert.ok(bytesApart(await drawn('b'), await drawn('c')) > 0);
  },
);

metric(
  'text-combine-upright: digits combines a run of no more digits than it says, and leaves a longer one and other text as they are',
  async () => {
    const { node } = await render(
      PAGE +
        '<style>span{display:inline-block;writing-mode:vertical-rl;' +
        'font-size:20px}</style>' +
        '<span id="two" style="text-combine-upright:digits 2">12</span>' +
        '<span id="three" style="text-combine-upright:digits 2">123</span>' +
        '<span id="plain">123</span>' +
        '<span id="mixed" style="text-combine-upright:digits 3">x123x4567</span>' +
        '<span id="each">x123x4567</span>',
    );
    const el = view(node);
    const height = (id: string) => rectOf(el, id).height;
    // two digits under `digits 2` are one cell an em tall, and three are
    // not combined at all: three digits set down the line as any text is
    assert.ok(Math.abs(height('two') - 20) < 0.2, `${height('two')}`);
    assert.ok(
      Math.abs(height('three') - height('plain')) < 0.2,
      `${height('three')} ${height('plain')}`,
    );
    assert.ok(height('three') > 25, `${height('three')}`);
    // in the middle of other text, only the run short enough is: an em for
    // 123, where the letters keep theirs and 4567 is set as it is
    const digits = height('each') - height('mixed');
    const run = height('plain');
    assert.ok(Math.abs(digits - (run - 20)) < 0.2, `${digits} ${run}`);
  },
);

metric(
  "a combined cell at a vertical line's ends draws nothing of its text on its side past them",
  async () => {
    // the controls an override stands for make the line one with something
    // on its side, which the clip that reaches past the line's ends draws;
    // the cell there took what is past them with it, as a line of upright
    // cells alone draws nothing on its side at all. What is past the line's
    // end (its one cell, an em down) is compared, not the cell: an override
    // may set its digits a fraction of a pixel apart from plain ones
    const { result, node } = await render(
      PAGE +
        '<style>div{display:inline-block;vertical-align:top;' +
        'writing-mode:vertical-rl;font:40px sans-serif;width:60px;' +
        'height:60px}span{text-combine-upright:all}' +
        '.o{direction:rtl;unicode-bidi:bidi-override}</style>' +
        '<div id="a"><span class="o">1111</span></div>' +
        '<div id="b"><span>1111</span></div>',
    );
    const el = view(node);
    await act();
    const { abs } = el as unknown as DrawnNode;
    const drawn = (id: string) => {
      const r = rectOf(el, id);
      return pixelsIn(result.ctx, {
        x: abs.x + r.x,
        y: abs.y + r.y + 40,
        width: r.width,
        height: r.height - 40,
      });
    };
    assert.strictEqual(bytesApart(await drawn('a'), await drawn('b')), 0);
  },
);

/** The ink a document of one vertical element draws, about the box. */
async function inkOf(
  source: string,
): Promise<Awaited<ReturnType<typeof inkIn>>> {
  const { result, node } = await render(PAGE + source, 200);
  const el = view(node);
  await act();
  const { abs } = el as unknown as DrawnNode;
  return inkIn(result.ctx, { x: abs.x, y: abs.y, width: 200, height: 200 });
}

metric(
  "a vertical line's glyphs are drawn turned a quarter clockwise, and sideways-lr's the other way",
  async () => {
    // an em dash is a bar across; turned on its side it is a bar down
    const across = await inkOf('<div style="font-size:60px">—</div>');
    assert.ok(across.width > 4 * across.height, JSON.stringify(across));
    const down = await inkOf(
      '<div style="writing-mode:vertical-rl;font-size:60px">—</div>',
    );
    assert.ok(down.height > 4 * down.width, JSON.stringify(down));
    // an L's stem turned clockwise is a bar along its top, and turned the
    // other way along its bottom
    const top = (ink: { rows: number[] }) => ink.rows[0] + ink.rows[1];
    const bottom = (ink: { rows: number[] }) =>
      ink.rows[ink.rows.length - 1] + ink.rows[ink.rows.length - 2];
    const cw = await inkOf(
      '<div style="writing-mode:vertical-rl;font-size:60px">L</div>',
    );
    assert.ok(top(cw) > 2 * bottom(cw), JSON.stringify(cw.rows));
    const ccw = await inkOf(
      '<div style="writing-mode:sideways-lr;font-size:60px">L</div>',
    );
    assert.ok(bottom(ccw) > 2 * top(ccw), JSON.stringify(ccw.rows));
  },
);

metric(
  'an upright character whose baseline is half a pixel down is drawn on the pixel below, as one a hair further on is',
  async () => {
    // a cell is a hair short of its em, which put such a baseline just above
    // the half and its glyph a pixel up from the same character's in a run
    // after another (WPT's css-ruby/ruby-overhang-spaces-vertical-003)
    const size = 32;
    const { node } = await render(PAGE + '<div>x</div>', 200);
    const { fonts } = view(node).app as unknown as { fonts: FontsLike };
    const { ascent } = fonts.match('sans-serif', { size }).metrics(size, true);
    cleanup();
    // the leading is whole pixels, so the baseline's fraction is the ascent's,
    // where an engine has one, and the indent's: a box is drawn from a whole
    // pixel, its line is not
    const half = 1.5 - (ascent % 1);
    const at = (down: number) =>
      inkOf(
        '<div style="writing-mode:vertical-rl;text-orientation:upright;' +
          `font-size:${size}px;line-height:1;text-indent:${down}px">H</div>`,
      );
    const [before, on, after] = [
      await at(half - 0.05),
      await at(half),
      await at(half + 0.05),
    ];
    assert.strictEqual(after.y, before.y + 1, 'the two are either side of it');
    assert.strictEqual(on.y, after.y);
  },
);

metric(
  'what a vertical line sets upright is drawn upright, where its cell is',
  async () => {
    const upright = await inkOf(
      '<div style="writing-mode:vertical-rl;text-orientation:upright;' +
        'font-size:60px">—</div>',
    );
    assert.ok(upright.width > 4 * upright.height, JSON.stringify(upright));
    // in the middle of the column the line makes, in the em it takes
    assert.ok(upright.y < 60, `${upright.y}`);
    // a character with no glyph in the face is a box taller than it is
    // wide, set upright where it is CJK and turned where it is told to be
    const cjk = await inkOf(
      '<div style="writing-mode:vertical-rl;font-size:60px">日</div>',
    );
    assert.ok(cjk.height > cjk.width, JSON.stringify(cjk));
    const turned = await inkOf(
      '<div style="writing-mode:vertical-rl;text-orientation:sideways;' +
        'font-size:60px">日</div>',
    );
    assert.ok(turned.width > turned.height, JSON.stringify(turned));
  },
);

metric(
  'text combined upright is as far down the page as a horizontal box of it an em square is, in every size',
  async () => {
    // WPT's text-combine-upright-compression-001 and its reference: the
    // cell's middle came of the face's own ascent and descent, where the
    // line's is of whole pixels, and its glyph was rounded by its top and
    // again by its baseline
    const line = (size: number, inner: string) =>
      `<div style="font-size:${size}px;line-height:1;` +
      `writing-mode:vertical-rl">${inner}</div>`;
    const place = ({ y, height }: Region) => [y, height];
    for (let size = 40; size < 76; size += 5) {
      const combined = await inkOf(
        line(size, '<b style="text-combine-upright:all">0</b>'),
      );
      const level = await inkOf(
        line(
          size,
          '<b style="display:inline-block;writing-mode:horizontal-tb;' +
            'width:1em;height:1em;text-align:center;line-height:1em">0</b>',
        ),
      );
      assert.deepStrictEqual(place(combined), place(level), `${size}px`);
    }
  },
);

metric(
  'getComputedStyle reads a box laid out in a vertical flow by the sides of the page',
  async () => {
    const { node } = await render(
      PAGE +
        '<div style="writing-mode:vertical-rl;height:100px">' +
        '<p id="q" style="margin:0;padding-right:5px;border-top:2px solid">' +
        'text</p></div>',
    );
    const el = view(node);
    const q = computed(el, 'q');
    assert.strictEqual(q['padding-right'], '5px');
    assert.strictEqual(q['padding-top'], '0px');
    assert.strictEqual(q['border-top-width'], '2px');
    assert.strictEqual(q['border-left-width'], '0px');
    assert.strictEqual(q.height, '98px', 'its inline size down the page');
  },
);

metric(
  'a vertical flow at a display scale of 2 is where it is at 1',
  async () => {
    const source =
      PAGE +
      '<p>x <span id="l" style="writing-mode:vertical-rl">Label</span></p>' +
      '<div id="v" style="writing-mode:vertical-lr;height:50px">' +
      '<span id="a">aaaa</span> <span id="b">bbbb</span></div>';
    const one = await render(source, 300);
    const at1 = ['l', 'v', 'a', 'b'].map((id) => rectOf(view(one.node), id));
    cleanup();
    const two = await render2x(source, 300);
    const el = view(two.node);
    const at2 = ['l', 'v', 'a', 'b'].map((id) => rectOf(el, id));
    assert.strictEqual(hitAtMiddleOf(el, 'b', 2), 'b');
    for (const [l, , a, b] of [at1, at2]) {
      assert.ok(l.height > 2 * l.width, 'the label runs down the page');
      assert.ok(b.x >= a.x + a.width - 1, 'its lines left to right');
    }
    // within the whole pixels a vertical line takes a face's ascent, its
    // descent and its half leading in, which are half as large at 2x
    for (let i = 0; i < at1.length; i += 1) {
      for (const k of ['x', 'y', 'width', 'height'] as const) {
        assert.ok(
          Math.abs(at1[i][k] - at2[i][k]) <= 1.5,
          `${k} ${at1[i][k]} at 1x and ${at2[i][k]} at 2x`,
        );
      }
    }
  },
);

metric(
  'a link in a vertical line is under the pointer where it is drawn, and its hover draws what a build draws',
  async () => {
    const clicks: string[] = [];
    const { result, node } = await render(
      PAGE +
        '<style>a{color:#000000;text-decoration:none}' +
        'a:hover{color:#ff0000}</style>' +
        '<div style="writing-mode:vertical-rl;height:150px;font-size:24px">' +
        'go <a id="a" href="https://example.test/v">there</a> now</div>',
      300,
      { onLink: (href: string) => clicks.push(href) },
    );
    const el = view(node);
    const target = el as unknown as DrawnNode;
    const a = rectOf(el, 'a');
    assert.ok(a.height > 2 * a.width, 'the link runs down the page');
    const { abs } = target;
    assert.strictEqual(
      el.hrefAtPoint(abs.x + a.x + a.width / 2, abs.y + a.y + a.height / 2),
      'https://example.test/v',
    );
    const dx = a.x + a.width / 2 - abs.width / 2;
    const dy = a.y + a.height / 2 - abs.height / 2;
    fireEvent.mouseMove(target, { dx, dy });
    // the glyphs of the link, which turn red under the pointer
    await waitFor(async () => {
      const ink = await pixelsIn(result.ctx, {
        x: Math.round(abs.x + a.x),
        y: Math.round(abs.y + a.y),
        width: Math.round(a.width),
        height: Math.round(a.height),
      });
      let red = 0;
      for (let i = 0; i < ink.length; i += 4) {
        if (ink[i] > 200 && ink[i + 1] < 80 && ink[i + 2] < 80) red += 1;
      }
      assert.ok(red > 20, `${red} red pixels`);
    });
    const hovered = await snapshot(result, el);
    assert.strictEqual(bytesApart(hovered, await rebuilt(result, el)), 0);
    await act(async () => {
      fireEvent.mouseDown(target, { dx, dy });
      fireEvent.mouseUp(target, { dx, dy });
    });
    assert.deepStrictEqual(clicks, ['https://example.test/v']);
  },
);

metric(
  "an orthogonal flow with no height of its own wraps at the viewport's, and follows it and the width as they change",
  async () => {
    // CSS Writing Modes 4, 7.3.1: the room down the page is its containing
    // block's height where that is definite, and the initial containing
    // block's where it is not
    const words = Array.from({ length: 12 }, (_, i) => `word${i}`).join(' ');
    const { el, resize } = await renderScrolled(
      PAGE +
        `<div id="v" style="writing-mode:vertical-rl"><span id="t">${words}` +
        '</span></div>',
      120,
      300,
    );
    const short = rectOf(el, 'v');
    assert.ok(short.height <= 120, `${short.height} in a viewport 120 tall`);
    assert.ok(linesOf(el, 'v').length > 2, 'its words in columns');
    const t = rectOf(el, 't');
    assert.ok(Math.abs(t.x + t.width - short.width) < 1, 'from the right');
    // as wide as its columns side by side, which is its content's block
    // size: 108 in the three engines, with their 18px lines
    const across = () =>
      linesOf(el, 'v').reduce((n, line) => n + line.height, 0);
    assert.ok(Math.abs(short.width - across()) < 0.01, `${short.width}`);
    await resize(240, 250);
    const tall = rectOf(el, 'v');
    assert.ok(Math.abs(tall.width - across()) < 0.01, `${tall.width}`);
    assert.ok(tall.width < short.width, 'narrower in fewer columns');
    assert.ok(tall.height > short.height, `${tall.height}`);
    assert.ok(linesOf(el, 'v').length < 6, 'in fewer columns');
    const moved = rectOf(el, 't');
    assert.ok(
      Math.abs(moved.x + moved.width - tall.width) < 1,
      'still from the right',
    );
  },
);

metric(
  'a line of upright characters beside a line turned on its side is drawn upright alone',
  async () => {
    // the layout of both lines is drawn once, cut to the runs it turns:
    // cut to more than a line's height, the second line's cut took in the
    // first's characters, and drew them on their sides under the upright
    const column = async (source: string) => {
      const { result, node } = await render(PAGE + source, 200);
      const el = view(node);
      await act();
      const { abs } = el as unknown as DrawnNode;
      const r = rectOf(el, 'v');
      // the first line's column, at the right
      return pixelsIn(result.ctx, {
        x: Math.round(abs.x + r.x + r.width - 24),
        y: Math.round(abs.y + r.y),
        width: 24,
        height: 60,
      });
    };
    const style =
      'writing-mode:vertical-rl;height:60px;font-size:20px;line-height:24px;' +
      'display:inline-block';
    const both = await column(`<div id="v" style="${style}">日日日 ——</div>`);
    cleanup();
    const alone = await column(`<div id="v" style="${style}">日日日</div>`);
    assert.strictEqual(bytesApart(both, alone), 0);
  },
);

metric(
  'blocks in a vertical flow stack from its block start, their block margins collapsing between them',
  async () => {
    for (const mode of ['vertical-rl', 'vertical-lr']) {
      const { node } = await render(
        PAGE +
          '<style>p{margin:0;margin-block:10px 3px}</style>' +
          `<div id="r" style="writing-mode:${mode};height:80px;width:200px;` +
          'padding:0 5px"><p id="a">one</p><p id="b">two</p></div>',
        300,
      );
      const el = view(node);
      const a = rectOf(el, 'a');
      const b = rectOf(el, 'b');
      if (mode === 'vertical-rl') {
        assert.ok(Math.abs(a.x + a.width - 195) < 0.01, `${mode}: ${a.x}`);
        assert.ok(Math.abs(a.x - (b.x + b.width) - 10) < 0.01, mode);
      } else {
        assert.ok(Math.abs(a.x - 15) < 0.01, `${mode}: ${a.x}`);
        assert.ok(Math.abs(b.x - (a.x + a.width) - 10) < 0.01, mode);
      }
      cleanup();
    }
  },
);

test('a block in another vertical mode than its parent is a formatting context, and goes beside a float in it', async () => {
  // CSS Writing Modes 4, 3.1: laid out as a block of the flow it was under
  // the float (WPT's slr-alongside-vlr-floats, srl-alongside-vrl-floats)
  for (const [outer, inner] of [
    ['vertical-lr', 'sideways-lr'],
    ['vertical-rl', 'sideways-rl'],
  ]) {
    const { node } = await render(
      `<style>body{margin:0}</style><div style="writing-mode:${outer};` +
        'height:100px;width:200px">' +
        '<div id="f" style="float:left;height:60px;width:50px"></div>' +
        `<div id="b" style="writing-mode:${inner};height:70px;width:30px">` +
        '</div></div>' +
        `<div style="writing-mode:${outer};height:100px;width:200px">` +
        '<div style="float:left;height:60px;width:50px"></div>' +
        '<div id="same" style="height:70px;width:30px"></div></div>',
    );
    const el = view(node);
    const f = rectOf(el, 'f');
    const b = rectOf(el, 'b');
    // no room for it down the line beside the float, so it is past it
    if (outer === 'vertical-lr') assert.ok(b.x >= f.x + f.width, `${b.x}`);
    else assert.ok(b.x + b.width <= f.x, `${b.x}`);
    // where one in its parent's own mode is under it
    const same = rectOf(el, 'same');
    const start = outer === 'vertical-lr' ? same.x : same.x + same.width;
    assert.strictEqual(start, outer === 'vertical-lr' ? 0 : 200);
    cleanup();
  }
});

metric(
  "a vertical subgrid's text is laid out the same whether or not a frame is elsewhere on the page",
  async () => {
    // A subgrid makes no frame of its own, its tracks being its grid's, and
    // its text is an item in its writing mode, orthogonal to the axes the
    // subgrid is laid out in, with a frame (CSS Grid 2, 9; CSS Writing
    // Modes 4, 7.3; WPT's subgrid/orthogonal-writing-mode-001): its lines
    // run down the page. A frame elsewhere on the page changes none of it.
    // Before the text had a frame, one elsewhere had it made a line at a
    // time and set upright for a paint that only a frame's root does
    const sheet =
      // a vertical paragraph's margins are on its left and right, so
      // neither has any, and the two are as tall as each other
      '<style>body{margin:0}p{margin:0}' +
      '.r{writing-mode:vertical-rl;height:40px}' +
      '.s{display:grid;grid-template-columns:30px}' +
      '.g{display:grid;grid-template-columns:subgrid;width:30px;' +
      'writing-mode:vertical-lr;text-orientation:upright}</style>';
    const laid = async (before: string) => {
      const { node, result } = await render(
        `${sheet}<body>${before}<div class="s"><div class="g" id="g">` +
          'one two three</div></div></body>',
      );
      const el = view(node);
      await act();
      const box = boxOf(el, 'g');
      const item = (
        box as unknown as {
          children: { width: number; height: number }[];
        }
      ).children[0];
      assert.ok(item.height > item.width, 'its lines run down the page');
      const data = await pixelsIn(result.ctx, {
        x: Math.round(box.x),
        y: Math.round(box.y),
        width: Math.round(box.width),
        height: Math.round(box.height),
      });
      let ink = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] < 128) ink += 1;
      assert.ok(ink > 0, 'the text is drawn');
      return { ink, size: [item.width, item.height] };
    };
    assert.deepStrictEqual(
      await laid('<p class="r">x</p>'),
      await laid('<p style="height:40px">x</p>'),
    );
  },
);

test('a vertical grid is laid out in its frame: its columns run down the page, and its rows across from where its lines start', async () => {
  // CSS Writing Modes 4, 7.3, and CSS Grid 1, 7.1: a grid's columns are
  // its inline axis's tracks and its rows its block axis's
  const grid = (mode: string) =>
    `<div style="display:grid;writing-mode:${mode};` +
    'grid-template-columns:20px 30px;grid-template-rows:40px 50px">' +
    `<div id="${mode}-a" style="grid-area:1/1"></div>` +
    `<div id="${mode}-b" style="grid-area:1/2"></div>` +
    `<div id="${mode}-c" style="grid-area:2/1"></div></div>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' + grid('vertical-rl') + grid('vertical-lr'),
  );
  const el = view(node);
  const at = (id: string) => {
    const r = rectOf(el, id);
    return [r.x, r.y, r.width, r.height];
  };
  // as wide as its rows and as tall as its columns, the first row at its
  // right in vertical-rl
  assert.deepStrictEqual(at('vertical-rl-a'), [50, 0, 40, 20]);
  assert.deepStrictEqual(at('vertical-rl-b'), [50, 20, 40, 30]);
  assert.deepStrictEqual(at('vertical-rl-c'), [0, 0, 50, 20]);
  // and at its left in vertical-lr
  assert.deepStrictEqual(at('vertical-lr-a'), [0, 50, 40, 20]);
  assert.deepStrictEqual(at('vertical-lr-b'), [0, 70, 40, 30]);
  assert.deepStrictEqual(at('vertical-lr-c'), [40, 50, 50, 20]);
});

test("an absolutely positioned item of a vertical-lr grid has its lines left to right, as the grid's own items do", async () => {
  // a positioned box is laid out after its frame is put back across
  // (`reflectFrame`), and was left in vertical-rl's order
  const { node } = await render(
    '<style>body{margin:0}.g{display:grid;writing-mode:vertical-lr;' +
      'position:relative;grid-template:100px/100px;font:10px/10px monospace}' +
      '.g>div{grid-area:1/1}.abs{position:absolute}</style>' +
      '<div class="g"><div><span id="f1">a</span><br><span id="f2">b</span></div>' +
      '<div class="abs"><span id="a1">a</span><br><span id="a2">b</span></div></div>',
  );
  const el = view(node);
  const x = (id: string) => rectOf(el, id).x;
  assert.ok(x('f1') < x('f2'), `the flow's lines: ${x('f1')}, ${x('f2')}`);
  assert.ok(x('a1') < x('a2'), `the positioned box's: ${x('a1')}, ${x('a2')}`);
  assert.strictEqual(x('a1'), x('f1'));
});

test("a subgrid has no frame, and what is in it is orthogonal to its grid's writing mode or not", async () => {
  // A subgrid is laid out in its grid's axes, whatever its own writing
  // mode (CSS Grid 2, 9), so an item of a vertical subgrid of a horizontal
  // grid is an orthogonal flow, and a horizontal item of a horizontal
  // subgrid of a vertical grid is turned back
  const { node } = await render(
    '<style>body{margin:0;font:10px/10px monospace}' +
      '.g{display:grid;justify-items:start;align-items:start}' +
      '.s{display:grid;grid-template:subgrid/subgrid}' +
      '.v{writing-mode:vertical-rl}.h{writing-mode:horizontal-tb}</style>' +
      '<div class="g h"><div class="g s v"><div class="v" id="down">abcdef</div></div></div>' +
      '<div class="g v"><div class="g s h"><div class="h" id="across">abcdef</div></div></div>',
  );
  const el = view(node);
  const down = rectOf(el, 'down');
  assert.ok(
    down.height > down.width,
    `runs down: ${down.width}x${down.height}`,
  );
  const across = rectOf(el, 'across');
  assert.ok(
    across.width > across.height,
    `runs across: ${across.width}x${across.height}`,
  );
});

test('a horizontal grid in a vertical flow is a frame of its own, which turns back what the flow turned', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style><div style="writing-mode:vertical-rl">' +
      '<div style="display:grid;writing-mode:horizontal-tb;' +
      'grid-template-columns:30px 40px;grid-template-rows:10px">' +
      '<div id="a"></div><div id="b"></div></div></div>',
  );
  const el = view(node);
  const a = rectOf(el, 'a');
  const b = rectOf(el, 'b');
  // its columns across the page, side by side
  assert.deepStrictEqual(
    [a.width, a.height, b.width, b.height],
    [30, 10, 40, 10],
  );
  assert.deepStrictEqual([b.x - a.x, b.y - a.y], [30, 0]);
});

for (const mode of ['vertical-rl', 'vertical-lr']) {
  test(`a horizontal table in a ${mode} flow is laid out in the page's axes, its rows down the page`, async () => {
    // It was laid out in the axes of the flow around it, as a vertical one:
    // its cells ran down the page, and its width, a vertical table's block
    // size, grew to its cells' where a horizontal one's is what the table is
    // (WPT's css-tables/absolute-tables-003 and -005)
    const { node } = await render(
      '<style>body{margin:0}.cb{position:relative;height:200px;width:200px;' +
        `writing-mode:${mode}}table{writing-mode:horizontal-tb;` +
        'border-spacing:2px}td{padding:0}.abs{position:absolute;right:0}' +
        '.abs td{border:1px solid}</style>' +
        '<div class="cb"><table><tr><td id="a"><div style="width:30px;' +
        'height:10px"></div></td><td id="b"><div style="width:40px"></div>' +
        '</td></tr><tr><td id="c"></td></tr></table></div>' +
        '<div class="cb"><table class="abs" id="w" style="width:50px"><tr>' +
        '<td id="wc" style="width:100px"><div style="width:20px"></div></td>' +
        '</tr></table></div>' +
        '<div class="cb"><table class="abs" id="h" style="height:50px"><tr>' +
        '<td style="height:100px"><div style="height:20px"></div></td></tr>' +
        '</table></div>',
    );
    const el = view(node);
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    const [a, b, c] = ['a', 'b', 'c'].map(rect);
    assert.deepStrictEqual(
      [a.width, a.height, b.width, b.x - a.x, b.y - a.y],
      [30, 10, 40, 32, 0],
      'the cells of a row side by side',
    );
    assert.deepStrictEqual(
      [c.x - a.x, c.y - a.y],
      [0, 12],
      'and the rows down',
    );
    const w = rect('w');
    assert.deepStrictEqual([w.x, w.width, rect('wc').width], [150, 50, 46]);
    const tall = rect('h');
    assert.deepStrictEqual([tall.x, tall.width, tall.height], [194, 6, 106]);
  });
}

test('a positioned table across the flow it is in is as large as its content but where its alignment stretches it, and its auto margins share the rest', async () => {
  // Its root is a block, which its insets stretched both ways (WPT's
  // css-align/abspos/table-align-self-stretch and table-justify-self-stretch,
  // and css-position/position-absolute-fit-content-auto-margin)
  const item = (style: string, inner = 'width:10px;height:20px') =>
    `<div class="t" style="${style}"><div style="${inner}"></div></div>`;
  const big = 'width:50px;height:60px';
  const { node } = await render(
    '<style>body{margin:0}.c{position:relative;width:40px;height:40px}' +
      '.t{position:absolute;inset:5px;display:table}</style>' +
      ['horizontal-tb', 'vertical-rl', 'vertical-lr']
        .map((mode) => {
          const across =
            mode === 'horizontal-tb'
              ? 'writing-mode:vertical-rl'
              : 'writing-mode:horizontal-tb';
          return ['align-self', 'justify-self']
            .flatMap((self) => [
              item(`${across};${self}:stretch`),
              item(`${across};${self}:stretch`, big),
            ])
            .concat(item(`${across};margin:auto`))
            .map(
              (t) => `<div class="c" style="writing-mode:${mode}">${t}</div>`,
            )
            .join('');
        })
        .join(''),
  );
  const el = view(node);
  const sizes: number[][] = [];
  const walk = (n: unknown): void => {
    const at = n as { attribs?: { class?: string }; children?: unknown[] };
    if (at.attribs?.class === 't') {
      const box = el.elementRect(at as never)!;
      const around = el.elementRect(
        (at as unknown as { parent: never }).parent,
      )!;
      sizes.push([box.x - around.x, box.y - around.y, box.width, box.height]);
    }
    for (const child of at.children ?? []) walk(child);
  };
  walk(el.document);
  const size = ([, , w, h]: number[]) => [w, h];
  // in a horizontal block, `align-self` is down the page
  assert.deepStrictEqual(sizes.slice(0, 4).map(size), [
    [10, 30],
    [50, 60],
    [30, 20],
    [50, 60],
  ]);
  // and across it in a vertical one
  for (const from of [5, 10]) {
    assert.deepStrictEqual(sizes.slice(from, from + 4).map(size), [
      [30, 20],
      [50, 60],
      [10, 30],
      [50, 60],
    ]);
  }
  for (const at of [4, 9, 14]) {
    assert.deepStrictEqual(sizes[at], [15, 10, 10, 20], `centred, ${at}`);
  }
});

test('vertical grid lanes run their lanes down the page and stack across it', async () => {
  const { node } = await render(
    '<style>body{margin:0}.l{display:grid-lanes;writing-mode:vertical-rl;' +
      'grid-template-columns:20px 30px}.l>div{inline-size:auto;block-size:10px}</style>' +
      '<div class="l"><div id="a"></div><div id="b"></div><div id="c"></div></div>',
  );
  const el = view(node);
  const at = (id: string) => {
    const r = rectOf(el, id);
    return [r.x, r.y, r.width, r.height];
  };
  // the first item of each lane at the lanes' right, where vertical-rl's
  // lines start, and the third under the shorter, the first
  assert.deepStrictEqual(at('a'), [10, 0, 10, 20]);
  assert.deepStrictEqual(at('b'), [10, 20, 10, 30]);
  assert.deepStrictEqual(at('c'), [0, 0, 10, 20]);
});

test("a vertical grid's item whose lines stack the other way is in its row's other baseline group", async () => {
  // CSS Box Alignment 3, 9.1: from the grid's side, a `vertical-rl` item's
  // last line is where a `vertical-lr` one's first is, so its first
  // baseline is in the row's last group and its last in the first, as a
  // flex box pairs them. In its own keyword's group it was lined up with
  // lines at its other end (WPT's css-grid/alignment/
  // grid-align-baseline-001 and -002). Each line is as tall as its font,
  // which puts its central baseline in its middle.
  const item = (id: string, mode: string, size: number, kind: string) =>
    `<div id="${id}" style="writing-mode:${mode};font-size:${size}px;` +
    `align-self:${kind} baseline">x<br>x</div>`;
  for (const mode of ['vertical-rl', 'vertical-lr']) {
    const { node } = await render(
      '<style>body{margin:0}#t{display:grid;grid-auto-flow:column;' +
        `width:200px;line-height:1;writing-mode:${mode}}</style><div id="t">` +
        item('a', 'vertical-lr', 30, 'first') +
        item('b', 'vertical-rl', 20, 'last') +
        item('c', 'vertical-rl', 30, 'first') +
        item('d', 'vertical-lr', 20, 'last') +
        '</div>',
      400,
    );
    const el = view(node);
    // a's first line is at its left, as b's last is; c's first is at its
    // right, as d's last is
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => rectOf(el, id));
    assert.deepStrictEqual(
      [a.x, b.x],
      [0, 5],
      `${mode}: the lines at the left of theirs`,
    );
    assert.deepStrictEqual(
      [c.x + c.width, d.x + d.width],
      [200, 195],
      `${mode}: the lines at the right of theirs`,
    );
    cleanup();
  }
});

test("a point in a box of a vertical flow is from the page's left and top of it", async () => {
  // what `MouseEvent.offsetX` is; Chrome has 16, 32 in each writing mode
  // (WPT's css-multicol/hit-test-in-vertical-rl)
  for (const mode of [
    'horizontal-tb',
    'vertical-rl',
    'vertical-lr',
    'sideways-lr',
  ]) {
    const { node } = await render(
      `<style>body{margin:0}</style><div style="writing-mode:${mode};` +
        'width:100px;height:200px"><div id="t" style="width:60px;' +
        'height:80px;border:solid;border-width:1px 2px 3px 4px;margin:5px">' +
        '</div></div>',
    );
    const el = view(node);
    const t = findById(el.document, 't')!;
    const { x, y } = el.elementRect(t)!;
    assert.deepStrictEqual(
      el.pointIn('offset', t, x + 20, y + 33),
      [16, 32],
      mode,
    );
  }
});

test("a vertical-lr grid's items aligned by their baselines meet at them, though its rows are put back across", async () => {
  // Laid out as vertical-rl's and moved whole to the other side, an item's
  // baseline is as far from its far edge as it was from its near one. A
  // glyph's baseline divides its box across the line in one ratio at every
  // size, but for the pixel its ascent is rounded to, so where items of
  // three large sizes meet gives the ratio, which is the
  // ratio down a horizontal line's, from the other side: sideways text has
  // its descent at its left. Aligned on their baselines' mirror, the items
  // meet too, at the mirror's ratio
  const grid = (mode: string, id: string) =>
    `<div class="g" style="writing-mode:${mode}">` +
    `<div style="font-size:100px"><span id="${id}s">a</span></div>` +
    `<div style="font-size:200px"><span id="${id}m">a</span></div>` +
    `<div style="font-size:400px"><span id="${id}l">a</span></div></div>`;
  const { node } = await render(
    '<style>body{margin:0}.g{display:grid;text-orientation:sideways;' +
      'grid-auto-flow:column;align-items:baseline;font-family:monospace;' +
      'line-height:1;margin-bottom:10px}</style>' +
      grid('vertical-lr', 'v') +
      grid('horizontal-tb', 'h'),
  );
  const el = view(node);
  const ratio = (id: string, at: 'x' | 'y', size: 'width' | 'height') => {
    const [s, m, l] = ['s', 'm', 'l'].map((n) => rectOf(el, id + n));
    // baseline = at + size × r, the same r for each: r from two pairs
    const r1 = (m[at] - s[at]) / (s[size] - m[size]);
    const r2 = (l[at] - s[at]) / (s[size] - l[size]);
    assert.ok(Math.abs(r1 - r2) < 0.02, `${id}: they meet: ${r1} ${r2}`);
    return r1;
  };
  const down = ratio('h', 'y', 'height');
  assert.ok(down > 0.5 && down < 1, `a baseline below the middle: ${down}`);
  const across = ratio('v', 'x', 'width');
  assert.ok(Math.abs(across - (1 - down)) < 0.02, `${across} vs ${1 - down}`);
});

test("self-start and self-end are an item's own start and end in its grid, by its direction and its writing mode", async () => {
  // CSS Box Alignment 3, 4.1; WPT's css-grid/alignment/grid-self-alignment
  const cell = (grid: string, item: string, id: string) =>
    `<div class="g" style="${grid}"><div id="${id}" style="${item};` +
    'justify-self:self-start;align-self:self-start"></div></div>';
  const { node } = await render(
    '<style>body{margin:0}.g{display:grid;grid-template:20px/20px;' +
      'width:20px;height:20px}.g>div{width:10px;height:10px}</style>' +
      // an rtl item starts at the right of an ltr grid's columns
      cell('', 'direction:rtl', 'rtl') +
      // a vertical-rl item's block axis starts at the right, and its
      // lines at the top
      cell('', 'writing-mode:vertical-rl', 'orthogonal') +
      // and in a vertical-lr grid, whose rows start at the left, an rtl
      // horizontal item starts at its right, and at the top of its column
      cell(
        'writing-mode:vertical-lr',
        'writing-mode:horizontal-tb;direction:rtl',
        'across',
      ),
  );
  const el = view(node);
  const at = (id: string, top: number) => {
    const r = rectOf(el, id);
    return [r.x, r.y - top];
  };
  assert.deepStrictEqual(at('rtl', 0), [10, 0]);
  assert.deepStrictEqual(at('orthogonal', 20), [10, 0]);
  assert.deepStrictEqual(at('across', 40), [10, 0]);
});

test("a grid's items aligned by their baselines across a column meet at them, and size the column", async () => {
  // CSS Box Alignment 3, 9.3, and WPT's baseline-alignment-affects-
  // intrinsic-size: a vertical item's baseline across the column is its
  // first line's, and a horizontal item has none there and synthesizes it
  // from its left edge. A glyph's baseline divides its box across the line
  // in one ratio at every size, but for the pixel its ascent is rounded
  // to, so three large sizes that meet give it
  const { node } = await render(
    '<style>body{margin:0}.g{display:grid;justify-items:baseline;' +
      'justify-content:start;font-family:monospace;line-height:1;' +
      'text-orientation:sideways;float:left}' +
      '.v{writing-mode:vertical-lr}</style>' +
      '<div class="g" id="g">' +
      '<div class="v" style="font-size:100px"><span id="s">a</span></div>' +
      '<div class="v" style="font-size:200px"><span id="m">a</span></div>' +
      '<div class="v" style="font-size:400px"><span id="l">a</span></div>' +
      '<div id="h" style="width:5px;height:5px"></div></div>',
  );
  const el = view(node);
  const [s, m, l] = ['s', 'm', 'l'].map((id) => rectOf(el, id));
  const r1 = (m.x - s.x) / (s.width - m.width);
  const r2 = (l.x - s.x) / (s.width - l.width);
  assert.ok(r1 > 0 && r1 < 1, `they meet past their starts: ${r1}`);
  assert.ok(Math.abs(r1 - r2) < 0.02, `all three: ${r1} ${r2}`);
  // the horizontal item's left edge on it, and the grid wide enough for
  // the furthest moved
  const baseline = s.x + s.width * r2;
  assert.ok(Math.abs(rectOf(el, 'h').x - baseline) < 1, 'at its edge');
  const g = rectOf(el, 'g');
  assert.ok(
    g.x + g.width >= rectOf(el, 's').x + rectOf(el, 's').width - 1,
    'as wide as what moved',
  );
});

metric(
  'a horizontal item in a vertical-lr grid is laid out across the page, as one in vertical-rl is',
  async () => {
    // Its frame turns back what the grid's turned (`makeFrame`'s `back`),
    // and the grid's frame, put back across after its layout
    // (`reflectFrame`), moves it whole and leaves what is in it alone. A
    // `vertical-lr` flow had made no such frame, and an item was laid out in
    // the grid's axes: as wide as its text was tall, and as tall as its line
    // was long. Chrome's, Firefox's and Safari's numbers, the item and an
    // absolutely positioned one alike (WPT's
    // grid-self-alignment-stretch-vertical-lr-*).
    const { node } = await render(
      '<style>body{margin:0}' +
        '.g{position:relative;display:inline-grid;writing-mode:vertical-lr;' +
        'grid-template-columns:100px 150px;grid-template-rows:150px 100px}' +
        '.g>div{writing-mode:horizontal-tb;line-height:0}' +
        '.c{display:inline-block;width:15px;height:10px;vertical-align:top}</style>' +
        '<div class="g">' +
        '<div id="a" style="grid-row:1;grid-column:1;justify-self:stretch;' +
        'align-self:start"><span class="c"></span><span class="c"></span></div>' +
        '<div id="b" style="grid-row:2;grid-column:2;justify-self:start;' +
        'align-self:stretch"><span class="c"></span><span class="c"></span></div>' +
        '<div id="p" style="position:absolute;grid-row:2/3;grid-column:1/2;' +
        'justify-self:end;align-self:end"><span class="c"></span><span class="c"></span></div>' +
        '</div>',
      600,
    );
    const el = view(node);
    const rect = (id: string) => {
      const r = el.offsetRect(findById(el.document, id)!)!;
      return [r.x, r.y, r.width, r.height];
    };
    // a row is across the page and a column down it
    assert.deepStrictEqual(rect('a'), [0, 0, 30, 100], 'stretched down');
    assert.deepStrictEqual(rect('b'), [150, 100, 100, 10], 'stretched across');
    assert.deepStrictEqual(rect('p'), [220, 90, 30, 10], 'at the far corner');
  },
);

test('an orthogonal flow in a block of no height but a max-height is as long as the max-height lets it be', async () => {
  // CSS Writing Modes 4, 7.3.1: the available inline size of an orthogonal
  // flow is its containing block's height where definite, else its
  // definite `max-height`, else the viewport's (WPT's
  // css-writing-modes/available-size-001)
  const { node } = await render(
    '<style>body{margin:0}#p{max-height:100px;overflow:hidden}' +
      '#v{writing-mode:vertical-rl}</style>' +
      '<div id="p"><div id="v">' +
      'aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj kkkk llll mmmm ' +
      'nnnn oooo pppp qqqq rrrr</div></div>',
  );
  const v = boxOf(view(node), 'v');
  assert.ok(v.height <= 100, `${v.height} no taller than the max-height`);
  assert.ok(v.height > 50, `${v.height} as tall as it lets it be`);
});

test("an orthogonal flow's percentages down it are of its root's width while it is measured, and again where that width moves", async () => {
  // what a vertical box holds takes its percentages down its frame of the
  // box's width where that is definite, as the frame is laid out; measured
  // at none, a canvas `width: 100%` in a box its insets made 100 wide came
  // to its own pixel, and the box, as long as what it holds, was a pixel
  // long (WPT's css-sizing/intrinsic-percent-replaced-008 and
  // -dynamic-008). And measured at the width it had, a box whose
  // containing block narrowed kept the length of the width before.
  let handle: ReturnType<typeof useHtmlHandle> | null = null;
  const box = (id: string, right: string) =>
    `<div id="${id}" style="writing-mode:vertical-lr;position:absolute;left:0;right:${right}">` +
    `<canvas id="${id}c" width="1" height="1" style="width:100%;display:block"></canvas></div>`;
  const source =
    '<style>body{margin:0}</style>' +
    `<div id="p" style="position:relative;width:200px;height:300px">${box('t', '0')}</div>` +
    `<div style="position:relative;width:200px;height:300px">${box('u', '80px')}</div>`;
  function Doc() {
    handle = useHtmlHandle();
    return h(Html, {
      source,
      partial: false,
      ref: handle.ref,
      'data-testname': 'doc',
    });
  }
  await renderX11(
    h('box', { style: { width: 400, flexDirection: 'column' } }, h(Doc)),
    FONTS
      ? { width: 440, height: 600, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  const node = screen.getByTestName('doc') as DrawnNode;
  const el = view(node);
  const size = (id: string) => {
    const b = boxOf(el, id);
    return [b.width, b.height];
  };
  assert.deepStrictEqual(size('t'), [200, 200], 'as long as its width');
  assert.deepStrictEqual(size('tc'), [200, 200]);
  assert.deepStrictEqual(size('u'), [120, 120]);
  const target = findById(el.document, 'p')!;
  target.attribs.style = 'position:relative;width:100px;height:300px';
  await act(() =>
    handle!.refresh([{ type: 'attributes', target, attributeName: 'style' }]),
  );
  await act();
  assert.deepStrictEqual(size('t'), [100, 100], 'and of the width it moved to');
  assert.deepStrictEqual(size('tc'), [100, 100]);
});

metric(
  "a frame's second line is drawn on the columns the page would snap it to",
  async () => {
    // a frame of a writing mode is a quarter turn: drawn at a translation
    // with a fraction in it, or moved by a corner snapped before the turn,
    // a line a fraction across the frame lost a column the same edge on the
    // page keeps (WPT's css-writing-modes/available-size-008)
    const { result, node } = await render(
      '<style>body{margin:0;font:20px/1.13 monospace}' +
        '#v{writing-mode:vertical-rl;height:20px}' +
        'span{display:inline-block;color:transparent}</style>' +
        '<div><div id="v"><span style="height:20px"></span> ' +
        '<span id="g" style="background:#00ff00">0</span></div></div>',
    );
    await act();
    const el = view(node);
    const { abs } = el as unknown as DrawnNode;
    const g = el.elementRect(findById(el.document, 'g')!)!;
    const y = Math.round(g.y + g.height / 2);
    const green = async (x: number) =>
      (await pixelAt(result.ctx, abs.x + x, abs.y + y))[1] === 255 &&
      (await pixelAt(result.ctx, abs.x + x, abs.y + y))[0] === 0;
    const left = Math.round(g.x);
    const right = Math.round(g.x + g.width);
    assert.ok(await green(left), `column ${left}, the first of ${g.x}`);
    assert.ok(
      await green(right - 1),
      `column ${right - 1}, the last of ${g.x + g.width}`,
    );
    assert.ok(!(await green(right)), `no column ${right} past it`);
  },
);

metric(
  'a character a vertical line sets upright is under a box positioned over it',
  async () => {
    // the upright cells are drawn level with the page after their frame,
    // and drawn over a positioned box the frame paints after their line
    // they showed through it (WPT's css-values/ch-unit-002, ic-unit-002)
    const { result, node } = await render(
      '<style>body{margin:0;font:20px monospace}' +
        '#v{writing-mode:vertical-rl;text-orientation:upright;' +
        'position:relative;width:10ch;color:#ff0000;background:#ff0000}' +
        'span{position:absolute;left:0;right:0;height:5ch;' +
        'background:#00ff00}</style>' +
        '<div id="v"><span></span>00000</div>',
    );
    await act();
    const el = view(node);
    const { abs } = el as unknown as DrawnNode;
    const r = rectOf(el, 'v');
    let red = 0;
    for (let y = 1; y < r.height - 1; y += 2) {
      for (let x = 1; x < r.width - 1; x += 2) {
        const [cr, cg] = await pixelAt(
          result.ctx,
          abs.x + r.x + x,
          abs.y + r.y + y,
        );
        if (cr > 128 && cg < 128) red += 1;
      }
    }
    assert.strictEqual(red, 0, 'no red pixel of the zeros shows');
  },
);

test('a frame draws its edges the same whether or not it holds text', async () => {
  // X RENDER samples a pixel 17 across and 15 down: a frame that holds a
  // word is drawn on a surface in its own axes and turned, and one of paths
  // alone was rasterized through the turn, a level or two apart on every
  // curve (WPT's css-shapes shape-outside-border-box-border-radius-005,
  // whose reference holds no text)
  const draw = async (mode: string, text: string) => {
    const { result, node } = await render(
      `<style>body{margin:0}.c{writing-mode:${mode};line-height:0}` +
        '#s{border-bottom-right-radius:50% 30%;block-size:40px;' +
        'inline-size:40px;padding:20px;border:20px solid #90ee90;' +
        'margin:20px;background:orange}p{margin:0;color:transparent;' +
        'font-size:4px}</style><main class="c"><div id="s"></div>' +
        `<p>${text}</p></main>`,
    );
    await act();
    const el = view(node);
    const { abs } = el as unknown as DrawnNode;
    const r = el.elementRect(findById(el.document, 's')!)!;
    return pixelsIn(result.ctx, {
      x: abs.x + Math.round(r.x),
      y: abs.y + Math.round(r.y),
      width: Math.round(r.width),
      height: Math.round(r.height),
    });
  };
  for (const mode of ['vertical-rl', 'sideways-lr']) {
    const plain = await draw(mode, '');
    const worded = await draw(mode, 'x');
    assert.ok(plain.length > 0);
    assert.equal(bytesApart(plain, worded), 0, mode);
  }
});

test('a float in a vertical-lr flow is put back across with the lines beside it', async () => {
  // a vertical-lr frame is laid out as vertical-rl's and put back across;
  // a float was moved with the block it is in and no further, so it stood
  // where the frame's other end is, over the lines that went round it
  // (WPT's css-writing-modes/margin-collapse-vlr-011)
  for (const wrap of [false, true]) {
    const { node } = await render(
      '<style>body{margin:0}.c{writing-mode:vertical-lr;inline-size:200px;' +
        'line-height:0}#f{float:left;block-size:40px;inline-size:40px;' +
        'margin:20px}.b{display:inline-block;inline-size:60px;' +
        'block-size:20px}</style><main class="c">' +
        (wrap ? '<div>' : '') +
        '<div id="f"></div><span class="b" id="b"></span>' +
        '<span class="b"></span><span class="b"></span>' +
        (wrap ? '</div>' : '') +
        '</main>',
    );
    const el = view(node);
    const at = (id: string) => el.elementRect(findById(el.document, id)!)!;
    // the float at the block start, the page's left, past its margin; the
    // first line at the left too, beside it down the page
    assert.equal(at('f').x, 20, `wrapped: ${wrap}`);
    assert.equal(at('f').y, 20, `wrapped: ${wrap}`);
    assert.equal(at('b').x, 0, `wrapped: ${wrap}`);
    assert.equal(at('b').y, 80, `wrapped: ${wrap}`);
  }
});

test("a clip-path in a vertical flow is the page's shape, turned with the frame", async () => {
  // a box 100px across and 40px down the page, clipped to its left half:
  // the shape is the page's, measured in the box as the page has it, and
  // the frame it is laid out in is turned a quarter (WPT's
  // css-shapes/shape-outside-polygon-024)
  for (const mode of ['vertical-rl', 'sideways-lr', 'vertical-lr']) {
    const { result, node } = await render(
      `<style>body{margin:0}.v{writing-mode:${mode}}` +
        '.c{inline-size:40px;block-size:100px;background:#00ff00;' +
        'clip-path:polygon(0 0, 50% 0, 50% 100%, 0 100%)}</style>' +
        '<div class="v"><div class="c"></div></div>',
    );
    await act();
    const { abs } = view(node) as unknown as DrawnNode;
    const green = async (x: number, y: number) =>
      (await pixelAt(result.ctx, abs.x + x, abs.y + y))[1] === 255 &&
      (await pixelAt(result.ctx, abs.x + x, abs.y + y))[0] === 0;
    for (const y of [5, 35]) {
      assert.ok(await green(10, y), `${mode}: the left half, at 10, ${y}`);
      assert.ok(!(await green(90, y)), `${mode}: not the right, at 90, ${y}`);
    }
  }
});

test('a frame turned up stands where its root ends, to the fraction', async () => {
  // a frame turned up — `sideways-lr`, or a horizontal block turned back in
  // a vertical flow — was placed on a whole pixel down the page, which set
  // a line of text in it at another fraction of a pixel from the same line
  // on the page, and drew some of its glyphs otherwise (WPT's
  // css-writing-modes/sizing-orthog-vrl-in-htb-008, its reference); its
  // pixels are snapped where the page would snap them as it is drawn
  const { node } = await render(
    '<style>body{margin:0;font:20px/1.13 monospace}</style>' +
      '<div style="height:0.4px"></div>' +
      '<div id="s" style="writing-mode:sideways-lr">ab</div>',
  );
  const root = boxOf(view(node), 's') as unknown as {
    contentY: number;
    contentHeight: number;
  };
  const frame = FRAMES.get(root as never) as unknown as { y: number };
  assert.ok(frame, 'the root has a frame');
  assert.strictEqual(frame.y, root.contentY + root.contentHeight);
});

metric(
  "a vertical box's text-overflow cuts its lines where the box ends down the page",
  async () => {
    // CSS Overflow 3, 5.1: the end edge of the line box is the bottom, and
    // the `overflow` along it the vertical one (WPT's css-overflow
    // text-overflow-ellipsis-vertical-001). The line ran on, cut off with
    // no ellipsis, since its frame clips nothing itself
    const { node } = await render(
      `${PAGE}<style>.v{writing-mode:vertical-rl;height:80px;` +
        'white-space:nowrap;text-overflow:ellipsis}</style>' +
        '<div id="a" class="v" style="overflow:hidden">' +
        'a line of words longer than that</div>' +
        '<div id="b" class="v">a line of words longer than that</div>' +
        '<div id="c" class="v" style="overflow:hidden">short</div>',
    );
    const el = view(node);
    const frameOf = (id: string) => FRAMES.get(boxOf(el, id) as never)!;
    const said = (id: string) => {
      const line = frameOf(id).lines![0];
      const last = line.texts[line.texts.length - 1];
      const drawn = last.layout.lines[last.layoutLine] as unknown as {
        width: number;
        runs: { span?: { text: string } }[];
      };
      // the engine's own cut says so of its layout, and one made here ends
      // in a run of its own
      const { truncated } = last.layout as unknown as { truncated?: boolean };
      return {
        cut:
          !!truncated ||
          drawn.runs[drawn.runs.length - 1].span?.text === '\u2026',
        width: last.drawX - line.texts[0].drawX + drawn.width,
      };
    };
    assert.ok(said('a').cut, 'it ends in an ellipsis');
    assert.ok(said('a').width <= 80, `inside the box: ${said('a').width}`);
    assert.ok(!said('b').cut, 'not where it shows');
    assert.ok(said('b').width > 80);
    assert.ok(!said('c').cut, 'nor where it fits');
  },
);

test('a vertical frame drawn through its matrix draws its text tens of thousands of pixels down its block axis', async () => {
  // A frame's lines are laid out along its own axes, and a context that
  // draws text through a matrix — react-x11's macOS one — is handed them
  // there: 40,000 pixels along a `vertical-lr` page, which X11's glyph
  // limit had left out as past ±30,000 where they are laid out, though the
  // frame's turn puts them on screen (WPT's
  // massive-element-left-of-viewport-partially-onscreen)
  const { node } = await render(
    '<!DOCTYPE html><style>:root{writing-mode:vertical-lr}body{margin:0}' +
      '#t{margin-block-start:40000px;inline-size:100px;block-size:100px}' +
      '</style><div id="t">far along</div>',
  );
  const el = view(node);
  const ops: PaintOp[] = [];
  await fillsOf(el, ops, {
    scalesText: true,
    originX: -40000,
    damage: { x: 0, y: 0, width: 400, height: 600 },
  });
  const texts = ops.filter(
    (op): op is Extract<PaintOp, { op: 'text' }> => op.op === 'text',
  );
  assert.ok(texts.length > 0, 'its text is drawn');
  for (const text of texts) {
    const [a, b, c, d, e, f] = text.matrix ?? [1, 0, 0, 1, 0, 0];
    const x = a * text.x + c * text.y + e;
    const y = b * text.x + d * text.y + f;
    assert.ok(
      x > -50 && x < 450 && y > -50 && y < 650,
      `on screen, at ${x}, ${y}`,
    );
  }
});

test("an orthogonal flow's line is no longer than the viewport, and its containing block's min-height raises its max-height", async () => {
  // 7.3.1, step 2: the greater of a definite `max-height` and the
  // `min-height` that wins over it, held to the initial containing
  // block's size (WPT's css-writing-modes/available-size-015: a
  // `max-height: 40vh` under `min-height: 120vh` is the viewport)
  const { node } = await render(
    '<style>body{margin:0}#p{max-height:20px;min-height:100000px;' +
      'overflow:hidden}#v{writing-mode:vertical-rl}</style>' +
      '<div id="p"><div id="v">' +
      'aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj kkkk llll mmmm ' +
      'nnnn oooo pppp qqqq rrrr ssss tttt uuuu vvvv wwww xxxx yyyy zzzz ' +
      'aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj kkkk llll mmmm ' +
      'nnnn oooo pppp qqqq rrrr ssss tttt uuuu vvvv wwww xxxx yyyy zzzz' +
      '</div></div>',
  );
  const v = boxOf(view(node), 'v');
  // the harness's window is 600 tall
  assert.ok(v.height <= 600, `${v.height} no taller than the viewport`);
  assert.ok(v.height > 100, `${v.height} past the max-height`);
});

test('an orthogonal flow in a block of no height is as long as the scroll container above it is tall', async () => {
  // failing a definite height or max-height on its containing block, the
  // nearest scroll container's above it, held to the viewport's, and not
  // what is left of it after what comes before (WPT's
  // css-writing-modes/available-size-003 and -005)
  const { node } = await render(
    '<style>body{margin:0}#s{height:100px;overflow:hidden}' +
      '#v{writing-mode:vertical-rl}</style>' +
      '<div id="s"><div style="padding-bottom:30px">' +
      '<div style="height:20px"></div><div id="v">' +
      'aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj kkkk llll mmmm ' +
      'nnnn oooo pppp qqqq rrrr</div></div></div>',
  );
  const v = boxOf(view(node), 'v');
  assert.ok(v.height <= 100, `${v.height} no taller than the scroller`);
  assert.ok(v.height > 80, `${v.height} as tall as it lets it be`);
});

test('a vertical-rl block in a vertical-lr flow keeps its own lines right to left', async () => {
  // a vertical-lr flow is laid out as vertical-rl's and put back across;
  // a block in it that runs right to left was laid out as it reads, and
  // putting its lines back too set its first line at its left (WPT's
  // css-writing-modes/available-size-020, its reference)
  const { node } = await render(
    '<div style="writing-mode:vertical-lr;font:15px/1 sans-serif">' +
      '<article id="m"><aside style="writing-mode:vertical-rl;width:2em;' +
      'height:60px"><span id="a">aaaa</span> <span id="b">bbbb</span>' +
      '</aside></article><article id="n">x</article></div>',
  );
  const el = view(node);
  const at = (id: string) => el.elementRect(findById(el.document, id)!)!.x;
  assert.ok(
    at('a') > at('b'),
    `its first line, ${at('a')}, right of ${at('b')}`,
  );
  assert.ok(at('m') < at('n'), 'and the flow still runs left to right');
});

test('a vertical-lr block in a vertical-rl flow sets its lines and blocks left to right', async () => {
  // the mirror of the test before: a vertical-rl frame is not put back,
  // and a block in it that runs left to right was laid out as the frame
  // reads, its first line and first block at its right. Each is put back
  // across the block's own content box (WPT's
  // css-writing-modes/abs-pos-border-offset-003)
  const { node } = await render(
    '<div style="writing-mode:vertical-rl;font:15px/1 sans-serif">' +
      '<article id="m"><aside style="writing-mode:vertical-lr;width:4em;' +
      'height:60px"><span id="a">aaaa</span> <span id="b">bbbb</span>' +
      '<div id="c">c</div><div id="d">d</div></aside></article>' +
      '<article id="n">x</article></div>',
  );
  const el = view(node);
  const at = (id: string) => el.elementRect(findById(el.document, id)!)!.x;
  assert.ok(
    at('a') < at('b'),
    `its first line, ${at('a')}, left of ${at('b')}`,
  );
  assert.ok(
    at('c') < at('d'),
    `its first block, ${at('c')}, left of ${at('d')}`,
  );
  assert.ok(at('m') > at('n'), 'and the flow still runs right to left');
});

test('a flex box in a vertical writing mode lays its row out down the page', async () => {
  // a flex box's main axis is its writing mode's inline axis for a row
  // (CSS Flexbox 1, 2), which in `vertical-rl` runs down the page: its
  // frame is the flex box, as a vertical grid's is its grid, and its items
  // start at the right
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:flex;writing-mode:vertical-rl;height:200px;' +
      'width:100px"><div id="a" style="block-size:30px;inline-size:40px">' +
      '</div><div id="b" style="block-size:20px;flex:1"></div></div>',
  );
  const el = view(node);
  const rect = (id: string) => {
    const r = el.elementRect(findById(el.document, id)!)!;
    return [r.x, r.y, r.width, r.height];
  };
  assert.deepStrictEqual(rect('a'), [70, 0, 30, 40]);
  assert.deepStrictEqual(rect('b'), [80, 40, 20, 160]);
});

test('a vertical line lines an inline flex box up by the middle of an item that makes its baseline up', async () => {
  // CSS Box Alignment 3, 9.1: an item with no baseline makes one up, and
  // in a vertical line's central baseline that is its middle, as an
  // inline-block with none is set by its middle (WPT's
  // synthesize-vrl-baseline)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:100px;height:100px;line-height:0;writing-mode:vertical-rl">' +
      '<span id="a" style="display:inline-block;width:100px;height:50px"></span>' +
      '<span id="b" style="display:inline-flex"><div style="width:100px;height:50px"></div></span></div>',
  );
  const el = view(node);
  const x = (id: string) => el.elementRect(findById(el.document, id)!)!.x;
  assert.deepStrictEqual([x('a'), x('b')], [0, 0]);
});

metric(
  'a vertical line as tall as its face keeps its text in it at every size, though the face is taller in whole pixels',
  async () => {
    // `line-height: normal` is a line as tall as its face, 14.95px of Arial
    // at 13px and 18.625px of DejaVu Sans at 16px, and the ascent and
    // descent about a central baseline are whole pixels, 15 and 19 of them:
    // no leading for the line to take back, where the text went a pixel out
    // of it on its over side. What the two round up by is under the text
    const sizes = Array.from({ length: 24 }, (_, i) => i + 9);
    for (const mode of ['vertical-rl', 'vertical-lr']) {
      const { node } = await render(
        PAGE +
          `<style>div{writing-mode:${mode}}</style>` +
          sizes
            .map(
              (n) =>
                `<div id="v${n}" style="font-size:${n}px">` +
                `<span id="t${n}">Hxg</span></div>`,
            )
            .join(''),
      );
      const el = view(node);
      for (const n of sizes) {
        const v = rectOf(el, `v${n}`);
        const t = rectOf(el, `t${n}`);
        const over = t.x + t.width - (v.x + v.width);
        const under = v.x - t.x;
        assert.ok(over < 0.01, `${mode} at ${n}px: ${over} past its right`);
        assert.ok(under < 1, `${mode} at ${n}px: ${under} past its left`);
      }
      cleanup();
    }
  },
);

test('a vertical line lines up what is on it in another font by its central baseline', async () => {
  // CSS Writing Modes 4, 4.2: a vertical line's dominant baseline is the
  // central one where its text is not set sideways, so a smaller span and
  // an inline-table in a larger one share their middles across the page,
  // as they share their alphabetic baselines in a horizontal line
  const { node } = await render(
    '<style>body{margin:0}div{writing-mode:vertical-rl;font-size:40px}' +
      '</style><div><span id="big">x</span><span id="small" ' +
      'style="font-size:10px">x</span><span id="table" ' +
      'style="display:inline-table;font-size:20px">x</span></div>',
  );
  const el = view(node);
  const middle = (id: string) => {
    const r = rectOf(el, id);
    return r.x + r.width / 2;
  };
  const big = middle('big');
  // a face an odd number of pixels tall has its middle half a pixel off its
  // central baseline
  assert.ok(
    Math.abs(middle('small') - big) <= 0.5,
    `small at ${middle('small')}, big at ${big}`,
  );
  assert.ok(
    Math.abs(middle('table') - big) <= 0.5,
    `table at ${middle('table')}, big at ${big}`,
  );
});

test("vertical-align moves a vertical cell's content across a horizontal table, along its block axis", async () => {
  // CSS Writing Modes 4, 7.5: a cell's `top` and `bottom` are its block
  // start and end, which in a vertical cell are its right and its left
  // (`vertical-rl`) or its left and its right (`vertical-lr`)
  const cell = (id: string, mode: string, align: string) =>
    `<td style="writing-mode:${mode};vertical-align:${align}">` +
    `<div id="${id}" style="inline-size:10px;block-size:20px"></div></td>`;
  const { node } = await render(
    '<style>body{margin:0}table{border-spacing:0}' +
      'td{padding:0;width:100px;height:50px}</style><table><tr>' +
      cell('lr-bottom', 'vertical-lr', 'bottom') +
      cell('rl-middle', 'vertical-rl', 'middle') +
      cell('rl-bottom', 'vertical-rl', 'bottom') +
      cell('rl-top', 'vertical-rl', 'top') +
      '</tr></table>',
  );
  const el = view(node);
  // where across the cell, which is all of what this says
  const at = (id: string) => {
    const r = rectOf(el, id);
    return [r.x, r.width];
  };
  assert.deepStrictEqual(at('lr-bottom'), [80, 20]);
  assert.deepStrictEqual(at('rl-middle'), [140, 20]);
  assert.deepStrictEqual(at('rl-bottom'), [200, 20]);
  assert.deepStrictEqual(at('rl-top'), [380, 20]);
});

test('a table in a vertical writing mode runs its rows across the page and its columns down it', async () => {
  // CSS Writing Modes 4, 7.3: a table's rows stack along its block axis and
  // its columns along its inline axis, which in a vertical writing mode run
  // across the page and down it: its frame is the table, as a vertical
  // grid's is its grid. Its caption is on its block-start side and its
  // spacing is across its columns first, both in its own axes
  const table = (mode: string) =>
    `<table style="writing-mode:${mode};border-spacing:2px 0">` +
    `<caption id="${mode}-cap" style="block-size:10px;padding:0">` +
    '</caption><tr>' +
    `<td id="${mode}-a" style="block-size:40px;inline-size:20px"></td>` +
    `<td id="${mode}-b" style="inline-size:30px"></td></tr>` +
    `<tr><td id="${mode}-c" style="block-size:50px"></td></tr></table>`;
  const { node } = await render(
    '<style>body{margin:0}td{padding:0}</style>' +
      table('vertical-rl') +
      table('vertical-lr'),
  );
  const el = view(node);
  const at = (id: string) => {
    const r = rectOf(el, id);
    return [r.x, r.y, r.width, r.height];
  };
  // the caption and the first row at its right in vertical-rl, its
  // columns 2px apart down the page
  assert.deepStrictEqual(at('vertical-rl-cap'), [90, 0, 10, 56]);
  assert.deepStrictEqual(at('vertical-rl-a'), [50, 2, 40, 20]);
  assert.deepStrictEqual(at('vertical-rl-b'), [50, 24, 40, 30]);
  assert.deepStrictEqual(at('vertical-rl-c'), [0, 2, 50, 20]);
  // and at its left in vertical-lr
  assert.deepStrictEqual(at('vertical-lr-cap'), [0, 56, 10, 56]);
  assert.deepStrictEqual(at('vertical-lr-a'), [10, 58, 40, 20]);
  assert.deepStrictEqual(at('vertical-lr-b'), [10, 80, 40, 30]);
  assert.deepStrictEqual(at('vertical-lr-c'), [50, 58, 50, 20]);
});

test('a vertical table that is a flex or grid item is the size its container makes it', async () => {
  // A vertical table's root is a bare block around its frame, which is the
  // table (`makeFrame`). The root kept nothing of what makes a box an item,
  // so `flex: 0 0 100px` was lost, and the frame was laid out as a table in
  // a block's flow is, as wide as its columns and as tall as its rows: an
  // empty table a grid stretched over a 60px area was its borders, a dot in
  // the area's corner (grid-container-baseline-synthesized-001.html, -003),
  // and one flexed to 100px along a row was nothing at all
  // (table-as-item-specified-width-vertical.html)
  const { node } = await render(
    '<style>body{margin:0}.t{display:table;border:3px solid;' +
      'border-spacing:0}.c{display:table-cell}</style>' +
      '<div style="display:grid;grid-template:60px / 60px;width:60px">' +
      '<div id="g" class="t" style="writing-mode:vertical-rl">' +
      '<div id="gc" class="c"></div></div></div>' +
      // with no rows to share the height out among
      '<div style="display:grid;grid-template:60px / 60px;width:60px">' +
      '<div id="e" class="t" style="writing-mode:sideways-lr"></div></div>' +
      // flexed along a row whatever width it has of its own, and stretched
      // down the line
      '<div style="display:flex;height:100px"><div id="f" class="t"' +
      ' style="writing-mode:vertical-lr;width:500px;flex:0 0 100px">' +
      '<div id="fc" class="c"></div></div></div>' +
      // and in a block's flow it is as large as what it holds, as before
      '<div style="width:300px"><div id="b" class="t"' +
      ' style="writing-mode:vertical-rl"><div id="bc" class="c"' +
      ' style="inline-size:20px;block-size:30px"></div></div></div>',
    400,
  );
  const el = view(node);
  const at = (id: string) => {
    const r = rectOf(el, id);
    return [r.x, r.y, r.width, r.height];
  };
  /** The table's own box, its frame's, in the frame's axes. */
  const frame = (id: string) => {
    const table = boxOf(el, id).children[0] as unknown as {
      kind: string;
      width: number;
      height: number;
    };
    return [table.kind, table.width, table.height];
  };
  assert.deepStrictEqual(at('g'), [0, 0, 60, 60]);
  assert.deepStrictEqual(frame('g'), ['table', 60, 60]);
  assert.deepStrictEqual(at('gc'), [3, 3, 54, 54], 'inside its borders');
  assert.deepStrictEqual(frame('e'), ['table', 60, 60]);
  assert.deepStrictEqual(at('f'), [0, 120, 100, 100]);
  assert.deepStrictEqual(frame('f'), ['table', 100, 100]);
  assert.deepStrictEqual(at('fc'), [3, 123, 94, 94]);
  assert.deepStrictEqual(at('b'), [0, 220, 36, 26]);
  assert.deepStrictEqual(at('bc'), [3, 223, 30, 20]);
});

test('a horizontal cell in a vertical table lays its content out across the page', async () => {
  // CSS Writing Modes 4, 7.3: a cell whose writing mode is horizontal in a
  // vertical table is an orthogonal flow, whose frame turns back what the
  // table's turned, as a horizontal block's in a vertical flow does
  const { node } = await render(
    '<style>body{margin:0}table{writing-mode:vertical-rl;border-spacing:0}' +
      'td{padding:0;writing-mode:horizontal-tb;width:40px;height:20px;' +
      'text-align:right}</style><table><tr><td>' +
      '<span id="s" style="display:inline-block;width:10px;height:5px">' +
      '</span></td></tr></table>',
  );
  const el = view(node);
  const r = rectOf(el, 's');
  // as wide and as tall as it says, at the right of its 40px cell
  assert.deepStrictEqual([r.x, r.width, r.height], [30, 10, 5]);
});

test("vertical-align moves a horizontal cell's content down a vertical table, along its block axis", async () => {
  // a horizontal cell in a vertical table turns back the table's frame,
  // and its block axis runs down the page whichever way the table's frame
  // is turned
  const table = (mode: string) =>
    `<table style="writing-mode:${mode}"><tr>` +
    ['top', 'middle', 'bottom']
      .map(
        (align) =>
          `<td id="${mode}-${align}-cell" style="vertical-align:${align}">` +
          `<div id="${mode}-${align}" ` +
          'style="width:20px;height:10px"></div></td>',
      )
      .join('') +
    '</tr></table>';
  const { node } = await render(
    '<style>body{margin:0}table{border-spacing:0}' +
      'td{padding:0;writing-mode:horizontal-tb;width:30px;height:50px}' +
      '</style>' +
      table('vertical-rl') +
      table('sideways-lr'),
  );
  const el = view(node);
  // where down the cell, which is all of what this says
  const down = (id: string) => {
    const r = rectOf(el, id);
    return [r.y - rectOf(el, `${id}-cell`).y, r.height];
  };
  for (const mode of ['vertical-rl', 'sideways-lr']) {
    assert.deepStrictEqual(down(`${mode}-top`), [0, 10], mode);
    assert.deepStrictEqual(down(`${mode}-middle`), [20, 10], mode);
    assert.deepStrictEqual(down(`${mode}-bottom`), [40, 10], mode);
  }
});

test("a vertical-rl root element stands against the viewport's right, as wide as what it holds", async () => {
  // CSS Writing Modes 4, 8: the initial containing block takes the root's
  // writing mode, whose block axis starts at its right, so the root is
  // placed there, and an `auto` width, its block size, is what it holds
  // (CSS 2.1 10.3.3) — where the root had filled the viewport across, and
  // its background was positioned and sized from the viewport's left
  const root = async (style: string) => {
    const { node, result } = await render(
      `<html id="root" style="${style}"><body ` +
        'style="margin:0"><div style="width:50px;height:20px"></div>' +
        '</body></html>',
      400,
    );
    const el = view(node);
    const rect = el.elementRect(findById(el.document, 'root')!)!;
    await result.unmount();
    return [rect.x, rect.width];
  };
  // and a `sideways-rl` one, whose blocks run right to left as well
  for (const mode of ['vertical-rl', 'sideways-rl']) {
    const wm = `writing-mode:${mode};`;
    assert.deepStrictEqual(await root(wm), [350, 50], `${mode}: its content`);
    assert.deepStrictEqual(
      await root(`${wm}width:100px`),
      [300, 100],
      `${mode}: its own`,
    );
  }
  // a `vertical-lr` one fills the line, whose start is the viewport's
  assert.deepStrictEqual(
    await root('writing-mode:vertical-lr'),
    [0, 400],
    'vertical-lr: the line',
  );
});

test('an edge on half a pixel across a vertical-rl frame is drawn on the column the page draws it on', async () => {
  // the frame's turn runs its block axis backwards across the page, so a
  // half it rounds up the page rounds down, and the box came out a column
  // to the left of the same box laid out across (WPT's css-grid
  // grid-self-baseline-vertical-rl-004)
  const { result, node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="writing-mode:vertical-rl;width:100px;height:20px">' +
      '<div style="width:10.5px"></div>' +
      '<div style="width:10px;background:#0f0"></div></div>' +
      '<div style="position:absolute;top:30px;left:79.5px;width:10px;' +
      'height:20px;background:#0f0"></div>',
  );
  await act();
  const { abs } = view(node) as unknown as DrawnNode;
  const row = async (y: number) => {
    let columns = '';
    for (let x = 76; x < 94; x += 1) {
      const p = await pixelAt(result.ctx, abs.x + x, abs.y + y);
      columns += p[1] === 255 && p[0] === 0 ? '#' : '.';
    }
    return columns;
  };
  assert.strictEqual(await row(10), await row(40));
});

metric(
  'an underline text-underline-offset moves past the text in a vertical frame is drawn',
  async () => {
    // a line's ink counted its glyphs and not its underline, and a frame is
    // painted on a surface its bounds size: a rule 5em from the text was cut
    // off with nothing drawn (WPT's css-text-decor/
    // text-underline-offset-vertical-001)
    const { result, node } = await render(
      '<style>body{margin:0;font:20px/1 monospace}span{margin-left:5em;' +
        'writing-mode:vertical-lr;text-decoration:underline;' +
        'text-decoration-color:#00ff00}</style>' +
        '<div id="a">left<span>XXXXX</span></div>' +
        '<div id="b">left<span style="text-underline-offset:5em">XXXXX</span></div>',
    );
    await act();
    const el = view(node);
    const { abs } = el as unknown as DrawnNode;
    const green = async (top: number): Promise<number[]> => {
      const px = await pixelsIn(result.ctx, {
        x: abs.x,
        y: abs.y + top,
        width: 300,
        height: 60,
      });
      const columns = new Set<number>();
      for (let i = 0; i < px.length; i += 4) {
        if (px[i] < 60 && px[i + 1] > 200 && px[i + 2] < 60) {
          columns.add((i / 4) % 300);
        }
      }
      return [...columns].sort((a, b) => a - b);
    };
    const near = await green(Math.round(boxOf(el, 'a').y));
    const far = await green(Math.round(boxOf(el, 'b').y));
    assert.ok(near.length > 0, 'the rule beside the text');
    assert.ok(far.length > 0, 'and the one 5em from it');
    // 5em to the left of where the other is: 100px
    assert.strictEqual(near[0] - far[0], 99);
  },
);

test('a floated image in a vertical-lr flow is put back across with the floats beside it', async () => {
  // A float is put back across the formatting context it is in, a replaced
  // one as much as a block (`floatsPutBack`): left standing, the floated
  // images of a `vertical-lr` box were in the columns `vertical-rl` would
  // give them (WPT's css-writing-modes/float-contiguous-vlr-003)
  const { node } = await render(
    '<style>body{margin:0}#v{writing-mode:vertical-lr;height:250px}' +
      'canvas{float:left}</style><div id="v">' +
      '<canvas id="a" width="100" height="100"></canvas>' +
      '<canvas id="b" width="100" height="100"></canvas>' +
      '<canvas id="c" width="100" height="100"></canvas></div>',
  );
  const el = view(node);
  const at = (id: string) => {
    const r = rectOf(el, id);
    return [r.x, r.y];
  };
  assert.deepStrictEqual(
    [at('a'), at('b'), at('c')],
    [
      [0, 0],
      [0, 100],
      [100, 0],
    ],
  );
});

test('an orthogonal flex item stretched down a row wraps again at a shorter height a change gives it', async () => {
  // CSS Writing Modes 4, 7.3: its width is what its lines come to at the
  // inline size its height gives it, so it moves with that height, and the
  // flex box around it with it (WPT's
  // css-flexbox/dynamic-orthogonal-flex-item)
  const { node } = await render(
    '<style>body{margin:0}span{display:inline-block;inline-size:100px;block-size:50px}</style>' +
      '<div id="t" style="width:100px;height:200px;line-height:0">' +
      '<div id="f" style="display:inline-flex;height:100%"><div id="v" style="writing-mode:vertical-rl">' +
      '<span></span><span></span></div></div></div>',
  );
  const el = view(node);
  await act();
  const width = (id: string) =>
    el.elementRect(findById(el.document, id)!)!.width;
  assert.deepStrictEqual([width('f'), width('v')], [50, 50]);
  const t = findById(el.document, 't')!;
  const was = t.attribs.style;
  t.attribs.style = 'width:100px;height:100px;line-height:0';
  el.touchDocument([
    { type: 'attributes', target: t, attributeName: 'style', oldValue: was },
  ]);
  await act();
  await act();
  assert.deepStrictEqual([width('f'), width('v')], [100, 100]);
});

test("a vertical column's lines wrap at its greatest width, its block size, as a horizontal one's wrap at its greatest height", async () => {
  // CSS Flexbox 1, 9.3: lines break at the main size, or at the greatest
  // one where it is indefinite (WPT's flexbox-flex-wrap-flexing-003)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="writing-mode:vertical-rl;display:flex;flex-direction:column;flex-wrap:wrap;' +
      'max-width:100px;height:100px"><div id="a" style="height:50px;width:50px;flex-grow:1"></div>' +
      '<div id="b" style="height:50px;width:100px"></div></div>',
  );
  const el = view(node);
  const r = (id: string) => {
    const x = el.elementRect(findById(el.document, id)!)!;
    return [x.x, x.y, x.width, x.height];
  };
  assert.deepStrictEqual(
    [r('a'), r('b')],
    [
      [0, 0, 100, 50],
      [0, 50, 100, 50],
    ],
  );
});

test('a vertical-lr fieldset places its legend in its block-start border, and a flex box lines its first line up past it', async () => {
  // HTML 15.3.13: the legend is in the border at the block start, the left
  // in vertical-lr, where the frame's foot is once put back across
  // (`LegendPlace.flipped`); and the item beside it is put back across
  // its own content box after the flex box aligns it, which its edges, the
  // legend's room on one side, move its line by (WPT's
  // flex-align-baseline-fieldset-003)
  const { node } = await render(
    '<style>body{margin:0}.t{display:flex;line-height:0;writing-mode:vertical-lr;' +
      'align-items:first baseline}.t>div{font-size:30px}' +
      'fieldset{padding:10px;border:solid 10px;margin:0;font-size:20px}' +
      'span{display:inline-block;width:1em;height:1em}</style>' +
      '<div class="t"><div id="d"><span id="ds"></span></div>' +
      '<fieldset id="f"><legend id="l"><span></span></legend>' +
      '<span id="s1"></span><br><span id="s2"></span></fieldset></div>',
    400,
  );
  const el = view(node);
  const x = (id: string) => {
    const r = el.elementRect(findById(el.document, id)!)!;
    return [r.x, r.width];
  };
  // the fieldset's content after its legend's room: 20, and its padding
  assert.deepStrictEqual(
    [x('f'), x('l'), x('s1'), x('s2')],
    [
      [0, 90],
      [0, 20],
      [30, 20],
      [50, 20],
    ],
  );
  // the square of 30 by its middle on the first line's, at 40
  assert.deepStrictEqual(x('ds'), [25, 30]);
});

test("a vertical-lr item's first line is where it is put back to, whatever its blocks' edges and however often it is laid out", async () => {
  // its second line was lined up with, where a second layout of the flex
  // box read the lines the first had put back, and the edges of a block
  // around its lines were left out. Every place is Chrome's.
  const { node } = await render(
    '<style>body{margin:0;font:0/0 serif}b{display:inline-block;' +
      'width:12px;height:14px}</style>' +
      '<div style="display:flex;width:max-content;height:max-content;' +
      'align-items:baseline;writing-mode:vertical-lr">' +
      '<div><b id="a" style="width:30px"></b></div>' +
      '<div style="padding:0 4px 0 1px"><div style="border:solid;' +
      'border-width:0 7px 0 2px"><b id="b"></b><br><b id="c"></b></div>' +
      '</div></div>',
  );
  const el = view(node);
  assert.deepStrictEqual(
    ['a', 'b', 'c'].map((id) => el.elementRect(findById(el.document, id)!)!.x),
    [0, 9, 21],
  );
});

test("a vertical flex box, grid and table line their items up by their lines' central baselines", async () => {
  // A vertical line's dominant baseline is its central one, which its
  // frame lays it out above the alphabetic one by its font's own lift; read
  // off the frame, items in two sizes of font were lined up that far apart
  // (WPT's css-flexbox/alignment/flex-align-baseline-*-002 and -003). An
  // empty inline-block sits by its middle on the central baseline, so the
  // squares' middles meet.
  const item = (id: string, size: number) =>
    `<div style="font-size:${size}px"><span id="${id}"></span></div>`;
  for (const [layout, wrap] of [
    ['display:flex;align-items:baseline', (s: string) => s],
    [
      'display:grid;grid-auto-flow:column;align-items:baseline',
      (s: string) => s,
    ],
    [
      'display:block',
      (s: string) =>
        `<table style="border-spacing:0"><tr style="vertical-align:baseline">${s
          .replace(/<div/g, '<td')
          .replace(/<\/div>/g, '</td>')}</tr></table>`,
    ],
  ] as const) {
    const { node } = await render(
      '<style>body{margin:0}span{display:inline-block;width:1em;height:1em}' +
        `#t{${layout};writing-mode:vertical-rl;line-height:0;` +
        'font-family:sans-serif}td{padding:0}</style>' +
        `<div id="t">${wrap(item('a', 10) + item('b', 30))}</div>`,
    );
    const el = view(node);
    const a = rectOf(el, 'a');
    const b = rectOf(el, 'b');
    const middle = (r: Region) => r.x + r.width / 2;
    assert.ok(
      Math.abs(middle(a) - middle(b)) < 0.5,
      `${layout}: ${middle(a)} and ${middle(b)}`,
    );
    cleanup();
  }
});
test("a vertical line's central baseline is the middle of a line of whole pixels, in any size of font", async () => {
  // Blink takes a face's ascent and descent in whole pixels about a
  // central baseline, so half a `line-height` of a whole number of pixels
  // is over it, whatever the font (`ascentOnLine`). With the half leading
  // rounded about the exact alphabetic one, the middle of the face was up
  // to a pixel off the line's, by another amount in each size, and so were
  // the items lined up by it (WPT's css-flexbox/alignment/
  // flex-align-baseline-001 to -003, css-grid/alignment/
  // grid-justify-baseline-002). An empty inline-block is on the baseline
  // by its middle.
  const sizes = [13, 16, 17, 20, 25, 30];
  const { node } = await render(
    '<style>body{margin:0}.t{display:flex;writing-mode:vertical-rl;' +
      'align-items:baseline;font-family:sans-serif}' +
      'b{display:inline-block;width:10px;height:10px}</style><div class="t">' +
      sizes
        .map(
          (size) =>
            `<div id="i${size}" style="font-size:${size}px;` +
            `line-height:${size + (size % 2)}px">x<b id="b${size}"></b></div>`,
        )
        .join('') +
      '</div>',
    400,
  );
  const el = view(node);
  const middle = (id: string) => {
    const r = rectOf(el, id);
    return r.x + r.width / 2;
  };
  const at = middle('i30');
  for (const size of sizes) {
    assert.strictEqual(middle(`i${size}`), at, `the line of ${size}px`);
    assert.strictEqual(middle(`b${size}`), at, `the square at ${size}px`);
  }
});

test("a column flex box lines up the baselines of items whose lines run down it, a vertical-rl item's last with a vertical-lr one's first", async () => {
  // Yoga sees no baseline across a column, and the items stood at its
  // start (WPT's css-flexbox/alignment/flex-align-baseline-001 to -007).
  // From the flex box's side a `vertical-rl` item's last line is on the
  // same side as a `vertical-lr` one's first, so they share a group; the
  // first group goes to the cross start, and squares on the lines meet by
  // their middles, which are on the lines' central baselines.
  const { node } = await render(
    '<style>body{margin:0}span{display:inline-block;width:1em;height:1em}' +
      '#t{display:flex;flex-direction:column;align-items:baseline;' +
      'width:200px;line-height:0;font-family:sans-serif}' +
      '.lr{writing-mode:vertical-lr}.rl{writing-mode:vertical-rl}</style>' +
      '<div id="t">' +
      '<div class="lr" style="font-size:10px;margin-left:20px"><span id="a"></span></div>' +
      '<div class="lr" style="font-size:30px"><span id="b"></span></div>' +
      '<div class="rl" style="font-size:20px;align-self:last baseline">' +
      '<span></span><br><span id="c"></span></div></div>',
  );
  const el = view(node);
  const middle = (id: string) => {
    const r = rectOf(el, id);
    return r.x + r.width / 2;
  };
  const [a, b, c] = ['a', 'b', 'c'].map(middle);
  assert.ok(Math.abs(a - b) < 0.5 && Math.abs(a - c) < 0.5, `${a} ${b} ${c}`);
  // and the one with the furthest to go from its margin edge, `a`, is at
  // the start: its square's middle 5px past its 20px margin
  assert.ok(Math.abs(a - 25) < 0.5, `${a}`);
});

test('a column that wraps in reverse sets each group of its baselines at the other edge, and one with no baseline is taken in the writing mode the text assumes of it', async () => {
  // CSS Box Alignment 3, 9.1 and 9.3: the first group is at the cross start,
  // which `wrap-reverse` puts on the other side, and the last at the cross
  // end (WPT's css-flexbox/alignment/flex-align-baseline-004). The items
  // were measured for the wrong side, and stood by their margins alone. An
  // item whose lines run along the column is taken as `horizontal-tb` in a
  // vertical box, whose first baseline is at the page's top whatever way
  // the box reads (flex-align-baseline-column-vert-rl-rtl-wrap-reverse),
  // and as the box's own `vertical-lr` or `-rl` in a horizontal one. Every
  // number is Chrome's.
  const box = (n: number, style: string, mode: string) =>
    `<div id="f${n}" class="f" style="${style}">` +
    `<div id="i${n}" class="i" style="writing-mode:${mode}">` +
    `<b></b><br><b></b></div><div id="b${n}" class="b" ` +
    `style="writing-mode:${mode}"><b></b><br><b></b></div>` +
    `<div id="p${n}" class="p"></div></div>`;
  const rl = 'writing-mode:vertical-rl;';
  const cases: [string, string, boolean, number[]][] = [
    // the style, the items' mode, whether it is down the page that they are
    // aligned, and where each item is that way
    ['', 'vertical-rl', false, [74, 60, 0]],
    ['flex-wrap:wrap-reverse', 'vertical-rl', false, [14, 0, 95]],
    ['align-items:last baseline', 'vertical-lr', false, [74, 60, 90]],
    ['flex-wrap:wrap-reverse', 'vertical-lr', false, [64, 60, 70]],
    [
      'align-items:last baseline;flex-wrap:wrap',
      'horizontal-tb',
      false,
      [80, 80, 80],
    ],
    [`${rl}direction:rtl`, 'horizontal-tb', true, [7, 0, 17.5]],
    [
      `${rl}direction:rtl;flex-wrap:wrap-reverse`,
      'horizontal-tb',
      true,
      [67, 60, 77.5],
    ],
    [`${rl}align-items:last baseline`, 'horizontal-tb', true, [74.5, 57.5, 95]],
  ];
  const { node } = await render(
    '<style>body{margin:0}.f{display:flex;flex-direction:column;' +
      'align-items:baseline;width:100px;height:100px;font-size:10px;' +
      'line-height:0}b{display:inline-block;width:10px;height:10px}' +
      '.b b{width:20px;height:20px}.i{padding:3px 0 0 1px}' +
      '.p{width:5px;height:5px}</style>' +
      cases.map(([style, mode], n) => box(n, style, mode)).join(''),
    200,
  );
  const el = view(node);
  cases.forEach(([style, mode, down, expected], n) => {
    const from = rectOf(el, `f${n}`);
    const at = ['i', 'b', 'p'].map((id) => {
      const r = rectOf(el, `${id}${n}`);
      return down ? r.y - from.y : r.x - from.x;
    });
    assert.deepStrictEqual(at, expected, `${style} around ${mode}`);
  });
});

test('a vertical-lr item of a flex column keeps its lines left to right once its least height is asked', async () => {
  // The column asks its item for the narrowest its lines can be, which lays
  // the item's frame out at no width, and the item was kept in the layout
  // it had before: its lines were those of the probe, not put back across
  // the frame, and ran from right to left
  const { node } = await render(
    '<style>body{margin:0}.f{display:flex;flex-direction:column;' +
      'width:100px;line-height:0}b{display:inline-block;width:10px;' +
      'height:10px}#b{width:20px}</style><div class="f">' +
      '<div style="writing-mode:vertical-lr"><b id="a"></b><br>' +
      '<b id="b"></b></div></div>',
  );
  const el = view(node);
  assert.strictEqual(rectOf(el, 'a').x, 0);
  assert.strictEqual(rectOf(el, 'b').x, 10);
});

test('a field in a vertical inline grid or flex box is lined up by the middle of its text, in its own font, as in an inline block', async () => {
  // A vertical line's baseline is the central one (CSS Inline 3), and the
  // box's is its field's: lined up by the field's alphabetic baseline, in
  // the box's font, it stood beside the text around it (WPT's css-align/
  // baseline-rules/grid-item-input-type-text, whose reference is the inline
  // block)
  const at = async (box: string, mode: string, big: string) => {
    const { node } = await render(
      `<style>body{margin:0;font:16px sans-serif}.v{writing-mode:${mode}}` +
        `.g{${box};border:5px solid;padding:1px 0 3px;margin:11px 0}` +
        'input{appearance:none;inline-size:40px}.big{font-size:64px}</style>' +
        `<div class="v"><span id="s" class="${big === 's' ? 'big' : ''}">B` +
        `</span><div id="g" class="g"><input id="i" value="9" class="` +
        `${big === 'i' ? 'big' : ''}"></div></div>`,
      400,
    );
    const el = view(node);
    const [s, g, i] = ['s', 'g', 'i'].map((id) => rectOf(el, id));
    cleanup();
    return [g.x - s.x, i.x - s.x, i.width];
  };
  for (const mode of ['vertical-lr', 'vertical-rl']) {
    for (const big of ['i', 's']) {
      const wanted = await at('display:inline-block;line-height:0', mode, big);
      for (const display of ['inline-grid', 'inline-flex']) {
        const found = await at(`display:${display}`, mode, big);
        found.forEach((x, n) =>
          assert.ok(
            Math.abs(x - wanted[n]) <= 0.5,
            `${display} in ${mode}, ${big} big: ${found} for ${wanted}`,
          ),
        );
      }
    }
  }
});

test('a block-level absolute box in an inline box of a vertical-lr flow goes on the line after it, put back across with the lines', async () => {
  // Its static position is under the line it would have broken, and the
  // flow is put back across after it is laid out (`reflectFrame`); only an
  // absolute box that was the block's own child was, so one in a `<span>`
  // stood on the line before, over nothing (WPT's
  // css-position/static-position/vlr-ltr-ltr)
  for (const mode of ['vertical-lr', 'vertical-rl']) {
    const { node } = await render(
      `<style>body{margin:0}#c{writing-mode:${mode};font:16px/1 monospace;` +
        'height:300px}#a{position:absolute}</style><div id="c">' +
        'XXX<span>XX<div id="a">XXXXX</div><br><span id="r">XXXXX</span>' +
        '</span></div>',
    );
    const el = view(node);
    // the middles, since an inline box's content area is wider than the
    // line its text is on
    const a = rectOf(el, 'a');
    const r = rectOf(el, 'r');
    assert.ok(
      Math.abs(a.x + a.width / 2 - (r.x + r.width / 2)) < 1,
      `${mode}: ${a.x}+${a.width} and ${r.x}+${r.width}`,
    );
    cleanup();
  }
});

test('a vertical-rl flex box and grid line their items up by their last baselines, which had kept their fallback', async () => {
  // `last baseline` in a vertical box fell back to the end, as though its
  // baselines across the page were no line's (WPT's
  // css-flexbox/alignment/flex-align-baseline-*-002 and
  // css-grid/alignment/grid-align-baseline-*-002): the items' last lines
  // meet by their central baselines, which a square's middle is on
  for (const layout of [
    'display:flex;align-items:last baseline',
    'display:grid;grid-auto-flow:column;align-items:last baseline',
  ]) {
    const { node } = await render(
      '<style>body{margin:0}span{display:inline-block;width:1em;height:1em}' +
        `#t{${layout};writing-mode:vertical-rl;line-height:0;` +
        'font-family:sans-serif}</style><div id="t">' +
        '<div style="font-size:10px"><span id="a"></span></div>' +
        '<div style="font-size:30px"><span></span><br><span id="b"></span>' +
        '</div></div>',
    );
    const el = view(node);
    const middle = (id: string) => {
      const r = rectOf(el, id);
      return r.x + r.width / 2;
    };
    assert.ok(
      Math.abs(middle('a') - middle('b')) < 0.5,
      `${layout}: ${middle('a')} and ${middle('b')}`,
    );
    cleanup();
  }
});

test('a vertical-lr grid lines its items up by their first baselines as a vertical-rl one does, mirrored', async () => {
  // css-grid/alignment/grid-align-baseline-*-003, -vertical: the grid is
  // put back across after it is laid out, each line moved whole within its
  // block's content box, so where an item's first baseline is from its
  // start is its line's distance from the block's other edge. Taken as the
  // item mirrored whole, items of two sizes of text or of two paddings
  // came out apart by the difference.
  const grid = (mode: string) =>
    `<div id="${mode}" style="display:grid;grid-auto-flow:column;` +
    `justify-items:start;align-items:baseline;writing-mode:${mode};` +
    'font:20px/1 monospace;width:300px;height:200px">' +
    `<div id="${mode}-a">ab<br>cd</div>` +
    `<div id="${mode}-b" style="font-size:10px;` +
    `padding-block-start:15px">ab<br>cd</div></div>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' + grid('vertical-rl') + grid('vertical-lr'),
    400,
  );
  const el = view(node);
  // each item's distance from the grid's block start: the right of a
  // vertical-rl grid and the left of a vertical-lr one
  const start = (mode: string, item: string) => {
    const g = rectOf(el, mode);
    const b = rectOf(el, `${mode}-${item}`);
    return mode === 'vertical-rl'
      ? Math.round(g.x + g.width - (b.x + b.width))
      : Math.round(b.x - g.x);
  };
  assert.deepStrictEqual(
    ['a', 'b'].map((item) => start('vertical-lr', item)),
    ['a', 'b'].map((item) => start('vertical-rl', item)),
  );
});

metric("a box's own transform in a vertical flow is the page's", async () => {
  // CSS Writing Modes 4, 7.1, as the three engines draw it (WPT's
  // css-break/transform-001, scroll-timeline-default-writing-mode-rl): the
  // frame draws what it holds through its turn, and a transform kept as
  // written was turned with it, so `translateY()` moved a box across the
  // page and a percentage was of the box's other side
  for (const mode of ['vertical-rl', 'vertical-lr', 'sideways-lr']) {
    const box = (id: string, transform: string) =>
      `<div id="${id}" style="width:20px;height:40px;transform:${transform}">` +
      '</div>';
    const { node } = await render(
      PAGE +
        `<div style="writing-mode:${mode};width:200px;height:100px">` +
        box('still', 'none') +
        box('down', 'translateY(10px)') +
        box('right', 'translateX(10px)') +
        box('half', 'translate(50%, 25%)') +
        box('wide', 'scale(2, 1)') +
        box('flat', 'scaleX(2)') +
        `<div id="moved" style="width:20px;height:40px;translate:0 10px"></div>` +
        `<div id="spun" style="width:20px;height:40px;transform-origin:0 0;` +
        'transform:rotate(90deg)"></div>' +
        '</div>',
    );
    const el = view(node);
    // each box's place, less where the box beside it would be
    const at = (id: string) => rectOf(el, id);
    const still = at('still');
    const pitch = at('down').x - still.x;
    const from = (id: string, n: number) => {
      const r = at(id);
      return [r.x - (still.x + n * pitch), r.y - still.y];
    };
    assert.deepStrictEqual(from('down', 1), [0, 10], `${mode}: down`);
    assert.deepStrictEqual(from('right', 2), [10, 0], `${mode}: right`);
    assert.deepStrictEqual(
      from('half', 3),
      [10, 10],
      `${mode}: of its own sides`,
    );
    assert.deepStrictEqual(from('moved', 6), [0, 10], `${mode}: translate`);
    for (const id of ['wide', 'flat']) {
      const r = at(id);
      assert.deepStrictEqual([r.width, r.height], [40, 40], `${mode}: ${id}`);
    }
    // a turn about the corner the origin names: the page's top left
    const spun = at('spun');
    const corner = still.x + 7 * pitch;
    assert.deepStrictEqual(
      [spun.x - corner, spun.y - still.y, spun.width, spun.height],
      [-40, 0, 40, 20],
      `${mode}: origin`,
    );
    cleanup();
  }
});

metric(
  'a vertical scroller reaches where a transform draws what it holds, from the origin its flex directions put it at',
  async () => {
    // WPT's css-overflow/scrollable-overflow-transform-unreachable-region:
    // scaled by a tenth about its middle and moved up and left, the box
    // reaches 8px past the scroller's left and 2 past its right, 16px past
    // its top and 4 past its bottom, of which only what is past the scroll
    // origin's other side scrolls
    const cases: [string, string, number, number][] = [
      ['display:flow-root;writing-mode:vertical-lr', 'lr', 102, 204],
      ['display:flow-root;writing-mode:vertical-rl', 'rl', 108, 204],
      // a reversed row starts at the bottom of a vertical line
      [
        'display:flex;writing-mode:vertical-lr;flex-direction:row-reverse',
        'lr-row-reverse',
        102,
        216,
      ],
      // and wrap-reverse moves the cross start of vertical-rl to the left
      [
        'display:flex;writing-mode:vertical-rl;flex-wrap:wrap-reverse',
        'rl-wrap-reverse',
        102,
        204,
      ],
    ];
    const { node } = await render(
      PAGE +
        '<style>.w{width:100px;height:200px;overflow:scroll;' +
        'scrollbar-width:none;margin-bottom:20px}' +
        '.i{width:100px;height:200px;' +
        'transform:translate(-3px,-6px) scale(1.1)}</style>' +
        cases
          .map(
            ([style, id]) =>
              `<div class="w" id="${id}" style="${style}"><div class="i"></div></div>`,
          )
          .join(''),
    );
    const el = view(node);
    for (const [, id, width, height] of cases) {
      const state = el.scrollStateOf(findById(el.document, id)!)!;
      assert.deepEqual(
        [Math.round(state.width), Math.round(state.height)],
        [width, height],
        id,
      );
    }
  },
);

metric(
  'a vertical flow is painted in its root’s flow, under a positioned box before it, and the box takes the pointer',
  async () => {
    // a writing mode makes no layer (CSS Writing Modes 4): the frame the
    // flow is turned in is painted where a block of the flow is, and a
    // positioned box earlier in the document is over it (WPT's
    // css-writing-modes/border-spacing-vlr-003)
    const { result, node } = await render(
      '<style>body{margin:0}</style>' +
        '<div id="over" style="position:absolute;left:0;top:0;width:50px;' +
        'height:50px;background:#00ff00"></div>' +
        '<div style="writing-mode:vertical-lr">' +
        '<div id="under" style="width:50px;height:50px;background:#ff0000">' +
        '</div></div>',
    );
    await act();
    const el = view(node);
    const { abs } = el as unknown as DrawnNode;
    const [r, g] = await pixelAt(result.ctx, abs.x + 25, abs.y + 25);
    assert.deepStrictEqual([r, g], [0, 255], 'the positioned box is over');
    assert.strictEqual(hitAtMiddleOf(el, 'under'), 'over');
  },
);

test("a blockquote's text is the colour of what holds it", async () => {
  // the palette's rule beside it, and no colour of the sheet's (WPT's
  // CSS2 c71-fwd-parsing-002)
  const { node } = await render(
    '<div style="color:rgb(0, 128, 0)"><blockquote id="q">a</blockquote></div>',
  );
  const el = view(node);
  assert.strictEqual(computed(el, 'q').color, 'rgb(0, 128, 0)');
});

test("a modal dialog in a vertical root element's frame keeps the page's axes, centred in the viewport at the size its style gives", async () => {
  // a box in the top layer is laid out against the viewport and drawn in
  // the page's axes (WPT's dialog centering): its style was turned into
  // the frame's, a 20 by 10 dialog came out 10 by 20, and in vertical-rl
  // it was mirrored about the frame
  for (const mode of ['vertical-lr', 'vertical-rl']) {
    const p = await scriptedPage(
      `<style>html{writing-mode:${mode}}dialog{border:none;padding:0;max-width:initial;max-height:initial;width:20px;height:10px}</style>` +
        '<div><dialog>X</dialog></div><script>' +
        'const d = document.querySelector("dialog"); d.showModal();' +
        'requestAnimationFrame(() => { const r = d.getBoundingClientRect();' +
        '  console.log("R " + [r.left - (innerWidth - 20) / 2, r.width, r.height].join(" ")); });' +
        '</script>',
    );
    assert.strictEqual(await p.until('R'), '0 20 10', mode);
  }
});

test('a vertical modal dialog in a vertical page is drawn, with its lines down it, as one in a horizontal page is', async () => {
  // WPT's select-appearance-writing-mode-vertical-rl: a box in the top layer
  // had no frame of its own in a vertical page, or counted the page's turn
  // with its own, and nothing of it but its upright characters was drawn
  const shots: string[] = [];
  for (const page of ['vertical-rl', 'horizontal-tb']) {
    const { node, result } = await render(
      `<html style="writing-mode:${page}"><body style="margin:0;height:200px">` +
        '<dialog id="d" style="writing-mode:vertical-rl;outline:none;' +
        'margin:0;inset:10px auto auto 20px;border:2px solid #00f;' +
        'padding:0;color:#f00">' +
        '<p id="p" style="margin:0">a line of the dialog</p></dialog></body>' +
        '</html>',
    );
    const el = view(node) as unknown as HtmlViewNode;
    const dialog = findById(el.document, 'd')! as never as Parameters<
      typeof setModal
    >[0];
    setModal(dialog, true);
    dialog.attribs.open = '';
    await act(async () => el.touchDocument());
    await act();
    const rect = el.elementRect(dialog)!;
    assert.ok(rect.height > 2 * rect.width, JSON.stringify(rect));
    const px = await pixelsIn(result.ctx, {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    });
    let blue = 0;
    let red = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 2] > 200 && px[i] < 60) blue += 1;
      if (px[i] > 200 && px[i + 2] < 60) red += 1;
    }
    assert.ok(blue > 100 && red > 10, `${page}: ${blue} blue, ${red} red`);
    shots.push(Buffer.from(px).toString('base64'));
    result.unmount();
  }
  assert.ok(shots[0] === shots[1], 'whichever way the page runs');
});

test('a modal dialog and its backdrop make a vertical page no wider than its viewport, in a tall one', async () => {
  // WPT's dialog centering: the backdrop, read in the frame's axes, was as
  // wide as the viewport is tall, and a vertical-rl page scrolled by the rest
  const inner =
    '<style>html{writing-mode:vertical-rl}dialog{border:none;padding:0;max-width:none;width:20px;height:10px}</style>' +
    '<div><dialog>X</dialog></div><script>document.querySelector("dialog").showModal()</script>';
  const p = await scriptedPage(
    '<iframe id="f" width="40" height="100"></iframe><script>const f = document.getElementById("f");' +
      `f.srcdoc = ${JSON.stringify(inner).replace(/<\//g, '<\\/')};` +
      'f.onload = () => { const w = f.contentWindow, r = w.document.querySelector("dialog").getBoundingClientRect();' +
      '  console.log("R " + [w.document.documentElement.scrollWidth, w.scrollX, r.left, r.top].join(" ")); };</script>',
  );
  assert.strictEqual(await p.until('R'), '40 0 10 45');
});

test("a vertical box's ratio makes its height no less than its content's narrowest, unless it clips it", async () => {
  // CSS Sizing 4, 5.2 (WPT's css-sizing/aspect-ratio/block-aspect-ratio-017):
  // the automatic minimum of a box with a ratio, which held only where its
  // lines ran across the page. Every height is Chrome's.
  const cases: [string, number][] = [
    ['writing-mode:vertical-lr', 100],
    ['writing-mode:vertical-rl', 100],
    ['writing-mode:horizontal-tb', 100],
    ['writing-mode:vertical-lr;overflow:hidden', 50],
    ['writing-mode:vertical-lr;min-height:0', 50],
    ['writing-mode:vertical-lr;max-height:70px', 70],
    ['writing-mode:vertical-lr;padding:5px', 110],
    ['writing-mode:vertical-lr;padding:5px;box-sizing:border-box', 110],
    ['writing-mode:vertical-lr;display:grid', 100],
  ];
  const { node } = await render(
    '<style>body{margin:0}.r{width:100px;aspect-ratio:2/1}' +
      '.r>i{display:block;width:20px;height:100px}</style>' +
      cases
        .map(
          ([css], i) =>
            `<div class="r" id="r${i}" style="${css}"><i></i></div>`,
        )
        .join(''),
  );
  const el = view(node);
  assert.deepStrictEqual(
    cases.map(([css], i) => [css, boxOf(el, `r${i}`).height]),
    cases,
  );
});

test("a vertical box's min-height: min-content is what its frame holds at its narrowest, a fieldset's UA min-inline-size among it", async () => {
  // its content down the page is what its frame holds along its lines
  // (WPT's fieldset min-inline-size): a vertical box `height: 0` came out
  // 0 tall whatever its `min-height` said
  const p = await scriptedPage(
    '<style>fieldset,.d{width:0;height:0;writing-mode:vertical-lr;margin:0;padding:0;border:0}' +
      '.d{min-inline-size:min-content}.in{width:100px;height:100px}</style>' +
      '<fieldset id="f"><div class="in"></div></fieldset>' +
      '<div class="d" id="d"><div class="in"></div></div>' +
      '<script>const h = (id) => getComputedStyle(document.getElementById(id)).height;' +
      'console.log("R " + h("f") + " " + h("d"));</script>',
  );
  assert.strictEqual(await p.until('R'), '100px 100px');
});

test("a popover's position-area in a vertical page is read in the page's writing mode: its block end is beside its button", async () => {
  // the viewport is in the principal writing mode (CSS Writing Modes 4, 8;
  // WPT's select-appearance-writing-mode-vertical-rl)
  for (const [mode, left] of [
    ['vertical-rl', 130],
    ['vertical-lr', 30],
  ] as const) {
    const p = await scriptedPage(
      `<style>html{writing-mode:${mode}}#b{width:30px;height:60px;` +
        'padding:0;border:0}#q{border:0;margin:0;padding:0;width:40px;' +
        'height:20px;inset:auto;position-area:block-end span-inline-end}' +
        '</style><button id=b></button><div id=q popover=auto></div><script>' +
        'q.showPopover({source: b});requestAnimationFrame(() => {' +
        'const r = q.getBoundingClientRect();' +
        'console.log("R " + [r.x, r.y].join(" ")); });</script>',
    );
    assert.strictEqual(await p.until('R'), `${left} 0`, mode);
    p.result.unmount();
  }
});
test('a fixed popover in a vertical page in a scroll pane is seen, its anchor being on the page the pane shows', async () => {
  // `position-visibility: anchors-visible` compared the button, laid out in
  // the page's frame, with the pane's viewport as though it were on the page
  // (WPT's select-appearance-writing-mode-vertical-rl)
  const { el, result } = await renderScrolled(
    '<!doctype html><html style="writing-mode:vertical-rl">' +
      '<body style="margin:0"><button style="anchor-name:--b;padding:0;' +
      'border:0;width:30px;height:60px"></button><div id="q" style="' +
      'position:fixed;position-anchor:--b;position-area:block-end ' +
      'span-inline-end;width:40px;height:20px;background:#f00"></div>' +
      '</body></html>',
    200,
    400,
  );
  const { x, y } = el.elementRect(
    findById(el.document, 'q') as never as Parameters<typeof el.elementRect>[0],
  )!;
  assert.deepStrictEqual([x, y], [330, 0]);
  const at = (x: number) =>
    pixelsIn(result.ctx, { x, y: 10, width: 1, height: 1 });
  assert.deepStrictEqual([...(await at(350))], [255, 0, 0, 255]);
});

test('a <body> taken out from before another gives the root the writing of the one that is first now', async () => {
  // WPT's css-writing-modes/wm-propagation-body-inline-dynamic
  const page = await scriptedPage(
    '<script>onload = function () { var d = document, b = d.body,' +
      ' h = d.createElement("body"); h.style.display = "none";' +
      ' b.style.cssText = "display:inline;direction:rtl;margin:0";' +
      ' b.textContent = "X"; var r = [], g = function () {' +
      '  r.push(Math.abs(b.getBoundingClientRect().right -' +
      '   d.documentElement.getBoundingClientRect().right) < 1) };' +
      ' g(); b.before(h); g(); h.remove(); g();' +
      ' console.log("is " + r) }</script>',
  );
  assert.equal(await page.until('is'), 'true,false,true');
});

test('text set upright runs left to right, whatever its direction, and so does a table in it', async () => {
  // CSS Writing Modes 4, 5.1, as Firefox has it (WPT's direction-upright-001
  // and -002, and table-progression-vrl-003)
  const { node } = await render(
    PAGE +
      '<style>div{direction:rtl;writing-mode:vertical-rl;height:200px}' +
      '.u{text-orientation:upright}table{border-spacing:0}td{padding:0;' +
      'height:20px}</style>' +
      '<div class="u" id="u"><span id="a">\u05d0</span><span id="b">\u05d1</span></div>' +
      '<div id="m"><span id="c">\u05d0</span><span id="d">\u05d1</span>' +
      ' <i class="u"><span id="e">\u05d0</span><span id="f">\u05d1</span></i></div>' +
      '<div class="u"><table><tr><td id="g">x</td><td id="h">x</td></tr></table></div>' +
      '<div class="u" id="p" style="padding-inline-start:7px"></div>',
  );
  const el = view(node);
  const top = (id: string) => rectOf(el, id).y;
  assert.ok(top('a') < top('b'), 'upright: down the page');
  assert.ok(top('a') < top('u') + 1, 'and from its top');
  assert.ok(top('c') > top('d'), 'mixed: up it');
  assert.ok(top('e') < top('f'), 'an upright part of a mixed line: down it');
  assert.ok(top('g') < top('h'), 'the columns of a table: down it');
  const edges = boxOf(el, 'p') as unknown as { padTop: number };
  assert.strictEqual(edges.padTop, 7);
});

test('the spaces at either end of a combined text are no part of its cell', async () => {
  // WPT's tcy-white-space-processing-001
  const widthOf = async (text: string, style = '') => {
    const { node } = await render(
      PAGE +
        `<div style="writing-mode:vertical-rl"><b id="t" style="text-combine-upright:all;${style}">x<br>${text}</b></div>`,
    );
    type Laid = {
      lines?: { texts: { layout: never; layoutLine: number }[] }[];
      children: Laid[];
    };
    const out: number[] = [];
    const walk = (box: Laid) => {
      for (const line of box.lines ?? []) {
        for (const text of line.texts) {
          const cells = uprightCells(text.layout)?.[text.layoutLine] ?? [];
          out.push(...cells.map(({ glyph }) => glyph.width));
        }
      }
      for (const child of box.children) walk(child);
    };
    const el = view(node);
    walk((el as unknown as { _tree: { root: Laid } })._tree.root);
    return out.at(-1)!;
  };
  const bare = await widthOf('1');
  assert.ok(bare > 0);
  assert.strictEqual(await widthOf('  1  '), bare);
  assert.ok((await widthOf('  1  ', 'white-space:pre')) > bare);
});

test('text-combine-upright takes an integer a calculation comes to, and the root follows its first body', async () => {
  const page = await scriptedPage(
    `<p id="t"></p><script>
var t = document.getElementById('t');
var read = function (v) { t.style.textCombineUpright = 'none'; t.style.textCombineUpright = v; return getComputedStyle(t).textCombineUpright; };
var first = document.createElement('body'), body = document.body, html = document.documentElement;
body.style.cssText = 'display: inline; direction: rtl; margin: 0';
var ends = function () { var b = t.getBoundingClientRect(); return b.left < 100; };
t.style.cssText = 'display: inline-block; width: 50px; margin: 0';
first.style.display = 'none';
body.before(first);
var before = ends();
first.remove();
console.log('out ' + JSON.stringify([['digits calc(1 + 1)', 'digits +3', 'digits+4', 'digits calc(2 * 1.0)', 'digits 5'].map(read), before, ends()]));
</script>`,
  );
  assert.deepStrictEqual(JSON.parse(await page.until('out ')), [
    ['digits 2', 'digits 3', 'digits 4', 'none', 'none'],
    true,
    false,
  ]);
});
