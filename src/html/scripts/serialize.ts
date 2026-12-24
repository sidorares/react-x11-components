// A node as HTML (HTML 13.3, "serializing HTML fragments"): what `innerHTML`,
// `outerHTML` and `getHTML()` read in an HTML document. dom-serializer was
// this once, and differs from HTML where a page can see it: it writes an
// empty SVG or MathML element `<svg/>`, leaves `<` and `>` in an attribute's
// value, writes a `<noscript>`'s text as it is whether or not scripting is on
// where it is, and a processing instruction as `<data>`.
import { Comment, Element, ProcessingInstruction, Text } from 'domhandler';
import type { AnyNode, ParentNode } from 'domhandler';

import {
  ADJUSTED_FOREIGN_ATTRIBUTES,
  HTML_NAMESPACE,
  MATHML_NS,
  SVG_NS,
  XML_NS,
  attributeName,
  localNameOf,
  namespaceOf,
  EXTRA_ATTRIBUTES,
  attributeEntries,
} from '../dom.js';

const XLINK_NS = 'http://www.w3.org/1999/xlink';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';

/** The elements HTML writes no end tag of, and nothing in. */
const VOID = new Set([
  'area',
  'base',
  'basefont',
  'bgsound',
  'br',
  'col',
  'embed',
  'frame',
  'hr',
  'img',
  'input',
  'keygen',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

/** The elements whose text is written as it is. */
const RAW = new Set([
  'style',
  'script',
  'xmp',
  'iframe',
  'noembed',
  'noframes',
  'plaintext',
]);

/** HTML's "escaping a string", in text mode. */
const escapeText = (text: string): string =>
  /[& <>]/.test(text)
    ? text
        .replace(/&/g, '&amp;')
        .replace(/ /g, '&nbsp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
    : text;

/** In attribute mode, which escapes `<` and `>` too (whatwg/html#11228). */
const escapeAttribute = (text: string): string =>
  /[& "<>]/.test(text)
    ? text
        .replace(/&/g, '&amp;')
        .replace(/ /g, '&nbsp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
    : text;

/** An element's name as HTML writes it: its local name in HTML's, SVG's or
 *  MathML's namespace, and its qualified name in any other. */
function tagNameOf(el: Element, namespace: string): string {
  if (el.namespace === undefined) return el.name;
  return namespace === HTML_NAMESPACE ||
    namespace === SVG_NS ||
    namespace === MATHML_NS
    ? localNameOf(el)
    : el.name;
}

/** An attribute's name as HTML writes it (13.3, "attribute's serialized
 *  name"), and an SVG or MathML element's as a browser's parser would have
 *  kept its case, which this one's does not (`viewBox`). */
function attributeNameOf(el: Element, key: string, foreign: boolean): string {
  const { local, namespace } = attributeName(el, key);
  if (namespace === '') {
    return foreign ? (ADJUSTED_FOREIGN_ATTRIBUTES.get(local) ?? local) : local;
  }
  if (namespace === XML_NS) return `xml:${local}`;
  if (namespace === XMLNS_NS) {
    return local === 'xmlns' ? 'xmlns' : `xmlns:${local}`;
  }
  if (namespace === XLINK_NS) return `xlink:${local}`;
  return key;
}

export interface HtmlSerializer {
  /** Whether scripting is on for the document the node is in, where a
   *  `<noscript>`'s text is written as it is. A template's content is in a
   *  document with none, which the serializer finds itself. */
  scripting: boolean;
  /** A doctype's name. */
  doctypeName(node: AnyNode): string;
}

/** `node` as HTML: the node itself where `outer`, else what it holds. */
export function serializeHtml(
  node: AnyNode,
  outer: boolean,
  writer: HtmlSerializer,
): string {
  let out = '';
  const write = (current: AnyNode, scripting: boolean): void => {
    if (current instanceof Element) {
      const namespace = namespaceOf(current);
      const html = namespace === HTML_NAMESPACE;
      const tag = tagNameOf(current, namespace);
      out += `<${tag}`;
      // with what `attribs` cannot hold in its place in the list, where the
      // element has any (`EXTRA_ATTRIBUTES`)
      if (EXTRA_ATTRIBUTES.get(current)?.length) {
        for (const [key, , value, extra] of attributeEntries(current)) {
          const name = extra ? key : attributeNameOf(current, key, !html);
          out += ` ${name}="${escapeAttribute(value)}"`;
        }
      } else {
        for (const [key, value] of Object.entries(current.attribs)) {
          out += ` ${attributeNameOf(current, key, !html)}="${escapeAttribute(value)}"`;
        }
      }
      out += '>';
      if (html && VOID.has(tag)) return;
      // a template's content is in a document no browsing context has
      const inside = scripting && !(html && tag === 'template');
      for (const kid of current.children) child(kid, current, inside);
      out += `</${tag}>`;
    } else if (current instanceof Text) out += escapeText(current.data);
    else if (current instanceof Comment) out += `<!--${current.data}-->`;
    else if (current instanceof ProcessingInstruction) {
      out +=
        current.name[0] === '!'
          ? `<!DOCTYPE ${writer.doctypeName(current)}>`
          : `<?${current.name.slice(1)} ${current.data}?>`;
    } else {
      for (const kid of (current as ParentNode).children ?? []) {
        write(kid, scripting);
      }
    }
  };
  /** A child, whose text a raw-text parent writes as it is. */
  const child = (kid: AnyNode, parent: Element, scripting: boolean): void => {
    if (
      kid instanceof Text &&
      namespaceOf(parent) === HTML_NAMESPACE &&
      (RAW.has(tagNameOf(parent, HTML_NAMESPACE)) ||
        (scripting && tagNameOf(parent, HTML_NAMESPACE) === 'noscript'))
    ) {
      out += kid.data;
    } else write(kid, scripting);
  };
  if (outer) write(node, writer.scripting);
  else if (node instanceof Element) {
    const namespace = namespaceOf(node);
    // what a void element holds is never written (13.3, step 1)
    if (namespace === HTML_NAMESPACE && VOID.has(tagNameOf(node, namespace))) {
      return '';
    }
    const inside =
      writer.scripting &&
      !(
        namespace === HTML_NAMESPACE &&
        tagNameOf(node, namespace) === 'template'
      );
    for (const kid of node.children) child(kid, node, inside);
  } else {
    for (const kid of (node as ParentNode).children ?? []) {
      write(kid, writer.scripting);
    }
  }
  return out;
}
