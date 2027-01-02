// <Html scripts> — Soft Navigations (WICG), the host's half: which user's
// interaction last changed each element, and which of them each content the
// document paints is for. A document has one of these only once its page
// observes `soft-navigation` or `interaction-contentful-paint`
// (`DomHost.soft`).
import { Element, Text } from 'domhandler';
import type { AnyNode } from 'domhandler';

import { shadowRootOf } from '../dom.js';
import type { PaintedContent } from '../paint-timing.js';

interface Mark {
  /** The interaction's number (`soft-navigation.ts`). */
  by: number;
  /** Which run of changes it was in: a later one's wins. */
  turn: number;
}

export class SoftPaints {
  /** The nodes changed since the document last painted (3.3, "marked node
   *  state"). */
  private _marked = new Map<AnyNode, Mark>();
  private _turn = 0;
  private _last = 0;
  /** Whose each element's content is, and what of it was told of: an image
   *  by its URL, '' its text. */
  private _of = new WeakMap<Element, Mark & { told: Set<string> }>();
  /** How large each interaction's largest is. */
  private _largest = new Map<number, number>();
  /** The interaction an element's source was set for, which its `load` and a
   *  script's code run for. */
  private _sources = new WeakMap<Element, number>();

  /** `blockOf` answers the element whose text a text's is painted as. */
  constructor(private readonly _blockOf: (text: Text) => Element | null) {}

  /** A node put in or changed, for interaction `by`. */
  mark(node: AnyNode, by: number): void {
    if (by !== this._last) {
      this._last = by;
      this._turn += 1;
    }
    this._marked.set(node, { by, turn: this._turn });
    if (node instanceof Element) this._sources.set(node, by);
  }

  sourceOf(el: Element): number {
    for (let at: AnyNode | null = el; at; at = at.parent) {
      const by = at instanceof Element && this._sources.get(at);
      if (by) return by;
    }
    return 0;
  }

  /** What was marked handed to all it holds (4.3, "update the interaction
   *  context for a node and its descendants"). */
  private _spread(): void {
    if (!this._marked.size) return;
    const marked = this._marked;
    this._marked = new Map();
    const give = (el: Element | null, mark: Mark): void => {
      if (!el) return;
      const had = this._of.get(el);
      if (had && had.turn >= mark.turn) return;
      // another's is painted anew, and its own is not
      const told = had && had.by === mark.by ? had.told : new Set<string>();
      this._of.set(el, { ...mark, told });
    };
    for (const [root, mark] of marked) {
      const walk: AnyNode[] = [root];
      for (let node = walk.pop(); node; node = walk.pop()) {
        if (node instanceof Text) give(this._blockOf(node), mark);
        else if (node instanceof Element) {
          give(node, mark);
          const shadow = shadowRootOf(node);
          if (shadow) walk.push(...shadow.children);
          walk.push(...node.children);
        }
      }
    }
  }

  /** Whether any content painted is an interaction's and not told of. */
  owed(found: readonly PaintedContent[]): boolean {
    this._spread();
    return found.some((c) => {
      const of = c.size > 0 && this._of.get(c.el);
      return !!of && !of.told.has(c.url);
    });
  }

  /** What each interaction painted since this was last asked that is larger
   *  than all it had (4.2, "compute new attributed contentful paint
   *  candidates"). */
  take(found: readonly PaintedContent[]): [by: number, PaintedContent][] {
    this._spread();
    const best = new Map<number, PaintedContent>();
    for (const c of found) {
      const of = c.size > 0 && this._of.get(c.el);
      if (!of || of.told.has(c.url)) continue;
      of.told.add(c.url);
      if (c.size <= (this._largest.get(of.by) ?? 0)) continue;
      this._largest.set(of.by, c.size);
      best.set(of.by, c);
    }
    return [...best];
  }
}
