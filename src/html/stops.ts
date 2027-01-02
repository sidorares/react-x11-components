// The keyboard's way through a document: the boxes that take the focus for
// what the document draws, and Tab in the document's order.
//
// A form control's widget takes the focus itself (`widgets.ts`). A link, a
// `<button>`, a summary, an element a `tabindex` makes focusable is drawn,
// and a drawing takes no focus — so each is given a **stop**: a `<box>` over
// the element with no paint and no hit area, which core focuses as it does
// any node. Its ring, `:focus` and `:focus-visible`, is the document's to
// draw, round the element as the page styles it (`HtmlViewNode.setFocus`);
// core scrolls it into view as it scrolls any node it focuses; an assistive
// technology hears a link or a button, named.
//
// **Only a few are mounted.** A page of links is thousands of them, and a
// box each is a node core walks for every hit test and every paint. The
// ones mounted are where Tab can come into the document — its first and its
// last — and the one focused with the ones either side of it: Tab goes from
// one to the next itself (`onKeyDown`), in the order the markup has them,
// widgets and stops alike, and a stop it goes to that is not mounted yet is
// mounted and then focused. Where Tab runs off the end, nothing here takes
// the key, and the window's order goes on from the stop or the widget
// focused, which is the last of the document's in tree order — the boxes
// and the widgets are mounted in the document's order — so it leaves the
// document as it would leave any subtree.
//
// **A focus told is held until something takes it.** A script's `focus()`
// is told at once, and what will take it may be a render or two away. With
// no focused node core sends a key to the window, past everything here, so
// while a focus is owed (`Forms.owe`) core's focus is on a box that stands
// in for the element: a key comes through the root, the page hears it at
// the element it was told has the focus, and a stop's default action runs
// (`keyHolder`). It is taken as the focus is told, not a render later,
// which is what leaves no race for a key to lose.
import React from 'react';
import type { ReactNode } from 'react';
import { useClipboard } from 'react-x11';
import type {
  DrawnNode,
  KeyboardEvent as X11KeyboardEvent,
  MouseEvent as X11MouseEvent,
} from 'react-x11';
import {
  XK_DOWN,
  XK_END,
  XK_ESCAPE,
  XK_HOME,
  XK_KP_ENTER,
  XK_LEFT,
  XK_RETURN,
  XK_RIGHT,
  XK_UP,
  XK_SPACE,
  XK_TAB,
  ctrlChordLetter,
  primaryModifierHeld,
} from 'react-x11/keysyms';

import type {} from 'react-x11/jsx-runtime';

import { hx } from './hx.js';
import { coreRoleOf } from './accessibility.js';
import { baseListBoxOf, isBaseDropDown, isCheckable, tagOf } from './dom.js';
import type { Element } from './dom.js';
import { holds, isPlace, radiosPassed, stepFrom, tabOrder } from './focus.js';
import {
  arrowStep,
  focusGroupOf,
  focusGroupStep,
  focusGroupsOf,
  gridStep,
  takesArrows,
} from './focusgroup.js';
import type { ArrowKey } from './focusgroup.js';
import { markerPlace } from './marker-stand-ins.js';
import type { FocusPlace, FocusStop } from './focus.js';
import { fireDomEvent, modifiersOf } from './dom-events.js';
import { clickIsOf } from './scripts/target.js';
import type { DomEventHandler } from './dom-events.js';
import type { HtmlViewNode } from './node.js';
import type { Forms } from './widgets.js';

/** The customizable list box an element is an option of, or null. */
const listOf = (el: Element): Element | null =>
  tagOf(el) === 'option' ? baseListBoxOf(el) : null;

export interface StopsOptions {
  view: React.RefObject<HtmlViewNode | null>;
  /** The component's root, the selection's surface. */
  root: React.RefObject<DrawnNode | null>;
  forms: Forms;
  selectable: boolean;
  onLink?: (href: string, ev: X11MouseEvent<DrawnNode>) => void;
  /** Told of the click a key makes, before the link is followed or the
   *  button pressed (`dom-events.ts`). */
  onDomEvent?: DomEventHandler;
}

export interface Stops {
  /** The element's `onFocusStops` and `watchStops`. */
  onFocusStops: (stops: readonly FocusStop[]) => void;
  watch: readonly Element[];
  /** The boxes mounted, in Tab's order, each with its element. */
  render(): { element: Element; node: ReactNode }[];
  /** The box that has core's focus while a focus is owed: mounted for as
   *  long as a page can owe one. */
  keyHolder(): ReactNode;
  /** Core's focus to that box, keeping the keys in the document until what
   *  was told of it takes them. */
  hold(): void;
  /** Whether `node` is that box. */
  holds(node: DrawnNode | null): boolean;
  /** Where an element stands among the document's focusable areas, in
   *  Tab's order (`tabOrder`). */
  orderOf(el: Element): number | undefined;
  /** The root's: Tab, and where a press leaves Tab to go on from. */
  onKeyDown: (ev: X11KeyboardEvent<DrawnNode>) => void;
  onMouseDown: (ev: X11MouseEvent<DrawnNode>) => void;
  /** Whether the document has stops of its own, which Tab goes to rather
   *  than to the document's surface; null until it has been laid out. */
  hasStops: boolean | null;
  /** Give a focusable area the focus, as Tab gives it: false where the
   *  element is none, or has no box. */
  focus(el: Element): boolean;
  /** The element whose stop `node` is, or the one it stands in for, or
   *  null. */
  elementOf(node: DrawnNode | null): Element | null;
}

const NONE: readonly FocusStop[] = [];
const NO_ELEMENTS: readonly Element[] = [];

/** A checked or a pressed state in the words core's tree takes. */
const coreState = (state: 'true' | 'false' | 'mixed'): boolean | 'mixed' =>
  state === 'mixed' ? 'mixed' : state === 'true';

export function useFocusStops(options: StopsOptions): Stops {
  const { view, root, forms, selectable, onLink, onDomEvent } = options;
  const clipboard = useClipboard();
  const [stops, setStops] = React.useState<readonly FocusStop[]>(NONE);
  const reported = stops !== NONE;
  // the element whose stop or widget Tab last went to, or that took the
  // focus — what the boxes mounted are around
  const [anchor, setAnchor] = React.useState<Element | null>(null);
  // a stop Tab went to before its box was mounted
  const [pending, setPending] = React.useState<Element | null>(null);
  // what has core's focus while a focus is owed (`keyHolder`)
  const standIn = React.useRef<DrawnNode | null>(null);
  const boxes = React.useMemo(
    () =>
      new StopBoxes((el, box) => {
        // core forgets a node that unmounts with the focus, and tells no
        // one: the document is told here
        const node = view.current;
        // but for one a widget comes for, as a button's `type` made a
        // field's brings: the focus is owed to the widget, nothing told
        const stop = orderNow.current[stopIndex.current.get(el) ?? -1];
        const swapped = box.focused && !!stop?.widget;
        if (node?.focusedElement === el && !swapped) node.setFocus(null);
        // and the keys stay the document's, as they go to its body once
        // what had the focus has gone (HTML 6.6.2, the focus fixup), where
        // core would send them to the window, whose Tab starts again at
        // its first: Tab goes on from where the focus was
        // (`HtmlViewNode.startingPoint`)
        if (box.focused && root.current) {
          // and an element that is no stop now — disabled, hidden, no
          // longer focusable — keeps the page's focus until the rendering
          // update's fixup (HTML 8.1.7.3), as it does in a browser; one
          // taken out has lost it already, and one whose stop went as Tab
          // moved on is still a stop
          if (!stop || swapped) formsNow.current.lose(el);
          standIn.current?.focus();
        }
      }),
    [view, root],
  );

  // the stops in Tab's order (`tabOrder`), which is the order the boxes
  // and the widgets are mounted in, so that core's own Tab comes into the
  // document at its first and leaves it after its last
  const { order, skipped } = React.useMemo(() => tabOrder(stops), [stops]);
  const index = React.useMemo(() => {
    const map = new Map<Element, number>();
    order.forEach((s, i) => map.set(s.element, i));
    return map;
  }, [order]);
  // the stops as the render that unmounts a box has them, and the forms,
  // a new object each render (`boxes`)
  const stopIndex = React.useRef(index);
  stopIndex.current = index;
  const orderNow = React.useRef(order);
  orderNow.current = order;
  const formsNow = React.useRef(forms);
  formsNow.current = forms;

  const shown = React.useMemo(
    () => mountedStops(order, skipped, index, anchor, pending),
    [order, skipped, index, anchor, pending],
  );
  // where the one at full size is, for it to follow its element
  const watch = React.useMemo(
    () =>
      anchor && shown.some((s) => s.element === anchor)
        ? [anchor]
        : NO_ELEMENTS,
    [anchor, shown],
  );
  const hasStops = React.useMemo(
    () => (reported ? stops.some((s) => s.tabbable) : null),
    [stops, reported],
  );

  React.useLayoutEffect(() => {
    if (!pending) return;
    setPending(null);
    boxes.node(pending)?.focus();
  }, [pending, boxes]);

  /** Tab arrives at a stop, or at a control's widget: false where the
   *  widget is not mounted, which nothing will do on its behalf. */
  const go = (stop: FocusStop): boolean => {
    setAnchor(stop.element);
    if (stop.widget) return forms.focusControl(stop.element);
    const node = boxes.node(stop.element);
    if (node) node.focus();
    else setPending(stop.element);
    return true;
  };

  /** An arrow key, Home or End on an item of a focusgroup: the focus to
   *  the next or the previous item along an axis the group moves in, or
   *  to its first or its last (`focusgroup.ts`). */
  const focusGroupKey = (ev: X11KeyboardEvent<DrawnNode>): void => {
    const arrow: ArrowKey | null =
      ev.keysym === XK_LEFT
        ? 'left'
        : ev.keysym === XK_RIGHT
          ? 'right'
          : ev.keysym === XK_UP
            ? 'up'
            : ev.keysym === XK_DOWN
              ? 'down'
              : null;
    const edge =
      ev.keysym === XK_HOME ? 'first' : ev.keysym === XK_END ? 'last' : null;
    if (!arrow && !edge) return;
    if (ev.ctrlKey || ev.altKey || ev.metaKey || ev.shiftKey) return;
    const node = view.current;
    if (!node) return;
    const target = ev.target as DrawnNode;
    const el = boxes.elementOf(target) ?? forms.controlOf(target);
    if (!el) return;
    const current = node.stopsNow();
    const from = current.find((s) => s.element === el);
    if (!from) return;
    const radios = radiosPassed(current);
    const groups = focusGroupsOf(current, el, radios);
    const owner = groups?.owners.get(from);
    const group = owner && focusGroupOf(owner);
    if (!groups || !owner || !group) return;
    let move: 'forward' | 'backward' | 'first' | 'last';
    if (arrow) {
      if (takesArrows(el, arrow, node.userScrollAxes(el))) return;
      // by the way the focused item reads, which may not be its owner's
      const step = arrowStep(arrow, node.flowOf(el));
      if (!group[step.axis]) return;
      if (group.edges) {
        const cells = node.gridCellsOf(owner);
        const items = current.filter(
          (s) =>
            groups.owners.get(s) === owner && s.tabbable && !radios?.has(s),
        );
        const cellOf = (item: Element) =>
          cells.find((c) => c.element === item || holds(c.element, item));
        const cell = cellOf(el);
        const next =
          cell &&
          gridStep(
            cells,
            cell,
            step.axis,
            step.forward,
            group.edges[step.axis],
            (c) => items.find((s) => cellOf(s.element) === c)?.element ?? null,
          );
        const stop = next && items.find((s) => s.element === next);
        if (!stop) return;
        ev.preventDefault();
        go(stop);
        return;
      }
      move = step.forward ? 'forward' : 'backward';
    } else {
      // a field's Home and End are its own
      if (takesArrows(el, 'left', null)) return;
      move = edge!;
    }
    const to = focusGroupStep(current, groups, from, move, radios);
    if (!to) return;
    ev.preventDefault();
    go(to);
  };

  const onKeyDown = (ev: X11KeyboardEvent<DrawnNode>) => {
    if (ev.defaultPrevented) return;
    if (ev.keysym !== XK_TAB) {
      focusGroupKey(ev);
      return;
    }
    // Ctrl+Tab and its kin are the application's chords, not traversal
    if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
    const node = view.current;
    if (!node) return;
    // as the document stands now, since a Tab straight after a page's script
    // changed it comes before the next report: it went nowhere, and from
    // there out of the document
    let current = node.stopsNow();
    if (!current.length) return;
    const target = ev.target as DrawnNode;
    let from: Element | FocusPlace | null =
      boxes.elementOf(target) ??
      forms.controlOf(target) ??
      (target === standIn.current ? forms.owed() : null);
    // a press since the focus moved that landed inside what has it, which
    // Tab goes on from (HTML 6.6.4: the starting point, where the user
    // moved it after the focus)
    const start = node.startingPoint;
    if (
      from &&
      start &&
      !isPlace(start) &&
      start !== from &&
      holds(from as Element, start)
    ) {
      from = start;
    }
    if (!from) {
      const surface = target === root.current || target === (node as unknown);
      if (!surface && target !== standIn.current) return;
      // the document itself, focused by a press: on from where it landed,
      // or from where the focus was, which went from there to nothing — a
      // script's blur, or its taking out or disabling what had it
      // (`HtmlViewNode.startingPoint`)
      from = node.startingPoint;
    }
    // on an option of a picker, which Tab shuts: on from its select, as the
    // document stands with the options gone
    const select = from && !isPlace(from) ? forms.pickerTab(from) : null;
    if (select) {
      from = select;
      current = node.stopsNow();
    }
    let next = stepFrom(current, from, ev.shiftKey);
    // a list box is one stop, whichever of its options has the focus
    const list = from && !isPlace(from) ? listOf(from) : null;
    while (next && list && listOf(next.element) === list) {
      next = stepFrom(current, next.element, ev.shiftKey);
    }
    // off the end: the window's order takes it on out of the document
    if (!next) return;
    ev.preventDefault();
    go(next);
  };

  const onMouseDown = (ev: X11MouseEvent<DrawnNode>) => {
    if (ev.button !== 1) return;
    const node = view.current;
    if (!node || ev.target !== (node as unknown)) return;
    node.startAt(node.elementAtPoint(ev.x, ev.y));
  };

  /** A key on a stop, or on what stands in for one: Enter follows a link,
   *  Enter or Space presses a button, and the selection's chords reach the
   *  document's selection. */
  const keyDown = (el: Element | null, ev: X11KeyboardEvent<DrawnNode>) => {
    if (ev.defaultPrevented) return;
    // Core runs Ctrl+A and Ctrl+C as the surface's own default action, on
    // the surface focused (`TextSelection.keyDown`, by the same rule); a
    // stop inside it is focused instead, and the document's selection is
    // still what they are for.
    const surface = root.current;
    if (selectable && primaryModifierHeld(ev, view.current?.app)) {
      const letter = ctrlChordLetter(ev);
      if (letter === 0x61 /* a */ && surface) {
        surface.selectAll();
        ev.preventDefault();
        return;
      }
      if (letter === 0x63 /* c */ && surface) {
        const text = surface.selectedText();
        if (text) clipboard.writeText(text).catch(() => {});
        ev.preventDefault();
        return;
      }
    }
    const enter = ev.keysym === XK_RETURN || ev.keysym === XK_KP_ENTER;
    const space = ev.keysym === XK_SPACE || ev.codepoint === 32;
    // a list box's arrows, Page Up and Down, Home and End
    if (el && forms.listKey(el, ev)) {
      ev.preventDefault();
      return;
    }
    // in an open customizable drop-down's picker: the arrows, Page Up and
    // Down, Home, End and what is typed walk its options, Enter and Space
    // choose one, Escape shuts it
    if (el && forms.pickerKey(el, ev, enter || space)) {
      ev.preventDefault();
      return;
    }
    // a customizable drop-down: Escape shuts its picker, an arrow opens
    // it, and Enter and Space turn it over, as Chrome's keys do
    if (el && isBaseDropDown(el)) {
      const to =
        ev.keysym === XK_ESCAPE
          ? 'close'
          : ev.keysym === XK_DOWN ||
              ev.keysym === XK_UP ||
              ev.keysym === XK_LEFT ||
              ev.keysym === XK_RIGHT
            ? 'open'
            : enter || space
              ? 'toggle'
              : null;
      if (to && forms.selectPicker(el, to)) ev.preventDefault();
      if (to) return;
    }
    const node = view.current;
    // a `::scroll-marker`: Enter and Space activate it, and in `tabs` mode
    // an arrow key moves the focus to the marker before or after it in its
    // group and activates that (CSS Overflow 5, 3.1.4 and 3.1.5)
    const marker = markerPlace(el);
    // a `::scroll-button()`: Enter and Space scroll a page its way (4)
    if (node && marker?.kind === 'button') {
      if (enter || space) {
        node.activateScrollButton(marker.scroller, marker.direction!);
        ev.preventDefault();
      }
      return;
    }
    if (node && marker) {
      if (enter || space) {
        node.activateMarker(marker.origin, marker.scroller);
        ev.preventDefault();
        return;
      }
      const arrow: ArrowKey | null =
        ev.keysym === XK_LEFT
          ? 'left'
          : ev.keysym === XK_RIGHT
            ? 'right'
            : ev.keysym === XK_UP
              ? 'up'
              : ev.keysym === XK_DOWN
                ? 'down'
                : null;
      if (!marker.tabs || !arrow) return;
      // the way the scroller's text runs, along its lines or across them
      const step = arrowStep(arrow, node.flowOf(marker.scroller)).forward
        ? 1
        : -1;
      const group = order
        .filter((s) => {
          const place = markerPlace(s.element);
          return place?.kind === 'marker' && place.scroller === marker.scroller;
        })
        .sort(
          (a, b) =>
            markerPlace(a.element)!.index - markerPlace(b.element)!.index,
        );
      const at = group.findIndex((s) => s.element === el);
      const to = group[(at + step + group.length) % group.length];
      if (!to || to.element === el) return;
      ev.preventDefault();
      go(to);
      node.activateMarker(markerPlace(to.element)!.origin, marker.scroller);
      return;
    }
    if (!node || !el || !(enter || space)) return;
    // a box is ticked before its click is told, by Space alone (HTML's
    // legacy pre-activation behaviour), which `activate` does
    if (isCheckable(el)) {
      if (space && forms.activate(el)) ev.preventDefault();
      return;
    }
    const href = node.hrefOf(el);
    // a link is followed by Enter alone: Space is the page's
    if (href !== null && !enter) return;
    // what a key activates is a click, which the host is asked about first
    // (HTML 6.5.6, a keyboard's activation behaviour): at the element's
    // point, with no count
    const point = node.focusPoint(el);
    const clicked = fireDomEvent(onDomEvent, 'click', el, {
      ...modifiersOf(ev),
      ...(point && { x: point.x, y: point.y }),
      button: 0,
      detail: 0,
    });
    if (!clicked) {
      ev.preventDefault();
      return;
    }
    if (href !== null) {
      ev.preventDefault();
      onLink?.(href, syntheticClick(ev, node, root.current, el));
      return;
    }
    if (forms.activate(el, true)) ev.preventDefault();
  };

  const render = () => {
    const node = view.current;
    if (!node) return [];
    const out: { element: Element; node: ReactNode }[] = [];
    for (const stop of shown) {
      const el = stop.element;
      const rect = node.stopRect(el);
      if (!rect) continue;
      // The one Tab is at is as big as its element, which is what core
      // scrolls into view; the rest are a point at its corner, where
      // mounting one damages nothing and costs the document no repaint.
      const sized = el === anchor;
      // what it is and what it is called, as the handle answers them
      // (`accessibility.ts`), in the words core's tree takes
      const told = node.accessibleNow(el);
      const role = told ? coreRoleOf(told.role) : null;
      out.push({
        element: el,
        node: hx('box', {
          key: `stop:${boxes.idOf(el)}`,
          ref: boxes.refOf(el),
          tabIndex: stop.tabbable ? 0 : -1,
          selectable: false,
          ...(role && { role }),
          ...(told?.checked && { 'aria-checked': coreState(told.checked) }),
          ...(told?.pressed && { 'aria-pressed': coreState(told.pressed) }),
          ...(told?.name && { 'aria-label': told.name }),
          style: {
            position: 'absolute',
            left: rect.x,
            top: rect.y,
            width: sized ? rect.width : 0,
            height: sized ? rect.height : 0,
            // nothing to see and nothing to press: the document draws the
            // element, its ring included, and takes its presses
            pointerEvents: 'none',
            outlineWidth: 0,
          },
          onFocus: () => {
            setAnchor(el);
            forms.focused(el, true);
          },
          onBlur: () => forms.focused(el, false),
          onKeyDown: (ev: X11KeyboardEvent<DrawnNode>) => keyDown(el, ev),
        } as Record<string, unknown>),
      });
    }
    return out;
  };

  // A box of no size, so that taking the focus and giving it up damages
  // nothing, with no ring, inside one of no size that scrolls: core scrolls
  // what it focuses into view through the nearest scroll container around
  // it, and that one has nothing to move. The document's own would be taken
  // to the box, at its top. The root will not do here: core rings what a
  // script focuses, round the whole document, and repaints all of it.
  // And it says it draws nothing, by its opacity: a scroll container paints
  // something to core's promotion whatever its size, and at the window's
  // corner one of no size is over every layer that reaches the corner — a
  // slide's shadow — so with a page's scripts on, nothing went on a layer.
  const keyHolder = () =>
    hx(
      'box',
      {
        key: 'keys',
        style: {
          position: 'absolute',
          left: 0,
          top: 0,
          width: 0,
          height: 0,
          overflow: 'scroll',
          pointerEvents: 'none',
          opacity: 0,
        },
      },
      hx('box', {
        ref: standIn,
        tabIndex: -1,
        selectable: false,
        style: { width: 0, height: 0, outlineWidth: 0 },
        onKeyDown: (ev: X11KeyboardEvent<DrawnNode>) =>
          keyDown(forms.owed(), ev),
      } as Record<string, unknown>),
    );

  return {
    onFocusStops: setStops,
    watch,
    render,
    keyHolder,
    hold: () => void standIn.current?.focus(),
    holds: (node) => node !== null && node === standIn.current,
    orderOf: (el) => index.get(el),
    onKeyDown,
    onMouseDown,
    hasStops,
    focus: (el) => {
      // a scroll control the last render had not heard of is a stop all the
      // same: the press on it lit it. Any other element's focus is owed until
      // its stop comes, which one taken out meanwhile loses
      const stop =
        order[index.get(el) ?? -1] ??
        (markerPlace(el)
          ? view.current?.stopsNow().find((s) => s.element === el)
          : undefined);
      if (stop) {
        // a stop whose box is still to be mounted has the document told
        // now, as a browser's `focus()` tells it before it returns, and
        // the focus is owed until the box takes it; core's focus follows
        // the box, and tells it nothing new
        if (!stop.widget && !boxes.node(stop.element)) {
          // moved on, or let go of, by a listener that heard of it
          if (!forms.focusedOwed(el)) return true;
          standIn.current?.focus();
        }
        return go(stop);
      }
      return false;
    },
    elementOf: (node) =>
      node !== null && node === standIn.current
        ? forms.owed()
        : boxes.elementOf(node),
  };
}

/** Markup that can make a focusable area (`focusableElement`): a superset,
 *  read from a source before it is laid out. */
const FOCUSABLE_MARKUP =
  /<(?:a|area)\b[^>]*?\shref\b|<(?:button|summary|input|select|textarea)\b|\s(?:tabindex|contenteditable)\b/i;

/**
 * Whether a source can have stops of its own, as it is handed over: what
 * the root's place in the Tab order is decided from until the document has
 * been laid out and says which it has, so that it is right in the first
 * render. Said in the second, it was a prop of the root's that changed, and
 * the whole document painted again. A source that grows is read on from
 * the last `<` before where it was read to (`useCodeFamily`, index.ts).
 */
export function useFocusableMarkup(source: string): boolean {
  const read = React.useRef({ source: '', found: false });
  const seen = read.current;
  if (!seen.found && source !== seen.source) {
    const from = source.startsWith(seen.source)
      ? Math.max(0, source.lastIndexOf('<', seen.source.length))
      : 0;
    seen.found = FOCUSABLE_MARKUP.test(from ? source.slice(from) : source);
    seen.source = source;
  }
  return seen.found;
}

/**
 * The stops whose boxes are mounted, in the document's order: the first and
 * the last tabbable ones, where Tab comes into the document from either
 * side; the one focused, and the tabbable ones before and after it, which
 * Tab goes to next; and one Tab went to that is still to be mounted. A
 * widget's is none of them: it is mounted whatever has the focus.
 */
function mountedStops(
  stops: readonly FocusStop[],
  skipped: ReadonlySet<FocusStop> | null,
  index: ReadonlyMap<Element, number>,
  anchor: Element | null,
  pending: Element | null,
): FocusStop[] {
  const picked = new Set<number>();
  const tabbable = (from: number, step: number): number => {
    for (let i = from; i >= 0 && i < stops.length; i += step) {
      if (stops[i].tabbable && !skipped?.has(stops[i])) return i;
    }
    return -1;
  };
  picked.add(tabbable(0, 1));
  picked.add(tabbable(stops.length - 1, -1));
  const at = anchor ? index.get(anchor) : undefined;
  if (at !== undefined) {
    picked.add(at);
    picked.add(tabbable(at - 1, -1));
    picked.add(tabbable(at + 1, 1));
  }
  const waiting = pending ? index.get(pending) : undefined;
  if (waiting !== undefined) picked.add(waiting);
  return [...picked]
    .filter((i) => i >= 0 && !stops[i].widget)
    .sort((a, b) => a - b)
    .map((i) => stops[i]);
}

/**
 * The click a link is followed with where no pointer clicked it — from the
 * keyboard, as a browser's keyboard activation is one (HTML 6.5.6), or as
 * an application activates it: a `MouseEvent` with `detail` 0, the key's
 * modifiers where a key made it — Ctrl+Enter opens a link in the
 * background where Ctrl+click does — and its point on the link, the middle
 * of its first fragment, so a handler asking what is under the click
 * (`elementAt`) finds the link; and the link's whatever is there
 * (`linkClicked`).
 */
export function syntheticClick(
  ev: Pick<
    X11KeyboardEvent<DrawnNode>,
    'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'
  > & { nativeEvent?: unknown },
  node: HtmlViewNode,
  root: DrawnNode | null,
  el: Element,
): X11MouseEvent<DrawnNode> {
  const origin = node.getClientRects()[0];
  const point = node.focusPoint(el);
  const x = (origin?.x ?? 0) + (point?.x ?? 0);
  const y = (origin?.y ?? 0) + (point?.y ?? 0);
  const scale = node.scale;
  let defaultPrevented = false;
  let propagationStopped = false;
  const click: X11MouseEvent<DrawnNode> = {
    type: 'click',
    // where a click on the link is heard, and what it lands on
    target: node as unknown as DrawnNode,
    currentTarget: root,
    x,
    y,
    localX: x - (origin?.x ?? 0),
    localY: y - (origin?.y ?? 0),
    nativeEvent: {
      ...(ev.nativeEvent as object | undefined),
      x: x * scale,
      y: y * scale,
    } as X11MouseEvent<DrawnNode>['nativeEvent'],
    shiftKey: ev.shiftKey,
    ctrlKey: ev.ctrlKey,
    altKey: ev.altKey,
    metaKey: ev.metaKey,
    button: 1,
    detail: 0,
    get defaultPrevented() {
      return defaultPrevented;
    },
    get propagationStopped() {
      return propagationStopped;
    },
    preventDefault() {
      defaultPrevented = true;
    },
    stopPropagation() {
      propagationStopped = true;
    },
    capturePointer() {},
    releasePointer() {},
  };
  return clickIsOf(click, el);
}

/** Each stop's box, by element: the key it is mounted under, and the node
 *  to focus. */
class StopBoxes {
  private _ids = new WeakMap<Element, number>();
  private _next = 0;
  private _nodes = new Map<Element, DrawnNode>();
  private _elements = new WeakMap<DrawnNode, Element>();
  private _refs = new WeakMap<Element, (node: DrawnNode | null) => void>();

  /** `gone` hears of each element whose box unmounted, and the box. */
  constructor(private readonly _gone: (el: Element, box: DrawnNode) => void) {}

  idOf(el: Element): number {
    let id = this._ids.get(el);
    if (id === undefined) this._ids.set(el, (id = ++this._next));
    return id;
  }

  refOf(el: Element): (node: DrawnNode | null) => void {
    let ref = this._refs.get(el);
    if (!ref) {
      ref = (node) => {
        if (node) {
          this._nodes.set(el, node);
          this._elements.set(node, el);
        } else {
          const box = this._nodes.get(el);
          if (!box) return;
          this._nodes.delete(el);
          this._gone(el, box);
        }
      };
      this._refs.set(el, ref);
    }
    return ref;
  }

  node(el: Element): DrawnNode | null {
    return this._nodes.get(el) ?? null;
  }

  elementOf(node: DrawnNode | null): Element | null {
    const el = node ? this._elements.get(node) : undefined;
    return el && this._nodes.get(el) === node ? el : null;
  }
}
