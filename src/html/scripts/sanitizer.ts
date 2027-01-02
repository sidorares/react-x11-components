// The HTML Sanitizer API as a page sees it (HTML 8.6): `Sanitizer`, its
// configuration made canonical and checked, its modifier methods, and what
// `setHTML`, `setHTMLUnsafe` and `parseHTML` make of their options.
//
// **This function is source text**, as `installDom` is (`dom.ts`): the
// engine hands it to the context through `Function.prototype.toString()`,
// so it closes over nothing.
//
// What a configuration does to a tree is the host's (`../sanitize.ts`): the
// configuration crosses as JSON, canonical, valid and, for a safe method,
// rid of what is unsafe, and the host sanitizes what it parsed before any of
// it goes into the document.

/** What `installDom` hands this. */
export interface SanitizerDeps {
  /** The names of the event handler content attributes, which
   *  `removeUnsafe` removes. */
  eventHandlers(): string[];
}

export function installSanitizer(deps: SanitizerDeps) {
  'use strict';
  type Any = any;
  type Name = { name: string; namespace: string | null };
  const HTML_NS = 'http://www.w3.org/1999/xhtml';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';

  /** The built-in safe default configuration (HTML 8.6.5), written short:
   *  `h:`, `s:` and `m:` the three namespaces, and after `=` the element's
   *  own attributes. */
  const DEFAULT_ELEMENTS =
    'm:a=href,hreflang,type m:math m:merror m:mfrac m:mi m:mmultiscripts m:mn m:mo=fence,form,largeop,lspace,maxsize,minsize,movablelimits,rspace,separator,stretchy,symmetric m:mover=accent m:mpadded=depth,height,lspace,voffset,width m:mphantom m:mprescripts m:mroot m:mrow m:ms m:mspace=depth,height,width m:msqrt m:mstyle m:msub m:msubsup m:msup m:mtable m:mtd=columnspan,rowspan m:mtext m:mtr m:munder=accentunder m:munderover=accent,accentunder m:semantics h:a=href,hreflang,type h:abbr h:address h:article h:aside h:b h:bdi h:bdo h:blockquote=cite h:body h:br h:caption h:cite h:code h:col=span h:colgroup=span h:data=value h:dd h:del=cite,datetime h:dfn h:div h:dl h:dt h:em h:figcaption h:figure h:footer h:h1 h:h2 h:h3 h:h4 h:h5 h:h6 h:head h:header h:hgroup h:hr h:html h:i h:ins=cite,datetime h:kbd h:li=value h:main h:mark h:menu h:nav h:ol=reversed,start,type h:p h:pre h:q h:rp h:rt h:ruby h:s h:samp h:search h:section h:small h:span h:strong h:sub h:sup h:table h:tbody h:td=colspan,headers,rowspan h:tfoot h:th=abbr,colspan,headers,rowspan,scope h:thead h:time=datetime h:title h:tr h:u h:ul h:var h:wbr s:a=href,hreflang,type s:circle=cx,cy,pathLength,r s:defs s:desc s:ellipse=cx,cy,pathLength,rx,ry s:foreignObject=height,width,x,y s:g s:line=pathLength,x1,x2,y1,y2 s:marker=markerHeight,markerUnits,markerWidth,orient,preserveAspectRatio,refX,refY,viewBox s:metadata s:path=d,pathLength s:polygon=pathLength,points s:polyline=pathLength,points s:rect=height,pathLength,rx,ry,width,x,y s:svg=height,preserveAspectRatio,viewBox,width,x,y s:text=dx,dy,lengthAdjust,rotate,textLength,x,y s:textPath=lengthAdjust,method,path,side,spacing,startOffset,textLength s:title s:tspan=dx,dy,lengthAdjust,rotate,textLength,x,y';
  const DEFAULT_ATTRIBUTES =
    'alignment-baseline baseline-shift clip-path clip-rule color color-interpolation cursor dir direction display displaystyle dominant-baseline fill fill-opacity fill-rule font-family font-size font-size-adjust font-stretch font-style font-variant font-weight lang letter-spacing marker-end marker-mid marker-start mathbackground mathcolor mathsize opacity paint-order pointer-events scriptlevel shape-rendering stop-color stop-opacity stroke stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-overflow text-rendering title transform transform-origin unicode-bidi vector-effect visibility white-space word-spacing writing-mode';
  const SPACES: Record<string, string> = {
    h: HTML_NS,
    s: SVG_NS,
    m: MATHML_NS,
  };
  const builtInDefault = (): Any => ({
    elements: DEFAULT_ELEMENTS.split(' ').map((item) => {
      const [name, attrs] = item.slice(2).split('=');
      return {
        name,
        namespace: SPACES[item[0]],
        attributes: attrs
          ? attrs.split(',').map((a) => ({ name: a, namespace: null }))
          : [],
      };
    }),
    processingInstructions: [],
    attributes: DEFAULT_ATTRIBUTES.split(' ').map((a) => ({
      name: a,
      namespace: null,
    })),
    comments: false,
    dataAttributes: false,
    javascriptURLs: false,
  });
  /** The built-in safe baseline's elements (HTML 8.6.5): those categorized
   *  unsafe, the obsolete `frame`, and SVG's `script` and `use`. */
  const BASELINE_REMOVE: Name[] = [
    ['base', HTML_NS],
    ['embed', HTML_NS],
    ['frame', HTML_NS],
    ['iframe', HTML_NS],
    ['object', HTML_NS],
    ['script', HTML_NS],
    ['script', SVG_NS],
    ['use', SVG_NS],
  ].map(([name, namespace]) => ({ name, namespace }));
  /** The built-in non-replaceable elements. */
  const NON_REPLACEABLE: Name[] = [
    { name: 'html', namespace: HTML_NS },
    { name: 'svg', namespace: SVG_NS },
    { name: 'math', namespace: MATHML_NS },
  ];

  // --- Web IDL: what a page hands in, converted ---------------------------

  const fail = (what: string): never => {
    throw new TypeError(`Failed to execute on 'Sanitizer': ${what}`);
  };
  const isObject = (v: Any): boolean =>
    (typeof v === 'object' && v !== null) || typeof v === 'function';
  /** A sequence: anything iterable, as Web IDL reads one. */
  const sequence = (v: Any, what: string): Any[] => {
    if (!isObject(v) || typeof v[Symbol.iterator] !== 'function') {
      fail(`The provided value for '${what}' is not a sequence.`);
    }
    return Array.from(v);
  };
  /** `(DOMString or <dictionary>)`: an object, null or undefined is the
   *  dictionary, anything else a string. */
  const nameItem = (
    v: Any,
    defaultNs: string | null,
    withAttributes: boolean,
  ): Any => {
    if (!isObject(v) && v !== null && v !== undefined) {
      return { name: String(v), namespace: defaultNs };
    }
    const d = v ?? {};
    // the members in Web IDL's order: lexicographic, a base's first
    const nsRaw = d.namespace;
    const nameRaw = d.name;
    if (nameRaw === undefined) fail("Required member 'name' is undefined.");
    const out: Any = {
      name: String(nameRaw),
      namespace:
        nsRaw === undefined ? defaultNs : nsRaw === null ? null : String(nsRaw),
    };
    if (out.namespace === '') out.namespace = null;
    if (withAttributes) {
      if (d.attributes !== undefined) {
        out.attributes = sequence(d.attributes, 'attributes').map((a) =>
          nameItem(a, null, false),
        );
      }
      if (d.removeAttributes !== undefined) {
        out.removeAttributes = sequence(
          d.removeAttributes,
          'removeAttributes',
        ).map((a) => nameItem(a, null, false));
      }
    }
    return out;
  };
  const piItem = (v: Any): Any => {
    if (!isObject(v) && v !== null && v !== undefined) {
      return { target: String(v) };
    }
    const target = (v ?? {}).target;
    if (target === undefined) fail("Required member 'target' is undefined.");
    return { target: String(target) };
  };
  /** A `SanitizerConfig`, converted: each member that is there, made
   *  canonical as it is read (the items' canonical forms). */
  const readConfig = (v: Any): Any => {
    if (v !== null && v !== undefined && !isObject(v)) {
      fail("The provided value is not of type 'SanitizerConfig'.");
    }
    const d = v ?? {};
    const out: Any = {};
    const list = (key: string, item: (x: Any) => Any): void => {
      const raw = d[key];
      if (raw !== undefined) out[key] = sequence(raw, key).map(item);
    };
    const bool = (key: string): void => {
      const raw = d[key];
      if (raw !== undefined) out[key] = !!raw;
    };
    list('attributes', (x) => nameItem(x, null, false));
    bool('comments');
    bool('dataAttributes');
    list('elements', (x) => nameItem(x, HTML_NS, true));
    bool('javascriptURLs');
    list('processingInstructions', piItem);
    list('removeAttributes', (x) => nameItem(x, null, false));
    list('removeElements', (x) => nameItem(x, HTML_NS, false));
    list('removeProcessingInstructions', piItem);
    list('replaceWithChildrenElements', (x) => nameItem(x, HTML_NS, false));
    return out;
  };

  // --- the configuration ---------------------------------------------------

  const same = (a: Name, b: Name): boolean =>
    a.name === b.name && a.namespace === b.namespace;
  const has = (list: Name[] | undefined, item: Name): boolean =>
    !!list?.some((x) => same(x, item));
  /** Takes an item out of a list, saying whether it was there. */
  const drop = (list: Name[] | undefined, item: Name): boolean => {
    if (!list) return false;
    let removed = false;
    for (let i = list.length - 1; i >= 0; i--) {
      if (same(list[i], item)) {
        list.splice(i, 1);
        removed = true;
      }
    }
    return removed;
  };
  const dupes = (list: Name[] | undefined): boolean =>
    !!list?.some((x, i) => list.findIndex((y) => same(x, y)) !== i);
  const dupeTargets = (list: Any[] | undefined): boolean =>
    !!list?.some(
      (x, i) => list.findIndex((y: Any) => y.target === x.target) !== i,
    );
  const meets = (a: Name[] | undefined, b: Name[] | undefined): boolean =>
    !!a?.some((x) => has(b, x));
  const isData = (a: Name): boolean =>
    a.namespace === null && a.name.startsWith('data-');

  /** "Canonicalize the configuration" (HTML 8.6.4), on one already read. */
  const canonicalize = (c: Any, permissive: boolean): void => {
    if (!c.elements && !c.removeElements) c.removeElements = [];
    if (!c.attributes && !c.removeAttributes) c.removeAttributes = [];
    if (!c.processingInstructions && !c.removeProcessingInstructions) {
      if (permissive) c.removeProcessingInstructions = [];
      else c.processingInstructions = [];
    }
    if (c.elements) {
      for (const e of c.elements) {
        if (!e.attributes && !e.removeAttributes) e.removeAttributes = [];
      }
    }
    if (c.comments === undefined) c.comments = permissive;
    if (c.attributes && c.dataAttributes === undefined) {
      c.dataAttributes = permissive;
    }
    if (c.javascriptURLs === undefined) c.javascriptURLs = permissive;
  };

  /** "Is valid" (HTML 8.6.4). */
  const valid = (c: Any): boolean => {
    if (c.elements && c.removeElements) return false;
    if (c.processingInstructions && c.removeProcessingInstructions) {
      return false;
    }
    if (c.attributes && c.removeAttributes) return false;
    if (c.elements ? dupes(c.elements) : dupes(c.removeElements)) return false;
    if (dupes(c.replaceWithChildrenElements)) return false;
    if (
      c.processingInstructions
        ? dupeTargets(c.processingInstructions)
        : dupeTargets(c.removeProcessingInstructions)
    ) {
      return false;
    }
    if (c.attributes ? dupes(c.attributes) : dupes(c.removeAttributes)) {
      return false;
    }
    if (c.replaceWithChildrenElements) {
      if (meets(c.replaceWithChildrenElements, NON_REPLACEABLE)) return false;
      if (
        c.elements
          ? meets(c.elements, c.replaceWithChildrenElements)
          : meets(c.removeElements, c.replaceWithChildrenElements)
      ) {
        return false;
      }
    }
    if (c.attributes) {
      for (const e of c.elements ?? []) {
        if (dupes(e.attributes) || dupes(e.removeAttributes)) return false;
        if (meets(c.attributes, e.attributes)) return false;
        if (
          (e.removeAttributes ?? []).some((a: Name) => !has(c.attributes, a))
        ) {
          return false;
        }
        if (c.dataAttributes && (e.attributes ?? []).some(isData)) {
          return false;
        }
      }
      if (c.dataAttributes && c.attributes.some(isData)) return false;
    } else {
      for (const e of c.elements ?? []) {
        if (e.attributes && e.removeAttributes) return false;
        if (dupes(e.attributes) || dupes(e.removeAttributes)) return false;
        if (meets(c.removeAttributes, e.attributes)) return false;
        if (meets(c.removeAttributes, e.removeAttributes)) return false;
      }
      if (c.dataAttributes !== undefined) return false;
    }
    return true;
  };

  /** A configuration read, made canonical and checked ("configure a
   *  Sanitizer"), or a `TypeError`. */
  const configure = (raw: Any, permissive: boolean, from: string): Any => {
    const c = readConfig(raw);
    canonicalize(c, permissive);
    if (!valid(c)) {
      throw new TypeError(
        `Failed to ${from}: The provided configuration is not valid.`,
      );
    }
    return c;
  };

  const copy = (c: Any): Any => JSON.parse(JSON.stringify(c));

  /** "Remove an element from a SanitizerConfig". */
  const removeElementFrom = (c: Any, element: Name): boolean => {
    const modified = drop(c.replaceWithChildrenElements, element);
    if (c.elements) {
      return drop(c.elements, element) || modified;
    }
    if (has(c.removeElements, element)) return modified;
    c.removeElements.push(element);
    return true;
  };
  /** "Remove an attribute from a SanitizerConfig". */
  const removeAttributeFrom = (c: Any, attribute: Name): boolean => {
    if (c.attributes) {
      let modified = drop(c.attributes, attribute);
      for (const e of c.elements ?? []) {
        if (drop(e.attributes, attribute)) modified = true;
        drop(e.removeAttributes, attribute);
      }
      return modified;
    }
    if (has(c.removeAttributes, attribute)) return false;
    for (const e of c.elements ?? []) {
      drop(e.attributes, attribute);
      drop(e.removeAttributes, attribute);
    }
    c.removeAttributes.push(attribute);
    return true;
  };
  /** "Remove unsafe" (HTML 8.6.4). */
  const removeUnsafeFrom = (c: Any): boolean => {
    let result = false;
    for (const e of BASELINE_REMOVE) {
      if (removeElementFrom(c, { ...e })) result = true;
    }
    for (const name of deps.eventHandlers()) {
      if (removeAttributeFrom(c, { name, namespace: null })) result = true;
    }
    if (c.javascriptURLs) {
      c.javascriptURLs = false;
      result = true;
    }
    return result;
  };

  /** "Compare sanitizer items". */
  const before = (a: Name, b: Name): number => {
    if (a.namespace !== b.namespace) {
      if (a.namespace === null) return -1;
      if (b.namespace === null) return 1;
      return a.namespace < b.namespace ? -1 : 1;
    }
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  };
  const byTarget = (a: Any, b: Any): number =>
    a.target < b.target ? -1 : a.target > b.target ? 1 : 0;

  // --- Sanitizer -------------------------------------------------------------

  const CONFIGS = new WeakMap<object, Any>();
  const configOf = (s: Any): Any => {
    const c = CONFIGS.get(s);
    if (!c) throw new TypeError('Illegal invocation');
    return c;
  };
  const isString = (v: Any): boolean => typeof v === 'string';

  class Sanitizer {
    constructor(configuration: Any = 'default') {
      if (!isObject(configuration) && configuration !== null) {
        const preset = String(configuration);
        if (preset !== 'default') {
          throw new TypeError(
            `Failed to construct 'Sanitizer': The provided value '${preset}' is not a valid enum value of type SanitizerPresets.`,
          );
        }
        CONFIGS.set(
          this,
          configure(builtInDefault(), true, "construct 'Sanitizer'"),
        );
        return;
      }
      CONFIGS.set(
        this,
        configure(configuration, true, "construct 'Sanitizer'"),
      );
    }
    get(): Any {
      const c = copy(configOf(this));
      if (c.elements) {
        for (const e of c.elements) {
          e.attributes?.sort(before);
          e.removeAttributes?.sort(before);
        }
        c.elements.sort(before);
      } else {
        c.removeElements.sort(before);
      }
      c.replaceWithChildrenElements?.sort(before);
      if (c.processingInstructions) c.processingInstructions.sort(byTarget);
      else c.removeProcessingInstructions.sort(byTarget);
      if (c.attributes) c.attributes.sort(before);
      else c.removeAttributes.sort(before);
      return c;
    }
    allowElement(element: Any): boolean {
      const c = configOf(this);
      const e = nameItem(element, HTML_NS, true);
      if (!e.attributes && !e.removeAttributes) e.removeAttributes = [];
      if (c.elements) {
        const modified = drop(c.replaceWithChildrenElements, e);
        if (c.attributes) {
          if (e.attributes) {
            e.attributes = unique(e.attributes).filter(
              (a: Name) =>
                !has(c.attributes, a) && !(c.dataAttributes && isData(a)),
            );
          }
          if (e.removeAttributes) {
            e.removeAttributes = unique(e.removeAttributes).filter((a: Name) =>
              has(c.attributes, a),
            );
          }
        } else {
          if (e.attributes) {
            e.attributes = unique(e.attributes).filter(
              (a: Name) => !has(e.removeAttributes, a),
            );
            delete e.removeAttributes;
            e.attributes = e.attributes.filter(
              (a: Name) => !has(c.removeAttributes, a),
            );
          }
          if (e.removeAttributes) {
            e.removeAttributes = unique(e.removeAttributes).filter(
              (a: Name) => !has(c.removeAttributes, a),
            );
          }
        }
        const at = c.elements.findIndex((x: Name) => same(x, e));
        if (at < 0) {
          c.elements.push(e);
          return true;
        }
        if (JSON.stringify(c.elements[at]) === JSON.stringify(e)) {
          return modified;
        }
        c.elements.splice(at, 1);
        c.elements.push(e);
        return true;
      }
      if (e.attributes || (e.removeAttributes ?? []).length) return false;
      const modified = drop(c.replaceWithChildrenElements, e);
      if (!has(c.removeElements, e)) return modified;
      drop(c.removeElements, e);
      return true;
    }
    removeElement(element: Any): boolean {
      return removeElementFrom(
        configOf(this),
        nameItem(element, HTML_NS, false),
      );
    }
    replaceElementWithChildren(element: Any): boolean {
      const c = configOf(this);
      const e = nameItem(element, HTML_NS, false);
      if (has(NON_REPLACEABLE, e)) return false;
      let modified = drop(c.elements, e);
      if (drop(c.removeElements, e)) modified = true;
      if (!has(c.replaceWithChildrenElements, e)) {
        (c.replaceWithChildrenElements ??= []).push(e);
        return true;
      }
      return modified;
    }
    allowProcessingInstruction(pi: Any): boolean {
      const c = configOf(this);
      const p = piItem(pi);
      const at = (list: Any[]): number =>
        list.findIndex((x: Any) => x.target === p.target);
      if (c.processingInstructions) {
        if (at(c.processingInstructions) >= 0) return false;
        c.processingInstructions.push(p);
        return true;
      }
      const i = at(c.removeProcessingInstructions);
      if (i < 0) return false;
      c.removeProcessingInstructions.splice(i, 1);
      return true;
    }
    removeProcessingInstruction(pi: Any): boolean {
      const c = configOf(this);
      const p = piItem(pi);
      const at = (list: Any[]): number =>
        list.findIndex((x: Any) => x.target === p.target);
      if (c.processingInstructions) {
        const i = at(c.processingInstructions);
        if (i < 0) return false;
        c.processingInstructions.splice(i, 1);
        return true;
      }
      if (at(c.removeProcessingInstructions) >= 0) return false;
      c.removeProcessingInstructions.push(p);
      return true;
    }
    allowAttribute(attribute: Any): boolean {
      const c = configOf(this);
      const a = nameItem(attribute, null, false);
      if (c.attributes) {
        if (c.dataAttributes && isData(a)) return false;
        if (has(c.attributes, a)) return false;
        for (const e of c.elements ?? []) drop(e.attributes, a);
        c.attributes.push(a);
        return true;
      }
      if (!has(c.removeAttributes, a)) return false;
      drop(c.removeAttributes, a);
      return true;
    }
    removeAttribute(attribute: Any): boolean {
      return removeAttributeFrom(
        configOf(this),
        nameItem(attribute, null, false),
      );
    }
    setComments(allow: Any): boolean {
      const c = configOf(this);
      const v = !!allow;
      if (c.comments === v) return false;
      c.comments = v;
      return true;
    }
    setDataAttributes(allow: Any): boolean {
      const c = configOf(this);
      const v = !!allow;
      if (!c.attributes) return false;
      if (c.dataAttributes === v) return false;
      if (v) {
        for (const e of c.elements ?? []) {
          if (e.attributes)
            e.attributes = e.attributes.filter((a: Name) => !isData(a));
        }
        c.attributes = c.attributes.filter((a: Name) => !isData(a));
      }
      c.dataAttributes = v;
      return true;
    }
    setJavascriptURLs(allow: Any): boolean {
      const c = configOf(this);
      const v = !!allow;
      if (c.javascriptURLs === v) return false;
      c.javascriptURLs = v;
      return true;
    }
    removeUnsafe(): boolean {
      return removeUnsafeFrom(configOf(this));
    }
  }
  const unique = (list: Name[]): Name[] =>
    list.filter((x, i) => list.findIndex((y) => same(x, y)) === i);
  for (const key of Object.getOwnPropertyNames(Sanitizer.prototype)) {
    if (key === 'constructor') continue;
    const d = Object.getOwnPropertyDescriptor(Sanitizer.prototype, key) as Any;
    Object.defineProperty(Sanitizer.prototype, key, { ...d, enumerable: true });
  }
  Object.defineProperty(Sanitizer.prototype, Symbol.toStringTag, {
    value: 'Sanitizer',
    configurable: true,
  });

  /**
   * "Get a sanitizer config from options" (HTML 8.6.3): what a method's
   * options say, as JSON for the host, or null for none. `safe` is
   * `setHTML`'s and `parseHTML`'s, which take the default where no
   * sanitizer is named and remove what is unsafe from whatever is; the
   * unsafe methods take a sanitizer only where one is named.
   */
  const fromOptions = (
    options: Any,
    safe: boolean,
    from: string,
  ): string | null => {
    if (options !== undefined && options !== null && !isObject(options)) {
      throw new TypeError(
        `Failed to execute '${from}': The provided value is not of type 'SetHTMLOptions'.`,
      );
    }
    const input = options?.sanitizer;
    let c: Any;
    if (input === undefined) {
      if (!safe) return null;
      c = configure(builtInDefault(), false, `execute '${from}'`);
    } else if (isObject(input) && CONFIGS.has(input)) {
      c = configure(copy(CONFIGS.get(input)), !safe, `execute '${from}'`);
    } else if (isObject(input) || input === null) {
      c = configure(input, !safe, `execute '${from}'`);
    } else {
      if (!isString(input) && String(input) !== 'default') {
        throw new TypeError(
          `Failed to execute '${from}': The provided value is not a valid enum value of type SanitizerPresets.`,
        );
      }
      if (String(input) !== 'default') {
        throw new TypeError(
          `Failed to execute '${from}': The provided value '${String(input)}' is not a valid enum value of type SanitizerPresets.`,
        );
      }
      c = configure(builtInDefault(), !safe, `execute '${from}'`);
    }
    if (safe) removeUnsafeFrom(c);
    return JSON.stringify(c);
  };

  /** A configuration, as JSON, with what is unsafe removed: of everything,
   *  where there is none. */
  const withoutUnsafe = (json: string | null): string => {
    const c =
      json === null
        ? configure({}, true, "execute 'removeUnsafe'")
        : JSON.parse(json);
    removeUnsafeFrom(c);
    return JSON.stringify(c);
  };

  return { Sanitizer, fromOptions, withoutUnsafe };
}
