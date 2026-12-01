// What the HTML Sanitizer API does to what a parse made (HTML 8.6, "sanitize"
// and "sanitize core"): a tree made by `setHTML`, `setHTMLUnsafe` or
// `parseHTML` with a sanitizer, before it goes into the document, so nothing
// it held ever connects, loads or upgrades.
//
// The configuration comes from the page's realm, made canonical, checked and,
// for the safe methods, rid of what is unsafe there (`scripts/sanitizer.ts`);
// here it is data. Pure over domhandler's tree, so it is asserted with no
// display.

import { Element, Text } from 'domhandler';
import type { AnyNode, ChildNode, ParentNode } from 'domhandler';
import { attributeName, localNameOf, namespaceOf } from './dom.js';

/** A name in a configuration: an element's or an attribute's. Null is no
 *  namespace. */
export interface SanitizerName {
  name: string;
  namespace: string | null;
}
export interface SanitizerElementItem extends SanitizerName {
  attributes?: SanitizerName[];
  removeAttributes?: SanitizerName[];
}
/** A canonical, valid `SanitizerConfig`. */
export interface SanitizerConfigData {
  elements?: SanitizerElementItem[];
  removeElements?: SanitizerName[];
  replaceWithChildrenElements?: SanitizerName[];
  processingInstructions?: { target: string }[];
  removeProcessingInstructions?: { target: string }[];
  attributes?: SanitizerName[];
  removeAttributes?: SanitizerName[];
  comments: boolean;
  dataAttributes?: boolean;
  javascriptURLs: boolean;
}

const HTML_NS = 'http://www.w3.org/1999/xhtml';
const SVG_NS = 'http://www.w3.org/2000/svg';
const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

/** The built-in navigating URL attributes list: element, its namespace, the
 *  attribute and its namespace. */
const NAVIGATING: [string, string, string, string | null][] = [
  ['a', HTML_NS, 'href', null],
  ['area', HTML_NS, 'href', null],
  ['button', HTML_NS, 'formaction', null],
  ['form', HTML_NS, 'action', null],
  ['input', HTML_NS, 'formaction', null],
  ['a', SVG_NS, 'href', null],
  ['a', SVG_NS, 'href', XLINK_NS],
];
/** The attribute names HTML's parser adjusts on SVG and MathML elements,
 *  by the lower-case name the tree keeps. */
const ADJUSTED = new Map(
  'attributeName attributeType baseFrequency baseProfile calcMode clipPathUnits diffuseConstant edgeMode filterUnits glyphRef gradientTransform gradientUnits kernelMatrix kernelUnitLength keyPoints keySplines keyTimes lengthAdjust limitingConeAngle markerHeight markerUnits markerWidth maskContentUnits maskUnits numOctaves pathLength patternContentUnits patternTransform patternUnits pointsAtX pointsAtY pointsAtZ preserveAlpha preserveAspectRatio primitiveUnits refX refY repeatCount repeatDur requiredExtensions requiredFeatures specularConstant specularExponent spreadMethod startOffset stdDeviation stitchTiles surfaceScale systemLanguage tableValues targetX targetY textLength viewBox viewTarget xChannelSelector yChannelSelector zoomAndPan definitionURL'
    .split(' ')
    .map((name) => [name.toLowerCase(), name]),
);
/** The built-in animating URL attributes list. */
const ANIMATING = new Set(['animate', 'animateTransform', 'set']);

const same = (a: SanitizerName, name: string, ns: string | null): boolean =>
  a.name === name && a.namespace === ns;
const has = (
  list: readonly SanitizerName[] | undefined,
  name: string,
  ns: string | null,
): boolean => !!list?.some((a) => same(a, name, ns));

/** Whether a value is a URL whose scheme is `javascript` (HTML 8.6,
 *  "contains a javascript: URL"): what the URL parser makes of it, which
 *  trims C0 controls and spaces and drops tabs and line feeds. */
export function containsJavascriptUrl(value: string): boolean {
  const trimmed = value
    .replace(/^[\u0000- ]+|[\u0000- ]+$/g, '')
    .replace(/[\t\n\r]/g, '');
  return /^javascript:/i.test(trimmed);
}

/** Whether a configuration keeps an attribute of an element (HTML 8.6,
 *  "sanitizer config allows an attribute"). */
export function allowsAttribute(
  config: SanitizerConfigData,
  local: string,
  namespace: string | null,
  value: string,
  elementName: string,
  elementNamespace: string,
): boolean {
  // HTML's parser keeps an SVG or MathML attribute's name in lower case
  // where a browser's adjusts it (`viewBox`, `attributeName`), so the name a
  // configuration is matched against is the adjusted one (HTML 13.2.6.1,
  // "adjust SVG attributes" and "adjust MathML attributes")
  const adjusted =
    namespace === null && elementNamespace !== HTML_NS
      ? (ADJUSTED.get(local) ?? local)
      : local;
  const has = (
    list: readonly SanitizerName[] | undefined,
    name: string,
    ns: string | null,
  ): boolean =>
    !!list?.some(
      (a) =>
        a.namespace === ns && a.name === (name === local ? adjusted : name),
    );
  const own = config.elements?.find((e) =>
    same(e, elementName, elementNamespace),
  );
  if (has(own?.removeAttributes, local, namespace)) return false;
  if (config.attributes) {
    if (
      !has(config.attributes, local, namespace) &&
      !has(own?.attributes, local, namespace) &&
      !(
        local.startsWith('data-') &&
        namespace === null &&
        config.dataAttributes === true
      )
    ) {
      return false;
    }
  } else {
    if (own?.attributes && !has(own.attributes, local, namespace)) {
      return false;
    }
    if (!own?.attributes && has(config.removeAttributes, local, namespace)) {
      return false;
    }
  }
  if (config.javascriptURLs) return true;
  if (
    NAVIGATING.some(
      ([e, ens, a, ans]) =>
        e === elementName &&
        ens === elementNamespace &&
        a === local &&
        ans === namespace,
    ) &&
    containsJavascriptUrl(value)
  ) {
    return false;
  }
  if (
    elementNamespace === MATHML_NS &&
    local === 'href' &&
    (namespace === null || namespace === XLINK_NS) &&
    containsJavascriptUrl(value)
  ) {
    return false;
  }
  if (
    elementNamespace === SVG_NS &&
    ANIMATING.has(elementName) &&
    adjusted === 'attributeName' &&
    namespace === null &&
    (value === 'href' || value === 'xlink:href')
  ) {
    return false;
  }
  return true;
}

type Action = 'keep' | 'remove' | 'replace';
/** What a configuration does with an element (HTML 8.6, "get the sanitizer
 *  action for an element name"). */
function actionFor(
  config: SanitizerConfigData,
  name: string,
  namespace: string,
): Action {
  if (has(config.replaceWithChildrenElements, name, namespace)) {
    return 'replace';
  }
  if (config.elements) {
    return has(config.elements, name, namespace) ? 'keep' : 'remove';
  }
  return has(config.removeElements, name, namespace) ? 'remove' : 'keep';
}

/** Whether a configuration keeps a processing instruction of a target. */
function allowsTarget(config: SanitizerConfigData, target: string): boolean {
  if (config.processingInstructions) {
    return config.processingInstructions.some((p) => p.target === target);
  }
  return !config.removeProcessingInstructions?.some((p) => p.target === target);
}

/** What holds a template's contents, or a declarative shadow root, as the
 *  host keeps them: walked as the element's own children are. */
export interface SanitizeSeams {
  /** A template's contents, where the host keeps them apart. */
  contentsOf?(el: Element): ParentNode | null;
  /** An element's shadow root, where it has one. */
  shadowRootOf?(el: Element): ParentNode | null;
}

/**
 * Sanitizes a list of nodes (HTML 8.6, "sanitize core"): an element the
 * configuration removes goes with all it holds, one it replaces with its
 * children leaves them in its place, sanitized, and one it keeps loses the
 * attributes it does not allow, and has its template contents, its shadow
 * root and its children sanitized in turn. A comment goes unless comments
 * are kept, and a processing instruction unless its target is. The list
 * that comes back is what is left, in order; text either side of a replaced
 * element is not joined.
 */
export function sanitizeNodes(
  nodes: readonly ChildNode[],
  config: SanitizerConfigData,
  seams: SanitizeSeams = {},
): ChildNode[] {
  const out: ChildNode[] = [];
  for (const node of nodes) {
    if (node instanceof Text) {
      out.push(node);
      continue;
    }
    if (node.type === 'comment') {
      if (config.comments) out.push(node);
      continue;
    }
    if (node.type === 'directive') {
      const name = (node as unknown as { name: string }).name;
      if (name.startsWith('?')) {
        const target = name.slice(1).toLowerCase();
        if (allowsTarget(config, target)) out.push(node);
      } else {
        out.push(node);
      }
      continue;
    }
    if (!(node instanceof Element)) {
      out.push(node);
      continue;
    }
    const local = localNameOf(node);
    const ns = namespaceOf(node) || '';
    const action = actionFor(config, local, ns);
    if (action === 'remove') continue;
    sanitizeInside(node, config, seams);
    if (action === 'replace') {
      const kids = node.children.slice();
      setChildren(node, []);
      out.push(...kids);
      continue;
    }
    for (const key of Object.keys(node.attribs)) {
      const { local: attr, namespace } = attributeName(node, key);
      if (
        !allowsAttribute(
          config,
          attr,
          namespace || null,
          node.attribs[key],
          local,
          ns,
        )
      ) {
        delete node.attribs[key];
      }
    }
    out.push(node);
  }
  return out;
}

/** Sanitizes what an element holds, its template contents and its shadow
 *  root among it. */
function sanitizeInside(
  el: Element,
  config: SanitizerConfigData,
  seams: SanitizeSeams,
): void {
  const contents = seams.contentsOf?.(el);
  if (contents) sanitizeChildrenOf(contents, config, seams);
  const shadow = seams.shadowRootOf?.(el);
  if (shadow) sanitizeChildrenOf(shadow, config, seams);
  sanitizeChildrenOf(el, config, seams);
}

/** Sanitizes a parent's children in place. */
export function sanitizeChildrenOf(
  parent: ParentNode,
  config: SanitizerConfigData,
  seams: SanitizeSeams = {},
): void {
  setChildren(parent, sanitizeNodes(parent.children, config, seams));
}

/** A parent's children made a list, their links set to match. The array is
 *  changed in place, never replaced: a template's contents are a fragment
 *  over the same one. */
function setChildren(parent: ParentNode, kids: ChildNode[]): void {
  parent.children.splice(0, parent.children.length, ...kids);
  kids.forEach((kid, i) => {
    kid.parent = parent;
    kid.prev = (kids[i - 1] ?? null) as AnyNode as ChildNode | null;
    kid.next = (kids[i + 1] ?? null) as AnyNode as ChildNode | null;
  });
}
