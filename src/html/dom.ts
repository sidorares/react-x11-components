// The document half of `<Html>`: bytes in, a DOM out, progressively.
//
// The tree is [domhandler]'s, built by [htmlparser2]'s streaming parser, and
// that is a deliberate reuse rather than a shortcut. Three reasons, in the
// order they mattered:
//
//  1. **It is already installed.** ntk depends on `htmlparser2`, `domhandler`,
//     `domutils` and `css-select` for its own (deprecated) `HtmlView`, and ntk
//     is react-x11's dependency — so an app that has this package has all four
//     already, and declaring them here adds no packages to an install. That is
//     the whole of the install-closure argument this repo usually loses (see
//     AGENTS.md, "a heavy parser is an optionalDependency"), inverted.
//  2. **The parser is streaming by construction.** `parser.write(chunk)`
//     appends to the tree in place, which is the "create DOM progressively"
//     requirement rather than an approximation of it — a growing `source`
//     writes its delta, and the nodes already parsed are the same objects.
//  3. **The DOM is the app's API.** `Element`/`Text` are plain mutable
//     objects, so "manipulate the resulting DOM and the control reflects it"
//     is an ordinary object graph plus an invalidation call, not a bespoke
//     mirror the app has to learn.
//
// What is *not* reused is `HtmlView` itself — it renders a document as one
// opaque yoga tree with no selection, which is the thing being replaced.
//
// [domhandler]: https://github.com/fb55/domhandler
// [htmlparser2]: https://github.com/fb55/htmlparser2
import { findOne } from 'domutils';
import { Parser } from 'htmlparser2';
import { followScriptData } from './script-data.js';
import {
  DomHandler,
  Document as DomDocument,
  Element,
  ProcessingInstruction,
  Text,
} from 'domhandler';
import type { AnyNode, ChildNode, Document, ParentNode } from 'domhandler';
import { asciiLower, sheetConditions } from './css/parse.js';
import type { MediaCondition } from './css/parse.js';
import { isXmlType, readProlog } from './xml-prolog.js';
import { corsKeyed } from './url.js';
import {
  copySelectedness,
  isMultiple,
  selectOf,
  selectedOptions,
} from './form.js';
import {
  anySelectedContent,
  cloneSelectedOptions,
  selectedContentMade,
  selectedContentSelect,
  selectionMoved,
  updateSelectedContents,
} from './selectedcontent.js';
import type { CorsMode } from './url.js';

export { isXmlType };
export type { AnyNode, ChildNode, Document, ParentNode } from 'domhandler';
export { Element, Text, Comment } from 'domhandler';

/** Elements whose content is markup-opaque, so the tokenizer stays in raw
 *  text until the matching close tag. htmlparser2 knows these already; the
 *  set is here because the box builder has to skip the same ones. */
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title']);

/** Never rendered, whatever the stylesheet says: a `<template>`'s
 *  content is inert, so the box builder makes no box in it and the scan
 *  (`HtmlSource.facts`) does not look inside it. The rest of what has no
 *  box of its own — `<head>` and what is in it, `<script>`, `<style>` — is
 *  `display: none` by the UA sheet, and shown where an author's sheet says
 *  otherwise, as a browser shows it: `head, meta { display: block }` makes
 *  a `<meta>`'s `::before` a line of the page. */
export const NON_RENDERED = new Set(['template']);

/**
 * The size of the bitmap a placeholder canvas shows, on the element: a
 * `<canvas>` that handed its control to an `OffscreenCanvas` is the size of
 * that canvas's bitmap, whatever its `width` and `height` attributes come
 * to (HTML 4.12.5, "placeholder canvas element"), which the host sets as
 * the control is handed over and as each frame of a new size comes. A
 * registered symbol, as the realm's host and the box builder are of two
 * copies of this module in a process that runs a page's scripts.
 */
export const PLACEHOLDER_SIZE = Symbol.for(
  '@react-x11/components/html placeholder size',
);

/** What `PLACEHOLDER_SIZE` holds of a canvas, or null for no placeholder. */
export function placeholderSize(
  el: Element,
): { width: number; height: number } | null {
  return (
    (el as { [PLACEHOLDER_SIZE]?: { width: number; height: number } })[
      PLACEHOLDER_SIZE
    ] ?? null
  );
}

/** A WebVTT Node Object of a cue's text, as the realm hands it over: a
 *  text's `t`, or an object's name `n` (`c`, `i`, `b`, `u`, `ruby`, `rt`,
 *  `v`, `lang`), classes `c`, annotation `a` and children `k`. */
export interface CueNode {
  /** Which side of the clock its timestamp is: 1 the past, 2 the future. */
  p?: 1 | 2;
  t?: string;
  n?: string;
  c?: string[];
  a?: string;
  k?: CueNode[];
}

/** A cue a media element shows, with the settings WebVTT 7.2 lays it out
 *  by; `line` and `position` null for `auto`, and `autoLine` the line an
 *  `auto` line is (its track's place among the showing ones, negated). */
export interface ShownCue {
  /** The cue's own number, which it keeps while it is shown. */
  id: number;
  /** Its identifier, where it has one, which `::cue(#id)` matches. */
  ident?: string;
  /** The CSS of its track's STYLE blocks, which style its cues alone. */
  styles?: string[];
  /** The region it is shown in, by a number its region's cues share, with
   *  its width, its lines and its anchors, percentages (WebVTT 7.2). */
  region?: {
    key: number;
    width: number;
    lines: number;
    rx: number;
    ry: number;
    vx: number;
    vy: number;
  };
  nodes: CueNode[];
  vertical: '' | 'rl' | 'lr';
  snap: boolean;
  line: number | null;
  lineAlign: 'start' | 'center' | 'end';
  position: number | null;
  positionAlign: 'line-left' | 'center' | 'line-right' | 'auto';
  size: number;
  align: 'start' | 'center' | 'end' | 'left' | 'right';
  autoLine: number;
}

/** The cues a media element shows, on the element, which the realm's host
 *  sets as they change and the box builder reads (WebVTT 7.1). A
 *  registered symbol, for the reason `PLACEHOLDER_SIZE` gives. */
export const MEDIA_CUES = Symbol.for('@react-x11/components/html media cues');

/** What `MEDIA_CUES` holds of a media element: none, mostly. */
export function mediaCues(el: Element): readonly ShownCue[] | null {
  return (el as { [MEDIA_CUES]?: ShownCue[] })[MEDIA_CUES] ?? null;
}

/** Whether a `<canvas>` lays its children out for a script to draw into it
 *  (HTML in canvas): `content="drawable"`, where the default, `fallback`,
 *  shows none of them. */
export function isDrawableCanvas(el: Element): boolean {
  return (
    el.name === 'canvas' &&
    el.attribs.content !== undefined &&
    el.attribs.content.toLowerCase() === 'drawable' &&
    !isForeign(el)
  );
}

/** The canvas an element is content of, where that lays its content out:
 *  the nearest `<canvas>` above it in the flat tree, or null. */
export function drawableCanvasOf(el: Element): Element | null {
  for (let at = flatParentOf(el); at; at = flatParentOf(at)) {
    if (at.name === 'canvas') return isDrawableCanvas(at) ? at : null;
  }
  return null;
}

/** Whether a script may draw an element into the canvas it is in: it has a
 *  `drawable` attribute, and is content of a drawable canvas. */
export function isDrawable(el: Element): boolean {
  return el.attribs.drawable !== undefined && drawableCanvasOf(el) !== null;
}

/** The same, where the host runs the document's scripts: a `<noscript>`'s
 *  content is then no part of what is rendered either (HTML 4.12.2), so
 *  the scan asks for none of its images or sheets and hands over none of
 *  its scripts (`HtmlSource.scripting`). */
const NON_RENDERED_SCRIPTING = new Set(['template', 'noscript']);

/** The MIME types a classic script is (HTML 4.12.1.1, "JavaScript MIME
 *  type essence match"), and no type at all. */
const CLASSIC_TYPES = new Set([
  'text/javascript',
  'application/javascript',
  'application/ecmascript',
  'application/x-ecmascript',
  'application/x-javascript',
  'text/ecmascript',
  'text/javascript1.0',
  'text/javascript1.1',
  'text/javascript1.2',
  'text/javascript1.3',
  'text/javascript1.4',
  'text/javascript1.5',
  'text/jscript',
  'text/livescript',
  'text/x-ecmascript',
  'text/x-javascript',
]);

/** Whether a script block's type string (`scriptTypeOf`) is a classic
 *  script's: one of the types, in any case, and nothing else, parameters
 *  included (HTML 4.12.1.1, "JavaScript MIME type essence match"). */
export function isClassicScriptType(type: string): boolean {
  return CLASSIC_TYPES.has(type.toLowerCase());
}

/**
 * A `<script>`'s type string, lower-cased (HTML 4.12.1.1, "prepare the
 * script element", step 8): `text/javascript` where its `type` is empty or
 * it has neither a `type` nor a `language`, or a `language` that is empty;
 * else its `type` with ASCII white space taken off either end — but for
 * `module`, which is one only as written — or `text/`
 * and its `language` as written. An SVG script reads no `language`, as no
 * browser has one read there.
 */
export function scriptTypeOf(el: Element): string {
  const { type, language } = el.attribs;
  if (type !== undefined) {
    if (type === '') return 'text/javascript';
    const trimmed = type
      .replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '')
      .toLowerCase();
    // `module` and `importmap` as they are written and with nothing around
    // them, as every browser has it and WPT holds them to: ` module` is no
    // type at all (whatwg/html#13012)
    return (trimmed === 'module' || trimmed === 'importmap') &&
      type.length !== trimmed.length
      ? type.toLowerCase()
      : trimmed;
  }
  if (!language || namespaceOf(el) === SVG_NS) return 'text/javascript';
  return `text/${language}`.toLowerCase();
}

/**
 * Whether the parser waits at a `<script>` it has just closed until the
 * script has run (HTML 13.2.6.4.8, "an end tag whose tag name is
 * script"): a classic script, inline or with a `src` that is neither
 * `async` nor `defer` — a parser-blocking script — that a browser with
 * modules runs, so with no `nomodule`, and that is the document's to run,
 * in no `<template>` and, where scripts run, in no `<noscript>`, which
 * the scan hands no script in either (`HtmlSource.facts`). A module, an
 * import map, a deferred or an `async` script is no reason to wait.
 */
export function blocksParser(el: Element, scripting: boolean): boolean {
  if (tagOf(el) !== 'script' || !isStyleOrScript(el)) return false;
  const { attribs } = el;
  if (!isClassicScriptType(scriptTypeOf(el))) return false;
  if (attribs.nomodule !== undefined) return false;
  // a drawing's script has no `async` or `defer`, and its source is its
  // `href` (`scriptUrlOf`): the parser waits at it either way (HTML
  // 13.2.6.5, "process the SVG script element")
  if (
    namespaceOf(el) !== SVG_NS &&
    attribs.src !== undefined &&
    (attribs.async !== undefined || attribs.defer !== undefined)
  ) {
    return false;
  }
  for (let at: AnyNode | null = el.parent; at;) {
    if (at instanceof ShadowRoot) {
      at = at.host;
      continue;
    }
    if (at instanceof Element) {
      const tag = tagOf(at);
      if (tag === 'template' || (scripting && tag === 'noscript')) return false;
    }
    at = at.parent;
  }
  return true;
}

/** Where a `<script>` says its source is: a drawing's in `href` or
 *  `xlink:href` (SVG 2, 15.3), which an XML parser says it is (HTML's says
 *  nothing of a `<script>` in a drawing). */
export function scriptUrlOf(el: Element): string | null {
  const { attribs } = el;
  if (namespaceOf(el) === SVG_NS) {
    return attribs.href ?? attribs['xlink:href'] ?? null;
  }
  return attribs.src ?? null;
}

/** The `<link>`s and `<style>`s a document's parser made, which alone are
 *  style sheets that hold a script back (HTML 4.2.4, "a style sheet that is
 *  blocking scripts", whose element was "created by that Document's
 *  parser") — one written by a parser-blocking script's `document.write`
 *  among them, and none a script put in with the DOM. */
const PARSER_SHEETS = new WeakSet<Element>();

/** The `<script>`s a document's parser made, by that document: its parser
 *  document (HTML 4.12.1), which a script that bails before it starts has
 *  no longer (`leftByParser`). */
const PARSER_SCRIPTS = new WeakMap<Element, Document>();

/**
 * A `<script>`'s `[[ScriptText]]` (Trusted Types, 4.9.1): the text it held
 * as its parser closed it, or as a Trusted Types sink set it, and the empty
 * string for one that neither did. A script whose child text content is
 * something else has had its text changed by a way that takes no Trusted
 * Type, and is held to the default policy as it is prepared.
 */
const SCRIPT_TEXTS = new WeakMap<Element, string>();
/** A script's child text content: its text children's, and not what an
 *  element in it holds (HTML 4.12.1). */
export function childTextOf(el: Element): string {
  let text = '';
  for (const kid of el.children) if (kid instanceof Text) text += kid.data;
  return text;
}
/** A script's `[[ScriptText]]` (`SCRIPT_TEXTS`). */
export function scriptTextOf(el: Element): string {
  return SCRIPT_TEXTS.get(el) ?? '';
}
/** Sets a script's `[[ScriptText]]` (`SCRIPT_TEXTS`). */
export function setScriptText(el: Element, text: string): void {
  if (text) SCRIPT_TEXTS.set(el, text);
  else SCRIPT_TEXTS.delete(el);
}

/**
 * The `<script>`s HTML's parser popped with no end tag of their own: one
 * the input ended in (13.2.6.4.8, "text" mode's end of file), and in a
 * drawing one that a breakout or the end tag of what holds it closed,
 * since an SVG script is processed at its own end tag alone (13.2.6.5).
 * And one it ended in another document, in an element a script had moved
 * there (4.12.1.1, "prepare the script element", where the parser document is
 * not the preparation-time one). Each is already started, and never runs.
 */
const UNENDED_SCRIPTS = new WeakSet<Element>();
/** The document a node is in, through the hosts of its shadow trees. */
export function documentAround(node: AnyNode): Document | null {
  let at: AnyNode | null = node;
  while (at) {
    // a shadow root is a `Document` too
    if (at instanceof ShadowRoot) at = at.host;
    else if (at instanceof DomDocument) return at;
    else at = at.parent;
  }
  return null;
}
/** Whether the parser left a script that never runs (`UNENDED_SCRIPTS`). */
export function unendedScript(el: Element): boolean {
  return UNENDED_SCRIPTS.has(el);
}

/** Whether a classic script's `for` and `event` say it is for something
 *  other than the window's `load`, which it then is not run for (HTML
 *  4.12.1.1, "prepare the script element", step 14): both attributes, and
 *  not `window` and `onload` or `onload()`, trimmed of ASCII white space and
 *  in any ASCII case. */
export function scriptForOther(el: Element): boolean {
  const { for: target, event } = el.attribs;
  if (target === undefined || event === undefined) return false;
  const trim = (s: string): string =>
    s
      .replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '')
      .replace(/[A-Z]+/g, (c) => c.toLowerCase());
  if (trim(target) !== 'window') return true;
  const name = trim(event);
  return name !== 'onload' && name !== 'onload()';
}

/** The documents a parser put in quirks mode (HTML 13.2.6.4.1), which a
 *  page reads as `compatMode` and `scrollingElement`. A document no parser
 *  made, a fragment among them, is in no-quirks mode. */
const QUIRKS_DOCUMENTS = new WeakSet<Document>();

/** The parse of each document handed to its view before it was read
 *  (`parseInto`), which every view that comes to draw it goes on with. */
const PARSES = new WeakMap<Document, HtmlSource>();

/**
 * Have a document that holds nothing parsed from `markup` as the view that
 * first draws it takes it, the parse waiting at each script that blocks the
 * parser as a page's does: a frame's whose scripts run in a realm of its
 * own. Kept by the document, since the view of a frame shown again after a
 * `display: none` is another.
 */
export function parseInto(
  document: Document,
  markup: string,
  srcdoc: boolean,
  /** Whether more of it is on its way (`HtmlSource.more`). */
  partial = false,
): void {
  const source = new HtmlSource();
  source.readInto(document, markup, srcdoc, partial);
  PARSES.set(document, source);
}

/** A document's own parse (`parseInto`), or null for one parsed elsewhere. */
export function parseOf(document: Document): HtmlSource | null {
  return PARSES.get(document) ?? null;
}

/** Whether a parser put a document in quirks mode. */
export function isQuirksDocument(doc: Document): boolean {
  return QUIRKS_DOCUMENTS.has(doc);
}

/** The documents the parser put in limited-quirks mode (HTML 13.2.6.4.1):
 *  a transitional or frameset doctype, whose line height calculation quirk
 *  is quirks mode's (Quirks Mode Standard 3.3) and whose `compatMode` is
 *  no-quirks mode's. */
const LIMITED_QUIRKS_DOCUMENTS = new WeakSet<Document>();

/** Whether a document is in limited-quirks mode. */
export function isLimitedQuirksDocument(doc: Document): boolean {
  return LIMITED_QUIRKS_DOCUMENTS.has(doc);
}

/** A document's mode set where nothing parsed it: an initial `about:blank`
 *  is in quirks mode, and one `document.open()` empties in no-quirks mode
 *  (HTML 7.3.1.2, 8.4.2). */
export function setQuirksDocument(doc: Document, quirks: boolean): void {
  if (quirks) QUIRKS_DOCUMENTS.add(doc);
  else QUIRKS_DOCUMENTS.delete(doc);
  LIMITED_QUIRKS_DOCUMENTS.delete(doc);
}

/** A document made of what a parser read into another takes its mode. */
export function keepQuirks(from: Document, to: Document): void {
  if (QUIRKS_DOCUMENTS.has(from)) QUIRKS_DOCUMENTS.add(to);
  if (LIMITED_QUIRKS_DOCUMENTS.has(from)) LIMITED_QUIRKS_DOCUMENTS.add(to);
}

/** The document whose parser made a script, while it is that parser's. */
export function parserDocumentOf(el: Element): Document | null {
  return PARSER_SCRIPTS.get(el) ?? null;
}

/** A script that is its parser's no longer. */
export function leftByParser(el: Element): void {
  PARSER_SCRIPTS.delete(el);
}

/** Where in what its parser read an element was, as a line and a column
 *  from 1 each: its start tag's `<`, and its content, just after the start
 *  tag's `>`. Kept for a `<script>`, a `<style>` and an element with a
 *  `style` attribute, which a script's errors and a Content Security Policy's
 *  violations name a place in the document by (HTML, "the script's source
 *  text" starts there; CSP 3, 5.3, the violation's line and column). Not for
 *  an `on…` attribute: one the markup set is refused with no script running,
 *  and its violation names no place, line 0, as browsers report it
 *  (`targeting-for-inline-handler-in-markup`). */
export interface SourcePosition {
  line: number;
  column: number;
  contentLine: number;
  contentColumn: number;
}
const SOURCE_AT = new WeakMap<Element, SourcePosition>();

/** Where a parser read an element, or null where none did or it is none
 *  whose place is kept (`SourcePosition`). */
export function sourcePositionOf(el: Element): SourcePosition | null {
  return SOURCE_AT.get(el) ?? null;
}

/** Whether an element's place in the source is one to keep. */
function positioned(name: string, attribs: Record<string, string>): boolean {
  if (name === 'script' || name === 'style') return true;
  return 'style' in attribs;
}

/** The elements whose start tag named an attribute twice, which the
 *  tokenizer reports as a parse error and keeps the first of: such a
 *  script or style is not nonceable (HTML 2.6.3, "is element nonceable"),
 *  since what came after the first may be what an attacker put there. */
const DUPLICATED = new WeakSet<Element>();

/** Whether an element's start tag named an attribute twice. */
export function namedAttributeTwice(el: Element): boolean {
  return DUPLICATED.has(el);
}

/** Whether a document's parser made a `<link>`, a `<style>` or a `<meta>`. */
export function madeByParser(el: Element): boolean {
  return PARSER_SHEETS.has(el);
}

/** What the HTML parser puts in `<head>`. Where the markup has no `<head>`
 *  around it, at the top of the document, it is still the head's, which a
 *  browser implies and the UA sheet hides: `* { display: block }` shows no
 *  `<title>` or `<style>` there (`inImpliedHead`). */
const HEAD_CONTENT = new Set([
  'title',
  'meta',
  'link',
  'style',
  'script',
  'base',
  'basefont',
  'bgsound',
  'noframes',
  'noscript',
  'template',
]);

/** What a `<noscript>` in the head keeps of what it holds. With scripting
 *  off HTML's parser takes anything else out of it and into the body
 *  (13.2.6.4.5, "in head noscript"). */
const HEAD_NOSCRIPT = new Set([
  'basefont',
  'bgsound',
  'link',
  'meta',
  'noframes',
  'style',
]);

/** Whether an element is head content with no `<head>` around it: at the
 *  top of the document or right under `<html>`, or in a `<noscript>` there
 *  that keeps it. A `<noscript>` is not, since nothing here runs a script:
 *  the rest of what it holds is what the parser would have put in the
 *  body, and is drawn. */
export function inImpliedHead(el: Element, tag: string): boolean {
  if (!HEAD_CONTENT.has(tag) || tag === 'noscript') return false;
  if (atDocumentTop(el)) return true;
  const parent = el.parent as Element;
  return (
    HEAD_NOSCRIPT.has(tag) &&
    tagOf(parent) === 'noscript' &&
    atDocumentTop(parent)
  );
}

/** Whether an element is at the top of the document or right under
 *  `<html>`: where the head a browser implies would be. Not at the top of
 *  a shadow tree, which has no head. */
function atDocumentTop(el: Element): boolean {
  const parent = el.parent;
  if (parent instanceof ShadowRoot) return false;
  return !parent || !isElement(parent) || tagOf(parent) === 'html';
}

/** An element's tag name, lowercased — htmlparser2 already lowercases in
 *  HTML mode, so this is the assertion rather than the work. An SVG root
 *  under a prefix (`isSvgRoot`) is `svg`, which is what a type selector and
 *  everything else here that asks for the tag sees. */
export function tagOf(node: AnyNode): string {
  if (node.type !== 'tag' && node.type !== 'script' && node.type !== 'style') {
    return '';
  }
  const { namespace } = node as Element;
  if (namespace !== undefined) return namedTag(node as Element, namespace);
  const name = (node as Element).name.toLowerCase();
  return name.endsWith(':svg') && isSvgRoot(node as Element) ? 'svg' : name;
}

/**
 * The tag of an element that says what namespace it is in: its local name,
 * whatever prefix it is under, in the three languages this draws, and none
 * in any other, whose `<div>` is no `<div>` and whose `<svg>` draws nothing
 * (DOM 4.9). An XML document's HTML keeps its case, so its `<DIV>` is no
 * `<div>` either; a drawing's and a formula's are lower-cased as the HTML
 * parser's are, which is the name the code here asks for.
 */
function namedTag(el: Element, namespace: string): string {
  const name = el.name;
  const local = name.slice(name.indexOf(':') + 1);
  if (namespace === HTML_NAMESPACE) return local;
  if (namespace === SVG_NS || namespace === MATHML_NS) {
    return local.toLowerCase();
  }
  return '';
}

/** An element's local name, as a type selector in an XML document reads it:
 *  a name in XML has its case and a prefix is no part of it. */
export function localNameOf(el: Element): string {
  const { name } = el;
  return name.slice(name.indexOf(':') + 1);
}

/** An element's name as a type selector in an HTML document reads it, which
 *  has lost its case: an element that says its namespace has a prefix that is
 *  no part of it, and the parser keeps SVG's capitals, all in names of six
 *  letters or more. */
export function typeNameOf(el: Element): string {
  const name = el.namespace === undefined ? el.name : localNameOf(el);
  return name.length < 6 || !/[A-Z]/.test(name) ? name : name.toLowerCase();
}

/** The attribute names HTML's parser adjusts on SVG and MathML elements
 *  (13.2.6.1), by the lower-case name its tokenizer reads. */
export const ADJUSTED_FOREIGN_ATTRIBUTES = new Map(
  'attributeName attributeType baseFrequency baseProfile calcMode clipPathUnits diffuseConstant edgeMode filterUnits glyphRef gradientTransform gradientUnits kernelMatrix kernelUnitLength keyPoints keySplines keyTimes lengthAdjust limitingConeAngle markerHeight markerUnits markerWidth maskContentUnits maskUnits numOctaves pathLength patternContentUnits patternTransform patternUnits pointsAtX pointsAtY pointsAtZ preserveAlpha preserveAspectRatio primitiveUnits refX refY repeatCount repeatDur requiredExtensions requiredFeatures specularConstant specularExponent spreadMethod startOffset stdDeviation stitchTiles surfaceScale systemLanguage tableValues targetX targetY textLength viewBox viewTarget xChannelSelector yChannelSelector zoomAndPan definitionURL'
    .split(' ')
    .map((name) => [name.toLowerCase(), name]),
);

/** The attributes of a tag HTML's parser read in SVG or MathML, by the
 *  names the language gives them (13.2.6.1, "adjust SVG attributes" and
 *  "adjust MathML attributes"): `viewBox`, which a tag's reads as `viewbox`.
 *  The same object where none is one of those. */
function adjustAttributes(
  attribs: Record<string, string>,
  mathml: boolean,
): Record<string, string> {
  const adjusted = (name: string): string | undefined => {
    const to = ADJUSTED_FOREIGN_ATTRIBUTES.get(name);
    return (to === 'definitionURL') === mathml ? to : undefined;
  };
  let any = false;
  for (const name in attribs) {
    if (adjusted(name)) {
      any = true;
      break;
    }
  }
  if (!any) return attribs;
  const out: Record<string, string> = {};
  for (const name in attribs) out[adjusted(name) ?? name] = attribs[name];
  return out;
}

export const SVG_NS = 'http://www.w3.org/2000/svg';
export const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
export const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';

/**
 * Whether an element is the root of an SVG drawing. The HTML parser names
 * an inline `<svg>` plainly; XHTML may bind a prefix to the SVG namespace
 * (`<svg:svg xmlns:svg="http://www.w3.org/2000/svg">`), which is the same
 * element to an XML parser, and is honoured where the prefix is declared.
 * Only SVG's: a Word document's `<o:p>` under `xmlns:o` is not a paragraph,
 * to this any more than to a browser reading it as HTML.
 */
export function isSvgRoot(el: Element): boolean {
  if (el.namespace !== undefined) return tagOf(el) === 'svg';
  const name = el.name.toLowerCase();
  if (name === 'svg') return true;
  if (!name.endsWith(':svg')) return false;
  const declaration = `xmlns:${name.slice(0, -4)}`;
  for (let node: Element | null = el; node;) {
    const bound = node.attribs[declaration];
    if (bound !== undefined) return bound === SVG_NS;
    const parent: ParentNode | null = node.parent;
    node = parent && parent.type === 'tag' ? (parent as Element) : null;
  }
  return false;
}

/**
 * Whether an element says it is no HTML element, which only an element whose
 * name means something in HTML has to. A `<path>` is told by its name and says
 * nothing; what `MARKED` names, that HTML's parser made in a drawing or a
 * `<math>`, says so (`namespaceIn`), as whatever a script makes with
 * `createElementNS` does. It stays with the element wherever it is put and in
 * every copy, so this is no question of where an element stands: a `<link>` a
 * script puts in a drawing is a sheet, and one the parser made there, moved to
 * the `<head>`, is not.
 */
/** When each frame, `<object>` and `<embed>` was last put in a tree, by the
 *  parser or by a script: a window's child navigables go in that order, as
 *  every browser has them, and not in tree order (WPT's
 *  indexed-browsing-contexts-01). */
const FRAME_ORDER = new WeakMap<Element, number>();
let framesPut = 0;
const FRAME_TAGS = new Set(['iframe', 'frame', 'object', 'embed']);
/** A frame put in a tree now. */
export function frameInserted(el: Element): void {
  if (FRAME_TAGS.has(el.name)) FRAME_ORDER.set(el, ++framesPut);
}
/** When a frame was last put in a tree, or 0 where it has not been. */
export function frameOrderOf(el: Element): number {
  return FRAME_ORDER.get(el) ?? 0;
}

export function isForeign(el: Element): boolean {
  const { namespace } = el;
  return namespace !== undefined && namespace !== HTML_NAMESPACE;
}

/**
 * Whether a `<style>` or a `<script>` is one. SVG has both, so one the parser
 * made in a drawing says nothing and is one wherever it goes, and one in
 * MathML or anywhere else is only a name, in all three engines.
 */
export function isStyleOrScript(el: Element): boolean {
  return !isForeign(el) || el.namespace === SVG_NS;
}

/** What HTML's parser reads as HTML in SVG and in MathML, each in its own
 *  language, and an `<annotation-xml>` only where it says it holds HTML
 *  (13.2.6.5): htmlparser2 has one list for both, and any `annotation-xml`. */
const SVG_POINTS = new Set(['foreignobject', 'desc', 'title']);
const MATHML_POINTS = new Set(['mi', 'mo', 'mn', 'ms', 'mtext']);
const HTML_ENCODINGS = new Set(['text/html', 'application/xhtml+xml']);

/**
 * The namespace HTML's parser makes an element in that goes in `parent`, or
 * undefined for HTML's (13.2.6.5): that of the nearest `<svg>`, `<math>` or
 * element that says, unless an integration point of its language stands
 * between. A walk up, which a name `MARKED` holds or an `innerHTML` pays for
 * as it is parsed, and a scan of the document never does.
 */
export function namespaceIn(parent: AnyNode | null): string | undefined {
  let svgPoint = false;
  let mathPoint = false;
  for (let at = parent; at; at = at.parent) {
    if (!isElement(at)) continue;
    let name = at.name.toLowerCase();
    // by its local name: `createElementNS(MATHML_NS, 'math:mi')` is an `mi`
    if (at.namespace !== undefined) name = name.slice(name.indexOf(':') + 1);
    svgPoint ||= SVG_POINTS.has(name);
    mathPoint ||=
      MATHML_POINTS.has(name) ||
      (name === 'annotation-xml' &&
        HTML_ENCODINGS.has((at.attribs.encoding ?? '').toLowerCase()));
    const namespace =
      at.namespace ??
      (name === 'svg' || name === 'math' ? rootNamespace(at, name) : undefined);
    if (namespace === SVG_NS) return svgPoint ? undefined : namespace;
    if (namespace === MATHML_NS) return mathPoint ? undefined : namespace;
    // an element of any other namespace, or of none, holds what HTML's
    // parser makes as HTML's: only an element the XML parser made, which
    // says its namespace itself, is in its parent's (WPT's
    // setHTMLUnsafe-xml: a `<p>` parsed into an XML document's `<root>`)
    if (namespace !== undefined) return undefined;
    // what broke out of a fragment's context still stands in it
    if (BREAKS_OUT.has(name)) return undefined;
  }
  return undefined;
}

/** Whether an element is straight in a MathML text integration point, the
 *  context a fragment is read in among them (`root`, the fragment's). */
function inMathMLPoint(el: Element, root: ParentNode): boolean {
  const parent = el.parent === root ? (root.parent ?? null) : el.parent;
  if (!parent || !isElement(parent)) return false;
  const name = parent.name.toLowerCase();
  if (!MATHML_POINTS.has(name.slice(name.indexOf(':') + 1))) return false;
  return (parent.namespace ?? namespaceIn(parent.parent)) === MATHML_NS;
}

/** What a page's `createElement` made, and each copy of it: HTML's, wherever
 *  it goes, where nothing around it says so (`namespaceOf`). */
export const MADE_AS_HTML = new WeakSet<Element>();

/** A custom element's default ARIA semantics, what its `ElementInternals`
 *  were given (HTML 4.13.7.6), by the attribute each stands for — `role`,
 *  `aria-label` — which an attribute of the element's own goes over. */
export const ARIA_DEFAULTS = new WeakMap<Element, Map<string, string>>();

/** The elements a page's script set as an element's ARIA references
 *  (`ariaLabelledByElements` and its kin, HTML 2.6.1, "reflecting content
 *  attributes in IDL attributes"), by the attribute each stands for, whose
 *  own value is then `''` and names no id. */
export const ARIA_ELEMENTS = new WeakMap<Element, Map<string, Element[]>>();

/** The elements a custom element's `ElementInternals` were given as its
 *  ARIA references (HTML 4.13.7.6), by the attribute each stands for: its
 *  default semantics, which an attribute of the element's own, or the
 *  elements set on it (`ARIA_ELEMENTS`), go over. */
export const ARIA_DEFAULT_ELEMENTS = new WeakMap<
  Element,
  Map<string, Element[]>
>();

/** The custom elements whose definitions disable shadow
 *  (`disabledFeatures`), which take no declarative shadow root the parser
 *  meets once they are custom (HTML 13.2.6.4.4, "attach a shadow root"). */
export const SHADOW_DISABLED = new WeakSet<Element>();

/** Whether the parser has made a `<math>` in this process: until it has, no
 *  element the parser made is MathML's (`isMathMLElement`), and nothing
 *  walks up the tree to say so. */
let mathSeen = false;
/** What `isMathMLElement` worked out, for the tree as it was then. */
let mathMemo = new WeakMap<Element, boolean>();
let mathMemoAt = -1;

/**
 * Whether an element is MathML's (DOM 4.9, HTML 13.2.6.5): what it says, or,
 * for one the parser made, where it stands — under a `<math>`, with no
 * MathML text point (`<mi>`, `<mo>`, `<mn>`, `<ms>`, `<mtext>`) or HTML
 * `<annotation-xml>` between. Kept by element until the tree changes, and
 * worked out from the parent's answer, so a document with a formula in it
 * walks each element once a change and not once a rule: the MathML user
 * agent sheet asks it of every element (`:-rx-mathml`).
 */
export function isMathMLElement(el: Element): boolean {
  const said = el.namespace;
  if (said !== undefined) return said === MATHML_NS;
  if (!mathSeen) return false;
  if (mathMemoAt !== generation) {
    mathMemo = new WeakMap();
    mathMemoAt = generation;
  }
  const known = mathMemo.get(el);
  if (known !== undefined) return known;
  // the ancestors not worked out yet, nearest first, then each from its
  // parent's answer down
  const chain: Element[] = [];
  for (let at: Element | null = el; at;) {
    if (mathMemo.has(at)) break;
    chain.push(at);
    const parent: AnyNode | null = at.parent;
    at = parent && isElement(parent) ? parent : null;
  }
  let answer = false;
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const at = chain[i];
    answer = mathmlHere(at);
    mathMemo.set(at, answer);
  }
  return answer;
}

/** `isMathMLElement` for an element whose parent is worked out already. */
function mathmlHere(el: Element): boolean {
  const said = el.namespace;
  if (said !== undefined) return said === MATHML_NS;
  if (MADE_AS_HTML.has(el)) return false;
  const name = el.name.toLowerCase();
  const parent: AnyNode | null = el.parent;
  const up = parent && isElement(parent) ? parent : null;
  if (name === 'math' || name === 'svg') {
    // a `<math>` starts MathML outside SVG, and an `<svg>` in MathML is
    // MathML's but where an `<annotation-xml>` holds it (`rootNamespace`)
    if (!up) return name === 'math';
    if (name === 'svg') {
      return (
        mathMemo.get(up) === true &&
        !mathTextPoint(up) &&
        up.name.toLowerCase() !== 'annotation-xml'
      );
    }
    return namespaceIn(up) === undefined || namespaceIn(up) === MATHML_NS;
  }
  if (!up || mathMemo.get(up) !== true) return false;
  return !mathTextPoint(up);
}

/** A MathML element whose content is HTML's (13.2.6.5). */
function mathTextPoint(el: Element): boolean {
  const name = el.name.toLowerCase();
  return (
    MATHML_POINTS.has(name) ||
    (name === 'annotation-xml' &&
      HTML_ENCODINGS.has((el.attribs.encoding ?? '').toLowerCase()))
  );
}

/**
 * An element's namespace (DOM 4.9): what it says, or where it stands, as the
 * HTML parser keeps none for all but what `MARKED` names. '' for none, which
 * only an element that says so is in.
 */
export function namespaceOf(el: Element): string {
  if (el.namespace !== undefined) return el.namespace;
  if (MADE_AS_HTML.has(el)) return HTML_NAMESPACE;
  const name = el.name.toLowerCase();
  if (name === 'svg' || name === 'math') return rootNamespace(el, name);
  return namespaceIn(el.parent) ?? HTML_NAMESPACE;
}

/** The namespace a prefix reaches at a node, by the declarations around it;
 *  null for none. */
export function namespaceFor(el: AnyNode, prefix: string): string | null {
  if (prefix === 'xml') return XML_NS;
  if (prefix === 'xmlns') return XMLNS_NS;
  for (let at: AnyNode | null = el; at; at = at.parent) {
    if (!isElement(at)) continue;
    const value = at.attribs[prefix ? `xmlns:${prefix}` : 'xmlns'];
    if (value !== undefined) return value;
    if (prefix && at.name.startsWith(`${prefix}:`)) {
      return at.namespace ?? null;
    }
  }
  return null;
}

/** The prefixes of the attributes HTML's parser adjusts on what is not HTML. */
const ADJUSTED_PREFIXES = new Map([
  ['xlink', XLINK_NS],
  ['xml', XML_NS],
  ['xmlns', XMLNS_NS],
]);

/** The namespaces `setAttributeNS` gave attributes, by the name each is kept
 *  under: no prefix around such an attribute need say. */
export const ATTRIBUTE_SPACES = new WeakMap<Element, Map<string, string>>();

/**
 * The local name and the namespace of the attribute an element keeps under
 * `key`, as a selector reads them (Selectors 4, 6.1): the tree keeps a name
 * as it was written. HTML's parser reads a colon as any character of a name on
 * an HTML element, and on another as a prefix only in the names it adjusts
 * (13.2.6.5), which no declaration need bind; anywhere else a prefix means
 * what is declared around the attribute.
 */
export function attributeName(
  el: Element,
  key: string,
): { local: string; namespace: string } {
  const colon = key.indexOf(':');
  const local = key.slice(colon + 1);
  const said = ATTRIBUTE_SPACES.get(el)?.get(key);
  if (said !== undefined) return { local, namespace: said };
  if (colon < 0) return { local, namespace: '' };
  if (el.namespace === undefined && namespaceOf(el) === HTML_NAMESPACE) {
    return { local: key, namespace: '' };
  }
  const prefix = key.slice(0, colon);
  const namespace =
    (el.namespace === undefined ? null : namespaceFor(el, prefix)) ??
    ADJUSTED_PREFIXES.get(prefix);
  return namespace === undefined
    ? { local: key, namespace: '' }
    : { local, namespace };
}

/** The attributes HTML's parser puts in a namespace on an element of
 *  SVG's or MathML's (13.2.6.1, "adjust foreign attributes"). */
const FOREIGN_ATTRIBUTES = new Map([
  ['xlink:actuate', XLINK_NS],
  ['xlink:arcrole', XLINK_NS],
  ['xlink:href', XLINK_NS],
  ['xlink:role', XLINK_NS],
  ['xlink:show', XLINK_NS],
  ['xlink:title', XLINK_NS],
  ['xlink:type', XLINK_NS],
  ['xml:lang', XML_NS],
  ['xml:space', XML_NS],
  ['xmlns', XMLNS_NS],
  ['xmlns:xlink', XMLNS_NS],
]);

/**
 * The namespace of the attribute an element keeps under `key`, as its `Attr`
 * answers it (DOM 4.9): what `setAttributeNS` said, the parser's for the
 * names it adjusts on an element it made in SVG or MathML, and for one a
 * script made, what the prefix reaches. Null for none.
 */
export function attributeNamespaceOf(el: Element, key: string): string | null {
  const said = ATTRIBUTE_SPACES.get(el)?.get(key);
  if (said !== undefined) return said || null;
  if (el.namespace === undefined) {
    const adjusted = FOREIGN_ATTRIBUTES.get(key);
    return adjusted && namespaceOf(el) !== HTML_NAMESPACE ? adjusted : null;
  }
  const colon = key.indexOf(':');
  if (colon < 0) return key === 'xmlns' ? XMLNS_NS : null;
  const prefix = key.slice(0, colon);
  // a prefix bound to nothing, as an element's own in no namespace is, puts
  // it in none
  return (
    (namespaceFor(el, prefix) ??
      (prefix === 'xml' || prefix === 'xmlns'
        ? ADJUSTED_PREFIXES.get(prefix)!
        : null)) ||
    null
  );
}

/**
 * An attribute an element has that `attribs` cannot hold beside the others
 * (DOM 4.9 keeps an ordered list, where two attributes may share a qualified
 * name in two namespaces): one in a namespace but XLink's, XML's and
 * XMLNS's with no prefix — `setAttributeNS(ns, 'slot')` — and any second of
 * a qualified name `attribs` holds. Only the DOM's attribute API, its
 * serialization and a clone read these: HTML's attributes are in no
 * namespace, and every reader of `attribs` reads them as HTML's, so a
 * namespaced `style`, `id` or `slot` does nothing there. `after` is the
 * `attribs` key it was set after, which places it in the list.
 */
export interface ExtraAttribute {
  name: string;
  ns: string;
  value: string;
  after: string | null;
}
export const EXTRA_ATTRIBUTES = new WeakMap<Element, ExtraAttribute[]>();
/** Whether the process has made one, which a clone asks before it walks a
 *  tree for them (`copyExtraAttributes`). */
export const EXTRAS_MADE = { any: false };

/** Whether an attribute set in `ns` under the qualified name `name` is one
 *  `attribs` keeps, or one `EXTRA_ATTRIBUTES` does. */
export function attributeIsExtra(
  el: Element,
  ns: string | null,
  name: string,
): boolean {
  if (name in el.attribs) return attributeNamespaceOf(el, name) !== ns;
  return (
    ns !== null &&
    ns !== XLINK_NS &&
    ns !== XML_NS &&
    ns !== XMLNS_NS &&
    !name.includes(':')
  );
}

/** A copy's attributes `attribs` could not hold, its original's (DOM 4.4,
 *  "clone a node": the attributes copied), and its descendants' where the
 *  copy is deep: the two trees are alike, element for element. */
export function copyExtraAttributes(
  from: AnyNode,
  to: AnyNode,
  deep: boolean,
): void {
  if (!EXTRAS_MADE.any) return;
  const stack: [AnyNode, AnyNode][] = [[from, to]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const extras = a instanceof Element ? EXTRA_ATTRIBUTES.get(a) : undefined;
    if (extras?.length && b instanceof Element) {
      EXTRA_ATTRIBUTES.set(
        b,
        extras.map((x) => ({ ...x })),
      );
    }
    if (!deep) continue;
    const kidsA = (a as { children?: AnyNode[] }).children ?? [];
    const kidsB = (b as { children?: AnyNode[] }).children ?? [];
    for (let i = 0; i < kidsA.length && i < kidsB.length; i += 1) {
      stack.push([kidsA[i], kidsB[i]]);
    }
  }
}

/** An element's attributes in DOM order: each its qualified name, its
 *  namespace, its value, and whether `EXTRA_ATTRIBUTES` holds it. */
export function attributeEntries(
  el: Element,
): [string, string | null, string, boolean][] {
  const extras = EXTRA_ATTRIBUTES.get(el) ?? [];
  const out: [string, string | null, string, boolean][] = [];
  const place = (after: string | null) => {
    for (const x of extras) {
      if (x.after === after) out.push([x.name, x.ns, x.value, true]);
    }
  };
  place(null);
  const keys = Object.keys(el.attribs);
  for (const key of keys) {
    out.push([key, attributeNamespaceOf(el, key), el.attribs[key], false]);
    place(key);
  }
  // one set after an attribute since taken away goes at the end
  for (const x of extras) {
    if (x.after !== null && !(x.after in el.attribs)) {
      out.push([x.name, x.ns, x.value, true]);
    }
  }
  return out;
}

/**
 * The namespace of an `<svg>` or a `<math>` the parser made, which starts its
 * language only outside the other's: `<math><svg>` is a MathML element and all
 * it holds is MathML's, a `<script>` that does not run among it, and
 * `<svg><math>` the same way round. An `<annotation-xml>` takes an `<svg>` as
 * one (13.2.6.5).
 */
function rootNamespace(el: Element, name: string): string {
  const around = namespaceIn(el.parent);
  const own = name === 'svg' ? SVG_NS : MATHML_NS;
  if (around === undefined) return own;
  const parent = el.parent;
  return own === SVG_NS &&
    isElement(parent) &&
    parent.name.toLowerCase() === 'annotation-xml'
    ? own
    : around;
}

export function isElement(node: AnyNode | null | undefined): node is Element {
  return (
    !!node &&
    (node.type === 'tag' || node.type === 'script' || node.type === 'style')
  );
}

export function isText(node: AnyNode | null | undefined): node is Text {
  return !!node && node.type === 'text';
}

/** Children of a node, or an empty array for a leaf. Cheaper than domutils'
 *  guard chain on the hot path, and it is the only traversal shape the
 *  styler and the box builder need. */
export function childrenOf(node: AnyNode): ChildNode[] {
  const kids = (node as Partial<ParentNode>).children;
  return kids ?? EMPTY;
}
const EMPTY: ChildNode[] = [];

/** Attribute read, case-insensitively, or `undefined`. */
export function attr(el: Element, name: string): string | undefined {
  return el.attribs?.[name];
}

/** The classes a page's SMIL animations have an element in now, which its
 *  rules are matched by: its `class` attribute stays as it is written (SMIL
 *  Animation, 2.1; `scripts/smil.ts`). Undefined until an animation of a
 *  `class` runs in the process. */
let animatedClasses: WeakMap<Element, string> | undefined;
/** Sets the classes an animation has an element in, or takes them back. */
export function animateClass(el: Element, value: string | null): void {
  if (value !== null) (animatedClasses ??= new WeakMap()).set(el, value);
  else animatedClasses?.delete(el);
}
/** Whether an animation has an element in classes of its own. */
export function classAnimated(el: Element): boolean {
  return animatedClasses !== undefined && animatedClasses.has(el);
}
/** An element's classes as its rules are matched by them. */
export function classOf(el: Element): string | undefined {
  return animatedClasses?.get(el) ?? el.attribs?.class;
}

/** Whether an element is an `<input>` that is a button with a label of its
 *  own: a submit, a reset or a plain button — not an image button, which
 *  is its picture. */
export function isInputButton(el: Element): boolean {
  if (el.name !== 'input' && tagOf(el) !== 'input') return false;
  const type = (attr(el, 'type') ?? '').trim().toLowerCase();
  return type === 'submit' || type === 'reset' || type === 'button';
}

/** Whether an element is a checkbox or a radio button: an `<input>` whose
 *  look is a mark to tick, and none of whose edges its native look keeps. */
export function isCheckable(el: Element): boolean {
  if (el.name !== 'input' && tagOf(el) !== 'input') return false;
  const type = (attr(el, 'type') ?? '').trim().toLowerCase();
  return type === 'checkbox' || type === 'radio';
}

/** Where an image element's image is: an `<img>`'s `src`, an `<object>`'s
 *  `data` — which is shown as an image when it is one (HTML's "the object
 *  element"), and as the element's fallback content otherwise — an
 *  `<embed>`'s `src` the same, and a `<video>`'s `poster`, the frame it
 *  shows until it plays, which here it does not. An `<img>` that chooses
 *  its source (`choosesSource`) shows what it chose, which this is not. An
 *  `<img>` asked for by CORS is kept by the mode it asks in as well
 *  (`corsKeyed`), which the store asks the host for it in. */
export function imageUrlOf(el: Element): string | undefined {
  const tag = tagOf(el);
  if (tag === 'object') return attr(el, 'data');
  if (tag === 'video') return attr(el, 'poster');
  if (isSvgImage(el)) {
    const href = svgImageHref(el);
    return href ? corsKeyed(href, imageCors(el)) : undefined;
  }
  if (tag === 'use') return useDocumentUrl(el);
  const src = attr(el, 'src');
  return src && tag === 'img' ? corsKeyed(src, imageCors(el)) : src;
}

/** What an SVG `<feImage>` fetches as it is put in, as Chrome asks for it
 *  whether or not anything it filters is drawn (Filter Effects 1, 15.10):
 *  its `href`, or `xlink:href` where it has none, undefined where it names
 *  nothing or an element of its own document. */
export function feImageUrlOf(el: Element): string | undefined {
  if (!inDrawing(el) && el.namespace !== SVG_NS) return undefined;
  if (el.name.toLowerCase() !== 'feimage') return undefined;
  const href = svgImageHref(el);
  return href === undefined || href.trim().startsWith('#') ? undefined : href;
}

/** Whether an element is SVG's `<image>`, which fetches what its `href`
 *  names and fires `load` or `error` at itself as an `<img>` does (SVG 2,
 *  12.3, 15.9). HTML's parser makes an `<image>` outside a drawing an
 *  `<img>`, so one with this name is in a drawing, or made in SVG's
 *  namespace. */
export function isSvgImage(el: Element): boolean {
  return el.namespace === SVG_NS && tagOf(el) === 'image';
}

/** The document a drawing's `<use>` names an element of, where that is not
 *  its own: asked for as the `<use>` goes in, and `load` or `error` fired at
 *  it once that is settled (SVG 2, 5.6 and 15.9). */
export function useDocumentUrl(el: Element): string | undefined {
  if (tagOf(el) !== 'use') return undefined;
  const href = svgImageHref(el)?.trim();
  if (!href) return undefined;
  const hash = href.indexOf('#');
  // with no fragment it names the document's root (SVG 2, 5.6)
  if (hash < 0) return href;
  return hash > 0 && hash < href.length - 1 ? href.slice(0, hash) : undefined;
}

/** What an SVG `<image>` shows: its `href`, or SVG 1.1's `xlink:href`
 *  where it has none (SVG 2, 15.3), undefined where it names nothing. */
export function svgImageHref(el: Element): string | undefined {
  const { attribs } = el;
  const href = attribs.href ?? attribs['xlink:href'];
  return href === undefined || href.trim() === '' ? undefined : href;
}

/** The CORS mode an `<img>` asks for its image in, by its `crossorigin`
 *  attribute (HTML 2.5.4): null where it has none, and `anonymous` for any
 *  value but `use-credentials`. */
export function imageCors(el: Element): CorsMode | null {
  if (tagOf(el) !== 'img' && !isSvgImage(el)) return null;
  const raw = attr(el, 'crossorigin');
  if (raw === undefined) return null;
  return raw.toLowerCase() === 'use-credentials'
    ? 'use-credentials'
    : 'anonymous';
}

/** What a `<link rel=preload>` is asked for as, by its `as` (HTML
 *  4.6.7.12): a sheet, an image, a script or a font, which are what the
 *  document goes on to ask for itself and finds on its way. */
export type PreloadKind = 'stylesheet' | 'image' | 'script' | 'font';

const PRELOAD_KINDS: Record<string, PreloadKind> = {
  style: 'stylesheet',
  image: 'image',
  script: 'script',
  font: 'font',
};

/** A `rel` attribute's keywords, lower-cased: its value split on ASCII
 *  white space, which a vertical tab is not (HTML 2.3.8, "split a string
 *  on ASCII whitespace"). */
export function relTokens(value: string | undefined): string[] {
  return (value ?? '')
    .toLowerCase()
    .split(/[\t\n\f\r ]+/)
    .filter(Boolean);
}

/**
 * What a `<link>` preloads (`rel=preload`, HTML 4.6.7.12): null for no
 * preload, one that is a sheet's link too, one whose `media` holds nowhere,
 * and one `as` something nothing here asks for. A sheet's is asked for as a
 * sheet is, and the others as the element they stand in for asks, so what
 * the document asks for later finds it on its way, and each is told a
 * `load` or an `error` as it settles. A page waits on these: React's commit
 * of a `precedence` sheet waits for the sheet's preload, and loadCSS turns a
 * preload into a sheet from its `onload`.
 */
export function preloadKind(el: Element): PreloadKind | null {
  if (tagOf(el) !== 'link') return null;
  const rel = relTokens(attr(el, 'rel'));
  if (!rel.includes('preload') || rel.includes('stylesheet')) return null;
  if (sheetConditions(attr(el, 'media') ?? '') === false) return null;
  const as = (attr(el, 'as') ?? '').trim().toLowerCase();
  if (!Object.hasOwn(PRELOAD_KINDS, as)) return null;
  // an image's may be chosen from its `imagesrcset` where it has no `href`
  // (HTML 4.6.7.12), as an `<img>`'s from its `srcset`
  if (!attr(el, 'href') && !(as === 'image' && preloadsFromSet(el))) {
    return null;
  }
  return preloadTypeSupported(as, attr(el, 'type')) ? PRELOAD_KINDS[as] : null;
}

/** Whether a `<link>` names its image in an `imagesrcset`, which then
 *  chooses what it preloads (HTML 4.6.7.12). */
export function preloadsFromSet(el: Element): boolean {
  return !!attr(el, 'imagesrcset')?.trim();
}

/** The MIME types a preload's `type` may name for each destination, by
 *  essence: one it does not name is no preload (HTML 4.6.7.12, "If
 *  el has a type attribute … not a supported MIME type, return"). */
const PRELOAD_TYPES: Record<string, (essence: string) => boolean> = {
  style: (t) => t === 'text/css',
  script: (t) => CLASSIC_TYPES.has(t),
  font: (t) =>
    /^(?:font\/(?:ttf|otf|woff|woff2|sfnt|collection)|application\/(?:font-(?:woff|woff2|sfnt|otf|ttf)|x-font-(?:ttf|otf|woff)|vnd\.ms-fontobject))$/.test(
      t,
    ),
  image: (t) =>
    /^image\/(?:png|jpeg|jpg|pjpeg|gif|webp|avif|bmp|x-bmp|x-ms-bmp|svg\+xml|x-icon|vnd\.microsoft\.icon|apng)$/.test(
      t,
    ),
  track: (t) => t === 'text/vtt',
  fetch: () => true,
};

/** Whether a preload's `type`, where it has one, names a type its
 *  destination takes. */
export function preloadTypeSupported(
  as: string,
  type: string | undefined,
): boolean {
  if (type === undefined) return true;
  const essence = type.split(';')[0].trim().toLowerCase();
  if (!essence) return true;
  return PRELOAD_TYPES[as]?.(essence) ?? false;
}

/**
 * What a `<link rel=preload>` the host fetches is asked for as: `fetch`
 * or `track`, which no element of `<Html>`'s asks for, its `type` one the
 * destination takes. Null for any other, one `<Html>` asks for
 * (`preloadKind`), or one that is no preload at all: an `as` no preload
 * is for — `video`, `audio`, `json`, `iframe` — fetches nothing and is
 * told nothing, as Blink, Gecko and WebKit refuse it.
 */
export function hostPreload(el: Element): 'fetch' | 'track' | null {
  if (tagOf(el) !== 'link' || !attr(el, 'href')) return null;
  const rel = (attr(el, 'rel') ?? '').toLowerCase().split(/\s+/);
  if (!rel.includes('preload') || rel.includes('stylesheet')) return null;
  if (sheetConditions(attr(el, 'media') ?? '') === false) return null;
  const as = (attr(el, 'as') ?? '').trim().toLowerCase();
  if (as !== 'fetch' && as !== 'track') return null;
  return preloadTypeSupported(as, attr(el, 'type')) ? as : null;
}

/** The CORS mode a `<link rel=preload>` asks in, by its `crossorigin`
 *  attribute, as an `<img>`'s does (`imageCors`). */
export function preloadCors(el: Element): CorsMode | null {
  const raw = attr(el, 'crossorigin');
  if (raw === undefined) return null;
  return raw.toLowerCase() === 'use-credentials'
    ? 'use-credentials'
    : 'anonymous';
}

/** Whether a `<link>` preloads a sheet (`rel=preload as=style`): asked for
 *  as a sheet is, and told a `load` or an `error` as that settles. */
export function isStylePreload(el: Element): boolean {
  return preloadKind(el) === 'stylesheet';
}

/**
 * Whether an `<img>`'s image is chosen rather than named: it has a
 * `srcset`, or a `<picture>` is its parent (HTML's "uses srcset or
 * picture"). One that is neither shows its `src`, at 1x.
 */
export function choosesSource(el: Element): boolean {
  if (tagOf(el) !== 'img') return false;
  if (attr(el, 'srcset') !== undefined) return true;
  const parent = el.parent;
  return !!parent && isElement(parent) && tagOf(parent) === 'picture';
}

/** Whether the image an element shows, an `<img>`'s or a `<video>`'s poster,
 *  is to load lazily: its `loading` attribute in its Lazy state (HTML
 *  2.5.7), the keyword in any case. Anything else, or none, is Eager. */
export function loadsLazily(el: Element): boolean {
  const tag = tagOf(el);
  return (
    (tag === 'img' || tag === 'video') &&
    attr(el, 'loading')?.toLowerCase() === 'lazy'
  );
}

/** The text under a node, uncollapsed — what `<style>` hands the CSS parser
 *  and what a `<script>` seam is given. */
export function rawTextOf(node: AnyNode): string {
  if (isText(node)) return node.data;
  let out = '';
  for (const child of childrenOf(node)) out += rawTextOf(child);
  return out;
}

/**
 * Walk elements in document order. The styler, the resource sweep and the
 * script sweep are all one pass over this.
 *
 * An explicit stack, and it has to be: the parser builds a tree of any depth
 * without recursing (htmlparser2 is a state machine), so the first thing to
 * die on a degenerately nested document would otherwise be this walk — and a
 * `yield*` chain is the worst recursion there is, costing a resume per level
 * per element (a walk of 1,000 nested divs measured 16ms as a generator and
 * rounds to zero as a loop).
 *
 * `opaque` names elements the walk yields and does not go into.
 */
export function* elementsIn(
  root: AnyNode,
  opaque?: ReadonlySet<string>,
): Generator<Element> {
  const stack: ChildNode[][] = [childrenOf(root)];
  const at: number[] = [0];
  while (stack.length) {
    const top = stack.length - 1;
    const kids = stack[top];
    const i = at[top];
    if (i >= kids.length) {
      stack.pop();
      at.pop();
      continue;
    }
    at[top] = i + 1;
    const child = kids[i];
    if (!isElement(child)) continue;
    yield child;
    if (opaque?.has(tagOf(child))) continue;
    const grandkids = childrenOf(child);
    if (grandkids.length) {
      stack.push(grandkids);
      at.push(0);
    }
  }
}

/**
 * The element a URL's fragment names in a document, its indicated part
 * (HTML 7.4.6.3, "find a potential indicated element"): the first element
 * in tree order whose id is the fragment, or failing one, the first `<a>`
 * it is the name of — the fragment as written, and then percent-decoded.
 * A shadow tree's ids are its own, and no fragment reaches them. Null for
 * none, and for no fragment.
 */
export function indicatedElement(
  document: AnyNode,
  fragment: string,
): Element | null {
  if (!fragment) return null;
  const index = indicatedIndex(document);
  const find = (name: string): Element | null =>
    index.ids.get(name) ?? index.names.get(name) ?? null;
  const found = find(fragment);
  if (found) return found;
  const decoded = decodeFragment(fragment);
  return decoded === fragment ? null : find(decoded);
}

declare const TextDecoder: new (
  label?: string,
  options?: { ignoreBOM?: boolean },
) => { decode(bytes: Uint8Array): string };

/**
 * A fragment as an element's id is matched against (HTML 7.4.6.3, "find a
 * potential indicated element", step 2): percent-decoded to bytes and those
 * read as UTF-8 without a BOM taken off, a byte that is no UTF-8 coming to
 * U+FFFD. `decodeURIComponent` throws there, and `#%C2` named nothing.
 */
export function decodeFragment(fragment: string): string {
  if (!fragment.includes('%')) return fragment;
  let ascii: string;
  try {
    // what is no ASCII stands as its UTF-8 bytes, as a URL keeps it
    ascii = fragment.replace(/[^\x00-\x7f]+/g, encodeURIComponent);
  } catch {
    return fragment;
  }
  const bytes: number[] = [];
  for (let i = 0; i < ascii.length; i++) {
    const hex = ascii.charCodeAt(i) === 0x25 ? ascii.slice(i + 1, i + 3) : '';
    if (/^[0-9a-f]{2}$/i.test(hex)) {
      bytes.push(parseInt(hex, 16));
      i += 2;
    } else bytes.push(ascii.charCodeAt(i));
  }
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(
    new Uint8Array(bytes),
  );
}

/** A document's ids, and the names of its `<a>`s, as `indicatedElement`
 *  looks them up: one walk of it, the first time a fragment is asked for
 *  after the tree moved (`treeGeneration`). A table of contents of a
 *  hundred links asked this of every link at every scroll, and each ask
 *  walked the document. */
function indicatedIndex(document: AnyNode): {
  ids: Map<string, Element>;
  names: Map<string, Element>;
} {
  let kept = INDICATED.get(document);
  const at = treeGeneration();
  if (kept && kept.at === at) return kept;
  const ids = new Map<string, Element>();
  const names = new Map<string, Element>();
  for (const el of elementsIn(document)) {
    const id = attr(el, 'id');
    if (id && !ids.has(id)) ids.set(id, el);
    if (tagOf(el) === 'a') {
      const name = attr(el, 'name');
      if (name && !names.has(name)) names.set(name, el);
    }
  }
  kept = { at, ids, names };
  INDICATED.set(document, kept);
  return kept;
}

const INDICATED = new WeakMap<
  object,
  { at: number; ids: Map<string, Element>; names: Map<string, Element> }
>();

// --- shadow trees ------------------------------------------------------------
//
// A declarative shadow root (HTML 13.2.6.4.4, "a start tag whose tag name is
// template"; DOM 4.2.2): a `<template shadowrootmode>` that the parser meets
// as the first such child of an element that can host one is no element at
// all — what it holds becomes the element's shadow tree, a tree of its own,
// and the template is in neither. So the DOM here is the one a browser
// builds: the host's `children` are its light children alone, and the
// shadow tree hangs off it (`shadowRootOf`), as `host.shadowRoot` does.
// Everything that walks the document by `children` — the scan, the forms,
// `getElementById`, `:first-child` — stays in the tree it started in, as
// the DOM's own walks do, and what is drawn is the flat tree
// (`flatChildrenOf`): the host's shadow tree in its place, and in each
// `<slot>` the light children assigned to it.

/** Each host's shadow root. */
const SHADOW_ROOTS = new WeakMap<Element, ShadowRoot>();

/** Bumped whenever a tree may have changed: what slot assignment keeps is
 *  good while it holds still (`ShadowRoot._assign`). */
let generation = 0;

/** A tree changed: the parser wrote to it, an application mutated it and
 *  said so, or a shadow root was attached. Or what a selector reads moved
 *  where no tree says: the element a fragment names (`Cascade.setTarget`). */
export function treesChanged(): void {
  generation += 1;
}

/** Where `treesChanged` has got to: what was worked out from a tree as it
 *  stood holds while this does (`compileSelector`'s kept answers). */
export function treeGeneration(): number {
  return generation;
}

/** The language a `<meta http-equiv="content-language">` set as it went
 *  into each tree, HTML's pragma-set default language (4.2.5.3), by the
 *  node at the top of the tree: nothing unsets it, a `<meta>` taken out
 *  as much as any, and a later one sets another (`notePragmaLanguage`). */
const PRAGMA_SET = new WeakMap<object, string>();
/** How many times a `<meta>` set one, which what was worked out of them
 *  goes by beside `treeGeneration`, since a page's script is ahead of it. */
let pragmaSets = 0;

/**
 * A `<meta>` inserted into a tree, by the parser or a page's script: where
 * it is a `content-language` pragma, the tree's pragma-set default
 * language from now (HTML 4.2.5.3), its `content` up to the first white
 * space, and none where that lists more than one or is empty. Not one in
 * a `<template>`, whose content is no part of the tree.
 */
export function notePragmaLanguage(meta: Element): void {
  const equiv = meta.attribs['http-equiv'];
  if (equiv === undefined) return;
  if (equiv.trim().toLowerCase() !== 'content-language') return;
  const content = meta.attribs.content;
  if (content === undefined || content.includes(',')) return;
  const candidate = content.trim().split(/[\t\n\f\r ]/)[0];
  if (!candidate) return;
  let top: AnyNode = meta;
  for (let up = meta.parent; up; up = up.parent) {
    if (up instanceof Element && NON_RENDERED.has(up.name)) return;
    top = up;
  }
  PRAGMA_SET.set(top, candidate);
  pragmaSets += 1;
}

/** Where `notePragmaLanguage` has got to (`pragmaSets`). */
export function pragmaSetCount(): number {
  return pragmaSets;
}

/** The pragma-set default language a `<meta>` set for the tree under
 *  `top`, or undefined (`notePragmaLanguage`). */
export function pragmaSetLanguage(top: object): string | undefined {
  return PRAGMA_SET.get(top);
}

/** Bumped when an application says it changed a tree (`HtmlSource.touch`),
 *  and not as the parser writes: a stream's next chunk adds to what an
 *  element holds, where a cache of it can see (an inline drawing's own
 *  check), and sets no attribute of an element it made before but a
 *  second `<body>`'s, on the first — where an application may have
 *  changed anything, an attribute or the middle of a drawing. Kept apart
 *  from `generation` so that a cache only an application can make stale
 *  is not thrown away at every chunk. */
let mutations = 0;

/** Where `touch` has got to: what was worked out from an element's
 *  attributes, or from what is under it, holds while this does — the
 *  `var()`s in a shape's presentation attributes, and an inline drawing
 *  that read outside its root (`inlineDrawing`). */
export function mutationGeneration(): number {
  return mutations;
}

/** Bumped where nothing says what changed: a `touch` with no list of it. A
 *  cache a list can speak for is dropped by the list (`forgetDrawings`), and
 *  by this at any other touch. */
let untold = 0;

/** Where the changes nothing tells of have got to. */
export function untoldGeneration(): number {
  return untold;
}

/**
 * A change an application made to the tree, shaped as a `MutationObserver`
 * reports one (DOM 4.3.3), so a host that keeps records for one hands the
 * same list to `refresh` (`HtmlHandle.refresh`):
 *
 *  - `attributes`: an attribute of `target` was set or removed. `oldValue`
 *    is what it was, `null` for none; left out, a change of `class` or
 *    `id` is taken for one of every class or id a selector tests.
 *  - `childList`: nodes were added to `target`, or taken out of it — every
 *    one of them, which is how a `<style>` or a `<link>` coming or going
 *    is found. `previousSibling` and `nextSibling` are the nodes either
 *    side of where they were, as a record has them; left out, the change
 *    is taken for one anywhere among `target`'s children.
 *  - `characterData`: a text's or a comment's data changed.
 *  - `shadowRoot`: `target` took a shadow tree, or the sheets its tree
 *    adopted changed (`ShadowRoot.adopted`). No selector outside it can
 *    tell, so what can differ is the host and all it holds.
 */
export type HtmlChange =
  | {
      type: 'attributes';
      target: Element;
      attributeName: string;
      oldValue?: string | null;
    }
  | {
      type: 'childList';
      target: ParentNode;
      addedNodes: readonly AnyNode[];
      removedNodes: readonly AnyNode[];
      previousSibling?: AnyNode | null;
      nextSibling?: AnyNode | null;
    }
  | { type: 'characterData'; target: AnyNode }
  | { type: 'shadowRoot'; target: Element };

/** The `childList` records of a move (DOM 4.2.3, "move", `moveBefore`):
 *  what they take out keeps its transitions and its animations, where a
 *  removal cancels them (`HtmlViewNode._takenOut`). Kept beside a record
 *  rather than on it, since a record has a `MutationRecord`'s shape. */
const MOVES = new WeakSet<HtmlChange>();

/** Says `change` is one of a move's records. */
export function markMove(change: HtmlChange): HtmlChange {
  MOVES.add(change);
  return change;
}

/** Whether `change` is one of a move's records (`markMove`). */
export function isMove(change: HtmlChange): boolean {
  return MOVES.has(change);
}

/**
 * A sheet a page's script constructed, as the shadow trees that adopted it
 * have it: one object for all of them, so an edit is one string whichever
 * trees read it, and trees that read alike hash that string once
 * (`HtmlViewNode._sheetsKey`).
 */
export interface AdoptedSheet {
  text: string;
  /** The trees that hold it, which an edit is told of: shadow trees, and
   *  frames' documents of the realm's. */
  roots: Set<ShadowRoot | Document>;
  /** The `<link import>`s of it, which an edit is told of as well. */
  links?: Set<Element>;
}

/** The sheet each `<link rel=stylesheet import>` came to (the CSS module
 *  links proposal): the module map's, one object for every link of its. */
const MODULE_SHEETS = new WeakMap<Element, AdoptedSheet | null>();

/** The element an SVG `<use>` draws a copy of, where that is in its own tree,
 *  through any `<use>` it names, whose link a click on the copy follows. Null
 *  for any other element, and for one that names nothing. */
export function instancedBy(el: Element): Element | null {
  let at = el;
  // one that names itself, by others or not, draws nothing
  for (let steps = 0; steps < 32 && tagOf(at) === 'use'; steps += 1) {
    const href = (attr(at, 'href') ?? attr(at, 'xlink:href') ?? '').trim();
    if (!href.startsWith('#') || href.length < 2) return null;
    const id = href.slice(1);
    let top: AnyNode = at;
    while (top.parent) top = top.parent;
    const named = findOne(
      (one) => one.attribs.id === id,
      (top as ParentNode).children,
      true,
    );
    if (!named) return null;
    at = named;
  }
  return at === el || tagOf(at) === 'use' ? null : at;
}

/** Whether a `<link>` is a CSS module's: a sheet's, with an `import`, its
 *  specifier, over its `href`. Where no script runs there is no module map,
 *  and it is its `href`'s, as in a browser without them. */
export function isModuleLink(el: Element): boolean {
  return (
    el.attribs.import !== undefined &&
    tagOf(el) === 'link' &&
    !isForeign(el) &&
    relTokens(attr(el, 'rel')).includes('stylesheet')
  );
}

/** The sheet a module link has, or null while it has none. */
export function moduleSheetOf(el: Element): AdoptedSheet | null {
  return MODULE_SHEETS.get(el) ?? null;
}

/** Set it. Whether it was another. */
export function setModuleSheet(
  el: Element,
  sheet: AdoptedSheet | null,
): boolean {
  const was = MODULE_SHEETS.get(el);
  if (was === sheet) return false;
  was?.links?.delete(el);
  if (sheet) {
    MODULE_SHEETS.set(el, sheet);
    (sheet.links ??= new Set()).add(el);
  } else MODULE_SHEETS.set(el, null);
  return true;
}

/** What each frame's document of a page's realm adopted: the page's own
 *  document's sheets are the host's `stylesheet` instead. */
const DOCUMENT_ADOPTED = new WeakMap<Document, readonly AdoptedSheet[]>();

/** The sheets a page's script had a tree adopt (`adoptedStyleSheets`): its
 *  last ones, after its own. */
export function adoptedBy(
  root: ShadowRoot | Document,
): readonly AdoptedSheet[] {
  return root instanceof ShadowRoot
    ? root.adopted
    : (DOCUMENT_ADOPTED.get(root) ?? []);
}

/** Set them (`adoptedBy`). */
export function setAdoptedBy(
  root: ShadowRoot | Document,
  sheets: readonly AdoptedSheet[],
): void {
  if (root instanceof ShadowRoot) root.adopted = sheets;
  else DOCUMENT_ADOPTED.set(root, sheets);
}

/** `shadowrootmode`'s states (HTML 4.12.3), `open` and `closed` — any other
 *  value, or none, is no shadow root, and the template an ordinary one. */
export type ShadowRootMode = 'open' | 'closed';

/**
 * The root of a shadow tree (DOM 4.8): a document of its own, so a walk by
 * `parent` from inside it stops at it, as a selector's does — and its
 * `host`, the element whose boxes it is drawn as.
 *
 * `mode` is kept and changes nothing here: closed keeps a page's scripts
 * out, and this runs none. The application, which is not a script on the
 * page, reaches a closed one as it does an open one (`shadowRootOf`).
 */
export class ShadowRoot extends DomDocument {
  readonly host: Element;
  readonly mode: ShadowRootMode;
  /** `shadowrootdelegatesfocus`. */
  readonly delegatesFocus: boolean;
  /** `shadowrootcustomelementregistry`: a declarative root whose custom
   *  element registry is null until a page's script initializes one
   *  (HTML 4.13.4, scoped registries), where any other is the document's. */
  registryNull = false;
  /** `shadowrootadoptedstylesheets`, as written: the CSS modules a
   *  declarative root adopts, by their specifiers, or null where it names
   *  none. */
  adopts: string | null = null;
  /** Whether they are still to be asked for (`adoptsDeclared`). */
  adoptsOwed = false;
  /** `clonable` and `serializable` (DOM 4.2.2.4, 4.9): whether a clone of
   *  the host takes a copy of this tree, and whether `getHTML()` writes
   *  it. A declarative root is clonable where its template said so. */
  clonable = false;
  serializable = false;
  /** Made by the parser and not yet taken by a script's `attachShadow()`,
   *  which hands such a root back emptied rather than refusing the host
   *  (DOM 4.9, "attach a shadow root", step 4). */
  declarative = false;
  /** What a page's script adopted (`adoptedStyleSheets`): this tree's last
   *  sheets, after its own, as CSSOM orders them. */
  adopted: readonly AdoptedSheet[] = [];
  /** `slotAssignment` (DOM 4.2.2.3): `'named'` assigns a host's children
   *  by their `slot`, and `'manual'` only what a slot's `assign()` named. */
  slotAssignment: 'named' | 'manual' = 'named';
  private _assignedAt = -1;
  /** The nodes assigned to each slot, in tree order. */
  private _assigned = new Map<Element, ChildNode[]>();
  /** The slot each assigned node is in. */
  private _slots = new Map<ChildNode, Element>();

  constructor(host: Element, mode: ShadowRootMode, delegatesFocus = false) {
    super([]);
    this.host = host;
    this.mode = mode;
    this.delegatesFocus = delegatesFocus;
  }

  /** The nodes assigned to `slot`, in tree order: none where it is no slot
   *  of this tree, or where no light child of the host names it. */
  assignedTo(slot: Element): readonly ChildNode[] {
    this._assign();
    return this._assigned.get(slot) ?? EMPTY;
  }

  /** The slot a light child of the host is assigned to, or null where it
   *  is in none, and so in no box. */
  slotOf(node: ChildNode): Element | null {
    this._assign();
    return this._slots.get(node) ?? null;
  }

  /**
   * Slot assignment (DOM 4.2.2.3, "find slottables"), in "named" mode: each
   * element and text child of the host goes to the first `<slot>` in this
   * tree, in tree order, whose `name` is its `slot` — `''` for a text node
   * and for an element without one, which is the slot with no name. Not a
   * slot in a `<template>`'s content, or in a shadow tree inside this one,
   * which are other trees. Kept until a tree changes (`treesChanged`).
   */
  /** Every slot of this tree with what it is assigned, in tree order: the
   *  slots none is assigned to as well, with nothing. */
  assignment(): Map<Element, readonly ChildNode[]> {
    this._assign();
    const out = new Map<Element, readonly ChildNode[]>();
    for (const el of elementsIn(this, NON_RENDERED)) {
      if (tagOf(el) === 'slot') out.set(el, this._assigned.get(el) ?? EMPTY);
    }
    return out;
  }

  /** A `slot` or a `name` changed, which moves no tree's generation. */
  forgetAssignment(): void {
    this._assignedAt = -1;
  }

  private _assign(): void {
    if (this._assignedAt === generation) return;
    this._assignedAt = generation;
    this._assigned.clear();
    this._slots.clear();
    if (this.slotAssignment === 'manual') {
      // each slot's own list, in the order `assign()` named them, of what
      // is a child of the host still (DOM 4.2.2.3, "find slottables")
      for (const el of elementsIn(this, NON_RENDERED)) {
        if (tagOf(el) !== 'slot') continue;
        const nodes = (MANUAL_ASSIGNED.get(el) ?? EMPTY).filter(
          (n) => n.parent === this.host && !this._slots.has(n),
        );
        if (!nodes.length) continue;
        this._assigned.set(el, nodes);
        for (const n of nodes) this._slots.set(n, el);
      }
      return;
    }
    let named: Map<string, Element> | null = null;
    for (const el of elementsIn(this, NON_RENDERED)) {
      if (tagOf(el) !== 'slot') continue;
      const name = attr(el, 'name') ?? '';
      named ??= new Map();
      if (!named.has(name)) named.set(name, el);
    }
    if (!named) return;
    for (const child of this.host.children) {
      const name = isElement(child)
        ? (attr(child, 'slot') ?? '')
        : isText(child)
          ? ''
          : null;
      if (name === null) continue;
      const slot = named.get(name);
      if (!slot) continue;
      this._slots.set(child, slot);
      let nodes = this._assigned.get(slot);
      if (!nodes) this._assigned.set(slot, (nodes = []));
      nodes.push(child);
    }
  }
}

/** An element, or where it is in a shadow tree the outermost host around it:
 *  what stands for it in the document's own tree. */
export function outermostHost(el: Element): Element {
  let stands = el;
  for (;;) {
    let top: AnyNode = stands;
    while (top.parent) top = top.parent;
    if (!(top instanceof ShadowRoot)) return stands;
    stands = top.host;
  }
}

/** A slot's manually assigned nodes, and the slot each node was last
 *  assigned to (DOM 4.2.2.1): kept whatever tree either is in, and read
 *  only by a root whose `slotAssignment` is manual. */
const MANUAL_ASSIGNED = new WeakMap<Element, ChildNode[]>();
const MANUAL_SLOT = new WeakMap<ChildNode, Element>();

/** `slot.assign(...nodes)` (HTML 4.12.4): `nodes` are the slot's, in
 *  their order and once each, and no other slot's. Whether they are other
 *  nodes than it had. */
export function assignToSlot(
  slot: Element,
  nodes: readonly ChildNode[],
): boolean {
  const before = MANUAL_ASSIGNED.get(slot) ?? EMPTY;
  for (const node of before) {
    if (MANUAL_SLOT.get(node) === slot) MANUAL_SLOT.delete(node);
  }
  const set: ChildNode[] = [];
  for (const node of nodes) {
    const was = MANUAL_SLOT.get(node);
    if (was && was !== slot) {
      const list = MANUAL_ASSIGNED.get(was);
      const at = list ? list.indexOf(node) : -1;
      if (at >= 0) list!.splice(at, 1);
    }
    MANUAL_SLOT.set(node, slot);
    if (!set.includes(node)) set.push(node);
  }
  MANUAL_ASSIGNED.set(slot, set);
  treesChanged();
  return before.length !== set.length || set.some((n, i) => n !== before[i]);
}

/** The elements the parser made with a `customelementregistry` attribute,
 *  whose custom element registry is null, as is what the parser makes in
 *  them (HTML's scoped registries, "create an element for a token"). The
 *  attribute set later changes nothing, so the mark is the parser's. */
const NULL_REGISTRY = new WeakSet<Element>();

/** Whether the parser made an element with `customelementregistry`. */
export function parsedWithNullRegistry(el: Element): boolean {
  return NULL_REGISTRY.has(el);
}

/** An element another parser made — the XML parser a frame's XHTML is
 *  read with (HTML 14.2, which creates each element as this one's tree
 *  builder does) — marked as this one marks it, where its markup wrote
 *  `customelementregistry`. */
export function markParsedRegistry(el: Element): void {
  if (el.attribs.customelementregistry === undefined) return;
  NULL_REGISTRY.add(el);
  nullRegistriesParsed = true;
}

/** Whether the parser has made anything whose registry is null — an
 *  element with `customelementregistry` or a root with
 *  `shadowrootcustomelementregistry` — in any document. */
let nullRegistriesParsed = false;
/** How many roots have been made that adopt what their template named
 *  (`shadowrootadoptedstylesheets`), in any document: what asks for them
 *  looks again only once this has moved. */
let adoptsMade = 0;
export function adoptsDeclared(): number {
  return adoptsMade;
}
/** A root adopts the CSS modules its template, or the root it is a copy of,
 *  named. */
export function declareAdopts(root: ShadowRoot, names: string): void {
  root.adopts = names;
  root.adoptsOwed = true;
  adoptsMade += 1;
}
export function parsedNullRegistries(): boolean {
  return nullRegistriesParsed;
}

/** Each content fragment's template, its host (DOM's "host-including
 *  inclusive ancestor" goes on through it, so nothing holding a template is
 *  put in its content, however many boundaries apart). */
export const CONTENT_HOSTS = new WeakMap<AnyNode, Element>();

/** The shadow root an element hosts, or null — open or closed. */
export function shadowRootOf(el: Element): ShadowRoot | null {
  return SHADOW_ROOTS.get(el) ?? null;
}

/** The elements that may host a shadow root (DOM 4.9, `attachShadow()`):
 *  these, and an autonomous custom element. */
const SHADOW_HOSTS = new Set([
  'article',
  'aside',
  'blockquote',
  'body',
  'div',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'main',
  'nav',
  'p',
  'section',
  'span',
]);

/** The names HTML keeps from custom elements (4.13.2). */
const RESERVED_NAMES = new Set([
  'annotation-xml',
  'color-profile',
  'font-face',
  'font-face-src',
  'font-face-uri',
  'font-face-format',
  'font-face-name',
  'missing-glyph',
]);

/** Whether an element can host a shadow root: one of `SHADOW_HOSTS`, or an
 *  autonomous custom element's, by its local name, which is its name with
 *  no prefix: an `xhtml:div` an XML document wrote hosts one (DOM 4.9,
 *  "valid shadow host name"). */
export function canHostShadow(el: Element, local = el.name): boolean {
  return SHADOW_HOSTS.has(local) || isCustomElementName(local);
}

/** Whether a name is a valid custom element name — a lower-case ASCII
 *  letter first, a hyphen somewhere, and no ASCII upper case, white space
 *  or colon — and none HTML keeps for itself (4.13.2; the parser has
 *  lowered the case already). */
export function isCustomElementName(name: string): boolean {
  return (
    name.includes('-') &&
    CUSTOM_ELEMENT_NAME.test(name) &&
    !RESERVED_NAMES.has(name)
  );
}
const CUSTOM_ELEMENT_NAME = /^[a-z][^\t\n\f\r \0/>:A-Z]*$/;

// --- custom elements ------------------------------------------------------------
//
// A page's custom elements are its scripts' (HTML 4.13): the registry, an
// element's state and its reactions are the script engine's
// (`scripts/dom.ts`). What a stylesheet reads of them is `:defined`, and that
// is this: the elements the engine upgraded or made from a definition, and
// every element that was never to be a custom element.

/** The elements a page's scripts made custom elements of. */
const CUSTOMIZED = new WeakSet<Element>();

/** An element made a custom element: its definition's constructor ran. */
export function markCustomized(el: Element): void {
  CUSTOMIZED.add(el);
}

/** Whether an element is a custom element: `markCustomized`. */
export function isCustomized(el: Element): boolean {
  return CUSTOMIZED.has(el);
}

/** Each element's `is` value (DOM 4.9) where a script gave it one:
 *  `createElement(name, { is })`, a definition's constructor, or a copy of
 *  such an element. It is set as the element is made and never moves, so a
 *  later `is` attribute is no part of it. */
const IS_VALUES = new WeakMap<Element, string>();
/** Whether any element has one: what lets a serialization look for none. */
let isValuesGiven = false;

/** An element's `is` value: the one a script gave it, else the `is`
 *  attribute the parser made it with. */
export function isValueOf(el: Element): string | undefined {
  return isValuesGiven ? (IS_VALUES.get(el) ?? el.attribs.is) : el.attribs.is;
}

/** The `is` value a script gave an element, and nothing for the parser's. */
export function givenIsValue(el: Element): string | undefined {
  return isValuesGiven ? IS_VALUES.get(el) : undefined;
}

/** Whether a script has given any element an `is` value. */
export function anyIsValues(): boolean {
  return isValuesGiven;
}

/** An element given an `is` value as it is made. */
export function setIsValue(el: Element, is: string): void {
  isValuesGiven = true;
  IS_VALUES.set(el, is);
}

// --- the top layer --------------------------------------------------------------
//
// A dialog a page's scripts opened with `showModal()` is modal (HTML
// 4.11.4.2) and in its document's top layer (CSS Position 4, 3.1): drawn
// over every stacking context, with a `::backdrop` under it, and the rest of
// the document inert. A popover its scripts showed (HTML 6.12) is in the
// top layer too, and blocks nothing. Which elements those are is the script
// engine's to say (`scripts/dom.ts`, the `modal` and `popoverOpen` ops);
// what reads it is `:modal` and `:popover-open`, the cascade's top-layer
// style (`overlay`), the box tree's order and the focus. A document with no
// scripts opens no dialog or popover that way.

/** Each document's top layer, in the order its elements went in: by the
 *  node at the top of the document, which a shadow tree's host leads up
 *  to. */
const TOP_LAYERS = new WeakMap<AnyNode, Element[]>();
/** What an element is in a top layer as: a modal dialog, a popover, or
 *  the document's fullscreen element. */
type TopLayerKind = 'modal' | 'popover' | 'fullscreen';
/** Each element in a top layer: when it went in, counted across
 *  documents, the top of the document whose layer it is in, and what it
 *  is there as. */
const IN_TOP_LAYER = new WeakMap<
  Element,
  { order: number; top: AnyNode; kind: TopLayerKind }
>();
let topLayerCount = 0;
const NO_ELEMENTS: readonly Element[] = [];

/** The node at the top of the tree a node is in, through the hosts of the
 *  shadow trees it is in: the document, or a subtree taken out of it. */
function topOf(node: AnyNode): AnyNode {
  let at = node;
  for (;;) {
    const parent: AnyNode | null =
      at.parent ?? (at instanceof ShadowRoot ? at.host : null);
    if (!parent) return at;
    at = parent;
  }
}

/** Make an element modal and the last of its document's top layer, or
 *  neither (`HTMLDialogElement`'s `showModal()` and `close()`, and its
 *  removal from the document). False where nothing changed. */
export function setModal(el: Element, modal: boolean): boolean {
  const was = IN_TOP_LAYER.get(el);
  if (modal) return !was && enterTopLayer(el, 'modal');
  if (was?.kind !== 'modal') return false;
  LEAVING_MODAL.set(el, null);
  return leaveTopLayer(el);
}

/** The dialogs that left the top layer as modal ones, until their `overlay`
 *  lets them go: whether a transition holds each there, or null where the
 *  cascade has yet to say (`leavingModal`, `holdModalPlacement`). */
const LEAVING_MODAL = new WeakMap<Element, boolean | null>();

/**
 * Where a dialog that left the top layer as a modal one stands (the UA
 * sheet's `dialog:modal` rule, which the cascade matches by
 * `:-rx-modal-placed`): placed as a modal one while a transition of its
 * `overlay` holds it in the top layer, as Chrome keeps it, centred, through
 * its exit (CSS Position 4, 3.2, "request an element to be removed from the
 * top layer") — true; not, as a script reads it straight after a `close()`
 * where nothing holds it — false; or null, as it closes, for the cascade to
 * say from the style the document drew it in. Undefined for one that did
 * not leave as a modal one, or was opened since. `:modal` stops matching
 * as it closes, as HTML has it, and a dialog that took its fade out to the
 * top of the page, which a placement of no modal one's left it at.
 */
export function leavingModal(el: Element): boolean | null | undefined {
  if (attr(el, 'open') !== undefined) return undefined;
  return LEAVING_MODAL.get(el);
}

/** What the cascade found holds a dialog leaving as a modal one where it
 *  was (`leavingModal`). */
export function holdModalPlacement(el: Element, held: boolean): void {
  if (LEAVING_MODAL.has(el)) LEAVING_MODAL.set(el, held);
}

/** A dialog's style came to an `overlay` of `none`: whatever held it in the
 *  top layer as it left has let it go, and it is placed as what it is. */
export function letGoOfModalPlacement(el: Element): void {
  LEAVING_MODAL.delete(el);
}

/** Whether an element was in its document's top layer and is not now: one
 *  whose style may still hold it there, as a transition of its `overlay`
 *  does, until its style lets it go. */
export function leftTopLayer(el: Element): boolean {
  return LEFT_TOP_LAYER.has(el) && !IN_TOP_LAYER.has(el);
}

/** Each showing popover's implicit anchor element (HTML 6.12, "show
 *  popover"): the element that showed it — its `popovertarget` button, or
 *  `showPopover()`'s `source` — which a `position-anchor: auto` anchors it
 *  to (CSS Anchor Positioning 1, 2.2). */
const IMPLICIT_ANCHORS = new WeakMap<Element, Element>();

/** Show an element as a popover, last of its document's top layer, with
 *  `source` its implicit anchor element, or hide one, which leaves it none
 *  (HTML 6.12, "show popover" and "hide popover", and its removal from the
 *  document). False where nothing changed. */
export function setPopoverOpen(
  el: Element,
  open: boolean,
  source: Element | null = null,
): boolean {
  const was = IN_TOP_LAYER.get(el);
  if (open) {
    if (was) return false;
    if (source) IMPLICIT_ANCHORS.set(el, source);
    else IMPLICIT_ANCHORS.delete(el);
    return enterTopLayer(el, 'popover');
  }
  if (was?.kind !== 'popover') return false;
  // kept as it hides: a transition of its `overlay` holds it in the top
  // layer, drawn as it was, and Chrome keeps it against what showed it to
  // the end — let go of, an Alloy menu's fade out was drawn in the corner,
  // and narrower, where `position-area` and `anchor-size()` had nothing
  return leaveTopLayer(el);
}

/** A popover's implicit anchor element (`setPopoverOpen`), or null: one
 *  shown with no source. One hidden keeps what showed it, for as long as
 *  its exit transition draws it. */
export function implicitAnchorOf(el: Element): Element | null {
  return IMPLICIT_ANCHORS.get(el) ?? null;
}

/** Make an element its document's fullscreen element, last of its top
 *  layer, or take it out (Fullscreen 2, `requestFullscreen()` and
 *  `exitFullscreen()`, and its removal from the document). False where
 *  nothing changed. */
export function setFullscreen(el: Element, on: boolean): boolean {
  const was = IN_TOP_LAYER.get(el);
  // one fullscreen already goes to the top of the top layer again, as
  // "fullscreen an element" takes it out and adds it (Fullscreen 2)
  if (on && was?.kind === 'fullscreen') {
    leaveTopLayer(el);
    return enterTopLayer(el, 'fullscreen');
  }
  if (on) return !was && enterTopLayer(el, 'fullscreen');
  return was?.kind === 'fullscreen' && leaveTopLayer(el);
}

/** The elements shown in a Picture-in-Picture window, which
 *  `:picture-in-picture` matches (Picture-in-Picture, 4.4). */
const PICTURE_IN_PICTURE = new WeakSet<Element>();

/** Make an element its document's Picture-in-Picture element, or take it
 *  out. False where nothing changed. */
export function setPictureInPicture(el: Element, on: boolean): boolean {
  if (on === PICTURE_IN_PICTURE.has(el)) return false;
  if (on) PICTURE_IN_PICTURE.add(el);
  else PICTURE_IN_PICTURE.delete(el);
  return true;
}

/** Whether `:picture-in-picture` matches an element. */
export function isPictureInPicture(el: Element): boolean {
  return PICTURE_IN_PICTURE.has(el);
}

/** Whether `:fullscreen` matches an element (Fullscreen 2, 4). */
export function isFullscreen(el: Element): boolean {
  return IN_TOP_LAYER.get(el)?.kind === 'fullscreen';
}

function enterTopLayer(el: Element, kind: TopLayerKind): boolean {
  LEAVING_MODAL.delete(el);
  const top = topOf(el);
  let layer = TOP_LAYERS.get(top);
  if (!layer) TOP_LAYERS.set(top, (layer = []));
  layer.push(el);
  IN_TOP_LAYER.set(el, { order: (topLayerCount += 1), top, kind });
  return true;
}

function leaveTopLayer(el: Element): boolean {
  const was = IN_TOP_LAYER.get(el)!;
  IN_TOP_LAYER.delete(el);
  LEFT_TOP_LAYER.set(el, was.order);
  // the document's layer, wherever the element is now
  const layer = TOP_LAYERS.get(was.top);
  const i = layer ? layer.indexOf(el) : -1;
  if (i >= 0) layer!.splice(i, 1);
  if (layer && !layer.length) TOP_LAYERS.delete(was.top);
  return true;
}

/** Whether `:modal` matches an element: a dialog `showModal()` opened and
 *  nothing has closed or taken out of the document since. */
export function isModal(el: Element): boolean {
  return IN_TOP_LAYER.get(el)?.kind === 'modal';
}

/** Each document's active view transition, by its types (CSS View
 *  Transitions 1, 3.3): what `:active-view-transition` and
 *  `:active-view-transition-type()` match its root element by; and each
 *  element's a transition was started on, which they match it by (CSS View
 *  Transitions 2, 2.2). */
const ACTIVE_TRANSITIONS = new WeakMap<AnyNode, ReadonlySet<string>>();

/** A document's active view transition begun, its types changed — or, for
 *  null, it ended. Whether that changed what its root matches. */
export function setActiveTransition(
  doc: AnyNode,
  types: readonly string[] | null,
): boolean {
  const was = ACTIVE_TRANSITIONS.get(doc);
  if (!types) {
    ACTIVE_TRANSITIONS.delete(doc);
    return !!was;
  }
  const next = new Set(types);
  ACTIVE_TRANSITIONS.set(doc, next);
  return !was || was.size !== next.size || [...next].some((t) => !was.has(t));
}

/** Whether `:active-view-transition` matches an element — its document's
 *  root, while a view transition is active — and, given types, whether
 *  `:active-view-transition-type()` does: the transition has one of them. */
export function inActiveTransition(
  el: Element,
  types: readonly string[] | null = null,
): boolean {
  const doc = el.parent;
  let active = ACTIVE_TRANSITIONS.get(el);
  if (!active) {
    if (!doc || doc.parent || doc.type !== 'root') return false;
    if (doc instanceof ShadowRoot) return false;
    active = ACTIVE_TRANSITIONS.get(doc);
  }
  if (!active) return false;
  return !types || types.some((t) => active.has(t));
}

/** What each interest invoker shows interest in (Interest Invokers:
 *  `interestfor`), by the invoker, and how many show it in an element. */
const INTERESTS = new Map<Element, Element>();
/** Whether anything has been given an `interestfor`, by the parser or a
 *  script: until something is, no move of the pointer looks for one. */
let interestSeen = false;
export function noteInterest(): void {
  interestSeen = true;
}
export function anyInterest(): boolean {
  return interestSeen;
}
/** An invoker shows interest in `target`, or in nothing. What it showed it
 *  in before, or null. */
export function setInterest(
  invoker: Element,
  target: Element | null,
): Element | null {
  const was = INTERESTS.get(invoker) ?? null;
  if (target) INTERESTS.set(invoker, target);
  else INTERESTS.delete(invoker);
  return was;
}
/** Whether `:interest-source` matches: an invoker that shows interest. */
export function isInterestSource(el: Element): boolean {
  return INTERESTS.has(el);
}
/** Whether `:interest-target` matches: what an invoker shows interest in. */
export function isInterestTarget(el: Element): boolean {
  if (!INTERESTS.size) return false;
  for (const target of INTERESTS.values()) if (target === el) return true;
  return false;
}
/** The invokers showing interest that are in `nodes`, or whose target is. */
export function interestsIn(nodes: readonly AnyNode[]): Element[] {
  if (!INTERESTS.size) return [];
  const held = (at: AnyNode | null): boolean => {
    for (; at; at = flatlessParent(at)) if (nodes.includes(at)) return true;
    return false;
  };
  return [...INTERESTS].filter(([a, b]) => held(a) || held(b)).map(([a]) => a);
}
/** A node's parent, past a shadow root its host. */
const flatlessParent = (node: AnyNode): AnyNode | null =>
  node.parent ?? (node instanceof ShadowRoot ? node.host : null);

/** Whether `:popover-open` matches an element: one shown as a popover and
 *  not hidden or taken out of the document since. */
export function isPopoverOpen(el: Element): boolean {
  return IN_TOP_LAYER.get(el)?.kind === 'popover';
}

/** The elements that started a navigation still going on (`:navigation-
 *  source`, CSS Navigation 1): a link, a submit button, or a form with
 *  none, as the page's Navigation API has its `sourceElement`. */
const NAVIGATION_SOURCES = new WeakSet<Element>();

/** Whether `:navigation-source` matches an element. */
export function isNavigationSource(el: Element): boolean {
  return NAVIGATION_SOURCES.has(el);
}

/** An element starts being, or stops being, a navigation's source. */
export function setNavigationSource(el: Element, on: boolean): void {
  if (on) NAVIGATION_SOURCES.add(el);
  else NAVIGATION_SOURCES.delete(el);
}

/** The controls whose picker is open: a `<select>`'s menu, down, or a
 *  date input's calendar or a time input's columns. */
const PICKER_OPEN = new WeakSet<Element>();

/** A control's picker opened or shut, as its widget says (`useForms`):
 *  whether that changed what `:open` answers for it. */
export function setPickerOpen(el: Element, open: boolean): boolean {
  if (PICKER_OPEN.has(el) === open) return false;
  if (open) PICKER_OPEN.add(el);
  else PICKER_OPEN.delete(el);
  pickersOpen += open ? 1 : -1;
  return true;
}
let pickersOpen = 0;

/** Whether any control's picker is open: what a change of the tree asks
 *  before it looks for one it took out. */
export function anyPickerOpen(): boolean {
  return pickersOpen > 0;
}

/** Whether a control's picker is open (HTML's `:open`, 16.6.1): a
 *  `<select>` whose drop-down box is down, or an input whose picker is. */
export function isPickerOpen(el: Element): boolean {
  return PICKER_OPEN.has(el);
}

/** The `<input>` types with a picker here: a date, a time, a month, a week
 *  and a `datetime-local` (`date-picker.ts`). A colour well is the
 *  document's to draw, and drops nothing. */
const PICKER_INPUTS: ReadonlySet<string> = new Set([
  'date',
  'month',
  'week',
  'time',
  'datetime-local',
]);

/** Whether a control has a picker to open or shut, which `:open` and
 *  `:closed` answer for: a drop-down `<select>`, or an input HTML gives a
 *  picker that has one here (HTML 4.10.5.4, "supports a picker"). */
export function hasPicker(el: Element): boolean {
  if (isDropDown(el)) return true;
  if (el.name !== 'input') return false;
  return PICKER_INPUTS.has((el.attribs.type ?? '').trim().toLowerCase());
}

/** Whether a `<select>` is a drop-down box, which has a picker to open, and
 *  not a list box (HTML 4.10.7: a display size of 1, which one that takes
 *  many has only by a `size` of 1, whatwg/html#8189). */
/**
 * The selects whose author `appearance` is `base-select` (CSS UI 4,
 * customizable select), as the cascade worked their style out: their
 * options are the document's boxes, styled by the UA sheet's
 * `:-rx-base-select` rules, and show what they hold rather than their
 * label. Set as each select's candidates are gathered
 * (`Cascade._baseSelect`), which is before any option in it is styled.
 */
export const BASE_SELECTS = new WeakSet<Element>();

/** Those of them that are drop-downs whose `::picker(select)` is at
 *  `base-select` as well (`Cascade._baseSelect`). */
export const BASE_PICKERS = new WeakSet<Element>();

/** The select an option or an optgroup is in, whatever else is between
 *  them, as HTML finds an option's nearest ancestor select (4.10.10), where
 *  that select is a base-select one (`BASE_SELECTS`); null otherwise. */
export function baseSelectOf(el: Element): Element | null {
  let grouped = false;
  for (
    let at = el.parent as Element | null;
    at && at.type === 'tag';
    at = at.parent as Element | null
  ) {
    switch (at.name) {
      case 'select':
        return BASE_SELECTS.has(at) ? at : null;
      case 'optgroup':
        if (grouped) return null;
        grouped = true;
        break;
      case 'datalist':
      case 'option':
      case 'hr':
      case 'selectedcontent':
        return null;
    }
  }
  return null;
}

/** Whether a select is a customizable drop-down: a base-select one that
 *  is a drop-down (`BASE_SELECTS`), drawn as its button and its picker. */
export function isBaseDropDown(el: Element): boolean {
  return BASE_SELECTS.has(el) && isDropDown(el);
}

/** The customizable list box an option is in, whose options take the focus
 *  and which takes none itself; null where it is in none. */
export function baseListBoxOf(option: Element): Element | null {
  const select = baseSelectOf(option);
  return select && !isDropDown(select) ? select : null;
}

/** Whether an element a customizable drop-down holds is in its picker: any
 *  but its button, `select > button:first-child`, and what is in that. */
export function inPicker(select: Element, el: Element | null): boolean {
  for (let at = el; at; at = at.parent as Element | null) {
    if (at.parent !== select) continue;
    return !(
      tagOf(at) === 'button' &&
      select.children.find((child) => child instanceof Element) === at
    );
  }
  return false;
}

export function isDropDown(el: Element): boolean {
  if (el.name !== 'select') return false;
  const size = el.attribs.size;
  if (el.attribs.multiple !== undefined) return parseInt(size ?? '', 10) === 1;
  return size === undefined || !(parseInt(size, 10) > 1);
}

/** What a page's scripts set a media element's `muted` to, from the first
 *  time they do; the `muted` attribute only starts it (HTML 4.8.11.12). */
const MUTED = new WeakMap<Element, boolean>();

/** A media element's `muted`, as a page's script set it: whether it
 *  changed. */
export function setMuted(el: Element, muted: boolean): boolean {
  const was = isMuted(el);
  MUTED.set(el, muted);
  return was !== muted;
}

/** Whether an `<audio>` or a `<video>` is muted (`:muted`, Selectors 4,
 *  12.3): what a script set, or its `muted` attribute. */
export function isMuted(el: Element): boolean {
  if (el.name !== 'video' && el.name !== 'audio') return false;
  return MUTED.get(el) ?? el.attribs.muted !== undefined;
}

/** What a page's scripts made a media element's `paused`: `play()`,
 *  `pause()` and `load()` (HTML 4.8.11.8). */
const PAUSED = new WeakMap<Element, boolean>();

/** A media element's `paused`, as a page's script set it: whether it
 *  changed. */
export function setPaused(el: Element, paused: boolean): boolean {
  const was = isPaused(el);
  PAUSED.set(el, paused);
  return was !== paused;
}

/** Whether an `<audio>` or a `<video>` is paused (`:paused`, Selectors 4,
 *  12.2): what a script made it, or paused but for one with `autoplay`,
 *  which the player plays from the start. Not a media element: neither
 *  `:paused` nor `:playing`. */
export function isPaused(el: Element): boolean | null {
  if (el.name !== 'video' && el.name !== 'audio') return null;
  return PAUSED.get(el) ?? el.attribs.autoplay === undefined;
}

/** What a page's media element is doing as it loads and plays (HTML
 *  4.8.11.6, 4.8.11.9): seeking, buffering — playing with too little to
 *  go on — and stalled, buffering with nothing arriving. */
export type MediaFlag = 'seeking' | 'buffering' | 'stalled';
const MEDIA_FLAGS = new WeakMap<Element, Set<MediaFlag>>();

/** One of a media element's flags, as its page's script engine worked it
 *  out: whether it changed. */
export function setMediaFlag(
  el: Element,
  flag: MediaFlag,
  on: boolean,
): boolean {
  let flags = MEDIA_FLAGS.get(el);
  if (!flags) {
    if (!on) return false;
    flags = new Set();
    MEDIA_FLAGS.set(el, flags);
  }
  if (flags.has(flag) === on) return false;
  if (on) flags.add(flag);
  else flags.delete(flag);
  return true;
}

/** Whether a media element is seeking, buffering or stalled
 *  (`:seeking`, `:buffering`, `:stalled`, Selectors 4, 12.2): none of
 *  them where nothing loads it. */
export function hasMediaFlag(el: Element, flag: MediaFlag): boolean {
  return MEDIA_FLAGS.get(el)?.has(flag) ?? false;
}

/** Whether an element is in its document's top layer, as either. */
export function inTopLayer(el: Element): boolean {
  return IN_TOP_LAYER.has(el);
}

/** What `:hover`, `:active` and `:focus-within` pass on to from an element
 *  they match: its parent in the flat tree, but for an element in the top
 *  layer, which passes them on to nothing around it, as Chrome and WebKit
 *  match them (WPT's hover-toplayer, active-toplayer and
 *  focus-within-toplayer tests). What an open picker of a customizable
 *  drop-down holds is in the top layer with it, so an option passes none
 *  on to its select. */
export function userActionParentOf(el: Element): Element | null {
  if (IN_TOP_LAYER.has(el)) return null;
  const up = flatParentOf(el);
  return up &&
    pickersOpen > 0 &&
    PICKER_OPEN.has(up) &&
    isBaseDropDown(up) &&
    inPicker(up, el)
    ? null
    : up;
}

/** Where an element went into its document's top layer: a later one is
 *  drawn over an earlier one. 0 for one that is in none. */
export function topLayerOrder(el: Element): number {
  return IN_TOP_LAYER.get(el)?.order ?? LEFT_TOP_LAYER.get(el) ?? 0;
}

/** Where an element that has left its document's top layer was in it: one
 *  whose `overlay` a transition holds at `auto` is still drawn there, in
 *  its place, until the transition ends (CSS Position 4, 3.2; HTML's
 *  "request an element to be removed from the top layer"). */
const LEFT_TOP_LAYER = new WeakMap<Element, number>();

/** The elements of a document's top layer, first in first, by any node of
 *  the document — none for one with an empty layer. */
export function topLayerOf(node: AnyNode): readonly Element[] {
  return TOP_LAYERS.get(topOf(node)) ?? NO_ELEMENTS;
}

/**
 * Whether a modal dialog blocks an element (HTML 6.3, "blocked by a modal
 * dialog"): its document has one in its top layer, and the element is not
 * in the last of them, in the flat tree. Such an element is inert — no
 * focusable area, and nothing a press reaches.
 */
export function blockedByModal(el: Element): boolean {
  const blocker = modalBlockerOf(el);
  if (!blocker) return false;
  for (let at: Element | null = el; at; at = flatParentOf(at)) {
    if (at === blocker) return false;
  }
  return true;
}

/** What blocks the document a node is in (HTML 6.3): the last modal dialog
 *  or fullscreen element in its top layer, a popover in it blocking
 *  nothing — what is outside a fullscreen element is inert, as Blink and
 *  Gecko have it (WPT's inert-with-fullscreen-element). Null where none
 *  does. */
export function modalBlockerOf(node: AnyNode): Element | null {
  const layer = topLayerOf(node);
  for (let i = layer.length - 1; i >= 0; i -= 1) {
    if (isModal(layer[i]) || isFullscreen(layer[i])) return layer[i];
  }
  return null;
}

/** The elements in a top layer that are `node` or in it, which its
 *  removal from the document takes out of the layer (HTML 4.11.4, the
 *  dialog's removing steps): the layer of the document `node` is in, or
 *  the one it was taken out of. */
export function topLayerIn(
  node: AnyNode,
  layer: readonly Element[] = topLayerOf(node),
): Element[] {
  if (!layer.length) return [];
  return layer.filter((el) => {
    for (let at: AnyNode | null = el as AnyNode; at;) {
      if (at === node) return true;
      at = at.parent ?? (at instanceof ShadowRoot ? at.host : null);
    }
    return false;
  });
}

/** The documents whose autofocus is done with (HTML 6.6.5, the "autofocus
 *  processed flag"), as a dialog's focusing steps set it: what the realm's
 *  flush asks of its host, and `<Html>`'s own autofocus of a control asks
 *  here. */
const AUTOFOCUS_PROCESSED = new WeakSet<AnyNode>();

/** Set a document's autofocus processed flag. */
export function setAutofocusProcessed(doc: AnyNode): void {
  AUTOFOCUS_PROCESSED.add(doc);
}

/** Whether a document's autofocus processed flag is set. */
export function autofocusProcessed(doc: AnyNode): boolean {
  return AUTOFOCUS_PROCESSED.has(doc);
}

/**
 * Whether `:defined` matches an element (HTML 4.16.3): an element whose
 * custom element state is "uncustomized" or "custom". One whose name is a
 * custom element's, or that was given an `is`, is "undefined" until a
 * definition upgrades it, and with no scripts, which define nothing, it
 * stays so, as a browser with scripting off has it.
 */
export function isDefinedElement(el: Element): boolean {
  if (CUSTOMIZED.has(el)) return true;
  // made in another namespace, or none (`''`): never a custom element
  if (isForeign(el)) return true;
  // by its local name, which a prefix is no part of
  const name = el.namespace === undefined ? el.name : localNameOf(el);
  return !(isCustomElementName(name) || isValueOf(el) !== undefined);
}
export const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

/** Each custom element's states, as its `ElementInternals.states` has them
 *  in the page's realm: what `:state()` reads. */
const CUSTOM_STATES = new WeakMap<Element, ReadonlySet<string>>();

/** A custom element's states now: whether they changed. */
export function setCustomStates(
  el: Element,
  names: readonly string[],
): boolean {
  const was = CUSTOM_STATES.get(el);
  if (was?.size === names.length && names.every((name) => was.has(name))) {
    return false;
  }
  if (!was && !names.length) return false;
  CUSTOM_STATES.set(el, new Set(names));
  return true;
}

/** Whether `:state(name)` matches an element. */
export function hasCustomState(el: Element, name: string): boolean {
  return CUSTOM_STATES.get(el)?.has(name) ?? false;
}

/** The clonable shadow roots of a node, and of what it holds, copied to a
 *  copy of it (DOM 4.4, "clone a node", step 7). */
function copyShadows(node: AnyNode, copy: AnyNode, deep: boolean): void {
  if (node instanceof Element && copy instanceof Element) {
    const root = shadowRootOf(node);
    const made =
      root?.clonable && !shadowRootOf(copy)
        ? attachShadow(copy, {
            mode: root.mode,
            delegatesFocus: root.delegatesFocus,
            clonable: root.clonable,
            serializable: root.serializable,
            slotAssignment: root.slotAssignment,
          })
        : null;
    if (root && made) {
      made.registryNull = root.registryNull;
      for (const kid of root.children) {
        const inner = kid.cloneNode(true) as ChildNode;
        copyShadows(kid, inner, true);
        putNode(made, inner, null);
      }
    }
  }
  if (!deep) return;
  const from = (node as { children?: AnyNode[] }).children ?? [];
  const to = (copy as { children?: AnyNode[] }).children ?? [];
  for (let i = 0; i < from.length && i < to.length; i += 1) {
    copyShadows(from[i], to[i], true);
  }
}

/**
 * Attach a shadow root to `host` (DOM 4.9, `attachShadow()`), for an
 * application building one itself: fill it with `appendChild` and call
 * `refresh()`. Null where the element cannot host one or already does —
 * where a browser would throw.
 */
export function attachShadow(
  host: Element,
  init: {
    mode: ShadowRootMode;
    delegatesFocus?: boolean;
    clonable?: boolean;
    serializable?: boolean;
    slotAssignment?: 'named' | 'manual';
    /** Its local name, where a prefix may be in its name. */
    localName?: string;
  },
): ShadowRoot | null {
  if (SHADOW_ROOTS.has(host) || !canHostShadow(host, init.localName)) {
    return null;
  }
  const root = new ShadowRoot(host, init.mode, init.delegatesFocus ?? false);
  root.slotAssignment = init.slotAssignment ?? 'named';
  root.clonable = !!init.clonable;
  root.serializable = !!init.serializable;
  SHADOW_ROOTS.set(host, root);
  treesChanged();
  return root;
}

/** A `shadowrootmode` attribute's state: its keyword, ASCII
 *  case-insensitively, or null for none. */
function shadowRootMode(value: string | undefined): ShadowRootMode | null {
  if (value === undefined) return null;
  const mode = value.toLowerCase();
  return mode === 'open' || mode === 'closed' ? mode : null;
}

/** The slot a light child of a host is assigned to, or null: where its
 *  parent hosts no shadow tree, or no slot of it takes the child. */
export function assignedSlot(node: ChildNode): Element | null {
  const parent = node.parent;
  if (!isElement(parent)) return null;
  const shadow = SHADOW_ROOTS.get(parent);
  return shadow ? shadow.slotOf(node) : null;
}

/** Whether a slot of a shadow tree has anything assigned to it, after
 *  flattening: a slot assigned to it counts by what it has, assigned or
 *  its fallback (DOM 4.2.2.3, "find flattened slottables"). */
export function hasSlotted(slot: Element, nested = false): boolean {
  const root = shadowRootAround(slot);
  // a `<slot>` outside a shadow tree is no slot, and assigned as it is
  if (!root) return nested;
  const assigned = root.assignedTo(slot);
  const nodes = assigned.length || !nested ? assigned : slot.children;
  for (const node of nodes) {
    if (!isElement(node) || node.name !== 'slot') {
      if (isElement(node) || node.type === 'text') return true;
    } else if (hasSlotted(node, true)) return true;
  }
  return false;
}

/**
 * The slots whose `:has-slotted` a change may have turned: every one of a
 * shadow tree whose host's children, `slot` attributes or own slots moved, a
 * slot whose fallback did, and each slot of a tree further in that one of
 * them is assigned to, which counts what it has (`hasSlotted`).
 */
export function slotsReached(change: HtmlChange, into: Set<Element>): void {
  const add = (slot: Element | null): void => {
    for (let at = slot; at && !into.has(at); at = assignedSlot(at)) {
      into.add(at);
    }
  };
  const all = (root: ShadowRoot | null | undefined): void => {
    if (root) for (const slot of root.assignment().keys()) add(slot);
  };
  const target = change.target as AnyNode;
  const around =
    target instanceof ShadowRoot ? target : shadowRootAround(target);
  if (change.type === 'attributes') {
    if (change.attributeName === 'name') all(around);
    if (change.attributeName !== 'slot') return;
    const host = target.parent;
    if (isElement(host)) all(shadowRootOf(host));
    return;
  }
  if (change.type !== 'childList' && change.type !== 'shadowRoot') return;
  all(around);
  if (isElement(target)) all(shadowRootOf(target));
}

/**
 * Whether `el` matches `:focus` with `focused` holding the focus: it is that
 * element, or a shadow host whose shadow tree holds it, however deep — a
 * shadow-including ancestor by way of hosts alone (HTML 6.6.5, "has the
 * focus", and CSS Scoping 1's `:focus` on a host). A slotted element holds
 * the focus for no host it is slotted into.
 */
export function matchesFocus(el: Element, focused: Element | null): boolean {
  if (!focused) return false;
  if (el === focused) return true;
  if (!SHADOW_ROOTS.has(el)) return false;
  for (let root = shadowRootAround(focused); root;) {
    if (root.host === el) return true;
    root = shadowRootAround(root.host);
  }
  return false;
}

/** The shadow root whose tree `node` is in, or null for the document's. */
export function shadowRootAround(node: AnyNode): ShadowRoot | null {
  for (let at = node.parent; at; at = at.parent) {
    if (at instanceof ShadowRoot) return at;
  }
  return null;
}

/**
 * What a node's boxes are made of — its children in the flat tree (CSS
 * Scoping 1, 2.2): a host's shadow tree, in place of its own children; in
 * a `<slot>` of a shadow tree, the light children assigned to it, or its
 * own where none is, its fallback; everywhere else the node's children.
 */
export function flatChildrenOf(node: AnyNode): readonly ChildNode[] {
  if (!isElement(node)) return childrenOf(node);
  const shadow = SHADOW_ROOTS.get(node);
  if (shadow) return shadow.children;
  if (node.name === 'slot') {
    const root = shadowRootAround(node);
    if (root) {
      const assigned = root.assignedTo(node);
      if (assigned.length) return assigned;
    }
  }
  return node.children;
}

/**
 * A node's parent in the flat tree: the host for the top of a shadow
 * tree, the slot a light child of a host is assigned to, and else its
 * parent element. Null at the top of the document, and for a light child
 * no slot takes, which is in no box — and so what a style inherits from,
 * where a pointer's hover reaches and where the focus is within.
 */
export function flatParentOf(node: ChildNode): Element | null {
  const parent = node.parent;
  if (!parent) return null;
  if (parent instanceof ShadowRoot) return parent.host;
  if (!isElement(parent)) return null;
  const shadow = SHADOW_ROOTS.get(parent);
  return shadow ? shadow.slotOf(node) : parent;
}

// --- the streaming source --------------------------------------------------

/** What the document told the host about itself while parsing — none of
 *  it from inside a `<template>`, whose content is inert. */
export interface DocumentFacts {
  /** `<style>` text and `<link rel=stylesheet>` hrefs, in document order —
   *  order is the cascade's tie-breaker, so it is data, not a detail. The
   *  document's alone: a shadow tree's style it and nothing else
   *  (`shadows`). */
  sheets: SheetRef[];
  /** Every shadow tree, in the order the scan meets them, a host's before
   *  those in its own, with its sheets in its order and what it adopted
   *  after them: what each styles is in it (CSS Scoping 1, 3.2). */
  shadows: { root: ShadowRoot; sheets: SheetRef[] }[];
  /** Every `<script>`, for the seam. Never parsed and never evaluated. */
  scripts: Element[];
  /** Elements with a resource to fetch — `<img>`, and `<link>` above, a
   *  sheet's preload among them (`isStylePreload`) — in shadow trees as
   *  well as in the document. */
  resources: Element[];
  /** The `<img>`s whose image is chosen rather than named — a `srcset`, or
   *  a `<picture>` around them — which are asked for once the viewport
   *  they are chosen for is known (`srcset.ts`), and not with `resources`. */
  pictures: Element[];
  /** The `<style>`s whose text the document's policies refused, with that
   *  text: no sheet, and each hears `error` (`HtmlViewNode._tellSheets`). */
  refusedSheets: { element: Element; text: string }[];
  /** `<title>`, when the document had one. */
  title: string | null;
  /** The `content` of each `<meta name="color-scheme">`, in tree order: the
   *  page's supported colour schemes are the first that is a `color-scheme`
   *  value (HTML 4.2.5.4). */
  schemes: string[];
  /** The first `<base>` with an `href`, as written: the document's base URL
   *  wherever in the document it stands (HTML 2.5.3). */
  base: string | null;
  /** Every inline drawing, an `<svg>` in no other, in the document's tree:
   *  what one names by an id — a sprite's symbol, a gradient — may come in
   *  a stream's later chunk (`HtmlViewNode._parsedChanges`). */
  drawings: Element[];
}

export type SheetRef = (
  | { kind: 'inline'; text: string; element: Element }
  | { kind: 'link'; href: string; element: Element }
) & {
  /** The conditions its `media` attribute puts the whole sheet under, as
   *  an `@import`'s media queries do: null where it has none, or one that
   *  always holds. */
  media: MediaCondition[] | null;
  /** A sheet its tree adopted, which no element is: `element` is the
   *  tree's host, or the document's root. */
  constructed?: boolean;
};

/**
 * A document being parsed. Feed it source; read `document` at any time.
 *
 * `write` is append-only by design: handed a `source` that starts with what
 * was already written, it writes the delta and the existing nodes keep their
 * identity — which is what lets the box tree, the computed styles and the
 * laid-out lines above it survive a streaming append. A `source` that is not
 * an extension resets the parser, because a mid-document edit can change the
 * tree arbitrarily and pretending otherwise is how a streaming renderer
 * shows a document nobody wrote.
 *
 * That delta is available only until the source says it is `complete`: an
 * ended parse cannot be extended, so every later change re-parses. A caller
 * that wants the append path — a stream, a `<Markdown partial>` — keeps
 * `complete` false until the last chunk, which is what the flag is for.
 *
 * Where it `yields`, the parse stops after the end tag of each script that
 * blocks the parser (`blocksParser`) and waits there — `held` — until the
 * host has run it and says to go on (`resume`), as HTML's parser waits for
 * a parser-blocking script (13.2.6.4.8). What the script writes with
 * `document.write` meanwhile goes into the input stream at the insertion
 * point, straight after the script and after what it wrote before, and is
 * parsed there and then (`write`). The source is handed to the parser a
 * piece at a time, each ending with the `>` of a `</script` (`pieceEnd`),
 * so the parser has read no further than the script it stops at: the rest
 * is not in the tree yet, which is what a script that runs there sees.
 */
export class HtmlSource {
  /** The tree, live: it grows as chunks are written. */
  document: Document;
  /** Bumped whenever the tree changed — the styler's cache key. */
  revision = 0;
  /** True once `end()` has been called and the tree is final. */
  complete = false;
  /** Whether the host runs the document's scripts: the scan then skips
   *  what a `<noscript>` holds. Set with `setScripting`, which scans again. */
  scripting = false;
  /** Whether the parse waits at each script that blocks the parser until
   *  the host has run it (see the class). Set with `setYields`. */
  yields = false;
  /** The script the parse waits at: closed, and not yet run. */
  held: Element | null = null;

  private _parser: Parser;
  private _handler: TreeHandler;
  private _written = '';
  private _facts: ScannedFacts = freshFacts();
  /** Whether `document` is a tree handed over (`adopt`), which nothing is
   *  written to here. */
  private _adopted = false;
  /** Where the parse yields: the source as the input stream has it, how far
   *  into it the parser has read, and whether the source given has ended
   *  (`complete`), which the parse does once it has read all of it. */
  private _input = '';
  private _inputAt = 0;
  private _ending = false;
  /** What `document.write` put in the input stream that the parser has
   *  not read yet, ahead of the rest of `_input`, and the insertion point
   *  in it: where what the script writes next goes (HTML 13.2.4.3). */
  private _ahead = '';
  private _insertion = 0;
  /** A script that blocks the parser, which what the held one wrote closed:
   *  it is held next, before the parse goes on (HTML's "pending
   *  parsing-blocking script"). */
  private _pending: Element | null = null;
  /** The script that blocks the parser the last `_feed` stopped after. */
  private _stopped: Element | null = null;
  /** What the parser made since `takeMade` was last asked, from the first
   *  script it waited at on: null before it. */
  private _made: ChildNode[] | null = null;
  /** What the parser replaced selectedcontent elements' children with
   *  alongside `_made` (`takeReplaced`). */
  private _replaced: ParsedReplace[] = [];
  /** What the chunks written since `takeAppended` was last asked did to the
   *  tree (`ParseRecord`), or null where that cannot be said: a source that
   *  was not an extension of the one before, a tree handed over, a parse
   *  that yields to its scripts — and the first chunk, which is the whole
   *  document, not worth recording node by node. */
  private _record: ParseRecord | null = null;
  /** The source and the type `setXml` last read, where the document is XML:
   *  what a render that changed neither is told by. */
  private _xml: { source: string; type: string } | null = null;
  /** The scan of the tree as it was where the record's `factsAt` says, which
   *  a scan of what was put in since extends (`_extendFacts`). */
  private _factsBefore: ScannedFacts | null = null;
  /** The record `takeAppended` last took, which the scan after it still
   *  extends its scan by (`_extendFacts`): null once anything else is
   *  written. */
  private _taken: ParseRecord | null = null;

  /** Whether a source is parsed as a document whatever it starts with
   *  (`setDocument`), and whether its declarative shadow roots attach. */
  private _asDocument = false;
  private _declarative = true;

  constructor() {
    const { parser, handler } = createParser();
    handler.marksSheets = true;
    this._parser = parser;
    this._handler = handler;
    this.document = handler.root;
  }

  /** What constructs the page's custom elements as the parse meets their
   *  start tags, which it asks only as it reads on past a script or reads
   *  what one writes: a stream's chunk is read in `<Html>`'s render, where
   *  no page code may run, and its custom elements are upgraded after. */
  set custom(custom: ParserCustom | null) {
    this._handler.custom = custom;
  }

  /** `read` with the page's custom elements constructed as the parse meets
   *  them (`custom`), for a parse that a page's op drives: a frame's
   *  document a script opened and writes into (`DomHost._frameWrite`). */
  constructing<T>(read: () => T): T {
    return this._constructing(read);
  }

  /** `read` with the page's custom elements constructed as the parse meets
   *  them (`custom`). */
  private _constructing<T>(read: () => T): T {
    const handler = this._handler;
    const was = handler.constructs;
    handler.constructs = !!handler.custom;
    try {
      return read();
    } finally {
      handler.constructs = was;
    }
  }

  /** Wait at the scripts that block the parser, or not. Turned off while
   *  the parse waits, it reads on to the end of what it has without
   *  stopping. True where the tree changed. */
  setYields(on: boolean): boolean {
    if (on === this.yields) return false;
    this.yields = on;
    if (on || this._adopted) return false;
    this._record = null;
    this._taken = null;
    // what is left of the input stream, read as one
    this.held = null;
    this._pending = null;
    this._made = null;
    this._handler.inserted = null;
    this._handler.replaced = null;
    if (this._xml) (this._handler as unknown as XmlHandler).stops = null;
    let read = false;
    if (this._xml && !this.complete) {
      this._parser.resume();
      read = true;
    }
    if (this._ahead) {
      this._parser.write(this._ahead);
      this._ahead = '';
      read = true;
    }
    if (this._inputAt < this._input.length) {
      this._parser.write(this._input.slice(this._inputAt));
      read = true;
    }
    this._input = '';
    this._inputAt = 0;
    if (this._ending && !this.complete) {
      this._parser.end();
      this.complete = true;
      read = true;
    }
    if (read) this._changed();
    return read;
  }

  /** Set the whole source. Appends when it can — an extension of what was
   *  written, into a parser that has not been ended — and re-parses when it
   *  cannot. */
  setSource(source: string, complete: boolean): boolean {
    if (this._xml) {
      this._xml = null;
      this.reset();
    }
    if (this.yields) {
      this._record = null;
      this._taken = null;
      return this._setYielding(source, complete);
    }
    let changed = false;
    if (this._adopted) {
      // a source after a tree handed over is a document of its own
      this._adopted = false;
      this.reset();
      this._parser.write(source);
      this._written = source;
      changed = true;
    } else if (source === this._written) {
      changed = false;
    } else if (!this.complete && source.startsWith(this._written)) {
      // The append path is open only while the parser is. `end()` runs the
      // tokenizer's EOF, and htmlparser2 answers any later chunk with
      // `.write() after done!`, so a completed parse re-parses like any other
      // edit. Without the guard the failure landed far from its cause: `<Html
      // partial={false}>` passes `complete` on *every* render, so whether an
      // edit crashed depended on the caret — one in the middle of the document
      // is not a prefix and took the reset path, one at the end was a prefix,
      // took this branch, and threw inside the reconciler's commit.
      //
      // What the chunk does to the tree is recorded where there is a tree
      // to say it of (`takeAppended`): a stream's chunk is told as the
      // nodes it put in and the texts it wrote on to, and restyles and
      // builds what those reach.
      if (this._written) this._recordInto();
      else {
        this._record = null;
        this._taken = null;
      }
      this._parser.write(source.slice(this._written.length));
      this._written = source;
      changed = true;
    } else {
      this.reset();
      this._parser.write(source);
      this._written = source;
      changed = true;
    }
    if (complete && !this.complete) {
      this._parser.end();
      this.complete = true;
      changed = true;
    }
    this._handler.recording = null;
    if (changed) this._changed();
    return changed;
  }

  /**
   * Set the whole source of a document served as XML (`isXmlType`), read by
   * XML's rules (XML 1.0, HTML 13.4) rather than HTML's. Nothing of it is read
   * until it has all come: what is wrong with a document decides what it is,
   * and that may be its last byte. A document that is not well-formed is the
   * error and nothing of it, as Firefox shows it, and runs nothing. Read
   * once to know that, it is the tree where the parse waits for nothing, and
   * where a host runs its scripts and one of them blocks the parser it is
   * read again as `yields` has it, each one running where the parser met it
   * and seeing what came before it and no more.
   */
  setXml(source: string, type: string, complete: boolean): boolean {
    if (this._xml?.source === source && this._xml.type === type) return false;
    if (!complete) {
      const was = !!this._xml;
      return this.setSource('', false) || was;
    }
    const read = xmlTree(source);
    const blocks =
      read.wellFormed &&
      this.yields &&
      read.kids.some((kid) => holdsBlockingScript(kid, this.scripting));
    if (blocks) {
      this.reset(true);
      this._xml = { source, type };
      markXmlDocument(this.document, type);
      this._input = read.text;
      this._ending = true;
      this._readOn();
      this._changed();
      return true;
    }
    const kids = read.wellFormed ? read.kids : [parserError()];
    const document = new DomDocument(kids);
    for (const kid of kids) kid.parent = document;
    markXmlDocument(document, type);
    this.adopt(document);
    this._xml = { source, type };
    return true;
  }

  /** Record what the parser does to the tree from here on, into the record
   *  `takeAppended` has yet to take, or a new one. */
  private _recordInto(): void {
    if (!this._record) {
      this._taken = null;
      this._record = {
        added: [],
        addedSet: new Set(),
        grown: [],
        grownSet: new Set(),
        attributes: [],
        unknown: false,
        factsAt: 0,
        grownAt: 0,
      };
      // the scan of the tree the record begins on, where it is current
      this._factsBefore =
        this._facts.scanned === this.revision ? this._facts : null;
    }
    this._handler.recording = this._record;
  }

  /**
   * What the chunks written since this was last asked did to the tree, as
   * the change records an application's `refresh` is told (`HtmlChange`):
   * a `childList` for each node already in the tree that the parser put
   * nodes in — at its end, which is the only place the parser puts them —
   * a `characterData` for each text it wrote on to, and an `attributes`
   * for what a second `<html>` or `<body>` set on the first. Null where it
   * cannot be said: the source was not an extension of the one before, the
   * parse yields to its scripts, or a chunk did something no record says —
   * a `<body>` taking in what went before it, a shadow root attached.
   */
  takeAppended(): HtmlChange[] | null {
    const record = this._record;
    this._record = null;
    // and the scan of the tree takes it in, until the next chunk
    this._taken = record;
    if (!record || record.unknown) return null;
    const changes: HtmlChange[] = [];
    for (const { target, name, old } of record.attributes) {
      changes.push({
        type: 'attributes',
        target,
        attributeName: name,
        oldValue: old,
      });
    }
    for (const text of record.grown) {
      changes.push({ type: 'characterData', target: text });
    }
    // by the node that holds them, where that was there before: what is in
    // a node put in is in its record
    const byParent = new Map<ParentNode, ChildNode[]>();
    for (const node of record.added) {
      const parent = node.parent;
      if (!parent) return null;
      if (record.addedSet.has(parent as ChildNode)) continue;
      const nodes = byParent.get(parent);
      if (nodes) nodes.push(node);
      else byParent.set(parent, [node]);
    }
    for (const [parent, nodes] of byParent) {
      // each the run at its holder's end, in order, as the parser put it
      const kids = parent.children;
      const at = kids.length - nodes.length;
      if (at < 0 || nodes.some((node, i) => kids[at + i] !== node)) return null;
      changes.push({
        type: 'childList',
        target: parent,
        addedNodes: nodes,
        removedNodes: [],
      });
    }
    return changes;
  }

  /** `setSource` where the parse yields: the source is the input stream's,
   *  read on from where the parser is to the next script it waits at. */
  private _setYielding(source: string, complete: boolean): boolean {
    let changed = false;
    if (this._adopted) {
      this._adopted = false;
      this.reset();
      this._input = source;
      changed = true;
    } else if (source === this._written) {
      // the same source, which may have ended since
    } else if (!this.complete && source.startsWith(this._written)) {
      // more of a stream, after whatever the parser has yet to read
      this._input += source.slice(this._written.length);
    } else {
      this.reset();
      this._input = source;
      changed = true;
    }
    this._written = source;
    if (complete) this._ending = true;
    if (!this.held && !this.complete && this._readOn()) changed = true;
    if (changed) this._changed();
    return changed;
  }

  /**
   * Read on from where the parser is: what was written ahead of the source,
   * then the source, a piece at a time, stopping after the end tag of a
   * script that blocks the parser — which is then `held` — and ending the
   * parse where the source has ended and all of it is read. True where it
   * read anything.
   */
  private _readOn(): boolean {
    if (this._xml) return this._readOnXml();
    let read = false;
    if (this._ahead) {
      const at = this._feed(this._ahead, 0, this._ahead.length, true);
      if (at > 0) read = true;
      this._ahead = this._ahead.slice(at);
      if (this._hold()) return true;
      // a tail that may start a `</script` the source goes on with: put in
      // front of the source, where the two can be read as one
      if (this._ahead) {
        this._input = this._ahead + this._input.slice(this._inputAt);
        this._inputAt = 0;
        this._ahead = '';
      }
    }
    const from = this._inputAt;
    this._inputAt = this._feed(
      this._input,
      from,
      this._input.length,
      !this._ending,
    );
    if (this._inputAt > from) read = true;
    if (this._hold()) return true;
    if (this._ending && this._inputAt === this._input.length) {
      this._parser.end();
      this.complete = true;
      this._input = '';
      this._inputAt = 0;
      read = true;
    }
    return read;
  }

  /** `_readOn` in an XML document, which has no `document.write` to read
   *  around: the parser pauses itself at the script (`XmlHandler.stops`),
   *  self-closed or not, so nothing cuts the input up to stop at one. */
  private _readOnXml(): boolean {
    this._stopped = null;
    (this._handler as unknown as XmlHandler).stops = (el) => {
      if (!blocksParser(el, this.scripting)) return false;
      this._stopped = el;
      return true;
    };
    if (this._input) {
      const text = this._input;
      this._input = '';
      this._parser.write(text);
    } else this._parser.resume();
    if (this._hold()) return true;
    this._parser.end();
    this.complete = true;
    return true;
  }

  /** Hold the script the last `_feed` stopped after, where it did: what
   *  it writes goes in before anything the parser has yet to read. */
  private _hold(): boolean {
    const stopped = this._stopped;
    if (!stopped) return false;
    this._stopped = null;
    this.held = stopped;
    this._insertion = 0;
    if (!this._made) {
      this._made = [];
      this._handler.inserted = this._made;
      this._handler.replaced = this._replaced = [];
    }
    return true;
  }

  /**
   * Hand `text` from `from` up to `to` to the parser, a piece at a time
   * (`pieceEnd`), stopping after a piece whose `</script>` closed a script
   * that blocks the parser (`_stopped`). `more` where the input goes on
   * past `to`, so that a `</script` cut at `to` waits for the rest of it.
   * Answers how far it read.
   */
  private _feed(text: string, from: number, to: number, more: boolean): number {
    let at = from;
    while (at < to) {
      const end = pieceEnd(text, at, to, more);
      if (end <= at) break;
      this._handler.closedScript = null;
      this._parser.write(text.slice(at, end));
      at = end;
      const closed = this._handler.closedScript;
      if (closed && blocksParser(closed, this.scripting)) {
        this._stopped = closed;
        break;
      }
    }
    return at;
  }

  /**
   * `document.write` from the script the parse waits at: `markup` goes
   * into the input stream at the insertion point and is parsed up to it
   * (HTML 8.4.3, "document write steps"), unless a script that blocks the
   * parser was written before it — and that stops the parse here too,
   * held next (`_pending`), before what was written after it, which waits.
   * An inline script it writes is run there and then, by `run`, as HTML's
   * parser runs one at a script nesting level above one (13.2.6.4.8, and
   * "prepare the script element"'s "immediately execute"), and may write
   * in its turn, at the insertion point just after it (`_nested`). False
   * where the parse does not wait at `script`, and the caller writes
   * another way.
   */
  write(
    script: Element,
    markup: string,
    run?: (inline: Element) => void,
  ): boolean {
    if (!this.yields || this.complete) return false;
    const nested = this._nested[this._nested.length - 1];
    if (this.held !== script && nested !== script) return false;
    this._record = null;
    this._taken = null;
    const ahead = this._ahead;
    this._ahead =
      ahead.slice(0, this._insertion) + markup + ahead.slice(this._insertion);
    this._insertion += markup.length;
    if (this._pending) return true;
    for (;;) {
      const at = this._recorded(() =>
        this._constructing(() =>
          this._feed(this._ahead, 0, this._insertion, true),
        ),
      );
      if (at > 0) {
        this._ahead = this._ahead.slice(at);
        this._insertion -= at;
        this._changed();
      }
      const stopped = this._stopped;
      if (!stopped) break;
      this._stopped = null;
      if (!run || scriptUrlOf(stopped) !== null) {
        this._pending = stopped;
        break;
      }
      // the insertion point just before the next input character while it
      // runs, and where it was once it has: after what this write put in
      const rest = this._ahead.length - this._insertion;
      this._insertion = 0;
      this._nested.push(stopped);
      try {
        run(stopped);
      } finally {
        this._nested.pop();
        this._insertion = this._ahead.length - rest;
      }
      // a script it wrote that blocks the parser stops this write too
      if (this._pending || !this.yields || this.complete) break;
    }
    return true;
  }

  /** The inline scripts a `document.write` wrote that are running, the
   *  innermost last: what they write goes in at the insertion point too. */
  private _nested: Element[] = [];

  /**
   * What the parse has yet to read while it waits at a script, which a
   * speculative parse reads for what it names (HTML 13.2.7, `speculate.ts`):
   * what was written ahead of the source, then the source's `input` from
   * `from` on. A stream's chunk goes on the end of `input` while it waits,
   * and nothing else changes while it does but what the script writes, so
   * the same strings are the same input read no further. Null where it waits
   * at nothing, or reads XML, which no script writes into.
   */
  unread(): { ahead: string; input: string; from: number } | null {
    if (!this.held || this._xml) return null;
    return { ahead: this._ahead, input: this._input, from: this._inputAt };
  }

  /**
   * The script the parse waits at has run: the parse goes on, to the next
   * script it waits at — one the script wrote first — or to the end of the
   * source. True where it read anything.
   */
  resume(script: Element): boolean {
    if (this.held !== script) return false;
    this._record = null;
    this._taken = null;
    this.held = null;
    if (this._pending) {
      this.held = this._pending;
      this._pending = null;
      this._insertion = 0;
      return false;
    }
    const read = this._recorded(() => this._constructing(() => this._readOn()));
    if (read) this._changed();
    return read;
  }

  /** What the parse puts in the tree while `read` runs, recorded as a
   *  stream's chunk is (`takeAppended`): a parse that waits at a script
   *  goes on after it at the ends of what is open, and what it reads on
   *  to restyles and builds what it reaches. Apple's product pages wait
   *  at six scripts, and each styled the whole page again. */
  private _recorded<T>(read: () => T): T {
    this._recordInto();
    try {
      return read();
    } finally {
      this._handler.recording = null;
    }
  }

  /** The nodes the parser has put in the tree since this was last asked,
   *  in the order it put them there, from the first script it waited at
   *  on: what the page's mutation observers and custom elements hear of,
   *  since its scripts have run. */
  /** What the parser replaced selectedcontent elements' children with
   *  since `takeReplaced` was last asked, each placed among what
   *  `takeMade` hands over: ask it before `takeMade`. */
  takeReplaced(): readonly ParsedReplace[] {
    const replaced = this._replaced;
    this._replaced = [];
    if (this._handler.replaced) this._handler.replaced = this._replaced;
    return replaced;
  }

  takeMade(): readonly ChildNode[] {
    // what grew that no one asked for before this goes, or it is kept for
    // the parse's life (`takeGrown` is asked first where it is told)
    if (this._handler.grew.length) this._handler.grew = [];
    const made = this._made;
    if (!made?.length) return NO_NODES;
    this._made = [];
    this._handler.inserted = this._made;
    this._handler.replaced = this._replaced = [];
    return made;
  }

  /** The texts the parser flushed runs of characters into since `takeMade`
   *  was last asked, a run a record, with what each held before and its
   *  place among what `takeMade` hands over: ask it before `takeMade`. */
  takeGrown(): readonly { text: Text; old: string; at: number }[] {
    const grew = this._handler.grew;
    // and the run being read ends with what reads it
    this._handler.textRun = null;
    if (!grew.length) return grew;
    this._handler.grew = [];
    return grew;
  }

  /** Note what the parser puts in the tree from here on, for `takeMade`,
   *  where it would only from the first script it waits at: a frame's
   *  document a script opened, which a host parses into a tree of its own
   *  and tells of every node (`DomHost._frameWrite`). */
  recordMade(): void {
    if (this._made) return;
    this._made = [];
    this._handler.inserted = this._made;
    this._handler.replaced = this._replaced = [];
  }

  /** The tree grew: anything kept by the revision is stale. */
  private _changed(): void {
    this.revision += 1;
    this._facts = freshFacts();
    treesChanged();
  }

  /**
   * Draw a tree that is not parsed here: a frame's document, which the host
   * that runs the page holds and changes, telling of each change as a
   * script's is told (`touch`). Complete as it is handed over, since
   * nothing is written to it here. True where it is another tree than the
   * one drawn: what changed while nothing drew it was told to nobody.
   */
  adopt(document: Document): boolean {
    if (this._adopted && this.document === document) return false;
    this._xml = null;
    this._record = null;
    this._taken = null;
    this._parser.reset();
    this._adopted = true;
    this.document = document;
    this._written = '';
    this._unhold();
    this.complete = true;
    this.touch();
    return true;
  }

  /**
   * Parse a document handed over before any of it is read, into the tree it
   * is (`parseInto`): a frame's, whose document is its page's to reach from
   * the moment the frame shows it, and whose scripts run as its parser meets
   * them. Nothing is read until a view that draws it asks (`begin`).
   */
  readInto(
    document: Document,
    markup: string,
    srcdoc: boolean,
    partial = false,
  ): void {
    this.scripting = true;
    this.yields = true;
    this._asDocument = true;
    const { parser, handler } = createParser(this._declarative, true, document);
    parser.setScripting(true);
    parser.noQuirks = srcdoc;
    handler.marksSheets = true;
    this._parser = parser;
    this._handler = handler;
    this.document = document;
    this._written = markup;
    this._unhold();
    this._input = markup;
    this._ending = !partial;
    this.complete = false;
    this._begun = false;
    this._facts = freshFacts();
    treesChanged();
  }

  /** Whether what `readInto` was handed has begun to be read. */
  private _begun = true;

  /** Read what `readInto` was handed as far as the first script it waits
   *  at. True where it had yet to begin. */
  begin(): boolean {
    if (this._begun) return false;
    this._begun = true;
    if (!this.complete) this._readOn();
    this._changed();
    return true;
  }

  /** The views that draw the document, each asked to read what more of it
   *  came (`readMore`): one that is gone answers false. A frame's view is
   *  another as the frame gets a box, and both are there for a moment. */
  readonly readers = new Set<() => boolean>();

  /** More of a document handed over before it was all here (`readInto`),
   *  and whether it is the last: read by the view that draws it, and until
   *  one does, or while the parse waits at a script, kept. */
  more(markup: string, last: boolean): void {
    if (this.complete) return;
    this._input = this._input.slice(this._inputAt) + markup;
    this._inputAt = 0;
    this._ending = last;
    if (!this._begun || this.held) return;
    for (const read of [...this.readers]) {
      if (read()) return;
      this.readers.delete(read);
    }
  }

  /** Read what came since, as a stream's chunk is. True where it read
   *  anything. */
  readMore(): boolean {
    if (!this._begun || this.complete || this.held) return false;
    this._record = null;
    this._taken = null;
    const read = this._recorded(() => this._constructing(() => this._readOn()));
    if (read) this._changed();
    return read;
  }

  /** The parse ends where it is: a script opened the document again (HTML
   *  8.4.2, step 9, "abort a parser"), and what is left of it is read by
   *  nobody. */
  stop(): void {
    if (this.complete) return;
    this._unhold();
    this._begun = true;
    this.complete = true;
    this._changed();
  }

  /** Start over — a source that is not an extension of what was written,
   *  read as `xml` says. */
  reset(xml = false): void {
    this._record = null;
    this._taken = null;
    this._parser.reset();
    const { parser, handler } = xml
      ? createXmlParser()
      : createParser(this._declarative, this._asDocument);
    if (parser instanceof DocumentParser) parser.setScripting(this.scripting);
    handler.marksSheets = true;
    this._parser = parser;
    this._handler = handler;
    this.document = handler.root;
    this._written = '';
    this._unhold();
    this.complete = false;
    this._facts = freshFacts();
    treesChanged();
  }

  /** Nothing waited at, and no input stream of a parse that yields. */
  private _unhold(): void {
    this.held = null;
    this._pending = null;
    this._stopped = null;
    this._input = '';
    this._inputAt = 0;
    this._ending = false;
    this._ahead = '';
    this._insertion = 0;
    this._made = null;
    this._handler.inserted = null;
    this._handler.replaced = null;
  }

  /** The DOM changed under us — an app mutated it, or a stylesheet arrived
   *  and was spliced in. Anything cached on the old revision is stale.
   *  `told` where a list of what changed goes with it, and `changes` that
   *  list, which keeps the scan where none of them is a change to what it
   *  reads (`changesFacts`): a page that writes a `style` at every frame
   *  scanned YouTube's 10,000 elements at every frame. */
  touch(told = false, changes?: readonly HtmlChange[]): void {
    this._record = null;
    this._taken = null;
    const kept =
      changes && this._facts.scanned === this.revision && !changesFacts(changes)
        ? this._facts
        : null;
    this.revision += 1;
    this._facts = kept ?? freshFacts();
    if (kept) kept.scanned = this.revision;
    treesChanged();
    mutations += 1;
    if (!told) untold += 1;
  }

  /**
   * Parse a source as a document, as HTML's parser parses one, into an
   * `<html>` with its head and its body whatever it starts with, the head
   * there from the first script on: a page whose scripts run is one, as a
   * frame's and a written one are. Off, a source with no doctype and no
   * `<html>` at its start is a fragment, which the root stands in a body
   * for. Taken at the next parse from nothing, and at once where nothing has
   * been parsed. `declarative` off attaches no shadow root a template
   * declares, as `DOMParser` attaches none.
   */
  setDocument(on: boolean, declarative = true): void {
    if (on === this._asDocument && declarative === this._declarative) return;
    this._asDocument = on;
    this._declarative = declarative;
    if (!this._written && !this._input && !this._adopted && !this._xml) {
      this.reset();
    }
  }

  /** Run scripts or not: what the scan finds changes with it. True when
   *  it changed. */
  setScripting(on: boolean): boolean {
    if (on === this.scripting) return false;
    this.scripting = on;
    // and the parse, where it has yet to read anything: a `<noscript>`
    // holds text where scripts run
    if (
      this._parser instanceof DocumentParser &&
      !this._written &&
      !this._input &&
      !this._adopted
    ) {
      this._parser.setScripting(on);
    }
    this.revision += 1;
    this._facts = freshFacts();
    // a scan that walks into other elements than the one before
    this._factsBefore = null;
    return true;
  }

  /** Whether the parser has yet to meet an element's end tag. A chunk of a
   *  stream that ends inside a `<script>` leaves it in the tree holding the
   *  text written so far, which is not the script. */
  isOpen(el: Element): boolean {
    return !this.complete && this._handler.isOpen(el);
  }

  /**
   * What the document says about its own resources, scripts and stylesheets.
   * One pass, memoized against `revision`, because all three consumers ask
   * on the same tick and a document of any size is not worth walking thrice.
   */
  facts(): DocumentFacts {
    if (this._facts.scanned === this.revision) return this._facts;
    // a `<style>`'s text asked of the document's Content Security Policy
    // as the scan meets it (`setStyleGate`)
    const outer = scanGate;
    scanGate = STYLE_GATES.get(this.document) ?? null;
    try {
      return this._scanFacts();
    } finally {
      scanGate = outer;
    }
  }

  private _scanFacts(): DocumentFacts {
    const extended = this._extendFacts();
    if (extended) {
      this._facts = extended;
      return extended;
    }
    const facts = freshFacts();
    facts.scanned = this.revision;
    facts.scripting = this.scripting;
    // The document's tree, then each shadow tree as the walk meets its
    // host: a sheet is its own tree's, and a `<title>` or a `<base>` in a
    // shadow tree is not the document's, which a browser looks for in the
    // document's tree alone.
    const trees: { root: ParentNode; sheets: SheetRef[] }[] = [
      { root: this.document, sheets: facts.sheets },
    ];
    // what the document's prolog links, ahead of all it holds: an XML
    // document's parser's, or one a script put before an HTML document's
    // root, which HTML's parser never makes
    scanElements(
      facts,
      instructionSheets(this.document),
      facts.sheets,
      false,
      null,
    );
    for (let i = 0; i < trees.length; i += 1) {
      const { root, sheets } = trees[i];
      const shadow = root instanceof ShadowRoot;
      // Not into a `<template>`: its content is an inert fragment (HTML
      // 4.12.3), out of the document until a script stamps it in, which
      // here none does. A sheet in it styles nothing, an image in it loads
      // nothing, a script in it runs nothing, and its `<title>` and
      // `<base>` are not the document's. Nor into a `<noscript>` where the
      // host runs scripts, which is drawn as nothing then.
      scanElements(
        facts,
        elementsIn(
          root,
          this.scripting ? NON_RENDERED_SCRIPTING : NON_RENDERED,
        ),
        sheets,
        shadow,
        trees,
      );
      const element =
        root instanceof ShadowRoot
          ? root.host
          : root.children.find((n): n is Element => isElement(n));
      const adopted = element && adoptedBy(root as ShadowRoot | Document);
      for (const { text } of adopted || []) {
        sheets.push({
          kind: 'inline',
          text,
          element: element!,
          media: null,
          constructed: true,
        });
      }
    }
    this._facts = facts;
    // and a chunk recorded after it extends it
    const record = this._record ?? this._taken;
    if (record) {
      record.factsAt = record.added.length;
      record.grownAt = record.grown.length;
      this._factsBefore = facts;
    }
    return facts;
  }

  /**
   * The scan of the tree after what a stream's chunks put in, from the
   * scan before them (`_factsBefore`) and a scan of what they put in
   * alone: the parser puts each element in after every element already in
   * the tree, so what each list gains comes at its end. Null where the
   * whole tree is to be scanned: there is no scan before, a sheet or the
   * title was written on to, or something went into a shadow tree. Every
   * chunk of a long stream scanned the document whole for its sheets, its
   * scripts and its images.
   */
  private _extendFacts(): ScannedFacts | null {
    const record = this._record ?? this._taken;
    const was = this._factsBefore;
    if (!record || record.unknown || !was) return null;
    for (let i = record.grownAt; i < record.grown.length; i += 1) {
      const holder = record.grown[i].parent;
      if (holder && isElement(holder) && FACT_TEXT.has(tagOf(holder))) {
        return null;
      }
    }
    const facts: ScannedFacts = {
      ...was,
      sheets: was.sheets.slice(),
      shadows: was.shadows,
      scripts: was.scripts.slice(),
      resources: was.resources.slice(),
      pictures: was.pictures.slice(),
      refusedSheets: was.refusedSheets.slice(),
      drawings: was.drawings.slice(),
      schemes: was.schemes.slice(),
      scanned: this.revision,
    };
    const opaque = this.scripting ? NON_RENDERED_SCRIPTING : NON_RENDERED;
    const added = record.added;
    const since = new Set(added.slice(record.factsAt));
    for (let i = record.factsAt; i < added.length; i += 1) {
      const node = added[i];
      const parent = node.parent;
      // a sheet's text, or the title's, put in after its element
      if (!isElement(node)) {
        if (parent && isElement(parent) && FACT_TEXT.has(tagOf(parent))) {
          return null;
        }
        continue;
      }
      if (parent && since.has(parent as ChildNode)) continue;
      // in what is not rendered nothing is the document's, and what is in
      // a shadow tree is its tree's
      let inert = false;
      for (let at = parent; at; at = at.parent) {
        if (at instanceof ShadowRoot) return null;
        if (isElement(at) && opaque.has(tagOf(at))) inert = true;
      }
      if (inert) continue;
      if (!scanElements(facts, [node], facts.sheets, false, null)) return null;
      if (opaque.has(tagOf(node))) continue;
      if (
        !scanElements(
          facts,
          elementsIn(node, opaque),
          facts.sheets,
          false,
          null,
        )
      ) {
        return null;
      }
    }
    record.factsAt = added.length;
    record.grownAt = record.grown.length;
    this._factsBefore = facts;
    return facts;
  }

  /** Release the parser. The tree stays readable — an app may still hold it. */
  destroy(): void {
    this._parser.reset();
    this._handler.onreset?.();
  }
}

/**
 * What `elements` tell `HtmlSource.facts` of the document, into `facts` and
 * their tree's `sheets` (`shadow` where that is a shadow tree's). The shadow
 * trees their hosts hold go on `trees`, for the walk to take in turn; with
 * none, false at the first host, which only the whole scan walks into
 * (`_extendFacts`). One loop with all of it in it, as the whole scan has it:
 * a call for each element was a twentieth of the scan.
 */
/** The `<style>` and `<link>` elements a page's script disabled the sheet
 *  of (`sheet.disabled`), which the cascade reads none of. */
const DISABLED_SHEETS = new WeakSet<Element>();

/** Whether a `<style>`'s text may style its document, as its Content
 *  Security Policy says (`style-src-elem`; HTML 4.2.6, "update a style
 *  block", and CSP 3, 4.2.3): asked by the scan, by the document. */
export interface StyleGate {
  /** A `<style>`'s text. */
  sheet(el: Element, text: string): boolean;
  /** An element's `style` attribute (`style-src-attr`), which the cascade
   *  asks as it styles the element. */
  attribute(el: Element, text: string): boolean;
  /** A `<base href>`, as written (`base-uri`). */
  base?(el: Element, href: string): boolean;
}
const STYLE_GATES = new WeakMap<Document, StyleGate>();
/** The gate of the document being scanned, while it is. */
let scanGate: StyleGate | null = null;

/** The question a document's `<style>`s are put, by the host that holds
 *  its policies: a document whose scripts run. */
export function setStyleGate(document: Document, gate: StyleGate): void {
  STYLE_GATES.set(document, gate);
}

/** A document's gate let go of, as the host that set it goes: the
 *  document may outlive it in another realm's hands. */
export function clearStyleGate(document: Document): void {
  STYLE_GATES.delete(document);
}

/** A document's gate, for its cascade to ask of `style` attributes. */
export function styleGateOf(document: Document): StyleGate | null {
  return STYLE_GATES.get(document) ?? null;
}

/** The `<link>`s whose `disabled` attribute was taken off (HTML 4.6.7,
 *  "explicitly enabled"), which applies an alternate sheet a title names. */
const ENABLED_LINKS = new WeakSet<Element>();

/** A `<link>`'s `disabled` attribute taken off: explicitly enabled. */
export function enableLink(el: Element): void {
  ENABLED_LINKS.add(el);
}

/** Each document's preferred CSS style sheet set name (CSSOM 6.1), the
 *  title of the first sheet with one *added* to it, whatever its place in
 *  the tree: a script that puts a titled `<style>` before one it put in
 *  first leaves the first one's set preferred. Unset where no script has
 *  added a titled sheet, which leaves the parse's tree order to say. */
const PREFERRED_TITLES = new WeakMap<object, string>();

/** The title of a sheet's element a preferred set is named by: a `<style>`
 *  or a `<link rel=stylesheet>` that is not an alternate, with a title. */
function sheetSetTitle(el: Element): string {
  const title = attr(el, 'title') ?? '';
  if (!title || isForeign(el)) return '';
  const tag = tagOf(el);
  if (tag === 'style') return title;
  // a module's has no title (CSS module links)
  if (tag !== 'link' || isModuleLink(el)) return '';
  const rel = relTokens(attr(el, 'rel'));
  return rel.includes('stylesheet') && !rel.includes('alternate') ? title : '';
}

/** A sheet's element added to its document (CSSOM 6.1, "add a CSS style
 *  sheet"): where no set is preferred yet, its title names it, or that of
 *  the first titled sheet already there, which was added before it. */
export function notePreferredSet(el: Element): void {
  const title = sheetSetTitle(el);
  if (!title) return;
  const root = rootOf(el);
  if (!(root instanceof DomDocument) || PREFERRED_TITLES.has(root)) return;
  // in tree order, with a stack, since a document may be deep
  let before = '';
  const stack: AnyNode[] = [...childrenOf(root)].reverse();
  while (stack.length && !before) {
    const node = stack.pop()!;
    if (node instanceof Element && node !== el) before = sheetSetTitle(node);
    const kids = childrenOf(node);
    for (let i = kids.length - 1; i >= 0; i -= 1) stack.push(kids[i]);
  }
  PREFERRED_TITLES.set(root, before || title);
}

/** A document's preferred set name, where a script's addition named it. */
export function preferredSetOf(root: object): string | undefined {
  return PREFERRED_TITLES.get(root);
}

/** The documents whose preferred set a `<meta http-equiv=default-style>`
 *  named, which brings an alternate sheet of that title into force. */
const CHOSEN_SETS = new WeakMap<object, string>();

/** A `<meta http-equiv=default-style>` put in a document names its
 *  preferred set (HTML 4.2.5.3, the default style state): whether it did. */
export function noteDefaultStyle(el: Element): boolean {
  const title = attr(el, 'content');
  if (!title || !namesDefaultStyle(el)) return false;
  const root = rootOf(el);
  if (!(root instanceof DomDocument)) return false;
  PREFERRED_TITLES.set(root, title);
  CHOSEN_SETS.set(root, title);
  return true;
}

/** Whether a `<meta>` is in the default style state. */
function namesDefaultStyle(el: Element): boolean {
  return attr(el, 'http-equiv')?.trim().toLowerCase() === 'default-style';
}

function rootOf(node: AnyNode): AnyNode {
  let root = node;
  while (root.parent) root = root.parent;
  return root;
}

/** The `<style type="module">`s a parser made, which are no sheets of their
 *  document's whatever a script makes of their `type`. */
const MODULE_STYLES = new WeakSet<Element>();

export function noteModuleStyle(el: Element): void {
  MODULE_STYLES.add(el);
}

/** Whether a `<style>`'s `type` says CSS: none, the empty string, or
 *  `text/css` in any case, exactly (HTML 4.2.6, "update a style block"). */
export function styleIsCss(el: Element): boolean {
  if (MODULE_STYLES.has(el)) return false;
  const type = attr(el, 'type');
  return type === undefined || type === '' || type.toLowerCase() === 'text/css';
}

/** Whether a `<link rel=stylesheet>`'s sheet styles its document (HTML
 *  4.2.4, 4.6.7): not while it is `disabled`, which it is not even asked
 *  for under, and an alternate one with a title only once a script
 *  enabled it or a `<meta http-equiv=default-style>` chose its set, since
 *  only the preferred set is in force (`inPreferredSet`, in node.ts). Nor
 *  where its
 *  `type` names a styling language that is not CSS, which is not fetched
 *  at all (HTML 4.6.7.13, "fetch and process the linked resource"): one
 *  whose essence is `text/css`, or that is empty, is CSS. */
export function linkApplies(
  el: Element,
  rel: string[],
): 'no' | 'fetch' | 'yes' {
  if (attr(el, 'disabled') !== undefined) return 'no';
  const type = attr(el, 'type');
  if (type !== undefined) {
    const essence = type.split(';')[0].trim().toLowerCase();
    if (essence !== '' && essence !== 'text/css') return 'no';
  }
  if (rel.includes('alternate') && !ENABLED_LINKS.has(el)) {
    const title = attr(el, 'title') ?? '';
    // one of no set could never be chosen, and is no sheet (WPT's LinkStyle)
    if (title === '') return 'no';
    if (CHOSEN_SETS.get(rootOf(el)) !== title) return 'fetch';
  }
  return 'yes';
}

/** A `<link rel=stylesheet>` that is asked for and styles nothing, and
 *  still tells `load`: an alternate one no script enabled, and one whose
 *  `media` holds nowhere here, `print`, as Chrome asks for and tells it. */
export function heldSheet(el: Element): boolean {
  if (tagOf(el) !== 'link' || isForeign(el) || !attr(el, 'href')) return false;
  const rel = relTokens(attr(el, 'rel'));
  if (!rel.includes('stylesheet')) return false;
  const applies = linkApplies(el, rel);
  if (applies === 'no') return false;
  return (
    applies === 'fetch' || sheetConditions(attr(el, 'media') ?? '') === false
  );
}

/** Whether a script disabled an element's sheet. */
export function sheetDisabled(el: Element): boolean {
  return DISABLED_SHEETS.has(el);
}

/** Disable an element's sheet, or let it be: whether that changed it. */
export function setSheetDisabled(el: Element, disabled: boolean): boolean {
  if (DISABLED_SHEETS.has(el) === disabled) return false;
  if (disabled) DISABLED_SHEETS.add(el);
  else DISABLED_SHEETS.delete(el);
  return true;
}

/** The rules a page's script left in a `<link>`'s sheet (`insertRule`,
 *  `deleteRule`), with the `href` it had then: a `<link>`'s sheet is no
 *  text of the element's, so its edit is kept here for the cascade to read
 *  in place of what was fetched. */
const EDITED_LINK_SHEETS = new WeakMap<
  Element,
  { href: string; text: string }
>();

/** What a page's script left of a `<link>`'s sheet, or undefined where it
 *  edited none: an edit of the sheet one `href` brought is nothing of the
 *  sheet another brings. */
export function editedLinkSheet(el: Element): string | undefined {
  const edit = EDITED_LINK_SHEETS.get(el);
  return edit && edit.href === (attr(el, 'href') ?? '') ? edit.text : undefined;
}

/** Keep what a page's script left of a `<link>`'s sheet: whether that
 *  changed what the cascade reads. */
export function setEditedLinkSheet(el: Element, text: string): boolean {
  const href = attr(el, 'href') ?? '';
  const was = EDITED_LINK_SHEETS.get(el);
  if (was?.href === href && was.text === text) return false;
  EDITED_LINK_SHEETS.set(el, { href, text });
  return true;
}

/** The rules a page's script left in the sheets an element's `@import`s
 *  brought, by the URL each is of, as an edited `<link>`'s are kept. */
const EDITED_IMPORTS = new WeakMap<Element, Map<string, string>>();

/** What a page's script left of a sheet an element's imports, or undefined
 *  where it edited none of it. */
export function editedImport(el: Element, url: string): string | undefined {
  return EDITED_IMPORTS.get(el)?.get(url);
}

/** Keep what a page's script left of a sheet an element's imports: whether
 *  that changed what the cascade reads. */
export function setEditedImport(
  el: Element,
  url: string,
  text: string,
): boolean {
  let edits = EDITED_IMPORTS.get(el);
  if (!edits) EDITED_IMPORTS.set(el, (edits = new Map()));
  if (edits.get(url) === text) return false;
  edits.set(url, text);
  return true;
}

function scanElements(
  facts: ScannedFacts,
  elements: Iterable<Element>,
  sheets: SheetRef[],
  shadow: boolean,
  trees: { root: ParentNode; sheets: SheetRef[] }[] | null,
): boolean {
  for (const el of elements) {
    const hosted = SHADOW_ROOTS.get(el);
    if (hosted) {
      if (!trees) return false;
      const tree = { root: hosted, sheets: [] };
      facts.shadows.push(tree);
      trees.push(tree);
    }
    const tag = tagOf(el);
    // A `<style type=module>` is no CSS for the document, and makes no
    // sheet here; it is a declarative CSS module's, whose text is still its
    // policies' to allow, and a refusal is reported (WPT's tentative
    // style-element-csp-*, which went quiet once #2553 left every type
    // but CSS out of the scan)
    if (
      tag === 'style' &&
      scanGate &&
      isStyleOrScript(el) &&
      !styleIsCss(el) &&
      (attr(el, 'type') ?? '').toLowerCase() === 'module'
    ) {
      scanGate.sheet(el, childTextOf(el));
    }
    if (tag === 'style' && isStyleOrScript(el) && styleIsCss(el)) {
      // A sheet whose `media` can hold nowhere here, `print`, is left
      // out; any other is under it, as though an `@media` block of it
      // were around all of it (HTML 4.2.6, 4.2.4).
      const media = sheetConditions(attr(el, 'media') ?? '');
      if (media !== false && !DISABLED_SHEETS.has(el)) {
        const text = childTextOf(el);
        if (!scanGate || scanGate.sheet(el, text)) {
          sheets.push({ kind: 'inline', text, element: el, media });
        } else facts.refusedSheets.push({ element: el, text });
      }
    } else if (
      tag === 'link' &&
      // or one a page's realm runs for a frame's document with no script
      (facts.scripting || MODULE_SHEETS.has(el)) &&
      isModuleLink(el)
    ) {
      // as a sheet the tree adopted, where the link is
      const sheet = moduleSheetOf(el);
      const media = sheetConditions(attr(el, 'media') ?? '');
      if (sheet && media !== false) {
        sheets.push({
          kind: 'inline',
          text: sheet.text,
          element: el,
          media,
          constructed: true,
        });
      }
    } else if (tag === 'link' && !isForeign(el)) {
      const rel = (attr(el, 'rel') ?? '').toLowerCase();
      const href = attr(el, 'href');
      const rels = relTokens(rel);
      const applies =
        href && rels.includes('stylesheet') && linkApplies(el, rels);
      if (applies && applies !== 'no') {
        // One under a width, `(max-width: 600px)`, is asked for whatever
        // the width: as a browser asks for it, and as an `@import` under
        // one is asked for. So is one whose `media` holds nowhere here,
        // `print`, which styles nothing and tells `load` (`heldSheet`):
        // a page loads its CSS late as `media="print"` and an `onload`
        // that sets the media it is for, and left unasked, it never was.
        const media = sheetConditions(attr(el, 'media') ?? '');
        if (media !== false && applies === 'yes' && !DISABLED_SHEETS.has(el)) {
          sheets.push({ kind: 'link', href, element: el, media });
        }
        facts.resources.push(el);
      } else if (!applies && preloadKind(el)) facts.resources.push(el);
    } else if (tag === 'script' && isStyleOrScript(el)) {
      facts.scripts.push(el);
    } else if (tag === 'img' && choosesSource(el)) {
      facts.pictures.push(el);
    } else if (
      tag === 'img' ||
      tag === 'image' ||
      tag === 'object' ||
      tag === 'embed' ||
      tag === 'video' ||
      (tag === 'input' &&
        (attr(el, 'type') ?? '').trim().toLowerCase() === 'image')
    ) {
      if (
        (imageUrlOf(el) ||
          // an `<img src="">` names a source that is none, which the
          // element is told of as an `error` (`_sweep`)
          (tag === 'img' && attr(el, 'src') === '')) &&
        (!isForeign(el) || isSvgImage(el))
      ) {
        facts.resources.push(el);
      }
    } else if (tag === 'feimage' && feImageUrlOf(el)) {
      facts.resources.push(el);
    } else if (tag === 'use' && useDocumentUrl(el)) {
      facts.resources.push(el);
    } else if (tag === 'svg') {
      if (!inDrawing(el)) facts.drawings.push(el);
    } else if (shadow) {
      continue;
    } else if (tag === 'title' && facts.title === null && !isForeign(el)) {
      facts.title = childTextOf(el).trim();
    } else if (tag === 'meta' && namesScheme(el)) {
      const content = attr(el, 'content')?.trim();
      if (content) facts.schemes.push(content);
    } else if (tag === 'base' && facts.base === null && !isForeign(el)) {
      const href = attr(el, 'href');
      // the first one's, where the document's policies let it be the base
      // (`base-uri`, HTML 2.4.1, "set the frozen base URL"): one they refuse
      // leaves the document's own address its base
      if (href !== undefined) {
        facts.base = !scanGate?.base || scanGate.base(el, href) ? href : '';
      }
    }
  }
  return true;
}

/** Whether a `<meta>` is a `color-scheme`'s. */
function namesScheme(el: Element): boolean {
  return (
    (attr(el, 'name') ?? '').trim().toLowerCase() === 'color-scheme' &&
    !isForeign(el)
  );
}

/** Whether an element is inside an `<svg>`. */
function inDrawing(el: Element): boolean {
  for (let at = el.parent; at && isElement(at); at = at.parent) {
    if (tagOf(at) === 'svg') return true;
  }
  return false;
}

/** The elements whose text the scan reads (`facts`): a chunk that writes
 *  on to one scans the tree whole. */
const FACT_TEXT = new Set(['style', 'title']);

/** The elements whose attributes the scan reads (`scanElements`), by the
 *  name `tagOf` has for them: a change to another's says nothing to it. A
 *  `<picture>`'s `<img>` is one by where it stands, which no attribute
 *  changes. */
const FACT_TAGS = new Set([
  'style',
  'link',
  'script',
  'img',
  'image',
  'object',
  'embed',
  'video',
  'input',
  'svg',
  'title',
  'base',
]);

/**
 * Whether a change can change what `HtmlSource.facts` finds: a child put
 * in or taken out that is or holds what the scan reads (`holdsFacts`), a
 * shadow tree attached, the text of a sheet or a title, and an attribute
 * of an element the scan reads one of. Anything new
 * `scanElements` reads joins `FACT_TAGS`, or what reads it here, or a
 * script's change to it leaves the document's sheets, scripts or images
 * as they were.
 */
function changesFacts(changes: readonly HtmlChange[]): boolean {
  for (const change of changes) {
    if (change.type === 'attributes') {
      // what a frame's document adopted (`setAdoptedBy`)
      if (change.attributeName === '-rx-adopted') return true;
      const tag = tagOf(change.target);
      // of an `<input>`, what makes it an image button: a checkbox ticked,
      // told as its `checked`, scanned the whole document at each tick
      if (tag === 'input') {
        const name = change.attributeName.toLowerCase();
        if (name === 'type' || name === 'src') return true;
        continue;
      }
      // and of a `<use>`, the document it names an element of
      if (tag === 'use') {
        if (/^(?:xlink:)?href$/i.test(change.attributeName)) return true;
        continue;
      }
      if (FACT_TAGS.has(tag)) return true;
      // a page's other `<meta>`s, its social cards' among them, say nothing
      // the scan reads
      if (
        tag === 'meta' &&
        (change.attributeName.toLowerCase() === 'name' ||
          namesScheme(change.target) ||
          namesDefaultStyle(change.target))
      ) {
        return true;
      }
      continue;
    }
    if (change.type === 'characterData') {
      const parent = change.target.parent;
      if (!parent || !isElement(parent) || FACT_TEXT.has(tagOf(parent))) {
        return true;
      }
      continue;
    }
    // a child put in or taken out holds nothing the scan reads, nor does
    // its parent read its text: a list a page's script fills, a row at a
    // time, scanned the whole document at each (TodoMVC's, Speedometer's)
    if (
      change.type === 'childList' &&
      !(isElement(change.target) && FACT_TEXT.has(tagOf(change.target))) &&
      !change.addedNodes.some(holdsFacts) &&
      !change.removedNodes.some(holdsFacts)
    ) {
      continue;
    }
    return true;
  }
  return false;
}

/** Whether a node, or what is in it, is anything `scanElements` reads: an
 *  element of `FACT_TAGS`, a `<picture>`'s `<source>`, a shadow host, an
 *  `<?xml-stylesheet?>` (`instructionSheets`). */
function holdsFacts(node: AnyNode): boolean {
  if (!isElement(node)) {
    return node.type === 'directive' && node.name === '?xml-stylesheet';
  }
  const stack: Element[] = [node];
  while (stack.length) {
    const el = stack.pop()!;
    const tag = tagOf(el);
    if (FACT_TAGS.has(tag) || tag === 'source' || SHADOW_ROOTS.has(el)) {
      return true;
    }
    if (tag === 'use' && useDocumentUrl(el)) return true;
    if (tag === 'meta' && (namesScheme(el) || namesDefaultStyle(el))) {
      return true;
    }
    for (const child of el.children) if (isElement(child)) stack.push(child);
  }
  return false;
}

/** Nothing made (`HtmlSource.takeMade`). */
const NO_NODES: readonly ChildNode[] = [];

/** A `</script`, wherever it is: the end tags a parse that yields cuts
 *  the input after (`pieceEnd`). */
/** A script's end tag, or a self-closed start tag, which ends a drawing's `<script/>`
 *  there and then (HTML 13.2.6.5) and is any start tag in HTML. */
const SCRIPT_CLOSE =
  /<(?:\/script|script(?=[\s/])(?:"[^"]*"|'[^']*'|[^'">])*\/>)/gi;
/** A script's start tag the input so far ends in the middle of. */
const SCRIPT_CUT =
  /<script(?=[\s/]|$)(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^'">])*$/i;
const SCRIPT_END_TEXT = '</script';

/**
 * Where the piece of `text` from `from` ends that the parser is handed
 * next where the parse yields (`HtmlSource._feed`): right after the `>`
 * of the first `</script` in it, or of a self-closed `<script/>`, a
 * drawing's own end, or at `to`. A script's end is the
 * only place the parser stops at, and it closes the script at that `>`,
 * so a script that a piece closed was closed at its end, and nothing of
 * the input after it has been read. Where the input goes on past `to`
 * (`more`), a `</script` with no `>` before `to`, and a tail that may be
 * the start of one, wait for the rest of it, so that no end tag is read
 * across two pieces.
 */
function pieceEnd(text: string, from: number, to: number, more: boolean) {
  SCRIPT_CLOSE.lastIndex = from;
  const found = SCRIPT_CLOSE.exec(text);
  if (found && found.index < to) {
    if (found[0].endsWith('>')) {
      const end = found.index + found[0].length;
      if (end <= to) return end;
      return more ? found.index : to;
    }
    const close = text.indexOf('>', found.index + SCRIPT_END_TEXT.length);
    if (close >= 0 && close < to) return close + 1;
    return more ? found.index : to;
  }
  if (more) {
    const cut = text.lastIndexOf('<', to - 1);
    if (cut >= from && SCRIPT_CUT.test(text.slice(cut, to))) return cut;
    for (let k = Math.min(SCRIPT_END_TEXT.length - 1, to - from); k > 0; k--) {
      if (SCRIPT_END_TEXT.startsWith(text.slice(to - k, to).toLowerCase())) {
        return to - k;
      }
    }
  }
  return to;
}

interface ScannedFacts extends DocumentFacts {
  /** The revision `facts()` was computed for; -1 until it has been. */
  scanned: number;
  /** Whether the document's scripts run, where a `<link import>` is a CSS
   *  module's. */
  scripting: boolean;
}

function freshFacts(): ScannedFacts {
  return {
    sheets: [],
    shadows: [],
    scripts: [],
    resources: [],
    pictures: [],
    refusedSheets: [],
    title: null,
    schemes: [],
    base: null,
    drawings: [],
    scanned: -1,
    scripting: false,
  };
}

/** What both of a document's parsers do to a tree, for `HtmlSource`: the HTML
 *  parser's handler, and the XML parser's. */
class TreeHandler extends DomHandler {
  /** Whether the `<link>`s and `<style>`s made here are a document's
   *  parser's (`madeByParser`): a fragment's are not. */
  marksSheets = false;
  /** The last `<script>` an end tag closed, for `HtmlSource` to ask
   *  whether the parse waits at it. */
  closedScript: Element | null = null;
  /** The nodes put in the tree while it is set, in the order they were
   *  put there: what a step of a parse that waits for scripts made,
   *  which the page's mutation observers and custom elements hear of. */
  inserted: ChildNode[] | null = null;
  /** The texts written on to while `inserted` is set, a run of characters
   *  at a time, with their data before and how many nodes `inserted` held
   *  then: HTML's "insert a character" flushes a run into a text that is
   *  there by "replace data", which its observers hear (`takeGrown`). */
  grew: { text: Text; old: string; at: number }[] = [];
  /** The text the run of characters being read goes into, which any other
   *  token ends (HTML 13.2.6.1, "flush pending text"): null between runs. */
  textRun: Text | null = null;
  /** What the parser replaced a selectedcontent's children with, and where
   *  in `inserted` it did, for the page's observers (`takeReplaced`). */
  replaced: ParsedReplace[] | null = null;

  /** What the parser does to the tree while it is set (`HtmlSource.
   *  takeAppended`). */
  recording: ParseRecord | null = null;

  /** What constructs the page's custom elements as their start tags are
   *  met, and whether it may now (`HtmlSource.custom`): the HTML parser's
   *  handler asks it. */
  custom: ParserCustom | null = null;
  constructs = false;

  /** Where the next node goes where that is not the end of the current
   *  node: in front of a table, for what is foster parented, at the end of
   *  the `<html>` or the document, for a comment after the body (HTML
   *  13.2.6.1, "the appropriate place for inserting a node"). */
  place: { parent: ParentNode; before: ChildNode | null } | null = null;
  /** Whether the parse is a document's (`DocumentParser` says so), where
   *  foster parenting puts nothing in the document a document cannot
   *  hold, and not a fragment's, whose root holds anything. */
  inDocument: () => boolean = () => false;

  /** The `<template for>`s open, each with what it patches: what goes in
   *  one goes in its target, where its markers are (HTML 13.2.6.1, "the
   *  appropriate place for inserting a node"). */
  readonly patches = new Map<ParentNode, Patch>();

  /** Where what goes in a node that is open goes, where it is a `<template
   *  for>`: before its end marker, while that is still in its target, and
   *  else at the target's end. Null for any other node. */
  patchAt(
    node: ParentNode,
  ): { parent: ParentNode; before: ChildNode | null } | null {
    const patch = this.patches.size ? this.patches.get(node) : undefined;
    if (!patch) return null;
    const { parent, end } = patch;
    return { parent, before: end?.parent === parent ? end : null };
  }

  /** Whether characters go on the end of a text just before them, as HTML's
   *  parser has it, where XML's ends one at a CDATA section. */
  joinsTexts = true;

  /** Whether an element is open: its end tag not met yet. */
  isOpen(el: Element): boolean {
    return this.tagStack.includes(el);
  }

  /** Build in a document there already is, which holds nothing. */
  buildIn(document: Document): void {
    this.dom = document.children;
    this.root = document;
    this.tagStack = [document];
  }

  /**
   * Past `MAX_DEPTH` open elements, what is opened goes into the element at
   * that depth rather than into the one open, still open itself so its end
   * tag closes it: Chrome's parser does the same past 512. Everything that
   * walks a document here — the cascade, the box builder, layout, paint —
   * goes a call deeper for each level, and a page of a few hundred unclosed
   * `<div>`s, which a broken generator writes, ran the stack out.
   */
  protected override addNode(node: ChildNode): void {
    this.inserted?.push(node);
    if (node instanceof Element) frameInserted(node);
    const record = this.recording;
    if (record) {
      record.added.push(node);
      record.addedSet.add(node);
    }
    const place =
      this.place ?? (this.patches.size ? this.patchAt(this._holder()) : null);
    if (place) {
      // a table a script put straight in the document fosters nothing there
      // that a document cannot hold: no text, and no second element (HTML
      // 13.2.6.1, "insert an element at the adjusted insertion location":
      // only where it is possible)
      if (this.inDocument() && !fitsIn(place.parent, node)) {
        this.lastNode = null;
        return;
      }
      putNode(place.parent, node, place.before);
      // foster parented, or in a patch, which no record of a chunk says
      if (record && (place.before || !this.place)) record.unknown = true;
      this.lastNode = null;
      return;
    }
    const stack = this.tagStack;
    if (stack.length <= MAX_DEPTH) {
      super.addNode(node);
      return;
    }
    const parent = stack[MAX_DEPTH - 1];
    const previous = parent.children[parent.children.length - 1];
    parent.children.push(node);
    if (previous) {
      node.prev = previous;
      previous.next = node;
    }
    node.parent = parent;
    this.lastNode = null;
  }

  /** The node open that the next one goes in. */
  protected _holder(): ParentNode {
    const stack = this.tagStack;
    return stack[Math.min(stack.length, MAX_DEPTH) - 1];
  }

  override ontext(data: string): void {
    // a text is written on only where it is still just before the insertion
    // point (HTML 13.2.6.1, "insert a character"): one a script took out of
    // the document, or put something after, while the parse waited at it is
    // left as it is, and the text goes in a new one, where `document.write`
    // after `document.body.innerText = ''` wrote into the text it took out
    let last = this.lastNode;
    const parent = this._holder();
    if (last && (last.next || last.parent !== parent)) {
      this.lastNode = last = null;
    }
    // and any text that is just before it is written on to, whatever came
    // between: a script that took itself out, an end tag of nothing open
    if (!last && this.joinsTexts) {
      const before = parent.children[parent.children.length - 1];
      if (before instanceof Text) this.lastNode = last = before;
    }
    // a text written on to that a chunk before this one put in
    const record = this.recording;
    if (
      record &&
      last instanceof Text &&
      !record.addedSet.has(last) &&
      !record.grownSet.has(last)
    ) {
      record.grown.push(last);
      record.grownSet.add(last);
    }
    // and a run flushed into a text already there, for the page's observers
    if (this.inserted && last instanceof Text && this.textRun !== last) {
      this.grew.push({ text: last, old: last.data, at: this.inserted.length });
    }
    super.ontext(data);
    if (this.inserted) {
      this.textRun = this.lastNode instanceof Text ? this.lastNode : null;
    }
  }
}

/** How many markers have been made, and changed by a script, in the
 *  process: what a parser's own count says of its index (`_markers`). */
let markerEpoch = 0;

/**
 * What a document's parser asks of the page's scripts as it meets the start
 * tag of an element they defined (HTML 13.2.6.1, "create an element for the
 * token", where "will execute script" is true): the element their
 * definition constructs for it, given the token's attributes, and, once it
 * is in the tree, its reactions run. Only a parse the page's scripts drive
 * asks (`HtmlSource.constructs`).
 */
export interface ParserCustom {
  /** Whether the page's scripts defined `name`, or an `is` for it. */
  defined(name: string, is: string | undefined): boolean;
  /** The element constructed for the start tag, null where none was. */
  construct(
    name: string,
    attribs: Record<string, string>,
    parent: ParentNode,
  ): Element | null;
  /** The constructed element is in the tree. */
  inserted(el: Element): void;
  /** What a `<template for>` takes out of the tree, each node by the steps
   *  a script's removal runs, where it is still in one. */
  take(nodes: readonly ChildNode[]): void;
  /** Something was foster parented into a `<script>`, whose children
   *  changed steps prepare it there and then (HTML 4.12.1.1). */
  fed(script: Element): void;
}

/**
 * domhandler's handler, building what `DocumentParser` decides: an element
 * for each start tag it inserts, text and comments where it says, and the
 * one rule of HTML's tree construction about text that the parser leaves to
 * it: a newline straight after the start tag of a `<pre>`, a `<listing>` or
 * a `<textarea>` is not content (HTML 13.2.6.4.7, "newlines at the start of
 * pre blocks are ignored as an authoring convenience"). Without it every
 * code block written `<pre>` and a line break began with an empty line. A
 * chunk of a stream that ends between the tag and the newline keeps the
 * rule, since the handler does.
 */
class Handler extends TreeHandler {
  /** A script a table was moved into runs as something is put in it, and
   *  may move the table before the token's next element goes in: where that
   *  goes is asked again (HTML 13.2.6.1). */
  fostered(parent: ParentNode): void {
    if (
      this.custom &&
      this.constructs &&
      isElement(parent) &&
      tagOf(parent) === 'script'
    ) {
      this.custom.fed(parent);
    }
  }

  private _afterPre = false;
  /** Set by the parser as it acts on a `</script>`: the script it pops
   *  first is the one the end tag closed (`UNENDED_SCRIPTS`). */
  endingScript = false;
  /** Whether a `<template shadowrootmode>` attaches a shadow root, as it
   *  does in a document a browser's parser builds, and not in a fragment
   *  parsed for `innerHTML` (HTML 13.2.6.4.4). */
  declarative = true;

  /** How many `<p>`s are open, which saves every block's start tag a walk
   *  of the stack to find there is none to close. */
  paragraphs = 0;

  /** HTML's form element pointer (13.2.4.4): the `<form>` the parser met
   *  last, which outlives its end on the stack, and until its own end tag
   *  turns another away and owns the controls that come. */
  form: Element | null = null;
  /** Whether `form` is connected, which a form a fragment parse made is
   *  not: only a connected one owns the controls the parser makes outside
   *  it (HTML 13.2.6.1, "create an element for the token"; whatwg/html#12257). */
  formConnected = true;

  /** The formatting elements of the parser's list that are open, which
   *  saves the list's every reconstruction a walk of the stack. */
  readonly openFormatting = new Set<Element>();

  /** The stack of open nodes, bottom first, the document's root under all
   *  of them, as the parser reads and rearranges it. */
  get openNodes(): ParentNode[] {
    return this.tagStack;
  }

  /** No text is written on to from here: what comes next is a node of its
   *  own. */
  breakText(): void {
    this.lastNode = null;
  }

  /**
   * An element for a start tag the parser inserts, at the end of what is
   * open or at `place`. A `<template shadowrootmode>` that the element open
   * can host a shadow root from is that root instead (`_shadowRoot`).
   */
  override onopentag(name: string, attribs: Record<string, string>): void {
    if (name === 'p') this.paragraphs += 1;
    if (name === 'template' && this._shadowRoot(attribs)) return;
    const made = this._constructed(name, attribs);
    if (made) {
      // where its constructor took what it was to go in into itself, the
      // insertion is aborted, and it is open all the same (HTML 13.2.6.1,
      // "insert an element at the adjusted insertion location")
      const stack = this.tagStack;
      const parent = this._parentNext();
      // nor is it inserted where a callback for its attributes gave it a
      // parent, whose own insertion was the last (WPT's
      // custom-element-reparenting)
      if (made.parent) {
        this.lastNode = null;
        if (this.recording) this.recording.unknown = true;
      } else if (!isInside(parent, made)) this.addNode(made);
      stack.push(made);
    } else super.onopentag(name, attribs);
    const opened = this.tagStack[this.tagStack.length - 1] as Element;
    if (
      this.marksSheets &&
      (name === 'link' || name === 'style' || name === 'meta')
    ) {
      PARSER_SHEETS.add(opened);
    }
    if (this.marksSheets && name === 'script') {
      PARSER_SCRIPTS.set(opened, this.root);
    }
    if (
      (name === 'mglyph' || name === 'malignmark') &&
      inMathMLPoint(opened, this.root)
    ) {
      // a MathML text integration point takes these two as MathML's (HTML
      // 13.2.6, the tree construction dispatcher), which no walk up says
      opened.namespace = MATHML_NS;
    } else if (MARKED.has(name)) {
      const namespace = namespaceIn(opened.parent);
      if (
        namespace !== undefined &&
        !(namespace === SVG_NS && (name === 'style' || name === 'script'))
      ) {
        opened.namespace = namespace;
      }
    }
    if (attribs.interestfor !== undefined) interestSeen = true;
    if (attribs.customelementregistry !== undefined) {
      NULL_REGISTRY.add(opened);
      nullRegistriesParsed = true;
    }
    if (
      this.form &&
      this.formConnected &&
      (FORM_CONTROLS.has(name) || name === 'img') &&
      !isForeign(opened) &&
      (!this.tagStack.includes(this.form) ||
        outsideButBeside(opened, this.form))
    ) {
      PARSED_FORMS.set(opened, this.form);
      const given = PARSED_CONTROLS.get(this.form);
      if (given) given.push(opened);
      else PARSED_CONTROLS.set(this.form, [opened]);
      parsedFormsMade = true;
    }
    this._afterPre =
      name === 'pre' || name === 'listing' || name === 'textarea';
    // a selectedcontent's insertion steps, and an option's (HTML 4.10.17,
    // 4.10.10): the select's selectedcontent elements hold what its
    // selected option does now
    if (name === 'selectedcontent') {
      selectedContentMade();
      const select = selectedContentSelect(opened);
      if (select && !isMultiple(select)) this._updateSelectedContents(select);
    } else if (name === 'option' && anySelectedContent()) {
      const select = selectOf(opened);
      if (select && !isMultiple(select) && selectionMoved(select)) {
        this._updateSelectedContents(select);
      }
    }
    // in the tree, its connectedCallback runs before anything is put in it
    // (HTML 13.2.6.1, "insert an element at the adjusted insertion
    // location")
    if (made) this.custom!.inserted(made);
  }

  /**
   * The element the page's definition constructs for a start tag, where
   * its scripts defined its name and they drive this parse: an HTML
   * element, in no template, whose intended parent is the node open or the
   * place foster parenting puts it (HTML 13.2.6.1, "will execute script").
   * Null for the parser to make its own.
   */
  private _constructed(
    name: string,
    attribs: Record<string, string>,
  ): Element | null {
    const custom = this.custom;
    if (!custom || !this.constructs) return null;
    if (!name.includes('-') && attribs.is === undefined) return null;
    if (!custom.defined(name, attribs.is)) return null;
    const stack = this.tagStack;
    const parent = this._parentNext();
    if (!parent || stack.length > MAX_DEPTH) return null;
    const namespace = namespaceIn(parent);
    if (namespace !== undefined && namespace !== HTML_NAMESPACE) return null;
    for (const open of stack) {
      if (
        open instanceof Element &&
        open.name === 'template' &&
        !this.patches.has(open)
      ) {
        return null;
      }
    }
    return custom.construct(name, attribs, parent);
  }

  /** A select's selectedcontent elements made to hold copies of what its
   *  selected option holds (`updateSelectedContents`), or of all its options
   *  where it takes many (`cloneSelectedOptions`). */
  private _updateSelectedContents(select: Element): void {
    const update = isMultiple(select)
      ? cloneSelectedOptions
      : updateSelectedContents;
    update(select, {
      copy: (node, deep) => {
        const copy = node.cloneNode(deep) as ChildNode;
        if (node instanceof Element) {
          copySelectedness(node, copy as Element);
          copyShadows(node, copy, deep);
        }
        return copy;
      },
      told: () => {},
      replace: (target, nodes) => {
        const removed = target.children.slice();
        if (!removed.length && !nodes.length) return;
        for (const kid of removed) {
          kid.parent = null;
          kid.prev = null;
          kid.next = null;
        }
        target.children = [];
        for (const node of nodes) putNode(target, node, null);
        if (this.recording) this.recording.unknown = true;
        this.replaced?.push({
          at: this.inserted?.length ?? 0,
          target,
          removed,
          added: nodes,
        });
      },
    });
  }

  /** What the next element goes in. */
  private _parentNext(): ParentNode {
    const open = this.place?.parent ?? this.tagStack[this.tagStack.length - 1];
    return this.patchAt(open)?.parent ?? open;
  }

  /** Whether a `<template for>` patches as it is read: not where a
   *  sanitizer has yet to say what of the markup stays. */
  patching = true;
  /** Whether a name given to a template's `is` is defined, which makes it a
   *  customized built-in, one that patches nothing. */
  isDefined: ((is: string) => boolean) | null = null;
  /** The markers read, by name: a walk of the document for each template
   *  would cost the square of it. They are all there are while no other
   *  parser and no script has made or changed one (`markerEpoch`). */
  private _markers = new Map<string, ProcessingInstruction[]>();
  private _markerEpoch = markerEpoch;

  /**
   * A `<template for>` opened (HTML's "prepare content patching"): the
   * markers it names are found in `scope`, what stands between them goes,
   * and what the template holds goes between them as it is read, the
   * template itself on the stack and in no tree. The language its content
   * is read in, which is its target's, or null where it patches nothing
   * and is a template like any: no marker, or one where MathML takes HTML.
   */
  openPatch(
    attribs: Record<string, string>,
    scope: ParentNode,
    context: number,
  ): number | null {
    const name = attribs.for;
    if (!name || !this.patching || this.tagStack.length > MAX_DEPTH) {
      return null;
    }
    if (this._shadowHost(attribs)) return null;
    const { is } = attribs;
    if (
      is !== undefined &&
      (this.isDefined?.(is) ?? this.custom?.defined('template', is))
    ) {
      return null;
    }
    const markers = this._markersIn(scope, name);
    if (!markers) return null;
    const { start, end } = markers;
    const parent = start.parent!;
    let language = context;
    // the top of a fragment is its context element's
    const target = parent instanceof Element ? parent : parent.parent;
    if (target instanceof Element) {
      const local = target.name.toLowerCase();
      if (
        (MATHML_POINTS.has(local) || local === 'annotation-xml') &&
        namespaceOf(target) === MATHML_NS
      ) {
        return null;
      }
    }
    if (parent instanceof Element) {
      const namespace = namespaceIn(parent);
      language =
        namespace === SVG_NS
          ? IN_SVG
          : namespace === MATHML_NS
            ? IN_MATHML
            : NOT_FOREIGN;
    }
    const template = new Element('template', attribs);
    this.patches.set(template, { parent, start, end, language });
    if (start !== end) {
      const between: ChildNode[] = [];
      for (let at = start.next; at && at !== end; at = at.next) {
        between.push(at);
      }
      this._takeOut(between);
    }
    this.tagStack.push(template);
    this.lastNode = null;
    this._afterPre = false;
    return language;
  }

  /** A `</template>` closes one that patches: its markers go. */
  closePatch(template: ParentNode): void {
    const patch = this.patches.get(template);
    if (!patch) return;
    const { start, end } = patch;
    this._takeOut(end && end !== start ? [start, end] : [start]);
  }

  private _takeOut(nodes: readonly ChildNode[]): void {
    this.lastNode = null;
    if (!nodes.length) return;
    if (this.recording) this.recording.unknown = true;
    if (this.custom && this.constructs) {
      this.custom.take(nodes);
      return;
    }
    for (const node of nodes) if (node.parent) removeNode(node);
  }

  private _markersIn(scope: ParentNode, name: string): PatchMarkers | null {
    if (this._markerEpoch !== markerEpoch) return findPatchMarkers(scope, name);
    const found = (this._markers.get(name) ?? []).filter((marker) => {
      // in the scope's tree, and in no template's contents
      for (let at = marker.parent; at; at = at.parent) {
        if (at === scope) return true;
        if (at instanceof Element && at.name === 'template') return false;
      }
      return false;
    });
    // a script may have moved one past another
    if (found.length > 1) return findPatchMarkers(scope, name);
    return found.length ? markersFrom(found[0]) : null;
  }

  /** An element made for what the adoption agency or a reconstruction of
   *  the formatting elements makes again, which the parser puts in place. */
  made(name: string, attribs: Record<string, string>): Element {
    const el = new Element(name, attribs);
    this.inserted?.push(el);
    if (this.recording) this.recording.unknown = true;
    return el;
  }

  /** What the adoption agency moves: taken from where it is, which no
   *  record of a chunk says. */
  moved(): void {
    if (this.recording) this.recording.unknown = true;
    this.lastNode = null;
  }

  /** The element open, where a `<template shadowrootmode>` with these
   *  attributes attaches a shadow root to it, or null. */
  private _shadowHost(attribs: Record<string, string>): Element | null {
    if (!this.declarative || !shadowRootMode(attribs.shadowrootmode)) {
      return null;
    }
    const stack = this.tagStack;
    const host = stack[stack.length - 1];
    return stack.length > MAX_DEPTH ||
      !isElement(host) ||
      SHADOW_ROOTS.has(host) ||
      !canHostShadow(host) ||
      SHADOW_DISABLED.has(host)
      ? null
      : host;
  }

  /**
   * A `<template shadowrootmode>` that the element open can host a shadow
   * root from, where it hosts none yet: the shadow root takes the
   * template's place on the stack, so what the template holds goes into it
   * and its end tag closes it, and the template is in no tree (HTML
   * 13.2.6.4.4). True where it did. Any other template is one, inert: a
   * second one, one under an element that hosts none — an `<img>`, the
   * `<html>` — and one in a fragment.
   */
  private _shadowRoot(attribs: Record<string, string>): boolean {
    const host = this._shadowHost(attribs);
    if (!host) return false;
    const mode = shadowRootMode(attribs.shadowrootmode)!;
    const stack = this.tagStack;
    const delegates = attribs.shadowrootdelegatesfocus !== undefined;
    // a tree for the host to be drawn as, which no record of a chunk says
    if (this.recording) this.recording.unknown = true;
    const root = new ShadowRoot(host, mode, delegates);
    root.registryNull = attribs.shadowrootcustomelementregistry !== undefined;
    if (root.registryNull) nullRegistriesParsed = true;
    root.clonable = attribs.shadowrootclonable !== undefined;
    root.serializable = attribs.shadowrootserializable !== undefined;
    // `shadowrootslotassignment` (DOM 4.2.2.3), ASCII case-insensitive
    if (attribs.shadowrootslotassignment?.toLowerCase() === 'manual') {
      root.slotAssignment = 'manual';
    }
    const adopts = attribs.shadowrootadoptedstylesheets;
    if (adopts !== undefined) declareAdopts(root, adopts);
    root.declarative = true;
    SHADOW_ROOTS.set(host, root);
    DECLARED_BY.set(root, attribs);
    treesChanged();
    stack.push(root);
    this.lastNode = null;
    this._afterPre = false;
    return true;
  }

  /** The attributes of a second `<html>` or `<body>` that the first has
   *  none of, set on it — and told, where a chunk is recorded. */
  mergeAttributes(el: Element, attribs: Record<string, string>): void {
    for (const key in attribs) {
      if (el.attribs[key] !== undefined) continue;
      el.attribs[key] = attribs[key];
      this.recording?.attributes.push({ target: el, name: key, old: null });
    }
  }

  /** Move into a `<body>` written at the top of a fragment what went
   *  before it there from the first thing that is not head content on. */
  adopt(body: Element): void {
    // nodes moved, which no record of a chunk says
    if (this.recording) this.recording.unknown = true;
    const kids = this.root.children;
    const end = kids.length - 1;
    let start = 0;
    while (start < end && !startsBody(kids[start])) start += 1;
    if (start === end) return;
    const moved = kids.splice(start, end - start);
    const before = kids[start - 1] ?? null;
    body.prev = before;
    if (before) before.next = body;
    moved[0].prev = null;
    moved[moved.length - 1].next = null;
    for (const node of moved) node.parent = body;
    body.children.unshift(...moved);
    if (body.children.length > moved.length) {
      const first = body.children[moved.length];
      first.prev = moved[moved.length - 1];
      moved[moved.length - 1].next = first;
    }
  }

  /** Take what stands `fromTop` under what is open off the stack and leave
   *  all it holds open, which is the tree staying as it is. */
  removeOpen(fromTop: number): void {
    const [gone] = this.tagStack.splice(this.tagStack.length - 1 - fromTop, 1);
    if (gone instanceof Element && gone.name === 'p') this.paragraphs -= 1;
    this.openFormatting.delete(gone as Element);
    this._optionParsed(gone);
  }

  /** An option off the stack of open elements, its children parsed (HTML
   *  4.10.10): where it is selected, its select's selectedcontent elements
   *  hold copies of them. */
  private _optionParsed(node: ParentNode | undefined): void {
    if (!(node instanceof Element) || !anySelectedContent()) return;
    // one that takes many copies them all once, with all it holds parsed
    if (node.name === 'select' && isMultiple(node)) {
      this._updateSelectedContents(node);
      return;
    }
    if (node.name !== 'option') return;
    const select = selectOf(node);
    if (select && !isMultiple(select) && selectedOptions(select)[0] === node) {
      this._updateSelectedContents(select);
    }
  }

  override onclosetag(name?: string): void {
    if (name === 'p') this.paragraphs -= 1;
    this._afterPre = false;
    const closing = this.tagStack[this.tagStack.length - 1];
    super.onclosetag();
    if (this.openFormatting.size) {
      this.openFormatting.delete(closing as Element);
    }
    if (closing instanceof Element && closing.name === 'script') {
      if (this.endingScript) {
        this.endingScript = false;
        this.closedScript = closing;
        // against where the parse's root is now: what a script writes into a
        // frame is parsed in a tree of its own and moved (`_frameParsed`)
        const at = documentAround(closing);
        const root = this.tagStack[1] ?? closing;
        if (at && at !== documentAround(root as Element)) {
          UNENDED_SCRIPTS.add(closing);
        }
      } else {
        UNENDED_SCRIPTS.add(closing);
      }
      setScriptText(closing, childTextOf(closing));
    }
    this._optionParsed(closing);
  }

  override oncomment(data: string): void {
    this._afterPre = false;
    super.oncomment(data.includes('\0') ? data.replace(/\0/g, '\ufffd') : data);
  }

  override onprocessinginstruction(name: string, data: string): void {
    this._afterPre = false;
    const node = new ProcessingInstruction(name, data);
    this.addNode(node);
    const target = piTarget(node);
    if (target !== 'start' && target !== 'marker') return;
    const key = markerName(data);
    if (key === null) return;
    if (this._markerEpoch === markerEpoch) this._markerEpoch += 1;
    markerEpoch += 1;
    const list = this._markers.get(key);
    if (list) list.push(node);
    else this._markers.set(key, [node]);
  }

  override ontext(data: string): void {
    if (this._afterPre) {
      this._afterPre = false;
      const skip = data.startsWith('\r\n') ? 2 : data.startsWith('\n') ? 1 : 0;
      if (skip) {
        if (data.length === skip) return;
        data = data.slice(skip);
      }
    }
    const place =
      this.place ?? (this.patches.size ? this.patchAt(this._holder()) : null);
    if (place) {
      this._textAt(place, data);
      return;
    }
    super.ontext(data);
  }

  /** Text where `place` says, on the end of a text just before it, where
   *  there is one, as HTML's parser puts it (13.2.6.1, "insert a
   *  character"). */
  private _textAt(
    place: { parent: ParentNode; before: ChildNode | null },
    data: string,
  ): void {
    const { parent, before } = place;
    // nothing is put in a document as text (13.2.6.1, "insert a character")
    if (
      parent instanceof DomDocument &&
      !(parent instanceof ShadowRoot) &&
      this.inDocument()
    ) {
      return;
    }
    const prev = before
      ? before.prev
      : (parent.children[parent.children.length - 1] ?? null);
    if (prev instanceof Text) {
      if (this.inserted) {
        this.grew.push({
          text: prev,
          old: prev.data,
          at: this.inserted.length,
        });
      }
      prev.data += data;
      if (this.recording) this.recording.unknown = true;
    } else {
      const node = new Text(data);
      this.addNode(node);
    }
    this.lastNode = null;
  }
}

/** The documents XML's parser made or a script's API did, each by its
 *  content type: an XML document is one of these, whatever is in it. */
export const XML_DOCUMENTS = new WeakMap<Document, string>();

/** Whether any has been made in this process, which most never see. */
/** A document made to show what is no markup — an image, a media file —
 *  by the type it was served as (HTML 7.5.5, 7.5.6, "read-media"), which
 *  `document.contentType` reads. */
export const MEDIA_DOCUMENTS = new WeakMap<Document, string>();

/** The types a document shows an image or a media file for, rather than its
 *  bytes as text: an image that is no XML, and audio and video. */
export function showsMedia(type: string): boolean {
  const t = type.split(';')[0].trim().toLowerCase();
  return (
    (t.startsWith('image/') && !isXmlType(t)) ||
    /^(?:audio|video)\/./.test(t) ||
    t === 'application/ogg'
  );
}

/**
 * The markup of a document that shows an image or a media file (HTML 7.5.5
 * and 7.5.6): one `<img>` in the body for an image, and one `<video>` that
 * plays a media file, as Chromium's are.
 */
export function mediaDocumentHtml(url: string, type: string): string {
  const attr = (v: string): string =>
    v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const t = type.split(';')[0].trim().toLowerCase();
  if (t.startsWith('image/')) {
    return `<!doctype html><html><head></head><body><img src="${attr(url)}"></body></html>`;
  }
  return (
    '<!doctype html><html><head><meta name="viewport" ' +
    'content="width=device-width"></head>' +
    '<body style="margin: 0px; background: black;">' +
    '<video controls autoplay name="media" style="position: absolute; ' +
    'inset: 0px; margin: auto; max-width: 100%; max-height: 100%;">' +
    `<source src="${attr(url)}" type="${attr(t)}">` +
    '</video></body></html>'
  );
}

let xmlDocumentsMade = false;
export function anyXmlDocuments(): boolean {
  return xmlDocumentsMade;
}

/** A document made an XML document of a content type. */
export function markXmlDocument(document: Document, type: string): void {
  XML_DOCUMENTS.set(document, type);
  xmlDocumentsMade = true;
}

/** Whether a document is an XML document, which any element at its top is
 *  the root element of, where only an `<html>` is in HTML's. */
export function isXmlDocument(document: AnyNode | null): boolean {
  return !!document && XML_DOCUMENTS.has(document as Document);
}

/** Whether an element is the document's root, as `:root` has it: an `<html>`
 *  whose parent is the document, or which has none, as the one the cascade
 *  supplies where the markup has none — and not a shadow tree's, whose top is
 *  under its host. Taken for the root, the top of every tree was what a `rem`
 *  styled after it measured from, and GitHub's, sized in `rem`s, measured each
 *  build from the last. So were a fragment's elements and a `<body>` written
 *  alone, each of them the document's child: a `rem` came to the font size of
 *  the one styled before it, and in a restyle in place of the last there is. */
export function isRootElement(el: Element): boolean {
  const parent = el.parent;
  if (el.name !== 'html') {
    return (
      parent?.type === 'root' &&
      (isXmlDocument(parent) || isDocumentElementOf(el, parent))
    );
  }
  return !parent || (parent.type === 'root' && !(parent instanceof ShadowRoot));
}

/**
 * Whether an element at the top of a tree is its document's element though
 * it is no `<html>`: a doctype before it says the tree is a document, whose
 * element a script made a `<div>` (WPT's color-scheme-should-apply-to-root),
 * where a fragment's top elements stand in a body and are no root. Asked up
 * to the first element, which is a fragment's first child as a rule.
 */
export function isDocumentElementOf(el: Element, parent: AnyNode): boolean {
  if (parent instanceof ShadowRoot) return false;
  let doctype = false;
  for (const child of (parent as ParentNode).children) {
    if (child === el) return doctype;
    if (
      child.type === 'tag' ||
      child.type === 'script' ||
      child.type === 'style'
    ) {
      return false;
    }
    if (
      child.type === 'directive' &&
      (child as { name?: string }).name?.[0] === '!'
    ) {
      doctype = true;
    }
  }
  return false;
}

/** The `<link>` a style sheet's processing instruction stands for, by the
 *  instruction: what everything that reads sheets reads has an element. */
const INSTRUCTION_SHEETS = new WeakMap<AnyNode, Element>();
/** The instruction each such `<link>` stands for, which a page reads as its
 *  sheet's owner (CSSOM's `ownerNode`). */
const SHEET_INSTRUCTIONS = new WeakMap<Element, AnyNode>();

/**
 * The style sheets a document's prolog links (CSSOM's "xml-stylesheet"
 * rules): an `<?xml-stylesheet?>` before the root element, of no type or of
 * CSS's, that is no alternate. An XML document's parser makes one, and a
 * script may put one before an HTML document's root, which HTML's parser
 * reads as a comment and never makes. Each is a `<link>` of the document's that is
 * in no element, so everything that holds a page or a script back for a sheet
 * of its parser's holds them for this one, and takes it to come first
 * (`compareDocumentPosition` finds it among no children).
 */
export function instructionSheets(document: Document): Element[] {
  const out: Element[] = [];
  for (const kid of document.children) {
    if (isElement(kid)) break;
    if (kid.type !== 'directive' || kid.name !== '?xml-stylesheet') continue;
    let link = INSTRUCTION_SHEETS.get(kid);
    if (!link) {
      const said = pseudoAttributes(kid.data);
      const type = said.type?.trim().toLowerCase();
      const css =
        said.href &&
        (!type || type === 'text/css') &&
        said.alternate?.trim() !== 'yes';
      if (!css) continue;
      // its `href` is parsed as a URL, in UTF-8 whatever the document is in
      // (CSSOM 6.4.2), which a query past ASCII percent-encoded first says
      link = new Element('link', {
        ...said,
        href: utf8Escaped(said.href),
        rel: 'stylesheet',
      });
      link.namespace = HTML_NAMESPACE;
      link.parent = document;
      // an XML document's parser's, which holds its scripts as a `<link>` in
      // its head does; one a script put in holds nothing
      if (XML_DOCUMENTS.has(document)) PARSER_SHEETS.add(link);
      INSTRUCTION_SHEETS.set(kid, link);
      SHEET_INSTRUCTIONS.set(link, kid);
    }
    out.push(link);
  }
  return out;
}

/** The `<link>` an `<?xml-stylesheet?>` of `document`'s prolog stands for,
 *  where it links a sheet (`instructionSheets`), or null. */
export function instructionSheet(
  document: Document,
  instruction: AnyNode,
): Element | null {
  const link = instructionSheets(document).find(
    (each) => SHEET_INSTRUCTIONS.get(each) === instruction,
  );
  return link ?? null;
}

/** The instruction a `<link>` `instructionSheets` made stands for, or null. */
export function sheetInstruction(link: Element): AnyNode | null {
  return SHEET_INSTRUCTIONS.get(link) ?? null;
}

/** A URL with what is past ASCII in it percent-encoded as UTF-8, as URL's
 *  parser writes it in UTF-8, which a document's encoding then leaves as it
 *  is. A lone surrogate is U+FFFD, as the parser has it. */
function utf8Escaped(url: string): string {
  return url.replace(/[^\0-\x7f]+/g, (run) =>
    encodeURIComponent(
      run.replace(
        /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
        '\ufffd',
      ),
    ),
  );
}

/** What an instruction says in the form of attributes (XML Stylesheet 1.0),
 *  its references read: nothing, where any of it is not in that form. */
function pseudoAttributes(data: string): Record<string, string> {
  const said: Record<string, string> = {};
  const rest = data.replace(
    /\s*([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')\s*/g,
    (_, name: string, double?: string, single?: string) => {
      said[name] = decodeXmlText(double ?? single ?? '');
      return '';
    },
  );
  return rest ? {} : said;
}

/** Character references, and XML's five, read. */
function decodeXmlText(text: string): string {
  return text.replace(
    /&(?:(lt|gt|amp|quot|apos)|#(\d+)|#x([\da-fA-F]+));/g,
    (whole, name?: string, dec?: string, hex?: string) => {
      if (name) return XML_NAMED[name];
      const code = dec ? Number(dec) : parseInt(hex!, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    },
  );
}

const XML_NAMED: Record<string, string> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
};

/** The texts a CDATA section made: a text to everything but a serializer. */
export const CDATA_SECTIONS = new WeakSet<AnyNode>();

/** What stands in for a document that is not well-formed. */
export function parserError(): Element {
  const namespace = 'http://www.mozilla.org/newlayout/xml/parsererror.xml';
  const error = new Element('parsererror', { xmlns: namespace });
  error.namespace = namespace;
  const text = new Text('XML Parsing Error: not well-formed');
  text.parent = error;
  error.children.push(text);
  return error;
}

/** XML read: what is in the document, and whether it was well-formed. */
export interface XmlRead {
  kids: ChildNode[];
  wellFormed: boolean;
  /** The markup as `readProlog` left it, which a second reading starts
   *  from (`HtmlSource.setXml`). */
  text: string;
}

/**
 * XML parsed into nodes, each element in the namespace its `xmlns`
 * attributes put it in (Namespaces in XML 1.0, 6), and whether it was
 * well-formed: every end tag the one open, every element closed, one
 * root, no character a decoder had to replace. htmlparser2 reads XML
 * leniently, and a document that is not well-formed must run nothing —
 * Acid3's second XHTML frame has a stray `</strong>`.
 */
export function xmlTree(
  raw: string,
  /** Whether it was decoded from bytes, where a U+FFFD says some were none
   *  of the encoding's; in a page's own string it is a character. */
  decoded = true,
): XmlRead {
  const prolog = readProlog(raw);
  const { text } = prolog;
  const { parser, handler } = createXmlParser(prolog.defaults);
  handler.wellFormed =
    prolog.wellFormed && !(decoded && text.includes('\ufffd'));
  parser.write(text);
  if (parser.opened > 0) handler.wellFormed = false;
  parser.end();
  const kids = handler.root.children;
  if (
    kids.filter(isElement).length !== 1 ||
    kids.some((k) => k instanceof Text && /[^ \t\n\r]/.test(k.data))
  ) {
    handler.wellFormed = false;
  }
  for (const kid of kids) kid.parent = null;
  return { kids, wellFormed: handler.wellFormed, text };
}

/**
 * What XML's parser does to a tree: names and attributes as they were
 * written, each element in the namespace in scope for it, a CDATA section a
 * text that remembers it was one, and a prefix nothing bound the end of being
 * well-formed. None of what HTML's parser does for a document, so there is
 * no `<head>` a document did not write and no `<tbody>` either.
 */
class XmlHandler extends TreeHandler {
  override joinsTexts = false;
  /** The prefixes in scope, an entry for each element open and the
   *  document's under them, and the default namespace's under `''`. */
  private _scopes: Map<string, string>[] = [new Map()];
  /** Whether nothing has been read yet that a well-formed document has not. */
  wellFormed = true;
  /** The attributes an `<!ATTLIST>` gives what does not say them. */
  defaults: ReadonlyMap<string, ReadonlyMap<string, string>> | null = null;
  /** Asked of each `<script>` the parser closes: true pauses the parser
   *  behind it, for `HtmlSource` to hold it (`_readOnXml`). */
  stops: ((script: Element) => boolean) | null = null;
  /** Pauses the parser, for what `stops` said. */
  pause: (() => void) | null = null;

  override onopentag(name: string, attribs: Record<string, string>): void {
    const scopes = this._scopes;
    const outer = scopes[scopes.length - 1];
    let own = outer;
    for (const key in attribs) {
      if (key !== 'xmlns' && !key.startsWith('xmlns:')) continue;
      if (own === outer) own = new Map(outer);
      own.set(key === 'xmlns' ? '' : key.slice(6), attribs[key]);
    }
    const defaults = this.defaults?.get(name);
    if (defaults) {
      for (const [key, value] of defaults) attribs[key] ??= value;
    }
    const colon = name.indexOf(':');
    const prefix = colon < 0 ? '' : name.slice(0, colon);
    if (prefix && !own.has(prefix)) this.wellFormed = false;
    for (const key in attribs) {
      const at = key.indexOf(':');
      const of = at < 0 ? '' : key.slice(0, at);
      if (of && of !== 'xml' && of !== 'xmlns' && !own.has(of)) {
        this.wellFormed = false;
      }
    }
    super.onopentag(name, attribs);
    const opened = this.tagStack[this.tagStack.length - 1] as Element;
    opened.namespace = own.get(prefix) ?? '';
    // made, as the HTML parser makes one, of no registry where it says so,
    // and so what it holds (HTML's scoped registries)
    markParsedRegistry(opened);
    if (this.marksSheets) {
      const tag = tagOf(opened);
      if (tag === 'link' || tag === 'style' || tag === 'meta') {
        PARSER_SHEETS.add(opened);
      }
      if (tag === 'script') PARSER_SCRIPTS.set(opened, this.root);
    }
    scopes.push(own);
  }

  override onclosetag(): void {
    this._scopes.pop();
    const closing = this.tagStack[this.tagStack.length - 1];
    super.onclosetag();
    if (closing instanceof Element && tagOf(closing) === 'script') {
      setScriptText(closing, childTextOf(closing));
    }
    if (
      closing instanceof Element &&
      tagOf(closing) === 'script' &&
      this.stops?.(closing)
    ) {
      this.pause?.();
    }
  }

  override ontext(data: string): void {
    // white space outside the root element is no node of the document (XML
    // 1.0, 2.8, "Misc"): the line after a declaration, between instructions
    if (this.tagStack.length <= 1 && !/[^ \t\n\r]/.test(data)) return;
    super.ontext(data);
  }

  override oncdatastart(): void {
    this.lastNode = null;
  }

  override oncdataend(): void {
    if (this.lastNode) CDATA_SECTIONS.add(this.lastNode as Text);
    this.lastNode = null;
  }

  override onprocessinginstruction(name: string, data: string): void {
    // the prolog's declaration is no node (XML 1.0, 2.8)
    if (/^\?xml$/i.test(name)) return;
    super.onprocessinginstruction(
      name,
      name.startsWith('!')
        ? data
        : data.slice(name.length).replace(/\?$/, '').replace(/^\s+/, ''),
    );
  }
}

/** What `XmlParser` reads of htmlparser2's parser beyond its typed surface:
 *  the names open, top first, and a tag's name. */
interface XmlParserInternals {
  readonly stack: string[];
  getSlice(start: number, end: number): string;
}

/** htmlparser2's parser in XML's mode, with what it does not say kept: an
 *  end tag that is not the one open ends being well-formed. */
class XmlParser extends Parser {
  override onclosetag(start: number, endIndex: number): void {
    const self = this as unknown as XmlParserInternals;
    if (self.stack[0] !== self.getSlice(start, endIndex)) {
      (this.handler as XmlHandler).wellFormed = false;
    }
    super.onclosetag(start, endIndex);
  }

  readonly handler: XmlHandler;

  constructor(handler: XmlHandler) {
    super(handler, { xmlMode: true, decodeEntities: true });
    this.handler = handler;
  }

  /** How many elements are open. */
  get opened(): number {
    return (this as unknown as XmlParserInternals).stack.length;
  }
}

function createXmlParser(defaults: XmlHandler['defaults'] = null): {
  parser: XmlParser;
  handler: XmlHandler;
} {
  const handler = new XmlHandler(null, {
    withStartIndices: false,
    withEndIndices: false,
  });
  handler.defaults = defaults;
  const parser = new XmlParser(handler);
  handler.pause = () => parser.pause();
  return { parser, handler };
}

/** Whether a node is or holds a script that blocks the parser. */
function holdsBlockingScript(node: AnyNode, scripting: boolean): boolean {
  if (!isElement(node)) return false;
  if (blocksParser(node, scripting)) return true;
  return node.children.some((kid) => holdsBlockingScript(kid, scripting));
}

/**
 * What a chunk of a source did to its tree (`HtmlSource.takeAppended`):
 * the nodes the parser put in, in order — each at the end of what holds it,
 * the one place the parser puts anything — the texts it wrote on to that
 * were there before, and the attributes a second `<html>` or `<body>` set
 * on the first; and whether it did anything none of those say.
 */
/** A selectedcontent's children replaced by the parser, after the first
 *  `at` nodes it inserted (`Handler.replaced`). */
export interface ParsedReplace {
  at: number;
  target: Element;
  removed: ChildNode[];
  added: ChildNode[];
}

interface ParseRecord {
  added: ChildNode[];
  addedSet: Set<ChildNode>;
  grown: Text[];
  grownSet: Set<Text>;
  attributes: { target: Element; name: string; old: null }[];
  unknown: boolean;
  /** How much of `added` and `grown` the scan the record began after, or
   *  its last one, has taken in (`HtmlSource._extendFacts`). */
  factsAt: number;
  grownAt: number;
}

/** How deep a document's elements nest (`Handler.addNode`). */
const MAX_DEPTH = 256;

/** Text that is not all the white space HTML's parser leaves in the head. */
const NOT_SPACE = /[^ \t\n\f\r]/;

/** What is neither white space nor a NULL. */
const NOT_SPACE_OR_NULL = /[^ \t\n\f\r\0]/;

/** White space at the start of a text, and what is not white space. */
const LEADING_SPACE = /^[\t\n\f\r ]+/;
const NOT_SPACES = /[^\t\n\f\r ]/g;

/** What the tokenizer is set to where the tree builder makes no element of
 *  a tag that would have started raw text. */
const NO_SEQUENCE = new Uint8Array(0);

/** What ends a `<noscript>` read as raw text, `</noscript`, as htmlparser2's
 *  tokenizer spells the end of the elements it reads so. */
export const NOSCRIPT_END = new Uint8Array(
  [...'</noscript'].map((c) => c.charCodeAt(0)),
);

/** The end tags of the current node that "in body" has more to do for than
 *  closing it. */
const SPECIAL_END = new Set([
  'applet',
  'body',
  'form',
  'html',
  'marquee',
  'object',
  'template',
]);

/** The end tags each of a table's modes ignores. */
const IGNORED_IN_TABLE = new Set([
  'body',
  'caption',
  'col',
  'colgroup',
  'html',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
]);
const IGNORED_IN_CAPTION = new Set([
  'body',
  'col',
  'colgroup',
  'html',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
]);
const IGNORED_IN_BODY_OF_TABLE = new Set([
  'body',
  'caption',
  'col',
  'colgroup',
  'html',
  'td',
  'th',
  'tr',
]);
const IGNORED_IN_ROW = new Set([
  'body',
  'caption',
  'col',
  'colgroup',
  'html',
  'td',
  'th',
]);
const IGNORED_IN_CELL = new Set(['body', 'caption', 'col', 'colgroup', 'html']);

/** Whether an element opened before the body goes in the body HTML's
 *  parser implies, rather than in the head or the `<html>` itself. */
function inBody(name: string): boolean {
  return (
    name !== 'body' &&
    name !== 'frameset' &&
    name !== 'head' &&
    name !== 'html' &&
    !HEAD_CONTENT.has(name)
  );
}

/** Whether a node at the top of a document is where HTML's parser would
 *  have opened the body: an element that goes in one, or text. */
function startsBody(node: ChildNode): boolean {
  if (node instanceof Element) return inBody(node.name);
  return node instanceof Text && NOT_SPACE.test(node.data);
}

function createParser(
  declarative = true,
  document = false,
  /** An empty document to build in, rather than one of its own. */
  into: Document | null = null,
): {
  parser: DocumentParser;
  handler: Handler;
} {
  const handler = new Handler(null, {
    // Positions cost time and memory per node and nothing here reads them.
    withStartIndices: false,
    withEndIndices: false,
  });
  if (into) handler.buildIn(into);
  handler.declarative = declarative;
  const parser = new DocumentParser(handler, {
    lowerCaseTags: true,
    // in ASCII's case alone (HTML 13.2.5.33), which `onattribname` folds
    lowerCaseAttributeNames: false,
    // HTML closes an element written `<x/>` only where it is void, and so
    // closed anyway, or in SVG or MathML (HTML 13.2.6.5, "acknowledge the
    // self-closing flag"). A `<div/>` or an `<a href="" /*target="_blank"*/>`
    // — melbcss.com's, a comment that is no comment in a tag — opens an
    // element like any other, and closing it left the link's text outside
    // the link.
    recognizeSelfClosing: false,
    decodeEntities: true,
  });
  if (document) parser.asDocument();
  return { parser, handler };
}

/** What `DocumentParser` reads of htmlparser2's parser beyond its typed
 *  surface: the stack of open tag names, top first, its frames of what those
 *  hold, the tag being read and its tokenizer. Held to htmlparser2 12 by
 *  `test/html/document.test.ts`. */
/** What opens a CDATA section after its `<!`. */
const CDATA_OPEN = '[CDATA[';

interface ParserInternals {
  readonly stack: string[];
  readonly foreignContext: number[];
  readonly cbs: Handler;
  readonly tokenizer: TokenizerInternals;
  attribs: Record<string, string> | null;
  tagname: string;
  openTagStart: number;
  startIndex: number;
  endIndex: number;
  readTagName(start: number, endIndex: number): string;
  getSlice(start: number, end: number): string;
  popElement(implied: boolean): void;
}

/** What the parser reads of htmlparser2's tokenizer: whether the tag it
 *  has just read starts raw text, which the tree builder may say it does
 *  not (13.2.6.2). */
interface TokenizerInternals {
  isSpecial: boolean;
  currentSequence: Uint8Array;
}

/** HTML's insertion modes (13.2.4.1). "text" is the tokenizer's here, and
 *  "in select" and "in select in table" are gone from HTML. */
const INITIAL = 0;
const BEFORE_HTML = 1;
const BEFORE_HEAD = 2;
const IN_HEAD = 3;
const IN_HEAD_NOSCRIPT = 4;
const AFTER_HEAD = 5;
const IN_BODY = 6;
const IN_TABLE = 7;
const IN_TABLE_TEXT = 8;
const IN_CAPTION = 9;
const IN_COLUMN_GROUP = 10;
const IN_TABLE_BODY = 11;
const IN_ROW = 12;
const IN_CELL = 13;
const IN_TEMPLATE = 14;
const AFTER_BODY = 15;
const IN_FRAMESET = 16;
const AFTER_FRAMESET = 17;
const AFTER_AFTER_BODY = 18;
const AFTER_AFTER_FRAMESET = 19;

/** A table's row groups, and the end tags HTML takes by table scope. */
const SECTIONS = new Set(['tbody', 'thead', 'tfoot']);
const TABLE_END_TAGS = new Set([
  ...SECTIONS,
  'caption',
  'table',
  'td',
  'th',
  'tr',
]);

/** Where foster parenting takes what is out of place: what is inserted while
 *  one of these is the current node (13.2.6.1). */
const FOSTERING = new Set(['table', ...SECTIONS, 'tr']);

/** Where the stack is cleared back to, for a table, its body and a row. */
const TABLE_CONTEXT = new Set(['table', 'template', 'html']);
const TABLE_BODY_CONTEXT = new Set([...SECTIONS, 'template', 'html']);
const ROW_CONTEXT = new Set(['tr', 'template', 'html']);

/** The start tags a cell, a caption, a row or a row group closes for. */
const CELL_ENDERS = new Set([
  'caption',
  'col',
  'colgroup',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
]);

/** The start tags that close a `<p>` in button scope and are inserted. */
const BLOCKS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'center',
  'details',
  'dialog',
  'dir',
  'div',
  'dl',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'header',
  'hgroup',
  'main',
  'menu',
  'nav',
  'ol',
  'p',
  'search',
  'section',
  'summary',
  'ul',
]);

/** The end tags that pop to their element where it is in scope. */
const BLOCK_ENDS = new Set([...BLOCKS, 'button', 'listing', 'pre', 'select']);

const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

/** The elements a list keeps for what comes after them, and brings back
 *  where one is closed from under it (13.2.4.3). */
const FORMATTING = new Set([
  'a',
  'b',
  'big',
  'code',
  'em',
  'font',
  'i',
  'nobr',
  's',
  'small',
  'strike',
  'strong',
  'tt',
  'u',
]);

/** What "in head" takes wherever it is asked to (13.2.6.4.4). */
const HEAD_TAGS = new Set([
  'base',
  'basefont',
  'bgsound',
  'link',
  'meta',
  'noframes',
  'script',
  'style',
  'template',
  'title',
]);

/** The start tags "in body" has a rule of its own for, other than a block's
 *  and a formatting element's (13.2.6.4.7). */
const BODY_RULES = new Set([
  ...HEAD_TAGS,
  ...HEADINGS,
  ...TABLE_END_TAGS,
  'a',
  'applet',
  'area',
  'body',
  'br',
  'button',
  'col',
  'colgroup',
  'dd',
  'dt',
  'embed',
  'form',
  'frame',
  'frameset',
  'head',
  'hr',
  'html',
  'iframe',
  'image',
  'img',
  'input',
  'keygen',
  'li',
  'listing',
  'marquee',
  'math',
  'nobr',
  'noembed',
  'noscript',
  'object',
  'optgroup',
  'option',
  'param',
  'plaintext',
  'pre',
  'rb',
  'rp',
  'rt',
  'rtc',
  'select',
  'source',
  'svg',
  'textarea',
  'track',
  'wbr',
  'xmp',
]);

/** HTML's scopes (13.2.4.2), but for `html`: there is one, under everything. */
const SCOPE = new Set([
  'applet',
  'caption',
  'marquee',
  'object',
  'select',
  'table',
  'td',
  'template',
  'th',
]);
const LIST_SCOPE = new Set([...SCOPE, 'ol', 'ul']);
const BUTTON_SCOPE = new Set([...SCOPE, 'button']);
const TABLE_SCOPE = new Set(['table', 'template']);
const NO_SCOPE = new Set<string>();

/** HTML's special category (13.2.4.2), which "any other end tag" stops at
 *  and the adoption agency's furthest block is one of. */
const SPECIAL = new Set([
  ...BLOCKS,
  ...HEADINGS,
  ...TABLE_END_TAGS,
  ...HEAD_TAGS,
  'applet',
  'area',
  'body',
  'br',
  'button',
  'col',
  'colgroup',
  'dd',
  'dt',
  'embed',
  'form',
  'frame',
  'frameset',
  'head',
  'hr',
  'html',
  'iframe',
  'img',
  'input',
  'keygen',
  'li',
  'listing',
  'marquee',
  'noembed',
  'noscript',
  'object',
  'param',
  'plaintext',
  'pre',
  'select',
  'source',
  'textarea',
  'track',
  'wbr',
  'xmp',
]);
/** The same in SVG and MathML: their integration points. */
const SPECIAL_FOREIGN = new Set([
  'mi',
  'mo',
  'mn',
  'ms',
  'mtext',
  'annotation-xml',
  'foreignObject',
  'desc',
  'title',
]);

/** What an `<li>`, a `<dd>` and a `<dt>` look past for one to close. */
const SPECIAL_TO_AN_ITEM = new Set(
  [...SPECIAL].filter(
    (name) => name !== 'address' && name !== 'div' && name !== 'p',
  ),
);

/** What "generate implied end tags" pops, and what it pops "thoroughly". */
const ENDS_IMPLIED = new Set([
  'dd',
  'dt',
  'li',
  'optgroup',
  'option',
  'p',
  'rb',
  'rp',
  'rt',
  'rtc',
]);
const ENDS_THOROUGHLY = new Set([
  ...ENDS_IMPLIED,
  'caption',
  'colgroup',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
]);

/** The elements whose text the tokenizer reads raw, so that what comes in
 *  them is text whatever the mode (13.2.6.4.8, "text"). A `<plaintext>` is
 *  not one: its text is the body's, which the formatting elements open
 *  again around. */
const RAW_ELEMENTS = new Set([
  'iframe',
  'noembed',
  'noframes',
  'script',
  'style',
  'textarea',
  'title',
  'xmp',
]);

/** The elements a form owns (HTML 4.10.18.1, "listed"). */
const FORM_CONTROLS = new Set([
  'button',
  'fieldset',
  'input',
  'object',
  'output',
  'select',
  'textarea',
]);

/**
 * Whether a control the parser made is out of the form element pointer's
 * form and in the same tree as it (HTML 13.2.6.1, "create an element for
 * the token", step 12): a script moved an element still open around it out
 * of the form. Such a control is the form's all the same, and one in a
 * tree of its own, taken out of the document, is none's.
 */
const outsideButBeside = (el: Element, form: Element): boolean => {
  let top: AnyNode = el;
  for (let at = el.parent; at; at = at.parent) {
    if (at === form) return false;
    top = at;
  }
  let formTop: AnyNode = form;
  for (let at = form.parent; at; at = at.parent) formTop = at;
  return top === formTop;
};

/** The controls HTML's parser gave the `<form>` it met last, which they are
 *  not in: `<table><form><tr><td><input>` closes the form as it opens. */
const PARSED_FORMS = new WeakMap<Element, Element>();
/** And each such form's controls. */
const PARSED_CONTROLS = new WeakMap<Element, Element[]>();

/** Whether the parser has given any control a form it is not in. */
let parsedFormsMade = false;

/** The form the parser gave a control that is in none. */
export function parsedForm(el: Element): Element | null {
  return PARSED_FORMS.get(el) ?? null;
}

/**
 * What was taken out of the tree, `removed`, and what the parser gave a
 * form it is not in: each such control taken away from that form's tree
 * has its parser inserted flag unset and its owner reset (HTML 4.10.17.3,
 * the removing steps), which a form not around it is never again. One the
 * form went with keeps it, as one moved with the table its form is in does.
 */
export function forgetParsedForms(removed: AnyNode): void {
  if (!parsedFormsMade || !(removed instanceof Element)) return;
  const inside = (node: AnyNode): boolean => {
    for (let at: AnyNode | null = node; at; at = at.parent) {
      if (at === removed) return true;
    }
    return false;
  };
  const visit = (el: Element): void => {
    const form = PARSED_FORMS.get(el);
    if (form && !inside(form)) PARSED_FORMS.delete(el);
    // and a form taken away from its controls leaves them to what is
    // around them
    const given = PARSED_CONTROLS.get(el);
    if (given) {
      const kept = given.filter((c) => PARSED_FORMS.get(c) === el && inside(c));
      for (const control of given) {
        if (!kept.includes(control) && PARSED_FORMS.get(control) === el) {
          PARSED_FORMS.delete(control);
        }
      }
      PARSED_CONTROLS.set(el, kept);
    }
    for (const child of el.children) {
      if (child instanceof Element) visit(child);
    }
  };
  visit(removed);
}

/** A formatting element on the parser's list, with the attributes of the
 *  token it was made for, which what is made again for it takes. Null is a
 *  marker. */
type Formatting = {
  el: Element;
  name: string;
  attribs: Record<string, string>;
} | null;

/** The attributes of a formatting element's token that had none, shared. */
const NO_ATTRIBUTES: Record<string, string> = Object.freeze({}) as Record<
  string,
  string
>;

/** The public identifiers that put a document in quirks mode, by what each
 *  starts with (13.2.6.4.1), lower-cased. */
const QUIRKS_PREFIXES = [
  '+//silmaril//dtd html pro v0r11 19970101//',
  '-//as//dtd html 3.0 aswedit + extensions//',
  '-//advasoft ltd//dtd html 3.0 aswedit + extensions//',
  '-//ietf//dtd html 2.0 level 1//',
  '-//ietf//dtd html 2.0 level 2//',
  '-//ietf//dtd html 2.0 strict level 1//',
  '-//ietf//dtd html 2.0 strict level 2//',
  '-//ietf//dtd html 2.0 strict//',
  '-//ietf//dtd html 2.0//',
  '-//ietf//dtd html 2.1e//',
  '-//ietf//dtd html 3.0//',
  '-//ietf//dtd html 3.2 final//',
  '-//ietf//dtd html 3.2//',
  '-//ietf//dtd html 3//',
  '-//ietf//dtd html level 0//',
  '-//ietf//dtd html level 1//',
  '-//ietf//dtd html level 2//',
  '-//ietf//dtd html level 3//',
  '-//ietf//dtd html strict level 0//',
  '-//ietf//dtd html strict level 1//',
  '-//ietf//dtd html strict level 2//',
  '-//ietf//dtd html strict level 3//',
  '-//ietf//dtd html strict//',
  '-//ietf//dtd html//',
  '-//metrius//dtd metrius presentational//',
  '-//microsoft//dtd internet explorer 2.0 html strict//',
  '-//microsoft//dtd internet explorer 2.0 html//',
  '-//microsoft//dtd internet explorer 2.0 tables//',
  '-//microsoft//dtd internet explorer 3.0 html strict//',
  '-//microsoft//dtd internet explorer 3.0 html//',
  '-//microsoft//dtd internet explorer 3.0 tables//',
  '-//netscape comm. corp.//dtd html//',
  '-//netscape comm. corp.//dtd strict html//',
  "-//o'reilly and associates//dtd html 2.0//",
  "-//o'reilly and associates//dtd html extended 1.0//",
  "-//o'reilly and associates//dtd html extended relaxed 1.0//",
  '-//sq//dtd html 2.0 hotmetal + extensions//',
  '-//softquad software//dtd hotmetal pro 6.0::19990601::extensions to html 4.0//',
  '-//softquad//dtd hotmetal pro 4.0::19971010::extensions to html 4.0//',
  '-//spyglass//dtd html 2.0 extended//',
  '-//sun microsystems corp.//dtd hotjava html//',
  '-//sun microsystems corp.//dtd hotjava strict html//',
  '-//w3c//dtd html 3 1995-03-24//',
  '-//w3c//dtd html 3.2 draft//',
  '-//w3c//dtd html 3.2 final//',
  '-//w3c//dtd html 3.2//',
  '-//w3c//dtd html 3.2s draft//',
  '-//w3c//dtd html 4.0 frameset//',
  '-//w3c//dtd html 4.0 transitional//',
  '-//w3c//dtd html experimental 19960712//',
  '-//w3c//dtd html experimental 970421//',
  '-//w3c//dtd w3 html//',
  '-//w3o//dtd w3 html 3.0//',
  '-//webtechs//dtd mozilla html 2.0//',
  '-//webtechs//dtd mozilla html//',
];
const QUIRKS_EXACT = new Set([
  '-//w3o//dtd w3 html strict 3.0//en//',
  '-/w3c/dtd html 4.0 transitional/en',
  'html',
]);

/**
 * Whether a doctype, as htmlparser2 hands it over (`!DOCTYPE …`), puts the
 * document in quirks mode (13.2.6.4.1). Only `<p><table>` asks, and only
 * of a document with no doctype or an old one.
 */
function quirksDoctype(value: string): boolean {
  const m =
    /^!doctype(?:\s+([^\s>]+))?(?:\s+public\s*(?:"([^"]*)"?|'([^']*)'?))?(?:\s+(?:system\s*)?(?:"([^"]*)"?|'([^']*)'?))?/i.exec(
      value,
    );
  if (!m || !m[1] || m[1].toLowerCase() !== 'html') return true;
  const pub = (m[2] ?? m[3])?.toLowerCase();
  const sys = (m[4] ?? m[5])?.toLowerCase();
  if (sys === 'http://www.ibm.com/data/dtd/v11/ibmxhtml1-transitional.dtd') {
    return true;
  }
  if (pub === undefined) return false;
  if (QUIRKS_EXACT.has(pub)) return true;
  if (QUIRKS_PREFIXES.some((prefix) => pub.startsWith(prefix))) return true;
  // an empty system identifier is as good as none (whatwg/html#12023)
  return (
    !sys &&
    (pub.startsWith('-//w3c//dtd html 4.01 frameset//') ||
      pub.startsWith('-//w3c//dtd html 4.01 transitional//'))
  );
}

/**
 * Whether a doctype that does not put the document in quirks mode puts it
 * in limited-quirks mode (13.2.6.4.1): XHTML 1.0's frameset and
 * transitional ones, and HTML 4.01's with a system identifier.
 */
function limitedQuirksDoctype(value: string): boolean {
  const m =
    /^!doctype(?:\s+([^\s>]+))?(?:\s+public\s*(?:"([^"]*)"?|'([^']*)'?))?(?:\s+(?:system\s*)?(?:"([^"]*)"?|'([^']*)'?))?/i.exec(
      value,
    );
  if (!m) return false;
  const pub = (m[2] ?? m[3])?.toLowerCase();
  if (pub === undefined) return false;
  const sys = m[4] ?? m[5];
  return (
    pub.startsWith('-//w3c//dtd xhtml 1.0 frameset//') ||
    pub.startsWith('-//w3c//dtd xhtml 1.0 transitional//') ||
    (!!sys &&
      (pub.startsWith('-//w3c//dtd html 4.01 frameset//') ||
        pub.startsWith('-//w3c//dtd html 4.01 transitional//')))
  );
}

/**
 * What an SVG or MathML element made in `around`, under `holder`, holds
 * (13.2.6.5): a name is an integration point in its own language only, so
 * in SVG an `<mi>` and a `<math>` are SVG's, and in MathML a `<title>` and
 * an `<svg>` MathML's, but for an `<svg>` an `<annotation-xml>` opens, and
 * an `<annotation-xml>` that says it holds HTML is a point. From HTML, an
 * `<svg>` and a `<math>` start their languages.
 */
export function frameOf(
  name: string,
  around: number,
  holder: string | undefined,
  attribs: Record<string, string>,
): number {
  if (around === NOT_FOREIGN) {
    return name === 'svg' ? IN_SVG : name === 'math' ? IN_MATHML : NOT_FOREIGN;
  }
  if (around === IN_SVG) {
    return SVG_POINTS.has(name.toLowerCase()) ? NOT_FOREIGN : IN_SVG;
  }
  if (name === 'svg' && holder === 'annotation-xml') return IN_SVG;
  return MATHML_POINTS.has(name) ||
    (name === 'annotation-xml' &&
      HTML_ENCODINGS.has((attribs.encoding ?? '').toLowerCase()))
    ? NOT_FOREIGN
    : IN_MATHML;
}

/** Whether attributes are the same, for the list's three of a kind. */
function sameAttributes(
  a: Record<string, string>,
  b: Record<string, string>,
): boolean {
  let count = 0;
  for (const key in a) {
    if (b[key] !== a[key]) return false;
    count += 1;
  }
  for (const _ in b) count -= 1;
  return count === 0;
}

/** A node put in `parent` before `before`, or at its end, taken from
 *  wherever it was. Nothing is told: the parser is building the tree. */
function putNode(
  parent: ParentNode,
  node: ChildNode,
  before: ChildNode | null = null,
): void {
  takeNode(node);
  const kids = parent.children;
  const at = before ? kids.indexOf(before) : -1;
  const prev =
    at >= 0 ? (kids[at - 1] ?? null) : (kids[kids.length - 1] ?? null);
  if (at >= 0) kids.splice(at, 0, node);
  else kids.push(node);
  node.parent = parent;
  node.prev = prev;
  node.next = at >= 0 ? before : null;
  if (prev) prev.next = node;
  if (at >= 0 && before) before.prev = node;
}

/**
 * What the adoption agency moves, put where it goes, or dropped where it
 * cannot go there: a script the parser ran may have put the place inside the
 * node, across a shadow root or a template's contents too, or made it a
 * document with an element already. HTML's prose has no guard; WebKit skips
 * the move, and WPT's adoption-agency-reparenting tests with it. Moved all the
 * same, a tree held itself, and every walk of it ran out of stack.
 */
function moveNode(
  parent: ParentNode,
  node: ChildNode,
  before: ChildNode | null,
  /** Whether a document is one, and no fragment's root. */
  inDocument: boolean,
): void {
  const fits = (!inDocument || fitsIn(parent, node)) && !isInside(parent, node);
  if (fits) putNode(parent, node, before);
  else takeNode(node);
}

/** Whether `node` is `parent` or anywhere around it, across a shadow root or
 *  a template's contents too (DOM 4.2.3, "host-including inclusive
 *  ancestor"): put in there, it would hold itself, and a walk of the tree
 *  would never end. */
function isInside(parent: AnyNode, node: AnyNode): boolean {
  for (let at: AnyNode | null = parent; at;) {
    if (at === node) return true;
    at =
      at.parent ??
      (at instanceof ShadowRoot ? at.host : (CONTENT_HOSTS.get(at) ?? null));
  }
  return false;
}

/** A node taken out of its parent, if it has one. */
function takeNode(node: ChildNode): void {
  const parent = node.parent;
  if (!parent) return;
  const kids = parent.children;
  const at = kids.indexOf(node);
  if (at >= 0) kids.splice(at, 1);
  if (node.prev) node.prev.next = node.next;
  if (node.next) node.next.prev = node.prev;
  node.prev = null;
  node.next = null;
  node.parent = null;
}

/** htmlparser2's foreign contexts, which it does not export. */
export const NOT_FOREIGN = 0;
export const IN_SVG = 1;
export const IN_MATHML = 2;

/** The names htmlparser2 keeps a frame of `foreignContext` for, which go by
 *  the name and not the language: `popElement` drops one for each. */
const FRAMED = new Set([
  'annotation-xml',
  'desc',
  'foreignObject',
  'math',
  'mi',
  'mn',
  'mo',
  'ms',
  'mtext',
  'svg',
  'title',
]);

/**
 * What the parser says of an element it made in a drawing or a `<math>`
 * (`isForeign`): the names the scan and a page's reads take as HTML's, each of
 * which HTML's parser makes something else there. An `<img>` and an `<embed>`
 * end foreign content instead (`BREAKS_OUT`). SVG has a `<style>` and a
 * `<script>` of its own, so those say so in MathML alone (`isStyleOrScript`).
 */
const MARKED = new Set([
  'base',
  'image',
  'input',
  'link',
  'object',
  'script',
  'style',
  'title',
  'video',
]);

/**
 * The start tags that end foreign content, as all three engines have them
 * (HTML 13.2.6.5). A `<font>` with a `color`, a `face` or a `size` is one too,
 * which `_startTag` asks once its attributes are read.
 */
export const BREAKS_OUT = new Set([
  'b',
  'big',
  'blockquote',
  'body',
  'br',
  'center',
  'code',
  'dd',
  'div',
  'dl',
  'dt',
  'em',
  'embed',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'head',
  'hr',
  'i',
  'img',
  'li',
  'listing',
  'menu',
  'meta',
  'nobr',
  'ol',
  'p',
  'pre',
  'ruby',
  's',
  'small',
  'span',
  'strike',
  'strong',
  'sub',
  'sup',
  'table',
  'tt',
  'u',
  'ul',
  'var',
]);

/**
 * htmlparser2's tokenizer, with HTML's tree construction in place of
 * htmlparser2's (13.2.6): the insertion modes, the list of active formatting
 * elements and the adoption agency, foster parenting, and the stack of open
 * elements its scopes are read from. htmlparser2 keeps a table of what each
 * start tag closes and asks the top of the stack alone, and closes the
 * nearest element of an end tag's name whatever stands between.
 *
 * A start tag is acted on once its attributes are read (`_tag`), since what
 * an `<input>` in a table, a `<font>` in a drawing or an `<annotation-xml>`
 * does turns on them. What is open is two stacks kept in step: htmlparser2's
 * of names, top first, with its frames of the language each holds, and the
 * handler's of nodes, the document's root under all of them. The tokenizer
 * decides raw text as it reads a tag's name, and is told so where the tree
 * builder makes no element of the tag (`_tag`).
 *
 * A source is a document or a fragment. A document is parsed as HTML's
 * parser parses one, into an `<html>` with its head and its body, and a
 * source becomes one with a doctype, an `<html>` or a `<head>` at its start,
 * or where `HtmlSource` says so (`asDocument`). A fragment is read as the
 * content of its context (`readIn`), or of a body the root stands in for:
 * no `<html>`, no `<head>`, and a `<body>` written in it takes in what came
 * before it.
 */
/** How far before a slice it reads `DocumentParser` keeps the input it was
 *  handed: past the character before a comment, which is read again. */
const SLICE_LOOKBACK = 64;

class DocumentParser extends Parser {
  constructor(...args: ConstructorParameters<typeof Parser>) {
    super(...args);
    // whether what it reads is a document's, whose root takes no text and
    // one element, or a fragment's, whose root takes anything (`fitsIn`)
    const cbs = (this as unknown as ParserInternals).cbs as unknown;
    if (cbs instanceof TreeHandler) cbs.inDocument = () => !this._fragment;
    // htmlparser2's `getSlice` lets go of every buffer before the one it
    // reads from, so a range read again, or one starting a character before
    // it — a doctype read for its quirks and then by the parser itself, `<?`
    // and `<![CDATA[` looked for before a comment is read — comes back cut
    // where the input came a character at a time (`html5lib_write_single`).
    // Read here without moving on, and let go only of what ends well before
    const reader = this as unknown as {
      getSlice(start: number, end: number): string;
      buffers: string[];
      bufferOffset: number;
      writeIndex: number;
    };
    reader.getSlice = (start: number, end: number): string => {
      if (start === end) return '';
      const buffers = reader.buffers;
      while (
        buffers.length > 1 &&
        reader.bufferOffset + buffers[0].length <= start - SLICE_LOOKBACK
      ) {
        reader.bufferOffset += buffers[0].length;
        reader.writeIndex -= 1;
        buffers.shift();
      }
      let text = '';
      let at = reader.bufferOffset;
      for (const buffer of buffers) {
        if (at >= end) break;
        const from = Math.max(start - at, 0);
        const to = Math.min(end - at, buffer.length);
        if (to > from) text += buffer.slice(from, to);
        at += buffer.length;
      }
      return text;
    };
    const slice = reader.getSlice;
    let last: { start: number; end: number; text: string } | null = null;
    reader.getSlice = (start: number, end: number): string => {
      if (last && last.start === start && last.end === end) return last.text;
      const text = slice.call(this, start, end);
      last = { start, end, text };
      return text;
    };
    // a doctype the input ends in is emitted, in quirks mode (HTML
    // 13.2.5.54 to 13.2.5.67, EOF), where htmlparser2's tokenizer drops it:
    // `<!DOCTYPE` and `<!DOCTYPE html pu` are doctypes. Its states are none
    // of its exports, so what is left of the input says it is one
    const tokenizer = (this as unknown as { tokenizer: unknown }).tokenizer as {
      sectionStart: number;
      handleTrailingMarkupDeclaration(endIndex: number): boolean;
    };
    followScriptData(tokenizer);
    const trailing = tokenizer.handleTrailingMarkupDeclaration;
    tokenizer.handleTrailingMarkupDeclaration = (endIndex: number) => {
      const self = this as unknown as ParserInternals;
      const start = tokenizer.sectionStart;
      if (
        start < endIndex &&
        /^doctype/i.test(self.getSlice(start, endIndex)) &&
        trailing.call(tokenizer, endIndex)
      ) {
        this._quirksAtEnd = true;
        this.ondeclaration(start, endIndex);
        return true;
      }
      return trailing.call(tokenizer, endIndex);
    };
  }

  /** Whether a doctype was cut short by the end of the input, which puts
   *  the document in quirks mode. */
  private _quirksAtEnd = false;
  private _mode = IN_BODY;
  /** The mode "in table text" goes back to. */
  private _original = IN_BODY;
  private _templateModes: number[] = [];
  /** The list of active formatting elements (13.2.4.3). */
  private _formatting: Formatting[] = [];
  private _framesetOk = true;
  /** Whether what is inserted goes in front of the table, where the current
   *  node is one of a table's parts (13.2.6.1). */
  private _foster = false;
  /** "In table text"'s pending characters, and whether all of them are
   *  white space. */
  private _pending: string[] = [];
  private _pendingSpace = true;
  private _head: Element | null = null;
  private _body: Element | null = null;
  private _quirks = false;
  /** A fragment's mode, its context's document's. */
  set quirks(quirks: boolean) {
    this._quirks = quirks;
  }
  /** Whether the source is a fragment, which no `<html>` holds. */
  private _fragment = true;
  /** Whether the fragment is read as an element's content (`readIn`), which
   *  nothing in it makes a document. */
  private _contextual = false;
  /** What a fragment is read in (`readIn`). */
  private _context = NOT_FOREIGN;
  /** What it is read as the content of, where that is HTML's: the part of a
   *  table a row is read in, a `<select>`, or a `<template>`, which holds
   *  any; '' for a body. */
  private _holder = '';
  /** The name of the element `_insert` made last, which a raw text element's
   *  start tag checks it made. */
  private _made = '';
  /** Whether a carriage return ended the last chunk, whose line feed a next
   *  one may start with. */
  private _carriage = false;
  /** Whether the document runs scripts, which reads a `<noscript>`'s
   *  content as text (13.2.6.4.4). */
  private _scripting = false;
  /** Whether a `<plaintext>` has started, after which the tokenizer reads
   *  everything as text, a NULL as U+FFFD among it. */
  private _plaintext = false;
  /** Where each line of what was read starts, and how much was read: what
   *  an index the tokenizer gives is found on a line by (`_at`). */
  private _lineStarts: number[] = [0];
  private _read = 0;

  /** Whether the fragment's context element is itself not HTML's
   *  (`readIn`), which is the adjusted current node while nothing is open. */
  private _contextForeign = false;

  /**
   * Whether a CDATA section is one, and not a bogus comment: where the
   * adjusted current node is an element not in HTML's namespace (13.2.5.42,
   * "markup declaration open state"), whatever its content is. An
   * integration point's content is HTML, and it is SVG's or MathML's.
   */
  private _cdataAllowed(): boolean {
    const self = this as unknown as ParserInternals;
    const T = self.cbs.openNodes;
    if (T.length <= 1) return this._contextual && this._contextForeign;
    const current = T[T.length - 1];
    return (
      current instanceof Element && namespaceOf(current) !== HTML_NAMESPACE
    );
  }

  override isInForeignContext(): boolean {
    return (
      (this as unknown as ParserInternals).foreignContext[0] !== NOT_FOREIGN
    );
  }

  /** Parse as a document whose scripts run, where a `<noscript>` holds its
   *  content as text, or as one with scripting off, where it holds markup. */
  setScripting(on: boolean): void {
    this._scripting = on;
  }

  /** A document from its first token, as `HtmlSource` asks for one. */
  asDocument(): void {
    this._fragment = false;
    this._mode = INITIAL;
  }

  /** Read what comes as what an element of `namespace` holds, as `innerHTML`
   *  reads it (HTML 13.4): in SVG a `<path/>` closes itself and a `clipPath`
   *  keeps its capital, and read as HTML `<path/><path/>` nested. `holder` is
   *  the element's name where it is HTML's, and `form` the form around it. */
  readIn(
    namespace: string | undefined,
    holder: string,
    form: Element | null,
    /** Whether the context element is itself SVG's or MathML's, an
     *  integration point among them, whose content is HTML. */
    foreign = false,
  ): void {
    const self = this as unknown as ParserInternals;
    this._contextForeign = foreign;
    this._context =
      namespace === SVG_NS
        ? IN_SVG
        : namespace === MATHML_NS
          ? IN_MATHML
          : NOT_FOREIGN;
    self.foreignContext[0] = this._context;
    this._holder = holder;
    this._contextual = true;
    self.cbs.form = form;
    // the context's form owns them where it is in a document
    let top: AnyNode | null = form;
    while (top?.parent) top = top.parent;
    self.cbs.formConnected = top instanceof DomDocument;
    if (holder === 'template') this._templateModes.push(IN_TEMPLATE);
    this._resetMode();
  }

  override reset(): void {
    super.reset();
    this._mode = this._fragment ? IN_BODY : INITIAL;
    this._original = IN_BODY;
    this._templateModes = [];
    this._formatting = [];
    this._framesetOk = true;
    this._foster = false;
    this._pending = [];
    this._head = null;
    this._body = null;
    this._setQuirks(false);
    this._carriage = false;
    this._plaintext = false;
    this._lineStarts = [0];
    this._read = 0;
  }

  /** A chunk with its line breaks as HTML's input stream has them (13.2.3.5):
   *  a carriage return and a line feed one line feed, and a carriage return
   *  alone too, across chunks as within one. */
  override write(chunk: string): void {
    if (this._carriage && chunk.charCodeAt(0) === 10) chunk = chunk.slice(1);
    this._carriage = chunk.charCodeAt(chunk.length - 1) === 13;
    if (chunk.includes('\r')) chunk = chunk.replace(/\r\n?/g, '\n');
    for (
      let at = chunk.indexOf('\n');
      at >= 0;
      at = chunk.indexOf('\n', at + 1)
    ) {
      this._lineStarts.push(this._read + at + 1);
    }
    this._read += chunk.length;
    super.write(chunk);
  }

  /** Where the element just made was read (`SourcePosition`). */
  private _place(): void {
    const self = this as unknown as ParserInternals;
    const [line, column] = this._at(self.openTagStart);
    const [contentLine, contentColumn] = this._at(self.endIndex + 1);
    SOURCE_AT.set(this._current(), {
      line,
      column,
      contentLine,
      contentColumn,
    });
  }

  /** An index into what was read, as a line and a column from 1 each. */
  private _at(index: number): [number, number] {
    const starts = this._lineStarts;
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= index) low = mid;
      else high = mid - 1;
    }
    return [low + 1, index - starts[low] + 1];
  }

  // --- tokens -----------------------------------------------------------------

  /** Whether the tag being read has named an attribute twice. */
  private _duplicated = false;

  override onattribname(start: number, endIndex: number): void {
    super.onattribname(start, endIndex);
    const self = this as unknown as { attribname: string };
    const name = self.attribname;
    if (/[A-Z]/.test(name)) self.attribname = asciiLower(name);
  }

  override onattribend(quote: number, endIndex: number): void {
    const self = this as unknown as ParserInternals & {
      attribname: string;
      attribvalue: string;
    };
    // a NULL in an attribute's name or its value is U+FFFD (HTML 13.2.5.33
    // to 13.2.5.38), after a `&` as anywhere else
    if (self.attribname.includes('\0')) {
      self.attribname = self.attribname.replace(/\0/g, '\ufffd');
    }
    if (self.attribvalue.includes('\0')) {
      self.attribvalue = self.attribvalue.replace(/\0/g, '\ufffd');
    }
    if (self.attribs && Object.hasOwn(self.attribs, self.attribname)) {
      this._duplicated = true;
    }
    super.onattribend(quote, endIndex);
  }

  override onopentagname(start: number, endIndex: number): void {
    this._duplicated = false;
    const self = this as unknown as ParserInternals;
    // what broke out of a fragment's context left it until it closed
    if (!self.stack.length) self.foreignContext[0] = this._context;
    let name = self.readTagName(start, endIndex);
    const { foreignContext } = self;
    // SVG's casing, which it finds for an element open anywhere, as an end
    // tag wants, is only in SVG for a start tag
    if (foreignContext.length > 1 && foreignContext[0] !== IN_SVG) {
      name = name.toLowerCase();
    }
    self.endIndex = endIndex;
    self.openTagStart = self.startIndex;
    self.tagname = name;
    self.attribs = {};
  }

  override onopentagend(endIndex: number): void {
    const self = this as unknown as ParserInternals;
    self.cbs.textRun = null;
    self.endIndex = endIndex;
    this._tag(false);
    self.startIndex = endIndex + 1;
  }

  override onselfclosingtag(endIndex: number): void {
    const self = this as unknown as ParserInternals;
    self.cbs.textRun = null;
    self.endIndex = endIndex;
    this._tag(true);
    self.startIndex = endIndex + 1;
  }

  /** A start tag whose attributes are read. Where it started raw text in the
   *  tokenizer and the tree builder made no element of it, as it makes none
   *  of a `<textarea>` in a frameset, the text is HTML's after all. */
  private _tag(selfClosing: boolean): void {
    const self = this as unknown as ParserInternals;
    const name = self.tagname;
    const attribs = self.attribs ?? {};
    self.attribs = null;
    self.tagname = '';
    if (this._mode === IN_TABLE_TEXT) this._flushTableText();
    this._made = '';
    // a drawing's `<script/>` is acted on as though its end tag came, so
    // it is one the parser ended (13.2.6.5)
    self.cbs.endingScript = selfClosing && name === 'script';
    this._startTag(name, attribs, selfClosing);
    self.cbs.endingScript = false;
    const tokenizer = self.tokenizer;
    if (
      tokenizer.isSpecial &&
      (this._made !== name || self.stack[0] !== name)
    ) {
      tokenizer.isSpecial = false;
      tokenizer.currentSequence = NO_SEQUENCE;
    } else if (
      name === 'noscript' &&
      this._scripting &&
      this._made === name &&
      self.stack[0] === name &&
      self.foreignContext[0] === NOT_FOREIGN
    ) {
      // where scripts run, what it holds is text, which the tokenizer reads
      // to its end tag as it reads a `<noembed>`'s
      tokenizer.isSpecial = true;
      tokenizer.currentSequence = NOSCRIPT_END;
    }
  }

  /** Whether the current node is one whose text the tokenizer reads raw. */
  private _inRawText(): boolean {
    const { stack, foreignContext } = this as unknown as ParserInternals;
    const top = stack[0];
    return (
      (RAW_ELEMENTS.has(top) || (top === 'noscript' && this._scripting)) &&
      (foreignContext.length === 1 || this._isHtml(0))
    );
  }

  override onclosetag(start: number, endIndex: number): void {
    const self = this as unknown as ParserInternals;
    const name = self.readTagName(start, endIndex);
    self.cbs.textRun = null;
    self.endIndex = endIndex;
    if (this._mode === IN_TABLE_TEXT) this._flushTableText();
    // the script this pops first, if any, is the one it ends
    self.cbs.endingScript = name === 'script';
    // what nearly every end tag is: the current node's, in a mode with
    // nothing to say of it, or the end of raw text, which HTML's "text"
    // mode closes whatever the mode it came from (13.2.6.4.8); and a
    // formatting element's, where it is the current node and the last on
    // the list, which is all the adoption agency would do for it
    const list = this._formatting;
    if (
      list.length &&
      self.stack[0] === name &&
      this._mode === IN_BODY &&
      self.foreignContext[0] === NOT_FOREIGN &&
      list[list.length - 1]?.el === this._current()
    ) {
      list.pop();
      self.popElement(false);
    } else if (
      self.stack[0] === name &&
      (RAW_ELEMENTS.has(name) || (name === 'noscript' && this._scripting)
        ? this._inRawText()
        : this._mode === IN_BODY &&
          !FORMATTING.has(name) &&
          !SPECIAL_END.has(name) &&
          self.foreignContext[0] === NOT_FOREIGN)
    ) {
      self.popElement(false);
    } else {
      this._endTag(name);
    }
    self.cbs.endingScript = false;
    self.startIndex = endIndex + 1;
  }

  override ontext(start: number, endIndex: number): void {
    const self = this as unknown as ParserInternals;
    const data = self.getSlice(start, endIndex);
    self.endIndex = endIndex - 1;
    this._characters(data);
    self.startIndex = endIndex;
  }

  override ontextentity(cp: number, endIndex: number): void {
    const self = this as unknown as ParserInternals;
    self.endIndex = endIndex - 1;
    this._characters(String.fromCodePoint(cp));
    self.startIndex = endIndex;
  }

  override oncomment(start: number, endIndex: number, offset: number): void {
    // a CDATA section the input ended in: the tokenizer hands it on as a
    // comment, which HTML makes it only outside foreign content (13.2.5.42,
    // "CDATA section state", EOF), and in SVG or MathML it is its text. Told
    // from a comment that starts `[CDATA[` by what is before it, `<!` and
    // not `<!--`
    if (
      offset === 0 &&
      this._cdataAllowed() &&
      this._cdataAtEnd(start, endIndex)
    ) {
      this.oncdata(start + CDATA_OPEN.length, endIndex, 0);
      return;
    }
    if (offset === 0 && this._markerAt(start, endIndex)) return;
    this._comment(() => super.oncomment(start, endIndex, offset));
  }

  /** A bogus comment `<?` opened that is a declarative partial update's
   *  marker, made the processing instruction it is (WICG's declarative
   *  partial updates: `<?start name>`, `<?end>`, `<?marker name>`, their
   *  targets in this case alone). Any other stays a comment, as HTML has
   *  it. */
  private _markerAt(start: number, endIndex: number): boolean {
    const self = this as unknown as ParserInternals & {
      getSlice(start: number, end: number): string;
    };
    let value: string;
    try {
      if (self.getSlice(start - 1, start + 1) !== '<?') return false;
      value = self.getSlice(start + 1, endIndex);
    } catch {
      return false;
    }
    const target = MARKER_PI.exec(value)?.[1];
    if (!target) return false;
    const data = value
      .slice(target.length)
      .replace(/\?$/, '')
      .replace(/^[\t\n\f\r ]+/, '');
    this._comment(() => {
      const cbs = self.cbs as unknown as {
        onprocessinginstruction(name: string, data: string): void;
      };
      cbs.onprocessinginstruction(`?${target}`, data);
    });
    return true;
  }

  private _cdataAtEnd(start: number, endIndex: number): boolean {
    const self = this as unknown as ParserInternals;
    try {
      return (
        endIndex - start >= CDATA_OPEN.length &&
        self.getSlice(start - 1, start + CDATA_OPEN.length) === `!${CDATA_OPEN}`
      );
    } catch {
      return false;
    }
  }

  override oncdata(start: number, endIndex: number, offset: number): void {
    // in HTML it is a comment, and in SVG or MathML text, their integration
    // points included, which the tree builder takes as its characters: a
    // NULL among them is U+FFFD, and none in an integration point
    if (this._cdataAllowed()) {
      const self = this as unknown as ParserInternals & {
        getSlice(start: number, end: number): string;
      };
      const data = self.getSlice(start, endIndex - offset);
      self.endIndex = endIndex;
      if (data) this._characters(data);
      self.startIndex = endIndex + 1;
    } else this._comment(() => super.oncdata(start, endIndex, offset));
  }

  override onprocessinginstruction(start: number, endIndex: number): void {
    this._comment(() => super.onprocessinginstruction(start, endIndex));
  }

  /** A comment, where the mode puts one: in the document before the
   *  `<html>` and after it, in the `<html>` after the body, and anywhere
   *  else at the current node. */
  private _comment(insert: () => void): void {
    const self = this as unknown as ParserInternals;
    if (this._mode === IN_TABLE_TEXT) this._flushTableText();
    const cbs = self.cbs;
    const mode = this._mode;
    if (
      mode === INITIAL ||
      mode === BEFORE_HTML ||
      mode === AFTER_AFTER_BODY ||
      mode === AFTER_AFTER_FRAMESET
    ) {
      cbs.place = { parent: cbs.root, before: null };
    } else if (mode === AFTER_BODY) {
      // the `<html>`, which the root stands in for in a fragment
      const html = this._fragment ? cbs.root : (cbs.openNodes[1] ?? cbs.root);
      cbs.place = { parent: html, before: null };
    }
    insert();
    cbs.place = null;
  }

  override ondeclaration(start: number, endIndex: number): void {
    const self = this as unknown as ParserInternals;
    self.cbs.textRun = null;
    if (this._mode === IN_TABLE_TEXT) this._flushTableText();
    // a fragment with nothing in it yet is a document from its doctype on
    if (this._fragment && this._mode === IN_BODY && this._atStart()) {
      this._fragment = false;
      this._mode = INITIAL;
      this._dropLeadingSpace();
    }
    if (this._mode !== INITIAL) {
      self.startIndex = endIndex + 1;
      return;
    }
    const doctype = '!' + self.getSlice(start, endIndex);
    this._setQuirks(
      this._quirksAtEnd || quirksDoctype(doctype),
      limitedQuirksDoctype(doctype),
    );
    super.ondeclaration(start, endIndex);
    this._mode = BEFORE_HTML;
  }

  /** The end of the input (13.2.6.4.7, "an end-of-file token"): what a
   *  document has yet to have, and the templates left open closed. */
  override onend(): void {
    if (this._mode === IN_TABLE_TEXT) this._flushTableText();
    // raw text ends with the input, and its element with it (13.2.6.4.8)
    if (this._inRawText()) this._pop();
    for (let guard = 0; guard < 16; guard++) {
      const mode = this._mode;
      if (mode === INITIAL) this._initialElse();
      else if (mode === BEFORE_HTML) this._insertHtml({});
      else if (mode === BEFORE_HEAD) this._insertHead({});
      else if (mode === IN_HEAD || mode === IN_HEAD_NOSCRIPT) {
        this._pop();
        this._mode = mode === IN_HEAD ? AFTER_HEAD : IN_HEAD;
      } else if (mode === AFTER_HEAD) this._insertBody({}, true);
      else if (this._templateModes.length && this._templateOpen() >= 0) {
        if (!this._endOfTemplate()) break;
      } else break;
    }
    super.onend();
  }

  // --- text -------------------------------------------------------------------

  /** Characters, as each mode takes them. */
  private _characters(data: string): void {
    const self = this as unknown as ParserInternals;
    const { stack, cbs } = self;
    // raw text is the element's whatever the mode, as HTML's "text" has it
    if (this._inRawText()) {
      cbs.ontext(data.includes('\0') ? data.replace(/\0/g, '\ufffd') : data);
      return;
    }
    if (self.foreignContext[0] !== NOT_FOREIGN) {
      // a NULL is U+FFFD there, and no reason a frameset cannot come
      if (this._framesetOk && NOT_SPACE_OR_NULL.test(data)) {
        this._framesetOk = false;
      }
      if (data.includes('\0')) data = data.replace(/\0/g, '\ufffd');
      cbs.ontext(data);
      return;
    }
    if (this._plaintext && data.includes('\0')) {
      data = data.replace(/\0/g, '\ufffd');
    }
    for (let guard = 0; data && guard < 16; guard++) {
      switch (this._mode) {
        case IN_BODY:
        case IN_CAPTION:
        case IN_CELL:
        case IN_TEMPLATE:
          this._bodyText(data);
          return;
        case IN_TABLE:
        case IN_TABLE_BODY:
        case IN_ROW:
          if (FOSTERING.has(stack[0]) || stack[0] === 'template') {
            this._original = this._mode;
            this._mode = IN_TABLE_TEXT;
            this._pending = [];
            this._pendingSpace = true;
            continue;
          }
          this._foster = true;
          this._bodyText(data);
          this._foster = false;
          return;
        case IN_TABLE_TEXT:
          this._pending.push(data);
          if (this._pendingSpace && NOT_SPACE.test(data)) {
            this._pendingSpace = false;
          }
          return;
        case AFTER_AFTER_FRAMESET: {
          // the white space in it, wherever it is, as the body takes it
          const space = data.replace(NOT_SPACES, '');
          if (space) this._bodyText(space);
          return;
        }
        case INITIAL:
        case BEFORE_HTML:
        case BEFORE_HEAD:
        case AFTER_AFTER_BODY: {
          const rest = data.replace(LEADING_SPACE, '');
          if (this._mode === AFTER_AFTER_BODY && rest.length < data.length) {
            this._bodyText(data.slice(0, data.length - rest.length));
          }
          data = rest;
          if (!data) return;
          if (this._mode === INITIAL) this._initialElse();
          else if (this._mode === BEFORE_HTML) this._insertHtml({});
          else if (this._mode === BEFORE_HEAD) this._insertHead({});
          else this._mode = IN_BODY;
          continue;
        }
        case IN_HEAD:
        case IN_HEAD_NOSCRIPT:
        case AFTER_HEAD:
        case IN_COLUMN_GROUP: {
          const rest = data.replace(LEADING_SPACE, '');
          if (rest.length < data.length) {
            cbs.ontext(data.slice(0, data.length - rest.length));
          }
          data = rest;
          if (!data) return;
          if (this._mode === IN_HEAD) {
            this._pop();
            this._mode = AFTER_HEAD;
          } else if (this._mode === IN_HEAD_NOSCRIPT) {
            this._pop();
            this._mode = IN_HEAD;
          } else if (this._mode === AFTER_HEAD) {
            this._insertBody({}, true);
          } else {
            if (stack[0] !== 'colgroup') {
              // each character that is not white space ignored, and the white
              // space among them put in
              const space = data.replace(NOT_SPACES, '');
              if (space) cbs.ontext(space);
              return;
            }
            this._pop();
            this._mode = IN_TABLE;
          }
          continue;
        }
        case AFTER_BODY: {
          const rest = data.replace(LEADING_SPACE, '');
          if (rest.length < data.length) {
            this._bodyText(data.slice(0, data.length - rest.length));
          }
          data = rest;
          if (!data) return;
          this._mode = IN_BODY;
          continue;
        }
        case IN_FRAMESET:
        case AFTER_FRAMESET: {
          // the white space in it, wherever it is, and nothing else
          const space = data.replace(NOT_SPACES, '');
          if (space) cbs.ontext(space);
          return;
        }
        default:
          return;
      }
    }
  }

  /** Characters in a body (13.2.6.4.7): no NULL, the formatting elements
   *  open again around them, and no frameset after them. */
  private _bodyText(data: string): void {
    const self = this as unknown as ParserInternals;
    if (data.includes('\0')) {
      data = data.replace(/\0/g, '');
      if (!data) return;
    }
    if (this._formatting.length) this._reconstruct();
    if (this._framesetOk && NOT_SPACE.test(data)) this._framesetOk = false;
    const cbs = self.cbs;
    if (this._foster && FOSTERING.has(self.stack[0])) {
      cbs.place = this._fosterPlace();
      cbs.ontext(data);
      cbs.place = null;
    } else cbs.ontext(data);
  }

  /** "In table text" ends: its characters go in the table where all are
   *  white space, and in front of it otherwise (13.2.6.4.10). */
  private _flushTableText(): void {
    const pending = this._pending.join('').replace(/\0/g, '');
    this._mode = this._original;
    this._pending = [];
    if (!pending) return;
    if (this._pendingSpace) {
      (this as unknown as ParserInternals).cbs.ontext(pending);
      return;
    }
    this._foster = true;
    this._bodyText(pending);
    this._foster = false;
  }

  // --- start tags ---------------------------------------------------------------

  /** The tree construction dispatcher (13.2.6): a start tag in SVG or MathML
   *  is foreign content's, but for what ends it, and anywhere else the
   *  mode's. */
  private _startTag(
    name: string,
    attribs: Record<string, string>,
    selfClosing: boolean,
  ): void {
    const self = this as unknown as ParserInternals;
    const { foreignContext, stack } = self;
    if (foreignContext[0] !== NOT_FOREIGN) {
      if (
        BREAKS_OUT.has(name) ||
        (name === 'font' &&
          (attribs.color !== undefined ||
            attribs.face !== undefined ||
            attribs.size !== undefined))
      ) {
        if (this._patchesForeign()) return;
        this._breakOut();
      } else {
        this._foreign(name, attribs, selfClosing, foreignContext[0]);
        return;
      }
    } else if (
      foreignContext.length > 1 &&
      (name === 'mglyph' || name === 'malignmark') &&
      MATHML_POINTS.has(stack[0]) &&
      foreignContext[1] === IN_MATHML
    ) {
      // a MathML text point takes these two as MathML's, and `/>` ends them
      this._foreign(name, attribs, selfClosing, IN_MATHML);
      return;
    }
    this._htmlStart(name, attribs, selfClosing);
  }

  /** A start tag in HTML content, in the mode the parser is in, and again
   *  in the mode it goes on to where the mode says to reprocess it. */
  private _htmlStart(
    name: string,
    attribs: Record<string, string>,
    selfClosing: boolean,
  ): void {
    const self = this as unknown as ParserInternals;
    for (let guard = 0; guard < 16; guard++) {
      const { stack } = self;
      switch (this._mode) {
        case INITIAL:
          this._initialElse();
          continue;
        case BEFORE_HTML:
          if (name === 'html') {
            this._insertHtml(attribs);
            return;
          }
          this._insertHtml({});
          continue;
        case BEFORE_HEAD:
          if (name === 'html') return this._mergeIntoHtml(attribs);
          if (name === 'head') {
            this._insertHead(attribs);
            return;
          }
          this._insertHead({});
          continue;
        case IN_HEAD:
          if (this._inHead(name, attribs)) return;
          if (name === 'head') return;
          this._pop();
          this._mode = AFTER_HEAD;
          continue;
        case IN_HEAD_NOSCRIPT:
          if (name === 'html') return this._mergeIntoHtml(attribs);
          if (
            name === 'basefont' ||
            name === 'bgsound' ||
            name === 'link' ||
            name === 'meta' ||
            name === 'noframes' ||
            name === 'style'
          ) {
            this._inHead(name, attribs);
            return;
          }
          if (name === 'head' || name === 'noscript') return;
          this._pop();
          this._mode = IN_HEAD;
          continue;
        case AFTER_HEAD:
          if (name === 'html') return this._mergeIntoHtml(attribs);
          if (name === 'body') {
            this._insertBody(attribs, false);
            return;
          }
          if (name === 'frameset') {
            this._insert(name, attribs);
            this._mode = IN_FRAMESET;
            return;
          }
          if (HEAD_TAGS.has(name)) {
            this._inHeadAfterIt(name, attribs);
            return;
          }
          if (name === 'head') return;
          this._insertBody({}, true);
          continue;
        case IN_BODY:
          this._inBody(name, attribs, selfClosing);
          return;
        case IN_TABLE:
          if (this._inTable(name, attribs, selfClosing)) return;
          continue;
        case IN_TABLE_TEXT:
          this._flushTableText();
          continue;
        case IN_CAPTION:
          if (CELL_ENDERS.has(name)) {
            if (!this._endCaption()) return;
            continue;
          }
          this._inBody(name, attribs, selfClosing);
          return;
        case IN_COLUMN_GROUP:
          if (name === 'html') return this._mergeIntoHtml(attribs);
          if (name === 'col') {
            this._insert(name, attribs);
            this._pop();
            return;
          }
          if (name === 'template') {
            this._inHead(name, attribs);
            return;
          }
          if (stack[0] !== 'colgroup') return;
          this._pop();
          this._mode = IN_TABLE;
          continue;
        case IN_TABLE_BODY:
          if (name === 'tr') {
            this._clearTo(TABLE_BODY_CONTEXT);
            this._insert(name, attribs);
            this._mode = IN_ROW;
            return;
          }
          if (name === 'th' || name === 'td') {
            this._clearTo(TABLE_BODY_CONTEXT);
            this._insert('tr', {});
            this._mode = IN_ROW;
            continue;
          }
          if (
            name === 'caption' ||
            name === 'col' ||
            name === 'colgroup' ||
            SECTIONS.has(name)
          ) {
            if (!this._endSection()) return;
            continue;
          }
          if (this._inTable(name, attribs, selfClosing)) return;
          continue;
        case IN_ROW:
          if (name === 'th' || name === 'td') {
            this._clearTo(ROW_CONTEXT);
            this._insert(name, attribs);
            this._mode = IN_CELL;
            this._formatting.push(null);
            return;
          }
          if (CELL_ENDERS.has(name)) {
            if (!this._endRow()) return;
            continue;
          }
          if (this._inTable(name, attribs, selfClosing)) return;
          continue;
        case IN_CELL:
          if (CELL_ENDERS.has(name)) {
            if (!this._closeCell()) return;
            continue;
          }
          this._inBody(name, attribs, selfClosing);
          return;
        case IN_TEMPLATE: {
          if (HEAD_TAGS.has(name)) {
            this._inHead(name, attribs);
            return;
          }
          const next =
            name === 'caption' || name === 'colgroup' || SECTIONS.has(name)
              ? IN_TABLE
              : name === 'col'
                ? IN_COLUMN_GROUP
                : name === 'tr'
                  ? IN_TABLE_BODY
                  : name === 'td' || name === 'th'
                    ? IN_ROW
                    : IN_BODY;
          this._templateModes[this._templateModes.length - 1] = next;
          this._mode = next;
          continue;
        }
        case AFTER_BODY:
          if (name === 'html') return this._mergeIntoHtml(attribs);
          this._mode = IN_BODY;
          continue;
        case IN_FRAMESET:
          if (name === 'html') return this._mergeIntoHtml(attribs);
          if (name === 'frameset') this._insert(name, attribs);
          else if (name === 'frame') {
            this._insert(name, attribs);
            this._pop();
          } else if (name === 'noframes') this._inHead(name, attribs);
          return;
        case AFTER_FRAMESET:
        case AFTER_AFTER_FRAMESET:
          if (name === 'html') return this._mergeIntoHtml(attribs);
          if (name === 'noframes') this._inHead(name, attribs);
          return;
        case AFTER_AFTER_BODY:
          if (name === 'html') return this._mergeIntoHtml(attribs);
          this._mode = IN_BODY;
          continue;
        default:
          return;
      }
    }
  }

  /** "In head" (13.2.6.4.4), for what it takes; false for anything else. */
  private _inHead(name: string, attribs: Record<string, string>): boolean {
    switch (name) {
      case 'html':
        this._mergeIntoHtml(attribs);
        return true;
      case 'base':
      case 'basefont':
      case 'bgsound':
      case 'link':
      case 'meta':
        this._insert(name, attribs);
        this._pop();
        return true;
      case 'title':
      case 'noframes':
      case 'style':
      case 'script':
        this._insert(name, attribs);
        return true;
      case 'noscript':
        // where scripts run its content is text (`_tag`), and where they do
        // not, markup, of which the head keeps what is head content
        // (13.2.6.4.5)
        this._insert(name, attribs);
        if (!this._scripting) this._mode = IN_HEAD_NOSCRIPT;
        return true;
      case 'template': {
        const language =
          attribs.for === undefined ? null : this._openPatch(name, attribs);
        if (language === null) this._insert(name, attribs);
        this._formatting.push(null);
        this._framesetOk = false;
        this._mode = language ? IN_BODY : IN_TEMPLATE;
        this._templateModes.push(this._mode);
        return true;
      }
      default:
        return false;
    }
  }

  /** A `<template for>` that patches the markers it names, on the stack,
   *  and the language what it holds is read in; null where it is a template
   *  like any. Straight in the document's body it patches the head too. */
  private _openPatch(
    name: string,
    attribs: Record<string, string>,
  ): number | null {
    const { stack, foreignContext, cbs } = this as unknown as ParserInternals;
    const T = cbs.openNodes;
    const open =
      this._foster && FOSTERING.has(stack[0])
        ? this._fosterPlace().parent
        : T[T.length - 1];
    let scope = cbs.patchAt(open)?.parent ?? open;
    if (scope === this._body && !this._fragment && scope.parent) {
      scope = scope.parent;
    }
    const language = cbs.openPatch(attribs, scope, this._context);
    if (language === null) return null;
    stack.unshift(name);
    if (language !== NOT_FOREIGN) foreignContext.unshift(language);
    return language;
  }

  /** Whether the element at `k` in the stack holds a language of its own:
   *  by its name, or a `<template for>` that patches an SVG or a MathML
   *  element. */
  private _framed(k: number): boolean {
    const { stack } = this as unknown as ParserInternals;
    return (
      FRAMED.has(stack[k]) ||
      (stack[k] === 'template' && this._patchLanguage(k) !== NOT_FOREIGN)
    );
  }

  private _patchLanguage(k: number): number {
    const { cbs } = this as unknown as ParserInternals;
    if (!cbs.patches.size) return NOT_FOREIGN;
    const T = cbs.openNodes;
    return cbs.patches.get(T[T.length - 1 - k])?.language ?? NOT_FOREIGN;
  }

  /** Whether what would end foreign content here is ignored: the nearest
   *  HTML element around it is a `<template for>` whose target is SVG's or
   *  MathML's, which takes nothing of HTML's (13.2.6.5). */
  private _patchesForeign(): boolean {
    const { stack, foreignContext, cbs } = this as unknown as ParserInternals;
    if (!cbs.patches.size) return false;
    let frame = 0;
    for (let k = 0; k < stack.length; k++) {
      if (foreignContext[frame] === NOT_FOREIGN) return false;
      if (!this._framed(k)) continue;
      if (stack[k] === 'template') return true;
      frame += 1;
    }
    return false;
  }

  /** Head content after the head: in the head after all (13.2.6.4.6). */
  private _inHeadAfterIt(name: string, attribs: Record<string, string>): void {
    const self = this as unknown as ParserInternals;
    const head = this._head;
    if (!head) {
      this._inHead(name, attribs);
      return;
    }
    // back on the stack, and out of it again from wherever it is then
    self.stack.unshift('head');
    self.cbs.openNodes.push(head);
    this._inHead(name, attribs);
    const at = this._stackIndex(head);
    if (at >= 0) this._dropFromStack(at);
  }

  /** "In body" (13.2.6.4.7). */
  private _inBody(
    name: string,
    attribs: Record<string, string>,
    selfClosing: boolean,
  ): void {
    const self = this as unknown as ParserInternals;
    const { stack, cbs } = self;
    // the tags with no rule of their own, which nearly all are, ask no more
    if (!BODY_RULES.has(name)) {
      if (BLOCKS.has(name)) {
        this._closeParagraph();
        this._insert(name, attribs);
        return;
      }
      this._reconstruct();
      this._insert(name, attribs);
      if (FORMATTING.has(name)) this._remember(name, attribs);
      return;
    }
    switch (name) {
      case 'html':
        this._mergeIntoHtml(attribs);
        return;
      case 'base':
      case 'basefont':
      case 'bgsound':
      case 'link':
      case 'meta':
      case 'noframes':
      case 'script':
      case 'style':
      case 'template':
      case 'title':
        this._inHead(name, attribs);
        return;
      case 'body':
        this._bodyAgain(attribs);
        return;
      case 'frameset':
        this._framesetInBody(attribs);
        return;
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6':
        this._closeParagraph();
        if (HEADINGS.has(stack[0]) && this._isHtml(0)) this._pop();
        this._insert(name, attribs);
        return;
      case 'pre':
      case 'listing':
        this._closeParagraph();
        this._insert(name, attribs);
        this._framesetOk = false;
        return;
      case 'form':
        if (cbs.form && !this._inTemplate()) return;
        this._closeParagraph();
        this._insert(name, attribs);
        if (!this._inTemplate()) {
          cbs.form = this._current();
          cbs.formConnected = !this._contextual;
        }
        return;
      case 'li':
      case 'dd':
      case 'dt':
        this._item(name);
        this._closeParagraph();
        this._insert(name, attribs);
        return;
      case 'plaintext':
        this._closeParagraph();
        this._insert(name, attribs);
        this._plaintext = true;
        return;
      case 'button':
        if (this._inScope('button') >= 0) {
          this._impliedEnds();
          this._popTo('button');
        }
        this._reconstruct();
        this._insert(name, attribs);
        this._framesetOk = false;
        return;
      case 'a': {
        const open = this._formattingNamed('a');
        if (open) {
          this._adoption('a');
          this._forget(open);
        }
        this._reconstruct();
        this._insert(name, attribs);
        this._remember(name, attribs);
        return;
      }
      case 'nobr':
        this._reconstruct();
        if (this._inScope('nobr') >= 0) {
          this._adoption('nobr');
          this._reconstruct();
        }
        this._insert(name, attribs);
        this._remember(name, attribs);
        return;
      case 'applet':
      case 'marquee':
      case 'object':
        this._reconstruct();
        this._insert(name, attribs);
        this._formatting.push(null);
        this._framesetOk = false;
        return;
      case 'table':
        if (!this._quirks) this._closeParagraph();
        this._insert(name, attribs);
        this._framesetOk = false;
        this._mode = IN_TABLE;
        return;
      case 'area':
      case 'br':
      case 'embed':
      case 'img':
      case 'keygen':
      case 'wbr':
        this._reconstruct();
        this._insert(name, attribs);
        this._pop();
        this._framesetOk = false;
        return;
      case 'input':
        if (this._holder === 'select') return;
        if (this._inScope('select') >= 0) this._popTo('select');
        this._reconstruct();
        this._insert(name, attribs);
        this._pop();
        if ((attribs.type ?? '').toLowerCase() !== 'hidden') {
          this._framesetOk = false;
        }
        return;
      case 'param':
      case 'source':
      case 'track':
        this._insert(name, attribs);
        this._pop();
        return;
      case 'hr':
        this._closeParagraph();
        if (this._inScope('select') >= 0) this._impliedEnds();
        this._insert(name, attribs);
        this._pop();
        this._framesetOk = false;
        return;
      case 'image':
        this._inBody('img', attribs, selfClosing);
        return;
      case 'textarea':
        this._insert(name, attribs);
        this._framesetOk = false;
        return;
      case 'xmp':
        this._closeParagraph();
        this._reconstruct();
        this._framesetOk = false;
        this._insert(name, attribs);
        return;
      case 'iframe':
        this._framesetOk = false;
        this._insert(name, attribs);
        return;
      case 'noembed':
        this._insert(name, attribs);
        return;
      case 'noscript':
        // raw text where scripts run, and an element like any where not
        if (!this._scripting) this._reconstruct();
        this._insert(name, attribs);
        return;
      case 'select':
        if (this._holder === 'select') return;
        if (this._inScope('select') >= 0) {
          this._popTo('select');
          return;
        }
        this._reconstruct();
        this._insert(name, attribs);
        this._framesetOk = false;
        return;
      case 'option':
        if (this._inScope('select') >= 0) this._impliedEnds('optgroup');
        else if (stack[0] === 'option') this._pop();
        this._reconstruct();
        this._insert(name, attribs);
        return;
      case 'optgroup':
        if (this._inScope('select') >= 0) this._impliedEnds();
        else if (stack[0] === 'option') this._pop();
        this._reconstruct();
        this._insert(name, attribs);
        return;
      case 'rb':
      case 'rtc':
        if (this._inScope('ruby') >= 0) this._impliedEnds();
        this._insert(name, attribs);
        return;
      case 'rp':
      case 'rt':
        if (this._inScope('ruby') >= 0) this._impliedEnds('rtc');
        this._insert(name, attribs);
        return;
      case 'math':
      case 'svg':
        this._reconstruct();
        this._foreign(name, attribs, selfClosing, NOT_FOREIGN);
        return;
      case 'head':
        // a fragment that starts as a document is one
        if (this._fragment && this._atStart()) {
          this._fragment = false;
          this._dropLeadingSpace();
          this._mode = BEFORE_HTML;
          this._htmlStart(name, attribs, selfClosing);
        }
        return;
      case 'caption':
      case 'col':
      case 'colgroup':
      case 'frame':
      case 'tbody':
      case 'td':
      case 'tfoot':
      case 'th':
      case 'thead':
      case 'tr':
        return;
    }
  }

  /** A second `<body>`: its attributes on the first, where there is one to
   *  take them. In a fragment the first one written takes in what came
   *  before it. */
  private _bodyAgain(attribs: Record<string, string>): void {
    const self = this as unknown as ParserInternals;
    const { stack, cbs } = self;
    if (this._templateOpen() >= 0) return;
    if (this._fragment) {
      if (this._body) {
        cbs.mergeAttributes(this._body, attribs);
      } else if (!stack.length && !this._contextual) {
        this._insert('body', attribs);
        this._body = this._current();
        cbs.adopt(this._body);
      }
      this._framesetOk = false;
      return;
    }
    const second = stack.length >= 2 ? stack[stack.length - 2] : '';
    if (second !== 'body') return;
    this._framesetOk = false;
    cbs.mergeAttributes(cbs.openNodes[2] as Element, attribs);
  }

  /** A `<frameset>` in a body that holds nothing yet takes its place
   *  (13.2.6.4.7). */
  private _framesetInBody(attribs: Record<string, string>): void {
    const self = this as unknown as ParserInternals;
    const { stack, cbs } = self;
    if (this._fragment || stack.length < 2) return;
    if (stack[stack.length - 2] !== 'body' || !this._framesetOk) return;
    const body = cbs.openNodes[2];
    if (body.parent) {
      takeNode(body);
      cbs.moved();
    }
    while (stack.length > 1) this._pop();
    this._insert('frameset', attribs);
    this._mode = IN_FRAMESET;
  }

  /** What an `<li>`, a `<dd>` or a `<dt>` closes before it opens. */
  private _item(name: string): void {
    const self = this as unknown as ParserInternals;
    const { stack } = self;
    this._framesetOk = false;
    const end = Math.min(stack.length, MAX_DEPTH);
    for (let at = 0; at < end; at++) {
      const el = stack[at];
      const same = name === 'li' ? el === 'li' : el === 'dd' || el === 'dt';
      if (same && this._isHtml(at)) {
        this._impliedEnds(el);
        this._popTo(el);
        return;
      }
      if (SPECIAL_TO_AN_ITEM.has(el) && this._isHtml(at)) return;
      if (!this._isHtml(at) && SPECIAL_FOREIGN.has(el)) return;
    }
  }

  /** "In table" (13.2.6.4.9), and for the modes that fall back on it; false
   *  where the token is reprocessed in the mode it switched to. */
  private _inTable(
    name: string,
    attribs: Record<string, string>,
    selfClosing: boolean,
  ): boolean {
    const self = this as unknown as ParserInternals;
    const { cbs } = self;
    switch (name) {
      case 'caption':
        this._clearTo(TABLE_CONTEXT);
        this._formatting.push(null);
        this._insert(name, attribs);
        this._mode = IN_CAPTION;
        return true;
      case 'colgroup':
        this._clearTo(TABLE_CONTEXT);
        this._insert(name, attribs);
        this._mode = IN_COLUMN_GROUP;
        return true;
      case 'col':
        this._clearTo(TABLE_CONTEXT);
        this._insert('colgroup', {});
        this._mode = IN_COLUMN_GROUP;
        return false;
      case 'tbody':
      case 'tfoot':
      case 'thead':
        this._clearTo(TABLE_CONTEXT);
        this._insert(name, attribs);
        this._mode = IN_TABLE_BODY;
        return true;
      case 'td':
      case 'th':
      case 'tr':
        this._clearTo(TABLE_CONTEXT);
        this._insert('tbody', {});
        this._mode = IN_TABLE_BODY;
        return false;
      case 'table':
        if (this._inScope('table', TABLE_SCOPE) < 0) return true;
        this._popTo('table');
        this._resetMode();
        return false;
      case 'style':
      case 'script':
      case 'template':
        this._inHead(name, attribs);
        return true;
      case 'input':
        if ((attribs.type ?? '').toLowerCase() !== 'hidden') break;
        this._insert(name, attribs);
        this._pop();
        return true;
      case 'form': {
        const template = this._inTemplate();
        if (cbs.form && !template) return true;
        this._insert(name, attribs);
        if (!template) {
          cbs.form = this._current();
          cbs.formConnected = !this._contextual;
        }
        this._pop();
        return true;
      }
    }
    this._foster = true;
    this._inBody(name, attribs, selfClosing);
    this._foster = false;
    return true;
  }

  /** A caption closed for what cannot go in it; false where none is open
   *  to close. */
  private _endCaption(): boolean {
    if (this._inScope('caption', TABLE_SCOPE) < 0) return false;
    this._impliedEnds();
    this._popTo('caption');
    this._clearFormatting();
    this._mode = IN_TABLE;
    return true;
  }

  /** A row group closed for what cannot go in it. */
  private _endSection(): boolean {
    if (
      this._inScope('tbody', TABLE_SCOPE) < 0 &&
      this._inScope('thead', TABLE_SCOPE) < 0 &&
      this._inScope('tfoot', TABLE_SCOPE) < 0
    ) {
      return false;
    }
    this._clearTo(TABLE_BODY_CONTEXT);
    this._pop();
    this._mode = IN_TABLE;
    return true;
  }

  /** A row closed for what cannot go in it. */
  private _endRow(): boolean {
    if (this._inScope('tr', TABLE_SCOPE) < 0) return false;
    this._clearTo(ROW_CONTEXT);
    this._pop();
    this._mode = IN_TABLE_BODY;
    return true;
  }

  /** "Close the cell" (13.2.6.4.15). */
  private _closeCell(): boolean {
    const self = this as unknown as ParserInternals;
    const td = this._inScope('td', TABLE_SCOPE);
    const th = td < 0 ? this._inScope('th', TABLE_SCOPE) : -1;
    if (td < 0 && th < 0) return false;
    this._impliedEnds();
    const { stack } = self;
    while (stack.length) {
      const name = stack[0];
      this._pop();
      if (name === 'td' || name === 'th') break;
    }
    this._clearFormatting();
    this._mode = IN_ROW;
    return true;
  }

  /** Whether the document is never in quirks mode, whatever its doctype: an
   *  `iframe srcdoc` document's parser "cannot change the mode" (HTML
   *  13.2.6.4.1). */
  noQuirks = false;

  /** The document's mode, kept where a page's `compatMode` reads it. */
  private _setQuirks(quirks: boolean, limited = false): void {
    if (this.noQuirks) quirks = limited = false;
    this._quirks = quirks;
    const root = (this as unknown as ParserInternals).cbs?.root;
    if (!root) return;
    if (quirks) QUIRKS_DOCUMENTS.add(root);
    else QUIRKS_DOCUMENTS.delete(root);
    if (limited && !quirks) LIMITED_QUIRKS_DOCUMENTS.add(root);
    else LIMITED_QUIRKS_DOCUMENTS.delete(root);
  }

  /** "Anything else" in "initial": a document with no doctype is in quirks
   *  mode. */
  private _initialElse(): void {
    this._setQuirks(true);
    this._mode = BEFORE_HTML;
  }

  private _insertHtml(attribs: Record<string, string>): void {
    this._insert('html', attribs);
    this._mode = BEFORE_HEAD;
  }

  private _insertHead(attribs: Record<string, string>): void {
    this._insert('head', attribs);
    this._head = this._current();
    this._mode = IN_HEAD;
  }

  private _insertBody(attribs: Record<string, string>, implied: boolean): void {
    this._insert('body', attribs);
    this._body = this._current();
    this._framesetOk = implied;
    this._mode = IN_BODY;
  }

  /** A second `<html>`'s attributes, on the first, where it has none of
   *  them. A fragment written as a document, its `<html>` the first thing
   *  in it, is one. */
  private _mergeIntoHtml(attribs: Record<string, string>): void {
    const self = this as unknown as ParserInternals;
    const { cbs, stack } = self;
    // not from a template's content, wherever its mode sends it
    if (this._templateOpen() >= 0) return;
    if (this._fragment) {
      if (!stack.length && !this._contextual && !this._body) {
        this._fragment = false;
        this._dropLeadingSpace();
        this._insertHtml(attribs);
      }
      return;
    }
    const html = cbs.openNodes[1];
    if (html instanceof Element) cbs.mergeAttributes(html, attribs);
  }

  // --- end tags -----------------------------------------------------------------

  /**
   * An end tag (13.2.6). Where the current node is SVG's or MathML's, it
   * closes the nearest element of its name up to the first HTML one, and a
   * `</p>` and a `</br>` end foreign content; from an HTML element it is the
   * mode's.
   */
  private _endTag(name: string): void {
    const self = this as unknown as ParserInternals;
    const { stack } = self;
    if ((name === 'p' || name === 'br') && this._patchesForeign()) return;
    if (stack.length && !this._isHtml(0)) {
      if (name === 'p' || name === 'br') this._breakOut();
      else {
        const lower = name.toLowerCase();
        for (let at = 0; at < stack.length; at++) {
          if (at > 0 && this._isHtml(at)) break;
          if (stack[at].toLowerCase() === lower) {
            this._closeTo(at);
            return;
          }
          if (at === stack.length - 1) return;
        }
      }
    }
    this._htmlEnd(name);
  }

  /** An end tag in the mode the parser is in. */
  private _htmlEnd(name: string): void {
    const self = this as unknown as ParserInternals;
    for (let guard = 0; guard < 16; guard++) {
      const { stack } = self;
      switch (this._mode) {
        case INITIAL:
          this._initialElse();
          continue;
        case BEFORE_HTML:
          if (
            name !== 'head' &&
            name !== 'body' &&
            name !== 'html' &&
            name !== 'br'
          ) {
            return;
          }
          this._insertHtml({});
          continue;
        case BEFORE_HEAD:
          if (
            name !== 'head' &&
            name !== 'body' &&
            name !== 'html' &&
            name !== 'br'
          ) {
            return;
          }
          this._insertHead({});
          continue;
        case IN_HEAD:
          if (name === 'head') {
            this._pop();
            this._mode = AFTER_HEAD;
            return;
          }
          if (name === 'template') {
            this._endTemplate();
            return;
          }
          if (name !== 'body' && name !== 'html' && name !== 'br') return;
          this._pop();
          this._mode = AFTER_HEAD;
          continue;
        case IN_HEAD_NOSCRIPT:
          if (name === 'noscript') {
            this._pop();
            this._mode = IN_HEAD;
            return;
          }
          if (name !== 'br') return;
          this._pop();
          this._mode = IN_HEAD;
          continue;
        case AFTER_HEAD:
          if (name === 'template') {
            this._endTemplate();
            return;
          }
          if (name !== 'body' && name !== 'html' && name !== 'br') return;
          this._insertBody({}, true);
          continue;
        case IN_BODY:
          if (this._inBodyEnd(name)) return;
          continue;
        case IN_TABLE:
          if (this._inTableEnd(name)) return;
          continue;
        case IN_TABLE_TEXT:
          this._flushTableText();
          continue;
        case IN_CAPTION:
          if (name === 'caption') {
            this._endCaption();
            return;
          }
          if (name === 'table') {
            if (!this._endCaption()) return;
            continue;
          }
          if (IGNORED_IN_CAPTION.has(name)) return;
          if (this._inBodyEnd(name)) return;
          continue;
        case IN_COLUMN_GROUP:
          if (name === 'colgroup') {
            if (stack[0] !== 'colgroup') return;
            this._pop();
            this._mode = IN_TABLE;
            return;
          }
          if (name === 'col') return;
          if (name === 'template') {
            this._endTemplate();
            return;
          }
          if (stack[0] !== 'colgroup') return;
          this._pop();
          this._mode = IN_TABLE;
          continue;
        case IN_TABLE_BODY:
          if (SECTIONS.has(name)) {
            if (this._inScope(name, TABLE_SCOPE) < 0) return;
            this._clearTo(TABLE_BODY_CONTEXT);
            this._pop();
            this._mode = IN_TABLE;
            return;
          }
          if (name === 'table') {
            if (!this._endSection()) return;
            continue;
          }
          if (IGNORED_IN_BODY_OF_TABLE.has(name)) return;
          if (this._inTableEnd(name)) return;
          continue;
        case IN_ROW:
          if (name === 'tr') {
            this._endRow();
            return;
          }
          if (name === 'table') {
            if (!this._endRow()) return;
            continue;
          }
          if (SECTIONS.has(name)) {
            if (this._inScope(name, TABLE_SCOPE) < 0) return;
            if (!this._endRow()) return;
            continue;
          }
          if (IGNORED_IN_ROW.has(name)) return;
          if (this._inTableEnd(name)) return;
          continue;
        case IN_CELL:
          if (name === 'td' || name === 'th') {
            if (this._inScope(name, TABLE_SCOPE) < 0) return;
            this._impliedEnds();
            this._popTo(name);
            this._clearFormatting();
            this._mode = IN_ROW;
            return;
          }
          if (IGNORED_IN_CELL.has(name)) return;
          if (name === 'table' || SECTIONS.has(name) || name === 'tr') {
            if (this._inScope(name, TABLE_SCOPE) < 0) return;
            this._closeCell();
            continue;
          }
          if (this._inBodyEnd(name)) return;
          continue;
        case IN_TEMPLATE:
          if (name === 'template') this._endTemplate();
          return;
        case AFTER_BODY:
          if (name === 'html') {
            if (!this._contextual) this._mode = AFTER_AFTER_BODY;
            return;
          }
          this._mode = IN_BODY;
          continue;
        case IN_FRAMESET:
          if (name !== 'frameset') return;
          if (stack.length <= 1 && !this._fragment) return;
          if (!stack.length) return;
          this._pop();
          if (!this._contextual && stack[0] !== 'frameset') {
            this._mode = AFTER_FRAMESET;
          }
          return;
        case AFTER_FRAMESET:
          if (name === 'html') this._mode = AFTER_AFTER_FRAMESET;
          return;
        case AFTER_AFTER_BODY:
          this._mode = IN_BODY;
          continue;
        default:
          return;
      }
    }
  }

  /** "In body"'s end tags; false where the token is reprocessed. */
  private _inBodyEnd(name: string): boolean {
    const self = this as unknown as ParserInternals;
    const { cbs } = self;
    switch (name) {
      case 'template':
        this._endTemplate();
        return true;
      case 'body':
      case 'html':
        if (this._fragment && !this._body) return true;
        if (this._inScope('body') < 0) return true;
        this._mode = AFTER_BODY;
        return name === 'body';
      case 'form': {
        if (this._inTemplate()) {
          if (this._inScope('form') < 0) return true;
          this._impliedEnds();
          this._popTo('form');
          return true;
        }
        const form = cbs.form;
        cbs.form = null;
        const at = form ? this._stackIndex(form) : -1;
        if (at < 0 || !this._elementInScope(at)) return true;
        this._impliedEnds();
        this._leaveOpen(this._stackIndex(form!));
        return true;
      }
      case 'p':
        if (this._inScope('p', BUTTON_SCOPE) < 0) {
          this._insert('p', {});
        }
        this._closeParagraph();
        return true;
      case 'li':
        if (this._inScope('li', LIST_SCOPE) < 0) return true;
        this._impliedEnds('li');
        this._popTo('li');
        return true;
      case 'dd':
      case 'dt':
        if (this._inScope(name) < 0) return true;
        this._impliedEnds(name);
        this._popTo(name);
        return true;
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6': {
        const at = this._closedBy(name, SCOPE, HEADINGS, true);
        if (at < 0) return true;
        this._impliedEnds();
        const { stack } = self;
        while (stack.length) {
          const top = stack[0];
          this._pop();
          if (HEADINGS.has(top)) break;
        }
        return true;
      }
      case 'applet':
      case 'marquee':
      case 'object':
        if (this._inScope(name) < 0) return true;
        this._impliedEnds();
        this._popTo(name);
        this._clearFormatting();
        return true;
      case 'br':
        this._inBody('br', {}, false);
        return true;
    }
    if (FORMATTING.has(name)) {
      this._adoption(name);
      return true;
    }
    if (BLOCK_ENDS.has(name)) {
      if (this._inScope(name) < 0) return true;
      this._impliedEnds();
      this._popTo(name);
      return true;
    }
    this._anyOtherEnd(name);
    return true;
  }

  /** "In table"'s end tags; false where the token is reprocessed. */
  private _inTableEnd(name: string): boolean {
    if (name === 'table') {
      if (this._inScope('table', TABLE_SCOPE) < 0) return true;
      this._popTo('table');
      this._resetMode();
      return true;
    }
    if (IGNORED_IN_TABLE.has(name)) return true;
    if (name === 'template') {
      this._endTemplate();
      return true;
    }
    this._foster = true;
    const done = this._inBodyEnd(name);
    this._foster = false;
    return done;
  }

  /** "Any other end tag" (13.2.6.4.7): what is open of its name before
   *  anything special, closed. */
  private _anyOtherEnd(name: string): void {
    const self = this as unknown as ParserInternals;
    const at = this._closedBy(name, SPECIAL, null, true);
    if (at < 0) return;
    const el = self.cbs.openNodes[self.cbs.openNodes.length - 1 - at];
    this._impliedEnds(name);
    const now = this._stackIndex(el);
    if (now >= 0) this._closeTo(now);
  }

  /** A `</template>` (13.2.6.4.4). */
  private _endTemplate(): void {
    if (this._templateOpen() < 0) return;
    this._impliedEnds(undefined, ENDS_THOROUGHLY);
    this._popTemplate();
    this._clearFormatting();
    this._templateModes.pop();
    this._resetMode();
  }

  /** The nearest `<template>` closed, with what is open in it, by its end
   *  tag or the end of the input: where it patches, its markers go first. */
  private _popTemplate(): void {
    const { foreignContext, cbs } = this as unknown as ParserInternals;
    const at = this._templateOpen();
    const T = cbs.openNodes;
    const template = T[T.length - 1 - at];
    const language = this._patchLanguage(at);
    cbs.closePatch(template);
    this._popTo('template');
    cbs.patches.delete(template);
    if (language !== NOT_FOREIGN) foreignContext.shift();
  }

  /** The end of the input in a `<template>`; false where nothing is left to
   *  close. */
  private _endOfTemplate(): boolean {
    if (this._templateOpen() < 0) return false;
    this._popTemplate();
    this._clearFormatting();
    this._templateModes.pop();
    this._resetMode();
    return true;
  }

  // --- the adoption agency --------------------------------------------------------

  /**
   * The adoption agency algorithm (13.2.6.4.7): a formatting element's end
   * tag closes it from under what it holds, and the elements it held are
   * made again inside what is left open, so that a `<b>` closed in a `<p>`
   * it opened outside of is a `<b>` in the `<p>` as well as one before it.
   */
  private _adoption(subject: string): void {
    const self = this as unknown as ParserInternals;
    const { stack, cbs } = self;
    const T = cbs.openNodes;
    const list = this._formatting;
    if (
      stack[0] === subject &&
      this._isHtml(0) &&
      !this._listed(T[T.length - 1] as Element)
    ) {
      this._pop();
      return;
    }
    for (let outer = 0; outer < 8; outer++) {
      let fi = -1;
      for (let i = list.length - 1; i >= 0; i--) {
        const entry = list[i];
        if (entry === null) break;
        if (entry.name === subject) {
          fi = i;
          break;
        }
      }
      if (fi < 0) {
        this._anyOtherEnd(subject);
        return;
      }
      const feEntry = list[fi]!;
      const fe = feEntry.el;
      const fk = this._stackIndex(fe);
      if (fk < 0) {
        list.splice(fi, 1);
        return;
      }
      if (!this._elementInScope(fk)) return;
      let bk = -1;
      for (let k = fk - 1; k >= 0; k--) {
        if (this._specialAt(k)) {
          bk = k;
          break;
        }
      }
      if (bk < 0) {
        this._closeTo(fk);
        list.splice(list.indexOf(feEntry), 1);
        return;
      }
      const fb = T[T.length - 1 - bk] as Element;
      const common = T[T.length - 1 - (fk + 1)] as ParentNode;
      let bookmark: Formatting = null;
      let lastNode: Element = fb;
      let nk = bk;
      let removed = false;
      for (let inner = 1; ; inner++) {
        if (!removed) nk += 1;
        removed = false;
        const node = T[T.length - 1 - nk] as Element;
        if (node === fe) break;
        let ni = this._listIndex(node);
        if (inner > 3 && ni >= 0) {
          list.splice(ni, 1);
          ni = -1;
        }
        if (ni < 0) {
          this._dropFromStack(nk);
          removed = true;
          continue;
        }
        const entry = list[ni]!;
        const clone = cbs.made(entry.name, { ...entry.attribs });
        const replaced = {
          el: clone,
          name: entry.name,
          attribs: entry.attribs,
        };
        list[ni] = replaced;
        T[T.length - 1 - nk] = clone;
        cbs.openFormatting.delete(node);
        cbs.openFormatting.add(clone);
        bookmark ??= replaced;
        putNode(clone, lastNode);
        cbs.moved();
        lastNode = clone;
      }
      // what is left goes where the common ancestor would take it
      if (this._foster && FOSTERING.has(isElement(common) ? common.name : '')) {
        const place = this._fosterPlace();
        moveNode(place.parent, lastNode, place.before, cbs.inDocument());
      } else {
        const place = cbs.patchAt(common) ?? { parent: common, before: null };
        moveNode(place.parent, lastNode, place.before, cbs.inDocument());
      }
      cbs.moved();
      // and the formatting element is made again in the furthest block
      const made = cbs.made(feEntry.name, { ...feEntry.attribs });
      const kids = fb.children.slice();
      for (const kid of kids) putNode(made, kid);
      putNode(fb, made);
      const entry = { el: made, name: feEntry.name, attribs: feEntry.attribs };
      list.splice(list.indexOf(feEntry), 1);
      if (bookmark) list.splice(list.indexOf(bookmark) + 1, 0, entry);
      else list.splice(fi, 0, entry);
      this._dropFromStack(this._stackIndex(fe));
      const at = this._stackIndex(fb);
      stack.splice(at, 0, feEntry.name);
      T.splice(T.length - at, 0, made);
      cbs.openFormatting.add(made);
      cbs.breakText();
    }
  }

  /** Whether an element is on the list of active formatting elements. */
  private _listed(el: Element): boolean {
    return this._listIndex(el) >= 0;
  }

  private _listIndex(el: Element): number {
    const list = this._formatting;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i]?.el === el) return i;
    }
    return -1;
  }

  /** The `<a>` on the list after its last marker, or null. */
  private _formattingNamed(name: string): Element | null {
    const list = this._formatting;
    for (let i = list.length - 1; i >= 0; i--) {
      const entry = list[i];
      if (entry === null) return null;
      if (entry.name === name) return entry.el;
    }
    return null;
  }

  /** An element taken off the list and the stack, where the adoption agency
   *  left it on them. */
  private _forget(el: Element): void {
    const at = this._listIndex(el);
    if (at >= 0) this._formatting.splice(at, 1);
    const k = this._stackIndex(el);
    if (k >= 0) this._dropFromStack(k);
  }

  /** The current node pushed on the list, the earliest of three like it
   *  after the last marker taken off it first (13.2.4.3, Noah's Ark). */
  private _remember(name: string, attribs: Record<string, string>): void {
    const el = this._current();
    const list = this._formatting;
    let alike = 0;
    let earliest = -1;
    for (let i = list.length - 1; i >= 0; i--) {
      const entry = list[i];
      if (entry === null) break;
      if (entry.name === name && sameAttributes(entry.attribs, attribs)) {
        alike += 1;
        earliest = i;
      }
    }
    if (alike >= 3) list.splice(earliest, 1);
    // the token's, which a script may change on the element
    let copy = NO_ATTRIBUTES;
    for (const _ in attribs) {
      copy = { ...attribs };
      break;
    }
    list.push({ el, name, attribs: copy });
    (this as unknown as ParserInternals).cbs.openFormatting.add(el);
  }

  /** "Reconstruct the active formatting elements" (13.2.4.3): the ones
   *  closed from under what is open made again around what comes next. */
  private _reconstruct(): void {
    const list = this._formatting;
    if (!list.length) return;
    const cbs = (this as unknown as ParserInternals).cbs;
    const open = cbs.openFormatting;
    const last = list[list.length - 1];
    if (last === null || open.has(last.el)) return;
    let i = list.length - 1;
    while (i > 0) {
      const before = list[i - 1];
      if (before === null || open.has(before.el)) break;
      i -= 1;
    }
    for (; i < list.length; i++) {
      const entry = list[i]!;
      this._insert(entry.name, { ...entry.attribs });
      const el = this._current();
      list[i] = { el, name: entry.name, attribs: entry.attribs };
      open.add(el);
    }
  }

  /** "Clear the list of active formatting elements up to the last
   *  marker". */
  private _clearFormatting(): void {
    const list = this._formatting;
    while (list.length) if (list.pop() === null) break;
  }

  // --- inserting --------------------------------------------------------------------

  /** An HTML element for a start tag, where foster parenting says or at the
   *  current node, and on the stack. */
  private _insert(name: string, attribs: Record<string, string>): void {
    const self = this as unknown as ParserInternals;
    const { stack, foreignContext, cbs } = self;
    if (this._foster && FOSTERING.has(stack[0]))
      cbs.place = this._fosterPlace();
    stack.unshift(name);
    if (FRAMED.has(name)) {
      foreignContext.unshift(
        name === 'svg' ? IN_SVG : name === 'math' ? IN_MATHML : NOT_FOREIGN,
      );
    }
    if (name === 'math') mathSeen = true;
    this._made = name;
    cbs.onopentag(name, attribs);
    const fostered = cbs.place;
    cbs.place = null;
    if (fostered) (cbs as Handler).fostered(fostered.parent);
    if (name === 'meta') {
      notePragmaLanguage(this._current() as Element);
      noteDefaultStyle(this._current() as Element);
    }
    if (positioned(name, attribs)) this._place();
    if (this._duplicated) {
      DUPLICATED.add(this._current());
      this._duplicated = false;
    }
    // at the top of a fragment read in SVG or MathML, which says nothing
    // of an element the parser made HTML's there
    if (stack.length === 1 && this._context !== NOT_FOREIGN) {
      this._current().namespace = HTML_NAMESPACE;
    }
  }

  /**
   * An element in SVG or MathML (13.2.6.5). The frame htmlparser2 keeps
   * goes by the name alone, in one list for both languages, where a name is
   * an integration point in its own language only: in SVG an `<mi>` and a
   * `<math>` are SVG's, and in MathML a `<title>` and an `<svg>` MathML's,
   * but for an `<svg>` an `<annotation-xml>` opens, and an
   * `<annotation-xml>` that says it holds HTML is a point.
   */
  private _foreign(
    name: string,
    attribs: Record<string, string>,
    selfClosing: boolean,
    around: number,
  ): void {
    const self = this as unknown as ParserInternals;
    const { stack, foreignContext, cbs } = self;
    if (this._foster && FOSTERING.has(stack[0]))
      cbs.place = this._fosterPlace();
    if (FRAMED.has(name)) {
      foreignContext.unshift(frameOf(name, around, stack[0], attribs));
    }
    if (name === 'math') mathSeen = true;
    // in the language the element is of, which an `<svg>` and a `<math>`
    // start (`frameOf`)
    const mathml =
      around === IN_MATHML
        ? name !== 'svg'
        : around !== IN_SVG && name === 'math';
    stack.unshift(name);
    this._made = name;
    cbs.onopentag(name, adjustAttributes(attribs, mathml));
    cbs.place = null;
    if (positioned(name, attribs)) this._place();
    if (this._duplicated) {
      DUPLICATED.add(this._current());
      this._duplicated = false;
    }
    if (selfClosing) this._pop();
  }

  /**
   * Where foster parenting puts a node (13.2.6.1): in front of the last
   * table open, or at the end of the last template if that is nearer, or
   * of what holds the table on the stack where the table is in no tree.
   */
  private _fosterPlace(): { parent: ParentNode; before: ChildNode | null } {
    const self = this as unknown as ParserInternals;
    const { stack, cbs } = self;
    const T = cbs.openNodes;
    for (let k = 0; k < stack.length; k++) {
      const name = stack[k];
      if ((name !== 'table' && name !== 'template') || !this._isHtml(k)) {
        continue;
      }
      const el = T[T.length - 1 - k];
      if (name === 'template') {
        return cbs.patchAt(el) ?? { parent: el, before: null };
      }
      if (el.parent) return { parent: el.parent, before: el as ChildNode };
      return { parent: T[T.length - 2 - k], before: null };
    }
    return { parent: T[1] ?? cbs.root, before: null };
  }

  // --- the stack ----------------------------------------------------------------------

  /** The current node. */
  private _current(): Element {
    const T = (this as unknown as ParserInternals).cbs.openNodes;
    return T[T.length - 1] as Element;
  }

  private _pop(): void {
    (this as unknown as ParserInternals).popElement(true);
  }

  /** The element at `at` in the stack closed, and what stands above it. */
  private _closeTo(at: number): void {
    const self = this as unknown as ParserInternals;
    for (let k = 0; k <= at; k++) self.popElement(true);
  }

  /** Pop until an HTML element of `name` has been popped. */
  private _popTo(name: string): void {
    const at = this._htmlIndex(name);
    if (at >= 0) this._closeTo(at);
  }

  /** Where an element is in the stack, top first, or -1. */
  private _stackIndex(el: ParentNode): number {
    const T = (this as unknown as ParserInternals).cbs.openNodes;
    for (let i = T.length - 1; i > 0; i--) {
      if (T[i] === el) return T.length - 1 - i;
    }
    return -1;
  }

  /** Where the nearest HTML element of `name` is in the stack, or -1. */
  private _htmlIndex(name: string): number {
    const { stack, foreignContext } = this as unknown as ParserInternals;
    if (foreignContext.length === 1) return stack.indexOf(name);
    for (let k = 0; k < stack.length; k++) {
      if (stack[k] === name && this._isHtml(k)) return k;
    }
    return -1;
  }

  /** The element at `at` taken off the stack, wherever it is in it, and
   *  what it holds left as it is. */
  private _dropFromStack(at: number): void {
    const self = this as unknown as ParserInternals;
    const { stack, foreignContext } = self;
    const name = stack[at];
    stack.splice(at, 1);
    self.cbs.removeOpen(at);
    if (FRAMED.has(name) || foreignContext.length > 1) this._reframe();
  }

  /** The element at `at` in the stack off it, and what it holds still open:
   *  the end of a form, by the form pointer (13.2.6.4.7). */
  private _leaveOpen(at: number): void {
    const self = this as unknown as ParserInternals;
    if (at === 0) {
      self.popElement(false);
      return;
    }
    this._dropFromStack(at);
  }

  /**
   * htmlparser2's frames worked out again from the stack, bottom up, as
   * each element's start tag made its own: where the stack is taken apart
   * in the middle (`_dropFromStack`), what is left of it has to say what it
   * holds.
   */
  private _reframe(): void {
    const self = this as unknown as ParserInternals;
    const { stack, foreignContext, cbs } = self;
    const T = cbs.openNodes;
    const frames = [this._context];
    for (let k = stack.length - 1; k >= 0; k--) {
      const name = stack[k];
      if (!this._framed(k)) continue;
      if (name === 'template') {
        frames.push(this._patchLanguage(k));
        continue;
      }
      const el = T[T.length - 1 - k] as Element;
      frames.push(
        frameOf(
          name,
          frames[frames.length - 1],
          stack[k + 1],
          el.attribs ?? {},
        ),
      );
    }
    foreignContext.length = 0;
    for (let i = frames.length - 1; i >= 0; i--) foreignContext.push(frames[i]);
  }

  /** Pop until the current node is one of `context`, or nothing is open. */
  private _clearTo(context: ReadonlySet<string>): void {
    const { stack } = this as unknown as ParserInternals;
    while (stack.length && !context.has(stack[0])) this._pop();
  }

  /** "Close a p element", where one is in button scope. */
  private _closeParagraph(): void {
    const self = this as unknown as ParserInternals;
    if (self.cbs.paragraphs <= 0) return;
    if (this._inScope('p', BUTTON_SCOPE) < 0) return;
    this._impliedEnds('p');
    this._popTo('p');
  }

  /** "Generate implied end tags", but for `except`. */
  private _impliedEnds(except?: string, ends = ENDS_IMPLIED): void {
    const { stack } = this as unknown as ParserInternals;
    while (
      stack.length &&
      ends.has(stack[0]) &&
      stack[0] !== except &&
      this._isHtml(0)
    ) {
      this._pop();
    }
  }

  /** Where the nearest HTML element of `name` stands in a scope, or -1,
   *  which most documents answer without a walk. */
  private _inScope(name: string, stops: ReadonlySet<string> = SCOPE): number {
    const { stack } = this as unknown as ParserInternals;
    return stack.includes(name) ? this._closedBy(name, stops, null, true) : -1;
  }

  /** Whether the element at `at` in the stack is in scope: no element that
   *  bounds a scope is above it. */
  private _elementInScope(at: number): boolean {
    for (let k = 0; k < at; k++) {
      if (this._boundsScope(k)) return false;
    }
    return true;
  }

  private _boundsScope(k: number): boolean {
    const { stack } = this as unknown as ParserInternals;
    const name = stack[k];
    if (this._isHtml(k)) return SCOPE.has(name);
    return SPECIAL_FOREIGN.has(name);
  }

  /** Whether the element at `k` is in the special category. */
  private _specialAt(k: number): boolean {
    const { stack } = this as unknown as ParserInternals;
    const name = stack[k];
    if (this._isHtml(k)) return SPECIAL.has(name);
    return SPECIAL_FOREIGN.has(name);
  }

  /** Where the nearest `<template>` is in the stack, or -1. */
  private _templateOpen(): number {
    return this._htmlIndex('template');
  }

  /** Whether the parser is "parsing template contents" (13.2.4.4). */
  private _inTemplate(): boolean {
    return this._holder === 'template' || this._templateOpen() >= 0;
  }

  /** Whether nothing that is not white space or a comment has been put in
   *  the document yet, so that a doctype or an `<html>` makes it one. */
  private _atStart(): boolean {
    const { stack, cbs } = this as unknown as ParserInternals;
    if (stack.length || this._contextual) return false;
    return !cbs.root.children.some(
      (kid) =>
        isElement(kid) || (kid instanceof Text && NOT_SPACE.test(kid.data)),
    );
  }

  /** White space a fragment began with, which a document has none of before
   *  its `<html>`. */
  private _dropLeadingSpace(): void {
    const { cbs } = this as unknown as ParserInternals;
    for (const kid of cbs.root.children.slice()) {
      if (kid instanceof Text && !NOT_SPACE.test(kid.data)) {
        takeNode(kid);
        cbs.moved();
      }
    }
    cbs.breakText();
  }

  /** "Reset the insertion mode appropriately" (13.2.4.1). */
  private _resetMode(): void {
    const { stack } = this as unknown as ParserInternals;
    const n = this._fragment ? stack.length + 1 : stack.length;
    for (let k = 0; k < n; k++) {
      const last = k === n - 1;
      const name = k < stack.length ? stack[k] : this._holder || 'body';
      if (k < stack.length && !this._isHtml(k)) continue;
      switch (name) {
        case 'td':
        case 'th':
          if (last) break;
          this._mode = IN_CELL;
          return;
        case 'tr':
          this._mode = IN_ROW;
          return;
        case 'tbody':
        case 'thead':
        case 'tfoot':
          this._mode = IN_TABLE_BODY;
          return;
        case 'caption':
          this._mode = IN_CAPTION;
          return;
        case 'colgroup':
          this._mode = IN_COLUMN_GROUP;
          return;
        case 'table':
          this._mode = IN_TABLE;
          return;
        case 'template':
          this._mode =
            this._templateModes[this._templateModes.length - 1] ?? IN_TEMPLATE;
          return;
        case 'head':
          if (last) break;
          this._mode = IN_HEAD;
          return;
        case 'body':
          this._mode = IN_BODY;
          return;
        case 'frameset':
          this._mode = IN_FRAMESET;
          return;
        case 'html':
          this._mode = this._head ? AFTER_HEAD : BEFORE_HEAD;
          return;
      }
      if (last) {
        this._mode = IN_BODY;
        return;
      }
    }
    this._mode = IN_BODY;
  }

  // --- scopes, as #1254 and #1261 read them --------------------------------------------

  /** Whether the element at `at` in the stack is HTML's: it stands in the
   *  frame under its own, if it has one, and an `<svg>` or a `<math>` in any
   *  frame is not. */
  private _isHtml(at: number): boolean {
    const { stack, foreignContext } = this as unknown as ParserInternals;
    if (foreignContext.length === 1 && foreignContext[0] === NOT_FOREIGN) {
      return true;
    }
    let frame = 0;
    for (let k = 0; k <= at; k++) if (this._framed(k)) frame++;
    const el = stack[at];
    return (
      foreignContext[frame] === NOT_FOREIGN && el !== 'svg' && el !== 'math'
    );
  }

  /**
   * Where in the stack `name`, or one of `kin`, is found for what a tag closes,
   * or -1 where HTML's rules ignore it. From a foreign element it closes the
   * nearest element of the name up to the first HTML one. From an HTML one, or
   * from that first one, it is HTML's, which closes HTML elements alone and
   * reaches nothing past `stops` or a foreign element its scopes stop at, an
   * `<annotation-xml>` whatever that holds, but for what goes by a table's scope
   * or by none, which have none of them. An entry stands in the frame under its
   * own, if it has one, and an `<svg>` or a `<math>` in any frame is no HTML
   * element. `html` is for a start tag (`_inScope`), since one read in an
   * integration point is HTML, where an end tag read there is still foreign
   * content's.
   */
  private _closedBy(
    name: string,
    stops: ReadonlySet<string>,
    kin: ReadonlySet<string> | null = null,
    html = false,
  ): number {
    const { stack, foreignContext } = this as unknown as ParserInternals;
    if (stack[0] === name) return 0;
    if (foreignContext.length === 1 && foreignContext[0] === NOT_FOREIGN) {
      return this._walked(name, stops, kin);
    }
    const lower = name.toLowerCase();
    const scoped = stops !== TABLE_SCOPE && stops !== NO_SCOPE;
    let frame = 0;
    let stopped = false;
    for (let at = 0; at < stack.length; at++) {
      const el = stack[at].toLowerCase();
      if (this._framed(at)) frame++;
      const language = foreignContext[frame];
      if (language === NOT_FOREIGN && el !== 'svg' && el !== 'math') {
        if (stopped) return -1;
        html = true;
        if (el === lower || kin?.has(el)) return at;
        if (stops.has(el)) return -1;
        continue;
      }
      if (!html && el === lower) return at;
      if (
        scoped &&
        (language === IN_SVG
          ? SVG_POINTS.has(el)
          : MATHML_POINTS.has(el) || el === 'annotation-xml')
      ) {
        stopped = true;
      }
    }
    return -1;
  } /**
   * `_closedBy` with nothing foreign open, which is nearly every walk there is.
   * It looks as far as a document's tree goes (`MAX_DEPTH`), and past that takes
   * the name for what it finds, as htmlparser2 did: a walk costs what is open, so
   * thousands of unclosed elements and a tag for each that closes nothing would
   * cost the square of them, and a parse that long holds the page up.
   */
  private _walked(
    name: string,
    stops: ReadonlySet<string>,
    kin: ReadonlySet<string> | null,
  ): number {
    const { stack } = this as unknown as ParserInternals;
    const end = Math.min(stack.length, MAX_DEPTH);
    for (let at = 0; at < end; at++) {
      const el = stack[at];
      if (el === name || kin?.has(el)) return at;
      if (stops.has(el)) return -1;
    }
    return kin ? -1 : stack.indexOf(name, end);
  } /**
   * A start tag that ends foreign content closes it, as far as the nearest
   * HTML element or integration point, and what it opens, and all that comes
   * after, stands there (HTML 13.2.6.5). htmlparser2 keeps it in the drawing,
   * so an `<svg><p>x</p><link>` held a link that all three engines have as
   * HTML's, in the body. A fragment keeps its context, which nothing closes.
   */
  private _breakOut(): void {
    const self = this as unknown as ParserInternals;
    while (this.isInForeignContext() && self.stack.length) {
      self.popElement(true);
    }
    self.foreignContext[0] = NOT_FOREIGN;
  }
}

// --- mutation ---------------------------------------------------------------
//
// domhandler's nodes carry `parent`/`prev`/`next` as well as `children`, so a
// splice has four links to keep straight and getting one wrong corrupts the
// traversal rather than throwing. These are the three operations the renderer
// itself performs (splicing a fetched stylesheet in, replacing an `<img>`'s
// box, dropping a subtree) and the ones an app most often wants; anything
// else is `domutils`, which speaks this same tree.

/** Append `child` to `parent`, unlinking it from wherever it was. */
export function appendChild(parent: ParentNode, child: ChildNode): void {
  removeNode(child);
  treesChanged();
  const kids = parent.children;
  const last = kids[kids.length - 1] ?? null;
  if (last) last.next = child;
  child.prev = last;
  child.next = null;
  child.parent = parent;
  kids.push(child);
}

/** Unlink a node from its parent. Safe on a node that has none. */
export function removeNode(node: ChildNode): void {
  treesChanged();
  const parent = node.parent;
  if (parent) {
    const kids = parent.children;
    const at = kids.indexOf(node);
    if (at >= 0) kids.splice(at, 1);
  }
  if (node.prev) node.prev.next = node.next;
  if (node.next) node.next.prev = node.prev;
  node.prev = null;
  node.next = null;
  node.parent = null;
}

/** Replace `node` with `next`, in place. */
export function replaceNode(node: ChildNode, next: ChildNode): void {
  const parent = node.parent;
  if (!parent) return;
  treesChanged();
  const kids = parent.children;
  const at = kids.indexOf(node);
  removeNode(next);
  next.parent = parent;
  next.prev = node.prev;
  next.next = node.next;
  if (node.prev) node.prev.next = next;
  if (node.next) node.next.prev = next;
  if (at >= 0) kids[at] = next;
  node.prev = null;
  node.next = null;
  node.parent = null;
}

/** Build an element, for an app writing into the document. */
export function createElement(
  name: string,
  attribs: Record<string, string> = {},
  children: ChildNode[] = [],
): Element {
  const el = new Element(name.toLowerCase(), attribs, []);
  for (const child of children) appendChild(el, child);
  return el;
}

/** Build a text node. */
export function createText(data: string): Text {
  return new Text(data);
}

/** Parse a fragment into nodes an app can splice in — `innerHTML`, without
 *  the element to hang it off, and like it, with a `<template
 *  shadowrootmode>` left a template: `attachShadow` makes a shadow root.
 *  Not streaming: a fragment is small by definition, and an app calling
 *  this already has the whole string. `context` is the element it is read
 *  as the content of, which says what it is in a drawing, and `scripting`
 *  whether the document it is read for runs scripts. */
export function parseFragment(
  html: string,
  declarative = false,
  context: Element | null = null,
  scripting = false,
  patching: boolean | ((is: string) => boolean) = true,
  /** Whether its context's document is in quirks mode, which it is read in
   *  (HTML 13.4, step 2). */
  quirks = false,
): ChildNode[] {
  const { parser, handler } = createParser(declarative);
  parser.quirks = quirks;
  handler.patching = patching !== false;
  if (typeof patching === 'function') handler.isDefined = patching;
  // where the context's document runs scripts, a `<noscript>` holds its
  // content as text (HTML 13.4, the fragment parser's scripting flag)
  if (scripting) parser.setScripting(true);
  if (context) {
    // hung off it while it is read, for `namespaceIn` to go on up
    handler.root.parent = context;
    const namespace = namespaceIn(context);
    parser.readIn(
      namespace,
      namespace === undefined && !otherNamespace(context) ? context.name : '',
      formAround(context),
      namespaceOf(context) !== HTML_NAMESPACE,
    );
  } else {
    // nothing says what it is the content of, so it is a `<template>`'s
    parser.readIn(undefined, 'template', null);
  }
  parser.write(html);
  parser.end();
  const kids = handler.root.children.slice();
  for (const kid of kids) {
    kid.parent = null;
    kid.prev = null;
    kid.next = null;
  }
  return kids;
}

/** A predefined entity or a character reference in a pseudo-attribute's
 *  value, which is XML's, or null for any other. */
function decodeEntities(value: string): string | null {
  let bad = false;
  const text = value.replace(/&([^;&]*)(;?)/g, (_, ref: string, end) => {
    const code = /^#(?:x([\da-fA-F]+)|(\d+))$/.exec(ref);
    const n = code ? parseInt(code[1] ?? code[2], code[1] ? 16 : 10) : NaN;
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[ref];
    const c = n <= 0x10ffff ? String.fromCodePoint(n) : (named ?? '');
    if (!end || !c) bad = true;
    return c;
  });
  return bad ? null : text;
}

/** The target of a processing instruction a declarative partial update
 *  is marked with, at the start of its value. */
const MARKER_PI = /^(start|end|marker)(?=[\t\n\f\r ?]|$)/;

/** A processing instruction's target, or '' for any other node. */
function piTarget(node: AnyNode): string {
  return node instanceof ProcessingInstruction && node.name.startsWith('?')
    ? node.name.slice(1)
    : '';
}

/** One of a processing instruction's pseudo-attributes, as the
 *  `xml-stylesheet` Recommendation has them. */
const PSEUDO_ATTRIBUTE =
  /(?:^|[ \t\r\n]+)([^ \t\r\n="'<>&]+)[ \t\r\n]*=[ \t\r\n]*(?:"([^"<]*)"|'([^'<]*)')/y;
const PSEUDO_NAME = /^[:A-Z_a-z\u00c0-\uffff][-.:\w\u00b7\u00c0-\uffff]*$/;

/** The `name` a marker's data gives it, null where it gives none or any of
 *  the data is no pseudo-attribute, or one comes twice. */
function markerName(data: string): string | null {
  const seen = new Map<string, string>();
  let at = 0;
  PSEUDO_ATTRIBUTE.lastIndex = 0;
  for (;;) {
    const m = PSEUDO_ATTRIBUTE.exec(data);
    if (!m) break;
    if (seen.has(m[1]) || !PSEUDO_NAME.test(m[1])) return null;
    seen.set(m[1], m[2] ?? m[3]);
    at = PSEUDO_ATTRIBUTE.lastIndex;
  }
  if (/[^ \t\r\n]/.test(data.slice(at))) return null;
  const name = seen.get('name');
  return name?.includes('&') ? decodeEntities(name) : (name ?? null);
}

/** Whether an element is a `<template for>` that patches: HTML's, with a
 *  name to patch, and no customized built-in. */
function isPatchTemplate(node: AnyNode | undefined | null): boolean {
  return (
    node instanceof Element &&
    node.name === 'template' &&
    !!node.attribs.for &&
    !('is' in node.attribs) &&
    (node.namespace === undefined || node.namespace === HTML_NAMESPACE)
  );
}

/** What a `<template for>` patches: its markers, one and the same for a
 *  `<?marker>`, and no end for a range to its parent's. */
interface PatchMarkers {
  start: ChildNode;
  end: ChildNode | null;
}

/** A patch under way (`TreeHandler.patches`): where its content goes, and
 *  the language it is read in. */
interface Patch extends PatchMarkers {
  parent: ParentNode;
  language: number;
}

/** The markers a `<template for>` named `name` patches (HTML's "find
 *  markers"): the first `<?start>` or `<?marker>` of the name in `scope`, in
 *  tree order, past no template's contents. */
function findPatchMarkers(
  scope: ParentNode,
  name: string,
): PatchMarkers | null {
  for (const child of scope.children) {
    const target = piTarget(child);
    if (
      (target === 'start' || target === 'marker') &&
      markerName((child as ProcessingInstruction).data) === name
    ) {
      return markersFrom(child);
    }
    if (child instanceof Element && child.name !== 'template') {
      const found = findPatchMarkers(child, name);
      if (found) return found;
    }
  }
  return null;
}

/** A script copied a node, which may hold a marker where there are any. */
export function markerCopied(): void {
  if (markerEpoch) markerEpoch += 1;
}

/** A script made a processing instruction, or changed one's data. */
export function markerTouched(): void {
  markerEpoch += 1;
}

/** A start with the next unmatched `<?end>` among its siblings. */
function markersFrom(start: ChildNode): PatchMarkers {
  if (piTarget(start) === 'marker') return { start, end: start };
  let depth = 0;
  for (let at = start.next; at; at = at.next) {
    const target = piTarget(at);
    if (target === 'start') depth += 1;
    else if (target === 'end') {
      if (depth === 0) return { start, end: at };
      depth -= 1;
    }
  }
  return { start, end: null };
}

/** How a patch of what is parsed already changes the tree: directly, or
 *  through the script host, whose changes are recorded. */
export interface PatchOps {
  take(node: ChildNode): void;
  put(parent: ParentNode, nodes: ChildNode[], before: ChildNode | null): void;
}

const DIRECT_PATCH: PatchOps = {
  take: (node) => removeNode(node),
  put: (parent, nodes, before) => {
    for (const node of nodes) putNode(parent, node, before);
  },
};

/** A `<template for>` already parsed applied to the markers it names in
 *  `scope`, where a stream's parser built it apart from the tree they are
 *  in or a sanitizer had its say first. One whose markers are nowhere stays,
 *  inert. */
function applyPatch(template: Element, scope: ParentNode, ops: PatchOps): void {
  const markers = findPatchMarkers(scope, template.attribs.for);
  if (!markers) return;
  const { start, end } = markers;
  const parent = start.parent!;
  const between: ChildNode[] = [];
  if (start !== end) {
    for (let at = start.next; at && at !== end; at = at.next) between.push(at);
  }
  for (const node of between) ops.take(node);
  // a template's contents are its children's array, whichever holds them
  const brought = template.children.slice();
  if (template.parent) ops.take(template);
  if (brought.length) {
    ops.put(parent, brought, end?.parent === parent ? end : null);
  }
  if (start.parent) ops.take(start);
  if (end?.parent) ops.take(end);
}

/** A fragment a sanitizer has been through, with the `<template for>`s it
 *  left applied to the markers it left. */
export function patchFragment(nodes: readonly ChildNode[]): ChildNode[] {
  const scope = new DomDocument([]);
  for (const node of nodes) appendChild(scope, node);
  applyPatchesIn(nodes, scope, DIRECT_PATCH);
  const kids = scope.children.slice();
  for (const kid of kids) removeNode(kid);
  return kids;
}

/** Each `<template for>` among nodes put in, in tree order, applied where
 *  its markers are. */
export function applyPatchesIn(
  nodes: readonly ChildNode[],
  scope: ParentNode,
  ops: PatchOps,
): void {
  const templates: Element[] = [];
  const walk = (list: readonly ChildNode[]): void => {
    for (const node of list) {
      if (isPatchTemplate(node)) templates.push(node as Element);
      else if (node instanceof Element && node.name !== 'template') {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  for (const template of templates) {
    if (template.parent) applyPatch(template, scope, ops);
  }
}

/** The attributes of the `<template>` that declared each shadow root. */
const DECLARED_BY = new WeakMap<ShadowRoot, Record<string, string>>();

/** The template a shadow root of an element's was declared by, for a
 *  sanitizer to judge as the element it was written as: its attributes, and
 *  what takes the shadow root back and answers what it held. Null where no
 *  parser declared it one. */
export function declaredShadow(
  host: Element,
): { attribs: Record<string, string>; take(): ChildNode[] } | null {
  const root = shadowRootOf(host);
  const attribs = root && DECLARED_BY.get(root);
  if (!attribs) return null;
  return {
    attribs,
    take() {
      SHADOW_ROOTS.delete(host);
      treesChanged();
      return root.children.splice(0);
    },
  };
}

/** The elements whose content HTML's parser reads as text, whatever it
 *  holds (HTML 13.4, the fragment case): `<noscript>` among them where
 *  scripts run, as they do in a document this host serves. */
const RAW_CONTENT = new Set([
  'script',
  'style',
  'xmp',
  'iframe',
  'noembed',
  'noframes',
  'noscript',
  'plaintext',
]);

/** Markup read in an element whose content is text and nothing else, in the
 *  tokenizer state it gives, with no start tag of it for an end tag to match
 *  and a NULL in it U+FFFD (HTML 13.4); null for any other element. */
export function textIn(name: string, markup: string): string | null {
  if (RAW_CONTENT.has(name)) return markup.replace(/\0/g, '\ufffd');
  if (name !== 'textarea' && name !== 'title') return null;
  const text = markup.replace(/<(?=\/)/g, '&lt;').replace(/\0/g, '\ufffd');
  const held = parseFragment(`<${name}>${text}</${name}>`).find(
    (k) => k instanceof Element && k.name === name,
  );
  return held ? childTextOf(held as Element) : '';
}

/** `streamingFragment` in such an element: a text as it comes, less the
 *  start of a character reference a write was cut in. */
function streamingText(name: string): ReturnType<typeof streamingFragment> {
  let rest = '';
  const give = (
    markup: string,
    put: (piece: StreamedPiece) => boolean | void,
  ): void => {
    const data = textIn(name, markup);
    if (data) put({ made: [new Text(data)], grown: [] });
  };
  const end = (put: (piece: StreamedPiece) => boolean | void): boolean => {
    give(rest, put);
    rest = '';
    return true;
  };
  return {
    write(html, put) {
      const text = rest + html;
      const cut = text.search(/&#?[0-9a-z]*$/i);
      const at = cut < 0 || RAW_CONTENT.has(name) ? text.length : cut;
      rest = text.slice(at);
      give(text.slice(0, at), put);
    },
    resume() {},
    end,
    abort: end,
  };
}

/** What a stream's parser made of a piece of its markup. */
export interface StreamedPiece {
  /** Each node made since the last, in the order the parser put it there: one
   *  with no parent goes where the stream inserts, and any other is in one
   *  that did. */
  made: ChildNode[];
  /** The texts already handed over that grew, and what each held. */
  grown: { text: Text; old: string; at: number }[];
}

/** A fragment parser fed a piece at a time, for the HTML streaming methods
 *  (HTML 8.5.4, "stream HTML"). `write` reads on and hands `put` what each
 *  piece made, a piece ending where a script does, so that what comes after
 *  one sees what it did, and reads no further where `put` says to wait for
 *  the script; `end` reads the rest, and is false where it waits, and `abort` hands over what
 *  was still held back. An element goes in as its start tag is read and is
 *  filled where it is, but where `whole` says that it is not to be seen
 *  before its end: what a sanitizer has yet to judge. Nor is a script, or a
 *  `<template for>`, each of which does what it does once it is all there. */
export function streamingFragment(
  context: Element | null,
  declarative = true,
  patching: boolean | ((is: string) => boolean) = true,
  whole = false,
): {
  write(html: string, put: (piece: StreamedPiece) => boolean): void;
  end(put: (piece: StreamedPiece) => boolean): boolean;
  /** The script it was held at has run: it reads on. */
  resume(put: (piece: StreamedPiece) => boolean): void;
  abort(put: (piece: StreamedPiece) => void): void;
} {
  if (context && !isForeign(context) && textIn(context.name, '') !== null) {
    return streamingText(context.name);
  }
  const { parser, handler } = createParser(declarative);
  handler.patching = patching !== false;
  if (typeof patching === 'function') handler.isDefined = patching;
  if (context) {
    handler.root.parent = context;
    const namespace = namespaceIn(context);
    parser.readIn(
      namespace,
      namespace === undefined && !otherNamespace(context) ? context.name : '',
      formAround(context),
      namespaceOf(context) !== HTML_NAMESPACE,
    );
  } else {
    parser.readIn(undefined, 'template', null);
  }
  const { root } = handler;
  const foreign = !!context && namespaceIn(context) !== undefined;
  let made: ChildNode[] = [];
  handler.inserted = made;
  /** The input read no further yet: what may be a script's end cut short,
   *  and all there is while the parse is held at a script. */
  let rest = '';
  let held = false;
  const take = (all: boolean): StreamedPiece | null => {
    const held =
      !all &&
      handler.openNodes.some(
        (node) =>
          node instanceof Element &&
          (whole || tagOf(node) === 'script' || isPatchTemplate(node)),
      );
    if (held && !whole) return null;
    const kids = root.children;
    const out = kids.splice(0, kids.length - (held ? 1 : 0));
    for (const kid of out) {
      // which a walk up from it says no more, before a sanitizer asks
      if (foreign && kid instanceof Element) kid.namespace ??= namespaceOf(kid);
      kid.parent = null;
      kid.prev = null;
      kid.next = null;
    }
    if (kids[0]) kids[0].prev = null;
    const grown = whole ? [] : handler.grew;
    handler.grew = [];
    handler.textRun = null;
    const piece = { made: whole ? out : made, grown };
    made = [];
    handler.inserted = made;
    return piece.made.length || grown.length ? piece : null;
  };
  const feed = (
    text: string,
    more: boolean,
    put: (piece: StreamedPiece) => boolean,
  ): void => {
    let at = 0;
    while (at < text.length) {
      const end = pieceEnd(text, at, text.length, more);
      if (end <= at) break;
      parser.write(text.slice(at, end));
      at = end;
      const piece = take(false);
      if (!piece) continue;
      // what the piece's scripts do may end the stream, or hold it
      rest = text.slice(at);
      if (put(piece)) {
        held = true;
        return;
      }
    }
    rest = text.slice(at);
  };
  return {
    write(html, put) {
      if (held) rest += html;
      else feed(rest + html, true, put);
    },
    resume(put) {
      held = false;
      feed(rest, true, put);
    },
    end(put) {
      if (!held) feed(rest, false, put);
      if (held) return false;
      parser.end();
      const piece = take(true);
      if (piece) put(piece);
      return true;
    },
    abort(put) {
      const piece = take(true);
      if (piece) put(piece);
    },
  };
}

/** The nearest `<form>` at or around an element, which `innerHTML` reads with
 *  the form pointer on (HTML 13.4). */
/** Whether an element is in a namespace of its own, or none, and not
 *  HTML's, SVG's or MathML's: as a fragment's context it is no element the
 *  parser knows by its name, an `<html>` of another namespace among them. */
function otherNamespace(el: Element): boolean {
  const said = el.namespace;
  return (
    said !== undefined &&
    said !== HTML_NAMESPACE &&
    said !== SVG_NS &&
    said !== MATHML_NS
  );
}

function formAround(context: Element): Element | null {
  for (let at: ParentNode | null = context; at; at = at.parent) {
    if (at instanceof Element && at.name === 'form') return at;
  }
  return null;
}

/** Whether a tag's content is raw text — the box builder skips these, and
 *  `<textarea>`'s value comes from it rather than from a child box. */
export function isRawText(tag: string): boolean {
  return RAW_TEXT.has(tag);
}

/** Whether the parser may put `node` in `parent`: anything but a document,
 *  which takes no text and only one element (DOM's pre-insertion validity,
 *  as the parser's foster parenting asks it). */
function fitsIn(parent: ParentNode, node: ChildNode): boolean {
  if (!(parent instanceof DomDocument) || parent instanceof ShadowRoot) {
    return true;
  }
  if (node instanceof Text) return false;
  if (node instanceof Element) {
    return !parent.children.some((kid) => kid instanceof Element);
  }
  return true;
}

/** The `<audio>`s playing, whose controls show that a press pauses them
 *  (`HtmlViewNode.setMediaState`). */
export const PLAYING_AUDIO = new WeakSet<Element>();

/** The documents drawn where no script runs, whose media elements show
 *  their controls whether or not they ask for them (HTML 4.8.11.13). */
const UNSCRIPTED = new WeakSet<ParentNode>();

export function noteScripting(document: ParentNode, scripting: boolean): void {
  if (scripting) UNSCRIPTED.delete(document);
  else UNSCRIPTED.add(document);
}

/** Whether an element is a media element that shows its controls: it has
 *  `controls`, or its document runs no script. */
export function showsMediaControls(
  el: Element,
  tag: string = tagOf(el),
): boolean {
  if (tag !== 'audio' && tag !== 'video') return false;
  if (attr(el, 'controls') !== undefined) return true;
  let top: AnyNode = outermostHost(el);
  while (top.parent) top = top.parent;
  return UNSCRIPTED.has(top as ParentNode);
}
