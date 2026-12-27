// A fieldset's rendered legend (HTML 15.3.13, the fieldset and legend
// elements): its first child box that is a `<legend>`, neither floated nor
// absolutely positioned, which is laid out in the room the fieldset's
// block-start border has, its border box centred over the border, and not
// in the flow with what else the fieldset holds.
//
// The block layout places it (`placeLegend` in `block.ts`), and makes the
// room the border takes as tall as the legend's margin box where that is
// taller (`LegendPlace.room`), which is where the rest of the fieldset is
// laid out from. Paint draws the border where it is, through the middle of
// the legend, and leaves the part of it behind the legend out
// (`paintBackgroundOf`).
import { tagOf } from '../dom.js';
import type { Box } from './boxes.js';

/** Where a fieldset's rendered legend was placed, by its last layout. */
export interface LegendPlace {
  legend: Box;
  /** The fieldset's own block-start border width. */
  border: number;
  /** The room its block-start border takes: its width, or the legend's
   *  margin box's reach where that is more. */
  room: number;
  /** How far down from the fieldset's top its border and background are
   *  drawn: through the middle of a legend taller than the border. */
  shift: number;
  /** Whether the room is in its frame's bottom border: a `vertical-lr`
   *  fieldset, laid out as `vertical-rl` and put back across after, whose
   *  block start is its frame's bottom then (`reflectFrame`). The legend is
   *  laid out at the top and put back across the border box, and `shift`
   *  is from the bottom. */
  flipped: boolean;
}

/** Each fieldset's legend as its last layout placed it. */
export const LEGEND_PLACE = new WeakMap<Box, LegendPlace>();

/** Whether any layout has placed a legend, which the hot paths ask before
 *  looking a box up. */
export const legendsPlaced = { any: false };

/** The legend a fieldset's layout placed apart from what it holds, which
 *  a flex or grid fieldset's items leave out (`placeLegend`). */
export function legendPlacedIn(box: Box): Box | undefined {
  return legendsPlaced.any ? LEGEND_PLACE.get(box)?.legend : undefined;
}

/** The legends placed as a fieldset's rendered legend: each establishes a
 *  formatting context of its own. */
export const RENDERED_LEGENDS = new WeakSet<Box>();

/** Whether a box is a `<fieldset>`'s. */
export function isFieldset(box: Box): boolean {
  const el = box.el;
  return !!el && el.name.length === 8 && tagOf(el) === 'fieldset';
}

/** A fieldset's rendered legend: its first child that is a `<legend>`
 *  in its flow, whatever comes before it, or null. */
export function renderedLegend(box: Box): Box | null {
  if (!isFieldset(box)) return null;
  for (const child of box.children) {
    // a float that a flex fieldset's flow made none is still one here
    // and a text is its element's, which is a legend with no box where that
    // is `display: contents`
    if (
      child.kind === 'text' ||
      child.outOfFlow ||
      child.style.float !== 'none' ||
      !child.el ||
      child.pseudo
    ) {
      continue;
    }
    if (child.el.name.length === 6 && tagOf(child.el) === 'legend') {
      return child;
    }
  }
  return null;
}
