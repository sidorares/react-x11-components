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
import { isElement, tagOf } from './dom.js';
import { isMultiple, selectedOptions } from './form.js';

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

/** A select's enabled descendant `<selectedcontent>`s, in tree order: none
 *  for one that takes many options. */
export function selectedContentsOf(select: Element): Element[] {
  if (isMultiple(select)) return [];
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

/** Take out of copied nodes what a selectedcontent holds no copy of. */
export function dropUncopied(nodes: ChildNode[]): ChildNode[] {
  const keep = nodes.filter((n) => !(isElement(n) && NOT_COPIED.has(tagOf(n))));
  const walk = (parent: AnyNode): void => {
    if (!isElement(parent)) return;
    parent.children = parent.children.filter((kid, i, all) => {
      const gone = isElement(kid) && NOT_COPIED.has(tagOf(kid));
      if (!gone) return true;
      const prev = all[i - 1];
      const next = all[i + 1];
      if (prev) prev.next = next ?? null;
      if (next) next.prev = prev ?? null;
      kid.parent = null;
      return false;
    });
    for (const kid of parent.children) walk(kid);
  };
  for (const node of keep) walk(node);
  for (let i = 0; i < keep.length; i += 1) {
    keep[i].prev = keep[i - 1] ?? null;
    keep[i].next = keep[i + 1] ?? null;
  }
  return keep;
}

/**
 * Update a select's selectedcontent elements (HTML 4.10.17): each enabled
 * one replaced by a copy of what the selected option holds, or emptied
 * where none is selected. `replace` puts the copy in, and `copy` makes it.
 */
export function updateSelectedContents(
  select: Element,
  copy: (option: Element) => ChildNode[],
  replace: (selectedcontent: Element, nodes: ChildNode[]) => void,
): void {
  const targets = selectedContentsOf(select);
  const option = selectedOptions(select)[0] ?? null;
  SHOWN.set(select, option);
  if (!targets.length) return;
  for (const target of targets) {
    replace(target, option ? dropUncopied(copy(option)) : []);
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

/** The selects an inserted or removed subtree touches the selectedcontent
 *  of: the select it is in, where it is or holds an option or a
 *  selectedcontent, and each select it holds that has one. */
export function selectsTouched(
  node: AnyNode,
  parent: AnyNode | null,
): Element[] {
  if (!made || !isElement(node)) return [];
  const touched: Element[] = [];
  let holdsOption = false;
  let holdsContent = false;
  const walk = (el: Element): void => {
    const tag = tagOf(el);
    if (tag === 'option') holdsOption = true;
    else if (tag === 'selectedcontent') holdsContent = true;
    if (tag === 'select') {
      touched.push(el);
      return;
    }
    if (tag === 'option') return;
    for (const kid of el.children) if (isElement(kid)) walk(kid);
  };
  walk(node);
  if (holdsOption || holdsContent) {
    for (let at = parent; at && isElement(at); at = at.parent) {
      if (tagOf(at) === 'select') {
        touched.unshift(at);
        break;
      }
    }
  }
  return touched;
}

/** Whether an element is, or holds, a `<selectedcontent>`. */
export function holdsSelectedContent(el: Element): boolean {
  if (tagOf(el) === 'selectedcontent') return true;
  for (const kid of el.children) {
    if (isElement(kid) && holdsSelectedContent(kid)) return true;
  }
  return false;
}
