// The corner a box is dragged larger by (`resize`, CSS Basic User Interface
// 4, 4.1): which boxes have one and which way each goes, where it is, the
// mark drawn in it, and the size a drag leaves in the element's `style`, as
// a browser leaves it. The press and the drag are the node's
// (`HtmlViewNode.resizeAt`), and the pointer's events `<Html>`'s.

import type { ComputedStyle } from './css/style.js';
import type { Box } from './layout/boxes.js';
import { ownBorders } from './layout/gutters.js';
import { isScroller } from './layout/scroll.js';

/** The side of the corner, in CSS pixels, as Chrome has it with no bars. */
export const CORNER = 15;

/** The axes a box is resized along, on the page. */
export interface Resizes {
  x: boolean;
  y: boolean;
  /** Whether the corner is the left one: a right-to-left box's in a
   *  horizontal flow, which grows that way. */
  left: boolean;
}

/** What is drawn by something mounted over the box, and may be resized all
 *  the same. */
const MOUNTED = new Set(['textarea', 'frame']);

/** Whether a box's corner resizes it, and which way; null for one that has
 *  none: `resize` applies to a scroll container and to what a text area or a
 *  frame is, and to no box a pseudo-element generates. */
export function resizesOf(box: Box, style: ComputedStyle): Resizes | null {
  const how = style.passive.resize;
  // asked of every box a paint reaches
  if (how === undefined) return null;
  if (how === 'none' || box.pseudo || !box.el) return null;
  if (!MOUNTED.has(box.replaced ?? '') && !isScroller(box)) return null;
  const across = style.writingMode === 'horizontal-tb';
  const inline = how === 'inline';
  const both = how === 'both';
  return {
    x:
      both ||
      how === 'horizontal' ||
      ((inline || how === 'block') && inline === across),
    y:
      both ||
      how === 'vertical' ||
      ((inline || how === 'block') && inline !== across),
    left: across && style.direction === 'rtl',
  };
}

/** The corner, in the coordinates the box is laid out in: inside its
 *  borders, and no more than a third of the box each way, or a press in the
 *  middle of a small text area takes hold of it and puts no caret there. */
export function cornerOf(
  box: Box,
  left: boolean,
  scale: number,
): { x: number; y: number; width: number; height: number } {
  let x0 = 0;
  let y0 = 0;
  let x1 = 0;
  let y1 = 0;
  // a classic bar's room is in the border as it is laid out, and the corner
  // is where the two bars meet
  ownBorders(box, () => {
    x0 = box.x + box.borderLeft;
    y0 = box.y + box.borderTop;
    x1 = box.x + box.width - box.borderRight;
    y1 = box.y + box.height - box.borderBottom;
  });
  const side = CORNER * scale;
  const width = Math.max(0, Math.min(side, (x1 - x0) / 3));
  const height = Math.max(0, Math.min(side, (y1 - y0) / 3));
  return { x: left ? x0 : x1 - width, y: y1 - height, width, height };
}

/** What the mark is drawn with, a canvas's context and a paint's alike. */
export interface MarkContext {
  strokeStyle: string;
  lineWidth: number;
  beginPath?(): void;
  moveTo?(x: number, y: number): void;
  lineTo?(x: number, y: number): void;
  stroke?(): void;
}

/** Two strokes across the corner, as every engine marks one. */
export function drawCorner(
  ctx: MarkContext,
  at: { x: number; y: number; width: number; height: number },
  left: boolean,
  scale: number,
  dark: boolean,
): void {
  if (!ctx.beginPath || !ctx.moveTo || !ctx.lineTo || !ctx.stroke) return;
  const inset = 3 * scale;
  if (at.width <= inset * 2 || at.height <= inset * 2) return;
  const bottom = at.y + at.height - inset;
  const outer = left ? at.x + inset : at.x + at.width - inset;
  const way = left ? 1 : -1;
  ctx.strokeStyle = dark ? 'rgba(255, 255, 255, 0.6)' : 'rgba(0, 0, 0, 0.5)';
  ctx.lineWidth = scale;
  ctx.beginPath();
  // no longer than a small box's corner has room for
  const most = Math.min(8 * scale, at.width - inset, at.height - inset);
  for (const reach of [most, most / 2]) {
    ctx.moveTo(outer + way * reach, bottom);
    ctx.lineTo(outer, bottom - reach);
  }
  ctx.stroke();
}

/** The cursor over the corner. */
export function cornerCursor(how: Resizes): string {
  if (!how.x) return 'ns-resize';
  if (!how.y) return 'ew-resize';
  return how.left ? 'nesw-resize' : 'nwse-resize';
}

/** A `style` attribute with one of its declarations set, any it had of the
 *  property taken out: the last of a page's own `width` would win over one
 *  put before it. */
export function withDeclaration(
  style: string,
  property: string,
  value: string,
): string {
  const kept: string[] = [];
  let from = 0;
  let depth = 0;
  let quote = '';
  for (let i = 0; i <= style.length; i += 1) {
    const c = style[i];
    if (i < style.length) {
      if (c === '\\') {
        i += 1;
        continue;
      }
      if (quote) {
        if (c === quote) quote = '';
        continue;
      }
      if (c === '"' || c === "'") quote = c;
      else if (c === '(' || c === '[' || c === '{') depth += 1;
      else if (c === ')' || c === ']' || c === '}') depth -= 1;
      if (c !== ';' || depth > 0) continue;
    }
    const one = style.slice(from, i).trim();
    from = i + 1;
    const name = /^[\w-]+(?=\s*:)/.exec(one)?.[0].toLowerCase();
    if (one && name !== property) kept.push(one);
  }
  kept.push(`${property}: ${value}`);
  return `${kept.join('; ')};`;
}
