// A grid's lines by number and by name (CSS Grid 1, 8.3): what a grid
// item's placement properties come to as line indices. Shared by the
// placement of the grid's items (`css-grid.ts`) and by the grid area an
// absolutely positioned box takes for its containing block (`block.ts`),
// which must read a name as the placement does.
import type { GridAreas, GridLine, SubgridNames } from '../css/style.js';

/** One axis of a grid: how many tracks its explicit grid has, and which of
 *  its lines — from 0, before the first track — carry each name. And where
 *  each name came from, which a subgrid of the grid inherits them by (CSS
 *  Grid 2, 9): the names its lines are given, a group a line, and its
 *  named areas' first and last lines on the axis. */
export interface GridLines {
  tracks: number;
  named: Map<string, number[]>;
  names: readonly (readonly string[])[];
  areas: readonly AreaSpan[];
  /** How many implicit tracks come before the explicit grid (CSS Grid 1,
   *  7.5), which every line here is counted past: the explicit grid's
   *  first line is `lead` (`withLead`). */
  lead?: number;
}

/** A grid's lines with `lead` implicit tracks before its explicit grid:
 *  each line, its names and its areas' moved on by as many. */
export function withLead(lines: GridLines, lead: number): GridLines {
  if (lead <= 0) return lines;
  const names: (readonly string[])[] = [];
  for (let i = 0; i < lead; i += 1) names.push([]);
  names.push(...lines.names);
  const named = new Map<string, number[]>();
  for (const [name, list] of lines.named) {
    named.set(
      name,
      list.map((l) => l + lead),
    );
  }
  return {
    tracks: lines.tracks,
    named,
    names,
    areas: lines.areas.map(([name, a, b]) => [name, a + lead, b + lead]),
    lead: (lines.lead ?? 0) + lead,
  };
}

/** A named area's lines on one axis: its name, and its start and end. */
type AreaSpan = readonly [string, number, number];

/**
 * An axis's lines from the names its track list gives them, and those
 * `grid-template-areas` gives the edges of its areas: `a-start` and
 * `a-end` (7.3.2). `names[i]` is the line before track `i`.
 */
export function gridLines(
  tracks: number,
  names: readonly (readonly string[])[],
  areas: GridAreas | null,
  axis: 'rows' | 'columns',
): GridLines {
  return linesNamed(tracks, names, areaSpans(areas, axis));
}

/**
 * A subgrid's lines on an axis it takes from its parent grid, which are
 * the parent's from `from` across `span` tracks (CSS Grid 2, 9): each with
 * the names its parent's line is given and the names the subgrid gives it,
 * those `own` lists as far as there are lines; and the edges of the
 * parent's named areas that overlap it, an area it only partly overlaps
 * ending, or starting, at its edge — and of its own named areas, which
 * may lie past its last line and place an item there for it to be pulled
 * back from.
 */
export function subgridLines(
  parent: GridLines,
  from: number,
  span: number,
  own: SubgridNames | undefined,
  ownAreas: GridAreas | null,
  axis: 'rows' | 'columns',
  flipped = false,
): GridLines {
  const lines = span + 1;
  const local = subgridNames(own, lines);
  // a subgrid whose columns run the other way has the parent's lines over
  // its span the other way round (CSS Grid 2, 9)
  const parentLine = (l: number) => from + (flipped ? span - l : l);
  const names: string[][] = [];
  for (let l = 0; l < lines; l += 1) {
    names.push([...(parent.names[parentLine(l)] ?? []), ...local[l]]);
  }
  const areas: AreaSpan[] = [];
  for (const [name, start, end] of parent.areas) {
    if (start >= from + span || end <= from) continue;
    const a = Math.max(start, from) - from;
    const b = Math.min(end, from + span) - from;
    areas.push(flipped ? [name, span - b, span - a] : [name, a, b]);
  }
  areas.push(...areaSpans(ownAreas, axis));
  return linesNamed(span, names, areas);
}

/**
 * A subgrid's own line names (CSS Grid 2, 7.2), a group for each of its
 * `lines`: the groups it lists, in order, a `repeat(auto-fill, …)` among
 * them as many times as there are lines for once the rest have theirs (7.2.3.2), and no
 * further than its last line.
 */
export function subgridNames(
  own: SubgridNames | undefined,
  lines: number,
): string[][] {
  const out: string[][] = [];
  if (own) {
    out.push(...own.names);
    if (own.fill) {
      const unit = own.fill.names.length;
      const room = lines - own.names.length - own.fill.after.length;
      const times = Math.max(0, Math.floor(room / unit));
      for (let i = 0; i < times; i += 1) out.push(...own.fill.names);
      out.push(...own.fill.after);
    }
  }
  out.length = Math.min(out.length, lines);
  while (out.length < lines) out.push([]);
  return out;
}

/** The named areas' lines on an axis. */
function areaSpans(
  areas: GridAreas | null,
  axis: 'rows' | 'columns',
): AreaSpan[] {
  const out: AreaSpan[] = [];
  if (areas) {
    for (const [name, area] of areas.areas) {
      out.push([name, area[axis][0], area[axis][1]]);
    }
  }
  return out;
}

function linesNamed(
  tracks: number,
  names: readonly (readonly string[])[],
  areas: readonly AreaSpan[],
): GridLines {
  const named = new Map<string, number[]>();
  const add = (name: string, line: number) => {
    const list = named.get(name);
    if (!list) named.set(name, [line]);
    else if (!list.includes(line)) list.push(line);
  };
  names.forEach((group, line) => {
    for (const name of group) add(name, line);
  });
  for (const [name, start, end] of areas) {
    add(`${name}-start`, start);
    add(`${name}-end`, end);
  }
  for (const list of named.values()) list.sort((a, b) => a - b);
  return { tracks, named, names, areas };
}

/**
 * The `n`th line named `name` from the start of the explicit grid, or from
 * its end where `n` is negative: where there are not so many, the implicit
 * lines past that end all count as having the name (8.3).
 */
export function namedLine(lines: GridLines, name: string, n: number): number {
  const list = lines.named.get(name) ?? [];
  if (n > 0) {
    return n <= list.length
      ? list[n - 1]
      : (lines.lead ?? 0) + lines.tracks + (n - list.length);
  }
  const k = -n;
  return k <= list.length
    ? list[list.length - k]
    : (lines.lead ?? 0) - (k - list.length);
}

/**
 * The line a placement property names, or null for `auto` and a span. A
 * name alone is the edge of the area of that name, the first line called
 * `<name>-start` or `<name>-end`, and else the first line called `<name>`.
 */
export function lineOf(
  lines: GridLines,
  line: GridLine,
  side: 'start' | 'end',
): number | null {
  if (!line || 'span' in line) return null;
  if ('line' in line) {
    if (line.name !== undefined) return namedLine(lines, line.name, line.line);
    const lead = lines.lead ?? 0;
    return line.line > 0
      ? lead + line.line - 1
      : lead + lines.tracks + 1 + line.line;
  }
  const edge = lines.named.get(`${line.name}-${side}`);
  if (edge?.length) return edge[0];
  return namedLine(lines, line.name, 1);
}

/**
 * Where a span of a name ends, counting `count` lines of that name on from
 * `from` (forward) or back from it: the implicit lines past the grid's
 * ends all count as having the name.
 */
export function spanToName(
  lines: GridLines,
  name: string,
  count: number,
  from: number,
  forward: boolean,
): number {
  const list = lines.named.get(name) ?? [];
  if (forward) {
    const after = list.filter((l) => l > from);
    if (count <= after.length) return after[count - 1];
    return (
      Math.max(from, (lines.lead ?? 0) + lines.tracks) + (count - after.length)
    );
  }
  const before = list.filter((l) => l < from);
  if (count <= before.length) return before[before.length - count];
  return Math.min(from, lines.lead ?? 0) - (count - before.length);
}

/**
 * An item's start line and how many tracks it spans on one axis (8.3.1):
 * the start null where the auto placement is to find it. Two lines the
 * wrong way round are swapped, and one line twice spans a track; a span of
 * a name with nothing to count it from spans one.
 */
export function placement(
  start: GridLine,
  end: GridLine,
  lines: GridLines,
  /** Whether a line before the first may be answered, as a negative
   *  start, where the grid makes implicit tracks there (`withLead`). */
  before = false,
): [number | null, number] {
  let from = lineOf(lines, start, 'start');
  let to = lineOf(lines, end, 'end');
  const spanOf = (l: GridLine) => (l && 'span' in l ? l : null);
  if (from !== null && to !== null) {
    if (to < from) [from, to] = [to, from];
    if (to === from) to = from + 1;
  } else if (from !== null) {
    const s = spanOf(end);
    to =
      s?.name !== undefined
        ? spanToName(lines, s.name, s.span, from, true)
        : from + (s?.span ?? 1);
  } else if (to !== null) {
    const s = spanOf(start);
    from =
      s?.name !== undefined
        ? spanToName(lines, s.name, s.span, to, false)
        : to - (s?.span ?? 1);
  } else {
    const s = spanOf(start) ?? spanOf(end);
    return [null, s && s.name === undefined ? Math.min(s.span, LAST_LINE) : 1];
  }
  // the grid here has no tracks before its first line
  if (from < 0 && !before) {
    to = Math.max(1, to + -from);
    from = 0;
  }
  // and none past line 10000, counted from the explicit grid's first, where
  // Gecko and Blink clamp a grid's lines (CSS Grid 2, 7.10), an area past
  // it its last track: a line of 2^31, which a calculation comes to, was as
  // many tracks, and no array holds them (WPT's css-grid/computed-grid-column,
  // `calc(1e100)`)
  const last = (lines.lead ?? 0) + LAST_LINE;
  if (to > last) {
    to = last;
    from = Math.min(from, to - 1);
  }
  return [from, Math.max(1, to - from)];
}

/** The last line a grid has, as an index from its explicit grid's first:
 *  line 10000. */
const LAST_LINE = 9999;
