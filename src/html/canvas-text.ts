// What a canvas's 2d context asks of the text engine. A canvas's pixels are
// the page realm's (`scripts/raster.ts`), so text cannot be drawn on them from
// here: a context's text goes through the realm's compositor like any shape,
// and all this answers is what a string measures and how much of each pixel
// it covers.
//
// `layout.coverage()` is that answer on every engine, which is what it was
// made for: text drawn where a 2d context is not. The realm sets a string
// finer than it draws it, so that one raster can be drawn at any fraction of
// a pixel and through any matrix (`canvasRaster` in `dom.ts`).

import { canvasFontText } from './computed.js';
import { stretchKeyword } from './css/values.js';
import { scriptFontFace } from './css/parse.js';
import type { FontFaceInit } from './css/parse.js';
import { fontQuery } from './css/style.js';
import type { Cascade } from './css/cascade.js';
import type { ComputedStyle } from './css/style.js';
import { directionOf, embeddingLevelsOf } from './direction.js';
import { Element } from './dom.js';
import { fileBaselines } from './font-baselines.js';
import type { BaseFace } from './font-baselines.js';
import type { WebFonts } from './fonts.js';
import { fontAxes } from './layout/axes.js';
import { SMALL_CAPS_SCALE, fontOf, hasSmallCaps } from './layout/inline.js';
import { openTypeLanguage } from './layout/opentype-language.js';
import type { FontsLike } from './layout/inline.js';
import { onlyOf } from './text-cut.js';
import { strokeOf } from './text-stroke.js';

/** What the element a canvas is drawn by lends it. */
export interface CanvasTextHost {
  fonts(): FontsLike | null;
  cascade(): Cascade | null;
  styleOf(element: Element): ComputedStyle | null;
  /** Brings the styles up to date, as a page's read of a style does: a
   *  `font` is read against the canvas's style and the root's as they are
   *  now, not as the last build left them. */
  styled?(): void;
  readonly webFonts: WebFonts;
  /** Where the faces are not the document's, the set families are read
   *  through: a worker's (`forWorker`). */
  readonly families?: WebFonts;
}

/** How a context sets a string, which no font says. */
export interface TextSetting {
  direction: 'ltr' | 'rtl';
  /** In CSS pixels, as is `wordSpacing`. */
  letterSpacing: number;
  wordSpacing: number;
  /** The `font-kerning` of the context: 'none' turns it off. */
  kerning: string;
  /** `fontVariantCaps`' OpenType feature, or null. */
  caps: string | null;
  /** The context's language, a BCP 47 tag, or '' for none. */
  language?: string;
}

/** The font's lengths at a size. */
interface FontLengths {
  ascent: number;
  descent: number;
  emAscent: number;
  emDescent: number;
  /** The hanging and ideographic baselines above the alphabetic one, where
   *  the font's BASE table says. */
  hanging?: number;
  ideographic?: number;
}

/** The slice of a face's font file this reads, where the engine's face
 *  holds one (ntk's fontkit font): structural, and absent elsewhere. */
interface FileFace {
  fk?: {
    unitsPerEm?: number;
    'OS/2'?: {
      typoAscender?: number;
      typoDescender?: number;
      fsSelection?: { useTypoMetrics?: boolean };
    };
  };
}

/**
 * What a font's file says of its lengths that its engine's metrics do not:
 * its typographic ascent and descent where it asks for them
 * (`USE_TYPO_METRICS`, which every browser honours and ntk's metrics, the
 * `hhea` table's, do not), and its hanging and ideographic baselines from
 * its BASE table, in em. Null where the face reads out no file.
 */
function fileLengths(face: FileFace): {
  ascent?: number;
  descent?: number;
  hanging?: number;
  ideographic?: number;
} | null {
  const file = face.fk;
  const em = file?.unitsPerEm;
  if (!file || !(typeof em === 'number' && em > 0)) return null;
  const out: ReturnType<typeof fileLengths> = {};
  const os2 = file['OS/2'];
  if (
    os2?.fsSelection?.useTypoMetrics &&
    typeof os2.typoAscender === 'number' &&
    typeof os2.typoDescender === 'number'
  ) {
    out!.ascent = os2.typoAscender / em;
    out!.descent = -os2.typoDescender / em;
  }
  const { hanging, ideographic } = fileBaselines(face as BaseFace);
  if (hanging !== undefined) out!.hanging = hanging;
  if (ideographic !== undefined) out!.ideographic = ideographic;
  return out;
}

/** A string's coverage (`layout.coverage`), a byte a pixel. */
export interface TextRaster extends FontLengths {
  width: number;
  height: number;
  data: Uint8Array;
  /** Where the string's start on its baseline is in the raster. */
  x: number;
  y: number;
  /** How far the string advances, at this raster's size. */
  advance: number;
}

/** What a canvas's font comes to: as its context reads it, and its size. */
export interface CanvasFont {
  text: string;
  size: number;
  /** The width it names, by its keyword. */
  stretch: string;
}

/** A string shaped (`CanvasText.shape`): how far it advances, and its
 *  clusters in the string's order. */
export interface ShapedString {
  width: number;
  /** Each its start and its end in the string, in UTF-16 units, its left
   *  edge from the string's own and its width, both in the font's size, and
   *  its bidi level. */
  clusters: [number, number, number, number, number][];
}

/** A stretch of a layout's text, and where across it is set. */
interface Extent {
  from: number;
  to: number;
  left: number;
  right: number;
}

/** A run of a layout's line: ntk's has its glyphs. */
interface CoveredRun {
  start: number;
  end: number;
  x: number;
  width: number;
  run?: {
    direction?: string;
    glyphs?: readonly { ax: number; codePoints: readonly number[] }[];
  };
}

/** The slice of a text layout this reads. Structural, as ever. */
interface CoveredLayout {
  width: number;
  lines?: readonly {
    x?: number;
    baseline: number;
    runs?: readonly CoveredRun[];
  }[];
  caretPosition?(index: number): { x: number };
  coverage?(options: { pad: number }): {
    width: number;
    height: number;
    data: Uint8Array;
  } | null;
}

/** A string that ends on white space, whatever closes an override after it. */
const ENDS_ON_SPACE = /\s[\u200e\u200f\u202a-\u202e\u2066-\u2069]*$/;

/** As many fonts as a chart or a page of a document uses, and a bound on a
 *  page that makes a new one for each string. */
const STYLES_KEPT = 256;

/** The fonts a context's `font` came to against one style (`_fontsAgainst`). */
interface KeptFonts {
  cascade: Cascade;
  root: ComputedStyle | null;
  at: string;
  fonts: Map<string, CanvasFont | null>;
}

export class CanvasText {
  private _host: CanvasTextHost;
  /** What each font a context set came to, while the faces hold still. */
  private _styles = new Map<string, ComputedStyle>();
  private _stylesAt = -1;
  /** What each `font` came to against a canvas's style, kept by that style
   *  (`_fontsAgainst`). */
  private _fonts = new WeakMap<object, KeptFonts>();

  constructor(host: CanvasTextHost) {
    this._host = host;
  }

  /** Moves as what a family comes to does, which a realm keeps its rasters
   *  by: a face that lands changes what the same string looks like. */
  get generation(): number {
    return this._host.webFonts.generation;
  }

  /** The direction a context with `direction: inherit` sets text in: its
   *  canvas's as it is styled now, as `font` reads it, so a `dir` a page's
   *  script set a moment before is the one a string is set in (HTML
   *  4.12.5.1.8). */
  direction(element: Element | null): 'ltr' | 'rtl' {
    if (element) this._host.styled?.();
    const style = element && this._host.styleOf(element);
    // one in no document has no style, and the directionality its `dir` says
    if (element && !style) return directionOf(element);
    return style?.direction === 'rtl' ? 'rtl' : 'ltr';
  }

  /** A context's `font` set, against its canvas: null for what is no font,
   *  which the context ignores. */
  font(value: string, element: Element | null): CanvasFont | null {
    const cascade = this._host.cascade();
    if (!cascade) return null;
    if (element) this._host.styled?.();
    const parent = element ? this._host.styleOf(element) : null;
    // the root element's, which `rem` and `rlh` are of, whatever the
    // cascade last styled
    let top = element;
    while (top?.parent instanceof Element) top = top.parent;
    const root = parent && top ? this._host.styleOf(top) : null;
    const kept = this._fontsAgainst(cascade, parent, root ?? null);
    const known = kept.get(value);
    if (known !== undefined) return known;
    const style = cascade.canvasFont(value, parent, this._host.families, root);
    const font = style && {
      text: canvasFontText(style),
      size: style.fontSize,
      stretch: stretchKeyword(style.fontStretch) ?? 'normal',
    };
    if (kept.size >= STYLES_KEPT) kept.clear();
    kept.set(value, font);
    return font;
  }

  /**
   * The fonts worked out against `parent`, while all they read stands: the
   * cascade and its viewport, which a `vw` is of, the faces, and the root's
   * style, which a `rem` is of. A page that draws its canvas a glyph at a
   * time sets `font` before each, hundreds of times a frame with a handful
   * of values, and each one made a computed style.
   */
  private _fontsAgainst(
    cascade: Cascade,
    parent: ComputedStyle | null,
    root: ComputedStyle | null,
  ): Map<string, CanvasFont | null> {
    const at = `${this.generation} ${cascade.unitWidth} ${cascade.unitHeight} ${cascade.scale}`;
    const key: object = parent ?? cascade;
    let kept = this._fonts.get(key);
    if (
      !kept ||
      kept.cascade !== cascade ||
      kept.root !== root ||
      kept.at !== at
    ) {
      kept = { cascade, root, at, fonts: new Map() };
      this._fonts.set(key, kept);
    }
    return kept.fonts;
  }

  /** What a font a context holds comes to now, which a face landing moves,
   *  and each `font` is written out in absolute lengths. */
  private _style(font: string): ComputedStyle | null {
    const generation = this.generation;
    if (this._stylesAt !== generation || this._styles.size >= STYLES_KEPT) {
      this._styles.clear();
      this._stylesAt = generation;
    }
    let style = this._styles.get(font);
    if (!style) {
      style =
        this._host.cascade()?.canvasFont(font, null, this._host.families) ??
        undefined;
      if (style) this._styles.set(font, style);
    }
    return style ?? null;
  }

  /**
   * What a worker's canvases set their text in (CSS Font Loading 3, 2.6): the
   * page's engine, and the faces of the worker's own `fonts` alone, which
   * reach it as bytes (`face`). A document's faces are no worker's, and a
   * worker's none of the document's.
   */
  forWorker(): CanvasText {
    const host = this._host;
    const faces = host.webFonts.apart();
    // the page's engine knows how the document's faces are set, and none of
    // these: which of a family's names a width goes to, and its axes
    let over: FontsLike | null = null;
    let engine: FontsLike | null = null;
    return new CanvasText({
      fonts: () => {
        const under = host.fonts();
        if (under !== over) {
          over = under;
          engine = under && fontAxes(under, faces);
        }
        return engine;
      },
      cascade: () => host.cascade(),
      styleOf: () => null,
      webFonts: faces,
      families: faces,
    });
  }

  /** The faces registered by `face`, by the number their `FontFace` has. */
  private _faces = new Set<number>();

  /**
   * A face of a worker's `fonts` that loaded, its bytes the font, registered
   * before this settles; or, `bytes` null, one taken out of the set. Whether
   * the face could be read and set text in.
   */
  async face(
    id: number,
    family: string,
    init: FontFaceInit,
    bytes: Uint8Array | null,
  ): Promise<boolean> {
    const faces = this._host.webFonts;
    if (!this._host.families) return false;
    if (!bytes) {
      if (this._faces.delete(id)) faces.addFace(id, false);
      return true;
    }
    if (this._faces.has(id)) return true;
    const rule = scriptFontFace(family, null, bytes, init, null);
    if (!rule) return false;
    faces.makeFace(id, rule, new Element('html', {}), () => {});
    if (!(await faces.loadFace(id))) return false;
    this._faces.add(id);
    faces.addFace(id, true);
    await faces.settled();
    return true;
  }

  /** A worker's faces let go of, as its thread ends. */
  destroy(): void {
    if (this._host.families) this._host.webFonts.destroy();
  }

  /** Text drawn in a face of the document's asks for the face, as a style
   *  does, and is drawn in what the list has until it lands. */
  private _want(font: string, text: string): void {
    const query = fontQuery(font);
    if (!query) return;
    const fonts = this._host.webFonts;
    const { keys } = fonts.match(
      query.families,
      query.weight,
      query.italic,
      query.stretch,
      text,
    );
    if (keys.length) void fonts.load(keys);
  }

  /** A string laid out in one line at `size`. */
  private _layout(
    fonts: FontsLike,
    style: ComputedStyle,
    text: string,
    size: number,
    setting: TextSetting,
  ): CoveredLayout {
    const scale = size / style.fontSize;
    const face = { ...fontOf(style), size };
    const features: Record<string, number> = {};
    if (setting.kerning === 'none') features.kern = 0;
    // the context's `fontVariantCaps`, else the capitals its `font` names
    const caps = setting.caps
      ? [setting.caps]
      : (style.fontVariantCaps ?? '')
          .split(',')
          .map((tag) => tag.split('=')[0])
          .filter(Boolean);
    for (const tag of caps) features[tag] = 1;
    // small capitals the face does not have are its capitals set smaller
    // (CSS Fonts 4, 6.2), as a document's text has them
    const small = caps.includes('smcp') || caps.includes('c2sc');
    const all = caps.includes('c2sc');
    const synthesize = small && !hasSmallCaps(fonts, face, all);
    if (synthesize) {
      delete features.smcp;
      delete features.c2sc;
    }
    const language = openTypeLanguage(setting.language);
    const shared = {
      ...face,
      ...(Object.keys(features).length ? { features } : {}),
      ...(language ? { language } : {}),
    };
    const letter = setting.letterSpacing * scale;
    const word = setting.wordSpacing * scale;
    // word spacing is no property of a run, so each space is a run of its
    // own with the difference added to it
    const pieces = word ? text.split(/( )/).filter(Boolean) : [text];
    const runs = pieces.flatMap((piece) => {
      const spacing = letter + (word && piece === ' ' ? word : 0);
      const run = {
        ...shared,
        text: piece,
        ...(spacing ? { letterSpacing: spacing } : {}),
      };
      return synthesize ? smallCapsRuns(run, all) : [run];
    });
    return fonts.layout(runs, face, {
      wrap: false,
      direction: setting.direction,
    }) as unknown as CoveredLayout;
  }

  /** A font's own lengths, as a browser reads them off the face: the em
   *  square shares out the font's ascent and descent. */
  private _lengths(
    fonts: FontsLike,
    style: ComputedStyle,
    size: number,
  ): FontLengths {
    const face = { ...fontOf(style), size };
    const matched = fonts.match(face.family ?? '', face);
    let { ascent, descent } = matched.metrics(size, true);
    const file = fileLengths(matched as FileFace);
    if (file?.ascent !== undefined && file.descent !== undefined) {
      ascent = file.ascent * size;
      descent = file.descent * size;
    }
    const both = ascent + descent;
    const emAscent = both > 0 ? (size * ascent) / both : size * 0.8;
    return {
      ascent,
      descent,
      emAscent,
      emDescent: size - emAscent,
      ...(file?.hanging !== undefined && { hanging: file.hanging * size }),
      ...(file?.ideographic !== undefined && {
        ideographic: file.ideographic * size,
      }),
    };
  }

  /** How far a string runs, its width kept beyond what an engine counts of
   *  the spaces a line ends on. */
  private _width(
    fonts: FontsLike,
    style: ComputedStyle,
    layout: CoveredLayout,
    text: string,
    size: number,
    setting: TextSetting,
  ): number {
    if (!ENDS_ON_SPACE.test(text)) return layout.width;
    const whole = this._layout(fonts, style, `${text}.`, size, setting);
    const dot = this._layout(fonts, style, '.', size, setting);
    return Math.max(layout.width, whole.width - dot.width);
  }

  /** What `measureText` reads of a string, at the font's size. */
  measure(
    font: string,
    text: string,
    setting: TextSetting,
  ): (FontLengths & { width: number }) | null {
    // a face that is in as it is asked for sets this very string
    this._want(font, text);
    const fonts = this._host.fonts();
    const style = this._style(font);
    if (!fonts || !style) return null;
    const size = style.fontSize;
    const lengths = this._lengths(fonts, style, size);
    if (!text) return { ...lengths, width: 0 };
    let width = 0;
    for (const piece of onOneLine(text)) {
      const layout = this._layout(fonts, style, piece, size, setting);
      width += this._advance(fonts, style, layout, piece, size, setting);
    }
    return { ...lengths, width };
  }

  /**
   * How far a string advances: with word spacing, as far as it does with
   * none and the spacing once a space (CSS Text 3, 7.1), since the runs a
   * space is split into for its spacing are shaped apart, and the kerning
   * across each space was lost from the width (WPT's
   * 2d.text.drawing.style.wordSpacing.change.font: 192.24 for 191.88).
   */
  private _advance(
    fonts: FontsLike,
    style: ComputedStyle,
    layout: CoveredLayout,
    text: string,
    size: number,
    setting: TextSetting,
  ): number {
    if (!setting.wordSpacing) {
      return this._width(fonts, style, layout, text, size, setting);
    }
    const plain = { ...setting, wordSpacing: 0 };
    const unspaced = this._layout(fonts, style, text, size, plain);
    const spaces = text.split(' ').length - 1;
    return (
      this._width(fonts, style, unspaced, text, size, plain) +
      spaces * setting.wordSpacing * (size / style.fontSize)
    );
  }

  /**
   * A string's coverage set at `size`, which is in the raster's pixels, or
   * its stroke's where `stroke` is a pen's width in them; or, `only` given,
   * of those ranges of the string, each glyph where the whole string has it.
   * Null where the engine sets no coverage.
   */
  raster(
    font: string,
    text: string,
    size: number,
    setting: TextSetting,
    stroke: number,
    only: readonly [number, number][] | null = null,
  ): TextRaster | null {
    // each run of one direction is set from an origin of its own: in one
    // raster those after the first were set at the fraction of its pixel
    // the ones before came to
    const pieces = piecesOf(text, setting);
    if (pieces.length > 1) {
      return this._rasters(font, pieces, size, stroke, only);
    }
    return this._raster(font, pieces[0], size, stroke, only);
  }

  /** The raster of one of a string's pieces. */
  private _raster(
    font: string,
    piece: TextPiece,
    size: number,
    stroke: number,
    only: readonly [number, number][] | null,
  ): TextRaster | null {
    const { text, setting } = piece;
    // a face that is in as it is asked for sets this very string
    this._want(font, text);
    const fonts = this._host.fonts();
    const style = this._style(font);
    if (!fonts || !style) return null;
    const layout = this._layout(fonts, style, text, size, setting);
    const shown = only && stretchesOf(piece, only);
    const inked = shown ? partOf(layout, shown) : layout;
    let pad = Math.ceil(size / 2 + stroke) + 2;
    let covered = inked.coverage?.({ pad });
    if (!covered) return null;
    // a glyph that reaches past half an em of its line, as WPT's CanvasTest
    // `D` reaches a whole em before its origin, is set again with room for
    // it, or its ink is cut at the raster's edge
    if (touchesEdge(covered.data, covered.width, covered.height)) {
      pad = Math.ceil(size * 2 + stroke) + 2;
      covered = inked.coverage?.({ pad }) ?? covered;
    }
    if (shown && inked === layout) {
      covered = { ...covered, data: columnsOf(covered, pad, layout, shown) };
    }
    const lengths = this._lengths(fonts, style, size);
    const advance = this._advance(fonts, style, layout, text, size, setting);
    return {
      ...lengths,
      width: covered.width,
      height: covered.height,
      data: stroke
        ? strokeOf(covered.data, covered.width, covered.height, stroke)
        : covered.data,
      // the spaces an engine leaves out of a line's width are at its end,
      // which is the left of one set right to left: the string starts past
      // them there, and a run drawn after another lost the space between
      x: pad - (setting.direction === 'rtl' ? advance - layout.width : 0),
      y: pad + (layout.lines?.[0]?.baseline ?? lengths.ascent),
      advance,
    };
  }

  /**
   * What `shapeText` reads of a string: its clusters, each as few letters as
   * can be set apart — a grapheme, or a ligature's all — and where each is.
   * Null where there is no text engine.
   */
  shape(font: string, text: string, setting: TextSetting): ShapedString | null {
    this._want(font, text);
    const fonts = this._host.fonts();
    const style = this._style(font);
    if (!fonts || !style) return null;
    const size = style.fontSize;
    const extents: Extent[] = [];
    let at = 0;
    for (const piece of text ? piecesOf(text, setting) : []) {
      // an engine leaves the spaces a line ends on out of its runs, so they
      // are set with a letter after them, which is left out here
      const spaces = piece.text !== piece.text.trimEnd();
      const set = spaces ? `${piece.text}.` : piece.text;
      const layout = this._layout(fonts, style, set, size, piece.setting);
      const own = extentsOf(layout, set).filter(
        (e) => e.from < piece.text.length,
      );
      const start = spaces ? Math.min(...own.map((e) => e.left)) : 0;
      for (const { from, to, left, right } of own) {
        // a control the piece is held to its direction by is no letter
        const units = piece.at.slice(from, to).filter((unit) => unit >= 0);
        if (!units.length) continue;
        extents.push({
          from: Math.min(...units),
          to: Math.max(...units) + 1,
          left: at + left - start,
          right: at + right - start,
        });
      }
      const alone = spaces
        ? this._layout(fonts, style, piece.text, size, piece.setting)
        : layout;
      at += this._advance(fonts, style, alone, piece.text, size, piece.setting);
    }
    extents.sort((a, b) => a.from - b.from);
    const levels =
      setting.direction === 'rtl' || TURNS.test(text)
        ? embeddingLevelsOf(text, setting.direction)
        : null;
    const clusters: ShapedString['clusters'] = [];
    let end = 0;
    let next = 0;
    for (const { index, segment } of new Intl.Segmenter().segment(text)) {
      // the rest of a ligature: its glyph is the cluster's before
      const joined = index < end;
      let left = Infinity;
      let right = -Infinity;
      const to = Math.max(end, index + segment.length);
      while (next < extents.length && extents[next].from < to) {
        const e = extents[next++];
        left = Math.min(left, e.left);
        right = Math.max(right, e.right);
        end = Math.max(end, e.to);
      }
      const last = clusters[clusters.length - 1];
      const known = right >= left;
      if (joined) {
        last[1] = Math.max(end, to);
        if (known) {
          const far = Math.max(last[2] + last[3], right);
          last[2] = Math.min(last[2], left);
          last[3] = far - last[2];
        }
      } else {
        clusters.push([
          index,
          Math.max(end, to),
          known ? left : last ? last[2] + last[3] : 0,
          known ? right - left : 0,
          levels ? levels[index] : 0,
        ]);
      }
      end = Math.max(end, to);
    }
    return { width: at, clusters };
  }

  /** The rasters of a string's pieces (`piecesOf`) side by side on their
   *  baseline, from the left. */
  private _rasters(
    font: string,
    pieces: readonly TextPiece[],
    size: number,
    stroke: number,
    only: readonly [number, number][] | null,
  ): TextRaster | null {
    const parts: TextRaster[] = [];
    for (const piece of pieces) {
      const part = this._raster(font, piece, size, stroke, only);
      if (!part) return null;
      parts.push(part);
    }
    let above = 0;
    let below = 0;
    let left = 0;
    let right = 0;
    let at = 0;
    for (const part of parts) {
      above = Math.max(above, part.y);
      below = Math.max(below, part.height - part.y);
      left = Math.max(left, part.x - at);
      right = Math.max(right, at + part.width - part.x);
      at += part.advance;
    }
    const x = Math.ceil(left);
    const y = Math.ceil(above);
    const width = x + Math.ceil(right);
    const height = y + Math.ceil(below);
    const data = new Uint8Array(width * height);
    at = 0;
    for (const part of parts) {
      const ox = Math.round(x + at - part.x);
      const oy = y - Math.round(part.y);
      for (let row = 0; row < part.height; row += 1) {
        const ty = oy + row;
        if (ty < 0 || ty >= height) continue;
        for (let col = 0; col < part.width; col += 1) {
          const v = part.data[row * part.width + col];
          const tx = ox + col;
          if (!v || tx < 0 || tx >= width) continue;
          const i = ty * width + tx;
          if (v > data[i]) data[i] = v;
        }
      }
      at += part.advance;
    }
    const advance = parts.reduce((sum, part) => sum + part.advance, 0);
    return { ...parts[0], width, height, data, x, y, advance };
  }
}

/** A run cut where its letters turn to synthesized small capitals and
 *  back: each that would be one is its capital at a share of the size, and
 *  for `all-small-caps` the rest of the text too (`synthesizeSmallCaps` in
 *  the inline layout, which a document's text is set by). */
function smallCapsRuns<R extends { text: string; size?: number }>(
  run: R,
  all: boolean,
): R[] {
  const out: R[] = [];
  let text = '';
  let small = false;
  const cut = (): void => {
    if (!text) return;
    out.push(
      small
        ? {
            ...run,
            text,
            size: Math.round((run.size ?? 16) * SMALL_CAPS_SCALE),
          }
        : { ...run, text },
    );
    text = '';
  };
  for (const ch of run.text) {
    const upper = ch.toUpperCase();
    const becomes = (all || upper !== ch) && upper.length === ch.length;
    if (becomes !== small) {
      cut();
      small = becomes;
    }
    text += becomes ? upper : ch;
  }
  cut();
  return out;
}

/**
 * A string cut after each character UAX #14 breaks a line at whatever
 * follows — a line tabulation, a next line, a line or paragraph separator —
 * which the engine would set on a line of its own. A context's text is one
 * line (HTML 4.12.5.1.8, which takes only the ASCII white space for a
 * space), so each piece is set alone and put after the one before, the
 * character drawn as its glyph.
 */
function onOneLine(text: string): string[] {
  return MANDATORY.test(text) ? text.split(AFTER_MANDATORY) : [text];
}

/** A piece of a string set as one layout. */
interface TextPiece {
  text: string;
  setting: TextSetting;
  /** Where each unit of `text` is in the string: -1 for a control of ours. */
  at: number[];
}

/** The pieces a string is set in, from the left (`onOneLine`,
 *  `directionalRuns`). */
function piecesOf(text: string, setting: TextSetting): TextPiece[] {
  const out: TextPiece[] = [];
  let from = 0;
  const lines = onOneLine(text).map((line) => {
    const at = from;
    from += line.length;
    return { line, at };
  });
  if (setting.direction === 'rtl') lines.reverse();
  for (const { line, at } of lines) {
    const runs = directionalRuns(line, setting.direction);
    if (!runs) {
      out.push({
        text: line,
        setting,
        at: Array.from({ length: line.length }, (_, i) => at + i),
      });
      continue;
    }
    for (const run of runs) {
      out.push({
        text: run.text,
        setting: { ...setting, direction: run.direction },
        at: run.at.map((unit) => (unit < 0 ? -1 : at + unit)),
      });
    }
  }
  return out;
}

/** The stretches of a piece's text that are in some ranges of the string. */
function stretchesOf(
  piece: TextPiece,
  only: readonly [number, number][],
): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  piece.at.forEach((unit, i) => {
    if (!only.some(([from, to]) => unit >= from && unit < to)) return;
    const last = out[out.length - 1];
    if (last?.to === i) last.to = i + 1;
    else out.push({ from: i, to: i + 1 });
  });
  return out;
}

/** A layout with only the glyphs of some stretches of its text, or itself
 *  where it hands over no glyphs (CoreText's, DirectWrite's). */
function partOf(
  layout: CoveredLayout,
  stretches: readonly { from: number; to: number }[],
): CoveredLayout {
  const runs = layout.lines?.[0]?.runs;
  if (!runs?.every((r) => r.run?.glyphs)) return layout;
  return onlyOf(layout as never, stretches) as unknown as CoveredLayout;
}

/** The coverage of a layout that hands over no glyphs with nothing but the
 *  columns some stretches of its text are set in. */
function columnsOf(
  covered: { width: number; height: number; data: Uint8Array },
  pad: number,
  layout: CoveredLayout,
  stretches: readonly { from: number; to: number }[],
): Uint8Array {
  const { width, height, data } = covered;
  const out = new Uint8Array(data.length);
  const text = layout.lines?.[0]?.runs?.reduce((n, r) => Math.max(n, r.end), 0);
  for (const e of extentsOf(layout, 'x'.repeat(text ?? 0))) {
    if (!stretches.some((s) => s.from < e.to && s.to > e.from)) continue;
    const from = Math.max(0, Math.round(pad + e.left));
    const to = Math.min(width, Math.round(pad + e.right));
    for (let row = 0; row < height; row += 1) {
      const at = row * width;
      out.set(data.subarray(at + from, at + to), at + from);
    }
  }
  return out;
}

/** Where across its line each glyph of a layout is, with the text it draws;
 *  or each character, where the layout hands over no glyphs. */
function extentsOf(layout: CoveredLayout, text: string): Extent[] {
  const out: Extent[] = [];
  const line = layout.lines?.[0];
  const from = line?.x ?? 0;
  for (const r of line?.runs ?? []) {
    const rtl = r.run?.direction === 'rtl';
    const glyphs = r.run?.glyphs;
    if (glyphs) {
      let at = rtl ? r.end : r.start;
      let x = from + r.x;
      for (const g of glyphs) {
        let units = 0;
        for (const cp of g.codePoints) units += cp > 0xffff ? 2 : 1;
        const right = x + g.ax;
        if (units) {
          if (rtl) at -= units;
          out.push({ from: at, to: at + units, left: x, right });
          if (!rtl) at += units;
        } else if (out.length) {
          // a glyph more of the character before, a mark's
          const last = out[out.length - 1];
          last.right = Math.max(last.right, right);
        }
        x = right;
      }
      continue;
    }
    // a caret's index is in code points, and at a run's ends the run's own
    // edge is the character's: a caret there may be the next run's
    let index = [...text.slice(0, r.start)].length;
    let at = r.start;
    let edge: number | null = null;
    for (const ch of text.slice(r.start, r.end)) {
      const to = at + ch.length;
      index += 1;
      const near: number = edge ?? from + (rtl ? r.x + r.width : r.x);
      const far: number =
        to >= r.end
          ? from + (rtl ? r.x : r.x + r.width)
          : (layout.caretPosition?.(index).x ?? near);
      out.push({
        from: at,
        to,
        left: Math.min(near, far),
        right: Math.max(near, far),
      });
      edge = far;
      at = to;
    }
  }
  return out;
}

/** What may turn a text about: a letter of a script that reads from right
 *  to left, or a control of the bidi algorithm's. */
const TURNS =
  /[\u0590-\u08ff\u200f\u202a-\u202e\u2066-\u2069\ufb1d-\ufdff\ufe70-\ufefc]|[\ud802\ud803\ud83a\ud83b]/;
/** What a text cannot be read backwards with: a mark goes with the letter
 *  before it, and a bracket is mirrored. */
const HELD_TOGETHER = /[\p{M}\u200d\p{Bidi_Mirrored}]/u;
const BIDI_CONTROL = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

/**
 * The runs of one direction a string is drawn as, from the left (UAX #9,
 * L2), or null for one that is a single run. Where a control turned some of
 * it, each run is held to its direction by an override of its own, since
 * the controls are left behind.
 */
function directionalRuns(
  text: string,
  direction: 'ltr' | 'rtl',
): { text: string; direction: 'ltr' | 'rtl'; at: number[] }[] | null {
  if (!TURNS.test(text)) return null;
  const levels = embeddingLevelsOf(text, direction);
  const runs: { text: string; level: number; at: number[] }[] = [];
  let held = false;
  for (let i = 0; i < text.length; i += 1) {
    if (BIDI_CONTROL.test(text[i])) {
      held = true;
      continue;
    }
    const last = runs[runs.length - 1];
    if (last && last.level === levels[i]) {
      last.text += text[i];
      last.at.push(i);
    } else runs.push({ text: text[i], level: levels[i], at: [i] });
  }
  if (runs.length < 2) return null;
  for (let at = Math.max(...runs.map((r) => r.level)); at > 0; at -= 1) {
    for (let i = 0; i < runs.length; i += 1) {
      let end = i;
      while (end < runs.length && runs[end].level >= at) end += 1;
      if (end - i > 1) {
        runs.splice(i, end - i, ...runs.slice(i, end).reverse());
      }
      i = Math.max(i, end);
    }
  }
  return runs.map(({ text, level, at }) => {
    const rtl = level % 2 === 1;
    const own = rtl ? 'rtl' : 'ltr';
    if (
      !held ||
      embeddingLevelsOf(text, own).every((at) => (at % 2 === 1) === rtl)
    ) {
      return { text, direction: own, at };
    }
    // letters turned about are the same letters from the other end
    if (rtl && !HELD_TOGETHER.test(text)) {
      const units: number[] = [];
      let from = text.length;
      for (const ch of [...text].reverse()) {
        from -= ch.length;
        units.push(...at.slice(from, from + ch.length));
      }
      return {
        text: [...text].reverse().join(''),
        direction: 'ltr',
        at: units,
      };
    }
    return {
      text: `${rtl ? '\u202e' : '\u202d'}${text}\u202c`,
      direction: own,
      at: [-1, ...at, -1],
    };
  });
}

const MANDATORY = /[\v\x85\u2028\u2029]/;
const AFTER_MANDATORY = /(?<=[\v\x85\u2028\u2029])/;

/** Whether any of a coverage's edge pixels is covered. */
function touchesEdge(data: Uint8Array, width: number, height: number): boolean {
  const last = (height - 1) * width;
  for (let x = 0; x < width; x += 1) {
    if (data[x] || data[last + x]) return true;
  }
  for (let y = 0; y < height; y += 1) {
    if (data[y * width] || data[y * width + width - 1]) return true;
  }
  return false;
}
