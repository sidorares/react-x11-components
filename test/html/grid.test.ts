// <Html> — grid layout.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { cleanup, waitFor } from 'react-x11/test';
import { parseColor } from '../../src/html/css/values.js';
import { boxLayoutsMade } from '../../src/html/layout/block.js';
import { sizeTracks } from '../../src/html/layout/tracks.js';
import {
  RED_PNG,
  SVG_NS,
  boxOf,
  bytesApart,
  fillsOf,
  findById,
  linesOf,
  metric,
  rebuilt,
  render,
  renderScrolled,
  renderWithBytes,
  rulesIn,
  snapshot,
  svgBytes,
  view,
} from './harness.js';
import type { LaidBox } from './harness.js';

afterEach(cleanup);

metric('a grid places its items in its column tracks', async () => {
  // CSS Grid 1, the subset documents are written in: Tailwind's
  // `grid-cols-3`, a sidebar in `200px 1fr`, `repeat(auto-fill, …)` and
  // spans; `display: grid` stacked its items as blocks
  const grid = async (css: string, items: string) => {
    const { node } = await render(
      '<style>body{margin:0;font:14px/20px sans-serif}</style>' +
        `<div id="g" style="display:grid;${css}">${items}</div>`,
      700,
    );
    const g = boxOf(view(node), 'g');
    const out = g.children
      .filter((c) => (c as unknown as { kind: string }).kind !== 'text')
      .map((c) => [c.x, c.y, c.width]);
    cleanup();
    return out;
  };
  const rounded = async (css: string, items: string) =>
    (await grid(css, items)).map((cell) => cell.map((v) => Math.round(v)));
  assert.deepStrictEqual(
    await rounded(
      'grid-template-columns:repeat(3,minmax(0,1fr));gap:16px',
      '<div>A</div><div>B</div><div>C</div><div>D</div>',
    ),
    [
      [0, 0, 223],
      [239, 0, 223],
      [477, 0, 223],
      [0, 36, 223],
    ],
    'three equal columns, and a fourth item on the next row',
  );
  assert.deepStrictEqual(
    await rounded(
      'grid-template-columns:200px 1fr;gap:10px',
      '<div>Side</div><div>Main</div>',
    ),
    [
      [0, 0, 200],
      [210, 0, 490],
    ],
  );
  assert.deepStrictEqual(
    (
      await rounded(
        'grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px',
        '<div>1</div><div>2</div><div>3</div><div>4</div><div>5</div>',
      )
    ).map(([x, y]) => [x, y]),
    [
      [0, 0],
      [177, 0],
      [354, 0],
      [531, 0],
      [0, 28],
    ],
    'as many columns as fit',
  );
  assert.deepStrictEqual(
    await rounded(
      'grid-template-columns:repeat(4,1fr);gap:4px',
      '<div style="grid-column:span 2">wide</div><div>x</div><div>y</div>' +
        '<div style="grid-column:1 / -1">full</div>',
    ),
    [
      [0, 0, 348],
      [352, 0, 172],
      [528, 0, 172],
      [0, 24, 700],
    ],
    'spans, and a line counted back from the end',
  );
  // content-sized columns at the sides, and the rest in the middle: each
  // starts a gap after the one before, and the last ends at the edge, what
  // ever the font makes of the words
  const [first, middle, last] = await grid(
    'grid-template-columns:auto 1fr auto;gap:8px',
    '<div>Label</div><div>stretch</div><div>End</div>',
  );
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  assert.ok(
    near(middle[0] - (first[0] + first[2]), 8),
    'a gap after the first',
  );
  assert.ok(
    near(last[0] - (middle[0] + middle[2]), 8),
    'a gap after the middle',
  );
  assert.ok(near(last[0] + last[2], 700), 'the last ends at the edge');
  assert.ok(
    first[2] < 60 && last[2] < 60 && middle[2] > 500,
    `${first[2]} ${middle[2]} ${last[2]}`,
  );
  // an item is stretched to its row, and aligned in it where it says
  const { node } = await render(
    '<style>body{margin:0;font:14px/20px sans-serif}</style>' +
      '<div style="display:grid;grid-template-columns:100px 100px">' +
      '<div>two<br>lines</div><div id="s">one</div>' +
      '<div id="c" style="justify-self:center;align-self:center">c</div></div>',
    700,
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 's').height, 40);
  const c = boxOf(el, 'c');
  assert.ok(c.width < 20 && c.x > 40, `${c.x} ${c.width}`);
});

metric('grid-template and grid set the tracks they name', async () => {
  // Neither shorthand was read, so a grid written with one had no tracks
  // and stacked its items in a column; nor was grid-auto-columns
  const cells = async (css: string, items: string) => {
    const { node } = await render(
      '<style>body{margin:0;font:14px/20px sans-serif}</style>' +
        `<div id="g" style="display:grid;${css}">${items}</div>`,
      700,
    );
    const g = boxOf(view(node), 'g');
    const out = g.children
      .filter((c) => (c as unknown as { kind: string }).kind !== 'text')
      .map((c) => [c.x, c.y, c.width, c.height].map((v) => Math.round(v)));
    cleanup();
    return out;
  };
  const four = '<div>a</div><div>b</div><div>c</div><div>d</div>';
  assert.deepStrictEqual(
    await cells('grid-template:30px 40px / 100px 50px', four),
    [
      [0, 0, 100, 30],
      [100, 0, 50, 30],
      [0, 30, 100, 40],
      [100, 30, 50, 40],
    ],
    'rows, a slash and columns',
  );
  assert.deepStrictEqual(
    await cells("grid-template:'a b' 30px 'c d' / 60px 70px", four),
    [
      [0, 0, 60, 30],
      [60, 0, 70, 30],
      [0, 30, 60, 20],
      [60, 30, 70, 20],
    ],
    "each area string's row the size after it, and auto with none",
  );
  assert.deepStrictEqual(
    await cells('grid:auto-flow 25px / 60px 60px', four),
    [
      [0, 0, 60, 25],
      [60, 0, 60, 25],
      [0, 25, 60, 25],
      [60, 25, 60, 25],
    ],
    "auto-flow's rows, and the columns",
  );
  assert.deepStrictEqual(
    await cells(
      'grid-template-columns:50px;grid-auto-columns:30px',
      '<div>a</div><div style="grid-column:2">b</div>',
    ),
    [
      [0, 0, 50, 20],
      [50, 0, 30, 20],
    ],
    'a column past the template is grid-auto-columns wide',
  );
});

test("a vertical grid item's percentage height is `auto` while its row is sized, and of its area after", async () => {
  // CSS Grid 1, 6.6: an item's containing block is its grid area, which
  // has no height while the rows its content sizes are sized, so a
  // percentage of it is `auto` there. A vertical item's height is its
  // inline size, which an orthogonal flow takes a percentage of the room it
  // falls back to for — the viewport's height — and its row came out that
  // tall (WPT's grid-item-percentage-sizes-001 to -003)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:inline-grid;width:10px;height:10px;' +
      'grid:1px auto 2px/3px auto 4px;place-items:start">' +
      '<div id="i" style="grid-area:2/2;writing-mode:vertical-rl;' +
      'width:100%;height:100%">' +
      '<div style="width:30px;height:30px"></div></div></div>',
  );
  const i = boxOf(view(node), 'i');
  assert.deepStrictEqual([i.width, i.height], [30, 30]);
});

test("a subgrid's item whose span runs back past its first line is cut there", async () => {
  // CSS Grid 2, 9: a subgrid has no tracks before its first line, and an
  // area that starts before it is cut at it, as one past its last line is
  // cut at that. `span b 2 / b 2` ends at its second `b` line, its third
  // line, and has one `b` before it: it was moved along whole, as in a
  // grid with no tracks before its first line, and ended a track late
  // (WPT's subgrid/line-names-004)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid;grid:auto/[a] 50px 50px 50px 50px [b] 50px 50px [a b]">' +
      '<div style="display:grid;grid-template-columns:subgrid [x] [b] [] [] [b];' +
      'grid-auto-rows:10px;grid-column:2/span 4">' +
      '<div id="i" style="grid-row:1;grid-column:span b 2/b 2"></div></div></div>',
  );
  const i = boxOf(view(node), 'i');
  assert.deepStrictEqual([i.x, i.width], [50, 150]);
});

test('an absolute box of a vertical grid nothing positions is at its static position, and not in its grid area', async () => {
  // CSS Grid 1, 9.1 and 9.2: a grid that is not its containing block puts
  // it where it would be as its one item, at the start of its padding box:
  // the top right in a vertical-rl grid. A vertical grid is laid out in a
  // frame its writing mode turns, and the turn made the frame its
  // containing block, so it went into the area its `grid-area` names
  // (WPT's grid-abspos-staticpos-*-vertWM-003 and -004). Where the grid is
  // positioned, it is in its area
  const grid = (style: string) =>
    `<div style="display:grid;writing-mode:vertical-rl;width:40px;height:40px;` +
    `grid:10px 20px 10px/10px 20px 10px;${style}">` +
    '<div id="a" style="position:absolute;grid-area:2/2/3/3;width:6px;height:8px"></div></div>';
  for (const [style, at] of [
    ['', [34, 0]],
    ['position:relative', [24, 10]],
  ] as const) {
    const { node } = await render(
      '<style>body{margin:0;position:relative}</style>' + grid(style),
    );
    const el = view(node);
    const r = el.offsetRect(findById(el.document, 'a')!)!;
    assert.deepStrictEqual([r.x, r.y], at, style || 'nothing positions it');
  }
});

test("an inline grid holding a text field stands on the field's text, as a line holding it does", async () => {
  // WPT's css-align/baseline-rules/grid-item-input-type-text: a grid's
  // baseline is its first item's, and a field's is the text it shows
  // (`replacedBaseline`), as an inline block with nothing but the field
  // on its line has it. Taken for a box with none, the grid stood on the
  // field's bottom edge, its text a few pixels above the B beside it
  const { node } = await render(
    '<style>body{margin:0;font-size:16px}' +
      'span{font-size:4em}.w{border:5px solid;padding:1px 0 3px}</style>' +
      '<div id="o1"><span>B</span><div class="w" style="display:inline-grid">' +
      '<input id="g" value="9"></div></div>' +
      '<div id="o2"><span>B</span><div class="w" style="display:inline-block;' +
      'line-height:0"><input id="b" value="9"></div></div>' +
      '<div id="o3"><span>B</span><div class="w" style="display:inline-flex">' +
      '<input id="f" value="9"></div></div>',
  );
  const el = view(node);
  const top = (id: string) => el.offsetRect(findById(el.document, id)!)!.y;
  assert.strictEqual(
    top('g') - top('o1'),
    top('b') - top('o2'),
    'the field as far down its line in both',
  );
  assert.strictEqual(
    top('f') - top('o3'),
    top('b') - top('o2'),
    'and in an inline flex box',
  );
});

test('a form control stretches across a grid area and down it under `normal`, but a colour well, a meter and a progress bar', async () => {
  // CSS Grid 1, 6.2: `normal` keeps a replaced element at its own size and
  // stretches any other box, which most form controls are, whatever draws
  // them. A field kept its own width, 153 of a 300px column (WPT's
  // grid-align-baseline-nested-intrinsic-sizing-001). As Chrome has each.
  const page = (control: string, grid: string) =>
    `<style>body{margin:0}.g{display:grid;${grid}}.g>*{margin:0}</style>` +
    `<div class="g">${control.replace(/^<\w+/, '$& id="i"')}</div>`;
  const size = async (control: string, grid: string) => {
    const { node } = await render(page(control, grid), 400);
    const { width, height } = boxOf(view(node), 'i');
    cleanup();
    return [width, height];
  };
  const fills = [
    ...['text', 'search', 'number', 'date', 'file', 'submit'],
    ...['checkbox', 'radio', 'range'],
  ].map((type) => `<input type="${type}">`);
  fills.push('<select><option>One</option></select>', '<textarea></textarea>');
  for (const control of fills) {
    assert.deepStrictEqual(
      await size(control, 'grid-template:80px/300px'),
      [300, 80],
      control,
    );
  }
  for (const control of [
    '<input type="color">',
    '<meter></meter>',
    '<progress></progress>',
  ]) {
    const [width] = await size(control, 'grid-template:80px/300px');
    assert.ok(width < 300, `${control} keeps its width: ${width}`);
  }
  // one no smaller than its content is, in a grid too narrow for it: a
  // field and a drop-down whatever their `overflow`, and a range not
  const small = 'width:20px';
  for (const [control, own] of [
    ['<input>', true],
    ['<select><option>One hundred</option></select>', true],
    ['<input type="range">', false],
  ] as const) {
    const [natural] = await size(control, small);
    assert.ok(natural > 20, control);
    const hidden = control.replace('>', ' style="overflow:hidden">');
    const [width] = await size(hidden, small);
    assert.strictEqual(width, own ? natural : 20, hidden);
  }
});

test("a subgrid in a writing mode orthogonal to its grid's takes its grid's rows for its columns", async () => {
  // CSS Grid 2, 9: a subgrid is laid out in its grid's axes, and its own
  // columns, which run down in a vertical writing mode, are its grid's
  // rows. A vertical-lr subgrid of its columns took its grid's columns, and
  // in one whose lines run up, its first column is its grid's last row
  // (WPT's subgrid/orthogonal-writing-mode-001 to -004, grid-gap-007 to -009)
  const placed = async (direction: string) => {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="display:grid;grid:30px 60px/100px 50px">' +
        `<div style="writing-mode:vertical-lr;direction:${direction};` +
        'display:grid;grid:auto/subgrid;grid-area:1/1/3/3">' +
        '<div id="a"></div><div id="b"></div></div></div>',
    );
    return ['a', 'b'].map((id) => {
      const b = boxOf(view(node), id);
      return [b.x, b.y, b.width, b.height];
    });
  };
  assert.deepStrictEqual(await placed('ltr'), [
    [0, 0, 150, 30],
    [0, 30, 150, 60],
  ]);
  assert.deepStrictEqual(await placed('rtl'), [
    [0, 30, 150, 60],
    [0, 0, 150, 30],
  ]);
});

test("a vertical subgrid whose lines stack the other way takes its grid's rows from its own start", async () => {
  // CSS Grid 2, 9: a `vertical-lr` subgrid of a `vertical-rl` grid has its
  // first row on the left, where the grid's last is, and as tall as that.
  // It was as tall as the grid's first. And the start of a flow that runs
  // left to right is the left, for its border and padding there. Every
  // rect is Chrome's.
  const grid = (outer: string, inner: string, [a, b]: string[]) =>
    `<div style="display:grid;grid:20px 30px 50px/40px 60px;gap:2px;` +
    `width:max-content;height:max-content;writing-mode:${outer}">` +
    '<div style="display:grid;grid:subgrid/subgrid;grid-area:1/1/4/3;' +
    'border-style:solid;border-width:1px 2px 3px 4px;padding:3px 0 0 5px;' +
    `writing-mode:${inner}"><i id="${a}"></i>` +
    `<i id="${b}" style="grid-row:3"></i></div></div>`;
  const { node } = await render(
    '<style>body{margin:0}i{display:block}</style>' +
      grid('vertical-rl', 'vertical-lr', ['a', 'b']) +
      grid('vertical-lr', 'vertical-rl', ['c', 'd']) +
      grid('vertical-lr', 'vertical-lr', ['e', 'f']),
  );
  const el = view(node);
  const across = (id: string) => {
    const r = el.elementRect(findById(el.document, id)!)!;
    return [r.x, r.width];
  };
  assert.deepStrictEqual(['a', 'b', 'c', 'd', 'e', 'f'].map(across), [
    [9, 41],
    [84, 18],
    [54, 48],
    [9, 11],
    [9, 11],
    [54, 48],
  ]);
});

test('a horizontal subgrid in a vertical one whose columns run up has its first row at the top', async () => {
  // which way a subgrid's rows run is the frame's to say, not the subgrid
  // around it (WPT's subgrid/orthogonal-writing-mode-001): its border, at
  // the bottom, was in the grid's first row, and its item in the last two
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid;grid:repeat(4,auto)/repeat(3,auto);' +
      'place-content:start">' +
      [2, 3, 4]
        .map((r) => `<i id="r${r}" style="grid-area:${r}/1"></i>`)
        .join('') +
      '<div style="display:grid;writing-mode:vertical-lr;direction:rtl;' +
      'grid:auto/subgrid;grid-area:2/2/5/3">' +
      '<div style="display:grid;writing-mode:horizontal-tb;direction:ltr;' +
      'grid:subgrid/auto;grid-column:1/4;border-bottom:7px solid">' +
      '<p id="p" style="margin:0;width:9px;height:40px;grid-row:1/span 2">' +
      '</p></div></div></div>',
  );
  const el = view(node);
  const down = (id: string) => {
    const r = el.elementRect(findById(el.document, id)!)!;
    return [r.y, r.height];
  };
  assert.deepStrictEqual(['r2', 'r3', 'r4', 'p'].map(down), [
    [0, 20],
    [20, 20],
    [40, 7],
    [0, 40],
  ]);
});

test('a subgrid whose columns run up starts them at the bottom of the height it is stretched to', async () => {
  // WPT's subgrid/grid-gap-009: they were put back across their own 50px,
  // at the top of an area 400px tall
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid;grid:100px auto/200px auto;width:300px;' +
      'height:400px"><div style="display:grid;grid:subgrid/50px;' +
      'grid-area:span 2/span 2;writing-mode:vertical-lr;direction:rtl">' +
      '<b id="b" style="display:block;width:30px;height:20px"></b>' +
      '</div></div>',
  );
  const el = view(node);
  const r = el.elementRect(findById(el.document, 'b')!)!;
  assert.deepStrictEqual([r.x, r.y], [0, 380]);
});

test("a subgrid orthogonal to its grid reads its own lines' names from getComputedStyle", async () => {
  // CSS Grid 2, 9 (WPT's subgrid/repeat-auto-fill-006): its rows are its
  // grid's columns, which it is laid out along, and it read its template
  // back as written
  const { node } = await render(
    '<div style="display:inline-grid;grid-auto-columns:20px">' +
      '<div id="s" style="display:grid;grid-column:2/span 4;' +
      'writing-mode:vertical-lr;grid-template-columns:9px;' +
      'grid-template-rows:subgrid [] [] repeat(auto-fill,[x]) []">' +
      '<i style="width:5px;height:5px"></i></div></div>',
  );
  const el = view(node);
  const style = el.computedStyle(findById(el.document, 's')!)!;
  assert.deepStrictEqual(
    [style['grid-template-rows'], style['grid-template-columns']],
    ['subgrid [] [] [x] [x] []', '9px'],
  );
});

test('an absolute box in a subgrid placed at a line past its ends is at that end', async () => {
  // CSS Grid 2, 9: a subgrid has no lines past its ends, and a line its
  // placement names past one is that end, as an item's is. An absolutely
  // positioned box took such a line for `auto`, its padding edge: `a-end`
  // of an area wider than the subgrid is its last line (WPT's
  // subgrid/line-names-008)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid;grid:auto/repeat(10,30px);width:300px">' +
      '<div style="position:relative;display:grid;grid-column:2/span 2;' +
      "grid:auto/subgrid;grid-template-areas:'. a a a a'\">" +
      '<div id="i" style="position:absolute;top:0;bottom:0;' +
      'grid-column:a-end -1 / auto;width:5px"></div></div></div>',
  );
  assert.strictEqual(boxOf(view(node), 'i').x, 90);
});

metric(
  'an absolute box in a grid takes its grid area for its containing block',
  async () => {
    // CSS Grid 1, 9.1: the area between the lines it names, the grid's
    // padding edge where a line is auto — which `grid-column: 2` leaves its
    // end line — and a track along where it names one line twice. Its offsets, its percentages and
    // its alignment were the grid's padding box's; a box deeper in the grid
    // is where its own flow put it
    const { node } = await render(
      '<style>body{margin:0;font:14px/20px sans-serif}' +
        '.a{position:absolute}</style>' +
        '<div style="display:grid;position:relative;padding:10px;' +
        'grid-template-columns:50px 100px;grid-template-rows:30px 40px">' +
        '<div>a</div><div>b</div><div>c</div>' +
        '<div><div id="d" class="a" style="width:50%;height:5px"></div></div>' +
        '<div id="p" class="a" style="grid-column:2 / 3;grid-row:2 / 3;' +
        'width:100%;height:100%"></div>' +
        '<div id="r" class="a" style="grid-column:2;grid-row:2;' +
        'width:100%;height:100%"></div>' +
        '<div id="q" class="a" style="grid-column:2 / 3;inset:5px"></div>' +
        '<div id="s" class="a" style="width:20px;height:20px;' +
        'justify-self:center;align-self:end"></div>' +
        '<div id="t" class="a" style="grid-area:2 / 2 / 2 / 2;' +
        'width:100%;height:100%"></div></div>',
      700,
    );
    const el = view(node);
    const rect = (id: string) => {
      const b = boxOf(el, id);
      return [b.x, b.y, b.width, b.height];
    };
    // the grid's padding box is 700 by 90
    assert.deepStrictEqual(rect('p'), [60, 40, 100, 40], 'its area');
    assert.deepStrictEqual(rect('r'), [60, 40, 640, 50], 'auto: the edge');
    assert.deepStrictEqual(rect('q'), [65, 5, 90, 80], 'a column, all rows');
    assert.deepStrictEqual(rect('s'), [340, 70, 20, 20], 'aligned in it');
    assert.deepStrictEqual(rect('d'), [60, 40, 350, 5], 'in the flow, deeper');
    // an end line that is its start is dropped, and the area is a track
    // along (8.3.1): it was the grid's padding box (WPT's
    // grid-items-percentage-paddings-015)
    assert.deepStrictEqual(rect('t'), [60, 40, 100, 40], 'one line twice');
  },
);

metric(
  'auto rows share a grid height, and an item that does not stretch fits its content',
  async () => {
    // CSS Grid 1, 11.8: with align-content normal, the auto rows stretch to
    // fill a grid of a definite height; and an item that is not stretched is
    // as wide as its content fits, which is its longest word where that is
    // wider than its area — it was cut to the area
    const { node } = await render(
      '<style>body{margin:0;font:14px/20px sans-serif}</style>' +
        '<div style="display:grid;height:100px;grid-template-rows:20px auto auto">' +
        '<div>a</div><div id="b">b</div><div id="c">c</div></div>' +
        '<div style="display:grid;height:100px;align-content:start;' +
        'grid-template-rows:20px auto"><div>a</div><div id="e">e</div></div>' +
        '<div style="display:grid;grid-template-columns:10px;justify-items:start">' +
        '<div id="w">Supercalifragilistic</div></div>',
      700,
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'b').height, 40, 'half of what is left');
    assert.strictEqual(boxOf(el, 'c').y, 60);
    assert.strictEqual(boxOf(el, 'e').height, 20, 'align-content: start');
    const w = boxOf(el, 'w');
    assert.ok(w.width > 50, `as wide as its word: ${w.width}`);
  },
);

/** A grid of three 100px columns and two 50px rows, 20px apart, with its
 *  rules and its items. */
const RULED_GRID = (rules: string, items = '') =>
  '<div style="display:grid;grid-template-columns:repeat(3,100px);' +
  `grid-template-rows:50px 50px;gap:20px;${rules}">` +
  (items ||
    '<div></div><div></div><div></div><div></div><div></div><div></div>') +
  '</div>';

test('an auto repetition counts a greatest size under its least one as the least', async () => {
  // CSS Grid 1, 7.2.3.2; every place is Chromium's
  const grid = (id: string, track: string) =>
    `<div class="g" style="grid-template-columns:repeat(auto-fill,${track})">` +
    [0, 1, 2, 3, 4].map((i) => `<i id="${id}${i}"></i>`).join('') +
    '</div>';
  const { node } = await render(
    '<style>body{margin:0}.g{display:grid;width:200px}.g>*{height:10px}</style>' +
      grid('a', 'minmax(50px,25px)') +
      grid('b', 'minmax(60px,10%)') +
      grid('c', 'minmax(30px,10px) 20px'),
    400,
  );
  const el = view(node);
  const at = (id: string) => [boxOf(el, id).x, boxOf(el, id).y];
  assert.deepStrictEqual(at('a3'), [150, 0]);
  assert.deepStrictEqual(at('a4'), [0, 10]);
  assert.deepStrictEqual(at('b2'), [120, 20]);
  assert.deepStrictEqual(at('b3'), [0, 30]);
  assert.deepStrictEqual(at('c4'), [100, 40]);
});

test("a relatively positioned grid item's percentage offsets are of its grid area", async () => {
  // CSS Grid 1, 6.2: an item's containing block is its grid area, across as
  // much as down. `left: 5%` on an item of a 200px column of a 600px grid
  // moved it 30px, of the grid's width (WPT's
  // grid-items-relative-offsets-002)
  const { node } = await render(
    '<style>body{margin:0}.g{display:grid;width:600px;height:300px;' +
      'grid:90px 60px/200px 150px}.g>div{position:relative}</style>' +
      '<div class="g"><div id="a" style="left:5%;top:10%"></div>' +
      '<div id="b" style="grid-area:2/2;right:30%;bottom:50%"></div></div>',
    700,
  );
  const el = view(node);
  const at = (id: string) => [boxOf(el, id).x, boxOf(el, id).y];
  assert.deepStrictEqual(at('a'), [10, 9], 'a fraction of its 200px column');
  assert.deepStrictEqual(at('b'), [155, 60], 'and of 150px from its right');
});

test('a grid with no items and no explicit tracks has none', async () => {
  // CSS Grid 1, 7.1: with no template, the grid is only what its items make
  // of it, and with no item in its flow, nothing. A `min-content` grid of
  // `grid-auto-columns: 200px` was one column wide, an absolute child or not
  // (WPT's empty-grid-001)
  const { node } = await render(
    '<style>body{margin:0}.g{display:grid;width:min-content;' +
      'grid-auto-columns:200px;grid-auto-rows:200px}</style>' +
      '<div id="a" class="g"></div>' +
      '<div id="b" class="g" style="position:relative">' +
      '<div style="position:absolute">x</div></div>' +
      '<div id="c" class="g" style="grid-template-rows:100px"></div>' +
      '<div id="d" class="g" style="grid-template-columns:100px"></div>',
  );
  const el = view(node);
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(size('a'), [0, 0], 'no tracks');
  assert.deepStrictEqual(size('b'), [0, 0], 'an absolute child makes none');
  assert.deepStrictEqual(size('c'), [0, 100], 'its explicit row, no column');
  assert.deepStrictEqual(size('d'), [100, 0], 'and its explicit column');
});

test("an axis with no tracks has its one line at its content box's start, for an absolute box", async () => {
  // CSS Grid 1, 9.1: line 1 of an axis with no tracks is there all the
  // same. An absolute box placed from it took it for a line the grid has
  // not, `auto`, and filled the padding box (WPT's
  // abspos/positioned-grid-items-022): from it to `auto` is the content box
  // to the far padding edge, and from `auto` to it across the padding, the
  // other way round where the columns run right to left
  const boxes = async (dir: string) => {
    const { node } = await render(
      '<style>body{margin:0}.a{position:absolute;inset:0}</style>' +
        `<div style="display:grid;direction:${dir};width:100px;height:100px;` +
        'position:relative;padding:5px">' +
        '<div id="s" class="a" style="grid-area:1/1/auto/auto"></div>' +
        '<div id="e" class="a" style="grid-area:auto/auto/1/1"></div></div>',
    );
    const el = view(node);
    return ['s', 'e'].map((id) => {
      const b = boxOf(el, id);
      return [b.x, b.y, b.width, b.height];
    });
  };
  assert.deepStrictEqual(await boxes('ltr'), [
    [5, 5, 105, 105],
    [0, 0, 5, 5],
  ]);
  assert.deepStrictEqual(await boxes('rtl'), [
    [0, 5, 105, 105],
    [105, 0, 5, 5],
  ]);
});

test('implicit tracks take the sizes of grid-auto-columns and -rows in turn, back from the explicit grid', async () => {
  // CSS Grid 1, 7.6: the first past the explicit grid takes the first size,
  // the last before it the last. Only the first was taken (WPT's
  // grid-support-grid-auto-columns-rows-002)
  const { node } = await render(
    '<style>body{margin:0}.g>*{height:5px}</style>' +
      '<div class="g" style="display:grid;grid-template-columns:10px;' +
      'grid-auto-columns:20px 30px;grid-auto-rows:5px 7px">' +
      '<i id="a" style="grid-column:2"></i><i id="b" style="grid-column:3"></i>' +
      '<i id="c" style="grid-column:4"></i><i id="d" style="grid-column:-3"></i>' +
      '<i id="e" style="grid-column:1;grid-row:3"></i></div>',
  );
  const el = view(node);
  const at = (id: string) => [boxOf(el, id).x, boxOf(el, id).width];
  // the one before the explicit grid is 30px, so the explicit one is at 30
  assert.deepStrictEqual(at('d'), [0, 30]);
  assert.deepStrictEqual(at('a'), [40, 20]);
  assert.deepStrictEqual(at('b'), [60, 30]);
  assert.deepStrictEqual(at('c'), [90, 20]);
  assert.strictEqual(boxOf(el, 'e').y, 12, 'rows of 5px and 7px');
});

test("an item aligned by its baseline across a column whose lines stack the other way is at the column's end", async () => {
  // CSS Box Alignment 3, 9.1: a vertical-lr box in a right-to-left grid
  // takes part in its column's last baselines, beside the vertical-rl one
  // that takes part in its first, and alone, falls back to the end. It
  // stood at the start (WPT's grid-justify-baseline-001; every place is
  // Chromium's)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid;width:100px;height:100px;direction:rtl;' +
      'justify-items:baseline">' +
      '<div id="a" style="writing-mode:vertical-rl">one<br>two</div>' +
      '<div id="b" style="writing-mode:vertical-lr;font-size:30px">one<br>two</div>' +
      '</div>',
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  assert.strictEqual(a.x + a.width, 100, 'at the start, the right');
  assert.strictEqual(boxOf(el, 'b').x, 0, 'at the end, the left');
});

test('vertical items aligned by their baselines across a column meet at their central baselines', async () => {
  // CSS Box Alignment 3, 9.1: an item's baseline is its dominant one, which
  // for a vertical line not set sideways is the central one, half way down
  // a line of line-height 1. They met at their alphabetic ones, the
  // smaller a few pixels out (WPT's grid-self-baseline-changes-grid-area-
  // size-007 to 012)
  const { node } = await render(
    '<style>body{margin:0}.g>*{writing-mode:vertical-lr;line-height:1}</style>' +
      '<div class="g" style="display:grid;width:100px;justify-items:baseline;' +
      'grid-auto-rows:50px">' +
      '<div id="a" style="font-size:10px">x</div>' +
      '<div id="b" style="font-size:20px">x</div></div>',
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  const b = boxOf(el, 'b');
  assert.strictEqual(b.x, 0, 'the larger at the start');
  // within a pixel: the face's metrics are rounded where the lines are set,
  // and the alphabetic baselines are some 3.5px apart here
  assert.ok(
    Math.abs(a.x + 5 - (b.x + 10)) < 1,
    `middles of the lines: ${a.x + 5} and ${b.x + 10}`,
  );
});

test("a subgrid's items share the baselines of their parent's rows with the parent's items, at any depth", async () => {
  // CSS Grid 2, 9: a subgrid of the rows is aligned by none of its own,
  // and its items, a subgrid's in it among them, join the baseline groups
  // of the parent's rows they are in, the subgrids' paddings as more
  // margin at their edges. They were lined up within their subgrid alone,
  // and the parent's item stood at its row's top (WPT's
  // subgrid-baseline-001 and -005)
  const piece = (h: number) =>
    `<span style="display:inline-block;width:10px;height:${h}px"></span>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid;grid-template-columns:50px 100px;' +
      'align-items:baseline;font-size:0;line-height:0">' +
      `<div id="a">${piece(10)}</div>` +
      '<div style="display:grid;grid-template-rows:subgrid;' +
      'grid-template-columns:50px 50px;align-items:baseline;padding-top:7px">' +
      `<div id="b">${piece(40)}</div>` +
      '<div style="display:grid;grid-template-rows:subgrid;' +
      'align-items:baseline;padding-top:3px">' +
      `<div id="c">${piece(60)}</div></div></div></div>`,
  );
  const el = view(node);
  // the furthest baseline is c's, 7 + 3 + 60 down the row
  assert.deepStrictEqual(
    ['a', 'b', 'c'].map((id) => boxOf(el, id).y),
    [60, 30, 10],
  );
});

test("a vertical grid's subgrid shares its rows' baselines with the grid's items, as a horizontal one's does", async () => {
  // CSS Grid 2, 9 (WPT's css-grid/subgrid/subgrid-baseline-005 to -008): in
  // a vertical grid each item's baseline is in its middle, and the
  // subgrid's items met only one another
  for (const mode of ['vertical-rl', 'vertical-lr']) {
    const { node } = await render(
      '<style>body{margin:0}.g{display:grid;grid-template:100px/50px 50px;' +
        `width:100px;writing-mode:${mode};align-items:baseline}` +
        '.s{display:grid;grid-template:subgrid/subgrid;border:5px solid;' +
        'align-items:baseline}' +
        '</style><div class="g"><div class="s">' +
        '<div id="a" style="width:20px"></div></div>' +
        '<div id="b" style="width:60px"></div></div>',
    );
    const el = view(node);
    const middle = (id: string) => {
      const r = el.elementRect(findById(el.document, id)!)!;
      return r.x + r.width / 2;
    };
    assert.strictEqual(middle('a'), middle('b'), mode);
    assert.strictEqual(
      middle('b'),
      mode === 'vertical-lr' ? 30 : 70,
      `${mode}: the furthest at the row's start`,
    );
    cleanup();
  }
});

test('an item aligned by its last baseline across a column takes part in the other group, at the column it ends in', async () => {
  // CSS Box Alignment 3, 9.1: a vertical-rl box's lines stack against the
  // columns, so its first baseline is in its column's last group, at the
  // end, and its last baseline in the first group, at the start; one that
  // spans columns shares the group of the column it starts in at the
  // start, and of the one it ends in at the end. `last baseline` was not
  // lined up at all, and a spanning item was put in the group of its first
  // column (WPT's grid-justify-baseline-005; every place is Chromium's)
  const { node } = await render(
    '<style>body{margin:0}#t>div{writing-mode:vertical-rl}</style>' +
      '<div id="t" style="display:grid;grid-template:repeat(4,50px)/repeat(3,50px);' +
      'width:200px;position:relative;line-height:20px">' +
      '<div id="a" style="grid-row:1;grid-column:3;justify-self:baseline;margin-right:10px">line1<br>line2</div>' +
      '<div id="b" style="grid-row:2;grid-column:span 3;justify-self:baseline">line1<br>line2</div>' +
      '<div id="c" style="grid-row:3;grid-column:1;justify-self:last baseline;margin-left:10px">line1<br>line2</div>' +
      '<div id="d" style="grid-row:4;grid-column:span 3;justify-self:last baseline">line1<br>line2</div>' +
      '</div>',
  );
  const el = view(node);
  const left = (id: string) => el.offsetRect(findById(el.document, id)!)!.x;
  assert.deepStrictEqual(['a', 'b', 'c', 'd'].map(left), [100, 100, 10, 10]);
});

test("an item's automatic minimum leaves room in a fixed track for what its column's baseline moves it by", async () => {
  // CSS Grid 1, 11.5, step 1: the shim is more margin, for the minimum
  // contribution and for the room its automatic minimum is cut to. `b` is
  // moved 50px and has 25px of padding and 25 of content, which a track of
  // at most 75px has no room for: the track was 100px wide (WPT's
  // grid-minimum-contribution-baseline-shim-vertical-lr)
  const { node } = await render(
    '<style>body{margin:0}.g{display:grid;position:relative;font-size:0;' +
      'width:0;height:0;grid-template-rows:50px 50px;justify-items:baseline}' +
      '.g>*{writing-mode:vertical-lr}.g>*::before{content:"";' +
      'display:inline-block;width:25px;height:25px;vertical-align:top}' +
      '.b::before{vertical-align:bottom}' +
      '.t{position:absolute;inset:0;grid-area:1/1/3/2}</style>' +
      [75, 88, 150]
        .map(
          (most) =>
            `<div class="g" style="grid-template-columns:minmax(auto,${most}px)">` +
            '<div style="padding-left:25px"></div>' +
            `<div class="b" id="b${most}" style="padding-right:25px"></div>` +
            `<div class="t" id="t${most}"></div></div>`,
        )
        .join(''),
  );
  const el = view(node);
  assert.deepStrictEqual(
    [75, 88, 150].map((most) => boxOf(el, `t${most}`).width),
    [75, 88, 100],
  );
  assert.strictEqual(boxOf(el, 'b75').x, 50, 'moved to meet the first');
});

test('an item with no baseline across the columns of a vertical grid has one half way across it', async () => {
  // CSS Box Alignment 3, 9.1: what an item synthesizes its baseline from is
  // the grid's dominant baseline, which for a vertical grid is the central
  // one. Its columns run down the page here, and the two horizontal items'
  // last baselines are their last lines' (WPT's grid-justify-baseline-003)
  const span =
    '<span style="display:inline-block;width:1em;height:1em"></span>';
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="t" style="display:grid;grid-template-columns:120px;' +
      'justify-items:last baseline;width:200px;position:relative;' +
      'line-height:0;writing-mode:vertical-lr">' +
      `<div id="a" style="margin-bottom:20px;padding-bottom:20px;font-size:20px;writing-mode:horizontal-tb">${span}<br>${span}</div>` +
      `<div id="b" style="font-size:30px;writing-mode:horizontal-tb">${span}<br>${span}</div>` +
      `<div id="c" style="font-size:10px">${span}<br>${span}</div>` +
      '</div>',
  );
  const el = view(node);
  const top = (id: string) => el.offsetRect(findById(el.document, id)!)!.y;
  assert.deepStrictEqual(['a', 'b', 'c'].map(top), [40, 20, 75]);
});

test("an orthogonal item with no line takes part in its column's baselines by the way its lines would stack", async () => {
  // CSS Box Alignment 3, 9.1: an empty `vertical-rl` box in a left-to-right
  // grid has no line to give a baseline across the columns, and synthesizes
  // one, but its lines would stack the other way, so it is in the column's
  // group set at its end, as one with lines is. Set at the start, the three
  // stood at the column's start (WPT's grid-alignment-style-changes-003). An
  // item whose width is a percentage of a column its content sizes takes
  // no part (CSS Grid 1, 11.5), or its baseline sizes the column it is a
  // share of (grid-self-baseline-not-applied-if-sizing-cyclic-dependency-001)
  const { node } = await render(
    '<style>body{margin:0}.g>div{writing-mode:vertical-rl}</style>' +
      '<div class="g" style="display:inline-grid;position:relative;' +
      'grid:50px 50px 50px / 100px;justify-items:baseline">' +
      '<div id="a" style="width:20px"></div>' +
      '<div id="b" style="width:50px;margin:0 10px"></div>' +
      '<div id="c" style="width:30px"></div>' +
      '</div><br>' +
      '<div class="g" id="g" style="display:inline-grid;position:relative;' +
      'grid-template-rows:100px 100px;justify-items:baseline">' +
      '<div style="grid-area:1 / 1;width:50px"></div>' +
      '<div style="grid-area:2 / 1;width:200%"></div>' +
      '<div style="grid-row:1 / span 2;width:25px"></div>' +
      '</div>',
  );
  const el = view(node);
  const rect = (id: string) => el.offsetRect(findById(el.document, id)!)!;
  assert.deepStrictEqual(
    ['a', 'b', 'c'].map((id) => rect(id).x),
    [40, 40, 40],
  );
  assert.strictEqual(rect('g').width, 75);
});

test('a vertical grid whose text is set sideways has its items synthesize their baselines at their under edges', async () => {
  // CSS Box Alignment 3, 9.1: `text-orientation: sideways` keeps a
  // vertical grid's dominant baseline the alphabetic one, so an item with
  // no baseline across its columns synthesizes one at its line-under edge,
  // its bottom on the page, and not half way across it, which is for the
  // central one (WPT's grid-row-axis-self-baseline-synthesized-001)
  const span =
    '<span style="display:inline-block;width:50px;height:40px"></span>';
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid;grid:100px 200px / 200px 100px;' +
      'justify-items:baseline;position:relative;line-height:0;' +
      'writing-mode:vertical-lr;text-orientation:sideways">' +
      '<div id="a" style="grid-area:1 / 1;height:200px"></div>' +
      `<div id="b" style="grid-area:2 / 1;writing-mode:horizontal-tb">${span}</div>` +
      '</div>',
  );
  const el = view(node);
  const top = (id: string) => el.offsetRect(findById(el.document, id)!)!.y;
  assert.deepStrictEqual(['a', 'b'].map(top), [0, 160]);
});

test('a vertical-lr grid lines its items up by their last baselines, its rows put back across', async () => {
  // CSS Box Alignment 3, 9.1: a vertical-lr grid is laid out as
  // vertical-rl and put back across (`reflectFrame`), and its items aligned
  // by their last baselines were set at their rows' ends, their fallback.
  // Their lines are moved whole, as a first baseline's are
  // (`mirroredLastBaselineIn`): WPT's grid-align-baseline-grid-003
  const span =
    '<span style="display:inline-block;width:1em;height:1em"></span>';
  const inner = (items: string) =>
    '<div class="inner" style="display:grid;gap:10px;' +
    'grid-template:50px 50px / 50px 50px 50px;border:solid 5px;' +
    `padding:10px;align-items:${items}">` +
    [20, 10, 30, 15, 35, 25]
      .map(
        (size, i) =>
          `<div style="font-size:${size}px${i === 0 || i === 5 ? ';align-self:start' : ''}">${span}</div>`,
      )
      .join('') +
    '</div>';
  const target = (id: string, items: string) =>
    '<div style="display:grid;grid-auto-flow:column;position:relative;' +
    'line-height:0;font-size:20px;inline-size:300px;margin-block:10px;' +
    'padding:10px;border:solid 3px;writing-mode:vertical-lr;' +
    'align-items:last baseline">' +
    `<div id="${id}">${span}</div>${inner(items)}</div>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      target('a', 'first baseline') +
      target('b', 'last baseline'),
  );
  const el = view(node);
  const left = (id: string) =>
    Math.round(el.offsetRect(findById(el.document, id)!)!.x);
  assert.deepStrictEqual(['a', 'b'].map(left), [93, 108]);
});

test("a repetition's count may pass a thousand, and the explicit grid is cut at its limit", async () => {
  // CSS Grid 2, 7.10: a UA clamps an overlarge grid rather than refusing
  // it. A count over 1000 was no track list, and a list of ten thousand
  // `repeat(1000, …)` made ten million tracks (WPT's grid-limits-001 and
  // grid-template-columns-crash, which ran out of heap)
  const huge = Array.from({ length: 10000 }, (_, i) => `repeat(1000, ${i}px)`);
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="a" style="display:grid;position:absolute;' +
      'grid-template-columns:repeat(9999,1px)"></div>' +
      `<div id="b" style="display:grid;grid-template-columns:${huge.join(' ')}"></div>`,
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').width, 9999);
  assert.ok(boxOf(el, 'b'), 'laid out');
});

test('an auto repetition with no size to count against fills the least size, its own or through its ratio', async () => {
  // CSS Grid 1, 7.2.3.2: as few as reach the grid's least size; and a
  // `min-height` reaches the columns through `aspect-ratio`. A float of
  // `repeat(auto-fill, 50px)` had one column whatever its least width was
  // (WPT's grid-auto-repeat-aspect-ratio-001)
  const { node } = await render(
    '<style>body{margin:0}.g{display:grid;float:left;clear:left;' +
      'grid-template-columns:repeat(auto-fill,50px)}</style>' +
      '<div id="a" class="g" style="min-width:60px"></div>' +
      '<div id="b" class="g" style="aspect-ratio:1/1;min-height:60px"></div>' +
      '<div id="c" class="g" style="min-width:60px;column-gap:10px"></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').width, 100, 'two columns reach 60px');
  assert.deepStrictEqual(
    [boxOf(el, 'b').width, boxOf(el, 'b').height],
    [100, 100],
    'and through its ratio',
  );
  assert.strictEqual(boxOf(el, 'c').width, 110, 'a gap between them');
});

test('an auto repetition with no size to count against fits its greatest size, or its least where that is more', async () => {
  // CSS Grid 1, 7.2.3.2: a `max-width` or a `max-height` the grid's own
  // size is indefinite under is what the repetitions may not overflow, its
  // narrowest and its widest as much as a block's stretch; where a least
  // size is more, that. A `max-height: 200px` of 50px rows had one row,
  // and a `width: min-content` grid one column (WPT's
  // grid-auto-repeat-max-size-001 and grid-auto-repeat-min-max-size-001)
  const { node } = await render(
    '<style>body{margin:0}.g{display:grid;' +
      'grid:repeat(auto-fill,50px)/repeat(auto-fill,100px)}' +
      '.i{grid-area:-2/-2}</style>' +
      '<div id="a" class="g" style="max-width:300px;max-height:200px">' +
      '<div id="ai" class="i"></div></div>' +
      '<div id="b" class="g" style="max-width:300px;max-height:200px;' +
      'width:min-content;height:min-content"><div id="bi" class="i"></div></div>' +
      '<div id="c" class="g" style="max-width:300px;width:max-content">' +
      '<div id="ci" class="i"></div></div>' +
      '<div id="d" class="g" style="float:left;max-width:100px;' +
      'min-width:250px;max-height:50px;min-height:125px">' +
      '<div id="di" class="i"></div></div>' +
      '<div style="height:300px"><div id="e" class="g" ' +
      'style="max-height:50%"><div id="ei" class="i"></div></div></div>',
  );
  const el = view(node);
  const at = (id: string) => {
    const b = boxOf(el, id);
    return [b.width, b.height];
  };
  assert.deepStrictEqual(at('a'), [300, 200], 'three columns, four rows');
  assert.deepStrictEqual(
    [boxOf(el, 'ai').x, boxOf(el, 'ai').y],
    [200, 150],
    'the last cell',
  );
  assert.deepStrictEqual(at('b'), [300, 200], 'at its narrowest');
  assert.strictEqual(boxOf(el, 'c').width, 300, 'and at its widest');
  assert.deepStrictEqual(at('d'), [250, 125], 'its least sizes over them');
  assert.deepStrictEqual(
    [
      boxOf(el, 'di').x - boxOf(el, 'd').x,
      boxOf(el, 'di').y - boxOf(el, 'd').y,
    ],
    [100, 50],
    'two columns and two rows',
  );
  assert.strictEqual(boxOf(el, 'e').height, 150, 'a percentage of a height');
});

test('an auto repetition with no width to count against fits a percentage greatest width, of the width around it then', async () => {
  // WPT's grid-auto-repeat-max-size-002 and grid-lanes' column-auto-repeat-
  // 011: the grid's content was measured with no width around it, and had
  // one column
  const grid = (id: string, style: string) =>
    `<div id="${id}" class="g" style="${style}">` +
    '<div class="i"></div></div>';
  const page = (width: number) =>
    '<style>body{margin:0}.g{display:grid;max-width:50%;' +
    'grid-template-columns:repeat(auto-fill,100px)}.i{height:5px}</style>' +
    `<div style="width:${width}px">` +
    grid('n', 'width:min-content') +
    grid('x', 'width:max-content') +
    grid('f', 'width:fit-content') +
    grid('b', 'width:min-content;box-sizing:border-box;padding:0 10px') +
    grid('l', 'width:min-content;display:grid-lanes') +
    '</div>';
  for (const [width, columns] of [
    [600, 3],
    [450, 2],
    [100, 1],
  ]) {
    const { node } = await render(page(width), 700);
    const el = view(node);
    const most = width / 2;
    for (const id of ['n', 'x', 'f', 'l']) {
      assert.strictEqual(
        boxOf(el, id).width,
        Math.min(most, columns * 100),
        `${id} in ${width}`,
      );
    }
    // the padding is in the greatest width, and leaves a column less
    const inside = Math.max(1, Math.floor((most - 20) / 100));
    assert.strictEqual(
      boxOf(el, 'b').width,
      Math.min(most, inside * 100 + 20),
      `b in ${width}`,
    );
    cleanup();
  }
});

test("a grid's gaps carry its rules, down its column gaps and across its row gaps", async () => {
  // the column gaps are at 100 to 120 and 220 to 240, the row gap at 50
  // to 70; each rule on its gap's middle, the grid's length, through the
  // gap that crosses it
  const rules = 'column-rule:4px solid #ff0000;row-rule:2px solid #0000ff';
  assert.deepStrictEqual(await rulesIn(RULED_GRID(rules), '#ff0000'), [
    [108, 0, 4, 120],
    [228, 0, 4, 120],
  ]);
  assert.deepStrictEqual(await rulesIn(RULED_GRID(rules), '#0000ff'), [
    [0, 59, 340, 2],
  ]);
  // `rule` sets both, and a style that draws nothing draws no rule
  assert.strictEqual(
    (await rulesIn(RULED_GRID('rule:1px solid #ff0000'), '#ff0000')).length,
    3,
  );
  assert.deepStrictEqual(
    await rulesIn(RULED_GRID('rule:1px none #ff0000'), '#ff0000'),
    [],
  );
  // the longhands, and a list of rules, which gives each gap its own
  assert.deepStrictEqual(
    await rulesIn(
      RULED_GRID(
        'column-rule-style:solid;column-rule-width:2px;' +
          'column-rule-color:#0000ff, #ff0000',
      ),
      '#ff0000',
    ),
    [[229, 0, 2, 120]],
  );
});

test("a gap rule's lists give each gap a value in turn, and an auto repeat fills those between", async () => {
  // five columns, four column gaps, each a 2px rule in the middle of its
  // 20px gap: 109, 229, 349, 469
  const FIVE = (rules: string) =>
    '<div style="display:grid;grid-template-columns:repeat(5,100px);' +
    `grid-template-rows:50px;gap:20px;${rules}">` +
    '<div></div>'.repeat(5) +
    '</div>';
  const xs = async (rules: string, color: string) =>
    (
      await rulesIn(
        FIVE(`column-rule-style:solid;column-rule-width:2px;${rules}`),
        color,
      )
    ).map(([x]) => x);
  // a list of two: in turn, over and over
  assert.deepStrictEqual(
    await xs('column-rule-color:#ff0000, #0000ff', '#ff0000'),
    [109, 349],
  );
  // repeat(2, …) is its list twice
  assert.deepStrictEqual(
    await xs('column-rule-color:repeat(2, #ff0000), #0000ff', '#ff0000'),
    [109, 229, 469],
  );
  // an auto repeat: the values before it for the first gaps, those after
  // it for the last, its own for every gap between
  assert.deepStrictEqual(
    await xs(
      'column-rule-color:#0000ff, repeat(auto, #ff0000), #00ff00',
      '#ff0000',
    ),
    [229, 349],
  );
  assert.deepStrictEqual(
    await xs(
      'column-rule-color:#0000ff, repeat(auto, #ff0000), #00ff00',
      '#00ff00',
    ),
    [469],
  );
  // the shorthand takes a list of whole rules; a style of none draws none
  assert.deepStrictEqual(
    await xs('column-rule:2px solid #ff0000, 2px none #ff0000', '#ff0000'),
    [109, 349],
  );
  // and a list that is none leaves the declaration before it
  assert.deepStrictEqual(
    await xs(
      'column-rule-color:#ff0000;column-rule-color:repeat(auto, #0000ff), repeat(auto, #00ff00)',
      '#ff0000',
    ),
    [109, 229, 349, 469],
  );
});

test("a gap rule's ends are moved by its cap insets at the grid's edge and its junction insets where it meets a gap", async () => {
  const rule = 'column-rule:4px solid #ff0000;rule-break:intersection';
  // cap and junction apart: 2px at each cap, 25% of the 20px row gap at
  // each junction
  assert.deepStrictEqual(
    await rulesIn(RULED_GRID(`${rule};column-rule-inset:2px / 25%`), '#ff0000'),
    [
      [108, 2, 4, 43],
      [108, 75, 4, 43],
      [228, 2, 4, 43],
      [228, 75, 4, 43],
    ],
  );
  // overlap-join reaches across the junction to the middle of the rule
  // crossing it: half the 20px gap and half the row rule's 2px; at a cap it
  // is nothing
  assert.deepStrictEqual(
    await rulesIn(
      RULED_GRID(
        `${rule};row-rule:2px solid #0000ff;column-rule-inset:overlap-join`,
      ),
      '#ff0000',
    ),
    [
      [108, 0, 4, 61],
      [108, 59, 4, 61],
      [228, 0, 4, 61],
      [228, 59, 4, 61],
    ],
  );
  // the longhands set one end each
  assert.deepStrictEqual(
    await rulesIn(
      RULED_GRID(`${rule};column-rule-inset-junction-end:5px`),
      '#ff0000',
    ),
    [
      [108, 0, 4, 45],
      [108, 70, 4, 50],
      [228, 0, 4, 45],
      [228, 70, 4, 50],
    ],
  );
});

test('rule-visibility-items draws a gap beside the areas that hold items', async () => {
  // items only in the first column of each row: the first column gap is
  // beside one item in each row, the second beside none
  const items =
    '<div style="grid-area:1/1"></div><div style="grid-area:2/1"></div>';
  const rule = 'column-rule:4px solid #ff0000';
  // all: every gap
  assert.strictEqual(
    (await rulesIn(RULED_GRID(rule, items), '#ff0000')).length,
    2,
  );
  // around: beside an item on either side
  assert.deepStrictEqual(
    await rulesIn(
      RULED_GRID(`${rule};column-rule-visibility-items:around`, items),
      '#ff0000',
    ),
    [[108, 0, 4, 120]],
  );
  // between: beside items on both sides, which no gap is
  assert.deepStrictEqual(
    await rulesIn(
      RULED_GRID(`${rule};rule-visibility-items:between`, items),
      '#ff0000',
    ),
    [],
  );
});

test("a grid's rule is broken where an item spans its gap, as its rule-break says", async () => {
  // the first item spans the first two columns of the first row: the
  // first column gap's rule is broken there, the second's is not
  const spanning =
    '<div style="grid-column:span 2"></div><div></div>' +
    '<div></div><div></div><div></div>';
  const rule = 'column-rule:4px solid #ff0000';
  assert.deepStrictEqual(await rulesIn(RULED_GRID(rule, spanning), '#ff0000'), [
    // from where the row gap below the item ends
    [108, 70, 4, 50],
    [228, 0, 4, 120],
  ]);
  // none: the grid's length, behind the item
  assert.deepStrictEqual(
    await rulesIn(
      RULED_GRID(`${rule};column-rule-break:none`, spanning),
      '#ff0000',
    ),
    [
      [108, 0, 4, 120],
      [228, 0, 4, 120],
    ],
  );
  // intersection: broken at the row gap it crosses as well
  assert.deepStrictEqual(
    await rulesIn(RULED_GRID(`${rule};rule-break:intersection`), '#ff0000'),
    [
      [108, 0, 4, 50],
      [108, 70, 4, 50],
      [228, 0, 4, 50],
      [228, 70, 4, 50],
    ],
  );
  // and an inset shortens each piece at either end, a percentage of the
  // gap it stops at — none at the grid's edge
  assert.deepStrictEqual(
    await rulesIn(
      RULED_GRID(`${rule};rule-break:intersection;column-rule-inset:3px 25%`),
      '#ff0000',
    ),
    [
      [108, 3, 4, 42],
      [108, 73, 4, 47],
      [228, 3, 4, 42],
      [228, 73, 4, 47],
    ],
  );
  // a row gap that goes on to one side of a column gap and not the other
  // is a T: under `normal` the bar runs on through it, and only the stem
  // stops, where an item spans its gap. The item spans both rows of the
  // first column, so the first column gap is the bar, and the row gap's
  // rule, the stem, starts after it
  const tall =
    '<div style="grid-row:span 2"></div><div></div><div></div>' +
    '<div></div><div></div>';
  assert.deepStrictEqual(await rulesIn(RULED_GRID(rule, tall), '#ff0000'), [
    [108, 0, 4, 120],
    [228, 0, 4, 120],
  ]);
  assert.deepStrictEqual(
    await rulesIn(RULED_GRID('row-rule:2px solid #0000ff', tall), '#0000ff'),
    [[120, 59, 220, 2]],
  );
});

test('a gap rule is drawn in its style, and the row rules go over the column rules', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      RULED_GRID('column-rule:3px dashed #ff0000;row-rule:6px double #0000ff'),
    700,
  );
  const fills = await fillsOf(view(node));
  const red = fills.filter((f) => f.style === parseColor('#ff0000'));
  // dashes twice as long as the rule is wide, as a border's are
  assert.ok(red.length > 10, `dashes: ${red.length}`);
  assert.ok(
    red.every((f) => f.w === 3 && f.h <= 6),
    'each a dash',
  );
  // a double rule is two lines a third of its width
  const blue = fills.filter((f) => f.style === parseColor('#0000ff'));
  assert.deepStrictEqual(
    blue.map((f) => [f.y, f.h]),
    [
      [57, 2],
      [61, 2],
    ],
  );
  // drawn after the column rules
  assert.ok(fills.indexOf(blue[0]) > fills.indexOf(red[red.length - 1]));
  const swapped = await render(
    '<style>body{margin:0}</style>' +
      RULED_GRID(
        'rule:2px solid #ff0000;row-rule-color:#0000ff;rule-overlap:column-over-row',
      ),
    700,
  );
  const under = await fillsOf(view(swapped.node));
  const firstRed = under.findIndex((f) => f.style === parseColor('#ff0000'));
  const firstBlue = under.findIndex((f) => f.style === parseColor('#0000ff'));
  assert.ok(firstBlue < firstRed, 'the row rules first, under');
});

test('a gap rule of inset or outset is drawn as ridge or groove, two shaded bands', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style>' + RULED_GRID('row-rule:10px inset #808080'),
    700,
  );
  const fills = await fillsOf(view(node));
  // the row gap is at 50 to 70: two bands of five, in two shades, the near
  // one lit for a ridge
  const bands = fills.filter((f) => f.y >= 55 && f.y < 65 && f.w === 340);
  assert.deepStrictEqual(
    bands.map((f) => [f.y, f.h]),
    [
      [55, 5],
      [60, 5],
    ],
  );
  assert.notStrictEqual(bands[0].style, bands[1].style);
});

test('grid tracks are sized as CSS Grid 11.5 to 11.8 has it', () => {
  const item = (
    start: number,
    span: number,
    min: number,
    max: number,
    minimum = min,
  ) => ({
    start,
    span,
    minContent: () => min,
    maxContent: () => max,
    minimum: () => minimum,
  });
  const space = (available: number, least = 0) => ({
    available,
    least,
    gap: 0,
    stretch: true,
  });
  const auto = { min: 'auto', max: 'auto' } as const;
  const fr = (n: number) => ({ min: 'auto' as const, max: { fr: n } });
  // An item spanning a length and a content-sized track grows the second
  // alone — the last spanned track grew, a length or not — and two
  // content-sized ones by what each maximum lets it take: the tracks of
  // `grid-intrinsic-maximums`, with an item 40 at its narrowest and 90 at
  // its widest
  assert.deepStrictEqual(
    sizeTracks(
      [
        { min: 0, max: 'min-content' },
        { min: 5, max: 5 },
      ],
      [item(0, 2, 40, 90, 15)],
      space(100),
    ),
    [35, 5],
  );
  assert.deepStrictEqual(
    sizeTracks(
      [
        { min: 0, max: 'min-content' },
        { min: 5, max: 5 },
        { min: 0, max: 'max-content' },
      ],
      [item(0, 3, 40, 90, 15)],
      space(100),
    ),
    [17.5, 5, 67.5],
  );
  // the free space grows the tracks equally, each as far as its limit —
  // it grew them in proportion to what each wanted
  assert.deepStrictEqual(
    sizeTracks(
      [auto, auto],
      [item(0, 1, 10, 30), item(1, 1, 50, 300)],
      space(200),
    ),
    [30, 170],
  );
  // an `fr` track whose content is more than its share keeps its content's
  assert.deepStrictEqual(
    sizeTracks([fr(1), fr(1)], [item(0, 1, 250, 250)], space(300)),
    [250, 50],
  );
  // with no size of its own, an axis's `fr` rows fill its least size
  assert.deepStrictEqual(
    sizeTracks(
      [auto, fr(1), auto],
      [item(0, 1, 50, 50), item(1, 1, 100, 100), item(2, 1, 50, 50)],
      space(Infinity, 600),
    ),
    [50, 500, 50],
  );
});

metric(
  "a grid's fr rows fill its height, and an item stretched into a row is its height",
  async () => {
    // `auto 1fr auto`, the page with a footer at the bottom: the `fr` row was
    // as tall as what was in it. And a main area that scrolls, in a grid of
    // a height, is the row's height — it was as tall as what it held
    const { node } = await render(
      '<style>body{margin:0} .g{display:grid;grid-template-rows:auto 1fr auto}' +
        '</style>' +
        '<div class="g" style="min-height:300px"><div style="height:40px"></div>' +
        '<div id="m"><div style="height:50px"></div></div>' +
        '<div id="f" style="height:30px"></div></div>' +
        '<div class="g" style="height:200px"><div style="height:40px"></div>' +
        '<div id="s" style="overflow:auto"><div style="height:1000px"></div>' +
        '</div><div style="height:30px"></div></div>',
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'm').height, 230, 'what min-height leaves');
    assert.strictEqual(boxOf(el, 'f').y, 270, 'the footer at the bottom');
    assert.strictEqual(boxOf(el, 's').height, 130, 'the row, not its content');
  },
);

metric(
  'a grid places its tracks by justify-content and align-content, and an item by its auto margins',
  async () => {
    // CSS Box Alignment 3, 5.1, and CSS Grid 1, 10.2: the space the tracks
    // leave was all after them, and an auto margin was none
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="display:grid;width:300px;height:100px;' +
        'grid-template:20px / 50px 50px;justify-content:space-between;' +
        'align-content:center"><div></div><div id="b"></div></div>' +
        '<div style="display:grid;grid-template:100px / 100px">' +
        '<div id="c" style="margin:auto;width:20px;height:20px"></div></div>' +
        '<div style="display:grid;grid-template:100px / 100px">' +
        '<div id="d" style="margin-left:auto;height:20px">' +
        '<span style="display:inline-block;width:20px"></span></div></div>',
    );
    const el = view(node);
    const at = (id: string) => {
      const b = boxOf(el, id);
      return [b.x, b.y, b.width, b.height];
    };
    assert.deepStrictEqual(at('b'), [250, 40, 50, 20], 'spread, and centred');
    assert.deepStrictEqual(at('c'), [40, 140, 20, 20], 'centred in its area');
    assert.deepStrictEqual(
      at('d'),
      [80, 200, 20, 20],
      'at the end, unstretched',
    );
  },
);

metric(
  'grid placement moves its cursor past an item with a column, and places an item locked to a row first',
  async () => {
    // CSS Grid 1, 8.5: an item whose column is before the cursor goes to the
    // next row — it went in beside the last one — and an item that names
    // its row is placed before the ones that name neither
    const place = async (items: string) => {
      const { node } = await render(
        '<style>body{margin:0} div div{height:10px}</style>' +
          `<div id="g" style="display:grid;grid-template-columns:repeat(3,50px)">${items}</div>`,
      );
      const g = boxOf(view(node), 'g');
      const out = g.children
        .filter((c) => (c as unknown as { kind: string }).kind !== 'text')
        .map((c) => [c.x, c.y]);
      cleanup();
      return out;
    };
    assert.deepStrictEqual(
      await place(
        '<div></div><div style="grid-column:3"></div>' +
          '<div style="grid-column:2"></div>',
      ),
      [
        [0, 0],
        [100, 0],
        [50, 10],
      ],
    );
    assert.deepStrictEqual(
      await place('<div></div><div style="grid-row:1"></div>'),
      [
        [50, 0],
        [0, 0],
      ],
    );
  },
);

metric('grid items are placed and painted in `order`', async () => {
  // CSS Grid 1, 6.3, 7.7 and 8.5: auto-placement takes the items in
  // order-modified document order — `order` first, the document's where
  // two have the same — the ones locked to a row as much as the rest, and
  // 6.5 paints them in it, as flex items are. They were placed and painted
  // in the document's: the Zen Garden's about page, `.page-main { order:
  // 2 }` and `.page-sidebar { order: 1 }` in a grid of one column below
  // 800px, drew its nav below the article where Chrome draws it above
  const { node } = await render(
    '<style>body{margin:0} .g{display:grid} .c>div{height:10px}</style>' +
      '<div class="g"><div id="main" style="order:2;height:30px"></div>' +
      '<div id="side" style="order:1;height:20px"></div></div>' +
      '<div class="g c" style="grid-template-columns:repeat(4,50px)">' +
      '<div id="a" style="order:1"></div><div id="b"></div>' +
      '<div id="c" style="order:-1"></div><div id="d" style="order:1"></div>' +
      '<div id="e" style="grid-row:1;order:1"></div>' +
      '<div id="f" style="grid-row:1"></div></div>' +
      '<div class="g" style="grid-template:20px / 40px">' +
      '<div id="over" style="grid-area:1/1;order:2;background:#ff0000"></div>' +
      '<div id="under" style="grid-area:1/1;order:1;background:#00ff00"></div>' +
      '</div>',
  );
  const el = view(node);
  const at = (id: string) => [boxOf(el, id).x, boxOf(el, id).y];
  assert.deepStrictEqual(
    [at('side'), at('main')],
    [
      [0, 0],
      [0, 20],
    ],
    'the sidebar first, as `order` has it',
  );
  // the two locked to the first row take it first, `f` before `e`, and the
  // rest follow them from the cursor: `c`, `b`, then `a` and `d` as they
  // come
  assert.deepStrictEqual(['f', 'e', 'c', 'b', 'a', 'd'].map(at), [
    [0, 50],
    [50, 50],
    [100, 50],
    [150, 50],
    [0, 60],
    [50, 60],
  ]);
  const fills = await fillsOf(el);
  const paint = (color: string) =>
    fills.findIndex((f) => f.style === parseColor(color));
  assert.ok(paint('#00ff00') < paint('#ff0000'), 'the second in `order` over');
  const { abs } = el as unknown as { abs: { x: number; y: number } };
  const over = boxOf(el, 'over');
  assert.strictEqual(
    el.elementAtPoint(abs.x + over.x + 5, abs.y + over.y + 5)?.attribs.id,
    'over',
    'and under the pointer',
  );
});

metric(
  'a grid item of a content width is that width, and fit-content() stops at its argument',
  async () => {
    // A grid item's `width: min-content` was stretched across its area, and
    // `height: max-content` down it; and `fit-content(100px)` was a
    // max-content track with no limit
    const { node } = await render(
      '<style>body{margin:0;font:14px/20px sans-serif}</style>' +
        '<div style="display:grid;grid-template:100px / 300px">' +
        '<div id="a" style="width:min-content;height:max-content">aa bb</div>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:fit-content(100px) 1fr">' +
        '<div id="b">words enough to be wider than the argument</div><div></div>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:fit-content(100px) 1fr">' +
        '<div id="c">ab</div><div></div></div>',
      400,
    );
    const el = view(node);
    const a = boxOf(el, 'a');
    assert.ok(a.width < 30, `its narrowest: ${a.width}`);
    assert.strictEqual(a.height, 40, 'its two lines, not its row');
    assert.strictEqual(boxOf(el, 'b').width, 100, 'no wider than the argument');
    const c = boxOf(el, 'c');
    assert.ok(c.width < 30, `no wider than its content: ${c.width}`);
  },
);

metric(
  'a grid places its items by the names of its areas and its lines',
  async () => {
    // CSS Grid 1, 7.3 and 8.3: `grid-template-areas`, the names in a track
    // list and the `-start` and `-end` lines an area's name makes were not
    // read, so every named item was placed in order — and a list with two
    // names in one bracket was no list at all
    const cells = async (css: string, items: string) => {
      const { node } = await render(
        '<style>body{margin:0} #g>div{height:10px}</style>' +
          `<div id="g" style="display:grid;${css}">${items}</div>`,
      );
      const g = boxOf(view(node), 'g');
      const out = g.children
        .filter((c) => (c as unknown as { kind: string }).kind !== 'text')
        .map((c) => [c.x, c.y, c.width, c.height]);
      cleanup();
      return out;
    };
    assert.deepStrictEqual(
      await cells(
        "grid-template-areas:'head head' 'nav main' 'foot foot';" +
          'grid-template-columns:100px 200px;grid-template-rows:30px 60px 20px',
        '<div style="grid-area:foot"></div><div style="grid-area:main"></div>' +
          '<div style="grid-area:head"></div><div style="grid-area:nav"></div>',
      ),
      [
        [0, 90, 300, 10],
        [100, 30, 200, 10],
        [0, 0, 300, 10],
        [0, 30, 100, 10],
      ],
      'each in its area, in any order',
    );
    assert.deepStrictEqual(
      (
        await cells(
          'grid-template-columns:[full-start] 50px [content-start a b] 100px ' +
            '[content-end] 50px [full-end]',
          '<div style="grid-column:content"></div>' +
            '<div style="grid-column:full"></div>' +
            '<div style="grid-column:b / span full-end"></div>',
        )
      ).map(([x, , w]) => [x, w]),
      [
        [50, 100],
        [0, 200],
        [50, 150],
      ],
      "an area's lines, two names in a bracket, and a span to a name",
    );
    assert.deepStrictEqual(
      (
        await cells(
          "grid-template:[top] 'a b' 30px [mid] / [l] 40px [m] 60px;" +
            'grid-template-columns:repeat(2, [col] 50px)',
          '<div style="grid-area:b"></div><div style="grid-column:col 2;' +
            'grid-row:mid"></div>',
        )
      ).map(([x, y, w]) => [x, y, w]),
      [
        [50, 0, 50],
        [50, 30, 50],
      ],
      "the shorthand's areas, and a repeated name counted",
    );
  },
);

metric(
  'grid-auto-flow fills the columns, or goes back for the holes',
  async () => {
    // `grid-auto-flow: column` and `dense` were not read: the items went
    // along the rows, and a hole a wide item left stayed a hole. And the
    // gaps' old names, `grid-gap` and its longhands, were not read either
    const place = async (css: string, items: string) => {
      const { node } = await render(
        '<style>body{margin:0} #g>div{height:10px}</style>' +
          `<div id="g" style="display:grid;${css}">${items}</div>`,
      );
      const g = boxOf(view(node), 'g');
      const out = g.children
        .filter((c) => (c as unknown as { kind: string }).kind !== 'text')
        .map((c) => [c.x, c.y]);
      cleanup();
      return out;
    };
    assert.deepStrictEqual(
      await place(
        'grid-auto-flow:column;grid-template-rows:10px 10px;' +
          'grid-auto-columns:50px',
        '<div></div><div></div><div></div>',
      ),
      [
        [0, 0],
        [0, 10],
        [50, 0],
      ],
      'down the columns',
    );
    const holes =
      '<div style="grid-column:span 2"></div>'.repeat(2) + '<div></div>';
    assert.deepStrictEqual(
      await place('grid-template-columns:repeat(3,50px)', holes),
      [
        [0, 0],
        [0, 10],
        [100, 10],
      ],
      'sparse: on from the last',
    );
    assert.deepStrictEqual(
      await place(
        'grid-template-columns:repeat(3,50px);grid-auto-flow:dense',
        holes,
      ),
      [
        [0, 0],
        [0, 10],
        [100, 0],
      ],
      'dense: back into the hole',
    );
    assert.deepStrictEqual(
      await place(
        'grid-template-columns:repeat(2,50px);grid-gap:5px 10px',
        '<div></div><div></div><div></div>',
      ),
      [
        [0, 0],
        [60, 0],
        [0, 15],
      ],
      'grid-gap',
    );
  },
);

metric(
  'a line before the explicit grid makes implicit tracks there',
  async () => {
    // CSS Grid 1, 7.5, and WPT's grid-implicit-tracks-before-explicit: a
    // negative line past the explicit grid's first is an implicit track
    // before it, sized by grid-auto-rows and grid-auto-columns, and the
    // auto placement starts from the implicit grid's first track
    const tall = (n: number) => `<div style="height:${n}px;width:10px"></div>`;
    const { node } = await render(
      '<style>body{margin:0}.g{display:grid;grid:50px/100px;' +
        'justify-content:start}</style>' +
        `<div class="g" id="g1"><div id="a" style="grid-row:-3;grid-column:1">${tall(10)}</div>` +
        `<div id="b">${tall(10)}</div></div>` +
        `<div class="g" id="g2"><div id="c" style="grid-row:-4;grid-column:-3">${tall(10)}</div>` +
        `<div id="d" style="grid-row:1;grid-column:1">${tall(10)}</div>` +
        `<div id="e">${tall(10)}</div></div>`,
    );
    const el = view(node);
    const at = (id: string) => {
      const b = boxOf(el, id);
      const g = boxOf(el, 'ab'.includes(id) ? 'g1' : 'g2');
      return [b.x - g.x, b.y - g.y, b.width, b.height];
    };
    // a row of its content's height before the explicit 50px one, which
    // the auto placed item goes on to, the first row's column being taken
    assert.deepStrictEqual(at('a'), [0, 0, 100, 10]);
    assert.deepStrictEqual(at('b'), [0, 10, 100, 50]);
    // two rows and a column before: the explicit cell is at the third row
    // and the second column, the second row, empty and `auto`, nothing
    // tall, and the auto placed item takes the first cell free, beside
    // the item before the grid
    assert.deepStrictEqual(at('c'), [0, 0, 10, 10]);
    assert.deepStrictEqual(at('d'), [10, 10, 100, 50]);
    assert.deepStrictEqual(at('e'), [10, 0, 100, 10]);
  },
);

metric(
  'a percentage row of a grid with no height is of the height its rows come to',
  async () => {
    // CSS Grid 1, 7.2.1: sized as `auto` to find the grid's height, and then
    // a percentage of it — a grid with no height kept it `auto`; and an
    // `auto-fill` of rows counted against the grid's height, which only the
    // columns' width did
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="display:grid;grid-template-rows:auto 20% auto">' +
        '<div style="height:40px"></div><div id="p" style="height:60px"></div>' +
        '<div id="q" style="height:40px"></div></div>' +
        '<div style="display:grid;height:100px;' +
        'grid-template-rows:repeat(auto-fill,30px);grid-auto-rows:5px">' +
        '<div id="r" style="grid-row:-2"></div></div>',
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'p').y, 56, 'after an auto row stretched');
    assert.strictEqual(boxOf(el, 'q').y, 84, '20% of 140 before it');
    assert.strictEqual(boxOf(el, 'r').y, 140 + 60, 'the last of three rows');
  },
);

metric(
  'a grid with no height stays as tall as its rows were with their percentages auto',
  async () => {
    // CSS Grid 1, 7.2.1, and WPT's grid-percentage-rows-indefinite-height:
    // what the rows come to with the percentages resolved runs past the
    // grid or leaves room in it, and the grid was as tall as they were
    const grid = (id: string, rows: string, items: string) =>
      `<div id="${id}" style="display:grid;padding:5px;` +
      `grid-template-rows:${rows}">${items}</div>`;
    const tall = (n: number) => `<div style="height:${n}px"></div>`;
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        grid('short', '60%', `<div id="a">${tall(25)}</div>`) +
        grid('long', '140%', `<div id="b">${tall(25)}</div>`) +
        grid(
          'two',
          'auto 60%',
          `<div>${tall(25)}</div><div id="c" style="grid-row:2"></div>`,
        ),
    );
    const el = view(node);
    const height = (id: string) => boxOf(el, id).height;
    assert.deepStrictEqual(
      [height('short'), height('a')],
      [35, 15],
      '60% of 25, in a grid 25 tall',
    );
    assert.deepStrictEqual(
      [height('long'), height('b')],
      [35, 35],
      '140% of 25, running past it',
    );
    assert.deepStrictEqual(
      [height('two'), height('c')],
      [35, 15],
      'an auto row of 25 and 60% of that',
    );
  },
);

test('flexible rows whose factors come to less than one are shared the height their grid comes to', async () => {
  // a grid of no height of its own is as tall as they make it, which is
  // definite to share out then (CSS Grid 1, 12.7.1); every size is Chromium's
  const { node } = await render(
    '<style>body{margin:0}.g{display:grid;width:100px}b{display:block}</style>' +
      '<div class="g" id="a" style="grid-template-rows:repeat(2,minmax(0,.4fr))">' +
      '<b style="height:100px"></b><b id="a2"></b></div>' +
      '<div class="g" id="b" style="grid-template-rows:minmax(0,.4fr) 20px ' +
      'minmax(0,.3fr);row-gap:10px"><b style="height:100px"></b>' +
      '<b id="b2"></b><b id="b3"></b></div>' +
      '<div class="g" id="c" style="grid-template-rows:minmax(0,.4fr) auto">' +
      '<b style="height:100px"></b><b id="c2" style="height:30px"></b></div>' +
      // and as they were where the factors are one
      '<div class="g" id="d" style="grid-template-rows:minmax(0,1.5fr) ' +
      'minmax(0,.5fr)"><b style="height:100px"></b><b id="d2"></b></div>',
    400,
  );
  const el = view(node);
  const of = (id: string) =>
    [boxOf(el, id).y, boxOf(el, id).height].map(Math.round);
  assert.deepStrictEqual(
    ['a', 'a2', 'b', 'b2', 'b3', 'c', 'c2', 'd', 'd2'].map(of),
    [
      [0, 80],
      [32, 32],
      [80, 110],
      [118, 20],
      [148, 21],
      [190, 70],
      [206, 30],
      [260, 133],
      [360, 33],
    ],
  );
});

test('flexible rows of a grid with no height are shared its greatest height where they would pass it', async () => {
  // CSS Grid 1, 12.7.1: with no height of its own, the rows' flex fraction
  // is their content's, and where that makes the grid taller than its
  // `max-height` the rows are shared that height instead, each no less
  // than its least (WPT's css-grid/grid-definition/
  // flex-sizing-rows-min-max-height-001, -002 and -border-box-001)
  const { node } = await render(
    '<div id="g" style="display:grid;max-height:70px;' +
      'grid:minmax(10px,1fr) minmax(10px,4fr) / 50px;row-gap:33px">' +
      '<div id="a"></div><div id="b"></div></div>',
  );
  const el = view(node);
  assert.deepStrictEqual(
    [boxOf(el, 'a').height, boxOf(el, 'b').height, boxOf(el, 'g').height],
    [10, 27, 70],
  );
});

test('rows of a grid with no height that are none of them flexible hold their content past its greatest height', async () => {
  // The sharing above is for flexible rows alone: an `auto` row is as tall
  // as its item, the grid's `max-height` notwithstanding (CSS Grid 2, 12.1;
  // WPT's grid-track-ignores-max-size-001 and -002). #2545 asked whether the
  // rows' fractions came to more than nothing, which they always do, and
  // shared such a grid's 10px out to its row
  const { node } = await render(
    '<div id="g" style="display:grid;max-height:10px;width:100px">' +
      '<div id="a" style="min-height:0"><div style="height:100px"></div>' +
      '</div></div>',
  );
  const el = view(node);
  assert.deepStrictEqual(
    [boxOf(el, 'a').height, boxOf(el, 'g').height],
    [100, 10],
  );
});

test('a grid item with a ratio is sized by it, and justify-items: normal starts an image', async () => {
  // An item with an aspect-ratio and a height was as wide as its column,
  // and `normal` stretched an image across it, where CSS Grid 1, 6.2 sizes
  // either as a block would be: an image at its own width, a box with a
  // ratio from a height it has, and else filling the column
  const { el } = await renderWithBytes(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid;grid-template-columns:300px">' +
      '<div id="a" style="height:100px;aspect-ratio:1"></div>' +
      '<div id="b" style="aspect-ratio:3"></div>' +
      '<img id="c" src="r.png"></div>' +
      // stretched down a row, as wide as its ratio makes that height
      '<div style="display:grid;grid-template:100px/300px">' +
      '<canvas id="d" width="10" height="10" style="align-self:stretch">' +
      '</canvas></div>' +
      // and stretched across, as tall as its ratio makes that width
      '<div style="display:grid;grid-template-columns:60px">' +
      '<img id="e" src="r.png" style="justify-self:stretch"></div>' +
      // its percentage height is of a row that has a length, and its
      // column as wide as that makes it
      '<div id="fg" style="display:inline-grid;grid-template-rows:80px">' +
      '<div id="f" style="height:100%;aspect-ratio:1/2"></div></div>' +
      // stretched down a row another item sizes
      '<div style="display:grid;grid-template-columns:300px 50px">' +
      '<canvas id="h" width="10" height="10" style="align-self:stretch">' +
      '</canvas><div style="height:80px"></div></div>' +
      // and what is in an item takes its percentages of that item's height
      '<div id="ig" style="display:inline-grid;grid-template-rows:50px">' +
      '<div style="height:100%"><canvas width="20" height="10" ' +
      'style="height:100%;display:block"></canvas></div></div>' +
      // and so does a scroll container's, in all three engines
      '<div style="float:left"><div id="g" style="display:grid">' +
      '<div style="height:100px;aspect-ratio:2;overflow:auto"></div>' +
      '</div></div>',
    { 'r.png': RED_PNG },
  );
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  await waitFor(() => assert.deepStrictEqual(size('c'), [10, 10]));
  assert.deepStrictEqual(size('a'), [100, 100]);
  assert.deepStrictEqual(size('b'), [300, 100], 'no height: the column');
  assert.deepStrictEqual(size('d'), [100, 100]);
  assert.deepStrictEqual(size('e'), [60, 60]);
  assert.deepStrictEqual(size('f'), [40, 80]);
  assert.strictEqual(boxOf(el, 'fg').width, 40, 'its column too');
  assert.deepStrictEqual(size('h'), [80, 80]);
  assert.strictEqual(boxOf(el, 'ig').width, 100);
  assert.strictEqual(boxOf(el, 'g').width, 200);
});

test("a grid's align-items: stretch stretches an image, and normal does not", async () => {
  // CSS Grid 1, 6.2 and CSS Box Alignment 3, 6.1: `normal` stretches an
  // item that has neither a natural size nor a ratio, and `stretch` every
  // item. `normal` was dropped where it was written and the initial value
  // was `stretch`, so the grid could not tell the two apart, and read both
  // as `normal`: an image under the grid's `stretch` kept its own height.
  // Each number here is Chrome's.
  const img = (w: number, h: number) =>
    svgBytes(`<svg ${SVG_NS} width="${w}" height="${h}"></svg>`);
  const { el } = await renderWithBytes(
    '<style>body{margin:0} .g{display:grid;width:300px;' +
      'grid-template:80px/300px} .s{align-items:stretch}' +
      '.s.n{align-items:normal}</style>' +
      // stretched down its row, and as wide as its ratio makes that
      '<div class="g s"><img id="a" src="sq.svg"></div>' +
      // `normal`, unset or written over a `stretch`, leaves it be
      '<div class="g"><img id="b" src="sq.svg"></div>' +
      '<div class="g s n"><img id="c" src="sq.svg"></div>' +
      // stretched across as well, within a greatest width of its area's
      '<div style="display:grid;grid-template-columns:1fr 1fr;' +
      'align-items:stretch;height:80px;width:600px"><div></div>' +
      '<img id="d" src="wide.svg" style="padding:0 10%;max-width:50%;' +
      'justify-self:stretch"></div>' +
      // a box with a ratio, and the `auto` column the stretched height of
      // one makes, before the rows are sized
      '<div class="g s"><div id="e" style="aspect-ratio:2"></div></div>' +
      '<div class="g s" style="grid-template-columns:auto 1fr">' +
      '<img id="f" src="tall.svg"><div></div></div>' +
      // an item's own `align-self: normal` is the same `normal`
      '<div class="g s"><img id="g" src="sq.svg" style="align-self:normal">' +
      '</div>' +
      // and in a flex box `normal` is `stretch`, where it was dropped
      '<div style="display:flex;height:40px;align-items:center;' +
      'align-items:normal"><div id="h" style="width:10px"></div></div>',
    { 'sq.svg': img(10, 10), 'wide.svg': img(40, 4), 'tall.svg': img(10, 20) },
  );
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  await waitFor(() => assert.deepStrictEqual(size('b'), [10, 10]));
  assert.deepStrictEqual(size('a'), [80, 80], 'the row down, its ratio across');
  assert.deepStrictEqual(size('c'), [10, 10]);
  assert.deepStrictEqual(
    size('d'),
    [210, 80],
    "half its area and a tenth's padding",
  );
  assert.deepStrictEqual(size('e'), [160, 80], 'a box with a ratio too');
  assert.deepStrictEqual(size('f'), [40, 80]);
  assert.deepStrictEqual(size('g'), [10, 10]);
  assert.deepStrictEqual(size('h'), [10, 40]);
});

metric(
  "a row's items aligned by their baselines meet the lowest of them",
  async () => {
    // CSS Box Alignment 3, 9.3: b is moved down to a's baseline, which a's
    // padding puts 20px lower, and not stretched; the row is as tall as that
    // makes it, and c, aligned to the start, is left at the top
    const { node } = await render(
      '<style>body{margin:0;font:16px/20px sans-serif}</style>' +
        '<div id="g" style="display:grid;grid-template-columns:repeat(3,100px);' +
        'align-items:baseline"><div id="a" style="padding-top:20px">a</div>' +
        '<div id="b">b</div><div id="c" style="align-self:start">c</div></div>',
    );
    const el = view(node);
    const at = (id: string) => {
      const box = boxOf(el, id);
      return [box.y - boxOf(el, 'g').y, box.height].map(Math.round);
    };
    assert.deepStrictEqual(at('a'), [0, 40]);
    assert.deepStrictEqual(at('b'), [20, 20], 'moved down, and not stretched');
    assert.deepStrictEqual(at('c'), [0, 20]);
    assert.strictEqual(Math.round(boxOf(el, 'g').height), 40);
  },
);

test('place-content sets align-content then justify-content, the second the first again', async () => {
  // melbcss.com centres its page with `body { display: grid; place-content:
  // center }`: unread, the column stretched across the body and the page
  // sat at its left edge. Each grid is 200 wide and 100 tall, around one
  // 50 by 20 item.
  const grid = (id: string, place: string) =>
    `<div style="display:grid;width:200px;height:100px;place-content:${place}">` +
    `<div id="${id}" style="width:50px;height:20px"></div></div>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      grid('a', 'center') +
      grid('b', 'end start') +
      grid('c', 'unsafe center end') +
      // a baseline is no justify-content: `start` stands in
      grid('d', 'first baseline') +
      // a half that is not one drops the declaration whole
      grid('e', 'center bogus'),
    400,
  );
  const el = view(node);
  const at = (id: string) => {
    const box = boxOf(el, id);
    const grid = boxOf(el, id) as unknown as { parent: LaidBox };
    return [box.x - grid.parent.x, box.y - grid.parent.y];
  };
  assert.deepStrictEqual(at('a'), [75, 40]);
  assert.deepStrictEqual(at('b'), [0, 80]);
  assert.deepStrictEqual(at('c'), [150, 40]);
  assert.deepStrictEqual(at('d'), [0, 0]);
  assert.deepStrictEqual(at('e'), [0, 0]);
});

test("a grid item's percentages are of its area's width, not of its own", async () => {
  // CSS Grid 1, 3.3 and 6.4: an item's grid area is its containing block,
  // and CSS 2.1 8.3, 8.4 and 10.4 take a percentage in a margin, a padding
  // or a width limit of the containing block's width. The item was laid
  // out with the width it came to standing for its area's, so each was
  // taken of the item: `width: 50%; max-width: 80%` was four tenths of its
  // column, and an item aligned to the start with `min-width: 50%` was as
  // wide as what it held. Each number here is Chrome's.
  const { node } = await render(
    '<style>body{margin:0} *{box-sizing:border-box}' +
      '.g{display:grid;width:600px;grid-template-columns:1fr 1fr}' +
      '.w{width:40px;height:10px}</style>' +
      // a width and its limit, and a padding inside a width
      '<div class="g"><div id="a" style="width:50%;max-width:80%"></div>' +
      '<div id="b" style="width:50%;padding:0 10%"><div id="b1"></div></div>' +
      '</div>' +
      // as wide as its content and its padding; stretched between margins
      '<div class="g"><div id="c" style="justify-self:start;padding:0 10%">' +
      '<div class="w" id="c1"></div></div>' +
      '<div id="d" style="margin:0 10%"></div></div>' +
      // a least width, and margins an item is aligned within
      '<div class="g"><div id="e" style="justify-self:start;min-width:50%">' +
      '</div><div id="f" style="justify-self:end;margin:0 10%;width:50%">' +
      '</div></div>' +
      // While the columns are sized there is no area for a percentage to
      // be of, and it is of nothing (CSS Sizing 3, 5.2.1): a column is as
      // wide as what is in its item, and the margins and the padding come
      // out of that. Of the grid's width, they made the columns 340 wide.
      '<div class="g" style="grid-template-columns:auto auto;' +
      'justify-content:start"><div id="g" style="margin:0 25%">' +
      '<div class="w"></div></div><div id="h" style="padding:0 25%">' +
      '<div class="w" id="h1"></div></div></div>' +
      // down the item too, and in an item that is a flex box
      '<div class="g" style="grid-template-columns:200px 1fr">' +
      '<div id="i" style="margin-top:10%;padding-top:5%">' +
      '<div class="w"></div></div><div id="j" style="display:flex;' +
      'height:100px;padding:0 10%;max-width:90%">' +
      '<div id="j1" style="flex:1"></div></div></div>' +
      // and in one laid out again in the height it is stretched to
      '<div class="g" style="height:80px"><div id="k" style="display:flex;' +
      'padding:0 10%;max-width:90%"><div id="k1" style="flex:1"></div>' +
      '</div></div>',
    700,
  );
  const el = view(node);
  const across = (id: string) => [boxOf(el, id).x, boxOf(el, id).width];
  assert.deepStrictEqual(across('a'), [0, 150], 'half its column');
  assert.deepStrictEqual(across('b'), [300, 150]);
  assert.deepStrictEqual(across('b1'), [330, 90], 'a tenth of the column in');
  assert.deepStrictEqual(across('c'), [0, 100], 'its content and its padding');
  assert.deepStrictEqual(across('c1'), [30, 40]);
  assert.deepStrictEqual(across('d'), [330, 240], 'between its margins');
  assert.deepStrictEqual(across('e'), [0, 150], 'half its column at the least');
  assert.deepStrictEqual(across('f'), [420, 150], 'a margin from the end');
  assert.deepStrictEqual(across('g'), [10, 20], 'in a column of its content');
  assert.deepStrictEqual(across('h'), [40, 40]);
  assert.deepStrictEqual(across('h1'), [50, 40], 'a quarter of 40 in');
  const i = boxOf(el, 'i');
  const j = boxOf(el, 'j');
  assert.strictEqual(i.y - j.y, 20, 'a margin a tenth of its column down');
  assert.strictEqual(i.height, 80, 'stretched, under that margin');
  assert.deepStrictEqual(across('j'), [200, 360], 'nine tenths of 400');
  assert.deepStrictEqual(across('j1'), [240, 280]);
  assert.deepStrictEqual(across('k'), [0, 270]);
  assert.deepStrictEqual(across('k1'), [30, 210], 'the padding kept');
});

test("a grid item's percentage width is auto for what it makes its columns", async () => {
  // CSS Sizing 3, 5.2.1: a percentage `width` or `max-width` of an area the
  // columns are still being sized for is cyclic, and an item that is not
  // replaced contributes to them as though it were `auto`. The item was
  // measured at the width its percentage made of the probe's, nothing, so
  // an `auto` column's least size was none and `width: 100%` was as wide
  // as whatever else the column came to. Each number here is Chrome's.
  const { node } = await render(
    '<style>body{margin:0} .w{width:100px;height:10px}' +
      '.g{display:grid;width:300px}' +
      '.t{display:grid;width:10px;grid-template-columns:3px auto 4px;' +
      'place-items:start} .t>div{grid-column:2}</style>' +
      // WPT grid-item-percentage-sizes-001: the column is as wide as the
      // item's content, and 100% of that is the item; a least width that
      // is a percentage is of nothing, and leaves the column the room the
      // grid has left
      '<div class="t"><div id="a" style="width:100%"><div class="w"></div>' +
      '</div></div><div class="t"><div id="b" style="width:100%;' +
      'max-width:100%"><div class="w"></div></div></div>' +
      '<div class="t"><div id="c" style="width:100%;min-width:100%">' +
      '<div class="w"></div></div></div>' +
      // an `fr` column's least is its item's content too, and so is a
      // `min-content` column and a `fit-content()` one
      '<div class="g" style="grid-template-columns:1fr">' +
      '<div id="d" style="width:100%"><div class="w" style="width:500px">' +
      '</div></div></div>' +
      '<div class="g" style="grid-template-columns:1fr 1fr">' +
      '<div id="e" style="width:100%"><div class="w" style="width:200px">' +
      '</div></div><div id="f"></div></div>' +
      '<div class="g" style="grid-template-columns:min-content 1fr">' +
      '<div id="g" style="width:50%"><div class="w"></div></div></div>' +
      '<div class="g" style="grid-template-columns:fit-content(50px) 1fr">' +
      '<div id="h" style="width:100%"><div class="w"></div></div></div>',
    700,
  );
  const el = view(node);
  const across = (id: string) => [boxOf(el, id).x, boxOf(el, id).width];
  assert.deepStrictEqual(across('a'), [3, 100], 'its content, not 3');
  assert.deepStrictEqual(across('b'), [3, 100], 'nor its greatest width');
  assert.deepStrictEqual(across('c'), [3, 3], 'the room the grid left');
  assert.deepStrictEqual(across('d'), [0, 500], 'wider than the grid');
  assert.deepStrictEqual(across('e'), [0, 200]);
  assert.deepStrictEqual(across('f'), [200, 100], 'the rest');
  assert.deepStrictEqual(across('g'), [0, 50], 'half its content');
  assert.deepStrictEqual(across('h'), [0, 100], 'past fit-content(50px)');
});

metric(
  "an inline grid sits on its first item's baseline, its bottom edge where it has none",
  async () => {
    // CSS Grid 1, 10.6: a grid's first baseline is that of its first item
    // in row-major order, and "if the grid item has no alignment baseline
    // in the grid's inline axis, then one is first synthesized from its
    // border edges". A grid took none from an item with no line in it and
    // had none of its own, so a grid of icons stood its whole height on
    // the line, and a button around one sat on its content box's bottom:
    // nextjs.org's 60px sidebar pickers made lines of 60.4px where the
    // strut reached 8.4px under a baseline 8px from the button's bottom.
    const mark =
      '<span class="m" style="display:inline-block;width:10px;height:10px">' +
      '</span>';
    const { node } = await render(
      '<style>body{margin:0;font:16px/20px sans-serif}' +
        '.g{display:inline-grid;width:100px} .i{width:36px;height:36px}' +
        '.s{width:36px;height:20px}</style>' +
        // an item with no line, in a grid taller than it
        `<div id="a"><div id="ag" class="g" style="height:60px">` +
        `<div class="i"></div></div>${mark}</div>` +
        // the first item where it is placed, not where it is written
        `<div id="b"><div id="bg" class="g"><div class="s" style="grid-row:2">` +
        `</div><div class="i" style="grid-row:1"></div></div>${mark}</div>` +
        // an item with no line before one with text: its edge, not the text
        `<div id="c"><div id="cg" class="g" style="height:60px;` +
        `grid-template-columns:auto auto"><div class="i"></div><div>text</div>` +
        `</div>${mark}</div>` +
        // an item with a line gives its own
        `<div id="d"><div id="dg" class="g" style="height:60px;` +
        `grid-template-columns:auto auto"><div id="dt">text</div>` +
        `<div class="i"></div></div>${mark}</div>` +
        // and a grid with no item has none: its bottom margin edge
        `<div id="e"><div id="eg" class="g" style="height:60px"></div>` +
        `${mark}</div>` +
        // a grid in an inline-block gives it the baseline it has on a line
        // of its own, its first, as Blink and Gecko both have it
        '<div id="g"><span id="gb" style="display:inline-block;width:100px">' +
        '<div style="display:grid"><div class="s" style="grid-row:2"></div>' +
        '<div class="i" style="grid-row:1"></div></div>' +
        `<div style="height:10px"></div></span>${mark}</div>` +
        // a button around a grid of icons sits on the first of them
        '<div id="f"><button id="fb" style="box-sizing:border-box;margin:0;' +
        'border:0;padding:4px;width:100%;height:60px"><div style="display:' +
        'grid;grid-template-columns:auto auto"><div class="i"></div>' +
        '<div class="s"></div></div></button></div>',
      300,
    );
    const el = view(node);
    const baselineOf = (id: string) => {
      const [line] = linesOf(el, id);
      return line.y + line.baseline;
    };
    const near = (a: number, b: number, what: string) =>
      assert.ok(Math.abs(a - b) < 0.01, `${what}: ${a} and ${b}`);
    near(baselineOf('a'), boxOf(el, 'ag').y + 36, "the item's bottom edge");
    assert.strictEqual(boxOf(el, 'a').height, 60, 'and a line no taller');
    near(baselineOf('b'), boxOf(el, 'bg').y + 36, 'the first row');
    near(baselineOf('c'), boxOf(el, 'cg').y + 36, 'the first item');
    const [text] = linesOf(el, 'dt');
    near(baselineOf('d'), text.y + text.baseline, "an item's own");
    near(baselineOf('e'), boxOf(el, 'eg').y + 60, 'no item');
    near(baselineOf('g'), boxOf(el, 'gb').y + 36, 'in a block, its first');
    assert.strictEqual(boxOf(el, 'f').height, 60, 'a button of a grid');
  },
);

test("a grid item's percentage height is of its area", async () => {
  // It was of the grid's height, so `height: 100%` in one of two rows was
  // as tall as both; and what is in a stretched item takes its percentages
  // of the item's height, as in a stretched flex item
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid;height:100px;grid-template-rows:50px 50px">' +
      '<div id="a" style="height:100%"><div id="b" style="height:50%">' +
      '</div></div><div id="c" style="height:100%"></div></div>' +
      '<div style="display:grid;height:200px;grid-template-rows:auto 60px">' +
      '<div><div id="d" style="height:50%"></div></div><div></div></div>' +
      // and of a row whose size is known only once the rows are sized
      '<div style="display:grid;height:200px;grid-template-rows:auto 60px">' +
      '<div id="e" style="height:50%"></div><div></div></div>',
  );
  const el = view(node);
  const height = (id: string) => boxOf(el, id).height;
  assert.deepStrictEqual([height('a'), height('b'), height('c')], [50, 25, 50]);
  assert.strictEqual(height('d'), 70, 'half the 140 its auto row is');
  assert.strictEqual(height('e'), 70);
});

test('a grid item that is a flex or grid container lays its items out in its stretched height', async () => {
  // CSS Grid 1, 11.1: an item is laid out in its area, whose height is
  // definite for it, and one stretched down it (6.2) is that tall — so a
  // card that is a column flex box has a height to share out: its
  // `margin-top: auto` takes what is free (CSS Flexbox 8.1), its `flex: 1`
  // grows (9.7). nextjs.org/blog is a grid of such cards, each ending in a
  // "Read more" that belongs at the card's bottom; the card was stretched
  // and what was in it left where its content's own height put it, the
  // button under the text and the rest of the card empty.
  const card = 'display:flex;flex-direction:column';
  const tall = '<div style="height:120px"></div>';
  const grid = (items: string, rows = '') =>
    `<div style="display:grid;grid-template-columns:repeat(3,100px);${rows}">` +
    `${items}</div>`;
  const { node } = await render(
    '<style>body{margin:0}.s{height:20px}.m{height:30px}</style>' +
      grid(
        `<div id="a" style="${card}"><div class="s"></div>` +
          '<div id="a2" class="m" style="margin-top:auto"></div></div>' +
          // the one its row is as tall as is laid out as it was
          `<div id="t" style="${card}"><div style="height:90px"></div>` +
          '<div id="t2" class="m" style="margin-top:auto"></div></div>' +
          tall,
      ) +
      grid(
        `<div id="b" style="${card}"><div id="b1" style="flex:1"></div>` +
          '<div id="b2" class="m"></div></div>' +
          `<div id="c" style="${card};justify-content:space-between">` +
          '<div class="s"></div><div id="c2" class="m"></div></div>' +
          tall,
      ) +
      grid(
        // a row's line is as tall as the item, and a grid's `fr` row fills it
        '<div id="d" style="display:flex;align-items:center">' +
          '<div id="d1" class="s" style="width:10px"></div>' +
          '<div id="d2" style="width:10px;align-self:stretch"></div></div>' +
          '<div id="e" style="display:grid;grid-template-rows:1fr auto">' +
          '<div id="e1"></div><div id="e2" class="m"></div></div>' +
          tall,
      ) +
      // and shorter than what it holds, where its row is, it shrinks them
      grid(
        `<div id="f" style="${card};overflow:hidden">` +
          '<div class="s" style="flex:none"></div>' +
          '<div id="f2" style="height:60px"></div></div>',
        'grid-template-rows:40px',
      ),
  );
  const el = view(node);
  const box = (id: string) => boxOf(el, id);
  /** How far down its card an item is, and how tall. */
  const at = (id: string) => {
    const item = box(id);
    const top = (item as LaidBox & { parent: LaidBox }).parent.y;
    return [item.y - top, item.height];
  };
  assert.strictEqual(box('a').height, 120, 'stretched down its row');
  assert.deepStrictEqual(at('a2'), [90, 30], 'margin-top: auto');
  assert.deepStrictEqual(at('t2'), [90, 30], 'the tallest card');
  assert.deepStrictEqual(at('b1'), [0, 90], 'flex: 1 takes the rest');
  assert.deepStrictEqual(at('b2'), [90, 30]);
  assert.deepStrictEqual(at('c2'), [90, 30], 'space-between');
  assert.deepStrictEqual(at('d1'), [50, 20], 'centred in the line');
  assert.deepStrictEqual(at('d2'), [0, 120], 'stretched across it');
  assert.deepStrictEqual(at('e1'), [0, 90], 'the fr row');
  assert.deepStrictEqual(at('e2'), [90, 30]);
  assert.strictEqual(box('f').height, 40, 'as tall as its row');
  assert.deepStrictEqual(at('f2'), [20, 20], 'shrunk into it');
});

test('an absolute grid between two offsets places its content in the height they leave', async () => {
  // CSS 2.1 10.6.4: with `top` and `bottom` and no height, the box is as
  // tall as they leave of its containing block, and that height is
  // definite (CSS Sizing 3, 2.1: a stretch-fit size against a containing
  // block that always is), so the rows are sized and aligned in it (CSS
  // Grid 1, 11). joshwcomeau.com's play buttons centre an icon with
  // `position: absolute; inset: 4px; display: grid; place-content:
  // center`: the grid was laid out at its content's height and stretched
  // after, and the icon sat at its top. Each number is Chrome's, Firefox's
  // and Safari's.
  const cell = (id: string, style: string, items: string, outer = '') =>
    `<div class="w"${outer}><div id="${id}" class="a" style="${style}">` +
    `${items}</div></div>`;
  const { node } = await render(
    '<style>body{margin:0}.w{position:relative;width:42px;height:42px}' +
      '.a{position:absolute;inset:4px;display:grid}' +
      '.i{width:20px;height:20px}</style>' +
      cell('a', 'place-content:center', '<div id="a1" class="i"></div>') +
      // the one auto row stretched down it, and the item centred in that
      cell('b', 'align-items:center', '<div id="b1" class="i"></div>') +
      cell(
        'c',
        'grid-template-rows:1fr 1fr',
        '<div></div><div id="c1"></div>',
      ) +
      // in its content box
      cell(
        'd',
        'place-content:center;padding-top:6px;border-top:4px solid',
        '<div id="d1" class="i"></div>',
      ) +
      // with one offset, as tall as what it holds, and nothing to align
      cell(
        'e',
        'top:auto;place-content:center',
        '<div id="e1" class="i"></div>',
      ) +
      // and in a containing block as tall as its flow
      '<div style="position:relative;width:42px"><div style="height:42px">' +
      '</div><div id="f" class="a" style="place-content:center">' +
      '<div id="f1" class="i"></div></div></div>',
  );
  const el = view(node);
  /** Where an item is in its grid, and how tall. */
  const at = (id: string) => {
    const item = boxOf(el, id) as LaidBox & { parent: LaidBox };
    return [item.x - item.parent.x, item.y - item.parent.y, item.height];
  };
  assert.strictEqual(boxOf(el, 'a').height, 34);
  assert.deepStrictEqual(at('a1'), [7, 7, 20], 'centred both ways');
  assert.deepStrictEqual(at('b1'), [0, 7, 20], 'centred in its row');
  assert.deepStrictEqual(at('c1'), [0, 17, 17], 'the second fr row');
  assert.deepStrictEqual(at('d1'), [7, 12, 20], 'under the border and padding');
  assert.strictEqual(boxOf(el, 'e').height, 20, 'its content’s height');
  assert.deepStrictEqual(at('e1'), [7, 0, 20]);
  assert.deepStrictEqual(at('f1'), [7, 7, 20], 'centred');
});

test("a grid's repeat() fills a min-width that is a percentage of its containing block, as that block's width moves", async () => {
  // CSS Grid 1, 7.2.3.2: with no size of its own a repeat() is counted to
  // fill the grid's least width, a percentage of its containing block's.
  // A percentage counted as none, and what the grid kept of its widths for
  // its life was of the width its block had before (WPT's
  // grid-auto-repeat-dynamic-001)
  const { result, node } = await render(
    '<style>body{margin:0}</style><div id="t" style="width:0px;height:100px">' +
      '<div id="g" style="display:inline-grid;height:100px;min-width:60%;' +
      'grid-template-columns:repeat(auto-fill,50px)"></div></div>',
  );
  const el = view(node);
  await snapshot(result, el);
  assert.strictEqual(boxOf(el, 'g').width, 50);
  const target = findById(el.document, 't')!;
  target.attribs.style = 'width:100px;height:100px';
  el.touchDocument([{ type: 'attributes', target, attributeName: 'style' }]);
  await snapshot(result, el);
  assert.strictEqual(boxOf(el, 'g').width, 100);
});

test('auto-fit tracks no item is in collapse, gaps and all', async () => {
  // `repeat(auto-fit, …)` was `auto-fill`: every repetition stayed, empty,
  // and took its share of the space `justify-content` distributes
  const { node } = await render(
    '<style>body{margin:0} .g{display:grid;width:200px;height:200px;' +
      'grid-template-columns:repeat(auto-fit,25px);' +
      'grid-template-rows:repeat(auto-fit,25px);' +
      'justify-content:space-evenly;align-content:space-evenly}' +
      '.g>div{width:25px;height:25px}</style>' +
      '<div class="g"><div id="a" style="grid-area:2/3"></div>' +
      '<div id="b" style="grid-area:3/4"></div></div>' +
      // a collapsed track's gaps collapse with it
      '<div style="display:grid;width:500px;gap:100px;' +
      'grid-template-columns:repeat(auto-fit,200px);justify-content:center">' +
      '<div id="c"></div></div>',
  );
  const el = view(node);
  const at = (id: string) => [boxOf(el, id).x, boxOf(el, id).y];
  assert.deepStrictEqual(at('a'), [50, 50], 'two tracks, spaced evenly');
  assert.deepStrictEqual(at('b'), [125, 125]);
  assert.strictEqual(boxOf(el, 'c').x, 150, 'one track centred, no gap');
});

test('a percentage track of a grid sized by its content is of no width, and sized as auto', async () => {
  // CSS Grid 1, 7.2.1: a grid's narrowest is found with no width known,
  // and a percentage track of it is `auto` there. Of the probe's nothing,
  // `grid-template-columns: 25%` made a `min-content` grid as narrow as
  // nothing (WPT's css-grid/layout-algorithm/
  // grid-percentage-of-indefinite-track-size-001 and -auto-track-size-001,
  // grid-container-percentage-001)
  const { node } = await render(
    '<style>body{margin:0;font:10px/1 monospace}</style>' +
      '<div id="g" style="display:grid;width:min-content;' +
      'grid-template-columns:25%"><div id="i">XXX<br>XXX</div></div>' +
      '<div id="m" style="display:grid;width:min-content;' +
      'grid-template-columns:minmax(min-content,25%)"><div>XXX</div></div>',
  );
  const el = view(node);
  const g = boxOf(el, 'g');
  assert.ok(g.width > 0, `as wide as its content: ${g.width}`);
  // its content's narrowest, as a `min-content` maximum makes it
  assert.strictEqual(g.width, boxOf(el, 'm').width);
});

test('gaps may be percentages, and a grid is as wide as its tracks', async () => {
  // A percentage gap was dropped whole: it is of the content box's size
  // along it, and where that is not known, of the size the tracks come to
  // without it (CSS Box Alignment 3, 8.3)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid;width:200px;height:200px;gap:10%;' +
      'grid-template:90px 90px/90px 90px">' +
      '<div></div><div id="a"></div><div id="b"></div></div>' +
      '<div style="display:flex;width:200px;column-gap:25%">' +
      '<div style="width:20px"></div><div id="c" style="width:20px"></div>' +
      '</div>' +
      // a grid's own size is its tracks', not where an item past its
      // column ends
      '<div style="float:left"><div id="d" style="display:grid;' +
      'grid-template-columns:50px"><div style="width:200px"></div></div>' +
      '</div>' +
      // and an item whose width is its content's widest counts it so
      '<div style="float:left"><div id="e" style="display:grid;' +
      'grid-template-columns:min-content"><div style="width:max-content">' +
      '<span style="display:inline-block;width:60px"></span> ' +
      '<span style="display:inline-block;width:60px"></span></div></div>' +
      '</div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').x, 110, 'a column gap of 10% of 200');
  assert.strictEqual(boxOf(el, 'b').y, 110, 'a row gap of 10% of 200');
  assert.strictEqual(boxOf(el, 'c').x, 70);
  assert.strictEqual(boxOf(el, 'd').width, 50);
  assert.ok(boxOf(el, 'e').width >= 120, `${boxOf(el, 'e').width}`);
});

test("a grid item's intrinsic minimum wins over a smaller maximum", async () => {
  // Stretched across its area within its limits, the minimum the strongest
  // of them (CSS Sizing 3, 3.1): the grid's layout made it as wide as its
  // content, and laying it out at that width cut it to the maximum again
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid;grid-template-columns:300px">' +
      '<div id="a" style="height:6px;min-width:max-content;max-width:20px;' +
      'padding-left:22px"><div style="width:119px;height:6px"></div>' +
      '</div></div>',
  );
  assert.strictEqual(boxOf(view(node), 'a').width, 141);
});

/** Each element's box with an id, `[x, y, width, height]` from the
 *  document's corner — what a page of subgrids is compared by. */
async function boxesOf(source: string, width = 800) {
  const { node } = await render(
    '<style>body{margin:0}i{display:block}</style>' + source,
    width,
  );
  const el = view(node);
  return (id: string) => {
    const b = boxOf(el, id);
    return [b.x, b.y, b.width, b.height].map((v) => Math.round(v * 100) / 100);
  };
}

test("a subgrid's items size its parent's rows, so the parts of a row of cards line up", async () => {
  // CSS Grid 2, 9: an item with `grid-template-rows: subgrid` lays its
  // items out on the rows of the grid it spans, which they size with
  // everything else in them, its margin, border and padding taken as more
  // margin for the items at its edges. Primer's pricing cards are each a
  // subgrid down the rows a grid names with its areas, its `@supports not`
  // fallback beside it; each card sized its own rows, and the "Get
  // started" buttons of github.com/features/ai/github-app were at four
  // heights. The numbers are Chrome's, Firefox's and Safari's alike.
  const box = await boxesOf(
    '<div id="a" style="display:grid;grid-template-columns:repeat(3,200px);' +
      'grid-template-rows:auto auto auto">' +
      '<div id="a1" style="grid-row:span 3;display:grid;' +
      'grid-template-rows:subgrid;padding:20px 0 30px;border-top:5px solid">' +
      '<i id="a1h" style="height:30px"></i><i id="a1d" style="height:10px">' +
      '</i><i id="a1b" style="height:40px"></i></div>' +
      '<div style="grid-row:span 3;display:grid;grid-template-rows:subgrid">' +
      '<i style="height:60px"></i><i style="height:50px"></i>' +
      '<i style="height:20px"></i></div>' +
      '<div id="a3" style="grid-row:span 3;display:grid;' +
      'grid-template-rows:subgrid;margin-top:7px">' +
      '<i id="a3h" style="height:10px"></i><i id="a3d" style="height:10px">' +
      '</i><i id="a3b" style="height:10px"></i></div></div>' +
      '<style>' +
      '.b{display:grid;grid-template-areas:"labels" "lead" "header" "desc" ' +
      '"price" "actions" "list" "foot";' +
      'grid-template-columns:repeat(3,minmax(0,1fr));width:600px}' +
      '.bi{grid-template-areas:"labels" "lead" "header" "desc" "price" ' +
      '"actions" "list" "foot";display:grid;grid-row:header/foot;' +
      'grid-template-rows:subgrid;padding-block:40px}' +
      '@supports not (grid-template-rows:subgrid){' +
      '.bi{grid-template-rows:auto}}' +
      '.h{grid-area:header}.d{grid-area:desc}.p{grid-area:price}' +
      '.a{grid-row:actions}.l{grid-area:list}.f{grid-area:foot}</style>' +
      '<div class="b" id="b">' +
      '<div class="bi" id="b1"><i class="h" id="b1h" style="height:20px">' +
      '</i><i class="d" style="height:40px"></i>' +
      '<i class="p" style="height:20px"></i>' +
      '<i class="a" id="b1a" style="height:30px"></i>' +
      '<i class="l" style="height:60px"></i>' +
      '<i class="f" id="b1f" style="height:15px"></i></div>' +
      '<div class="bi"><i class="h" style="height:20px"></i>' +
      '<i class="d" style="height:20px"></i>' +
      '<i class="p" style="height:20px"></i>' +
      '<i class="a" id="b2a" style="height:30px"></i>' +
      '<i class="l" style="height:100px"></i></div>' +
      '<div class="bi"><i class="h" style="height:40px"></i>' +
      '<i class="d" style="height:60px"></i>' +
      '<i class="p" style="height:20px"></i>' +
      '<i class="a" id="b3a" style="height:30px"></i>' +
      '<i class="l" style="height:30px"></i></div></div>',
  );
  // the rows are 60, 50 and 70: the first card's padding and border are
  // its first item's margin, and the third card's margin is too
  assert.deepStrictEqual(box('a'), [0, 0, 800, 180]);
  assert.deepStrictEqual(box('a1'), [0, 0, 200, 180]);
  assert.deepStrictEqual(box('a1h'), [0, 25, 200, 30]);
  assert.deepStrictEqual(box('a1d'), [0, 60, 200, 10]);
  assert.deepStrictEqual(box('a1b'), [0, 110, 200, 40]);
  assert.deepStrictEqual(box('a3'), [400, 7, 200, 173]);
  assert.deepStrictEqual(box('a3h'), [400, 7, 200, 10]);
  assert.deepStrictEqual(box('a3d'), [400, 60, 200, 10]);
  assert.deepStrictEqual(box('a3b'), [400, 110, 200, 10]);
  // the cards' buttons line up; the last two cards hold nothing in the
  // last row, and their padding stays in it all the same
  assert.deepStrictEqual(box('b'), [0, 180, 600, 345]);
  assert.deepStrictEqual(box('b1'), [0, 180, 200, 345]);
  assert.deepStrictEqual(box('b1h'), [0, 220, 200, 20]);
  assert.deepStrictEqual(box('b1a'), [0, 340, 200, 30]);
  assert.deepStrictEqual(box('b2a'), [200, 340, 200, 30]);
  assert.deepStrictEqual(box('b3a'), [400, 340, 200, 30]);
  assert.deepStrictEqual(box('b1f'), [0, 470, 200, 15]);
});

test("a subgrid's lines take its parent's names, and its gaps are its own", async () => {
  // CSS Grid 2, 9: a subgrid's lines have the names its parent's have, and
  // its parent's areas over them, an area it only partly covers ending or
  // starting at its edge; the names it lists after `subgrid` too; and an
  // item placed past its last line is pulled back into its last track. A
  // gap of its own moves the items either side of one by half what it is
  // more than its parent's; `normal` is its parent's.
  const box = await boxesOf(
    '<div id="c" style="display:grid;grid-template-columns:repeat(2,200px);' +
      'row-gap:10px">' +
      '<div style="grid-row:span 3;display:grid;grid-template-rows:subgrid;' +
      'row-gap:30px"><i style="height:20px"></i>' +
      '<i id="c1y" style="height:20px"></i>' +
      '<i id="c1z" style="height:20px"></i></div>' +
      '<div style="grid-row:span 3;display:grid;grid-template-rows:subgrid">' +
      '<i style="height:20px"></i><i id="c2y" style="height:20px"></i>' +
      '<i id="c2z" style="height:20px"></i></div></div>' +
      '<div id="e" style="display:grid;grid-template-columns:' +
      '[p] 100px [q] 100px [r] 100px [s] 100px">' +
      '<div style="grid-column:q/s;display:grid;' +
      'grid-template-columns:subgrid [x] [y] [z]">' +
      '<i id="e1a" style="grid-column:y;height:10px"></i>' +
      '<i id="e1b" style="grid-column:r/s;height:10px"></i>' +
      '<i id="e1c" style="grid-column:2/span 3;height:10px"></i>' +
      '<i id="e1d" style="grid-column:5;height:10px"></i></div></div>' +
      '<div style="display:grid;grid-template-columns:repeat(4,100px);' +
      "grid-template-areas:'a a b b'\">" +
      '<div style="grid-column:2/4;display:grid;' +
      'grid-template-columns:subgrid">' +
      '<i id="pa" style="grid-column:a;height:10px"></i>' +
      '<i id="pb" style="grid-column:b;height:10px"></i></div></div>' +
      '<div style="display:grid;grid-template-columns:repeat(4,100px)">' +
      '<div style="grid-column:span 2;display:grid;grid-template-columns:' +
      'subgrid [a] repeat(auto-fill,[b]) [c]">' +
      '<i id="qa" style="grid-column:b;height:10px"></i></div>' +
      '<div style="grid-column:span 2;display:grid;' +
      'grid-template-columns:subgrid repeat(2,[x] [y])">' +
      '<i id="qb" style="grid-column:y;height:10px"></i></div></div>' +
      // its own areas name its lines too, past its last
      '<div style="display:grid;grid-template-rows:auto auto auto;' +
      'grid-template-columns:200px">' +
      '<div id="n" style="grid-row:1/3;display:grid;' +
      "grid-template-rows:subgrid;grid-template-areas:'x' 'y' 'z'\">" +
      '<i id="nz" style="grid-area:z;height:10px"></i>' +
      '<i id="nx" style="grid-row:x-start/z-end;height:20px;' +
      'align-self:start"></i></div></div>',
  );
  assert.deepStrictEqual(box('c'), [0, 0, 800, 120]);
  assert.deepStrictEqual(box('c1y'), [0, 50, 200, 20], 'a 30px gap');
  assert.deepStrictEqual(box('c1z'), [0, 100, 200, 20]);
  assert.deepStrictEqual(box('c2y'), [200, 40, 200, 20], 'the parent’s');
  assert.deepStrictEqual(box('c2z'), [200, 90, 200, 20]);
  for (const [id, y] of [
    ['e1a', 120],
    ['e1b', 130],
    ['e1c', 140],
    ['e1d', 150],
  ] as const) {
    assert.deepStrictEqual(box(id), [200, y, 100, 10], id);
  }
  assert.deepStrictEqual(box('pa'), [100, 160, 100, 10], 'a partly covered');
  assert.deepStrictEqual(box('pb'), [200, 160, 100, 10]);
  assert.deepStrictEqual(box('qa'), [100, 170, 100, 10], 'auto-fill');
  assert.deepStrictEqual(box('qb'), [300, 170, 100, 10], 'cut at its lines');
  const n = box('n');
  assert.deepStrictEqual(box('nz'), [0, n[1] + 10, 100, 10], 'pulled back');
  assert.deepStrictEqual(box('nx'), [100, n[1], 100, 20], 'placed around it');
});

test('a subgrid is as wide as the columns it takes, whatever least or greatest width it has', async () => {
  // CSS Grid 2, 9 (WPT's subgrid/subgrid-stretch): its box is stretched
  // across its area in the axis it takes from its grid, as it was already
  // with a `width`, and in a vertical subgrid of its grid's columns
  const cell = (id: string, style: string) =>
    '<div style="display:grid;grid:100px/100px;width:200px">' +
    `<div id="${id}" style="display:grid;${style}"></div></div>`;
  const cols = 'grid-template-columns:subgrid;';
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      cell('width', `${cols}width:50px`) +
      cell('most', `${cols}max-width:50px`) +
      cell('least', `${cols}min-width:150px`) +
      cell(
        'vertical',
        'writing-mode:vertical-rl;grid-template-rows:subgrid;max-width:50px',
      ) +
      cell('own', 'max-width:50px'),
  );
  const el = view(node);
  assert.deepStrictEqual(
    ['width', 'most', 'least', 'vertical', 'own'].map((id) => {
      const r = el.elementRect(findById(el.document, id)!)!;
      return r.width;
    }),
    [100, 100, 100, 100, 50],
  );
});

test("a subgrid's items size its parent's columns, and subgrids nest", async () => {
  // A form's rows each a subgrid across a grid of `auto 1fr`: the labels
  // make the first column as wide as the widest of them, the subgrid's
  // padding as more of its first item's margin; a subgrid on both axes; and
  // one in another, its items sizing the outer grid's rows through both
  const box = await boxesOf(
    '<div id="d" style="display:grid;grid-template-columns:auto 1fr;' +
      'width:500px;column-gap:12px">' +
      '<div style="grid-column:1/-1;display:grid;' +
      'grid-template-columns:subgrid;padding-left:10px">' +
      '<i id="d1l" style="width:80px;height:20px"></i>' +
      '<i id="d1i" style="height:20px"></i></div>' +
      '<div style="grid-column:1/-1;display:grid;' +
      'grid-template-columns:subgrid">' +
      '<i id="d2l" style="width:150px;height:20px"></i>' +
      '<i id="d2i" style="height:20px"></i></div></div>' +
      '<div id="h" style="display:grid;grid-template-columns:50px auto 50px;' +
      'grid-template-rows:auto auto">' +
      '<div style="grid-column:2/4;grid-row:1/3;display:grid;' +
      'grid-template:subgrid/subgrid">' +
      '<i id="ha" style="width:120px;height:30px"></i>' +
      '<i id="hb" style="height:10px"></i>' +
      '<i id="hc" style="height:44px"></i></div></div>' +
      '<div id="f" style="display:grid;grid-template-rows:auto auto auto;' +
      'grid-template-columns:300px">' +
      '<div style="grid-row:1/4;display:grid;grid-template-rows:subgrid;' +
      'padding-top:10px"><i id="fa" style="height:15px"></i>' +
      '<div id="f2" style="grid-row:2/4;display:grid;' +
      'grid-template-rows:subgrid;padding-bottom:20px">' +
      '<i id="f2a" style="height:25px"></i>' +
      '<i id="f2b" style="height:35px"></i></div></div></div>' +
      // and none where its parent is no grid: its rows are its own
      '<div><div style="display:grid;grid-template-rows:subgrid">' +
      '<i style="height:10px"></i><i id="g" style="height:10px"></i>' +
      '</div></div>',
  );
  assert.deepStrictEqual(box('d'), [0, 0, 500, 40]);
  assert.deepStrictEqual(box('d1l'), [10, 0, 80, 20]);
  assert.deepStrictEqual(box('d1i'), [162, 0, 338, 20]);
  assert.deepStrictEqual(box('d2l'), [0, 20, 150, 20]);
  assert.deepStrictEqual(box('d2i'), [162, 20, 338, 20]);
  assert.deepStrictEqual(box('h'), [0, 40, 800, 74]);
  assert.deepStrictEqual(box('ha'), [50, 40, 120, 30]);
  assert.deepStrictEqual(box('hb'), [750, 40, 50, 10]);
  assert.deepStrictEqual(box('hc'), [50, 70, 700, 44]);
  assert.deepStrictEqual(box('f'), [0, 114, 800, 105]);
  assert.deepStrictEqual(box('fa'), [0, 124, 300, 15]);
  assert.deepStrictEqual(box('f2'), [0, 139, 300, 80]);
  assert.deepStrictEqual(box('f2a'), [0, 139, 300, 25]);
  assert.deepStrictEqual(box('f2b'), [0, 164, 300, 35]);
  assert.deepStrictEqual(box('g'), [0, 229, 800, 10]);
});

/** Each of `cases` as the one item of a row, as wide as its content, and how
 *  wide each comes. */
async function widths(
  cases: readonly string[],
  room = 3000,
): Promise<number[]> {
  const { node } = await render(
    `<style>body{margin:0;line-height:18px}.room{display:flex;width:${room}px}` +
      '.item{display:flex}</style>' +
      cases
        .map(
          (held, i) =>
            `<div class="room"><div id="c${i}" class="item">${held}</div></div>`,
        )
        .join(''),
    400,
  );
  const el = view(node);
  return cases.map((_, i) => boxOf(el, `c${i}`).width);
}

test("a grid's columns are sized again from its rows, which a ratio makes widths of", async () => {
  // CSS Grid 1, 12.1, step 3: an item stretched down a row 30 tall that its
  // neighbour makes, and every width is Chromium's. `aspect-ratio: 2` there
  // is 60 wide, which the first sizing of the columns cannot know, down a
  // flex box, a grid, or a percentage of the item's height, however deep
  const canvas = (css = '') =>
    `<canvas width="8" height="4" style="display:block;${css}"></canvas>`;
  const ratio = (css = '') => `<div style="aspect-ratio:2;${css}"></div>`;
  const row = (held: string, ...css: string[]) =>
    `<div style="display:flex;${css.join(';')}">${held}</div>`;
  const inner = (held: string) => `<div style="display:grid">${held}</div>`;
  const wide = '<i style="display:block;width:100px"></i>';
  const expected: [string, number][] = [
    [ratio(), 65],
    // what stretches it hands the height on
    [row(ratio()), 65],
    [row(canvas()), 65],
    [row(ratio('height:100%')), 65],
    [row(row(ratio())), 65],
    [row(inner(ratio())), 65],
    [inner(row(ratio())), 65],
    [inner(ratio()), 65],
    [inner(inner(ratio())), 65],
    [`<div>${ratio('height:100%')}</div>`, 65],
    [`<div>${canvas('height:100%')}</div>`, 65],
    [`<div>${canvas('min-height:100%')}</div>`, 65],
    // less what is around it, within what limits it
    [row(ratio('margin:2px 0')), 57],
    [row(ratio(), 'padding:3px 0'), 53],
    [row(ratio('max-height:10px')), 25],
    [ratio('max-height:10px'), 25],
    [ratio('margin:3px 0'), 53],
    [ratio('max-width:10px'), 15],
    [ratio('min-width:90px'), 95],
    // the ratio of its padding box or its border box as the box says
    [ratio('padding:1px'), 63],
    [ratio('padding:1px;box-sizing:border-box'), 65],
    [
      '<div style="aspect-ratio:auto 2;padding:1px;box-sizing:border-box"></div>',
      63,
    ],
    // its content's sizes are what the ratio makes of that height
    [ratio('width:max-content'), 65],
    [ratio('width:min-content'), 65],
    [ratio('width:fit-content'), 65],
    [ratio('width:7px'), 12],
    // no wider for it than its content, or narrower, scrolling or not
    [`<div style="aspect-ratio:2">${wide}</div>`, 105],
    [`<div style="aspect-ratio:2;overflow:hidden">${wide}</div>`, 105],
    // and no height reaches what does not stretch
    [canvas(), 13],
    [canvas('align-self:stretch'), 65],
    [inner(canvas()), 13],
    [inner(canvas('align-self:stretch')), 65],
    [ratio('margin:auto 0'), 5],
    [row(ratio(), 'align-items:flex-start'), 5],
    [row(ratio(), 'flex-wrap:wrap'), 5],
    [row(ratio(), 'flex-direction:column'), 5],
    [`<div>${ratio()}</div>`, 5],
    ['<div><div style="height:100%"></div></div>', 5],
  ];
  const beside = '<div style="height:30px;width:5px"></div>';
  const got = await widths(
    expected.map(
      ([item]) =>
        `<div style="display:grid;grid-template-columns:auto auto">${item}${beside}</div>`,
    ),
  );
  expected.forEach(([item, width], i) => {
    assert.ok(
      Math.abs(got[i] - width) < 0.05,
      `${item}: ${got[i]}, not ${width}`,
    );
  });
});

test("a grid item's own percentage height is auto when the rows are sized again", async () => {
  // CSS Grid 1, 12.1, step 4: the rows are sized again once the columns are
  // sized from them, a percentage of an item's area as cyclic as it was the
  // first time. A canvas `height: 200%` in an `auto` row took it of the rows
  // the first sizing found, made its row twice as tall, and was twice that
  // itself (WPT's grid-item-percentage-quirk-001)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="g" style="display:inline-grid;line-height:0">' +
      '<canvas id="c" width="10" height="10" style="height:200%"></canvas>' +
      '</div>',
  );
  const c = boxOf(view(node), 'c');
  const g = boxOf(view(node), 'g');
  assert.deepStrictEqual(
    [c.width, c.height, g.width, g.height],
    [20, 20, 20, 10],
  );
});

test("a grid item not stretched across is as wide as its content at the height its row gives it, a ratio's in it", async () => {
  // A box a ratio in it makes wide at the height its area gives it: the
  // columns were sized again for that, and the item itself was as wide as
  // its content measured with no height, which was nothing. So
  // `justify-self: center` in a column the child made 100 wide drew no box
  // at all (WPT's grid-aspect-ratio-041), and in a wider column it sat in
  // the middle of it as a line.
  const item = (id: string, justify: string) =>
    `<div id="${id}" style="height:100%;justify-self:${justify}">` +
    '<div style="height:100%;aspect-ratio:1"></div></div>';
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      `<div style="display:grid;width:0;height:100px">${item('c', 'center')}</div>` +
      `<div style="display:grid;width:0;height:100px">${item('s', 'start')}</div>` +
      '<div style="display:grid;width:300px;height:100px;' +
      `grid-template-columns:200px">${item('w', 'center')}</div>`,
  );
  const el = view(node);
  const at = (id: string) => {
    const box = boxOf(el, id);
    return [box.x, box.width, box.height];
  };
  assert.deepStrictEqual(at('c'), [0, 100, 100], 'its column as wide as it');
  assert.deepStrictEqual(at('s'), [0, 100, 100]);
  assert.deepStrictEqual(at('w'), [50, 100, 100], 'centred in a wider one');
});

test('a row of a height a grid has is as tall as what a ratio is stretched down', async () => {
  // every width is Chromium's
  const ratio = '<div style="aspect-ratio:2"></div>';
  const got = await widths([
    `<div style="display:grid;grid-template-rows:40px">${ratio}</div>`,
    `<div style="display:grid;height:40px">${ratio}</div>`,
    `<div style="display:grid;min-height:40px">${ratio}</div>`,
    '<div style="display:grid;grid-template-rows:auto 20px">' +
      '<div style="aspect-ratio:2;grid-row:1/3"></div></div>',
    '<div style="display:grid"><div style="aspect-ratio:2;grid-area:1/1"></div>' +
      '<div style="height:30px;grid-area:1/1"></div></div>',
    // a percentage of its padding is of nothing for what it gives, and of the
    // column for the height the rows take from it: 20 at first, 18 of it wide
    // and 9 tall, and 18 again
    '<div style="display:grid"><div style="padding:0 5%;aspect-ratio:2;overflow:hidden">' +
      '<i style="display:block;width:20px"></i></div></div>',
    // which it shows, where it is no narrower than what it holds
    '<div style="display:grid"><div style="padding:0 5%;aspect-ratio:2">' +
      '<i style="display:block;width:20px"></i></div></div>',
  ]);
  assert.deepStrictEqual(got, [80, 80, 80, 40, 60, 18, 20]);
});

test("a replaced grid item's least or greatest height of the content's is its own height, and its ratio a width of that", async () => {
  // a canvas `height: 0; min-height: max-content` is as tall as its own
  // pixels, and `width: max-content` as wide as its ratio makes that: its
  // height was clamped with no content to clamp it to, and it gave its
  // column no width (WPT's css-sizing/
  // keyword-sizes-for-intrinsic-contributions-002)
  const grid = (id: string, style: string) =>
    `<div id="${id}" style="display:grid;width:max-content">` +
    '<canvas width="50" height="50" style="display:block;width:max-content;' +
    `${style}"></canvas></div>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      grid('least', 'height:0;min-height:max-content') +
      grid('most', 'height:100px;max-height:max-content'),
  );
  const el = view(node);
  const size = (id: string) => {
    const box = boxOf(el, id);
    return [box.width, box.height];
  };
  assert.deepStrictEqual(size('least'), [50, 50]);
  assert.deepStrictEqual(size('most'), [50, 50]);
});

test("a grid's rows are sized again after its columns, and it stays as tall as they first came", async () => {
  // Chromium's, in which the second rows move the items and not the grid: the
  // free space goes equally between two `auto` columns, and the row the first
  // sizing made is what the second sizing's columns are found from
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="g" style="display:grid;grid-template-columns:auto auto;width:500px">' +
      '<div id="a" style="aspect-ratio:2"></div>' +
      '<div id="b" style="height:30px;width:5px"></div></div>' +
      '<div id="h" style="display:grid;grid-template-columns:auto auto;width:300px">' +
      '<div id="f" style="display:flex"><canvas id="c" width="8" height="4" style="display:block"></canvas></div>' +
      '<div id="d" style="height:30px;width:5px"></div></div>',
    600,
  );
  const el = view(node);
  const box = (id: string) => {
    const { x, width, height } = boxOf(el, id);
    return [x, width, height];
  };
  assert.deepStrictEqual(box('g'), [0, 500, 123.75]);
  assert.deepStrictEqual(box('a'), [0, 371.25, 185.625]);
  assert.deepStrictEqual(box('b'), [371.25, 5, 30]);
  assert.deepStrictEqual(box('h'), [0, 300, 30]);
  assert.deepStrictEqual(box('f'), [0, 177.5, 30]);
  assert.deepStrictEqual(box('c'), [0, 60, 30]);
  assert.deepStrictEqual(box('d'), [177.5, 5, 30]);
});

test('a ratio stretched down a row fills it only where nothing stretches it across', async () => {
  // `normal` cannot stretch it both ways, and leaves it as a block is; every
  // size is Chromium's
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid;grid-template-rows:40px;width:500px">' +
      '<div id="a" style="aspect-ratio:2"></div>' +
      '<div id="b" style="aspect-ratio:2;justify-self:start;grid-area:1/1"></div>' +
      '<div id="c" style="aspect-ratio:2;justify-self:stretch;grid-area:1/1"></div>' +
      '<div id="d" style="aspect-ratio:2;align-self:stretch;grid-area:1/1"></div>' +
      '<div id="e" style="aspect-ratio:2;width:max-content;grid-area:1/1"></div></div>',
    600,
  );
  const el = view(node);
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(size('a'), [500, 250]);
  assert.deepStrictEqual(size('b'), [80, 40]);
  assert.deepStrictEqual(size('c'), [500, 250]);
  assert.deepStrictEqual(size('d'), [80, 40]);
  assert.deepStrictEqual(size('e'), [80, 40]);
});

test("a subgrid's item is measured for its parent's columns at the height its subgrid's own rows give it", async () => {
  // CSS Grid 2, 9, and Grid 1, 12.1, steps 3 and 4: a subgrid of the
  // columns sizes its own rows as it is laid out, after its parent sized
  // the columns with no height for its items; the parent sizes them again
  // with what those rows came to. A vertical item in a 25px row of four
  // `1fr` rows wraps to four lines, and its column is 100 wide, where it
  // was one line's 25 (WPT's subgrid/standalone-axis-size-010 to -013),
  // its rows its subgrid's own at any depth, or its subgrid's parent's
  const { node } = await render(
    '<style>body{margin:0}.g{display:grid;width:min-content;' +
      'font:25px/1 monospace}.s{display:grid;grid-template-columns:subgrid}' +
      '.v{writing-mode:vertical-lr}</style>' +
      '<div id="a" class="g"><div class="s" style="height:100px;' +
      'grid-template-rows:repeat(4,1fr)"><div class="v">X X X X</div>' +
      '</div></div>' +
      '<div id="b" class="g"><div class="s" style="grid-template-rows:100px">' +
      '<div class="s" style="grid-template-rows:repeat(4,1fr)">' +
      '<div class="v">X X X X</div></div></div></div>' +
      '<div id="c" class="g"><div class="s" style="height:100px;' +
      'grid-template-rows:repeat(4,1fr)"><div class="s" ' +
      'style="grid-template-rows:subgrid"><div class="v">X X X X</div>' +
      '</div></div></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').width, 100, 'four lines of a 25px row');
  assert.strictEqual(boxOf(el, 'b').width, 100, 'a subgrid in a subgrid');
  assert.strictEqual(boxOf(el, 'c').width, 100, 'rows from its parent');
});

test("a subgrid's last line is its far content edge, though its edge is wider than its last track", async () => {
  // CSS Grid 2, 9: a subgrid's tracks are its parent's less its margin,
  // border and padding at its edges, the last ending at its far content
  // edge. One the edge is wider than kept the parent's track's start and
  // came to nothing there, so the subgrid's last line was past its content
  // edge by what the edge is wider (WPT's subgrid/abs-pos-002)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid;grid:auto/repeat(10,30px)">' +
      '<div style="position:relative;display:grid;grid:auto/subgrid;' +
      'grid-column:2/span 8;padding-right:33px;border-right:3px solid">' +
      '<div id="i" style="position:absolute;inset:0;' +
      'grid-column:3/-1"></div></div></div>',
  );
  const i = boxOf(view(node), 'i');
  assert.deepStrictEqual([i.x, i.x + i.width], [90, 234]);
});

test("a subgrid's last track starts past half a gap wider than it, as its others do", async () => {
  // CSS Grid 2, 9 (WPT's subgrid/grid-gap-012): a gap of 250px takes 125px
  // of each track beside it, more than there is, and the last track started
  // at the subgrid's end, where the second starts as far past its own line
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid;grid-template-columns:repeat(3,100px)">' +
      '<div style="display:grid;grid:auto/subgrid;grid-column:span 3;' +
      'gap:250px"><i style="display:block;grid-column:1"></i>' +
      '<div id="b" style="width:9px;height:9px;grid-column:2"></div>' +
      '<div id="c" style="width:9px;height:9px;grid-column:3"></div>' +
      '</div></div>',
  );
  const el = view(node);
  assert.deepStrictEqual([boxOf(el, 'b').x, boxOf(el, 'c').x], [225, 325]);
});

test("an area of several of a subgrid's tracks ends where the last of them does, though its gap is wider", async () => {
  // WPT's subgrid-own-column-gap-does-not-inflate-intrinsic-width, and
  // Chromium's and WebKit's rectangles: the last track starts past half the
  // gap, and an item across all of them ran out of the subgrid to there
  const { node } = await render(
    '<style>body{margin:0}i{display:block;height:9px}</style>' +
      '<div style="display:grid;grid-template-columns:repeat(4,100px)">' +
      '<div style="display:grid;grid:auto/subgrid;grid-column:1/-1;' +
      'gap:250px"><i id="a" style="grid-column:1/-1"></i>' +
      '<i id="b" style="grid-column:2/4"></i>' +
      '<i id="c" style="grid-column:4"></i></div></div>',
  );
  const el = view(node);
  const across = ['a', 'b', 'c'].map((id) => {
    const { x, width } = boxOf(el, id);
    return [x, width];
  });
  assert.deepStrictEqual(across, [
    [0, 400],
    [225, 0],
    [425, 0],
  ]);
});

test("a subgrid's edges are its edge tracks' whatever is in them, and no part of its gap", async () => {
  // CSS Grid 2, 9; every place is Chromium's
  const { node } = await render(
    '<style>body{margin:0}.g{display:inline-grid;vertical-align:top;' +
      'justify-content:start;align-content:start}.s{display:grid;grid-row:span 3;' +
      'padding:40px 0 5px 7px}b{display:block;width:20px;height:20px}</style>' +
      // nothing in its first row or its last
      '<div class="g" id="a" style="grid-template-rows:repeat(3,auto)">' +
      '<div class="s" style="grid-template-rows:subgrid;row-gap:4px">' +
      '<b id="a1" style="grid-row:2"></b></div></div>' +
      // one item across all three
      '<div class="g" id="b" style="grid-template-rows:repeat(3,auto);row-gap:10px">' +
      '<div class="s" style="grid-template-rows:subgrid;row-gap:0">' +
      '<b id="b1" style="grid-row:1/span 3"></b></div></div>' +
      // nothing at all, and nothing in one of its columns
      '<div class="g" id="c" style="grid-template:repeat(3,auto)/auto auto">' +
      '<div class="s" id="c1" style="grid-template:subgrid/subgrid;' +
      'grid-column:span 2"></div></div>' +
      '<div class="g" id="d" style="grid-template-columns:auto auto;column-gap:30px">' +
      '<div style="display:grid;grid-template-columns:subgrid;grid-column:span 2;' +
      'column-gap:0;padding:0 5px 0 20px"><b id="d1" style="grid-column:2"></b>' +
      '</div></div>' +
      // and one in a subgrid
      '<div class="g" id="e" style="grid-template-rows:repeat(3,auto)">' +
      '<div class="s" style="grid-template-rows:subgrid;row-gap:6px"><div ' +
      'style="display:grid;grid-template-rows:subgrid;grid-row:2/span 2;' +
      'padding:11px 0 3px"><b id="e1" style="grid-row:2"></b></div></div></div>',
    600,
  );
  const el = view(node);
  const left = (id: string) => boxOf(el, id).x;
  assert.deepStrictEqual(
    ['a', 'b', 'c', 'd', 'e'].map((id) => boxOf(el, id).height),
    [69, 65, 45, 20, 85],
  );
  assert.deepStrictEqual(
    ['a1', 'b1', 'd1', 'e1'].map((id) => boxOf(el, id).y),
    [42, 40, 0, 57],
  );
  assert.deepStrictEqual(
    [boxOf(el, 'c').width, boxOf(el, 'd').width, left('d1') - left('d')],
    [7, 60, 35],
  );
});

test('what an item gives a column at the least is no less than its edges', async () => {
  // and `fit-content` is its content's narrowest, no `auto` (WPT's
  // grid-item-min-contribution-fit-content-001); every width is
  // Chromium's, of a grid in a room 10 wide
  const got = await widths(
    [
      '<div style="padding:0 8px;overflow:hidden"></div>',
      '<div style="border:1px solid;overflow:hidden"></div>',
      '<div style="width:fit-content;overflow:hidden"><i style="display:block;width:32px;height:4px"></i></div>',
      '<div style="width:fit-content;min-width:0;display:flex"><i style="width:17px;height:4px"></i></div>',
    ].map((item) => `<div style="display:grid">${item}</div>`),
    10,
  );
  assert.deepStrictEqual(got, [16, 2, 32, 17]);
});

test('an image that arrives takes the height of its row', async () => {
  // what a height reaches is kept, and an image has no ratio until it is in
  const { el } = await renderWithBytes(
    '<style>body{margin:0}</style>' +
      '<div id="g" style="display:inline-grid;grid-template-columns:auto auto">' +
      '<div style="display:flex"><img id="i" src="r.png"></div>' +
      '<div style="height:30px;width:5px"></div></div>',
    { 'r.png': RED_PNG },
  );
  await waitFor(() => assert.strictEqual(boxOf(el, 'i').width, 30));
  assert.strictEqual(boxOf(el, 'g').width, 35);
});

test('a height that moves nothing costs a grid no layout', async () => {
  // Asking what a ratio makes of a row is arithmetic, and comes to the column
  // it was laid out in: an item a second sizing leaves where it is lays out no
  // more than one of a height of its own, at first or across a window's edge,
  // and a layout that stops asks nothing of the rows it did not lay out
  const layouts = async (item: string): Promise<[number, number]> => {
    const start = boxLayoutsMade();
    const { resize } = await renderScrolled(
      '<style>body{margin:0}</style>' +
        '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px">' +
        item.repeat(60) +
        '</div>',
      300,
      600,
    );
    const first = boxLayoutsMade() - start;
    const at = boxLayoutsMade();
    for (const width of [590, 580]) await resize(300, width);
    const drag = boxLayoutsMade() - at;
    await cleanup();
    return [first, drag];
  };
  const [first, drag] = await layouts('<div style="aspect-ratio:4/3">a</div>');
  const [plainFirst, plainDrag] = await layouts(
    '<div style="height:144px">a</div>',
  );
  assert.ok(first <= plainFirst, `${first} boxes laid out, and ${plainFirst}`);
  assert.ok(drag <= plainDrag, `${drag} boxes laid out, and ${plainDrag}`);
});

test('a flex box stretched as tall as it came is not laid out again for it', async () => {
  // an item of it its ratio sizes, stretched to where it is already: an image
  // in a row beside its label costs what a box of its size does
  const layouts = async (item: string): Promise<number> => {
    const start = boxLayoutsMade();
    await render(
      '<style>body{margin:0}</style>' +
        `<div style="display:grid;grid-template-columns:auto 1fr"><div style="display:flex">${item}<span>a</span></div><div>b</div></div>`.repeat(
          40,
        ),
      400,
    );
    const made = boxLayoutsMade() - start;
    await cleanup();
    return made;
  };
  const drawn = await layouts(
    '<canvas width="32" height="32" style="display:block"></canvas>',
  );
  const plain = await layouts(
    '<canvas width="32" height="32" style="display:block;height:32px;width:32px"></canvas>',
  );
  assert.ok(drawn <= plain, `${drawn} boxes laid out, and ${plain}`);
});

test('an item whose lines run down the rows sizes them from its narrowest and its widest, and wraps to the row it gets', async () => {
  // css-grid/grid-definition/grid-template-rows-fit-content-001: the row
  // took the item's height at the room down the page for its narrowest as
  // well as its widest, and the item stayed on one line where the row it
  // sized was shorter; Chrome, Firefox and Safari wrap it to the row, as
  // they do in a row of a fixed height
  const item = (rows: string) =>
    `<div style="display:grid;width:40px;height:100px;align-content:start;` +
    `justify-content:start;grid-template-rows:${rows}"><div id="i" ` +
    `style="writing-mode:vertical-lr;font:10px/1 monospace">XXXX XXXX</div></div>`;
  const size = async (rows: string) => {
    const { node } = await render(item(rows), 300);
    const box = boxOf(view(node), 'i');
    const out = { width: box.width, height: box.height };
    await cleanup();
    return out;
  };
  const fixed = await size('40px');
  const fit = await size('fit-content(40px)');
  const roomy = await size('fit-content(200px)');
  assert.strictEqual(fit.height, 40, 'the row is the fit-content limit');
  assert.deepStrictEqual(
    fit,
    fixed,
    'and the item wraps to it as in a row of 40px',
  );
  assert.ok(
    fit.width > roomy.width,
    `on more lines: ${fit.width}, ${roomy.width}`,
  );
  const narrow = await size('min-content');
  assert.ok(
    narrow.height < roomy.height,
    'its narrowest is less than its widest',
  );
});

test("an orthogonal grid item aligned to its area's start wraps its lines in the area's height", async () => {
  // CSS Writing Modes 4, 7.3: its inline size is down the rows, and one
  // not stretched fits its content to the area's height, as a stretched
  // one fills it. Laid out with no limit, it was one line as tall as all
  // its text (WPT's css-grid/grid-item-sizing-orthogonal-flows-001,
  // grid-item-positioning- and grid-spanning-items-orthogonal-flows-001)
  const grid = (id: string, align: string) =>
    '<div style="display:grid;font:10px/1 monospace;width:300px;' +
    'height:80px;grid-template-columns:minmax(min-content,max-content);' +
    `grid-template-rows:minmax(min-content,max-content);${align}">` +
    `<div id="${id}" style="writing-mode:vertical-rl">` +
    'X X X X X X X X X X X X X X X</div></div>';
  const { node } = await render(
    grid('stretched', '') + grid('start', 'align-items:start'),
  );
  const el = view(node);
  const stretched = boxOf(el, 'stretched');
  const start = boxOf(el, 'start');
  assert.strictEqual(stretched.height, 80);
  assert.deepStrictEqual(
    [start.width, start.height],
    [stretched.width, stretched.height],
  );
});

test('a dozen grids around an item whose lines run down the rows lay it out about as often as one that does not', async () => {
  const nest = (core: string) =>
    '<div style="display:grid">'.repeat(12) + core + '</div>'.repeat(12);
  const layouts = async (held: string): Promise<number> => {
    const start = boxLayoutsMade();
    await render(
      `<style>body{margin:0}</style><div style="float:left">${held}</div>`,
      400,
    );
    const made = boxLayoutsMade() - start;
    await cleanup();
    return made;
  };
  const turned = await layouts(
    nest('<div style="writing-mode:vertical-lr">XX XX XX</div>'),
  );
  const plain = await layouts(nest('<div>XX XX XX</div>'));
  assert.ok(turned <= plain * 1.5, `${turned} boxes laid out, and ${plain}`);
});

test('what a height reaches through grids is laid out a few times a level, and not twice a level', async () => {
  // Each grid sizes its columns twice, and asks each item at both ends: left
  // to multiply, a ratio twelve grids deep took 77,722 layouts. An item that
  // comes to the same at both ends needs no asking, a height a layout has seen
  // is kept, and a grid as tall as it was is not laid out to see what moves
  const nest = (around: string, core: string, levels: number) =>
    around.repeat(levels) + core + '</div>'.repeat(levels);
  const layouts = async (held: string): Promise<number> => {
    const start = boxLayoutsMade();
    await render(
      `<style>body{margin:0}</style><div style="float:left">${held}</div>`,
      400,
    );
    const made = boxLayoutsMade() - start;
    await cleanup();
    return made;
  };
  const ratio =
    '<div style="aspect-ratio:2"><i style="display:block;width:10px"></i></div>';
  const plain = '<div><i style="display:block;width:10px"></i></div>';
  const deep = await layouts(nest('<div style="display:grid">', ratio, 12));
  const flat = await layouts(nest('<div style="display:grid">', plain, 12));
  assert.ok(deep <= flat * 3, `${deep} boxes laid out, and ${flat}`);
  // and the same down flex boxes between them, and in one another
  const mixed = await layouts(
    nest('<div style="display:flex"><div style="display:grid">', ratio, 8) +
      '</div>'.repeat(8),
  );
  assert.ok(mixed <= flat * 3, `${mixed} boxes laid out, and ${flat}`);
  const rows = await layouts(
    `<div style="display:grid">${nest('<div style="display:flex">', ratio, 12)}</div>`,
  );
  const plainRows = await layouts(
    `<div style="display:grid">${nest('<div style="display:flex">', plain, 12)}</div>`,
  );
  assert.ok(rows <= plainRows * 2, `${rows} boxes laid out, and ${plainRows}`);
});

test('a height a layout has reached moves what no column does', async () => {
  // every size is Chromium's, of a column that comes to what it came to, so
  // that only the rows say what these items come to
  const ratio = 'aspect-ratio:2';
  const beside = '<div style="height:30px;width:5px"></div>';
  const { node } = await render(
    '<style>body{margin:0;line-height:18px}</style>' +
      // what is stretched down the second rows
      '<div style="display:grid;grid-template-columns:auto auto;width:500px">' +
      `<div style="${ratio}"></div><div id="a" style="width:5px">` +
      '<div style="height:30px"></div></div></div>' +
      // its own width, in a row another item makes
      '<div style="display:grid;grid-template-columns:200px">' +
      `<div id="b" style="${ratio};justify-self:start;grid-area:1/1"></div>` +
      '<div style="grid-area:1/1;height:30px"></div></div>' +
      // laid out to find what a height makes of it, and so again where it goes
      `<div style="display:grid;grid-template-columns:100px auto"><div id="c">` +
      '<canvas id="d" width="8" height="4" style="display:block;height:100%"></canvas>' +
      `</div>${beside}</div>` +
      // a flex box as tall as it came, which its height makes definite
      '<div style="display:grid;width:88.35px"><div style="display:flex">' +
      '<canvas id="e" width="43" height="40" style="display:block"></canvas>' +
      '<div style="height:58px;width:26px"></div></div></div>' +
      // what a walk of it lends an item goes back, where nothing follows it
      '<div style="display:grid;grid-template-columns:100px 20px">' +
      '<div style="display:flex"><div style="aspect-ratio:2;flex:none;height:30px"></div>' +
      '<div id="k" style="padding:0 5%;aspect-ratio:1"><i id="f" style="display:block;width:4px;height:4px"></i></div>' +
      '</div><div style="height:30px"></div></div>' +
      // a grid laid out to find what a height makes of it, and again
      '<div style="display:grid;grid-template-columns:100px auto">' +
      '<div id="h" style="display:grid"><div style="aspect-ratio:2"></div></div>' +
      `${beside}</div>` +
      // a percentage kept for a layout that knows the row
      '<div style="display:grid;grid-template-columns:100px 100px">' +
      '<div id="i" style="height:100%;aspect-ratio:2;min-width:min-content;width:10px"></div>' +
      '<div style="height:30px"></div></div>' +
      // the flex box in a flex box, each as tall as it came
      '<div style="display:grid;width:88.35px"><div style="display:flex">' +
      '<div id="l" style="display:flex"><canvas id="j" width="43" height="40" style="display:block"></canvas></div>' +
      '<div style="height:58px;width:26px"></div></div></div>' +
      // and what it sizes to see, as a shrunk canvas beside a ratio
      '<div style="display:grid;grid-template-columns:100px 20px">' +
      '<div style="display:flex"><div style="aspect-ratio:1"></div>' +
      '<canvas id="g" width="200" height="10" style="display:block;align-self:flex-start;min-width:0"></canvas>' +
      '</div><div style="height:30px"></div></div>',
    600,
  );
  const el = view(node);
  const near = (id: string, x: number, width: number, height: number) => {
    const box = boxOf(el, id);
    assert.ok(
      Math.abs(box.x - x) < 0.05 &&
        Math.abs(box.width - width) < 0.05 &&
        Math.abs(box.height - height) < 0.05,
      `#${id}: ${box.x}, ${box.width} by ${box.height}`,
    );
  };
  near('a', 371.25, 5, 185.625);
  near('b', 0, 60, 30);
  near('c', 0, 100, 30);
  near('d', 0, 60, 30);
  near('e', 0, 62.34375, 58);
  near('f', 65, 4, 4);
  near('g', 30, 70, 3.5);
  near('h', 0, 100, 50);
  near('i', 0, 60, 30);
  near('j', 0, 62.34375, 58);
  near('l', 0, 62.34375, 58);
  assert.strictEqual(boxOf(el, 'k').padLeft, 5);
});

test('what a grid comes to in a room of each size', async () => {
  // every width is Chromium's
  const ib = (width: number) =>
    `<b style="display:inline-block;width:${width}px;height:4px"></b>`;
  const canvas = (width: number, height: number, css: string) =>
    `<canvas width="${width}" height="${height}" style="display:block;${css}"></canvas>`;
  const grid = (css: string, held: string) =>
    `<div style="display:grid;${css}">${held}</div>`;
  const ratio = (css: string, held = '') =>
    `<div style="aspect-ratio:2;${css}">${held}</div>`;
  const row = (css: string, held: string) =>
    `<div style="display:flex;${css}">${held}</div>`;
  const wide = (width: number) =>
    `<i style="display:block;width:${width}px;height:4px"></i>`;
  const stretchedCanvas = row(
    '',
    canvas(18, 40, 'width:100%') + '<div style="aspect-ratio:3/2"></div>',
  );
  const atWidest: [string, number][] = [
    // at its widest it is no narrower than at its narrowest, where these two
    // boxes wrap, the row is 36 tall and the ratio 72 wide
    [
      grid(
        'grid-template-columns:auto auto',
        `${ratio('')}<div>${ib(24)}${ib(26)}</div>`,
      ),
      98,
    ],
    // and its tracks stretch to its least width, which there has a say
    [grid('min-width:19px', stretchedCanvas), 82.3125],
    [
      grid(
        'min-width:25px;box-sizing:border-box;padding:0 3px',
        stretchedCanvas,
      ),
      88.3125,
    ],
    // a percentage in a margin is of nothing at the second sizing too
    [
      grid(
        '',
        '<div style="aspect-ratio:3/2"></div><div style="margin:0 3%;min-width:11px"></div>',
      ),
      11,
    ],
    // and in padding: 6 of a canvas 6.6 wide in the row
    [grid('', row('', canvas(6, 40, 'padding:0 5%'))), 6],
    // a height of its content's is none to stretch
    [
      grid(
        'grid-template-columns:auto auto',
        `${ratio('height:fit-content')}<div style="height:30px;width:5px"></div>`,
      ),
      5,
    ],
    // a width of its own takes what a limit asks of its content
    [
      grid(
        '',
        row(
          '',
          '<div style="height:25px;width:4px"></div>' +
            '<div style="width:6px;min-width:max-content;aspect-ratio:3/2"></div>',
        ),
      ),
      41.5,
    ],
    // a height it is given leaves its limits nothing to make of it
    [grid('', row('', ratio('flex:0 0 0;max-height:10px', wide(67)))), 67],
    // a least width of its content is read with its edges of nothing
    [grid('', ratio('padding:0 5%;min-width:max-content', wide(53))), 53],
    // a keyword asks its content at the height it has
    [
      grid(
        '',
        row(
          'width:fit-content',
          '<i style="height:4px"></i><div style="aspect-ratio:3/2"></div>',
        ),
      ),
      6,
    ],
    // a stretch that comes to less than the natural size is the height's
    [grid('grid-template-rows:10px', canvas(40, 40, 'align-self:stretch')), 10],
    // and a ratio of the border box is of a height no less than its edges
    [
      '<div style="border:1px solid;box-sizing:border-box;aspect-ratio:2"></div>',
      4,
    ],
    [
      '<div style="padding:2px 0;box-sizing:border-box;aspect-ratio:2"></div>',
      8,
    ],
    ['<div style="padding:2px 0;aspect-ratio:2"></div>', 0],
    // and a grid at a limit is as wide as what is in it, whatever its tracks
    // stretched to
    ['<div><div style="max-width:8px;display:grid"></div></div>', 0],
    // a height of `calc-size()` is what it says of the row
    [
      grid(
        'grid-template-rows:40px',
        ratio('align-self:stretch;height:calc-size(auto,size + 10px)'),
      ),
      100,
    ],
    [
      grid(
        'grid-template-rows:40px',
        ratio('height:calc-size(stretch,size + 10px)'),
      ),
      100,
    ],
    [
      '<div style="border:1px solid;box-sizing:border-box;aspect-ratio:auto 2"></div>',
      2,
    ],
  ];
  const got = await widths(atWidest.map(([held]) => held));
  atWidest.forEach(([held, width], i) => {
    assert.ok(
      Math.abs(got[i] - width) < 0.05,
      `${held}: ${got[i]}, not ${width}`,
    );
  });
  await cleanup();
  // at its narrowest a least width of its own stretches no track, and its
  // tracks in a limit say nothing of what is in them
  const narrow = await widths(
    [
      grid('min-width:9px', stretchedCanvas),
      '<div><div style="max-width:8px;display:grid"></div></div>',
    ],
    10,
  );
  assert.deepStrictEqual(narrow, [10, 0]);
  await cleanup();
  // and a least width of `calc-size()` is what it says of its content
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid;grid-template-columns:auto auto;width:10px">' +
      '<div id="a" style="min-width:calc-size(min-content,size + 5px)">' +
      '<i style="display:block;width:30px;height:4px"></i></div><div id="b"></div></div>',
    400,
  );
  assert.strictEqual(boxOf(view(node), 'a').width, 35);
  assert.strictEqual(boxOf(view(node), 'b').x, 35);
});

test('a replaced item stretched in a flex box to less than its natural size is what that makes it', async () => {
  // its automatic minimum goes with its natural size; every size is Chromium's
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:flex;flex-direction:column;width:30px">' +
      '<canvas id="a" width="47" height="40" style="display:block"></canvas></div>' +
      '<div style="display:flex;flex-direction:column;width:47px">' +
      '<canvas id="b" width="47" height="40" style="display:block;margin:0 2px"></canvas></div>' +
      '<div style="display:flex;width:60px;height:50px">' +
      '<canvas id="c" width="100" height="100" style="display:block"></canvas>' +
      '<div style="flex:none;width:30px"></div></div>' +
      '<div style="display:flex;width:60px;height:50px">' +
      '<canvas id="d" width="100" height="100" style="display:block;flex:1 1 40px"></canvas>' +
      '<div style="flex:none;width:30px"></div></div>',
    400,
  );
  const el = view(node);
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(size('c'), [50, 50]);
  assert.deepStrictEqual(size('d'), [50, 50]);
  assert.ok(Math.abs(size('a')[1] - 25.53125) < 0.05, `${size('a')}`);
  assert.strictEqual(size('a')[0], 30);
  assert.ok(Math.abs(size('b')[1] - 36.59375) < 0.05, `${size('b')}`);
  assert.strictEqual(size('b')[0], 43);
});

test('an image that arrives after a layout takes the height of its row', async () => {
  // what a height reaches is kept, and an image has no ratio until it is in
  let answer: (bytes: { kind: 'image'; bytes: Uint8Array }) => void = () => {};
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="g" style="display:inline-grid;grid-template-columns:auto auto">' +
      '<div style="display:flex"><img id="i" src="r.png"></div>' +
      '<div style="height:30px;width:5px"></div></div>',
    400,
    {
      onResource: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    },
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'g').width, 5);
  answer({ kind: 'image', bytes: RED_PNG });
  await waitFor(() => assert.strictEqual(boxOf(el, 'i').width, 30));
  assert.strictEqual(boxOf(el, 'g').width, 35);
});

test('what a height keeps of an item goes with the lengths in it', async () => {
  // a `vw` in an item of a row that stays as it is
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}</style>' +
      '<div id="g" style="display:inline-grid;grid-template-rows:20px">' +
      '<div style="display:grid"><div style="aspect-ratio:2">' +
      '<i style="display:block;width:30vw;height:4px"></i></div></div></div>',
    300,
    600,
  );
  assert.ok(Math.abs(boxOf(el, 'g').width - 180) < 0.05);
  await resize(300, 500);
  assert.ok(Math.abs(boxOf(el, 'g').width - 150) < 0.05);
});

test('a row that stays as it is keeps what a height made of an item', async () => {
  // measured at its height the once: a grid inside a row of a height, in a
  // column of a length, is laid out as often across a window's edge as one
  // with no ratio in it
  const layouts = async (inner: string): Promise<number> => {
    const { resize } = await renderScrolled(
      '<style>body{margin:0}</style>' +
        '<div style="display:grid;grid-template-columns:100px 1fr;grid-template-rows:50px">' +
        `<div style="display:grid">${inner}</div><div>b</div></div>`.repeat(30),
      300,
      600,
    );
    const start = boxLayoutsMade();
    for (const width of [590, 580, 570]) await resize(300, width);
    const made = boxLayoutsMade() - start;
    await cleanup();
    return made;
  };
  const ratio = await layouts('<div style="aspect-ratio:2">a</div>');
  const plain = await layouts('<div style="height:25px">a</div>');
  assert.ok(ratio <= plain, `${ratio} boxes laid out, and ${plain}`);
});

test("an absolute child of a grid stands, where nothing places it, at the grid's content edge", async () => {
  // as the sole item of an area whose edges are the content edges (CSS
  // Grid 2, 10.1), where Grid 1 had the padding edges
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid;padding:3px 7px;border:1px solid;width:60px;height:40px;' +
      'justify-items:center">' +
      '<div id="start" style="position:absolute;width:10px;height:10px;justify-self:start"></div>' +
      '<div id="end" style="position:absolute;width:10px;height:10px;' +
      'justify-self:end;align-self:end"></div>' +
      // a baseline it shares with nothing falls back to the start, and a
      // last baseline to the end, not to the grid's `justify-items`
      '<div id="base" style="position:absolute;width:10px;height:10px;justify-self:baseline"></div>' +
      '<div id="last" style="position:absolute;width:10px;height:10px;' +
      'justify-self:last baseline"></div>' +
      '</div>',
  );
  const el = view(node);
  const at = (id: string) => {
    const b = boxOf(el, id);
    return [b.x, b.y];
  };
  assert.deepEqual(at('start'), [8, 4]);
  assert.deepEqual(at('end'), [58, 34]);
  assert.deepEqual(at('base'), [8, 4]);
  assert.deepEqual(at('last'), [58, 4]);
});

metric(
  'a grid that runs right to left lays its columns out from its right',
  async () => {
    // CSS Grid 1, 7.1: the first column at the right edge, the next to its
    // left; `start` is the right, `left` the physical left, and so are an
    // auto margin at the start and an absolutely positioned box's lines
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div id="g" style="display:grid;direction:rtl;width:300px;' +
        'position:relative;grid-template-columns:100px 50px;' +
        'column-gap:10px;justify-items:start">' +
        '<div id="a" style="width:20px;height:10px"></div>' +
        '<div id="b" style="width:20px;height:10px;justify-self:left"></div>' +
        '<div id="c" style="width:20px;height:10px;margin-right:auto"></div>' +
        '<div id="d" style="height:10px;justify-self:stretch"></div>' +
        '<div id="p" style="position:absolute;grid-column:2 / 3;top:0;' +
        'bottom:0;left:0;right:0"></div>' +
        '<div id="q" style="position:absolute;grid-column:2;top:0;' +
        'bottom:0;left:0;right:0"></div></div>',
    );
    const el = view(node);
    const at = (id: string) => {
      const b = boxOf(el, id);
      return [b.x, b.y, b.width].map(Math.round);
    };
    assert.deepStrictEqual(at('a'), [280, 0, 20], 'at its column start');
    assert.deepStrictEqual(at('b'), [140, 0, 20], 'at its column left');
    assert.deepStrictEqual(
      at('c'),
      [200, 10, 20],
      'pushed to its end by an auto margin at the start',
    );
    assert.deepStrictEqual(at('d'), [140, 10, 50], 'stretched across');
    assert.deepStrictEqual(
      at('p'),
      [140, 0, 50],
      "its containing block the column's area",
    );
    // an `auto` end is the padding edge at the end, its left (9.1)
    assert.deepStrictEqual(at('q'), [0, 0, 190], 'to the end padding edge');
  },
);

metric(
  "a subgrid that runs the other way from its grid takes the grid's columns the other way round",
  async () => {
    // CSS Grid 2, 9: an rtl subgrid's first column is its ltr grid's last
    // over its span, and an item that sizes the subgrid's last column, the
    // grid's first, sizes it there
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div id="g" style="display:grid;width:300px;' +
        'grid-template-columns:auto 100px 30px;justify-content:start">' +
        '<div id="s" style="display:grid;direction:rtl;grid-column:1 / 4;' +
        'grid-template-columns:subgrid">' +
        '<div id="x" style="grid-column:1;height:10px"></div>' +
        '<div id="y" style="grid-column:3;width:40px;height:10px"></div>' +
        '</div></div>',
    );
    const el = view(node);
    const at = (id: string) => {
      const b = boxOf(el, id);
      return [b.x, b.width].map(Math.round);
    };
    assert.deepStrictEqual(at('x'), [140, 30], "the grid's last column");
    assert.deepStrictEqual(at('y'), [0, 40], "the grid's first, as wide as y");
  },
);

test('an item past its area runs past its start unless it is aligned `safe`', async () => {
  // every place is Chromium's (CSS Box Alignment 3, 4.4)
  const { node } = await render(
    '<style>body{margin:0}.c{display:grid;grid:40px/60px;width:60px;' +
      'margin:0 0 60px 40px}.c>*{width:80px;height:70px}</style>' +
      '<div class="c" style="place-items:center"><i id="a"></i></div>' +
      '<div class="c" style="place-items:end"><i id="b"></i></div>' +
      '<div class="c" style="place-items:safe center"><i id="c"></i></div>' +
      '<div class="c" style="place-items:unsafe end;direction:rtl"><i id="d"></i></div>' +
      '<div class="c" style="place-items:safe end;direction:rtl"><i id="e"></i></div>' +
      '<div class="c" style="place-items:end"><i id="f" style="margin:auto"></i></div>' +
      // and tracks past the grid
      '<div class="c" style="grid:70px/80px;height:40px;place-content:center"><i id="g"></i></div>' +
      '<div class="c" style="grid:70px/80px;height:40px;place-content:safe end"><i id="h"></i></div>',
    400,
  );
  const el = view(node);
  const at = (id: string) => [boxOf(el, id).x, boxOf(el, id).y];
  assert.deepStrictEqual(at('a'), [30, -15]);
  assert.deepStrictEqual(at('b'), [20, 70]);
  assert.deepStrictEqual(at('c'), [40, 200]);
  assert.deepStrictEqual(at('d'), [40, 270]);
  assert.deepStrictEqual(at('e'), [20, 400]);
  assert.deepStrictEqual(at('f'), [40, 500]);
  assert.deepStrictEqual(at('g'), [30, 585]);
  assert.deepStrictEqual(at('h'), [40, 700]);
});

metric(
  "grid items aligned by their last baselines line them up at their row's end, and give the grid its last baseline",
  async () => {
    // CSS Box Alignment 3, 9.3, and CSS Grid 1, 10.6: `last baseline` took
    // its fallback, the end, and a grid's last baseline was its first
    // item's, so a grid in a row aligned by last baselines stood on its
    // first row
    const span = (id: string, height: number) =>
      `<span id="${id}" style="display:inline-block;width:10px;height:${height}px"></span>`;
    const { node } = await render(
      '<style>body{margin:0} div{line-height:0}</style>' +
        '<div id="g" style="display:grid;grid-template-rows:80px;' +
        'grid-template-columns:50px 50px;align-items:last baseline">' +
        `<div id="a">${span('a1', 20)}<br>${span('a2', 20)}</div>` +
        `<div id="b" style="padding-bottom:20px">${span('b1', 10)}</div></div>` +
        '<div style="display:flex;align-items:last baseline">' +
        `${span('p', 20)}<div style="display:grid;grid-template-rows:40px 40px">` +
        `<div>${span('r1', 10)}</div><div>${span('r2', 30)}</div></div></div>`,
    );
    const el = view(node);
    const bottomOf = (id: string) => {
      const box = boxOf(el, id);
      return box.y + box.height;
    };
    assert.strictEqual(bottomOf('a2'), bottomOf('b1'), 'one baseline');
    const g = boxOf(el, 'g');
    assert.strictEqual(bottomOf('b'), g.y + 80, 'the padded one at the end');
    assert.strictEqual(bottomOf('p'), bottomOf('r2'), "the last row's item");
  },
);

test('a size container in a grid is no subgrid of it', async () => {
  // an independent formatting context (CSS Conditional 5, 5.1): its template
  // of `subgrid` is none, and its row is a row of its own. Every place and
  // size is Chromium's.
  const sub = (id: string, style: string) =>
    '<div class="g"><div style="display:grid;grid:subgrid/auto;' +
    `grid-row:1/3;height:100px;${style}"><i id="${id}" style="grid-row:1">` +
    '</i></div></div>';
  const { node } = await render(
    '<style>body{margin:0}.g{display:grid;grid:30px 70px/100px}</style>' +
      sub('a', '') +
      sub('b', 'container-type:size') +
      sub('c', 'container-type:inline-size') +
      sub('d', 'container-type:scroll-state'),
    400,
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').height, 30);
  assert.strictEqual(boxOf(el, 'b').height, 100);
  assert.strictEqual(boxOf(el, 'c').height, 100);
  assert.strictEqual(boxOf(el, 'd').height, 30);
});

test("a row's automatic minimum is no less than an item's padding and borders, whatever a fixed maximum leaves", async () => {
  // CSS Grid 1, 6.6: the automatic minimum is the item's content box's,
  // which `minmax(auto, 0px)` cuts to nothing, and its edges are past it,
  // as a column's are (WPT's css-grid/layout-algorithm/
  // grid-minimum-size-grid-items-023 and -025, and grid-lanes'
  // row-minimum-size-grid-items-002 and -003)
  const grid = (id: string, item: string) =>
    '<div style="display:grid;width:50px;height:50px;' +
    'grid-template-columns:25px 25px;grid-template-rows:minmax(auto,0px)">' +
    `<div style="${item}"></div><div id="${id}"></div></div>`;
  const { node } = await render(
    grid('padding', 'padding:5px 0') +
      grid('border', 'border:solid 5px') +
      grid('vertical', 'writing-mode:vertical-lr;padding:5px 0') +
      grid('margin', 'margin:5px 0'),
  );
  const el = view(node);
  assert.deepStrictEqual(
    ['padding', 'border', 'vertical', 'margin'].map(
      (id) => boxOf(el, id).height,
    ),
    [10, 10, 10, 10],
  );
});

test('a subgrid lines its items up by their baselines in the rows its parent sizes', async () => {
  // a subgrid's rows are its parent's, which it takes as they are, and its
  // items aligned by their baselines are still moved down to meet each
  // other's (WPT's css-grid/subgrid/subgrid-baseline-010, -016 to -018)
  const { node } = await render(
    '<style>body{margin:0;font:15px/1 monospace}' +
      '.g{display:grid;grid-template:30px / 60px;align-items:baseline}' +
      '.s{display:grid;grid-template:subgrid / repeat(2,30px);' +
      'align-items:baseline}</style>' +
      '<div class="g"><div class="s"><div id="small">X</div>' +
      '<div id="big" style="font-size:30px">X</div></div></div>' +
      '<div class="g"><div class="s" style="grid-template-rows:30px">' +
      '<div id="small2">X</div><div id="big2" style="font-size:30px">X</div>' +
      '</div></div>',
  );
  const el = view(node);
  // as a subgrid with rows of its own lines them up
  const own = boxOf(el, 'small2').y - boxOf(el, 'big2').y;
  assert.ok(own > 0, `the small one is moved down: ${own}`);
  assert.strictEqual(boxOf(el, 'small').y - boxOf(el, 'big').y, own);
});

metric(
  'an item that moves to another cell repaints the gap rules its container draws by where items are',
  async () => {
    // css-gaps/grid-gap-decorations-repaint-on-item-position-change: with
    // `rule-visibility-items: around` the rules drawn are the gaps beside
    // an item, so an item's move changes them, though the container's box
    // is where it was; only the item was claimed, and the rules beside
    // where it had been stayed drawn
    const { result, node } = await render(
      '<style>body{margin:0}#g{display:grid;grid-template:repeat(2,50px)/repeat(2,50px);' +
        'gap:20px;column-rule:20px solid green;row-rule:20px solid green;' +
        'rule-visibility-items:around}#i{background:green;grid-row:1;grid-column:1}' +
        '</style><div id="g"><div id="i"></div></div>',
      300,
    );
    const el = view(node);
    await snapshot(result, el);
    const item = findById(el.document, 'i')!;
    item.attribs.style = 'grid-row:2;grid-column:2';
    el.touchDocument([
      { type: 'attributes', target: item, attributeName: 'style' },
    ]);
    const drawn = await snapshot(result, el);
    assert.strictEqual(bytesApart(drawn, await rebuilt(result, el)), 0);
  },
);

metric(
  'a table in a grid shrunk to fit is measured at its narrowest, whatever it was laid out at just before',
  async () => {
    // Chromium's numbers. A box with a ratio in it has a grid measure its
    // narrowest inside its widest, where an item before the table wraps:
    // the table, asked for its widest first and laid out so, was read as
    // though that were its narrowest, and the grid ran out of the page by
    // the rest of the table's words
    const word = '<s style="display:inline-block;width:60px;height:10px"></s> ';
    const beside = {
      ratio: '<b style="aspect-ratio:2"></b>',
      picture: '<svg viewBox="0 0 2 1" style="width:34px"></svg>',
    };
    for (const [name, box] of Object.entries(beside)) {
      for (const wrap of ['float:left', 'display:inline-block']) {
        const { node } = await render(
          '<style>body{margin:0;font-size:0}' +
            '.g{display:grid;grid-template-columns:auto 1fr;gap:2px}</style>' +
            `<div style="${wrap}"><div class="g" id="g"><i>${word}${word}</i>${box}` +
            `<div id="t" style="display:table">${word.repeat(5)}</div>` +
            '</div></div>',
          200,
        );
        const el = view(node);
        const table = boxOf(el, 't');
        assert.deepStrictEqual(
          [boxOf(el, 'g').width, table.width, table.height],
          [200, name === 'ratio' ? 178 : 164, 30],
          `${name}, ${wrap}`,
        );
        cleanup();
      }
    }
  },
);

test('a row its content gives a least size takes no part of its greatest for an item as tall as it', async () => {
  // CSS Grid 1, 11.5: an item's percentage height is `auto` for what it
  // gives a row its content sizes. It was of the 50px a
  // `minmax(min-content, 50px)` row may come to, which made it 50px in a
  // grid 40px tall (WPT's flex-content-resolution-rows-002 and
  // grid-minmax-spanning-items-rows-001)
  const grid = (id: string, height: string, rows: string) =>
    `<div style="display:grid;grid-template-rows:${rows};${height}">` +
    `<div id="${id}a" style="height:100%"><b></b></div>` +
    `<div id="${id}b" style="height:100%"><b></b></div></div>`;
  const { node } = await render(
    '<style>b{display:block;height:20px}</style>' +
      grid('f', 'height:40px', 'minmax(10px, 1fr) minmax(min-content, 50px)') +
      grid('g', 'height:100px', 'minmax(10px, 1fr) minmax(min-content, 50px)') +
      grid('h', '', 'minmax(10px, 1fr) minmax(min-content, 50px)'),
    400,
  );
  const el = view(node);
  const tall = (id: string) => boxOf(el, id).height;
  assert.deepEqual([tall('fa'), tall('fb')], [10, 30], 'as far as there is');
  assert.deepEqual([tall('ga'), tall('gb')], [50, 50], 'to its greatest');
  assert.deepEqual([tall('ha'), tall('hb')], [20, 50], 'with no height');
});

test("a track's least size takes an item of width fit-content at its content's narrowest", async () => {
  // a keyword is no `auto`, whose minimum a track's greatest size holds (WPT's grid-item-min-contribution-fit-
  // content-001)
  const grid = (id: string, width: string) =>
    `<div><div id="${id}" style="display:inline-grid;` +
    'grid-template-columns:minmax(auto,50px)">' +
    `<div style="width:${width}"><div style="width:100px;height:5px"></div>` +
    '</div></div></div>';
  const { node } = await render(
    grid('fit', 'fit-content') + grid('auto', 'auto'),
    400,
  );
  const el = view(node);
  assert.equal(boxOf(el, 'fit').width, 100);
  assert.equal(boxOf(el, 'auto').width, 50);
});

test('a repeat() a ratio counts from a percentage min-height is counted again as the height around it changes', async () => {
  // its width was kept from the height there was before (WPT's
  // grid-auto-repeat-dynamic-003)
  const source = (height: string) =>
    `<div id="around" style="width:100px;height:${height}">` +
    '<div id="g" style="display:inline-grid;min-height:60%;' +
    'grid-template-columns:repeat(auto-fill,50px);' +
    'grid-template-rows:100px;aspect-ratio:1/1"></div></div>';
  const { node } = await render(source('0px'), 400);
  const el = view(node);
  assert.equal(boxOf(el, 'g').width, 50);
  const around = findById(el.document, 'around')!;
  const was = around.attribs.style;
  around.attribs.style = 'width:100px;height:100px';
  el.touchDocument([
    {
      type: 'attributes',
      target: around,
      attributeName: 'style',
      oldValue: was,
    },
  ]);
  await waitFor(() => {
    const { width, height } = boxOf(el, 'g');
    assert.deepEqual([width, height], [100, 100], 'two columns');
  });
});

test("a grid's rows are aligned in its greatest height where they come to more", async () => {
  // WPT's grid-content-alignment-overflow-001: they were aligned in their own
  // height, which left them at its start
  const grid = (id: string, align: string) =>
    '<div style="display:grid;max-height:100px;' +
    `grid-template-rows:80px 80px;align-content:${align}">` +
    `<div id="${id}"></div><div></div></div>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      grid('end', 'unsafe end') +
      grid('mid', 'center') +
      grid('safe', 'safe end'),
    400,
  );
  const el = view(node);
  assert.deepEqual(
    [boxOf(el, 'end').y, boxOf(el, 'mid').y, boxOf(el, 'safe').y],
    [-60, 100 - 30, 200],
  );
});

test('fit-content() rows an item spans grow no further than what they are given', async () => {
  const { node } = await render(
    '<div style="display:grid;grid-template-rows:fit-content(40px) ' +
      'fit-content(40px)"><div style="grid-area:1/1/3/2;min-height:0">' +
      '<div style="height:200px"></div></div>' +
      '<div id="one" style="grid-area:1/2"></div>' +
      '<div id="two" style="grid-area:2/2"></div></div>',
    400,
  );
  const el = view(node);
  assert.deepEqual(
    [boxOf(el, 'one').height, boxOf(el, 'two').height],
    [40, 40],
  );
});
