// Inline layout: text, and the atomic things that sit in the middle of it.
//
// The whole file turns on one decision — **how many times ntk's `TextLayout`
// is called per paragraph** — because that is where a document's first paint
// is won or lost.
//
// `TextLayout` does the expensive and difficult half already: UAX#14 break
// opportunities, OpenType shaping with a memo per inter-break segment, font
// fallback, bidi, and per-line UAX#9 reordering. Calling it **once** for a
// whole inline formatting context is therefore both the fastest and the most
// correct thing this can do, and it is what the common case does: a
// paragraph, a heading, a list item's line, a table cell.
//
// Two things break that. An **atomic** in the middle of the text — an image,
// an inline-block, a form control — which the text layout knows nothing
// about; and a **float**, which makes the available width differ line by
// line while `TextLayout` takes one `maxWidth`. Either drops this into a
// line-at-a-time loop that re-lays the remaining text per line. That loop is
// quadratic, and that is fine, because it *leaves* itself the moment nothing
// ahead can vary the width again: the tail of a long paragraph beside a
// floated image is one call, not one per line.
//
// The runs handed to `TextLayout` are richtext's `TextRun`s, and that is
// deliberate rather than incidental: ntk lets unknown span fields ride along
// and hands them back on the laid-out runs, so the decoration a `<span>`
// carries reaches paint on the same object the glyphs did — which is exactly
// the trick `<richtext>` is built on, and it is why paint reuses richtext's
// decoration pass unchanged instead of reimplementing it. What a run does
// *not* carry is its element: a layout outlives the parse it was made for
// (`TextLayoutCache`), so the element under a run is found from its text's
// place in the document (`LineText.spans`) instead.

import { codePointAtOffset, codeUnitOffsets } from '../../internal/text.js';
import type { TextRun } from '../../richtext/index.js';
import { autospaceFlags } from '../css/autospace.js';
import { OWN_COLOR, ownColors } from '../css/style.js';
import { fadeColor } from '../css/color.js';
import type {
  AlignmentBaseline,
  BoxShadow,
  ComputedStyle,
  FontPalette,
} from '../css/style.js';
import {
  drawnShadows,
  CONTAIN_LAYOUT,
  copyStyle,
  holdsItems,
  INLINE_BEFORE_ABSOLUTE,
  masked,
  scrolls,
  scrollsAlong,
  setsUpright,
  THICKNESS_FROM_FONT,
  undecorated,
  lineEdgeOf,
  onBaseline,
} from '../css/style.js';
import { fileBaselines } from '../font-baselines.js';
import type { BaseFace, FileBaselines } from '../font-baselines.js';
import {
  AUTO,
  inkColor,
  isTransparent,
  parseColor,
  resolve,
  splitCommas,
} from '../css/values.js';
import { passiveValue } from '../css/passive-properties.js';
import {
  type Hyphenator,
  type HyphenLimits,
  hyphenatorFor,
  hyphenLimits,
  hyphenPlaces,
} from './hyphenation.js';
import { overEdge, underEdge } from '../css/text-box.js';
import { verticalMode as vertical } from '../css/style.js';
import { HIDDEN_FAMILY, slantOf } from '../fonts.js';
import {
  metricDeltaOf,
  unitsPerEmOf,
  verticalAdvanceOf,
} from '../font-tables.js';
import { bidiJs, embeddingLevelsOf } from '../direction.js';
import { settledLevels, settledText } from './settled.js';
import type { SettledText } from './settled.js';
import { isInputButton, tagOf } from '../dom.js';
import type { Element } from '../dom.js';
import {
  containmentApplies,
  BOX_RAISES,
  BREAKS_AT_END,
  CLAMPED,
  COLUMN_BOXES,
  COLUMN_PIECES,
  COLUMN_ROWS,
  columned,
  CONTROL_BASELINES,
  GRID_TRACKS,
  layerMarks,
  LINE_BOX_RAISES,
  PADDED_FACES,
  FIT_FACTORS,
  RUBY_COLUMNS,
  groupFades,
  annotated,
  laidApart,
  letteredAfter,
  SHADOWED_TEXT,
  STROKED_TEXT,
  SHIFTED_LINES,
  TEXT_RAISES,
  textFade,
  TEXT_SHIFTS,
  transformInPlace,
} from './boxes.js';
import type {
  AtomicPlacement,
  Box,
  EdgePlacement,
  FirstLineStyler,
  InlineDecoration,
  LineBox,
  LineText,
  TextLayoutLike,
} from './boxes.js';
import type { FloatContext } from './floats.js';
import {
  uprightGlyphOf,
  uprightCells,
  FRAMES,
  awaitsReflection,
  framed,
  inFrame,
  liftOf,
  setHyphenGlyphs,
  setUpright,
  uprightInMixed,
} from './writing.js';
import { onRowBaseline } from './table.js';
import { tableGrid } from './grid.js';
import { endsShort, prettyBreaks, shortLine, spacedWords } from './pretty.js';
import {
  CJK_HYPHENS,
  DICTIONARY_LETTERS,
  LOOSE_CJK,
  SMALL_KANA,
  breakOpportunities,
  engineBreaks,
  movesBreaks,
  CHINESE_QUOTE,
} from './word-break.js';
import { WRAP_INSIDE } from './wrap-inside.js';
import { JAPANESE } from './phrases.js';
import { LineBreaker } from 'linebreak';
import { languageOf } from '../css/cascade.js';
import { emBoxOf } from './annotations.js';
import { sizedFor } from './cache.js';
import { openTypeLanguage } from './opentype-language.js';
import {
  spacesItself,
  TrimClass,
  trimClass,
  trimLanguage,
  trimsAdjacent,
  trimsAfter,
  trimsBefore,
  withFeature,
} from './spacing-trim.js';
import type { TrimLanguage } from './spacing-trim.js';
import { MATH_BASELINES, mathml } from './math-boxes.js';
import { MIN_CONTENT_PROBE, quirkHeights } from './block.js';
import { legendPlacedIn, renderedLegend } from './fieldset.js';
import type { BreakAt, BreakRule } from './word-break.js';
import type { PrettySetting } from './pretty.js';

/** How a paragraph's lines are fitted to their width, and measured: as a
 *  browser fits them (`FontsLike`'s `fit`). */
const PARAGRAPH_FIT = 'items' as const;

/** How far past the room a line's content may reach and still fit it: a
 *  64th of a pixel, the epsilon Blink's line breaker adds to the width it
 *  fits to (`LineBreaker::AvailableWidthToFit`), and the one the engine
 *  fits a paragraph's lines with. A line composed a piece at a time asks
 *  the same question of each piece, and half a pixel let a word run a
 *  third of one past the line a browser breaks before it. */
const FIT_SLACK = 1 / 64;

/**
 * A run of the document's text: `<richtext>`'s, and the width CSS sets it at
 * — `font-stretch`, a percentage of its face's normal width (100 where
 * unset). No text engine reads `stretch`. The document reads it below the
 * layouts it keeps, where it sets a variable face's `wdth` axis and picks
 * the face of its width that a family declares (`axes.ts`), so two runs
 * that differ in it are two runs to the layout cache; a run that reaches
 * an engine with it is set at its face's own width.
 */
export interface DocumentRun extends TextRun {
  stretch?: number;
  /** Where the slant `style` says is not all there is to choosing a face
   *  of the document's: `oblique`, which prefers an oblique face to an
   *  italic one, or `italic-only`, an italic under `font-synthesis-style:
   *  oblique-only`, which takes none (`slantOf`). Read below the layout
   *  cache, as `stretch` is (`axes.ts`); absent for any other run. */
  slant?: 'oblique' | 'italic-only';
  /** `font-optical-sizing: none`, which ntk takes as the run's own and
   *  sets no `opsz` from the size for; absent for `auto`. */
  opticalSizing?: 'none';
  /** False under `font-synthesis-weight: none`: a face declared lighter than
   *  the bold asked of it is set at the weight it is declared at, and made no
   *  bolder (`WebFonts.setting`). Read below the layout cache, as `stretch`
   *  is; absent for `auto`. */
  synthesizesBold?: false;
  /** The palette a colour font's glyphs are drawn in (`font-palette`), one
   *  object a palette, which the engine takes as it is; absent for a font's
   *  own first. */
  palette?: FontPalette;
  /** An oblique's angle, in degrees (`fontStyleAngle`), which a face's
   *  `slnt` axis is set at below the layout cache (`axes.ts`); absent for
   *  any other run, and for an `oblique` that says none, which is 14deg. */
  angle?: number;
  /** The value on each axis `font-variation-settings` names (CSS Fonts 4,
   *  7.7), which the engine sets the face at, over what the weight and the
   *  width set a face of the document's at (`axes.ts`); absent for
   *  `normal`. */
  variations?: Readonly<Record<string, number>>;
  /** The emphasis marks drawn over or under each character (CSS Text
   *  Decoration 3, 3): `emphasisOf`'s, which `emphasisMark` reads back. */
  emphasis?: string;
  /** What a line shows where it wraps at a soft hyphen in this run, where
   *  `hyphenate-character` says: a string, or none for an empty one. Left
   *  out, the engine picks a hyphen its font has. */
  hyphen?: string;
  /** The OpenType language system the run is shaped in, four characters,
   *  which a font's `locl` forms go by (CSS Fonts 4, 6.13): what
   *  `font-language-override` names, else the system of the element's
   *  language (`openTypeLanguage`). ntk hands it to fontkit; absent for a
   *  language with none, which the script's default shapes. */
  language?: string;
  /** The metric `font-size-adjust` holds each face of the run to (CSS
   *  Fonts 5, 2.5): `size` sets the first available font's at the value
   *  it says, and a character another face of the list draws is set at
   *  the size that makes that face's the same, below the layout cache
   *  (`axes.ts`). Absent where the run's style says none, and for
   *  `ic-height`, which is an em in every face. */
  adjustBy?: 'ex-height' | 'cap-height' | 'ch-width' | 'ic-width';
  /** How its emoji are shown (`font-variant-emoji`, CSS Fonts 4, 6.11): in
   *  the face of its list that has them so, below the layout cache
   *  (`axes.ts`). Absent for `normal`, which leaves it to the engine. */
  emoji?: 'text' | 'emoji' | 'unicode';
  /** A run of a `break-spaces` line, whose spaces are no-break spaces to the
   *  engine: its text as written (`keptRun`), which says where it may break
   *  (`widestPiece`). Absent for any other run. */
  asWritten?: string;
}

/** A run with `text-autospace` room in its letter spacing, in ems of its
 *  own size (`autospaced`): a `::first-line` of another size gives it as
 *  many of its ems (`restyledRun`). No engine reads it, so it is no field
 *  of `DocumentRun`'s, and two runs alike but for it are one layout. */
type AutospacedRun = DocumentRun & { autospace?: number };

/** A run that stands for ideographic spaces a line may end on, as spaces
 *  (`hangIdeographic`): the letter spacing that makes them as wide, in
 *  ems of its own size, which a `::first-line` of another size scales
 *  (`restyledRun`). No engine reads it, and a line ending on the run notes
 *  it as hung (`keptAtEnd`). */
type IdeographicRun = DocumentRun & { ideographic?: number };

/** A run's emphasis marks: which side of the text they are on, their
 *  colour and the string each is. */
export interface EmphasisMark {
  under: boolean;
  /** Whether its line has a central baseline (`centralBaseline`), where a
   *  mark stands upright, whatever it is. */
  central: boolean;
  color: string;
  mark: string;
}

/** The marks of a style's emphasis, in the one string a run carries, or
 *  null for none (CSS Text Decoration 3, 3.1 to 3.4). A shape with no fill
 *  is filled, and a fill with no shape a circle, where the text is set
 *  across, and a sesame where it is set down. */
export function emphasisOf(
  style: ComputedStyle,
  el: Element | null = null,
): string | null {
  const said = passiveValue(style.passiveInherited, 'text-emphasis-style');
  if (said === 'none') return null;
  let mark: string;
  if (said.startsWith('"')) {
    mark = [...(JSON.parse(said) as string)][0] ?? '';
    if (!mark) return null;
  } else {
    // `open` or `filled` where said, and a shape where said
    const words = said.split(' ');
    const open = words[0] === 'open';
    const shape =
      words.find((w) => w !== 'open' && w !== 'filled') ??
      (style.writingMode === 'horizontal-tb' ? 'circle' : 'sesame');
    mark = (open ? OPEN_MARKS : FILLED_MARKS)[shape] ?? '';
  }
  let position = passiveValue(style.passiveInherited, 'text-emphasis-position');
  // `auto` (CSS Text Decoration 4, 3.6): under the text where it is
  // Chinese and set across, and over it on the right everywhere else
  if (position === 'auto') {
    position =
      el && /^zh(?:-|$)/i.test(languageOf(el)) ? 'under right' : 'over right';
  }
  // set across, the marks go over or under the text; set down, to its
  // right, which is over it, or its left
  const under =
    style.writingMode === 'horizontal-tb'
      ? position.startsWith('under')
      : position.endsWith('left');
  const color = inkColor(
    parseColor(passiveValue(style.passiveInherited, 'text-emphasis-color')) ??
      'currentColor',
    style.color,
  );
  // and on a line of a central baseline about that one (`emBoxOf`)
  const side = under ? 'u' : 'o';
  const central =
    style.writingMode !== 'horizontal-tb' && centralBaseline(style);
  return `${central ? side.toUpperCase() : side}\u0000${color}\u0000${mark}`;
}

/** A run's emphasis, read back from the string `emphasisOf` made it. */
export function emphasisMark(run: DocumentRun): EmphasisMark | null {
  if (!run.emphasis) return null;
  const [side, color, mark] = run.emphasis.split('\u0000');
  return {
    under: side === 'u' || side === 'U',
    central: side === 'U' || side === 'O',
    color,
    mark,
  };
}

const FILLED_MARKS: Readonly<Record<string, string>> = {
  dot: '\u2022',
  circle: '\u25cf',
  'double-circle': '\u25c9',
  triangle: '\u25b2',
  sesame: '\ufe45',
};

const OPEN_MARKS: Readonly<Record<string, string>> = {
  dot: '\u25e6',
  circle: '\u25cb',
  'double-circle': '\u25ce',
  triangle: '\u25b3',
  sesame: '\ufe46',
};

/**
 * Whether a character takes an emphasis mark (CSS Text Decoration 3, 3.1):
 * not a separator, a space, a punctuation mark, nor a control or format
 * character.
 */
export function takesEmphasis(char: string): boolean {
  return !NO_EMPHASIS.test(char);
}

const NO_EMPHASIS = /^[\p{Z}\p{P}\p{Cc}\p{Cf}\p{Cn}\s]$/u;

/**
 * Where emphasis marks go about the text they are on, as a ruby annotation
 * of the mark at half the size goes about its base (`placeRuby`): its em box
 * against the text's.
 */
export interface EmphasisRoom {
  /** The size the marks are set at, and so the height of their em box. */
  size: number;
  /** From the top of the marks' em box to their baseline. */
  baseline: number;
  /** The text's em box, from its baseline. */
  ascent: number;
  descent: number;
  /** Whether they go under the text. */
  under: boolean;
}

export function emphasisRoom(fonts: FontsLike, run: DocumentRun): EmphasisRoom {
  const size = (run.size ?? 16) / 2;
  const { under, central } = emphasisMark(run)!;
  const { ascent, descent } = emBoxOf(fonts, run, central);
  return {
    size,
    // of the font the text is set in, whichever face has the mark
    baseline: emBoxOf(fonts, { ...run, size }, central).ascent,
    ascent,
    descent,
    under,
  };
}

/** A mark a line's text is drawn with, from the text's draw origin. */
export interface PlacedMark {
  x: number;
  y: number;
  layout: TextLayoutLike;
  /** Whether it is under its text, the edge of the text's em box it stands
   *  against, down from the draw origin, and how tall its own is. */
  under: boolean;
  edge: number;
  size: number;
  /** How far down from there a ruby's annotations put it (`marksPast`). */
  out?: number;
}

/** The emphasis marks of each piece of text that has them, which paint
 *  draws after its glyphs (`paintEmphasis`). */
export const EMPHASIS_MARKS = new WeakMap<LineText, PlacedMark[]>();

/**
 * The marks over or under each character of a piece of a line that takes
 * one: centred on it, and set as the annotation of a ruby is over its base
 * (`emphasisRoom`).
 */
function placeMarks(fonts: FontsLike, text: LineText): void {
  const marks = marksOf(fonts, text.layout, text.layoutLine);
  if (!marks) return;
  EMPHASIS_MARKS.set(text, marks);
  annotated.any = true;
}

/** The emphasis marks of a line of a layout, from its draw origin
 *  (`placeMarks`), or null for none: a line's text's, and an outside
 *  marker's (`layoutMarker`). */
export function marksOf(
  fonts: FontsLike,
  layout: TextLayoutLike,
  index: number,
): PlacedMark[] | null {
  const line = layout.lines[index];
  if (!line) return null;
  let marks: PlacedMark[] | null = null;
  for (const run of line.runs) {
    const span = run.span as DocumentRun | undefined;
    const mark = span ? emphasisMark(span) : null;
    if (!span || !mark) continue;
    const from = spanStart(layout, span);
    const chars = [...span.text];
    const room = emphasisRoom(fonts, span);
    const drawn = markLayout(fonts, span, mark, room.size);
    // one that stands upright is as long as its cell, which the layout's
    // width leaves out the end of
    const cell = mark.central ? uprightCells(drawn)?.[0][0] : undefined;
    const width = cell?.width ?? drawn.width;
    const baseline = line.y + line.baseline;
    const top = room.under
      ? baseline + room.descent
      : baseline - room.ascent - room.size;
    const first = drawn.lines[0];
    const y = top + room.baseline - (first ? first.y + first.baseline : 0);
    // centred on the character and not on the room `letter-spacing` adds
    // after it, which the engine sets to its right whichever way the text
    // runs (WPT's letter-spacing-211)
    const spaced = Number.isFinite(span.letterSpacing)
      ? (span.letterSpacing as number)
      : 0;
    // of an upright character's, what the page set, and not what fills its
    // cell (`uprightPieces`)
    const upright = mark.central ? uprightGlyphOf(span) : undefined;
    const cellLength = upright && (cellLengthOf(upright) ?? span.size ?? 16);
    for (let i = run.start; i < run.end; i += 1) {
      const char = chars[i - from];
      if (char === undefined || !takesEmphasis(char)) continue;
      const left = layout.caretPosition(i);
      const right =
        i + 1 < run.end
          ? layout.caretPosition(i + 1)
          : { x: line.x + run.x + run.width, line: left.line };
      const x0 = left.x;
      const x1 = right.line === left.line ? right.x : x0;
      const spacing =
        x1 === x0
          ? 0
          : cellLength === undefined
            ? spaced
            : Math.abs(x1 - x0) - cellLength;
      (marks ??= []).push({
        x: (x0 + x1) / 2 - spacing / 2 - width / 2,
        y,
        layout: drawn,
        under: room.under,
        edge: baseline + (room.under ? room.descent : -room.ascent),
        size: room.size,
      });
    }
  }
  return marks;
}

/** Where a span's text starts in a layout's, which is where the first of
 *  the runs it was laid out in starts. */
function spanStart(layout: TextLayoutLike, span: TextRun): number {
  let starts = SPAN_STARTS.get(layout);
  if (!starts) {
    starts = new Map();
    for (const line of layout.lines) {
      for (const run of line.runs) {
        if (!run.span) continue;
        const at = starts.get(run.span);
        if (at === undefined || run.start < at) starts.set(run.span, run.start);
      }
    }
    SPAN_STARTS.set(layout, starts);
  }
  return starts.get(span) ?? 0;
}

const SPAN_STARTS = new WeakMap<TextLayoutLike, Map<TextRun, number>>();

/** A mark laid out in its text's face and its colour, at half its size. */
function markLayout(
  fonts: FontsLike,
  span: DocumentRun,
  mark: EmphasisMark,
  size: number,
): TextLayoutLike {
  const key = `${span.family}|${size}|${span.weight}|${span.style}|${mark.color}|${mark.mark}|${mark.central}`;
  let cache = MARK_LAYOUTS.get(fonts);
  if (!cache) {
    cache = new Map();
    MARK_LAYOUTS.set(fonts, cache);
  }
  let laid = cache.get(key);
  if (!laid) {
    const run: DocumentRun = {
      text: mark.mark,
      family: span.family,
      size,
      weight: span.weight,
      style: span.style,
      color: mark.color,
    };
    laid = fonts.layout(
      // upright in a line set down the page, a letter too (WPT's
      // text-emphasis-style-property-005)
      (mark.central && uprightRuns(run, fonts)) || [run],
      {},
      {},
    );
    if (cache.size > 64) cache.clear();
    cache.set(key, laid);
  }
  return laid;
}

const MARK_LAYOUTS = new WeakMap<FontsLike, Map<string, TextLayoutLike>>();

/** The slice of ntk's font manager this needs. Structural, as everywhere. */
export interface FontsLike {
  /** The engine these fonts lay text out by, where they are a cache of its
   *  layouts: one object for as long as the engine is. What a box was laid
   *  out by is told by this, since a cache is new at each face that arrives
   *  and a box not set again yet is kept as it is drawn
   *  (`HtmlViewNode._takeFaces`). */
  engine?: FontsLike;
  layout(
    content: DocumentRun[],
    style: Record<string, unknown>,
    options: {
      maxWidth?: number;
      lineHeight?: number;
      align?: string;
      direction?: string;
      maxLines?: number;
      /** What a `maxLines` cut looks like: an ellipsis, or nothing. */
      overflow?: 'clip' | 'ellipsis';
      /** A word too long for its line kept whole, past the line's end, or
       *  cut inside itself — ntk's option, which an engine without it
       *  leaves at cutting. */
      overflowWrap?: 'normal' | 'break-word';
      /** Whether soft wraps are made at all: false is a line to each
       *  forced break, cut at `maxWidth` where `overflow` says so. ntk's. */
      wrap?: boolean;
      /** `'items'` fits a line as a browser does, each run's part of it
       *  rounded up to a 64th of a pixel before it is added, as Blink
       *  rounds an element's text on a line up to a LayoutUnit — and
       *  reports a line as wide as that, so a box as wide as its text
       *  holds it. What a paragraph's lines are laid out with; ntk's, from
       *  8.16.1, which an engine without it leaves at the advances' sum. */
      fit?: 'items';
      /** Its lines measured by their faces' metrics as whole pixels, as
       *  `metrics(size, true)` answers them: ntk's, from 8.31.0. Every
       *  layout of a document asks for it (`fontAxes`). */
      wholePixelMetrics?: boolean;
      /** The lines set to fill `maxWidth` at their word separators, after
       *  they are broken: `true`, every line but the paragraph's last and
       *  each a forced break ends; `'last'`, only those; `'all'`, every
       *  line. ntk's, from 8.23.0, and the Cocoa engine's over
       *  @windowkit/appkit 0.26 — where `justifies` says so. */
      justify?: boolean | 'last' | 'all';
    },
  ): TextLayoutLike;
  /** Whether `layout` takes `justify`: `true` for all three, `'rest'` for
   *  `true` alone — every line but the paragraph's last, which is what
   *  DirectWrite justifies, and react-x11's Windows engine says so. Absent,
   *  or for a mode the engine does not take, a justified line is spaced
   *  through letter spacing here (`justifiedRuns`). */
  readonly justifies?: boolean | 'rest';
  /** Whether it shares a justified line's room out between Chinese and
   *  Japanese letters as well as at spaces: ntk's, from 8.32.0. */
  readonly justifiesIdeographs?: boolean;
  match(
    family: string,
    style: Record<string, unknown>,
  ): {
    /** A face's metrics at a size. With `whole`, which is how this
     *  document's lines ask for them, the ascent, the descent and the line
     *  gap are each a whole pixel and the line height their sum, as Blink
     *  rounds a font's (`SimpleFontData::PlatformInit`): ntk's, from
     *  8.31.0. An engine without it answers them as they are, and lays its
     *  lines out by the same (`wholePixelMetrics`). */
    metrics(size: number, whole?: boolean): FaceMetrics;
  };
}

/**
 * A face's metrics, under the names each engine gives them: ntk's
 * `lineHeight` and `lineGap`, CoreText's `leading`. react-x11's Windows
 * engine states the ascent, the descent and the gap and no `lineHeight`,
 * so a line height is read through `faceLineHeight`, never off the field.
 */
export interface FaceMetrics {
  ascent: number;
  descent: number;
  lineHeight?: number;
  lineGap?: number;
  leading?: number;
  /** The heights of a capital and of an x above the baseline, where the
   *  face says (`text-box-edge`'s `cap` and `ex`). */
  capHeight?: number | null;
  xHeight?: number | null;
}

/**
 * A face's own line height: its `lineHeight` where the engine states one,
 * else the ascent, the descent and the gap under either name. Read off the
 * field alone, every `line-height: normal` on Windows was `NaN`, and one
 * `NaN` in a block's height culls the whole document from the paint.
 */
export function faceLineHeight(m: FaceMetrics): number {
  if (typeof m.lineHeight === 'number' && Number.isFinite(m.lineHeight)) {
    return m.lineHeight;
  }
  const gap = m.lineGap ?? m.leading ?? 0;
  return m.ascent + m.descent + (Number.isFinite(gap) ? gap : 0);
}

/**
 * The text behind a layout, for the one caller that needs it: a selection
 * band has to turn a document offset into a **code point** index, which is
 * what ntk's caret API speaks, and that conversion needs the string.
 *
 * Kept as the runs rather than the joined text, and joined on demand, because
 * the first paint never asks — only a selection does — and joining every
 * paragraph up front would be a string allocation per block for a feature
 * most documents are read without using.
 */
const LAYOUT_RUNS = new WeakMap<TextLayoutLike, TextRun[]>();

/** The code point offsets of a layout's text, by the runs it was set from,
 *  once something asked (`layoutOffsets`), and not in their place: a selection
 *  asks, and everything that measures the text afresh, or leaves its spaces
 *  out of a decoration, still has the text to read. */
const LAYOUT_OFFSETS = new WeakMap<TextRun[], number[]>();

/** The text a layout was set from, in its own code units, where it was
 *  set from runs this module kept; null for one it was not. */
export function layoutTextOf(layout: TextLayoutLike): string | null {
  const held = LAYOUT_RUNS.get(layout);
  if (!held) return null;
  let text = '';
  for (const run of held) text += run.text;
  return text;
}

const WIDEST_WORD = new WeakMap<TextLayoutLike, number>();

/**
 * A fragment of text that runs on from the text before it on its line, with
 * no place to break between the two — only inline boxes' edges, or a float
 * — and how wide those edges are: a word across a `<span>` with padding is
 * in two fragments, and as wide as both and the padding between. What
 * `joinsBefore` answers, for a min-content bound (`block.ts`'s `wordBound`)
 * that would have the word no wider than either fragment's widest.
 */
const JOINS = new WeakMap<LineText, number>();

/** The edges a fragment of text runs on across from the text before it on
 *  its line, or undefined where it does not run on from it (`JOINS`). */
export function joinsBefore(text: LineText): number | undefined {
  return JOINS.get(text);
}

/**
 * The widest word between spaces in a layout's text: its runs laid out
 * again with every space a line break, at no width limit. Where a text's
 * only breaks are spaces that is its min-content width, and where it has
 * others — a hyphen, a slash — more: an upper bound of it either way. The
 * other way to ask, a layout of no width, has ntk search every word for a
 * place to cut it, since none fits, which costs fifteen layouts of this
 * one. Infinity where the runs are no longer kept.
 */
export function widestWord(
  fonts: FontsLike,
  layout: TextLayoutLike,
  measured = true,
  /** The text may break between any two letters (`breaksAnywhere`): its
   *  widest letter is its word. */
  anywhere: 'anywhere' | 'letters' | null = null,
): number {
  if (anywhere) return widestCluster(fonts, layout, anywhere);
  if (!measured) return longestWord(layout);
  let widest = WIDEST_WORD.get(layout);
  if (widest !== undefined) return widest;
  const held = LAYOUT_RUNS.get(layout);
  if (!held) {
    return Infinity;
  }
  const words = fonts.layout(
    held.map((run) => ({
      ...run,
      text: run.text.replace(/[ \t\u200b]+/g, '\n'),
    })),
    {},
    // measured as the lines are fitted, or a word across two elements is
    // read narrower than it fits
    { fit: PARAGRAPH_FIT },
  );
  widest = 0;
  for (const line of words.lines) widest = Math.max(widest, line.width);
  WIDEST_WORD.set(layout, widest);
  return widest;
}

const WIDEST_CLUSTER = new WeakMap<TextLayoutLike, number>();
const WIDEST_LETTER = new WeakMap<TextLayoutLike, number>();

let graphemes: Intl.Segmenter | null = null;

/**
 * The widest grapheme cluster of a layout's text: the min-content width of
 * a text that may break between any two of them (CSS Text 3, 5.2, 5.5:
 * `overflow-wrap: anywhere`, `word-break: break-all` and `break-word`,
 * `line-break: anywhere`), where `break-word`'s cuts are for a word no
 * line holds and no part of it. Laid out with a line break between each,
 * so a cluster is shaped whole. Infinity where the runs are no longer kept.
 */
function widestCluster(
  fonts: FontsLike,
  layout: TextLayoutLike,
  how: 'anywhere' | 'letters',
): number {
  const cache = how === 'anywhere' ? WIDEST_CLUSTER : WIDEST_LETTER;
  let widest = cache.get(layout);
  if (widest !== undefined) return widest;
  const held = LAYOUT_RUNS.get(layout);
  if (!held) {
    return Infinity;
  }
  const lines = fonts.layout(
    clustersApart(held, how),
    {},
    {
      fit: PARAGRAPH_FIT,
    },
  ).lines;
  widest = 0;
  for (const line of lines) widest = Math.max(widest, line.width);
  cache.set(layout, widest);
  return widest;
}

/**
 * Where a text may break between any two letters (`breaksBetweenLetters`),
 * a line holds one at least: in less room than its widest letter, it is
 * laid out at that, a letter or so to a line, as a browser lays it out in
 * none. The engines keep a word whole where no letter of it fits, which is
 * right for `overflow-wrap: break-word` while a width is asked, whose cuts
 * are no part of the min-content width, and wrong for these: a float of
 * `overflow-wrap: anywhere` in no room was as wide as its longest word. Where
 * the box is laid out in that room, `break-word` cuts as they do
 * (`InlineOptions.cutsInNoRoom`).
 */
function roomForCluster(
  block: Box,
  options: InlineOptions,
  items: readonly Item[],
): InlineOptions {
  const fonts = options.fonts;
  const how =
    breaksBetweenLetters(block.style) ??
    (options.cutsInNoRoom &&
    block.style.overflowWrap === 'break-word' &&
    wraps(block.style)
      ? 'anywhere'
      : null);
  if (!fonts || !how) return options;
  // no letter is wider than its font's size twice over, nearly
  const size = block.style.fontSize;
  if (!(options.width < size * 2)) return options;
  const runs: TextRun[] = [];
  for (const item of items) {
    if (item.kind === 'text' && !item.control) runs.push(item.run);
  }
  if (!runs.length) return options;
  let widest = 0;
  const apart = clustersApart(runs, how);
  for (const line of fonts.layout(apart, {}, { fit: PARAGRAPH_FIT }).lines) {
    widest = Math.max(widest, line.width);
  }
  return widest > options.width ? { ...options, width: widest } : options;
}

/** Runs with a line break after each grapheme cluster, their white space
 *  left out: laid out, a line to each cluster, shaped whole. */
function clustersApart(
  runs: readonly TextRun[],
  how: 'anywhere' | 'letters',
): TextRun[] {
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const out: TextRun[] = [];
  for (const run of runs) {
    let text = '';
    for (const { segment } of graphemes!.segment(run.text)) {
      if (/^[ \t\n\u200b]+$/.test(segment)) continue;
      // `break-all` breaks between letters, and punctuation keeps its own
      // rules: a full stop or an Ethiopic word space stays after its word,
      // in the run before it as much as in its own
      if (how === 'letters' && CLOSING.test(segment)) {
        if (text) text = text.slice(0, -1);
        else {
          const last = out[out.length - 1];
          if (last?.text.endsWith('\n')) last.text = last.text.slice(0, -1);
        }
      }
      text += segment + '\n';
    }
    out.push({ ...run, text });
  }
  return out;
}

/** What `break-all` breaks before no more than `normal` does: punctuation
 *  that closes or follows, a full stop or a word space. */
const CLOSING = /^[\p{Po}\p{Pe}\p{Pf}]/u;

/** Whether a style lets its text break between any two letters, which is
 *  what its min-content width reads (`widestCluster`). */
export function breaksBetweenLetters(style: {
  overflowWrap: string;
  wordBreak: string;
  lineBreakAnywhere: boolean;
}): 'anywhere' | 'letters' | null {
  if (
    style.overflowWrap === 'anywhere' ||
    style.wordBreak === 'break-word' ||
    style.lineBreakAnywhere
  ) {
    return 'anywhere';
  }
  return style.wordBreak === 'break-all' ? 'letters' : null;
}

const WIDEST_WORD_LINE = new WeakMap<TextLayoutLike, number>();

/**
 * How wide a layout's text comes to on a line of its own, whatever a width
 * or `text-overflow` cut it to: what a line that does not wrap gives a
 * min-content width. Infinity where the runs are no longer kept.
 */
export function uncutWidth(fonts: FontsLike, layout: TextLayoutLike): number {
  let widest = WIDEST_WORD_LINE.get(layout);
  if (widest !== undefined) return widest;
  const held = LAYOUT_RUNS.get(layout);
  if (!held) {
    return Infinity;
  }
  const whole = fonts.layout(held, {}, { fit: PARAGRAPH_FIT });
  widest = 0;
  for (const line of whole.lines) widest = Math.max(widest, line.width);
  WIDEST_WORD_LINE.set(layout, widest);
  return widest;
}

/** The runs of one line of a layout, as it was laid out from them: null
 *  where they are no longer kept. */
export function lineRuns(
  layout: TextLayoutLike,
  index: number,
): TextRun[] | null {
  const held = LAYOUT_RUNS.get(layout);
  const line = layout.lines[index];
  if (!held || !line) {
    return null;
  }
  const out: TextRun[] = [];
  let from = 0;
  for (const run of held) {
    const to = from + run.text.length;
    const start = Math.max(line.start, from);
    const end = Math.min(line.end, to);
    if (end > start) {
      out.push(
        start === from && end === to
          ? run
          : slicedRun(run, start - from, end - from),
      );
    }
    from = to;
    if (from >= line.end) break;
  }
  return out;
}

/**
 * The widest piece some runs break into where UAX #14 lets a line break,
 * as the `linebreak` package has it, which is the breaker ntk breaks every
 * line with: laid out once, with a line feed at each such place and the
 * white space before one, which hangs, taken out (`widestWord`'s way).
 * Null where something else says where the text breaks: a soft hyphen,
 * which a break draws a hyphen at, and any letter past the Latin, Greek,
 * Cyrillic and Armenian scripts, the punctuation and the symbols: ideographs,
 * kana and their hyphens are moved by `line-break` (`word-break.ts`), and a
 * dictionary's letters are another breaker's.
 *
 * A space `break-spaces` keeps (`asWritten`) is room on its piece, and a
 * line may break after it, between two of them as well.
 *
 * A text with a hyphen or a question mark in it is no text of spaces alone
 * (`spaceBreaksOnly`), nor one a `<strong>` runs through with no room of
 * its own, and each was probed a line a word: a long ProseMirror document,
 * at its least width in a flex item's automatic minimum, tens of thousands
 * of layouts, which held Speedometer's TipTap task past its time on a Mac.
 */
export function widestPiece(fonts: FontsLike, runs: TextRun[]): number | null {
  // what is written, which a `break-spaces` run's no-break spaces are not
  let text = '';
  const written: string[] = [];
  for (const run of runs) {
    const kept = (run as DocumentRun).asWritten;
    const own = kept ?? run.text;
    // cut apart from the text it was made from, it says nothing
    if (own.length !== run.text.length) return null;
    for (let i = 0; i < own.length; i += 1) {
      const c = own.charCodeAt(i);
      if (c === 0xad || (c >= 0x590 && (c < 0x1e00 || c > 0x2bff))) {
        return null;
      }
      // a kept tab is as wide as where it stands on its line
      if (c === 9 && kept !== undefined) return null;
    }
    written.push(own);
    text += own;
  }
  if (!text) return 0;
  const cut = new Set<number>();
  const breaker = new LineBreaker(text);
  for (let bk = breaker.nextBreak(); bk; bk = breaker.nextBreak()) {
    if (bk.position < text.length) cut.add(bk.position);
  }
  // a line breaks after each space `break-spaces` keeps, between two of
  // them as well (CSS Text 3, 4.1.3), and the space takes its room
  let from = 0;
  for (let k = 0; k < runs.length; k += 1) {
    const own = written[k];
    if ((runs[k] as DocumentRun).asWritten !== undefined) {
      for (let i = 0; i < own.length; i += 1) {
        if (own[i] === ' ' && from + i + 1 < text.length) cut.add(from + i + 1);
      }
    }
    from += own.length;
  }
  let at = 0;
  const pieces = runs.map((run) => {
    let out = '';
    for (let i = 0; i < run.text.length; i += 1, at += 1) {
      if (cut.has(at)) out += '\n';
      out += run.text[i];
    }
    return { ...run, text: out.replace(/[ \t\u200b]+/g, '\n') };
  });
  const words = fonts.layout(pieces, {}, { fit: PARAGRAPH_FIT });
  let widest = 0;
  for (const line of words.lines) widest = Math.max(widest, line.width);
  return widest;
}

const SPACE_BREAKS = new WeakMap<TextLayoutLike, boolean>();

/**
 * Whether a layout's text breaks only at its spaces: letters and digits of
 * the Latin, Greek and Cyrillic scripts, and the punctuation that UAX #14
 * never breaks after between two letters — no hyphen, slash, `!`, `?`,
 * `|`, `}`, soft hyphen or ellipsis, and nothing of a script that breaks
 * between its letters or by dictionary. Two marks side by side may part,
 * `)` and `(` or `%` and `(`, so a text with two is asked of the breaker.
 * Where it does, its widest word
 * (`widestWord`) is exactly its min-content width.
 */
export function spaceBreaksOnly(layout: TextLayoutLike): boolean {
  let only = SPACE_BREAKS.get(layout);
  if (only !== undefined) return only;
  const held = LAYOUT_RUNS.get(layout);
  only = !!held;
  if (held) {
    let all = '';
    outer: for (const run of held) {
      const text = run.text;
      all += text;
      for (let i = 0; i < text.length; i += 1) {
        if (!breaksOnlyAtSpace(text.charCodeAt(i))) {
          only = false;
          break outer;
        }
      }
    }
    if (only && MARKS_TOGETHER.test(all)) only = !breaksInAWord(all);
  }
  SPACE_BREAKS.set(layout, only);
  return only;
}

/** Two characters side by side that are no letter, numeral or space. */
const MARKS_TOGETHER = /[^\s\p{L}\p{N}\p{M}]\p{M}*[^\s\p{L}\p{N}\p{M}]/u;

/** Whether UAX #14 breaks a text anywhere but after white space. */
function breaksInAWord(text: string): boolean {
  const breaker = new LineBreaker(text);
  for (let bk = breaker.nextBreak(); bk; bk = breaker.nextBreak()) {
    if (bk.position < text.length && !/\s/.test(text[bk.position - 1])) {
      return true;
    }
  }
  return false;
}

function breaksOnlyAtSpace(c: number): boolean {
  if (c < 0x80) {
    // `-` `/` `!` `?` `|` `}`: a break may follow each
    return (
      c >= 0x20 &&
      c !== 0x2d &&
      c !== 0x2f &&
      c !== 0x21 &&
      c !== 0x3f &&
      c !== 0x7c &&
      c !== 0x7d &&
      c !== 0x7f
    );
  }
  // Latin-1 but the soft hyphen and the acute accent, which a break may
  // precede, as it may two of the tone letters; Latin Extended, the
  // combining marks, Greek and Cyrillic
  if (c >= 0xa0 && c < 0x530) {
    return (
      c !== 0xad && c !== 0xb4 && c !== 0x2c8 && c !== 0x2cc && c !== 0x2df
    );
  }
  // the curly quotes, and the line separator `text-wrap: pretty` makes of
  // a space
  return (c >= 0x2018 && c <= 0x201f) || c === 0x2028;
}

const LONGEST_WORD = new WeakMap<TextLayoutLike, number>();

/**
 * `widestWord` estimated from the text alone, with no layout: each word's
 * characters at half again their size, which no glyph a document sets
 * words in is wider than, and their letter spacing. What is under it
 * needs no measuring, and most words are.
 */
function longestWord(layout: TextLayoutLike): number {
  let longest = LONGEST_WORD.get(layout);
  if (longest !== undefined) return longest;
  const held = LAYOUT_RUNS.get(layout);
  if (!held) {
    return Infinity;
  }
  longest = 0;
  let word = 0;
  for (const run of held) {
    const per = (run.size ?? 16) * 1.5 + Math.max(0, run.letterSpacing ?? 0);
    const text = run.text;
    for (let i = 0; i < text.length; i += 1) {
      const c = text.charCodeAt(i);
      if (
        c === 0x20 ||
        c === 0x09 ||
        c === 0x0a ||
        c === 0x200b ||
        c === 0x2028
      ) {
        word = 0;
      } else if (c < 0xdc00 || c > 0xdfff) {
        // a surrogate pair is one character
        word += per;
        if (word > longest) longest = word;
      }
    }
  }
  LONGEST_WORD.set(layout, longest);
  return longest;
}

/** Code-unit → code-point offsets for a layout's text, built once. */
export function layoutOffsets(layout: TextLayoutLike): number[] {
  const held = LAYOUT_RUNS.get(layout);
  if (!held) return EMPTY_OFFSETS;
  if (!held.length) return [];
  let offsets = LAYOUT_OFFSETS.get(held);
  if (offsets) return offsets;
  offsets = codeUnitOffsets(held.map((r) => r.text).join(''));
  LAYOUT_OFFSETS.set(held, offsets);
  return offsets;
}

const EMPTY_OFFSETS: number[] = [0];

/** One thing in the inline stream. An `edge` is an inline box's own margin,
 *  border and padding on one side — before its first fragment, or after its
 *  last (CSS 2.1 8.x, 10.3.1) — which takes room on the line and draws no
 *  glyph. */
type Item =
  | {
      kind: 'text';
      run: TextRun;
      box: Box;
      length: number;
      /** Where the run's text starts in the document index: its box's
       *  start, or further in, where the box's text is split. */
      start: number;
      /** A bidi control `unicode-bidi` stands for (`bidiControls`): laid
       *  out, and no text of the document's. */
      control?: true;
      /** A control that is the room `text-autospace` puts between two
       *  characters (`autospaced`), or a joiner at an inline box's edge
       *  (`joinedAtEdges`), and orders nothing. */
      room?: true;
      /** Where the run's text has a soft hyphen `hyphens: auto` put there
       *  (`hyphenated`), ascending: laid out, and no text of the
       *  document's either. */
      hyphens?: readonly number[];
      /** A letter in the run stands for a capital of more characters than
       *  it has, a \u00df for SS, till the passes that cut the text by its
       *  offsets are done (`writeOutCapitals`). */
      expands?: true;
    }
  | { kind: 'atomic'; box: Box }
  | { kind: 'edge'; box: Box; side: 'start' | 'end'; width: number }
  /** A float, where it is in the content: placed when the lines reach it
   *  (`InlineOptions.floatBoxes`). */
  | { kind: 'float'; box: Box };

function isText(item: Item): item is Extract<Item, { kind: 'text' }> {
  return item.kind === 'text';
}

export interface InlineResult {
  lines: LineBox[];
  height: number;
  /** The widest line — what a shrink-to-fit width takes. */
  width: number;
  /** The widest row of floats the paragraph placed beside none of its
   *  lines — all of them, where it has nothing else — side by side. */
  floatRow?: number;
  /** Whether a clamp cut the text short: there was more of it than the
   *  lines it left (`InlineOptions.clamp`). */
  cut?: boolean;
}

export interface InlineOptions {
  fonts: FontsLike | null;
  /** Content-box width available, before floats narrow it. */
  width: number;
  /** Where the first line starts, in the float context's coordinate space. */
  startY: number;
  floats: FloatContext | null;
  /** The block's content-box left edge, in the float context's space. */
  originX: number;
  /** Device pixels to a CSS pixel, the unit every length here is in: what
   *  `text-wrap: pretty` scales its scores by, as Blink scales them by its
   *  zoom, so that the same breaks win at any display scale. 1 if absent. */
  scale?: number;
  /** Whether the lines are the box's and no width is being asked of them: a
   *  word `overflow-wrap: break-word` cuts is cut in less room than a letter
   *  of it takes, a letter to a line (`roomForCluster`). */
  cutsInNoRoom?: boolean;
  /** Whether a `::first-line` style applies to the block, which keeps
   *  `text-wrap: pretty` off its lines as Blink keeps it off (a block with
   *  one is no block its score line breaker takes). */
  firstLined?: boolean;
  /** Where `text-wrap: pretty` has the lines break, for lines made a piece
   *  at a time: the document index of each space a line is to end on,
   *  which is made a line separator (`prettyAgain`). */
  prettyAt?: readonly number[];
  /** What `text-fit` scales each line's text by (`fitLines`): the
   *  document index each line starts at, and its factor, for lines made
   *  again at their first breaks, which `prettyAt` asks for. */
  fit?: { starts: readonly number[]; factors: readonly number[] };
  /** Where in the document's text an opening punctuation `text-spacing-trim`
   *  would trim for what is before it starts a line, and is set whole
   *  (`spacingTrimmed`). */
  untrimmedAt?: readonly number[];
  /** Where in the document's text an opening punctuation starts a line
   *  that `text-spacing-trim` trims at a line's start (`trim-start`,
   *  `space-first` after the first line), and is set at half its width. */
  startTrimmedAt?: readonly number[];
  /** Where in the document's text a closing punctuation ends a line it is
   *  set at half its width for (`trimEnds`). */
  endTrimmedAt?: readonly number[];
  /** Where in the document's text a stop or a comma hangs past its line's
   *  end (`hangEnds`). */
  hungAt?: readonly number[];
  /** Where in the document's text an ogham space mark ends a line, and is
   *  removed (`endingOgham`). */
  oghamAt?: readonly number[];
  /** The stretches of the document's text no line may end in a hyphen in, as
   *  too many before it did (`hyphenLimited`). */
  unhyphenated?: readonly (readonly [number, number])[];
  /** A `::first-line` colour, for the text before `end` — the first line's
   *  end, in the document index — whose colour is `from`, the block's. */
  firstLine?: { color: string; from: string; end: number };
  /**
   * A `::first-line` that sets the first line's fonts, which move where it
   * breaks: its style, and each box's style on the line (`FirstLineStyler`)
   * — which the line is found in, a piece at a time (CSS 2.1 5.12.1).
   */
  firstLineStyle?: { style: ComputedStyle; styler: FirstLineStyler };
  /** Room the first line has to hold about its baseline besides the
   *  strut's: a list item's marker (`MARKER_ROOM`). */
  firstStrut?: InlineDecoration;
  /** Whether any box in the document paints its background through its
   *  text (`BoxTree.clipText`). */
  clipText?: boolean;
  /**
   * The lines a line-clamp container leaves the block (CSS Overflow 4,
   * 5.3.1): no more than `lines` of them show, and the last of a cut ends
   * in an ellipsis where `ellipsis` says — as it does where they are all
   * the block has and more of the container `follows` them, the clamp
   * point just after them (4.2).
   */
  clamp?: {
    lines: number;
    ellipsis: boolean;
    follows: boolean;
    /** `-webkit-line-clamp`'s, whose ellipsis cuts inside a word. */
    legacy?: boolean;
  };
  /**
   * The floats in the content, placed as the lines reach them: `size` lays
   * one out and answers its outer width, `place` puts it at a height in the
   * float context's space. Absent, the floats are not the lines' to place —
   * they were, by an earlier pass over the same lines.
   */
  floatBoxes?: {
    size(box: Box): number;
    place(box: Box, y: number): void;
  };
  /**
   * How much less room each line made a piece at a time breaks in than its
   * band leaves it, taken off the band's end: `text-wrap: balance`'s
   * narrowing (`balancedLines`). The lines are still aligned in the whole
   * band, as the one-layout paths set balanced lines in the whole width.
   */
  balanceInset?: number;
}

/**
 * Lay out one inline formatting context. Coordinates in the result are
 * relative to the containing block's content box; the caller translates.
 */
export function layoutInline(block: Box, options: InlineOptions): InlineResult {
  // `unicode-bidi: plaintext` on a block: its paragraph's direction is its
  // text's, by its first strong letter (CSS Writing Modes 3, 2.4.2;
  // UAX #9 P2, P3), not its `direction`, which aligns it and orders it as
  // the text says. Laid out in a style that says so, and given its own
  // back after
  const style = block.style;
  const plain =
    style.unicodeBidi === 'plaintext' ? plaintextDirection(block) : null;
  if (plain === null || plain === style.direction) {
    return layoutInlineIn(block, options);
  }
  block.style = { ...style, direction: plain };
  try {
    return layoutInlineIn(block, options);
  } finally {
    block.style = style;
  }
}

/** The direction a block's text gives its paragraph by its first strong
 *  letter, or null where it has none: what is in an atomic inline, which
 *  is a paragraph of its own, and out of the flow, is passed over. */
function plaintextDirection(block: Box): 'ltr' | 'rtl' | null {
  const stack: Box[] = [...block.children].reverse();
  while (stack.length) {
    const box = stack.pop()!;
    if (box.outOfFlow || box.isFloat) continue;
    if (box.kind === 'text') {
      const found = strongDirection(box.text);
      if (found) return found;
      continue;
    }
    if (box.kind !== 'inline') continue;
    for (let i = box.children.length - 1; i >= 0; i -= 1) {
      stack.push(box.children[i]);
    }
  }
  return null;
}

/**
 * The paragraphs of a block of `unicode-bidi: plaintext`, split after each
 * forced break, each with the direction its first strong letter gives it,
 * or left to right where it has none (UAX #9, P1 to P3; CSS Writing Modes 3,
 * 2.4.2) — or null where they all read in the block's direction, which
 * `layoutInline` set from the first, or where something besides text is on
 * the lines, which is laid out as one paragraph as before.
 */
function plaintextParagraphs(
  block: Box,
  items: readonly Item[],
): { items: Item[]; direction: 'ltr' | 'rtl' }[] | null {
  const groups: Item[][] = [[]];
  for (const item of items) {
    if (item.kind !== 'text' && item.kind !== 'edge') return null;
    if (item.kind !== 'text' || item.control) {
      groups[groups.length - 1].push(item);
      continue;
    }
    let text = item.run.text;
    let start = item.start;
    for (;;) {
      const at = text.indexOf('\n');
      if (at < 0 || at === text.length - 1) {
        groups[groups.length - 1].push(
          text === item.run.text
            ? item
            : {
                ...item,
                run: { ...item.run, text },
                start,
                length: text.length,
              },
        );
        if (at >= 0) groups.push([]);
        break;
      }
      const head = text.slice(0, at + 1);
      groups[groups.length - 1].push({
        ...item,
        run: { ...item.run, text: head },
        start,
        length: head.length,
      });
      groups.push([]);
      start += head.length;
      text = text.slice(at + 1);
    }
  }
  if (!groups[groups.length - 1].length) groups.pop();
  if (groups.length < 2) return null;
  const own = block.style.direction;
  let differs = false;
  const out = groups.map((group) => {
    // one with none is left to right (UAX #9 P3), whatever the block's
    // direction, which its first paragraph may have given it
    let direction: 'ltr' | 'rtl' = 'ltr';
    for (const item of group) {
      if (item.kind !== 'text' || item.control) continue;
      const found = strongDirection(item.run.text);
      if (found) {
        direction = found;
        break;
      }
    }
    if (direction !== own) differs = true;
    return { items: group, direction };
  });
  return differs ? out : null;
}

/**
 * The lines of a block's paragraphs laid out one under another, each in
 * its own direction (`plaintextParagraphs`): the block's style lent the
 * paragraph's direction while it is laid out. A clamp counts their lines
 * together, and more of the block follows each but the last.
 */
function layoutParagraphs(
  block: Box,
  options: InlineOptions,
  paragraphs: { items: Item[]; direction: 'ltr' | 'rtl' }[],
): InlineResult {
  const style = block.style;
  const lines: LineBox[] = [];
  let y = 0;
  let width = 0;
  let cut = false;
  const clamp = options.clamp;
  let left = clamp ? clamp.lines : Infinity;
  for (let i = 0; i < paragraphs.length; i += 1) {
    if (left <= 0) {
      cut = true;
      break;
    }
    const { items, direction } = paragraphs[i];
    const last = i === paragraphs.length - 1;
    block.style =
      direction === style.direction ? style : { ...style, direction };
    let laid: InlineResult;
    try {
      laid = linesOf(
        block,
        {
          ...options,
          startY: options.startY + y,
          clamp: clamp
            ? { ...clamp, lines: left, follows: clamp.follows || !last }
            : undefined,
          // a `::first-line` is the first paragraph's
          ...(i > 0 && {
            firstLine: undefined,
            firstLineStyle: undefined,
            firstStrut: undefined,
          }),
        },
        items,
        0,
      );
    } finally {
      block.style = style;
    }
    // a paragraph ends in its forced break, which an engine sets a line of
    // its own after: that line is the next paragraph's
    let own = laid.lines;
    const end = own[own.length - 1];
    if (!last && own.length > 1 && end && end.textStart === end.textEnd) {
      own = own.slice(0, -1);
    }
    for (const line of own) {
      if (y) {
        line.y += y;
        for (const text of line.texts) text.drawY += y;
      }
      lines.push(line);
      width = Math.max(width, line.width);
    }
    const bottom = own.length
      ? own[own.length - 1].y + own[own.length - 1].height
      : y;
    y = bottom;
    left -= own.length;
    if (laid.cut) {
      cut = !last || laid.cut;
      break;
    }
  }
  return cut ? { lines, height: y, width, cut } : { lines, height: y, width };
}

/** The direction a text's first strong letter gives, by its bidi class
 *  (UAX #9 P2): L, or R or AL, and null where it has none. A neutral of
 *  an Arabic or a Hebrew block, U+06E9's place of sajdah among them, is no
 *  strong letter, where a range of the blocks took it for one. */
function strongDirection(text: string): 'ltr' | 'rtl' | null {
  const { getBidiCharTypeName } = bidiJs();
  for (const letter of text) {
    const type = getBidiCharTypeName(letter);
    if (type === 'L') return 'ltr';
    if (type === 'R' || type === 'AL') return 'rtl';
  }
  return null;
}

function layoutInlineIn(block: Box, options: InlineOptions): InlineResult {
  const result = layoutLines(block, options);
  const hung = HUNG_ENDS.get(block);
  if (hung) noteHung(result.lines, hung);
  const clamp = options.clamp?.lines;
  // A clamped block shows its first lines and is as tall as they are. The
  // one-layout paths below had the engine cut them, with its ellipsis; a
  // block laid out a line at a time — an image on a line, a float beside
  // it — is cut here, and ends where its last line does, with none.
  if (clamp !== undefined && result.lines.length > clamp) {
    const lines = result.lines.slice(0, clamp);
    keepRows(lines);
    const last = lines[clamp - 1];
    let widest = 0;
    for (const line of lines) widest = Math.max(widest, line.width);
    return {
      lines,
      height: last ? last.y + last.height : 0,
      width: widest,
      cut: true,
    };
  }
  return result;
}

/**
 * Where a clamp keeps a line whose text's layout runs on past it, the rows
 * of the layout it keeps: a layout is drawn whole, so the lines the clamp
 * dropped would be drawn with the ones it kept. Cut to them as a column
 * cuts a layout to its rows (`COLUMN_ROWS`), from its top where the kept
 * lines start it, and to the foot of the last line kept.
 */
function keepRows(lines: readonly LineBox[]): void {
  const kept = new Map<LineText['layout'], LineText[]>();
  for (const line of lines) {
    for (const text of line.texts) {
      const texts = kept.get(text.layout);
      if (texts) texts.push(text);
      else kept.set(text.layout, [text]);
    }
  }
  for (const [layout, texts] of kept) {
    let last = -1;
    let top = Infinity;
    let bottom = -Infinity;
    let first = false;
    for (const text of texts) {
      const natural = layout.lines[text.layoutLine];
      if (!natural) continue;
      last = Math.max(last, text.layoutLine);
      top = Math.min(top, natural.y);
      bottom = Math.max(bottom, natural.y + natural.height);
      if (text.layoutLine === 0) first = true;
    }
    // all of the layout is kept: nothing to cut
    if (last < 0 || last >= layout.lines.length - 1) continue;
    const rows = { top: first ? -CLAMP_REACH : top, bottom };
    for (const text of texts) COLUMN_ROWS.set(text, rows);
    columned.any = true;
  }
}

/** How far above its first row a layout a clamp cuts may draw: a glyph
 *  taller than its line. */
const CLAMP_REACH = 2048;

/**
 * The cut a block's text is laid out with, as the engine takes it: the
 * lines a line-clamp container leaves it, or the one line of a
 * `white-space: nowrap` block
 * that clips with `text-overflow: ellipsis` — Tailwind's `truncate`, cut at
 * the box's width with an ellipsis. That line is laid out unwrapped and
 * cut where the box ends, inside a word if need be, as a browser cuts it,
 * by an engine that reads `wrap` (ntk from 8.13.0); one that does not
 * wraps it first and ends it after the word that fits.
 */
/** A layout cut at a number of lines, with an ellipsis or with none. */
interface Cut {
  maxLines: number;
  overflow: 'clip' | 'ellipsis';
  wrap?: false;
}

function cutOf(
  style: ComputedStyle,
  clamp: InlineOptions['clamp'],
  width: number,
  /** Where `text-overflow` is read: `overflowStyleOf` the block. */
  over: ComputedStyle = style,
): Cut | null {
  // the ellipsis a clamp ends in is placed apart (`ellipsized`)
  // and lines that do not wrap stay whole under it, each as long as its
  // text, for `text-overflow` to cut (`ellipsizeLines`)
  if (clamp) {
    return wraps(style)
      ? { maxLines: clamp.lines, overflow: 'clip' }
      : { maxLines: clamp.lines, overflow: 'clip', wrap: false };
  }
  // `text-overflow` is how the line is drawn where it runs out of its
  // box, and no part of how wide it is (CSS Overflow 3, 5.1): in a box of
  // no width, which shows none of it and is what the box's content is
  // measured in at its least (`MIN_CONTENT_PROBE`), the line is left
  // whole. Cut there, ntk left the ellipsis alone, and a button whose
  // label is a `truncate` span was measured as wide as one
  if (
    linesCut(over, width) &&
    !wraps(style) &&
    over.textOverflowMark === '\u2026'
  ) {
    return { maxLines: 1, overflow: 'ellipsis', wrap: false };
  }
  return null;
}

/**
 * Whether a block's lines that run past its end edge end in an ellipsis
 * (CSS Overflow 3, 5.1): any line, wrapped or not — a word too long for its
 * line overflows as much as a line that does not wrap. The engine cuts one
 * line that does not wrap with its own `…` (`cutOf`); a line that wraps,
 * and a string `text-overflow` names, are cut a piece at a time
 * (`ellipsizeLines`), since an engine cuts no line it wraps and draws no
 * ellipsis but its own.
 */
function linesCut(over: ComputedStyle, width: number): boolean {
  return (
    over.textOverflow === 'ellipsis' &&
    over.overflowX !== 'visible' &&
    width > 0
  );
}

/** Whether the lines are cut by `text-overflow` where no one layout can:
 *  they wrap, the ellipsis is a string, or text on them is in a look of
 *  its own (`linesCut`, `markLooksApart`). */
function cutApart(
  style: ComputedStyle,
  over: ComputedStyle,
  width: number,
  items: readonly Item[],
  /** Whether a `::first-line` puts the first line in a look of its own. */
  restyled: boolean,
): boolean {
  return (
    linesCut(over, width) &&
    (restyled ||
      wraps(style) ||
      over.textOverflowMark !== '\u2026' ||
      markLooksApart(style, items) ||
      mayTurn(style, items))
  );
}

/**
 * Whether text on a block's lines may be drawn in another order than it is
 * in: `text-overflow` cuts a line where it is drawn (CSS Overflow 3, 5.1),
 * and the engine's own ellipsis cuts it where it is in the text, which in
 * a line that turns hides the wrong letters (WPT's `text-overflow-027`).
 * A right-to-left block's left-to-right letters turn too.
 */
function mayTurn(style: ComputedStyle, items: readonly Item[]): boolean {
  if (style.direction === 'rtl') return true;
  for (const item of items) {
    if (item.kind === 'text' && TURNS_RTL.test(item.run.text)) return true;
  }
  return false;
}

/** What of a run the engine's own ellipsis is drawn in. */
const MARK_LOOK = ['family', 'size', 'weight', 'style', 'color'] as const;

/**
 * Whether text on a block's lines is in another font or colour than the
 * block: the ellipsis is drawn in the block's (CSS Overflow 3, 5.1: it is
 * rendered with the block container's font and colour, WPT's
 * `text-overflow-011` and `-014`), where the engine's is in the style of
 * the span the line ends in, so such lines are cut a piece at a time
 * (`ellipsizeLines`), which sets the mark in the block's style and on its
 * baseline (`text-overflow-013`).
 */
function markLooksApart(style: ComputedStyle, items: readonly Item[]): boolean {
  let own: Record<string, unknown> | null = null;
  for (const item of items) {
    if (item.kind !== 'text' || item.control) continue;
    own ??= runFor('\u2026', style) as unknown as Record<string, unknown>;
    const run = item.run as unknown as Record<string, unknown>;
    // a `<br>`'s break, which has no look
    if (run.text === '\n') continue;
    for (const name of MARK_LOOK) if (run[name] !== own[name]) return true;
  }
  return false;
}

/**
 * The style a block's lines read `text-overflow` from, with the overflow
 * that it goes with: the block's own, or, for an anonymous block in a block
 * container, the container's. Neither property inherits, so an anonymous
 * block's own say `clip` and `visible`, and the lines the container's
 * `text-overflow` is for are its anonymous block's wherever the fix-up made
 * one: beside a block in it, and beside a float, which the fix-up wraps
 * with the text it is in. Chromium (`ShouldTruncateOverflowingText` reads
 * an anonymous block's parent), Firefox and WebKit cut those lines alike. A
 * webmail list sets its snippet behind a floated separator, and the snippet
 * was clipped mid-letter with no ellipsis. No engine cuts the anonymous item
 * of a flex or a grid container.
 *
 * The lines of an orthogonal flow's root are its frame's, which is laid out
 * across them, so the root's `overflow` along them is the other one's
 * (`OVERFLOW_TURNED`).
 */
export function overflowStyleOf(block: Box): ComputedStyle {
  let box = block;
  for (
    let parent = box.parent;
    parent &&
    box.kind === 'block' &&
    !box.el &&
    !box.pseudo &&
    (parent.kind === 'block' ||
      parent.kind === 'table-cell' ||
      parent.kind === 'table-caption');
    parent = box.parent
  ) {
    if (framed.any && FRAMES.get(parent) === box) {
      return overflowTurned(parent.style);
    }
    box = parent;
  }
  return caretBlocks.any && box.el && caretBlocks.has(box.el)
    ? uncut(box.style)
    : box.style;
}

/**
 * The blocks whose lines hold an editing host's caret, by element: what the
 * user is editing is shown whole, as far as its box shows it, and not cut
 * for an ellipsis they cannot type past (CSS Overflow 3, 5.1, which lets an
 * element being edited be drawn as `clip` draws it, as Chromium and Gecko
 * do). The element's own view says so as the caret moves
 * (`HtmlViewNode._caretBlockMoved`), and has the block laid out again.
 */
class CaretBlocks {
  /** Whether any document has had one: what each block is asked first. */
  any = false;
  private readonly _of = new WeakSet<Element>();
  has(el: Element): boolean {
    return this._of.has(el);
  }
  set(el: Element, held: boolean): void {
    if (held) {
      this.any = true;
      this._of.add(el);
    } else this._of.delete(el);
  }
}
export const caretBlocks = new CaretBlocks();

/** A block's style as its lines read it while the caret is in them. */
function uncut(style: ComputedStyle): ComputedStyle {
  if (style.textOverflow !== 'ellipsis') return style;
  let whole = UNCUT.get(style);
  if (!whole) {
    whole = { ...style, textOverflow: 'clip' };
    UNCUT.set(style, whole);
  }
  return whole;
}

const UNCUT = new WeakMap<ComputedStyle, ComputedStyle>();

/** A frame root's style with its two axes' `overflow` the other way round,
 *  as the lines of its frame have them. */
function overflowTurned(style: ComputedStyle): ComputedStyle {
  if (style.textOverflow !== 'ellipsis') return style;
  let turned = OVERFLOW_TURNED.get(style);
  if (!turned) {
    const { overflowX, overflowY } = style;
    turned = { ...style, overflowX: overflowY, overflowY: overflowX };
    OVERFLOW_TURNED.set(style, turned);
  }
  return turned;
}

const OVERFLOW_TURNED = new WeakMap<ComputedStyle, ComputedStyle>();

/**
 * Where the lines `text-overflow` cuts end while their scroll container is
 * scrolled along them: as much further on, since the ellipsis is at the
 * edge of what is shown and not of the content (CSS Overflow 3, 5.1), so a
 * user who scrolls a cut line reads the rest of it. By the container's
 * element, in device pixels from its scroll origin, which outlives its box;
 * `HtmlViewNode._scrollBox` sets it and lays the box out again.
 */
const cutScrolls = {
  any: false,
  by: new WeakMap<Element, { x: number; y: number }>(),
};

/** Note where a scroll container whose lines `text-overflow` cuts is
 *  scrolled to; answers whether that moved along its lines. */
export function noteCutScroll(box: Box, x: number, y: number): boolean {
  const { style, el } = box;
  if (!el || style.textOverflow !== 'ellipsis') return false;
  const was = cutScrolls.by.get(el);
  if (x || y) {
    cutScrolls.any = true;
    cutScrolls.by.set(el, { x, y });
  } else cutScrolls.by.delete(el);
  return vertical(style.writingMode)
    ? (was?.y ?? 0) !== y
    : (was?.x ?? 0) !== x;
}

/** How far along a block's lines the box whose `text-overflow` they are cut
 *  by (`overflowStyleOf`) is scrolled, in the coordinates they are laid
 *  out in. */
function cutScrollOf(block: Box): number {
  if (!cutScrolls.any) return 0;
  for (let box: Box | null = block; box; box = box.parent) {
    const at = box.el ? cutScrolls.by.get(box.el) : undefined;
    if (box.el || box.pseudo) {
      if (!at) return 0;
      const mode = box.style.writingMode;
      if (!vertical(mode)) return at.x;
      return mode === 'sideways-lr' ? -at.y : at.y;
    }
  }
  return 0;
}

function layoutLines(block: Box, options: InlineOptions): InlineResult {
  let collected: Item[] = [];
  const statics: StaticMark[] = [];
  const floatCount = collect(
    block,
    collected,
    options.width,
    options.fonts,
    block.style,
    !!options.floatBoxes,
    statics,
  );
  collected = withoutIsolates(collected, statics, block.style);
  // the opening punctuation trimmed for what is before it, by where each
  // is in the document's text, which a line that starts at one sets whole
  const trimmedAfter: number[] = [];
  const spaced = spacingTrimmed(
    joinedAtEdges(
      autospaced(collected, statics, block.style, options.fonts),
      statics,
    ),
    statics,
    block.style.writingMode === 'vertical-rl' ||
      block.style.writingMode === 'vertical-lr',
    options.untrimmedAt,
    trimmedAfter,
    options.startTrimmedAt,
    options.endTrimmedAt,
  );
  if (!options.endTrimmedAt && trimsEnds(block, spaced, options)) {
    return trimEnds(block, options, spaced);
  }
  const hanging = hangingOf(spaced);
  const items = hanging
    ? hungPunctuation(block, spaced, statics, options)
    : spaced;
  // the stops and commas at its lines' ends that hang, found line by line
  if (hanging?.end && options.fonts && !options.hungAt) {
    return hangEnds(block, options, items);
  }
  if (options.oghamAt) removeOgham(items, options.oghamAt);
  if (options.unhyphenated) holdHyphens(items, options.unhyphenated);
  if (!hanging) {
    HUNG_FIRST.delete(block);
    HUNG_ENDS.delete(block);
  }
  if (options.fonts) rubyOverhang(items, options.fonts);
  if (options.fit) {
    scaleForFit(items, options.fit, block, options.fonts);
  }
  // the paragraphs of a block of `unicode-bidi: plaintext`, each in the
  // direction its own text gives it, where they are not all of one
  const paragraphs =
    block.style.unicodeBidi === 'plaintext' && floatCount === 0
      ? plaintextParagraphs(block, items)
      : null;
  let result = paragraphs
    ? layoutParagraphs(block, options, paragraphs)
    : linesOf(block, roomForCluster(block, options, items), items, floatCount);
  const held = hyphenLimited(block, result.lines, options.unhyphenated);
  if (held) return layoutLines(block, { ...options, unhyphenated: held });
  // an ogham space mark a line ends on goes, which is known once it has,
  // and a ruby column's base ends no line of its own
  if (
    !inRubyColumn(block) &&
    items.some((item) => item.kind === 'text' && /\u1680/.test(item.run.text))
  ) {
    const ending = endingOgham(items, result.lines, options.oghamAt);
    if (ending.length) {
      return layoutLines(block, {
        ...options,
        oghamAt: [...(options.oghamAt ?? []), ...ending],
      });
    }
  }
  // `text-spacing-trim` trims no pair a line breaks between: an opening
  // punctuation a line starts at is set whole, and the lines are made
  // again with it so, as often as that moves a break onto another
  if (trimmedAfter.length) {
    const starting = trimmedAfter.filter((at) =>
      result.lines.some((line) => line.textStart === at),
    );
    if (starting.length) {
      return layoutLines(block, {
        ...options,
        untrimmedAt: [...(options.untrimmedAt ?? []), ...starting],
      });
    }
  }
  // and an opening punctuation a line starts at is set at half its width
  // where `text-spacing-trim` trims a line's start, as often as that
  // moves a break so that another line starts at one
  const startTrimmed = startTrimmedLines(items, result.lines, options);
  if (startTrimmed.length) {
    return layoutLines(block, {
      ...options,
      startTrimmedAt: [...(options.startTrimmedAt ?? []), ...startTrimmed],
    });
  }
  // `text-wrap: balance` on lines made a piece at a time, which the
  // one-layout paths balance for themselves
  if (LINE_AT_A_TIME.has(result) && options.balanceInset === undefined) {
    result = balancedLines(block, options, result) ?? result;
  }
  // lines made a piece at a time that `text-wrap: pretty` would break
  // otherwise, made again with its breaks asked for — and kept where the
  // engine broke where it was asked to
  const again = PRETTY_AGAIN.get(result);
  if (again) {
    const better = layoutLines(block, { ...options, prettyAt: again });
    if (brokenAt(better.lines, result.lines.length, again)) return better;
  }
  // `text-fit`: each line's text scaled to fill it, the lines made again
  // at the breaks they had — and kept where the engine broke at each
  // A line made of several pieces rounds each up, and comes to more than its
  // room by the sum: a quarter of a pixel short, it holds them
  for (const short of options.fit ? [] : [0, 0.25]) {
    const fit = fitLines(
      block,
      options,
      items,
      result.lines,
      floatCount,
      short,
    );
    if (!fit) break;
    const fitted = fittedLayout(block, { ...options, ...fit });
    if (sameStarts(fitted.lines, result.lines)) {
      fittedFaces(block, items, fit.fit!, fitted.lines, options.fonts!);
      return fitted;
    }
  }
  // whichever way the lines were made, one pass over them
  if (statics.length) {
    staticPositions(statics, items, result.lines, block, options);
  }
  return result;
}

/**
 * `text-fit` (CSS Text 5, 2): what each line's text is scaled by, and the
 * spaces its lines end on, for its lines to be made again at those breaks
 * with each line's runs at their sizes times its factor. Null where it
 * fits nothing: `none`, a probe of the block's width, a vertical line, and
 * a block beside a float, which would move a line's room as it grew
 * (where the specification turns it off).
 *
 * As Chrome 158 does it: a line's factor is its scalable text and the room
 * it has, over its scalable text — what is not scaled being its atomics,
 * the edges of its inline boxes, its fixed letter spacing and its indent —
 * and `consistent`, the mode a fit names none of, scales every line by the
 * least; then `grow` takes no factor under 1 and `shrink` none over, and a
 * percentage is the most `grow` takes, or the least `shrink` does, where it
 * is that side of 100%. `per-line` leaves the last line, and one a forced
 * break ends, as they are. The lines keep where they broke, so a line that
 * broke anywhere but at a space or a forced break, which no separator can
 * ask for, fits nothing (`separateAt`).
 */
function fitLines(
  block: Box,
  options: InlineOptions,
  items: Item[],
  lines: LineBox[],
  floatCount: number,
  /** How far short of its room a line is scaled to. */
  short: number,
): Pick<InlineOptions, 'fit' | 'prettyAt'> | null {
  const setting = block.style.passiveInherited['text-fit'];
  if (!setting || setting.startsWith('none') || !lines.length) return null;
  if (!options.fonts || !Number.isFinite(options.width)) return null;
  // an upright cell is an em long by its spacing, which does not scale here
  if (items.some((it) => it.kind === 'text' && uprightGlyphOf(it.run))) {
    return null;
  }
  if (floatCount > 0 || (options.floats && !options.floats.isEmpty)) {
    return null;
  }
  const words = setting.split(' ');
  const grow = words[0] === 'grow';
  const mode = /^per-line/.test(words[1] ?? '') ? words[1] : 'consistent';
  const pct = /%$/.test(words[words.length - 1])
    ? parseFloat(words[words.length - 1]) / 100
    : NaN;
  // what of each line's text is where in the document, for its spacing and
  // what ends it
  const texts = items.filter(
    (it): it is Extract<Item, { kind: 'text' }> =>
      it.kind === 'text' && !it.control,
  );
  const charAt = (at: number): string => {
    for (const it of texts) {
      if (at >= it.start && at < it.start + it.length) {
        return it.run.text[at - it.start] ?? '';
      }
    }
    return '';
  };
  const indents = blockIndents(block, options.width);
  const raw = lines.map((line, i) => {
    let fixed = 0;
    for (const atomic of line.atomics) fixed += atomic.box.width;
    for (const edge of line.edges ?? []) fixed += edge.width;
    for (const it of texts) {
      const from = Math.max(it.start, line.textStart);
      const to = Math.min(it.start + it.length, line.textEnd);
      if (to > from) {
        const spacing = (it.run.letterSpacing ?? 0) - scalingSpacing(it);
        fixed += (to - from) * Math.max(0, spacing);
      }
    }
    const scalable = line.width - fixed;
    const room = options.width - (i === 0 ? indents.first : 0) - line.width;
    // one with no text to scale has no say in how far the others are
    if (!(scalable > 0)) return Infinity;
    if (Math.abs(room) < 0.01) return 1;
    return (scalable + room - short) / scalable;
  });
  const clamp = (f: number): number => {
    let out = grow ? Math.max(1, f) : Math.min(1, f);
    if (grow && pct >= 1) out = Math.min(out, pct);
    if (!grow && pct <= 1) out = Math.max(out, pct);
    return out;
  };
  const forced = (line: LineBox): boolean =>
    charAt(line.textEnd) === '\n' || charAt(line.textEnd - 1) === '\n';
  const least = Math.min(...raw);
  if (least === Infinity) return null;
  const factors = lines.map((line, i) => {
    if (mode === 'consistent') return clamp(least);
    if (raw[i] === Infinity) return 1;
    if (mode === 'per-line' && (i === lines.length - 1 || forced(line))) {
      return 1;
    }
    return clamp(raw[i]);
  });
  if (factors.every((f) => f === 1)) return null;
  // the space each soft break is at, which is made a line separator
  const at: number[] = [];
  for (let i = 0; i + 1 < lines.length; i += 1) {
    if (forced(lines[i])) continue;
    const space = lines[i + 1].textStart - 1;
    // one no separator can ask for, after an inline block or in a word,
    // is kept only where the scaled lines break there too (`sameStarts`)
    if (/^[ \t]$/.test(charAt(space))) at.push(space);
  }
  return {
    fit: { starts: lines.map((l) => l.textStart), factors },
    prettyAt: at,
  };
}

/** How much of a text's letter spacing is a percentage of its font size,
 *  the word spacing of a separator's run with it, and so grows with its
 *  text as a length does not. */
function scalingSpacing(item: Extract<Item, { kind: 'text' }>): number {
  const style = item.box.style;
  if (!style.letterSpacingPct && !style.wordSpacingPct) return 0;
  const spacing = item.run.letterSpacing ?? 0;
  const words =
    style.wordSpacing !== 0 &&
    Math.abs(spacing - style.letterSpacing - style.wordSpacing) < 1e-6;
  return (
    style.letterSpacing -
    style.letterSpacingFixed +
    (words ? style.wordSpacing - style.wordSpacingFixed : 0)
  );
}

/** The line a place is on, of lines that start at `starts`. */
function lineAtStart(starts: readonly number[], at: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** A style at a factor of its font size, which `text-fit` sets a line in:
 *  a line height that is a number is of it, and a length is not. */
export function fittedStyle(style: ComputedStyle, f: number): ComputedStyle {
  if (f === 1) return style;
  let by = FITTED_STYLES.get(style);
  if (!by) FITTED_STYLES.set(style, (by = new Map()));
  let fitted = by.get(f);
  if (!fitted) {
    fitted = {
      ...style,
      textSize: style.textSize * f,
      fontSize: style.fontSize * f,
    };
    if (style.underlineOffset !== null && style.textUnderlineOffsetPct) {
      fitted.underlineOffset =
        style.underlineOffset +
        (style.textUnderlineOffsetPct / 100) * style.fontSize * (f - 1);
    }
    by.set(f, fitted);
  }
  return fitted;
}

/** A box's style on a line, at the size `text-fit` set the line in. */
export function fittedOn(
  style: ComputedStyle,
  line: LineBox | undefined,
): ComputedStyle {
  return fittedStyle(style, (line && FIT_FACTORS.get(line)) ?? 1);
}

const FITTED_STYLES = new WeakMap<ComputedStyle, Map<number, ComputedStyle>>();

/** Each text item at its line's size for `text-fit` (`fitLines`), cut
 *  where a line starts inside it. */
function scaleForFit(
  items: Item[],
  fit: NonNullable<InlineOptions['fit']>,
  block: Box,
  fonts: FontsLike | null,
): void {
  const base = block.style.textSize;
  const { starts, factors } = fit;
  const scaled = factors.every((f) => f === factors[0]) ? block : null;
  const lineOf = (at: number): number => lineAtStart(starts, at);
  for (let k = 0; k < items.length; k += 1) {
    const item = items[k];
    if (item.kind !== 'text') continue;
    if (item.control) {
      // the autospace room, which is ems of the text's size
      const f = factors[lineOf(item.start)];
      if (item.room && f !== 1) {
        item.run = {
          ...item.run,
          size: (item.run.size ?? base) * f,
          letterSpacing: (item.run.letterSpacing ?? 0) * f,
        };
      }
      continue;
    }
    // cut at the first line start inside it; the rest is the next item
    const end = item.start + item.length;
    const cut = starts.find((s) => s > item.start && s < end);
    if (cut !== undefined && item.run.text.length === item.length) {
      const n = cut - item.start;
      items.splice(k + 1, 0, {
        ...item,
        start: cut,
        length: item.length - n,
        run: { ...item.run, text: item.run.text.slice(n) },
      });
      item.length = n;
      item.run = { ...item.run, text: item.run.text.slice(0, n) };
    }
    const f = factors[lineOf(item.start)];
    if (f !== 1) {
      const scaling = scalingSpacing(item);
      item.run = {
        ...item.run,
        size: (item.run.size ?? base) * f,
        ...(scaling && {
          letterSpacing: (item.run.letterSpacing ?? 0) + scaling * (f - 1),
        }),
      };
      if (fonts) fitRules(item.run, item.box, scaled, f, fonts);
    }
  }
}

/** A run's rules at the size `text-fit` gave its line: an `auto` thickness
 *  and a percentage `text-underline-offset` are of it, and an overline is on
 *  its ascent. One placed by its face's file or under its content area is
 *  left where it was. `scaled` is the block whose own style is the scaled
 *  one already, where every line is scaled alike (`fittedLayout`). */
function fitRules(
  run: TextRun,
  text: Box,
  scaled: Box | null,
  f: number,
  fonts: FontsLike,
): void {
  if (!run.underline && !run.strike && !run.overline) return;
  const { style } = text;
  const boxes = decoratingBoxes(text).reverse();
  const setter = (line: string): Box | undefined =>
    boxes.find((at) => at.style.textDecorationLine.includes(line));
  if (
    style.writingMode === 'horizontal-tb' &&
    passiveValue(style.passiveInherited, 'text-underline-position') === 'auto'
  ) {
    // a thickness that came down to the text as a length, `auto` or a
    // percentage where it was set, is of the scaled size as well
    const thick = (line: string, own: number | null): number | null => {
      const set = setter(line)?.style;
      if (own === null || !set) return own;
      if (set.textDecorationThickness === null) return own * f;
      const pct = set.textDecorationThicknessPct / 100;
      // the block's own font size is the scaled one already
      const size = set === scaled?.style ? set.fontSize / f : set.fontSize;
      return own + pct * size * (f - 1);
    };
    ruleRun(run, {
      ...fittedStyle(style, f),
      underlineThickness: thick('underline', style.underlineThickness),
      lineThroughThickness: thick('line-through', style.lineThroughThickness),
      overlineThickness: thick('overline', style.overlineThickness),
    });
  }
  const over = run.overlineAscent !== undefined && setter('overline');
  if (over && over !== scaled) {
    run.overlineAscent = faceExtent(fonts, fittedStyle(over.style, f)).ascent;
  }
}

/**
 * What `text-fit` scaled, said where it is read after the lines: each
 * line's factor (`FIT_FACTORS`), and each inline box's face, where it draws
 * one, at the factor of the first line its text is on — every line's, in
 * the `consistent` mode a fit names by default.
 */
function fittedFaces(
  block: Box,
  items: readonly Item[],
  fit: NonNullable<InlineOptions['fit']>,
  lines: readonly LineBox[],
  fonts: FontsLike,
): void {
  lines.forEach((line, i) => {
    if (fit.factors[i] !== 1) FIT_FACTORS.set(line, fit.factors[i]);
  });
  const seen = new Set<Box>();
  for (const item of items) {
    if (item.kind !== 'text' || item.control) continue;
    let i = 0;
    while (i + 1 < fit.starts.length && fit.starts[i + 1] <= item.start) {
      i += 1;
    }
    const f = fit.factors[i];
    for (let box = item.box.parent; box && box !== block; box = box.parent) {
      if (seen.has(box)) continue;
      seen.add(box);
      const face = box.decoration ?? PADDED_FACES.get(box);
      if (f === 1 || !face || face === NO_EXTENT) continue;
      // asked at the size, whose ascent is whole pixels, and not scaled from
      // the smaller font's, whose rounding grew with it
      const scaled = contentAreaOf(fonts, fittedStyle(box.style, f));
      if (box.decoration) box.decoration = scaled;
      else PADDED_FACES.set(box, scaled);
    }
  }
}

/**
 * The lines `text-fit` makes again, with the block's own face scaled too
 * where every line is scaled alike, as the strut that holds a line open is
 * in Chrome: a line shrunk to fit is as tall as its smaller text.
 */
function fittedLayout(block: Box, options: InlineOptions): InlineResult {
  const factors = options.fit!.factors;
  const f = factors[0];
  if (f === 1 || factors.some((x) => x !== f)) {
    return layoutLines(block, options);
  }
  const style = block.style;
  block.style = fittedStyle(style, f);
  try {
    return layoutLines(block, options);
  } finally {
    block.style = style;
  }
}

/** Whether two sets of lines start at the same places. */
function sameStarts(a: readonly LineBox[], b: readonly LineBox[]): boolean {
  return (
    a.length === b.length && a.every((l, i) => l.textStart === b[i].textStart)
  );
}

/** The lines of a block's inline content, gathered into `items`, their
 *  leading shared as the block's dominant baseline has it
 *  (`centralLines`). */
function linesOf(
  block: Box,
  options: InlineOptions,
  items: Item[],
  floatCount: number,
): InlineResult {
  return withCentralLines(block.style, () =>
    layLinesOf(block, options, items, floatCount),
  );
}

function layLinesOf(
  block: Box,
  options: InlineOptions,
  items: Item[],
  floatCount: number,
): InlineResult {
  let fonts = options.fonts;
  const placing = options.floatBoxes;
  // empty inline boxes with an outline make no line of their own
  // (`outlineAlone`)
  const bare =
    items.length > floatCount &&
    items.every(
      (item) =>
        item.kind === 'float' ||
        (item.kind === 'edge' && outlineAlone(item.box)),
    );
  if (items.length === floatCount || bare || !fonts) {
    // no line to wait for: the floats go at the top
    const placed: Box[] = [];
    for (const item of items) {
      if (item.kind === 'float') {
        placing!.size(item.box);
        placing!.place(item.box, options.startY);
        placed.push(item.box);
      }
    }
    if (!placed.length) return EMPTY;
    return { ...EMPTY, floatRow: besideLines([], placed, options.startY) };
  }
  // text a box's background shows through (`background-clip: text`): its
  // layouts are made through a recorder, so paint can lay the same text out
  // again with no ink of its own and fill it with that background
  if (options.clipText && clipsText(items)) {
    CLIPPED_TEXT.add(block);
    fonts = recording(fonts);
  }
  // small capitals the face does not have, made of its capitals
  const vertical =
    framed.any && block.style.writingMode !== 'horizontal-tb' && inFrame(block);
  synthesizeSmallCaps(items, fonts, vertical);
  hyphensOfFace(items, fonts);
  // a `::first-line`'s own word spacing goes on its spaces, runs of their own
  if (options.firstLineStyle) {
    spacesApart(items, block, options.firstLineStyle);
  }
  // the characters a vertical line sets upright, each in an em of its own
  // (`uprightItems`); and `vertical-lr`'s lines, made a piece at a time so
  // that each can be put back across the frame alone (`reflectFrame`)
  if (vertical) uprightItems(items, fonts, block.style.writingMode);
  // and across, the ideographic spaces a line may end on, as spaces; but
  // not in a ruby column's base or annotation, whose text is in the line
  // around the column, where it ends nothing (`inRubyColumn`)
  else if (!inRubyColumn(block))
    hangIdeographic(items, fonts, block.style.textAlign === 'justify');
  // a vertical line's dominant baseline is the central one, where its text
  // is not set sideways (CSS Writing Modes 4, 4.2): what is on it in
  // another font is lined up by its middle
  const central = vertical && centralBaseline(block.style);
  const apart = vertical && block.style.writingMode === 'vertical-lr';
  // A block that does not wrap holding text that does (CSS Text 3, 5.1:
  // whether a line breaks between two characters is the call of the
  // nearest element holding both) is laid out as a paragraph that wraps,
  // with what does not wrap held together, the block's own text with it
  const blockStyle = wrapsWithin(block.style, items)
    ? wrappingStyle(block.style)
    : block.style;
  // A block that does not wrap holds all its text so too: the engine shapes
  // apart what a line may break between, and a `pre`'s line breaks nowhere,
  // so a font's rules see it whole, as in a browser
  holdNoWrap(items, block, wraps(blockStyle));
  // one walk for what few paragraphs have: text that casts a shadow, and a
  // tab, which only a `white-space` that keeps it leaves — so no text is
  // searched for one where it cannot be
  let tabbed = false;
  // each list of shadows, which the styles that cast it share
  let shadowed: Set<BoxShadow[]> | null = null;
  // and the widest pen its glyphs' outlines are drawn with
  let stroked = 0;
  // and text that keeps its spaces where its lines wrap, whose spaces a
  // line may end on (`hangPreserved`)
  let keepsSpaces = false;
  // and what keeps them as `break-spaces` does (`layoutBreakSpaces`)
  let breakSpaced = false;
  for (const item of items) {
    if (item.kind !== 'text' || item.control) continue;
    const style = item.box.style;
    const shadows = drawnShadows(style.textShadow);
    if (shadows) (shadowed ??= new Set()).add(shadows);
    if (style.textStrokeWidth > stroked) stroked = style.textStrokeWidth;
    if (style.whiteSpace === 'pre-wrap') keepsSpaces = true;
    // and ideographic spaces, which hang wherever white space collapses
    if ((item.run as IdeographicRun).ideographic !== undefined) {
      keepsSpaces = true;
    }
    if (style.breakSpaces && style.whiteSpace === 'pre-wrap') {
      breakSpaced = true;
    }
    if (
      !tabbed &&
      (style.whiteSpace === 'pre' || style.whiteSpace === 'pre-wrap') &&
      item.run.text.includes('\t')
    ) {
      tabbed = true;
    }
  }
  if (shadowed) SHADOWED_TEXT.set(block, [...shadowed]);
  else SHADOWED_TEXT.delete(block);
  if (stroked) STROKED_TEXT.set(block, stroked);
  else STROKED_TEXT.delete(block);
  if (tabbed) {
    setTabs(
      items,
      fonts,
      block.style,
      blockIndent(block, options.width),
      wraps(block.style) ? options.width : undefined,
      TAB_ORIGINS.get(block) ?? 0,
      besideTabs(items, block.style, options),
    );
  }
  // an override on the block is one on all of its inline content (CSS 2.1
  // 9.10); its embedding or isolation is the paragraph's own direction
  const own =
    block.style.unicodeBidi === 'bidi-override' ||
    block.style.unicodeBidi === 'isolate-override'
      ? bidiControls(block.style, true)
      : overridesUpright(block)
        ? LTR_OVERRIDE
        : null;
  if (own) {
    const first = items.find(isText);
    let last: Extract<Item, { kind: 'text' }> | undefined;
    for (const item of items) if (item.kind === 'text') last = item;
    if (first && last) {
      const opening: Item[] = [];
      pushControls(opening, own[0], block, first.start);
      items.unshift(...opening);
      pushControls(items, own[1], block, last.start + last.length);
    }
  }
  reopenAfterBreaks(items);
  if (options.firstLine) firstLineColour(items, options.firstLine);
  if (options.prettyAt) separateAt(items, options.prettyAt);
  // the last of the passes over the text, since the soft hyphens it puts in
  // are at no place of the document's: into items of their own, as what
  // reads the paragraph's after its lines knows nothing of them
  const plain = items;
  if (wraps(blockStyle) && !breakSpaced && !vertical) {
    items = hyphenated(items, fonts, options.unhyphenated);
  }
  items = writeOutCapitals(items);

  const style = blockStyle;
  // and what its `text-overflow` is read from, which an anonymous block's
  // container says
  const over = overflowStyleOf(block);
  const cutScroll = cutScrollOf(block);
  const wrapWords = overflowWrapOf(style, items);
  // a line may break between any two letters, an edge between them or not
  const breaksAnywhere =
    style.wordBreak === 'break-all' || style.lineBreakAnywhere;
  const pretty =
    options.prettyAt || items !== plain
      ? null
      : prettySetting(
          block,
          items,
          options,
          keepsSpaces || breaksAnywhere,
          wrapWords,
        );
  const base = {
    family: style.fontFamily,
    size: style.textSize,
    weight: style.fontWeight,
    style: style.fontStyle,
    ...slantField(style),
    color: style.color,
  };
  const lineHeightMul = lineHeightMultiplier(fonts, style);
  // The lines the end of the text or a forced break ends take
  // `text-align-last` (CSS Text 3, 7.2), and a text that does not wrap is
  // all such lines. Where they are aligned otherwise than the rest, and
  // neither is justified — which fills a line whatever its alignment — the
  // lines are made one at a time, each aligned its own way.
  const lastAlign = lastAlignOf(style);
  const align = engineAlign(wraps(style) ? style.textAlign : lastAlign);
  const rtl = style.direction === 'rtl';
  const alignedApart =
    wraps(style) &&
    style.textAlign !== 'justify' &&
    lastAlign !== 'justify' &&
    alignShift(style.textAlign, rtl) !== alignShift(lastAlign, rtl);
  const indents = blockIndents(block, options.width);
  const indent = indents.first;
  // whether any line is indented, which no one layout of all of them can do
  const indented = !!(indents.first || indents.forced || indents.soft);

  let hasAtomics = false;
  let hasEdges = false;
  let hasOffset = false;
  let raised = false;
  // whether any text is in an inline box whose own font holds a line open
  // past the block's (`BoxRooms.deep`), which no box of a line `text-fit`
  // scaled does: its font is at the text's size and not its style's
  let deep = false;
  for (const item of items) {
    if (item.kind === 'atomic') hasAtomics = true;
    else if (item.kind === 'text') {
      // text in an inline box with a line height of its own, which an
      // inline box of no edges has as much as one with them
      if (!raised && fonts && inBoxOwningLeading(fonts, block, item.box)) {
        hasOffset = true;
        raised = true;
      }
      if (!deep && fonts && !options.fit) {
        deep = inDeeperBox(fonts, block, item.box);
      }
    } else if (item.kind === 'edge') {
      hasEdges = true;
      if (
        !onBaseline(item.box.style) ||
        (fonts && offDominant(fonts, item.box, central)) ||
        ownsLeading(fonts, block.style, item.box.style) ||
        tallerStrut(fonts, block.style, item.box)
      ) {
        hasOffset = true;
        raised = true;
      } else if (!hasOffset && laidApart(item.box)) hasOffset = true;
    }
  }
  // a float in the content is placed on the line it is on, which only the
  // line-at-a-time loop knows, as it does whatever floats are beside it
  const floated =
    floatCount > 0 ||
    (options.floats?.intersects(options.startY, Infinity) ?? false);
  // An inline box's edges take room on their lines. Where nothing else on
  // the lines has to be placed a piece at a time, they go into the one
  // layout as spacers (`spacerRun`) — which only holds where no bidi
  // reordering can move one off the side of its box it belongs to, and no
  // box between edges is moved afterwards, which needs its text apart.
  const spaced =
    hasEdges && !hasAtomics && !hasOffset && spacersHold(style, items);
  // a first line in fonts of its own is found a piece at a time, in them
  const restyled = options.firstLineStyle !== undefined;
  // and where one layout makes a line shorter than the strut, its text all
  // smaller than the block's, the lines are made a piece at a time too,
  // where every line holds it (`shortOfStrut`)
  // In a quirks-mode document the strut of a block that is no list item
  // holds a line open only where the line has text (`QUIRK_STRUTS`)
  const strut = fonts
    ? quirkStrut(strutOf(fonts, style), style.display !== 'list-item')
    : null;
  // and where one makes a line taller than its text's boxes are, a glyph
  // set in a font the box's own is not (`tallerThanBoxes`)
  const boxed: BoxRooms | null = fonts
    ? { fonts, styleOf: ownStyle, deep, fit: options.fit }
    : null;
  // and the first line holds what it is handed besides: a marker's room
  const firstStrut = withRoom(strut, options.firstStrut);
  // text with emphasis marks, whose lines make room for them a piece at a
  // time (`finishLine`)
  const emphasized = items.some(
    (item) =>
      item.kind === 'text' && (item.run as DocumentRun).emphasis !== undefined,
  );
  // lines `text-overflow` cuts where no one layout can (`cutApart`)
  const cutsApart =
    !options.clamp &&
    (cutApart(style, over, options.width, items, restyled) ||
      (cutScroll !== 0 && linesCut(over, options.width)));
  // and lines `text-fit` scales each by its own factor, whose struts differ
  const fitted = options.fit?.factors;
  const fitsApart = !!fitted && fitted.some((f) => f !== fitted[0]);
  let strutted = emphasized || cutsApart || fitsApart;

  // Inline boxes' edges as spacers in one layout, where the engine left
  // every edge on the line of the content it belongs to (`layoutSpaced`);
  // the lines a piece at a time, below, where it did not, and where a
  // clamp ends them in an ellipsis, which that layout has no way to place
  // (WPT's `block-ellipsis-004` to `-006`)
  if (
    spaced &&
    !floated &&
    !indented &&
    !alignedApart &&
    !restyled &&
    !apart &&
    !cutsApart &&
    !options.clamp?.ellipsis
  ) {
    const laid = layoutSpaced(
      block,
      items,
      base,
      style,
      options.width,
      lineHeightMul,
      align,
      fonts,
      keepsSpaces,
      pretty,
    );
    if (laid && !shortOfStrut(laid.lines, strut, firstStrut, boxed))
      return laid;
    if (laid) strutted = true;
  }

  // Text that breaks where UAX #14 does not say, in text that is all the
  // paragraph holds: a line at a time (`layoutOwnBreaks`).
  if (
    fonts &&
    wraps(style) &&
    !hasAtomics &&
    !hasEdges &&
    !raised &&
    !floated &&
    !indented &&
    !alignedApart &&
    !restyled &&
    !strutted &&
    !apart &&
    !options.clamp &&
    style.textAlign !== 'justify' &&
    lastAlign !== 'justify' &&
    cutOf(style, options.clamp, options.width, over) === null &&
    (breaksOwnWay(items) || wordsCutApart(style, items)) &&
    !fitsWhole(
      items as Extract<Item, { kind: 'text' }>[],
      base,
      style,
      options.width,
      lineHeightMul,
      fonts,
    ) &&
    movesBreaks(
      breakRulesOf(items as Extract<Item, { kind: 'text' }>[], style),
      textOfItems(items),
    )
  ) {
    const laid = layoutOwnBreaks(
      items as Extract<Item, { kind: 'text' }>[],
      base,
      style,
      options.width,
      lineHeightMul,
      align,
      fonts,
      !!options.cutsInNoRoom,
    );
    // each line as tall as `finishLine` makes it, which is all the loop
    // would do with these breaks (`restrutLines`)
    if (laid) return restrutLines(laid, strut, firstStrut, boxed);
  }

  // Spaces kept as `break-spaces` keeps them, which take room at a line's
  // end and break after each, in text that is all the paragraph holds: a
  // line at a time (`layoutBreakSpaces`). Anything else in it is laid out
  // as `pre-wrap` is, its spaces hung.
  if (
    breakSpaced &&
    wraps(style) &&
    !hasAtomics &&
    !hasEdges &&
    !raised &&
    !floated &&
    !indented &&
    !alignedApart &&
    !restyled &&
    !strutted &&
    !apart &&
    !options.clamp &&
    style.textAlign !== 'justify' &&
    lastAlign !== 'justify' &&
    cutOf(style, options.clamp, options.width, over) === null &&
    !hasControls(items)
  ) {
    const laid = layoutBreakSpaces(
      items as Extract<Item, { kind: 'text' }>[],
      base,
      style,
      options.width,
      lineHeightMul,
      align,
      fonts,
    );
    return restrutLines(laid, strut, firstStrut, boxed);
  }

  // The text-only, float-free, unindented case: one call, every line — or
  // one call per *chunk*, when the text is long and carries hard breaks.
  fast: if (
    !hasAtomics &&
    !hasEdges &&
    !raised &&
    !floated &&
    !indented &&
    !alignedApart &&
    !restyled &&
    !strutted &&
    !apart
  ) {
    // no atomics and no edges, so everything is text
    const textItems = items as Extract<Item, { kind: 'text' }>[];
    let total = 0;
    let hasNewline = false;
    for (const item of textItems) {
      total += item.length;
      if (!hasNewline && item.run.text.includes('\n')) hasNewline = true;
    }
    if (!total) return EMPTY;
    // `text-overflow` cuts every line that overflows, and a layout can cut
    // only its last: one that a forced break ends is laid out apart, a hard
    // line at a time, or the lines after the first were lost. A clamp is
    // the paragraph's, and stays one layout.
    const clamp = options.clamp;
    let cut = cutOf(style, clamp, options.width, over);
    const perLine = cut !== null && !clamp && hasNewline;
    // an embedding cannot be cut into chunks
    if (perLine && !hasControls(items)) {
      return layoutChunked(
        block,
        textItems,
        base,
        style,
        options.width,
        lineHeightMul,
        align,
        fonts,
        { chars: Infinity, hardLines: 1, cut },
        keepsSpaces,
      );
    }
    if (perLine) cut = null;
    if (total > CHUNK_TRIGGER_CHARS && hasNewline && !hasControls(items)) {
      const chunked = layoutChunked(
        block,
        textItems,
        base,
        style,
        options.width,
        lineHeightMul,
        align,
        fonts,
        CHUNKS,
        keepsSpaces,
        pretty,
      );
      if (!shortOfStrut(chunked.lines, strut, firstStrut, boxed))
        return chunked;
      strutted = true;
      break fast;
    }
    let runs: TextRun[] = [];
    let spans = new SpanMap();
    for (const item of textItems) {
      spans.addText(item);
      runs.push(item.run);
    }
    // justified lines fill their width, so where all but the last are,
    // the layout is aligned as those are
    const justifies = wraps(style) && style.textJustify !== 'none';
    const justifyRest = style.textAlign === 'justify' && justifies;
    const justifyLast = lastAlign === 'justify' && justifies;
    const layoutOptions = {
      maxWidth: wraps(style) || cut ? options.width : undefined,
      lineHeight: lineHeightMul,
      align: justifyRest && !justifyLast ? engineAlign(lastAlign) : align,
      direction: style.direction,
      overflowWrap: cutWrap(style, cut, wrapWords),
      fit: PARAGRAPH_FIT,
      ...cut,
    };
    // A paragraph the engine justifies is laid out justified at once, where
    // nothing after needs it unjustified first: one layout of the shaping
    // the paragraph keeps at each width, where it took three and shaped the
    // text again for the last. Kept spaces, a clamp, a cut and
    // `text-wrap: pretty` read the lines as they are before it.
    const justifiedAtOnce =
      (justifyRest || justifyLast) &&
      !keepsSpaces &&
      !clamp &&
      !cut &&
      !pretty &&
      engineShares(fonts, runs, justification(style, block).between) &&
      engineJustifies(
        fonts,
        runs,
        layoutOptions,
        options.width,
        justifyOption(justifyRest, justifyLast),
      );
    if (justifiedAtOnce) {
      (layoutOptions as Parameters<FontsLike['layout']>[2]).justify =
        justifyOption(justifyRest, justifyLast);
    }
    let layout = fonts.layout(runs, base, layoutOptions);
    LAYOUT_RUNS.set(layout, runs);
    const held = keepsSpaces
      ? holdAtBreaks(
          layout,
          runs,
          spans,
          fonts,
          layoutOptions.maxWidth ?? options.width,
          !cut,
        )
      : null;
    if (held) {
      runs = held;
      layout = fonts.layout(runs, base, layoutOptions);
      LAYOUT_RUNS.set(layout, runs);
    }
    if (cut && !clamp) noteCut(layout, runs, base, layoutOptions, fonts);
    // A clamp that cut the text short says so, for the clamp point after
    // it, and its last line ends in an ellipsis — as it does where the
    // clamp point falls just after the lines, more of the container after
    // them (CSS Overflow 4, 4.2).
    // What a clamp makes of the runs laid out at a width: cut to its
    // lines, and its last ending in an ellipsis. Balancing asks it again
    // at narrower widths, so it reads the runs as they were before it.
    const wholeRuns = runs;
    const wholeSpans = spans;
    const clampAt = (at: number, laid: TextLayoutLike) => {
      let runs = wholeRuns;
      let spans = wholeSpans;
      let layout = laid;
      const options = { ...layoutOptions, maxWidth: at };
      // lines that do not wrap are laid out whole (`cutOf`), and an engine
      // counts no lines it does not wrap: the clamp's are cut here
      let past = false;
      if (layout.lines.length > clamp!.lines) {
        const end = layout.lines[clamp!.lines - 1].end;
        past = inkBeyond(runs, end);
        runs = sliceRuns(runs, 0, end);
        layout = fonts.layout(runs, base, options);
      }
      const shown = layout.lines.length;
      const clampCut =
        shown > 0 &&
        shown >= clamp!.lines &&
        (past ||
          (layout.truncated ?? inkBeyond(runs, layout.lines[shown - 1].end)));
      let kept = 0;
      for (const run of runs) kept += run.text.length;
      // whether its last line ends at a break the text wraps at, with more
      // of the paragraph after it, and so is no last line of a paragraph
      let wrapped = false;
      if (
        clamp!.ellipsis &&
        shown > 0 &&
        shown === clamp!.lines &&
        (clampCut || clamp!.follows)
      ) {
        const end = layout.lines[shown - 1].end;
        wrapped = clampCut && charAt(runs, end - 1) !== '\n';
        const ended = ellipsized(
          fonts,
          textItems,
          runs,
          base,
          options,
          layout,
          at,
          style,
          !!clamp!.legacy,
        );
        layout = ended.layout;
        runs = ended.runs;
        spans = ended.spans;
        // the ellipsis is the last run, and no text of the document's
        kept = 0;
        for (let i = 0; i < runs.length - 1; i += 1) {
          kept += runs[i].text.length;
        }
      }
      return { layout, runs, spans, clampCut, kept, shown, wrapped };
    };
    // A clamp that cut the text short says so, for the clamp point after
    // it, and its last line ends in an ellipsis — as it does where the
    // clamp point falls just after the lines, more of the container after
    // them (CSS Overflow 4, 4.2).
    let clampCut = false;
    let clamped: ReturnType<typeof clampAt> | null = null;
    if (clamp) {
      clamped = clampAt(options.width, layout);
      ({ layout, runs, spans, clampCut } = clamped);
      LAYOUT_RUNS.set(layout, runs);
    }
    // `text-wrap: balance`: the lines broken at the narrowest width that
    // keeps as many of them, and then set in the whole width. Under a
    // clamp it is the lines the clamp keeps that are balanced, the
    // ellipsis on the last of them, as Chrome has it: the narrowest width
    // at which the clamp keeps as much of the text in as few lines as at
    // the whole width. So the text before a line the ellipsis displaced
    // comes down beside the ellipsis, and the ellipsis takes its room on
    // the last line, where the clamp shows one.
    let balanced = false;
    if (
      style.textWrapStyle === 'balance' &&
      layoutOptions.maxWidth !== undefined &&
      !keepsSpacesWithin(block) &&
      (!cut || (clamped && wraps(style))) &&
      style.textAlign !== 'justify' &&
      // as many lines as the clamp shows, a line the ellipsis displaced
      // among them
      (clamped?.shown ?? layout.lines.length) > 1 &&
      (clamped?.shown ?? layout.lines.length) <= BALANCE_LINES
    ) {
      const width = layoutOptions.maxWidth;
      const whole = clamped;
      const count = whole?.shown ?? layout.lines.length;
      // no word is broken to even the lines out that the lines as they are
      // keep whole (WPT's text-wrap-balance-overflow-001)
      let balancing = layoutOptions;
      if (!whole && layoutOptions.overflowWrap !== 'normal') {
        const kept: typeof layoutOptions = {
          ...layoutOptions,
          overflowWrap: 'normal',
        };
        if (within(fonts.layout(runs, base, kept), width)) balancing = kept;
      }
      const laidAt = (at: number) =>
        fonts.layout(whole ? wholeRuns : runs, base, {
          ...balancing,
          maxWidth: at,
        });
      const fits = whole
        ? (mid: number) => {
            const at = clampAt(mid, laidAt(mid));
            return at.kept >= whole.kept && at.layout.lines.length <= count;
          }
        : (mid: number) => {
            const at = laidAt(mid);
            return (
              at.lines.length <= count &&
              (balancing === layoutOptions || within(at, mid))
            );
          };
      const at = balancedWidth(fits, width, layout, count);
      if (at < width) {
        if (whole) ({ layout, runs, spans } = clampAt(at, laidAt(at)));
        else layout = laidAt(at);
        LAYOUT_RUNS.set(layout, runs);
        balanced = true;
      }
    }
    // `text-wrap: pretty`: a paragraph's last word kept off a line of its
    // own, where Blink keeps it off
    if (pretty && !cut) {
      const better = prettyLayout(
        fonts,
        runs,
        base,
        layoutOptions,
        layout,
        pretty,
      );
      if (better) ({ layout, runs } = better);
    }
    if (!justifiedAtOnce) {
      layout = justifiedLayout(
        fonts,
        runs,
        base,
        layoutOptions,
        layout,
        options.width,
        justification(style, block),
        undefined,
        !!clamped?.wrapped,
      ).layout;
    }
    const lines: LineBox[] = [];
    const widest = emitLayout(
      layout,
      spans,
      0,
      0,
      lines,
      layoutOptions.maxWidth === undefined
        ? unwrappedPlacer(style, options.width, true)
        : balanced
          ? unwrappedPlacer(style, options.width, false)
          : null,
    );
    if (keepsSpaces) hangLines(lines, 0, runs, fonts, rtl);
    // a clamp's and a cut's lines are the one layout's to make, and a face
    // it fell back to makes a line of a `line-height` of its own taller
    // there as anywhere: made as tall as the strut and the boxes say, and
    // each drawn on its own where that moved them apart (WPT's
    // `webkit-line-clamp-008`)
    let height = layout.height;
    if (
      (clamp || cut) &&
      !(strut && QUIRK_STRUTS.has(strut)) &&
      shortOfStrut(lines, strut, firstStrut, boxed)
    ) {
      const laid = { lines, height, width: widest };
      height = restrutLines(laid, strut, firstStrut, boxed).height;
      if (layout.lines.length > 1) {
        detachLines(lines, layout, style, fonts, base, lineHeightMul);
      }
    }
    // a clamp's lines that run past the box are cut by `text-overflow`
    // too, each but where the clamp's own ellipsis left room
    let clampWidest = widest;
    if (clamp && linesCut(over, options.width)) {
      clampWidest = ellipsizeLines(
        lines,
        style,
        over,
        options,
        fonts,
        base,
        lineHeightMul,
        cutScroll,
      );
      detachUncut(lines, layout, style, fonts, base, lineHeightMul);
    }
    // a clamp and a cut are the one layout's to make
    if (!clamp && !cut && shortOfStrut(lines, strut, firstStrut, boxed)) {
      strutted = true;
      break fast;
    }
    return clampCut
      ? { lines, height, width: clampWidest, cut: true }
      : { lines, height, width: clampWidest };
  }

  // --- the general case: line at a time -------------------------------------
  // the paragraph's bidi levels, where anything in it can be reordered: a
  // line is laid out a piece at a time here, and its pieces are ordered by
  // them (`levelPieces`)
  const paraBidi = fonts ? paragraphBidi(block, items, rtl) : null;
  const lines: LineBox[] = [];
  let widest = 0;
  let y = 0;
  let index = 0;
  let offset = 0;
  let open = openLine(indent);
  /** Start edges waiting for the content they belong to: an inline box's
   *  opening margin, border and padding go on the line its first content
   *  goes on, so they are placed with it, never left at a line's end. */
  let pending: Extract<Item, { kind: 'edge' }>[] = [];
  let pendingWidth = 0;
  /** Place the open line's content against `left` from here on: what is
   *  on it already moves with it. Each piece is placed against the room of
   *  its own height, and the line's lines up by the left it ends on, so a
   *  piece that only set the new left — text after an inline-block that
   *  reached past a float's shape — left the block where the taller band
   *  had it, and the line's alignment moved it on again by the difference. */
  const leftTo = (left: number): void => {
    if (!isEmpty(open) && left !== open.left) {
      const dx = left - open.left;
      for (const text of open.texts) text.drawX += dx;
      for (const placed of open.atomics) placed.x += dx;
      for (const edge of open.edges) edge.x += dx;
    }
    open.left = left;
  };
  const placePending = (left: number): void => {
    leftTo(left);
    for (const edge of pending) {
      const placed: EdgePlacement = {
        box: edge.box,
        side: 'start',
        x: left + open.x,
        width: edge.width,
      };
      open.edges.push(placed);
      open.order.push({ kind: 'edge', at: open.x, item: placed });
      open.x += edge.width;
    }
    pending = [];
    pendingWidth = 0;
  };
  /** Floats met on a line they did not fit beside: they go at the top of
   *  the next line, as the line they were met on closes. */
  let deferred: Box[] = [];
  /** Every float placed, in order, for the lines they stand beside. */
  const floatsPlaced: Box[] = [];
  const placeDeferred = (): void => {
    for (const box of deferred) {
      options.floatBoxes!.place(box, options.startY + y);
      floatsPlaced.push(box);
    }
    deferred = [];
  };

  // How tall a line is taken to be before it is made, for its room beside
  // the floats: the paragraph's strut, a line of its text. An item taller
  // asks over its own height, and the line made over its whole (`close`).
  // A 1.4em guess put a line of `line-height: 0` below floats it fitted
  // beside.
  const guess = strut ? strut.ascent + strut.descent : style.fontSize * 1.4;
  const lifts =
    raised && fonts
      ? new Lifts(
          fonts,
          block.style,
          // every line's alike, where they are (`fittedLayout`)
          fitted && !fitsApart
            ? (box) =>
                // whose style is the scaled one while its lines are made
                box === block ? box.style : fittedStyle(box.style, fitted[0])
            : ownStyle,
          central,
        )
      : null;
  const restShift = alignShift(style.textAlign, rtl);
  const lastShift = alignShift(lastAlign, rtl);
  // a justified line fills its room, whatever made it a piece at a time
  const justify = justification(style, block);
  const lineJustify: LineJustify | null =
    fonts && (justify.rest || justify.last)
      ? {
          fonts,
          base,
          options: {
            lineHeight: lineHeightMul,
            align: 'left',
            direction: style.direction,
            overflowWrap: wrapWords,
            fit: PARAGRAPH_FIT,
          },
          between: justify.between,
          around: justify.around,
        }
      : null;
  // The first line in its `::first-line` fonts, until a line is closed
  const lineOne = options.firstLineStyle
    ? firstLineSetting(
        block,
        items,
        options.firstLineStyle,
        fonts,
        strut,
        lineJustify,
        options.fit,
      )
    : null;
  /** Close the open line; `last` where the text or a forced break ends it,
   *  which `text-align-last` aligns. */
  const close = (last = false): void => {
    const onFirst = lineOne !== null && !lines.length;
    // what holds the line open, and raises what is on it, in the sizes
    // `text-fit` gave the line, where its lines' differ
    const f = fitsApart ? (fitted[lines.length] ?? 1) : 1;
    const own = onFirst ? lineOne.style : style;
    const held =
      f === 1
        ? onFirst
          ? lineOne.strut
          : strut
        : quirkStrut(
            strutOf(fonts!, fittedStyle(own, f)),
            style.display !== 'list-item',
          );
    const raises =
      f === 1 || !raised
        ? onFirst
          ? lineOne.lifts
          : lifts
        : new Lifts(
            fonts!,
            fittedStyle(own, f),
            (box) =>
              fittedStyle(onFirst ? lineOne.boxed.styleOf(box) : box.style, f),
            central,
          );
    const levels: LineLevels | null = paraBidi
      ? {
          bidi: paraBidi,
          fonts: fonts!,
          base: onFirst ? lineOne.base : base,
          lineHeight: onFirst ? lineOne.lineHeight : lineHeightMul,
        }
      : null;
    const line = finishLine(
      open,
      y,
      // the room beside the floats over the whole line box, which an
      // inline-block can make taller than its text (CSS 2.1 9.5)
      (height) => bandAt(options, y, Math.max(height, guess)),
      last || !wraps(style) ? lastShift : restShift,
      rtl,
      lines.length ? held : withRoom(held, options.firstStrut),
      raises,
      (last || !wraps(style) ? justify.last : justify.rest)
        ? onFirst
          ? lineOne.justify
          : lineJustify
        : null,
      levels,
      emphasized ? fonts : null,
      onFirst ? lineOne.boxed : boxed,
    );
    if (!line) {
      open = openLine(last ? indents.forced : indents.soft);
      placeDeferred();
      return;
    }
    // a ruby column that came to nothing stands where the empty inline box it
    // is would have its text, which what is positioned in it is placed from
    // (WPT's abs-in-ruby-base), and not on the baseline as an atomic does
    if (annotated.any && fonts && line.height > 0) {
      for (const placed of line.atomics) {
        if (!emptyRubyColumn(placed.box)) continue;
        const { ascent } = faceExtent(fonts, placed.box.style);
        placed.y = line.y + line.baseline - ascent;
      }
    }
    // A line with no text on it — a control, an image or an inline-block
    // that wrapped on its own — stands where the text around it does: an
    // empty range at the end of the line before, not at 0. What finds a
    // line by its text binary-searches these ranges as sorted
    // (`lineBands`, `caretAt`), and a textless line at 0 after a line of
    // text sent the search past every line: a `<label>` on the line
    // before a submit button that wrapped measured as no box at all.
    if (!line.texts.length && lines.length) {
      line.textStart = line.textEnd = lines[lines.length - 1].textEnd;
    }
    lines.push(line);
    widest = Math.max(widest, line.width);
    y += line.height;
    // the next line's indent: after a forced break where `each-line` says
    // so, and every line but those under `hanging`
    open = openLine(last ? indents.forced : indents.soft);
    placeDeferred();
  };

  // the room a line breaks in, less what balancing takes off its end
  const inset = options.balanceInset ?? 0;
  const narrowed = (band: { left: number; right: number }) =>
    inset ? { left: band.left, right: band.right - inset } : band;
  while (index < items.length) {
    const band = narrowed(bandAt(options, y, guess));
    const available = band.right - band.left;
    const item = items[index];
    const onFirst = lineOne !== null && !lines.length;
    const lineItems = onFirst ? lineOne.items : items;
    const lineBase = onFirst ? lineOne.base : base;

    if (item.kind === 'float') {
      // No higher than the top of the line it is met on (CSS 2.1 9.5.1):
      // at that top where it fits beside what the line holds already, and
      // what the line holds moves over for it; under the line where it
      // does not, with the rest of the line's content still on the line.
      // Where the line cannot break at the float, what follows it up to
      // where it can is on the line too, and has to fit beside it as well,
      // as browsers place one: `nowrap` text it is in the middle of runs on
      // past it otherwise, under it.
      const outer = options.floatBoxes!.size(item.box);
      // and after a float that waits for the next line, since none goes
      // higher than one before it (9.5.1, rule 5)
      // the white space the line ends on so far is removed at its end, and
      // takes none of the room (CSS Text 3, 4.1.2): a float after `A ` fits
      // beside the `A`. Not where white space is kept: `pre-wrap`'s and
      // `break-spaces`' take room for a float, as Chrome has it
      const held = keepsSpaces ? open.x : open.x - Math.max(0, open.hang);
      let fits =
        !deferred.length &&
        (isEmpty(open) || held + pendingWidth + outer <= available + FIT_SLACK);
      if (fits && !isEmpty(open) && !breaksAtEnd(open, style)) {
        const after = unbreakableAfter(
          lineItems,
          index + 1,
          style,
          fonts!,
          lineBase,
        );
        fits = open.x + pendingWidth + after + outer <= available + FIT_SLACK;
      }
      if (fits) {
        options.floatBoxes!.place(item.box, options.startY + y);
        floatsPlaced.push(item.box);
        leftTo(bandAt(options, y, guess).left);
      } else {
        deferred.push(item.box);
      }
      index += 1;
      continue;
    }

    if (item.kind === 'edge') {
      if (item.side === 'start') {
        pending.push(item);
        pendingWidth += item.width;
      } else {
        // an end edge follows the content it closes onto its line; it may
        // run past the line's end, as a trailing space does, rather than
        // leave the content it closes
        placePending(band.left);
        const placed: EdgePlacement = {
          box: item.box,
          side: 'end',
          x: band.left + open.x,
          width: item.width,
        };
        open.edges.push(placed);
        open.order.push({ kind: 'edge', at: open.x, item: placed });
        open.x += item.width;
      }
      index += 1;
      continue;
    }

    if (item.kind === 'atomic') {
      const box = item.box;
      const outer = box.width + box.marginLeft + box.marginRight;
      // An inline-block makes its line as tall as itself, and the line box
      // must not run into a float over that height either (CSS 2.1 9.5):
      // the room is what the floats leave beside all of it.
      // and a ruby's annotations with it, which no float comes beside
      const reach = annotated.any ? RUBY_COLUMNS.get(box)?.reach : undefined;
      const tall = reach
        ? Math.max(box.height, reach.under) - Math.min(0, reach.over)
        : box.marginTop + box.height + box.marginBottom;
      const lineTall = Math.max(guess, tall);
      const room = tall > guess ? narrowed(bandAt(options, y, tall)) : band;
      const roomWidth = room.right - room.left;
      // a line with nothing on it keeps what comes first, indent or not:
      // there is no break before it (a first line's `text-indent` is room
      // taken, and no content); nor is there one in an element that does
      // not wrap, whose `white-space` decides the break between two
      // things in it (CSS Text 3, 5.1), the nearest holding both
      // (`breakDecider`): a `nowrap` row of inline-blocks overflows, as a
      // carousel's does, and does not wrap
      // and none after a character that keeps it beside what follows
      // (`ATOMIC_GLUE`), nor beside a ruby where there is none between its
      // base and the text there (`columnText`)
      const text = columnText(box);
      const held = text
        ? heldAfter(lineItems, index + 1, text, fonts, lineBase, breaksAnywhere)
        : 0;
      if (
        open.x !== open.indent &&
        open.x + pendingWidth + outer + held > roomWidth + FIT_SLACK &&
        wraps(breakDecider(lineItems, index, box, block).style) &&
        !open.glued &&
        !stuckImages(block, options.width, lineItems, index) &&
        (!text ||
          breaksAfterLine(open, style, fonts, lineBase, text, breaksAnywhere))
      ) {
        close();
        continue;
      }
      // an inline-block wider than the room a float left goes below it,
      // as a word does (below), and stays beside it where the block's
      // lines do not wrap, as a word does
      if (
        isEmpty(open) &&
        pendingWidth + outer > roomWidth + FIT_SLACK &&
        roomWidth < options.width &&
        wraps(style)
      ) {
        const below = belowFloats(options, y, lineTall);
        if (below !== null) {
          y = below;
          continue;
        }
      }
      placePending(room.left);
      const placed: AtomicPlacement = {
        box,
        x: room.left + open.x + box.marginLeft,
        y: 0,
        before: 0,
      };
      const raise = atomicRaise(
        fonts,
        box,
        (box.parent ?? block).style,
        vertical,
      );
      if (raise) placed.raise = raise;
      open.atomics.push(placed);
      open.order.push({
        kind: 'atomic',
        at: open.x,
        item: placed,
        ...(paraBidi ? { para: paraBidi.starts[index] } : null),
      });
      open.x += outer;
      open.hang = 0;
      open.glued = false;
      index += 1;
      continue;
    }

    const plain = segmentFrom(lineItems, index, offset);
    // measured as it will be drawn where it is justified, its spaces
    // spaced apart (`HAIR`) — the same text, so every offset holds
    const segment = lineJustify
      ? { ...plain, runs: spacedApart(plain.runs) }
      : plain;
    // `segmentFrom` always passes at least the text item it started on, so
    // this advances even when the slice came out empty — which is what stops
    // a zero-length tail from spinning the loop.
    if (!segment.runs.length) {
      index = segment.nextIndex;
      offset = 0;
      continue;
    }

    // Once nothing ahead can narrow a line — no atomic left, an empty line
    // in hand, and no float at or below this y — the rest of the segment is
    // one layout, every line of it. This is the exit that keeps the loop
    // below from being quadratic on an ordinary paragraph: it runs line by
    // line only while it has to.
    // An inline box's edges of no width on the open line are no room it
    // takes, and are still on it: an empty `<span>` with a tall line height
    // before the text was left on a line of its own after it, and the
    // text's line was as short as the paragraph's
    // (and its lines all aligned alike, which the last is not where
    // `text-align-last` sets it apart)
    // (and no line of it indented, which `each-line` and `hanging` ask of
    // lines after the first)
    const tailIsPlain =
      !alignedApart &&
      !onFirst &&
      !indents.forced &&
      !indents.soft &&
      !strutted &&
      !apart &&
      segment.nextIndex >= items.length &&
      open.x === 0 &&
      !open.atomics.length &&
      !open.edges.length &&
      !pending.length &&
      !deferred.length &&
      !(options.floats?.intersects(options.startY + y, Infinity) ?? false) &&
      // and ordered alone as the paragraph orders it
      (!paraBidi ||
        orderedAlone(paraBidi, segment, paraBidi.starts[index] + offset, rtl));
    if (tailIsPlain) {
      const tailOptions = {
        maxWidth: wraps(style) ? Math.max(1, available) : undefined,
        lineHeight: lineHeightMul,
        align,
        direction: style.direction,
        overflowWrap: wrapWords,
        fit: PARAGRAPH_FIT,
      };
      let tailRuns = segment.runs;
      let layout = fonts.layout(tailRuns, base, tailOptions);
      LAYOUT_RUNS.set(layout, tailRuns);
      const held = keepsSpaces
        ? holdAtBreaks(
            layout,
            tailRuns,
            segment.spans,
            fonts,
            tailOptions.maxWidth ?? options.width,
            true,
          )
        : null;
      if (held) {
        tailRuns = held;
        layout = fonts.layout(tailRuns, base, tailOptions);
        LAYOUT_RUNS.set(layout, tailRuns);
      }
      // the lines past the floats are justified as the lines beside them
      // were (`finishLine`), in the room they have
      layout = justifiedLayout(
        fonts,
        tailRuns,
        base,
        tailOptions,
        layout,
        Math.max(1, available),
        justify,
      ).layout;
      const tail: LineBox[] = [];
      const lift = layoutLift(layout);
      // lines that do not wrap were given no width to align in, and are
      // placed in the room as the one-layout paths place them
      const place = wraps(style) ? null : unwrappedPlacer(style, available);
      for (let i = 0; i < layout.lines.length; i += 1) {
        const natural = layout.lines[i];
        const left = band.left + (place ? place(natural) : 0);
        const text: LineText = {
          layout,
          layoutLine: i,
          drawX: place ? left : left - Math.min(0, natural.x),
          drawY: y - lift,
          textStart: segment.spans.documentAt(natural.start),
          textEnd: segment.spans.documentAt(natural.end),
          layoutStart: natural.start,
          spans: segment.spans,
        };
        segment.spans.giveGaps(text, natural.start, natural.end);
        tail.push({
          x: left + natural.x,
          y: y + natural.y,
          width: natural.width,
          height: natural.height,
          baseline: natural.baseline - natural.y - lift,
          texts: [text],
          textStart: text.textStart,
          textEnd: text.textEnd,
          atomics: [],
        });
      }
      if (keepsSpaces) hangLines(tail, 0, tailRuns, fonts, rtl);
      // or a line at a time, where one of them is shorter than the strut
      if (!shortOfStrut(tail, strut, lines.length ? null : firstStrut, boxed)) {
        for (const line of tail) {
          lines.push(line);
          widest = Math.max(widest, line.width);
        }
        y += layout.height;
        index = segment.nextIndex;
        offset = 0;
        continue;
      }
      strutted = true;
    }

    // One line: `maxLines: 1` cuts the layout at the first break and its
    // `truncated` flag answers "did the segment wrap" — so a line costs one
    // layout of one line, not a layout of the whole remaining tail plus a
    // re-cut (which is what an earlier shape paid, per line, beside every
    // float). ntk's shaping memo makes the successive cuts cheap; only the
    // line breaker re-runs.
    const room = Math.max(1, available - open.x - pendingWidth);
    // A float met inside a word, or inside a `nowrap` element, is no place
    // for the line to break: the text after it up to where it may break
    // is on this line too, so this line keeps room for it — or breaks
    // before the word it is tied to. It overran the line otherwise, the
    // float having gone below, and the break it could have taken passed.
    const tied =
      wraps(style) &&
      items[segment.nextIndex]?.kind === 'float' &&
      !BREAKS_AFTER.test(segment.runs[segment.runs.length - 1].text)
        ? unbreakableAfter(lineItems, segment.nextIndex, style, fonts, lineBase)
        : 0;
    const lineHeight = onFirst ? lineOne.lineHeight : lineHeightMul;
    // the start of it where that is enough, or all of it
    const starting =
      paraBidi && !onFirst
        ? startOf(
            paraBidi,
            segment,
            paraBidi.starts[index] + offset,
            segment.nextIndex < items.length
              ? paraBidi.starts[segment.nextIndex]
              : paraBidi.text.length,
            (runs) =>
              fragmentLayout(
                fonts,
                runs,
                lineBase,
                style,
                lineHeight,
                wrapWords,
                room - tied,
                START_LINES,
              ),
            wraps(style) ? (room - tied) / style.fontSize : Infinity,
          )
        : null;
    let laidRuns = starting ?? segment.runs;
    // and in a paragraph nothing in which reads right to left, a start of
    // the rest whose first line is the whole's, where one holds
    // (`lineOfStart`)
    let fragment =
      !paraBidi && !onFirst && wraps(style)
        ? lineOfStart(
            segment.runs,
            (runs) =>
              fragmentLayout(
                fonts,
                runs,
                lineBase,
                style,
                lineHeight,
                wrapWords,
                room - tied,
              ),
            (room - tied) / style.fontSize,
          )
        : null;
    if (fragment) laidRuns = LAYOUT_START.get(fragment)!;
    else {
      fragment = fragmentLayout(
        fonts,
        laidRuns,
        lineBase,
        style,
        lineHeight,
        wrapWords,
        room - tied,
      );
    }
    let first = fragment.lines[0];
    if (!first) {
      index = segment.nextIndex;
      offset = 0;
      continue;
    }
    // Did the segment wrap? ntk answers with `truncated`. A layout that does
    // not carry the flag — react-x11's Cocoa engine reports none — is asked
    // the same of its line ends instead: it wrapped if anything but
    // whitespace follows the first line. Read as "fitted", a cut fragment
    // advanced past the whole segment, and a paragraph beside a float lost
    // every line after its first. And a line that ends at a `<br>`, or at
    // the line separator `text-wrap: pretty` asks for a break with, is over
    // whether or not anything followed it in this segment: what comes next
    // — an atomic, an element's edge — is the next line's.
    let wrapped =
      breakBefore(segment.runs, first.end, true) ||
      (fragment.truncated ?? inkBeyond(segment.runs, first.end));
    // An inline box's edge is no place to break a line (CSS Text 3, 5.1):
    // where the segment runs to its end on this line, its last word runs on
    // past it, through the edges after it, into the text they stand before
    // — `ab<span style="padding: 0 4px">cd</span>` is one word, as it is
    // without the padding. Where the line may break at that text after all,
    // the edges that close boxes are still the word's, as a box's end goes
    // with the content it closes, and it is the ones that open a box that
    // go with what follows. The line holds the word and all of that or none
    // of it, so where it does not fit, the line breaks at the last place in
    // the segment it may break, and the word goes to the next line whole.
    // Where the segment has no such place, the word is the line's first,
    // and is measured with what it runs into (below). A word that ends in
    // white space hangs it, and its edges after it with it.
    // And a ruby is the text of its base to a line, so an opening bracket
    // goes with one after it as with a letter.
    let glued = 0;
    const column =
      !wrapped && wraps(style) ? rubyAt(lineItems, segment.nextIndex) : null;
    const ruby = column
      ? column.width +
        heldAfter(
          lineItems,
          column.next,
          column.text,
          fonts,
          lineBase,
          breaksAnywhere,
        )
      : 0;
    if (
      column &&
      first.width + ruby > room + FIT_SLACK &&
      runsOn(segment.runs, column.text, fonts, lineBase, breaksAnywhere)
    ) {
      glued = ruby;
    } else if (
      !wrapped &&
      wraps(style) &&
      lineItems[segment.nextIndex]?.kind === 'edge' &&
      !BREAKS_AFTER.test(segment.runs[segment.runs.length - 1].text) &&
      // none of it matters where the most it could come to fits: most
      // edges are nowhere near a line's end
      first.width + unbreakableBound(lineItems, segment.nextIndex) >
        room + FIT_SLACK
    ) {
      const after = textAfterEdges(lineItems, segment.nextIndex);
      glued =
        after &&
        !breaksBetween(
          fonts,
          lineBase,
          segment.runs,
          runsLength(segment.runs),
          after,
          breaksAnywhere,
        )
          ? unbreakableAfter(
              lineItems,
              segment.nextIndex,
              style,
              fonts,
              lineBase,
            )
          : closingEdges(lineItems, segment.nextIndex);
    }
    if (glued > 0 && first.width + glued > room + FIT_SLACK) {
      // the last place it may break: laid out a hair narrower than it is,
      // which the rest of the segment fits, not in the room the word
      // leaves, where it broke after its first word if the word and what
      // it runs into are wider than the line
      const earlier = fragmentLayout(
        fonts,
        segment.runs,
        lineBase,
        style,
        lineHeight,
        wrapWords,
        first.width - 0.5,
      );
      const line = earlier.lines[0];
      // and not inside a word that `overflow-wrap` cut to fit: that is for
      // a word no line holds, and the word and what it runs into may fit
      // the next line
      if (line && line.end < first.end && !insideWord(segment.runs, line.end)) {
        fragment = earlier;
        first = line;
        wrapped = true;
        glued = 0;
      }
    }
    // the first word, with what it runs into past the segment
    const word = first.width + glued;
    // Nothing fits beside the floats — the first word is wider than the
    // room they leave, and was either run past it or cut inside itself to
    // fit — so the line moves down to where a float ends, and tries again
    // there (CSS 2.1 9.5). Only where a float took some of the line's width:
    // past the floats the line has the whole of it, and a word wider still
    // is `overflow-wrap`'s to break or to let run past. And only where the
    // block's lines wrap: one that does not, `nowrap` or `pre`, stays
    // beside the floats and runs past its room, where it would fit below
    // them too, in Chromium, Firefox and WebKit alike — whatever the text's
    // own `white-space`, which a `nowrap` span in a block that wraps shows.
    // A webmail list's snippet, `nowrap` in a span of no width behind a
    // floated separator, went below it, and its row came out a line taller.
    if (
      isEmpty(open) &&
      available + inset < options.width &&
      wraps(style) &&
      // the room the floats leave, not what balancing took off it: a word
      // balancing has no room for is a line more, never a move below
      tooNarrow(segment.runs, first.end, word, room + inset)
    ) {
      const below = belowFloats(options, y, guess);
      if (below !== null) {
        y = below;
        continue;
      }
    }
    // An inline box's opening edge goes with the first word after it: where
    // the word does not fit the room the edge leaves, both go to the next
    // line, rather than the edge being left at this one's end — where the
    // line may break there at all. The edge is no place to break (CSS Text
    // 3, 5.1), so that is where the line may break between what it ends on
    // and the word: after white space or an atomic, or where the text
    // engine breaks the two run together (`breaksBetween`). `ab<span
    // style="padding: 0 4px">cd</span>` is one word, and a line too narrow
    // for it runs past its end, as it does for the word without the
    // padding; broken before the span, a float's min-content width was a
    // letter wide, and it came out as wide as its room.
    // And a word that may start a line — after a space the line ends on,
    // or after an atomic, which has a break after it (CSS Text 3, 5.1) —
    // goes to the next line whole where it does not fit what is left of
    // this one, rather than being broken inside itself to fit it: the text
    // after an inline-block, or after a float it was cut at, was its first
    // letter at the line's end and the rest on the next.
    // An atomic's break after it is none before a character that keeps the
    // two together (`ATOMIC_GLUE`), and after a ruby it is where there is
    // one after its base's text
    // An edge that closes an inline box around it is no place of its own.
    let end = open.order.length - 1;
    while (open.order[end]?.kind === 'edge') end -= 1;
    const last = open.order[end];
    const startsLine =
      wraps(style) &&
      (open.hang > 0 ||
        (last?.kind === 'atomic' &&
          !ATOMIC_GLUE.test(charAt(segment.runs, first.start)) &&
          !runsOn(
            columnText(last.item.box),
            sliceRuns(segment.runs, first.start, runsLength(segment.runs)),
            fonts,
            lineBase,
            breaksAnywhere,
          )));
    if (
      !isEmpty(open) &&
      // and after text that an edge closed, which is where it may break
      // between the two as well
      (pendingWidth > 0 || (last?.kind === 'text' && open.hang <= 0)
        ? tooNarrow(segment.runs, first.end, word, room) &&
          breaksAfterLine(
            open,
            style,
            fonts,
            lineBase,
            segment.runs,
            breaksAnywhere,
          )
        : startsLine &&
          // run past the room — its white space is no part of the width —
          // or cut inside itself to fit it
          (word > room + FIT_SLACK ||
            tooNarrow(segment.runs, first.end, word, room)))
    ) {
      close();
      continue;
    }
    placePending(band.left);
    const joins = joinsOnto(open, segment.runs, first.start);
    const placed: LineText = {
      layout: fragment,
      layoutLine: 0,
      // laid out `left`, so the fragment starts at the cursor — but for
      // a right-to-left one wider than its room, which an engine sets past
      // the room's left, as a line overflows from its start
      drawX: band.left + open.x - Math.min(0, fragment.lines[0]?.x ?? 0),
      drawY: 0, // filled in by `finishLine`, which is where the top is known
      textStart: segment.spans.documentAt(first.start),
      textEnd: segment.spans.documentAt(first.end),
      layoutStart: first.start,
      spans: segment.spans,
    };
    segment.spans.giveGaps(placed, first.start, first.end);
    if (joins !== undefined) JOINS.set(placed, joins);
    open.texts.push(placed);
    open.order.push({
      kind: 'text',
      at: open.x,
      item: placed,
      reads: readingOf(segment.runs, first.start, first.end),
      ...(paraBidi
        ? {
            from: {
              para: paraBidi.starts[index] + offset,
              runs: laidRuns,
              spans: segment.spans,
            },
          }
        : null),
    });
    open.x += first.width;
    open.hang = 0;
    open.glued =
      first.end > first.start &&
      ATOMIC_GLUE.test(charAt(segment.runs, first.end - 1));
    // the spaces `pre-wrap` keeps that it ends on, which the engine hung
    const hung = keepsSpaces
      ? hangPreserved(placed, segment.runs, runStarts(segment.runs), fonts, rtl)
      : NOTHING_HUNG;
    /** Before a forced break, the ones that fit take room (4.1.3). */
    const holdHung = (): void => {
      open.x += Math.min(hung.total, Math.max(0, available - open.x));
    };

    if (!wrapped) {
      // It fitted: the cursor stays on this line for whatever comes next.
      //
      // With one correction first. A text engine strips a line's trailing
      // whitespace — right at a real line end, wrong here, where the "line"
      // is only a fragment and an atomic follows on the same one: `Name
      // <input>` laid the space out to width zero and the control sat flush
      // against the label. The stripped advance is measured back and added
      // to the cursor: what the engine strips, and no more (`hungSpaces`).
      if (segment.nextIndex < items.length) {
        const hung = hungSpaces(fonts, segment.runs[segment.runs.length - 1]);
        let trailing = '';
        for (let i = segment.runs.length - 1; i >= 0; i -= 1) {
          // through the bidi controls after them, which take no room: the
          // engine strips the spaces before one as well
          const text = segment.runs[i].text.replace(ENDING_CONTROLS, '');
          if (!text) continue;
          const m = hung.exec(text);
          if (!m) break;
          if (!trailing) {
            placed.trailRun = segment.runs[i];
            placed.trailAt = runStarts(segment.runs)[i] + text.length - 1;
          }
          trailing = m[0] + trailing;
          if (m[0].length < text.length) break;
        }
        if (trailing) {
          // and noted: if what follows goes to the next line after all,
          // these spaces end this one, where CSS removes them (16.6.1).
          // As wide as the engine says they make its line where the line
          // goes on, which a layout that fits as a browser does rounds with
          // the text they end, once (`advance`): the text rounded up to a
          // 64th and the spaces added after it came to more
          open.hang =
            first.advance !== undefined
              ? first.advance - first.width
              : spaceAdvance(fonts, segment.runs[segment.runs.length - 1]) *
                trailing.length;
          open.x += open.hang;
          placed.trail = open.hang;
        } else if (
          segment.runs[segment.runs.length - 1].text.endsWith('\u200b')
        ) {
          // a zero-width space is a place to break and takes no room: the
          // hair is what says the line ends on one
          open.hang = Number.EPSILON;
        }
      } else if (hung.total) holdHung();
      index = segment.nextIndex;
      offset = 0;
      continue;
    }
    const forced = breakBefore(segment.runs, first.end);
    if (forced && hung.total) holdHung();
    const advanced = advance(items, index, offset, first.end);
    // the end of an inline box that closes right after a forced break is on
    // the line the break ends, its padding and border with it, as Blink and
    // Gecko place a close tag there (WPT's CSS2 content-175)
    if (forced && advanced.offset === 0) {
      while (advanced.index < items.length) {
        const next = items[advanced.index];
        if (next.kind !== 'edge' || next.side !== 'end') break;
        placePending(band.left);
        const placed: EdgePlacement = {
          box: next.box,
          side: 'end',
          x: band.left + open.x,
          width: next.width,
        };
        open.edges.push(placed);
        open.order.push({ kind: 'edge', at: open.x, item: placed });
        open.x += next.width;
        advanced.index += 1;
      }
    }
    close(forced);
    index = advanced.index;
    offset = advanced.offset;
  }

  if (pending.length) placePending(bandAt(options, y, guess).left);
  if (open.texts.length || open.atomics.length || open.edges.length) {
    close(true);
  }
  placeDeferred();
  // `text-overflow` on what the lines a piece at a time hold, which the
  // one-layout paths above leave to the engine
  if (ellipsizes.any || linesCut(over, options.width)) {
    widest = ellipsizeLines(
      lines,
      style,
      over,
      options,
      fonts,
      base,
      lineHeightMul,
      cutScroll,
    );
  }
  // and a clamp's ellipsis at the end of the last line it leaves, where it
  // cut the text short or more of the container follows (CSS Overflow 4,
  // 4.2), as the one-layout paths have it (`ellipsized`)
  const clamping = options.clamp;
  if (
    clamping?.ellipsis &&
    lines.length >= clamping.lines &&
    (lines.length > clamping.lines || clamping.follows)
  ) {
    const last = lines[clamping.lines - 1];
    if (!CUT_LINES.has(last)) {
      // in the room balancing left the line, so a balanced line keeps
      // room for the ellipsis
      ellipsizeLine(
        last,
        style,
        style.blockEllipsisMark,
        // at the line's end, its left in a right-to-left block
        rtl ? inset : options.width - inset,
        fonts,
        base,
        lineHeightMul,
        true,
      );
      widest = Math.max(widest, last.width);
    }
  }

  if (!floatsPlaced.length) {
    const result = { lines, height: y, width: widest };
    // the breaks `text-wrap: pretty` would make instead, which the lines
    // are made again with (`layoutLines`): a line's room is the band's
    // here, and no float narrows it
    // and none where a line after the first is indented, which it would
    // set at the first's room
    if (
      pretty &&
      !hasAtomics &&
      !floated &&
      fonts &&
      !indents.forced &&
      !indents.soft
    ) {
      const at = prettyAgain(items, lines, fonts, base, style, pretty, indent);
      if (at) PRETTY_AGAIN.set(result, at);
    }
    LINE_AT_A_TIME.add(result);
    return result;
  }
  const floatRow = besideLines(
    Number.isFinite(options.width) ? [] : lines,
    floatsPlaced,
    options.startY,
  );
  const result = { lines, height: y, width: widest, floatRow };
  LINE_AT_A_TIME.add(result);
  return result;
}

const EMPTY: InlineResult = { lines: [], height: 0, width: 0 };

/** The first line of a segment's text in a width, as the line at a time
 *  lays one out (`linesOf`). */
function fragmentLayout(
  fonts: FontsLike,
  runs: TextRun[],
  base: Record<string, unknown>,
  style: ComputedStyle,
  lineHeight: number,
  overflowWrap: 'normal' | 'break-word',
  width: number,
  maxLines = 1,
): TextLayoutLike {
  const laid = fonts.layout(runs, base, {
    maxWidth: wraps(style) ? Math.max(1, width) : undefined,
    lineHeight,
    // Never aligned by the text layout: the alignment belongs to the whole
    // line — its text, its atomics and its inline boxes' edges together —
    // which only this loop can see, and `finishLine` shifts it all. Laid
    // out aligned, the first fragment of a centred line was centred alone
    // and whatever followed it on the line was placed as though it had not
    // been, over it.
    align: 'left',
    direction: style.direction,
    overflowWrap,
    fit: PARAGRAPH_FIT,
    maxLines,
  });
  LAYOUT_RUNS.set(laid, runs);
  FRAGMENTS.add(laid);
  return laid;
}

/** The layouts the line at a time makes (`fragmentLayout`), whose
 *  `truncated` says that their segment wrapped, and not that anything was
 *  cut. */
const FRAGMENTS = new WeakSet<TextLayoutLike>();

/**
 * Whether the engine cut a layout's text short — `text-overflow`, a clamp
 * — and so its lines are narrower than what they hold. A fragment the
 * line at a time made says `truncated` where its segment wrapped, which
 * cuts nothing: read as a cut, its line was taken for a word as wide as
 * all its text, and a `min-content` box around ideographs and letters,
 * whose lines a fallback face sets a piece at a time, was as wide as its
 * text.
 */
export function cutByEngine(layout: TextLayoutLike): boolean {
  return !!layout.truncated && !FRAGMENTS.has(layout);
}

/**
 * Which line each float a paragraph placed stands beside: the one whose top
 * it went at, whose content moved over for it — added up on the line, for
 * what the line is measured with (`LineBox.floats`). The widest row of the
 * rest, side by side where they went at one top, is the answer. Both lines
 * and floats come in order down the paragraph, since a float goes no
 * higher than the one before it.
 *
 * The lines are handed over only where the paragraph had no width limit,
 * where its content is measured at its widest and a float is beside a line
 * because nothing made the line go under it. At a width, the least a
 * paragraph can be is its widest word or float, not the two side by side
 * (where the word ran past the room a float left it), and its floats are
 * rows of their own.
 */
function besideLines(lines: LineBox[], placed: Box[], startY: number): number {
  let row = 0;
  let rowTop = NaN;
  let widest = 0;
  let at = 0;
  for (const box of placed) {
    const top = box.y - box.marginTop - startY;
    const width = box.width + box.marginLeft + box.marginRight;
    while (at < lines.length && lines[at].y < top - 0.01) at += 1;
    const line = lines[at];
    if (line && Math.abs(line.y - top) <= 0.01) {
      line.floats = (line.floats ?? 0) + width;
    } else if (Math.abs(top - rowTop) <= 0.01) row += width;
    else {
      widest = Math.max(widest, row);
      row = width;
      rowTop = top;
    }
  }
  return Math.max(widest, row);
}

/** A no-break space in a paragraph's face, and its advance, per font
 *  manager and per style — which the cascade shares between every element
 *  of a kind, so a document of paragraphs asks once. */
const SPACERS = new WeakMap<
  object,
  WeakMap<ComputedStyle, { run: TextRun; advance: number }>
>();

/**
 * An inline box's edge as a run of the one layout: a no-break space in the
 * paragraph's face, letter-spaced to the edge's width. A no-break space
 * glues to the text on either side, so a start edge goes to whichever line
 * the box's first word goes to, and an end edge stays with its last; a line
 * may still break after a space before it (UAX #14, LB12a). It is drawn as
 * nothing, and is no part of the document's text: the line's text notes
 * where it is (`LineText.gaps`). Laid out piece by piece instead, a
 * paragraph with an inline `<code>` in it — whose padding is an edge —
 * cost five layouts where one does, and a document of them reflowed two
 * and a half times slower.
 */
function spacerRun(
  fonts: FontsLike,
  style: ComputedStyle,
  width: number,
): TextRun {
  let byStyle = SPACERS.get(fonts);
  if (!byStyle) {
    byStyle = new WeakMap();
    SPACERS.set(fonts, byStyle);
  }
  let spacer = byStyle.get(style);
  if (!spacer) {
    const face = {
      family: style.fontFamily,
      size: style.textSize,
      weight: style.fontWeight,
      style:
        style.fontStyle === 'normal'
          ? ('normal' as const)
          : ('italic' as const),
    };
    const run: TextRun = { text: '\u00a0', ...face };
    // its line's advance where the engine states one: a layout's width is
    // whole pixels on some engines, and on react-x11's Windows engine was
    // none at all \u2014 DirectWrite leaves a no-break space at the end of a
    // line out of the text's width \u2014 so every edge was a space too wide
    const laid = fonts.layout([run], face, {});
    const line = laid.lines[0] as { advance?: number } | undefined;
    spacer = {
      run,
      advance:
        typeof line?.advance === 'number' && line.advance > 0
          ? line.advance
          : laid.width,
    };
    byStyle.set(style, spacer);
  }
  return { ...spacer.run, letterSpacing: width - spacer.advance };
}

/** Text that bidi could reorder around a spacer: any right-to-left
 *  letter, and the explicit embedding and isolate controls. */
const REORDERS =
  /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u202a-\u202e\u2066-\u2069]|[\ud802\ud803\ud83a\ud83b]/;

/**
 * What gives a left-to-right paragraph a right-to-left level: a
 * right-to-left letter, or a control that opens a right-to-left embedding,
 * override or isolate. Without one every level is even, and the order the
 * letters are drawn in is the order they are in (UAX #9, L2). The
 * left-to-right controls — an isolate around a citation's `[8]`, which
 * Wikipedia's skin gives every one — raise a level by two and reorder
 * nothing: taken for something that could, each of its paragraphs was
 * ordered a piece at a time, with the rest of the paragraph's levels
 * resolved again for every line of it, at every width of a resize.
 */
export const TURNS_RTL =
  /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u202b\u202e\u2067]|[\ud802\ud803\ud83a\ud83b]/;

/** Whether a paragraph's edges can be spacers: it reads left to right, and
 *  nothing in it can be reordered. */
function spacersHold(style: ComputedStyle, items: Item[]): boolean {
  if (style.direction !== 'ltr') return false;
  for (const item of items) {
    if (item.kind === 'text' && REORDERS.test(item.run.text)) return false;
    // A negative margin takes room back. As a spacer it is a space with
    // negative letter spacing, which ntk's line fill counts and CoreText's
    // typesetter breaks the line before: the line at a time does the sum.
    if (
      item.kind === 'edge' &&
      (item.box.style.direction !== 'ltr' || item.width < 0)
    )
      return false;
  }
  return true;
}

/**
 * Whether a line may break between two letters an edge with room stands
 * between: two ideographs, or a hyphen and a word. The edge is no place to
 * break of its own (CSS Text 3, 5.1), and a spacer is a no-break space, so
 * `お<code>あ</code>` with padding ran past its line.
 */
function breaksAtSpacer(
  items: readonly Item[],
  fonts: FontsLike,
  base: Record<string, unknown>,
  style: ComputedStyle,
): boolean {
  const anywhere = style.wordBreak === 'break-all' || style.lineBreakAnywhere;
  let before: TextRun | null = null;
  let roomy = false;
  for (const item of items) {
    if (item.kind === 'edge') {
      if (item.width !== 0) roomy = true;
    } else if (item.kind === 'text') {
      const { run } = item;
      if (!run.text) continue;
      if (
        before &&
        roomy &&
        !SPACE.test(before.text[before.text.length - 1]) &&
        breaksBetween(
          fonts,
          base,
          [before],
          before.text.length,
          [run],
          anywhere,
        )
      ) {
        return true;
      }
      before = run;
      roomy = false;
    }
  }
  return false;
}

/**
 * A paragraph whose inline boxes have edges, as one layout with the edges
 * in it as spacers (`spacerRun`), each line told where its spacers are and
 * where they put the edges. Null where the engine began a line with an
 * edge that closes a box: a break after a box's last character is after
 * its end edge, which stays on the line of the content it closes (CSS Text
 * 3, 5.1), and a line break after a space may come before a no-break space
 * (UAX #14, LB12a), which is what a spacer is. The lines a piece at a time
 * keep it there. The side of a box with no margin, border or padding is no
 * spacer but a place in the text: the letters either side of it are shaped
 * together, and a line breaks there as it does anywhere. And null where the
 * lines may break beside an edge at no white space, which a no-break space
 * keeps them from (`breaksAtSpacer`).
 */
function layoutSpaced(
  block: Box,
  items: Item[],
  base: Record<string, unknown>,
  style: ComputedStyle,
  width: number,
  lineHeightMul: number,
  align: string,
  fonts: FontsLike,
  keepsSpaces: boolean,
  pretty: PrettySetting | null,
): InlineResult | null {
  const wrapWords = overflowWrapOf(style, items);
  let runs: TextRun[] = [];
  const spans = new SpanMap();
  const spacers: {
    at: number;
    edge: Extract<Item, { kind: 'edge' }>;
    /** Whether it is a place in the text and no spacer. */
    bare: boolean;
  }[] = [];
  let doc = 0;
  for (const item of items) {
    if (item.kind === 'text') {
      doc = item.start;
      break;
    }
  }
  for (const item of items) {
    if (item.kind === 'edge') {
      const bare = item.width === 0 && !hasEdgeOn(item.box, item.side);
      spacers.push({ at: spans.laidOut, edge: item, bare });
      if (bare) continue;
      spans.add(doc, 1, null);
      runs.push(spacerRun(fonts, style, item.width));
    } else if (item.kind === 'text') {
      const end = spans.addText(item);
      runs.push(item.run);
      if (!item.control) doc = end;
    }
  }
  const layoutOptions = {
    maxWidth: wraps(style) ? width : undefined,
    lineHeight: lineHeightMul,
    align,
    direction: style.direction,
    overflowWrap: wrapWords,
    fit: PARAGRAPH_FIT,
  };
  let layout = fonts.layout(runs, base, layoutOptions);
  if (
    wraps(style) &&
    (layout.lines.length > 1 || layout.width > width + FIT_SLACK) &&
    breaksAtSpacer(items, fonts, base, style)
  ) {
    return null;
  }
  LAYOUT_RUNS.set(layout, runs);
  const held = keepsSpaces
    ? holdAtBreaks(layout, runs, spans, fonts, width, true)
    : null;
  if (held) {
    runs = held;
    layout = fonts.layout(runs, base, layoutOptions);
    LAYOUT_RUNS.set(layout, runs);
  }
  // an edge is a no-break space to the breaker, and takes no part
  if (pretty) {
    const better = prettyLayout(
      fonts,
      runs,
      base,
      layoutOptions,
      layout,
      pretty,
    );
    if (better) ({ layout, runs } = better);
  }
  // justified with its spacers in it, which are edges and not spaces
  layout = justifiedLayout(
    fonts,
    runs,
    base,
    layoutOptions,
    layout,
    width,
    justification(style, block),
    new Set(spacers.flatMap(({ at, bare }) => (bare ? [] : [at]))),
  ).layout;
  const place = wraps(style) ? null : unwrappedPlacer(style, width);
  const lift = layoutLift(layout);
  let offsets: number[] | null = null;
  const lines: LineBox[] = [];
  let widest = 0;
  let next = 0;
  for (let i = 0; i < layout.lines.length; i += 1) {
    const natural = layout.lines[i];
    const dx = place ? place(natural) : 0;
    const edges: EdgePlacement[] = [];
    const after = layout.lines[i + 1];
    // where its last letter ends, which its rounded width is a hair past
    const last = natural.runs?.at(-1);
    while (next < spacers.length) {
      const { at, edge, bare } = spacers[next];
      // a bare end is on the line of the text it closes, and a bare start on
      // that of the text it opens
      const here =
        at < natural.end ||
        (bare &&
          (!after ||
            at < after.start ||
            (edge.side === 'end' && at === after.start)));
      if (!here) break;
      next += 1;
      if (at < natural.start) continue;
      if (i > 0 && edge.side === 'end' && at === natural.start) return null;
      const run = natural.runs?.find((r) => r.start === at);
      const x = run
        ? natural.x + run.x
        : at >= natural.end
          ? natural.x + (last ? last.x + last.width : natural.width)
          : layout.caretPosition(
              codePointAt((offsets ??= layoutOffsets(layout)), at),
            ).x;
      edges.push({
        box: edge.box,
        side: edge.side,
        x: x + dx,
        width: edge.width,
      });
    }
    const text: LineText = {
      layout,
      layoutLine: i,
      drawX: dx,
      drawY: -lift,
      textStart: spans.documentAt(natural.start),
      textEnd: spans.documentAt(natural.end),
      layoutStart: natural.start,
      spans,
    };
    spans.giveGaps(text, natural.start, natural.end);
    lines.push({
      x: natural.x + dx,
      y: natural.y,
      width: natural.width,
      height: natural.height,
      baseline: natural.baseline - natural.y - lift,
      texts: [text],
      textStart: text.textStart,
      textEnd: text.textEnd,
      atomics: [],
      ...(edges.length ? { edges } : null),
    });
    widest = Math.max(widest, natural.width);
  }
  if (keepsSpaces) hangLines(lines, 0, runs, fonts, style.direction === 'rtl');
  return { lines, height: layout.height, width: widest };
}

/** The code point a code-unit offset into a layout's text starts. */
function codePointAt(offsets: number[], units: number): number {
  if (!offsets.length) return units;
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= units) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * A code-unit offset in a line's layout as a document index, and back:
 * `textStart` is `layoutStart`, and every spacer before the offset is a
 * unit of the layout that is no text of the document's. A document offset
 * with a spacer right at it is past the spacer, where a caret or a range's
 * start goes — inside a padded box, after its padding — and before it as
 * a range's `end`, so a selection does not take in the padding after it.
 */
export function documentOffsetOf(text: LineText, units: number): number {
  let doc = text.textStart + (units - text.layoutStart);
  for (const gap of text.gaps ?? []) if (gap < units) doc -= 1;
  return doc;
}

export function layoutOffsetOf(
  text: LineText,
  doc: number,
  end = false,
): number {
  let units = text.layoutStart + (doc - text.textStart);
  for (const gap of text.gaps ?? []) {
    if (end ? gap < units : gap <= units) units += 1;
  }
  return units;
}

/** Append one layout's lines as LineBoxes at an offset, each moved where
 *  `place` says; returns the widest. */
function emitLayout(
  layout: TextLayoutLike,
  spans: SpanMap,
  xOff: number,
  yOff: number,
  lines: LineBox[],
  place: LinePlacer | null = null,
): number {
  let widest = 0;
  const lift = layoutLift(layout);
  for (let i = 0; i < layout.lines.length; i += 1) {
    const natural = layout.lines[i];
    const dx = place ? place(natural) : 0;
    const text: LineText = {
      layout,
      layoutLine: i,
      drawX: xOff + dx,
      drawY: yOff - lift,
      textStart: spans.documentAt(natural.start),
      textEnd: spans.documentAt(natural.end),
      layoutStart: natural.start,
      spans,
    };
    spans.giveGaps(text, natural.start, natural.end);
    lines.push({
      x: xOff + dx + natural.x,
      y: yOff + natural.y,
      width: natural.width,
      height: natural.height,
      baseline: natural.baseline - natural.y - lift,
      texts: [text],
      textStart: text.textStart,
      textEnd: text.textEnd,
      atomics: [],
    });
    widest = Math.max(widest, natural.width);
  }
  return widest;
}

/** Chunking kicks in past this much text (with hard breaks in it). The
 *  chunk bounds are sized to the *drawing*, not the layout: a chunk is one
 *  glyph batch, an expose submits every batch it touches whole, and a strip
 *  two lines tall should not pay for five hundred — 64 hard lines is a
 *  couple of viewports, measured at well under a millisecond a batch. */
const CHUNK_TRIGGER_CHARS = 16384;
const CHUNK_MAX_CHARS = 8192;
const CHUNK_MAX_HARD_LINES = 64;

/** Where `layoutChunked` cuts a text — a chunk's most characters and hard
 *  lines — and the cut each chunk's layout makes, if any. */
interface Chunking {
  chars: number;
  hardLines: number;
  cut: Cut | null;
}

const CHUNKS: Chunking = {
  chars: CHUNK_MAX_CHARS,
  hardLines: CHUNK_MAX_HARD_LINES,
  cut: null,
};

/**
 * A long hard-broken text — a `<pre>` holding a log, a wall of `<br>`s — laid
 * out as a sequence of layouts split at newline boundaries.
 *
 * Two reasons, and either would suffice. A single `TextLayout` spanning
 * hundreds of thousands of pixels cannot be *drawn*: ntk emits a layout as
 * one glyph batch, X carries the positions as Int16, and the skip guard that
 * keeps that from crashing would keep the whole thing blank instead. And a
 * monolithic layout defeats viewport culling — every paint would hold the
 * one object every line shares. Splitting at hard breaks is exact (line
 * breaking never crosses a required break), so the chunk seams are
 * invisible; each chunk stays a single batch a viewport can keep whole.
 */
function layoutChunked(
  block: Box,
  items: Extract<Item, { kind: 'text' }>[],
  base: Record<string, unknown>,
  style: ComputedStyle,
  width: number,
  lineHeightMul: number,
  align: string,
  fonts: FontsLike,
  chunking: Chunking = CHUNKS,
  keepsSpaces = false,
  pretty: PrettySetting | null = null,
): InlineResult {
  const wrapWords = overflowWrapOf(style, items);
  const lines: LineBox[] = [];
  let widest = 0;
  let y = 0;

  let chunkRuns: TextRun[] = [];
  let chunkSpans = new SpanMap();
  let chars = 0;
  let hardLines = 0;

  const { cut } = chunking;
  const place = wraps(style) || cut ? null : unwrappedPlacer(style, width);
  const flush = (last = false): void => {
    if (!chunkRuns.length) return;
    const chunkOptions = {
      maxWidth: wraps(style) || cut ? width : undefined,
      lineHeight: lineHeightMul,
      align,
      direction: style.direction,
      overflowWrap: cutWrap(style, cut, wrapWords),
      fit: PARAGRAPH_FIT,
      ...cut,
    };
    let layout = fonts.layout(chunkRuns, base, chunkOptions);
    LAYOUT_RUNS.set(layout, chunkRuns);
    const held = keepsSpaces
      ? holdAtBreaks(
          layout,
          chunkRuns,
          chunkSpans,
          fonts,
          chunkOptions.maxWidth ?? width,
          last && !cut,
        )
      : null;
    if (held) {
      chunkRuns = held;
      layout = fonts.layout(chunkRuns, base, chunkOptions);
      LAYOUT_RUNS.set(layout, chunkRuns);
    }
    if (cut) noteCut(layout, chunkRuns, base, chunkOptions, fonts);
    // a chunk ends where a paragraph does, so it is scored whole
    if (pretty && !cut) {
      const better = prettyLayout(
        fonts,
        chunkRuns,
        base,
        chunkOptions,
        layout,
        pretty,
      );
      if (better) ({ layout, runs: chunkRuns } = better);
    }
    // a chunk ends at a forced break or at the paragraph's end, which is
    // where `justifiedRuns` takes a chunk's last line to end
    layout = justifiedLayout(
      fonts,
      chunkRuns,
      base,
      chunkOptions,
      layout,
      width,
      justification(style, block),
    ).layout;
    const from = lines.length;
    widest = Math.max(
      widest,
      emitLayout(layout, chunkSpans, 0, y, lines, place),
    );
    if (keepsSpaces) {
      hangLines(lines, from, chunkRuns, fonts, style.direction === 'rtl');
    }
    y += layout.height;
    chunkRuns = [];
    chunkSpans = new SpanMap();
    chars = 0;
    hardLines = 0;
  };

  for (const item of items) {
    let text = item.run.text;
    let done = 0;
    while (text.length) {
      // Scan up to the budgets, remembering the last newline: the split has
      // to land just after one for the chunking to be exact.
      let i = 0;
      let lastBreak = -1;
      let lines2 = hardLines;
      let taken = chars;
      while (
        i < text.length &&
        taken < chunking.chars &&
        lines2 < chunking.hardLines
      ) {
        if (text.charCodeAt(i) === 10) {
          lines2 += 1;
          lastBreak = i;
        }
        i += 1;
        taken += 1;
      }
      if (i >= text.length) {
        // the rest of this run fits the open chunk
        chunkRuns.push(
          text === item.run.text ? item.run : { ...item.run, text },
        );
        chunkSpans.addText(item, done);
        chars = taken;
        hardLines = lines2;
        break;
      }
      if (lastBreak < 0) {
        if (chunkRuns.length) {
          // no break inside the budget: close the chunk, retry with room
          flush();
          continue;
        }
        // a single unbroken stretch larger than a whole chunk: take it to
        // its next newline (or its end) and let the overflow guard judge it
        const next = text.indexOf('\n', i);
        const end = next < 0 ? text.length : next + 1;
        chunkRuns.push({ ...item.run, text: text.slice(0, end) });
        chunkSpans.addText(item, done, done + end);
        flush();
        done += end;
        text = text.slice(end);
        continue;
      }
      const cut = lastBreak + 1;
      chunkRuns.push({ ...item.run, text: text.slice(0, cut) });
      chunkSpans.addText(item, done, done + cut);
      flush();
      done += cut;
      text = text.slice(cut);
    }
  }
  flush(true);
  return { lines, height: y, width: widest };
}

/** How much of what is left of a `break-spaces` paragraph is laid out to
 *  find where its next line ends (`layoutBreakSpaces`), at first: twice
 *  as much each time a line reaches that far. */
const BREAK_SPACES_WINDOW = 2048;

/** The least a line after the first is looked for over
 *  (`layoutBreakSpaces`). */
const BREAK_SPACES_SMALLEST = 128;

/** Whether a `break-spaces` paragraph's lines are taken from the probe
 *  before (`ProbeMemo`): off, for a test to hold them to fresh probes. */
let probeMemos = true;
export function breakSpacesMemosOn(on: boolean): void {
  probeMemos = on;
}

/** The last probe `breakSpacesEnd` laid out with no space glued: where it
 *  started and ended in the paragraph, and its lines. */
interface ProbeMemo {
  from: number;
  to: number;
  lines: readonly { start: number; end: number; width: number }[];
}

/**
 * A paragraph whose text keeps its spaces as `break-spaces` does (CSS Text
 * 3, 4.1.3, `ComputedStyle.breakSpaces`), laid out a line at a time. Its
 * spaces take room at a line's end, where `pre-wrap`'s hang past it, so a
 * line ends where its text and the spaces after it fit, and a line may
 * break after any one of them — inside a run of spaces, and before a word
 * whose space after it would not fit. No engine has that: each hangs the
 * spaces it ends a line on. So the engine is asked for the next line of
 * what is left (`breakSpacesEnd`), the line's end is put right, and the
 * line is laid out alone, its spaces as no-break spaces, which an engine
 * measures, aligns and never hangs: that is what makes a right-aligned
 * line come in by its spaces, as a browser's does.
 */
function layoutBreakSpaces(
  items: Extract<Item, { kind: 'text' }>[],
  base: Record<string, unknown>,
  style: ComputedStyle,
  width: number,
  lineHeightMul: number,
  align: string,
  fonts: FontsLike,
): InlineResult {
  const runs: TextRun[] = [];
  let total = 0;
  for (const item of items) {
    runs.push(item.run);
    total += item.run.text.length;
  }
  const starts = runStarts(runs);
  const options = {
    maxWidth: width,
    lineHeight: lineHeightMul,
    direction: style.direction,
    overflowWrap: overflowWrapOf(style, items),
    fit: PARAGRAPH_FIT,
  };
  const lines: LineBox[] = [];
  let widest = 0;
  let y = 0;
  let window = BREAK_SPACES_WINDOW;
  // the lines a probe laid out past the one it was for, which the next
  // lines take where they start where one of them does; not where the text
  // is reordered, whose lines are the paragraph's to set
  const memo: ProbeMemo | null =
    !probeMemos || RTL_TEXT.test(textOfItems(items))
      ? null
      : { from: -1, to: -1, lines: [] };
  for (let from = 0; from < total;) {
    const to = breakSpacesEnd(
      items,
      runs,
      starts,
      total,
      from,
      fonts,
      base,
      { ...options },
      window,
      memo,
    );
    // the next line is laid out over twice as much as this one held, and
    // more where it reaches that far: a paragraph of 2048 characters a
    // line laid each line's whole window out to set sixty of them
    window = Math.max(BREAK_SPACES_SMALLEST, 2 * (to - from));
    // the line alone, its kept spaces as no-break spaces, and the spans
    // its text has in the document
    const own = sliceRuns(runs, from, to).slice();
    const spans = new SpanMap();
    let at = 0;
    for (let k = 0; k < items.length; k += 1) {
      const start = starts[k];
      const end = start + runs[k].text.length;
      if (end <= from || start >= to) continue;
      const lo = Math.max(start, from);
      const hi = Math.min(end, to);
      const item = items[k];
      spans.add(
        item.start + (lo - start),
        hi - lo,
        item.control ? null : item.box,
      );
      if (keepsBreakSpaces(item)) own[at] = keptRun(own[at]);
      at += 1;
    }
    // a layout of its own, which two lines of the same text would share
    // from the cache, and the paint draws a layout once (`paintLinePart`):
    // a millionth of a pixel apart, which aligns nothing elsewhere
    const layout = fonts.layout(own, base, {
      ...options,
      maxWidth: width + lines.length * 1e-6,
      align,
      wrap: false,
    });
    LAYOUT_RUNS.set(layout, own);
    widest = Math.max(widest, emitLayout(layout, spans, 0, y, lines));
    y += layout.height;
    from = to;
  }
  return { lines, height: y, width: widest };
}

/** A run as a `break-spaces` line is laid out: its spaces as no-break
 *  spaces, which an engine measures, aligns and never hangs, and its text as
 *  written beside it, which says where it breaks (`widestPiece`). */
function keptRun(run: TextRun): TextRun {
  if (!run.text.includes(' ')) return run;
  return {
    ...run,
    text: run.text.replace(/ /g, '\u00a0'),
    asWritten: run.text,
  } as DocumentRun;
}

/**
 * A hyphen, U+2010, in a font that has a hyphen-minus and not it: drawn as
 * the hyphen-minus, as Firefox draws it, where its letter would be found in
 * another font, of another width and weight than the text's — and than the
 * hyphen a line that ends inside a word gets, which is this same
 * substitution (`hyphens: auto`). Only what the engine is handed changes, and
 * not before a digit, which no line breaks a hyphen-minus from.
 */
function hyphensOfFace(items: Item[], fonts: FontsLike): void {
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind !== 'text' || !item.run.text.includes('\u2010')) continue;
    const face = fonts.match(
      item.run.family ?? 'sans-serif',
      item.run as never,
    ) as {
      hasGlyph?(point: number): boolean;
    } | null;
    if (!face?.hasGlyph || face.hasGlyph(0x2010) || !face.hasGlyph(0x2d)) {
      continue;
    }
    items[i] = {
      ...item,
      run: { ...item.run, text: item.run.text.replace(/\u2010(?!\d)/g, '-') },
    };
  }
}

/** Whether a text of a paragraph breaks where UAX #14 does not say: the
 *  question every paragraph is asked, so it allocates nothing. */
function breaksOwnWay(items: readonly Item[]): boolean {
  for (const item of items) {
    if (item.kind !== 'text') continue;
    const style = item.box.style;
    if (
      style.lineBreakAnywhere ||
      style.wordBreak === 'break-all' ||
      style.wordBreak === 'keep-all' ||
      phrasesOf(item) ||
      (WRAP_INSIDE.seen && avoidsOf(item.box)) ||
      style.lineBreak === 'loose' ||
      (style.lineBreak !== 'strict' && SMALL_KANA.test(item.run.text)) ||
      quotesInChinese(item) ||
      DICTIONARY_LETTERS.test(item.run.text)
    ) {
      return true;
    }
  }
  return false;
}

/** How a text of `word-break: auto-phrase` is set (`BreakRule.phrases`): by
 *  phrases where it is in Japanese, which is the language they are found in,
 *  and with its soft hyphens held back in any. */
function phrasesOf(
  item: Extract<Item, { kind: 'text' }>,
): 'japanese' | 'hyphens' | undefined {
  if (item.box.style.wordBreak !== 'auto-phrase') return undefined;
  const { text } = item.run;
  if (JAPANESE.test(text) && /^ja(?:-|$)/i.test(contentLanguage(item.box))) {
    return 'japanese';
  }
  return text.includes('\u00ad') ? 'hyphens' : undefined;
}

/** Whether a text has a quotation mark Chinese breaks beside and UAX #14 does
 *  not (`CHINESE_QUOTE`), in Chinese. */
function quotesInChinese(item: Extract<Item, { kind: 'text' }>): boolean {
  return (
    CHINESE_QUOTE.test(item.run.text) &&
    /^zh(?:-|$)/i.test(contentLanguage(item.box))
  );
}

/** Whether a box's text is in the Chinese or Japanese writing system, by
 *  its content language (`CJK_WRITING`). */
function writtenInCjk(box: Box): boolean {
  return CJK_WRITING.test(contentLanguage(box));
}

/** The content language of a box's text: its element's, or the nearest
 *  one's around it. */
function contentLanguage(box: Box): string {
  for (let at: Box | null = box; at; at = at.parent) {
    if (at.el) return languageOf(at.el);
  }
  return '';
}

/**
 * A language tag of the Chinese or Japanese writing system (CSS Text 3, 1.3):
 * its script subtag where it has one, `en-Hrkt` being Japanese and `ja-Hang`
 * not, and else its language (WPT's writing-system-line-break-*).
 */
const CJK_WRITING =
  /^(?:(?:ja|zh)(?:-(?![a-z]{4}(?:-|$))|$)|[a-z]{2,3}-(?:jpan|hrkt|hira|kana|hani|hans|hant|bopo)(?:-|$))/i;

/** The joined text of a paragraph's text items. */
function textOfItems(items: readonly Item[]): string {
  let text = '';
  for (const item of items) if (item.kind === 'text') text += item.run.text;
  return text;
}

/** The rules each text of a paragraph breaks by (`breakOpportunities`). */
function breakRulesOf(
  items: readonly Extract<Item, { kind: 'text' }>[],
  block: ComputedStyle,
): BreakRule[] {
  const rules: BreakRule[] = [];
  let at = 0;
  const apart = wordsCutApart(block, items);
  let last: Box | null = null;
  for (const item of items) {
    const style = item.box.style;
    const end = at + item.run.text.length;
    rules.push({
      start: at,
      end,
      wordBreak: style.wordBreak,
      anywhere: style.lineBreakAnywhere,
      wraps: !item.control && wraps(style),
      lineBreak: style.lineBreak,
      cjk:
        (CJK_HYPHENS.test(item.run.text) ||
          (style.lineBreak === 'loose' && LOOSE_CJK.test(item.run.text))) &&
        writtenInCjk(item.box),
      chinese: quotesInChinese(item) || undefined,
      keepsSpaces: style.whiteSpace === 'pre-wrap',
      breakSpaces: keepsBreakSpaces(item),
      phrases: phrasesOf(item),
      avoids: (WRAP_INSIDE.seen && avoidsOf(item.box)) || undefined,
      cuts: apart && wraps(style) ? cutOfWords(style) : undefined,
      cutsBefore:
        apart && last && !wraps(style) && !wraps(last.style)
          ? cutBetween(last, item.box)
          : undefined,
    });
    at = end;
    if (!item.control) last = item.box;
  }
  return rules;
}

/** The inline boxes of `wrap-inside: avoid` a text is in, in its own block
 *  (CSS Text 4, 6.5); null where it is in none. */
function avoidsOf(box: Box): Set<Box> | null {
  let out: Set<Box> | null = null;
  for (let at = box.parent; at && at.kind === 'inline'; at = at.parent) {
    if (at.style.passive['wrap-inside'] === 'avoid')
      (out ??= new Set()).add(at);
  }
  return out;
}

/** What cuts a word of a text that no line holds: nothing, or the value of
 *  `overflow-wrap` that does, `word-break: break-word` being `anywhere`. */
function cutOfWords(style: ComputedStyle): BreakRule['cuts'] {
  if (style.wordBreak === 'break-word') return 'anywhere';
  return style.overflowWrap === 'normal' ? undefined : style.overflowWrap;
}

/**
 * Whether `overflow-wrap` cuts some of a paragraph's words and not the rest,
 * or between two boxes that do not wrap in one that does (CSS Text 3, 5.1
 * and 5.5): the engine takes one answer for a paragraph, and cuts nowhere
 * beside text that does not wrap. Asked of every paragraph, so it allocates
 * nothing.
 */
function wordsCutApart(block: ComputedStyle, items: readonly Item[]): boolean {
  const all = cutOfWords(block) !== undefined;
  let unwrapped = false;
  for (const item of items) {
    if (item.kind !== 'text' || item.control) continue;
    const style = item.box.style;
    if (!wraps(style)) {
      if (all && unwrapped) return true;
      unwrapped = true;
      continue;
    }
    unwrapped = false;
    if (!all && cutOfWords(style)) return true;
  }
  return false;
}

/** What cuts between two boxes' text: the nearest box around both. */
function cutBetween(a: Box, b: Box): BreakRule['cuts'] {
  const around = new Set<Box>();
  for (let at = a.parent; at; at = at.parent) around.add(at);
  for (let at = b.parent; at; at = at.parent) {
    if (!around.has(at)) continue;
    return wraps(at.style) ? cutOfWords(at.style) : undefined;
  }
  return undefined;
}

/**
 * A paragraph whose text breaks where UAX #14 does not say (CSS Text 3, 5.2
 * and 5.3): `word-break: break-all` between any two letters, `keep-all`
 * nowhere between two, `line-break: anywhere` between any two clusters.
 * Neither engine reads either property, and handed `overflow-wrap` in its
 * place one breaks a word only where no line holds it whole: `Latin latin`
 * a pixel narrower than it is broke at the space, where a browser fills the
 * line and carries the last letter down. So the places are worked out here
 * (`breakOpportunities`), the text laid out on one line to measure where
 * each is (`caretPosition`), and each line ends at the last that fits —
 * past the room at the first where none does — and is laid out alone, as a
 * `break-spaces` line is. Not where the text is reordered, of which a
 * caret's place says nothing of a line's width: left to right, or all of it
 * right to left, whose places are from its line's right.
 */
/**
 * Whether a paragraph's text fits its room on one line, with no forced
 * break in it: then where it may break says nothing, and the engine's one
 * line is its line. TodoMVC's labels are `word-break: break-all`, and each
 * row's had its places to break worked out at every layout of the list.
 */
function fitsWhole(
  items: Extract<Item, { kind: 'text' }>[],
  base: Record<string, unknown>,
  style: ComputedStyle,
  width: number,
  lineHeightMul: number,
  fonts: FontsLike,
): boolean {
  const runs: TextRun[] = [];
  for (const item of items) {
    // whose spaces take room the engine's width may leave out
    if (item.box.style.breakSpaces) return false;
    if (FORCED_BREAK.test(item.run.text)) return false;
    runs.push(item.run);
  }
  const one = fonts.layout(runs, base, {
    maxWidth: undefined,
    wrap: false,
    lineHeight: lineHeightMul,
    direction: style.direction,
    fit: PARAGRAPH_FIT,
  });
  return one.lines.length <= 1 && one.width <= width + FIT_SLACK;
}

const FORCED_BREAK = /[\n\r\v\f\u0085\u2028\u2029]/;

/** How much a place to break is to be avoided. */
const rankOf = (place: BreakAt): number =>
  (place.avoided ?? 0) + (place.within ? 1000 : 0);

function layoutOwnBreaks(
  items: Extract<Item, { kind: 'text' }>[],
  base: Record<string, unknown>,
  style: ComputedStyle,
  width: number,
  lineHeightMul: number,
  align: string,
  fonts: FontsLike,
  /** Whether a line too short for a phrase, or for a word `break-word`
   *  cuts, breaks inside it: not where a width is asked, whose least is
   *  the widest of them. */
  cutsWhole: boolean,
): InlineResult | null {
  const runs: TextRun[] = [];
  let text = '';
  for (const item of items) {
    runs.push(item.run);
    text += item.run.text;
  }
  // nothing that reorders a line, whose width no caret says
  const rtl = style.direction === 'rtl';
  if (rtl ? !ONLY_RTL.test(text) : RTL_TEXT.test(text)) return null;
  const starts = runStarts(runs);
  const rules = breakRulesOf(items, style);
  const places = breakOpportunities(text, rules).filter(
    (place) => !place.within || cutsWhole || place.within === 'anywhere',
  );
  const breaks = places.filter((place) => !place.within && !place.avoided);
  const forced = new Set(breaks.filter((k) => k.required).map((k) => k.at));
  const keepsSpaces = rules.some((r) => r.keepsSpaces && !r.breakSpaces);
  const breakSpacesAt = (at: number): boolean =>
    !!rules[runIndexAt(starts, at)].breakSpaces;
  const options = {
    maxWidth: width,
    lineHeight: lineHeightMul,
    direction: style.direction,
    fit: PARAGRAPH_FIT,
  };
  // Where all that moves the places is a small kana `normal` lets a line
  // break before, the engine's own lines stand unless one of them would
  // end at such a place: Japanese is full of small kana and seldom ends a
  // line at one, and every paragraph of it would be laid out a line at a
  // time for nothing.
  if (
    rules.every(
      (r) =>
        !r.anywhere &&
        !r.breakSpaces &&
        !r.phrases &&
        !r.cuts &&
        !r.cutsBefore &&
        !r.avoids &&
        !r.chinese &&
        r.wordBreak !== 'break-all' &&
        r.wordBreak !== 'keep-all' &&
        r.lineBreak !== 'loose',
    ) &&
    // a dictionary's words, which the engine finds none of
    !DICTIONARY_LETTERS.test(text) &&
    !kanaMovesALine(fonts.layout(runs, base, options), breaks, width, text)
  ) {
    return null;
  }
  // The paragraph on one line a forced break at a time, which says where
  // each place is: where a run starts or ends, which is where nearly every
  // place a line may break is, and a caret's place for the rest. One layout
  // a paragraph, which the engine keeps, and a few looks a line.
  const total = text.length;
  // with no width at all, which is what keeps it on one line on an engine
  // that reads no `wrap` (CoreText)
  const one = fonts.layout(runs, base, {
    ...options,
    maxWidth: undefined,
    wrap: false,
  });
  const xs = new Map<number, number>();
  const lineOf = new Map<number, number>();
  for (let l = 0; l < one.lines.length; l += 1) {
    for (const run of one.lines[l].runs) {
      const [first, last] = rtl
        ? [-run.x - run.width, -run.x]
        : [run.x, run.x + run.width];
      if (!xs.has(run.start)) xs.set(run.start, first);
      if (!xs.has(run.end)) xs.set(run.end, last);
    }
    lineOf.set(one.lines[l].start, l);
  }
  let offsets: number[] | null = null;
  const xAt = (at: number): number => {
    const x = xs.get(at);
    if (x !== undefined) return x;
    offsets ??= codeUnitOffsets(text);
    const caret = one.caretPosition(codePointAtOffset(offsets, at));
    if (!rtl) return caret.x;
    // which counts in where its line is, as a run's place does not
    let line = one.lines[0];
    for (const l of one.lines) if (l.start <= at) line = l;
    return line.x - caret.x;
  };
  // the white space a line ends on hangs past it, but for the spaces
  // `break-spaces` keeps, which take room
  const inkEnd = (at: number, from: number): number => {
    let end = at;
    while (
      end > from &&
      /[ \t\n]/.test(text[end - 1]) &&
      !(text[end - 1] === ' ' && breakSpacesAt(end - 1))
    ) {
      end -= 1;
    }
    return end;
  };
  // A word wider than the room, which `overflow-wrap` cuts: the engine's
  // to cut, whose layout of the whole paragraph is what a min-content
  // width reads the word off, where a line of it cut here would say the
  // word is as wide as the piece on it (CSS Text 3, 5.5: those cuts are no
  // part of a min-content width). Only `overflow-wrap` cuts one, and
  // `word-break: break-word`, which is it: `break-all` and `anywhere` are
  // places among `breaks` already, and what is wider than the room between
  // two of them overflows — `a‐` in `break-all`, whose hyphen keeps its
  // letter (WPT's line-break-*-hyphens-002). Handed to the engine, which
  // knows nothing of `breaks`, it was cut before the hyphen
  const cuts =
    !rules.some((r) => r.cuts || r.cutsBefore) &&
    [style, ...items.map((item) => item.box.style)].some(
      (s) => s.overflowWrap !== 'normal' || s.wordBreak === 'break-word',
    );
  // where a line ends: the last place that fits from `from`, the first past
  // the room where none does, and a forced break wherever it comes
  let b = 0;
  const endFrom = (from: number): number => {
    while (b < breaks.length && breaks[b].at <= from) b += 1;
    if (b >= breaks.length) return total;
    // up to the next forced break, which ends the line wherever it fits
    let last = b;
    while (last < breaks.length - 1 && !breaks[last].required) last += 1;
    // a forced break starts a line of its own in the measuring layout
    const l = lineOf.get(from);
    const x0 =
      l === undefined
        ? xAt(from)
        : rtl
          ? -Math.max(...one.lines[l].runs.map((run) => run.x + run.width))
          : 0;
    const fits = (k: number): boolean =>
      xAt(inkEnd(breaks[k].at, from)) - x0 <= width + FIT_SLACK;
    if (!fits(b)) {
      // A line that holds none of those takes the last it holds of the ones
      // it is to avoid, a place inside the fewest boxes first and a word's
      // or a phrase's inside after any; past the room, the first of them.
      // Not at a soft hyphen, whose hyphen is the engine's to draw
      if (places.length > breaks.length) {
        let into: BreakAt | null = null;
        let over = false;
        for (const place of places) {
          if (place.at <= from) continue;
          if (place.at >= breaks[b].at) break;
          if (xAt(inkEnd(place.at, from)) - x0 > width + FIT_SLACK) {
            if (!into) {
              into = place;
              over = true;
            }
            break;
          }
          if (!into || rankOf(place) <= rankOf(into)) into = place;
        }
        if (into) {
          return text[into.at - 1] === '\u00ad' || (over && cuts)
            ? -1
            : into.at;
        }
      }
      return cuts ? -1 : breaks[b].at;
    }
    let lo = b;
    let hi = last;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (fits(mid)) lo = mid;
      else hi = mid - 1;
    }
    return breaks[lo].at;
  };
  const lines: LineBox[] = [];
  let widest = 0;
  let y = 0;
  for (let from = 0; from < total;) {
    let to = endFrom(from);
    if (to < 0) return null;
    if (to <= from) to = total;
    const own = sliceRuns(runs, from, to).slice();
    const spans = new SpanMap();
    // letters that join stay joined where a line breaks between them (CSS
    // Text 3, 5.6): a joiner at each end, no text of the document's
    const joined = [joinsAt(text, from), joinsAt(text, to)];
    let piece = 0;
    let done = 0;
    for (let k = 0; k < items.length; k += 1) {
      const start = starts[k];
      const end = start + runs[k].text.length;
      if (end <= from || start >= to) continue;
      const lo = Math.max(start, from);
      const hi = Math.min(end, to);
      if (joined[0] && !piece) spans.add(items[k].start + (lo - start), 1);
      spans.add(
        items[k].start + (lo - start),
        hi - lo,
        items[k].control ? null : items[k].box,
      );
      done = items[k].start + (hi - start);
      // the spaces `break-spaces` keeps as no-break spaces, which an
      // engine measures, aligns and never hangs (`layoutBreakSpaces`)
      if (rules[k].breakSpaces) own[piece] = keptRun(own[piece]);
      piece += 1;
    }
    if (joined[0]) own[0] = { ...own[0], text: '\u200d' + own[0].text };
    if (joined[1]) {
      const end = own.length - 1;
      own[end] = { ...own[end], text: own[end].text + '\u200d' };
      // which ends where the text before it does
      spans.add(done - 1, 1);
    }
    // a layout of its own, as a `break-spaces` line is
    let layout = fonts.layout(own, base, {
      ...options,
      maxWidth: width + lines.length * 1e-6,
      align,
      wrap: false,
    });
    // a line wider than its room starts at its start edge (CSS Text 3,
    // 7.1), and an engine that reads no `wrap` would break it again
    if (layout.lines.length > 1 && !forced.has(to)) {
      layout = fonts.layout(own, base, { ...options, maxWidth: undefined });
    }
    LAYOUT_RUNS.set(layout, own);
    const first = lines.length;
    widest = Math.max(widest, emitLayout(layout, spans, 0, y, lines));
    // the spaces `pre-wrap` keeps that the line hangs, drawn past its end
    if (keepsSpaces) hangLines(lines, first, own, fonts, rtl);
    y += layout.height;
    from = to;
  }
  return { lines, height: y, width: widest };
}

/** Text all of which reads right to left: no letter or numeral of another
 *  direction, and no control. */
const ONLY_RTL =
  /^(?:(?![\u200e\u200f\u202a-\u202e\u2066-\u2069])(?:[\u0590-\u065f\u066a-\u06ef\u06fa-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]|[^\p{L}\p{N}]))*$/u;

/** A letter that joins the one after it, with any marks on it: of Arabic's,
 *  Syriac's, N'Ko's and Mongolian's, and the two that join whatever is beside
 *  them, a tatweel and a zero-width joiner. */
const JOINS_NEXT =
  /(?![\u0621-\u0625\u0627\u0629\u062f-\u0632\u0648\u0671-\u0677\u0688-\u0699\u06c0\u06c3-\u06cb\u06cd\u06cf\u06d2\u06d3\u06d5\u06ee\u06ef\u0710\u0715-\u0719\u071e\u0728\u072a\u072c\u072f\u074d\u0759-\u075b\u076b\u076c\u0771\u0773\u0774\u0778\u0779])[\u0620-\u064a\u066e-\u06ff\u0710-\u072f\u074d-\u077f\u07ca-\u07ea\u07fa\u180a\u1820-\u1878\u1887-\u18a8\u200d]\p{Mn}*$/u;
/** And one that joins the one before it. */
const JOINS_LAST =
  /^(?![\u0621\u0674])[\u0620-\u064a\u066e-\u06ff\u0710-\u072f\u074d-\u077f\u07ca-\u07ea\u07fa\u180a\u1820-\u1878\u1887-\u18a8\u200d]/;

/** Whether the letters either side of a place in a text join there. */
function joinsAt(text: string, at: number): boolean {
  return (
    at > 0 &&
    at < text.length &&
    JOINS_LAST.test(text.slice(at, at + 1)) &&
    JOINS_NEXT.test(text.slice(Math.max(0, at - 8), at))
  );
}

/**
 * Whether a line the engine broke ends before a place `breaks` has and the
 * engine has not, which the text after it up to that place would fit: the
 * engine's next line starts with the text up to there, where a small kana
 * glued it to what is before it.
 */
function kanaMovesALine(
  layout: TextLayoutLike,
  breaks: readonly BreakAt[],
  width: number,
  text: string,
): boolean {
  const lines = layout.lines;
  const offsets = codeUnitOffsets(text);
  let k = 0;
  for (let i = 0; i + 1 < lines.length; i += 1) {
    const end = lines[i].end;
    const next = lines[i + 1];
    while (k < breaks.length && breaks[k].at <= end) k += 1;
    if (k >= breaks.length) return false;
    const at = breaks[k].at;
    if (at >= next.end) continue;
    const used = lines[i].advance ?? lines[i].width;
    const more =
      layout.caretPosition(codePointAtOffset(offsets, at)).x -
      layout.caretPosition(codePointAtOffset(offsets, next.start)).x;
    if (used + more <= width + FIT_SLACK) return true;
  }
  return false;
}

/** A character of a right-to-left script, or a control that embeds one. */
const RTL_TEXT = /[֐-ࣿיִ-﷿ﹰ-﻿‏‫‮⁧]|\uD802[\uDC00-\uDFFF]|\uD83A/;

/** Whether a text keeps its spaces as `break-spaces` does where its lines
 *  wrap (`layoutBreakSpaces`). */
function keepsBreakSpaces(item: Extract<Item, { kind: 'text' }>): boolean {
  const style = item.box.style;
  return !item.control && style.breakSpaces && style.whiteSpace === 'pre-wrap';
}

/**
 * Where the line a `break-spaces` paragraph starts at `from` ends: where
 * the engine ends it, or before the first of the spaces it hung there that
 * does not fit (CSS Text 3, 4.1.3) — after the last that does, or, where
 * none does, at the line's last break before its last word, which the
 * engine finds when that word is glued to the space after it. Where there
 * is no such break the space goes on the line past its end, which is the
 * first place a line may break after the word.
 */
function breakSpacesEnd(
  items: Extract<Item, { kind: 'text' }>[],
  runs: TextRun[],
  starts: number[],
  total: number,
  from: number,
  fonts: FontsLike,
  base: Record<string, unknown>,
  options: Parameters<FontsLike['layout']>[2] & { maxWidth: number },
  first: number = BREAK_SPACES_WINDOW,
  memo: ProbeMemo | null = null,
): number {
  // A probe is laid out by the engine and not through the pass's cache
  // (`TextLayoutCache`), which keeps every layout a pass makes until the
  // next: each line's probe is a text no other line asks for, and a long
  // `break-spaces` document — ProseMirror's editor is one, Speedometer's
  // TipTap editor a book of Proust in it — kept a shaped window of it for
  // every line, gigabytes, and the tab ran out of its heap.
  const engine = fonts.engine;
  const probeLayout = (probe: TextRun[]): ReturnType<FontsLike['layout']> =>
    engine
      ? sizedFor(engine, probe as DocumentRun[], base, options)
      : fonts.layout(probe, base, options);
  const keeps = (at: number): boolean => {
    const k = runIndexAt(starts, at);
    return (
      runs[k].text.charCodeAt(at - starts[k]) === 0x20 &&
      keepsBreakSpaces(items[k])
    );
  };
  const glued = new Set<number>();
  let window = first;
  let fallback = -1;
  for (let tries = 0; tries < 16; tries += 1) {
    // a probe with a space glued asks only whether the line breaks before
    // the word it is glued to, which the text to just past it says: laid
    // out to the window, a paragraph at its narrowest, a word a line, laid
    // a window out twice a line
    const to = Math.min(total, glued.size ? fallback + 1 : from + window);
    // a line the last probe set already, from here, short of where that
    // probe stopped or with nothing after it: a paragraph laid out a word
    // a line, at its narrowest, probed a window a word
    const known =
      !glued.size && memo && memo.from >= 0 && memo.from <= from
        ? memo.lines.find(
            (l) =>
              memo.from + l.start === from &&
              (memo.from + l.end < memo.to || memo.to >= total),
          )
        : undefined;
    let line: { end: number; width: number } | undefined;
    if (known) {
      line = { end: memo!.from + known.end - from, width: known.width };
    } else {
      let probe = sliceRuns(runs, from, to);
      if (glued.size) {
        const at = runStarts(probe);
        probe = replacedAt(
          probe,
          at,
          [...glued].map((g) => g - from).sort((a, b) => a - b),
          '\u00a0',
        );
      }
      const lines = probeLayout(probe).lines;
      line = lines[0];
      if (memo && !glued.size) {
        memo.from = from;
        memo.to = to;
        memo.lines = lines;
      }
    }
    if (!line) return total;
    const end = from + line.end;
    // a line that reaches as far as was laid out may reach further
    const reach = known ? memo!.to : to;
    if (!glued.size && end >= reach && reach < total && line.end > 0) {
      window *= 2;
      continue;
    }
    if (end <= from) return Math.max(from + 1, Math.min(total, end + 1));
    // a glued line still holding the space: no break before the word
    if (fallback >= 0 && end > fallback - 1) return fallback;
    // the spaces it hung, logical order; a forced break after them
    // is kept with them
    let last = end;
    const k = runIndexAt(starts, last - 1);
    if (runs[k].text.charCodeAt(last - 1 - starts[k]) === 10) last -= 1;
    const spaces: number[] = [];
    for (let at = last - 1; at >= from && keeps(at); at -= 1) spaces.push(at);
    if (!spaces.length) return end;
    spaces.reverse();
    let free = options.maxWidth - line.width;
    let fit = 0;
    for (const at of spaces) {
      const advance = spaceAdvance(fonts, runs[runIndexAt(starts, at)]);
      if (advance > free + FIT_SLACK) break;
      free -= advance;
      fit += 1;
    }
    if (fit === spaces.length) return end;
    if (fit > 0) return spaces[fit - 1] + 1;
    // none fits: glue the first to its word, and break before it
    glued.add(spaces[0]);
    fallback = spaces[0] + 1;
  }
  return fallback >= 0 ? fallback : total;
}

// --- the line under construction --------------------------------------------

interface OpenLine {
  /** How much of the line is used, from `left`. */
  x: number;
  left: number;
  texts: LineText[];
  atomics: AtomicPlacement[];
  edges: EdgePlacement[];
  /** All of the above in the order they were placed, which is the logical
   *  order, and where on the line each began: what a line with
   *  right-to-left text on it is put into visual order by. */
  order: Placed[];
  /** The advance of the spaces the line ends with, kept in `x` for what
   *  may follow them on it and no part of the line if nothing does. */
  hang: number;
  /** The first line's `text-indent`, which `x` starts at. */
  indent: number;
  /** Whether the line's last text ends in a character no line breaks
   *  after where an atomic inline follows it (`ATOMIC_GLUE`). */
  glued: boolean;
}

/**
 * What no line breaks beside an atomic inline at (CSS Text 3, 5.1): for
 * the Web's sake there is a soft wrap opportunity before and after every
 * atomic inline, even beside a character that would suppress one, but for
 * those of UAX #14's GL, WJ and ZWJ classes, other than U+00A0 NO-BREAK
 * SPACE — a narrow no-break space, a figure space, a non-breaking hyphen,
 * the Tibetan GL marks, a word joiner, a zero-width no-break space, a zero
 * width joiner, a combining grapheme joiner and the Mongolian vowel
 * separator.
 */
const ATOMIC_GLUE =
  /[\u034F\u035C-\u0362\u0F08\u0F0C\u0F12\u0FD9\u0FDA\u180E\u2007\u2011\u202F\u2060\uFEFF\u200D]/;

type Placed =
  | {
      kind: 'text';
      at: number;
      item: LineText;
      reads: Reading;
      /** Where the text was laid out from, in a paragraph with bidi levels
       *  (`ParagraphBidi`): its segment's place in the paragraph's text,
       *  runs and spans, which `levelPieces` splits it by. */
      from?: { para: number; runs: TextRun[]; spans: SpanMap };
      /** Its UAX #9 level, once `levelPieces` has found it one. */
      level?: number;
      /** Where its first letter is in the paragraph, and where its last one
       *  ends, with that level. */
      letters?: [number, number];
      /** The level of an isolate's mark between it and the piece before it,
       *  the lowest of several (`isolateBetween`). */
      apart?: number;
    }
  | {
      kind: 'atomic';
      at: number;
      item: AtomicPlacement;
      /** Its object replacement character's place in the paragraph. */
      para?: number;
      level?: number;
      /** As a text's is. */
      apart?: number;
    }
  | { kind: 'edge'; at: number; item: EdgePlacement };

/** Which way a fragment's letters read: all one way, both, or neither —
 *  spaces, digits and punctuation, which are neutrals. */
type Reading = 'ltr' | 'rtl' | 'mixed' | null;

function openLine(indent: number): OpenLine {
  return {
    x: indent,
    left: 0,
    texts: [],
    atomics: [],
    edges: [],
    order: [],
    hang: 0,
    indent,
    glued: false,
  };
}

/** Whether a line may break where it has got to: after the white space it
 *  ends on, which hangs, or after an inline-block, where its block wraps. */
function breaksAtEnd(open: OpenLine, style: ComputedStyle): boolean {
  return (
    wraps(style) &&
    (open.hang > 0 || open.order[open.order.length - 1]?.kind === 'atomic')
  );
}

/**
 * Whether a line may break before an inline box's opening edge, between
 * what the line has got to and `next`, the text after the edge: after an
 * atomic, or after the white space the line ends on, as `breaksAtEnd`
 * says, or where the text engine breaks the line's last text and `next`
 * run together (`breaksBetween`). An edge on the way is no place to break
 * of its own (CSS Text 3, 5.1), and a line with no text or atomic on it
 * yet has none to hold on to.
 */
function breaksAfterLine(
  open: OpenLine,
  style: ComputedStyle,
  fonts: FontsLike,
  base: Record<string, unknown>,
  next: readonly TextRun[],
  anywhere: boolean,
): boolean {
  if (!wraps(style)) return false;
  if (open.hang > 0) return true;
  for (let i = open.order.length - 1; i >= 0; i -= 1) {
    const placed = open.order[i];
    if (placed.kind === 'edge') continue;
    if (placed.kind === 'atomic') {
      return !runsOn(columnText(placed.item.box), next, fonts, base, anywhere);
    }
    const text = placed.item;
    const runs = LAYOUT_RUNS.get(text.layout);
    if (!runs) return true;
    const end = text.layout.lines[text.layoutLine].end;
    return breaksBetween(fonts, base, runs, end, next, anywhere);
  }
  return true;
}

/**
 * A ruby column's base's text, which is what a line breaks beside: a column
 * is an atomic inline here, with a place to break before it and after it,
 * and a ruby is none to CSS, whose line may break beside one only where it
 * may between the letters there (CSS Ruby 1, 3.2). So an opening bracket
 * stays before it and a closing one after. Null for any other atomic, and
 * for a base that holds more than text.
 */
function columnText(box: Box): TextRun[] | null {
  const base = RUBY_COLUMNS.get(box)?.base;
  if (!base) return null;
  const runs: TextRun[] = [];
  const gather = (at: Box): boolean =>
    at.children.every((child) => {
      if (child.outOfFlow || child.isFloat) return true;
      if (child.kind === 'inline') return gather(child);
      if (child.kind !== 'text') return false;
      if (child.text) runs.push(runFor(child.text, child.style, child.el));
      return true;
    });
  return gather(base) && runs.length ? runs : null;
}

/** Two ideographs, or a kana that may start a line after one: a line may
 *  break between them whatever the engine, which most rubies are among. */
const IDEOGRAPH_OR_KANA =
  /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u;
const KEEPS_OFF_START =
  /^[々〻ぁぃぅぇぉっゃゅょゎゕゖゝゞァィゥェォッャュョヮヵヶㇰ-ㇿヽヾー]$/u;

/** Whether no line may break between two texts beside each other, one of
 *  them a ruby's base; not where either is none (`columnText`). */
function runsOn(
  before: readonly TextRun[] | null,
  after: readonly TextRun[] | null,
  fonts: FontsLike,
  base: Record<string, unknown>,
  anywhere: boolean,
): boolean {
  if (!before || !after) return false;
  const end = runsLength(before);
  const next = charAt(after, 0);
  if (
    IDEOGRAPH_OR_KANA.test(charAt(before, end - 1)) &&
    IDEOGRAPH_OR_KANA.test(next) &&
    !KEEPS_OFF_START.test(next)
  ) {
    return false;
  }
  return !breaksBetween(fonts, base, before, end, after, anywhere);
}

/** The text of the ruby column that is next from `from` on, past the edges
 *  of inline boxes and the floats before it, how wide it is with those
 *  edges, and what is after it. Null where something else is next. */
function rubyAt(
  items: readonly Item[],
  from: number,
): { text: TextRun[]; width: number; next: number } | null {
  let edges = 0;
  for (let i = from; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind === 'float') continue;
    if (item.kind === 'edge') {
      edges += item.width;
      continue;
    }
    if (item.kind !== 'atomic') return null;
    const { box } = item;
    const text = columnText(box);
    const outer = box.width + box.marginLeft + box.marginRight;
    return text && { text, width: edges + outer, next: i + 1 };
  }
  return null;
}

/** How wide what follows a ruby column is up to where a line may first break:
 *  the columns after it whose text runs on from its own, and the text after
 *  those up to its first place to break. */
function heldAfter(
  items: readonly Item[],
  from: number,
  column: readonly TextRun[],
  fonts: FontsLike,
  base: Record<string, unknown>,
  anywhere: boolean,
): number {
  let width = 0;
  let text = column;
  for (;;) {
    const ruby = rubyAt(items, from);
    if (!ruby) break;
    if (!runsOn(text, ruby.text, fonts, base, anywhere)) return width;
    width += ruby.width;
    ({ text, next: from } = ruby);
  }
  const after = textAfterEdges(items, from);
  if (!after || !runsOn(text, after, fonts, base, anywhere)) return width;
  const [first] = fonts.layout(after, base, {
    maxWidth: MIN_CONTENT_WIDTH,
    overflowWrap: 'normal',
  }).lines;
  return width + (first?.width ?? 0);
}

/**
 * How wide the edges are between the text the open line ends on and text
 * starting at `start` in `runs`, where the one runs on into the other
 * (`JOINS`): neither is white space at the join, and no atomic, which has a
 * break before and after it, is between them. Undefined where they do not
 * join, or the line has no text yet. Letters on either side are taken to
 * join whatever they are, which may count an ideograph's join that the
 * engine would break at: it makes the bound it is for a larger one, never a
 * smaller.
 */
function joinsOnto(
  open: OpenLine,
  runs: readonly TextRun[],
  start: number,
): number | undefined {
  if (open.hang > 0) return undefined;
  const next = charAt(runs, start);
  if (next === '' || SPACE.test(next)) return undefined;
  let edges = 0;
  for (let i = open.order.length - 1; i >= 0; i -= 1) {
    const placed = open.order[i];
    if (placed.kind === 'edge') {
      edges += placed.item.width;
      continue;
    }
    if (placed.kind === 'atomic') return undefined;
    const text = placed.item;
    const before = LAYOUT_RUNS.get(text.layout);
    if (!before) {
      return undefined;
    }
    const last = charAt(before, text.layout.lines[text.layoutLine].end - 1);
    return last === '' || SPACE.test(last) ? undefined : edges;
  }
  return undefined;
}

/**
 * Whether a line may break between two texts an inline box's edge stands
 * between — the text of `before` up to the code unit `end`, and `after` —
 * which is where it may break them run together, the edge being no place
 * to break (CSS Text 3, 5.1). After white space, and not before it, where
 * the break is after that white space instead (UAX #14, LB7). Never between
 * two letters or digits of the alphabets whose words break only at spaces,
 * which is every edge in running text, and needs no asking. Anything else
 * — a hyphen, a dash, an ideograph or kana, a bracket, a slash — is asked
 * of the text engine: the two words, laid out at no width, break at every
 * place a line may, which is UAX #14 as the `linebreak` package has it on
 * both backends — ntk breaks every line with it, and react-x11's CoreText
 * engine a text at no width. So an edge after a hyphen, or between two
 * ideographs, is a place to break exactly where the same text with no edge
 * in it is one; a list of classes here would be a third opinion.
 *
 * Counted, not located: the words run together break into as many pieces
 * as the two apart where they break between them, and one fewer where the
 * last piece of the one runs on into the first of the other. The line
 * offsets are no answer, as they are not the text's on every backend: the
 * CoreText engine lays out a copy with a line break put in at each place,
 * and its offsets are that copy's.
 */
function breaksBetween(
  fonts: FontsLike,
  base: Record<string, unknown>,
  before: readonly TextRun[],
  end: number,
  after: readonly TextRun[],
  anywhere: boolean,
): boolean {
  const last = charAt(before, end - 1);
  const next = charAt(after, 0);
  // nothing to hold the two together
  if (last === '' || next === '') return true;
  if (SPACE.test(last)) return true;
  if (SPACE.test(next)) return false;
  if (anywhere) return true;
  if (HOLDS.test(last) && HOLDS.test(next)) return false;
  if (NO_BREAK_AFTER.test(last) || NO_BREAK_BEFORE.test(next)) return false;
  const tail = sliceRuns(before, lastSpace(before, end) + 1, end);
  const head = sliceRuns(after, 0, firstSpace(after));
  const pieces = (runs: TextRun[]): number =>
    fonts.layout(runs, base, {
      maxWidth: MIN_CONTENT_WIDTH,
      overflowWrap: 'normal',
    }).lines.length;
  return pieces([...tail, ...head]) === pieces(tail) + pieces(head);
}

/** The width a text is laid out at to break it at every place it may
 *  break: none — at a pixel, CoreText breaks inside words (`block.ts`'s
 *  `MIN_CONTENT_PROBE`). */
const MIN_CONTENT_WIDTH = 0;

/** White space a line breaks after — the line separator `text-wrap:
 *  pretty` asks for a break with among it (`LINE_SEPARATOR`). */
const SPACE = /^[ \t\n\u2028]$/;

/** Letters and digits of the Latin, Greek and Cyrillic alphabets, and the
 *  marks on them: no line breaks between two of these (UAX #14, LB9, LB23,
 *  LB25, LB28). */
const HOLDS =
  /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Nd}\p{M}]$/u;

/** What no line breaks after, whatever follows: an opening bracket, a
 *  straight quote and a no-break space (UAX #14, LB12, LB14, LB19). */
const NO_BREAK_AFTER = /^[([{"'\u00a0]$/;

/** What no line breaks before, whatever precedes: a closing bracket, a
 *  stop, a comma, a colon, `!`, `?`, `/` and a straight quote (UAX #14,
 *  LB13, LB19) — the punctuation after a link or a `<code>`, which needs
 *  no asking either. */
const NO_BREAK_BEFORE = /^[)\]},.;:!?/"']$/;

/** The code unit at an offset into runs' joined text, or '' outside it. */
function charAt(runs: readonly TextRun[], at: number): string {
  if (at < 0) return '';
  let from = 0;
  for (const run of runs) {
    const next = from + run.text.length;
    if (at < next) return run.text[at - from];
    from = next;
  }
  return '';
}

/** Where the last white space before a code-unit offset is, or -1. */
function lastSpace(runs: readonly TextRun[], end: number): number {
  let found = -1;
  let from = 0;
  for (const run of runs) {
    if (from >= end) break;
    const text = run.text.slice(0, end - from);
    const at = Math.max(
      text.lastIndexOf(' '),
      text.lastIndexOf('\t'),
      text.lastIndexOf('\n'),
      text.lastIndexOf('\u2028'),
    );
    if (at >= 0) found = from + at;
    from += run.text.length;
  }
  return found;
}

/** Where the first white space in runs' joined text is, or its length. */
function firstSpace(runs: readonly TextRun[]): number {
  let from = 0;
  for (const run of runs) {
    const at = run.text.search(/[ \t\n\u2028]/);
    if (at >= 0) return from + at;
    from += run.text.length;
  }
  return from;
}

function runsLength(runs: readonly TextRun[]): number {
  let length = 0;
  for (const run of runs) length += run.text.length;
  return length;
}

/**
 * The text inline boxes' edges from `from` on stand before, up to its first
 * white space: what the text before the edges runs on into. Null where an
 * atomic comes first, which has a break before it, or nothing does.
 */
function textAfterEdges(
  items: readonly Item[],
  from: number,
): TextRun[] | null {
  const runs: TextRun[] = [];
  for (let i = from; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind === 'edge' || item.kind === 'float') continue;
    if (item.kind === 'atomic') break;
    const text = item.run.text;
    const stop = text.search(/[ \t\n\u2028]/);
    if (stop < 0) {
      runs.push(item.run);
      continue;
    }
    runs.push({ ...item.run, text: text.slice(0, stop + 1) });
    break;
  }
  return runs.length ? runs : null;
}

/**
 * The box whose `white-space` says whether a line may break before the
 * inline-block at `index`: the nearest one holding both it and what is
 * before it on the line (CSS Text 3, 5.1). Two images, each in a
 * `white-space: pre` span, side by side in a block that wraps, may be
 * broken between, where the second's own span kept them on one line (WPT's
 * `line-breaking-030`); a row of them in one `nowrap` box may not.
 */
function breakDecider(
  items: readonly Item[],
  index: number,
  box: Box,
  block: Box,
): Box {
  const own = box.parent ?? block;
  let before: Box | null = null;
  for (let i = index - 1; i >= 0 && !before; i -= 1) {
    const item = items[i];
    if (item.kind === 'text' || item.kind === 'atomic') before = item.box;
  }
  if (!before) return own;
  const around = new Set<Box>();
  for (let at: Box | null = before; at && at !== block; at = at.parent) {
    around.add(at);
  }
  for (let at: Box | null = own; at && at !== block; at = at.parent) {
    if (around.has(at)) return at;
  }
  return block;
}

/**
 * The table cell width calculation quirk (Quirks Mode Standard 3): whether
 * two images, one straight after the other, are not to be broken between.
 * They are not where a quirks-mode document's cell of no width of its own is
 * asked how narrow it comes, so its column is as wide as a picture sliced in
 * pieces is. In the width the cell gets, its lines break as any do, as in
 * Blink (`IsStickyImagesQuirkForContentSize`).
 */
function stuckImages(
  block: Box,
  width: number,
  items: readonly Item[],
  /** Where the second of them is. */
  index: number,
): boolean {
  if (
    !quirkHeights.any ||
    width !== MIN_CONTENT_PROBE ||
    block.kind !== 'table-cell' ||
    block.style.width !== AUTO ||
    block.style.widthKeyword !== null
  ) {
    return false;
  }
  const picture = (item: Item | undefined): boolean =>
    item?.kind === 'atomic' && item.box.replaced === 'image';
  // whatever inline boxes open or close between the two
  let before = index - 1;
  while (items[before]?.kind === 'edge') before -= 1;
  return picture(items[index]) && picture(items[before]);
}

/**
 * The most `unbreakableAfter` could come to, with no layout: the edges on
 * the way, and the text up to its first white space at half again its size
 * a character, which no glyph a document sets words in is wider than, and
 * its letter spacing (`longestWord`'s estimate).
 */
function unbreakableBound(items: readonly Item[], from: number): number {
  let width = 0;
  for (let i = from; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind === 'float') continue;
    if (item.kind === 'edge') {
      width += Math.max(0, item.width);
      continue;
    }
    if (item.kind === 'atomic') break;
    const run = item.run;
    const stop = run.text.search(/[ \t\n\u2028]/);
    const per = (run.size ?? 16) * 1.5 + Math.max(0, run.letterSpacing ?? 0);
    width += (stop < 0 ? run.text.length : stop) * per;
    if (stop >= 0) break;
  }
  return width;
}

/** How wide the edges from `from` on are that close inline boxes, up to
 *  one that opens a box or anything but an edge or a float. */
function closingEdges(items: readonly Item[], from: number): number {
  let width = 0;
  for (let i = from; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind === 'float') continue;
    if (item.kind !== 'edge' || item.side !== 'end') break;
    width += item.width;
  }
  return width;
}

/** Whether a code-unit offset into runs' joined text is between two
 *  letters or digits: inside a word, where only `overflow-wrap` breaks. */
function insideWord(runs: readonly TextRun[], at: number): boolean {
  return (
    WORD_CHAR.test(charAt(runs, at - 1)) && WORD_CHAR.test(charAt(runs, at))
  );
}

/**
 * How wide the content from `from` on is up to where its line may break:
 * its text up to a space it may break at — one `holdNoWrap` left a space —
 * or, in a block that does not wrap, up to a line's end, with the edges of
 * inline boxes on the way, and an inline-block, which has a break before it
 * where the block wraps. Floats take no room on the line.
 */
function unbreakableAfter(
  items: readonly Item[],
  from: number,
  style: ComputedStyle,
  fonts: FontsLike,
  base: Record<string, unknown>,
): number {
  const wrapping = wraps(style);
  const runs: TextRun[] = [];
  let width = 0;
  for (let i = from; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind === 'float') continue;
    if (item.kind === 'edge') {
      width += item.width;
      continue;
    }
    if (item.kind === 'atomic') {
      if (wrapping) break;
      width += item.box.width + item.box.marginLeft + item.box.marginRight;
      continue;
    }
    const text = item.run.text;
    const stop = wrapping ? text.search(/[ \t\n\u2028]/) : text.indexOf('\n');
    if (stop < 0) {
      runs.push(item.run);
      continue;
    }
    if (stop > 0) runs.push({ ...item.run, text: text.slice(0, stop) });
    break;
  }
  return runs.length
    ? width + fonts.layout(runs, base, { fit: PARAGRAPH_FIT }).width
    : width;
}

/**
 * Close a line: its height and baseline from what is on it, then where it
 * sits — in the room `bandFor` answers for a line that tall, and aligned in
 * it by `shift` of the room it did not use (0 flush left, 1 flush right, ½
 * centred), moved onto every text, atomic and edge on it at once.
 */
/** Whether the tree being laid out is a quirks-mode document's, whose
 *  lines of no text take no strut (`finishLine`). Set with `quirkHeights`
 *  as a layout of a tree begins. */
export const quirkLines = { any: false };

/**
 * The struts of a quirks-mode document's blocks, which hold a line open only
 * where it has text (Quirks Mode Standard 3.3): an image alone on a line is
 * its height. Not a list item's, which keeps its line height in every
 * engine (whatwg/quirks#38), nor where an atomic on the line has a margin
 * down it, which Chromium and Gecko hold the line open for. A copy of the
 * strut, since `strutOf`'s are shared.
 */
const QUIRK_STRUTS = new WeakSet<InlineDecoration>();

/**
 * What a quirks-mode line's text says of its strut (Quirks Mode Standard
 * 3.3, the line height calculation quirk): whether the block's own inline
 * box holds text on it, outside every inline box, without which its strut
 * takes no room; and which of the texts are a `<br>` alone, by their place
 * on the line, with the break. Text all in a `<span>` of a smaller line
 * height is as tall as the span makes it, and a line holding a `<br>` and
 * nothing else is as tall as the `<br>`'s own line height, as all three
 * engines have it (WPT's br-line-height-*-quirks); on a line with
 * anything else a `<br>` takes no room at all.
 */
function quirkLine(texts: readonly LineText[]): {
  root: boolean;
  breaks: Map<number, Box>;
} {
  let root = false;
  const breaks = new Map<number, Box>();
  for (let i = 0; i < texts.length; i += 1) {
    const text = texts[i];
    const natural = text.layout.lines[text.layoutLine];
    let brk: Box | null = null;
    let other = false;
    for (const run of natural?.runs ?? []) {
      const at = text.spans.boxAt?.(run.start);
      if (!at) {
        if (!controlsAlone(run)) {
          other = true;
          root = true;
        }
        continue;
      }
      if (at.kind === 'break') {
        brk = at;
        continue;
      }
      other = true;
      if (at.parent?.kind !== 'inline') root = true;
    }
    // a line of a `<br>` alone, whose line feed its engine lays out as no
    // run at all
    if (!brk && !other && natural) {
      const at = text.spans.boxAt?.(natural.start);
      if (at?.kind === 'break') brk = at;
    }
    if (brk && !other) breaks.set(i, brk);
  }
  return { root, breaks };
}

/** How far short of its width the text a line ends with ends: a text is as
 *  wide as it was fitted, rounded up to a 64th, and the engine sets one it
 *  aligns by where its glyphs end, so the same words landed a pixel apart
 *  where the lines are made a piece at a time (WPT's text-align-last-010). */
function shortOfWidth(open: OpenLine): number {
  const last = open.order.at(-1);
  if (last?.kind !== 'text') return 0;
  const { layout, layoutLine } = last.item;
  const line = layout.lines[layoutLine];
  const run = line?.runs.at(-1);
  return run ? Math.max(0, line.width - run.x - run.width) : 0;
}

function quirkStrut(
  strut: InlineDecoration,
  quirks: boolean,
): InlineDecoration {
  if (!quirkLines.any || !quirks) return strut;
  const copy = { ...strut };
  QUIRK_STRUTS.add(copy);
  return copy;
}

/** How far the annotations of the rubies on a line reach past it, which is
 *  beside the floats as the line is, `baseline` being how far down the line
 *  its own is. */
function pastOpen(open: OpenLine, baseline: number, height: number): number {
  let over = 0;
  let under = 0;
  for (const placed of open.atomics) {
    const reach = RUBY_COLUMNS.get(placed.box)?.reach;
    if (!reach) continue;
    const top = baseline - atomicBaseline(placed.box) - (placed.raise ?? 0);
    over = Math.max(over, -top - reach.over);
    under = Math.max(under, top + reach.under - height);
  }
  return over + under;
}

function finishLine(
  open: OpenLine,
  y: number,
  bandFor: (height: number) => { left: number; right: number },
  shift: number,
  rtl: boolean,
  strut: InlineDecoration | null,
  lifts: Lifts | null = null,
  justify: LineJustify | null = null,
  /** The paragraph's bidi levels, where it has them (`ParagraphBidi`). */
  levels: LineLevels | null = null,
  /** The fonts, where the line's text has emphasis marks to place, which
   *  the line makes no room for itself (`spaceAnnotated`). */
  emphasized: FontsLike | null = null,
  /** What says how tall the boxes of the line's text are (`boxRoom`). */
  boxed: BoxRooms | null = null,
): LineBox | null {
  // an outline round an empty inline box makes no line, and is drawn on none
  if (
    !open.texts.length &&
    !open.atomics.length &&
    open.edges.every((edge) => outlineAlone(edge.box))
  ) {
    return null;
  }
  if (open.hang > 0) {
    // The line ends on the spaces its last text ends on, and they are
    // removed (CSS Text 3, 4.1.2): the text takes no room for them, and
    // what was set after them, the end edges of the boxes they are in,
    // stands where the text's content ends. Left a space past it, a list
    // item that ended its line was a space wider than its link.
    for (let i = open.order.length - 1; i >= 0; i -= 1) {
      const placed = open.order[i];
      if (placed.kind === 'text') {
        placed.item.trail = 0;
        placed.item.trailRun = undefined;
        break;
      }
      if (placed.kind !== 'edge') break;
      placed.at -= open.hang;
      placed.item.x -= open.hang;
    }
  }
  const reordered = levels
    ? levelPieces(open, levels) ||
      open.order.some((p) => p.kind === 'edge' && needsOrdering(p, rtl))
    : open.order.some((p) => needsOrdering(p, rtl));
  if (reordered) reorderLine(open, rtl);
  // Every line box starts with the block's strut, its face at its line
  // height, so a line of images alone is still as tall as `line-height`
  // makes a line (CSS 2.1 10.8.1). Not one with nothing on it that takes
  // room, which has no height at all (9.4.2), nor one that holds a block
  // an inline box was split around, which is no line of text.
  // In a quirks-mode document a line with no text and no inline box with
  // an edge across it takes none: its root inline box has no line height
  // (Quirks Mode Standard 3.3), so an image alone on a line is its height.
  // A ruby column is no atomic to CSS Ruby but the inline boxes the fix-up
  // made it of, so one that came to nothing holds no line either, as an
  // empty inline box does not: an empty `<rb>` made one, and what is
  // positioned in it stood on its baseline (WPT's contain-paint-005)
  const quirky = strut !== null && QUIRK_STRUTS.has(strut);
  const quirk = quirky ? quirkLine(open.texts) : null;
  const held =
    strut &&
    ((quirk ? quirk.root : open.texts.length > 0) ||
      open.atomics.some(
        (placed) =>
          placed.box.style.display.startsWith('inline') &&
          !emptyRubyColumn(placed.box) &&
          (!quirky ||
            placed.box.marginTop !== 0 ||
            placed.box.marginBottom !== 0),
      ) ||
      open.edges.some(
        (edge) => edge.width !== 0 || hasEdgeOn(edge.box, edge.side),
      ));
  let ascent = held ? strut.ascent : 0;
  let descent = held ? strut.descent : 0;
  // A text `vertical-align` raises takes its own box's room about where it
  // is raised to. A `top` or `bottom` box takes the room of all it holds
  // on the line about its baseline, and the line is as tall as that.
  const lifted = lifts ? open.texts.map((text) => lifts.of(text)) : null;
  let edges: Map<
    Box,
    { to: 'top' | 'center' | 'bottom'; ascent: number; descent: number }
  > | null = null;
  for (let i = 0; i < open.texts.length; i += 1) {
    if (emphasized) placeMarks(emphasized, open.texts[i]);
    const lift = lifted?.[i];
    if (lift) {
      if (lift.edge) {
        edges ??= new Map();
        let room = edges.get(lift.edge.box);
        if (!room) {
          room = {
            to: lift.edge.to,
            ascent: lift.edge.ascent,
            descent: lift.edge.descent,
          };
          edges.set(lift.edge.box, room);
        }
        room.ascent = Math.max(room.ascent, lift.ascent + lift.raise);
        room.descent = Math.max(room.descent, lift.descent - lift.raise);
      } else {
        ascent = Math.max(ascent, lift.ascent + lift.raise);
        descent = Math.max(descent, lift.descent - lift.raise);
      }
      continue;
    }
    const natural = open.texts[i].layout.lines[open.texts[i].layoutLine];
    // A `<br>` on a quirks-mode line takes its own line height where it is
    // all the line holds, and none where it holds anything else (`quirkLine`)
    if (quirk && boxed && quirk.breaks.has(i)) {
      if (
        open.texts.length > 1 ||
        open.atomics.length > 0 ||
        open.edges.length > 0
      ) {
        continue;
      }
      // its room whole, a descent below nothing and all: a line height
      // under its face's leaves an ascent past the line's top
      const room = strutOf(boxed.fonts, quirk.breaks.get(i)!.style);
      ascent = room.ascent;
      descent = room.descent;
      continue;
    }
    // with its leading shared as the strut's is: it is drawn on the line's
    // baseline, wherever its engine put its own
    let own = lineAscent(natural);
    let under = natural.height - own;
    // and no taller than its boxes are, where their line heights say how
    // tall that is: asked only of a text that reaches past the strut, or of
    // any on a quirks-mode line the strut does not hold
    if (
      boxed &&
      strut &&
      ((quirk !== null && !held) ||
        own > strut.ascent + ROOM_EPS ||
        under > strut.descent + ROOM_EPS)
    ) {
      const room = boxRoom(boxed, open.texts[i], natural, quirk !== null);
      if (room) {
        own = Math.min(own, room.ascent);
        under = Math.min(under, room.descent);
      }
    }
    // and no shorter than the first font of each box it is in
    const fontsOwn = boxed?.deep
      ? boxFonts(boxed, open.texts[i], natural)
      : null;
    if (fontsOwn) {
      own = Math.max(own, fontsOwn.ascent);
      under = Math.max(under, fontsOwn.descent);
    }
    // and no shorter than the fonts on it reach, where every box's line
    // height is `normal` (`reachOfFonts`)
    if (boxed && reachesPastLine(natural)) {
      const reach = reachOfFonts(boxed, open.texts[i], natural);
      if (reach) {
        own = Math.max(own, reach.ascent);
        under = Math.max(under, reach.descent);
      }
    }
    ascent = Math.max(ascent, own);
    descent = Math.max(descent, under);
  }
  // an inline box with no text on the line is on it all the same, as tall
  // as its own face and line height make it (CSS 2.1 10.8): an empty one,
  // or one whose text is on another line — raised, or with a line height
  // of its own, which an empty `<span>` made the line's no taller for.
  // Only on a line that is one at all, which is none for boxes of no
  // edges and no text (9.4.2)
  if (lifts && held) {
    for (const placed of open.edges) {
      if (placed.side !== 'start' || placed.box.kind !== 'inline') continue;
      const room = lifts.ofBox(placed.box);
      if (!room) continue;
      ascent = Math.max(ascent, room.ascent + room.raise);
      descent = Math.max(descent, room.descent - room.raise);
    }
  }
  // `top`, `bottom` and `center` boxes are set against the line's edges or
  // its middle rather than its baseline, so all they ask of it is to be as
  // tall as they are
  let top = 0;
  let middle = 0;
  let bottom = 0;
  /** The `top`, `center` or `bottom` inline box each atomic in one is in. */
  let subtrees: Map<AtomicPlacement, Box> | null = null;
  for (const placed of open.atomics) {
    const box = placed.box;
    const h = box.height + box.marginTop + box.marginBottom;
    const edge = lineEdgeOf(box.style);
    // raised with the inline boxes it is in, as their text is
    const up = !edge && lifts && box.parent ? lifts.around(box.parent) : null;
    if (up) {
      placed.raise = (placed.raise ?? 0) + up.raise;
      if (up.edge) {
        (subtrees ??= new Map()).set(placed, up.edge.box);
        edges ??= new Map();
        let room = edges.get(up.edge.box);
        if (!room) {
          const { to, ascent, descent } = up.edge;
          edges.set(up.edge.box, (room = { to, ascent, descent }));
        }
        const b = atomicBaseline(box);
        room.ascent = Math.max(room.ascent, b + placed.raise);
        room.descent = Math.max(room.descent, h - b - placed.raise);
        continue;
      }
    }
    if (edge) {
      if (edge === 'top') top = Math.max(top, h);
      else if (edge === 'center') middle = Math.max(middle, h);
      else bottom = Math.max(bottom, h);
      continue;
    }
    // on the line's baseline by its own, raised from it by its
    // `vertical-align`, and below it by the rest of it
    const raise = placed.raise ?? 0;
    const b = atomicBaseline(box);
    ascent = Math.max(ascent, b + raise);
    descent = Math.max(descent, h - b - raise);
  }
  if (edges) {
    for (const room of edges.values()) {
      const h = room.ascent + room.descent;
      if (room.to === 'top') top = Math.max(top, h);
      else if (room.to === 'center') middle = Math.max(middle, h);
      else bottom = Math.max(bottom, h);
    }
  }
  // Where the baseline goes in a line one of them made taller than the
  // rest is left open (CSS 2.1 10.8.1). Browsers keep it where the rest
  // puts it, under the line's top, and only a taller `bottom` box moves it
  // down: an image set `top` beside a line of text has the text at its
  // top, not halfway down it.
  let height = ascent + descent;
  let baseline = ascent;
  if (bottom > height) {
    baseline += bottom - height;
    height = bottom;
  }
  // one set by its middle reaches as far past the rest above as below
  if (middle > height) {
    baseline += (middle - height) / 2;
    height = middle;
  }
  height = Math.max(height, top);

  // Placed beside the floats at the text's height; a float the whole line
  // reaches moves it, and the alignment divides the room that is left.
  // The indent is at the line's start, which is its right in a
  // right-to-left paragraph: the content moves back over it there, and
  // the room it takes is at the other end (CSS 2.1 16.1).
  const band = bandFor(
    annotated.any ? height + pastOpen(open, baseline, height) : height,
  );
  const indent = rtl ? open.indent : 0;
  let used = open.x - open.hang - indent;
  let free = band.right - indent - band.left - used;
  // A justified line fills its room (CSS Text 3, 7.4). Not yet one that
  // reads right to left, whose pieces are in visual order by now and would
  // take their shares from the wrong end: that is left at its start, as it
  // was.
  if (justify && !rtl && !reordered && Number.isFinite(free) && free > 0) {
    const grew = justifyLine(open, free, justify);
    used += grew;
    free -= grew;
  }
  let dx = band.left - open.left - indent;
  if (shift > 0 && Number.isFinite(free) && free > 0) {
    dx += (free + shortOfWidth(open)) * shift;
  }
  // and one wider than its room starts at its start edge, the right of a
  // right-to-left one, and spills past its left (CSS Text 3, 7.1), where
  // a line of atomics stood at the left and spilled past its end
  else if (rtl && Number.isFinite(free) && free < 0) dx += free;
  // the spaces a right-to-left line ends on are at its visual left (UAX #9,
  // L1), and hang past that edge rather than push what is on the line over
  // by their width: a box as wide as its line stood a space past its end
  if (rtl && open.hang > 0) dx -= open.hang;
  if (dx) {
    for (const text of open.texts) text.drawX += dx;
    for (const placed of open.atomics) placed.x += dx;
    for (const edge of open.edges) edge.x += dx;
    open.left += dx;
  }

  let textStart = Infinity;
  let textEnd = 0;
  for (const text of open.texts) {
    textStart = Math.min(textStart, text.textStart);
    textEnd = Math.max(textEnd, text.textEnd);
  }
  // and the line starts after them, so they are no overflow either: a
  // reach past the left of a right-to-left block shifts the document over
  const hung = rtl && open.hang > 0 ? open.hang : 0;
  const line: LineBox = {
    x: open.left + indent + hung,
    y,
    width: used,
    height,
    baseline,
    texts: open.texts,
    textStart: Number.isFinite(textStart) ? textStart : 0,
    textEnd,
    atomics: open.atomics,
    ...(open.edges.length ? { edges: open.edges } : null),
    ...(indent ? { indent } : null),
  };
  /** Where the boxes a text or an atomic is in, up to a `top` or `bottom`
   *  one, have their baselines, which their backgrounds are drawn from. */
  const noteRaises = (from: Box | null | undefined): void => {
    for (let at = from; at?.kind === 'inline'; at = at.parent) {
      const placed = lifts!.edgeOf(at);
      const room = placed && edges!.get(placed.edge);
      if (!room) break;
      const own = y + edgeBaseline(room.to, room, height);
      let raises = LINE_BOX_RAISES.get(line);
      if (!raises) LINE_BOX_RAISES.set(line, (raises = new Map()));
      raises.set(at, y + baseline - (own - placed.raise));
      SHIFTED_LINES.add(line);
    }
  };
  for (const placed of open.atomics) {
    const subtree = subtrees?.get(placed);
    if (subtree) {
      const room = edges!.get(subtree)!;
      placed.y =
        y +
        edgeBaseline(room.to, room, height) -
        atomicBaseline(placed.box) -
        placed.raise!;
      noteRaises(placed.box.parent);
    } else placed.y = y + alignAtomic(placed, line);
  }
  // each atomic's place among the texts, which levelPieces may have split
  if (open.atomics.length && open.texts.length) {
    let texts = 0;
    for (const placed of open.order) {
      if (placed.kind === 'text') texts += 1;
      else if (placed.kind === 'atomic') placed.item.before = texts;
    }
  }
  // Every fragment on this line shares the line's baseline, whatever its own
  // layout thinks: that is what makes a small `<span>` beside body text sit
  // on the same baseline rather than on its own. One that `vertical-align`
  // raises is drawn that far above it.
  for (let i = 0; i < open.texts.length; i += 1) {
    const text = open.texts[i];
    const natural = text.layout.lines[text.layoutLine];
    let at = y + baseline;
    const lift = lifted?.[i];
    if (lift) {
      const room = lift.edge && edges!.get(lift.edge.box)!;
      if (lift.edge) {
        at = y + edgeBaseline(lift.edge.to, room!, height) - lift.raise;
      } else at -= lift.raise;
      if (at !== y + baseline) {
        TEXT_RAISES.set(text, y + baseline - at);
        SHIFTED_LINES.add(line);
      }
      // and the boxes it is in, up to the `top` or `bottom` one, whose
      // backgrounds are drawn from their own baselines
      if (lift.edge && lifts) {
        noteRaises(text.spans.boxAt?.(text.layoutStart)?.parent);
      }
    }
    text.drawY = at - natural.baseline;
  }
  return line;
}

/**
 * Put a line's pieces in visual order. The text and the atomics first, by
 * UAX #9's L2 over pieces rather than characters: a fragment is in order
 * inside itself already — the engine laid it out bidirectionally — so what
 * is left to order is the fragments and the atomics between them, each at
 * a level: the paragraph's own, where it has them (`levelPieces`), and
 * otherwise the one it reads at (`readingLevels`).
 *
 * Then each element's edges, innermost first, around what of it is on the
 * line: CSS 2.1 8.6 puts an ltr element's left margin, border and padding
 * on its leftmost box and a rtl one's right ones on its rightmost, which is
 * a matter of its `direction` rather than of which way its text reads — so
 * an edge is placed beside its element's pieces, never ordered among them.
 * Each piece keeps the room it took, and a right-to-left fragment's hung
 * trailing space goes to its left, where its logical end is.
 */
function reorderLine(open: OpenLine, rtl: boolean): void {
  const order = open.order;
  const n = order.length;
  if (!n) return;
  const content: number[] = [];
  for (let i = 0; i < n; i += 1) if (order[i].kind !== 'edge') content.push(i);
  // UAX #9's levels where the paragraph's are known (`levelPieces`), each
  // piece at one of them; its reading otherwise
  const given = content.map((i) => {
    const p = order[i];
    return p.kind === 'edge' ? undefined : p.level;
  });
  const levels = given.every((level) => level !== undefined)
    ? (given as number[])
    : readingLevels(order, content, rtl);
  const isRtl = levels.map((level) => (level & 1) === 1);
  // An isolate's marks are at the level of what is around it, and end a run
  // of one above that though they take no room: a word and a `<bdi>` after
  // it were reversed as one run, and changed places. Each stands among the
  // pieces, past the last of them, until they are in order.
  const visual: number[] = [];
  const ranks = [...levels];
  for (let k = 0; k < content.length; k += 1) {
    const p = order[content[k]];
    const apart = p.kind === 'edge' ? undefined : p.apart;
    if (apart !== undefined && k > 0) {
      visual.push(ranks.length);
      ranks.push(apart);
    }
    visual.push(k);
  }
  for (let level = Math.max(0, ...levels); level >= 1; level -= 1) {
    for (let a = 0; a < visual.length;) {
      if (ranks[visual[a]] < level) {
        a += 1;
        continue;
      }
      let b = a;
      while (b < visual.length && ranks[visual[b]] >= level) b += 1;
      for (let i = a, j = b - 1; i < j; i += 1, j -= 1) {
        [visual[i], visual[j]] = [visual[j], visual[i]];
      }
      a = b;
    }
  }
  const seq = visual.filter((k) => k < content.length).map((k) => content[k]);

  const elements = new Map<Box, { start: number | null; end: number | null }>();
  for (let i = 0; i < n; i += 1) {
    const p = order[i];
    if (p.kind !== 'edge') continue;
    const sides = elements.get(p.item.box) ?? { start: null, end: null };
    sides[p.item.side] = i;
    elements.set(p.item.box, sides);
  }
  const inside = [...elements].sort(([a], [b]) => depthOf(b) - depthOf(a));
  for (const [box, { start, end }] of inside) {
    // what of the element is on this line: everything between its edges,
    // or the line's end where one of them is on another line
    const from = start ?? -1;
    const to = end ?? n;
    let lo = -1;
    let hi = -1;
    for (let k = 0; k < seq.length; k += 1) {
      if (seq[k] > from && seq[k] < to) {
        if (lo < 0) lo = k;
        hi = k;
      }
    }
    if (lo < 0) {
      // Nothing of it here but its edges: they go where it is in the text,
      // after what comes before it, in the paragraph's direction.
      let at = rtl ? seq.length : 0;
      for (let i = from - 1; i >= 0; i -= 1) {
        const k = seq.indexOf(i);
        if (k >= 0) {
          at = rtl ? k : k + 1;
          break;
        }
      }
      lo = at;
      hi = at - 1;
    }
    const ltr = box.style.direction !== 'rtl';
    const left = ltr ? start : end;
    const right = ltr ? end : start;
    if (right !== null) seq.splice(hi + 1, 0, right);
    if (left !== null) seq.splice(lo, 0, left);
  }

  let x = order[0].at;
  for (const i of seq) {
    const piece = order[i];
    const room = (i + 1 < n ? order[i + 1].at : open.x) - piece.at;
    let dx = x - piece.at;
    if (piece.kind === 'text') {
      const natural = piece.item.layout.lines[piece.item.layoutLine];
      const k = content.indexOf(i);
      if (isRtl[k] && natural) dx += Math.max(0, room - natural.width);
      piece.item.drawX += dx;
      // and the spaces it hung are on the side of it its room is left on
      if (piece.item.hung) placeHung(piece.item, isRtl[k]);
    } else {
      piece.item.x += dx;
    }
    x += room;
  }
}

/**
 * The levels of a line's pieces from which way each reads, where the
 * paragraph's are not known: a fragment the direction its letters read in,
 * or the paragraph's where they read both ways, and a neutral — an atomic, a
 * fragment of spaces and digits — its neighbours' where they agree and the
 * paragraph's where they do not (N1, N2). R is level 1 in either paragraph;
 * L is 0 in a left-to-right one and 2 in a right-to-left one.
 */
function readingLevels(
  order: Placed[],
  content: number[],
  rtl: boolean,
): number[] {
  const strong = content.map((i): boolean | null => {
    const p = order[i];
    if (p.kind !== 'text' || p.reads === null) return null;
    return p.reads === 'mixed' ? rtl : p.reads === 'rtl';
  });
  const strongAt = (from: number, step: number): boolean => {
    for (let k = from + step; k >= 0 && k < content.length; k += step) {
      if (strong[k] !== null) return strong[k]!;
    }
    return rtl;
  };
  return strong.map((r, k) => {
    const reads =
      r ?? (strongAt(k, -1) === strongAt(k, 1) ? strongAt(k, -1) : rtl);
    return reads ? 1 : rtl ? 2 : 0;
  });
}

/**
 * A paragraph's UAX #9 levels, for its lines made a piece at a time. The
 * engine resolves bidi over what it is handed, which on such a line is a
 * piece: an embedding or an override opened on one side of an inline box's
 * edge or an atomic and closed on the other was resolved on each side
 * apart, and a neutral at a piece's edge took the paragraph's direction
 * wherever it sat (#149). So they are resolved here, once, over the
 * paragraph's text as its layouts see it — the controls `unicode-bidi`
 * stands for among it, and an object replacement character for each
 * atomic, as CSS Writing Modes 3 has one taken (2.4.2) — by bidi-js, which
 * is what ntk's own layout resolves them with.
 */
interface ParagraphBidi {
  text: string;
  levels: Uint8Array;
  /** Whether it holds an explicit embedding, override or isolate, which
   *  a piece laid out alone may be outside of. */
  explicit: boolean;
  /** The paragraph's own level: 1 where it reads right to left. */
  base: number;
  /** Where each item's text starts in `text`, by the item's index. */
  starts: number[];
}

/** What a line's pieces are ordered by (`levelPieces`): the paragraph's
 *  levels, and the fonts, font and line height a piece is laid out again
 *  in where it is split. */
interface LineLevels {
  bidi: ParagraphBidi;
  fonts: FontsLike;
  base: Record<string, unknown>;
  lineHeight: number;
}

type TextPlaced = Extract<Placed, { kind: 'text' }>;

/** A paragraph's levels, or null where nothing in it can be reordered:
 *  it reads left to right, and holds no right-to-left letter and no
 *  control that opens a right-to-left embedding, override or isolate.
 *  Kept on its block, and resolved again only where its text is not what
 *  it was: a pass at another width has the same. */
function paragraphBidi(
  block: Box,
  items: Item[],
  rtl: boolean,
): ParagraphBidi | null {
  let reorders = rtl;
  for (let i = 0; !reorders && i < items.length; i += 1) {
    const item = items[i];
    if (item.kind === 'text' && TURNS_RTL.test(item.run.text)) reorders = true;
  }
  if (!reorders) return null;
  const starts: number[] = [];
  let text = '';
  for (const item of items) {
    starts.push(text.length);
    if (item.kind === 'text') text += item.run.text;
    else if (item.kind === 'atomic') text += '\ufffc';
  }
  const base = rtl ? 1 : 0;
  const kept = PARAGRAPH_BIDI.get(block);
  if (kept && kept.text === text && kept.base === base) {
    return { ...kept, starts };
  }
  const levels = embeddingLevelsOf(text, rtl ? 'rtl' : 'ltr');
  const explicit = EXPLICIT.test(text);
  const bidi = { text, levels, explicit, base, starts };
  PARAGRAPH_BIDI.set(block, bidi);
  return bidi;
}

const PARAGRAPH_BIDI = new WeakMap<Box, ParagraphBidi>();

/** What a start of the rest of a paragraph is cut by (`startOf`), by the
 *  paragraph's levels, which each pass has and no short paragraph asks for
 *  the rest of. */
const SETTLED = new WeakMap<Uint8Array, SettledText>();

function settledOf(bidi: ParagraphBidi): SettledText {
  let text = SETTLED.get(bidi.levels);
  if (!text) {
    text = settledText(bidi.text);
    SETTLED.set(bidi.levels, text);
  }
  return text;
}

/** The explicit embeddings, overrides and isolates. */
const EXPLICIT = /[\u202a-\u202e\u2066-\u2069]/;

/** The explicit embeddings, overrides and isolates a text ends on. */
const ENDING_CONTROLS = /[\u202a-\u202e\u2066-\u2069]+$/;

/** Whether a character is one X9 removes, or an isolate: a bidi control,
 *  or a boundary neutral such as a zero-width space or a soft hyphen. */
function isControl(c: number): boolean {
  return (
    (c >= 0x202a && c <= 0x202e) ||
    (c >= 0x2066 && c <= 0x2069) ||
    (c >= 0x200b && c <= 0x200d) ||
    (c >= 0x2060 && c <= 0x2064) ||
    c === 0xad ||
    c === 0xfeff ||
    c === 0x180e
  );
}

/** Whether a character opens or closes an isolate, which has a level of its
 *  own though it is a control (`isolateBetween`). */
function isIsolate(c: number): boolean {
  return c >= 0x2066 && c <= 0x2069;
}

/** The paired brackets UAX #9 resolves together (N0), which may pair
 *  across a piece's end. */
const BRACKETS =
  /[()[\]{}\u0f3a-\u0f3d\u169b\u169c\u2045\u2046\u207d\u207e\u208d\u208e\u2308-\u230b\u2329\u232a\u2768-\u2775\u27c5\u27c6\u27e6-\u27ef\u2983-\u2998\u29d8-\u29db\u29fc\u29fd\u2e22-\u2e29\u3008-\u3011\u3014-\u301b\ufe59-\ufe5e\uff08\uff09\uff3b\uff3d\uff5b\uff5d\uff5f\uff60\uff62\uff63]/;

/** The strong types, which nothing around them resolves again. */
const STRONG = new Set(['L', 'R', 'AL']);

/** What UAX #9 L1 puts back at the paragraph's level where a line ends on
 *  it: white space, the isolates, and what X9 removed. */
const TRAILING = new Set([
  'WS',
  'S',
  'B',
  'LRI',
  'RLI',
  'FSI',
  'PDI',
  'BN',
  'LRE',
  'RLE',
  'LRO',
  'RLO',
  'PDF',
]);

/** A segment's text, and its levels as the engine resolves them, laid out
 *  alone in the paragraph's direction. */
const ALONE = new WeakMap<TextRun[], { text: string; levels: Uint8Array }>();

function aloneLevels(
  runs: TextRun[],
  rtl: boolean,
): { text: string; levels: Uint8Array } {
  let alone = ALONE.get(runs);
  if (!alone) {
    const text = runs.map((run) => run.text).join('');
    const levels = embeddingLevelsOf(text, rtl ? 'rtl' : 'ltr');
    alone = { text, levels };
    ALONE.set(runs, alone);
  }
  return alone;
}

/** How many lines a start of the rest fills before the first is taken: the
 *  first, and three the cut's end may be in or next to. */
const START_LINES = 4;

/** The fewest letters a start is of, and the fewest times over the rest is
 *  of it: a paragraph of some lines is laid out as it was. */
const START_MIN = 256;
const START_OF = 2;

/** A place a line may break wherever it is (UAX #14, LB4 and LB18): after a
 *  forced break, and after spaces with a letter either side. */
const CERTAIN_BREAK = /[\p{L}\p{N}] +\p{L}|\n/u;

/**
 * The start of a segment, where its first line is the whole segment's: null
 * where the segment is short, or none is found. An engine prepares all of
 * what it is handed for the one line asked of it — its levels, its breaks
 * and its letters — where the text may read right to left, so a paragraph
 * made a line at a time cost its length again at every line.
 *
 * What a cut can change of the text before it is the levels a bracket or a
 * neutral takes from what follows (`settledLevels`), and within a word or
 * two of it the break opportunities, the joining and the kerning: so the
 * start is of four lines or more, the first three of them settled. A word no
 * line holds is cut by halving all of it (ntk's `_forceBreak`), so one cut
 * here has to end in the start, or a break to come before it: somewhere in
 * the start is a place to break (`CERTAIN_BREAK`), which is either on the
 * line, and it is no such word's, or after it, where the word has ended. What
 * order its line's pieces are in is the paragraph's levels' to say, as it is
 * for a line of the whole (`levelPieces`).
 */
function startOf(
  bidi: ParagraphBidi,
  segment: Segment,
  para: number,
  end: number,
  layout: (runs: TextRun[]) => TextLayoutLike,
  /** The room for the line, in ems. */
  ems: number,
): TextRun[] | null {
  const rest = end - para;
  if (rest < START_MIN * START_OF) return null;
  // a quarter of an em a letter, as ntk guesses one, and four times as many
  // at each try that falls short
  let length = Math.max(
    START_MIN,
    Number.isFinite(ems) ? Math.ceil(ems * 4 * START_LINES) : 0,
  );
  if (length * START_OF > rest) return null;
  const text = settledOf(bidi);
  for (; length * START_OF <= rest; length *= 4) {
    let at = para + length;
    // a surrogate pair is not cut
    const code = bidi.text.charCodeAt(at - 1);
    if (code >= 0xd800 && code < 0xdc00) at += 1;
    if (!CERTAIN_BREAK.test(bidi.text.slice(para, at))) continue;
    const settled = settledLevels(text, para, at, end);
    if (!settled) continue;
    const runs = runsUpTo(segment.runs, at - para);
    const { lines } = layout(runs);
    if (lines.length >= START_LINES && lines[2].end <= settled) return runs;
  }
  return null;
}

/** The runs a line's layout from a start was made of (`lineOfStart`). */
const LAYOUT_START = new WeakMap<TextLayoutLike, TextRun[]>();

/** Whether `lineOfStart` takes starts, which a test turns off to hold the
 *  lines made from them to the whole's. */
let lineStarts = true;
export function lineStartsOn(on: boolean): void {
  lineStarts = on;
}

/**
 * The first line of a segment of a paragraph nothing in which reads right
 * to left, laid out from a start of it, where the line is the whole
 * segment's: null where the segment is short, or no start holds. A line
 * breaks at the last place it may that leaves what is before it in the
 * room, which it knows from the text up to the end of the word after it;
 * a cut changes the breaks, the joining and the kerning of the word it
 * falls in alone. So a start holds where a place a line is certain to
 * break (`CERTAIN_BREAK`) is past its line's end. ntk shortens such text
 * itself before it lays it out, and CoreText and DirectWrite do not: a
 * line of a paragraph its inline boxes' leading has laid out a line at a
 * time shaped the whole rest of it, and Speedometer's TipTap book, whose
 * `<strong>`s are of a face of other line metrics, was 2.6 million letters
 * a load for some 230,000. One layout of the start, and of the whole only
 * where it does not hold, since a second layout to check the first was
 * what the letters it saved cost.
 */
function lineOfStart(
  runs: TextRun[],
  layout: (runs: TextRun[]) => TextLayoutLike,
  /** The room for the line, in ems. */
  ems: number,
): TextLayoutLike | null {
  if (!lineStarts || !Number.isFinite(ems)) return null;
  let rest = 0;
  for (const run of runs) rest += run.text.length;
  // four letters an em is two lines of Latin text, and four times as many
  // where that falls short, while the start is half the rest at most: text
  // with no such place a line breaks at after its first line — code, a run
  // of ideographs — is laid out whole after two tries
  for (
    let length = Math.max(64, Math.ceil(ems * 4)), tries = 0;
    length * 2 <= rest && tries < 2;
    length *= 4, tries += 1
  ) {
    let start = runsUpTo(runs, length);
    let text = '';
    for (const run of start) text += run.text;
    // a surrogate pair is not cut
    const code = text.charCodeAt(text.length - 1);
    if (code >= 0xd800 && code < 0xdc00) {
      start = runsUpTo(runs, length + 1);
      text = '';
      for (const run of start) text += run.text;
    }
    const laid = layout(start);
    const line = laid.lines[0];
    if (!line) return null;
    if (!CERTAIN_BREAK.test(text.slice(line.end))) continue;
    LAYOUT_START.set(laid, start);
    return laid;
  }
  return null;
}

/** Some runs up to an offset in their text. */
function runsUpTo(runs: TextRun[], end: number): TextRun[] {
  const out: TextRun[] = [];
  let at = 0;
  for (const run of runs) {
    if (at >= end) break;
    const next = at + run.text.length;
    out.push(next <= end ? run : { ...run, text: run.text.slice(0, end - at) });
    at = next;
  }
  return out;
}

/** Whether the text from a segment on, laid out alone, is ordered as the
 *  paragraph orders it: every letter at the level it has there. */
function orderedAlone(
  bidi: ParagraphBidi,
  segment: Segment,
  para: number,
  rtl: boolean,
): boolean {
  const ordered = (text: string, levels: Uint8Array, end: number): boolean => {
    for (let at = 0; at < end; at += 1) {
      if (segment.spans.isGap(at)) continue;
      if (levels[at] === bidi.levels[para + at]) continue;
      const c = text.charCodeAt(at);
      if (!isControl(c) || isIsolate(c)) return false;
    }
    return true;
  };
  // Asked again at every line until it is, and where it is not it is the
  // letters it starts with that say so: an embedding it starts inside, or a
  // neutral whose letter is on the line before
  const end = bidi.text.length;
  if (end - para > START_MIN * START_OF) {
    const start = bidi.text.slice(para, para + START_MIN);
    const settled = settledLevels(settledOf(bidi), para, para + START_MIN, end);
    const levels = embeddingLevelsOf(start, rtl ? 'rtl' : 'ltr');
    if (!ordered(start, levels, settled)) return false;
  }
  const { text, levels } = aloneLevels(segment.runs, rtl);
  return ordered(text, levels, levels.length);
}

/**
 * Give each piece on a line its level, and answer whether the line is to be
 * put in visual order at all. A piece's letters have the paragraph's levels,
 * with the white space the line ends on back at the paragraph's (L1). A
 * fragment was laid out alone and ordered inside itself by the engine: it
 * is kept whole where the engine's levels for it are the paragraph's and it
 * begins and ends at its lowest one, so that nothing of another piece comes
 * between its letters (L2), and it is the line's at that level. It is split
 * otherwise, a layout to each run of its letters at one level, held in that
 * level's direction by an override; the controls in it, which take no
 * room, are left out. An atomic is at its replacement character's level.
 */
function levelPieces(open: OpenLine, line: LineLevels): boolean {
  const { bidi } = line;
  let start = Infinity;
  let end = -Infinity;
  for (const p of open.order) {
    if (p.kind === 'text' && p.from) {
      const natural = p.item.layout.lines[p.item.layoutLine];
      if (!natural) continue;
      start = Math.min(start, p.from.para + natural.start);
      end = Math.max(end, p.from.para + natural.end);
    } else if (p.kind === 'atomic' && p.para !== undefined) {
      start = Math.min(start, p.para);
      end = Math.max(end, p.para + 1);
    }
  }
  // an element's edges alone are ordered as the paragraph reads
  if (!(end > start)) return bidi.base > 0;
  const levels = bidi.levels.slice(start, end);
  const js = bidiJs();
  for (let i = end - 1; i >= start; i -= 1) {
    if (!TRAILING.has(js.getBidiCharTypeName(bidi.text[i]))) break;
    levels[i - start] = bidi.base;
  }
  const levelAt = (at: number): number => levels[at - start];
  let off = false;
  const order: Placed[] = [];
  const texts: LineText[] = [];
  /** Where the last letter before ends in the paragraph, or -1. */
  let past = -1;
  const apart = (from: number, to: number): number | undefined => {
    const between =
      bidi.explicit && past >= 0
        ? isolateBetween(bidi.text, past, from, levelAt)
        : undefined;
    past = to;
    return between;
  };
  for (const p of open.order) {
    if (p.kind === 'edge') {
      order.push(p);
      continue;
    }
    if (p.kind === 'atomic') {
      p.level = p.para === undefined ? bidi.base : levelAt(p.para);
      if (p.para !== undefined) p.apart = apart(p.para, p.para + 1);
      off ||= p.level > 0;
      order.push(p);
      continue;
    }
    for (const piece of levelled(p, levelAt, line)) {
      if (piece.letters) piece.apart = apart(...piece.letters);
      off ||= piece.level! > 0;
      order.push(piece);
      texts.push(piece.item);
    }
  }
  open.order = order;
  open.texts = texts;
  return off;
}

/** The lowest level of the marks that open and close an isolate in a stretch
 *  of a paragraph, or undefined where it has none. X9 leaves them in the
 *  text, at the level of what is around the isolate, where it removes an
 *  embedding's. */
function isolateBetween(
  text: string,
  from: number,
  to: number,
  levelAt: (at: number) => number,
): number | undefined {
  let lowest: number | undefined;
  for (let at = from; at < to; at += 1) {
    if (!isIsolate(text.charCodeAt(at))) continue;
    const level = levelAt(at);
    if (lowest === undefined || level < lowest) lowest = level;
  }
  return lowest;
}

/** A fragment of a line as the pieces it is ordered in (`levelPieces`). */
function levelled(
  p: TextPlaced,
  levelAt: (at: number) => number,
  line: LineLevels,
): TextPlaced[] {
  const text = p.item;
  const natural = text.layout.lines[text.layoutLine];
  const base = line.bidi.base;
  if (!p.from || !natural) return [{ ...p, level: base }];
  const { para, runs, spans } = p.from;
  const paragraph = line.bidi.text;
  // A bidi control takes no room and has no level of its own, whether
  // `unicode-bidi` stands for it or the document holds it: X9 removes it,
  // and bidi-js gives it the level of what is before it, which may be
  // another piece's. It is no end of a piece, nor of a run of one level,
  // but where it opens or closes an isolate below that (`isolateBetween`).
  const quiet = (at: number): boolean =>
    spans.isGap(at) || isControl(paragraph.charCodeAt(para + at));
  let lowest = Infinity;
  let first = -1;
  let last = -1;
  for (let at = natural.start; at < natural.end; at += 1) {
    if (quiet(at)) continue;
    if (first < 0) first = at;
    last = at;
    lowest = Math.min(lowest, levelAt(para + at));
  }
  if (first < 0) return [{ ...p, level: base }];
  // an isolate's marks between its letters are at a level of their own
  if (line.bidi.explicit) {
    const marks = isolateBetween(paragraph, para + first, para + last, levelAt);
    if (marks !== undefined) lowest = Math.min(lowest, marks);
  }
  if (
    levelAt(para + first) === lowest &&
    levelAt(para + last) === lowest &&
    (plainlyLevelled(line.bidi, p.from, first, last, levelAt) ||
      laidAsLevelled(p.from, natural, first, last, levelAt, base))
  ) {
    const letters: [number, number] = [para + first, para + last + 1];
    return [{ ...p, level: lowest, letters }];
  }
  const starts = runStarts(runs);
  const out: TextPlaced[] = [];
  let at = p.at;
  let lastRuns: TextRun[] = [];
  /** The room the last piece takes past its layout's width: the white
   *  space at its end, which the engine hangs. */
  let lastHang = 0;
  /** Where each piece is in the fragment's segment. */
  const ranges: [number, number][] = [];
  const piece = (from: number, to: number, level: number): void => {
    // its letters, each run's with where it is in the document and whose
    // text it is
    const letters: { run: TextRun; doc: number; box: Box | null }[] = [];
    let points = 0;
    for (let k = runIndexAt(starts, from); k < runs.length; k += 1) {
      const runStart = starts[k];
      if (runStart >= to) break;
      const a = Math.max(from, runStart);
      const b = Math.min(to, runStart + runs[k].text.length);
      if (b <= a || spans.isGap(a)) continue;
      const slice = runs[k].text.slice(a - runStart, b - runStart);
      letters.push({
        run: slice === runs[k].text ? runs[k] : { ...runs[k], text: slice },
        doc: spans.documentAt(a),
        box: spans.boxAt(a),
      });
      points += codeUnitOffsets(slice).length - 1;
    }
    if (!letters.length) return;
    const head = letters[0];
    const tail = letters[letters.length - 1];
    const docStart = head.doc;
    const docEnd = tail.doc + tail.run.text.length;
    const face = (run: DocumentRun, control: string): DocumentRun => ({
      text: control,
      family: run.family,
      size: run.size,
      weight: run.weight,
      style: run.style,
      stretch: run.stretch,
    });
    const rtl = (level & 1) === 1;
    const laidRuns: TextRun[] = [face(head.run, rtl ? '\u202e' : '\u202d')];
    const laidSpans = new SpanMap();
    laidSpans.add(docStart, 1, head.box, true);
    for (const { run, doc, box } of letters) {
      laidSpans.add(doc, run.text.length, box);
      laidRuns.push(run);
    }
    laidRuns.push(face(tail.run, '\u202c'));
    laidSpans.add(docEnd, 1, tail.box, true);
    const layout = line.fonts.layout(laidRuns, line.base, {
      lineHeight: line.lineHeight,
      align: 'left',
      direction: rtl ? 'rtl' : 'ltr',
      fit: PARAGRAPH_FIT,
    });
    LAYOUT_RUNS.set(layout, laidRuns);
    lastRuns = laidRuns;
    const laid = layout.lines[0];
    const item: LineText = {
      layout,
      layoutLine: 0,
      drawX: text.drawX + (at - p.at),
      drawY: 0,
      textStart: docStart,
      textEnd: docEnd,
      layoutStart: laid ? laid.start : 0,
      spans: laidSpans,
    };
    laidSpans.giveGaps(item, 0, laidSpans.laidOut);
    out.push({
      kind: 'text',
      at,
      item,
      reads: null,
      level,
      letters: [para + from, para + to],
    });
    ranges.push([from, to]);
    // the room it takes, its white space at its end with it, which the
    // engine hangs past the layout's width: from caret to caret
    const extent = Math.abs(
      layout.caretPosition(1 + points).x - layout.caretPosition(1).x,
    );
    lastHang = Math.max(0, extent - (laid?.width ?? 0));
    at += Math.max(laid?.width ?? 0, extent);
  };
  let from = first;
  let level = levelAt(para + first);
  let prev = first;
  for (let o = first + 1; o <= last; o += 1) {
    if (quiet(o)) continue;
    const l = levelAt(para + o);
    const marks = line.bidi.explicit
      ? isolateBetween(paragraph, para + prev + 1, para + o, levelAt)
      : undefined;
    if (l !== level || (marks !== undefined && marks < l)) {
      piece(from, prev + 1, level);
      from = o;
      level = l;
    }
    prev = o;
  }
  piece(from, last + 1, level);
  if (!out.length) return [{ ...p, level: base }];
  // a word across two of the pieces runs on from one to the next, with no
  // edge between, as the fragment ran on from the text before it (`JOINS`)
  const joins = JOINS.get(text);
  if (joins !== undefined) JOINS.set(out[0].item, joins);
  for (let k = 1; k < out.length; k += 1) {
    const before = paragraph[para + ranges[k - 1][1] - 1];
    const after = paragraph[para + ranges[k][0]];
    if (!SPACE.test(before) && !SPACE.test(after)) JOINS.set(out[k].item, 0);
  }
  // the spaces `pre-wrap` keeps that the fragment ended on are its last
  // piece's, which the engine hangs as it hung them (`hangPreserved`)
  const tail = out[out.length - 1];
  // and the collapsible ones it ended on where the line goes on after
  // them, which the engine stripped from the piece as from the fragment,
  // and which take the room the piece takes past its width all the same
  // (`LineText.trail`): the last letter's run before the control that
  // closes the piece is theirs
  if (text.trail && text.trailRun && lastHang > 0) {
    tail.item.trail = lastHang;
    tail.item.trailRun = lastRuns[lastRuns.length - 2];
    tail.item.trailAt = runStarts(lastRuns)[lastRuns.length - 1] - 1;
  }
  if (text.hung) {
    const rtl = (tail.level! & 1) === 1;
    hangPreserved(tail.item, lastRuns, runStarts(lastRuns), line.fonts, rtl);
  }
  return out;
}

/**
 * Whether the engine, laying a fragment out alone, must have given its
 * letters the paragraph's levels, without resolving them to see: in a
 * paragraph of no explicit embedding, a stretch that begins and ends with a
 * strong letter and pairs no bracket is resolved inside itself, whatever is
 * around it (W1 to W7, N1 and N2 look no further than the strong letters
 * either side). The white space it ends on is the paragraph's level to the
 * engine, whose line ends there (L1), and has to be to the line.
 */
function plainlyLevelled(
  bidi: ParagraphBidi,
  from: NonNullable<TextPlaced['from']>,
  first: number,
  last: number,
  levelAt: (at: number) => number,
): boolean {
  if (bidi.explicit) return false;
  const text = bidi.text;
  const js = bidiJs();
  let end = last;
  while (
    end > first &&
    TRAILING.has(js.getBidiCharTypeName(text[from.para + end]))
  ) {
    if (levelAt(from.para + end) !== bidi.base) return false;
    end -= 1;
  }
  return (
    STRONG.has(js.getBidiCharTypeName(text[from.para + first])) &&
    STRONG.has(js.getBidiCharTypeName(text[from.para + end])) &&
    !BRACKETS.test(text.slice(from.para + first, from.para + end + 1))
  );
}

/** Whether the engine, laying a fragment out alone, gave its letters, and the
 *  isolates' marks between them, the levels the paragraph gives them: with
 *  its line's end white space back at the paragraph's level (L1), as the
 *  engine's own line ends there. A mark is a neutral, whose level turns on
 *  the letters either side of the isolate, and the one after it may be in
 *  the piece after. */
function laidAsLevelled(
  from: NonNullable<TextPlaced['from']>,
  natural: TextLayoutLike['lines'][number],
  /** Where its first letter and its last are. */
  first: number,
  last: number,
  levelAt: (at: number) => number,
  base: number,
): boolean {
  const { text, levels } = aloneLevels(from.runs, base === 1);
  const js = bidiJs();
  const quiet = (at: number): boolean =>
    from.spans.isGap(at) || isControl(text.charCodeAt(at));
  let hung = natural.end;
  while (
    hung > natural.start &&
    TRAILING.has(js.getBidiCharTypeName(text[hung - 1]))
  ) {
    hung -= 1;
  }
  for (let at = natural.start; at < natural.end; at += 1) {
    if (quiet(at)) {
      const mark = isIsolate(text.charCodeAt(at));
      if (!mark || at < first || at > last) continue;
    }
    const alone = at >= hung ? base : levels[at];
    if (alone !== levelAt(from.para + at)) return false;
  }
  return true;
}

/** Whether a piece can be out of place in logical order: anything on a
 *  right-to-left line, a fragment that reads right to left, or the edge of
 *  an element whose direction is not the line's. A line of left-to-right
 *  text, the common one, is placed as it was built. */
function needsOrdering(piece: Placed, rtl: boolean): boolean {
  if (rtl) return true;
  if (piece.kind === 'text') return piece.reads === 'rtl';
  return piece.kind === 'edge' && piece.item.box.style.direction === 'rtl';
}

/** How deep a box is in the tree — an element inside another is deeper. */
export function depthOf(box: Box): number {
  let depth = 0;
  for (let at = box.parent; at; at = at.parent) depth += 1;
  return depth;
}

/**
 * Which way the text from `start` to `end` of a segment's runs reads, from
 * its letters. Asked of the text rather than of the engine's runs: a run of
 * the space before a word reads the paragraph's way wherever it starts a
 * fragment, which says nothing about the word, and an engine may not say
 * which way its runs went at all.
 */
function readingOf(runs: TextRun[], start: number, end: number): Reading {
  let right = false;
  let left = false;
  let at = 0;
  for (const run of runs) {
    const length = run.text.length;
    const from = Math.max(start, at);
    const to = Math.min(end, at + length);
    if (to > from) {
      const text =
        to - from === length ? run.text : run.text.slice(from - at, to - at);
      right ||= RIGHT_TO_LEFT.test(text);
      left ||= LEFT_TO_RIGHT.test(text);
    }
    at += length;
    if (at >= end) break;
  }
  return right ? (left ? 'mixed' : 'rtl') : left ? 'ltr' : null;
}

/** A letter of a script written right to left — Hebrew, Arabic, Syriac,
 *  Thaana, N'Ko and their neighbours, their presentation forms, and the
 *  supplementary planes' right-to-left blocks — and any other letter. */
const RIGHT_TO_LEFT =
  /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;
const LEFT_TO_RIGHT =
  /(?![\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}])\p{L}/u;

/** Where an atomic's top edge sits, relative to the line box top. */
function alignAtomic(placed: AtomicPlacement, line: LineBox): number {
  const box = placed.box;
  const h = box.height + box.marginTop + box.marginBottom;
  switch (lineEdgeOf(box.style)) {
    case 'top':
      return 0;
    case 'center':
      return (line.height - h) / 2;
    case 'bottom':
      return line.height - h;
    default:
      return line.baseline - atomicBaseline(box) - (placed.raise ?? 0);
  }
}

/** Where the baseline of a box set against a line's edge or its middle is,
 *  from the line's top (`baseline-shift: top`, `center` and `bottom`). */
function edgeBaseline(
  to: 'top' | 'center' | 'bottom' | null,
  room: { ascent: number; descent: number },
  height: number,
): number {
  if (to === 'top') return room.ascent;
  if (to === 'bottom') return height - room.descent;
  return (height - room.ascent - room.descent) / 2 + room.ascent;
}

/**
 * How far an atomic's `vertical-align` raises its baseline above its
 * parent's (CSS 2.1 10.8.1), as `Lifts` raises an inline box's: `sub` and
 * `super` by a fifth and a third of the parent's font size and a pixel,
 * `text-top` and `text-bottom` to the edges of the parent's font, `middle`
 * by its middle to half the parent's x-height above the baseline, a length
 * by itself and a percentage of its own line height. `top` and `bottom` are
 * the line box's edges, and raise nothing from a baseline.
 *
 * `middle` is the parent's baseline, not the middle of the line: an image
 * set `middle` beside text in a line an image before it made tall sat
 * where that image left room, and drew the text beside it a pixel off.
 * Read before the line moves the atomic, as `atomicBaseline` is.
 *
 * On a line of a `vertical` flow, whose baseline is the central one but
 * where its text is set sideways (CSS Inline 3, `dominant-baseline: auto`),
 * an atomic with no baseline of its own is set by its middle on the
 * parent's central baseline, which is made up halfway between the face's
 * ascent and its descent, as Blink makes it up: it sits by its edge on the
 * alphabetic baseline the frame lays its line out on, and an image 50 wide
 * in a line came to the strut's descent more than 50 across it.
 */
function atomicRaise(
  fonts: FontsLike,
  box: Box,
  parent: ComputedStyle,
  vertical: boolean,
): number {
  if (lineEdgeOf(box.style)) return 0;
  return (
    alignmentRaise(fonts, box, parent, vertical) +
    shiftRaise(fonts, box.style, parent)
  );
}

/** How far an atomic's `alignment-baseline` raises its baseline above its
 *  parent's alphabetic one. */
function alignmentRaise(
  fonts: FontsLike,
  box: Box,
  parent: ComputedStyle,
  vertical: boolean,
): number {
  const to = alignmentOf(box.style, parent);
  switch (to) {
    case 'baseline':
      if (!vertical || !centralBaseline(parent)) {
        return baselineRaise(fonts, box, parent, 'alphabetic');
      }
      // by its middle where it has no baseline, and by its own central
      // one where it has: its first or last line's, in its own font
      {
        const own = ownBaseline(box);
        if (own === null) return centred(fonts, box, parent);
        // an inline flex box or grid whose baseline its item made up, by
        // that item's middle (WPT's synthesize-vrl-baseline)
        const middle = middleBaseline(box);
        if (middle !== null && middle !== own) {
          return centralLift(fonts, parent) - own + middle;
        }
        // the line it is on may be in another font than the box, as a
        // field's text in an inline grid is (WPT's css-align/baseline-
        // rules/grid-item-input-type-text)
        const from = contentBaseline(box);
        const lift =
          from === null || box.kind === 'replaced'
            ? 0
            : from - withDominant(fonts, () => contentBaseline(box))!;
        return (
          centralLift(fonts, parent) - (lift || centralLift(fonts, box.style))
        );
      }
    case 'alphabetic':
    case 'ideographic':
    case 'central':
    case 'mathematical':
    case 'middle':
    case 'hanging':
      return baselineRaise(fonts, box, parent, to);
  }
  const h = box.height + box.marginTop + box.marginBottom;
  const b = atomicBaseline(box);
  switch (to) {
    case 'text-top':
      return faceExtent(fonts, parent).ascent - b;
    case 'text-bottom':
      return h - b - faceExtent(fonts, parent).descent;
    case '-webkit-baseline-middle':
      return h / 2 - b;
    case 'box-middle': {
      // half the parent's x-height above its dominant baseline, which in a
      // vertical line set upright or mixed is the central one (CSS Writing
      // Modes 4, 7.5: WPT's css-writing-modes/vertical-alignment-vrl-022)
      const over =
        vertical && centralBaseline(parent) ? centralLift(fonts, parent) : 0;
      return over + xHeightOf(fonts, parent) / 2 + h / 2 - b;
    }
  }
}

/** Which of its baselines a box is lined up by: its own to say, or the
 *  `dominant-baseline` around it where it says `baseline` (CSS Inline 3,
 *  4.1); `baseline` for one that names neither, whose line does. */
function alignmentOf(
  style: ComputedStyle,
  parent: ComputedStyle,
): AlignmentBaseline {
  if (style.alignmentBaseline !== 'baseline') return style.alignmentBaseline;
  const dominant = passiveValue(parent.passiveInherited, 'dominant-baseline');
  return dominant === 'auto' ? 'baseline' : (dominant as AlignmentBaseline);
}

/**
 * How far one of an atomic's baselines on the same one of its parent's
 * raises its own above the parent's alphabetic baseline (CSS Inline 3,
 * 4.2.1): by its own font's where it has a baseline, and by an edge or the
 * middle of its margin box where it has none (Appendix A.3), its line-under
 * one for the alphabetic and the ideographic baselines, its line-over one
 * for the hanging and half way between for the other two.
 */
function baselineRaise(
  fonts: FontsLike,
  box: Box,
  parent: ComputedStyle,
  name: Exclude<BaselineName, 'ideographicOver'>,
): number {
  if (name === 'alphabetic' && baselineIn(fonts, parent, 'alphabetic') === 0) {
    const own = baselineIn(fonts, box.style, 'alphabetic');
    return own === 0 || ownBaseline(box) === null ? 0 : -own;
  }
  const at = baselinesOf(fonts, parent)[name];
  const own = ownBaseline(box);
  if (own !== null) return at - baselinesOf(fonts, box.style)[name];
  switch (name) {
    case 'alphabetic':
    case 'ideographic':
      return at;
    case 'hanging':
      return at - madeUpBaseline(box);
    default: {
      const h = box.height + box.marginTop + box.marginBottom;
      return at + h / 2 - madeUpBaseline(box);
    }
  }
}

/** How far a `baseline-shift` raises a box, by its parent's size for the
 *  two keywords and a percentage of its own line height (CSS Inline 3,
 *  4.2.2). */
function shiftRaise(
  fonts: FontsLike,
  style: ComputedStyle,
  parent: ComputedStyle,
): number {
  const shift = style.baselineShift;
  if (typeof shift === 'number') return shift;
  switch (shift) {
    case 'sub':
      return -(parent.fontSize / 5 + parent.fontSize / 16);
    case 'super':
      return parent.fontSize / 3 + parent.fontSize / 16;
    case 'top':
    case 'center':
    case 'bottom':
      return 0;
  }
  return resolve(shift, lineHeightOf(fonts, style));
}

/** The baselines a font has of its own (CSS Inline 3, 4.1). */
export type BaselineName =
  | 'alphabetic'
  | 'ideographic'
  | 'ideographicOver'
  | 'middle'
  | 'central'
  | 'mathematical'
  | 'hanging';

/**
 * Where a style's font has each baseline, in pixels above the origin its
 * glyphs are set on: as its BASE table says, and where it says nothing the
 * alphabetic one there, and the others made up from its ascent and descent
 * as a drawing's text has them (`baselineShift` in svg-geometry.ts).
 */
export function baselinesOf(
  fonts: FontsLike,
  style: ComputedStyle,
): Readonly<Record<BaselineName, number>> {
  const { baselines } = faceExtentsOf(fonts);
  let known = baselines.get(style);
  if (known) return known;
  const face = faceExtent(fonts, style);
  const size = style.textSize;
  const file = fileBaselinesOf(fonts, style);
  const under = file.ideographic;
  const over = file.ideographicOver;
  known = {
    alphabetic: (file.alphabetic ?? 0) * size,
    ideographic: under === undefined ? -face.descent : under * size,
    ideographicOver: over === undefined ? face.ascent : over * size,
    // half way to the top of a lower-case x
    middle: ((file.alphabetic ?? 0) * size + xHeightOf(fonts, style)) / 2,
    central:
      under === undefined || over === undefined
        ? liftOf(face)
        : ((under + over) / 2) * size,
    mathematical:
      file.mathematical === undefined
        ? face.ascent / 2
        : file.mathematical * size,
    hanging:
      file.hanging === undefined ? face.ascent * 0.8 : file.hanging * size,
  };
  baselines.set(style, known);
  return known;
}

/** The baselines the file of a style's font has, in ems. */
function fileBaselinesOf(
  fonts: FontsLike,
  style: ComputedStyle,
): FileBaselines {
  try {
    return fileBaselines(
      fonts.match(style.fontFamily, {
        size: style.textSize,
        weight: style.fontWeight,
        style: style.fontStyle,
      }) as BaseFace,
    );
  } catch {
    // no font to ask
    return {};
  }
}

/** One of a style's font's baselines, above its glyphs' origin. The
 *  alphabetic one, which each inline box in another font than its parent's
 *  is asked for, is its file's alone: what the others are made up from is a
 *  question to the engine for each style. */
function baselineIn(
  fonts: FontsLike,
  style: ComputedStyle,
  name: BaselineName,
): number {
  if (name !== 'alphabetic') return baselinesOf(fonts, style)[name];
  const known = faceExtentsOf(fonts).baselines.get(style);
  if (known) return known.alphabetic;
  return (fileBaselinesOf(fonts, style).alphabetic ?? 0) * style.textSize;
}

/** Whether a vertical line in `style` has the central baseline for its
 *  dominant one: not where its text is set sideways, by its orientation or
 *  its writing mode, which keeps the alphabetic one. */
export function centralBaseline(style: ComputedStyle): boolean {
  const mode = style.writingMode;
  return (
    style.textOrientation !== 'sideways' &&
    mode !== 'sideways-rl' &&
    mode !== 'sideways-lr'
  );
}

/** Whether the lines being laid out have the central baseline for their
 *  dominant one, which their leading is shared about (`ascentOnLine`). */
let centralLines = false;

/** What `lay` comes to with `centralLines` as `style` has it. What an
 *  atomic on a line holds is laid out in the middle of that line, in a
 *  writing mode of its own. */
export function withCentralLines<T>(style: ComputedStyle, lay: () => T): T {
  const was = centralLines;
  centralLines = hasCentralLines(style);
  try {
    return lay();
  } finally {
    centralLines = was;
  }
}

/** Whether a line in `style` has the central baseline for its dominant one:
 *  a vertical one whose text is not set sideways. */
export function hasCentralLines(style: ComputedStyle): boolean {
  return style.writingMode !== 'horizontal-tb' && centralBaseline(style);
}

/** How far a vertical box's dominant baseline is above the alphabetic one
 *  its frame lays its lines out on: the central one's lift where its text
 *  is not set sideways (`centralBaseline`), and none for a horizontal box,
 *  whose dominant baseline is the alphabetic one. What a baseline across a
 *  flex or grid container's columns is lined up by (CSS Box Alignment 3,
 *  9.1, by the item's `dominant-baseline`). */
export function dominantLift(fonts: FontsLike, style: ComputedStyle): number {
  return style.writingMode !== 'horizontal-tb' && centralBaseline(style)
    ? centralLift(fonts, style)
    : 0;
}

/** Whether an inline box's font has its dominant baseline elsewhere than its
 *  parent's, which the line lines the two up by: the central one of a
 *  vertical line (`centralBaseline`), and otherwise the alphabetic one, on
 *  the glyphs' origin in nearly every font. */
function offDominant(fonts: FontsLike, box: Box, central: boolean): boolean {
  const parent = box.parent?.style;
  if (!parent) return false;
  const style = box.style;
  if (alignmentOf(style, parent) !== 'baseline') return true;
  if (
    style.textSize === parent.textSize &&
    style.fontFamily === parent.fontFamily &&
    style.fontWeight === parent.fontWeight &&
    style.fontStyle === parent.fontStyle
  ) {
    return false;
  }
  const name = central ? 'central' : 'alphabetic';
  return baselineIn(fonts, style, name) !== baselineIn(fonts, parent, name);
}

/** How far a font's central baseline is above its alphabetic one
 *  (`liftOf`). */
function centralLift(fonts: FontsLike, style: ComputedStyle): number {
  return baselinesOf(fonts, style).central;
}

/** A face's reach about its baseline as a line with a central one takes it
 *  (`ascentOnLine`). */
function wholePixels(face: InlineDecoration): InlineDecoration {
  return {
    ascent: Math.round(face.ascent),
    descent: Math.round(face.descent),
  };
}

/** How far an atomic set by its middle on its parent's central baseline is
 *  raised above the parent's alphabetic one (`atomicRaise`). */
function centred(fonts: FontsLike, box: Box, parent: ComputedStyle): number {
  const h = box.height + box.marginTop + box.marginBottom;
  return centralLift(fonts, parent) + h / 2 - atomicBaseline(box);
}

/**
 * Where an atomic's baseline is, from the top of its margin box (CSS 2.1
 * 10.8.1, 17.5.3): an inline-block's is its last line box's, an
 * inline-table's its first row's — its first line box's — and the bottom of
 * its margin box where it has none, is replaced, or clips what overflows
 * it. Set bottom-on-baseline, an inline-block's text sat its descent above
 * the text beside it, and a line holding one grew by as much.
 *
 * Read while the atomic is still where it was laid out, before the line
 * moves it: its lines are then at the same offset from its top as they will
 * be after.
 */
function atomicBaseline(box: Box): number {
  return ownBaseline(box) ?? madeUpBaseline(box);
}

/** The baseline an atomic with none of its own sits on: the bottom of its
 *  margin box, or of a `<button>`'s content box (`atomicBaseline`).
 *
 *  A `<button>` with no line in it sits on the bottom of its content box,
 *  not of its margin box: where its label would have sat. No specification
 *  says so and every browser does — Blink gives the element the content box
 *  as the edge its baseline is synthesized from
 *  (`HTMLButtonElement::AdjustStyle`). An icon button drawn of blocks, the
 *  three bars of a menu toggle, stood its padding under the baseline, and
 *  the line it was on was as much taller: GitHub's header, by four pixels.
 *  And so one whose layout containment keeps its label's baseline in. */
function madeUpBaseline(box: Box): number {
  const margin = box.height + box.marginTop + box.marginBottom;
  return isButton(box)
    ? margin - box.marginBottom - box.borderBottom - box.padBottom
    : margin;
}

/** Where an atomic's own baseline is, from the top of its margin box, or
 *  null where it has none and one is made up (`atomicBaseline`). */
function ownBaseline(box: Box): number | null {
  // a formula sits on its own alphabetic baseline (MathML Core, 2.1.1)
  if (mathml.any) {
    const math = MATH_BASELINES.get(box);
    if (math !== undefined) return box.marginTop + math;
  }
  // a ruby column sits on its base's, whatever is over it (`placeRuby`)
  const ruby = RUBY_COLUMNS.get(box);
  if (ruby) {
    const empty = EMPTY_BASE_BASELINES.get(ruby.base);
    const found = firstBaselineIn(ruby.base) ?? ruby.base.y + (empty ?? 0);
    return box.marginTop + (found - box.y);
  }
  // a control on its text's baseline, or on its border box's bottom,
  // where layout containment does not keep its baseline in
  const control =
    box.style.contain & CONTAIN_LAYOUT ? undefined : CONTROL_BASELINES.get(box);
  if (control === 'border') return box.marginTop + box.height;
  if (control) return box.marginTop + controlTextBaseline(box, control);
  const button = isButton(box);
  // `baseline-source` names the first or the last (CSS Inline 3, 4.1), and
  // the legacy rule for a box that clips is `auto`'s alone
  const source = passiveValue(box.style.passive, 'baseline-source');
  if (
    box.kind === 'replaced' ||
    // a box that clips sits on its bottom margin edge, for legacy reasons
    // that stop at block containers (CSS Box Alignment 3, 9.2) — and an
    // inline table, as browsers keep it: an inline flex box that clips
    // sits on its first item's, as it does unclipped. A MediaWiki button
    // is an `overflow: hidden` inline flex box of one icon, and stood its
    // whole height on the baseline, the line under it the strut's descent
    // taller. Nor a `<button>`, which sits on its label clipped or not
    (source === 'auto' &&
      scrollsAlong(box.style, 'y') &&
      box.kind !== 'flex' &&
      !button) ||
    // layout containment keeps its baseline in (CSS Containment 2, 3.3)
    box.style.contain & CONTAIN_LAYOUT
  ) {
    return null;
  }
  madeUpBy = null;
  const baseline = contentBaseline(box);
  if (baseline === null) return null;
  return box.marginTop + (putBack(box, baseline) - box.y);
}

/** The baseline an atomic takes from what is in it, in document coordinates,
 *  each line's its dominant one where `withDominant` asks (`ownBaseline`). */
function contentBaseline(box: Box): number | null {
  // a ruby column's last line is an annotation's, in another size than the
  // base it sits on: its central baseline was taken off the base's, which
  // left the base off the middle of a vertical line
  const ruby = RUBY_COLUMNS.get(box);
  if (ruby) return firstBaselineIn(ruby.base);
  switch (passiveValue(box.style.passive, 'baseline-source')) {
    case 'first':
      return firstBaselineIn(box);
    case 'last':
      return alignmentLast(box);
  }
  if (box.kind === 'table') return tableBaseline(box);
  // an inline flex box sits on its first (CSS Flexbox 8.5), where an inline
  // block sits on its last line's
  return box.kind === 'flex' ? firstBaselineIn(box) : lastBaselineIn(box);
}

/**
 * Where an atomic's baseline will be once a `vertical-lr` flow is put back
 * across (`reflectFrame`), which moves the lines and blocks in it and
 * leaves the line it stands on where it was: laid out as `vertical-rl` is,
 * a block's last line and a table's first row are at its other side then,
 * and the line beside it was lined up with its other line. The line the
 * baseline is on is followed down to through what holds it, each block,
 * flex box and grid put back across its content box and each table's cells
 * across the table's. And one an item made up from its border box is where
 * the item will be, at the edge it is at now: on the right of a grid whose
 * item it is that runs from the left, the boxes beside it on the line were
 * lined up with the grid's other side (WPT's grid-container-baseline-001).
 * The baseline as read where it is on neither.
 */
function putBack(box: Box, baseline: number): number {
  if (!framed.any) return baseline;
  const path =
    baselinePath(box, baseline, 0) ?? madeUpPath(box, baseline, madeUpBy);
  if (!path) return baseline;
  // how far what is being put back has been moved so far
  let moved = 0;
  for (let i = 0; i < path.length - 1; i += 1) {
    const holder = path[i] as Box;
    const next = path[i + 1];
    let top: number;
    let bottom: number;
    if (holder.kind === 'table') {
      // its cells across its content box, past the caption (`reflectTable`)
      top = holder.y + holder.captionBottom + holder.borderTop + holder.padTop;
      bottom =
        holder.y +
        holder.height -
        holder.captionBottom -
        holder.borderBottom -
        holder.padBottom;
    } else {
      top = holder.contentY;
      bottom = top + holder.contentHeight;
    }
    const y = 'kind' in next ? (next as Box).y : (next as LineBox).y;
    const h = 'kind' in next ? (next as Box).height : (next as LineBox).height;
    const at = top + bottom + moved - y - h;
    if (!('kind' in next)) return at + (next as LineBox).baseline;
    moved = at - y;
  }
  return baseline + moved;
}

/** The boxes from an atomic down to the item whose border box its baseline
 *  is made up from (`madeUpBy`), each one put back across what holds it;
 *  null where that is no item in it, or something on the way is not put
 *  back as a block is. */
function madeUpPath(
  box: Box,
  baseline: number,
  item: Box | null,
): Box[] | null {
  if (
    item === null ||
    (baseline !== item.y + item.height && baseline !== item.y + item.height / 2)
  ) {
    return null;
  }
  const path = [item];
  for (let at = item.parent; at; at = at.parent) {
    if (
      at.style.writingMode !== 'vertical-lr' ||
      (at.kind !== 'block' && at.kind !== 'flex')
    ) {
      return null;
    }
    path.unshift(at);
    if (at === box) return path;
  }
  return null;
}

/** The boxes from an atomic down to the line its baseline is on, each one
 *  put back across what holds it, and the line; null where it is on none,
 *  or something on the way is not put back as a block is. */
function baselinePath(
  box: Box,
  baseline: number,
  depth: number,
): (Box | LineBox)[] | null {
  const mode = box.style.writingMode;
  // `sideways-lr` is a frame turned the other way, and nothing is put back
  if (depth > 32 || mode !== 'vertical-lr') return null;
  if (box.kind === 'table') {
    for (const group of box.children) {
      for (const row of group.children) {
        for (const cell of row.children) {
          if (cell.kind !== 'table-cell') continue;
          const rest = baselinePath(cell, baseline, depth + 1);
          if (rest) return [box, ...rest];
        }
      }
    }
    return null;
  }
  // a flex box's items and a grid's are put back across its content box
  // as a block's children are
  if (box.kind !== 'block' && box.kind !== 'table-cell' && box.kind !== 'flex')
    return null;
  if (box.lines?.length) {
    for (const line of box.lines) {
      if (line.y + line.baseline === baseline) return [box, line];
    }
    return null;
  }
  for (const child of box.children) {
    if (child.outOfFlow || child.isFloat) continue;
    const rest = baselinePath(child, baseline, depth + 1);
    if (rest) return [box, ...rest];
  }
  return null;
}

/** Whether a box is a `<button>` element's, or an input button's the page
 *  styled: one drawn as the document's, which a replaced control is not. */
export function isButton(box: Box): boolean {
  return (
    box.el !== null &&
    box.kind !== 'replaced' &&
    (tagOf(box.el) === 'button' || isInputButton(box.el))
  );
}

/**
 * A flex container's baseline, its first (CSS Flexbox 8.5): that of the
 * first item on its first line that is aligned by its baseline, or where
 * none is, of its first item, in `order`. An item gives its own, or where
 * it has none, its border box's bottom edge. Not its last child's: an
 * `inline-flex` of a small item and a big one sat on the big one's
 * baseline. Null for a box with no item.
 *
 * A grid's is that of its first item in row-major order, by where it was
 * placed and not where it was written (CSS Grid 1, 10.6).
 */
function flexBaseline(box: Box, last = false): number | null {
  if (box.style.grid) {
    const tracks = GRID_TRACKS.get(box);
    // grid lanes': the highest of those of the items placed first in
    // their lanes, and the last the lowest of those placed last, one with a
    // line before one that makes its own up (CSS Grid 3, 6.5)
    const ends = last ? tracks?.lasts : tracks?.firsts;
    if (ends?.length) {
      const furthest = last ? Math.max : Math.min;
      let at: number | null = null;
      for (const item of ends) {
        const found = last
          ? alignmentLast(item)
          : childBaseline(item, firstBaselineIn);
        if (found !== null) at = at === null ? found : furthest(at, found);
      }
      if (at !== null) return at;
      let end = ends[0];
      for (const item of ends) {
        const foot = item.y + item.height;
        if (furthest(foot, end.y + end.height) === foot) end = item;
      }
      return itemBaselineOf(end, last);
    }
    const item = last ? tracks?.last : tracks?.first;
    if (!item) return null;
    // an item that shares its row's baseline gives it whichever of its
    // own it is aligned by
    const kind = baselineKind(box.style, item.style);
    return itemBaselineOf(item, kind ? kind === 'last' : last);
  }
  const items: Box[] = [];
  let reordered = false;
  // a fieldset's rendered legend is no item of it (`legendPlacedIn`): by a
  // legend after its content, one aligned by its last baseline stood by the
  // legend's line (WPT's css-inline baseline-source-last-002)
  const legend = legendPlacedIn(box);
  for (const child of box.children) {
    if (child.outOfFlow || child.isFloat || child === legend) continue;
    if (child.kind === 'text' || child.kind === 'break') continue;
    if (child.style.order !== 0) reordered = true;
    items.push(child);
  }
  if (!items.length) return null;
  if (reordered) items.sort((a, b) => a.style.order - b.style.order);
  const style = box.style;
  const row = style.flexDirection.startsWith('row');
  const rtl = style.direction === 'rtl';
  // a line ends where the next item does not go on along the main axis
  const back = row
    ? (style.flexDirection === 'row-reverse') !== rtl
    : style.flexDirection === 'column-reverse';
  const lines: Box[][] = [[]];
  let at = NaN;
  for (const item of items) {
    const along = row ? item.x : item.y;
    if (!Number.isNaN(at) && (back ? along >= at : along <= at)) {
      lines.push([]);
    }
    at = along;
    lines[lines.length - 1].push(item);
  }
  // the first line and the last are the ones at the top and the bottom of
  // a row, and at the start and the end of the box's lines across a column
  // — its left and its right, or right to left the other way — wherever
  // `wrap-reverse` stacks them, as Chromium takes them
  if (lines.length > 1) {
    const place = (line: Box[]): number =>
      row ? line[0].y : rtl ? -(line[0].x + line[0].width) : line[0].x;
    lines.sort((a, b) => place(a) - place(b));
  }
  const line = last ? lines[lines.length - 1] : lines[0];
  if (!row) {
    // a column's first baseline is its first line's topmost item's first,
    // and its last its last line's bottommost item's last, whichever way
    // it runs
    let pick = line[0];
    for (const item of line) {
      if (
        last ? item.y + item.height > pick.y + pick.height : item.y < pick.y
      ) {
        pick = item;
      }
    }
    return itemBaselineOf(pick, last);
  }
  // the items on it aligned by a baseline share it, those aligned by the
  // one asked for first (CSS Flexbox 8.5)
  let shared: Box | null = null;
  let other: Box | null = null;
  for (const item of line) {
    const kind = baselineKind(style, item.style);
    if (!kind) continue;
    if (kind === (last ? 'last' : 'first')) {
      shared = item;
      break;
    }
    other ??= item;
  }
  if (shared) return itemBaselineOf(shared, last);
  if (other) return itemBaselineOf(other, !last);
  // where none is, the startmost item's on the line for the first, and the
  // endmost's for the last: by where they stand along the line, its left
  // or its right by the box's direction, whichever way the row runs, as
  // Chromium takes them
  let pick = line[0];
  for (const item of line) {
    const start = rtl !== last ? -(item.x + item.width) : item.x;
    const was = rtl !== last ? -(pick.x + pick.width) : pick.x;
    if (start < was) pick = item;
  }
  return itemBaselineOf(pick, last);
}

/**
 * Which baseline a flex or grid item is aligned by across the lines of its
 * box, its first or its last, or none (CSS Box Alignment 3, 9.3): read from
 * what it was written as, since a `last baseline` falls back to the end,
 * which is the keyword its layout has. One with an `auto` margin across the
 * line takes no part, the margin taking it over its alignment.
 */
export function baselineKind(
  container: ComputedStyle,
  item: ComputedStyle,
): 'first' | 'last' | null {
  const auto = item.alignSelf === 'auto';
  const aligned = auto ? container.alignItems : item.alignSelf;
  if (aligned !== 'baseline' && aligned !== 'flex-end') return null;
  if (item.marginTop === 'auto' || item.marginBottom === 'auto') return null;
  if (aligned === 'baseline') return 'first';
  const text = auto ? container.alignItemsText : item.alignSelfText;
  return /(^|\s)last baseline$/.test(text) ? 'last' : null;
}

/** A flex item's baseline or a grid item's, in document coordinates: its
 *  first line's, or its last where that is asked for, or where it has
 *  none, one synthesized from its border edges, the bottom one (CSS
 *  Flexbox 8.5, CSS Grid 1, 10.6). A grid took none from such an item and
 *  had none of its own: a grid of icons stood its whole height on the
 *  baseline, where a browser stands it on the first icon's bottom edge. */
export function itemBaselineOf(item: Box, last = false): number {
  const found = last
    ? alignmentLast(item)
    : childBaseline(item, firstBaselineIn);
  if (found !== null) return found;
  madeUpBy = item;
  return item.y + (madeUpMiddles ? item.height / 2 : item.height);
}

/** The item `itemBaselineOf` made a baseline up for last, which `putBack`
 *  finds where that will be by. */
let madeUpBy: Box | null = null;

/** Whether an item with no baseline makes one up in its middle, as one in
 *  a vertical line's central baseline does, while `middleBaseline` asks. */
let madeUpMiddles = false;

/** An atomic's baseline with what its items make up made up in their
 *  middles: the central baseline a vertical line lines it up by, where
 *  the baseline it has is an item's made up (CSS Box Alignment 3, 9.1). */
function middleBaseline(box: Box): number | null {
  madeUpMiddles = true;
  try {
    return ownBaseline(box);
  } finally {
    madeUpMiddles = false;
  }
}

/** The text engine a line's baseline is read with as its dominant one,
 *  while `dominantBaselineOf` asks: a vertical line's central baseline, and
 *  not the alphabetic one its frame lays it out on. Null otherwise. */
let dominantFonts: FontsLike | null = null;

/** A line's baseline as what it is in a flex or grid item is lined up by:
 *  its dominant one where `dominantBaselineOf` asks (`dominantFonts`), its
 *  alphabetic one otherwise. The block's own style is the line's strut, so
 *  the lift is of the font the line is set in, not the item's: an item
 *  whose first line is in a smaller font than its own has its central
 *  baseline that much nearer its alphabetic one. */
function lineBaseline(block: Box, line: LineBox): number {
  const base = line.y + line.baseline;
  const at = dominantFonts
    ? base - dominantLift(dominantFonts, block.style)
    : base;
  if (!mirroredLines) return at;
  // where it is once the line is put back across, whole, in its block's
  // content box (`reflectFrame`), and that block in what holds it, up to
  // the box asked about: as far down each from its top as `down`
  let down = at - line.y;
  let { y, height } = line;
  for (let up: Box | null = block; up; up = up.parent) {
    const top = up.contentY;
    down +=
      (awaitsReflection(up) ? 2 * top + up.contentHeight - y - height : y) -
      up.y;
    y = up.y;
    height = up.height;
    if (up === mirroredIn) break;
  }
  // read as far from that box's top as it will be from its bottom
  return y + height - down;
}

/** Whether `lineBaseline` reads a line as it is put back across
 *  (`mirroredBaselineIn`). */
let mirroredLines = false;
/** The box whose baseline is read so. */
let mirroredIn: Box | null = null;

/**
 * `firstAlignedBaselineIn` for a box a `vertical-lr` frame puts back across
 * after its layout (`reflectFrame`), which moves each line whole to the
 * other side of the box it is in: where the baseline will be as far from
 * the box's bottom as the answer is from its top here. A line is not
 * mirrored, so a baseline that is not its middle — an image's alphabetic
 * one on a line of its own — is not where reading the box as mirrored
 * whole would put it.
 */
export function mirroredBaselineIn(
  box: Box,
  fonts: FontsLike | null,
): number | null {
  const was = mirroredLines;
  const wasIn = mirroredIn;
  mirroredLines = true;
  mirroredIn = box;
  try {
    return firstAlignedBaselineIn(box, fonts);
  } finally {
    mirroredLines = was;
    mirroredIn = wasIn;
  }
}

/** `lastAlignedBaselineIn` for a box a `vertical-lr` frame puts back across
 *  (`mirroredBaselineIn`): where its last line's baseline will be, as far
 *  from the box's bottom as the answer is from its top here. */
export function mirroredLastBaselineIn(
  box: Box,
  fonts: FontsLike | null,
): number | null {
  const was = mirroredLines;
  const wasIn = mirroredIn;
  mirroredLines = true;
  mirroredIn = box;
  try {
    return lastAlignedBaselineIn(box, fonts);
  } finally {
    mirroredLines = was;
    mirroredIn = wasIn;
  }
}

/** A flex item's baseline as a vertical flex box's line lines it up by (CSS
 *  Box Alignment 3, 9.1): `itemBaselineOf`, each line's baseline its
 *  dominant one, a vertical line's central baseline. Read off the frame,
 *  where lines sit on the alphabetic baseline, items in two sizes of font
 *  came out the difference of their central lifts apart. */
export function dominantBaselineOf(
  item: Box,
  fonts: FontsLike,
  last = false,
): number {
  return withDominant(fonts, () => itemBaselineOf(item, last));
}

/** `firstBaselineIn`, each line's baseline its dominant one where `fonts`
 *  is given (`dominantBaselineOf`): what a vertical table's row and a
 *  vertical grid's row line their cells and items up by, as a vertical flex
 *  box lines its items up. */
export function firstAlignedBaselineIn(
  box: Box,
  fonts: FontsLike | null,
): number | null {
  return fonts
    ? withDominant(fonts, () => firstBaselineIn(box))
    : firstBaselineIn(box);
}

/** An item's last baseline from its last line, or what is last in it,
 *  each line's baseline its dominant one where `fonts` is given, as
 *  `firstAlignedBaselineIn` reads its first: what a grid's column lines its
 *  items up by under `last baseline`. Null where it has none. */
export function lastAlignedBaselineIn(
  box: Box,
  fonts: FontsLike | null,
): number | null {
  return fonts
    ? withDominant(fonts, () => alignmentLast(box))
    : alignmentLast(box);
}

function withDominant<T>(fonts: FontsLike, read: () => T): T {
  const was = dominantFonts;
  dominantFonts = fonts;
  try {
    return read();
  } finally {
    dominantFonts = was;
  }
}

/**
 * A box's last baseline as a flex or grid item aligns by it (CSS Box
 * Alignment 3, 9.1), in document coordinates: a flex box's or a grid's
 * last, a table's last row's, and a block's last line's, or its last
 * in-flow child's with one. Not an inline block's (`lastBaselineIn`),
 * which Blink and Gecko take another way from what it holds. Null where it
 * has none.
 */
function alignmentLast(box: Box): number | null {
  if (box.outOfFlow || box.isFloat || box.kind === 'replaced') return null;
  if (box.kind === 'inline' || box.kind === 'text') return null;
  if ((framed.any && FRAMES.has(box)) || keptIn(box)) return null;
  if (box.kind === 'flex') return heldIn(box, flexBaseline(box, true));
  if (box.kind === 'table') return heldIn(box, tableBaseline(box, true));
  if (box.style.columns && COLUMN_BOXES.has(box)) {
    return heldIn(box, columnsBaseline(box, alignmentLast, false));
  }
  if (box.lines?.length) {
    const line = box.lines[box.lines.length - 1];
    return heldIn(box, lineBaseline(box, line));
  }
  // a fieldset's is its content's, past the legend its layout placed over
  // its block-start border, as its first is (`firstBaselineIn`): by a
  // legend after its content, a fieldset aligned by its last baseline stood
  // by the legend's line (WPT's css-flexbox flex-align-baseline-fieldset-001).
  // One no layout placed so, in a vertical flow, is in the flow after the
  // content (`legendToPlace`), and its line is the last
  const legend = legendPlacedIn(box);
  for (let i = box.children.length - 1; i >= 0; i -= 1) {
    const child = box.children[i];
    if (child === legend) continue;
    const found = alignmentLast(child);
    if (found !== null) return heldIn(box, found);
  }
  return null;
}

/** Where what a cell holds in its flow ends, its floats with it: its own
 *  height, and not the one its row gives it. Null for one with nothing in
 *  it. */
function contentFoot(cell: Box): number | null {
  let foot: number | null = null;
  for (const child of cell.children) {
    if (child.outOfFlow || child.kind === 'text') continue;
    const end = child.y + child.height + Math.max(0, child.marginBottom);
    foot = Math.max(foot ?? end, end);
  }
  return foot;
}

/**
 * A table's baseline: its first row's (CSS 2.1 17.5.3), which is the first
 * line of a cell aligned on it, or the bottom of what the cell holds where
 * that has no line (WPT's synthesized-baseline-table-cell-001, whose
 * reference has such cells). Where no such cell holds anything, it is the
 * bottom content edge of the lowest cell in it, one spanning rows only where
 * every cell does, as Chromium and Gecko have it: a cell's own
 * `vertical-align` is `middle`, so most tables stand on that. Not the
 * table's bottom: a table of empty rows stands on its first one, and the
 * rest hang below the line. A first row of no cells at all gives its top,
 * as in Chromium, however tall it is (WPT's css-tables baseline-table).
 */
function tableBaseline(table: Box, last = false): number | null {
  const { rows, cells } = tableGrid(table);
  // its last baseline is its last row's, taken the same way
  let row = 0;
  if (last) for (const cell of cells) row = Math.max(row, cell.row);
  let first: number | null = null;
  let spanning: number | null = null;
  for (const cell of cells) {
    if (cell.row < row) continue;
    if (cell.row > row) break;
    const b = cell.box;
    const found = onRowBaseline(b)
      ? (firstBaselineIn(b) ?? contentFoot(b))
      : null;
    if (found !== null) return found;
    const bottom = b.y + b.height - b.borderBottom - b.padBottom;
    if (cell.rowSpan > 1) spanning = Math.max(spanning ?? bottom, bottom);
    else first = Math.max(first ?? bottom, bottom);
  }
  first ??= spanning;
  return first ?? (rows.length && !last ? rows[0].y : null);
}

/**
 * The baseline a box's content gives it, in document coordinates: its last
 * line box's, or its last in-flow child's with one — and a child that clips
 * what overflows it gives its bottom margin edge and no deeper, whatever
 * text it holds (CSS Box Alignment's synthesized baseline). Null where
 * nothing in it has one.
 *
 * A flex box or a grid among them gives its first baseline, the one it has
 * on a line of its own, and a table gives none: what an inline-block takes
 * from a block-level child in Blink, where only a block container is asked
 * for its last (`UseLastBaselineForInlineBaseline`), and in Gecko, where a
 * child is asked for its default one and a table is passed over
 * (`nsBlockFrame::GetNaturalBaselineBOffset`). Asked for its last, a grid
 * of an icon, a label and a chevron in a button sat the button on the
 * chevron, and the line it was on came out shorter than a browser's.
 */
function lastBaselineIn(box: Box): number | null {
  // the root of a flow in another writing mode has none along the line it
  // is on, and sits on its bottom margin edge (CSS Writing Modes 4, 4.3.2)
  if ((framed.any && FRAMES.has(box)) || keptIn(box)) return null;
  if (mathml.any) {
    const math = MATH_BASELINES.get(box);
    if (math !== undefined) return box.y + math;
  }
  if (box.kind === 'flex') return heldIn(box, flexBaseline(box));
  if (box.style.columns && COLUMN_BOXES.has(box)) {
    return heldIn(box, columnsBaseline(box, lastOf, false));
  }
  if (box.lines?.length) {
    const line = box.lines[box.lines.length - 1];
    return heldIn(box, lineBaseline(box, line));
  }
  for (let i = box.children.length - 1; i >= 0; i -= 1) {
    const found = childBaseline(box.children[i], lastBaselineIn);
    if (found !== null) return heldIn(box, found);
  }
  return null;
}

/** Whether layout containment keeps a box's baselines in, so that what it is
 *  in is laid out as though it had none (CSS Containment 2, 3.3). */
function keptIn(box: Box): boolean {
  return (
    (box.style.contain & CONTAIN_LAYOUT) !== 0 &&
    containmentApplies(box, CONTAIN_LAYOUT)
  );
}

/** The same, from the first line box or child: a table's baseline is its
 *  first row's, and so is a table cell's. */
export function firstBaselineIn(box: Box): number | null {
  if ((framed.any && FRAMES.has(box)) || keptIn(box)) return null;
  if (mathml.any) {
    const math = MATH_BASELINES.get(box);
    if (math !== undefined) return box.y + math;
  }
  if (box.kind === 'flex') return heldIn(box, flexBaseline(box));
  // a table's is its first row's, past any caption above it
  if (box.kind === 'table') return heldIn(box, tableBaseline(box));
  if (box.style.columns && COLUMN_BOXES.has(box)) {
    return heldIn(box, columnsBaseline(box, firstOf, true));
  }
  if (box.lines?.length) {
    return heldIn(box, lineBaseline(box, box.lines[0]));
  }
  // a fieldset's is its content's, past its rendered legend, which is no
  // part of that (HTML's rendering section, the fieldset and legend
  // elements): by its legend's line, a fieldset aligned by its first
  // baseline stood a line above where every engine stands it
  const legend = renderedLegend(box);
  for (const child of box.children) {
    if (child === legend) continue;
    const found = childBaseline(child, firstBaselineIn);
    if (found !== null) return heldIn(box, found);
  }
  return null;
}

const firstOf = (child: Box): number | null =>
  childBaseline(child, firstBaselineIn);
const lastOf = (child: Box): number | null =>
  childBaseline(child, lastBaselineIn);

/**
 * A multicol container's baseline: its first is the topmost first baseline
 * of its columns, and its last the lowest of their last ones, whichever
 * column it is in (CSS Box Alignment 3, 9.1; WPT's css-multicol/
 * baseline-002). A column's own is its first or its last in the document's
 * order, as a block's is, and not its topmost or its lowest: a line past the
 * box it is in may reach under the one after it (WPT's css-grid/grid-lanes/
 * baseline/column-grid-lanes-container-baseline-003c).
 */
function columnsBaseline(
  box: Box,
  of: (child: Box) => number | null,
  first: boolean,
): number | null {
  const { left, step } = COLUMN_BOXES.get(box)![0].every;
  const found = new Map<unknown, number>();
  const take = (y: number | null, column: unknown): void => {
    if (y !== null && !(first && found.has(column))) found.set(column, y);
  };
  /** The column a place across the container is in. */
  const columnAt = (x: number): number =>
    step === 0 ? 0 : Math.floor((x - left) / Math.abs(step) + 1e-6);
  const walk = (at: Box): void => {
    if (at.lines?.length) {
      for (const line of at.lines) {
        take(lineBaseline(at, line), columnAt(line.x));
      }
      return;
    }
    for (const child of at.children) {
      const plain =
        child.kind === 'block' &&
        !child.outOfFlow &&
        !child.isFloat &&
        !child.style.columns &&
        !scrolls(child.style) &&
        !keptIn(child) &&
        !(framed.any && FRAMES.has(child)) &&
        !(mathml.any && MATH_BASELINES.has(child));
      if (plain) walk(child);
      // one a break cut gives a baseline of any of its columns
      else
        take(of(child), COLUMN_PIECES.has(child) ? child : columnAt(child.x));
    }
  };
  walk(box);
  if (!found.size) return null;
  return first ? Math.min(...found.values()) : Math.max(...found.values());
}

/**
 * A box's baseline as its content gives it, held to its border box where
 * the box is a scroll container (CSS Box Alignment 3, 9.1), at either edge
 * — and only there: a box whose text overflows it otherwise, or clips it
 * (`overflow: clip` is no scroll container), has the baseline its text
 * has, as Chrome has it. Held at every box, so a scroll container deep in
 * an item, or in an inline block, holds the baseline it gives to its box.
 * The flex layout held every item to its height, and an item shorter
 * than its text sat its text's descent below the items beside it.
 */
function heldIn(box: Box, found: number | null): number | null {
  if (found === null || !scrolls(box.style)) return found;
  return Math.min(Math.max(found, box.y), box.y + box.height);
}

/** Where the text a control shows has its baseline, down from its border
 *  edge: its line in its face centred in its content box, or a text area's
 *  first line (`CONTROL_BASELINES`). */
function controlTextBaseline(
  box: Box,
  control: InlineDecoration & { line?: number },
): number {
  if (control.line !== undefined) {
    return firstLineOf(box, { ...control, line: control.line });
  }
  const content = box.height - box.verticalExtra;
  const text = control.ascent + control.descent;
  return box.borderTop + box.padTop + (content - text) / 2 + control.ascent;
}

/** Where a text area's first line has its baseline, down from its border
 *  edge, held to its border box as a scroll container's is (`heldIn`): in a
 *  vertical line the central one, which is what is lined up there. A
 *  `vertical-lr` one's first line is at its frame's other end, which is the
 *  page's left. */
function firstLineOf(
  box: Box,
  { ascent, descent, line }: InlineDecoration & { line: number },
): number {
  const vertical =
    framed.any && box.style.writingMode !== 'horizontal-tb' && inFrame(box);
  const top =
    vertical && box.style.writingMode === 'vertical-lr'
      ? box.height - box.borderBottom - box.padBottom - line
      : box.borderTop + box.padTop;
  const lift =
    vertical && centralBaseline(box.style) ? (ascent - descent) / 2 : 0;
  const at = top + ascentOnLine(ascent, descent, line) - lift;
  return Math.min(Math.max(at, 0), box.height) + lift;
}

/**
 * A replaced box's baseline in document coordinates, as a flex or a grid
 * item gives it: a field's, a select's or an input button's is the text
 * it shows, as on a line (`ownBaseline`), and anything else replaced has
 * none, and has one made up from its border box. Taken for one with none,
 * an `<input>` in an inline grid stood the grid on its bottom edge, where
 * every engine stands it on the field's text. In a vertical line it is that
 * text's central baseline where its dominant one is asked for, by `fonts` or
 * around it (`withDominant`).
 */
export function replacedBaseline(
  box: Box,
  fonts: FontsLike | null = dominantFonts,
): number | null {
  if (box.style.contain & CONTAIN_LAYOUT) return null;
  const control = CONTROL_BASELINES.get(box);
  if (!control || control === 'border') return null;
  // `baseline-source` is an inline-level box's
  if (control.line !== undefined) return null;
  const at = box.y + controlTextBaseline(box, control);
  return fonts ? at - dominantLift(fonts, box.style) : at;
}

function childBaseline(
  child: Box,
  inside: (box: Box) => number | null,
): number | null {
  if (child.outOfFlow || child.isFloat) return null;
  if (child.kind === 'replaced') return replacedBaseline(child);
  // An inline box gives a baseline only through the lines it is on, which
  // are its block's, and holds no line of its own, clipped or not: no
  // overflow applies to it, and its rectangle is never laid out — it is
  // moved with what holds it, pass after pass (`translate`). Read for one
  // that clipped, an empty inline-block's baseline drifted at every layout
  // after its first, and stood it where the last one left that rectangle.
  if (child.kind === 'inline' || child.kind === 'text') return null;
  // the root of a flow in another writing mode gives none along the line,
  // clipped or not: the legacy rule for a block that clips is for one in
  // the box's own writing mode (CSS Writing Modes 4, 4.3.2; WPT's
  // baseline-with-orthogonal-flow-001)
  if (framed.any && FRAMES.has(child)) return null;
  // a table is passed over for a block's last baseline (`lastBaselineIn`)
  if (inside === lastBaselineIn && child.kind === 'table') return null;
  // the legacy rule is a block container's last baseline alone (CSS Box
  // Alignment 3, 9.2): its first is its first line's, clipped or not, held
  // to its border box (`heldIn`) — and a button that clips keeps its
  // label's, here as on a line of its own (`atomicBaseline`)
  if (
    inside === lastBaselineIn &&
    child.kind !== 'flex' &&
    scrollsAlong(child.style, 'y') &&
    !isButton(child)
  ) {
    return child.y + child.height + child.marginBottom;
  }
  return inside(child);
}

/** Where the baseline of a ruby base with nothing in its flow is, from
 *  its top: its strut's, which `placeRuby` makes it as tall as. */
export const EMPTY_BASE_BASELINES = new WeakMap<Box, number>();

/** An absolutely positioned box among a paragraph's content, before the
 *  item at `index`. */
interface StaticMark {
  index: number;
  box: Box;
}

/**
 * The static position of each absolutely positioned box among a
 * paragraph's content (CSS 2.1 10.3.7, 10.6.4): where it would have been
 * in flow, found from the content before it. A block-level one would have
 * broken the line that content is on, so it goes under that line at the
 * line's start; an inline-level one goes on it, where the pen stood after
 * that content, or under it where a forced break ends the text; either goes
 * at the top where nothing comes before it, an inline-level one past the
 * first line's `text-indent`. Taken as the block's content
 * top for every one of them, a box after a line of text was drawn over that
 * line, and a menu under its link came up on it. Not from a probe of
 * intrinsic width, whose room is no place for one.
 *
 * In a right-to-left paragraph an inline-level one is placed by its right
 * edge, which is where the box would have stood in the flow: a neutral of
 * the bidi algorithm, which takes the paragraph's direction at the end of
 * what its line holds (UBA N1, N2), so its edge is the line's content's
 * left end, past text of either direction; and where content follows it on
 * the line, before that content. Placed by the line's right end, it covered
 * the text before it.
 */
function staticPositions(
  statics: StaticMark[],
  items: Item[],
  lines: LineBox[],
  block: Box,
  options: InlineOptions,
): void {
  if (!Number.isFinite(options.width)) return;
  const rtl = block.style.direction === 'rtl';
  // where the first line starts, past its `text-indent`, which is where an
  // inline-level one with nothing before it would have stood
  const indents = blockIndents(block, options.width);
  for (const { index, box } of statics) {
    const inline = INLINE_BEFORE_ABSOLUTE.has(box.style);
    let top = lines.length ? lines[0].y : 0;
    let x = 0;
    let right = options.width;
    const indented = (indent: number): void => {
      x = inline && !rtl ? indent : 0;
      right = options.width - (inline && rtl ? indent : 0);
    };
    indented(indents.first);
    let tall = lines.length ? lines[0].height : 0;
    const after = lines.length ? penAfter(items, index, lines) : null;
    if (after) {
      const { line, pen, broken } = after;
      tall = line.height;
      if (inline && !broken) {
        top = line.y;
        x = pen;
        if (rtl) {
          const next = penBefore(items, index, lines, true);
          right = next && next.line === line ? next.pen : line.x;
        }
      } else {
        top = line.y + line.height;
        // a line after a forced break starts at its own indent
        indented(broken ? indents.forced : 0);
      }
    }
    box.staticPosition = {
      from: block,
      x: options.originX + x - block.x,
      right: options.originX + right - block.x,
      y: options.startY + top - block.y,
      line: tall,
    };
  }
}

/** The line an inline box's edge is on, and where. */
function edgeOn(
  lines: LineBox[],
  item: Extract<Item, { kind: 'edge' }>,
): { line: LineBox; placed: EdgePlacement } | null {
  for (const line of lines) {
    const placed = line.edges?.find(
      (e) => e.box === item.box && e.side === item.side,
    );
    if (placed) return { line, placed };
  }
  return null;
}

/** The line an inline-block or an image is on, and where. */
function atomicOn(
  lines: LineBox[],
  box: Box,
): { line: LineBox; placed: AtomicPlacement } | null {
  for (const line of lines) {
    const placed = line.atomics.find((a) => a.box === box);
    if (placed) return { line, placed };
  }
  return null;
}

/** The line the content before `items[index]` ended on, where the pen
 *  stood after it, and whether it ended in a forced break. Null where no
 *  text or atomic comes before. `rtl` for a paragraph whose pen goes
 *  leftwards past what is not text; a static position is found as though
 *  every one went right. */
function penAfter(
  items: Item[],
  index: number,
  lines: LineBox[],
  rtl = false,
): { line: LineBox; pen: number; broken: boolean } | null {
  for (let i = index - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.kind === 'edge') {
      // an inline box's margin, border or padding is content, which keeps
      // its line from being one of no height (CSS 2.1 9.4.2), even where
      // they add up to no width
      if (!hasEdgeOn(item.box, item.side)) continue;
      const on = edgeOn(lines, item);
      if (!on) continue;
      const { line, placed } = on;
      const pen = rtl ? placed.x : placed.x + placed.width;
      return { line, pen, broken: false };
    }
    if (item.kind === 'atomic') {
      const on = atomicOn(lines, item.box);
      if (!on) return null;
      const { line, placed } = on;
      const { box } = item;
      const pen = rtl
        ? placed.x - box.marginLeft
        : placed.x + box.width + box.marginRight;
      return { line, pen, broken: false };
    }
    if (item.kind !== 'text' || item.control) continue;
    const end = item.start + item.length;
    const line =
      lines.find((l) => l.textStart < end && end <= l.textEnd) ??
      lines[lines.length - 1];
    const broken = item.run.text.endsWith('\n');
    return { line, pen: broken ? 0 : caretX(line, end), broken };
  }
  return null;
}

/** `penAfter` the other way: the line the content from `items[index]` on
 *  starts on, and where the pen stands before it. Null where nothing comes
 *  after. */
function penBefore(
  items: Item[],
  index: number,
  lines: LineBox[],
  rtl: boolean,
): { line: LineBox; pen: number } | null {
  for (let i = index; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind === 'edge') {
      if (!hasEdgeOn(item.box, item.side)) continue;
      const on = edgeOn(lines, item);
      if (!on) continue;
      const { line, placed } = on;
      return { line, pen: rtl ? placed.x + placed.width : placed.x };
    }
    if (item.kind === 'atomic') {
      const on = atomicOn(lines, item.box);
      if (!on) return null;
      const { line, placed } = on;
      const { box } = item;
      const pen = rtl
        ? placed.x + box.width + box.marginRight
        : placed.x - box.marginLeft;
      return { line, pen };
    }
    if (item.kind !== 'text' || item.control) continue;
    const { start } = item;
    const line = lines.find((l) => l.textStart <= start && start < l.textEnd);
    return line ? { line, pen: caretX(line, start, false) } : null;
  }
  return null;
}

/**
 * Where an inline box with nothing in it stands on its block's lines, as
 * browsers find it: with the content before it, where the pen stood after
 * that, and at the end of a line it is the last of, in the paragraph's
 * direction, whatever a break there left over. After a forced break, or
 * with nothing before it, it starts the next content's line, where that
 * content starts; and after a forced break with no content to come it is
 * on a line of no height, under the lines (CSS 2.1 9.4.2), which `onLine`
 * says. The lines keep no such box, so it is found from the block's content
 * when it is asked for: most are never asked about. Found from the
 * document's text it was on a line of an earlier paragraph, where that text
 * ended at the offset the next one started at.
 */
export function emptyBoxPoint(
  block: Box,
  box: Box,
  fonts: FontsLike | null,
): { x: number; y: number; height: number; onLine: boolean } | null {
  const lines = block.lines;
  if (!lines?.length) return null;
  const collected: Item[] = [];
  const seek: StaticMark = { index: -1, box };
  collect(
    block,
    collected,
    block.contentWidth,
    fonts,
    block.style,
    false,
    undefined,
    1,
    seek,
  );
  const items = joinedAtEdges(
    autospaced(
      withoutIsolates(collected, [seek], block.style),
      [seek],
      block.style,
      fonts,
    ),
    [seek],
  );
  if (seek.index < 0) return null;
  const rtl = block.style.direction === 'rtl';
  const before = penAfter(items, seek.index, lines, rtl);
  const next = penBefore(items, seek.index, lines, rtl);
  // its own margin stands between the pen and it
  const margin = rtl ? -box.marginRight : box.marginLeft;
  if (before && !before.broken) {
    const { line, pen } = before;
    const end = rtl ? line.x : line.x + line.width;
    const x = (next?.line === line ? pen : end) + margin;
    return { x, y: line.y, height: line.height, onLine: true };
  }
  if (next) {
    const { line, pen } = next;
    return { x: pen + margin, y: line.y, height: line.height, onLine: true };
  }
  const last = lines[lines.length - 1];
  const left = block.contentX;
  return {
    x: emptyLinePoint(block.style, left, left + block.contentWidth),
    y: last.y + last.height,
    height: 0,
    onLine: false,
  };
}

/** Whether an outline is all there is of an inline box: it holds nothing,
 *  and has no margin, border or padding, so what says where on its line it
 *  is drawn is its edges (WPT's css-inline/empty-span-size-001). */
function outlineAlone(box: Box): boolean {
  return (
    box.style.outlineStyle !== 'none' &&
    !box.children.length &&
    !hasEdgeOn(box, 'start') &&
    !hasEdgeOn(box, 'end')
  );
}

/** Whether an inline box has margin, border or padding on a side. */
function hasEdgeOn(box: Box, side: 'start' | 'end'): boolean {
  const left = (side === 'start') !== (box.style.direction === 'rtl');
  return left
    ? box.marginLeft !== 0 || box.borderLeft !== 0 || box.padLeft !== 0
    : box.marginRight !== 0 || box.borderRight !== 0 || box.padRight !== 0;
}

/** Where the caret at document offset `at` stands on a line, in the
 *  paragraph's coordinates, as the lines put the text and before a relative
 *  offset moved it (`TEXT_SHIFTS`): the line's end where no text of it
 *  holds the offset. `ending` for the end of what stands before `at`, and
 *  not the start of what stands after it. */
export function caretX(line: LineBox, at: number, ending = true): number {
  for (const text of line.texts) {
    if (at < text.textStart) continue;
    if (ending ? at > text.textEnd : at >= text.textEnd) continue;
    const offsets = layoutOffsets(text.layout);
    const units = layoutOffsetOf(text, at, ending);
    const caret = text.layout.caretPosition(codePointAtOffset(offsets, units));
    return text.drawX + caret.x - (TEXT_SHIFTS.get(text)?.x ?? 0);
  }
  return line.x + line.width;
}

// --- gathering --------------------------------------------------------------

/** Flatten an inline subtree into a stream of runs, atomics, breaks and the
 *  edges of the inline boxes the text sits in. */
/** Gather an inline formatting context's content into `out`, and answer
 *  how many floats it gathered — none unless `floats` asks for them. */
function collect(
  box: Box,
  out: Item[],
  width: number,
  fonts: FontsLike | null,
  block: ComputedStyle,
  floats: boolean,
  /** Where each absolutely positioned box among the content is: before the
   *  item at `index`. No item of the stream, which reads none of them. */
  statics?: StaticMark[],
  /** How much the inline boxes the text is in fade it (`inlineFade`). */
  fade = 1,
  /** A box to note the place of among the content, as `statics` notes an
   *  absolutely positioned one's (`emptyBoxPoint`). */
  seek?: StaticMark,
): number {
  let floated = 0;
  for (const child of box.children) {
    if (child.outOfFlow) {
      statics?.push({ index: out.length, box: child });
      continue;
    }
    if (child.isFloat) {
      if (floats) {
        out.push({ kind: 'float', box: child });
        floated += 1;
      }
      continue;
    }
    if (child === seek?.box) seek.index = out.length;
    switch (child.kind) {
      case 'text':
        if (child.text) {
          const run = fadeRun(
            runFor(heldText(child), child.style, child.el),
            fade,
          );
          if (child.style.textJustify === 'none') {
            (run as UnjustifiedRun).unjustified = true;
          }
          if (run.overline && fonts) overlineOn(run, child, fonts);
          const upright =
            (child.style.writingMode === 'vertical-rl' ||
              child.style.writingMode === 'vertical-lr') &&
            child.style.textOrientation !== 'sideways';
          if (run.underline && fonts) {
            underlineFromFont(run, child, fonts, upright);
          }
          // and what a highlight's underline of this text is placed by
          // there, since paint has no font engine to ask
          const position =
            child.style.passiveInherited['text-underline-position'];
          if (fonts && (upright || position)) {
            if (underneath(position ?? 'auto', upright)) {
              const { descent } = faceExtent(fonts, child.style);
              UNDER_DESCENTS.set(child, descent);
            } else UNDER_DESCENTS.delete(child);
          }
          if ((run.underline || run.overline) && fonts && upright) {
            sideRules(run, child, fonts);
          }
          const first = out.length;
          if (child.style.wordSpacing) {
            wordSpaced(out, child, run, child.style.wordSpacing);
          } else {
            out.push({
              kind: 'text',
              run,
              box: child,
              length: child.text.length,
              start: child.textStart,
            });
          }
          if (run.letterSpacing && CURSIVE.test(run.text)) {
            keepCursive(out, first);
          }
        }
        break;
      case 'break':
        // A `<br>` is a newline *character* in the stream, not a control
        // item: ntk's breaker treats `\n` as a required break, gives the
        // blank line between two of them real font metrics, and both paths
        // — the one-layout fast path and the line-at-a-time one — then
        // handle it identically. (An earlier shape kept breaks as their own
        // item kind and the fast path, which only reads text items, dropped
        // them: `a<br>b` rendered as one line.) The box builder gave the
        // break its slot in the document index, so the span map lines up.
        out.push({
          kind: 'text',
          run: {
            text: '\n',
            family: child.style.fontFamily,
            size: child.style.textSize,
          },
          box: child,
          length: 1,
          start: child.textStart,
        });
        break;
      case 'inline': {
        const [start, end] = inlineEdges(child, width, fonts);
        // Both edges or neither, so that an element with any is bounded on
        // the line: its pieces are what lies between them, which is how a
        // right-to-left line finds them (`reorderLine`), and how a rounded
        // background knows the fragments that open and close it, to round
        // only those corners — so it gets them even at width zero.
        // And a box that `position: relative` moves or `vertical-align`
        // raises has them, so that its text is laid out apart from the text
        // around it, to be drawn where the box goes (`offsetInline`,
        // `Lifts`)
        // and a margin a border cancels is still an edge, which keeps its
        // line from being one of no height (CSS 2.1 9.4.2)
        const edged =
          start !== 0 ||
          end !== 0 ||
          hasEdgeOn(child, 'start') ||
          hasEdgeOn(child, 'end') ||
          (child.decoration !== null &&
            child.style.borderRadius.some((r) => r !== 0)) ||
          outlineAlone(child) ||
          laidApart(child) ||
          !onBaseline(child.style) ||
          (fonts !== null && ownsLeading(fonts, block, child.style)) ||
          // and one its line lines up by another place in its font
          (fonts !== null &&
            offDominant(
              fonts,
              child,
              framed.any &&
                block.writingMode !== 'horizontal-tb' &&
                centralBaseline(block),
            ));
        if (edged) {
          out.push({ kind: 'edge', box: child, side: 'start', width: start });
        }
        // what it holds is faded with it, and with the boxes around it
        // — or in its colours, where it is no group of its own
        const inner = groupFades(child) ? 1 : fade * child.style.opacity;
        // `unicode-bidi` as the controls it stands for, inside the box's
        // edges and around its text, where it has any
        const controls = overridesUpright(child)
          ? LTR_OVERRIDE
          : child.style.unicodeBidi !== 'normal' &&
              child.subtreeTextEnd > child.subtreeTextStart
            ? bidiControls(child.style, false)
            : null;
        const from = out.length;
        if (controls) {
          pushControls(out, controls[0], child, child.subtreeTextStart, inner);
        }
        floated += collect(
          child,
          out,
          width,
          fonts,
          block,
          floats,
          statics,
          inner,
          seek,
        );
        // shaping is broken across a margin, a border or a padding (CSS
        // Text 3, 7.3), and the engine shapes a word that runs across spans
        // shaped alike as one. At the side that has one alone: the other
        // joins what is beside it (WPT's boundary-shaping-003)
        // and across an isolate's, whose controls a plain paragraph drops
        // (`withoutIsolates`, WPT's boundary-shaping-008)
        const isolates =
          !!controls && child.style.unicodeBidi.startsWith('isolate');
        if (start !== 0 || end !== 0 || isolates) {
          shapeBoxApart(
            out,
            from,
            start !== 0 || isolates,
            end !== 0 || isolates,
            child.style,
          );
        }
        if (controls) {
          pushControls(out, controls[1], child, child.subtreeTextEnd, inner);
        }
        if (edged) {
          out.push({ kind: 'edge', box: child, side: 'end', width: end });
        }
        break;
      }
      default:
        // Everything else that reached an inline context is inline-level and
        // atomic: a replaced element, an `inline-block`, an `inline-table`.
        out.push({ kind: 'atomic', box: child });
        break;
    }
  }
  return floated;
}

/** The text of an inline box that has edges, `items` from `from` on, shaped
 *  apart from what is before the box, after it or both, and not from itself:
 *  two text nodes in it, or a text and a `<b>`'s, kern and join as one text
 *  does (WPT's block-in-inline-remove-002, where a script took out what was
 *  between them). Text that reads the other way from the box starts at its
 *  far edge, so a `padding-left` in a left-to-right box is past the end of an
 *  Arabic word in it and parts nothing from the word before (WPT's
 *  boundary-shaping-009). */
function shapeBoxApart(
  items: readonly Item[],
  from: number,
  start: boolean,
  end: boolean,
  style: ComputedStyle,
): void {
  let first: DocumentRun | null = null;
  let last: DocumentRun | null = null;
  for (let i = from; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind !== 'text' || item.control) continue;
    last = item.run;
    first ??= last;
  }
  if (!first || !last) return;
  const against = (text: string): boolean =>
    style.direction === 'rtl' ? !RTL_TEXT.test(text) : RTL_TEXT.test(text);
  const before = against(first.text) ? end : start;
  const after = against(last.text) ? start : end;
  // of a box in this one that is apart already, the side it lacks
  if (before) {
    const side = first.shapeApart;
    first.shapeApart = side && side !== 'before' ? true : 'before';
  }
  if (after) {
    const side = last.shapeApart;
    last.shapeApart = side && side !== 'after' ? true : 'after';
  }
}

/**
 * A paragraph's items without the controls its isolates stand for, where
 * nothing in it reads right to left: every letter is set in the order it is
 * in either way, and the controls keep the line out of the paths that lay
 * out a plain one — its white space at an isolate's end hung, and kept
 * spaces went (WPT's ws-break-spaces-applies-to-001, inline-box-002). Each
 * block-level element a page sets inline is an isolate (HTML 15.3.3).
 */
function withoutIsolates(
  items: Item[],
  marks: { index: number }[],
  style: ComputedStyle,
): Item[] {
  const isolates = (item: Item): boolean =>
    item.kind === 'text' && !!item.control && ISOLATES.test(item.run.text);
  if (!items.some(isolates) || mayTurn(style, items)) return items;
  const moved = new Array<number>(items.length + 1);
  const out: Item[] = [];
  items.forEach((item, i) => {
    moved[i] = out.length;
    if (!isolates(item)) out.push(item);
  });
  moved[items.length] = out.length;
  for (const mark of marks) {
    if (mark.index >= 0) mark.index = moved[mark.index];
  }
  return out;
}

/** A control that opens an isolate reading left to right, or by its first
 *  strong letter, or that closes one. */
const ISOLATES = /^[\u2066\u2068\u2069]$/;

/**
 * A joiner either side of an inline box's edge that parts no letters which
 * join (`shapeBoxApart`), where what is on either side of it may be laid out
 * apart, as a line that turns is, a piece at a time. And where the two sides
 * are set in two faces, or at two sizes, which no engine shapes together: a
 * bold letter in an Arabic word joins the ones beside it (CSS Text 3, 7.3).
 * No text of the document's, and none where the two are laid out as one.
 */
function joinedAtEdges(items: Item[], marks: { index: number }[]): Item[] {
  if (
    !items.some((item) => item.kind === 'text' && JOINING.test(item.run.text))
  )
    return items;
  // with a right-to-left mark on its outside, which keeps it at the level of
  // the letters: at the end of a line that reads left to right it is at that
  // line's own, and shaped apart from them (UAX #9, N2)
  const joiner = (
    item: Extract<Item, { kind: 'text' }>,
    text: string,
    start: number,
  ): Item => ({
    kind: 'text',
    // shaped with the text it is of, on whichever side that has an edge
    run: { ...item.run, text, shapeApart: undefined } as TextRun,
    box: item.box,
    length: text.length,
    start,
    control: true,
    room: true,
  });
  const out: Item[] = [];
  const moved = new Array<number>(items.length + 1);
  let last: { item: Extract<Item, { kind: 'text' }>; at: number } | null = null;
  let edged = false;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    moved[i] = out.length;
    if (item.kind === 'edge') edged = true;
    else if (item.kind !== 'text') last = null;
    else if (!item.control) {
      const a = last?.item.run as DocumentRun | undefined;
      const b = item.run as DocumentRun;
      if (
        last &&
        a &&
        (edged || !oneFace(a, b)) &&
        !(a.shapeApart && a.shapeApart !== 'before') &&
        !(b.shapeApart && b.shapeApart !== 'after') &&
        joinsAt(a.text + b.text, a.text.length)
      ) {
        // ending where the text before it does
        const end = last.item.start + last.item.length;
        out.splice(last.at, 0, joiner(last.item, '\u200d\u200f', end - 2));
        for (let k = 0; k <= i; k += 1) if (moved[k] >= last.at) moved[k] += 1;
        out.push(joiner(item, '\u200f\u200d', item.start));
      }
      edged = false;
      out.push(item);
      last = { item, at: out.length };
      continue;
    }
    out.push(item);
  }
  moved[items.length] = out.length;
  for (const mark of marks) {
    if (mark.index >= 0) mark.index = moved[mark.index];
  }
  return out;
}

/** An Arabic letter, or one of the scripts whose letters join as its do. */
const JOINING =
  /[\u0620-\u064a\u066e-\u06ff\u0710-\u072f\u074d-\u077f\u07ca-\u07ea\u1820-\u18a8]/;

/** Whether two runs are set in one face at one size, which an engine shapes
 *  as one text whatever else they differ in. */
function oneFace(a: DocumentRun, b: DocumentRun): boolean {
  return (
    a.family === b.family &&
    a.size === b.size &&
    a.weight === b.weight &&
    a.style === b.style &&
    a.stretch === b.stretch &&
    a.slant === b.slant
  );
}

/** What each ruby column was last made to hang over beside it, and the
 *  margins that left it with: a layout of its lines may come again with
 *  no layout of the column between, and must not take it twice. */
const OVERHUNG = new WeakMap<
  Box,
  { left: number; right: number; marginLeft: number; marginRight: number }
>();

/** Whether a character is a space an annotation may hang over: a space
 *  separator of any width, or a tab. */
const OVERHANG_SPACE = /^[\p{Zs}\t]$/u;
/** A middle dot, with a quarter of an em blank at either side of it. */
const MIDDLE_DOT = /^[\u30fb\u00b7]$/;

/**
 * `ruby-overhang` (CSS Ruby 1, 4.2): a ruby column whose annotation is
 * wider than its base hangs that much over what is beside it, at either
 * end, as far as its `ruby-align` leaves the annotation past the base
 * there: with `spaces`, over the spaces beside it and the blank side of the
 * fullwidth punctuation past them, and no further than they are wide; with `auto`, over text no larger than the base, and no further
 * than half the annotation's font size, as Blink hangs it, and not at all
 * from a base that holds nothing on a line. Taken off the
 * column's margins, so the line sets the column into the space.
 */
function rubyOverhang(items: readonly Item[], fonts: FontsLike): void {
  /** What a column hangs over the text after it, which the column after
   *  that text may hang over no more of: two annotations never meet over
   *  it (crbug.com/329776386, WPT's ruby-overhang-no-overlap). */
  const hung = new Map<Item, number>();
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind !== 'atomic') continue;
    const column = item.box;
    const ruby = RUBY_COLUMNS.get(column);
    if (!ruby) continue;
    const kept = OVERHUNG.get(column);
    // a layout of the column since resolved its margins afresh
    if (
      kept &&
      column.marginLeft === kept.marginLeft &&
      column.marginRight === kept.marginRight
    ) {
      column.marginLeft += kept.left;
      column.marginRight += kept.right;
    }
    OVERHUNG.delete(column);
    const overhang = passiveValue(
      column.style.passiveInherited,
      'ruby-overhang',
    );
    // nor where the base holds nothing on a line, as Blink has it
    const holds = ruby.base.lines?.some(
      (line) => line.texts.length > 0 || line.atomics.length > 0,
    );
    if (!holds) continue;
    const excess = column.contentWidth - baseWidth(ruby.base);
    if (!(excess > 0)) continue;
    const align = passiveValue(column.style.passiveInherited, 'ruby-align');
    const rtl = column.style.direction === 'rtl';
    // what the annotation reaches past the base at its start and its end
    const start = align === 'start' ? 0 : excess / 2;
    const end = excess - start;
    // `spaces` over a space beside it, as wide as the space; `auto` over
    // the text beside it, half the annotation's size at most, where that
    // text is no larger than the base, as Blink hangs it
    const annotation = ruby.annotations[0];
    const half = annotation ? annotation.style.fontSize / 2 : 0;
    const beside = (step: 1 | -1): number => {
      if (overhang === 'spaces') {
        const { room, past } = spaceBeside(items, i, step, fonts);
        return Math.max(0, room - ((past && hung.get(past)) || 0));
      }
      const most = textBeside(items, i, step, ruby.base.style.fontSize)
        ? half
        : 0;
      if (!(most > 0)) return 0;
      // and no further than that text is wide, less what the column
      // before it hangs over it
      const next = textItemBeside(items, i, step);
      if (!next) return 0;
      // between two letters, since a layout leaves white space it ends on
      // out of its width
      const face: Record<string, unknown> = { ...next.run };
      const across = (text: string) =>
        fonts.layout([{ ...next.run, text }], face, {}).width;
      const width = across(`x${next.run.text}x`) - across('xx');
      const taken = step < 0 ? (hung.get(next) ?? 0) : 0;
      return Math.min(most, Math.max(0, width - taken));
    };
    const before = beside(-1);
    const after = beside(1);
    const left = Math.min(rtl ? end : start, before);
    const right = Math.min(rtl ? start : end, after);
    if (right > 0) {
      const next = textItemBeside(items, i, 1);
      if (next) hung.set(next, right);
      hung.set(item, right);
    }
    if (!(left > 0 || right > 0)) continue;
    column.marginLeft -= left;
    column.marginRight -= right;
    OVERHUNG.set(column, {
      left,
      right,
      marginLeft: column.marginLeft,
      marginRight: column.marginRight,
    });
  }
}

/** The text next to a ruby column, the way `step` goes past the edges of
 *  inline boxes that take no room, that `ruby-overhang` hangs an
 *  annotation over; null where something else is there. */
function textItemBeside(
  items: readonly Item[],
  at: number,
  step: 1 | -1,
): Extract<Item, { kind: 'text' }> | null {
  for (let k = at + step; k >= 0 && k < items.length; k += step) {
    const next = items[k];
    if (next.kind === 'edge') {
      if (next.width > 0) return null;
      continue;
    }
    if (next.kind !== 'text') return null;
    if (next.control || !next.run.text) continue;
    return next;
  }
  return null;
}

/**
 * How wide the spaces next to a ruby column are, the way `step` goes past
 * the edges of inline boxes that take no room, with the blank side of the
 * fullwidth punctuation they end at: half an em of a bracket's or a stop's,
 * a quarter of a middle dot's, where it is set its whole width. And the item
 * past them, where they end at one that is no text: another column, which
 * may hang over them too.
 */
function spaceBeside(
  items: readonly Item[],
  at: number,
  step: 1 | -1,
  fonts: FontsLike,
): { room: number; past: Item | null } {
  let room = 0;
  for (let k = at + step; k >= 0 && k < items.length; k += step) {
    const next = items[k];
    if (next.kind === 'edge') {
      if (next.width > 0) return { room, past: null };
      continue;
    }
    if (next.kind !== 'text') return { room, past: next };
    if (next.control) continue;
    const { style } = next.box;
    // between two letters: a space at a line's end hangs, and takes no
    // width of the line's
    const face: Record<string, unknown> = { ...next.run };
    const across = (text: string): number =>
      fonts.layout([{ ...next.run, text }], face, {}).width;
    const width = (ch: string): number =>
      Math.max(0, across(`x${ch}x`) - across('xx'));
    const letters = Array.from(next.run.text);
    if (step < 0) letters.reverse();
    for (const ch of letters) {
      if (OVERHANG_SPACE.test(ch)) {
        room +=
          ch !== '\t'
            ? width(ch)
            : style.tabSizeIsLength
              ? style.tabSize
              : style.tabSize * width(' ');
        continue;
      }
      const kind = trimClass(
        ch.codePointAt(0)!,
        trimLanguage(next.box.el ? languageOf(next.box.el) : ''),
        false,
      );
      const blank = MIDDLE_DOT.test(ch)
        ? 1 / 4
        : kind === (step < 0 ? TrimClass.Close : TrimClass.Open)
          ? 1 / 2
          : 0;
      // one set half its width already has no blank side, by the face's own
      // alternate or by a face with no wider a one; a middle dot has some
      // however wide it is set, as Blink has it
      const { features } = next.run as DocumentRun;
      if (
        blank &&
        !features?.halt &&
        !features?.vhal &&
        (blank < 1 / 2 || width(ch) > style.textSize * 0.55)
      ) {
        room += style.textSize * blank;
      }
      return { room, past: null };
    }
  }
  return { room, past: null };
}

/** Whether the item next to a ruby column, the way `step` goes past the
 *  edges of inline boxes that take no room, is text no larger than `size`
 *  — a letter or a space — that `ruby-overhang: auto` lets an annotation
 *  hang over. */
function textBeside(
  items: readonly Item[],
  at: number,
  step: 1 | -1,
  size: number,
): boolean {
  for (let k = at + step; k >= 0 && k < items.length; k += step) {
    const next = items[k];
    if (next.kind === 'edge') {
      if (next.width > 0) return false;
      continue;
    }
    if (next.kind !== 'text') return false;
    if (next.control || !next.run.text) continue;
    return next.box.style.fontSize <= size;
  }
  return false;
}

/** How wide a ruby base's content is: its widest line's text. */
export function baseWidth(base: Box): number {
  let widest = 0;
  for (const line of base.lines ?? []) {
    let width = 0;
    for (const text of line.texts) width += text.layout.width;
    for (const atomic of line.atomics) {
      width +=
        atomic.box.width + atomic.box.marginLeft + atomic.box.marginRight;
    }
    for (const edge of line.edges ?? []) width += edge.width;
    widest = Math.max(widest, width);
  }
  return widest;
}

/**
 * What a paragraph does with a word too long for its line: cuts it where
 * its style or any text in it says a word may be cut — `overflow-wrap`, or
 * `word-break` or `line-break: anywhere`, which cut one whatever
 * `overflow-wrap` says (CSS Text 3, 5.2 and 5.3) — and lets it run past the
 * line's end where nothing does, as a browser does. The engine takes one answer for the paragraph, so a span
 * that breaks its words breaks the paragraph's.
 */
function overflowWrapOf(
  style: ComputedStyle,
  items: readonly Item[],
): 'normal' | 'break-word' {
  if (breaksWords(style)) return 'break-word';
  for (const item of items) {
    if (item.kind === 'text' && breaksWords(item.box.style)) {
      return 'break-word';
    }
  }
  return 'normal';
}

/** A `text-overflow` cut on a line that does not wrap puts its ellipsis at
 *  the box's edge, inside a word where one runs past it, as a browser
 *  does — which is the engine cutting the word there. */
function cutWrap(
  style: ComputedStyle,
  cut: Cut | null | undefined,
  wrapWords: 'normal' | 'break-word',
): 'normal' | 'break-word' {
  return cut && !wraps(style) ? 'break-word' : wrapWords;
}

function breaksWords(style: ComputedStyle): boolean {
  return (
    style.overflowWrap !== 'normal' ||
    style.wordBreak === 'break-all' ||
    style.wordBreak === 'break-word' ||
    style.lineBreakAnywhere
  );
}

/**
 * Keep the text of a `nowrap` element together where its block wraps (CSS
 * 2.1 16.6). Its runs share the element as their `nowrap`, which ntk makes
 * no break inside or between; and, for an engine that does not read it,
 * a space it may not break after is a no-break space, as wide and as many,
 * so every offset holds. Whether a line breaks between two characters is
 * the call of the nearest element holding both (CSS Text 3, 5.1), so the
 * space such an element ends on stays one to break at where the text after
 * it is not the same element's: text that wraps, or another `nowrap`
 * element's — two tags side by side, a collapsed space between them. One
 * that a space after it collapsed into is no element's to hold.
 *
 * A paragraph that does not wrap has no break to keep, and its text is
 * held as it is written, to be shaped whole.
 */
function holdNoWrap(items: Item[], block: Box, wrapping: boolean): void {
  let last = true;
  let nextGroup: Box | null = null;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.kind !== 'text') continue;
    // the space one that wraps collapsed into, which a line may break after
    // whatever is next, on its own
    if (wrapping && endsBreakable(item)) {
      const { box, start } = item;
      const at = item.length - 1;
      const text = item.run.text;
      const space = { ...item, start: start + at, length: 1 };
      space.run = { ...item.run, text: text.slice(at) };
      last = false;
      nextGroup = null;
      if (!at) {
        items[i] = space;
        continue;
      }
      const run = { ...item.run, text: text.slice(0, at) };
      items.splice(i, 1, { kind: 'text', run, box, length: at, start }, space);
      i += 1;
      continue;
    }
    const group = wraps(item.box.style) ? null : noWrapGroup(item.box, block);
    if (group) {
      const text = item.run.text;
      let held = text;
      // `pre`'s are no-break spaces already (`runFor`)
      if (
        wrapping &&
        item.box.style.whiteSpace === 'nowrap' &&
        text.includes(' ')
      ) {
        held = text.replace(/ /g, '\u00a0');
        if (text.endsWith(' ') && (last || nextGroup !== group)) {
          held = held.slice(0, -1) + ' ';
        }
      }
      item.run = { ...item.run, text: held, nowrap: group };
    }
    last = false;
    nextGroup = group;
  }
}

/** Whether a text ends in a space of `nowrap` text that a line may break
 *  after all the same (`BREAKS_AT_END`). */
function endsBreakable(item: Extract<Item, { kind: 'text' }>): boolean {
  return (
    BREAKS_AT_END.has(item.box) &&
    !item.control &&
    item.length > 0 &&
    item.start + item.length === item.box.textEnd &&
    // ideographic spaces hang together, in a run of their own already
    (item.run as IdeographicRun).ideographic === undefined
  );
}

/** The element a text that does not wrap is held together by: the outermost
 *  one inside the block that does not wrap either. */
function noWrapGroup(box: Box, block: Box): Box {
  let group = box;
  // up to the block, and the block too where it does not wrap
  // (`wrapsWithin`)
  for (let up = box === block ? null : box.parent; up; up = up.parent) {
    if (wraps(up.style)) break;
    group = up;
    if (up === block) break;
  }
  return group;
}

/** Whether a block that does not wrap holds text that does: a span of
 *  `white-space: normal` in a `<pre>`, or one whose space collapsed. */
function wrapsWithin(style: ComputedStyle, items: readonly Item[]): boolean {
  if (wraps(style)) return false;
  for (const item of items) {
    if (
      item.kind === 'text' &&
      !item.control &&
      (wraps(item.box.style) || endsBreakable(item))
    ) {
      return true;
    }
  }
  return false;
}

/** A block's style as one whose lines wrap, keeping its white space. */
function wrappingStyle(style: ComputedStyle): ComputedStyle {
  const out = copyStyle(style);
  out.whiteSpace = style.whiteSpace === 'pre' ? 'pre-wrap' : 'normal';
  return out;
}

const LTR_OVERRIDE: [string, string] = ['\u202D', '\u202C'];

/** Whether a box starts text set upright, every character of which is
 *  strongly left to right (`setsUpright`), and holds any that is not: the
 *  outermost inline box of it in a line, or the block. */
function overridesUpright(box: Box): boolean {
  if (!framed.any || !setsUpright(box.style)) return false;
  if (box.kind === 'inline' && box.parent && setsUpright(box.parent.style)) {
    return false;
  }
  const turns = (at: Box): boolean =>
    at.kind === 'text'
      ? RTL_TEXT.test(at.text)
      : (at === box || at.kind === 'inline') && at.children.some(turns);
  return turns(box);
}

/** The bidi controls `unicode-bidi` stands for, opening and closing (CSS
 *  Writing Modes 3, 2.4.2), in the direction of the box; null for `normal`.
 *  On a block only an override opens anything: the block's embedding is
 *  its paragraph's direction. */
export function bidiControls(
  style: ComputedStyle,
  block: boolean,
): [string, string] | null {
  const rtl = style.direction === 'rtl';
  const override = rtl ? '\u202E' : '\u202D';
  switch (style.unicodeBidi) {
    case 'embed':
      return [rtl ? '\u202B' : '\u202A', '\u202C'];
    case 'bidi-override':
      return [override, '\u202C'];
    case 'isolate':
      return [rtl ? '\u2067' : '\u2066', '\u2069'];
    case 'isolate-override':
      return block
        ? [override, '\u202C']
        : [(rtl ? '\u2067' : '\u2066') + override, '\u202C\u2069'];
    case 'plaintext':
      return ['\u2068', '\u2069'];
    default:
      return null;
  }
}

/** Bidi controls as items of their own, one a unit, at a document index
 *  none of them takes up. */
function pushControls(
  out: Item[],
  controls: string,
  box: Box,
  start: number,
  /** How much the inline boxes they are in fade them (`textFade`). */
  fade = 1,
): void {
  for (const control of controls) {
    out.push({
      kind: 'text',
      run: fadeRun(runFor(control, box.style), fade),
      box,
      length: 1,
      start,
      control: true,
    });
  }
}

/** The controls that open an embedding, an override or an isolate. */
const OPENS = /^[‪‫‭‮⁦-⁨]$/;

/** Whether a control opens an isolate, which a PDI closes. */
function opensIsolate(control: string): boolean {
  return control >= '\u2066' && control <= '\u2068';
}

/** `open`, the controls open so far, with one more of the paragraph's
 *  taken in. */
function trackControl(
  open: Extract<Item, { kind: 'text' }>[],
  item: Extract<Item, { kind: 'text' }>,
): void {
  const c = item.run.text;
  if (OPENS.test(c)) {
    open.push(item);
    return;
  }
  // a PDF closes the last embedding or override, a PDI the last isolate and
  // all opened after it; any other mark closes nothing
  const pdi = c === '\u2069';
  if (!pdi && c !== '\u202c') return;
  for (let k = open.length - 1; k >= 0; k -= 1) {
    const isolate = opensIsolate(open[k].run.text);
    if (pdi && isolate) {
      open.length = k;
      return;
    }
    if (!pdi) {
      // no further out than the isolate it is in
      if (!isolate) open.splice(k, 1);
      return;
    }
  }
}

/**
 * The bidi controls open at each forced break opened again after it. A
 * line feed is a paragraph separator to UAX #9, which ends every
 * embedding, override and isolate open at it (X8), where CSS has a box's
 * `unicode-bidi` hold for all of its content (CSS Writing Modes 3, 2.4.2):
 * a `pre-wrap` block of `bidi-override` read its first paragraph reversed
 * and the rest as they were written (WPT's `pre-wrap-align-*-003`). The
 * text is cut after the line feed, and each control open there put in
 * again, a copy of the item that opened it, at no document index.
 */
function reopenAfterBreaks(items: Item[]): void {
  const open: Extract<Item, { kind: 'text' }>[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind !== 'text') continue;
    if (item.control) {
      trackControl(open, item);
      continue;
    }
    if (!open.length) continue;
    const text = item.run.text;
    const at = text.indexOf('\n');
    if (at < 0) continue;
    const again = open.map((opener) => ({
      ...opener,
      start: item.start + at + 1,
    }));
    if (at + 1 < text.length) {
      const rest = {
        ...item,
        run: { ...item.run, text: text.slice(at + 1) },
        start: item.start + at + 1,
        length: item.length - (at + 1),
      };
      items[i] = {
        ...item,
        run: { ...item.run, text: text.slice(0, at + 1) },
        length: at + 1,
      };
      items.splice(i + 1, 0, ...again, rest);
    } else {
      items.splice(i + 1, 0, ...again);
    }
    i += again.length;
  }
}

/**
 * A paragraph's items with a soft hyphen at each place `hyphens: auto` may
 * break a word (CSS Text 3, 5.4), which the engine then breaks at, and ends
 * the line in a hyphen, as at one the author wrote. New items, where any
 * word has a place, and the same ones where none does. Inside a run, and
 * not a run of its own: a line's width is its runs' parts of it each rounded
 * up (`PARAGRAPH_FIT`), and a word cut at each place no longer fitted the
 * room it fits.
 *
 * Text that breaks where UAX #14 does not say goes its own way
 * (`breaksOwnWay`), with no hyphen in it, and nothing is hyphenated by an
 * engine that would draw none (`drawsHyphens`).
 */
function hyphenated(
  items: Item[],
  fonts: FontsLike,
  held?: readonly (readonly [number, number])[],
): Item[] {
  const auto = items.find(
    (item): item is Extract<Item, { kind: 'text' }> =>
      isText(item) &&
      !item.control &&
      item.box.style.passiveInherited['hyphens'] === 'auto' &&
      // which sets its words whole (CSS Text 4, 6.1)
      item.box.style.wordBreak !== 'auto-phrase',
  );
  if (!auto || breaksOwnWay(items) || !drawsHyphens(fonts, auto.run)) {
    return items;
  }
  let out: Item[] | null = null;
  for (let i = 0; i < items.length; i += 1) {
    // the text to the next thing that is none, which a word may run through
    const from = i;
    let text = '';
    const ends: number[] = [];
    for (; i < items.length; i += 1) {
      const item = items[i];
      if (!isText(item) || item.control) break;
      text += item.run.text;
      ends.push(text.length);
    }
    if (!text) continue;
    const said = new Map<number, ReturnType<typeof hyphenation>>();
    let k = 0;
    const itemAt = (offset: number): number => {
      while (k > 0 && offset < ends[k - 1]) k -= 1;
      while (offset >= ends[k]) k += 1;
      return k;
    };
    const places = hyphenPlaces(text, (offset) => {
      const n = itemAt(offset);
      let known = said.get(n);
      if (known === undefined) {
        const item = items[from + n] as Extract<Item, { kind: 'text' }>;
        known = hyphenation(item);
        said.set(n, known);
      }
      return known;
    });
    if (held) {
      for (let n = places.length - 1; n >= 0; n -= 1) {
        // one between two items is the end of the first
        const k = itemAt(places[n] - 1);
        const item = items[from + k] as Extract<Item, { kind: 'text' }>;
        const at = item.start + places[n] - (k ? ends[k - 1] : 0);
        if (isHeld(held, at)) places.splice(n, 1);
      }
    }
    if (!places.length) continue;
    out ??= items.slice();
    let next = 0;
    let start = 0;
    ends.forEach((end, n) => {
      const item = items[from + n] as Extract<Item, { kind: 'text' }>;
      let own = '';
      let at = start;
      const hyphens: number[] = [];
      // one between two items is the end of the first, whose style it has
      for (; next < places.length && places[next] <= end; next += 1) {
        own += text.slice(at, places[next]);
        hyphens.push(own.length);
        own += '\u00ad';
        at = places[next];
      }
      if (hyphens.length) {
        own += text.slice(at, end);
        const run = { ...item.run, text: own };
        out![from + n] = { ...item, run, length: own.length, hyphens };
      }
      start = end;
    });
  }
  return out ?? items;
}

const DRAWS_HYPHENS = new WeakMap<object, boolean>();

/** Whether an engine ends a line it breaks at a soft hyphen in a hyphen, as
 *  ntk's does from 8.30.0 and no native one does yet: asked of it once. */
function drawsHyphens(fonts: FontsLike, { family }: TextRun): boolean {
  const engine = fonts.engine ?? fonts;
  let draws = DRAWS_HYPHENS.get(engine);
  if (draws === undefined) {
    const { lines } = fonts.layout(
      [{ text: 'a\u00ada', family, size: 16 }],
      {},
      { maxWidth: 1, overflowWrap: 'normal' },
    );
    const runs = (lines[0] as { runs?: readonly { hyphen?: boolean }[] })?.runs;
    draws = lines.length === 2 && !!runs?.some((run) => run.hyphen);
    DRAWS_HYPHENS.set(engine, draws);
  }
  return draws;
}

/** What hyphenates a text item, and its limits: null where its `hyphens` is
 *  not `auto`, it does not wrap, or its language has no patterns. */
function hyphenation(
  item: Extract<Item, { kind: 'text' }>,
): { language: Hyphenator; limits: HyphenLimits } | null {
  const { style } = item.box;
  const inherited = style.passiveInherited;
  if (inherited['hyphens'] !== 'auto' || !wraps(style)) return null;
  const language = hyphenatorFor(contentLanguage(item.box));
  if (!language) return null;
  const said = passiveValue(inherited, 'hyphenate-limit-chars');
  return { language, limits: hyphenLimits(said, language.after) };
}

const NO_HYPHENS: readonly number[] = [];

function hasControls(items: Item[]): boolean {
  for (const item of items)
    if (item.kind === 'text' && item.control && !item.room) return true;
  return false;
}

/**
 * A text box with `word-spacing`, as runs of its words and of the spaces
 * between them, each space run carrying the extra as letter spacing: the
 * engines space letters, not words, and a space's letter spacing is exactly
 * the room CSS adds after a word separator (16.4 — the space and the
 * no-break space). Only text that asks for it is split.
 */
function wordSpaced(
  out: Item[],
  box: Box,
  run: TextRun,
  spacing: number,
): void {
  const text = box.text;
  const push = (from: number, to: number, extra: number): void => {
    if (to <= from) return;
    out.push({
      kind: 'text',
      run: {
        ...run,
        text: text.slice(from, to),
        ...(extra
          ? {
              letterSpacing: (run.letterSpacing ?? 0) + extra,
              kernAcross: true,
            }
          : null),
      },
      box,
      length: to - from,
      start: box.textStart + from,
    });
  };
  let from = 0;
  for (const m of text.matchAll(/[ \u00A0]+/g)) {
    push(from, m.index, 0);
    push(m.index, m.index + m[0].length, spacing);
    from = m.index + m[0].length;
  }
  push(from, text.length, 0);
}

/** The scripts whose letters join (CSS Text 4, Appendix D's cursive ones),
 *  as a set of characters. */
const CURSIVE_LETTERS =
  '\\p{Script=Arabic}\\p{Script=Syriac}\\p{Script=Mandaic}' +
  '\\p{Script=Mongolian}\\p{Script=Nko}\\p{Script=Phags_Pa}' +
  '\\p{Script=Manichaean}\\p{Script=Psalter_Pahlavi}\\p{Script=Adlam}' +
  '\\p{Script=Hanifi_Rohingya}\\p{Script=Sogdian}';
const CURSIVE = new RegExp(`[${CURSIVE_LETTERS}]`, 'u');

/** A word of them, with its marks and what is invisible in it. */
const CURSIVE_WORDS = new RegExp(
  `[${CURSIVE_LETTERS}][${CURSIVE_LETTERS}\\p{M}\\u00ad\\u200c\\u200d]*`,
  'gu',
);

/**
 * The letter-spaced text of a box from item `from` on, with each word of a
 * cursive script in it a run with no spacing: a gap between two letters that
 * join breaks the stroke, so none is opened (CSS Text 4, 8.2.1), and the rest
 * of the text, its spaces among it, is spaced as it was.
 */
function keepCursive(out: Item[], from: number): void {
  for (const item of out.splice(from)) {
    if (item.kind !== 'text') {
      out.push(item);
      continue;
    }
    const { text } = item.run;
    const push = (start: number, end: number, cursive: boolean): void => {
      if (end <= start) return;
      const run = { ...item.run, text: text.slice(start, end) };
      if (cursive) delete run.letterSpacing;
      out.push({
        ...item,
        run,
        start: item.start + start,
        length: end - start,
      });
    };
    let at = 0;
    for (const word of text.matchAll(CURSIVE_WORDS)) {
      push(at, word.index, false);
      at = word.index + word[0].length;
      push(word.index, at, true);
    }
    push(at, text.length, false);
  }
}

/**
 * The space separators a line may end on, handed to the engine as spaces
 * (CSS Text 3, 4.1.3): white space and other space separators at the end
 * of a line hang, unconditionally where white space collapses and as
 * `pre-wrap`'s spaces do where it is kept, and only `pre` and
 * `break-spaces` keep them on the line. An engine hangs a space and a tab
 * and nothing else, so an ideographic space took room, and a line of
 * ideographs broke before the one it ends with. Each run of them, with the
 * spaces between them, and where white space is kept those either side
 * too, is a run of as many spaces of its own, letter spaced to come to
 * their advance in its font: an engine hangs the white space of the last
 * run a line ends in, and a run of other spacing is one of its own. It is
 * marked (`IdeographicRun`), so that a line ending on it notes it as hung
 * (`keptAtEnd`), in its box's background, whatever the white space. As
 * long, so every offset holds; the document's text, which a copy reads,
 * keeps them. Not down a vertical line, where a space is turned and an
 * ideographic space set upright (`uprightItems`), nor in a run set at a
 * half-width alternate (`spacingTrimmed`).
 *
 * `break-spaces` treats them as it treats spaces (4.1.3): they take room
 * at a line's end and a line may break after each, which its own way of
 * laying out finds of spaces alone (`layoutBreakSpaces`, and a place after
 * each in `breakOpportunities`), so they are spaces to it too — each run
 * of them alone, as wide as each is, since a line may break between two.
 * A run of them took room as a word, and a line broke before the ideograph
 * it followed (WPT's trailing-ideographic-space-break-spaces-001).
 */
function hangIdeographic(
  items: Item[],
  fonts: FontsLike,
  justified: boolean,
): void {
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind !== 'text' || item.control) continue;
    const run = item.run as DocumentRun;
    const text = run.text;
    if (!SEPARATOR.test(text) || item.length !== text.length) continue;
    const style = item.box.style;
    if (style.whiteSpace === 'pre') continue;
    if (run.features?.halt || run.features?.vhal) continue;
    const face = run as Face;
    const size = run.size ?? style.textSize;
    const pieces: Item[] = [];
    const push = (piece: TextRun, from: number, to: number): void => {
      pieces.push({
        kind: 'text',
        run: piece,
        box: item.box,
        length: to - from,
        start: item.start + from,
      });
    };
    // a space that collapses at a line's end goes (4.1.3), and is no part
    // of what hangs
    const spaces = style.breakSpaces
      ? BREAK_IDEOGRAPHIC
      : style.whiteSpace === 'pre-wrap'
        ? KEPT_IDEOGRAPHIC
        : IDEOGRAPHIC_SPACES;
    let from = 0;
    for (const m of text.matchAll(spaces)) {
      const start = m.index;
      const end = start + m[0].length;
      // a space that is no ideographic one is no justification's to widen,
      // and two of them are no places to break: those stay as they are but
      // where a line is sure to end at them
      const other = OTHER_SEPARATOR.test(m[0]);
      if (other && !endsLineAt(items, i, end)) {
        if (justified || NO_BREAK_SEPARATOR.test(m[0])) continue;
        if (!breaksAfterSeparator(items, i, start, end)) continue;
      }
      if (start > from)
        push({ ...run, text: text.slice(from, start) }, from, start);
      // as wide as they are side by side, which a font may kern
      const extra =
        advanceOf(fonts, face, m[0]) -
        advanceOf(fonts, face, ' ') * (end - start);
      const spacing = extra / (end - start);
      const piece: IdeographicRun = {
        ...run,
        text: ' '.repeat(end - start),
        letterSpacing: (run.letterSpacing ?? 0) + spacing,
        kernAcross: true,
        ideographic: size ? spacing / size : 0,
      };
      push(piece, start, end);
      from = end;
    }
    if (from < text.length) {
      push({ ...run, text: text.slice(from) }, from, text.length);
    }
    items.splice(i, 1, ...pieces);
    i += pieces.length - 1;
  }
}

/** Whether a block is a ruby column's base or one of its annotations
 *  (`RUBY_COLUMNS`). A column is an atomic inline here, its base and its
 *  annotations each a line of their own, where a browser lays the ruby out
 *  in the line around it: ideographic spaces at the end of a base are in
 *  the middle of that line, and hang no more than any there do. Hung, they
 *  were left out of the base's width as it was centred, and a base of
 *  `　　あ　　` set its あ two spaces right of the middle (WPT's
 *  ruby-overhang-spaces-001's reference). */
function inRubyColumn(block: Box): boolean {
  const column = block.parent ? RUBY_COLUMNS.get(block.parent) : undefined;
  return (
    !!column && (column.base === block || column.annotations.includes(block))
  );
}

/** Ideographic spaces and the spaces between them (`hangIdeographic`). */
const IDEOGRAPHIC_SPACES =
  /[\u2000-\u200a\u202f\u205f\u3000](?:[ \u2000-\u200a\u202f\u205f\u3000]*[\u2000-\u200a\u202f\u205f\u3000])?/g;
/** And the spaces either side of them, where white space is kept. */
const KEPT_IDEOGRAPHIC =
  /[ \u2000-\u200a\u202f\u205f\u3000]*[\u2000-\u200a\u202f\u205f\u3000][ \u2000-\u200a\u202f\u205f\u3000]*/g;
/** Ideographic spaces alone, where `break-spaces` breaks after each. */
const BREAK_IDEOGRAPHIC = /\u3000+/g;
/** The space separators that hang at a line's end (CSS Text 3, 4.1.3), but
 *  for the ogham space mark, which is removed there (`removedOgham`). */
const SEPARATOR = /[\u2000-\u200a\u202f\u205f\u3000]/;
const OTHER_SEPARATOR = /[\u2000-\u200a\u202f\u205f]/;
/** The two of them no line breaks at. */
const NO_BREAK_SEPARATOR = /[\u2007\u202f]/;

/** Whether nothing but white space is between a place in an item's text and
 *  a forced break or the end of the content. */
function endsLineAt(items: readonly Item[], i: number, at: number): boolean {
  let from = at;
  for (let k = i; items[k]; k += 1, from = 0) {
    const item = items[k];
    if (item.kind === 'atomic' || (item.kind === 'edge' && item.width)) {
      return false;
    }
    if (item.kind !== 'text' || item.control) continue;
    const next = /[^ \t\u2000-\u200a\u202f\u205f\u3000]/.exec(
      item.run.text.slice(from),
    );
    // a `<wbr>` is a place to break as well
    if (next) return next[0] === '\n' || next[0] === '\u200b';
  }
  return true;
}

/** Whether a line may break after the separators at a place in an item's
 *  text, which are BA to UAX #14 and not spaces: none does before a `!`
 *  (WPT's line-breaking-028), where one may after a space. */
function breaksAfterSeparator(
  items: readonly Item[],
  i: number,
  start: number,
  end: number,
): boolean {
  let from = end;
  for (let k = i; items[k]; k += 1, from = 0) {
    const item = items[k];
    if (item.kind === 'atomic') return true;
    if (item.kind !== 'text' || item.control) continue;
    const next = item.run.text.slice(from, from + 2);
    if (!next) continue;
    const before = (items[i] as TextItem).run.text.slice(start, end);
    return engineBreaks(`x${before}${next}`).some(
      ({ at }) => at === 1 + before.length,
    );
  }
  return true;
}

/**
 * The collapsible ogham space marks the lines end on, which go as a space
 * does (CSS Text 3, 4.1.2), where one in the middle of a line is drawn: by
 * where each is in the document's text, the ones not removed yet.
 */
function endingOgham(
  items: readonly Item[],
  lines: readonly LineBox[],
  removed: readonly number[] | undefined,
): number[] {
  const out: number[] = [];
  for (const item of items) {
    if (item.kind !== 'text' || item.control) continue;
    if (item.box.style.whiteSpace.startsWith('pre')) {
      if (item.box.style.whiteSpace !== 'pre-line') continue;
    }
    for (const m of item.run.text.matchAll(/\u1680/g)) {
      const at = item.start + m.index;
      if (removed?.includes(at)) continue;
      const line = lines.find((l) => at >= l.textStart && at < l.textEnd);
      if (!line) continue;
      let after = '';
      for (const other of items) {
        if (other.kind !== 'text' || other.control) continue;
        after += other.run.text.slice(
          Math.max(0, at + 1 - other.start),
          Math.max(0, line.textEnd - other.start),
        );
      }
      // not one with a space that hangs after it, which ends the line instead
      if (/^[ \t\n\u1680]*$/.test(after)) out.push(at);
    }
  }
  return out;
}

const isHeld = (
  held: readonly (readonly [number, number])[],
  at: number,
): boolean => held.some(([from, to]) => at > from && at <= to);

/**
 * `hyphenate-limit-lines` (CSS Text 4, 6.4): the stretches no line may end
 * in a hyphen in, with the first line that is one hyphenated line too many
 * after the lines before it added, or null where none is. The lines are then
 * made again, so the next is found where that leaves them.
 */
function hyphenLimited(
  block: Box,
  lines: readonly LineBox[],
  held: InlineOptions['unhyphenated'],
): (readonly [number, number])[] | null {
  const said = block.style.passiveInherited['hyphenate-limit-lines'];
  if (!said || said === 'no-limit') return null;
  const most = Number(said);
  let row = 0;
  for (const line of lines) {
    const last = line.texts[line.texts.length - 1];
    const runs = last?.layout.lines[last.layoutLine]?.runs as
      readonly { hyphen?: boolean }[] | undefined;
    row = runs?.some((run) => run.hyphen) ? row + 1 : 0;
    if (row <= most) continue;
    // a line that ends in one all the same is the engine's to have cut
    if (held && isHeld(held, line.textEnd)) continue;
    return [...(held ?? []), [line.textStart, line.textEnd]];
  }
  return null;
}

/** A paragraph's soft hyphens in `held` made places no line breaks at. */
function holdHyphens(
  items: Item[],
  held: readonly (readonly [number, number])[],
): void {
  for (const item of items) {
    if (item.kind !== 'text' || item.control) continue;
    if (!item.run.text.includes('\u00ad')) continue;
    const text = item.run.text.replace(/\u00ad/g, (soft, k: number) =>
      isHeld(held, item.start + k + 1) ? '\u2060' : soft,
    );
    if (text !== item.run.text) item.run = { ...item.run, text };
  }
}

/** A paragraph's text with the ogham space marks at `removed` made the
 *  spaces that go at a line's end. */
function removeOgham(items: Item[], removed: readonly number[]): void {
  for (const item of items) {
    if (item.kind !== 'text' || item.control) continue;
    let { text } = item.run;
    for (const at of removed) {
      const k = at - item.start;
      if (text[k] === '\u1680')
        text = `${text.slice(0, k)} ${text.slice(k + 1)}`;
    }
    if (text !== item.run.text) item.run = { ...item.run, text };
  }
}

/** A character an ideograph is (CSS Text 4, 6.4.1): a letter or a number of
 *  the Han, Hiragana, Katakana or Bopomofo scripts, or of what the two kana
 *  share: the prolonged sound marks, and the half-width voicing marks,
 *  which are of neither script (WPT's css3-text-line-break-opclns-225). */
const IDEOGRAPH =
  /[\p{sc=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{sc=Bopomofo}]/u;
const LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;
const MARK = /\p{M}/u;
const DIGIT = /\p{Nd}/u;
/** What is wide in East Asian text, and so neither a letter nor a numeral
 *  of another script beside an ideograph: the CJK blocks, Hangul and the
 *  full-width forms. */
const WIDE =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u;

/** Whether text stands upright in a vertical line, where no room goes
 *  beside it (CSS Text 4, 6.4): set upright, or combined. A sideways mode
 *  sets nothing upright and combines nothing. */
function standsUpright(style: ComputedStyle): boolean {
  return (
    (style.writingMode === 'vertical-rl' ||
      style.writingMode === 'vertical-lr') &&
    (style.textOrientation === 'upright' || style.textCombineUpright !== 'none')
  );
}

/** 1 an ideograph, 2 a letter, 3 a numeral of another script, 0 neither, and
 *  -1 a mark, which is its base's. */
function autospaceClass(ch: string): -1 | 0 | 1 | 2 | 3 {
  if (MARK.test(ch)) return -1;
  if (!LETTER_OR_NUMBER.test(ch)) return 0;
  if (IDEOGRAPH.test(ch)) return 1;
  if (WIDE.test(ch)) return 0;
  return DIGIT.test(ch) ? 3 : 2;
}

/**
 * `text-autospace` (CSS Text 4, 6.4): room between an ideograph and a letter
 * or a numeral of another script beside it, `text-autospace-size` ems of
 * the text before the boundary, which the style of that text has to ask
 * for, inside a text and across the edges of the inline boxes the two are
 * in; an atomic between them parts them. It is a space of the engine's own,
 * no text of the document's, spaced to be as wide: a line may break there
 * and hangs it, where it is no part of either line, and nothing before it is
 * cut, neither a ligature nor a base from its mark. One that does not break,
 * where no line may break between the two (`word-break: keep-all`, `nowrap`).
 * In a justified block, whose lines share their room out at spaces, and under
 * `break-spaces`, which keeps a space on its line, it is letter spacing on
 * the character before the boundary instead, split from its run into one of
 * its own. `marks` are indexes into `items`, moved along with the items they
 * point at. Nothing is split where no text holds an ideograph.
 */
function autospaced(
  items: Item[],
  marks: { index: number }[],
  block: ComputedStyle,
  fonts: FontsLike | null | undefined,
): Item[] {
  if (
    !items.some((item) => item.kind === 'text' && IDEOGRAPH.test(item.run.text))
  ) {
    return items;
  }
  // where each text item gets room, after which of its code units
  // where each text item gets room: after which of its code units, and
  // from where the cluster that ends there starts in it, or -1 where its
  // base is in an item before
  const spaced = new Map<number, [number, number][]>();
  let prev: {
    item: number;
    at: number;
    base: number;
    kind: 0 | 1 | 2 | 3;
  } | null = null;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind === 'atomic') {
      prev = null;
      continue;
    }
    if (item.kind !== 'text' || item.control) continue;
    const text = item.run.text;
    for (let at = 0; at < text.length;) {
      const ch = String.fromCodePoint(text.codePointAt(at)!);
      const next = at + ch.length;
      const kind = autospaceClass(ch);
      if (kind === -1) {
        // a mark goes with its base, and the room after both
        if (prev) {
          prev = {
            item: i,
            at: next - 1,
            base: prev.item === i ? prev.base : -1,
            kind: prev.kind,
          };
        }
      } else {
        if (prev && kind && prev.kind && (prev.kind === 1) !== (kind === 1)) {
          const other = prev.kind === 1 ? kind : prev.kind;
          const before = items[prev.item] as Extract<Item, { kind: 'text' }>;
          const flags = autospaceFlags(before.box.style.textAutospace);
          if (
            (other === 2 ? flags.alpha : flags.numeric) &&
            !standsUpright(before.box.style) &&
            !standsUpright(item.box.style)
          ) {
            let list = spaced.get(prev.item);
            if (!list) spaced.set(prev.item, (list = []));
            list.push([prev.base, prev.at]);
          }
        }
        prev = { item: i, at: next - 1, base: at, kind };
      }
      at = next;
    }
  }
  if (!spaced.size) return items;
  const out: Item[] = [];
  const moved = new Array<number>(items.length + 1);
  for (let i = 0; i < items.length; i += 1) {
    moved[i] = out.length;
    const item = items[i];
    const list = spaced.get(i);
    if (!list || item.kind !== 'text') {
      out.push(item);
      continue;
    }
    const { run } = item;
    const style = item.box.style;
    const size = run.size ?? style.fontSize;
    const room = size * style.textAutospaceSize;
    const apart =
      !!fonts &&
      block.textAlign !== 'justify' &&
      block.textAlignLast !== 'justify' &&
      !style.breakSpaces;
    let from = 0;
    const push = (to: number, extra: number): void => {
      if (to <= from) return;
      out.push({
        ...item,
        run: {
          ...run,
          text: run.text.slice(from, to),
          ...(extra
            ? {
                letterSpacing: (run.letterSpacing ?? 0) + extra,
                kernAcross: true,
                autospace: style.textAutospaceSize,
              }
            : null),
        },
        length: to - from,
        start: item.start + from,
      });
      from = to;
    };
    for (const [base, last] of list) {
      if (apart) {
        push(last + 1, 0);
        const whole = !wraps(style) || style.wordBreak === 'keep-all';
        const text = whole ? '\u00a0' : ' ';
        const extra = room - advanceOf(fonts, run as Face, text);
        const space: AutospacedRun = {
          ...run,
          text,
          letterSpacing: extra,
          // nor kerned with the letter after it: Times moves an `A` in to a
          // space, which would take from the room
          kernAcross: false,
          autospace: size ? extra / size : 0,
        };
        out.push({
          kind: 'text',
          run: space,
          box: item.box,
          length: 1,
          // ending where the text before it does
          start: item.start + last,
          control: true,
          room: true,
        });
        continue;
      }
      // the character the room is after, alone in its run: its cluster,
      // its marks with it, since the engine puts no spacing after a mark
      // alone; or its code point, whose low surrogate `last` may be, where
      // the cluster's base is in an item before
      const end = last + 1;
      const pair = end >= 2 && (run.text.codePointAt(end - 2) ?? 0) > 0xffff;
      const width = pair ? 2 : 1;
      push(base >= 0 ? base : end - width, 0);
      // letter spacing comes after each code unit's glyph, and a pair is one
      push(end, room);
    }
    push(run.text.length, 0);
  }
  moved[items.length] = out.length;
  for (const mark of marks) {
    if (mark.index >= 0) mark.index = moved[mark.index];
  }
  return out;
}

/**
 * Fullwidth punctuation that `text-spacing-trim` sets at half its width
 * beside another (`spacing-trim.ts`): each split from its run into one of
 * its own, its face asked for `halt` — or `vhal` where a vertical line
 * sets it upright, which `uprightPieces` reads to make its cell half an
 * em — inside a text and across the edges of the inline boxes the two are
 * in; an atomic between them parts them. `marks` are indexes into
 * `items`, moved along with the items they point at. Nothing is split
 * where no text holds such a punctuation.
 */
function spacingTrimmed(
  items: Item[],
  marks: { index: number }[],
  vertical: boolean,
  /** Where an opening punctuation starts a line, set whole. */
  untrimmed: readonly number[] | undefined,
  /** Gets where each opening punctuation trimmed for what is before it
   *  is, in the document's text. */
  after: number[],
  /** Where an opening punctuation starts a line whose start is trimmed. */
  startTrimmed?: readonly number[],
  /** Where a closing punctuation ends a line it is trimmed for. */
  endTrimmed?: readonly number[],
): Item[] {
  if (
    !items.some((item) => item.kind === 'text' && TRIMMABLE.test(item.run.text))
  ) {
    return items;
  }
  // the code units of each text item to trim
  const trimmed = new Map<number, number[]>();
  const trim = (item: number, at: number): boolean => {
    const target = items[item] as Extract<Item, { kind: 'text' }>;
    const style = target.box.style;
    if (
      !trimsAdjacent(
        passiveValue(style.passiveInherited, 'text-spacing-trim'),
      ) ||
      spacesItself(target.run.features)
    ) {
      return false;
    }
    let list = trimmed.get(item);
    if (!list) trimmed.set(item, (list = []));
    if (list[list.length - 1] !== at) list.push(at);
    return true;
  };
  const langs = new Map<Box, TrimLanguage>();
  let prev: { item: number; at: number; kind: TrimClass } | null = null;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind === 'atomic') {
      prev = null;
      continue;
    }
    if (item.kind !== 'text' || item.control) continue;
    let lang = langs.get(item.box);
    if (!lang) {
      let el: Element | null = null;
      for (let at: Box | null = item.box; at && !el; at = at.parent) {
        el = at.el;
      }
      lang = trimLanguage(el ? languageOf(el) : '');
      langs.set(item.box, lang);
    }
    const upright = vertical && item.box.style.textOrientation !== 'sideways';
    const text = item.run.text;
    for (let at = 0; at < text.length;) {
      const cp = text.codePointAt(at)!;
      const kind = trimClass(cp, lang, upright);
      if (
        (kind === TrimClass.Open && startTrimmed?.includes(item.start + at)) ||
        (kind === TrimClass.Close && endTrimmed?.includes(item.start + at))
      ) {
        if (!spacesItself(item.run.features)) {
          let list = trimmed.get(i);
          if (!list) trimmed.set(i, (list = []));
          if (list[list.length - 1] !== at) list.push(at);
        }
      } else if (prev) {
        if (trimsBefore(prev.kind, kind)) trim(prev.item, prev.at);
        else if (
          trimsAfter(prev.kind, kind) &&
          !untrimmed?.includes(item.start + at) &&
          trim(i, at)
        ) {
          after.push(item.start + at);
        }
      }
      prev = { item: i, at, kind };
      at += cp > 0xffff ? 2 : 1;
    }
  }
  if (!trimmed.size) return items;
  const out: Item[] = [];
  const moved = new Array<number>(items.length + 1);
  for (let i = 0; i < items.length; i += 1) {
    moved[i] = out.length;
    const item = items[i];
    const list = trimmed.get(i);
    if (!list || item.kind !== 'text') {
      out.push(item);
      continue;
    }
    const { run } = item;
    const tag =
      vertical && item.box.style.textOrientation !== 'sideways'
        ? 'vhal'
        : 'halt';
    let from = 0;
    const push = (to: number, half: boolean): void => {
      if (to <= from) return;
      out.push({
        ...item,
        run: {
          ...run,
          text: run.text.slice(from, to),
          ...(half ? { features: withFeature(run.features, tag) } : null),
        },
        length: to - from,
        start: item.start + from,
      });
      from = to;
    };
    for (const at of list) {
      push(at, false);
      push(at + 1, true);
    }
    push(run.text.length, false);
  }
  moved[items.length] = out.length;
  for (const mark of marks) {
    if (mark.index >= 0) mark.index = moved[mark.index];
  }
  return out;
}

type TextItem = Extract<Item, { kind: 'text' }>;

/** What `hanging-punctuation` asks of a paragraph's text, or null where none
 *  of it says any: it is read of each text, since it inherits and an inline
 *  box may set its own. */
function hangingOf(items: readonly Item[]): { end: boolean } | null {
  let found: { end: boolean } | null = null;
  for (const item of items) {
    if (item.kind !== 'text' || item.control) continue;
    const said = item.box.style.passiveInherited['hanging-punctuation'];
    if (!said || said === 'none') continue;
    found ??= { end: false };
    if (said.includes('-end')) found.end = true;
  }
  return found;
}

const hangs = (item: TextItem, word: string): boolean =>
  !!item.box.style.passiveInherited['hanging-punctuation']?.includes(word);

/** How far each block's first line starts ahead of its edge, for the
 *  punctuation that hangs there: a part of its indent (`blockIndents`). */
const HUNG_FIRST = new WeakMap<Box, number>();

/** The characters a block's lines have hanging at their ends, where each is
 *  in the document's text and how wide, which the lines take no room for. */
const HUNG_ENDS = new WeakMap<Box, readonly HungEnd[]>();
interface HungEnd {
  at: number;
  width: number;
  /** Past the line's left, as one that reads from the right ends there. */
  left: boolean;
}

/** How far each text on a line reaches past it with what hangs there, in the
 *  text's own coordinates: what is drawn, and scrolled to. */
const HUNG_REACH = new WeakMap<LineText, { from: number; to: number }>();
let anyHung = false;

/** How far along a text's punctuation hangs, in the document's coordinates,
 *  or null where none does. */
export function hungReach(text: LineText): { from: number; to: number } | null {
  // asked of every text, which hardly any document has one of
  if (!anyHung) return null;
  const reach = HUNG_REACH.get(text);
  return reach
    ? { from: text.drawX + reach.from, to: text.drawX + reach.to }
    : null;
}

/** Say on a block's lines what hangs past them (`LineText.hung`), whose
 *  box's background and rect cover it. */
function noteHung(lines: readonly LineBox[], hung: readonly HungEnd[]): void {
  anyHung = true;
  for (const { at, width, left } of hung) {
    for (const { texts } of lines) {
      const text = texts.find((t) => at >= t.textStart && at < t.textEnd);
      if (!text) continue;
      const natural = text.layout.lines[text.layoutLine];
      if (left) {
        if (natural) {
          HUNG_REACH.set(text, { from: natural.x - width, to: natural.x });
        }
        break;
      }
      const unit = layoutOffsetOf(text, at);
      const point = codePointAtOffset(layoutOffsets(text.layout), unit);
      const { x } = text.layout.caretPosition(point);
      text.hung = [{ at: unit, x, width }, ...(text.hung ?? [])];
      HUNG_REACH.set(text, { from: x, to: x + width });
      break;
    }
  }
}

/**
 * `hanging-punctuation` (CSS Text 3, 8.2). An opening bracket or quote that
 * starts a block's first formatted line stands ahead of it, by as much less
 * of an indent. A closing one that ends its last, and a stop or a comma at
 * the end of a line (`hungAt`), takes no room on it, its advance taken back
 * by its spacing, so that what fits, what a line is aligned and justified by
 * and how wide the block's content is all leave it out. One an inline box's margin, border
 * or padding parts from the line's edge does not hang.
 */
function hungPunctuation(
  block: Box,
  items: Item[],
  marks: { index: number }[],
  options: InlineOptions,
): Item[] {
  const { fonts } = options;
  HUNG_FIRST.delete(block);
  HUNG_ENDS.delete(block);
  if (!fonts) return items;
  const advance = (item: TextItem, char: string): number =>
    advanceOf(fonts, item.run as Face, char) + (item.run.letterSpacing ?? 0);
  const edge = (from: number, step: 1 | -1): TextItem | null => {
    for (let i = from; items[i]; i += step) {
      const item = items[i];
      if (item.kind === 'text') {
        if (!item.control && item.run.text) return item;
      } else if (
        item.kind === 'atomic' ||
        (item.kind === 'edge' && item.width)
      ) {
        return null;
      }
    }
    return null;
  };
  const first = opensLines(block) ? edge(0, 1) : null;
  if (first && hangs(first, 'first') && HANGS_FIRST.test(first.run.text)) {
    HUNG_FIRST.set(block, advance(first, first.run.text[0]));
  }
  const at = new Set(options.hungAt);
  const last = closesLines(block) ? edge(items.length - 1, -1) : null;
  if (last && hangs(last, 'last') && HANGS_LAST.test(last.run.text)) {
    at.add(last.start + last.run.text.length - 1);
  }
  if (!at.size) return items;
  const rtl = block.style.direction === 'rtl';
  const ends: HungEnd[] = [];
  const out: Item[] = [];
  const moved: number[] = [];
  for (const item of items) {
    moved.push(out.length);
    if (item.kind !== 'text' || item.control) {
      out.push(item);
      continue;
    }
    const { text } = item.run;
    let from = 0;
    const push = (to: number, spacing?: number): void => {
      if (to <= from) return;
      out.push({
        ...item,
        run: {
          ...item.run,
          text: text.slice(from, to),
          ...(spacing !== undefined && { letterSpacing: spacing }),
        },
        length: to - from,
        start: item.start + from,
      });
      from = to;
    };
    for (let k = 0; k < text.length; k += 1) {
      if (!at.has(item.start + k)) continue;
      const width = advance(item, text[k]);
      ends.push({ at: item.start + k, width, left: rtl });
      if (rtl) {
        // a line that ends at its left is laid out from there, and what
        // took no room would be drawn over the text before it: a space that
        // takes back the room of it stands past it
        push(k + 1);
        out.push({
          ...item,
          run: {
            ...item.run,
            text: '\u00a0',
            letterSpacing:
              -width - advanceOf(fonts, item.run as Face, '\u00a0'),
          },
          length: 1,
          start: item.start + k,
          control: true,
          room: true,
        });
        continue;
      }
      push(k);
      push(k + 1, (item.run.letterSpacing ?? 0) - width);
    }
    if (from) push(text.length);
    else out.push(item);
  }
  if (ends.length) HUNG_ENDS.set(block, ends);
  moved.push(out.length);
  for (const mark of marks) {
    if (mark.index >= 0) mark.index = moved[mark.index];
  }
  return out;
}

/** Whether a block's first line is a first formatted line, and its last a
 *  last one: an anonymous block's is where it is the first, or the last, of
 *  what it is among. */
const opensLines = (block: Box): boolean =>
  !!block.el ||
  !block.parent ||
  block.parent.children[0] === block ||
  holdsItems(block.parent.style);
const closesLines = (block: Box): boolean =>
  !!block.el ||
  !block.parent ||
  block.parent.children[block.parent.children.length - 1] === block ||
  holdsItems(block.parent.style);

/** What hangs at the start of a first line, an ideographic space with the
 *  brackets and quotes, and at the end of a last. */
const HANGS_FIRST = /^[\p{Ps}\p{Pi}\p{Pf}"'\u3000]/u;
const HANGS_LAST = /[\p{Pe}\p{Pi}\p{Pf}"']$/u;
/** The stops and commas that hang at the end of any line (8.2.1). */
const HANGS_END =
  /[,.\u060c\u06d4\u3001\u3002\uff0c\uff0e\ufe50-\ufe52\uff61\uff64]/;

/**
 * The lines of a paragraph whose stops and commas hang at a line's end:
 * `force-end`'s wherever one ends a line, and `allow-end`'s where the line
 * has room for the word but for it. Whether one does turns on where the
 * lines before it broke, so they are found a line at a time, the paragraph
 * laid out with one more hung, and that kept only where it ends its line:
 * once or twice for each line that has one, and not at all where none has.
 */
function hangEnds(
  block: Box,
  options: InlineOptions,
  items: readonly Item[],
): InlineResult {
  const stop = (at: number): TextItem | null => {
    for (const item of items) {
      if (item.kind !== 'text' || item.control) continue;
      const k = at - item.start;
      if (k < 0 || k >= item.run.text.length) continue;
      return HANGS_END.test(item.run.text[k]) &&
        (hangs(item, 'allow-end') || hangs(item, 'force-end'))
        ? item
        : null;
    }
    return null;
  };
  const text = new Map<number, string>();
  for (const item of items) {
    if (item.kind !== 'text' || item.control) continue;
    for (let k = 0; k < item.run.text.length; k += 1) {
      text.set(item.start + k, item.run.text[k]);
    }
  }
  // a line's last character that is no space
  const endOf = (line: LineBox): number => {
    let at = line.textEnd - 1;
    while (at > line.textStart && /^\s?$/.test(text.get(at) ?? '')) at -= 1;
    // but where the line goes on after it
    const k = line.texts.findIndex((t) => at >= t.textStart && at < t.textEnd);
    return line.atomics.some((atomic) => atomic.before > k) ? -1 : at;
  };
  let hung: number[] = [];
  let result = layoutLines(block, { ...options, hungAt: hung });
  const over = Number.isFinite(options.width);
  for (let i = 0; i < result.lines.length; i += 1) {
    const line = result.lines[i];
    const end = endOf(line);
    let at = -1;
    if (stop(end) && hangs(stop(end)!, 'force-end')) at = end;
    else if (over && result.lines[i + 1] && text.get(line.textEnd) !== '\n') {
      // the word after it, as far as the last stop it ends in
      const next = result.lines[i + 1];
      let k = next.textStart;
      while (k < next.textEnd && !HANGS_END.test(text.get(k) ?? ' ')) {
        if (/\s/.test(text.get(k) ?? ' ')) k = next.textEnd;
        k += 1;
      }
      while (k + 1 < next.textEnd && HANGS_END.test(text.get(k + 1) ?? ' ')) {
        k += 1;
      }
      const word = Math.abs(caretX(next, k) - caretX(next, next.textStart));
      // less the hyphen of a soft hyphen that breaks no more, an em at most
      const hyphen =
        text.get(line.textEnd - 1) === '\u00ad' ? block.style.textSize : 0;
      const room = options.width - line.width + hyphen;
      if (k < next.textEnd && stop(k) && word <= room) {
        at = k;
      }
    }
    if (at < 0 || hung.includes(at)) continue;
    const tried = [...hung, at];
    const again = layoutLines(block, { ...options, hungAt: tried });
    const now = again.lines[i];
    if (now?.textStart !== line.textStart || endOf(now) !== at) continue;
    hung = tried;
    result = again;
  }
  // the block's last pass is the one it keeps
  return layoutLines(block, { ...options, hungAt: hung });
}

/** Fullwidth closing punctuation, which a line may end on. */
const CLOSES_LINE =
  /[\u3001\u3002\u3009\u300b\u300d\u300f\u3011\u3015\u3017\u3019\u301b\u301e\u301f\uff09\uff0c\uff0e\uff3d\uff5d\uff60]/;

/** Whether a paragraph has a closing punctuation that `text-spacing-trim`
 *  may trim at a line's end: where its lines are the box's, since a width
 *  asked of it takes them whole. */
function trimsEnds(
  block: Box,
  items: readonly Item[],
  options: InlineOptions,
): boolean {
  return (
    !!options.fonts &&
    !!options.cutsInNoRoom &&
    Number.isFinite(options.width) &&
    wraps(block.style) &&
    items.some(
      (item) =>
        item.kind === 'text' &&
        !item.control &&
        CLOSES_LINE.test(item.run.text) &&
        trimsAdjacent(
          passiveValue(item.box.style.passiveInherited, 'text-spacing-trim'),
        ),
    )
  );
}

/**
 * The lines of a paragraph where a closing punctuation is set at half its
 * width at the end of a line that holds it so and not whole (CSS Text 4,
 * 9.3.2), which every value but `space-all` does. Found a line at a time, as
 * `hangEnds` finds what hangs: only a line whose next starts with a word
 * that ends in one and is short enough is tried, so text with none there is
 * laid out once, and the trim is kept only where the line then ends on it.
 */
function trimEnds(
  block: Box,
  options: InlineOptions,
  items: readonly Item[],
): InlineResult {
  const itemAt = (at: number): TextItem | undefined => {
    for (const item of items) {
      if (item.kind !== 'text' || item.control) continue;
      const k = at - item.start;
      if (k >= 0 && k < item.run.text.length) return item;
    }
    return undefined;
  };
  const charAt = (at: number): string => {
    const item = itemAt(at);
    return item ? item.run.text[at - item.start] : '';
  };
  const runAt = (at: number) => itemAt(at)?.run as Face | undefined;
  let trimmed: number[] = [];
  let result = layoutLines(block, { ...options, endTrimmedAt: trimmed });
  let last = trimmed;
  for (let i = 0; i + 1 < result.lines.length; i += 1) {
    const line = result.lines[i];
    const next = result.lines[i + 1];
    const room = options.width - line.width + FIT_SLACK;
    if (room <= FIT_SLACK || next.y !== line.y + line.height) continue;
    if (charAt(line.textEnd - 1) === '\n') continue;
    // the first closing punctuation of the line after, the last of several,
    // no further along than there is room for
    let at = next.textStart;
    const most = Math.min(
      next.textEnd,
      at + Math.ceil((room * 4) / block.style.textSize) + 1,
    );
    while (at < most && !CLOSES_LINE.test(charAt(at))) at += 1;
    if (at >= most) continue;
    while (at + 1 < most && CLOSES_LINE.test(charAt(at + 1))) at += 1;
    const word = Math.abs(caretX(next, at) - caretX(next, next.textStart));
    if (word > room) continue;
    // as wide as its face sets it there, which is no less in one with no
    // such alternate
    const face = runAt(at);
    if (!face) continue;
    const char = charAt(at);
    const half = haltedAdvanceOf(options.fonts!, face, char);
    if (word + half > room) continue;
    if (half > advanceOf(options.fonts!, face, char) - 1) continue;
    const tried = [...trimmed, at];
    last = tried;
    const again = layoutLines(block, { ...options, endTrimmedAt: tried });
    const now = again.lines[i];
    if (now?.textStart !== line.textStart || now.textEnd !== at + 1) continue;
    trimmed = tried;
    result = again;
  }
  // the block's last pass is the one it keeps
  return last === trimmed
    ? result
    : layoutLines(block, { ...options, endTrimmedAt: trimmed });
}

/** Whether a `text-spacing-trim` value trims an opening punctuation at
 *  the start of a line: of every line, or of every line but a block's
 *  first and one after a forced break (`space-first`). */
function trimsLineStart(value: string, first: boolean): boolean {
  if (value === 'trim-start' || value === 'trim-both' || value === 'trim-all') {
    return true;
  }
  return value === 'space-first' && !first;
}

/**
 * The opening punctuation the lines start at that `text-spacing-trim`
 * trims at a line's start and that is set whole yet, by where each is in
 * the document's text (`spacingTrimmed`'s `startTrimmed`).
 */
function startTrimmedLines(
  items: readonly Item[],
  lines: readonly LineBox[],
  options: InlineOptions,
): number[] {
  const out: number[] = [];
  const textAt = (at: number): Extract<Item, { kind: 'text' }> | undefined => {
    for (const item of items) {
      if (item.kind !== 'text' || item.control) continue;
      if (at >= item.start && at < item.start + item.run.text.length) {
        return item;
      }
    }
    return undefined;
  };
  for (let k = 0; k < lines.length; k += 1) {
    const at = lines[k].textStart;
    if (options.startTrimmedAt?.includes(at)) continue;
    const item = textAt(at);
    if (!item || !TRIMMABLE.test(item.run.text)) continue;
    const value = passiveValue(
      item.box.style.passiveInherited,
      'text-spacing-trim',
    );
    if (value === 'normal' || value === 'space-all' || value === 'auto') {
      continue;
    }
    let first = k === 0;
    if (!first) {
      const before = textAt(at - 1);
      first = before?.run.text[at - 1 - before.start] === '\n';
    }
    if (!trimsLineStart(value, first)) continue;
    // the punctuation's class: a bracket is of the same class in every
    // language, and a quotation mark an opening one in Chinese alone
    const cp = item.run.text.codePointAt(at - item.start)!;
    const language = trimLanguage(contentLanguage(item.box));
    if (trimClass(cp, language, false) !== TrimClass.Open) continue;
    out.push(at);
  }
  return out;
}

/** A character `text-spacing-trim` may set at half its width
 *  (`spacingTrimmed`). */
const TRIMMABLE =
  /[\u3001\u3002\u3008-\u3011\u3014-\u301b\u301d-\u301f\uff08\uff09\uff0c\uff0e\uff1a\uff1b\uff3b\uff3d\uff5b\uff5d\uff5f\uff60\u2018\u201c\u2019\u201d]/;

/** Whether a piece of an inline box that clones its edges has them where it
 *  was cut: not one between two blocks with nothing in it, which makes no
 *  line, as every engine has it (WPT's css-break/box-decoration-break-clone-
 *  block-in-inline-001). The first and the last have an edge of their own. */
function clonesEdges(piece: Box): boolean {
  return piece.cut !== 3 || !holdsNothing(piece);
}

/** Whether an inline box holds nothing a line is made for: white space that
 *  collapses, and inline boxes with no edges about nothing. */
function holdsNothing(box: Box): boolean {
  return box.children.every((child) => {
    if (child.outOfFlow || child.isFloat) return true;
    const s = child.style;
    if (child.kind === 'text') {
      return (
        (s.whiteSpace === 'normal' || s.whiteSpace === 'nowrap') &&
        /^[ \t\n\r\f]*$/.test(child.text)
      );
    }
    return (
      child.kind === 'inline' &&
      s.display === 'inline' &&
      usedBorder(s.borderLeftWidth, s.borderLeftStyle) === 0 &&
      usedBorder(s.borderRightWidth, s.borderRightStyle) === 0 &&
      resolve(s.paddingLeft, 1) === 0 &&
      resolve(s.paddingRight, 1) === 0 &&
      resolve(s.marginLeft, 1) === 0 &&
      resolve(s.marginRight, 1) === 0 &&
      holdsNothing(child)
    );
  });
}

/**
 * An inline box's margin, border and padding, resolved onto it — percentages
 * of the containing block's width, as a block's are — and the widths of its
 * two edges on the line: the start side's before its first fragment, the
 * end side's after its last. One with a background, a border or a shadow
 * to paint also notes its face's ascent and descent, the height CSS paints
 * them over (10.6.1, the content area), so paint needs no font.
 */
function inlineEdges(
  box: Box,
  width: number,
  fonts: FontsLike | null,
): [number, number] {
  const s = box.style;
  box.borderTop = usedBorder(s.borderTopWidth, s.borderTopStyle);
  box.borderRight = usedBorder(s.borderRightWidth, s.borderRightStyle);
  box.borderBottom = usedBorder(s.borderBottomWidth, s.borderBottomStyle);
  box.borderLeft = usedBorder(s.borderLeftWidth, s.borderLeftStyle);
  box.padTop = resolve(s.paddingTop, width);
  box.padRight = resolve(s.paddingRight, width);
  box.padBottom = resolve(s.paddingBottom, width);
  box.padLeft = resolve(s.paddingLeft, width);
  box.marginLeft = resolve(s.marginLeft, width);
  box.marginRight = resolve(s.marginRight, width);
  if (box.cut && !(s.boxDecorationBreak === 'clone' && clonesEdges(box))) {
    // a piece of a box broken around a block has no edge where it was cut,
    // but of one that clones its edges, which each piece has (CSS
    // Fragmentation 3, 5.4; WPT's css-break/box-decoration-break-clone-
    // split-inline)
    const rtl = s.direction === 'rtl';
    if (box.cut & (rtl ? 2 : 1)) {
      box.marginLeft = box.borderLeft = box.padLeft = 0;
    }
    if (box.cut & (rtl ? 1 : 2)) {
      box.marginRight = box.borderRight = box.padRight = 0;
    }
  }
  box.decoration = inlineDecoration(fonts, box, s);
  if (!box.decoration && fonts && (box.padTop > 0 || box.padBottom > 0)) {
    PADDED_FACES.set(box, faceExtent(fonts, s));
  } else PADDED_FACES.delete(box);
  const left = box.marginLeft + box.borderLeft + box.padLeft;
  const right = box.padRight + box.borderRight + box.marginRight;
  return s.direction === 'rtl' ? [right, left] : [left, right];
}

/**
 * What an inline box draws around its text, in `s`: the extent of its face
 * where it has a background, a border, an outline or a shadow, and null
 * where it draws none. Its borders are the ones `inlineEdges` just used.
 * Shared with a pointer move that gives a link a background
 * (`HtmlViewNode`).
 */
export function inlineDecoration(
  fonts: FontsLike | null,
  box: Box,
  s: ComputedStyle,
): InlineDecoration | null {
  // a background is a colour, a gradient or an image: a span a gradient
  // underlines, a highlighter's, was painted only where it had a border.
  // And a shadow is cast by the fragments' boxes, as theirs is: a link a
  // shadow underlines, joshwcomeau.com's, drew none
  const decorated =
    !isTransparent(s.backgroundColor) ||
    s.backgroundGradient !== null ||
    s.backgroundImage !== null ||
    s.backgroundImages !== null ||
    box.borderTop + box.borderRight + box.borderBottom + box.borderLeft > 0 ||
    s.outlineStyle !== 'none' ||
    drawnShadows(s.boxShadow) !== null ||
    // a clip-path is measured in its first fragment (`inlineClipPath`), and
    // a mask is laid down in its fragments (`maskAreas`)
    s.clipPath !== null ||
    masked(s) ||
    // and a backdrop is drawn under its fragments (`paintBackdrop`)
    (s.backdropFilter?.length ?? 0) > 0 ||
    // and a `<filter>`'s region is of them (`compileFor`)
    !!s.filter?.some((f) => f.fn === 'url');
  if (!decorated) return null;
  if (!fonts) return NO_EXTENT;
  return contentAreaOf(fonts, s);
}

/**
 * An inline box's content area trimmed by its own `text-box-trim` (CSS
 * Inline 3, 5.1): its block-start side, its block-end side or both, to the
 * edges `text-box-edge` names in its own font — which moves where its
 * background and border are drawn on every line it is on, and nothing that
 * lays the line out. The over side is the frame's top in either vertical
 * flow (`reflectFrame` puts the lines back across whole), so in
 * `vertical-lr`, where the block start is on the line's under side, the
 * start trims the under side and the end the over.
 */
function trimmedExtent(
  fonts: FontsLike,
  s: ComputedStyle,
  face: InlineDecoration,
): InlineDecoration {
  const trim = s.textBoxTrim;
  const start = trim !== 'trim-end';
  const end = trim !== 'trim-start';
  const flipped = s.writingMode === 'vertical-lr';
  const over = flipped ? end : start;
  const under = flipped ? start : end;
  return {
    ascent: over ? edgeMetric(fonts, s, true) : face.ascent,
    descent: under ? edgeMetric(fonts, s, false) : face.descent,
  };
}

/** A border's width, or none where its style draws none. */
function usedBorder(
  width: number,
  style: ComputedStyle['borderTopStyle'],
): number {
  return style === 'none' || style === 'hidden' ? 0 : width;
}

/** A face's ascent and descent at a style's size, kept per font manager
 *  and shared by the boxes set in it: by the style, which the cascade
 *  shares between every element of a kind, and by the face, which styles
 *  that differ in anything else share. */
const FACE_EXTENTS = new WeakMap<
  FontsLike,
  {
    byStyle: WeakMap<ComputedStyle, InlineDecoration>;
    byFace: Map<string, InlineDecoration>;
    baselines: WeakMap<ComputedStyle, Readonly<Record<BaselineName, number>>>;
  }
>();

/** The extent of a decorated box where there are no fonts to ask. */
const NO_EXTENT: InlineDecoration = { ascent: 0, descent: 0 };

/** A style's face's ascent and descent, which an inline box's background
 *  is painted over. */
export function faceExtentOf(
  fonts: FontsLike,
  style: ComputedStyle,
): InlineDecoration {
  return faceExtent(fonts, style);
}

/** An inline box's content area above and below its baseline: its face's,
 *  trimmed by its own `text-box-trim`, as its background is drawn
 *  (`inlineDecoration`). */
export function contentAreaOf(
  fonts: FontsLike,
  style: ComputedStyle,
): InlineDecoration {
  const face = faceExtent(fonts, style);
  return style.textBoxTrim === 'none'
    ? face
    : trimmedExtent(fonts, style, face);
}

function faceExtent(fonts: FontsLike, style: ComputedStyle): InlineDecoration {
  const { byStyle } = faceExtentsOf(fonts);
  let extent = byStyle.get(style);
  if (extent) return extent;
  extent = exactExtent(fonts, style);
  // about a central baseline, in whole pixels (`ascentOnLine`)
  if (hasCentralLines(style)) extent = wholePixels(extent);
  byStyle.set(style, extent);
  return extent;
}

/** What `FACE_EXTENTS` keeps for a font manager. */
function faceExtentsOf(fonts: FontsLike) {
  let cache = FACE_EXTENTS.get(fonts);
  if (!cache) {
    cache = {
      byStyle: new WeakMap(),
      byFace: new Map(),
      baselines: new WeakMap(),
    };
    FACE_EXTENTS.set(fonts, cache);
  }
  return cache;
}

/** A style's face's ascent and descent as the face has them, whatever its
 *  lines' dominant baseline is. */
function exactExtent(fonts: FontsLike, style: ComputedStyle): InlineDecoration {
  const { byFace } = faceExtentsOf(fonts);
  // the font the text is set in, at the size `font-size-adjust` sets it
  const size = style.textSize;
  const key = `${style.fontFamily}|${size}|${style.fontWeight}|${style.fontStyle}`;
  let extent = byFace.get(key);
  if (!extent) {
    try {
      const m = fonts
        .match(style.fontFamily, {
          size,
          weight: style.fontWeight,
          style: style.fontStyle,
        })
        .metrics(size, true);
      extent = { ascent: m.ascent, descent: m.descent };
    } catch {
      extent = { ascent: size * 0.8, descent: size * 0.2 };
    }
    if (byFace.size > 64) byFace.clear();
    byFace.set(key, extent);
  }
  return extent;
}

/**
 * How far above the baseline an inline box's over edge is that
 * `text-box-edge` names, or below it its under edge: the face's ascent or
 * descent for `text`, the height of a capital or an x for `cap` and `ex`,
 * the alphabetic baseline for `alphabetic`, and the ideographic edges the
 * face's file names (`fileBaselines`), or an em box centred between the
 * ascent and the descent where it names none (CSS Inline 3, 3.3). A face that gives no capital or x height has one synthesized
 * from its size.
 */
export function edgeMetric(
  fonts: FontsLike,
  style: ComputedStyle,
  over: boolean,
): number {
  const face = faceExtentOf(fonts, style);
  const kind = over
    ? overEdge(style.textBoxEdge)
    : underEdge(style.textBoxEdge);
  switch (kind) {
    case 'text':
      return over ? face.ascent : face.descent;
    case 'alphabetic':
      return -(fileBaselinesOf(fonts, style).alphabetic ?? 0) * style.textSize;
    case 'cap':
    case 'ex': {
      const size = style.fontSize;
      let metrics: FaceMetrics | null = null;
      try {
        metrics = fonts
          .match(style.fontFamily, {
            size,
            weight: style.fontWeight,
            style: style.fontStyle,
          })
          .metrics(size);
      } catch {
        // a face that cannot be had is measured as none
      }
      const measured = kind === 'cap' ? metrics?.capHeight : metrics?.xHeight;
      return typeof measured === 'number' && measured > 0
        ? measured
        : size * (kind === 'cap' ? 0.7 : 0.5);
    }
    default: {
      const file = fileBaselinesOf(fonts, style);
      // the ink's edge is the em box's where the file names only that
      const at =
        (kind === 'ideographic-ink'
          ? over
            ? file.ideographicInkOver
            : file.ideographicInk
          : undefined) ?? (over ? file.ideographicOver : file.ideographic);
      if (at !== undefined) return (over ? at : -at) * style.textSize;
      const centre = (face.ascent - face.descent) / 2;
      const half = style.fontSize / 2;
      return over ? centre + half : half - centre;
    }
  }
}

/** A first line in its `::first-line` fonts (`firstLineSetting`). */
interface FirstLineSetting {
  /** The `::first-line`'s own. */
  style: ComputedStyle;
  /** The content, its text in the styles its boxes have on the line. */
  items: Item[];
  base: Record<string, unknown>;
  lineHeight: number;
  strut: InlineDecoration | null;
  lifts: Lifts;
  /** How tall the boxes of the line's text are on it (`boxRoom`). */
  boxed: BoxRooms;
  justify: LineJustify | null;
}

/**
 * What a first line is made with where its `::first-line` sets its fonts
 * (CSS 2.1 5.12.1). Its text is in the styles its boxes have on it — each
 * element's own rules over what it inherits there, which takes the fonts
 * from `::first-line` (CSS Pseudo 4, 2.1.2), so a `<small>` is smaller
 * than the line's font and not than the block's — and it is laid out at
 * the pseudo-element's line height. The pseudo-element is an inline box
 * around the line's content, so its face at its line height is on the line
 * with the block's strut, which stays: a `::first-line` of a smaller line
 * height leaves the line as tall as the block's.
 */
function firstLineSetting(
  block: Box,
  items: Item[],
  how: NonNullable<InlineOptions['firstLineStyle']>,
  fonts: FontsLike,
  strut: InlineDecoration | null,
  justify: LineJustify | null,
  fit?: InlineOptions['fit'],
): FirstLineSetting {
  const style = how.style;
  const of = (box: Box): ComputedStyle => onFirstLine(box, block, how);
  // and in its `text-transform` where the line has one of its own, which
  // the boxes' text was not made with: a word carried from one run into
  // the next, as the box builder carries it (`letteredAfter`)
  let lettered = false;
  const restyled = items.map((item): Item => {
    if (item.kind === 'atomic') lettered = false;
    if (item.kind !== 'text') return item;
    const own = item.box.style;
    const on = of(item.box);
    let run = restyledRun(item.run, own, on, item.box);
    // the word spacing the line has in place of the box's (`spacesApart`)
    const spacing = on.wordSpacing - own.wordSpacing;
    if (spacing && !item.control && WORD_SPACES.test(run.text)) {
      run = { ...run, letterSpacing: (run.letterSpacing ?? 0) + spacing };
    }
    const transform = on.textTransform;
    if (
      !item.control &&
      transform !== own.textTransform &&
      transform !== 'none'
    ) {
      const text = transformInPlace(run.text, transform, lettered);
      if (text !== run.text) run = { ...run, text };
    }
    lettered = letteredAfter(run.text, lettered);
    return run === item.run ? item : { ...item, run };
  });
  const lineHeight = lineHeightMultiplier(fonts, style);
  const base = {
    family: style.fontFamily,
    size: style.textSize,
    weight: style.fontWeight,
    style: style.fontStyle,
    ...slantField(style),
    color: style.color,
  };
  const own = strutOf(fonts, style);
  return {
    style,
    items: restyled,
    base,
    lineHeight,
    // the line's root inline box in the `::first-line`'s font and line
    // height, as Chrome sets it, and not the larger of that and the
    // block's: a first line set smaller kept the block's height (WPT's
    // css-pseudo/first-line-line-height-002)
    strut: strut && own,
    lifts: new Lifts(fonts, style, of),
    boxed: { fonts, styleOf: of, deep: true, fit },
    justify: justify && {
      ...justify,
      base,
      options: { ...justify.options, lineHeight },
    },
  };
}

/**
 * Each box's style on a first line (`FirstLineStyler`), kept for the style
 * its parent has there: every pass asks again, and a style that is a new
 * object each time is a new face to every cache that keys on one.
 */
const ON_FIRST_LINE = new WeakMap<
  Box,
  { parent: ComputedStyle; style: ComputedStyle }
>();

/** The spaces word spacing goes after, a run of them being one item. */
const WORD_SPACES = /^[ \u00a0]+$/;

/**
 * The text of the boxes whose `word-spacing` is another on the first line,
 * cut at its spaces (`wordSpaced`), so that the line can space them
 * (`firstLineSetting`). In every line's items, since the first line's are
 * the same ones restyled, by one index; a space cut so and not spaced kerns
 * as it did in its text.
 */
function spacesApart(
  items: Item[],
  block: Box,
  how: NonNullable<InlineOptions['firstLineStyle']>,
): void {
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind !== 'text' || item.control) continue;
    const on = onFirstLine(item.box, block, how);
    if (on.wordSpacing === item.box.style.wordSpacing) continue;
    const { text } = item.run;
    const cuts: Item[] = [];
    let from = 0;
    for (const word of text.split(/([ \u00a0]+)/)) {
      if (!word) continue;
      const run: TextRun = { ...item.run, text: word };
      if (WORD_SPACES.test(word)) run.kernAcross = true;
      cuts.push({
        ...item,
        run,
        start: item.start + from,
        length: word.length,
      });
      from += word.length;
    }
    if (cuts.length < 2) continue;
    items.splice(i, 1, ...cuts);
    i += cuts.length - 1;
  }
}

/** A box's style on the first line of the block it is in. */
function onFirstLine(
  box: Box,
  block: Box,
  how: NonNullable<InlineOptions['firstLineStyle']>,
): ComputedStyle {
  return box === block || !box.parent
    ? how.style
    : styleOnFirstLine(box, onFirstLine(box.parent, block, how), how.styler);
}

/** A box's style on a first line, where its parent's there is `parent`. */
function styleOnFirstLine(
  box: Box,
  parent: ComputedStyle,
  styler: FirstLineStyler,
): ComputedStyle {
  const known = ON_FIRST_LINE.get(box);
  if (known && known.parent === parent) return known.style;
  const style = styler(box, parent);
  ON_FIRST_LINE.set(box, { parent, style });
  return style;
}

/** What a run takes from its style (`runFor`). */
const RUN_STYLE = [
  'family',
  'size',
  'weight',
  'style',
  'color',
  'letterSpacing',
  'features',
  'underline',
  'underlineStyle',
  'underlineOffset',
  'underlineThickness',
  'strike',
  'strikeStyle',
  'strikeThickness',
  'overline',
  'overlineStyle',
  'overlineThickness',
] as const;

/**
 * A run of text in `style` rather than `own`, the style it was made in:
 * what it has of neither — the room a tab or `word-spacing` adds to its
 * letter spacing, a `nowrap` group, where its shaping is broken — kept, and
 * the fade of the inline boxes around it (`textFade`), which no style of
 * its own says.
 */
function restyledRun(
  run: TextRun,
  own: ComputedStyle,
  style: ComputedStyle,
  /** Whose text the run is. */
  box: Box,
): TextRun {
  if (style === own) return run;
  const fresh = fadeRun(
    runFor(run.text, style),
    textFade(box),
  ) as unknown as Record<string, unknown>;
  const out = { ...run } as unknown as Record<string, unknown>;
  for (const name of RUN_STYLE) {
    if (fresh[name] === undefined) delete out[name];
    else out[name] = fresh[name];
  }
  // a cursive word, which takes no spacing in either (`keepCursive`)
  if (own.letterSpacing && !run.letterSpacing && CURSIVE.test(run.text)) {
    delete out.letterSpacing;
    return out as unknown as TextRun;
  }
  let added = (run.letterSpacing ?? 0) - (own.letterSpacing || 0);
  // the autospace room is ems of the text before the boundary, which are
  // the line's here (CSS Text 4, 6.4)
  const autospace = (run as AutospacedRun).autospace;
  if (autospace) {
    added +=
      autospace * ((fresh.size as number | undefined) ?? style.fontSize) -
      autospace * (run.size ?? own.fontSize);
  }
  // and so is the spacing that makes a space an ideographic space
  const ideographic = (run as IdeographicRun).ideographic;
  if (ideographic) {
    added +=
      ideographic * ((fresh.size as number | undefined) ?? style.fontSize) -
      ideographic * (run.size ?? own.fontSize);
  }
  if (added) out.letterSpacing = ((out.letterSpacing as number) ?? 0) + added;
  return out as unknown as TextRun;
}

/** Whether an inline box around a text has a colour of its own rules',
 *  which is its on a `::first-line` whatever it is. */
function coloursItself(text: Box | null): boolean {
  for (let box = text?.parent ?? null; box?.kind === 'inline';) {
    if (OWN_COLOR.has(box.style)) return true;
    box = box.parent;
  }
  return false;
}

/**
 * The first line's text in its `::first-line` colour: the runs before the
 * line's end whose colour is the block's own, the one that ends past it cut
 * there. A run in a colour of its own — a link's — keeps it, as an element
 * inside the pseudo-element does. Colour moves no glyph, so the lines break
 * where they did. Each is as faded as the inline boxes around it fade it
 * (`textFade`), in either colour.
 */
function firstLineColour(
  items: Item[],
  firstLine: { color: string; from: string; end: number },
): void {
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind !== 'text') continue;
    // past the line: a run in a colour of its own may have been the one
    // across its end, so this is where the walk stops, not at the cut
    if (item.start >= firstLine.end) break;
    const fade = textFade(item.box);
    if (item.run.color !== fadeColor(firstLine.from, fade)) continue;
    if (ownColors.any && coloursItself(item.box)) continue;
    const color = fadeColor(firstLine.color, fade);
    const cut = firstLine.end - item.start;
    if (cut < item.length) {
      items.splice(i + 1, 0, {
        ...item,
        run: { ...item.run, text: item.run.text.slice(cut) },
        start: item.start + cut,
        length: item.length - cut,
      });
      items[i] = {
        ...item,
        run: { ...item.run, text: item.run.text.slice(0, cut), color },
        length: cut,
      };
      break;
    }
    items[i] = { ...item, run: { ...item.run, color } };
  }
}

/** The `TextRun` one styled piece of text becomes: its text, and what paint
 *  needs of its style — nothing that names a box or an element, so that a
 *  layout made from it can be kept for the next parse (`TextLayoutCache`). */
/**
 * A text box's text as it is laid out. `pre` keeps its spaces whole: none
 * is broken after, and none hangs at a line's end, where a trailing space
 * counts in the line's width. Laid out, they are no-break spaces, as wide
 * and as many, so every offset holds (CSS Text 3, 4.1.3). Kept per box: a
 * pass makes no new string, and the kept layouts find their text by
 * identity before they compare it.
 */
/**
 * Tabs a `white-space` keeps, set at their stops (CSS Text 3, 4.2): a stop
 * every `tab-size` spaces of the block's font from the line's start, and a
 * tab that would reach one less than half a `ch` on goes to the next.
 * Neither engine has them — ntk draws a tab a space wide, and CoreText
 * sets it at stops of its own every 28 points — so a tab is laid out as a
 * space spaced out to its stop: text as the engine sees it and not as the
 * document holds it, the way `heldText` holds a `pre`'s spaces. Where each
 * tab starts is read off one layout of the paragraph with its tabs as
 * spaces, and its inline boxes' edges and its atomics as the room they
 * take, wrapped where the block wraps, and read again with each tab at
 * its stop, since a tab moves what follows it and so may move a break,
 * until the tabs land where they were set from. A stop is as far from the
 * block's own edge whatever is there: the float the first line starts
 * beside moves its tabs (`beside`), and a tab in a ruby is of the line
 * around the ruby (`origin`).
 *
 * A line of a right-to-left paragraph has its stops from its right. And a
 * tab is a segment separator to UAX #9 (rule L1), at the paragraph's own
 * level whatever embedding it is in, which a space is not (`tabsApart`).
 *
 * Read off each tab's run, which the tab is given of its own, and not off
 * a caret: CoreText puts a caret after a spaced glyph part of the way
 * into its spacing, so a tab after `word-spacing` was set from a place
 * half the spacing short of where it is drawn.
 */
function setTabs(
  items: Item[],
  fonts: FontsLike,
  block: ComputedStyle,
  indent: number,
  /** The width a line wraps at, where the block wraps. */
  width?: number,
  /** How far the block is from the edge its stops are counted from. */
  origin = 0,
  /** And its first line from the block's own. */
  beside = 0,
): void {
  const rtl = block.direction === 'rtl';
  tabsApart(items, rtl);
  const space = spaceOf(fonts, block) + block.letterSpacing + block.wordSpacing;
  // a tab's own `tab-size` (CSS Text 3, 4.2: it applies to text), in
  // the block's spaces
  const everyFor = (style: ComputedStyle): number =>
    style.tabSizeIsLength ? style.tabSize : style.tabSize * space;
  const half = advanceOf(fonts, fontOf(block), '0') / 2;
  /** What each tab, by its place in the layout's text, is spaced out by
   *  past the space it is laid out as. */
  let extra = new Map<number, number>();
  // a tab moves what follows it on its line, which may move a break, so
  // the paragraph is laid out again with the tabs at their stops until
  // they land where they were set from
  for (let round = 0; round < (width === undefined ? 1 : 4); round += 1) {
    const next = tabAdvances(
      items,
      fonts,
      block,
      indent,
      width,
      extra,
      everyFor,
      half,
      rtl,
      (line) => origin + (line === 0 ? beside : 0),
    );
    let same = next.size === extra.size;
    for (const [unit, by] of next) {
      if (!same) break;
      same = Math.abs((extra.get(unit) ?? NaN) - by) < 1e-6;
    }
    extra = next;
    if (same) break;
  }
  const out: Item[] = [];
  let units = 0;
  for (const item of items) {
    if (item.kind === 'float') {
      out.push(item);
      continue;
    }
    if (item.kind !== 'text') {
      out.push(item);
      units += 1;
      continue;
    }
    const text = item.run.text;
    const at = units;
    units += text.length;
    if (item.control || !text.includes('\t')) {
      out.push(item);
      continue;
    }
    const tabRun = tabRunOf(item.run);
    const piece = (start: number, end: number, run: TextRun): void => {
      out.push({
        ...item,
        run,
        length: end - start,
        start: item.start + start,
      });
    };
    let done = 0;
    for (let p = text.indexOf('\t'); p >= 0; p = text.indexOf('\t', p + 1)) {
      if (p > done) piece(done, p, { ...item.run, text: text.slice(done, p) });
      piece(p, p + 1, {
        ...tabRun,
        text: spaceIn(item.box),
        letterSpacing: (tabRun.letterSpacing ?? 0) + (extra.get(at + p) ?? 0),
        tab: true,
      } as TabRun);
      done = p + 1;
    }
    if (done < text.length) {
      piece(done, text.length, { ...item.run, text: text.slice(done) });
    }
  }
  items.splice(0, items.length, ...out);
}

/** Where the stops of a block's tabs are counted from, how far before its
 *  own start: a ruby column's base is laid out on its own, and its text is
 *  in the line the ruby is in (`placeRubyTabs` in block.ts). */
export const TAB_ORIGINS = new WeakMap<Box, number>();

/** How far from its block's edge the first line starts, where a float is
 *  beside it: one before the block, or ahead of the line's own content,
 *  which is placed when the line is (`InlineOptions.floatBoxes`). */
function besideTabs(
  items: readonly Item[],
  block: ComputedStyle,
  options: InlineOptions,
): number {
  const rtl = block.direction === 'rtl';
  const band = bandAt(options, 0, 1);
  let beside = rtl ? options.width - band.right : band.left;
  if (!Number.isFinite(beside)) beside = 0;
  // with none to place, they were by an earlier pass, and are in the band
  if (!options.floatBoxes) return beside;
  for (const item of items) {
    if (item.kind === 'edge') continue;
    if (item.kind !== 'float') break;
    if (item.box.style.float !== (rtl ? 'right' : 'left')) continue;
    beside += options.floatBoxes.size(item.box);
  }
  return beside;
}

/**
 * How wide a block's space is: its first face's that has one. An engine
 * draws a space in the first of a list whether it has one or not, whose
 * missing glyph is any width, and `tab-size` counted by that (WPT's
 * tab-size-integer-005).
 */
function spaceOf(fonts: FontsLike, block: ComputedStyle): number {
  const face = fontOf(block);
  const has = (family: string): boolean => {
    const found = fonts.match(family, face as never) as {
      hasGlyph?(point: number): boolean;
    } | null;
    return typeof found?.hasGlyph !== 'function' || found.hasGlyph(0x20);
  };
  if (!has(face.family!)) {
    const family = splitCommas(face.family!).find((name) => has(name.trim()));
    if (family)
      return advanceOf(fonts, { ...face, family: family.trim() }, ' ');
  }
  return advanceOf(fonts, face, ' ');
}

/**
 * Each tab of a paragraph that may turn on a line at the paragraph's own
 * level, as UAX #9 has a segment separator (rule L1): out of whatever
 * embeddings and isolates it is in, which are closed before it and opened
 * again after, and with a mark of the paragraph's direction before it, so
 * that the space it is laid out as goes the paragraph's way between two
 * words that go the other. In an isolate that reads right to left, a tab
 * before a number was drawn after it (WPT's bidi-tab-001).
 */
function tabsApart(items: Item[], rtl: boolean): void {
  if (
    !rtl &&
    !items.some(
      (i) => i.kind === 'text' && (i.control || RTL_TEXT.test(i.run.text)),
    )
  ) {
    return;
  }
  const open: Extract<Item, { kind: 'text' }>[] = [];
  const out: Item[] = [];
  for (const item of items) {
    if (item.kind !== 'text') {
      out.push(item);
      continue;
    }
    if (item.control) trackControl(open, item);
    const { text } = item.run;
    if (item.control || !text.includes('\t')) {
      out.push(item);
      continue;
    }
    const piece = (from: number, to: number): void => {
      if (to <= from) return;
      out.push({
        ...item,
        run: { ...item.run, text: text.slice(from, to) },
        start: item.start + from,
        length: to - from,
      });
    };
    let done = 0;
    for (let p = text.indexOf('\t'); p >= 0; p = text.indexOf('\t', p + 1)) {
      piece(done, p);
      const start = item.start + p;
      const closing = open
        .map((o) => (opensIsolate(o.run.text) ? '\u2069' : '\u202c'))
        .reverse()
        .join('');
      const mark = rtl ? '\u200f' : '\u200e';
      pushControls(out, closing + mark, item.box, start);
      piece(p, p + 1);
      for (const o of open) out.push({ ...o, start: start + 1 });
      done = p + 1;
    }
    piece(done, text.length);
  }
  items.splice(0, items.length, ...out);
}

/**
 * Where each tab of a paragraph reaches its stop, laid out with the tabs
 * spaced out by `extra` past the space each is laid out as, and wrapped at
 * `width` where it is given: what each is spaced out by for its stop
 * (`setTabs`), by its place in the layout's text.
 */
function tabAdvances(
  items: readonly Item[],
  fonts: FontsLike,
  block: ComputedStyle,
  indent: number,
  width: number | undefined,
  extra: ReadonlyMap<number, number>,
  everyFor: (style: ComputedStyle) => number,
  half: number,
  rtl: boolean,
  /** How far a line starts from the edge the stops are counted from. */
  startOf: (line: number) => number,
): Map<number, number> {
  // the paragraph as it will be laid out, an inline box's edges and an
  // atomic as the room they take, each tab a run of its own
  const runs: TextRun[] = [];
  const tabs = new Map<number, Extract<Item, { kind: 'text' }>>();
  let units = 0;
  let count = 0;
  if (width !== undefined && indent) {
    runs.push(spacerRun(fonts, block, indent));
    units += 1;
  }
  const lead = units;
  for (const item of items) {
    // a float is beside the line, and takes none of it
    if (item.kind === 'float') continue;
    if (item.kind !== 'text') {
      const box = item.box;
      runs.push(
        spacerRun(
          fonts,
          block,
          item.kind === 'edge'
            ? item.width
            : box.width + box.marginLeft + box.marginRight,
        ),
      );
      units += 1;
      continue;
    }
    const text = item.run.text;
    if (item.control || !text.includes('\t')) {
      runs.push(item.run);
      units += text.length;
      continue;
    }
    let done = 0;
    for (let p = text.indexOf('\t'); p >= 0; p = text.indexOf('\t', p + 1)) {
      if (p > done) runs.push({ ...item.run, text: text.slice(done, p) });
      // spaced a hair apart from its neighbours, which an engine that
      // merges runs alike (CoreText) would otherwise take it into
      count += 1;
      tabs.set(units + p, item);
      const tabRun = tabRunOf(item.run);
      runs.push({
        ...tabRun,
        text: spaceIn(item.box),
        letterSpacing:
          (tabRun.letterSpacing ?? 0) +
          (extra.get(units + p - lead) ?? 0) +
          count * HAIR,
      });
      done = p + 1;
    }
    if (done < text.length) runs.push({ ...item.run, text: text.slice(done) });
    units += text.length;
  }
  const natural = fonts.layout(runs, fontOf(block), {
    direction: block.direction,
    ...(width !== undefined ? { maxWidth: width } : null),
  });
  /** Where each tab starts, by its place in the layout's text. */
  const found = new Map<number, { x: number; line: number }>();
  natural.lines.forEach((line, i) => {
    const runs = line.runs ?? [];
    // where a line read from its right starts, the spaces it ends on
    // hanging past its left
    let right = 0;
    if (rtl) for (const run of runs) right = Math.max(right, run.x + run.width);
    for (const run of runs) {
      if (!tabs.has(run.start)) continue;
      const x = rtl ? right - run.x - run.width : line.x + run.x;
      found.set(run.start, { x, line: i });
    }
  });
  let offsets: number[] | null | undefined;
  /** The room tabs have added to each line so far, past what `extra` put
   *  there already. */
  const added = new Map<number, number>();
  const out = new Map<number, number>();
  for (const [unit, item] of tabs) {
    const own = extra.get(unit - lead) ?? 0;
    let advance = 0;
    // a line read from its right whose engine says nothing of its runs
    // sets its tabs a space wide
    if (!rtl || found.has(unit)) {
      let caret = found.get(unit);
      if (!caret) {
        // an engine that says nothing of its runs has a caret to go by
        if (offsets === undefined) {
          const joined = runs.map((run) => run.text).join('');
          offsets = /[\uD800-\uDFFF]/.test(joined)
            ? codeUnitOffsets(joined)
            : null;
        }
        caret = natural.caretPosition(
          offsets ? codePointAt(offsets, unit) : unit,
        );
      }
      const tabRun = tabRunOf(item.run);
      const space =
        advanceOf(fonts, tabRun, spaceIn(item.box)) +
        (tabRun.letterSpacing ?? 0);
      const before = added.get(caret.line) ?? 0;
      const x =
        caret.x +
        before +
        startOf(caret.line) +
        (caret.line === 0 && width === undefined ? indent : 0);
      const every = everyFor(item.box.style);
      let stop = x;
      if (every > 0) {
        stop = (Math.floor(x / every) + 1) * every;
        if (stop - x < half) stop += every;
      } else stop = x;
      advance = stop - x - space;
      added.set(caret.line, before + advance - own);
    }
    out.set(unit - lead, advance);
  }
  return out;
}

/**
 * The run a tab is laid out in: its text's, but where that is set at no
 * size, a pixel. An engine spaces out only a glyph with an advance
 * (ntk's `spaceGlyphs`), and a tab moves what follows it to
 * the next stop whatever its size: a `<pre>` at `font-size: 0` with
 * its text in spans of their own sizes has its tabs between them.
 */
function tabRunOf(run: TextRun): TextRun {
  return (run.size ?? 1) > 0 ? run : { ...run, size: 1 };
}

/** The space a tab in a box is laid out as: a `pre`'s spaces are held
 *  together (`heldText`), and so are its tabs. */
function spaceIn(box: Box): string {
  return box.style.whiteSpace === 'pre' ? '\u00a0' : ' ';
}

/** A text's font, the part of a run a character's advance depends on. */
type Face = Pick<
  DocumentRun,
  'family' | 'size' | 'weight' | 'style' | 'stretch' | 'slant'
>;

/** A block's font, as its runs name it (`runFor`). */
export function fontOf(style: ComputedStyle): Face {
  return {
    family: style.fontFamily,
    size: style.textSize,
    weight: style.fontWeight,
    style: style.fontStyle === 'normal' ? 'normal' : 'italic',
    stretch: style.fontStretch,
    ...slantField(style),
  };
}

/** A run's `slant`, where its style has one to say: few do. */
function slantField(style: ComputedStyle): Pick<DocumentRun, 'slant'> {
  const slant = slantOf(style);
  return slant === 'oblique' || slant === 'italic-only' ? { slant } : NO_SLANT;
}

const NO_SLANT: Pick<DocumentRun, 'slant'> = Object.freeze({});

/** One character's advance in a font, kept per font manager. */
export function advanceOf(fonts: FontsLike, font: Face, char: string): number {
  let kept = ADVANCES.get(fonts);
  if (!kept) ADVANCES.set(fonts, (kept = new Map()));
  const key = `${font.family}|${font.size}|${font.weight}|${font.style}|${font.stretch}|${char}`;
  let advance = kept.get(key);
  if (advance === undefined) {
    const face: Face = {
      family: font.family,
      size: font.size,
      weight: font.weight,
      style: font.style,
      stretch: font.stretch,
    };
    // between two letters, so that no engine drops it as a line's end
    advance =
      fonts.layout([{ ...face, text: `x${char}x` }], face, {}).width -
      fonts.layout([{ ...face, text: 'xx' }], face, {}).width;
    kept.set(key, advance);
  }
  return advance;
}

const ADVANCES = new WeakMap<FontsLike, Map<string, number>>();
/** One character's advance in a font with its `halt` alternate, kept per
 *  font manager: its own advance where the face has none. */
function haltedAdvanceOf(fonts: FontsLike, font: Face, char: string): number {
  let kept = HALTED.get(fonts);
  if (!kept) HALTED.set(fonts, (kept = new Map()));
  const key = `${font.family}|${font.size}|${font.weight}|${font.style}|${font.stretch}|${char}`;
  let advance = kept.get(key);
  if (advance === undefined) {
    const face: Face = {
      family: font.family,
      size: font.size,
      weight: font.weight,
      style: font.style,
      stretch: font.stretch,
    };
    advance =
      fonts.layout(
        [
          { ...face, text: 'x' },
          { ...face, text: char, features: HALT },
          { ...face, text: 'x' },
        ],
        face,
        {},
      ).width - fonts.layout([{ ...face, text: 'xx' }], face, {}).width;
    kept.set(key, advance);
  }
  return advance;
}

const HALTED = new WeakMap<FontsLike, Map<string, number>>();
const HALT = Object.freeze({ halt: 1 });

/** Which way a punctuation set at half its cell down a line moves to the
 *  half it keeps: an opening one, whose ink is at the cell's end, towards
 *  the line's start, a closing one away from it, and a middle one not at
 *  all. */
function uprightSide(chars: string): -1 | 0 | 1 {
  const kind = trimClass(chars.codePointAt(0)!, 'ja', true);
  if (kind === 1 || kind === 4) return -1;
  if (kind === 2 || kind === 5) return 1;
  return 0;
}

/** Features without the alternate spacing a face sets punctuation at
 *  (`halt`, `vhal`), one object for each set. */
function withoutAlternates(
  features: Readonly<Record<string, number>> | undefined,
): Readonly<Record<string, number>> | undefined {
  if (!features || !(features.halt || features.vhal)) return features;
  let out = WITHOUT.get(features);
  if (!out) {
    const copy: Record<string, number> = { ...features };
    delete copy.halt;
    delete copy.vhal;
    WITHOUT.set(features, (out = Object.freeze(copy)));
  }
  return out;
}

const WITHOUT = new WeakMap<
  Readonly<Record<string, number>>,
  Readonly<Record<string, number>>
>();

function heldText(box: Box): string {
  const spaces = box.style.whiteSpace === 'pre' && box.text.includes(' ');
  // `hyphens: none` takes a soft hyphen's break away too (CSS Text 3, 5.4):
  // the engine is handed a word joiner in its place, which UAX #14 breaks
  // on neither side of, draws nothing either and keeps every offset. Only
  // the engine's: the box's text, which a copy reads, keeps the hyphen
  const soft =
    box.text.includes('\u00ad') &&
    passiveValue(box.style.passiveInherited, 'hyphens') === 'none';
  if (!spaces && !soft) return box.text;
  let held = HELD.get(box);
  if (held === undefined) {
    held = box.text;
    if (spaces) held = held.replace(/ /g, '\u00a0');
    if (soft) held = held.replace(/\u00ad/g, '\u2060');
    HELD.set(box, held);
  }
  return held;
}

const HELD = new WeakMap<Box, string>();

/**
 * Whether a line one layout made is shorter about its baseline than the
 * block's strut. Every line box starts with the strut, the block's font at
 * its line height (CSS 2.1 10.8.1), and a layout has none: it makes a line
 * as tall as the text on it, at the block's line height as a multiple of
 * each face's natural one. So a line of `<small>` text alone came out as
 * short as the small text, and overlapped what followed. A paragraph with
 * such a line is made a line at a time instead, where `finishLine` puts
 * the strut on every line; one whose lines all hold text of the block's
 * own face is kept as it was laid out.
 *
 * So is a paragraph one of whose layouts would move its lines' baselines
 * by different amounts to where `lineAscent` puts them (`layoutLift`): a
 * layout is drawn from one origin, and kept so it keeps the engine's
 * baselines, a fraction of a pixel from a browser's, where a line made a
 * piece at a time floors the half-leading as Blink does — a line with a
 * span in a larger font among lines without, as WPT's
 * `block-ellipsis-004` has, came out a quarter of a pixel apart from the
 * same line clamped.
 */
function shortOfStrut(
  lines: readonly LineBox[],
  strut: InlineDecoration | null,
  /** The first line's, where it holds more: a marker's room. */
  first: InlineDecoration | null = null,
  /** What says how tall the boxes of a line's text are (`boxRoom`). */
  boxed: BoxRooms | null = null,
): boolean {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const holds = i === 0 && first ? first : strut;
    if (!holds) continue;
    // a quirks-mode line the quirk makes another height (`quirkLine`)
    if (strut && QUIRK_STRUTS.has(strut) && line.texts.length) {
      const quirk = quirkLine(line.texts);
      if (quirk.breaks.size > 0) return true;
      if (!quirk.root && boxed) {
        for (const text of line.texts) {
          const natural = text.layout.lines[text.layoutLine];
          const room = natural && boxRoom(boxed, text, natural, true);
          if (
            room &&
            (room.ascent < holds.ascent - 0.5 ||
              room.descent < holds.descent - 0.5)
          ) {
            return true;
          }
        }
      }
    }
    // its room as the strut's is worked out, whichever baseline the layout
    // it is drawn with could keep (`layoutLift`)
    const text = line.texts.length === 1 ? line.texts[0] : null;
    const natural = text?.layout.lines[text.layoutLine];
    const ascent = natural ? lineAscent(natural) : line.baseline;
    if (
      ascent < holds.ascent - 0.5 ||
      line.height - ascent < holds.descent - 0.5
    ) {
      return true;
    }
    if (
      boxed &&
      text &&
      natural &&
      (tallerThanBoxes(
        boxed,
        text,
        natural,
        ascent,
        line.height - ascent,
        holds,
      ) ||
        (reachesPastLine(natural) &&
          reachOfFonts(boxed, text, natural) !== null))
    ) {
      return true;
    }
    const fonts =
      boxed?.deep && text && natural ? boxFonts(boxed, text, natural) : null;
    if (
      fonts &&
      (ascent < fonts.ascent - 0.5 ||
        line.height - ascent < fonts.descent - 0.5)
    ) {
      return true;
    }
  }
  return liftsApart(lines);
}

/**
 * The lines a paragraph broke its own way (`layoutOwnBreaks`,
 * `layoutBreakSpaces`), each one text's layout of its own, made as tall as
 * `finishLine` makes a line of that text: the strut, and the text's own
 * room about its baseline, no taller than its boxes where their line
 * heights say so and no shorter than its fonts where they are `normal`.
 * Those paths take no atomic, edge, float, indent, raise or emphasis, so
 * that is all `finishLine` would do with their breaks. They had handed
 * their lines to `shortOfStrut` and given them up where a fallback face
 * made one taller than its boxes, and the loop that took them knows
 * nothing of their breaks: Japanese ideographic spaces under
 * `break-spaces`, and `break-all` and dictionary words in a script the
 * first font lacks, broke where UAX #14 says.
 */
function restrutLines(
  laid: InlineResult,
  strut: InlineDecoration | null,
  first: InlineDecoration | null,
  boxed: BoxRooms | null,
): InlineResult {
  let y = 0;
  for (let i = 0; i < laid.lines.length; i += 1) {
    const line = laid.lines[i];
    const holds = i === 0 && first ? first : strut;
    const text = line.texts.length === 1 ? line.texts[0] : null;
    const natural = text?.layout.lines[text.layoutLine];
    if (!text || !natural) {
      line.y = y;
      y += line.height;
      continue;
    }
    let own = lineAscent(natural);
    let under = natural.height - own;
    if (
      boxed &&
      holds &&
      (own > holds.ascent + ROOM_EPS || under > holds.descent + ROOM_EPS)
    ) {
      const room = boxRoom(boxed, text, natural);
      if (room) {
        own = Math.min(own, room.ascent);
        under = Math.min(under, room.descent);
      }
    }
    if (boxed && reachesPastLine(natural)) {
      const reach = reachOfFonts(boxed, text, natural);
      if (reach) {
        own = Math.max(own, reach.ascent);
        under = Math.max(under, reach.descent);
      }
    }
    const fontsOwn = boxed?.deep ? boxFonts(boxed, text, natural) : null;
    if (fontsOwn) {
      own = Math.max(own, fontsOwn.ascent);
      under = Math.max(under, fontsOwn.descent);
    }
    const ascent = holds ? Math.max(holds.ascent, own) : own;
    const descent = holds ? Math.max(holds.descent, under) : under;
    line.y = y;
    line.height = ascent + descent;
    line.baseline = ascent;
    text.drawY = y + ascent - natural.baseline;
    y += line.height;
  }
  laid.height = y;
  return laid;
}

/** Whether the fonts a line's glyphs are in reach further above and below
 *  its baseline than the line is tall: the highest ascent and the deepest
 *  descent on it are two fonts', and the engine made the line as tall as
 *  the taller of the two. */
function reachesPastLine(natural: TextLayoutLike['lines'][number]): boolean {
  const { ascent, descent } = natural;
  return (
    Number.isFinite(ascent) &&
    Number.isFinite(descent) &&
    (ascent as number) + (descent as number) > natural.height + 0.5
  );
}

/**
 * How far the fonts of a text reach about its baseline, where every box
 * the text is in has a `normal` line height: such a box is as tall as the
 * fonts its glyphs are in, the highest ascent among them and the deepest
 * descent (CSS 2.1 10.8.1), which in two fonts come to more than either
 * font's own line. An engine's line is the tallest font's, so a letter of
 * a deep font beside one of a high font stood out of its line at both
 * ends, and the block was shorter than the same letters in a span each
 * (WPT's `line-height-205`). Null where a box has a line height of its
 * own, which says how tall it is (`boxRoom`).
 */
function reachOfFonts(
  boxed: BoxRooms,
  text: LineText,
  natural: TextLayoutLike['lines'][number],
): InlineDecoration | null {
  let seen: ComputedStyle | null = null;
  for (const run of natural.runs) {
    const at = text.spans.boxAt?.(run.start);
    if (!at) {
      if (controlsAlone(run)) continue;
      return null;
    }
    const style = boxed.styleOf(at);
    if (style === seen) continue;
    seen = style;
    if (style.lineHeight !== 'normal') return null;
  }
  return seen
    ? { ascent: natural.ascent as number, descent: natural.descent as number }
    : null;
}

/**
 * How far the first fonts of the inline boxes a text is in reach about its
 * baseline, those of a `normal` line height, the boxes around them as well:
 * such a box is as tall as its first available font's line whatever its
 * letters are set in (CSS 2.1 10.8.1), and the fonts they fell back to only
 * add to it. An engine's line is as tall as the fonts it set letters in, so
 * a word its box's large font has none of stood on a line of the fallback's
 * height (WPT's size-adjust-unicode-range-system-fallback). Null where no
 * box says any.
 */
function boxFonts(
  boxed: BoxRooms,
  text: LineText,
  natural: TextLayoutLike['lines'][number],
): InlineDecoration | null {
  let ascent = -Infinity;
  let descent = -Infinity;
  let seen: Box | null = null;
  for (const run of natural.runs) {
    const parent = text.spans.boxAt?.(run.start)?.parent ?? null;
    if (parent === seen) continue;
    seen = parent;
    for (let at = parent; at?.kind === 'inline'; at = at.parent) {
      const style = boxed.styleOf(at);
      // one raised off the baseline is `Lifts`' to place
      if (!onBaseline(style)) break;
      if (style.lineHeight !== 'normal') continue;
      const room = strutOf(boxed.fonts, style);
      ascent = Math.max(ascent, room.ascent);
      descent = Math.max(descent, room.descent);
    }
  }
  return ascent === -Infinity ? null : { ascent, descent };
}

/** Whether a text is in an inline box of a `normal` line height whose first
 *  font reaches past the block's strut (`BoxRooms.deep`). Asked of every
 *  text of every paragraph, so a box in its block's font is past at once
 *  and any other answer is kept on its style, as `ownsLeading`'s is. */
function inDeeperBox(fonts: FontsLike, block: Box, text: Box): boolean {
  const outer = block.style;
  for (let at = text.parent; at && at !== block; at = at.parent) {
    if (at.kind !== 'inline') break;
    const style = at.style;
    if (
      style.lineHeight !== 'normal' ||
      (outer.lineHeight === 'normal' &&
        style.textSize === outer.textSize &&
        style.fontFamily === outer.fontFamily &&
        style.fontWeight === outer.fontWeight &&
        style.fontStyle === outer.fontStyle)
    ) {
      continue;
    }
    let known = DEEPER.get(style);
    if (!known || known.block !== outer || known.fonts !== fonts) {
      const own = strutOf(fonts, style);
      const holds = strutOf(fonts, outer);
      known = {
        fonts,
        block: outer,
        deeper:
          own.ascent > holds.ascent + 0.5 || own.descent > holds.descent + 0.5,
      };
      DEEPER.set(style, known);
    }
    if (known.deeper) return true;
  }
  return false;
}

const DEEPER = new WeakMap<
  ComputedStyle,
  { fonts: FontsLike; block: ComputedStyle; deeper: boolean }
>();

/**
 * Whether a run of a line is the bidi controls alone that an inline box's
 * `unicode-bidi` opens and closes it with, which are no box's text: they
 * take no room on the line, and say nothing of how tall a box's text is.
 * Taken for a run no box could be found for, a `::marker`'s isolate (its
 * UA style) around a bullet set in a fallback face made its line as tall
 * as that face (WPT's counter-style-at-rule).
 */
function controlsAlone(run: { span?: unknown }): boolean {
  const text = (run.span as { text?: unknown } | undefined)?.text;
  if (typeof text !== 'string' || !text) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (!isControl(text.charCodeAt(i))) return false;
  }
  return true;
}

/** Whether a run is the ellipsis a clamp ends its last line in
 *  (`ellipsized`). */
function clampEllipsis(run: { span?: unknown }): boolean {
  const mark = (run.span as { nowrap?: unknown } | undefined)?.nowrap;
  return !!mark && CLAMP_ELLIPSES.has(mark as object);
}

/** What each run `ellipsized` ends a clamp's last line with is held
 *  together by, which a copy of the run keeps. */
const CLAMP_ELLIPSES = new WeakSet<object>();

/** What says how tall a text's boxes are on a line: the fonts, and a box's
 *  style on that line. */
interface BoxRooms {
  fonts: FontsLike;
  styleOf: (box: Box) => ComputedStyle;
  /** Whether some text may be in an inline box of a `normal` line height
   *  whose first font is taller than the block's line (`inDeeperBox`), so
   *  that a line is asked for its boxes' own fonts (`boxFonts`). */
  deep: boolean;
  /** What `text-fit` scales each line by, its boxes' room with its text. */
  fit?: InlineOptions['fit'];
}

/** How far a text's room may differ from its boxes' before it counts. */
const ROOM_EPS = 0.01;

/**
 * The room the inline boxes of a text take on its line, where the line
 * height of every one of them is no `normal`: each its own face at its own
 * line height (CSS 2.1 10.8.1), about the baseline, whatever fonts its
 * glyphs were set in. An engine makes a line as tall as the fonts it set
 * the glyphs in, so a letter its box's font has no glyph for, set in a
 * font of a deeper descent, made its line taller and moved its baseline
 * down, where a browser's line is the same with it as without (WPT's
 * `line-height-202`, `first-available-font-006`). Null where a box's line
 * height is `normal`, whose room is the fonts its glyphs are in.
 */
function boxRoom(
  boxed: BoxRooms,
  text: LineText,
  natural: TextLayoutLike['lines'][number],
  /** Leaving out a `<br>`'s, as a quirks-mode line does where it holds
   *  anything else (`quirkLine`). */
  breaksOut = false,
): InlineDecoration | null {
  let ascent = -Infinity;
  let descent = -Infinity;
  let seen: ComputedStyle | null = null;
  const { fit } = boxed;
  const f = fit ? fit.factors[lineAtStart(fit.starts, text.textStart)] : 1;
  for (const run of natural.runs) {
    const at = text.spans.boxAt?.(run.start);
    // what is no text of the document's says nothing of its boxes: a bidi
    // control, and the ellipsis a clamp ends its line in, which is in the
    // block's own style, whose room the strut has (WPT's
    // `webkit-line-clamp-008`)
    if (!at) {
      if (controlsAlone(run) || clampEllipsis(run)) continue;
      return null;
    }
    if (breaksOut && at.kind === 'break') continue;
    const style = boxed.styleOf(at);
    if (style === seen) continue;
    seen = style;
    if (style.lineHeight === 'normal') return null;
    const room = strutOf(boxed.fonts, fittedStyle(style, f));
    ascent = Math.max(ascent, room.ascent);
    descent = Math.max(descent, room.descent);
  }
  return seen ? { ascent, descent } : null;
}

/** Whether a line one layout made is taller than its text's boxes are
 *  (`boxRoom`), by more than the strut that holds it open accounts for: it
 *  is made a piece at a time then, where `finishLine` gives the text its
 *  boxes' room. */
function tallerThanBoxes(
  boxed: BoxRooms,
  text: LineText,
  natural: TextLayoutLike['lines'][number],
  ascent: number,
  descent: number,
  holds: InlineDecoration,
): boolean {
  if (ascent <= holds.ascent + 0.5 && descent <= holds.descent + 0.5) {
    return false;
  }
  const room = boxRoom(boxed, text, natural);
  return (
    room !== null &&
    (ascent > Math.max(room.ascent, holds.ascent) + 0.5 ||
      descent > Math.max(room.descent, holds.descent) + 0.5)
  );
}

/** Whether a layout the lines are drawn from would move their baselines by
 *  different amounts (`layoutLift`, `shortOfStrut`). */
function liftsApart(lines: readonly LineBox[]): boolean {
  let last: TextLayoutLike | null = null;
  for (const line of lines) {
    for (const text of line.texts) {
      if (text.layout === last) continue;
      last = text.layout;
      let lift = NaN;
      for (const natural of last.lines) {
        const own = natural.baseline - natural.y - lineAscent(natural);
        if (Number.isNaN(lift)) lift = own;
        else if (Math.abs(own - lift) > 1e-6) return true;
      }
    }
  }
  return false;
}

/** A strut with room besides it about the same baseline, or the strut
 *  where there is none. */
function withRoom(
  strut: InlineDecoration | null,
  room: InlineDecoration | undefined,
): InlineDecoration | null {
  if (!room) return strut;
  if (!strut) return room;
  return {
    ascent: Math.max(strut.ascent, room.ascent),
    descent: Math.max(strut.descent, room.descent),
  };
}

/** The share of the size a synthesized small capital is set at, rounded to
 *  a whole pixel as Blink rounds it (`SimpleFontData`'s scaled font data):
 *  CSS Fonts 4 (6.2) leaves the size to the user agent. */
export const SMALL_CAPS_SCALE = 0.7;

/**
 * Small capitals a face does not have, made of its capitals set smaller
 * (CSS Fonts 4, 6.2): where `font-variant-caps` asks for `smcp` — or
 * `c2sc` too, for `all-small-caps` — and the face does not answer it,
 * each letter that would be a small capital is its capital at 70% of the
 * size, in a run of its own: a lower-case letter, and for `all-small-caps`
 * the rest of the text too. Under `small-caps` what has no case — a space,
 * a digit, a mark of punctuation — keeps its size, as Blink keeps it. A
 * letter whose capital is more characters than it has, a `ß` or an `ﬁ`,
 * stays as it is in the run till `writeOutCapitals`, so that every offset
 * holds, and is made none where the lines are cut after that. Under `font-synthesis-small-caps: none` nothing is made, and the
 * text is set as the face has it, lower case and all (CSS Fonts 4, 7.6).
 */
function synthesizeSmallCaps(
  items: Item[],
  fonts: FontsLike,
  vertical: boolean,
): void {
  // whether a capital may be more characters than its letter: not where the
  // lines are cut by the text's offsets after `writeOutCapitals`
  let expand: boolean | null = null;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind !== 'text' || item.control) continue;
    // `font-variant-caps`'s, which is synthesized where the face has none;
    // not `font-feature-settings`', which asks for the feature as it is
    const caps = item.box.style.fontVariantCaps;
    const features = item.run.features;
    if (!caps.includes('smcp') || !features?.smcp) continue;
    if (
      item.box.style.passiveInherited['font-synthesis-small-caps'] === 'none'
    ) {
      continue;
    }
    const all = caps.includes('c2sc');
    if (hasSmallCaps(fonts, item.run, all)) continue;
    expand ??=
      !vertical &&
      !items.some((other) => isText(other) && other.box.style.breakSpaces) &&
      !breaksOwnWay(items);
    const pieces = smallCapsPieces(item, all, withoutCaps(features), expand);
    if (!pieces) continue;
    items.splice(i, 1, ...pieces);
    i += pieces.length - 1;
  }
}

/** A text item cut where its letters turn to synthesized small capitals
 *  and back, or null where none does. */
function smallCapsPieces(
  item: Extract<Item, { kind: 'text' }>,
  all: boolean,
  features: Readonly<Record<string, number>> | null,
  /** Whether a letter whose capital is more characters is made one too. */
  expand: boolean,
): Extract<Item, { kind: 'text' }>[] | null {
  const text = item.run.text;
  const pieces: Extract<Item, { kind: 'text' }>[] = [];
  let from = 0;
  let small = false;
  let capitals = '';
  let expands = false;
  const cut = (to: number): void => {
    if (to === from) return;
    const run: TextRun = small
      ? {
          ...item.run,
          text: capitals,
          size: Math.round((item.run.size ?? 16) * SMALL_CAPS_SCALE),
        }
      : { ...item.run, text: text.slice(from, to) };
    if (small) {
      if (features) run.features = features;
      else delete run.features;
    }
    const piece = { ...item, run, start: item.start + from, length: to - from };
    pieces.push(expands ? { ...piece, expands } : piece);
    from = to;
    capitals = '';
    expands = false;
  };
  let any = false;
  for (let at = 0; at < text.length;) {
    const ch = String.fromCodePoint(text.codePointAt(at)!);
    const upper = ch.toUpperCase();
    // everything, for `all-small-caps`: its spaces are small too
    // a mark goes with the letter it is on, whose capital an accented one
    // may be
    const becomes: boolean =
      at > 0 && /\p{M}/u.test(ch)
        ? small
        : (all || upper !== ch) && (expand || upper.length === ch.length);
    if (becomes !== small) {
      cut(at);
      small = becomes;
    }
    if (becomes) {
      if (upper.length === ch.length) capitals += upper;
      else {
        capitals += ch;
        expands = true;
      }
      any = true;
    }
    at += ch.length;
  }
  cut(text.length);
  return any ? pieces : null;
}

/**
 * Synthesized small capitals with each letter whose capital is more
 * characters than it has written out as those: a `ß` is SS, and an `ﬃ` is
 * FFI, each a letter of its own to `letter-spacing` (CSS Fonts 4, 6.2; WPT's
 * css-fonts/small-caps-letter-spacing). The characters past the first are at
 * no place of the document's, as a hyphen `hyphenated` put in is, so this is
 * done with it, after every pass that cuts a run by its offsets. New items,
 * where any has such a letter, and the same ones where none does.
 */
function writeOutCapitals(items: Item[]): Item[] {
  if (!items.some((item) => isText(item) && item.expands)) return items;
  return items.map((item) => {
    if (!isText(item) || !item.expands) return item;
    const put = new Set(item.hyphens);
    const added: number[] = [];
    let text = '';
    let at = 0;
    for (const ch of item.run.text) {
      const upper = put.has(at) ? ch : ch.toUpperCase();
      for (let n = ch.length; n < upper.length; n += 1) {
        added.push(text.length + n);
      }
      if (put.has(at)) added.push(text.length);
      text += upper;
      at += ch.length;
    }
    return {
      ...item,
      run: { ...item.run, text },
      length: text.length,
      hyphens: added,
    };
  });
}

/**
 * The characters a vertical line sets upright (CSS Writing Modes 4, 5.1):
 * every one under `text-orientation: upright`, a space among them where its
 * face says how long one is down a line (`spaceDown`), and under `mixed`
 * those whose orientation is upright (`uprightInMixed`); none in a
 * `sideways-*` mode or under `sideways`, whose glyphs the frame's turn sets
 * on their sides. Each is a run of its own, with a mark or a joiner after
 * it, spaced out to an em, which is how far a vertical line advances over
 * an upright glyph — a Latin letter is narrower than that, and set upright
 * at its own advance its neighbours' glyphs would overlap it. The spacing
 * has a hair more in it, so that no run of a horizontal line is ever the
 * same run (`TextLayoutCache`). The glyph each is drawn from, upright, is
 * laid out once for its face and character (`setUpright`).
 */
function uprightItems(
  items: Item[],
  fonts: FontsLike,
  /** The block container's writing mode, which its lines are set in: an
   *  inline box's own does not apply (CSS Writing Modes 4, 2.1), so a
   *  `vertical-lr` span in a `sideways-lr` block is set sideways. */
  mode: ComputedStyle['writingMode'],
): void {
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind !== 'text' || item.control) continue;
    const style = item.box.style;
    if (
      mode === 'horizontal-tb' ||
      mode === 'sideways-rl' ||
      mode === 'sideways-lr'
    ) {
      continue;
    }
    const combine = style.textCombineUpright;
    if (combine === 'all' && item.run.text) {
      items[i] = combinedItem(item, fonts, fontOf(style));
      continue;
    }
    const digits =
      combine === 'none' ? null : digitPieces(item, Number(combine.slice(7)));
    if (digits) {
      const out: Item[] = [];
      for (const piece of digits) {
        if (piece.combined) {
          out.push(combinedItem(piece.item, fonts, fontOf(style)));
        } else {
          out.push(...(orientedPieces(piece.item, fonts) ?? [piece.item]));
        }
      }
      items.splice(i, 1, ...out);
      i += out.length - 1;
      continue;
    }
    const pieces = orientedPieces(item, fonts);
    if (!pieces) continue;
    items.splice(i, 1, ...pieces);
    i += pieces.length - 1;
  }
}

/** A text item of a vertical line cut where `text-orientation` sets its
 *  characters upright, or null where it sets none (`uprightPieces`). */
function orientedPieces(
  item: Extract<Item, { kind: 'text' }>,
  fonts: FontsLike,
): Extract<Item, { kind: 'text' }>[] | null {
  const style = item.box.style;
  if (style.textOrientation === 'sideways') return null;
  return uprightPieces(
    item,
    style.textOrientation === 'upright',
    fonts,
    fontOf(style),
  );
}

/**
 * A text item under `text-combine-upright: digits <n>` cut at the runs of
 * ASCII digits it combines (CSS Writing Modes 4, 9.1): each run of no more
 * than `n` of them, the rest left to be set as any text is. A run of more
 * digits than that is not combined at all, nor any of it: `123` under
 * `digits 2` is three digits down the line. Null where it combines none.
 */
function digitPieces(
  item: Extract<Item, { kind: 'text' }>,
  most: number,
): { item: Extract<Item, { kind: 'text' }>; combined: boolean }[] | null {
  const text = item.run.text;
  const pieces: { item: Extract<Item, { kind: 'text' }>; combined: boolean }[] =
    [];
  let from = 0;
  const cut = (to: number, combined: boolean): void => {
    if (to === from) return;
    const run: TextRun = { ...item.run, text: text.slice(from, to) };
    pieces.push({
      item: { ...item, run, start: item.start + from, length: to - from },
      combined,
    });
    from = to;
  };
  let any = false;
  for (const match of text.matchAll(/[0-9]+/g)) {
    if (match[0].length > most) continue;
    cut(match.index, false);
    cut(match.index + match[0].length, true);
    any = true;
  }
  cut(text.length, false);
  return any ? pieces : null;
}

/**
 * A run `text-combine-upright` combines (CSS Writing Modes 4, 9.1): one
 * upright cell of an em, as an upright character is, its text laid out
 * across the page in it, a composition no line breaks inside. Text wider
 * than an em is compressed first by the face's own narrower forms, half,
 * third and quarter widths (`hwid`, `twid`, `qwid`), the first that fits,
 * as Chrome and Firefox compress it (9.1.1); what no form fits is set
 * smaller, since ntk draws no glyph scaled across. `letter-spacing` does
 * not apply inside it.
 */
function combinedItem(
  item: Extract<Item, { kind: 'text' }>,
  fonts: FontsLike,
  face: Face,
): Extract<Item, { kind: 'text' }> {
  // a composition is one cell, which no line ends in or breaks inside, so
  // a space in it neither hangs nor is a place to break: held as a no-break
  // space, an em along the line as the rest is (CSS Writing Modes 4, 9.1.1;
  // WPT's tcy-white-space-processing-003). And so is a line feed that white
  // space keeps, which breaks no line in it (WPT's
  // text-combine-upright-break-inside-001a)
  // — but white space that collapses goes at either end of it, as at a line's
  // (WPT's tcy-white-space-processing-001)
  const text = item.run.text.replace(/[ \n]/g, '\u00a0');
  const shown = /^pre(?:-wrap)?$/.test(item.box.style.whiteSpace)
    ? text
    : item.run.text
        .replace(/^[ \n]+(?=[^ \n])|[ \n]+$/g, '')
        .replace(/[ \n]/g, '\u00a0');
  const em = item.run.size ?? 16;
  let units = 0;
  for (const ch of text) if (!clings(ch.codePointAt(0)!)) units += 1;
  // the cell is an em along the line however wide the text is: spaced
  // apart, or together, by what is left, and again by what the engine's
  // spacing came to past an em, which it rounds. Its hair is taken off,
  // as an upright character's is, since a line's part is rounded up to a
  // 64th of a pixel (`PARAGRAPH_FIT`), and an em and a hair would come to
  // a 64th more than the em an upright glyph takes
  const per = Math.max(1, units);
  const plain: TextRun = { ...item.run, text };
  const width = (spacing: number) =>
    fonts.layout([{ ...plain, letterSpacing: spacing }], face, {}).width;
  let spacing = (em - width(0)) / per;
  spacing += (em - width(spacing)) / per;
  const run: TextRun = {
    ...plain,
    letterSpacing: spacing - HAIR,
    nowrap: item.box,
  };
  setUpright(
    run,
    combinedGlyph(fonts, item.run, shown || text, combinedBidi(item.box)),
  );
  return { ...item, run };
}

/**
 * The bidi controls around a combined text, opening and closing, and the
 * direction it is laid out in: those `unicode-bidi` stands for on the
 * inline boxes it is in that combine it, as a horizontal line would have
 * them around it (`bidiControls`), outermost first. They are items of the
 * line, before and after the text's, so the glyph laid out from the text
 * alone would set `21` under `direction: rtl; unicode-bidi: bidi-override`
 * as it is written, where it reads `12`.
 */
function combinedBidi(box: Box): CombinedBidi {
  let open = '';
  let close = '';
  for (
    let at: Box | null = box;
    at && (at.kind === 'text' || at.kind === 'inline');
    at = at.parent
  ) {
    if (at.kind !== 'inline' || at.style.textCombineUpright === 'none') {
      continue;
    }
    const controls =
      at.style.unicodeBidi === 'normal' ? null : bidiControls(at.style, false);
    if (!controls) continue;
    open = controls[0] + open;
    close += controls[1];
  }
  return { open, close, direction: box.style.direction };
}

interface CombinedBidi {
  open: string;
  close: string;
  direction: ComputedStyle['direction'];
}

/** A combined text laid out across the page as it is drawn, in the
 *  first of the face's width forms it fits an em in. Kept per face and
 *  text, as an upright character's glyph is. */
function combinedGlyph(
  fonts: FontsLike,
  run: TextRun,
  text: string,
  bidi: CombinedBidi,
): TextLayoutLike {
  let kept = COMBINED.get(fonts);
  if (!kept) COMBINED.set(fonts, (kept = new Map()));
  const { open, close, direction } = bidi;
  const key = `${glyphKey(run)}|${direction}|${open}${text}${close}`;
  const cached = kept.get(key);
  if (cached) return cached;
  const em = run.size ?? 16;
  const face = glyphFace(run);
  const set = (
    features: Record<string, number>,
    size = run.size,
    chars = text,
  ) =>
    fonts.layout(
      [
        {
          ...face,
          size,
          text: open + chars + close,
          features: { ...run.features, ...features },
        },
      ],
      { ...face, size },
      { direction },
    );
  const fits = (layout: TextLayoutLike) => layout.width <= em + 0.5;
  const compress = (chars: string): TextLayoutLike | null => {
    for (const form of [null, 'hwid', 'twid', 'qwid']) {
      const tried = set(form ? { [form]: 1 } : {}, run.size, chars);
      if (fits(tried)) return tried;
    }
    return null;
  };
  // and full-width forms as the half-width ones they stand for, whose
  // narrower forms a face has (9.1.1's "full-width" glyphs)
  const half = text.replace(/[\uff01-\uff5e]/g, (c) =>
    String.fromCharCode(c.charCodeAt(0) - 0xfee0),
  );
  const glyph =
    compress(text) ??
    (half !== text ? compress(half) : null) ??
    set({}, (em * em) / set({}).width);
  kept.set(key, glyph);
  return glyph;
}

const COMBINED = new WeakMap<FontsLike, Map<string, TextLayoutLike>>();

/**
 * A list item's marker as `text-combine-upright: all` sets it in a vertical
 * item (CSS Writing Modes 4, 9.1): its text, the space it ends in among it,
 * one upright cell of an em, as a combined text of a line is
 * (`combinedItem`). An outside marker is laid out apart from the item's
 * lines (`layoutMarker`), and inside one is an item of them already.
 */
export function combinedMarkerRun(
  run: TextRun,
  box: Box,
  fonts: FontsLike,
  style: ComputedStyle,
): TextRun {
  const text = run.text;
  return combinedItem(
    { kind: 'text', run, box, length: text.length, start: 0 },
    fonts,
    fontOf(style),
  ).run;
}

/** Whether a code point goes with the character before it: a combining
 *  mark, a variation selector, a joiner or what it joins, a skin tone. */
function clings(cp: number): boolean {
  return (
    (cp >= 0x300 && cp <= 0x36f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    cp === 0x3099 ||
    cp === 0x309a ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xfe20 && cp <= 0xfe2f) ||
    cp === 0x200d ||
    (cp >= 0x1f3fb && cp <= 0x1f3ff) ||
    (cp >= 0xe0100 && cp <= 0xe01ef)
  );
}

/** A run each character of which stands upright, as `uprightPieces` cuts a
 *  text item, for one that is in no paragraph. */
function uprightRuns(run: DocumentRun, fonts: FontsLike): TextRun[] | null {
  const item = { kind: 'text', run, start: 0, length: run.text.length };
  return (
    uprightPieces(
      item as Extract<Item, { kind: 'text' }>,
      true,
      fonts,
      run as Face,
    )?.map((piece) => piece.run) ?? null
  );
}

/** A text item cut where its characters stand upright, each upright one a
 *  piece of its own spaced to an em, or null where none does. */
function uprightPieces(
  item: Extract<Item, { kind: 'text' }>,
  all: boolean,
  fonts: FontsLike,
  face: Face,
): Extract<Item, { kind: 'text' }>[] | null {
  const text = item.run.text;
  const pieces: Extract<Item, { kind: 'text' }>[] = [];
  const em = item.run.size ?? 16;
  const own = item.run.letterSpacing ?? 0;
  let from = 0;
  let any = false;
  let spaces: boolean | null = null;
  /** Whether the face says how long a space is down a line, which a browser
   *  steps it by, and draws what glyph it has for one: most have none, and
   *  a space is as long there as across. */
  const spaceDown = (): boolean =>
    (spaces ??= cellLengthOf(cellGlyph(fonts, item.run, ' ')) !== null);
  const piece = (to: number, upright: boolean): void => {
    if (to === from) return;
    const chars = text.slice(from, to);
    let run: TextRun = { ...item.run, text: chars };
    if (upright) {
      const advance = advanceOf(fonts, face, chars);
      // a punctuation its face sets at half an em down a line (`vhal`,
      // which `text-spacing-trim` asks for), by as much as the face's
      // `halt` takes off across one, since the engine reads no vertical
      // advance; its glyph moved over to the half it keeps
      const trim = item.run.features?.vhal
        ? advance - haltedAdvanceOf(fonts, face, chars)
        : 0;
      // the cell's length is this spacing's alone: a face's alternate
      // advance is not asked for down it as well as across
      const features = withoutAlternates(item.run.features);
      const glyphRun =
        features === item.run.features ? item.run : { ...item.run, features };
      const glyph = cellGlyph(fonts, glyphRun, chars);
      // as long down the line as the face's vertical advance for it, which
      // its `vmtx` says, and an em where it has none (CSS Writing Modes 4,
      // 5.1), and a hair under, which the line's rounding of each run's
      // part up to a 64th (`PARAGRAPH_FIT`) brings to the length: a hair
      // over came to a 64th more, and a line as long as four ems held three
      const cell = cellLengthOf(glyph) ?? em;
      run = {
        ...run,
        features,
        letterSpacing: own + cell - advance - trim - HAIR,
      };
      const shift = trim ? (trim / 2) * uprightSide(chars) : 0;
      setUpright(run, glyph, shift);
    }
    pieces.push({ ...item, run, start: item.start + from, length: to - from });
    from = to;
  };
  // a soft hyphen, which is nothing until a line breaks at it, and then its
  // hyphen, a cell a character: `hyphenate-character`'s, or the engine's own
  // choice, which it makes for the run the word ends in
  const softHyphen = (to: number): void => {
    const styled: DocumentRun = item.run;
    const shown = styled.hyphen ?? hyphenOf(fonts, styled);
    const run: DocumentRun = { ...styled, text: '\u00ad' };
    const glyphs = Array.from(shown, (ch) => uprightGlyph(fonts, item.run, ch));
    if (glyphs.length) {
      const length = glyphs.reduce((n, g) => n + (cellLengthOf(g) ?? em), 0);
      const room = length - advanceOf(fonts, face, shown);
      run.hyphen = shown;
      run.letterSpacing = own + room / glyphs.length - HAIR;
      setHyphenGlyphs(run, glyphs);
    }
    pieces.push({ ...item, run, start: item.start + from, length: to - from });
    from = to;
  };
  for (let at = 0; at < text.length;) {
    const cp = text.codePointAt(at)!;
    const upright = all
      ? !SPACE_LIKE.test(text[at]) ||
        cp === 0x3000 ||
        ((cp === 0x20 || cp === 0xa0) && spaceDown())
      : uprightInMixed(cp);
    let end = at + (cp > 0xffff ? 2 : 1);
    if (!upright) {
      at = end;
      continue;
    }
    if (all && cp === 0xad) {
      piece(at, false);
      softHyphen(end);
      any = true;
      at = end;
      continue;
    }
    // what clings to it goes with it, and after a joiner, what it joins
    while (end < text.length) {
      const next = text.codePointAt(end)!;
      if (!clings(next)) break;
      end += next > 0xffff ? 2 : 1;
      if (next === 0x200d && end < text.length) {
        const joined = text.codePointAt(end)!;
        end += joined > 0xffff ? 2 : 1;
      }
    }
    piece(at, false);
    piece(end, true);
    any = true;
    at = end;
  }
  piece(text.length, false);
  return any ? pieces : null;
}

/** The hyphen a line that breaks at a soft one ends in where the page names
 *  none, as the engine picks it: U+2010 where the run's font has it, and a
 *  hyphen-minus where it does not. */
function hyphenOf(fonts: FontsLike, run: TextRun): string {
  const face = fonts.match(run.family ?? 'sans-serif', run as never) as {
    hasGlyph?(point: number): boolean;
  } | null;
  return face?.hasGlyph?.(0x2010) ? '\u2010' : '-';
}

/** White space, which a vertical line sets as it is in any orientation. */
const SPACE_LIKE = /[\s\u200b\u2028]/;

/**
 * How far down a vertical line a character set upright advances: the
 * vertical advances of the glyphs its `vert` layout came to, which the
 * face's `vmtx` table says, as Blink and Gecko step an upright glyph by
 * them (WPT's text-combine-upright-line-breaking-rules-001, whose face sets
 * every character upright as one glyph a quarter of an em long). Null where
 * a face has no table, or the engine hands over no glyphs or no file, and
 * an upright cell is an em.
 */
function cellLengthOf(glyph: TextLayoutLike): number | null {
  let kept = VERTICAL_ADVANCES.get(glyph);
  if (kept !== undefined) return kept;
  kept = null;
  let total = 0;
  let read = false;
  for (const line of glyph.lines) {
    for (const placed of line.runs) {
      const run = placed.run as unknown as {
        font?: unknown;
        size?: number;
        glyphs?: readonly { id: number }[];
      };
      const units = unitsPerEmOf(run.font);
      if (!run.glyphs || !run.size || !units) {
        VERTICAL_ADVANCES.set(glyph, null);
        return null;
      }
      for (const g of run.glyphs) {
        const advance = verticalAdvanceOf(run.font, g.id);
        if (advance === null) {
          VERTICAL_ADVANCES.set(glyph, null);
          return null;
        }
        total += (advance * run.size) / units;
        read = true;
      }
    }
  }
  if (read && total > 0) kept = total;
  VERTICAL_ADVANCES.set(glyph, kept);
  return kept;
}

const VERTICAL_ADVANCES = new WeakMap<TextLayoutLike, number | null>();

/** What a glyph laid out apart from its line takes of the run it stands in:
 *  all that says which face it is set in, how, and in what colour. Its
 *  features are the caller's to say, over these. */
function glyphFace(run: DocumentRun): Omit<DocumentRun, 'text' | 'features'> {
  const face: Omit<DocumentRun, 'text' | 'features'> = {
    family: run.family,
    size: run.size,
    weight: run.weight,
    style: run.style,
    color: run.color,
  };
  if (run.stretch !== undefined) face.stretch = run.stretch;
  if (run.slant !== undefined) face.slant = run.slant;
  if (run.angle !== undefined) face.angle = run.angle;
  if (run.opticalSizing !== undefined) face.opticalSizing = run.opticalSizing;
  if (run.synthesizesBold !== undefined) {
    face.synthesizesBold = run.synthesizesBold;
  }
  if (run.variations !== undefined) face.variations = run.variations;
  if (run.language !== undefined) face.language = run.language;
  return face;
}

/** What two such glyphs of one text are alike by: `glyphFace`, and the
 *  features. */
function glyphKey(run: DocumentRun): string {
  const listed = (values: Readonly<Record<string, number>> | undefined) =>
    values
      ? Object.keys(values)
          .sort()
          .map((tag) => `${tag}=${values[tag]}`)
          .join()
      : '';
  return [
    run.family,
    run.size,
    run.weight,
    run.style,
    run.color,
    run.stretch,
    run.slant,
    run.angle,
    run.opticalSizing,
    run.synthesizesBold,
    run.language,
    listed(run.variations),
    listed(run.features as Readonly<Record<string, number>> | undefined),
  ].join('|');
}

/** A character laid out alone, in a run's face, to be drawn upright: with
 *  the face's vertical forms (`vert`), which put a full stop in the top
 *  right of its cell and turn a bracket, but where the page's own
 *  `font-feature-settings` says otherwise of them — off, or which of a
 *  face's alternates. Kept per face and character. */
function uprightGlyph(
  fonts: FontsLike,
  run: TextRun,
  text: string,
): TextLayoutLike {
  let kept = GLYPHS.get(fonts);
  if (!kept) GLYPHS.set(fonts, (kept = new Map()));
  const key = `${glyphKey(run)}|${text}`;
  let glyph = kept.get(key);
  if (!glyph) {
    const face = glyphFace(run);
    glyph = fonts.layout(
      [{ ...face, text, features: { vert: 1, ...run.features } }],
      face,
      {},
    );
    kept.set(key, glyph);
  }
  return glyph;
}

/** What an upright cell of `chars` is drawn from. A layout hangs a space it
 *  ends on and draws no glyph of it, so a space is laid out with a character
 *  after it, which is left out — and not as a no-break one, whose glyph is
 *  another, with no vertical form (WPT's text-orientation-upright-vrl-100). */
function cellGlyph(
  fonts: FontsLike,
  run: TextRun,
  chars: string,
): TextLayoutLike {
  if (chars !== ' ') return uprightGlyph(fonts, run, chars);
  const laid = uprightGlyph(fonts, run, ' !');
  let space = SPACE_GLYPHS.get(laid);
  if (!space) SPACE_GLYPHS.set(laid, (space = firstGlyphOf(laid)));
  return space;
}

const SPACE_GLYPHS = new WeakMap<TextLayoutLike, TextLayoutLike>();

/** A layout with its first glyph alone, or as it is where its engine hands
 *  over no glyphs. */
function firstGlyphOf(laid: TextLayoutLike): TextLayoutLike {
  const [line] = laid.lines;
  const placed = line?.runs[0] as
    { start: number; run?: { glyphs?: readonly { ax: number }[] } } | undefined;
  const glyph = placed?.run?.glyphs?.[0];
  if (!placed || !glyph) return laid;
  const width = glyph.ax;
  const first = {
    ...placed,
    width,
    end: placed.start + 1,
    run: { ...placed.run, glyphs: [glyph], width },
  };
  return Object.create(laid, {
    width: { value: width },
    lines: { value: [{ ...line, width, runs: [first] }] },
  }) as TextLayoutLike;
}

const GLYPHS = new WeakMap<FontsLike, Map<string, TextLayoutLike>>();

/** Features without the small capitals a synthesis stands in for, one
 *  object for each set, as `featuresOf` keeps them. */
function withoutCaps(
  features: Readonly<Record<string, number>>,
): Readonly<Record<string, number>> | null {
  let kept = WITHOUT_CAPS.get(features);
  if (kept === undefined) {
    const out: Record<string, number> = {};
    for (const [tag, value] of Object.entries(features)) {
      if (tag !== 'smcp' && tag !== 'c2sc') out[tag] = value;
    }
    kept = Object.keys(out).length ? out : null;
    WITHOUT_CAPS.set(features, kept);
  }
  return kept;
}

const WITHOUT_CAPS = new WeakMap<
  Readonly<Record<string, number>>,
  Readonly<Record<string, number>> | null
>();

/**
 * Whether a run's face has small capitals of its own — and capitals to
 * small capitals, for `all-small-caps`. Where the engine hands over the
 * file of the list's first available face (ntk's), its GSUB table is asked
 * whether it lists the feature at all, as Blink and Gecko ask the primary
 * font (`OpenTypeCapsSupport`): a face that has the feature is never made
 * small capitals for, whatever it substitutes for a given letter.
 * FontWithFancyFeatures maps no lower-case letter under its `smcp`, a face
 * whose small capitals are as wide as its lower case comes out the same
 * width either way, and fontkit applies no `smcp` of Exo's, and each had
 * small capitals made up from its capitals over its own. Where the engine
 * hands over no file — CoreText's and DirectWrite's faces — the alphabet set
 * with the feature and without it is compared, which comes out another
 * width where it has them. Kept per face.
 */
export function hasSmallCaps(
  fonts: FontsLike,
  run: Pick<TextRun, 'family' | 'weight' | 'style'>,
  all: boolean,
): boolean {
  let known = SMALL_CAPS.get(fonts);
  if (!known) SMALL_CAPS.set(fonts, (known = new Map()));
  const key = `${run.family}|${run.weight}|${run.style}|${all}`;
  let has = known.get(key);
  if (has === undefined) {
    const face = {
      family: run.family,
      weight: run.weight,
      style: run.style,
      size: 16,
    };
    const set = (text: string, features: Record<string, number> | null) =>
      fonts.layout(
        [{ text, ...face, ...(features ? { features } : null) }],
        face,
        {},
      );
    // the first available font's: a face that covers no lower case
    // (gsubtest-lookup3) sets the alphabet in a fallback face
    let primary: unknown = null;
    try {
      primary = fonts.match(run.family ?? '', face);
    } catch {
      primary = null;
    }
    const differs = (text: string, tag: string): boolean =>
      gsubLists(primary, tag) ??
      Math.abs(set(text, { [tag]: 1 }).width - set(text, null).width) > 0.01;
    const lower = 'abcdefghijklmnopqrstuvwxyz';
    has = differs(lower, 'smcp');
    if (has && all) has = differs(lower.toUpperCase(), 'c2sc');
    known.set(key, has);
  }
  return has;
}

const SMALL_CAPS = new WeakMap<FontsLike, Map<string, boolean>>();

/** Whether a face's file lists an OpenType substitution feature in its
 *  GSUB table, under any script; null where the engine hands over no file
 *  to read, as CoreText's and DirectWrite's faces hand over none. */
export function gsubLists(face: unknown, tag: string): boolean | null {
  const file = (face as { fk?: unknown } | null | undefined)?.fk as
    | { GSUB?: { featureList?: readonly { tag?: unknown }[] } | null }
    | undefined;
  if (!file) return null;
  const list = file.GSUB?.featureList;
  if (!Array.isArray(list)) return false;
  return list.some((feature) => feature?.tag === tag);
}

/**
 * The OpenType features a style's text is shaped with: the `font-variant`
 * longhands' and `font-kerning`'s, then `font-feature-settings`, which has
 * the last word (CSS Fonts 3, 7.2). One object for each set of them, kept,
 * because a run's fields are compared by identity — a new object a pass
 * would find no layout the last pass made.
 */
export function featuresOf(
  style: ComputedStyle,
  /** Its `font-variant-numeric`, where that is not the style's own: a
   *  marker's with no rule of its own (`MARKER_NUMERIC`). */
  numeric: string = style.fontVariantNumeric,
): Readonly<Record<string, number>> | null {
  const {
    fontKerning: kerning,
    fontVariantLigatures: ligatures,
    fontVariantCaps: caps,
    fontVariantPosition: position,
    fontFeatureSettings: settings,
    fontVariantEastAsian: eastAsian,
    fontAlternateFeatures: alternates,
  } = style;
  if (
    !kerning &&
    !ligatures &&
    !numeric &&
    !caps &&
    !position &&
    !settings &&
    !eastAsian &&
    !alternates
  ) {
    return null;
  }
  // letters spaced apart take no optional ligature, over what
  // `font-variant-ligatures` asks and under `font-feature-settings` (CSS
  // Fonts 4, 6.12; CSS Text 3, 8.2)
  const spaced = !!ligatures && !!style.letterSpacing;
  const key = `${kerning}|${ligatures}|${numeric}|${caps}|${position}|${eastAsian}|${alternates}|${settings}|${spaced}`;
  let features = FEATURES.get(key);
  if (!features) {
    const out: Record<string, number> = {};
    const parts = [
      kerning,
      ligatures,
      numeric,
      caps,
      position,
      eastAsian,
      alternates,
      settings,
    ];
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (!part) continue;
      for (const pair of part.split(',')) {
        const at = pair.indexOf('=');
        const tag = pair.slice(0, at);
        // `ligatures` is the second part
        out[tag] =
          spaced && i === 1 && OPTIONAL_LIGATURES.has(tag)
            ? 0
            : Number(pair.slice(at + 1));
      }
    }
    features = Object.freeze(out);
    FEATURES.set(key, features);
  }
  return features;
}

const FEATURES = new Map<string, Readonly<Record<string, number>>>();

/** The ligatures a reader can do without, which letter spacing turns off
 *  (CSS Text 3, 8.2): `rlig` and the joining forms stay. */
export const OPTIONAL_LIGATURES: ReadonlySet<string> = new Set([
  'liga',
  'clig',
  'dlig',
  'hlig',
]);

/** The OpenType language system a style's text is shaped in (CSS Fonts 4,
 *  6.13): the tag `font-language-override` names, padded to four as a font
 *  writes its tags, else the system of the language of the element it is
 *  in, or null for none. */
function languageSystemOf(
  style: ComputedStyle,
  el: Element | null,
): string | null {
  const override = style.fontUnsaidText['font-language-override'];
  if (override !== undefined) {
    return (JSON.parse(override) as string).padEnd(4, ' ');
  }
  return el ? openTypeLanguage(languageOf(el)) : null;
}

/** A run of `text` in `style`: its face, its ink and its rules. Every
 *  paint field of a run of the document's text is this function's, which
 *  is what lets a pointer move re-ink a paragraph without laying it out
 *  again (`HtmlViewNode._hoverInPlace`). */
export function runFor(
  text: string,
  style: ComputedStyle,
  /** The element the text is in, whose language `auto` marks go by. */
  el: Element | null = null,
): DocumentRun {
  const run: DocumentRun = {
    text,
    family: style.fontFamily,
    size: style.textSize,
    weight: style.fontWeight,
    style: style.fontStyle === 'normal' ? 'normal' : 'italic',
    // in every run, so that the runs have one shape (`shapeApart`)
    stretch: style.fontStretch,
    // the glyphs' fill, which `-webkit-text-fill-color` sets apart from
    // `color` — the decorations keep `color`
    color:
      style.textFillColor === null
        ? style.color
        : inkColor(style.textFillColor, style.color),
    // set here, and made true later for an inline box's text (`collect`):
    // added to a run after it was made, it gave the runs of a document two
    // shapes where the layout cache compares them, and a pass over 600 KB
    // took 3 ms longer finding every paragraph's layout again
    shapeApart: false,
  };
  if (style.letterSpacing) run.letterSpacing = style.letterSpacing;
  // set only where it says something, which few runs' styles do
  if (style.fontStyle !== 'normal') {
    const slant = slantOf(style);
    if (slant !== 'italic') run.slant = slant as 'oblique' | 'italic-only';
    if (slant === 'oblique' && style.fontStyleAngle !== null) {
      run.angle = style.fontStyleAngle;
    }
  }
  // set only where there are marks, which few runs have
  if (style.passiveInherited['text-emphasis-style']) {
    const emphasis = emphasisOf(style, el);
    if (emphasis) run.emphasis = emphasis;
  }
  // and only where a sheet names the hyphen
  const hyphen = style.passiveInherited['hyphenate-character'];
  if (hyphen !== undefined && hyphen !== 'auto') {
    run.hyphen = JSON.parse(hyphen) as string;
  }
  const features = featuresOf(style);
  if (features) run.features = features;
  // and the axes the page set, one object a value, as the engine compares
  // them (`axes.ts` puts them over what a face of the document's is set at)
  if (style.fontVariationSettings) {
    run.variations = style.fontVariationSettings;
  }
  // and where the size is to set no optical size (CSS Fonts 4, 4.6)
  if (style.fontUnsaidText['font-optical-sizing'] === 'none') {
    run.opticalSizing = 'none';
  }
  // and where no bold is made of a face that has none (CSS Fonts 4, 7.6)
  if (style.passiveInherited['font-synthesis-weight'] === 'none') {
    run.synthesizesBold = false;
  }
  if (style.fontPalette) run.palette = style.fontPalette;
  // and the language system the font shapes it in
  const language = languageSystemOf(style, el);
  if (language) run.language = language;
  // and the metric `font-size-adjust` holds every face of the list to,
  // where it says one an em is not in each (`axes.ts`)
  const adjust = style.fontSizeAdjust;
  if (adjust && adjust.metric !== 'ic-height') run.adjustBy = adjust.metric;
  // and how its emoji are shown
  const emoji = style.fontUnsaidText['font-variant-emoji'];
  if (emoji) run.emoji = emoji as DocumentRun['emoji'];
  // Hidden text keeps its place on the line and draws nothing, rules
  // included, and the text of a visible element inside it is its own run
  // (CSS 2.1 11.2): drawn in no ink, it is laid out as it was. So is text
  // whose face is inside its block period (`WebFonts.map`)
  if (
    style.visibility !== 'visible' ||
    style.fontFamily.endsWith(HIDDEN_FAMILY)
  ) {
    run.color = 'transparent';
    return run;
  }
  // A background is not the run's: the inline box it belongs to paints it,
  // behind every fragment of the box — nested elements' text included — and
  // out to its padding (`paintInlineBoxes`).
  // the element's own decorations and the ones propagated to it, in the
  // colours of the elements that set them (`decorate`)
  ruleRun(run, style);
  return run;
}

/**
 * A vertical run's underline and overline on the sides of the line
 * `text-underline-position` puts them (CSS Text Decoration 3, 2.4): an
 * underline goes on the line's right where it says `right`, or says neither
 * side in Japanese, Korean or Mongolian, whose underline is set on the
 * right, and an overline then goes on the side it leaves. Only where the
 * line's typography is vertical: set sideways, its underline is under it.
 * The right is a vertical line's over side, so the underline is drawn where
 * an overline is and the overline where an underline is: the frame draws
 * both from the line's under and over sides (WPT's
 * text-underline-position-vertical, -vertical-ja and -auto-001). Read from
 * the element that set each, as `decorate` takes them.
 */
function sideRules(run: TextRun, text: Box, fonts: FontsLike): void {
  const setter = (line: string): Box | null => {
    let at: Box | null = text.parent;
    while (at && !at.style.textDecorationLine.split(' ').includes(line)) {
      at = at.parent;
    }
    return at;
  };
  const decorating = setter(run.underline ? 'underline' : 'overline');
  if (!decorating) return;
  const said = passiveValue(
    decorating.style.passiveInherited,
    'text-underline-position',
  );
  let right = said.includes('right');
  if (!right && !said.includes('left')) {
    let el: Box | null = decorating;
    while (el && !el.el) el = el.parent;
    right = !!el?.el && /^(?:ja|ko|mn)(?:-|$)/i.test(languageOf(el.el));
  }
  if (!right) return;
  const { underline, underlineStyle, underlineThickness, overline } = run;
  const { overlineStyle, overlineThickness } = run;
  delete run.underline;
  delete run.underlineStyle;
  delete run.underlineThickness;
  delete run.underlineOffset;
  delete run.overline;
  delete run.overlineStyle;
  delete run.overlineThickness;
  delete run.overlineAscent;
  if (underline) {
    run.overline = underline;
    run.overlineStyle = underlineStyle;
    run.overlineThickness = underlineThickness;
    // as far from the text as `text-underline-offset` says, on this side
    // as on the other
    const at = setter('underline');
    if (at) {
      run.overlineAscent =
        faceExtent(fonts, at.style).ascent + (at.style.underlineOffset ?? 0);
    }
  }
  if (overline) {
    run.underline = overline;
    run.underlineStyle = overlineStyle;
    // where an underline on this side is (`underlineFromFont`)
    const at = setter('overline');
    const { descent } = faceExtent(fonts, (at ?? text).style);
    placeUnderline(run, overlineThickness ?? 1, Math.round(descent) + 1);
  }
}

/**
 * Where a run's overline is: on the ascent of the face of the element that
 * set it (CSS Text Decoration 3, 2.1), the nearest around the text that
 * names one, as `decorate` takes it. A smaller font inside that element
 * does not move it, any more than `vertical-align` does, which `ruleDrop`
 * takes back in paint; a run left without it is overlined on its own
 * face's ascent. An element further out that overlines the text too draws
 * its own (`paintTextRules`), from the ascent noted for it here.
 */
function overlineOn(run: TextRun, text: Box, fonts: FontsLike): void {
  for (const at of decoratingBoxes(text)) {
    if (!at.style.textDecorationLine.includes('overline')) continue;
    const { ascent } = faceExtent(fonts, at.style);
    OVERLINE_ASCENTS.set(at.style, ascent);
    run.overlineAscent = ascent;
  }
}

/** The ascent each overline is drawn on, by the style of the element that
 *  set it: paint has no font engine to ask. */
export const OVERLINE_ASCENTS = new WeakMap<ComputedStyle, number>();

/**
 * The elements whose decorations a box's text is drawn with, the outermost
 * first: each around it that sets a line, up to a box that takes none from
 * above (`decorate`), through blocks, which do. A text box shares its
 * element's style, so the walk starts above it.
 */
export function decoratingBoxes(box: Box): Box[] {
  const out: Box[] = [];
  for (let at = box.kind === 'text' ? box.parent : box; at; at = at.parent) {
    const style = at.style;
    if (style.textDecorationLine !== 'none') out.push(at);
    if (undecorated(style)) break;
  }
  return out.reverse();
}

/** A run's underline in the band `band` thick, its top `top` under the
 *  baseline (`ruleRun`). */
function placeUnderline(run: TextRun, band: number, top: number): void {
  if (run.underlineStyle === 'dotted' || run.underlineStyle === 'dashed') {
    // dots and dashes are a stroke along the band's middle, its width the
    // nearest whole pixel to the band's: 1.6 is two, where a solid rule's
    // is the one pixel it fills
    const width = Math.round(band);
    run.underlineThickness = width;
    run.underlineOffset =
      top + Math.floor(Math.max(band / 2, 0.5)) - Math.floor(width / 2);
  } else {
    run.underlineThickness = Math.floor(band);
    run.underlineOffset = top;
  }
}

/** Whether a `text-underline-position` puts an underline under the content
 *  area: `under`, and `auto` in an `upright` vertical line. */
const underneath = (said: string, upright: boolean): boolean =>
  said.includes('under') || (upright && !said.includes('from-font'));

/** A run's underline as `style` has it, under a content area that ends
 *  `descent` under the baseline: `text-underline-offset` from there, and
 *  `auto` a pixel clear of it. */
export function underlineUnder(
  run: TextRun,
  style: ComputedStyle,
  descent: number,
): void {
  placeUnderline(
    run,
    style.underlineThickness ?? autoThickness(style),
    Math.round(descent + (style.underlineOffset ?? 1)),
  );
}

/** How far under its baseline the content area of an element ends, by its
 *  style, where its underline goes under that and another element inside it
 *  underlines the text too: paint draws the outer one (`rulesOf`). */
export const UNDERLINE_DESCENTS = new WeakMap<ComputedStyle, number>();

/** How far under its baseline the content area of a text box ends, where an
 *  underline of it goes under that: what a highlight's is placed by
 *  (`highlightRuled`). */
export const UNDER_DESCENTS = new WeakMap<Box, number>();

/**
 * A run's underline where the element that set it takes it from its font
 * (CSS Text Decoration 4, 2.7 and 2.4): `text-underline-position:
 * from-font` puts the band's top where the face's `post` table says, as
 * far under the baseline, `text-underline-offset` after it, and
 * `text-decoration-thickness: from-font` makes it as thick as the table
 * says, on whole pixels as a length is. Neither engine reports a face's
 * underline, so it is read off the file an ntk face carries (fontkit's),
 * of the face the element's own first family comes to; a face that reads
 * out no file keeps `ruleRun`'s place and thickness (WPT's
 * text-decoration-thickness-fixed and its kin). `under` puts it under the
 * element's content area instead, `text-underline-offset` from there and
 * `auto` a pixel clear of it, and so does `auto` on a vertical line, whose
 * letters stand on no baseline (`upright`): half its thickness from the
 * alphabetic one, a thick rule was drawn over the text's edge.
 */
function underlineFromFont(
  run: TextRun,
  text: Box,
  fonts: FontsLike,
  upright: boolean,
): void {
  let at: Box | null = text.parent;
  while (at && !at.style.textDecorationLine.split(' ').includes('underline')) {
    at = at.parent;
  }
  if (!at) return;
  const style = at.style;
  // the elements around it that underline this text as well
  if (at.parent?.style.underline) {
    for (const outer of decoratingBoxes(at.parent)) {
      if (!outer.style.textDecorationLine.includes('underline')) continue;
      const theirs = outer.style.passiveInherited;
      if (
        underneath(passiveValue(theirs, 'text-underline-position'), upright)
      ) {
        const { descent } = faceExtent(fonts, outer.style);
        UNDERLINE_DESCENTS.set(outer.style, descent);
      }
    }
  }
  const said = passiveValue(style.passiveInherited, 'text-underline-position');
  const position = said.includes('from-font');
  if (underneath(said, upright)) {
    underlineUnder(run, style, faceExtent(fonts, style).descent);
    return;
  }
  const thick =
    style.textDecorationThickness === null &&
    style.textDecorationThicknessPct === THICKNESS_FROM_FONT;
  if (!position && !thick) return;
  let file: { unitsPerEm?: number; post?: Record<string, unknown> } | undefined;
  let face: unknown;
  try {
    face = fonts.match(style.fontFamily, {
      size: style.textSize,
      weight: style.fontWeight,
      style: style.fontStyle,
    });
    file = (face as { fk?: typeof file }).fk;
  } catch {
    return;
  }
  const em = file?.unitsPerEm;
  const post = file?.post;
  if (!(typeof em === 'number' && em > 0) || !post) return;
  const scale = style.textSize / em;
  // a variable face's at the axis values its text is set at, which MVAR
  // moves its default instance's by (`metricDeltaOf`)
  const axes = style.fontVariationSettings;
  const moved = (value: unknown, tag: string): unknown =>
    typeof value === 'number' && axes
      ? value + metricDeltaOf(face, tag, axes)
      : value;
  const fromPosition = moved(post.underlinePosition, 'undo');
  const fromThickness = moved(post.underlineThickness, 'unds');
  const band = thick
    ? typeof fromThickness === 'number'
      ? Math.max(1, Math.round(fromThickness * scale))
      : (style.underlineThickness ?? autoThickness(style))
    : (style.underlineThickness ?? autoThickness(style));
  let top: number;
  if (position && typeof fromPosition === 'number') {
    top = Math.round(-fromPosition * scale + (style.underlineOffset ?? 0));
  } else {
    top =
      style.underlineOffset === null
        ? Math.max(1, Math.ceil(band / 2))
        : Math.round(style.underlineOffset);
  }
  placeUnderline(run, band, top);
}

/** A rule's `auto` thickness, as the text it is drawn under has it: a
 *  tenth of its font size, a pixel at the least (`usedThickness`). */
function autoThickness(style: ComputedStyle): number {
  return Math.max(1, style.fontSize / 10);
}

/** A run's rules, as `style` draws its text with them: an underline and a
 *  line through, each with its colour, style, thickness and place. A
 *  custom highlight's lines are drawn from them too, over the text it
 *  lights (`paintHighlightRules`). */
export function ruleRun(run: TextRun, style: ComputedStyle): void {
  if (style.underline) {
    run.underline = style.underline;
    run.underlineStyle = ruleStyle(style.underlineStyle);
    // The band the rule is drawn in: as thick as the box that set it made
    // it (`usedThickness`), or for `auto` as this text's font has it
    // (`autoThickness`), and as far under the baseline as that box said.
    // `auto` leaves how far to the user agent, at or under the baseline
    // (CSS Text Decoration 4, 2.7 and 2.8), and it is half the rule's
    // thickness, a pixel at the least — Blink's gap, which keeps a thick
    // rule as clear of its letters as a thin one. A length is from the
    // baseline itself.
    const band = style.underlineThickness ?? autoThickness(style);
    const top =
      style.underlineOffset === null
        ? Math.max(1, Math.ceil(band / 2))
        : Math.round(style.underlineOffset);
    placeUnderline(run, band, top);
  }
  if (style.lineThrough) {
    run.strike = style.lineThrough;
    run.strikeStyle = ruleStyle(style.lineThroughStyle);
    // as thick as the box that set it made it, on whole pixels as the
    // underline's is: a solid rule fills the ones it covers, and dots and
    // dashes are the nearest whole pixel wide. Where it is drawn is each
    // run's own face's to say (`paintRunRules`).
    const band = style.lineThroughThickness ?? autoThickness(style);
    run.strikeThickness =
      run.strikeStyle === 'dotted' || run.strikeStyle === 'dashed'
        ? Math.round(band)
        : Math.floor(band);
  }
  if (style.overline) {
    run.overline = style.overline;
    run.overlineStyle = ruleStyle(style.overlineStyle);
    // as thick as the box that set it made it, on whole pixels as the
    // line through's is; where it is drawn is each run's face's to say
    const band = style.overlineThickness ?? autoThickness(style);
    run.overlineThickness =
      run.overlineStyle === 'dotted' || run.overlineStyle === 'dashed'
        ? Math.round(band)
        : Math.floor(band);
  }
}

/**
 * A run `runFor` just made, faded by the inline boxes around its text
 * (`textFade`): its glyphs' colour and its rules', with their alpha
 * multiplied. An inline box under full opacity is a group to fade (CSS
 * Color 4, 3.2), but its text is drawn in its paragraph's one glyph batch,
 * which no context fades a part of, so the fade goes into the colours its
 * runs are set in. That is the group's fade wherever a glyph or a rule
 * does not fall on another one. A run under no such box is the one
 * `runFor` made: nothing a layout is found by changes for it.
 */
export function fadeRun(run: TextRun, fade: number): TextRun {
  if (!(fade < 1)) return run;
  if (run.color !== undefined) run.color = fadeColor(run.color, fade);
  if (run.underline) run.underline = fadeColor(run.underline, fade);
  if (run.strike) run.strike = fadeColor(run.strike, fade);
  if (run.overline) run.overline = fadeColor(run.overline, fade);
  return run;
}

/** A CSS rule style as richtext names it. CSS's five and SGR 4's five are
 *  the same set under two names; richtext speaks SGR's, so `solid` is
 *  `single` and `wavy` is `curly`. The other three are spelled identically. */
function ruleStyle(
  style: ComputedStyle['underlineStyle'],
): NonNullable<TextRun['underlineStyle']> {
  return style === 'wavy' ? 'curly' : style === 'solid' ? 'single' : style;
}

/**
 * Maps a code-unit offset in text handed to `TextLayout` back to its offset
 * in the document index. The two differ because a layout covers one segment
 * of the stream while the document index covers all of it.
 */
class SpanMap {
  private _laid: number[] = [];
  private _doc: number[] = [];
  private _boxes: (Box | null)[] = [];
  /** Where the laid-out text has a unit that is no text of the document's:
   *  a spacer, a bidi control. */
  private _gaps: number[] | null = null;
  laidOut = 0;
  /** The build of subtrees that last moved it (`shiftDocument`). */
  private _shiftedIn = 0;

  add(
    documentStart: number,
    length: number,
    box: Box | null = null,
    /** No text of the document's, though a box's: a bidi control a
     *  level's layout is wrapped in (`levelPieces`), which answers for
     *  the element around it. */
    gap = box === null,
  ): void {
    this._laid.push(this.laidOut);
    this._doc.push(documentStart);
    this._boxes.push(box);
    if (gap) {
      this._gaps ??= [];
      for (let i = 0; i < length; i += 1) this._gaps.push(this.laidOut + i);
    }
    this.laidOut += length;
  }

  /** A text item's part of the laid-out text, from `from` to `to` in its
   *  run, less the soft hyphens in it that are none of the document's
   *  (`hyphenated`). Answers where in the document it ends. */
  addText(
    item: Extract<Item, { kind: 'text' }>,
    from = 0,
    to = item.run.text.length,
  ): number {
    const box = item.control ? null : item.box;
    let doc = item.start + from;
    let at = from;
    for (const hyphen of item.hyphens ?? NO_HYPHENS) {
      if (hyphen < from) {
        doc -= 1;
        continue;
      }
      if (hyphen >= to) break;
      if (hyphen > at) this.add(doc, hyphen - at, box);
      doc += hyphen - at;
      this.add(doc, 1, null);
      at = hyphen + 1;
    }
    if (to > at) this.add(doc, to - at, box);
    return doc + to - at;
  }

  /** Give a line's text the gaps in its part of the laid-out text, where
   *  it has any. Set after the text is made rather than spread into it: a
   *  spread in an object literal costs every line that has none. */
  giveGaps(text: LineText, start: number, end: number): void {
    if (!this._gaps) return;
    const gaps = this._gaps.filter((at) => at >= start && at < end);
    if (gaps.length) text.gaps = gaps;
  }

  /** Whether an offset in the laid-out text is no text of the
   *  document's: a spacer, a bidi control. */
  isGap(offset: number): boolean {
    const gaps = this._gaps;
    if (!gaps) return false;
    let lo = 0;
    let hi = gaps.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (gaps[mid] < offset) lo = mid + 1;
      else hi = mid;
    }
    return gaps[lo] === offset;
  }

  /** The text box whose text an offset in the laid-out text is. */
  boxAt(offset: number): Box | null {
    const i = this._entryAt(offset);
    return i < 0 ? null : this._boxes[i];
  }

  documentAt(offset: number): number {
    const i = this._entryAt(offset);
    return i < 0 ? 0 : this._doc[i] + (offset - this._laid[i]);
  }

  shiftDocument(by: number, pass: number): void {
    // once a pass, however many lines' texts share it
    if (this._shiftedIn === pass) return;
    this._shiftedIn = pass;
    const doc = this._doc;
    for (let i = 0; i < doc.length; i += 1) doc[i] += by;
  }

  /** The entry an offset falls in, or -1 when there are none. */
  private _entryAt(offset: number): number {
    const laid = this._laid;
    if (!laid.length) return -1;
    let lo = 0;
    let hi = laid.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (laid[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
}

interface Segment {
  runs: TextRun[];
  spans: SpanMap;
  nextIndex: number;
}

/** The maximal run of text items from `(index, offset)` to the next atomic. */
function segmentFrom(items: Item[], index: number, offset: number): Segment {
  const runs: TextRun[] = [];
  const spans = new SpanMap();
  let i = index;
  let skip = offset;
  for (; i < items.length; i += 1) {
    const item = items[i];
    if (item.kind !== 'text') break;
    const text = skip > 0 ? item.run.text.slice(skip) : item.run.text;
    if (text) {
      spans.addText(item, skip);
      runs.push(skip > 0 ? { ...item.run, text } : item.run);
    }
    skip = 0;
  }
  return { runs, spans, nextIndex: i };
}

/** A text a line may break after where its block wraps: one that ends in
 *  white space, which a no-break space a `nowrap` element holds is not. */
const BREAKS_AFTER = /[ \t\n\u2028]$/;

/** Move `(index, offset)` forward by `consumed` code units of text. */
function advance(
  items: Item[],
  index: number,
  offset: number,
  consumed: number,
): { index: number; offset: number } {
  let i = index;
  let skip = offset;
  let left = consumed;
  while (i < items.length) {
    const item = items[i];
    if (item.kind !== 'text') break;
    const remaining = item.length - skip;
    if (left < remaining) return { index: i, offset: skip + left };
    left -= remaining;
    skip = 0;
    i += 1;
  }
  return { index: i, offset: 0 };
}

/**
 * One space's advance in a run's style, measured as the difference between
 * `x x` and `xx` — ntk strips a lone trailing space from a line, so it
 * cannot be measured directly — plus the run's letter spacing, which a
 * space takes as every other character does. Cached per font manager per
 * face; the measurement itself hits ntk's shaping memo.
 */
const SPACE_ADVANCE = new WeakMap<FontsLike, Map<string, number>>();

export function spaceAdvance(fonts: FontsLike, run: DocumentRun): number {
  let cache = SPACE_ADVANCE.get(fonts);
  if (!cache) {
    cache = new Map();
    SPACE_ADVANCE.set(fonts, cache);
  }
  const spacing = run.letterSpacing ?? 0;
  const key = `${run.family}|${run.size}|${run.weight}|${run.style}|${run.stretch}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit + spacing;
  const style = {
    family: run.family,
    size: run.size,
    weight: run.weight,
    style: run.style,
    stretch: run.stretch,
  };
  const measure = (text: string): number =>
    fonts.layout([{ ...style, text }], style, {}).lines[0]?.width ?? 0;
  const advance = Math.max(0, measure('x x') - measure('xx'));
  if (cache.size > 64) cache.clear();
  cache.set(key, advance);
  return advance + spacing;
}

/** Whether the runs' joined text has a forced break just before a
 *  code-unit offset — a line's end, which an engine counts the break in. */
function breakBefore(
  runs: TextRun[],
  offset: number,
  /** a line separator too, which ends a line and no paragraph */
  separated = false,
): boolean {
  let at = 0;
  for (const run of runs) {
    const next = at + run.text.length;
    if (offset - 1 < next) {
      const c = run.text.charCodeAt(offset - 1 - at);
      return c === 10 || (separated && c === 0x2028);
    }
    at = next;
  }
  return false;
}

/**
 * The white space a text engine strips from a line's end, as a pattern for
 * the end of a run: spaces and tabs, and the no-break space too where the
 * engine strips that — ntk to 8.12.9 and CoreText through @windowkit/appkit
 * 0.15.0 do, where CSS measures it (sidorares/ntk#395, windowkit/appkit#83).
 * Asked of the engine once per font manager, because what the line adds back
 * has to be what the engine took: added back after an engine that kept it, a
 * no-break space before an image counted twice.
 */
const HUNG = new WeakMap<FontsLike, RegExp>();

export function hungSpaces(fonts: FontsLike, run: TextRun): RegExp {
  let hung = HUNG.get(fonts);
  if (!hung) {
    const style = { family: run.family, size: run.size };
    const width = (text: string): number =>
      fonts.layout([{ ...style, text }], style, {}).lines[0]?.width ?? 0;
    hung = width('x\u00A0') > width('x') ? /[ \t]+$/ : /[ \t\u00A0]+$/;
    HUNG.set(fonts, hung);
  }
  return hung;
}

/** Where each run starts in their joined text. */
function runStarts(runs: TextRun[]): number[] {
  const starts: number[] = [];
  let at = 0;
  for (const run of runs) {
    starts.push(at);
    at += run.text.length;
  }
  return starts;
}

/** The run a code-unit offset in the runs' joined text falls in. */
function runIndexAt(starts: number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * The spaces `pre-wrap` keeps that a line ends on (CSS Text 3, 4.1.3), in
 * logical order and each with its advance, and whether a forced break
 * follows them. An engine strips a line's trailing white space, which is
 * right for the collapsible spaces CSS removes there, and wrong for these.
 */
function keptAtEnd(
  natural: TextLayoutLike['lines'][number],
  runs: TextRun[],
  starts: number[],
  spans: LineText['spans'],
  fonts: FontsLike,
): { found: HungSpace[] | null; forced: boolean } {
  const boxAt = spans.boxAt;
  if (!boxAt || !runs.length) return { found: null, forced: false };
  const charAt = (offset: number): number => {
    const k = runIndexAt(starts, offset);
    return runs[k].text.charCodeAt(offset - starts[k]);
  };
  let end = natural.end;
  let forced = false;
  if (end > natural.start && charAt(end - 1) === 10) {
    forced = true;
    end -= 1;
  }
  let found: HungSpace[] | null = null;
  let kept = false;
  for (let at = end - 1; at >= natural.start; at -= 1) {
    const c = charAt(at);
    if (isControl(c)) continue;
    if (c !== 0x20) break;
    // a collapsible space after the last kept one is removed (4.1.3), and
    // one before a kept one hangs with it; an ideographic space is kept
    // whatever the white space (`hangIdeographic`)
    const run = runs[runIndexAt(starts, at)];
    const keeps =
      (run as IdeographicRun).ideographic !== undefined ||
      boxAt.call(spans, at)?.style.whiteSpace === 'pre-wrap';
    if (!keeps && !kept) continue;
    kept = true;
    (found ??= []).push({ at, x: 0, width: spaceAdvance(fonts, run) });
  }
  found?.reverse();
  return { found, forced };
}

type HungSpace = NonNullable<LineText['hung']>[number];

/**
 * The spaces `pre-wrap` keeps that a text's line ends on, which the engine
 * hung (`keptAtEnd`): past the line's end, to its left where the layout
 * reads right to left, and their inline box's, whose background and border
 * cover them, as a browser draws them. Noted on the text (`LineText.hung`),
 * and the room they take before a forced break answered, with whether one
 * follows them.
 */
function hangPreserved(
  text: LineText,
  runs: TextRun[],
  starts: number[],
  fonts: FontsLike,
  rtl: boolean,
): { total: number; forced: boolean } {
  const natural = text.layout.lines[text.layoutLine];
  if (!natural) return { total: 0, forced: false };
  const { found, forced } = keptAtEnd(natural, runs, starts, text.spans, fonts);
  if (!found) return { total: 0, forced };
  text.hung = found;
  placeHung(text, rtl);
  // `pre-wrap`'s own take what room there is before a forced break, and
  // whatever is before them with them; where white space collapses one that
  // ends the line hangs all the same, with any kept ones before it
  const last = text.spans.boxAt?.(found[found.length - 1].at);
  let total = 0;
  if (last?.style.whiteSpace === 'pre-wrap') {
    for (const space of found) total += space.width;
  }
  return { total, forced };
}

const NOTHING_HUNG = { total: 0, forced: false };

/** Put a text's hung spaces beside its line's end, logical order outward:
 *  to the right of its glyphs, or to their left. */
function placeHung(text: LineText, left: boolean): void {
  const natural = text.layout.lines[text.layoutLine];
  if (!text.hung || !natural) return;
  let x = left ? natural.x : natural.x + natural.width;
  for (const space of text.hung) {
    if (left) x -= space.width;
    space.x = x;
    if (!left) x += space.width;
  }
}

/**
 * The runs of a layout with the spaces `pre-wrap` keeps before a forced
 * break held where they fit (`keptAtEnd`) — a kept newline, or the block's
 * end after the last line where `ends` — or null where none are. They hang
 * there only where they do not fit (CSS Text 3, 4.1.3), so they take room,
 * which the engine gives them when they are handed over as no-break
 * spaces, as `pre`'s are (`heldText`): it measures them, and aligns the
 * line with them. Laid out again, the lines break where they did, since
 * the spaces fit where they are. A line of a layout cannot be moved over
 * for them afterwards: its lines are drawn in one draw, from one place.
 */
function holdAtBreaks(
  layout: TextLayoutLike,
  runs: TextRun[],
  spans: SpanMap,
  fonts: FontsLike,
  width: number,
  ends: boolean,
): TextRun[] | null {
  const starts = runStarts(runs);
  let held: number[] | null = null;
  const lines = layout.lines;
  for (let i = 0; i < lines.length; i += 1) {
    const natural = lines[i];
    const { found, forced } = keptAtEnd(natural, runs, starts, spans, fonts);
    if (!found || !(forced || (ends && i === lines.length - 1))) continue;
    let free = width - natural.width;
    for (const space of found) {
      // only what `pre-wrap` keeps: white space that collapses, and the
      // ideographic spaces in it, hang unconditionally
      if (spans.boxAt(space.at)?.style.whiteSpace !== 'pre-wrap') continue;
      if (space.width > free + 0.01) break;
      free -= space.width;
      (held ??= []).push(space.at);
    }
  }
  if (!held) return null;
  held.sort((a, b) => a - b);
  return replacedAt(runs, starts, held, '\u00a0');
}

/** The runs with the code unit at each of `offsets` — ascending, in their
 *  joined text — made `char`: as long, so every offset holds. */
function replacedAt(
  runs: TextRun[],
  starts: number[],
  offsets: number[],
  char: string,
): TextRun[] {
  const out = runs.slice();
  let next = 0;
  for (let k = 0; k < runs.length && next < offsets.length; k += 1) {
    const start = starts[k];
    const end = start + runs[k].text.length;
    if (offsets[next] >= end) continue;
    const chars = runs[k].text.split('');
    while (next < offsets.length && offsets[next] < end) {
      chars[offsets[next] - start] = char;
      next += 1;
    }
    out[k] = { ...runs[k], text: chars.join('') };
  }
  return out;
}

/** The spaces `pre-wrap` keeps that the lines one layout made hung at
 *  their ends (`hangPreserved`), noted on each line's text. */
function hangLines(
  lines: LineBox[],
  from: number,
  runs: TextRun[],
  fonts: FontsLike,
  rtl: boolean,
): void {
  let starts: number[] | null = null;
  for (let i = from; i < lines.length; i += 1) {
    const text = lines[i].texts[0];
    if (!text) continue;
    starts ??= runStarts(runs);
    hangPreserved(text, runs, starts, fonts, rtl);
  }
}

/**
 * A clamped paragraph with an ellipsis at the end of its last line (CSS
 * Overflow 4, 4.2): its text up to where that line breaks in the room the
 * ellipsis leaves it — at a soft wrap opportunity, so the words that do
 * not fit beside the ellipsis go to the lines the clamp hides, and inside
 * a word only where the line has no other — and the ellipsis after it, in
 * the block's own style. The engine's own ellipsis cuts inside the last
 * word, as `text-overflow` does, and so does `-webkit-line-clamp`'s
 * (`legacy`): Chrome, Firefox and WebKit all cut its last line a character
 * short of the ellipsis, where the soft wrap left "deliver…" for their
 * "deliver cle…" under every card of a blog index Tailwind's `line-clamp-2`
 * clamps.
 */
function ellipsized(
  fonts: FontsLike,
  items: readonly Extract<Item, { kind: 'text' }>[],
  runs: TextRun[],
  base: Record<string, unknown>,
  options: Parameters<FontsLike['layout']>[2],
  layout: TextLayoutLike,
  width: number,
  style: ComputedStyle,
  legacy = false,
): { layout: TextLayoutLike; runs: TextRun[]; spans: SpanMap } {
  const mark = runFor(style.blockEllipsisMark, style);
  const markWidth = fonts.layout([mark], base, {}).width;
  const room = width - markWidth;
  const last = layout.lines[layout.lines.length - 1];
  let end = last.end;
  if (last.width > room) {
    // where the line breaks in the room the ellipsis leaves it, at a soft
    // wrap opportunity, and where it has none that fits, its first word as
    // wide as the room, there is one before every character (CSS Overflow
    // 4, 5.4; WPT's `block-ellipsis-043`, and `webkit-line-clamp-036` for
    // the legacy clamp). A line whose first character does not fit is
    // displaced whole, the ellipsis alone on it
    const probe = (): TextLayoutLike['lines'][number] | undefined =>
      fonts.layout(sliceRuns(runs, last.start, last.end), base, {
        ...options,
        maxWidth: Math.max(0, room),
        maxLines: 1,
        overflow: 'clip',
        overflowWrap: 'break-word',
        // the line breaks where the ellipsis leaves it room, whether or not
        // its text wraps (5.4): "This happens even inside text-wrap: pre"
        wrap: true,
      } as Parameters<FontsLike['layout']>[2]).lines[0];
    if (legacy) {
      end = last.start + fitted(fonts, runs, last.start, last.end, room, base);
    } else {
      const fits = probe();
      end =
        last.start + (fits && fits.width <= room + CUT_SLACK ? fits.end : 0);
    }
  }
  // one that breaks at a soft hyphen shows its hyphen before the ellipsis
  // (WPT's `block-ellipsis-028`), where there is room for the two
  const hyphen =
    textAt(runs, end) !== '' &&
    textAt(runs, end - 1) === SOFT_HYPHEN &&
    wraps(style) &&
    fonts.layout(hyphenAt(sliceRuns(runs, last.start, end)), base, {}).width <=
      room + CUT_SLACK;
  // the text to the break, less the white space the line ends in — an
  // empty line is the ellipsis alone, after a forced break: the space
  // before it was a break the engine may not take again, where the
  // ellipsis fits after the line before, which is the line the clamp
  // displaced it from (WPT's `block-ellipsis-016`)
  const displaced = end === last.start && layout.lines.length > 1;
  const line = sliceRuns(
    runs,
    displaced ? layout.lines[layout.lines.length - 2].start : last.start,
    end,
  );
  let trailing = 0;
  for (let i = line.length - 1; i >= 0; i -= 1) {
    const text = line[i].text;
    const trimmed = text.replace(/[ \t\n\r\f]+$/, '').length;
    trailing += text.length - trimmed;
    if (trimmed) break;
  }
  const upTo = sliceRuns(runs, 0, end - trailing);
  const kept = hyphen ? hyphenAt(upTo) : upTo;
  // and the spans to match, the ellipsis no text of the document's
  const spans = new SpanMap();
  let at = items.length ? items[0].start : 0;
  let left = 0;
  for (const run of kept) left += run.text.length;
  for (const item of items) {
    if (left <= 0) break;
    const length = Math.min(item.run.text.length, left);
    at = spans.addText(item, 0, length);
    left -= length;
  }
  // one piece, which breaks at none of its spaces: a block ellipsis wider
  // than its line stays on it, and runs past it for `text-overflow` to cut
  // (WPT's `line-clamp-with-text-overflow-bidi-001`), where it wrapped onto
  // lines the clamp hides. As `holdNoWrap` keeps a `nowrap` element's
  // text: a `nowrap` of its own, and no-break spaces for an engine that
  // reads none
  const whole = {
    ...mark,
    text: mark.text.replace(/ /g, '\u00a0'),
    nowrap: mark,
  };
  const ending = displaced ? { ...whole, text: '\n' + whole.text } : whole;
  spans.add(at, ending.text.length, null);
  CLAMP_ELLIPSES.add(mark);
  kept.push(ending);
  // the ellipsis takes the room its advance leaves, which is what the line
  // was cut to: where the line is fitted as a browser fits it, in items
  // each rounded up to a 64th of a pixel (`fit`), the ellipsis is an item
  // of its own and is given back what its rounding adds, or words and an
  // ellipsis that fill the line between them come out a hair past it, and
  // the last word breaks onto the lines the clamp hides with the ellipsis
  // glued to it (WPT's `block-ellipsis-bidi-002`)
  const rounding = options?.fit
    ? fonts.layout([mark], base, { fit: options.fit }).width - markWidth
    : 0;
  return {
    layout: fonts.layout(
      kept,
      base,
      rounding > 0 && options?.maxWidth !== undefined
        ? { ...options, maxWidth: options.maxWidth + rounding }
        : options,
    ),
    runs: kept,
    spans,
  };
}

const SOFT_HYPHEN = '\u00ad';

/** The code unit at a place in the joined text of runs, or ''. */
function textAt(runs: readonly TextRun[], at: number): string {
  for (const run of runs) {
    if (at < run.text.length) return run.text[at] ?? '';
    at -= run.text.length;
  }
  return '';
}

/** Runs that end in a soft hyphen with the hyphen it stands for there: as
 *  long, so every offset holds. */
function hyphenAt(runs: TextRun[]): TextRun[] {
  return runs.map((run, i) =>
    i === runs.length - 1 ? { ...run, text: `${run.text.slice(0, -1)}-` } : run,
  );
}

/** Whether a line has been cut short a piece at a time (`ellipsizeLines`):
 *  until one has, no layout has an atomic a cut took off a line to put
 *  back on it. */
export const ellipsizes = { any: false };

/** The lines `ellipsizeLines` cut, each wider than it is drawn: what an
 *  intrinsic width reads of them is of what was drawn (`intrinsicWidth`),
 *  as of a line the engine cut. */
export const CUT_LINES = new WeakSet<LineBox>();

/** How far past its room a piece may reach and still be taken to fit: the
 *  rounding a width set in other units comes to. */
const CUT_SLACK = 0.01;

/**
 * `text-overflow: ellipsis` on the lines of a block laid out a piece at a
 * time (CSS Overflow 3, 5.1): a line that runs past the box's end edge
 * ends in an ellipsis inside it, and what does not fit beside the ellipsis
 * is hidden — characters, and atomic inlines whole. The paths that lay a
 * block's text out in one layout have the engine cut it; a line with an
 * image or an inline-block on it is pieces, and was cut by nothing but the
 * box's clip. Gmail's message list ends a preview's line with an emoji
 * `<img>` in it, and the line was clipped mid-word with no ellipsis.
 *
 * The first text that does not fit beside the ellipsis is laid out again
 * cut where the ellipsis starts, and the ellipsis is set after it — after
 * what is before it, where what does not fit is an atomic, which is hidden
 * (`CLAMPED`). All that is drawn after it on the line is hidden too: it is
 * the line as it is drawn that is cut, whatever order bidi put it in. A
 * right-to-left block's lines end at their left, and are cut there
 * (`ellipsizeLine`). Answers the widest line.
 */
function ellipsizeLines(
  lines: LineBox[],
  style: ComputedStyle,
  over: ComputedStyle,
  options: InlineOptions,
  fonts: FontsLike,
  base: Record<string, unknown>,
  lineHeight: number,
  /** How far the box is scrolled along them (`cutScrollOf`). */
  scrolled: number,
): number {
  // what a cut took off a line is back on it, until it is cut again
  const hidden = new Set<Box>();
  if (ellipsizes.any) {
    for (const line of lines) {
      for (const { box } of line.atomics) {
        if (CLAMPED.delete(box)) hidden.add(box);
      }
    }
  }
  const edge = options.width;
  // a clamp's lines are cut as any are, the ellipsis the clamp ends in
  // aside (CSS Overflow 4, 5.3.1): it leaves its line room for itself
  const cuts = linesCut(over, edge);
  const rtl = style.direction === 'rtl';
  let widest = 0;
  // scrolled as far as it goes, which is a whole number of pixels, a line
  // may have a fraction of one left
  const slack = scrolled ? 1 : CUT_SLACK;
  for (const line of lines) {
    // the end of the line box, which a float beside it moves in from the
    // block's (WPT's `text-overflow-006`): its left in a right-to-left
    // block, which a line runs past to the left
    const band = cuts ? bandAt(options, line.y, line.height) : null;
    const end =
      (band ? (rtl ? band.left : band.right) : rtl ? 0 : edge) + scrolled;
    const past = rtl ? line.x < end - slack : line.x + line.width > end + slack;
    if (cuts && past) {
      ellipsizeLine(
        line,
        // the first line's ellipsis is in its `::first-line` colour
        line === lines[0] ? firstLineMarkStyle(style, options) : style,
        over.textOverflowMark,
        end,
        fonts,
        base,
        lineHeight,
      );
    }
    widest = Math.max(widest, line.width);
  }
  // the order of the layers hears of a box this hides that it did not, and
  // one it shows: a row of a mail page cut at each width hides the same icon
  if (ellipsizes.any) {
    for (const line of lines) {
      for (const { box } of line.atomics) {
        if (CLAMPED.has(box) !== hidden.has(box)) layerMarks.moved += 1;
      }
    }
  }
  return widest;
}

/**
 * The lines of one layout a cut left drawing it (`ellipsizeLines`), each
 * laid out on its own. Paint draws a layout once, whole (`paintLinePart`),
 * so where a clamped paragraph's one layout had a line cut a piece at a
 * time, the layout drew the line uncut under it, and the lines the cut
 * left still referred to it.
 */
function detachUncut(
  lines: LineBox[],
  layout: TextLayoutLike,
  style: ComputedStyle,
  fonts: FontsLike,
  base: Record<string, unknown>,
  lineHeight: number,
): void {
  if (!lines.some((line) => CUT_LINES.has(line))) return;
  detachLines(lines, layout, style, fonts, base, lineHeight);
}

/** The lines of one layout each laid out on its own, where they are not
 *  drawn where the layout has them. */
function detachLines(
  lines: LineBox[],
  layout: TextLayoutLike,
  style: ComputedStyle,
  fonts: FontsLike,
  base: Record<string, unknown>,
  lineHeight: number,
): void {
  const runs = LAYOUT_RUNS.get(layout) as TextRun[] | undefined;
  if (!runs?.length) return;
  for (const line of lines) {
    for (const text of line.texts) {
      if (text.layout !== layout) continue;
      const natural = layout.lines[text.layoutLine];
      if (natural) {
        relaidText(
          text,
          runs,
          natural.start,
          natural.end,
          style,
          fonts,
          base,
          lineHeight,
        );
      }
    }
  }
}

/** The style the first line's ellipsis is drawn in: the block's, whose font
 *  it has whatever the line is set in (CSS Overflow 3, 5.1; WPT's
 *  text-overflow-ellipsis-first-line), in the `::first-line` colour, where
 *  the block's is its text's (`firstLineColour`), as Chrome draws it. */
function firstLineMarkStyle(
  style: ComputedStyle,
  options: InlineOptions,
): ComputedStyle {
  if (options.firstLineStyle) {
    return { ...style, color: options.firstLineStyle.style.color };
  }
  const colour = options.firstLine;
  if (!colour || colour.from !== style.color) return style;
  return { ...style, color: colour.color };
}

function ellipsizeLine(
  line: LineBox,
  style: ComputedStyle,
  /** What the ellipsis is drawn as: `textOverflowMark`. */
  markText: string,
  edge: number,
  fonts: FontsLike,
  base: Record<string, unknown>,
  lineHeight: number,
  /** Set the mark at the line's end where the line leaves it room: a
   *  clamp's block ellipsis, which ends its line whether or not it ran
   *  past the box. */
  always = false,
): void {
  const whole = always
    ? null
    : { ...line, texts: line.texts.map((text) => ({ ...text })) };
  // in the paragraph's direction, whatever its own text's first strong
  // letter says (CSS Overflow 4, 4.1)
  const markRuns = [runFor(markText, style)];
  const mark = fonts.layout(markRuns, base, { direction: style.direction });
  const markLine = mark.lines[0];
  if (!markLine) return;
  // A right-to-left line ends at its left, and is walked from its right:
  // the walk below is in coordinates mirrored about 0, where its end is
  // at its right as a left-to-right line's is, and so is `edge`.
  const rtl = style.direction === 'rtl';
  const flip = (x: number) => (rtl ? -x : x);
  const room = flip(edge) - mark.width;
  // the line's texts and atomics in the document's order, each where it
  // starts and ends across the line
  const pieces: { text?: LineText; atomic?: AtomicPlacement }[] = [];
  for (let i = 0, j = 0; i <= line.texts.length; i += 1) {
    for (; j < line.atomics.length && line.atomics[j].before <= i; j += 1) {
      pieces.push({ atomic: line.atomics[j] });
    }
    if (i < line.texts.length) pieces.push({ text: line.texts[i] });
  }
  const across = (piece: (typeof pieces)[number]): [number, number] => {
    if (piece.atomic) {
      const { box, x } = piece.atomic;
      return [x - box.marginLeft, x + box.width + box.marginRight];
    }
    const text = piece.text!;
    const natural = text.layout.lines[text.layoutLine];
    const left = text.drawX + (natural?.x ?? 0);
    return [left, left + (natural?.width ?? 0)];
  };
  const span = (piece: (typeof pieces)[number]): [number, number] => {
    const [left, right] = across(piece);
    return rtl ? [-right, -left] : [left, right];
  };
  // and in the order they are drawn, where bidi drew them in another: `שלום
  // 123` in a left-to-right line has its digits first, and what is cut off
  // its end is the word before them (WPT's `text-overflow-string-005`)
  const written = [...pieces];
  for (let i = 1; i < pieces.length; i += 1) {
    if (span(pieces[i])[0] < span(pieces[i - 1])[0] - CUT_SLACK) {
      const from = new Map(pieces.map((p) => [p, span(p)[0]]));
      pieces.sort((a, b) => from.get(a)! - from.get(b)!);
      break;
    }
  }
  let at = -1;
  let before = flip(rtl ? line.x + line.width : line.x);
  for (let i = 0; i < pieces.length; i += 1) {
    const [, right] = span(pieces[i]);
    if (right > room + CUT_SLACK) {
      at = i;
      break;
    }
    before = Math.max(before, right);
  }
  if (at < 0 && !always) return;
  if (at < 0) at = pieces.length;
  // the text it runs past the room in, as much of it as fits there; and
  // the line's first character, or its first atomic, is clipped rather
  // than ellipsed (5.1), where the ellipsis leaves no room for it
  const crossing = pieces[at]?.text;
  const [left, right] = pieces[at] ? span(pieces[at]) : [before, before];
  // — the document's character, not a block ellipsis's, which holds none
  const first =
    at === 0 && at < pieces.length && !(crossing && startsWithNoBox(crossing));
  if (crossing && (left < room || first)) {
    const end = clipText(
      crossing,
      room - left,
      style,
      fonts,
      base,
      lineHeight,
      first,
      rtl,
    );
    if (end !== null) {
      before = flip(end);
      at += 1;
    }
  } else if (first) {
    before = right;
    at += 1;
  }
  // then the ellipsis, in the block's style and baseline-aligned in its
  // line (5.1), no text of the document's
  let index = line.textStart;
  for (let i = at - 1; i >= 0; i -= 1) {
    const text = pieces[i].text;
    if (text) {
      index = text.textEnd;
      break;
    }
  }
  const spans = new SpanMap();
  spans.add(index, markText.length, null);
  LAYOUT_RUNS.set(mark, markRuns);
  pieces.splice(at, 0, {
    text: {
      layout: mark,
      layoutLine: 0,
      // after what is kept, which is to its left, or in a right-to-left
      // line to its right
      drawX: rtl ? -before - markLine.width - markLine.x : before - markLine.x,
      drawY: line.y + line.baseline - markLine.baseline,
      textStart: index,
      textEnd: index,
      layoutStart: 0,
      spans,
    },
  });
  const end = before + mark.width;
  at += 1;
  // and what comes after it is hidden: its text off the line, and an
  // atomic passed over by paint, as one past a clamp point is
  const texts: LineText[] = [];
  const kept = new Set(pieces.slice(0, at));
  // in the document's order, the ellipsis after them
  for (const piece of [...written, pieces[at - 1]]) {
    const { text, atomic } = piece;
    if (text && kept.has(piece)) {
      texts.push(text);
      kept.delete(piece);
    } else if (atomic && !kept.has(piece)) {
      CLAMPED.add(atomic.box);
      ellipsizes.any = true;
    }
  }
  line.texts = texts;
  if (rtl) {
    const right = line.x + line.width;
    line.x = Math.min(right, -end);
    line.width = right - line.x;
  } else line.width = Math.max(0, end - line.x);
  CUT_LINES.add(line);
  if (whole) CUT_FROM.set(line, { whole, x: line.x, y: line.y });
}

/** What `text-overflow` cut each line from, by the line, with where the line
 *  was left: a line moves with its block after it is cut, and this does
 *  not. */
const CUT_FROM = new WeakMap<
  LineBox,
  { whole: LineBox; x: number; y: number }
>();

/** What lays a line's text out whole again, by the layout an engine cut with
 *  an ellipsis of its own, and whether the line starts at its right. */
const CUT_WHOLE = new WeakMap<
  TextLayoutLike,
  { whole: () => TextLayoutLike; rtl: boolean }
>();

function noteCut(
  layout: TextLayoutLike,
  runs: TextRun[],
  base: Record<string, unknown>,
  options: Parameters<FontsLike['layout']>[2],
  fonts: FontsLike,
): void {
  if (!layout.truncated || CUT_WHOLE.has(layout)) return;
  const { lineHeight, direction, fit } = options ?? {};
  let laid: TextLayoutLike | null = null;
  const whole = () => {
    if (!laid) {
      laid = fonts.layout(runs, base, { lineHeight, direction, fit });
      LAYOUT_RUNS.set(laid, runs);
    }
    return laid;
  };
  CUT_WHOLE.set(layout, { whole, rtl: direction === 'rtl' });
}

/**
 * A line as it was before `text-overflow` cut it, where it is now: what a
 * page measures an inline box on it by, since an ellipsis is how the line is
 * drawn and nothing of how it is laid out (CSS Overflow 3, 5.1). The line
 * itself where nothing cut it.
 */
export function uncutLine(line: LineBox): LineBox {
  const from = CUT_FROM.get(line);
  if (from) {
    const dx = line.x - from.x;
    const dy = line.y - from.y;
    const { whole } = from;
    if (!dx && !dy) return whole;
    return {
      ...whole,
      x: whole.x + dx,
      y: whole.y + dy,
      texts: whole.texts.map((text) => ({
        ...text,
        drawX: text.drawX + dx,
        drawY: text.drawY + dy,
      })),
      atomics: whole.atomics.map((placed) => ({ ...placed })),
    };
  }
  if (line.texts.length !== 1) return line;
  const [text] = line.texts;
  const cut = CUT_WHOLE.get(text.layout);
  if (!cut) return line;
  const layout = cut.whole();
  const natural = layout.lines[0];
  if (!natural) return line;
  // from the side the line starts on, which the cut left where it was
  const x = cut.rtl ? line.x + line.width - natural.width : line.x;
  const textEnd = text.spans.documentAt(natural.end);
  return {
    ...line,
    x,
    width: natural.width,
    textEnd,
    texts: [{ ...text, layout, layoutLine: 0, drawX: x - natural.x, textEnd }],
  };
}

/** Whether a line's text starts with what is no text of the document's, a
 *  block ellipsis a clamp put there (`ellipsized`): its spans name no box. */
function startsWithNoBox(text: LineText): boolean {
  const boxAt = text.spans.boxAt;
  return !!boxAt && boxAt.call(text.spans, text.layoutStart) === null;
}

/**
 * A line's text laid out again cut at `room`, inside a word where it runs
 * past it, as `text-overflow` cuts (`cutOf`): the text takes the layout,
 * and keeps its place on the line and its baseline. Where what is left of
 * it ends on the line, the spaces it ends on included, or null where none
 * of it is left, or its layout's runs are not known.
 */
function clipText(
  text: LineText,
  room: number,
  style: ComputedStyle,
  fonts: FontsLike,
  base: Record<string, unknown>,
  lineHeight: number,
  /** Keep a character at least: the line's first is clipped, not cut. */
  least = false,
  /** Keep the text's right edge where it is, and answer where it ends at
   *  its left: a right-to-left line's end. */
  rtl = false,
): number | null {
  const natural = text.layout.lines[text.layoutLine];
  const runs = LAYOUT_RUNS.get(text.layout);
  if (!natural || !runs?.length) return null;
  if (turns(natural, rtl)) {
    return visualCut(text, room, runs, fonts, base, least, rtl);
  }
  // the line alone, out of a layout that may hold more, to the last
  // character that fits: no engine cuts a line it does not wrap but for
  // an ellipsis of its own, which would be in the last run's style
  const from = natural.start;
  // with the spaces it ends in, which stay before the ellipsis
  const fits =
    fitted(fonts, runs, from, natural.end, room + CUT_SLACK, base, true) ||
    (least ? firstCharacter(runs, from, natural.end) : 0);
  if (!fits) return null;
  return relaidText(
    text,
    runs,
    from,
    from + fits,
    style,
    fonts,
    base,
    lineHeight,
    rtl,
  );
}

/** Whether a run of a laid-out line is right to left. */
function runTurnsRtl(run: TextLayoutLike['lines'][number]['runs'][number]) {
  const shaped = run.run as { level?: number; direction?: string } | undefined;
  if (typeof shaped?.level === 'number') return (shaped.level & 1) === 1;
  return shaped?.direction === 'rtl';
}

/** Whether a laid-out line holds runs of the other direction than its
 *  own: drawn in another order than its text is in. */
function turns(line: TextLayoutLike['lines'][number], rtl: boolean): boolean {
  return line.runs.some((run) => runTurnsRtl(run) !== rtl);
}

/**
 * A line's text cut where it is drawn (CSS Overflow 3, 5.1): `text-overflow`
 * hides the grapheme clusters at the line's end edge as the line is drawn,
 * whatever their order in the text, so a line that turns keeps letters from
 * the middle of its text and loses ones from its end. What it keeps is not
 * one piece of the text, so the layout stays whole and is drawn clipped to
 * what is kept (`LineText.shown`). Where what is kept ends on the line, at
 * its left where `rtl`, or null where nothing of it is.
 */
function visualCut(
  text: LineText,
  room: number,
  runs: TextRun[],
  fonts: FontsLike,
  base: Record<string, unknown>,
  least: boolean,
  rtl: boolean,
): number | null {
  const natural = text.layout.lines[text.layoutLine];
  const left = text.drawX + natural.x;
  const width = natural.width;
  // the room from the line's left, where a right-to-left line keeps what
  // is right of `limit`
  const limit = rtl ? width - room : room;
  const all = runs.map((run) => run.text).join('');
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  // the places across the line where a grapheme cluster starts or ends:
  // each run's edges, and in the run the limit falls in, the two of its
  // clusters' either side of the limit (a prefix of its text is at its
  // left, or at its right where it runs right to left), found by halving
  const edges = [0, width];
  for (const run of natural.runs) {
    edges.push(run.x, run.x + run.width);
    if (run.x >= limit || run.x + run.width <= limit) continue;
    const back = runTurnsRtl(run);
    const ends: number[] = [];
    let at = run.start;
    for (const { segment } of graphemes.segment(
      all.slice(run.start, run.end),
    )) {
      at += segment.length;
      if (at < run.end) ends.push(at);
    }
    const across = (end: number): number => {
      // with the white space it ends in, which an engine leaves out of a
      // line's width
      const laid = fonts.layout(sliceRuns(runs, run.start, end), base, {});
      const w = laid.lines[0]?.advance ?? laid.width;
      return back ? run.x + run.width - w : run.x + w;
    };
    // the first prefix whose edge is past the limit, going the run's way
    let lo = 0;
    let hi = ends.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const x = across(ends[mid]);
      if (back ? x < limit : x > limit) hi = mid;
      else lo = mid + 1;
    }
    if (lo > 0) edges.push(across(ends[lo - 1]));
    if (lo < ends.length) edges.push(across(ends[lo]));
  }
  edges.sort((a, b) => a - b);
  let cut: number | undefined;
  if (rtl) {
    cut = edges.find((x) => x >= limit - CUT_SLACK);
    if ((cut === undefined || cut >= width) && least) {
      cut = edges.filter((x) => x < width).pop();
    }
    if (cut === undefined || cut >= width) return null;
  } else {
    cut = edges.filter((x) => x <= limit + CUT_SLACK).pop();
    if ((cut === undefined || cut <= 0) && least) {
      cut = edges.find((x) => x > 0);
    }
    if (cut === undefined || cut <= 0) return null;
  }
  // from the line's own left, which moves with it, and which a layout of
  // the line on its own keeps (`detachUncut`)
  text.shown = rtl ? [cut, width] : [0, cut];
  // with the marks over what is hidden, which a clip along the line would
  // cut in two
  const marks = EMPHASIS_MARKS.get(text);
  if (marks) {
    const [from, to] = text.shown;
    EMPHASIS_MARKS.set(
      text,
      marks.filter((mark) => {
        const middle = mark.x + mark.layout.width / 2 - natural.x;
        return middle > from && middle < to;
      }),
    );
  }
  delete text.hung;
  delete text.trail;
  delete text.trailRun;
  return left + cut;
}

/**
 * A line's text laid out again on its own, from `from` to `to` of its
 * layout's runs: the text takes the layout, and keeps its place on the line
 * and its baseline. Where what is left of it ends on the line, the spaces
 * it ends on included, or null where the layout has no line.
 */
function relaidText(
  text: LineText,
  runs: TextRun[],
  from: number,
  to: number,
  style: ComputedStyle,
  fonts: FontsLike,
  base: Record<string, unknown>,
  lineHeight: number,
  /** Keep its right edge, and answer where it ends at its left. */
  rtl = false,
): number | null {
  const natural = text.layout.lines[text.layoutLine];
  const kept = sliceRuns(runs, from, to);
  const laid = fonts.layout(kept, base, {
    lineHeight,
    align: 'left',
    direction: style.direction,
    fit: PARAGRAPH_FIT,
  });
  const line = laid.lines[0];
  if (!line) return null;
  LAYOUT_RUNS.set(laid, kept);
  const left = text.drawX + natural.x;
  const right = left + natural.width;
  const baseline = text.drawY + natural.baseline;
  text.layout = laid;
  text.layoutLine = 0;
  text.drawX = rtl ? right - line.x - line.width : left - line.x;
  text.drawY = baseline - line.baseline;
  if (from) {
    text.layoutStart -= from;
    text.spans = shiftedSpans(text.spans, from);
    if (text.gaps) text.gaps = text.gaps.map((g) => g - from);
  }
  text.textEnd = text.spans.documentAt(line.end);
  // the marks over what is left, and none over what is cut (WPT's
  // `text-overflow-string-004`)
  if (EMPHASIS_MARKS.delete(text)) placeMarks(fonts, text);
  // what hung past its end is past the cut
  delete text.hung;
  delete text.trail;
  delete text.trailRun;
  // a space it was cut after stands before the ellipsis, as it does in a
  // browser: "will …", not "will…"
  return rtl
    ? right - (line.advance ?? line.width)
    : left + (line.advance ?? line.width);
}

/** A layout's span map read from `by` code units into the text it maps:
 *  what a layout of the rest of that text from there is mapped with. */
function shiftedSpans(spans: LineText['spans'], by: number): LineText['spans'] {
  const boxAt = spans.boxAt;
  const shift = spans.shiftDocument;
  return {
    documentAt: (offset) => spans.documentAt(offset + by),
    ...(boxAt && { boxAt: (offset: number) => boxAt.call(spans, offset + by) }),
    ...(shift && {
      shiftDocument: (moved: number, pass: number) =>
        shift.call(spans, moved, pass),
    }),
  };
}

/** How much of the runs' text from `from` to `to`, in code units, fits in
 *  `room` set on one line: the longest prefix that does, ending between
 *  two grapheme clusters. With `spaces`, the white space a prefix ends in counts,
 *  as it does where it stays before an ellipsis (`clipText`). */
function fitted(
  fonts: FontsLike,
  runs: readonly TextRun[],
  from: number,
  to: number,
  room: number,
  base: Record<string, unknown>,
  spaces = false,
): number {
  const text = runs
    .map((run) => run.text)
    .join('')
    .slice(from, to);
  // whole grapheme clusters, never part of one (CSS Overflow 3, 5.1)
  const ends: number[] = [];
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  for (const { index, segment } of graphemes.segment(text)) {
    ends.push(index + segment.length);
  }
  let lo = 0;
  let hi = ends.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const laid = fonts.layout(
      sliceRuns(runs, from, from + ends[mid - 1]),
      base,
      {},
    );
    const width = spaces ? (laid.lines[0]?.advance ?? laid.width) : laid.width;
    if (width <= room) lo = mid;
    else hi = mid - 1;
  }
  return lo ? ends[lo - 1] : 0;
}

/** How many code units the first grapheme of the runs' text from `from`
 *  is, short of `to`: what the first character of a line comes to. */
function firstCharacter(
  runs: readonly TextRun[],
  from: number,
  to: number,
): number {
  const text = runs
    .map((run) => run.text)
    .join('')
    .slice(from, to);
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const first = graphemes.segment(text)[Symbol.iterator]().next();
  return first.done ? 0 : first.value.segment.length;
}

/** The runs' text from one code-unit offset into their joined text to
 *  another, each piece in its own run's style. */
function sliceRuns(
  runs: readonly TextRun[],
  from: number,
  to: number,
): TextRun[] {
  const out: TextRun[] = [];
  let at = 0;
  for (const run of runs) {
    const next = at + run.text.length;
    if (next > from && at < to) {
      const lo = Math.max(0, from - at);
      const hi = Math.min(run.text.length, to - at);
      out.push(
        lo === 0 && hi === run.text.length ? run : slicedRun(run, lo, hi),
      );
    }
    at = next;
    if (at >= to) break;
  }
  return out;
}

/** A run's text from one code unit to another, and its text as written
 *  with it where it has one. */
function slicedRun(run: TextRun, from: number, to: number): TextRun {
  const written = (run as DocumentRun).asWritten;
  return written === undefined
    ? { ...run, text: run.text.slice(from, to) }
    : ({
        ...run,
        text: run.text.slice(from, to),
        asWritten: written.slice(from, to),
      } as DocumentRun);
}

/** Whether anything but whitespace lies past a code-unit offset into the
 *  runs' joined text — "did `maxLines` drop content", for a layout that
 *  does not say. */
function inkBeyond(runs: TextRun[], offset: number): boolean {
  let at = 0;
  for (const run of runs) {
    const next = at + run.text.length;
    if (
      next > offset &&
      /[^ \t\n\r\f]/.test(run.text.slice(Math.max(0, offset - at)))
    ) {
      return true;
    }
    at = next;
  }
  return false;
}

// --- style questions --------------------------------------------------------

/**
 * Whether a block's spaces are kept (`pre`, `pre-wrap`, `break-spaces`),
 * its own or an inline box's on its lines, which balancing leaves alone, as
 * Chromium's does (`is_bisect_line_break_disabled_`): kept spaces hang or
 * not by where a line ends, so a narrower room is no measure of the lines.
 */
function keepsSpacesWithin(block: Box): boolean {
  const keeps = (box: Box): boolean => {
    const ws = box.style.whiteSpace;
    return ws === 'pre' || ws === 'pre-wrap' || box.style.breakSpaces;
  };
  const kept = (box: Box): boolean => {
    for (const child of box.children) {
      if (child.kind !== 'inline' && child.kind !== 'text') continue;
      if (keeps(child) || (child.kind === 'inline' && kept(child))) {
        return true;
      }
    }
    return false;
  };
  return keeps(block) || kept(block);
}

function wraps(style: ComputedStyle): boolean {
  return style.whiteSpace !== 'nowrap' && style.whiteSpace !== 'pre';
}

/** How much of a line's unused room goes before it: 0 for a line set flush
 *  left, 1 flush right, ½ centred. `start` and `end` follow the direction;
 *  `justify` is set as `start`, as `alignFor` sets it. */
/** How far into the room a line an alignment sets goes: 0 at the left, 1
 *  at the right; `justify` at the start, since a line not justified is
 *  set there. */
function alignShift(
  align: ComputedStyle['textAlign'] | ComputedStyle['textAlignLast'],
  rtl: boolean,
): number {
  switch (align) {
    case 'center':
      return 0.5;
    case 'right':
      return 1;
    case 'left':
      return 0;
    case 'end':
      return rtl ? 0 : 1;
    default:
      return rtl ? 1 : 0;
  }
}

/** Whether a box is a ruby column the fix-up made that came to nothing:
 *  no width, no height and no margins, which an empty ruby's inline boxes
 *  would have been (`RUBY_COLUMNS`). */
function emptyRubyColumn(box: Box): boolean {
  return (
    RUBY_COLUMNS.has(box) &&
    box.width === 0 &&
    box.height === 0 &&
    box.marginLeft === 0 &&
    box.marginRight === 0 &&
    box.marginTop === 0 &&
    box.marginBottom === 0
  );
}

/**
 * Where an empty line in `style`'s block sets the point it holds, between
 * `left` and `right`: an absolutely positioned box that was inline-level
 * before it was made a block has its static position there, as though it
 * were all its line held (CSS 2.1 10.3.7, as browsers place it). Such a
 * line is its block's last, which `text-align-last` sets.
 */
export function emptyLinePoint(
  style: ComputedStyle,
  left: number,
  right: number,
): number {
  const shift = alignShift(lastAlignOf(style), style.direction === 'rtl');
  return left + (right - left) * shift;
}

/** How far a line of a layout moves to where it belongs in its box. */
type LinePlacer = (line: { x: number; width: number }) => number;

/** The blocks whose lines hold text a box's background shows through. */
export const CLIPPED_TEXT = new WeakSet<Box>();

/** How each of those blocks' layouts was made, to make it again. */
const RECORDED = new WeakMap<
  object,
  {
    fonts: FontsLike;
    content: TextRun[];
    style: Record<string, unknown>;
    options: Parameters<FontsLike['layout']>[2];
  }
>();
const RECORDERS = new WeakMap<FontsLike, FontsLike>();
const INKLESS = new WeakMap<object, TextLayoutLike | null>();

/** The fonts, noting how each layout they make was made. One recorder a
 *  fonts object, so what is kept per fonts object is kept for it too. */
function recording(fonts: FontsLike): FontsLike {
  let recorder = RECORDERS.get(fonts);
  if (!recorder) {
    recorder = {
      layout(content, style, options) {
        const layout = fonts.layout(content, style, options);
        RECORDED.set(layout, { fonts, content, style, options });
        return layout;
      },
      match: (family, style) => fonts.match(family, style),
      justifies: justifiesOf(fonts),
      justifiesIdeographs: fonts.justifiesIdeographs === true,
    };
    RECORDERS.set(fonts, recorder);
  }
  return recorder;
}

/**
 * A layout of the same text with no ink of its own, which an engine draws
 * in the context's fill — a gradient's, for text a background shows
 * through; the same runs, so the same glyphs where the first put them.
 * Null for a layout that was not recorded.
 */
export function inklessLayout(layout: object): TextLayoutLike | null {
  let inkless = INKLESS.get(layout);
  if (inkless !== undefined) return inkless;
  const made = RECORDED.get(layout);
  inkless = made
    ? made.fonts.layout(
        made.content.map((run) => ({ ...run, color: undefined })),
        { ...made.style, color: undefined },
        made.options,
      )
    : null;
  INKLESS.set(layout, inkless);
  return inkless;
}

/** Whether any of a block's text is text a background shows through. */
function clipsText(items: Item[]): boolean {
  for (const item of items) {
    if (item.kind === 'text' && !item.control && clipBoxOf(item.box)) {
      return true;
    }
  }
  return false;
}

/** The box whose background a text box's glyphs show: the nearest element
 *  box from it up with `background-clip: text`, or null. That is past the
 *  block its lines are in: an ancestor's background is clipped to the text
 *  of its descendants in flow and floating, a block, an inline-block, a
 *  flex item or a table cell's among them (CSS Backgrounds 4, 3.7), and
 *  `bg-clip-text` on a `<div>` round a heading showed nothing through it.
 *  Not past an absolutely positioned box, whose text is its own. */
export function clipBoxOf(box: Box | null): Box | null {
  for (let at = box; at; at = at.parent) {
    if (at.kind !== 'text' && at.style.backgroundClipText) return at;
    if (at.outOfFlow) return null;
  }
  return null;
}

/** What the line at a time made (`linesOf`): the one path a paragraph's
 *  lines are balanced after it is laid out (`balancedLines`). */
const LINE_AT_A_TIME = new WeakSet<InlineResult>();

/**
 * `text-wrap: balance` on lines made a piece at a time: beside a float,
 * after an indent, with an image or an inline box on them, or in fonts of
 * more than one size. As Blink balances them, every line's room is made
 * narrower by the same amount, taken off its end, and the most that keeps
 * the lines as few is found by halving; the lines are then aligned in their
 * whole room. Under a clamp it is the lines the clamp keeps, with as much of
 * the text on them, the ellipsis taking its room on the last of them in the
 * narrower room (`ellipsizeLine`). Null where the lines stay as they are.
 *
 * The floats are where the lines first placed them: a float in the middle
 * of the text keeps its place, where a narrower room could put it a line
 * lower, which no browser agrees on yet.
 */
function balancedLines(
  block: Box,
  options: InlineOptions,
  result: InlineResult,
): InlineResult | null {
  const style = block.style;
  if (
    style.textWrapStyle !== 'balance' ||
    !wraps(style) ||
    keepsSpacesWithin(block) ||
    style.textAlign === 'justify' ||
    !(options.width > 0) ||
    !Number.isFinite(options.width)
  ) {
    return null;
  }
  const clamp = options.clamp?.lines ?? Infinity;
  const shownOf = (laid: InlineResult) => Math.min(laid.lines.length, clamp);
  const keptOf = (laid: InlineResult) =>
    laid.lines[shownOf(laid) - 1]?.textEnd ?? 0;
  const count = shownOf(result);
  if (count < 2 || count > BALANCE_LINES) return null;
  const kept = keptOf(result);
  let total = 0;
  for (let i = 0; i < count; i += 1) total += result.lines[i].width;
  // the floats were placed by the lines just made, and are beside these
  const probe = (inset: number) =>
    layoutLines(block, {
      ...options,
      floatBoxes: undefined,
      balanceInset: inset,
    });
  const fits = (laid: InlineResult) =>
    shownOf(laid) <= count && keptOf(laid) >= kept;
  let lo = 0;
  let hi = options.width - total / count;
  for (let step = 0; step < 8 && hi - lo > 1; step += 1) {
    const mid = (lo + hi) / 2;
    if (fits(probe(mid))) lo = mid;
    else hi = mid;
  }
  const inset = Math.floor(lo);
  if (inset < 1) return null;
  const balanced = probe(inset);
  if (!fits(balanced)) return null;
  // and the floats the first lines placed are theirs
  balanced.floatRow = result.floatRow;
  if (balanced.lines.length === result.lines.length) {
    result.lines.forEach((line, i) => {
      if (line.floats) balanced.lines[i].floats = line.floats;
    });
  }
  return balanced;
}

/** Whether every line of a layout is within `width`: one with a word wider
 *  than that, which nothing may break, is not. */
function within(layout: TextLayoutLike, width: number): boolean {
  return layout.lines.every((line) => line.width <= width + FIT_SLACK);
}

/** The most lines `text-wrap: balance` evens out, as in Chrome: a heading,
 *  a caption, a pull quote — not a paragraph, whose last line is its own. */
const BALANCE_LINES = 6;

/**
 * The narrowest width a paragraph's text breaks into no more lines than
 * `layout` has (CSS Text 4, 6.2), found by halving the width between the
 * least that could hold them — their widths over their number — and the
 * width it was laid out at. The engine breaks the lines, so each step
 * asks it; eight steps come to within a pixel of the answer for a heading
 * across a page.
 */
function balancedWidth(
  /** Whether the text still breaks as it should at a width. */
  fits: (width: number) => boolean,
  width: number,
  layout: TextLayoutLike,
  /** How many lines the text is to break into. */
  count: number,
): number {
  let total = 0;
  for (const line of layout.lines) total += line.width;
  let lo = total / count;
  let hi = width;
  for (let step = 0; step < 8 && hi - lo > 1; step += 1) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) hi = mid;
    else lo = mid;
  }
  return Math.ceil(hi);
}

/**
 * What `text-wrap: pretty` scores a block's lines with, or null where it
 * keeps the lines `auto` makes — as Blink keeps them for a block its score
 * line breaker does not take: one whose lines do not wrap, or keep their
 * spaces (a space a line ends on is how a break is asked for, below, and a
 * kept one is the text's), or break where UAX #14 does not say (`break-all`,
 * `line-break: anywhere`, `keep-all`); a clamped one, whose lines the
 * clamp cuts; one with a `::first-line` style; and one with an inline box
 * in it that draws its decorations whole on every line it is on
 * (`box-decoration-break: clone`, which Blink's line breaker turns the
 * score off for wherever it meets one — the inline `<code>` of many a
 * blog). Lines beside a float, or around an image or an inline-block,
 * wrap as `auto` does too.
 */
function prettySetting(
  block: Box,
  items: readonly Item[],
  options: InlineOptions,
  breaksElsewhere: boolean,
  wrapWords: 'normal' | 'break-word',
): PrettySetting | null {
  const style = block.style;
  if (style.textWrapStyle !== 'pretty' || !wraps(style)) return null;
  if (breaksElsewhere || style.wordBreak === 'keep-all') return null;
  if (options.clamp || options.firstLined) return null;
  for (const item of items) {
    if (item.kind !== 'text' && item.kind !== 'edge') continue;
    const from = item.kind === 'edge' ? item.box : item.box.parent;
    for (let box = from; box && box !== block; box = box.parent) {
      if (box.style.boxDecorationBreak === 'clone') return null;
    }
  }
  const width = options.width;
  if (!(width > 0) || !Number.isFinite(width)) return null;
  return {
    width,
    fontSize: style.fontSize,
    justified: style.textAlign === 'justify',
    zoom: options.scale ?? 1,
    cuts: wrapWords !== 'normal',
  };
}

/** What asks for a break where `text-wrap: pretty` wants one: a line
 *  separator, which ends a line and no paragraph, so the line is still
 *  justified where its paragraph is (`justifiedRuns` reads a line feed as
 *  the end of one); and which both engines break at and draw nothing for. */
const LINE_SEPARATOR = '\u2028';

/**
 * A layout's lines broken again as `text-wrap: pretty` breaks them
 * (`layout/pretty.ts`), or null where they break where they did. The
 * breaks are asked for by making the space a line ends on a line
 * separator, as long as it, so every offset into the text holds; and the
 * engine is held to them — a line it would not fit where it was asked to
 * end, or broke anywhere else, and the lines it made at first stand.
 */
function prettyLayout(
  fonts: FontsLike,
  runs: TextRun[],
  base: Record<string, unknown>,
  options: Parameters<FontsLike['layout']>[2],
  layout: TextLayoutLike,
  setting: PrettySetting,
): { layout: TextLayoutLike; runs: TextRun[] } | null {
  const lines = layout.lines;
  if (!endsShort(lines, setting.width)) return null;
  const text = runs.map((run) => run.text).join('');
  const separators = prettyBreaks(text, runs, lines, setting, (offsets) =>
    positionsAlong(fonts, runs, base, options.direction, offsets),
  );
  if (!separators) return null;
  const out = replacedAt(runs, runStarts(runs), separators, LINE_SEPARATOR);
  const laid = fonts.layout(out, base, options);
  if (laid.lines.length !== lines.length) return null;
  let next = 0;
  for (const line of laid.lines) {
    if (next < separators.length && line.start === separators[next] + 1) {
      next += 1;
    }
  }
  if (next < separators.length) return null;
  LAYOUT_RUNS.set(laid, out);
  return { layout: laid, runs: out };
}

/** The breaks `text-wrap: pretty` asks lines made a piece at a time to be
 *  made again with, by the result of making them (`prettyAgain`). */
const PRETTY_AGAIN = new WeakMap<InlineResult, readonly number[]>();

/**
 * Where `text-wrap: pretty` would break lines made a piece at a time — an
 * inline box with a font or a line height of its own on them, a
 * `text-indent` — as the document indices of the spaces they are to end
 * on, or null where it would break them where they are. Scored over the
 * paragraph as one layout makes it, the edges and the indent spacers in
 * it, as `layoutSpaced` lays them out: only where that layout's lines
 * start where these do, or what is scored is not what was made.
 */
function prettyAgain(
  items: Item[],
  lines: LineBox[],
  fonts: FontsLike,
  base: Record<string, unknown>,
  style: ComputedStyle,
  setting: PrettySetting,
  indent: number,
): number[] | null {
  // an indent that takes room back is a negative width, which Blink's
  // candidates do not take either
  if (indent < 0 || !endsShort(lines, setting.width)) return null;
  // One paragraph, whose last line is the only one scored: where it has
  // a place to break in it, as most short ones have, nothing is laid out
  // to find out more
  if (!items.some((item) => isText(item) && item.run.text.includes('\n'))) {
    const last = lines[lines.length - 1];
    if (!shortLine(last.width, setting.width)) return null;
    const words = textBetween(items, last.textStart, last.textEnd);
    if (spacedWords(words, 0, words.length)) return null;
  }
  const runs: TextRun[] = [];
  const spans = new SpanMap();
  let doc = 0;
  for (const item of items) {
    if (item.kind === 'text') {
      doc = item.start;
      break;
    }
  }
  if (indent > 0) {
    spans.add(doc, 1, null);
    runs.push(spacerRun(fonts, style, indent));
  }
  for (const item of items) {
    if (item.kind === 'edge') {
      if (item.width < 0) return null;
      spans.add(doc, 1, null);
      runs.push(spacerRun(fonts, style, item.width));
    } else if (item.kind === 'text') {
      spans.add(
        item.start,
        item.run.text.length,
        item.control ? null : item.box,
      );
      runs.push(item.run);
      if (!item.control) doc = item.start + item.run.text.length;
    } else return null;
  }
  const shadow = fonts.layout(runs, base, {
    maxWidth: setting.width,
    direction: style.direction,
    overflowWrap: overflowWrapOf(style, items),
    fit: PARAGRAPH_FIT,
  });
  if (shadow.lines.length !== lines.length) return null;
  for (let i = 1; i < lines.length; i += 1) {
    if (spans.documentAt(shadow.lines[i].start) !== lines[i].textStart) {
      return null;
    }
  }
  const separators = prettyBreaks(
    runs.map((run) => run.text).join(''),
    runs,
    shadow.lines,
    setting,
    (offsets) => positionsAlong(fonts, runs, base, style.direction, offsets),
  );
  return separators && separators.map((at) => spans.documentAt(at));
}

/** The text of the items from one document index to another. */
function textBetween(items: Item[], from: number, to: number): string {
  let out = '';
  for (const item of items) {
    if (item.kind !== 'text' || item.control) continue;
    const a = Math.max(from, item.start);
    const b = Math.min(to, item.start + item.length);
    if (b > a) out += item.run.text.slice(a - item.start, b - item.start);
  }
  return out;
}

/** The text items with the space at each of `at` — document indices,
 *  ascending — a line separator, which a line made a piece at a time
 *  breaks at and goes on from as from any wrap (`breakBefore` reads a line
 *  feed alone as a forced break). */
function separateAt(items: Item[], at: readonly number[]): void {
  let next = 0;
  for (const item of items) {
    if (next >= at.length) return;
    if (item.kind !== 'text' || item.control) continue;
    const end = item.start + item.length;
    while (next < at.length && at[next] < item.start) next += 1;
    if (next >= at.length || at[next] >= end) continue;
    const chars = item.run.text.split('');
    while (next < at.length && at[next] < end) {
      chars[at[next] - item.start] = LINE_SEPARATOR;
      next += 1;
    }
    item.run = { ...item.run, text: chars.join('') };
  }
}

/** Whether lines made again with `text-wrap: pretty`'s breaks asked for
 *  are as many as they were, and break at every one. */
function brokenAt(
  lines: LineBox[],
  count: number,
  at: readonly number[],
): boolean {
  if (lines.length !== count) return false;
  let next = 0;
  for (const line of lines) {
    if (next < at.length && line.textStart === at[next] + 1) next += 1;
  }
  return next === at.length;
}

/**
 * How far along one line the text is at each of `offsets` (ascending, the
 * first where the line starts and the last where it ends), from the first:
 * the text between the two laid out once with no width to wrap in, and
 * cut into a span at each offset, which the engine places on its own and
 * kerns with its neighbours as it does any two spans shaped alike. Read
 * off where each piece is put rather than added up from the widths, which
 * leave out the kerning across their ends — Arial pairs a space with the
 * `T` after it — and summed in logical order, a piece's advance to where
 * the next starts where the two run the same way, its width where they do
 * not. Null where the engine made the text more than one line.
 */
function positionsAlong(
  fonts: FontsLike,
  runs: TextRun[],
  base: Record<string, unknown>,
  direction: string | undefined,
  offsets: readonly number[],
): number[] | null {
  const from = offsets[0];
  const to = offsets[offsets.length - 1];
  const pieces: TextRun[] = [];
  let at = 0;
  let k = 1;
  for (const run of runs) {
    const next = at + run.text.length;
    let a = Math.max(at, from);
    const b = Math.min(next, to);
    while (a < b) {
      while (offsets[k] <= a) k += 1;
      const stop = Math.min(b, offsets[k]);
      pieces.push({ ...run, text: run.text.slice(a - at, stop - at) });
      a = stop;
    }
    at = next;
    if (at >= to) break;
  }
  const laid = fonts.layout(pieces, base, { direction });
  if (laid.lines.length !== 1) return null;
  const placed = laid.lines[0].runs.slice().sort((p, q) => p.start - q.start);
  const along = new Map<number, number>();
  let pen = 0;
  for (let i = 0; i < placed.length; i += 1) {
    const p = placed[i];
    const q = placed[i + 1];
    if (!along.has(p.start)) along.set(p.start, pen);
    const rtl = p.run?.direction === 'rtl';
    pen +=
      q && (q.run?.direction === 'rtl') === rtl
        ? rtl
          ? p.x + p.width - (q.x + q.width)
          : q.x - p.x
        : p.width;
  }
  along.set(to - from, pen);
  const out: number[] = [];
  for (const offset of offsets) {
    const found = along.get(offset - from);
    if (found === undefined) return null;
    out.push(found);
  }
  return out;
}

/**
 * Where `text-align` puts the lines of a layout that was given no width to
 * align them in — text that does not wrap, which has no `maxWidth` — as how
 * far each moves: the engine aligns those lines within the widest of them,
 * which for a single line is no alignment at all, so a centred `<td
 * nowrap>` or a `white-space: nowrap` button label was set flush left. A
 * line too long for its box is set at its start, overflowing its end (CSS
 * Text 3, 7.1), which is its left in a right-to-left paragraph, as in
 * Blink. Null where every line is already where it belongs: flush left in
 * a left-to-right paragraph, or measured for a width it has not been given.
 */
/** How the lines of a layout made with no width to fill are placed in
 *  the room: each is its text's last or a forced break's, and takes
 *  `text-align-last`, but where `last` is false — a balanced paragraph's,
 *  laid out narrower than its room. */
function unwrappedPlacer(
  style: ComputedStyle,
  width: number,
  last = true,
): LinePlacer | null {
  const rtl = style.direction === 'rtl';
  const shift = alignShift(last ? lastAlignOf(style) : style.textAlign, rtl);
  if ((shift === 0 && !rtl) || !Number.isFinite(width)) return null;
  return (line) => {
    const free = width - line.width;
    return (free >= 0 ? free * shift : rtl ? free : 0) - line.x;
  };
}

/**
 * The spacing a space is given to be laid out as one that may be spaced
 * apart, too little to move a glyph. It is not nothing, because CoreText
 * does not measure a space that is a spaced run of its own as it measures
 * the same space inside its run: it spaces a glyph with its kerning
 * attribute, which takes the place of the font's pairs. A line justified
 * from a measure of its spaces as they were came out wider than its box
 * and broke a word early: on macOS, in Helvetica, half of a paragraph did.
 * ntk keeps the pairs a spaced space makes with the letters beside it
 * (Arial's space and `T`, its `L` and space) where the run is marked
 * `kernAcross` — spacing that justifies a line is in addition to kerning
 * (CSS Text 3, 7.2) — so there the measure is the unjustified line's, as
 * a browser's is.
 */
const HAIR = 1e-6;

/** The runs with each space a run of its own, spaced a hair apart. */
function spacedApart(runs: TextRun[]): TextRun[] {
  const out: TextRun[] = [];
  for (const run of runs) {
    const text = run.text;
    let piece = 0;
    for (let at = 0; at < text.length; at += 1) {
      const c = text.charCodeAt(at);
      if (c !== 0x20 && c !== 0xa0) continue;
      if (at > piece) out.push({ ...run, text: text.slice(piece, at) });
      out.push({
        ...run,
        text: text[at],
        letterSpacing: (run.letterSpacing ?? 0) + HAIR,
        kernAcross: true,
      });
      piece = at + 1;
    }
    if (piece === 0) out.push(run);
    else if (piece < text.length) out.push({ ...run, text: text.slice(piece) });
  }
  return out;
}

/**
 * `text-align: justify` (CSS Text 3, 7.4), as neither engine has it: the
 * paragraph's runs again, with each space inside a line that is to be
 * justified widened by its share of what the line leaves of `width` — the
 * `letter-spacing` a `word-spacing` is drawn with — so the same breaks fill
 * their lines. A line that is the paragraph's last, or that a forced break
 * ends, is not justified, nor one with no space inside it; the spaces a
 * line ends on hang, and take no share. `skip` is the offsets of spaces
 * that are no word separators — an inline box's edge laid out as a spacer
 * (`layoutSpaced`) — which take no share either. Null where no line is
 * justified.
 */
function justifiedRuns(
  runs: TextRun[],
  layout: TextLayoutLike,
  width: number,
  rest = true,
  last = false,
  skip?: ReadonlySet<number>,
  /** Which letters it is shared out between, besides the words
   *  (`sharesIn`). */
  between: JustifyBetween = 'words',
  around = false,
  /** Whether the last line ends at a wrap (`justifiedLayout`). */
  wrapped = false,
): TextRun[] | null {
  const text = runs.map((run) => run.text).join('');
  // each space's extra, by its offset in the paragraph — or each
  // cluster's, with how long it is
  const extra = new Map<number, number>();
  const lengths = new Map<number, number>();
  const lines = layout.lines;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    let end = line.end;
    // the paragraph's last line, or one a forced break ends, is
    // `text-align-last`'s to justify
    const ends =
      (i === lines.length - 1 && !wrapped) ||
      text[end - 1] === '\n' ||
      text[end] === '\n';
    if (!(ends ? last : rest)) continue;
    // the break itself is no letter to share room with
    if (text[end - 1] === '\n') end -= 1;
    while (
      end > line.start &&
      (text[end - 1] === ' ' ||
        text[end - 1] === '\u00a0' ||
        !!skip?.has(end - 1))
    )
      end -= 1;
    const spaces: number[] = [];
    const tabEnd = afterTabs(runs, line.start, end);
    const at = sharesIn(
      text,
      Math.max(line.start, tabEnd),
      end,
      { shared: true, owed: false },
      between,
      (k) => !skip?.has(k),
    );
    // one glyph takes both of the shares after it
    for (const [from, length] of at.shares) {
      spaces.push(from);
      if (length > 1) lengths.set(from, length);
    }
    // a hair short, so that the engine breaks where it did
    const slack = width - line.width - 0.01;
    if (!spaces.length || !(slack > 0)) continue;
    const count = spaces.length + (around && tabEnd < 0 ? 1 : 0);
    for (const at of spaces) {
      extra.set(at, (extra.get(at) ?? 0) + slack / count);
    }
  }
  return extra.size ? widenedAt(runs, extra, lengths) : null;
}

/** The letters of a script written without spaces, Chinese or Japanese,
 *  and the punctuation and symbols set in their square: not Hangul, whose
 *  words have spaces. ntk's own (`isIdeographic`). */
const IDEOGRAPHIC =
  /[\u2e80-\u2fdf\u2ff0-\u312f\u3190-\u4dbf\u4e00-\u9fff\uf900-\ufaff\ufe30-\ufe4f\uff01-\uff9f\uffe0-\uffe6\u{1b000}-\u{1b16f}\u{20000}-\u{3ffff}]/u;

/** What a justified line's room is shared out between besides its words
 *  (`text-justify`, CSS Text 4, 7.5): nothing (`inter-word`), the letters of
 *  a script written without spaces (`auto`), or every two letters
 *  (`inter-character`). */
type JustifyBetween = 'words' | 'ideographs' | 'letters';

/** A cluster that is nothing to justification: a bidi control, a joiner. */
const FORMAT_ALONE = /^\p{Cf}+$/u;

/** Where the text before a piece of a line leaves the sharing (`sharesIn`):
 *  whether the last letter has a share after it or needs none, and whether
 *  one is owed after it once something follows. */
interface Sharing {
  shared: boolean;
  owed: boolean;
}

/**
 * Where the room a justified line leaves is shared out in its text from
 * `start` to `end` (CSS Text 3, 7.4, `text-justify: auto` as browsers have
 * it): after each word separator, and either side of each letter `between`
 * takes, once between two, and neither before a line's first nor after its
 * last (Blink's expansion opportunities). An atomic is no such letter, and a
 * run of them is one unit between the two around it. Each is
 * the cluster it goes after, by its offset and its length, twice where two
 * do. `before` is how many go ahead of the piece, after what is on the line
 * before it. `spaces` says whether a separator is one: an inline box's edge
 * laid out as a spacer is none, nor a letter.
 */
function sharesIn(
  text: string,
  start: number,
  end: number,
  state: Sharing,
  between: JustifyBetween,
  spaces: (at: number) => boolean,
): { before: number; shares: [number, number][] } {
  const shares: [number, number][] = [];
  let before = 0;
  let last: [number, number] | null = null;
  const share = (): void => {
    if (last) shares.push(last);
    else before += 1;
  };
  const every = between === 'letters';
  const take = (at: number, length: number, ideograph: boolean): void => {
    const separator = length === 1 && isSeparator(text.charCodeAt(at));
    if (every && separator && !spaces(at)) return;
    if (state.owed) share();
    state.owed = false;
    const cluster: [number, number] = [at, length];
    if (!every && separator && spaces(at)) {
      shares.push(cluster);
      state.shared = true;
    } else if (ideograph) {
      if (!state.shared) share();
      state.owed = true;
      state.shared = true;
    } else state.shared = false;
    last = cluster;
  };
  const piece = text.slice(start, end);
  if (
    between === 'words' ||
    (between === 'ideographs' && !IDEOGRAPHIC.test(piece))
  ) {
    if (!piece) return { before, shares };
    if (state.owed) share();
    state.owed = false;
    state.shared = false;
    for (let at = start; at < end; at += 1) {
      state.shared = isSeparator(text.charCodeAt(at)) && spaces(at);
      if (state.shared) shares.push([at, 1]);
    }
    return { before, shares };
  }
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  for (const { segment, index } of graphemes.segment(piece)) {
    if (FORMAT_ALONE.test(segment)) continue;
    const first = String.fromCodePoint(segment.codePointAt(0)!);
    take(start + index, segment.length, every || IDEOGRAPHIC.test(first));
  }
  return { before, shares };
}

/** Whether a share goes ahead of a text that takes none inside, a ruby's
 *  base, which leaves `state` as the text does. */
function sharesAhead(
  text: string,
  state: Sharing,
  between: JustifyBetween,
): boolean {
  const all = (): boolean => true;
  return sharesIn(text, 0, text.length, state, between, all).before > 0;
}

/** The runs' text before offset `end`, cut where it falls in one. */
function runsBefore(runs: TextRun[], end: number): TextRun[] {
  const out: TextRun[] = [];
  let at = 0;
  for (const run of runs) {
    if (at >= end) break;
    const length = run.text.length;
    out.push(
      at + length <= end ? run : { ...run, text: run.text.slice(0, end - at) },
    );
    at += length;
  }
  return out;
}

/** The runs with the character at each offset of `extra` a run of its
 *  own, spaced that much more — or the cluster `lengths` says starts
 *  there, which the engine spaces after as one. */
function widenedAt(
  runs: TextRun[],
  extra: Map<number, number>,
  lengths?: Map<number, number>,
): TextRun[] {
  const text = runs.map((run) => run.text).join('');
  const out: TextRun[] = [];
  let from = 0;
  for (const run of runs) {
    const end = from + run.text.length;
    let piece = from;
    for (let at = from; at < end; at += 1) {
      const add = extra.get(at);
      if (add === undefined) continue;
      const to = Math.min(end, at + (lengths?.get(at) ?? 1));
      if (at > piece) out.push({ ...run, text: text.slice(piece, at) });
      out.push({
        ...run,
        text: text.slice(at, to),
        letterSpacing: (run.letterSpacing ?? 0) + add,
        kernAcross: true,
      });
      piece = to;
      at = to - 1;
    }
    if (end > piece) out.push({ ...run, text: text.slice(piece, end) });
    from = end;
  }
  return out;
}

/** A word separator, as justification spaces them out (CSS Text 3, 7.4):
 *  a space, or a no-break one. */
function isSeparator(code: number): boolean {
  return code === 0x20 || code === 0xa0;
}

/** What `finishLine` lays a justified line's text out again with. */
interface LineJustify {
  fonts: FontsLike;
  base: Record<string, unknown>;
  options: Parameters<FontsLike['layout']>[2];
  /** What its room is shared out between (`sharesIn`). */
  between: JustifyBetween;
  /** Whether half a share is left at either end (`justification`). */
  around: boolean;
}

/**
 * A line made a piece at a time — beside a float, around an inline-block,
 * between an inline box's edges — justified where it is (CSS Text 3, 7.4):
 * the room it leaves, `free`, shared out equally among the places
 * `sharesIn` says, as `justifiedRuns` shares out a paragraph's. A share
 * inside a piece of text is letter spacing, the piece laid out again with
 * it; one after a space a piece ends on, with something after it on the
 * line, or between two pieces, is room before what follows. The spaces the
 * line ends on hang (7.3), whatever inline box closes after them, and take
 * none. Whatever follows a share on the line moves over by it. How much
 * wider the line is.
 */
function justifyLine(open: OpenLine, free: number, how: LineJustify): number {
  const order = open.order;
  let lastContent = -1;
  for (let i = order.length - 1; i >= 0; i -= 1) {
    if (order[i].kind !== 'edge') {
      lastContent = i;
      break;
    }
  }
  const plans = new Map<
    LineText,
    {
      runs: TextRun[];
      before: number;
      inside: [number, number][];
      after: number;
    }
  >();
  // the shares that go before an atomic, by its place in the order
  const ahead = new Map<number, number>();
  const state: Sharing = { shared: true, owed: false };
  let count = 0;
  // the text that holds the line's last tab, and the place after it
  let tabbed = order.length - 1;
  let tabEnd = -1;
  for (; tabbed >= 0; tabbed -= 1) {
    const placed = order[tabbed];
    if (placed.kind !== 'text') continue;
    const { layout, layoutLine } = placed.item;
    const kept = LAYOUT_RUNS.get(layout);
    const line = layout.lines[layoutLine];
    if (!line || !kept?.length) continue;
    tabEnd = afterTabs(kept, line.start, line.end);
    if (tabEnd >= 0) break;
  }
  for (let i = Math.max(0, tabbed); i < order.length; i += 1) {
    const placed = order[i];
    if (placed.kind === 'atomic') {
      // a ruby is its base's text to a line, so room goes between two of
      // them as between their letters
      const base = annotated.any ? columnText(placed.item.box) : null;
      const at = base
        ? sharesAhead(base.map((run) => run.text).join(''), state, how.between)
        : state.owed;
      if (at) {
        ahead.set(i, 1);
        count += 1;
      }
      if (!base) {
        state.owed = false;
        state.shared = false;
      }
    }
    if (placed.kind !== 'text') continue;
    const text = placed.item;
    // the runs it was laid out from, where they are still what is kept
    // (a selection keeps its offsets in their place)
    const kept = LAYOUT_RUNS.get(text.layout);
    const runs = kept?.length ? kept : null;
    const line = text.layout.lines[text.layoutLine];
    if (!runs || !line) continue;
    const all = runs.map((run) => run.text).join('');
    let end = line.end;
    if (all[end - 1] === '\n') end -= 1;
    while (end > line.start && isSeparator(all.charCodeAt(end - 1))) end -= 1;
    // and the spaces it ends on, before what follows it on the line
    let to = end;
    if (i < lastContent) {
      while (to < all.length && isSeparator(all.charCodeAt(to))) to += 1;
    }
    const none = unjustifiedIn(runs);
    const { before, shares } = sharesIn(
      all,
      i === tabbed ? tabEnd : line.start,
      to,
      state,
      how.between,
      (at) => !none?.has(at),
    );
    const inside = shares.filter(([at]) => at < end);
    const after = shares.length - inside.length;
    count += before + shares.length;
    plans.set(text, { runs, before, inside, after });
  }
  if (!count) return 0;
  // and none at a tabbed line's ends, which would move what is at a stop
  const share = free / (count + (how.around && tabbed < 0 ? 1 : 0));
  let moved = 0;
  for (let i = 0; i < order.length; i += 1) {
    const placed = order[i];
    if (placed.kind !== 'text') {
      moved += (ahead.get(i) ?? 0) * share;
      placed.item.x += moved;
      continue;
    }
    const text = placed.item;
    const plan = plans.get(text);
    if (plan) moved += plan.before * share;
    text.drawX += moved;
    if (!plan) continue;
    if (plan.inside.length) {
      const line = text.layout.lines[text.layoutLine];
      // the text up to the line's end and no further: the piece is laid out
      // from the rest of its paragraph (`fragmentLayout`), and laid out
      // again whole to set one line of it, a paragraph beside a float was
      // set again for each of its lines — on macOS, where letter spacing
      // is shaped, as many times its text at every width of a resize
      const widened = widenedAt(
        runsBefore(plan.runs, line.end),
        new Map(plan.inside.map(([at]) => [at, share])),
        new Map(plan.inside),
      );
      // as wide as the piece is to be, and the piece alone: the text after
      // it did not fit beside it before it was any wider
      const layout = how.fonts.layout(widened, how.base, {
        ...how.options,
        maxWidth: line.width + plan.inside.length * share + 0.5,
        maxLines: 1,
      });
      const first = layout.lines[0];
      if (first && first.start === line.start && first.end === line.end) {
        LAYOUT_RUNS.set(layout, widened);
        text.layout = layout;
        text.layoutLine = 0;
        moved += first.width - line.width;
      }
    }
    moved += plan.after * share;
  }
  return moved;
}

/** A run of text under `text-justify: none` in a block that is justified,
 *  whose spaces take no share. No engine reads it. */
type UnjustifiedRun = DocumentRun & { unjustified?: true };

/** A preserved tab, laid out as a space spaced out to its stop
 *  (`setTabs`). No engine reads it. */
type TabRun = DocumentRun & { tab?: true };

/**
 * Where the room a justified line leaves starts to be shared out: after the
 * last of its tabs from `start` to `end`, so that what is set to a stop
 * stays at it (CSS Text 3, 7.3), or -1 where it has none.
 */
function afterTabs(
  runs: readonly TextRun[],
  start: number,
  end: number,
): number {
  let out = -1;
  let at = 0;
  for (const run of runs) {
    if (at >= end) break;
    if ((run as TabRun).tab && at >= start) out = at + run.text.length;
    at += run.text.length;
  }
  return out;
}

/** The offsets of the spaces in those of a paragraph's runs; null where it
 *  has none. */
function unjustifiedIn(runs: readonly TextRun[]): Set<number> | null {
  let out: Set<number> | null = null;
  let from = 0;
  for (const run of runs) {
    if ((run as UnjustifiedRun).unjustified) {
      out ??= new Set();
      for (let at = 0; at < run.text.length; at += 1) {
        if (isSeparator(run.text.charCodeAt(at))) out.add(from + at);
      }
    }
    from += run.text.length;
  }
  return out;
}

/** Which of a paragraph's lines are justified (CSS Text 3, 7.4): those
 *  its end or a forced break does not end, where `text-align` is
 *  `justify`, and those it does, where `text-align-last` is — neither
 *  where its white space is all kept, `pre`, nor under `text-justify:
 *  none`. */
function justification(
  style: ComputedStyle,
  block: Box,
): {
  rest: boolean;
  last: boolean;
  between: JustifyBetween;
  /** Whether half a share goes before the line and after it, as a ruby's
   *  `space-around` has it (CSS Ruby 1, 4.3): what the shares leave of the
   *  room, which its alignment divides. */
  around: boolean;
} {
  const around =
    annotated.any &&
    !!(block.parent && RUBY_COLUMNS.get(block.parent)?.around.has(block));
  const on = style.whiteSpace !== 'pre' && style.textJustify !== 'none';
  return {
    rest: on && style.textAlign === 'justify',
    last: on && (around || lastAlignOf(style) === 'justify'),
    around,
    between:
      style.textJustify === 'inter-character'
        ? 'letters'
        : style.textJustify === 'inter-word'
          ? 'words'
          : 'ideographs',
  };
}

/** Whether the engine shares a paragraph's room out where it is to be
 *  (`sharesIn`), and not only at every space: none of it is under
 *  `text-justify: none`, none goes between every two letters, and what of it
 *  is Chinese or Japanese is spaced between its letters, or not, as the
 *  engine spaces it. */
function engineShares(
  fonts: FontsLike,
  runs: readonly TextRun[],
  between: JustifyBetween,
): boolean {
  if (between === 'letters') return false;
  const its = fonts.justifiesIdeographs === true ? 'ideographs' : 'words';
  return runs.every(
    (run) =>
      !(run as UnjustifiedRun).unjustified &&
      !(run as TabRun).tab &&
      (between === its || !IDEOGRAPHIC.test(run.text)),
  );
}

/**
 * A layout of `runs` whose justified lines fill `width`: measured as it
 * will be drawn, its spaces spaced apart (`HAIR`), then laid out again with
 * each space inside a justified line widened by its share
 * (`justifiedRuns`), which keeps the lines where they broke. The layout
 * that is given where no line is to be justified. Every path that lays a
 * paragraph out as one layout justifies through this, so that a paragraph
 * is justified whichever it took.
 */
function justifiedLayout(
  fonts: FontsLike,
  runs: TextRun[],
  base: Record<string, unknown>,
  options: Parameters<FontsLike['layout']>[2],
  layout: TextLayoutLike,
  width: number,
  { rest, last, between, around }: ReturnType<typeof justification>,
  skip?: ReadonlySet<number>,
  /** Whether the last line ends at a wrap and not at the paragraph's end:
   *  a clamp's, with its ellipsis, which `text-align` justifies. */
  wrapped = false,
): { layout: TextLayoutLike; runs: TextRun[] } {
  if (
    !Number.isFinite(width) ||
    !(
      (rest && layout.lines.length > (wrapped ? 0 : 1)) ||
      (last && layout.lines.length > 0)
    )
  ) {
    return { layout, runs };
  }
  if (wrapped && options?.maxWidth !== undefined) {
    // each run on the line is rounded up to a 64th (`fit`), which would
    // take the ellipsis to the lines the clamp hides
    options = { ...options, maxWidth: options.maxWidth + runs.length / 64 };
  }
  // the engine's own, where it has it: the lines it broke, spaced at their
  // separators, from the shaping the paragraph keeps — where spacing every
  // space through letter spacing shaped the text again at every width
  const mode = justifyOption(rest, last);
  if (
    !around &&
    !wrapped &&
    engineJustifies(fonts, runs, options, width, mode) &&
    !skip?.size &&
    engineShares(fonts, runs, between)
  ) {
    const out = fonts.layout(runs, base, { ...options, justify: mode });
    LAYOUT_RUNS.set(out, runs);
    return { layout: out, runs };
  }
  const spaced = spacedApart(runs);
  const measured = fonts.layout(spaced, base, options);
  // the spaces of an element that is not justified, with the edges
  const none = unjustifiedIn(spaced);
  if (none && skip) for (const at of skip) none.add(at);
  const justified = justifiedRuns(
    spaced,
    measured,
    width,
    rest,
    last,
    none ?? skip,
    between,
    around,
    wrapped,
  );
  const out = justified ? fonts.layout(justified, base, options) : measured;
  const outRuns = justified ?? spaced;
  LAYOUT_RUNS.set(out, outRuns);
  return { layout: out, runs: outRuns };
}

/** Whether the engine sets a layout's lines to fill `width` itself: one
 *  that says it takes `justify`, laying out at that width. Not text with a
 *  soft hyphen in it, whose glyph is a space's to ntk 8.31: it opened a gap
 *  there as between two words (WPT's text-align-justify-shy-001). */
function engineJustifies(
  fonts: FontsLike,
  runs: readonly TextRun[],
  options: Parameters<FontsLike['layout']>[2],
  width: number,
  mode: true | 'last' | 'all',
): boolean {
  return (
    (fonts.justifies === true ||
      (fonts.justifies === 'rest' && mode === true)) &&
    options.maxWidth !== undefined &&
    Math.abs(options.maxWidth - width) < 1e-9 &&
    !runs.some((run) => run.text.includes('\u00ad'))
  );
}

/** What an engine says it justifies, for a stand-in for it to say too. */
export function justifiesOf(fonts: FontsLike): FontsLike['justifies'] {
  return fonts.justifies === true || fonts.justifies === 'rest'
    ? fonts.justifies
    : false;
}

/** Which of a paragraph's lines are justified, as the engine takes it. */
function justifyOption(rest: boolean, last: boolean): true | 'last' | 'all' {
  return rest && last ? 'all' : rest ? true : 'last';
}

/** An alignment as the text engine takes it. It has no justification:
 *  `start` is closer than a silent left on an RTL paragraph, and closer
 *  than a ragged-right lie about what was drawn — justified lines are
 *  spaced to fill their width before they get here (`justifiedRuns`). */
function engineAlign(
  align: ComputedStyle['textAlign'] | ComputedStyle['textAlignLast'],
): string {
  return align === 'justify' || align === 'auto' ? 'start' : align;
}

/** How the lines the text or a forced break ends are aligned (CSS Text 3,
 *  7.2): `text-align-last`, or where that is `auto`, `text-align`, but
 *  `justify`'s, which leaves them at the start. */
function lastAlignOf(
  style: ComputedStyle,
): Exclude<ComputedStyle['textAlignLast'], 'auto'> {
  const last = style.textAlignLast;
  if (last !== 'auto') return last;
  return style.textAlign === 'justify' ? 'start' : style.textAlign;
}

/**
 * The `text-indent` a block's first line takes: none where that line is
 * not its element's first formatted line (CSS 2.1 16.1). An anonymous
 * block's is only where the block is its parent's first child: the text
 * after a `<div>` in a `<span>`, or after a paragraph in a `<div>`, starts
 * a line of no indent — but for `each-line`, which a block-level box ends
 * a line for as a forced break does, and `hanging`, which indents every
 * line but those that would be (CSS Text 3, 7.1).
 */
export function blockIndent(block: Box, width: number): number {
  return blockIndents(block, width).first;
}

/** What `text-indent` gives a block's first line, a line after a forced
 *  break, and a line after a soft wrap. */
export function blockIndents(
  block: Box,
  width: number,
): { first: number; forced: number; soft: number } {
  const style = block.style;
  const hung = HUNG_FIRST.get(block);
  if (hung) {
    HUNG_FIRST.delete(block);
    const rest = blockIndents(block, width);
    HUNG_FIRST.set(block, hung);
    return { ...rest, first: rest.first - hung };
  }
  const raw = indentOf(style, width);
  if (!raw) return NO_INDENTS;
  if (LETTER_INDENTED.has(block)) {
    LETTER_INDENTED.delete(block);
    const rest = blockIndents(block, width);
    LETTER_INDENTED.add(block);
    return { ...rest, first: 0 };
  }
  const each = style.textIndentEachLine;
  const hanging = style.textIndentHanging;
  // an anonymous flex or grid item is a block container of its own, whose
  // first line is a first formatted line wherever it stands among the items
  // (WPT's anonymous-flex-item-001 and anonymous-grid-item-001)
  const opens = opensLines(block);
  const pick = (would: boolean): number => (would !== hanging ? raw : 0);
  return { first: pick(opens || each), forced: pick(each), soft: pick(false) };
}

/** The blocks whose first line's indent is taken by an initial letter. */
export const LETTER_INDENTED = new WeakSet<Box>();

const NO_INDENTS = { first: 0, forced: 0, soft: 0 };

function indentOf(style: ComputedStyle, width: number): number {
  const indent = style.textIndent;
  if (typeof indent === 'number') return indent;
  if (indent === 'auto') return 0;
  // of zero where the width is not known yet, as when measuring the
  // content's width: a `calc()` keeps its pixels (CSS Sizing 3 5.2.1)
  return resolve(indent, Number.isFinite(width) ? width : 0);
}

/**
 * CSS's `line-height` expressed as ntk's multiplier.
 *
 * ntk multiplies the **font's natural line height** (metrics, line gap
 * included); CSS's number form multiplies the **font size**. Converting here
 * rather than passing the CSS number through is the difference between
 * `line-height: 1.5` meaning 1.5 × 16px and it meaning 1.5 × 19px, which is
 * a visibly looser document than the author asked for.
 *
 * `line-height: 0` is legal and means what it says — lines of no height,
 * the glyphs overflowing evenly — and ntk's half-leading does exactly that
 * with a multiplier of 0. The floor is a hair above it rather than the 0.1
 * it was, which set such lines a tenth of a line apart: the Cocoa engine
 * takes a zero multiple for none at all.
 */
export function lineHeightMultiplier(
  fonts: FontsLike,
  style: ComputedStyle,
): number {
  if (style.lineHeight === 'normal') return 1;
  const target = style.lineHeightIsLength
    ? (style.lineHeight as number)
    : (style.lineHeight as number) * style.fontSize;
  const natural = naturalLineHeight(fonts, style);
  if (!natural) return 1;
  return Math.max(1e-4, target / natural);
}

/**
 * The multiple of its face's line a widget of core's sets a style's lines
 * at, or undefined for that line itself. Core's own text is measured by the
 * face's metrics as they are, where the document's are whole pixels, so
 * this is not `lineHeightMultiplier`: a code editor's `<textarea>` over the
 * `<pre>` it highlights would fall behind it by a fraction a line, at
 * `line-height: normal` as much as at any other.
 */
export function widgetLineHeight(
  fonts: FontsLike,
  style: ComputedStyle,
): number | undefined {
  const size = style.fontSize;
  let own: number;
  try {
    own = faceLineHeight(
      fonts
        .match(style.fontFamily, {
          size,
          weight: style.fontWeight,
          style: style.fontStyle,
        })
        .metrics(size),
    );
  } catch {
    return undefined;
  }
  if (!(own > 0)) return undefined;
  const times = lineHeightOf(fonts, style) / own;
  return Math.abs(times - 1) < 1e-6 ? undefined : Math.max(1e-4, times);
}

/**
 * The font's natural line height in a style, which CSS's number form is
 * converted against. Kept per font manager per style, like a space's
 * advance: a pass asks once a paragraph — 8,800 times at 600 KB — and on
 * CoreText every answer was a call to the native side. Found by the style
 * object first, as `faceExtent` is: the paragraphs of a pass share their
 * styles, and spelling a face into a string key for each was a millisecond
 * of every pass over a long document.
 */
const NATURAL_LINE_HEIGHT = new WeakMap<
  FontsLike,
  { byStyle: WeakMap<ComputedStyle, number>; byFace: Map<string, number> }
>();

export function naturalLineHeight(
  fonts: FontsLike,
  style: ComputedStyle,
): number {
  let cache = NATURAL_LINE_HEIGHT.get(fonts);
  if (!cache) {
    cache = { byStyle: new WeakMap(), byFace: new Map() };
    NATURAL_LINE_HEIGHT.set(fonts, cache);
  }
  const known = cache.byStyle.get(style);
  if (known !== undefined) return known;
  // the font the text is set in, at the size `font-size-adjust` sets it, as
  // its ascent and descent are read (`faceExtent`)
  const size = style.textSize;
  const key = `${style.fontFamily}|${size}|${style.fontWeight}|${style.fontStyle}`;
  // no size is no line, and CoreText reads a size of 0 as twelve points
  let height = size > 0 ? cache.byFace.get(key) : 0;
  if (height === undefined) {
    try {
      const font = fonts.match(style.fontFamily, {
        size,
        weight: style.fontWeight,
        style: style.fontStyle,
      });
      height = faceLineHeight(font.metrics(size, true));
    } catch {
      height = size * 1.2;
    }
    if (cache.byFace.size > 64) cache.byFace.clear();
    cache.byFace.set(key, height);
  }
  cache.byStyle.set(style, height);
  return height;
}

/**
 * A block's strut: the ascent and descent of a line of nothing in its face,
 * the leading its `line-height` adds shared above and below as
 * `ascentOnLine` shares it (CSS 2.1 10.8.1).
 */
export function strutOf(
  fonts: FontsLike,
  style: ComputedStyle,
): InlineDecoration {
  // Text set at no size takes no room of its own, and CoreText reads a
  // size of 0 as its default twelve points, so no face is asked. A line
  // height that is a length is still its box's, all of it leading, half
  // above the baseline and half below (CSS 2.1 10.8.1): a line in a
  // `font-size: 0` block under `line-height: 20px` is 20px tall in every
  // engine, and a number or `normal` comes to none
  if (!(style.fontSize > 0)) {
    if (!style.lineHeightIsLength || style.lineHeight === 'normal') {
      return NO_EXTENT;
    }
    const target = style.lineHeight as number;
    const ascent = ascentOnLine(0, 0, target, hasCentralLines(style));
    return { ascent, descent: target - ascent };
  }
  // the exact one, which `ascentOnLine` rounds where it has to
  const face = exactExtent(fonts, style);
  const target =
    style.lineHeight === 'normal'
      ? naturalLineHeight(fonts, style)
      : style.lineHeightIsLength
        ? (style.lineHeight as number)
        : (style.lineHeight as number) * style.fontSize;
  const ascent = ascentOnLine(
    face.ascent,
    face.descent,
    target,
    hasCentralLines(style),
  );
  return { ascent, descent: target - ascent };
}

/**
 * How far above its baseline an inline box's room on a line reaches: its
 * face's ascent and half its leading (CSS 2.1 10.8.1, CSS Inline 3 5.3),
 * rounded down to a whole pixel, the rest of the leading going below.
 *
 * The spec's halves are exact, and where one is not a whole pixel which
 * side of the grid the text lands on is the user agent's. Blink rounds the
 * half above down (`CalculateLeadingSpace`, core/layout/inline/
 * line_utils.cc): a 13px Arial on an 18px line has 1px of leading over its
 * 15 and 2px under. Split evenly, that box reached half a pixel above the
 * 12px strut beside it, whose 4px of leading divides, and every such line
 * came out 18.5px tall.
 *
 * On a line with a central baseline Blink takes the face's ascent and
 * descent in whole pixels, and so the baseline (`centralLift`): half a line
 * of a whole number of pixels, whatever the font. Rounded about the exact
 * alphabetic one, the central one was up to a pixel off the line's middle,
 * by another amount in each size of font, and so were the items a flex box
 * or a grid lines up by it (WPT's flex-align-baseline-001 to -003).
 *
 * A line as tall as its face is, which `line-height: normal` makes one, has
 * no leading to take back, though the face in whole pixels may be taller:
 * DejaVu Sans is 18.625px tall at 16px, and 15 and 4 in whole ones. Blink's
 * is 19 there, its normal line whole as well, where ours keeps the engine's
 * height; taken for a line shorter than its face, it had its text a pixel
 * out of it.
 */
export function ascentOnLine(
  ascent: number,
  descent: number,
  height: number,
  central = centralLines,
): number {
  if (central) {
    const face = wholePixels({ ascent, descent });
    const own = ascentOnLine(face.ascent, face.descent, height, false);
    return height - ascent - descent < -1e-6 ? own : Math.max(own, face.ascent);
  }
  return ascent + Math.floor((height - ascent - descent) / 2 + 1e-6);
}

/**
 * How far above its baseline a text engine's line reaches, its leading
 * shared as `ascentOnLine` shares it. The engines split it evenly (the
 * contract every text engine owes, a baseline `(height - ascent -
 * descent) / 2 + ascent` down), so a line on its own sits up to a pixel
 * lower than a browser's; one that did not say how tall its face is keeps
 * the engine's.
 */
function lineAscent(natural: TextLayoutLike['lines'][number]): number {
  const { ascent, descent } = natural;
  if (!Number.isFinite(ascent) || !Number.isFinite(descent)) {
    return natural.baseline - natural.y;
  }
  return ascentOnLine(ascent, descent, natural.height);
}

/**
 * How far up a layout drawn whole moves for each of its lines' baselines
 * to be where `lineAscent` puts it. A layout is drawn in one batch, from
 * one origin, so it moves by one amount or not at all: where its lines
 * would move by different amounts — a face of other metrics on one — it
 * keeps the engine's baselines, which are less than a pixel out.
 */
function layoutLift(layout: TextLayoutLike): number {
  let lift = NaN;
  for (const natural of layout.lines) {
    const own = natural.baseline - natural.y - lineAscent(natural);
    if (Number.isNaN(lift)) lift = own;
    else if (Math.abs(own - lift) > 1e-6) return 0;
  }
  return Number.isNaN(lift) ? 0 : lift;
}

/** Where a text `vertical-align` raised goes on its line. */
interface Lift {
  /** How far above the line's baseline its baseline is — above the top
   *  or bottom box's, under one of those. */
  raise: number;
  /** The room its own inline box takes about its baseline. */
  ascent: number;
  descent: number;
  /** A `top` or `bottom` box it is in, aligned with the line box's edge
   *  rather than with anything's baseline, and the room that box's own
   *  font takes: its content on the line adds to it (`finishLine`). */
  edge: {
    box: Box;
    to: 'top' | 'center' | 'bottom';
    ascent: number;
    descent: number;
  } | null;
}

/**
 * The raises `vertical-align` gives a paragraph's inline boxes (CSS 2.1
 * 10.8.1): each from its parent's baseline, so a box inside a raised box is
 * raised with it. `sub` and `super` by a fifth and a third of the parent's
 * font size and a pixel, as browsers set them; `text-top` and `text-bottom`
 * to the edges of the parent's font; `middle` by its middle to half the
 * parent's x-height above its baseline; a length by itself and a
 * percentage of the box's own line height. Worked out once a box a pass.
 */
class Lifts {
  private _boxes = new Map<
    Box,
    { raise: number; edge: Box | null; lead: boolean }
  >();

  constructor(
    private readonly fonts: FontsLike,
    private readonly block: ComputedStyle,
    /** A box's style on the lines these are for: its own, or the one it
     *  has on a first line (`firstLineSetting`). */
    private readonly styleOf: (box: Box) => ComputedStyle = ownStyle,
    /** Whether the lines have the central baseline for their dominant one
     *  (`centralBaseline`), which a box on its baseline is lined up by. */
    private readonly central = false,
  ) {}

  /** Where a text goes, or null for one that is on the line's baseline and
   *  in no box with a line height of its own. */
  of(text: LineText): Lift | null {
    const owner = text.spans.boxAt?.(text.layoutStart);
    const parent = owner?.parent;
    if (!owner || !parent || parent.kind !== 'inline') return null;
    const { raise, edge, lead } = this._box(parent);
    if (!raise && !edge && !lead) return null;
    // the room of every box whose text is in it: no raised box starts or
    // ends inside a fragment, but one it holds may be set larger
    const own = { ...strutOf(this.fonts, this.styleOf(owner)) };
    // and of the inline boxes around it, each about its own baseline: each
    // is on the line with its line height, which the text's may not reach.
    // Not only where one sets a line height of its own: a raised `<sup>`
    // holding a smaller `<a>` — every footnote mark — is as tall on the
    // line as its own font and line height make it (CSS 2.1 10.8)
    if (lead || raise) {
      for (let at: Box | null = parent; at?.kind === 'inline'; at = at.parent) {
        const box = this._box(at);
        const room = strutOf(this.fonts, this.styleOf(at));
        own.ascent = Math.max(own.ascent, room.ascent + box.raise - raise);
        own.descent = Math.max(own.descent, room.descent - box.raise + raise);
        if (box.edge === at) break;
      }
    }
    const natural = text.layout.lines[text.layoutLine];
    let seen = this.styleOf(owner);
    for (const run of natural?.runs ?? []) {
      const at = text.spans.boxAt?.(run.start);
      const style = at && this.styleOf(at);
      if (!style || style === seen) continue;
      seen = style;
      const room = strutOf(this.fonts, style);
      own.ascent = Math.max(own.ascent, room.ascent);
      own.descent = Math.max(own.descent, room.descent);
    }
    return {
      raise,
      ascent: own.ascent,
      descent: own.descent,
      edge: this._room(edge),
    };
  }

  /** Where an inline box's own room is about the line's baseline — its
   *  face at its line height, raised as it is — or null for one on the
   *  baseline, or one the line's edge sets. */
  ofBox(box: Box): { raise: number; ascent: number; descent: number } | null {
    const { raise, edge, lead } = this._box(box);
    if (edge) return null;
    if (!raise && !lead && !tallerStrut(this.fonts, this.block, box)) {
      return null;
    }
    const room = strutOf(this.fonts, this.styleOf(box));
    return { raise, ascent: room.ascent, descent: room.descent };
  }

  /** How far what is in an inline box is raised with it, and the `top` or
   *  `bottom` box that is from, with its own room; null for neither. */
  around(box: Box): Pick<Lift, 'raise' | 'edge'> | null {
    const { raise, edge } = this._box(box);
    return raise || edge ? { raise, edge: this._room(edge) } : null;
  }

  /** A `top` or `bottom` box, and the room it takes itself. */
  private _room(edge: Box | null): Lift['edge'] {
    if (!edge) return null;
    const style = this.styleOf(edge);
    const { ascent, descent } = strutOf(this.fonts, style);
    return { box: edge, to: lineEdgeOf(style) ?? 'bottom', ascent, descent };
  }

  /** The `top` or `bottom` box a box is in, itself included, and how far
   *  its baseline is raised from that box's; null outside one. */
  edgeOf(box: Box): { edge: Box; raise: number } | null {
    const lift = this._box(box);
    return lift.edge ? { edge: lift.edge, raise: lift.raise } : null;
  }

  private _box(box: Box): { raise: number; edge: Box | null; lead: boolean } {
    if (box.kind !== 'inline' || !box.parent) return NO_LIFT;
    const known = this._boxes.get(box);
    if (known) return known;
    const own = ownsLeading(this.fonts, this.block, this.styleOf(box));
    let lift: { raise: number; edge: Box | null; lead: boolean };
    if (lineEdgeOf(this.styleOf(box))) {
      // what is in it is raised from its baseline, which the line's edge
      // sets, whatever is around it
      lift = { raise: 0, edge: box, lead: own };
    } else {
      const up = this._box(box.parent);
      lift = {
        raise: up.raise + this._own(box, box.parent),
        edge: up.edge,
        lead: own || up.lead,
      };
      if (lift.raise && !lift.edge) BOX_RAISES.set(box, lift.raise);
    }
    this._boxes.set(box, lift);
    return lift;
  }

  /** How far a box's own `vertical-align` raises it from its parent's
   *  baseline. */
  private _own(box: Box, parent: Box): number {
    const own = this.styleOf(box);
    const around = this.styleOf(parent);
    return this._aligned(own, around) + shiftRaise(this.fonts, own, around);
  }

  /** And its `alignment-baseline` alone. */
  private _aligned(style: ComputedStyle, parent: ComputedStyle): number {
    const to = alignmentOf(style, parent);
    switch (to) {
      case 'baseline':
      case 'alphabetic':
      case 'ideographic':
      case 'middle':
      case 'central':
      case 'mathematical':
      case 'hanging': {
        // the dominant one on its parent's, each as far above its font's
        // origin as that font has it
        const name =
          to !== 'baseline' ? to : this.central ? 'central' : 'alphabetic';
        return (
          baselineIn(this.fonts, parent, name) -
          baselineIn(this.fonts, style, name)
        );
      }
      case 'text-top':
        return (
          faceExtent(this.fonts, parent).ascent -
          strutOf(this.fonts, style).ascent
        );
      case 'text-bottom':
        return (
          strutOf(this.fonts, style).descent -
          faceExtent(this.fonts, parent).descent
        );
      case '-webkit-baseline-middle': {
        const own = strutOf(this.fonts, style);
        return -(own.ascent - own.descent) / 2;
      }
      case 'box-middle': {
        // half the parent's x-height above its dominant baseline, the
        // central one in a vertical line with one (`atomicRaise`)
        const own = strutOf(this.fonts, style);
        const over = this.central ? centralLift(this.fonts, parent) : 0;
        return (
          over +
          xHeightOf(this.fonts, parent) / 2 -
          (own.ascent - own.descent) / 2
        );
      }
    }
  }
}

const ownStyle = (box: Box): ComputedStyle => box.style;

const NO_LIFT = { raise: 0, edge: null, lead: false };

/**
 * Whether an inline box's own line height sets its line otherwise than the
 * one a paragraph's layout gives its text. That layout sets every run at
 * the block's line height, as a multiple of the run's font's natural one;
 * CSS gives each inline box its own, and the line box holds them all (CSS
 * 2.1 10.8.1). So a box whose own is more makes its line taller, and a box
 * whose own is less makes it shorter than the multiple does, where the
 * multiple is more than the block's line height too: a larger face under
 * a `line-height` length, which every inline box inherits as that length —
 * `font: 11px/15px` on the body and a 14px heading run inline, which the
 * multiple set 19px tall on a line CSS makes 16.5. One whose own is less
 * but which the block's line height holds anyway, a `<code>` in a font
 * with taller natural lines, is left to the one layout: its lines come out
 * the same, and the line at a time costs a long document dear.
 *
 * Asked of every inline box in every paragraph, so it has to cost nothing
 * for the ones that are nothing: a box with its block's line height, family
 * and size is past at once, and any other answer is kept on its style.
 */
function ownsLeading(
  fonts: FontsLike,
  block: ComputedStyle,
  style: ComputedStyle,
): boolean {
  // the block's own face is past at once. A bold or an italic one is not:
  // a paragraph is thick with <strong>, <em> and <a>, and most families'
  // faces share their line metrics, but not every one's — Helvetica Neue
  // Bold reaches 0.975em above its baseline to the regular's 0.952, and
  // Blink, which rounds each to a whole pixel, sets a 12px bold word on a
  // 19.2px line a pixel taller. It is measured once for its style, below.
  if (
    style.lineHeight === block.lineHeight &&
    style.lineHeightIsLength === block.lineHeightIsLength &&
    style.fontSize === block.fontSize &&
    style.fontFamily === block.fontFamily &&
    style.fontWeight === block.fontWeight &&
    style.fontStyle === block.fontStyle
  ) {
    return false;
  }
  const known = LEADS.get(style);
  if (known && known.block === block && known.fonts === fonts) {
    return known.own;
  }
  const multiple =
    lineHeightMultiplier(fonts, block) * naturalLineHeight(fonts, style);
  const height = lineHeightOf(fonts, style);
  const own =
    height > multiple + 0.5 ||
    multiple > Math.max(height, lineHeightOf(fonts, block)) + 0.5;
  LEADS.set(style, { fonts, block, own });
  return own;
}

/** Whether a text is in an inline box that owns its leading
 *  (`ownsLeading`), below the block it is laid out in. */
function inBoxOwningLeading(fonts: FontsLike, block: Box, text: Box): boolean {
  for (let at = text.parent; at && at !== block; at = at.parent) {
    if (at.kind !== 'inline') break;
    if (ownsLeading(fonts, block.style, at.style)) return true;
  }
  return false;
}

const LEADS = new WeakMap<
  ComputedStyle,
  { fonts: FontsLike; block: ComputedStyle; own: boolean }
>();

/**
 * Whether an inline box with no text is taller on its line than the
 * paragraph's own line height: what it holds there, which the engine,
 * which lays out text, gives no room (CSS 2.1 10.8). A box with text is
 * given its face's room with the text, at the paragraph's leading, which
 * `ownsLeading` compares its own line height with; asked of one with none,
 * the border of an empty `<span>` in a large face was drawn over the text
 * above its line, which was as short as the paragraph's. Not asked of a
 * box with text, which the one-layout paths lay out whole: a padded
 * `<code>` in a paragraph would have been laid out a line at a time.
 */
function tallerStrut(
  fonts: FontsLike,
  block: ComputedStyle,
  box: Box,
): boolean {
  if (box.subtreeTextEnd > box.subtreeTextStart) return false;
  const style = box.style;
  if (
    style.fontSize === block.fontSize &&
    style.lineHeight === block.lineHeight
  ) {
    return false;
  }
  const own = strutOf(fonts, style);
  const theirs = strutOf(fonts, block);
  return own.ascent + own.descent > theirs.ascent + theirs.descent + 0.5;
}

/** A style's line height in pixels. */
export function lineHeightOf(fonts: FontsLike, style: ComputedStyle): number {
  if (style.lineHeight === 'normal') return naturalLineHeight(fonts, style);
  return style.lineHeightIsLength
    ? (style.lineHeight as number)
    : (style.lineHeight as number) * style.fontSize;
}

/**
 * A style's x-height, where its font says, or half its size, as `ex` takes
 * it (CSS 2.1 4.3.2). A face whose OS/2 table is older than version 2 —
 * DejaVu's — states none, and the engine's answer is then NaN, which is a
 * number: taken for one, it put an image set `middle` nowhere at all.
 */
function xHeightOf(fonts: FontsLike, style: ComputedStyle): number {
  try {
    const metrics = fonts
      .match(style.fontFamily, {
        size: style.textSize,
        weight: style.fontWeight,
        style: style.fontStyle,
      })
      .metrics(style.textSize) as { xHeight?: number | null };
    const x = metrics.xHeight;
    if (typeof x === 'number' && x > 0) return x;
  } catch {
    // no font to ask
  }
  return style.textSize / 2;
}

/** Whether a line has nothing on it yet. */
function isEmpty(open: {
  x: number;
  indent: number;
  texts: unknown[];
  atomics: unknown[];
}) {
  return open.x === open.indent && !open.texts.length && !open.atomics.length;
}

/** Where a line at `y` next has more room, in the block's own space: the
 *  nearest bottom edge of a float beside it, or null when none is. */
function belowFloats(
  options: InlineOptions,
  y: number,
  height: number,
): number | null {
  const edge = options.floats?.nextEdgeBelow(options.startY + y, height, true);
  return edge == null ? null : Math.max(y + 1, edge - options.startY);
}

/**
 * Whether a line's first word did not fit its room: the line runs past the
 * room — a line's width leaves out the white space it ends on, which hangs,
 * so this is the word, kept whole where `overflow-wrap` says so — or it
 * ends inside a word — between two letters or digits, where no break is
 * allowed, so only a line too narrow for the word put one there. Ideographs
 * and kana break between any two, and are not counted as a word's letters.
 */
function tooNarrow(
  runs: TextRun[],
  end: number,
  width: number,
  room: number,
): boolean {
  let at = 0;
  let before = '';
  let after = '';
  for (const run of runs) {
    const text = run.text;
    if (end > at && end <= at + text.length) before = text[end - at - 1];
    if (end >= at && end < at + text.length) after = text[end - at];
    at += text.length;
  }
  if (WORD_CHAR.test(before) && WORD_CHAR.test(after)) return true;
  return width > room + FIT_SLACK && before !== '';
}

const WORD_CHAR =
  /^(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[\p{L}\p{N}\p{M}]$/u;

function bandAt(
  options: InlineOptions,
  y: number,
  height: number,
): { left: number; right: number } {
  if (!options.floats) return { left: 0, right: options.width };
  // Floats narrow the block's own line, where they reach into it; the
  // formatting context's edges are not this block's, and a block wider than
  // its context — a fixed width in a narrow body — keeps its lines whole.
  const band = options.floats.bandAt(
    options.startY + y,
    height,
    options.originX,
    options.originX + options.width,
    false,
    true,
  );
  return {
    left: Math.max(0, band.left - options.originX),
    right: Math.min(options.width, band.right - options.originX),
  };
}
