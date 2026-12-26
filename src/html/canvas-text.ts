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
import { scriptFontFace } from './css/parse.js';
import type { FontFaceInit } from './css/parse.js';
import { fontQuery } from './css/style.js';
import type { Cascade } from './css/cascade.js';
import type { ComputedStyle } from './css/style.js';
import { embeddingLevelsOf } from './direction.js';
import { Element } from './dom.js';
import type { WebFonts } from './fonts.js';
import { SMALL_CAPS_SCALE, fontOf, hasSmallCaps } from './layout/inline.js';
import { openTypeLanguage } from './layout/opentype-language.js';
import type { FontsLike } from './layout/inline.js';
import { SDF_CUTOFF, distanceField } from '../internal/sdf.js';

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
    BASE?: {
      horizAxis?: {
        baseTagList?: readonly string[];
        baseScriptList?: readonly {
          tag?: string;
          script?: {
            baseValues?: {
              baseCoords?: readonly { coordinate?: number }[];
            } | null;
          };
        }[];
      } | null;
    } | null;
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
  const axis = file.BASE?.horizAxis;
  const tags = axis?.baseTagList ?? [];
  const scripts = axis?.baseScriptList ?? [];
  const script = (scripts.find((s) => s.tag === 'DFLT') ?? scripts[0])?.script;
  const coords = script?.baseValues?.baseCoords ?? [];
  const at = (tag: string): number | undefined => {
    const v = coords[tags.indexOf(tag)]?.coordinate;
    return typeof v === 'number' ? v / em : undefined;
  };
  const hanging = at('hang');
  const ideographic = at('ideo');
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
}

/** The slice of a text layout this reads. Structural, as ever. */
interface CoveredLayout {
  width: number;
  lines?: readonly { baseline: number }[];
  coverage?(options: { pad: number }): {
    width: number;
    height: number;
    data: Uint8Array;
  } | null;
}

/** As many fonts as a chart or a page of a document uses, and a bound on a
 *  page that makes a new one for each string. */
const STYLES_KEPT = 256;

export class CanvasText {
  private _host: CanvasTextHost;
  /** What each font a context set came to, while the faces hold still. */
  private _styles = new Map<string, ComputedStyle>();
  private _stylesAt = -1;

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
    const style = cascade.canvasFont(value, parent, this._host.families, root);
    if (!style) return null;
    return { text: canvasFontText(style), size: style.fontSize };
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
    return new CanvasText({
      fonts: () => host.fonts(),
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
    if (text.length === text.trimEnd().length) return layout.width;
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
    const fonts = this._host.fonts();
    const style = this._style(font);
    if (!fonts || !style) return null;
    this._want(font, text);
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
   * its stroke's where `stroke` is a pen's width in them. Null where the
   * engine sets no coverage.
   */
  raster(
    font: string,
    text: string,
    size: number,
    setting: TextSetting,
    stroke: number,
  ): TextRaster | null {
    const pieces = onOneLine(text);
    if (pieces.length > 1) {
      if (setting.direction === 'rtl') pieces.reverse();
      const alike = pieces.map((piece) => ({ text: piece, setting }));
      return this._rasters(font, alike, size, stroke);
    }
    // each run of one direction is set from an origin of its own: in one
    // raster those after the first were set at the fraction of its pixel
    // the ones before came to
    const runs = directionalRuns(text, setting.direction);
    if (runs) {
      const each = runs.map(({ text, direction }) => ({
        text,
        setting: { ...setting, direction },
      }));
      return this._rasters(font, each, size, stroke);
    }
    const fonts = this._host.fonts();
    const style = this._style(font);
    if (!fonts || !style) return null;
    this._want(font, text);
    const layout = this._layout(fonts, style, text, size, setting);
    let pad = Math.ceil(size / 2 + stroke) + 2;
    let covered = layout.coverage?.({ pad });
    if (!covered) return null;
    // a glyph that reaches past half an em of its line, as WPT's CanvasTest
    // `D` reaches a whole em before its origin, is set again with room for
    // it, or its ink is cut at the raster's edge
    if (touchesEdge(covered.data, covered.width, covered.height)) {
      pad = Math.ceil(size * 2 + stroke) + 2;
      covered = layout.coverage?.({ pad }) ?? covered;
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

  /** The rasters of a string's pieces (`onOneLine`, `directionalRuns`) side
   *  by side on their baseline, from the left. */
  private _rasters(
    font: string,
    pieces: readonly { text: string; setting: TextSetting }[],
    size: number,
    stroke: number,
  ): TextRaster | null {
    const parts: TextRaster[] = [];
    for (const { text, setting } of pieces) {
      const part = this.raster(font, text, size, setting, stroke);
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
): { text: string; direction: 'ltr' | 'rtl' }[] | null {
  if (!TURNS.test(text)) return null;
  const levels = embeddingLevelsOf(text, direction);
  const runs: { text: string; level: number }[] = [];
  let held = false;
  for (let i = 0; i < text.length; i += 1) {
    if (BIDI_CONTROL.test(text[i])) {
      held = true;
      continue;
    }
    const last = runs[runs.length - 1];
    if (last && last.level === levels[i]) last.text += text[i];
    else runs.push({ text: text[i], level: levels[i] });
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
  return runs.map(({ text, level }) => {
    const rtl = level % 2 === 1;
    const own = rtl ? 'rtl' : 'ltr';
    if (
      !held ||
      embeddingLevelsOf(text, own).every((at) => (at % 2 === 1) === rtl)
    ) {
      return { text, direction: own };
    }
    // letters turned about are the same letters from the other end
    if (rtl && !HELD_TOGETHER.test(text)) {
      return { text: [...text].reverse().join(''), direction: 'ltr' };
    }
    return {
      text: `${rtl ? '\u202e' : '\u202d'}${text}\u202c`,
      direction: own,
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

/**
 * The band of a pen of width `pen` along a coverage's edges, from its distance
 * field. An engine hands over no outlines on every backend, so a join here
 * is round whatever the context's is, and no dash is drawn.
 */
function strokeOf(
  alpha: Uint8Array,
  width: number,
  height: number,
  pen: number,
): Uint8Array {
  const half = pen / 2;
  // a field reaches a quarter as far inside as out, and each has to reach
  // past the pen's edge
  const radius = (half + 1) / SDF_CUTOFF;
  const field = distanceField(alpha, width, height, radius, 1, 0);
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i += 1) {
    const distance = radius * (1 - field[i] / 255 - SDF_CUTOFF);
    const reach = half + 0.5 - Math.abs(distance);
    out[i] = reach >= 1 ? 255 : reach <= 0 ? 0 : reach * 255;
  }
  return out;
}
