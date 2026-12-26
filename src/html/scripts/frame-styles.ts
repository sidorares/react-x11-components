// What a document a realm holds, and that runs in no realm of its own, lets
// style it, and asks for, under its Content Security Policies: a frame's
// document with no
// script in it, an `about:blank` a page wrote into. Its view's cascade asks
// of its `style` attributes and its scan of its `<style>`s through a gate
// (`StyleGate`), as a realm's own document's do of its host. The policies are
// the document's own: those it inherited where it is local (CSP 3, 4.2.1;
// HTML's policy container), its response's, and its head's `<meta>`s, held
// back from what the parser met before them, as a realm's are
// (`DomHost._policedBefore`).
import * as DomUtils from 'domutils';
import type { AnyNode, Document, Element } from 'domhandler';
import { treeGeneration } from '../dom.js';
import type { StyleGate } from '../dom.js';
import { PageCsp } from './csp-host.js';
import type { CspSeams } from './csp-host.js';

/** What the policies said of an element's `<style>` text and its `style`
 *  attribute, kept by the text each was asked of. */
interface Asked {
  text: string;
  allowed: boolean;
  attribute: string;
  allows: boolean;
}

/** What a document's policies are made of, and what they ask of its host. */
export interface FrameStyleSeams extends CspSeams<Element> {
  /** The response the document came in, whose policies it holds. */
  headers: readonly (readonly [string, string])[];
  /** The policies of the document that made it, where it is local. */
  inherited: PageCsp<unknown> | null;
  /** An element's nonce, as the host keeps it. */
  nonceOf(el: Element): string;
  /** The `style` attribute the page's CSSOM last wrote there, which the
   *  policies hold nothing back of, as a realm's own document's. */
  cssomWrote(el: Element): string | undefined;
}

/** A frame's document's policies, and the gate its styles are put to. */
export class FrameStylePolicies {
  readonly csp: PageCsp<Element>;
  readonly gate: StyleGate;
  /** The `<meta>`s that made a policy, in the order they were met. */
  private readonly _metas: Element[] = [];
  private _scanned = -1;
  private readonly _asked = new WeakMap<Element, Asked>();
  /** Whether it had a policy before its head was read: one it inherited or
   *  its response brought, which holds back all of it. */
  private readonly _fromStart: boolean;

  constructor(
    private readonly _document: Document,
    private readonly _seams: FrameStyleSeams,
  ) {
    this.csp = new PageCsp<Element>(_seams);
    if (_seams.inherited) this.csp.inherit(_seams.inherited);
    if (_seams.headers.length) this.csp.addHeaders(_seams.headers);
    this._fromStart = this.csp.policies.length > 0;
    this.gate = {
      sheet: (el, text) => this.allows(el, text, 'style'),
      attribute: (el, text) => this.allows(el, text, 'style attribute'),
    };
  }

  /** The head's `<meta>`s read as far as an element that asks for something,
   *  as a realm's host reads its document's (`DomHost.cspScan`). */
  cspScan(el?: AnyNode | null): void {
    this._scan(el ?? null);
  }

  /** Whether the document has a policy, its head's `<meta>`s looked for. */
  policed(upTo: AnyNode | null = null): boolean {
    if (this.csp.policies.length) return true;
    this._scan(upTo);
    return this.csp.policies.length > 0;
  }

  /** Whether a `<style>`'s text may style the document (HTML 4.2.6, "update
   *  a style block"; `style-src-elem`), or an element's `style` attribute
   *  (`style-src-attr`). */
  allows(
    el: Element,
    text: string,
    type: 'style' | 'style attribute',
  ): boolean {
    if (!this.policed(el) || !this._policedBefore(el)) return true;
    const attribute = type === 'style attribute';
    if (attribute && this._seams.cssomWrote(el) === text) return true;
    let asked = this._asked.get(el);
    if (!asked) {
      asked = {
        text: '\u0000',
        allowed: true,
        attribute: '\u0000',
        allows: true,
      };
      this._asked.set(el, asked);
    }
    if (attribute ? asked.attribute === text : asked.text === text) {
      return attribute ? asked.allows : asked.allowed;
    }
    this._scan(el);
    const allowed = this.csp.inline(
      type,
      text,
      attribute ? '' : this._seams.nonceOf(el),
      el,
    );
    if (attribute) {
      asked.attribute = text;
      asked.allows = allowed;
    } else {
      asked.text = text;
      asked.allowed = allowed;
    }
    return allowed;
  }

  /** Whether a policy was in force where an element was met: one the
   *  document inherited or its response brought, or a `<meta>` before it. */
  private _policedBefore(el: Element): boolean {
    if (this._fromStart) return true;
    return this._metas.some(
      (meta) => DomUtils.compareDocumentPosition(meta, el) & 2,
    );
  }

  /** The head's `<meta>` policies, those before `upTo` where a check is
   *  about an element, since one after it holds nothing back. */
  private _scan(upTo: AnyNode | null): void {
    const at = treeGeneration();
    if (this._scanned === at) return;
    const head = DomUtils.findOne(
      (e) => e.name === 'head',
      this._document.children,
      true,
    );
    if (!head) return;
    let stop: AnyNode | null = upTo;
    while (stop && stop.parent !== head) stop = stop.parent;
    for (const child of head.children) {
      if (stop && child === stop) return;
      this.note(child);
    }
    this._scanned = at;
  }

  /** A child of the head's, a policy where it is such a `<meta>`: told as a
   *  script puts it there, which is ahead of the scan (`treeGeneration`
   *  moves as the script's task ends). */
  note(child: AnyNode): void {
    const meta = child as Element;
    if (
      child.type !== 'tag' ||
      meta.name !== 'meta' ||
      (meta.attribs['http-equiv'] ?? '').trim().toLowerCase() !==
        'content-security-policy' ||
      meta.attribs.content === undefined
    ) {
      return;
    }
    const before = this.csp.policies.length;
    this.csp.addMeta(meta, meta.attribs.content);
    if (this.csp.policies.length > before) this._metas.push(meta);
  }
}
