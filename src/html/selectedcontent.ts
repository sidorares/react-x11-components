/**
 * The `<selectedcontent>` element (HTML 4.10.17): a copy of what a
 * `<select>`'s selected option holds, which a customizable select's button
 * shows. What is here is the part no realm is needed for — which of a
 * select's descendants are its selectedcontent elements, and what each is
 * to hold — so that the parser, a script's ops and the user's pick all
 * update them by one rule; how the children are put in is the caller's,
 * since a script's observers hear the host's changes and the parser's are
 * its own.
 */

import type { AnyNode, ChildNode, Element } from 'domhandler';
import type { HtmlChange } from './dom.js';
import { isElement, shadowRootOf, tagOf } from './dom.js';
import {
  isMultiple,
  optionChecked,
  optionElements,
  selectedOptions,
  setSelectedness,
} from './form.js';

/** Whether a `<selectedcontent>` has been made anywhere in this process: until
 *  one is, nothing an insertion, a removal or a pick does looks for them. */
let made = false;

/** Note that a `<selectedcontent>` was made. */
export function selectedContentMade(): void {
  made = true;
}

/** Whether any `<selectedcontent>` has been made. */
export function anySelectedContent(): boolean {
  return made;
}

/**
 * The `<select>` a `<selectedcontent>` updates from, or null where it is
 * disabled (HTML 4.10.17, "recalculate a selectedcontent element's
 * disabledness"): in an option or in another selectedcontent, or in a
 * select that is itself in a select.
 */
export function selectedContentSelect(el: Element): Element | null {
  let select: Element | null = null;
  for (let at = el.parent; at && isElement(at); at = at.parent) {
    const tag = tagOf(at);
    if (tag === 'option' || tag === 'selectedcontent') return null;
    if (tag === 'select') {
      if (select) return null;
      select = at;
    }
  }
  return select;
}

/** A select's enabled descendant `<selectedcontent>`s, in tree order. */
export function selectedContentsOf(select: Element): Element[] {
  const found: Element[] = [];
  const walk = (parent: Element): void => {
    for (const kid of parent.children) {
      if (!isElement(kid)) continue;
      const tag = tagOf(kid);
      // nothing in an option, or in a nested select, is enabled
      if (tag === 'option' || tag === 'select') continue;
      if (tag === 'selectedcontent') {
        // but one in a select around this one too, which is disabled
        if (selectedContentSelect(kid) === select) found.push(kid);
        continue;
      }
      walk(kid);
    }
  };
  walk(select);
  return found;
}

/** What `<selectedcontent>` holds no copy of (HTML 4.10.17, "clone an option
 *  into a selectedcontent", step 3): what would run or load again. */
const NOT_COPIED = new Set(['script', 'frame', 'iframe', 'embed', 'object']);

/** Take out of copied nodes, and of the shadow trees in them, what a
 *  selectedcontent holds no copy of. */
export function dropUncopied(nodes: ChildNode[]): ChildNode[] {
  const keep = nodes.filter((n) => !(isElement(n) && NOT_COPIED.has(tagOf(n))));
  const walk = (parent: AnyNode): void => {
    const holder = parent as { children?: ChildNode[] };
    if (!holder.children) return;
    holder.children = holder.children.filter((kid, i, all) => {
      const gone = isElement(kid) && NOT_COPIED.has(tagOf(kid));
      if (!gone) return true;
      const prev = all[i - 1];
      const next = all[i + 1];
      if (prev) prev.next = next ?? null;
      if (next) next.prev = prev ?? null;
      kid.parent = null;
      return false;
    });
    for (const kid of holder.children) walk(kid);
    const root = isElement(parent) ? shadowRootOf(parent) : null;
    if (root) walk(root as unknown as AnyNode);
  };
  for (const node of keep) walk(node);
  for (let i = 0; i < keep.length; i += 1) {
    keep[i].prev = keep[i - 1] ?? null;
    keep[i].next = keep[i + 1] ?? null;
  }
  return keep;
}

/** How a caller copies: a node with all it holds, or an option alone, and
 *  how it puts what was copied in a selectedcontent, or tells that a copy's
 *  selectedness changed. */
export interface SelectedContentWays {
  copy(node: ChildNode, deep: boolean): ChildNode;
  replace(selectedcontent: Element, nodes: ChildNode[]): void;
  told(changes: HtmlChange[]): void;
}

/** The option each copy of one in a selectedcontent was made from (HTML
 *  4.10.10, "source option"). */
const SOURCES = new WeakMap<Element, Element>();

/**
 * Update a select's selectedcontent elements (HTML 4.10.17, "update a
 * select's descendant selectedcontent elements"): each enabled one replaced
 * by a copy of what the selected option holds, or emptied where none is
 * selected. One that takes many keeps the copies it has, and only their
 * selectedness is brought up to date.
 */
export function updateSelectedContents(
  select: Element,
  ways: SelectedContentWays,
): void {
  const targets = selectedContentsOf(select);
  if (isMultiple(select)) {
    for (const target of targets) {
      for (const kid of target.children) {
        const source = isElement(kid) ? SOURCES.get(kid) : undefined;
        if (!source) continue;
        const changes = setSelectedness(
          kid as Element,
          optionChecked(source),
          false,
        );
        if (changes.length) ways.told(changes);
      }
    }
    return;
  }
  const option = selectedOptions(select)[0] ?? null;
  SHOWN.set(select, option);
  for (const target of targets) {
    ways.replace(
      target,
      option
        ? dropUncopied(option.children.map((kid) => ways.copy(kid, true)))
        : [],
    );
  }
}

/** Each of a select's options copied into its selectedcontent elements,
 *  selected or not (HTML 4.10.17, "clone a select's options into its
 *  descendant selectedcontent elements"): what one that takes many shows,
 *  the user agent's sheet drawing the selected alone. */
export function cloneSelectedOptions(
  select: Element,
  ways: SelectedContentWays,
): void {
  SHOWN.delete(select);
  for (const target of selectedContentsOf(select)) {
    ways.replace(
      target,
      optionElements(select).map((option) => {
        const copy = ways.copy(option, false) as Element;
        setSelectedness(copy, optionChecked(option), false);
        SOURCES.set(copy, option);
        copy.children = dropUncopied(
          option.children.map((kid) => ways.copy(kid, true)),
        );
        for (const kid of copy.children) kid.parent = copy;
        return copy;
      }),
    );
  }
}

/** The option each select's selectedcontent elements were last made to
 *  hold copies of, or null for none. */
const SHOWN = new WeakMap<Element, Element | null>();

/** Whether a select's selected option is another than the one its
 *  selectedcontent elements were last updated from: what an insertion, a
 *  removal or an attribute changed, which updates them only where it
 *  changed which option is selected. */
export function selectionMoved(select: Element): boolean {
  if (!SHOWN.has(select)) return true;
  return (selectedOptions(select)[0] ?? null) !== SHOWN.get(select);
}

/** What a subtree put in or taken out holds that a select around it goes
 *  by: its options, and its selectedcontent elements, none of them in a
 *  select, an option or a selectedcontent the subtree has itself, whose
 *  own they are wherever it is. */
export function selectParts(nodes: readonly AnyNode[]): {
  options: Element[];
  contents: Element[];
} {
  const options: Element[] = [];
  const contents: Element[] = [];
  const walk = (node: AnyNode): void => {
    if (!isElement(node)) return;
    const tag = tagOf(node);
    if (tag === 'option') options.push(node);
    else if (tag === 'selectedcontent') contents.push(node);
    else if (tag !== 'select') for (const kid of node.children) walk(kid);
  };
  for (const node of nodes) walk(node);
  return { options, contents };
}

/** Whether an element is, or holds, a `<selectedcontent>`. */
export function holdsSelectedContent(el: Element): boolean {
  if (tagOf(el) === 'selectedcontent') return true;
  for (const kid of el.children) {
    if (isElement(kid) && holdsSelectedContent(kid)) return true;
  }
  return false;
}
