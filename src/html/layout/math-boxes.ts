// What a MathML box is to the layout and the paint, kept beside the box as
// everything only a few boxes carry is (`boxes.ts`): which of MathML Core's
// layouts it has, where its baseline came to, and what it draws besides its
// text — a fraction's bar, a radical's sign, an operator stretched to its
// neighbours. The builder sets the role, `layout/math.ts` the rest.
import type { Box } from './boxes.js';

/**
 * Which of MathML Core's algorithms lays a MathML element out (3.1 to 3.5):
 * `row` for `<mrow>` and every element laid out as one, `token` for the text
 * of `<mi>`, `<mn>`, `<mtext>`, `<ms>` and an annotation, `operator` for an
 * `<mo>`, `space` for an `<mspace>`, and `cell` for an `<mtd>`, a table cell
 * whose children are an anonymous `<mrow>`.
 */
export type MathRole =
  | 'row'
  | 'token'
  | 'operator'
  | 'space'
  | 'fraction'
  | 'sqrt'
  | 'root'
  | 'scripts'
  | 'underover'
  | 'multiscripts'
  | 'padded'
  | 'cell';

export const MATH_ROLES = new WeakMap<Box, MathRole>();

/** Set as a tree with a MathML box in it is laid out or painted, as
 *  `framed.any` is: what keeps every other document from asking. */
export const mathml = { any: false };

/** A MathML box's alphabetic baseline, from the top of its border box, as
 *  its layout placed it: what a line, a row of a table and its own parent
 *  align it by (`ownBaseline`, `firstBaselineIn`). */
export const MATH_BASELINES = new WeakMap<Box, number>();

/** The width of a MathML box's content as its layout came to it, at any
 *  width it was offered: a formula does not wrap, so its least and its
 *  most are this (`intrinsicWidth`). */
export const MATH_WIDTHS = new WeakMap<Box, number>();

/** What a MathML box draws besides its text, from the corner of its border
 *  box, in its colour: a bar, or glyphs by their ids in a face. */
export type MathMark =
  | { kind: 'rect'; x: number; y: number; width: number; height: number }
  | {
      kind: 'glyphs';
      face: MathFace;
      size: number;
      /** Where the glyphs' origin is, on their baseline at their
       *  inline-start, and how wide they are together: what a formula set
       *  right to left mirrors. Each glyph is from there. */
      x: number;
      y: number;
      width: number;
      glyphs: { id: number; x: number; y: number }[];
    };

/** The slice of a face a mark is drawn with: its glyphs' outlines, flattened
 *  closed polygons from the glyph's origin, y down (ntk's `Font.outline`). */
export interface MathFace {
  outline(glyph: number, size: number): readonly ArrayLike<number>[];
}

export const MATH_MARKS = new WeakMap<Box, MathMark[]>();

/** An operator its glyphs are drawn for (`MATH_MARKS`), stretched or set
 *  large, whose text is not drawn. */
export const MATH_GLYPH_DRAWN = new WeakSet<Box>();

/** The elements whose text is their content, and laid out as a line of it. */
const TOKENS = new Set([
  'mi',
  'mn',
  'mtext',
  'ms',
  'annotation',
  'annotation-xml',
]);

/** Each MathML element's layout by its tag, `row` for any other. */
const ROLES: Record<string, MathRole> = {
  mo: 'operator',
  mspace: 'space',
  mfrac: 'fraction',
  msqrt: 'sqrt',
  mroot: 'root',
  msub: 'scripts',
  msup: 'scripts',
  msubsup: 'scripts',
  munder: 'underover',
  mover: 'underover',
  munderover: 'underover',
  mmultiscripts: 'multiscripts',
  mpadded: 'padded',
};

/** The role of a MathML element of `display: block math` or `inline math`,
 *  by its tag. */
export function mathRoleOfTag(tag: string): MathRole {
  if (TOKENS.has(tag)) return 'token';
  return ROLES[tag] ?? 'row';
}

/** Whether a role's children are MathML boxes it lays out, rather than text:
 *  a token's are its content, and an `<mspace>` shows none. */
export function holdsMathBoxes(role: MathRole | undefined): boolean {
  return (
    role !== undefined &&
    role !== 'token' &&
    role !== 'operator' &&
    role !== 'space'
  );
}
