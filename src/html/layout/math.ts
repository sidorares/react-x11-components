// MathML Core's layout (3.1 to 3.5): each MathML element of `display: block
// math` or `inline math` is laid out by the algorithm of its tag, from the
// metrics of its children's margin boxes — an inline size, an ascent and a
// descent about the alphabetic baseline, the ascent and descent of their ink,
// an italic correction and a top accent attachment — and the constants of the
// first available font's MATH table, or MathML Core's fallbacks for them
// (5.1).
//
// The boxes are the box tree's own blocks: a formula is laid out into them,
// so painting their backgrounds and borders, drawing their text, hit testing,
// the selection and `getBoundingClientRect` are what they are for any block.
// A child is laid out where its parent's content starts and then moved where
// its parent's algorithm puts it (`moveTo`), since an algorithm reads every
// child's metrics before it can place any. A token's text is laid out as a
// block's line, at its widest, and its box is then the ink of its glyphs,
// which is MathML Core's (3.2.1.1) and Chromium's: an `<mi>x</mi>` is an
// x-height tall.
//
// What is drawn besides the text is a mark (`MATH_MARKS`): a fraction's bar,
// a radical's overbar and sign, and an operator stretched or set large,
// whose glyphs are drawn by id from its face's outlines in place of its text.
import { attr, tagOf } from '../dom.js';
import type { Element } from '../dom.js';
import type { ComputedStyle } from '../css/style.js';
import { AUTO, resolve } from '../css/values.js';
import type { Len } from '../css/values.js';
import { mathTableOf } from '../math-table.js';
import type { GlyphConstruction, MathTable } from '../math-table.js';
import {
  INLINE_STRETCH,
  OPERATOR_CATEGORIES,
  OPERATOR_ENTRIES,
} from './math-operators.js';
import {
  MATH_BASELINES,
  MATH_GLYPH_DRAWN,
  MATH_MARKS,
  MATH_ROLES,
  MATH_WIDTHS,
} from './math-boxes.js';
import type { MathFace, MathMark, MathRole } from './math-boxes.js';
import type { Box } from './boxes.js';
import {
  clampWidth,
  containedWidth,
  finishHeight,
  intrinsicWidth,
  layoutAtomicAt,
  layoutFlowAt,
  moveTo,
  positionOutOfFlow,
  resolveEdges,
  stampLayout,
  translate,
} from './block.js';
import type { LayoutContext } from './block.js';
import { firstBaselineIn, gsubLists } from './inline.js';

/** A child's margin box as its parent's algorithm reads it: an inline size,
 *  and about its alphabetic baseline its ascent and descent, those of its
 *  ink, its italic correction and its top accent attachment (3.1.1). */
interface Metrics {
  width: number;
  ascent: number;
  descent: number;
  inkAscent: number;
  inkDescent: number;
  italic: number;
  /** From the margin box's inline-start, or null for none, which reads as
   *  half its inline size. */
  accent: number | null;
}

/** What one of MathML's algorithms made of a box's content: its metrics,
 *  where each child goes — an inline offset from the content's inline-start
 *  and a shift of its baseline toward line-over — and what it draws, from
 *  the content's inline-start and its baseline, y down. */
interface Content extends Metrics {
  placed: Placed[];
  marks: MathMark[];
}

interface Placed {
  box: Box;
  m: Metrics;
  at: number;
  up: number;
}

/** A stretch constraint on an embellished operator (3.1.2): the ink ascent
 *  and descent to cover, along the block axis, or a width along the inline. */
type Stretch =
  | { axis: 'block'; ascent: number; descent: number }
  | { axis: 'inline'; width: number };

// --- faces and constants -----------------------------------------------------

/** The slice of a face the layout reads: ntk's `Font`, which answers all of
 *  it, and another engine's, which may answer only its metrics. */
interface Face extends Partial<MathFace> {
  metrics(size: number): {
    ascent: number;
    descent: number;
    xHeight?: number | null;
  };
  glyphIdFor?(codepoint: number): number | null;
  advanceOf?(glyph: number, size: number): number;
  glyphExtents?(
    glyph: number,
    size: number,
  ): { minX: number; maxX: number; minY: number; maxY: number };
  /** How far up ntk draws a glyph's raster to set the face's ascender on a
   *  whole pixel, which its `glyphExtents` reach as far as. */
  gridShift?(size: number): number;
  unitsPerEm?: number;
  fk?: {
    underlineThickness?: number;
    'OS/2'?: { ySubscriptYOffset?: number; ySuperscriptYOffset?: number };
  };
}

function faceOf(style: ComputedStyle, ctx: LayoutContext): Face | null {
  const fonts = ctx.fonts;
  if (!fonts) return null;
  try {
    return fonts.match(style.fontFamily, {
      size: style.fontSize,
      weight: style.fontWeight,
      style: style.fontStyle,
    }) as unknown as Face;
  } catch {
    return null;
  }
}

/** A glyph's outline at a size, about its origin: what a formula is laid out
 *  by, and not the reach of its raster, which is up to half a pixel more
 *  (`gridShift`): an `x` 9.45 tall was 10.02. */
function outlineExtents(
  face: GlyphFace,
  glyph: number,
  size: number,
): { minY: number; maxY: number } {
  const ext = face.glyphExtents(glyph, size);
  const up = face.gridShift?.(size) ?? 0;
  return {
    minY: ext.minY + Math.max(0, up),
    maxY: ext.maxY + Math.min(0, up),
  };
}

/** A face that can be drawn and measured a glyph at a time. */
function glyphFace(face: Face | null): boolean {
  return (
    !!face &&
    typeof face.glyphIdFor === 'function' &&
    typeof face.advanceOf === 'function' &&
    typeof face.glyphExtents === 'function' &&
    typeof face.outline === 'function'
  );
}

/** The MATH table's constants in device pixels at a size, or MathML Core's
 *  fallbacks for them where the face has no table (5.1). */
interface Constants {
  table: MathTable | null;
  face: Face | null;
  size: number;
  /** Device pixels per font unit. */
  scale: number;
  [name: string]: number | MathTable | Face | null;
}

const CONSTANTS = new WeakMap<object, Map<number, Constants>>();
const NO_FACE = {};

function constantsOf(style: ComputedStyle, ctx: LayoutContext): Constants {
  const face = faceOf(style, ctx);
  const size = style.fontSize;
  const key = face ?? NO_FACE;
  let bySize = CONSTANTS.get(key);
  if (!bySize) CONSTANTS.set(key, (bySize = new Map()));
  const known = bySize.get(size);
  if (known) return known;
  const table = mathTableOf(face);
  const upem = table?.unitsPerEm ?? face?.unitsPerEm ?? 1000;
  const s = size / upem;
  const metrics = face?.metrics(size);
  const xHeight =
    metrics && typeof metrics.xHeight === 'number' && metrics.xHeight > 0
      ? metrics.xHeight
      : size * 0.5;
  const thickness = face?.fk?.underlineThickness;
  // the default rule thickness is the face's underline's, which a face no
  // fontkit reads says nothing of: a twentieth of an em stands for it
  const rule =
    typeof thickness === 'number' && thickness > 0 ? thickness * s : size / 20;
  const os2 = face?.fk?.['OS/2'];
  const em = size;
  const out: Constants = { table, face, size, scale: s };
  const set = (name: string, fallback: number): void => {
    out[name] = table
      ? (table.constants as Record<string, number>)[name] * s
      : fallback;
  };
  out.scriptPercentScaleDown = table?.constants.scriptPercentScaleDown
    ? table.constants.scriptPercentScaleDown / 100
    : 0.71;
  out.scriptScriptPercentScaleDown = table?.constants
    .scriptScriptPercentScaleDown
    ? table.constants.scriptScriptPercentScaleDown / 100
    : 0.5041;
  set('displayOperatorMinHeight', 0);
  set('axisHeight', xHeight / 2);
  set('accentBaseHeight', xHeight);
  set(
    'subscriptShiftDown',
    os2?.ySubscriptYOffset ? os2.ySubscriptYOffset * s : 0,
  );
  set('subscriptTopMax', (4 / 5) * xHeight);
  set('subscriptBaselineDropMin', 0);
  set(
    'superscriptShiftUp',
    os2?.ySuperscriptYOffset ? os2.ySuperscriptYOffset * s : 0,
  );
  set('superscriptShiftUpCramped', 0);
  set('superscriptBottomMin', xHeight / 4);
  set('superscriptBaselineDropMax', 0);
  set('subSuperscriptGapMin', 4 * rule);
  set('superscriptBottomMaxWithSubscript', (4 / 5) * xHeight);
  set('spaceAfterScript', em / 24);
  set('upperLimitGapMin', 0);
  set('upperLimitBaselineRiseMin', 0);
  set('lowerLimitGapMin', 0);
  set('lowerLimitBaselineDropMin', 0);
  set('stackTopShiftUp', 0);
  set('stackTopDisplayStyleShiftUp', 0);
  set('stackBottomShiftDown', 0);
  set('stackBottomDisplayStyleShiftDown', 0);
  set('stackGapMin', 3 * rule);
  set('stackDisplayStyleGapMin', 7 * rule);
  set('stretchStackTopShiftUp', 0);
  set('stretchStackBottomShiftDown', 0);
  set('stretchStackGapAboveMin', 0);
  set('stretchStackGapBelowMin', 0);
  set('fractionNumeratorShiftUp', 0);
  set('fractionNumeratorDisplayStyleShiftUp', 0);
  set('fractionDenominatorShiftDown', 0);
  set('fractionDenominatorDisplayStyleShiftDown', 0);
  set('fractionNumeratorGapMin', rule);
  set('fractionNumDisplayStyleGapMin', 3 * rule);
  set('fractionRuleThickness', rule);
  set('fractionDenominatorGapMin', rule);
  set('fractionDenomDisplayStyleGapMin', 3 * rule);
  set('overbarVerticalGap', 3 * rule);
  set('overbarExtraAscender', rule);
  set('underbarVerticalGap', 3 * rule);
  set('underbarExtraDescender', rule);
  set('radicalVerticalGap', (5 / 4) * rule);
  set('radicalDisplayStyleVerticalGap', rule + xHeight / 4);
  set('radicalRuleThickness', rule);
  set('radicalExtraAscender', rule);
  set('radicalKernBeforeDegree', (5 / 18) * em);
  set('radicalKernAfterDegree', (-10 / 18) * em);
  out.radicalDegreeBottomRaisePercent = table
    ? table.constants.radicalDegreeBottomRaisePercent / 100
    : 0.6;
  bySize.set(size, out);
  return out;
}

/** A constant, in device pixels. */
function k(c: Constants, name: string): number {
  return c[name] as number;
}

// --- the boxes ---------------------------------------------------------------

function inFlow(box: Box): Box[] {
  const out: Box[] = [];
  for (const child of box.children) {
    if (child.outOfFlow || child.kind === 'text' || child.kind === 'break') {
      continue;
    }
    out.push(child);
  }
  return out;
}

const compact = (style: ComputedStyle): boolean =>
  (style.passiveInherited['math-style'] ?? 'normal') === 'compact';

const rtl = (style: ComputedStyle): boolean => style.direction === 'rtl';

/** A box that is no MathML box of `display: block math` or `inline math`
 *  is laid out by CSS, and has no role here. */
function roleOf(box: Box): MathRole | undefined {
  return MATH_ROLES.get(box);
}

/** Whether a box is space-like (3.2.5.1): an `<mtext>`, an `<mspace>`, or a
 *  grouping element or `<mpadded>` all of whose children are. */
function spaceLike(box: Box): boolean {
  const role = roleOf(box);
  if (role === 'space') return true;
  if (role === 'token') return !!box.el && tagOf(box.el) === 'mtext';
  if (role === 'row' || role === 'padded') {
    for (const child of inFlow(box)) if (!spaceLike(child)) return false;
    return true;
  }
  return false;
}

/** The core operator of an embellished operator, or null for a box that is
 *  none (3.2.4.1). */
function coreOf(box: Box): Box | null {
  const role = roleOf(box);
  if (role === 'operator') return box;
  if (
    role === 'scripts' ||
    role === 'underover' ||
    role === 'multiscripts' ||
    role === 'fraction'
  ) {
    const first = inFlow(box)[0];
    return first ? coreOf(first) : null;
  }
  if (role === 'row' || role === 'padded') {
    let found: Box | null = null;
    for (const child of inFlow(box)) {
      if (spaceLike(child)) continue;
      if (found) return null;
      found = child;
    }
    return found ? coreOf(found) : null;
  }
  return null;
}

// --- operators ---------------------------------------------------------------

type Form = 'prefix' | 'infix' | 'postfix';

interface OperatorProps {
  form: Form;
  /** In device pixels. */
  lspace: number;
  rspace: number;
  stretchy: boolean;
  symmetric: boolean;
  largeop: boolean;
  movablelimits: boolean;
  /** The text, where it is all the operator holds. */
  text: string | null;
}

const STRETCHY = 1;
const SYMMETRIC = 2;
const LARGEOP = 4;
const MOVABLELIMITS = 8;

let DICTIONARY: Map<string, number> | null = null;

/** An operator's category in the dictionary by its form's letter and its
 *  characters, or -1. */
function categoryOf(text: string, form: Form): number {
  if (!DICTIONARY) {
    DICTIONARY = new Map();
    OPERATOR_ENTRIES.forEach((entries, category) => {
      for (const entry of entries.split('\u0000')) {
        if (entry) DICTIONARY!.set(entry, category);
      }
    });
  }
  const letter = form === 'infix' ? 'i' : form === 'prefix' ? 'p' : 'x';
  return DICTIONARY.get(letter + text) ?? -1;
}

/** The text of an element, where it holds text alone, with its white space
 *  collapsed and trimmed as a token's is (MathML Core, 2.1.7). */
function textOnly(el: Element | null): string | null {
  if (!el) return null;
  let text = '';
  for (const child of el.children) {
    if (child.type === 'text') text += (child as { data: string }).data;
    else if (child.type !== 'comment') return null;
  }
  return text.replace(/[ \t\n\r\f]+/g, ' ').trim();
}

const OPERATOR_PROPS = new WeakMap<
  Box,
  { serial: number; props: OperatorProps }
>();
let operatorPass = 0;

/** The properties of an embellished operator, from its core `<mo>`: its
 *  attributes where they say, and otherwise its form's entry in the
 *  dictionary (3.2.4.2). */
function operatorOf(core: Box): OperatorProps {
  const kept = OPERATOR_PROPS.get(core);
  if (kept && kept.serial === operatorPass) return kept.props;
  const el = core.el;
  const text = textOnly(el);
  const said = (name: string): string | undefined =>
    el ? attr(el, name)?.toLowerCase() : undefined;
  const formSaid = said('form');
  const explicitForm =
    formSaid === 'prefix' || formSaid === 'infix' || formSaid === 'postfix'
      ? formSaid
      : null;
  const form = explicitForm ?? inferredForm(core);
  let category = -1;
  if (text !== null) {
    let key = text;
    const units = key.length;
    // a character with a negation over it is the character's (B.1)
    if (
      units === 2 &&
      (key.charCodeAt(1) === 0x0338 || key.charCodeAt(1) === 0x20d2)
    ) {
      key = key[0];
    }
    const forced = form === 'infix' && (key === '|' || key === '∼');
    if (!forced && (key.length === 1 || key.length === 2)) {
      category = categoryOf(key, form);
      if (category < 0 && !explicitForm) {
        for (const other of ['infix', 'postfix', 'prefix'] as Form[]) {
          category = categoryOf(key, other);
          if (category >= 0) break;
        }
      }
    }
  }
  const [l, r, flags] =
    category >= 0 ? OPERATOR_CATEGORIES[category] : [5, 5, 0];
  const em = core.style.fontSize;
  const bool = (name: string, flag: number): boolean => {
    const v = said(name);
    if (v === 'true') return true;
    if (v === 'false') return false;
    return (flags & flag) !== 0;
  };
  const space = (name: string, eighteenths: number): number => {
    const dictionary = (eighteenths / 18) * em;
    const len = core.style.mathLengths?.[name];
    // In 64ths of a pixel, as Blink and WebKit keep a length: `lspace=
    // "0.22222em"` is the dictionary's 4/18em there, and a formula that
    // writes out what the dictionary says is drawn as one that does not
    return (
      Math.trunc(
        64 *
          (len === undefined
            ? dictionary
            : resolve(len, dictionary, dictionary)),
      ) / 64
    );
  };
  const props: OperatorProps = {
    form,
    lspace: space('lspace', l),
    rspace: space('rspace', r),
    stretchy: bool('stretchy', STRETCHY),
    symmetric: bool('symmetric', SYMMETRIC),
    largeop: bool('largeop', LARGEOP),
    movablelimits: bool('movablelimits', MOVABLELIMITS),
    text,
  };
  OPERATOR_PROPS.set(core, { serial: operatorPass, props });
  return props;
}

/** An operator's form where it says none (3.2.4.2): by where the outermost
 *  embellished operator it is the core of stands in what holds it. */
function inferredForm(core: Box): Form {
  let outer = core;
  for (let up = core.parent; up && roleOf(up); up = up.parent) {
    if (coreOf(up) !== core) break;
    outer = up;
    // the root of a formula has nothing around it that is a formula
    if (up.el && tagOf(up.el) === 'math') break;
  }
  const parent = outer.parent;
  const role = parent ? roleOf(parent) : undefined;
  if (
    parent &&
    (role === 'row' || role === 'cell' || role === 'padded' || role === 'sqrt')
  ) {
    const kids = inFlow(parent).filter((k) => !spaceLike(k));
    if (kids.length > 1) {
      if (kids[0] === outer) return 'prefix';
      if (kids[kids.length - 1] === outer) return 'postfix';
    }
  } else if (
    parent &&
    (role === 'scripts' || role === 'underover' || role === 'multiscripts') &&
    inFlow(parent)[0] !== outer
  ) {
    return 'postfix';
  }
  return 'infix';
}

/** Whether a single character stretches along the inline axis (Figure 28). */
function inlineAxis(text: string | null): boolean {
  return (
    text !== null && [...text].length === 1 && INLINE_STRETCH.includes(text)
  );
}

/** Whether a box is an embellished operator that stretches, along which
 *  axis: what the row and the under-over layouts stretch (3.3.1.1). */
function stretchAxis(box: Box): 'block' | 'inline' | null {
  const core = coreOf(box);
  if (!core) return null;
  const props = operatorOf(core);
  if (!props.stretchy) return null;
  return inlineAxis(props.text) ? 'inline' : 'block';
}

// --- glyphs ------------------------------------------------------------------

/** A glyph, or glyphs of an assembly, shaped to a size: its inline size, its
 *  ascent and descent about its baseline, its italic correction, and the
 *  glyphs from its origin on the baseline at its inline-start. */
interface Shaped {
  width: number;
  ascent: number;
  descent: number;
  italic: number;
  glyphs: { id: number; x: number; y: number }[];
}

type GlyphFace = ReturnType<typeof asGlyphFace>;

function glyphOf(
  face: GlyphFace,
  id: number,
  size: number,
  italic: number,
): Shaped {
  const ext = outlineExtents(face, id, size);
  return {
    width: face.advanceOf(id, size),
    ascent: -ext.minY,
    descent: ext.maxY,
    italic,
    glyphs: [{ id, x: 0, y: 0 }],
  };
}

function asGlyphFace(face: Face) {
  return face as Face & {
    glyphIdFor(codepoint: number): number | null;
    advanceOf(glyph: number, size: number): number;
    glyphExtents(
      glyph: number,
      size: number,
    ): { minX: number; maxX: number; minY: number; maxY: number };
    outline(glyph: number, size: number): readonly ArrayLike<number>[];
  };
}

/** The pieces a face with no MATH table builds a few delimiters of
 *  (B.4, non-normative): bottom, extender, middle, top. */
const UNICODE_ASSEMBLIES: Record<string, (number | null)[]> = {
  '(': [0x239d, 0x239c, null, 0x239b],
  ')': [0x23a0, 0x239f, null, 0x239e],
  '[': [0x23a3, 0x23a2, null, 0x23a1],
  ']': [0x23a6, 0x23a5, null, 0x23a4],
  '{': [0x23a9, 0x23aa, 0x23a8, 0x23a7],
  '}': [0x23ad, 0x23aa, 0x23ac, 0x23ab],
  '⌈': [0x23a2, 0x23a2, null, 0x23a1],
  '⌉': [0x23a5, 0x23a5, null, 0x23a4],
  '⌊': [0x23a3, 0x23a2, null, 0x23a2],
  '⌋': [0x23a6, 0x23a5, null, 0x23a5],
  '|': [0x7c, 0x7c, null, 0x7c],
  '‖': [0x2016, 0x2016, null, 0x2016],
  '∫': [0x2321, 0x23ae, null, 0x2320],
};

/** A construction made of Unicode's pieces, for a face that has them and no
 *  MATH table: each part as tall as its ink, meeting the next with no
 *  overlap. */
function unicodeConstruction(
  face: GlyphFace,
  text: string,
  upem: number,
): GlyphConstruction | null {
  const pieces = UNICODE_ASSEMBLIES[text];
  if (!pieces) return null;
  const parts: GlyphConstruction['assembly'] = { italic: 0, parts: [] };
  const [bottom, extender, middle, top] = pieces;
  const at = (cp: number | null, isExtender: boolean) => {
    if (cp === null) return true;
    const id = face.glyphIdFor(cp);
    if (id === null || id === undefined) return false;
    const ext = outlineExtents(face, id, upem);
    parts.parts.push({
      glyph: id,
      startConnector: 0,
      endConnector: 0,
      fullAdvance: Math.max(0, ext.maxY - ext.minY),
      extender: isExtender,
    });
    return true;
  };
  if (
    !at(bottom, false) ||
    !at(extender, true) ||
    (middle !== null && (!at(middle, false) || !at(extender, true))) ||
    !at(top, false)
  ) {
    return null;
  }
  return { variants: [], assembly: parts };
}

/**
 * Shape a stretchy glyph to `target` along an axis (5.3.2): the glyph where
 * it is as large already, the first of its variants that is, or its
 * assembly, and the last tried where none reaches. Null where the face has
 * no construction for the glyph along the axis.
 */
function shapeStretchy(
  c: Constants,
  text: string,
  id: number,
  vertical: boolean,
  target: number,
): Shaped | null {
  const face = asGlyphFace(c.face!);
  const size = c.size;
  const s = c.scale;
  const table = c.table;
  const italicOf = (glyph: number) => (table?.italic(glyph) ?? 0) * s;
  const construction =
    table?.construction(id, vertical) ??
    (vertical && !table ? unicodeConstruction(face, text, 1 / s) : null);
  if (!construction) return null;
  const base = glyphOf(face, id, size, italicOf(id));
  const along = (g: Shaped) => (vertical ? g.ascent + g.descent : g.width);
  if (along(base) >= target) return base;
  let last = base;
  for (const variant of construction.variants) {
    last = glyphOf(face, variant.glyph, size, italicOf(variant.glyph));
    if (variant.advance * s >= target) return last;
  }
  const assembly = construction.assembly;
  if (assembly) {
    const shaped = shapeAssembly(
      face,
      size,
      s,
      table?.minConnectorOverlap ?? 0,
      assembly.parts,
      vertical,
      target,
    );
    if (shaped) {
      shaped.italic = assembly.italic * s;
      return shaped;
    }
  }
  return last;
}

/** A glyph assembly built to `target` (5.3.1), or null where it is no valid
 *  one. Its parts are bottom to top, or left to right. */
function shapeAssembly(
  face: GlyphFace,
  size: number,
  s: number,
  overlapUnits: number,
  parts: NonNullable<GlyphConstruction['assembly']>['parts'],
  vertical: boolean,
  target: number,
): Shaped | null {
  const omin = overlapUnits * s;
  let nExt = 0;
  let nNonExt = 0;
  let sExt = 0;
  let sNonExt = 0;
  // a part too short where it meets the next to overlap it by the least
  // there is (5.3.1). MathML Core holds every connector to it, and the
  // first part's start and the last's end meet nothing, so every face sets
  // them to 0: held to the letter, STIX Two Math's braces and arrows have
  // no assembly, where Chromium builds them
  const last = parts.length - 1;
  for (let i = 0; i <= last; i += 1) {
    if (
      (i > 0 && parts[i].startConnector < overlapUnits) ||
      (i < last && parts[i].endConnector < overlapUnits)
    ) {
      return null;
    }
  }
  for (const part of parts) {
    if (part.extender) {
      nExt += 1;
      sExt += part.fullAdvance * s;
    } else {
      nNonExt += 1;
      sNonExt += part.fullAdvance * s;
    }
  }
  const sExtNonOverlapping = sExt - omin * nExt;
  if (nExt === 0 || sExtNonOverlapping <= 0) return null;
  const rmin = Math.max(
    0,
    Math.ceil((target - sNonExt + omin * (nNonExt - 1)) / sExtNonOverlapping),
  );
  // the parts in their order, each extender `rmin` times
  const sequence: (typeof parts)[number][] = [];
  for (const part of parts) {
    const times = part.extender ? rmin : 1;
    for (let i = 0; i < times; i += 1) sequence.push(part);
  }
  const count = sequence.length;
  let omax = 0;
  if (count > 1) {
    const total = sNonExt + rmin * sExt;
    omax = (total - target) / (count - 1);
    for (let i = 0; i + 1 < count; i += 1) {
      omax = Math.min(
        omax,
        sequence[i].endConnector * s,
        sequence[i + 1].startConnector * s,
      );
    }
    omax = Math.max(omax, omin);
  }
  let size2 = 0;
  for (const part of sequence) size2 += part.fullAdvance * s;
  size2 -= omax * (count - 1);
  const glyphs: Shaped['glyphs'] = [];
  let width = 0;
  let ascent = 0;
  let descent = 0;
  if (vertical) {
    // bottom up, each part's ink standing on where the last left off
    let y = 0;
    for (const part of sequence) {
      const ext = outlineExtents(face, part.glyph, size);
      glyphs.push({ id: part.glyph, x: 0, y: y - ext.maxY });
      width = Math.max(width, face.advanceOf(part.glyph, size));
      y -= part.fullAdvance * s - omax;
    }
    ascent = size2;
  } else {
    // the parts' own ascents and descents, which a brace drawn above the
    // baseline has below zero
    ascent = -Infinity;
    descent = -Infinity;
    let x = 0;
    for (const part of sequence) {
      const ext = outlineExtents(face, part.glyph, size);
      glyphs.push({ id: part.glyph, x, y: 0 });
      ascent = Math.max(ascent, -ext.minY);
      descent = Math.max(descent, ext.maxY);
      x += part.fullAdvance * s - omax;
    }
    if (!Number.isFinite(ascent)) ascent = descent = 0;
    width = size2;
  }
  return { width, ascent, descent, italic: 0, glyphs };
}

/**
 * The widest a glyph stretched along the block axis can be: its own advance,
 * its variants' and its assembly's parts' (5.3.2). Chromium makes a stretchy
 * operator's box and a radical's sign this wide whatever it is stretched to,
 * since its box is as wide as its widest content (`ComputeMinMaxSizes`), and
 * draws the glyph at its start.
 */
function preferredWidth(c: Constants, text: string, id: number): number {
  const face = asGlyphFace(c.face!);
  let width = face.advanceOf(id, c.size);
  const construction =
    c.table?.construction(id, true) ??
    (!c.table ? unicodeConstruction(face, text, 1 / c.scale) : null);
  if (!construction) return width;
  for (const v of construction.variants) {
    width = Math.max(width, face.advanceOf(v.glyph, c.size));
  }
  for (const part of construction.assembly?.parts ?? []) {
    width = Math.max(width, face.advanceOf(part.glyph, c.size));
  }
  return width;
}

/** The glyph a single character is drawn with in the face, mirrored in a
 *  right-to-left formula: as the character Unicode mirrors it to, or where
 *  it has none by the face's own mirrored form (5.3, "get a glyph"). */
function glyphFor(
  c: Constants,
  text: string,
  style: ComputedStyle,
  ctx: LayoutContext,
): number | null {
  if (!glyphFace(c.face)) return null;
  const cps = [...text];
  if (cps.length !== 1) return null;
  let cp = cps[0].codePointAt(0)!;
  if (rtl(style)) {
    const other = MIRRORS[cp];
    if (other !== undefined) cp = other;
    else {
      const own = mirroredGlyph(c.face!, text, style, ctx);
      if (own !== null) return own;
    }
  }
  const id = asGlyphFace(c.face!).glyphIdFor(cp);
  return id === null || id === undefined ? null : id;
}

/** The glyph a face's `rtlm` feature gives a character no other mirrors, a
 *  radical's sign say (WPT's radicals/glyph-level-mirroring), or null where
 *  its file lists none, or changes nothing by it. Asked of the engine once a
 *  face and character. */
function mirroredGlyph(
  face: object,
  text: string,
  style: ComputedStyle,
  ctx: LayoutContext,
): number | null {
  let kept = MIRRORED.get(face);
  if (!kept) MIRRORED.set(face, (kept = new Map()));
  let glyph = kept.get(text);
  if (glyph === undefined) {
    glyph = null;
    if (ctx.fonts && gsubLists(face, 'rtlm')) {
      const run = {
        family: style.fontFamily,
        size: style.fontSize,
        weight: style.fontWeight,
        style: style.fontStyle === 'normal' ? 'normal' : 'italic',
      } as const;
      const layout = ctx.fonts.layout(
        [{ ...run, text, features: { rtlm: 1 } }],
        run,
        {},
      );
      const shaped = layout.lines[0]?.runs[0]?.run as unknown as
        { glyphs?: readonly { id: number }[] } | undefined;
      if (shaped?.glyphs?.length === 1) glyph = shaped.glyphs[0].id;
    }
    kept.set(text, glyph);
  }
  return glyph;
}

const MIRRORED = new WeakMap<object, Map<string, number | null>>();

const MIRRORS: Record<number, number> = {
  0x28: 0x29,
  0x29: 0x28,
  0x5b: 0x5d,
  0x5d: 0x5b,
  0x7b: 0x7d,
  0x7d: 0x7b,
  0x3c: 0x3e,
  0x3e: 0x3c,
  0x2308: 0x2309,
  0x2309: 0x2308,
  0x230a: 0x230b,
  0x230b: 0x230a,
  0x27e8: 0x27e9,
  0x27e9: 0x27e8,
  0x2192: 0x2190,
  0x2190: 0x2192,
};

// --- laying out --------------------------------------------------------------

/**
 * Lay out a MathML box that the flow it is in lays out — a formula's root,
 * inline or a block, or an `<mtd>` — with its border box at its place and
 * width already given (`layoutBoxAt`). A root of `display: block math` sets
 * its content in the middle of its content box (MathML Core, 2.1.1), and a
 * cell where its `text-align` says.
 */
export function layoutMathAt(
  box: Box,
  ctx: LayoutContext,
  role: MathRole,
  contentWidth: number,
): void {
  operatorPass += 1;
  const avail = Number.isFinite(contentWidth) ? contentWidth : 0;
  const outer = unlimited;
  unlimited = !Number.isFinite(contentWidth);
  const content =
    role === 'cell'
      ? rowContent(box, inFlow(box), ctx, avail, null)
      : contentOf(box, role, ctx, avail, null);
  unlimited = outer;
  // a token is laid out as wide as its text, which is no width of the box a
  // flex box or a grid gave another (WPT's css-flexbox/
  // flex-item-z-ordering-003)
  if (Number.isFinite(contentWidth)) {
    box.width = contentWidth + box.horizontalExtra;
  }
  finishHeight(box, content.ascent + content.descent);
  let inset = 0;
  if (Number.isFinite(contentWidth)) {
    const room = contentWidth - content.width;
    if (role === 'cell') inset = room * alignOf(box.style);
    else if (
      box.style.display === 'block' &&
      box.el &&
      tagOf(box.el) === 'math'
    ) {
      // centred safely: content wider than its box starts at its start,
      // where a scroll can reach all of it, whatever width it is given
      inset = Math.max(0, room) / 2;
    }
  }
  if (!Number.isFinite(inset)) inset = 0;
  settle(box, content, inset, contentWidth);
  placeOutOfFlow(box, ctx);
}

/** Whether the formula being laid out has no width to give: what is no
 *  MathML box in it is then as wide as its content is at its widest, which
 *  the formula's width is worked out from, and only a percentage is of
 *  nothing. */
let unlimited = false;

/** A MathML box's absolutely positioned children, laid out against their
 *  containing blocks once its flow is, from the start of its content box
 *  where they say no place of their own (3.1.2, "Lay out absolutely and
 *  fixed positioned boxes"). */
function placeOutOfFlow(box: Box, ctx: LayoutContext): void {
  for (const child of box.children) {
    if (child.outOfFlow) positionOutOfFlow(child, box, ctx, false);
  }
}

/** Where a cell sets its row across its content box, as a fraction of the
 *  room it leaves. */
function alignOf(style: ComputedStyle): number {
  const align = String(style.textAlign);
  const right = rtl(style);
  if (align.includes('center')) return 0.5;
  if (align.includes('right')) return 1;
  if (align.includes('left')) return 0;
  if (align === 'end') return right ? 0 : 1;
  return right ? 1 : 0;
}

/** Place a box's content in its content box, `inset` along it from its
 *  inline-start, and note its baseline, width and marks. */
function settle(
  box: Box,
  content: Content,
  inset: number,
  contentWidth: number,
): void {
  const top = box.y + box.borderTop + box.padTop;
  const left = box.x + box.borderLeft + box.padLeft;
  const baseline = top + content.ascent;
  const width = Number.isFinite(contentWidth) ? contentWidth : content.width;
  const backwards = rtl(box.style);
  for (const p of content.placed) {
    const at = backwards ? width - inset - (p.at + p.m.width) : inset + p.at;
    moveTo(
      p.box,
      left + at + p.box.marginLeft,
      baseline - p.up - p.m.ascent + p.box.marginTop,
    );
  }
  MATH_BASELINES.set(box, box.borderTop + box.padTop + content.ascent);
  MATH_WIDTHS.set(box, content.width);
  if (content.marks.length) {
    const ox = box.borderLeft + box.padLeft;
    const oy = box.borderTop + box.padTop + content.ascent;
    MATH_MARKS.set(
      box,
      content.marks.map((mark) =>
        mark.kind === 'rect'
          ? {
              ...mark,
              x: backwards
                ? ox + width - inset - mark.x - mark.width
                : ox + inset + mark.x,
              y: oy + mark.y,
            }
          : {
              ...mark,
              x: backwards
                ? ox + width - inset - mark.x - mark.width
                : ox + inset + mark.x,
              y: oy + mark.y,
            },
      ),
    );
  } else MATH_MARKS.delete(box);
}

/**
 * Lay a child of a MathML box out where `x`, `y` is, and read its margin
 * box: a MathML box by its algorithm, any other box as CSS lays it out at
 * its own width (3.1), a table set on the math axis about its middle (3.5).
 */
function layoutChild(
  child: Box,
  ctx: LayoutContext,
  avail: number,
  stretch: Stretch | null,
): Metrics {
  resolveEdges(child, avail);
  const role = roleOf(child);
  if (role !== undefined && role !== 'cell') {
    return layoutMathBox(child, ctx, role, avail, stretch);
  }
  if (child.kind === 'inline') {
    return {
      width: 0,
      ascent: 0,
      descent: 0,
      inkAscent: 0,
      inkDescent: 0,
      italic: 0,
      accent: null,
    };
  }
  // a formula wraps nowhere, and neither does a block of text in one: at its
  // row's width again, less what floating point lost of it, an annotation
  // broke at its hyphen
  const own = child.kind === 'block' && child.style.width === AUTO;
  layoutAtomicAt(child, ctx, own || unlimited ? Infinity : avail);
  const height = child.height;
  let ascent: number;
  if (child.kind === 'table' && child.el && tagOf(child.el) === 'mtable') {
    ascent = height / 2 + k(constantsOf(child.style, ctx), 'axisHeight');
  } else {
    const found = firstBaselineIn(child);
    ascent = found === null ? height : found - child.y;
  }
  ascent += child.marginTop;
  const descent = height + child.marginTop + child.marginBottom - ascent;
  return {
    width: child.width + child.marginLeft + child.marginRight,
    ascent,
    descent,
    inkAscent: ascent,
    inkDescent: descent,
    italic: 0,
    accent: null,
  };
}

/** Lay out a MathML child: its content by its algorithm, its border box
 *  around that, at the place `layoutChild` was asked for, and its margin
 *  box's metrics. */
function layoutMathBox(
  box: Box,
  ctx: LayoutContext,
  role: MathRole,
  avail: number,
  stretch: Stretch | null,
): Metrics {
  stampLayout(box);
  const content = contentOf(box, role, ctx, avail, stretch);
  const style = box.style;
  // the content box takes a width or a height said for it (3.1.2)
  // as though it held nothing, under size containment, but its intrinsic
  // inline size (CSS Containment 2, 3.2)
  let width = containedWidth(box) ?? content.width;
  if (style.width !== AUTO) {
    const said = Math.max(0, resolve(style.width, avail, 0));
    width =
      style.boxSizing === 'border-box'
        ? Math.max(0, said - box.horizontalExtra)
        : said;
  }
  box.width = clampWidth(box, width + box.horizontalExtra, avail);
  finishHeight(box, content.ascent + content.descent);
  // a fraction and limits are centred in a content box of another width,
  // over both its sides where they overflow it (3.3.2, 3.4.2), and every
  // other element's content starts at its inline-start (3.1.2)
  const inner = box.width - box.horizontalExtra;
  const centred = role === 'fraction' || role === 'underover';
  settle(box, content, centred ? (inner - content.width) / 2 : 0, inner);
  // a fraction's bar is as wide as its content box, whatever its numerator
  // and its denominator come to (3.3.2)
  if (role === 'fraction' && inner !== content.width) {
    const marks = MATH_MARKS.get(box);
    if (marks) {
      const ox = box.borderLeft + box.padLeft;
      MATH_MARKS.set(
        box,
        marks.map((mark) =>
          mark.kind === 'rect' ? { ...mark, x: ox, width: inner } : mark,
        ),
      );
    }
  }
  // a token's text is its own line, laid out as wide as it is, which
  // `settle` moves nothing of: right to left, its right edge is at the
  // content box's, the inline-start, whether the box is wider than it or it
  // overflows the box to the left (WPT's width-height-002 and -005)
  const room = inner - content.width;
  if (room !== 0 && rtl(style) && (role === 'token' || role === 'operator')) {
    const { x, y } = box;
    translate(box, room, 0);
    box.x = x;
    box.y = y;
  }
  placeOutOfFlow(box, ctx);
  const above = box.marginTop + box.borderTop + box.padTop + content.ascent;
  const below = box.height + box.marginTop + box.marginBottom - above;
  return {
    width: box.width + box.marginLeft + box.marginRight,
    ascent: above,
    descent: below,
    // its margins are in its ink, as Chromium has them: a child with a
    // margin is placed as one as tall as its margin box (WPT's margin-003)
    inkAscent:
      box.marginTop +
      (box.borderTop > 0
        ? box.borderTop + box.padTop + content.ascent
        : content.inkAscent),
    inkDescent:
      box.marginBottom +
      (box.borderBottom > 0
        ? box.height - box.borderTop - box.padTop - content.ascent
        : content.inkDescent),
    italic: content.italic
      ? content.italic + box.padRight + box.borderRight + box.marginRight
      : 0,
    accent:
      content.accent === null
        ? null
        : content.accent + box.marginLeft + box.borderLeft + box.padLeft,
  };
}

function contentOf(
  box: Box,
  role: MathRole,
  ctx: LayoutContext,
  avail: number,
  stretch: Stretch | null,
): Content {
  const kids = inFlow(box);
  switch (role) {
    case 'token':
      return tokenContent(box, ctx);
    case 'operator':
      return operatorContent(box, ctx, stretch);
    case 'space':
      return spaceContent(box);
    case 'fraction':
      return kids.length === 2
        ? fractionContent(box, kids, ctx, avail, stretch)
        : rowContent(box, kids, ctx, avail, stretch);
    case 'sqrt':
      return radicalContent(box, kids, null, ctx, avail);
    case 'root':
      return kids.length === 2
        ? radicalContent(box, [kids[0]], kids[1], ctx, avail)
        : rowContent(box, kids, ctx, avail, stretch);
    case 'scripts':
    case 'underover':
    case 'multiscripts':
      return scriptsContent(box, role, kids, ctx, avail, stretch);
    case 'padded':
      return paddedContent(box, kids, ctx, avail, stretch);
    default:
      return rowContent(box, kids, ctx, avail, stretch);
  }
}

function contentFrom(
  m: Metrics,
  placed: Placed[] = [],
  marks: MathMark[] = [],
): Content {
  return { ...m, placed, marks };
}

// --- mrow --------------------------------------------------------------------

/**
 * The row (3.3.1): its children side by side on its baseline, and the
 * spaces an embellished operator's dictionary entry gives it either side.
 * Its stretchy operators are laid out after the rest, stretched to cover
 * their ink (3.3.1.1). No gap is left for a slanted child's italic
 * correction, which MathML Core has and Chromium does not: `<mi>x</mi>`
 * before an `<mo>` is where Chromium puts it.
 */
function rowContent(
  box: Box,
  kids: Box[],
  ctx: LayoutContext,
  avail: number,
  stretch: Stretch | null,
): Content {
  const metrics = new Map<Box, Metrics>();
  if (stretch) {
    // an embellished row hands its constraint to its operator
    const core = coreOf(box);
    for (const kid of kids) {
      metrics.set(
        kid,
        layoutChild(
          kid,
          ctx,
          avail,
          core && coreOf(kid) === core ? stretch : null,
        ),
      );
    }
  } else {
    const toStretch: Box[] = [];
    let ascent = 0;
    let descent = 0;
    for (const kid of kids) {
      if (stretchAxis(kid) === 'block') {
        toStretch.push(kid);
        continue;
      }
      const m = layoutChild(kid, ctx, avail, null);
      metrics.set(kid, m);
      ascent = Math.max(ascent, m.inkAscent);
      descent = Math.max(descent, m.inkDescent);
    }
    if (toStretch.length) {
      // with nothing else in the row, what its operators come to stretched
      // to nothing is what they stretch to (MathML Core 3.3.1.2, "if
      // L_NotToStretch is empty"): an `<mrow>` that is an embellished
      // operator holds its other children, an `<mspace>` beside its `<mo>`,
      // which its operator is then stretched over (WPT's
      // embellished-operator-004)
      if (metrics.size === 0) {
        ascent = 0;
        descent = 0;
        for (const kid of toStretch) {
          const m = layoutChild(kid, ctx, avail, {
            axis: 'block',
            ascent: 0,
            descent: 0,
          });
          ascent = Math.max(ascent, m.inkAscent);
          descent = Math.max(descent, m.inkDescent);
        }
      }
      for (const kid of toStretch) {
        metrics.set(
          kid,
          layoutChild(kid, ctx, avail, { axis: 'block', ascent, descent }),
        );
      }
    }
  }
  const addSpace =
    (!!box.el && tagOf(box.el) === 'math') || coreOf(box) === null;
  let offset = 0;
  let ascent = 0;
  let descent = 0;
  let inkAscent = 0;
  let inkDescent = 0;
  const placed: Placed[] = [];
  for (const kid of kids) {
    const m = metrics.get(kid)!;
    const core = coreOf(kid);
    const op = core && addSpace ? operatorOf(core) : null;
    if (op) offset += op.lspace;
    placed.push({ box: kid, m, at: offset, up: 0 });
    offset += m.width;
    if (op) offset += op.rspace;
    ascent = Math.max(ascent, m.ascent);
    descent = Math.max(descent, m.descent);
    inkAscent = Math.max(inkAscent, m.inkAscent);
    inkDescent = Math.max(inkDescent, m.inkDescent);
  }
  return contentFrom(
    {
      width: offset,
      ascent,
      descent,
      inkAscent,
      inkDescent,
      italic: placed.length === 1 ? placed[0].m.italic : 0,
      accent:
        placed.length === 1 && placed[0].m.accent !== null
          ? placed[0].at + placed[0].m.accent
          : null,
    },
    placed,
  );
}

// --- tokens ------------------------------------------------------------------

/**
 * A token's text, laid out as a block's line at its widest (3.2.1.1). Where
 * all it holds is text, its box is its glyphs' ink about their baseline, and
 * a single glyph gives it the italic correction and the top accent
 * attachment its MATH table has; anything else is the block it lays out as.
 */
function tokenContent(box: Box, ctx: LayoutContext): Content {
  // what its last layout came to is no answer to what this one asks
  MATH_WIDTHS.delete(box);
  MATH_BASELINES.delete(box);
  const x = box.x;
  const y = box.y;
  layoutFlowAt(box, ctx, Infinity, x, y);
  const width = Math.max(0, intrinsicWidth(box, undefined, undefined, ctx));
  layoutFlowAt(box, ctx, width + box.horizontalExtra, x, y);
  const contentTop = y + box.borderTop + box.padTop;
  const lines = box.lines;
  const textOnly =
    !!lines &&
    lines.length === 1 &&
    lines[0].atomics.length === 0 &&
    box.children.every((c) => c.kind === 'text');
  if (textOnly) {
    const line = lines[0];
    const ink = lineInk(line, x + box.borderLeft + box.padLeft);
    const baseline = line.y + line.baseline;
    if (ink) {
      const inkAscent = Math.max(0, baseline - ink.top);
      const inkDescent = Math.max(0, ink.bottom - baseline);
      // the text on its baseline at the ink's top
      translate(box, 0, contentTop + inkAscent - baseline);
      box.x = x;
      box.y = y;
      return contentFrom({
        width,
        ascent: inkAscent,
        descent: inkDescent,
        inkAscent,
        inkDescent,
        // Chromium reads no italic correction of a token's glyph, and
        // sets a superscript against the base's advance
        italic: 0,
        accent: ink.accent,
      });
    }
    // a face that hands no glyphs over: its line's ascent and descent
    const ascent = baseline - contentTop;
    const descent = line.y + line.height - baseline;
    return contentFrom({
      width,
      ascent,
      descent,
      inkAscent: ascent,
      inkDescent: descent,
      italic: 0,
      accent: null,
    });
  }
  const height = box.height - box.verticalExtra;
  const found = firstBaselineIn(box);
  const ascent = found === null ? height : found - contentTop;
  return contentFrom({
    width,
    ascent,
    descent: height - ascent,
    inkAscent: ascent,
    inkDescent: height - ascent,
    italic: 0,
    accent: null,
  });
}

/** A run of a line as ntk lays it out: its glyphs, its face and its size. */
interface InkRun {
  x: number;
  run?: {
    font?: Face;
    size?: number;
    glyphs?: { id: number; ax: number; dx: number; dy: number }[];
  };
}

/**
 * The ink of a line's glyphs, top and bottom in document coordinates, and,
 * for a single glyph, its italic correction and top accent attachment; null
 * where a run hands no glyphs over, as CoreText's do not.
 */
function lineInk(
  line: {
    texts: {
      layout: {
        lines: { x: number; baseline: number; runs: unknown[] }[];
      };
      layoutLine: number;
      drawX: number;
      drawY: number;
    }[];
  },
  /** The content box's inline-start, which the accent is measured from. */
  left: number,
): {
  top: number;
  bottom: number;
  italic: number;
  accent: number | null;
} | null {
  let top = Infinity;
  let bottom = -Infinity;
  let count = 0;
  let italic = 0;
  let accent: number | null = null;
  for (const text of line.texts) {
    const laid = text.layout.lines[text.layoutLine];
    if (!laid) continue;
    for (const r of laid.runs as InkRun[]) {
      const run = r.run;
      const font = run?.font;
      if (
        !run ||
        !Array.isArray(run.glyphs) ||
        typeof run.size !== 'number' ||
        !font ||
        typeof font.glyphExtents !== 'function'
      ) {
        return null;
      }
      let pen = text.drawX + laid.x + r.x;
      for (const g of run.glyphs) {
        const ext = outlineExtents(font as GlyphFace, g.id, run.size);
        const gy = text.drawY + laid.baseline - g.dy;
        if (ext.maxY > ext.minY) {
          top = Math.min(top, gy + ext.minY);
          bottom = Math.max(bottom, gy + ext.maxY);
        }
        count += 1;
        const table = mathTableOf(font);
        if (table) {
          const s = run.size / table.unitsPerEm;
          italic = (table.italic(g.id) ?? 0) * s;
          const a = table.topAccent(g.id);
          accent = a === null ? null : pen + g.dx + a * s;
        }
        pen += g.ax;
      }
    }
  }
  if (count === 0) {
    const first = line.texts[0];
    if (!first) return null;
    const laid = first.layout.lines[first.layoutLine];
    const y = first.drawY + (laid?.baseline ?? 0);
    return { top: y, bottom: y, italic: 0, accent: null };
  }
  if (!Number.isFinite(top)) {
    const first = line.texts[0];
    const laid = first.layout.lines[first.layoutLine];
    top = bottom = first.drawY + laid.baseline;
  }
  return {
    top,
    bottom,
    italic: count === 1 ? italic : 0,
    accent: count === 1 && accent !== null ? accent - left : null,
  };
}

// --- mo ----------------------------------------------------------------------

/**
 * An operator (3.2.4.3): a stretchy one, where its neighbours give it a
 * size, shaped to it along its axis; a large one in display style shaped to
 * `displayOperatorMinHeight`; and any other, or one its face cannot shape,
 * as a token.
 */
function operatorContent(
  box: Box,
  ctx: LayoutContext,
  stretch: Stretch | null,
): Content {
  MATH_GLYPH_DRAWN.delete(box);
  const token = tokenContent(box, ctx);
  const props = operatorOf(box);
  const text = props.text;
  if (text === null) return token;
  const c = constantsOf(box.style, ctx);
  if (!glyphFace(c.face)) return token;
  const id = glyphFor(c, text, box.style, ctx);
  if (id === null) return token;
  const axis = inlineAxis(text) ? 'inline' : 'block';
  const axisHeight = k(c, 'axisHeight');
  // a stretchy operator along the block axis is as wide as it can be made
  const wide =
    props.stretchy && axis === 'block' ? preferredWidth(c, text, id) : 0;
  if (wide > token.width) token.width = wide;
  let shaped: Shaped | null = null;
  let shift = 0;
  if (props.stretchy && stretch && stretch.axis === axis) {
    if (axis === 'inline' && stretch.axis === 'inline') {
      shaped = shapeStretchy(c, text, id, false, stretch.width);
    } else if (stretch.axis === 'block') {
      let tAscent = stretch.ascent;
      let tDescent = stretch.descent;
      if (props.symmetric) {
        const half = Math.max(tAscent - axisHeight, tDescent + axisHeight);
        tAscent = half + axisHeight;
        tDescent = half - axisHeight;
      }
      const g = glyphOf(asGlyphFace(c.face!), id, c.size, 0);
      const height = g.ascent + g.descent;
      const lengths = box.style.mathLengths;
      let minsize =
        lengths?.minsize !== undefined
          ? resolve(lengths.minsize, height, height)
          : height;
      let maxsize =
        lengths?.maxsize !== undefined
          ? resolve(lengths.maxsize, height, Infinity)
          : Infinity;
      if (minsize < 0) minsize = 0;
      if (maxsize < minsize) maxsize = minsize;
      const t = tAscent + tDescent;
      if (t <= 0) {
        tAscent = minsize / 2 + axisHeight;
        tDescent = minsize - tAscent;
      } else if (t < minsize) {
        tAscent = Math.max(
          0,
          ((tAscent - axisHeight) * minsize) / t + axisHeight,
        );
        tDescent = minsize - tAscent;
      } else if (maxsize < t) {
        tAscent = Math.max(
          0,
          ((tAscent - axisHeight) * maxsize) / t + axisHeight,
        );
        tDescent = maxsize - tAscent;
      }
      shaped = shapeStretchy(c, text, id, true, tAscent + tDescent);
      if (shaped) {
        shift = (shaped.ascent - shaped.descent - (tAscent - tDescent)) / 2;
      }
    }
  } else if (props.largeop && !compact(box.style)) {
    shaped = shapeStretchy(c, text, id, true, k(c, 'displayOperatorMinHeight'));
    if (shaped && props.symmetric) {
      shift = (shaped.ascent - shaped.descent - 2 * axisHeight) / 2;
    }
  }
  if (!shaped) return token;
  MATH_GLYPH_DRAWN.add(box);
  const ascent = shaped.ascent - shift;
  const descent = shaped.descent + shift;
  return contentFrom(
    {
      width: Math.max(shaped.width, wide),
      ascent,
      descent,
      inkAscent: ascent,
      inkDescent: descent,
      italic: shaped.italic,
      accent: null,
    },
    [],
    [
      {
        kind: 'glyphs',
        face: c.face as MathFace,
        size: c.size,
        x: 0,
        y: shift,
        width: shaped.width,
        glyphs: shaped.glyphs,
      },
    ],
  );
}

// --- mspace ------------------------------------------------------------------

/** An `<mspace>` (3.2.5): its width and its height, and its `height`
 *  attribute's ascent above the baseline, what is left below it. */
function spaceContent(box: Box): Content {
  const style = box.style;
  const width =
    style.width === AUTO ? 0 : Math.max(0, resolve(style.width, 0, 0));
  const height =
    style.height === AUTO ? 0 : Math.max(0, resolve(style.height, 0, 0));
  const said = style.mathLengths?.height;
  const ascent = said === undefined ? 0 : Math.max(0, resolve(said, 0, 0));
  const descent = height - ascent;
  return contentFrom({
    width,
    ascent,
    descent,
    inkAscent: ascent,
    inkDescent: descent,
    italic: 0,
    accent: null,
  });
}

// --- mfrac -------------------------------------------------------------------

/** A fraction (3.3.2): its numerator over its denominator, centred on each
 *  other, and a bar on the math axis between them where it has one. */
function fractionContent(
  box: Box,
  kids: Box[],
  ctx: LayoutContext,
  avail: number,
  stretch: Stretch | null,
): Content {
  const c = constantsOf(box.style, ctx);
  const num = layoutChild(kids[0], ctx, avail, stretch);
  const den = layoutChild(kids[1], ctx, avail, null);
  const width = Math.max(num.width, den.width);
  const normal = !compact(box.style);
  const axis = k(c, 'axisHeight');
  const defaultThickness = k(c, 'fractionRuleThickness');
  const said = box.style.mathLengths?.linethickness;
  const thickness = Math.max(
    0,
    said === undefined
      ? defaultThickness
      : resolve(said, defaultThickness, defaultThickness),
  );
  let numShift: number;
  let denShift: number;
  let ascent: number;
  let descent: number;
  const marks: MathMark[] = [];
  if (thickness > 0) {
    numShift = Math.max(
      k(
        c,
        normal
          ? 'fractionNumeratorDisplayStyleShiftUp'
          : 'fractionNumeratorShiftUp',
      ),
      axis +
        thickness / 2 +
        k(
          c,
          normal ? 'fractionNumDisplayStyleGapMin' : 'fractionNumeratorGapMin',
        ) +
        num.inkDescent,
    );
    denShift = Math.max(
      k(
        c,
        normal
          ? 'fractionDenominatorDisplayStyleShiftDown'
          : 'fractionDenominatorShiftDown',
      ),
      thickness / 2 +
        k(
          c,
          normal
            ? 'fractionDenomDisplayStyleGapMin'
            : 'fractionDenominatorGapMin',
        ) +
        den.inkAscent -
        axis,
    );
    ascent = Math.max(
      numShift + num.ascent,
      -denShift + den.ascent,
      axis + thickness / 2,
    );
    descent = Math.max(
      -numShift + num.descent,
      denShift + den.descent,
      -axis + thickness / 2,
      0,
    );
    if (box.style.visibility === 'visible') {
      marks.push({
        kind: 'rect',
        x: 0,
        y: -axis - thickness / 2,
        width,
        height: thickness,
      });
    }
  } else {
    numShift = k(c, normal ? 'stackTopDisplayStyleShiftUp' : 'stackTopShiftUp');
    denShift = k(
      c,
      normal ? 'stackBottomDisplayStyleShiftDown' : 'stackBottomShiftDown',
    );
    const gap = denShift - den.inkAscent + (numShift - num.inkDescent);
    const gapMin = k(c, normal ? 'stackDisplayStyleGapMin' : 'stackGapMin');
    const delta = gapMin - gap;
    if (delta > 0) {
      numShift += delta / 2;
      denShift += delta - delta / 2;
    }
    ascent = Math.max(numShift + num.ascent, -denShift + den.ascent);
    descent = Math.max(-numShift + num.descent, denShift + den.descent, 0);
  }
  return contentFrom(
    {
      width,
      ascent,
      descent,
      inkAscent: ascent,
      inkDescent: descent,
      italic: 0,
      accent: null,
    },
    [
      { box: kids[0], m: num, at: (width - num.width) / 2, up: numShift },
      { box: kids[1], m: den, at: (width - den.width) / 2, up: -denShift },
    ],
    marks,
  );
}

// --- msqrt, mroot ------------------------------------------------------------

/**
 * A radical (3.3.3): its base beside the sign, under an overbar the sign
 * reaches, and an `<mroot>`'s index over the sign's left, raised by the
 * face's percent of the radical's height.
 */
function radicalContent(
  box: Box,
  kids: Box[],
  index: Box | null,
  ctx: LayoutContext,
  avail: number,
): Content {
  const c = constantsOf(box.style, ctx);
  let base: Content;
  if (index === null) base = rowContent(box, kids, ctx, avail, null);
  else {
    const m = layoutChild(kids[0], ctx, avail, null);
    base = contentFrom(m, [{ box: kids[0], m, at: 0, up: 0 }]);
  }
  const gap = k(
    c,
    compact(box.style)
      ? 'radicalVerticalGap'
      : 'radicalDisplayStyleVerticalGap',
  );
  const rule = k(c, 'radicalRuleThickness');
  const extra = k(c, 'radicalExtraAscender');
  const target = rule + gap + base.inkAscent + base.inkDescent;
  // the sign, stretched where its face can, and otherwise as it is
  let sign: Shaped | null = null;
  const id = glyphFor(c, '√', box.style, ctx);
  if (id !== null) {
    sign =
      shapeStretchy(c, '√', id, true, target) ??
      glyphOf(asGlyphFace(c.face!), id, c.size, 0);
  }
  const signWidth = sign?.width ?? 0;
  // the sign's box as wide as its widest form, which Chromium has
  const signBox =
    id === null
      ? signWidth
      : Math.max(signWidth, preferredWidth(c, '\u221a', id));
  const signHeight = sign ? sign.ascent + sign.descent : target;
  const ascent = Math.max(base.ascent, base.inkAscent + gap + rule + extra);
  const descent = Math.max(base.descent, signHeight + extra - ascent);
  const marks: MathMark[] = [];
  const barTop = -ascent + extra;
  const visible = box.style.visibility === 'visible';
  if (visible) {
    marks.push({
      kind: 'rect',
      x: signWidth,
      y: barTop,
      width: base.width,
      height: rule,
    });
    if (sign) {
      marks.push({
        kind: 'glyphs',
        face: c.face as MathFace,
        size: c.size,
        x: 0,
        y: barTop + sign.ascent,
        width: sign.width,
        glyphs: sign.glyphs,
      });
    }
  }
  const placed: Placed[] = base.placed.map((p) => ({
    ...p,
    at: p.at + signWidth,
  }));
  const radical: Metrics = {
    width: signBox + base.width,
    ascent,
    descent,
    inkAscent: ascent,
    inkDescent: descent,
    italic: 0,
    accent: null,
  };
  if (index === null) return contentFrom(radical, placed, marks);
  // the index over the sign's left
  const m = layoutChild(index, ctx, avail, null);
  const before = Math.max(0, k(c, 'radicalKernBeforeDegree'));
  const after = Math.max(-m.width, k(c, 'radicalKernAfterDegree'));
  const raise = k(c, 'radicalDegreeBottomRaisePercent') * (ascent + descent);
  const indexUp = raise - descent + m.descent;
  const shift = before + m.width + after;
  return contentFrom(
    {
      width: shift + radical.width,
      ascent: Math.max(ascent, indexUp + m.ascent),
      descent: Math.max(descent, m.descent - indexUp),
      inkAscent: Math.max(ascent, indexUp + m.inkAscent),
      inkDescent: Math.max(descent, m.inkDescent - indexUp),
      italic: 0,
      accent: null,
    },
    [
      { box: index, m, at: before, up: indexUp },
      ...placed.map((p) => ({ ...p, at: p.at + shift })),
    ],
    marks.map((mark) => ({ ...mark, x: mark.x + shift })),
  );
}

// --- scripts and limits ------------------------------------------------------

/** Whether a box is an embellished operator whose core has a property. */
function coreHas(box: Box, property: 'largeop' | 'movablelimits'): boolean {
  const core = coreOf(box);
  return !!core && operatorOf(core)[property];
}

function scriptsContent(
  box: Box,
  role: MathRole,
  kids: Box[],
  ctx: LayoutContext,
  avail: number,
  stretch: Stretch | null,
): Content {
  const tag = box.el ? tagOf(box.el) : '';
  const want =
    tag === 'msub' || tag === 'msup' || tag === 'munder' || tag === 'mover'
      ? 2
      : tag === 'msubsup' || tag === 'munderover'
        ? 3
        : -1;
  if (role === 'multiscripts')
    return multiscriptsContent(box, kids, ctx, avail, stretch);
  if (kids.length !== want) return rowContent(box, kids, ctx, avail, stretch);
  const c = constantsOf(box.style, ctx);
  if (role === 'underover') {
    // limits that move go where scripts go, in compact style (3.4.2)
    if (!(compact(box.style) && coreHas(kids[0], 'movablelimits'))) {
      return underOverContent(box, tag, kids, ctx, avail, stretch, c);
    }
  }
  const base = layoutChild(kids[0], ctx, avail, stretch);
  const under =
    tag === 'msub' ||
    tag === 'msubsup' ||
    tag === 'munder' ||
    tag === 'munderover';
  const over = !(tag === 'msub' || tag === 'munder');
  const sub = under ? layoutChild(kids[1], ctx, avail, null) : null;
  const sup = over ? layoutChild(kids[under ? 2 : 1], ctx, avail, null) : null;
  const largeop = coreHas(kids[0], 'largeop');
  const shifts = scriptShifts(box, c, base, sub, sup);
  const largeItalic = largeop ? base.italic : 0;
  const italic = largeop ? 0 : base.italic;
  const space = k(c, 'spaceAfterScript');
  const placed: Placed[] = [{ box: kids[0], m: base, at: 0, up: 0 }];
  let width = base.width;
  let ascent = base.ascent;
  let descent = base.descent;
  let inkAscent = base.inkAscent;
  let inkDescent = base.inkDescent;
  if (sub) {
    placed.push({
      box: kids[1],
      m: sub,
      at: base.width - largeItalic,
      up: -shifts.sub,
    });
    width = Math.max(width, base.width - largeItalic + sub.width + space);
    ascent = Math.max(ascent, sub.ascent - shifts.sub);
    descent = Math.max(descent, sub.descent + shifts.sub);
    inkAscent = Math.max(inkAscent, sub.inkAscent - shifts.sub);
    inkDescent = Math.max(inkDescent, sub.inkDescent + shifts.sub);
  }
  if (sup) {
    placed.push({
      box: kids[under ? 2 : 1],
      m: sup,
      at: base.width + italic,
      up: shifts.sup,
    });
    width = Math.max(width, base.width + italic + sup.width + space);
    ascent = Math.max(ascent, sup.ascent + shifts.sup);
    descent = Math.max(descent, sup.descent - shifts.sup);
    inkAscent = Math.max(inkAscent, sup.inkAscent + shifts.sup);
    inkDescent = Math.max(inkDescent, sup.inkDescent - shifts.sup);
  }
  return contentFrom(
    { width, ascent, descent, inkAscent, inkDescent, italic: 0, accent: null },
    placed,
  );
}

/** How far a subscript goes down and a superscript up (3.4.1). */
function scriptShifts(
  box: Box,
  c: Constants,
  base: Metrics,
  sub: Metrics | null,
  sup: Metrics | null,
): { sub: number; sup: number } {
  let subShift = 0;
  let supShift = 0;
  if (sub) {
    subShift = Math.max(
      k(c, 'subscriptShiftDown'),
      sub.inkAscent - k(c, 'subscriptTopMax'),
      k(c, 'subscriptBaselineDropMin') + base.inkDescent,
    );
  }
  if (sup) {
    const cramped =
      (box.style.passiveInherited['math-shift'] ?? 'normal') === 'compact';
    supShift = Math.max(
      k(c, cramped ? 'superscriptShiftUpCramped' : 'superscriptShiftUp'),
      k(c, 'superscriptBottomMin') + sup.inkDescent,
      base.inkAscent - k(c, 'superscriptBaselineDropMax'),
    );
  }
  if (sub && sup) {
    const gap = subShift - sub.inkAscent + (supShift - sup.inkDescent);
    const min = k(c, 'subSuperscriptGapMin');
    if (gap < min) {
      let delta =
        k(c, 'superscriptBottomMaxWithSubscript') - (supShift - sup.inkDescent);
      if (delta > 0) {
        delta = Math.min(delta, min - gap);
        supShift += delta;
      }
      const left =
        min - (subShift - sub.inkAscent + (supShift - sup.inkDescent));
      if (left > 0) subShift += left;
    }
  }
  return { sub: subShift, sup: supShift };
}

/** Limits under and over their base, centred on it (3.4.2): stretched
 *  along the inline axis to the widest of them where they stretch. */
function underOverContent(
  box: Box,
  tag: string,
  kids: Box[],
  ctx: LayoutContext,
  avail: number,
  stretch: Stretch | null,
  c: Constants,
): Content {
  const hasUnder = tag !== 'mover';
  const hasOver = tag !== 'munder';
  const metrics = new Map<Box, Metrics>();
  if (stretch) {
    metrics.set(kids[0], layoutChild(kids[0], ctx, avail, stretch));
    for (const kid of kids.slice(1))
      metrics.set(kid, layoutChild(kid, ctx, avail, null));
  } else {
    const toStretch = kids.filter((kid) => stretchAxis(kid) === 'inline');
    let widest = 0;
    for (const kid of kids) {
      if (toStretch.includes(kid)) continue;
      const m = layoutChild(kid, ctx, avail, null);
      metrics.set(kid, m);
      widest = Math.max(widest, m.width);
    }
    for (const kid of toStretch) {
      metrics.set(
        kid,
        layoutChild(kid, ctx, avail, { axis: 'inline', width: widest }),
      );
    }
  }
  const base = metrics.get(kids[0])!;
  const under = hasUnder ? metrics.get(kids[1])! : null;
  const over = hasOver ? metrics.get(kids[hasUnder ? 2 : 1])! : null;
  const largeop = coreHas(kids[0], 'largeop');
  const stretchyInline = stretchAxis(kids[0]) === 'inline';
  const largeItalic = largeop ? base.italic : 0;
  const el = box.el!;
  const accentunder = (attr(el, 'accentunder') ?? '').toLowerCase() === 'true';
  const accent = (attr(el, 'accent') ?? '').toLowerCase() === 'true';
  // the extent of each about the base's centre, inline-start negative
  let min = -base.width / 2;
  let max = base.width / 2;
  if (under) {
    min = Math.min(min, -under.width / 2 - largeItalic / 2);
    max = Math.max(max, under.width / 2 - largeItalic / 2);
  }
  let overAttach = 0;
  if (over) {
    overAttach = over.accent ?? over.width / 2;
    min = Math.min(min, -overAttach + largeItalic / 2);
    max = Math.max(max, over.width - overAttach + largeItalic / 2);
  }
  const width = max - min;
  const placed: Placed[] = [
    { box: kids[0], m: base, at: -min - base.width / 2, up: 0 },
  ];
  let ascent = base.ascent;
  let descent = base.descent;
  let inkAscent = base.inkAscent;
  let inkDescent = base.inkDescent;
  if (under) {
    // at least a gap from the base's ink to the limit's, and at least a
    // drop from it to the limit's baseline (Blink's `GetUnderOverVertical
    // Parameters`, which MathML Core's three cases are). A bar's case has
    // no least: a script whose ink is all to one side of its baseline, a
    // brace, comes as near as the gap, as in Chromium
    let least = -Infinity;
    let gap: number;
    let extra = 0;
    if (largeop) {
      least = k(c, 'lowerLimitBaselineDropMin');
      gap = k(c, 'lowerLimitGapMin');
    } else if (stretchyInline) {
      // the gap below the stretched base, which is the underscript's, and
      // the one above it the overscript's (OpenType's MathConstants)
      least = k(c, 'stretchStackBottomShiftDown');
      gap = k(c, 'stretchStackGapBelowMin');
    } else {
      gap = accentunder ? 0 : k(c, 'underbarVerticalGap');
      extra = k(c, 'underbarExtraDescender');
    }
    const shift = Math.max(least, gap + under.ascent);
    const down = base.inkDescent + shift;
    placed.push({
      box: kids[1],
      m: under,
      at: -min - under.width / 2 - largeItalic / 2,
      up: -down,
    });
    ascent = Math.max(ascent, under.ascent - down);
    descent = Math.max(descent, under.descent + down + extra);
    inkAscent = Math.max(inkAscent, under.inkAscent - down);
    inkDescent = Math.max(inkDescent, under.inkDescent + down + extra);
  }
  if (over) {
    let least = -Infinity;
    let gap: number;
    let extra = 0;
    if (largeop) {
      least = k(c, 'upperLimitBaselineRiseMin');
      gap = k(c, 'upperLimitGapMin');
    } else if (stretchyInline) {
      least = k(c, 'stretchStackTopShiftUp');
      gap = k(c, 'stretchStackGapAboveMin');
    } else {
      // an accent's bottom at least the face's accent base height up, and
      // a limit a gap above the base's ink
      gap = accent
        ? Math.max(0, k(c, 'accentBaseHeight') - base.inkAscent)
        : k(c, 'overbarVerticalGap');
      extra = k(c, 'overbarExtraAscender');
    }
    const shift = Math.max(least, gap + over.descent);
    const up = base.inkAscent + shift;
    placed.push({
      box: kids[hasUnder ? 2 : 1],
      m: over,
      at: -min - overAttach + largeItalic / 2,
      up,
    });
    ascent = Math.max(ascent, over.ascent + up + extra);
    descent = Math.max(descent, over.descent - up);
    inkAscent = Math.max(inkAscent, over.inkAscent + up + extra);
    inkDescent = Math.max(inkDescent, over.inkDescent - up);
  }
  return contentFrom(
    {
      width,
      ascent,
      descent,
      inkAscent,
      inkDescent,
      italic: 0,
      accent: base.accent === null ? null : base.accent - min - base.width / 2,
    },
    placed,
  );
}

/** Scripts before and after a base, in pairs (3.4.3). */
function multiscriptsContent(
  box: Box,
  kids: Box[],
  ctx: LayoutContext,
  avail: number,
  stretch: Stretch | null,
): Content {
  const prescriptsAt = kids.findIndex(
    (kid) => !!kid.el && tagOf(kid.el) === 'mprescripts',
  );
  const post = prescriptsAt < 0 ? kids.slice(1) : kids.slice(1, prescriptsAt);
  const pre = prescriptsAt < 0 ? [] : kids.slice(prescriptsAt + 1);
  if (
    kids.length === 0 ||
    prescriptsAt === 0 ||
    post.length % 2 !== 0 ||
    pre.length % 2 !== 0 ||
    pre.some((kid) => !!kid.el && tagOf(kid.el) === 'mprescripts')
  ) {
    return rowContent(box, kids, ctx, avail, stretch);
  }
  const c = constantsOf(box.style, ctx);
  const base = layoutChild(kids[0], ctx, avail, stretch);
  const largeop = coreHas(kids[0], 'largeop');
  const largeItalic = largeop ? base.italic : 0;
  const italic = largeop ? 0 : base.italic;
  const pair = (list: Box[]) => {
    const out: { sub: Box; sup: Box; subM: Metrics; supM: Metrics }[] = [];
    for (let i = 0; i < list.length; i += 2) {
      out.push({
        sub: list[i],
        sup: list[i + 1],
        subM: layoutChild(list[i], ctx, avail, null),
        supM: layoutChild(list[i + 1], ctx, avail, null),
      });
    }
    return out;
  };
  const prePairs = pair(pre);
  const postPairs = pair(post);
  let subShift = 0;
  let supShift = 0;
  for (const p of [...prePairs, ...postPairs]) {
    const s = scriptShifts(box, c, base, p.subM, p.supM);
    subShift = Math.max(subShift, s.sub);
    supShift = Math.max(supShift, s.sup);
  }
  const space = k(c, 'spaceAfterScript');
  const placed: Placed[] = [];
  let offset = 0;
  let ascent = base.ascent;
  let descent = base.descent;
  let inkAscent = base.inkAscent;
  let inkDescent = base.inkDescent;
  const note = (m: Metrics, up: number) => {
    ascent = Math.max(ascent, m.ascent + up);
    descent = Math.max(descent, m.descent - up);
    inkAscent = Math.max(inkAscent, m.inkAscent + up);
    inkDescent = Math.max(inkDescent, m.inkDescent - up);
  };
  for (const p of prePairs) {
    offset += space;
    const wide = Math.max(p.subM.width, p.supM.width);
    placed.push({
      box: p.sub,
      m: p.subM,
      at: offset + wide - p.subM.width,
      up: -subShift,
    });
    placed.push({
      box: p.sup,
      m: p.supM,
      at: offset + wide - p.supM.width,
      up: supShift,
    });
    note(p.subM, -subShift);
    note(p.supM, supShift);
    offset += wide;
  }
  placed.push({ box: kids[0], m: base, at: offset, up: 0 });
  // the `<mprescripts>` at the base's start edge, on its baseline, taking
  // no room, as every engine places it (WPT's subsup-6): after the base, it
  // was where the first postscript is
  if (prescriptsAt > 0) {
    const m = layoutChild(kids[prescriptsAt], ctx, avail, null);
    placed.push({ box: kids[prescriptsAt], m, at: offset, up: 0 });
  }
  offset += base.width;
  let width = offset;
  for (const p of postPairs) {
    const wide = Math.max(p.subM.width, p.supM.width);
    placed.push({
      box: p.sub,
      m: p.subM,
      at: offset - largeItalic,
      up: -subShift,
    });
    placed.push({ box: p.sup, m: p.supM, at: offset + italic, up: supShift });
    note(p.subM, -subShift);
    note(p.supM, supShift);
    width = Math.max(
      width,
      offset - largeItalic + p.subM.width,
      offset + italic + p.supM.width,
    );
    offset += wide + space;
    width = Math.max(width, offset);
  }
  return contentFrom(
    { width, ascent, descent, inkAscent, inkDescent, italic: 0, accent: null },
    placed,
  );
}

// --- mpadded -----------------------------------------------------------------

/** An `<mpadded>` (3.3.6): its children as a row, in a box of the width,
 *  the height and the depth it says, moved along by its `lspace` and up by
 *  its `voffset`. */
function paddedContent(
  box: Box,
  kids: Box[],
  ctx: LayoutContext,
  avail: number,
  stretch: Stretch | null,
): Content {
  const inner = rowContent(box, kids, ctx, avail, stretch);
  const lengths = box.style.mathLengths;
  const length = (name: string, fallback: number, clamp: boolean): number => {
    const len: Len | undefined = lengths?.[name];
    if (len === undefined || typeof len !== 'number') return fallback;
    return clamp ? Math.max(0, len) : len;
  };
  const ascent = length('height', inner.ascent, true);
  const descent = length('depth', inner.descent, true);
  const lspace = length('lspace', 0, true);
  const voffset = length('voffset', 0, false);
  const width =
    box.style.width === AUTO
      ? inner.width
      : Math.max(0, resolve(box.style.width, 0, 0));
  return contentFrom(
    {
      width,
      ascent,
      descent,
      inkAscent: ascent,
      inkDescent: descent,
      italic: 0,
      accent: null,
    },
    inner.placed.map((p) => ({ ...p, at: p.at + lspace, up: p.up + voffset })),
  );
}
