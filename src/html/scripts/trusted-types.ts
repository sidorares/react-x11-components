// Trusted Types as a page sees them (W3C Trusted Types): `trustedTypes`, the
// policies a page makes with it, and the three types they make.
//
// **This function is source text**, as `installDom` is (`dom.ts`): the
// engine hands it to the context through `Function.prototype.toString()`,
// so it closes over nothing.
//
// What is here is the API: a policy's callbacks run as the specification
// runs them, what they answer is kept where no page can change it, and a
// value is told apart by that alone (`isHTML` and its kin). A policy's
// name is held to the document's `trusted-types` directives, which the host
// asks of its policies and reports a violation of, as it does every other.
// What is not here yet is the other half, a sink that refuses a string under
// `require-trusted-types-for 'script'`: every sink still takes a string,
// and a Trusted value is the string it holds wherever one is set.

/** What `installDom` hands this. */
export interface TrustedTypesDeps {
  /** A bridge call: `csp`'s `tt` asks whether a policy may be made. */
  host(op: string, a?: unknown, b?: unknown, c?: unknown): unknown;
  /** Whether an attribute's name is one of an event handler's. */
  eventHandler(name: string): boolean;
  /** A `Sanitizer` of its own for one an insertion's options name, by a
   *  configuration, a preset or another: what a policy is handed, whose
   *  changes to it are its answer's and not the page's. */
  sanitizer(named: unknown): unknown;
}

export function installTrustedTypes(deps: TrustedTypesDeps) {
  'use strict';
  type Any = any;
  const TOKEN = Object.freeze(Object.create(null));
  const HTML_NS = 'http://www.w3.org/1999/xhtml';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
  const XLINK_NS = 'http://www.w3.org/1999/xlink';
  const lower = (s: string): string =>
    s.replace(/[A-Z]/g, (c) => c.toLowerCase());

  /** What each Trusted value holds, by the value: a page can read it and
   *  never change it. */
  const DATA = new WeakMap<object, { kind: string; data: string }>();
  const make = (kind: string, data: string, C: Any): Any => {
    const value = new C(TOKEN);
    DATA.set(value, { kind, data });
    return value;
  };
  const dataOf = (value: Any, kind: string): string => {
    const d = DATA.get(value);
    if (!d || d.kind !== kind) throw new TypeError('Illegal invocation');
    return d.data;
  };
  /** Whether a value is a template literal's strings, with no substitution
   *  (`fromLiteral`'s "is a template literal object"). */
  const literal = (strings: Any): boolean =>
    Array.isArray(strings) &&
    Object.isFrozen(strings) &&
    Array.isArray((strings as Any).raw) &&
    Object.isFrozen((strings as Any).raw) &&
    strings.length === 1;

  class TrustedHTML {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw new TypeError('Illegal constructor');
    }
    toString(): string {
      return dataOf(this, 'html');
    }
    toJSON(): string {
      return dataOf(this, 'html');
    }
    static fromLiteral(templateStringsArray: Any): Any {
      if (!literal(templateStringsArray)) {
        throw new TypeError(
          "Failed to execute 'fromLiteral' on 'TrustedHTML': The argument is not a template literal.",
        );
      }
      return make('html', String(templateStringsArray[0]), TrustedHTML);
    }
  }
  class TrustedScript {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw new TypeError('Illegal constructor');
    }
    toString(): string {
      return dataOf(this, 'script');
    }
    toJSON(): string {
      return dataOf(this, 'script');
    }
    static fromLiteral(templateStringsArray: Any): Any {
      if (!literal(templateStringsArray)) {
        throw new TypeError(
          "Failed to execute 'fromLiteral' on 'TrustedScript': The argument is not a template literal.",
        );
      }
      return make('script', String(templateStringsArray[0]), TrustedScript);
    }
  }
  class TrustedScriptURL {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw new TypeError('Illegal constructor');
    }
    toString(): string {
      return dataOf(this, 'url');
    }
    toJSON(): string {
      return dataOf(this, 'url');
    }
    static fromLiteral(templateStringsArray: Any): Any {
      if (!literal(templateStringsArray)) {
        throw new TypeError(
          "Failed to execute 'fromLiteral' on 'TrustedScriptURL': The argument is not a template literal.",
        );
      }
      return make('url', String(templateStringsArray[0]), TrustedScriptURL);
    }
  }

  /** What each `TrustedHTMLParserOptions` holds: the options a policy's
   *  `createParserOptions` answered, read as the dictionary they are. */
  const PARSER_OPTIONS = new WeakMap<object, Any>();
  class TrustedHTMLParserOptions {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw new TypeError('Illegal constructor');
    }
  }
  /** The options a policy is asked of: its own copy, with a `Sanitizer` of
   *  what they name for one. */
  const optionsGiven = (options: Any): Any => {
    const given: Any = {};
    if (options === undefined || options === null) return given;
    const { runScripts, sanitizer } = options;
    if (runScripts !== undefined) given.runScripts = !!runScripts;
    if (sanitizer !== undefined) given.sanitizer = deps.sanitizer(sanitizer);
    return given;
  };
  /** What a policy's `createParserOptions` answered, as the options an
   *  insertion takes: a dictionary, so anything but an object is none. */
  const parserOptionsFrom = (answer: Any, policy: string): Any => {
    if (
      answer === null ||
      (typeof answer !== 'object' && typeof answer !== 'function')
    ) {
      throw new TypeError(
        `Failed to execute 'createParserOptions' on 'TrustedTypePolicy': Policy ${policy}'s createParserOptions did not return a dictionary.`,
      );
    }
    const sanitizer = answer.sanitizer;
    const runScripts = !!answer.runScripts;
    return sanitizer === undefined ? { runScripts } : { sanitizer, runScripts };
  };

  /** Each policy's name and the callbacks its options named, read once. */
  const POLICIES = new WeakMap<object, Any>();
  const CREATE = [
    ['createHTML', 'html', TrustedHTML, 'TrustedHTML'],
    ['createScript', 'script', TrustedScript, 'TrustedScript'],
    ['createScriptURL', 'url', TrustedScriptURL, 'TrustedScriptURL'],
  ] as const;

  /** "Create a Trusted Type": what the policy's callback answers, as a
   *  string, the empty one for null or undefined. */
  const create = (
    policy: Any,
    member: string,
    kind: string,
    C: Any,
    value: Any,
    args: Any[],
  ): Any => {
    const p = POLICIES.get(policy);
    if (!p) throw new TypeError('Illegal invocation');
    const fn = p[member];
    if (fn === null || fn === undefined) {
      throw new TypeError(
        `Failed to execute '${member}' on 'TrustedTypePolicy': Policy ${p.name}'s TrustedTypePolicyOptions did not specify a '${member}' member.`,
      );
    }
    const answer = fn.call(undefined, String(value), ...args);
    return make(
      kind,
      answer === null || answer === undefined ? '' : String(answer),
      C,
    );
  };

  class TrustedTypePolicy {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw new TypeError('Illegal constructor');
    }
    get name(): string {
      const p = POLICIES.get(this);
      if (!p) throw new TypeError('Illegal invocation');
      return p.name;
    }
    createHTML(input: Any, ...args: Any[]): Any {
      return create(this, 'createHTML', 'html', TrustedHTML, input, args);
    }
    createScript(input: Any, ...args: Any[]): Any {
      return create(this, 'createScript', 'script', TrustedScript, input, args);
    }
    createScriptURL(input: Any, ...args: Any[]): Any {
      return create(
        this,
        'createScriptURL',
        'url',
        TrustedScriptURL,
        input,
        args,
      );
    }
    /** Options an HTML insertion takes vetted by this policy, which no
     *  default policy is asked of again where they are handed to one. */
    createParserOptions(options: Any = undefined, ...args: Any[]): Any {
      const p = POLICIES.get(this);
      if (!p) throw new TypeError('Illegal invocation');
      const fn = p.createParserOptions;
      if (fn === null || fn === undefined) {
        throw new TypeError(
          `Failed to execute 'createParserOptions' on 'TrustedTypePolicy': Policy ${p.name}'s TrustedTypePolicyOptions did not specify a 'createParserOptions' member.`,
        );
      }
      const answer = fn.call(undefined, optionsGiven(options), ...args);
      const value = new TrustedHTMLParserOptions(TOKEN);
      PARSER_OPTIONS.set(value, parserOptionsFrom(answer, p.name));
      return value;
    }
  }

  /** What each factory has made: a window has a factory of its own, whose
   *  policies and default policy are its own (Trusted Types, 3.4, the
   *  `TrustedTypePolicyFactory` of each global), with the types shared. */
  const STATE = new WeakMap<
    object,
    { created: string[]; defaultPolicy: Any }
  >();
  const stateOf = (factory: Any) => {
    const state = STATE.get(factory);
    if (!state) throw new TypeError('Illegal invocation');
    return state;
  };
  const EMPTY_HTML = make('html', '', TrustedHTML);
  const EMPTY_SCRIPT = make('script', '', TrustedScript);

  /** "Get Trusted Type data for attribute": the type an attribute of an
   *  element of a namespace is a sink for, or null. */
  const attributeType = (
    local: string,
    namespace: string,
    attribute: string,
    attributeNs: string | null,
  ): string | null => {
    if (
      attributeNs === null &&
      (namespace === HTML_NS ||
        namespace === SVG_NS ||
        namespace === MATHML_NS) &&
      attribute.startsWith('on') &&
      deps.eventHandler(attribute)
    ) {
      return 'TrustedScript';
    }
    if (namespace === HTML_NS && attributeNs === null) {
      if (local === 'iframe' && attribute === 'srcdoc') return 'TrustedHTML';
      if (local === 'script' && attribute === 'src') return 'TrustedScriptURL';
    }
    if (
      namespace === SVG_NS &&
      local === 'script' &&
      attribute === 'href' &&
      (attributeNs === null || attributeNs === XLINK_NS)
    ) {
      return 'TrustedScriptURL';
    }
    return null;
  };

  class TrustedTypePolicyFactory {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw new TypeError('Illegal constructor');
      STATE.set(this, { created: [], defaultPolicy: null });
    }
    createPolicy(policyName: Any, policyOptions: Any = undefined): Any {
      if (arguments.length === 0) {
        throw new TypeError(
          "Failed to execute 'createPolicy' on 'TrustedTypePolicyFactory': 1 argument required, but only 0 present.",
        );
      }
      const name = String(policyName);
      const state = stateOf(this);
      // the options, a dictionary, read in its members' order, each a
      // callback or nothing
      const options =
        policyOptions === undefined || policyOptions === null
          ? {}
          : policyOptions;
      if (typeof options !== 'object' && typeof options !== 'function') {
        throw new TypeError(
          "Failed to execute 'createPolicy' on 'TrustedTypePolicyFactory': The provided value is not of type 'TrustedTypePolicyOptions'.",
        );
      }
      const read: Any = { name };
      for (const [member] of CREATE) {
        const fn = options[member];
        if (fn !== undefined && fn !== null && typeof fn !== 'function') {
          throw new TypeError(
            `Failed to execute 'createPolicy' on 'TrustedTypePolicyFactory': The provided value for '${member}' is not a function.`,
          );
        }
        read[member] = fn ?? null;
      }
      {
        const fn = options.createParserOptions;
        if (fn !== undefined && fn !== null && typeof fn !== 'function') {
          throw new TypeError(
            "Failed to execute 'createPolicy' on 'TrustedTypePolicyFactory': The provided value for 'createParserOptions' is not a function.",
          );
        }
        read.createParserOptions = fn ?? null;
      }
      // the document's `trusted-types` directives, asked by the host
      // (Trusted Types, "Should Trusted Type policy creation be blocked by
      // Content Security Policy?")
      if (
        deps.host('csp', 'tt', name, JSON.stringify(state.created)) !== true
      ) {
        throw new TypeError(
          `Failed to execute 'createPolicy' on 'TrustedTypePolicyFactory': Policy "${name}" disallowed.`,
        );
      }
      if (name === 'default' && state.defaultPolicy) {
        throw new TypeError(
          "Failed to execute 'createPolicy' on 'TrustedTypePolicyFactory': Policy \"default\" already exists.",
        );
      }
      const policy = new TrustedTypePolicy(TOKEN);
      POLICIES.set(policy, read);
      state.created.push(name);
      if (name === 'default') state.defaultPolicy = policy;
      return policy;
    }
    isHTML(value: Any): boolean {
      stateOf(this);
      return DATA.get(value)?.kind === 'html';
    }
    isScript(value: Any): boolean {
      stateOf(this);
      return DATA.get(value)?.kind === 'script';
    }
    isScriptURL(value: Any): boolean {
      stateOf(this);
      return DATA.get(value)?.kind === 'url';
    }
    get emptyHTML(): Any {
      return EMPTY_HTML;
    }
    get emptyScript(): Any {
      return EMPTY_SCRIPT;
    }
    getAttributeType(
      tagName: Any,
      attribute: Any,
      elementNs: Any = '',
      attrNs: Any = '',
    ): string | null {
      const ns =
        elementNs === null || String(elementNs) === ''
          ? HTML_NS
          : String(elementNs);
      const attributeNs =
        attrNs === null || String(attrNs) === '' ? null : String(attrNs);
      return attributeType(
        lower(String(tagName)),
        ns,
        lower(String(attribute)),
        attributeNs,
      );
    }
    getPropertyType(
      tagName: Any,
      property: Any,
      elementNs: Any = '',
    ): string | null {
      const local = lower(String(tagName));
      const ns =
        elementNs === null || String(elementNs) === ''
          ? HTML_NS
          : String(elementNs);
      const name = String(property);
      if (ns === HTML_NS) {
        if (local === 'iframe' && name === 'srcdoc') return 'TrustedHTML';
        if (local === 'script') {
          if (name === 'src') return 'TrustedScriptURL';
          if (
            name === 'text' ||
            name === 'innerText' ||
            name === 'textContent'
          ) {
            return 'TrustedScript';
          }
        }
      }
      if (name === 'innerHTML' || name === 'outerHTML') return 'TrustedHTML';
      return null;
    }
    get defaultPolicy(): Any {
      return stateOf(this).defaultPolicy;
    }
  }

  // what Web IDL makes of an interface's members: enumerable, and a class
  // string of its own
  for (const C of [
    TrustedHTML,
    TrustedScript,
    TrustedScriptURL,
    TrustedHTMLParserOptions,
    TrustedTypePolicy,
    TrustedTypePolicyFactory,
  ] as Any[]) {
    for (const on of [C.prototype, C]) {
      for (const key of Object.getOwnPropertyNames(on)) {
        if (['constructor', 'prototype', 'length', 'name'].includes(key))
          continue;
        const d = Object.getOwnPropertyDescriptor(on, key) as Any;
        Object.defineProperty(on, key, { ...d, enumerable: true });
      }
    }
    Object.defineProperty(C.prototype, Symbol.toStringTag, {
      value: C.name,
      configurable: true,
    });
  }

  /** Whether the document's policies require Trusted Types of the sinks
   *  that take script, as the host says it (`t`). */
  let required = false;
  const KINDS: Record<string, [string, string]> = {
    TrustedHTML: ['html', 'createHTML'],
    TrustedScript: ['script', 'createScript'],
    TrustedScriptURL: ['url', 'createScriptURL'],
  };
  /**
   * What a sink is handed, as the string it takes (Trusted Types, "Get
   * Trusted Type compliant string"): a value of the type the sink takes is
   * its string; anything else is its string where nothing requires Trusted
   * Types, and else what the default policy makes of it, which is handed
   * the type and the sink's name. Where that is nothing, the host is told,
   * and an enforced policy makes it a `TypeError`. `known` is the host's
   * word that Trusted Types are required, which it may give before this
   * realm has heard of the policy that requires them.
   */
  const comply = (
    value: Any,
    type: string,
    sink: string,
    known = false,
  ): string => {
    const [kind, member] = KINDS[type];
    const held = DATA.get(value);
    if (held && held.kind === kind) return held.data;
    const text = String(value);
    if (!required && !known) return text;
    const own = stateOf(factory).defaultPolicy;
    const p = own ? POLICIES.get(own) : null;
    const fn = p?.[member];
    if (fn) {
      const answer = fn.call(undefined, text, type, sink);
      if (answer !== null && answer !== undefined) return String(answer);
    }
    if (deps.host('csp', 'ttSink', sink, text) !== true) {
      throw new TypeError(
        `${sink}: This document requires '${type}' assignment.`,
      );
    }
    return text;
  };
  /**
   * The options an `…HTMLUnsafe` insertion parses with, and whether they
   * were vetted (the parser options proposal of Trusted Types, its "get
   * Trusted Type compliant parser options"): a `TrustedHTMLParserOptions`'s
   * own; where nothing requires Trusted Types, the options as they are;
   * else what the default policy's `createParserOptions` makes of them,
   * handed the type and the sink's name, and with none, the options as
   * they are where they ask for nothing a policy vets — no sanitizer but an
   * empty configuration, no scripts run — and where they do the host is told,
   * and an enforced policy makes it a `TypeError`. Vetted options vet the
   * markup with them: no `createHTML` is asked of it.
   */
  const parserOptions = (
    options: Any,
    sink: string,
    /** Whether the insertion runs scripts where its options say so. */
    runs = true,
    /** Whether its markup comes as a stream, which nothing vets after. */
    streams = false,
  ): { options: Any; vetted: boolean } => {
    if (options !== null && typeof options === 'object') {
      const held = PARSER_OPTIONS.get(options);
      if (held) return { options: held, vetted: true };
    }
    if (!required) return { options, vetted: false };
    const own = stateOf(factory).defaultPolicy;
    const p = own ? POLICIES.get(own) : null;
    const fn = p?.createParserOptions;
    if (fn) {
      const given: Any = optionsGiven(options);
      given.runScripts = runs && !!given.runScripts;
      const answer = fn.call(
        undefined,
        given,
        'TrustedHTMLParserOptions',
        sink,
      );
      if (
        (answer === null || answer === undefined) &&
        deps.host('csp', 'ttSink', sink, '') === true
      ) {
        return { options, vetted: false };
      }
      return { options: parserOptionsFrom(answer, p.name), vetted: true };
    }
    const asksToSanitize = (sanitizer: Any): boolean => {
      if (sanitizer === null || typeof sanitizer !== 'object') {
        return sanitizer !== undefined;
      }
      for (const member in sanitizer) {
        if (sanitizer[member] !== undefined) return true;
      }
      return false;
    };
    const asks =
      streams ||
      (options !== undefined &&
        options !== null &&
        typeof options === 'object' &&
        (asksToSanitize(options.sanitizer) || (runs && !!options.runScripts)));
    if (asks && deps.host('csp', 'ttSink', sink, '') !== true) {
      throw new TypeError(
        `${sink}: This document requires 'TrustedHTMLParserOptions'${streams ? '' : ' for options that sanitize or run scripts'}.`,
      );
    }
    return { options, vetted: false };
  };
  /**
   * A navigation to a `javascript:` URL, as the document's policies let it
   * run (Trusted Types, "Process a navigation to a javascript: URL", its
   * pre-navigation check): where nothing requires Trusted Types the URL as
   * it is; else the script after its scheme handed to the default policy
   * under the sink "Location href", and the URL of what it answers where
   * that parses. Where there is no answer — no policy, one that throws or
   * answers null, an answer that is no URL — a violation is told, and an
   * enforced policy keeps the script from running: null. A policy that
   * only reports lets the URL run as it was.
   */
  const javascriptUrl = (url: string): string | null => {
    if (!required) return url;
    const source = url.replace(/^javascript:/i, '');
    const own = stateOf(factory).defaultPolicy;
    const p = own ? POLICIES.get(own) : null;
    const fn = p?.createScript;
    if (fn) {
      let answer: Any = null;
      try {
        answer = fn.call(undefined, source, 'TrustedScript', 'Location href');
      } catch {}
      if (answer !== null && answer !== undefined) {
        const next = `javascript:${String(answer)}`;
        let parses = true;
        try {
          new (globalThis as Any).URL(next);
        } catch {
          parses = false;
        }
        if (parses) return next;
      }
    }
    return deps.host('csp', 'ttSink', 'Location href', source) === true
      ? url
      : null;
  };
  /** The type an attribute of an element is a sink for, and the sink's
   *  name, or null (`attributeType`). */
  const sinkOfAttribute = (
    local: string,
    namespace: string,
    attribute: string,
    attributeNs: string | null,
  ): [string, string] | null => {
    // the local name as it is kept, compared as written (Trusted Types,
    // "get Trusted Type data for attribute"): `setAttribute` lowercased an
    // HTML element's already, and `setAttributeNS` writes it as it is
    const type = attributeType(local, namespace, attribute, attributeNs);
    if (!type) return null;
    // named by the interface the attribute is a sink of, whatever class of
    // a page's the element is
    return [
      type,
      type === 'TrustedScript'
        ? `Element ${attribute}`
        : type === 'TrustedHTML'
          ? `HTMLIFrameElement ${attribute}`
          : `${namespace === SVG_NS ? 'SVG' : 'HTML'}ScriptElement ${attribute}`,
    ];
  };

  const factory = new TrustedTypePolicyFactory(TOKEN);
  return {
    /** A factory of another window's, a frame's in this realm, sharing
     *  the types and keeping its own policies. */
    newFactory: (): Any => new TrustedTypePolicyFactory(TOKEN),
    comply,
    parserOptions,
    /** The string of a TrustedHTML, or of anything else, unchecked: what
     *  vetted parser options take markup as. */
    htmlString: (value: Any): string => {
      const held = DATA.get(value);
      return held?.kind === 'html' ? held.data : String(value);
    },
    javascriptUrl,
    sinkOfAttribute,
    isHTML: (value: Any): boolean => DATA.get(value)?.kind === 'html',
    /** The string of a value of a type, or undefined for any other. */
    dataOfType: (value: Any, type: string): string | undefined => {
      const held = DATA.get(value);
      return held && held.kind === KINDS[type][0] ? held.data : undefined;
    },
    /** Whether a value is one a policy made, of any of the three types. */
    isTrusted: (value: Any): boolean => DATA.has(value),
    /** A TrustedScript's string, or undefined for anything else. */
    scriptData: (value: Any): string | undefined => {
      const held = DATA.get(value);
      return held?.kind === 'script' ? held.data : undefined;
    },
    get required(): boolean {
      return required;
    },
    policyChanged(said: string): void {
      if (said.includes('t')) required = true;
    },
    interfaces: {
      TrustedHTML,
      TrustedHTMLParserOptions,
      TrustedScript,
      TrustedScriptURL,
      TrustedTypePolicy,
      TrustedTypePolicyFactory,
    },
    factory,
  };
}
