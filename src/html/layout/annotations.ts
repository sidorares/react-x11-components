// The room a line's annotations take: a ruby's, over its base or under it,
// and emphasis marks. A line is no taller for one (CSS Ruby 1, 4.3). It is
// drawn past the line, in the half-leading of the line beside it, and only
// where it would meet what is on that line are the two moved apart, as
// Blink's `ComputeAnnotationOverflow` has it. So a paragraph whose lines are
// spaced for its ruby has every line where it would be without one.
//
// What meets what is told by em boxes and not by the fonts' ascents, which
// reach past them: an annotation's em box stands against its base's.
import type { Box, LineBox } from './boxes.js';
import { RUBY_COLUMNS } from './boxes.js';
import type { ComputedStyle } from '../css/style.js';
import { AUTO } from '../css/values.js';
import { tableBytesOf } from '../font-tables.js';
import type { DocumentRun, FontsLike } from './inline.js';
import { EMPHASIS_MARKS, emphasisRoom, hasCentralLines } from './inline.js';
import { framed, inFrame, liftOf, reflects } from './writing.js';

/** A font as a run names it. */
interface FontNamed {
  family?: string;
  size?: number;
  weight?: number | string;
  style?: string;
}

/** An em box about its baseline: how far above it and below. */
export interface EmBox {
  ascent: number;
  descent: number;
}

/**
 * Where the em box of a font is about its alphabetic baseline (CSS Inline 3,
 * A.1): its file's typographic ascent and descent brought to an em, or its
 * engine's where the face hands over no file (CoreText's). Or, on a line of
 * a central baseline, half an em either side of that one.
 */
export function emBoxOf(
  fonts: FontsLike,
  font: FontNamed,
  central = false,
): EmBox {
  const size = font.size ?? 16;
  let cache = EM_BOXES.get(fonts);
  if (!cache) EM_BOXES.set(fonts, (cache = new Map()));
  const key = `${font.family}|${size}|${font.weight}|${font.style}|${central}`;
  const known = cache.get(key);
  if (known) return known;
  let ascent = size * 0.8;
  try {
    const weight =
      font.weight === 'bold'
        ? 700
        : font.weight === 'normal'
          ? 400
          : font.weight;
    const face = fonts.match(font.family ?? '', {
      size,
      weight,
      style: font.style,
    } as never);
    const own = face.metrics(size);
    if (central) ascent = size / 2 + liftOf(own);
    else {
      const os2 = tableBytesOf(face, 'OS/2');
      let { ascent: above, descent: below } = own;
      if (os2 && os2.length >= 72) {
        const table = new DataView(os2.buffer, os2.byteOffset, os2.byteLength);
        const typo = [table.getInt16(68), -table.getInt16(70)];
        if (typo[0] > 0 && typo[1] >= 0) [above, below] = typo;
      }
      if (above > 0 && below >= 0) ascent = (size * above) / (above + below);
    }
  } catch {
    // a face nothing answers for keeps the guess
  }
  const box = { ascent, descent: size - ascent };
  if (cache.size > 64) cache.clear();
  cache.set(key, box);
  return box;
}

const EM_BOXES = new WeakMap<FontsLike, Map<string, EmBox>>();

/** The em box of the font a style sets its text in. */
export function emBoxOfStyle(fonts: FontsLike, style: ComputedStyle): EmBox {
  return emBoxOf(
    fonts,
    {
      family: style.fontFamily,
      size: style.textSize,
      weight: style.fontWeight,
      style: style.fontStyle,
    },
    hasCentralLines(style),
  );
}

/** How far down what a line holds reaches, from and to, its annotations in
 *  it, and whether there is one at either side. */
interface Reach {
  over: number;
  under: number;
  above: boolean;
  below: boolean;
}

function reachOf(
  line: LineBox,
  /** The block whose line it is. */
  block: Box,
  fonts: FontsLike,
  /** Whether it is a line of a ruby's own part. */
  part = false,
  /** Whether its emphasis marks count. */
  marked = true,
): Reach {
  const em = part ? 0 : block.style.textSize;
  const central = hasCentralLines(block.style);
  const reach = {
    over: Infinity,
    under: -Infinity,
    above: false,
    below: false,
  };
  for (const text of line.texts) {
    const natural = text.layout.lines[text.layoutLine];
    if (!natural) continue;
    const baseline = text.drawY + natural.baseline;
    for (const run of natural.runs) {
      const span = run.span as DocumentRun | undefined;
      if (!span) continue;
      const box = emBoxOf(fonts, span, central);
      let over = baseline - box.ascent;
      let under = baseline + box.descent;
      if (marked && span.emphasis) {
        const room = emphasisRoom(fonts, span);
        if (room.under) {
          under += room.size;
          reach.below = true;
        } else {
          over -= room.size;
          reach.above = true;
        }
      }
      reach.over = Math.min(reach.over, over);
      reach.under = Math.max(reach.under, under);
    }
  }
  for (const placed of line.atomics) {
    const { box } = placed;
    // a block with lines and nothing of its own around them, which a `<div>`
    // in a ruby is inline, reaches as far as what is on them: its leading is
    // no more of the ruby than bare text's is (WPT's ruby-bidi-003)
    const inner =
      part && isPlainPart(box) ? partReach(box, fonts, marked) : null;
    if (inner) {
      reach.over = Math.min(reach.over, inner.over);
      reach.under = Math.max(reach.under, inner.under);
      continue;
    }
    const top = placed.y + box.marginTop;
    const ruby = RUBY_COLUMNS.get(box)?.reach;
    reach.over = Math.min(reach.over, top + (ruby ? ruby.over : 0));
    reach.under = Math.max(reach.under, top + (ruby ? ruby.under : box.height));
    if (ruby?.above) reach.above = true;
    if (ruby?.below) reach.below = true;
  }
  // a line of nothing, or of less than a letter, still keeps a letter's room
  if (em > 0 && !(reach.under - reach.over >= em)) {
    const leading = (line.height - em) / 2;
    reach.over = Math.min(reach.over, line.y + leading);
    reach.under = Math.max(reach.under, line.y + line.height - leading);
  }
  return reach;
}

/** How far down what a ruby's base or annotation holds reaches, from and to,
 *  where the last layout placed it, or null for one with nothing on a
 *  line. */
export function partReach(
  part: Box,
  fonts: FontsLike,
  /** Whether its emphasis marks count. */
  marked = true,
): Reach | null {
  let over = Infinity;
  let under = -Infinity;
  let above = false;
  let below = false;
  for (const line of part.lines ?? []) {
    const reach = reachOf(line, part, fonts, true, marked);
    if (!(reach.under >= reach.over)) continue;
    over = Math.min(over, reach.over);
    under = Math.max(under, reach.under);
    above ||= reach.above;
    below ||= reach.below;
  }
  return under >= over ? { over, under, above, below } : null;
}

/** Whether a block in a ruby's part is no more than what is on its lines. */
function isPlainPart(box: Box): boolean {
  return (
    box.replaced === 'none' &&
    box.verticalExtra === 0 &&
    box.style.height === AUTO &&
    !RUBY_COLUMNS.has(box)
  );
}

/**
 * Put the emphasis marks of a ruby's base past the annotations on their side
 * of it (CSS Text Decoration 3, 3.4), which end at `over` and `under`, null
 * where there are none. How far down the base reaches with them, from and
 * to. Asked again of a base that was not laid out again, so each is put where
 * it goes from its own text.
 */
export function marksPast(
  part: Box,
  over: number | null,
  under: number | null,
): { over: number; under: number } {
  const reach = { over: Infinity, under: -Infinity };
  for (const line of part.lines ?? []) {
    for (const text of line.texts) {
      for (const mark of EMPHASIS_MARKS.get(text) ?? []) {
        const edge = text.drawY + mark.edge;
        const past = mark.under ? under : over;
        const out = past === null ? 0 : past - edge;
        mark.y += out - (mark.out ?? 0);
        mark.out = out;
        if (mark.under) {
          reach.under = Math.max(reach.under, edge + out + mark.size);
        } else reach.over = Math.min(reach.over, edge + out - mark.size);
      }
    }
    for (const { box } of line.atomics) {
      if (!isPlainPart(box)) continue;
      const inner = marksPast(box, over, under);
      reach.over = Math.min(reach.over, inner.over);
      reach.under = Math.max(reach.under, inner.under);
    }
  }
  return reach;
}

/** Whether a line holds an annotation. */
export function annotates(line: LineBox): boolean {
  return (
    line.atomics.some((placed) => RUBY_COLUMNS.has(placed.box)) ||
    line.texts.some((text) => EMPHASIS_MARKS.has(text))
  );
}

/** Whether a box's lines stack from their under side: `vertical-lr`'s, whose
 *  over side is at the right (`reflectFrame`). */
function stacksFromUnder(box: Box): boolean {
  return framed.any && reflects(box.style.writingMode) && inFrame(box);
}

/** The room a line leaves at the side the next line is on, for an
 *  annotation of that one. */
function roomAfter(line: LineBox, box: Box, fonts: FontsLike): number {
  const reach = reachOf(line, box, fonts);
  return Math.max(
    0,
    stacksFromUnder(box)
      ? reach.over - line.y
      : line.y + line.height - reach.under,
  );
}

function shift(line: LineBox, by: number): void {
  if (by === 0) return;
  line.y += by;
  for (const text of line.texts) text.drawY += by;
  for (const placed of line.atomics) placed.y += by;
}

/**
 * Move the lines of a block apart where an annotation of one would meet the
 * line before it, or the line after, and answer how tall that makes them,
 * which were `height`: an annotation past the last line takes what the
 * block's padding there does not hold. The first line's has what is above the block
 * (`roomAbove`). Neither takes room at an edge `text-box-trim` trims to the
 * text (WPT's text-box-trim-ruby-end-001). In the block's own coordinates,
 * before it is placed.
 */
export function spaceAnnotated(
  box: Box,
  lines: readonly LineBox[],
  height: number,
  fonts: FontsLike,
  bounds: (box: Box) => boolean,
  /** Whether what is after the block takes what hangs past its last line
   *  (`pastBreak`). */
  hangs = false,
  /** What an initial letter left over the first line. */
  lead = 0,
): number {
  ABOVE.delete(box);
  // a ruby's own parts reach past themselves, and its line makes the room
  if (box.parent && RUBY_COLUMNS.has(box.parent)) return height;
  const from = lines.findIndex(annotates);
  if (from < 0) return height;
  const flipped = stacksFromUnder(box);
  let moved = 0;
  /** What the line before reaches past its end, not yet made room for. */
  let past = 0;
  for (let i = from; i < lines.length; i += 1) {
    const line = lines[i];
    shift(line, moved);
    const has = annotates(line);
    if (!has && past === 0) continue;
    const reach = reachOf(line, box, fonts);
    const foot = line.y + line.height;
    const start = flipped ? reach.under - foot : line.y - reach.over;
    const starts = flipped ? reach.below : reach.above;
    const end = flipped ? line.y - reach.over : reach.under - foot;
    const ends = flipped ? reach.above : reach.below;
    let by = past;
    if (starts && start > 0) {
      const room =
        past > 0
          ? 0
          : i > 0
            ? roomAfter(lines[i - 1], box, fonts)
            : trimmed(box, false)
              ? Infinity
              : roomAbove(box, fonts, bounds) + lead;
      by += Math.max(0, start - room);
    } else if (past > 0) by -= Math.min(past, Math.max(0, -start));
    // to the 64th of a pixel, or the sums of ems leave a line a hair off
    // where the same line is without one
    by = Math.round(by * 64) / 64;
    shift(line, by);
    if (by > 0) LINE_GAPS.set(line, by);
    moved += by;
    past = ends ? Math.max(0, end) : 0;
  }
  const tall = height + moved;
  if (past === 0 || hangs || trimmed(box, true)) return tall;
  // below the last line there may be room already: what a `<br clear>` left
  const last = lines[lines.length - 1];
  return Math.max(tall, last.y + last.height + past - box.padBottom);
}

/** How far each line was moved down for an annotation (`spaceAnnotated`),
 *  which a break before the line drops as it does a margin. */
export const LINE_GAPS = new WeakMap<LineBox, number>();

/** What a line's annotations reach past its start and its end, which a
 *  column that starts or ends with it makes room for. */
export function pastLine(
  line: LineBox,
  box: Box,
  fonts: FontsLike,
): { start: number; end: number } | null {
  if (!annotates(line)) return null;
  const reach = reachOf(line, box, fonts);
  const over = reach.above ? Math.max(0, line.y - reach.over) : 0;
  const under = reach.below
    ? Math.max(0, reach.under - line.y - line.height)
    : 0;
  return stacksFromUnder(box)
    ? { start: under, end: over }
    : { start: over, end: under };
}

/**
 * The room above a block's first line for what is annotated on it: the
 * block's own padding, and past it the margin above the block and what the
 * last line of the block before it leaves, or where it is the first in a box
 * that box's padding and what is above it in turn. A border ends it, and so
 * does a formatting context, which keeps an annotation in as it does a
 * float.
 */
function roomAbove(
  box: Box,
  fonts: FontsLike,
  bounds: (box: Box) => boolean,
): number {
  if (box.borderTop > 0 || bounds(box)) return box.padTop;
  // what is read past a box is read of what is around it, which a layout
  // that keeps the box has to ask again (`aboveMoved`)
  let at = box;
  for (;;) {
    ABOVE.set(at, outside(at, fonts, bounds));
    const parent = at.parent;
    if (!parent || flowBefore(at)) break;
    if (parent.borderTop > 0 || bounds(parent)) break;
    at = parent;
  }
  return box.padTop + ABOVE.get(box)!;
}

/** The room above a box's border box (`roomAbove`). */
function outside(
  box: Box,
  fonts: FontsLike,
  bounds: (box: Box) => boolean,
): number {
  let at = box;
  /** The padding of the boxes it is the first of, past the margins there. */
  let room = 0;
  let positive = Math.max(0, at.marginTop);
  let negative = Math.min(0, at.marginTop);
  for (;;) {
    const parent = at.parent;
    const before = parent && flowBefore(at);
    if (before) {
      positive = Math.max(positive, before.marginBottom);
      negative = Math.min(negative, before.marginBottom);
      let left = 0;
      if (before.borderBottom > 0) left = 0;
      else if (before.lines?.length) {
        left = roomAfter(before.lines[before.lines.length - 1], before, fonts);
      } else if (!before.children.length && before.kind === 'block') {
        // an empty block hands on what is above it, where there is any
        const over = bounds(before) ? 0 : outside(before, fonts, bounds);
        left = over > 0 ? over + before.height : 0;
      }
      return Math.max(0, room + positive + negative + left);
    }
    if (!parent || parent.borderTop > 0 || bounds(parent)) {
      return Math.max(
        0,
        room + positive + negative + (parent ? parent.padTop : 0),
      );
    }
    if (parent.padTop > 0) {
      room += positive + negative + parent.padTop;
      positive = negative = 0;
    }
    at = parent;
    positive = Math.max(positive, at.marginTop);
    negative = Math.min(negative, at.marginTop);
  }
}

/** Whether `text-box-trim` trims a block's first line, or its last: its own,
 *  or that of a box it is the first or the last of. */
function trimmed(box: Box, end: boolean): boolean {
  for (let at: Box | null = box; at; at = at.parent) {
    const trim = at.style.textBoxTrim;
    if (trim === 'trim-both' || trim === (end ? 'trim-end' : 'trim-start')) {
      return true;
    }
    const siblings: Box[] | undefined = at.parent?.children;
    if (!siblings) return false;
    const from = siblings.indexOf(at);
    if (
      siblings.some(
        (b, i) => (end ? i > from : i < from) && !b.outOfFlow && !b.isFloat,
      )
    ) {
      return false;
    }
  }
  return false;
}

/** The box before another in the flow, a float and a positioned box passed
 *  over. */
function flowBefore(box: Box): Box | null {
  const children = box.parent!.children;
  // from where the last one asked of was: a page of ruby asks of each of its
  // paragraphs in turn
  let at = asked.parent === box.parent ? asked.at : 0;
  if (children[at] !== box) {
    at = children.indexOf(box, at);
    if (at < 0) at = children.indexOf(box);
  }
  asked.parent = box.parent;
  asked.at = Math.max(0, at);
  for (at -= 1; at >= 0; at -= 1) {
    const before = children[at];
    if (!before.outOfFlow && !before.isFloat) return before;
  }
  return null;
}

const asked: { parent: Box | null; at: number } = { parent: null, at: 0 };

/** What each box laid out by what is above it found there. */
const ABOVE = new WeakMap<Box, number>();

/** Whether a box was laid out by what is above it, which no layout of it
 *  alone says. */
export function readsAbove(box: Box): boolean {
  return ABOVE.has(box);
}

/** Whether what is above a box has moved since it was laid out by it, so
 *  that it is to be laid out again. */
export function aboveMoved(
  box: Box,
  fonts: FontsLike,
  bounds: (box: Box) => boolean,
): boolean {
  const was = ABOVE.get(box);
  return (
    was !== undefined && Math.abs(was - outside(box, fonts, bounds)) > 1e-6
  );
}
