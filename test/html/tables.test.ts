// <Html> — tables.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { act, cleanup, expectPixel, pixelAt } from 'react-x11/test';
import type { FontsLike } from '../../src/html/layout/inline.js';
import type { Box } from '../../src/html/layout/boxes.js';
import { parseColor } from '../../src/html/css/values.js';
import {
  RED_PNG,
  boxOf,
  clipsAround,
  fillsIn,
  fillsOf,
  findById,
  linesOf,
  metric,
  render,
  renderWithBytes,
  view,
  solidPng,
  damageOf,
} from './harness.js';
import type { LaidBox, PaintOp } from './harness.js';

afterEach(cleanup);

test('a table whose height and ratio make a width has that width', async () => {
  // CSS Sizing 4, 5.1: an aspect ratio applies to a table as to any box,
  // so `height: 100%` and `aspect-ratio: 1/2` make its width half its
  // height. A table with `width: auto` was as wide as its columns, none
  // (WPT's grid-item-aspect-ratio-justify-self-002)
  const widths: number[] = [];
  for (const around of ['display:block', 'display:inline-grid;width:24px']) {
    const { node } = await render(
      `<style>body{margin:0}</style><div style="height:32px;${around}">` +
        '<div id="t" style="display:table;height:100%;aspect-ratio:1/2;' +
        'justify-self:start"></div></div>',
    );
    widths.push(boxOf(view(node), 't').width);
  }
  assert.deepStrictEqual(widths, [16, 16]);
});

test("a row group's height is a least height its rows share, as a table's is", async () => {
  // WPT's css-tables/tentative/tbody-height-redistribution, as Blink and
  // Gecko share it: to the rows nothing sets in proportion to their
  // heights, a percentage of the group's first, and to the empty rows
  // nothing sets where every other row is set
  const { node } = await render(
    '<style>body{margin:0}table{border-collapse:collapse}td{padding:0}' +
      '</style>' +
      '<table><tbody style="height:100px"><tr id="a1"><td>' +
      '<div style="height:10px"></div></td></tr><tr id="a2"><td>' +
      '<div style="height:30px"></div></td></tr></tbody></table>' +
      '<table><tbody style="height:100px"><tr id="b1" style="height:25%">' +
      '<td></td></tr><tr id="b2" style="height:50%"><td></td></tr>' +
      '<tr id="b3"><td><div style="height:5px"></div></td></tr></tbody>' +
      '</table>' +
      '<table><tbody style="height:100px"><tr id="c1" style="height:20px">' +
      '<td></td></tr><tr id="c2" style="height:30px"><td></td></tr>' +
      '<tr id="c3"><td></td></tr></tbody></table>' +
      // and no less than its rows need
      '<table><tbody id="d" style="height:100px"><tr style="height:125px">' +
      '<td></td></tr></tbody></table>',
  );
  const el = view(node);
  const h = (id: string) => boxOf(el, id).height;
  assert.deepStrictEqual([h('a1'), h('a2')], [25, 75]);
  assert.deepStrictEqual([h('b1'), h('b2'), h('b3')], [25, 50, 25]);
  assert.deepStrictEqual([h('c1'), h('c2'), h('c3')], [20, 30, 50]);
  assert.strictEqual(h('d'), 125);
});

test("table-layout: fixed applies to every width but auto and max-content, and a keyword comes to its columns' set widths", async () => {
  // CSS Tables 3, 3.9.3, csswg-drafts#10937 (WPT's css-tables/fixed-layout-
  // 2): a fixed table's min-content and max-content are its columns' set
  // widths, which no content adds to, so its first column of 50px and a
  // second with none make it 50 wide under any keyword; with `auto` and
  // `max-content` it is laid out by its content, 100 wide
  const widths = [
    'min-content',
    'fit-content',
    'fit-content(0)',
    'calc-size(auto, size)',
    'calc-size(max-content, size)',
    'auto',
    'max-content',
  ];
  const { node } = await render(
    '<style>body{margin:0}.w{width:0}table{table-layout:fixed;' +
      'border-spacing:0}td{padding:0;height:10px}td:first-child{width:50px}' +
      'td>div{width:100px}</style>' +
      widths
        .map(
          (width, i) =>
            `<div class="w"><table id="t${i}" style="width:${width}"><tr>` +
            '<td><div></div></td><td></td></tr></table></div>',
        )
        .join(''),
  );
  const el = view(node);
  widths.forEach((width, i) => {
    const expected = width === 'auto' || width === 'max-content' ? 100 : 50;
    assert.strictEqual(boxOf(el, `t${i}`).width, expected, width);
  });
});

test("a column a <col> defines is one of the table's whether or not a cell starts in it", async () => {
  // CSS Tables 3, dimensioning the row/column grid (WPT's css-tables/
  // html5-table-formatting-2): two columns of 50px over rows with no cells,
  // and over rows of one cell, with the spacing between them all
  const { node } = await render(
    '<style>body{margin:0}td{padding:0}</style>' +
      '<table id="a" style="border-spacing:0"><col style="width:50px">' +
      '<col style="width:50px"><tr style="height:50px"></tr>' +
      '<tr style="height:50px"></tr></table>' +
      '<table id="b" style="border-spacing:25px"><col style="width:50px">' +
      '<col style="width:50px"><tr style="height:50px"><td></td></tr>' +
      '<tr style="height:50px"><td></td></tr></table>' +
      // and a group with no <col> stands for each column it spans
      '<table id="c" style="border-spacing:0"><colgroup span="3" ' +
      'style="width:20px"></colgroup><tr><td></td></tr></table>',
  );
  const el = view(node);
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(size('a'), [100, 100]);
  assert.deepStrictEqual(size('b'), [175, 175]);
  assert.strictEqual(boxOf(el, 'c').width, 60);
});

test('an auto table merges a column no cell starts in, unless a <col> defines it; a fixed table merges none', async () => {
  // CSS Tables 3, the grid's second step, as the engines merge (WPT's
  // css-tables/column-track-merging and html5-table-formatting-1 and -3):
  // every table has a 10px border, 20px spacing and 50px cells
  const table = (id: string, attrs: string, cols: string, first: string) =>
    `<table id="${id}" ${attrs}>${cols}<tr>${first}<td></td></tr>` +
    `<tr>${first.replace(' id="w"', '')}<td></td></tr></table>`;
  const { node } = await render(
    '<style>body{margin:0}table{border:10px solid;border-spacing:20px}' +
      'td{width:50px;height:50px;padding:0}</style>' +
      // a cell over ten columns, nine of which no cell starts in
      table('a', '', '', '<td colspan="10"></td>') +
      // and in a table wider than it needs, the spanning cell takes the
      // room, as a cell over columns no width is set for
      table('b', 'style="width:400px"', '', '<td colspan="10" id="w"></td>') +
      // ten columns a <col> with no width defines past every cell
      table('c', '', '<col span="10">', '<td></td>') +
      // and with a width, which keeps them
      table('d', '', '<col span="10" style="width:30px">', '<td></td>') +
      // a fixed table keeps every one
      table(
        'e',
        'style="table-layout:fixed;width:130px"',
        '<col span="10">',
        '<td></td>',
      ) +
      // and a table with no rows has no columns
      '<table id="f" style="min-width:50px;border:0"><col style="width:100px">' +
      '<col style="width:100px"></table>',
    800,
  );
  const el = view(node);
  const width = (id: string) => boxOf(el, id).width;
  assert.strictEqual(width('a'), 180, 'two columns');
  assert.strictEqual(width('b'), 400);
  assert.strictEqual(boxOf(el, 'w').width, 270, 'the spanning cell grew');
  assert.strictEqual(width('c'), 180, 'merged');
  assert.strictEqual(width('d'), 580, 'kept');
  assert.strictEqual(width('e'), 340, 'kept');
  assert.strictEqual(width('f'), 50, 'empty');
});

test('a column and a column group measure as their columns across the rows, as CSS Tables 3 assigns their boxes', async () => {
  // WPT's css-tables/bounding-box-computation-1 and -2: a `<col>` is laid
  // out as nothing, and measured as the cells that start and end in it
  // and the rows' extent
  const { node } = await render(
    '<style>body{margin:0}td{padding:0;width:100px;height:40px}</style>' +
      '<table style="border-spacing:10px"><colgroup id="g"><col id="a">' +
      '<col id="b"></colgroup><col id="c"><tr><td></td><td></td><td></td>' +
      '</tr><tr><td></td><td></td><td></td></tr></table>',
  );
  const el = view(node);
  const rect = (id: string) => {
    const r = el.elementRect(findById(el.document, id)!)!;
    return [r.x, r.y, r.width, r.height];
  };
  assert.deepStrictEqual(rect('a'), [10, 10, 100, 90]);
  assert.deepStrictEqual(rect('b'), [120, 10, 100, 90]);
  assert.deepStrictEqual(rect('c'), [230, 10, 100, 90]);
  assert.deepStrictEqual(rect('g'), [10, 10, 210, 90], 'its columns');
  assert.strictEqual(el.elementRects(findById(el.document, 'c')!)?.length, 1);
  const offset = el.offsetRect(findById(el.document, 'b')!)!;
  assert.deepStrictEqual([offset.width, offset.height], [100, 90]);
});

test('an image told to be a column is drawn, as one told to be a cell is', async () => {
  // a column is not drawn, and an image that is one is an inline image
  const { node } = await render(
    '<div style="display:table"><img id="i" width="20" height="10" ' +
      'style="display:table-column-group" src="x.png"></div>',
  );
  const img = boxOf(view(node), 'i');
  assert.ok(img.width === 20 && img.height === 10, 'laid out at its size');
});

metric(
  'a row and a row group cast their shadows, over the rows before and under their own cells',
  async () => {
    // from the first cell to the last, as their backgrounds are; as Chrome
    // draws them
    const { node, result } = await render(
      '<style>body{margin:0;background:#ffffff}table{border-spacing:10px}' +
        'td{padding:0;width:40px;height:40px;background:#0000ff}' +
        '.n{background:none}</style>' +
        '<table><tr><td></td><td></td></tr>' +
        '<tr style="box-shadow:0 0 0 6px #ff0000"><td></td><td></td></tr>' +
        '</table>' +
        '<table><tbody style="box-shadow:6px 6px #ff0000"><tr><td></td></tr>' +
        '<tr><td></td></tr></tbody></table>' +
        '<table style="border-spacing:4px"><tr style="background:#ffff00">' +
        '<td></td></tr><tr style="background:#ffff00;box-shadow:0 0 0 8px ' +
        '#ff0000"><td class="n"></td><td class="n"></td></tr>' +
        '<tr style="background:#ffff00"><td class="n"></td></tr></table>' +
        '<table><tr style="opacity:.5;box-shadow:6px 6px #ff0000"><td></td>' +
        '</tr></table>',
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    const at = (x: number, y: number, colour: string, message: string) =>
      expectPixel(result.ctx, abs.x + x, abs.y + y, colour, { message });
    await at(30, 57, '#ff0000', 'above its row, in the spacing');
    await at(55, 80, '#ffffff', 'nor between its cells, in its own box');
    await at(8, 80, '#ff0000', 'beside its first cell');
    await at(104, 80, '#ff0000', 'and its last');
    await at(30, 80, '#0000ff', 'under its cells');
    await at(53, 150, '#ff0000', "a row group's");
    await at(30, 213, '#ff0000', 'below its last row');
    // the third table starts at 220
    await at(20, 262, '#ff0000', 'over the cells of the row before');
    await at(46, 290, '#ffffff', 'in the spacing of a row with a background');
    await at(20, 309, '#ff0000', 'below it');
    await at(20, 314, '#ffff00', "under the next row's background");
    await at(53, 400, '#ff8080', 'and as faint as its row');
  },
);

metric('a table sizes its columns from every cell in them', async () => {
  const { node } = await render(
    '<table><tr><td>a</td><td>a much wider cell than the other one</td></tr>' +
      '<tr><td>b</td><td>x</td></tr></table>',
    500,
  );
  const tree = (view(node) as unknown as { _tree: { root: unknown } })._tree;
  const cells: { x: number; width: number }[] = [];
  const walk = (box: {
    kind: string;
    x: number;
    width: number;
    children: unknown[];
  }): void => {
    if (box.kind === 'table-cell') cells.push({ x: box.x, width: box.width });
    for (const child of box.children) walk(child as typeof box);
  };
  walk(tree.root as never);
  assert.strictEqual(cells.length, 4);
  // the second column is wider than the first, and the two rows agree
  assert.ok(cells[1].width > cells[0].width);
  assert.strictEqual(cells[0].width, cells[2].width);
  assert.strictEqual(cells[1].x, cells[3].x);
});

metric("a table column is the table's, not a row of its own", async () => {
  // A <colgroup> was taken for a stray child, wrapped in a row and a cell of
  // its own, and drawn as one — a table of one row had two.
  const { node } = await render(
    '<table id="t" style="border-spacing:0"><colgroup style="border-top:3px ' +
      'solid #00ff00"><col><col></colgroup><tr><td>a</td><td>b</td></tr></table>',
  );
  const el = view(node);
  type T = LaidBox & { kind: string };
  const rows: T[] = [];
  const walk = (b: T): void => {
    if (b.kind === 'table-row') rows.push(b);
    (b.children as T[]).forEach(walk);
  };
  walk(boxOf(el, 't') as T);
  assert.strictEqual(rows.length, 1, 'one row');
  const fills = await fillsOf(el);
  assert.ok(!fills.some((f) => f.style === '#00ff00'), 'and no column drawn');
});

metric(
  'table cells outside a table get one around them, a row a run',
  async () => {
    // CSS 2.1 17.2.1: a run of cells is one anonymous row in one anonymous
    // table — a block one in a block, an inline one in a line — where they
    // used to be blocks one above the other, or inline-blocks a space apart.
    const cell = (id: string, text: string) =>
      `<span id="${id}" style="display:table-cell">${text}</span>`;
    const { node } = await render(
      `<div id="block">${cell('b1', 'b')} ${cell('b2', 'c')}</div>` +
        `<p id="line" style="margin:0"><span>a ${cell('i1', 'b')} ` +
        `${cell('i2', 'c')} d</span></p>`,
    );
    const el = view(node);
    const [b1, b2, i1, i2] = ['b1', 'b2', 'i1', 'i2'].map((id) =>
      boxOf(el, id),
    );
    assert.strictEqual(b1.y, b2.y, 'side by side in one row');
    assert.strictEqual(b2.x, b1.x + b1.width, 'with nothing between them');
    const paragraph = boxOf(el, 'line') as LaidBox & { lines: unknown[] };
    assert.strictEqual(
      paragraph.lines.length,
      1,
      'the inline table is on the line',
    );
    assert.strictEqual(i2.x, i1.x + i1.width, 'its cells as close');
    assert.strictEqual(i1.y, i2.y);
  },
);

metric(
  'collapsed borders are one border an edge, the widest winning',
  async () => {
    // CSS 2.1 17.6.2: cells share the border between them, drawn once and
    // centred on the edge they meet at, where each used to draw its own and
    // the rule between two cells was two borders wide
    const { node } = await render(
      '<table style="border-collapse:collapse;border:1px solid #0000ff">' +
        '<tr><td id="a" style="border:4px solid #ff0000">a</td>' +
        '<td id="b" style="border:2px solid #00ff00">b</td></tr></table>',
    );
    const el = view(node);
    const [a, b] = ['a', 'b'].map((id) => boxOf(el, id));
    const edges = (box: LaidBox) =>
      box as unknown as { borderLeft: number; borderRight: number };
    assert.strictEqual(b.x, a.x + a.width, 'the cells meet');
    assert.deepStrictEqual(
      [edges(a).borderRight, edges(b).borderLeft, edges(b).borderRight],
      [2, 2, 1],
      'each holds half of the border along its edge',
    );
    const fills = await fillsOf(el);
    const of = (color: string) =>
      fills.filter((f) => f.style === parseColor(color));
    assert.deepStrictEqual(of('#0000ff'), [], "the table's border lost");
    const red = of('#ff0000').filter((f) => f.w === 4);
    assert.strictEqual(red.length, 2, "a's left edge, and the one between");
    assert.ok(
      red.some((f) => f.x === Math.round(b.x) - 2),
      'centred on the edge the cells share',
    );
    assert.strictEqual(of('#00ff00').filter((f) => f.w === 2).length, 1);
  },
);

metric(
  'a hidden border hides an edge, and a style outranks another',
  async () => {
    const { node } = await render(
      '<table style="border-collapse:collapse"><tr>' +
        '<td id="a" style="border:3px solid #ff0000;border-right-style:hidden">' +
        'a</td><td id="b" style="border:5px double #00ff00">b</td>' +
        '<td id="c" style="border:2px dotted #0000ff">c</td>' +
        '<td id="d" style="border:2px dashed #ff00ff">d</td></tr></table>',
    );
    const el = view(node);
    const left = (id: string) =>
      (boxOf(el, id) as unknown as { borderLeft: number }).borderLeft;
    assert.strictEqual(left('b'), 0, '`hidden` beats a wider double border');
    const fills = await fillsOf(el);
    const d = boxOf(el, 'd');
    // between c and d the widths are equal, and dashed outranks dotted
    assert.ok(
      fills.some(
        (f) => f.style === parseColor('#ff00ff') && f.x === Math.round(d.x) - 1,
      ),
    );
  },
);

metric("a corner equal borders meet at is the top-left cell's", async () => {
  // CSS 2.1 17.6.2.1: between two borders that win alike, the one further
  // up and further left; painted in the order they were found, the border
  // below the corner in the middle of four cells took it
  const { node } = await render(
    '<table style="border-collapse:collapse"><tr>' +
      '<td id="a" style="border:10px solid #0000ff">a</td>' +
      '<td style="border:10px solid #ff0000">b</td></tr><tr>' +
      '<td style="border:10px solid #ff0000">c</td>' +
      '<td style="border:10px solid #ff0000">d</td></tr></table>',
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  // the middle of the corner: a's bottom right, half a border in
  const x = Math.round(a.x + a.width);
  const y = Math.round(a.y + a.height);
  const over = (await fillsOf(el)).filter(
    (f) => f.x <= x && x < f.x + f.w && f.y <= y && y < f.y + f.h,
  );
  assert.ok(over.length > 1, 'more than one border meets there');
  assert.strictEqual(over[over.length - 1].style, parseColor('#0000ff'));
});

test("a quirks document's percentage height finds no height through an auto block in a cell, however tall the cell", async () => {
  // The percentage height calculation quirk's walk that reaches a table
  // cell is handed a value of the UA's (Quirks Mode Standard 3.5, step 2),
  // which every engine takes as none: WPT's css-tables/percentages-
  // grandchildren-quirks-mode-001, whose red `height: 100%` filled a cell
  // 100px tall. Through an auto block that is no cell's, the quirk holds
  const heights = async (doctype: string) => {
    const { node } = await render(
      `${doctype}<html><body style="margin:0">` +
        '<div style="display:table-cell;height:100px">' +
        '<div style="width:100px"><div id="r" style="height:100%"></div>' +
        '</div></div>' +
        '<div style="height:100px"><div><div id="q" style="height:100%">' +
        '</div></div></div></body></html>',
      400,
      { scripting: true },
    );
    const el = view(node);
    const out = ['r', 'q'].map((id) => Math.round(boxOf(el, id).height));
    cleanup();
    return out;
  };
  assert.deepStrictEqual(await heights(''), [0, 100], 'quirks');
  assert.deepStrictEqual(await heights('<!doctype html>'), [0, 0], 'standards');
});

test("a cell's content takes its percentages of the height its rows give it, where that height is definite, as Blink lays a cell out twice", async () => {
  // Blink's `ComputeCellBlockSize`: a cell with a height of its own, or one
  // its rows made taller than its content in a table with a height of its
  // own, lays its content out in the height it comes to (WPT's
  // percentage-sizing-of-table-cell-children)
  const { node } = await render(
    '<style>body{margin:0}table{border-spacing:0}td{padding:0}</style>' +
      // stretched by its table
      '<table style="width:100px;height:100px"><tr><td>' +
      '<div id="a" style="width:10px;height:100%"></div></td></tr></table>' +
      // a cell of its own height, its row made taller by another
      '<table style="height:0"><tr>' +
      '<td style="height:0"><div id="b" style="width:10px;height:100%">' +
      '</div></td><td><div style="height:60px"></div></td></tr></table>' +
      // no height anywhere: the percentage is `auto`, as it was
      '<table><tr><td><div id="c" style="height:100%">' +
      '<div style="height:30px"></div></div></td>' +
      '<td><div style="height:80px"></div></td></tr></table>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').height, 100, 'its table stretched it');
  assert.strictEqual(boxOf(el, 'b').height, 60, 'its row');
  assert.strictEqual(boxOf(el, 'c').height, 30, 'no height to take');
});

test('border-spacing clamps a calculation that comes to less than nothing, and refuses a negative length', async () => {
  // CSS Values 4, 10.12: a math function out of a property's range is
  // clamped to it, and a negative length is no value (WPT's
  // css-tables/parsing/border-spacing-computed)
  const { node } = await render(
    '<style>body{margin:0}td{padding:0;width:10px;height:10px}' +
      'table{font-size:40px}#a{border-spacing:calc(10px + 0.5em) ' +
      'calc(10px - 0.5em)}#b{border-spacing:4px;border-spacing:-2px 6px}' +
      '</style>' +
      '<table id="a"><tr><td id="a1"></td><td id="a2"></td></tr>' +
      '<tr><td id="a3"></td><td></td></tr></table>' +
      '<table id="b"><tr><td id="b1"></td><td id="b2"></td></tr></table>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a1').x, 30, 'across: 30px');
  assert.strictEqual(boxOf(el, 'a2').x - boxOf(el, 'a1').x, 40);
  assert.strictEqual(boxOf(el, 'a3').y - boxOf(el, 'a1').y, 10, 'down: 0');
  // the second declaration is dropped, and the first stands
  assert.strictEqual(boxOf(el, 'b2').x - boxOf(el, 'b1').x, 14);
});

test("a child of more than a cell's height overflows the cell, which is as tall as its rows", async () => {
  // Chrome's heights, of the cell and of what is in it; WPT's css-break/
  // table/table-cell-expansion-002 has the first in columns
  const cell = (style: string, kid: string, more = '', after = '') =>
    `<table cellspacing="0"><tr><td id="c" style="padding:0;${style}">` +
    `<div id="k" style="width:50px;height:${kid}"></div>${more}</td>` +
    `${after}</tr></table>`;
  const tall = (height: number) => `<div style="height:${height}px"></div>`;
  for (const [html, c, k] of [
    [cell('height:200px', '200%'), 200, 400],
    [cell('height:200px', '50%'), 200, 100],
    // with something taller in the cell, or beside it, it is of the row
    [cell('height:100px', '200%', tall(150)), 150, 300],
    [
      cell('height:100px', '200%', '', `<td style="padding:0">${tall(180)}`),
      180,
      360,
    ],
    [cell('height:100px;padding:10px;box-sizing:border-box', '150%'), 100, 120],
  ] as const) {
    const { node } = await render(html);
    const n = view(node);
    assert.deepStrictEqual(
      ['c', 'k'].map(
        (id) => n.elementRects(findById(n.document, id) as never)![0].height,
      ),
      [c, k],
      html,
    );
  }
});

test('a cell of a table with a height of its own sizes a scroll container that takes a percentage of its height to its least height, while that height is not known', async () => {
  // Blink's `IsRestrictedBlockSizeTableCellChild` (WPT's
  // percentage-sizing-of-table-cell-007 and the last case of
  // percentage-sizing-of-table-cell-children): it adds nothing to its row,
  // and takes its percentage of the row where the row grows
  const { node } = await render(
    '<style>body{margin:0}table{border-spacing:0}td{padding:0}</style>' +
      '<table style="width:100px;height:100px"><tr><td>' +
      '<div id="s" style="height:100%;overflow:auto">' +
      '<div style="height:100px"></div></div></td></tr><tr><td>' +
      '<div id="h" style="height:100%;overflow:hidden">' +
      '<div style="height:100px"></div></div></td></tr></table>' +
      // one with a least height, in a table whose percentage height has
      // nothing to be of
      '<table id="t" style="height:100%"><tr><td>' +
      '<div id="m" style="width:100px;min-height:40px;height:100%;' +
      'overflow-y:scroll"><div style="height:200px"></div></div>' +
      '</td></tr></table>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 's').height, 0, 'the scroll container');
  assert.strictEqual(boxOf(el, 'h').height, 100, 'what only clips is auto');
  assert.strictEqual(boxOf(el, 'm').height, 40, 'its least height');
  assert.strictEqual(boxOf(el, 't').height, 40, 'and its row');
});

test('a replaced box takes its percentages of the height its cell sets, whatever its row makes of the cell', async () => {
  // Blink's `CalculateReplacedChildPercentageSize` (WPT's
  // percent-height-replaced-in-percent-cell-003 and -004)
  const { node } = await render(
    '<style>body{margin:0}</style><div style="display:table">' +
      '<div style="display:table-cell;height:50px"><div></div>' +
      '<canvas id="c" width="1" height="1" style="height:200%"></canvas>' +
      '<div id="d" style="height:100%"></div></div>' +
      '<div style="display:table-cell"><div style="height:100px"></div>' +
      '</div></div>',
  );
  assert.strictEqual(boxOf(view(node), 'c').height, 100);
});

test("a quirks document's table takes its body's colour and the initial font, where its own rules give it none", async () => {
  // The tables inherit color from body quirk (Quirks Mode 3.5) and HTML
  // 15.3.8's rule for tables in quirks mode (WPT's quirks/tables-inherit-
  // color-from-body-quirk-001 and -002): a table in a red box in a green
  // body is green, one written `color: inherit` red, and its text is set
  // at the initial size and line height, from its start
  const read = async (doctype: string) => {
    const { node } = await render(
      `${doctype}<html><body style="color:green;font-size:30px;` +
        'line-height:50px;text-align:right;white-space:pre">' +
        '<div style="color:red"><table id="t"><tr><td id="c">x</td></tr>' +
        '</table><table id="u" style="color:inherit"><tr><td>x</td></tr>' +
        '</table></div></body></html>',
      400,
      { scripting: true },
    );
    const el = view(node);
    const r = (id: string, prop: string) =>
      el.computedStyle(findById(el.document, id)!)![prop];
    const out = [
      r('t', 'color'),
      r('c', 'color'),
      r('u', 'color'),
      r('t', 'font-size') === '30px' ? 'body' : 'initial',
      r('t', 'line-height'),
      r('t', 'text-align'),
      r('t', 'white-space-collapse'),
    ];
    cleanup();
    return out;
  };
  assert.deepStrictEqual(await read(''), [
    'rgb(0, 128, 0)',
    'rgb(0, 128, 0)',
    'rgb(255, 0, 0)',
    'initial',
    'normal',
    'start',
    'collapse',
  ]);
  assert.deepStrictEqual(await read('<!doctype html>'), [
    'rgb(255, 0, 0)',
    'rgb(255, 0, 0)',
    'rgb(255, 0, 0)',
    'body',
    '50px',
    'right',
    'preserve',
  ]);
});

test('a table is no shorter than its rows, whatever its greatest height says', async () => {
  // CSS Tables 3, computing the table height: a table's height is a least
  // one, and `max-height` takes it under what its rows come to no more
  // than `height` does (max-height-table.html). A 5px row in 5px of
  // padding and a 1px border is 17 tall
  const cell = '<tr><td><div style="width:5px;height:5px"></div></td></tr>';
  const { node } = await render(
    '<style>body{margin:0} td{padding:0}' +
      ' table{border-spacing:0;border:1px solid;padding:5px}</style>' +
      `<table id="a" style="max-height:0">${cell}</table>` +
      `<table id="b" style="max-height:8px">${cell}</table>` +
      `<table id="c" style="height:3px;max-height:1px">${cell}</table>` +
      // and one with room under its greatest height is as it was
      `<table id="d" style="max-height:100px">${cell}</table>` +
      `<table id="e" style="height:40px;max-height:30px">${cell}</table>` +
      // a block is still as short as its greatest height says
      '<div id="f" style="max-height:0;padding:5px;border:1px solid">' +
      '<div style="height:5px"></div></div>' +
      '<p id="after">x</p>',
  );
  const el = view(node);
  const heights = ['a', 'b', 'c', 'd', 'e', 'f'].map(
    (id) => boxOf(el, id).height,
  );
  assert.deepStrictEqual(heights, [17, 17, 17, 17, 30, 12]);
  // and what follows the tables starts under them
  assert.strictEqual(boxOf(el, 'b').y, 17);
});

test('a rowspan of 0 runs to the end of its row group, and no rowspan runs past it', async () => {
  // HTML 4.9.11: `rowspan="0"` is every row to the end of the cell's row
  // group, where it was read as 1 (zero-rowspan-001.html, -002.html). And a
  // cell is cut at its row group's last row (4.9.12, ending a row group),
  // where a rowspan past it took a column of the next group's rows
  const { node } = await render(
    '<style>body{margin:0} table{border-spacing:0}' +
      ' td{padding:0;width:20px;height:10px}</style>' +
      '<table><tr><td id="a" rowspan="0"></td><td id="a1"></td></tr>' +
      '<tr><td id="a2"></td></tr><tr><td id="a3"></td></tr></table>' +
      '<table><tbody><tr><td id="b" rowspan="5"></td><td id="b1"></td></tr>' +
      '<tr><td id="b2"></td></tr></tbody>' +
      '<tbody><tr><td id="c1"></td><td id="c" rowspan="0"></td></tr>' +
      '<tr><td id="c2"></td></tr><tr><td id="c3"></td></tr></tbody>' +
      '<tfoot><tr><td id="f"></td><td id="f1"></td></tr></tfoot></table>' +
      // what is no number is 1, and so is one below 0
      '<table><tr><td id="d" rowspan="-1"></td><td id="d1"></td></tr>' +
      '<tr><td id="d2"></td><td id="e" rowspan="x"></td></tr>' +
      '<tr><td id="d3"></td></tr></table>',
  );
  const el = view(node);
  const at = (id: string) => {
    const box = boxOf(el, id);
    return [box.x, box.height];
  };
  // every row of the table's one group, with the other cells beside it
  assert.deepStrictEqual(at('a'), [0, 30]);
  for (const id of ['a1', 'a2', 'a3']) assert.strictEqual(at(id)[0], 20, id);
  // two rows and no more, so the next group starts in the first column
  assert.deepStrictEqual(at('b'), [0, 20]);
  assert.deepStrictEqual([at('b1')[0], at('b2')[0]], [20, 20]);
  assert.deepStrictEqual(at('c'), [20, 30]);
  for (const id of ['c1', 'c2', 'c3']) assert.strictEqual(at(id)[0], 0, id);
  // and the footer's cells are under neither
  assert.deepStrictEqual(
    [at('f'), at('f1')],
    [
      [0, 10],
      [20, 10],
    ],
  );
  assert.deepStrictEqual(
    [at('d'), at('e')],
    [
      [0, 10],
      [20, 10],
    ],
  );
  assert.deepStrictEqual([at('d2')[0], at('d3')[0]], [0, 0]);
});

test("a collapsed table's sides are half its widest outer borders", async () => {
  // CSS Tables 3: along each side, the widest of its rows' borders, where
  // CSS 2.1 took the first row's and let a wider one below spill out of
  // the table, from under its background
  const { node } = await render(
    '<table id="t" style="border-collapse:collapse">' +
      '<tr><td style="padding:0;border-left:150px solid"></td></tr>' +
      '<tr><td style="padding:0;border-right:100px solid"></td></tr></table>',
  );
  assert.strictEqual(boxOf(view(node), 't').width, 75 + 75 + 50);
});

test('empty-cells: hide draws nothing of an empty cell', async () => {
  // CSS 2.1 17.6.1.1: no background of its own or its row's and no
  // borders, where borders are separate; white space collapsed away is
  // nothing, an empty element is something, and collapsed borders are
  // the grid's, which it does not touch
  const { node } = await render(
    '<table style="empty-cells:hide"><tr style="background:#0000ff">' +
      '<td style="background:#ff0000;border:2px solid #ff0000"> </td>' +
      '<td style="background:#00ff00"><span></span></td></tr></table>' +
      '<table style="empty-cells:hide;border-collapse:collapse"><tr>' +
      '<td style="border:2px solid #ff00ff"></td></tr></table>',
  );
  const fills = await fillsOf(view(node));
  const any = (color: string) =>
    fills.some((f) => f.style === parseColor(color));
  assert.ok(!any('#ff0000'), "the empty cell's background and borders");
  assert.ok(any('#00ff00'), 'a cell with an empty element in it is drawn');
  assert.strictEqual(
    fills.filter((f) => f.style === parseColor('#0000ff')).length,
    1,
    "the row's background under the second cell only",
  );
  assert.ok(any('#ff00ff'), 'collapsed borders are drawn');
});

test('a collapsed border on a line between two pixels starts on one', async () => {
  // a grid line at 12.5 carries a 25px border from 0 to 25; rounding the
  // line first and taking a whole half off drew it from 1, and the cell
  // under it showed a pixel wide at the table's edge
  const { node } = await render(
    '<table id="t" style="border-collapse:collapse;table-layout:fixed;' +
      'width:100px"><tr><td style="padding:10px 0"></td>' +
      '<td style="width:50%;padding:10px 0;border-left:25px solid #00ff00;' +
      'border-right:25px solid #00ff00"></td>' +
      '<td style="padding:10px 0"></td></tr></table>',
  );
  const el = view(node);
  const t = boxOf(el, 't');
  const green = (await fillsOf(el)).filter(
    (f) => f.style === parseColor('#00ff00'),
  );
  assert.deepStrictEqual(
    green.map((f) => [f.x - Math.round(t.x), f.w]).sort((a, b) => a[0] - b[0]),
    [
      [0, 25],
      [75, 25],
    ],
  );
});

test('a collapsed border takes the colour a cell is restyled to', async () => {
  // The grid's borders are chosen once for the table, from all that meets
  // on each line (`collapseTable`), and a colour is a restyle in place,
  // which kept the old choice: the cell's border stayed green
  // (CSS2/tables/border-collapse-dynamic-cell-002)
  const { node } = await render(
    '<table style="border-collapse:collapse"><tr>' +
      '<td style="border:10px solid #00ff00">a</td>' +
      '<td id="c" style="border:11px solid #00ff00">b</td></tr></table>',
  );
  const el = view(node);
  const c = findById(el.document, 'c')!;
  await act(async () => {
    c.attribs.style = 'border:11px solid #00ff00;border-color:#ffff00';
    el.touchDocument([
      { type: 'attributes', target: c, attributeName: 'style' },
    ]);
  });
  await act();
  const fills = await fillsOf(el);
  assert.ok(
    fills.some((f) => f.style === parseColor('#ffff00')),
    'the new colour drawn',
  );
});

test('a collapsed border wider than its cells is repainted whole when its colour changes', async () => {
  // css-tables/collapsed-border-overflow-007: a border 100px wide in a table
  // of 20, whose middle 10px alone took the new colour
  const { node } = await render(
    '<!doctype html><style>body{margin:0} .t{display:table;table-layout:fixed;margin-left:40px;' +
      'width:20px;border-collapse:collapse;will-change:transform} .r{display:table-row;height:50px} ' +
      '.c{display:table-cell} .w{border-right:100px solid #ff0000} .done .w{border-right-color:#00ff00}</style>' +
      '<div style="width:100px;height:100px"><div id="t" class="t"><div class="r"><div class="c w"></div>' +
      '<div class="c"></div></div></div></div>',
  );
  const el = view(node);
  const t = findById(el.document, 't')!;
  const damage = (await damageOf(el, () => {
    t.attribs.class = 't done';
    el.touchDocument([
      {
        type: 'attributes',
        target: t,
        attributeName: 'class',
        oldValue: 't',
      },
    ]);
  })) as { x: number; width: number }[];
  assert.ok(damage.length > 0, 'repainted');
  for (const d of damage) {
    assert.ok(d.x <= 0 && d.x + d.width >= 100, `${d.x} ${d.width}`);
  }
});

test('a collapsed border between rows is drawn where the rows part', async () => {
  // a pixel's border is half in each row, and the two halves are what
  // layout leaves them; it was split a whole pixel to the row below, drawn
  // centred on the line all the same, and rounded apart from the table's
  // own place — a pixel over the row above, where a block's line was not
  const { node } = await render(
    '<div style="height:10.4px"></div>' +
      '<table id="t" style="border-collapse:collapse;width:50px"><tr>' +
      '<td style="padding:0;height:18.4px"></td></tr><tr>' +
      '<td style="padding:0;height:18.4px;border-top:1px solid #00ff00">' +
      '</td></tr></table>',
  );
  const el = view(node);
  const t = boxOf(el, 't');
  const green = (await fillsOf(el)).filter(
    (f) => f.style === parseColor('#00ff00'),
  );
  assert.deepStrictEqual(
    green.map((f) => [f.y, f.h]),
    [[Math.round(t.y + 18.4), 1]],
  );
});

test('an image told to be a table cell is inline', async () => {
  // CSS Display 3, 2.4: a table's part is no display a replaced element
  // takes, and it is inline — in a row, wrapped in a cell with what is
  // beside it, and in a block, on the line; they were stacked as blocks
  const { node } = await render(
    '<div style="display:table-row">' +
      '<img id="a" style="display:table-cell;width:15px;height:15px"> ' +
      '<img id="b" style="display:table-cell;width:15px;height:15px"></div>' +
      '<div><img id="c" style="display:table-cell;width:15px;height:15px">' +
      ' <img id="d" style="display:table-row;width:15px;height:15px"></div>',
  );
  const el = view(node);
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => boxOf(el, id));
  assert.strictEqual(b.y, a.y, 'side by side in the row');
  assert.ok(b.x > a.x + a.width, 'a space between them');
  assert.strictEqual(d.y, c.y, 'and on one line in a block');
});

metric('a column group draws its borders where they collapse', async () => {
  const { node } = await render(
    '<table style="border-collapse:collapse"><colgroup ' +
      'style="border-top:3px solid #ff0000"><col><col></colgroup>' +
      '<tr><td>a</td><td>b</td></tr></table>',
  );
  const fills = await fillsOf(view(node));
  assert.strictEqual(
    fills.filter((f) => f.style === parseColor('#ff0000') && f.h === 3).length,
    2,
    'along both of its columns',
  );
});

metric(
  'of two equal collapsed borders a right-to-left table draws the one at its right',
  async () => {
    // between two of the same kind the one further to the inline start
    // wins (CSS 2.1 17.6.2.1), which in a right-to-left table is the right
    const { node } = await render(
      '<style>td{padding:0;width:20px;height:20px}</style>' +
        '<table dir="rtl" style="border-collapse:collapse"><tr>' +
        '<td style="border-left:10px solid #00ff00"></td>' +
        '<td style="border-right:10px solid #ff0000"></td></tr></table>',
    );
    const fills = await fillsOf(view(node));
    const of = (color: string) =>
      fills.filter((f) => f.style === parseColor(color)).length;
    assert.strictEqual(of('#ff0000'), 0, 'the left one loses');
    assert.strictEqual(of('#00ff00'), 1, 'and the right one is drawn');
  },
);

metric(
  'a vertical-lr table collapses the borders of rows side by side across the page',
  async () => {
    // its first row is at its left, and the line between it and the second
    // carries the first's right border and the second's left one, equal,
    // which the first wins as the one nearer the table's block start (CSS
    // 2.1 17.6.2.1): it is laid out as vertical-rl's and put back across,
    // and the line had taken the borders on the rows' other sides
    const { node } = await render(
      '<style>body{margin:0}td{padding:0;width:20px;height:20px}</style>' +
        '<table style="writing-mode:vertical-lr;border-collapse:collapse">' +
        '<tr><td id="a" style="border-right:10px solid #00ff00"></td></tr>' +
        '<tr><td id="b" style="border-left:10px solid #ff0000"></td></tr>' +
        '</table>',
    );
    const el = view(node);
    const fills = await fillsOf(el);
    const of = (color: string) =>
      fills.filter((f) => f.style === parseColor(color));
    assert.strictEqual(of('#ff0000').length, 0, 'the second row loses');
    const green = of('#00ff00');
    assert.strictEqual(green.length, 1, 'one segment');
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    assert.ok(rect('a').x < rect('b').x, 'the first row at the left');
  },
);

metric(
  "a cell's box fills its row, and its content is aligned in it",
  async () => {
    // `vertical-align: middle` moved the whole cell down, so the row showed
    // the table's background above every cell shorter than the row
    const { node } = await render(
      '<table style="border-spacing:0"><tr><td id="s">a</td>' +
        '<td id="t" style="height:100px">b</td></tr></table>',
    );
    const el = view(node);
    const [s, t] = [boxOf(el, 's'), boxOf(el, 't')];
    assert.deepStrictEqual([s.y, s.height], [t.y, t.height]);
    const [line] = linesOf(el, 's');
    assert.ok(line.y > s.y + 30, 'the text is in the middle of the box');
  },
);

metric(
  'a cell with a height of its own centres its content in it',
  async () => {
    // `vertical-align: middle` moves the content in the box a height makes
    // as well: that height is no content, and taken for it, a cell set to
    // 100px kept its text at the top
    const { node } = await render(
      '<table style="border-spacing:0"><tr>' +
        '<td id="t" style="height:100px;padding:0">b</td></tr></table>',
    );
    const el = view(node);
    const t = boxOf(el, 't');
    const [line] = linesOf(el, 't');
    assert.ok(line.y > t.y + 30, `in the middle of the box: ${line.y - t.y}`);
  },
);

const STATIC_IN_CELL =
  '<style>body{margin:0} td{padding:0;height:80px}' +
  '.a{position:absolute;width:10px;height:10px}' +
  '.i{width:36px;height:36px}</style>';

test("an absolute box's static position moves with its cell's content", async () => {
  // CSS 2.1 10.6.4: a box with neither `top` nor `bottom` is where it
  // "would have been in the normal flow", and `vertical-align` moves the
  // flow of a cell down its box. The position is kept from the cell's
  // corner, which stays where the row is, and was left there: a badge on
  // an icon in a `middle` cell stood at the cell's top, 22px above the
  // icon, where Chrome has the two at one height.
  const { node } = await render(
    STATIC_IN_CELL +
      '<table style="border-spacing:0"><tr>' +
      '<td id="middle" style="vertical-align:middle">' +
      '<div id="middle-a" class="a"></div><div class="i"></div></td>' +
      '<td id="bottom" style="vertical-align:bottom">' +
      '<div id="bottom-a" class="a"></div><div class="i"></div></td>' +
      '<td id="top" style="vertical-align:top">' +
      '<div id="top-a" class="a"></div><div class="i"></div></td>' +
      // under the block before it, as it would have been
      '<td id="after" style="vertical-align:middle">' +
      '<div class="i"></div><div id="after-a" class="a"></div></td>' +
      // from a block in the cell, which moved with the rest
      '<td id="inner" style="vertical-align:middle"><div>' +
      '<div id="inner-a" class="a"></div><div class="i"></div></div></td>' +
      // and where the cell is what it is positioned against
      '<td id="own" style="vertical-align:middle;position:relative">' +
      '<div id="own-a" class="a"></div><div class="i"></div></td>' +
      '</tr></table>',
  );
  const el = view(node);
  const down = (id: string) => boxOf(el, `${id}-a`).y - boxOf(el, id).y;
  // 80px of cell around 36 of content: 22 above it in the middle, 44 at
  // the bottom
  assert.strictEqual(down('middle'), 22, 'in the middle');
  assert.strictEqual(down('bottom'), 44, 'at the bottom');
  assert.strictEqual(down('top'), 0, 'at the top');
  assert.strictEqual(down('after'), 22 + 36, 'after a block');
  assert.strictEqual(down('inner'), 22, 'in a block of the cell');
  assert.strictEqual(down('own'), 22, 'against the cell itself');
});

test('a cell laid out again moves its static positions once', async () => {
  // A table's cells are laid out each time the table is, which a pass
  // does more than once for one that is measured before it is placed: in
  // an inline-block, a float, a flex item, a cell of another table, an
  // absolute box. Each layout of a cell sets its static positions anew,
  // and they go down with its content once, by what the last layout
  // moved it.
  const table = (id: string) =>
    `<table style="border-spacing:0"><tr><td id="${id}" ` +
    'style="vertical-align:bottom">' +
    `<div id="${id}-a" class="a"></div><div class="i"></div></td></tr></table>`;
  const { node } = await render(
    STATIC_IN_CELL +
      `<div style="display:inline-block">${table('inline-block')}</div>` +
      `<div style="float:left">${table('float')}</div>` +
      `<div style="clear:both;display:flex"><div>${table('flex')}</div></div>` +
      `<div style="display:grid">${table('grid')}</div>` +
      '<table style="border-spacing:0"><tr><td style="height:auto">' +
      `<table style="border-spacing:0"><tr><td style="height:auto">` +
      `${table('nested')}</td></tr></table></td></tr></table>` +
      '<div style="position:relative"><div style="position:absolute">' +
      `${table('absolute')}</div></div>`,
  );
  const el = view(node);
  for (const id of [
    'inline-block',
    'float',
    'flex',
    'grid',
    'nested',
    'absolute',
  ]) {
    assert.strictEqual(boxOf(el, id).height, 80, `${id}: the cell`);
    assert.strictEqual(
      boxOf(el, `${id}-a`).y - boxOf(el, id).y,
      44,
      `${id}: at the bottom, and no further`,
    );
  }
});

metric(
  "a static position in a cell's line goes where the line went",
  async () => {
    // In a line it is found from the line (`staticPositions`), and kept
    // from the cell's corner all the same: on the line where the box is
    // inline-level, under it where it would have broken it, in an inline
    // box or not — and on the row's baseline with the line hung from it.
    const { node } = await render(
      STATIC_IN_CELL +
        '<style>td{font:16px/20px sans-serif}</style>' +
        '<table style="border-spacing:0"><tr>' +
        '<td id="on" style="vertical-align:middle">' +
        'text <span id="on-a" class="a"></span> more</td>' +
        '<td id="under" style="vertical-align:middle"><span>in <b>a span ' +
        '<span id="under-a" class="a" style="display:block"></span></b>' +
        '</span> tail</td></tr></table>' +
        '<table style="border-spacing:0"><tr>' +
        '<td style="vertical-align:baseline;font-size:40px;' +
        'line-height:50px">Big</td>' +
        '<td id="hung" style="vertical-align:baseline">' +
        '<div id="hung-a" class="a"></div>small</td></tr></table>',
    );
    const el = view(node);
    const down = (id: string) => boxOf(el, `${id}-a`).y - boxOf(el, id).y;
    // a 20px line in the middle of 80: 30 above it
    assert.strictEqual(down('on'), 30, 'on its line');
    assert.strictEqual(down('under'), 30 + 20, 'under the line it breaks');
    const [line] = linesOf(el, 'hung');
    const lift = line.y - boxOf(el, 'hung').y;
    assert.ok(lift > 10, `the line hangs from the row's baseline: ${lift}`);
    assert.strictEqual(down('hung'), lift, 'and the box at its top');
  },
);

metric("a caption is outside the table's border, above or below", async () => {
  const { node } = await render(
    '<table id="t" style="border:5px solid #0000ff"><caption id="c">' +
      'Title</caption><tr><td>x</td></tr></table>' +
      '<table id="u" style="border:5px solid #00ff00"><caption id="d" ' +
      'style="caption-side:bottom">Note</caption><tr><td>y</td></tr></table>',
  );
  const el = view(node);
  const [t, c, u, d] = ['t', 'c', 'u', 'd'].map((id) => boxOf(el, id));
  const fills = await fillsOf(el);
  const blue = fills.filter((f) => f.style === parseColor('#0000ff'));
  const green = fills.filter((f) => f.style === parseColor('#00ff00'));
  const top = Math.min(...blue.map((f) => f.y));
  assert.ok(
    top >= Math.round(c.y + c.height),
    'the border is below the caption',
  );
  // (a border box is painted from a rounded top at a rounded-up height)
  const bottom = Math.max(...green.map((f) => f.y + f.h));
  assert.ok(bottom <= Math.round(d.y) + 1, 'and above a caption at the bottom');
  // an auto table is at least as wide as its caption's longest word
  assert.strictEqual(c.width, t.width);
  assert.ok(d.y + d.height <= u.y + u.height, 'the box holds its caption');
});

test("a table's border, frame and rules give it and its cells HTML's borders", async () => {
  // HTML 15.3.8: `border` is the table's width, 1px where it parses to no
  // non-negative integer, outset with its cells inset where it is not zero;
  // `rules` collapses the borders, hides the table's, and draws its lines
  // on the cells, the rows or the groups; `frame` says which sides show
  const { node } = await render(
    '<table id="a" border><tr><td id="ac">x</td></tr></table>' +
      '<table id="b" border="0foo"><tr><td id="bc">x</td></tr></table>' +
      '<table id="c" border="-1"><tr><td id="cc">x</td></tr></table>' +
      '<table id="d" rules="NONE" border="2"><tr><td id="dc">x</td></tr></table>' +
      '<table id="e" rules="cols"><tr><td id="ec">x</td></tr></table>' +
      '<table id="f" rules="rows" border="1"><tr id="fr"><td id="fc">x</td></tr></table>' +
      '<table id="g" frame="lhs" border="3"><tr><td>x</td></tr></table>',
  );
  const el = view(node);
  type Sides = {
    borderTopWidth: number;
    borderLeftWidth: number;
    borderTopStyle: string;
    borderLeftStyle: string;
    borderCollapse: string;
  };
  const s = (id: string) =>
    (boxOf(el, id) as unknown as { style: Sides }).style;
  // a side's width as it is used, none where its style draws none
  const used = (width: number, style: string) =>
    style === 'none' || style === 'hidden' ? 0 : width;
  const look = (id: string) => {
    const st = s(id);
    return `${used(st.borderTopWidth, st.borderTopStyle)} ${st.borderTopStyle} ${used(st.borderLeftWidth, st.borderLeftStyle)} ${st.borderLeftStyle}`;
  };
  assert.strictEqual(look('a'), '1 outset 1 outset', 'a bare border is 1px');
  assert.strictEqual(look('ac'), '1 inset 1 inset', 'and its cells inset');
  assert.strictEqual(
    look('b'),
    '0 none 0 none',
    'one that parses to zero is none',
  );
  assert.strictEqual(look('bc'), '0 none 0 none', 'and its cells have none');
  assert.strictEqual(look('c'), '1 outset 1 outset', 'a negative one is 1px');
  assert.strictEqual(
    look('d'),
    '2 outset 2 outset',
    'rules leave a border outset',
  );
  assert.strictEqual(s('d').borderCollapse, 'collapse', 'and collapse it');
  assert.strictEqual(look('dc'), '0 none 0 none', 'rules=none draws no lines');
  assert.strictEqual(
    look('e'),
    '0 hidden 0 hidden',
    'and with no border hide it',
  );
  assert.strictEqual(look('ec'), '0 none 1 solid', 'cols are the inline sides');
  assert.strictEqual(look('fr'), '1 solid 0 none', 'rows are the rows');
  assert.strictEqual(look('fc'), '0 none 0 none', 'and none of the cells');
  assert.strictEqual(look('g'), '0 hidden 3 outset', 'lhs shows the left');
});

test("a table's border and its cells' are in their own colour, and its rows' and groups' their table's", async () => {
  // HTML 15.3.8 gives a table no grey of its own: what the `border`
  // attribute draws is in the table's colour and its cells', as any border
  // is (WPT table-bordercolor-default, table-border-3q, table-border-3s)
  const { node } = await render(
    '<div style="color: teal"><table id="t" border="1"><thead id="h" ' +
      'style="border-style: solid; border-width: 2px"><tr><td id="c" ' +
      'style="color: red">x</td></tr></thead></table></div>',
  );
  const el = view(node);
  const read = (id: string, prop: string) =>
    el.computedStyle(findById(el.document, id)!)![prop];
  assert.strictEqual(read('t', 'border-top-color'), 'rgb(0, 128, 128)');
  assert.strictEqual(read('h', 'border-top-color'), 'rgb(0, 128, 128)');
  assert.strictEqual(read('c', 'border-top-color'), 'rgb(255, 0, 0)');
});

test("a collapsed table's parts read the border widths they compute to, not their share of the grid's", async () => {
  // what layout gives a cell of a collapsing table is half the border its
  // grid draws, none at a hidden edge, and a row or a group none at all
  // (CSS 2.1 17.6.2); `getComputedStyle` reads the computed widths, as
  // browsers do
  const { node } = await render(
    '<table id="t" rules="all"><tbody id="g"><tr id="r"><td id="c">x</td></tr>' +
      '</tbody></table>' +
      '<table rules="rows"><tr id="w"><td>x</td></tr></table>',
  );
  const el = view(node);
  const read = (id: string, prop: string) =>
    el.computedStyle(findById(el.document, id)!)![prop];
  assert.strictEqual(read('c', 'border-top-width'), '1px', 'a cell');
  assert.strictEqual(read('c', 'border-left-width'), '1px', 'at a hidden edge');
  assert.strictEqual(read('t', 'border-top-style'), 'hidden');
  assert.strictEqual(read('t', 'border-top-width'), '0px');
  assert.strictEqual(read('w', 'border-top-width'), '1px', 'a row its rule');
  assert.strictEqual(read('w', 'border-left-width'), '0px');
});

test('a dimension attribute is digits, a fraction and a percent, and a table and a cell take no zero', async () => {
  // HTML 2.3.4.4, "rules for parsing dimension values", and 15.3.8's
  // "maps to the dimension property (ignoring zero)"
  const { node } = await render(
    '<style>td{padding:0}table{border-spacing:0}</style>' +
      '<table id="t" width="0"><tr><td id="w">wide words</td></tr></table>' +
      '<table><tr><td id="a" width="50 %">x</td><td id="b" width="+80">x</td>' +
      '<td id="c" width="20.5e3">x</td></tr></table>' +
      '<table><tr id="r" height="40"><td>x</td></tr></table>' +
      '<div style="width:200px"><table width="50%"><tr><td id="p">x</td>' +
      '</tr></table></div>',
  );
  const el = view(node);
  assert.strictEqual(
    boxOf(el, 't').width,
    boxOf(el, 'w').width,
    'width=0 is auto, as wide as its words',
  );
  assert.strictEqual(boxOf(el, 'a').width, 50, 'a space ends the number');
  assert.ok(boxOf(el, 'b').width < 80, 'a sign is no number');
  assert.strictEqual(
    boxOf(el, 'c').width,
    20.5,
    'nor is an exponent part of one',
  );
  assert.strictEqual(boxOf(el, 'r').height, 40, "a row's height is its own");
  assert.strictEqual(boxOf(el, 'p').width, 100, 'a percent is one');
});

metric("a table's width includes its borders", async () => {
  // HTML's rendering rules give tables `box-sizing: border-box`, so mail's
  // `<table width="600" border="1">` is 600 pixels wide, borders and all
  const { node } = await render(
    '<table id="t" style="width:200px;border:10px solid;border-spacing:0">' +
      '<tr><td>x</td></tr></table>',
  );
  const t = boxOf(view(node), 't');
  assert.strictEqual(t.width, 200);
});

metric(
  'a fixed table takes its columns from its <col>s and its first row',
  async () => {
    // CSS 2.1 17.5.2.1: a column's width sets it; else a first-row cell's
    // border box does; the rest share what is left
    const { node } = await render(
      '<table style="table-layout:fixed;width:400px;border-spacing:0">' +
        '<col style="width:100px"><col><col>' +
        '<tr><td id="a">a</td><td id="b" style="width:80px;padding:0 10px">' +
        'b</td><td id="c">c</td></tr>' +
        '<tr><td>a</td><td style="width:300px">wide, but not the first row' +
        '</td><td>c</td></tr></table>',
    );
    const el = view(node);
    const [a, b, c] = ['a', 'b', 'c'].map((id) => boxOf(el, id));
    assert.strictEqual(a.width, 100, 'the column sets the first');
    assert.strictEqual(b.width, 100, "the cell's border box the second");
    assert.strictEqual(c.width, 200, 'and the third takes the rest');
  },
);

metric(
  "a fixed table of `width: auto` is laid out by its content, and a table's min-width widens its columns",
  async () => {
    const { node } = await render(
      '<table id="t" style="table-layout:fixed;border-spacing:0">' +
        '<tr><td id="a" style="padding:0">word</td></tr></table>' +
        '<table style="min-width:300px;border-spacing:0">' +
        '<tr><td id="b" style="padding:0"></td></tr></table>',
    );
    const el = view(node);
    const [t, a, b] = ['t', 'a', 'b'].map((id) => boxOf(el, id));
    assert.ok(t.width < 100, `as wide as its word: ${t.width}`);
    assert.strictEqual(a.width, t.width);
    assert.strictEqual(b.width, 300, 'an empty cell as wide as the table');
  },
);

metric(
  'border-spacing takes a length for the columns and one for the rows',
  async () => {
    const { node } = await render(
      '<table id="t" style="border-spacing:2px 10px;border:none">' +
        '<tr><td id="a" style="padding:0">a</td><td id="b" style="padding:0">' +
        'b</td></tr><tr><td id="c" style="padding:0">c</td></tr></table>',
    );
    const el = view(node);
    const [t, a, b, c] = ['t', 'a', 'b', 'c'].map((id) => boxOf(el, id));
    assert.strictEqual(a.x - t.x, 2, 'the columns 2 apart');
    assert.strictEqual(b.x - (a.x + a.width), 2);
    assert.strictEqual(a.y - t.y, 10, 'the rows 10');
    assert.strictEqual(c.y - (a.y + a.height), 10);
  },
);

metric(
  'a row or a row group that is a layer is painted among them, where it is moved to and as faint',
  async () => {
    // its background as much as its cells, and a row group's rows'; as
    // Chrome draws them
    const { node, result } = await render(
      '<style>body{margin:0;background:#ffffff}table{border-spacing:0}' +
        'td{padding:0;width:40px;height:40px}i{position:absolute;width:40px;' +
        'height:40px;background:#ff0000}div{height:80px}</style>' +
        '<div><i style="left:100px"></i><table><tr style="position:relative;' +
        'left:100px;background:#00ff00"><td></td></tr></table></div>' +
        '<div><i style="left:100px"></i><table><tbody style="position:relative;' +
        'left:100px"><tr style="background:#00ff00"><td></td></tr></tbody>' +
        '</table></div>' +
        '<table><tr style="opacity:.5;background:#0000ff"><td></td></tr></table>' +
        '<table><tr style="position:relative;z-index:-1;background:#0000ff">' +
        '<td></td></tr></table>',
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    const at = (x: number, y: number, colour: string, message: string) =>
      expectPixel(result.ctx, abs.x + x, abs.y + y, colour, { message });
    await at(120, 20, '#00ff00', 'a relative row, over what is before it');
    await at(20, 20, '#ffffff', 'and not where it was');
    await at(120, 100, '#00ff00', "a relative row group's row");
    await at(20, 180, '#8080ff', 'a faded row');
    await at(20, 220, '#0000ff', 'and one below the flow');
  },
);

metric("a column's background is painted under its cells", async () => {
  // CSS 2.1 17.5.1: a column box is laid out nowhere, and its background
  // covers the cells that start in it, over the table's and under theirs
  const { node } = await render(
    '<table style="border-spacing:0;background:#0000ff">' +
      '<col><col style="background:#ff0000">' +
      '<tr><td>a</td><td id="b">b</td></tr>' +
      '<tr><td>a</td><td id="c" style="background:#00ff00">c</td></tr>' +
      '</table>',
  );
  const el = view(node);
  const fills = await fillsOf(el);
  const red = fills.filter((f) => f.style === parseColor('#ff0000'));
  const b = boxOf(el, 'b');
  const c = boxOf(el, 'c');
  assert.deepStrictEqual(
    red.map((f) => [f.x, f.y, f.w, f.h]),
    [
      [b.x, b.y, b.width, b.height],
      [c.x, c.y, c.width, c.height],
    ].map(([x, y, w, h]) => [
      Math.round(x),
      Math.round(y),
      Math.round(x + w) - Math.round(x),
      Math.round(y + h) - Math.round(y),
    ]),
    "one fill a cell, the cells' own",
  );
  const order = fills.map((f) => f.style);
  assert.ok(
    order.indexOf(parseColor('#0000ff')) <
      order.indexOf(parseColor('#ff0000')) &&
      order.indexOf(parseColor('#ff0000')) <
        order.indexOf(parseColor('#00ff00')),
    "over the table's, under a cell's own",
  );
});

metric(
  "a column's writing mode does not apply, and its background is painted",
  async () => {
    // CSS Writing Modes 4, 2.1: `writing-mode` applies to no column or
    // column group, which a vertical one made the root of a flow of its
    // own: the group's columns went into its frame, where the table found
    // none of them, and their backgrounds were drawn nowhere (WPT's
    // table-progression-htb-002)
    const { node } = await render(
      '<table style="border-spacing:0">' +
        '<colgroup style="writing-mode:vertical-rl">' +
        '<col style="background:#ff0000">' +
        '<col style="writing-mode:vertical-lr;background:#0000ff">' +
        '</colgroup>' +
        '<tr><td id="a">a</td><td id="b">b</td></tr></table>',
    );
    const el = view(node);
    const fills = await fillsOf(el);
    const at = (color: string) =>
      fills
        .filter((f) => f.style === parseColor(color))
        .map((f) => [f.x, f.y, f.w, f.h]);
    const rect = (id: string) => {
      const box = boxOf(el, id);
      return [
        Math.round(box.x),
        Math.round(box.y),
        Math.round(box.x + box.width) - Math.round(box.x),
        Math.round(box.y + box.height) - Math.round(box.y),
      ];
    };
    assert.deepStrictEqual(at('#ff0000'), [rect('a')], 'the column under a');
    assert.deepStrictEqual(at('#0000ff'), [rect('b')], 'the second under b');
  },
);

metric('a row spans its columns, not the spacing round them', async () => {
  // CSS 2.1 17.5.1: in the separated borders model a row's edges are its
  // cells', and a group's are its rows' — the spacing is the table's
  const { node } = await render(
    '<table id="t" style="border-spacing:10px;border:none">' +
      '<tbody id="g"><tr id="r"><td id="a">a</td><td id="b">b</td></tr>' +
      '</tbody></table>',
  );
  const el = view(node);
  const [t, g, r, a, b] = ['t', 'g', 'r', 'a', 'b'].map((id) => boxOf(el, id));
  assert.strictEqual(r.x - t.x, 10, 'the spacing before it outside it');
  assert.strictEqual(r.x, a.x);
  assert.strictEqual(r.x + r.width, b.x + b.width, 'and the spacing after');
  assert.deepStrictEqual([g.x, g.width], [r.x, r.width], 'its group the same');
});

metric(
  'visibility: collapse takes a row out of its table, and its spacing',
  async () => {
    // CSS 2.1 17.5.5: the row has sized the columns with the rest, and takes
    // no room; its cells inherit the value, and are not drawn
    const { node } = await render(
      '<table id="t" style="border-spacing:2px 10px;border:none">' +
        '<tr><td id="a" style="padding:0">a</td></tr>' +
        '<tr style="visibility:collapse"><td id="b" ' +
        'style="padding:0;background:#ff0000">a much wider cell</td></tr>' +
        '<tr><td id="c" style="padding:0">c</td></tr></table>',
    );
    const el = view(node);
    const [t, a, b, c] = ['t', 'a', 'b', 'c'].map((id) => boxOf(el, id));
    assert.strictEqual(
      c.y - (a.y + a.height),
      10,
      'one spacing where two were',
    );
    assert.strictEqual(t.height, 10 + a.height + 10 + c.height + 10);
    assert.ok(
      a.width > 50,
      `the column as wide as the row taken out: ${a.width}`,
    );
    assert.strictEqual(a.width, b.width);
    const fills = await fillsOf(el);
    assert.ok(
      !fills.some((f) => f.style === parseColor('#ff0000')),
      'its cell not drawn',
    );
  },
);

metric(
  'a row group of visibility: collapse takes its rows out, whatever they say of themselves, and a height of its own goes with them',
  async () => {
    // CSS 2.1 17.5.5: a row in a group taken out is taken out, and its
    // cells are not drawn (css-tables/visibility-collapse-row-group-001).
    // And what a table's own height gave the rows taken out goes with them,
    // as Blink and Gecko have it: 150px shared among three rows of 50 is
    // 100px with one taken out (visibility-collapse-row-004)
    const { node } = await render(
      '<table id="t" style="border-spacing:0">' +
        '<tbody style="visibility:collapse"><tr style="visibility:visible">' +
        '<td style="padding:0;height:30px;background:#ff0000">a</td></tr>' +
        '</tbody><tr><td id="c" style="padding:0;height:20px">c</td></tr>' +
        '</table>' +
        '<table id="u" style="border-spacing:0;height:150px">' +
        '<tr><td style="padding:0">a</td></tr>' +
        '<tr style="visibility:collapse"><td style="padding:0">b</td></tr>' +
        '<tr><td style="padding:0">c</td></tr></table>',
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 't').height, 20, 'the group taken out');
    assert.strictEqual(boxOf(el, 'u').height, 100, 'a third of 150 gone');
    const fills = await fillsOf(el);
    assert.ok(
      !fills.some((f) => f.style === parseColor('#ff0000')),
      'its cell not drawn',
    );
  },
);

metric(
  'visibility: collapse takes a column out, and changes no row',
  async () => {
    // Its cells are laid out at the width they had, so a row is as tall as
    // it was, and are not drawn; the columns after it close up
    const row = (id: string, collapse: string) =>
      `<table id="t${id}" style="border-spacing:0;width:100px">` +
      `<col><col${collapse}><col>` +
      `<tr id="r${id}"><td id="a${id}">a</td>` +
      `<td id="b${id}" style="background:#ff0000">one two three` +
      ` four</td><td id="c${id}">c</td></tr></table>`;
    const { node } = await render(
      row('1', '') + row('2', ' style="visibility:collapse"'),
    );
    const el = view(node);
    const box = (id: string) => boxOf(el, id);
    const lines = (id: string) =>
      (box(id) as LaidBox & { lines: unknown[] | null }).lines?.length ?? 0;
    assert.ok(lines('b1') > 1 && lines('b2') === lines('b1'), 'wrapped alike');
    assert.strictEqual(box('r2').height, box('r1').height, 'as tall as it was');
    assert.strictEqual(box('c2').x, box('a2').x + box('a2').width, 'closed up');
    assert.strictEqual(box('t2').width, box('t1').width - box('b1').width);
    const fills = await fillsOf(el);
    const red = fills.filter((f) => f.style === parseColor('#ff0000'));
    assert.strictEqual(red.length, 1, "the first table's cell only");
  },
);

metric(
  'a cell spanning a column taken out is clipped to the ones left',
  async () => {
    // CSS 2.1 17.5.5: laid out across all its columns, moved left by the one
    // taken out, which cuts out what was in it
    const { node } = await render(
      '<table style="border-spacing:0"><col style="width:50px">' +
        '<col style="visibility:collapse;width:30px"><col style="width:40px">' +
        '<tr><td id="a" style="padding:0">a</td>' +
        '<td id="s" colspan="2" style="padding:0">x</td></tr>' +
        '<tr><td style="padding:0"></td><td style="padding:0"></td>' +
        '<td id="c" style="padding:0">c</td></tr></table>',
    );
    const el = view(node);
    const [a, s, c] = ['a', 's', 'c'].map((id) => boxOf(el, id));
    assert.strictEqual(s.x, a.x + a.width, 'over the column left');
    assert.strictEqual(s.width, c.width);
    const lines = (s as LaidBox & { lines: { texts: { drawX: number }[] }[] })
      .lines;
    assert.strictEqual(lines[0].texts[0].drawX, s.x - 30, 'its text cut');
  },
);

metric("a table's height is shared among its rows", async () => {
  // CSS 2.1 17.5.3: the height is a least height, and what the rows come
  // short of it goes to them; `max-height` holds it back
  const { node } = await render(
    '<table style="height:200px;border-spacing:0"><tr><td id="a">x</td></tr>' +
      '<tr><td id="b">y</td></tr></table>' +
      '<table style="height:300px;max-height:100px;border-spacing:0">' +
      '<tr><td id="c">z</td></tr></table>',
  );
  const el = view(node);
  const [a, b, c] = ['a', 'b', 'c'].map((id) => boxOf(el, id));
  assert.ok(
    Math.abs(a.height + b.height - 200) < 0.01,
    `${a.height} ${b.height}`,
  );
  assert.ok(Math.abs(a.height - b.height) < 0.01, 'in proportion');
  assert.ok(Math.abs(c.height - 100) < 0.01, `clamped: ${c.height}`);
});

test('a table set shorter than its rows is as tall as they are', async () => {
  // CSS 2.1 17.5.3: a table's height is a least one. Taken as the table's
  // height it ended its background over its rows, and a float after it
  // went up beside them.
  const { node } = await render(
    '<div id="t" style="display:table;width:50px;height:10px">' +
      '<div style="height:100px"></div></div>',
  );
  assert.strictEqual(boxOf(view(node), 't').height, 100);
});

metric(
  'table cells in an inline box are an inline table, with the spaces either side of it',
  async () => {
    // CSS 2.1 17.2.1: the anonymous table around them is inline-level,
    // and sits in the line as an inline-block would, the white space
    // around it kept
    const { node } = await render(
      '<p id="p" style="margin:0"><span>a<span id="c" style="display:table-cell">' +
        'b</span> c</span></p>',
    );
    const el = view(node);
    assert.strictEqual(el.textContent(), 'ab c', 'the space after it kept');
    const [line] = linesOf(el, 'p');
    assert.strictEqual(line.atomics.length, 1, 'the table is on the line');
  },
);

metric(
  'text beside a block in an anonymous table cell is laid out',
  async () => {
    // the cell the table fix-up makes is a block container like another, and
    // wraps the text in an anonymous block (CSS 2.1 9.2.1.1)
    const { node } = await render(
      '<p>a<span id="t" style="display:inline-table">bcd' +
        '<span style="display:block">x</span></span>e</p>' +
        '<p>a<span id="u" style="display:inline-table">bcd</span>e</p>',
    );
    const el = view(node);
    const [t, u] = [boxOf(el, 't'), boxOf(el, 'u')];
    assert.ok(
      Math.abs(t.width - u.width) < 0.5,
      `${t.width} wide, as ${u.width}`,
    );
    assert.ok(t.height > u.height, 'and a line taller, for the block');
    assert.ok(
      linesOf(el, 't').some((line) => line.texts.length > 0 && line.y === t.y),
      'its text on its first line',
    );
  },
);

metric("a footer group's rows come last wherever it stands", async () => {
  const { node } = await render(
    '<table><thead><tr><td id="h">h</td></tr></thead>' +
      '<tfoot><tr><td id="f">f</td></tr></tfoot>' +
      '<tbody><tr><td id="b">b</td></tr></tbody></table>',
  );
  const el = view(node);
  const [h, f, b] = ['h', 'f', 'b'].map((id) => boxOf(el, id).y);
  assert.ok(h < b && b < f, 'header, body, footer');
});

metric(
  'a table cell is as tall as its content, whatever height it sets',
  async () => {
    // CSS 2.1 17.5.3: a cell's height is a least one
    const { node } = await render(
      '<table style="border-spacing:0"><tr>' +
        '<td id="a" height="4" style="padding:0">text</td>' +
        '<td id="b" style="height:4px;padding:0"></td></tr></table>',
    );
    const el = view(node);
    const [a, b] = [boxOf(el, 'a'), boxOf(el, 'b')];
    assert.ok(a.height > 12, `a line tall: ${a.height}`);
    assert.strictEqual(b.height, a.height, 'and so is its row');
  },
);

test("a cell's height is of the box its box-sizing names, and its min-height is none", async () => {
  // CSS 2.1 17.5.3: a cell's height is a least one, and `box-sizing` says
  // of which box. Blink's `ComputeRowData` takes the greater of the height
  // and the padding and border for a border-box cell, the two added for any
  // other, and leaves the cell's `min-height` and `max-height` out of it.
  // The padding went on top of a border-box height a second time, and a
  // row that should have been 80px was 100px.
  const cell = (id: string, style: string) =>
    `<table><tr id="${id}"><td style="${style}">` +
    '<div style="height:20px"></div></td><td></td></tr></table>';
  const { node } = await render(
    '<style>body{margin:0} table{border-spacing:0} td{padding:0}</style>' +
      cell('a', 'height:80px;box-sizing:border-box;padding:10px 0') +
      cell('b', 'height:80px;padding:10px 0') +
      cell(
        'c',
        'height:30px;box-sizing:border-box;padding:10px 0;border:5px solid',
      ) +
      '<table><tr id="d"><td style="height:10px;box-sizing:border-box;' +
      'padding:10px 0"></td></tr></table>' +
      cell('e', 'min-height:100px') +
      cell(
        'f',
        'height:80px;box-sizing:border-box;padding:10px 0;min-height:120px',
      ) +
      cell(
        'g',
        'height:80px;box-sizing:border-box;padding:10px 0;max-height:40px',
      ),
  );
  const el = view(node);
  const height = (id: string) => boxOf(el, id).height;
  assert.strictEqual(height('a'), 80, 'the padding inside the height');
  assert.strictEqual(height('b'), 100, 'and outside it, for a content box');
  assert.strictEqual(height('c'), 50, 'its content and padding and border');
  assert.strictEqual(height('d'), 20, 'its padding, set shorter than it');
  assert.strictEqual(height('e'), 20, 'no min-height');
  assert.strictEqual(height('f'), 80, 'no min-height over a height');
  assert.strictEqual(height('g'), 80, 'and no max-height under one');
});

metric(
  "a table's parts take no margins, and a cell's width keeps within min and max",
  async () => {
    // CSS 2.1 8.3: margins apply to no part of a table but its caption; and
    // a cell's `min-width` and `max-width` hold it, as in every browser
    const { node } = await render(
      '<style>td{padding:0} table{border-spacing:0}</style>' +
        '<table id="t"><tr><td id="c" style="margin:50px">x</td></tr></table>' +
        '<div style="display:table"><div style="display:table-row">' +
        '<div id="max" style="display:table-cell;width:300px;max-width:100px;height:10px"></div>' +
        '</div></div>' +
        '<div style="display:table"><div style="display:table-row">' +
        '<div id="min" style="display:table-cell;min-width:80px;height:10px"></div>' +
        '</div></div>',
    );
    const el = view(node);
    const [t, c] = [boxOf(el, 't'), boxOf(el, 'c')];
    assert.strictEqual(c.x, t.x, 'at the start of its table');
    assert.strictEqual(c.y, t.y, 'at its top');
    assert.strictEqual(boxOf(el, 'max').width, 100);
    assert.strictEqual(boxOf(el, 'min').width, 80);
  },
);

test("a cell's length limits hold what it asks of its column, and it is laid out as wide as its columns", async () => {
  // CSS Tables 3, 3.8.2: a cell asks of its column its content within its
  // limits, `max(min-width, min-content, min(max-width, max-content))`,
  // and Blink holds the min-content to the `max-width` too. A `max-width`
  // held no column, and a `min-width` set one as a `width` would; and the
  // cell was laid out held to its limits whatever its columns came to,
  // where it is as wide as they are (3.10.2). Each number here is
  // Chrome's.
  const { node } = await render(
    '<style>body{margin:0} table{border-spacing:0} td{padding:0}' +
      '.w{width:100px;height:10px} .f{float:left;width:40px;height:10px}' +
      '</style>' +
      // content wider than the limit
      '<table><tr><td id="a" style="max-width:50px">' +
      '<div class="w" style="width:200px"></div></td></tr></table>' +
      // content that can be 40 wide and would be 80, laid out in 50
      '<table><tr><td id="b" style="max-width:50px"><div id="b1">' +
      '<div class="f"></div><div class="f"></div></div></td></tr></table>' +
      // and given its share of a wider table by that 50
      '<table style="width:600px"><tr><td id="c" style="max-width:50px">' +
      '<div id="c1"><div class="f"></div><div class="f"></div></div></td>' +
      '<td id="c2"><div class="w"></div></td></tr></table>' +
      // a column wider than the limit, which the cell fills
      '<table><tr><td style="max-width:50px"><div id="d1" style="height:10px">' +
      '</div></td></tr><tr><td><div class="w" style="width:200px"></div>' +
      '</td></tr></table>' +
      // beside a narrower width
      '<table><tr><td id="e" style="width:30px;max-width:50px">' +
      '<div class="w" style="width:200px"></div></td></tr></table>' +
      // with its padding in
      '<table><tr><td id="f" style="max-width:50px;padding:0 10px">' +
      '<div id="f1"><div class="f"></div><div class="f"></div></div>' +
      '</td></tr></table>' +
      // across two columns
      '<table><tr><td colspan="2" style="max-width:50px">' +
      '<div class="w" style="width:300px"></div></td></tr><tr>' +
      '<td id="g1"><div class="w" style="width:10px"></div></td>' +
      '<td><div class="w" style="width:10px"></div></td></tr></table>' +
      // a percentage width, which a length limit does not hold
      '<table style="width:600px"><tr>' +
      '<td id="h" style="width:50%;max-width:100px"></td><td></td></tr>' +
      '</table>' +
      // a limit under the least width, raised to it
      '<table style="width:600px"><tr>' +
      '<td id="k" style="max-width:50px;min-width:80px">' +
      '<div class="w" style="width:200px"></div></td>' +
      '<td><div class="w" style="width:160px"></div></td></tr></table>' +
      // a least width alone, which sets no width
      '<table style="width:600px"><tr><td id="m" style="min-width:100px">' +
      '<div class="w" style="width:10px"></div></td>' +
      '<td><div class="w"></div></td></tr></table>' +
      // and a width of the border box, which padding does not add to
      '<table style="width:600px"><tr><td id="n" style="' +
      'box-sizing:border-box;width:100px;padding:0 20px"></td>' +
      '<td><div class="w"></div></td></tr></table>',
    700,
  );
  const el = view(node);
  const across = (id: string) => [boxOf(el, id).x, boxOf(el, id).width];
  assert.strictEqual(boxOf(el, 'a').width, 50, 'the limit, not its content');
  assert.strictEqual(boxOf(el, 'b').width, 50);
  assert.strictEqual(boxOf(el, 'b1').width, 50, 'and its content is too');
  assert.deepStrictEqual(across('c'), [0, 200], 'a share by 50 of 150');
  assert.strictEqual(boxOf(el, 'c1').width, 200, 'and laid out in it');
  assert.deepStrictEqual(across('c2'), [200, 400]);
  assert.strictEqual(boxOf(el, 'd1').width, 200, 'as wide as its column');
  assert.strictEqual(boxOf(el, 'e').width, 50, 'its content, held');
  assert.strictEqual(boxOf(el, 'f').width, 70);
  assert.deepStrictEqual(across('f1'), [10, 50]);
  assert.strictEqual(boxOf(el, 'g1').width, 25, 'half of 50');
  assert.strictEqual(boxOf(el, 'h').width, 300, 'half the table');
  assert.strictEqual(boxOf(el, 'k').width, 200, 'a share by 80 of 240');
  assert.strictEqual(boxOf(el, 'm').width, 300, 'a share by 100 of 200');
  assert.strictEqual(boxOf(el, 'n').width, 100);
});

test("a fixed table's cell is held to a length max-width, and a min-width does not set its column", async () => {
  // A fixed table does not measure its cells' content (CSS Tables 3,
  // 3.8.3): a first-row cell's `width` sets its column, within a length
  // `max-width` that its `min-width` raises, and the `min-width` does
  // nothing else, on a cell or on a column, as in Blink. The `max-width`
  // was not read, and a `min-width` held the cell's content where the
  // column did not. Each number here is Chrome's.
  const { node } = await render(
    '<style>body{margin:0} table{border-spacing:0;table-layout:fixed;' +
      'width:600px} td{padding:0}</style>' +
      '<table><tr><td id="p" style="width:300px;max-width:100px">' +
      '<div id="p1" style="height:10px"></div></td>' +
      '<td id="p2" style="min-width:400px"><div id="p3" style="height:10px">' +
      '</div></td><td></td></tr></table>' +
      '<table><tr>' +
      '<td id="q" style="width:300px;max-width:100px;min-width:200px"></td>' +
      '<td id="q2" style="width:50%;max-width:100px"></td><td></td></tr>' +
      '</table>' +
      '<table><col style="min-width:400px"><col><col>' +
      '<tr><td id="r"></td><td></td><td></td></tr></table>',
    700,
  );
  const el = view(node);
  const across = (id: string) => [boxOf(el, id).x, boxOf(el, id).width];
  assert.deepStrictEqual(across('p'), [0, 100], 'its width, held');
  assert.strictEqual(boxOf(el, 'p1').width, 100);
  assert.deepStrictEqual(across('p2'), [100, 250], 'a share of the rest');
  assert.strictEqual(boxOf(el, 'p3').width, 250, 'and laid out in it');
  assert.strictEqual(boxOf(el, 'q').width, 200, 'the limit, raised');
  assert.deepStrictEqual(across('q2'), [200, 300], 'a percentage, not held');
  assert.strictEqual(boxOf(el, 'r').width, 200, 'a third');
});

/** A fixed table 300 wide, its first row's cells given `cells` as their
 *  styles (`style|attributes`) and ids `<id>0`, `<id>1`, …, and the
 *  `<col>`s `cols` before its body. */
function fixedTable(id: string, cells: string[], table = '', cols = '') {
  const tds = cells.map((cell, i) => {
    const [style, attributes = ''] = cell.split('|');
    return `<td id="${id}${i}" style="${style}" ${attributes}></td>`;
  });
  return (
    `<table id="${id}" style="width:300px;table-layout:fixed;${table}">` +
    `${cols}<tbody><tr>${tds.join('')}</tr></tbody></table>`
  );
}

test("a fixed table's percentages are scaled to come to 100%, where they widened it", async () => {
  // A fixed table's percentages are of its width less its spacing, and
  // where they come to more than 100% Blink scales each down until they
  // come to that, so the table keeps its width: two cells of 60% in a
  // table of 300 were 176.4 each, and the table 359 wide. A content-box
  // cell's padding and borders go on its share once it is scaled, and
  // the shares are scaled down again where that makes them too wide. A
  // `<col>`'s percentage gives way to a larger one of its cell's, and a
  // cell spanning columns sets each that has none to its share of its
  // percentage. Each number here is Chrome's.
  const { node } = await render(
    '<style>body{margin:0} td{padding:0;height:10px}</style>' +
      fixedTable('a', ['width:60%', 'width:60%']) +
      // a column set to neither has none of it
      fixedTable('b', ['width:60%', 'width:60%', '']) +
      fixedTable('c', ['width:40%', 'width:40%', 'width:40%']) +
      fixedTable('d', ['width:150%']) +
      // columns
      fixedTable('e', ['', ''], '', '<col style="width:60%">'.repeat(2)) +
      // no spacing: 150 each
      fixedTable('f', ['width:60%', 'width:60%'], 'border-collapse:collapse') +
      // 147 of the 294, and 10 on each, scaled down to 147 again
      fixedTable('g', ['width:60%;padding:0 5px', 'width:60%;padding:0 5px']) +
      // 147 and 157, scaled down to 294 between them
      fixedTable('h', [
        'width:60%;padding:0 5px;box-sizing:border-box',
        'width:60%;padding:0 5px',
      ]) +
      // half of 30% and 30%, and 60%: 73, 73 and 146
      fixedTable('k', ['width:60%|colspan=2', 'width:60%']) +
      fixedTable('m', ['width:60%', ''], '', '<col style="width:20%">'),
  );
  const el = view(node);
  const tenth = (v: number) => Math.round(v * 10) / 10;
  const widths = (id: string, count: number) =>
    Array.from({ length: count }, (_, i) => tenth(boxOf(el, id + i).width));
  for (const id of 'abcdefghkm') {
    assert.strictEqual(boxOf(el, id).width, 300, `table ${id} keeps its width`);
  }
  assert.deepStrictEqual(widths('a', 2), [147, 147]);
  assert.deepStrictEqual(widths('b', 3), [146, 146, 0]);
  assert.deepStrictEqual(widths('c', 3), [97.3, 97.3, 97.3]);
  assert.deepStrictEqual(widths('d', 1), [296]);
  assert.deepStrictEqual(widths('e', 2), [147, 147]);
  assert.deepStrictEqual(widths('f', 2), [150, 150]);
  assert.deepStrictEqual(widths('g', 2), [147, 147]);
  assert.deepStrictEqual(widths('h', 2), [142.2, 151.8]);
  assert.deepStrictEqual(widths('k', 2), [148, 146]);
  assert.deepStrictEqual(widths('m', 2), [176.4, 117.6]);
});

test("a fixed table's lengths come before its percentages, and only they widen it", async () => {
  // Blink shares a fixed table out in turn: the lengths, then the
  // percentages in what the lengths leave, scaled down to it, then the
  // columns set to neither. Where none is set to neither, what is left
  // goes to the lengths, and the percentages keep theirs. The lengths,
  // and a `<col>`'s `min-width`, are the least the table is, and widen
  // it; a percentage never does. A cell spanning columns gives each that
  // has no length an even share of its own, less the spacing between
  // them. Each number here is Chrome's.
  const { node } = await render(
    '<style>body{margin:0} td{padding:0;height:10px}</style>' +
      // what 60% leaves goes to the length, where the two shared it
      fixedTable('a', ['width:100px', 'width:60%']) +
      fixedTable('b', ['width:30%', 'width:30%', 'width:50px']) +
      fixedTable(
        'c',
        ['width:100px', 'width:60%'],
        'border-collapse:collapse',
      ) +
      // 60% is scaled down to what 200 leaves, where it widened the table
      fixedTable('d', ['width:200px', 'width:60%']) +
      fixedTable('e', ['width:100px', 'width:80%', '']) +
      fixedTable('f', ['width:50%', 'width:50%', 'width:100px']) +
      // the lengths widen the table, and leave the percentage nothing
      fixedTable('g', ['width:200px', 'width:200px', 'width:50%']) +
      fixedTable('h', ['', ''], '', '<col style="min-width:400px">') +
      // 99 to each column the span has no length for
      fixedTable(
        'k',
        ['width:200px|colspan=2', ''],
        '',
        '<col style="width:50px">',
      ) +
      fixedTable(
        'm',
        ['width:200px|colspan=2', ''],
        '',
        '<col style="width:30%">',
      ),
    600,
  );
  const el = view(node);
  const tenth = (v: number) => Math.round(v * 10) / 10;
  const widths = (id: string, count: number) =>
    Array.from({ length: count }, (_, i) => tenth(boxOf(el, id + i).width));
  for (const id of 'abcdefkm') {
    assert.strictEqual(boxOf(el, id).width, 300, `table ${id} keeps its width`);
  }
  assert.deepStrictEqual(widths('a', 2), [117.6, 176.4]);
  assert.deepStrictEqual(widths('b', 3), [87.6, 87.6, 116.8]);
  assert.deepStrictEqual(widths('c', 2), [120, 180]);
  assert.deepStrictEqual(widths('d', 2), [200, 94]);
  assert.deepStrictEqual(widths('e', 3), [100, 192, 0]);
  assert.deepStrictEqual(widths('f', 3), [96, 96, 100]);
  assert.strictEqual(boxOf(el, 'g').width, 408, 'as wide as its lengths');
  assert.deepStrictEqual(widths('g', 3), [200, 200, 0]);
  assert.strictEqual(boxOf(el, 'h').width, 406, 'as its least');
  assert.deepStrictEqual(widths('h', 2), [200, 200]);
  // 50 + 2 + 99, and what is left
  assert.deepStrictEqual(widths('k', 2), [151, 143]);
  // 87.6 of 30% + 2 + 99
  assert.deepStrictEqual(widths('m', 2), [188.6, 105.4]);
});

test("a cell's percentage padding is of its row's width, and a percentage limit is its column's to weigh", async () => {
  // CSS 2.1 8.4 takes a percentage in a padding of the containing block's
  // width; for a cell that is its row's, the columns and the spacing
  // between them. The cell was laid out with its own width standing for
  // it, as a flex item was, so a padding of 10% in a column a third of the
  // table wide was a thirtieth of the table. And while the columns are
  // sized the percentage is of nothing (CSS Sizing 3, 5.2.1): a column is
  // as wide as its cell's content asks.
  //
  // CSS Tables 3, 3.8.2: a percentage `min-width` on a cell is ignored,
  // and a percentage `max-width` holds a percentage `width` only. Each
  // was taken of the table's width where the column was sized, and again
  // of the cell's own where the cell was laid out. Each number here is
  // Chrome's.
  const { node } = await render(
    '<style>body{margin:0} table{border-spacing:0;width:600px}' +
      'td{padding:0} .w{width:100px;height:10px}</style>' +
      // columns 200 and 400 wide, as their content is 100 and 200
      '<table><tr><td id="a" style="padding:0 10%">' +
      '<div class="w" id="a1"></div></td>' +
      '<td id="b"><div class="w" style="width:200px"></div></td></tr></table>' +
      // the row is the table less its border, its padding and the spacing
      // either side: 530
      '<table style="border-spacing:10px;padding:20px;border:5px solid">' +
      '<tr><td id="c" style="padding:0 10%"><div id="c1"></div></td>' +
      '<td></td></tr></table>' +
      // down the cell too
      '<table><tr><td id="d" style="padding:10% 0 5%"><div class="w"></div>' +
      '</td><td><div class="w" style="width:200px"></div></td></tr></table>' +
      // a table as wide as its columns: they are sized first
      '<table id="et" style="width:auto"><tr><td style="padding:0 10%">' +
      '<div class="w" id="e1"></div></td><td><div class="w"></div></td>' +
      '</tr></table>' +
      // a percentage limit beside a length
      '<table><tr><td id="f" style="width:100px;max-width:10%">' +
      '<div id="f1"></div></td><td></td></tr></table>' +
      // a percentage least width
      '<table><tr><td id="g" style="min-width:50%"><div class="w"></div></td>' +
      '<td id="g2"><div class="w" style="width:300px"></div></td></tr></table>' +
      // and the one a percentage limit holds
      '<table><tr><td id="h" style="width:50%;max-width:25%"></td><td></td>' +
      '</tr></table>' +
      // a fixed table's columns, from its first row's cells
      '<table style="table-layout:fixed"><tr><td id="k" style="' +
      'box-sizing:content-box;width:100px;padding:0 5%"><div id="k1"></div>' +
      '</td><td id="k2" style="width:30%;max-width:10%"></td><td></td></tr>' +
      '</table>',
    700,
  );
  const el = view(node);
  const across = (id: string) => [boxOf(el, id).x, boxOf(el, id).width];
  assert.deepStrictEqual(across('a'), [0, 200], 'as its content asks');
  assert.strictEqual(boxOf(el, 'a1').x, 60, 'a tenth of the row in');
  assert.deepStrictEqual(across('b'), [200, 400]);
  assert.deepStrictEqual(across('c'), [35, 260]);
  assert.deepStrictEqual(across('c1'), [88, 154], 'a tenth of 530 each side');
  assert.strictEqual(boxOf(el, 'd').height, 100, '60 over and 30 under');
  assert.strictEqual(boxOf(el, 'et').width, 200, 'its cells, unpadded');
  assert.strictEqual(boxOf(el, 'e1').x, 20, 'and the padding of that');
  assert.deepStrictEqual(across('f'), [0, 100], 'the limit ignored');
  assert.strictEqual(boxOf(el, 'f1').width, 100, 'where it is laid out too');
  assert.deepStrictEqual(across('g'), [0, 150], 'its share by its content');
  assert.deepStrictEqual(across('g2'), [150, 450]);
  assert.strictEqual(boxOf(el, 'h').width, 150, 'the lesser percentage');
  assert.deepStrictEqual(across('k'), [0, 100], 'its width, unpadded');
  assert.deepStrictEqual(across('k1'), [30, 40], 'then padded in it');
  assert.deepStrictEqual(across('k2'), [100, 60]);
});

test("cells aligned on the baseline hang their first lines from the row's", async () => {
  // CSS 2.1 17.5.3: a cell's baseline is its first line's, at any depth,
  // and the row's is the lowest of its cells'. An empty cell has none to
  // give, as in a browser, or a cell given a height would hang the rest
  // from its bottom.
  const { node } = await render(
    '<div id="t" style="display:table">' +
      '<div style="display:table-cell;padding-top:40px"><div id="a">a</div></div>' +
      '<div style="display:table-cell"><div id="b">b</div></div>' +
      '<div style="display:table-cell;height:200px"></div></div>',
  );
  const el = view(node);
  const [t, a, b] = ['t', 'a', 'b'].map((id) => boxOf(el, id));
  assert.strictEqual(a.y, t.y + 40, 'the padded cell sets the baseline');
  assert.strictEqual(b.y, a.y, 'and the other hangs from it');
});

test("a cell's height takes its padding in where the document is in quirks mode", async () => {
  // the table cell height box sizing quirk (Quirks Mode Standard 3): a page
  // or a mail with no doctype gives a `<td height="40">` 40 pixels, padding
  // and all, where it came out taller by it (WPT's css-tables/tentative/
  // table-quirks)
  const page =
    '<html><head><style>body{margin:0}table{border-spacing:0}td{padding:10px;' +
    'border:0}td div{width:10px;height:5px}</style></head><body>' +
    '<table id="t"><tr><td id="a" height="40"><div></div></td></tr>' +
    '<tr><td id="b" style="height:60px;box-sizing:content-box"><div></div></td></tr>' +
    '<tr><td id="c" style="height:60px;box-sizing:border-box"><div></div></td></tr>' +
    // no shorter than what it holds
    '<tr><td id="d" height="10"><div></div></td></tr>' +
    // and what takes a percentage of it takes it of what the padding leaves
    '<tr><td id="e" height="50"><div id="p" style="height:100%"></div></td></tr>' +
    '</table></body></html>';
  const heights = async (doctype: string) => {
    const { node, result } = await render(doctype + page, 400, {
      scripting: true,
    });
    const el = view(node);
    const out = ['a', 'b', 'c', 'd', 'e', 'p', 't'].map(
      (id) => boxOf(el, id).height,
    );
    result.unmount();
    return out;
  };
  assert.deepStrictEqual(await heights(''), [40, 60, 60, 25, 50, 30, 235]);
  assert.deepStrictEqual(
    await heights('<!doctype html>'),
    [60, 80, 60, 30, 70, 50, 300],
  );
});

test('a cell of no width is as wide as the images side by side in it where the document is in quirks mode', async () => {
  // the table cell width calculation quirk (Quirks Mode Standard 3), for a
  // picture sliced into pieces: they were stacked in a table set narrower
  // (WPT's css-tables/tentative/table-quirks)
  const img = '<img src="a.png" style="width:50px;height:20px">';
  const cells: [string, string, number][] = [
    ['a', img.repeat(5), 250],
    // a space between two is a place to break, as is a cell's own width
    ['b', `${img}${img} ${img}${img}`, 100],
    // and what inline boxes they are in is no matter
    ['c', `<b>${img}</b><i style="padding-left:5px">${img}</i>`, 105],
  ];
  const page =
    '<html><head><style>body{margin:0;font-size:0}table{border-spacing:0;' +
    'width:20px}td{padding:0}</style></head><body>' +
    cells
      .map(
        ([id, html]) => `<table><tr><td id="${id}">${html}</td></tr></table>`,
      )
      .join('') +
    `<table><tr><td id="w" style="width:20px">${img.repeat(2)}</td></tr></table>` +
    '</body></html>';
  const png = solidPng(4, 4, [255, 0, 0]);
  const widths = async (doctype: string) => {
    const { node, result } = await render(doctype + page, 400, {
      scripting: true,
      onResource: ({ kind }: { kind: string }) =>
        kind === 'image' ? { kind, bytes: png } : null,
    });
    await act();
    const el = view(node);
    const out = [...cells.map(([id]) => id), 'w'].map(
      (id) => boxOf(el, id).width,
    );
    result.unmount();
    return out;
  };
  assert.deepStrictEqual(await widths(''), [250, 100, 105, 50]);
  assert.deepStrictEqual(await widths('<!doctype html>'), [50, 50, 55, 50]);
});

metric(
  'an inline table whose first row has no cells stands on the line by the top of that row',
  async () => {
    // its row gives a baseline whether or not a cell is in it (CSS 2.1
    // 17.5.3): the table stood by its bottom edge, or by a later row's cell
    // (WPT's css-tables/tentative/baseline-table)
    const cases: [string, number][] = [
      ['<tr></tr>', 15],
      ['<tr></tr><tr><td>x</td></tr>', 15],
      ['<tr style="height:20px"></tr><tr></tr>', 15],
      ['<tr style="height:20px"></tr><tr><td>x</td></tr>', 15],
      // with no row it is the table's bottom edge
      ['<tbody></tbody>', 30],
    ];
    const { node } = await render(
      '<style>body{margin:0;font:10px/1 sans-serif}table{display:inline-table;' +
        'border:15px solid;border-spacing:0}td{padding:0}' +
        // an empty inline block sits on the line by its bottom edge
        'i{display:inline-block;width:10px;height:100px}</style>' +
        cases
          .map(
            ([rows], n) =>
              `<div><i id="i${n}"></i><table id="t${n}">${rows}</table></div>`,
          )
          .join(''),
    );
    const el = view(node);
    cases.forEach(([rows, above], n) => {
      const line = boxOf(el, `i${n}`).y + 100;
      assert.strictEqual(line - boxOf(el, `t${n}`).y, above, rows);
    });
  },
);

test('a height a cell on the baseline sets is a least one, not room under its lift', async () => {
  // CSS 2.1 17.5.3: a cell's height "does not increase the height of the
  // cell box", and the row is the greatest of the heights its cells set and
  // what the cells hung from its baseline need, the lift and their content,
  // as in Chrome. The lift on top of the height made the row 40px taller
  // than the cell set, and a cell spanning it was centred that much lower.
  const { node } = await render(
    '<style>body{margin:0} table{border-spacing:0}' +
      ' td{padding:0;vertical-align:baseline}</style>' +
      '<table id="t"><tr id="r">' +
      '<td style="padding-top:40px"><div id="a">a</div></td>' +
      '<td style="height:80px"><div id="b">b</div></td>' +
      '<td rowspan="2" style="vertical-align:middle"><div id="m">m</div></td>' +
      '</tr><tr id="r2"><td>x</td><td>y</td></tr></table>' +
      // with no line in it, a cell's baseline is the bottom of what it
      // holds, not of the height it sets
      '<table id="u"><tr><td style="height:80px"><div style="height:30px">' +
      '</div></td><td><div id="c">c</div></td></tr></table>' +
      '<table id="v"><tr><td><div style="height:30px"></div></td>' +
      '<td><div id="d">d</div></td></tr></table>',
  );
  const el = view(node);
  const [t, r, a, b, r2, m, u, c, v, d] = [
    't',
    'r',
    'a',
    'b',
    'r2',
    'm',
    'u',
    'c',
    'v',
    'd',
  ].map((id) => boxOf(el, id));
  assert.strictEqual(r.height, 80, `the height the cell sets: ${r.height}`);
  assert.strictEqual(a.y, t.y + 40, 'the padded cell sets the baseline');
  assert.strictEqual(b.y, a.y, 'and the one with a height hangs from it');
  assert.strictEqual(
    m.y - t.y,
    (r.height + r2.height - m.height) / 2,
    'the spanning cell is centred in the rows',
  );
  assert.strictEqual(u.height, 80, `a height and a block: ${u.height}`);
  assert.strictEqual(
    c.y - u.y,
    d.y - v.y,
    'hung from the bottom of the block, as with no height',
  );
});

test('a cell spanning rows on the baseline asks its first row for its baseline and the rows for its content', async () => {
  // As Chrome sizes it: the ascent of a spanning cell counts in its first
  // row and nothing under it does, and the rows it spans hold its content
  // with no room for the lift, which hangs out of it.
  const { node } = await render(
    '<style>body{margin:0} table{border-spacing:0}' +
      ' td{padding:0;vertical-align:baseline}</style>' +
      // beside a cell that is not on the baseline, the padded spanning cell
      // is what makes the first row as deep as it is
      '<table><tr id="p1"><td style="vertical-align:middle">x</td>' +
      '<td rowspan="2" style="padding-top:40px"><div id="s">s</div></td>' +
      '</tr><tr id="p2"><td><div id="y">y</div></td></tr></table>' +
      // lifted by the padded cell and six lines tall, it is a table as tall
      // as its lines
      '<table id="q"><tr><td style="padding-top:40px">a</td>' +
      '<td rowspan="2"><div id="f">1</div><div>2</div><div>3</div>' +
      '<div>4</div><div>5</div><div id="l">6</div></td></tr>' +
      '<tr><td>b</td></tr></table>',
  );
  const el = view(node);
  const [p1, s, p2, y, q, f, l] = ['p1', 's', 'p2', 'y', 'q', 'f', 'l'].map(
    (id) => boxOf(el, id),
  );
  assert.ok(
    p1.height > 40 && p1.height < 40 + s.height,
    `down to the spanning cell's baseline: ${p1.height}`,
  );
  assert.strictEqual(p2.height, y.height, 'and the row under it its own');
  assert.ok(f.y - q.y >= 40, `lifted by the padded cell: ${f.y - q.y}`);
  assert.ok(
    Math.abs(q.height - (l.y + l.height - f.y)) < 0.001,
    `the rows hold the lines, and not the lift: ${q.height}`,
  );
});

test("a table cell takes its row's vertical-align", async () => {
  // HTML's rendering rules make the rows middle and the cells inherit, so
  // `<tr valign="top">`, all over mail, sets its cells at the top
  const { node } = await render(
    '<table><tr id="r1" valign="top"><td style="height:60px">a</td>' +
      '<td><div id="t">b</div></td></tr>' +
      '<tr id="r2"><td style="height:60px">a</td><td><div id="m">b</div></td>' +
      '</tr></table>',
  );
  const el = view(node);
  const [r1, t, r2, m] = ['r1', 't', 'r2', 'm'].map((id) => boxOf(el, id));
  assert.ok(t.y - r1.y < 5, `top: ${t.y - r1.y}`);
  assert.ok(m.y - r2.y > 15, `the next row is still middle: ${m.y - r2.y}`);
});

test("a row's background is its cells', and a row group has no borders", async () => {
  // CSS 2.1 17.5.1 and 17.6.1: a row or a row group paints its background
  // in the areas of its cells, so the spacing between them shows the
  // table, and in the separated model it has no borders at all
  const { node } = await render(
    '<table style="border-spacing:10px">' +
      '<tbody style="border:5px solid #00ff00">' +
      '<tr style="background:#ff0000"><td id="a">a</td><td id="b">b</td></tr>' +
      '</tbody></table>',
  );
  const el = view(node);
  const fills = await fillsOf(el);
  const red = fills.filter((f) => f.style === parseColor('#ff0000'));
  const cells = ['a', 'b'].map((id) => boxOf(el, id));
  assert.deepStrictEqual(
    red.map((f) => [f.x, f.y, f.w, f.h]),
    cells.map((c) => [
      Math.round(c.x),
      Math.round(c.y),
      Math.round(c.x + c.width) - Math.round(c.x),
      Math.round(c.y + c.height) - Math.round(c.y),
    ]),
    'one fill a cell, none across the spacing',
  );
  assert.ok(!fills.some((f) => f.style === parseColor('#00ff00')), 'no border');
});

test("a row group's background stays where its cells were laid out as a row or a cell is transformed", async () => {
  // CSS Transforms 1, 3: a transform moves what the row draws and holds,
  // and not what is around it. The group's background, painted in the area
  // of each cell, went with the row (WPT's html/rendering/
  // tr-transform-and-will-change)
  const page = (row: string, cell: string) =>
    '<style>table{border-spacing:0}tbody{background:#ff0000}' +
    'tr{background:#0000ff}td{width:20px;height:10px;padding:0}</style>' +
    `<table><tbody><tr style="${row}"><td style="${cell}"></td></tr>` +
    '</tbody></table>';
  const areas = async (row: string, cell: string) => {
    const { node } = await render(page(row, cell));
    const fills = await fillsOf(view(node));
    const of = (color: string) =>
      fills
        .filter((f) => f.style === parseColor(color))
        .map((f) => [f.x, f.y, f.w, f.h]);
    const out = { group: of('#ff0000'), row: of('#0000ff') };
    cleanup();
    return out;
  };
  const still = await areas('', '');
  assert.strictEqual(still.group.length, 1);
  const [x, y, w, h] = still.row[0];
  const moved = await areas('transform:translate(5px,3px)', '');
  assert.deepStrictEqual(moved.group, still.group, 'under a moved row');
  assert.deepStrictEqual(moved.row, [[x + 5, y + 3, w, h]], 'the row itself');
  const cell = await areas('', 'translate:7px');
  assert.deepStrictEqual(cell, still, 'under a moved cell');
});

test("white space between a table's parts is no cell, kept or not", async () => {
  // CSS 2.1 17.2.1, rule 1: under `white-space: pre` the line breaks
  // between a table's rows made a cell of their own before each
  const { node } = await render(
    '<div id="t" style="display:table;white-space:pre">\n  ' +
      '<div style="display:table-row">\n    ' +
      '<div id="c" style="display:table-cell">x</div>\n  </div>\n</div>',
  );
  const el = view(node);
  const [t, c] = ['t', 'c'].map((id) => boxOf(el, id));
  assert.deepStrictEqual([c.x, c.y], [t.x, t.y], 'the cell is the first');
});

test("an auto table is as wide as its caption's own width", async () => {
  // CSS 2.1 17.4: the caption's least width is the table's, and one set to
  // a length has that one; measured at no width, an empty caption set to
  // 100px counted nothing, and the table under it was as narrow as its
  // empty cell
  const { node } = await render(
    '<table id="t" style="border-spacing:0"><caption style="width:100px">' +
      '</caption><tr><td style="padding:0"></td></tr></table>',
  );
  assert.strictEqual(boxOf(view(node), 't').width, 100);
});

test('an auto table sized to its content is as wide as its columns and the spacing either side of them', async () => {
  // Chrome's: a flex item, a grid item, a float, an `inline-table` and an
  // absolute box are each 56 wide — two columns of 40 and 10, and three
  // gaps of 2. Measured by its rows, which run from its first column to
  // its last, each was 52, and its first column gave up the 4 pixels: its
  // two floats went one under the other
  const float = '<div style="float:left;width:20px;height:10px"></div>';
  const table = (id: string, style = '') =>
    `<table id="${id}" style="border-spacing:2px;${style}"><tr>` +
    `<td id="${id}-a">${float}${float}</td>` +
    '<td><div style="width:10px;height:10px"></div></td></tr></table>';
  const { node } = await render(
    '<style>td{padding:0}section{align-items:start}</style>' +
      `<section style="display:flex">${table('flex')}</section>` +
      '<section style="display:grid;grid-template-columns:auto 1fr">' +
      `${table('grid')}<div></div></section>` +
      `<section style="display:flow-root">${table('float', 'float:left')}` +
      `</section><section>${table('inline', 'display:inline-table')}` +
      '</section><section style="position:relative">' +
      `${table('absolute', 'position:absolute')}</section>`,
  );
  const el = view(node);
  for (const id of ['flex', 'grid', 'float', 'inline', 'absolute']) {
    assert.deepStrictEqual(
      [boxOf(el, id).width, boxOf(el, `${id}-a`).width, boxOf(el, id).height],
      [56, 40, 14],
      id,
    );
  }
});

metric(
  'white space beside what a table wraps in a cell stays in it',
  async () => {
    // CSS 2.1 17.2.1, rule 1: it goes only between two of a table's parts;
    // between two inline boxes in a row it is the anonymous cell's, as it is
    // between two loose ones in a table, and it was dropped from both
    const { node } = await render(
      '<div style="display:table-row"><span id="a">a</span> <span>b</span></div>' +
        '<div style="display:table"><span id="c">a</span> <span>b</span></div>' +
        '<div style="display:table"><div id="ref" style="display:table-cell">' +
        'a b</div></div>',
    );
    const el = view(node);
    const cellOf = (id: string) =>
      (boxOf(el, id) as LaidBox & { parent: LaidBox }).parent;
    const ref = boxOf(el, 'ref').width;
    // give or take a 64th for each element's text on the line, which a line
    // is measured in, each rounded up (`fit: 'items'`): three spans in a
    // cell are 110.328125 in Chrome where their text as one is 110.3125
    const near = (width: number) => Math.abs(width - ref) <= 2 / 64 + 1e-9;
    assert.ok(near(cellOf('a').width), 'in a row: as wide as "a b"');
    assert.ok(near(cellOf('c').width), 'loose in a table: the same');
  },
);

test("a spanning cell's width is shared by its columns, less the spacing", async () => {
  // CSS 2.1 17.5.2.2, steps 1 and 3: its own width is the least it is,
  // and the spacing between its columns is part of it, so a cell over
  // three columns set to 100px, with 20px between them, has 60 to share
  const { node } = await render(
    '<table style="border-spacing:20px"><tr>' +
      '<td id="s" colspan="3" style="width:100px;padding:0"></td></tr></table>',
  );
  assert.strictEqual(boxOf(view(node), 's').width, 100);
});

test('a spanning cell comes after the cells of one column', async () => {
  // in a first row it was shared out evenly before the cells under it
  // were seen, and a column one of them sets to 5px took half of it
  const { node } = await render(
    '<table style="width:110px;border-spacing:0">' +
      '<tr><td colspan="2" style="width:100px;padding:0"></td>' +
      '<td colspan="2" style="padding:0"></td></tr>' +
      '<tr><td id="a" style="width:5px;padding:0"></td>' +
      '<td id="s" colspan="2" style="padding:0"></td>' +
      '<td id="b" style="width:5px;padding:0"></td></tr></table>',
  );
  const el = view(node);
  const [a, s, b] = ['a', 's', 'b'].map((id) => boxOf(el, id));
  assert.deepStrictEqual([a.width, s.width, b.width], [5, 100, 5]);
});

test("a cell's percentage is a share of the table, its borders in it", async () => {
  // added on, a 90% cell and a 10% one came to more than the table,
  // which took it back from both and left them 8.8 to 1
  const { node } = await render(
    '<table style="width:400px;border-collapse:collapse"><tr>' +
      '<td id="a" style="width:90%;border:1px solid;padding:0"></td>' +
      '<td id="b" style="width:10%;border:1px solid;padding:0"></td></tr>' +
      '</table>',
  );
  const el = view(node);
  const [a, b] = ['a', 'b'].map((id) => boxOf(el, id));
  assert.ok(Math.abs(a.width - 9 * b.width) < 0.01, `${a.width} ${b.width}`);
});

test("a cell's percentage is of the table's width less its spacing", async () => {
  // A column's percentage is of the assignable table width: the table's
  // content width less its border-spacing, n + 1 of it for n columns
  // (CSS Tables 3), and Blink resolves one against it in either layout. A
  // cell's was of the content width with the spacing in, so a 50% cell
  // in a table of 300 spaced 2 was 150 and the other 144, in a table set
  // to a width and in one a grid or a flex column stretches alike. A
  // column's own percentage, and a fixed table's, were already of it.
  // Each number here is Chrome's.
  const { node } = await render(
    '<style>body{margin:0} td{padding:0} .w{width:10px;height:10px}</style>' +
      '<table style="width:300px"><tbody><tr><td id="a" style="width:50%">' +
      '<div class="w"></div></td><td id="b"><div class="w"></div></td>' +
      '</tr></tbody></table>' +
      // several, beside a column they leave the rest to
      '<table style="width:300px"><tbody><tr><td id="c" style="width:30%">' +
      '<div class="w"></div></td><td id="d" style="width:30%">' +
      '<div class="w"></div></td><td id="e"><div class="w"></div></td>' +
      '</tr></tbody></table>' +
      // a hundred percent between them
      '<table style="width:300px;border-spacing:10px"><tbody><tr>' +
      '<td id="f" style="width:20%"></td><td id="g" style="width:30%"></td>' +
      '<td id="h" style="width:50%"></td></tr></tbody></table>' +
      // the table's padding and border out, the cell's in
      '<table style="width:300px;padding:10px;border:5px solid"><tbody><tr>' +
      '<td id="k" style="width:50%;padding:0 10px;border:3px solid">' +
      '<div id="k1" class="w"></div></td><td id="l"><div class="w"></div>' +
      '</td></tr></tbody></table>' +
      // no spacing to take out
      '<table style="width:300px;border-collapse:collapse"><tbody><tr>' +
      '<td id="m" style="width:50%"><div class="w"></div></td>' +
      '<td><div class="w"></div></td></tr></tbody></table>' +
      // stretched across a grid area, and across a flex column
      '<div style="display:grid;width:300px"><table><tbody><tr>' +
      '<td id="n" style="width:50%"><div class="w"></div></td>' +
      '<td><div class="w"></div></td></tr></tbody></table></div>' +
      '<div style="display:flex;flex-direction:column;width:400px"><table>' +
      '<tbody><tr><td id="p" style="width:50%"><div class="w"></div></td>' +
      '<td><div class="w"></div></td></tr></tbody></table></div>' +
      // and a fixed table
      '<table style="width:300px;table-layout:fixed"><tbody><tr>' +
      '<td id="q" style="width:50%"><div class="w"></div></td>' +
      '<td><div class="w"></div></td></tr></tbody></table>',
  );
  const el = view(node);
  const tenth = (v: number) => Math.round(v * 10) / 10;
  const across = (id: string) => [boxOf(el, id).x, boxOf(el, id).width];
  const tenths = (id: string) => across(id).map(tenth);
  assert.deepStrictEqual(across('a'), [2, 147], 'half of 300 less 6');
  assert.deepStrictEqual(across('b'), [151, 147]);
  assert.deepStrictEqual(tenths('c'), [2, 87.6], 'three tenths of 292');
  assert.deepStrictEqual(tenths('d'), [91.6, 87.6]);
  assert.deepStrictEqual(tenths('e'), [181.2, 116.8], 'and the rest');
  assert.deepStrictEqual(
    ['f', 'g', 'h'].map((id) => tenth(boxOf(el, id).width)),
    [52, 78, 130],
    'shares of 260',
  );
  assert.deepStrictEqual(across('k'), [17, 132], 'half of 270 less 6');
  assert.strictEqual(boxOf(el, 'k1').x, 30);
  assert.deepStrictEqual(across('l'), [151, 132]);
  assert.strictEqual(boxOf(el, 'm').width, 150, 'half the table');
  assert.strictEqual(boxOf(el, 'n').width, 147, 'half of 300 less 6');
  assert.strictEqual(boxOf(el, 'p').width, 197, 'half of 400 less 6');
  assert.strictEqual(boxOf(el, 'q').width, 147);
});

metric(
  'a cell set to a narrow percentage is no narrower than its word',
  async () => {
    // a table never goes narrower than its words (CSS 2.1 17.5.2.2): a
    // cell's own width is weighed apart from its content, and the content
    // was measured at the width the probe laid the cell out at, which for
    // one set to a width was its padding, so a 3% column cut its word
    const { node } = await render(
      '<table style="width:320px;border-spacing:0"><tr>' +
        '<td style="width:97%;padding:0">a</td>' +
        '<td id="b" style="width:3%;padding:0">unbreakable</td></tr></table>',
    );
    const el = view(node);
    const b = boxOf(el, 'b') as LaidBox & { lines: { width: number }[] };
    assert.ok(b.width >= b.lines[0].width, `${b.width} ${b.lines[0].width}`);
  },
);

test('a table with a width of its own fills it with its columns', async () => {
  // CSS 2.1 17.5.2.2: the columns not set to a width take what the table
  // has beyond their content, in proportion to it; <table width="600"> drew
  // its cells at their content's width and left the rest empty
  const { node } = await render(
    '<table id="t" width="300" style="border-spacing:0">' +
      '<tr><td id="a" style="padding:0">x</td></tr></table>' +
      '<table width="300" style="border-spacing:0"><tr>' +
      '<td id="b" style="padding:0;width:50px">x</td>' +
      '<td id="c" style="padding:0">x</td></tr></table>' +
      '<table id="u" style="border-spacing:0">' +
      '<tr><td id="d" style="padding:0">x</td></tr></table>',
  );
  const el = view(node);
  const [a, b, c, d, u] = ['a', 'b', 'c', 'd', 'u'].map((id) => boxOf(el, id));
  assert.strictEqual(a.width, 300, 'one column takes it all');
  assert.strictEqual(b.width, 50, 'a column set to a width keeps it');
  assert.strictEqual(c.width, 250, 'and the other takes the rest');
  assert.ok(d.width < 50 && u.width === d.width, 'a table of `auto` shrinks');
});

/** Each box's [x, width], each to the sixty-fourth of a pixel Chrome
 *  lays out in. */
const placed = (el: ReturnType<typeof view>, ids: string[]): number[][] =>
  ids.map((id) => {
    const box = boxOf(el, id);
    return [box.x, box.width].map((n) => Math.round(n * 64) / 64);
  });

const PERCENT_SHEET =
  '<style>body{margin:0} table{border-spacing:0} td{padding:0;height:6px}' +
  '.d{width:10px;height:6px}</style>';
const TEN = '<div class="d"></div>';
const WIDE = (px: number) => `<div style="width:${px}px;height:6px"></div>`;

test('an auto table is as wide as its percentage columns need (CSS Tables 3, 3.9.2)', async () => {
  // A percentage is of the table's width, which it helps decide: the
  // table is wide enough that a column's content is no more than its
  // percentage of it, and that the columns with none are the rest of it,
  // as Blink's `ComputeGridInlineMinMax` has it. Resolved against the
  // room on offer and held as a length, a 20% column beside one set to
  // 100px made a table of 180 in 400 of room, where the 100 is the other
  // 80% of a table of 125. Each number here is Chrome's.
  const { node } = await render(
    PERCENT_SHEET +
      // 100 is 80% of 125
      '<table id="a"><col style="width:20%"><col style="width:100px"><tr>' +
      `<td id="a1">${TEN}</td><td id="a2"></td></tr></table>` +
      '<table id="b"><tr><td id="b1" style="width:20%">' +
      `${TEN}</td><td id="b2" style="width:100px"></td></tr></table>` +
      // 10 is 30% of 33.33
      '<table id="c"><col style="width:30%"><col style="width:30%"><tr>' +
      `<td id="c1">${TEN}</td><td id="c2">${TEN}</td></tr></table>` +
      // 100 is 10% of 1000, which is more than the room
      `<table id="d"><tr><td id="d1" style="width:10%">${WIDE(100)}</td>` +
      `<td id="d2">${TEN}</td></tr></table>` +
      // the widest of 50 as 20%, 10 as 30% and 40 as half: 250, where the
      // column set to nothing takes what the percentages leave
      `<table id="e"><tr><td id="e1" style="width:20%">${WIDE(50)}</td>` +
      `<td id="e2" style="width:30%">${TEN}</td>` +
      `<td id="e3">${WIDE(40)}</td></tr></table>` +
      // of the table less its spacing
      '<table id="f" style="border-spacing:10px"><col style="width:20%">' +
      `<col style="width:100px"><tr><td id="f1">${TEN}</td><td id="f2">` +
      '</td></tr></table>' +
      // a group's length is a percentage column's length too, so 100 is a
      // fifth of the table: more than the room
      '<table id="g"><colgroup style="width:100px"><col style="width:20%">' +
      `<col></colgroup><tr><td id="g1">${TEN}</td><td id="g2">${TEN}</td>` +
      '</tr></table>' +
      // and a column the percentage leaves no less than its content
      '<div style="width:100px"><table id="h"><col style="width:20%">' +
      `<col style="width:100px"><tr><td id="h1">${WIDE(30)}</td>` +
      `<td id="h2">${WIDE(30)}</td></tr></table></div>`,
  );
  const el = view(node);
  assert.deepStrictEqual(placed(el, ['a', 'a1', 'a2']), [
    [0, 125],
    [0, 25],
    [25, 100],
  ]);
  assert.deepStrictEqual(placed(el, ['b', 'b1', 'b2']), [
    [0, 125],
    [0, 25],
    [25, 100],
  ]);
  assert.deepStrictEqual(placed(el, ['c1', 'c2']), [
    [0, 16.671875],
    [16.671875, 16.671875],
  ]);
  assert.deepStrictEqual(placed(el, ['d', 'd1', 'd2']), [
    [0, 400],
    [0, 100],
    [100, 300],
  ]);
  assert.deepStrictEqual(placed(el, ['e', 'e1', 'e2', 'e3']), [
    [0, 250],
    [0, 50],
    [50, 75],
    [125, 125],
  ]);
  assert.deepStrictEqual(placed(el, ['f', 'f1', 'f2']), [
    [0, 155],
    [10, 25],
    [45, 100],
  ]);
  assert.deepStrictEqual(placed(el, ['g', 'g1', 'g2']), [
    [0, 400],
    [0, 80],
    [80, 320],
  ]);
  assert.deepStrictEqual(placed(el, ['h', 'h1', 'h2']), [
    [0, 100],
    [0, 30],
    [30, 70],
  ]);
});

test("a table's percentages come to no more than 100, the columns' in order", async () => {
  // CSS Tables 3 leaves it to the user agent; Blink gives a column that
  // would take the total past 100% what is left (`ApplyCellConstraints
  // ToColumnConstraints`), which may be nothing: such a column holds its
  // content, and a column set to nothing beside 100% makes the table as
  // wide as the room. Each number here is Chrome's.
  const { node } = await render(
    PERCENT_SHEET +
      // 60% and 40%: 10 is 40% of 25
      '<table id="a"><col style="width:60%"><col style="width:60%"><tr>' +
      `<td id="a1">${TEN}</td><td id="a2">${TEN}</td></tr></table>` +
      // 70%, 30% and nothing, in the whole of the room
      `<table id="b"><tr><td id="b1" style="width:70%">${TEN}</td>` +
      `<td id="b2" style="width:50%">${TEN}</td>` +
      `<td id="b3" style="width:50%">${TEN}</td>` +
      `<td id="b4">${TEN}</td></tr></table>` +
      // and in a table with a width of its own
      '<table style="width:300px"><tr>' +
      `<td id="c1" style="width:60%">${TEN}</td>` +
      `<td id="c2" style="width:60%">${TEN}</td></tr></table>`,
  );
  const el = view(node);
  assert.deepStrictEqual(placed(el, ['a', 'a1', 'a2']), [
    [0, 25],
    [0, 15],
    [15, 10],
  ]);
  assert.deepStrictEqual(placed(el, ['b', 'b1', 'b2', 'b3', 'b4']), [
    [0, 400],
    [0, 265.796875],
    [265.796875, 114.203125],
    [380, 10],
    [390, 10],
  ]);
  assert.deepStrictEqual(placed(el, ['c1', 'c2']), [
    [0, 180],
    [180, 120],
  ]);
});

test("a spanning cell's percentage goes to the columns it spans", async () => {
  // Blink's `DistributeColspanCellToColumnsAuto`: what a spanning cell's
  // percentage has more than its columns' goes to those with none, in
  // proportion to their content, and a column with one is that much of
  // what the cell asks. Each number here is Chrome's.
  const { node } = await render(
    PERCENT_SHEET +
      // 25% each: 10 is a quarter of 40
      '<table id="a"><tr><td colspan="2" style="width:50%">' +
      `${TEN}</td></tr><tr><td id="a1">${TEN}</td><td id="a2">${TEN}</td>` +
      '</tr></table>' +
      // 10% under it, so the second column has 30%: 10 is a tenth of 100
      '<table id="b"><tr><td colspan="2" style="width:40%">' +
      `${TEN}</td><td>${TEN}</td></tr><tr><td id="b1" style="width:10%">` +
      `${TEN}</td><td id="b2">${TEN}</td><td id="b3">${TEN}</td></tr>` +
      '</table>' +
      // 100 over a 50% column and one set to nothing: half each
      `<table id="c"><tr><td colspan="2">${WIDE(100)}</td></tr><tr>` +
      `<td id="c1" style="width:50%">${TEN}</td><td id="c2">${TEN}</td>` +
      '</tr></table>',
  );
  const el = view(node);
  assert.deepStrictEqual(placed(el, ['a', 'a1', 'a2']), [
    [0, 40],
    [0, 20],
    [20, 20],
  ]);
  assert.deepStrictEqual(placed(el, ['b', 'b1', 'b2', 'b3']), [
    [0, 100],
    [0, 10],
    [10, 30],
    [40, 60],
  ]);
  assert.deepStrictEqual(placed(el, ['c', 'c1', 'c2']), [
    [0, 100],
    [0, 50],
    [50, 50],
  ]);
});

test("a table's width, its captions and its min-width are shared out as its own", async () => {
  // What a table has over its columns goes to those set to nothing; where
  // there are none, to those set to a length; and where every column has
  // a percentage, to those, by it (CSS Tables 3, 3.9.3, as Blink's
  // `DistributeInlineSizeToComputedInlineSizeAuto`). A caption or a
  // `min-width` that widens an auto table is shared out the same way:
  // added on in proportion, a caption over a column of 50 and one set to
  // 50 made them 100 each. Each number here is Chrome's.
  const { node } = await render(
    PERCENT_SHEET +
      '<table style="width:300px"><col style="width:20%">' +
      `<col style="width:100px"><tr><td id="a1">${TEN}</td><td id="a2">` +
      '</td></tr></table>' +
      '<table style="width:300px"><tr>' +
      `<td id="b1" style="width:20%">${TEN}</td>` +
      `<td id="b2" style="width:50px">${TEN}</td></tr></table>` +
      '<table style="width:300px"><tr>' +
      `<td id="c1" style="width:20%">${TEN}</td>` +
      `<td id="c2" style="width:30%">${TEN}</td></tr></table>` +
      `<table><caption>${WIDE(200)}</caption><tr><td id="d1">${WIDE(50)}` +
      '</td><td id="d2" style="width:50px"></td></tr></table>' +
      `<table style="min-width:200px"><tr><td id="e1">${WIDE(50)}</td>` +
      '<td id="e2" style="width:50px"></td></tr></table>' +
      `<table><caption>${WIDE(200)}</caption><col style="width:20%">` +
      `<col style="width:100px"><tr><td id="f1">${TEN}</td><td id="f2">` +
      '</td></tr></table>',
  );
  const el = view(node);
  const pairs = (a: string, b: string) => placed(el, [a, b]);
  assert.deepStrictEqual(pairs('a1', 'a2'), [
    [0, 60],
    [60, 240],
  ]);
  assert.deepStrictEqual(pairs('b1', 'b2'), [
    [0, 60],
    [60, 240],
  ]);
  assert.deepStrictEqual(pairs('c1', 'c2'), [
    [0, 120],
    [120, 180],
  ]);
  assert.deepStrictEqual(pairs('d1', 'd2'), [
    [0, 150],
    [150, 50],
  ]);
  assert.deepStrictEqual(pairs('e1', 'e2'), [
    [0, 150],
    [150, 50],
  ]);
  assert.deepStrictEqual(pairs('f1', 'f2'), [
    [0, 40],
    [40, 160],
  ]);
});

test('a table asks for its percentages of a float or an inline block, and not of a cell, a flex box or a grid', async () => {
  // Blink's `AllowColumnPercentages`: a table measured for what it asks
  // of a table cell, a flex box or a grid around it asks for its content
  // alone, and so does one `width: max-content`; laid out in what it
  // asked, its percentages share that. Each number here is Chrome's.
  const table = (id: string, style = '') =>
    `<table id="${id}" style="${style}"><col style="width:20%">` +
    `<col style="width:100px"><tr><td id="${id}1">${TEN}</td>` +
    `<td id="${id}2"></td></tr></table>`;
  const { node } = await render(
    PERCENT_SHEET +
      `<div style="float:left">${table('a')}</div>` +
      '<div style="clear:both"></div>' +
      `<div style="display:inline-block">${table('b')}</div>` +
      `<table><tr><td>${table('c')}</td></tr></table>` +
      `<div style="display:flex">${table('d')}</div>` +
      `<div style="display:grid;justify-content:start">${table('e')}</div>` +
      table('f', 'width:max-content'),
  );
  const el = view(node);
  for (const id of ['a', 'b']) {
    assert.deepStrictEqual(
      placed(el, [id, `${id}1`, `${id}2`]).map(([, w]) => w),
      [125, 25, 100],
      id,
    );
  }
  for (const id of ['c', 'd', 'e', 'f']) {
    assert.deepStrictEqual(
      placed(el, [id, `${id}1`, `${id}2`]).map(([, w]) => w),
      [110, 22, 88],
      id,
    );
  }
});

test("a table gives up its cells' set widths before its words", async () => {
  // CSS 2.1 17.5.2.2: a table is never narrower than what its content asks,
  // and a width a cell was set to gives way first. Clamped to the room, a
  // table beside a float ran under it; held at its cells' widths, it went
  // below floats it could have sat beside.
  const { node } = await render(
    '<div id="w" style="width:250px">' +
      '<div style="float:right;width:200px;height:50px"></div>' +
      '<table id="t" style="border-spacing:0"><tr>' +
      '<td style="width:100px;height:30px;padding:0"></td></tr></table></div>' +
      '<div id="v" style="width:300px;clear:both">' +
      '<div style="float:left;width:100px;height:100px"></div>' +
      '<table id="u" style="border-spacing:0"><tr><td style="padding:0">' +
      '<span style="display:inline-block;width:250px;height:10px"></span>' +
      '</td></tr></table></div>',
  );
  const el = view(node);
  const [w, t, v, u] = ['w', 't', 'v', 'u'].map((id) => boxOf(el, id));
  assert.deepStrictEqual([t.y - w.y, t.width], [0, 50], 'beside the float');
  assert.deepStrictEqual([u.y - v.y, u.width], [100, 250], 'below it');
});

metric(
  'a column set to a width is that wide, and its text wraps in it',
  async () => {
    // browsers take a set width for the column's, which its content widens
    // only where it cannot break narrower; CSS 2.1's step 2 took it for a
    // floor under the text's widest line, and the column was one line wide
    const { node } = await render(
      '<table style="border-spacing:0"><col><col style="width:80px"><tr>' +
        '<td>a</td><td id="c" style="padding:0">Filler Text Filler Text</td>' +
        '</tr></table><table style="border-spacing:0"><tr><td>b</td>' +
        '<td id="d" style="padding:0;width:60px">Filler Text Filler Text</td>' +
        '</tr></table>',
    );
    const el = view(node);
    assert.deepStrictEqual(
      [boxOf(el, 'c').width, boxOf(el, 'd').width],
      [80, 60],
    );
    assert.ok(linesOf(el, 'c').length > 1, 'its text wraps');
  },
);

metric('a table of no cells is as wide as its caption can be', async () => {
  // not as the room on offer, where the caption was centred
  const { node } = await render(
    '<table id="t"><caption id="c">XXXXXXXXXX</caption></table>',
  );
  const el = view(node);
  const [t, c] = ['t', 'c'].map((id) => boxOf(el, id));
  const [line] = linesOf(el, 'c');
  assert.ok(t.width < 200, `${t.width}`);
  assert.ok(Math.abs(line.x - c.x) < 1, 'its text starts at its start');
});

test('the rows of a table with no columns span it and share its height', async () => {
  // as in every engine (WPT's css-tables/table-rows-with-zero-columns): no
  // spacing across, and down only where the table has a height of its own,
  // so an empty table is as large as its borders (tbody-height-
  // redistribution). The rows were not laid out, and stood at nothing.
  const table = (id: string, attrs: string, rows: number) =>
    `<table id="${id}" ${attrs}>` +
    Array.from({ length: rows }, (_, i) => `<tr id="${id}${i}"></tr>`).join(
      '',
    ) +
    '</table>';
  const sized = 'style="box-sizing:border-box;width:60px;height:60px"';
  const { node } = await render(
    table('a', `cellspacing="0" ${sized}`, 2) +
      table('b', `cellspacing="10" ${sized}`, 1) +
      table('c', `cellspacing="10" border="5" ${sized}`, 2) +
      table('e', 'style="border-spacing:10px;border:10px solid"', 1),
  );
  const el = view(node);
  const size = (id: string) => {
    const { width, height } = boxOf(el, id);
    return [width, height];
  };
  assert.deepStrictEqual(
    [size('a0'), size('a1'), size('b0'), size('c0'), size('e')],
    [
      [60, 30],
      [60, 30],
      [60, 40],
      [50, 10],
      [20, 20],
    ],
  );
});

test('a column, or a column group, sets its columns in an auto table (CSS 2.1 17.5.2.2)', async () => {
  const { node } = await render(
    '<style>body{margin:0}table{border-spacing:0}td{padding:0}</style>' +
      // an empty group is one column, and its width is that column's
      '<table id="g"><colgroup style="width:100px"></colgroup><tr><td></td></tr></table>' +
      // A column's `max-width` does nothing: its outer min-content width
      // is `max(min-width, width)` (CSS Tables 3, 3.8.2), and Blink reads
      // none. Its `min-width` is the least it is, and sets no width.
      '<table id="c"><col style="width:300px;max-width:50px"><tr><td></td></tr></table>' +
      '<table id="m"><colgroup style="min-width:80px"></colgroup><tr><td></td></tr></table>' +
      '<table style="width:300px"><col style="min-width:50px"><col>' +
      '<tr><td id="l1"><div style="width:10px"></div></td>' +
      '<td><div style="width:50px"></div></td></tr></table>' +
      // a group is its columns' default, and columns with widths of their
      // own keep them however wide it is (CSS Tables 3, 3.8.3)
      '<table id="s"><colgroup style="width:100px"><col style="width:20px">' +
      '<col style="width:20px"></colgroup>' +
      '<tr><td id="s1"></td><td id="s2"></td></tr></table>' +
      // A percentage limit is no length: one for a least width is ignored,
      // and one for a greatest holds a percentage width only (CSS Tables
      // 3, 3.8.2), as on a cell. The columns here are Chrome's.
      '<table style="width:300px"><col style="min-width:50%"><col>' +
      '<tr><td id="p1"><div style="width:20px"></div></td>' +
      '<td><div style="width:60px"></div></td></tr></table>' +
      '<table style="width:300px"><col style="width:100px;max-width:10%">' +
      '<col><tr><td id="p2"></td><td></td></tr></table>' +
      '<table style="width:300px"><col style="width:50%;max-width:25%">' +
      '<col><tr><td id="p3"></td><td></td></tr></table>',
    400,
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'g').width, 100);
  assert.strictEqual(boxOf(el, 'c').width, 300, 'its width, unheld');
  assert.strictEqual(boxOf(el, 'm').width, 80);
  assert.strictEqual(boxOf(el, 'l1').width, 150, 'a share by 50 of 100');
  assert.strictEqual(boxOf(el, 's').width, 40);
  assert.strictEqual(boxOf(el, 's1').width, 20);
  assert.strictEqual(boxOf(el, 's2').width, 20);
  assert.strictEqual(boxOf(el, 'p1').width, 75, 'a quarter, by its content');
  assert.strictEqual(boxOf(el, 'p2').width, 100, 'its width, not a tenth');
  assert.strictEqual(boxOf(el, 'p3').width, 75, 'the lesser percentage');
});

test("a column group's width is the default of each column in it, as a whole (CSS Tables 3, 3.8.3)", async () => {
  // What a column is set to is its `<col>`'s width, or else its group's
  // (3.8.3), and a group with no `<col>` stands for every column it spans:
  // HTML 4's "a default width for each column", and Blink's. The numbers
  // are Chrome's. CSS 2.1 17.5.2.2 spread a group's width over its
  // columns, which made every one of these tables 100 wide.
  const d = (w: number) => `<div style="width:${w}px;height:6px"></div>`;
  const row = (id: string, n: number, inner = '') =>
    '<tr>' +
    Array.from(
      { length: n },
      (_, i) => `<td id="${id}${i + 1}">${inner}</td>`,
    ).join('') +
    '</tr>';
  const { node } = await render(
    '<style>body{margin:0}table{border-spacing:0}td{padding:0}' +
      '.f{table-layout:fixed;width:360px}</style>' +
      // a <col> with no width takes the group's whole
      '<table id="a"><colgroup style="width:100px"><col><col></colgroup>' +
      row('a', 2) +
      '</table>' +
      // and one with a width keeps it, wider than the group or not
      '<table id="b"><colgroup style="width:100px"><col style="width:20px">' +
      '<col></colgroup>' +
      row('b', 2) +
      '</table>' +
      '<table id="c"><colgroup style="width:100px"><col style="width:80px">' +
      '<col style="width:80px"></colgroup>' +
      row('c', 2) +
      '</table>' +
      // a group with no <col> is each of its columns, and so is a <col span>
      '<table id="e"><colgroup span="3" style="width:90px"></colgroup>' +
      row('e', 3) +
      '</table>' +
      '<table id="j"><colgroup style="width:100px"><col span="2"></colgroup>' +
      row('j', 2) +
      '</table>' +
      // the default is the group's width raised to its min-width
      '<table id="i"><colgroup style="width:100px;min-width:150px"><col>' +
      '<col></colgroup>' +
      row('i', 2) +
      '</table>' +
      // a group's min-width reaches its <col>s no more than a min-width
      // alone sets a width, and a percentage is no default
      '<table id="g"><colgroup style="min-width:100px"><col><col></colgroup>' +
      row('g', 2, d(10)) +
      '</table>' +
      '<table id="h"><colgroup span="2" style="min-width:100px"></colgroup>' +
      row('h', 2, d(10)) +
      '</table>' +
      '<table id="k"><colgroup style="width:30%"><col><col></colgroup>' +
      row('k', 2, d(10)) +
      '</table>' +
      // content wider than the default widens its column, and a table with
      // a width gives the rest to the column the group is not over
      '<table id="m"><colgroup style="width:100px"><col><col></colgroup>' +
      `<tr><td id="m1">${d(150)}</td><td id="m2"></td></tr></table>` +
      '<table id="n" style="width:400px"><colgroup style="width:100px"><col>' +
      '<col></colgroup>' +
      row('n', 3) +
      '</table>' +
      // a fixed table takes no default for a <col>, and does take a group
      // that stands for its columns
      '<table id="fa" class="f"><colgroup style="width:100px"><col><col>' +
      '</colgroup>' +
      row('fa', 3) +
      '</table>' +
      '<table id="fb" class="f"><colgroup span="2" style="width:50px">' +
      '</colgroup>' +
      row('fb', 3) +
      '</table>' +
      '<table id="fg" class="f"><colgroup span="2" ' +
      'style="width:50px;min-width:100px"></colgroup>' +
      row('fg', 3) +
      '</table>' +
      '<table id="fc" class="f"><colgroup style="width:100px">' +
      '<col style="width:20px"><col style="width:20px"></colgroup>' +
      row('fc', 3) +
      '</table>',
    400,
  );
  const el = view(node);
  const widths = (id: string, n: number) =>
    Array.from({ length: n }, (_, i) => boxOf(el, `${id}${i + 1}`).width);
  assert.deepStrictEqual(widths('a', 2), [100, 100]);
  assert.strictEqual(boxOf(el, 'a').width, 200, 'each the whole');
  assert.deepStrictEqual(widths('b', 2), [20, 100]);
  assert.deepStrictEqual(widths('c', 2), [80, 80], 'wider than the group');
  assert.deepStrictEqual(widths('e', 3), [90, 90, 90]);
  assert.deepStrictEqual(widths('j', 2), [100, 100]);
  assert.deepStrictEqual(widths('i', 2), [150, 150]);
  assert.deepStrictEqual(widths('g', 2), [10, 10], 'by their content');
  assert.deepStrictEqual(widths('h', 2), [100, 100], "the group's own");
  assert.deepStrictEqual(widths('k', 2), [10, 10]);
  assert.deepStrictEqual(widths('m', 2), [150, 100]);
  assert.deepStrictEqual(widths('n', 3), [100, 100, 200]);
  assert.deepStrictEqual(widths('fa', 3), [120, 120, 120], 'shared alike');
  assert.deepStrictEqual(widths('fb', 3), [50, 50, 260]);
  assert.deepStrictEqual(widths('fg', 3), [100, 100, 160]);
  assert.deepStrictEqual(widths('fc', 3), [20, 20, 320]);
});

metric(
  "a column group's image is placed in the box its cells make, and a row's against its cells",
  async () => {
    const { result } = await renderWithBytes(
      '<style>body{margin:0}td{padding:0;height:30px;width:30px}' +
        'table{border-spacing:10px}' +
        // the group's two columns: its image at the bottom right of both
        '#g{background:url(r.png) no-repeat 100% 100%}' +
        // the row's at its first cell's corner, not the spacing's
        '#r{background:url(r.png) no-repeat 0 0}</style>' +
        '<table><colgroup id="g"><col><col></colgroup><col>' +
        '<tr><td></td><td></td><td></td></tr></table>' +
        '<table><tr id="r"><td></td><td></td></tr></table>',
      { 'r.png': RED_PNG },
    );
    const ctx = result.ctx;
    // the group runs from x 10 to 80, y 10 to 40: the 10px square ends there
    await expectPixel(ctx, 75, 35, '#ff0000', {
      message: 'group, bottom right',
    });
    await expectPixel(ctx, 15, 15, '#ffffff', { message: 'group, top left' });
    // the second table starts at y 50; its first cell at x 10, y 60
    await expectPixel(ctx, 15, 65, '#ff0000', { message: 'row, at its cell' });
    await expectPixel(ctx, 25, 65, '#ffffff', {
      message: 'row, past the tile',
    });
  },
);

metric(
  'a table that does not let its content overflow clips it to the table box, its caption outside',
  async () => {
    const { result } = await renderWithBytes(
      '<style>body{margin:0}table{overflow:hidden;border-spacing:0}' +
        'caption{height:20px;background:#0000ff}td{padding:0}' +
        'div{width:20px;height:20px;margin-top:-10px;background:#ff0000}</style>' +
        '<table><caption></caption><tr><td><div></div></td></tr></table>',
      {},
    );
    const ctx = result.ctx;
    // the caption is drawn, and the cell's block does not reach up over it
    await expectPixel(ctx, 10, 15, '#0000ff', { message: 'the caption' });
    await expectPixel(ctx, 10, 25, '#ff0000', { message: 'in the table box' });
  },
);

metric(
  "a table is painted in the flow's passes: its backgrounds and borders with the blocks', its cells' floats and lines with theirs",
  async () => {
    // CSS 2.1 Appendix E, step 4: a table's background, its parts' and its
    // cells', and its borders, are painted with the backgrounds of the
    // blocks around it, and what its cells hold in the passes after,
    // floats and then lines — as Chrome, Firefox and Safari paint and
    // hit-test it, its captions outside the clip of a table that clips. It
    // was painted whole at the lines' turn, over the block after it that a
    // negative margin drew up over it, while the hit test found that block,
    // and its collapsed borders over what its cells held.
    const { node, result } = await render(
      '<style>body{margin:0}section{height:60px}' +
        'table{border-spacing:0;width:300px}td{padding:0}' +
        '.b{height:40px;margin-top:-20px;background:#0000ff}' +
        '.f{float:left;width:100px;height:40px;background:#ff0000}' +
        '.c{border-collapse:collapse}.c td{height:20px;' +
        'border:10px solid #00ff00;vertical-align:top}</style>' +
        // the table's background, under the block after it
        '<section><table style="height:40px;background:#ff0000"><tr><td>' +
        '</td></tr></table><div class="b" id="b1"></div></section>' +
        // a cell's
        '<section><table><tr><td style="height:40px;background:#ff0000">' +
        '</td></tr></table><div class="b" id="b2"></div></section>' +
        // a collapsed border
        '<section><table class="c"><tr><td></td></tr></table>' +
        '<div class="b" id="b3"></div></section>' +
        // a float in a cell over the block after the table
        '<section><table><tr><td style="height:40px"><div class="f" ' +
        'id="f4"></div></td></tr></table><div class="b"></div></section>' +
        // a float after the table over a cell's background
        '<section><table><tr><td style="height:40px;background:#00ff00">' +
        '</td></tr></table><div style="margin-top:-20px"><div class="f" ' +
        'id="f5"></div></div></section>' +
        // the caption of a table that clips
        '<section><table style="overflow:hidden"><caption style=' +
        '"height:40px;background:#ff0000"></caption></table>' +
        '<div class="b" id="b6"></div></section>' +
        // a cell's inline-block over the collapsed border below it
        '<section><table class="c"><tr><td><span id="s7" style=' +
        '"display:inline-block;vertical-align:top;width:100px;' +
        'height:30px;margin-bottom:-10px;background:#ff0000"></span>' +
        '</td></tr></table></section>',
    );
    const el = view(node);
    const { abs } = el as unknown as { abs: { x: number; y: number } };
    const points: [number, number, string][] = [
      [10, 30, 'b1'],
      [10, 90, 'b2'],
      [10, 157, 'b3'],
      [10, 210, 'f4'],
      [10, 270, 'f5'],
      [10, 330, 'b6'],
      [10, 397, 's7'],
    ];
    for (const [x, y, over] of points) {
      const [r, g, b] = await pixelAt(result.ctx, abs.x + x, abs.y + y);
      const blue = over.startsWith('b');
      assert.ok(
        blue ? b > 200 && r < 100 && g < 100 : r > 200 && g < 100,
        `${over} drawn at ${x},${y}: ${r},${g},${b}`,
      );
      assert.strictEqual(
        el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id,
        over,
        `under the pointer at ${x},${y}`,
      );
    }
  },
);

metric(
  'a caption painted with the positioned boxes is painted once, outside the table box that clips',
  async () => {
    // A translucent caption is a stacking context, painted after the flow
    // with the positioned boxes, and a relative one is one of them: each
    // was painted before the table's clip, as a caption is, and again
    // after the flow inside the clip, which cut all of it away.
    for (const caption of ['opacity:.5', 'position:relative']) {
      const { node } = await render(
        '<style>body{margin:0}table{overflow:hidden;border-spacing:0}' +
          `caption{height:20px;background:#0000ff;${caption}}</style>` +
          '<table><caption></caption><tr><td>x</td></tr></table>',
      );
      const ops: PaintOp[] = [];
      await fillsOf(view(node), ops);
      assert.deepStrictEqual(
        clipsAround(ops, '#0000ff'),
        [[]],
        `${caption}: once, and not cut`,
      );
    }
  },
);

test("a table in an aligned cell keeps its cells' text at their start", async () => {
  // Every mail centres its body in `<td align="center">`, which is
  // `-webkit-center`: the table is centred, and its cells' text is not,
  // since a table resets HTML's alignment as Blink does. An author's own
  // `text-align: center` is inherited into the table as ever.
  const { node } = await render(
    '<style>body{margin:0}table{border-spacing:0}td{padding:0}</style>' +
      '<table width="400"><tr><td align="center">' +
      '<table id="t1" width="200"><tr><td id="c1">text</td></tr></table>' +
      '</td></tr></table>' +
      '<center><table id="t2" width="200"><tr><td id="c2">text</td></tr>' +
      '</table></center>' +
      '<table width="400"><tr><td style="text-align:center">' +
      '<table width="200"><tr><td id="c3">text</td></tr></table>' +
      '</td></tr></table>',
    400,
  );
  const el = view(node);
  const align = (id: string) =>
    (boxOf(el, id) as unknown as { style: { textAlign: string } }).style
      .textAlign;
  assert.strictEqual(boxOf(el, 't1').x, 100, 'the table centred');
  assert.strictEqual(align('c1'), 'start');
  assert.strictEqual(boxOf(el, 't2').x, 100);
  assert.strictEqual(align('c2'), 'start');
  assert.strictEqual(align('c3'), 'center', "the author's own centring");
});

test("a header cell is centred where its row's alignment is the initial value, and takes its row's otherwise", async () => {
  // HTML 15.3.8: github.blog sets its tables `text-align: left`, and Chrome
  // sets their header rows at the left with the rows under them, where a
  // header cell set `center` was centred whatever its table said. Chrome
  // 154, Firefox and WebKit give each of these the same value.
  const { node } = await render(
    '<table><tr><th id="a">a</th></tr></table>' +
      '<table style="text-align:left"><tr><th id="b">b</th></tr></table>' +
      '<table><tr style="text-align:right"><th id="c">c</th></tr></table>' +
      '<div style="text-align:right"><table><tr><th id="d">d</th></tr>' +
      '</table></div>' +
      '<table style="text-align:left"><tr><th id="e" style="text-align:center">' +
      'e</th></tr></table>' +
      '<table style="text-align:start"><tr><th id="f">f</th></tr></table>' +
      '<table style="text-align:end"><tr><th id="g">g</th></tr></table>' +
      '<table style="text-align:justify"><tr><th id="h">h</th></tr></table>' +
      '<table><tr><th id="i"><div id="j">j</div></th></tr></table>',
    400,
  );
  const el = view(node);
  const align = (id: string) =>
    (boxOf(el, id) as unknown as { style: { textAlign: string } }).style
      .textAlign;
  assert.deepStrictEqual(
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map(align),
    [
      'center',
      'left',
      'right',
      'right',
      'center',
      'center',
      'end',
      'justify',
      'center',
      'center',
    ],
  );
});

metric('a cell whose width adds a percentage to a length is auto', async () => {
  const { el } = await renderWithBytes(
    '<html><head><style>table { table-layout: fixed; width: 500px; ' +
      'border-spacing: 0 } td { padding: 0 }</style></head><body><table><tr>' +
      '<td id="a" style="width: calc(50% + 1px)">x</td>' +
      '<td style="width: 100px">y</td></tr></table>' +
      '<table><tr><td id="b" style="width: calc(50%)">x</td>' +
      '<td>y</td></tr></table></body></html>',
    {},
  );
  assert.strictEqual(boxOf(el, 'a').width, 400);
  assert.strictEqual(boxOf(el, 'b').width, 250);
});

metric(
  "a table cell's min-content is its widest word, read or probed",
  async () => {
    // squeezed to nothing, each column is its min-content wide: read from
    // the words where they break only at spaces, and probed where they may
    // break elsewhere — a hyphen here
    const { node } = await render(
      '<style>body{margin:0}td{padding:0 3px}.f{float:left;clear:left;' +
        'padding:0 3px}</style>' +
        '<table style="width:1px;border-spacing:0"><tr>' +
        '<td id="a">alpha betalong gamma</td>' +
        '<td id="b">foo<b>barbaz</b> qux</td>' +
        '<td id="c"><div style="padding:0 7px">word longerword</div></td>' +
        '<td id="d">well-known</td>' +
        '<td id="e">café crème brûlée</td>' +
        '</tr></table>' +
        '<div style="width:1000px"><div class="f" id="ra">betalong</div>' +
        '<div class="f" id="rb">foo<b>barbaz</b></div>' +
        '<div class="f" id="rc" style="padding:0 10px">longerword</div>' +
        '<div class="f" id="rd1">well-</div><div class="f" id="rd2">known</div>' +
        '<div class="f" id="re">crème brûlée</div></div>',
    );
    const el = view(node);
    const width = (id: string) => boxOf(el, id).width;
    assert.strictEqual(width('a'), width('ra'));
    assert.strictEqual(width('b'), width('rb'), 'a word across two runs');
    assert.strictEqual(width('c'), width('rc'), "a block's padding counted");
    assert.strictEqual(
      width('d'),
      Math.max(width('rd1'), width('rd2')),
      'the hyphen is a break, which the probe finds',
    );
    assert.strictEqual(width('e'), width('re'), 'a no-break space joins');
  },
);

metric('a table of plain text is laid out at no pixel width', async () => {
  // its cells' min-content widths are read from their words: the probe a
  // pixel wide was four fifths of a table's first layout on X11
  const words = 'Some words in a cell that wraps. ';
  const { node } = await render(
    `<table style="width:300px"><tr><td>${words}</td><td>${words.repeat(2)}` +
      '</td><td>42.00</td></tr></table>',
  );
  const el = view(node) as unknown as {
    app: { fonts: FontsLike };
    _source: { document: unknown };
    _cascade: unknown;
  };
  const engine = el.app.fonts;
  const widths: number[] = [];
  const spy: FontsLike = {
    layout: (content, style, options) => {
      if (options?.maxWidth !== undefined) widths.push(options.maxWidth);
      return engine.layout(content, style, options);
    },
    match: (family, style) => engine.match(family, style),
  };
  const { buildBoxes } = await import('../../src/html/layout/boxes.js');
  const { layoutDocument } = await import('../../src/html/layout/block.js');
  const tree = buildBoxes(el._source.document as never, {
    cascade: el._cascade as never,
    scale: 1,
    imageSize: () => null,
    urlSize: () => null,
    controlSize: () => ({ width: 0, height: 0 }) as never,
  });
  layoutDocument(tree, spy, 400, 600);
  assert.ok(widths.length > 0);
  assert.ok(!widths.some((w) => w <= 1), `widths: ${widths.join(', ')}`);
});

test("a table's height goes to its rows as a browser gives it", async () => {
  // It went to every row in proportion to its height, so the rows whose
  // cells set one grew, and an empty row between them stayed empty. CSS
  // 2.1 leaves it open (17.5.3); browsers give it to the rows a percentage
  // sets, up to it, then to the rows nothing sets, and to the empty ones
  // where every other row is set
  const { node } = await render(
    '<style>body{margin:0}table{border-spacing:0;height:300px}td{padding:0}' +
      '</style>' +
      '<table><tr id="a"><td style="height:50px"></td></tr>' +
      '<tr id="b"><td></td></tr>' +
      '<tr id="c"><td style="height:50px"></td></tr></table>' +
      '<table><tr id="d"><td>x</td></tr>' +
      '<tr id="e"><td style="height:50px">y</td></tr></table>' +
      '<table><tr id="f" style="height:50%"><td></td></tr>' +
      '<tr id="g"><td>x</td></tr></table>',
  );
  const el = view(node);
  const height = (id: string) => boxOf(el, id).height;
  assert.deepStrictEqual(
    ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(height),
    [50, 200, 50, 250, 50, 150, 150],
  );
});

test('what a spanning cell needs past its rows is shared out over them as Chrome shares it', async () => {
  // It all went to the last row the cell spans. Chrome shares it out much
  // as it does a table's height (Blink's `DistributeExcessBlockSizeToRows`),
  // and the numbers are its: in proportion over the rows nothing sets; to
  // the rows that set a height, and not the empty ones beside them; to a
  // row another spanning cell starts in, taking the inner of two spanning
  // cells first; and a percentage row, of a height not known yet, is one
  // nothing sets.
  const { node } = await render(
    '<style>body{margin:0} table{border-spacing:0}' +
      ' td{padding:0;vertical-align:top} i{display:block;width:10px}</style>' +
      '<table style="border-spacing:2px">' +
      '<tr id="a1"><td><i style="height:50px"></i></td>' +
      '<td rowspan="2" style="height:100px"><i></i></td></tr>' +
      '<tr id="a2"><td><i style="height:20px"></i></td></tr></table>' +
      '<table><tr id="b1"><td style="height:30px"></td>' +
      '<td rowspan="3" style="height:90px"><i></i></td></tr>' +
      '<tr id="b2"><td></td></tr>' +
      '<tr id="b3"><td style="height:30px"></td></tr></table>' +
      '<table><tr id="c1"><td><i style="height:20px"></i></td>' +
      '<td rowspan="3" style="height:200px"><i></i></td><td></td></tr>' +
      '<tr id="c2"><td><i style="height:20px"></i></td>' +
      '<td rowspan="2" style="height:150px"><i></i></td></tr>' +
      '<tr id="c3"><td><i style="height:20px"></i></td></tr></table>' +
      '<table><tr id="d1" style="height:10%"><td><i style="height:50px"></i>' +
      '</td><td rowspan="2" style="height:100px"><i></i></td></tr>' +
      '<tr id="d2"><td><i style="height:20px"></i></td></tr></table>',
  );
  const el = view(node);
  const height = (id: string) => Math.round(boxOf(el, id).height * 10) / 10;
  assert.deepStrictEqual(
    ['a1', 'a2', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3', 'd1', 'd2'].map(height),
    [70, 28, 45, 0, 45, 20, 105, 75, 71.4, 28.6],
  );
});

test('a table a flex box or a grid stretches gives the height to its rows, and a grid stretches it across', async () => {
  // A flex or grid layout gave a table item its height by setting the box's,
  // and a table shares out only the height it sets: the table was 120 tall
  // around a row as tall as its content, and a cell's `vertical-align` had
  // nothing to centre in. The height given is a least one, as the table's
  // own is (CSS 2.1 17.5.3), and its captions take their part of it (CSS
  // Flexbox 1, 4). And `normal` stretches a table grid item across its area
  // as it does any box that is not replaced (CSS Grid 1, 6.2): as wide as
  // its columns, as in a block's flow, it stopped at them, as Chrome's does
  // not. Measured against Chrome: 116 of 120 to the row, 396 of 400 across.
  const table = (id: string, attributes = '', caption = '') =>
    `<table id="${id}t"${attributes}>${caption}<tbody><tr>` +
    `<td id="${id}" style="vertical-align:middle">` +
    `<div id="${id}x" style="width:10px;height:20px"></div></td></tr></tbody>` +
    '</table>';
  const { node } = await render(
    '<style>body{margin:0}td{padding:0}table{border-spacing:2px}</style>' +
      `<div style="display:flex;height:120px">${table('f')}</div>` +
      // stretched to a line no height of its own made
      '<div style="display:flex"><div style="height:80px;width:10px"></div>' +
      `${table('l')}</div>` +
      '<div style="display:flex;flex-direction:column;height:200px">' +
      `<div style="height:80px"></div>${table('c', ' style="flex:1"')}</div>` +
      `<div style="display:grid;grid-template-rows:120px">${table('g')}</div>` +
      '<div style="display:grid;grid-template-rows:120px">' +
      `${table('p', '', '<caption style="height:20px"></caption>')}</div>` +
      // and no shorter than its rows, however short its line or its area
      `<div style="display:flex;height:10px">${table('s')}</div>` +
      `<div style="display:grid;grid-template-rows:10px">${table('r')}</div>` +
      // and `start` sizes it to fit, as in a block's flow
      `<div style="display:grid;justify-items:start">${table('j')}</div>`,
  );
  const el = view(node);
  const box = (id: string) => boxOf(el, id);
  const rect = (id: string) => {
    const b = box(id);
    return [b.width, b.height];
  };
  // the content in the middle of the cell, which is the row's height
  const centred = (id: string) => box(`${id}x`).y - box(id).y;
  assert.deepStrictEqual(rect('ft'), [14, 120], 'stretched down its line');
  assert.deepStrictEqual(rect('f'), [10, 116], 'and its row with it');
  assert.strictEqual(centred('f'), 48, 'its content centred in the row');
  assert.deepStrictEqual(rect('l'), [10, 76], "to a line's height");
  assert.strictEqual(box('ct').height, 120, 'flexed down a column');
  assert.strictEqual(box('c').height, 116);
  assert.deepStrictEqual(rect('gt'), [400, 120], 'stretched across its area');
  assert.deepStrictEqual(rect('g'), [396, 116], 'and down it');
  assert.strictEqual(centred('g'), 48);
  assert.deepStrictEqual(rect('p'), [396, 96], 'its caption given its part');
  assert.deepStrictEqual(rect('st'), [14, 24], 'no shorter than its row');
  assert.deepStrictEqual(rect('rt'), [400, 24], 'in an area shorter than it');
  assert.deepStrictEqual(rect('jt'), [14, 24], 'fit to its content at start');
});

test('a table a flex box stretches across a column or flexes along a row is as wide as that', async () => {
  // A flex layout gave a table item its width and the table shrank to its
  // columns, as one does in a block's flow: 14 wide at the start of a column
  // 300 wide, and `flex: 1` along a row stopped at its columns. A flex box
  // stretches a table as it does any item that is not replaced (CSS Flexbox
  // 9.4, step 11), and an item along a row is the size its line flexed it
  // to (9.7). Measured against Chrome, every number here.
  const cell = (id: string, width = 10) =>
    `<td id="${id}"><div style="width:${width}px;height:20px"></div></td>`;
  const table = (id: string, attributes = '') =>
    `<table id="${id}t"${attributes}><tbody><tr>${cell(id)}</tr></tbody>` +
    '</table>';
  const column = (inside: string, style = '') =>
    `<div style="display:flex;flex-direction:column;width:300px${style}">` +
    `${inside}</div>`;
  const { node } = await render(
    '<style>body{margin:0}td{padding:0}table{border-spacing:2px}</style>' +
      column(table('a')) +
      column(table('s', ' style="align-self:stretch"'), ';align-items:center') +
      // where it is not stretched, as wide as its columns
      column(table('k'), ';align-items:flex-start') +
      column(table('m', ' style="margin:0 auto"')) +
      '<div style="display:flex;width:300px">' +
      `${table('g', ' style="flex:1"')}${table('h', ' style="flex:2"')}</div>` +
      `<div style="display:flex;width:300px">${table('n')}</div>` +
      // its columns share what it is wider than they are
      column(
        `<table id="dt"><tbody><tr>${cell('d1')}${cell('d2', 30)}</tr>` +
          '</tbody></table>',
      ) +
      // no narrower than they can be, however narrow the column
      '<div style="display:flex;flex-direction:column;width:5px">' +
      `${table('w')}</div>` +
      column(table('o', ' style="width:100px"')) +
      '<div><div style="display:inline-flex;flex-direction:column">' +
      `${table('i')}<div style="width:200px;height:10px"></div></div></div>`,
  );
  const el = view(node);
  const rect = (id: string) => {
    const b = boxOf(el, id);
    return [b.width, b.height];
  };
  assert.deepStrictEqual(rect('at'), [300, 24], 'stretched across a column');
  assert.deepStrictEqual(rect('a'), [296, 20], 'and its cell with it');
  assert.deepStrictEqual(rect('st'), [300, 24], 'by its own align-self');
  assert.deepStrictEqual(rect('kt'), [14, 24], 'at the start of a column');
  assert.deepStrictEqual(rect('mt'), [14, 24], 'between auto margins');
  assert.strictEqual(boxOf(el, 'mt').x, 143, 'centred by them');
  assert.deepStrictEqual(rect('gt'), [100, 24], 'flexed along a row');
  assert.deepStrictEqual(rect('ht'), [200, 24]);
  assert.strictEqual(boxOf(el, 'ht').x, 100);
  assert.deepStrictEqual(rect('g'), [96, 20]);
  assert.deepStrictEqual(rect('nt'), [14, 24], 'as wide as it is along a row');
  assert.deepStrictEqual(
    [rect('d1')[0], rect('d2')[0]],
    [73.5, 220.5],
    'its columns sharing what it is wider by',
  );
  assert.deepStrictEqual(rect('wt'), [14, 24], 'no narrower than its columns');
  assert.deepStrictEqual(rect('ot'), [100, 24], 'its own width its own');
  assert.deepStrictEqual(rect('it'), [200, 24], 'as wide as a wider sibling');
});

test('a table flex item is no smaller than its rows or its columns, and an absolute one between two offsets is as tall as its rows', async () => {
  // Yoga flexed a table item as small as its line, whatever a table can be,
  // and the next item went where that ended, over the rest of it: down a
  // column 40 tall, a table of a 60px row was flexed to 20 beside its next
  // item, and laid out 64 tall around it. A table is no smaller than its
  // rows down a column, nor than its columns at their narrowest along a
  // row, whatever its own least or its own size says (Blink: "Tables can't
  // shrink below their min-intrinsic size"), and its automatic minimum
  // down a column takes in the spacing under its rows, which read as a
  // block's content it did not. A table flexed shorter than a height of its
  // own is as short as that, where its rows let it be. And an absolutely
  // positioned table is as tall as its rows between two offsets, as it is
  // as wide as its columns between two (Blink: "Replaced/tables don't
  // stretch in abspos"), where it was stretched down around rows that were
  // not. Measured against Chrome, every number here.
  const table = (id: string, attributes: string, width: number, h = 20) =>
    `<table id="${id}t"${attributes}><tbody><tr><td id="${id}">` +
    `<div style="width:${width}px;height:${h}px"></div></td></tr></tbody>` +
    '</table>';
  const column = (inside: string, next: string) =>
    '<div style="display:flex;flex-direction:column;height:40px">' +
    `${inside}<div id="${next}" style="height:20px"></div></div>`;
  const row = (inside: string, next: string) =>
    `<div style="display:flex;width:60px">${inside}` +
    `<div id="${next}" style="min-width:0;width:20px;height:10px"></div>` +
    '</div>';
  const { node } = await render(
    '<style>body{margin:0}td{padding:0}table{border-spacing:2px}</style>' +
      column(table('a', ' style="min-height:0"', 10, 60), 'an') +
      column(table('h', ' style="height:100px"', 10, 60), 'hn') +
      column(table('s', '', 10, 60), 'sn') +
      row(table('r', ' style="min-width:0"', 70), 'rn') +
      row(table('v', ' style="width:30px"', 70), 'vn') +
      '<div style="position:relative;height:100px">' +
      `${table('p', ' style="position:absolute;top:0;bottom:0"', 10)}</div>` +
      '<div style="position:relative;height:100px">' +
      table(
        'q',
        ' style="position:absolute;top:0;bottom:0;margin:auto 0"',
        10,
      ) +
      '</div>',
  );
  const el = view(node);
  const box = (id: string) => boxOf(el, id);
  // where the next item starts, from the table's top or its left
  const below = (id: string) => box(`${id}n`).y - box(`${id}t`).y;
  const after = (id: string) => box(`${id}n`).x - box(`${id}t`).x;
  assert.strictEqual(box('at').height, 64, 'no shorter than its rows');
  assert.strictEqual(below('a'), 64, 'and the next item after them');
  assert.strictEqual(box('an').height, 0, 'which gives up its height');
  assert.strictEqual(box('ht').height, 64, 'flexed under its own height');
  assert.strictEqual(box('h').height, 60, 'its row as tall as its content');
  assert.strictEqual(below('h'), 64);
  assert.strictEqual(box('st').height, 64);
  assert.strictEqual(below('s'), 64, 'the spacing under its rows taken in');
  assert.strictEqual(box('rt').width, 74, 'no narrower than its columns');
  assert.strictEqual(after('r'), 74, 'and the next item after them');
  assert.strictEqual(box('rn').width, 0);
  assert.strictEqual(box('vt').width, 74, 'whatever width it has');
  assert.strictEqual(after('v'), 74);
  assert.deepStrictEqual(
    [box('pt').width, box('pt').height],
    [14, 24],
    'absolute between two offsets, as tall as its row',
  );
  assert.strictEqual(
    box('qt').y - box('pt').y,
    138,
    'its auto margins centring it',
  );
});

test("a table flex item's captions go on top of its flex basis and its height down a column, as its border does", async () => {
  // A table's flex sizes are its table box's, and down a column its
  // captions count as its border and padding do (CSS Flexbox 1, 4): a
  // content box's 50px is the rows', with the border and the caption on
  // top. The caption was taken into the 50px, and the table came out 30px
  // short of Chrome's, its row 20 where it is 50 (WPT's
  // table-as-item-inflexible-in-column-2). A border-box length takes the
  // caption in, as it does the border, down to the rows and the caption.
  const item = (id: string, flex: string, sizing = 'content-box') =>
    '<div style="display:flex;flex-direction:column;height:300px">' +
    `<div id="${id}t" style="display:table;box-sizing:${sizing};` +
    `border:10px solid;width:80px;flex:${flex}">` +
    '<div style="display:table-caption;height:10px;border:10px solid">' +
    '</div><div style="display:table-row">' +
    `<div id="${id}" style="display:table-cell;padding:0;height:5px">` +
    `</div></div></div><div id="${id}n" style="height:10px"></div></div>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      item('b', '0 0 50px') +
      item('h', 'none;height:50px') +
      item('g', '1 1 50px') +
      item('x', '0 0 50px', 'border-box'),
  );
  const el = view(node);
  const box = (id: string) => boxOf(el, id);
  const below = (id: string) => box(`${id}n`).y - box(`${id}t`).y;
  assert.strictEqual(
    box('bt').height,
    100,
    'the basis, its border and its caption',
  );
  assert.strictEqual(box('b').height, 50, 'its row the basis');
  assert.strictEqual(below('b'), 100, 'and the next item after it');
  assert.strictEqual(box('ht').height, 100, 'a height of its own the same');
  assert.strictEqual(below('h'), 100);
  assert.strictEqual(box('gt').height, 290, 'growing from there');
  assert.strictEqual(below('g'), 290);
  assert.strictEqual(box('xt').height, 55, 'a border box its rows at least');
  assert.strictEqual(below('x'), 55);
});

test("a cell's align-content takes over from its vertical-align, and a caption's aligns it as a block's does", async () => {
  // CSS Box Alignment 3, 5.1: a cell's `align-content` other than
  // `normal` places its content as `vertical-align` would; it was read by
  // no one, and `start` in a cell left the content in the middle (WPT's
  // css-align/blocks/align-content-table-cell and
  // align-content-block-display-coverage)
  const { node } = await render(
    '<style>body{margin:0}table{border-spacing:0}td{padding:0;height:50px;' +
      'vertical-align:middle}div{height:20px}' +
      'caption{height:40px;align-content:end}</style>' +
      '<table><caption><div id="cap"></div></caption><tr>' +
      '<td style="align-content:start"><div id="s"></div></td>' +
      '<td style="align-content:unsafe end"><div id="e"></div></td>' +
      '<td style="align-content:safe center"><div id="c"></div></td>' +
      '<td><div id="m"></div></td></tr></table>',
  );
  const el = view(node);
  const top = (id: string) => el.elementRect(findById(el.document, id)!)!.y;
  // the caption 40 tall, its content at its end; the row under it
  assert.strictEqual(top('cap'), 20);
  assert.strictEqual(top('s'), 40);
  assert.strictEqual(top('e'), 70);
  assert.strictEqual(top('c'), 55);
  assert.strictEqual(top('m'), 55);
});

test("an inline table whose first row has no line stands on the bottom of its cell's content", async () => {
  // a baseline synthesized from an empty cell is the bottom of its content
  // edge, as Chrome and Firefox have it
  const { node } = await render(
    '<style>body{margin:0;font:20px/1 sans-serif}table{display:inline-table;' +
      'border:3px solid;border-spacing:0}td{width:10px;padding:0}</style>' +
      '<div id="line"><span id="x">X</span>' +
      '<table id="padded"><tr><td style="padding:50px 0 100px"></td></tr></table>' +
      '<table id="plain"><tr><td style="height:30px"></td></tr></table></div>',
  );
  const el = view(node);
  const padded = boxOf(el, 'padded');
  const plain = boxOf(el, 'plain');
  // each table's baseline is on the line's, 3px of border above its row
  assert.strictEqual(padded.y + 3 + 50, plain.y + 3 + 30);
});

test('an inline table whose first row has no line stands on the lowest content in that row', async () => {
  // empty cells of other borders are stretched to the row, so the one with
  // the thinnest border has the lowest content edge, which Chrome and
  // Firefox stand the table on (WPT's flex-align-baseline-table-001)
  const { node } = await render(
    '<style>body{margin:0;font:20px/1 sans-serif}table{display:inline-table;' +
      'border-spacing:0}td{padding:5px}</style>' +
      '<div><table id="cells"><tr><td style="border:solid 10px"></td>' +
      '<td style="border:solid 5px"></td><td style="border:solid 20px"></td>' +
      '</tr></table>' +
      '<table id="plain"><tr><td style="height:30px;padding:0"></td></tr></table></div>',
  );
  const el = view(node);
  const cells = boxOf(el, 'cells');
  const plain = boxOf(el, 'plain');
  // a row 50 tall: the second cell's ends 5px of border and 5 of padding up
  assert.strictEqual(cells.height, 50);
  assert.strictEqual(cells.y + 40, plain.y + 30);
});

test('a fixed table that is a percentage wide is as wide as what is around it can be, and never narrower than its columns at its narrowest', async () => {
  // Its max-content width is its columns' in no engine but endless, so that
  // what shrinks to fit it fills its room (WPT's css-tables/tentative/
  // table-fixed-minmax). It was its columns', and a float or a cell around
  // one was as narrow as they are
  const table = (id: string) =>
    `<table id="${id}"><tr><td style="width:60px"></td></tr></table>`;
  const { node } = await render(
    '<!doctype html><style>body{margin:0}' +
      'table{table-layout:fixed;width:100%;border-spacing:0}td{padding:0}' +
      '.auto{table-layout:auto;width:auto}</style>' +
      `<div id="float" style="float:left">${table('in-float')}</div>` +
      '<table class="auto" id="outer" style="clear:both"><tr><td>' +
      `${table('in-cell')}</td></tr></table>` +
      `<div id="flex" style="display:flex">${table('item')}` +
      '<i style="flex:0 0 100px"></i></div>' +
      `<div id="least" style="width:min-content">${table('narrow')}</div>` +
      `<div id="most" style="width:max-content">${table('wide')}</div>` +
      // and a length or an auto width is what it was
      `<div id="set" style="float:left"><table style="width:80px"><tr><td>` +
      '</td></tr></table></div>',
  );
  const el = view(node);
  const width = (id: string) => boxOf(el, id).width;
  for (const [id, expected] of [
    ['float', 400],
    ['in-float', 400],
    ['outer', 400],
    ['in-cell', 400],
    ['flex', 400],
    ['item', 300],
    ['least', 60],
    ['narrow', 60],
    ['set', 80],
  ] as const) {
    assert.strictEqual(width(id), expected, id);
  }
  assert.ok(width('most') > 100000, `${width('most')}`);
  assert.strictEqual(width('wide'), width('most'));
});

test('a fixed-layout table with a stretch width is fixed to it, where it was sized by its content', async () => {
  // `stretch` is a width the table has, the room its margins leave, which
  // a fixed layout is fixed to as to a length (csswg-drafts#10937; WPT's
  // stretch/fixed-table-1 and css-tables/fixed-layout-2), and an `auto`
  // layout with one is no narrower than its content still
  const table = (id: string, style: string) =>
    `<div style="width:100px"><div id="${id}" style="display:table;${style}">` +
    '<div style="display:table-cell;width:100px">' +
    '<div style="width:200px;height:10px"></div></div></div></div>';
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      table('fixed', 'table-layout:fixed;width:stretch') +
      table('alias', 'table-layout:fixed;width:-webkit-fill-available') +
      table('auto', 'width:stretch') +
      table('none', 'table-layout:fixed'),
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'fixed').width, 100);
  assert.strictEqual(boxOf(el, 'alias').width, 100);
  assert.strictEqual(boxOf(el, 'auto').width, 200);
  assert.strictEqual(boxOf(el, 'none').width, 200, 'no width to fix it to');
});

test("a relative row's percentage down is of its row group's own height, not the height its rows make it", async () => {
  // WPT's position-relative-011, as Chromium and Gecko have it: the group
  // is 10px tall by its style and 100px by its row
  const { node } = await render(
    '<style>body{margin:0}table{border-spacing:0}td{padding:0}</style>' +
      '<table><tbody style="height:10px"><tr id="r" style="position:relative;top:100%">' +
      '<td><div style="width:100px;height:100px"></div></td></tr></tbody></table>' +
      '<table><tbody style="height:50%"><tr id="p" style="position:relative;top:100%">' +
      '<td><div style="width:100px;height:100px"></div></td></tr></tbody></table>',
  );
  const el = view(node);
  const row = boxOf(el, 'r') as LaidBox & { parent: LaidBox };
  assert.strictEqual(row.y - row.parent.y, 10);
  // a group whose height is a percentage of nothing has none
  const free = boxOf(el, 'p') as LaidBox & { parent: LaidBox };
  assert.strictEqual(free.y - free.parent.y, 0);
});

metric(
  "a positioned row's and a positioned cell's collapsed borders are painted over their backgrounds",
  async () => {
    // A row or a cell that is positioned is a layer of its own, painted after
    // the table's flow, and its background covered the collapsed borders the
    // table had painted there; Blink paints such a part's borders with it
    // (crbug.com/1180773; css-tables/collapsed-border-positioned-tr-td), moved
    // with its relative offset
    const { node, result } = await render(
      '<style>body{margin:0;background:#ffffff} td{width:50px;height:50px;' +
        'padding:0;background:#ffff00;border:2px solid #0000ff}</style>' +
        '<table style="border-collapse:collapse">' +
        '<tr style="position:relative"><td id="a"></td><td id="b"></td></tr>' +
        '<tr><td id="c" style="position:relative"></td>' +
        '<td id="d" style="position:relative;top:10px"></td></tr></table>',
    );
    const el = view(node);
    const { abs } = el as unknown as { abs: { x: number; y: number } };
    const at = (x: number, y: number, colour: string, message: string) =>
      expectPixel(result.ctx, abs.x + x, abs.y + y, colour, { message });
    const b = boxOf(el, 'b');
    const c = boxOf(el, 'c');
    const d = boxOf(el, 'd');
    const middle = (box: LaidBox) => Math.round(box.y + box.height / 2);
    await at(b.x, middle(b), '#0000ff', "between the positioned row's cells");
    await at(b.x - 1, middle(b), '#0000ff', 'both halves of it');
    await at(c.x + 10, c.y, '#0000ff', 'above a positioned cell');
    await at(d.x, middle(c), '#0000ff', 'between two positioned cells');
    await at(d.x + 10, d.y, '#0000ff', 'above the cell its offset moved');
    await at(d.x + 10, d.y + 5, '#ffff00', 'inside it');
  },
);

test('a table with a width of its own is as wide as its widest caption can be, where that is wider', async () => {
  // CSS Tables 3, 3.9.4: the table's width is the widest of its own, its
  // captions' least and its grid's least, which Chromium, Firefox and
  // WebKit all take, fixed layout or not, with columns or none; the columns
  // share what a caption adds as they share a width of the table's own
  // (css-tables/width-distribution/computing-table-width-0). A caption's
  // `min-width` counts, a percentage in it of nothing, as Chromium has it
  // (css-tables/caption-cyclic-percentage)
  const caption =
    '<caption><span style="display:inline-block;width:100px;height:10px">' +
    '</span></caption>';
  const { node } = await render(
    '<style>body{margin:0} table{border-spacing:0} td{padding:0}</style>' +
      `<table id="a" style="width:50px;border:2px solid">${caption}<tr><td></td></tr></table>` +
      `<table id="b" style="width:50px;border:2px solid">${caption}</table>` +
      `<table id="c" style="width:50px;border:2px solid;table-layout:fixed">${caption}` +
      '<tr><td id="c1"></td><td id="c2"></td></tr></table>' +
      `<table id="d" style="width:150px;border:2px solid">${caption}<tr><td></td></tr></table>` +
      '<div id="e" style="display:inline-block;border:10px solid">' +
      '<div style="display:table-caption;min-width:calc(100px + 0%)"></div></div>' +
      '<table id="f" style="width:50px"><caption style="min-width:80px"></caption>' +
      '<tr><td></td></tr></table>',
  );
  const el = view(node);
  const widths = ['a', 'b', 'c', 'd', 'e', 'f', 'c1', 'c2'].map(
    (id) => boxOf(el, id).width,
  );
  assert.deepStrictEqual(widths, [100, 100, 100, 150, 120, 80, 48, 48]);
});

test('no collapsed border is drawn inside a cell another overlaps', async () => {
  // cells spanning rows and cells spanning columns share slots, and the
  // rows' and the columns' own borders cross both of them (WPT's
  // css-tables/tentative/border-collapse-spanning-cells-004)
  const red = await fillsIn(
    '<style>table{border-collapse:collapse;border:30px solid #008000}' +
      'tr,col{border:20px solid #ff0000}' +
      'td{padding:0;border:20px solid #008000}' +
      'td[rowspan],td[colspan]{border:none}i{display:block;height:20px}' +
      '.w{width:20px}</style><table><col><col><col><col>' +
      '<tr><td><i class="w"></i></td><td rowspan="4"><i class="w"></i></td>' +
      '<td><i class="w"></i></td><td rowspan="4"><i class="w"></i></td></tr>' +
      '<tr><td colspan="4"><i></i></td></tr>' +
      '<tr><td><i></i></td><td><i></i></td></tr>' +
      '<tr><td colspan="4"><i></i></td></tr></table>',
    '#ff0000',
  );
  assert.deepStrictEqual(red, []);
});

test('a collapsed border wider than its rows is drawn past the table', async () => {
  // WPT's css-tables/collapsed-border-overflow-005: a layer of its own, the
  // table was drawn no larger than its box
  const { result, node } = await render(
    '<style>html{background:#fff}body{margin:0}.t{display:table;' +
      'table-layout:fixed;writing-mode:vertical-rl;margin-top:40px;' +
      'height:20px;border-collapse:collapse;will-change:transform}' +
      '.r{display:table-row;width:50px}.c{display:table-cell}' +
      '.w{border-bottom:100px solid #008000}</style>' +
      '<div style="display:flow-root;width:100px;height:100px">' +
      '<div class="t"><div class="r"><div class="c w"></div>' +
      '<div class="c"></div></div><div class="r"><div class="c w"></div>' +
      '<div class="c"></div></div></div></div>',
  );
  const { abs } = view(node);
  await expectPixel(result.ctx, abs.x + 50, abs.y + 3, '#008000');
  await expectPixel(result.ctx, abs.x + 50, abs.y + 97, '#008000');
});

test('a collapsed border that changes colour is repainted past its table', async () => {
  // the grid is the table's drawing, and no ink of the cell's whose border
  // it is (WPT's css-tables/collapsed-border-overflow-007)
  const { result, node } = await render(
    '<style>html{background:#fff}body{margin:0}.t{display:table;' +
      'table-layout:fixed;margin-left:40px;width:20px;' +
      'border-collapse:collapse;will-change:transform}' +
      '.r{display:table-row;height:50px}.c{display:table-cell}' +
      '.w{border-right:100px solid #ff0000}' +
      '.done .w{border-right-color:#008000}</style>' +
      '<div id="t" class="t"><div class="r"><div class="c w"></div>' +
      '<div class="c"></div></div></div>',
  );
  const el = view(node);
  const { abs } = el;
  await expectPixel(result.ctx, abs.x + 3, abs.y + 25, '#ff0000');
  const t = findById(el.document, 't')!;
  await act(() => {
    t.attribs.class = 't done';
    el.touchDocument([
      { type: 'attributes', target: t, attributeName: 'class', oldValue: 't' },
    ]);
  });
  await expectPixel(result.ctx, abs.x + 3, abs.y + 25, '#008000');
  await expectPixel(result.ctx, abs.x + 97, abs.y + 25, '#008000');
});

const sizesOf = async (source: string, ids: string, width = 600) => {
  const { node } = await render(
    '<style>body{margin:0;font:10px/1 KaTeX_Main}table{border-spacing:0}' +
      'td,caption{padding:0}</style>' +
      source,
    width,
  );
  return ids.split('').map((id) => boxOf(view(node), id));
};

test('a table shares its height out among its row groups before their rows', async () => {
  // WPT's css-tables/tentative/table-height-redistribution and
  // height-distribution/extra-height-given-to-all-row-groups-004
  const line = (h: number) => `<div style="height:${h}px;width:9px"></div>`;
  const of = async (table: string) =>
    (await sizesOf(`<table style="height:100px">${table}</table>`, 'ab')).map(
      (b) => Math.round(b.height),
    );
  // a head whose row sets a height keeps it, and one that does not takes
  // its share
  assert.deepStrictEqual(
    await of(
      `<thead id="a"><tr style="height:20px"><td>${line(5)}</td></tr></thead>` +
        `<tbody id="b"><tr style="height:30px"><td>${line(5)}</td></tr></tbody>`,
    ),
    [20, 80],
  );
  assert.deepStrictEqual(
    await of(
      `<thead id="a"><tr><td>${line(10)}</td></tr></thead>` +
        `<tbody id="b"><tr><td>${line(10)}</td></tr></tbody>`,
    ),
    [50, 50],
  );
  // a percentage is of the table, and what is left is the other's
  assert.deepStrictEqual(
    await of(
      `<tbody id="a" style="height:40%"><tr><td>${line(5)}</td></tr></tbody>` +
        `<tbody id="b"><tr><td>${line(5)}</td></tr></tbody>`,
    ),
    [40, 60],
  );
  // and a group with no rows in a table of none has a height all the same
  assert.deepStrictEqual(
    await of(
      '<tbody id="a" style="height:30px"></tbody><tbody id="b"></tbody>',
    ),
    [65, 35],
  );
});

test('a spanning cell’s width goes to its columns as the table’s goes to all of them', async () => {
  // WPT's css-tables/tentative/colspan-redistribution, as Blink shares it
  const wide = (w: number) => `<div style="width:${w}px;height:1px"></div>`;
  const of = async (table: string, style = '') =>
    (await sizesOf(`<table style="${style}">${table}</table>`, 'ab')).map((b) =>
      Math.round(b.width),
    );
  // two columns set to 100 take the rest evenly, whatever they hold
  assert.deepStrictEqual(
    await of(
      `<tr><td id="a" style="width:100px">${wide(25)}</td>` +
        `<td id="b" style="width:100px">${wide(75)}</td></tr>` +
        `<tr><td colspan="2">${wide(300)}</td></tr>`,
      'width:1px',
    ),
    [150, 150],
  );
  // and take nothing of what a cell with no width asks at its most
  const words = '<i style="display:inline-block;width:50px"></i>'.repeat(4);
  assert.deepStrictEqual(
    await of(
      '<col style="width:50px"><col style="width:50px"><tr><td id="a">x</td>' +
        `<td id="b">x</td></tr><tr><td colspan="2">${words}</td></tr>`,
    ),
    [50, 50],
  );
  // a later cell finds the columns as an earlier one left them
  assert.deepStrictEqual(
    await of(
      `<tr><td colspan="2">${wide(200)}</td><td>${wide(50)}</td></tr>` +
        `<tr><td>${wide(50)}</td><td colspan="2">${wide(400)}</td></tr>` +
        `<tr><td id="a">x</td><td id="b">${wide(50)}</td><td>x</td></tr>`,
    ),
    [100, 267],
  );
});

test('a col that starts inside a spanning cell measures from its own column', async () => {
  // WPT's col-offsetwidth-span-starting-inside-spanning-cell
  const { node } = await render(
    '<style>body{margin:0}table{border-spacing:0}td{padding:0}</style>' +
      '<table><col span="2" id="a"><col span="2" id="b"><tr>' +
      '<td colspan="3"><div style="width:150px;height:9px"></div></td>' +
      '<td><div style="width:50px"></div></td></tr></table>',
  );
  const el = view(node);
  const a = el.elementRect(findById(el.document, 'a') as never)!;
  const b = el.elementRect(findById(el.document, 'b') as never)!;
  assert.deepStrictEqual(
    [a.x, a.width, b.x, b.width].map((n) => Math.round(n)),
    [0, 100, 100, 100],
  );
});

test('a cell’s baseline is taken again in the height its rows give it', async () => {
  // WPT's css-tables/tentative/baseline-td
  const [a, b] = await sizesOf(
    '<table style="height:100px"><tr>' +
      '<td style="vertical-align:baseline"><div id="a" style="width:9px;height:50%"></div></td>' +
      '<td style="vertical-align:baseline"><div id="b" style="width:9px;height:80%"></div></td>' +
      '</tr></table>',
    'ab',
  );
  assert.deepStrictEqual([a.y, a.height, b.y, b.height], [30, 50, 0, 80]);
});

test('a table with no cell on its first row’s baseline stands on that row’s bottom', async () => {
  // WPT's css-tables/tentative/baseline-table: the line is as tall as the
  // table where it stands on its bottom, and its baseline's under it where
  // its text is at the top of it
  const heights: number[] = [];
  for (const align of ['baseline', 'middle']) {
    const [d] = await sizesOf(
      `<div id="d"><i style="display:inline-block;width:1px;height:60px"></i><table style="display:inline-table"><tr><td style="height:60px;vertical-align:${align}">x</td></tr></table></div>`,
      'd',
    );
    heights.push(d.height);
  }
  assert.ok(heights[0] > 100, `${heights}`);
  assert.ok(heights[1] < 70, `${heights}`);
});

test('a caption’s percentage height is auto, and a column between two cells parts their rows', async () => {
  const [c] = await sizesOf(
    '<table style="height:100px"><caption id="c" style="height:80%"><div style="height:30px"></div></caption><tr><td>x</td></tr></table>',
    'c',
  );
  assert.equal(c.height, 30);
  // one whose lines run down it is as long as its narrowest where it is
  // `min-content` (WPT's css-tables/tentative/caption)
  const [v] = await sizesOf(
    '<table><caption id="v" style="writing-mode:vertical-rl;height:min-content"><div style="height:30px"></div>to be or not to be, that is</caption><tr><td>x</td></tr></table>',
    'v',
  );
  assert.equal(v.height, 30);
  const [a, b] = await sizesOf(
    '<div style="display:table"><p id="a" style="display:table-cell">x</p>' +
      '<p style="display:table-column"></p><p id="b" style="display:table-cell">x</p></div>',
    'ab',
  );
  assert.ok(b.y > a.y && b.x === a.x);
});

test('collapsed borders are drawn past the table they are centred on, and not inside a spanning cell', async () => {
  // WPT's collapsed-border-overflow-005 and border-collapse-spanning-
  // cells-004, whose two spanning cells overlap
  const { node } = await render(
    '<style>body{margin:0}table{border-collapse:collapse}' +
      'td{padding:0;height:20px;width:20px}</style>' +
      '<table id="t"><tr><td></td><td rowspan="2" style="border:4px solid">' +
      '</td></tr><tr><td colspan="2" style="border:4px solid"></td></tr>' +
      '</table><table id="u" style="table-layout:fixed;height:20px">' +
      '<tr><td style="border-bottom:100px solid"></td></tr></table>',
  );
  const t = boxOf(view(node), 't') as unknown as Box;
  const { horizontal, vertical } = t.collapsed!;
  // the top of the second cell, where the first spans it, and the left of
  // the first, where the second does
  assert.deepStrictEqual(
    [horizontal[2], horizontal[3], vertical[1], vertical[4]].map(Boolean),
    [true, false, true, false],
  );
  const u = boxOf(view(node), 'u') as unknown as Box;
  const last = u.collapsed!.lineY.at(-1)!;
  assert.ok(
    u.boundsY + u.boundsHeight >= u.y + last + 50,
    `${u.boundsY + u.boundsHeight}`,
  );
});

test('a table stands on the bottom of what a baseline cell with no line holds, and not of the row it is stretched to', async () => {
  // Chrome's offsets, css-align/baseline-rules/synthesized-baseline-table-
  // cell-001's reference among them: from the top of the table to the line
  const block = '<div style="height:20px"></div>';
  const cases: [string, number][] = [
    [`<td style="vertical-align:baseline;height:60px">${block}</td>`, 20],
    [
      `<td style="vertical-align:baseline;padding:10px 0 30px;height:60px">${block}</td>`,
      30,
    ],
    [
      `<td style="vertical-align:baseline">${block}</td><td style="height:90px"></td>`,
      20,
    ],
    // one with nothing in it on its own content edge, and so one in the middle
    ['<td style="vertical-align:baseline;height:60px"></td>', 60],
    [`<td style="height:60px">${block}</td>`, 60],
  ];
  const { node } = await render(
    '<!doctype html><style>td{padding:0;width:9px}</style>' +
      cases
        .map(
          ([cells], n) =>
            '<div style="line-height:0;font-size:0"><i id="i' +
            `${n}" style="display:inline-block;width:5px;height:100px"></i>` +
            `<table id="t${n}" cellspacing="0" style="display:inline-table"><tr>${cells}</tr></table></div>`,
        )
        .join(''),
  );
  const el = view(node);
  assert.deepStrictEqual(
    cases.map((_, n) => {
      const line = boxOf(el, `i${n}`);
      return line.y + line.height - boxOf(el, `t${n}`).y;
    }),
    cases.map(([, offset]) => offset),
  );
});
