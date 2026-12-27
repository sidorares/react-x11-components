// The room classic scrollbars take (CSS Overflow 3, 3.2 and 3.3): `<Html
// scrollbars="classic">`. A bar is drawn over the content by default, as an
// overlay one is, and takes no room; a classic one stands beside it, between
// a scroll container's border and its padding, and the content is laid out
// in what is left.
//
// The room is part of the box's border while it is laid out (`resolveEdges`
// adds it to `borderRight` or whichever side the bar is on), which is what
// makes everything measured from the padding box right with no other reader
// knowing: the content's width, the clip, what a positioned box is placed
// against, `clientWidth` and how far the box scrolls. Two readers have to
// know. A `width` or a `height` of the box's own is the outer box's, and the
// bar comes out of the content (`Box.setExtraX`), and what draws the box's
// own border and background takes the room back off (`ownBorders`).
import type { Element } from 'domhandler';
import type { OwnScrollbars } from '../css/cascade.js';
import type { Box } from './boxes.js';

/** The bars of a document whose scrollbars are classic. */
export interface ClassicBars {
  /** How thick a bar is, in the units the document is laid out in, and one
   *  where `scrollbar-width: thin`. */
  thickness: number;
  thin: number;
  /** Which of a container's bars its page hides, and how thick it makes
   *  them (`::-webkit-scrollbar`). */
  hidden(box: Box): OwnScrollbars;
  /** The viewport's, where something scrolls the document. */
  viewport: ViewportBars | null;
  /** Whether a bar that shows stays: a layout after a container query was
   *  answered from the one before, where a bar that went would answer it
   *  the other way again (WPT's container-queries/auto-scrollbars). */
  keeps: boolean;
  /** An element whose `auto` bars another tree's layout decided, which this
   *  one leaves as they are: what a box skips is laid out in a tree of its
   *  own for a page's read, and the box itself shows a bar for none of it. */
  decided?: Element;
}

/** The viewport's bars: what its root element says of them, and, kept from
 *  one layout to the next, which of its `auto` ones show. */
export interface ViewportBars {
  /** The root element's `scrollbar-gutter` and `scrollbar-width`, and
   *  what its page's `::-webkit-scrollbar` makes of them. */
  gutter: string;
  width: 'auto' | 'thin' | 'none';
  hidden: OwnScrollbars;
  /** Whether the document's lines run down the page, whose gutter is then
   *  the one along its bottom. */
  vertical: boolean;
  /** Whether the bar down the right, and the one along the bottom, show
   *  because the document overflows. */
  overflowsX: boolean;
  overflowsY: boolean;
}

/** The room a box's bars take on each side of it, and which of them it
 *  shows: a `scrollbar-gutter` keeps room for one that does not. */
export interface Gutter {
  top: number;
  right: number;
  bottom: number;
  left: number;
  x: boolean;
  y: boolean;
  /** Whether the bar along it is at its top, and the one down it at its
   *  left. */
  atTop: boolean;
  atLeft: boolean;
  /** Whether the bar along it, and the one down it, come and go: an `auto`
   *  one's, with no gutter kept for it. */
  comesX: boolean;
  comesY: boolean;
}

export const NO_GUTTER: Gutter = {
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  x: false,
  y: false,
  atTop: false,
  atLeft: false,
  comesX: false,
  comesY: false,
};

/** A classic bar's thickness in CSS pixels, and a thin one's: Chrome's on
 *  Linux, which a page that measures one finds. */
export const CLASSIC_BAR = 15;
export const CLASSIC_THIN_BAR = 11;

/** `bars` is the tree's being laid out, null where its bars are overlay
 *  ones; `any`, whether any box has ever had room taken, which is all a
 *  document of overlay bars is asked. */
export const gutters: { bars: ClassicBars | null; any: boolean } = {
  bars: null,
  any: false,
};

/** Each box's room for its bars, as it was last laid out. */
export const GUTTERS = new WeakMap<Box, Gutter>();

/**
 * Run `draw` with a box's border its own, its bars' room given back to its
 * padding box, which its background is drawn over (CSS Overflow 3, 3.3) and
 * its border is around.
 */
export function ownBorders(box: Box, draw: () => void): void {
  const gutter = gutters.any ? GUTTERS.get(box) : undefined;
  if (!gutter) {
    draw();
    return;
  }
  const { borderTop, borderRight, borderBottom, borderLeft } = box;
  box.borderTop = borderTop - gutter.top;
  box.borderRight = borderRight - gutter.right;
  box.borderBottom = borderBottom - gutter.bottom;
  box.borderLeft = borderLeft - gutter.left;
  try {
    draw();
  } finally {
    box.borderTop = borderTop;
    box.borderRight = borderRight;
    box.borderBottom = borderBottom;
    box.borderLeft = borderLeft;
  }
}
