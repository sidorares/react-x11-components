// Forms: what a submission carries, where it goes, and how it is encoded.
//
// Submitting a form is following a link the form writes. `<Html>` works the
// link out — the entry list HTML builds from the form's controls (HTML
// 4.10.21.4, "constructing the entry list"), encoded as the form's `enctype`
// says, for its `action` resolved against the document's base, by its
// `method` — and hands it to `onSubmit`, as it hands a link's `href` to
// `onLink`. It sends nothing: whether a POST goes anywhere is the host's to
// decide, as whether an image loads is.
//
// Pure, and asked of a DOM with no display: which controls belong to which
// form, which of them a submission carries and what Enter in a field does are
// where the subtle bugs are, and none of it needs a widget.
//
// What a control holds *now* is the one thing the markup does not say. A
// typed text is the widget's, and `FormState` keeps it for the submission and
// for the widget's next mount; a checkbox, a radio and a `<select>` keep
// theirs in the DOM's attributes, where `:checked` reads them, and
// `FormState` remembers what those attributes were so a reset can put them
// back.
import { encodingOf, loadedEncodings, outputEncoding } from './encoding.js';
import * as DomUtils from 'domutils';
import type { AnyNode, ChildNode, Element, ParentNode } from 'domhandler';

import type { HtmlFile } from './files.js';
import type { HtmlNavigationSource } from './popups.js';
import {
  ATTRIBUTE_SPACES,
  HTML_NAMESPACE,
  NON_RENDERED,
  attr,
  childrenOf,
  elementsIn,
  isDropDown,
  isElement,
  isForeign,
  isStyleOrScript,
  namespaceOf,
  parsedForm,
  referenceTargetOf,
  referenceTargets,
  ShadowRoot,
  shadowRootOf,
  tagOf,
  treeGeneration,
} from './dom.js';
import type { HtmlChange } from './dom.js';
import { resolveUrl } from './url.js';
import { colorWellRgba } from './css/color.js';

export type FormMethod = 'get' | 'post';

export type FormEnctype =
  'application/x-www-form-urlencoded' | 'multipart/form-data' | 'text/plain';

/** A form, submitted: everything a host needs to make the request. */
export interface FormSubmission {
  /** The `<form>`. */
  form: Element;
  /**
   * The button that submitted it — a submit `<button>`, an `<input
   * type=submit>` or an `<input type=image>` — or null for Enter in a form
   * that has none.
   */
  submitter: Element | null;
  method: FormMethod;
  /**
   * Where the request goes: the action, resolved against the document's
   * base, and for a GET with the entries as its query — so a GET is a link
   * to exactly this.
   */
  url: string;
  enctype: FormEnctype;
  /** The name–value pairs the form carries, in tree order, unencoded. A
   *  file field's value is the name of its file: always empty here. */
  entries: [name: string, value: string][];
  /** A POST's body, encoded as `enctype` says; null for a GET. Bytes where
   *  a file is in it, which no string holds. */
  body: string | Uint8Array | null;
  /** The `Content-Type` a POST's body goes with — `multipart/form-data`'s
   *  names its boundary; null for a GET. */
  contentType: string | null;
  /**
   * The browsing context it asked for: `formtarget` on the button, `target`
   * on the form, or `<base target>`. `'_blank'` is a new one; empty is the
   * one the document is in.
   */
  target: string;
  /**
   * The document that sent it, where it opens a window of no opener and a
   * page's scripts run: its address and referrer policy, which the new
   * window is referred by (HTML 7.4.2.2), with no `referrer` where the
   * form said `noreferrer`. A host that opens a tab for it hands it to its
   * navigation as `navigate`'s `source` is handed, or the window has no
   * referrer.
   */
  source?: HtmlNavigationSource;
}

/** Where a submission's relative URLs resolve, and the document it leaves. */
export interface SubmitContext {
  /** What the document's relative URLs resolve against: its `<base href>`,
   *  or the URL it came from. */
  base: string | null;
  /** The URL the document came from — an empty `action` is it (HTML
   *  4.10.21.3, step 11), not its base. Defaults to `base`. */
  documentUrl?: string | null;
  /** What a text control holds now, where that is not what its markup
   *  says: typed text. `undefined` is "what the markup says". */
  live?: (el: Element) => string | undefined;
  /** Where an `<input type=image>` submitter was pressed, in CSS pixels
   *  from its top left. */
  point?: { x: number; y: number };
  /** `multipart/form-data`'s boundary. Made up when absent; a test pins it. */
  boundary?: string;
  /** The label of the document's encoding, which a form with no
   *  `accept-charset` is sent in. UTF-8 where absent. */
  encoding?: string;
  /** The entry list a page's script made, its `formdata` listeners
   *  having added to it (HTML 4.10.21.4), in place of the controls': a
   *  file's entry is the controls' file of that name, in turn, and one a
   *  script made goes with no bytes. */
  entries?: readonly SubmittedEntry[];
}

/** An entry of the list a script made: its name, and its value or a
 *  file's name. */
export interface SubmittedEntry {
  name: string;
  value: string;
  file: boolean;
  /** A file the page made, which no control chose: what goes in its part,
   *  where no file a control chose has its name. */
  made?: HtmlFile;
}

// --- which controls, in which form ---------------------------------------------

/** The elements that can be submitted (HTML 4.10.2, "submittable"). */
const SUBMITTABLE = new Set(['button', 'input', 'select', 'textarea']);

/** Whether an element is one: an `<input>` a drawing or a `<math>` holds is
 *  only a name, which no form owns. */
function isSubmittable(el: Element): boolean {
  return (
    (SUBMITTABLE.has(tagOf(el)) && !isForeign(el)) || FORM_ASSOCIATED.has(el)
  );
}

/** Every `<input type>` HTML knows. Any other type, or none, is a text
 *  field. */
const INPUT_TYPES = new Set([
  'hidden',
  'text',
  'search',
  'tel',
  'url',
  'email',
  'password',
  'date',
  'month',
  'week',
  'time',
  'datetime-local',
  'number',
  'range',
  'color',
  'checkbox',
  'radio',
  'file',
  'submit',
  'image',
  'reset',
  'button',
]);

/** The fields that make Enter in a form with no submit button do nothing
 *  when there is more than one of them (HTML 4.10.21.2). */
const BLOCKS_IMPLICIT = new Set([
  'text',
  'search',
  'email',
  'url',
  'tel',
  'password',
  'number',
]);

/** An `<input>`'s type state: its `type`, lowercased, or `text` where it
 *  names none HTML knows. */
export function inputType(el: Element): string {
  const type = (attr(el, 'type') ?? '').trim().toLowerCase();
  if (type === 'radio') radioEver = true;
  return INPUT_TYPES.has(type) ? type : 'text';
}

let radioEver = false;

/** Whether any input has been asked for its type and was a radio button,
 *  which a tree change asks before it looks for one whose group it moved. */
export function anyRadio(): boolean {
  return radioEver;
}

/**
 * What pressing a control does: submits its form, resets it, nothing
 * (`'button'`) — or null for something that is not a button at all. A
 * `<button>` with no `type`, or one HTML does not know, submits, but for
 * one with a `command` or a `commandfor`.
 */
export function buttonType(el: Element): 'submit' | 'reset' | 'button' | null {
  const tag = tagOf(el);
  if (tag === 'button') {
    const type = (attr(el, 'type') ?? '').trim().toLowerCase();
    if (type === 'reset' || type === 'button' || type === 'submit') return type;
    // the Auto state: a submit button, but for one that runs a command
    // (HTML 4.10.6), which submits nothing
    // and a select's own button, which opens its picker (HTML 4.10.7)
    return attr(el, 'commandfor') !== undefined ||
      attr(el, 'command') !== undefined ||
      (el.parent !== null &&
        isElement(el.parent) &&
        tagOf(el.parent) === 'select')
      ? 'button'
      : 'submit';
  }
  if (tag !== 'input') return null;
  const type = inputType(el);
  if (type === 'submit' || type === 'image') return 'submit';
  if (type === 'reset' || type === 'button') return type;
  return null;
}

/** The top of the tree an element is in: its document. */
export function rootOf(el: AnyNode): AnyNode {
  let at: AnyNode = el;
  while (at.parent) at = at.parent;
  return at;
}

/**
 * The form a control belongs to (HTML 4.10.17.3): the one its `form`
 * attribute names by id, or else the nearest `<form>` around it, or else the
 * one the parser met last, which a `<table><form>` needs: the form closes as
 * it opens, and the rows after it are none of its. A `form` attribute that
 * names nothing, or names something that is not a form, leaves it with none —
 * it does not fall back to the form around it.
 */
export function formOwner(
  el: Element,
  root: AnyNode = rootOf(el),
): Element | null {
  return ownerOf(el, root, null);
}

function ownerOf(
  el: Element,
  root: AnyNode,
  byId: Map<string, Element> | null,
): Element | null {
  const id = attr(el, 'form');
  // which counts only while the control is connected
  if (id !== undefined && root.type === 'root') {
    if (!id) return null;
    const named = referenceTargetOf(
      byId ? (byId.get(id) ?? null) : elementById(root, id),
    );
    return named && tagOf(named) === 'form' ? named : null;
  }
  // the parser's form pointer associates no form-associated custom element
  // (HTML 13.2.6.1, "create an element for a token"), and what it did
  // associate stays so as the two are moved into another form together
  const parsed = FORM_ASSOCIATED.has(el) ? null : parsedForm(el);
  if (parsed && rootOf(parsed) === root) return parsed;
  for (let at = el.parent; at && isElement(at); at = at.parent) {
    if (tagOf(at) === 'form') return at;
  }
  return null;
}

/**
 * A form-associated custom element's form owner (HTML 4.10.17.3), as its
 * internals' `form` reads it: the form its `form` attribute names, only
 * while it is connected, else the nearest form around it, and never the
 * parser's form pointer. What `formAssociatedCallback` is told of, so it
 * has to agree with the facade's `formOf`, which answers a page.
 */
export function customFormOwner(
  el: Element,
  connected: boolean,
): Element | null {
  const id = attr(el, 'form');
  if (id !== undefined && connected) {
    if (!id) return null;
    const named = referenceTargetOf(elementById(rootOf(el), id));
    return named &&
      tagOf(named) === 'form' &&
      namespaceOf(named) === HTML_NAMESPACE
      ? named
      : null;
  }
  for (let at = el.parent; at && isElement(at); at = at.parent) {
    if (tagOf(at) === 'form' && namespaceOf(at) === HTML_NAMESPACE) {
      return at;
    }
  }
  return null;
}

/** The first element in the document with an id, as `getElementById`
 *  finds it: never one inside a `<template>`, whose content is no part of
 *  the document. */
function elementById(root: AnyNode, id: string): Element | null {
  for (const el of elementsIn(root, NON_RENDERED)) {
    if (attr(el, 'id') === id) return el;
  }
  return null;
}

/**
 * The submittable controls a form owns, in tree order — those inside it and
 * those elsewhere that name it with `form`. Not those in a `<template>`,
 * whose content is inert, or a `<datalist>`, whose are its suggestions.
 */
export function controlsOf(form: Element): Element[] {
  const root = rootOf(form);
  if (referenceTargets.any) {
    return everyElement(root).filter(
      (el) => isSubmittable(el) && formOwner(el) === form && !inert(el),
    );
  }
  let byId: Map<string, Element> | null = null;
  const out: Element[] = [];
  for (const el of elementsIn(root, NON_RENDERED)) {
    if (!isSubmittable(el)) continue;
    // one walk for every id, and only when something asks by one
    if (attr(el, 'form') !== undefined && !byId) {
      byId = new Map();
      for (const any of elementsIn(root, NON_RENDERED)) {
        const id = attr(any, 'id');
        if (id !== undefined && !byId.has(id)) byId.set(id, any);
      }
    }
    if (ownerOf(el, root, byId) !== form || inert(el)) continue;
    out.push(el);
  }
  return out;
}

/** Every element of the trees a tree is in and those in them, in
 *  shadow-including tree order: where a shadow root has a `referenceTarget`,
 *  what names a form or a control may be in any of them. */
function everyElement(of: AnyNode): Element[] {
  let top = rootOf(of);
  while (top instanceof ShadowRoot) top = rootOf(top.host);
  const out: Element[] = [];
  const stack: AnyNode[] = [top];
  while (stack.length) {
    const node = stack.pop()!;
    if (isElement(node)) {
      if (NON_RENDERED.has(tagOf(node))) continue;
      out.push(node);
    }
    const kids = (node as { children?: AnyNode[] }).children ?? [];
    for (let i = kids.length - 1; i >= 0; i -= 1) stack.push(kids[i]);
    const shadow = isElement(node) ? shadowRootOf(node) : null;
    if (shadow) stack.push(shadow);
  }
  return out;
}

/** What a form's `elements` lists, and its image buttons, where a control
 *  may name it from another tree. */
export function formElements(form: Element): Element[] {
  return everyElement(form).filter(
    (el) =>
      (LISTED.has(tagOf(el)) || FORM_ASSOCIATED.has(el)) &&
      (FORM_ASSOCIATED.has(el) ? customFormOwner(el, true) : formOwner(el)) ===
        form,
  );
}

function inDocument(node: AnyNode): boolean {
  let top = rootOf(node);
  while (top instanceof ShadowRoot) top = rootOf(top.host);
  return !isElement(top);
}

/** HTML's listed elements (4.10.2). */
const LISTED = new Set([
  'button',
  'fieldset',
  'input',
  'object',
  'output',
  'select',
  'textarea',
]);

/** A control's labels, where one may name it from another tree: there only
 *  while both are in a document, as Chromium has it. */
export function labelsFor(control: Element): Element[] {
  return everyElement(control).filter(
    (el) =>
      tagOf(el) === 'label' &&
      (rootOf(el) === rootOf(control) || inDocument(el)) &&
      labeledControl(el) === control,
  );
}

function inert(el: Element): boolean {
  for (let at = el.parent; at && isElement(at); at = at.parent) {
    const tag = tagOf(at);
    if (tag === 'template' || tag === 'datalist') return true;
  }
  return false;
}

/**
 * Whether a control is disabled (HTML 4.10.18.5): by its own `disabled`, or
 * by a disabled `<fieldset>` around it — except inside that fieldset's first
 * `<legend>`, which stays live, so a checkbox there can switch the rest on.
 */
export function isDisabled(el: Element): boolean {
  if (attr(el, 'disabled') !== undefined) return true;
  let child: Element = el;
  for (let at = el.parent; at && isElement(at); at = at.parent) {
    if (
      tagOf(at) === 'fieldset' &&
      attr(at, 'disabled') !== undefined &&
      !(tagOf(child) === 'legend' && firstLegend(at) === child)
    ) {
      return true;
    }
    child = at;
  }
  return false;
}

function firstLegend(fieldset: Element): Element | null {
  for (const child of childrenOf(fieldset)) {
    if (isElement(child) && tagOf(child) === 'legend') return child;
  }
  return null;
}

/** Whether a legend is its fieldset's first, which a disabled fieldset
 *  leaves live (`isDisabled`). */
export function isFirstLegend(el: Element): boolean {
  const parent = el.parent;
  return (
    !!parent &&
    isElement(parent) &&
    tagOf(parent) === 'fieldset' &&
    firstLegend(parent) === el
  );
}

/** Whether a custom element takes part in forms (`markFormAssociated`). */
export function isFormAssociated(el: Element): boolean {
  return FORM_ASSOCIATED.has(el);
}

/** What `:disabled` and `:enabled` are asked of (HTML 4.16.3), besides a
 *  custom element that takes part in forms. */
const DISABLEABLE = new Set([
  'button',
  'input',
  'select',
  'textarea',
  'optgroup',
  'option',
  'fieldset',
]);

function disableable(el: Element): boolean {
  return (
    (DISABLEABLE.has(tagOf(el)) && !isForeign(el)) || FORM_ASSOCIATED.has(el)
  );
}

/**
 * `:disabled` (HTML 4.16.3, "actually disabled"): what `isDisabled` says of a
 * control and of a fieldset, a disabled fieldset around it included; and of
 * an option or an optgroup what it says itself, its optgroup, and the
 * `<select>` it is in, which Chromium and WebKit read and Firefox does not.
 */
export function isActuallyDisabled(el: Element): boolean {
  if (!disableable(el)) return false;
  const tag = tagOf(el);
  if (tag !== 'option' && tag !== 'optgroup') return isDisabled(el);
  if (optionDisabled(el)) return true;
  const { select } = optionPlace(el);
  return !!select && isDisabled(select);
}

/** `:enabled`: what can be disabled and is not. */
export function isEnabled(el: Element): boolean {
  return disableable(el) && !isActuallyDisabled(el);
}

// --- what each control holds -------------------------------------------------------

/** A `<select>`'s `<option>`s, in tree order, through its `<optgroup>`s. */
export function optionElements(select: Element): Element[] {
  const out: Element[] = [];
  const walk = (node: Element, inGroup: boolean): void => {
    for (const child of childrenOf(node)) {
      if (!isElement(child)) continue;
      const tag = tagOf(child);
      if (tag === 'option') out.push(child);
      else if (!OPTIONS_NOT_IN.has(tag) && !(inGroup && tag === 'optgroup')) {
        walk(child, inGroup || tag === 'optgroup');
      }
    }
  };
  walk(select, false);
  return out;
}

/** What a `<select>`'s list of options does not go on into (HTML 4.10.7),
 *  which is otherwise everything it holds, however deep. */
const OPTIONS_NOT_IN = new Set(['select', 'hr', 'datalist', 'selectedcontent']);

/** An option's text, its white space collapsed, as HTML's `text` IDL
 *  attribute reads it (4.10.10): of the text nodes in it, but those in a
 *  script in it, HTML's or SVG's, whose text is no option's, and those a
 *  script put in an `<img>`. */
export function optionLabel(option: Element, shown = false): string {
  let text = '';
  const walk = (node: AnyNode): void => {
    if (node.type === 'text') text += node.data;
    // shown, an image is its alternative text (whatwg/html#12218)
    else if (shown && isElement(node) && isHtmlImage(node)) {
      text += attr(node, 'alt') ?? '';
    } else if (
      !isElement(node) ||
      !(tagOf(node) === 'script' ? isStyleOrScript(node) : isHtmlImage(node))
    ) {
      for (const child of childrenOf(node)) walk(child);
    }
  };
  walk(option);
  // ASCII white space alone, a no-break space being text
  return stripped(text.replace(/[\t\n\f\r ]+/g, ' '));
}

const isHtmlImage = (el: Element): boolean =>
  tagOf(el) === 'img' && !isForeign(el);

/** What an option shows (HTML 4.10.10, its label): its `label` attribute
 *  where it has one that is not empty, and its text otherwise. */
export function optionShown(option: Element): string {
  const label = htmlAttr(option, 'label');
  if (label) return label;
  return optionLabel(option, true);
}

/** An option's value: its `value`, or else its text. */
export function optionValue(option: Element): string {
  return htmlAttr(option, 'value') ?? optionLabel(option);
}

/** An attribute in no namespace, as HTML reads its own elements' (2.6.1,
 *  "get an attribute value"): one `setAttributeNS` gave a namespace and no
 *  prefix is kept under the same name (`attrSpace`), and is none of it. A
 *  namespaced `value` set nothing a form holds or sends. */
function htmlAttr(el: Element, name: string): string | undefined {
  const value = attr(el, name);
  return value !== undefined && ATTRIBUTE_SPACES.get(el)?.get(name)
    ? undefined
    : value;
}

/**
 * The optgroup and the `<select>` an option or an optgroup is in, past what
 * either may be wrapped in, nearest first (HTML 4.10.10, "option element
 * nearest ancestor optgroup"). An optgroup in an optgroup is in neither, nor
 * is what `OPTIONS_NOT_IN` or an option holds: a `<select>` lists no such
 * option, and what is around it says nothing of it.
 */
function optionPlace(el: Element): {
  optgroup: Element | null;
  select: Element | null;
} {
  let optgroup = tagOf(el) === 'optgroup' ? el : null;
  for (let at = el.parent; at && isElement(at); at = at.parent) {
    const tag = tagOf(at);
    if (tag === 'select') return { optgroup, select: at };
    if (OPTIONS_NOT_IN.has(tag) || tag === 'option') break;
    if (tag === 'optgroup') {
      if (optgroup) break;
      optgroup = at;
    }
  }
  return { optgroup: tagOf(el) === 'option' ? optgroup : null, select: null };
}

export function optionDisabled(option: Element): boolean {
  if (attr(option, 'disabled') !== undefined) return true;
  const { optgroup } = optionPlace(option);
  return !!optgroup && attr(optgroup, 'disabled') !== undefined;
}

/** The `<select>` whose list an `<option>` is in, past what it may be
 *  wrapped in (`optionPlace`). */
export function selectOf(option: Element): Element | null {
  return optionPlace(option).select;
}

/** Which option a drop-down box shows where none is marked `selected`, by
 *  its select: worked out once a tree, since `option:checked` in the UA
 *  sheet is asked of every option, and asked of each it walked all of them. */
const SHOWN_DEFAULTS = new WeakMap<
  Element,
  { generation: number; told: number; option: Element | null }
>();

/**
 * Whether an option is selected, as `:checked` reads it (Selectors 4, 14.1;
 * HTML 16.3): its `selected` attribute, which holds its selectedness, or
 * else, in a drop-down box none of whose options is marked, its first
 * enabled option, which is the one it shows (`selectedOptions`). css-select
 * took the first option among a select's own children wherever it has no
 * `multiple`: a list box, which selects none of its own, had its first row
 * drawn selected, and an option a `<div>` wraps was never one.
 */
export function optionChecked(option: Element): boolean {
  if (attr(option, 'selected') !== undefined) return true;
  const select = selectOf(option);
  if (!select || isMultiple(select) || !isDropDown(select)) return false;
  if (noneSelected(select)) return false;
  const generation = treeGeneration();
  let kept = SHOWN_DEFAULTS.get(select);
  if (kept?.generation !== generation || kept.told !== controlsTold) {
    const options = optionElements(select);
    const marked = options.some((o) => attr(o, 'selected') !== undefined);
    kept = {
      generation,
      told: controlsTold,
      option: marked ? null : (options.find((o) => !optionDisabled(o)) ?? null),
    };
    SHOWN_DEFAULTS.set(select, kept);
  }
  return kept.option === option;
}

/** Whether a `<select>` is a list box that takes many options. */
export function isMultiple(select: Element): boolean {
  return attr(select, 'multiple') !== undefined;
}

/**
 * The options a `<select>` has selected. A drop-down one has exactly one
 * where it has any: the last marked `selected`, as the parser leaves it, or
 * else the first that is not disabled (HTML 4.10.7, "selectedness setting").
 * A `multiple` one has those marked, and no default.
 */
export function selectedOptions(select: Element): Element[] {
  const options = optionElements(select);
  const marked = options.filter((o) => attr(o, 'selected') !== undefined);
  if (isMultiple(select)) return marked;
  if (marked.length) return [marked[marked.length - 1]];
  // a list box selects none of itself, where a drop-down box shows one,
  // but for one a script left with none
  if (!isDropDown(select) || NONE_SELECTED.has(select)) return [];
  const first = options.find((o) => !optionDisabled(o));
  return first ? [first] : [];
}

/**
 * The `<select>`s a script left with no option selected (HTML 4.10.7): a
 * `value` no option has, or a `selectedIndex` of -1, sets every option's
 * selectedness to false, and a drop-down box shows nothing until an option
 * is selected or the selectedness setting algorithm runs again — a reset,
 * an option put in or taken out, a `size`, a `multiple` or a `disabled`
 * changed, an option asking for one. Its first option stands for its
 * selectedness everywhere else, so a select with none is said apart.
 */
const NONE_SELECTED = new WeakSet<Element>();
let noneEver = false;

/** A select left with no option selected. */
export function selectNone(select: Element): void {
  NONE_SELECTED.add(select);
  noneEver = true;
}

/** Whether a select was left with no option selected. */
export function noneSelected(select: Element): boolean {
  return noneEver && NONE_SELECTED.has(select);
}

/** The selectedness setting algorithm run for a select (HTML 4.10.7): a
 *  drop-down one with none selected shows its first again. Whether there
 *  was any to forget. */
export function selectednessSettles(select: Element): boolean {
  return noneEver && NONE_SELECTED.delete(select);
}

/** Whether any select has been left with no option selected, which a tree
 *  change asks before it looks for one. */
export function anyNoneSelected(): boolean {
  return noneEver;
}

/**
 * Each option whose `selected` attribute holds its selectedness, with the
 * attribute a page set kept apart: its default (HTML 4.10.10). An option is
 * kept so once anything but its content attribute decided its selectedness —
 * a script's `selected`, a `<select>`'s `value` or `selectedIndex`, the user,
 * another option of a drop-down chosen — so that `:checked`, the widget and
 * the entry list, which read the attribute, read its selectedness, and a
 * page's `getAttribute` its default. By element at module scope, as `TYPED`
 * is: a cascade has no `FormState`.
 */
const SELECTED_DEFAULTS = new WeakMap<Element, string | null>();
/** The options whose dirtiness is true (HTML 4.10.10): their content
 *  attribute sets their default alone, and their selectedness stays. */
const SELECTED_DIRTY = new WeakSet<Element>();

/** An option's `selected` attribute as the page set it, where it is kept
 *  apart from its selectedness, and undefined where the attribute is both. */
export function selectedDefault(option: Element): string | null | undefined {
  return SELECTED_DEFAULTS.get(option);
}

/** Whether an option's dirtiness is true. */
export function selectednessDirty(option: Element): boolean {
  return SELECTED_DIRTY.has(option);
}

/** Keep an option's content attribute apart from its selectedness, from
 *  now on. */
function keepSelectedDefault(option: Element): void {
  if (!SELECTED_DEFAULTS.has(option)) {
    SELECTED_DEFAULTS.set(option, attr(option, 'selected') ?? null);
  }
}

/** A copy's options as their originals are (HTML 4.10.10, the cloning
 *  steps): its selectedness, its dirtiness and its kept default. */
export function copySelectedness(from: Element, to: Element): void {
  const kept = SELECTED_DEFAULTS.get(from);
  if (kept !== undefined) SELECTED_DEFAULTS.set(to, kept);
  if (SELECTED_DIRTY.has(from)) SELECTED_DIRTY.add(to);
}

/** Set an option's selectedness, its default kept apart, and in a
 *  `<select>` that takes one option every other one's off (HTML 4.10.7):
 *  what that did to them. `dirty` sets its dirtiness. */
export function setSelectedness(
  option: Element,
  on: boolean,
  dirty: boolean,
): HtmlChange[] {
  const changes: HtmlChange[] = [];
  const set = (el: Element, value: boolean): void => {
    const was = attr(el, 'selected') ?? null;
    if ((was !== null) === value) return;
    keepSelectedDefault(el);
    if (value) el.attribs.selected = '';
    else delete el.attribs.selected;
    changes.push({
      type: 'attributes',
      target: el,
      attributeName: 'selected',
      oldValue: was,
    });
  };
  // a dirty option's attribute is its default from now on, whether or not
  // its selectedness moved: `selected = false` on one not selected leaves a
  // `setAttribute('selected')` after it no say (HTML 4.10.10)
  if (dirty) {
    SELECTED_DIRTY.add(option);
    keepSelectedDefault(option);
  }
  const select = selectOf(option);
  if (on && select) selectednessSettles(select);
  if (on && select && !isMultiple(select)) {
    for (const other of optionElements(select)) {
      if (other !== option) set(other, false);
    }
  }
  set(option, on);
  return changes;
}

/**
 * The option a drop-down box showed with none marked, as a change takes it
 * out of the box: its selectedness is true, and a removal sets no option's
 * (HTML 4.10.7 and 4.10.10), so it is marked, out of the box as in it, and
 * selects itself in the next one. `previous` is what was before `removed` in
 * `parent`. What that did to it.
 */
export function selectedTakenOut(
  parent: ParentNode,
  removed: readonly AnyNode[],
  previous: AnyNode | null,
): HtmlChange[] {
  let select: AnyNode | null = parent;
  while (isElement(select) && tagOf(select) !== 'select') {
    if (OPTIONS_NOT_IN.has(tagOf(select))) return [];
    if (tagOf(select) === 'optgroup' && attr(select, 'disabled') !== undefined)
      return [];
    select = select.parent;
  }
  if (!isElement(select)) return [];
  if (isMultiple(select) || !isDropDown(select) || noneSelected(select))
    return [];
  const taken = removed.flatMap((node) =>
    !isElement(node)
      ? []
      : tagOf(node) === 'option'
        ? [node]
        : OPTIONS_NOT_IN.has(tagOf(node))
          ? []
          : optionElements(node),
  );
  const marked = (o: Element): boolean => attr(o, 'selected') !== undefined;
  const shown = taken.find((o) => !optionDisabled(o));
  if (!shown || taken.some(marked)) return [];
  const left = optionElements(select);
  if (left.some(marked)) return [];
  // the box showed the first that is not disabled: one left before the
  // place it was taken from is it, and none after
  const first = left.find((o) => !optionDisabled(o));
  if (first && isBefore(first, parent, previous)) return [];
  return setSelectedness(shown, true, false);
}

/**
 * The option a drop-down box showed with none marked, as others are put in
 * ahead of it: its selectedness is true, and an insertion sets no option's
 * where one is selected (HTML 4.10.7), so it is marked, and the box goes on
 * showing it. `next` is what `added` went in before. What that did to it.
 */
export function selectedStays(
  parent: ParentNode,
  added: readonly AnyNode[],
  next: AnyNode | null,
): HtmlChange[] {
  // what goes in last is ahead of nothing in most lists, which are filled
  // an option at a time
  if (!next && !(isElement(parent) && tagOf(parent) === 'optgroup')) return [];
  if (!isElement(parent)) return [];
  const option = added.find((n) => isElement(n)) as Element | undefined;
  const select = option && selectOf(option);
  if (!select || isMultiple(select) || !isDropDown(select)) return [];
  if (noneSelected(select)) return [];
  const isNew = (o: Element): boolean =>
    added.some((n) => {
      for (let at: AnyNode | null = o; at && at !== select; at = at.parent) {
        if (at === n) return true;
      }
      return false;
    });
  let ahead = false;
  for (const o of optionElements(select)) {
    if (attr(o, 'selected') !== undefined) return [];
    if (optionDisabled(o)) continue;
    if (isNew(o)) ahead = true;
    else if (!ahead) return [];
    else {
      const marked = optionElements(select).some(
        (at) => attr(at, 'selected') !== undefined,
      );
      return marked ? [] : setSelectedness(o, true, false);
    }
  }
  return [];
}

/** Whether `el` comes before the place after `previous` in `parent`. */
function isBefore(
  el: Element,
  parent: ParentNode,
  previous: AnyNode | null,
): boolean {
  let at: AnyNode = el;
  while (at.parent && at.parent !== parent) at = at.parent;
  const { children } = parent;
  if (at.parent === parent) {
    return (
      previous !== null &&
      children.indexOf(at as ChildNode) <=
        children.indexOf(previous as ChildNode)
    );
  }
  return DomUtils.uniqueSort([el, parent as AnyNode])[0] === el;
}

/** An option's `selected` content attribute set or taken away by a page
 *  (HTML 4.10.10): its default, and its selectedness where its dirtiness
 *  is false — what that did to the options. */
export function setSelectedAttribute(
  option: Element,
  value: string | null,
): HtmlChange[] {
  const kept = SELECTED_DEFAULTS.has(option);
  if (!kept) {
    // an option whose attribute is its selectedness, and stays so where
    // nothing else is to change
    const select = selectOf(option);
    const others =
      value !== null && select && !isMultiple(select)
        ? optionElements(select).filter(
            (o) => o !== option && attr(o, 'selected') !== undefined,
          )
        : [];
    if (!others.length) {
      const was = attr(option, 'selected') ?? null;
      if (value === null) delete option.attribs.selected;
      else {
        option.attribs.selected = value;
        if (select) selectednessSettles(select);
      }
      return was === value
        ? []
        : [
            {
              type: 'attributes',
              target: option,
              attributeName: 'selected',
              oldValue: was,
            },
          ];
    }
  }
  keepSelectedDefault(option);
  SELECTED_DEFAULTS.set(option, value);
  if (SELECTED_DIRTY.has(option)) return [];
  return setSelectedness(option, value !== null, false);
}

/** The selectedness setting algorithm's materialized half, at a reset
 *  (HTML 4.10.7): each option back to its default and clean. Whether
 *  anything changed. */
function resetSelectedness(select: Element): boolean {
  let changed = selectednessSettles(select);
  for (const option of optionElements(select)) {
    SELECTED_DIRTY.delete(option);
    const kept = SELECTED_DEFAULTS.get(option);
    if (kept === undefined) continue;
    SELECTED_DEFAULTS.delete(option);
    if (kept === null) {
      if ('selected' in option.attribs) changed = true;
      delete option.attribs.selected;
    } else {
      if (option.attribs.selected !== kept) changed = true;
      option.attribs.selected = kept;
    }
  }
  return changed;
}

/** A `<textarea wrap=hard>`'s value as a form sends it (HTML 4.10.11,
 *  the textarea wrapping transformation): no line longer than its `cols`,
 *  broken after a space where one comes early enough and at `cols` where
 *  none does, so that what is sent, put back, is sent the same. The page's
 *  `FormData` does the same (`hardWrapped` in `scripts/dom.ts`). */
function hardWrapped(el: Element, value: string): string {
  if ((attr(el, 'wrap') ?? '').toLowerCase() !== 'hard') return value;
  const cols = Number(attr(el, 'cols'));
  const width = Number.isInteger(cols) && cols > 0 ? cols : 20;
  const out: string[] = [];
  for (let line of value.split('\n')) {
    while (line.length > width) {
      const space = line.lastIndexOf(' ', width - 1);
      const cut = space >= 0 ? space + 1 : width;
      out.push(line.slice(0, cut));
      line = line.slice(cut);
    }
    out.push(line);
  }
  return out.join('\n');
}

/** A `<textarea>`'s text as its markup has it, which the parser took the
 *  newline straight after its open tag off. */
export function textareaDefault(el: Element): string {
  let text = '';
  for (const child of childrenOf(el)) {
    if (child.type === 'text') text += child.data;
  }
  return text;
}

/** HTML's valid floating-point number (2.3.4.3): what a number field may
 *  hold, where `1.` and `+1` are not one. */
const FLOAT = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * What a text control holds: typed text where there is some, and else its
 * markup's — a `<textarea>`'s content, an `<input>`'s `value` — put through
 * the type's value sanitization (HTML 4.10.5.1): a single-line field holds no
 * line breaks, an email or a URL no white space at its ends, and a number
 * field nothing that is not a number.
 */
export function controlValue(
  el: Element,
  live?: (el: Element) => string | undefined,
): string {
  const typed = live?.(el);
  // a text area's line breaks are line feeds, a CR or a CRLF in its
  // markup's as much (HTML 4.10.11, its API value)
  if (tagOf(el) === 'textarea') {
    return (typed ?? textareaDefault(el)).replace(/\r\n?/g, '\n');
  }
  const raw = typed ?? htmlAttr(el, 'value') ?? '';
  switch (inputType(el)) {
    case 'text':
    case 'search':
    case 'tel':
    case 'password':
      return raw.replace(/[\r\n]/g, '');
    case 'email': {
      const line = raw.replace(/[\r\n]/g, '');
      // one with `multiple` is a list, each address stripped of white
      // space (HTML 4.10.5.1.5)
      return 'multiple' in el.attribs
        ? line
            .split(',')
            .map((address) => asciiDomain(stripped(address)))
            .join(',')
        : asciiDomain(stripped(line));
    }
    case 'url':
      return stripped(raw.replace(/[\r\n]/g, ''));
    case 'number':
      // and no number past the greatest there is (HTML 2.3.4.3)
      if (FLOAT.test(raw) && Number.isFinite(Number(raw))) return raw;
      // what the user typed that a number parses from though it is no
      // valid floating-point number, a `1.`, is the number it parses to,
      // as Chromium and Gecko convert it (HTML 4.10.5.1.12's "convert a
      // string to a number" being the user agent's to make of input);
      // what a script set is sanitized away
      if (
        typed !== undefined &&
        !SET_BY_SCRIPT.has(el) &&
        /^-?\d+\.$/.test(raw)
      ) {
        return String(Number(raw));
      }
      return '';
    case 'range': {
      const value = rangeValue(el, raw);
      // what its `max` took from it stays taken, as a browser has it, whose
      // sanitization runs as the attribute changes: a `max` put back gives
      // nothing back
      if (typed !== undefined && TYPED.has(el)) TYPED.set(el, value);
      return value;
    }
    case 'date':
    case 'month':
    case 'week':
    case 'time':
      return fieldNumber(inputType(el), raw) === null ? '' : raw;
    // a valid normalized local date and time string (HTML 2.3.5.5)
    case 'datetime-local':
      return fieldNumber('datetime-local', raw) === null
        ? ''
        : normalizedDateTime(raw);
    case 'color': {
      const value = colorWellValue(el, raw);
      // what a script set is sanitized again as `colorspace` and `alpha`
      // change, from what it came to (HTML 4.10.5.1.16), as a range's is
      // as its `max` does
      if (typed !== undefined && TYPED.has(el)) TYPED.set(el, value);
      return value;
    }
    default:
      return raw;
  }
}

/**
 * A colour well's value (HTML 4.10.5.1.16, "update a color well control
 * color" and "serialize a color well control color"): any CSS colour, or
 * opaque black where the text is none, made opaque but where `alpha` is
 * given; and then, in limited sRGB, its channels held to sRGB's gamut and
 * to bytes, written `#rrggbb` where it is opaque by `alpha`'s absence and
 * as a `color(srgb …)` where it is not, or in Display P3 as a
 * `color(display-p3 …)`, unclipped. An alpha is held to a byte in either.
 */
function colorWellValue(el: Element, raw: string): string {
  const alpha = 'alpha' in el.attribs;
  const p3 = (attr(el, 'colorspace') ?? '').toLowerCase() === 'display-p3';
  const rgba = colorWellRgba(raw, p3 ? 'display-p3' : 'srgb') ?? [0, 0, 0, 1];
  const a = alpha ? Math.round(rgba[3] * 255) / 255 : 1;
  const tail = a < 1 ? ` / ${cssNumber(a)}` : '';
  if (p3) {
    const [r, g, b] = rgba.map(cssNumber);
    return `color(display-p3 ${r} ${g} ${b}${tail})`;
  }
  const bytes = rgba
    .slice(0, 3)
    .map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
  if (!alpha) {
    return `#${bytes.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  }
  const [r, g, b] = bytes.map((v) => cssNumber(v / 255));
  return `color(srgb ${r} ${g} ${b}${tail})`;
}

/** A number as a `color()` writes it: to six places, no more. */
const cssNumber = (n: number): string => {
  const v = Number(n.toFixed(6));
  return String(Object.is(v, -0) ? 0 : v);
};

/** A text with no ASCII white space at either end. */
const stripped = (text: string): string =>
  text.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '');

/** A valid local date and time string written as HTML normalizes one: a
 *  `T` between its date and its time, and its seconds, and their fraction
 *  less its trailing zeros, only where they are not zero (HTML 2.3.5.5). */
function normalizedDateTime(text: string): string {
  const m = /^(.+?)[T ](\d\d:\d\d)(?::(\d\d)(?:\.(\d+))?)?$/.exec(text);
  if (!m) return text;
  const fraction = (m[4] ?? '').replace(/0+$/, '');
  const seconds = m[3] ?? '00';
  const time =
    fraction !== ''
      ? `${m[2]}:${seconds}.${fraction}`
      : seconds !== '00'
        ? `${m[2]}:${seconds}`
        : m[2];
  return `${m[1]}T${time}`;
}

/** The `<input>` types whose value is a place on a line, which `min`, `max`
 *  and `step` apply to: the step each takes with none said, and how many of
 *  the numbers `fieldNumber` reads make a unit of one (HTML 4.10.5.1). */
const STEPS: Record<string, readonly [step: number, unit: number]> = {
  number: [1, 1],
  range: [1, 1],
  date: [1, 86400000],
  month: [1, 1],
  week: [1, 604800000],
  time: [60, 1000],
  'datetime-local': [60, 1000],
};

/** What a week's step counts from with no `min` and no `value`: 1970-W01's
 *  Monday, in milliseconds (HTML 4.10.5.1.10). */
const WEEK_BASE = -259200000;

/** A day as milliseconds since the epoch, or null for none the calendar
 *  has. */
function dayNumber(year: number, month: number, day: number): number | null {
  if (year < 1 || month < 1 || month > 12 || day < 1) return null;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCMonth() === month - 1 ? date.getTime() : null;
}

/** A week's Monday as milliseconds since the epoch (ISO 8601), or null for
 *  one its year does not have. */
function weekNumber(year: number, week: number): number | null {
  const monday = (y: number): number => {
    const fourth = dayNumber(y, 1, 4)!;
    return fourth - ((new Date(fourth).getUTCDay() + 6) % 7) * 86400000;
  };
  if (year < 1 || week < 1) return null;
  const first = monday(year);
  if (week > Math.round((monday(year + 1) - first) / 604800000)) return null;
  return first + (week - 1) * 604800000;
}

/** A time of day as milliseconds, or null for none. */
function timeNumber(text: string): number | null {
  const m = /^(\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,3}))?)?$/.exec(text);
  if (!m) return null;
  const [hour, minute, second] = [m[1], m[2], m[3] ?? '0'].map(Number);
  if (hour > 23 || minute > 59 || second > 59) return null;
  const ms = Number((m[4] ?? '').padEnd(3, '0'));
  return (hour * 3600 + minute * 60 + second) * 1000 + ms;
}

/**
 * What a field of a type in `STEPS` holds as a number to compare and step
 * by, or null where the text is no valid value of the type (HTML 2.3.5):
 * milliseconds for a date, a week and a time, months for a month.
 */
export function fieldNumber(type: string, text: string): number | null {
  if (type === 'number' || type === 'range') {
    const n = FLOAT.test(text) ? Number(text) : NaN;
    return Number.isFinite(n) ? n : null;
  }
  if (type === 'time') return timeNumber(text);
  if (type === 'datetime-local') {
    const m = /^(\d{4,})-(\d\d)-(\d\d)[T ](.+)$/.exec(text);
    const day = m && dayNumber(Number(m[1]), Number(m[2]), Number(m[3]));
    const time = m && timeNumber(m[4]);
    return day === null || time === null ? null : day + time;
  }
  if (type === 'date') {
    const m = /^(\d{4,})-(\d\d)-(\d\d)$/.exec(text);
    return m && dayNumber(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if (type === 'month') {
    const m = /^(\d{4,})-(\d\d)$/.exec(text);
    const month = m ? Number(m[2]) : 0;
    if (!m || Number(m[1]) < 1 || month < 1 || month > 12) return null;
    return (Number(m[1]) - 1970) * 12 + month - 1;
  }
  if (type === 'week') {
    const m = /^(\d{4,})-W(\d\d)$/.exec(text);
    return m && weekNumber(Number(m[1]), Number(m[2]));
  }
  return null;
}

/** A limit or a base of a field, as `fieldNumber` reads it. */
function attributeNumber(
  el: Element,
  name: string,
  type: string,
): number | null {
  const text = attr(el, name);
  return text === undefined ? null : fieldNumber(type, text.trim());
}

/**
 * What a number field holds a step up or down from here (HTML 4.10.5.4's
 * `stepUp()`), or null where there is none: to the next value its step
 * allows, from its `min` or its `value` attribute, and no further than its
 * limits.
 */
export function steppedNumber(el: Element, up: boolean): string | null {
  const written = attr(el, 'step')?.trim();
  const asked = written && FLOAT.test(written) ? Number(written) : 0;
  const step = asked > 0 ? asked : 1;
  const min = attributeNumber(el, 'min', 'number');
  const max = attributeNumber(el, 'max', 'number');
  const base = min ?? attributeNumber(el, 'value', 'number') ?? 0;
  const now = fieldNumber('number', controlValue(el, typedText)) ?? 0;
  const places = (n: number): number => {
    const [mantissa, exponent] = String(n).split('e');
    return Math.max(
      0,
      (mantissa.split('.')[1]?.length ?? 0) - Number(exponent ?? 0),
    );
  };
  const digits = Math.min(20, Math.max(places(step), places(base)));
  const at = (now - base) / step;
  const whole = Math.round(at);
  const on = Math.abs(at - whole) < 1e-9;
  const to = on ? whole + (up ? 1 : -1) : up ? Math.ceil(at) : Math.floor(at);
  let next = Number((base + to * step).toFixed(digits));
  if (min !== null && next < min) next = min;
  if (max !== null && next > max) {
    next = Number(
      (base + Math.floor((max - base) / step + 1e-9) * step).toFixed(digits),
    );
  }
  return (up ? next > now : next < now) ? String(next) : null;
}

/** What an `<input type=range>` runs over (HTML 4.10.5.1.13). */
export interface RangeLine {
  min: number;
  /** Never under `min`: a `max` that is comes to `min`. */
  max: number;
  /** How far apart its values are; 0 at `step=any`, any value being one. */
  step: number;
  /** What its steps are counted from. */
  base: number;
}

/** A range's line, as its attributes say: 0 to 100 by ones where they say
 *  nothing, or nothing a number can be read from. */
export function rangeLine(el: Element): RangeLine {
  const min = attributeNumber(el, 'min', 'range');
  const low = min ?? 0;
  const written = attr(el, 'step')?.trim();
  const asked = written && FLOAT.test(written) ? Number(written) : 0;
  return {
    min: low,
    max: Math.max(low, attributeNumber(el, 'max', 'range') ?? 100),
    step:
      written?.toLowerCase() === 'any' ? 0 : asked > 0 ? asked : STEPS.range[0],
    base: min ?? attributeNumber(el, 'value', 'range') ?? 0,
  };
}

/**
 * What a range holds given `raw`: its value sanitization (HTML 4.10.5.1.13,
 * and Blink's `StepRange::ClampValue` where HTML leaves the arithmetic open),
 * which runs at every read, since what it holds moves with its `min`, its
 * `max` and its `step` however it got there. What is no number is half way
 * along; the rest is kept to the line and to the nearest step on it, the
 * upper of two as near, and to a step short of a `max` no step lands on.
 */
export function rangeValue(el: Element, raw: string | number): string {
  const line = rangeLine(el);
  const { min, max, step, base } = line;
  const read = typeof raw === 'number' ? raw : fieldNumber('range', raw);
  const n = Math.min(max, Math.max(min, read ?? min + (max - min) / 2));
  if (!step) return String(n);
  // Blink's arithmetic is decimal and a double's is not: .35 is 3.4999999999999996
  // steps of .1, and a step of .1 lands on 0.30000000000000004
  const steps = Number(((n - base) / step).toPrecision(15));
  let near = base + Math.round(steps) * step;
  if (near > max) near -= step;
  if (near < min) near += step;
  return String(near < min || near > max ? n : Number(near.toPrecision(15)));
}

/** Where a field's value stands against its `min` and its `max`: below
 *  them, above them or between, and null with neither. A `time` whose `min`
 *  is later than its `max` runs past midnight (HTML 4.10.5.1.10). */
function rangePlace(
  el: Element,
  type: string,
  value: number,
): 'under' | 'over' | 'both' | 'inside' | null {
  const min = attributeNumber(el, 'min', type);
  const max = attributeNumber(el, 'max', type);
  if (min === null && max === null) return null;
  if (type === 'time' && min !== null && max !== null && min > max) {
    // past the greatest and short of the least at once
    return value >= min || value <= max ? 'inside' : 'both';
  }
  if (min !== null && value < min) return 'under';
  if (max !== null && value > max) return 'over';
  return 'inside';
}

/** Whether a field's value is off its steps (HTML 4.10.5.1.13), each step
 *  counted from its `min`, or its `value` attribute, or the type's base,
 *  with Blink's room for a double's error. */
function offStep(el: Element, type: string, value: number): boolean {
  const written = attr(el, 'step')?.trim();
  if (written?.toLowerCase() === 'any') return false;
  const [step, unit] = STEPS[type];
  const asked = written && FLOAT.test(written) ? Number(written) : 0;
  const size = (asked > 0 ? asked : step) * unit;
  const base =
    attributeNumber(el, 'min', type) ??
    attributeNumber(el, 'value', type) ??
    (type === 'week' ? WEEK_BASE : 0);
  if (Math.abs(value - base) > 1e15) return false;
  // in decimals, as the page wrote them: 17 is no multiple of 3e-15, which
  // a double cannot tell
  const [v, b, s] = [value, base, size].map(decimalOf);
  const exponent = Math.min(v.exponent, b.exponent, s.exponent);
  const whole = (d: Decimal): bigint =>
    d.digits * 10n ** BigInt(d.exponent - exponent);
  const by = whole(s);
  const off = whole(v) - whole(b);
  const over = (off < 0n ? -off : off) % by;
  const rest = over * 2n > by ? by - over : over;
  return rest * 2n ** 24n > by;
}

/** A number as the digits it is written with, times a power of ten. */
interface Decimal {
  digits: bigint;
  exponent: number;
}

function decimalOf(n: number): Decimal {
  const [mantissa, power] = String(n).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  return {
    digits: BigInt(whole + fraction),
    exponent: Number(power ?? 0) - fraction.length,
  };
}

// --- the entry list --------------------------------------------------------------

/** One entry, and whether it is a file's — encoded differently in a
 *  multipart body, where `chosen` is what goes in it. */
interface Entry {
  name: string;
  value: string;
  file: boolean;
  chosen?: HtmlFile;
}

/** A script's entry list, each file's bytes those of the control's file
 *  that has its name, taken in order. */
function madeByScript(
  entries: readonly SubmittedEntry[],
  own: readonly Entry[],
): Entry[] {
  const files = own.filter((e) => e.file && e.chosen);
  return entries.map(({ name, value, file, made }) => {
    if (!file) return { name, value, file: false };
    // a file the page made — a custom element's `setFormValue` — is its
    // own, its type and its bytes
    if (made) return { name, value, file: true, chosen: made };
    const at = files.findIndex((e) => e.value === value);
    const chosen = at < 0 ? undefined : files.splice(at, 1)[0].chosen;
    return { name, value, file: true, chosen };
  });
}

/**
 * The entries a form submits (HTML 4.10.21.4): each enabled control it owns
 * that has a name, with its value — the checked checkboxes and radios, a
 * `<select>`'s selected options, the button that submitted it and no other.
 */
function entriesOf(
  form: Element,
  submitter: Element | null,
  live: SubmitContext['live'],
  point: SubmitContext['point'],
  encoding: string,
): Entry[] {
  const out: Entry[] = [];
  const add = (name: string, value: string, file = false): void => {
    out.push({ name, value, file });
  };
  for (const el of controlsOf(form)) {
    if (isDisabled(el)) continue;
    const tag = tagOf(el);
    const type = tag === 'input' ? inputType(el) : '';
    if (buttonType(el) !== null && el !== submitter) continue;
    if (type === 'image') {
      // an image button is its point, named after it where it has a name
      const name = attr(el, 'name');
      const prefix = name ? `${name}.` : '';
      add(`${prefix}x`, String(Math.round(point?.x ?? 0)));
      add(`${prefix}y`, String(Math.round(point?.y ?? 0)));
      continue;
    }
    // a form-associated custom element's, what `setFormValue` set (HTML
    // 4.10.21.4, step 5.12): entries of its own, or one under its name
    if (FORM_ASSOCIATED.has(el)) {
      const value = CUSTOM_FORM_VALUES.get(el);
      if (Array.isArray(value)) {
        for (const [n, v] of value) add(n, v);
      } else if (typeof value === 'string') {
        const named = attr(el, 'name');
        if (named) add(named, value);
      }
      continue;
    }
    const name = attr(el, 'name');
    if (!name) continue;
    if (tag === 'select') {
      for (const option of selectedOptions(el)) {
        if (!optionDisabled(option)) add(name, optionValue(option));
      }
      continue;
    }
    if (type === 'checkbox' || type === 'radio') {
      if (attr(el, 'checked') !== undefined) {
        add(name, htmlAttr(el, 'value') ?? 'on');
      }
      continue;
    }
    if (type === 'file') {
      const chosen = chosenFiles(el);
      // a field with none goes as one file with no name and no bytes
      if (!chosen.length) add(name, '', true);
      for (const file of chosen) {
        out.push({ name, value: file.name, file: true, chosen: file });
      }
      continue;
    }
    if (type === 'hidden' && name.toLowerCase() === '_charset_') {
      add(name, encoding);
      continue;
    }
    if (tag === 'button' || type === 'submit' || type === 'reset') {
      add(name, htmlAttr(el, 'value') ?? '');
      continue;
    }
    add(
      name,
      tag === 'textarea'
        ? hardWrapped(el, controlValue(el, live))
        : controlValue(el, live),
    );
    const dirname = attr(el, 'dirname');
    if (
      dirname &&
      (tag === 'textarea' || type === 'text' || type === 'search')
    ) {
      add(dirname, attr(el, 'dir')?.toLowerCase() === 'rtl' ? 'rtl' : 'ltr');
    }
  }
  return out;
}

// --- encoding ---------------------------------------------------------------------

/** Line breaks as a form sends them: every lone CR and lone LF becomes
 *  CRLF. */
function crlf(text: string): string {
  return text.replace(/\r\n|\r|\n/g, '\r\n');
}

/** A string with no lone surrogates: what encoding it as UTF-8 needs, and
 *  what a USVString is. */
function wellFormed(text: string): string {
  return text.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    '�',
  );
}

/**
 * `application/x-www-form-urlencoded`'s byte serializer over UTF-8 (URL
 * 5.2): letters, digits and `*-._` as they are, a space as `+`, everything
 * else percent-encoded. `encodeURIComponent` spares `!~'()` besides, so
 * those are encoded after it.
 */
function formEncode(text: string): string {
  return encodeURIComponent(wellFormed(text))
    .replace(/%20/g, '+')
    .replace(
      /[!'()~]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    );
}

/** What that serializer leaves as it is, as a byte. */
const FORM_BYTE = /[A-Za-z0-9*\-._]/;
const formByte = (byte: number): boolean =>
  byte < 0x80 && FORM_BYTE.test(String.fromCharCode(byte));

/** The codecs for an encoding other than UTF-8. A host decoding a document
 *  in one has them; `<Html>` loads them for its `charset` besides, so only
 *  a form sent before that ever goes as UTF-8. */
const legacy = (encoding: string): ReturnType<typeof loadedEncodings> =>
  encoding === 'UTF-8' ? null : loadedEncodings();

/**
 * HTML's "pick an encoding for the form": the first label of `accept-charset`
 * that names an encoding, UTF-8 where it has none that does, and without one
 * the document's. An encoding that does not leave ASCII alone is no form's
 * (Encoding's "get an output encoding").
 */
export function formEncoding(form: Element, document = 'UTF-8'): string {
  const accepted = attr(form, 'accept-charset');
  if (accepted === undefined) {
    return outputEncoding(encodingOf(document) ?? 'UTF-8');
  }
  for (const token of accepted.split(/[\t\n\f\r ]+/)) {
    const name = token ? encodingOf(token) : null;
    if (name) return outputEncoding(name);
  }
  return 'UTF-8';
}

/** The entries as `application/x-www-form-urlencoded`: a query string, and
 *  a POST body of that type, in `encoding` by its name. */
export function urlencoded(
  entries: readonly [string, string][],
  encoding = 'UTF-8',
): string {
  const codecs = legacy(encoding);
  const each = codecs
    ? (text: string) =>
        codecs.percentEncoded(encoding, crlf(text), formByte, true)
    : (text: string) => formEncode(crlf(text));
  return entries
    .map(([name, value]) => `${each(name)}=${each(value)}`)
    .join('&');
}

/** The entries as `text/plain`: a line each, `name=value`, unescaped. */
export function plainText(entries: readonly [string, string][]): string {
  return entries
    .map(([name, value]) => `${crlf(name)}=${crlf(value)}\r\n`)
    .join('');
}

/** A name in a `Content-Disposition` header: its quote and its line breaks
 *  percent-encoded, as browsers write them (HTML 4.10.21.8). A field's name
 *  has its line breaks made CRLF first, and a file's name keeps them as they
 *  are (the multipart/form-data encoding algorithm, step 1). */
function dispositionName(name: string, normalized = true): string {
  return (normalized ? crlf(name) : name).replace(/[\r\n"]/g, (c) =>
    c === '"' ? '%22' : c === '\r' ? '%0D' : '%0A',
  );
}

function multipart(
  entries: readonly Entry[],
  boundary: string,
  encoding: string,
): string | Uint8Array {
  // what is text so far, then each file's bytes after the text before it
  const parts: (string | Uint8Array)[] = [];
  let body = '';
  for (const { name, value, file, chosen } of entries) {
    body += `--${boundary}\r\nContent-Disposition: form-data; name="${dispositionName(name)}"`;
    if (!file) {
      body += `\r\n\r\n${crlf(value)}\r\n`;
      continue;
    }
    const type = chosen?.type || 'application/octet-stream';
    body += `; filename="${dispositionName(value, false)}"\r\nContent-Type: ${type}\r\n\r\n`;
    if (chosen?.bytes.length) {
      parts.push(body, chosen.bytes);
      body = '';
    }
    body += '\r\n';
  }
  body += `--${boundary}--\r\n`;
  const codecs = legacy(encoding);
  if (!parts.length && !codecs) return body;
  parts.push(body);
  return joinParts(
    parts,
    codecs && ((text) => codecs.encodeForForm(encoding, text)),
  );
}

declare const TextEncoder: new () => { encode(text: string): Uint8Array };

/** Text and bytes as one run of bytes, the text as UTF-8 where `encode` does
 *  not say otherwise. */
function joinParts(
  parts: readonly (string | Uint8Array)[],
  encode?: ((text: string) => Uint8Array) | null,
): Uint8Array {
  const encoder = new TextEncoder();
  const chunks = parts.map((part) =>
    typeof part !== 'string'
      ? part
      : encode
        ? encode(part)
        : encoder.encode(part),
  );
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

function makeBoundary(): string {
  let tail = '';
  while (tail.length < 24) tail += Math.random().toString(36).slice(2);
  return `----react-x11-form-${tail.slice(0, 24)}`;
}

/** `url` with its query replaced by `query` and its fragment kept — HTML's
 *  "mutate action URL". A GET always carries a query, if an empty one. */
function withQuery(url: string, query: string): string {
  const hash = url.indexOf('#');
  const fragment = hash < 0 ? '' : url.slice(hash);
  const head = hash < 0 ? url : url.slice(0, hash);
  const q = head.indexOf('?');
  return `${q < 0 ? head : head.slice(0, q)}?${query}${fragment}`;
}

// --- a submission -----------------------------------------------------------------

function enctypeOf(raw: string | undefined): FormEnctype {
  const type = (raw ?? '').trim().toLowerCase();
  return type === 'multipart/form-data' || type === 'text/plain'
    ? type
    : 'application/x-www-form-urlencoded';
}

/** A target as HTML's "get an element's target" ends (4.6.5, step 3): one
 *  that holds an ASCII tab or newline and a `<` is `_blank`, since it is
 *  markup a page left open for a name to read on to (WPT's
 *  dangling-markup-window-name). */
export function targetChecked(target: string): string {
  return /[\t\n\r]/.test(target) && target.includes('<') ? '_blank' : target;
}

/** The first `<base target>` in the document, or empty. */
function baseTarget(root: AnyNode): string {
  for (const el of elementsIn(root, NON_RENDERED)) {
    if (
      tagOf(el) === 'base' &&
      !isForeign(el) &&
      attr(el, 'target') !== undefined
    ) {
      return attr(el, 'target') ?? '';
    }
  }
  return '';
}

/**
 * A form's submission by `submitter` (HTML 4.10.21.3): its entries, and the
 * request they make. The button's `formaction`, `formmethod`, `formenctype`
 * and `formtarget` win over the form's own. Null for `method="dialog"`,
 * which closes a dialog rather than submitting anything, and for a
 * submitter the form does not own.
 */
export function formSubmission(
  form: Element,
  submitter: Element | null,
  context: SubmitContext,
): FormSubmission | null {
  if (submitter && formOwner(submitter) !== form) return null;
  const pick = (own: string, formName: string): string | undefined =>
    (submitter ? attr(submitter, own) : undefined) ?? attr(form, formName);
  const methodName = (pick('formmethod', 'method') ?? '').trim().toLowerCase();
  if (methodName === 'dialog') return null;
  const method: FormMethod = methodName === 'post' ? 'post' : 'get';

  const written = pick('formaction', 'action') ?? '';
  const documentUrl = context.documentUrl ?? context.base ?? '';
  // its query in the document's encoding (HTML's "encoding-parse a URL")
  const action = written.trim()
    ? resolveUrl(
        written,
        context.base,
        context.encoding ? encodingOf(context.encoding) : null,
      )
    : documentUrl;
  const enctype = enctypeOf(pick('formenctype', 'enctype'));
  const target = targetChecked(
    pick('formtarget', 'target') ?? baseTarget(rootOf(form)),
  );

  const encoding = formEncoding(form, context.encoding);
  const own = entriesOf(form, submitter, context.live, context.point, encoding);
  const list = context.entries ? madeByScript(context.entries, own) : own;
  const entries = list.map(({ name, value }): [string, string] => [
    name,
    value,
  ]);
  const base = { form, submitter, enctype, entries, target };
  if (method === 'get') {
    // a `mailto:` form writes its entries as headers, which spell a space
    // `%20` (HTML 4.10.21.3, "mail with headers")
    const query = /^mailto:/i.test(action)
      ? urlencoded(entries, encoding).replace(/\+/g, '%20')
      : urlencoded(entries, encoding);
    return {
      ...base,
      method,
      url: withQuery(action, query),
      body: null,
      contentType: null,
    };
  }
  if (enctype === 'multipart/form-data') {
    const boundary = context.boundary ?? makeBoundary();
    return {
      ...base,
      method,
      url: action,
      body: multipart(list, boundary, encoding),
      contentType: `multipart/form-data; boundary=${boundary}`,
    };
  }
  const codecs = legacy(encoding);
  if (enctype === 'text/plain' && codecs) {
    return {
      ...base,
      method,
      url: action,
      body: codecs.encodeForForm(encoding, plainText(entries)),
      contentType: 'text/plain',
    };
  }
  return {
    ...base,
    method,
    url: action,
    body:
      enctype === 'text/plain'
        ? plainText(entries)
        : urlencoded(entries, encoding),
    contentType: enctype,
  };
}

/**
 * What Enter in a field submits (HTML 4.10.21.2, "implicit submission"): its
 * form, by the form's default button — the first submit button it owns —
 * or, where it has none, by no button at all, so long as the form has at
 * most one field of the kinds that would make Enter ambiguous. Null where
 * Enter submits nothing: no form, a disabled default button, or a form of
 * several fields and no button.
 */
export function implicitSubmission(
  field: Element,
): { form: Element; submitter: Element | null } | null {
  const form = formOwner(field);
  if (!form) return null;
  let fields = 0;
  for (const el of controlsOf(form)) {
    if (buttonType(el) === 'submit') {
      return isDisabled(el) ? null : { form, submitter: el };
    }
    if (tagOf(el) === 'input' && BLOCKS_IMPLICIT.has(inputType(el))) {
      fields += 1;
    }
  }
  // and from one of those alone: a date's Enter, as a box's, needs a button
  return fields > 1 || !BLOCKS_IMPLICIT.has(inputType(field))
    ? null
    : { form, submitter: null };
}

// --- labels ------------------------------------------------------------------------

/** Whether an element can be what a `<label>` labels (HTML 4.10.2). */
function labelable(el: Element): boolean {
  const tag = tagOf(el);
  if (tag === 'input') return inputType(el) !== 'hidden';
  // a form-associated custom element is labelable (HTML 4.10.2)
  if (FORM_ASSOCIATED.has(el)) return true;
  return (
    tag === 'button' ||
    tag === 'select' ||
    tag === 'textarea' ||
    tag === 'meter' ||
    tag === 'output' ||
    tag === 'progress'
  );
}

/**
 * The control a `<label>` is for (HTML 4.10.4): the one its `for` names by
 * id, where that is one a label can label, or else the first such control
 * inside it. A press on the label is a press on that control.
 */
export function labeledControl(label: Element): Element | null {
  const id = attr(label, 'for');
  if (id !== undefined) {
    const named = referenceTargetOf(elementById(rootOf(label), id));
    return named && labelable(named) ? named : null;
  }
  for (const at of elementsIn(label, NON_RENDERED)) {
    const el = referenceTargetOf(at);
    if (el && labelable(el)) return el;
  }
  return null;
}

// --- constraint validation ----------------------------------------------------------

/** HTML's valid email address (4.10.5.1.5), as the spec writes it. */
const EMAIL =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

/** The kinds of field `pattern`, `minlength` and `maxlength` apply to. */
const TEXTUAL = new Set(['text', 'search', 'url', 'tel', 'email', 'password']);

/** Whether `minlength` and `maxlength` apply to a control (HTML 4.10.5):
 *  a text area, and a field of a textual kind, never a number's. */
export function lengthLimited(el: Element): boolean {
  return tagOf(el) === 'textarea' || TEXTUAL.has(inputType(el));
}

interface UrlCtor {
  new (url: string): unknown;
}

function absoluteUrl(text: string): boolean {
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text)) return false;
  const URLClass = (globalThis as { URL?: UrlCtor }).URL;
  if (!URLClass) return true;
  try {
    new URLClass(text);
    return true;
  } catch {
    return false;
  }
}

/** A `pattern` as HTML compiles it: the whole value, in `v` mode — or `u`
 *  where the runtime has no `v` — and no constraint at all where it does
 *  not compile. */
function patternOf(source: string): RegExp | null {
  const flags = V_FLAG ? 'v' : 'u';
  try {
    // the pattern is compiled alone first (HTML 2.3.8's "compile a pattern
    // attribute"), so `a)(b` cannot close the group it is put in
    new RegExp(source, flags);
    // one that says the same with no flag is compiled with none, which V8
    // can finish in time in proportion to the text where it would go back
    // over it for ever (`(\d+)*$`; `keepCompiledApart` turns that on)
    const plain = /^[\x20-\x7e]*$/.test(source) && !NEEDS_UNICODE.test(source);
    return new RegExp(`^(?:${source})$`, plain ? '' : flags);
  } catch {
    // one `v` mode refuses is no constraint, even where `u` would take it
    return null;
  }
}

/** What a pattern of ASCII says only in a unicode mode, or says there
 *  otherwise: a property, a code point, a set's operators, and a `.` or a
 *  class taken out, which stand for half a character past the BMP without. */
const NEEDS_UNICODE = /\\[pPuqkDSW]|\[\^|--|&&|\[[^\]]*\[|\./;

/** Whether the runtime has `v` mode at all. */
const V_FLAG = ((): boolean => {
  try {
    new RegExp('', 'v');
    return true;
  } catch {
    return false;
  }
})();

/** Whether a control's value is checked at all (HTML 4.10.21.2, "barred
 *  from constraint validation"), which `willValidate` reads. As Blink has
 *  it: an image button is not, where HTML's table says it is, and a
 *  `readonly` bars every `<input>`, which a type it does not apply to the
 *  rest of HTML ignores. */
export function validated(el: Element): boolean {
  const tag = tagOf(el);
  if (tag === 'input') {
    const type = inputType(el);
    if (
      type === 'hidden' ||
      type === 'reset' ||
      type === 'button' ||
      type === 'image' ||
      attr(el, 'readonly') !== undefined
    ) {
      return false;
    }
  } else if (tag === 'textarea') {
    if (attr(el, 'readonly') !== undefined) return false;
  } else if (tag === 'button') {
    if (buttonType(el) !== 'submit') return false;
  } else if (tag !== 'select' && !FORM_ASSOCIATED.has(el)) return false;
  return !isDisabled(el) && !inert(el);
}

/** The ways a control can be wrong: `ValidityState`'s members. */
export type ValidityFlag =
  | 'valueMissing'
  | 'typeMismatch'
  | 'patternMismatch'
  | 'tooLong'
  | 'tooShort'
  | 'rangeUnderflow'
  | 'rangeOverflow'
  | 'stepMismatch'
  | 'badInput'
  | 'customError';

/** What is wrong with a control, and how a browser says it. */
export interface ValidityError {
  flag: ValidityFlag;
  message: string;
}

/**
 * What is wrong with a control's value, or null where nothing is: a
 * script's own words (`setCustomValidity()`) and then the constraints a
 * document can state — `required`, `minlength` and `maxlength`, `pattern`,
 * `min`, `max` and `step`, and an email, a URL or a number that is not one
 * (HTML 4.10.20). A length is checked only of what the user typed, as HTML
 * checks it: a document's own value and a script's are the author's to get
 * right. `live` is what a text control holds where its markup does not say,
 * as `FormState` has it.
 */
export function validityError(
  el: Element,
  live: (el: Element) => string | undefined = typedText,
): ValidityError | null {
  return validated(el) ? constraintError(el, live) : null;
}

/**
 * What `validity` says of a control whether or not it is validated: a
 * disabled field still suffers from a pattern mismatch (HTML 4.10.21.1),
 * which `willValidate` and `checkValidity()` then pass over. Only being
 * missing asks that a text control be mutable. The first of
 * `constraintErrors`, whose words `validationMessage` says.
 */
export function constraintError(
  el: Element,
  live: (el: Element) => string | undefined = typedText,
): ValidityError | null {
  return constraintErrors(el, live)[0] ?? null;
}

/**
 * Every way a control suffers (HTML 4.10.21.1), a script's own words
 * first: a URL can be no URL and miss its pattern at once, and its
 * `ValidityState` says both.
 */
export function constraintErrors(
  el: Element,
  live: (el: Element) => string | undefined = typedText,
): ValidityError[] {
  const out: ValidityError[] = [];
  const custom = CUSTOM_ERRORS.get(el);
  if (custom) out.push({ flag: 'customError', message: custom });
  const tag = tagOf(el);
  if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') return out;
  const wrong = (flag: ValidityFlag, message: string): ValidityError[] => {
    out.push({ flag, message });
    return out;
  };
  const required = attr(el, 'required') !== undefined;
  if (tag === 'select') {
    if (!required) return out;
    const selected = selectedOptions(el);
    // the placeholder label option is a drop-down's alone
    const placeholder =
      isDropDown(el) &&
      selected.length === 1 &&
      selected[0] === optionElements(el)[0] &&
      // in no optgroup, whatever it is wrapped in (whatwg/html#12892)
      !optionPlace(selected[0]).optgroup &&
      optionValue(selected[0]) === '';
    return !selected.length || placeholder
      ? wrong('valueMissing', 'Please select an item in the list.')
      : out;
  }
  const type = tag === 'input' ? inputType(el) : 'textarea';
  if (type === 'checkbox') {
    return required && attr(el, 'checked') === undefined
      ? wrong('valueMissing', 'Please check this box if you want to proceed.')
      : out;
  }
  if (type === 'radio') {
    // one of no name is in no group, and is never missed (HTML 4.10.5.1.18)
    if (!attr(el, 'name')) return out;
    const group = [el, ...radioGroup(el)];
    if (!group.some((r) => attr(r, 'required') !== undefined)) return out;
    return group.some((r) => attr(r, 'checked') !== undefined)
      ? out
      : wrong('valueMissing', 'Please select one of these options.');
  }
  if (type === 'file') {
    return required && !chosenFiles(el).length
      ? wrong('valueMissing', 'Please select a file.')
      : out;
  }
  if (type === 'range' || type === 'color' || type === 'submit') return out;

  const typed = live(el);
  const value = controlValue(el, live);
  // what a script set is sanitized, and a bad input only the user's
  if (
    type === 'number' &&
    typed !== undefined &&
    !SET_BY_SCRIPT.has(el) &&
    typed.trim() &&
    !value
  ) {
    // and missing where it is required: its value is empty (HTML
    // 4.10.5.3.4), whatever the user typed
    out.push({ flag: 'badInput', message: 'Please enter a number.' });
    if (required && !isDisabled(el) && attr(el, 'readonly') === undefined) {
      out.push({
        flag: 'valueMissing',
        message: 'Please fill out this field.',
      });
    }
    return out;
  }
  if (!value) {
    return required && !isDisabled(el) && attr(el, 'readonly') === undefined
      ? wrong('valueMissing', 'Please fill out this field.')
      : out;
  }

  if (
    typed !== undefined &&
    !SET_BY_SCRIPT.has(el) &&
    (type === 'textarea' || TEXTUAL.has(type))
  ) {
    const length = value.length;
    const min = Number(attr(el, 'minlength'));
    const max = attr(el, 'maxlength');
    if (min > 0 && length < min) {
      wrong(
        'tooShort',
        `Please lengthen this text to ${min} characters or more (you are currently using ${length} characters).`,
      );
    } else if (
      max !== undefined &&
      /^\d+$/.test(max.trim()) &&
      length > Number(max)
    ) {
      wrong(
        'tooLong',
        `Please shorten this text to ${Number(max)} characters or less (you are currently using ${length} characters).`,
      );
    }
  }
  if (type === 'email') {
    const addresses =
      attr(el, 'multiple') !== undefined
        ? value.split(',').map((a) => a.trim())
        : [value];
    if (!addresses.every((a) => EMAIL.test(a))) {
      wrong('typeMismatch', 'Please enter an email address.');
    }
  }
  if (type === 'url' && !absoluteUrl(value)) {
    wrong('typeMismatch', 'Please enter a URL.');
  }
  const pattern = attr(el, 'pattern');
  if (pattern !== undefined && TEXTUAL.has(type)) {
    const re = patternOf(pattern);
    const values =
      type === 'email' && attr(el, 'multiple') !== undefined
        ? value.split(',').map((a) => a.trim())
        : [value];
    if (re && !values.every((v) => re.test(v))) {
      const title = attr(el, 'title');
      wrong(
        'patternMismatch',
        title
          ? `Please match the requested format:\n${title}`
          : 'Please match the requested format.',
      );
    }
  }
  const stepped = STEPS[type] ? fieldNumber(type, value) : null;
  if (stepped === null) return out;
  const place = rangePlace(el, type, stepped);
  const number = type === 'number';
  if (place === 'under' || place === 'both') {
    const min = attr(el, 'min')?.trim();
    wrong(
      'rangeUnderflow',
      number
        ? `Value must be greater than or equal to ${min}.`
        : `Value must be ${min} or later.`,
    );
  }
  if (place === 'over' || place === 'both') {
    const max = attr(el, 'max')?.trim();
    wrong(
      'rangeOverflow',
      number
        ? `Value must be less than or equal to ${max}.`
        : `Value must be ${max} or earlier.`,
    );
  }
  return offStep(el, type, stepped)
    ? wrong('stepMismatch', 'Please enter a valid value.')
    : out;
}

/** `validityError`'s words alone. */
export function validationMessage(
  el: Element,
  live?: (el: Element) => string | undefined,
): string | null {
  return validityError(el, live)?.message ?? null;
}

/**
 * The first control a submission would be refused over, and why — HTML's
 * interactive validation (4.10.21.3), which a form's `novalidate` or its
 * submitter's `formnovalidate` turns off. Null where the form may go.
 */
export function firstInvalid(
  form: Element,
  submitter: Element | null,
  live?: (el: Element) => string | undefined,
): { element: Element; message: string } | null {
  if (attr(form, 'novalidate') !== undefined) return null;
  if (submitter && attr(submitter, 'formnovalidate') !== undefined) {
    return null;
  }
  for (const el of controlsOf(form)) {
    const message = validationMessage(el, live);
    if (message) return { element: el, message };
  }
  return null;
}

// --- the live state ----------------------------------------------------------------

/**
 * A text control's selection as HTML's `selectionStart`, `selectionEnd` and
 * `selectionDirection` read it (4.10.5.2.10): offsets into what the control
 * holds, in UTF-16 code units, the start never past the end, and the end
 * the caret's where the direction is not `'backward'`.
 */
export interface FieldSelection {
  start: number;
  end: number;
  direction: 'forward' | 'backward' | 'none';
}

/** What a control's attributes were before anything was typed or chosen. */
interface Snapshot {
  attribs: Record<string, string | undefined>;
  /** For a `<select>`: which of its options were `selected`. */
  selected?: Element[];
}

/** What each control holds that its markup does not, and what its markup
 *  said before: by element and no `<Html>`'s, since the cascade and a page's
 *  query read them too, through a selector, and have no `FormState`. */
const TYPED = new WeakMap<Element, string>();
const MARKUP = new WeakMap<Element, Snapshot>();

/** The fields a script's `value` set last, which a length is not held to
 *  (HTML 4.10.5.1.3, "last changed by a user edit"). */
const SET_BY_SCRIPT = new WeakSet<Element>();

/** What `setCustomValidity()` set, or `ElementInternals.setValidity()`. */
const CUSTOM_ERRORS = new WeakMap<Element, string>();

/** Custom elements that take part in forms, which validation reads as it
 *  does a control. */
const FORM_ASSOCIATED = new WeakSet<Element>();

/** What a box's `indeterminate` was last set to, by a script or a click: its
 *  dirty indeterminateness. One nothing set is as its
 *  `defaultindeterminate` says. */
const INDETERMINATE = new WeakMap<Element, boolean>();

/** The controls whose validity the user is to see (HTML 4.10.18.5, "user
 *  validity"): `:user-valid` and `:user-invalid` read it. */
const USER_VALIDITY = new WeakSet<Element>();

/** A copy's state as its original's (HTML 4.10.5 and 4.10.11, the cloning
 *  steps): an input's value, its dirty value flag, its checkedness'
 *  default and its indeterminateness, and a text area's raw value. A
 *  `<select>`'s options keep theirs in their attributes, which the copy
 *  has already. */
export function copyControlState(from: Element, to: Element): void {
  const typed = TYPED.get(from);
  if (typed !== undefined) TYPED.set(to, typed);
  if (SET_BY_SCRIPT.has(from)) SET_BY_SCRIPT.add(to);
  const mixed = INDETERMINATE.get(from);
  if (mixed !== undefined) INDETERMINATE.set(to, mixed);
  const kept = MARKUP.get(from);
  if (kept && tagOf(from) !== 'select') {
    MARKUP.set(to, { attribs: { ...kept.attribs } });
  }
}

/** What a text control holds where its markup does not say. */
export function typedText(el: Element): string | undefined {
  return TYPED.get(el);
}

/**
 * What a field holds put through its type's value sanitization, which runs
 * as a script sets the value and as the `type` changes (HTML 4.10.5): what
 * it takes stays taken, so a date field handed a word holds nothing when it
 * is made a text field.
 */
export function settleTyped(el: Element): void {
  if (tagOf(el) !== 'input' || !TYPED.has(el)) return;
  TYPED.set(el, controlValue(el, typedText));
}

/** The types of `<input>` whose text a script may select in (HTML
 *  4.10.5.2.10): an email's and a number's are none. */
const SELECTS_TEXT = new Set(['text', 'search', 'url', 'tel', 'password']);

/** Whether an input of a `type` attribute has a selection a script reads. */
export function selectsText(type: string | null | undefined): boolean {
  const name = (type ?? '').trim().toLowerCase();
  return SELECTS_TEXT.has(INPUT_TYPES.has(name) ? name : 'text');
}

/**
 * What a text field's widget shows, which its selection is offsets into:
 * what it holds, but for an email, a URL or a number field, which show what
 * was typed as it was typed, the white space their value sanitization takes
 * off its ends and a number's bad input with it (HTML 4.10.5.1.5, "the user
 * agent should not allow the user to insert" says nothing of what is shown).
 */
export function shownText(el: Element): string {
  const typed = TYPED.get(el);
  if (
    typed !== undefined &&
    tagOf(el) === 'input' &&
    SHOWN_AS_TYPED.has(inputType(el))
  ) {
    return typed.replace(/[\r\n]/g, '');
  }
  return controlValue(el, typedText);
}

/** An email address with its domain in ASCII, as the value of a field is:
 *  shown with the letters it was typed with, `ä` is `xn--…` to a server
 *  (HTML 4.10.5.1.5). One that is no domain is as it was. */
function asciiDomain(address: string): string {
  const at = address.lastIndexOf('@');
  const domain = address.slice(at + 1);
  if (
    at < 0 ||
    !/^[^\s/?#:@\\[\]%]*[^\0-\x7f][^\s/?#:@\\[\]%]*$/.test(domain)
  ) {
    return address;
  }
  const host = /^http:\/\/([^/:]+)\/$/.exec(
    resolveUrl(`http://${domain}/`, 'http://a/'),
  );
  return host ? address.slice(0, at + 1) + host[1] : address;
}
const SHOWN_AS_TYPED = new Set(['email', 'url', 'number']);

/** A script's reason a control is wrong, '' for none: whether it changed. */
export function setCustomError(el: Element, message: string): boolean {
  if ((CUSTOM_ERRORS.get(el) ?? '') === message) return false;
  if (message) CUSTOM_ERRORS.set(el, message);
  else CUSTOM_ERRORS.delete(el);
  return true;
}

/** A custom element a definition says takes part in forms. */
export function markFormAssociated(el: Element): void {
  FORM_ASSOCIATED.add(el);
}

/** What each form-associated custom element submits (HTML 4.13.7.3,
 *  "submission value"): a string, or entries of its own. */
const CUSTOM_FORM_VALUES = new WeakMap<
  Element,
  string | readonly (readonly [string, string])[]
>();

/** `internals.setFormValue(value)`: null for nothing to submit. */
export function setCustomFormValue(
  el: Element,
  value: string | readonly (readonly [string, string])[] | null,
): void {
  if (value === null) CUSTOM_FORM_VALUES.delete(el);
  else CUSTOM_FORM_VALUES.set(el, value);
}

/** A control's `indeterminate` IDL attribute: whether it changed. */
export function setIndeterminate(el: Element, on: boolean): boolean {
  const was = indeterminateSet(el);
  INDETERMINATE.set(el, on);
  return was !== on;
}

/** A control's `indeterminate`: what it was last set to, or its default. */
export function indeterminateSet(el: Element): boolean {
  return (
    INDETERMINATE.get(el) ?? attr(el, 'defaultindeterminate') !== undefined
  );
}

/** A control's user validity: whether it changed. */
export function setUserValidity(el: Element, on: boolean): boolean {
  if (USER_VALIDITY.has(el) === on) return false;
  if (on) USER_VALIDITY.add(el);
  else USER_VALIDITY.delete(el);
  return true;
}

/** Whether a control's validity is the user's to see. */
export function hasUserValidity(el: Element): boolean {
  return USER_VALIDITY.has(el);
}

/** What a checkbox's or a radio's markup says of `checked` once its
 *  attribute holds what it is now (`FormState`): null for nothing, and
 *  undefined for one nothing has ticked. */
export function checkedDefault(el: Element): string | null | undefined {
  const kept = MARKUP.get(el);
  return kept && (kept.attribs.checked ?? null);
}

/** That default, as a script set it. */
export function setCheckedDefault(el: Element, value: string | null): void {
  const kept = MARKUP.get(el);
  if (kept) kept.attribs.checked = value ?? undefined;
}

/**
 * What a document's controls hold that its markup does not, and what their
 * markup said before: one per `<Html>`, over state keyed by element, so a
 * re-parse — new elements — starts clean.
 *
 * Typed text lives here rather than in the DOM because HTML's `value`
 * attribute is the field's *default*: it is what a reset puts back, and
 * what a `<textarea>` has is its content, which is not an attribute at all.
 * A checkbox, a radio and a `<select>` do keep what they hold in the DOM —
 * `checked` and `selected` — because `:checked` is a selector documents
 * really use and it reads those; so for them this keeps the markup's
 * attributes, from before the first change, for a reset.
 */
/** What each file input holds, by element, for the same reason `TYPED`
 *  is: a cascade asks what a control holds, and has no `FormState`. */
const CHOSEN = new WeakMap<Element, readonly HtmlFile[]>();
const NO_FILES: readonly HtmlFile[] = [];

/** The files an `<input type=file>` holds. */
export function chosenFiles(el: Element): readonly HtmlFile[] {
  return CHOSEN.get(el) ?? NO_FILES;
}

/** Give a file input what was chosen, none to leave it empty. */
export function chooseFiles(el: Element, files: readonly HtmlFile[]): void {
  if (files.length) CHOSEN.set(el, files);
  else CHOSEN.delete(el);
}

/** A field's value made its markup's again, its dirty value flag false (HTML
 *  4.10.5, as its type comes to a value mode from another): what was typed
 *  or set forgotten. Whether it held any. */
export function forgetValue(el: Element): boolean {
  SET_BY_SCRIPT.delete(el);
  return TYPED.delete(el);
}

export class FormState {
  private _selections = new WeakMap<Element, FieldSelection>();
  /** The fields the user typed in since they took the focus, which their
   *  leaving it shows the validity of. */
  private _edited = new WeakSet<Element>();

  /** Typed text, where the field has any — the `live` a submission reads. */
  typed(el: Element): string | undefined {
    return TYPED.get(el);
  }

  /** What a text control holds now: typed, or its markup's. */
  value(el: Element): string {
    return controlValue(el, typedText);
  }

  /** What a text field holds now, the user's unless a script set it. */
  setTyped(el: Element, text: string, script = false): void {
    this.remember(el);
    TYPED.set(el, text);
    if (script) {
      SET_BY_SCRIPT.add(el);
      settleTyped(el);
    } else {
      SET_BY_SCRIPT.delete(el);
      this._edited.add(el);
    }
  }

  /** Whether the user typed in a field since this was last asked. */
  takeEdited(el: Element): boolean {
    return this._edited.delete(el);
  }

  /**
   * A text field's selection where no widget holds it: what a script set
   * before the field's widget was mounted, or what the widget had as it
   * went — kept to what the field holds now. Null where nothing was kept,
   * which a widget mounts as a caret at the end of its text.
   */
  selection(el: Element): FieldSelection | null {
    const kept = this._selections.get(el);
    if (!kept) return null;
    const length = this.value(el).length;
    const end = Math.min(kept.end, length);
    return {
      start: Math.min(kept.start, end),
      end,
      direction: kept.direction,
    };
  }

  /** Keep a field's selection for its widget's next mount; null forgets it,
   *  which leaves the caret at the end of the field's text. */
  keepSelection(el: Element, selection: FieldSelection | null): void {
    if (selection) this._selections.set(el, { ...selection });
    else this._selections.delete(el);
  }

  /** Keep what `el`'s markup says, before a change to its attributes. */
  remember(el: Element): void {
    if (MARKUP.has(el)) return;
    const tag = tagOf(el);
    const snapshot: Snapshot = {
      attribs: {
        checked: attr(el, 'checked'),
        value: attr(el, 'value'),
      },
    };
    if (tag === 'select') {
      snapshot.selected = optionElements(el).filter(
        (o) => attr(o, 'selected') !== undefined,
      );
    }
    MARKUP.set(el, snapshot);
  }

  /**
   * Put every control `form` owns back as its markup had it (HTML 4.10.21.5,
   * "reset"). True when anything changed — a mounted field's text is then
   * the caller's to set, since its widget holds it, and the rest follow
   * their attributes.
   */
  reset(form: Element): boolean {
    let changed = false;
    for (const el of controlsOf(form)) {
      changed = TYPED.delete(el) || changed;
      changed = CHOSEN.delete(el) || changed;
      changed = setUserValidity(el, false) || changed;
      SET_BY_SCRIPT.delete(el);
      const mixed = indeterminateSet(el);
      INDETERMINATE.delete(el);
      changed = indeterminateSet(el) !== mixed || changed;
      this._edited.delete(el);
      const snapshot = MARKUP.get(el);
      if (snapshot) {
        MARKUP.delete(el);
        changed = true;
        for (const [name, value] of Object.entries(snapshot.attribs)) {
          if (value === undefined) delete el.attribs[name];
          else el.attribs[name] = value;
        }
        if (snapshot.selected) {
          for (const option of optionElements(el)) {
            if (snapshot.selected.includes(option)) {
              option.attribs.selected = '';
            } else delete option.attribs.selected;
          }
        }
      }
      // and each option its default, which a script may have set since
      if (tagOf(el) === 'select') changed = resetSelectedness(el) || changed;
    }
    return changed;
  }
}

/**
 * The other radios in `radio`'s group (HTML 4.10.5.1.18): the inputs of type
 * radio with the same name, in the same form — or, for one in no form, in
 * no form either. Checking one unchecks these.
 */
export function radioGroup(radio: Element): Element[] {
  const name = attr(radio, 'name');
  if (!name) return [];
  const root = rootOf(radio);
  const form = formOwner(radio, root);
  const out: Element[] = [];
  const candidates = form ? controlsOf(form) : elementsIn(root, NON_RENDERED);
  for (const el of candidates) {
    if (
      el !== radio &&
      tagOf(el) === 'input' &&
      inputType(el) === 'radio' &&
      attr(el, 'name') === name &&
      (form || formOwner(el, root) === null)
    ) {
      out.push(el);
    }
  }
  return out;
}

/** A radio's whole group, itself among them, in tree order: what arrow
 *  keys move through. */
export function radioGroupInOrder(radio: Element): Element[] {
  const name = attr(radio, 'name');
  if (!name) return [radio];
  const root = rootOf(radio);
  const form = formOwner(radio, root);
  const candidates = form ? controlsOf(form) : elementsIn(root, NON_RENDERED);
  return [...candidates].filter(
    (el) =>
      el === radio ||
      (tagOf(el) === 'input' &&
        inputType(el) === 'radio' &&
        attr(el, 'name') === name &&
        (form || formOwner(el, root) === null)),
  );
}

// --- what a selector asks of a control --------------------------------------------

/** The `<input>` types with a placeholder to show, and those a `readonly`
 *  applies to (HTML 4.10.5, the table of what applies to which). */
const TAKES_PLACEHOLDER = new Set([
  'text',
  'search',
  'url',
  'tel',
  'email',
  'password',
  'number',
]);
const TAKES_READONLY = new Set([
  ...TAKES_PLACEHOLDER,
  'date',
  'month',
  'week',
  'time',
  'datetime-local',
]);

/** The elements in a tree that own or are owned, for what one control's
 *  answer reads of the others. */
interface ControlIndex {
  generation: number;
  told: number;
  /** Each form's controls, and those of no form under null, in tree order. */
  owned: Map<Element | null, Element[]>;
  forms: Element[];
}
const CONTROL_INDEXES = new WeakMap<AnyNode, ControlIndex>();

/** Bumped by a change `treeGeneration` hears of only at the next flush: a
 *  page's script reads a selector straight after it changed the tree. */
let controlsTold = 0;

/** A page's script changed a tree. */
export function controlsMoved(): void {
  controlsTold += 1;
}

/** The controls in a tree by their form, walked once a tree: a page with a
 *  rule on `:indeterminate` asks of every radio, and each asking `controlsOf`
 *  walks the document. */
function controlIndex(root: AnyNode): ControlIndex {
  const generation = treeGeneration();
  const kept = CONTROL_INDEXES.get(root);
  if (kept?.generation === generation && kept.told === controlsTold) {
    return kept;
  }
  const owned = new Map<Element | null, Element[]>();
  const forms: Element[] = [];
  const index = { generation, told: controlsTold, owned, forms };
  let byId: Map<string, Element> | null = null;
  // a control in another tree may be owned by a form in this one
  const across = referenceTargets.any;
  for (const el of across
    ? everyElement(root)
    : elementsIn(root, NON_RENDERED)) {
    if (across) {
      if (tagOf(el) === 'form' && rootOf(el) === root) forms.push(el);
      if ((!isSubmittable(el) && !FORM_ASSOCIATED.has(el)) || inert(el)) {
        continue;
      }
      const owner = formOwner(el);
      if (rootOf(owner ?? el) !== root) continue;
      const list = owned.get(owner);
      if (list) list.push(el);
      else owned.set(owner, [el]);
      continue;
    }
    if (tagOf(el) === 'form') forms.push(el);
    if (!isSubmittable(el) && !FORM_ASSOCIATED.has(el)) continue;
    if (inert(el)) continue;
    if (attr(el, 'form') !== undefined && !byId) {
      byId = new Map();
      for (const any of elementsIn(root, NON_RENDERED)) {
        const id = attr(any, 'id');
        if (id !== undefined && !byId.has(id)) byId.set(id, any);
      }
    }
    const owner = ownerOf(el, root, byId);
    const list = owned.get(owner);
    if (list) list.push(el);
    else owned.set(owner, [el]);
  }
  CONTROL_INDEXES.set(root, index);
  return index;
}

/** Whether a form or a fieldset holds a control that is wrong: a form by
 *  what it owns, wherever that is, and a fieldset by what is in it, a
 *  disabled one's first legend's included, and `novalidate` changes neither
 *  (HTML 4.16.3, `:valid`, `:invalid`). */
function holdsInvalid(el: Element): boolean {
  if (tagOf(el) === 'form') {
    const owned = controlIndex(rootOf(el)).owned.get(el);
    return !!owned?.some((control) => validityError(control));
  }
  for (const inside of elementsIn(el, NON_RENDERED)) {
    if (validityError(inside)) return true;
  }
  return false;
}

/** What `:valid` answers, and `:invalid` the opposite: null where neither
 *  matches, an element no form reads. */
function validityAnswer(el: Element): boolean | null {
  const tag = tagOf(el);
  if (tag === 'form' || tag === 'fieldset') return !holdsInvalid(el);
  return validated(el) ? validityError(el) === null : null;
}

export function isValid(el: Element): boolean {
  return validityAnswer(el) === true;
}

export function isInvalid(el: Element): boolean {
  return validityAnswer(el) === false;
}

/** `:user-valid` and `:user-invalid`: validity once the user is to see it. */
export function isUserValid(el: Element): boolean {
  return USER_VALIDITY.has(el) && validated(el) && !validityError(el);
}

export function isUserInvalid(el: Element): boolean {
  return USER_VALIDITY.has(el) && !!validityError(el);
}

/**
 * What `:in-range` answers and `:out-of-range` the opposite, null where
 * neither matches. Blink's: an empty field of a type with a place on a line
 * is in range whether or not it has limits, where Selectors 4 asks for
 * limits and Gecko and WebKit have them, and a slider, whose value its
 * sanitization keeps between them, is in range whatever they say.
 */
function rangeAnswer(el: Element): boolean | null {
  if (tagOf(el) !== 'input') return null;
  const type = inputType(el);
  if (!STEPS[type] || !validated(el)) return null;
  if (type === 'range') return true;
  const value = fieldNumber(type, controlValue(el, typedText));
  if (value === null) return true;
  const place = rangePlace(el, type, value);
  return place === null ? null : place === 'inside';
}

export function isInRange(el: Element): boolean {
  return rangeAnswer(el) === true;
}

export function isOutOfRange(el: Element): boolean {
  return rangeAnswer(el) === false;
}

/** `:placeholder-shown`: a field that takes a `placeholder`, with one,
 *  however empty, and nothing in it. A number field holding what is no
 *  number shows it as typed. */
export function placeholderShown(el: Element): boolean {
  const tag = tagOf(el);
  if (tag !== 'textarea') {
    if (tag !== 'input' || !TAKES_PLACEHOLDER.has(inputType(el))) return false;
  }
  if (attr(el, 'placeholder') === undefined) return false;
  return !(TYPED.get(el) ?? controlValue(el));
}

/** Whether an element is an editing host or inside one: the nearest
 *  `contenteditable` that says. */
function editable(el: Element): boolean {
  for (let at: AnyNode | null = el; at && isElement(at); at = at.parent) {
    const value = attr(at, 'contenteditable')?.toLowerCase();
    if (value === '' || value === 'true' || value === 'plaintext-only') {
      return true;
    }
    if (value === 'false') return false;
  }
  return DESIGN_MODE.has(rootOf(el));
}

/** The documents in design mode, all of each an editing host (HTML
 *  6.8.2), as a page's script set them. */
const DESIGN_MODE = new WeakSet<AnyNode>();

/** A document's design mode set: whether that changed it. */
export function setDesignMode(document: AnyNode, on: boolean): boolean {
  if (DESIGN_MODE.has(document) === on) return false;
  if (on) DESIGN_MODE.add(document);
  else DESIGN_MODE.delete(document);
  return true;
}

/** `:read-write`: a field a user can type in, or what is editable. A
 *  control is its own affair inside an editing host. */
export function isReadWrite(el: Element): boolean {
  const tag = tagOf(el);
  if (
    tag === 'textarea' ||
    (tag === 'input' && TAKES_READONLY.has(inputType(el)))
  ) {
    return attr(el, 'readonly') === undefined && !isDisabled(el);
  }
  return tag !== 'input' && editable(el);
}

/** `:read-only`: every other HTML element, and as Blink has it no SVG's,
 *  which Gecko and WebKit match. */
export function isReadOnly(el: Element): boolean {
  if (isReadWrite(el)) return false;
  for (let at: AnyNode | null = el; at && isElement(at); at = at.parent) {
    const tag = tagOf(at);
    if (tag === 'svg') return false;
    if (tag === 'foreignobject') break;
  }
  return true;
}

/** Whether another radio of `radio`'s group is checked, or it is: its form's
 *  of the name, or of no form the tree's. One with no name is alone. */
function groupChecked(radio: Element): boolean {
  if (attr(radio, 'checked') !== undefined) return true;
  const name = attr(radio, 'name');
  if (!name) return false;
  const root = rootOf(radio);
  const list = controlIndex(root).owned.get(formOwner(radio, root));
  return !!list?.some(
    (el) =>
      tagOf(el) === 'input' &&
      inputType(el) === 'radio' &&
      attr(el, 'name') === name &&
      attr(el, 'checked') !== undefined,
  );
}

/** `:indeterminate`: a box a script said is, a radio with nothing checked in
 *  its group, and a `<progress>` with no `value`, whatever that says. */
export function isIndeterminate(el: Element): boolean {
  const tag = tagOf(el);
  if (tag === 'progress') return attr(el, 'value') === undefined;
  if (tag !== 'input') return false;
  const type = inputType(el);
  // a switch is on or off (HTML 4.10.5.1.15)
  if (type === 'checkbox') {
    return indeterminateSet(el) && attr(el, 'switch') === undefined;
  }
  return type === 'radio' && !groupChecked(el);
}

/**
 * `:default`: a box or a radio its markup checks, whatever it is now; an
 * option its markup selects; and a form's first submit button, disabled or
 * not (HTML 4.16.3).
 */
export function isDefault(el: Element): boolean {
  const tag = tagOf(el);
  if (tag === 'option') {
    let select: AnyNode | null = el.parent;
    if (select && isElement(select) && tagOf(select) === 'optgroup') {
      select = select.parent;
    }
    const kept =
      select && isElement(select) ? MARKUP.get(select)?.selected : undefined;
    return kept ? kept.includes(el) : attr(el, 'selected') !== undefined;
  }
  if (tag === 'input') {
    const type = inputType(el);
    if (type === 'checkbox' || type === 'radio') {
      const kept = MARKUP.get(el);
      const checked = kept ? kept.attribs.checked : attr(el, 'checked');
      return checked !== undefined;
    }
  }
  if (buttonType(el) !== 'submit') return false;
  const root = rootOf(el);
  const form = formOwner(el, root);
  if (!form) return false;
  const owned = controlIndex(root).owned.get(form);
  return owned?.find((c) => buttonType(c) === 'submit') === el;
}

// --- what a change to a control reaches -------------------------------------------

/** The change a control's state is told as, which is in no attribute it
 *  has: what the cascade reads of it (`PSEUDO_READS`). */
export function controlChange(target: Element): HtmlChange {
  return { type: 'attributes', target, attributeName: '-rx-form' };
}

/** The attributes an answer above reads of the element it is about. */
const CONTROL_ATTRIBUTE =
  /^(?:-rx-form|type|value|required|readonly|disabled|min|max|step|pattern|minlength|maxlength|multiple|placeholder|checked|defaultindeterminate|selected|name|form)$/;

/** The elements a change to what a form owns can hold it through. */
const HOLDS_CONTROLS = new Set(['form', 'fieldset', 'select', 'optgroup']);

/** What holds a control's state besides the control: the elements a selector
 *  answers for from what is in them, and `el` itself but where it is only
 *  what a control was put in or taken out of (`itself`): no selector answers
 *  for a `<div>` from what it holds. */
function holdersOf(el: Element, into: Set<Element>, itself = true): void {
  for (let at: AnyNode | null = el; at && isElement(at); at = at.parent) {
    if ((itself && at === el) || HOLDS_CONTROLS.has(tagOf(at))) into.add(at);
  }
  const owner = formOwner(el);
  if (owner) into.add(owner);
}

/** The elements an answer reads others for: every form, radio and submit
 *  button in a tree, and each fieldset around a radio, which answers for what
 *  its group came to wherever the group changed. Taken whole for a change
 *  that moves a control between forms or groups: which one it left no longer
 *  says. */
function togetherIn(root: AnyNode, into: Set<Element>): void {
  const { owned, forms } = controlIndex(root);
  for (const form of forms) into.add(form);
  for (const controls of owned.values()) {
    for (const el of controls) {
      if (tagOf(el) === 'input' && inputType(el) === 'radio') {
        into.add(el);
        for (let at = el.parent; at && isElement(at); at = at.parent) {
          if (tagOf(at) === 'fieldset') into.add(at);
        }
      } else if (buttonType(el) === 'submit') {
        into.add(el);
      }
    }
  }
}

/** What a fieldset coming to be disabled for what it holds, or ceasing to,
 *  moves: what answers from around it, and the forms that own a control in
 *  it from anywhere, by its `form`, which answer by whether it is barred. */
function fieldsetReached(fieldset: Element, into: Set<Element>): void {
  holdersOf(fieldset, into);
  const held = (control: Element): boolean => {
    for (let at = control.parent; at && isElement(at); at = at.parent) {
      if (at === fieldset) return true;
    }
    return false;
  };
  for (const [form, controls] of controlIndex(rootOf(fieldset)).owned) {
    if (form && controls.some(held)) into.add(form);
  }
}

/** Whether what came or went is, or holds, what a form reads. */
function holdsControl(node: AnyNode): boolean {
  if (!isElement(node)) return false;
  const reads = (el: Element): boolean =>
    SUBMITTABLE.has(tagOf(el)) ||
    HOLDS_CONTROLS.has(tagOf(el)) ||
    tagOf(el) === 'option' ||
    FORM_ASSOCIATED.has(el);
  if (reads(node)) return true;
  for (const el of elementsIn(node, NON_RENDERED)) if (reads(el)) return true;
  return false;
}

/**
 * The disabled fieldset whose first `<legend>` a change may have made another
 * one, which moves `:disabled` for what either holds: a key says only that
 * something went in or out. Told as a change of its `disabled`, which reads
 * inside it (`PSEUDO_INHERITED`), and asked of every change where the sheets
 * read `:disabled`, which the UA sheet does: it is a question about one tag,
 * and `controlsReached` is for what costs more.
 */
export function legendMovedIn(change: HtmlChange): Element | null {
  if (change.type !== 'childList') return null;
  const { target } = change;
  if (!isElement(target) || tagOf(target) !== 'fieldset') return null;
  if (attr(target, 'disabled') === undefined) return null;
  const legend = (node: AnyNode): boolean =>
    isElement(node) && tagOf(node) === 'legend';
  return change.addedNodes.some(legend) || change.removedNodes.some(legend)
    ? target
    : null;
}

/**
 * The elements whose answer to one of the selectors above a change can
 * move and no key says, into `into`: a form's and a fieldset's are read from
 * what is in them, a radio's from its group and a submit button's from the
 * buttons before it, and a key reaches the element it changed alone. Told as
 * a change of `-rx-form`, an attribute nothing has, which they all read.
 */
export function controlsReached(change: HtmlChange, into: Set<Element>): void {
  if (change.type === 'attributes') {
    const el = change.target;
    const name = change.attributeName;
    if (name === 'id') {
      if (tagOf(el) === 'form') togetherIn(rootOf(el), into);
      return;
    }
    if (!CONTROL_ATTRIBUTE.test(name)) return;
    holdersOf(el, into);
    const tag = tagOf(el);
    if (name === 'disabled' && tag === 'fieldset') fieldsetReached(el, into);
    if (
      name === 'type' ||
      name === 'form' ||
      ((name === 'name' || name === 'checked' || name === 'required') &&
        tag === 'input' &&
        inputType(el) === 'radio')
    ) {
      togetherIn(rootOf(el), into);
    }
    return;
  }
  if (change.type === 'characterData') {
    const parent = change.target.parent;
    if (!parent || !isElement(parent)) return;
    const tag = tagOf(parent);
    if (tag === 'textarea' || tag === 'option') holdersOf(parent, into);
    return;
  }
  if (change.type !== 'childList') return;
  const target = change.target;
  // an empty legend put first holds nothing, and disables what the one it
  // took the place of holds
  const legend = legendMovedIn(change);
  if (legend) fieldsetReached(legend, into);
  const held =
    change.addedNodes.some(holdsControl) ||
    change.removedNodes.some(holdsControl);
  if (!held) {
    if (isElement(target) && /^(?:textarea|option)$/.test(tagOf(target))) {
      holdersOf(target, into);
    }
    return;
  }
  if (isElement(target)) holdersOf(target, into, false);
  togetherIn(rootOf(target), into);
  for (const node of change.addedNodes) {
    if (!isElement(node)) continue;
    if (SUBMITTABLE.has(tagOf(node))) into.add(node);
    for (const el of elementsIn(node, NON_RENDERED)) {
      if (SUBMITTABLE.has(tagOf(el))) into.add(el);
    }
  }
}
