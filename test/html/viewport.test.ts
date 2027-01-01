// <Html> — the viewport: its units, its height, and what is fixed to it.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import React from 'react';
import { act, cleanup, renderX11, screen } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import { Html } from '../../src/index.js';
import { createHtmlElement, useHtmlHandle } from '../../src/html/index.js';
import type { HtmlViewNode, ViewportOverflow } from '../../src/html/index.js';
import { parseColor } from '../../src/html/css/values.js';
import {
  FONTS,
  boxOf,
  fillsOf,
  findById,
  h,
  linesOf,
  bytesApart,
  damageOf,
  metric,
  pixelsIn,
  rebuilt,
  snapshot,
  render,
  renderScrolled,
  treeOf,
  view,
} from './harness.js';
import {
  boxLayoutsMade,
  boxesMoved,
  heldShift,
  moveTo,
} from '../../src/html/layout/block.js';
import type { Box } from '../../src/html/layout/boxes.js';
import { resizeClock } from '../../src/html/node.js';
import { holdClock } from '../held-clock.js';
import { mulberry32 } from '../mulberry32.js';
import type { Fill, LaidBox, PaintOp } from './harness.js';

afterEach(cleanup);

test('html and body at 100% are a window tall, and hold what is longer', async () => {
  // A percentage height on the root element resolves against the initial
  // containing block, the viewport (CSS 2.1 10.1): the usual reset is a
  // window tall, as in a browser. The document is as tall as what
  // overflows it, so a message longer than the window is not cut off.
  const { node } = await render(
    '<html style="height:100%"><body style="height:100%;margin:0">' +
      '<div id="tall" style="height:900px"></div></body></html>',
  );
  const el = view(node) as unknown as {
    _tree: { root: LaidBox };
    _documentHeight: number;
  };
  const html = el._tree.root.children.find(
    (b) => (b as LaidBox & { el?: { name: string } }).el?.name === 'html',
  )!;
  assert.ok(
    html.height < 900,
    `the root element is a window tall: ${html.height}`,
  );
  assert.strictEqual(boxOf(view(node), 'tall').height, 900);
  assert.ok(el._documentHeight >= 900, 'and the document holds all 900px');
});

test('a 100vh page follows the height of the box that scrolls it', async () => {
  // A page's own "fill the window" — a column at least 100vh tall with its
  // footer pushed to the bottom — in a browser's page area. The viewport is
  // the box that scrolls the document, whose height only core's layout
  // decides, so the element read the old one while it was being measured
  // and the page kept the height the window had when it loaded.
  const { el, resize } = await renderScrolled(
    '<body style="margin:0"><div style="min-height:100vh;display:flex;' +
      'flex-direction:column"><div style="flex:1"></div>' +
      '<div id="foot" style="height:20px"></div></div></body>',
    300,
  );
  const bottomOf = (id: string): number => {
    const box = boxOf(el, id);
    return box.y + box.height;
  };
  assert.strictEqual(el.abs.height, 300);
  assert.strictEqual(bottomOf('foot'), 300);
  await resize(500);
  assert.strictEqual(el.abs.height, 500, 'the page grows with the viewport');
  assert.strictEqual(bottomOf('foot'), 500, 'with its footer at the bottom');
  await resize(200);
  assert.strictEqual(el.abs.height, 200, 'and shrinks with it');
  assert.strictEqual(bottomOf('foot'), 200);
});

test("html and body at 100% follow the viewport's height", async () => {
  const { el, resize } = await renderScrolled(
    '<html style="height:100%"><body style="height:100%;margin:0">' +
      '<div id="fill" style="height:100%"></div></body></html>',
    300,
  );
  assert.strictEqual(boxOf(el, 'fill').height, 300);
  await resize(450);
  assert.strictEqual(boxOf(el, 'fill').height, 450);
  assert.strictEqual(el.abs.height, 450);
});

/** A page with an `<html>` and a `<body>` of its own, under `css`. */
const page = (css: string, body: string): string =>
  `<html><head><style>${css}</style></head>` +
  `<body id="body">${body}</body></html>`;

test("the root's overflow is the viewport's, and the document holds all of the page", async () => {
  // CSS Overflow 3, 3.3: the root element's `overflow` goes to the
  // viewport, and the root's own is `visible`. bun.sh's sheet makes its
  // `<html>` a window tall and scrolls it; taken as the root's own, the
  // page was held inside a box a window tall, and the document ended at
  // the window with the footer below it
  const content =
    '<div style="height:600px"></div>' +
    '<div id="b" style="height:100px"></div>';
  const { el } = await renderScrolled(
    page(
      'html{height:100%;overflow-y:scroll;overflow-x:hidden}' +
        'body{margin:0;min-height:100%}',
      content,
    ),
    300,
  );
  assert.strictEqual(el.abs.height, 700, 'as tall as its content');
  const b = boxOf(el, 'b');
  assert.strictEqual(b.y + b.height, 700);
});

test("the body's overflow is the viewport's where the root's is visible", async () => {
  // and the body's own is `visible`: it clips nothing, and is no
  // formatting context of its own
  const hidden = 'body{margin:0;overflow:hidden}';
  const { el } = await renderScrolled(
    page(
      `html{height:100%}${hidden}body{height:100%}`,
      '<div style="height:600px"></div><div style="height:100px"></div>',
    ),
    300,
  );
  assert.strictEqual(el.abs.height, 700, 'the body does not cut it off');
  // a first child's margin collapses through it, and comes out above it
  const margin = await renderScrolled(
    page(hidden, '<div style="margin-top:50px;height:20px"></div>'),
    300,
  );
  assert.strictEqual(boxOf(margin.el, 'body').y, 50);
  assert.strictEqual(boxOf(margin.el, 'body').height, 20);
  // and a float is not its to hold
  const floats = await renderScrolled(
    page(hidden, '<div style="float:left;width:10px;height:100px"></div>'),
    300,
  );
  assert.strictEqual(boxOf(floats.el, 'body').height, 0);
});

test('a body put before another gives the viewport its overflow, and the other keeps its own', async () => {
  // CSS Overflow 3, 3.3: the first `<body>`'s alone goes to the viewport
  // (WPT's css-overflow/overflow-body-propagation-015). The second's was
  // the viewport's still, and it clipped nothing
  const { node } = await render(
    page('body{overflow:hidden}', '<div style="height:20px"></div>'),
  );
  const el = view(node);
  const overflowOf = (id: string) =>
    (boxOf(el, id) as unknown as Box).style.overflowX;
  const body = findById(el.document, 'body')!;
  const html = body.parent as typeof body;
  assert.strictEqual(overflowOf('body'), 'visible');
  const first = createHtmlElement('body', { id: 'first' });
  // before everything the root holds, as `prepend()` puts it
  first.parent = html;
  first.next = html.children[0];
  html.children[0].prev = first;
  html.children.unshift(first);
  await act(async () =>
    el.touchDocument([
      {
        type: 'childList',
        target: html,
        addedNodes: [first],
        removedNodes: [],
      },
    ]),
  );
  assert.strictEqual(overflowOf('first'), 'visible');
  assert.strictEqual(overflowOf('body'), 'hidden');
});

test('the body keeps its overflow where the root gives the viewport its own, or either is contained', async () => {
  // then it clips what it holds, and the document is as tall as the
  // viewport it fills
  const tall = '<div style="height:600px"></div>';
  for (const css of [
    'html{height:100%;overflow:hidden}body{margin:0;height:100%;overflow:hidden}',
    'html{height:100%}body{margin:0;height:100%;overflow:hidden;contain:paint}',
    'html{height:100%;contain:layout}body{margin:0;height:100%;overflow:auto}',
  ]) {
    const { el } = await renderScrolled(page(css, tall), 300);
    assert.strictEqual(el.abs.height, 300, css);
  }
  // and paint containment on the root clips as `overflow: clip` would, as
  // Chrome has it: the document ends where the root does
  const { el } = await renderScrolled(
    page('html{height:100px;contain:paint}body{margin:0}', tall),
    300,
  );
  assert.strictEqual(el.abs.height, 100, 'cut at the root');
});

/** The same page with a `<body>` and no `<html>`, as most pages start. */
/** The box of a document's `<html>`, written or implied. */
const htmlOf = (el: unknown): LaidBox => {
  const find = (box: LaidBox): LaidBox | null => {
    if ((box.el as { name?: string } | null)?.name === 'html') return box;
    for (const child of box.children) {
      const hit = find(child);
      if (hit) return hit;
    }
    return null;
  };
  const box = find((el as { _tree: { root: LaidBox } })._tree.root);
  assert.ok(box, 'an html box');
  return box;
};

const bare = (css: string, body: string): string =>
  `<!DOCTYPE html><title>t</title><style>${css}</style>` +
  `<body id="body">${body}</body>`;

/** Hidden both ways, and hidden down alone. */
const H: ViewportOverflow = { x: 'hidden', y: 'hidden' };
const YH: ViewportOverflow = { x: 'auto', y: 'hidden' };

/** What `onViewportOverflow` was told, in order, for a document. */
async function viewportReports(
  source: string,
  props: Record<string, unknown> = {},
) {
  const reports: ViewportOverflow[] = [];
  const onViewportOverflow = (overflow: ViewportOverflow) =>
    reports.push(overflow);
  const rendered = await render(source, 300, { onViewportOverflow, ...props });
  await act();
  return { reports, onViewportOverflow, ...rendered };
}

test('the host is told what the root or the body gave the viewport', async () => {
  // CSS Overflow 3, 3.3: the viewport takes them, `visible` as `auto` and
  // `clip` as `hidden`, and the host's pane is the viewport. Acid2 hides a
  // browser's scrollbars with `html { overflow: hidden }`, and the pane
  // that scrolled the document showed its own
  const tall = '<div style="height:600px"></div>';
  const cases: [string, string, ViewportOverflow][] = [
    ['nothing said', page('', tall), { x: 'auto', y: 'auto' }],
    ['the root', page('html{overflow:hidden}', tall), H],
    ['the body', page('body{overflow:hidden}', tall), H],
    [
      'one axis, the other auto',
      page('body{overflow-x:hidden}', tall),
      { x: 'hidden', y: 'auto' },
    ],
    ['clip is hidden', page('html{overflow:clip}', tall), H],
    [
      "the root's over the body's",
      page('html{overflow:scroll}body{overflow:hidden}', tall),
      { x: 'scroll', y: 'scroll' },
    ],
    [
      'a contained body keeps its own',
      page('body{overflow:hidden;contain:paint}', tall),
      { x: 'auto', y: 'auto' },
    ],
    ['a body with no html', bare('html{overflow:hidden}', tall), H],
    ["that body's own", bare('body{overflow-y:hidden}', tall), YH],
    [
      'a fragment, through the html implied around it',
      `<style>html{overflow:hidden}</style>${tall}`,
      H,
    ],
    [
      'a fragment, through the body the root box stands in for',
      `<style>body{overflow-y:hidden}</style>${tall}`,
      YH,
    ],
  ];
  for (const [name, source, want] of cases) {
    const { reports } = await viewportReports(source);
    assert.deepStrictEqual(reports, [want], name);
    await cleanup();
  }
});

test('the host is told again where a build changes what the viewport has, and only then', async () => {
  const source = page('', '<p>a</p>');
  const { reports, onViewportOverflow, result } = await viewportReports(
    source,
    { stylesheet: 'html{overflow:hidden}' },
  );
  assert.deepStrictEqual(reports, [H]);
  const again = async (stylesheet: string) => {
    await act(() =>
      result.rerender(
        h(
          'box',
          { style: { width: 300, flexDirection: 'column' } },
          h(Html, {
            source,
            partial: false,
            stylesheet,
            onViewportOverflow,
            'data-testname': 'doc',
          }),
        ),
      ),
    );
    await act();
  };
  // restyled, and the same: nothing to tell
  await again('html{overflow:hidden;color:red}');
  assert.deepStrictEqual(reports, [H]);
  await again('body{overflow-x:hidden}');
  assert.deepStrictEqual(reports, [H, { x: 'hidden', y: 'auto' }]);
  await again('');
  assert.deepStrictEqual(reports.at(-1), { x: 'auto', y: 'auto' });
  assert.strictEqual(reports.length, 3);
});

metric(
  "a host that reads the document as it is told of the viewport's overflow leaves it laid out at its width",
  async () => {
    // A frame's pane reads its document's root `scrollbar-width` as it is
    // told the viewport's overflow. Told from inside the layout, on the pass
    // before core had given the element a box, the read settled the document
    // at `abs.width || 1`, a word to a line, and the measure core asked at the
    // element's width answered that height: every frame's document was as tall
    // as its words stacked, and its pane scrolled (WPT's body-margin-* and
    // *-replaced-height-* reftests, once a frame with no doctype was in quirks
    // mode and filled the window instead)
    const source = page(
      'body{margin:0}p{margin:0}',
      '<p>one two three four five six seven eight nine ten</p>',
    );
    const heights: number[] = [];
    for (const reads of [false, true]) {
      let told = 0;
      function Doc() {
        const handle = useHtmlHandle();
        return h(Html, {
          source,
          partial: false,
          ref: handle.ref,
          'data-testname': 'doc',
          onViewportOverflow: () => {
            told += 1;
            if (!reads) return;
            const root = handle.document?.children.find(
              (n) => n.type === 'tag',
            ) as Parameters<typeof handle.computedStyle>[0] | undefined;
            if (root) handle.computedStyle(root, null);
          },
        });
      }
      await renderX11(
        h('box', { style: { width: 300, flexDirection: 'column' } }, h(Doc)),
        { width: 340, height: 600, fonts: FONTS! },
      );
      await act();
      assert.strictEqual(told, 1, 'told once');
      heights.push(view(screen.getByTestName('doc') as DrawnNode).abs.height);
      cleanup();
    }
    assert.ok(heights[0]! < 40, `one line: ${heights[0]}`);
    assert.strictEqual(heights[1], heights[0], 'read or not');
  },
);

test('a body with no html around it takes its percentage height of the viewport', async () => {
  // The root box stands in for the `<html>` HTML implies around the body,
  // and is the root element: its percentage height is of the viewport
  // (CSS 2.1 10.1, 10.5), and the body's of the root's. Laid out as tall
  // as its flow, as the initial containing block is, the root had no
  // height to give, and the body's `height: 100%` was `auto`
  const { el, resize } = await renderScrolled(
    bare(
      'html{height:100%}body{margin:0;height:100%}',
      '<div style="height:10px"></div>',
    ),
    300,
  );
  assert.strictEqual(boxOf(el, 'body').height, 300);
  assert.strictEqual(el.abs.height, 300);
  await resize(450);
  assert.strictEqual(boxOf(el, 'body').height, 450, 'and follows it');
  assert.strictEqual(el.abs.height, 450);
  // and a body that clips is the viewport tall to clip at
  const tall = '<div style="height:600px"></div>';
  for (const css of [
    'html{height:100%;overflow:hidden}body{margin:0;height:100%;overflow:hidden}',
    'html{height:100%}body{margin:0;height:100%;overflow:hidden;contain:paint}',
  ]) {
    const clipped = await renderScrolled(bare(css, tall), 300);
    assert.strictEqual(boxOf(clipped.el, 'body').height, 300, css);
    assert.strictEqual(clipped.el.abs.height, 300, css);
  }
});

test('the html implied around a body with no html keeps its margins to itself', async () => {
  // The root box stands in for that `<html>`, the root element, whose
  // margins collapse with nothing (CSS 2.1 8.3.1). Its top margin was
  // handed to the flow as the margin pending before the body, as a
  // fragment's root box standing in for a body has its own, so it
  // collapsed with the body's: Chrome sets the body 20 + 30 down, and so
  // did the same page here written with an `<html>`, where the body stood
  // at 30. Each case has the body's top and the document's height, which
  // the explicit `<html>` gives as well, and Chrome; the first body, the
  // root's content height tall, runs 30px out of the root's bottom.
  const written = (css: string, body: string): string =>
    `<!DOCTYPE html><html><head><title>t</title><style>${css}</style>` +
    `</head><body id="body">${body}</body></html>`;
  const cases: [string, string, number, number][] = [
    [
      'html{height:50%;margin-top:20px}body{margin:30px 0 0;height:100%}',
      '<div style="height:10px"></div>',
      50,
      200,
    ],
    // the body's margins still collapse with its first and last block's,
    // inside the root's
    [
      'html{margin:20px 0 25px}body{margin:30px 0 35px}',
      '<div style="height:10px;margin:40px 0 45px"></div>',
      60,
      140,
    ],
    // and padding on the root is between the two
    [
      'html{margin-top:20px;padding-top:1px}body{margin:30px 0 0}',
      '<div style="height:10px;margin-top:40px"></div>',
      61,
      71,
    ],
  ];
  for (const [css, inner, top, height] of cases) {
    for (const source of [bare(css, inner), written(css, inner)]) {
      const { el } = await renderScrolled(source, 300);
      const what = `${source.includes('<html>') ? 'written' : 'bare'} ${css}`;
      assert.strictEqual(boxOf(el, 'body').y, top, what);
      assert.strictEqual(el.abs.height, height, what);
    }
  }
});

test('the element the root box stands in for is drawn inside its margins', async () => {
  // Where the markup writes no element for it, the root box is the box of
  // the one it stands in for: the `<html>` implied around a `<body>`, or a
  // fragment's body. Its margins were folded into its padding, which kept
  // what is in it where it belongs and drew its border at the window's
  // edge, the whole width across and down past the body. Chrome draws it
  // inset by the margins, as it does an element written in the markup.
  const red = parseColor('red');
  /** The rectangle a box's border sides are drawn over. */
  const ring = (fills: Fill[]): number[] => {
    const sides = fills.filter((f) => f.style === red);
    assert.ok(sides.length, 'a border is drawn');
    const x = Math.min(...sides.map((f) => f.x));
    const y = Math.min(...sides.map((f) => f.y));
    return [
      x,
      y,
      Math.max(...sides.map((f) => f.x + f.w)) - x,
      Math.max(...sides.map((f) => f.y + f.h)) - y,
    ];
  };
  // the implied `<html>`: Chrome's is at 20, 20, 160 × 60, the body 35 down
  const { el } = await renderScrolled(
    bare(
      'html{margin:20px;border:5px solid red}' +
        'body{margin:10px;background:#f4a261;height:30px}',
      '',
    ),
    120,
    200,
  );
  const fills = await fillsOf(el);
  assert.deepStrictEqual(ring(fills), [20, 20, 160, 60]);
  assert.strictEqual(boxOf(el, 'body').y, 35);
  // the body's background is the canvas's, and covers all of it still
  const ground = fills.find((f) => f.style === parseColor('#f4a261'));
  assert.deepStrictEqual(
    ground && [ground.x, ground.y, ground.w],
    [0, 0, 200],
    `the canvas: ${JSON.stringify(ground)}`,
  );
  // A fragment's body, drawn and laid out where the same body in an
  // `<html>` is. A body is a block in the `<html>` around it, so its top
  // margin collapses with its first block's only where nothing parts them:
  // with a border or padding on top, folded as well, it collapsed through
  // them, and the paragraph stood its own margin higher than Chrome puts
  // it, at 41 for Chrome's 16px one.
  const written = (css: string, body: string): string =>
    `<!DOCTYPE html><html><head><style>${css}</style></head>` +
    `<body>${body}</body></html>`;
  const fragment = (css: string, body: string): string =>
    `<style>${css}</style>${body}`;
  const cases: [string, string, number[]][] = [
    // Chrome: body 20, 20, 160 wide; the paragraph 25 across
    [
      'body{margin:20px;border:5px solid red}',
      '<p id="p">hi</p>',
      [20, 20, 160],
    ],
    [
      'body{margin:20px;border-top:5px solid red}',
      '<p id="p">hi</p>',
      [20, 20, 160],
    ],
    // with no border on top, the body starts where its margin and the
    // paragraph's end: Chrome's at 20, 40
    [
      'body{margin:20px 20px 30px;border-left:4px solid red}',
      '<p id="p" style="margin:40px 0 50px">hi</p>',
      [20, 40, 4],
    ],
  ];
  for (const [css, body, chrome] of cases) {
    const ours = await renderScrolled(fragment(css, body), 120, 200);
    const theirs = await renderScrolled(written(css, body), 120, 200);
    const drawn = ring(await fillsOf(ours.el));
    assert.deepStrictEqual(drawn.slice(0, 3), chrome, css);
    assert.deepStrictEqual(drawn, ring(await fillsOf(theirs.el)), css);
    const p = boxOf(ours.el, 'p');
    const q = boxOf(theirs.el, 'p');
    assert.deepStrictEqual([p.x, p.y], [q.x, q.y], `${css}: the paragraph`);
    assert.strictEqual(ours.el.abs.height, theirs.el.abs.height, css);
  }
  // and a body's own background, where the `<html>` has one, is drawn in
  // the body's box: Chrome's at 20, 20, 160 wide
  const white = parseColor('#fff');
  const own = await renderScrolled(
    fragment(
      'html{background:#ddd}body{margin:20px;background:#fff}',
      '<p>hi</p>',
    ),
    120,
    200,
  );
  const sheet = (await fillsOf(own.el)).find((f) => f.style === white);
  assert.deepStrictEqual(
    sheet && [sheet.x, sheet.y, sheet.w],
    [20, 20, 160],
    `the body's background: ${JSON.stringify(sheet)}`,
  );
});

test('the element the root box stands in for is as wide as its width and margins say', async () => {
  // Where the markup writes no element for it, the root box is the box of
  // the one it stands in for: a fragment's body, or the `<html>` implied
  // around a `<body>`. It was the window wide whatever that element said,
  // its `auto` margins none, so a body set `max-width: 100px; margin: 0
  // auto` stood at the window's left edge, 200 wide, where Chrome centres
  // it, as it does the same body written in an `<html>`. Each case has
  // Chrome's x and width at 200 × 120, for the element and the paragraph
  // in it; the heights are the same page's written with an `<html>`.
  const rootOf = (el: unknown): LaidBox =>
    (el as { _tree: { root: LaidBox } })._tree.root;
  const written = (css: string): string =>
    `<!DOCTYPE html><html><head><style>${css}</style></head>` +
    `<body id="body"><p id="p">hi</p></body></html>`;
  // a fragment declares no doctype: one that does is a document, whose
  // `<html>`, head and body are implied
  const fragment = (css: string): string =>
    `<style>${css}</style><p id="p">hi</p>`;
  const bodies: [string, number[] | null, number[] | null][] = [
    ['body{max-width:100px;margin:0 auto}', [50, 100], [50, 100]],
    ['body{max-width:50%;margin:0 auto}', [50, 100], [50, 100]],
    [
      'body{width:120px;margin:0 auto;padding:0 10px;border:5px solid}',
      [25, 150],
      [40, 120],
    ],
    ['body{width:50%;margin:0 10px 0 auto}', [90, 100], [90, 100]],
    [
      'body{box-sizing:border-box;width:100px;padding:0 10px;' +
        'margin-left:auto;margin-right:0}',
      [100, 100],
      [110, 80],
    ],
    // a width the margins over-constrain leaves the room to the margin at
    // the end, which is the left one where the `<html>` around the body
    // is right-to-left
    ['body{width:100px;margin:8px}', [8, 100], [8, 100]],
    ['html{direction:rtl}body{width:100px;margin:0}', [100, 100], [100, 100]],
    // the least width wins over the room
    ['body{min-width:300px;margin:0}', [0, 300], [0, 300]],
    // and a width the content gives it is centred too: Chrome's is the
    // width of "hi" in its own font
    ['body{width:fit-content;margin:0 auto}', null, null],
  ];
  for (const [css, body, p] of bodies) {
    const ours = await renderScrolled(fragment(css), 120, 200);
    const theirs = await renderScrolled(written(css), 120, 200);
    const box = rootOf(ours.el);
    const q = boxOf(ours.el, 'p');
    if (body && p) {
      assert.deepStrictEqual([box.x, box.width], body, css);
      assert.deepStrictEqual([q.x, q.width], p, `${css}: the paragraph`);
    } else {
      assert.ok(box.width < 100, `${css}: ${box.width} wide`);
      assert.ok(
        Math.abs(box.x * 2 + box.width - 200) < 1e-6,
        `${css}: centred at ${box.x}`,
      );
    }
    const b = boxOf(theirs.el, 'body');
    assert.deepStrictEqual(
      [box.x, box.y, box.width, box.height],
      [b.x, b.y, b.width, b.height],
      `${css}: as the body written in an html`,
    );
    const r = boxOf(theirs.el, 'p');
    assert.deepStrictEqual([q.x, q.width], [r.x, r.width], css);
    assert.strictEqual(ours.el.abs.height, theirs.el.abs.height, css);
  }
  // and the `<html>` a document implies around a `<body>`, a block in the
  // initial containing block, whose direction is the root element's (CSS
  // 2.1 10.1)
  const htmls: [string, number[], number[]][] = [
    ['html{max-width:100px;margin:0 auto}body{margin:0}', [50, 100], [50, 100]],
    [
      'html{width:100px;margin:0 auto;border:5px solid}body{margin:0}',
      [45, 110],
      [50, 100],
    ],
    [
      'html{width:120px;margin-left:auto;margin-right:auto}body{margin:0}',
      [40, 120],
      [40, 120],
    ],
    [
      'html{direction:rtl;width:100px;margin:0}body{margin:0}',
      [100, 100],
      [100, 100],
    ],
  ];
  for (const [css, html, p] of htmls) {
    const { el } = await renderScrolled(
      bare(css, '<p id="p">hi</p>'),
      120,
      200,
    );
    const box = htmlOf(el);
    assert.deepStrictEqual([box.x, box.width], html, css);
    const q = boxOf(el, 'p');
    assert.deepStrictEqual([q.x, q.width], p, `${css}: the paragraph`);
  }
});

test('the element the root box stands in for is as tall as its min-height and max-height let it be', async () => {
  // Where the markup writes no element for it, the root box stands in for
  // one — the `<html>` implied around a `<body>`, or a fragment's body —
  // and an `auto` height on it is what it holds, within its limits (CSS
  // 2.1 10.7). Only a height it set was read, and the limits on none:
  // `html { min-height: 100% }` was as tall as the page, and a fragment's
  // `body { min-height: 200px }` the height of its one block. Each case
  // has Chrome's boxes at 200 × 120 — the implied `<html>`'s where the
  // root box is that, and the body's — which the same page written with
  // an `<html>` gives as well, and the document's height: the bottom of
  // what overflows, or of the `<html>`'s margin, where Chrome's scroll
  // height is the viewport's at least.
  const written = (css: string, body: string): string =>
    `<!DOCTYPE html><html id="html"><head><title>t</title>` +
    `<style>${css}</style></head><body id="body">${body}</body></html>`;
  const fragment = (css: string, body: string): string =>
    `<style>${css}</style>${body}`;
  const div = (style: string): string => `<div style="${style}"></div>`;
  const rect = (box: LaidBox): number[] => [
    box.x,
    box.y,
    box.width,
    box.height,
  ];
  const rootOf = (el: HtmlViewNode): LaidBox =>
    (treeOf(el) as { root: LaidBox }).root;
  /** How the page is written, its style and body; the implied `<html>`'s
   *  box, the body's, the document's height. */
  const cases: [
    typeof bare,
    string,
    string,
    number[] | null,
    number[],
    number | null,
  ][] = [
    // the root element at least the viewport tall, its border outside it
    [
      bare,
      'html{min-height:100%;border:2px solid red}body{margin:10px}',
      div('height:10px'),
      [0, 0, 200, 124],
      [12, 12, 176, 10],
      124,
    ],
    // and at most 50px, what it holds running on out of it
    [
      bare,
      'html{max-height:50px;border:2px solid red}body{margin:10px}',
      div('height:200px'),
      [0, 0, 200, 54],
      [12, 12, 176, 200],
      212,
    ],
    // inside its margins
    [
      bare,
      'html{min-height:80px;margin:5px;padding:3px}body{margin:10px}',
      div('height:10px'),
      [5, 5, 190, 86],
      [18, 18, 164, 10],
      96,
    ],
    // a fragment's body: the minimum sets its height, and parts the last
    // block's bottom margin from its own, as it does a block's in the flow
    [
      fragment,
      'body{margin:20px;min-height:200px}',
      div('height:10px;margin:16px 0 50px'),
      null,
      [20, 20, 160, 200],
      240,
    ],
    // where the minimum is not what sets it, the margin collapses through
    [
      fragment,
      'body{margin:20px;min-height:30px}',
      div('height:10px;margin-bottom:50px') +
        div('height:40px;margin-bottom:50px'),
      null,
      [20, 20, 160, 100],
      170,
    ],
    [
      fragment,
      'body{margin:20px;min-height:100vh}',
      div('height:10px'),
      null,
      [20, 20, 160, 120],
      160,
    ],
    [
      fragment,
      'body{margin:20px;max-height:30px}',
      div('height:200px'),
      null,
      [20, 20, 160, 30],
      220,
    ],
    // a percentage of the `<html>` around it, where that has a height —
    // which, with no box of its own here, adds nothing to the document's
    [
      fragment,
      'html{height:100%}body{margin:20px;min-height:50%}',
      div('height:10px'),
      null,
      [20, 20, 160, 60],
      null,
    ],
    [
      fragment,
      'html{height:100px}body{margin:20px;max-height:50%;border:1px solid red}',
      div('height:200px'),
      null,
      [20, 20, 160, 52],
      221,
    ],
    // and of none where it has only a minimum
    [
      fragment,
      'html{min-height:100%}body{margin:20px;min-height:100%}',
      div('height:10px'),
      null,
      [20, 20, 160, 10],
      null,
    ],
  ];
  for (const [page, css, inner, html, body, height] of cases) {
    const ours = await renderScrolled(page(css, inner), 120, 200);
    const theirs = await renderScrolled(written(css, inner), 120, 200);
    const own = page === fragment ? rootOf(ours.el) : boxOf(ours.el, 'body');
    assert.deepStrictEqual(rect(own), body, `${css}: the body`);
    assert.deepStrictEqual(
      rect(boxOf(theirs.el, 'body')),
      body,
      `${css}: the body written in an <html>`,
    );
    if (html) {
      assert.deepStrictEqual(rect(htmlOf(ours.el)), html, `${css}: the html`);
      assert.deepStrictEqual(
        rect(boxOf(theirs.el, 'html')),
        html,
        `${css}: the html written`,
      );
    }
    if (height !== null) {
      assert.strictEqual(ours.el.abs.height, height, `${css}: the document`);
      assert.strictEqual(theirs.el.abs.height, height, `${css}: written`);
    }
  }
  // and a minimum of the viewport follows it
  const { el, resize } = await renderScrolled(
    bare('html{min-height:100%}body{margin:0}', div('height:10px')),
    120,
    200,
  );
  assert.strictEqual(rootOf(el).height, 120);
  await resize(200);
  assert.strictEqual(rootOf(el).height, 200, 'and follows it');
  assert.strictEqual(el.abs.height, 200);
});

metric(
  'a fixed box is drawn where the viewport is, however far the pane has scrolled the document',
  async () => {
    // CSS 2.1 9.6.1: a fixed box is positioned against the viewport and does
    // not move when the document scrolls. Laid out against the viewport at
    // the document's top, it was drawn there, and scrolled away with the
    // text: the Zen Garden's 069 frames its page in fixed edges, and 090
    // pins its intro to the window's corner
    const { node } = await render(
      '<style>body{margin:0}.tall{height:2000px}.bar{position:fixed;' +
        'left:0;bottom:0;width:100px;height:20px;background:#ff0000}' +
        '</style><div class="tall"></div><div class="bar"></div>',
    );
    const el = view(node);
    await act();
    // the window, which is what the fixed box was laid out against, with
    // the document scrolled 300px up it
    const viewport = { x: 0, y: 0, width: 440, height: 600 };
    const bar = (fills: Fill[]) =>
      fills.find((f) => f.style === parseColor('#ff0000'));
    const scrolled = bar(
      await fillsOf(el, undefined, { originY: -300, viewport }),
    );
    assert.deepStrictEqual(
      scrolled && [scrolled.x, scrolled.y, scrolled.w, scrolled.h],
      [0, 580, 100, 20],
      `at the viewport's bottom: ${JSON.stringify(scrolled)}`,
    );
    const unscrolled = bar(await fillsOf(el, undefined, { viewport }));
    assert.strictEqual(unscrolled?.y, 580, 'and there before the scroll');
  },
);

metric(
  'a fixed background is placed against the viewport the document is seen through',
  async () => {
    // CSS 2.1 14.2.1: fixed with regard to the viewport, which is the pane
    // that scrolls the element, not the element: placed against the element,
    // a body's picture scrolled away with the page — 041, 051 and 095
    const { node } = await render(
      '<style>body{margin:0;height:2000px;background:url(p.png) no-repeat ' +
        'fixed right bottom}</style>',
    );
    const el = view(node);
    await act();
    const ops: PaintOp[] = [];
    await fillsOf(el, ops, {
      originY: -300,
      canvas: { x: 0, y: -300, width: 400, height: 2000 },
      viewport: { x: 0, y: 0, width: 400, height: 200 },
      backgroundImageFor: () => ({
        image: {},
        width: 50,
        height: 40,
        ratio: 50 / 40,
      }),
    });
    const image = ops.find((op) => op.op === 'image') as
      { x: number; y: number; w: number; h: number } | undefined;
    assert.deepStrictEqual(
      image && [image.x, image.y, image.w, image.h],
      [350, 160, 50, 40],
      `in the viewport's bottom right: ${JSON.stringify(image)}`,
    );
  },
);

type FixedRect = { x: number; y: number; width: number; height: number };

metric(
  'what the document draws fixed to the viewport, it tells the scroll pane',
  async () => {
    // react-x11's `viewportFixedRects`: a pane's scroll that blits repaints
    // these where they are and where the copy dragged them, and one that
    // covers the viewport makes the scroll a repaint. Without it the copy
    // dragged a fixed header along with the text
    const renderIn = async (source: string) => {
      const pane = React.createRef<DrawnNode & { scrollTo(y: number): void }>();
      const result = await renderX11(
        h(
          'box',
          {
            ref: pane,
            style: { width: 400, height: 200, overflow: 'scroll' },
          },
          h(Html, { source, partial: false, 'data-testname': 'doc' }),
        ),
        { width: 440, height: 240, fonts: FONTS! },
      );
      await act();
      return {
        result,
        pane,
        el: view(screen.getByTestName('doc') as DrawnNode),
      };
    };
    const header = await renderIn(
      '<style>body{margin:0}.tall{height:2000px}.bar{position:fixed;' +
        'top:0;left:0;width:100px;height:20px;background:red}</style>' +
        '<div class="tall"></div><div class="bar"></div>',
    );
    await act(async () => header.pane.current!.scrollTo(300));
    const rects = (
      header.el as unknown as { viewportFixedRects(): FixedRect[] | null }
    ).viewportFixedRects();
    assert.deepStrictEqual(
      rects,
      [{ x: 0, y: 0, width: 100, height: 20 }],
      'the header, where the viewport is',
    );
    // and a point there is the header's, as it was drawn there
    const under = header.el.elementAtPoint(50, 10);
    assert.strictEqual(
      under?.attribs?.class,
      'bar',
      'the pointer finds the header where it is drawn',
    );
    await header.result.unmount();
    const background = await renderIn(
      '<style>body{margin:0;height:2000px;background:url(p.png) fixed}' +
        '</style><body><p>text</p></body>',
    );
    const whole = (
      background.el as unknown as { viewportFixedRects(): FixedRect[] | null }
    ).viewportFixedRects();
    assert.deepStrictEqual(
      whole,
      [{ x: 0, y: 0, width: 400, height: 200 }],
      `a fixed background: the whole viewport: ${JSON.stringify(whole)}`,
    );
    await background.result.unmount();
    const plain = await renderIn('<p>nothing fixed</p>');
    assert.strictEqual(
      (
        plain.el as unknown as { viewportFixedRects(): FixedRect[] | null }
      ).viewportFixedRects(),
      null,
      'and nothing where nothing is fixed',
    );
    await plain.result.unmount();
    // A fixed box that draws nothing is no rect the copy could drag: GitHub's
    // page-load bar across the top, at `opacity: 0`, met a contents list
    // stuck at `top: 0`, core merged the two into the box around both, and
    // every scroll repainted the window. One hidden with something visible
    // in it still draws that.
    const unseen = await renderIn(
      '<style>body{margin:0}.tall{height:2000px}.f{position:fixed;left:0;' +
        'width:100px;height:20px;background:red}</style>' +
        '<div class="tall"></div>' +
        '<div class="f" style="top:0;opacity:0"></div>' +
        '<div class="f" style="top:40px;visibility:hidden"></div>' +
        '<div class="f" style="top:80px;visibility:hidden">' +
        '<span style="visibility:visible">shown</span></div>',
    );
    await act(async () => unseen.pane.current!.scrollTo(300));
    const shown = (
      unseen.el as unknown as { viewportFixedRects(): FixedRect[] | null }
    ).viewportFixedRects();
    assert.deepStrictEqual(
      shown?.map((rect) => rect.y),
      [80],
      `only the box with something visible in it: ${JSON.stringify(shown)}`,
    );
  },
);

/** A page whose sticky boxes the viewport keeps: a header held at the
 *  top, a title in each of two sections held below it, and a footer held
 *  at the bottom. */
const STICKY =
  '<style>body{margin:0}#head{position:sticky;top:0;height:20px;' +
  'background:#0000ff}section{height:300px}.t{position:sticky;top:30px;' +
  'height:20px;background:#ff0000}#foot{position:sticky;bottom:0;' +
  'height:20px;background:#00ff00}</style><div id="head"></div>' +
  '<section><div class="t" id="t1"></div></section>' +
  '<section><div class="t" id="t2"></div></section>' +
  '<div style="height:600px"></div><div id="foot"></div>';

/** A span the viewport holds, whose text and background are drawn on its
 *  paragraph's lines, off the line they are on. */
const STICKY_SPAN =
  '<style>body{margin:0;font:16px/20px sans-serif}p{margin:0;height:380px}' +
  '#s{position:sticky;top:30px;background:#ff0000;padding:0 4px}</style>' +
  '<p style="height:60px">word</p><p>word <span id="s">held, then let go' +
  '</span> word</p><p>word</p>';

/** Sticky boxes the viewport holds a level down, one casting a shadow past
 *  itself, and one in a flex row its section lets go of half way down:
 *  what a pane's scroll moves, and the boxes around them grown to hold
 *  them (`boundsAfterMove`). */
const STICKY_DEEP =
  '<style>body{margin:0}.page{padding:0 0 40px}#head{position:sticky;' +
  'top:0;height:20px;background:#0000ff;box-shadow:0 6px 0 #000000}' +
  '.row{display:flex;height:400px;margin:10px 0;background:#eeeeee}' +
  '.side{position:sticky;top:30px;width:60px;height:40px;' +
  'background:#ff00ff;align-self:flex-start}.main{flex:1}' +
  '.main div{height:30px;margin:10px;background:#00aaaa}' +
  '.pin{position:sticky;top:30px;height:10px;width:30px;' +
  'margin-left:200px;background:#ff8800}.item{height:10px;margin:2px 0;' +
  'width:100px;background:#88cc88}</style>' +
  '<div class="page"><div id="head"></div>' +
  '<div class="row"><div class="side"></div><div class="main">' +
  '<div></div><div></div><div></div><div></div><div></div></div></div>' +
  '<div class="row"><div class="main"><div></div><div></div></div>' +
  '<div class="side"></div></div>' +
  // one among more children than a box indexes by where they are
  // (`PAINT_INDEX_MIN`), whose parent's index it moves in
  '<div class="list"><div class="pin"></div>' +
  '<div class="item"></div>'.repeat(80) +
  '</div><div style="height:300px"></div></div>';

/** The pane around a document: what scrolls it. */
function paneOf(node: HtmlViewNode): { scrollTo(y: number): void } {
  type Up = { parent: Up | null; props?: { style?: { overflow?: string } } };
  let at = (node as unknown as Up).parent;
  while (at && at.props?.style?.overflow !== 'scroll') at = at.parent;
  assert.ok(at, 'a pane');
  return at as unknown as { scrollTo(y: number): void };
}

test("a point is found where the pane's new scroll has it when the element is asked before a pass has placed it there", async () => {
  // A paint or a blit's question (`viewportFixedRects`) can come between a
  // `scrollTo` and the pass that moves the element for it: on macOS, in a
  // `<Frame>` pane, after the pane is handed the scroll origin of an `rtl`
  // page. Noted then, the pane's new offsets went beside the element's old
  // corner, and until the next pass the viewport read as the edge the pane
  // had left: a box anchored across the scroll was laid out there and took
  // a fallback (WPT's anchor-scroll-position-try-005 and -008)
  const { el } = await renderScrolled(
    '<style>body{margin:0}</style><div id="above" style="height:500px"></div>' +
      '<div id="b" style="height:20px"></div>' +
      '<div style="height:2000px"></div>',
    200,
  );
  const fixedRects = () =>
    (el as unknown as { viewportFixedRects(): unknown }).viewportFixedRects();
  const under = () => el.elementAtPoint(10, 210)?.attribs?.id;
  fixedRects();
  assert.strictEqual(under(), 'above');
  paneOf(el).scrollTo(300);
  fixedRects();
  assert.strictEqual(under(), 'b', 'before the pass');
  await act();
  assert.strictEqual(under(), 'b', 'and after it');
});

test('a sticky box the viewport keeps holds to it as the pane scrolls the document, until its containing block takes it away, as browsers place it', async () => {
  // Placed once by the layout, as though the document were at its top, and
  // never again, since the pane's scroll lays nothing out: github.blog's
  // contents list, `top: 80px` beside its article, scrolled away with the
  // article where a browser holds it under the page's header
  const { el } = await renderScrolled(STICKY, 200);
  const pane = paneOf(el);
  const tops = () =>
    ['head', 't1', 't2', 'foot'].map(
      (id) => el.elementRect(findById(el.document, id)!)!.y,
    );
  // Chrome 154, Firefox and WebKit alike: the header at the top all the
  // way, each title 30px down until its section leaves, the footer at the
  // bottom until it is where the flow has it
  const browsers: [number, number[]][] = [
    [0, [0, 30, 320, 180]],
    [100, [100, 130, 320, 280]],
    [290, [290, 300, 320, 470]],
    [450, [450, 300, 480, 630]],
    [1040, [1040, 300, 600, 1220]],
  ];
  for (const [y, want] of browsers) {
    await act(async () => pane.scrollTo(y));
    assert.deepStrictEqual(tops(), want, `scrolled to ${y}`);
  }
  // and a point is the box held there, not what scrolled under it
  await act(async () => pane.scrollTo(450));
  assert.strictEqual(el.elementAtPoint(50, 10)?.attribs.id, 'head');
  assert.strictEqual(el.elementAtPoint(50, 40)?.attribs.id, 't2');
  assert.strictEqual(el.elementAtPoint(50, 190)?.attribs.id, 'foot');
});

test('what draws nothing inside a sticky box or a fixed one is no part of what the pane repaints as it scrolls', async () => {
  // Docusaurus: the navbar is stuck at the top, and holds its menu's
  // backdrop, fixed over the whole viewport and hidden until the menu
  // opens. The navbar's ink was the viewport, which the pane repainted at
  // every frame of a scroll, where a blit would have done. A fixed box
  // holding a hidden panel the size of the viewport is the same thing.
  const { el } = await renderScrolled(
    '<style>body{margin:0}nav{position:sticky;top:0;height:30px;' +
      'background:#00f}.backdrop{position:fixed;inset:0;opacity:0;' +
      'visibility:hidden;background:#000}#tab{position:fixed;right:0;' +
      'bottom:0;width:40px;height:20px;background:#f00}' +
      '.panel{position:fixed;inset:0;visibility:hidden;background:#000}' +
      '</style><nav><div class="backdrop"></div></nav>' +
      '<div id="tab"><div class="panel"></div></div>' +
      '<div style="height:2000px"></div>',
    200,
  );
  await act(async () => paneOf(el).scrollTo(300));
  const rects = (
    el as unknown as { viewportFixedRects(): FixedRect[] | null }
  ).viewportFixedRects();
  assert.ok(rects?.length, 'something is pinned');
  for (const rect of rects) {
    assert.ok(
      rect.height <= 30 && rect.width <= 400,
      `the navbar and the tab, not the viewport: ${JSON.stringify(rects)}`,
    );
  }
  assert.ok(
    rects.some((rect) => rect.width === 40 && rect.height === 20),
    `the tab is pinned: ${JSON.stringify(rects)}`,
  );
});

test('a sticky box whose ink a 3D transform throws past the viewport is pinned only where the viewport shows it', async () => {
  // chrome.dev's hero is stuck at the top and turns decorations out of the
  // plane; their ink reached past the pane, and every scroll of it was a
  // repaint of the window
  const { el } = await renderScrolled(
    '<style>body{margin:0}#hero{position:sticky;top:0;height:180px;' +
      'background:#00f;perspective:400px}' +
      '#tilt{width:80px;height:80px;background:#f00;' +
      'transform:rotateY(50deg) translateZ(80px)}' +
      '</style><div id="hero"><div id="tilt"></div></div>' +
      '<div style="height:2000px"></div>',
    200,
  );
  await act(async () => paneOf(el).scrollTo(40));
  const rects = (
    el as unknown as { viewportFixedRects(): FixedRect[] | null }
  ).viewportFixedRects();
  assert.ok(rects?.length, 'the hero is pinned');
  const pane = (
    paneOf(el) as unknown as { contentBox(): FixedRect }
  ).contentBox();
  for (const rect of rects) {
    assert.ok(
      rect.x >= pane.x &&
        rect.y >= pane.y &&
        rect.x + rect.width <= pane.x + pane.width + 1 &&
        rect.y + rect.height <= pane.y + pane.height + 1,
      `pinned inside the viewport: ${JSON.stringify({ rects, pane })}`,
    );
  }
});

test('a sticky box keeps inside its containing block by its own margins, not by those its children take through its edges', async () => {
  // github.blog's contents list ends on an item whose 64px bottom margin
  // collapses through the list's foot: held by that margin, it stopped
  // 64px above the end of its sidebar, where Chrome takes it to the end
  const { el } = await renderScrolled(
    '<style>body{margin:0}#cb{height:1000px}#s{position:sticky;top:0}' +
      '#s p{margin:20px 0 50px;height:20px}#u{position:sticky;bottom:0}' +
      '#u p{margin:40px 0 0;height:20px}</style><div id="cb">' +
      '<div style="height:300px"></div><div id="s"><p></p></div>' +
      '<div style="height:300px"></div><div id="u"><p></p></div></div>' +
      '<div style="height:1000px"></div>',
    200,
  );
  const pane = paneOf(el);
  const tops = () =>
    ['s', 'u'].map((id) => el.elementRect(findById(el.document, id)!)!.y);
  // Chrome 154, Firefox and WebKit alike
  const browsers: [number, number[]][] = [
    [0, [320, 180]],
    [990, [980, 730]],
    [1500, [980, 730]],
  ];
  for (const [y, want] of browsers) {
    await act(async () => pane.scrollTo(y));
    assert.deepStrictEqual(tops(), want, `scrolled to ${y}`);
  }
});

test("a sticky element's text is no sticky box: a scroll of the pane places the element, and grows no ink around it", async () => {
  // A text box carries its element's style, and is no box of its own: its
  // rect is never laid out. Taken for a sticky box, the section's text was
  // held 12px down the viewport from wherever its rect had drifted to, the
  // top of the document, and the ink of the section and of every box
  // around it grown to reach it there
  const { el } = await renderScrolled(
    '<style>body{margin:0}p{margin:0;height:300px}' +
      '#s{position:sticky;top:12px;height:20px}</style>' +
      '<p>above</p><section id="s">stuck</section>' +
      '<div style="height:600px"></div>',
    200,
  );
  const pane = paneOf(el);
  for (const y of [0, 100, 400]) {
    await act(async () => pane.scrollTo(y));
    const box = boxOf(el, 's') as unknown as {
      y: number;
      height: number;
      boundsY: number;
      boundsHeight: number;
    };
    assert.strictEqual(box.y, Math.max(300, y + 12), `scrolled to ${y}`);
    assert.deepStrictEqual(
      [box.boundsY, box.boundsHeight],
      [box.y, box.height],
      `its ink is its box, scrolled to ${y}`,
    );
  }
});

metric(
  'a sticky inline box the viewport keeps holds to it as the pane scrolls, a point on it is it, and the pane is told where',
  async () => {
    const { el } = await renderScrolled(
      '<style>body{margin:0;font:16px/20px sans-serif}p{margin:0}' +
        '#cb{height:300px}#s{position:sticky;top:12px;background:#ff0000}' +
        '</style><div style="height:100px"></div><p id="cb">word ' +
        '<span id="s">held</span></p><div style="height:900px"></div>',
      200,
    );
    const pane = paneOf(el);
    const rect = () => el.elementRect(findById(el.document, 's')!)!;
    const size = rect().height;
    const offsets = () =>
      (
        el as unknown as { viewportFixedRects(): FixedRect[] | null }
      ).viewportFixedRects();
    const flow = rect().y;
    const browsers: [number, number][] = [
      // where the flow has it
      [0, flow],
      // held 12px down the viewport
      [200, 212],
      // and gone with its containing block
      [500, 400 - size],
    ];
    for (const [y, want] of browsers) {
      await act(async () => pane.scrollTo(y));
      assert.strictEqual(rect().y, want, `scrolled to ${y}`);
      assert.strictEqual(rect().height, size, 'as tall');
    }
    await act(async () => pane.scrollTo(200));
    assert.strictEqual(el.elementAtPoint(rect().x + 5, 20)?.attribs.id, 's');
    assert.ok(
      offsets()?.some((r) => r.height >= size - 1 && r.height <= size + 1),
      `the pane is told where it is held: ${JSON.stringify(offsets())}`,
    );
    // a layout of a block that keeps it takes it off and puts it back
    await act(async () =>
      (el as unknown as { _invalidate(stale: number): void })._invalidate(1),
    );
    await act();
    assert.strictEqual(rect().y, 212, 'laid out again where it is held');
    await act(async () => pane.scrollTo(0));
    assert.strictEqual(rect().y, flow, 'and back where the flow has it');
  },
);

test('what is positioned in a box fixed to the viewport makes the document no taller', async () => {
  // CSS Overflow 3, 2.2: a box fixed to the viewport is no part of what the
  // viewport scrolls, and nor is what it holds. journals.sagepub.com keeps
  // an off-canvas panel fixed a window tall, its tabs positioned down it
  // some 4,000px, and the article ran on into a page of blank under it
  const panel = (inside: string): string =>
    page(
      'body{margin:0}' +
        '.panel{position:fixed;top:0;right:0;width:200px;height:100%;' +
        'transform:translateX(100%)}',
      '<div id="article" style="height:500px"></div>' +
        `<div class="panel">${inside}</div>`,
    );
  // its tabs a column of flex boxes, each a window tall, each headed by an
  // `sr-only` heading at its static position
  const tab =
    '<div style="display:flex;flex-direction:column;height:900px">' +
    '<h3 style="position:absolute;width:1px;height:1px;overflow:hidden;' +
    'clip:rect(0,0,0,0);margin:0">Tab</h3><div style="flex:1"></div></div>';
  const { el } = await renderScrolled(
    panel(
      `<div style="display:flex;flex-direction:column">${tab.repeat(4)}</div>`,
    ),
    300,
  );
  assert.strictEqual(el.abs.height, 500, 'the article alone');
});

test('a box fixed to the viewport stays where the viewport has it, whatever a sticky or a relative box around it is moved by', async () => {
  // docs.github.com's search dialog is fixed under the header, inside a
  // header stuck to the top: moved with the header as it stuck and then
  // to the viewport as well, it went down the window as the page went up
  const { el } = await renderScrolled(
    '<style>body{margin:0}div{box-sizing:border-box}' +
      '.k{width:20px;height:20px}</style><div style="height:100px"></div>' +
      '<div style="position:relative;top:50px;left:30px;height:40px">' +
      '<div id="a" class="k" style="position:fixed;top:10px"></div>' +
      '<div id="b" class="k" style="position:fixed;left:10px"></div>' +
      '<div id="c" class="k" style="position:fixed;top:10px;left:10px">' +
      '</div></div><div style="height:100px"></div>' +
      '<div id="s" style="position:sticky;top:300px;height:40px;' +
      'margin-left:60px">' +
      '<div id="d" class="k" style="position:fixed;top:300px;left:300px">' +
      '</div><div id="e" class="k" style="position:fixed"></div>' +
      '<div id="f" class="k" style="position:absolute"></div></div>' +
      '<div style="height:3000px"></div>',
    400,
  );
  const pane = paneOf(el);
  const at = () =>
    Object.fromEntries(
      ['a', 'b', 'c', 'd', 'e', 'f', 's'].map((id) => {
        const rect = el.elementRect(findById(el.document, id)!)!;
        return [id, [rect.x, rect.y]];
      }),
    );
  // Chrome 154, in the document's coordinates: a fixed box takes a
  // relative box's offset on an axis it has no inset on, where its static
  // position is, and a sticky box's on none; an absolute box is the sticky
  // box's and goes with it
  const chrome = (y: number, s: number) => ({
    a: [30, 10 + y],
    b: [10, 150 + y],
    c: [10, 10 + y],
    d: [300, 300 + y],
    e: [60, 240 + y],
    f: [60, s],
    s: [60, s],
  });
  for (const [y, s] of [
    [0, 300],
    [100, 400],
    [500, 800],
  ]) {
    await act(async () => pane.scrollTo(y));
    assert.deepStrictEqual(at(), chrome(y, s), `scrolled to ${y}`);
  }
});

for (const [measured, source, every] of [
  [false, STICKY, false],
  [true, STICKY, false],
  [false, STICKY_DEEP, true],
  [false, STICKY_SPAN, false],
] as const) {
  metric(
    `a pane scrolled a step at a time draws the sticky boxes the viewport holds where a repaint of all of it does${measured ? ', measured between each scroll and its pass' : ''}${every ? ', a level down and casting a shadow' : ''}${source === STICKY_SPAN ? ', a span among them' : ''}`,
    async () => {
      // A step of a pane's scroll copies what it shows and paints the strip
      // it exposed, and the copy drags a held box with the text. The document
      // tells the pane where each was drawn held and where it is held now
      // (`viewportFixedRects`), and the pane repaints both: without them, the
      // title caught on the way down left a copy of itself every step. And
      // measured between a scroll and its pass, as a page does after its own
      // `scrollTo` and core does on a move, which places them for the scroll
      // before the pass that draws it (`_followViewport`)
      const W = 400;
      const H = 200;
      const mount = async () => {
        const pane = React.createRef<
          DrawnNode & { scrollTo(y: number): void }
        >();
        const result = await renderX11(
          h(
            'box',
            { ref: pane, style: { width: W, height: H, overflow: 'scroll' } },
            h(Html, { source, partial: false, 'data-testname': 'doc' }),
          ),
          { width: W, height: H, fonts: FONTS! },
        );
        await act();
        const doc = screen.getByTestName('doc') as unknown as {
          children: HtmlViewNode[];
        };
        return { result, pane: pane.current!, el: doc.children[0] };
      };
      // left of the bar, whose thumb fades on a clock of its own
      const region = { x: 0, y: 0, width: W - 20, height: H };
      const stepped = await mount();
      // down to the step that catches the second title, which was where the
      // flow had it the step before; on, past where it is let go; and back
      // up past where it is caught again
      const path = [
        ...Array.from({ length: 30 }, (_, i) => 10 + i * 10),
        ...Array.from({ length: 30 }, (_, i) => 310 + i * 10),
        ...Array.from({ length: 15 }, (_, i) => 590 - i * 10),
        // and through the list, and back up a little
        ...(every
          ? [
              ...Array.from({ length: 100 }, (_, i) => 460 + i * 10),
              ...Array.from({ length: 20 }, (_, i) => 1450 - i * 10),
            ]
          : []),
      ];
      const stops = new Map<number, Uint8ClampedArray>();
      for (const [i, y] of path.entries()) {
        await act(async () => {
          stepped.pane.scrollTo(y);
          if (!measured) return;
          stepped.el.elementAtPoint(50, 10);
          stepped.el.cursorAt(50, 10);
        });
        if (y === 300 || i === path.length - 1 || (every && i % 7 === 0)) {
          stops.set(y, await pixelsIn(stepped.result.ctx, region));
        }
      }
      await stepped.result.unmount();
      for (const [y, after] of stops) {
        const whole = await mount();
        await act(async () => whole.pane.scrollTo(y));
        const want = await pixelsIn(whole.result.ctx, region);
        await whole.result.unmount();
        let wrong = 0;
        let first = -1;
        for (let i = 0; i < want.length; i += 4) {
          if (
            after[i] !== want[i] ||
            after[i + 1] !== want[i + 1] ||
            after[i + 2] !== want[i + 2]
          ) {
            wrong += 1;
            if (first < 0) first = i / 4;
          }
        }
        assert.strictEqual(
          wrong,
          0,
          `at ${y}: ${wrong} pixels off, the first at ` +
            `${first % region.width},${Math.floor(first / region.width)}`,
        );
      }
    },
  );
}

test('a box placed against the initial containing block follows the viewport', async () => {
  // nothing positioned around it: `bottom: 0` is the viewport's bottom
  const { el, resize } = await renderScrolled(
    '<body style="margin:0"><div id="pin" style="position:absolute;' +
      'bottom:0;width:10px;height:10px"></div></body>',
    300,
  );
  assert.strictEqual(boxOf(el, 'pin').y, 290);
  await resize(400);
  assert.strictEqual(boxOf(el, 'pin').y, 390);
});

test('a vh a change brings in follows the viewport from there, where it comes to the length it replaced', async () => {
  const { el, resize } = await renderScrolled(
    '<body style="margin:0"><div id="a" style="height:40px"></div></body>',
    300,
  );
  // no layout reads this one, so nothing is styled again for it
  await resize(200);
  const box = findById(el.document, 'a')!;
  const set = (style: string) => {
    const was = box.attribs.style;
    box.attribs.style = style;
    el.touchDocument([
      {
        type: 'attributes',
        target: box,
        attributeName: 'style',
        oldValue: was,
      },
    ]);
  };
  set('height:200px');
  assert.strictEqual(boxOf(el, 'a').height, 200);
  set('height:100vh');
  assert.strictEqual(boxOf(el, 'a').height, 200);
  await resize(300);
  assert.strictEqual(boxOf(el, 'a').height, 300);
});

test('a document that reads no viewport height is not laid out for one', async () => {
  // The layout says whether it read the height (a `vh`, the root's
  // percentage, the initial containing block's bottom), and a document that
  // read none of them — most — is left alone when the window only grows
  // taller: a page a hundred screens long is not laid out again per frame
  // of a vertical resize for nothing.
  const { el, resize } = await renderScrolled(
    '<body style="margin:0"><div id="a" style="height:40px"></div></body>',
    300,
  );
  const under = () =>
    (el as unknown as { _laidOutUnder: number })._laidOutUnder;
  const before = under();
  await resize(500);
  assert.strictEqual(under(), before, 'not laid out again');
  assert.strictEqual(boxOf(el, 'a').height, 40);
  assert.strictEqual(el.abs.height, 40);
});

test("a custom highlight's style reads the viewport's height as it comes to be, where no layout does", async () => {
  // WPT's custom-highlight-dynamic-container-metrics-001: an `<iframe>`
  // made wider and taller, its document reading neither in a layout. The
  // width comes to the cascade with the layout at it, and the height, which
  // a pass after decides, did not: a highlight's `2cqh` is worked out as it
  // is painted, and its underline came out as thick as before. Here the
  // first layout is before the pane has its height, and nothing after it
  // lays the document out
  const { el } = await renderScrolled(
    '<style>body{margin:0}::highlight(h){text-decoration-line:underline;' +
      'text-decoration-thickness:2cqh}</style><div id="t">Text</div>',
    300,
  );
  const text = findById(el.document, 't')!.children[0];
  await act(() =>
    el.setHighlights([
      {
        name: 'h',
        priority: 0,
        ranges: [{ sc: text, so: 0, ec: text, eo: 4 }],
      },
    ]),
  );
  const cascade = (el as unknown as { _cascade: { viewportHeight: number } })
    ._cascade;
  assert.strictEqual(cascade.viewportHeight, 300 * el.scale);
});

test('a vw length follows the width of the viewport', async () => {
  // A `vw` is a number by the time the computed style holds it, so a resize
  // that crossed no `@media` breakpoint — the one kind that restyled —
  // left it at the width the page loaded at.
  const { el, resize } = await renderScrolled(
    '<body style="margin:0"><div id="half" style="width:50vw;' +
      'height:10px"></div></body>',
    300,
    400,
  );
  assert.strictEqual(boxOf(el, 'half').width, 200);
  await resize(300, 600);
  assert.strictEqual(boxOf(el, 'half').width, 300);
});

test('a vw only a sheet mentions leaves a resize to the layout', async () => {
  // Wikipedia's skin has a `75vw` under a class its pages are not served
  // with. Noted from the sheet, it made every pixel of a resize style the
  // whole article again and build its boxes again; a style holds none, so
  // a resize is a layout
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}.absent{width:75vw}</style>' +
      '<div id="a" style="height:10px"></div>',
    300,
    400,
  );
  const tree = treeOf(el);
  assert.strictEqual(boxOf(el, 'a').width, 400);
  await resize(300, 600);
  assert.strictEqual(boxOf(el, 'a').width, 600, 'laid out at the new width');
  assert.ok(treeOf(el) === tree, 'no box built again');
});

test('a vw on what nothing draws is restyled in place on a resize, and the boxes are kept', async () => {
  // Node's API pages hold a hidden version picker, `max-width: 75vw`, and
  // every step of a drag built the whole document's boxes for it: 80 builds
  // in a drag of 80 steps on macOS, at some 200 ms each
  const items = Array.from({ length: 30 }, (_, i) => `<li>v${i}</li>`).join('');
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}.picker{display:none;max-width:75vw;' +
      'min-width:min(300px,75vw)}#a{height:10px}#b{width:50vw;height:10px}' +
      `</style><div id="a"><div id="pick" class="picker"><ul>${items}</ul></div></div>`,
    300,
    400,
  );
  const tree = treeOf(el);
  const pick = findById(el.document, 'pick')!;
  assert.strictEqual(el.computedStyle(pick)?.['max-width'], '300px');
  await resize(300, 600);
  assert.ok(treeOf(el) === tree, 'the boxes were built again');
  assert.strictEqual(el.computedStyle(pick)?.['max-width'], '450px');
  assert.strictEqual(boxOf(el, 'a').width, 600, 'laid out at the new width');
});

test('a vw on what is drawn still builds what it sizes', async () => {
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}.picker{display:none;max-width:75vw}' +
      '#b{width:50vw;height:10px}</style><div class="picker"></div><div id="b"></div>',
    300,
    400,
  );
  assert.strictEqual(boxOf(el, 'b').width, 200);
  await resize(300, 600);
  assert.strictEqual(boxOf(el, 'b').width, 300);
});

test('a vw length a block is laid out at is taken in place at a new width, and lays out as a build of the document does, box for box', async () => {
  // MDN's, Python's, Next.js's and the Guardian's builds at every step of a
  // drag were each a length in `vw` on a block: a `max-width`, a `width`, a
  // `right`. Taken in place, the boxes keep what they measured, so what the
  // lengths changed is measured again: here a flex item's max-content, of a
  // padding and a child in `vw`
  const source =
    '<style>body{margin:0}#m{max-width:80vw;margin:0 auto;padding:0 2vw}' +
    '#row{display:flex;gap:1vw}#i1{padding:0 5vw;flex:none}' +
    '#c{width:20vw;height:10px}#m{position:relative}' +
    '#abs{position:absolute;top:0;right:calc(100% - 50vw);width:10px;' +
    'height:10px}p{margin:0 0 4px}</style><div id="m"><p id="p1">The quick ' +
    'brown fox jumps over the lazy dog, and over the lazy dog again.</p>' +
    '<div id="row"><div id="i1"><div id="c"></div></div><div id="i2">a ' +
    'second item</div></div><div id="abs"></div></div>';
  const { el, resize } = await renderScrolled(source, 300, 400);
  const ids = ['m', 'p1', 'row', 'i1', 'c', 'i2', 'abs'];
  const laid = () =>
    ids.map((id) => {
      const b = boxOf(el, id);
      return [id, b.x, b.y, b.width, b.height];
    });
  assert.strictEqual(boxOf(el, 'i1').width, 120, '20vw and two 5vw');
  const tree = treeOf(el);
  await resize(300, 360);
  assert.ok(treeOf(el) === tree, 'the boxes were built again');
  assert.strictEqual(boxOf(el, 'i1').width, 108, 'measured again');
  const inPlace = laid();
  // and the document styled and built again whole, at the same width
  (el as unknown as { _invalidate(stale: number): void })._invalidate(3);
  el.layoutNow();
  assert.ok(treeOf(el) !== tree);
  assert.deepStrictEqual(inPlace, laid());
});

test('a length and a transform in vw are taken together in place at a new width, and lay out as a build does', async () => {
  // Apple's gallery draws a slide's `::after` `width` in `vw`, turned by a
  // `translate` in `vw`: neither a change of lengths alone nor of ink
  // alone, and every step of a drag built the boxes for it
  const source =
    '<style>body{margin:0}#b{width:10vw;height:10px;' +
    'transform:translateX(5vw)}#p{height:30px;position:relative}' +
    '#p::after{content:"";display:block;width:20vw;height:10px;' +
    'transform:translateX(5vw);background:#123456}#t{font-size:calc(10px + ' +
    '1vw);color:#000}</style><div id="b"></div><div id="p"></div>' +
    '<div id="t">some text</div>';
  const { el, resize } = await renderScrolled(source, 300, 400);
  const laid = () => {
    const b = boxOf(el, 'b');
    const p = boxOf(el, 'p');
    const after = p.children.find(
      (c) => (c as unknown as { pseudo?: string }).pseudo === 'after',
    );
    return [b.x, b.width, after?.x, after?.width, boxOf(el, 't').height];
  };
  assert.deepStrictEqual(laid().slice(0, 4), [20, 40, 20, 80]);
  const tree = treeOf(el);
  await resize(300, 600);
  assert.ok(treeOf(el) === tree, 'the boxes were built again');
  assert.deepStrictEqual(laid().slice(0, 4), [30, 60, 30, 120]);
  const inPlace = laid();
  (el as unknown as { _invalidate(stale: number): void })._invalidate(3);
  el.layoutNow();
  assert.ok(treeOf(el) !== tree);
  assert.deepStrictEqual(inPlace, laid());
});

test('a width and a transform a script changes together are taken in place, and the old place repainted', async () => {
  // Apple's scroll handlers write both on the pill that follows the page
  const { el } = await renderScrolled(
    '<style>body{margin:0}#c{height:40px}#b{width:30px;height:10px;' +
      'background:#123456;transform:translateX(10px)}</style>' +
      '<div id="c"><div id="b"></div></div><div id="d">after</div>',
    300,
    400,
  );
  const tree = treeOf(el);
  const b = findById(el.document, 'b')!;
  b.attribs.style = 'width:50px;transform:translateX(20px)';
  await act(async () =>
    el.touchDocument([
      { type: 'attributes', target: b, attributeName: 'style', oldValue: null },
    ]),
  );
  el.layoutNow();
  assert.ok(treeOf(el) === tree, 'the boxes were built again');
  assert.strictEqual(boxOf(el, 'b').width, 50);
  assert.strictEqual(boxOf(el, 'b').x, 20);
  const inPlace = await fillsOf(el);
  (el as unknown as { _invalidate(stale: number): void })._invalidate(3);
  el.layoutNow();
  assert.deepStrictEqual(inPlace, await fillsOf(el));
});

test('vw lengths taken in place at a new width lay out as a build does, over generated documents', async () => {
  // what a box's layouts keep of its sizes for its life, of every kind of
  // box a length in `vw` can be on — a float's preferred width, a flex
  // item's max-content, a grid item's — has to be forgotten where it moves
  // (`forgetSizes`): each document is resized, and laid out again as a
  // build of all of it at the same width lays it out
  const random = mulberry32(7);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)];
  const words = ['lorem', 'ipsum', 'dolor', 'sit', 'amet', 'consectetur'];
  let ids = 0;
  const length = () => pick(['0', `${1 + Math.floor(random() * 8)}vw`, '4px']);
  const box = (depth: number): string => {
    const id = `e${ids++}`;
    const display = pick(['block', 'flex', 'flex-col', 'grid', 'float', 'abs']);
    const css = [
      `padding:${length()} ${length()}`,
      `margin:${length()} ${pick(['0', 'auto', `${Math.floor(random() * 6)}vw`])}`,
    ];
    if (random() < 0.5) css.push(`width:${pick(['30vw', '45%', 'auto'])}`);
    if (random() < 0.4) css.push(`max-width:${pick(['60vw', '80%'])}`);
    if (display === 'flex') css.push('display:flex', `gap:${length()}`);
    if (display === 'flex-col') {
      css.push('display:flex;flex-direction:column', `gap:${length()}`);
    }
    if (display === 'grid') {
      css.push(
        'display:grid;grid-template-columns:1fr auto',
        `gap:${length()}`,
      );
    }
    if (display === 'float') css.push('float:left');
    if (display === 'abs') {
      css.push('position:absolute', `left:${length()}`, `top:${length()}`);
    }
    const text = Array.from({ length: 1 + Math.floor(random() * 6) }, () =>
      pick(words),
    ).join(' ');
    const kids =
      depth < 3
        ? Array.from({ length: Math.floor(random() * 3) }, () => box(depth + 1))
        : [];
    return `<div id="${id}" style="${css.join(';')}">${text}${kids.join('')}</div>`;
  };
  let inPlace = 0;
  for (let doc = 0; doc < 30; doc += 1) {
    ids = 0;
    const source =
      '<style>body{margin:0}</style><div style="position:relative">' +
      box(0) +
      box(0) +
      '</div>';
    const { el, resize } = await renderScrolled(source, 300, 400);
    const tree = treeOf(el);
    await resize(300, 352);
    if (treeOf(el) === tree) inPlace += 1;
    const laid = () =>
      Array.from({ length: ids }, (_, i) => {
        const b = boxOf(el, `e${i}`);
        return b ? [i, b.x, b.y, b.width, b.height] : [i];
      });
    const resized = laid();
    (el as unknown as { _invalidate(stale: number): void })._invalidate(3);
    el.layoutNow();
    // a kept box comes to its place by being moved, a few bits off where
    // laid out there it comes to: as `layoutShape` compares places
    const whole = laid();
    assert.ok(
      resized.every(
        (box, i) =>
          box.length === whole[i].length &&
          box.every((v, j) => Math.abs(v - whole[i][j]) < 1e-6),
      ),
      `document ${doc}: ${source}\n${JSON.stringify(resized)}\n${JSON.stringify(whole)}`,
    );
    await cleanup();
  }
  assert.ok(inPlace >= 10, `${inPlace} of 30 restyled in place`);
});

test('a new width lays out what it reaches: a column as wide as it was stays as it was laid out', async () => {
  // a viewport's width is no input of a box in a flow: a mail page's strip
  // of 2,499 senders and its rows, at the widths they had, were laid out
  // again at every step of a window's edge
  const rows = Array.from(
    { length: 60 },
    (_, i) => `<div class="row" id="r${i}"><b>row</b> ${i}</div>`,
  ).join('');
  const source =
    '<style>body{margin:0}</style>' +
    '<div style="display:flex"><div id="pane" style="flex:1">the rest</div>' +
    `<div id="side" style="flex:none;width:120px">${rows}</div></div>`;
  const { el, resize } = await renderScrolled(source, 300, 400);
  const row = boxOf(el, 'r30');
  const y = row.y;
  const made = boxLayoutsMade();
  await resize(300, 380);
  const laid = boxLayoutsMade() - made;
  assert.ok(boxOf(el, 'pane').width < 280, 'the pane took the new width');
  assert.ok(laid < 30, `${laid} boxes laid out, of a column of 60 rows`);
  assert.strictEqual(boxOf(el, 'r30'), row, 'the boxes are the same boxes');
  assert.strictEqual(boxOf(el, 'r30').y, y);
  assert.strictEqual(
    boxOf(el, 'r30').x,
    boxOf(el, 'side').x,
    'and moved with the column',
  );
});

test('a block a flex box around it asks about at one width is laid out once at it', async () => {
  // a flex box lays out what it holds at each size it asks about, one
  // inside another: a mail page's list of messages was laid out ten times
  // a layout at the width it had
  const rows = Array.from(
    { length: 20 },
    (_, i) => `<div class="row" id="r${i}"><b>row</b> ${i}</div>`,
  ).join('');
  const scroller = `<div style="overflow:auto;height:100%"><div>${rows}</div></div>`;
  const source =
    '<style>body{margin:0}</style>' +
    '<div style="display:flex;height:280px">' +
    '<aside style="width:50px;flex:none">x</aside>' +
    '<div style="width:calc(100% - 40px);flex-grow:1;display:flex;height:100%">' +
    '<div style="flex:auto;display:flex;flex-direction:column">' +
    '<div style="flex:auto;display:flex">' +
    '<div style="flex:auto;display:flex;flex-direction:column;width:100%">' +
    `${scroller}</div></div></div></div></div>`;
  const { el, resize } = await renderScrolled(source, 300, 400);
  const made = boxLayoutsMade();
  await resize(300, 380);
  const laid = boxLayoutsMade() - made;
  assert.strictEqual(boxOf(el, 'r3').width, 330, 'the rows took the new width');
  // its 20 rows once, and the boxes around them a few times over: 54 where
  // each row was laid out twice
  assert.ok(laid < 45, `${laid} boxes laid out, of 20 rows`);
});

test('what a layout keeps is not moved by the flex boxes around it', async () => {
  // a box laid out at the origin moved what it keeps there and out again,
  // one flex box inside another: a mail page's strip of senders, in some
  // twenty of them, was walked some 60 times a step of a window's edge, to
  // land where it was. Laid out where it stands, what stays moves nothing
  const rows = Array.from(
    { length: 100 },
    (_, i) => `<div class="row" id="r${i}"><b>row</b> ${i}</div>`,
  ).join('');
  const nested = (held: string, depth: number): string =>
    depth === 0
      ? held
      : `<div style="display:flex;flex-direction:column;padding:1px">${nested(held, depth - 1)}</div>`;
  const page = (row: string) =>
    `<style>body{margin:0}</style>${nested(`<div style="display:flex">${row}</div>`, 6)}`;
  const side = `<div id="side" style="flex:none;width:120px">${rows}</div>`;
  const pane = '<div id="pane" style="flex:1">the rest</div>';

  const beside = await renderScrolled(page(side + pane), 300, 400);
  const x = boxOf(beside.el, 'r30').x;
  const moved = boxesMoved();
  await beside.resize(300, 380);
  const walked = boxesMoved() - moved;
  assert.ok(
    boxOf(beside.el, 'pane').width < 270,
    'the pane took the new width',
  );
  assert.strictEqual(boxOf(beside.el, 'r30').x, x);
  assert.ok(walked < 50, `${walked} boxes moved, of a column that stayed`);
  await cleanup();

  // and what does go elsewhere goes the once, at the box that moves it
  const after = await renderScrolled(page(pane + side), 300, 400);
  const from = boxOf(after.el, 'r30').x;
  const count = boxesMoved();
  await after.resize(300, 380);
  assert.strictEqual(boxOf(after.el, 'r30').x, from - 20);
  const once = boxesMoved() - count;
  assert.ok(once < 350, `${once} boxes moved, of 100 rows of three boxes`);
});

test('a layout that stops says where from the box it lays out, wherever a probe left that box', async (t) => {
  // a box stands where its last layout left it, and a probe of what is
  // around it leaves it anywhere: at no width a column is a word to a line,
  // and what is under it stands thousands of pixels down. A drag's layout
  // stops a viewport past what can be seen, and read from there it would
  // set aside all of what is seen
  holdClock(t, resizeClock);
  const rows = Array.from(
    { length: 60 },
    (_, i) => `<div class="row" id="r${i}">row ${i}</div>`,
  ).join('');
  const source =
    '<style>body{margin:0}</style>' +
    '<div style="display:flex;flex-direction:column"><p>a line</p>' +
    `<div id="under">${rows}</div></div>`;
  const { el, resize } = await renderScrolled(source, 200, 400);
  await resize(200, 396);
  assert.strictEqual(boxOf(el, 'r2').width, 396);
  const under = boxOf(el, 'under') as Box;
  moveTo(under, under.x, 5000);
  await resize(200, 392);
  assert.strictEqual(
    boxOf(el, 'r2').width,
    392,
    'what can be seen is laid out',
  );
});

test('fluid type in vw taken in place at a new width sets its text as a build does, over generated documents', async () => {
  // Bootstrap's headings are `calc(1.3rem + .6vw)`, and every step of a
  // drag built the boxes for them: a text's size, its lines' height and an
  // indent are taken in place (`FONT_FIELDS`) — on a block, on an inline box
  // in it that inherits the size, on a `::before` — and the layout that
  // follows sets the runs at them. Each document is resized, and held to a
  // build of all of it at the same width, box for box and line for line.
  const random = mulberry32(11);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)];
  const words = ['lorem', 'ipsum', 'dolor', 'sit', 'amet', 'consectetur'];
  let ids = 0;
  const text = () =>
    Array.from({ length: 2 + Math.floor(random() * 10) }, () =>
      pick(words),
    ).join(' ');
  const block = (depth: number): string => {
    const id = `e${ids++}`;
    const css: string[] = [];
    if (random() < 0.6) {
      css.push(
        `font-size:${pick(['calc(10px + 1vw)', 'calc(.8rem + .6vw)', '3vw', '1.1em'])}`,
      );
    }
    if (random() < 0.3)
      css.push(`line-height:${pick(['1.5em', '1.3', 'normal'])}`);
    if (random() < 0.2) css.push('text-indent:2vw');
    if (random() < 0.3) css.push(`margin:${pick(['.5em 0', '1vw 0', '0'])}`);
    const display = pick(['block', 'block', 'flex', 'inline-block']);
    if (display !== 'block') css.push(`display:${display}`);
    const cls = random() < 0.3 ? ' class="mark"' : '';
    const inline =
      random() < 0.5
        ? ` <span style="font-size:${pick(['1.2em', 'smaller', '0.9em'])}">${text()}</span> `
        : ' ';
    const kids =
      depth < 2
        ? Array.from({ length: Math.floor(random() * 3) }, () =>
            block(depth + 1),
          )
        : [];
    return `<div id="${id}"${cls} style="${css.join(';')}">${text()}${inline}${text()}${kids.join('')}</div>`;
  };
  let inPlace = 0;
  for (let doc = 0; doc < 24; doc += 1) {
    ids = 0;
    const source =
      '<style>body{margin:0}.mark::before{content:"» "}</style>' +
      block(0) +
      block(0);
    const { el, resize } = await renderScrolled(source, 300, 400);
    const tree = treeOf(el);
    await resize(300, 352);
    if (treeOf(el) === tree) inPlace += 1;
    const laid = () =>
      Array.from({ length: ids }, (_, i) => {
        const b = boxOf(el, `e${i}`);
        return [
          i,
          b.x,
          b.y,
          b.width,
          b.height,
          ...linesOf(el, `e${i}`).flatMap((l) => [l.x, l.y, l.width, l.height]),
        ];
      });
    const resized = laid();
    (el as unknown as { _invalidate(stale: number): void })._invalidate(3);
    el.layoutNow();
    // to a millionth of a pixel, as a layout's own places are compared: a
    // box is laid out where it stands, and sums come out in other last bits
    const whole = laid();
    assert.ok(
      resized.every(
        (box, i) =>
          box.length === whole[i].length &&
          box.every((v, j) => Math.abs(v - whole[i][j]) < 1e-6),
      ),
      `document ${doc}: ${source}`,
    );
    await cleanup();
  }
  assert.ok(inPlace >= 8, `${inPlace} of 24 restyled in place`);
});

test('a rem taken in place at a new width is the root font size, and not that of the last element at the top of a fragment', async () => {
  // Each top-level element of a fragment was taken for the root as it was
  // styled, and a restyle in place starts where the last build ended: the
  // last of them was what every rem measured from, here 3vw
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}</style><div id="base">text</div>' +
      '<div><div id="t" style="font-size:calc(.8rem + .6vw)">lorem</div></div>' +
      '<div style="font-size:3vw"></div>',
    300,
    400,
  );
  const px = (id: string) =>
    parseFloat(
      el.computedStyle(findById(el.document, id)!)?.['font-size'] ?? '',
    );
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;
  const initial = px('base');
  assert.ok(near(px('t'), 0.8 * initial + 2.4), `${px('t')}`);
  const tree = treeOf(el);
  await resize(300, 352);
  assert.ok(treeOf(el) === tree, 'in place');
  assert.ok(near(px('t'), 0.8 * initial + 2.112), `${px('t')}`);
});

test('a grid in a box that shrinks to fit stays as narrow as its longest word when what is beside it moves in place', async () => {
  // Chrome, Firefox and Safari set these two words on two lines at both
  // widths. The box's narrowest is a probe, in which the grid stands for what
  // it came to in the last, and a walk of it read the tracks of the last
  // layout it had, which was the probe at no limit before it: one line
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}</style><div style="position:relative">' +
      '<div style="position:absolute">' +
      '<div id="b" style="position:absolute;left:20px">' +
      '<div id="g" style="display:grid">consectetur ipsum</div>' +
      '<div style="height:1vw"></div>' +
      '</div></div></div>',
    300,
    400,
  );
  const width = boxOf(el, 'b').width;
  assert.strictEqual(linesOf(el, 'g').length, 2);
  const tree = treeOf(el);
  await resize(300, 352);
  assert.ok(treeOf(el) === tree, 'in place');
  assert.strictEqual(boxOf(el, 'b').width, width);
  assert.strictEqual(linesOf(el, 'g').length, 2);
});

test('a flex item comes to its automatic minimum of the lengths a new width gives what it holds, taken in place', async () => {
  // A flex item's minimum is added up from the last layout of what it holds
  // (`exactMinContent`), whose lines and edges were of the lengths before: at
  // 352 the item was the word and the padding of 400. Chrome, Firefox and
  // Safari have these items at the word and the padding of 352
  const words = 'sit amet ipsum dolor lorem consectetur '.repeat(12);
  for (const held of [
    '<div style="padding:0 1vw">consectetur</div>',
    '<div style="font-size:3vw">consectetur</div>',
    '<div><span style="font-size:3vw">consectetur</span></div>',
  ]) {
    const { el, resize } = await renderScrolled(
      '<style>body{margin:0}</style><div style="display:flex">' +
        `${words}<div id="item" style="width:105px">${held}</div>${words}</div>`,
      300,
      400,
    );
    const tree = treeOf(el);
    await resize(300, 352);
    assert.ok(treeOf(el) === tree, 'in place');
    const width = boxOf(el, 'item').width;
    (el as unknown as { _invalidate(stale: number): void })._invalidate(3);
    el.layoutNow();
    assert.strictEqual(width, boxOf(el, 'item').width, held);
    await cleanup();
  }
});

test('a root font size in vw moves every rem and rlh with it at a new width, under parents whose styles stay, in place', async () => {
  // Fluid type on the root, taken in place at a new width (`FONT_FIELDS`):
  // the elements that read the root's font are styled again wherever they
  // are (`Cascade.rootReaders`), where a `<body>` of a size of its own kept
  // every `rem` under it at the width the page loaded at
  const { el, resize } = await renderScrolled(
    '<!doctype html><style>html { font-size: 2vw; line-height: 1.5 }' +
      'body { margin: 0; font-size: 16px; line-height: 20px }' +
      '#r { width: 10rem; height: 1px } #l { width: 10rlh; height: 1px }' +
      '#t { font-size: 1.5rem }</style>' +
      '<div><div id="r"></div><div id="l"></div><p id="t">text</p></div>',
    300,
    400,
  );
  const laid = () => [
    boxOf(el, 'r').width,
    boxOf(el, 'l').width,
    el.computedStyle(findById(el.document, 't')!)?.['font-size'],
  ];
  assert.deepStrictEqual(laid(), [80, 120, '12px'], 'of 8px');
  const tree = treeOf(el);
  await resize(300, 800);
  assert.deepStrictEqual(laid(), [160, 240, '24px'], 'of 16px');
  assert.ok(treeOf(el) === tree, 'the boxes were built again');
  await resize(300, 400);
  assert.deepStrictEqual(laid(), [80, 120, '12px']);
});

test('a vw that comes to hold follows the width, and one that stops does not', async () => {
  // under a `@media` band: crossing into it styles the page again, which
  // finds the `vw`, and every resize in the band after it does too
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}#a{height:10px}' +
      '@media (max-width:500px){#a{width:50vw}}</style><div id="a"></div>',
    300,
    600,
  );
  assert.strictEqual(boxOf(el, 'a').width, 600);
  await resize(300, 400);
  assert.strictEqual(boxOf(el, 'a').width, 200, 'into the band');
  await resize(300, 300);
  assert.strictEqual(boxOf(el, 'a').width, 150, 'inside it');
  await resize(300, 700);
  assert.strictEqual(boxOf(el, 'a').width, 700, 'out of it');
  const tree = treeOf(el);
  await resize(300, 800);
  assert.strictEqual(boxOf(el, 'a').width, 800);
  assert.ok(treeOf(el) === tree, 'the vw out of the band is read no more');
});

test('a vw through a custom property, or on a pseudo-element, follows the width', async () => {
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}:root{--w:25vw}#a{width:var(--w);height:10px}' +
      '#b{height:10px}#b::before{content:"";display:block;width:10vw;' +
      'height:5px}</style><div id="a"></div><div id="b"></div>',
    300,
    400,
  );
  // the `::before` is the first box in its element's
  const before = () => boxOf(el, 'b').children[0];
  assert.strictEqual(boxOf(el, 'a').width, 100);
  assert.strictEqual(before()?.width, 40);
  await resize(300, 800);
  assert.strictEqual(boxOf(el, 'a').width, 200);
  assert.strictEqual(before()?.width, 80);
});

test('a ::before or an ::after whose lengths are in vw is taken in place with its element at a new width, and lays out as a build does', async () => {
  // Apple's product pages draw a stripe the window wide from a `::before`,
  // `left: calc(-50vw - -50%); width: 100vw`, and every step of a drag of
  // the window's edge built all of the page for it
  const source =
    '<style>body{margin:0}.g{position:relative;margin:0 40px;height:20px}' +
    '.g::before{content:"";position:absolute;top:0;height:4px;' +
    'left:calc(-50vw - -50%);width:100vw}' +
    '#b::after{content:"";display:block;width:10vw;height:5px}' +
    '#c::before{content:"x";font-size:4vw}</style>' +
    '<div class="g" id="g"></div><div id="b">b</div><p id="c">c</p>';
  const { el, resize } = await renderScrolled(source, 300, 400);
  const laid = () =>
    ['g', 'b', 'c'].map((id) => {
      const box = boxOf(el, id);
      return [
        id,
        box.x,
        box.y,
        box.width,
        box.height,
        ...box.children.map((k) => [k.pseudo ?? '', k.x, k.width, k.height]),
      ];
    });
  const tree = treeOf(el);
  await resize(300, 360);
  assert.ok(treeOf(el) === tree, 'the boxes were built again');
  const stripe = boxOf(el, 'g').children[0];
  assert.strictEqual(stripe.pseudo, 'before');
  assert.strictEqual(stripe.width, 360, 'the stripe is the window wide');
  assert.strictEqual(stripe.x, 0, 'from its edge');
  const inPlace = laid();
  (el as unknown as { _invalidate(stale: number): void })._invalidate(3);
  el.layoutNow();
  assert.ok(treeOf(el) !== tree);
  assert.deepStrictEqual(inPlace, laid());
});

test('a resize styles again the elements that hold a vw, and what inherits from them, and keeps the rest', async () => {
  // Every page of python.org's documentation, GitHub and Bootstrap sets a
  // `vw` or a `vh` on a few elements, and each pixel of a drag styled every
  // element again: 46% of a frame on Python's 19,680
  const rows = Array.from(
    { length: 40 },
    (_, i) => `<p id="p${i}" class="row">row ${i} <b>bold</b></p>`,
  ).join('');
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}.row{height:10px;margin:0}' +
      '#big{font-size:2vw;height:20px}#bar{width:25vw;height:5px}' +
      '#tall{height:10vh}#side::after{content:"";display:block;' +
      'width:10vw;height:5px}</style>' +
      '<div id="big"><span id="in">inherits</span></div>' +
      `<div id="bar"></div><div id="tall"></div><div id="side"></div>${rows}`,
    300,
    400,
  );
  const styleOf = (id: string) =>
    (
      treeOf(el) as {
        styles: Map<unknown, { style: { fontSize: number } }>;
      }
    ).styles.get(findById(el.document, id))!.style;
  const kept = ['p0', 'p20', 'p39'].map(styleOf);
  const tall = styleOf('tall');
  assert.strictEqual(styleOf('in').fontSize, 8);
  assert.strictEqual(boxOf(el, 'bar').width, 100);
  assert.strictEqual(boxOf(el, 'side').children[0]?.width, 40);

  await resize(300, 600);
  assert.strictEqual(styleOf('in').fontSize, 12, 'what inherits a 2vw');
  assert.strictEqual(boxOf(el, 'bar').width, 150);
  assert.strictEqual(boxOf(el, 'side').children[0]?.width, 60, '::after');
  assert.deepStrictEqual(
    ['p0', 'p20', 'p39'].map(styleOf),
    kept,
    'an element that reads no vw keeps its style',
  );
  assert.strictEqual(styleOf('tall'), tall, 'a vh, when only the width moved');
  // and the height, which only the `vh` reads
  await resize(500, 600);
  assert.strictEqual(boxOf(el, 'tall').height, 50);
  assert.deepStrictEqual(['p0', 'p20', 'p39'].map(styleOf), kept);
});

test('an orientation or a height in @media restyles where its answer turns, and nowhere else', async () => {
  // Tailwind's docs have an `(orientation: portrait)`: read as a `vw`, every
  // step of a drag styled the page again, where only the step that takes
  // the width past the height changes what it matches
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}#a{height:10px;width:10px}#b{height:10px}' +
      '@media (orientation:portrait){#a{width:20px}}' +
      '@media (min-height:400px){#b{height:30px}}</style>' +
      '<div id="a"></div><div id="b"></div>' +
      '<p id="p">text</p>',
    300,
    600,
  );
  assert.strictEqual(boxOf(el, 'a').width, 10);
  let tree = treeOf(el);
  await resize(300, 500);
  assert.strictEqual(boxOf(el, 'a').width, 10, 'still landscape');
  assert.ok(treeOf(el) === tree, 'a width that turns nothing builds nothing');
  await resize(300, 250);
  assert.strictEqual(boxOf(el, 'a').width, 20, 'portrait');
  tree = treeOf(el);
  await resize(300, 240);
  assert.ok(treeOf(el) === tree, 'and nothing within it');
  // the height's query the same way
  await resize(350, 240);
  assert.strictEqual(boxOf(el, 'b').height, 10);
  assert.ok(treeOf(el) === tree, 'a height that turns nothing');
  await resize(450, 240);
  assert.strictEqual(boxOf(el, 'b').height, 30, 'past 400px');
  assert.strictEqual(boxOf(el, 'a').width, 20);
});

test('a vw in a container query styles every element again on a resize', async () => {
  // what a rule matches turns on it, which no style holds
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}#c{container-type:inline-size;width:300px}' +
      '#a{height:10px;width:10px}' +
      '@container (min-width:50vw){#a{width:20px}}</style>' +
      '<div id="c"><div id="a"></div></div>',
    300,
    800,
  );
  assert.strictEqual(boxOf(el, 'a').width, 10);
  await resize(300, 500);
  assert.strictEqual(boxOf(el, 'a').width, 20);
});

test('the small, large and dynamic viewports, and its inline and block axes, are the viewport', async () => {
  // melbcss.com's body is `min-height: 100svh`: an unread unit dropped the
  // declaration, and the page did not fill the window
  const { el, resize } = await renderScrolled(
    '<body style="margin:0">' +
      '<div id="s" style="height:10svh;width:10svw"></div>' +
      '<div id="l" style="height:10lvh;width:10LVW"></div>' +
      '<div id="d" style="height:10dvh;width:calc(10dvw + 1px)"></div>' +
      '<div id="ib" style="height:10vb;width:10vi"></div>' +
      '<div id="m" style="width:10svmin;height:10dvmax"></div></body>',
    300,
    400,
  );
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(size('s'), [40, 30]);
  assert.deepStrictEqual(size('l'), [40, 30]);
  assert.deepStrictEqual(size('d'), [41, 30]);
  assert.deepStrictEqual(size('ib'), [40, 30]);
  assert.deepStrictEqual(size('m'), [30, 40]);
  // and like `vh` and `vw`, each follows the side of the viewport it reads
  await resize(500, 600);
  assert.deepStrictEqual(size('s'), [60, 50]);
  assert.deepStrictEqual(size('ib'), [60, 50]);
  assert.deepStrictEqual(size('m'), [50, 60]);
});

test('vi and vb are of the writing mode the element comes to, whatever rule set them', async () => {
  // a rule with `writing-mode: initial` ahead of the one that makes the
  // element vertical: its `vi` was the viewport's width, read before the
  // later rule's writing mode came
  const { el } = await renderScrolled(
    '<style>div { writing-mode: initial; height: 10vi; width: 10vb }' +
      '.v { writing-mode: vertical-rl }</style>' +
      '<body style="margin:0"><div id="h"></div><div id="v" class="v"></div>' +
      '</body>',
    300,
    400,
  );
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(size('h'), [30, 40]);
  assert.deepStrictEqual(size('v'), [40, 30]);
});

metric(
  'a fixed box in a masked element is drawn where the viewport is, on its surface',
  async () => {
    // A masked element is drawn on a surface of its own, its origin moved
    // to the surface's corner. A fixed box in it is placed by where the
    // viewport is from that origin, so the viewport moves with it: left in
    // window coordinates, the box was drawn the scroll away from where it
    // belongs
    const { node } = await render(
      '<style>body{margin:0}.m{height:2000px;' +
        'mask-image:linear-gradient(#000000,#000000)}.bar{position:fixed;' +
        'left:0;bottom:0;width:100px;height:20px;background:#ff0000}' +
        '</style><div class="m"><div class="bar"></div></div>',
    );
    const el = view(node);
    await act();
    // surfaces that keep what is filled on them
    const filled: { style: unknown; y: number }[] = [];
    const surface = () => {
      let fillStyle: unknown = null;
      const ctx = {
        globalCompositeOperation: 'source-over',
        get fillStyle() {
          return fillStyle;
        },
        set fillStyle(v: unknown) {
          fillStyle = v;
        },
        save() {},
        restore() {},
        fillRect(_x: number, y: number) {
          filled.push({ style: fillStyle, y });
        },
        drawImage() {},
      };
      return { getContext: () => ctx, destroy() {} };
    };
    const ops: PaintOp[] = [];
    await fillsOf(el, ops, {
      originY: -300,
      viewport: { x: 0, y: 0, width: 440, height: 600 },
      surface,
    });
    const composite = ops.find((op) => op.op === 'image') as
      { y: number } | undefined;
    const bar = filled.find((f) => f.style === parseColor('#ff0000'));
    assert.ok(composite && bar, 'the mask drew its element on a surface');
    assert.strictEqual(
      composite.y + bar.y,
      580,
      "at the viewport's bottom in the window",
    );
  },
);

test('a sticky header in a single-axis scroll container holds to the viewport down and to the container across, as Chrome places it', async () => {
  // a wide table's wrapper, `overflow-x: auto; overflow-y: clip`: the
  // wrapper scrolls nothing down (CSS Overflow 4, 3.1), so its header
  // sticks to the page as it scrolls, and to the wrapper as it does
  const { el } = await renderScrolled(
    '<style>body{margin:0}#w{width:300px;overflow-x:auto;overflow-y:clip;' +
      'margin:100px 0 0 50px}#h{position:sticky;top:0;left:0;height:30px;' +
      'width:100px;background:#008000}#b{height:2000px;width:600px}</style>' +
      '<div id="w"><div id="h"></div><div id="b"></div></div>' +
      '<div style="height:2000px"></div>',
    600,
  );
  const pane = paneOf(el);
  const h = findById(el.document, 'h')!;
  const w = findById(el.document, 'w')!;
  const at = () => {
    const r = el.elementRect(h)!;
    return [r.x, r.y];
  };
  // Chrome 158, in a page as the pane draws it
  await act(async () => pane.scrollTo(500));
  assert.deepStrictEqual(at(), [50, 500], 'held to the top of what is seen');
  let to: unknown = null;
  await act(async () => void (to = el.scrollElementTo(w, { x: 100, y: 50 })));
  // where the wrapper is scrolled across, the header is at its left, and
  // not the viewport's
  assert.deepStrictEqual(at(), [50, 500], 'held across, and no scroll down');
  assert.deepStrictEqual(to, { x: 100, y: 0 }, 'it scrolls across alone');
  // and what the pane's scroll moves a widget in it by is the down alone,
  // since the wrapper's scroll moved its content across
  const tree = (el as unknown as { _tree: object })._tree;
  assert.deepStrictEqual(heldShift(tree, boxOf(el, 'h') as unknown as Box), {
    x: 0,
    y: 400,
  });
  await act(async () => pane.scrollTo(0));
  assert.deepStrictEqual(at(), [50, 100], 'and let go');
});

test('a sticky box with a scroller on each axis holds to neither of them from the viewport', async () => {
  // WPT's css-position/sticky/position-sticky-single-axis-basic
  const { el } = await renderScrolled(
    '<style>body{margin:8px}#o{overflow:clip scroll;width:100px;height:100px}' +
      '#i{overflow:scroll clip;width:100px;height:200px}' +
      '#s{position:sticky;top:10px;left:20px;width:10px;height:10px}</style>' +
      '<div id="o"><div id="i"><div id="s"></div>' +
      '<div style="width:400px;height:400px"></div></div></div>' +
      '<div style="height:2000px"></div>',
    600,
  );
  const of = (id: string) => findById(el.document, id)!;
  await act(async () => {
    el.scrollElementTo(of('i'), { x: 50 });
    el.scrollElementTo(of('o'), { y: 60 });
  });
  const r = el.elementRect(of('s'))!;
  assert.deepStrictEqual([r.x, r.y], [28, 18]);
});

test("a marker's vw follows the width of the viewport, where its item's style reads none", async () => {
  // css-pseudo/marker-content-014: `::marker { font-size: 3vw }` read the
  // viewport and its item did not, so a restyle in place of the item came
  // out as it was and kept the marker it had made at the first width
  const source =
    '<style>body{margin:0}::marker{font-size:3vw}</style>' +
    '<ol><li id="i">item</li></ol>';
  const markerOf = (el: HtmlViewNode) =>
    (boxOf(el, 'i') as unknown as { marker: { layout: { height: number } } })
      .marker.layout.height;
  const fresh = await renderScrolled(source, 300, 600);
  const wide = markerOf(fresh.el);
  cleanup();
  const { el, resize } = await renderScrolled(source, 300, 200);
  const narrow = markerOf(el);
  assert.ok(narrow < wide, `${narrow} at 200px, ${wide} at 600px`);
  await resize(300, 600);
  assert.strictEqual(markerOf(el), wide);
});

const fixedRects = (el: HtmlViewNode): FixedRect[] | null =>
  (
    el as unknown as { viewportFixedRects(): FixedRect[] | null }
  ).viewportFixedRects();

/** A page with a footer below the fold that clips a masked pattern fixed to
 *  the viewport, as river.ai's is, over a document 2000px tall. */
const CLIPPED_FIXED =
  '<!doctype html><style>body{margin:0}.tall{height:1000px}' +
  'footer{clip-path:inset(0);height:150px;background:#000080;' +
  'color:#fff}' +
  'footer::after{content:"";position:fixed;inset:0;background:' +
  'repeating-linear-gradient(45deg,#ff0000 0 4px,transparent 4px 10px);' +
  'mask:linear-gradient(to bottom,transparent,#000);' +
  'mask-position:0 var(--t,0px)}</style>' +
  '<body><div class="tall"></div><footer id="f">footer</footer><p>end</p>';

metric(
  'a box fixed to the viewport and clipped by a clip path is drawn, and repainted on a scroll, only where the path leaves it',
  async () => {
    const { el, result } = await renderScrolled(CLIPPED_FIXED, 300);
    const pane = paneOf(el);
    await act(async () => pane.scrollTo(300));
    assert.strictEqual(fixedRects(el), null, 'the footer is below the fold');
    // scrolled to where the footer's top is half way up the viewport
    await act(async () => pane.scrollTo(850));
    assert.deepStrictEqual(
      fixedRects(el),
      [{ x: 0, y: 150, width: 400, height: 150 }],
      'where the footer is, and not the whole viewport',
    );
    const drawn = await snapshot(result, el);
    assert.strictEqual(
      bytesApart(drawn, await rebuilt(result, el)),
      0,
      'and it draws as a fresh paint does',
    );
  },
);

metric(
  'a change under a footer that clips a fixed box repaints the footer, not the viewport',
  async () => {
    // river.ai writes where its footer is to the footer's style at every
    // scroll event, which moves the mask of the pattern fixed over it
    const { el } = await renderScrolled(CLIPPED_FIXED, 300);
    await act(async () => paneOf(el).scrollTo(850));
    const footer = findById(el.document, 'f')!;
    footer.attribs.style = '--t: 20px';
    const damage = await damageOf(el, () =>
      el.touchDocument([
        {
          type: 'attributes',
          target: footer,
          attributeName: 'style',
          oldValue: null,
        },
      ]),
    );
    assert.ok(damage.length > 0, 'repainted');
    assert.ok(!damage.includes(el), 'and not all of the element');
    for (const rect of damage as FixedRect[]) {
      assert.ok(rect.height <= 156, JSON.stringify(rect));
    }
  },
);

metric(
  'a fixed layer behind an opaque body is neither drawn nor repainted as the pane scrolls',
  async () => {
    // `html::before` under `z-index: -1`, for the colour of an overscroll:
    // the body's background is over it wherever it is
    // a document and no fragment, which has no `<html>` for the rule
    const page = (body: string, html = 'background:#ffffff') =>
      '<!doctype html><style>html{' +
      html +
      '}body{margin:0;' +
      body +
      '}.tall{height:2000px}html::before{content:"";position:fixed;' +
      'inset:50% 0 0;z-index:-1;background:#ff0000}</style>' +
      '<div class="tall"></div>';
    const covered = await renderScrolled(page('background:#00ff00'), 300);
    await act(async () => paneOf(covered.el).scrollTo(300));
    const layer = (covered.el as unknown as { _tree: { root: Box } })._tree.root
      .children[0].children;
    assert.ok(
      layer.some((box) => box.style.position === 'fixed'),
      'there is a fixed layer',
    );
    assert.strictEqual(fixedRects(covered.el), null, 'pins nothing');
    const canvas = { x: 0, y: 0, width: 400, height: 2000 };
    const fills = await fillsOf(covered.el, undefined, { canvas });
    assert.ok(
      fills.some((fill) => fill.style === '#00ff00') &&
        !fills.some((fill) => fill.style === '#ff0000'),
      'and is not filled, under the body that is',
    );
    cleanup();
    // a body with a margin leaves it showing around it, one with no
    // background leaves all of it showing, and one whose background goes to
    // the canvas, the root having none, is under it
    for (const [body, html] of [
      ['background:#00ff00;margin:8px', 'background:#ffffff'],
      ['', 'background:#ffffff'],
      ['background:#00ff00', ''],
    ]) {
      const bare = await renderScrolled(page(body, html), 300);
      await act(async () => paneOf(bare.el).scrollTo(300));
      assert.deepStrictEqual(
        fixedRects(bare.el)?.map((r) => r.height),
        [150],
        body + html || 'no background',
      );
      cleanup();
    }
  },
);
