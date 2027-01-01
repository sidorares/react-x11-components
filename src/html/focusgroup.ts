// The `focusgroup` attribute: a set of focusable descendants one Tab stop
// reaches and the arrow keys move between (HTML's focusgroup, the Open UI
// scoped focusgroup explainer) — the pure half, which needs no display.
//
// An element is a focusgroup's owner where its attribute names a behavior;
// a focusable area is an item of the nearest owner around it, unless an
// element between says `none`, which opts what it holds out. What an inner
// owner holds is its own and not the outer one's; the inner owner, where it
// takes the focus itself, is an item of the outer.
//
// Tab reaches one item of each **segment**: a run of the owner's items with
// nothing focusable between them that is not one of its items. So an
// opted-out subtree, a nested focusgroup's items and an item that takes the
// arrow keys itself — a text field, a radio button, a scroller — each cut
// the owner's items into segments, as Chromium cuts them. The arrow keys go
// through all of the owner's items, whatever segment they are in.
import { attr, flatParentOf, inTopLayer, isElement, tagOf } from './dom.js';
import type { Element } from './dom.js';
import { isEditable } from './focus.js';
import type { FocusStop } from './focus.js';

/** A focusgroup behavior, which says the axes, the wrapping and the roles
 *  it has unless a modifier says otherwise. */
export type FocusGroupBehavior =
  | 'toolbar'
  | 'tablist'
  | 'radiogroup'
  | 'listbox'
  | 'menu'
  | 'menubar'
  | 'feed'
  | 'grid';

/** What a focusgroup owner's attribute comes to. */
export interface FocusGroup {
  behavior: FocusGroupBehavior;
  /** Whether the arrow keys of the inline axis move in it. */
  inline: boolean;
  /** Whether the arrow keys of the block axis move in it. */
  block: boolean;
  /** Whether a step past the last item goes to the first. */
  wrap: boolean;
  /** Whether Tab comes back to the item that last had the focus. */
  memory: boolean;
  /** A grid's edges: what a step past a row's end and a column's does. */
  edges?: { inline: GridEdge; block: GridEdge };
}

/** What a step past the last cell of a row, or a column, goes to: nothing,
 *  the first of the same one, or the first of the next one. */
export type GridEdge = 'hard' | 'wrap' | 'flow';

/** Which elements with the attribute are laid out as tables, as the box
 *  builder finds them: a grid's rows and columns are a table's. */
const TABLES = new WeakSet<Element>();

/** Note whether an element with a `focusgroup` is laid out as a table. */
export function noteFocusGroupTable(el: Element, table: boolean): void {
  if (table) TABLES.add(el);
  else TABLES.delete(el);
}

/** Each behavior's axes and wrapping, with no modifier. */
const DEFAULTS: Record<
  FocusGroupBehavior,
  { inline: boolean; block: boolean; wrap: boolean }
> = {
  toolbar: { inline: true, block: false, wrap: false },
  tablist: { inline: true, block: false, wrap: true },
  radiogroup: { inline: true, block: true, wrap: true },
  listbox: { inline: false, block: true, wrap: false },
  menu: { inline: false, block: true, wrap: true },
  menubar: { inline: true, block: false, wrap: true },
  feed: { inline: false, block: true, wrap: false },
  grid: { inline: true, block: true, wrap: false },
};

/** The tokens the attribute takes (`focusGroup.supports()`). */
export const FOCUSGROUP_TOKENS: readonly string[] = [
  'toolbar',
  'tablist',
  'radiogroup',
  'listbox',
  'menu',
  'menubar',
  'wrap',
  'nowrap',
  'inline',
  'block',
  'nomemory',
  'none',
  'feed',
  'grid',
  'itemcontrols',
  'noitemcontrols',
  'manual',
  'rowwrap',
  'colwrap',
  'flow',
  'rowflow',
  'colflow',
];

/** The role an owner with none of its own takes, by its behavior. */
export const OWNER_ROLES: Record<FocusGroupBehavior, string> = {
  toolbar: 'toolbar',
  tablist: 'tablist',
  radiogroup: 'radiogroup',
  listbox: 'listbox',
  menu: 'menu',
  menubar: 'menubar',
  feed: 'feed',
  grid: 'grid',
};

/** The role an item with none of its own takes in an owner whose role is
 *  its behavior's; a toolbar's and a grid's items keep theirs. */
export const ITEM_ROLES: Partial<Record<FocusGroupBehavior, string>> = {
  tablist: 'tab',
  radiogroup: 'radio',
  listbox: 'option',
  menu: 'menuitem',
  menubar: 'menuitem',
  feed: 'article',
};

function tokensOf(el: Element): string[] | null {
  const value = attr(el, 'focusgroup');
  if (value === undefined) return null;
  return value
    .toLowerCase()
    .split(/[\t\n\f\r ]+/)
    .filter(Boolean);
}

/** Whether an element's attribute opts what it holds out of the focusgroup
 *  around it: `none`, among whatever else it says. */
export function optsOut(el: Element): boolean {
  return tokensOf(el)?.includes('none') ?? false;
}

/**
 * The focusgroup an element owns, or null where its attribute names no
 * behavior or says `none`. The first token that is a behavior is the
 * behavior, wherever it stands; the modifiers say the axes — `inline`,
 * `block`, both, or the behavior's where neither is given — and `wrap`,
 * `nowrap` and `nomemory` the rest. A grid is a table's alone, whose arrow
 * keys go along its rows and its columns (`gridStep`).
 */
export function focusGroupOf(el: Element): FocusGroup | null {
  const tokens = tokensOf(el);
  if (!tokens || tokens.includes('none')) return null;
  const behavior = tokens.find((t): t is FocusGroupBehavior =>
    Object.prototype.hasOwnProperty.call(DEFAULTS, t),
  );
  if (!behavior) return null;
  if (behavior === 'grid') {
    if (!TABLES.has(el)) return null;
    return {
      behavior,
      inline: true,
      block: true,
      wrap: false,
      memory: !tokens.includes('nomemory'),
      edges: {
        inline: gridEdge(tokens, 'row'),
        block: gridEdge(tokens, 'col'),
      },
    };
  }
  const base = DEFAULTS[behavior];
  const inline = tokens.includes('inline');
  const block = tokens.includes('block');
  const axes = inline || block ? { inline, block } : base;
  // a feed's edges are hard, whatever it says
  const wrap =
    behavior === 'feed'
      ? false
      : tokens.includes('wrap')
        ? true
        : tokens.includes('nowrap')
          ? false
          : base.wrap;
  return {
    behavior,
    inline: axes.inline,
    block: axes.block,
    wrap,
    memory: !tokens.includes('nomemory'),
  };
}

/** What a grid's modifiers make of a row's end or a column's: `wrap` and
 *  `flow` of both, `rowwrap` and its kin of one. Two that disagree leave
 *  it hard. */
function gridEdge(tokens: readonly string[], line: 'row' | 'col'): GridEdge {
  const has = (word: string) =>
    tokens.includes(word) || tokens.includes(line + word);
  const said = [has('wrap'), has('flow'), tokens.includes('nowrap')];
  if (said.filter(Boolean).length !== 1) return 'hard';
  return said[0] ? 'wrap' : said[1] ? 'flow' : 'hard';
}

/** A cell of a grid: where it is in the table, and how far it spans. */
export interface GridCell {
  element: Element;
  row: number;
  column: number;
  rowSpan: number;
  colSpan: number;
}

/**
 * The item an arrow key moves the focus to in a grid: the next cell along
 * the row, or down the column, `from` starts in that has an item, over the
 * places with no cell and the cells with none. Past the end it goes by the
 * grid's edge. `itemIn` is a cell's item, or null.
 */
export function gridStep(
  cells: readonly GridCell[],
  from: GridCell,
  axis: 'inline' | 'block',
  forward: boolean,
  edge: GridEdge,
  itemIn: (cell: GridCell) => Element | null,
): Element | null {
  const along = axis === 'inline';
  const places = new Map<string, GridCell>();
  let rows = 0;
  let columns = 0;
  for (const cell of cells) {
    rows = Math.max(rows, cell.row + cell.rowSpan);
    columns = Math.max(columns, cell.column + cell.colSpan);
    for (let r = 0; r < cell.rowSpan; r += 1) {
      for (let c = 0; c < cell.colSpan; c += 1) {
        places.set(`${cell.row + r},${cell.column + c}`, cell);
      }
    }
  }
  const length = along ? columns : rows;
  const lines = along ? rows : columns;
  let line = along ? from.row : from.column;
  let at = along ? from.column : from.row;
  if (forward) at += along ? from.colSpan : from.rowSpan;
  else at -= 1;
  for (let left = length * (lines + 1); left > 0; left -= 1) {
    if (at < 0 || at >= length) {
      if (edge === 'hard') return null;
      if (edge === 'flow') line = (line + (forward ? 1 : lines - 1)) % lines;
      at = forward ? 0 : length - 1;
    }
    const cell = places.get(along ? `${line},${at}` : `${at},${line}`);
    if (cell === from && edge === 'wrap') return null;
    const item = cell && cell !== from ? itemIn(cell) : null;
    if (item) return item;
    at += forward ? 1 : -1;
  }
  return null;
}

/**
 * The owner whose item an element is, or null: the nearest element around
 * it in the flat tree that owns a focusgroup, unless one between, or the
 * element itself, opts out first. Nothing in the top layer is an item of
 * an owner outside it.
 */
export function focusGroupOwnerOf(
  el: Element,
  memo?: Map<Element, Element | null>,
): Element | null {
  if (optsOut(el) || inTopLayer(el)) return null;
  const walked: Element[] = [];
  let found: Element | null = null;
  for (let at = flatParentOf(el); at; at = flatParentOf(at)) {
    const known = memo?.get(at);
    if (known !== undefined) {
      found = known;
      break;
    }
    walked.push(at);
    if (optsOut(at)) break;
    if (focusGroupOf(at)) {
      found = at;
      break;
    }
    if (inTopLayer(at)) break;
  }
  // what each element walked through hands its own items
  if (memo) {
    for (const at of walked) {
      memo.set(
        at,
        focusGroupOf(at) ? at : optsOut(at) || inTopLayer(at) ? null : found,
      );
    }
  }
  return found;
}

/** The axis and the direction an arrow key goes in a focusgroup, by its
 *  writing mode and its direction. */
export interface FlowOf {
  vertical: boolean;
  /** A vertical flow whose lines go left to right (`vertical-lr`). */
  lr: boolean;
  rtl: boolean;
}

export type ArrowKey = 'left' | 'right' | 'up' | 'down';

/** Which axis an arrow key goes along in a flow, and whether forward. */
export function arrowStep(
  key: ArrowKey,
  flow: FlowOf,
): { axis: 'inline' | 'block'; forward: boolean } {
  const horizontal = key === 'left' || key === 'right';
  if (!flow.vertical) {
    if (horizontal) {
      const forward = key === 'right' ? !flow.rtl : flow.rtl;
      return { axis: 'inline', forward };
    }
    return { axis: 'block', forward: key === 'down' };
  }
  if (horizontal) {
    const forward = key === 'right' ? flow.lr : !flow.lr;
    return { axis: 'block', forward };
  }
  const forward = key === 'down' ? !flow.rtl : flow.rtl;
  return { axis: 'inline', forward };
}

const TEXT_INPUTS = new Set([
  'button',
  'submit',
  'reset',
  'image',
  'checkbox',
  'color',
  'file',
  'hidden',
]);

/**
 * Whether an item takes the arrow keys itself, so a focusgroup moves no
 * focus from it: a field, a drop-down, a radio button, whose group the
 * arrows step through, and what can be edited. `scrolls` says, for a
 * scroller, which physical axes it scrolls along: one takes only that
 * axis's keys.
 */
export function takesArrows(
  el: Element,
  key: ArrowKey,
  scrolls: { x: boolean; y: boolean } | null,
): boolean {
  const tag = tagOf(el);
  if (tag === 'input') {
    const type = (attr(el, 'type') ?? '').trim().toLowerCase();
    if (!TEXT_INPUTS.has(type)) return true;
  }
  if (tag === 'textarea' || tag === 'select') return true;
  if (isEditable(el)) return true;
  if (scrolls) {
    const horizontal = key === 'left' || key === 'right';
    if (horizontal ? scrolls.x : scrolls.y) return true;
  }
  return false;
}

/** Whether an item takes the arrow keys of an axis whatever its scroll. */
function ownsArrows(el: Element): boolean {
  return takesArrows(el, 'left', null) || takesArrows(el, 'up', null);
}

/** Where the item that last had the focus in each owner is kept. */
const MEMORY = new WeakMap<Element, Element>();

/** Note that an element took the focus, which an owner with memory comes
 *  back to at the next Tab into its segment. */
export function noteFocusGroupFocus(el: Element | null): void {
  if (!el || !isElement(el)) return;
  const owner = focusGroupOwnerOf(el);
  if (owner) MEMORY.set(owner, el);
}

/** What Tab and the arrow keys need of a document's focusgroups. */
export interface FocusGroups {
  /** Each stop's owner, for those that are items. */
  owners: Map<FocusStop, Element>;
  /** The stops Tab passes over, given where the focus is. */
  passed: Set<FocusStop>;
}

/**
 * The stops Tab passes over in a document's focusgroups: of each segment,
 * all but the one it enters at — the stop Tab comes from where that is in
 * the segment, else the item that last had the focus, where the owner keeps
 * one, else the first with `focusgroupstart`, else the first. Null where no
 * stop is an item.
 *
 * `passedAlready` is what Tab passes over anyway — a radio button group's
 * other buttons — which is no entry. `from` is the stop Tab goes from.
 */
export function focusGroupsOf(
  stops: readonly FocusStop[],
  from: Element | null,
  passedAlready: ReadonlySet<FocusStop> | null,
): FocusGroups | null {
  const memo = new Map<Element, Element | null>();
  const owners = new Map<FocusStop, Element>();
  // a stop's owner, and for every stop, each owner around it in the flat
  // tree, which a stop that is no item of one cuts its segments
  for (const stop of stops) {
    const owner = focusGroupOwnerOf(stop.element, memo);
    if (owner) owners.set(stop, owner);
  }
  if (!owners.size) return null;
  const passed = new Set<FocusStop>();
  const reachable = (s: FocusStop) => s.tabbable && !passedAlready?.has(s);
  // the owners each stop is inside, items or not
  const around = (stop: FocusStop): Element[] => {
    const out: Element[] = [];
    for (let at = flatParentOf(stop.element); at; at = flatParentOf(at)) {
      if (focusGroupOf(at)) out.push(at);
    }
    return out;
  };
  // the open segment of each owner, closed by a stop inside it that is no
  // item of it
  const open = new Map<Element, FocusStop[]>();
  const close = (owner: Element): void => {
    const segment = open.get(owner);
    if (!segment) return;
    open.delete(owner);
    let entry: FocusStop | undefined = segment.find((s) => s.element === from);
    const group = focusGroupOf(owner);
    if (!entry && group?.memory) {
      const kept = MEMORY.get(owner);
      entry = segment.find((s) => s.element === kept && reachable(s));
    }
    entry ??= segment.find(
      (s) => attr(s.element, 'focusgroupstart') !== undefined && reachable(s),
    );
    entry ??= segment.find(reachable);
    // from an item that takes the arrow keys itself, Tab goes to the items
    // beside it, which those keys cannot reach from there
    const beside = new Set<FocusStop | undefined>([entry]);
    if (entry && entry.element === from && ownsArrows(entry.element)) {
      const items = segment.filter((s) => s === entry || reachable(s));
      const at = items.indexOf(entry);
      beside.add(items[at - 1]).add(items[at + 1]);
    }
    for (const s of segment) if (!beside.has(s)) passed.add(s);
  };
  for (const stop of stops) {
    const owner = owners.get(stop);
    for (const outer of around(stop)) {
      if (outer !== owner) close(outer);
    }
    if (!owner) continue;
    let segment = open.get(owner);
    if (!segment) open.set(owner, (segment = []));
    segment.push(stop);
  }
  for (const owner of [...open.keys()]) close(owner);
  return { owners, passed };
}

/**
 * The stop an arrow key moves the focus to from `from`, an item of
 * `owner`: the next or the previous of the owner's items Tab could reach,
 * in the document's order, wrapping where the owner does; or the first or
 * the last, for Home and End. Null where it moves nowhere.
 */
export function focusGroupStep(
  stops: readonly FocusStop[],
  groups: FocusGroups,
  from: FocusStop,
  move: 'forward' | 'backward' | 'first' | 'last',
  passedAlready: ReadonlySet<FocusStop> | null,
): FocusStop | null {
  const owner = groups.owners.get(from);
  if (!owner) return null;
  const group = focusGroupOf(owner);
  if (!group) return null;
  const items = stops.filter(
    (s) =>
      groups.owners.get(s) === owner &&
      (s === from || (s.tabbable && !passedAlready?.has(s))),
  );
  if (move === 'first' || move === 'last') {
    const to = move === 'first' ? items[0] : items[items.length - 1];
    return to && to !== from ? to : null;
  }
  const at = items.indexOf(from);
  let next = move === 'forward' ? at + 1 : at - 1;
  if (next < 0 || next >= items.length) {
    if (!group.wrap) return null;
    next = (next + items.length) % items.length;
  }
  const to = items[next];
  return to && to !== from ? to : null;
}
