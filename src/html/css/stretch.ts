// `stretch()` (CSS Sizing 4, 6.2): a size that makes the box's margin box as
// large as its argument, whatever `box-sizing` says, its `auto` margins as
// none. That is the argument less the edges between the two boxes, so a
// style holds it as the length it comes to, and what it was written as
// beside it (`SizeOf.stretch`): everything that reads a size reads a length.
// Edges of pixels are known with the style (`settleStretch`), and one that
// is a percentage only once the box has something to take it of, so a box
// with any has a style of its own, its sizes set as its edges are resolved
// (`resolveStretch`).

import type { ComputedStyle, SizeOf } from './style.js';
import { AUTO, isPct } from './values.js';
import type { Len } from './values.js';

/** Whether any style has had one, which every other path asks first. */
export const stretches = { any: false };

const SIZES = [
  ['width', 'widthSize', true],
  ['minWidth', 'minWidthSize', true],
  ['maxWidth', 'maxWidthSize', true],
  ['height', 'heightSize', false],
  ['minHeight', 'minHeightSize', false],
  ['maxHeight', 'maxHeightSize', false],
] as const;

/** A length with pixels taken off it, never below nought where that can be
 *  told. */
function less(len: Len, px: number): Len {
  if (len === AUTO) return len;
  if (typeof len === 'number') return Math.max(0, len - px);
  if (!px) return len;
  if (len.of) {
    return { pct: 0, of: { max: false, args: [len, -px], weights: [1, 1] } };
  }
  return { pct: len.pct, px: (len.px ?? 0) - px };
}

const px = (len: Len): number => (typeof len === 'number' ? len : 0);

/** How much of an axis is between a style's margin box and the box its
 *  sizes are of, in pixels: a percentage as none. */
function edgesOf(style: ComputedStyle, across: boolean): number {
  const part = style.display.startsWith('table-');
  let edges =
    part && style.display !== 'table-caption'
      ? 0
      : across
        ? px(style.marginLeft) + px(style.marginRight)
        : px(style.marginTop) + px(style.marginBottom);
  if (style.boxSizing === 'border-box') return edges;
  const border = (kind: string, width: number): number =>
    kind === 'none' || kind === 'hidden' ? 0 : width;
  if (across) {
    edges += px(style.paddingLeft) + px(style.paddingRight);
    edges += border(style.borderLeftStyle, style.borderLeftWidth);
    edges += border(style.borderRightStyle, style.borderRightWidth);
  } else {
    edges += px(style.paddingTop) + px(style.paddingBottom);
    edges += border(style.borderTopStyle, style.borderTopWidth);
    edges += border(style.borderBottomStyle, style.borderBottomWidth);
  }
  return edges;
}

/** Set each `stretch()` of a style to the length it comes to, once its
 *  edges are known, and a flex basis against the axis its parent lays it
 *  out along. */
export function settleStretch(
  style: ComputedStyle,
  parent: ComputedStyle | null,
): void {
  const sizes = style as unknown as Record<string, Len>;
  for (const [size, field, across] of SIZES) {
    const arg = style[field]?.stretch;
    if (arg === undefined) continue;
    sizes[size] = less(arg, edgesOf(style, across));
  }
  const basis = style.flexBasisSize?.stretch;
  if (basis !== undefined) {
    const row = !parent || parent.flexDirection.startsWith('row');
    const across = row === (!parent || parent.writingMode === 'horizontal-tb');
    style.flexBasis = less(basis, edgesOf(style, across));
  }
}

const EDGES = [
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
] as const;

/** Whether a style has a `stretch()` and an edge that is a percentage. */
export function stretchesByBox(style: ComputedStyle): boolean {
  return (
    SIZES.some(([, field]) => style[field]?.stretch !== undefined) &&
    EDGES.some((edge) => isPct(style[edge]))
  );
}

/** Set a box's own style's `stretch()`s by the edges the box came to, from
 *  its margin box to the one its sizes are of across it and down it. */
export function resolveStretch(
  style: ComputedStyle,
  across: number,
  down: number,
): void {
  const sizes = style as unknown as Record<string, Len>;
  for (const [size, field, x] of SIZES) {
    const arg = (style[field] as SizeOf | null)?.stretch;
    if (arg !== undefined) sizes[size] = less(arg, x ? across : down);
  }
}
