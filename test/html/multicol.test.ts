// <Html> — multi-column layout: the columns, where they break, and the
// pieces of what a break falls inside.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { act, cleanup, expectPixel, renderX11, screen } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import { Html } from '../../src/index.js';
import { parseColor } from '../../src/html/css/values.js';
import {
  COLUMN_BOXES,
  COLUMN_LINES,
  COLUMN_PIECES,
  columned,
} from '../../src/html/layout/boxes.js';
import type { Box } from '../../src/html/layout/boxes.js';
import { repeatsOf, stripReach } from '../../src/html/layout/multicol.js';
import { gapSegments } from '../../src/html/gap-rules.js';
import { resolvedInsets } from '../../src/html/layout/block.js';
import {
  FONTS,
  boxOf,
  fillsOf,
  findById,
  h,
  linesOf,
  metric,
  pixelsIn,
  render,
  renderScrolled,
  rulesIn,
  view,
} from './harness.js';
import type { PaintOp } from './harness.js';
import {
  GRID_ROW_CONTEXTS_DOCUMENT,
  GRID_ROW_CONTEXTS_KNOWN,
  GRID_ROW_CONTEXTS_RECTS,
} from './grid-row-contexts.js';

afterEach(cleanup);

// Every number here is Chrome's, of the same markup at the same width: the
// spec leaves the height of balanced columns to the user agent (CSS
// Multi-column 1, 7), and this does as Blink does.
const SHEET =
  '<style>body{margin:0;font:16px/20px sans-serif}' +
  '.m{width:600px;column-count:2;column-gap:40px;margin:0 0 30px}' +
  // `.u` is a box that goes whole: one that clips, which no break falls in
  'p{margin:10px 0}.u{height:20px;margin:10px 0;overflow:hidden}</style>';

/** Lines of text, broken where they are written. */
const text = (name: string, lines: number): string =>
  Array.from({ length: lines }, (_, i) => `${name} ${i + 1}`).join('<br>');

const p = (id: string, lines: number, style = ''): string =>
  `<p id="${id}" style="${style}">${text(id, lines)}</p>`;

const at = (el: ReturnType<typeof view>, id: string, from: string) => {
  const box = boxOf(el, id);
  const base = boxOf(el, from);
  return [box.x - base.x, box.y - base.y, box.width, box.height];
};

/** The clip each fill of a colour was drawn under: a broken box's pieces. */
const piecesOf = async (el: ReturnType<typeof view>, color: string) => {
  const ops: PaintOp[] = [];
  await fillsOf(el, ops);
  const ground = parseColor(color);
  const pieces: number[][] = [];
  let clip: number[] | null = null;
  for (const op of ops) {
    if (op.op === 'clip') clip = [op.x, op.y, op.w, op.h];
    else if (op.op === 'fill' && op.style === ground && clip) pieces.push(clip);
  }
  return pieces;
};

/** Which column each of a block's lines is in, and how far down it. */
const placed = (el: ReturnType<typeof view>, id: string, from: string) => {
  const base = boxOf(el, from);
  return linesOf(el, id).map((line) => [
    Math.round((line.x - base.x) / 320),
    line.y - base.y,
  ]);
};

test("a break in a box's last child's bottom margin truncates it, and the box ends at the column's foot", async () => {
  // CSS Fragmentation 3, 5.2; WPT's css-break/trailing-child-margin-000:
  // nothing of the margin goes on into the next column, so a forced break
  // at its top is none
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-fill:auto;column-gap:0;width:100px;height:100px">' +
      '<div id="a" style="display:flow-root">' +
      '<div style="height:70px;margin-bottom:50px"></div></div>' +
      '<div id="b" style="break-before:column;height:100px"></div>' +
      '</div>',
  );
  const el = view(node);
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(el, 'a') as never)?.map((p) => [
      p.x,
      p.y,
      p.height,
    ]),
    [[0, 0, 100]],
    'the box',
  );
  const b = boxOf(el, 'b');
  assert.deepStrictEqual([b.x, b.y], [50, 0], 'what follows it');
});

test("a box of a height of its own whose last child's bottom margin a break falls in goes on with its height", async () => {
  // the room under its content is its height's, which goes on into the
  // next column: no margin a break truncates (WPT's css-multicol/
  // multicol-fill-auto-block-children-001)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-fill:auto;column-gap:0;width:100px;height:100px">' +
      '<div style="height:50px"></div>' +
      '<div id="a" style="display:flow-root;height:60px">' +
      '<div style="height:40px;margin-bottom:30px"></div></div>' +
      '<div id="b" style="height:20px"></div>' +
      '</div>',
  );
  const el = view(node);
  const b = boxOf(el, 'b');
  assert.deepStrictEqual([b.x, b.y], [50, 10], 'what follows it');
});

test('the blocks of a multicol container are set in its columns, as tall as balances them', async () => {
  // Five blocks of 20px, 10px of margin about each: 160px of content, its
  // first and last margins in it, over two columns is 80px a column. The
  // margin after the second is dropped at the break, and the first one
  // stays, since the container is a formatting context of its own.
  const { node } = await render(
    SHEET +
      '<div class="m" id="m"><div class="u" id="a"></div>' +
      '<div class="u" id="b"></div><div class="u" id="c"></div>' +
      '<div class="u" id="d"></div><div class="u" id="e"></div></div>' +
      '<div id="after"></div>',
    700,
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'm').height, 80, 'the columns balance');
  assert.deepStrictEqual(at(el, 'a', 'm'), [0, 10, 280, 20], 'the first');
  assert.deepStrictEqual(at(el, 'b', 'm'), [0, 40, 280, 20], 'under it');
  assert.deepStrictEqual(at(el, 'c', 'm'), [320, 0, 280, 20], 'a column on');
  assert.deepStrictEqual(at(el, 'd', 'm'), [320, 30, 280, 20], 'the fourth');
  assert.deepStrictEqual(at(el, 'e', 'm'), [320, 60, 280, 20], 'the last');
  assert.strictEqual(at(el, 'after', 'm')[1], 110, 'what follows it');
});

test('filled columns with nothing to limit them are as tall as what forced breaks part, and those of a container of no height are a pixel tall', async () => {
  // WPT's css-multicol/multicol-fill-auto-004 and multicol-zero-height-001
  // and -003, and Chrome's rectangles
  const div = (id: string, style: string, held = '') =>
    `<div id="${id}" style="${style}">${held}</div>`;
  const broken = 'break-before:column;height:';
  for (const [style, html, rects] of [
    [
      'columns:4;width:200px',
      div(
        'w',
        '',
        div('a', 'height:10px') +
          div('b', `${broken}30px`) +
          div('c', `${broken}20px`),
      ) + div('z', 'height:15px'),
      {
        m: '0,0,200,35',
        w: '0,0,50,35 50,0,50,35 100,0,50,20',
        a: '0,0,50,10',
        b: '50,0,50,30',
        c: '100,0,50,20',
        z: '100,20,50,15',
      },
    ],
    // more of them than there are columns go on past the container's edge
    [
      'columns:2;width:100px',
      div('a', 'height:10px') +
        div('b', `${broken}30px`) +
        div('c', `${broken}20px`) +
        div('d', `${broken}5px`),
      { m: '0,0,100,30', b: '50,0,50,30', c: '100,0,50,20', d: '150,0,50,5' },
    ],
    [
      'columns:3;width:150px;height:0',
      div('a', 'height:3px'),
      { m: '0,0,150,0', a: '0,0,50,1 50,0,50,1 100,0,50,1' },
    ],
    [
      'columns:3;width:150px;height:0.5px',
      div('a', 'height:3px'),
      { a: '0,0,50,1 50,0,50,1 100,0,50,1' },
    ],
    [
      'columns:3;width:150px;height:0',
      div('a', 'height:2px;border:5px solid;box-decoration-break:clone'),
      { a: '0,0,50,11 50,0,50,11' },
    ],
    // under a margin past the first column's foot: from the next one's top
    // (WPT's css-break/flexbox/flex-container-fragmentation-006)
    [
      'columns:4;width:200px;height:100px',
      div('a', 'height:300px;margin-top:200px'),
      { a: '50,0,50,100 100,0,50,100 150,0,50,100' },
    ],
  ] as [string, string, Record<string, string>][]) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style>' +
        div('m', `gap:0;column-fill:auto;${style}`, html),
    );
    const n = view(node);
    for (const [id, want] of Object.entries(rects)) {
      assert.strictEqual(
        n
          .elementRects(findById(n.document, id) as never)!
          .map((r) => [r.x, r.y, r.width, r.height].join())
          .join(' '),
        want,
        `${id}, ${style}`,
      );
    }
  }
});

test('a row of columns the container has no height left for has columns a pixel tall', async () => {
  // WPT's css-multicol/multicol-span-all-children-height-003: the first
  // row and the spanner take all of the container's height, and what is
  // after them is cut into columns of a pixel, as Blink makes them
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<article style="column-count:2;width:400px;height:200px">' +
      '<div style="height:600px"></div>' +
      '<div style="column-span:all;height:50px"></div>' +
      '<div id="b" style="height:20px"></div></article>',
  );
  const pieces = COLUMN_PIECES.get(boxOf(view(node), 'b') as never) ?? [];
  assert.strictEqual(pieces.length, 20, 'a column a pixel');
  assert.ok(
    pieces.every((p) => p.height === 1),
    'each a pixel tall',
  );
});

test('what is positioned in the columns is clipped in each by the box around it that clips, and the columns it fills are ruled', async () => {
  // WPT's css-break/out-of-flow-in-multicolumn-109: an `overflow-x: clip`
  // box of no height in the first column, and a box positioned in it 300px
  // tall cut into the three columns. The clip goes on in each column, as
  // the box that clips does, and the columns it fills hold something, so
  // the rules are drawn between them
  const { node, result } = await render(
    '<style>body{margin:0;background:#ffffff}</style>' +
      '<div style="columns:3;width:100px;column-rule:20px solid #00ff00;' +
      'gap:20px;column-fill:auto;height:100px"><div style="overflow-x:clip">' +
      '<div style="position:relative"><div style="position:absolute;' +
      'width:100%;height:300px;background:#00ff00"></div></div></div></div>',
  );
  const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
  for (const x of [10, 30, 50, 70, 90]) {
    const [r, g, b] = await pixelsIn(result.ctx, {
      x: abs.x + x,
      y: abs.y + 50,
      width: 1,
      height: 1,
    });
    assert.deepStrictEqual([r, g, b], [0, 255, 0], `green at ${x}`);
  }
});

test('a positioned box that hangs out of its column holds none after it, and a cut container reaches no further than its pieces', async () => {
  // WPT's css-break/out-of-flow-in-multicolumn-105 and css-multicol/
  // multicol-fill-balance-020: a scroller of either scrolled past what was
  // in it, by columns with nothing in them and by rows down the strip
  const { node } = await render(
    '<!DOCTYPE html><style>body{margin:0}</style>' +
      '<div id="a" style="overflow:auto;width:200px;height:200px">' +
      '<div style="columns:2;column-fill:auto;gap:0;height:100px">' +
      '<div style="overflow-x:clip;position:relative;height:100px">' +
      '<div style="position:absolute;width:500px">' +
      '<div style="contain:size;height:1000px"></div></div></div></div></div>' +
      '<div id="b" style="overflow:auto;columns:2;gap:0;width:100px;' +
      'column-fill:auto;height:200px"><div style="columns:1">' +
      '<div style="height:10px"></div><div style="height:350px"></div>' +
      '</div></div>',
  );
  const n = view(node);
  const reach = (id: string) => {
    const s = n.scrollStateOf(findById(n.document, id) as never)!;
    return [s.width, s.height];
  };
  assert.deepStrictEqual(reach('a'), [200, 1000]);
  assert.deepStrictEqual(reach('b'), [100, 200]);
});

test('the columns only a positioned box fills are ruled in the row they are in, under a spanner and in a nested container', async () => {
  // WPT's css-break/out-of-flow-in-multicolumn-097: the second column under
  // the spanner holds a positioned box alone. And css-multicol/
  // multicol-nested-column-rule-002: the last row of a nested container
  // holds one column of the flow, and three of what is positioned in it
  const solid = (height: number) =>
    `<div style="contain:size;height:${height}px"></div>`;
  const held = (height: number, style: string) =>
    `<div style="position:relative;${style}">` +
    `<div style="position:absolute;width:9px;height:${height}px"></div></div>`;
  for (const [html, green, white] of [
    [
      '<div style="width:200px;columns:2;gap:20px;' +
        `column-rule:20px solid #00ff00">${solid(80)}` +
        '<div style="column-span:all;height:20px"></div>' +
        `${solid(100)}${solid(100)}${held(100, '')}</div>`,
      [
        [100, 110],
        [100, 290],
      ],
      [
        [100, 40],
        [100, 90],
        [220, 150],
      ],
    ],
    [
      '<div style="width:100px;height:100px;columns:2;gap:4px;' +
        'column-fill:auto"><div style="columns:4;gap:4px;column-fill:auto;' +
        `column-rule:4px solid #00ff00">${held(800, 'height:450px')}</div></div>`,
      [
        [11, 50],
        [37, 50],
        [63, 50],
        [76, 50],
        [89, 90],
      ],
      [
        [50, 50],
        [102, 50],
      ],
    ],
  ] as [string, number[][], number[][]][]) {
    const { node, result } = await render(
      `<!DOCTYPE html><style>body{margin:0;background:#fff}</style>${html}`,
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    const at = async ([x, y]: number[]) => [
      x,
      y,
      ...(
        await pixelsIn(result.ctx, {
          x: abs.x + x,
          y: abs.y + y,
          width: 1,
          height: 1,
        })
      ).slice(0, 3),
    ];
    assert.deepStrictEqual(
      [await Promise.all(green.map(at)), await Promise.all(white.map(at))],
      [
        green.map((p) => [...p, 0, 255, 0]),
        white.map((p) => [...p, 255, 255, 255]),
      ],
      html,
    );
  }
});

test("a list item's marker goes to the column its first line does, where the item starts in the one before", async () => {
  // WPT's css-multicol/multicol-list-item-008: an item whose first box,
  // with no line in it, is at the foot of the first column, and its text at
  // the top of the second. And one whose first line stays, a line after it
  // going on
  for (const [html, column, y] of [
    ['<div style="height:10px"></div><div>one</div>', 1, 0],
    ['one<br>two', 0, 40],
  ] as const) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style><div style="' +
        'font-size:10px;line-height:20px;columns:2;gap:0;column-fill:auto;' +
        'width:200px;height:60px;orphans:1;widows:1">' +
        `<div style="height:40px"></div><div id="i" style="display:` +
        `list-item;margin-left:20px">${html}</div></div>`,
    );
    const { marker } = boxOf(view(node), 'i') as unknown as {
      marker: { x: number; y: number } | null;
    };
    assert.ok(marker, 'a marker');
    const edge = column * 100 + 20;
    assert.ok(
      marker.x < edge && marker.x > edge - 20,
      `${marker.x} before ${edge}, ${html}`,
    );
    assert.ok(
      marker.y >= y - 5 && marker.y < y + 15,
      `${marker.y} on the line at ${y}, ${html}`,
    );
  }
});

test('what a box the columns cut holds past its last piece is clipped in each column it runs on into, as its pieces clip it', async () => {
  // WPT's css-break/overflow-clip-008: an `overflow-x: clip` box 200px
  // tall, cut into two of four columns of 25px, around a box 100px wide
  // whose child, 25px wide and 400px tall, runs on into all four. The clip
  // was the box's own rectangle, its first two columns, and what ran on
  // into the other two was cut away, where the box clips it in each
  const { node, result } = await render(
    '<style>body{margin:0;background:#ffffff}</style>' +
      '<div style="columns:4;width:100px;column-gap:0;column-fill:auto;' +
      'height:100px"><div style="overflow-x:clip;height:200px">' +
      '<div style="width:100px;background:#ff0000">' +
      '<div style="width:25px;height:400px;background:#00ff00"></div>' +
      '</div></div></div>',
  );
  const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
  for (const x of [5, 30, 55, 80]) {
    const [r, g, b] = await pixelsIn(result.ctx, {
      x: abs.x + x,
      y: abs.y + 50,
      width: 1,
      height: 1,
    });
    assert.deepStrictEqual([r, g, b], [0, 255, 0], `green at ${x}`);
  }
});

test('a box that clips its overflow in more than one column clips at the edges of its piece in each, with its corners where it has them', async () => {
  const colours = async (markup: string, points: [number, number][]) => {
    const { node, result } = await render(
      `<style>body{margin:0;background:#ffffff}</style>${markup}`,
    );
    const n = view(node);
    const { abs } = n as unknown as { abs: { x: number; y: number } };
    const out: string[] = [];
    for (const [x, y] of points) {
      const at = { x: abs.x + x, y: abs.y + y, width: 1, height: 1 };
      const [r, g, b] = await pixelsIn(result.ctx, at);
      out.push([r, g, b].join());
    }
    return { n, out };
  };
  const [white, red, lime] = ['255,255,255', '255,0,0', '0,255,0'];
  // WPT's css-break/clipping-001: 75px of the box at the foot of the first
  // column and 75px at the top of the second, and one positioned in it
  // that starts 25px above it and ends 25px below
  const { n, out } = await colours(
    '<div style="columns:2;gap:0;column-fill:auto;width:100px;height:100px">' +
      '<div style="height:25px"></div><div style="position:relative;' +
      'overflow:clip;height:150px"><div id="a" style="position:absolute;' +
      'top:-25px;width:100%;height:200px;background:#00ff00"></div></div>' +
      '</div>',
    [
      [25, 12],
      [25, 30],
      [25, 95],
      [75, 5],
      [75, 70],
      [75, 87],
    ],
  );
  assert.deepStrictEqual(out, [white, lime, lime, lime, lime, white]);
  // and the pointer finds it where it shows
  const over = (x: number, y: number) =>
    n.elementAtPoint(x, y) === findById(n.document, 'a');
  assert.deepStrictEqual(
    [over(25, 12), over(25, 30), over(75, 70), over(75, 87)],
    [false, true, true, false],
  );
  // WPT's css-break/rounded-clipped-border: the corners of the box are its
  // first piece's at the top and its last's at the bottom
  const round = await colours(
    '<div style="columns:2;gap:0;column-fill:auto;width:200px;height:100px">' +
      '<div style="overflow:clip;height:200px;border-radius:40px;' +
      'background:#ff0000"><div style="height:200px;background:#00ff00">' +
      '</div></div></div>',
    [
      [3, 3],
      [97, 3],
      [50, 3],
      [2, 97],
      [98, 97],
      [102, 3],
      [198, 3],
      [103, 97],
      [197, 97],
      [150, 97],
    ],
  );
  assert.deepStrictEqual(round.out, [
    white,
    white,
    lime,
    lime,
    lime,
    lime,
    lime,
    white,
    white,
    lime,
  ]);
  assert.ok(!round.out.includes(red), 'its own background shows nowhere');
});

test('a fieldset the columns broke is drawn with its own border in each, and round its legend in the first', async () => {
  // its legend is 40px tall over a border of 4px, drawn from 18px down; the
  // piece in the first column is 100px of it and the one in the second 64px,
  // or, where the break clones the edges, 100px and 72px
  for (const [style, points] of [
    [
      '',
      [
        [60, 10, 'white'],
        [60, 20, 'red'],
        [60, 30, 'blue'],
        [20, 20, 'lime'],
        [60, 98, 'blue'],
        [160, 2, 'blue'],
        [160, 62, 'red'],
        [160, 66, 'white'],
      ],
    ],
    [
      'box-decoration-break:clone;',
      [
        [60, 10, 'white'],
        [60, 20, 'red'],
        [20, 20, 'lime'],
        [60, 98, 'red'],
        [160, 2, 'red'],
        [160, 6, 'blue'],
        [160, 70, 'red'],
        [160, 74, 'white'],
      ],
    ],
  ] as const) {
    const { node, result } = await render(
      '<style>body{margin:0;background:#ffffff}</style>' +
        '<div style="columns:2;gap:0;column-fill:auto;width:200px;' +
        'height:100px"><fieldset style="margin:0;padding:0;background:' +
        `#0000ff;border:4px solid #ff0000;${style}"><legend style="` +
        'padding:0;width:30px;height:40px;background:#00ff00"></legend>' +
        '<div style="height:120px"></div></fieldset></div>',
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    for (const [x, y, want] of points) {
      const [r, g, b] = await pixelsIn(result.ctx, {
        x: abs.x + x,
        y: abs.y + y,
        width: 1,
        height: 1,
      });
      const names: Record<string, string> = {
        '255,255,255': 'white',
        '255,0,0': 'red',
        '0,0,255': 'blue',
        '0,255,0': 'lime',
      };
      const got = names[[r, g, b].join()] ?? [r, g, b].join();
      assert.strictEqual(got, want, `${style} at ${x},${y}`);
    }
  }
});

test('the client box of a box the columns broke, and how far what it holds reaches, are as if they broke nothing', async () => {
  // Chrome's scrollWidth, scrollHeight, clientWidth and clientHeight; WPT's
  // css-multicol/scroll-width-height.tentative. But for a box positioned in
  // one, which Chrome leaves out of a broken box's area and no other's
  const sizes = async (columns: string, html: string) => {
    const { node } = await render(
      '<style>body{margin:0}</style><div style="columns:4;gap:0;' +
        `column-fill:auto;width:400px;height:100px;${columns}">${html}</div>`,
    );
    const n = view(node);
    return ['a', 'b'].map((id) => {
      const r = n.clientBoxOf(findById(n.document, id)!)!;
      return [r.scrollWidth, r.scrollHeight, r.width, r.height];
    });
  };
  for (const [name, html, want] of [
    [
      'a broken box, what it holds past its end and its side',
      '<div id="a" style="height:250px;border:5px solid;padding:3px">' +
        '<div id="b" style="height:330px;width:130px"></div></div>',
      [
        [133, 333, 90, 256],
        [130, 330, 130, 330],
      ],
    ],
    [
      'a box in one column around one that is in three',
      '<div id="a" style="height:40px">' +
        '<div id="b" style="height:300px;width:50px"></div></div>',
      [
        [100, 300, 100, 40],
        [50, 300, 50, 300],
      ],
    ],
    [
      'the room a break left counts',
      '<div id="a"><div style="height:60px"></div>' +
        '<div id="b" style="height:90px;contain:size"></div></div>',
      [
        [100, 190, 100, 190],
        [100, 90, 100, 90],
      ],
    ],
    [
      'a box positioned in it',
      '<div id="a" style="position:relative;height:150px"><div id="b" ' +
        'style="position:absolute;top:140px;height:100px;width:10px"></div>' +
        '</div>',
      [
        [100, 240, 100, 150],
        [10, 100, 10, 100],
      ],
    ],
  ] as const) {
    assert.deepStrictEqual(await sizes('', html), want, name);
  }
  assert.deepStrictEqual(
    await sizes(
      'writing-mode:vertical-rl;width:100px;height:400px',
      '<div id="a" style="block-size:250px">' +
        '<div id="b" style="block-size:330px;inline-size:50px"></div></div>',
    ),
    [
      [330, 100, 250, 100],
      [330, 50, 330, 50],
    ],
    'a vertical flow',
  );
});

test('what is positioned in a box that clips down the columns holds no columns past it, and draws no rule in them', async () => {
  // WPT's css-break/overflow-clip-024: an \`overflow: clip\` multicol box
  // two columns of 100px tall around a box positioned 4600px tall. What
  // the box holds past the clip is cut away, so the outer columns it would
  // run on into are none: held for it, the outer container drew its red
  // rule down the gaps between them, to the right of its own box
  const { node, result } = await render(
    '<style>body{margin:0;background:#ffffff}</style>' +
      '<div style="columns:2;gap:0;column-fill:auto;' +
      'column-rule:solid #ff0000;width:100px;height:100px">' +
      '<div style="columns:2;column-fill:auto;position:relative;' +
      'overflow:clip;height:200px"><div style="position:absolute;width:100%">' +
      '<div style="height:400px"></div><div style="height:200px"></div>' +
      '<div style="break-before:column;height:4000px"></div></div></div></div>',
    400,
  );
  const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
  const strip = await pixelsIn(result.ctx, {
    x: abs.x + 100,
    y: abs.y + 50,
    width: 250,
    height: 1,
  });
  let red = 0;
  for (let i = 0; i < strip.length; i += 4) {
    if (strip[i] === 255 && strip[i + 1] === 0) red += 1;
  }
  assert.strictEqual(red, 0, 'no rule past the container');
});

test('column-rule is drawn down the gaps between the columns that hold something', async () => {
  // two columns of 80px, 40px apart: the rule on the gap's middle, 300,
  // as tall as the columns
  const blocks = (n: number) => '<div class="u"></div>'.repeat(n);
  assert.deepStrictEqual(
    await rulesIn(
      SHEET +
        `<div class="m" style="column-rule:2px solid #ff0000">${blocks(5)}</div>`,
      '#ff0000',
    ),
    [[299, 0, 2, 80]],
  );
  // three columns of 173⅓px, and only two of them with anything in: one
  // rule, on the first gap's middle at 193⅓
  assert.deepStrictEqual(
    await rulesIn(
      SHEET +
        '<div class="m" style="column-count:3;column-fill:auto;height:80px;' +
        `column-rule:2px solid #ff0000">${blocks(3)}</div>`,
      '#ff0000',
    ),
    [[192, 0, 2, 80]],
  );
  // a box that spans the columns breaks the rule: a piece above it and a
  // piece below, each as tall as its row of columns
  const spanned = await rulesIn(
    SHEET +
      '<div class="m" style="column-rule:4px solid #ff0000">' +
      blocks(4) +
      '<div style="column-span:all;height:30px"></div>' +
      blocks(4) +
      '</div>',
    '#ff0000',
  );
  assert.strictEqual(spanned.length, 2, JSON.stringify(spanned));
  assert.ok(
    spanned[0][1] + spanned[0][3] <= spanned[1][1] - 30,
    `the spanner between them: ${JSON.stringify(spanned)}`,
  );
  // nothing where the style draws nothing
  assert.deepStrictEqual(
    await rulesIn(
      SHEET +
        `<div class="m" style="column-rule:2px #ff0000">${blocks(5)}</div>`,
      '#ff0000',
    ),
    [],
  );
});

test('a multicol flex item a row stretches has columns as tall as the row', async () => {
  // WPT's css-multicol/multicol-fill-balance-029: one column, 50px wide, in
  // a flex row 100px tall, holding two boxes of 100px a break is avoided
  // in. Stretched, the container is 100px tall, and so is its column: the
  // second box goes on in a column beside the first, past the container
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:flex;width:100px;height:100px">' +
      '<div style="columns:1;width:50px;gap:0">' +
      '<div style="break-inside:avoid;height:100px"></div>' +
      '<div id="b" style="break-inside:avoid;height:100px"></div></div></div>',
  );
  const b = boxOf(view(node), 'b');
  assert.deepStrictEqual([b.x, b.y], [50, 0]);
});

test('a multicol container with a column-width is as wide as its columns, and one column at its narrowest', async () => {
  // WPT's css-multicol/multicol-width-004: at its narrowest the container
  // is one column, no wider than its content, however many `column-count`
  // allows. At its widest a column is as wide as its content where that is
  // wider than `column-width`, as Chromium, WebKit, Servo and Ladybird have it
  // (multicol-shrink-to-fit-wrappable-content): Firefox alone has 80 for the
  // first, which is what multicol-width-005 still asks for
  const { node } = await render(
    '<style>body{margin:0}article{column-gap:10px}' +
      '.n{width:min-content}.x{width:max-content}</style>' +
      ['80px', '120px', '2 80px', '2 110px']
        .flatMap((columns, i) => [
          `<article class="n" id="n${i}" style="columns:${columns}">` +
            '<div style="width:100px">a</div></article>',
          `<article class="x" id="x${i}" style="columns:${columns}">` +
            '<div style="width:100px">a</div></article>',
        ])
        .join(''),
  );
  const el = view(node);
  const widths = (which: string) =>
    [0, 1, 2, 3].map((i) => boxOf(el, `${which}${i}`).width);
  assert.deepStrictEqual(widths('n'), [80, 100, 80, 100], 'at its narrowest');
  assert.deepStrictEqual(widths('x'), [100, 120, 210, 230], 'at its widest');
});

test('a box that spans the columns from inside blocks makes the container as wide as it, and no column wider', async () => {
  // WPT's css-multicol/intrinsic-size-003, with Chrome's widths. In a box
  // with a formatting context of its own, or a transform, it spans nothing
  const { node } = await render(
    '<style>body{margin:0}article{columns:3;column-gap:10px;' +
      'width:max-content}.s{column-span:all;width:100px;height:5px}' +
      '.w{width:40px}</style>' +
      '<article id="a"><div><div><div class="s"></div></div></div></article>' +
      '<article id="b"><div class="w"></div><div style="padding:0 7px">' +
      '<div class="s"></div></div></article>' +
      '<article id="c"><div style="display:flow-root">' +
      '<div class="s"></div></div></article>' +
      '<article id="d"><div style="transform:scale(1)">' +
      '<div class="s"></div></div></article>',
  );
  const el = view(node);
  const widths = ['a', 'b', 'c', 'd'].map((id) => boxOf(el, id).width);
  assert.deepStrictEqual(widths, [100, 140, 320, 320]);
});

test('a box in one that holds the fixed boxes in it spans no columns', async () => {
  // CSS Multi-column 1, 6, and WPT's css-multicol/multicol-span-all-010 and
  // -017: in a transform or a filter it is set in its column, as in a box
  // with paint containment
  const spanned = async (style: string) => {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="columns:2;column-gap:0;column-fill:auto;width:200px;' +
        `height:100px"><div style="${style}"><div id="s" ` +
        'style="column-span:all;height:10px"></div></div></div>',
    );
    return boxOf(view(node), 's').width === 200;
  };
  assert.ok(await spanned(''));
  assert.ok(await spanned('position:relative'));
  for (const style of [
    'transform:scale(1)',
    'filter:contrast(100%)',
    'will-change:transform',
    'contain:paint',
  ]) {
    assert.ok(!(await spanned(style)), style);
  }
});

test('a transform put on a box or taken off it changes whether what it holds spans the columns', async () => {
  // WPT's css-multicol/ancestor-toggle-spanner-001: the box is a stacking
  // context and holds the absolute boxes in it either way, so a restyle in
  // place left the box in its column
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-gap:0;width:200px"><div id="a" ' +
      'style="position:relative;z-index:1;transform:none"><div id="s" ' +
      'style="column-span:all;height:10px"></div></div></div>',
  );
  const el = view(node);
  const target = findById(el.document, 'a')!;
  // of its first fragment, which is a column wide where a column holds it
  const width = () => el.elementRects(findById(el.document, 's')!)![0].width;
  assert.strictEqual(width(), 200);
  for (const [transform, wide] of [
    ['translate(0,5px)', 100],
    ['none', 200],
    ['scale(1)', 100],
  ] as const) {
    const oldValue = target.attribs.style;
    target.attribs.style = oldValue.replace(
      /transform:.*/,
      `transform:${transform}`,
    );
    await act(async () => {
      el.touchDocument([
        { type: 'attributes', target, attributeName: 'style', oldValue },
      ]);
    });
    assert.strictEqual(width(), wide, transform);
  }
});

test('a size-contained multicol container is as wide as one with nothing in it, at its narrowest and its widest', async () => {
  // WPT's css-contain/contain-size-multicol-003, whose reference is the same
  // boxes with nothing in them
  const held = '<div style="width:100px;height:100px"></div>';
  for (const width of ['min-content', 'max-content']) {
    for (const columns of ['', 'column-width:20px;', 'column-gap:5px;']) {
      const style = `font-size:10px;width:${width};column-count:3;${columns}`;
      const { node } = await render(
        `<!DOCTYPE html><div id="a" style="${style}contain:size">${held}</div>` +
          `<div id="b" style="${style}"></div>`,
      );
      const n = view(node);
      assert.strictEqual(boxOf(n, 'a').width, boxOf(n, 'b').width, style);
      await cleanup();
    }
  }
});

test('a column that overflows its container scrolls to its own far edge, whatever margin what it holds has', async () => {
  // WPT's css-multicol/multicol-overflowing-001: three columns of 100px, the
  // third past the container's end, and its block 20px short of the column's
  const { node } = await render(
    '<!DOCTYPE html><style>body{margin:0}</style>' +
      '<div id="s" style="width:200px;height:80px;overflow:auto">' +
      '<div style="columns:2;gap:0;column-fill:auto;height:50px;width:200px">' +
      '<div style="height:150px;margin-right:20px"></div></div></div>',
  );
  const n = view(node);
  const s = n.scrollStateOf(findById(n.document, 's') as never)!;
  assert.strictEqual(s.width, 300);
});

test('column-width, the columns shorthand and the gap say how many columns there are and how wide', async () => {
  const columns = async (style: string) => {
    const { node } = await render(
      SHEET +
        `<div class="m" id="m" style="${style}">` +
        '<div class="u" id="a"></div><div class="u" id="b"></div>' +
        '<div class="u" id="c"></div><div class="u" id="d"></div>' +
        '<div class="u" id="e"></div><div class="u" id="f"></div></div>',
      700,
    );
    const el = view(node);
    const out = new Set<number>();
    for (const id of 'abcdef') out.add(at(el, id, 'm')[0]);
    return { xs: [...out], width: boxOf(el, 'a').width };
  };
  // as many 150px columns as fit, 40px apart: three, of 173⅓px
  let laid = await columns('column-count:auto;column-width:150px');
  assert.strictEqual(laid.xs.length, 3, 'as many as fit');
  assert.ok(Math.abs(laid.width - 520 / 3) < 0.01, `each ${laid.width}`);
  // the fewer of the two: two columns, where four 250px ones do not fit
  laid = await columns('columns:4 250px');
  assert.deepStrictEqual(laid.xs, [0, 320], 'the fewer');
  assert.strictEqual(laid.width, 280, 'as wide as leaves the gap');
  // `normal` is an em between them
  laid = await columns('column-gap:normal');
  assert.deepStrictEqual(laid.xs, [0, 308], 'an em apart');
  assert.strictEqual(laid.width, 292, 'and that much wider');
  // WebKit's names, which Chrome still reads
  laid = await columns(
    'column-count:auto;-webkit-column-count:3;-webkit-column-gap:30px',
  );
  assert.deepStrictEqual(laid.xs, [0, 210, 420], "WebKit's names");
  // one column is the block it was
  laid = await columns('column-count:1');
  assert.deepStrictEqual(laid.xs, [0], 'one column');
  assert.strictEqual(laid.width, 600, 'all the width');
});

test('the columns shorthand takes a count and a width and no third value', async () => {
  // `columns` is `<column-width> || <column-count>` (CSS Multi-column 1,
  // 3.4): two values at most, each `auto` or one of the two, and a longhand
  // takes one. An `auto` was passed over wherever it stood and however
  // many there were, so `columns: 8 auto 6em`, which is no value, was eight
  // columns of 6em and undid the `column-count` before it
  // (css-multicol/multicol-columns-invalid-002.xht)
  const counted = async (declarations: string) => {
    const { node } = await render(
      `<div id="m" style="column-count:2;${declarations}">x</div>`,
    );
    const el = view(node);
    const style = el.computedStyle(findById(el.document, 'm')!)!;
    return `${style['column-count']} ${style['column-width']}`;
  };
  // no values of it, and the declaration before stands
  assert.strictEqual(await counted('columns:8 auto 6em'), '2 auto');
  assert.strictEqual(await counted('columns:auto auto auto'), '2 auto');
  assert.strictEqual(await counted('columns:auto 3 auto'), '2 auto');
  assert.strictEqual(await counted('column-count:auto auto'), '2 auto');
  assert.strictEqual(await counted('column-width:auto 60px'), '2 auto');
  // and the values it has
  assert.strictEqual(await counted('columns:8 auto'), '8 auto');
  assert.strictEqual(await counted('columns:auto 60px'), 'auto 60px');
  assert.strictEqual(await counted('columns:auto auto'), 'auto auto');
  assert.strictEqual(await counted('columns:60px 3'), '3 60px');
  assert.strictEqual(await counted('columns:auto'), 'auto auto');
});

metric(
  'a column break falls between the lines of a block, and leaves two at either side',
  async () => {
    // Three paragraphs of three lines: the second breaks after its second
    // line, where its third is the only one that does not fit, and one line
    // goes to the next column alone: `orphans` is kept before `widows`.
    const source = (style: string) =>
      SHEET +
      `<div class="m" id="m" style="${style}">${p('a', 3)}${p('b', 3)}` +
      `${p('c', 3)}</div>`;
    let { node } = await render(source(''), 700);
    let el = view(node);
    assert.strictEqual(boxOf(el, 'm').height, 120, 'the columns');
    assert.deepStrictEqual(
      placed(el, 'b', 'm'),
      [
        [0, 80],
        [0, 100],
        [1, 0],
      ],
      'two lines stay and one goes',
    );
    assert.deepStrictEqual(
      placed(el, 'c', 'm'),
      [
        [1, 30],
        [1, 50],
        [1, 70],
      ],
      'the last paragraph under it, its margin kept',
    );
    // its rect takes in both its pieces, as a browser's bounding rect does
    assert.deepStrictEqual(at(el, 'b', 'm'), [0, 0, 600, 120], 'its rect');
    cleanup();
    // one line may stay alone: the columns are shorter for it
    ({ node } = await render(source('orphans:1;widows:1'), 700));
    el = view(node);
    assert.strictEqual(boxOf(el, 'm').height, 110, 'shorter columns');
    assert.deepStrictEqual(
      placed(el, 'b', 'm'),
      [
        [0, 80],
        [1, 0],
        [1, 20],
      ],
      'one line stays',
    );
  },
);

metric(
  'widows take lines to the next column with them, as many as orphans leave',
  async () => {
    // Paragraphs of two, four and four lines. Three lines of the second fit
    // and one would go alone, so one more goes with it; `widows: 3` asks for
    // three, which would leave one, and gets two.
    for (const style of ['', 'widows:3']) {
      const { node } = await render(
        SHEET +
          `<div class="m" id="m" style="${style}">${p('a', 2)}${p('b', 4)}` +
          `${p('c', 4)}</div>`,
        700,
      );
      const el = view(node);
      assert.strictEqual(boxOf(el, 'm').height, 130, `the columns: ${style}`);
      assert.deepStrictEqual(
        placed(el, 'b', 'm'),
        [
          [0, 60],
          [0, 80],
          [1, 0],
          [1, 20],
        ],
        `two and two: ${style}`,
      );
      cleanup();
    }
    // and one may go alone where `widows` says so
    const { node } = await render(
      SHEET +
        `<div class="m" id="m" style="widows:1">${p('a', 2)}${p('b', 4)}` +
        `${p('c', 4)}</div>`,
      700,
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'm').height, 120, 'shorter columns');
    assert.deepStrictEqual(
      placed(el, 'b', 'm').map(([c]) => c),
      [0, 0, 0, 1],
      'three and one',
    );
  },
);

test('what a box that clips its overflow holds past the last column stays in the column that box ends in', async () => {
  // WPT's css-break/overflow-clip-014: an \`overflow-y: clip\` box two columns
  // of 100px tall around a block 1000px tall. What runs on past the clip
  // is cut away, and makes no columns after the last. Carried on past the
  // last column the flow came to, it drew its red past the container
  const { node, result } = await render(
    '<style>body{margin:0;background:#ffffff}</style>' +
      '<div style="columns:2;gap:0;width:100px;height:100px;column-fill:auto">' +
      '<div style="overflow-y:clip;height:200px">' +
      '<div style="height:1000px;background:#ff0000"></div></div></div>',
    400,
  );
  const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
  const strip = await pixelsIn(result.ctx, {
    x: abs.x + 100,
    y: abs.y + 50,
    width: 250,
    height: 1,
  });
  let red = 0;
  for (let i = 0; i < strip.length; i += 4) {
    if (strip[i] === 255 && strip[i + 1] === 0) red += 1;
  }
  assert.strictEqual(red, 0, 'nothing past the container');
});

test('what overflows a box past the last column the flow came to goes on at the top of the columns after it', async () => {
  // WPT's css-break/flexbox/multi-line-row-flex-fragmentation-093: the
  // flow's columns stop where its content does, and an item's overflow
  // runs on in the columns after, as a browser makes columns for it
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;width:100px;height:100px;gap:0;column-fill:auto">' +
      '<div style="display:flex;flex-wrap:wrap">' +
      '<div style="width:25px"></div>' +
      '<div style="width:25px;height:50px"><div id="p" style="height:210px"></div></div>' +
      '<div style="width:25px;height:100px"></div>' +
      '<div style="width:25px;height:50px"></div>' +
      '</div></div>',
  );
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(view(node), 'p') as never)?.map((p) => [
      p.x,
      p.y,
      p.height,
    ]),
    [
      [25, 0, 100],
      [75, 0, 100],
      [125, 0, 10],
    ],
  );
});

metric('a box that cannot break goes to the next column whole', async () => {
  // a paragraph that says `break-inside: avoid`, and a box that clips
  for (const whole of [
    p('b', 5, 'break-inside:avoid'),
    p('b', 5, 'page-break-inside:avoid'),
    `<p id="b" style="overflow:hidden">${text('b', 5)}</p>`,
  ]) {
    const { node } = await render(
      SHEET + `<div class="m" id="m">${p('a', 3)}${whole}${p('c', 2)}</div>`,
      700,
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'm').height, 150, 'the columns');
    assert.deepStrictEqual(at(el, 'b', 'm'), [320, 0, 280, 100], 'whole');
    assert.deepStrictEqual(at(el, 'c', 'm'), [320, 110, 280, 40], 'and next');
    cleanup();
  }
});

metric('columns no taller than the container go on past its edge', async () => {
  // a height of its own, and a `max-height`: nine lines in columns that
  // hold three, two of them beyond the container, and no line alone in one
  for (const [style, height, lines] of [
    ['height:60px', 60, [2, 3, 2, 2]],
    ['max-height:70px', 70, [3, 2, 2, 2]],
  ] as const) {
    const { node } = await render(
      SHEET +
        `<div class="m" id="m" style="${style}">${p('a', 5)}${p('b', 4)}` +
        '</div><div id="after"></div>',
      700,
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'm').height, height, style);
    const columns = [...placed(el, 'a', 'm'), ...placed(el, 'b', 'm')].map(
      ([c]) => c,
    );
    assert.deepStrictEqual(
      [0, 1, 2, 3].map((c) => columns.filter((at) => at === c).length),
      lines,
      `the lines in each column: ${style}`,
    );
    assert.strictEqual(at(el, 'after', 'm')[1], height + 30, 'what follows');
    cleanup();
  }
  // and a container taller than its content balances it all the same
  const { node } = await render(
    SHEET +
      `<div class="m" id="m" style="height:200px">${p('a', 5)}${p('b', 4)}` +
      '</div>',
    700,
  );
  const el = view(node);
  assert.deepStrictEqual(at(el, 'a', 'm'), [0, 10, 280, 100], 'one column');
  assert.deepStrictEqual(at(el, 'b', 'm'), [320, 0, 280, 80], 'the other');
});

metric(
  'a box a break falls inside is drawn a piece a column, its edges where it ends',
  async () => {
    // a padded, bordered box around two paragraphs: its top edge in the first
    // column, its bottom in the second, and no edge at the break
    const { node } = await render(
      SHEET +
        '<div class="m" id="m"><div id="w" style="padding:10px;' +
        `border:5px solid #999;background:#cde">${p('a', 4)}${p('b', 5)}` +
        `</div>${p('c', 3)}</div>`,
      700,
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'm').height, 160, 'the columns');
    assert.deepStrictEqual(at(el, 'w', 'm'), [0, 0, 600, 160], 'its rect');
    assert.deepStrictEqual(
      placed(el, 'b', 'm'),
      [
        [0, 115],
        [0, 135],
        [1, 0],
        [1, 20],
        [1, 40],
      ],
      "the second paragraph's lines",
    );
    const ops: PaintOp[] = [];
    await fillsOf(el, ops);
    const ground = parseColor('#cde');
    // each fill of its background, and the clip it was drawn under
    const pieces: number[][] = [];
    let clip: number[] | null = null;
    for (const op of ops) {
      if (op.op === 'clip') clip = [op.x, op.y, op.w, op.h];
      else if (op.op === 'fill' && op.style === ground && clip)
        pieces.push(clip);
    }
    assert.deepStrictEqual(
      pieces,
      [
        [0, 0, 280, 160],
        [320, 0, 280, 85],
      ],
      'its background, cut to each piece',
    );
    // and the paragraph's text is drawn in each column, cut to its lines
    const drawn = ops.filter((op) => op.op === 'text');
    const xs = new Set(drawn.map((op) => (op as { x: number }).x));
    assert.ok(xs.has(15) && xs.has(335), `text in both columns: ${[...xs]}`);
  },
);

metric(
  'a point between the pieces of a broken box is not over it',
  async () => {
    const { node } = await render(
      SHEET +
        `<div class="m" id="m">${p('a', 3)}${p('b', 3)}${p('c', 3)}</div>`,
      700,
    );
    const el = view(node);
    const over = (x: number, y: number) =>
      el.elementAtPoint(x, y)?.attribs.id ?? null;
    // the second paragraph is at the foot of the first column and the head
    // of the second, and its rect takes in both columns whole
    assert.strictEqual(over(100, 90), 'b', 'its first piece');
    assert.strictEqual(over(420, 10), 'b', 'its second');
    assert.strictEqual(over(100, 30), 'a', 'the paragraph above its first');
    assert.strictEqual(over(420, 60), 'c', 'the one under its second');
    assert.strictEqual(over(300, 60), 'm', 'the gap between the columns');
  },
);

test('a multicol container is as wide as its columns where its content sets its width', async () => {
  // floated, so as wide as its content: two columns of it and the gap
  const { node } = await render(
    SHEET +
      '<div class="m" id="m" style="width:auto;float:left">' +
      '<div class="u" style="width:50px"></div>' +
      '<div class="u" style="width:70px"></div></div>',
    700,
  );
  assert.strictEqual(boxOf(view(node), 'm').width, 180, 'two columns, a gap');
});

test('what is positioned in a flex box the columns cut is aligned in all of it, at its static position', async () => {
  // CSS Flexbox 4.1, a lone flex item's static position, in the box the
  // strip had; WPT's css-break/flexbox/single-line-row-flex-fragmentation-028
  const { node } = await render(
    '<style>body{margin:0} #flex{display:flex;height:200px;position:relative;align-items:flex-end}' +
      ' #flex>div{width:100px;height:100px;flex:none}</style>' +
      '<div style="width:100px;height:100px;columns:2;column-fill:auto;column-gap:0">' +
      '<div id="flex"><div id="a" style="position:absolute"></div><div></div></div></div>',
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  assert.deepStrictEqual([a.x, a.y], [50, 0], "the second column's top");
});

test('what is positioned at the end of a flex box the columns cut stands at the end of its last piece', async () => {
  // WPT's css-break/flexbox/single-line-row-flex-fragmentation-033: the
  // box is laid out in the strip, from where the strip had the flex box,
  // and is cut with it into the column the flex box ends in
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:100px;height:100px;columns:2;column-fill:auto;column-gap:0">' +
      '<div style="height:40px"></div>' +
      '<div style="display:flex;position:relative;align-items:flex-end;width:50px">' +
      '<div id="a" style="position:absolute;width:50px;height:100px"></div>' +
      '<div style="width:50px;flex:none">' +
      '<div style="contain:size;height:40px"></div>' +
      '<div style="contain:size;height:100px"></div>' +
      '</div></div></div>',
  );
  const a = boxOf(view(node), 'a');
  assert.deepStrictEqual([a.x, a.y, a.height], [50, 0, 100]);
});

test('what is out of the flow in columns stands where it would have, in its column', async () => {
  // an absolute box after the first column's last block: under it, where
  // the flow left off, and not at the head of the next column
  const { node } = await render(
    SHEET +
      '<div class="m" id="m" style="position:relative">' +
      '<div class="u" style="height:80px"></div>' +
      '<div id="x" style="position:absolute;width:20px;height:10px"></div>' +
      '<div class="u" style="height:60px" id="b"></div></div>',
    700,
  );
  const el = view(node);
  assert.deepStrictEqual(at(el, 'b', 'm'), [320, 0, 280, 60], 'the column on');
  assert.deepStrictEqual(at(el, 'x', 'm'), [0, 100, 20, 10], 'where it was');
});

test('columns run from the right in a right-to-left container', async () => {
  const { node } = await render(
    SHEET +
      '<div class="m" id="m" dir="rtl"><div class="u" id="a" ' +
      'style="height:80px"></div><div class="u" id="b" style="height:60px">' +
      '</div></div>',
    700,
  );
  const el = view(node);
  assert.deepStrictEqual(at(el, 'a', 'm'), [320, 10, 280, 80], 'the first');
  assert.deepStrictEqual(at(el, 'b', 'm'), [0, 0, 280, 60], 'to its left');
});

metric('a point in a column is over the text of the line there', async () => {
  // the paragraph's one text layout is set in two columns, and a point at
  // the second column's line is in that line, not in the one the layout
  // has at that height
  const { node } = await render(
    SHEET +
      '<div style="height:50px"></div>' +
      `<div class="m" id="m">${p('a', 3)}${p('b', 3)}${p('c', 3)}</div>`,
    700,
  );
  const el = view(node);
  const all = el.textContent();
  const word = (x: number, y: number) => {
    const at = el.textIndexAt(x, y);
    return all.slice(at, at + 3);
  };
  // `b`'s third line is at the head of the second column
  assert.strictEqual(word(321, 60), 'b 3', 'the head of the second column');
  assert.strictEqual(word(1, 140), 'b 1', 'the foot of the first');
  assert.strictEqual(word(321, 90), 'c 1', 'the paragraph under it');
  // and a point just under the first column is nearest its last line
  // still, where the layout has the paragraph's third line at that height
  assert.strictEqual(word(1, 173), 'b 2', 'under the first column');
});

metric(
  'a float that cannot be cut goes to a column with the lines beside it',
  async () => {
    // A float three lines tall that clips, at the head of a paragraph of
    // five, where two of its lines fit the column: no break falls beside the
    // float, so the columns are as tall as holds all three. A browser takes
    // the float to the next column and sets the two lines without it; this
    // moves what was laid out, and a line is as wide as the float left it.
    const { node } = await render(
      SHEET +
        `<div class="m" id="m">${p('a', 2)}<p id="b"><span id="f" ` +
        'style="float:left;width:50px;height:60px;overflow:hidden"></span>' +
        `${text('b', 5)}</p>${p('c', 1)}</div>`,
      700,
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'm').height, 120, 'the columns');
    assert.deepStrictEqual(
      placed(el, 'b', 'm').map(([c]) => c),
      [0, 0, 0, 1, 1],
      'the lines beside it stay with it',
    );
    assert.deepStrictEqual(at(el, 'f', 'm'), [0, 60, 50, 60], 'the float');
  },
);

metric(
  'a float with nothing in it is cut where the column ends, and the lines break as they would',
  async () => {
    // the same float, not clipping: two of the paragraph's lines stay and
    // three go, as without it, and the float is 40px at the foot of the first
    // column and its last 20px at the head of the second
    const { node } = await render(
      SHEET +
        `<div class="m" id="m">${p('a', 2)}<p id="b"><span id="f" ` +
        'style="float:left;width:50px;height:60px;background:#cde;' +
        'box-sizing:border-box;border-bottom:5px solid #010203"></span>' +
        `${text('b', 5)}</p>${p('c', 1)}</div>`,
      700,
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'm').height, 100, 'the columns');
    assert.deepStrictEqual(
      placed(el, 'b', 'm').map(([c]) => c),
      [0, 0, 1, 1, 1],
      'two lines and three',
    );
    assert.deepStrictEqual(at(el, 'f', 'm'), [0, 0, 370, 100], 'its rect');
    assert.deepStrictEqual(
      await piecesOf(el, '#cde'),
      [
        [0, 60, 50, 40],
        [320, 0, 50, 20],
      ],
      'its two pieces',
    );
    // each the whole float standing in its column, cut: its bottom border
    // is below the first piece, and at the foot of the second
    const border = (await fillsOf(el)).filter(
      (f) => f.style === parseColor('#010203'),
    );
    assert.deepStrictEqual(
      border.map((f) => [f.x, f.y, f.h]),
      [
        [0, 115, 5],
        [320, 15, 5],
      ],
      'its border, where the whole float has it',
    );
  },
);

metric('the pieces of a broken box move with its container', async () => {
  // a container a relative offset moves after it is laid out: the pieces
  // kept beside each broken box go with it
  const { node } = await render(
    SHEET +
      '<div class="m" id="m" style="position:relative;left:30px;top:50px">' +
      `${p('a', 3)}<p id="b" style="background:#cde">${text('b', 3)}</p>` +
      `${p('c', 3)}</div>`,
    700,
  );
  const el = view(node);
  const ops: PaintOp[] = [];
  await fillsOf(el, ops);
  const ground = parseColor('#cde');
  const pieces: number[][] = [];
  let clip: number[] | null = null;
  for (const op of ops) {
    if (op.op === 'clip') clip = [op.x, op.y, op.w, op.h];
    else if (op.op === 'fill' && op.style === ground && clip) pieces.push(clip);
  }
  assert.deepStrictEqual(
    pieces,
    [
      [30, 130, 280, 40],
      [350, 50, 280, 20],
    ],
    'each piece, where the offset put it',
  );
  assert.strictEqual(
    el.elementAtPoint(360, 60)?.attribs.id,
    'b',
    'and under the pointer there',
  );
});

metric(
  'a box that is broken at one width and not at another has no piece left over',
  async () => {
    // columns by `column-width`: two at 600px, and one at 250px, where the
    // paragraph that was in two pieces is whole again — in the same boxes,
    // which a resize lays out again and does not rebuild
    const source =
      '<style>body{margin:0;font:16px/20px sans-serif}p{margin:10px 0}' +
      '.m{column-width:200px;column-gap:40px}</style>' +
      `<div class="m" id="m">${p('a', 3)}<p id="b" style="background:#cde">` +
      `${text('b', 3)}</p>${p('c', 3)}</div>`;
    const doc = (width: number) =>
      h(
        'box',
        { style: { width, flexDirection: 'column' } },
        h(Html, { source, partial: false, 'data-testname': 'doc' }),
      );
    const result = await renderX11(doc(600), {
      width: 700,
      height: 600,
      fonts: FONTS!,
    });
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const ground = parseColor('#cde');
    const grounds = async () =>
      (await fillsOf(el))
        .filter((f) => f.style === ground)
        .map((f) => [f.x, f.y, f.w, f.h]);
    assert.strictEqual((await grounds()).length, 2, 'two pieces');
    const box = boxOf(el, 'b');
    await act(() => result.rerender(doc(250)));
    await act();
    assert.strictEqual(boxOf(el, 'b') === box, true, 'the same box');
    assert.deepStrictEqual(
      await grounds(),
      [[0, 80, 250, 60]],
      'one box, in one column',
    );
    assert.strictEqual(
      el.elementAtPoint(200, 30)?.attribs.id,
      'a',
      'and no piece of it under the pointer where one was',
    );
  },
);

metric(
  'text set straight in a multicol container goes to its columns a line at a time',
  async () => {
    const { node } = await render(
      SHEET + `<div class="m" id="m">${text('m', 7)}</div>`,
      700,
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'm').height, 80, 'the columns');
    assert.deepStrictEqual(
      placed(el, 'm', 'm').map(([c, y]) => `${c}:${y}`),
      ['0:0', '0:20', '0:40', '0:60', '1:0', '1:20', '1:40'],
      'four lines and three',
    );
  },
);

metric(
  'a repaint of part of a column draws the lines that are there',
  async () => {
    // the lines of a paragraph in two columns are not one under another: the
    // one at the head of the second column comes after two lower down
    const { node } = await render(
      SHEET +
        `<div class="m" id="m">${p('a', 3)}<p id="b" style="` +
        `text-shadow:1px 1px 2px red">${text('b', 3)}</p>${p('c', 3)}</div>`,
      700,
    );
    const el = view(node);
    const ops: PaintOp[] = [];
    await fillsOf(el, ops, { damage: { x: 0, y: 0, width: 700, height: 20 } });
    const drawn = ops.filter((op) => op.op === 'text') as {
      x: number;
      shadow?: unknown;
    }[];
    assert.ok(
      drawn.some((op) => op.x === 320 && !op.shadow),
      `the line at the head of the second column: ${JSON.stringify(drawn)}`,
    );
    // and its shadow is cast in each column the paragraph is in
    ops.length = 0;
    await fillsOf(el, ops);
    // the layout's origin in each: the two lines of the first column are
    // 80px down it, and the third is at the head of the second, 40px down
    // the layout — 120px apart, wherever a face's leading puts the origin
    const shadows = [
      ...new Set(
        ops
          .filter((op) => op.op === 'text' && op.shadow)
          .map((op) => Math.round((op as { y: number }).y)),
      ),
    ].sort((a, b) => a - b);
    assert.strictEqual(
      shadows.length,
      2,
      `a shadow in each column: ${shadows}`,
    );
    assert.strictEqual(
      shadows[1] - shadows[0],
      120,
      'each where its lines are',
    );
  },
);

test('a box with nothing in it is cut at the foot of a column and goes on in the next', async () => {
  // no line and no box for a break to fall inside, so it falls anywhere:
  // 200px of box in two columns is 100px in each
  const { node } = await render(
    SHEET +
      '<div class="m" id="m"><div id="a" style="height:200px;' +
      'background:#cde"></div></div>' +
      // and boxes of 50, 130 and 20: the second is cut after 50px
      '<div class="m" id="n"><div style="height:50px"></div>' +
      '<div id="b" style="height:130px;background:#edc"></div>' +
      '<div id="c" style="height:20px"></div></div>' +
      // a bordered one keeps its edges at its ends, and none at the cut
      '<div class="m" id="o"><div style="height:60px"></div><div id="d" ' +
      'style="height:60px;padding:10px;border:5px solid #333;' +
      'background:#dce"></div></div>',
    700,
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'm').height, 100, 'two columns of it');
  assert.deepStrictEqual(at(el, 'a', 'm'), [0, 0, 600, 100], 'its rect');
  assert.deepStrictEqual(
    await piecesOf(el, '#cde'),
    [
      [0, 0, 280, 100],
      [320, 0, 280, 100],
    ],
    'a piece a column',
  );
  assert.strictEqual(boxOf(el, 'n').height, 100, 'the second container');
  const top = boxOf(el, 'n').y;
  assert.deepStrictEqual(
    await piecesOf(el, '#edc'),
    [
      [0, top + 50, 280, 50],
      [320, top, 280, 80],
    ],
    'cut where the column ends',
  );
  assert.deepStrictEqual(at(el, 'c', 'n'), [320, 80, 280, 20], 'what follows');
  const third = boxOf(el, 'o').y;
  assert.strictEqual(boxOf(el, 'o').height, 75, 'the third');
  assert.deepStrictEqual(
    await piecesOf(el, '#dce'),
    [
      [0, third + 60, 280, 15],
      [320, third, 280, 75],
    ],
    'its padding and border, cut with it',
  );
});

metric('column-fill: auto fills each column before the next', async () => {
  // in a container with a height, a column that tall: the second
  // paragraph, one line of which fits, goes to the next whole
  let { node } = await render(
    SHEET +
      '<div class="m" id="m" style="height:100px;column-fill:auto">' +
      `${p('a', 3)}${p('b', 3)}</div>`,
    700,
  );
  let el = view(node);
  assert.deepStrictEqual(at(el, 'a', 'm'), [0, 10, 280, 60], 'the first');
  assert.deepStrictEqual(at(el, 'b', 'm'), [320, 0, 280, 60], 'the next');
  cleanup();
  // with no height there is nothing to fill a column to: one holds it all
  ({ node } = await render(
    SHEET +
      `<div class="m" id="m" style="column-fill:auto">${p('a', 3)}` +
      `${p('b', 3)}</div>`,
    700,
  ));
  el = view(node);
  assert.strictEqual(boxOf(el, 'm').height, 150, 'as tall as its content');
  assert.deepStrictEqual(at(el, 'b', 'm'), [0, 80, 280, 60], 'in one column');
  cleanup();
  // and under a `max-height` it does not reach, it is as tall as it is
  ({ node } = await render(
    SHEET +
      '<div class="m" id="m" style="max-height:100px;column-fill:auto">' +
      `${p('a', 2)}</div>`,
    700,
  ));
  assert.strictEqual(boxOf(view(node), 'm').height, 60, 'its content');
});

metric(
  'a column is no shorter than the lines orphans and widows keep together',
  async () => {
    // Two paragraphs of two lines in four columns: a quarter of the content
    // is a line and a half, and a column is the two lines `widows` keeps
    // together (as Blink balances: the tallest thing that cannot break).
    // The first paragraph, under its margin, still breaks after a line —
    // `orphans: 1` lets it — and the second is whole in the third column.
    const { node } = await render(
      SHEET +
        '<div class="m" id="m" style="column-count:4;orphans:1">' +
        `${p('a', 2)}${p('b', 2)}</div>`,
      700,
    );
    const el = view(node);
    const columns = (id: string) =>
      linesOf(el, id).map((line) =>
        Math.round((line.x - boxOf(el, 'm').x) / 160),
      );
    assert.strictEqual(boxOf(el, 'm').height, 40, 'two lines tall');
    assert.deepStrictEqual(columns('a'), [0, 1], 'a line and a line');
    assert.deepStrictEqual(columns('b'), [2, 2], 'the second, whole');
  },
);

test('the room clearance leaves is room the columns take, not a margin a break drops', async () => {
  // A float 250px tall in columns of 100px is 100px, 100px and 50px of
  // them, and a box that clears it comes under its end, half way down the
  // third: the clearance is no margin, which a break would drop and set
  // the box at the head of the second.
  const columns =
    '<style>body{margin:0}.m{width:300px;column-count:3;column-gap:0}' +
    '.f{float:left;width:15px;background:#cde}</style>';
  let { node } = await render(
    columns +
      '<div class="m" id="m" style="height:100px;column-fill:auto">' +
      '<div><div class="f" id="f" style="height:250px"></div></div>' +
      '<div id="c" style="clear:left;height:5px"></div></div>',
    400,
  );
  let el = view(node);
  assert.deepStrictEqual(
    await piecesOf(el, '#cde'),
    [
      [0, 0, 15, 100],
      [100, 0, 15, 100],
      [200, 0, 15, 50],
    ],
    'the float, a piece a column',
  );
  assert.deepStrictEqual(at(el, 'c', 'm'), [200, 50, 100, 5], 'under it');
  cleanup();
  // balanced, the columns share out all the content reaches: past a box of
  // no height, what stands out of it
  ({ node } = await render(
    columns +
      '<div class="m" id="m"><div style="height:10px"></div>' +
      '<div><div class="f" style="height:240px"></div></div>' +
      '<div style="clear:left;height:0"><div id="c" ' +
      'style="border-bottom:5px solid"></div></div></div>',
    400,
  ));
  el = view(node);
  assert.strictEqual(boxOf(el, 'm').height, 85, 'a third of 255px');
  assert.deepStrictEqual(at(el, 'c', 'm'), [200, 80, 100, 5], 'at its foot');
});

test('a box under size containment goes whole', async () => {
  // it is monolithic (CSS Containment 2, 3.1): a float of 100px in two
  // columns is not 50px in each
  const { node } = await render(
    '<style>body{margin:0}</style><div id="m" style="width:300px;' +
      'column-count:2;column-gap:0"><div id="f" style="float:left;' +
      'width:100%;height:100px;contain:size"></div></div>',
    400,
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'm').height, 100, 'as tall as the float');
  assert.deepStrictEqual(at(el, 'f', 'm'), [0, 0, 150, 100], 'in one column');
});

test('a float that outlasts the flow beside it is cut where the column ends', async () => {
  // A float 150px tall, two blocks deep, beside 50px of flow that one
  // column holds: the columns share out the float's height, and it is cut
  // at the foot of the first.
  const sheet =
    '<style>body{margin:0}.m{width:200px;column-count:2;column-gap:0}' +
    '.f{float:left;width:20px;background:#cde}.w{overflow:hidden}</style>';
  let { node } = await render(
    sheet +
      '<div class="m" id="m"><div><div><div class="f" ' +
      'style="height:150px"></div></div></div>' +
      '<div class="w" style="height:50px"></div></div>',
    300,
  );
  let el = view(node);
  assert.strictEqual(boxOf(el, 'm').height, 75, 'half the float');
  assert.deepStrictEqual(
    await piecesOf(el, '#cde'),
    [
      [0, 0, 20, 75],
      [100, 0, 20, 75],
    ],
    'a piece a column',
  );
  cleanup();
  // and one that starts where a break dropped a margin starts at the head
  // of the next column, with the box the margin was before
  ({ node } = await render(
    sheet +
      '<div class="m" id="m" style="height:60px;column-fill:auto">' +
      '<div class="w" style="height:60px;margin-bottom:20px"></div>' +
      '<div class="f" id="f" style="height:30px"></div>' +
      '<div class="w" id="b" style="height:40px"></div></div>',
    300,
  ));
  el = view(node);
  assert.deepStrictEqual(at(el, 'f', 'm'), [100, 0, 20, 30], 'the float');
  assert.deepStrictEqual(at(el, 'b', 'm'), [120, 0, 80, 40], 'beside it');
  cleanup();
  // the margin the next box's, and the float set before it: past the foot
  // of its column, which is the head of the next
  ({ node } = await render(
    sheet +
      '<div class="m" id="m" style="height:60px;column-fill:auto">' +
      '<div class="w" style="height:60px"></div>' +
      '<div class="f" id="f" style="height:30px"></div>' +
      '<div class="w" id="b" style="height:40px;margin-top:20px"></div>' +
      '</div>',
    300,
  ));
  el = view(node);
  assert.deepStrictEqual(at(el, 'f', 'm'), [100, 0, 20, 30], 'at the head');
  assert.deepStrictEqual(at(el, 'b', 'm'), [120, 0, 80, 40], 'and the box');
});

test('a float in an inline box, in a box that sets no lines, is balanced as one of the box', async () => {
  // WPT's css-multicol/multicol-fill-balance-035: a float 20px tall with
  // margins of 40px, its margin box 100px, in a span with nothing else in
  // it, in two balanced columns. The float cannot break, so the columns
  // are as tall as its margin box. The gather went past the span and never
  // came to the float, and balanced the columns as though empty, 50px
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="m" style="columns:2;width:100px;line-height:20px"><span>' +
      '<div style="float:left;width:100%;contain:size;height:20px;' +
      'margin:40px 0"></div></span></div>',
  );
  assert.strictEqual(boxOf(view(node), 'm').height, 100);
});

test('a float that holds something to break between, in a box that sets no lines, is broken as a block is', async () => {
  // css-break/float-001: a float 200px tall holding a block 160px tall,
  // which went whole and ran past the first column's foot
  const { node } = await render(
    COLS +
      '<div class="m" id="m" style="columns:2"><div id="f" style="float:left;' +
      'width:100%;height:200px"><div id="c" style="height:160px"></div>' +
      '</div></div>',
    200,
  );
  const el = view(node);
  assert.deepStrictEqual(piecesAt(el, 'c', 'm'), [
    [0, 0, 50, 100],
    [50, 0, 50, 60],
  ]);
});

metric(
  'a line set below a float is a line of its block still, and the room above it is cut',
  async () => {
    // Three lines with a float as wide as the column after the first: the
    // second is set below it. `orphans: 3` keeps the three together, and
    // they go to the second column with the float between them.
    let { node } = await render(
      '<style>body{margin:0;font:16px/25px sans-serif}</style>' +
        '<div id="m" style="width:200px;columns:2;column-gap:0;' +
        'column-fill:auto;height:100px;orphans:3;widows:1">' +
        '<div><div style="height:25px"></div><br><div id="f" ' +
        'style="float:left;width:100%;height:25px"></div>&nbsp;<br><br>' +
        '</div></div>',
      300,
    );
    let el = view(node);
    assert.deepStrictEqual(at(el, 'f', 'm'), [100, 25, 100, 25], 'the float');
    assert.deepStrictEqual(
      linesOf(el, 'm').map((line) => [line.x, line.y]),
      [
        [100, 0],
        [100, 50],
        [100, 75],
      ],
      'its lines about it',
    );
    cleanup();
    // and a line set below a float taller than the columns: the room above
    // it is the float's two columns and a half, which a break cuts and
    // does not drop, so the line comes under the float's end
    ({ node } = await render(
      '<style>body{margin:0;font:16px/25px sans-serif}</style>' +
        '<div id="m" style="width:300px;columns:3;column-gap:0;' +
        'column-fill:auto;height:100px"><div id="c">a<br><span ' +
        'style="float:left;width:100%;height:250px"></span>b</div></div>',
      400,
    ));
    el = view(node);
    assert.deepStrictEqual(
      linesOf(el, 'c').map((line) => [line.x, line.y]),
      [
        [0, 0],
        [200, 75],
      ],
      'the second line, under the float in the third column',
    );
  },
);

metric(
  'a block that goes on from a column before keeps its widows from the lines it has left',
  async () => {
    // Seven lines, three to a column. Each column counts the lines set from
    // it on: where not even all of those are as many as `widows`, it breaks
    // where it would, and where some are, as many go as leave `orphans`.
    const columns = async (style: string) => {
      const { node } = await render(
        '<style>body{margin:0;font:16px/20px sans-serif}p{margin:0}</style>' +
          '<div id="m" style="width:900px;columns:3;column-gap:0;' +
          `column-fill:auto;height:60px;${style}"><p id="p">${text('p', 7)}` +
          '</p></div>',
        1000,
      );
      const out = linesOf(view(node), 'p')
        .map((line) => line.x / 300)
        .join('');
      cleanup();
      return out;
    };
    assert.strictEqual(await columns('widows:2'), '0001122', 'two go');
    assert.strictEqual(await columns('widows:3'), '0001122', 'two stay');
    assert.strictEqual(
      await columns('widows:5'),
      '0011122',
      'five from the first column, and then as it falls',
    );
    assert.strictEqual(
      await columns('widows:4;orphans:1'),
      '0001112',
      'four cannot be had of the four left',
    );
  },
);

test('a break comes before a box only where it would gain the box room', async () => {
  const sheet =
    '<style>body{margin:0}.m{columns:2;column-gap:0;column-fill:auto;' +
    'width:200px;height:100px;margin-bottom:60px}' +
    '.c{height:120px;overflow:hidden}</style>';
  const { node } = await render(
    sheet +
      // after a border and an empty box: the next column is 10px more
      '<div class="m" id="m1"><div style="border-top:10px solid">' +
      '<div id="e1"></div><div class="c" id="c1"></div></div></div>' +
      // after an empty box and nothing else: it is at the column's head
      // already, and stays there, hanging out
      '<div class="m" id="m2"><div><div></div>' +
      '<div class="c" id="c2"></div></div></div>' +
      // all of it fits but the padding under it, of the box it ends, and
      // there is nothing in the column to break before: the padding hangs
      // out, and the box is not taken from under its border for it
      '<div class="m" id="m3" style="columns:1;width:100px">' +
      '<div style="border-top:10px solid"><div></div>' +
      '<div style="padding-bottom:50px"><div class="c" id="c3" ' +
      'style="height:90px"></div></div></div></div>' +
      // and nothing at all takes no room: the empty end of an inline box
      // broken about a block, after the block has hung out of its column,
      // is where the block ends and starts no column of its own
      '<div class="m" id="m4"><div id="o4" style="border-top:10px solid">' +
      '<span><div class="c" id="c4"></div></span></div></div>',
    300,
  );
  const el = view(node);
  assert.deepStrictEqual(at(el, 'e1', 'm1'), [0, 10, 100, 0], 'the empty box');
  assert.deepStrictEqual(at(el, 'c1', 'm1'), [100, 0, 100, 120], 'a column on');
  assert.deepStrictEqual(at(el, 'c2', 'm2'), [0, 0, 100, 120], 'where it was');
  assert.deepStrictEqual(
    at(el, 'c3', 'm3'),
    [0, 10, 100, 90],
    'under its border',
  );
  assert.deepStrictEqual(at(el, 'c4', 'm4'), [100, 0, 100, 120], 'a column on');
  assert.deepStrictEqual(at(el, 'o4', 'm4'), [0, 0, 200, 120], 'two columns');
});

test('a box that spans the columns is set across them, between rows of columns', async () => {
  // `column-span: all` (CSS Multi-column 1, 6): what comes before it is
  // balanced in columns of its own, it is set under them the container's
  // width, and what follows in columns under it. Its margins are its own:
  // they collapse with no margin of the columns' content.
  const span = (id: string, style = '') =>
    `<div id="${id}" style="column-span:all;height:30px;margin:10px 0;${style}"></div>`;
  const u = (id: string, height: number) =>
    `<div class="u" id="${id}" style="height:${height}px"></div>`;
  const { node } = await render(
    SHEET +
      `<div class="m" id="m">${u('a', 60)}${u('b', 60)}${span('s')}` +
      `${u('c', 40)}${u('d', 40)}${u('e', 40)}</div>` +
      // first, and last: its margins stay inside the container
      `<div class="m" id="n">${span('t')}${u('f', 60)}${u('g', 60)}</div>` +
      `<div class="m" id="o">${u('h', 60)}${u('i', 60)}${span('v')}</div>` +
      // two of them: the margins between them collapse
      `<div class="m" id="p">${u('j', 40)}${u('k', 40)}` +
      `${span('w', 'margin:20px 0 5px')}${span('x', 'margin:15px 0 25px')}` +
      `${u('l', 40)}</div>`,
    700,
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'm').height, 215, 'two rows and the spanner');
  assert.deepStrictEqual(at(el, 'a', 'm'), [0, 10, 280, 60], 'the first row');
  assert.deepStrictEqual(
    at(el, 'b', 'm'),
    [320, 0, 280, 60],
    'its second column',
  );
  assert.deepStrictEqual(
    at(el, 's', 'm'),
    [0, 85, 600, 30],
    'across, under it',
  );
  assert.deepStrictEqual(at(el, 'c', 'm'), [0, 135, 280, 40], 'the second row');
  assert.deepStrictEqual(
    at(el, 'd', 'm'),
    [320, 125, 280, 40],
    'balanced again',
  );
  assert.deepStrictEqual(at(el, 'e', 'm'), [320, 175, 280, 40], 'under it');
  assert.deepStrictEqual(
    at(el, 't', 'n'),
    [0, 10, 600, 30],
    'first: its margin',
  );
  assert.deepStrictEqual(
    at(el, 'f', 'n'),
    [0, 60, 280, 60],
    'and the row under',
  );
  assert.strictEqual(boxOf(el, 'n').height, 125, 'the container');
  assert.deepStrictEqual(at(el, 'v', 'o'), [0, 85, 600, 30], 'last');
  assert.strictEqual(boxOf(el, 'o').height, 125, 'its margin inside');
  assert.deepStrictEqual(
    at(el, 'w', 'p'),
    [0, 75, 600, 30],
    'the first of two',
  );
  assert.deepStrictEqual(
    at(el, 'x', 'p'),
    [0, 120, 600, 30],
    '15px on, not 20',
  );
  assert.deepStrictEqual(
    at(el, 'l', 'p'),
    [0, 185, 280, 40],
    'and what follows',
  );
});

test('column-span does nothing on a box that is not block-level', async () => {
  // an inline-block is on a line, which is in a column
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="m" style="width:400px;column-count:4;column-gap:0">' +
      '<div id="s" style="column-span:all;display:inline-block;width:80px;' +
      'height:50px"></div></div>',
    500,
  );
  const s = boxOf(view(node), 's');
  assert.deepStrictEqual([s.x, s.width], [0, 80], 'in the first column');
});

test('a box that spans the columns from inside a block breaks the block about it, and balances the row before it', async () => {
  // CSS Multi-column 1, 6: a spanner in a block in the container's flow
  // spans the container's columns, the block around it in a row before it
  // and one after it; and the columns before a spanner are balanced
  // whatever `column-fill` says (7.1). Chrome's numbers, from WPT
  // css-anchor-position/anchor-position-multicol-colspan-002: the block's
  // rect takes in its pieces in both rows
  const { node } = await render(
    '<style>body{margin:0}.m{column-count:2;column-fill:auto;' +
      'column-gap:10px;width:210px;height:100px}</style>' +
      '<div class="m" id="m"><div style="height:50px"></div>' +
      '<div id="w"><div id="a" style="margin-left:10px;width:40px">' +
      '<div style="height:10px"></div>' +
      '<div id="s" style="column-span:all;height:20px"></div>' +
      '<div id="b" style="height:30px"></div></div></div></div>' +
      // a spanner the container's child, after content of its own height
      '<div class="m" id="n"><div id="c" style="height:40px"></div>' +
      '<div id="t" style="column-span:all;height:20px"></div></div>',
    300,
  );
  const el = view(node);
  assert.deepStrictEqual(at(el, 's', 'm'), [0, 30, 210, 20], 'across, at 30');
  assert.deepStrictEqual(
    at(el, 'a', 'm'),
    [10, 20, 150, 60],
    'the block, around its pieces',
  );
  assert.deepStrictEqual(at(el, 'b', 'm'), [10, 50, 40, 30], 'under it');
  assert.strictEqual(
    COLUMN_PIECES.get(boxOf(el, 'a') as never)?.length,
    2,
    'two',
  );
  assert.deepStrictEqual(
    at(el, 't', 'n'),
    [0, 20, 210, 20],
    'under 40px balanced, not under a column of it',
  );
  assert.deepStrictEqual(at(el, 'c', 'n'), [0, 0, 210, 20], 'in both');
});

test('a box its content runs out of is its height across its pieces, the room a break leaves taken out of it', async () => {
  // Chrome's numbers, from WPT's css-break/grid/grid-item-fragmentation-017
  // as a block and as a grid item: lines of 50, 100 and 100 in a box 200
  // tall, the second pushed to the next column. The box is 100 in each of
  // two columns, and the third line runs out of it; the room the push left
  // was added to it, and it went on 50 into a third column
  const { node } = await render(
    '<style>body{margin:0}.m{columns:2;column-gap:0;width:100px;' +
      'height:100px;margin-bottom:10px}.m i{display:inline-block;' +
      'width:50px}</style>' +
      '<div class="m"><div id="b" style="line-height:0;height:200px">' +
      '<i style="height:50px"></i><i style="height:100px"></i>' +
      '<i style="height:100px"></i></div></div>' +
      '<div class="m"><div style="display:grid;grid-template-rows:200px">' +
      '<div id="g" style="line-height:0"><i style="height:50px"></i>' +
      '<i style="height:100px"></i><i style="height:100px"></i></div>' +
      '</div></div>',
    300,
  );
  const el = view(node);
  const heights = (id: string) =>
    COLUMN_PIECES.get(boxOf(el, id) as never)?.map((p) => p.height);
  assert.deepStrictEqual(heights('b'), [100, 100], 'the block');
  assert.deepStrictEqual(heights('g'), [100, 100], 'the grid item');
});

test('a block with a height of its own that spanners break takes in each row only what it holds there, and what is left in its last', async () => {
  // Chromium's: the 450px block's 200px before each spanner is balanced
  // into two columns of 100px, and its last row is the 50px left
  const { node } = await render(
    '<style>body{margin:0}.b{height:200px}.s{column-span:all;height:50px}' +
      '</style><div id="m" style="column-count:2;width:400px">' +
      '<div style="height:450px"><div class="b"></div>' +
      '<div class="s" id="s1"></div><div class="b"></div>' +
      '<div class="s" id="s2"></div><div class="b"></div></div></div>',
    400,
  );
  const el = view(node);
  const top = boxOf(el, 'm').y;
  assert.deepStrictEqual(
    [boxOf(el, 's1').y - top, boxOf(el, 's2').y - top],
    [100, 250],
  );
});

test('a forced break at a spanner in a multicol container in the columns around it breaks those columns', async () => {
  // WPT's css-multicol/spanner-fragmentation-009 to -012: a column break
  // before or after a spanner of the inner container is a break of the
  // outer columns, the inner container's own where the spanner is its
  // first box or its last, and before what comes after it otherwise
  const top = async (inner: string, before: string, after = '') => {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="columns:2;column-fill:auto;column-gap:0;width:100px;height:100px">' +
        before +
        '<div id="m" style="columns:2;column-gap:0">' +
        inner +
        '</div>' +
        after +
        '</div>',
      300,
    );
    const el = view(node);
    return [boxOf(el, 's').x, boxOf(el, 's').y];
  };
  const tall = (h: number) => `<div style="height:${h}px"></div>`;
  // first in the container: it goes to the second column
  assert.deepStrictEqual(
    await top(
      '<div id="s" style="column-span:all;break-before:column;height:60px"></div>',
      tall(50),
    ),
    [50, 0],
  );
  // after what the container holds before it
  assert.deepStrictEqual(
    await top(
      tall(40) +
        '<div id="s" style="column-span:all;break-before:column;height:50px"></div>',
      tall(30),
    ),
    [50, 0],
  );
  // a break after the spanner sends what follows it on: the spanner stays
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-fill:auto;column-gap:0;width:100px;height:100px">' +
      tall(50) +
      '<div style="columns:2;column-gap:0">' +
      '<div style="column-span:all;break-after:column;height:20px"></div>' +
      '<div id="t" style="height:100px"></div></div></div>',
    300,
  );
  const t = boxOf(view(node), 't');
  assert.deepStrictEqual(
    (COLUMN_PIECES.get(t as never) ?? []).map((p) => [p.x, p.y]),
    [
      [50, 0],
      [75, 0],
    ],
  );
});

test('a bordered block with a height of its own that a spanner breaks keeps its bottom border in its last row', async () => {
  // WPT's css-multicol/multicol-span-all-children-height-006: the 250px
  // block's top border is in its first row and its bottom border in its
  // last, which takes the 50px its first row left and the 20px border.
  // The top border counted as height taken left the last row 50px, with
  // no border
  const { node } = await render(
    '<style>body{margin:0}.b{width:100px;height:200px}</style>' +
      '<div style="column-count:2;width:400px">' +
      '<div id="c" style="height:250px;border:20px solid purple">' +
      '<div class="b"></div><div style="column-span:all;height:50px"></div>' +
      '<div class="b"></div></div></div>',
    400,
  );
  const el = view(node);
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(el, 'c') as never)?.map((p) => [p.y, p.height]),
    [
      [0, 110],
      [0, 110],
      [160, 70],
    ],
  );
});

test('a box in a spanner of a multicol container the columns around it cut is cut where those columns end, as the spanner is', async () => {
  // WPT's css-multicol/spanner-fragmentation-006: a spanner 100px tall,
  // 10px down a column of 100px, around a box as tall, cut into the 90px
  // left there and 10px at the next column's top. The spanner was cut and
  // the box in it went whole, its last 10px past the column's foot
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-fill:auto;column-gap:0;width:100px;' +
      'height:100px"><div style="columns:2;column-gap:0">' +
      '<div style="column-span:all;height:10px"></div>' +
      '<div style="column-span:all;height:100px">' +
      '<div id="g" style="height:100px"></div></div></div></div>',
  );
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(view(node), 'g') as never)?.map((p) => [
      p.x,
      p.y,
      p.height,
    ]),
    [
      [0, 10, 90],
      [50, 0, 10],
    ],
  );
});

test('a spanner comes up by the negative bottom margin of the spanner before it', async () => {
  // WPT's css-multicol/spanner-fragmentation-007: a spanner 100px tall
  // with `margin-bottom: -30px`, then one 130px tall, which starts at 70px.
  // The two margins came to the larger, 0, and the second started at 100px
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-gap:0;width:100px">' +
      '<div style="column-span:all;margin-bottom:-30px;height:100px"></div>' +
      '<div id="s" style="column-span:all;height:130px"></div></div>',
  );
  assert.strictEqual(boxOf(view(node), 's').y, 70);
});

test('a row of columns after a spanner in a multicol container in the columns around it is cut where those columns end', async () => {
  // WPT's css-multicol/spanner-fragmentation-005 and multicol-nested-017:
  // after a spanner 60px tall, 120px in two inner columns has 40px left of
  // the outer column, so 80px of it is set in two columns of 40px there
  // and the 40px left in two of 20px at the next outer column's top. The
  // row after a spanner went on past the outer column's foot uncut
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-fill:auto;column-gap:0;width:100px;' +
      'height:100px"><div style="columns:2;column-gap:0">' +
      '<div style="column-span:all;height:60px"></div>' +
      '<div id="g" style="height:120px"></div></div></div>',
  );
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(view(node), 'g') as never)?.map((p) => [
      p.x,
      p.y,
      p.width,
      p.height,
    ]),
    [
      [0, 60, 25, 40],
      [25, 60, 25, 40],
      [50, 0, 25, 20],
      [75, 0, 25, 20],
    ],
  );
});

test('an item the columns cut is as wide in each when its container is laid out again', async () => {
  // Chrome's rectangles. A vertical flow lays its frame out more than once,
  // and the second time each piece of a flex item was as wide as all of
  // them had been (WPT's css-break/flexbox/multi-line-row-flex-
  // fragmentation-057)
  const flex = 'display:flex;flex-wrap:wrap';
  const grid = 'display:grid;grid-template-columns:10px 15px';
  for (const [mode, box, a, b] of [
    ['horizontal-tb', flex, '0,0,10,100 50,0,10,50', '10,0,15,100 60,0,15,30'],
    ['vertical-lr', flex, '0,0,100,10 0,50,50,10', '0,10,100,15 0,60,30,15'],
    ['vertical-rl', flex, '0,0,100,10 50,50,50,10', '0,10,100,15 70,60,30,15'],
    ['vertical-lr', grid, '0,0,100,10 0,50,50,10', '0,10,100,15 0,60,30,15'],
  ] as const) {
    const { node } = await render(
      `<!DOCTYPE html><div style="writing-mode:${mode}"><div id="m" ` +
        'style="columns:2;gap:0;column-fill:auto;inline-size:100px;' +
        `block-size:100px"><div style="${box}">` +
        '<div id="a" style="inline-size:10px;block-size:150px"></div>' +
        '<div id="b" style="inline-size:15px;block-size:130px"></div>' +
        '</div></div></div>',
    );
    const n = view(node);
    const rects = (id: string) =>
      n.elementRects(findById(n.document, id) as never)!;
    const [m] = rects('m');
    assert.deepStrictEqual(
      ['a', 'b'].map((id) =>
        rects(id)
          .map((r) => [r.x - m.x, r.y - m.y, r.width, r.height].join())
          .join(' '),
      ),
      [a, b],
      `${mode}, ${box}`,
    );
  }
});

test('a formatting context set down under a float goes on to the next column without it', async () => {
  // WPT's css-break/class-c-breakpoint-after-float-003, and Chrome's
  // rectangles: the break falls between the float and the context, in the
  // block they are in. Beside a float it fits by, it goes with the float
  const root = (style: string) =>
    '<div id="r" style="display:flow-root;break-inside:avoid;height:100px;' +
    `${style}"></div>`;
  for (const [float, held, w, f, r] of [
    [
      'width:100%;height:5px',
      root('width:50px'),
      '0,90,50,10 50,0,50,100',
      '0,90,50,5',
      '50,0,50,100',
    ],
    [
      'width:10px;height:100px',
      root('width:40px'),
      '50,0,50,100',
      '50,0,10,100',
      '60,0,40,100',
    ],
  ] as const) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style><div style="columns:2;' +
        'gap:0;column-fill:auto;width:100px;height:100px">' +
        '<div style="height:90px"></div><div id="w">' +
        `<div id="f" style="float:left;${float}"></div>${held}</div></div>`,
    );
    const n = view(node);
    assert.deepStrictEqual(
      ['w', 'f', 'r'].map((id) =>
        n
          .elementRects(findById(n.document, id) as never)!
          .map((q) => [q.x, q.y, q.width, q.height].join())
          .join(' '),
      ),
      [w, f, r],
      float,
    );
  }
});

test('a break drops the margin of a block that breaks an inline box after another block', async () => {
  // WPT's css-break/margin-at-break-003 and -004, and the three engines'
  // rectangles: the empty start of the inline box has no border above it to
  // leave behind, so the break falls after it and the margin with it
  for (const [before, margin] of [
    ['<div style="height:70px"><div style="height:150px"></div></div>', 60],
    ['<div style="height:70px"></div>', 20],
  ] as const) {
    for (const wrap of ['', '<b>']) {
      const { node } = await render(
        '<!DOCTYPE html><style>body{margin:0}</style>' +
          '<div style="columns:2;gap:0;column-fill:auto;width:100px;' +
          `height:100px">${before}<span>${wrap}<div id="t" ` +
          `style="margin-top:${margin}px"><div style="contain:size;` +
          'height:50px"></div></div></span></div>',
      );
      const { x, y, width, height } = boxOf(view(node), 't');
      assert.deepStrictEqual([x, y, width, height], [50, 0, 50, 50], before);
    }
  }
});

test('an item a break pushes on in a flex box of a height of its own moves nothing after the box', async () => {
  // WPT's css-break/flexbox/single-line-row-flex-fragmentation-043, and the
  // three engines' rectangles: what the break left at the column's foot is
  // of the box's height, and the item runs past its content's end
  const s =
    '<div id="s" style="contain:size;width:50%;height:40px;' +
    'align-self:end"></div>';
  const t = '<div style="width:50%;height:9px"></div>';
  for (const [items, x] of [
    [s + t, 75],
    [t + s, 87.5],
  ] as const) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style>' +
        '<div style="columns:4;gap:0;column-fill:auto;width:100px;' +
        'height:100px"><div style="height:50px"></div>' +
        `<div id="f" style="display:flex;height:290px">${items}</div>` +
        '<div id="n" style="height:60px"></div></div>',
    );
    const n = view(node);
    const rects = (id: string) =>
      n
        .elementRects(findById(n.document, id) as never)!
        .map((r) => [r.x, r.y, r.width, r.height].join())
        .join(' ');
    assert.strictEqual(
      rects('f'),
      '0,50,25,50 25,0,25,100 50,0,25,100 75,0,25,40',
    );
    assert.strictEqual(rects('s'), `${x},0,12.5,40`);
    assert.strictEqual(rects('n'), '75,40,25,60');
  }
});

test('a border goes on to the next column with the first block in it, in an inline box as straight in it', async () => {
  // WPT's css-break/block-in-inline-009, and Chrome's rectangles: the empty
  // start of the inline box is nothing a break falls after while a column
  // holds the border and the block, where an empty block, and an empty inline
  // box before the block, is
  const t = '<div id="t" style="contain:size;height:60px"></div>';
  const whole = ['50,0,50,100', '50,40,50,60'];
  const parted = ['0,110,50,90 50,0,50,60', '50,0,50,60'];
  for (const [html, rects] of [
    [t, whole],
    [`<span>${t}</span>`, whole],
    [`<div><span><b>${t}</b></span></div>`, whole],
    [`<div></div>${t}`, parted],
    [`<span></span>${t}`, parted],
    [`<span>x${t}</span>`, parted],
  ] as const) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0;font-size:1px}</style>' +
        '<div style="columns:2;gap:0;column-fill:auto;width:100px;' +
        'height:200px;orphans:1;widows:1"><div style="height:110px"></div>' +
        `<div id="b" style="border-top:40px solid">${html}</div></div>`,
    );
    const n = view(node);
    assert.deepStrictEqual(
      ['b', 't'].map((id) =>
        n
          .elementRects(findById(n.document, id) as never)!
          .map((r) => [r.x, r.y, r.width, r.height].join())
          .join(' '),
      ),
      rects,
      html,
    );
  }
});

test('what fits in the first column stands in the one at the right, right to left', async () => {
  // Chrome's rectangles: it was left at the left, where it was laid out
  const place = async (html: string): Promise<Record<string, string>> => {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style><div style="' +
        'direction:rtl;columns:2;gap:0;column-fill:auto;width:100px;' +
        `height:100px">${html}</div>`,
    );
    const n = view(node);
    return Object.fromEntries(
      ['a', 'b'].flatMap((id) => {
        const el = findById(n.document, id);
        if (!el) return [];
        const rects = n.elementRects(el as never)!;
        return [
          [
            id,
            rects.map((r) => [r.x, r.y, r.width, r.height].join()).join(' '),
          ],
        ];
      }),
    );
  };
  assert.deepStrictEqual(
    await place(
      '<div id="a" style="height:50px;width:20px">' +
        '<div id="b" style="width:5px;height:5px"></div></div>',
    ),
    { a: '80,0,20,50', b: '95,0,5,5' },
  );
  // and what is positioned in it past its foot goes on at the left
  assert.deepStrictEqual(
    await place(
      '<div id="a" style="position:relative;height:100px"><div id="b" ' +
        'style="position:absolute;width:50px;top:100px;height:100px">' +
        '</div></div>',
    ),
    { a: '50,0,50,100', b: '0,0,50,100' },
  );
});

test("a multicol container's first baseline is its columns' topmost, and its last their lowest", async () => {
  // WPT's css-multicol/baseline-002, and Chrome's numbers: how far down the
  // container its baseline is, by a box of no height that sits on it
  const box = '<div style="break-inside:avoid;height:40px"></div>';
  const lines = (n: number) => '<div class="l"></div>'.repeat(n);
  const at = async (wrap: string, style: string, html: string) => {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}.l{height:20px}' +
        '.l::before{content:"";display:inline-block;height:16px}' +
        '#r{width:50px;height:0;display:inline-block}' +
        `</style><div style="line-height:0;${wrap}"><div id="r"></div>` +
        '<div id="m" style="columns:3;gap:0;column-fill:auto;width:150px;' +
        `${style}">${html}</div></div>`,
    );
    const n = view(node);
    const [r] = n.elementRects(findById(n.document, 'r') as never)!;
    const [m] = n.elementRects(findById(n.document, 'm') as never)!;
    return Math.round((r.y + r.height - m.y) * 100) / 100;
  };
  const flex = 'display:flex;align-items:';
  for (const [html, first, last] of [
    [box + lines(4), 16, 56],
    [`${box}<div>${lines(3)}</div>`, 16, 56],
    [lines(2), 16, 36],
    [`<div style="column-span:all">${lines(1)}</div>${lines(3)}`, 16, 56],
  ] as const) {
    const tall = 'height:60px';
    assert.strictEqual(await at(`${flex}baseline`, tall, html), first, html);
    assert.strictEqual(await at(`${flex}last baseline`, tall, html), last);
    assert.strictEqual(
      await at('', `display:inline-block;${tall}`, html),
      last,
    );
  }
});

test("a column's own last baseline is its last line's, though one before it reaches lower", async () => {
  // WPT's css-grid/grid-lanes/baseline/column-grid-lanes-container-
  // baseline-003c, and the three engines' place for a box beside it
  const { node } = await render(
    '<!DOCTYPE html><style>body{margin:0}.l{line-height:0}' +
      '.l::before{content:"";display:inline-block;height:16px}</style>' +
      '<div style="display:flex;align-items:last baseline">' +
      '<div id="r" class="l" style="width:50px"></div>' +
      '<div style="columns:2;gap:0;column-fill:auto;width:100px;height:60px">' +
      '<div class="l" style="height:5px"><i style="display:inline-block;' +
      'height:30px"></i></div><div class="l" style="margin-top:3px"></div>' +
      '</div></div>',
  );
  assert.strictEqual(boxOf(view(node), 'r').y, 8);
});

test('the margins of two spanners with nothing between them in the block they are in adjoin', async () => {
  // WPT's css-multicol/multicol-span-all-margin-003, and Chrome's rectangles:
  // the block has no piece between the two, where it starts and ends past them
  const spanner = (id: string, margin: string) =>
    `<div id="${id}" style="column-span:all;height:10px;${margin}"></div>`;
  const s = spanner('s', 'margin-bottom:50px');
  const t = spanner('t', 'margin-top:80px');
  for (const [html, m, w, second] of [
    [`<div id="w">${s}${t}</div>`, 100, '0,0,50,0 0,100,50,0', '0,90,100,10'],
    [
      `<div id="w"><div>${s}</div>${t}</div>`,
      150,
      '0,0,50,0 0,60,50,0 0,150,50,0',
      '0,140,100,10',
    ],
    [`<div id="w">${s}</div>${t}`, 150, '0,0,50,0 0,60,50,0', '0,140,100,10'],
    [
      `<div id="w">${s}<div></div>${t}</div>`,
      150,
      '0,0,50,0 0,60,50,0 0,150,50,0',
      '0,140,100,10',
    ],
    [
      `<div id="w">${spanner('s', 'margin-bottom:-5px')}${t}</div>`,
      95,
      '0,0,50,0 0,95,50,0',
      '0,85,100,10',
    ],
  ] as const) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style><div id="m" ' +
        `style="columns:2;gap:0;width:100px">${html}</div>`,
    );
    const n = view(node);
    const rects = (id: string) =>
      n
        .elementRects(findById(n.document, id) as never)!
        .map((r) => [r.x, r.y, r.width, r.height].join())
        .join(' ');
    assert.deepStrictEqual(
      [boxOf(n, 'm').height, rects('w'), rects('t')],
      [m, w, second],
      html,
    );
  }
});

test('a multicol item is broken between the rows its spanners part its columns into', async () => {
  // WPT's css-break/flexbox/multi-line-row-flex-fragmentation-012 and
  // single-line-column-flex-fragmentation-012 and -044, and Chrome's
  // rectangles: a row of columns 80px tall, and a spanner of 30 that no
  // break may fall inside, which goes on to the next column
  const div = (id: string, style: string, held = '') =>
    `<div id="${id}" style="${style}">${held}</div>`;
  const item = (style: string, after = '') =>
    div(
      'w',
      `width:50px;columns:2;gap:0;column-fill:auto;${style}`,
      div('a', 'height:160px') +
        div('s', 'column-span:all;height:30px;break-inside:avoid') +
        after,
    );
  for (const [box, held, w, spanner, z] of [
    [
      'display:flex;flex-direction:column',
      item('', div('b', 'height:20px')),
      '0,0,50,100 50,0,50,50',
      '50,0,50,30',
      '50,50,50,10',
    ],
    [
      'display:grid',
      item(''),
      '0,0,50,100 50,0,50,30',
      '50,0,50,30',
      '50,30,50,10',
    ],
    [
      'display:grid',
      item('padding:5px 0'),
      '0,0,50,100 50,0,50,35',
      '50,0,50,30',
      '50,35,50,10',
    ],
  ] as const) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style><div style="columns:2;' +
        'gap:0;column-fill:auto;width:100px;height:100px">' +
        `<div style="${box}">${held}` +
        `${div('z', 'height:10px;width:50px')}</div></div>`,
    );
    const n = view(node);
    const rects = (id: string) =>
      n
        .elementRects(findById(n.document, id) as never)!
        .map((r) => [r.x, r.y, r.width, r.height].join())
        .join(' ');
    assert.deepStrictEqual(
      [rects('w'), rects('s'), rects('z')],
      [w, spanner, z],
      `${box}, ${held}`,
    );
  }
});

test("a multicol container of a height of its own with a spanner in it is cut where another's columns end", async () => {
  // WPT's css-multicol/multicol-span-all-children-height-007, and Chrome's
  // rectangles: it was drawn whole, down past the first column's foot
  const div = (id: string, height: number, style = '') =>
    `<div id="${id}" style="height:${height}px;${style}"></div>`;
  const spanner = (height: number) => div('s', height, 'column-span:all');
  for (const [outer, inner, html, rects] of [
    [
      110,
      'height:270px;border:10px solid',
      div('a', 200) + spanner(50) + div('b', 240),
      {
        i: '0,0,100,110 100,0,100,110 200,0,100,70',
        a: '10,10,40,100 50,10,40,100',
        s: '110,0,80,50',
        b: '110,50,40,60 150,50,40,60 210,0,40,60 250,0,40,60',
        z: '200,70,100,5',
      },
    ],
    // one its content does not fill goes on as far as its height
    [
      100,
      'height:250px',
      div('a', 60) + spanner(20) + div('b', 20),
      {
        i: '0,0,100,100 100,0,100,100 200,0,100,50',
        s: '0,30,100,20',
        b: '0,50,50,10 50,50,50,10',
        z: '200,50,100,5',
      },
    ],
    [
      100,
      'height:120px',
      div('a', 60) + spanner(150),
      {
        i: '0,0,100,100 100,0,100,20',
        s: '0,30,100,70 100,0,100,80',
        z: '100,20,100,5',
      },
    ],
    // and one that ends in the column it starts in stays whole there
    [
      100,
      'height:80px',
      div('a', 100) + spanner(20),
      {
        i: '0,0,100,80',
        a: '0,0,50,50 50,0,50,50',
        s: '0,50,100,20',
        z: '0,80,100,5',
      },
    ],
  ] as [number, string, string, Record<string, string>][]) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style><div style="columns:2;' +
        `gap:0;column-fill:auto;width:200px;height:${outer}px">` +
        `<div id="i" style="columns:2;gap:0;${inner}">${html}</div>` +
        `${div('z', 5)}</div>`,
    );
    const n = view(node);
    const got = Object.fromEntries(
      Object.keys(rects).map((id) => [
        id,
        n
          .elementRects(findById(n.document, id) as never)!
          .map((r) => [r.x, r.y, r.width, r.height].join())
          .join(' '),
      ]),
    );
    assert.deepStrictEqual(got, rects, inner);
  }
});

test('what is positioned after a spanner in a block it breaks stands where that row of columns starts', async () => {
  // the block is in the strip as its first row has it, and the box out of
  // the flow in its second row stood from where that row had the block:
  // taken from the first, it came out at the container's top, in the row
  // before the spanner. Chrome's numbers
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="column-count:2;column-fill:auto;column-gap:0;' +
      'height:140px;width:100px"><div style="position:relative">' +
      '<div style="height:60px"></div>' +
      '<div style="column-span:all;height:5px"></div>' +
      '<div id="a" style="position:absolute;width:50px;height:200px">' +
      '</div></div></div>',
    300,
  );
  const el = view(node);
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(el, 'a') as never)?.map((p) => [
      p.x,
      p.y,
      p.width,
      p.height,
    ]),
    [
      [0, 35, 50, 105],
      [50, 35, 50, 95],
    ],
    'under the spanner, in its row',
  );
});

test('what comes after a spanner in a block it is in is laid out, in a first layout with nothing broken before it', async () => {
  // a box a spanner is in is laid out once a row of columns, and was kept
  // from the row before where no layout had broken anything yet: the
  // block after the spanner was never laid out, and the container was as
  // tall as the spanner (WPT css-break/out-of-flow-in-multicolumn-006).
  // The flag is the process's, so a test before this one sets it
  columned.any = false;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="m" style="column-count:2;column-gap:0;width:100px">' +
      '<div><div style="column-span:all;height:5px"></div>' +
      '<div id="b" style="height:60px"></div></div></div>',
    300,
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'm').height, 35, 'the spanner and 30 under it');
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(el, 'b') as never)?.map((p) => [
      p.x,
      p.y,
      p.width,
      p.height,
    ]),
    [
      [0, 5, 50, 30],
      [50, 5, 50, 30],
    ],
    'the block, balanced in two columns under the spanner',
  );
});

test('a row of a flex box a break grew ends under its item’s margin, and its items end where their own heights do', async () => {
  // WPT's css-break/flexbox/single-line-row-flex-fragmentation-041, and
  // Chrome's rectangles: the box, the item beside the one that grew, and
  // what comes after the box
  const pushed =
    '<div style="height:50px"></div>' +
    '<div style="height:60px;break-inside:avoid"></div>';
  for (const [display, margin, held, beside, rects] of [
    // stretched to the row, which the margin is in
    [
      'flex',
      40,
      pushed,
      '',
      '0,0,50,100 50,0,50,100 | 25,0,25,100 75,0,25,100 | 100,0,50,10',
    ],
    [
      'flex;flex-wrap:wrap',
      40,
      pushed,
      '',
      '0,0,50,100 50,0,50,100 | 25,0,25,100 75,0,25,100 | 100,0,50,10',
    ],
    // where nothing pushed the content on, the margin is where it was
    [
      'flex',
      40,
      '<div style="height:110px"></div>',
      '',
      '0,0,50,100 50,0,50,50 | 25,0,25,100 75,0,25,50 | 50,50,50,10',
    ],
    // a height of its own is not stretched
    [
      'flex',
      40,
      pushed,
      'align-self:flex-start;height:130px',
      '0,0,50,100 50,0,50,100 | 25,0,25,100 75,0,25,30 | 100,0,50,10',
    ],
    // and one at the row's end is where the uncut row has it
    [
      'flex;align-items:flex-end',
      40,
      pushed,
      'height:30px',
      '0,0,50,100 50,0,50,100 | 75,20,25,30 | 100,0,50,10',
    ],
    // a grid's row is its track, which leaves the margin out
    [
      'grid;grid-template-columns:25px 25px',
      40,
      pushed,
      '',
      '0,0,50,100 50,0,50,60 | 25,0,25,100 75,0,25,60 | 50,60,50,10',
    ],
  ] as const) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style><div style="columns:4;' +
        'gap:0;column-fill:auto;width:200px;height:100px">' +
        `<div id="a" style="display:${display}">` +
        `<div style="width:25px;margin-bottom:${margin}px">${held}</div>` +
        `<div id="e" style="width:25px;${beside}"></div></div>` +
        '<div id="f" style="height:10px"></div></div>',
    );
    const n = view(node);
    assert.strictEqual(
      ['a', 'e', 'f']
        .map((id) =>
          n
            .elementRects(findById(n.document, id) as never)!
            .map((r) => [r.x, r.y, r.width, r.height].join())
            .join(' '),
        )
        .join(' | '),
      rects,
      `${display} ${beside}`,
    );
  }
});

test('a forced break after an item beside another belongs to the row, and goes out to the row around its grid', async () => {
  // Chrome's numbers, from WPT's css-break/grid/grid-item-fragmentation-047:
  // a nested grid in the outer grid's first row holds two items side by
  // side, the first `break-after: column`. That break is after the row,
  // and the nested grid's last row is its last, so it is the outer row's:
  // the second outer row starts the second column. Taken for a break
  // before the item beside it, at the nested grid's top, it was none, and
  // the second row was cut across both columns
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-gap:0;column-fill:auto;width:100px;' +
      'height:100px"><div style="display:grid;' +
      'grid-template-rows:50px 100px"><div style="display:grid;' +
      'grid-template-columns:auto auto"><div style="break-after:column">' +
      '</div><div></div></div><div id="b"></div></div></div>',
    300,
  );
  const el = view(node);
  const b = boxOf(el, 'b');
  assert.deepStrictEqual(
    [b.x, b.y, b.width, b.height],
    [50, 0, 50, 100],
    'the second row, whole in the second column',
  );
  assert.strictEqual(COLUMN_PIECES.get(b as never), undefined, 'not cut');
});

metric(
  'a multicol container with spanners, in another’s columns, is cut where they end, and so is a spanner a column’s foot falls in',
  async () => {
    // as Chromium has it: three spanners, 60, 60 and 80px, fill two columns
    // 100px tall, the second cut at the first column's foot
    const { node, result } = await render(
      '<style>body{margin:0;background:#ffffff}.s{column-span:all;' +
        'background:#00ff00}</style>' +
        '<div style="columns:2;width:100px;height:100px;column-fill:auto;' +
        'column-gap:0;background:#ff0000"><div style="columns:2;column-gap:0">' +
        '<div class="s" style="height:60px"></div>' +
        '<div class="s" id="cut" style="height:60px"></div>' +
        '<div class="s" style="height:80px"></div></div></div>',
    );
    const pieces = (
      COLUMN_PIECES.get(boxOf(view(node), 'cut') as never) ?? []
    ).map((p) => [p.width, p.height]);
    assert.deepStrictEqual(pieces, [
      [50, 40],
      [50, 20],
    ]);
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    for (const [x, y] of [
      [25, 10],
      [25, 90],
      [75, 10],
      [75, 95],
    ]) {
      const [r, g] = await pixelsIn(result.ctx, {
        x: abs.x + x,
        y: abs.y + y,
        width: 1,
        height: 1,
      });
      assert.deepStrictEqual([r, g], [0, 255], `${x}, ${y}`);
    }
  },
);

test('what is positioned in a spanner of a multicol container the columns about it cut is laid out against its whole containing block and cut by those columns', async () => {
  // WPT's css-break/out-of-flow-in-multicolumn-077 to -080: the spanner is
  // cut at the outer column's foot, 60px in the first and 100px in the
  // second, and what is positioned in it, of its full 160px, with it
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;height:100px;width:100px;column-fill:auto;' +
      'column-gap:0"><div style="height:40px"></div>' +
      '<div style="columns:2;width:50px;column-fill:auto;column-gap:0">' +
      '<div style="position:relative;column-span:all;height:160px">' +
      '<div id="a" style="position:absolute;top:0;bottom:0;width:50px">' +
      '</div></div></div></div>',
  );
  const a = boxOf(view(node), 'a');
  assert.deepStrictEqual(
    (COLUMN_PIECES.get(a as never) ?? []).map((p) => [
      p.x,
      p.y,
      p.width,
      p.height,
    ]),
    [
      [0, 40, 50, 60],
      [50, 0, 50, 100],
    ],
  );
});

test('what is positioned in a box that spans the columns, and in nothing in it, is positioned in the container', async () => {
  // CSS Multi-column 1, 6: a spanner's containing block is the multicol
  // container, past the boxes it is laid out through; and its offset
  // parent with it, as Blink has it (WPT css-anchor-position/
  // anchor-position-multicol-colspan-001)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="m" style="position:relative;column-count:2;column-gap:10px;' +
      'width:210px"><div style="height:40px"></div>' +
      '<div style="position:relative"><div style="column-span:all;height:20px">' +
      '<div id="t" style="position:absolute;top:5px;left:0;width:10px;' +
      'height:10px"></div></div></div></div>',
    300,
  );
  const el = view(node);
  assert.deepStrictEqual(at(el, 't', 'm'), [0, 5, 10, 10], "the container's");
  const offset = el.offsetRect(findById(el.document, 't')!)!;
  assert.strictEqual(offset.parent, findById(el.document, 'm'));
  assert.deepStrictEqual([offset.x, offset.y], [0, 5]);
});

test('what is positioned in a block a spanner breaks is laid out against all of it and cut into the columns of both rows', async () => {
  // Each row's content goes on down the strip from the row before's, as
  // Blink's flow thread goes on past a spanner, so a block a spanner
  // breaks is one block there (WPT css-anchor-position/
  // anchor-position-multicol-015, in horizontal writing): a box
  // positioned in it, `height: 100%`, is as tall as both its pieces, and
  // set beside its anchor wherever the columns took the anchor
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:5;gap:0;width:100px;height:100px">' +
      '<div style="height:90px"></div>' +
      '<div id="w" style="position:relative"><div style="height:90px"></div>' +
      '<div id="a" style="anchor-name:--a;width:10px;height:90px"></div>' +
      '<div style="height:130px"></div>' +
      '<div id="t" style="position:absolute;position-anchor:--a;' +
      'position-area:right center;width:10px;height:100%"></div>' +
      '<div style="column-span:all;height:10px"></div>' +
      '<div style="height:50px"></div></div></div>' +
      // and a box of no size where a row before a spanner ends stays at the
      // end of that row, its offsets from its block's first piece (WPT's
      // anchor-position-multicol-colspan-001, a box with no anchor)
      '<div id="m" style="position:relative;columns:2;column-fill:auto;' +
      'gap:10px;width:210px;height:100px"><div style="height:40px"></div>' +
      '<div id="v" style="position:relative">' +
      '<div style="column-span:all;height:20px"></div>' +
      '<div id="u" style="position:absolute"></div>' +
      '</div></div>',
    300,
  );
  const el = view(node);
  const pieces = (id: string) =>
    COLUMN_PIECES.get(boxOf(el, id) as never)?.map((p) => [
      p.x,
      p.y,
      p.width,
      p.height,
    ]);
  assert.deepStrictEqual(pieces('a'), [
    [40, 20, 10, 60],
    [60, 0, 10, 30],
  ]);
  assert.deepStrictEqual(
    pieces('t'),
    [
      [50, 20, 10, 60],
      [70, 0, 10, 30],
    ],
    'beside each piece',
  );
  const offset = el.offsetRect(findById(el.document, 'u')!)!;
  assert.strictEqual(offset.parent, findById(el.document, 'v'));
  assert.deepStrictEqual([offset.x, offset.y], [0, 0]);
});

test('a container as wide as its content is no narrower than a box that spans its columns', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="m" style="float:left;column-count:2;column-gap:40px">' +
      '<div id="a" style="width:50px;height:20px"></div>' +
      '<div id="s" style="column-span:all;width:300px;height:10px"></div>' +
      '<div style="width:70px;height:20px"></div></div>',
    700,
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'm').width, 300, 'as wide as the spanner');
  assert.strictEqual(boxOf(el, 'a').x, 0, 'its columns from its edge');
});

metric(
  'columns that can be no taller break a block where they must, orphans or not',
  async () => {
    // A container 150px tall with a spanner across its middle: the row under
    // it has 30px, which is one line under the paragraph's margin and one
    // line a column after it. `orphans: 2` cannot be had, and is not waited
    // for in a column that overflows.
    const { node } = await render(
      SHEET +
        `<div class="m" id="m" style="height:150px">${p('a', 6)}` +
        '<div style="column-span:all;height:30px;margin:10px 0"></div>' +
        `${p('b', 6)}</div>`,
      700,
    );
    const el = view(node);
    assert.deepStrictEqual(
      placed(el, 'b', 'm'),
      [
        [0, 130],
        [1, 120],
        [2, 120],
        [3, 120],
        [4, 120],
        [5, 120],
      ],
      'a line a column',
    );
  },
);

test('a break takes the room it leaves from a box of a height of its own, and what follows starts where that ends', async () => {
  // Chrome's rectangles, in which #a goes on whole to the second column
  const place = async (cb: string, a: number): Promise<string[]> => {
    const { node } = await render(
      '<style>body{margin:0}</style><div style="columns:4;gap:0;' +
        `column-fill:auto;width:400px;height:100px"><div id="cb" ` +
        `style="${cb}"><div style="contain:size;height:50px;flex:none">` +
        `</div><div id="a" style="contain:size;height:${a}px;flex:none">` +
        '</div></div><div id="z" style="height:10px"></div></div>',
    );
    const n = view(node);
    return ['cb', 'a', 'z'].map((id) =>
      n
        .elementRects(findById(n.document, id) as never)!
        .map((r) => [r.x, r.y, r.width, r.height].join())
        .join(' '),
    );
  };
  for (const box of ['', 'display:flex;flex-direction:column;']) {
    for (const [style, a, second, z] of [
      ['height:140px', 90, 40, '100,40,100,10'],
      ['height:150px', 90, 50, '100,50,100,10'],
      ['max-height:140px', 90, 40, '100,40,100,10'],
      ['max-height:150px', 90, 50, '100,50,100,10'],
      ['max-height:300px', 90, 90, '100,90,100,10'],
      ['max-height:200px', 150, 100, '200,0,100,10'],
      ['min-height:180px', 90, 90, '100,90,100,10'],
      // what is over its `max-height` before any break as well
      ...(box ? [] : [['max-height:180px', 150, 80, '100,80,100,10'] as const]),
    ] as const) {
      assert.deepStrictEqual(
        await place(box + style, a),
        [`0,0,100,100 100,0,100,${second}`, `100,0,100,${a}`, z],
        box + style,
      );
    }
  }
  // what one holds past its own end is no box after it, which starts
  // sooner (WPT's css-break/flexbox/auto-block-size-with-max-block-size-
  // dynamic): #e goes on to a column of its own
  const { node: over } = await render(
    '<!DOCTYPE html><style>body{margin:0}#o div{break-inside:avoid}</style>' +
      '<div style="columns:2;gap:0;column-fill:auto;width:100px;' +
      'height:100px"><div style="height:74px"></div>' +
      '<div id="o" style="height:60px"><div style="height:20px"></div>' +
      '<div style="height:20px"></div><div style="height:42px"></div>' +
      '<div id="d" style="height:20px"></div>' +
      '<div id="e" style="height:20px"></div></div></div>',
  );
  assert.deepStrictEqual(
    ['d', 'e'].map((id) => {
      const doc = view(over);
      const [r] = doc.elementRects(findById(doc.document, id) as never)!;
      return [r.x, r.y, r.width, r.height].join();
    }),
    ['50,62,50,20', '100,0,50,20'],
  );
  // the lines of one, and a box after it that is cut
  const { node } = await render(
    '<!DOCTYPE html><style>body{margin:0}i{display:inline-block;width:25px}' +
      '</style><div style="columns:4;gap:0;column-fill:auto;width:400px;' +
      'height:100px;line-height:0"><div id="a" style="height:110px">' +
      '<i style="height:80px"></i><br><i style="height:30px"></i></div>' +
      '<div id="b" style="height:95px"></div></div>',
  );
  const n = view(node);
  assert.deepStrictEqual(
    ['a', 'b'].map((id) =>
      n
        .elementRects(findById(n.document, id) as never)!
        .map((r) => [r.x, r.y, r.width, r.height].join()),
    ),
    [
      ['0,0,100,100', '100,0,100,10'],
      ['100,10,100,90', '200,0,100,5'],
    ],
  );
});

test('a box of a height of its own is as tall for a margin or a gap a break in it drops', async () => {
  // Chrome's rectangles, and WPT's css-break/flexbox/multi-line-row-flex-
  // fragmentation-074: the box ended where its content did after the break
  const b = (style: string, margin: number, height: number) =>
    `<div id="b" style="${style}"><div style="height:80px"></div>` +
    `<div id="c" style="margin-top:${margin}px;height:${height}px"></div>` +
    '</div>';
  const z = '<div id="z" style="height:10px"></div>';
  for (const [html, rects] of [
    [
      b('height:150px', 40, 20) + z,
      { b: '0,0,50,100 50,0,50,50', c: '50,0,50,20', z: '50,50,50,10' },
    ],
    [
      b('height:150px;display:grid;align-content:space-between', 0, 30) + z,
      { b: '0,0,50,100 50,0,50,50', c: '50,0,50,30', z: '50,50,50,10' },
    ],
    // and fills the columns after to where its height ends, and so does one
    // around it
    [
      `<div id="o" style="height:330px">${b('height:310px', 200, 30)}${z}` +
        '</div><div id="y" style="height:6px"></div>',
      {
        o: '0,0,50,100 50,0,50,100 100,0,50,100 150,0,50,30',
        b: '0,0,50,100 50,0,50,100 100,0,50,100 150,0,50,10',
        c: '50,0,50,30',
        z: '150,10,50,10',
        y: '150,30,50,6',
      },
    ],
    // one under a max-height is as tall as what it holds comes to
    [
      b('max-height:160px', 40, 40) + z,
      { b: '0,0,50,100 50,0,50,40', c: '50,0,50,40', z: '50,40,50,10' },
    ],
  ] as [string, Record<string, string>][]) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style><div style="columns:2;' +
        `gap:0;column-fill:auto;width:100px;height:100px">${html}</div>`,
    );
    const n = view(node);
    const got = Object.fromEntries(
      Object.keys(rects).map((id) => [
        id,
        n
          .elementRects(findById(n.document, id) as never)!
          .map((r) => [r.x, r.y, r.width, r.height].join())
          .join(' '),
      ]),
    );
    assert.deepStrictEqual(got, rects, html);
  }
});

metric(
  'what overflows a box of a height of its own shows in the columns after, where a clip across lets it',
  async () => {
    // WPT's css-break/grid/grid-lanes/overflow-clip-005: the box ends in the
    // second column, and what it holds goes on into the third, clipped at the
    // column's sides there as in the first
    const { result } = await render(
      '<!DOCTYPE html><style>body{margin:0;background:#fff}' +
        '.k{height:60px;width:70px;background:#00ff00}' +
        '.k+.k{break-before:column}</style><div style="columns:2;gap:0;' +
        'column-fill:auto;width:100px;height:100px"><div style="height:180px;' +
        'overflow-x:clip"><div class="k"></div><div class="k"></div>' +
        '<div class="k"></div></div></div>',
    );
    await act();
    await expectPixel(result.ctx, 45, 30, '#00ff00');
    await expectPixel(result.ctx, 95, 30, '#00ff00');
    await expectPixel(result.ctx, 125, 30, '#00ff00');
    await expectPixel(result.ctx, 145, 30, '#00ff00');
    await expectPixel(result.ctx, 155, 30, '#ffffff');
  },
);

test("what overflows a box from under its column's foot starts as far down the next column as that", async () => {
  // WPT's css-break/grid/grid-lanes/row-multi-lane-fragmentation-014, and
  // Chrome's rectangles for #b and #c
  const { node } = await render(
    '<!DOCTYPE html><style>body{margin:0}</style><div style="columns:2;' +
      'gap:0;column-fill:auto;width:100px;height:100px">' +
      '<div style="display:flex;height:100px"><div style="width:50px;' +
      'height:100px"><div style="height:100px"></div><div id="b" ' +
      'style="height:30px"></div><div id="c" style="height:50px"></div>' +
      '</div></div></div>',
  );
  const n = view(node);
  assert.deepStrictEqual(
    ['b', 'c'].map((id) =>
      n
        .elementRects(findById(n.document, id) as never)!
        .map((r) => [r.x, r.y, r.width, r.height].join())
        .join(' '),
    ),
    ['50,0,50,30', '50,30,50,50'],
  );
  // and in a table's cell, as far down as it is (WPT's css-break/table/
  // section-with-overflow-002)
  const { node: table } = await render(
    '<!DOCTYPE html><style>body{margin:0}</style><div style="columns:4;' +
      'gap:0;column-fill:auto;width:100px;height:100px">' +
      '<div style="display:table;width:100%"><div style="height:40px">' +
      '<div style="height:280px"></div><div id="d" style="height:80px">' +
      '</div></div></div></div>',
  );
  const t = view(table);
  assert.deepStrictEqual(
    t
      .elementRects(findById(t.document, 'd') as never)!
      .map((r) => [r.x, r.y, r.width, r.height].join()),
    ['50,80,25,20', '75,0,25,60'],
  );
});

test("an item of a height of its own in a column flex box's line ends sooner by the room a break in it leaves", async () => {
  // WPT's css-break/flexbox/multi-line-column-flex-fragmentation-014, and
  // Chrome's rectangles
  const div = (id: string, style: string, held = '') =>
    `<div id="${id}" style="width:25px;${style}">${held}</div>`;
  const solid = (height: number) =>
    `<div style="contain:size;height:${height}px"></div>`;
  for (const [height, html, rects] of [
    [
      200,
      div('a', 'height:110px', solid(80) + solid(30)) +
        div('b', 'height:90px') +
        div('c', 'height:110px', solid(30) + solid(80)) +
        div('d', 'height:90px'),
      {
        a: '0,0,25,100 50,0,25,10',
        b: '50,10,25,90',
        c: '25,0,25,100 75,0,25,10',
        d: '75,10,25,90',
      },
    ],
    // one of no height of its own holds all it holds
    [
      200,
      div('a', '', solid(80) + solid(30)) +
        div('b', 'height:90px') +
        div('c', 'height:110px', solid(30) + solid(80)) +
        div('d', 'height:90px'),
      {
        a: '0,0,25,100 50,0,25,30',
        b: '50,30,25,70 100,0,25,20',
        c: '25,0,25,100 75,0,25,10',
        d: '75,10,25,90',
      },
    ],
    [
      300,
      div('a', 'height:110px', solid(80) + solid(30)) +
        div('b', 'height:90px', solid(70) + solid(20)) +
        div('c', 'height:100px') +
        div('d', 'height:50px'),
      {
        a: '0,0,25,100 50,0,25,10',
        b: '50,10,25,90',
        c: '100,0,25,100',
        d: '25,0,25,50',
      },
    ],
  ] as [number, string, Record<string, string>][]) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style><div style="columns:3;' +
        'gap:0;column-fill:auto;width:150px;height:100px"><div style="' +
        'display:flex;flex-direction:column;flex-wrap:wrap;' +
        `height:${height}px">${html}</div></div>`,
    );
    const n = view(node);
    const got = Object.fromEntries(
      Object.keys(rects).map((id) => [
        id,
        n
          .elementRects(findById(n.document, id) as never)!
          .map((r) => [r.x, r.y, r.width, r.height].join())
          .join(' '),
      ]),
    );
    assert.deepStrictEqual(got, rects, html);
  }
});

test('a forced break after a box of a height of its own that ends at the top of a column makes no other', async () => {
  // WPT's css-break/flexbox/single-line-column-flex-fragmentation-038
  const { node } = await render(
    '<style>body{margin:0}</style><div style="columns:4;gap:0;' +
      'column-fill:auto;width:400px;height:100px"><div style="display:flex;' +
      'flex-flow:column"><div id="a" style="height:100px">' +
      '<div style="height:50px"></div>' +
      '<div style="height:10px;break-before:column"></div></div>' +
      '<div id="b" style="height:50px;margin-top:10px;' +
      'break-before:column"></div></div></div>',
  );
  const n = view(node);
  const b = n.elementRect(findById(n.document, 'b') as never)!;
  assert.deepStrictEqual([b.x, b.y, b.width, b.height], [100, 10, 100, 50]);
});

test('a box of a height of its own is as tall in a column as what cannot break in it, and what is left of it goes on in the next', async () => {
  // WPT's css-break/monolithic-overflow-005 and tall-line-in-short-
  // fragmentainer-002, and Chrome's rectangles
  const div = (id: string, style: string, held = '') =>
    `<div id="${id}" style="${style}">${held}</div>`;
  const solid = (id: string, height: number) =>
    div(id, `contain:size;height:${height}px`);
  const a = solid('a', 80);
  const b = solid('b', 30);
  const cases: [string, string, string, string][] = [
    [
      div('w', 'height:100px', solid('a', 300) + solid('b', 100)),
      '0,0,50,100',
      '50,0,50,100',
      '',
    ],
    [
      div('w', 'height:100px', a + b),
      '0,0,50,80 50,0,50,20',
      '50,0,50,30',
      '50,20,50,5',
    ],
    [
      div('w', 'min-height:100px', a + solid('b', 10)),
      '0,0,50,80 50,0,50,20',
      '50,0,50,10',
      '50,20,50,5',
    ],
    [
      div('w', 'height:200px', a + b),
      '0,0,50,80 50,0,50,60 100,0,50,60',
      '50,0,50,30',
      '150,0,50,5',
    ],
    [
      div('w', 'height:200px', div('p', 'height:20px') + a + b),
      '0,0,50,60 50,0,50,80 100,0,50,60',
      '100,0,50,30',
      '150,0,50,5',
    ],
    [
      div('w', 'height:100px', div('v', 'height:90px', a) + b),
      '0,0,50,80 50,0,50,20',
      '50,10,50,30',
      '50,20,50,5',
    ],
    [div('w', '', a + b), '0,0,50,80 50,0,50,30', '50,0,50,30', '50,30,50,5'],
    [div('w', 'height:70px', a), '0,0,50,70', '', '50,0,50,5'],
  ];
  const got: string[][] = [];
  for (const [html, , , after] of cases) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style><div style="columns:4;' +
        `gap:0;column-fill:auto;width:200px;height:60px">${html}` +
        `${after ? div('z', 'height:5px') : ''}</div>`,
    );
    const n = view(node);
    const rects = (id: string) => {
      const el = findById(n.document, id);
      return (el ? n.elementRects(el as never)! : [])
        .map((r) => [r.x, r.y, r.width, r.height].join())
        .join(' ');
    };
    got.push([html, rects('w'), rects('b'), rects('z')]);
  }
  assert.deepStrictEqual(got, cases);
});

test('a positioned box no break may fall inside of stays in its column whole', async () => {
  // Chrome's rectangles: `break-inside: avoid` keeps none whole, and
  // neither does `overflow: clip`
  for (const [style, rects] of [
    ['contain:size', [[0, 60, 50, 70]]],
    ['overflow:hidden', [[0, 60, 50, 70]]],
    ['overflow:auto', [[0, 60, 50, 70]]],
    [
      'overflow:clip',
      [
        [0, 60, 50, 40],
        [100, 0, 50, 30],
      ],
    ],
    [
      'break-inside:avoid',
      [
        [0, 60, 50, 40],
        [100, 0, 50, 30],
      ],
    ],
  ] as const) {
    const { node } = await render(
      '<style>body{margin:0}</style><div style="columns:4;column-gap:0;' +
        'column-fill:auto;width:400px;height:100px">' +
        '<div style="position:relative;height:300px"><div id="a" ' +
        `style="position:absolute;top:60px;width:50px;height:70px;${style}">` +
        '<div style="height:30px"></div></div></div></div>',
    );
    const n = view(node);
    assert.deepStrictEqual(
      n
        .elementRects(findById(n.document, 'a') as never)!
        .map((r) => [r.x, r.y, r.width, r.height]),
      rects,
      style,
    );
  }
});

test('what is positioned past a spanner in a vertical flow makes the row before it no taller', async () => {
  // WPT's css-anchor-position/anchor-position-multicol-017: the frame is put
  // in its place after its columns are laid out, and the rows the spanner
  // parts stayed where they were, so the box was taken for the first row's
  const boxes = async (mode: string, from: number) => {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style>' +
        // away from the corner, where nothing would be moved
        `<div style="height:${from}px"></div><div style="writing-mode:` +
        `${mode};columns:5;gap:0;width:100px;height:100px">` +
        '<div style="position:relative"><div style="block-size:50px"></div>' +
        '<div style="column-span:all;block-size:10px"></div>' +
        '<div id="d" style="block-size:400px"></div><div id="p" style="' +
        'position:absolute;inline-size:10px;block-size:90px;' +
        'inset-block-start:150px"></div></div></div>',
    );
    const n = view(node);
    return ['d', 'p'].map((id) =>
      n
        .elementRects(findById(n.document, id) as never)!
        .map((r) =>
          mode === 'horizontal-tb'
            ? [r.x, r.y - from, r.width, r.height].join()
            : [r.y - from, 100 - r.x - r.width, r.height, r.width].join(),
        )
        .join(' '),
    );
  };
  const want = await boxes('horizontal-tb', 30);
  assert.strictEqual(want[1], '20,40,10,60 40,20,10,30');
  assert.deepStrictEqual(await boxes('vertical-rl', 30), want);
});

test('what is positioned in a block that ends before a spanner goes on in columns beside the last of its row, and is not taken for the row after', async () => {
  // WPT's css-multicol/column-balancing-with-span-and-oof-001 and -002, and
  // Chrome's rectangles for the rest
  const at = (style: string) =>
    `<div id="a" style="position:absolute;width:10px;${style}"></div>`;
  const tall = '<div style="height:100px"></div>';
  const spanner = '<div style="column-span:all;height:10px"></div>';
  const block = (held: string) =>
    `<div id="r" style="position:relative">${held}</div>`;
  const after = '<div id="z" style="height:100px"></div>';
  for (const [html, r, a, z] of [
    [
      block(tall + at('top:0;height:200px')) + spanner + after,
      '0,0,50,100',
      '0,0,10,100 50,0,10,100',
      '0,110,50,100',
    ],
    [
      block(tall + at('height:100px')) + spanner + after,
      '0,0,50,100',
      '50,0,10,100',
      '0,110,50,100',
    ],
    [
      block(tall + at('top:0;height:300px')) + spanner + after,
      '0,0,50,100',
      '0,0,10,150 50,0,10,150',
      '0,160,50,100',
    ],
    [
      block(tall + at('top:0;height:120px')) + spanner + after,
      '0,0,50,60 50,0,50,40',
      '0,0,10,60 50,0,10,60',
      '0,70,50,100',
    ],
    // one the spanner breaks holds what is positioned in it in both rows
    [
      block(tall + at('top:0;height:200px') + spanner + tall),
      '0,0,50,100 0,110,50,100',
      '0,0,10,100 0,110,10,100',
      '',
    ],
  ] as const) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style><div style="columns:2;' +
        `gap:0;column-fill:auto;width:100px">${html}</div>`,
    );
    const n = view(node);
    const rects = (id: string) =>
      (findById(n.document, id)
        ? n.elementRects(findById(n.document, id) as never)!
        : []
      )
        .map((q) => [q.x, q.y, q.width, q.height].join())
        .join(' ');
    assert.deepStrictEqual([rects('r'), rects('a'), rects('z')], [r, a, z]);
  }
});

test("a box positioned in one a break left room in is placed by the box's pieces, one after another", async () => {
  // Chrome's rectangles. The second child goes on whole to the next column,
  // and the piece in the first takes in the room it left at its foot
  const kids =
    '<div style="height:20px;width:50px"></div>' +
    '<div style="height:90px;width:50px;contain:size"></div>';
  const place = async (cb: string, inner: string): Promise<string[]> => {
    const { node } = await render(
      '<style>body{margin:0}</style><div style="columns:4;gap:0;' +
        'column-fill:auto;width:400px;height:100px">' +
        `<div style="position:relative;${cb}">${inner}</div></div>`,
    );
    const n = view(node);
    return ['a', 'n'].flatMap((id) => {
      const el = findById(n.document, id);
      return el
        ? [
            n
              .elementRects(el as never)!
              .map((r) => [r.x, r.y, r.width, r.height].join())
              .join(' '),
          ]
        : [];
    });
  };
  const at = (style: string, inner = ''): string =>
    `${kids}<div id="a" style="position:absolute;width:10px;${style}">` +
    `${inner}</div>`;
  for (const cb of [
    '',
    'display:flex;flex-wrap:wrap;width:50px',
    'display:grid',
  ]) {
    for (const [style, ...rects] of [
      ['top:20px;height:80px', '0,20,10,80'],
      ['top:110px;height:30px', '100,10,10,30'],
      ['bottom:10px;height:30px', '100,50,10,30'],
      ['top:0;height:50%', '0,0,10,95'],
      ['top:0;bottom:0', '0,0,10,100 100,0,10,90'],
      ['top:170px;height:80px', '100,70,10,30 200,0,10,50'],
    ]) {
      assert.deepStrictEqual(await place(cb, at(style)), rects, cb + style);
    }
    // where the flow would have it, and what is positioned in it
    assert.deepStrictEqual(
      await place(cb, at('height:30px')),
      [cb ? '0,0,10,30' : '100,90,10,10 200,0,10,20'],
      cb,
    );
    assert.deepStrictEqual(
      await place(
        cb,
        at(
          'top:20px;height:80px',
          '<div id="n" style="position:absolute;top:90px;width:5px;' +
            'height:40px"></div>',
        ),
      ),
      ['0,20,10,80', '100,10,5,40'],
      cb,
    );
  }
});

test('a box positioned in a grid the columns broke is in its grid area', async () => {
  // Chrome's rectangles; WPT's css-break/grid/grid-item-oof-004 and -013
  for (const [rows, inner, rects] of [
    [
      '40px 100px 40px;row-gap:10px',
      '<div style="height:40px"></div><div id="a" style="position:absolute;' +
        'width:10px;grid-row:2;height:30px;align-self:end"></div>',
      [[100, 70, 10, 30]],
    ],
    [
      '40px 100px 40px;row-gap:10px',
      '<div><div id="a" style="position:absolute;grid-row-start:2;inset:0">' +
        '</div></div>',
      [
        [0, 50, 100, 50],
        [100, 0, 100, 100],
      ],
    ],
    // the row a forced break sent on to the next column
    [
      '50px 100px;height:200px',
      '<div id="a" style="position:absolute;grid-row:2;width:50px;' +
        'height:50px;align-self:end"></div>' +
        '<div style="grid-row-start:2;break-before:column;height:50px"></div>',
      [[100, 50, 50, 50]],
    ],
  ] as const) {
    const { node } = await render(
      '<style>body{margin:0}</style><div style="columns:4;gap:0;' +
        'column-fill:auto;width:400px;height:100px"><div style="position:' +
        `relative;display:grid;grid-template-rows:${rows}">${inner}</div>` +
        '</div>',
    );
    const n = view(node);
    assert.deepStrictEqual(
      n
        .elementRects(findById(n.document, 'a') as never)!
        .map((r) => [r.x, r.y, r.width, r.height]),
      rects,
      inner,
    );
  }
});

test('what cannot break inside a positioned box in the columns goes on whole to the next column, which the box grows to hold', async () => {
  // WPT's css-break/out-of-flow-in-multicolumn-012: a box positioned by
  // its bottom, its height its content's 190px, in two columns of 100px.
  // Its second child, 50px `break-inside: avoid` at 90px, goes on whole at
  // the second column's top, pushing the third after it, and the box grows
  // to 200px to hold them. The child was cut 10px and 40px
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;width:100px;height:100px;column-fill:auto;' +
      'column-gap:0"><div style="position:relative;height:190px;width:50px">' +
      '<div id="a" style="position:absolute;bottom:0;width:50px">' +
      '<div style="height:90px"></div>' +
      '<div id="v" style="height:50px;break-inside:avoid"></div>' +
      '<div style="height:50px"></div></div></div></div>',
  );
  const el = view(node);
  assert.deepStrictEqual([boxOf(el, 'v').x, boxOf(el, 'v').y], [50, 0]);
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(el, 'a') as never)?.map((p) => [
      p.x,
      p.y,
      p.height,
    ]),
    [
      [0, 0, 100],
      [50, 0, 100],
    ],
  );
});

test('what cannot break and overflows a box of a height of its own stays in its column where it is first in the box, and goes on whole where it is not', async () => {
  // Chrome's rectangles, of a flex or grid item 40px tall at the foot of a
  // column of 100px, and of a positioned box there
  const held = (id: string, h: number) =>
    `<div id="${id}" style="contain:size;height:${h}px"></div>`;
  const place = async (html: string, ids: string): Promise<string[]> => {
    const { node } = await render(
      '<style>body{margin:0}</style><div style="columns:5;gap:0;' +
        `column-fill:auto;width:500px;height:100px">${html}</div>`,
    );
    const n = view(node);
    return [...ids].map((id) =>
      n
        .elementRects(findById(n.document, id) as never)!
        .map((r) => [r.x, r.y, r.width, r.height].join())
        .join(' '),
    );
  };
  const item = (box: string, inner: string) =>
    `<div style="${box}"><div style="height:60px;width:100%"></div>` +
    `<div style="height:40px;width:100%;flex:none">${inner}</div>` +
    '<div id="z" style="height:20px;width:100%;flex:none"></div></div>';
  for (const box of [
    'display:flex;flex-wrap:wrap',
    'display:flex;flex-direction:column',
    'display:grid',
  ]) {
    assert.deepStrictEqual(
      await place(item(box, held('a', 50) + held('b', 100)), 'abz'),
      ['0,60,100,50', '100,0,100,100', '100,0,100,20'],
      box,
    );
    assert.deepStrictEqual(
      await place(
        item(box, held('a', 30) + held('b', 30) + held('c', 100)),
        'abc',
      ),
      ['0,60,100,30', '100,0,100,30', '200,0,100,100'],
      box,
    );
  }
  const positioned = (style: string, inner: string) =>
    '<div style="position:relative;height:200px"><div style="' +
    `position:absolute;top:60px;width:50px;${style}">${inner}</div></div>`;
  for (const [style, inner, ids, rects] of [
    [
      'height:40px',
      held('a', 50) + held('b', 100),
      'ab',
      ['0,60,50,50', '100,0,50,100'],
    ],
    [
      'height:40px',
      held('a', 30) + held('b', 30) + held('c', 100),
      'abc',
      ['0,60,50,30', '100,0,50,30', '200,0,50,100'],
    ],
    [
      'height:20px',
      held('a', 30) + held('b', 30) + held('c', 120) + held('d', 10),
      'abcd',
      ['0,60,50,30', '100,0,50,30', '200,0,50,120', '300,0,50,10'],
    ],
    // and what a break in a box pushed on pushes what follows the box
    [
      'height:20px',
      `<div id="w">${held('a', 30)}${held('b', 30)}</div>${held('c', 20)}`,
      'wabc',
      ['0,60,50,40 100,0,50,30', '0,60,50,30', '100,0,50,30', '100,30,50,20'],
    ],
    // one its content sizes has no height to hold the first in its column
    ['', held('a', 70), 'a', ['100,0,50,70']],
  ] as const) {
    assert.deepStrictEqual(
      await place(positioned(style, inner), ids),
      rects,
      `${style} ${ids}`,
    );
  }
});

test('what overflows a positioned box past its containing block in the columns hangs out of a column whole where it cannot break, and what follows starts the next', async () => {
  // WPT's css-break/tall-content-inside-constrained-block-004: a box
  // positioned in a block 25px tall at the first column's foot, holding
  // two boxes that cannot break, 50px and 100px. What it holds past the
  // block is overflow: the first stays in the first column, hanging out of
  // it, the second starts the second column, and the box, which its
  // content sets the height of, ends there
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-gap:0;column-fill:auto;height:75px;' +
      'width:100px"><div style="height:50px"></div>' +
      '<div style="position:relative;height:25px">' +
      '<div id="a" style="position:absolute;width:100%">' +
      '<div id="c1" style="contain:size;height:50px"></div>' +
      '<div id="c2" style="contain:size;height:100px"></div></div></div></div>',
  );
  const el = view(node);
  const c1 = boxOf(el, 'c1');
  const c2 = boxOf(el, 'c2');
  assert.deepStrictEqual(
    [c1.x, c1.y, c1.height, c2.x, c2.y, c2.height],
    [0, 50, 50, 50, 0, 100],
  );
  assert.deepStrictEqual(
    (COLUMN_PIECES.get(boxOf(el, 'a') as never) ?? []).map((p) => [
      p.x,
      p.y,
      p.height,
    ]),
    [
      [0, 50, 25],
      [50, 0, 75],
    ],
  );
});

test('an absolutely positioned box whose containing block is broken across columns is laid out unbroken and cut into them, and sees an anchor in them unbroken', async () => {
  // CSS Fragmentation 3; CSS Anchor Positioning 1, 2: a box inside the
  // fragmentation context sees its anchor as unfragmented, and can be
  // fragmented itself. The columns are 80 wide and 50 tall, 10 apart, so the
  // strip's y 50 is the head of the second column, 90 across.
  const { node } = await render(
    '<style>body{margin:0}.c{columns:2;column-fill:auto;column-gap:10px;width:170px;height:50px}' +
      '.t{position:absolute;left:anchor(--a left);top:anchor(--a top);' +
      'width:anchor-size(--a width);height:anchor-size(--a height)}</style>' +
      '<div class="c"><div style="position:relative;transform:translate(0)">' +
      '<div style="height:30px"></div>' +
      '<div style="anchor-name:--a;width:20px;height:40px;margin-left:5px" id="a"></div>' +
      '<div style="height:30px"></div>' +
      '<div id="cut" style="position:absolute;top:30px;width:10px;height:30px"></div>' +
      '<div class="t" id="t"></div></div></div>',
    400,
  );
  const el = view(node);
  const piecesOf = (id: string) =>
    COLUMN_PIECES.get(boxOf(el, id) as never)?.map((p) => [
      p.x,
      p.y,
      p.width,
      p.height,
    ]);
  // 20 at the foot of the first column, 10 at the head of the second
  assert.deepStrictEqual(piecesOf('cut'), [
    [0, 30, 10, 20],
    [90, 0, 10, 10],
  ]);
  // and anchored to a box broken the same way, its pieces are the anchor's
  assert.deepStrictEqual(piecesOf('a'), [
    [5, 30, 20, 20],
    [95, 0, 20, 20],
  ]);
  assert.deepStrictEqual(piecesOf('t'), piecesOf('a'));
  // and its insets read where the strip had it, not the rectangle around
  // its pieces (WPT anchor-getComputedStyle-002)
  assert.deepStrictEqual(
    resolvedInsets(boxOf(el, 't') as never, 400, 600),
    [30, 55, 30, 5],
  );
});

test('a box the columns moved to its static position, and laid out against the multicol container, keeps what is positioned in it out of the columns', async () => {
  // WPT's anchor-position-inline-004: the columns move a box out of the
  // flow with the line it stands on, and a box positioned in it read that as
  // its containing block being in the strip, so it was laid out there and
  // cut into the columns: one column on from it, where it is from its
  // corner down the strip that the columns' shift took it from
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="position:relative;columns:2;column-fill:auto;' +
      'column-gap:10px;width:170px;height:50px">' +
      '<div style="height:80px"></div><div>x ' +
      '<span id="t" style="position:absolute;left:20px;top:10px;width:30px;height:20px">' +
      '<span id="c" style="position:absolute;left:5px;top:45px;width:10px;height:10px">' +
      '</span></span></div></div>',
    400,
  );
  const el = view(node);
  const t = boxOf(el, 't');
  const c = boxOf(el, 'c');
  assert.deepStrictEqual([t.x, t.y], [20, 10]);
  assert.deepStrictEqual([c.x, c.y, c.width, c.height], [25, 55, 10, 10]);
  assert.strictEqual(COLUMN_PIECES.get(c as never), undefined);
});

test('an inline anchor broken across columns is the rectangle around its fragments to a box outside them, and unbroken to one in them', async () => {
  // CSS Anchor Positioning 1, 2 (WPT's anchor-position-inline-004): a box
  // laid out against the multicol container sees the anchor's fragments
  // where the columns put them; a box in the strip sees it as the strip had
  // it, and is cut into the columns after
  const { node } = await render(
    '<!doctype html><html><head><style>body{margin:0}' +
      '#c{position:relative;columns:2;column-gap:10px;width:150px;' +
      'column-fill:auto;height:40px;font:20px/1 monospace;orphans:1;widows:1}' +
      '.t{position:absolute;left:anchor(--a left);top:anchor(--a top);' +
      'right:anchor(--a right);bottom:anchor(--a bottom)}</style></head><body>' +
      '<div id="c"><div style="height:20px"></div>' +
      '<div style="position:relative">ab <span id="a" style="anchor-name:--a">ab ab ab</span>' +
      '<span id="in" class="t"></span></div>' +
      '<span id="out" class="t"></span></div></body></html>',
    400,
  );
  const el = view(node);
  const rects = el
    .elementRects(findById(el.document, 'a') as never)!
    .map((r) => [r.x, r.y, r.x + r.width, r.y + r.height]);
  assert.equal(rects.length, 2, JSON.stringify(rects));
  // one in each column
  assert.ok(rects[1][0] > rects[0][0] && rects[1][1] < rects[0][1]);
  const around = [
    Math.min(...rects.map((r) => r[0])),
    Math.min(...rects.map((r) => r[1])),
    Math.max(...rects.map((r) => r[2])),
    Math.max(...rects.map((r) => r[3])),
  ].map(Math.round);
  const out = boxOf(el, 'out');
  assert.deepStrictEqual(
    [out.x, out.y, out.x + out.width, out.y + out.height].map(Math.round),
    around,
  );
  // and the one in them is cut into both columns
  assert.strictEqual(COLUMN_PIECES.get(boxOf(el, 'in') as never)?.length, 2);
});

test('what is positioned in a positioned box the columns cut stands in the column its place in the flow is in', async () => {
  // WPT's css-multicol/fixedpos-static-pos-with-viewport-cb-001 to -003 and
  // fixed-in-multicol-with-transform-container. Every place is Chrome's
  const placed = async (before: number, inside: string) => {
    const { node } = await render(
      '<style>body{margin:0;font:16px/20px monospace}' +
        '#f{width:10px;height:10px}</style>' +
        '<div style="columns:4;column-gap:0;column-fill:auto;width:400px;' +
        'height:100px"><div style="position:relative">' +
        `<div style="height:${before}px"></div>` +
        `<div style="position:absolute;width:50px">${inside}</div></div></div>`,
    );
    const { x, y } = boxOf(view(node), 'f');
    return [x, y];
  };
  const div = (height: number) => `<div style="height:${height}px"></div>`;
  const f = (position: string) =>
    `<div id="f" style="position:${position}"></div>`;
  assert.deepStrictEqual(
    await placed(100, div(200) + f('fixed')),
    [200, 100],
    'at a break, in the column it ends',
  );
  assert.deepStrictEqual(
    await placed(100, div(150) + f('fixed') + div(100)),
    [200, 50],
  );
  assert.deepStrictEqual(
    await placed(100, div(150) + f('absolute') + div(100)),
    [200, 50],
    'against a box in the columns too',
  );
  const [x, y] = await placed(
    60,
    'x<br>x<br>x<br>x<span id="f" style="position:fixed"></span><br>x',
  );
  assert.deepStrictEqual([x > 100 && x < 150, y], [true, 20], 'by its line');
});

test("a positioned box cut into columns has its lines painted a column's rows at a time", async () => {
  // a paragraph's text is one layout, drawn whole from its first line: cut
  // into two columns, its second line was drawn under the first column with
  // it, as the columns' own flow marks such lines not to be (`rowsOf`)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-fill:auto;column-gap:10px;width:170px;height:50px">' +
      '<div style="position:relative"><div style="height:30px"></div>' +
      '<div id="p" style="position:absolute;top:30px;width:80px;' +
      'line-height:20px">a<br>b</div></div></div>',
    400,
  );
  const el = view(node);
  const lines = (boxOf(el, 'p') as unknown as Box).lines!;
  assert.deepStrictEqual(
    lines.map((l) => [l.x, l.y]),
    [
      [0, 30],
      [90, 0],
    ],
  );
  assert.ok(COLUMN_LINES.has(lines), 'its lines are painted apart');
});

test('a box in a box broken across columns is cut where it ends, and holds nothing of a column past it', async () => {
  const { node } = await render(
    '<!doctype html><html><head><style>body{margin:0}' +
      '#c{columns:3;column-fill:auto;gap:10px;width:230px;height:100px}' +
      '</style></head><body><div id="c"><div style="height:30px"></div>' +
      '<div id="rel" style="width:100px;height:200px">' +
      '<div style="height:20px"></div>' +
      '<div id="an" style="width:20px;height:70px"></div></div></div>' +
      '</body></html>',
    400,
  );
  const el = view(node);
  // 20 of its 70 are in the second column, and none in the third, which
  // what holds it reaches
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(el, 'an') as never)?.map((p) => [
      p.x,
      p.y,
      p.height,
    ]),
    [
      [0, 50, 50],
      [80, 0, 20],
    ],
  );
});

test('a multicol container in a vertical writing mode sets its columns down the page, as tall as its block size', async () => {
  const { node } = await render(
    '<!doctype html><html><head><style>body{margin:0}' +
      '#c{columns:3;column-fill:auto;gap:10px;inline-size:230px;block-size:100px;' +
      'writing-mode:vertical-rl}</style></head><body><div id="c">' +
      '<div id="a" style="block-size:150px"></div>' +
      '<div id="b" style="block-size:100px"></div></div></body></html>',
    400,
  );
  const el = view(node);
  const rect = (id: string) => {
    const r = el.elementRect(findById(el.document, id) as never)!;
    return [r.x, r.y, r.width, r.height];
  };
  assert.deepStrictEqual(rect('c'), [0, 0, 100, 230]);
  // the first block fills the first column, from the right, and half the
  // second; the second block the rest of that and half the third
  assert.deepStrictEqual(rect('a'), [0, 0, 100, 150]);
  assert.deepStrictEqual(rect('b'), [0, 80, 100, 150]);
});

test("a box positioned in the columns of a vertical writing mode is cut where they are, past the container's borders", async () => {
  const { node } = await render(
    '<!doctype html><html><head><style>body{margin:0}' +
      '#c{border:solid transparent;border-width:3px 5px 7px 9px;columns:3;' +
      'column-fill:auto;gap:10px;inline-size:230px;block-size:100px;' +
      'writing-mode:vertical-rl}' +
      '#an{anchor-name:--a;inline-size:20px;block-size:70px}' +
      '#t{position:absolute;position-anchor:--a;inset:anchor(inside)}' +
      '</style></head><body><div id="c"><div style="block-size:30px"></div>' +
      '<div style="position:relative;inline-size:100px;block-size:200px">' +
      '<div style="block-size:20px"></div><div id="an"></div><div id="t"></div>' +
      '</div></div></body></html>',
    400,
  );
  const el = view(node);
  const pieces = (id: string) =>
    COLUMN_PIECES.get(boxOf(el, id) as never)?.map((p) => [
      p.x,
      p.y,
      p.width,
      p.height,
    ]);
  // over its anchor's pieces, each in the column its anchor's is in
  assert.deepStrictEqual(pieces('t'), pieces('an'));
});

test('a box positioned in a block the columns of a vertical writing mode break is as wide as the block in its column', async () => {
  // A frame lays its positioned boxes out twice in a pass, and the second
  // kept the first's layout (`layoutOwn`), with the rect around the pieces
  // the columns cut it into for its own: `inline-size: 100%` came out three
  // columns wide (WPT css-anchor-position/
  // anchor-position-multicol-colspan-003's anchor)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="writing-mode:vertical-rl;position:relative">' +
      '<div style="columns:5;gap:0;inline-size:100px;block-size:20px;' +
      'column-fill:auto"><div style="position:relative;block-size:70px">' +
      '<div style="block-size:30px"></div>' +
      '<div id="a" style="position:absolute;inline-size:100%;' +
      'block-size:40px"></div></div></div></div>',
    300,
  );
  const el = view(node);
  const pieces = COLUMN_PIECES.get(boxOf(el, 'a') as never) ?? [];
  assert.deepStrictEqual(
    pieces.map((p) => [p.width, p.height]),
    [
      [20, 10],
      [20, 20],
      [20, 10],
    ],
    'a column wide in each, in the frame',
  );
});

test('an anchor a transform scales is broken across the columns as any block is, and is the rectangle around its pieces each scaled about its own origin', async () => {
  // WPT css-anchor-position/transform-006: a block with a height and no
  // content is cut where the columns break it, transform or not (CSS
  // Fragmentation 3, 4.1), and each piece is transformed as it is drawn
  const { el } = await renderScrolled(
    '<style>body{margin:0}.a{position:absolute;position-anchor:--a}</style>' +
      '<div style="position:relative;display:flow-root;width:100px;height:100px">' +
      '<div style="columns:5;column-gap:20px;margin-top:25px;column-fill:auto;height:40px">' +
      '<div style="height:70px"></div>' +
      '<div style="height:20px;transform:scale(2);anchor-name:--a"></div></div>' +
      '<div id="c" class="a" style="position-area:center;width:32px;height:50px"></div>' +
      '<div id="l" class="a" style="position-area:left span-all;width:100%;height:100%"></div></div>',
    400,
    400,
  );
  const at = (id: string) => {
    const box = boxOf(el, id);
    return [box.x, box.y, box.width, box.height];
  };
  // pieces 4 by 10 at 24, 55 and 48, 25, each twice its size about its
  // centre: 22 to 30 and 46 to 54 across, 50 to 70 and 20 to 40 down
  assert.deepStrictEqual(at('c'), [22, 20, 32, 50]);
  assert.deepStrictEqual(at('l').slice(0, 3), [0, 0, 22]);
});

test('what a block is taller than its content is room a column break falls in, and a box that goes whole before it stays in its column', async () => {
  // WPT css-anchor-position/anchor-scroll-003: a scroll container 80 tall
  // ten pixels into the second column fits there, and the 110 its block
  // has under it is cut across the columns as a box with nothing in it is
  const { el } = await renderScrolled(
    '<style>body{margin:0}</style><div style="column-count:3;column-gap:10px;' +
      'width:300px;height:100px"><div style="height:300px"><div style="height:110px">' +
      '</div><div id="s" style="overflow-y:scroll;height:80px"></div></div></div>',
    400,
    400,
  );
  const s = boxOf(el, 's');
  assert.deepStrictEqual([Math.round(s.x), s.y, s.height], [103, 10, 80]);
});

// Flex containers and grids break between their lines and rows and inside
// their items (CSS Flexbox 1, 10; CSS Grid 1, 12), where they went to a
// column whole. Each case is one of WPT's css-break green squares, and the
// numbers are where Chrome draws it.
const COLS =
  '<style>body{margin:0}.m{columns:4;column-fill:auto;gap:0;width:100px;' +
  'height:100px}</style>';

const piecesAt = (el: ReturnType<typeof view>, id: string, from: string) => {
  const base = boxOf(el, from);
  return (COLUMN_PIECES.get(boxOf(el, id) as never) ?? []).map(
    (p: { x: number; y: number; width: number; height: number }) => [
      p.x - base.x,
      p.y - base.y,
      p.width,
      p.height,
    ],
  );
};

test('what a column flex item of a height of its own holds after a forced break in it goes on at the top of the next column', async () => {
  // WPT's css-break/flexbox/single-line-column-flex-fragmentation-037: an
  // item 100px tall whose second child a break is forced before. The break
  // takes the rest of the first column out of the item, and the child
  // goes on at the second column's top, the item after it below it
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:100px;height:100px;columns:2;column-fill:auto;' +
      'column-gap:0"><div style="display:flex;flex-flow:column">' +
      '<div style="height:100px;width:50px"><div style="height:50px"></div>' +
      '<div id="c" style="height:10px;break-before:column"></div></div>' +
      '<div id="n" style="height:50px;width:50px;margin-top:10px"></div>' +
      '</div></div>',
  );
  const el = view(node);
  const c = boxOf(el, 'c');
  const n = boxOf(el, 'n');
  assert.deepStrictEqual([c.x, c.y, n.x, n.y], [50, 0, 50, 10]);
});

test('a column flex box breaks between its items, and inside one', async () => {
  // single-line-column-flex-fragmentation-001
  const { node } = await render(
    COLS +
      '<div class="m" id="m"><div style="display:flex;flex-direction:column;' +
      'height:400px;width:25px" id="f"><div id="a" style="height:50px"></div>' +
      '<div id="b" style="height:350px"></div></div></div>',
    200,
  );
  const el = view(node);
  assert.deepStrictEqual(at(el, 'a', 'm'), [0, 0, 25, 50], 'whole, first');
  assert.deepStrictEqual(
    piecesAt(el, 'b', 'm'),
    [
      [0, 50, 25, 50],
      [25, 0, 25, 100],
      [50, 0, 25, 100],
      [75, 0, 25, 100],
    ],
    'the second item down the rest of the columns',
  );
  assert.strictEqual(piecesAt(el, 'f', 'm').length, 4, 'and the box with it');
});

test('the room a column flex box leaves before items aligned to its end is cut by the columns, and an item that cannot break goes on in the next', async () => {
  // WPT's css-break/flexbox/single-line-column-flex-fragmentation-063: a
  // flex box 340px tall half way down the first of four columns, its two
  // items of 50px that cannot break at its end. The room above them is
  // room as any is, so the box is cut at each column's foot, and the first
  // item, which the third column's foot would fall in, starts the fourth,
  // taking the room rather than making the box taller
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="column-count:4;column-gap:0;column-fill:auto;width:100px;' +
      'height:100px"><div style="height:50px"></div>' +
      '<div id="f" style="display:flex;flex-direction:column;height:340px;' +
      'border:5px solid;justify-content:end">' +
      '<div id="a" style="contain:size;width:15px;height:50px"></div>' +
      '<div style="contain:size;width:15px;height:50px"></div></div></div>',
  );
  const el = view(node);
  assert.deepStrictEqual(
    (COLUMN_PIECES.get(boxOf(el, 'f') as never) ?? []).map((p) => [
      p.x,
      p.y,
      p.width,
      p.height,
    ]),
    [
      [0, 50, 25, 50],
      [25, 0, 25, 100],
      [50, 0, 25, 100],
      // and no taller than the box: the item pushed on took the room
      [75, 0, 25, 100],
    ],
  );
  const a = boxOf(el, 'a');
  assert.deepStrictEqual([a.x, a.y], [80, 0]);
});

test('the items of a flex row are each cut where the columns end', async () => {
  // single-line-row-flex-fragmentation: two items side by side, one taller
  const { node } = await render(
    COLS +
      '<div class="m" id="m"><div style="display:flex;align-items:start;' +
      'width:25px"><div id="a" style="width:10px;height:150px"></div>' +
      '<div id="b" style="width:15px;height:250px"></div></div></div>',
    200,
  );
  const el = view(node);
  assert.deepStrictEqual(piecesAt(el, 'a', 'm'), [
    [0, 0, 10, 100],
    [25, 0, 10, 50],
  ]);
  assert.deepStrictEqual(piecesAt(el, 'b', 'm'), [
    [10, 0, 15, 100],
    [35, 0, 15, 100],
    [60, 0, 15, 50],
  ]);
});

test('the room a flex row leaves between its items is cut by the columns as room is, and an item at the end of its line stays there', async () => {
  // single-line-row-flex-fragmentation-043: the line is 280px tall, one
  // item at its start and one at its end, with nothing between them. The
  // room went with no unit, and the item at its end stood in the second
  // column's top, under the first
  const { node } = await render(
    COLS +
      '<div class="m" id="m"><div style="display:flex;height:280px">' +
      '<div id="a" style="contain:size;width:10px;height:40px;' +
      'align-self:start"></div><div id="b" style="contain:size;width:10px;' +
      'height:40px;align-self:end"></div></div></div>',
    200,
  );
  const el = view(node);
  const m = boxOf(el, 'm');
  const b = boxOf(el, 'b');
  assert.deepStrictEqual([b.x - m.x, b.y - m.y], [60, 40]);
});

test("a flex container's items break however tall its height holds it, and what a break pushes on grows the item", async () => {
  const { node } = await render(
    '<!doctype html><html><head><style>body{margin:0}</style></head><body>' +
      '<div style="width:100px;height:100px;columns:2;column-gap:0;column-fill:auto">' +
      '<div style="display:flex;flex-wrap:wrap;height:100px">' +
      '<div style="height:20px;width:50px"></div>' +
      '<div id="i" style="width:50px;line-height:0">' +
      '<div style="contain:size;height:20px"></div>' +
      '<div style="contain:size;height:100px"></div></div></div></div></body></html>',
    300,
  );
  const rects = (COLUMN_PIECES.get(boxOf(view(node), 'i') as never) ?? []).map(
    (p) => [p.x, p.y, p.width, p.height],
  );
  // the second line's item goes on to the foot of the first column, and
  // what does not fit in it goes on in the second
  assert.deepStrictEqual(rects, [
    [0, 20, 50, 80],
    [50, 0, 50, 100],
  ]);
});

test('what a box of no height holds past its bottom takes no part in where the columns break', async () => {
  // WPT's css-break/parallel-flow-trailing-margin-001: a box of
  // `max-height: 0` holding a leaf 150px tall that cannot break and an
  // empty flow root with a bottom margin. That is overflow, a parallel
  // flow: the block after it starts at the first column's top and fills
  // both columns, where the leaf's foot started the second for it
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;gap:0;width:100px;column-fill:auto;height:100px">' +
      '<div style="max-height:0"><div style="height:150px;contain:size"></div>' +
      '<div style="display:flow-root;margin-bottom:80px"></div></div>' +
      '<div id="g" style="height:200px"></div></div>',
  );
  assert.deepStrictEqual(
    (COLUMN_PIECES.get(boxOf(view(node), 'g') as never) ?? []).map((p) => [
      p.x,
      p.y,
      p.height,
    ]),
    [
      [0, 0, 100],
      [50, 0, 100],
    ],
  );
});

test('an item of a column flex box of no height grows to hold what it holds where the columns break it', async () => {
  // WPT's css-break/flexbox/single-line-column-flex-fragmentation-054: an
  // item that flexes to 10px around 50px and 100px that cannot break, in
  // two columns of 100px, grows to hold them: the 100px goes on into the
  // second column, and the item with it. It stayed 10px, and what it held
  // was overflow that made no break
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:100px;height:100px;columns:2;column-gap:0">' +
      '<div style="display:flex;flex-direction:column">' +
      '<div id="i" style="flex-basis:10px;min-height:10px">' +
      '<div style="contain:size;width:50px;height:50px"></div>' +
      '<div id="b" style="contain:size;width:50px;height:100px"></div>' +
      '</div></div></div>',
  );
  const el = view(node);
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(el, 'i') as never)?.map((p) => [
      p.x,
      p.y,
      p.height,
    ]),
    [
      [0, 0, 100],
      [50, 0, 100],
    ],
  );
  assert.deepStrictEqual([boxOf(el, 'b').x, boxOf(el, 'b').y], [50, 0]);
  // and to its children's boxes, not what they let overflow: a box of no
  // height in it around 100px adds nothing, so the item after it, 40px,
  // starts where the second 60px child ends, at the second column's 60px
  // (WPT's single-line-column-flex-fragmentation-072)
  const { node: other } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:100px;height:100px;columns:2;column-gap:0;' +
      'column-fill:auto"><div style="display:flex;flex-direction:column">' +
      '<div><div style="height:60px;break-inside:avoid"></div>' +
      '<div style="height:60px;break-inside:avoid"></div>' +
      '<div style="height:0"><div style="height:100px"></div></div></div>' +
      '<div id="n" style="height:40px"></div></div></div>',
  );
  const next = boxOf(view(other), 'n');
  assert.deepStrictEqual([next.x, next.y], [50, 60]);
});

test('what overflows a flex item is cut into the columns it reaches, and makes no break', async () => {
  // single-line-row-flex-fragmentation-002: an item 10px tall whose content
  // runs 190px past it, in a flex box of a height of its own. The content
  // went no further than the item's column, and ran down past its foot
  const { node } = await render(
    COLS +
      '<div class="m" id="m"><div style="display:flex;height:200px;' +
      'width:25px" id="f"><div style="height:10px;width:25px">' +
      '<div style="height:10px"></div><div id="o" style="height:190px">' +
      '</div></div></div></div>',
    200,
  );
  const el = view(node);
  assert.deepStrictEqual(piecesAt(el, 'o', 'm'), [
    [0, 10, 25, 90],
    [25, 0, 25, 100],
  ]);
  // the flex box is cut where its own height has it, as before
  assert.strictEqual(piecesAt(el, 'f', 'm').length, 2);
});

test('what overflows a block of a height of its own makes no break, and goes on at the top of the next column', async () => {
  // margin-at-break-001: a block 70px tall whose content runs 80px past
  // it, then a box whose 60px margin crosses the column's foot. The
  // content decided the break, so the margin was kept in the next column,
  // and the overflow was cut where that column started, past the margin
  const { node } = await render(
    COLS +
      '<div class="m" id="m"><div style="height:70px"><div id="t" ' +
      'style="height:150px"></div></div><div style="margin-top:60px">' +
      '<div id="s" style="height:50px"></div><div id="g" ' +
      'style="height:50px"></div></div></div>',
    200,
  );
  const el = view(node);
  assert.deepStrictEqual(piecesAt(el, 't', 'm'), [
    [0, 0, 25, 100],
    [25, 0, 25, 50],
  ]);
  assert.deepStrictEqual(at(el, 's', 'm'), [25, 0, 25, 50]);
  assert.deepStrictEqual(at(el, 'g', 'm'), [25, 50, 25, 50]);
});

test('what overflows a flex item in a flex box that fits its column goes on into the next column', async () => {
  // flex-item-content-overflow-001a: the flex box fits its column and is
  // taken whole for the breaks; its item's content runs 60px past the
  // column's foot. The columns stopped at the first, every group being in
  // it, and the content ran down past the multicol
  const { node } = await render(
    COLS +
      '<div class="m" id="m"><div style="display:flex;height:40px;' +
      'width:25px"><div style="width:25px"><div id="o" style="height:160px">' +
      '</div></div></div></div>',
    200,
  );
  const el = view(node);
  assert.deepStrictEqual(piecesAt(el, 'o', 'm'), [
    [0, 0, 25, 100],
    [25, 0, 25, 60],
  ]);
});

test('the items of a grid row are each broken on their own account, and the row grows by what the breaks push on', async () => {
  // Chromium's: the row is 130px laid out whole, and 100px and 60px broken
  const { node } = await render(
    '<!doctype html><html><head><style>body{margin:0}</style></head><body>' +
      '<div style="width:100px;height:100px;columns:2;column-gap:0">' +
      '<div style="display:grid;grid-template-columns:25px 25px;grid-template-rows:auto 40px">' +
      '<div id="a" style="line-height:0"><i style="display:inline-block;width:25px;height:80px"></i>' +
      '<i style="display:inline-block;width:25px;height:50px"></i></div>' +
      '<div id="b" style="line-height:0"><i style="display:inline-block;width:25px;height:60px"></i>' +
      '<i style="display:inline-block;width:25px;height:60px"></i></div>' +
      '<div id="c" style="grid-column:1 / span 2"></div></div></div></body></html>',
    300,
  );
  const el = view(node);
  const pieces = (id: string) =>
    (COLUMN_PIECES.get(boxOf(el, id) as never) ?? [boxOf(el, id)]).map((p) => [
      p.x,
      p.y,
      p.width,
      p.height,
    ]);
  // each breaks before its own line that does not fit, and both go on to
  // where the row ends
  assert.deepStrictEqual(pieces('a'), [
    [0, 0, 25, 100],
    [50, 0, 25, 60],
  ]);
  assert.deepStrictEqual(pieces('b'), [
    [25, 0, 25, 100],
    [75, 0, 25, 60],
  ]);
  // and the next row goes on under it
  assert.deepStrictEqual(pieces('c'), [[50, 60, 50, 40]]);
});

test('a row of items side by side that starts past a column’s foot starts the next column, the gap before it dropped', async () => {
  // Chromium's: four rows of 90px, 20px apart, in columns 100px tall, each
  // at the top of a column of its own
  const { node } = await render(
    '<!doctype html><html><head><style>body{margin:0}</style></head><body>' +
      '<div style="width:320px;height:100px;columns:3;column-fill:auto;column-gap:10px">' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;grid-template-rows:repeat(3,90px);row-gap:20px">' +
      '<div></div><div></div><div id="a"></div><div id="b"></div>' +
      '<div id="c"></div><div></div></div></div></body></html>',
    400,
  );
  const el = view(node);
  const at = (id: string) => {
    const b = boxOf(el, id);
    return [b.x, b.y];
  };
  assert.deepStrictEqual(
    [at('a'), at('b'), at('c')],
    [
      [110, 0],
      [160, 0],
      [220, 0],
    ],
  );
});

test('a grid breaks between its rows', async () => {
  // grid-item-fragmentation: the second row does not fit after the first
  const { node } = await render(
    COLS +
      '<div class="m" id="m"><div style="display:grid;width:25px;' +
      'grid-template-columns:10px 15px"><div id="a" style="height:60px">' +
      '<div style="height:60px;overflow:hidden"></div></div>' +
      '<div style="height:60px;overflow:hidden"></div>' +
      '<div id="c" style="height:60px;overflow:hidden"></div></div></div>',
    200,
  );
  const el = view(node);
  assert.deepStrictEqual(at(el, 'a', 'm'), [0, 0, 10, 60], 'the first row');
  assert.deepStrictEqual(at(el, 'c', 'm'), [25, 0, 10, 60], 'the next column');
});

test('a grid item that overflows its row is no part of the row below it', async () => {
  // grid-item-fragmentation-028 and -029: the first row is 50px and its
  // item 100px; the second row, `break-inside: avoid`, goes to the next
  // column, and the first item stays whole in its own
  for (const areas of [false, true]) {
    const { node } = await render(
      '<style>body{margin:0}</style><div id="m" style="width:100px;' +
        'height:100px;columns:2;column-gap:0"><div style="display:grid;' +
        (areas
          ? 'grid-template:50px 100px / 25px 25px;' +
            "grid-template-areas:'a a' 'b c'\">" +
            '<div id="a" style="grid-area:a;height:100px"></div>' +
            '<div style="grid-area:b"></div>' +
            '<div id="c" style="grid-area:c;break-inside:avoid"></div>'
          : 'grid-template:50px 100px / 50px">' +
            '<div id="a" style="height:100px"></div>' +
            '<div id="c" style="break-inside:avoid"></div>') +
        '</div></div>',
      200,
    );
    const el = view(node);
    const label = areas ? 'areas' : 'one column';
    const place = (id: string) => {
      const [x, y, , height] = at(el, id, 'm');
      return [x, y, height];
    };
    assert.deepStrictEqual(place('a'), [0, 0, 100], label);
    assert.deepStrictEqual(piecesAt(el, 'a', 'm'), [], label);
    assert.deepStrictEqual(
      place('c'),
      areas ? [75, 0, 100] : [50, 0, 100],
      label,
    );
  }
});

test('an item too tall to keep whole starts a column, and the row it is in goes with it', async () => {
  // grid-lanes/row-breaks-015: the orange item avoids a break and is 140px
  // in columns 100px tall; its row starts the next column, the teal item
  // beside it too, and both are broken 100px and 40px
  const { node } = await render(
    '<style>body{margin:0}.m{columns:3;column-gap:0;column-fill:auto;' +
      'width:240px;height:100px}</style>' +
      '<div class="m" id="m"><div style="display:grid-lanes;' +
      'grid-template-rows:40px 140px 20px;width:80px">' +
      '<div style="grid-row:1;width:80px"></div>' +
      '<div id="t" style="grid-row:2;width:40px"></div>' +
      '<div id="o" style="grid-row:2;width:40px;height:140px;break-inside:avoid"></div>' +
      '<div id="p" style="grid-row:3;width:80px"></div></div></div>',
    300,
  );
  const el = view(node);
  const tops = (id: string) =>
    piecesAt(el, id, 'm').map((p) => [p[0], p[1], p[3]]);
  assert.deepStrictEqual(tops('t'), [
    [80, 0, 100],
    [160, 0, 40],
  ]);
  assert.deepStrictEqual(tops('o'), [
    [120, 0, 100],
    [200, 0, 40],
  ]);
  assert.deepStrictEqual(at(el, 'p', 'm').slice(0, 2), [160, 40]);
});

test('a grid item a negative margin draws up over the row before its own goes to the next column with its row', async () => {
  // WPT's css-break/grid/grid-item-fragmentation-027, and Chrome's
  // rectangles: the grid breaks between its rows, at 90px, and the item
  // is as far above its row there as it was
  for (const [columns, items, grid, item] of [
    [
      '50px',
      '<div></div><div id="d" style="margin-top:-10px;height:100px"></div>',
      '0,0,50,90 50,0,50,90',
      '50,-10,50,100',
    ],
    // beside another
    [
      '25px 25px',
      '<div></div><div></div><div id="d" style="margin-top:-10px;' +
        'height:100px"></div><div></div>',
      '0,0,50,90 50,0,50,90',
      '50,-10,25,100',
    ],
    // and with something in it, whole or in lines
    [
      '50px',
      '<div></div><div id="d" style="margin-top:-10px">' +
        '<div style="height:30px;break-inside:avoid"></div></div>',
      '0,0,50,90 50,0,50,90',
      '50,-10,50,100',
    ],
    [
      '50px',
      '<div></div><div id="d" style="margin-top:-10px;line-height:20px;' +
        'font-size:10px">a<br>b<br>c</div>',
      '0,0,50,90 50,0,50,90',
      '50,-10,50,100',
    ],
  ] as const) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style><div style="height:90px;' +
        'columns:2;gap:0;width:100px"><div id="g" style="display:grid;' +
        `grid-template:90px 90px / ${columns}">${items}</div></div>`,
    );
    const n = view(node);
    const rects = (id: string) =>
      n
        .elementRects(findById(n.document, id) as never)!
        .map((r) => [r.x, r.y, r.width, r.height].join())
        .join(' ');
    assert.strictEqual(rects('g'), grid, items);
    assert.strictEqual(rects('d'), item, items);
  }
});

test('items one under another in a lane of grid lanes break in it as one, a break avoided before one going before the one ahead', async () => {
  // grid-lanes/column-early-breaks-001: in the first of two lanes, a box
  // 20px tall, a blue one 40px and an orange one 60px that a break is
  // avoided before; in the second, a purple one 150px. Orange does not fit
  // the first column and the break before it is avoided, so it goes
  // before blue, and both start the second column. Purple breaks on its
  // own account, 100px and 50px. Each item was a lane of its own, which
  // the break rule turned off: blue stayed, and purple was cut 100px,
  // 100px and 30px
  const { node } = await render(
    '<style>body{margin:0}.m{columns:2;column-gap:0;column-fill:auto;' +
      'width:80px;height:100px}.m>div>div{break-inside:avoid}</style>' +
      '<div class="m" id="m"><div style="display:grid-lanes;' +
      'grid-template-columns:repeat(2,20px);width:40px">' +
      '<div style="grid-column:1;height:20px"></div>' +
      '<div id="b" style="grid-column:1;height:40px"></div>' +
      '<div id="o" style="grid-column:1;height:60px;break-before:avoid"></div>' +
      '<div id="p" style="grid-column:2;height:150px"></div></div></div>',
    300,
  );
  const el = view(node);
  assert.deepStrictEqual(at(el, 'b', 'm').slice(0, 2), [40, 0]);
  assert.deepStrictEqual(at(el, 'o', 'm').slice(0, 2), [40, 40]);
  assert.deepStrictEqual(
    piecesAt(el, 'p', 'm').map((p) => [p[0], p[1], p[3]]),
    [
      [20, 0, 100],
      [60, 0, 50],
    ],
  );
});

test("a subgrid's items are broken in their parent's rows, each on its own account", async () => {
  // subgrid-gap-decorations-fragmentation-007: rows of 20px 10px apart in
  // columns 72px tall, the subgrid in rows 2 to 4; its row 60px down is
  // cut at the foot of the first column, and each of its three items goes
  // on 8px into the next, where the second and third had been set whole
  // after the first, in the column it ended in
  const items = (n: number, p: string) =>
    Array.from({ length: n }, (_, i) => `<div id="${p}${i}"></div>`).join('');
  const { node } = await render(
    '<style>body{margin:0}</style><div id="m" style="columns:2;' +
      'column-fill:auto;width:280px;height:72px;column-gap:0">' +
      '<div style="display:grid;grid-template-columns:repeat(5,1fr);' +
      'grid-template-rows:repeat(5,1fr);gap:10px;height:140px">' +
      items(16, 'o') +
      '<div style="display:grid;grid-template:subgrid/subgrid;' +
      'grid-column:2/-2;grid-row:2/-2">' +
      items(9, 'i') +
      '</div></div></div>',
    400,
  );
  const el = view(node);
  for (const [n, x] of [
    [3, 30],
    [4, 60],
    [5, 90],
  ] as const) {
    assert.deepStrictEqual(
      piecesAt(el, `i${n}`, 'm'),
      [
        [x, 60, 20, 12],
        [x + 140, 0, 20, 8],
      ],
      `i${n}`,
    );
  }
  assert.deepStrictEqual(at(el, 'i7', 'm'), [200, 18, 20, 20], 'below');
});

test('balanced columns are no shorter than what no break may fall inside in a box positioned in them', async () => {
  // WPT's css-break/out-of-flow-in-multicolumn-099, and Chrome's heights:
  // the flow alone is 50px a column, or 150px in the last
  for (const [held, style, height] of [
    ['<div style="height:80px;break-inside:avoid"></div>', '', 80],
    ['', 'contain:size;height:80px', 80],
    // but what a break may fall inside is shared out
    ['<div style="height:80px"></div>', '', 50],
    // and one shorter than the columns changes nothing
    ['<div style="height:30px;break-inside:avoid"></div>', '', 50],
  ] as const) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style><div id="m" ' +
        'style="columns:2;gap:0;width:200px"><div style="position:relative;' +
        `height:100px"><div style="position:absolute;width:10px;${style}">` +
        `${held}</div></div></div>`,
    );
    assert.strictEqual(boxOf(view(node), 'm').height, height, held + style);
  }
  const { node } = await render(
    '<!DOCTYPE html><style>body{margin:0}</style><div id="m" ' +
      'style="columns:2;gap:0;width:200px"><div style="contain:size;' +
      'height:100px"></div><div style="position:relative;height:200px">' +
      '<div style="position:absolute;width:100%"><div style="height:200px;' +
      'break-inside:avoid"></div></div></div></div>',
  );
  assert.strictEqual(boxOf(view(node), 'm').height, 200);
});

test('balanced columns a forced break parts are as short as lets each run fill whole columns of its own', async () => {
  // WPT's css-multicol/multicol-fill-balance-025: 20px before the break
  // takes one column, the 200px after it two, so the columns are 100 tall
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="m" style="columns:3;width:400px">' +
      '<div style="float:left;width:100px"><div style="height:20px"></div>' +
      '<div style="break-before:column;height:50px"></div></div>' +
      '<div style="clear:both;height:150px"></div></div>',
  );
  assert.strictEqual(boxOf(view(node), 'm').height, 100);
});

test("a page break breaks no column, by its own name or by CSS 2.1's", async () => {
  // CSS Fragmentation 3, 3.1: Chrome has only `column` break a column
  for (const [css, x] of [
    ['break-before:column', 100],
    ['break-before:page', 0],
    ['break-before:left', 0],
    ['page-break-before:always', 0],
  ] as const) {
    const { node } = await render(
      '<style>body{margin:0}</style><div style="columns:3;column-gap:0;' +
        'column-fill:auto;width:300px;height:100px">' +
        '<div style="height:10px"></div>' +
        `<div id="a" style="height:10px;${css}"></div></div>`,
    );
    assert.strictEqual(boxOf(view(node), 'a').x, x, css);
  }
});

test('a forced break goes before the box it is on, and keeps its margin', async () => {
  // single-line-row-flex-fragmentation-015: the first item's break before
  // is the flex box's
  const { node } = await render(
    COLS +
      '<div class="m" id="m"><div style="height:50px"></div>' +
      '<div style="display:flex" id="f"><div><div id="a" ' +
      'style="height:100px;width:25px;break-before:column"></div></div>' +
      '</div><div id="b" style="margin-top:10px;height:20px;' +
      'break-before:column"></div></div>',
    200,
  );
  const el = view(node);
  assert.deepStrictEqual(at(el, 'a', 'm'), [25, 0, 25, 100], 'a column on');
  assert.deepStrictEqual(at(el, 'b', 'm'), [50, 10, 25, 20], 'margin kept');
});

test("a break forced in a break-inside: avoid box breaks it, and one at its start or its end is the box's", async () => {
  // CSS Fragmentation 3, 3.1.1 and 4.4; WPT's css-break/
  // break-between-force-000. Every place is Chrome's
  const places = async (style: string, inside: string) => {
    const { node } = await render(
      '<style>body{margin:0;font:16px/20px monospace}</style>' +
        '<div style="columns:3;column-gap:0;column-fill:auto;width:300px;' +
        'height:200px"><div style="height:50px"></div>' +
        `<div style="break-inside:avoid;${style}">${inside}</div>` +
        '<div id="c" style="height:20px"></div></div>',
    );
    const el = view(node);
    return ['b', 'c'].map((id) => {
      const { x, y } = boxOf(el, id);
      return `${x},${y}`;
    });
  };
  const b = (side: string) =>
    `<div id="b" style="height:50px;break-${side}:column"></div>`;
  assert.deepStrictEqual(
    await places('', `<div>${b('before')}</div>`),
    ['100,0', '100,50'],
    'before the box',
  );
  assert.deepStrictEqual(
    await places('', `<div>${b('after')}</div>`),
    ['0,50', '100,0'],
    'after it',
  );
  assert.deepStrictEqual(
    await places('contain:layout', `<div>${b('before')}</div>`),
    ['0,50', '0,100'],
    'none out of a box with layout containment',
  );
  assert.deepStrictEqual(
    await places('', `<div style="contain:layout">${b('before')}</div>`),
    ['0,50', '0,100'],
    'nor through one in it',
  );
  assert.deepStrictEqual(
    await places('', `xx${b('before')}`),
    ['100,0', '100,50'],
    'inside it',
  );
});

test('a box of a height of its own that a break falls inside uses up the rest of its column', async () => {
  // as Chrome breaks it (single-line-row-flex-fragmentation-010's item):
  // 180px in columns 100px tall, its content broken at 80px, is 100px and
  // 80px, not 100px and 100px, and what follows it starts under it
  for (const outer of ['', 'display:flex;flex-direction:column;']) {
    const { node } = await render(
      COLS +
        `<div class="m" id="m"><div style="${outer}">` +
        '<div id="o" style="height:180px;width:25px">' +
        '<div style="contain:size;height:80px;width:25px"></div>' +
        '<div id="b" style="contain:size;height:30px;width:25px"></div>' +
        '</div><div id="n" style="height:10px;width:25px"></div></div></div>',
      200,
    );
    const el = view(node);
    const label = outer || 'block';
    assert.deepStrictEqual(
      piecesAt(el, 'o', 'm').map((p) => p.slice(1)),
      [
        [0, 25, 100],
        [0, 25, 80],
      ],
      label,
    );
    assert.deepStrictEqual(at(el, 'b', 'm'), [25, 0, 25, 30], label);
    assert.deepStrictEqual(at(el, 'n', 'm'), [25, 80, 25, 10], label);
  }
});

test('a break avoided before a box goes before the box before it, where something stands before that in its column', async () => {
  // single-line-column-flex-fragmentation-016 and -017, and the same in
  // blocks: the break before the tall third box is avoided, so the second
  // goes on to the next column with it
  for (const [second, third] of [
    ['', 'break-before:avoid'],
    ['break-after:avoid', ''],
  ]) {
    for (const flex of ['display:flex;flex-direction:column', '']) {
      const { node } = await render(
        COLS +
          `<div class="m" id="m"><div style="${flex};width:25px">` +
          '<div id="a" style="height:50px"></div>' +
          `<div id="b" style="height:50px;${second}"></div>` +
          `<div id="c" style="height:300px;${third}"></div></div></div>`,
        200,
      );
      const el = view(node);
      const label = `${flex || 'block'} ${second || third}`;
      assert.deepStrictEqual(at(el, 'a', 'm'), [0, 0, 25, 50], label);
      assert.deepStrictEqual(at(el, 'b', 'm'), [25, 0, 25, 50], label);
      assert.deepStrictEqual(
        piecesAt(el, 'c', 'm')[0],
        [25, 50, 25, 50],
        label,
      );
    }
  }
  // where nothing with a height comes before it in the column, the break
  // falls before it after all
  const { node } = await render(
    COLS +
      '<div class="m" id="m"><div id="a" style="height:100px"></div>' +
      '<div id="c" style="height:300px;break-before:avoid"></div></div>',
    200,
  );
  assert.deepStrictEqual(piecesAt(view(node), 'c', 'm')[0], [25, 0, 25, 100]);
});

test('a forced break inside a box size containment makes monolithic is none', async () => {
  // monolithic-content-with-forced-break-001
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="m" style="columns:2;gap:0;width:100px">' +
      '<div style="contain:size;height:50px;width:50px">' +
      '<div style="height:50px;break-after:column"></div></div>' +
      '<div id="b" style="width:50px;height:150px"></div></div>',
    200,
  );
  const el = view(node);
  assert.deepStrictEqual(piecesAt(el, 'b', 'm'), [
    [0, 50, 50, 50],
    [50, 0, 50, 100],
  ]);
});

test('what overflows a flex item takes no part in where the columns break', async () => {
  // single-line-row-flex-fragmentation-008: the item is 100px tall, its
  // lines 150px, and what follows the flex box starts the next column
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="m" style="columns:2;gap:0;width:100px;height:100px">' +
      '<div style="display:flex;height:100px"><div id="i" ' +
      'style="line-height:0"><div style="display:inline-block;width:50px;' +
      'height:50px"></div><div style="display:inline-block;width:50px;' +
      'height:100px"></div></div></div>' +
      '<div id="b" style="width:50px;height:100px"></div></div>',
    200,
  );
  const el = view(node);
  assert.deepStrictEqual(at(el, 'i', 'm'), [0, 0, 50, 100], 'whole');
  assert.deepStrictEqual(at(el, 'b', 'm'), [50, 0, 50, 100], 'the next column');
});

test('a flex item of a height of its own ends where its height does, whatever a break pushed of its content', async () => {
  // multi-line-row-flex-fragmentation-011: the item's second line does not
  // fit under its first and goes on in the next column, 20px further down
  // the strip than it was; the item still ends 10px into that column, and
  // the items after it start there, where they were pushed 20px down
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="m" style="columns:2;column-fill:auto;gap:0;width:100px;' +
      'height:100px"><div style="display:flex;flex-wrap:wrap">' +
      '<div style="line-height:0;height:110px"><div style="display:' +
      'inline-block;width:50px;height:80px"></div><div style="display:' +
      'inline-block;width:50px;height:30px"></div></div>' +
      '<div id="b" style="width:25px;height:50px"></div>' +
      '<div style="width:25px;height:50px"></div></div></div>',
    200,
  );
  assert.deepStrictEqual(at(view(node), 'b', 'm'), [50, 10, 25, 50]);
});

test('a flex box of a height of its own ends where its height does, and what is placed after it goes from there', async () => {
  // multi-line-row-flex-fragmentation-030: an item that avoids a break goes
  // on whole in the next column, 37.5px further down the strip; the flex
  // box is 150px tall all the same, 50px of it in that column, and an
  // absolute box after it with no offsets stands where it ends
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="m" style="columns:2;column-fill:auto;gap:0;width:100px;' +
      'height:100px;position:relative"><div id="f" style="display:flex;' +
      'flex-wrap:wrap;height:150px;align-content:space-between">' +
      '<div style="height:50px;width:50px"></div>' +
      '<div style="height:10px;width:25px"></div>' +
      '<div style="height:50px;width:25px;break-inside:avoid"></div>' +
      '<div style="height:25px;width:50px"></div></div>' +
      '<div id="e" style="position:absolute;height:13px;width:50px"></div>' +
      '</div>',
    200,
  );
  const el = view(node);
  const pieces = COLUMN_PIECES.get(boxOf(el, 'f') as never)?.map((p) => [
    p.x,
    p.y,
    p.height,
  ]);
  assert.deepStrictEqual(pieces, [
    [0, 0, 100],
    [50, 0, 50],
  ]);
  assert.deepStrictEqual(at(el, 'e', 'm'), [50, 50, 50, 13]);
});

test('an item margin that makes a flex box taller is dropped at a break', async () => {
  // single-line-row-flex-fragmentation-040
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="m" style="columns:2;column-fill:auto;gap:0;width:100px;' +
      'height:100px"><div style="display:flex"><div style="margin-bottom:' +
      '150px"><div style="height:50px;width:50px"></div></div></div>' +
      '<div id="b" style="height:100px;width:50px"></div></div>',
    200,
  );
  assert.deepStrictEqual(at(view(node), 'b', 'm'), [50, 0, 50, 100]);
});

test('an out-of-flow box short enough for its column is cut where what it holds runs on past it', async () => {
  // CSS Fragmentation 3: the box fits its column and its child does not;
  // moved whole, the child hung down past the container where Blink cuts it
  // into the columns after (WPT's out-of-flow-in-multicolumn-002)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-fill:auto;gap:0;width:100px;height:100px">' +
      '<div style="position:relative"><div style="position:absolute;height:10px;width:20px">' +
      '<div id="c" style="height:250px;width:20px"></div></div></div></div>',
  );
  const pieces = COLUMN_PIECES.get(boxOf(view(node), 'c') as never)?.map(
    (p) => [p.x, p.y, p.height],
  );
  assert.deepStrictEqual(pieces, [
    [0, 0, 100],
    [50, 0, 100],
    [100, 0, 50],
  ]);
});

test("a flex box's row gap that a column break falls in has no rule, however narrow the rule", async () => {
  // multi-line-row-flex-fragmentation-094: three lines 50px tall spread
  // over 180px, so 15px between them, in columns 60px tall. The second
  // gap runs from 50px to 65px down the second column, and the break at
  // 60px takes it away, though the 5px rule at its middle, 55px to 60px,
  // is wholly in the column
  const items = '<div style="width:70px;height:50px"></div>'.repeat(6);
  const doc = (rule: string) =>
    '<div style="columns:2;height:60px;width:290px;gap:10px">' +
    '<div style="display:flex;flex-wrap:wrap;width:140px;height:180px;' +
    `align-content:space-between;${rule}">${items}</div></div>`;
  assert.deepStrictEqual(
    await rulesIn(doc('row-rule:5px solid #ffd700'), '#ffd700'),
    [],
  );
  // and a gap no break reaches keeps it
  assert.deepStrictEqual(
    await rulesIn(
      '<div style="columns:2;column-fill:auto;height:100px;width:290px;' +
        'gap:10px"><div style="display:flex;flex-wrap:wrap;width:140px;' +
        'height:80px;row-gap:20px;row-rule:4px solid #ffd700">' +
        '<div style="width:140px;height:30px"></div>'.repeat(2) +
        '</div></div>',
      '#ffd700',
    ),
    [[0, 38, 140, 4]],
  );
});

test('a box cut where it holds nothing keeps its border whole: one whose top border does not fit goes on to the next column', async () => {
  const { node } = await render(
    '<!doctype html><html><head><style>body{margin:0}</style></head><body>' +
      '<div style="columns:4;column-gap:10px;column-fill:auto;width:430px;height:100px">' +
      '<div style="height:95px"></div>' +
      '<div id="b" style="border:10px solid;height:100px"></div></div></body></html>',
    500,
  );
  const box = boxOf(view(node), 'b') as unknown as Box;
  const rects = (COLUMN_PIECES.get(box) ?? []).map((r) => [
    r.x,
    r.y,
    r.width,
    r.height,
  ]);
  // its top border in the second column, its bottom one in the third
  assert.deepStrictEqual(rects, [
    [110, 0, 100, 100],
    [220, 0, 100, 20],
  ]);
});

test('a box’s bottom padding goes with its last content, which no break comes between', async () => {
  const { node } = await render(
    '<!doctype html><html><head><style>body{margin:0}</style></head><body>' +
      '<div id="c" style="columns:2;width:100px;column-gap:0">' +
      '<div style="padding:25px 0"><div style="contain:size;height:50px"></div></div>' +
      '</div></body></html>',
    300,
  );
  const el = view(node);
  // the content and the padding under it are one thing no break falls in,
  // which the balanced columns are as tall as
  assert.equal(
    el.elementRect(findById(el.document, 'c') as never)!.height,
    100,
  );
});

test('the last line of a box goes on with its end padding where the padding does not fit, rather than the padding hanging out', async () => {
  // WPT's css-break/break-at-end-container-edge-000: two lines of 50px
  // and a bottom padding of 50px, in columns of 100px. The padding goes
  // with the last line, so that line starts the second column. The
  // padding hung out of the first column under both lines, as it may for
  // what has nothing before it in its column (multicol-fill-balance-008)
  const { node } = await render(
    '<style>body{margin:0}.c{display:inline-block;vertical-align:top;' +
      'width:100%;height:50px;line-height:50px}</style>' +
      '<div style="columns:2;column-fill:auto;column-gap:0;width:100px;' +
      'height:100px;orphans:1;widows:1"><div id="b" style="padding-bottom:50px">' +
      '<div class="c"></div><div id="l" class="c"></div></div></div>',
  );
  const el = view(node);
  assert.deepStrictEqual([boxOf(el, 'l').x, boxOf(el, 'l').y], [50, 0]);
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(el, 'b') as never)?.map((p) => [
      p.x,
      p.y,
      p.height,
    ]),
    [
      [0, 0, 100],
      [50, 0, 100],
    ],
  );
});

test('a box a forced break inside it ends in a column fills that column to its foot', async () => {
  // WPT's css-break/flexbox/auto-block-size-with-max-block-size, and Chrome's
  // rectangles: a break leaves the rest of the column to the box, whether it
  // was forced or what comes next did not fit
  const items =
    '<div class="i"></div><div class="i"></div><div class="i"></div>';
  for (const [style, last] of [
    ['', 20],
    ['display:grid', 20],
    ['display:flex;flex-flow:row wrap;align-content:start', 20],
    ['display:flex;flex-flow:column', 20],
    ['padding-bottom:10px;border-bottom:5px solid', 35],
    ['display:flex;flex-flow:column;padding-bottom:10px', 30],
  ] as const) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}.i{flex:none;width:100px;' +
        'height:20px}.i:not(:last-child){break-after:column}</style>' +
        '<div style="columns:1;gap:0;column-fill:auto;width:100px;' +
        `height:100px"><div id="f" style="${style}">${items}</div></div>`,
    );
    const n = view(node);
    assert.deepStrictEqual(
      n
        .elementRects(findById(n.document, 'f') as never)!
        .map((r) => [r.x, r.y, r.width, r.height].join()),
      ['0,0,100,100', '100,0,100,100', `200,0,100,${last}`],
      style,
    );
  }
});

test('a box that clones its edges at a break has them in every column, and they take room', async () => {
  const { node } = await render(
    '<style>body{margin:0}.m{columns:2;column-fill:auto;gap:0;' +
      'width:200px;height:100px}</style>' +
      // a box with content, 15px of edge at either end: the first column
      // holds 70px of the child and keeps 15px at its foot for the
      // cloned end edge, and the second starts below a cloned start edge
      // (WPT's css-break/box-decoration-break-clone-001)
      '<div class="m"><div id="a" style="box-decoration-break:clone;' +
      'padding:5px 0;border-block:10px solid green">' +
      '<div id="ac" style="height:140px"></div></div></div>' +
      // a box with nothing in it: cut 15px short of the foot, and what
      // follows it goes on below its second piece (clone-004)
      '<div class="m"><div id="b" style="box-decoration-break:clone;' +
      'padding:5px 0;border-block:10px solid green;height:80px"></div>' +
      '<div id="n" style="height:60px"></div></div>' +
      // nested: each piece holds the edges of the boxes in it (clone-033's
      // shape), and a box sliced as the default keeps none at the break
      '<div class="m"><div id="o" style="box-decoration-break:clone;' +
      'border-block:5px solid">' +
      '<div id="i" style="border-block:10px solid">' +
      '<div style="height:150px"></div></div></div></div>' +
      // a break that falls where the box ends breaks nothing in it
      // (clone-003)
      '<div class="m"><div id="e" style="box-decoration-break:clone;' +
      'border-block:15px solid;height:70px">' +
      '<div style="height:185px"></div></div></div>' +
      // a sliced box around a cloned one: its pieces reach over the edges
      // cloned in it, to the column's top and foot (clone-008)
      '<div class="m"><div id="s"><div style="box-decoration-break:clone;' +
      'padding:10px 0"><div style="height:160px"></div></div></div></div>',
    300,
  );
  const el = view(node);
  const pieces = (id: string) =>
    COLUMN_PIECES.get(boxOf(el, id) as never)?.map((p) => [
      p.x,
      p.y - boxOf(el, id).y,
      p.width,
      p.height,
      p.cloned ?? false,
    ]);
  assert.deepStrictEqual(pieces('a'), [
    [0, 0, 100, 100, true],
    [100, 0, 100, 100, true],
  ]);
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(el, 'ac') as never)?.map((p) => [p.y, p.height]),
    [
      [boxOf(el, 'a').y + 15, 70],
      [boxOf(el, 'a').y + 15, 70],
    ],
    'the content between the edges',
  );
  assert.deepStrictEqual(pieces('b'), [
    [0, 0, 100, 100, true],
    [100, 0, 100, 40, true],
  ]);
  const n = boxOf(el, 'n');
  assert.deepStrictEqual(
    [n.x, n.y - boxOf(el, 'b').y],
    [100, 40],
    'after the second piece',
  );
  assert.deepStrictEqual(pieces('o'), [
    [0, 0, 100, 100, true],
    [100, 0, 100, 90, true],
  ]);
  // the inner box slices: no edge at the break, and the outer box's
  // start edge above where it goes on
  const inner = COLUMN_PIECES.get(boxOf(el, 'i') as never)!;
  assert.deepStrictEqual(
    inner.map((p) => [p.y - boxOf(el, 'o').y, p.height, p.cloned ?? false]),
    [
      [5, 90, false],
      [5, 80, false],
    ],
  );
  assert.deepStrictEqual(
    pieces('e'),
    [[0, 0, 100, 100, true]],
    'all of it in the first column, its child going on alone',
  );
  assert.deepStrictEqual(pieces('s'), [
    [0, 0, 100, 100, false],
    [100, 0, 100, 100, false],
  ]);
});

test('a block that is a formatting context of its own breaks across columns, unless it scrolls or clips', async () => {
  const { node } = await render(
    '<style>body{margin:0}.m{columns:2;column-fill:auto;gap:0;' +
      'width:200px;height:100px}</style>' +
      // a `flow-root` is broken as any block is (CSS Fragmentation 3, 4.1)
      '<div class="m"><div id="f" style="display:flow-root">' +
      '<div style="height:60px"></div><div style="height:60px"></div>' +
      '</div></div>' +
      // one that scrolls goes whole, overflowing its column
      '<div class="m"><div id="o" style="overflow:hidden;height:150px">' +
      '<div style="height:60px"></div><div style="height:60px"></div>' +
      '</div></div>' +
      // one that holds a float that cannot be cut goes with it
      '<div class="m"><div style="height:30px"></div>' +
      '<div id="u" style="display:flow-root">' +
      '<div style="float:left;width:50px;height:100px;overflow:hidden">' +
      '</div></div></div>' +
      // and one that holds a float with nothing in it is cut with it
      '<div class="m"><div id="c" style="display:flow-root">' +
      '<div style="float:left;width:50px;height:150px"></div></div></div>',
    300,
  );
  const el = view(node);
  const pieces = (id: string) =>
    COLUMN_PIECES.get(boxOf(el, id) as never)?.map((p) => [
      p.x,
      p.y - boxOf(el, id).y,
      p.height,
    ]);
  assert.deepStrictEqual(pieces('f'), [
    [0, 0, 100],
    [100, 0, 20],
  ]);
  assert.strictEqual(pieces('o'), undefined, 'goes whole');
  const u = boxOf(el, 'u');
  assert.deepStrictEqual(
    [pieces('u'), u.x, u.height],
    [undefined, 100, 100],
    'in the next column, whole',
  );
  assert.deepStrictEqual(pieces('c'), [
    [0, 0, 100],
    [100, 0, 50],
  ]);
});

test('a relative offset in a box columns broke is a percentage of the column it was laid out in', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:4;column-fill:auto;gap:0;width:200px;height:100px">' +
      '<div id="i" style="width:20px">' +
      '<div id="r" style="position:relative;left:100%;height:300px"></div>' +
      '</div></div>',
    300,
  );
  const el = view(node);
  const at = (id: string) =>
    COLUMN_PIECES.get(boxOf(el, id) as never)?.map((p) => p.x);
  // past the 20px it was laid out in, in each column, and not past the
  // rectangle around all the pieces (WPT's
  // css-break/box-decoration-break-clone-030)
  assert.deepStrictEqual(at('i'), [0, 50, 100]);
  assert.deepStrictEqual(at('r'), [20, 70, 120]);
});

test('a float in a box that clones its edges steers clear of those a break clones', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      // two columns of a box 40px at either edge: the float has 20px of the
      // first, between the edges, and in the second goes on under the start
      // edge and over the box's own end edge, which is no cloned one
      // (WPT's css-break/box-decoration-break-clone-006)
      '<div style="columns:4;column-fill:auto;gap:0;width:100px;height:100px">' +
      '<div id="c" style="box-decoration-break:clone;border:solid;' +
      'border-width:40px 0;height:40px">' +
      '<div id="f" style="float:left;width:100%;height:280px"></div>' +
      '</div></div>',
    300,
  );
  const el = view(node);
  const top = boxOf(el, 'c').y;
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(el, 'f') as never)?.map((p) => [
      p.x,
      p.y - top,
      p.height,
    ]),
    [
      [0, 40, 20],
      [25, 40, 60],
      [50, 0, 100],
      [75, 0, 100],
    ],
  );
});

test('a piece of a box that clones its edges fills the column a break ends it in', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      // a forced break after 20px of content: the first piece runs on to
      // the column's foot, its cloned end edge there, as Blink fills a
      // fragment a break ends (WPT's css-break/box-decoration-break-clone-020)
      '<div style="columns:2;column-fill:auto;gap:0;width:100px;height:100px">' +
      '<div id="c" style="box-decoration-break:clone;border:solid;' +
      'border-width:20px 0 10px">' +
      '<div style="height:20px"></div>' +
      '<div style="break-before:column;height:70px"></div>' +
      '</div></div>',
    300,
  );
  const el = view(node);
  const top = boxOf(el, 'c').y;
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(el, 'c') as never)?.map((p) => [
      p.x,
      p.y - top,
      p.height,
    ]),
    [
      [0, 0, 100],
      [50, 0, 100],
    ],
  );
});

test('a box columns broke casts its shadow from each piece, and none at a break', async () => {
  const { node } = await render(
    '<!doctype html><html><head><style>body{margin:0}</style></head><body>' +
      '<div style="columns:3;column-gap:50px;column-fill:auto;margin:50px;width:400px;height:100px">' +
      '<div style="box-shadow:0 0 0 10px red;width:50px;height:250px"></div>' +
      '</div></body></html>',
    600,
  );
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops);
  const reds = ops.filter(
    (op) => op.op === 'fill' && op.style === parseColor('red'),
  );
  // one a piece, where there were none
  assert.equal(reds.length, 3, JSON.stringify(reds));
  // each cut to its piece and the shadow's reach past its sides, and past
  // the top of the first and the bottom of the last alone
  const clips = ops.filter(
    (op): op is Extract<PaintOp, { op: 'clip' }> =>
      op.op === 'clip' && op.w === 70,
  );
  assert.deepStrictEqual(
    clips.map((c) => [c.x, c.y, c.h]),
    [
      [40, 40, 110],
      [190, 50, 100],
      [340, 50, 60],
    ],
  );
});

test('a row rule is drawn in the row gaps between rows of columns, and a column rule stops at them', async () => {
  // WPT's multicol-gap-decorations-001 and
  // multicol-column-rule-final-row-overflow: two rows of three columns 60px
  // tall, a 10px gap between them, with a row rule across it and the
  // column rules broken at it
  const doc =
    '<div style="width:200px;height:130px;column-count:3;' +
    'column-width:60px;column-height:60px;gap:10px;column-wrap:wrap;' +
    'column-rule:10px solid #0000ff;row-rule:10px solid #ffd700">' +
    '<p style="height:60px;margin:0"></p>'.repeat(6) +
    '</div>';
  assert.deepStrictEqual(await rulesIn(doc, '#ffd700'), [[0, 60, 200, 10]]);
  assert.deepStrictEqual(await rulesIn(doc, '#0000ff'), [
    [60, 0, 10, 60],
    [60, 70, 10, 60],
    [130, 0, 10, 60],
    [130, 70, 10, 60],
  ]);
});

test("a flex box's rules go by its lines, in each column it is broken into", async () => {
  const flex = (style: string, items: string, outer = '') =>
    `<div style="columns:2;column-gap:10px;column-fill:auto;width:230px;${outer}">` +
    '<div style="display:flex;flex-wrap:wrap;gap:10px;width:110px;' +
    `column-rule:10px solid #0000ff;row-rule:10px solid #ffd700;${style}">` +
    `${items}</div></div>`;
  const box = (h: number, w = 50) =>
    `<p style="margin:0;width:${w}px;height:${h}px"></p>`;
  // a column's rule between its lines is as long as it is, in each column
  // (WPT css-gaps/flex/fragmentation/flex-gap-decorations-fragmentation-005)
  const column = flex(
    'flex-direction:column;height:110px',
    box(50).repeat(4),
    'height:60px',
  );
  assert.deepStrictEqual(await rulesIn(column, '#0000ff'), [
    [50, 0, 10, 60],
    [170, 0, 10, 50],
  ]);
  // a line goes on down the column after with the rules its items there
  // have before them (-034)
  const row = flex(
    'column-rule-color:#0000ff',
    box(20, 30) + box(50, 30) + box(20, 30),
    'height:40px',
  );
  assert.deepStrictEqual(await rulesIn(row, '#0000ff'), [
    [30, 0, 10, 40],
    [70, 0, 10, 40],
    [150, 0, 10, 10],
  ]);
  // and an unbroken one's are as large as `align-content` made them, where
  // what is on them is smaller (flex-gap-decorations-046)
  const stretched =
    '<div style="display:flex;flex-wrap:wrap;gap:0 10px;width:50px;' +
    'height:160px;row-rule:10px solid #ffd700">' +
    `${box(50)}${box(50)}</div>`;
  assert.deepStrictEqual(await rulesIn(stretched, '#ffd700'), [
    [0, 75, 50, 10],
  ]);
});

test("a grid's rules stop at a break: none across a gap the break is after, and its column rules go on to the break through it", async () => {
  // WPT css-gaps/grid/fragmentation/grid-gap-decorations-fragmentation-011
  // and -024: rows of 50px, 20px apart, the third put in the next column
  const doc = (third: string, height: number) =>
    `<div style="columns:2;column-gap:10px;column-fill:auto;width:230px;height:${height}px">` +
    '<div style="display:grid;grid-template:repeat(3,50px)/50px 50px;' +
    'gap:20px 10px;column-rule:6px solid #0000ff;row-rule:10px solid #ffd700">' +
    '<p></p>'.repeat(4) +
    `<p style="${third}"></p><p></p></div></div>`;
  const forced = doc('break-before:column', 200);
  assert.deepStrictEqual(await rulesIn(forced, '#ffd700'), [[0, 55, 110, 10]]);
  assert.deepStrictEqual(await rulesIn(forced, '#0000ff'), [
    [52, 0, 6, 200],
    [172, 0, 6, 50],
  ]);
  assert.deepStrictEqual(await rulesIn(doc('', 130), '#0000ff'), [
    [52, 0, 6, 130],
    [172, 0, 6, 50],
  ]);
});

test('a grid with empty rows, and a subgrid, break between their rows, where the gap is dropped', async () => {
  // rows of 20px, 10px apart, in columns 50px tall: the gap after the second
  // row is at the break, and the third starts the next column
  const columns = (content: string) =>
    '<div style="columns:2;column-gap:10px;column-fill:auto;width:210px;' +
    `height:50px">${content}</div>`;
  const grid = (content: string, more = '') =>
    '<div style="display:grid;grid-template:repeat(3,20px)/40px 40px;' +
    `gap:10px;${more}">${content}</div>`;
  // one with nothing in it, each piece the whole box's fill from where it
  // starts, clipped to it (WPT css-gaps/grid/fragmentation/
  // grid-gap-decorations-fragmentation-016)
  assert.deepStrictEqual(
    await rulesIn(columns(grid('', 'background:#ffa500')), '#ffa500'),
    [
      [0, 0, 100, 80],
      [110, -60, 100, 80],
    ],
  );
  // a subgrid of every row, with nothing in it (WPT css-gaps/grid/subgrid/
  // fragmentation/subgrid-gap-decorations-fragmentation-009)
  const sub = (content: string) =>
    grid(
      '<div style="display:grid;grid:subgrid/subgrid;grid-area:1/1/-1/3;' +
        `background:#ffa500">${content}</div>`,
    );
  assert.deepStrictEqual(await rulesIn(columns(sub('')), '#ffa500'), [
    [0, 0, 90, 80],
    [110, -60, 90, 80],
  ]);
  // and beside an item that goes on through the gap the rows after it start
  // the column too, as tall there as that item makes their row (-021)
  const beside = sub(
    '<p style="margin:0;grid-area:1/1/-1/2"></p>' +
      '<p style="margin:0;grid-area:3/2;background:#0000ff"></p>',
  );
  assert.deepStrictEqual(await rulesIn(columns(beside), '#0000ff'), [
    [160, 0, 40, 30],
  ]);
});

test('the break rules in a line of a column flex box that wraps are its own, and those at its ends the box takes', async () => {
  // five columns 20px wide and 100px tall, the flex box after `before`
  const at = async (items: string, height: number, before = '') => {
    const { node } = await render(
      '<body style="margin:0"><div style="columns:5;column-gap:0;' +
        `column-fill:auto;width:100px;height:100px">${before}` +
        '<div style="display:flex;flex-flow:column wrap;align-content:flex-start;' +
        `height:${height}px">${items}</div></div>`,
      600,
    );
    const el = view(node);
    return (id: string) => {
      const b = boxOf(el, id);
      return [b.x, b.y];
    };
  };
  const item = (id: string, h: number, style = '') =>
    `<div id="${id}" style="width:5px;height:${h}px;${style}"></div>`;
  // a break avoided before an item at the column's foot goes before the one
  // ahead of it, in its own line alone (WPT css-break/flexbox/
  // multi-line-column-flex-fragmentation-018)
  const avoided = await at(
    item('a', 50) +
      item('b', 50) +
      item('c', 350, 'break-before:avoid') +
      item('d', 50) +
      item('e', 50) +
      item('f', 400),
    450,
  );
  assert.deepStrictEqual(avoided('b'), [20, 0]);
  assert.deepStrictEqual(avoided('e'), [5, 50]);
  // a forced one starts the next column in its line, its item drawn up by a
  // negative margin (-032)
  const forced = await at(
    item('a', 50) +
      item('b', 60, 'break-before:column;margin-top:-20px') +
      item('c', 90),
    100,
  );
  assert.deepStrictEqual(forced('b'), [20, -20]);
  assert.deepStrictEqual(forced('c'), [5, 0]);
  // and one avoided after the last item of a line is avoided after the box
  // (-024), which goes on with the block after it
  const after = await at(
    item('a', 25) + item('b', 25, 'break-after:avoid') + item('c', 50),
    50,
    '<div style="height:50px"></div>',
  );
  assert.deepStrictEqual(after('a'), [0, 50]);
});

test("balanced columns are as tall as what overflows a flex box's item past a forced break", async () => {
  // WPT css-break/flexbox/single-line-column-flex-fragmentation-032: 10px
  // and 90px of overflow come after the break, in the second column
  const { node } = await render(
    '<body style="margin:0"><div id="m" style="columns:2;column-gap:0;width:100px">' +
      '<div style="display:flex;flex-direction:column;height:50px">' +
      '<div style="height:5px"></div>' +
      '<div style="height:10px;break-before:column"></div>' +
      '<div style="height:5px"><div style="height:90px;background:#00f"></div>' +
      '</div></div></div>',
    600,
  );
  assert.equal(boxOf(view(node), 'm').height, 100);
});

test("a table's repeated header is drawn with what is positioned in it, a positioned table's too", async () => {
  // WPT css-break/table/repeated-section/abspos.tentative and
  // forced-break-before-repeated-footer-001.tentative
  for (const table of ['', 'position:relative;']) {
    const rects = await rulesIn(
      '<div style="columns:3;column-gap:0;column-fill:auto;width:90px;height:100px">' +
        `<div style="display:table;${table}">` +
        '<div style="display:table-header-group;break-inside:avoid;position:relative">' +
        '<div style="height:20px"><div style="position:absolute;width:30px;' +
        'height:20px;background:#00ff00"></div></div></div>' +
        '<div style="width:30px;height:200px"></div></div></div>',
      '#00ff00',
    );
    assert.deepStrictEqual(
      rects.map((r) => r[0]).sort((a, b) => a - b),
      [0, 30, 60],
      table,
    );
  }
});

test("a table's repeated header and footer are moved by their own offsets in every column", async () => {
  // WPT css-break/table/repeated-section/block-in-inline.tentative
  for (const moved of [
    'position:relative;top:5px;left:5px',
    'transform:translate(5px,5px)',
  ]) {
    const rects = await rulesIn(
      '<div style="columns:3;column-gap:0;column-fill:auto;width:90px;height:100px">' +
        '<div style="display:table">' +
        ['header', 'footer']
          .map(
            (kind) =>
              `<div style="display:table-${kind}-group;break-inside:avoid;${moved}">` +
              '<div style="width:20px;height:20px;background:#00ff00"></div></div>',
          )
          .join('') +
        '<div style="width:30px;height:180px"></div></div></div>',
      '#00ff00',
    );
    assert.deepStrictEqual(
      rects.map((r) => r.slice(0, 2).join()).sort(),
      ['35,5', '35,85', '5,5', '5,85', '65,5', '65,85'],
      moved,
    );
  }
});

test('a column rule in a row of columns a spanner ends stops at the spanner, unless it runs on through it', async () => {
  // WPT's multicol-gap-decorations-002 and -012: two boxes 60px tall
  // balanced into three columns 40px tall before a spanner, in rows of
  // columns 60px tall. The rules of that row are as tall as its columns,
  // and not as the row, which the spanner is in; under
  // `column-rule-break: none` each gap's rule runs on from the top to the
  // last row's foot
  const doc = (more: string) =>
    '<div style="width:200px;height:200px;column-count:3;' +
    'column-width:60px;column-height:60px;gap:10px;column-wrap:wrap;' +
    `column-fill:auto;column-rule:10px solid #0000ff;${more}">` +
    '<p style="height:60px;margin:0"></p>'.repeat(2) +
    '<h2 style="column-span:all;margin:0;height:18px"></h2>' +
    '<p style="height:60px;margin:0"></p>'.repeat(3) +
    '</div>';
  const rules = await rulesIn(doc(''), '#0000ff');
  assert.deepStrictEqual(rules.slice(0, 2), [
    [60, 0, 10, 40],
    [130, 0, 10, 40],
  ]);
  assert.deepStrictEqual(
    await rulesIn(doc('column-rule-break:none'), '#0000ff'),
    [
      [60, 0, 10, 130],
      [130, 0, 10, 130],
    ],
  );
});

test("a multicol container another's columns break has its rules in each piece, and none in a row gap a break ends", async () => {
  // WPT's multicol-gap-decorations-fragmentation-001: rows of one column
  // 40px tall, 20px apart, in outer columns 120px tall. The first and the
  // third row gap are in a column each; the second ends where the first
  // outer column does, and a break follows it, so it has no rule
  const doc =
    '<div style="columns:2;column-fill:auto;column-gap:40px;width:240px;' +
    'height:120px"><div style="column-count:1;column-width:100px;' +
    'column-height:40px;column-wrap:wrap;row-gap:20px;' +
    'row-rule:10px solid #ffd700">' +
    '<div style="height:40px"></div>'.repeat(4) +
    '</div></div>';
  assert.deepStrictEqual(await rulesIn(doc, '#ffd700'), [
    [0, 45, 100, 10],
    [140, 45, 100, 10],
  ]);
});

metric(
  "a vertical-lr table's collapsed borders are at its rows' own lines in columns",
  async () => {
    // WPT's css-break/table/table-collapsed-borders-paint-vlr-rtl: each row's
    // border is over the line the row before it ends at, where every line
    // had the border of the line before. Chrome has the rows at 5 to 55,
    // 55 on to 35 in the second column, and 35 to 75 there
    const row = (width: number, color: string): string =>
      `<tr style="block-size:${width}px">` +
      `<td style="border:10px solid ${color}"></td></tr>`;
    const table = (before: number, height: number): string =>
      '<!DOCTYPE html><style>body{margin:0;background:#ffffff;' +
      'writing-mode:vertical-lr}td{padding:0}</style>' +
      '<div style="columns:2;gap:0;column-fill:auto;inline-size:200px;' +
      `block-size:${height}px"><div style="block-size:${before}px"></div>` +
      '<table style="border-collapse:collapse;inline-size:100%">' +
      row(50, '#00ff00') +
      row(80, '#000000') +
      row(40, '#0000ff') +
      '</table></div>';
    for (const [before, height, points] of [
      [
        0,
        100,
        [
          [5, 50, '#00ff00'],
          [55, 50, '#00ff00'],
          [35, 150, '#000000'],
          [75, 150, '#0000ff'],
          [55, 150, '#ffffff'],
        ],
      ],
      // and in one that is whole in its column
      [
        20,
        240,
        [
          [25, 50, '#00ff00'],
          [75, 50, '#00ff00'],
          [155, 50, '#000000'],
          [195, 50, '#0000ff'],
        ],
      ],
    ] as const) {
      const { node, result } = await render(table(before, height));
      const { abs } = view(node) as unknown as {
        abs: { x: number; y: number };
      };
      for (const [x, y, colour] of points) {
        await expectPixel(result.ctx, abs.x + x, abs.y + y, colour, {
          message: `${before} ${x},${y}`,
        });
      }
    }
  },
);

test('a vertical multicol container has its rows of columns and their row rules, a vertical-lr one from its left', async () => {
  // WPT's multicol-gap-decorations-writing-mode and -multi-value-writing-mode:
  // rows of two columns 50px tall, three of them, the row rules orange then
  // purple. The frame turns the container, and the rules are drawn in it:
  // a vertical-rl container's first row gap is at the frame's top, which
  // is the page's right, and a vertical-lr one's at its foot, the page's
  // left, as its rows are put back across
  const doc = (mode: string) =>
    `<div style="writing-mode:${mode};column-count:2;column-width:50px;` +
    'column-height:50px;gap:10px;column-wrap:wrap;width:170px;' +
    'height:110px;row-rule-color:#ffa500,#800080;row-rule-style:solid;' +
    'row-rule-width:10px">' +
    '<div style="width:50px;height:50px"></div>'.repeat(6) +
    '</div>';
  const at = async (mode: string, color: string) =>
    (await rulesIn(doc(mode), color)).map((r) => r.map(Math.round));
  assert.deepStrictEqual(await at('vertical-rl', '#ffa500'), [
    [170, 50, 110, 10],
  ]);
  assert.deepStrictEqual(await at('vertical-rl', '#800080'), [
    [170, 110, 110, 10],
  ]);
  assert.deepStrictEqual(await at('vertical-lr', '#ffa500'), [
    [170, 110, 110, 10],
  ]);
  assert.deepStrictEqual(await at('vertical-lr', '#800080'), [
    [170, 50, 110, 10],
  ]);
});

test("a right-to-left multicol container's rule lists go from its right", async () => {
  // WPT's multicol-gap-decorations-multi-value-direction: four columns,
  // red, green and blue rules, the first gap at the start of the line,
  // which is its right, in rows of columns and in one row
  const doc = (wrap: boolean) =>
    '<div style="direction:rtl;width:230px;height:170px;column-count:4;' +
    'column-width:50px;gap:10px;' +
    (wrap ? 'column-height:50px;column-wrap:wrap;' : 'column-fill:auto;') +
    'column-rule-color:#ff0000,#00ff00,#0000ff;column-rule-style:solid;' +
    'column-rule-width:10px">' +
    `<div style="height:${wrap ? 50 : 170}px;contain:size"></div>`.repeat(
      wrap ? 8 : 4,
    ) +
    '</div>';
  assert.deepStrictEqual(await rulesIn(doc(true), '#ff0000'), [
    [170, 0, 10, 50],
    [170, 60, 10, 50],
  ]);
  assert.deepStrictEqual(await rulesIn(doc(true), '#0000ff'), [
    [50, 0, 10, 50],
    [50, 60, 10, 50],
  ]);
  assert.deepStrictEqual(await rulesIn(doc(false), '#ff0000'), [
    [170, 0, 10, 170],
  ]);
  assert.deepStrictEqual(await rulesIn(doc(false), '#0000ff'), [
    [50, 0, 10, 170],
  ]);
});

test('a rule shown between every column is drawn between the columns there are, as tall as the content box', async () => {
  // WPT's multicol-gap-decorations-visibility-all-empty-columns: three
  // columns filled to a height of their own, only the first holding
  // something; the rules are between all three, as tall as the container
  assert.deepStrictEqual(
    await rulesIn(
      '<div style="width:320px;height:100px;columns:3;column-fill:auto;' +
        'column-gap:20px;column-rule:6px solid #0000ff;' +
        'column-rule-visibility-items:all"><div style="height:80px"></div>' +
        '</div>',
      '#0000ff',
    ),
    [
      [100, 0, 6, 100],
      [214, 0, 6, 100],
    ],
  );
  // and -026: balanced columns are only those that hold something, three
  // past a spanner, and the rules between them run on through every row
  // to the content box's foot
  assert.deepStrictEqual(
    await rulesIn(
      '<div style="width:400px;height:100px;column-width:50px;gap:5px;' +
        'column-rule:5px solid #ffd700;rule-visibility-items:all;' +
        'rule-break:none"><div style="height:20px;contain:size"></div>' +
        '<div style="column-span:all;height:20px"></div>' +
        '<div style="height:20px;contain:size"></div>'.repeat(3) +
        '</div>',
      '#ffd700',
    ),
    [
      [53, 0, 5, 100],
      [111, 0, 5, 100],
    ],
  );
});

test('a multicol container its content sizes is balanced over what is positioned in it', async () => {
  // WPT's css-break/out-of-flow-in-multicolumn-069: four columns with no
  // height and nothing in their flow but a box positioned 400px tall. It
  // is laid out after the columns are set, so the container is laid out
  // once more with how far it reached: 100px tall, the box cut into each
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="m" style="column-count:4;column-gap:0;width:100px">' +
      '<div style="position:relative"><div id="a" style="position:absolute;' +
      'height:400px;width:25px"></div></div></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'm').height, 100);
  assert.deepStrictEqual(piecesAt(el, 'a', 'm'), [
    [0, 0, 25, 100],
    [25, 0, 25, 100],
    [50, 0, 25, 100],
    [75, 0, 25, 100],
  ]);
});

test('a balanced container whose flow fills its columns is as tall as lets what is positioned after it in', async () => {
  // WPT's css-break/out-of-flow-in-multicolumn-094: two boxes of 100px
  // that cannot break, and a box positioned 100px tall after them. Over
  // 300px, two columns of 150px hold the flow, and leave the box a third
  // column: 200px takes both boxes in the first, and the box in the second
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="m" style="width:200px;columns:2;column-gap:0">' +
      '<div style="contain:size;height:100px"></div>' +
      '<div style="contain:size;height:100px"></div>' +
      '<div style="position:relative"><div id="a" style="position:absolute;' +
      'height:100px;width:100%"></div></div></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'm').height, 200);
  assert.deepStrictEqual(at(el, 'a', 'm'), [100, 0, 100, 100]);
});

test('a box positioned in a balanced container that fits one column after the container is laid out again keeps no pieces of the first cut', async () => {
  // WPT's css-break/out-of-flow-in-multicolumn-084: one column of 63px
  // of flow, and a box positioned 50px down it 50px tall. Laid out again
  // 100px tall for how far the box reached, the box fits the column, and
  // kept the two pieces the first cut made of it
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="m" style="columns:1;width:100px"><div style="height:50px">' +
      '</div><div style="position:relative;height:13px"><div id="a" ' +
      'style="position:absolute;width:100%;height:50px"></div></div></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'm').height, 100);
  assert.deepStrictEqual(piecesAt(el, 'a', 'm'), []);
});

test('a multicol container is laid out once more for what is positioned in it, and no more', async () => {
  // where what it is balanced over moved every time, the document would be
  // laid out again for good: it is laid out twice, and no more
  const settle = stripReach.settle;
  let passes = 0;
  stripReach.settle = function (this: typeof stripReach) {
    passes += 1;
    const decided = this.decided.map((d) => d.box);
    settle.call(this);
    return decided;
  };
  try {
    passes = 0;
    await render(
      '<style>body{margin:0}</style>' +
        '<div style="column-count:4;column-gap:0;width:100px">' +
        '<div style="position:relative"><div style="position:absolute;' +
        'height:400px;width:25px"></div></div></div>',
    );
  } finally {
    stripReach.settle = settle;
  }
  // a layout that ends at all, which took both passes
  assert.ok(passes >= 2, `${passes} passes`);
});

test("a multicol container another's columns break, its edges cloned, has its rules in each piece inside them", async () => {
  // WPT's multicol-gap-decorations-006: a container of two columns, 10px
  // of cloned padding at each break, in outer columns 100px tall. Its rule
  // is drawn in both pieces, where what it holds stands in each: 80px of
  // its content in the first, the 45px its second row of columns comes to
  // in the second, and in neither piece's padding
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:3;column-fill:auto;height:100px;width:620px;' +
      'gap:10px"><div style="columns:2;box-decoration-break:clone;' +
      'padding:10px;column-rule:1px solid #008000;gap:10px">' +
      '<div style="height:250px"></div></div></div>',
  );
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops);
  const ink = parseColor('#008000');
  const shown: number[][] = [];
  let clip: number[] | null = null;
  for (const op of ops) {
    if (op.op === 'clip') clip = [op.x, op.y, op.x + op.w, op.y + op.h];
    else if (op.op === 'fill' && op.style === ink && clip) {
      const top = Math.max(op.y, clip[1]);
      const bottom = Math.min(op.y + op.h, clip[3]);
      if (bottom <= top) continue;
      // one rule, where two pieces of it meet
      const last = shown[shown.length - 1];
      if (last && last[0] === op.x && last[1] + last[2] === top) {
        last[2] += bottom - top;
      } else shown.push([op.x, top, bottom - top]);
    }
  }
  assert.deepStrictEqual(shown, [
    [100, 10, 80],
    [310, 10, 45],
  ]);
});

test('what is positioned in a row of columns nothing balances is no part of the row before', async () => {
  // the last row under `column-fill: auto` is filled, not balanced, and
  // what is positioned in it was taken for the row before's, the last one
  // balanced: that row grew to hold it, and pushed the spanner and the
  // box down to the container's foot, in columns 5px tall. Chrome's numbers
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="column-count:2;column-fill:auto;column-gap:0;' +
      'height:140px;width:100px"><div id="b" style="height:60px"></div>' +
      '<div style="column-span:all;height:5px"></div>' +
      '<div style="position:relative"><div id="a" style="position:absolute;' +
      'width:50px;height:200px"></div></div></div>',
    300,
  );
  const el = view(node);
  const pieces = (id: string) =>
    COLUMN_PIECES.get(boxOf(el, id) as never)?.map((p) => [
      p.x,
      p.y,
      p.width,
      p.height,
    ]);
  assert.deepStrictEqual(
    pieces('b'),
    [
      [0, 0, 50, 30],
      [50, 0, 50, 30],
    ],
    'balanced over itself alone',
  );
  assert.deepStrictEqual(
    pieces('a'),
    [
      [0, 35, 50, 105],
      [50, 35, 50, 95],
    ],
    'in the row under the spanner',
  );
});

test('a row of columns a spanner ends is balanced over what is positioned in it', async () => {
  // WPT's css-break/out-of-flow-in-multicolumn-015: a block 100px tall
  // before a spanner, a box positioned in it 160px tall. The row is
  // balanced over the box, two columns of 80px, and the spanner comes
  // under them
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="m" style="columns:2;width:100px;height:100px;' +
      'column-fill:auto;column-gap:0"><div style="height:100px;' +
      'position:relative"><div id="a" style="position:absolute;top:0;' +
      'height:160px;width:50px"></div></div>' +
      '<div id="s" style="column-span:all;height:20px"></div></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 's').y, 80);
  assert.deepStrictEqual(piecesAt(el, 'a', 'm'), [
    [0, 0, 50, 80],
    [50, 0, 50, 80],
  ]);
});

test('column-height and column-wrap set the columns in rows, a row gap apart', async () => {
  // Rows of two columns 30px tall, 10px apart: six boxes of 20px that go
  // whole take a column each, three rows, and the last row is as tall as
  // the others whatever its content comes to (CSS Multi-column 2, 3.7;
  // WPT's column-height-014).
  const u = (id: string) =>
    `<div id="${id}" style="height:20px;contain:size"></div>`;
  const { node } = await render(
    SHEET +
      '<div class="m" id="m" style="column-height:30px;gap:10px 40px">' +
      ['a', 'b', 'c', 'd', 'e', 'f'].map(u).join('') +
      '</div>' +
      // a spanner that does not fit in what is left of its row goes to the
      // next, and what comes after one that ends in a gap to the row after
      '<div class="m" id="n" style="column-height:30px;gap:10px 40px">' +
      u('g') +
      '<div id="s" style="column-span:all;height:30px"></div>' +
      u('h') +
      '</div>',
    700,
  );
  const el = view(node);
  assert.deepStrictEqual(at(el, 'b', 'm'), [320, 0, 280, 20], 'beside');
  assert.deepStrictEqual(at(el, 'c', 'm'), [0, 40, 280, 20], 'a row down');
  assert.deepStrictEqual(at(el, 'f', 'm'), [320, 80, 280, 20], 'the last');
  assert.strictEqual(boxOf(el, 'm').height, 110, 'three rows and the gaps');
  assert.strictEqual(at(el, 's', 'n')[1], 40, 'the spanner, a row down');
  assert.deepStrictEqual(at(el, 'h', 'n'), [0, 80, 280, 20], 'past the gap');
  assert.strictEqual(boxOf(el, 'n').height, 110, 'to the last row');
});

test('the columns shorthand takes a column-height after a slash', async () => {
  const { node } = await render(
    SHEET +
      '<div id="m" style="width:600px;columns:2 / 30px;gap:10px 40px">' +
      '<div id="a" style="height:20px;contain:size"></div>' +
      '<div style="height:20px;contain:size"></div>' +
      '<div id="c" style="height:20px;contain:size"></div></div>',
    700,
  );
  const el = view(node);
  assert.deepStrictEqual(at(el, 'c', 'm'), [0, 40, 280, 20], 'a row down');
});

test('columns balanced about a multicol container are as tall as what cannot break in it', async () => {
  // WPT's css-multicol/multicol-fill-balance-022, and Chrome's rectangles.
  // The first document with columns in a process kept the inner container's
  // layout from one height tried to the next, and came out right, and every
  // one after it was half as tall: so each is laid out twice
  const u = (height: number): string =>
    `<div style="contain:size;height:${height}px"></div>`;
  for (const [style, held, outer, inner] of [
    ['border-top:3px solid', u(97), 100, '0,0,200,100'],
    [
      'border-top:3px solid',
      u(97) + u(97) + u(97),
      100,
      '0,0,200,100 200,0,200,97',
    ],
    ['', u(30) + u(70), 70, '0,0,200,70'],
    [
      'padding-top:10px',
      '<div style="height:200px"></div>',
      55,
      '0,0,200,55 200,0,200,55',
    ],
  ] as const) {
    for (let time = 0; time < 2; time += 1) {
      const { node } = await render(
        '<!DOCTYPE html><style>body{margin:0}</style><div id="a" ' +
          'style="columns:2;gap:0;width:400px"><div id="b" ' +
          `style="columns:2;gap:0;${style}">${held}</div></div>`,
      );
      const n = view(node);
      assert.strictEqual(boxOf(n, 'a').height, outer, held);
      assert.strictEqual(
        n
          .elementRects(findById(n.document, 'b') as never)!
          .map((r) => [r.x, r.y, r.width, r.height].join())
          .join(' '),
        inner,
        held,
      );
      await cleanup();
    }
  }
});

test('balanced columns about a multicol container are balanced over what is positioned in it too', async () => {
  // WPT's css-break/out-of-flow-in-multicolumn-096, and Chrome's
  // rectangles: the two boxes take a column each of 100px, which leaves the
  // positioned one after them none, so the columns are 200px
  for (const [outer, columns] of [
    ['columns:1;gap:0', 1],
    ['', 0],
  ] as const) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}.u{contain:size;height:100px}' +
        `</style><div id="a" style="width:200px;${outer}"><div id="b" ` +
        'style="columns:2;gap:0"><div class="u"></div><div class="u"></div>' +
        '<div style="position:relative"><div id="d" style="position:absolute;' +
        'width:10px;height:100px"></div></div></div></div>',
    );
    const n = view(node);
    assert.deepStrictEqual(
      ['a', 'b', 'd'].map((id) =>
        n
          .elementRects(findById(n.document, id) as never)!
          .map((r) => [r.x, r.y, r.width, r.height].join())
          .join(' '),
      ),
      ['0,0,200,200', '0,0,200,200', '100,0,10,100'],
      `${columns} columns about it`,
    );
  }
});

test('a multicol container balanced about another is as short as its columns can cut that one', async () => {
  // WPT's css-multicol/multicol-breaking-005, multicol-rule-nested-balancing-
  // 003, multicol-fill-balance-026, multicol-nested-030 and -031. The inner
  // one is broken where the outer columns end, whose height is what balancing
  // is to find. Every place is Chrome's
  const inner = 'columns:2;column-gap:0;';
  const lines = (n: number) => 'x<br>'.repeat(n);
  const places = async (inside: string, style = '') => {
    const { node } = await render(
      '<style>body{margin:0;font:16px/20px monospace}</style>' +
        '<div id="m" style="columns:3;column-gap:0;width:300px;' +
        `${style}">${inside}</div>`,
    );
    const el = view(node);
    const pieces = (id: string) => {
      if (!findById(el.document, id)) return '';
      const box = boxOf(el, id);
      return (COLUMN_PIECES.get(box as unknown as Box) ?? [box])
        .map((piece) => `${piece.x},${piece.y},${piece.height}`)
        .join(' ');
    };
    return [boxOf(el, 'm').height, pieces('n'), pieces('b')];
  };
  assert.deepStrictEqual(
    await places(`<div id="n" style="${inner}">${lines(30)}</div>`),
    [100, '0,0,100 100,0,100 200,0,100', ''],
  );
  assert.deepStrictEqual(
    await places(
      `<div id="n" style="${inner}">${lines(30)}</div>`,
      'height:200px',
    ),
    [200, '0,0,100 100,0,100 200,0,100', ''],
    'in a container taller than that',
  );
  // after a block with no room for two lines under it: Chrome has no piece
  // of it in the first column, where this has one with nothing in it
  const [tall, pieces] = await places(
    '<div style="height:60px"></div>' +
      `<div id="n" style="${inner}">${lines(13)}</div>`,
  );
  assert.deepStrictEqual(
    [tall, String(pieces).replace('0,60,20 ', '')],
    [80, '100,0,80 200,0,60'],
  );
  assert.deepStrictEqual(
    await places(
      `<div id="n" style="${inner}height:400px">` +
        '<div id="b" style="height:800px"></div></div>',
      'columns:2;height:250px',
    ),
    [250, '0,0,200 150,0,200', '0,0,200 75,0,200 150,0,200 225,0,200'],
    'one of a height of its own',
  );
  assert.deepStrictEqual(
    await places(
      `<div id="n" style="${inner}column-fill:auto">` +
        '<div id="b" style="height:600px"></div></div>',
    ),
    [
      100,
      '0,0,100 100,0,100 200,0,100',
      '0,0,100 50,0,100 100,0,100 150,0,100 200,0,100 250,0,100',
    ],
    'one that fills its columns in turn',
  );
  for (const fill of ['balance', 'auto']) {
    assert.deepStrictEqual(
      await places(
        `<div id="n" style="${inner}"><div id="b" ` +
          'style="height:400px;break-inside:avoid"></div></div>',
        `columns:2;height:100px;column-fill:${fill}`,
      ),
      [100, '0,0,100 150,0,100', '0,0,100 75,0,100 150,0,100 225,0,100'],
      `a box taller than the columns about it is broken, avoid or not: ${fill}`,
    );
  }
});

test('a multicol container in another’s columns that clones its edges leaves each piece room for them', async () => {
  // CSS Fragmentation 3, 5.4, and WPT's css-multicol/multicol-breaking-004:
  // its lines ran down over the border at the foot of its first piece. Every
  // place is Chrome's
  const places = async (style: string) => {
    const { node } = await render(
      '<style>body{margin:0;font:16px/20px monospace}</style>' +
        '<div style="columns:3;column-gap:0;column-fill:auto;width:300px;' +
        'height:125px"><div id="n" style="columns:2;column-gap:0;' +
        `box-decoration-break:clone;${style}">${'x<br>'.repeat(17)}</div></div>`,
    );
    const box = boxOf(view(node), 'n') as unknown as Box;
    const lines = box.lines!;
    return [
      (COLUMN_PIECES.get(box) ?? [box])
        .map((piece) => `${piece.x},${piece.y},${piece.height}`)
        .join(' '),
      [0, 4, 5, 9, 10, 14, 16]
        .map((i) => `${lines[i].x},${lines[i].y}`)
        .join(' '),
    ];
  };
  const rows = (top: number) =>
    [
      [0, 0],
      [0, 80],
      [50, 0],
      [50, 80],
      [100, 0],
      [150, 0],
      [150, 40],
    ]
      .map(([x, y]) => `${x},${top + y}`)
      .join(' ');
  assert.deepStrictEqual(await places('border-bottom:25px solid'), [
    '0,0,125 100,0,105',
    rows(0),
  ]);
  assert.deepStrictEqual(
    await places('height:240px;border-bottom:25px solid'),
    ['0,0,125 100,0,125 200,0,65', rows(0)],
    'one of a height of its own',
  );
  assert.deepStrictEqual(
    await places('border:solid;border-width:15px 0 10px'),
    ['0,0,125 100,0,105', rows(15)],
    'and at the head of each',
  );
  assert.deepStrictEqual(
    await places('padding:15px 0 10px'),
    ['0,0,125 100,0,105', rows(15)],
    'padding as much as border',
  );
});

test('a multicol container in another’s columns starts a row of its columns at each one it reaches', async () => {
  // The inner container starts 40px down a column 100px tall: a row 60px
  // tall there holds 120px of its 300px, and the rest goes to a row at
  // the next column's top, balanced at 90px, with what follows under it
  // (CSS Multi-column 1, 8.1; WPT's multicol-nested-013 and
  // column-height-027).
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;gap:0;column-fill:auto;width:200px;height:100px">' +
      '<div style="height:40px"></div>' +
      '<div id="i" style="columns:2;gap:0"><div id="c" style="height:300px">' +
      '</div></div><div id="a" style="height:10px"></div></div>',
    300,
  );
  const el = view(node);
  const pieces = (id: string) =>
    COLUMN_PIECES.get(boxOf(el, id) as never)?.map((p) => [
      p.x,
      p.y,
      p.width,
      p.height,
    ]);
  assert.deepStrictEqual(pieces('c'), [
    [0, 40, 50, 60],
    [50, 40, 50, 60],
    [100, 0, 50, 90],
    [150, 0, 50, 90],
  ]);
  assert.deepStrictEqual(pieces('i'), [
    [0, 40, 100, 60],
    [100, 0, 100, 90],
  ]);
  const a = boxOf(el, 'a');
  assert.deepStrictEqual([a.x, a.y], [100, 90], 'what follows');
});

test('a multicol container of its own height in another’s columns is cut where they end, and its rows end where its height does', async () => {
  // Outer columns 100px tall: the inner container is 300px tall, so it is
  // cut into three of them, whatever its content fills, and its content is
  // balanced in the first, where it all fits; what follows it starts the
  // fourth (WPT's css-multicol/multicol-breaking-000).
  const blocks = (n: number) =>
    Array.from(
      { length: n },
      (_, i) => `<div id="b${i}" style="contain:size;height:20px"></div>`,
    ).join('');
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:4;gap:0;column-fill:auto;width:400px;height:100px">' +
      `<div id="i" style="columns:2;gap:0;height:300px">${blocks(5)}</div>` +
      '<div id="z" style="height:10px"></div></div>',
    300,
  );
  const el = view(node);
  const pieces = (id: string) =>
    COLUMN_PIECES.get(boxOf(el, id) as never)?.map((p) => [
      p.x,
      p.y,
      p.width,
      p.height,
    ]);
  assert.deepStrictEqual(pieces('i'), [
    [0, 0, 100, 100],
    [100, 0, 100, 100],
    [200, 0, 100, 100],
  ]);
  const xy = (id: string) => {
    const b = boxOf(el, id);
    return [b.x, b.y];
  };
  assert.deepStrictEqual(
    [xy('b0'), xy('b2'), xy('b3'), xy('b4')],
    [
      [0, 0],
      [0, 40],
      [50, 0],
      [50, 20],
    ],
    'balanced in the first piece',
  );
  assert.deepStrictEqual(xy('z'), [300, 0], 'what follows');

  // Content of 340px fills a row of two columns in each of the first two
  // pieces, the last of them balanced, and the rules between the columns
  // there run the row's whole height, past the balanced columns, since
  // the container goes on under them (WPT's multicol-breaking-001).
  const tall = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:4;gap:0;column-fill:auto;width:400px;height:100px">' +
      `<div id="i" style="columns:2;gap:0;height:300px">${blocks(17)}</div>` +
      '</div>',
    300,
  );
  const el2 = view(tall.node);
  const at2 = (id: string) => {
    const b = boxOf(el2, id);
    return [b.x, b.y];
  };
  assert.deepStrictEqual(
    [at2('b9'), at2('b10'), at2('b13'), at2('b14'), at2('b16')],
    [
      [50, 80],
      [100, 0],
      [100, 60],
      [150, 0],
      [150, 40],
    ],
  );
  const rows = COLUMN_BOXES.get(boxOf(el2, 'i') as never) ?? [];
  assert.deepStrictEqual(
    rows.map((r) => [r.top, r.height, r.lefts.length]),
    [
      [0, 100, 2],
      [100, 100, 2],
    ],
  );
});

test('a multicol container of its own height goes whole to the next column where its first content has no room in what is left of this one', async () => {
  // 20px are left of the outer column, and the inner container's first
  // content, a box no break falls in, is 100px: a break before it is one
  // before the container, which goes on whole to the next column, where
  // it fits (WPT's css-multicol/multicol-nested-009 and -010).
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;gap:0;column-fill:auto;width:100px;height:120px">' +
      '<div style="height:100px"></div>' +
      '<div id="i" style="columns:2;gap:0;height:100px">' +
      '<div id="c" style="contain:size;width:200%;height:100px"></div>' +
      '</div></div>',
    300,
  );
  const el = view(node);
  const i = boxOf(el, 'i');
  assert.deepStrictEqual([i.x, i.y, i.height], [50, 0, 100]);
  assert.strictEqual(COLUMN_PIECES.get(i as never), undefined, 'not cut');
  const c = boxOf(el, 'c');
  assert.deepStrictEqual([c.x, c.y], [50, 0]);
});

test('a box positioned in a multicol container whose rows the columns about it cut is set on in those columns', async () => {
  const { node } = await render(
    '<!doctype html><html><head><style>body{margin:0}' +
      '.m{column-count:2;column-fill:auto;column-gap:0}</style></head><body>' +
      '<div class="m" style="height:100px;width:100px">' +
      '<div class="m" style="width:50px"><div style="position:relative;height:200px">' +
      '<div id="a" style="position:absolute;width:25px;height:350px"></div>' +
      '</div></div></div></body></html>',
    300,
  );
  const box = boxOf(view(node), 'a') as unknown as Box;
  const rects = (COLUMN_PIECES.get(box) ?? []).map((r) => [
    r.x,
    r.y,
    r.width,
    r.height,
  ]);
  // the inner columns' second row is in the outer second column
  assert.deepStrictEqual(rects, [
    [0, 0, 25, 100],
    [25, 0, 25, 100],
    [50, 0, 25, 100],
    [75, 0, 25, 50],
  ]);
});

test('lines orphans keeps together go to the next row where a row is cut short', async () => {
  // The inner container has 90px left of the outer column: two lines of
  // 50px under `orphans: 2` do not fit, and go together to the row at the
  // next column's top (WPT's multicol-nested-018).
  const { node } = await render(
    '<style>body{margin:0}.mc{columns:2;column-gap:0;column-fill:auto}' +
      '.ib{display:inline-block;vertical-align:top;width:200%;height:50px}' +
      '</style><div style="width:100px">' +
      '<div class="mc" style="height:190px;line-height:50px;orphans:2;widows:2">' +
      '<div style="height:100px"></div><div class="mc">' +
      '<div class="ib" id="a"></div><br><div class="ib" id="b"></div><br>' +
      '</div></div></div>',
    300,
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  const b = boxOf(el, 'b');
  assert.deepStrictEqual([a.x, a.y, b.x, b.y], [50, 0, 50, 50]);
});

test('the first content of a box of its own height that fits in the column stays there, however far it hangs out', async () => {
  // Columns 75px tall: a box 25px tall fits under the first 50px, and its
  // first content, 50px no break falls in, stays in the column and hangs
  // out of it; only what follows goes on (w3c/csswg-drafts#6056; WPT's
  // css-break/tall-content-inside-constrained-block-000). Where what is
  // after the box starts beside that content, they go together, and the
  // break falls before them as it did (break-between-avoid-011).
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;gap:0;column-fill:auto;width:100px;height:75px">' +
      '<div style="height:50px"></div><div id="p" style="height:25px">' +
      '<div id="a" style="contain:size;height:50px"></div>' +
      '<div id="b" style="contain:size;height:100px"></div></div></div>',
    300,
  );
  const el = view(node);
  const xy = (id: string) => {
    const b = boxOf(el, id);
    return [b.x, b.y, b.height];
  };
  assert.deepStrictEqual(xy('p'), [0, 50, 25], 'the box, whole');
  assert.deepStrictEqual(xy('a'), [0, 50, 50], 'its first content, hanging');
  assert.deepStrictEqual(xy('b'), [50, 0, 100], 'what follows');
});

test('a box break-inside: avoid keeps whole is broken where it is taller than a column', async () => {
  // Columns 100px tall: a box of 200px under `break-inside: avoid` cannot
  // go whole, so it starts the next column, past the 15px left of this one,
  // and is broken there as a last resort (CSS Fragmentation 3, 4.4; WPT's
  // multicol-nested-028). One that fits goes whole.
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:4;gap:0;column-fill:auto;width:100px;height:100px">' +
      '<div style="height:110px"></div>' +
      '<div id="a" style="break-inside:avoid;height:75px"></div>' +
      '<div id="b" style="break-inside:avoid;height:200px"></div></div>',
    300,
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  assert.deepStrictEqual([a.x, a.y, a.height], [25, 10, 75], 'whole');
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(el, 'b') as never)?.map((p) => [
      p.x,
      p.y,
      p.height,
    ]),
    [
      [50, 0, 100],
      [75, 0, 100],
    ],
  );
});

test('a forced break before the first child of a box with layout containment is none', async () => {
  // the break is the box's own, which layout containment keeps from it,
  // so the child stays under the box's top border (CSS Containment 2,
  // 3.2; WPT's css-contain/contain-layout-breaks-002)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-fill:auto;gap:0;width:200px;height:400px">' +
      '<div style="border-top:100px solid"></div>' +
      '<div style="border-top:100px solid;contain:layout">' +
      '<div id="c" style="border-top:100px solid;break-before:column">' +
      '</div></div></div>',
    300,
  );
  const c = boxOf(view(node), 'c');
  assert.deepStrictEqual([c.x, c.y], [0, 200]);
});

test('a forced break at the start of a cell’s content goes out to its row', async () => {
  // Chromium's: the table goes on to the second column, whatever its
  // break-before says (WPT's css-break/table/break-before-table-cell-child)
  const { node } = await render(
    '<!doctype html><html><head><style>body{margin:0}</style></head><body>' +
      '<div style="columns:2;column-fill:auto;gap:0;width:100px;height:200px">' +
      '<div style="height:100px"></div>' +
      '<div id="t" style="height:100px;width:100%;display:table;break-before:avoid">' +
      '<div style="display:table-cell"></div><div style="display:table-cell">' +
      '<div style="break-before:column"></div></div></div></div></body></html>',
    300,
  );
  const t = boxOf(view(node), 't');
  assert.deepStrictEqual([t.x, t.y], [50, 0]);
});

test('a break forced inside an item of a row breaks the row, though all of it fits the column', async () => {
  // WPT's css-break/grid/grid-item-fragmentation-040, and Chrome's rectangles
  for (const [box, item] of [
    ['display:grid;grid-template-columns:25px 25px', ''],
    ['display:flex', 'width:25px;flex:none;'],
  ]) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}</style><div style="columns:2;' +
        'gap:0;column-fill:auto;width:100px;height:100px">' +
        `<div style="${box}"><div id="a" style="${item}"></div>` +
        `<div id="b" style="${item}"><div style="height:30px"></div>` +
        '<div id="c" style="height:50px;break-before:column"></div></div>' +
        '</div><div id="z" style="height:20px"></div></div>',
    );
    const n = view(node);
    assert.deepStrictEqual(
      ['a', 'b', 'c', 'z'].map((id) =>
        n
          .elementRects(findById(n.document, id) as never)!
          .map((r) => [r.x, r.y, r.width, r.height].join())
          .join(' '),
      ),
      [
        '0,0,25,100 50,0,25,50',
        '25,0,25,100 75,0,25,50',
        '75,0,25,50',
        '50,50,50,20',
      ],
      box,
    );
  }
});

test('a block of a height of its own around a line taller than the column is that tall in it, and a break after it is into the next', async () => {
  // WPT's css-break/tall-line-in-short-fragmentainer-002, and Chrome's
  const { node } = await render(
    '<!DOCTYPE html><style>body{margin:0}</style><div style="columns:2;' +
      'gap:0;column-fill:auto;width:100px;height:50px">' +
      '<div id="a" style="height:100px;line-height:200px"><br></div>' +
      '<div id="b" style="break-before:column;line-height:100px"><br></div>' +
      '</div>',
  );
  const n = view(node);
  const at = (id: string) => {
    const [r] = n.elementRects(findById(n.document, id) as never)!;
    return [r.x, r.y];
  };
  assert.deepStrictEqual(at('a'), [0, 0]);
  assert.deepStrictEqual(at('b'), [50, 0], 'the second column');
});

test('a break avoided after a block another overflows beside goes before the block, with all it holds', async () => {
  // WPT's css-break/break-between-avoid-011, and Chrome's rectangles
  const { node } = await render(
    '<!DOCTYPE html><style>body{margin:0}</style><div style="columns:2;' +
      'gap:0;column-fill:auto;width:100px;height:150px">' +
      '<div style="height:100px"></div><div id="a" style="height:10px">' +
      '<div style="height:20px;contain:size"></div>' +
      '<div id="o" style="height:20px;contain:size"></div></div>' +
      '<div id="b" style="break-before:avoid;break-inside:avoid;' +
      'height:90px"></div></div>',
  );
  const n = view(node);
  assert.deepStrictEqual(
    ['a', 'o', 'b'].map((id) => {
      const [r] = n.elementRects(findById(n.document, id) as never)!;
      return [r.x, r.y, r.width, r.height].join();
    }),
    ['50,0,50,10', '50,20,50,20', '50,10,50,90'],
  );
});

test('blocks that overlap in their flow break apart, and what overflows one goes on beside what comes after it', async () => {
  // CSS Fragmentation 3, 3 and 4.1: a parallel flow, and WPT's css-break/
  // block-in-inline-000, overflowed-block-with-no-room-after-000 and -001 and
  // overflow-clip-000. Every place is Chrome's
  const block = (id: string, height: number, style = '', inside = '') =>
    `<div id="${id}" style="height:${height}px;${style}">${inside}</div>`;
  const places = async (inside: string) => {
    const { node } = await render(
      '<style>body{margin:0;font:16px/20px monospace}</style>' +
        '<div id="m" style="columns:3;column-gap:0;column-fill:auto;' +
        `width:300px;height:200px">${inside}</div>`,
    );
    const el = view(node);
    const at: Record<string, string> = {};
    for (const id of ['a', 'b', 'c', 'd', 'e', 'w']) {
      if (!findById(el.document, id)) continue;
      const box = boxOf(el, id);
      at[id] = (COLUMN_PIECES.get(box as unknown as Box) ?? [box])
        .filter((piece) => piece.height > 0)
        .map((piece) => `${piece.x},${piece.y},${piece.height}`)
        .join(' ');
    }
    return at;
  };
  assert.deepStrictEqual(
    await places(
      block(
        'a',
        50,
        '',
        block('b', 20) + block('c', 200, 'break-before:column'),
      ) +
        block('d', 50) +
        block('e', 200),
    ),
    {
      a: '0,0,50',
      b: '0,0,20',
      c: '100,0,200',
      d: '0,50,50',
      e: '0,100,100 100,0,100',
    },
    'a break forced in what overflows takes nothing after it on',
  );
  assert.deepStrictEqual(
    await places(
      block('a', 80, '', block('b', 120) + block('c', 120)) +
        block('d', 100) +
        block('e', 100),
    ),
    {
      a: '0,0,80',
      b: '0,0,120',
      c: '0,120,80 100,0,40',
      d: '0,80,100',
      e: '0,180,20 100,0,80',
    },
    'each is broken where the columns end',
  );
  assert.deepStrictEqual(
    await places(
      block('a', 100) +
        block('b', 150) +
        block('c', 50, 'margin-top:-100px') +
        block('d', 100) +
        block('e', 30),
    ),
    {
      a: '0,0,100',
      b: '0,100,100 100,0,50',
      c: '100,-50,50',
      d: '100,0,100',
      e: '100,100,30',
    },
    'a margin draws a block up in the column the one before it ends in',
  );
  assert.deepStrictEqual(
    await places(
      `<div id="w">${block('a', 250, '', block('b', 380))}</div>` +
        block('c', 30, 'margin-top:-80px') +
        block('d', 50),
    ),
    {
      w: '0,0,200 100,0,50',
      a: '0,0,200 100,0,50',
      b: '0,0,200 100,0,180',
      c: '100,-30,30',
      d: '100,0,50',
    },
    'and past a block around the one that is overflowed',
  );
  assert.deepStrictEqual(
    await places(
      block('a', 40, '', 'one<br>'.repeat(14)) +
        `<div id="b">${'two<br>'.repeat(12)}</div>` +
        block('c', 30),
    ),
    { a: '0,0,40', b: '0,40,160 100,0,80', c: '100,80,30' },
    'lines beside lines',
  );
  assert.deepStrictEqual(
    await places(
      `<div id="a">${'one<br>'.repeat(9)}</div>` +
        `<div id="b" style="margin-top:-10px">${'two<br>'.repeat(4)}</div>` +
        block('c', 30),
    ),
    { a: '0,0,180', b: '100,0,80', c: '100,80,30' },
    'and orphans kept together go on without the block before',
  );
});

test('a table in columns breaks between its rows and inside its cells', async () => {
  // a table taller than a column is broken as a grid is, its rows' cells
  // side by side down the strip and cut where the column ends (CSS
  // Fragmentation 3, 4; WPT's css-break/table/break-inside-cell-000), where
  // it went whole and hung past the column's foot
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-fill:auto;gap:0;width:100px;height:100px">' +
      '<div style="display:table;width:100%"><div style="display:table-row">' +
      '<div style="display:table-cell"><div id="c" style="height:150px">' +
      '</div></div></div></div></div>',
    300,
  );
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(view(node), 'c') as never)?.map((p) => [
      p.x,
      p.y,
      p.height,
    ]),
    [
      [0, 0, 100],
      [50, 0, 50],
    ],
  );
});

metric(
  'a table columns broke has its caption cut where a column ends, and its rows painted in its cells’ pieces',
  async () => {
    // Chromium's: the caption, a block like any, goes on into the second
    // column; the row's background is in each column its cell reaches
    const { node, result } = await render(
      '<style>body{margin:0;background:#ffffff}</style>' +
        '<div style="width:400px;height:100px;columns:4;gap:0;column-fill:auto">' +
        '<table style="width:100%;border-spacing:0">' +
        '<caption style="height:140px;background:#0000ff"></caption>' +
        '<tr style="height:150px;background:#00ff00"><td style="padding:0">' +
        '</td></tr></table></div>',
      500,
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    const at = async (x: number, y: number) =>
      Array.from(
        (
          await pixelsIn(result.ctx, {
            x: abs.x + x,
            y: abs.y + y,
            width: 1,
            height: 1,
          })
        ).slice(0, 3),
      );
    assert.deepStrictEqual(await at(50, 50), [0, 0, 255], 'caption');
    assert.deepStrictEqual(await at(150, 20), [0, 0, 255], 'caption, on');
    assert.deepStrictEqual(await at(150, 70), [0, 255, 0], 'row');
    assert.deepStrictEqual(await at(250, 50), [0, 255, 0], 'row, on');
    assert.deepStrictEqual(await at(350, 50), [255, 255, 255], 'nothing');
  },
);

test("a table columns broke has a column's background over the whole of its height, a piece of it in each of its cells'", async () => {
  // WPT's css-break/table/table-col-paint-vrl-rtl: the first half of the
  // column is one colour and the second another, wherever its rows are
  const { node, result } = await render(
    '<!DOCTYPE html><style>body{margin:0;background:#fff}td{padding:0}' +
      '</style><div style="width:400px;height:100px;columns:4;gap:0;' +
      'column-fill:auto"><table style="width:100%;border-spacing:0">' +
      '<col><col style="background:linear-gradient(#00ff00 50%,#0000ff 50%)">' +
      '<tr style="height:70px"><td></td><td></td></tr>' +
      '<tr style="height:130px"><td></td><td></td></tr></table></div>',
    500,
  );
  const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
  const LIME = '0,255,0';
  const BLUE = '0,0,255';
  const WHITE = '255,255,255';
  for (const [x, y, colour] of [
    [75, 10, LIME],
    [75, 65, LIME],
    [75, 95, LIME],
    [25, 50, WHITE],
    [175, 5, BLUE],
    [175, 95, BLUE],
    [125, 50, WHITE],
    [275, 50, WHITE],
  ] as const) {
    const px = await pixelsIn(result.ctx, {
      x: abs.x + x,
      y: abs.y + y,
      width: 1,
      height: 1,
    });
    assert.strictEqual(px.slice(0, 3).join(), colour, `at ${x}, ${y}`);
  }
});

metric(
  "a table columns broke has its grid's collapsed borders in the column each row is in",
  async () => {
    // cut where a column ends, as its cells' backgrounds are (WPT's
    // css-break/table/table-collapsed-borders-paint-htb-ltr). The whole grid
    // was drawn down the first column, and past its foot
    const { node, result } = await render(
      '<style>body{margin:0;background:#ffffff}td{padding:0}</style>' +
        '<div style="width:210px;height:50px;columns:2;gap:10px;' +
        'column-fill:auto">' +
        '<table style="width:100%;border-collapse:collapse">' +
        '<tr style="height:80px"><td style="border:10px solid #00ff00">' +
        '</td></tr></table></div>',
      300,
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    const at = async (x: number, y: number) =>
      Array.from(
        (
          await pixelsIn(result.ctx, {
            x: abs.x + x,
            y: abs.y + y,
            width: 1,
            height: 1,
          })
        ).slice(0, 3),
      );
    const LIME = [0, 255, 0];
    const WHITE = [255, 255, 255];
    assert.deepStrictEqual(await at(50, 8), LIME, 'its top');
    assert.deepStrictEqual(await at(8, 30), LIME, 'its left, all its width');
    assert.deepStrictEqual(await at(50, 48), WHITE, 'open where it breaks');
    assert.deepStrictEqual(await at(8, 60), WHITE, 'nothing past the column');
    assert.deepStrictEqual(await at(118, 5), LIME, 'its left goes on');
    assert.deepStrictEqual(await at(160, 5), WHITE, 'open at the top there');

    let end = 0;
    for (let y = 0; y < 50; y += 1) {
      if ((await at(160, y)).join() === LIME.join()) end += 1;
    }
    assert.strictEqual(end, 10, 'and its bottom once');
  },
);

metric(
  'a table whose grid goes on to the next column takes its border with it, and leaves its caption behind',
  async () => {
    // the border is the grid's, under the caption: where the first row goes
    // on to the next column, so does the border, and the first column ends
    // with the caption (WPT's css-break/table/table-border-005)
    const { node, result } = await render(
      '<style>body{margin:0;background:#ffffff}</style>' +
        '<div style="columns:2;gap:0;column-fill:auto;width:100px;height:150px">' +
        '<div style="display:table;border-top:30px solid #ff0000;width:100%">' +
        '<div style="display:table-caption"><div style="height:100px"></div>' +
        '</div><div style="contain:size;height:70px"></div></div></div>',
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    const at = async (x: number, y: number) =>
      Array.from(
        (
          await pixelsIn(result.ctx, {
            x: abs.x + x,
            y: abs.y + y,
            width: 1,
            height: 1,
          })
        ).slice(0, 3),
      );
    assert.deepStrictEqual(await at(25, 115), [255, 255, 255], 'no border');
    assert.deepStrictEqual(await at(75, 15), [255, 0, 0], 'border, on');
  },
);

test('a table in columns breaks down the order it stacks its captions and groups in, and inside a row that says it scrolls', async () => {
  // Chrome's rectangles
  for (const [table, rects] of [
    [
      '<div id="c" style="display:table-caption;caption-side:bottom;' +
        'height:60px"></div><div id="a" style="display:table-caption;' +
        'height:30px"></div><div style="display:table-row"><div id="b" ' +
        'style="display:table-cell;height:90px"></div></div>',
      ['0,0,100,30', '0,30,100,70 100,0,100,20', '100,20,100,60'],
    ],
    [
      '<div style="display:table-footer-group"><div id="c" ' +
        'style="height:60px"></div></div><div style="display:table-row">' +
        '<div id="b" style="display:table-cell;height:90px"></div></div>' +
        '<div style="display:table-header-group"><div id="a" ' +
        'style="height:30px"></div></div>',
      ['0,0,100,30', '0,30,100,70 100,0,100,20', '100,20,100,60'],
    ],
    // `overflow` applies to neither a row nor a row group
    [
      '<div id="a" style="display:table-row;overflow:scroll;height:170px">' +
        '<br></div>',
      ['0,0,100,100 100,0,100,70'],
    ],
    [
      '<div id="a" style="display:table-row-group;overflow:hidden">' +
        '<div style="height:170px"></div></div>',
      ['0,0,100,100 100,0,100,70'],
    ],
  ] as const) {
    const { node } = await render(
      '<style>body{margin:0}</style><div style="columns:4;gap:0;' +
        'column-fill:auto;width:400px;height:100px"><div style="' +
        `display:table;width:100%">${table}</div></div>`,
    );
    const n = view(node);
    assert.deepStrictEqual(
      ['a', 'b', 'c'].slice(0, rects.length).map((id) =>
        n
          .elementRects(findById(n.document, id) as never)!
          .map((r) => [r.x, r.y, r.width, r.height].join())
          .join(' '),
      ),
      rects,
      table,
    );
  }
});

test('a table with no rows is cut wherever a column ends, as tall as its height', async () => {
  const { node } = await render(
    '<!doctype html><html><head><style>body{margin:0}</style></head><body>' +
      '<div style="columns:4;gap:0;column-fill:auto;width:100px;height:100px">' +
      '<div id="t" style="display:table;height:300px;width:100%">' +
      '<div style="display:table-caption;caption-side:bottom;height:100px"></div>' +
      '</div></div></body></html>',
    300,
  );
  const box = boxOf(view(node), 't') as unknown as Box;
  const rects = (COLUMN_PIECES.get(box) ?? []).map((r) => [
    r.x,
    r.y,
    r.width,
    r.height,
  ]);
  assert.deepStrictEqual(rects, [
    [0, 0, 25, 100],
    [25, 0, 25, 100],
    [50, 0, 25, 100],
    [75, 0, 25, 100],
  ]);
});

test('a table repeats its header group at the head of each column it breaks into, and its footer group at the foot', async () => {
  // header and footer groups that say `break-inside: avoid` are drawn
  // again where a break falls inside the table, and the body takes the
  // room that leaves (CSS Tables 3, 9.4; WPT's css-break/table/
  // repeated-section/header-footer)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:4;column-fill:auto;gap:0;width:100px;height:100px">' +
      '<div id="t" style="display:table">' +
      '<div style="display:table-header-group;break-inside:avoid">' +
      '<div style="height:20px"></div></div>' +
      '<div id="c" style="width:25px;height:240px"></div>' +
      '<div style="display:table-footer-group;break-inside:avoid">' +
      '<div style="height:20px"></div></div></div></div>',
    300,
  );
  const el = view(node);
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(el, 'c') as never)?.map((p) => [
      p.x,
      p.y,
      p.height,
    ]),
    [
      [0, 20, 60],
      [25, 20, 60],
      [50, 20, 60],
      [75, 20, 60],
    ],
    'the body between the header and the footer in each column',
  );
  assert.strictEqual(
    repeatsOf(boxOf(el, 't') as never).length,
    6,
    'three headers and three footers drawn again',
  );
});

test('a box positioned in an inline box columns break is placed against the strip and cut into the columns', async () => {
  // the inline box's fragments are where the strip had them, before the
  // columns moved its lines, and the box laid out against them is cut into
  // the columns after, as one in a block is (CSS Position 3, 4.2; WPT's
  // css-break/out-of-flow-in-multicolumn-056), where it hung out of them
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-fill:auto;gap:0;width:100px;height:100px">' +
      '<div style="height:200px;width:50px"></div>' +
      '<span style="position:relative"><div id="a" style="position:absolute;' +
      'width:50px;height:200px;top:-200px"></div></span></div>',
    300,
  );
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(view(node), 'a') as never)?.map((p) => [
      p.x,
      p.y,
      p.height,
    ]),
    [
      [0, 0, 100],
      [50, 0, 100],
    ],
  );
});

test('an inline box that starts at the end of a line with a box out of the flow has its first fragment there', async () => {
  // its text all goes on the next line, and the box placed against it is
  // placed from the empty fragment the line ends with, as Blink places it
  // (CSS 2.1 10.1, item 4; WPT's css-break/out-of-flow-in-multicolumn-057)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-fill:auto;gap:0;width:100px;height:100px;font:20px/1 sans-serif">' +
      '<div style="height:200px;width:50px"><div style="height:60px"></div>B ' +
      '<span style="position:relative"><div id="a" style="position:absolute;' +
      'width:25px;height:200px;top:-60px"></div>WWWW WW</span></div></div>',
    300,
  );
  // the next line, which the box was placed from before, is a line
  // further down, and the box ran on into a third column
  const pieces = COLUMN_PIECES.get(boxOf(view(node), 'a') as never) ?? [];
  assert.deepStrictEqual(
    pieces.map((p) => [p.x, p.y]),
    [
      [0, 0],
      [50, 0],
    ],
  );
});

test('an inline box that starts with a box out of the flow after a forced break has its first fragment on the line after it', async () => {
  // the newline ends the line before, which holds nothing of the box, so the
  // box placed against it is placed from the line its text is on (WPT's
  // css-overflow/line-clamp/line-clamp-with-abspos-016's reference)
  const { node } = await render(
    '<style>body{margin:0}div{font:16px/32px serif;white-space:pre}' +
      'span{position:relative}i{position:absolute;top:0;left:0;width:20px;' +
      'height:20px}</style><div>Line 1\n<span><i id="a"></i>Line 2</span></div>',
  );
  const a = boxOf(view(node), 'a');
  assert.ok(a.y >= 32, `on the second line, at ${a.y}`);
});

test('the rows of a grid its items leave empty are room of its height, which the columns cut', async () => {
  // Chrome's rectangles. A row with nothing in it was no part of where the
  // columns broke, so what is after it stood in the column before, at the
  // top of it
  const item = (id: string, row: number, style: string) =>
    `<div id="${id}" style="grid-row:${row};${style}"></div>`;
  for (const [grid, items, ids, rects] of [
    [
      'grid-template-rows:100px 100px 100px',
      item('a', 1, 'height:50px') + item('b', 3, 'height:50px'),
      'gabz',
      [
        '0,0,100,100 100,0,100,100 200,0,100,100',
        '0,0,100,50',
        '200,0,100,50',
        '300,0,100,10',
      ],
    ],
    [
      'grid-template-rows:60px 60px 60px;row-gap:10px',
      item('a', 1, '') + item('b', 3, 'contain:size'),
      'gabz',
      [
        '0,0,100,100 100,0,100,100',
        '0,0,100,60',
        '100,40,100,60',
        '200,0,100,10',
      ],
    ],
    // under the last item, and over the first
    [
      'grid-template-rows:60px 70px 30px;row-gap:5px',
      item('a', 1, 'height:20px'),
      'gaz',
      ['0,0,100,100 100,0,100,70', '0,0,100,20', '100,70,100,10'],
    ],
    [
      'grid-template-rows:60px 60px 60px',
      item('b', 3, 'contain:size'),
      'gbz',
      ['0,0,100,100 100,0,100,80', '100,20,100,60', '100,80,100,10'],
    ],
    // and under an item's margin, with the grid's padding after it
    [
      '',
      item('a', 1, 'height:90px;margin-bottom:30px'),
      'gaz',
      ['0,0,100,100 100,0,100,20', '0,0,100,90', '100,20,100,10'],
    ],
    [
      'grid-template-rows:90px 20px;padding-bottom:20px',
      item('a', 1, 'height:90px'),
      'gaz',
      ['0,0,100,100 100,0,100,30', '0,0,100,90', '100,30,100,10'],
    ],
    // but not a margin inside an item, which a break drops
    [
      '',
      '<div id="a"><div style="height:80px"></div><div id="b" ' +
        'style="margin-top:33px;contain:size;height:90px"></div></div>',
      'b',
      ['100,0,100,90'],
    ],
  ] as const) {
    const { node } = await render(
      '<style>body{margin:0}</style><div style="columns:5;gap:0;' +
        'column-fill:auto;width:500px;height:100px">' +
        `<div id="g" style="display:grid;${grid}">${items}</div>` +
        '<div id="z" style="height:10px"></div></div>',
    );
    const n = view(node);
    assert.deepStrictEqual(
      [...ids].map((id) =>
        n
          .elementRects(findById(n.document, id) as never)!
          .map((r) => [r.x, r.y, r.width, r.height].join())
          .join(' '),
      ),
      rects,
      `${grid} ${ids}`,
    );
  }
});

test('a grid in columns goes where Chromium has it: under cloned edges, in rows of columns, in nested columns, in a table that repeats its header, and with an item that goes whole', async () => {
  // every rectangle Chromium's, from
  // `scripts/conformance/grid-row-contexts.ts`; the cases it knows differ
  // left out by name
  const { node } = await render(GRID_ROW_CONTEXTS_DOCUMENT, 800);
  const el = view(node);
  const wrong: string[] = [];
  let held = 0;
  for (const [id, want] of Object.entries(GRID_ROW_CONTEXTS_RECTS)) {
    const at = id.replace(/[gi]\d*$/, '');
    if (GRID_ROW_CONTEXTS_KNOWN.includes(at)) continue;
    held += 1;
    const box = boxOf(el, id);
    const root = boxOf(el, at);
    const pieces = COLUMN_PIECES.get(box as never) ?? [box];
    const got = pieces
      .filter((p) => p.width > 0 && p.height > 0)
      .map((p) => [p.x - root.x, p.y - root.y, p.width, p.height]);
    const same =
      got.length === want.length &&
      got.every((r, k) => r.every((v, j) => Math.abs(v - want[k][j]) < 0.05));
    if (!same) {
      wrong.push(
        `${id}: ${JSON.stringify(got)}, where Chromium has ${JSON.stringify(want)}`,
      );
    }
  }
  assert.ok(held > 500, `rectangles held: ${held}`);
  assert.deepStrictEqual(wrong, []);
});

test("a multicol fieldset's legend is in its border, and in none of its columns", async () => {
  // WPT's css-multicol/multicol-span-all-fieldset-001: the columns are of
  // what the fieldset holds under its legend, as Blink sets them
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<fieldset style="column-count:3;width:400px">' +
      '<legend id="l">Legend</legend>' +
      '<div id="a">block1</div><div>block2</div>' +
      '<h3 style="column-span:all">spanner</h3><div>block3</div></fieldset>',
  );
  const el = view(node);
  const l = boxOf(el, 'l');
  const a = boxOf(el, 'a');
  assert.strictEqual(l.y, 0, 'the legend on the border');
  assert.ok(l.width < a.width, 'as wide as its text');
  assert.strictEqual(a.x, l.x, 'block1 in the first column');
  assert.ok(a.y >= l.y + l.height, 'under the legend');
});

test('a line of no height after a block that broke an inline box is no line of the paragraph for orphans and widows', async () => {
  // WPT's css-masking/mask-image/mask-image-ib-split: an inline box with a
  // mask is laid out apart, and its piece after the block has such a line,
  // which kept the block in the first line's column
  const places = async (css: string) => {
    const { node } = await render(
      '<!doctype html><style>body{margin:8px;column-width:40px;' +
        'column-gap:0}' +
        'div{padding-left:40px;margin:1em 0;border-bottom:3px solid}' +
        `span{margin-right:-2px}x{${css}}</style>` +
        '<body><x><span></span><div id="d"></div></x></body>',
      800,
    );
    const el = view(node);
    const { x, y } = el.elementRect(findById(el.document, 'd') as never)!;
    cleanup();
    return [x, y];
  };
  const plain = await places('');
  assert.ok(plain[0] > 40, `in the second column: ${plain}`);
  assert.deepStrictEqual(
    await places('mask-image:linear-gradient(#000,#000)'),
    plain,
  );
});

test('orphans give way where a break is avoided before a block and nothing before it can take the break', async () => {
  // WPT's css-break/grid/grid-item-fragmentation-035: a grid row of 70px,
  // and an item of two lines, 30px and 70px, after it, a break avoided
  // before it, `orphans: 2`. Breaking before the item breaks between the
  // rows, which is avoided, and leaves the first column half empty: the
  // break goes between the lines, one in each column
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-fill:auto;gap:0;width:100px;height:100px">' +
      '<div style="display:grid;orphans:2;widows:2;line-height:0">' +
      '<div style="height:70px"></div><div style="break-before:avoid">' +
      '<span id="a" style="display:inline-block;height:30px;width:50px">' +
      '</span> <span id="b" style="display:inline-block;height:70px;' +
      'width:50px"></span></div></div></div>',
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  const b = boxOf(el, 'b');
  assert.deepStrictEqual([a.x, a.y, b.x, b.y], [0, 70, 50, 0]);
});

test('a grid in columns with an item of any kind in a row a column ends inside is laid out, and the document after it', async () => {
  // an item that goes whole was placed across its row's columns, its lines
  // looked up where none were gathered: that threw, and left the document
  // blank
  const i = (h: number) =>
    `<i style="display:inline-block;width:20px;height:${h}px"></i>`;
  const lines = `<div>${i(20)}</div><div>${i(20)}</div>`;
  const kinds: Record<string, string> = {
    'contain: size, text': '<div style="contain:size;height:150px">x</div>',
    'contain: size, blocks': `<div style="contain:size;height:150px">${lines}</div>`,
    'contain: strict': `<div style="contain:strict;height:150px">${i(20)}</div>`,
    'overflow: auto, text': '<div style="overflow:auto;height:150px">x</div>',
    'overflow: auto, blocks': `<div style="overflow:auto;height:150px">${lines}</div>`,
    'overflow: hidden card': `<div style="overflow:hidden;border-radius:8px;padding:4px"><img style="display:block;width:20px;height:120px"><p>x</p></div>`,
    'overflow: hidden, text':
      '<div style="overflow:hidden;height:150px">x</div>',
    'overflow: scroll': '<div style="overflow:scroll;height:150px">x</div>',
    'overflow: clip': '<div style="overflow:clip;height:150px">x</div>',
    'a clamp':
      '<div style="display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1;overflow:hidden;height:150px">x</div>',
    'an image': '<img style="width:20px;height:150px">',
    'an image in it': '<div><img style="width:20px;height:150px"></div>',
    'a block image in it':
      '<div><img style="display:block;width:20px;height:150px">x</div>',
    'a canvas': '<canvas style="width:20px;height:150px"></canvas>',
    'an iframe': '<iframe style="width:20px;height:150px"></iframe>',
    'a text area': '<textarea style="width:20px;height:150px">x</textarea>',
    'a button': '<button style="height:150px">x</button>',
    'a button in it': '<div><button style="height:150px">x</button></div>',
    'a block button in it':
      '<div><button style="display:block;height:150px">x</button></div>',
    'a fieldset': `<fieldset style="margin:0"><legend>x</legend>${lines}${lines}</fieldset>`,
    'aligned content': `<div style="align-content:center">${lines}${lines}</div>`,
    'layout containment': `<div style="contain:layout">${lines}${lines}</div>`,
    'a ruby in it': `<div><ruby>x<rt>y</ruby> ${i(150)}</div>`,
    'a table': '<div style="display:table;height:150px">x</div>',
    'a table in it':
      '<div><div style="display:table;height:150px">x</div></div>',
    'a multicol': '<div style="columns:2;height:150px">x x</div>',
    'a multicol in it':
      '<div><div style="columns:2;height:150px">x x</div></div>',
    'a scroller in it':
      '<div><div style="overflow:auto;height:150px">x</div></div>',
    'contain: size in it':
      '<div><div style="contain:size;height:150px">x</div></div>',
    'a flex box': `<div style="display:flex">${i(150)}</div>`,
    'a flex box in it': `<div><div style="display:flex">${i(150)}</div></div>`,
    'a grid in it': `<div><div style="display:grid">${i(150)}</div></div>`,
    'an inline flex box in it': `<div><span style="display:inline-flex;height:150px">${i(20)}</span></div>`,
    'an inline block that scrolls in it':
      '<div><span style="display:inline-block;overflow:auto;height:150px">x</span></div>',
    'a float in it': `<div><div style="float:left;height:150px">x</div>x</div>`,
    'an absolute box in it':
      '<div><div style="position:absolute;height:150px">x</div>x<br>x</div>',
    'a relative item': `<div style="position:relative">${lines}${lines}</div>`,
    'a transformed item': `<div style="transform:rotate(5deg)">${lines}${lines}</div>`,
    'a vertical item':
      '<div style="writing-mode:vertical-rl;height:150px">x x</div>',
    'a list item in it': `<ul style="margin:0"><li>x<li>x<li>x</ul>`,
    'break-inside: avoid': `<div style="break-inside:avoid">${lines}${lines}</div>`,
  };
  const page = (item: string) =>
    '<style>body{margin:0;font:16px/20px monospace}</style>' +
    '<div style="columns:3;column-gap:0;column-fill:auto;width:300px;height:100px">' +
    '<div style="height:40px"></div>' +
    `<div style="display:grid;grid-template-columns:30px 30px">${item}` +
    `<div>${i(50)}<br>${i(80)}</div></div><div id="z" style="height:10px"></div></div>` +
    '<div id="after" style="height:30px"></div>';
  for (const [kind, item] of Object.entries(kinds)) {
    for (const body of [
      page(item),
      page(`<div>${i(50)}<br>${i(80)}</div>${item}`),
    ]) {
      const { node } = await render(body, 400);
      const el = view(node);
      const after = boxOf(el, 'after');
      assert.ok(after, `${kind}: the document is laid out`);
      assert.deepStrictEqual(
        [after.x, after.y, after.height],
        [0, 100, 30],
        `${kind}: the document after it`,
      );
      const z = boxOf(el, 'z');
      const pieces = COLUMN_PIECES.get(z as never) ?? [z];
      assert.strictEqual(
        pieces.reduce((sum, p) => sum + p.height, 0),
        10,
        `${kind}: what follows the grid`,
      );
    }
  }
});

metric(
  "a paragraph in a grid row a column ends inside is drawn in each column's own lines, as many as its orphans and widows leave",
  async () => {
    // Chrome breaks it two lines and two. The lines of an item in a row were
    // once drawn whole in the first column, the last of them past its foot,
    // with nothing in the second, and broken three and one
    const { result, node } = await render(
      '<style>body{margin:0;font:16px/20px monospace}</style>' +
        '<div style="columns:2;column-gap:20px;column-fill:auto;width:220px;height:100px">' +
        '<div style="height:40px"></div>' +
        '<div style="display:grid;grid-template-columns:50px 50px">' +
        '<div id="a">aa bb cc dd ee ff gg</div><div>hh ii jj kk</div></div></div>',
      300,
    );
    const { lines } = boxOf(view(node), 'a') as unknown as {
      lines: { x: number; y: number }[];
    };
    assert.deepStrictEqual(
      lines.map((l) => [l.x, l.y]),
      [
        [0, 40],
        [0, 60],
        [120, 0],
        [120, 20],
      ],
    );
    const d = await pixelsIn(result.ctx, {
      x: 0,
      y: 0,
      width: 240,
      height: 160,
    });
    const inked = (x: number): boolean[] =>
      Array.from({ length: 8 }, (_, row) => {
        for (let y = row * 20; y < row * 20 + 20; y += 1) {
          for (let at = x; at < x + 50; at += 1) {
            if (d[(y * 240 + at) * 4] < 128) return true;
          }
        }
        return false;
      });
    const rows = (...on: number[]) =>
      Array.from({ length: 8 }, (_, row) => on.includes(row));
    assert.deepStrictEqual(inked(0), rows(2, 3), 'the first column');
    assert.deepStrictEqual(inked(120), rows(0, 1), 'the second');
  },
);

test('a multicol container moved to its place after it is laid out is balanced over what is positioned in it as one that was not', async () => {
  // where a row of its columns starts was kept as it stood when it was laid
  // out, so what is positioned in it reached as much further down as the
  // container was moved, and the row came out taller (WPT's
  // css-anchor-position/anchor-position-multicol-colspan-003). Every number
  // is Chromium's
  const mc = (spanner: string) =>
    '<div id="m" style="columns:2;column-gap:0;width:100px">' +
    '<div style="position:relative;height:60px"><div id="p" style="' +
    'position:absolute;top:30px;width:100%;height:30px"></div></div>' +
    `${spanner}<div style="height:20px"></div></div>`;
  const spans = mc('<div style="column-span:all;height:10px"></div>');
  const vertical =
    '<div id="m" style="columns:2;column-gap:0;inline-size:100px">' +
    '<div style="position:relative;block-size:60px"><div id="p" style="' +
    'position:absolute;inset-block-start:30px;inline-size:100%;block-size:30px">' +
    '</div></div><div style="column-span:all;block-size:10px"></div>' +
    '<div style="block-size:20px"></div></div>';
  const cell = (inner: string) =>
    '<div style="display:table;border-spacing:0"><div style="display:' +
    `table-cell;vertical-align:middle;height:260px">${inner}</div></div>`;
  const pages: [string, string, number[], number[]][] = [
    [
      'where it was laid out',
      `<div style="height:44px"></div>${spans}`,
      [0, 44, 100, 50],
      [50, 44, 50, 30],
    ],
    [
      'in a vertical flow',
      '<div style="height:44px"></div>' +
        `<div style="writing-mode:vertical-rl">${vertical}</div>`,
      [0, 44, 50, 100],
      [20, 94, 30, 50],
    ],
    [
      'in an inline block',
      '<div style="height:44px"></div><div style="line-height:0">' +
        '<div style="display:inline-block;width:10px;height:190px"></div>' +
        `<div style="display:inline-block">${spans}</div></div>`,
      [10, 184, 100, 50],
      [60, 184, 50, 30],
    ],
    [
      'in a flex item, centred',
      `<div style="display:flex;align-items:center;height:260px"><div>${spans}</div></div>`,
      [0, 105, 100, 50],
      [50, 105, 50, 30],
    ],
    [
      'a grid item, centred',
      `<div style="display:grid;align-content:center;height:260px">${spans}</div>`,
      [0, 105, 100, 50],
      [50, 105, 50, 30],
    ],
    [
      'in a cell, aligned to its middle',
      cell(spans),
      [0, 105, 100, 50],
      [50, 105, 50, 30],
    ],
    ['with no spanner', cell(mc('')), [0, 110, 100, 40], [0, 110, 100, 40]],
    [
      'in an absolute box',
      `<div style="position:absolute;top:21px">${spans}</div>`,
      [0, 21, 100, 50],
      [50, 21, 50, 30],
    ],
  ];
  for (const [name, html, m, p] of pages) {
    const { node } = await render(
      `<!DOCTYPE html><style>body{margin:0}</style>${html}`,
      600,
    );
    const el = view(node);
    const rect = (id: string): number[] => {
      const r = el.elementRect(findById(el.document, id)!)!;
      return [r.x, r.y, r.width, r.height];
    };
    assert.deepStrictEqual(rect('m'), m, `${name}: the container`);
    assert.deepStrictEqual(rect('p'), p, `${name}: what is positioned in it`);
  }
});

metric(
  'a multicol container of continue: discard keeps what fits in its columns',
  async () => {
    // CSS Overflow 4, 5.2: what does not fit in its columns makes no
    // overflow column and is discarded (WPT's
    // line-clamp/discard/discard-multicol-001), the last line kept ending
    // in an ellipsis where block-ellipsis asks for one (-002)
    const lines = Array.from({ length: 7 }, (_, i) => `Line ${i + 1}`).join(
      '<br>',
    );
    const { node } = await render(
      '<style>body{margin:0} div{font:16px/20px monospace;width:300px;' +
        'columns:3;gap:0;height:40px}</style>' +
        `<div id="a" style="continue:discard">${lines}</div>` +
        `<div id="b" style="continue:discard;block-ellipsis:auto">${lines}</div>`,
    );
    const el = view(node);
    assert.strictEqual(linesOf(el, 'a').length, 6, 'three columns of two');
    const b = linesOf(el, 'b');
    assert.strictEqual(b.length, 6);
    const last = b[5].texts[b[5].texts.length - 1];
    const runs = (
      last.layout as unknown as {
        lines: { runs: { span?: { text: string } }[] }[];
      }
    ).lines[last.layoutLine].runs;
    assert.strictEqual(runs[runs.length - 1]?.span?.text, '\u2026');
  },
);

metric(
  'what overflows a box that clips it stays in the column the box ends in',
  async () => {
    // CSS Overflow 3, 3: what runs past an `overflow: clip` box of a height
    // of its own is clipped where the box ends, and a break in it, forced
    // or not, makes no column of its own (WPT's css-break/overflow-clip-005)
    const rules = await rulesIn(
      '<style>body{margin:0}</style>' +
        '<div style="columns:5;column-gap:20px;column-rule:20px solid ' +
        '#00aa00;column-fill:auto;width:180px;height:100px">' +
        '<div style="overflow:clip;height:300px">' +
        '<div style="height:300px"></div><div style="height:200px"></div>' +
        '<div style="break-before:column;height:10px"></div>' +
        '</div></div>',
      '#00aa00',
    );
    // three columns, and a rule between each two of them
    assert.strictEqual(rules.length, 2, JSON.stringify(rules));
  },
);

metric(
  'what is positioned in a box that clips it stays in the column the box ends in',
  async () => {
    // an absolutely positioned box in an `overflow: clip` box is cut into
    // the columns as far as the clip box reaches, and what reaches past it
    // stays in the column the clip box ends in, clipped there, where it
    // went on into columns of its own past the container (WPT's
    // css-break/overflow-clip-014)
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="columns:2;gap:0;width:100px;height:100px;' +
        'column-fill:auto"><div style="position:relative;overflow-y:clip;' +
        'height:200px"><div style="position:absolute;width:100%;' +
        'height:300px"><div style="height:200px"></div>' +
        '<div id="past" style="height:200px"></div></div>' +
        '<div style="height:1000px"></div></div></div>',
    );
    const past = boxOf(view(node), 'past');
    assert.deepStrictEqual([past.x, past.y], [50, 100], 'in the second');
  },
);

test('a fixed box in a relative box in a transformed one in columns is cut where the offset puts it', async () => {
  // Chrome's numbers: the relative offsets between a fixed box's static
  // position and the transformed box it is positioned against move where
  // it is cut, and the transformed box's own offset moves it after the
  // cut, with all the transformed box holds (WPT's css-break/
  // out-of-flow-in-multicolumn-073)
  const { node } = await render(
    '<style>body{margin:0}.m{columns:2;column-fill:auto;height:100px;' +
      'width:100px;column-gap:0;margin-bottom:20px}</style>' +
      '<div class="m"><div style="transform:translateX(0)">' +
      '<div style="position:relative;top:100px;left:50px">' +
      '<div style="position:absolute"><div id="a" style="position:fixed;' +
      'width:50px;height:200px"></div></div></div></div></div>' +
      '<div class="m"><div style="position:relative;top:30px;' +
      'transform:translateX(0)"><div style="height:30px"></div>' +
      '<div style="position:absolute"><div id="b" style="position:fixed;' +
      'width:50px;height:120px"></div></div></div></div>',
    300,
  );
  const el = view(node);
  const pieces = (id: string) =>
    COLUMN_PIECES.get(boxOf(el, id) as never)?.map((p) => [
      p.x,
      p.y,
      p.width,
      p.height,
    ]);
  assert.deepStrictEqual(
    pieces('a'),
    [
      [100, 0, 50, 100],
      [150, 0, 50, 100],
    ],
    'the offset between it and the transformed box, before the cut',
  );
  assert.deepStrictEqual(
    pieces('b'),
    [
      [0, 180, 50, 70],
      [50, 150, 50, 50],
    ],
    "the transformed box's own offset, after it",
  );
});

test('a container with a huge column count, or no width to speak of, is laid out by the columns that hold something', async () => {
  // WPT's css-multicol/file-control-crash asks for a billion columns of
  // every element: a list of them was more than the heap holds. Every
  // number is Chrome's, which computes a count of 65535 at most and uses a
  // `column-width` of a pixel at least.
  const started = performance.now();
  const laidOut = async (css: string) => {
    const { node } = await render(
      '<style>body{margin:0}#c{width:200px}' +
        '.u{width:10px;height:20px;overflow:hidden}</style>' +
        `<div id="c" style="${css}"><div class="u" id="a"></div>` +
        '<div class="u" id="b"></div><div class="u" id="d"></div></div>',
    );
    const el = view(node);
    const rules = (await fillsOf(el))
      .filter((f) => f.style === parseColor('red'))
      .map((f) => [f.x, f.y, f.w, f.h]);
    const c = boxOf(el, 'c');
    const lefts = ['a', 'b', 'd'].map((id) => boxOf(el, id).x - c.x);
    const tops = ['a', 'b', 'd'].map((id) => boxOf(el, id).y - c.y);
    assert.deepStrictEqual(tops, [0, 0, 0], css);
    const box = c as unknown as Box;
    const row = COLUMN_BOXES.get(box)![0];
    const { count } = row.every;
    return {
      columns: box.style.columnCount,
      count,
      width: c.width,
      lefts,
      rules,
    };
  };
  const fill = 'column-fill:auto;height:20px;';
  // a column of a fraction of a pixel first: it fails with no crash
  for (const wide of [200, 5000000]) {
    const { lefts, count } = await laidOut(
      `column-width:0.0001px;column-gap:0;${fill}width:${wide}px`,
    );
    assert.deepStrictEqual(lefts, [0, 1, 2], `a pixel wide in ${wide}`);
    assert.strictEqual(count, wide, 'and as many as fit, with no list of them');
  }
  assert.deepStrictEqual(
    (await laidOut('columns:65536 auto;column-gap:10px')).columns,
    65535,
    'a count past the most there is',
  );
  for (const [count, computed, lefts] of [
    ['3', 3, [0, 70, 140]],
    ['1027970145', 65535, [0, 10, 20]],
    ['9'.repeat(400), 65535, [0, 10, 20]],
  ] as const) {
    for (const how of ['', fill]) {
      const of = `column-count:${count};column-gap:10px;${how}`;
      const name = `${count.slice(0, 12)} ${how}`;
      const got = await laidOut(of + 'column-rule:2px solid red');
      assert.strictEqual(got.columns, computed, name);
      assert.deepStrictEqual(got.lefts, lefts, name);
      assert.deepStrictEqual(
        got.rules,
        // in the middle of the two gaps between what holds something
        lefts.slice(1).map((left) => [left - 6, 0, 2, 20]),
        `${name}: its rules`,
      );
    }
  }
  const rtl = await laidOut(
    'column-count:1027970145;column-gap:10px;direction:rtl;' +
      'column-rule:2px solid red',
  );
  assert.deepStrictEqual(rtl.lefts, [190, 180, 170]);
  assert.deepStrictEqual(rtl.rules.map(([x]) => x).sort(), [184, 194]);
  const least = await laidOut(
    'column-count:1027970145;column-gap:1px;float:left;width:min-content',
  );
  assert.deepStrictEqual(least.lefts, [0, 11, 22]);
  assert.strictEqual(least.width, 65535 * 10 + 65534);
  // one shown in every gap, all the way down past a spanner, is looked for
  // in no list of the gaps before it, which took 16 s here
  const { node } = await render(
    '<style>body{margin:0}</style><div id="c" style="column-count:65535;' +
      'column-gap:10px;width:200px;column-rule:2px solid red;' +
      'column-rule-break:none;rule-visibility-items:all">' +
      '<div style="height:20px;overflow:hidden"></div>' +
      '<div style="column-span:all;height:10px"></div>' +
      '<div style="height:20px;overflow:hidden"></div></div>',
  );
  const { columns } = gapSegments(boxOf(view(node), 'c') as unknown as Box)!;
  assert.strictEqual(columns.length, 65534);
  for (const c of [0, 1, 65533]) {
    const { at, from, to, gap } = columns[c];
    assert.deepStrictEqual([at, from, to, gap], [5 + 10 * c, 0, 50, c]);
  }
  // the rest of the columns draw nothing and cost nothing: a second here,
  // held to what a slow machine does not miss
  const took = performance.now() - started;
  assert.ok(took < 10_000, `took ${Math.round(took)}ms`);
});

test("a page of WPT's file-control-crash is laid out in a bounded time", async () => {
  const started = performance.now();
  const { node } = await render(
    '<!DOCTYPE html><style>*{aspect-ratio:1206265768.1737075/' +
      '726190483.5455273 !important;float:inline-start;' +
      'padding-block-end:4348105909.35903Q;column-count:1027970145;' +
      'width:min-content;border-inline-end:groove gainsboro ' +
      '319302447.513733ch}</style><input id="f" type="file">',
  );
  const box = boxOf(view(node), 'f') as unknown as Box;
  assert.strictEqual(box.style.columnCount, 65535);
  const took = performance.now() - started;
  assert.ok(took < 30_000, `took ${Math.round(took)}ms`);
});

test("an element broken across columns has a client rect a fragment: a block's pieces, an inline box's lines", async () => {
  const { node } = await render(
    '<!doctype html><html><head><style>body{margin:0}' +
      '#c{columns:3;column-gap:10px;width:290px;column-fill:auto;height:40px;' +
      'font:20px/1 monospace;orphans:1;widows:1}</style></head><body>' +
      '<div id="c"><div id="b" style="height:100px"></div></div>' +
      '<div style="columns:2;column-gap:0;width:100px;column-fill:auto;height:40px;' +
      'font:20px/1 monospace;orphans:1;widows:1">' +
      '<span id="s">ab ab ab ab</span></div></body></html>',
    400,
  );
  const el = view(node);
  const rects = (id: string) =>
    el
      .elementRects(findById(el.document, id) as never)!
      .map((r) => [r.x, r.y, r.width, r.height].map(Math.round));
  assert.deepStrictEqual(rects('b'), [
    [0, 0, 90, 40],
    [100, 0, 90, 40],
    [200, 0, 90, 20],
  ]);
  const s = rects('s');
  assert.equal(s.length, 4, JSON.stringify(s));
  assert.deepStrictEqual(
    s.map(([x, y]) => [x, y - s[0][1]]),
    [
      [0, 0],
      [0, 20],
      [50, 0],
      [50, 20],
    ],
  );
});

test('an element broken across columns reads its width and height as the strip had them, not the rectangle around its pieces', async () => {
  // CSSOM's used width of a fragmented box is its own, as Chrome answers:
  // two columns 250px wide holding a 100px block cut in two read 250px by
  // 100px, where its border box, the union of its pieces, is 500 by 50
  // (WPT's column-spanner-in-container)
  const { node } = await render(
    '<!doctype html><html><head><style>body{margin:0}' +
      '#m{columns:2;column-gap:0;width:500px;height:200px}' +
      '#b{height:100px}</style></head><body>' +
      '<div id="m"><div id="b"></div></div></body></html>',
    600,
  );
  const el = view(node);
  const b = findById(el.document, 'b')!;
  const style = el.computedStyle(b)!;
  assert.deepStrictEqual([style.width, style.height], ['250px', '100px']);
});

test('a box broken across columns goes on past the foot of a column as far as what cannot break in it hangs out of it', async () => {
  // a box taller than the column it stands first in stays there, hanging
  // out, and the box around it has its piece there as tall: Chromium's
  const { node } = await render(
    '<!doctype html><html><head><style>body{margin:0}</style></head><body>' +
      '<div style="columns:2;gap:0;column-fill:auto;width:100px;height:60px">' +
      '<div id="f" style="display:flex;flex-flow:column;height:200px">' +
      '<div style="contain:size;height:100px"></div>' +
      '<div style="contain:size;height:100px"></div></div></div></body></html>',
    300,
  );
  const pieces = (COLUMN_PIECES.get(boxOf(view(node), 'f') as never) ?? []).map(
    (p) => [p.x, p.y, p.width, p.height],
  );
  assert.deepStrictEqual(pieces, [
    [0, 0, 50, 100],
    [50, 0, 50, 100],
  ]);
});

metric(
  'a box columns broke in a vertical writing mode paints its background level with the page',
  async () => {
    // a gradient's direction is physical (CSS Writing Modes 4, 7.1): each
    // piece of a box in a vertical-rl multicol is red above and lime below,
    // as the whole box would be, and not turned with the frame
    const { node, result } = await render(
      '<style>body{margin:0;background:#ffffff}</style>' +
        '<div style="writing-mode:vertical-rl;inline-size:40px">' +
        '<div style="columns:2;gap:0;column-fill:auto;block-size:100px">' +
        '<div style="block-size:160px;background:linear-gradient(#ff0000 50%,' +
        '#00ff00 50%)"></div></div></div>',
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    const at = async (x: number, y: number) =>
      Array.from(
        (
          await pixelsIn(result.ctx, {
            x: abs.x + x,
            y: abs.y + y,
            width: 1,
            height: 1,
          })
        ).slice(0, 3),
      );
    // the first piece is the column on top, 20px tall; the second below it
    for (const top of [0, 20]) {
      assert.deepStrictEqual(await at(50, top + 3), [255, 0, 0], `${top}`);
      assert.deepStrictEqual(await at(50, top + 17), [0, 255, 0], `${top}`);
    }
  },
);

metric(
  'a table columns broke in a vertical-lr multicol has each piece of it from its column’s left',
  async () => {
    // what is left of the caption starts the second column, and the grid
    // comes after it (WPT's css-break/table/table-grid-paint-vlr-rtl): put
    // back across the whole table, the caption was at the column's far end
    const { node, result } = await render(
      '<style>body{margin:0;background:#ffffff}</style>' +
        '<div style="writing-mode:vertical-lr;inline-size:200px;' +
        'block-size:100px;columns:2;gap:0;column-fill:auto">' +
        '<table style="inline-size:100%;border-spacing:0;' +
        'background:#ff0000"><caption style="block-size:140px;' +
        'background:#0000ff"></caption><tr style="background:#00ff00">' +
        '<td style="padding:0;block-size:40px"></td></tr></table></div>',
      300,
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    const at = async (x: number, y: number) =>
      Array.from(
        (
          await pixelsIn(result.ctx, {
            x: abs.x + x,
            y: abs.y + y,
            width: 1,
            height: 1,
          })
        ).slice(0, 3),
      );
    assert.deepStrictEqual(await at(50, 50), [0, 0, 255], 'the caption');
    assert.deepStrictEqual(await at(20, 150), [0, 0, 255], 'its rest, first');
    assert.deepStrictEqual(await at(60, 150), [0, 255, 0], 'then the row');
    assert.deepStrictEqual(await at(90, 150), [255, 255, 255], 'and no more');
  },
);

metric(
  'a box columns broke in a vertical-lr multicol has each piece from its column’s left',
  async () => {
    // laid out as vertical-rl's and put back across a piece at a time: the
    // second column holds the last 60px of the box, at its left, where the
    // box's block start is
    const { node, result } = await render(
      '<style>body{margin:0;background:#ffffff}</style>' +
        '<div style="writing-mode:vertical-lr;inline-size:40px">' +
        '<div style="columns:2;gap:0;column-fill:auto;block-size:100px">' +
        '<div style="block-size:160px;background:#00ff00"></div></div></div>',
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    const at = async (x: number, y: number) =>
      Array.from(
        (
          await pixelsIn(result.ctx, {
            x: abs.x + x,
            y: abs.y + y,
            width: 1,
            height: 1,
          })
        ).slice(0, 3),
      );
    assert.deepStrictEqual(await at(30, 30), [0, 255, 0]);
    assert.deepStrictEqual(await at(80, 30), [255, 255, 255]);
  },
);

test("what is positioned in a multicol container's rows the columns about it cut is in the row its place is in", async () => {
  // WPT's css-multicol/getclientrects-003, whose numbers these are: the
  // block it is in goes on in a second outer column, and was taken to start
  // where its piece there does
  const { node } = await render(
    '<!DOCTYPE html><style>body{margin:0}</style>' +
      '<div style="columns:3;gap:50px;column-fill:auto;width:400px;' +
      'height:100px"><div style="height:50px"></div>' +
      '<div style="columns:2;column-fill:auto;gap:0">' +
      '<div style="position:relative;height:350px">' +
      '<div style="height:160px"></div>' +
      '<div id="a" style="position:absolute;width:10px;border:10px solid;' +
      'height:150px"></div></div></div></div>',
  );
  const n = view(node);
  assert.deepStrictEqual(
    n
      .elementRects(findById(n.document, 'a') as never)!
      .map((r) => [r.x, r.y, r.width, r.height]),
    [
      [150, 60, 30, 40],
      [200, 0, 30, 100],
      [300, 0, 30, 30],
    ],
  );
  // and one whose block starts in a later outer column, which that column
  // moved across twice (css-break/out-of-flow-in-multicolumn-016), one in
  // another (-037), and one of no height past the flow, and what is
  // positioned in it (-024). Chrome's numbers
  const inner = (width: number, held: string) =>
    '<div style="columns:2;column-fill:auto;gap:0;width:300px;height:100px">' +
    `<div style="columns:2;column-fill:auto;gap:0;width:${width}px">` +
    `${held}</div></div>`;
  for (const [html, want] of [
    [
      inner(
        100,
        '<div style="height:200px"></div>' +
          '<div style="position:relative;height:200px"><div id="a" ' +
          'style="position:absolute;top:0;width:50px;height:200px"></div></div>',
      ),
      { a: ['150,0,50,100', '200,0,50,100'] },
    ],
    [
      inner(
        50,
        '<div style="height:400px"></div>' +
          '<div style="transform:translateX(0)"><div style="height:400px">' +
          '</div><div id="a" style="position:absolute;top:0;width:25px;' +
          'height:400px"><div style="height:400px"></div><div id="b" ' +
          'style="position:fixed;top:0;width:25px;height:400px"></div>' +
          '</div></div>',
      ),
      {
        a: ['300,0,25,100', '325,0,25,100', '450,0,25,100', '475,0,25,100'],
        b: ['300,0,25,100', '325,0,25,100', '450,0,25,100', '475,0,25,100'],
      },
    ],
    [
      inner(
        50,
        '<div style="position:relative"><div id="a" style="position:absolute;' +
          'top:400px;width:25px"><div id="b" style="position:absolute;' +
          'top:-400px;width:25px;height:400px"></div></div></div>',
      ),
      // in columns the flow has none of, which make no row of their own
      {
        a: ['100,0,25,0'],
        b: ['0,0,25,100', '25,0,25,100', '50,0,25,100', '75,0,25,100'],
      },
    ],
    [
      inner(
        50,
        '<div style="position:relative;height:300px">' +
          ['a', 'b', 'c', 'd']
            .map(
              (id, i) =>
                `<div id="${id}" style="position:absolute;width:10px;` +
                `top:${(i + 1) * 100}px"></div>`,
            )
            .join('') +
          '<div id="e" style="position:absolute;top:0;width:10px;' +
          'height:600px"></div></div>',
      ),
      {
        // of no height at the foot of one of the flow's, which it stays in
        a: ['0,100,10,0'],
        b: ['25,100,10,0'],
        c: ['150,100,10,0'],
        d: ['200,0,10,0'],
        e: [0, 25, 150, 175, 200, 225].map((x) => `${x},0,10,100`),
      },
    ],
  ] as const) {
    const el = view(
      (await render(`<!DOCTYPE html><style>body{margin:0}</style>${html}`))
        .node,
    );
    for (const [id, rects] of Object.entries(want)) {
      assert.deepStrictEqual(
        el
          .elementRects(findById(el.document, id) as never)!
          .map((r) => [r.x, r.y, r.width, r.height].join()),
        rects,
        `${id} of ${html}`,
      );
    }
  }
});

test('what is positioned in an inline box the columns of a vertical-lr flow broke is on its first line or its last', async () => {
  // WPT's css-position/multicol/vlr-ltr-ltr-in-multicols: the two corners
  // were on each other's lines
  const at = (id: string, side: string): string =>
    `<i id="${id}" style="position:absolute;width:4px;height:4px;` +
    `inset-block-${side}:0;inset-inline-${side}:0"></i>`;
  const { node } = await render(
    '<!DOCTYPE html><style>body{margin:0;writing-mode:vertical-lr;' +
      'font-size:16px;line-height:20px}</style><div style="column-count:2;' +
      'column-fill:auto;gap:0;block-size:60px;inline-size:160px">' +
      '<div>x <span id="s" style="position:relative">' +
      `aaaa bbbb cccc dddd eeee ffff gggg hhhh ${at('a', 'start')}` +
      `${at('z', 'end')}</span></div></div>`,
  );
  const n = view(node);
  const rects = n.elementRects(findById(n.document, 's') as never)!;
  const [first, last] = [rects[0], rects[rects.length - 1]];
  const [a, z] = ['a', 'z'].map((id) =>
    n.elementRect(findById(n.document, id) as never)!,
  );
  const near = (got: number, want: number, what: string): void =>
    assert.ok(Math.abs(got - want) < 2, `${what}: ${got}, not ${want}`);
  assert.ok(last.y > first.y + 40, 'its last line is in the second column');
  near(a.x, first.x, "the first line's start");
  near(a.y, first.y, "the first line's top");
  near(z.x + 4, last.x + last.width, "the last line's end");
  near(z.y + 4, last.y + last.height, "the last line's foot");
});

test('what is positioned in a block the columns of a vertical-lr flow broke is in the column its place down the block is in', async () => {
  // the references of WPT's css-break/table/table-row-paint-vlr-rtl and its
  // kin: the flow is laid out as vertical-rl's and put back across a column
  // at a time, and a box placed in it after that was cut from the wrong end
  // of the strip, the first in the last column. The numbers are Chrome's
  for (const [direction, places] of [
    [
      'ltr',
      {
        a: [[0, 0, 50, 100]],
        b: [
          [60, 100, 40, 100],
          [0, 200, 70, 100],
        ],
        i: [[60, 100, 20, 100]],
        e: [[60, 300, 30, 40]],
        s: [[25, 200, 30, 40]],
      },
    ],
    [
      'rtl',
      {
        a: [[0, 300, 50, 100]],
        b: [
          [60, 200, 40, 100],
          [0, 100, 70, 100],
        ],
        i: [[60, 200, 20, 100]],
        e: [[60, 60, 30, 40]],
        s: [[25, 160, 30, 40]],
      },
    ],
  ] as const) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}#m>div>div{position:absolute}</style>' +
        `<div id="m" style="writing-mode:vertical-lr;direction:${direction};` +
        'columns:4;gap:0;column-fill:auto;inline-size:400px;block-size:100px">' +
        '<div style="position:relative;block-size:400px;inline-size:100%">' +
        '<div id="a" style="inset-block-start:0;inline-size:100%;' +
        'block-size:50px"></div>' +
        '<div id="b" style="inset-block-start:160px;inline-size:100%;' +
        'block-size:110px"><div id="i" style="block-size:20px"></div></div>' +
        '<div id="e" style="inset-block-end:10px;inline-size:40px;' +
        'block-size:30px"></div>' +
        '<p style="margin:0;block-size:220px"></p>' +
        '<div id="s" style="inline-size:40px;block-size:30px;' +
        'margin-block-start:5px"></div></div></div>',
    );
    const n = view(node);
    const [m] = n.elementRects(findById(n.document, 'm') as never)!;
    for (const [id, rects] of Object.entries(places)) {
      assert.deepStrictEqual(
        n
          .elementRects(findById(n.document, id) as never)!
          .map((r) =>
            [r.x - m.x, r.y - m.y, r.width, r.height].map(Math.round),
          ),
        rects,
        `${direction} ${id}`,
      );
    }
    const e = n.computedStyle(findById(n.document, 'e')!)!;
    assert.deepStrictEqual(
      [e.right, e.left],
      ['10px', '360px'],
      `${direction}, the insets a page reads`,
    );
  }
});

test('what runs on out of a spanner in a multicol container the columns about it cut goes on in the columns after', async () => {
  // WPT's css-multicol/spanner-fragmentation-004: the spanner's content
  // past its own height is in the strip of the columns about the
  // container, and goes on at the top of the next of them
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-fill:auto;column-gap:0;width:100px;height:100px">' +
      '<div style="columns:2;column-gap:0">' +
      '<div style="column-span:all;height:50px">' +
      '<div style="height:100px"></div>' +
      '<div id="c" style="height:100px"></div></div>' +
      '<div style="column-span:all;height:10px"></div>' +
      '<div style="height:80px"></div>' +
      '</div></div>',
  );
  const c = boxOf(view(node), 'c');
  assert.deepStrictEqual([c.x, c.y, c.height], [50, 0, 100]);
});

test("a table's cell with columns is as tall as they are, its height the least of it and its max-height nothing", async () => {
  // CSS 2.1, 17.5.3 and 10.7, WPT's css-multicol/table/multicol-table-cell-
  // height-002, and Chrome's rectangles: six boxes of 20px in two columns
  for (const [style, height, fourth] of [
    ['height:0', 60, '50,0'],
    ['height:40px', 60, '50,0'],
    ['height:200px', 200, '50,0'],
    ['height:0;max-height:30px', 60, '50,0'],
    // and filled with no height to fill to, it is one column of them all
    ['height:40px;column-fill:auto', 120, '0,60'],
  ] as const) {
    const { node } = await render(
      '<!DOCTYPE html><style>body{margin:0}i{display:block;height:20px}' +
        '</style><div id="c" style="display:table-cell;columns:2;gap:0;' +
        `width:100px;${style}"><i></i><i></i><i></i><i id="d"></i><i></i>` +
        '<i></i></div>',
    );
    const n = view(node);
    const rect = (id: string) =>
      n.elementRect(findById(n.document, id) as never)!;
    const d = rect('d');
    assert.strictEqual(rect('c').height, height, style);
    assert.strictEqual([d.x, d.y].join(), fourth, style);
  }
});

test("a table's cell with columns is a multicol container, as wide as its columns side by side", async () => {
  // CSS Multi-column 1, 2; WPT's css-multicol/table/table-cell-as-multicol
  // and multicol-table-cell-001: a cell is a block container, and its
  // lines are set in its columns
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="c" style="display:table-cell;font:20px/1 monospace;' +
      'column-count:3;column-gap:0;orphans:1;widows:1">P<br>A<br>S</div>',
  );
  const c = boxOf(view(node), 'c') as unknown as Box;
  const lines = c.lines ?? [];
  assert.deepStrictEqual(
    lines.map((l) => l.y),
    [0, 0, 0],
    'side by side',
  );
  assert.ok(lines[0].x < lines[1].x && lines[1].x < lines[2].x, 'one a column');
  assert.strictEqual(c.height, 20, 'one line tall');
});

test("a float that cannot break and does not fit what is left of its column goes to the next column's top", async () => {
  // CSS Fragmentation 3, 4.3, parallel flows; WPT's css-break/tall-float-
  // pushed-to-next-fragmentainer-003: the block it is in is cut where the
  // column ends, and starts in the first
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-fill:auto;column-gap:0;width:100px;height:100px">' +
      '<div style="height:50px"></div>' +
      '<div id="b" style="height:100px">' +
      '<div id="f" style="float:left;break-inside:avoid;width:100%;height:100px"></div>' +
      '</div></div>',
  );
  const el = view(node);
  const f = boxOf(el, 'f');
  assert.deepStrictEqual([f.x, f.y, f.height], [50, 0, 100], 'the float');
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(el, 'b') as never)?.map((p) => [
      p.x,
      p.y,
      p.height,
    ]),
    [
      [0, 50, 50],
      [50, 0, 50],
    ],
    'its block in both columns',
  );
});

test('a float `break-inside: avoid` cannot keep whole, taller than a column, breaks where it stands', async () => {
  // WPT's css-break/float-007: the float goes on from where the block
  // before it ends, and what follows it from where it ends
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:4;column-fill:auto;column-gap:0;width:100px;height:100px">' +
      '<div style="height:70px"></div>' +
      '<div id="f" style="float:left;break-inside:avoid;width:100%;height:150px"></div>' +
      '<div id="r" style="display:flow-root;width:100%;height:180px"></div>' +
      '</div>',
  );
  const el = view(node);
  const pieces = (id: string) =>
    COLUMN_PIECES.get(boxOf(el, id) as never)?.map((p) => [p.x, p.y, p.height]);
  assert.deepStrictEqual(
    pieces('f'),
    [
      [0, 70, 30],
      [25, 0, 100],
      [50, 0, 20],
    ],
    'the float',
  );
  assert.deepStrictEqual(
    pieces('r'),
    [
      [50, 20, 80],
      [75, 0, 100],
    ],
    'what follows it',
  );
});

test('a container the columns about it cut has a rule before the column its content overflows into', async () => {
  // CSS Multi-column 1, 4.3 and 8.2; WPT's css-multicol/
  // multicol-rule-nested-balancing-004: 600px of content in a container
  // 500px tall and one column wide, 300px of it in each outer column. The
  // second row is 200px tall, and the last 100px overflow it across
  const { node, result } = await render(
    '<style>body{margin:20px 0 0 8px}</style>' +
      '<div style="columns:1;column-gap:10px;column-fill:auto;width:100px;height:300px">' +
      '<div id="i" style="columns:1;column-gap:20px;column-rule:4px solid red;height:500px">' +
      '<div style="height:600px"></div></div></div>',
  );
  // down the container's strip, which paint moves a piece at a time
  const rules = gapSegments(boxOf(view(node), 'i') as never)!.columns;
  assert.deepStrictEqual(
    rules.map((r) => [r.at, r.from, r.to]),
    [[8 + 100 + 10, 20 + 300, 20 + 500]],
  );
  // and past that piece's side, in the second outer column, 110px across
  await expectPixel(result.ctx, 228, 25, '#ff0000');
  await expectPixel(result.ctx, 228, 215, '#ff0000');
  await expectPixel(result.ctx, 228, 225, '#ffffff');
  await expectPixel(result.ctx, 118, 25, '#ffffff');
});

test('a spanner in a container of one column comes under the floats before it', async () => {
  // CSS Multi-column 1, 6.1; WPT's css-multicol/multicol-span-float-002:
  // one column is a multicol container all the same, its spanner the end
  // of a set of columns, which holds the floats in it
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<article style="column-count:1;width:300px">' +
      '<div id="a" style="float:left;width:60px;height:20px">a</div>' +
      '<div id="s" style="column-span:all;height:20px"></div>' +
      '<div id="c" style="float:left;width:60px;height:20px">c</div>' +
      '</article>',
  );
  const el = view(node);
  const s = boxOf(el, 's');
  assert.deepStrictEqual([s.x, s.y, s.width], [0, 20, 300], 'the spanner');
  assert.strictEqual(boxOf(el, 'c').y, 40, 'the float after it');
});

metric(
  'the lines either side of a block in an inline box are one paragraph to the columns, and what is positioned in the inline box is placed by all its pieces',
  async () => {
    // the line after the block stays at the foot of the first column, since
    // `orphans` counts the ones before the block with it (CSS Fragmentation
    // 3, 3.3), as Blink and Gecko do. The lines after the block went to the
    // second column, and what is positioned in the inline box was a column
    // too wide, since they were moved there whole (WPT's css-position/
    // position-absolute-in-inline-007b)
    const x = (n: number) => '<i></i>'.repeat(n);
    const page = (direction: string, after: number[]) =>
      '<!doctype html><style>body{margin:0}#c{width:320px;height:60px;' +
      `columns:2;column-gap:0;column-fill:auto;direction:${direction};` +
      'font-size:10px;line-height:20px}#r{position:relative}' +
      'i{display:inline-block;width:20px;height:20px;vertical-align:top}' +
      '#b{height:20px}#p{position:absolute;inset:0}</style><div id="c">' +
      `${x(3)}<span id="r">${x(4)}<br><div id="b"></div>` +
      `${after.map(x).join('<br>')}<div id="p"></div></span></div>`;
    const rects = async (source: string) => {
      const { el, result } = await renderScrolled(source, 400, 400);
      const out = el
        .elementRects(findById(el.document, 'p')!)!
        // across, and the lines it is on, whatever the font's own height
        .map((r) => [
          Math.round(r.x),
          Math.round(r.width),
          Math.ceil((r.y + r.height) / 20),
        ]);
      result.unmount();
      return out;
    };
    assert.deepStrictEqual(await rects(page('ltr', [5, 8, 5, 5])), [
      [60, 40, 3],
      [220, 40, 3],
    ]);
    assert.deepStrictEqual(await rects(page('rtl', [5, 8, 5, 5])), [
      [220, 40, 3],
      [60, 40, 3],
    ]);
    // and where the lines after the block do go to the second column whole
    const tall = page('ltr', [5, 5]).replace(
      '#b{height:20px',
      '#b{height:40px',
    );
    assert.deepStrictEqual(await rects(tall), [
      [60, 40, 3],
      [220, 40, 2],
    ]);
  },
);

test('a multicol container in a positioned box in columns has its rows cut where those columns end', async () => {
  // CSS Multi-column 1, 8.1; WPT's css-break/out-of-flow-in-multicolumn-027,
  // -028 and -081, which every engine draws as one square, away from the
  // window's corner as they are
  const pieces = async (markup: string, id: string) => {
    const { node } = await render(
      '<style>body{margin:0;padding:50px 0 0 8px}.m{columns:2;column-gap:0;column-fill:auto}' +
        '.r{position:relative}.a{position:absolute}</style>' +
        markup,
    );
    return COLUMN_PIECES.get(boxOf(view(node), id) as never)?.map((p) => [
      p.x,
      p.y,
      p.width,
      p.height,
    ]);
  };
  const inside = (width: number, height: number): string =>
    `<div class="r"><div class="a"><div id="i" class="m" style="width:${width}px">` +
    `<div class="r" style="height:${height}px"><div id="g" class="a" ` +
    `style="width:${width / 2}px;height:${height}px"></div></div>` +
    '</div></div></div>';
  const outer = (markup: string): string =>
    `<div class="m" style="width:100px;height:100px">${markup}</div>`;
  /** Columns side by side across the 100px, each 100px tall. */
  const across = (n: number) =>
    Array.from({ length: n }, (_, k) => [8 + (k * 100) / n, 50, 100 / n, 100]);

  const one = outer(inside(50, 400));
  assert.deepStrictEqual(await pieces(one, 'i'), across(2), 'the container');
  assert.deepStrictEqual(await pieces(one, 'g'), across(4), 'what it holds');
  const two = outer(
    `<div class="m" style="width:50px">${inside(25, 800)}</div>`,
  );
  assert.deepStrictEqual(await pieces(two, 'i'), across(4), 'a level down');
  assert.deepStrictEqual(await pieces(two, 'g'), across(8), 'and in it');

  // and columns with no height of their own are as tall as those they start
  // at the top of, however many are between
  assert.deepStrictEqual(
    await pieces(
      '<div class="m" style="columns:5;width:100px;height:100px">' +
        '<div class="m"><div class="m"><div class="r">' +
        '<div id="g" class="a" style="width:100%;height:2000px"></div>' +
        '</div></div></div></div>',
      'g',
    ),
    across(20),
    'three containers, one in another',
  );
});

test('a block taller than its column has its content at its start, whatever its align-content', async () => {
  // moved down before its columns cut it, its first lines were part way down
  // the first column or in the second (WPT's css-align/blocks/
  // align-content-block-break-content-010); one the columns hold is aligned
  const { node } = await render(
    '<style>body{margin:0} .m{columns:3;column-gap:0;column-fill:auto;' +
      'width:300px;height:100px} .i{height:20px}</style>' +
      ['end', 'center', 'unsafe end']
        .map(
          (align, i) =>
            `<div class="m"><div style="height:250px;align-content:${align}">` +
            `<div class="i" id="t${i}"></div></div></div>`,
        )
        .join('') +
      '<div class="m"><div style="height:80px;align-content:end">' +
      '<div class="i" id="s"></div></div></div>',
    400,
  );
  const el = view(node);
  const at = (id: string, row: number) => {
    const box = boxOf(el, id);
    return [box.x, box.y - row * 100];
  };
  assert.deepEqual(
    [at('t0', 0), at('t1', 1), at('t2', 2)],
    [
      [0, 0],
      [0, 0],
      [0, 0],
    ],
  );
  assert.deepEqual(at('s', 3), [0, 60]);
});

test('the rules of a broken grid start where the gap a break dropped ends, and go on through one the break is straight after', async () => {
  // css-gaps/grid/fragmentation/grid-gap-decorations-fragmentation-022 and
  // -024: the second column's rule ran a gap past its row, and the first's
  // stopped a gap short of the break
  const grid = (height: number) =>
    `<div style="columns:2;column-fill:auto;column-gap:0;width:200px;height:${height}px">` +
    '<div style="display:grid;grid-template:40px 40px/40px 40px;gap:10px;width:90px;' +
    'column-rule:4px solid #ff0000;rule-break:intersection">' +
    '<div></div><div></div><div></div><div></div></div></div>';
  assert.deepStrictEqual(await rulesIn(grid(45), '#ff0000'), [
    [43, 0, 4, 45],
    [143, 0, 4, 40],
  ]);
  assert.deepStrictEqual(await rulesIn(grid(50), '#ff0000'), [
    [43, 0, 4, 50],
    [143, 0, 4, 40],
  ]);
  // and none of it is dropped where an item goes on across it
  // (css-gaps/grid/subgrid/fragmentation/…-019)
  const across = grid(45)
    .replace('intersection', 'none')
    .replace('<div></div>', '<div style="grid-row:span 2"></div>')
    .replace('<div></div></div></div>', '</div></div>');
  assert.deepStrictEqual(await rulesIn(across, '#ff0000'), [
    [43, 0, 4, 45],
    [143, 0, 4, 45],
  ]);
});

test('an overlap-join goes to the middle of a gap no rule is drawn in, and rules shown everywhere are in the columns past the edge of every row', async () => {
  // css-gaps/grid/grid-gap-decorations-081: half a rule's width further,
  // the two pieces were drawn over each other
  assert.deepStrictEqual(
    await rulesIn(
      '<div style="display:grid;grid-template:40px 40px/40px 40px;gap:10px;width:90px;' +
        'column-rule:4px solid #ff0000;rule-break:intersection;rule-inset:overlap-join">' +
        '<div></div><div></div><div></div><div></div></div>',
      '#ff0000',
    ),
    [
      [43, 0, 4, 45],
      [43, 45, 4, 45],
    ],
  );
  // multicol-gap-decorations-027
  const item = '<div style="height:40px;contain:size"></div>';
  const rules = await rulesIn(
    '<div style="columns:2;column-gap:10px;width:90px;height:85px;column-rule:4px solid #ff0000;rule-visibility-items:all">' +
      `${item}<div style="column-span:all;height:5px"></div>${item.repeat(3)}</div>`,
    '#ff0000',
  );
  assert.deepStrictEqual(
    rules.filter(([, y]) => y === 0).map(([x]) => x),
    [43, 93],
  );
});

test("a multicol container's row gaps are counted on past a spanner, and none is in a row the columns about it cut", async () => {
  // css-gaps/multicol/multicol-gap-decorations-overlap-join-spanner
  const item = (h: number) =>
    `<div style="height:${h}px;break-inside:avoid"></div>`;
  const spanned =
    '<div style="width:120px;columns:2;column-height:40px;column-wrap:wrap;' +
    'gap:20px;row-rule:solid #ff0000;' +
    'row-rule-width:4px,repeat(auto,8px,12px),20px;row-rule-break:none">' +
    [40, 40, 20, 20].map(item).join('') +
    '<div style="column-span:all;height:10px"></div>' +
    [10, 10, 40, 40, 40, 40].map(item).join('') +
    '</div>';
  assert.deepStrictEqual(await rulesIn(spanned, '#ff0000'), [
    [0, 48, 120, 4],
    [0, 106, 120, 8],
    [0, 160, 120, 20],
  ]);
  // css-gaps/multicol/fragmentation/multicol-gap-decorations-
  // fragmentation-004: the first row goes on in the second column
  const cut =
    '<div style="columns:2;column-fill:auto;column-gap:40px;width:240px;height:110px">' +
    '<div style="height:40px"></div>' +
    '<div style="column-count:1;column-width:100px;column-height:80px;' +
    'column-wrap:wrap;row-gap:20px;row-rule:10px solid;' +
    'row-rule-color:#ff0000,#0000ff">' +
    '<div style="height:40px"></div>'.repeat(4) +
    '</div></div>';
  assert.deepStrictEqual(await rulesIn(cut, '#ff0000'), [[140, 15, 100, 10]]);
  assert.deepStrictEqual(await rulesIn(cut, '#0000ff'), []);
});

test("a rule past the container's edge runs on beside a spanner", async () => {
  // css-gaps/multicol/multicol-gap-decorations-027
  const item = '<div style="height:100px;break-inside:avoid"></div>';
  const rules = await rulesIn(
    '<div style="width:200px;height:205px;columns:3 60px;column-gap:10px;' +
      'column-rule:4px solid #0000ff;rule-visibility-items:all">' +
      `${item}<div style="height:5px;column-span:all"></div>${item.repeat(5)}</div>`,
    '#0000ff',
  );
  assert.deepStrictEqual(
    rules
      .map(([x, y, , h]) => [x, y, h])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]),
    [
      [63, 0, 100],
      [63, 105, 100],
      [133, 0, 100],
      [133, 105, 100],
      [203, 0, 205],
      [273, 0, 205],
    ],
  );
});

test("a broken grid's rules go on with its rows past the end of its own height", async () => {
  // css-gaps/grid/subgrid/fragmentation/subgrid-gap-decorations-
  // fragmentation-016: a forced break uses up what is left of the column
  const rules = (color: string) =>
    rulesIn(
      '<div style="columns:3;column-fill:auto;column-gap:0;width:300px;height:60px">' +
        '<div style="display:grid;grid-template:repeat(3,30px)/20px 20px;gap:10px;' +
        'height:110px;column-rule:4px solid #ff0000;row-rule:4px solid #0000ff">' +
        '<div></div><div></div><div style="break-before:column"></div>' +
        '<div></div><div></div><div></div></div></div>',
      color,
    );
  assert.deepStrictEqual(await rules('#ff0000'), [
    [23, 0, 4, 60],
    [123, 0, 4, 60],
    [223, 0, 4, 10],
  ]);
  assert.deepStrictEqual(await rules('#0000ff'), [[100, 33, 50, 4]]);
});

test('the items a flex line stretches past their content are cut with it, and its rules are where they are', async () => {
  // css-gaps/flex/fragmentation/flex-gap-decorations-fragmentation-021
  const text = '<div style="height:18px"></div>';
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:3;column-fill:auto;column-gap:10px;width:350px;height:47px">' +
      '<div style="display:flex;width:110px;height:110px">' +
      `<div id="a" style="width:50px">${text}</div>` +
      `<div style="width:50px">${text}</div></div></div>`,
  );
  const el = view(node);
  assert.deepStrictEqual(
    COLUMN_PIECES.get(boxOf(el, 'a') as Box)?.map((p) => [p.x, p.height]),
    [
      [0, 47],
      [120, 47],
      [240, 16],
    ],
  );
  // and -012: an item no break may fall in is in the first column alone,
  // and the last line's rule is as tall as its items, past the box
  const item = (more = '') =>
    `<div style="width:50px;height:55px;${more}"></div>`;
  const rules = await rulesIn(
    '<div style="columns:3;column-fill:auto;column-gap:10px;width:350px;height:47px">' +
      '<div style="display:flex;flex-wrap:wrap;gap:10px;width:110px;height:110px;' +
      'column-rule:10px solid #0000ff">' +
      `${item()}${item('contain:size')}${item()}${item()}</div></div>`,
    '#0000ff',
  );
  assert.deepStrictEqual(rules, [
    [50, 0, 10, 55],
    [170, 18, 10, 29],
    [290, 0, 10, 26],
  ]);
});

test('balanced columns are as tall as lets in a row no break is to come before', async () => {
  // css-break/flexbox/multi-line-row-flex-fragmentation-037 and -038
  const at = async (second: string) => {
    const { node } = await render(
      '<style>body{margin:0}#f{display:flex;flex-wrap:wrap}#f>div{width:50px}</style>' +
        '<div id="c" style="width:100px;columns:2;column-gap:0"><div id="f">' +
        `<div style="height:25px"></div><div style="height:50px;${second}"></div>` +
        '<div style="height:5px;width:25px"></div>' +
        '<div style="height:25px;width:25px;break-before:avoid"></div>' +
        '<div style="height:50px"></div></div></div>',
    );
    const el = view(node);
    return el.elementRect(findById(el.document, 'c')!)!.height;
  };
  assert.strictEqual(await at(''), 100);
  assert.strictEqual(await at('break-before:avoid'), 100);
});

test("a visited link's rule is in its text colour where the rule says currentColor or a list of colours", async () => {
  const { visitedPaintStyle } = await import('../../src/html/css/visited.js');
  const style = (color: string, colors?: unknown) =>
    ({ color: '#111111', columnRule: { color, colors } }) as never;
  const painted = (visited: unknown) =>
    (
      visitedPaintStyle(style('#0000ff'), visited as never, (s) => ({
        ...s,
      })) as { columnRule: { color: string } } | null
    )?.columnRule.color;
  assert.strictEqual(painted(style('currentColor')), 'rgb(17, 17, 17)');
  assert.strictEqual(painted(style('#ff0000', {})), 'rgb(17, 17, 17)');
  assert.strictEqual(painted(style('#ff0000')), 'rgb(255, 0, 0)');
});

test('a forced break after an empty box is one, and a box kept whole is kept with what its first child avoids a break from', async () => {
  const { node } = await render(
    // css-break/forced-break-at-fragmentainer-start-000
    '<div style="columns:2;column-fill:auto;column-gap:0;width:100px;height:50px">' +
      '<div style="break-after:column"></div><div id="a" style="height:20px"></div></div>' +
      // but not at the start of the first box with anything in it
      '<div style="columns:2;column-fill:auto;column-gap:0;width:100px;height:50px">' +
      '<span><div style="break-before:column"><div id="b" style="height:20px"></div></div></span></div>' +
      // break-between-avoid-009
      '<div style="columns:2;column-fill:auto;column-gap:0;width:100px;height:100px"><div style="height:40px"></div>' +
      '<div id="c" style="height:40px"></div><div style="break-inside:avoid"><div style="break-before:avoid;height:40px"></div></div></div>' +
      // flexbox/single-line-column-flex-fragmentation-023
      '<div style="columns:2;column-fill:auto;column-gap:0;width:100px;height:100px"><div style="display:flex;flex-flow:column;border-bottom:30px solid">' +
      '<div style="break-inside:avoid;height:40px"></div><div id="d" style="break-inside:avoid;height:40px"></div></div></div>',
  );
  const el = view(node);
  const x = ['a', 'b', 'c', 'd'].map((id) => boxOf(el, id).x);
  assert.deepStrictEqual(x, [x[1] + 50, x[1], x[1] + 50, x[1] + 50]);
});

test('a repeated header and footer are in no column of a caption alone', async () => {
  // css-break/table/repeated-section/captions.tentative: 150 of caption, a
  // header, a row and a footer, and 150 of caption
  const { node } = await render(
    '<div style="columns:4;column-fill:auto;gap:0;width:100px;height:100px"><div id="t" style="display:table">' +
      '<div style="display:table-caption;height:150px"></div>' +
      '<div id="h" style="display:table-header-group;break-inside:avoid"><div style="height:20px"></div></div>' +
      '<div style="width:25px;height:20px"></div>' +
      '<div id="f" style="display:table-footer-group;break-inside:avoid"><div style="height:20px"></div></div>' +
      '<div style="display:table-caption;caption-side:bottom;height:150px"></div></div></div>',
  );
  const el = view(node);
  const t = boxOf(el, 't');
  const [h, f] = [boxOf(el, 'h'), boxOf(el, 'f')];
  // the header again at the head of the third column, and the footer, which
  // is in the third, at the foot of the second
  assert.deepStrictEqual(
    repeatsOf(t as never).map(({ group, dx, dy }) => [
      group === (h as never),
      group.x + dx - t.x,
      group.y + dy - t.y,
    ]),
    [
      [false, 25, 80],
      [true, 50, 0],
    ],
  );
  assert.strictEqual(f.x - t.x, 50);
});

test('a box a break cuts short of its column has its bottom border in its last piece alone', async () => {
  // 20 and 34 of a column of 90, and 36 left: two pixels of the border were
  // drawn at its foot
  const { node, result } = await render(
    '<body style="margin:0"><div style="columns:2;column-fill:auto;column-gap:0;width:100px;height:90px"><div style="height:20px"></div>' +
      '<div style="border-bottom:20px solid #ff0000"><div style="break-inside:avoid;height:34px"></div>' +
      '<div style="break-inside:avoid;height:34px"></div></div></div></body>',
  );
  const at = async (x: number, y: number) => {
    const rect = { x: node.abs.x + x, y: node.abs.y + y, width: 1, height: 1 };
    return [...(await pixelsIn(result.ctx, rect))].slice(0, 3);
  };
  assert.notDeepStrictEqual(await at(20, 89), [255, 0, 0]);
  assert.deepStrictEqual(await at(70, 44), [255, 0, 0]);
});

test('and one whose content alone goes on has it where it ends', async () => {
  // css-break/flexbox/flex-item-content-overflow-001a
  const { node } = await render(
    '<div style="columns:2;column-fill:auto;column-gap:0;width:100px;height:80px">' +
      '<div style="display:flex;height:50px"><div id="a" style="flex:1;border:10px solid;height:50px;box-sizing:border-box">' +
      '<div style="height:140px"></div></div></div></div>',
  );
  const pieces = COLUMN_PIECES.get(boxOf(view(node), 'a') as never) ?? [];
  assert.deepStrictEqual(
    pieces.filter((p) => p.height > 0).map((p) => p.wholeHeight - p.height),
    pieces.length ? [0] : [],
  );
});

test('a document with a ruby in it leaves the columns of the next as they were', async () => {
  // css-break/flexbox/multi-line-row-flex-fragmentation-093
  const columns =
    '<div style="columns:2;width:100px;height:100px;column-gap:0;column-fill:auto">' +
    '<div style="display:flex;flex-wrap:wrap"><div style="width:25px"></div>' +
    '<div style="width:25px;height:50px"><div id="c" style="height:210px"></div></div>' +
    '<div id="a" style="width:25px;height:100px"></div><div id="b" style="width:25px;height:50px"></div></div></div>';
  const set = async () => {
    const { node } = await render(columns);
    const el = view(node);
    const at = ['a', 'b', 'c'].map((id) =>
      (COLUMN_PIECES.get(boxOf(el, id) as never) ?? []).map((p) => [
        p.x,
        p.y,
        p.height,
      ]),
    );
    await cleanup();
    return at;
  };
  const before = await set();
  await render('<ruby>a<rt>b</rt></ruby>');
  await cleanup();
  assert.deepStrictEqual(await set(), before);
});

/** The pieces of each `.t` in each `.c` of a document, from that `.c`'s
 *  corner: `x,y,height` of each, those of no height after the first left
 *  out. */
async function piecesIn(html: string): Promise<string[]> {
  const { node } = await render(html);
  const found: string[] = [];
  let at: Box | null = null;
  const walk = (box: Box): void => {
    const name = box.el?.attribs.class;
    if (name === 'c') {
      at = box;
      found.push('');
    } else if (name === 't' && at && !/text|break/.test(box.kind)) {
      const said = (COLUMN_PIECES.get(box) ?? [box])
        .filter((p, i) => i === 0 || p.height > 0)
        .map((p) => [p.x - at!.x, p.y - at!.y, p.height].map(Math.round).join())
        .join(' ');
      found[found.length - 1] += (found[found.length - 1] && ' | ') + said;
    }
    box.children.forEach(walk);
  };
  walk((view(node) as unknown as { _tree: { root: Box } })._tree.root);
  return found;
}

test('a break drops none of the top margin of a flex item, and a forced one comes before it', async () => {
  // every rectangle is Chrome's, in columns of 20 by 100
  const columns = (style: string, items: string) =>
    '<div class="c" style="columns:5;column-gap:0;column-fill:auto;width:100px;height:100px">' +
    `<div style="display:flex;${style}">${items}</div></div>`;
  const item = (style: string) =>
    `<div class="t" style="flex:none;${style}"></div>`;
  const three = (margin: number, before = '') =>
    '<div style="width:100%;height:50px"></div>' +
    item(`width:100%;${before}margin-top:${margin}px;height:50px`) +
    item('width:100%;margin-top:50px;height:200px');
  const force = 'break-before:column;';
  const cases: [string, string, string][] = [
    [
      'flex-direction:column',
      three(100),
      '20,50,50 | 40,50,50 60,0,100 80,0,50',
    ],
    ['flex-direction:column', three(100, force), '40,0,50 | 60,0,100 80,0,100'],
    [
      'flex-direction:column',
      three(150, force),
      '40,50,50 | 60,50,50 80,0,100 100,0,50',
    ],
    [
      'flex-wrap:wrap',
      three(40, force),
      '20,40,50 | 40,40,60 60,0,100 80,0,40',
    ],
    ['flex-wrap:wrap', three(100), '20,50,50 | 40,50,50 60,0,100 80,0,50'],
    ['flex-wrap:wrap', three(100, force), '40,0,50 | 60,0,100 80,0,100'],
    // an item a break is forced before, and the one beside it on its own
    // account
    [
      '',
      item(`width:30%;${force}contain:size;height:130px`) +
        item('width:30%;margin-top:100px;height:200px') +
        item('width:30%;height:80px'),
      '0,0,130 | 26,0,100 46,0,100 | 12,0,80',
    ],
  ];
  const found = await piecesIn(cases.map(([s, i]) => columns(s, i)).join(''));
  assert.deepStrictEqual(
    found,
    cases.map(([, , said]) => said),
  );
});

test('what overflows a box goes on in the next column past a margin the break dropped', async () => {
  // css-break/margin-at-break-005
  const { node } = await render(
    '<div style="columns:2;column-gap:0;column-fill:auto;width:100px;height:100px"><div style="height:70px">' +
      '<div id="a" style="height:150px"></div></div><div id="b" style="margin-top:160px;height:20px"></div></div>',
  );
  const el = view(node);
  const a = COLUMN_PIECES.get(boxOf(el, 'a') as never)!;
  const b = boxOf(el, 'b');
  assert.deepStrictEqual(
    a.map((p) => [p.x - a[0].x, p.y - a[0].y, p.height]),
    [
      [0, 0, 100],
      [50, 0, 50],
    ],
  );
  assert.deepStrictEqual([b.x - a[0].x, b.y - a[0].y], [50, 0]);
});

test('a flex item of a height of its own ends where that does, and what it overflows goes on', async () => {
  // every rectangle is Chrome's, in columns of 20 by 100: the item, what it
  // holds, and what is out of the flow after that
  const kid = (height: number) =>
    `<div class="t" style="contain:size;height:${height}px"></div>`;
  const aside =
    '<div class="t" style="position:absolute;width:10px;height:10px"></div>';
  const cases: [string, string, string][] = [
    // a row as tall as its items, though a break pushed 80px of the first on
    [
      'flex-wrap:wrap',
      `<div class="t" style="width:50%;flex:none;height:150px">${kid(70)}${kid(80)}</div>`,
      '0,0,100 20,0,50 | 0,0,70 | 20,0,80',
    ],
    [
      'flex-direction:column',
      `<div class="t" style="margin-top:60px;flex:none;height:100px">${kid(70)}${kid(40)}${kid(20)}</div>`,
      '20,0,100 | 20,0,70 | 40,0,40 | 40,40,20',
    ],
    [
      'flex-direction:column;flex-wrap:wrap;height:300px',
      `<div class="t" style="margin-top:60px;flex:none;height:100px;width:10px">${kid(70)}${kid(40)}${kid(20)}</div>`,
      '20,0,100 | 20,0,70 | 40,0,40 | 40,40,20',
    ],
    [
      'flex-direction:column',
      `<div class="t" style="position:relative;flex:none;height:100px">${kid(70)}${kid(70)}${aside}</div>`,
      '0,0,100 | 0,0,70 | 20,0,70 | 20,70,10',
    ],
    // but one sized by its content, whatever its height (css-break/flexbox/
    // single-line-column-flex-fragmentation-050)
    [
      'flex-direction:column',
      `<div class="t" style="flex-basis:content;flex-shrink:0;height:10px">${kid(50)}${kid(100)}</div>`,
      '0,0,100 20,0,100 | 0,0,50 | 20,0,100',
    ],
  ];
  const found = await piecesIn(
    cases
      .map(
        ([style, items]) =>
          '<div class="c" style="columns:5;column-gap:0;column-fill:auto;width:100px;height:100px">' +
          `<div style="display:flex;${style}">${items}</div></div>`,
      )
      .join(''),
  );
  assert.deepStrictEqual(
    found,
    cases.map(([, , said]) => said),
  );
});

test('content under a margin it does not fit a column with starts the next one', async () => {
  // every rectangle is Chrome's, in columns of 20 by 100: it was set under
  // the margin, past the columns' foot
  const kid = (style: string) => `<div class="t" style="${style}"></div>`;
  const tall = 'margin-top:200px;contain:size;height:60px';
  const cases: [string, string][] = [
    [
      `<div class="t" style="display:flow-root">${kid(tall)}</div>`,
      '0,0,100 20,0,60 | 20,0,60 | 20,60,10',
    ],
    [
      `<div class="t" style="display:flow-root">${kid('margin-top:50px;contain:size;height:60px')}</div>`,
      '0,0,100 20,0,60 | 20,0,60 | 20,60,10',
    ],
    [
      `<div class="t" style="padding-top:20px">${kid('margin-top:120px;height:130px')}</div>`,
      '0,0,100 20,0,100 40,0,30 | 20,0,100 40,0,30 | 40,30,10',
    ],
    // one that fits with its margin stays
    [
      `<div class="t" style="display:flow-root">${kid('margin-top:10px;contain:size;height:60px')}</div>`,
      '0,0,70 | 0,10,60 | 0,70,10',
    ],
    // and after a box with nothing in it
    [`<div></div>${kid(tall)}`, '20,0,60 | 20,60,10'],
    // but not under an edge each column has again, which no break is rid of
    // (WPT's css-break/box-decoration-break-clone-012)
    [
      `<div style="box-decoration-break:clone;border-top:20px solid"><p style="margin:0;height:10px"></p>${kid('contain:size;height:150px')}</div>`,
      '20,20,150 | 40,0,10',
    ],
    // nor under what its `vertical-align` leaves over it in a cell (WPT's
    // css-break/table/monolithic-overflow-005)
    [
      '<div style="display:table"><div style="display:table-row"><div style="height:200px"></div></div><div style="display:table-row"><div style="display:table-cell">' +
        '<div style="contain:size;width:8px;height:150px"></div></div><div style="display:table-cell">' +
        `${kid('width:8px;height:200px')}</div></div></div>`,
      '48,0,100 68,0,100 | 80,0,10',
    ],
  ];
  const found = await piecesIn(
    cases
      .map(
        ([html]) =>
          '<div class="c" style="columns:5;column-gap:0;column-fill:auto;width:100px;height:100px">' +
          `${html}${kid('height:10px')}</div>`,
      )
      .join(''),
  );
  assert.deepStrictEqual(
    found,
    cases.map(([, said]) => said),
  );
});

test('a line of what is out of the flow is cut by no column, and keeps its orphans and widows', async () => {
  // every rectangle is Chrome's, in columns of 20 by 100; css-break/
  // out-of-flow-in-multicolumn-093 is a list's bullet so
  const box = (top: number, style: string, held: string) =>
    '<div class="c" style="columns:5;column-gap:0;column-fill:auto;width:100px;height:100px">' +
    '<div style="position:relative;height:200px"><div class="t" style="position:absolute;' +
    `top:${top}px;width:18px;font-size:10px;line-height:20px;${style}">${held}</div></div></div>`;
  const text = (n: number) => Array(n).fill('x').join('<br>');
  const cases: [string, string][] = [
    // a first line that does not fit goes on, and its box is as much taller
    [box(95, '', text(1)), '0,95,5 20,0,20'],
    [box(185, '', text(2)), '20,85,15 40,0,40'],
    // of six, two go to the column after
    [box(0, '', text(6)), '0,0,100 20,0,40'],
    [box(0, 'orphans:1;widows:1', text(6)), '0,0,100 20,0,20'],
    [box(185, '', text(6)), '20,85,15 40,0,100 60,0,40'],
    // and what is on a line, in the second column as in the first
    [
      box(
        185,
        'font-size:0',
        '<i class="t" style="display:inline-block;width:8px;height:20px;vertical-align:top"></i>',
      ),
      '20,85,15 40,0,20 | 40,0,20',
    ],
  ];
  const found = await piecesIn(cases.map(([html]) => html).join(''));
  assert.deepStrictEqual(
    found,
    cases.map(([, said]) => said),
  );
});

test('an offset down a containing block counts a whole column for each it is in', async () => {
  // every rectangle is Chrome's, in columns of 20 by 100: a box starts 60px
  // down, and its first content goes on to the next column, 40px sooner
  // than the column ends
  const kid = (height: number) =>
    `<div class="t" style="contain:size;height:${height}px"></div>`;
  const cases: [string, string, string][] = [
    ['top:-10px;height:10px', kid(80) + kid(70), '20,0,80 | 40,0,70 | 0,90,10'],
    [
      'top:-10px;height:60px',
      kid(70) + kid(70) + kid(20) + kid(40),
      '20,0,70 | 40,0,70 | 40,70,20 | 60,0,40 | 0,90,10 20,0,50',
    ],
  ];
  const found = await piecesIn(
    cases
      .map(
        ([style, kids]) =>
          '<div class="c" style="columns:5;column-gap:0;column-fill:auto;width:100px;height:100px">' +
          `<div style="height:60px"></div><div style="position:relative">${kids}` +
          `<div class="t" style="position:absolute;width:10px;${style}"></div></div></div>`,
      )
      .join(''),
  );
  assert.deepStrictEqual(
    found,
    cases.map(([, , said]) => said),
  );
});

test('a fieldset that is the columns has its legend over them, so a break before what comes first in them is none', async () => {
  // WPT's css-overflow/scroll-markers/scroll-marker-group-014
  const { node } = await render(
    '<style>body{margin:0}fieldset{margin:0;border:0;padding:0;columns:2;' +
      'column-fill:auto;gap:0;width:400px;height:100px}legend{height:16px}' +
      'fieldset>div{break-before:column;height:20px}</style>' +
      '<fieldset><legend>l</legend><div id="a"></div><div id="b"></div></fieldset>',
  );
  const el = view(node);
  assert.deepStrictEqual([boxOf(el, 'a').x, boxOf(el, 'b').x], [0, 200]);
});

test('a float drawn up over its column stays as far over it', async () => {
  // as WPT's css-inline/initial-letter/Initial-letter-breaking-vlr has one
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="columns:2;column-fill:auto;height:100px;width:200px;gap:0;margin-top:20px">' +
      '<div id="f" style="float:left;width:10px;height:30px;margin-top:-5px"></div>' +
      '<div style="height:150px"></div></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'f').y, 15);
});
