// `display: flex`, delegated to Yoga.
//
// This is the one formatting context here that is *not* written out, and the
// reason is that the engine is already in the process. react-x11 lays every
// box out with Yoga and exports it as `react-x11/yoga` precisely so a package
// doing layout of its own does not bring a second copy — a node created by
// one instance cannot be inserted into a tree owned by another. So a flex
// container builds a small Yoga tree, asks it, and reads the answer back.
//
// Flexbox is also the algorithm where writing it out would be the *worst*
// trade: it is long, it is subtle (`flex-basis: auto` vs `content`, min-size
// floors, wrapping with `align-content`), and a wrong answer is silently
// wrong rather than obviously wrong. Block flow, floats and margin collapsing
// are none of those things, which is why they are written out here — the line
// is drawn at "would a bug be visible", not at "is there a library".
//
// The bridge in both directions is `setMeasureFunc`: every flex item is a
// leaf with a measure function, and the function lays the item's content out
// with *this* engine — which for a nested flex container means a second,
// independent Yoga pass inside the measure call. Not a nested Yoga node:
// that would need the whole child subtree mirrored into Yoga's tree, and the
// measure seam already answers the only question the outer pass asks. What
// the leaf shape costs is a layout: an item the flex pass made taller or
// shorter than its content, which lays what is in it out by its height — a
// flex or grid container, or a box holding a percentage of a height — is
// laid out again at that height (`layoutItemAt`).
//
// What a call into Yoga costs, a box of one line does not pay: nearly every
// flex box is one, and its nodes are `LineNode`s, which answer what Yoga
// answers to the bit with no bridge to cross (`flex-line.ts`). So nothing below
// knows which it has.
import { Yoga, layoutLoaded } from 'react-x11/yoga';
import type { Config as YogaConfig, Node as YogaNode } from 'react-x11/yoga';

import { AUTO, gapOf, isPct, resolve, resolveOrNull } from '../css/values.js';
import { copyComputedStyle, scrollsAlong } from '../css/style.js';
import { tagOf } from '../dom.js';
import type { ComputedStyle, ContentSize, SizeOf } from '../css/style.js';
import { Box, FLEX_LINES, inOrder, isBlank } from './boxes.js';
import { drawsGapRules } from '../gap-rules.js';
import {
  forgetSizes,
  stretchHeight,
  selfFlips,
  FLEXED_HEIGHT,
  LINE_HEIGHT,
  LINE_WIDTH,
  FLEX_ROOM,
  MIN_CONTENT_PROBE,
  STRETCHED_ACROSS,
  USED_HEIGHT,
  boxRatio,
  centreButton,
  clampHeight,
  sizedBy,
  sizedWidth,
  clampWidth,
  contentSizedWidth,
  boundingWords,
  exactMinContent,
  intrinsicWidth,
  narrowestOf,
  measureIntrinsicWidth,
  moveTo,
  ownIntrinsic,
  percentBaseInside,
  percentHeightsIn,
  takesPercentHeights,
  percentPadding,
  positionOutOfFlow,
  replacedRatio,
  transferredHeight,
  transferredWidth,
  narrowestAtHeight,
  widestAtHeight,
  heightFromWidth,
  heightThroughRatio,
  widthFromHeight,
  resolveEdges,
  keepLaid,
  mayKeepLaid,
  keptPartial,
  partialsMade,
  handedQuirk,
  noContentSize,
} from './block.js';
import { layoutGrid, putRowsUp } from './css-grid.js';
import { layoutGridLanes } from './grid-lanes.js';
import { balancedLines } from './flex-balance.js';
import { LineNode, onOneLine } from './flex-line.js';
import {
  baselineKind,
  centralBaseline,
  dominantBaselineOf,
  firstAlignedBaselineIn,
  itemBaselineOf,
  lastAlignedBaselineIn,
  mirroredBaselineIn,
  mirroredLastBaselineIn,
  replacedBaseline,
} from './inline.js';
import { TABLE_CONTENT } from './table.js';
import {
  FRAMES,
  framed,
  frameTurn,
  pageRectOf,
  reflects,
  turnsUp,
  stacksAgainst,
} from './writing.js';
import type { LaidUnder, LayoutContext } from './block.js';
import type { FlexNode } from './flex-line.js';
import type { FontsLike } from './inline.js';
import { isFieldset, legendPlacedIn } from './fieldset.js';

// `react-x11/yoga` re-exports yoga's own declarations, so the node shape and
// the enum constants are typed rather than written out here and cast at every
// call, which is what this had to do while the engine was reached through
// `react-x11/ntk` (a deliberately loose record).
const Y = Yoga;

/** Whether a box of one line is laid out on `LineNode`s, which a test turns
 *  off to hold them to Yoga. */
let lineNodes = true;
export function lineNodesOn(on: boolean): void {
  lineNodes = on;
}

/** How many nodes Yoga has made here, for a test to count them. */
let yogaNodes = 0;
export function yogaNodesMade(): number {
  return yogaNodes;
}

/** A node of a flex box: of a line, or Yoga's. */
function flexNode(inLine: boolean): FlexNode {
  if (inLine) return new LineNode();
  yogaNodes += 1;
  return Y.Node.create(flexConfig());
}

/** An item of a flex box of more than one line (`onOneLine`). */
interface YogaItem {
  box: Box;
  node: YogaNode;
  laid: Laid;
}

/**
 * The config this engine's flex trees are made in: off the pixel grid, as
 * the rest of its layout is, since its paint snaps each box's edges. On
 * the grid, Yoga rounds a measured item's size up and the next item's
 * start to the nearest, and two items that met at a fraction overlapped
 * by a pixel. Its own, not core's, whose grid its own layout keeps.
 */
let config: YogaConfig | null = null;
function flexConfig(): YogaConfig {
  if (config === null) {
    config = Y.Config.create();
    config.setPointScaleFactor(0);
  }
  return config;
}

/**
 * Lay out a flex container's children. Returns the content height.
 *
 * Falls back to the block path when the engine's assembly has not loaded.
 * `createRoot()` awaits it, so the only way to reach that is a mock backend
 * with no root at all, where there are no pixels to be wrong about anyway.
 *
 * `layoutLoaded()` rather than probing `Yoga.Node`: until the assembly lands
 * that property is a getter that **throws** with a message about the engine
 * not being loaded, so the probe this used to do could not fall back — it
 * raised the very error it was written to avoid.
 */
export function layoutFlex(
  box: Box,
  ctx: LayoutContext,
  contentWidth: number,
  /** Its collapsed items, each with how large its line was across with it
   *  there; `'lines'` while that is found (`layoutCollapsed`). */
  struts?: ReadonlyMap<Box, number> | 'lines',
): number {
  // a grid container is one of these to the box tree, and laid out apart
  if (box.style.gridLanes) {
    const height = layoutGridLanes(box, ctx, contentWidth);
    putRowsUp(box, height);
    return height;
  }
  if (box.style.grid) return layoutGrid(box, ctx, contentWidth);
  if (!layoutLoaded()) return layoutAsBlockFallback(box, ctx, contentWidth);
  // Each flex box in a flex item runs its Yoga pass inside the measure of
  // the one around it, and Yoga's own stack runs out at about a hundred and
  // fifty of them — a `RuntimeError` out of the layout. Past this many, one
  // is laid out as blocks: the markup of a broken page, not of a design.
  const depth = ctx.flexDepth ?? 0;
  if (depth >= FLEX_DEPTH) return layoutAsBlockFallback(box, ctx, contentWidth);

  const kept = keptRow(box, ctx);
  if (kept !== null) return kept;

  if (struts === undefined && box.children.some(isCollapsedItem)) {
    return layoutCollapsed(box, ctx, contentWidth);
  }

  const inLine = lineNodes && onOneLine(box.style);
  const root = flexNode(inLine);
  applyContainer(root, box.style);
  // the gaps, a percentage of the content box's size along them where it
  // has one, and else of nothing (CSS Box Alignment 3, 8.3)
  const rowGap = gapOf(box.style.rowGap, percentBaseInside(box));
  const columnGap = gapOf(box.style.columnGap, contentWidth);
  if (rowGap) root.setGap(Y.GUTTER_ROW, rowGap);
  if (columnGap) root.setGap(Y.GUTTER_COLUMN, columnGap);
  // Laid out at no width limit — a flex item's max-content measured, a
  // table column's — the container is as wide as its content, which Yoga
  // works out from an `auto` width. Handed an infinite one, it took it for
  // a width, grew a `flex: 1` item to fill it, placed its text at 1.7e38,
  // and the measure that asked came back vast: a row beside such an item
  // was squeezed to wrap every word.
  const bounded = Number.isFinite(contentWidth);
  // The content box's height, where it is definite: a length or a
  // percentage that resolves, or what `aspect-ratio` makes of the width —
  // less the padding and borders a `border-box` height holds, which put
  // `h-16 py-2 items-center` eight pixels low. Where it is not, the limits
  // on it, so a column `min-h-screen` gives its `flex-1` the rest — or the
  // height the column it is an item of flexed it to (`USED_HEIGHT`), which
  // its items are laid out in and take no percentage of.
  const definite = percentBaseInside(box);
  const own = Number.isFinite(definite);
  const height = USED_HEIGHT.get(box) ?? (own ? definite : null);
  // the limits on its content box's height where it has none of its own
  let floor = 0;
  let ceiling = Infinity;
  // the one line of a box that does not wrap is as large across as its
  // collapsed items leave it
  const gone = typeof struts === 'object' && box.style.flexWrap === 'nowrap';
  const strut = gone ? Math.max(0, ...struts.values()) : 0;
  if (height !== null) root.setHeight(height);
  else {
    root.setHeightAuto();
    const extra = box.verticalExtra;
    const min = Math.max(
      // — a fieldset's least height is its own, and not the box's in it that
      // its items are laid out in (HTML 15.3.13; WPT's css-flexbox/
      // fieldset-as-container-justify-center)
      isFieldset(box) ? 0 : clampHeight(box, extra) - extra,
      box.style.flexDirection.startsWith('row') ? strut : 0,
    );
    if (min > 0) {
      floor = min;
      root.setMinHeight(min);
    }
    const max = clampHeight(box, Infinity) - extra;
    if (Number.isFinite(max)) {
      ceiling = Math.max(0, max);
      root.setMaxHeight(ceiling);
    }
  }

  const flowing: Box[] = [];
  const legend = legendPlacedIn(box);
  for (const child of box.children) {
    if (child.kind === 'text' && isBlank(child.text)) continue;
    if (child.outOfFlow) {
      positionOutOfFlow(child, box, ctx, true);
      continue;
    }
    if (child === legend) continue;
    if (gone && isCollapsedItem(child)) continue;
    flowing.push(child);
  }
  // in `order`: Yoga places its children in the order they were given
  inOrder(box, flowing);

  // Whether a line weighs its items one against another as it shrinks
  // them, each by its flex base size (CSS Flexbox 9.7, step 4c): the one
  // line of a row that does not wrap, two or more of whose items may
  // shrink. One that shrinks alone comes to the room the rest leave it,
  // whatever its base, and a line of a row that wraps is too narrow for
  // an item only where that is alone on it.
  const weighs =
    box.style.flexWrap === 'nowrap' &&
    box.style.flexDirection.startsWith('row') &&
    flowing.filter((child) => child.style.flexShrink > 0).length > 1;

  const items: { box: Box; node: FlexNode; laid: Laid }[] = [];
  for (const child of flowing) {
    const node = flexNode(inLine);
    flexItemsLaid += 1;
    resolveEdges(child, contentWidth);
    const laid: Laid = {
      width: NaN,
      height: NaN,
      tall: NaN,
      set: NaN,
      stretch: NaN,
      main: NaN,
      least: NaN,
      most: NaN,
      basis: NaN,
      sized: false,
      content: NaN,
      fitted: NaN,
      base: NaN,
      narrowest: NaN,
      held: NaN,
      minimum: NaN,
      auto: false,
      across: false,
      unstretched: NaN,
      refit: null,
      sizing: false,
    };
    applyItem(
      node,
      child,
      ctx,
      contentWidth,
      laid,
      height !== null,
      own ? definite : NaN,
      weighs,
    );
    root.insertChild(node, items.length);
    items.push({ box: child, node, laid });
  }

  // A box of more than one line has Yoga's nodes (`onOneLine`), of which the
  // steps only it takes ask more than a line's answer
  const yogaRoot = root as YogaNode;
  const yogaItems = items as YogaItem[];

  // Yoga gives the one item that may both grow and shrink, where no other
  // may do either, no flex base size in a box of a size, since it fills the
  // box whatever its base is: CalculateLayout.cpp's `singleFlexChild`. On
  // lines of a box that wraps it fills its line, and what breaks the line is
  // its base: `flex: 1 1 300px` beside `flex: none` in a row of 100 kept them
  // on one line, where it breaks. A second item that may shrink by nothing
  // anyone can see is what stops it. Only where Yoga would take it: an item
  // that grows and does not shrink is no such item, and a share of nothing
  // given there was no harm until a maximum stopped the item that grows. A
  // grow factor next to the item's comes to nothing in Yoga's float32 sum,
  // so with the item frozen at its maximum what is left of the sum is 0, and
  // it shared the rest out as NaN, or held the item at its least: Bootstrap's
  // `col` beside a `col-3`, `max-width: 58%`, came out as wide as its
  // longest word. A shrink factor is never asked of a line that wraps, whose
  // items fit it at their hypothetical sizes.
  if (box.style.flexWrap !== 'nowrap' && items.length > 1) {
    const flexible = items.filter(
      ({ box: { style } }) => style.flexGrow || style.flexShrink,
    );
    const only = flexible.length === 1 ? flexible[0].box.style : null;
    if (only && only.flexGrow > 0 && only.flexShrink > 0) {
      const other = items.find((item) => item !== flexible[0])!;
      other.node.setFlexShrink(NO_SHRINKING);
    }
  }

  // A column that wraps is as wide as its content box, but each of its
  // lines is as wide as its widest item, every item `fit-content` across
  // (CSS Flexbox 9.4, steps 7 and 8), and so is placed across here and not
  // by Yoga (`crossLines`). Yoga stretched an item to the box wherever the
  // column had room for every item down it — with no height, always — so a
  // line was the box's width, an item wider at its narrowest ran out of
  // it, and `align-content` had no room to centre or end a line in. And
  // stretching a line, it laid each stretched item out again at its height
  // less its top and bottom margins and plus its side ones (its multi-line
  // pass adds the margins across a column where it means the ones down
  // it), and added what `space-around` puts between lines to its width. So
  // Yoga lays the box out with every item at its line's start, where it
  // measures each `fit-content` (`innerWidth`) and down the column as wide
  // as that, as the specification measures a line's items (9.2, step 3),
  // and the lines one more pixel apart than they are, so that each line
  // starts where the last does not and says which items are on it.
  const crossed = wrapsColumn(box.style, contentWidth);
  if (crossed) {
    root.setAlignContent(Y.ALIGN_FLEX_START);
    root.setGap(Y.GUTTER_COLUMN, columnGap + 1);
    for (const { node } of items) node.setAlignSelf(Y.ALIGN_FLEX_START);
  }
  if (bounded) root.setWidth(contentWidth);

  const direction =
    box.style.direction === 'rtl' ? Y.DIRECTION_RTL : Y.DIRECTION_LTR;
  const row = box.style.flexDirection.startsWith('row');
  const baselines =
    row &&
    (box.style.alignItems === 'baseline' ||
      items.some(({ box: child }) => child.style.alignSelf === 'baseline'));
  // and items aligned by their last baselines, which Yoga sets at their
  // lines' ends, where that falls back to, and which are set together
  // there once their baselines are known (`lastBaselineLines`)
  const lastBaselines =
    row &&
    items.some(
      ({ box: child }) => baselineGroup(box.style, child.style) === 'last',
    );
  // An `auto` margin across a row that wraps takes the room its line has
  // past the item (CSS Flexbox 8.1, 9.6), where Yoga's pass that sets the
  // items across their lines reads an item's alignment and not its
  // margins: it stretched one with `margin-top: auto` to its line, and set
  // one with a height at its line's start. So Yoga is told the alignment
  // the margins come to (`autoAcross`), which it then places it by.
  if (row && box.style.flexWrap !== 'nowrap') {
    const reverse = box.style.flexWrap === 'wrap-reverse';
    for (const { box: child, node } of items) {
      const aligned = autoAcross(child.style, reverse);
      if (aligned) node.setAlignSelf(ALIGN[aligned]);
    }
  } else if (baselines) {
    // Yoga takes a row aligned by baselines through that pass whether it
    // wraps or not, and sets an item with an `auto` margin there by its
    // baseline: at the top, where the margin puts it at the bottom, and
    // every item beside it as far down as its height reached. That item
    // takes no part in aligning the line by baselines (9.4 step 8), and
    // Yoga is told the alignment its margins come to.
    for (const { box: child, node } of items) {
      const aligned = autoAcross(child.style, false);
      if (aligned) node.setAlignSelf(ALIGN[aligned]);
    }
  }
  // Items aligned by their baselines, which Yoga cannot see, are told they
  // are at their lines' starts, which is where one is that shares its line
  // with no other (8.3); those that do share one are lined up by their
  // baselines once those are known (`baselineLines`), and the row laid out
  // again. Told an item is aligned by its baseline, Yoga sizes each line
  // of the row as the most any item on it reaches down to its bottom edge
  // — a baseline, to Yoga — and the largest bottom margin besides,
  // whichever items those are, and stretches the items on the line to
  // that: a row of no height of its own was as tall as both, and
  // `align-content` had that much less room to share out. And it takes a
  // row that does not wrap through its pass for lines, which sets the one
  // line there as tall as its items and not the row: an item centred or at
  // the end of a row of a height was centred or ended in the items'
  // height. Told none is, it takes neither. A line of a row that wraps in
  // reverse starts at its bottom, where Yoga sets them as well.
  const started = new Set<Box>();
  if (baselines || lastBaselines) {
    for (const { box: child, node } of items) {
      const group = baselineGroup(box.style, child.style);
      if (group === 'first') {
        node.setAlignSelf(Y.ALIGN_FLEX_START);
        started.add(child);
      } else if (group === 'last' && byBaseline(box.style, child.style)) {
        // a first baseline in the last group, as an item whose lines
        // stack the other way has it, is set at the line's end
        node.setAlignSelf(Y.ALIGN_FLEX_END);
      }
    }
    if (box.style.alignItems === 'baseline') {
      root.setAlignItems(Y.ALIGN_FLEX_START);
    }
  }
  // frozen at its least size on the one line of a box that does not
  // wrap, by a basis where Yoga takes one along the main axis
  // (`applyItem`'s `setBasis`)
  const hold: Hold = {
    frozen: box.style.flexWrap === 'nowrap',
    basis: row ? bounded : height !== null,
  };
  const layout = (): void =>
    root.calculateLayout(
      bounded ? contentWidth : Number.NaN,
      height ?? Number.NaN,
      direction,
    );
  // Down a column that wraps, the items Yoga stretches across their lines
  // come out of its layout at another height than it sized them at, where
  // their side margins are not their top and bottom ones (`unstretch`):
  // laid out so that each has the height it was sized at
  const restretched =
    row || hold.frozen ? [] : stretchedDown(yogaRoot, yogaItems);
  const sized = bounded ? contentWidth : null;
  // and across a row that wraps, the items Yoga stretches across lines
  // `align-content` spaces out come out of its layout as tall as their
  // line and the room after it as well (`unspace`): laid out so that each
  // is as tall as its line, where the box has room to space them out in —
  // a height, or a minimum one — and with the lines at its start where it
  // may be too short for them, a height or a maximum one
  const spaced =
    row &&
    bounded &&
    !hold.frozen &&
    (height !== null || floor > 0 || ceiling < Infinity) &&
    spacesLines(box.style);
  const ask =
    restretched.length > 0
      ? (): void => unstretch(yogaItems, restretched, sized, layout)
      : spaced
        ? (): void =>
            unspace(
              yogaRoot,
              yogaItems,
              box.style.flexWrap === 'wrap-reverse',
              layout,
            )
        : layout;
  // The one line of a box that does not wrap is shared out by CSS
  // Flexbox 9.7 where Yoga's answer for it may not be what that makes of
  // it (`resolveLine`): along a row of a width, or down a column of a
  // height or of limits on one, where a line may have room to share out
  const line: FlexLine | null =
    hold.frozen &&
    (row ? bounded : height !== null || floor > 0 || ceiling < Infinity)
      ? {
          resolved: false,
          size: row ? contentWidth : (height ?? NaN),
          floor,
          ceiling,
          between: betweenOf(items, row, row ? columnGap : rowGap),
          probe: row && contentWidth === MIN_CONTENT_PROBE,
        }
      : null;
  // and the lines of a box that wraps may have room left over, where a
  // row has a width to have it in: Yoga's answer for one every item of
  // which that may grow its maximum stops is put right (`cappedLines`) —
  // broken into lines as Yoga breaks them, at the box's size along them
  const roomy = !hold.frozen && (row ? bounded : true);
  const breaks = row ? contentWidth : (height ?? Infinity);
  // each item's size along the main axis, read the once a layout (`Laid`)
  const read = (): void => {
    for (const { node, laid } of items) {
      laid.main = row ? node.getComputedWidth() : heightOf(node, laid);
    }
  };
  const calculate = (): void => {
    // a line shared out here is again, before Yoga places it: an item
    // since held at its content's size is frozen there (`autoMinimums`)
    if (line?.resolved) shareOut(items, row, line, hold);
    ask();
    read();
    if (line && !line.resolved) {
      const room = Number.isNaN(line.size)
        ? root.getComputedHeight()
        : line.size;
      if (resolveLine(items, row, line, room, hold, ask)) read();
    } else if (roomy) {
      const room = row ? contentWidth : (height ?? root.getComputedHeight());
      const gap = row ? columnGap : rowGap;
      if (cappedLines(items, row, room, breaks, gap, hold, ask)) read();
    }
  };
  // Along the one line of a row of a width, what Yoga is asked before the
  // line is settled is its widths: shared out again here (`resolveLine`),
  // and its items held at their least (`autoMinimums`), the line's sizes
  // are what this engine makes of them, and no height Yoga has of an item
  // has a say in them. So those passes are sizing ones (`Laid.sizing`), an
  // item answering its height from what it has rather than laid out at
  // each width Yoga tries, and one pass after them lays each out at the
  // width it comes to. Laid out at each, a webmail page's panes were laid
  // out at their widest, at what Yoga made of the row and at what the
  // line came to, in each of three rows inside one another: its message
  // list some fifty times a layout.
  // the nodes `breakBalanced` put between lines, freed with the rest
  let breakNodes: YogaNode[] = [];
  const sizing = row && line !== null && !line.probe;
  if (sizing) for (const { laid } of items) laid.sizing = true;
  ctx.flexDepth = depth + 1;
  try {
    if (!row && !hold.frozen && height === null && ceiling < Infinity) {
      const tall = tallestLine(box.style, items, rowGap, layout);
      if (tall < ceiling - NEAR) root.setHeight(Math.max(floor, tall));
    }
    // the lines of `flex-wrap: balance` broken where it breaks them: a
    // row's at its width, and a column's at its height, or the greatest
    // one it may have (`crossed`: its lines are placed across it here)
    if (row && bounded && box.style.flexBalance) {
      breakNodes = breakBalanced(
        box,
        yogaRoot,
        yogaItems,
        true,
        contentWidth,
        columnGap,
        rowGap,
        (height !== null || floor > 0) &&
          SHARES_ROOM.has(crossContent(box.style)),
        ask,
      );
    } else if (!row && box.style.flexBalance) {
      const breaksAt = height ?? ceiling;
      if (breaksAt < Infinity || leastLines(box.style) > 1) {
        breakNodes = breakBalanced(
          box,
          yogaRoot,
          yogaItems,
          false,
          breaksAt,
          rowGap,
          0,
          false,
          ask,
          height === null ? floor : null,
        );
      }
    }
    calculate();
    // an item Yoga shrank under what its content comes to is kept to it,
    // and the row is laid out again (`autoMinimums`) — which may shrink
    // another under its own, a few times over at most
    for (
      let pass = 0;
      pass < 4 && autoMinimums(items, row, ctx, contentWidth, hold);
      pass += 1
    ) {
      calculate();
    }
    if (sizing) {
      // each frozen at the width it came to, as this engine meant it
      // (`meant`), which Yoga then asks it at alone — not at its flex base
      // size first, the row's whole width for an item `width: 100%` — and
      // with the heights it was answered forgotten, which it would keep for
      // an item asked again at a width it had
      for (const { node, laid } of items) {
        laid.sizing = false;
        const at = meant(
          laid.main,
          laid.held,
          laid.fitted,
          laid.set,
          laid.stretch,
          laid.width,
        );
        laid.held = at;
        node.setFlexGrow(0);
        node.setFlexShrink(0);
        node.setFlexBasis(at);
        node.markDirty();
      }
      ask();
      read();
    }
    // and along a row, a least or a greatest height of `stretch` is what
    // an item's margins leave of its line, which is sized only now (CSS
    // Sizing 4, 6.1; CSS Flexbox 9.4): a line of a box that wraps is as
    // tall as its tallest item, and the one line of a box with no height
    // of its own as tall as the box came to, within its limits
    if (row && stretchLimitsOnLines(box.style, items, height, rowGap, root)) {
      calculate();
    }
    // and down a column that wraps, a least or a greatest width of
    // `stretch` is what its margins leave of its line's width, as wide as
    // its widest item, where the box's is no line's
    if (
      !row &&
      box.style.flexWrap !== 'nowrap' &&
      stretchWidthsOnLines(box.style, items, contentWidth, columnGap)
    ) {
      calculate();
    }
  } finally {
    ctx.flexDepth = depth;
  }

  if (!bounded && !row && box.style.flexWrap !== 'nowrap') {
    noteColumnLines(box, yogaItems);
  }

  // The lines of a row that wraps are as tall as their tallest items, each
  // as tall as its content across (CSS Flexbox 9.4, steps 7 and 8), and
  // `align-content` stretches lines short of the box to it, or centres
  // them, or ends them, past its edges where they are taller (step 9).
  // Handed the box's height as a size, Yoga measures a stretched item at it
  // wherever the row has room along it for every item, and so its line is
  // the box's height: an item taller than the box was squashed to it, and a
  // line `align-content` centres stayed at the box's top. Where that is so
  // (`heldLine`), the box is held to its height from both sides instead,
  // and laid out again: Yoga measures each item as at most that tall, which
  // its content passes where it is taller — the maximum a percentage, as a
  // minimum and a maximum that are the same are a size to Yoga. Only there,
  // which takes in the one line `space-around` and `space-evenly` centre,
  // and not where the row is measured for its widest, which is laid out
  // for its width alone.
  if (
    row &&
    bounded &&
    height !== null &&
    box.style.flexWrap !== 'nowrap' &&
    heldLine(box, ctx, items, height, contentWidth, columnGap)
  ) {
    root.setHeightAuto();
    root.setMinHeight(height);
    yogaRoot.setMaxHeightPercent(100);
    // and a percentage height resolved: Yoga takes one inside a box it
    // does not hold to a size for none, and measured `h-1/2` as tall as
    // its content
    if (own) {
      for (const { box: child, node } of items) {
        const set = child.style.height;
        if (!isPct(set)) continue;
        const down =
          child.style.boxSizing === 'border-box' ? 0 : child.setExtraY;
        node.setHeight(resolve(set, definite) + down);
      }
    }
    ctx.flexDepth = depth + 1;
    try {
      calculate();
    } finally {
      ctx.flexDepth = depth;
    }
  }

  // Yoga aligns the lines of a box that wraps in one pass of its own, which
  // drops a margin (`lineMarginFix`), and keeps the margins of one that
  // does not, which it takes through that pass only where it is told an
  // item is aligned by its baseline: here, never
  const lined = box.style.flexWrap !== 'nowrap';
  const across = crossed
    ? crossLines(box.style, yogaItems, contentWidth, columnGap)
    : undefined;
  let bottom = placeItems(
    box,
    ctx,
    items,
    row,
    own,
    lined,
    contentWidth,
    height ?? root.getComputedHeight(),
    started,
    across,
  );
  // Items that share a line and are aligned by their baselines are laid
  // out by the flex layout again, set at their lines' starts with the
  // margins that put their baselines together (`baselineLines`), which
  // makes each line as tall as that does: their top margins, or where the
  // lines start at the bottom, their bottom ones
  const lines =
    started.size > 1
      ? baselineLines(
          box.style,
          items,
          box.style.writingMode === 'horizontal-tb' ? null : ctx.engine,
        )
      : null;
  const ends = lastBaselines
    ? lastBaselineLines(
        box.style,
        items,
        box.style.writingMode === 'horizontal-tb' ? null : ctx.engine,
      )
    : null;
  if (lines || ends) {
    const reverse = box.style.flexWrap === 'wrap-reverse';
    const edge = reverse ? Y.EDGE_BOTTOM : Y.EDGE_TOP;
    for (const line of lines ?? []) {
      line.forEach(({ node }, i) => {
        node.setMargin(edge, line.margins[i]);
      });
    }
    // those aligned by their last baselines on the side their lines end
    const end = reverse ? Y.EDGE_TOP : Y.EDGE_BOTTOM;
    for (const line of ends ?? []) {
      line.forEach(({ node }, i) => {
        node.setMargin(end, line.margins[i]);
      });
    }
    ctx.flexDepth = depth + 1;
    try {
      calculate();
    } finally {
      ctx.flexDepth = depth;
    }
    bottom = placeItems(
      box,
      ctx,
      items,
      row,
      own,
      lined,
      contentWidth,
      height ?? root.getComputedHeight(),
      started,
    );
  }

  // a column's items aligned by their baselines across it
  // (`columnBaselines`), laid out again set together
  const sideways = row ? null : columnBaselines(box.style, items, ctx.engine);
  if (sideways && crossed) {
    // a column that wraps, set line by line as `crossLines` has it
    bottom = placeItems(
      box,
      ctx,
      items,
      row,
      own,
      lined,
      contentWidth,
      height ?? root.getComputedHeight(),
      started,
      crossLines(box.style, yogaItems, contentWidth, columnGap, sideways),
      true,
    );
  } else if (sideways) {
    alignColumn(box.style, items, sideways);
    ctx.flexDepth = depth + 1;
    try {
      calculate();
    } finally {
      ctx.flexDepth = depth;
    }
    bottom = placeItems(
      box,
      ctx,
      items,
      row,
      own,
      lined,
      contentWidth,
      height ?? root.getComputedHeight(),
      started,
      undefined,
      true,
    );
  }

  const contentHeight = root.getComputedHeight();
  noteAutoMargins(
    box.style,
    items,
    row,
    bounded ? contentWidth : root.getComputedWidth(),
    height ?? contentHeight,
    columnGap,
    rowGap,
    across,
  );
  if (drawsGapRules(box) || struts === 'lines') {
    noteRuledLines(
      box,
      yogaItems,
      row,
      row
        ? (height ?? contentHeight)
        : bounded
          ? contentWidth
          : root.getComputedWidth(),
      row ? rowGap : columnGap,
    );
  }
  // The nodes this made, the root first, which leaves its children with no
  // parent to be taken out of one at a time. `freeRecursive` asked the root
  // for each child, and the engine hands a node back as a new object each
  // time: a fifth of the calls into Yoga in a page of cards.
  root.free();
  for (const { node } of items) node.free();
  for (const node of breakNodes) node.free();
  const content = Math.max(contentHeight, bottom - box.contentY);
  noteRow(box, ctx, flowing, content);
  return content;
}

/** Whether a flex item is collapsed (CSS Flexbox 1, 4.4). */
function isCollapsedItem(child: Box): boolean {
  return (
    child.style.visibility === 'collapse' &&
    !child.outOfFlow &&
    child.kind !== 'text'
  );
}

/**
 * Lay out a flex box some of whose items are `visibility: collapse` (CSS
 * Flexbox 1, 4.4): each is gone from its line, the gap beside it with it,
 * and holds its line as large across as it was with the item there, so that
 * a menu whose items come and go stays as tall. So the lines are found with
 * every item in them, and the box laid out again with each such item a
 * strut of that size: no item at all in a box of one line, and in one that
 * wraps an item of no size along it, which may come to be on another line.
 */
function layoutCollapsed(
  box: Box,
  ctx: LayoutContext,
  contentWidth: number,
): number {
  layoutFlex(box, ctx, contentWidth, 'lines');
  const struts = new Map<Box, number>();
  for (const line of FLEX_LINES.get(box) ?? []) {
    for (const item of line.items) {
      if (isCollapsedItem(item)) struts.set(item, line.size);
    }
  }
  FLEX_LINES.delete(box);
  const row = box.style.flexDirection.startsWith('row');
  const own = new Map<Box, ComputedStyle>();
  for (const [item, size] of struts) {
    own.set(item, item.style);
    const gap = row
      ? gapOf(box.style.columnGap, contentWidth)
      : gapOf(box.style.rowGap, percentBaseInside(box));
    item.style = strutStyle(item.style, row, size, gap);
    forgetSizes(item);
  }
  try {
    return layoutFlex(box, ctx, contentWidth, struts);
  } finally {
    for (const [item, style] of own) {
      if (box.style.flexWrap === 'nowrap') {
        // out of its line, where the line starts
        moveTo(item, box.contentX, box.contentY);
        item[row ? 'width' : 'height'] = 0;
      }
      item.style = style;
      forgetSizes(item);
    }
  }
}

/** A collapsed item's style as it is laid out on a line: `size` across it
 *  and nothing along it, less the gap beside it. */
function strutStyle(
  style: ComputedStyle,
  row: boolean,
  size: number,
  gap: number,
): ComputedStyle {
  const out = copyComputedStyle(style);
  out.width = out.minWidth = row ? 0 : size;
  out.height = out.minHeight = row ? size : 0;
  out.maxWidth = out.maxHeight = 'none';
  out.widthKeyword = out.minWidthKeyword = out.maxWidthKeyword = null;
  out.heightKeyword = out.minHeightKeyword = out.maxHeightKeyword = null;
  out.widthSize = out.minWidthSize = out.maxWidthSize = null;
  out.heightSize = out.minHeightSize = out.maxHeightSize = null;
  out.flexBasis = AUTO;
  out.flexBasisKeyword = out.flexBasisSize = null;
  out.flexGrow = out.flexShrink = 0;
  out.aspectRatio = null;
  out.alignSelf = 'flex-start';
  out.alignSelfText = 'flex-start';
  out.marginTop = out.marginLeft = 0;
  out.marginRight = row ? -gap : 0;
  out.marginBottom = row ? 0 : -gap;
  out.paddingTop = out.paddingRight = out.paddingBottom = out.paddingLeft = 0;
  out.borderTopWidth = out.borderRightWidth = 0;
  out.borderBottomWidth = out.borderLeftWidth = 0;
  return out;
}

/**
 * The layout of a long row that comes to the same at any width: where each
 * of its items stands in it, and what that was laid out from.
 *
 * A row of items that neither grow nor shrink, one after another from its
 * start, puts them in the same places however wide it is: nothing it shares
 * out is any of theirs, so its width is no input of its layout. A webmail
 * page's strip of 2,499 senders is one, `overflow: hidden` around a few that
 * show, and every step of a window's edge laid it out at the width it had
 * come to: a Yoga node for each item, each asked what it already knew, to
 * find where it already stood. 38 ms of a step's 96, for a row with nothing
 * in it to lay out.
 *
 * Only from `ROW_FROM` items: what a short row costs is what checking it
 * costs, and most rows are short.
 */
interface Row {
  /** What a later layout keeps it by (`mayKeepLaid`). */
  pass: number;
  under: LaidUnder;
  scale: number | undefined;
  fonts: FontsLike | null;
  /** The height its content box had to be laid out in: its own, and the
   *  limits on it. */
  definite: number;
  least: number;
  most: number;
  /** Its items, each with the layout it had (`Box.layoutSerial`), which a
   *  probe may since have made another. Anything else that changes one
   *  forgets the row (`forgetSizes`). */
  items: Box[];
  serials: number[];
  /** From its content box's corner where each stands, and how tall it is:
   *  three numbers an item. */
  places: Float64Array;
  /** How tall its content came to. */
  height: number;
}

const ROWS = new WeakMap<Box, Row>();

/** How many items a row has before its layout is kept (`Row`). */
const ROW_FROM = 64;

/** How many items Yoga has been given, for a test to count what a layout
 *  runs it over. */
let flexItemsLaid = 0;
export function flexItemsMade(): number {
  return flexItemsLaid;
}

/** The limits on a box's content height, where it has none of its own. */
function heightLimits(box: Box): [least: number, most: number] {
  const extra = box.verticalExtra;
  return [clampHeight(box, extra) - extra, clampHeight(box, Infinity) - extra];
}

/**
 * Whether a flex box's items are placed from its start, whatever its width:
 * along one line of a row running as the page reads. `center`, `flex-end`
 * and `space-between` place them by how much room there is, and a row
 * reversed or from the right by where it ends.
 */
function placesFromItsStart(style: ComputedStyle): boolean {
  return (
    style.flexDirection === 'row' &&
    style.flexWrap === 'nowrap' &&
    style.direction !== 'rtl' &&
    (style.justifyContent === 'normal' ||
      style.justifyContent === 'flex-start' ||
      style.justifyContent === 'start') &&
    typeof style.columnGap === 'number'
  );
}

/**
 * Whether an item comes to the same whatever the row's width: it neither
 * grows nor shrinks, and nothing that sizes it is a percentage of the row,
 * or the room in it — `auto` margins, a keyword like `fit-content`.
 */
function sizedApartFromItsRow(child: Box): boolean {
  const style = child.style;
  return (
    (child.kind === 'block' || child.kind === 'flex') &&
    !style.grid &&
    style.flexGrow === 0 &&
    style.flexShrink === 0 &&
    (style.flexBasis === AUTO || typeof style.flexBasis === 'number') &&
    (style.width === AUTO || typeof style.width === 'number') &&
    (style.minWidth === AUTO || typeof style.minWidth === 'number') &&
    (style.maxWidth === 'none' || typeof style.maxWidth === 'number') &&
    style.widthKeyword === null &&
    style.minWidthKeyword === null &&
    style.maxWidthKeyword === null &&
    typeof style.marginLeft === 'number' &&
    typeof style.marginRight === 'number' &&
    typeof style.paddingLeft === 'number' &&
    typeof style.paddingRight === 'number'
  );
}

/** Note a long row's layout, where it comes to the same at any width. */
function noteRow(
  box: Box,
  ctx: LayoutContext,
  items: readonly Box[],
  height: number,
): void {
  // a probe says nothing of the row, and may leave what it had
  if (ctx.probing) return;
  ROWS.delete(box);
  if (
    items.length < ROW_FROM ||
    ctx.reused === undefined ||
    !placesFromItsStart(box.style) ||
    box.children.some((child) => child.outOfFlow) ||
    !items.every(sizedApartFromItsRow)
  ) {
    return;
  }
  const places = new Float64Array(items.length * 3);
  items.forEach((item, i) => {
    places[i * 3] = item.x - box.contentX;
    places[i * 3 + 1] = item.y - box.contentY;
    places[i * 3 + 2] = item.height;
  });
  const [least, most] = heightLimits(box);
  ROWS.set(box, {
    pass: ctx.reusePass!,
    under: ctx.under,
    scale: ctx.scale,
    fonts: ctx.engine,
    definite: percentBaseInside(box),
    least,
    most,
    items: items.slice(),
    serials: items.map((item) => item.layoutSerial),
    places,
    height,
  });
}

/**
 * Give a long row the layout it had, where that is the one it would come to
 * (`Row`): each item kept and put where it stands in the row, and how tall
 * its content came to, or null where it is to be laid out. No probe keeps
 * one, since it asks what the row holds, nor a layout that keeps nothing.
 */
function keptRow(box: Box, ctx: LayoutContext): number | null {
  const row = ROWS.get(box);
  if (row === undefined || ctx.reused === undefined || ctx.probing) return null;
  const earlier = row.pass !== ctx.reusePass;
  if (earlier && !mayKeepLaid(box, ctx, row)) return null;
  const [least, most] = heightLimits(box);
  if (
    !Object.is(row.definite, percentBaseInside(box)) ||
    row.least !== least ||
    row.most !== most
  ) {
    return null;
  }
  const { serials, items, places } = row;
  const { blockers } = ctx.blockers!;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item.layoutSerial !== serials[i] || (earlier && blockers.has(item))) {
      return null;
    }
  }
  const left = box.contentX;
  const top = box.contentY;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (earlier) keepLaid(item, ctx);
    item.height = places[i * 3 + 2];
    moveTo(item, left + places[i * 3], top + places[i * 3 + 1]);
  }
  return row.height;
}

/**
 * A replaced row item's automatic least width, its border box (CSS
 * Flexbox 4.5): its natural width, or through its ratio what a height of
 * its own makes of it, and no more than a width of its own, within its
 * `max-width`. Null where it has neither a natural width nor a ratio to
 * take one through.
 */
export function replacedMinimum(
  box: Box,
  containingWidth: number,
  stretched = false,
): number | null {
  const style = box.style;
  const hx = style.boxSizing === 'border-box' ? box.horizontalExtra : 0;
  const outer = replacedContent(box, contentHeight(box, stretched));
  if (outer === null) return null;
  let content = outer - box.horizontalExtra;
  // a control a percentage width compresses has the rest of that width for
  // its content, the percentage of nothing (CSS Sizing 3, 5.2.2): a text
  // field `width: 100%` beside a button shrinks to the room it leaves,
  // where it kept its natural width (WPT's flex-item-compressible-001)
  if (noContentSize(box)) {
    content = Math.max(0, (resolveOrNull(style.width, 0) ?? 0) - hx);
  }
  const width = resolveOrNull(style.width, containingWidth);
  if (width !== null) content = Math.min(content, Math.max(0, width - hx));
  if (style.maxWidth !== 'none') {
    const most = resolveOrNull(style.maxWidth, containingWidth);
    if (most !== null) content = Math.min(content, Math.max(0, most - hx));
  }
  return content + box.horizontalExtra;
}

/** A replaced item's content height where one is definite: its own, or the
 *  one its row stretches it to. */
function contentHeight(box: Box, stretched: boolean): number | null {
  const own = resolveOrNull(box.style.height, box.percentHeightBase);
  if (own !== null) {
    const edges = box.style.boxSizing === 'border-box' ? box.verticalExtra : 0;
    return Math.max(0, own - edges);
  }
  const outer =
    box.style.heightKeyword === 'stretch'
      ? stretchHeight(box)
      : stretched
        ? stretchedHeight(box)
        : null;
  return outer === null ? null : outer - box.verticalExtra;
}

/** A replaced item's content size, its border box (CSS Flexbox 4.5, 9.2.3):
 *  what its ratio makes of a content height that is definite, or its natural
 *  width, within what its ratio makes of its least and greatest heights,
 *  whatever its own width says. Null where it has neither. */
function replacedContent(
  box: Box,
  height: number | null,
  room: number | null = null,
): number | null {
  const style = box.style;
  const own = ownIntrinsic(box);
  const ratio = replacedRatio(box);
  const vx = style.boxSizing === 'border-box' ? box.verticalExtra : 0;
  const base = box.percentHeightBase;
  let content: number | null =
    height !== null && ratio > 0
      ? height * ratio
      : own && !(own.missing & 1)
        ? own.width
        : own && !(own.missing & 2) && ratio > 0
          ? own.height * ratio
          : null;
  if (content === null) {
    // with a ratio alone, the room it is asked in
    if (room === null || !(ratio > 0)) return null;
    content = room;
  }
  // and through its ratio, within its least and greatest heights, the least
  // winning (CSS 2.1 10.7): `max-height: 5px; min-height: 10px` on an image
  // 100px square held its content at 5 where it is 10 (WPT's
  // flex-aspect-ratio-img-column-011)
  if (ratio > 0) {
    const most =
      style.maxHeight === 'none' ? null : resolveOrNull(style.maxHeight, base);
    if (most !== null)
      content = Math.min(content, Math.max(0, most - vx) * ratio);
    const least =
      style.minHeight === AUTO ? null : resolveOrNull(style.minHeight, base);
    if (least !== null)
      content = Math.max(content, Math.max(0, least - vx) * ratio);
  }
  return content + box.horizontalExtra;
}

/** A replaced element's content height at a content width, whatever its own
 *  height says: what its ratio makes of the width, or its natural height. */
function replacedHeight(box: Box, width: number): number | null {
  const ratio = replacedRatio(box);
  if (ratio > 0) return Math.max(0, width) / ratio;
  const own = ownIntrinsic(box);
  return own && !(own.missing & 2) ? own.height : null;
}

/** A replaced item's content height where it has no natural height and no
 *  ratio to make one: the default object size's, 150 pixels, which the
 *  builder leaves in `Intrinsic` for the axis `missing` names (CSS Sizing
 *  3, 5.1, "use 150px for the height"). Down a column its automatic minimum
 *  is the lesser of that and a height of its own (CSS Flexbox 4.5; WPT's
 *  `flex-aspect-ratio-img-column-017`), where it was its own. Null where it
 *  has a natural height or a ratio, or is no such box. */
function defaultObjectHeight(box: Box): number | null {
  const own = ownIntrinsic(box);
  if (!own || !(own.missing & 2) || replacedRatio(box) > 0) return null;
  return own.height;
}

/** A replaced row item's content size, its border box, or with a ratio alone
 *  the room it is in. Null where it has neither. */
function replacedBasis(box: Box, containingWidth: number): number | null {
  const room =
    Number.isFinite(containingWidth) && containingWidth !== MIN_CONTENT_PROBE
      ? Math.max(
          0,
          containingWidth -
            box.marginLeft -
            box.marginRight -
            box.horizontalExtra,
        )
      : null;
  return replacedContent(box, contentHeight(box, true), room);
}

/** A column item's flex base size where it is replaced and no width of its
 *  is definite: what its ratio makes of its natural width, within its limits
 *  across, its content box's. */
function replacedTall(
  box: Box,
  width: number,
  containingWidth: number,
): number | null {
  const own = ownIntrinsic(box);
  const extra = box.horizontalExtra;
  const natural =
    own && !(own.missing & 1)
      ? clampWidth(box, own.width + extra, containingWidth) - extra
      : width;
  return replacedHeight(box, natural);
}

/** A row item's `flex-basis: content`, its border box: its max-content
 *  width, or a replaced element's content's. */
function contentBasis(
  box: Box,
  ctx: LayoutContext,
  containingWidth: number,
): number {
  if (box.kind === 'replaced') {
    const own = replacedBasis(box, containingWidth);
    if (own !== null) return own;
  }
  // a ratio's is a definite height through it, whatever the width says
  const fromRatio = ratioBasis(box);
  if (fromRatio !== null) return fromRatio;
  const room = Math.max(0, containingWidth - box.marginLeft - box.marginRight);
  return contentSizedWidth(box, ctx, 'max-content', room, containingWidth);
}

/**
 * The border-box width a row item's ratio makes of a definite height: its
 * own, a length or a percentage of a flex box of a definite height, or the
 * one line of such a flex box that stretches it across (CSS Flexbox 9.2,
 * 9.4). Null where it has no ratio or no such height.
 */
function ratioBasis(box: Box): number | null {
  const style = box.style;
  const aspect = style.aspectRatio;
  const flex = box.parent;
  if (!aspect || box.kind === 'replaced' || !flex) return null;
  const height = resolveOrNull(style.height, percentBaseInside(flex));
  let outer: number | null;
  if (height !== null) {
    outer =
      style.boxSizing === 'border-box'
        ? Math.max(height, box.setExtraY)
        : height + box.setExtraY;
  } else {
    outer = stretchedHeight(box);
    if (outer === null) return null;
  }
  return widthFromHeight(box, clampHeight(box, outer));
}

/** The border-box height the one line of a row of a definite height stretches
 *  an item to (CSS Flexbox 9.4), or null where it does not. */
function stretchedHeight(box: Box): number | null {
  const style = box.style;
  const flex = box.parent;
  if (!flex || style.height !== AUTO || style.heightKeyword) return null;
  const room = percentBaseInside(flex);
  const align =
    style.alignSelf === AUTO ? flex.style.alignItems : style.alignSelf;
  if (
    align !== 'stretch' ||
    flex.style.flexWrap !== 'nowrap' ||
    !Number.isFinite(room) ||
    style.marginTop === AUTO ||
    style.marginBottom === AUTO
  ) {
    return null;
  }
  return Math.max(room - box.marginTop - box.marginBottom, box.verticalExtra);
}

/** A column item's flex base size where it has a ratio and a width of
 *  its own, its border box: the width, within its limits, through the
 *  ratio. */
function ratioHeightBasis(box: Box, containingWidth: number): number | null {
  const style = box.style;
  if (style.width === AUTO || style.widthKeyword || box.kind === 'replaced') {
    return null;
  }
  const set = resolveOrNull(style.width, containingWidth);
  if (set === null) return null;
  const outer =
    style.boxSizing === 'border-box'
      ? Math.max(set, box.setExtraX)
      : set + box.setExtraX;
  return heightFromWidth(box, clampWidth(box, outer, containingWidth));
}

/** Lay each item out where the flex layout put it, at the size it gave it,
 *  and answer where the lowest ends. `started` are items set at their
 *  lines' starts whatever their own alignment says (`baselineLines`). */
function placeItems(
  box: Box,
  ctx: LayoutContext,
  items: readonly { box: Box; node: FlexNode; laid: Laid }[],
  row: boolean,
  /** Whether the flex box has a definite height. */
  own: boolean,
  /** Whether Yoga aligned the lines in its pass that drops a margin. */
  lined: boolean,
  /** The flex box's content width: its items' containing block's. */
  contentWidth: number,
  /** The flex box's content height. */
  contentHeight: number,
  started?: ReadonlySet<Box>,
  /** Where each item is across a column that wraps (`crossLines`). */
  crossed?: ReadonlyMap<Box, Across>,
  /** Whether a column's items are set by their baselines across it
   *  already (`columnBaselines`), rather than at one edge. */
  sideways = false,
): number {
  // from the content box's top, wherever it is: a box laid out where it
  // stands is above the origin once its document is scrolled, and counting
  // from 0 took the distance it is above it for the height of what it holds
  let bottom = box.contentY;
  // the lines of a row that wraps in reverse are turned round to run up it
  const reverse = row && box.style.flexWrap === 'wrap-reverse';
  // the left edge a column's items aligned by baselines share, where it
  // does not wrap (`baselineEdge`); a column that wraps is `crossed`
  const edge =
    row || sideways || box.style.flexWrap !== 'nowrap'
      ? NaN
      : baselineEdge(box.style, items);
  const justified = row
    ? justifyYogaLines(box.style, items, contentWidth)
    : null;
  const placements = items.map(({ box: child, node, laid }) => {
    const placed = crossed?.get(child);
    const across =
      lined && !placed
        ? lineMarginFix(box.style, child, node, row, own, started?.has(child))
        : 0;
    const height = row ? heightOf(node, laid) : laid.main;
    const atEdge =
      !placed &&
      !Number.isNaN(edge) &&
      byBaseline(box.style, child.style, false);
    const x = placed
      ? placed.x
      : atEdge
        ? edge
        : node.getComputedLeft() +
          (row ? (justified?.get(child) ?? 0) : across);
    // which Yoga turns an item round in by the height it laid it out at, and
    // not the one it is (`unspace`)
    const y =
      node.getComputedTop() +
      (row ? across : 0) +
      (reverse ? node.getComputedHeight() - height : 0);
    const width = placed
      ? placed.width
      : meant(
          row ? laid.main : node.getComputedWidth(),
          laid.set,
          laid.stretch,
          laid.width,
          row ? laid.held : NaN,
        );
    return { x, y, width, height, alongYoga: !placed && !atEdge };
  });
  flushFar(items, placements, contentWidth, contentHeight);
  if (alignsSafely(box.style, items)) {
    keepSafe(box.style, items, placements, row, contentWidth, contentHeight);
  }
  for (let i = 0; i < items.length; i += 1) {
    const { box: child, laid } = items[i];
    const { width, height: itemHeight } = placements[i];
    const left = box.contentX + placements[i].x;
    const top = box.contentY + placements[i].y;
    // The item is laid out again at the width the flex pass settled on: the
    // measure function answered a question, and the answer is not a layout —
    // its line breaks were computed against a width that may have changed
    // when a sibling grew. Unless the last answer was at that width, which
    // is a layout the item still has (Yoga's widths are float32s).
    // Its height is definite where the flex layout made it so (CSS Flexbox
    // 9.8): stretched across a row's line, or flexed in a column of a height
    // of its own, or from a basis that is one. What is in it takes its
    // percentages of that — the `h-full` in a stretched sidebar — where they
    // had nothing to be of, and the item is laid out again for them; and so is
    // one that is a flex or grid container itself, whose own items are laid
    // out in that height (9.4, step 11: "redo layout for its contents,
    // treating this used size as its definite cross size").
    const definite = row
      ? stretches(child, box.style)
        ? itemHeight
        : null
      : own || typeof child.style.flexBasis === 'number'
        ? itemHeight
        : null;
    layoutItemAt(
      child,
      ctx,
      left,
      top,
      width,
      itemHeight,
      laid,
      definite,
      contentWidth,
      !row,
    );
    // to the end of its margin box, as Yoga measured the box: a negative
    // margin takes the item's end back in, which Codex's search field
    // hangs a pixel over its form's border with, top and bottom
    bottom = Math.max(bottom, top + child.height + child.marginBottom);
  }
  return bottom;
}

/** Where an item is, its border box, from its flex box's content box. */
interface Placement {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Whether `x` is where Yoga put the item, and not where this engine set
   *  it across a column that wraps or by a baseline. */
  alongYoga?: boolean;
}

/**
 * Move an item Yoga set flush with its flex box's far side, right or bottom,
 * to end where the box does. Yoga lays out in float32 and the box is sized
 * in float64: `width: 40.1px` is 40.099998474121094 to Yoga, so the last
 * item of a `space-between` line, one an `auto` margin pushes to the end and
 * the last of lines stretched or spaced across the box ended that much short
 * of the box, where every engine ends it at the box's edge
 * (crbug.com/40437604; WPT's `*-rounding` tests read both back). The near
 * side is 0 to both, so an item that starts there is left as it is: its far
 * side is its size, which this does not change.
 */
function flushFar(
  items: readonly { box: Box }[],
  placements: Placement[],
  width: number,
  height: number,
): void {
  /** How far an item from `from` to `to` moves to end at `room`. */
  const by = (from: number, to: number, room: number): number =>
    Number.isFinite(room) &&
    to !== room &&
    Math.abs(to - room) <= Math.max(1, Math.abs(room)) * FLOAT32_ROUNDING &&
    !(Math.abs(from) <= NEAR)
      ? room - to
      : 0;
  items.forEach(({ box }, i) => {
    const at = placements[i];
    if (at.alongYoga) {
      at.x += by(
        at.x - box.marginLeft,
        at.x + at.width + box.marginRight,
        width,
      );
    }
    at.y += by(
      at.y - box.marginTop,
      at.y + at.height + box.marginBottom,
      height,
    );
  });
}

/** How far, of its size, a length can be from where float32 has it: a few
 *  of float32's 2^-23. */
const FLOAT32_ROUNDING = 1e-6;

/** Whether anything in a flex box is aligned `safe`: nothing in a
 *  `-webkit-box`, which its own properties pack and align. */
function alignsSafely(
  style: ComputedStyle,
  items: readonly { box: Box }[],
): boolean {
  if (style.webkitBox !== null) return false;
  return (
    style.justifyContentText.startsWith('safe ') ||
    style.alignItemsText.startsWith('safe ') ||
    style.alignContentText.startsWith('safe ') ||
    items.some(({ box }) => box.style.alignSelfText.startsWith('safe '))
  );
}

/**
 * Set what is aligned `safe` and runs past what it is aligned in at the
 * start of that (CSS Box Alignment 3, 4.4): a line's items along it, an item
 * across it, and the lines across the box. `start` is the box's own, by its
 * writing mode, and not an end of its axes: a row reversed or wrapped in
 * reverse starts at its left and its top as any does. Yoga has no such
 * alignment, so it is told the position and what it came to is moved. An
 * item can run past its line only where that is the one line of a box that
 * does not wrap, a line being as tall as what is on it.
 */
function keepSafe(
  style: ComputedStyle,
  items: readonly { box: Box; node: FlexNode }[],
  placements: readonly Placement[],
  row: boolean,
  width: number,
  height: number,
): void {
  if (!Number.isFinite(width)) return;
  const rtl = style.direction === 'rtl';
  const index = new Map(items.map(({ box }, i) => [box, i]));
  /** How far these are moved along an axis to start where the room does. */
  const back = (which: readonly number[], x: boolean): number => {
    let low = Infinity;
    let high = -Infinity;
    for (const i of which) {
      const { box } = items[i];
      const at = placements[i];
      const from = x ? at.x - box.marginLeft : at.y - box.marginTop;
      const to = x
        ? at.x + at.width + box.marginRight
        : at.y + at.height + box.marginBottom;
      low = Math.min(low, from);
      high = Math.max(high, to);
    }
    const room = x ? width : height;
    if (high - low <= room + NEAR) return 0;
    return x && rtl ? room - high : -low;
  };
  const move = (which: readonly number[], x: boolean): void => {
    const by = back(which, x);
    for (const i of which) {
      if (x) placements[i].x += by;
      else placements[i].y += by;
    }
  };
  if (style.justifyContentText.startsWith('safe ')) {
    for (const line of itemLines(style, items, row)) {
      move(
        line.map(({ box }) => index.get(box)!),
        row,
      );
    }
  }
  if (style.flexWrap !== 'nowrap') {
    if (style.alignContentText.startsWith('safe ')) {
      move([...index.values()], !row);
    }
    return;
  }
  items.forEach(({ box: { style: own } }, i) => {
    const text =
      own.alignSelf === AUTO ? style.alignItemsText : own.alignSelfText;
    if (text.startsWith('safe ')) move([i], !row);
  });
}

function layoutItemAt(
  box: Box,
  ctx: LayoutContext,
  x: number,
  y: number,
  width: number,
  height: number,
  laid: Laid,
  /** Its border box's height where the flex layout made it definite. */
  definite: number | null,
  /** The flex box's content width, the item's containing block's. */
  containing: number,
  /** Whether its height is the one the flex layout gave it, in a column,
   *  whatever its own says: flexed, it is shrunk as well as grown. */
  column = false,
): void {
  // a replaced item is the size the flex layout made it — flexed,
  // stretched — which its natural size was only the start of
  if (box.kind === 'text' || box.kind === 'break' || box.kind === 'replaced') {
    box.x = x;
    box.y = y;
    box.width = width;
    box.height = height;
    return;
  }
  const sameWidth = Math.abs(laid.width - width) <= 0.01;
  // The content height the item is laid out at, where the flex layout gave
  // it one that is not its own already: NaN where its content says how
  // tall it is.
  let tall = NaN;
  // A flex or grid container shares its height out among its items: an
  // `auto` margin takes what is free of it (8.1), a `flex: 1` grows into it
  // (9.7), its lines are as tall as it (9.4), its `fr` rows fill it. So it
  // is laid out in the height the flex layout gave it, definite or not —
  // the one a column with no height of its own flexed it to is its used
  // size all the same (9.7), and `min-h-screen flex flex-col` around a
  // `flex-1 flex items-center` centres what is in that. At its content's
  // own height there is nothing to share, and the layout it has is that
  // one: the tallest card of a row is laid out the once. A table shares
  // what it is given past its rows among them (`layoutTable`), and a
  // height short of them is none it can have: it is laid out again where
  // it was given more — or less than a height of its own, which it takes
  // in place of that one, down to its rows.
  const given = definite ?? (column ? height : null);
  let shares = false;
  // and an orthogonal flow's lines run down all of it: laid out at its
  // content's height, its text stayed at the top of an item that starts it
  // at the bottom, or centres it
  const orthogonal = framed.any && FRAMES.has(box);
  if (
    given !== null &&
    (box.kind === 'flex' || box.kind === 'table' || orthogonal)
  ) {
    const natural = naturalHeight(box, ctx, width, containing, laid);
    shares =
      box.kind === 'flex' || orthogonal
        ? !(Math.abs(natural - given) <= 0.01)
        : !(natural >= given - 0.01) ||
          (box.style.height !== AUTO && natural > given + 0.01);
  }
  if (given !== null) {
    const inner = Math.max(0, given - box.verticalExtra);
    if (Object.is(inner, percentBaseInside(box))) {
      // the height it has of its own
    } else if (shares || (definite !== null && takesPercentHeights(box))) {
      tall = inner;
    }
  }
  // `measureBox` lays the box out at (0, 0); re-running it at the final width
  // and then moving it is one pass, not two, because the second call is the
  // one whose result is kept — or no pass, where the last layout was at
  // this width and this height. An item Yoga never measured has none, NaN,
  // and is laid out.
  if (column && definite === null && basisHidesHeight(box)) {
    // a height of its own is none to what is in it, as its basis is not it —
    // but the one its own flex layout shares out
    FLEXED_HEIGHT.set(box, NaN);
    if (box.kind === 'flex') {
      USED_HEIGHT.set(box, Math.max(0, height - box.verticalExtra));
    }
    try {
      layoutAt(box, ctx, width, containing, laid);
    } finally {
      FLEXED_HEIGHT.delete(box);
      USED_HEIGHT.delete(box);
    }
    laid.width = NaN;
  } else if (sameWidth && Object.is(laid.tall, tall)) box.height = laid.height;
  else if (Number.isNaN(tall)) {
    layoutNaturally(box, ctx, width, containing, laid);
  } else {
    // what is in it takes its percentages of a definite height alone (9.8)
    // — and an orthogonal flow's inline size always is, a column's share of
    // it or not (CSS Writing Modes 4, 7.3; WPT's percentage-heights-003)
    const heights =
      definite !== null || orthogonal ? FLEXED_HEIGHT : USED_HEIGHT;
    heights.set(box, tall);
    try {
      layoutAt(box, ctx, width, containing, laid);
    } finally {
      heights.delete(box);
    }
    laid.width = box.width;
    laid.height = box.height;
    laid.tall = tall;
  }
  // A stretched item is taller than its content, and the box has to say so
  // or its background stops short of the row — and it is no taller than its
  // line where its content is, or than what its ratio makes of its width:
  // its height is the line's (CSS Flexbox 9.4, step 11). But for a table,
  // whose rows are the least it can be, however short its line (CSS 2.1
  // 17.5.3, as a height of its own is; Blink: "Tables can't shrink below
  // their min-intrinsic size").
  if (
    height > box.height ||
    ((column || definite !== null) && box.kind !== 'table')
  ) {
    box.height = height;
  }
  // and a button's content is centred in the height it came to
  centreButton(box);
  moveTo(box, x, y);
}

/** Whether a column item's height is not the flex layout's to make definite,
 *  in a column of no definite height: one of its own that its flex basis is
 *  not, being its content, or a percentage of that column's height, which is
 *  its content (CSS Flexbox 7.2.3). What is in it has no height to take a
 *  percentage of, whatever its own says (9.8), as in Chrome. */
function basisHidesHeight(box: Box): boolean {
  const { height, flexBasis, flexBasisKeyword } = box.style;
  return (
    height !== AUTO &&
    (flexBasis !== AUTO || flexBasisKeyword !== null) &&
    typeof flexBasis !== 'number' &&
    box.kind !== 'replaced' &&
    percentHeightsIn(box)
  );
}

// What a new Yoga node already is is not said again. A call into the
// engine costs more than the arithmetic it asks for, and a Tailwind page is
// a flex box in every list item: saying every default made the calls into
// Yoga two fifths of laying one out. A node's defaults are column, no wrap,
// start, stretch, start (for its lines), no growing, no shrinking, `auto`
// basis and size, and nothing on any edge.

function applyContainer(node: FlexNode, style: ComputedStyle): void {
  const direction = FLEX_DIRECTION[style.flexDirection] ?? Y.FLEX_DIRECTION_ROW;
  if (direction !== Y.FLEX_DIRECTION_COLUMN) node.setFlexDirection(direction);
  const wrap = WRAP[style.flexWrap] ?? Y.WRAP_NO_WRAP;
  if (wrap !== Y.WRAP_NO_WRAP) (node as YogaNode).setFlexWrap(wrap);
  const justify = JUSTIFY[mainJustify(style)] ?? Y.JUSTIFY_FLEX_START;
  if (justify !== Y.JUSTIFY_FLEX_START) node.setJustifyContent(justify);
  const items = ALIGN[style.alignItems] ?? Y.ALIGN_STRETCH;
  if (items !== Y.ALIGN_STRETCH) node.setAlignItems(items);
  const lines = ALIGN[crossContent(style)] ?? Y.ALIGN_STRETCH;
  if (lines !== Y.ALIGN_FLEX_START) node.setAlignContent(lines);
}

function applyItem(
  node: FlexNode,
  box: Box,
  ctx: LayoutContext,
  containingWidth: number,
  laid: Laid,
  /** Whether the flex box has a height its items are laid out in. */
  tall: boolean,
  /** That height where it is definite, and a percentage may be of it, and
   *  else NaN: one a column flexed the box to is not (`USED_HEIGHT`). */
  definite: number,
  /** Whether its line weighs it against another as it shrinks them, by
   *  their flex base sizes (`layoutFlex`). */
  weighed: boolean,
): void {
  const style = box.style;
  const own = Number.isFinite(definite);
  const row = box.parent?.style.flexDirection.startsWith('row') ?? true;
  LINE_HEIGHT.delete(box);
  LINE_WIDTH.delete(box);
  laid.stretch = containingWidth - box.marginLeft - box.marginRight;
  // an `auto` margin takes the free space on its side, which is how
  // `margin-left: auto` puts an item at the end of its row (CSS Flexbox
  // 8.1); Yoga does that itself
  const margin = (edge: number, len: unknown, px: number) => {
    if (len === AUTO) node.setMarginAuto(edge);
    else if (px) node.setMargin(edge, px);
  };
  margin(Y.EDGE_TOP, style.marginTop, box.marginTop);
  margin(Y.EDGE_RIGHT, style.marginRight, box.marginRight);
  margin(Y.EDGE_BOTTOM, style.marginBottom, box.marginBottom);
  margin(Y.EDGE_LEFT, style.marginLeft, box.marginLeft);
  if (style.flexGrow) node.setFlexGrow(style.flexGrow);
  if (style.flexShrink) node.setFlexShrink(style.flexShrink);
  const aligned = box.parent
    ? crossAlign(box.parent.style, style)
    : style.alignSelf;
  if (
    style.alignSelf !== AUTO ||
    (box.parent && aligned !== box.parent.style.alignItems)
  ) {
    node.setAlignSelf(ALIGN[aligned] ?? Y.ALIGN_AUTO);
  }
  // `stretch` sets an item whose height is a percentage of none at its
  // line's start, as tall as its content (`heightOfNone`), where Yoga,
  // which is handed no height for it, stretched it across the line
  // and so does one whose height is a keyword of its content's, which is
  // its content's height and no `auto` that `stretch` fills (CSS Box
  // Alignment 3, 6.1): `height: min-content` in a row 100px tall was 100
  if (
    row &&
    box.parent &&
    (heightOfNone(style, own) || byContent(style.heightKeyword))
  ) {
    if (aligned === 'stretch') node.setAlignSelf(Y.ALIGN_FLEX_START);
  }

  // Yoga's sizes are border boxes, as `box-sizing: border-box` has them;
  // a `content-box` length is the content's, and the item's padding and
  // border go on top of it
  const across = style.boxSizing === 'border-box' ? 0 : box.setExtraX;
  let down = style.boxSizing === 'border-box' ? 0 : box.setExtraY;
  if (style.width !== AUTO) {
    laid.set = setLength(node, true, style.width, containingWidth, across);
  }
  // A table's flex sizes are its table box's, and down a column what is
  // between its wrapper's edges and that box's content counts as its
  // padding and border do (CSS Flexbox 1, 4): its captions go on top of a
  // content box's length as its own edges do. Taken as the table box's
  // alone, `flex: 0 0 50px` under a caption came to 50 in all, where it is
  // 50 and the caption (WPT's table-as-item-inflexible-in-column-2)
  if (down && !row && box.kind === 'table' && hasCaptions(box)) {
    down += captionsDown(box, ctx, containingWidth, laid);
  }
  // Down a column, a basis of the content's — `content`, or a percentage
  // of a height that is not definite (CSS Flexbox 7.2.3) — is its content's
  // height, whatever height it has of its own (9.2.3, E), and Yoga takes
  // the height of its own for a basis where it has one. So that is kept
  // from Yoga, and the measure function answers with the content's. So is a
  // basis a keyword names, each of which is the content's height there
  // (WPT's css-break/flexbox/multi-line-column-flex-fragmentation-048).
  const contentColumn =
    !row &&
    (style.flexBasis === 'content' ||
      (style.flexBasisKeyword !== null &&
        style.flexBasisKeyword !== 'stretch') ||
      (isPct(style.flexBasis) && !own));
  // a percentage of a height that is not definite is `auto` (CSS 2.1 10.5),
  // and is not handed to Yoga, which makes one of the height of a flex box
  // with none of its own but limits on one — and the height set on its
  // node, where that is a length, and whether one is
  let height = NaN;
  let heightSet = false;
  if (
    style.height !== AUTO &&
    (own || !isPct(style.height)) &&
    !contentColumn
  ) {
    height = setLength(node, false, style.height, definite, down);
    heightSet = true;
  }
  // the least it may be along each axis, its border box's, as Yoga is
  // told it
  let leastWidth = NaN;
  let leastHeight = NaN;
  // and the most, as Yoga is told it
  let mostWidth = NaN;
  let mostHeight = NaN;
  const minWidth = resolveOrNull(style.minWidth, containingWidth);
  if (minWidth !== null) {
    leastWidth = minWidth + across;
    node.setMinWidth(leastWidth);
  }
  if (style.maxWidth !== 'none') {
    const maxWidth = resolveOrNull(style.maxWidth, containingWidth);
    if (maxWidth !== null) {
      mostWidth = maxWidth + across;
      node.setMaxWidth(mostWidth);
    }
  }
  // a `calc-size()` of `auto`: of its content's size along a row, and across
  // a column of what stretches it
  const sizedAuto =
    style.width === AUTO && !style.widthKeyword ? style.widthSize : null;
  if (
    style.widthKeyword ||
    sizedAuto ||
    style.minWidthKeyword ||
    style.maxWidthKeyword
  ) {
    // an intrinsic size is the item's content's, measured here and handed
    // over as a length: `w-fit` in a column is not stretched across it,
    // and `min-w-max` in a row does not shrink below its content
    const room = Math.max(
      0,
      containingWidth - box.marginLeft - box.marginRight,
    );
    const size = (keyword: ContentSize, sized: SizeOf | null): number => {
      const width = contentSizedWidth(box, ctx, keyword, room, containingWidth);
      if (!sized) return width;
      const extra = box.setExtraX;
      return sizedBy(sized, width, extra, style.boxSizing, containingWidth);
    };
    if (style.widthKeyword || sizedAuto) {
      const keyword = row ? 'max-content' : 'stretch';
      laid.set = size(style.widthKeyword ?? keyword, style.widthSize);
      node.setWidth(laid.set);
    }
    if (style.minWidthKeyword) {
      leastWidth = size(style.minWidthKeyword, style.minWidthSize);
      node.setMinWidth(leastWidth);
    }
    if (style.maxWidthKeyword) {
      mostWidth = size(style.maxWidthKeyword, style.maxWidthSize);
      node.setMaxWidth(mostWidth);
    }
  }
  // a percentage of a definite height, which a limit on a flex item's
  // height is where its flex box has one
  const minHeight = resolveOrNull(style.minHeight, definite);
  if (minHeight !== null) {
    leastHeight = minHeight + down;
    node.setMinHeight(leastHeight);
  }
  if (style.maxHeight !== 'none') {
    const maxHeight = resolveOrNull(style.maxHeight, definite);
    if (maxHeight !== null) {
      mostHeight = maxHeight + down;
      node.setMaxHeight(mostHeight);
    }
  }
  // and `stretch`'s, a border box: what the item's margins leave of that
  // height (CSS Sizing 4, 6.1), and nothing where it is not definite — but
  // along a row that wraps, what they leave of the item's line, which
  // `stretchLimitsOnLines` holds it to once the lines are sized: its
  // greatest is of the box's height until then, so that a line is no taller
  // for an item that is to be held to it (WPT's stretch-max-block-size-001)
  if (Number.isFinite(definite)) {
    const wraps = row && box.parent?.style.flexWrap !== 'nowrap';
    const stretched = Math.max(
      box.verticalExtra,
      definite - box.marginTop - box.marginBottom,
    );
    if (style.minHeightKeyword === 'stretch' && !wraps) {
      leastHeight = stretched;
      node.setMinHeight(leastHeight);
    }
    if (style.maxHeightKeyword === 'stretch') {
      mostHeight = stretched;
      node.setMaxHeight(mostHeight);
    }
  }
  // and a keyword of its content's — `min-content`, `max-content`,
  // `fit-content`, all its content's height for a box of blocks or lines —
  // is that height at the width the item is laid out at, which Yoga is
  // handed as a length (CSS Sizing 3, 5.2): across a column, and along a
  // row its width before it flexes, which is all of it for `flex: none`.
  // `flex-basis: 200px; max-height: min-content` around 100px of content
  // was 200px tall (WPT's flex-item-max-height-min-content), and so was
  // `height: 200px` in a row
  const leastByContent = byContent(style.minHeightKeyword);
  const mostByContent = byContent(style.maxHeightKeyword);
  if (leastByContent || mostByContent) {
    const room = Math.max(
      0,
      containingWidth - box.marginLeft - box.marginRight,
    );
    const wide = row
      ? rowWidthBefore(box, ctx, laid, containingWidth, across, [
          leastWidth,
          mostWidth,
        ])
      : Number.isFinite(laid.set)
        ? laid.set
        : box.parent && stretches(box, box.parent.style, false)
          ? room
          : contentSizedWidth(box, ctx, 'fit-content', room, containingWidth);
    // what is replaced has no content to lay out: its height at that width
    // is what its ratio makes of it, or its own
    let content: number;
    if (box.kind === 'replaced') {
      const own = ownIntrinsic(box);
      content =
        heightThroughRatio(box, wide) ??
        (own ? own.height : 0) + box.verticalExtra;
    } else {
      ctx.layoutSubtree(box, wide, containingWidth);
      content = ratioContent(box, contentBottom(box) + box.verticalExtra);
    }
    if (leastByContent) {
      leastHeight = content;
      node.setMinHeight(leastHeight);
    }
    if (mostByContent) {
      mostHeight = content;
      node.setMaxHeight(mostHeight);
    }
  }

  // a `border-box` maximum under the item's padding and borders is them,
  // its content box none wide (CSS Sizing 3, 3.3), where Yoga lays the
  // item out as wide as them and shares out its line as though it were
  // as wide as the maximum: the `auto` margins after `max-width:
  // 20.668px` with 23px of padding and border took the 2.33px between
  if (mostWidth < box.horizontalExtra) {
    mostWidth = box.horizontalExtra;
    node.setMaxWidth(mostWidth);
  }
  if (mostHeight < box.verticalExtra) {
    mostHeight = box.verticalExtra;
    node.setMaxHeight(mostHeight);
  }
  // a maximum under the minimum is the minimum (CSS 2.1 10.4, 10.7), where
  // Yoga holds an item that comes to more than both at the maximum
  if (mostWidth < leastWidth) {
    mostWidth = leastWidth;
    node.setMaxWidth(mostWidth);
  }
  if (mostHeight < leastHeight) {
    mostHeight = leastHeight;
    node.setMaxHeight(mostHeight);
  }

  laid.least = row ? leastWidth : leastHeight;
  laid.most = row ? mostWidth : mostHeight;
  laid.narrowest = leastWidth;
  // A table is as wide as the flex layout makes it, as any item is: the
  // size its line flexed it to along a row (9.7), and across a column's
  // line the line's, stretched (9.4, step 11) — where in a block's flow it
  // is as wide as its columns. Laid out at that width and then shrunk to
  // them, it was a table its columns wide at the start of a column, and one
  // `flex: 1` along a row stopped at them where Chrome's fills its share
  laid.across =
    box.kind === 'table' &&
    (row ||
      (box.parent !== null &&
        !style.widthKeyword &&
        stretches(box, box.parent.style, false)));
  // Yoga takes a length for a basis only where the flex box's main size is
  // definite, and else the item's own size along it: down a column of no
  // height of its own it read `flex: 0 0 3rem` as the item's height, or
  // its content's. There the basis is handed over as that height, which is
  // what the item's own is to a basis anyway — no more than its start
  const setBasis = (px: number): void => {
    laid.basis = px;
    if (row || tall) node.setFlexBasis(px);
    else node.setHeight(px);
  };
  // Where Yoga takes the item's own size along the main axis for its
  // basis, that size as a length, or its content's (`Laid.sized`) — and
  // its content's, whatever size it has, for a basis that says so, which
  // Yoga reads as its size down a column
  const ownSize = (content = false): void => {
    if (
      content ||
      (row
        ? style.width === AUTO && !style.widthKeyword && !sizedAuto
        : !heightSet)
    ) {
      laid.sized = true;
    } else laid.basis = row ? laid.set : height;
  };
  // down a column, an item with a ratio and a width is as tall as that
  // makes it, for a basis of its content or of its own `auto` height (CSS
  // Flexbox 9.2.3, B) — where Yoga measured it, and its block layout held
  // it to its content (CSS Sizing 4, 5.2), which only its automatic
  // minimum does here (`autoMinimums`)
  let replacedOwn: number | null = null;
  const columnBasis =
    !row &&
    (style.flexBasis === 'content' ||
      (style.flexBasis === AUTO && style.height === AUTO))
      ? ratioHeightBasis(box, containingWidth)
      : null;
  const sizedBasis =
    style.flexBasis === AUTO || style.flexBasis === 'content'
      ? style.flexBasisSize
      : null;
  if (sizedBasis && row) {
    // a `calc-size()` of its keyword's width, its content's, or for `auto`
    // what its own width comes to: `size`, which Yoga is handed as a length
    const room = Math.max(
      0,
      containingWidth - box.marginLeft - box.marginRight,
    );
    const auto = style.width === AUTO && !style.widthKeyword && !sizedAuto;
    const from = style.flexBasisKeyword
      ? contentSizedWidth(
          box,
          ctx,
          style.flexBasisKeyword,
          room,
          containingWidth,
        )
      : style.flexBasis === 'content' || auto
        ? contentBasis(box, ctx, containingWidth)
        : laid.set;
    const extra = box.setExtraX;
    laid.basis = sizedBy(
      sizedBasis,
      from,
      extra,
      style.boxSizing,
      containingWidth,
    );
    node.setFlexBasis(laid.basis);
  } else if (
    sizedBasis &&
    (style.flexBasisKeyword === 'stretch'
      ? own
      : style.flexBasis === AUTO && !style.flexBasisKeyword && heightSet)
  ) {
    // and down a column of what stretches it, or for `auto` of a height of
    // its own; of its content's height, its layout works it out
    const from =
      style.flexBasisKeyword === 'stretch'
        ? Math.max(0, definite - box.marginTop - box.marginBottom)
        : height;
    setBasis(
      sizedBy(sizedBasis, from, box.setExtraY, style.boxSizing, definite),
    );
  } else if (style.flexBasis === 'content' && row) {
    // the content's size along a row, whatever the item's own width says
    // (CSS Flexbox 7.2.3), which Yoga reads as `auto` and takes the width
    // for; along a column, Yoga's measure is the content's
    laid.basis = contentBasis(box, ctx, containingWidth);
    node.setFlexBasis(laid.basis);
  } else if (columnBasis !== null) {
    // but a height of its own hides it from Yoga, and an item with a ratio
    // and a width is as tall as that makes it
    setBasis(columnBasis);
  } else if (
    row &&
    box.kind === 'replaced' &&
    style.flexBasis === AUTO &&
    style.width === AUTO &&
    !style.widthKeyword &&
    !sizedAuto &&
    (replacedOwn = replacedBasis(box, containingWidth)) !== null
  ) {
    // a replaced element's content size, which its limits have no say in:
    // its natural width, or what its ratio makes of a height, its own or the
    // one a row of a definite height stretches it to (CSS Flexbox 9.2, 9.8)
    laid.basis = replacedOwn;
    node.setFlexBasis(laid.basis);
  } else if (row && style.flexBasisKeyword) {
    // a keyword basis is the size of its content it names along the row,
    // whatever the item's own width says (CSS Flexbox 7.2.3): `width: 50px;
    // flex-basis: min-content` was 50 wide (WPT's
    // `flex-basis-min-content-dynamic-001`, `flex-basis-intrinsics-001`)
    const room = Math.max(
      0,
      containingWidth - box.marginLeft - box.marginRight,
    );
    laid.basis = contentSizedWidth(
      box,
      ctx,
      style.flexBasisKeyword,
      room,
      containingWidth,
    );
    node.setFlexBasis(laid.basis);
  } else if (
    !row &&
    style.flexBasisKeyword &&
    style.flexBasisKeyword !== 'stretch'
  ) {
    // and down a column, its content's height, whatever its own says
    ownSize(true);
  } else if (style.flexBasis === 'content' || style.flexBasis === AUTO) {
    // Yoga's own
    ownSize(style.flexBasis === 'content');
  } else if (isPct(style.flexBasis) && !row && !own) {
    // a percentage of a main size that is not definite is `content` (CSS
    // Flexbox 7.2.3): Yoga's own, down a column
    ownSize(true);
  } else if (isPct(style.flexBasis)) {
    // a percentage of the main size, which is known across a row and down
    // a column of a definite height: of a content box's size, as a width
    // is, where the item's padding and border go on top of it
    const basis = style.flexBasis;
    const extra = row ? across : down;
    const known = row ? Number.isFinite(containingWidth) : own;
    if (known) {
      laid.basis = resolve(basis, row ? containingWidth : definite) + extra;
    }
    if (!basis.px && !basis.of && !(known && extra)) {
      node.setFlexBasisPercent(basis.pct);
    } else if (known) node.setFlexBasis(laid.basis);
    else if (basis.of) {
      node.setFlexBasisAuto();
      ownSize();
    } else node.setFlexBasisPercent(basis.pct);
  } else setBasis(style.flexBasis + (row ? across : down));

  // The item's padding and border belong to Yoga so it can size the item,
  // and to this engine so it can paint it. Both read the same numbers.
  if (box.padTop) node.setPadding(Y.EDGE_TOP, box.padTop);
  if (box.padRight) node.setPadding(Y.EDGE_RIGHT, box.padRight);
  if (box.padBottom) node.setPadding(Y.EDGE_BOTTOM, box.padBottom);
  if (box.padLeft) node.setPadding(Y.EDGE_LEFT, box.padLeft);
  if (box.borderTop) node.setBorder(Y.EDGE_TOP, box.borderTop);
  if (box.borderRight) node.setBorder(Y.EDGE_RIGHT, box.borderRight);
  if (box.borderBottom) node.setBorder(Y.EDGE_BOTTOM, box.borderBottom);
  if (box.borderLeft) node.setBorder(Y.EDGE_LEFT, box.borderLeft);

  // Yoga asks; this engine answers. That is the whole of the bridge, and it
  // is what lets a paragraph be a flex item without flex knowing what a
  // paragraph is.
  // Its max-content width is the same at every width Yoga asks at, and at
  // every layout the box has, so it is taken once in the box's life, as a
  // table cell's is: taken per layout of the container, a flex box in a
  // flex box in a flex box laid its innermost out three times a level,
  // and twelve levels took two seconds.
  const alongRow = row;
  const content = (): number => {
    const width = maxContent();
    // its flex base size, where that is its content's (`Laid.sized`)
    if (alongRow) laid.content = width + box.horizontalExtra;
    return width;
  };
  function maxContent(): number {
    // a replaced element's is the width it has with no limit — its
    // natural one, or what its ratio makes of a height of its own — which
    // its image, loading, may change, so it is not kept; taken as its
    // content's, it was none, and Yoga measured an image as nothing wide
    if (box.kind === 'replaced') {
      // a height a basis of its content hides has no say in it
      if (contentColumn && style.height !== AUTO) {
        const own = replacedContent(box, null);
        if (own !== null) return own - box.horizontalExtra;
      }
      if (
        !alongRow &&
        (contentColumn || style.height === AUTO) &&
        ratio > 0 &&
        Number.isFinite(containingWidth) &&
        containingWidth !== MIN_CONTENT_PROBE &&
        replacedContent(box, null) === null
      ) {
        // with a ratio alone, as wide as the column, within what its limits
        // down make of it
        const edges = box.marginLeft + box.marginRight + box.horizontalExtra;
        const room = Math.max(0, containingWidth - edges);
        return replacedContent(box, null, room)! - box.horizontalExtra;
      }
      ctx.layoutSubtree(box, Infinity);
      return Math.max(0, box.width - box.horizontalExtra);
    }
    // an item with a ratio and a definite height is that height through
    // its ratio wide: its flex base size along a row (CSS Flexbox 9.2.3)
    const fromRatio =
      alongRow && style.width === AUTO && !style.widthKeyword
        ? ratioBasis(box)
        : null;
    if (fromRatio !== null) return Math.max(0, fromRatio - box.horizontalExtra);
    // and a height its row gives what is in it, which is its alone
    const atHeight = alongRow ? widestAtHeight(box, ctx) : null;
    if (atHeight !== null) return Math.max(0, atHeight - box.horizontalExtra);
    let width = MAX_CONTENT.get(box);
    if (width === undefined) {
      width = measureIntrinsicWidth(box, ctx, Infinity) - box.horizontalExtra;
      MAX_CONTENT.set(box, width);
      // measured, it is laid out with no limit on its width, and not at
      // the one it was last laid out at, which Yoga may give it again: an
      // item `min-width: min-content` that Yoga asked at its minimum and
      // then with no limit was left laid out infinitely wide
      laid.width = NaN;
    }
    // within what its least and greatest heights make of widths through
    // its ratio: its size before it is flexed, and not after
    const extra = box.horizontalExtra;
    return Math.max(0, transferredWidth(box, width + extra) - extra);
  }
  // An item with a ratio is as wide, across a column, as the height it
  // was given makes it through the ratio, where its width is its own to
  // find (CSS Flexbox 9.4, its hypothetical cross size from its used main
  // size); and a replaced one is as tall, along a row, as the width it was
  // given makes it, where its height is — which a replaced element's
  // layout, sized by its own style, does not know.
  const ratio = box.kind === 'replaced' ? replacedRatio(box) : 0;
  const widthThrough =
    !alongRow && style.width === AUTO && !style.widthKeyword
      ? (height: number): number | null =>
          box.kind === 'replaced'
            ? ratio > 0
              ? height * ratio
              : null
            : (() => {
                const width = widthFromHeight(box, height + box.verticalExtra);
                return width === null
                  ? null
                  : Math.max(0, width - box.horizontalExtra);
              })()
      : null;
  // and an answer Yoga asks for twice is the layout the item already has
  const answers = new Map<number, { width: number; height: number }>();
  node.setMeasureFunc((w, wm, h, hm) => {
    // the width Yoga gave, as this engine meant it (`meant`)
    const extra = box.horizontalExtra;
    const width = meant(
      w,
      laid.set - extra,
      laid.stretch - extra,
      alongRow ? laid.held - extra : NaN,
    );
    const given = hm === Y.MEASURE_MODE_EXACTLY && Number.isFinite(h);
    const exact = wm === Y.MEASURE_MODE_EXACTLY && Number.isFinite(width);
    // the height it was flexed to, that is: one its automatic minimum
    // holds it at (`holdAt`) is its content's, which a replaced element's
    // width follows through its ratio and no other's does (CSS Sizing 4,
    // 5.1)
    const flexed = box.kind === 'replaced' || !laid.auto;
    const through =
      widthThrough && given && !exact && flexed ? widthThrough(h) : null;
    // Along a row, an item's flex base size is its content at its widest,
    // whatever the room (CSS Flexbox 9.2.3 E, `content` as `max-content`),
    // which Yoga asks for as at most the row's width. One that may not
    // shrink is as wide as that (9.7): fitted to the room, a `shrink-0`
    // item of words was held to its content at its narrowest, and wrapped
    // where it overflows the row. And one that may shrink gives up room in
    // proportion to it, where its line weighs it against another (9.7,
    // step 4c, its flex shrink factor times its base): fitted, an item of
    // words wider than the row was weighed as no wider than the row, and
    // gave up too little of it beside a narrower one — 230 and 70 of a row
    // of 300, where Chrome has 245 and 55. One that shrinks alone is
    // fitted, which comes to the same and keeps the layout it is measured
    // at for the one it is given: at its widest, a paragraph in a row laid
    // itself out twice.
    // And every item of a row laid out in no room is fitted, which is the
    // flex box measured for its content at its narrowest
    // (`MIN_CONTENT_PROBE`): that is the sum of its items' content at their
    // narrowest, whatever they may shrink by, as Chrome and the css-flexbox
    // suite have it (`intrinsic-size/row-001`, `gap-015`), and not their
    // bases.
    // Across a column, the item is `fit-content` wide where it is not
    // stretched (9.4, step 7): fitted to the column, but no narrower than
    // its content at its narrowest, past the column where that is wider,
    // as a centred one is on both sides. Its `min-width` has no say in
    // that: an automatic minimum is the main axis's (4.5), so `auto` is 0
    // across a column, the same as the `min-width: 0` that lets an item
    // shrink along a row. Fitted to the column, a word wider than it ran
    // out of the item, and a centred item started at the column's start.
    // A replaced element's narrowest is its natural width, or one through
    // its ratio, and none where it has neither: an SVG with only a
    // `viewBox` is as wide as the column. And an item with something in
    // it that takes a percentage of a height is fitted to the column still:
    // the flex layout makes its height definite only after this, and
    // measured without it, an image `height: 100%` is its natural width.
    const widest =
      alongRow &&
      !exact &&
      (box.kind === 'replaced' ||
        (containingWidth !== MIN_CONTENT_PROBE &&
          (style.flexShrink === 0 || weighed)));
    // Along a row in no room, an item whose automatic minimum is its
    // content at its narrowest is fitted to that at once: fitted to no
    // room, it was laid out at no width for `autoMinimums` to hold it at
    // that and lay it out again, every item of the row twice at every
    // probe, where its narrowest is kept for good and its layout at that
    // width from the last layout (`keptNatural`).
    const narrowest = alongRow
      ? containingWidth === MIN_CONTENT_PROBE && heldAtMinContent(box)
        ? () => minContentOf(box, ctx, laid) - extra
        : undefined
      : percentHeightsIn(box)
        ? undefined
        : box.kind === 'replaced'
          ? () => (replacedMinimum(box, containingWidth) ?? extra) - extra
          : () => minContentOf(box, ctx, laid) - extra;
    const fitted =
      through !== null
        ? through
        : widest
          ? content()
          : innerWidth(
              alongRow ? width : shareOfLines(box, width, extra),
              wm,
              content,
              narrowest,
            );
    // Across a column, no wider than its maximum: Yoga hands the measure
    // a room within it, but holds the answer's width to it only after,
    // and keeps the height measured at the wider — an image `max-width:
    // 100%` its natural width at its narrowest was as tall as that made it
    const capped =
      !alongRow && fitted > mostWidth - extra ? mostWidth - extra : fitted;
    // And no narrower than its minimum: Yoga holds the item to that only
    // after it has the answer, which it keeps for the width that makes of
    // it, so an item measured at the room and held to a wider minimum was
    // as tall as its content wrapped at the room — `min-w-max` in a narrow
    // row, or down a column narrower than it, one line of words two lines
    // tall, and an item held to its longest word in a row that wraps
    // (`holdAt`) a line taller than that makes it. Stretched across a
    // column, it is asked at the column's width.
    const inner = Number.isNaN(laid.narrowest)
      ? capped
      : Math.max(capped, laid.narrowest - extra);
    let answer: { width: number; height: number } | undefined;
    if (
      box.kind === 'replaced' &&
      !alongRow &&
      !given &&
      (exact ? contentColumn && style.height !== AUTO : ratio > 0) &&
      (contentColumn || style.height === AUTO)
    ) {
      const down = exact
        ? replacedHeight(box, inner)
        : replacedTall(box, inner, containingWidth);
      if (down !== null) answer = { width: inner, height: down };
    }
    if (answer !== undefined) {
      // a basis of its content, whatever its height
    } else if (
      box.kind === 'replaced' &&
      exact &&
      ratio > 0 &&
      style.height === AUTO
    ) {
      answer = { width: inner, height: inner / ratio };
    } else {
      answer = answers.get(inner);
      if (answer === undefined && laid.sizing) {
        // a sizing pass's, whose heights are no answer's (`layoutFlex`)
        answer = {
          width: inner,
          height: sizingHeight(box, ctx, inner, containingWidth),
        };
      } else if (answer === undefined) {
        answer = measureBox(box, ctx, inner, containingWidth, laid);
        answers.set(inner, answer);
      }
    }
    // along a row, the width it answered where it might choose one
    if (alongRow && wm !== Y.MEASURE_MODE_EXACTLY) {
      laid.fitted = answer.width + box.horizontalExtra;
    }
    // down a column, its content's height where nothing held it to one:
    // its flex base size, where that is its content's (`Laid.sized`) — for
    // a basis that says so, what a height of its own has no say in
    if (!alongRow && !given) {
      // and so is a basis of `auto` where it has no height but a least or a
      // greatest one: the content's height, which those limit only after,
      // as its hypothetical main size (9.2.3, E, and 9.2.4) — laid out, it
      // is already as tall as `min-height` holds it, and a table in a
      // column of 200px, `min-height: 80px` around a row 1px tall and
      // `flex: 1 0 auto` beside an item of `flex: 1 0 1px`, grew from 80
      // where it grows from 1 (WPT's table-as-item-min-height-1)
      if (
        box.kind !== 'replaced' &&
        (contentColumn
          ? style.height !== AUTO
          : style.height === AUTO && limitedDown(style))
      ) {
        const width = inner + box.horizontalExtra;
        // through its ratio, where it is as tall as that makes its width:
        // only an automatic least height holds it to what is in it (CSS
        // Sizing 4, 5.1), and it has one of its own (WPT's css-flexbox/
        // intrinsic-size/col-wrap-018)
        const shaped =
          !contentColumn && box.kind !== 'table' && style.minHeight !== AUTO
            ? heightFromWidth(box, width)
            : null;
        const kept =
          shaped === null
            ? keptNatural(box, ctx, width, containingWidth)
            : null;
        let content = shaped ?? kept?.content ?? NaN;
        if (Number.isNaN(content)) {
          if (kept === null || kept.serial !== box.layoutSerial) {
            layoutNaturally(box, ctx, width, containingWidth, laid);
          } else if (kept.partial) keptPartial();
          content =
            box.kind === 'table'
              ? ratioContent(
                  box,
                  tableContent(box, ctx, width, containingWidth, laid),
                )
              : columnContent(box, ctx, laid, width, containingWidth);
        }
        answer = {
          width: answer.width,
          height: Math.max(0, content - box.verticalExtra),
        };
      }
      // down a column a basis of the content's is what Yoga's measure is,
      // and a `calc-size()` of it what that makes of its answer
      if (!alongRow && sizedBasis) {
        const extra = box.verticalExtra;
        const down = sizedBy(
          sizedBasis,
          answer.height + extra,
          box.setExtraY,
          style.boxSizing,
          definite,
        );
        answer = { width: answer.width, height: Math.max(0, down - extra) };
      }
      laid.content = answer.height + box.verticalExtra;
    }
    return answer;
  });

  // Across a column, the width it comes to in a room other than the
  // column's (`Laid.refit`), as the measure function fits it into the
  // column and Yoga then holds it to its limits: `fit-content` where its
  // width is `auto` — whether it is stretched instead is its alignment's
  // to say, which is asked where this is (`crossLines`) — or the
  // keyword's. Not where its width comes from its height through a ratio,
  // which no room changes, and not for a replaced element, whose natural
  // width is its own: Chrome fits neither again (csswg-drafts#11784).
  const keyword = style.widthKeyword;
  const fits =
    keyword === null
      ? style.width === AUTO && !sizedAuto
      : keyword === 'fit-content' || keyword === 'stretch';
  if (
    !alongRow &&
    fits &&
    box.kind !== 'replaced' &&
    box.kind !== 'text' &&
    box.kind !== 'break' &&
    boxRatio(box) === null
  ) {
    laid.refit = (room: number): number => {
      const extra = box.horizontalExtra;
      let width: number;
      if (keyword === null) {
        const narrowest = percentHeightsIn(box)
          ? undefined
          : () => minContentOf(box, ctx, laid) - extra;
        width =
          innerWidth(room - extra, Y.MEASURE_MODE_AT_MOST, content, narrowest) +
          extra;
      } else {
        width = sizedWidth(
          box,
          contentSizedWidth(box, ctx, keyword, room, containingWidth),
          containingWidth,
        );
      }
      if (width > mostWidth) width = mostWidth;
      if (width < leastWidth) width = leastWidth;
      return Math.max(width, extra);
    };
  }
}

/** How wide an item's content is as the box is laid out: its max-content
 *  width, measured the once (`applyItem`). Keyed by the box, whose lifetime
 *  is the cache's: any change to what is in it rebuilds it. */
const MAX_CONTENT = new WeakMap<Box, number>();

/** A flex shrink factor that is not none, and comes to nothing in a float32. */
const NO_SHRINKING = 1e-9;

/** The items of each line of a column that wraps, as its last layout with no
 *  limit on its width broke them: it is as wide as they are side by side, as
 *  Blink has it (`ComputeMinMaxSizeOfMultilineColumnContainer`), and only a
 *  layout says which item a height puts on which line. */
const COLUMN_LINES = new WeakMap<Box, Box[][]>();

export function columnLines(box: Box): Box[][] | undefined {
  return COLUMN_LINES.get(box);
}

/** Note where a column's lines break: at an item that goes back up the
 *  column from the last, or down it where the column runs up it, and at one
 *  level with the last in a line of its own, where the last had no height. */
function noteColumnLines(
  box: Box,
  items: readonly { box: Box; node: YogaNode }[],
): void {
  const up = box.style.flexDirection === 'column-reverse';
  const lines: Box[][] = [];
  let top = 0;
  let start = 0;
  for (const { box: child, node } of items) {
    const y = node.getComputedTop();
    const from = node.getComputedLeft() - child.marginLeft;
    const back = up ? y > top : y < top;
    if (!lines.length || back || (y === top && Math.abs(from - start) > 0.5)) {
      lines.push([]);
    }
    lines[lines.length - 1].push(child);
    top = y;
    start = from;
  }
  COLUMN_LINES.set(box, lines);
}

/** An item's max-content width where its flex box's layout measured it. */
export function measuredMaxContent(box: Box): number | undefined {
  return MAX_CONTENT.get(box);
}

/** Forget an item's max-content width, kept for its life, and the layout
 *  a later one would keep (`keptNatural`): its lengths, or those of
 *  something in it, changed in place, or what is in it was built again
 *  (`forgetSizes`). */
export function forgetMaxContent(box: Box): void {
  MAX_CONTENT.delete(box);
  NATURAL.delete(box);
  ROWS.delete(box);
}

/** The width and height of the layout an item was last given, its border
 *  box's: what the final pass keeps where the width is the same. */
interface Laid {
  width: number;
  height: number;
  /** Whether Yoga is asked only for the widths of the line it is on, which
   *  this engine shares out again (`layoutFlex`): its measure answers a
   *  height without laying it out (`sizingHeight`). */
  sizing: boolean;
  /** The content height that layout was made at, where the flex layout gave
   *  the item one (`FLEXED_HEIGHT`, `USED_HEIGHT`), and NaN where its
   *  content's own. */
  tall: number;
  /** The border-box width this engine set on the item's node — a length,
   *  or the content's for `fit-content` and its kin — or NaN. */
  set: number;
  /** Its border-box width stretched across its container: the container's
   *  content width, less its margins. */
  stretch: number;
  /** Its border box's size along the main axis in the layout Yoga last
   *  made of the flex box, as Yoga has it. */
  main: number;
  /** The least it may be along the main axis, where its own style says:
   *  the minimum this engine set on its node, or NaN. */
  least: number;
  /** The most it may be along the main axis, where its own style says: the
   *  maximum this engine set on its node, or NaN. */
  most: number;
  /** Its flex base size (CSS Flexbox 9.2, step 3), its border box's, where
   *  its style says what that is — a basis or a size along the main axis
   *  that is a length — or NaN where its content does (`content`) or Yoga
   *  resolves it. */
  basis: number;
  /** Whether its flex base size is its content's size along the main axis,
   *  which the measure function notes (`content`). */
  sized: boolean;
  /** Its content's size along the main axis, its border box's, as the
   *  measure function last found it with nothing holding it to a size
   *  there: its max-content width along a row, its height at its width
   *  down a column. NaN until measured so. */
  content: number;
  /** The border-box width the measure function last answered along a row
   *  where Yoga asked for one it might choose, its content's fitted to the
   *  room: the flex base size Yoga takes for it (`FlexLine.probe`). */
  fitted: number;
  /** The flex base size its line was shared out from where this engine
   *  shared it (`resolveLine`), or NaN. */
  base: number;
  /** The least border-box width its node was given, along a row or across
   *  a column: its own minimum, or along a row the automatic one it is
   *  held to (`holdAt`), or NaN. It is measured at no narrower. */
  narrowest: number;
  /** The size along the main axis it is frozen at, inflexible (`freezeAt`),
   *  or NaN. */
  held: number;
  /** Its automatic minimum along the main axis (CSS Flexbox 4.5), where it
   *  is held to it (`holdAt`), or NaN. */
  minimum: number;
  /** Whether that is its automatic minimum (`holdAt`), its content's size,
   *  and not a size its line was shared out to (`resolveLine`). */
  auto: boolean;
  /** Whether it is a table the flex layout gives its width — flexed along a
   *  row, stretched across a column's line — which it is laid out at as its
   *  own (`STRETCHED_ACROSS`, `layoutAt`). */
  across: boolean;
  /** Its border box's height as Yoga sized it before it laid it out again
   *  across its line, at another: down a column that wraps (`unstretch`),
   *  or across a row whose lines are spaced out (`unspace`). NaN where that
   *  is the height Yoga has for it. */
  unstretched: number;
  /** Across a column, its border-box width fitted into a room, where its
   *  width is the room's to decide (`applyItem`): an `auto` one where it
   *  is not stretched, `fit-content`, and `stretch` — and null where it is
   *  not, a length's or its content's or its ratio's. A column that wraps
   *  fits it again into its line's width less its margins (`crossLines`). */
  refit: ((room: number) => number) | null;
}

/**
 * Whether two widths are the same to a float32's precision. Yoga keeps
 * every length as a float32, a few of its own operations deep, and hands
 * back a width this engine meant rounded — down as often as up.
 */
function nearly(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 2 ** -20;
}

/**
 * Yoga's width for an item, as this engine meant it: the first of
 * `intended` it is the float32 of, or its own where it is none of them. A
 * box exactly as wide as its text — `width: fit-content` in a column, an
 * item as wide as its content in a row, a flex box sized to what it holds —
 * came back a hair narrower than the text, and laid out there its last word
 * wrapped: meetup.com's "About us" and "Related topics" were two lines.
 */
function meant(width: number, ...intended: number[]): number {
  for (const w of intended) {
    if (Number.isFinite(w) && nearly(width, w)) return w;
  }
  return width;
}

/** Set a length on the node; the points it set, or NaN where it set a
 *  percentage, which Yoga resolves, or nothing. */
function setLength(
  node: FlexNode,
  across: boolean,
  len: ComputedStyle['width'],
  base: number,
  /** Padding and border a `content-box` length goes without. */
  extra: number,
): number {
  const px = (v: number) => {
    if (across) node.setWidth(v);
    else node.setHeight(v);
    return v;
  };
  const percent = (v: number) => {
    if (across) node.setWidthPercent(v);
    else node.setHeightPercent(v);
    return NaN;
  };
  if (len === AUTO) return NaN;
  if (isPct(len)) {
    // Yoga takes a percentage or points, not both: `calc(100% - 20px)`
    // resolves here where its base is known, and so does a percentage with
    // padding to add, and a percentage is kept alone where it is not
    if (!len.px && !len.of && !extra) return percent(len.pct);
    if (Number.isFinite(base)) return px(resolve(len, base) + extra);
    if (len.of) return NaN;
    return percent(len.pct);
  }
  return px(len + extra);
}

/**
 * The size of an item's content, the measure function's answer. Yoga holds
 * the item's padding and border and adds them itself, so this answers
 * inside them: a border box here was an item its padding's height taller
 * than a browser draws it. Asked for a width it may take up to, or none,
 * an item is as wide as its content, its max-content width (CSS Flexbox
 * 9.2, `flex-basis: auto`), rather than as wide as the row; asked for one
 * exactly, it is that wide. Its height is its content's at that width.
 */
function measureBox(
  box: Box,
  ctx: LayoutContext,
  inner: number,
  /** The flex box's content width, the item's containing block's. */
  containing: number,
  laid: Laid,
): { width: number; height: number } {
  // its padding as Yoga has it, a percentage of the flex box's width: a
  // probe of its content's width leaves a percentage at none
  resolveEdges(box, containing);
  const width = inner + box.horizontalExtra;
  // its height at this width is known, where a layout since has left it
  // another: the answer is the height, and the layout `layoutItemAt`'s
  const kept = keptNatural(box, ctx, width, containing);
  if (kept !== null && kept.serial !== box.layoutSerial) {
    return {
      width: inner,
      height: Math.max(0, kept.height - box.verticalExtra),
    };
  }
  layoutNaturally(box, ctx, width, containing, laid);
  return {
    width: inner,
    height: Math.max(0, box.height - box.verticalExtra),
  };
}

/** The height a sizing pass answers for an item at a content width
 *  (`Laid.sizing`), its content box's: what it came to there, where that is
 *  known (`keptNatural`), and else what it has. No pass that places an
 *  item reads it. */
function sizingHeight(
  box: Box,
  ctx: LayoutContext,
  inner: number,
  containing: number,
): number {
  const width = inner + box.horizontalExtra;
  const kept = keptNatural(box, ctx, width, containing);
  const height = kept !== null ? kept.height : box.height;
  return Math.max(
    0,
    (Number.isFinite(height) ? height : 0) - box.verticalExtra,
  );
}

/** An item's height as its content's own makes it at a border-box width,
 *  where this pass has laid it out so (`layoutNaturally`), and else NaN. */
function naturalHeight(
  box: Box,
  ctx: LayoutContext,
  width: number,
  containing: number,
  laid: Laid,
): number {
  if (Math.abs(laid.width - width) <= 0.01 && Number.isNaN(laid.tall)) {
    return laid.height;
  }
  return keptNatural(box, ctx, width, containing)?.height ?? NaN;
}

/**
 * Give an item the layout its content's own height makes of it at a
 * border-box width, and note it (`Laid`): the one this pass has made of it
 * there already, where it still has it.
 *
 * A flex box laid out a second time — at the height a stretch gave it, its
 * own flex layout made anew (`layoutItemAt`) — asks of each item what it
 * asked the first time, and the item's layout at a width is what it was.
 * Kept for the pass, a card laid out again for its height lays nothing in
 * it out that is where it was; made again at every layout of the box
 * around it, a card in a card in a card laid its innermost out twice a
 * level.
 */
function layoutNaturally(
  box: Box,
  ctx: LayoutContext,
  width: number,
  /** The flex box's content width, the item's containing block's. */
  containing: number,
  laid: Laid,
): void {
  const kept = keptNatural(box, ctx, width, containing);
  if (kept !== null && kept.serial === box.layoutSerial) {
    // put back, where the flex layout stretched it, and partial where it is
    if (kept.partial) keptPartial();
    box.height = kept.height;
  } else {
    const at = ctx.positioned.length;
    const stands = partialsMade();
    layoutAt(box, ctx, width, containing, laid);
    naturalLayouts += 1;
    // a replaced box is sized, not laid out, and has no layout to count
    if (box.kind !== 'replaced') {
      noteNatural(box, {
        ctx,
        pass: ctx.reusePass ?? NaN,
        probe: ctx.probing === true,
        whole:
          ctx.probing === true ||
          (ctx.until === undefined &&
            ctx.keep === undefined &&
            ctx.reach === undefined),
        under: ctx.under,
        scale: ctx.scale,
        fonts: ctx.engine,
        serial: box.layoutSerial,
        width,
        containing: readsContaining(box) ? containing : NaN,
        base: box.percentHeightBase,
        quirk: handedQuirk(box),
        edges: edgesOf(box),
        height: box.height,
        queued:
          ctx.positioned.length > at ? { at, first: ctx.positioned[at] } : null,
        drawn: NaN,
        content: NaN,
        partial: partialsMade() !== stands,
      });
    }
  }
  laid.width = box.width;
  laid.height = box.height;
  laid.tall = NaN;
}

/**
 * Lay an item out at a border-box width: a table the flex layout gives its
 * width at that width as its own (`Laid.across`), for this layout alone. A
 * width Yoga asks its content at is one the table comes to by its columns
 * all the same — its widest, or the room where that is less — so that is
 * no matter; an unbounded one, a probe of a box around the flex box, is
 * the table's to shrink in.
 */
function layoutAt(
  box: Box,
  ctx: LayoutContext,
  width: number,
  containing: number,
  laid: Laid,
): void {
  if (!laid.across || !Number.isFinite(width)) {
    ctx.layoutSubtree(box, width, containing);
    return;
  }
  STRETCHED_ACROSS.add(box);
  try {
    ctx.layoutSubtree(box, width, containing);
  } finally {
    STRETCHED_ACROSS.delete(box);
  }
}

/**
 * The layout this pass made of an item at its content's own height
 * (`layoutNaturally`), where one at `width` now would be the same: the same
 * width, the same edges — a percentage among them resolved, as the layout
 * leaves them — the same containing block's width where a limit on its own
 * is a percentage of it, and the same height for its percentages, where its
 * own style reads that at all, which the flex box around it coming to a
 * definite height changes for every item in it. Its `height` is the item's
 * there whatever has laid it out since, and the layout is the one the box
 * has where nothing has (`Box.layoutSerial`).
 */
function keptNatural(
  box: Box,
  ctx: LayoutContext,
  width: number,
  containing: number,
): Natural | null {
  const kept = naturalAt(box, width);
  if (kept === undefined) return null;
  if (kept.partial && !ctx.probing) return null;
  // An earlier layout's, kept as a block in a flow is (`mayKeepLaid`):
  // where the box has that layout still, and nothing in it has changed
  // since (`forgetSizes`, which drops this). A page's flex column of a
  // hundred paragraphs had every one laid out again for a sparkle beside
  // one of them, three times a second.
  const before = kept.ctx !== ctx;
  if (
    before &&
    (kept.serial !== box.layoutSerial || !keepsNatural(box, ctx, kept))
  ) {
    return null;
  }
  if (!Number.isNaN(kept.containing) && kept.containing !== containing) {
    return null;
  }
  if (
    (!Object.is(kept.base, box.percentHeightBase) && readsPercentBase(box)) ||
    !Object.is(kept.quirk, handedQuirk(box))
  ) {
    return null;
  }
  // the boxes in it that are positioned last are still waiting to be: a
  // `line-clamp: auto` box laid out a second time forgets the ones its
  // first layout found
  if (
    !before &&
    kept.queued &&
    ctx.positioned[kept.queued.at] !== kept.queued.first
  ) {
    return null;
  }
  const edges = kept.edges;
  if (
    edges[0] !== box.marginTop ||
    edges[1] !== box.marginRight ||
    edges[2] !== box.marginBottom ||
    edges[3] !== box.marginLeft ||
    edges[4] !== box.borderTop ||
    edges[5] !== box.borderRight ||
    edges[6] !== box.borderBottom ||
    edges[7] !== box.borderLeft ||
    edges[8] !== box.padTop ||
    edges[9] !== box.padRight ||
    edges[10] !== box.padBottom ||
    edges[11] !== box.padLeft
  ) {
    return null;
  }
  if (before) {
    // this layout's from here on, the boxes out of the flow in it counted
    // as kept rather than queued (`keepLaid`)
    keepLaid(box, ctx);
    kept.ctx = ctx;
    kept.pass = ctx.reusePass!;
    kept.queued = null;
  }
  return kept;
}

/**
 * Whether a layout may keep an item's natural layout that an earlier one
 * made (`mayKeepLaid`). A probe may keep one a probe or a layout made,
 * which lay the item out alike at a width, where all of the item was laid
 * out — none of it left for a layout that stops to set aside, which a
 * probe has to measure — and it holds no box out of the flow, which a
 * kept box counts in the document's reach. A layout may keep only one a
 * layout made: a probe keeps none of what a layout keeps by the boxes in
 * the item (`FLOW_PLACE`, `LAID`). A probe that kept none laid all of an
 * item out at each layout, whatever changed: a webmail page's hidden
 * strip of 2,496 senders, in the `auto` column of a grid whose min-content
 * its flex row asks, was laid out again inside each probe of it, some
 * 700 ms of every layout on macOS.
 */
function keepsNatural(box: Box, ctx: LayoutContext, kept: Natural): boolean {
  if (!ctx.probing) return !kept.probe && mayKeepLaid(box, ctx, kept);
  return (
    kept.whole &&
    mayKeepLaid(box, ctx, kept, true) &&
    !ctx.blockers!.holders.has(box)
  );
}

/** A layout of an item at its content's own height (`layoutNaturally`): in
 *  which pass, which of the box's layouts it was, and what it was made
 *  from. */
interface Natural {
  ctx: LayoutContext;
  /** What a later layout keeps it by (`keepsNatural`): the layout's
   *  `reusePass`, NaN where it keeps none, and the viewport height, scale
   *  and fonts it was laid out at. */
  pass: number;
  /** Whether a probe made it, which only a probe keeps. */
  probe: boolean;
  /** Whether it is all of the item, which is what a probe keeps: one a
   *  layout that stops made may leave some of it set aside. */
  whole: boolean;
  under: LaidUnder;
  scale: number | undefined;
  fonts: FontsLike | null;
  serial: number;
  /** The border-box width it was asked for at. */
  width: number;
  /** Its containing block's width, where a limit on its own width is a
   *  percentage of that (`readsContaining`), and else NaN: a nest of flex
   *  boxes is laid out in rooms of many widths, and an item with no such
   *  limit is laid out the same in each. */
  containing: number;
  /** The height its percentages were of, and the quirk's base it handed
   *  on (`handedQuirk`). */
  base: number;
  quirk: number;
  /** Its margins, borders and padding once laid out (`edgesOf`). */
  edges: number[];
  height: number;
  /** The first of the out-of-flow boxes that layout queued to be
   *  positioned (`LayoutContext.positioned`) and where; null for none. */
  queued: { at: number; first: LayoutContext['positioned'][number] } | null;
  /** What `autoMinimums` read from that layout, NaN until it has: how wide
   *  it drew, and how far down its content came, each its border box's. */
  drawn: number;
  content: number;
  /** Whether a block in it stood for a probe, and is where an earlier
   *  layout put it (`partialsMade`): a layout of it only a probe may keep,
   *  or read how far down it came. */
  partial: boolean;
}

/** By box, the natural layouts made of it, one a width, the latest last:
 *  no more than `NATURAL_WIDTHS` of them. Only the latest is the layout
 *  the box has; another answers a height its width came to (`measureBox`),
 *  where the pass made it. A flex row of items measured at their widest
 *  and then laid out at their width, and laid out at each again for each
 *  of the layouts around it, laid each item out again at every one: a
 *  webmail page's content pane, whose widest is a strip of 2,496 hidden
 *  senders, at 545,008 device pixels and its own 1,476 by turns, a dozen
 *  times a layout. */
const NATURAL = new WeakMap<Box, Natural[]>();
const NATURAL_WIDTHS = 4;

/** How many natural layouts were made (`layoutNaturally`), and layouts
 *  apart that a column item's content is measured from (`columnContent`),
 *  for a test to count what a layout lays out again. */
let naturalLayouts = 0;
export function naturalLayoutsMade(): number {
  return naturalLayouts;
}

/** The natural layout made of a box at a width, where one was. */
function naturalAt(box: Box, width: number): Natural | undefined {
  const made = NATURAL.get(box);
  if (made === undefined) return undefined;
  for (let i = made.length - 1; i >= 0; i -= 1) {
    if (made[i].width === width) return made[i];
  }
  return undefined;
}

/** Note the natural layout a box has now, in place of one at its width. */
function noteNatural(box: Box, natural: Natural): void {
  const made = NATURAL.get(box);
  if (made === undefined) {
    NATURAL.set(box, [natural]);
    return;
  }
  const at = made.findIndex((one) => one.width === natural.width);
  if (at >= 0) made.splice(at, 1);
  made.push(natural);
  if (made.length > NATURAL_WIDTHS) made.shift();
}

/** Note what was read from the layout an item has, where that is the one
 *  its content's own height makes of it at `width`. */
function remember(
  box: Box,
  ctx: LayoutContext,
  width: number,
  containing: number,
  field: 'drawn' | 'content',
  value: number,
): void {
  const made = keptNatural(box, ctx, width, containing);
  if (made !== null && made.serial === box.layoutSerial) made[field] = value;
}

/** A box's edges, which a layout resolves again against the width it is
 *  given: margins, borders, padding, each from the top round. */
function edgesOf(box: Box): number[] {
  return [
    box.marginTop,
    box.marginRight,
    box.marginBottom,
    box.marginLeft,
    box.borderTop,
    box.borderRight,
    box.borderBottom,
    box.borderLeft,
    box.padTop,
    box.padRight,
    box.padBottom,
    box.padLeft,
  ];
}

/** Whether the width a box is laid out at is held to a percentage of its
 *  containing block's: a least or greatest width that is one. */
function readsContaining(box: Box): boolean {
  const style = box.style;
  return (
    isPct(style.minWidth) ||
    (style.maxWidth !== 'none' && isPct(style.maxWidth))
  );
}

/** Whether a box's own layout reads the height its percentages are of: a
 *  height, a least or greatest one, or an offset that is a percentage, a
 *  height that is a keyword — `stretch` fills it — or an anonymous box,
 *  which hands it on to what is in it (`percentBaseInside`). One that does
 *  not hands what it holds none of it either, whatever it was handed. */
export function readsPercentBase(box: Box): boolean {
  if (!box.el && !box.pseudo) return true;
  const style = box.style;
  return (
    isPct(style.height) ||
    isPct(style.minHeight) ||
    (style.maxHeight !== 'none' && isPct(style.maxHeight)) ||
    isPct(style.top) ||
    isPct(style.bottom) ||
    style.heightKeyword !== null ||
    style.minHeightKeyword !== null ||
    style.maxHeightKeyword !== null ||
    style.heightSize !== null ||
    style.minHeightSize !== null ||
    style.maxHeightSize !== null
  );
}

/**
 * Whether an item along a row is held at its content at its narrowest
 * wherever it is narrower (`autoMinimums`): one whose automatic minimum is
 * that and nothing else — a box its content sizes, with no width, least
 * width, greatest width or ratio of its own that weighs in, and no
 * overflow that lets it be smaller (CSS Flexbox 4.5).
 */
function heldAtMinContent(box: Box): boolean {
  const kind = box.kind;
  if (kind === 'replaced' || kind === 'table' || kind === 'text') return false;
  if (kind === 'break') return false;
  const style = box.style;
  return (
    style.width === AUTO &&
    !style.widthKeyword &&
    style.minWidth === AUTO &&
    !style.minWidthKeyword &&
    style.maxWidth === 'none' &&
    !scrollsAlong(style, 'x') &&
    !boxRatio(box)
  );
}

/** The width an item's content is measured at: the width Yoga gives it
 *  exactly, or its max-content width, no wider than any it may take up to
 *  (CSS Flexbox 9.2) — and, given its min-content width, no narrower than
 *  that either. */
function innerWidth(
  width: number,
  mode: number,
  maxContent: () => number,
  minContent?: () => number,
): number {
  if (mode === Y.MEASURE_MODE_EXACTLY && Number.isFinite(width)) {
    return Math.max(0, width);
  }
  const content = maxContent();
  if (mode !== Y.MEASURE_MODE_AT_MOST || !Number.isFinite(width)) {
    return content;
  }
  // a room exactly as wide as the content, as Yoga holds it, is room for it
  if (content <= width || nearly(content, width)) return content;
  const room = Math.max(0, width);
  return minContent ? Math.min(content, Math.max(room, minContent())) : room;
}

/**
 * An item's automatic minimum (CSS Flexbox 4.5): with `min-width: auto` in
 * a row, or `min-height: auto` in a column, an item its content sizes is no
 * smaller along the row than its content comes to — its min-content width,
 * or its content's height at its width.
 * Yoga has no such minimum, and shrank an item under a long word or a
 * column's content, which ran out over the next one; `min-w-0` is what
 * lets an item shrink past it, and so `auto` is kept apart from 0.
 *
 * Asked of an item only where its content overflows it at the size Yoga
 * gave it, laid out there as the final pass would lay it out and keeps
 * (`Laid`), so a row with room pays for nothing. True where some item
 * was given a minimum and the row has to be laid out again.
 */
/** Whether a box is a compressible replaced element's, whose percentage
 *  size counts for nothing in its min-content contribution (CSS Sizing 3,
 *  5.2.2): a form control's but a button's, a `<select>` and a
 *  `<textarea>`. */
function compressible(box: Box): boolean {
  const el = box.el;
  if (box.kind !== 'replaced' || !el) return false;
  if (el.name === 'select' || el.name === 'textarea') return true;
  if (el.name !== 'input') return false;
  const type = (el.attribs.type ?? '').toLowerCase();
  return !BUTTON_INPUTS.has(type);
}
const BUTTON_INPUTS = new Set(['button', 'submit', 'reset', 'image']);

function autoMinimums(
  items: { box: Box; node: FlexNode; laid: Laid }[],
  row: boolean,
  ctx: LayoutContext,
  containingWidth: number,
  hold: Hold,
): boolean {
  let changed = false;
  // the legacy flexible box has no automatic minimum: an item that may
  // shrink shrinks to the box, an image or a field as much as a block, as
  // Blink lays one out, but for a fieldset, which no engine compresses
  // (WPT's compat/webkit-box-item-shrink-001, -002)
  const legacy = !!items[0]?.box.parent?.style.webkitBox;
  for (const { box, node, laid } of items) {
    if (box.kind === 'text' || box.kind === 'break') continue;
    if (legacy && !(box.el && tagOf(box.el) === 'fieldset')) continue;
    const style = box.style;
    // a measure left the percentages in its padding of nothing
    if (
      row &&
      (typeof style.paddingLeft !== 'number' ||
        typeof style.paddingRight !== 'number')
    ) {
      resolveEdges(box, containingWidth);
    }
    const width = meant(
      row ? laid.main : node.getComputedWidth(),
      laid.set,
      laid.stretch,
      laid.width,
      row ? laid.held : NaN,
    );
    // A table is no smaller than it can be along either axis, whatever its
    // own least says, `min-width: 0` and `min-height: 0` among it: its
    // columns at their narrowest along a row, and down a column its rows
    // and captions at the width it has, however short a height of its own
    // is (CSS 2.1 17.5.2 and 17.5.3; Blink, `length_utils.cc`: "Tables
    // can't shrink below their min-intrinsic size"). The line is laid out
    // with it so, and the items after it start where it ends: Yoga had it
    // as small as its line, and the next item over the rest of it — read
    // as a block's content, two pixels into it, the spacing under its rows
    if (box.kind === 'table') {
      // as wide as its columns at their widest, where Yoga measured that,
      // it has room for them at their narrowest, which is a layout less
      const widest = row ? MAX_CONTENT.get(box) : undefined;
      if (
        widest !== undefined &&
        laid.main >= widest + box.horizontalExtra - 0.01
      ) {
        continue;
      }
      const least = row
        ? minContentOf(box, ctx, laid)
        : tableContent(box, ctx, width, containingWidth, laid);
      if (laid.main >= least - 0.01) continue;
      holdAt(node, laid, row, least, hold);
      changed = true;
      continue;
    }
    // `min-height: stretch` down a column is what the margins leave of a
    // definite height, set with the item (`applyItem`), and nothing where
    // it is not definite (CSS Sizing 4, 6.1): no automatic minimum either
    // way (WPT's `css-sizing/stretch/indefinite-4`)
    if (!row && style.minHeightKeyword === 'stretch') continue;
    // a box that scrolls along the line has none, but for one that asks for its
    // content's height
    const asked = !row && style.minHeightKeyword !== null;
    if (!asked && scrollsAlong(style, row ? 'x' : 'y')) {
      continue;
    }
    // a replaced item's content along a row is its natural width
    if (row && box.kind === 'replaced') {
      if (style.minWidth !== AUTO || style.minWidthKeyword) continue;
      const least = replacedMinimum(box, containingWidth, true);
      if (least === null || width >= least - 0.01) continue;
      holdAt(node, laid, row, least, hold);
      changed = true;
      continue;
    }
    // An item with a ratio and a definite height is along a row as wide
    // as that height makes it, or as its content at its narrowest where
    // that is wider (4.5's content size suggestion, its min-content size
    // through the ratio, and CSS Sizing 4, 5.2) — and no wider for it
    // than a width of its own
    if (
      row &&
      box.kind !== 'replaced' &&
      style.minWidth === AUTO &&
      !style.minWidthKeyword
    ) {
      const through = ratioBasis(box);
      if (through !== null) {
        let least = Math.max(
          through,
          leastAcross(box, ctx, laid, containingWidth),
        );
        const own = resolveOrNull(style.width, containingWidth);
        const extra = style.boxSizing === 'border-box' ? 0 : box.setExtraX;
        if (own !== null) least = Math.min(least, own + extra);
        if (style.maxWidth !== 'none') {
          const most = resolveOrNull(style.maxWidth, containingWidth);
          if (most !== null) least = Math.min(least, most + extra);
        }
        if (width >= least - 0.01) continue;
        holdAt(node, laid, row, least, hold);
        changed = true;
        continue;
      }
    }
    // `auto` in a `calc-size()` is this minimum, which it is worked out from
    const sized = row
      ? style.minWidthKeyword
        ? null
        : style.minWidthSize
      : style.minHeightKeyword
        ? null
        : style.minHeightSize;
    const ofAuto = sized && (sized.calc || sized.size !== 0) ? sized : null;
    const worked = (least: number): number => {
      if (!ofAuto) return least;
      const extra = row ? box.setExtraX : box.setExtraY;
      return sizedBy(ofAuto, least, extra, style.boxSizing, containingWidth);
    };
    if (
      !ofAuto &&
      (row
        ? style.minWidth !== AUTO ||
          style.minWidthKeyword ||
          style.widthKeyword === 'stretch'
        : style.minHeight !== AUTO && !asked)
    ) {
      continue;
    }
    // One with a width of its own is no narrower along a row than the
    // lesser of that width and its content at its narrowest (4.5's
    // specified and content size suggestions): a `width: 250px` sidebar
    // with `flex-basis: 0` is 250 wide beside the item that takes the
    // rest, and one holding a longer word is still no wider than 250
    if (row && style.width !== AUTO) {
      const own = resolveOrNull(style.width, containingWidth);
      if (own === null) continue;
      const extra = style.boxSizing === 'border-box' ? 0 : box.setExtraX;
      let least = own + extra;
      if (style.maxWidth !== 'none') {
        const most = resolveOrNull(style.maxWidth, containingWidth);
        if (most !== null) least = Math.min(least, most + extra);
      }
      if (width >= least - 0.01 && !ofAuto) continue;
      least = worked(
        Math.min(least, leastAcross(box, ctx, laid, containingWidth)),
      );
      if (laid.main >= least - 0.01) continue;
      holdAt(node, laid, row, least, hold);
      changed = true;
      continue;
    }
    // What a height its row gives it makes of what it holds is that
    // height's alone (`heightGiven`): its content is measured there, as its
    // flex base size was (`maxContent`), and not read from a layout at its
    // content's own height, where an image `height: 100%` in it is its
    // natural size and held the item to that
    const given = row ? widestAtHeight(box, ctx) : null;
    if (given !== null) {
      if (!ofAuto && transferredWidth(box, given) <= width + 0.01) continue;
      let least = worked(
        transferredWidth(box, leastAcross(box, ctx, laid, containingWidth)),
      );
      const extra = style.boxSizing === 'border-box' ? 0 : box.setExtraX;
      if (style.maxWidth !== 'none') {
        const most = resolveOrNull(style.maxWidth, containingWidth);
        if (most !== null) least = Math.min(least, most + extra);
      }
      if (laid.main >= least - 0.01) continue;
      holdAt(node, laid, row, least, hold);
      changed = true;
      continue;
    }
    // no narrower than its content at its widest, where Yoga measured that
    // — and than what a ratio makes of its least height, which a content
    // no wider may still be held to
    const widest = row ? MAX_CONTENT.get(box) : undefined;
    if (
      !ofAuto &&
      widest !== undefined &&
      transferredWidth(box, widest + box.horizontalExtra) <= width + 0.01
    ) {
      continue;
    }
    // What its content's own height makes of it at this width — how wide
    // that drew, along a row, and how far down, along a column — is read
    // from that layout, which the item is given where it has another: or
    // is what this pass read from it before, where the flex box is laid
    // out a second time (`layoutNaturally`)
    const kept = keptNatural(box, ctx, width, containingWidth);
    const read = kept === null ? NaN : row ? kept.drawn : kept.content;
    if (Number.isNaN(read) && !(Math.abs(laid.width - width) <= 0.01)) {
      layoutNaturally(box, ctx, width, containingWidth, laid);
    }
    const height = Number.isNaN(read) ? laid.height : kept!.height;
    let least: number;
    if (row) {
      // or than what it drew at the width it has: nothing overflows it —
      // unless a line in it fits for being cut short by `text-overflow`,
      // which is how the line is drawn and no part of how wide it is: a
      // button whose label is a `truncate` span is no narrower than the
      // label, where it was shrunk and the label cut. No width, then, that
      // it drew at, which is what is kept of it
      let drawn = read;
      if (Number.isNaN(drawn)) {
        const seen = { cut: false };
        drawn = intrinsicWidth(box, seen) + box.horizontalExtra;
        if (seen.cut) drawn = Infinity;
        remember(box, ctx, width, containingWidth, 'drawn', drawn);
      }
      if (
        !ofAuto &&
        Number.isFinite(drawn) &&
        transferredWidth(box, drawn) <= width + 0.01
      ) {
        continue;
      }
      // within what a ratio makes of its least and greatest heights (4.5's
      // content size suggestion) — asked, where nothing works it out of it,
      // only whether it is wider than the item (`boundingWords`): a line
      // that holds its words within it says none of them is wider
      const plain = !ofAuto && ratioBasis(box) === null && !style.aspectRatio;
      least = worked(
        transferredWidth(
          box,
          leastAcross(
            box,
            ctx,
            laid,
            containingWidth,
            plain ? laid.main : undefined,
          ),
        ),
      );
      const extra = style.boxSizing === 'border-box' ? 0 : box.setExtraX;
      if (style.maxWidth !== 'none') {
        const most = resolveOrNull(style.maxWidth, containingWidth);
        if (most !== null) least = Math.min(least, most + extra);
      }
      if (laid.main >= least - 0.01) continue;
      holdAt(node, laid, row, least, hold);
    } else {
      // its height, or where it has one of its own and its content comes to
      // less, its content's: the lesser of the two (4.5), which one it was
      // not shrunk under needs no measure of
      let tall =
        box.kind === 'replaced' && style.height === AUTO ? Infinity : height;
      let pressed: number | null = null;
      // a height that is a percentage is the specified size suggestion as it
      // resolves against the flex box's height, and not the height the item
      // was shrunk to; a compressible control's percentage is nothing there
      // (CSS Sizing 3, 5.2.2: its min-content contribution), so a text field
      // shrinks with the box and a button holds to its label (WPT's
      // flex-item-compressible-002)
      if (isPct(style.height) && !style.height.of) {
        const extra = style.boxSizing === 'border-box' ? 0 : box.setExtraY;
        // — with what its size has beside the percentage, whatever its
        // natural one: a slider `calc(140px + 100%)` tall is no shorter
        if (compressible(box)) tall = pressed = (style.height.px ?? 0) + extra;
        else {
          const own = resolveOrNull(style.height, box.percentHeightBase);
          if (own !== null) tall = own + extra;
        }
      }
      if (
        !ofAuto &&
        laid.main >= tall - 0.01 &&
        measuredApart(box) &&
        Number.isNaN(read)
      ) {
        continue;
      }
      let content = Number.isNaN(read)
        ? columnContent(box, ctx, laid, width, containingWidth)
        : read;
      // within what the ratio makes of its least and greatest widths
      if (box.kind !== 'replaced') {
        content = transferredHeight(box, content, containingWidth);
      }
      least = worked(pressed ?? Math.min(tall, content));
      const extra = style.boxSizing === 'border-box' ? 0 : box.setExtraY;
      if (style.maxHeight !== 'none') {
        const most = resolveOrNull(style.maxHeight, NaN);
        if (most !== null) least = Math.min(least, most + extra);
      }
      if (laid.main >= least - 0.01) continue;
      holdAt(node, laid, row, least, hold);
    }
    changed = true;
  }
  return changed;
}

/** Whether what a column item holds reads a height of the item's own, and its
 *  content is measured in a layout without it (`columnContent`). */
function measuredApart(box: Box): boolean {
  return (
    box.style.height !== AUTO && (box.kind === 'flex' || percentHeightsIn(box))
  );
}

/**
 * How far down a column item's content comes at a border-box width, its
 * border box's, from the layout its content's own height makes of it
 * there (`layoutNaturally`), which it has: what a height of its own has no
 * say in, which its automatic minimum reads (CSS Flexbox 4.5), and a flex
 * basis of `content` (9.2.3, E).
 */
function columnContent(
  box: Box,
  ctx: LayoutContext,
  laid: Laid,
  width: number,
  containingWidth: number,
): number {
  if (box.kind === 'replaced') {
    // through its ratio from a width that is definite, its own or the one
    // the column's one line stretches it to, and else from its natural one
    const column = box.parent?.style;
    const given =
      box.style.width !== AUTO ||
      (!!column &&
        column.flexWrap === 'nowrap' &&
        stretches(box, column, false));
    if (!given && box.style.height === AUTO) return laid.height;
    const across = given ? width : (replacedContent(box, null) ?? width);
    const content =
      replacedHeight(box, across - box.horizontalExtra) ??
      defaultObjectHeight(box);
    return content === null ? laid.height : content + box.verticalExtra;
  }
  // an item in another writing mode runs its lines down the column: its
  // content there is its frame's at its narrowest, its longest word, and
  // not the height it was laid out at, which is the room it was given
  const frame = framed.any ? FRAMES.get(box) : undefined;
  if (frame && frame.kind === 'block') {
    const serial = frame.layoutSerial;
    const least = narrowestOf(frame, ctx) + box.verticalExtra;
    // Where that laid the frame out, at no width, the item no longer holds
    // the layout it was measured in, and is laid out again: kept, the
    // frame's lines stood where the probe left them, which `reflectFrame`
    // had not put back across it, and a `vertical-lr` item ran from right
    // to left
    if (frame.layoutSerial !== serial) {
      laid.width = NaN;
      box.layoutSerial = 0;
    }
    return least;
  }
  if (measuredApart(box)) {
    // what its content comes to where it has no height to take
    // percentages of, as an intrinsic size is measured: laid out so
    // apart, and the final pass lays it out again. What that came to is
    // kept with the natural layout at this width, as a content is, for the
    // next time the column asks — which it does of every item again once
    // it holds one at its least: a webmail page's whole document was laid
    // out apart twice a layout so, and a pane in it seven times.
    const natural = keptNatural(box, ctx, width, containingWidth);
    FLEXED_HEIGHT.set(box, NaN);
    try {
      ctx.layoutSubtree(box, width, containingWidth);
    } finally {
      FLEXED_HEIGHT.delete(box);
    }
    naturalLayouts += 1;
    laid.width = NaN;
    const content = ratioContent(box, contentBottom(box) + box.verticalExtra);
    if (natural !== null) natural.content = content;
    return content;
  }
  const content = ratioContent(box, contentBottom(box) + box.verticalExtra);
  remember(box, ctx, width, containingWidth, 'content', content);
  return content;
}

/** Whether an item has a least or a greatest height of a length, which a
 *  layout of it holds its height to. */
function limitedDown(style: ComputedStyle): boolean {
  return style.minHeight !== AUTO || style.maxHeight !== 'none';
}

/** A row item's border-box width before its line flexes it: its own, or a
 *  basis of a length, or its content's widest, within its least and its
 *  greatest width. */
function rowWidthBefore(
  box: Box,
  ctx: LayoutContext,
  laid: Laid,
  containingWidth: number,
  /** Its padding and border, where its lengths are its content box's. */
  across: number,
  [least, most]: [number, number],
): number {
  const basis = box.style.flexBasis;
  let width = Number.isFinite(laid.set)
    ? laid.set
    : typeof basis === 'number'
      ? basis + across
      : contentSizedWidth(box, ctx, 'max-content', Infinity, containingWidth);
  if (Number.isFinite(most)) width = Math.min(width, most);
  if (Number.isFinite(least)) width = Math.max(width, least);
  return width;
}

/** Whether a table has a caption. */
function hasCaptions(box: Box): boolean {
  for (const child of box.children) {
    if (child.kind === 'table-caption') return true;
  }
  return false;
}

/** How tall a table item's captions are down a column, laid out at the
 *  width the column gives it: its own, or the line's where it stretches
 *  across it, or what it shrinks to in that room. */
function captionsDown(
  box: Box,
  ctx: LayoutContext,
  containingWidth: number,
  laid: Laid,
): number {
  const room = Math.max(0, containingWidth - box.marginLeft - box.marginRight);
  const width = Number.isFinite(laid.set)
    ? laid.set
    : contentSizedWidth(
        box,
        ctx,
        box.parent && stretches(box, box.parent.style, false)
          ? 'stretch'
          : 'fit-content',
        room,
        containingWidth,
      );
  layoutNaturally(box, ctx, width, containingWidth, laid);
  return box.captionTop + box.captionBottom;
}

/** Whether a least or a greatest size is a keyword of the content's, which
 *  `stretch` is not. */
function byContent(keyword: ContentSize | null): boolean {
  return keyword !== null && keyword !== 'stretch';
}

/** A table item's rows and captions at a border-box width, its border box's
 *  height apart from one it sets (`TABLE_CONTENT`): read from its layout
 *  there, which it is given where it has another, and kept for the pass. */
function tableContent(
  box: Box,
  ctx: LayoutContext,
  width: number,
  containing: number,
  laid: Laid,
): number {
  const kept = keptNatural(box, ctx, width, containing);
  if (kept !== null && !Number.isNaN(kept.content)) return kept.content;
  // where the box has that layout still, it is put back and not made again
  layoutNaturally(box, ctx, width, containing, laid);
  const content = TABLE_CONTENT.get(box) ?? box.height;
  remember(box, ctx, width, containing, 'content', content);
  return content;
}

/** A laid-out item's content height, its border box's: no less than its
 *  width through its ratio, height of its own or not (CSS Sizing 4, 5.1). */
function ratioContent(box: Box, content: number): number {
  const aspect = box.style.aspectRatio;
  if (!aspect || box.kind === 'replaced') return content;
  return Math.max(
    content,
    box.style.boxSizing === 'border-box'
      ? box.width / aspect.ratio
      : Math.max(0, box.width - box.setExtraX) / aspect.ratio + box.setExtraY,
  );
}

/** How a flex box holds its items to their least sizes (`holdAt`). */
interface Hold {
  /** Whether an item is frozen at its least size: on the one line of a
   *  box that does not wrap. */
  frozen: boolean;
  /** Whether Yoga takes a length for a basis along the main axis
   *  (`applyItem`'s `setBasis`), and else the item's own size. */
  basis: boolean;
}

/**
 * Hold an item to its least size along the main axis, the size Yoga gave
 * it being under that. It is frozen there, as CSS Flexbox freezes an item
 * its minimum stops (9.7, step 4): inflexible, at that size, the rest of
 * the line sharing what is left. Handed the minimum as a `min-width`
 * alone, Yoga makes it the item's flex base size, which is two things the
 * specification does not do:
 *
 * - where the line has room to share out, the item takes its share on top
 *   of the minimum: of three `flex: 1` items in 300 pixels, the one with a
 *   word 200 wide was 233, where it is 200 and the others 50 each;
 * - where every item of a line is held, Yoga divides what the line is
 *   short of by what is left of the shrink factors once it has taken each
 *   item's away — nothing, or a float's rounding of it. Two items 110.992
 *   and 62.706 pixels wide in a row too narrow for them came out billions
 *   of pixels wide, and 31.3 and 17.7 came out as they are: by the digits
 *   of their sizes, which are a text's widths in whatever font it is set.
 *
 * On the one line of a box that does not wrap, an item Yoga had under its
 * minimum has no more room when another is held too, so frozen is where it
 * ends. In a box that wraps it may have: the minimums move the line breaks
 * (9.3), and an item held on a crowded line may be on one with room to
 * grow in once they have. There the minimum is left to Yoga, as a minimum;
 * only a line of one item is short of room there, and what Yoga takes away
 * from its shrink factors is exactly what it added.
 */
function holdAt(
  node: FlexNode,
  laid: Laid,
  row: boolean,
  least: number,
  hold: Hold,
): void {
  if (row) {
    node.setMinWidth(least);
    laid.narrowest = least;
  } else node.setMinHeight(least);
  if (!hold.frozen) return;
  laid.auto = true;
  laid.minimum = least;
  freezeAt(node, laid, row, least, hold);
}

/** Freeze an item at a size along the main axis: inflexible, and that size
 *  its flex base size. */
function freezeAt(
  node: FlexNode,
  laid: Laid,
  row: boolean,
  size: number,
  hold: Hold,
): void {
  laid.held = size;
  node.setFlexGrow(0);
  node.setFlexShrink(0);
  if (hold.basis) node.setFlexBasis(size);
  else if (row) node.setWidth(size);
  else node.setHeight(size);
}

/** The one line of a flex box that does not wrap, as it is shared out here
 *  (`resolveLine`). */
interface FlexLine {
  /** Whether its items are frozen at the sizes 9.7 shares it out to. */
  resolved: boolean;
  /** Its size along the main axis, where the box has one: its content
   *  box's width along a row, its height down a column of a height. NaN
   *  down a column that is as tall as its items make it, within limits. */
  size: number;
  /** Those limits, the least and the most its content box may be tall. */
  floor: number;
  ceiling: number;
  /** What is between the items' border boxes along it: the gaps, and
   *  their margins, an `auto` one none (8.1). */
  between: number;
  /**
   * Whether it is a row laid out in no room at all — how the box's
   * min-content width is measured (`MIN_CONTENT_PROBE`), where what an
   * item contributes to that is its min-content width and not a share of
   * a line. An item whose flex base size is its content's is taken there
   * at the size Yoga took, its content fitted to no room, and not at its
   * max-content width (`Laid.fitted`): a `flex: none` box of two floats
   * counted at its widest made a `width: min-content` flex box half as
   * wide again as Chrome has it. A row that is truly as wide as nothing is
   * taken the same way, and is laid out as Yoga has it.
   */
  probe: boolean;
}

/** What is between the border boxes of a line's items along the main
 *  axis: the gaps, and their margins, an `auto` one none — which is what
 *  it is while the line is shared out (CSS Flexbox 9.7, 8.1). */
function betweenOf(
  items: readonly { box: Box }[],
  row: boolean,
  gap: number,
): number {
  let between = gap * Math.max(0, items.length - 1);
  for (const { box } of items) {
    const style = box.style;
    if (row) {
      if (style.marginLeft !== AUTO) between += box.marginLeft;
      if (style.marginRight !== AUTO) between += box.marginRight;
    } else {
      if (style.marginTop !== AUTO) between += box.marginTop;
      if (style.marginBottom !== AUTO) between += box.marginBottom;
    }
  }
  return between;
}

/**
 * Share out the one line of a box that does not wrap as CSS Flexbox 9.7
 * does, where Yoga's answer for it may not be that, and freeze every item
 * at the size it comes to; whether Yoga was asked again.
 *
 * Yoga 3.2.1 shares a line out in two passes where 9.7 goes round until
 * no item's limit stops it, and each pass has its own way of coming out
 * elsewhere:
 *
 * - the first takes each item a limit stops out of the sum of the flex
 *   factors as it goes, and divides what the line is short of by that
 *   running sum, but takes the item's size off what the line is short of
 *   only once it has been round them all (react/yoga#2006, put right on
 *   Yoga's `main` behind an errata bit and in no release). Every item
 *   after the first one stopped is shrunk too far for it, and may be
 *   stopped too: `width: 100px` three times with `min-width` 95px, 45px
 *   and 0 in a row of 150 was 100, 100 and 100 wide, and overflowed it,
 *   where 9.7 has 95, 45 and 10 — with every item stopped, the line was
 *   left no shorter than it started, and the second pass shared out
 *   nothing. Where what is left of the sum is a float's rounding of
 *   nothing, the second pass divided by that, and each item came out
 *   billions of pixels wide, or none;
 * - it weighs an item's share of a shortfall by its flex base size where
 *   the item is stopped by a limit before it is shrunk, and adds it to the
 *   sum at its size within the limit, or the other way round: `width:
 *   200px; max-width: 110.992px` beside `200px` within `62.706px`, each
 *   with a `min-width`, in a row of 50 were 76.67 and 43.31, where 9.7
 *   shrinks both from 200 and has them at their minimums;
 * - and with no limit at work, it weighs that share by the flex base size,
 *   its border box's, where 9.7 weighs it by the inner flex base size, its
 *   content box's (step 4c), so an item gives up more the more padding
 *   and borders it has (`weighsPadding`);
 * - a limit that is more than the flex base size stops the item before
 *   any sharing out, and Yoga shares out from there: `flex: 1;
 *   min-width: 200px` beside a `flex: 1` in a row of 600 was 400 and
 *   200, where each grows from 0 and is 300;
 * - where the shrink factors come to less than 1, the line keeps that
 *   part of what it is short of (9.7, step 4b), and Yoga shares all of it
 *   out: a `flex-shrink: 0.5` alone was as wide as its row, where it
 *   keeps half of what it overflows by.
 *
 * Which is why a line is looked at only where Yoga's answer shows one of
 * these could be at work (`unshared`), and else left as it is: a line
 * none of whose items is stopped, that has been shared out, whose items'
 * limits do not clamp their flex base sizes, whose shrink factors come to
 * 1 or more, and which is not short of room with padding and borders more
 * of one item's flex base size than of another's is shared out by Yoga as
 * by 9.7.
 *
 * Each item's flex base size is what its style says it is, or its
 * content's size as the measure function found it (`Laid.sized`), and
 * where neither is known, Yoga is asked for the line with no limits and
 * nothing flexing, where each item is that size (`askBases`). An item held
 * at its automatic minimum is frozen there already (`holdAt`), and the
 * rest are shared out around it.
 */
function resolveLine(
  items: readonly { box: Box; node: FlexNode; laid: Laid }[],
  row: boolean,
  line: FlexLine,
  /** The size along the main axis Yoga laid the line out in. */
  room: number,
  hold: Hold,
  /** Lay the flex box out, as its nodes now are. */
  ask: () => void,
): boolean {
  if (!unshared(items, row, room - line.between, line.probe)) return false;
  let unknown = false;
  for (const { box, laid } of items) {
    laid.base = baseOf(box, laid, row, line.probe);
    if (Number.isNaN(laid.base) && Number.isNaN(laid.held)) unknown = true;
  }
  if (unknown) askBases(items, row, ask);
  const sizes = shareLine(items, row, line);
  if (items.every(({ laid }, i) => Math.abs(sizes[i] - laid.main) <= NEAR)) {
    // Yoga's answer, which asking for the bases has to be put back to
    if (unknown) ask();
    return unknown;
  }
  line.resolved = true;
  freezeLine(items, row, sizes, hold);
  ask();
  return true;
}

/** Freeze each item of a line at the size it was shared out to, but for
 *  one held at its automatic minimum whose flex base size is not known,
 *  which is frozen there already. */
function freezeLine(
  items: readonly { node: FlexNode; laid: Laid }[],
  row: boolean,
  sizes: readonly number[],
  hold: Hold,
): void {
  items.forEach(({ node, laid }, i) => {
    if (Number.isNaN(laid.base)) return;
    freezeAt(node, laid, row, sizes[i], hold);
    // its content's size, where that is what it came to (`Laid.auto`)
    laid.auto = sizes[i] <= laid.minimum + NEAR;
  });
}

/** How near to its room a line may be and have room to spare
 *  (`cappedLines`). */
const SHORT = 0.001;

/** Share a line this engine has shared out again from its items' flex base
 *  sizes, and freeze each item at its size: where one is since held at its
 *  content's size, the rest of the line is shared out around it. */
function shareOut(
  items: readonly { box: Box; node: FlexNode; laid: Laid }[],
  row: boolean,
  line: FlexLine,
  hold: Hold,
): void {
  const sizes = shareLine(items, row, line);
  freezeLine(items, row, sizes, hold);
}

/** Each item's size along the main axis as 9.7 shares the line out from
 *  their flex base sizes (`Laid.base`); one held at its automatic minimum
 *  is frozen there. */
function shareLine(
  items: readonly { box: Box; laid: Laid }[],
  row: boolean,
  line: FlexLine,
): number[] {
  const flexing: Flexing[] = items.map(({ box, laid }) => {
    // an automatic minimum it is held to is its minimum, which 9.7 freezes
    // it at where the line shares out less to it — and not before, which
    // would leave it out of the free space the line started with (4b)
    let least = leastOf(box, laid, row);
    if (!Number.isNaN(laid.minimum)) least = Math.max(least, laid.minimum);
    return {
      base: laid.base,
      least,
      most: Math.max(mostOf(box, laid, row), least),
      extra: row ? box.horizontalExtra : box.verticalExtra,
      grow: box.style.flexGrow,
      shrink: box.style.flexShrink,
      frozen: Number.isNaN(laid.base) ? laid.held : NaN,
    };
  });
  let room = line.size;
  if (Number.isNaN(room)) {
    // down a column that is as tall as its items, within its limits: the
    // sum of their hypothetical sizes (9.9.1)
    room = line.between;
    for (const item of flexing) room += hypotheticalOf(item);
    room = Math.max(line.floor, Math.min(line.ceiling, room));
  }
  return resolveLengths(flexing, room - line.between);
}

/**
 * Whether Yoga's answer for the one line of a box that does not wrap may
 * not be what CSS Flexbox 9.7 makes of it (`resolveLine`): where an item
 * has a limit of its own along the main axis, which 9.7 is then asked —
 * sums of numbers, where each item's flex base size is known — and where
 * none has, what shows in Yoga's answer: an item a limit stopped as the
 * line was shared out, which with none of its own is its padding and
 * borders, a line not shared out while an item may yet flex the way it is
 * out, or flex factors that come to less than 1, which Yoga shares out as
 * though they came to 1 — or, for one item that may grow and shrink, from
 * a flex basis of nothing.
 */
function unshared(
  items: readonly { box: Box; laid: Laid }[],
  row: boolean,
  /** The room for the items' border boxes. */
  room: number,
  /** Whether the line is a min-content probe's (`FlexLine.probe`). */
  probe: boolean,
): boolean {
  let sum = 0;
  for (const { laid } of items) sum += laid.main;
  const over = sum > room + NEAR;
  const under = sum < room - NEAR;
  let grows = 0;
  let shrinks = 0;
  let growable = false;
  for (const { box, laid } of items) {
    // held at its content's size, and frozen (`holdAt`)
    if (!Number.isNaN(laid.held)) continue;
    if (!Number.isNaN(laid.least) || !Number.isNaN(laid.most)) return true;
    const { flexGrow: grow, flexShrink: shrink } = box.style;
    const least = leastOf(box, laid, row);
    const base = baseOf(box, laid, row, probe);
    const size = laid.main;
    grows += grow;
    shrinks += shrink;
    // stopped by its padding where it was shrunk to it, and not where it
    // is that size unflexed
    if (
      shrink > 0 &&
      !under &&
      size <= least + NEAR &&
      !(base <= size + NEAR)
    ) {
      return true;
    }
    if (over && shrink > 0 && size > least + NEAR) return true;
    if (under && grow > 0) growable = true;
  }
  return (
    (growable && grows >= 1) ||
    (!under && shrinks > 0 && shrinks < 1) ||
    (!over && grows > 0 && grows < 1) ||
    (!under && weighsPadding(items, row, room, probe))
  );
}

/**
 * Whether Yoga may have shared out what a line is short of by its items'
 * padding and borders, where 9.7 leaves them out: Yoga weighs an item's
 * share by its flex shrink factor times its flex base size, its border
 * box's, and 9.7 by the factor times its inner flex base size, its content
 * box's (step 4c). The two are the same shares where padding and borders
 * are the same part of the flex base size of every item that shrinks —
 * none of it, most often — and else Yoga takes more from an item the more
 * of them it has: `width: 100px; padding-left: 50px` beside `width: 100px`
 * in a row of 150 was 90 and 60 wide, where each gives up 50 of its
 * content and is 100 and 50. Where an item's flex base size is not known,
 * its padding may be any part of it, and the line is looked at.
 */
function weighsPadding(
  items: readonly { box: Box; laid: Laid }[],
  row: boolean,
  /** The room for the items' border boxes. */
  room: number,
  probe: boolean,
): boolean {
  let sum = 0;
  let shrinking = 0;
  let padded = false;
  let unknown = false;
  // the part of the first flex base size that shrinks that is padding and
  // borders, and whether that of another is not the same
  let part = NaN;
  let uneven = false;
  for (const { box, laid } of items) {
    if (!Number.isNaN(laid.held)) {
      sum += laid.held;
      continue;
    }
    const base = baseOf(box, laid, row, probe);
    if (Number.isNaN(base)) unknown = true;
    else sum += base;
    if (!(box.style.flexShrink > 0)) continue;
    shrinking += 1;
    const extra = row ? box.horizontalExtra : box.verticalExtra;
    if (extra > 0) padded = true;
    if (Number.isNaN(base)) continue;
    const of = base > 0 ? extra / base : 0;
    if (Number.isNaN(part)) part = of;
    else if (Math.abs(of - part) > 1e-9) uneven = true;
  }
  if (shrinking < 2 || !padded) return false;
  return unknown || (uneven && sum > room + NEAR);
}

/** How near two sizes along the main axis are the same, as Yoga's float32s
 *  have them. */
const NEAR = 0.01;

/** An item's flex base size, its border box's, where this engine knows it:
 *  what its style says, or its content's size as last measured — fitted
 *  to no room, in a min-content probe (`FlexLine.probe`) — and no less than
 *  its padding and borders, as Yoga has it. Else NaN. */
function baseOf(box: Box, laid: Laid, row: boolean, probe: boolean): number {
  const extra = row ? box.horizontalExtra : box.verticalExtra;
  const content = probe ? laid.fitted : laid.content;
  return Math.max(laid.sized ? content : laid.basis, extra);
}

/**
 * Give each item that is not frozen the flex base size Yoga makes of it,
 * where this engine does not know it (`baseOf`): the line laid out with no
 * limit on any of them along the main axis and none of them flexing, where
 * each is that size. Their limits and flex factors are put back after.
 */
function askBases(
  items: readonly { box: Box; node: FlexNode; laid: Laid }[],
  row: boolean,
  ask: () => void,
): void {
  const open = items.filter(({ laid }) => Number.isNaN(laid.held));
  for (const { node } of open) {
    if (row) {
      node.setMinWidth(Number.NaN);
      node.setMaxWidth(Number.NaN);
    } else {
      node.setMinHeight(Number.NaN);
      node.setMaxHeight(Number.NaN);
    }
    node.setFlexGrow(0);
    node.setFlexShrink(0);
  }
  ask();
  for (const { box, node, laid } of open) {
    if (Number.isNaN(laid.base)) {
      laid.base = row ? node.getComputedWidth() : node.getComputedHeight();
    }
    if (!Number.isNaN(laid.least)) {
      if (row) node.setMinWidth(laid.least);
      else node.setMinHeight(laid.least);
    }
    if (!Number.isNaN(laid.most)) {
      if (row) node.setMaxWidth(laid.most);
      else node.setMaxHeight(laid.most);
    }
    node.setFlexGrow(box.style.flexGrow);
    node.setFlexShrink(box.style.flexShrink);
  }
}

/** An item as its line is shared out (`resolveLengths`), each size its
 *  border box's along the main axis. */
interface Flexing {
  base: number;
  /** Its least size, no less than `extra`, and its most, no less than
   *  that. */
  least: number;
  most: number;
  /** Its padding and borders. */
  extra: number;
  grow: number;
  shrink: number;
  /** The size it is frozen at from the start, or NaN. */
  frozen: number;
}

/** An item's hypothetical main size: its flex base size within its limits
 *  (CSS Flexbox 9.2, step 3), or where it is frozen, that size. */
function hypotheticalOf(item: Flexing): number {
  return Number.isNaN(item.frozen)
    ? Math.max(item.least, Math.min(item.most, item.base))
    : item.frozen;
}

/**
 * Resolve the flexible lengths of a line (CSS Flexbox 9.7): each item's
 * size along the main axis, sharing out the room its border boxes have
 * from their flex base sizes, and going round again with each item a limit
 * stops frozen at it until none is — the minimums where the line is short
 * of more than the maximums give back, and the other way round.
 */
function resolveLengths(line: readonly Flexing[], room: number): number[] {
  const count = line.length;
  const size = line.map(hypotheticalOf);
  let sum = 0;
  for (const s of size) sum += s;
  // step 1: grow where the line has room at the items' hypothetical sizes
  const grow = sum < room;
  // step 2: an item that does not flex, or would flex away from its limit,
  // is frozen at its hypothetical size — a flex base size Yoga worked out
  // being as near to that as its float32s come, and no further
  const frozen = line.map(
    (item, i) =>
      !Number.isNaN(item.frozen) ||
      (grow ? item.grow : item.shrink) === 0 ||
      (grow ? item.base > size[i] + NEAR : item.base < size[i] - NEAR),
  );
  const free = (): number => {
    let left = room;
    for (let i = 0; i < count; i++) left -= frozen[i] ? size[i] : line[i].base;
    return left;
  };
  // step 3
  const initial = free();
  const off = new Array<number>(count).fill(0);
  for (;;) {
    // step 4a
    let factors = 0;
    let open = false;
    for (let i = 0; i < count; i++) {
      if (frozen[i]) continue;
      open = true;
      factors += grow ? line[i].grow : line[i].shrink;
    }
    if (!open) break;
    // 4b: flex factors that come to less than 1 share out that part of the
    // free space the line started with
    let left = free();
    if (factors < 1) {
      const part = initial * factors;
      if (Math.abs(part) < Math.abs(left)) left = part;
    }
    // 4c: shared by the grow factors, or by the shrink factors each times
    // the item's inner flex base size
    let scaled = 0;
    if (!grow) {
      for (let i = 0; i < count; i++) {
        if (!frozen[i])
          scaled += line[i].shrink * (line[i].base - line[i].extra);
      }
    }
    // 4d: each within its limits, and how far that took it
    let violation = 0;
    for (let i = 0; i < count; i++) {
      if (frozen[i]) continue;
      const item = line[i];
      let target = item.base;
      if (grow) target += (left * item.grow) / factors;
      else if (scaled > 0) {
        target -=
          (Math.abs(left) * item.shrink * (item.base - item.extra)) / scaled;
      }
      size[i] = Math.max(item.least, Math.min(item.most, target));
      off[i] = size[i] - target;
      violation += off[i];
    }
    // 4e: freeze those stopped the way most of them were, or all of them
    for (let i = 0; i < count; i++) {
      if (frozen[i]) continue;
      if (violation === 0 || (violation > 0 ? off[i] > 0 : off[i] < 0)) {
        frozen[i] = true;
      }
    }
  }
  return size;
}

/** The least an item may be along the main axis, its border box: the
 *  minimum of its own, and no less than its padding and borders. */
function leastOf(box: Box, laid: Laid, row: boolean): number {
  const extra = row ? box.horizontalExtra : box.verticalExtra;
  return Number.isNaN(laid.least) ? extra : Math.max(laid.least, extra);
}

/**
 * Put right the lines of a flex box that wraps on which every item that
 * may grow is stopped by its maximum and Yoga made them smaller for it;
 * whether Yoga was asked again. The one line of a box that does not wrap
 * is shared out by 9.7 here where Yoga's answer may not be its
 * (`resolveLine`), which puts right this and more. Each such line is laid out with every item of it that
 * may grow frozen at its maximum, which is where CSS Flexbox leaves them
 * (9.7, step 4): the line has room left over with every one of them as
 * large as it goes. It is also where Yoga leaves them itself, where its
 * rounding is not below 0.
 *
 * It is a float's rounding of nothing. Yoga's first pass takes
 * each item its maximum stops out of the sum of the grow factors, and the
 * second divides the room still left by what is left of the sum: with
 * every item stopped, `(a + b + c) - a - b - c` in float32s. Where that is
 * 0, or a rounding above it, the quotient is vast and each item is held to
 * its maximum, which is right; where it is a rounding below, each is held
 * to its minimum. Three items of `flex-grow: 3.361`, `2.417` and `1.988`,
 * each `max-width: 10px`, in a row 100 wide came out nothing wide, as a
 * third of such lines of random factors do. Sums of whole numbers, and of
 * halves and quarters of them, are exact, so a box whose factors are those
 * is not looked at (`exactSums`).
 *
 * What makes a line one to put right is Yoga's answer. Every item of
 * the line that may grow has a
 * maximum, and the line has room to spare with each of them at it. And
 * one of them came out short of its maximum and no larger than its
 * hypothetical size (9.7, step 2), which Yoga, sharing out room, makes no
 * item: Yoga is asked for the line with nothing growing, where each item
 * is that size. No larger rather than smaller, because an item held to
 * its minimum is often that size: an empty one is nothing wide either
 * way. Any other line is put back as it was, and the two layouts that
 * took are the cost of a box with a factor that is not a whole number and
 * an item short of its maximum; any other box has cost a sum.
 *
 * A few of the lines put right are still not a browser's. Once
 * some of its items are frozen, 9.7 shares out to the rest only the part
 * of the room their factors come to, where that is less than 1 (step 4,
 * b), and Yoga has no such rule: an item of `flex-grow: 0.1` left alone
 * on a line is at its maximum here, as Yoga would have had it, and a
 * tenth of the room in Chrome.
 *
 * A box that wraps has lines like it: the last line of a grid of cards
 * with a `max-width` has room for every card it has. Yoga breaks lines by
 * its items' hypothetical sizes, which the layout with nothing growing
 * gives, and they are broken here as it breaks them (`linesOf`). Freezing
 * a line's items at their maximums moves no break: the line has room for
 * every item on it at that size, so it keeps them all, and the item after
 * it, which did not fit with them smaller, fits no better with them larger.
 * But Yoga holds a size to an item's maximum before its minimum, so where
 * the maximum is the smaller — or smaller than the item's padding and
 * borders — it breaks a line by one size and lays the item out at another:
 * `max-width: 2px; min-width: 10px` is 10 wide, on a line it was put on
 * as 2. A box that wraps with an item like that is left as Yoga had it.
 */
function cappedLines(
  items: readonly { box: Box; node: FlexNode; laid: Laid }[],
  row: boolean,
  /** The flex box's size along the main axis. */
  room: number,
  /** The size Yoga breaks lines at: the flex box's where it wraps and has
   *  one, and else Infinity, for the one line. */
  breaks: number,
  /** The gap between two items. */
  gap: number,
  hold: Hold,
  /** Lay the flex box out, as its nodes now are. */
  ask: () => void,
): boolean {
  // two at the least: what is left of a sum of one, less it, is 0 exactly
  const growing = items.filter(({ box, laid }) => grows(box, laid));
  if (growing.length < 2 || exactSums(growing)) return false;
  // one short of its maximum, as each on such a line is
  const short = growing.some(
    ({ box, laid }) => laid.main < mostOf(box, laid, row) - 0.01,
  );
  if (!short) return false;
  if (breaks === Infinity) {
    // and on the one line, every one of them with a maximum, and room left
    // over as Yoga has it
    let used = gap * (items.length - 1);
    for (const { box, laid } of items) used += laid.main + marginsOf(box, row);
    const capped = growing.every(({ box, laid }) => !Number.isNaN(laid.most));
    if (!capped || !(used < room - SHORT)) return false;
  } else if (
    // and on lines broken where the layout says, with no item that Yoga
    // breaks a line by at another size
    items.some(({ box, laid }) => laid.most < leastOf(box, laid, row))
  ) {
    return false;
  }

  const flexible = items.filter(({ laid }) => Number.isNaN(laid.held));
  for (const { node } of flexible) {
    node.setFlexGrow(0);
    node.setFlexShrink(0);
  }
  ask();
  // each item its hypothetical size, on every line
  const hypothetical = items.map(({ node, laid }) =>
    row ? node.getComputedWidth() : heightOf(node, laid),
  );
  const frozen = new Set<Box>();
  for (const line of linesOf(items, hypothetical, row, breaks, gap)) {
    const growers = line.filter((i) => grows(items[i].box, items[i].laid));
    if (growers.length < 2) continue;
    // the line with each item that may grow at its maximum: Infinity where
    // one has none
    let size = gap * (line.length - 1);
    let smaller = false;
    for (const i of line) {
      const { box, laid } = items[i];
      size += marginsOf(box, row);
      if (!grows(box, laid)) {
        size += hypothetical[i];
        continue;
      }
      const most = mostOf(box, laid, row);
      size += most;
      if (
        laid.main < most - 0.01 &&
        (laid.main < hypothetical[i] || nearly(laid.main, hypothetical[i]))
      ) {
        smaller = true;
      }
    }
    if (!smaller || !(size < room - SHORT)) continue;
    for (const i of growers) frozen.add(items[i].box);
  }
  for (const { box, node, laid } of flexible) {
    if (frozen.has(box)) {
      freezeAt(node, laid, row, mostOf(box, laid, row), hold);
    } else {
      node.setFlexGrow(box.style.flexGrow);
      node.setFlexShrink(box.style.flexShrink);
    }
  }
  ask();
  return true;
}

/** What `align-content` shares out room across among a box's lines with. */
const SHARES_ROOM = new Set([
  'normal',
  'stretch',
  'space-between',
  'space-around',
  'space-evenly',
]);

/** How many lines `flex-line-count` asks a flex box for at the least. */
function leastLines(style: ComputedStyle): number {
  const least = Number(style.passive['flex-line-count'] ?? 1);
  return Number.isFinite(least) ? least : 1;
}

/** The room an item down a balanced column is measured in, `width` of it
 *  its content's: its share of the column, among the least number of lines
 *  it has. */
function shareOfLines(box: Box, width: number, extra: number): number {
  const style = box.parent?.style;
  if (!style?.flexBalance || !Number.isFinite(width)) return width;
  const lines = leastLines(style);
  if (lines < 2) return width;
  const edges = extra + box.marginLeft + box.marginRight;
  const gaps = gapOf(style.columnGap, NaN) * (lines - 1);
  return Math.max(0, (width + edges - gaps) / lines - edges);
}

/** Whether the room a row has past its lines is shared out to them, and a
 *  strut at the start of each moves nothing along it. */
function stretchesLines(
  style: ComputedStyle,
  items: readonly { box: Box }[],
): boolean {
  return (
    crossContent(style) === 'stretch' &&
    (style.justifyContent === 'normal' ||
      style.justifyContent === 'flex-start') &&
    !items.some(({ box }) => hasAutoMargin(box.style))
  );
}

/**
 * How wide a row of `flex-wrap: balance` is at its widest where it has a
 * least number of lines: as narrow as its items come to on that many, and
 * all of them side by side otherwise (`widths`, margins and all).
 */
export function balancedWidest(
  style: ComputedStyle,
  widths: readonly number[],
  gap: number,
): number {
  let widest = 0;
  let i = 0;
  for (const n of balancedLines(widths, Infinity, gap, leastLines(style))) {
    let wide = gap * (n - 1);
    for (const end = i + n; i < end; i += 1) wide += widths[i];
    widest = Math.max(widest, wide);
  }
  return widest;
}

/**
 * The lines of a row of `flex-wrap: balance` (`balancedLines`), where they
 * break otherwise than Yoga's, which breaks them greedily: a node as wide
 * as the row between two lines, which Yoga puts on a line of its own, as
 * tall as the gap between lines, which the row then has none of, so that
 * each line starts where the specification breaks it and is as far from
 * the last as it was. Every item keeps its place in the root's children
 * and its position against the root, which is what the rest of the layout
 * reads (`itemLines`). The items' hypothetical sizes are what Yoga makes of
 * them with none flexing, as `cappedLines` reads them.
 *
 * Where the row has room across that `align-content` shares out among its
 * lines (`SHARES_ROOM`), a node's line would take a share of it, and the
 * lines come out at other heights: stretched ones are given their share
 * here (`stretchesLines`), and ones it spaces are broken greedily, as
 * `wrap` breaks them.
 */
function breakBalanced(
  box: Box,
  root: YogaNode,
  items: readonly YogaItem[],
  /** Whether the box is a row; a column's lines are placed across it by
   *  `crossLines`, which tells them apart by where they start. */
  row: boolean,
  /** The size the lines are broken at: a row's width, a column's height
   *  or its greatest one. */
  room: number,
  /** The gap between two items on a line. */
  gap: number,
  /** The gap between two lines, which a node between them stands for:
   *  none down a column, whose lines `crossLines` spaces. */
  lineGap: number,
  /** Whether `align-content` may share room across out among the lines. */
  shares: boolean,
  ask: () => void,
  /** Down a column with no height of its own, its least height: it is as
   *  tall as its tallest balanced line, at least that, and the nodes as
   *  tall as it, so that Yoga breaks there. */
  floorHeight: number | null = null,
): YogaNode[] {
  if (items.length < 2) return [];
  const factors = items.map(({ node }) => [
    node.getFlexGrow(),
    node.getFlexShrink(),
  ]);
  for (const { node } of items) {
    node.setFlexGrow(0);
    node.setFlexShrink(0);
  }
  ask();
  const along = (node: FlexNode): number =>
    row ? node.getComputedWidth() : node.getComputedHeight();
  const sizes = items.map(
    ({ box: child, node }) => along(node) + marginsOf(child, row),
  );
  items.forEach(({ node }, i) => {
    node.setFlexGrow(factors[i][0]);
    node.setFlexShrink(factors[i][1]);
  });
  const counts = balancedLines(sizes, room, gap, leastLines(box.style));
  const greedy = linesOf(
    items,
    items.map(({ node }) => along(node)),
    row,
    room,
    gap,
  ).map((line) => line.length);
  if (
    counts.length === greedy.length &&
    counts.every((n, i) => n === greedy[i])
  ) {
    return [];
  }
  // a column with no height of its own is as tall as its tallest line,
  // which balancing may have made another: Yoga breaks at that height
  let breaksAt = room;
  if (!row && floorHeight !== null) {
    let tallest = 0;
    let i = 0;
    for (const n of counts) {
      let tall = gap * (n - 1);
      for (const end = i + n; i < end; i += 1) tall += sizes[i];
      tallest = Math.max(tallest, tall);
    }
    breaksAt = Math.min(room, Math.max(floorHeight, tallest));
    root.setHeight(breaksAt);
  }
  // from the last line back, so that each break's index is the items':
  // across a row as wide as it and as tall as the gap between lines, and
  // down a column as tall as it and of no width, a line of its own
  const made: YogaNode[] = [];
  let past = 1;
  for (const size of sizes) past -= Math.min(0, size);
  let at = items.length;
  for (let k = counts.length - 1; k > 0; k -= 1) {
    at -= counts[k];
    const node = flexNode(false) as YogaNode;
    // wide enough that neither an item of a negative margin box nor a strut
    // of no width fits beside it
    node.setWidth(row ? room + past : 0);
    node.setHeight(row ? lineGap : breaksAt + past);
    node.setFlexGrow(0);
    node.setFlexShrink(0);
    node.setAlignSelf(Y.ALIGN_FLEX_START);
    root.insertChild(node, at);
    made.push(node);
  }
  if (row) root.setGap(Y.GUTTER_ROW, 0);
  if (shares) {
    // the lines at the row's start: where they leave it room, the nodes
    // would take shares of it, and come out
    const lines = root.getAlignContent();
    root.setAlignContent(Y.ALIGN_FLEX_START);
    ask();
    root.setAlignContent(lines);
    let reach = 0;
    for (const { box: child, node } of items) {
      reach = Math.max(
        reach,
        node.getComputedTop() + node.getComputedHeight() + child.marginBottom,
      );
    }
    const spare = root.getComputedHeight() - reach;
    if (spare > NEAR && stretchesLines(box.style, items)) {
      // each line given its share by a strut as tall as it comes to, of no
      // width and with the gap after it taken back
      const ends = [...made].reverse();
      const share = spare / counts.length;
      const lines = counts.map((_, k) => {
        const top = k
          ? ends[k - 1].getComputedTop() + ends[k - 1].getComputedHeight()
          : 0;
        return (k < ends.length ? ends[k].getComputedTop() : reach) - top;
      });
      let index = items.length + made.length;
      for (let k = counts.length - 1; k >= 0; k -= 1) {
        index -= counts[k];
        const strut = flexNode(false) as YogaNode;
        strut.setWidth(0);
        strut.setHeight(lines[k] + share);
        strut.setMargin(Y.EDGE_RIGHT, -gap);
        strut.setFlexGrow(0);
        strut.setFlexShrink(0);
        strut.setAlignSelf(Y.ALIGN_FLEX_START);
        root.insertChild(strut, index);
        made.push(strut);
        index -= 1;
      }
      root.setAlignContent(Y.ALIGN_FLEX_START);
      return made;
    }
    if (spare > NEAR) {
      for (const node of made) {
        root.removeChild(node);
        node.free();
      }
      root.setGap(Y.GUTTER_ROW, lineGap);
      return [];
    }
  }
  return made;
}

/**
 * The lines Yoga breaks a flex box's items into, as indices of them. A line
 * takes items while their hypothetical sizes, their margins and the gaps
 * between them come to no more than the size it breaks at, and always
 * takes one — added up in float32s, in the order Yoga adds them, so that an
 * item that fits exactly is on the line it is on in Yoga's.
 */
function linesOf(
  items: readonly { box: Box }[],
  /** Each item's hypothetical size along the main axis. */
  sizes: readonly number[],
  row: boolean,
  breaks: number,
  gap: number,
): number[][] {
  if (breaks === Infinity) return [items.map((_, i) => i)];
  const f = Math.fround;
  const limit = f(breaks);
  const lines: number[][] = [];
  let line: number[] = [];
  let used = 0;
  items.forEach(({ box }, i) => {
    const size = f(sizes[i]);
    const style = box.style;
    const [start, end] = row
      ? [style.marginLeft, style.marginRight]
      : [style.marginTop, style.marginBottom];
    const margin = f(
      (start === AUTO ? 0 : f(row ? box.marginLeft : box.marginTop)) +
        (end === AUTO ? 0 : f(row ? box.marginRight : box.marginBottom)),
    );
    let lead = line.length ? f(gap) : 0;
    if (line.length && f(f(f(used + size) + margin) + lead) > limit) {
      lines.push(line);
      line = [];
      used = 0;
      lead = 0;
    }
    used = f(used + f(f(size + margin) + lead));
    line.push(i);
  });
  lines.push(line);
  return lines;
}

/** Whether Yoga may grow an item: it has a grow factor, and is not frozen
 *  (`freezeAt`). */
function grows(box: Box, laid: Laid): boolean {
  return box.style.flexGrow > 0 && Number.isNaN(laid.held);
}

/** The most an item may be along the main axis, its border box: the
 *  maximum of its own, where it has one, and no less than its least size;
 *  Infinity where it has none. */
function mostOf(box: Box, laid: Laid, row: boolean): number {
  if (Number.isNaN(laid.most)) return Infinity;
  return Math.max(laid.most, leastOf(box, laid, row));
}

/** An item's margins along the main axis, where they are not `auto`: an
 *  `auto` margin is none to the size of its line (CSS Flexbox 8.1). */
function marginsOf(box: Box, row: boolean): number {
  const style = box.style;
  if (row) {
    return (
      (style.marginLeft === AUTO ? 0 : box.marginLeft) +
      (style.marginRight === AUTO ? 0 : box.marginRight)
    );
  }
  return (
    (style.marginTop === AUTO ? 0 : box.marginTop) +
    (style.marginBottom === AUTO ? 0 : box.marginBottom)
  );
}

/**
 * Whether Yoga's sums of these items' grow factors are exact: in float32s,
 * as it adds them, a sum of whole numbers is, and so is one of halves and
 * quarters of them, and what is left of it less each of its terms is then
 * 0 exactly (`cappedLines`).
 */
function exactSums(items: readonly { box: Box }[]): boolean {
  let sum = 0;
  for (const { box } of items) {
    const factor = box.style.flexGrow * EXACT;
    if (!Number.isInteger(factor)) return false;
    sum += factor;
  }
  // every sum along the way a whole number of the parts under a float32's
  // 24 bits of significand
  return sum < 2 ** 24;
}

/** The parts of one a grow factor may be a whole number of and have its
 *  sums exact (`exactSums`). */
const EXACT = 1024;

/** An item's min-content width, its border box's, taken the once: its
 *  content's, whatever width it has of its own (`keywordWidth`'s too). */
function minContentOf(
  box: Box,
  ctx: LayoutContext,
  laid: Laid,
  /** Asked only whether it is wider than this: an answer no wider is an
   *  upper bound, and kept by nothing (`boundingWords`). */
  bound?: number,
): number {
  // what a height its row gives it makes of what it holds is that height's
  // alone (`heightGiven`), and kept by it
  const given = narrowestAtHeight(box, ctx);
  if (given !== null) {
    laid.width = NaN;
    return given;
  }
  if (box.intrinsicMinContent < 0 && bound !== undefined && ctx.fonts) {
    const fonts = ctx.fonts;
    const most = boundingWords(() =>
      exactMinContent(box, fonts, ctx.stopping, true),
    );
    // past the item, the line that held its words may be what is wider,
    // and not a word: no answer, and the box is asked as any is
    if (most !== null && most <= bound + 0.01) return most;
  }
  if (box.intrinsicMinContent < 0) {
    const exact = ctx.fonts
      ? exactMinContent(box, ctx.fonts, ctx.stopping, true)
      : null;
    box.intrinsicMinContent =
      exact ?? measureIntrinsicWidth(box, ctx, MIN_CONTENT_PROBE, true);
    // a probe lays the box out where the kept layout was
    if (exact === null) laid.width = NaN;
  }
  return box.intrinsicMinContent;
}

/** An item's content at its narrowest as its flex box lays it out: measured
 *  with the percentages in its padding of nothing, which are of the flex box
 *  now (CSS Flexbox 4.5). Left out, an item `padding: 0 5%` was held to its
 *  content's width, and that much narrower than it comes. */
function leastAcross(
  box: Box,
  ctx: LayoutContext,
  laid: Laid,
  containingWidth: number,
  bound?: number,
): number {
  let least = minContentOf(box, ctx, laid, bound);
  resolveEdges(box, containingWidth);
  const padding = percentPadding(box);
  // a bound that its padding takes past the item is no answer: what is
  // kept is exact, and anything else is asked again with none
  if (
    bound !== undefined &&
    box.intrinsicMinContent < 0 &&
    least + padding > bound + 0.01
  ) {
    least = minContentOf(box, ctx, laid);
  }
  return least + padding;
}

/** How far down a laid-out box's content reaches inside its content box:
 *  its lines and its children, floats included, with their margins. */
function contentBottom(box: Box): number {
  const top = box.contentY;
  let bottom = 0;
  for (const line of box.lines ?? []) {
    bottom = Math.max(bottom, line.y + line.height - top);
  }
  for (const child of box.children) {
    if (child.outOfFlow || child.kind === 'text' || child.kind === 'break') {
      continue;
    }
    if (child.kind === 'inline') continue;
    bottom = Math.max(
      bottom,
      child.y + child.height + child.marginBottom - top,
    );
  }
  return bottom;
}

/**
 * A row's items aligned by their baselines (CSS Flexbox 8.3, 9.4 step 8),
 * which Yoga cannot see: an item is a leaf there, and a leaf's baseline is
 * its bottom edge, so it lined them up by their bottoms. With the items laid
 * out, each line's, and for each the top margin that sets it at the line's
 * start with its first baseline where the lowest-reaching one's is — or
 * null where no line has two to align.
 *
 * A line of a row whose lines wrap in reverse starts at its bottom (8.3),
 * and the items are set together there: for each the bottom margin that
 * puts its first baseline where the one reaching furthest below its own to
 * its bottom margin edge has it, which is on the line's bottom.
 */
function baselineLines<T extends { box: Box; node: FlexNode }>(
  style: ComputedStyle,
  items: readonly T[],
  /** The text engine, where the box is vertical: its items are lined up
   *  by their lines' central baselines, not the alphabetic ones its frame
   *  lays them out on (`dominantBaselineOf`). */
  fonts: FontsLike | null = null,
): (T[] & { margins: number[] })[] | null {
  const reverse = style.flexWrap === 'wrap-reverse';
  const central = fonts !== null && centralBaseline(style);
  const out: (T[] & { margins: number[] })[] = [];
  let several = false;
  for (const all of itemLines(style, items, true)) {
    const line = all.filter(
      ({ box }) => baselineGroup(style, box.style) === 'first',
    );
    if (!line.length) continue;
    if (line.length > 1) several = true;
    // how far each reaches from its baseline to its margin edge at the
    // line's start: up to its top, or down to its bottom
    let reach = -Infinity;
    const lengths = line.map(({ box }) => {
      // a last baseline in the first group, as an item whose lines stack
      // the other way has it (`baselineGroup`)
      const at = alignedBaseline(style, box, fonts, central);
      const length = reverse
        ? box.height + box.marginBottom - at
        : box.marginTop + at;
      reach = Math.max(reach, length);
      return length;
    });
    const margins = line.map(
      ({ box }, i) =>
        (reverse ? box.marginBottom : box.marginTop) + reach - lengths[i],
    );
    out.push(Object.assign(line, { margins }));
  }
  // one alone on its line is at its start already
  return several ? out : null;
}

/**
 * A column's items aligned by their baselines (CSS Box Alignment 3, 9.3),
 * which Yoga cannot see, as it cannot see a row's. Each item's alignment
 * baseline is its first or its last line's dominant one
 * (`dominantBaselineOf`) where its lines run down the column, a box in a
 * writing mode orthogonal to the flex box's, in a frame of its own. One
 * whose lines run along it has none, and is taken as in the writing mode
 * the text assumes of it (9.1): `horizontal-tb` for a vertical one, and for
 * a horizontal one `vertical-lr`, or `vertical-rl` where the flex box reads
 * right to left, as Chromium takes it, with its baseline made up at its line-under edge, or in its middle
 * where the flex box's dominant baseline is the central one. From the flex
 * box's side, an item whose lines stack the other way across the column has
 * its first baseline in the last baseline group and its last in the first,
 * as a `vertical-rl` item's first line pairs with a `vertical-lr` one's
 * last. The first group is set together at the cross start and the last at
 * the cross end. Null where every item is aligned by a first baseline made
 * up at its left edge, which `baselineEdge` and `crossLines` see to.
 */
function columnBaselines<T extends { box: Box; node: FlexNode }>(
  style: ComputedStyle,
  items: readonly T[],
  fonts: FontsLike | null,
): Map<Box, ColumnBaseline> | null {
  const rtl = style.direction === 'rtl';
  // the side its lines start at, the other one where they wrap in reverse
  const fromRight = rtl !== (style.flexWrap === 'wrap-reverse');
  // a vertical flex box lines its items up by their central baselines,
  // where its text is not set sideways (`centralBaseline`)
  const vertical = style.writingMode !== 'horizontal-tb';
  const central = centralBaseline(style);
  const found = new Map<Box, ColumnBaseline>();
  let plain = true;
  for (const item of items) {
    const child = item.box;
    const kind = baselineKind(style, child.style);
    if (!kind) continue;
    if (child.style.marginLeft === AUTO || child.style.marginRight === AUTO) {
      continue;
    }
    const frame = framed.any ? FRAMES.get(child) : undefined;
    let at: number;
    // whether its lines stack from the column's left to its right
    let forward: boolean;
    if (frame) {
      const last = kind === 'last';
      const y = fonts
        ? dominantBaselineOf(frame, fonts, last)
        : itemBaselineOf(frame, last);
      const turn = frameTurn(frame);
      at = pageRectOf(frame, { x: frame.x, y, width: 0, height: 0 }, turn).x;
      forward = turnsUp(turn) || reflects(turn);
    } else {
      // in a vertical flex box, down the page
      forward = vertical || !rtl;
      at = child.x + (vertical ? child.width / (central ? 2 : 1) : 0);
    }
    const against = rtl === forward;
    if (frame || vertical || against || kind === 'last') plain = false;
    // which group it is in, from the flex box's side
    const toEnd = (kind === 'last') !== against;
    const edge =
      toEnd === fromRight
        ? child.x - child.marginLeft
        : child.x + child.width + child.marginRight;
    found.set(child, { toEnd, offset: Math.abs(at - edge) });
  }
  return plain ? null : found;
}

/** An item of a column in one of its baseline groups (`columnBaselines`). */
interface ColumnBaseline {
  /** Whether it is in the last group, set at its line's cross end, and not
   *  the first, set at its cross start. */
  toEnd: boolean;
  /** How far its baseline is from its margin edge there. */
  offset: number;
}

/** Set the items of a column's one line by their baselines
 *  (`columnBaselines`): each group at its end of the line, by the margin
 *  there. */
function alignColumn(
  style: ComputedStyle,
  items: readonly { box: Box; node: FlexNode }[],
  baselines: ReadonlyMap<Box, ColumnBaseline>,
): void {
  const furthest = [-Infinity, -Infinity];
  for (const { toEnd, offset } of baselines.values()) {
    furthest[+toEnd] = Math.max(furthest[+toEnd], offset);
  }
  for (const { box, node } of items) {
    const at = baselines.get(box);
    if (!at) continue;
    const left = at.toEnd === (style.direction === 'rtl');
    node.setMargin(
      left ? Y.EDGE_LEFT : Y.EDGE_RIGHT,
      (left ? box.marginLeft : box.marginRight) +
        furthest[+at.toEnd] -
        at.offset,
    );
    node.setAlignSelf(at.toEnd ? Y.ALIGN_FLEX_END : Y.ALIGN_FLEX_START);
  }
}

/**
 * A row's items aligned by their last baselines (CSS Box Alignment 3, 9.3),
 * which Yoga sets at their lines' ends: for each line with two or more,
 * the margin at that end that puts each item's last baseline where the one
 * reaching furthest from its own to its margin edge there has it — its
 * bottom margin, or where the lines wrap in reverse and end at the top,
 * its top one. Null where no line has two to align.
 */
function lastBaselineLines<T extends { box: Box; node: FlexNode }>(
  style: ComputedStyle,
  items: readonly T[],
  fonts: FontsLike | null = null,
): (T[] & { margins: number[] })[] | null {
  const reverse = style.flexWrap === 'wrap-reverse';
  const central = fonts !== null && centralBaseline(style);
  const out: (T[] & { margins: number[] })[] = [];
  let several = false;
  for (const all of itemLines(style, items, true)) {
    const line = all.filter(
      ({ box }) => baselineGroup(style, box.style) === 'last',
    );
    if (!line.length) continue;
    if (line.length > 1) several = true;
    let reach = -Infinity;
    const lengths = line.map(({ box }) => {
      // a first baseline in the last group (`baselineGroup`)
      const at = alignedBaseline(style, box, fonts, central);
      const length = reverse
        ? box.marginTop + at
        : box.height + box.marginBottom - at;
      reach = Math.max(reach, length);
      return length;
    });
    const margins = line.map(
      ({ box }, i) =>
        (reverse ? box.marginTop : box.marginBottom) + reach - lengths[i],
    );
    out.push(Object.assign(line, { margins }));
  }
  return several ? out : null;
}

/**
 * The items of each line of a flex box, as Yoga laid them out: along a line
 * they go the way the main axis does, each margin box after the last one's
 * end, and the next line starts before it (9.3) — at the line's start,
 * where an item with a margin before it was further along than one alone on
 * the line before.
 */
function itemLines<T extends { node: FlexNode }>(
  style: ComputedStyle,
  items: readonly T[],
  row: boolean,
): T[][] {
  if (style.flexWrap === 'nowrap') return [[...items]];
  const back = row
    ? (style.flexDirection === 'row-reverse') !== (style.direction === 'rtl')
    : style.flexDirection === 'column-reverse';
  const lines: T[][] = [];
  let line: T[] = [];
  let last = NaN;
  for (const item of items) {
    const { node } = item;
    const at = row ? node.getComputedLeft() : node.getComputedTop();
    const size = row ? node.getComputedWidth() : node.getComputedHeight();
    const start = at - node.getComputedMargin(row ? Y.EDGE_LEFT : Y.EDGE_TOP);
    const end =
      at + size + node.getComputedMargin(row ? Y.EDGE_RIGHT : Y.EDGE_BOTTOM);
    if (line.length && (back ? end > last + 0.01 : start < last - 0.01)) {
      lines.push(line);
      line = [];
    }
    last = back ? start : end;
    line.push(item);
  }
  lines.push(line);
  return lines;
}

/**
 * Where, from its top, an item of a row aligned by a baseline has the one
 * it is aligned by (`baselineKind`). An item whose lines stack the other
 * way from the frame's (`stacksAgainst`) has them put back across its own
 * content box after the row is laid out (`reflectFrame`), so the baseline
 * it ends at is the mirror of the one its lines have now.
 */
function alignedBaseline(
  style: ComputedStyle,
  box: Box,
  fonts: FontsLike | null,
  central: boolean,
): number {
  const last = baselineKind(style, box.style) === 'last';
  // An item's lines are put back across it where they run left to right,
  // each whole, and a flex box's items across it where it does, each whole:
  // where the baseline ends up is read as far from the item's bottom as it
  // is from its top now (`mirroredBaselineIn`) where one of the two is
  const against = fonts !== null && stacksAgainst(style, box.style);
  const mirrored = fonts !== null && leftToRight(style) !== against;
  const found = last
    ? mirrored
      ? mirroredLastBaselineIn(box, fonts)
      : lastAlignedBaselineIn(box, fonts)
    : box.kind === 'replaced'
      ? null
      : mirrored
        ? mirroredBaselineIn(box, fonts)
        : firstAlignedBaselineIn(box, fonts);
  if (found === null) {
    const made = last
      ? central
        ? box.height / 2
        : box.height
      : itemBaseline(box, fonts, central);
    // one made up at an edge of the item, which a box that runs left to
    // right moves the item across once aligned, whole (`reflectFrame`):
    // it is where the other edge has it then (WPT's
    // baseline-synthesis-vert-lr-line-under)
    return fonts !== null && leftToRight(style) ? box.height - made : made;
  }
  return against ? box.height - (found - box.y) : found - box.y;
}

/**
 * Which baseline group of a row an item aligned by a baseline is in (CSS
 * Box Alignment 3, 9.1): its own, but where its lines stack the other way
 * across the row from the flex box's — a `vertical-lr` item in a
 * `vertical-rl` box, or the other way round — its first baseline is in the
 * last group and its last in the first, as Chrome, Firefox and Safari pair
 * them. Null where it is aligned by no baseline. A horizontal box has no
 * item whose lines stack the other way: one that is vertical is
 * orthogonal, whose lines run across the row (`columnBaselines`).
 */
function baselineGroup(
  container: ComputedStyle,
  item: ComputedStyle,
): 'first' | 'last' | null {
  const kind = baselineKind(container, item);
  if (!kind) return null;
  if (!stacksAgainst(container, item)) return kind;
  return kind === 'first' ? 'last' : 'first';
}

/** Whether a vertical box runs left to right, and is put back across its
 *  frame once laid out (`reflectFrame`). */
function leftToRight(style: ComputedStyle): boolean {
  return (
    style.writingMode === 'vertical-lr' || style.writingMode === 'sideways-lr'
  );
}

/** Whether an item takes part in aligning its line by baselines (CSS
 *  Flexbox 8.3, 9.4 step 8): aligned by its baseline, with no `auto`
 *  margin across the line, which takes it over its alignment. */
function byBaseline(
  container: ComputedStyle,
  item: ComputedStyle,
  /** Whether the line is a row's, across which its margins are its top
   *  and bottom ones; a column's are its left and right ones. */
  row = true,
): boolean {
  const aligned =
    item.alignSelf === AUTO ? container.alignItems : item.alignSelf;
  return (
    aligned === 'baseline' &&
    (row ? item.marginTop : item.marginLeft) !== AUTO &&
    (row ? item.marginBottom : item.marginRight) !== AUTO
  );
}

/**
 * Where the items a column that does not wrap aligns by baselines have
 * their left edges, from its content box's: NaN where it has none.
 *
 * A horizontal item has no baseline across a column, and one is made from
 * its border box — the line-under edge of the vertical writing mode it is
 * taken to have, its left, whichever way its text runs (CSS Box Alignment
 * 3, 9.1). So the items share their left edges, and are set together at
 * the line's cross start, the column's left or, where it runs right to
 * left, its right (9.3; CSS Flexbox 8.3), as Chrome sets them: as far from
 * there as the most any of them reaches past its edge on that side. Yoga
 * never aligns a column by baselines, and sets each at its line's start
 * with its margin there, so that is the furthest any of them is from the
 * start: the rightmost left edge, or from the right the leftmost.
 */
function baselineEdge(
  container: ComputedStyle,
  items: readonly { box: Box; node: FlexNode }[],
): number {
  const rtl = container.direction === 'rtl';
  let edge = NaN;
  for (const { box, node } of items) {
    if (!byBaseline(container, box.style, false)) continue;
    const left = node.getComputedLeft();
    if (!(rtl ? left >= edge : left <= edge)) edge = left;
  }
  return edge;
}

/**
 * Whether Yoga made a line of a row that wraps the row's height, where its
 * items make it another (CSS Flexbox 9.4, steps 7 and 8; `layoutFlex`).
 * Where `align-content` stretches the lines, that is an item stretched
 * across one that is shorter than its content at the width it was given:
 * its line is as tall as that, past the box. Where it centres them or ends
 * them, it is the one line of the row not as tall as the row, which moves
 * it from the row's start — and so where it spaces them out around or
 * evenly, which centres one line (CSS Box Alignment 3, 5.1). Lines it
 * starts at the row's start are there in Yoga's layout as well, and so is
 * the one line `space-between` starts there.
 */
function heldLine(
  container: Box,
  ctx: LayoutContext,
  items: readonly { box: Box; node: FlexNode; laid: Laid }[],
  /** The row's content height. */
  height: number,
  /** The row's content width, the items' containing block's. */
  width: number,
  /** The gap between two items along the row. */
  gap: number,
): boolean {
  const style = container.style;
  const lines = crossContent(style);
  if (
    lines !== 'stretch' &&
    lines !== 'center' &&
    lines !== 'flex-end' &&
    lines !== 'space-around' &&
    lines !== 'space-evenly'
  ) {
    return false;
  }
  const stretched = items.filter(({ box }) => stretches(box, style));
  if (stretched.length === 0) return false;
  if (lines === 'stretch') {
    return stretched.some(
      ({ box, node, laid }) =>
        naturalAcross(box, ctx, laid, width) > heightOf(node, laid) + 0.01,
    );
  }
  // one line, which the items come to no more than the row's width along:
  // Yoga made a line each of them only where they come to more
  let along = gap * (items.length - 1);
  for (const { box, laid } of items) along += laid.main + marginsOf(box, true);
  if (along > width + 0.01) return false;
  // as tall as its tallest item, as Yoga has them: it lays them out at
  // their content's height where `align-content` does not stretch lines
  let line = 0;
  for (const { box, node, laid } of items) {
    line = Math.max(line, heightOf(node, laid) + marginsOf(box, false));
  }
  return Math.abs(line - height) > 0.01;
}

/**
 * A row item's border-box height as its content makes it at the width the
 * flex layout gave it, within its limits: the layout `placeItems` gives it
 * there, made now where it has none (`layoutItemAt`), and a replaced one's
 * through its ratio or its natural height.
 */
function naturalAcross(
  box: Box,
  ctx: LayoutContext,
  laid: Laid,
  /** The flex box's content width, the item's containing block's. */
  containing: number,
): number {
  const width = meant(laid.main, laid.set, laid.stretch, laid.width, laid.held);
  if (box.kind === 'replaced') {
    const own = ownIntrinsic(box);
    const natural =
      heightThroughRatio(box, width) ??
      (own && !(own.missing & 2) ? own.height + box.verticalExtra : null);
    return natural === null ? 0 : clampHeight(box, natural);
  }
  if (box.kind === 'text' || box.kind === 'break') return 0;
  const kept = naturalHeight(box, ctx, width, containing, laid);
  if (!Number.isNaN(kept)) return kept;
  layoutNaturally(box, ctx, width, containing, laid);
  return box.height;
}

/**
 * The alignment an item with an `auto` margin across a row that wraps comes
 * to in its line (CSS Flexbox 8.1, 9.6 step 13), as Yoga is told it
 * (`layoutFlex`): at the end where the margin at the line's cross start is
 * `auto`, at the start where the one at its end is, and centred where both
 * are; null where neither is. Its line's cross start is the box's bottom
 * where its lines wrap in reverse.
 *
 * The line is as tall as its tallest item, margins and all, so the item
 * comes to no more than it, and the margins take a share of no less than
 * nothing: the alignment puts it where they would.
 */
function autoAcross(
  item: ComputedStyle,
  reverse: boolean,
): 'flex-start' | 'flex-end' | 'center' | null {
  const top = item.marginTop === AUTO;
  const bottom = item.marginBottom === AUTO;
  if (top && bottom) return 'center';
  if (!top && !bottom) return null;
  return top !== reverse ? 'flex-end' : 'flex-start';
}

/**
 * What the `auto` margins of a flex box's items came to, for `usedMargins`:
 * Yoga shares the room out to them and reports none of it. Along a line
 * each takes a like share of what its items leave free (CSS Flexbox 9.5),
 * and across one each takes what the item leaves of its line, halved where
 * there are two (9.6, step 13). Where there is none they are none, as
 * Chrome reads them, though that step has one take up what the item runs
 * past its line by.
 */
function noteAutoMargins(
  style: ComputedStyle,
  items: readonly { box: Box; node: FlexNode; laid: Laid }[],
  row: boolean,
  /** The flex box's content box. */
  width: number,
  height: number,
  columnGap: number,
  rowGap: number,
  crossed?: ReadonlyMap<Box, Across>,
): void {
  if (!items.some(({ box }) => hasAutoMargin(box.style))) return;
  const lines = itemLines(style, items, row);
  // the one line of a box that does not wrap is as large as the box
  const sizes =
    row && style.flexWrap !== 'nowrap'
      ? rowLineSizes(style, lines as YogaItem[][], height, rowGap)
      : null;
  const gap = row ? columnGap : rowGap;
  lines.forEach((line, k) => {
    let free = (row ? width : height) - gap * (line.length - 1);
    let shares = 0;
    for (const { box } of line) {
      const own = box.style;
      free -= (row ? box.width : box.height) + marginsOf(box, row);
      if ((row ? own.marginLeft : own.marginTop) === AUTO) shares += 1;
      if ((row ? own.marginRight : own.marginBottom) === AUTO) shares += 1;
    }
    const along = free > 0 && shares > 0 ? free / shares : 0;
    const size = sizes ? sizes[k] : row ? height : width;
    for (const { box } of line) {
      const own = box.style;
      if (!hasAutoMargin(own)) continue;
      const left =
        crossed?.get(box)?.free ??
        size - (row ? box.height : box.width) - marginsOf(box, !row);
      const lead = (row ? own.marginTop : own.marginLeft) === AUTO;
      const trail = (row ? own.marginBottom : own.marginRight) === AUTO;
      const across = Math.max(0, left) / (lead && trail ? 2 : 1);
      FLEX_ROOM.set(
        box,
        row ? [across, along, across, along] : [along, across, along, across],
      );
    }
  });
}

/**
 * The lines of a flex box, for the rules in its gaps (`FLEX_LINES`): how
 * large each is across, its share of what `align-content: stretch` hands
 * out in it, and where it starts, from the box's start or as the lines are
 * spaced in it.
 */
function noteRuledLines(
  box: Box,
  items: readonly YogaItem[],
  row: boolean,
  /** The flex box's content size across its lines. */
  cross: number,
  gap: number,
): void {
  const style = box.style;
  if (!items.length) {
    FLEX_LINES.delete(box);
    return;
  }
  const lines = itemLines(style, items, row);
  const outer = (b: Box) =>
    row
      ? b.height + b.marginTop + b.marginBottom
      : b.width + b.marginLeft + b.marginRight;
  let sizes: number[];
  if (style.flexWrap === 'nowrap') sizes = [cross];
  else if (row) sizes = rowLineSizes(style, lines, cross, gap);
  else {
    sizes = lines.map((line) => Math.max(...line.map((i) => outer(i.box))));
    const free =
      cross - sizes.reduce((a, b) => a + b, gap * (sizes.length - 1));
    if (free > 0 && crossContent(style) === 'stretch') {
      sizes = sizes.map((size) => size + free / sizes.length);
    }
  }
  const count = lines.length;
  let free = cross;
  for (const size of sizes) free -= size;
  free -= gap * (count - 1);
  // from the lines' own start, which `wrap-reverse` has at the other side
  let at = 0;
  let between = gap;
  if (style.flexWrap !== 'nowrap') {
    const lay = crossContent(style);
    if (lay === 'flex-end') at = free;
    else if (lay === 'center') at = free / 2;
    else if (free > 0 && lay === 'space-between' && count > 1) {
      between += free / (count - 1);
    } else if (free > 0 && lay === 'space-around') {
      at = free / count / 2;
      between += free / count;
    } else if (free > 0 && lay === 'space-evenly') {
      at = free / (count + 1);
      between += free / (count + 1);
    }
  }
  const reversed =
    (style.flexWrap === 'wrap-reverse') !== (!row && style.direction === 'rtl');
  const origin = row ? box.contentY : box.contentX;
  FLEX_LINES.set(
    box,
    lines.map((line, k) => {
      const size = sizes[k];
      const start = origin + (reversed ? cross - at - size : at);
      at += size + between;
      return {
        items: line.map((i) => i.box),
        leads: line.map(({ box: b }) =>
          row ? b.y - b.marginTop - start : b.x - b.marginLeft - start,
        ),
        size,
      };
    }),
  );
}

/**
 * How far along its line each item of a row that wraps goes for the
 * `justify-content` Yoga did not apply: Yoga 3.2.1 justifies no line of a
 * box where any line has an item with an `auto` margin along it, where
 * CSS Flexbox 9.5 justifies each line that has none. Null where nothing
 * moves; a row that runs right to left or in reverse is left as it was.
 */
function justifyYogaLines(
  style: ComputedStyle,
  items: readonly { box: Box; node: FlexNode }[],
  width: number,
): Map<Box, number> | null {
  if (
    style.flexWrap !== 'wrap' ||
    style.flexDirection !== 'row' ||
    style.direction === 'rtl' ||
    items.length < 2
  ) {
    return null;
  }
  const justify = mainJustify(style);
  if (
    justify !== 'flex-end' &&
    justify !== 'center' &&
    justify !== 'space-between' &&
    justify !== 'space-around' &&
    justify !== 'space-evenly'
  ) {
    return null;
  }
  const autoAlong = (box: Box) =>
    box.style.marginLeft === AUTO || box.style.marginRight === AUTO;
  if (!items.some(({ box }) => autoAlong(box))) return null;
  let out: Map<Box, number> | null = null;
  for (const line of itemLines(style, items, true)) {
    if (line.some(({ box }) => autoAlong(box))) continue;
    const first = line[0].node;
    const start =
      first.getComputedLeft() - first.getComputedMargin(Y.EDGE_LEFT);
    // justified already, where Yoga did
    if (Math.abs(start) > 0.01) continue;
    const last = line[line.length - 1].node;
    const end =
      last.getComputedLeft() +
      last.getComputedWidth() +
      last.getComputedMargin(Y.EDGE_RIGHT);
    const free = width - end;
    if (!(free > 0.01)) continue;
    const n = line.length;
    line.forEach(({ box }, i) => {
      const shift =
        justify === 'flex-end'
          ? free
          : justify === 'center'
            ? free / 2
            : justify === 'space-between'
              ? n > 1
                ? (free / (n - 1)) * i
                : 0
              : justify === 'space-around'
                ? (free / n) * (i + 0.5)
                : (free / (n + 1)) * (i + 1);
      (out ??= new Map()).set(box, shift);
    });
  }
  return out;
}

/** Whether any of an item's margins is `auto`. */
function hasAutoMargin(style: ComputedStyle): boolean {
  return (
    style.marginTop === AUTO ||
    style.marginRight === AUTO ||
    style.marginBottom === AUTO ||
    style.marginLeft === AUTO
  );
}

/**
 * How tall each line of a row that wraps came to, which Yoga does not say
 * (CSS Flexbox 9.4, steps 8 and 9): as tall as what is on it reaches, and
 * `align-content: stretch` shares what the box has past its lines out to
 * each alike. An item stretched across a line is as tall as the line is,
 * share and all, so the line it is on has had its share, and what is left
 * after all the lines is the others' to share. One a maximum holds short of
 * its line says no such thing, and counts for its content's height.
 */
/**
 * Holds each item of a row whose `min-height` or `max-height` is `stretch`
 * to what its margins leave of the line it is on, where that is other than
 * Yoga was told: the box's height where it has one and does not wrap was
 * told already (`applyItem`), and a line of a box that wraps, or the one
 * line of a box with no height, is sized only once its items are laid
 * out. True where one was held anew, and the row is to be laid out again.
 */
function stretchLimitsOnLines(
  style: ComputedStyle,
  items: readonly { box: Box; node: FlexNode; laid: Laid }[],
  /** The flex box's own content height, null where it has none. */
  height: number | null,
  rowGap: number,
  root: FlexNode,
): boolean {
  if (
    !items.some(
      ({ box }) =>
        box.style.minHeightKeyword === 'stretch' ||
        box.style.maxHeightKeyword === 'stretch',
    )
  ) {
    return false;
  }
  const lines = itemLines(style, items, true);
  const content = height ?? root.getComputedHeight();
  const sizes =
    style.flexWrap !== 'nowrap'
      ? rowLineSizes(style, lines as YogaItem[][], content, rowGap)
      : null;
  let moved = false;
  lines.forEach((line, k) => {
    const size = sizes ? sizes[k] : content;
    for (const { box, node } of line) {
      const own = box.style;
      const least = own.minHeightKeyword === 'stretch';
      const most = own.maxHeightKeyword === 'stretch';
      if (!least && !most) continue;
      // and the item laid out in it takes its `stretch` of it
      // (`stretchHeight`)
      LINE_HEIGHT.set(box, size);
      const stretched = Math.max(
        box.verticalExtra,
        size - box.marginTop - box.marginBottom,
      );
      const tall = node.getComputedHeight();
      if (least && tall < stretched - 0.01) {
        node.setMinHeight(stretched);
        moved = true;
      }
      if (most && Math.abs(tall - stretched) > 0.01) {
        node.setMaxHeight(stretched);
        moved = true;
      }
    }
  });
  return moved;
}

/**
 * A column's counterpart of `stretchLimitsOnLines`, for a box that wraps:
 * each line is as wide as its widest item, and as much of the box's width
 * as `align-content: stretch` shares out to it, and an item's `min-width`
 * or `max-width` of `stretch` is what its margins leave of that (CSS
 * Sizing 4, 6.1; WPT's css-sizing/stretch/stretch-min-inline-size-001,
 * where it read the box's width, 45, beside an item 60 wide). True where
 * an item moved.
 */
function stretchWidthsOnLines(
  style: ComputedStyle,
  items: readonly { box: Box; node: FlexNode }[],
  /** The flex box's content width. */
  width: number,
  gap: number,
): boolean {
  if (
    !items.some(
      ({ box }) =>
        box.style.minWidthKeyword === 'stretch' ||
        box.style.maxWidthKeyword === 'stretch',
    )
  ) {
    return false;
  }
  const lines = itemLines(style, items, false);
  const sizes = lines.map((line) => {
    let size = 0;
    for (const { node } of line) {
      size = Math.max(
        size,
        node.getComputedWidth() +
          node.getComputedMargin(Y.EDGE_LEFT) +
          node.getComputedMargin(Y.EDGE_RIGHT),
      );
    }
    return size;
  });
  const free =
    width - sizes.reduce((a, b) => a + b, 0) - gap * (lines.length - 1);
  const share =
    Number.isFinite(free) && free > 0 && crossContent(style) === 'stretch'
      ? free / lines.length
      : 0;
  let moved = false;
  lines.forEach((line, k) => {
    const size = sizes[k] + share;
    for (const { box, node } of line) {
      const own = box.style;
      const least = own.minWidthKeyword === 'stretch';
      const most = own.maxWidthKeyword === 'stretch';
      if (!least && !most) continue;
      // and the item laid out in it takes its `stretch` of it
      // (`keywordWidth`)
      LINE_WIDTH.set(box, size);
      const stretched = Math.max(
        box.horizontalExtra,
        size - box.marginLeft - box.marginRight,
      );
      // the box's width held it while its line was sized, as its widest
      // items' did, and the line's holds it now, either way
      if (least) node.setMinWidth(stretched);
      if (most) node.setMaxWidth(stretched);
      if (Math.abs(node.getComputedWidth() - stretched) > 0.01) moved = true;
    }
  });
  return moved;
}

function rowLineSizes(
  style: ComputedStyle,
  lines: readonly (readonly YogaItem[])[],
  /** The flex box's content height. */
  height: number,
  gap: number,
): number[] {
  let free = height - gap * (lines.length - 1);
  let open = 0;
  const full: boolean[] = [];
  const sizes = lines.map((line) => {
    let size = 0;
    let stretched = false;
    for (const { box, node, laid } of line) {
      const own = box.style;
      const above =
        own.marginTop === AUTO ? 0 : node.getComputedMargin(Y.EDGE_TOP);
      const below =
        own.marginBottom === AUTO ? 0 : node.getComputedMargin(Y.EDGE_BOTTOM);
      let tall = heightOf(node, laid);
      if (stretches(box, style)) {
        if (Number.isNaN(pointsOf(node.getMaxHeight()))) stretched = true;
        else if (Number.isNaN(laid.tall) && laid.height < tall) {
          tall = laid.height;
        }
      }
      size = Math.max(size, tall + above + below);
    }
    free -= size;
    if (!stretched) open += 1;
    full.push(stretched);
    return size;
  });
  if (crossContent(style) !== 'stretch' || !(free > 0) || open === 0) {
    return sizes;
  }
  return sizes.map((size, k) => (full[k] ? size : size + free / open));
}

/**
 * How far an item is from where it belongs across its line, where Yoga
 * (3.2.1) aligned the lines in the pass it takes for a box that wraps: it
 * sets an item aligned to its line's start there as though it had no
 * margin at that side, and one centred as though it had none at either —
 * `items-start` in a wrapping row put every card's top margin under it. By
 * the margin at the start of the line's cross axis, and by half what it
 * exceeds the one at the end by, as Yoga holds them: for an item set at
 * its line's start (`started`), its baseline's.
 *
 * A row whose lines wrap in reverse Yoga lays out as though they wrapped
 * forward, and then turns each item over across the box, its margins with
 * it: each is where the other margin would have put it. One at its line's
 * start, the bottom, stands on nothing; one at its end, the top, or
 * stretched, is its bottom margin down from its line's top where it is its
 * top one; and one centred, half the difference. A column's, whose cross
 * axis runs right to left, or that wraps in reverse, is left as Yoga has
 * it, and so is an item an `auto` margin aligns across a column.
 */
function lineMarginFix(
  container: ComputedStyle,
  item: Box,
  node: FlexNode,
  row: boolean,
  /** Whether the flex box has a definite height. */
  own: boolean,
  started = false,
): number {
  const reverse = container.flexWrap === 'wrap-reverse';
  if (!row && (reverse || container.direction === 'rtl')) return 0;
  const style = item.style;
  // a margin that is `auto` takes the item over its alignment, which Yoga
  // is told it comes to in a row that wraps (`autoAcross`)
  const lead = row ? style.marginTop : style.marginLeft;
  const trail = row ? style.marginBottom : style.marginRight;
  let align: string | null;
  if (started) align = 'flex-start';
  else if (lead === AUTO || trail === AUTO) {
    align = row ? autoAcross(style, reverse) : null;
  } else {
    align = crossAlign(container, style);
    // which sets one whose height is a percentage of none at its line's
    // start, as Yoga is told it does (`applyItem`)
    if (align === 'stretch' && row && heightOfNone(style, own)) {
      align = 'flex-start';
    }
  }
  const leading = node.getComputedMargin(row ? Y.EDGE_TOP : Y.EDGE_LEFT);
  const trailing = node.getComputedMargin(row ? Y.EDGE_BOTTOM : Y.EDGE_RIGHT);
  switch (align) {
    case 'flex-start':
      return reverse ? -trailing : leading;
    case 'center':
      return (leading - trailing) / 2;
    case 'flex-end':
    case 'stretch':
      return reverse ? leading - trailing : 0;
  }
  return 0;
}

/** An item's first baseline, down from its border edge: its content's
 *  first line's, or where it has none, or is replaced, one synthesized
 *  from its border box — its bottom edge, or its middle where the flex
 *  box's dominant baseline is the central one (`central`: a vertical box
 *  whose text is not set sideways, CSS Box Alignment 3, 9.1). Past that
 *  edge where the line is: only a scroll container's is held to its box
 *  (`firstBaselineIn`), and an item shorter than its text, or whose
 *  padding puts the text under it, sits on its text where it had sat on
 *  its bottom. */
function itemBaseline(
  item: Box,
  fonts: FontsLike | null,
  central = false,
): number {
  if (item.kind !== 'replaced') {
    // a vertical box's lines by their central baselines (`dominantLift`)
    const found = firstAlignedBaselineIn(item, fonts);
    if (found !== null) return found - item.y;
  } else {
    // a field's text (`replacedBaseline`)
    const found = replacedBaseline(item, fonts);
    if (found !== null) return found - item.y;
  }
  return central ? item.height / 2 : item.height;
}

/**
 * The items of a column that wraps that Yoga (3.2.1) lays out at another
 * height than it sized them at, as it stretches them across their lines:
 * each it aligns `stretch`, with no width of its own, whose left and right
 * margins come to another sum than its top and bottom ones.
 *
 * Yoga aligns the lines of a box that wraps in a pass of its own, after it
 * has sized and placed every item down them, and lays each item it
 * stretches out again there at its line's width — and at its height plus
 * the margins across the line, where it means the ones down it
 * (CalculateLayout.cpp's multi-line `Align::Stretch`, still so on Yoga's
 * main). A leaf laid out at a width and a height is that size, so the item
 * came out its side margins taller and its top and bottom ones shorter
 * than the height its line was shared out to, which its place and the
 * next item's had been worked out from. The pass lays an item out again
 * wherever its side margins are not nothing, or its line is another width
 * than the one it was measured at, so `margin: 0 5px` on a line of words
 * was 28 tall where Chrome's is 18, and `margin: 4px 0 2px` in a column
 * with two lines 6 short; where the two sums are the same, the pass gives
 * the height back unchanged.
 */
function stretchedDown(root: YogaNode, items: readonly YogaItem[]): YogaItem[] {
  const lines = root.getAlignItems();
  return items.filter(({ box, node }) => {
    const own = node.getAlignSelf();
    if ((own === Y.ALIGN_AUTO ? lines : own) !== Y.ALIGN_STRETCH) return false;
    const width = node.getWidth().unit;
    if (width !== Y.UNIT_AUTO && width !== Y.UNIT_UNDEFINED) return false;
    // as Yoga adds them up, an `auto` margin as nothing
    const style = box.style;
    const of = (len: unknown, px: number) => (len === AUTO ? 0 : px);
    const across =
      of(style.marginLeft, box.marginLeft) +
      of(style.marginRight, box.marginRight);
    const down =
      of(style.marginTop, box.marginTop) +
      of(style.marginBottom, box.marginBottom);
    return Math.abs(across - down) >= 0.0001;
  });
}

/**
 * Lay a column that wraps out, keeping for each item Yoga stretches across
 * its line the height it sized it at (`stretchedDown`, `Laid.unstretched`).
 *
 * Yoga is asked again with each such item set at its line's start, which
 * its multi-line pass does not lay out again: each is as tall as its line
 * made it. Its flex base size has to come out the same for that, so its
 * lines break and share out the same — and where Yoga hands the column's
 * width over as a size, it measures an item it stretches at that width, and
 * one it does not at its content's, so there the item is handed the width
 * as its own too. Then Yoga is asked once more as it was, so the lines and
 * the widths are its own, and only the heights are taken from the second
 * layout. Where an item's place down its line moved between the two, a
 * base moved too, and Yoga's height is kept, as it was.
 */
function unstretch(
  items: readonly YogaItem[],
  stretched: readonly YogaItem[],
  /** The column's content width, where Yoga is handed it as a size, and
   *  else null. */
  width: number | null,
  layout: () => void,
): void {
  layout();
  const tops = items.map(({ node }) => node.getComputedTop());
  const aligned = stretched.map(({ box, node }) => {
    const own = node.getAlignSelf();
    node.setAlignSelf(Y.ALIGN_FLEX_START);
    if (width !== null) node.setWidth(measuredAcross(box, node, width));
    return own;
  });
  layout();
  const kept = items.every(
    ({ node }, i) => Math.abs(node.getComputedTop() - tops[i]) < 0.01,
  );
  const heights = stretched.map(({ node }) => node.getComputedHeight());
  stretched.forEach(({ node }, i) => {
    node.setAlignSelf(aligned[i]);
    if (width !== null) node.setWidthAuto();
  });
  layout();
  stretched.forEach(({ laid }, i) => {
    laid.unstretched = kept ? heights[i] : NaN;
  });
}

/** The border-box width Yoga measures a column's item at for its flex base
 *  size where it stretches it across a column of a width: the column's,
 *  less its margins across, within its maximum. */
function measuredAcross(box: Box, node: YogaNode, width: number): number {
  const style = box.style;
  const of = (len: unknown, px: number) => (len === AUTO ? 0 : px);
  const across =
    of(style.marginLeft, box.marginLeft) +
    of(style.marginRight, box.marginRight);
  const most = node.getMaxWidth();
  const limit =
    most.unit === Y.UNIT_POINT
      ? most.value
      : most.unit === Y.UNIT_PERCENT
        ? (most.value / 100) * width
        : Infinity;
  return Math.min(width - across, limit);
}

/** An item's border-box height, as Yoga sized it: the one it had before its
 *  line stretched it, where that laid it out at another (`unstretch`,
 *  `unspace`). */
function heightOf(node: FlexNode, laid: Laid): number {
  return Number.isNaN(laid.unstretched)
    ? node.getComputedHeight()
    : laid.unstretched;
}

/** Whether `align-content` spaces a flex box's lines out, putting what
 *  room it has past them between them and around them. */
function spacesLines(style: ComputedStyle): boolean {
  const lines = crossContent(style);
  return (
    lines === 'space-between' ||
    lines === 'space-around' ||
    lines === 'space-evenly'
  );
}

/**
 * Lay a row that wraps out, its lines spaced out by `align-content`,
 * keeping each item Yoga stretches across its line as tall as the line
 * (`Laid.unstretched`; CSS Flexbox 9.4, step 11).
 *
 * Yoga (3.2.1) sets the lines of a box that wraps in a pass of its own,
 * after it has sized them, and lays each item it stretches out again there
 * as tall as its line and the room it puts after the line as well
 * (CalculateLayout.cpp's multi-line `Align::Stretch`, still so on Yoga's
 * main). Each line was where it belongs, and every item on it that is not
 * stretched, but a stretched item ran down to the next line: two lines of
 * 18px items in a row 100 tall came to 82 apiece with `space-between`. So
 * Yoga is asked with the lines set at the row's start, where it puts no
 * room between them and each item is as tall as its line. Where the lines
 * leave the row no room (`linesReach`), that is the layout the spacing
 * makes too, and is kept. Where they do, Yoga is asked again as the row
 * is, for where the lines and the items are, and the heights are kept from
 * the first layout.
 *
 * And where the lines are taller than the row, `space-around` and
 * `space-evenly` fall back to `safe center`, which sets them at the row's
 * own start, its top (CSS Box Alignment 3, 4.3 and 5.1; CSS Flexbox 8.4).
 * Yoga falls back to `flex-start` for both, which is the bottom where the
 * lines run bottom to top, and ran them out past the row's top. It sets
 * the lines of a row that wraps in reverse top to bottom and turns them
 * over once they are set, so it is asked for them at `flex-end` there,
 * which comes out at the top — where the lines it set at their start, or
 * spaced, reach past the row's bottom.
 */
function unspace(
  root: YogaNode,
  items: readonly YogaItem[],
  /** Whether the lines run bottom to top. */
  reverse: boolean,
  layout: () => void,
): void {
  for (const { laid } of items) laid.unstretched = NaN;
  const lines = root.getAlignContent();
  // where the lines start at the row's bottom, its start is their end
  const safe =
    reverse &&
    (lines === Y.ALIGN_SPACE_AROUND || lines === Y.ALIGN_SPACE_EVENLY);
  const atEnd = (): void => {
    root.setAlignContent(Y.ALIGN_FLEX_END);
    layout();
    root.setAlignContent(lines);
  };
  // each item Yoga stretches: `stretch`, with no height of its own
  const align = root.getAlignItems();
  const stretched = items.filter(({ node }) => {
    const own = node.getAlignSelf();
    if ((own === Y.ALIGN_AUTO ? align : own) !== Y.ALIGN_STRETCH) return false;
    const height = node.getHeight().unit;
    return height === Y.UNIT_AUTO || height === Y.UNIT_UNDEFINED;
  });
  if (stretched.length === 0) {
    layout();
    // spaced where there is room, and else at their start, past the bottom
    if (
      safe &&
      linesReach(root, items, reverse) - root.getComputedHeight() > NEAR
    ) {
      atEnd();
    }
    return;
  }
  root.setAlignContent(Y.ALIGN_FLEX_START);
  layout();
  root.setAlignContent(lines);
  const room = root.getComputedHeight() - linesReach(root, items, reverse);
  if (safe && room < -NEAR) {
    atEnd();
    return;
  }
  if (!(room > NEAR)) return;
  const heights = stretched.map(({ node }) => node.getComputedHeight());
  layout();
  stretched.forEach(({ node, laid }, i) => {
    if (Math.abs(node.getComputedHeight() - heights[i]) >= NEAR) {
      laid.unstretched = heights[i];
    }
  });
}

/**
 * How far down a row that wraps its lines reach, at the least, in the
 * layout Yoga made of it with the lines at its start (`unspace`): the most,
 * over its items, of where the item's line ends at the least. An item is as
 * tall as its line with its margins where it is stretched across it, and
 * no taller where it is not, and Yoga ends it at its line's end, or with
 * its margins at the line's start, or centres it with neither
 * (`lineMarginFix`). Read with the lines turned back the right way up where
 * they run bottom to top, and by the margins Yoga holds, which put items
 * aligned by baselines together where they are not the item's own
 * (`baselineLines`).
 */
function linesReach(
  root: YogaNode,
  items: readonly YogaItem[],
  reverse: boolean,
): number {
  const height = root.getComputedHeight();
  const lines = root.getAlignItems();
  let reach = 0;
  for (const { box, node } of items) {
    const tall = node.getComputedHeight();
    const top = reverse
      ? height - node.getComputedTop() - tall
      : node.getComputedTop();
    const style = box.style;
    const above =
      style.marginTop === AUTO ? 0 : node.getComputedMargin(Y.EDGE_TOP);
    const below =
      style.marginBottom === AUTO ? 0 : node.getComputedMargin(Y.EDGE_BOTTOM);
    const own = node.getAlignSelf();
    const align = own === Y.ALIGN_AUTO ? lines : own;
    // where Yoga set it at its line's start with no margin above it, the
    // line runs on past it by both its margins at the least, and where it
    // centred it, by half of them
    const lead =
      align === Y.ALIGN_FLEX_START
        ? above
        : align === Y.ALIGN_CENTER
          ? (above - below) / 2
          : 0;
    reach = Math.max(reach, top + tall + below + lead);
  }
  return reach;
}

/**
 * Whether a row item's height is a percentage of a height its flex box has
 * none of. That is `auto` to the item's size (CSS 2.1 10.5), and is not
 * handed to Yoga (`applyItem`), but it is not `auto` to its alignment:
 * `stretch` stretches an item whose height computes to `auto` (CSS Flexbox
 * 8.3), and this one's computes to the percentage. Such an item is as tall
 * as its content, set at its line's start, which is what Yoga is told.
 */
function heightOfNone(
  style: ComputedStyle,
  /** Whether the flex box has a definite height. */
  own: boolean,
): boolean {
  return !own && isPct(style.height);
}

/** Whether an item is stretched across its line: `stretch`, its own or its
 *  container's, with no height of its own and no `auto` margin across. */
function stretches(
  box: Box,
  container: ComputedStyle,
  /** Whether the line is a row's, across which the item's height is
   *  stretched; a column's stretches its width. */
  row = true,
): boolean {
  const style = box.style;
  const align =
    style.alignSelf === AUTO ? container.alignItems : style.alignSelf;
  if (align !== 'stretch') return false;
  return row
    ? style.height === AUTO &&
        style.marginTop !== AUTO &&
        style.marginBottom !== AUTO
    : style.width === AUTO &&
        style.marginLeft !== AUTO &&
        style.marginRight !== AUTO;
}

/**
 * How tall a column that wraps at its `max-height` is, where it has no
 * height: its tallest line, each item as tall as it is before it flexes (CSS
 * Flexbox 9.2, step 4). Its lines are broken by the maximum and the box is no
 * taller than what is on them, where Yoga made it the maximum as soon as a
 * line was broken. Broken at that height instead the lines are the same: each
 * fits it, and what came after did not fit the maximum.
 */
function tallestLine(
  style: ComputedStyle,
  items: readonly { box: Box; node: FlexNode }[],
  gap: number,
  layout: () => void,
): number {
  for (const { box, node } of items)
    if (box.style.flexGrow) node.setFlexGrow(0);
  layout();
  for (const { box, node } of items) {
    if (box.style.flexGrow) node.setFlexGrow(box.style.flexGrow);
  }
  let tallest = 0;
  for (const line of itemLines(style, items, false)) {
    let tall = gap * (line.length - 1);
    for (const { node } of line) {
      tall +=
        node.getComputedHeight() +
        node.getComputedMargin(Y.EDGE_TOP) +
        node.getComputedMargin(Y.EDGE_BOTTOM);
    }
    tallest = Math.max(tallest, tall);
  }
  return tallest;
}

/** Whether a flex box laid out at a width is a column that wraps, whose
 *  lines are as wide as their items and not as the box, and are placed
 *  across it here (`crossLines`). */
function wrapsColumn(style: ComputedStyle, width: number): boolean {
  return (
    Number.isFinite(width) &&
    !style.flexDirection.startsWith('row') &&
    style.flexWrap !== 'nowrap'
  );
}

/** Where an item is across a column that wraps (`crossLines`): its border
 *  box's left edge from the flex box's content box's, its width, and what
 *  its line has past it and its margins, an `auto` one none. */
interface Across {
  x: number;
  width: number;
  free: number;
}

/**
 * Place a column that wraps across: its lines across the box, and each
 * item across its line (CSS Flexbox 9.4, steps 8 to 11, and 9.6, steps 13
 * to 16). From the layout Yoga made of it with every item at its line's
 * start (`layoutFlex`), in which each item is as wide as it is before it is
 * stretched, `fit-content` or its own width within its limits, and each
 * line starts its gap and a pixel past the one before, which is how the
 * items of one line are told from the next one's.
 *
 * A line is as wide as its widest item, margins and all. `align-content`
 * (its `start` and `end` the box's own sides, `crossContent`) shares out
 * what the box has past its lines: `stretch` to each line alike,
 * where they are short of the box; `center` and `flex-end` whether they are
 * or not, so that lines wider than the box run past both its sides, or its
 * start; and the spacing values only where there is room, setting the lines
 * at their start where there is none, or at the box's (CSS Box Alignment 3,
 * 4.3: `space-between` falls back to `flex-start`, `space-around` and
 * `space-evenly` to `safe center`, the box's own start where the lines
 * overflow, and not theirs where they wrap in reverse). An
 * item with an `auto` margin across its line takes the room the line has
 * past it on that side (8.1), and none where there is none; a stretched
 * item is as wide as its line less its margins, within its limits (9.4,
 * step 11), and as tall as the column made it; those aligned by baselines
 * share their left edges, set together at the line's start, where a column
 * that does not wrap sets them (`baselineEdge`); and the rest are where
 * `align-self` says.
 */
function crossLines(
  style: ComputedStyle,
  items: readonly YogaItem[],
  /** The flex box's content width. */
  width: number,
  /** The gap between two lines. */
  gap: number,
  /** The items each line aligns by their baselines, where some item's
   *  lines run down the column (`columnBaselines`). */
  baselines: ReadonlyMap<Box, ColumnBaseline> | null = null,
): Map<Box, Across> {
  // the lines start at the right where the box runs right to left, or
  // where they wrap in reverse, and at the left where both are so
  const fromRight =
    (style.direction === 'rtl') !== (style.flexWrap === 'wrap-reverse');
  const lines: number[][] = [];
  const sizes: number[] = [];
  // each item's margins across, from its line's start, an `auto` one none
  const lead: number[] = [];
  const trail: number[] = [];
  let last = NaN;
  items.forEach(({ box, node, laid }, i) => {
    const yoga = node.getComputedWidth();
    const left = node.getComputedLeft();
    const start = fromRight ? width - left - yoga : left;
    if (!(Math.abs(start - last) < 0.5)) lines.push([]);
    last = start;
    lines[lines.length - 1].push(i);
    sizes.push(meant(yoga, laid.set, laid.stretch, laid.width));
    const own = box.style;
    const l = own.marginLeft === AUTO ? 0 : box.marginLeft;
    const r = own.marginRight === AUTO ? 0 : box.marginRight;
    lead.push(fromRight ? r : l);
    trail.push(fromRight ? l : r);
  });
  // A line is as wide as its widest item, margins and all, and as the
  // items it aligns by baselines come to, sharing their left edges: the
  // most any reaches from the line's start to that edge, and the most any
  // reaches past it (`baselineEdge`; 9.4 step 8). `reach` is each line's
  // first, where those items' left edges are from its start.
  // Or of each of its two groups, as far as any reaches either side of the
  // baseline they share (`groups`, the first's and the last's).
  const reach: number[] = [];
  const groups: number[][] = [];
  const across = lines.map((line) => {
    let most = 0;
    let before = -Infinity;
    let after = -Infinity;
    const furthest = [-Infinity, -Infinity];
    const past = [-Infinity, -Infinity];
    groups.push(furthest);
    for (const i of line) {
      const outer = sizes[i] + lead[i] + trail[i];
      most = Math.max(most, outer);
      const group = baselines?.get(items[i].box);
      if (group) {
        const g = +group.toEnd;
        furthest[g] = Math.max(furthest[g], group.offset);
        past[g] = Math.max(past[g], outer - group.offset);
        most = Math.max(most, furthest[g] + past[g]);
        continue;
      }
      if (!byBaseline(style, items[i].box.style, false)) continue;
      before = Math.max(before, lead[i] + (fromRight ? sizes[i] : 0));
      after = Math.max(after, trail[i] + (fromRight ? 0 : sizes[i]));
    }
    reach.push(before);
    return Math.max(most, before + after);
  });
  const count = lines.length;
  let room = width - gap * (count - 1);
  for (const size of across) room -= size;
  let at = 0;
  let between = gap;
  // Where they are wider than the box, `space-around` and `space-evenly`
  // set the lines at the box's own start (`safe center`), which is where
  // their last one ends where they wrap in reverse: they run past its end
  const reverse = style.flexWrap === 'wrap-reverse';
  switch (crossContent(style)) {
    case 'flex-end':
      at = room;
      break;
    case 'center':
      at = room / 2;
      break;
    case 'stretch':
      if (room > 0) across.forEach((_, k) => (across[k] += room / count));
      break;
    case 'space-between':
      if (room > 0 && count > 1) between += room / (count - 1);
      break;
    case 'space-around':
      if (room > 0) {
        at = room / count / 2;
        between += room / count;
      } else if (reverse) at = room;
      break;
    case 'space-evenly':
      if (room > 0) {
        at = room / (count + 1);
        between += room / (count + 1);
      } else if (reverse) at = room;
      break;
  }
  const placed = new Map<Box, Across>();
  lines.forEach((line, k) => {
    const size = across[k];
    for (const i of line) {
      const { box, node, laid } = items[i];
      const own = box.style;
      let itemWidth = sizes[i];
      let offset = lead[i];
      const before = fromRight ? own.marginRight : own.marginLeft;
      const after = fromRight ? own.marginLeft : own.marginRight;
      const auto = before === AUTO || after === AUTO;
      const stretched =
        !auto && stretches(box, style, false) && !own.widthKeyword;
      if (stretched) {
        const most = pointsOf(node.getMaxWidth());
        const least = pointsOf(node.getMinWidth());
        itemWidth = size - lead[i] - trail[i];
        if (itemWidth > most) itemWidth = most;
        if (itemWidth < least) itemWidth = least;
        itemWidth = Math.max(itemWidth, box.horizontalExtra);
      } else if (laid.refit && size - lead[i] - trail[i] > itemWidth + 0.01) {
        // And one whose width the room decides is fitted again into its
        // line, less its margins (9.4 step 11, which csswg-drafts#11784
        // made say so; Chrome does, Firefox and Safari not yet): where the
        // line is wider than the box, `fit-content` has more room than the
        // box gave it. Its height is the one the column gave it (the note
        // under the step), which `placeItems` keeps. The line is as wide
        // as its margin box at least, and no room makes it narrower.
        itemWidth = Math.max(itemWidth, laid.refit(size - lead[i] - trail[i]));
      }
      const free = size - itemWidth - lead[i] - trail[i];
      const group = baselines?.get(box);
      if (group) {
        const back = groups[k][+group.toEnd] - group.offset;
        offset += group.toEnd ? free - back : back;
      } else if (auto) {
        if (free > 0 && before === AUTO) {
          offset += after === AUTO ? free / 2 : free;
        }
      } else if (byBaseline(style, own, false)) {
        // at the left edge the line's items share, where the widths they
        // had before any was fitted again set it (`reach`), from either
        // side: one fitted again runs on past its line's end, or from
        // the right past its start, as Chrome sets it
        offset = reach[k] - (fromRight ? itemWidth : 0);
      } else {
        const align = crossAlign(style, own);
        if (align === 'center') offset += free / 2;
        else if (align === 'flex-end') offset += free;
      }
      const start = at + offset;
      placed.set(box, {
        x: fromRight ? width - start - itemWidth : start,
        width: itemWidth,
        free,
      });
    }
    at += size + between;
  });
  return placed;
}

/** A length Yoga holds in points, or NaN where it holds none. */
function pointsOf(value: { unit: number; value: number }): number {
  return value.unit === Y.UNIT_POINT ? value.value : NaN;
}

/** How deep flex boxes are laid out by Yoga, one inside another's measure
 *  (`layoutFlex`). */
const FLEX_DEPTH = 64;

/** No Yoga assembly: stack the items instead of dropping them. */
function layoutAsBlockFallback(
  box: Box,
  ctx: LayoutContext,
  contentWidth: number,
): number {
  let y = box.contentY;
  for (const child of box.children) {
    if (child.kind === 'text' && isBlank(child.text)) continue;
    if (child.outOfFlow) {
      positionOutOfFlow(child, box, ctx, true);
      continue;
    }
    resolveEdges(child, contentWidth);
    ctx.layoutSubtree(child, contentWidth);
    moveTo(child, box.contentX + child.marginLeft, y + child.marginTop);
    y = child.y + child.height + child.marginBottom;
  }
  return y - box.contentY;
}

const FLEX_DIRECTION: Record<string, number> = {
  row: Y?.FLEX_DIRECTION_ROW,
  'row-reverse': Y?.FLEX_DIRECTION_ROW_REVERSE,
  column: Y?.FLEX_DIRECTION_COLUMN,
  'column-reverse': Y?.FLEX_DIRECTION_COLUMN_REVERSE,
};
const WRAP: Record<string, number> = {
  nowrap: Y?.WRAP_NO_WRAP,
  wrap: Y?.WRAP_WRAP,
  'wrap-reverse': Y?.WRAP_WRAP_REVERSE,
};
/**
 * A `justify-content` as the main axis takes it (CSS Box Alignment 3,
 * 6.1): `start` and `end` are the writing mode's, the main axis's own ends
 * turned round in a reversed direction; `left` and `right` are the line's
 * along a row, the page's along a column in a vertical writing mode, and
 * `start` along a horizontal column, which has neither.
 */
function mainJustify(style: ComputedStyle): string {
  const justify = style.justifyContent;
  if (
    justify !== 'start' &&
    justify !== 'end' &&
    justify !== 'left' &&
    justify !== 'right'
  ) {
    return justify;
  }
  const reverse = style.flexDirection.endsWith('-reverse');
  const row = style.flexDirection.startsWith('row');
  let start: boolean;
  if (justify === 'start') start = true;
  else if (justify === 'end') start = false;
  else {
    // along a row they are line-left and line-right, in any writing mode;
    // along a column the page's own, which are along the block axis in a
    // vertical writing mode, right to left in vertical-rl and left to right
    // in vertical-lr, and along neither in a horizontal one (WPT's
    // flexbox-justify-content-wmvert-002 and -003)
    if (row) start = (justify === 'left') === (style.direction !== 'rtl');
    else if (style.writingMode === 'horizontal-tb') start = true;
    else {
      const leftToRight =
        style.writingMode === 'vertical-lr' ||
        style.writingMode === 'sideways-lr';
      start = (justify === 'left') === leftToRight;
    }
  }
  return start !== reverse ? 'flex-start' : 'flex-end';
}

/**
 * How an item is aligned across its line, its own way or its flex box's:
 * `start` and `end` are the box's own edges, which are its lines' cross ends
 * turned round where the box wraps in reverse, and `self-start` and `self-end`
 * the item's own (CSS Box Alignment 3, 4.3), on the side its writing mode and
 * its direction put them.
 */
function crossAlign(container: ComputedStyle, item: ComputedStyle): string {
  const auto = item.alignSelf === AUTO;
  const align = auto ? container.alignItems : item.alignSelf;
  if (align !== 'flex-start' && align !== 'flex-end') return align;
  const reverse = container.flexWrap === 'wrap-reverse';
  const text = auto ? container.alignItemsText : item.alignSelfText;
  const self = text.includes('self-');
  if (!self && (!reverse || !/(?:^|\s)(?:start|end)$/.test(text))) return align;
  const row = container.flexDirection.startsWith('row');
  const turned = self && selfFlips(text, item, container, row);
  return turned === reverse
    ? align
    : align === 'flex-start'
      ? 'flex-end'
      : 'flex-start';
}

/**
 * An `align-content` as the cross axis takes it (CSS Box Alignment 3,
 * 5.1): `start` and `end` are the box's own edges, which are its lines'
 * cross ends turned round where the box wraps in reverse — `end` in a row
 * `wrap-reverse` is the bottom, where its lines start.
 */
function crossContent(style: ComputedStyle): string {
  const lines = style.alignContent;
  if (lines !== 'start' && lines !== 'end') return lines;
  return (lines === 'start') === (style.flexWrap !== 'wrap-reverse')
    ? 'flex-start'
    : 'flex-end';
}

const JUSTIFY: Record<string, number> = {
  'flex-start': Y?.JUSTIFY_FLEX_START,
  'flex-end': Y?.JUSTIFY_FLEX_END,
  center: Y?.JUSTIFY_CENTER,
  'space-between': Y?.JUSTIFY_SPACE_BETWEEN,
  'space-around': Y?.JUSTIFY_SPACE_AROUND,
  'space-evenly': Y?.JUSTIFY_SPACE_EVENLY,
};
const ALIGN: Record<string, number> = {
  auto: Y?.ALIGN_AUTO,
  'flex-start': Y?.ALIGN_FLEX_START,
  'flex-end': Y?.ALIGN_FLEX_END,
  center: Y?.ALIGN_CENTER,
  stretch: Y?.ALIGN_STRETCH,
  baseline: Y?.ALIGN_BASELINE,
  'space-between': Y?.ALIGN_SPACE_BETWEEN,
  'space-around': Y?.ALIGN_SPACE_AROUND,
  'space-evenly': Y?.ALIGN_SPACE_EVENLY,
};
