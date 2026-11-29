// The OpenType MATH table (OpenType 1.9, "MATH — The Mathematical Typesetting
// Table"): the constants MathML's layout is measured by, a glyph's italic
// correction and top accent attachment, and the larger variants and the
// assemblies a stretchy operator is built from.
//
// Read from the face's own bytes, since no text engine here reads the table:
// ntk's faces carry the fontkit font they were opened as (`fk`), which knows
// where each table is and inflates a WOFF's, and nothing else is asked of it.
// A face that carries none — CoreText's, DirectWrite's — has no table to read,
// and MathML is measured by MathML Core's fallbacks (5.1) there.

/** The constants of MathConstants, in font units, in the table's order. */
const VALUE_NAMES = [
  'mathLeading',
  'axisHeight',
  'accentBaseHeight',
  'flattenedAccentBaseHeight',
  'subscriptShiftDown',
  'subscriptTopMax',
  'subscriptBaselineDropMin',
  'superscriptShiftUp',
  'superscriptShiftUpCramped',
  'superscriptBottomMin',
  'superscriptBaselineDropMax',
  'subSuperscriptGapMin',
  'superscriptBottomMaxWithSubscript',
  'spaceAfterScript',
  'upperLimitGapMin',
  'upperLimitBaselineRiseMin',
  'lowerLimitGapMin',
  'lowerLimitBaselineDropMin',
  'stackTopShiftUp',
  'stackTopDisplayStyleShiftUp',
  'stackBottomShiftDown',
  'stackBottomDisplayStyleShiftDown',
  'stackGapMin',
  'stackDisplayStyleGapMin',
  'stretchStackTopShiftUp',
  'stretchStackBottomShiftDown',
  'stretchStackGapAboveMin',
  'stretchStackGapBelowMin',
  'fractionNumeratorShiftUp',
  'fractionNumeratorDisplayStyleShiftUp',
  'fractionDenominatorShiftDown',
  'fractionDenominatorDisplayStyleShiftDown',
  'fractionNumeratorGapMin',
  'fractionNumDisplayStyleGapMin',
  'fractionRuleThickness',
  'fractionDenominatorGapMin',
  'fractionDenomDisplayStyleGapMin',
  'skewedFractionHorizontalGap',
  'skewedFractionVerticalGap',
  'overbarVerticalGap',
  'overbarRuleThickness',
  'overbarExtraAscender',
  'underbarVerticalGap',
  'underbarRuleThickness',
  'underbarExtraDescender',
  'radicalVerticalGap',
  'radicalDisplayStyleVerticalGap',
  'radicalRuleThickness',
  'radicalExtraAscender',
  'radicalKernBeforeDegree',
  'radicalKernAfterDegree',
] as const;

export type MathConstantName =
  | (typeof VALUE_NAMES)[number]
  | 'scriptPercentScaleDown'
  | 'scriptScriptPercentScaleDown'
  | 'delimitedSubFormulaMinHeight'
  | 'displayOperatorMinHeight'
  | 'radicalDegreeBottomRaisePercent';

/** One part of a glyph assembly (OpenType's GlyphPart), in font units. */
export interface GlyphPart {
  glyph: number;
  startConnector: number;
  endConnector: number;
  fullAdvance: number;
  extender: boolean;
}

/** A glyph's larger forms along one axis: its variants, each with its
 *  advance along the axis, and the assembly it can be built from. */
export interface GlyphConstruction {
  variants: { glyph: number; advance: number }[];
  assembly: { italic: number; parts: GlyphPart[] } | null;
}

export interface MathTable {
  unitsPerEm: number;
  constants: Record<MathConstantName, number>;
  minConnectorOverlap: number;
  italic(glyph: number): number | null;
  topAccent(glyph: number): number | null;
  construction(glyph: number, vertical: boolean): GlyphConstruction | null;
}

/** A fontkit font, as far as this reads it: where a table's bytes are. */
interface FontkitLike {
  unitsPerEm: number;
  directory?: { tables?: Record<string, { length: number } | undefined> };
  _getTableStream?(tag: string): { buffer: Uint8Array; pos: number } | null;
}

const TABLES = new WeakMap<object, MathTable | null>();

/** The MATH table of a face, or null where it has none or none can be read
 *  of it: read once a face. */
export function mathTableOf(face: unknown): MathTable | null {
  if (!face || typeof face !== 'object') return null;
  if (TABLES.has(face)) return TABLES.get(face)!;
  let table: MathTable | null = null;
  try {
    table = readFrom((face as { fk?: FontkitLike }).fk);
  } catch {
    table = null;
  }
  TABLES.set(face, table);
  return table;
}

function readFrom(fk: FontkitLike | undefined): MathTable | null {
  const entry = fk?.directory?.tables?.MATH;
  if (!fk || !entry || typeof fk._getTableStream !== 'function') return null;
  const stream = fk._getTableStream('MATH');
  if (!stream) return null;
  const bytes = stream.buffer.subarray(stream.pos, stream.pos + entry.length);
  return parseMathTable(bytes, fk.unitsPerEm);
}

/** Read a MATH table from its bytes. */
export function parseMathTable(
  bytes: Uint8Array,
  unitsPerEm: number,
): MathTable | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = bytes.byteLength;
  const u16 = (at: number): number => (at + 2 <= size ? view.getUint16(at) : 0);
  const i16 = (at: number): number => (at + 2 <= size ? view.getInt16(at) : 0);
  if (size < 10 || u16(0) !== 1) return null;
  const constantsAt = u16(4);
  const glyphInfoAt = u16(6);
  const variantsAt = u16(8);

  const constants = {} as Record<MathConstantName, number>;
  if (constantsAt) {
    const c = constantsAt;
    constants.scriptPercentScaleDown = i16(c);
    constants.scriptScriptPercentScaleDown = i16(c + 2);
    constants.delimitedSubFormulaMinHeight = u16(c + 4);
    constants.displayOperatorMinHeight = u16(c + 6);
    VALUE_NAMES.forEach((name, i) => {
      constants[name] = i16(c + 8 + i * 4);
    });
    constants.radicalDegreeBottomRaisePercent = i16(
      c + 8 + VALUE_NAMES.length * 4,
    );
  }

  /** A Coverage table's index of a glyph, or -1. */
  const coverage = (at: number, glyph: number): number => {
    if (!at) return -1;
    const format = u16(at);
    if (format === 1) {
      let lo = 0;
      let hi = u16(at + 2) - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const g = u16(at + 4 + mid * 2);
        if (g === glyph) return mid;
        if (g < glyph) lo = mid + 1;
        else hi = mid - 1;
      }
      return -1;
    }
    if (format === 2) {
      let lo = 0;
      let hi = u16(at + 2) - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const r = at + 4 + mid * 6;
        const start = u16(r);
        const end = u16(r + 2);
        if (glyph < start) hi = mid - 1;
        else if (glyph > end) lo = mid + 1;
        else return u16(r + 4) + glyph - start;
      }
    }
    return -1;
  };

  /** A glyph's MathValueRecord in a table of them under a coverage. */
  const valueIn = (at: number, glyph: number): number | null => {
    if (!at) return null;
    const index = coverage(at + u16(at), glyph);
    if (index < 0 || index >= u16(at + 2)) return null;
    return i16(at + 4 + index * 4);
  };
  const italicsAt = glyphInfoAt ? glyphInfoAt + u16(glyphInfoAt) : 0;
  const accentsAt = glyphInfoAt ? glyphInfoAt + u16(glyphInfoAt + 2) : 0;
  const hasItalics = glyphInfoAt !== 0 && u16(glyphInfoAt) !== 0;
  const hasAccents = glyphInfoAt !== 0 && u16(glyphInfoAt + 2) !== 0;

  const minConnectorOverlap = variantsAt ? u16(variantsAt) : 0;
  const constructions = new Map<number, GlyphConstruction | null>();
  const construction = (
    glyph: number,
    vertical: boolean,
  ): GlyphConstruction | null => {
    if (!variantsAt) return null;
    const key = vertical ? glyph : -1 - glyph;
    if (constructions.has(key)) return constructions.get(key)!;
    const v = variantsAt;
    const vertCount = u16(v + 6);
    const horizCount = u16(v + 8);
    const coverageAt = vertical ? u16(v + 2) : u16(v + 4);
    let found: GlyphConstruction | null = null;
    const index = coverageAt ? coverage(v + coverageAt, glyph) : -1;
    if (index >= 0 && index < (vertical ? vertCount : horizCount)) {
      const slot = v + 10 + ((vertical ? 0 : vertCount) + index) * 2;
      const at = v + u16(slot);
      const assemblyAt = u16(at);
      const variantCount = u16(at + 2);
      const variants: GlyphConstruction['variants'] = [];
      for (let i = 0; i < variantCount; i += 1) {
        variants.push({
          glyph: u16(at + 4 + i * 4),
          advance: u16(at + 6 + i * 4),
        });
      }
      let assembly: GlyphConstruction['assembly'] = null;
      if (assemblyAt) {
        const a = at + assemblyAt;
        const partCount = u16(a + 4);
        const parts: GlyphPart[] = [];
        for (let i = 0; i < partCount; i += 1) {
          const p = a + 6 + i * 10;
          parts.push({
            glyph: u16(p),
            startConnector: u16(p + 2),
            endConnector: u16(p + 4),
            fullAdvance: u16(p + 6),
            extender: (u16(p + 8) & 1) === 1,
          });
        }
        assembly = { italic: i16(a), parts };
      }
      found = { variants, assembly };
    }
    constructions.set(key, found);
    return found;
  };

  return {
    unitsPerEm: unitsPerEm || 1000,
    constants,
    minConnectorOverlap,
    italic: (glyph) => (hasItalics ? valueIn(italicsAt, glyph) : null),
    topAccent: (glyph) => (hasAccents ? valueIn(accentsAt, glyph) : null),
    construction,
  };
}
