// A node as XML (DOM Parsing and Serialization, 3): what `XMLSerializer`
// answers and what `innerHTML` reads in an XML document. The tree keeps an
// element's name as it was written, so a namespace only has to be declared
// where nothing around it does.
import { Comment, Element, ProcessingInstruction, Text } from 'domhandler';
import type { AnyNode, ParentNode } from 'domhandler';

import { attributeEntries, attributeNamespaceOf, namespaceOf } from '../dom.js';
import { HTML_NS } from './xpath.js';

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
  'menuitem',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';

const escapeText = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttribute = (text: string): string =>
  escapeText(text)
    .replace(/"/g, '&quot;')
    .replace(/\t/g, '&#9;')
    .replace(/\n/g, '&#10;')
    .replace(/\r/g, '&#13;');

export interface XmlWriter {
  /** A doctype's name, public id and system id. */
  doctype(node: AnyNode): [string, string, string];
  /** Whether a text is a CDATA section. */
  cdata(node: Text): boolean;
}

export function serializeXml(root: AnyNode, writer: XmlWriter): string {
  let out = '';
  /** The next generated prefix's number (`ns1`, `ns2`, …). */
  let index = 1;
  const write = (
    node: AnyNode,
    inherited: string | null,
    map: PrefixMap,
  ): void => {
    if (node instanceof Text) {
      out += writer.cdata(node)
        ? `<![CDATA[${node.data}]]>`
        : escapeText(node.data);
    } else if (node instanceof Comment) out += `<!--${node.data}-->`;
    else if (node instanceof ProcessingInstruction) {
      if (node.name.startsWith('!')) {
        const [name, publicId, systemId] = writer.doctype(node);
        out += `<!DOCTYPE ${name}`;
        if (publicId) out += ` PUBLIC "${publicId}"`;
        if (systemId) out += `${publicId ? '' : ' SYSTEM'} "${systemId}"`;
        out += '>';
      } else out += `<?${node.name.slice(1)} ${node.data}?>`;
    } else if (node instanceof Element) element(node, inherited, map);
    else {
      for (const kid of (node as ParentNode).children ?? []) {
        write(kid, inherited, map);
      }
    }
  };
  /** A prefix for `namespace` that `map` binds, `preferred` where it binds
   *  that one, else the last bound (DOM Parsing 3.2.1.1.2, "retrieve a
   *  preferred prefix string"). */
  const preferredPrefix = (
    namespace: string | null,
    preferred: string | null,
    map: PrefixMap,
  ): string | null => {
    const candidates = map.get(namespace ?? '');
    if (!candidates?.length) return null;
    if (preferred !== null && candidates.includes(preferred)) return preferred;
    return candidates[candidates.length - 1];
  };
  /** A new prefix for `namespace`, bound in `map` (3.2.1.1.3). */
  const generated = (map: PrefixMap, namespace: string): string => {
    const prefix = `ns${index}`;
    index += 1;
    bind(map, namespace, prefix);
    return prefix;
  };
  const element = (
    el: Element,
    parentNamespace: string | null,
    outer: PrefixMap,
  ): void => {
    // DOM Parsing 3.2.1.1, "XML serialization of an Element"
    const map: PrefixMap = new Map(
      [...outer].map(([k, v]) => [k, v.slice()] as [string, string[]]),
    );
    const own = new Map<string, string>();
    let localDefault: string | null = null;
    for (const [key, value] of Object.entries(el.attribs)) {
      if (attributeNamespaceOf(el, key) !== XMLNS_NS) continue;
      if (key === 'xmlns') {
        localDefault = value;
        continue;
      }
      const prefix = key.slice(key.indexOf(':') + 1);
      if (value === XML_NS) continue;
      if (map.get(value)?.includes(prefix)) continue;
      bind(map, value, prefix);
      own.set(prefix, value);
    }
    let inherited = parentNamespace;
    const ns = namespaceOf(el) || null;
    const html = ns === HTML_NS;
    const name = el.name;
    // only an element in a namespace has a prefix: one `createElement`
    // made in no namespace has its whole name for its local name (DOM 4.9)
    const colon =
      el.namespace !== undefined && ns !== null ? name.indexOf(':') : -1;
    const prefix = colon < 0 ? null : name.slice(0, colon);
    const local = colon < 0 ? name : name.slice(colon + 1);
    let ignoreDefault = false;
    let qualified: string;
    let markup = '<';
    if (inherited === ns) {
      if (localDefault !== null) ignoreDefault = true;
      qualified = ns === XML_NS ? `xml:${local}` : local;
      markup += qualified;
    } else {
      const candidate = preferredPrefix(ns, prefix, map);
      if (candidate !== null) {
        qualified = `${candidate}:${local}`;
        if (localDefault !== null && localDefault !== XML_NS) {
          inherited = localDefault || null;
        }
        markup += qualified;
      } else if (prefix !== null) {
        const chosen = own.has(prefix) ? generated(map, ns ?? '') : prefix;
        if (chosen === prefix) bind(map, ns ?? '', prefix);
        qualified = `${chosen}:${local}`;
        markup += `${qualified} xmlns:${chosen}="${escapeAttribute(ns ?? '')}"`;
        if (localDefault !== null) inherited = localDefault || null;
      } else if (localDefault === null || localDefault !== (ns ?? '')) {
        ignoreDefault = true;
        qualified = local;
        inherited = ns;
        markup += `${qualified} xmlns="${escapeAttribute(ns ?? '')}"`;
      } else {
        qualified = local;
        inherited = ns;
        markup += qualified;
      }
    }
    // its attributes (3.2.1.1.1, "serialization of the attributes")
    // every one, those `attribs` cannot hold among them (`EXTRA_ATTRIBUTES`,
    // in `attributeEntries`), in their place in the list
    for (const [key, namespace, value] of attributeEntries(el)) {
      const at = key.indexOf(':');
      const attrPrefix = namespace === null || at < 0 ? null : key.slice(0, at);
      const attrLocal = namespace === null || at < 0 ? key : key.slice(at + 1);
      let candidate: string | null = null;
      if (namespace !== null) {
        candidate = preferredPrefix(namespace, attrPrefix, map);
        if (namespace === XMLNS_NS) {
          if (
            value === XML_NS ||
            (attrPrefix === null && ignoreDefault) ||
            (attrPrefix !== null && own.get(attrLocal) !== value)
          ) {
            continue;
          }
          candidate = attrPrefix === null ? null : 'xmlns';
        } else if (candidate === null) {
          candidate = generated(map, namespace);
          markup += ` xmlns:${candidate}="${escapeAttribute(namespace)}"`;
        }
      }
      markup += ` ${candidate !== null ? `${candidate}:` : ''}${attrLocal}="${escapeAttribute(value)}"`;
    }
    out += markup;
    if (!el.children.length) {
      if (html && VOID.has(local.toLowerCase())) out += ' />';
      else if (html) out += `></${qualified}>`;
      else out += '/>';
      return;
    }
    out += '>';
    for (const kid of el.children) write(kid, inherited, map);
    out += `</${qualified}>`;
  };
  write(root, null, new Map([[XML_NS, ['xml']]]));
  return out;
}

/** Each namespace's prefixes, in the order they were bound, the null
 *  namespace's under '' (DOM Parsing 3.2.1.1, the namespace prefix map). */
type PrefixMap = Map<string, string[]>;

const bind = (map: PrefixMap, namespace: string, prefix: string): void => {
  const list = map.get(namespace);
  if (list) list.push(prefix);
  else map.set(namespace, [prefix]);
};
