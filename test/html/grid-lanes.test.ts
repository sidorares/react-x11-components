// <Html> — grid lanes (CSS Grid 3): `display: grid-lanes`, the lanes one
// axis's tracks make, and the placement down them.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { cleanup } from 'react-x11/test';
import { applyDeclaration, initialStyle } from '../../src/html/css/style.js';
import type { ComputedStyle } from '../../src/html/css/style.js';
import { boxOf, metric, render, rulesIn, view } from './harness.js';

afterEach(cleanup);

/** Each element child of `#g` as its id, left, top, width and height from
 *  the container, which has no border or padding, rounded. */
async function lanes(
  css: string,
  items: string,
  width = 600,
): Promise<{ items: Record<string, number[]>; size: number[] }> {
  const { node } = await render(
    '<style>body{margin:0;font:16px/20px sans-serif}</style>' +
      `<div id="g" style="${css}">${items}</div>`,
    width,
  );
  const g = boxOf(view(node), 'g');
  const out: Record<string, number[]> = {};
  for (const child of g.children) {
    const id = child.el?.attribs.id;
    if (!id) continue;
    out[id] = [child.x - g.x, child.y - g.y, child.width, child.height].map(
      Math.round,
    );
  }
  const size = [g.width, g.height].map(Math.round);
  cleanup();
  return { items: out, size };
}

const item = (id: string, style: string) =>
  `<div id="${id}" style="${style}"></div>`;

metric(
  'an item goes in the lane that leaves it highest, in order',
  async () => {
    // CSS Grid 3, 4.4: the running position of each track, the cursor after
    // the last item placed, and a tie threshold of nothing
    const { items, size } = await lanes(
      'display:grid-lanes;grid-template-columns:repeat(3,100px);gap:10px;' +
        'fit-tolerance:0;width:320px',
      item('a', 'height:50px') +
        item('b', 'height:20px') +
        item('c', 'height:30px') +
        item('d', 'height:20px;grid-column:span 2') +
        item('e', 'height:20px') +
        item('f', 'height:20px;grid-column:3'),
    );
    assert.deepStrictEqual(items, {
      a: [0, 0, 100, 50],
      b: [110, 0, 100, 20],
      c: [220, 0, 100, 30],
      // the start whose two tracks are lowest, under b and c
      d: [110, 40, 210, 20],
      e: [0, 60, 100, 20],
      // its own track, under d
      f: [220, 70, 100, 20],
    });
    assert.strictEqual(size[1], 90, 'as tall as the stacking range');
  },
);

metric(
  'fit-tolerance ties lanes near the highest, and normal is 1em',
  async () => {
    const placed = async (tolerance: string) =>
      (
        await lanes(
          'display:grid-lanes;grid-template-columns:repeat(3,100px);gap:10px;' +
            `width:320px;${tolerance}`,
          item('a', 'height:30px') +
            item('b', 'height:20px') +
            item('c', 'height:40px') +
            item('d', 'height:20px'),
        )
      ).items.d;
    // the second lane is 10px higher than the first, and 16px is a tie: the
    // cursor is past the last lane, so the first of the tied ones
    assert.deepStrictEqual(await placed(''), [0, 40, 100, 20], 'normal');
    assert.deepStrictEqual(
      await placed('fit-tolerance:0'),
      [110, 30, 100, 20],
      'no tolerance',
    );
    assert.deepStrictEqual(
      await placed('fit-tolerance:5px'),
      [110, 30, 100, 20],
      'less than the difference',
    );
    assert.deepStrictEqual(
      await placed('fit-tolerance:infinite'),
      [0, 40, 100, 20],
      'infinite fills in order',
    );
  },
);

metric('an item with no line sizes every lane it could go in', async () => {
  // 3.4: a grid would size the second column by the second item alone
  const auto = await lanes(
    'display:inline-grid-lanes;grid-template-columns:auto auto',
    item('a', 'width:150px;height:10px') + item('b', 'width:50px;height:10px'),
  );
  assert.strictEqual(auto.size[0], 300, 'both columns 150px');
  const placed = await lanes(
    'display:inline-grid-lanes;grid-template-columns:auto auto',
    item('a', 'width:150px;height:10px;grid-column:1') +
      item('b', 'width:50px;height:10px;grid-column:2'),
  );
  assert.strictEqual(placed.size[0], 200, 'each column by its own item');
});

metric(
  'row lanes stack along the inline axis and stretch down their row',
  async () => {
    // 2.3: a row template and no column one makes the lanes rows
    const { items, size } = await lanes(
      'display:grid-lanes;grid-template-rows:40px 40px;gap:10px;width:300px',
      item('a', 'width:50px') +
        item('b', 'width:30px') +
        item('c', 'width:20px'),
    );
    assert.deepStrictEqual(items, {
      a: [0, 0, 50, 40],
      b: [0, 50, 30, 40],
      // the second row ends 20px before the first, more than 1em
      c: [40, 50, 20, 40],
    });
    assert.strictEqual(size[1], 90);
  },
);

metric(
  'track-reverse fills from the last lane, fill-reverse from the far edge',
  async () => {
    const reversed = await lanes(
      'display:grid-lanes;grid-lanes-direction:column track-reverse;' +
        'grid-template-columns:repeat(3,100px);width:300px',
      item('a', 'height:20px') + item('b', 'height:20px'),
    );
    assert.deepStrictEqual(reversed.items, {
      a: [200, 0, 100, 20],
      b: [100, 0, 100, 20],
    });
    // the stacking range mirrored in itself, and at the container's far edge
    // where `align-content` is `normal`
    const filled = await lanes(
      'display:grid-lanes;grid-lanes-direction:column fill-reverse;' +
        'grid-template-columns:100px;row-gap:10px;width:100px;height:200px',
      item('a', 'height:20px') + item('b', 'height:30px'),
    );
    assert.deepStrictEqual(filled.items, {
      a: [0, 180, 100, 20],
      b: [0, 140, 100, 30],
    });
    const started = await lanes(
      'display:grid-lanes;grid-lanes-direction:column fill-reverse;' +
        'grid-template-columns:100px;row-gap:10px;width:100px;height:200px;' +
        'align-content:start',
      item('a', 'height:20px') + item('b', 'height:30px'),
    );
    assert.deepStrictEqual(started.items, {
      a: [0, 40, 100, 20],
      b: [0, 0, 100, 30],
    });
  },
);

metric('dense puts an item back in a hole a spanning item left', async () => {
  const placed = async (pack: string) =>
    (
      await lanes(
        'display:grid-lanes;grid-template-columns:repeat(3,100px);' +
          `fit-tolerance:0;width:300px;${pack}`,
        item('a', 'height:20px') +
          item('b', 'height:50px') +
          item('c', 'height:60px') +
          item('d', 'height:20px;grid-column:span 2') +
          item('e', 'height:20px') +
          item('f', 'height:20px'),
      )
    ).items;
  const sparse = await placed('');
  assert.deepStrictEqual(sparse.d, [0, 50, 200, 20]);
  assert.deepStrictEqual(sparse.e, [200, 60, 100, 20]);
  const dense = await placed('grid-lanes-pack:dense');
  assert.deepStrictEqual(dense.e, [0, 20, 100, 20], 'under a, above d');
  // and the running positions are as they were before it
  assert.deepStrictEqual(dense.f, [200, 60, 100, 20]);
});

test('a subgrid of row lanes is laid out in the lanes it was placed in', async () => {
  // CSS Grid 3, 3.2: an auto-placed subgrid was laid out across the lanes
  // against the first, 50px, and its item `height: 100%` with a ratio was 50
  // wide in a 100px lane (WPT's row-auto-placed-subgrid-inherited-tracks-001)
  const { items } = await lanes(
    'display:grid-lanes;grid-template-rows:50px 100px;fit-tolerance:0;' +
      'position:absolute',
    item('a', 'grid-row:1;width:100px;height:50px') +
      '<div id="s" style="display:grid;grid:subgrid/auto;' +
      'grid-row:auto/span 1"><div style="aspect-ratio:1;height:100%">' +
      '</div></div>',
  );
  assert.deepStrictEqual(items.s, [0, 50, 100, 100], 'its lane, its width');
});

metric('auto-fit collapses the lanes no item can need', async () => {
  // 3.3.1: two items, two lanes in use, and the rest of the repetition gone
  const { items } = await lanes(
    'display:grid-lanes;grid-template-columns:repeat(auto-fit,100px);' +
      'width:500px;justify-content:center',
    item('a', 'height:20px') + item('b', 'height:20px'),
  );
  assert.deepStrictEqual(items, {
    a: [150, 0, 100, 20],
    b: [250, 0, 100, 20],
  });
});

test('an auto repetition of lanes with no size to count against fits the greatest size', async () => {
  // CSS Grid 1, 7.2.3.2, as a grid's: a `max-height` of row lanes, and a
  // `max-width` of column lanes at their narrowest, which had one lane each
  // (WPT's row-auto-repeat-010 and column-auto-repeat-011)
  const rows = await lanes(
    'display:grid-lanes;grid-template-rows:repeat(auto-fill,50px);' +
      'max-height:200px',
    item('a', 'width:300px;grid-row:-2'),
  );
  assert.deepStrictEqual(rows.size, [600, 200], 'four rows');
  assert.deepStrictEqual(rows.items.a, [0, 150, 300, 50], 'in the last');
  const cols = await lanes(
    'display:grid-lanes;grid-template-columns:repeat(auto-fill,100px);' +
      'max-width:300px;width:min-content',
    item('a', 'height:20px;grid-column:-2'),
  );
  assert.deepStrictEqual(cols.size, [300, 20], 'three columns');
  assert.deepStrictEqual(cols.items.a, [200, 0, 100, 20], 'in the last');
});

metric(
  'a subgrid takes the lanes it spans, and its items size them',
  async () => {
    // CSS Grid 3, 3.2: x sizes the second lane and y the third, beside what
    // a, placed by the lanes, makes of all three
    const { node } = await render(
      '<style>body{margin:0;font:16px/20px sans-serif}</style>' +
        '<div id="g" style="display:inline-grid-lanes;' +
        'grid-template-columns:auto auto auto;column-gap:10px">' +
        '<div id="a" style="width:50px;height:10px"></div>' +
        '<div id="s" style="display:grid;grid-template-columns:subgrid;' +
        'grid-column:2/4;column-gap:10px">' +
        '<div id="x" style="width:80px;height:10px"></div>' +
        '<div id="y" style="height:10px"></div></div></div>',
      600,
    );
    const el = view(node);
    const g = boxOf(el, 'g');
    const at = (id: string) => {
      const b = boxOf(el, id);
      return [b.x - g.x, b.width].map(Math.round);
    };
    assert.strictEqual(Math.round(g.width), 200, 'lanes of 50, 80 and 50');
    assert.deepStrictEqual(at('s'), [60, 140]);
    assert.deepStrictEqual(at('x'), [60, 80]);
    assert.deepStrictEqual(at('y'), [150, 50], 'stretched across its lane');
  },
);

/** Each element under `#g` as its id, left, top, width and height from `#g`,
 *  which has no border or padding, rounded; and `#g`'s width and height. */
async function nested(
  html: string,
): Promise<{ at: Record<string, number[]>; size: number[] }> {
  const { node } = await render(
    '<style>body{margin:0;font:16px/20px sans-serif}</style>' + html,
    600,
  );
  const el = view(node);
  const g = boxOf(el, 'g');
  const at: Record<string, number[]> = {};
  const walk = (box: typeof g) => {
    for (const child of box.children) {
      const id = child.el?.attribs.id;
      if (id) {
        at[id] = [child.x - g.x, child.y - g.y, child.width, child.height].map(
          Math.round,
        );
      }
      walk(child);
    }
  };
  walk(g);
  const size = [g.width, g.height].map(Math.round);
  cleanup();
  return { at, size };
}

/** A grid lanes subgrid of a parent's columns 2 and 3: `w` placed in its
 *  first lane, and `x` and `y` placed by it. */
const LANES_SUBGRID =
  '<div id="s" style="display:grid-lanes;grid-template-columns:subgrid;' +
  'grid-column:2/4;fit-tolerance:0">' +
  '<div id="w" style="grid-column:1;width:100px;height:10px"></div>' +
  '<div id="x" style="width:80px;height:30px"></div>' +
  '<div id="y" style="height:10px"></div></div>';

/** Where `LANES_SUBGRID`'s items go, from a parent whose first column is
 *  50px and whose gap is 10px: w sizes the parent's second column alone,
 *  and x, which could go in either lane, both; x goes in the lower lane,
 *  and y under w. */
const IN_LANES_SUBGRID = {
  s: [60, 0, 190, 30],
  w: [60, 0, 100, 10],
  x: [170, 0, 80, 30],
  y: [60, 10, 100, 10],
};

metric(
  "grid lanes subgrid a grid's columns, and their items size them",
  async () => {
    // CSS Grid 3, 3.2 and CSS Grid 2, 9: its lanes are the grid's columns
    // over its span, and their gap the grid's, its own being `normal`
    const { at, size } = await nested(
      '<div id="g" style="display:inline-grid;' +
        'grid-template-columns:50px auto auto;column-gap:10px">' +
        '<div id="a" style="height:10px"></div>' +
        LANES_SUBGRID +
        '</div>',
    );
    assert.deepStrictEqual(size, [250, 30]);
    const { a, ...rest } = at;
    assert.deepStrictEqual(a, [0, 0, 50, 10]);
    assert.deepStrictEqual(rest, IN_LANES_SUBGRID);
  },
);

metric(
  'grid lanes subgrid the lanes of grid lanes, and their items size them',
  async () => {
    const { at, size } = await nested(
      '<div id="g" style="display:inline-grid-lanes;' +
        'grid-template-columns:50px auto auto;column-gap:10px;' +
        'fit-tolerance:0">' +
        '<div id="a" style="height:10px"></div>' +
        LANES_SUBGRID +
        '<div id="b" style="height:10px"></div></div>',
    );
    assert.deepStrictEqual(size, [250, 30]);
    const { a, b, ...rest } = at;
    assert.deepStrictEqual(a, [0, 0, 50, 10]);
    assert.deepStrictEqual(rest, IN_LANES_SUBGRID);
    assert.deepStrictEqual(b, [0, 10, 50, 10], 'under a, the lowest lane');
  },
);

metric(
  "grid lanes subgrid a grid's rows where their lanes are rows",
  async () => {
    // w sizes the second row alone and x both; x goes in the lane that is
    // shorter across, and y beside w, stretched down its lane
    const { at, size } = await nested(
      '<div id="g" style="display:inline-grid;' +
        'grid-template-rows:20px auto auto;row-gap:10px">' +
        '<div id="a"></div>' +
        '<div id="s" style="display:grid-lanes;grid-template-rows:subgrid;' +
        'grid-row:2/4;fit-tolerance:0">' +
        '<div id="w" style="grid-row:1;width:10px;height:40px"></div>' +
        '<div id="x" style="width:20px;height:30px"></div>' +
        '<div id="y" style="width:10px"></div></div></div>',
    );
    assert.deepStrictEqual(size, [20, 110]);
    const { a, ...rest } = at;
    assert.deepStrictEqual(a, [0, 0, 20, 20]);
    assert.deepStrictEqual(rest, {
      s: [0, 30, 20, 80],
      w: [0, 30, 10, 40],
      x: [0, 80, 20, 30],
      y: [10, 30, 10, 40],
    });
  },
);

metric(
  'grid lanes that run right to left lay their lanes out from the right',
  async () => {
    // the first lane at the right edge, and row lanes stacked from there
    const columns = await lanes(
      'display:grid-lanes;direction:rtl;width:300px;' +
        'grid-template-columns:100px 50px;column-gap:10px;fit-tolerance:0',
      item('a', 'height:10px') +
        item('b', 'height:20px') +
        item('c', 'height:5px'),
    );
    assert.deepStrictEqual(columns.items, {
      a: [200, 0, 100, 10],
      b: [140, 0, 50, 20],
      c: [200, 10, 100, 5],
    });
    const rows = await lanes(
      'display:grid-lanes;direction:rtl;width:300px;' +
        'grid-template-rows:20px 20px;row-gap:0;fit-tolerance:0',
      item('a', 'width:30px') +
        item('b', 'width:40px') +
        item('c', 'width:10px'),
    );
    assert.deepStrictEqual(rows.items, {
      a: [270, 0, 30, 20],
      b: [260, 20, 40, 20],
      c: [260, 0, 10, 20],
    });
  },
);

const LOOK = {
  color: '#000000',
  fontFamily: 'sans-serif',
  fontSize: 16,
  monoFamily: 'monospace',
  linkColor: '#0000ee',
  borderColor: '#000000',
  mutedColor: '#666666',
  background: '#ffffff',
  colorScheme: 'light' as const,
  surface: '#ffffff',
  controlPadY: 4,
  controlBorder: 1,
  controlRadius: 4,
};

/** A style with each declaration applied in turn. */
function styled(...declarations: [string, string][]): ComputedStyle {
  const initial = initialStyle(LOOK, 1);
  const style = { ...initial };
  const ctx = { em: 40, rem: 16, vw: 0, vh: 0, scale: 1, initial };
  for (const [name, value] of declarations) {
    applyDeclaration(style, initial, name, value, ctx);
  }
  return style;
}

test('flexible row lanes with no height are shared the greatest height where they would pass it, as a grid is', async () => {
  // As a grid's rows are (CSS Grid 1, 12.7.1): WPT's grid-lanes-flex-sizing-
  // rows-min-max-height-001, whose reference is the grid, came to 10 and 40
  // and a container past its `max-height`
  const { node } = await render(
    '<div id="g" style="display:grid-lanes;max-height:70px;width:50px;' +
      'grid-template-rows:minmax(10px,1fr) minmax(10px,4fr);row-gap:33px">' +
      '<div id="a"></div><div id="b"></div></div>',
  );
  const el = view(node);
  assert.deepStrictEqual(
    [boxOf(el, 'a').height, boxOf(el, 'b').height, boxOf(el, 'g').height],
    [10, 27, 70],
  );
});

test('display takes grid-lanes, and a grid lanes container is a grid', () => {
  for (const [value, display] of [
    ['grid-lanes', 'flex'],
    ['inline-grid-lanes', 'inline-flex'],
    ['inline grid-lanes', 'inline-flex'],
    ['block grid-lanes', 'flex'],
  ] as const) {
    const style = styled(['display', value]);
    assert.strictEqual(style.display, display, value);
    assert.ok(style.grid && style.gridLanes, value);
  }
  const grid = styled(['display', 'grid']);
  assert.ok(grid.grid && !grid.gridLanes);
});

test('grid-lanes-direction, grid-lanes-pack and fit-tolerance parse as WPT has them', () => {
  // css/css-grid/grid-lanes/tentative/parsing
  const direction = (value: string) =>
    styled(['grid-lanes-direction', value]).gridLanesDirection;
  assert.strictEqual(direction('row'), 'row');
  assert.strictEqual(
    direction('column track-reverse fill-reverse'),
    'column fill-reverse track-reverse',
  );
  for (const bad of [
    'auto',
    'normal track-reverse',
    'row-reverse',
    'row fill-reverse fill-reverse',
    'track-reverse row',
  ]) {
    assert.strictEqual(direction(bad), 'normal', bad);
  }
  assert.strictEqual(
    styled(['grid-lanes-pack', 'dense']).gridLanesPack,
    'dense',
  );
  assert.strictEqual(
    styled(['grid-lanes-pack', 'normal dense']).gridLanesPack,
    'normal',
  );
  const tolerance = (value: string) =>
    styled(['fit-tolerance', value]).fitTolerance;
  assert.strictEqual(tolerance('infinite'), 'infinite');
  assert.strictEqual(tolerance('10px'), 10);
  assert.deepStrictEqual(tolerance('20%'), { pct: 20 });
  // a calculation below nought is nought, and a length written below it is
  // refused
  assert.strictEqual(tolerance('calc(-0.5em + 10px)'), 0);
  assert.strictEqual(tolerance('calc(0.5em + 10px)'), 30);
  for (const bad of ['-1px', '-10%', '10', 'auto', '10px 20px', '1fr']) {
    assert.strictEqual(tolerance(bad), 'normal', bad);
  }
});

test('the grid-lanes shorthand sets the lanes axis template and the direction', () => {
  const lanes = (value: string) => {
    const style = styled(['grid-lanes', value]);
    return {
      columns: style.gridColumns?.tracks.length ?? null,
      rows: style.gridRows?.tracks.length ?? null,
      areas: style.gridAreas
        ? [style.gridAreas.rows, style.gridAreas.columns]
        : null,
      direction: style.gridLanesDirection,
    };
  };
  assert.deepStrictEqual(lanes('100px 200px'), {
    columns: 2,
    rows: null,
    areas: null,
    direction: 'column',
  });
  assert.deepStrictEqual(lanes('"b b a" 1fr 2fr 3fr row'), {
    columns: null,
    rows: 3,
    areas: [3, 1],
    direction: 'row',
  });
  assert.deepStrictEqual(lanes('row fill-reverse 20% 40% "b a"'), {
    columns: null,
    rows: 2,
    areas: [2, 1],
    direction: 'row fill-reverse',
  });
  assert.deepStrictEqual(lanes('none'), {
    columns: null,
    rows: null,
    areas: null,
    direction: 'column',
  });
  for (const bad of [
    'row normal "a a" 1fr',
    '10px 20px "a a" "b b" row',
    '"a" "b" track-reverse fill-reverse row',
    '[one] 10px [two] [three]',
    '100px 100px column-reverse',
  ]) {
    assert.strictEqual(
      styled(['grid-lanes-direction', 'row'], ['grid-lanes', bad])
        .gridLanesDirection,
      'row',
      bad,
    );
  }
});

test('an auto repetition takes tracks its content sizes, and fixed ones beside it', () => {
  // CSS Grid 3, 3.1.1 relaxes the repetition; CSS Grid 2, 7.2's
  // `<auto-track-list>` still holds the tracks around it to fixed sizes
  const columns = (value: string) =>
    styled(['grid-template-columns', value]).gridColumns;
  assert.ok(columns('repeat(auto-fill, auto)')?.repeat, 'intrinsic repetition');
  assert.ok(columns('100px repeat(auto-fill, auto) minmax(20px, 1fr)')?.repeat);
  assert.strictEqual(
    columns('max-content repeat(auto-fill, max-content) max-content'),
    null,
    'an intrinsic track beside it',
  );
  assert.strictEqual(columns('1fr repeat(auto-fill, 100px)'), null, 'an fr');
});

test("a grid lanes container's rules: broken around a spanner across its lanes, and one in each stacking gap down a lane", async () => {
  // three lanes of 86px, 10px apart: the first spanner takes lanes 1 and
  // 2 at 0 to 56, the second lanes 2 and 3 at 100 to 156, below the 90px
  // item in lane 3
  const source =
    '<div style="display:grid-lanes;grid-template-columns:repeat(3,86px);' +
    'gap:10px;width:max-content;column-rule:4px solid #ff0000;' +
    'row-rule:2px solid #0000ff">' +
    '<div style="grid-column:1/span 2;height:56px"></div>' +
    '<div style="height:90px"></div>' +
    '<div style="grid-column:2/span 2;height:56px"></div>' +
    '<div style="height:60px"></div>' +
    '<div style="height:48px"></div><div style="height:48px"></div>' +
    '<div style="height:48px"></div></div>';
  // a grid-axis rule stops a stacking gap before a spanner and starts one
  // after it
  assert.deepStrictEqual(await rulesIn(source, '#ff0000'), [
    [89, 66, 4, 148],
    [185, 0, 4, 90],
    [185, 166, 4, 48],
  ]);
  // a stacking-axis rule is in each lane's own gaps, across the lane: one
  // in every lane a spanner spans, where any of them has an item before it
  const rows = await rulesIn(source, '#0000ff');
  assert.ok(rows.length >= 5, `rules down the lanes: ${rows.length}`);
  assert.ok(
    rows.every(([, , w, h]) => w === 86 && h === 2),
    'each across one lane',
  );
  // the second spanner is at 100 in lanes 2 and 3, and the rule before it
  // in lane 2 is in the gap just before it, 90 to 100: not in the one after
  // the first spanner, 56 to 66, which the space it is aligned in follows
  assert.ok(
    rows.some(([x, y]) => x === 96 && y === 94),
    'in the gap before the second spanner in lane 2',
  );
  assert.ok(
    !rows.some(([x, y]) => x === 96 && y === 60),
    'none in the gap after the first spanner there',
  );
});

test('the last item of a row lane stretched along it is as tall as its lane', async () => {
  // Rows 80px tall: `b` is the last item in its lane, `justify-items:
  // stretch` makes it as wide as the hole after it, and laid out again at
  // that width it stays stretched across the lane (WPT's grid-lanes
  // row-justify-items-001).
  const { items } = await lanes(
    'display:grid-lanes;grid-template-rows:80px;gap:5px;width:200px;' +
      'justify-items:stretch',
    item('a', 'width:70px') + item('b', ''),
  );
  assert.deepStrictEqual(items.b, [75, 0, 125, 80]);
});

test('a row lane its items size is as tall as an orthogonal item is long, at its narrowest and at its widest', async () => {
  // CSS Grid 1, 6.6 and CSS Writing Modes 4, 7.3: what an item whose lines
  // run down the rows gives a row is its inline size, its narrowest and
  // its widest, as a grid's rows take it. A lane took its height as it was
  // first laid out, all on one line, for both, so a lane that had no room
  // for that line was as tall as it all the same and ran past its
  // container (row-explicit-placement-006.tentative.html). Two 10 by 30
  // boxes down a vertical line are 30 long at the narrowest and 60 at the
  // widest
  const piece =
    '<span style="display:inline-block;width:10px;height:30px"></span>';
  const vertical = (id: string, style: string) =>
    `<div id="${id}" style="writing-mode:vertical-rl;font-size:0;` +
    `line-height:0;${style}">${piece} ${piece}</div>`;
  const items =
    vertical('a', 'grid-row:1') + item('c', 'grid-row:2;width:7px;height:20px');
  // no room for more than the narrowest: the lane is that tall, and the
  // item wraps to it
  const tight = await lanes(
    'display:grid-lanes;grid-template-rows:auto auto;height:50px;width:300px',
    items,
  );
  assert.deepStrictEqual(tight.items, {
    a: [0, 0, 20, 30],
    c: [0, 30, 7, 20],
  });
  // and room for the widest: one line, the rest shared between the lanes
  const loose = await lanes(
    'display:grid-lanes;grid-template-rows:auto auto;height:100px;width:300px',
    items,
  );
  assert.deepStrictEqual(loose.items, {
    a: [0, 0, 10, 70],
    c: [0, 70, 7, 20],
  });
});

test('an orthogonal item of a row lane wraps to its lane and is as wide along it as that makes it', async () => {
  // CSS Writing Modes 4, 7.3: an orthogonal flow's root is laid out across
  // the height it is given, and is as wide as its lines come to. A row
  // lane's items were laid out across the container alone before they were
  // placed, at no height, so a vertical item was on one line however short
  // its lane, as narrow as one line and running past the lane
  // (row-explicit-placement-008.html, row-negative-margin-003.html). Two
  // 10 by 30 boxes down a vertical line are 60 tall: one line in a 100px
  // lane, two in a 40px one
  const piece =
    '<span style="display:inline-block;width:10px;height:30px"></span>';
  const vertical = (id: string, style: string) =>
    `<div id="${id}" style="writing-mode:vertical-rl;font-size:0;` +
    `line-height:0;${style}">${piece} ${piece}</div>`;
  const items =
    vertical('a', 'grid-row:1') +
    vertical('b', 'grid-row:2') +
    item('c', 'grid-row:1;width:7px') +
    vertical('d', 'grid-row:1;align-self:start') +
    vertical('e', 'grid-row:1;height:35px');
  const laid = await lanes(
    'display:grid-lanes;grid-template-rows:40px 100px;width:300px',
    items,
  );
  assert.deepStrictEqual(laid.items, {
    // two lines in the short lane, and what follows it after both
    a: [0, 0, 20, 40],
    // one in the tall one
    b: [0, 40, 10, 100],
    c: [20, 0, 7, 40],
    // aligned and not stretched, it still has no more room than its lane
    d: [27, 0, 20, 40],
    // and a height of its own is the one it wraps to
    e: [47, 0, 20, 35],
  });
  // the container's own width is from its items at their widest, each on
  // its one line, so one that wraps in a short lane runs past it
  // (grid-lanes-intrinsic-sizing-rows-003-mix2.html)
  const shrunk = await lanes(
    'display:inline grid-lanes;grid-template-rows:40px 100px',
    vertical('a', 'grid-row:1') + item('c', 'grid-row:1;width:7px'),
  );
  assert.deepStrictEqual(shrunk.size, [17, 140]);
  assert.deepStrictEqual(shrunk.items, {
    a: [0, 0, 20, 40],
    c: [20, 0, 7, 40],
  });
});

test("a subgrid's item is measured for the column lanes at the height its subgrid's own rows give it", async () => {
  // CSS Grid 1, 12.1, steps 3 and 4, as a grid's columns are: a vertical
  // item's width is what its lines come to in the height of its row, which
  // only the subgrid's layout says. Measured at no height, its four 10 by
  // 20 pieces were one line, and the lane as narrow as one piece, the item
  // running out of it (column-subgrid-with-row-standalone-axis-size-006
  // and -007): in a 25px row each piece is a line of its own
  const piece =
    '<span style="display:inline-block;width:10px;height:20px"></span>';
  const vertical =
    '<div id="v" style="writing-mode:vertical-lr;font-size:0;line-height:0">' +
    `${piece} ${piece} ${piece} ${piece}</div>`;
  const subgrid = 'display:grid;grid-template-columns:subgrid';
  for (const inner of [
    `<div id="s" style="${subgrid};height:100px;grid-template-rows:repeat(4,1fr)">${vertical}</div>`,
    // and a subgrid of a subgrid, whose rows are its own
    `<div id="s" style="${subgrid};grid-template-rows:100px">` +
      `<div style="${subgrid};grid-template-rows:repeat(4,1fr)">${vertical}</div></div>`,
  ]) {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        `<div id="g" style="display:grid-lanes;width:min-content">${inner}</div>`,
      400,
    );
    const at = (id: string) => {
      const b = boxOf(view(node), id);
      return [b.width, b.height].map(Math.round);
    };
    assert.deepStrictEqual(at('g'), [40, 100]);
    assert.deepStrictEqual(at('s'), [40, 100]);
    assert.deepStrictEqual(at('v'), [40, 25]);
  }
});

test("a grid lanes subgrid's item is cut at the subgrid's first and last lines", async () => {
  // CSS Grid 2, 9 (WPT's grid-lanes-subgrid-004a): an item past the last
  // line was pulled back whole, into a track its lines do not name
  const item = (row: string, id: string) =>
    '<div style="display:grid-lanes;grid-template-rows:subgrid;' +
    `grid-row:2/span 2"><i id="${id}" style="display:block;width:9px;` +
    `grid-row:${row}"></i></div>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:grid-lanes;gap:4px;' +
      'grid-template-rows:40px 60px 100px 40px">' +
      `${item('2/5', 'a')}${item('-4/2', 'b')}${item('3', 'c')}` +
      `${item('span 4', 'd')}</div>`,
  );
  const el = view(node);
  assert.deepStrictEqual(
    ['a', 'b', 'c', 'd'].map((id) => {
      const box = boxOf(el, id);
      return [box.y, box.height];
    }),
    [
      [108, 100],
      [44, 60],
      [108, 100],
      [44, 164],
    ],
  );
});

test("a grid lanes container's last baseline is the lowest of its lanes', each its last item's with a line", async () => {
  // WPT's column-grid-lanes-container-baseline-003a and -005a, whose
  // references are multicol containers
  const at = async (items: string): Promise<number> => {
    const { node } = await render(
      '<style>body{margin:0}.l{line-height:0}.l::before{content:"";' +
        'display:inline-block;height:16px}</style>' +
        '<div style="display:flex;align-items:last baseline">' +
        '<div id="r" class="l" style="width:50px"></div><div style="display:' +
        'grid-lanes;grid-template-columns:50px 50px;align-self:last baseline">' +
        `${items}</div></div>`,
    );
    const { y, height } = boxOf(view(node), 'r');
    cleanup();
    return y + height;
  };
  const text = (height: number) =>
    `<div class="l" style="height:${height}px"></div>`;
  const none = '<div style="height:40px"></div>';
  // the first lane's last line is lower than the second's
  assert.strictEqual(await at(text(40) + text(20) + text(20) + text(60)), 56);
  // an item that is not its lane's last counts for nothing, and with no
  // line in any lane's last, the lowest edge of theirs is the baseline
  // (-003b and -009)
  assert.strictEqual(await at(text(30) + text(20) + none + text(20)), 36);
  assert.strictEqual(await at(text(30) + text(20) + none + none), 70);
});

test('items aligned by a baseline across a row lane meet, and the lane is as tall as that takes', async () => {
  // WPT's grid-lanes-baseline-alignment-affects-intrinsic-size-002 and
  // row-grid-lanes-item-baseline-004
  const { node } = await render(
    '<style>body{margin:0}#g,#h{display:grid-lanes;line-height:0;' +
      'grid-template-rows:auto;width:200px;align-items:baseline}' +
      '#h{grid-template-rows:60px;align-items:last baseline}' +
      '#g>div,#h>div{width:50px}' +
      '#g>div::before,#h>div::before{content:"";display:inline-block;height:20px}' +
      '</style><div id="g"><div id="a" style="padding-top:20px"></div>' +
      '<div id="b" style="padding-bottom:30px"></div></div>' +
      '<div id="h"><div id="c" style="padding-bottom:30px"></div>' +
      '<div id="d" style="padding-top:30px"></div></div>',
  );
  const el = view(node);
  const y = (id: string) => boxOf(el, id).y - boxOf(el, 'g').y;
  assert.deepStrictEqual([y('a'), y('b')], [0, 20]);
  // 20 down, and 50 tall
  assert.strictEqual(boxOf(el, 'g').height, 70);
  // the second would go 20 above its lane, whose start it stops at
  assert.deepStrictEqual([y('c') - 70, y('d') - 70], [10, 0]);
});

test('items aligned by a baseline across a column lane size it', async () => {
  // WPT's grid-lanes-baseline-alignment-affects-intrinsic-size-003
  const { node } = await render(
    '<style>body{margin:0}#g{display:inline grid-lanes;line-height:0;' +
      'grid-template-columns:auto;justify-items:baseline}' +
      '#g>div{writing-mode:vertical-lr;height:30px}' +
      '#g>div::before{content:"";display:inline-block;width:20px}</style>' +
      '<div id="g"><div id="a" style="padding-left:20px"></div>' +
      '<div id="b" style="padding-right:30px"></div></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'b').x - boxOf(el, 'a').x, 20);
  assert.strictEqual(boxOf(el, 'g').width, 70);
});

test('reversed lanes scroll from where they are filled, and a clipped axis stays there', async () => {
  // WPT's grid-lanes-overflow-reverse-001 and -005
  const { node } = await render(
    '<style>body{margin:0}.g{display:grid-lanes;fit-tolerance:0;width:100px;' +
      'height:100px;grid-template-columns:60px 60px;overflow:auto;' +
      'grid-lanes-direction:column fill-reverse track-reverse}' +
      '.g>div{height:70px}</style>' +
      ['g', 'h']
        .map(
          (id) =>
            `<div id="${id}" class="g"${id === 'h' ? ' style="overflow:clip auto"' : ''}>` +
            `<div id="${id}1"></div><div id="${id}2"></div>` +
            `<div id="${id}3"></div></div>`,
        )
        .join(''),
  );
  const el = view(node);
  for (const id of ['g', 'h']) {
    const { x, y } = boxOf(el, id);
    const at = (n: number) => {
      const b = boxOf(el, `${id}${n}`);
      return [b.x - x, b.y - y];
    };
    assert.deepStrictEqual(
      [at(1), at(2), at(3)],
      [
        [40, 30],
        [-20, 30],
        [40, -40],
      ],
      id,
    );
  }
});

test('what overflows safely in lanes filled from their far edge goes past the near one', async () => {
  // WPT's column-fill-reverse-align-content-safe-001
  const { items } = await lanes(
    'display:grid-lanes;grid-lanes-direction:column fill-reverse;' +
      'grid-template-columns:80px;gap:4px;height:60px;align-content:safe center',
    item('a', 'height:40px') + item('b', 'height:40px'),
  );
  assert.deepStrictEqual([items.a[1], items.b[1]], [20, -24]);
});

test('a dense item over two lanes takes a hole in one beside the open end of the other', async () => {
  // WPT's column-reverse-dense-packing-multi-span-006
  const { items } = await lanes(
    'display:grid-lanes;grid-lanes-pack:dense;fit-tolerance:0;' +
      'grid-template-columns:repeat(3,50px)',
    item('a', 'height:40px;grid-column:1') +
      item('b', 'height:20px;grid-column:1/span 2') +
      item('c', 'height:15px;grid-column:span 2') +
      item('d', 'height:15px;grid-column:span 2'),
  );
  assert.deepStrictEqual(items.c, [50, 0, 100, 15]);
  assert.deepStrictEqual(items.d, [50, 15, 100, 15]);
});

test("a grid lanes container that columns break has each piece's rules from the items in it", async () => {
  // WPT's css-gaps/grid-lanes/fragmentation
  const broken = (lanes: string, items: string) =>
    '<div style="columns:2;column-fill:auto;column-gap:20px;width:300px;' +
    `height:100px"><div style="display:grid-lanes;${lanes};gap:20px;` +
    'fit-tolerance:0;column-rule:4px solid #0000ff;' +
    `row-rule:4px solid #ff0000">${items}</div></div>`;
  const down = broken(
    'grid-template-columns:repeat(2,60px)',
    '<div style="height:30px"></div><div style="height:150px"></div>' +
      '<div style="height:30px"></div><div style="height:40px"></div>',
  );
  // the first lane's third item goes on in the next column, where the
  // gap it starts after was cut
  assert.deepStrictEqual(await rulesIn(down, '#ff0000'), [[0, 38, 60, 4]]);
  assert.deepStrictEqual(await rulesIn(down, '#0000ff'), [
    [68, 0, 4, 100],
    [228, 0, 4, 50],
  ]);
  // rows across the page: no rule in the gap the break falls in, and each
  // as long as one column's lanes
  const across = broken(
    'grid-template-rows:30px 30px 40px',
    ['1', '2', '3']
      .map((r) => `<div style="grid-row:${r};width:100px"></div>`)
      .join(''),
  );
  assert.deepStrictEqual(await rulesIn(across, '#ff0000'), [[0, 38, 140, 4]]);
});

test('an item as tall as its row lane is as wide as its ratio makes that, which places what is after it', async () => {
  // a percentage height was none, and an image its natural size (WPT's
  // row-auto-repeat-025)
  const { items } = await lanes(
    'display:grid-lanes;grid-template-rows:100px 100px;gap:10px;' +
      'fit-tolerance:0;width:300px;height:210px',
    item('a', 'height:100%;aspect-ratio:1/2') +
      '<canvas id="b" width="80" height="40" style="height:100%"></canvas>' +
      item('c', 'width:20px;height:10px'),
  );
  assert.deepStrictEqual(items, {
    a: [0, 0, 50, 100],
    b: [0, 110, 200, 100],
    c: [60, 0, 20, 10],
  });
});

test("dense packing takes a hole as high as the item's own place, in an earlier lane", async () => {
  // css-gaps/grid-lanes/column-gap-decorations-007
  const item = (h: number, more = '') =>
    `<div style="height:${h}px;${more}"></div>`;
  assert.deepStrictEqual(
    await rulesIn(
      '<div style="display:grid-lanes;grid-template-columns:repeat(3,80px);' +
        'grid-lanes-pack:dense;gap:10px;width:max-content;row-rule:4px solid #ff0000">' +
        `${item(110)}${item(40)}${item(40)}${item(40, 'grid-column:1/span 2')}` +
        `${item(60)}${item(40)}${item(40)}</div>`,
      '#ff0000',
    ),
    [
      [0, 113, 80, 4],
      [90, 43, 80, 4],
      [90, 113, 80, 4],
      [180, 43, 80, 4],
      [180, 93, 80, 4],
    ],
  );
});

test('a rule between two lanes is drawn beside the lanes an item stands in, and its ends join the rules that cross there', async () => {
  const lanes = (style: string, items: string) =>
    `<div style="display:grid-lanes;gap:20px;width:max-content;${style}">${items}</div>`;
  // css-gaps/grid-lanes/column-gap-decorations-rule-visibility-items-between-003
  assert.deepStrictEqual(
    await rulesIn(
      lanes(
        'grid-template-columns:repeat(4,60px);column-rule:4px solid #0000ff;' +
          'column-rule-visibility-items:between',
        '<div style="height:60px;grid-column:1"></div>' +
          '<div style="height:60px;grid-column:2/span 2;justify-self:start;width:60px"></div>' +
          '<div style="height:60px;grid-column:4"></div>',
      ),
      '#0000ff',
    ),
    [[68, 0, 4, 60]],
  );
  // column-gap-decorations-inset-overlap-join-multi-width: past the wider of
  // the two rules that meet it
  const two = '<div style="grid-column:2;height:20px"></div>';
  assert.deepStrictEqual(
    await rulesIn(
      lanes(
        'grid-template-columns:repeat(2,80px);column-rule:8px solid #0000ff;' +
          'row-rule-style:solid;row-rule-width:4px,12px;' +
          'column-rule-inset-junction-end:overlap-join',
        `<div style="grid-column:1;height:60px"></div>${two}${two}` +
          '<div style="grid-column:1/-1;height:60px"></div>',
      ),
      '#0000ff',
    ),
    [[86, 0, 8, 76]],
  );
  // row-gap-decorations-inset-overlap-join-track-reverse.tentative: the
  // lanes' rules are counted from the last
  const of = (lane: number, h: number) =>
    `<div style="grid-column:${lane};height:${h}px"></div>`;
  assert.deepStrictEqual(
    await rulesIn(
      lanes(
        'grid-template-columns:repeat(3,80px);grid-lanes-direction:column track-reverse;' +
          'column-rule:solid #0000ff;column-rule-width:4px,16px;' +
          'row-rule:8px solid #ff0000;row-rule-inset-junction:overlap-join',
        of(1, 100) + of(2, 40) + of(2, 40) + of(3, 100),
      ),
      '#ff0000',
    ),
    [[82, 46, 110, 8]],
  );
});

test('a percentage `fit-tolerance` is of the height row lanes come to, within their limits or from their ratio', async () => {
  // WPT's css-grid/grid-lanes/item-placement/fit-tolerance/
  // fit-tolerance-percentage-row-002 and -intrinsic-row-002: the third item
  // goes in the first lane where the 16px it is longer by is no more than a
  // tenth of the height
  const { node } = await render(
    '<style>body{margin:0}.l{display:grid-lanes;fit-tolerance:10%;' +
      'grid-template-rows:repeat(2,100px)}.l>*{width:10px}' +
      '.l>:first-child{width:26px}</style>' +
      [
        '',
        'max-height:100px',
        'min-height:300px',
        'width:200px;aspect-ratio:2/1',
      ]
        .map(
          (style, i) =>
            `<div class="l" style="${style}"><div></div><div></div>` +
            `<div id="c${i}"></div></div>`,
        )
        .join(''),
  );
  const el = view(node);
  const at = [0, 1, 2, 3].map((i) => boxOf(el, `c${i}`).x);
  assert.deepStrictEqual(at, [26, 10, 26, 26]);
});

test('a grid lanes subgrid sizes its grid by the height its rows give it, and runs up it where its own columns do', async () => {
  // WPT's css-grid/grid-lanes/subgrid/grid-lanes-subgridded-to-grid/column/
  // grid-lanes-subgrid-004, and alignment/alignment-left-right-writing-modes
  const turned =
    'writing-mode:vertical-rl;grid-template-columns:none;grid-template-rows:subgrid;';
  const { node } = await render(
    '<!DOCTYPE html><style>body{margin:0}' +
      '.g{display:inline-grid;grid-template-columns:max-content;height:100px}' +
      '.l{display:grid-lanes;grid-template-columns:subgrid;grid-area:1/1}' +
      '.i{height:100%;aspect-ratio:1;min-width:0}</style>' +
      `<div class="g"><div class="l" id="a"><div class="i"></div></div></div>` +
      `<div class="g"><div class="l" id="b" style="${turned}"><div class="i"></div></div></div>` +
      '<div style="display:grid;grid-template:24px 72px/24px 72px;width:96px;direction:rtl">' +
      `<div class="l" id="c" style="grid-area:1/1/-1/-1;writing-mode:vertical-rl">` +
      '<div id="d" style="grid-column:2;width:20px;height:20px;justify-self:left"></div></div></div>',
  );
  const el = view(node);
  assert.deepStrictEqual(
    [boxOf(el, 'a').width, boxOf(el, 'b').width],
    [100, 100],
  );
  // its second column is the grid's first row, and its left the top of it
  assert.strictEqual(boxOf(el, 'd').y - boxOf(el, 'c').y, 0);
});
