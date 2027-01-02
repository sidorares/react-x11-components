// Layout Instability 1: what moved in the viewport between two paints that
// no transform and no scroll moved, and how much of it was unstable.
//
// `shownBoxes` is a picture of the boxes a paint shows, by what a page can
// name of them, and `shiftBetween` scores two of them. Nothing here runs
// until a page observes `layout-shift` (`HtmlViewNode.layoutShift`): a page
// that never does pays nothing at a layout or a paint.
import type { ChildNode, Element } from 'domhandler';

import { drawnThrough } from './css/transform.js';
import { GENERATED_FROM } from './layout/boxes.js';
import type { Box, BoxTree } from './layout/boxes.js';
import { translationOf } from './layout/block.js';
import { ownScroll, scrolledBy, STUCK } from './layout/scroll.js';
import { fixedToViewport, overflowClipRect } from './paint.js';
import type { Rect } from './paint.js';

/** A box as a paint showed it, in the units the boxes are laid out in. */
interface Shown {
  /** Its node, null for a pseudo-element's (`LayoutShiftAttribution`). */
  node: Element | ChildNode | null;
  /** What of it the viewport shows; of no area where it shows none. */
  seen: Rect;
  /** All of it, and how far the scrolls around it have it from its start:
   *  a shift is judged as though the later scroll had been there before. */
  whole: Rect;
  scrollX: number;
  scrollY: number;
  /** Its starting point in the viewport, and as layout alone has it, with
   *  no scroll and no transform. */
  x: number;
  y: number;
  laidX: number;
  laidY: number;
  /** Whether it follows the viewport: one that comes to, or stops, moved
   *  by no layout. */
  held: boolean;
}

/** What a paint showed: by element, a pseudo-element by its box's name
 *  beside it, a text's lines by their order in it. */
export type ShownBoxes = Map<object, Map<string, Shown>>;

export interface LayoutShift {
  value: number;
  /** What moved, the five that count for most, none inside another. */
  sources: { node: Element | ChildNode | null; from: Rect; to: Rect }[];
}

/** How far a box moves, in CSS pixels, before it is a shift. */
const LEAST = 3;

const areaOf = (r: Rect): number => r.width * r.height;
const cut = (a: Rect, b: Rect): Rect => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  };
};
const around = (a: Rect, b: Rect): Rect => {
  if (!areaOf(a)) return b;
  if (!areaOf(b)) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};
const holds = (a: Rect, b: Rect): boolean =>
  a.x <= b.x &&
  a.y <= b.y &&
  a.x + a.width >= b.x + b.width &&
  a.y + a.height >= b.y + b.height;

/** The boxes and the lines of text a tree shows, `view` what the viewport
 *  shows in the document's coordinates, and `drawn` where the matrices
 *  around a box draw a rectangle of it. */
export function shownBoxes(
  tree: BoxTree,
  view: Rect,
  scale: number,
  drawn: (rect: Rect, box: Box) => Rect,
): ShownBoxes {
  const out: ShownBoxes = new Map();
  const lines = new Map<object, number>();
  const note = (of: object, name: string, shown: Shown): void => {
    let named = out.get(of);
    if (!named) out.set(of, (named = new Map()));
    if (!named.has(name)) named.set(name, shown);
  };
  const texts = tree.textBoxes;
  const textAt = (offset: number): Box | null => {
    let lo = 0;
    let hi = texts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (texts[mid].textStart <= offset) lo = mid;
      else hi = mid - 1;
    }
    return texts[lo] ?? null;
  };
  const nodes = tree.textNodes ?? [];
  const nodeAt = (offset: number): ChildNode | null => {
    let lo = 0;
    let hi = nodes.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (nodes[mid].end <= offset) lo = mid + 1;
      else if (nodes[mid].start > offset) hi = mid - 1;
      else return nodes[mid].node;
    }
    return null;
  };
  interface Around {
    /** What of the page what holds the box shows, in the viewport. */
    clip: Rect;
    /** How far scrolls and transforms moved it from its layout. */
    dx: number;
    dy: number;
    turned: boolean;
    held: boolean;
    /** How far the scrolls around it have it from its start. */
    sx: number;
    sy: number;
  }
  const visit = (box: Box, at: Around): Rect | null => {
    const style = box.style;
    if (style.opacity === 0) return null;
    const held = at.held || fixedToViewport(box);
    const base = held ? { x: 0, y: 0 } : view;
    const inline = box.kind === 'inline' || box.kind === 'text';
    let { dx, dy, sx, sy } = at;
    if (held && !at.held) sx = sy = 0;
    const escapes =
      !inline && (style.position === 'absolute' || style.position === 'fixed');
    if (escapes) {
      // a scroll it is positioned outside of moves nothing of it
      const by = scrolledBy(box);
      let x = -by[0];
      let y = -by[1];
      sx = by[0] + (held ? 0 : view.x);
      sy = by[1] + (held ? 0 : view.y);
      for (let up = box.parent; up; up = up.parent) {
        const [tx, ty] = translationOf(up);
        x += tx;
        y += ty;
      }
      dx = x;
      dy = y;
    }
    let turned = at.turned;
    if (!inline) {
      const [tx, ty] = translationOf(box);
      dx += tx;
      dy += ty;
      const stuck = STUCK.get(box);
      if (stuck) {
        dx += stuck[0];
        dy += stuck[1];
      }
      turned ||= drawnThrough(style);
    }
    const place = (r: Rect): Rect => {
      const on = turned ? drawn(r, box) : r;
      return {
        x: on.x - base.x,
        y: on.y - base.y,
        width: on.width,
        height: on.height,
      };
    };
    const starts = (r: Rect, rtl: boolean) => {
      const on = place(r);
      return {
        x: rtl ? on.x + on.width : on.x,
        y: on.y,
        laidX: (rtl ? r.x + r.width : r.x) - dx,
        laidY: r.y - dy,
      };
    };
    let clip = held && !at.held ? { ...view, x: 0, y: 0 } : at.clip;
    const mine = clip;
    const edge = inline ? null : overflowClipRect(box, scale);
    if (edge) clip = cut(clip, place(edge));
    const scroll = inline ? [0, 0] : ownScroll(box);
    const inner: Around = {
      clip,
      dx: dx - scroll[0],
      dy: dy - scroll[1],
      turned,
      held,
      sx: sx + scroll[0],
      sy: sy + scroll[1],
    };
    const own: Rect = {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
    };
    // what it holds in the flow goes with it where it does not clip it
    let reach = own;
    for (const child of box.children) {
      const its = visit(child, inner);
      const p = child.style.position;
      if (its && p !== 'absolute' && p !== 'fixed') {
        reach = around(reach, edge ? cut(edge, its) : its);
      }
    }
    for (const line of box.lines ?? []) {
      for (const text of line.texts) {
        const of = textAt(text.textStart);
        const l = text.layout.lines[text.layoutLine];
        const node = nodeAt(text.textStart);
        if (!of || !l || !node || of.style.visibility !== 'visible') continue;
        const n = lines.get(node) ?? 0;
        lines.set(node, n + 1);
        // a text shows as the line boxes it is on (2.1, "visual
        // representation"), and starts where its own start is
        const r: Rect = {
          x: box.contentX,
          y: line.y,
          width: box.contentWidth,
          height: line.height,
        };
        const from = starts(
          {
            x: text.drawX + l.x,
            y: text.drawY + l.y,
            width: l.width,
            height: l.height,
          },
          style.direction === 'rtl',
        );
        // a scroll of the block's own moves its lines and not the block
        from.laidX += scroll[0];
        from.laidY += scroll[1];
        note(node, String(n), {
          node,
          seen: cut(clip, place(r)),
          whole: place(r),
          scrollX: inner.sx,
          scrollY: inner.sy,
          ...from,
          held,
        });
      }
    }
    if (inline) return null;
    const named = box.el ?? GENERATED_FROM.get(box);
    if (named && style.visibility === 'visible' && !drawsNothing(box)) {
      note(named, box.el ? '' : (box.pseudo ?? '?'), {
        node: box.el,
        seen: cut(mine, place(reach)),
        whole: place(reach),
        scrollX: sx,
        scrollY: sy,
        ...starts(own, style.direction === 'rtl'),
        held: held || style.position === 'sticky',
      });
    }
    return reach;
  };
  visit(tree.root, {
    clip: { x: 0, y: 0, width: view.width, height: view.height },
    dx: 0,
    dy: 0,
    turned: false,
    held: false,
    sx: view.x,
    sy: view.y,
  });
  return out;
}

/** Whether a box holds nothing and paints nothing: nobody sees it move. Just
 *  the simplest case, as Chromium has it, and no box whose content is only
 *  skipped (`content-visibility`). */
function drawsNothing(box: Box): boolean {
  const s = box.style;
  return (
    box.replaced === 'none' &&
    s.contentVisibility === 'visible' &&
    !box.children.length &&
    !box.lines?.length &&
    !box.marker &&
    !s.backgroundColor &&
    !s.backgroundImage &&
    !s.backgroundImages &&
    !s.boxShadow?.length &&
    !(s.outlineWidth && s.outlineStyle !== 'none') &&
    !(box.borderTop + box.borderRight + box.borderBottom + box.borderLeft)
  );
}

/** The area rectangles cover between them. */
function covered(rects: readonly Rect[]): number {
  const xs = [...new Set(rects.flatMap((r) => [r.x, r.x + r.width]))].sort(
    (a, b) => a - b,
  );
  const down = [...rects].sort((a, b) => a.y - b.y);
  let area = 0;
  for (let i = 1; i < xs.length; i += 1) {
    let high = 0;
    let end = -Infinity;
    for (const r of down) {
      if (r.x > xs[i - 1] || r.x + r.width < xs[i]) continue;
      const foot = r.y + r.height;
      if (foot > end) high += foot - Math.max(end, r.y);
      end = Math.max(end, foot);
    }
    area += high * (xs[i] - xs[i - 1]);
  }
  return area;
}

/**
 * The layout shift from one paint to the next (Layout Instability 1, 2.4 to
 * 2.6): the share of the viewport the boxes that moved cover before and
 * after, by how far the furthest went over the viewport's longer side. A box
 * moved where its starting point is elsewhere in the viewport and in its
 * layout, so that a scroll, a transform and what makes up for one move
 * nothing. Null where nothing did.
 */
export function shiftBetween(
  before: ShownBoxes,
  after: ShownBoxes,
  view: Rect,
  scale: number,
): LayoutShift | null {
  const least = LEAST * scale;
  const rects: Rect[] = [];
  let furthest = 0;
  const sources: LayoutShift['sources'] = [];
  for (const [of, named] of after) {
    const was = before.get(of);
    if (!was) continue;
    for (const [name, now] of named) {
      const old = was.get(name);
      if (!old || old.held !== now.held) continue;
      let across = Math.abs(now.x - old.x);
      let down = Math.abs(now.y - old.y);
      if (across < least && down < least) continue;
      if (
        Math.abs(now.laidX - old.laidX) < least &&
        Math.abs(now.laidY - old.laidY) < least
      ) {
        continue;
      }
      // where it would have been had it been scrolled as it is now: a scroll
      // in the same frame is no part of how far layout moved it
      const sx = old.scrollX - now.scrollX;
      const sy = old.scrollY - now.scrollY;
      let from = old.seen;
      if (sx || sy) {
        across = Math.abs(now.x - old.x - sx);
        down = Math.abs(now.y - old.y - sy);
        if (across < least && down < least) continue;
        const { x, y, width, height } = old.whole;
        from = cut(
          { ...view, x: 0, y: 0 },
          { x: x + sx, y: y + sy, width, height },
        );
      }
      const a = areaOf(from);
      const b = areaOf(now.seen);
      if (!a && !b) continue;
      // into the viewport or out of it along the line is a slide, as a
      // carousel's is, and no shift
      if ((!a || !b) && down < least) continue;
      if (a) rects.push(from);
      if (b) rects.push(now.seen);
      furthest = Math.max(furthest, across, down);
      attribute(sources, { node: now.node, from, to: now.seen });
    }
  }
  if (!rects.length) return null;
  const longer = Math.max(view.width, view.height);
  const value =
    (covered(rects) / (view.width * view.height)) *
    Math.min(1, furthest / longer);
  return value > 0 ? { value, sources } : null;
}

/** How much of the viewport a box that moved covered, before and after. */
const impactOf = (one: LayoutShift['sources'][number]): number =>
  covered([one.from, one.to]);

/** A box that moved, among the five that moved the most (2.6, "report the
 *  layout shift sources"): not one inside another, nor less than each. */
function attribute(
  sources: LayoutShift['sources'],
  one: LayoutShift['sources'][number],
): void {
  const all = around(one.from, one.to);
  let least = 0;
  for (let i = 0; i < sources.length; i += 1) {
    const it = around(sources[i].from, sources[i].to);
    if (holds(it, all)) return;
    if (holds(all, it)) {
      sources[i] = one;
      return;
    }
    if (impactOf(sources[i]) < impactOf(sources[least])) least = i;
  }
  if (sources.length < 5) {
    sources.push(one);
    return;
  }
  if (impactOf(one) > impactOf(sources[least])) sources[least] = one;
}
