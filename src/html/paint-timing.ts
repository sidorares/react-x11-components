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

import type { Element } from 'domhandler';
import type { Box, BoxTree } from './layout/boxes.js';
import type { BackgroundImage } from './css/style.js';
import { drawnShadows, urlOf } from './css/style.js';
import { corsOfKey } from './url.js';
import { namespaceOf } from './dom.js';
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
  /** The style whose background the canvas is painted with, null for
   *  none (`canvasBackground`): handed over, since what imports this is
   *  loaded where no renderer is. */
  canvas?: Box['style'] | null;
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
  // the canvas is painted whatever the size of the box its background came
  // from: a `<body>` with nothing in it is no pixels tall
  if (seams.canvas && tree.root.style.opacity > 0) {
    if (showsBackground(seams.canvas, seams)) return 2;
    state = 1;
  }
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
  const { borderImage, mask } = box.style;
  const loaded = (image: BackgroundImage): boolean => {
    const url = urlOf(image);
    return url !== null && seams.loaded(url);
  };
  return (
    showsBackground(box.style, seams) ||
    // a border's image at some width, and a mask's, which Chromium and
    // WebKit count as well
    (loaded(borderImage.source) &&
      borderImage.width.some((w) =>
        typeof w === 'object' && 'times' in w ? w.times > 0 : !zero(w),
      )) ||
    mask.images.some(loaded)
  );
}

/** Whether a background has an image that loaded, at a size. */
function showsBackground(
  style: Box['style'],
  seams: PaintTimingSeams,
): boolean {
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
  if (drawnShadows(s.boxShadow)?.length) return true;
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

/**
 * A Largest Contentful Paint candidate (Largest Contentful Paint 1, 3.2):
 * an element's image, or the text it aggregates, with where it is drawn
 * cut to the viewport. `drawnArea` is all of where an image is drawn, and
 * `natural` its natural area, which bound its size where it is drawn
 * larger than it is: `size` is the visible area, scaled down by
 * `natural / drawnArea` where that is less than 1. Areas are in the units
 * the boxes were laid out in; text has neither.
 */
export interface ContentCandidate {
  el: Element;
  /** The image's URL; '' for text. */
  url: string;
  visibleArea: number;
  drawnArea?: number;
  natural?: number;
  /** An image that fills the viewport, which Largest Contentful Paint
   *  passes over: here for an element that asks to be timed alone. */
  ground?: boolean;
  /** For an element with an `elementtiming` attribute, or in a container
   *  that is timed (`containerRootsOf`): what of the content
   *  the viewport shows, and an image's natural size (Element Timing 1). */
  timed?: { rect: Rect; width: number; height: number };
}

/** The HTML elements with a `containertiming` attribute that what `el` paints
 *  is counted for (Container Timing): itself and those around it, up to one
 *  with a `containertimingignore`, which hands on nothing. */
export function containerRootsOf(el: Element): Element[] {
  let out: Element[] | null = null;
  for (let at = el as Element | null; at; at = at.parent as Element | null) {
    const { attribs } = at;
    if (!attribs) break;
    const root = attribs.containertiming !== undefined;
    const ends = attribs.containertimingignore !== undefined;
    if (!root && !ends) continue;
    if (namespaceOf(at) !== HTML_NS) continue;
    if (root) (out ??= []).push(at);
    if (ends) break;
  }
  return out ?? NO_ROOTS;
}
const NO_ROOTS: Element[] = [];
const HTML_NS = 'http://www.w3.org/1999/xhtml';

/** A candidate as the script host is told of it, in CSS pixels: `size` is
 *  0 for one Largest Contentful Paint passes over, and `timed` for an
 *  element that asks for it, `[x, y, width, height, naturalWidth,
 *  naturalHeight]`, the rectangle from the viewport's corner. */
export interface PaintedContent {
  el: Element;
  url: string;
  size: number;
  timed?: number[];
}

export interface ContentCandidateSeams extends PaintTimingSeams {
  /** What the viewport shows, in the document's coordinates. */
  view: Rect;
  /** A replaced box's image that is in: its URL and its natural size in
   *  the units the boxes were laid out in; null for anything else. */
  imageOf(box: Box): { url: string; width: number; height: number } | null;
  /** The rectangle around an inline box's fragments; null on no line. */
  fragments(box: Box): Rect | null;
  /** A background image's natural size, in the same units, where it is in. */
  backgroundSize(url: string): { width: number; height: number } | null;
  /** The element a box's content is the content of: its own, or the one
   *  it was generated from. */
  elementOf(box: Box): Element | null;
}

/**
 * Every candidate the document paints now: each element's images whose
 * pixels are in and its background images, and the text it aggregates —
 * the text of the lines of the nearest box up that is an element's, all of
 * its fragments' rectangles unioned (Element Timing's text aggregation).
 * Nothing at no opacity, hidden, outside the viewport, of no area, or
 * text that draws nothing — transparent, with no shadow.
 */
export function contentCandidatesOf(
  tree: BoxTree,
  seams: ContentCandidateSeams,
): ContentCandidate[] {
  const out: ContentCandidate[] = [];
  const view = seams.view;
  const shown = (r: Rect): Rect => {
    const x = Math.max(r.x, view.x);
    const y = Math.max(r.y, view.y);
    const x1 = Math.min(r.x + r.width, view.x + view.width);
    const y1 = Math.min(r.y + r.height, view.y + view.height);
    return { x, y, width: Math.max(0, x1 - x), height: Math.max(0, y1 - y) };
  };
  const cut = (r: Rect): number => {
    const c = shown(r);
    return c.width * c.height;
  };
  /** What an element that asks for it (`elementtiming`) is told of beside. */
  const timed = (
    el: Element,
    r: Rect,
    size?: { width: number; height: number } | null,
  ): Pick<ContentCandidate, 'timed'> | null =>
    el.attribs.elementtiming === undefined && !containerRootsOf(el).length
      ? null
      : {
          timed: {
            rect: shown(r),
            width: size?.width ?? 0,
            height: size?.height ?? 0,
          },
        };
  /** Each element's text, as the union of where it is drawn. */
  const texts = new Map<Element, Rect>();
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
  /** Whether an inline box's opacities, up to its block, leave it ink. */
  const inkOf = (box: Box): boolean => {
    for (let at: Box | null = box; at && !at.lines; at = at.parent) {
      if (!(at.style.opacity > 0)) return false;
    }
    return true;
  };
  const ownerOf = (box: Box | null): Element | null => {
    for (let at = box; at; at = at.parent) {
      const el = seams.elementOf(at);
      if (el) return el;
    }
    return null;
  };
  const visit = (box: Box, opacity: number): void => {
    const style = box.style;
    const own = opacity * style.opacity;
    if (!(own > 0)) return;
    // an image a `::before` or a marker holds is its element's
    const el =
      seams.elementOf(box) ?? (box.replaced === 'image' ? ownerOf(box) : null);
    if (el && style.visibility === 'visible' && box.kind !== 'text') {
      // an inline box's is the rectangle around its fragments, which it
      // keeps none of itself
      const border = seams.drawn(
        box.kind === 'inline' && style.backgroundImage
          ? (seams.fragments(box) ?? box)
          : { x: box.x, y: box.y, width: box.width, height: box.height },
        box,
      );
      const image = box.replaced === 'image' ? seams.imageOf(box) : null;
      if (image) {
        // inside its border; an image's padding is rarely anything, and
        // a length of it is resolved only by layout
        // — and a border's width counts only where its style draws one:
        // the initial width is `medium` whatever the style
        const side = (w: number, st: string): number =>
          st === 'none' || st === 'hidden' ? 0 : w;
        const l = side(style.borderLeftWidth, style.borderLeftStyle);
        const r = side(style.borderRightWidth, style.borderRightStyle);
        const t = side(style.borderTopWidth, style.borderTopStyle);
        const b = side(style.borderBottomWidth, style.borderBottomStyle);
        const content = seams.drawn(
          {
            x: box.x + l,
            y: box.y + t,
            width: box.width - l - r,
            height: box.height - t - b,
          },
          box,
        );
        const area = content.width * content.height;
        const visible = cut(content);
        // an image that fills the viewport is a ground for what is over it,
        // and no candidate, as Chromium has it
        const ground = visible >= view.width * view.height;
        const asked = timed(el, content, image);
        if (visible > 0 && (!ground || asked)) {
          out.push({
            el,
            ground,
            ...asked,
            url: image.url,
            visibleArea: visible,
            drawnArea: area,
            natural: image.width * image.height,
          });
        }
      }
      const visible = cut(border);
      if (visible > 0) {
        const layers: readonly BackgroundImage[] = style.backgroundImages ?? [
          style.backgroundImage,
        ];
        for (const layer of layers) {
          const url = urlOf(layer);
          if (url === null || !seams.loaded(url)) continue;
          const size = seams.backgroundSize(url);
          out.push({
            el,
            // the address, without the modifiers a `url()` keys it by
            url: corsOfKey(url).url,
            visibleArea: visible,
            drawnArea: border.width * border.height,
            natural: size ? size.width * size.height : undefined,
            // one the canvas is painted with is the document's
            ...(style === seams.canvas ? null : timed(el, border, size)),
          });
        }
      }
    }
    if (box.lines) {
      for (const line of box.lines) {
        for (const text of line.texts) {
          const ink = tree.text.slice(text.textStart, text.textEnd);
          if (!INK.test(ink)) continue;
          const of = textBoxAt(text.textStart) ?? box;
          const s = of.style;
          if (s.visibility !== 'visible') continue;
          if (of !== box && !inkOf(of)) continue;
          if (
            transparent(s.color) &&
            !drawnShadows(s.textShadow)?.length &&
            !(
              s.textStrokeWidth > 0 &&
              !transparent(s.textStrokeColor ?? s.color)
            )
          ) {
            continue;
          }
          const l = text.layout.lines[text.layoutLine];
          if (!l) continue;
          const r = seams.drawn(
            {
              x: text.drawX + l.x,
              // its glyphs' box, as a range's rect of it is, and not the
              // engine's line, whose leading the block spaces otherwise
              y: text.drawY + l.baseline - l.ascent,
              width: l.width,
              height: l.ascent + l.descent,
            },
            box,
          );
          if (!(r.width > 0 && r.height > 0)) continue;
          const owner = ownerOf(box);
          if (!owner) continue;
          // an image button's text only stands in for its image
          if (owner.name === 'input' && owner.attribs.type === 'image') {
            continue;
          }
          const was = texts.get(owner);
          if (!was) texts.set(owner, r);
          else {
            const x = Math.min(was.x, r.x);
            const y = Math.min(was.y, r.y);
            texts.set(owner, {
              x,
              y,
              width: Math.max(was.x + was.width, r.x + r.width) - x,
              height: Math.max(was.y + was.height, r.y + r.height) - y,
            });
          }
        }
      }
    }
    for (const child of box.children) visit(child, own);
  };
  visit(tree.root, 1);
  for (const [el, rect] of texts) {
    const visible = cut(rect);
    if (visible > 0) {
      out.push({ el, url: '', visibleArea: visible, ...timed(el, rect) });
    }
  }
  return out;
}
