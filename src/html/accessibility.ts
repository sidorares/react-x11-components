// What an assistive technology is told of an element of a document: its
// role and its accessible name, which the focus stops and the widgets
// `<Html>` mounts hand core's accessibility tree (`stops.ts`,
// `widgets.ts`) and the handle answers (`HtmlHandle.accessibility`).
//
// The role is WAI-ARIA's, from the `role` attribute where one of its tokens
// is a role, and else HTML-AAM's, SVG-AAM's and DPUB-AAM's mapping of the
// element, by the names WebDriver's Get Computed Role answers — Chromium's,
// which the AAM tests are written against: `image` for `img`, `none` for
// `presentation`. The name is accname 1.2's computation with HTML-AAM's
// host language rules for each element.
//
// A text node's text is what the document draws of it: its slice of the
// document's text, white space collapsed and `text-transform` applied, as
// `innerText` reads it (`BoxTree.textNodes`), and a `::before` or an
// `::after` is the text its box draws, counters and all. What is not drawn
// — under `display: none`, or `visibility: hidden` — is hidden, and is
// read from the markup only where something names it by id.
import type { AnyNode, ChildNode, Element, Text } from 'domhandler';
import type { ComputedStyle } from './css/style.js';
import {
  ARIA_DEFAULTS,
  ARIA_DEFAULT_ELEMENTS,
  ARIA_ELEMENTS,
  attr,
  flatChildrenOf,
  flatParentOf,
  isCheckable,
  isElement,
  isText,
  namespaceOf,
  tagOf,
  treeGeneration,
  referenceTargetOf,
  referenceTargets,
} from './dom.js';
import { focusableElement } from './focus.js';
import {
  ITEM_ROLES,
  OWNER_ROLES,
  focusGroupOf,
  focusGroupOwnerOf,
} from './focusgroup.js';
import {
  inputType,
  isIndeterminate,
  labelsFor,
  optionLabel,
  selectedOptions,
} from './form.js';

/** An ARIA attribute as the element has it, or, where it has none, what its
 *  `ElementInternals` were given for it (HTML 4.13.7.6, a custom element's
 *  default ARIA semantics). */
function aria(el: Element, name: string): string | undefined {
  return attr(el, name) ?? ARIA_DEFAULTS.get(el)?.get(name);
}

/** What the computation asks of the document it is in. */
export interface AccessibilitySeams {
  /** The style the build gave an element, or null where it gave none:
   *  under `display: none`, or in nothing the document draws. */
  styleOf(element: Element): ComputedStyle | null;
  /** What the document draws of a text node — its white space collapsed
   *  and its `text-transform` applied — or null where it draws none. */
  drawnText(node: Text): string | null;
  /** The text an element's `::before`, `::after` or `::marker` draws, or
   *  null where it has none. */
  generated(
    element: Element,
    which: 'before' | 'after' | 'marker',
  ): string | null;
  /** What a control holds now: a field's typed text, a range's value. */
  value(element: Element): string;
}

/** What an assistive technology is told of an element. */
export interface AccessibleElement {
  /** Its computed role, as WebDriver's Get Computed Role names it:
   *  `generic` where it has no other. */
  role: string;
  /** Its accessible name, `''` where it has none. */
  name: string;
  /** Whether what can be checked is, and `mixed` where it is in part:
   *  absent for a role that has no such state. */
  checked?: 'true' | 'false' | 'mixed';
  /** Whether a toggle button is down: absent for one that is no toggle. */
  pressed?: 'true' | 'false' | 'mixed';
}

/** The roles `aria-checked` is a state of (WAI-ARIA 1.3, 6.6). */
const CHECKED_ROLES = new Set([
  'checkbox',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'radio',
  'switch',
  'treeitem',
]);
/** Those of them it is required of, which are unchecked where nothing says
 *  otherwise. */
const CHECKED_REQUIRED = new Set([
  'checkbox',
  'menuitemcheckbox',
  'menuitemradio',
  'radio',
  'switch',
]);

/** An element's checked and pressed states: a box's or a radio button's own,
 *  which no attribute overrides, and otherwise what ARIA's say. */
function statesOf(
  el: Element,
  role: string,
): Pick<AccessibleElement, 'checked' | 'pressed'> {
  const tristate = (name: string): 'true' | 'false' | 'mixed' | undefined => {
    const v = aria(el, name)?.trim().toLowerCase();
    return v === 'true' || v === 'false' || v === 'mixed' ? v : undefined;
  };
  if (CHECKED_ROLES.has(role)) {
    const own = isCheckable(el)
      ? isIndeterminate(el)
        ? 'mixed'
        : attr(el, 'checked') !== undefined
          ? 'true'
          : 'false'
      : tristate('aria-checked');
    const checked = own ?? (CHECKED_REQUIRED.has(role) ? 'false' : undefined);
    return checked ? { checked } : {};
  }
  const pressed = role === 'button' ? tristate('aria-pressed') : undefined;
  return pressed ? { pressed } : {};
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** ARIA's roles a `role` attribute may name, by the name a computed role
 *  is answered in: a synonym is the role it stands for. */
const ROLES = new Map<string, string>();
for (const name of [
  'alert',
  'alertdialog',
  'application',
  'article',
  'banner',
  'blockquote',
  'button',
  'caption',
  'cell',
  'checkbox',
  'code',
  'columnheader',
  'combobox',
  'comment',
  'complementary',
  'contentinfo',
  'definition',
  'deletion',
  'dialog',
  'document',
  'emphasis',
  'feed',
  'figure',
  'form',
  'generic',
  'grid',
  'gridcell',
  'group',
  'heading',
  'image',
  'insertion',
  'link',
  'list',
  'listbox',
  'listitem',
  'log',
  'main',
  'mark',
  'marquee',
  'math',
  'menu',
  'menubar',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'meter',
  'navigation',
  'none',
  'note',
  'option',
  'paragraph',
  'progressbar',
  'radio',
  'radiogroup',
  'region',
  'row',
  'rowgroup',
  'rowheader',
  'scrollbar',
  'search',
  'searchbox',
  'sectionfooter',
  'sectionheader',
  'separator',
  'slider',
  'spinbutton',
  'status',
  'strong',
  'subscript',
  'suggestion',
  'superscript',
  'switch',
  'tab',
  'table',
  'tablist',
  'tabpanel',
  'term',
  'textbox',
  'time',
  'timer',
  'toolbar',
  'tooltip',
  'tree',
  'treegrid',
  'treeitem',
  'graphics-document',
  'graphics-object',
  'graphics-symbol',
  'doc-abstract',
  'doc-acknowledgments',
  'doc-afterword',
  'doc-appendix',
  'doc-backlink',
  'doc-biblioentry',
  'doc-bibliography',
  'doc-biblioref',
  'doc-chapter',
  'doc-colophon',
  'doc-conclusion',
  'doc-cover',
  'doc-credit',
  'doc-credits',
  'doc-dedication',
  'doc-endnote',
  'doc-endnotes',
  'doc-epigraph',
  'doc-epilogue',
  'doc-errata',
  'doc-example',
  'doc-footnote',
  'doc-foreword',
  'doc-glossary',
  'doc-glossref',
  'doc-index',
  'doc-introduction',
  'doc-noteref',
  'doc-notice',
  'doc-pagebreak',
  'doc-pagefooter',
  'doc-pageheader',
  'doc-pagelist',
  'doc-part',
  'doc-preface',
  'doc-prologue',
  'doc-pullquote',
  'doc-qna',
  'doc-subtitle',
  'doc-tip',
  'doc-toc',
]) {
  ROLES.set(name, name);
}
ROLES.set('img', 'image');
ROLES.set('presentation', 'none');
ROLES.set('directory', 'list');

/** The roles a `role` attribute takes only for an element with a name
 *  (WAI-ARIA 1.2, 8.1: a landmark of no name is none), going on to its next
 *  token. */
const NAMED_ONLY = new Set(['region', 'form']);

/** WAI-ARIA's global states and properties, any of which keeps an element's
 *  role where `role=none` would take it away (9.3, "Presentational Roles
 *  Conflict Resolution"). */
const GLOBAL_ARIA = [
  'aria-atomic',
  'aria-braillelabel',
  'aria-brailleroledescription',
  'aria-busy',
  'aria-controls',
  'aria-current',
  'aria-describedby',
  'aria-description',
  'aria-details',
  'aria-disabled',
  'aria-dropeffect',
  'aria-errormessage',
  'aria-flowto',
  'aria-grabbed',
  'aria-haspopup',
  'aria-hidden',
  'aria-invalid',
  'aria-keyshortcuts',
  'aria-label',
  'aria-labelledby',
  'aria-live',
  'aria-owns',
  'aria-relevant',
  'aria-roledescription',
];

/** The roles whose name is their content (accname 1.2, "Name From
 *  Content"), where an element is named for itself. A cell's and a row's
 *  are left to the table, as Chromium leaves them. */
const NAME_FROM_CONTENT = new Set([
  'button',
  'checkbox',
  'comment',
  'heading',
  'link',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'radio',
  'sectionfooter',
  'sectionheader',
  'switch',
  'tab',
  'tooltip',
  'treeitem',
  'doc-backlink',
  'doc-biblioref',
  'doc-glossref',
  'doc-noteref',
]);

/** The roles named by the first heading in them where nothing else names
 *  them (WAI-ARIA 1.3's "name from heading"). */
const NAME_FROM_HEADING = new Set(['alertdialog', 'article', 'dialog']);

/** HTML's elements whose role is `generic`. */
const GENERIC_TAGS = new Set([
  'a',
  'abbr',
  'b',
  'bdi',
  'bdo',
  'body',
  'cite',
  'data',
  'div',
  'i',
  'kbd',
  'label',
  'legend',
  'pre',
  'q',
  'rp',
  'rt',
  'ruby',
  'samp',
  'small',
  'span',
  'u',
  'var',
]);

/** HTML's elements and the role each is (HTML-AAM 3.4), where that needs
 *  nothing but the element. */
const HTML_ROLES: Record<string, string> = {
  address: 'group',
  article: 'article',
  blockquote: 'blockquote',
  button: 'button',
  caption: 'caption',
  code: 'code',
  datalist: 'listbox',
  dd: 'definition',
  del: 'deletion',
  details: 'group',
  dfn: 'term',
  dialog: 'dialog',
  dt: 'term',
  em: 'emphasis',
  fieldset: 'group',
  figure: 'figure',
  form: 'form',
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  h4: 'heading',
  h5: 'heading',
  h6: 'heading',
  hgroup: 'group',
  hr: 'separator',
  html: 'document',
  ins: 'insertion',
  main: 'main',
  mark: 'mark',
  math: 'math',
  menu: 'list',
  meter: 'meter',
  nav: 'navigation',
  ol: 'list',
  optgroup: 'group',
  option: 'option',
  output: 'status',
  p: 'paragraph',
  progress: 'progressbar',
  s: 'deletion',
  search: 'search',
  strong: 'strong',
  sub: 'subscript',
  sup: 'superscript',
  table: 'table',
  tbody: 'rowgroup',
  textarea: 'textbox',
  tfoot: 'rowgroup',
  thead: 'rowgroup',
  time: 'time',
  tr: 'row',
  ul: 'list',
};

/** The elements a `<footer>` or a `<header>` in them is a section's rather
 *  than the page's (HTML-AAM, "scoped to the body element"). */
const SECTIONING = new Set(['article', 'aside', 'main', 'nav', 'section']);
/** The sectioning content an `<aside>` in is complementary only where it
 *  has a name. */
const SECTIONING_CONTENT = new Set(['article', 'aside', 'nav', 'section']);

/** What every element's computation shares: ids, owners and labels by
 *  tree, worked out once a tree generation. */
interface TreeIndex {
  ids: Map<string, Element>;
  /** The element whose `aria-owns` names an element, by the owned one. */
  owners: Map<Element, Element>;
  /** The labels of each control (HTML 4.10.4), in tree order. */
  labels: Map<Element, Element[]>;
}

let indexAt = -1;
let indexes = new WeakMap<AnyNode, TreeIndex>();
/** The top of the tree each node asked about is in, for the generation the
 *  indexes are of: what is noted on the way up is not walked again. */
let tops = new WeakMap<AnyNode, AnyNode>();

/** The top of the tree a node is in: its document, or the shadow root
 *  whose tree it is in, whose ids are its own. */
function topOf(node: AnyNode): AnyNode {
  const path: AnyNode[] = [];
  let at: AnyNode = node;
  for (;;) {
    const known = tops.get(at);
    if (known) {
      at = known;
      break;
    }
    path.push(at);
    if (!at.parent) break;
    at = at.parent;
  }
  for (const on of path) tops.set(on, at);
  return at;
}

function indexOf(node: AnyNode): TreeIndex {
  const generation = treeGeneration();
  if (indexAt !== generation) {
    indexes = new WeakMap();
    tops = new WeakMap();
    indexAt = generation;
  }
  const top = topOf(node);
  let index = indexes.get(top);
  if (index) return index;
  const made: TreeIndex = {
    ids: new Map(),
    owners: new Map(),
    labels: new Map(),
  };
  const owning: Element[] = [];
  const labels: Element[] = [];
  const stack: AnyNode[] = [top];
  while (stack.length) {
    const parent = stack.pop()!;
    const kids = (parent as Element).children ?? [];
    for (let i = kids.length - 1; i >= 0; i--) {
      const child = kids[i];
      if (!isElement(child)) continue;
      // a template's content is none of the document
      if (tagOf(child) !== 'template') stack.push(child);
    }
    if (parent === top || !isElement(parent)) continue;
    const id = parent.attribs.id;
    if (id !== undefined && !made.ids.has(id)) made.ids.set(id, parent);
    if (parent.attribs['aria-owns'] !== undefined) owning.push(parent);
    if (tagOf(parent) === 'label') labels.push(parent);
  }
  for (const owner of owning) {
    for (const id of tokens(owner.attribs['aria-owns'] ?? '')) {
      const owned = made.ids.get(id);
      if (!owned || made.owners.has(owned)) continue;
      // an element owns nothing it is in, which would make a loop
      let around: AnyNode | null = owner;
      while (around && around !== owned) {
        around =
          (isElement(around) && made.owners.get(around)) || around.parent;
      }
      if (!around) made.owners.set(owned, owner);
    }
  }
  for (const label of labels) {
    const control = labelTarget(label, made.ids);
    if (!control) continue;
    const list = made.labels.get(control);
    if (list) list.push(label);
    else made.labels.set(control, [label]);
  }
  index = made;
  indexes.set(top, index);
  return index;
}

/** What a label can label (HTML 4.10.2, "labelable elements"). */
function labelable(el: Element): boolean {
  const tag = tagOf(el);
  if (tag === 'input') return inputType(el) !== 'hidden';
  return (
    tag === 'button' ||
    tag === 'select' ||
    tag === 'textarea' ||
    tag === 'meter' ||
    tag === 'output' ||
    tag === 'progress'
  );
}

/** The control a `<label>` is for (HTML 4.10.4), as form.ts's
 *  `labeledControl` has it, by the ids the index has already found. */
function labelTarget(
  label: Element,
  ids: ReadonlyMap<string, Element>,
): Element | null {
  const id = attr(label, 'for');
  if (id !== undefined) {
    const named = ids.get(id);
    return named && labelable(named) ? named : null;
  }
  const stack: AnyNode[] = [...label.children].reverse();
  while (stack.length) {
    const at = stack.pop()!;
    if (!isElement(at)) continue;
    if (labelable(at)) return at;
    if (tagOf(at) === 'template') continue;
    for (let i = at.children.length - 1; i >= 0; i--)
      stack.push(at.children[i]);
  }
  return null;
}

/** An attribute's tokens, split at ASCII white space. */
function tokens(value: string): string[] {
  return value.split(/[\t\n\f\r ]+/).filter(Boolean);
}

/** ASCII white space collapsed, and taken off the ends: what a name comes
 *  to (accname 1.2 leaves other white space, a no-break space among it). */
function tidy(text: string): string {
  return text.replace(/[\t\n\f\r ]+/g, ' ').replace(/^ | $/g, '');
}

/** ASCII white space taken off the ends. */
function trimmed(text: string): string {
  return text.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '');
}

function hasText(text: string | undefined | null): text is string {
  return text != null && /[^\t\n\f\r ]/.test(text);
}

/** Whether an element is SVG's. */
function isSvg(el: Element): boolean {
  return namespaceOf(el) === SVG_NS;
}

// --- what is rendered ------------------------------------------------------

/** Whether an element has no box of its own because what is around it
 *  draws it: a drawing's elements, a `<select>`'s options, a map's areas. */
function drawnByParent(el: Element): boolean {
  if (isSvg(el))
    return tagOf(el) !== 'svg' || (isElement(el.parent) && isSvg(el.parent));
  const tag = tagOf(el);
  if (tag === 'area' || tag === 'option' || tag === 'optgroup') return true;
  const parent = el.parent;
  if (!isElement(parent)) return false;
  const up = tagOf(parent);
  return (
    up === 'select' || up === 'datalist' || up === 'optgroup' || up === 'map'
  );
}

/** The style an element is rendered with: its own, or for one something
 *  around it draws, that one's. Null where it is not rendered. */
function styleIn(el: Element, seams: AccessibilitySeams): ComputedStyle | null {
  // an `<area>` is drawn by the image its map serves, whatever `display`
  // the sheet gives it (`none`, HTML 15.3.1), so it is rendered as its map
  // is (HTML-AAM's `area`, WPT's html-aam/area-role)
  const up = el.parent;
  const start =
    tagOf(el) === 'area' && isElement(up) && tagOf(up) === 'map' ? up : el;
  for (let at: Element | null = start; at;) {
    const style = seams.styleOf(at);
    if (style) return style;
    if (!drawnByParent(at)) return null;
    const up: AnyNode | null = at.parent;
    at = isElement(up) ? up : null;
  }
  return null;
}

/** Whether an element is hidden from all users (WAI-ARIA 1.2): it, or
 *  something it is in, is not rendered. */
function hiddenFromAll(el: Element, seams: AccessibilitySeams): boolean {
  const style = styleIn(el, seams);
  return !style || style.display === 'none';
}

/** The element whose `aria-owns` takes an element in, where it holds
 *  (WAI-ARIA 1.2, `aria-owns`): what owns it is in the accessibility tree,
 *  and it is not hidden from all users. */
function ownerOf(el: Element, seams: AccessibilitySeams): Element | null {
  const owner = indexOf(el).owners.get(el);
  if (!owner) return null;
  if (hiddenFromAll(el, seams) || hidden(owner, seams)) return null;
  return owner;
}

/** The element an element is in for assistive technology: what owns it by
 *  `aria-owns`, else its parent in the flat tree. */
function axParent(el: Element, seams: AccessibilitySeams): Element | null {
  return ownerOf(el, seams) ?? flatParentOf(el as ChildNode);
}

/** Whether an element is hidden from everyone: hidden from all users, or
 *  `aria-hidden` itself or by what it is in, where it is — an element
 *  `aria-owns` takes out of a hidden subtree is not in it. */
function hidden(el: Element, seams: AccessibilitySeams): boolean {
  if (hiddenFromAll(el, seams)) return true;
  for (let at: Element | null = el; at; at = axParent(at, seams)) {
    const value = aria(at, 'aria-hidden');
    if (value !== undefined && value.trim().toLowerCase() === 'true') {
      return true;
    }
  }
  return false;
}

/** Whether what an element draws of itself is invisible, which leaves what
 *  is in it that is visible. */
function invisible(el: Element, seams: AccessibilitySeams): boolean {
  const style = styleIn(el, seams);
  return !!style && style.visibility !== 'visible';
}

// --- roles -----------------------------------------------------------------

/** The elements whose name is being worked out for their role, which
 *  asking again would never end. */
const naming = new Set<Element>();

/**
 * The name an author gave an element — `aria-labelledby`, `aria-label`,
 * `title`, and a drawing's `<title>` — which is all a role that needs a
 * name asks: a landmark's name is an author's, and asking the whole
 * computation would ask the role again.
 */
function authorName(el: Element, seams: AccessibilitySeams): string {
  const authored = ariaName(el, seams);
  if (authored) return authored;
  if (isSvg(el)) {
    const title = svgTitle(el);
    if (title) return title;
  }
  const title = attr(el, 'title');
  return hasText(title) ? title : '';
}

/** What `aria-labelledby` and `aria-label` name an element. */
function ariaName(el: Element, seams: AccessibilitySeams): string {
  if (naming.has(el)) return '';
  naming.add(el);
  try {
    const targets = labelledBy(el);
    if (targets.length) {
      const text = labelledByText(
        {
          seams,
          root: el,
          visited: new Set([el]),
          replaced: new WeakSet(),
          actions: null,
        },
        el,
        targets,
        false,
      );
      if (hasText(text)) return text;
    }
    const label = aria(el, 'aria-label');
    return hasText(label) ? trimmed(label) : '';
  } finally {
    naming.delete(el);
  }
}

/** What `role` says: the first of its tokens that is a role this element
 *  can take — a landmark that needs a name only with a name. Null where
 *  none is. */
function explicitRole(el: Element, seams: AccessibilitySeams): string | null {
  const value = aria(el, 'role');
  if (value === undefined) return null;
  for (const token of tokens(value)) {
    const role = ROLES.get(token.toLowerCase());
    if (!role) continue;
    if (NAMED_ONLY.has(role) && !authorName(el, seams)) continue;
    return role;
  }
  return null;
}

/** Whether `role=none` gives way to the element's own role (WAI-ARIA 1.2,
 *  9.3): where it can take the focus, or has a global ARIA attribute. */
function presentationConflicts(el: Element): boolean {
  if (focusableElement(el)) return true;
  for (const name of GLOBAL_ARIA) {
    if (el.attribs[name] !== undefined) return true;
  }
  return false;
}

/** An element's explicit role as it stands: `none` only where nothing
 *  conflicts with it. */
function ownExplicitRole(
  el: Element,
  seams: AccessibilitySeams,
): string | null {
  const role = explicitRole(el, seams);
  if (role === 'none' && presentationConflicts(el)) return null;
  return role;
}

/** Whether an element says it is presentational, and nothing it has
 *  conflicts with that. */
function presentational(el: Element, seams: AccessibilitySeams): boolean {
  return ownExplicitRole(el, seams) === 'none';
}

/** The role of an `<li>`: a list's item where it is in one, through
 *  anything that is no more than generic, and generic where it is in none
 *  or the list it is in is presentational (WAI-ARIA 1.2, 9.3: a required
 *  owned element of a presentational parent is presentational too). */
function listItemRole(el: Element, seams: AccessibilitySeams): string {
  for (let at = axParent(el, seams); at; at = axParent(at, seams)) {
    const tag = tagOf(at);
    const explicit = ownExplicitRole(at, seams);
    if (explicit === 'list') return 'listitem';
    if (tag === 'ul' || tag === 'ol' || tag === 'menu') {
      return explicit === 'none' || explicit === 'generic'
        ? 'generic'
        : explicit
          ? 'generic'
          : 'listitem';
    }
    if (explicit === 'none' || explicit === 'generic') continue;
    if (explicit) return 'generic';
    if (GENERIC_TAGS.has(tag)) continue;
    return 'generic';
  }
  return 'generic';
}

/** The table an element of one is in. */
function tableAround(el: Element): Element | null {
  for (let at = el.parent; at && isElement(at); at = at.parent) {
    if (tagOf(at) === 'table') return at;
  }
  return null;
}

/** Whether the table an element is part of is a grid, whose cells are
 *  grid cells. */
function inGrid(el: Element, seams: AccessibilitySeams): boolean {
  const table = tableAround(el);
  if (!table) return false;
  const role = ownExplicitRole(table, seams);
  return role === 'grid' || role === 'treegrid';
}

/** A `<th>`'s role: a row's header where it heads a row, a column's
 *  elsewhere (HTML-AAM, by its `scope`, and else by where it is). */
function headerRole(el: Element): string {
  const scope = (attr(el, 'scope') ?? '').trim().toLowerCase();
  if (scope === 'row' || scope === 'rowgroup') return 'rowheader';
  if (scope === 'col' || scope === 'colgroup') return 'columnheader';
  const row = el.parent;
  if (!isElement(row) || tagOf(row) !== 'tr') return 'columnheader';
  const group = row.parent;
  if (isElement(group) && tagOf(group) === 'thead') return 'columnheader';
  // a header among data cells heads its row
  for (const cell of row.children) {
    if (isElement(cell) && tagOf(cell) === 'td') return 'rowheader';
  }
  return 'columnheader';
}

/** Whether an element is in one of `tags`, or in an element of one of
 *  `roles`, short of the `<body>`. */
function scopedBy(
  el: Element,
  tags: ReadonlySet<string>,
  roles: ReadonlySet<string>,
): boolean {
  for (let at = flatParentOf(el as ChildNode); at; at = flatParentOf(at)) {
    const tag = tagOf(at);
    if (tag === 'body') return false;
    const role = tokens(aria(at, 'role') ?? '')[0]?.toLowerCase();
    if (role && ROLES.has(role)) {
      if (roles.has(ROLES.get(role)!)) return true;
      continue;
    }
    if (tags.has(tag)) return true;
  }
  return false;
}

const SECTIONING_ROLES = new Set([
  'article',
  'complementary',
  'main',
  'navigation',
  'region',
]);
const SECTIONING_CONTENT_ROLES = new Set([
  'article',
  'complementary',
  'navigation',
  'region',
]);

/** An `<input>`'s role, by its type (HTML-AAM 3.4). */
function inputRole(el: Element): string {
  const list = attr(el, 'list') !== undefined;
  switch (inputType(el)) {
    case 'button':
    case 'image':
    case 'reset':
    case 'submit':
      return 'button';
    case 'checkbox':
      return attr(el, 'switch') !== undefined ? 'switch' : 'checkbox';
    case 'radio':
      return 'radio';
    case 'range':
      return 'slider';
    case 'number':
      return 'spinbutton';
    case 'search':
      return list ? 'combobox' : 'searchbox';
    case 'email':
    case 'tel':
    case 'text':
    case 'url':
    case 'password':
      return list ? 'combobox' : 'textbox';
    case 'hidden':
      return 'none';
    default:
      return 'generic';
  }
}

/** An SVG element's role (SVG-AAM 6.2). */
function svgRole(el: Element, seams: AccessibilitySeams): string {
  const tag = tagOf(el);
  switch (tag) {
    case 'svg': {
      const up = flatParentOf(el as ChildNode);
      return up && isSvg(up) ? 'group' : 'graphics-document';
    }
    case 'a':
      return attr(el, 'href') !== undefined ||
        attr(el, 'xlink:href') !== undefined
        ? 'link'
        : 'group';
    case 'g':
      return authorName(el, seams) ? 'group' : 'generic';
    case 'image':
      return 'image';
    case 'text':
      return 'group';
    case 'circle':
    case 'ellipse':
    case 'line':
    case 'path':
    case 'polygon':
    case 'polyline':
    case 'rect':
    case 'use':
      return authorName(el, seams) ? 'graphics-symbol' : 'generic';
    default:
      return 'generic';
  }
}

/** Whether a `<summary>` is its `<details>`' summary, which is its button. */
function isSummaryElement(el: Element): boolean {
  const details = el.parent;
  if (!isElement(details) || tagOf(details) !== 'details') return false;
  for (const child of details.children) {
    if (isElement(child) && tagOf(child) === 'summary') return child === el;
  }
  return false;
}

/** An element's role where `role` says nothing (HTML-AAM 3.4). */
function implicitRole(el: Element, seams: AccessibilitySeams): string {
  if (isSvg(el)) return svgRole(el, seams);
  const tag = tagOf(el);
  switch (tag) {
    case 'a':
    case 'area':
      return attr(el, 'href') !== undefined ? 'link' : 'generic';
    case 'aside':
      return scopedBy(el, SECTIONING_CONTENT, SECTIONING_CONTENT_ROLES) &&
        !authorName(el, seams)
        ? 'generic'
        : 'complementary';
    case 'footer':
      return scopedBy(el, SECTIONING, SECTIONING_ROLES)
        ? 'sectionfooter'
        : 'contentinfo';
    case 'header':
      return scopedBy(el, SECTIONING, SECTIONING_ROLES)
        ? 'sectionheader'
        : 'banner';
    case 'img': {
      // an image whose `alt` is empty is presentational, unless an author
      // names it otherwise
      const alt = attr(el, 'alt');
      if (alt !== undefined && !hasText(alt) && !ariaName(el, seams)) {
        return 'none';
      }
      return 'image';
    }
    case 'input':
      return inputRole(el);
    case 'li':
      return listItemRole(el, seams);
    case 'section':
      return authorName(el, seams) ? 'region' : 'generic';
    case 'select':
      return attr(el, 'multiple') !== undefined ||
        Number(attr(el, 'size') ?? '0') > 1
        ? 'listbox'
        : 'combobox';
    case 'summary':
      return isSummaryElement(el) ? 'button' : 'generic';
    case 'td':
      return inGrid(el, seams) ? 'gridcell' : 'cell';
    case 'th':
      return headerRole(el);
  }
  return HTML_ROLES[tag] ?? 'generic';
}

/** Whether the table an element is a part of is presentational, which
 *  makes the parts it requires presentational too (WAI-ARIA 1.2, 9.3). */
function inheritsPresentation(el: Element, seams: AccessibilitySeams): boolean {
  switch (tagOf(el)) {
    case 'td':
    case 'th':
    case 'tr':
    case 'tbody':
    case 'thead':
    case 'tfoot': {
      const table = tableAround(el);
      return !!table && presentational(table, seams);
    }
  }
  return false;
}

/** The role an element without one of its own is raised to where it is
 *  something a user can do something with (HTML-AAM, "minimum role"). */
function minimumRole(el: Element, role: string): string {
  if (role !== 'generic') return role;
  const draggable = attr(el, 'draggable');
  if (
    attr(el, 'autofocus') !== undefined ||
    attr(el, 'popover') !== undefined ||
    (draggable !== undefined && draggable.trim().toLowerCase() !== 'false')
  ) {
    return 'group';
  }
  return role;
}

/** An element's computed role (Core-AAM, "Computed Role"). */
export function computedRole(el: Element, seams: AccessibilitySeams): string {
  if (aria(el, 'role') === undefined && inheritsPresentation(el, seams)) {
    return 'generic';
  }
  const explicit = ownExplicitRole(el, seams);
  if (explicit === 'none') return minimumRole(el, 'generic');
  if (explicit) return minimumRole(el, explicit);
  const own = implicitRole(el, seams);
  // what is presentational of itself stays so
  if (own === 'none') return own;
  // a control `role=none` could not take away is what it is
  return minimumRole(el, focusGroupRole(el, own, seams) ?? own);
}

/**
 * The role a focusgroup implies where an element has none of its own, or
 * only a generic one (the scoped focusgroup explainer, "Implied roles"): an
 * owner its behavior's — a toolbar, a tablist — and an item the one that
 * goes in it — a tab, a radio — where its owner's role is the behavior's,
 * and a button too but in a feed, whose item is an article. Null where it
 * implies none.
 */
function focusGroupRole(
  el: Element,
  own: string,
  seams: AccessibilitySeams,
): string | null {
  if (el.attribs.focusgroup !== undefined && own === 'generic') {
    const group = focusGroupOf(el);
    if (group) return OWNER_ROLES[group.behavior];
  }
  if (own !== 'generic' && own !== 'button') return null;
  if (!focusableElement(el)) return null;
  const owner = focusGroupOwnerOf(el);
  const group = owner && focusGroupOf(owner);
  if (!group) return null;
  const role = ITEM_ROLES[group.behavior];
  if (!role || (own === 'button' && group.behavior === 'feed')) return null;
  return computedRole(owner, seams) === OWNER_ROLES[group.behavior]
    ? role
    : null;
}

// --- names -----------------------------------------------------------------

/** Where a walk of the computation is. */
interface Walk {
  seams: AccessibilitySeams;
  /** The element whose name is being computed. */
  root: Element;
  /** What the walk has read already: each node is read once (accname 1.2,
   *  2F.iii), the root from the start. */
  visited: Set<AnyNode>;
  /** The elements whose part of a name came from something other than
   *  what they hold — a reference, an attribute, a value — which stand
   *  apart from the text around them, as a word of their own. */
  replaced: WeakSet<Element>;
  /** What the named element's `aria-actions` names: its actions', and no
   *  part of its name, wherever what is read for it holds them. */
  actions: Set<Element> | null;
}

/** How a node is being read. */
interface Step {
  /** Through `aria-labelledby`, which is not followed again. */
  labelledBy: boolean;
  /** As part of another element's name — its content, a label's, a
   *  reference's — where an embedded control is its value. */
  inName: boolean;
  /** In a subtree whose top a reference named while it was hidden, all of
   *  which is read. */
  revealed: boolean;
}

/** An element by id in the tree `from` is in. */
function byId(from: Element, id: string): Element | null {
  return referenceTargetOf(indexOf(from).ids.get(id) ?? null);
}

/** What references to elements refer to (`referenceTargetOf`). */
function referred(targets: readonly Element[]): Element[] {
  return targets.flatMap((target) => referenceTargetOf(target) ?? []);
}

/** The elements `aria-labelledby` names that there are. */
function labelledBy(el: Element): Element[] {
  // the elements a page's script set, each of them that is in the element's
  // tree or one around it (HTML 2.6.1, "get the attr-associated elements")
  // — while the attribute is the `''` setting them left, since a value
  // the page wrote since names ids again
  const set = ARIA_ELEMENTS.get(el)?.get('aria-labelledby');
  if (set && attr(el, 'aria-labelledby') === '') {
    // walked to each tree's top as it stands: `topOf` keeps its answers
    // until the next index, which a page's change is ahead of
    const rootOf = (node: AnyNode): AnyNode => {
      let at = node;
      while (at.parent) at = at.parent;
      return at;
    };
    const trees = new Set<AnyNode>();
    for (let top: AnyNode | null = rootOf(el); top;) {
      trees.add(top);
      const host = shadowHostOf(top);
      top = host ? rootOf(host) : null;
    }
    return referred(set.filter((target) => trees.has(rootOf(target))));
  }
  // what a custom element's internals were given, where the element says
  // nothing of its own (HTML 4.13.7.6): its attribute goes over it, even
  // one that names no element
  const defaults = ARIA_DEFAULT_ELEMENTS.get(el)?.get('aria-labelledby');
  if (defaults && attr(el, 'aria-labelledby') === undefined) {
    return referred(defaults.filter((target) => target.parent !== null));
  }
  const value = aria(el, 'aria-labelledby');
  if (value === undefined) return [];
  const out: Element[] = [];
  for (const id of tokens(value)) {
    const target = byId(el, id);
    if (target) out.push(target);
  }
  return out;
}

/** What the elements `aria-labelledby` names come to, each a name of its
 *  own, joined by spaces (accname 1.2, 2B). */
function labelledByText(
  walk: Walk,
  el: Element,
  targets: readonly Element[],
  revealed: boolean,
): string {
  const parts: string[] = [];
  for (const target of targets) {
    // what one reference read is not read again by the next, nor by the
    // content after it; the element itself is read where it names itself
    const self = target === walk.root;
    if (self) walk.visited.delete(target);
    const text = tidy(
      textAlternative(walk, target, {
        labelledBy: true,
        inName: true,
        revealed:
          revealed ||
          hidden(target, walk.seams) ||
          invisible(target, walk.seams),
      }),
    );
    if (self) walk.visited.add(target);
    if (text) parts.push(text);
  }
  return parts.join(' ');
}

/** An element's accessible name (accname 1.2, 4.3). */
export function accessibleName(el: Element, seams: AccessibilitySeams): string {
  const walk: Walk = {
    seams,
    root: el,
    visited: new Set([el]),
    replaced: new WeakSet(),
    actions: actionsOf(el),
  };
  return tidy(
    textAlternative(walk, el, {
      labelledBy: false,
      inName: false,
      revealed: false,
    }),
  );
}

/** What an element is to assistive technology: its role and its name. An
 *  element hidden from all users, which nothing renders, is in no
 *  accessibility tree, and its role is `none`, as Chromium and Firefox
 *  answer it: a popover that is not showing, which shows as a `group`
 *  (WPT's popover-minimum-role). */
export function accessibleElement(
  el: Element,
  seams: AccessibilitySeams,
): AccessibleElement {
  const role = hiddenFromAll(el, seams) ? 'none' : computedRole(el, seams);
  return { role, name: accessibleName(el, seams), ...statesOf(el, role) };
}

/** The roles a control embedded in another's name stands in it for by its
 *  value (accname 1.2, 2C). */
const EMBEDDED = new Set([
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'slider',
  'spinbutton',
  'scrollbar',
  'progressbar',
  'meter',
]);

/** What an embedded control is in another's name: a field's text, a
 *  choice's selected options, a range's value. */
function embeddedValue(
  walk: Walk,
  el: Element,
  role: string,
  step: Step,
): string {
  const tag = tagOf(el);
  const inner: Step = { ...step, inName: true };
  if (role === 'textbox' || role === 'searchbox') {
    if (tag === 'input' || tag === 'textarea') return walk.seams.value(el);
    return contentOf(walk, el, inner);
  }
  if (role === 'combobox' || role === 'listbox') {
    if (tag === 'select') {
      return selectedOptions(el)
        .map((option) => optionLabel(option))
        .join(' ');
    }
    if (tag === 'input') return walk.seams.value(el);
    if (role === 'listbox') {
      const chosen: string[] = [];
      const find = (node: AnyNode): void => {
        for (const child of flatChildrenOf(node)) {
          if (!isElement(child)) continue;
          const selected = (aria(child, 'aria-selected') ?? '').trim();
          if (
            selected === 'true' &&
            computedRole(child, walk.seams) === 'option'
          ) {
            chosen.push(tidy(textAlternative(walk, child, inner)));
          } else find(child);
        }
      };
      find(el);
      return chosen.join(' ');
    }
    return contentOf(walk, el, inner);
  }
  // a range
  const text = aria(el, 'aria-valuetext');
  if (hasText(text)) return text;
  const now = aria(el, 'aria-valuenow');
  if (hasText(now)) return trimmed(now);
  if (tag === 'input') return walk.seams.value(el);
  if (tag === 'meter' || tag === 'progress') return attr(el, 'value') ?? '';
  return '';
}

/** The text alternative of a node (accname 1.2, 4.3.2, step 2). */
function textAlternative(walk: Walk, node: AnyNode, step: Step): string {
  const { seams } = walk;
  if (isText(node)) return textOf(walk, node, step);
  if (!isElement(node)) return '';
  const el = node;
  const atRoot = el === walk.root && !step.inName;
  if (!atRoot) {
    if (walk.visited.has(el)) return '';
    walk.visited.add(el);
  }
  // 2A: what is hidden is no part of a name, but where a reference named
  // it; the element named is named whether or not it is rendered, as a
  // closed dialog or a player with no controls is
  if (!step.revealed && !atRoot && hidden(el, seams)) return '';
  // a slot is where what is assigned to it is drawn, and nothing of its own
  if (step.inName && tagOf(el) === 'slot') return contentOf(walk, el, step);
  // 2B: aria-labelledby, which is not followed from what it names
  if (!step.labelledBy) {
    const targets = labelledBy(el);
    if (targets.length) {
      const text = labelledByText(walk, el, targets, step.revealed);
      if (hasText(text)) return apart(walk, el, text);
    }
  }
  const role = computedRole(el, seams);
  // 2C: a control embedded in another's name is what it holds
  if (step.inName && el !== walk.root && EMBEDDED.has(role)) {
    return apart(walk, el, embeddedValue(walk, el, role, step));
  }
  // 2D: aria-label
  const label = aria(el, 'aria-label');
  if (hasText(label)) return apart(walk, el, trimmed(label));
  // 2E: the host language's own label
  if (!presentational(el, seams)) {
    const native = hostLanguageName(walk, el, step);
    if (native !== null) return apart(walk, el, native);
  }
  // 2F: the content, where the role is named by it or this is part of
  // another's name
  if (step.inName || NAME_FROM_CONTENT.has(role) || contentNamed(el)) {
    const content = contentOf(walk, el, step);
    if (hasText(content)) return content;
    // a space in what another's name is made of still sets words apart
    if (step.inName && content && !hasText(attr(el, 'title'))) return ' ';
  }
  // a dialog or an article its first heading names
  if (atRoot && NAME_FROM_HEADING.has(role)) {
    const heading = firstHeading(walk, el);
    if (heading) return heading;
  }
  // 2I: the tooltip
  const title = attr(el, 'title');
  if (hasText(title)) return apart(walk, el, title);
  return '';
}

/** A part of a name that is not what an element holds, noted so that the
 *  content around it sets it apart. */
function apart(walk: Walk, el: Element, text: string): string {
  if (text) walk.replaced.add(el);
  return text;
}

/** HTML's elements whose name is their content though their role is
 *  not named by it. */
function contentNamed(el: Element): boolean {
  return tagOf(el) === 'summary' && isSummaryElement(el);
}

/** A text node's text: what the document draws of it, and where it draws
 *  none and what holds it is shown by what is around it, or is hidden and
 *  named by a reference, its data. */
function textOf(walk: Walk, node: Text, step: Step): string {
  const { seams } = walk;
  const parent = node.parent;
  const host = isElement(parent)
    ? parent
    : parent
      ? shadowHostOf(parent)
      : null;
  if (
    !step.revealed &&
    host &&
    (hidden(host, seams) || invisible(host, seams))
  ) {
    return '';
  }
  const drawn = seams.drawnText(node);
  if (drawn !== null) return drawn;
  if (step.revealed || (host && !seams.styleOf(host) && styleIn(host, seams))) {
    return node.data.replace(/[\t\n\f\r ]+/g, ' ');
  }
  return '';
}

/** The host of a shadow root, for the text at its top. */
function shadowHostOf(node: AnyNode): Element | null {
  const host = (node as { host?: unknown }).host;
  return host && isElement(host as AnyNode) ? (host as Element) : null;
}

/** What an element's children come to, with what its `::before` and
 *  `::after` draw (accname 1.2, 2F), each child that is a box of its own
 *  set off by spaces. What `aria-owns` takes elsewhere is read there, and
 *  what it takes in is read last. */
function contentOf(walk: Walk, el: Element, step: Step): string {
  const { seams } = walk;
  const inner: Step = { ...step, inName: true };
  const shown = step.revealed || !invisible(el, seams);
  let text = '';
  if (shown) {
    if (step.labelledBy && styleIn(el, seams)?.display === 'list-item') {
      const marker = seams.generated(el, 'marker');
      if (marker) text += `${marker} `;
    }
    text += seams.generated(el, 'before') ?? '';
  }
  for (const child of flatChildrenOf(el)) {
    if (isElement(child)) {
      const owner = ownerOf(child, seams);
      if (owner && owner !== el) continue;
      if (walk.actions?.has(child)) continue;
    }
    text += childText(walk, child, inner);
  }
  // what it takes in from elsewhere stands apart from what it holds
  for (const owned of ownedBy(el, seams)) {
    if (flatParentOf(owned as ChildNode) !== el) {
      const part = childText(walk, owned, inner);
      if (part) text += ` ${part} `;
    }
  }
  if (shown) text += seams.generated(el, 'after') ?? '';
  return text;
}

/** The displays whose box sits on its line among the text around it. */
const INLINE = new Set([
  'inline',
  'contents',
  'ruby',
  'ruby-base',
  'ruby-text',
]);

/** One child's part of its parent's content, set off by spaces where it is
 *  a box of its own. */
function childText(walk: Walk, child: AnyNode, step: Step): string {
  if (isText(child)) return textAlternative(walk, child, step);
  if (!isElement(child)) return '';
  if (tagOf(child) === 'br') return ' ';
  const text = textAlternative(walk, child, step);
  if (!text) return '';
  if (walk.replaced.has(child)) return ` ${text} `;
  const style = walk.seams.styleOf(child);
  if (!style || INLINE.has(style.display)) return text;
  return ` ${text} `;
}

/** The elements an element's `aria-actions` names, or null for none. */
function actionsOf(el: Element): Set<Element> | null {
  const value = aria(el, 'aria-actions');
  if (value === undefined) return null;
  const out = new Set<Element>();
  for (const id of tokens(value)) {
    const target = byId(el, id);
    if (target) out.add(target);
  }
  return out;
}

/** The elements an element's `aria-owns` takes in, in its order. */
function ownedBy(el: Element, seams: AccessibilitySeams): Element[] {
  const value = aria(el, 'aria-owns');
  if (value === undefined) return [];
  const index = indexOf(el);
  const out: Element[] = [];
  for (const id of tokens(value)) {
    const owned = index.ids.get(id);
    if (owned && ownerOf(owned, seams) === el) out.push(owned);
  }
  return out;
}

/** The name of the first heading in a dialog or an article, depth first. */
function firstHeading(walk: Walk, el: Element): string {
  const find = (node: AnyNode): Element | null => {
    for (const child of flatChildrenOf(node)) {
      if (!isElement(child) || hidden(child, walk.seams)) continue;
      if (computedRole(child, walk.seams) === 'heading') return child;
      const deeper = find(child);
      if (deeper) return deeper;
    }
    return null;
  };
  const heading = find(el);
  return heading ? accessibleName(heading, walk.seams) : '';
}

/** What an element's labels come to, each read as content and joined by
 *  spaces, or null where it has none that says anything. */
function labelsText(walk: Walk, el: Element, step: Step): string | null {
  const labels = referenceTargets.any
    ? labelsFor(el)
    : indexOf(el).labels.get(el);
  if (!labels?.length) return null;
  const parts: string[] = [];
  for (const label of labels) {
    if (!step.revealed && hidden(label, walk.seams)) continue;
    if (walk.visited.has(label)) continue;
    walk.visited.add(label);
    const own = aria(label, 'aria-label');
    const text = tidy(
      hasText(own) ? own : contentOf(walk, label, { ...step, inName: true }),
    );
    if (text) parts.push(text);
  }
  const joined = parts.join(' ');
  return hasText(joined) ? joined : null;
}

/** The first child of an element with a tag that is shown, read as content:
 *  a fieldset's legend, a table's caption, a figure's caption. */
function firstChildName(
  walk: Walk,
  el: Element,
  tag: string,
  step: Step,
): string | null {
  for (const child of el.children) {
    if (!isElement(child) || tagOf(child) !== tag) continue;
    if (!step.revealed && hidden(child, walk.seams)) continue;
    const text = tidy(textAlternative(walk, child, { ...step, inName: true }));
    return text || null;
  }
  return null;
}

/** An SVG element's first `<title>` child's text (SVG-AAM 5.2). */
function svgTitle(el: Element): string | null {
  for (const child of el.children) {
    if (isElement(child) && tagOf(child) === 'title') {
      return tidy(rawText(child)) || null;
    }
  }
  return null;
}

function rawText(node: AnyNode): string {
  if (isText(node)) return node.data;
  if (!isElement(node)) return '';
  let out = '';
  for (const child of node.children) out += rawText(child);
  return out;
}

/** Whether a figure holds nothing but an element and its caption. */
function onlyContent(figure: Element, el: Element): boolean {
  for (const child of figure.children) {
    if (child === el) continue;
    if (isText(child)) {
      if (hasText(child.data)) return false;
    } else if (isElement(child) && tagOf(child) !== 'figcaption') return false;
  }
  return true;
}

/** The fields a placeholder names where nothing else does. */
const PLACEHOLDERS = new Set([
  'text',
  'password',
  'search',
  'tel',
  'email',
  'url',
  'number',
]);

/** A field's title, then its placeholder. */
function titleOrPlaceholder(el: Element): string | null {
  const title = attr(el, 'title');
  if (hasText(title)) return title;
  const placeholder = attr(el, 'placeholder');
  if (hasText(placeholder)) return placeholder;
  const hint = aria(el, 'aria-placeholder');
  if (hasText(hint)) return hint;
  return null;
}

/**
 * The host language's name for an element (accname 1.2, 2E, by HTML-AAM's
 * "accessible name computations by element" and SVG-AAM's): null where it
 * has none of its own and the computation goes on, a string — empty, for
 * an image whose `alt` is — where it has.
 */
function hostLanguageName(walk: Walk, el: Element, step: Step): string | null {
  if (isSvg(el)) {
    const title = svgTitle(el);
    if (title) return title;
    // a link's own title, XLink's
    const link = tagOf(el) === 'a' ? attr(el, 'xlink:title') : undefined;
    return hasText(link) ? link : null;
  }
  const tag = tagOf(el);
  switch (tag) {
    case 'input': {
      const type = inputType(el);
      const labels = labelsText(walk, el, step);
      if (labels) return labels;
      if (type === 'button' || type === 'submit' || type === 'reset') {
        const value = attr(el, 'value');
        if (hasText(value)) return value;
        if (type === 'submit') return 'Submit';
        if (type === 'reset') return 'Reset';
        return null;
      }
      if (type === 'image') {
        const alt = attr(el, 'alt');
        if (alt !== undefined) return hasText(alt) ? alt : '';
        const value = attr(el, 'value');
        if (hasText(value)) return value;
        const title = attr(el, 'title');
        return hasText(title) ? title : 'Submit Query';
      }
      if (type === 'hidden') return '';
      if (PLACEHOLDERS.has(type)) return titleOrPlaceholder(el);
      return null;
    }
    case 'textarea':
      return labelsText(walk, el, step) ?? titleOrPlaceholder(el);
    case 'select':
    case 'meter':
    case 'progress':
    case 'output':
    case 'button':
      return labelsText(walk, el, step);
    case 'fieldset':
      return firstChildName(walk, el, 'legend', step);
    case 'table':
      return firstChildName(walk, el, 'caption', step);
    case 'img':
    case 'area': {
      const alt = attr(el, 'alt');
      if (alt !== undefined) return hasText(alt) ? alt : '';
      if (tag === 'img' && !hasText(attr(el, 'title'))) {
        // an image with no text of its own that is all its figure shows is
        // named by the figure's caption
        const figure = el.parent;
        if (
          isElement(figure) &&
          tagOf(figure) === 'figure' &&
          onlyContent(figure, el)
        ) {
          return firstChildName(walk, figure, 'figcaption', step);
        }
      }
      return null;
    }
    case 'optgroup':
    case 'option': {
      const label = attr(el, 'label');
      return hasText(label) ? label : null;
    }
  }
  return null;
}

/** The roles react-x11's accessibility layer maps (its `KNOWN_ROLES`). */
const CORE_ROLES = new Set([
  'alert',
  'alertdialog',
  'article',
  'banner',
  'blockquote',
  'button',
  'caption',
  'cell',
  'checkbox',
  'columnheader',
  'combobox',
  'comment',
  'complementary',
  'contentinfo',
  'dialog',
  'document',
  'form',
  'grid',
  'gridcell',
  'group',
  'heading',
  'link',
  'list',
  'listbox',
  'listitem',
  'log',
  'main',
  'marquee',
  'math',
  'menu',
  'menubar',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'meter',
  'navigation',
  'note',
  'option',
  'paragraph',
  'progressbar',
  'radio',
  'radiogroup',
  'region',
  'row',
  'rowheader',
  'scrollbar',
  'search',
  'searchbox',
  'separator',
  'slider',
  'spinbutton',
  'status',
  'switch',
  'tab',
  'table',
  'tablist',
  'tabpanel',
  'term',
  'textbox',
  'timer',
  'toolbar',
  'tooltip',
  'tree',
  'treegrid',
  'treeitem',
]);

/** A computed role by the name react-x11's accessibility layer takes it
 *  under — its `img` for ARIA's `image` — or null for one it has none
 *  for, which leaves the node core's own default. */
export function coreRoleOf(role: string): string | null {
  if (role === 'image') return 'img';
  return CORE_ROLES.has(role) ? role : null;
}
