// A table's grid: which rows it has, and which slot of them each cell
// takes. Shared by the table layout, which sizes the columns, and the
// collapsing border model, which resolves the borders along every edge of
// the grid — the two have to agree on where a cell is.
import { AUTO, isPct } from '../css/values.js';
import { MATH_ROLES } from './math-boxes.js';
import { COLUMN_PIECES } from './boxes.js';
import type { Box } from './boxes.js';

export interface Cell {
  box: Box;
  row: number;
  column: number;
  colSpan: number;
  rowSpan: number;
  /** That it spanned columns which were merged into one (`mergeColumns`):
   *  its width is still shared out as a spanning cell's, and sets no
   *  width for the column it is in. */
  spans?: boolean;
}

/** A table's rows in order, with the row group each is in, and its
 *  captions. */
export interface TableRows {
  rows: Box[];
  /** Per row, the row group it is in, or null for a row of the table's
   *  own. */
  groups: (Box | null)[];
  captions: Box[];
}

/**
 * A table's rows in the order they are drawn: a header group's first,
 * wherever it stands, and a footer group's last (CSS 2.1 17.2) — HTML 4
 * put `<tfoot>` before `<tbody>`, and a document that did would draw its
 * totals mid-table. Only the first of each is set apart; any other is a
 * body group.
 */
export function rowsOf(table: Box): TableRows {
  const rows: Box[] = [];
  const groups: (Box | null)[] = [];
  const captions: Box[] = [];
  let header: Box | null = null;
  let footer: Box | null = null;
  for (const child of table.children) {
    if (child.kind !== 'table-row-group') continue;
    const display = child.style.display;
    if (display === 'table-header-group') header ??= child;
    else if (display === 'table-footer-group') footer ??= child;
  }
  const take = (group: Box): void => {
    for (const row of group.children) {
      if (row.kind !== 'table-row') continue;
      rows.push(row);
      groups.push(group);
    }
  };
  if (header) take(header);
  for (const child of table.children) {
    if (child.kind === 'table-caption') captions.push(child);
    else if (child.kind === 'table-row-group') {
      if (child !== header && child !== footer) take(child);
    } else if (child.kind === 'table-row') {
      rows.push(child);
      groups.push(null);
    }
  }
  if (footer) take(footer);
  return { rows, groups, captions };
}

/** A table's rows, as `rowsOf` gives them, and its grid. */
export interface TableGrid extends TableRows {
  cells: Cell[];
  columnCount: number;
  /** Per column, the column box it is in, or null. */
  columnBoxes: (Box | null)[];
  /** Per column, the column group it is in, or null. */
  columnGroups: (Box | null)[];
  /** Each column's edges as the last layout had them, from the table's left. */
  lines?: { left: number[]; right: number[] };
}

const GRIDS = new WeakMap<Box, TableGrid>();

/**
 * A table's rows and grid, worked out once per box tree: they come from the
 * markup alone — a restyle builds the boxes again — while the layout asks
 * on every pass, at every width a resize goes through, and the collapsing
 * border model asks too.
 */
export function tableGrid(table: Box): TableGrid {
  let grid = GRIDS.get(table);
  if (!grid) {
    const rows = rowsOf(table);
    const cells = gridOf(rows.rows, rows.groups);
    // a column a `<col>` or a `<colgroup>` defines is one of the grid's,
    // whether or not a cell starts in it (CSS Tables 3, dimensioning the
    // row/column grid)
    const reached = cells.columnCount;
    // a table with no rows is empty, and has none of them either (CSS
    // Tables 3, the table layout algorithm's step 3B; css-tables/html5-
    // table-formatting-1)
    if (rows.rows.length) {
      cells.columnCount = Math.max(reached, definedColumns(table));
    }
    let { column, group } = columnsOf(table, cells.columnCount);
    // — but in an auto layout one no cell starts in is merged into the one
    // before it, unless a column box or group defines it (CSS Tables 3, the
    // grid's second step), as the engines merge it
    if (!fixedByStyle(table.style)) {
      ({ column, group } = mergeColumns(cells, reached, column, group));
    }
    if (table.style.direction === 'rtl') {
      // A table right to left has its first column at the right (CSS 2.1
      // 17.2). The grid is turned round once, here, so the layout, the
      // collapsing borders and the column backgrounds, which all read it
      // from the left, agree about where a cell is.
      const count = cells.columnCount;
      for (const cell of cells.cells) {
        cell.column = count - cell.column - cell.colSpan;
      }
      column.reverse();
      group.reverse();
    }
    grid = {
      ...rows,
      ...cells,
      columnBoxes: column,
      columnGroups: group,
    };
    GRIDS.set(table, grid);
  }
  return grid;
}

/**
 * A column's or a column group's box, as CSS Tables 3's bounding box
 * assignment has it: across its columns, from the left of the cells that
 * start in its first to the right of those that end in its last, and down
 * from the top of the first row to the bottom of the last, in the
 * coordinates the cells were laid out in. Where no cell starts or ends
 * there, inside one that spans it, it is the column's own edge. With no part, the whole grid's. What paints a column's background
 * and what measures a `<col>` both ask this.
 */
export function columnArea(
  part: Box | null,
  layer: (Box | null)[] | null,
  rows: Box[],
  cells: Cell[],
): { x: number; y: number; width: number; height: number } | null {
  let first = 0;
  let last = 0;
  if (part && layer) {
    first = layer.indexOf(part);
    last = layer.lastIndexOf(part);
  } else {
    for (const cell of cells) {
      last = Math.max(last, cell.column + cell.colSpan - 1);
    }
  }
  let left = Infinity;
  let right = -Infinity;
  for (const cell of cells) {
    if (cell.column === first) left = Math.min(left, cell.box.x);
    if (cell.column + cell.colSpan - 1 === last) {
      right = Math.max(right, cell.box.x + cell.box.width);
    }
  }
  const table = part && tableAround(part);
  const lines = table ? GRIDS.get(table)?.lines : undefined;
  if (table && lines) {
    if (left === Infinity) left = table.x + lines.left[first];
    if (right === -Infinity) right = table.x + lines.right[last];
  }
  if (!(right > left)) return null;
  const top = rows.length ? rows[0].y : 0;
  const end = rows.length ? rows[rows.length - 1] : null;
  const bottom = end ? end.y + end.height : 0;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** The table a column or a column group is of. */
function tableAround(part: Box): Box | null {
  const group = part.parent?.style.display === 'table-column-group';
  const table = group ? part.parent!.parent : part.parent;
  return table?.kind === 'table' ? table : null;
}

/** The box a `<col>` or a `<colgroup>` measures as (`columnArea`), or null
 *  for any other box, or one in no table. */
export function columnPartArea(
  box: Box,
): { x: number; y: number; width: number; height: number } | null {
  const display = box.style.display;
  const group = display === 'table-column-group';
  if (!group && display !== 'table-column') return null;
  let table = box.parent;
  if (table?.style.display === 'table-column-group') table = table.parent;
  if (table?.kind !== 'table') return null;
  const grid = tableGrid(table);
  const layer = group ? grid.columnGroups : grid.columnBoxes;
  const first = layer.indexOf(box);
  if (first < 0) return null;
  const area = columnArea(box, layer, grid.rows, grid.cells);
  if (area) return area;
  // one that starts or ends inside a cell that spans past it has no cell to
  // say where: the columns themselves do (WPT's css-tables/
  // col-offsetwidth-span-starting-inside-spanning-cell)
  const columns = COLUMNS.get(table);
  const from = columns?.[first];
  const to = columns?.[layer.lastIndexOf(box)];
  const top = grid.rows[0];
  const end = grid.rows[grid.rows.length - 1];
  if (!from || !to || !top || !end) return null;
  return {
    x: table.x + from.left,
    y: top.y,
    width: to.right - from.left,
    height: end.y + end.height - top.y,
  };
}

/** Where each column of a table is across it, from its left edge, as its
 *  last layout set them. */
const COLUMNS = new WeakMap<Box, { left: number; right: number }[]>();
export function noteColumns(
  table: Box,
  columns: { left: number; right: number }[],
): void {
  COLUMNS.set(table, columns);
}

/**
 * The boxes a `<col>` or a `<colgroup>` measures as where columns cut its
 * table, one a piece of the table (CSSOM View 6.1's fragments; WPT's
 * css-multicol/getclientrects-005): across its columns as its cells are
 * set in each piece, and down the rows in that piece. Null where the
 * table's rows are in one piece, or for any other box.
 */
export function columnPartPieces(
  box: Box,
): { x: number; y: number; width: number; height: number }[] | null {
  const display = box.style.display;
  const group = display === 'table-column-group';
  if (!group && display !== 'table-column') return null;
  let table = box.parent;
  if (table?.style.display === 'table-column-group') table = table.parent;
  if (table?.kind !== 'table') return null;
  const grid = tableGrid(table);
  const layer = group ? grid.columnGroups : grid.columnBoxes;
  const first = layer.indexOf(box);
  const last = layer.lastIndexOf(box);
  if (first < 0) return null;
  const rectsOf = (b: Box) =>
    COLUMN_PIECES.get(b) ?? [
      { x: b.x, y: b.y, width: b.width, height: b.height },
    ];
  // where the column starts and ends across a row, from its cells' first
  // pieces and their rows'
  let left = NaN;
  let right = NaN;
  for (const cell of grid.cells) {
    const row = grid.rows[cell.row];
    if (!row) continue;
    const at = rectsOf(cell.box)[0];
    const from = rectsOf(row)[0];
    if (cell.column === first && Number.isNaN(left)) left = at.x - from.x;
    if (cell.column + cell.colSpan - 1 === last && Number.isNaN(right)) {
      right = at.x + at.width - from.x;
    }
  }
  if (!(right > left)) return null;
  // the rows' pieces by the column of the multicol each is in
  const pieces = new Map<number, { x: number; top: number; bottom: number }>();
  for (const row of grid.rows) {
    for (const r of rectsOf(row)) {
      const key = Math.round(r.x);
      const at = pieces.get(key);
      if (at) {
        at.top = Math.min(at.top, r.y);
        at.bottom = Math.max(at.bottom, r.y + r.height);
      } else pieces.set(key, { x: r.x, top: r.y, bottom: r.y + r.height });
    }
  }
  if (pieces.size < 2) return null;
  return [...pieces.values()].map((p) => ({
    x: p.x + left,
    y: p.top,
    width: right - left,
    height: p.bottom - p.top,
  }));
}

/**
 * Assign every cell a row and a column, honouring `colspan` and `rowspan`.
 * The occupancy grid is what makes a `rowspan` in an earlier row push a
 * later row's cells to the right, which is the bug every naive table
 * renderer ships with. A cell spans no further down than the last row of
 * its row group, which is where `rowspan="0"` takes it (HTML 4.9.11,
 * 4.9.12): `groups` is the row group each row is in, as `rowsOf` has them.
 */
export function gridOf(
  rows: Box[],
  groups: readonly (Box | null)[] = [],
): { cells: Cell[]; columnCount: number } {
  const cells: Cell[] = [];
  const occupied: boolean[][] = [];
  let columnCount = 0;

  const mark = (r: number, c: number): void => {
    (occupied[r] ??= [])[c] = true;
  };
  const taken = (r: number, c: number): boolean => occupied[r]?.[c] === true;

  // the row after the last of the row group being read
  let groupEnd = 0;
  for (let r = 0; r < rows.length; r += 1) {
    if (r >= groupEnd) {
      groupEnd = r + 1;
      while (groupEnd < rows.length && groups[groupEnd] === groups[r]) {
        groupEnd += 1;
      }
    }
    let c = 0;
    for (const box of rows[r].children) {
      if (box.kind !== 'table-cell') continue;
      while (taken(r, c)) c += 1;
      // a MathML cell spans by `columnspan` (MathML Core, 3.5.3)
      const colSpan = Math.max(
        1,
        spanAttr(
          box,
          MATH_ROLES.get(box) === 'cell' ? 'columnspan' : 'colspan',
        ),
      );
      const rowSpan = Math.min(rowSpanAttr(box) || Infinity, groupEnd - r);
      cells.push({ box, row: r, column: c, colSpan, rowSpan });
      for (let dr = 0; dr < rowSpan; dr += 1) {
        for (let dc = 0; dc < colSpan; dc += 1) mark(r + dr, c + dc);
      }
      c += colSpan;
      columnCount = Math.max(columnCount, c);
    }
  }
  return { cells, columnCount };
}

export function spanAttr(box: Box, name: string): number {
  const raw = box.el?.attribs?.[name];
  if (!raw) return 1;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 1000) : 1;
}

/** A cell's `rowspan` as HTML reads it: 0 for a cell that runs to the end
 *  of its row group, and 1 where the attribute is no number. */
function rowSpanAttr(box: Box): number {
  const raw = box.el?.attribs?.rowspan;
  if (!raw) return 1;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 65534) : 1;
}

/** Whether a table's style lays it out fixed: `table-layout: fixed` with a
 *  width other than `auto` and `max-content` (CSS Tables 3, 3.9.3). */
function fixedByStyle(style: Box['style']): boolean {
  if (style.tableLayout !== 'fixed') return false;
  if (style.width !== AUTO || style.widthSize) return true;
  const keyword = style.widthKeyword;
  return keyword !== null && keyword !== 'max-content';
}

/**
 * The grid with the columns merged that no cell starts in: each goes into
 * the column kept before it, and a cell that spans it spans one column
 * fewer, still shared out as a spanning cell (`Cell.spans`). Every cell
 * starts in a column kept, so none is lost. One a column box or group
 * defines is kept where a cell reaches it (css-tables/html5-table-
 * formatting-3), and past every cell only where it sets a width other than
 * 0 (column-track-merging, html5-table-formatting-2), as the engines have
 * it. `reached` is how many columns the cells reach.
 */
function mergeColumns(
  grid: { cells: Cell[]; columnCount: number },
  reached: number,
  column: (Box | null)[],
  group: (Box | null)[],
): { column: (Box | null)[]; group: (Box | null)[] } {
  const count = grid.columnCount;
  const kept: boolean[] = new Array<boolean>(count).fill(false);
  for (const cell of grid.cells) kept[cell.column] = true;
  for (let c = 0; c < count; c += 1) {
    if (kept[c]) continue;
    const part = column[c] ?? group[c];
    if (!part) continue;
    if (c < reached) {
      kept[c] = true;
      continue;
    }
    const width = part.style.width;
    if (width === AUTO) continue;
    kept[c] =
      typeof width === 'number' ? width > 0 : isPct(width) && width.pct > 0;
  }
  if (kept.every(Boolean)) return { column, group };
  // where each column goes: the kept column at or before it
  const to: number[] = new Array<number>(count);
  let at = -1;
  for (let c = 0; c < count; c += 1) {
    if (kept[c]) at += 1;
    to[c] = Math.max(0, at);
  }
  for (const cell of grid.cells) {
    const last = Math.min(count - 1, cell.column + cell.colSpan - 1);
    if (cell.colSpan > 1) cell.spans = true;
    cell.column = to[cell.column];
    cell.colSpan = to[last] - cell.column + 1;
  }
  grid.columnCount = at + 1;
  return {
    column: column.filter((_, c) => kept[c]),
    group: group.filter((_, c) => kept[c]),
  };
}

/** How many columns a table's column boxes and column groups define: each
 *  `<col>`'s span, and a group's with no `<col>` in it. */
function definedColumns(table: Box): number {
  let count = 0;
  for (const child of table.children) {
    const display = child.style.display;
    if (display === 'table-column') count += spanAttr(child, 'span');
    else if (display === 'table-column-group') {
      let columns = 0;
      for (const c of child.children) {
        if (c.style.display === 'table-column') {
          columns += spanAttr(c, 'span');
        }
      }
      count += columns || spanAttr(child, 'span');
    }
  }
  return count;
}

/** Which column box and column group each column of the grid is in. */
function columnsOf(
  table: Box,
  count: number,
): { column: (Box | null)[]; group: (Box | null)[] } {
  const column: (Box | null)[] = new Array<Box | null>(count).fill(null);
  const group: (Box | null)[] = new Array<Box | null>(count).fill(null);
  let at = 0;
  const place = (box: Box | null, owner: Box | null, span: number): void => {
    for (let i = 0; i < span && at < count; i += 1, at += 1) {
      column[at] = box;
      group[at] = owner;
    }
  };
  for (const child of table.children) {
    if (at >= count) break;
    const display = child.style.display;
    if (display === 'table-column') {
      place(child, null, spanAttr(child, 'span'));
    } else if (display === 'table-column-group') {
      const columns = child.children.filter(
        (c) => c.style.display === 'table-column',
      );
      if (!columns.length) place(null, child, spanAttr(child, 'span'));
      for (const c of columns) place(c, child, spanAttr(c, 'span'));
    }
  }
  return { column, group };
}
