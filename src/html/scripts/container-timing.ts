/**
 * Container Timing: how much of an element with a `containertiming`
 * attribute the document has painted. Each frame that shows an image or a
 * text of a container for the first time, over ground nothing of the
 * container had painted, is an entry: the area painted so far, the rectangle
 * around it, and the largest element the frame brought.
 *
 * What was painted is Largest Contentful Paint's walk's to say, and this only
 * adds it up, so a document with no container pays nothing for it.
 */

import type { Element } from 'domhandler';
import { containerRootsOf } from '../paint-timing.js';
import type { PaintedContent } from '../paint-timing.js';

/** `[x, y, width, height]`, in CSS pixels from the viewport's corner. */
type Box = [number, number, number, number];

interface Container {
  /** What it painted, as rectangles that meet nowhere. */
  region: Box[];
  area: number;
  /** The content it was asked about: an element's image by its URL, '' for
   *  its text. */
  seen: WeakMap<Element, Set<string>>;
  /** Made by its attribute, set on an element the document had already: what
   *  was painted by then is none of its. */
  from: number;
  /** The user acted since it came: it tells no more. */
  stopped: boolean;
}

/** What a frame made of one container, for its entry. */
export interface ContainerPaint {
  root: Element;
  /** Whether it is the container's first. */
  first: boolean;
  size: number;
  bounds: Box;
  largest: Element;
}

/** `box` less what `region` covers already. */
function newGround(box: Box, region: readonly Box[]): Box[] {
  let left: Box[] = [box];
  for (const [x, y, w, h] of region) {
    const next: Box[] = [];
    for (const one of left) {
      const [a, b, c, d] = one;
      const x0 = Math.max(a, x);
      const x1 = Math.min(a + c, x + w);
      const y0 = Math.max(b, y);
      const y1 = Math.min(b + d, y + h);
      if (x0 >= x1 || y0 >= y1) {
        next.push(one);
        continue;
      }
      if (y0 > b) next.push([a, b, c, y0 - b]);
      if (y1 < b + d) next.push([a, y1, c, b + d - y1]);
      if (x0 > a) next.push([a, y0, x0 - a, y1 - y0]);
      if (x1 < a + c) next.push([x1, y0, a + c - x1, y1 - y0]);
    }
    left = next;
  }
  return left;
}

function around(region: readonly Box[]): Box {
  const x = Math.min(...region.map((r) => r[0]));
  const y = Math.min(...region.map((r) => r[1]));
  const x1 = Math.max(...region.map((r) => r[0] + r[2]));
  const y1 = Math.max(...region.map((r) => r[1] + r[3]));
  return [x, y, x1 - x, y1 - y];
}

export class ContainerTiming {
  private _containers = new Map<Element, Container>();

  /** Whether any container is kept, for a change of the tree to ask. */
  get any(): boolean {
    return this._containers.size > 0;
  }

  private _of(root: Element): Container {
    let of = this._containers.get(root);
    if (!of) this._containers.set(root, (of = this._make(-1)));
    return of;
  }

  private _make(from: number): Container {
    return { region: [], area: 0, seen: new WeakMap(), from, stopped: false };
  }

  /** `root`'s attribute was set or taken away: it starts over, with what is
   *  painted from here on. */
  named(root: Element, now: number): void {
    if (root.attribs.containertiming === undefined) {
      this._containers.delete(root);
    } else this._containers.set(root, this._make(now));
  }

  /** Nodes were taken out of the document, or moved: each container in them
   *  starts from scratch where it is put. */
  removed(nodes: readonly unknown[]): void {
    const out = new Set(nodes);
    for (const root of this._containers.keys()) {
      for (let at: unknown = root; at; at = (at as Element).parent) {
        if (!out.has(at)) continue;
        this._containers.delete(root);
        break;
      }
    }
  }

  /** The user pressed, typed or scrolled: the containers there are tell no
   *  more, and one that comes after does. */
  acted(roots: Iterable<Element>): void {
    for (const root of roots) this._of(root).stopped = true;
  }

  /** Whether what is painted now is news to a container of its. */
  owed(c: PaintedContent, found: number): boolean {
    return containerRootsOf(c.el).some((root) => {
      const of = this._containers.get(root);
      return !of || (!of.stopped && found > of.from && !this._seen(of, c));
    });
  }

  private _seen(of: Container, c: PaintedContent): boolean {
    return !!of.seen.get(c.el)?.has(c.url);
  }

  /** The containers a frame painted more of, from all it shows. */
  take(
    painted: Iterable<PaintedContent>,
    /** When content was first found painted. */
    foundAt: (c: PaintedContent) => number,
  ): ContainerPaint[] {
    const fresh = new Map<Element, PaintedContent[]>();
    for (const c of painted) {
      if (!c.timed) continue;
      for (const root of containerRootsOf(c.el)) {
        const of = this._of(root);
        if (this._seen(of, c)) continue;
        let urls = of.seen.get(c.el);
        if (!urls) of.seen.set(c.el, (urls = new Set()));
        urls.add(c.url);
        if (of.stopped || foundAt(c) <= of.from) continue;
        const list = fresh.get(root);
        if (list) list.push(c);
        else fresh.set(root, [c]);
      }
    }
    const out: ContainerPaint[] = [];
    for (const [root, list] of fresh) {
      const of = this._of(root);
      const was = of.area;
      let largest = list[0];
      let most = 0;
      for (const c of list) {
        const [x, y, w, h] = c.timed!;
        if (w * h > most) {
          most = w * h;
          largest = c;
        }
        for (const ground of newGround([x, y, w, h], of.region)) {
          of.region.push(ground);
          of.area += ground[2] * ground[3];
        }
      }
      if (!(of.area > was)) continue;
      out.push({
        root,
        first: was === 0,
        size: of.area,
        bounds: around(of.region),
        largest: largest.el,
      });
    }
    return out;
  }
}
