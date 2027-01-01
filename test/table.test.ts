// <Table> — the successor to react-x11's own, which may be stripped down or
// removed. The pure model is asserted in table-rows.test.ts and the height
// index in table-heights.test.ts; this file mounts the component and asserts
// the behaviour a user meets: the zero-config fill, sorting from the header,
// the selection grammar in both modes, virtualization in both height models,
// and the seams.
import { test, afterEach } from 'node:test';
import assert from 'node:assert';
import React from 'react';
import type { ReactNode } from 'react';

import {
  renderX11,
  cleanup,
  screen,
  userEvent,
  fireEvent,
  act,
} from 'react-x11/test';
import {
  keysymOf,
  XK_DOWN,
  XK_RETURN,
  XK_RIGHT,
  XK_UP,
} from 'react-x11/keysyms';
import type { Node as RetainedNode } from 'react-x11/node';
import type { DrawnNode, KeyboardEvent, ScrollableNode } from 'react-x11';

import { Table } from '../src/index.js';
import { orderRows, resolveGetId } from '../src/table/rows.js';
import { windowClock } from '../src/internal/window.js';
import { holdClock } from './held-clock.js';
import type {
  TableColumn,
  TableHandle,
  TableProps,
  TableRowId,
  TableRowState,
  TableSelectChange,
  TableSort,
} from '../src/index.js';

const h = React.createElement;

afterEach(cleanup);

/** The queries hand back the retained node; their public type describes the
 *  narrower ref-facing view. Same widening as `tree.test.ts`. */
function retained(node: unknown): RetainedNode {
  return node as RetainedNode;
}

function scrolling(node: unknown): ScrollableNode {
  return node as ScrollableNode;
}

function tableRoot(): RetainedNode {
  return retained(screen.all((n) => retained(n).props.role === 'table')[0]);
}

/** The scrolling body pane — the root's second child, after the header
 *  clip. */
function bodyPane(): ScrollableNode {
  return scrolling(tableRoot().children[1]);
}

function rowNodes(): DrawnNode[] {
  return screen.all((n) => retained(n).props.role === 'row');
}

function headerNodes(): DrawnNode[] {
  return screen.all((n) => retained(n).props.role === 'columnheader');
}

/** The first `<text>` under a node. */
function textIn(node: unknown): string {
  const stack = [...retained(node).children];
  while (stack.length) {
    const child = stack.shift() as RetainedNode;
    if (child.kind === 'text') return String(child.props.children ?? '');
    stack.push(...child.children);
  }
  return '';
}

/** The rows on screen, read by their first cell's text. */
function firstCells(): string[] {
  return rowNodes().map((n) => textIn(n));
}

function rowFor(text: string): DrawnNode {
  const node = rowNodes().find((n) => textIn(n) === text);
  assert.ok(node, `no row starting with ${JSON.stringify(text)}`);
  return node;
}

function headerFor(text: string): DrawnNode {
  const node = headerNodes().find((n) => textIn(n) === text);
  assert.ok(node, `no header labelled ${JSON.stringify(text)}`);
  return node;
}

function selectedRows(): string[] {
  return rowNodes()
    .filter((n) => retained(n).props['aria-selected'] === true)
    .map((n) => textIn(n));
}

/** Layout runs on the frame flush and the measure pass a tick after it, so a
 *  render is two turns short of settled. */
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await new Promise((res) => setTimeout(res, 20));
    await act();
  }
}

/** Sit still long enough for the idle band to notice and grow — its clock
 *  starts ~120ms after the last scroll and steps every ~40ms. */
async function idle(ms: number): Promise<void> {
  for (let waited = 0; waited < ms; waited += 40) {
    await new Promise((res) => setTimeout(res, 40));
    await act();
  }
}

/** Mount without React's report of an escaping error on stderr. */
async function rejectsQuietly(
  fn: () => Promise<unknown>,
  expected: RegExp,
): Promise<void> {
  const origError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(fn, expected);
  } finally {
    console.error = origError;
  }
}

interface File {
  id: number;
  name: string;
  bytes: number;
}

const FILES: File[] = [
  { id: 1, name: 'banana', bytes: 300 },
  { id: 2, name: 'apple', bytes: 1000 },
  { id: 3, name: 'cherry', bytes: 20 },
];

const COLUMNS: TableColumn<File>[] = [
  { id: 'name', label: 'Name' },
  { id: 'bytes', label: 'Size', value: (f) => f.bytes },
];

function mount(
  props: Record<string, unknown> = {},
  width = 400,
  height = 200,
  scale?: number,
): Promise<unknown> {
  // The cast, deliberately: several tests hand the union deliberately wrong
  // shapes to meet the remedial TypeErrors, which the compiler would
  // (rightly) refuse. test/types/table.tsx is where the union is asserted.
  return renderX11(
    h(
      'box',
      { style: { width, height, minHeight: 0 } },
      h(Table<File>, {
        columns: COLUMNS,
        rows: FILES,
        ...props,
      } as TableProps<File>),
    ),
    {
      // the harness window is 640×480 by default; a pane taller than that
      // needs the window grown with it
      ...(height > 440 ? { width: width + 40, height: height + 60 } : {}),
      ...(scale !== undefined ? { scale } : {}),
    },
  );
}

// --- rendering -------------------------------------------------------------

test('columns and rows are the whole basic setup', async () => {
  await mount();
  await settle();
  assert.deepStrictEqual(
    headerNodes().map((n) => textIn(n)),
    ['Name', 'Size'],
  );
  assert.deepStrictEqual(firstCells(), ['banana', 'apple', 'cherry']);
  // value() feeds the default cell text
  const cells = retained(rowFor('banana')).children.map((c) => textIn(c));
  assert.deepStrictEqual(cells, ['banana', '300']);
});

/** The width of every cell in a row, summed — the grid the row lays out on. */
function gridWidth(label: string): number {
  return retained(rowFor(label))
    .children.filter((c) => (c as RetainedNode).props.role === 'cell')
    .reduce((sum, c) => sum + (c as RetainedNode).abs.width, 0);
}

test('unsized columns stretch: the row fills the box it was given', async () => {
  // Less the grid's inset at each edge — the four pixels that make the
  // selection a pill rather than a band. Flex columns give them up rather
  // than pushing the last of the table under a scrollbar.
  await mount({}, 400);
  await settle();
  assert.strictEqual(gridWidth('banana'), 400 - 4 * 2);

  // and `rowInset={0}` is the old full-bleed grid, to the pixel
  await cleanup();
  await mount({ rowInset: 0 }, 400);
  await settle();
  assert.strictEqual(gridWidth('banana'), 400);
});

test('the app’s own row shape reads through getId and value', async () => {
  interface Track {
    key: string;
    title: string;
  }
  const rows: Track[] = [
    { key: 'a', title: 'one' },
    { key: 'b', title: 'two' },
  ];
  const picked: TableRowId[] = [];
  await renderX11(
    h(
      'box',
      { style: { width: 300, height: 120, minHeight: 0 } },
      h(Table<Track>, {
        columns: [{ id: 'title' }],
        rows,
        getId: (t) => t.key,
        onSelect: (id) => {
          picked.push(id);
        },
      }),
    ),
  );
  await settle();
  await userEvent.click(rowFor('two'));
  assert.deepStrictEqual(picked, ['b']);
});

test('a row that resolves no id throws the remedial TypeError', async () => {
  await rejectsQuietly(
    () =>
      renderX11(
        h(Table, {
          columns: [{ id: 'name' }],
          rows: [{ name: 'x' }],
        }),
      ),
    /has no id|getId/,
  );
});

// --- sorting ---------------------------------------------------------------

test('the header sorts: asc, then desc, and reports either way', async () => {
  const seen: Array<string> = [];
  await mount({
    onSortChange: (s: TableSort | null) => {
      seen.push(s ? `${s.column}:${s.direction}` : 'null');
    },
  });
  await settle();
  await userEvent.click(headerFor('Size'));
  assert.deepStrictEqual(firstCells(), ['cherry', 'banana', 'apple']);
  await userEvent.click(headerFor('Size'));
  assert.deepStrictEqual(firstCells(), ['apple', 'banana', 'cherry']);
  assert.deepStrictEqual(seen, ['bytes:asc', 'bytes:desc']);
});

test('sortable: false leaves a header inert', async () => {
  await mount({
    columns: [{ id: 'name', label: 'Name', sortable: false }, { id: 'bytes' }],
  });
  await settle();
  await userEvent.click(headerFor('Name'));
  assert.deepStrictEqual(firstCells(), ['banana', 'apple', 'cherry']);
});

test('the controlled descriptor still orders rows unless presorted', async () => {
  await mount({ sort: { column: 'name', direction: 'asc' } });
  await settle();
  assert.deepStrictEqual(firstCells(), ['apple', 'banana', 'cherry']);
  await cleanup();
  await mount({ sort: { column: 'name', direction: 'asc' }, presorted: true });
  await settle();
  assert.deepStrictEqual(firstCells(), ['banana', 'apple', 'cherry']);
});

test('the default sort reads a row once, and orders as localeCompare did', () => {
  // a 100,000-row sort asked the column for about 17 values a row, and made
  // a collator for every string comparison
  const values: unknown[] = [
    'b',
    'B',
    'a',
    'á',
    'Z',
    10,
    2,
    null,
    undefined,
    'a',
    '10',
    '',
  ];
  const rows = values.map((v, i) => ({ id: i, v }));
  let reads = 0;
  const column = {
    id: 'v',
    value: (row: { v: unknown }) => {
      reads++;
      return row.v;
    },
  };
  const was = (a: unknown, b: unknown): number =>
    typeof a === 'number' && typeof b === 'number'
      ? a - b
      : String(a ?? '').localeCompare(String(b ?? ''));
  for (const direction of ['asc', 'desc'] as const) {
    reads = 0;
    const ordered = orderRows(
      rows,
      [column],
      resolveGetId(undefined),
      { column: 'v', direction },
      false,
    );
    assert.strictEqual(reads, rows.length, 'one read a row');
    const sign = direction === 'desc' ? -1 : 1;
    const expected = rows
      .map((row, index) => ({ row, index }))
      .sort((a, b) => sign * was(a.row.v, b.row.v) || a.index - b.index)
      .map((e) => e.row.id);
    assert.deepStrictEqual(
      ordered.map((r) => r.id),
      expected,
      direction,
    );
  }
});

test('the rows are ordered when what orders them changes, and nothing else', async () => {
  // A new array of rows is read once a row, for its id, and drawn a
  // screenful at a time: no entry is made for a row nobody draws, which at
  // a million rows was most of a 60-80 ms render. And a re-render that
  // hands over the same rows with its columns and its sort written inline —
  // new objects every time — orders nothing: keyed on the objects, every
  // render ordered every row again, `presorted` or not.
  let reads = 0;
  const getId = (f: File): number => {
    reads += 1;
    return f.id;
  };
  const rows = many(5000);
  const table = React.createRef<TableHandle<File>>();
  const hooks: { set?: (next: File[]) => void; bump?: () => void } = {};
  function Inline(): ReturnType<typeof h> {
    const [list, setList] = React.useState(rows);
    const [, setTick] = React.useState(0);
    hooks.set = setList;
    hooks.bump = () => setTick((n) => n + 1);
    return h(
      'box',
      { style: { width: 400, height: 220, minHeight: 0 } },
      h(Table<File>, {
        ref: table,
        rows: list,
        columns: [
          { id: 'name', label: 'Name' },
          { id: 'bytes', label: 'Size' },
        ],
        sort: { column: 'bytes', direction: 'desc' },
        presorted: true,
        getId,
        rowHeight: 24,
      }),
    );
  }
  await renderX11(h(Inline));
  await settle();
  assert.ok(reads >= rows.length, `the mount read ${reads} ids`);

  const mounted = reads;
  await act(() => hooks.bump?.());
  await settle();
  assert.strictEqual(reads, mounted, 'a re-render ordered the rows again');

  // the same rows in a new array: read again, and drawn as they were
  await act(() => hooks.set?.([...rows]));
  await settle();
  assert.ok(
    reads > mounted && reads - mounted <= 2 * rows.length,
    `a new array read ${reads - mounted} ids`,
  );
  assert.deepStrictEqual(firstCells().slice(0, 3), ['row 0', 'row 1', 'row 2']);
  const all = table.current?.rows() ?? [];
  assert.strictEqual(all.length, rows.length);
  assert.deepStrictEqual(all[4321], { id: 4321, row: rows[4321], index: 4321 });
});

// --- selection: single -----------------------------------------------------

test('click selects, double-click activates, and the keyboard walks', async () => {
  const selects: TableRowId[] = [];
  const opens: TableRowId[] = [];
  await mount({
    onSelect: (id: TableRowId) => {
      selects.push(id);
    },
    onActivate: (id: TableRowId) => {
      opens.push(id);
    },
  });
  await settle();
  await userEvent.click(rowFor('apple'));
  assert.deepStrictEqual(selectedRows(), ['apple']);
  await userEvent.key(XK_DOWN);
  assert.deepStrictEqual(selectedRows(), ['cherry']);
  await userEvent.key(XK_UP);
  await userEvent.key(XK_RETURN);
  await userEvent.doubleClick(rowFor('banana'));
  assert.deepStrictEqual(selects, [2, 3, 2, 1, 1]);
  // Enter opened the cursor row; the double click selected then opened
  assert.deepStrictEqual(opens, [2, 1]);
});

test('selectionMode="none" is display only', async () => {
  await mount({ selectionMode: 'none' });
  await settle();
  await userEvent.click(rowFor('apple'));
  assert.deepStrictEqual(selectedRows(), []);
  assert.strictEqual(
    retained(rowFor('apple')).props['aria-selected'],
    undefined,
  );
});

test('the two selection shapes are told apart loudly', async () => {
  await rejectsQuietly(
    () => mount({ selected: [1, 2] } as unknown as Partial<TableProps<File>>),
    /selectionMode="multiple"/,
  );
  await cleanup();
  await rejectsQuietly(
    () =>
      mount({
        selectionMode: 'multiple',
        selected: 1,
      } as unknown as Partial<TableProps<File>>),
    /array of ids/,
  );
});

// --- selection: multiple ---------------------------------------------------

test('multiple selection speaks the file-manager grammar', async () => {
  const changes: string[] = [];
  await mount({
    selectionMode: 'multiple',
    onSelectedChange: (ids: TableRowId[], change: TableSelectChange<File>) => {
      changes.push(`${change.type}:${ids.join(',')}`);
    },
  });
  await settle();

  await userEvent.click(rowFor('banana'));
  assert.deepStrictEqual(selectedRows(), ['banana']);

  // shift extends from the anchor — the last plain click
  await userEvent.click(rowFor('cherry'), { modifiers: ['Shift'] });
  assert.deepStrictEqual(selectedRows(), ['banana', 'apple', 'cherry']);

  await userEvent.click(rowFor('apple'), { modifiers: ['Control'] });
  assert.deepStrictEqual(selectedRows(), ['banana', 'cherry']);

  // …and a ctrl toggle moves the anchor with it, the file-manager way
  await userEvent.click(rowFor('cherry'), { modifiers: ['Shift'] });
  assert.deepStrictEqual(selectedRows(), ['apple', 'cherry']);

  assert.deepStrictEqual(changes, [
    'replace:1',
    'range:1,2,3',
    'toggle:1,3',
    'range:2,3',
  ]);
});

test('shift on the keyboard extends, space toggles, ctrl+a takes all', async () => {
  await mount({ selectionMode: 'multiple' });
  await settle();
  await userEvent.click(rowFor('banana'));
  await userEvent.key(XK_DOWN, { modifiers: ['Shift'] });
  assert.deepStrictEqual(selectedRows(), ['banana', 'apple']);

  // space toggles the cursor row out again
  fireEvent.char(' ');
  await act();
  assert.deepStrictEqual(selectedRows(), ['banana']);

  fireEvent.char('a', { modifiers: ['Control'] });
  await act();
  assert.deepStrictEqual(selectedRows(), ['banana', 'apple', 'cherry']);
});

test('ctrl+a takes all under a Cyrillic layout', async () => {
  const { server, app } = (await mount({ selectionMode: 'multiple' })) as {
    server: { keymap: { syms: number[][] } };
    app: { X: { keycode2keysyms: number[][] } };
  };
  await settle();
  await userEvent.click(rowFor('banana'));

  // `ru,us`: the A key types `ф`, and Latin is the second group
  const syms = [keysymOf('ф'), keysymOf('Ф'), keysymOf('a'), keysymOf('A')];
  const keycode = server.keymap.syms.findIndex((s) => s?.[0] === keysymOf('a'));
  server.keymap.syms[keycode] = syms;
  app.X.keycode2keysyms[keycode] = syms;

  fireEvent.key(syms[0], { modifiers: ['Control'] });
  await act();
  assert.deepStrictEqual(selectedRows(), ['banana', 'apple', 'cherry']);
});

test('a right-click selects what is under it, unless it already is', async () => {
  const menus: TableRowId[] = [];
  await mount({
    selectionMode: 'multiple',
    onRowContextMenu: (id: TableRowId) => {
      menus.push(id);
    },
  });
  await settle();
  fireEvent.contextMenu(rowFor('apple'));
  await act();
  assert.deepStrictEqual(selectedRows(), ['apple']);

  // grow the selection, then right-click inside it: it must not collapse
  await userEvent.click(rowFor('cherry'), { modifiers: ['Shift'] });
  assert.deepStrictEqual(selectedRows(), ['apple', 'cherry']);
  fireEvent.contextMenu(rowFor('apple'));
  await act();
  assert.deepStrictEqual(selectedRows(), ['apple', 'cherry']);

  // …and outside it, the menu applies to what is under the pointer
  fireEvent.contextMenu(rowFor('banana'));
  await act();
  assert.deepStrictEqual(selectedRows(), ['banana']);
  assert.deepStrictEqual(menus, [2, 2, 1]);
});

// --- virtualization --------------------------------------------------------

const many = (n: number): File[] =>
  Array.from({ length: n }, (_, i) => ({
    id: i,
    name: `row ${i}`,
    bytes: i,
  }));

test('declared-uniform rows virtualize by arithmetic: nothing is measured', async () => {
  await mount({ rows: many(400), rowHeight: 24 }, 400, 220);
  await settle();
  // the scrollbar measures the whole list exactly — 400 × 24, no estimates
  assert.strictEqual(bodyPane().contentHeight, 400 * 24 + 0);
  // a slice plus at most the idle band — never the whole list
  assert.ok(rowNodes().length < 180, `built ${rowNodes().length} of 400`);

  bodyPane().scrollTo({ y: 5000 });
  await settle();
  const posts = rowNodes().map((n) =>
    Number(retained(n).props['aria-posinset']),
  );
  assert.ok(
    posts.some((p) => p > 200),
    `the slice should have moved with the scroll, saw ${posts[0]}…`,
  );
  assert.strictEqual(bodyPane().contentHeight, 400 * 24);
});

test('measured rows total honestly, converge, and stay a slice', async () => {
  // every cell wraps to several lines in a narrow column, so the uniform
  // guess is wrong for every row — the scrollbar has to learn better
  const LONG =
    'a name much too long for one line of a narrow column, kept long enough to wrap twice';
  await mount(
    {
      rows: many(400),
      columns: [
        {
          id: 'name',
          label: 'Name',
          render: (f: File) => h('text', { key: 't' }, `${LONG} ${f.id}`),
        },
      ],
      virtual: true,
    },
    240,
    220,
  );
  await settle();
  const guess = 400 * 24;
  // Wait out the moving parts — the idle band measuring, the estimate
  // re-learning from the mean — until a stretch longer than any of their
  // clocks changes nothing.
  let measured = bodyPane().contentHeight;
  for (let round = 0; round < 10; round++) {
    await idle(200);
    if (bodyPane().contentHeight === measured) break;
    measured = bodyPane().contentHeight;
  }
  assert.ok(
    measured > guess,
    `the total is still the flat guess: ${measured} vs ${guess}`,
  );
  await idle(200);
  assert.strictEqual(bodyPane().contentHeight, measured, 'it converged');

  // The estimate has learnt the measured mean, so the scrollbar now speaks
  // for the rows nobody has visited: the total sits within a pixel a row of
  // "every row is like the ones we have seen" — without the re-learning it
  // would still carry the flat guess for three hundred of them.
  const rowH = retained(rowNodes()[3]).abs.height;
  assert.ok(
    Math.abs(measured - 400 * rowH) <= 400,
    `the total ${measured} strays from 400 × ${rowH}`,
  );

  // And a jump into unvisited territory still ends in full rows covering
  // the viewport, with the window still a slice.
  bodyPane().scrollTo({ y: 8000 });
  await settle();
  await idle(300);
  assertCoversViewport('after the jump');
  assert.ok(rowNodes().length < 180, `built ${rowNodes().length} of 400`);
});

// --- the idle band ---------------------------------------------------------
//
// The pane blits a scroll before React can run, so the only scroll with no
// blank frame is one that lands on rows already built. The band is those
// rows: grown while the table sits still, kept behind the viewport for the
// way back, and off entirely at prefetch={0}.

test('the idle band grows past the overscan while the table sits still', async () => {
  await mount({ rows: many(400), rowHeight: 24 }, 400, 220);
  await settle();
  await idle(400);
  // the viewport holds ~10 rows and the overscan 6 more — anything well past
  // that is the band, built while nobody was scrolling
  assert.ok(
    rowNodes().length > 40,
    `the band never grew: ${rowNodes().length} rows built`,
  );
  assert.ok(rowNodes().length < 180, `built ${rowNodes().length} of 400`);
});

test('prefetch={0} keeps the slice at viewport plus overscan', async () => {
  await mount({ rows: many(400), rowHeight: 24, prefetch: 0 }, 400, 220);
  await settle();
  await idle(400);
  assert.ok(
    rowNodes().length < 40,
    `the band grew with prefetch off: ${rowNodes().length} rows built`,
  );
});

test('a scroll inside the band lands on rows already built', async () => {
  await mount({ rows: many(400), rowHeight: 24 }, 400, 220);
  await settle();
  await idle(400);
  const posts = (): number[] =>
    rowNodes().map((n) => Number(retained(n).props['aria-posinset']));
  const before = new Set(posts());
  assert.ok(Math.max(...before) > 40, 'the band should reach past row 40');

  // one viewport down — inside the band, so every row now on screen must
  // have been built before the scroll: that is what the band is *for*
  bodyPane().scrollTo({ y: 240 });
  await act();
  for (const p of posts()) {
    const y = (p - 1) * 24;
    if (y >= 240 && y < 240 + 220) {
      assert.ok(before.has(p), `row ${p} scrolled in unbuilt`);
    }
  }
  // and the rows scrolled past stay mounted, for the way back
  assert.ok(posts().includes(1), 'the trailing rows were dropped');
});

test('a wheel burst then idle: the view stays where the user left it', async () => {
  // The recipe of the original report: a flick of notches, then hands off.
  // During the burst measuring defers, the lead builds ahead, and on the
  // settle everything catches up — the band grows, the deferred rows get
  // measured, the estimate re-learns. None of it may move the row at the
  // top of the viewport: the corrections land in the offset, not the view.
  const LONG =
    'a message long enough to wrap over more than one line of this column';
  await mount(
    {
      rows: many(400),
      columns: [
        {
          id: 'name',
          label: 'Name',
          render: (f: File) => h('text', { key: 't' }, `${LONG} ${f.id}`),
        },
      ],
      virtual: true,
    },
    240,
    220,
  );
  await idle(600);
  for (let i = 0; i < 12; i++) {
    bodyPane().scrollTo({ y: bodyPane().scrollY + 48 });
    await new Promise((res) => setTimeout(res, 15));
    await act();
  }
  const topRow = (): number => {
    const pane = retained(bodyPane());
    const top = rowNodes()
      .map(retained)
      .filter((n) => n.abs.height > 0)
      .sort((a, b) => a.abs.y - b.abs.y)
      .find((n) => n.abs.y + n.abs.height > pane.abs.y);
    return Number(top?.props['aria-posinset'] ?? -1);
  };
  await act();
  const was = topRow();
  await idle(1000);
  const now = topRow();
  assert.ok(
    Math.abs(now - was) <= 1,
    `the view drifted while idle: top row ${was} -> ${now}`,
  );
});

test('a long flick keeps the window to its budget, and the rows it keeps hold still', async (t) => {
  // A flick defers measuring to the settle, and the trim used to drop only
  // rows the index had measured — so a long flick downward dropped nothing,
  // and every row it passed stayed mounted: four seconds of trackpad fling
  // through the 100,000-row example had 1,250 rows laid out every frame. The
  // trim measures a row on its way out now, so the spacer that takes its
  // place is exactly as tall, and nothing still mounted moves. At scale 2,
  // because the height it records is read off `abs`, which is device.
  //
  // The window's clock is held from the mount, so the flick is a scroll a
  // frame however long the runner takes over one. On the real clock a step
  // that took longer than the window's idle wait ended the flick there, and
  // the settle after it moved the scroll by what it measured, outside the
  // step's `act`: the rows were read at the new offset against the layout
  // before it, and every one was a few pixels off ("row 377 moved in the
  // content, 11292 -> 11298", under the full suite's load).
  const clock = holdClock(t, windowClock);
  const LONG =
    'a message long enough to wrap over more than one line of this column';
  await mount(
    {
      rows: many(2000),
      columns: [
        {
          id: 'name',
          label: 'Name',
          render: (f: File) =>
            h(
              'text',
              { key: 't' },
              f.id % 3 ? `row ${f.id}` : `${LONG} ${f.id}`,
            ),
        },
      ],
      virtual: true,
    },
    240,
    220,
    2,
  );
  await idle(600);
  // the band it grows while nothing scrolls, on the window's time
  await clock.finish();
  const s = 2;
  /** Where each laid-out row sits in the content, logical, by its place in
   *  the list. */
  const offsets = (): Map<number, number> => {
    const pane = bodyPane();
    const top = retained(pane).abs.y;
    const out = new Map<number, number>();
    for (const node of rowNodes().map(retained)) {
      if (!(node.abs.height > 0)) continue;
      out.set(
        Number(node.props['aria-posinset']),
        (node.abs.y - top + pane.scrollY) / s,
      );
    }
    return out;
  };
  let most = 0;
  let moved: string | null = null;
  let before = offsets();
  for (let i = 0; i < 150; i++) {
    bodyPane().scrollTo({ y: bodyPane().scrollY / s + 96 });
    await act();
    await clock.frame();
    most = Math.max(most, rowNodes().length);
    const now = offsets();
    for (const [row, y] of now) {
      const was = before.get(row);
      if (moved === null && was !== undefined && Math.abs(y - was) > 0.5) {
        moved = `row ${row} moved in the content, ${was} -> ${y}, step ${i}`;
      }
    }
    before = now;
  }
  assert.ok(
    bodyPane().scrollY / s > 8000,
    `the flick stopped at ${bodyPane().scrollY / s}`,
  );
  assert.strictEqual(moved, null);
  assert.ok(most < 160, `${most} rows mounted at once during the flick`);
});

test('a teleport shows skeleton rows first, then fills them in', async () => {
  // A thumb dragged across the list outruns any band: the whole window is
  // new, and the first commits answer with skeletons. Engagement is
  // observed through the hint seam — it fires only while placeholders
  // cover the viewport — because under the test clock the catch-up can
  // complete inside a single act, making any painted-skeleton observation
  // a race. The paint is still checked when it can be caught.
  const seen: number[] = [];
  await mount(
    {
      rows: many(400),
      rowHeight: 24,
      scrollHintDelay: 0,
      renderScrollHint: (state: { pending: number }) => {
        seen.push(state.pending);
        return null;
      },
    },
    400,
    640,
  );
  await settle();
  await idle(300);
  const skeletons = (): number =>
    screen.all((n) => retained(n).props['aria-hidden'] === true).length;

  // Either a painted skeleton is caught in the act or the hint fires —
  // under the test clock a single catch-up can complete inside one act, so
  // one observation alone is a race.
  let sawSkeleton = false;
  bodyPane().scrollTo({ y: 6000 });
  for (let i = 0; i < 6 && !sawSkeleton; i++) {
    await act();
    sawSkeleton = skeletons() > 0;
    if (seen.length > 0) break;
  }
  await settle();
  await idle(300);
  assert.ok(
    sawSkeleton || seen.length > 0,
    'the skeleton tier never engaged for the teleport',
  );
  assert.strictEqual(skeletons(), 0, 'the skeletons never filled in');
  const posts = rowNodes().map((n) =>
    Number(retained(n).props['aria-posinset']),
  );
  assert.ok(
    posts.some((p) => (p - 1) * 24 >= 6000 && (p - 1) * 24 < 6220),
    'the viewport should be covered by full rows',
  );
});

test('catchup={threshold} past the window turns the skeleton tier off', async () => {
  // The experiment knob: a table of cheap rows can declare floods
  // impossible, and every teleport then builds in full — no skeletons, no
  // hint, ever.
  const seen: number[] = [];
  await mount(
    {
      rows: many(400),
      rowHeight: 24,
      catchup: { threshold: 100_000 },
      scrollHintDelay: 0,
      renderScrollHint: (state: { pending: number }) => {
        seen.push(state.pending);
        return null;
      },
    },
    400,
    640,
  );
  await settle();
  bodyPane().scrollTo({ y: 6000 });
  for (let i = 0; i < 4; i++) {
    await act();
    assert.strictEqual(
      screen.all((n) => retained(n).props['aria-hidden'] === true).length,
      0,
      'a skeleton appeared with the threshold maxed',
    );
  }
  await settle();
  // The jump-hint may still fire (that path is the scrub's, not the
  // skeleton tier's) — but it must never have seen a placeholder.
  assert.ok(
    seen.every((p) => p === 0),
    `placeholders appeared with the threshold maxed: ${seen}`,
  );
  const posts = rowNodes().map((n) =>
    Number(retained(n).props['aria-posinset']),
  );
  assert.ok(
    posts.some((p) => (p - 1) * 24 >= 6000 && (p - 1) * 24 < 6220),
    'the viewport should be covered by full rows',
  );
});

test('the default show-delay keeps a quick catch-up quiet', async () => {
  // The other half of the delay: with the default in force, a single
  // absorbed teleport never shows the hint — it is for the delay you can
  // feel, not for one frame of catching up.
  const seen: number[] = [];
  await mount(
    {
      rows: many(400),
      rowHeight: 24,
      renderScrollHint: (state: { pending: number }) => {
        seen.push(state.pending);
        return null;
      },
    },
    400,
    640,
  );
  await settle();
  bodyPane().scrollTo({ y: 6000 });
  await act();
  await settle();
  await idle(300);
  assert.strictEqual(
    seen.length,
    0,
    'a catch-up quicker than the delay showed the hint anyway',
  );
});

// --- display scale ---------------------------------------------------------
//
// The raw node properties the virtualizer reads back between events —
// `scrollY`, `abs`, `contentHeight` — are device pixels; the event payloads,
// the styles and the height index are logical (react-x11's docs/scale.md).
// At scale 1 the two coincide, so only a scaled mount can catch a raw read
// that skipped the division. The bug these pin: the offset re-read after
// layout landed at twice the logical value, the slice was rebuilt a
// viewport below where the user was looking, and the table example went
// blank on a flick — and stayed blank after its append-and-reveal, whose
// clamp mixed the same units. The measure pass was blind the whole time
// (its width gate compared device against logical and never matched), so
// nothing ever converged back.

const WRAPPING = [
  {
    id: 'name',
    label: 'Name',
    render: (f: File) =>
      h(
        'text',
        { key: 't' },
        `a name much too long for one line of a narrow column, kept long ` +
          `enough to wrap twice ${f.id}`,
      ),
  },
];

test('at scale 2 a scroll keeps rows under the viewport, and measuring works', async () => {
  await mount(
    { rows: many(400), columns: WRAPPING, virtual: true },
    240,
    220,
    2,
  );
  await settle();
  await idle(400);

  bodyPane().scrollTo({ y: 2000 }); // logical, like every public API
  await settle();
  await idle(400);
  assertCoversViewport('after a scroll at scale 2');
  // The pane is still near where the user put it — a doubled re-read walks
  // the slice (and then the offset) away from the scroll instead.
  const s = 2;
  assert.ok(
    Math.abs(bodyPane().scrollY / s - 2000) < 1000,
    `the offset ran away: at ${bodyPane().scrollY / s} for a scroll to 2000`,
  );
  // And the total has learnt from real rows — the device-vs-logical width
  // gate used to reject every measurement at scale 2, freezing the flat
  // guess for good.
  assert.ok(
    bodyPane().contentHeight / s > 400 * 24,
    `nothing was ever measured: total ${bodyPane().contentHeight / s}`,
  );
});

/** The example's live-tail shape, scaled: rows arrive, the newest row is
 *  revealed — through the clamp and placement arithmetic that mixed device
 *  and logical and left the viewport past the rows for good. */
function GrowingTable({
  hooks,
}: {
  hooks: { add?: (n: number) => void };
}): ReturnType<typeof h> {
  const [rows, setRows] = React.useState<File[]>(() => many(2000));
  const table = React.useRef<TableHandle<File>>(null);
  const tail = React.useRef(false);
  hooks.add = (n: number) => {
    tail.current = true;
    setRows((prev) => [
      ...prev,
      ...many(n).map((f) => ({
        ...f,
        id: prev.length + f.id,
        name: `row ${prev.length + f.id}`,
      })),
    ]);
  };
  React.useEffect(() => {
    if (!tail.current) return;
    tail.current = false;
    const shown = table.current?.rows() ?? [];
    const last = shown[shown.length - 1];
    if (last) table.current?.scrollToRow(last.id);
  }, [rows]);
  return h(
    'box',
    { style: { width: 240, height: 220, minHeight: 0 } },
    h(Table<File>, {
      ref: table,
      rows,
      columns: WRAPPING as TableColumn<File>[],
      virtual: true,
    }),
  );
}

test('at scale 2 an append-and-reveal ends on the newest row', async () => {
  const hooks: { add?: (n: number) => void } = {};
  await renderX11(h(GrowingTable, { hooks }), { scale: 2 });
  await settle();
  await idle(400);

  await act(() => hooks.add?.(500));
  await settle();
  await idle(600);
  assertCoversViewport('after the append at scale 2');
  const drawn = rowNodes().map(retained);
  const last = drawn[drawn.length - 1];
  assert.strictEqual(
    Number(last.props['aria-posinset']),
    2500,
    'the tail is not showing the newest row',
  );
  const pane = retained(bodyPane());
  assert.ok(
    last.abs.y < pane.abs.y + pane.abs.height,
    'the newest row is below the fold',
  );
});

test('a scrollbar scrub keeps the slice a slice', async () => {
  // The regression this pins: scrub velocity reaches thousands of px/ms,
  // and an unclamped velocity lead asked the slice for tens of thousands
  // of rows — one commit mounting them froze the app for seconds, the very
  // thing a virtualized list exists to prevent.
  await mount({ rows: many(10_000), rowHeight: 24 }, 400, 220);
  await settle();
  for (const y of [60_000, 140_000, 220_000]) {
    bodyPane().scrollTo({ y });
    await new Promise((res) => setTimeout(res, 12));
    await act();
    const built =
      rowNodes().length +
      screen.all((n) => retained(n).props['aria-hidden'] === true).length;
    assert.ok(built < 250, `the slice exploded: ${built} nodes built`);
  }
});

test('a catch-up shows the fast-scroll pill, and the view going whole hides it', async (t) => {
  // The window's clock is held from the mount, so the scroll is still in
  // flight when the test looks, however long the runner takes over it. On
  // the real clock `scrollTo` arms the window's idle tick itself, and the
  // render that would show the pill waits for React's scheduler: a runner
  // that stalled past the idle wait in between ran the tick first, the
  // render found a jump with no scroll in flight — no flood, so nothing to
  // catch up — and the pill never showed ("the hint never showed during the
  // catch-up", under the full suite's load). Held, the catch-up lasts until
  // the test ends it, so the painted pill is looked at as well as the seam.
  const clock = holdClock(t, windowClock);
  const seen: Array<{
    from: number;
    count: number;
    pending: number;
    since: number;
  }> = [];
  await mount(
    {
      rows: many(400),
      rowHeight: 24,
      // A pane tall enough that one catch-up commit cannot fill it: the
      // pill shows only when placeholders would otherwise cover half the
      // screen. Delay 0, so the test clock cannot outrun the show-delay —
      // the delay itself has its own test below.
      scrollHintDelay: 0,
      renderScrollHint: (state: {
        from: number;
        count: number;
        pending: number;
        since: number;
      }) => {
        seen.push(state);
        return h('text', { key: 'p' }, `${state.from} / ${state.count}`);
      },
    },
    400,
    640,
  );
  await settle();
  // the band it grows while nothing scrolls, on the window's time
  await clock.finish();
  assert.strictEqual(seen.length, 0, 'the hint fired with nothing to catch up');

  const pills = (): number =>
    screen.all(
      (n) =>
        retained(n).kind === 'text' &&
        / \/ 400$/.test(String(retained(n).props.children)),
    ).length;
  bodyPane().scrollTo({ y: 6000 });
  await settle();
  assert.ok(seen.length > 0, 'the hint never showed during the catch-up');
  assert.ok(
    seen[0].count === 400 && seen[0].from > 200 && seen[0].since > 0,
    `the hint saw ${JSON.stringify(seen[0])}`,
  );
  assert.strictEqual(pills(), 1, 'the pill is not on screen mid catch-up');
  // the catch-up, on the window's time — and nothing is painted once the
  // view is whole
  await clock.finish();
  assert.strictEqual(pills(), 0, 'the pill should go when the view is whole');
});

test('renderScrollHint replaces the pill, and returning null disables it', async (t) => {
  // The window's clock held from the mount, for the reason the test above
  // gives: on the real clock a stall between the scroll and the render it
  // causes ran the idle tick first, and there was no catch-up to hint at
  // ("hint saw from=undefined"). Both halves look while it is still going,
  // which is also what makes the second one worth asserting: once the view
  // is whole there is no pill to disable, whatever null did.
  const clock = holdClock(t, windowClock);
  const seen: number[] = [];
  await mount(
    {
      rows: many(400),
      rowHeight: 24,
      scrollHintDelay: 0,
      renderScrollHint: (state: { from: number; count: number }) => {
        seen.push(state.from);
        return h('text', { key: 'h' }, `near row ${state.from}`);
      },
    },
    400,
    640,
  );
  await settle();
  await clock.finish();
  const texts = (pattern: RegExp): number =>
    screen.all(
      (n) =>
        retained(n).kind === 'text' &&
        pattern.test(String(retained(n).props.children)),
    ).length;
  bodyPane().scrollTo({ y: 6000 });
  await settle();
  assert.ok(seen.length > 0 && seen[0] > 200, `hint saw from=${seen[0]}`);
  assert.strictEqual(
    texts(new RegExp(`^near row ${seen[seen.length - 1]}$`)),
    1,
    'the custom hint is not on screen mid catch-up',
  );
  assert.strictEqual(texts(/ \/ 400$/), 0, 'the pill showed beside it');
  await clock.finish();

  await cleanup();
  const asked: number[] = [];
  await mount(
    {
      rows: many(400),
      rowHeight: 24,
      scrollHintDelay: 0,
      renderScrollHint: (state: { from: number }) => {
        asked.push(state.from);
        return null;
      },
    },
    400,
    640,
  );
  await settle();
  await clock.finish();
  bodyPane().scrollTo({ y: 6000 });
  await act();
  await settle();
  assert.ok(asked.length > 0, 'the catch-up never asked for a hint');
  assert.strictEqual(texts(/ \/ 400$/), 0, 'null should disable the overlay');
  await clock.finish();
});

test('a scroll under the pill still moves the pane’s pixels', async (t) => {
  // The pill stays up for as long as a scroll that outran the rows goes on,
  // and it was laid over the pane: a pane scrolls by copying only when
  // nothing outside it draws over its viewport, so every step of a slow
  // scroll after a fast one repainted the whole pane. The pill is the
  // pane's own now, held at its foot by `position: 'sticky'`, which core
  // repaints beside the copy. The window's clock is held so the scroll
  // stays in flight, and the pill up, for as long as the test looks.
  const clock = holdClock(t, windowClock);
  await mount({ rows: many(400), rowHeight: 24, scrollHintDelay: 0 }, 400, 640);
  await settle();
  await clock.finish();
  const pill = (): RetainedNode | undefined =>
    screen.all(
      (n) =>
        retained(n).kind === 'text' &&
        / \/ 400$/.test(String(retained(n).props.children)),
    )[0] as RetainedNode | undefined;
  bodyPane().scrollTo({ y: 6000 });
  await settle();
  assert.ok(pill(), 'the pill never showed for the jump');
  // the first step lands the rows the jump left as placeholders, which is
  // a repaint of what changed and not a scroll
  bodyPane().scrollTo({ y: 6008 });
  await settle();

  const wnd = (retained(bodyPane()).root as unknown as { window: unknown })
    .window as {
    scrollRegion(rect: unknown, dx: number, dy: number): boolean;
  };
  const moved: number[] = [];
  const own = wnd.scrollRegion.bind(wnd);
  wnd.scrollRegion = (rect, dx, dy) => {
    moved.push(dy);
    return own(rect, dx, dy);
  };
  for (let step = 1; step <= 4; step++) {
    bodyPane().scrollTo({ y: 6008 + step * 8 });
    await act();
    assert.ok(pill(), `the pill went at step ${step}`);
  }
  assert.deepStrictEqual(moved, [-8, -8, -8, -8], 'every step moved pixels');

  // …and the pill is where it was laid over the pane: centred, 12px off
  // the foot of the viewport, whatever the rows scrolled under it
  const pane = bodyPane().abs;
  const at = (retained(pill()).parent as RetainedNode).abs;
  assert.ok(
    Math.abs(at.x + at.width / 2 - (pane.x + pane.width / 2)) <= 1,
    `the pill is centred at ${at.x + at.width / 2}, the pane at ${pane.x + pane.width / 2}`,
  );
  assert.strictEqual(at.y + at.height, pane.y + pane.height - 12);
  assert.strictEqual(
    bodyPane().contentHeight,
    400 * 24,
    'the pill added to the scroll extent',
  );

  // Going, it repaints where it was. A child the pane loses is a change to
  // everything the pane holds, as far as the repaint can tell, so the pill
  // is hidden rather than unmounted; unmounted, the frame a fling came to
  // rest in repainted the whole table.
  const root = retained(bodyPane()).root as unknown as {
    flush(): void;
    _lastDamageRects: Array<{ width: number; height: number }> | null;
  };
  const painted: number[] = [];
  const flush = root.flush.bind(root);
  root.flush = () => {
    flush();
    const rects = root._lastDamageRects;
    painted.push(
      rects === null
        ? Infinity
        : rects.reduce((sum, r) => sum + r.width * r.height, 0),
    );
  };
  await clock.finish();
  await settle();
  assert.strictEqual(pill(), undefined, 'the pill outlived the catch-up');
  assert.ok(
    painted.every((area) => area < (pane.width * pane.height) / 4),
    `the pill's going repainted ${painted} px of a ${pane.width}×${pane.height} pane`,
  );
});

test('a new count in the pill measures the pill, not the table', async (t) => {
  // The pill's count moves every few steps of a slow scroll, and core's
  // content floors measured a change with no box around it that sizes
  // itself with the whole tree: on a Mac at 2x, a million rows, 7-8 ms of
  // every frame the count moved. The pill is absolute and hangs from a row,
  // so its size is its content's in every pass, which core takes as such a
  // box (react-x11#969): the pill is measured alone, and the window laid
  // out once. Its content is whatever `renderScrollHint` returns, so the
  // size is not the table's to name.
  const clock = holdClock(t, windowClock);
  await mount({ rows: many(400), rowHeight: 24, scrollHintDelay: 0 }, 400, 640);
  await settle();
  await clock.finish();
  const count = (): string | undefined => {
    const text = screen.all(
      (n) =>
        retained(n).kind === 'text' &&
        / \/ 400$/.test(String(retained(n).props.children)),
    )[0];
    return text && String(retained(text).props.children);
  };
  bodyPane().scrollTo({ y: 6000 });
  await settle();
  bodyPane().scrollTo({ y: 6008 });
  await settle();
  assert.ok(count(), 'the pill never showed for the jump');

  const root = retained(bodyPane()).root as unknown as {
    _layoutPasses: number;
    _scopedFloorPasses: number;
  };
  let moved = 0;
  for (let step = 1; step <= 9; step++) {
    const was = count();
    const passes = root._layoutPasses;
    const scoped = root._scopedFloorPasses;
    bodyPane().scrollTo({ y: 6008 + step * 8 });
    await act();
    assert.ok(count(), `the pill went at step ${step}`);
    if (count() === was) continue;
    moved++;
    assert.strictEqual(
      root._layoutPasses - passes,
      1,
      `step ${step}, ${was} → ${count()}: the tree's floors were measured`,
    );
    assert.ok(
      root._scopedFloorPasses > scoped,
      `step ${step}: the pill was not measured`,
    );
  }
  assert.ok(moved >= 2, `the count moved ${moved} times in 9 steps`);
  await clock.finish();
});

test('the idle band grows without moving what is on screen', async () => {
  // The band works while the user is not looking, and nothing it does —
  // building rows, measuring them, re-learning the estimate — may move the
  // row under the pointer. Where a correction is owed, `reveal.nudge`
  // absorbs it into the offset, over as many layouts as the clamp takes.
  const LONG =
    'a name much too long for one line of a narrow column, kept long enough to wrap twice';
  await mount(
    {
      rows: many(400),
      columns: [
        {
          id: 'name',
          label: 'Name',
          render: (f: File) => h('text', { key: 't' }, `${LONG} ${f.id}`),
        },
      ],
      virtual: true,
    },
    240,
    220,
  );
  await settle();
  bodyPane().scrollTo({ y: 4000 });
  await settle();
  const topRow = (): number => {
    const pane = retained(bodyPane());
    const top = rowNodes()
      .map(retained)
      .filter((n) => n.abs.height > 0)
      .sort((a, b) => a.abs.y - b.abs.y)
      .find((n) => n.abs.y + n.abs.height > pane.abs.y);
    return Number(top?.props['aria-posinset'] ?? -1);
  };
  const was = topRow();
  await idle(500);
  // the band exists — well past viewport-plus-overscan — whether it grew
  // during this idle or had already finished during the settle above
  assert.ok(rowNodes().length > 40, `no band: ${rowNodes().length} rows`);
  assert.strictEqual(topRow(), was, 'the row at the top of the viewport moved');
});

test('virtual={false} keeps a big table whole', async () => {
  await mount({ rows: many(300), virtual: false, rowHeight: 24 }, 400, 200);
  await settle();
  assert.strictEqual(rowNodes().length, 300);
});

// --- the header stays put --------------------------------------------------

test('the header tracks horizontal scroll and never vertical', async () => {
  const wide: TableColumn<File>[] = [
    { id: 'name', label: 'Name', width: 300 },
    { id: 'bytes', label: 'Size', width: 300 },
  ];
  await mount({ columns: wide, rows: many(300), rowHeight: 24 }, 400, 200);
  await settle();
  const before = retained(headerFor('Name')).abs.x;

  bodyPane().scrollTo({ x: 120, y: 2000 });
  await settle();
  assert.strictEqual(
    retained(headerFor('Name')).abs.x,
    before - 120,
    'the header shifted with scrollX',
  );
  assert.ok(
    retained(headerFor('Name')).abs.y < 30,
    'and never moved vertically',
  );
});

test('clicking a row keeps the columns where they are', async () => {
  // Revealing the row it selected used to be `scrollIntoView`, which brings a
  // node fully into view on *both* axes — and a row is as wide as the whole
  // content, so a table scrolled sideways snapped back to the first column on
  // every click. A reveal is vertical; that is all it ever meant.
  const wide: TableColumn<File>[] = [
    { id: 'name', label: 'Name', width: 300 },
    { id: 'bytes', label: 'Size', width: 300 },
  ];
  await mount({ columns: wide, rows: many(300), rowHeight: 24 }, 400, 200);
  await settle();
  bodyPane().scrollTo({ x: 150 });
  await settle();
  assert.strictEqual(bodyPane().scrollX, 150);

  await userEvent.click(rowNodes()[2]);
  await settle();
  assert.strictEqual(bodyPane().scrollX, 150, 'the click moved the columns');
});

test('a row is a pill inside the table, and the header moves with it', async () => {
  // The wash is inset on both sides and rounded, so a selection reads as a
  // mark *on* a row rather than a stripe cut across the pane the table is
  // mounted in.
  await mount({ defaultSelected: 2 }, 400);
  await settle();
  const pane = retained(bodyPane());
  const rows = rowNodes().map((n) => retained(n));
  for (const row of rows) {
    assert.strictEqual(row.abs.x - pane.abs.x, 4, 'inset at the start');
    assert.strictEqual(
      pane.abs.x + pane.abs.width - (row.abs.x + row.abs.width),
      4,
      'and by the same at the end',
    );
    // from the theme, not a literal: `radiusSmall` is 3 in the stock palette
    assert.strictEqual(row.style.borderRadius, 3);
  }

  // The header is the other half of the same grid, so it moved by the same
  // four pixels: every caption still sits over its own column. Asserted as
  // the *offset between* the two, which the grip band makes non-zero for
  // every column but the first — what matters is that it did not change.
  const offsets = () =>
    COLUMNS.map((_, at) => {
      const head = retained(headerNodes()[at]);
      const cell = retained(
        retained(rowFor('banana')).children.filter(
          (c) => retained(c).props.role === 'cell',
        )[at],
      );
      return head.abs.x - cell.abs.x;
    });
  const inset = offsets();
  await cleanup();
  await mount({ defaultSelected: 2, rowInset: 0 }, 400);
  await settle();
  assert.deepStrictEqual(inset, offsets(), 'the grid did not shear');
});

test('the trailing inset survives a scroll past the last column', async () => {
  // Columns wider than the pane: the row is genuinely wider than what is on
  // screen, and at the far end of the scroll the last column would sit flush
  // against the edge the inset exists to clear. The inset is the pane's
  // padding rather than a margin on the rows box for exactly this — a
  // trailing margin is dropped from the scroll extent, a trailing padding is
  // not.
  const wide: TableColumn<File>[] = [
    { id: 'name', label: 'Name', width: 300 },
    { id: 'bytes', label: 'Size', width: 300 },
  ];
  await mount({ columns: wide, rows: many(60), rowHeight: 24 }, 400, 200);
  await settle();
  bodyPane().scrollTo({ x: 99999 });
  await settle();
  const pane = retained(bodyPane());
  const row = retained(rowNodes()[0]);
  assert.strictEqual(
    pane.abs.x + pane.abs.width - (row.abs.x + row.abs.width),
    4,
    'the row still ends four pixels inside the pane',
  );
});

test('rowInset={0} puts the full-bleed band back', async () => {
  // The escape hatch for a dense grid: no inset, and the corner goes with
  // it — a rounded full-bleed row would only show the pane through four
  // notched corners.
  await mount({ defaultSelected: 2, rowInset: 0 }, 400);
  await settle();
  const pane = retained(bodyPane());
  const row = retained(rowFor('banana'));
  assert.strictEqual(row.abs.x, pane.abs.x);
  assert.strictEqual(row.abs.width, pane.abs.width);
  assert.strictEqual(row.style.borderRadius, 0);
});

// --- resize ----------------------------------------------------------------

test('the grip resizes by keyboard, reports, and converts to fixed', async () => {
  const resizes: Array<[string, number]> = [];
  await mount({
    columns: [
      { id: 'name', label: 'Name', width: 100 },
      { id: 'bytes', label: 'Size', flex: 1 },
    ],
    onColumnResize: (id: string, w: number) => {
      resizes.push([id, w]);
    },
  });
  await settle();
  const grip = screen.all((n) => retained(n).props.role === 'separator')[0];
  await userEvent.click(grip); // focuses the handle
  await userEvent.key(XK_RIGHT);
  assert.deepStrictEqual(resizes, [['name', 116]]);
  await settle();
  const nameCell = retained(rowFor('banana')).children[0] as RetainedNode;
  assert.strictEqual(nameCell.abs.width, 116);
});

// --- seams -----------------------------------------------------------------

test('renderHeader, renderRow and renderEmpty each replace their part', async () => {
  await mount({
    columns: [
      {
        id: 'name',
        label: 'Name',
        renderHeader: () => h('text', { key: 'x' }, 'CUSTOM HEAD'),
      },
    ],
    renderRow: (state: TableRowState<File>, content: ReactNode[]) =>
      h('box', { key: 'wrap', style: { flexDirection: 'row' } }, [
        h('text', { key: 'mark' }, `#${state.index} `),
        ...content,
      ]),
  });
  await settle();
  assert.ok(
    headerNodes().some((n) => textIn(n) === 'CUSTOM HEAD'),
    'renderHeader owns the header content',
  );
  assert.strictEqual(textIn(rowFor('#0 ')), '#0 ', 'renderRow wrapped the row');

  await cleanup();
  await mount({ rows: [], renderEmpty: () => h('text', null, 'no files yet') });
  await settle();
  const empty = screen.all(
    (n) =>
      retained(n).kind === 'text' &&
      String(retained(n).props.children) === 'no files yet',
  );
  assert.strictEqual(empty.length, 1);
  assert.strictEqual(rowNodes().length, 0);
});

// --- a live tail -----------------------------------------------------------
//
// The pattern a log, a console or a packet trace is: rows arrive, and the app
// scrolls to the newest one. What made that hard is that neither half of it
// is synchronous — layout runs a frame after the commit, and the scroll
// container moves *silently* when it resolves a queued `scrollIntoView` or
// re-clamps an offset the content outgrew or outshrank.

/** A table that appends rows and scrolls to the last one, the way a log
 *  viewer does. `append` is handed back through the ref-shaped argument. */
function Tail(props: {
  start: number;
  cap?: number;
  hooks: { append?: (n: number) => void };
  rowHeight?: number;
  wrap?: boolean;
  /** `0` in the tests whose invariant is "the slice moves rather than
   *  grows" — the idle band deliberately keeps rows behind the viewport. */
  prefetch?: number;
}): ReactNode {
  const [rows, setRows] = React.useState<File[]>(() => many(props.start));
  const ref = React.useRef<TableHandle<File> | null>(null);
  const next = React.useRef(props.start);
  props.hooks.append = (n: number) => {
    setRows((prev) => {
      const grown = [
        ...prev,
        ...Array.from({ length: n }, () => {
          const i = next.current++;
          return { id: i, name: `row ${i}`, bytes: i };
        }),
      ];
      return props.cap
        ? grown.slice(Math.max(0, grown.length - props.cap))
        : grown;
    });
  };
  React.useEffect(() => {
    const last = rows[rows.length - 1];
    if (last) ref.current?.scrollToRow(last.id);
  }, [rows]);
  return h(
    'box',
    { style: { width: 400, height: 220, minHeight: 0 } },
    h(Table<File>, {
      ref,
      rows,
      virtual: true,
      rowHeight: props.rowHeight,
      prefetch: props.prefetch,
      columns: props.wrap
        ? [
            {
              id: 'name',
              label: 'Name',
              // a cell that wraps: rows are not one height, so the height
              // index has to be measured and the total moves as rows drop
              render: (f: File) =>
                h(
                  'text',
                  { key: 't' },
                  `${f.name} — a summary long enough to wrap across more than one line of this column`,
                ),
            },
          ]
        : COLUMNS,
    } as TableProps<File>),
  );
}

/** The whole point of a virtualized slice: the rows that were built have to
 *  be the rows the viewport is looking at. A gap at either end is the bug —
 *  a blank band where rows should be. */
function assertCoversViewport(what: string): void {
  const box = bodyPane();
  const drawn = rowNodes().map(retained);
  assert.ok(drawn.length > 0, `${what}: nothing was built`);
  const top = drawn[0].abs.y;
  const bottom =
    drawn[drawn.length - 1].abs.y + drawn[drawn.length - 1].abs.height;
  assert.ok(
    top <= retained(box).abs.y + 1,
    `${what}: ${retained(box).abs.y - top}px of blank above the rows`,
  );
  assert.ok(
    bottom >= retained(box).abs.y + retained(box).abs.height - 1,
    `${what}: blank below the rows`,
  );
}

/** How far the body can go — the bottom a tail is trying to sit at. */
function maxScroll(): number {
  return Math.max(
    0,
    bodyPane().contentHeight - retained(bodyPane()).abs.height,
  );
}

/**
 * The newest row is built, and all of it is in the pane.
 *
 * That is what a tail promises. Not `scrollY === maxScroll()`: in a measured
 * list the bottom moves for a reason that has nothing to do with the tail —
 * measuring a row *above* the viewport grows the content, and the scroll
 * offset absorbs the difference on purpose so that what is on screen does not
 * jump. The distance to the bottom grows; the view is exactly where it was.
 * Where nothing is ever measured — `rowHeight` declared — the exact bottom is
 * asserted instead.
 */
async function assertTailShows(what: string, position: number): Promise<void> {
  // Given a few frames, not one: with rows measured, reaching the newest row
  // takes as many passes as the heights around it take to settle, and a
  // loaded machine fits fewer of those into a fixed wait.
  let under = 0;
  for (let round = 0; round < 8; round++) {
    const drawn = rowNodes().map(retained);
    const last = drawn[drawn.length - 1];
    assert.ok(last, `${what}: nothing was built`);
    assert.strictEqual(
      Number(last.props['aria-posinset']),
      position,
      `${what}: the newest row is not the last one built`,
    );
    const pane = retained(bodyPane());
    assert.ok(
      last.abs.y >= pane.abs.y - 1,
      `${what}: the newest row starts above the pane`,
    );
    under = last.abs.y + last.abs.height - (pane.abs.y + pane.abs.height);
    if (under <= 1) return;
    await settle();
  }
  assert.fail(`${what}: the newest row is ${under}px below the fold`);
}

function lastDrawnPosition(): number {
  const drawn = rowNodes().map(retained);
  return Number(drawn[drawn.length - 1].props['aria-posinset']);
}

test('a tail reaches the newest row, however fast the rows arrive', async () => {
  const hooks: { append?: (n: number) => void } = {};
  await renderX11(h(Tail, { start: 300, hooks }));
  await settle();
  // the mount's own scroll counts: it is asked for before there is any
  // laid-out content to scroll through
  await assertTailShows('on mount', 300);

  // a burst: many updates in one frame, each one scrolling to its newest row
  for (let burst = 0; burst < 4; burst++) {
    await act(() => {
      for (let i = 0; i < 12; i++) hooks.append?.(4);
    });
    await settle();
    await assertTailShows(`burst ${burst}`, 300 + (burst + 1) * 48);
    assertCoversViewport(`burst ${burst}`);
  }
});

test('the slice follows the offset even when nothing said it moved', async () => {
  // One row at a time, with the newest row already mounted — so the reveal
  // resolves as a `scrollIntoView` inside layout, which fires no event. The
  // slice used to freeze there: `first` stopped moving, the rendered rows
  // piled up, and the newest rows stopped being built at all.
  const hooks: { append?: (n: number) => void } = {};
  // prefetch: 0 — the invariant here is that the slice *moves* rather than
  // grows, and the idle band exists precisely to keep rows behind the
  // viewport. Its own behaviour is asserted separately.
  await renderX11(h(Tail, { start: 300, hooks, rowHeight: 24, prefetch: 0 }));
  await settle();
  const firstDrawn = (): number =>
    Number(retained(rowNodes()[0]).props['aria-posinset']);
  const started = firstDrawn();
  const built = rowNodes().length;
  for (let i = 0; i < 8; i++) {
    await act(() => hooks.append?.(1));
    await settle();
  }
  assert.strictEqual(bodyPane().scrollY, maxScroll(), 'still pinned');
  assert.strictEqual(lastDrawnPosition(), 308, 'the newest row is built');
  assert.strictEqual(firstDrawn(), started + 8, 'the slice moved with it');
  assert.ok(
    rowNodes().length <= built + 1,
    `the slice grew instead of moving: ${built} → ${rowNodes().length}`,
  );
  assertCoversViewport('one row at a time');
});

test('a capped tail of unequal rows keeps the viewport full', async () => {
  // The buffer is capped, so rows drop off the front and the content height
  // *shrinks* — the container re-clamps its offset with nothing said about
  // it, and a slice built from the offset before that is drawn where the
  // viewport is not.
  const hooks: { append?: (n: number) => void } = {};
  await renderX11(h(Tail, { start: 400, cap: 400, hooks, wrap: true }));
  await settle();
  for (let burst = 0; burst < 6; burst++) {
    await act(() => {
      for (let i = 0; i < 6; i++) hooks.append?.(5);
    });
    await settle();
    assertCoversViewport(`capped burst ${burst}`);
    assert.strictEqual(
      lastDrawnPosition(),
      400,
      `capped burst ${burst}: the newest row is built`,
    );
  }
});

test('a row taller than the viewport is revealed by its top, once', async () => {
  // Neither edge of such a row can be brought into view without pushing the
  // other one out, and a reveal that keeps asking for both takes turns
  // forever. The top is the part worth showing, and reaching it settles it.
  const tall = Array.from(
    { length: 40 },
    (_, i) => `line ${i} of one row`,
  ).join(' ');
  const rows: File[] = many(400).map((f) =>
    f.id === 250 ? { ...f, name: tall } : f,
  );
  const ref = React.createRef<TableHandle<File>>();
  let scrolls = 0;
  await renderX11(
    h(
      'box',
      { style: { width: 240, height: 160, minHeight: 0 } },
      h(Table<File>, {
        ref,
        rows,
        virtual: true,
        columns: [
          {
            id: 'name',
            label: 'Name',
            render: (f: File) => h('text', { key: 't' }, f.name),
          },
        ],
        onScroll: () => {
          scrolls++;
        },
      } as TableProps<File>),
    ),
  );
  await settle();
  ref.current?.scrollToRow(250);
  await settle();
  // asked again, now that the row has been measured at its real height
  ref.current?.scrollToRow(250);
  // The reveal, the idle band measuring around it and the estimate
  // re-learning each move the offset for a while; what must never happen is
  // the alternation that goes on forever. So: wait for a whole idle stretch
  // with no scroll in it, boundedly, then hold it to staying quiet.
  let quiet = scrolls;
  let rounds = 0;
  for (; rounds < 10; rounds++) {
    await idle(200);
    if (scrolls === quiet) break;
    quiet = scrolls;
  }
  assert.ok(rounds < 10, 'the offset never went quiet');
  const at = bodyPane().scrollY;
  await idle(200);
  assert.strictEqual(bodyPane().scrollY, at, 'the offset is still moving');
  assert.strictEqual(scrolls, quiet, 'and it is still scrolling');
  const row = rowNodes()
    .map(retained)
    .find((n) => Number(n.props['aria-posinset']) === 251);
  assert.ok(row, 'the tall row is built');
  assert.strictEqual(
    row.abs.y,
    retained(bodyPane()).abs.y,
    'the row starts at the top of the pane',
  );
  assert.ok(
    row.abs.height > retained(bodyPane()).abs.height,
    'the row really is taller than the viewport',
  );
});

test('a scroll of the user’s own ends the tail rather than fighting it', async () => {
  const hooks: { append?: (n: number) => void } = {};
  await renderX11(h(Tail, { start: 300, hooks, rowHeight: 24 }));
  await settle();
  bodyPane().scrollTo({ y: 0 });
  await settle();
  assert.strictEqual(bodyPane().scrollY, 0, 'the user is at the top');
  assert.strictEqual(
    Number(retained(rowNodes()[0]).props['aria-posinset']),
    1,
    'and the first rows are the ones built',
  );
});

// --- the handle ------------------------------------------------------------

test('the handle selects, scrolls, walks keys, and reads the model', async () => {
  const ref = React.createRef<TableHandle<File>>();
  await mount({ rows: many(400), rowHeight: 24, ref }, 400, 220);
  await settle();
  const handle = ref.current;
  assert.ok(handle);

  assert.strictEqual(handle.rows().length, 400);
  assert.strictEqual(handle.rows()[0].id, 0);

  assert.strictEqual(handle.scrollToRow(399), true);
  await settle();
  assert.ok(bodyPane().scrollY > 8000, 'scrolled to the far end');
  assert.strictEqual(handle.scrollToRow('missing'), false);

  handle.select(5);
  await act();
  assert.strictEqual(handle.rows().find((r) => r.id === 5)?.index, 5);

  // a filter box above the table forwards the keys it does not use
  const took = handle.handleKey({ keysym: XK_DOWN } as KeyboardEvent);
  assert.strictEqual(took, true);
  const notOurs = handle.handleKey({
    keysym: 0x1234,
    key: 'x',
  } as KeyboardEvent);
  assert.strictEqual(notOurs, false);
});
