// A speculative parse (HTML 13.2.7): while the parse waits at a script that
// blocks it, what it has yet to read is read ahead of it for what it names,
// so that a document's images, sheets and scripts are on their way before the
// parse gets to them. A browser's preload scanner.
//
// It builds no tree. htmlparser2's tokenizer reads the input as the parse
// will — a `<script>`'s, a `<style>`'s, an `<xmp>`'s and, where scripts run, a
// `<noscript>`'s text as text, a `<plaintext>` to the end — and what it keeps
// of what is open is what decides whether a tag names anything: the language
// each element holds (`frameOf`, as the parser has it, foreign content and its
// integration points, and the tags that end it, `BREAKS_OUT`), the templates,
// a `<picture>`'s sources, and whether the input is still in the `<head>`.
// What it finds is a stand-in for the element the parse will make, its name
// and attributes as written, which the element then asks for by the same
// rules it asks for the real one by (`HtmlViewNode._speculate`): nothing is
// asked for here that the parse itself would not ask for, in other words than
// it would.
//
// What the input says before an element that changes how the element is
// fetched counts for it, in order, as HTML's list has it: a `<base href>`, a
// `<meta name=referrer>` and a `<meta http-equiv=Content-Security-Policy>` —
// but not inside a `<template>`, a declarative shadow root's included, whose
// `<base>` and `<meta>` are no document's. A `<meta charset>` says nothing:
// what a document's URLs are encoded in is the document's.

import { digestOf } from './scripts/integrity.js';
import { connectionAllowed } from './connection-allowlist.js';
import { Parser } from 'htmlparser2';
import { followScriptData } from './script-data.js';
import type { Handler } from 'htmlparser2';
import { Element } from 'domhandler';
import type { AnyNode } from 'domhandler';
import {
  BREAKS_OUT,
  IN_SVG,
  NOSCRIPT_END,
  NOT_FOREIGN,
  SVG_NS,
  ShadowRoot,
  frameOf,
  isElement,
  tagOf,
} from './dom.js';
import type { Document } from './dom.js';
import {
  directiveFor,
  effectiveDirective,
  parsePolicyList,
  policiesOfHeaders,
  requestMatches,
} from './csp.js';
import type { CspPolicyEntry, CspRequest } from './csp.js';
import { importHead, sheetConditions } from './css/parse.js';
import { referrerPolicyOfMeta } from './referrer.js';

/** An element the parse has yet to make, as the speculative parse found it,
 *  with what the input said before it that counts for how it is fetched. */
export interface Speculated {
  /**
   * A stand-in for the element: its name and attributes as the markup has
   * them, HTML's — of what a drawing or a formula holds, only a drawing's
   * `<script>` and `<image>` are asked for here, which say they are SVG's —
   * and, for an `<img>` in a `<picture>`, in a stand-in for the picture,
   * after the `<source>`s before it, which is what it chooses among.
   */
  element: Element;
  /**
   * For a `<style>`, the URL of a sheet it opens by importing, as written:
   * an `@import` before any rule, which a browser's preload scanner reads
   * from the `<style>`'s text and asks for as the parse will. The element is
   * a stand-in for the `<style>`, so the request says a style asked.
   */
  imported?: string;
  /** The first `<base href>` the input had before it, as written: null for
   *  none, or where the document had a base already, which stands. */
  base: string | null;
  /** What the last `<meta name=referrer>` before it said, '' for none. */
  referrerPolicy: string;
  /** The policies of the `<meta http-equiv=Content-Security-Policy>`s
   *  before it. */
  policies: readonly CspPolicyEntry[];
  /** Whether a `<meta>` before it asks for client hints, which its request
   *  would carry and nothing has read yet. */
  hinted: boolean;
}

/** What the parse is in where it waits, which the speculative parse starts
 *  in. */
export interface SpeculationStart {
  /** Whether the document's scripts run: a `<noscript>` holds text. */
  scripting: boolean;
  /** Whether the document has a base already, which no later `<base>` moves
   *  (HTML 2.4.1, "the frozen base URL": the first one's). */
  hasBase: boolean;
}

/** What one of the elements open holds is read as. */
interface Open {
  /** Its name, lower-cased. */
  name: string;
  /** The language what it holds is in: `NOT_FOREIGN`, `IN_SVG` or
   *  `IN_MATHML`, as the parser's frames have it. */
  frame: number;
  /** A `<template>`: one whose content is a declarative shadow root, which
   *  is the document's and fetches, or inert content, which fetches
   *  nothing. */
  template: 'shadow' | 'inert' | null;
  /** The stand-in `<picture>` its `<source>`s and its `<img>` go in. */
  picture: Element | null;
  /** A `<style>` of HTML's whose text is a sheet: its attributes, and its
   *  text so far, read for the imports it opens with as it closes. */
  style: { attribs: Record<string, string>; text: string } | null;
}

/** The elements whose text the tokenizer reads to their end tag, in which
 *  no text says the input has left the `<head>`. */
const RAW = new Set([
  'script',
  'style',
  'title',
  'textarea',
  'xmp',
  'iframe',
  'noembed',
  'noframes',
  'noscript',
  'template',
]);

/** What the `<head>` holds that does not end it (13.2.6.4.4, "in head"). */
const HEAD_TAGS = new Set([
  'base',
  'basefont',
  'bgsound',
  'link',
  'meta',
  'noframes',
  'noscript',
  'script',
  'style',
  'template',
  'title',
  'head',
  'html',
]);

/** The names the parse is opened in again where it waits, from its context,
 *  each of which changes what is read after it: the languages and their
 *  integration points, a template, and the `<head>`, which a `<meta>` in
 *  counts and whose end tag ends it. */
const PRIMED = new Set([
  'head',
  'svg',
  'math',
  'foreignobject',
  'desc',
  'title',
  'mi',
  'mo',
  'mn',
  'ms',
  'mtext',
  'annotation-xml',
  'template',
]);

/**
 * A speculative parse from a script the parse waits at: `write` it what the
 * parse has yet to read (`HtmlSource.unread`), and then what a stream adds
 * while it waits, and it answers what that names, in the order it names it.
 */
export class Speculation {
  private _parser: SpeculativeParser;

  constructor(script: Element, start: SpeculationStart) {
    this._parser = new SpeculativeParser(start);
    this._parser.prime(contextOf(script));
  }

  /** Read on, and answer what it named. */
  write(text: string): Speculated[] {
    const parser = this._parser;
    parser.found = [];
    if (text) parser.write(text);
    return parser.found;
  }
}

class SpeculativeParser extends Parser {
  found: Speculated[] = [];
  private _open: Open[] = [];
  /** How many of what is open are templates, and of those inert ones. */
  private _templates = 0;
  private _inert = 0;
  private _priming = false;
  /** Whether a `<base>` met here could not be read past: a policy before
   *  it holds it to a `base-uri`, which is not asked here. */
  private _halted = false;
  private _scripting: boolean;
  /** Whether what comes is still the `<head>`'s. */
  private _inHead = false;
  /** Whether a base counts: none had been met, the document's included. */
  private _baseOpen: boolean;
  private _base: string | null = null;
  private _referrer = '';
  private _policies: readonly CspPolicyEntry[] = [];

  constructor(start: SpeculationStart) {
    const cbs: Partial<Handler> = {};
    super(cbs, { decodeEntities: true });
    // a script's text and an end tag read as the document's parser reads them
    followScriptData((this as unknown as { tokenizer: unknown }).tokenizer);
    this._scripting = start.scripting;
    this._baseOpen = !start.hasBase;
    cbs.onopentag = (name, attribs) => this._start(name, attribs);
    cbs.onclosetag = () => this._end();
    cbs.ontext = (text) => this._text(text);
  }

  /** Open what the parse has open around where it waits, and ask for
   *  nothing of it. */
  prime(context: readonly string[]): void {
    if (!context.length) return;
    this._priming = true;
    try {
      this.write(context.join(''));
    } finally {
      this._priming = false;
    }
  }

  /** The language what comes next is read in: what decides, for the
   *  tokenizer, whether a `<script>`'s or a `<style>`'s text is text. */
  override isInForeignContext(): boolean {
    return this._frame() !== NOT_FOREIGN;
  }

  private _frame(): number {
    const open = this._open;
    return open.length ? open[open.length - 1].frame : NOT_FOREIGN;
  }

  private _start(rawName: string, attribs: Record<string, string>): void {
    const name = rawName.toLowerCase();
    const open = this._open;
    const parent = open.length ? open[open.length - 1] : null;
    let around = this._frame();
    if (
      around !== NOT_FOREIGN &&
      (BREAKS_OUT.has(name) ||
        (name === 'font' &&
          (attribs.color !== undefined ||
            attribs.face !== undefined ||
            attribs.size !== undefined)))
    ) {
      // what it ends is closed in the tree as far as HTML: what follows it
      // there, and it, are HTML's
      for (let i = open.length - 1; i >= 0 && open[i].frame !== NOT_FOREIGN;) {
        open[i].frame = NOT_FOREIGN;
        i -= 1;
      }
      around = NOT_FOREIGN;
    }
    const frame = frameOf(name, around, parent?.name, attribs);
    const html = around === NOT_FOREIGN;
    const entry: Open = {
      name,
      frame,
      template: null,
      picture: null,
      style: null,
    };
    if (html && name === 'template') {
      const mode = (attribs.shadowrootmode ?? '').toLowerCase();
      entry.template =
        mode === 'open' || mode === 'closed' ? 'shadow' : 'inert';
      this._templates += 1;
      if (entry.template === 'inert') this._inert += 1;
    }
    open.push(entry);
    if (html && name === 'head') this._inHead = true;
    else if (html && this._inHead && !HEAD_TAGS.has(name)) {
      this._inHead = false;
    }
    if (html && name === 'noscript' && this._scripting) {
      // where scripts run, what it holds is text, which the tokenizer reads
      // to its end tag as the parser has it read
      const tokenizer = (this as unknown as { tokenizer: TokenizerInternals })
        .tokenizer;
      tokenizer.isSpecial = true;
      tokenizer.currentSequence = NOSCRIPT_END;
    }
    if (this._priming || this._halted || this._inert) return;
    if (html) this._found(name, attribs, parent, entry);
    else if (around === IN_SVG && (name === 'script' || name === 'image')) {
      // a drawing's names its source in `href`, or `xlink:href`, and a
      // `src` is none of its (`scriptUrlOf`, `imageUrlOf`)
      if (attribs.href === undefined && attribs['xlink:href'] === undefined) {
        return;
      }
      const made = new Element(name, attribs);
      made.namespace = SVG_NS;
      this._ask(made);
    }
  }

  /** What a start tag of HTML's, not in a template's inert content, says. */
  private _found(
    name: string,
    attribs: Record<string, string>,
    parent: Open | null,
    entry: Open,
  ): void {
    switch (name) {
      case 'base': {
        // the first one with an `href`, and none in a template
        if (this._templates || !this._baseOpen) return;
        if (attribs.href === undefined) return;
        this._baseOpen = false;
        if (this._policies.some((p) => p.directives.has('base-uri'))) {
          this._halted = true;
        } else this._base = attribs.href;
        return;
      }
      case 'meta':
        if (!this._templates && this._inHead) this._meta(attribs);
        return;
      case 'picture':
        entry.picture = new Element('picture', { ...attribs });
        return;
      case 'style':
        // a sheet's, by its `type` and its `media`: its imports are asked
        // for as it closes, which is where what it opens with is known
        if (styleSheetOf(attribs)) entry.style = { attribs, text: '' };
        return;
      case 'source':
        if (parent?.picture) adopt(parent.picture, new Element(name, attribs));
        return;
      case 'img':
      case 'image': {
        const img = new Element('img', attribs);
        if (parent?.picture) adopt(parent.picture, img);
        this._ask(img);
        return;
      }
      case 'script':
        // an inline one names nothing
        if (attribs.src !== undefined) this._ask(new Element(name, attribs));
        return;
      case 'video':
      case 'input':
      case 'link':
        this._ask(new Element(name, attribs));
    }
  }

  private _ask(element: Element): void {
    this.found.push({
      element,
      base: this._base,
      referrerPolicy: this._referrer,
      policies: this._policies,
      hinted: this._hinted,
    });
  }

  /** A `<meta>` in the `<head>` that changes how what comes after it is
   *  fetched: its policy, or its referrer policy. */
  private _hinted = false;
  private _meta(attribs: Record<string, string>): void {
    const content = attribs.content;
    if (content === undefined) return;
    const equiv = (attribs['http-equiv'] ?? '').trim().toLowerCase();
    if (equiv === 'content-security-policy') {
      const more = parsePolicyList(content, 'enforce', 'meta');
      if (more.length) this._policies = [...this._policies, ...more];
      return;
    }
    if (equiv === 'accept-ch' || equiv === 'delegate-ch') this._hinted = true;
    if ((attribs.name ?? '').trim().toLowerCase() === 'referrer') {
      this._referrer = referrerPolicyOfMeta(content) || this._referrer;
    }
  }

  private _end(): void {
    const entry = this._open.pop();
    if (entry?.style) this._imports(entry.style);
    if (entry?.name === 'head' && entry.frame === NOT_FOREIGN) {
      this._inHead = false;
    }
    if (!entry?.template) return;
    this._templates -= 1;
    if (entry.template === 'inert') this._inert -= 1;
  }

  /** Text, a `<style>`'s kept for its imports, and text that is no
   *  element's raw text ending the `<head>`. */
  private _text(text: string): void {
    const top = this._open[this._open.length - 1];
    if (top?.style) top.style.text += text;
    if (!this._inHead || this._priming) return;
    if (top && (RAW.has(top.name) || top.frame !== NOT_FOREIGN)) return;
    if (/[^\t\n\f\r ]/.test(text)) this._inHead = false;
  }

  /**
   * The sheets a `<style>` brings in by the `@import`s it opens with, each
   * asked for as the parse will ask for it once the `<style>` is in
   * (`importHead`, the cascade's own reading of what a sheet opens with):
   * not one whose media can hold nowhere here, which nothing asks for.
   */
  private _imports(style: {
    attribs: Record<string, string>;
    text: string;
  }): void {
    for (const step of importHead(style.text, null)) {
      if (!('url' in step) || step.conditions === false) continue;
      this.found.push({
        element: new Element('style', { ...style.attribs }),
        imported: step.url,
        base: this._base,
        referrerPolicy: this._referrer,
        policies: this._policies,
        hinted: this._hinted,
      });
    }
  }
}

/** Whether a `<style>` with these attributes is a sheet: a CSS one, under
 *  a `media` that can hold somewhere here (HTML 4.2.6, "update a style
 *  block"). */
function styleSheetOf(attribs: Record<string, string>): boolean {
  const type = attribs.type;
  if (type !== undefined && type !== '') {
    const essence = type.split(';')[0].trim().toLowerCase();
    if (essence !== 'text/css') return false;
  }
  return sheetConditions(attribs.media ?? '') !== false;
}

/** What the parser reads of htmlparser2's tokenizer (`dom.ts`). */
interface TokenizerInternals {
  isSpecial: boolean;
  currentSequence: Uint8Array;
}

/** A stand-in child at the end of a stand-in parent. */
function adopt(parent: Element, child: Element): void {
  const last = parent.children[parent.children.length - 1] ?? null;
  child.parent = parent;
  child.prev = last;
  if (last) last.next = child;
  parent.children.push(child);
}

/**
 * The start tags of what the parse has open around a script, outermost
 * first, which a speculative parse opens before what it reads (`PRIMED`): a
 * drawing, a formula or a point of either, and a template, a declarative
 * shadow root's standing for the root it made.
 */
function contextOf(script: Element): string[] {
  const out: string[] = [];
  for (let at: AnyNode | null = script.parent; at;) {
    if (at instanceof ShadowRoot) {
      out.push('<template shadowrootmode="open">');
      at = at.host;
      continue;
    }
    if (isElement(at)) {
      const name = at.name.toLowerCase();
      if (PRIMED.has(name)) {
        const encoding = (at.attribs.encoding ?? '').toLowerCase();
        out.push(
          name === 'annotation-xml' &&
            (encoding === 'text/html' || encoding === 'application/xhtml+xml')
            ? `<${name} encoding="${encoding}">`
            : `<${name}>`,
        );
      }
    }
    at = at.parent;
  }
  return out.reverse();
}

/** The destination a speculated request is fetched as, which a policy
 *  holds it to (Fetch 2.2.5). */
export type SpeculativeDestination = 'image' | 'style' | 'script' | 'font';

/**
 * Whether the policies a speculative parse met itself, in `<meta>`s that
 * are nobody's yet, let what follows them be asked for: every one of them,
 * since a speculative fetch tells nobody it was refused. Absent a policy,
 * any. Not at all where one upgrades insecure requests or blocks mixed
 * content, which a stand-in's URL has not been put through.
 */
export function speculationAllowed(
  policies: readonly CspPolicyEntry[],
  request: CspRequest,
  self: string,
): boolean {
  const effective = effectiveDirective(request.destination);
  for (const { directives, allowlist } of policies) {
    if (allowlist && !connectionAllowed(allowlist, request.url)) return false;
    if (
      directives.has('upgrade-insecure-requests') ||
      directives.has('block-all-mixed-content')
    ) {
      return false;
    }
    if (!effective) continue;
    const list = directiveFor(directives, effective);
    if (list && !requestMatches(list, request, request.url, self, digestOf)) {
      return false;
    }
  }
  return true;
}

/**
 * Whether a document's response says that nothing it links to is worth
 * asking for ahead of the parse (`Document-Policy: expect-no-linked-resources`,
 * a boolean of the policy's structured dictionary): a page that knows its
 * own parse says so, and nothing is read ahead of it.
 */
export function expectsNoLinkedResources(
  headers: readonly (readonly [string, string])[] | undefined,
): boolean {
  return documentPolicyAsks(headers, 'expect-no-linked-resources');
}

/**
 * Whether a document's response turns a boolean of its `Document-Policy`
 * on: `force-load-at-top`, `expect-no-linked-resources`, written alone or
 * as `?1` in the policy's structured dictionary.
 */
export function documentPolicyAsks(
  headers: readonly (readonly [string, string])[] | undefined,
  policy: string,
): boolean {
  for (const [name, value] of headers ?? []) {
    if (name.toLowerCase() !== 'document-policy') continue;
    for (const member of value.split(',')) {
      const [key, given] = member.split(';')[0].split('=');
      if (key.trim().toLowerCase() !== policy) continue;
      if (given === undefined || given.trim() === '?1') return true;
    }
  }
  return false;
}

/**
 * The policies a document is under, as far as `<Html>` knows them: its
 * response's, and its `<head>`'s `<meta http-equiv=Content-Security-Policy>`s
 * the parse has met (CSP 3, 3.3). Where there are any nothing is read ahead
 * (`HtmlViewNode._speculate`); what the realm holds it to besides, the
 * response's where a host hands its scripts alone, the scripts layer refuses
 * a speculative request under (`speculationRefused`).
 */
export function documentPolicies(
  document: Document,
  headers: readonly (readonly [string, string])[] | undefined,
  /** The document's origin, which its response may let it connect to. */
  origin: string,
): CspPolicyEntry[] {
  const out = headers ? policiesOfHeaders(headers, origin) : [];
  const html = document.children.find(
    (n) => isElement(n) && tagOf(n) === 'html',
  );
  const head =
    html && isElement(html)
      ? html.children.find((n) => isElement(n) && tagOf(n) === 'head')
      : undefined;
  for (const el of head && isElement(head) ? head.children : []) {
    if (!isElement(el) || tagOf(el) !== 'meta') continue;
    const equiv = (el.attribs['http-equiv'] ?? '').trim().toLowerCase();
    const content = el.attribs.content;
    if (equiv === 'content-security-policy' && content !== undefined) {
      out.push(...parsePolicyList(content, 'enforce', 'meta'));
    }
  }
  return out;
}
