// Per-run decoration, as functions over one laid-out line.
//
// This is the part of `<richtext>` that was never really about the element:
// ntk lets a span carry fields it does not understand and hands them back on
// the laid-out runs, and everything here reads those fields back and draws
// what they describe — a chip behind inline code, a terminal cell's
// background, a link's underline, a strikethrough, and the bands a selection
// covers.
//
// It lives in its own module because `<Html>` draws the same decorations
// against the same `TextRun` vocabulary while owning its own layout: it has
// laid a line out at a place of its own choosing and needs the decoration
// drawn *there*, not wherever the layout put it. So each function takes a
// line and an offset rather than a layout and a node, and `node.ts` is a loop
// over its own lines calling them.
import { codePointAtOffset, codeUnitOffsets } from '../internal/text.js';
import type { TextRun } from './node.js';

/** The 2d context slice a decoration needs. The mock backend has no
 *  `fillRect`, which is why every caller checks before drawing. */
export interface FillContext {
  fillStyle: unknown;
  save(): void;
  restore(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  /** A path, where the backend has one: a thick dotted rule's dots are
   *  round through these, and square without them. */
  beginPath?(): void;
  roundRect?(x: number, y: number, w: number, h: number, radii: number[]): void;
  fill?(): void;
  /** Many rectangles in one request, `x, y, w, h` each, where the backend
   *  has it: the pieces of an underline broken around glyphs. */
  fillRects?(rects: number[]): void;
}

export function canFill(ctx: unknown): ctx is FillContext {
  return typeof (ctx as Partial<FillContext> | null)?.fillRect === 'function';
}

/**
 * One run of one laid-out line, as much of it as decoration reads.
 *
 * `span` and `run` are what ntk's layout hands back and what every
 * decoration is read from: the span the run came from, markers and all, and
 * the face it was shaped with. Both are optional because an engine may
 * report only a run's geometry — `{ x, width, start, end }` — as react-x11's
 * Windows engine does and its Cocoa engine did before 2.22.8, and a paint
 * that assumed the rest threw on the first paragraph on macOS. A run without its span has no decoration to draw; a run without
 * its face takes its vertical extent from the line, which both engines
 * report.
 */
export interface LaidRun {
  x: number;
  width: number;
  /** Extent within the laid-out text, in **code units** (ntk's vocabulary). */
  start: number;
  end: number;
  /** The hyphen a line shows where it wraps at a soft one: of no extent, at
   *  the line's end. */
  hyphen?: boolean;
  span?: TextRun;
  run?: {
    font: { metrics(size: number): { ascent: number; descent: number } };
    size: number;
    direction?: 'ltr' | 'rtl';
  };
}

/** One laid-out line, as much of it as decoration reads. */
export interface LaidLine {
  x: number;
  y: number;
  height: number;
  baseline: number;
  /** The tallest face on the line, above and below `baseline`. Both engines
   *  report them; they stand in for a run's own metrics when the engine did
   *  not hand the run's face back. */
  ascent?: number;
  descent?: number;
  start: number;
  end: number;
  runs: LaidRun[];
}

/** What a caret query needs — a layout, narrowed to the one method. */
export interface CaretSource {
  caretPosition(index: number): {
    x: number;
    y: number;
    height: number;
    line: number;
  };
}

/**
 * The vertical extent of a run's ink, above and below the baseline: the
 * run's own face when the engine handed it back, otherwise the line's.
 */
function inkExtent(
  r: LaidRun,
  line: LaidLine,
): { ascent: number; descent: number } {
  if (r.run) return r.run.font.metrics(r.run.size);
  return {
    ascent: line.ascent ?? line.baseline - line.y,
    descent: line.descent ?? line.y + line.height - line.baseline,
  };
}

let warnedSpanless = false;

/**
 * Say so, once, when a laid-out run arrives without the span it came from:
 * every decoration is read off that span, so none will be drawn, and a
 * document that suddenly has no code chips or link underlines should not be
 * a mystery. react-x11's Windows engine does this, and its Cocoa engine did
 * before 2.22.8.
 *
 * `process` and `console` come off `globalThis` because `src/` compiles
 * with `types: []` — a Node global that wandered in would fail the build
 * rather than become an implicit `@types/node` dependency.
 */
function warnSpanless(): void {
  if (warnedSpanless) return;
  warnedSpanless = true;
  const g = globalThis as {
    process?: { env?: Record<string, string | undefined> };
    console?: { warn(message: string): void };
  };
  if (g.process?.env?.NODE_ENV === 'production') return;
  g.console?.warn(
    '@react-x11/components: the text engine handed back laid-out runs ' +
      'without their spans, so run decorations (backgrounds, underlines, ' +
      "strikethrough) and inline link hit-testing are off. react-x11's " +
      'Windows text engine does this, as its Cocoa engine did before ' +
      "2.22.8; ntk's does not.",
  );
}

/**
 * The fills that sit **under** the glyphs: the inline-code chip, a
 * terminal's cell backgrounds, a highlighted `<span>`.
 *
 * `dx`/`dy` translate the line's own coordinates into the target space, so a
 * caller that placed this line itself passes where it placed it. `scale` is
 * the display scale: the chip's two-pixel inset is a logical length that
 * never passes through a style, and grows with it.
 *
 * A chip is filled a stretch at a time and not a run, as a rule is
 * (`paintRunRules`): a layout hands back a run a word, and a chip padded
 * past each one overlapped its neighbour by twice the pad, which under a
 * translucent fill is a darker band at every space of `npm run dev`
 * (#763). Runs that touch and fill the same colour share one chip, padded
 * at its two ends, as tall as the tallest face in it.
 */
export function paintRunBackgrounds(
  ctx: FillContext,
  line: LaidLine,
  dx: number,
  dy: number,
  scale = 1,
): void {
  const inset = Math.round(2 * scale);
  // the chip being gathered: its fill, its ends and its ink's extent
  let chip: string | null = null;
  let from = 0;
  let to = 0;
  let ascent = 0;
  let descent = 0;
  const fillChip = (): void => {
    if (chip === null) return;
    ctx.fillStyle = chip;
    ctx.fillRect(
      Math.round(dx + line.x + from - inset),
      Math.round(dy + line.baseline - ascent),
      Math.ceil(to - from + inset * 2),
      Math.ceil(ascent + descent),
    );
    chip = null;
  };
  for (const r of line.runs) {
    const span = r.span;
    if (!span) {
      warnSpanless();
      continue;
    }
    const bg = span.bg;
    if (!bg) continue;
    if (span.bgFill === 'line') {
      // painted in the order the runs come, so a chip before it goes first
      fillChip();
      ctx.fillStyle = bg;
      // Both edges are rounded from absolute positions rather than the left
      // being rounded and the width ceiled, so two adjacent runs agree on the
      // pixel between them: no seam, and no overlap either.
      const left = Math.round(dx + line.x + r.x);
      const right = Math.round(dx + line.x + r.x + r.width);
      ctx.fillRect(
        left,
        Math.round(dy + line.y),
        Math.max(0, right - left),
        Math.ceil(line.height),
      );
      continue;
    }
    const m = inkExtent(r, line);
    const end = r.x + r.width;
    if (
      chip === bg &&
      // on either side: a right-to-left stretch's runs come last first
      (Math.abs(r.x - to) <= 0.5 || Math.abs(end - from) <= 0.5)
    ) {
      from = Math.min(from, r.x);
      to = Math.max(to, end);
      ascent = Math.max(ascent, m.ascent);
      descent = Math.max(descent, m.descent);
      continue;
    }
    fillChip();
    chip = bg;
    from = r.x;
    to = end;
    ascent = m.ascent;
    descent = m.descent;
  }
  fillChip();
}

/** The rules drawn with a run: its underline and its strikethrough. A rule
 *  is one logical pixel thick — `scale` device pixels, so a link on a 2x
 *  panel is underlined as heavily as on a 1x one, not with a hairline —
 *  and an underline two below the baseline, where the run sets neither
 *  (`underlineThickness`, `underlineOffset`, in device pixels by now). A
 *  line through is a logical pixel as well where the run names no
 *  `strikeThickness`, and is drawn where its face puts it (`strikeTop`).
 *  `rules` picks a pass: CSS draws an underline under the glyphs and a
 *  line through over them (CSS 2.1 Appendix E), which is two passes around
 *  the glyphs'; drawn in one, both go over.
 *
 *  A rule is drawn a stretch at a time and not a run: a layout hands
 *  back a run a word, and a pattern begun again under each — dots spread
 *  from one end of their rule to the other, above all — is a pattern with
 *  a seam at every space. Runs that touch and draw the same rule share
 *  one. */
export function paintRunRules(
  ctx: FillContext,
  line: LaidLine,
  dx: number,
  dy: number,
  scale = 1,
  rules: 'under' | 'over' | 'all' = 'all',
  /** Who draws each run's rule and how far in a stretch of it is drawn,
   *  where an element says (`text-decoration-inset`); none for all of it. */
  insets?: RuleInsets,
  /** Where an underline leaves out the glyphs it would cross
   *  (`text-decoration-skip-ink`); none to draw it unbroken. */
  inkGaps?: InkGaps,
): void {
  const t = ruleThickness(scale);
  if (rules !== 'over') {
    // the stretch being gathered: the span whose rule it is, and its ends;
    // and, where insets are asked, whose rule it is and its logical ends
    let ruled: TextRun | null = null;
    let from = 0;
    let to = 0;
    let owner: unknown = null;
    let first: LaidRun | null = null;
    let last: LaidRun | null = null;
    const flush = (): void => {
      if (!ruled) return;
      let [a, b] = [from, to];
      if (insets && first && last) {
        const thick = ruled.underlineThickness ?? t;
        [a, b] = insetStretch(insets, first, last, a, b, 'under', thick);
      }
      if (b <= a) return;
      const gaps =
        first &&
        last &&
        inkGaps?.(
          line.baseline + (ruled.underlineOffset ?? 2 * t),
          ruled.underlineThickness === undefined
            ? t
            : Math.max(1, Math.round(ruled.underlineThickness)),
          first,
          last,
          ruled.underlineStyle,
        );
      if (!gaps?.length) {
        stretchRule(ctx, ruled, line, dx + a, dx + b, dy, t);
        return;
      }
      // the pieces between the gaps, which are where the layout has them:
      // gathered and sent as one request where the context takes a list,
      // as a word with descenders is a rule of several pieces, and a page
      // of links many such words (a dotted rule's dots may be a path)
      const rects: number[] = [];
      const into: FillContext =
        ctx.fillRects && ruled.underlineStyle !== 'dotted'
          ? {
              fillStyle: null,
              save() {},
              restore() {},
              fillRect: (x, y, w, h) => {
                rects.push(x, y, w, h);
              },
            }
          : ctx;
      let at = line.x + a;
      const end = line.x + b;
      for (let k = 0; k < gaps.length && at < end; k += 2) {
        if (gaps[k + 1] <= at) continue;
        if (gaps[k] >= end) break;
        if (gaps[k] > at) {
          stretchRule(
            into,
            ruled,
            line,
            dx + at - line.x,
            dx + gaps[k] - line.x,
            dy,
            t,
          );
        }
        at = Math.max(at, gaps[k + 1]);
      }
      if (at < end) {
        stretchRule(into, ruled, line, dx + at - line.x, dx + b, dy, t);
      }
      if (into !== ctx && rects.length) {
        ctx.fillStyle = ruled.underline;
        ctx.fillRects!(rects);
      }
    };
    for (const r of line.runs) {
      const span = r.span;
      if (!span?.underline) continue;
      const end = r.x + r.width;
      const who = insets ? insets.owner(r, 'under') : null;
      if (
        ruled &&
        // on either side: a right-to-left stretch's runs come last first
        (Math.abs(r.x - to) <= 0.5 || Math.abs(end - from) <= 0.5) &&
        sameRule(ruled, span) &&
        who === owner
      ) {
        from = Math.min(from, r.x);
        to = Math.max(to, end);
        if (first && r.start < first.start) first = r;
        if (last && r.end > last.end) last = r;
        continue;
      }
      flush();
      ruled = span;
      from = r.x;
      to = end;
      owner = who;
      first = r;
      last = r;
    }
    flush();
    // an overline goes under the glyphs as an underline does
    paintOverlines(ctx, line, dx, dy, t, insets, inkGaps);
  }
  if (rules === 'under') return;
  // A line through, gathered the same way, and ended as well where the
  // font size changes: it is drawn across each size where that size has
  // it (`strikeTop`). The faces of one size are one stretch, at the height
  // they have it between them — a word the face has no glyphs for is set
  // in another, and the rule does not step for it.
  let struck: TextRun | null = null;
  let size: number | undefined;
  let from = 0;
  let to = 0;
  // the stretch's ascent: its first run's, and its runs' by how much of
  // the stretch each sets, which is read only where they are not all the
  // first's
  let ascent = 0;
  let summed = 0;
  let widths = 0;
  let mixed = false;
  let owner: unknown = null;
  let first: LaidRun | null = null;
  let last: LaidRun | null = null;
  const flush = (): void => {
    if (!struck) return;
    const mean = mixed && widths > 0 ? summed / widths : ascent;
    let [a, b] = [from, to];
    if (insets && first && last) {
      const thick = strikeThickness(struck, t);
      [a, b] = insetStretch(insets, first, last, a, b, 'strike', thick);
    }
    if (b > a) strikeRule(ctx, struck, line, dx + a, dx + b, dy, mean, t);
  };
  for (const r of line.runs) {
    const span = r.span;
    if (!span?.strike) continue;
    const own = inkExtent(r, line).ascent;
    const end = r.x + r.width;
    const who = insets ? insets.owner(r, 'strike') : null;
    if (
      struck &&
      r.run?.size === size &&
      (Math.abs(r.x - to) <= 0.5 || Math.abs(end - from) <= 0.5) &&
      sameStrike(struck, span) &&
      who === owner
    ) {
      from = Math.min(from, r.x);
      to = Math.max(to, end);
      summed += own * r.width;
      widths += r.width;
      if (own !== ascent) mixed = true;
      if (first && r.start < first.start) first = r;
      if (last && r.end > last.end) last = r;
      continue;
    }
    flush();
    struck = span;
    size = r.run?.size;
    from = r.x;
    to = end;
    ascent = own;
    summed = own * r.width;
    widths = r.width;
    mixed = false;
    owner = who;
    first = r;
    last = r;
  }
  flush();
}

/**
 * Where an underline whose top is `top` down a layout and `thickness` thick
 * leaves the glyphs it would cross out (`text-decoration-skip-ink`): the
 * stretches across the layout it is not drawn in, sorted, a start and an
 * end each, in the layout's own coordinates. Null to draw it unbroken.
 */
export type InkGaps = (
  top: number,
  thickness: number,
  /** The stretch's first and last runs by their place in the text, whose
   *  element says whether its underline leaves ink out at all. */
  first: LaidRun,
  last: LaidRun,
  /** The rule's style: dots and dashes are a stroke, whose band is not
   *  quite a solid rule's. */
  style?: TextRun['underlineStyle'],
) => readonly number[] | null;

/**
 * Who draws a run's rule, and how far in a stretch of it is drawn, as a
 * document says (`text-decoration-inset`, CSS Text Decoration 4, 2.6):
 * what `<Html>` hands `paintRunRules`, which ends a stretch where the
 * element whose rule it is changes, so two elements side by side are two
 * rules each inset at its own ends.
 */
export interface RuleInsets {
  /** The element whose underline, overline or line through a run's is. */
  owner(r: LaidRun, rule: RuleKind): unknown;
  /** How far in from its logical start and end a stretch's rule is drawn,
   *  its first and last runs by their place in the text, `width` across
   *  and its rule `thickness` thick; null for all of it. */
  inset(
    first: LaidRun,
    last: LaidRun,
    width: number,
    rule: RuleKind,
    thickness: number,
  ): readonly [number, number] | null;
}

/** Which of a run's rules: its underline, its overline or its line
 *  through. */
export type RuleKind = 'under' | 'over' | 'strike';

/** A stretch's ends, `from` and `to`, each moved in by its inset: its
 *  logical start on the right where it reads right to left. */
function insetStretch(
  insets: RuleInsets,
  first: LaidRun,
  last: LaidRun,
  from: number,
  to: number,
  rule: RuleKind,
  thickness: number,
): [number, number] {
  const got = insets.inset(first, last, to - from, rule, thickness);
  if (!got) return [from, to];
  const [start, end] = got;
  const rtl =
    first === last ? first.run?.direction === 'rtl' : first.x > last.x;
  return rtl ? [from + end, to - start] : [from + start, to - end];
}

/** How wide a rule from the whole pixel `left` is that ends at `right`: to
 *  the nearest one, as it starts on the nearest and as a box's edges are
 *  drawn. Out to the next, a rule `text-decoration-inset` ends inside its
 *  text was a pixel longer than the box it is as wide as (WPT's
 *  text-decoration-inset-003 and -008). */
function acrossTo(right: number, left: number): number {
  return Math.max(1, Math.round(right) - left);
}

/** The underline of a stretch of a line, from `from` to `to` of it, as
 *  `span` has it; `t` is the thickness of a rule that names none. */
function stretchRule(
  ctx: FillContext,
  span: TextRun,
  line: LaidLine,
  from: number,
  to: number,
  dy: number,
  t: number,
): void {
  const left = Math.round(line.x + from);
  ctx.fillStyle = span.underline;
  underlineRule(
    ctx,
    left,
    Math.round(dy + line.baseline + (span.underlineOffset ?? 2 * t)),
    acrossTo(line.x + to, left),
    span.underlineStyle ?? 'single',
    span.underlineThickness === undefined
      ? t
      : Math.max(1, Math.round(span.underlineThickness)),
    t,
  );
}

/** How thick a run's line through is: what it says, on whole pixels, or
 *  `t`, a rule's own thickness. */
function strikeThickness(span: TextRun, t: number): number {
  return span.strikeThickness === undefined
    ? t
    : Math.max(1, Math.round(span.strikeThickness));
}

/**
 * Where the top of a line through is, across text whose faces' ascent is
 * `ascent`. Through the middle of the letters with no ascender, which a
 * face does not say the height of in a way both text engines report: a
 * third of its ascent above the baseline, where Blink has it, and the
 * rule's middle there, so that a thick one grows both ways from where a
 * thin one is. The ascent is the text's own, and not that of the font the
 * rule was set in: a line through is worked out again across text of
 * another font size, from the metrics of the fonts that size is set in,
 * so that the text is still crossed out (CSS Text Decoration 4, 2.5), and
 * is not held to the one position an underline is (2.9). Blink measures
 * the ascent of the font the rule was set in from the top of the text it
 * crosses, which puts it near the top of larger text and under smaller.
 * The curl is two levels and straddles the middle; a double rule's first
 * line is the single one's, and its second under it, as Blink draws it.
 *
 * A run that names no thickness keeps the pixel it always had: the rule's
 * top 38% of the ascent up, which at a text size is the same place, and a
 * pixel off it at some.
 */
function strikeTop(
  line: LaidLine,
  dy: number,
  span: TextRun,
  ascent: number,
  t: number,
): number {
  if (span.strikeThickness === undefined) {
    return Math.round(dy + line.baseline - ascent * 0.38);
  }
  const thick = strikeThickness(span, t);
  return Math.round(
    dy +
      line.baseline -
      ascent / 3 -
      (span.strikeStyle === 'curly' ? thick : thick / 2),
  );
}

/** The line through a stretch of a line, from `from` to `to` of it, as
 *  `span` has it, over faces whose ascent is `ascent`. */
function strikeRule(
  ctx: FillContext,
  span: TextRun,
  line: LaidLine,
  from: number,
  to: number,
  dy: number,
  ascent: number,
  t: number,
): void {
  const left = Math.round(line.x + from);
  ctx.fillStyle = span.strike;
  underlineRule(
    ctx,
    left,
    strikeTop(line, dy, span, ascent, t),
    acrossTo(line.x + to, left),
    span.strikeStyle ?? 'single',
    strikeThickness(span, t),
    t,
  );
}

/**
 * The overlines of a line (CSS Text Decoration 3, 2.1), gathered as a line
 * through is: the runs that touch and draw the same rule share a stretch,
 * ended where the font size changes. Each is drawn with its bottom at the
 * top of its faces' ascent, and grows up from there, away from the glyphs,
 * as a thick underline grows down (WPT's text-decoration-thickness-overline
 * -001); a double rule's second line, and a curl's lower level, are under
 * its first, by that much higher.
 */
function paintOverlines(
  ctx: FillContext,
  line: LaidLine,
  dx: number,
  dy: number,
  t: number,
  insets?: RuleInsets,
  inkGaps?: InkGaps,
): void {
  let ruled: TextRun | null = null;
  let size: number | undefined;
  let from = 0;
  let to = 0;
  let ascent = 0;
  let owner: unknown = null;
  let first: LaidRun | null = null;
  let last: LaidRun | null = null;
  const flush = (): void => {
    if (!ruled) return;
    const thick = overlineThickness(ruled, t);
    let [a, b] = [from, to];
    if (insets && first && last) {
      [a, b] = insetStretch(insets, first, last, a, b, 'over', thick);
    }
    if (b <= a) return;
    const style = ruled.overlineStyle ?? 'single';
    const tall =
      style === 'double'
        ? 2 * thick + t
        : style === 'curly'
          ? 2 * thick
          : thick;
    const top = Math.round(dy + line.baseline - ascent) - tall;
    ctx.fillStyle = ruled.overline;
    const gaps =
      first && last
        ? inkGaps?.(top - dy, tall, first, last, ruled.overlineStyle)
        : null;
    let at = line.x + a;
    const end = line.x + b;
    const piece = (left: number, right: number): void => {
      const x = Math.round(dx + left);
      underlineRule(ctx, x, top, acrossTo(dx + right, x), style, thick, t);
    };
    for (let k = 0; gaps && k < gaps.length && at < end; k += 2) {
      if (gaps[k + 1] <= at) continue;
      if (gaps[k] >= end) break;
      if (gaps[k] > at) piece(at, gaps[k]);
      at = Math.max(at, gaps[k + 1]);
    }
    if (at < end) piece(at, end);
  };
  for (const r of line.runs) {
    const span = r.span;
    if (!span?.overline) continue;
    const end = r.x + r.width;
    const who = insets ? insets.owner(r, 'over') : null;
    if (
      ruled &&
      r.run?.size === size &&
      (Math.abs(r.x - to) <= 0.5 || Math.abs(end - from) <= 0.5) &&
      sameOverline(ruled, span) &&
      who === owner
    ) {
      from = Math.min(from, r.x);
      to = Math.max(to, end);
      if (first && r.start < first.start) first = r;
      if (last && r.end > last.end) last = r;
      continue;
    }
    flush();
    ruled = span;
    size = r.run?.size;
    from = r.x;
    to = end;
    ascent = span.overlineAscent ?? inkExtent(r, line).ascent;
    owner = who;
    first = r;
    last = r;
  }
  flush();
}

/** How thick a run's overline is: what it says, on whole pixels, or `t`,
 *  a rule's own thickness. */
function overlineThickness(span: TextRun, t: number): number {
  return span.overlineThickness === undefined
    ? t
    : Math.max(1, Math.round(span.overlineThickness));
}

/** Whether two spans are overlined with one rule: the same ink, style and
 *  thickness. */
function sameOverline(a: TextRun, b: TextRun): boolean {
  return (
    a === b ||
    (a.overline === b.overline &&
      a.overlineStyle === b.overlineStyle &&
      a.overlineThickness === b.overlineThickness &&
      a.overlineAscent === b.overlineAscent)
  );
}

/** Whether two spans are struck through with one rule: the same ink, style
 *  and thickness. Where it is drawn is their faces' to say (`strikeTop`). */
function sameStrike(a: TextRun, b: TextRun): boolean {
  return (
    a === b ||
    (a.strike === b.strike &&
      a.strikeStyle === b.strikeStyle &&
      a.strikeThickness === b.strikeThickness)
  );
}

/** Whether two spans are underlined with one rule: the same ink, style,
 *  place and thickness. */
function sameRule(a: TextRun, b: TextRun): boolean {
  return (
    a === b ||
    (a.underline === b.underline &&
      a.underlineStyle === b.underlineStyle &&
      a.underlineOffset === b.underlineOffset &&
      a.underlineThickness === b.underlineThickness)
  );
}

/** One logical pixel on the device grid, never less than one device pixel. */
function ruleThickness(scale: number): number {
  return Math.max(1, Math.round(scale));
}

/**
 * The rule under a run, or through it, in one of SGR 4's five styles.
 *
 * All five are built from rectangles `t` pixels thick — one logical pixel —
 * rather than a stroked path: the mock backend has no path API, and a
 * hairline stroke on a text baseline is not worth an antialiased path even
 * where there is one. The curl is a two-level square wave — at a text size
 * it reads as a squiggle, which is the entire job. The dot pitch and the
 * dash length scale with the thickness (`dashedRule`), so the pattern is
 * the pattern at any display scale. The one path is a thick dotted rule's
 * (`dottedRule`): a square is a dot only while it is too small to be seen
 * as a square.
 *
 * `gap` is what parts the two lines of a double rule: a logical pixel
 * however thick they are, as Blink parts them, which for a rule of that
 * thickness is the thickness between them it always was.
 */
export function underlineRule(
  ctx: FillContext,
  x: number,
  y: number,
  width: number,
  style: NonNullable<TextRun['underlineStyle']>,
  t = 1,
  gap = t,
): void {
  switch (style) {
    case 'double':
      ctx.fillRect(x, y, width, t);
      ctx.fillRect(x, y + t + gap, width, t);
      return;
    case 'dotted':
      dottedRule(ctx, x, y, width, t);
      return;
    case 'dashed':
      dashedRule(ctx, x, y, width, t);
      return;
    case 'curly':
      for (let i = 0; i < width; i += 2 * t) {
        ctx.fillRect(
          x + i,
          y + (i % (4 * t) === 0 ? 0 : t),
          Math.min(2 * t, width - i),
          t,
        );
      }
      return;
    default:
      ctx.fillRect(x, y, width, t);
      return;
  }
}

/** The thickness a dashed rule's dashes stop being the long ones of a thin
 *  rule at. */
const THIN_DASHES = 3;

/**
 * A dashed rule, its dashes the lengths Blink's are: three times the rule's
 * thickness and two apart while it is thin, where a shorter dash reads as
 * a dot and a nearer one as no gap, and twice and one from three pixels up.
 * The first dash starts the rule and the last ends it, with as many between
 * as leave the gaps nearest that: a rule that stopped where its length ran
 * out ended on a sliver of a dash, or on nothing. One with room for two
 * dashes and less than their gap is two, scaled to fit, and one too short
 * for two is a line.
 */
function dashedRule(
  ctx: FillContext,
  x: number,
  y: number,
  width: number,
  t: number,
): void {
  const thin = t < THIN_DASHES;
  const dash = t * (thin ? 3 : 2);
  const gap = t * (thin ? 2 : 1);
  if (width <= 2 * dash) {
    ctx.fillRect(x, y, width, t);
    return;
  }
  if (width <= 2 * dash + gap) {
    const each = Math.round((dash * width) / (2 * dash + gap));
    ctx.fillRect(x, y, each, t);
    ctx.fillRect(x + width - each, y, each, t);
    return;
  }
  // the fewest dashes that gap fits between, and one more: whichever
  // count's gap is nearer it
  const few = Math.floor((width + gap) / (dash + gap));
  const wide = (width - few * dash) / (few - 1);
  const narrow = (width - (few + 1) * dash) / few;
  const count =
    narrow <= 0 || Math.abs(wide - gap) < Math.abs(narrow - gap)
      ? few
      : few + 1;
  const pitch = (width - dash) / (count - 1);
  for (let i = 0; i < count; i += 1) {
    ctx.fillRect(x + Math.round(i * pitch), y, dash, t);
  }
}

/** The thickest a dotted rule's dots are squares at: past it a square
 *  reads as one. Where Blink's dotted stroke turns its caps round. */
const SQUARE_DOTS = 3;

/**
 * A dotted rule: squares a thickness apart while it is thin, and round dots
 * once it is thick enough for the shape to show — under a title, where the
 * thickness follows the font size. The round ones are spread over the
 * width, the first at its start and the last at its end, as many as leave
 * the gap between two nearest to a dot's own width; a rule with room for
 * fewer than two is one dot. A context with no path draws the squares.
 */
function dottedRule(
  ctx: FillContext,
  x: number,
  y: number,
  width: number,
  t: number,
): void {
  if (t <= SQUARE_DOTS || !ctx.beginPath || !ctx.roundRect || !ctx.fill) {
    for (let i = 0; i < width; i += 2 * t) {
      ctx.fillRect(x + i, y, Math.min(t, width - i), t);
    }
    return;
  }
  // the fewest dots a gap of their own width fits, and one more: whichever
  // count's gap is nearer that width
  const few = Math.max(1, Math.floor((width + t) / (2 * t)));
  const wide = few > 1 ? (width - few * t) / (few - 1) : Infinity;
  const narrow = (width - (few + 1) * t) / few;
  const count =
    narrow <= 0 || Math.abs(wide - t) < Math.abs(narrow - t) ? few : few + 1;
  const pitch = count > 1 ? (width - t) / (count - 1) : 0;
  for (let i = 0; i < count; i += 1) {
    // a path a dot: ntk knows a path that is one `roundRect` and fills it
    // from its corners, where a path of them all is rasterized whole
    ctx.beginPath();
    ctx.roundRect(x + i * pitch, y, t, t, [t / 2]);
    ctx.fill();
  }
}

/** A selected empty line still shows as a sliver, so a selection spanning a
 *  blank line does not appear to skip it. Core's own width for the same. */
export const EMPTY_LINE_BAND = 4;

/**
 * The horizontal stretches of one line that a range `[from, to)` — in **code
 * units** of the laid-out text — covers.
 *
 * More than one on a line that changes direction, because a selection is
 * contiguous in *logical* order while a line is laid out in *visual* order: a
 * range crossing from Latin into Arabic covers two disjoint stretches of
 * pixels, and a single rectangle drawn between the two caret positions paints
 * over text nobody selected. So this walks the line's runs and intersects
 * each with the range rather than interpolating between carets.
 *
 * Core's `<text>` does the same thing with the same code (react-x11#291's
 * `rangeBands`), which is not on its exports map; when it is, delete this.
 */
export function lineBands(
  layout: CaretSource,
  line: LaidLine,
  offsets: number[],
  from: number,
  to: number,
): { x: number; width: number }[] {
  const spans: [number, number][] = [];
  for (const positioned of line.runs) {
    // the hyphen a line shows where it wraps at a soft hyphen stands for the
    // soft hyphen, which no run holds: at the end of what the runs do
    if (positioned.hyphen) {
      if (from <= positioned.start && to > positioned.start) {
        const x = line.x + positioned.x;
        spans.push([x, x + positioned.width]);
      }
      continue;
    }
    const a = Math.max(from, positioned.start);
    const b = Math.min(to, positioned.end);
    if (b <= a) continue;
    const rtl = positioned.run?.direction === 'rtl';
    const near = line.x + positioned.x;
    const far = near + positioned.width;
    // a boundary at the run's own logical edge is that edge — which side of
    // the pixels it is on is what the run's direction decides
    const edgeAt = (cu: number, logicalStart: boolean): number => {
      if (logicalStart ? cu <= positioned.start : cu >= positioned.end) {
        return rtl === logicalStart ? far : near;
      }
      return layout.caretPosition(codePointAtOffset(offsets, cu)).x;
    };
    const x1 = edgeAt(a, true);
    const x2 = edgeAt(b, false);
    spans.push([Math.min(x1, x2), Math.max(x1, x2)]);
  }
  if (!spans.length) {
    return from < line.end && to > line.start
      ? [{ x: line.x, width: EMPTY_LINE_BAND }]
      : [];
  }
  // Runs also split at every style span, so an ordinary line with a bold word
  // in it is three rectangles that touch. Merging keeps the common case at
  // one per line.
  spans.sort((p, q) => p[0] - q[0]);
  const out: { x: number; width: number }[] = [];
  let [left, right] = spans[0];
  for (let i = 1; i <= spans.length; i += 1) {
    const next = spans[i];
    if (next && next[0] <= right + 0.5) {
      right = Math.max(right, next[1]);
      continue;
    }
    if (right > left) out.push({ x: left, width: right - left });
    if (next) [left, right] = next;
  }
  return out;
}

export { codePointAtOffset, codeUnitOffsets };
