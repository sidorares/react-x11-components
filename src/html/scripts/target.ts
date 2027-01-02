// Where a link, a form or `window.open` sends what it asks for (HTML
// 7.3.1.7, the rules for choosing a navigable): the tab the page is in, a
// new one, or one of the page's frames — the one its name names. A page's
// tracking pixel posts into a hidden frame it names as the form's target,
// and the tab went with it.
import * as DomUtils from 'domutils';
import type { Document, Element } from 'domhandler';

import { isForeign } from '../dom.js';
import { targetChecked } from '../form.js';
import { declaredFeatures } from '../popups.js';

/** Where a target sends a navigation: the page's own tab, a new tab, or
 *  the frame element whose navigable it is. */
export type Navigable = 'here' | 'tab' | Element;

/** The elements whose navigable a name may choose. */
const FRAMES = new Set(['iframe', 'frame', 'object']);

/**
 * The navigable a target names, from a document in a tab of its own: its
 * keywords ASCII case-insensitively — `_parent` and `_top` are the tab,
 * since the page is the top of it — and else the first frame in tree order
 * with that name. A name nothing has is a new tab, which HTML would give
 * that name; this browser names no tab, so a second link to it opens
 * another.
 */
export function navigableFor(
  document: Document | null,
  target: string,
): Navigable {
  const keyword = target.toLowerCase();
  if (
    keyword === '' ||
    keyword === '_self' ||
    keyword === '_parent' ||
    keyword === '_top'
  ) {
    return 'here';
  }
  if (keyword === '_blank' || !document) return 'tab';
  return (
    DomUtils.findOne(
      (el) =>
        FRAMES.has(el.name) && el.attribs.name === target && !isForeign(el),
      document.children,
      true,
    ) ?? 'tab'
  );
}

/**
 * Whether what a link or a form opens has its opener (HTML 7.3.1.7, "get an
 * element's noopener"): not with `noopener` or `noreferrer` in its `rel`, nor
 * for `_blank` unless its `rel` says `opener`. So a name has one by default,
 * and a plain `target=_blank` does not.
 */
export function linkOpener(
  target: string,
  rel: string | undefined,
): { noopener: boolean; noreferrer: boolean } {
  const tokens = new Set((rel ?? '').toLowerCase().split(/[\t\n\f\r ]+/));
  const noreferrer = tokens.has('noreferrer');
  return {
    noreferrer,
    noopener:
      noreferrer ||
      tokens.has('noopener') ||
      (target.toLowerCase() === '_blank' && !tokens.has('opener')),
  };
}

/** A link's target (HTML 4.6.5, "get an element's target"): its own
 *  `target`, else the document's first `<base target>`. An empty `target`
 *  is none, as all three engines read it (WPT's base_multiple), and one
 *  with none whose `windowfeatures` ask for a window is `_blank`. */
export function linkTarget(
  link: Element | null,
  document: Document | null,
): string {
  const own = link?.attribs.target;
  if (own) return targetChecked(own);
  const base =
    document &&
    DomUtils.findOne(
      (el) =>
        el.name === 'base' && !isForeign(el) && el.attribs.target !== undefined,
      document.children,
      true,
    );
  return (
    targetChecked(base?.attribs.target ?? '') ||
    (declaredFeatures(link?.attribs.windowfeatures) ? '_blank' : '')
  );
}

/** The link each click no pointer made is of (`syntheticClick`), which may
 *  be drawn nowhere: a script's, on a drawing's empty `<a>`. */
const CLICKED = new WeakMap<object, Element>();

/** `ev` is a click on `el`, whatever is at its point. */
export function clickIsOf<E extends object>(ev: E, el: Element): E {
  CLICKED.set(ev, el);
  return ev;
}

/** The link a click `<Html onLink>` was told is of: the one it says, or the
 *  nearest around what is at its point. */
export function linkClicked(
  ev: { x: number; y: number },
  elementAt: (x: number, y: number) => Element | null,
): Element | null {
  let link = CLICKED.get(ev) ?? elementAt(ev.x, ev.y);
  while (link && link.name !== 'a' && link.name !== 'area') {
    link = link.parent?.type === 'tag' ? (link.parent as Element) : null;
  }
  return link;
}
