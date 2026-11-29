// Which of a document's elements take the keyboard's focus, and the order
// Tab reaches them in — the pure half, which needs no display.
//
// A document's focusable areas are of two kinds here, and the difference is
// who holds the focus. A form control has a real widget mounted beside the
// element, and the widget takes it (`widgets.ts`). Everything else — a link,
// a `<button>`, a `<summary>`, an element a `tabindex` makes focusable — is
// drawn by the document, and is reached through a **stop**: a box with no
// paint and no hit area, mounted over the element the way a widget is, that
// takes the focus in the window's focus order and tells the document it has
// it (`stops.ts`). So Tab goes from a link to a field to a button in the
// order the markup has them, into and out of the document as it goes through
// the rest of the window, and nothing of core's focus model is rebuilt here.
import {
  attr,
  flatChildrenOf,
  flatParentOf,
  implicitAnchorOf,
  isElement,
  isPopoverOpen,
  modalBlockerOf,
  tagOf,
  topLayerOf,
} from './dom.js';
import type { AnyNode, ChildNode, Element, ParentNode } from './dom.js';
import { formOwner, isDisabled, rootOf } from './form.js';

/** One of a document's focusable areas, in the order Tab reaches them. */
export interface FocusStop {
  element: Element;
  /**
   * Whether Tab reaches it: not where a negative `tabindex` keeps it to a
   * press, its label, `autofocus` or a script (HTML 6.6.3).
   */
  tabbable: boolean;
  /**
   * Whether a widget is mounted for it, which takes the focus itself: a form
   * control's. Otherwise the document draws it, and a stop takes the focus
   * for it.
   */
  widget: boolean;
}

/**
 * Whether an element's markup makes it a focusable area (HTML 6.6.3, and
 * what Chrome adds to it): a link, a control that is not disabled, a
 * details' summary, and anything with a `tabindex`. Whether it is rendered
 * — has a box, and is visible — is the caller's to ask.
 */
export function focusableElement(
  el: Element,
  tag: string = tagOf(el),
): boolean {
  switch (tag) {
    case 'a':
    case 'area':
      if (attr(el, 'href') !== undefined) return true;
      break;
    case 'input':
      if ((attr(el, 'type') ?? '').trim().toLowerCase() === 'hidden') {
        return false;
      }
    // fallthrough
    case 'button':
    case 'select':
    case 'textarea':
      // a disabled control is no focusable area, whatever its `tabindex`
      return !isDisabled(el);
    case 'summary':
      if (isSummaryOf(el)) return true;
      break;
  }
  // an editing host, which takes the keys it is typed in (HTML 6.8.1):
  // CodeMirror's content, focused by a press and typed into
  if (isEditingHost(el)) return true;
  // asked of every element a document builds a box for, so the attribute
  // is looked for before it is parsed
  return attr(el, 'tabindex') !== undefined && tabIndexOf(el) !== null;
}

/**
 * Whether an element is an editing host (HTML 6.8.1): its `contenteditable`
 * is true or `plaintext-only`, and its parent's is not, which makes the
 * parent the host.
 */
export function isEditingHost(el: Element): boolean {
  if (attr(el, 'contenteditable') === undefined || !isEditable(el)) {
    return false;
  }
  const parent = el.parent;
  return !isElement(parent) || !isEditable(parent);
}

/** Whether `contenteditable` makes an element editable, itself or by what
 *  it inherits. */
export function isEditable(el: Element): boolean {
  for (let at: Element | null = el; at;) {
    const value = attr(at, 'contenteditable');
    if (value !== undefined) {
      const v = value.trim().toLowerCase();
      if (v === '' || v === 'true' || v === 'plaintext-only') return true;
      if (v === 'false') return false;
    }
    const up: ParentNode | null = at.parent;
    at = isElement(up) ? up : null;
  }
  return false;
}

/**
 * An element's `tabindex`, by the rules for parsing integers (HTML
 * 2.3.4.1): white space, a sign, digits, and whatever follows them ignored.
 * Null where it has none, or one that is not a number.
 */
export function tabIndexOf(el: Element): number | null {
  const m = TABINDEX.exec(attr(el, 'tabindex') ?? '');
  return m ? Number(m[1]) : null;
}

const TABINDEX = /^[ \t\n\f\r]*([+-]?\d+)/;

/**
 * Whether a change of an element's `tabindex` from `was` leaves it what it
 * was among the focusable areas: a number before and after, or neither,
 * where the markup is what says. Not known, as a change that does not say
 * what it was.
 */
export function tabindexStays(
  el: Element,
  was: string | null | undefined,
): boolean {
  if (was === undefined) return false;
  return TABINDEX.test(was ?? '') === (tabIndexOf(el) !== null);
}

/**
 * Whether Tab reaches a focusable element: a negative `tabindex` takes it
 * out of the order and leaves it focusable. A positive one is read as zero
 * — where the element is — as a control's widget reads it (`tabOrder`,
 * widgets.ts): it would order a page's elements ahead of the application's
 * own, and the order between a document and the window around it is not the
 * document's to set.
 */
export function isTabbable(el: Element): boolean {
  const index = tabIndexOf(el);
  return index === null || index >= 0;
}

/** Whether a `<summary>` is its `<details>`' own: the first one in it,
 *  which shows while the details are closed and opens them. */
export function isSummaryOf(el: Element): boolean {
  const details = el.parent;
  if (!isElement(details) || tagOf(details) !== 'details') return false;
  for (const child of details.children) {
    if (isElement(child) && tagOf(child) === 'summary') return child === el;
  }
  return false;
}

/** Whether an element is `inert`, or inside one that is in the flat tree,
 *  or a modal dialog blocks it (`blockedByModal`): none of it is a
 *  focusable area, and nothing the pointer is on (HTML 6.3). The modal
 *  dialog that blocks the document escapes the `inert` of what is around
 *  it, and only its own and what is in it make it inert. */
export function isInert(el: Element): boolean {
  return inertTest()(el);
}

/**
 * `isInert`, as one function for the elements of one document that keeps
 * what it worked out: a hit test asks it of every box the point is in, and
 * each is the box around the last.
 */
export function inertTest(): (el: Element) => boolean {
  const memo = new Map<Element, boolean>();
  let blocker: Element | null | undefined;
  const of = (el: Element): boolean => {
    const known = memo.get(el);
    if (known !== undefined) return known;
    if (blocker === undefined) blocker = modalBlockerOf(el);
    let inert: boolean;
    if (attr(el, 'inert') !== undefined) inert = true;
    else if (el === blocker) inert = false;
    else {
      const up = flatParentOf(el);
      inert = up ? of(up) : blocker !== null;
    }
    memo.set(el, inert);
    return inert;
  };
  return of;
}

/**
 * The stop Tab goes to from `from`, forwards or back, or null where it runs
 * off the end of the document — which is where the window's own order takes
 * over.
 *
 * `from` need not be a stop. One a negative `tabindex` keeps out of the
 * order goes on from where it is, as a browser's does; and so does a place
 * that is no focusable area at all — where a press last landed, HTML's
 * sequential focus navigation starting point (6.6.4) — or the start or the
 * end of the document, given null. A place inside a stop, the text of a
 * link, goes on from that stop.
 */
export function stepFrom(
  stops: readonly FocusStop[],
  from: Element | null,
  backwards: boolean,
): FocusStop | null {
  const order = popoverOrder(stops);
  const passed = radiosPassed(stops);
  if (!from) {
    return walk(order, backwards ? order.length : -1, backwards, passed);
  }
  // the nearest stop around the place, itself included
  const index = new Map<Element, number>();
  order.forEach((s, i) => index.set(s.element, i));
  for (let at: Element | null = from; at; at = flatParentOf(at)) {
    const i = index.get(at);
    if (i !== undefined) return walk(order, i, backwards, passed);
  }
  // and else the first stop after it, by a binary search over the stops,
  // which are in the document's order, and from there in Tab's
  const lo = firstAfter(stops, (el) => precedes(el, from));
  if (lo === stops.length) {
    const end = backwards ? order.length : order.length - 1;
    return walk(order, end, backwards, passed);
  }
  const at = index.get(stops[lo].element)!;
  return walk(order, backwards ? at : at - 1, backwards, passed);
}

/** The index of the first stop `before` is false of, `before` holding of
 *  a run of them from the first, as the document's order has it. */
function firstAfter(
  stops: readonly FocusStop[],
  before: (el: Element) => boolean,
): number {
  let lo = 0;
  let hi = stops.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (before(stops[mid].element)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The stops in Tab's order (HTML 6.6.3): the document's, but for what a
 * showing popover with a popover invoker holds, which is a focus navigation
 * scope of its own, the popover first, and comes straight after its invoker
 * and what that holds, wherever the popover is in the document — an open
 * menu is the next stop after the button that opened it. The stops as they
 * are where no popover is so shown.
 */
function popoverOrder(stops: readonly FocusStop[]): readonly FocusStop[] {
  if (!stops.length) return stops;
  const owners = new Map<Element, Element>();
  for (const el of topLayerOf(stops[0].element)) {
    if (!isPopoverOpen(el)) continue;
    const invoker = implicitAnchorOf(el);
    if (!invoker || holds(el, invoker)) continue;
    owners.set(el, invoker);
  }
  if (!owners.size) return stops;
  /** The scope a node is in: the nearest owner around it, or the
   *  document's, null. */
  const scopeOf = (el: Element): Element | null => {
    for (let at: Element | null = el; at; at = flatParentOf(at)) {
      if (owners.has(at)) return at;
    }
    return null;
  };
  const own = new Map<Element | null, FocusStop[]>();
  for (const stop of stops) {
    const scope = scopeOf(stop.element);
    const list = own.get(scope);
    if (list) list.push(stop);
    else own.set(scope, [stop]);
  }
  // each owner is placed in the scope its invoker is in, before the first
  // stop that comes after the invoker and what it holds
  const placed = new Map<Element | null, { owner: Element; at: number }[]>();
  const rank = new Map<FocusStop, number>();
  stops.forEach((s, i) => rank.set(s, i));
  for (const [owner, invoker] of owners) {
    let parent = scopeOf(invoker);
    // a cycle of popovers that invoke one another has no place to be in
    for (let up = parent, n = 0; up; up = scopeOf(owners.get(up)!), n += 1) {
      if (up === owner || n > owners.size) {
        parent = null;
        break;
      }
    }
    const at = firstAfter(
      stops,
      (el) => el === invoker || precedes(el, invoker) || holds(invoker, el),
    );
    const list = placed.get(parent);
    if (list) list.push({ owner, at });
    else placed.set(parent, [{ owner, at }]);
  }
  for (const list of placed.values()) {
    list.sort((a, b) => a.at - b.at || (precedes(a.owner, b.owner) ? -1 : 1));
  }
  const out: FocusStop[] = [];
  const seen = new Set<Element | null>();
  const emit = (scope: Element | null): void => {
    if (seen.has(scope)) return;
    seen.add(scope);
    const mine = own.get(scope) ?? [];
    const children = placed.get(scope) ?? [];
    let c = 0;
    for (const stop of mine) {
      while (c < children.length && children[c].at <= rank.get(stop)!) {
        emit(children[c++].owner);
      }
      out.push(stop);
    }
    while (c < children.length) emit(children[c++].owner);
  };
  emit(null);
  // and any scope nothing reached, where it was
  if (out.length < stops.length) {
    const kept = new Set(out);
    for (const stop of stops) if (!kept.has(stop)) out.push(stop);
  }
  return out;
}

/** Whether `outer` is `inner` or holds it in the flat tree. */
function holds(outer: Element, inner: Element): boolean {
  for (let at: Element | null = inner; at; at = flatParentOf(at)) {
    if (at === outer) return true;
  }
  return false;
}

/** The next tabbable stop after index `at`, or before it, but for those
 *  `passed` has. */
function walk(
  stops: readonly FocusStop[],
  at: number,
  backwards: boolean,
  passed: ReadonlySet<FocusStop> | null = null,
): FocusStop | null {
  const step = backwards ? -1 : 1;
  for (let i = at + step; i >= 0 && i < stops.length; i += step) {
    if (stops[i].tabbable && !passed?.has(stops[i])) return stops[i];
  }
  return null;
}

/**
 * The radio buttons Tab passes over: a radio button group is one stop
 * (HTML 4.10.5.1.18), its checked button where that is a focusable area,
 * and else its first in tree order whichever way Tab goes, as Chromium
 * and Gecko have it. The arrow keys move in it. Null where no group has
 * more than one stop.
 */
function radiosPassed(stops: readonly FocusStop[]): Set<FocusStop> | null {
  let groups: Map<AnyNode, Map<string, FocusStop[]>> | null = null;
  for (const stop of stops) {
    const el = stop.element;
    if (tagOf(el) !== 'input' || !stop.tabbable) continue;
    if ((attr(el, 'type') ?? '').trim().toLowerCase() !== 'radio') continue;
    const name = attr(el, 'name');
    if (!name) continue;
    const owner: AnyNode = formOwner(el) ?? rootOf(el);
    groups ??= new Map();
    let byName = groups.get(owner);
    if (!byName) groups.set(owner, (byName = new Map()));
    const group = byName.get(name);
    if (group) group.push(stop);
    else byName.set(name, [stop]);
  }
  if (!groups) return null;
  let passed: Set<FocusStop> | null = null;
  for (const byName of groups.values()) {
    for (const group of byName.values()) {
      if (group.length < 2) continue;
      const chosen =
        group.find((s) => attr(s.element, 'checked') !== undefined) ?? group[0];
      passed ??= new Set();
      for (const stop of group) if (stop !== chosen) passed.add(stop);
    }
  }
  return passed;
}

/** Whether `a` comes before `b` in the flat tree's order, which is the
 *  stops' — around it, or ahead of it. */
function precedes(a: Element, b: Element): boolean {
  if (a === b) return false;
  const chain = (el: Element): ParentNode[] => {
    const out: ParentNode[] = [];
    let at: ParentNode | null = el;
    for (let up = flatParentOf(el); up; up = flatParentOf(up)) {
      out.push(at!);
      at = up;
    }
    // and from the top of the flat tree, the document's
    for (; at; at = at.parent) out.push(at);
    return out.reverse();
  };
  const above = chain(a);
  const below = chain(b);
  let i = 0;
  while (i < above.length && i < below.length && above[i] === below[i]) i += 1;
  // one around the other
  if (i === above.length) return true;
  if (i === below.length || i === 0) return false;
  const siblings = flatChildrenOf(above[i - 1]);
  return (
    siblings.indexOf(above[i] as ChildNode) <
    siblings.indexOf(below[i] as ChildNode)
  );
}
