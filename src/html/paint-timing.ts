/**
 * What a document has painted, as Paint Timing 1 asks it for its first
 * paint and its first contentful paint (4.1, "mark paint timing"): nothing,
 * something paintable, or something paintable that is contentful.
 *
 * A box is paintable where it is rendered and visible, its opacity and its
 * ancestors' above nothing, and where it is drawn — through every matrix
 * around it — has an area in the document's scrolling area: the quarter the
 * viewport scrolls over, which starts at the viewport's left in a document
 * written left to right and ends at its right in one written right to left.
 * It is contentful where it shows text with a glyph, an image whose pixels
 * are in, a canvas drawn to, a drawing that draws, a background image that
 * loaded at a size, or a field's text. A gradient, a colour, a border and a
 * shadow are paint and no content; whitespace is neither. What a frame
 * draws is its own document's, and no box of this tree.
 */

import type { Box, BoxTree } from './layout/boxes.js';
import type { BackgroundImage } from './css/style.js';
import { urlOf } from './css/style.js';
import type { Len } from './css/values.js';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Nothing painted, something paintable, something contentful. */
export type PaintTimingState = 0 | 1 | 2;

export interface PaintTimingSeams {
  /** The viewport's width, in the units the boxes were laid out in. */
  viewportWidth: number;
  /** A rectangle in a box's own coordinates, where it is drawn. */
  drawn(rect: Rect, box: Box): Rect;
  /** Whether a replaced box shows content: an image's pixels, a canvas's
   *  picture, a drawing's fills, a field's text. `drawn` is where it is
   *  drawn, in the document's coordinates. */
  shows(box: Box, drawn: Rect): boolean;
  /** Whether a background layer's image is in. */
  loaded(url: string): boolean;
}

/** The `<video>`s whose first frame is in, as the page's realm tells it
 *  (`mediaReady`): a video shows that frame, a contentful paint. */
export const FRAMED_VIDEOS = new WeakSet<Element>();

/** Less than this across, in device pixels, is no area: `rotateY(90deg)`
 *  leaves a box 1e-14 wide. */
const EDGE_ON = 1e-6;

const INK = /[^\s​‌‍﻿]/;

/** The document's paint as Paint Timing has it (module comment). */
export function paintTimingOf(
  tree: BoxTree,
  seams: PaintTimingSeams,
): PaintTimingState {
  const rtl = tree.root.style.direction === 'rtl';
  /** Where a box is drawn, where that is an area in the scrolling area;
   *  null where it is not. */
  const inArea = (rect: Rect, box: Box): Rect | null => {
    const r = seams.drawn(rect, box);
    // a box turned edge-on is no area, whatever a cosine leaves of it
    if (!(r.width > EDGE_ON && r.height > EDGE_ON)) return null;
    if (!(r.y + r.height > 0)) return null;
    const inside = rtl ? r.x < seams.viewportWidth : r.x + r.width > 0;
    return inside ? r : null;
  };
  const opacityOf = (box: Box | null): number => {
    let product = 1;
    for (let at = box; at; at = at.parent) product *= at.style.opacity;
    return product;
  };
  const textBoxAt = (offset: number): Box | null => {
    const boxes = tree.textBoxes;
    let lo = 0;
    let hi = boxes.length - 1;
    let found: Box | null = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (boxes[mid].textStart <= offset) {
        found = boxes[mid];
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return found;
  };
  let state: PaintTimingState = 0;
  const visit = (box: Box, opacity: number): boolean => {
    const style = box.style;
    const own = opacity * style.opacity;
    // nothing under an ancestor of no opacity is painted, whatever its own
    if (!(own > 0)) return false;
    if (style.visibility === 'visible' && box.kind !== 'text') {
      const rect = { x: box.x, y: box.y, width: box.width, height: box.height };
      // where it is first: what it shows is asked only of what can be seen,
      // since a canvas's picture is read as it is asked for
      const drawn = inArea(rect, box);
      if (drawn) {
        if (contentfulBox(box, drawn, seams)) return true;
        if (state === 0 && paintsBox(box)) state = 1;
      }
    }
    if (box.lines) {
      for (const line of box.lines) {
        for (const text of line.texts) {
          const ink = tree.text.slice(text.textStart, text.textEnd);
          if (!INK.test(ink)) continue;
          const of = textBoxAt(text.textStart) ?? box;
          if (of.style.visibility !== 'visible') continue;
          if (!(opacityOf(of) > 0)) continue;
          const rect = {
            x: line.x,
            y: line.y,
            width: line.width,
            height: line.height,
          };
          if (inArea(rect, box)) return true;
        }
      }
    }
    if (
      box.marker &&
      style.visibility === 'visible' &&
      (box.marker.image || INK.test(box.marker.text))
    ) {
      const marker = {
        x: box.marker.x,
        y: box.marker.y,
        width: box.marker.layout?.width ?? box.marker.image?.width ?? 0,
        height: box.marker.layout?.height ?? box.marker.image?.height ?? 0,
      };
      if (inArea(marker, box)) return true;
    }
    for (const child of box.children) {
      if (visit(child, own)) return true;
    }
    return false;
  };
  return visit(tree.root, 1) ? 2 : state;
}

/** Whether a box shows content of its own: a replaced box's, or a
 *  background image that loaded at a size. */
function contentfulBox(
  box: Box,
  drawn: Rect,
  seams: PaintTimingSeams,
): boolean {
  if (box.replaced !== 'none' && seams.shows(box, drawn)) return true;
  const style = box.style;
  const layers: readonly BackgroundImage[] = style.backgroundImages ?? [
    style.backgroundImage,
  ];
  for (let i = 0; i < layers.length; i += 1) {
    const url = urlOf(layers[i]);
    if (url === null || !seams.loaded(url)) continue;
    const size = style.backgroundSizes?.[i] ?? style.backgroundSize;
    if (Array.isArray(size) && (zero(size[0]) || zero(size[1]))) continue;
    return true;
  }
  return false;
}

/** A length that comes to nothing whatever the box is. */
function zero(len: Len | 'auto'): boolean {
  if (typeof len === 'number') return len === 0;
  if (len === 'auto') return false;
  return len.pct === 0 && !len.px;
}

/** Whether a box paints anything at all: a colour, a gradient, a border, a
 *  shadow, an outline, a replaced box's frame. */
function paintsBox(box: Box): boolean {
  const s = box.style;
  if (box.replaced !== 'none' && box.replaced !== 'image') return true;
  if (s.backgroundColor && !transparent(s.backgroundColor)) return true;
  if (s.backgroundGradient || s.backgroundImages?.some((l) => l !== null)) {
    return true;
  }
  if (s.boxShadow?.length) return true;
  if (s.outlineStyle !== 'none' && s.outlineWidth > 0) return true;
  return (
    (s.borderTopWidth > 0 && s.borderTopStyle !== 'none') ||
    (s.borderRightWidth > 0 && s.borderRightStyle !== 'none') ||
    (s.borderBottomWidth > 0 && s.borderBottomStyle !== 'none') ||
    (s.borderLeftWidth > 0 && s.borderLeftStyle !== 'none')
  );
}

function transparent(color: string): boolean {
  if (color === 'transparent') return true;
  const m = /^rgba\(.*,\s*([\d.]+)\)$/.exec(color);
  return m !== null && Number(m[1]) === 0;
}
