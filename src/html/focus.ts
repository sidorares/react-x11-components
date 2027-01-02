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
  HTML_NAMESPACE,
  NON_RENDERED,
  SVG_NS,
  ShadowRoot,
  attr,
  documentAround,
  isFullscreen,
  isModal,
  isRootElement,
  BASE_SELECTS,
  baseListBoxOf,
  baseSelectOf,
  elementsIn,
  flatChildrenOf,
  flatParentOf,
  implicitAnchorOf,
  isElement,
  isDropDown,
  isPickerOpen,
  isPopoverOpen,
  modalBlockerOf,
  mutationGeneration,
  namespaceOf,
  shadowRootAround,
  shadowRootOf,
  tagOf,
  topLayerOf,
  treeGeneration,
  showsMediaControls,
  hasEditContext,
} from './dom.js';
import { INTERACTIVITY } from './css/passive-properties.js';
import type { AnyNode, ChildNode, Element, ParentNode } from './dom.js';
import {
  formOwner,
  isDisabled,
  isFormAssociated,
  optionDisabled,
  rootOf,
} from './form.js';
import { focusGroupOwnerOf, focusGroupsOf } from './focusgroup.js';
import { readingFlowContainer } from './reading.js';
import {
  aheadOfScroller,
  markerPlace,
  standInIndex,
} from './marker-stand-ins.js';

/**
 * A place in the flat tree no element stands at: before `next` among what
 * `parent` holds, or after all of it where `next` is null. The sequential
 * focus navigation starting point is one once the element it was is taken
 * out (`HtmlViewNode.startingPoint`), as a live range's boundary is.
 */
export interface FocusPlace {
  parent: Element;
  next: ChildNode | null;
}

/** Whether a starting point is a place rather than an element. */
export function isPlace(at: Element | FocusPlace): at is FocusPlace {
  return !isElement(at as unknown as AnyNode);
}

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
      // a drawing's link may be in SVG 1.1's words (SVG 2, 16.1.5)
      if (
        el.attribs['xlink:href'] !== undefined &&
        namespaceOf(el) === SVG_NS
      ) {
        return true;
      }
      break;
    case 'input':
      if ((attr(el, 'type') ?? '').trim().toLowerCase() === 'hidden') {
        return false;
      }
    // fallthrough
    case 'button':
      // a customizable drop-down's own button is inert (HTML 4.10.7): the
      // select is what the focus is on
      if (isSelectButton(el)) return false;
    // fallthrough
    case 'select':
    case 'textarea':
      // a customizable list box's options take the focus, and it has none
      // but by a `tabindex`
      if (
        tag === 'select' &&
        BASE_SELECTS.has(el) &&
        !isDropDown(el) &&
        attr(el, 'tabindex') === undefined
      ) {
        return false;
      }
      // a disabled control is no focusable area, whatever its `tabindex`
      return !isDisabled(el);
    case 'summary':
      if (isSummaryOf(el)) return true;
      break;
    case 'svg':
      // the root of an SVG document is, in a frame or not (SVG 2, 15.6)
      if (isRootElement(el) && namespaceOf(el) === SVG_NS) return true;
      break;
    case 'details':
      // for the summary the user agent gives one that has none
      if (!hasSummary(el)) return true;
      break;
    case 'audio':
    case 'video':
      if (showsMediaControls(el, tag)) return true;
      break;
    case 'option': {
      // an option of a customizable drop-down is a focusable area while
      // its picker is open (HTML 4.10.7, customizable select), as the
      // keys that walk the picker move the focus from one to the next; and
      // one of a customizable list box is while that is not disabled
      const select = baseSelectOf(el);
      if (
        select &&
        (isDropDown(select) ? isPickerOpen(select) : !isDisabled(select))
      ) {
        return !optionDisabled(el);
      }
      break;
    }
  }
  // a form-associated custom element is a control, which disabled is no
  // focusable area either (HTML 6.6.2)
  if (isFormAssociated(el) && isDisabled(el)) return false;
  // an editing host, which takes the keys it is typed in (HTML 6.8.1):
  // CodeMirror's content, focused by a press and typed into
  if (isEditingHost(el)) return true;
  // asked of every element a document builds a box for, so the attribute
  // is looked for before it is parsed
  return attr(el, 'tabindex') !== undefined && tabIndexOf(el) !== null;
}

/**
 * The focusable areas an inline drawing holds, in its order: a link, and
 * anything with a `tabindex` (SVG 2, 15.6). None of them has a box of the
 * document's, and whether each is rendered is the caller's to ask. What a
 * `<foreignObject>` holds is HTML, and none of these.
 */
export function drawnFocusables(svg: Element): readonly Element[] {
  const at = `${mutationGeneration()}|${treeGeneration()}`;
  const kept = DRAWN_FOCUSABLES.get(svg);
  if (kept?.at === at) return kept.found;
  const found: Element[] = [];
  const walk = (el: Element): void => {
    for (const child of el.children) {
      if (!isElement(child)) continue;
      const attribs = child.attribs;
      if (
        (attribs.tabindex !== undefined ||
          attribs.href !== undefined ||
          attribs['xlink:href'] !== undefined) &&
        focusableElement(child)
      ) {
        found.push(child);
      }
      if (tagOf(child).toLowerCase() !== 'foreignobject') walk(child);
    }
  };
  walk(svg);
  DRAWN_FOCUSABLES.set(svg, { at, found });
  return found;
}

const DRAWN_FOCUSABLES = new WeakMap<
  Element,
  { at: string; found: readonly Element[] }
>();

/**
 * A shadow host's focus delegate (HTML 6.6.3, "focus delegate"), as a press
 * on the host asks for it: what in its shadow tree is `autofocus` first,
 * then the first focusable area in tree order, a host in it that delegates
 * its own standing for what it delegates to. Its slotted children are the
 * host's and no part of its tree. Null where its root keeps its focus, or
 * nothing in it takes the focus. `shown` says whether an element is
 * rendered and not inert, which only the view knows.
 */
export function focusDelegateOf(
  host: Element,
  shown: (el: Element) => boolean,
): Element | null {
  const root = shadowRootOf(host);
  if (!root?.delegatesFocus) return null;
  const areaOf = (el: Element): Element | null =>
    focusableElement(el) && shown(el) ? el : focusDelegateOf(el, shown);
  const elements = [...elementsIn(root, NON_RENDERED)];
  for (const el of elements) {
    if (attr(el, 'autofocus') === undefined) continue;
    const area = areaOf(el);
    if (area) return area;
  }
  for (const el of elements) {
    const area = areaOf(el);
    if (area) return area;
  }
  return null;
}

/** Whether `node` is `el` or in it, through the shadow trees between. */
export function shadowIncludingInclusiveAncestor(
  el: Element,
  node: Element,
): boolean {
  for (let at: AnyNode | null = node; at;) {
    if (at === el) return true;
    const parent: AnyNode | null = at.parent;
    at = parent instanceof ShadowRoot ? parent.host : parent;
  }
  return false;
}

/**
 * Whether an element is an editing host (HTML 6.8.1): its `contenteditable`
 * is true or `plaintext-only`, and its parent's is not, which makes the
 * parent the host.
 */
export function isEditingHost(el: Element): boolean {
  if (
    (attr(el, 'contenteditable') === undefined && !hasEditContext(el)) ||
    !isEditable(el)
  ) {
    return false;
  }
  const parent = el.parent;
  return !isElement(parent) || !isEditable(parent);
}

/** Whether `contenteditable` makes an element editable, itself or by what
 *  it inherits. */
export function isEditable(el: Element): boolean {
  for (let at: Element | null = el; at;) {
    if (hasEditContext(at)) return true;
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
 * out of the order and leaves it focusable. A positive one orders it within
 * the document, where Tab is the document's (`tabOrder`, `stepFrom`), and is
 * read as zero by the window's order, as a control's widget reads it
 * (`tabOrder` in widgets.ts): it would order a page's elements ahead of the
 * application's own, and the order between a document and the window around
 * it is not the document's to set.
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

/** Whether a `<details>` has a summary of its own; one with none is given
 *  "Details" by the user agent (HTML 4.11.1). */
export function hasSummary(details: Element): boolean {
  return details.children.some(
    (child) => isElement(child) && tagOf(child) === 'summary',
  );
}

/** Whether a button is the one a customizable drop-down shows, its first
 *  child (HTML 4.10.7). */
function isSelectButton(el: Element): boolean {
  const select = el.parent;
  return (
    !!select &&
    isElement(select) &&
    BASE_SELECTS.has(select) &&
    isDropDown(select) &&
    select.children.find(isElement) === el
  );
}

/** What reads the `interactivity` a document's styles set on an element
 *  itself, by the document, from the view that draws it. */
const INTERACTIVITY_READERS = new WeakMap<
  AnyNode,
  (el: Element) => string | undefined
>();

export function readInteractivity(
  document: AnyNode,
  read: (el: Element) => string | undefined,
): void {
  INTERACTIVITY_READERS.set(document, read);
}

/** What makes an element inert or not by itself: its `inert` attribute, over
 *  the `interactivity` its styles set; undefined where its parent says. */
function ownInteractivity(el: Element): string | undefined {
  // HTML's attribute, which a formula's or a drawing's element has none of
  if (attr(el, 'inert') !== undefined && namespaceOf(el) === HTML_NAMESPACE) {
    return 'inert';
  }
  if (!INTERACTIVITY.set) return undefined;
  const document = documentAround(el);
  return document ? INTERACTIVITY_READERS.get(document)?.(el) : undefined;
}

/** Whether an element an `interactivity: auto` is set on is inert all the
 *  same, for an `inert` attribute around it: that is HTML's (6.3), and the
 *  property takes back only the property's, though it computes to `auto`, as
 *  in Blink (WPT's inert-node-is-uneditable). */
function attributeInert(el: Element): boolean {
  for (let at: Element | null = el; at; at = flatParentOf(at)) {
    if (attr(at, 'inert') !== undefined && namespaceOf(at) === HTML_NAMESPACE) {
      return true;
    }
    if (isModal(at) || isFullscreen(at)) return false;
  }
  return false;
}

/** An element's computed `interactivity`, `auto` or `inert`, which a modal
 *  dialog and the fullscreen element start at `auto` (CSS UI 4, 6.3). */
export function interactivityOf(el: Element): string {
  for (let at: Element | null = el; at; at = flatParentOf(at)) {
    const own = ownInteractivity(at);
    if (own) return own;
    if (isModal(at) || isFullscreen(at)) return 'auto';
  }
  return 'auto';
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
    const own = ownInteractivity(el);
    if (own === 'inert') inert = true;
    // in an inert element but not inert itself, which what blocks the
    // document still makes it from outside
    else if (own) {
      inert = (blocker !== null && !holds(blocker, el)) || attributeInert(el);
    } else if (el === blocker) inert = false;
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
  from: Element | FocusPlace | null,
  backwards: boolean,
): FocusStop | null {
  const { order, skipped } = tabOrder(stops);
  let passed = radiosPassed(stops);
  if (skipped) {
    // from inside a host with a negative tabindex, Tab goes through what
    // that host holds before it leaves it, as Chromium has it: only what
    // is outside the scope the start is in is passed over
    const inside = from && !isPlace(from) ? negativeOwnerOf(from) : null;
    for (const stop of skipped) {
      if (inside && holds(inside, stop.element)) continue;
      // and a focusgroup's items are its own, whatever host inside it they
      // are in: Tab enters it at one of them
      const owner = focusGroupOwnerOf(stop.element);
      const host = owner && negativeOwnerOf(stop.element);
      if (host && host !== owner && holds(owner, host)) continue;
      (passed ??= new Set()).add(stop);
    }
  }
  // a focusgroup's segments are a stop each (`focusgroup.ts`)
  const groups = focusGroupsOf(
    stops,
    from && !isPlace(from) ? from : null,
    passed,
  );
  if (groups?.passed.size) {
    passed ??= new Set();
    for (const stop of groups.passed) passed.add(stop);
  }
  if (!from) {
    return walk(order, backwards ? order.length : -1, backwards, passed);
  }
  // the nearest stop around the place, itself included
  const index = new Map<Element, number>();
  order.forEach((s, i) => index.set(s.element, i));
  const place = isPlace(from) ? from : null;
  const around = place ? place.parent : (from as Element);
  for (let at: Element | null = around; at; at = flatParentOf(at)) {
    const i = index.get(at);
    if (i === undefined) continue;
    if (at === from || place) return walk(order, i, backwards, passed);
    // a point inside a stop goes on from where it is in it: past what of
    // the stop's own comes before it, and back to the last of that, never
    // to the stop itself, which would hold Shift+Tab where it is
    let p = i;
    while (
      p + 1 < order.length &&
      holds(at, order[p + 1].element) &&
      precedes(order[p + 1].element, from as Element)
    ) {
      p += 1;
    }
    if (!backwards) return walk(order, p, false, passed);
    const past = new Set(passed ?? []);
    past.add(order[i]);
    return walk(order, p + 1, true, past);
  }
  // and else the first stop after it, by a binary search over the stops,
  // which are in the document's order, and from there in Tab's: after a
  // place, what is at it or after it, and before it, all it follows
  const lo = firstAfter(stops, (el) =>
    !place
      ? precedes(el, from as Element)
      : place.next
        ? precedes(el, place.next)
        : precedes(el, place.parent) || holds(place.parent, el),
  );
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
 * The stops in Tab's order, and those of them it passes over (HTML 6.6.3,
 * the flattened tabindex-ordered focus navigation scope).
 *
 * A document is a tree of focus navigation scopes: its own, one for each
 * shadow host, one for each `<slot>` of a shadow tree — what a slot takes,
 * or its fallback — and one for a showing popover with a popover invoker.
 * Within a scope, what has a positive `tabindex` comes first, by its value
 * and then the flat tree's order, and the rest in the flat tree's order; a
 * scope's owner stands among its parent scope's items by its own `tabindex`,
 * a host or a slot with none at 0, and what it holds follows straight after
 * it. A popover is the exception, placed straight after its invoker,
 * before what the invoker holds and wherever the popover is in the
 * document — an open menu is the next stop after the button that opened it
 * (whatwg/html#12871). An invoker that is no stop has it after all it
 * holds.
 *
 * What an owner with a negative `tabindex` holds is in the order, where a
 * place inside it is found, and Tab passes over all of it; so it does over a
 * host that delegates its focus, which Tab goes into and not onto.
 */
export function tabOrder(stops: readonly FocusStop[]): {
  order: readonly FocusStop[];
  skipped: Set<FocusStop> | null;
} {
  if (!stops.length) return { order: stops, skipped: null };
  // the popovers that are scopes, each by its invoker
  const popovers = new Map<Element, Element>();
  for (const el of topLayerOf(stops[0].element)) {
    if (!isPopoverOpen(el)) continue;
    const invoker = implicitAnchorOf(el);
    if (!invoker || holds(el, invoker)) continue;
    popovers.set(el, invoker);
  }
  /** Whether an element owns a scope of its own: a host, or a slot of a
   *  shadow tree, but for one a reading flow container holds, whose
   *  assigned elements are the container's items and go in its reading
   *  order (HTML 6.6.3; CSS Display 4, 4.1). */
  const ownsScope = (el: Element): boolean =>
    shadowRootOf(el) !== null ||
    (el.name === 'slot' && shadowRootAround(el) !== null && !inReadingFlow(el));
  // the plain case, kept as cheap as it was: no scope but the document's,
  // and no positive tabindex
  let scoped = popovers.size > 0;
  if (!scoped) {
    for (const stop of stops) {
      const el = stop.element;
      if ((tabIndexOf(el) ?? 0) > 0) {
        scoped = true;
        break;
      }
      for (let at = flatParentOf(el); at; at = flatParentOf(at)) {
        if (ownsScope(at)) {
          scoped = true;
          break;
        }
      }
      if (scoped) break;
      if (shadowRootOf(el)?.delegatesFocus) {
        scoped = true;
        break;
      }
    }
  }
  if (!scoped) return { order: stops, skipped: null };

  /** A reading flow container and each of its items are scopes too, which a
   *  positive tabindex orders nothing outside, and nor does an item's among
   *  the others (CSS Display 4, 4.1). Where none is positive the stops are
   *  in that order already. */
  const inFlow = (el: Element): boolean =>
    readingFlowContainer(el) || (el.name !== 'slot' && inReadingFlow(el));
  /** An element's tabindex among what is in its scope. */
  const indexIn = (el: Element): number => {
    const index = tabIndexOf(el) ?? 0;
    return index > 0 && inReadingFlow(el) ? 0 : index;
  };
  /** The scope an element is in: the nearest owner around it in the flat
   *  tree — a popover being in its own — or the document's, null. */
  const scopeOf = (el: Element): Element | null => {
    if (popovers.has(el)) return el;
    for (let at = flatParentOf(el); at; at = flatParentOf(at)) {
      if (popovers.has(at) || ownsScope(at) || inFlow(at)) return at;
    }
    return null;
  };
  const rank = new Map<Element, number>();
  stops.forEach((s, i) => rank.set(s.element, i));
  /** Where an element stands among the stops in the flat tree's order:
   *  its own rank, or just before the first stop after it. */
  const placeOf = (el: Element): number =>
    rank.get(el) ?? firstAfter(stops, (s) => precedes(s, el)) - 0.5;

  interface Item {
    element: Element;
    stop: FocusStop | null;
    index: number;
    place: number;
  }
  const items = new Map<Element | null, Item[]>();
  const listed = new Set<Element>();
  /** The popovers each invoker that is a stop leads to, emitted straight
   *  after it and before what it holds (whatwg/html#12871). */
  const invoked = new Map<Element, Element[]>();
  const add = (scope: Element | null, item: Item): void => {
    const list = items.get(scope);
    if (list) list.push(item);
    else items.set(scope, [item]);
  };
  /** Lists an owner in the scope it is in, and the owners around it. */
  const addOwner = (owner: Element, first: number): void => {
    for (let at: Element | null = owner; at && !listed.has(at);) {
      listed.add(at);
      const invoker = popovers.get(at);
      if (invoker && rank.has(invoker)) {
        // straight after its invoker, which leads to it before what the
        // invoker holds, a shadow tree's or its children
        const list = invoked.get(invoker);
        if (list) list.push(at);
        else invoked.set(invoker, [at]);
        at = scopeOf(invoker);
        continue;
      }
      if (invoker) {
        // after an invoker that is no stop and what that holds, by the
        // invoker's tabindex
        const parent = scopeOf(invoker);
        const after = firstAfter(
          stops,
          (s) => s === invoker || precedes(s, invoker) || holds(invoker, s),
        );
        add(parent, {
          element: at,
          stop: null,
          index: tabIndexOf(invoker) ?? 0,
          place: after - 0.25,
        });
        at = parent;
        continue;
      }
      const parent = scopeOf(at);
      if (!rank.has(at)) {
        // a reading flow's comes where the first stop in it does, which the
        // tree's order says nothing of
        const flows = inFlow(at) && !ownsScope(at);
        add(parent, {
          element: at,
          stop: null,
          index: flows ? Math.max(0, indexIn(at)) : indexIn(at),
          place: flows ? first - 0.5 : placeOf(at),
        });
      }
      at = parent;
    }
  };
  for (const stop of stops) {
    const el = stop.element;
    // a showing popover leads its own scope; anything else is in the scope
    // around it
    const scope = popovers.has(el) ? el : scopeOf(el);
    add(scope, {
      element: el,
      stop,
      index: indexIn(el),
      place: popovers.has(el) ? -Infinity : rank.get(el)!,
    });
    if (scope) addOwner(scope, rank.get(el)!);
  }
  for (const [scope, list] of items) {
    list.sort((a, b) => {
      const ap = a.index > 0;
      const bp = b.index > 0;
      if (ap !== bp) return ap ? -1 : 1;
      if (ap && a.index !== b.index) return a.index - b.index;
      return a.place - b.place;
    });
    // a scope's owner out of the order, a host of a negative tabindex,
    // goes just before the first item after it in tree order that is in
    // it, so that Tab from inside it goes there, as Chromium has it, and
    // not to the scope's end; a stop of a negative tabindex stays where it
    // was, among what is not positive
    const owned = (item: Item): boolean =>
      item.index < 0 && (!item.stop || ownsScope(item.element));
    if (!list.some(owned)) continue;
    const inOrder = list.filter((item) => !owned(item));
    const out = inOrder.slice();
    for (const item of list) {
      if (!owned(item)) continue;
      let next: Item | null = null;
      for (const other of inOrder) {
        if (
          other.index >= 0 &&
          other.place > item.place &&
          (!next || other.place < next.place)
        ) {
          next = other;
        }
      }
      const at = next ? out.indexOf(next) : out.length;
      out.splice(at, 0, item);
    }
    items.set(scope, out);
  }

  const out: FocusStop[] = [];
  let skipped: Set<FocusStop> | null = null;
  const seen = new Set<Element | null>();
  const emit = (scope: Element | null, passing: boolean): void => {
    if (seen.has(scope)) return;
    seen.add(scope);
    for (const item of items.get(scope) ?? []) {
      const el = item.element;
      if (item.stop) {
        out.push(item.stop);
        if (passing || shadowRootOf(el)?.delegatesFocus) {
          (skipped ??= new Set()).add(item.stop);
        }
        for (const popover of invoked.get(el) ?? []) emit(popover, passing);
      }
      if (el !== scope && items.has(el)) {
        const closed = ownsScope(el) || popovers.has(el) || !inFlow(el);
        emit(el, passing || (closed && item.index < 0));
      }
    }
  };
  emit(null, false);
  // and any stop nothing reached, where it was
  if (out.length < stops.length) {
    const kept = new Set(out);
    for (const stop of stops) if (!kept.has(stop)) out.push(stop);
  }
  return { order: out, skipped };
}

/** The nearest shadow host around an element, in the flat tree, whose
 *  negative tabindex keeps what it holds out of Tab's order. */
function negativeOwnerOf(el: Element): Element | null {
  for (let at = flatParentOf(el); at; at = flatParentOf(at)) {
    if (shadowRootOf(at) && (tabIndexOf(at) ?? 0) < 0) return at;
  }
  return null;
}

/** Whether an element's parent in the flat tree is a reading flow
 *  container (`readingFlowContainer`). */
function inReadingFlow(el: Element): boolean {
  const parent = flatParentOf(el);
  return !!parent && isElement(parent) && readingFlowContainer(parent);
}

/** Whether `outer` is `inner` or holds it in the flat tree. */
export function holds(outer: Element, inner: Element): boolean {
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
 * and Gecko have it. The arrow keys move in it. So is a customizable list
 * box: its first selected option, or else its first. Null where no group
 * has more than one stop.
 */
export function radiosPassed(
  stops: readonly FocusStop[],
): Set<FocusStop> | null {
  let groups: Map<AnyNode, Map<string, FocusStop[]>> | null = null;
  for (const stop of stops) {
    const el = stop.element;
    const tag = tagOf(el);
    if (tag === 'option' && stop.tabbable) {
      const list = baseListBoxOf(el);
      if (!list) continue;
      groups ??= new Map();
      const options = groups.get(list)?.get('');
      if (options) options.push(stop);
      else groups.set(list, new Map([['', [stop]]]));
      continue;
    }
    if (tag !== 'input' || !stop.tabbable) continue;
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
        group.find(
          (s) =>
            attr(s.element, 'checked') !== undefined ||
            attr(s.element, 'selected') !== undefined,
        ) ?? group[0];
      passed ??= new Set();
      for (const stop of group) if (stop !== chosen) passed.add(stop);
    }
  }
  return passed;
}

/** Whether `a` comes before `b` in the flat tree's order, which is the
 *  stops' — around it, or ahead of it. */
export function precedes(a: Element, b: ChildNode): boolean {
  if (a === b) return false;
  const chain = (el: ChildNode): ParentNode[] => {
    const out: ParentNode[] = [];
    let at: ParentNode | null = el as ParentNode;
    for (let up = flatParentOf(el); up; up = flatParentOf(up)) {
      out.push(at!);
      at = up;
    }
    // and from the top of the flat tree, the document's
    for (; at; at = at.parent) out.push(at);
    return out.reverse();
  };
  // a marker of a group placed before its scroller comes before the
  // scroller itself (CSS Overflow 5, 7.3), which is around it
  const before = (m: unknown, s: unknown): boolean => {
    const place = markerPlace(m);
    return !!place && aheadOfScroller(place) && place.scroller === s;
  };
  if (before(a, b)) return true;
  if (before(b, a)) return false;
  const above = chain(a);
  const below = chain(b);
  let i = 0;
  while (i < above.length && i < below.length && above[i] === below[i]) i += 1;
  // one around the other
  if (i === above.length) return true;
  if (i === below.length || i === 0) return false;
  const siblings = flatChildrenOf(above[i - 1]);
  return (
    siblingIndex(siblings, above[i] as ChildNode) <
    siblingIndex(siblings, below[i] as ChildNode)
  );
}

/** Where a node stands among its siblings: a scroll marker's stand-in,
 *  which none of them is, before them all or after them all
 *  (`marker-stand-ins.ts`). */
function siblingIndex(siblings: readonly ChildNode[], node: ChildNode): number {
  const place = markerPlace(node);
  return place ? standInIndex(place, siblings) : siblings.indexOf(node);
}
