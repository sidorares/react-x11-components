// A text engine that sets a web font at the weight and the width CSS says.
//
// A style's weight picks a face, and where the face is a variable font it is
// also a place on the font's `wght` axis — the style's weight, clamped to
// the range the face's `@font-face` rule declares (CSS Fonts 4, 7.2). A
// style's width, its `font-stretch`, is the same on the `wdth` axis. The
// rule is the document's and not the engine's, so which values those are
// is the document's to say (`WebFonts.setting`), and they are said with the
// run: a run's `variations`, which both engines take, and which win over
// whatever an engine would have done with the weight by itself. ntk moves
// the weight axis to the style's weight, past a rule that declared less of
// it; CoreText, handed a face react-x11 registered, does not move it at
// all, and every weight of a page set in Geist was the regular on macOS.
// Neither engine knows a width: a run's `stretch` is the document's, and
// read here alone.
//
// A family whose faces are of several widths is registered a name for each,
// since an engine picks among a name's faces by weight and slant, so a run
// is also handed the list with its width's name first.
//
// Only a run whose list leads with such a face is touched, and it is handed
// on as a copy: the run is the caller's, and the layouts kept from one pass
// to the next are found by its fields (`TextLayoutCache`), which this is
// below and adds nothing to. A run in any other family carries no
// `variations` — an axis value set on the system's own variable font would
// be this document's rule applied to a font it never declared.
//
// And a face is set at the size its rule says, and stands in lines of the
// height it says (CSS Fonts 5, 4.11, 4.12): `size-adjust` scales the run's
// size, and the face `match` answers metrics with — its own scaled, or the
// overrides', a fraction of the size scaled too — so a line's height, its
// strut and an `ex` are the rule's wherever the layout asks. A `local()`
// face is the system's family under its own name, which another list may
// name as well, so `map` marks the one it came to with the group's name
// after it, and the setting is the list without it (`WebFonts.setting`).
import type {
  FaceMetrics as FaceRuleMetrics,
  FaceSetting,
  Slant,
  TextPiece,
} from '../fonts.js';
import { hasSequence, hasTable } from '../font-tables.js';
import { OPTIONAL_LIGATURES } from './inline.js';
import type { DocumentRun, FaceMetrics, FontsLike } from './inline.js';
import { withLayout } from './shaping.js';

/** What says how a run in a family is set: `WebFonts`. */
export interface FaceSettings {
  /** Whether any family has a face to set otherwise than as the engine
   *  would. While none has, the engine is called as it is. */
  readonly active: boolean;
  setting(
    list: string,
    weight: number,
    italic: boolean | Slant,
    stretch: number,
    angle?: number | null,
    /** False where no bold is made of a lighter face
     *  (`font-synthesis-weight: none`). */
    emboldens?: boolean,
  ): FaceSetting | null;
  /** The list without the families a `size-adjust` scales
   *  (`WebFonts.unscaled`), or null where it has none. */
  unscaled?(list: string): string | null;
  /** A family list from its first available font on, which is the one a
   *  face asked for by the list is measured by (`WebFonts.primary`). */
  primary(list: string): string;
  /** Whether any family's faces are for a `unicode-range`, and the list a
   *  text is set in, without the families whose range leaves it out, or
   *  its pieces where they are set in different ones (`WebFonts.forText`). */
  readonly ranged: boolean;
  forText(list: string, text: string): string | TextPiece[];
  /** A list's families, each as the list from it on, a name that only
   *  marks the one before it left out (`WebFonts.fallbacks`). Where a
   *  settings object has none, each name of the list. */
  fallbacks?(list: string): readonly string[];
  /** The document's name for the family a name of a list is a face of, in
   *  lower case (`WebFonts.familyOf`). */
  familyOf?(name: string): string;
}

const NUMERIC: Record<string, number> = { normal: 400, bold: 700 };

/** The slant a run asks a face at: its own `slant` where it says one, else
 *  upright or italic by its `style`, and where it has neither the
 *  paragraph's. */
function slantOfRun(
  run: Partial<DocumentRun>,
  style: Partial<DocumentRun>,
): Slant {
  const slant =
    run.slant ?? (run.style === undefined ? style.slant : undefined);
  if (slant) return slant;
  return (run.style ?? style.style) === 'italic' ? 'italic' : 'normal';
}

/** The angle of the oblique a run asks a face at, where it says one: its
 *  own, else, where it has no `style` of its own, the paragraph's. */
function angleOfRun(
  run: Partial<DocumentRun>,
  style: Partial<DocumentRun>,
): number | null {
  if (run.slant !== undefined || run.style !== undefined) {
    return run.angle ?? null;
  }
  return style.angle ?? null;
}

/** What a run asks a face of its list at: its weight, slant, width and
 *  angle, as the layout asks `setting`, and as a key. */
interface FaceAsked {
  weight: number;
  slant: Slant;
  style: 'normal' | 'italic';
  stretch: number;
  angle: number | null;
  emboldens: boolean;
  key: string;
}

function faceAsked(
  run: Partial<DocumentRun>,
  style: Partial<DocumentRun>,
): FaceAsked {
  const weight = numeric(run.weight ?? style.weight ?? 400);
  const slant = slantOfRun(run, style);
  const stretch = run.stretch ?? style.stretch ?? 100;
  const angle = angleOfRun(run, style);
  const width = typeof stretch === 'number' ? stretch : 100;
  const emboldens = (run.synthesizesBold ?? style.synthesizesBold) !== false;
  return {
    weight,
    slant,
    style: (run.style ?? style.style) === 'italic' ? 'italic' : 'normal',
    stretch: width,
    angle,
    emboldens,
    key: `${weight}|${slant}|${width}|${angle}|${emboldens}`,
  };
}

type AdjustMetric = NonNullable<DocumentRun['adjustBy']>;

/**
 * One of `font-size-adjust`'s metrics of the face a family list sets text
 * in, over the size it is set at: as `match` measures a face — its rule's
 * `size-adjust` in it, so a face its rule scales is set at the size that
 * makes its scaled metric the one asked for, which is how
 * `font-size-adjust` overrides `size-adjust` (CSS Fonts 5, 4.11) — and,
 * where the face states none, what the cascade takes for one
 * (`Cascade._metricOf`): half an em of x-height, its ascent or seven
 * tenths of an em for the capitals, half an em for a "0" and an em for a
 * "水".
 */
function aspectOf(
  engine: FontsLike,
  faces: FaceSettings,
  list: string,
  metric: AdjustMetric,
  at: FaceAsked,
): number {
  const fallback =
    metric === 'cap-height' ? 0.7 : metric === 'ic-width' ? 1 : 0.5;
  const setting = faces.active
    ? faces.setting(
        list,
        at.weight,
        at.slant,
        at.stretch,
        at.angle,
        at.emboldens,
      )
    : null;
  const family = setting?.family ?? list;
  const size = 100;
  try {
    if (metric === 'ch-width' || metric === 'ic-width') {
      const face: Record<string, unknown> = {
        family,
        size: size * (setting?.metrics?.scale ?? 1),
        weight: at.weight,
        style: at.style,
        stretch: at.stretch,
      };
      if (setting?.variations) face.variations = setting.variations;
      const text = metric === 'ch-width' ? '0' : '\u6c34';
      const run = { ...face, text } as DocumentRun;
      const { width } = engine.layout([run], face, {});
      return width > 0 ? width / size : fallback;
    }
    const face = engine.match(family, {
      size,
      weight: at.weight,
      style: at.style,
    });
    const measured = setting?.metrics
      ? withMetrics(face, setting.metrics)
      : face;
    const metrics = measured.metrics(size) as FaceMetrics & {
      xHeight?: number | null;
      capHeight?: number | null;
    };
    if (metric === 'cap-height') {
      const cap = metrics.capHeight;
      if (typeof cap === 'number' && cap > 0) return cap / size;
      return metrics.ascent > 0 ? metrics.ascent / size : fallback;
    }
    const x = metrics.xHeight;
    return typeof x === 'number' && x > 0 ? x / size : fallback;
  } catch {
    return fallback;
  }
}

/** A list from each of its names on. */
function suffixes(list: string): string[] {
  const names = list
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean);
  return names.map((_, i) => names.slice(i).join(', '));
}

/** A mark, a joiner or a format character, which goes with the character
 *  before it (`WebFonts.forText`). */
function isFollower(point: number): boolean {
  return (
    (point === 0xad || point >= 0x300) &&
    /[\p{M}\p{Cf}]/u.test(String.fromCodePoint(point))
  );
}

/** A text with a variation selector in it. */
const SELECTOR = /[\ufe00-\ufe0f]|\udb40[\udd00-\uddef]/;
const TEXT_STYLE = 0xfe0e;
const EMOJI_STYLE = 0xfe0f;

/** The variation selector a character is followed by, or stands for under
 *  `font-variant-emoji` (CSS Fonts 4, 6.11); 0 for none. */
function selectorAt(
  text: string,
  after: number,
  point: number,
  emoji: DocumentRun['emoji'],
): number {
  const next = text.codePointAt(after) ?? 0;
  if (
    (next >= 0xfe00 && next <= 0xfe0f) ||
    (next >= 0xe0100 && next <= 0xe01ef)
  ) {
    return next;
  }
  if (!emoji) return 0;
  // a digit is an emoji only in its keycap
  if (point < 0x80 && next !== 0x20e3) return 0;
  const ch = String.fromCodePoint(point);
  if (!/\p{Emoji}/u.test(ch)) return 0;
  const shown =
    emoji === 'unicode'
      ? /\p{Emoji_Presentation}/u.test(ch)
      : emoji === 'emoji';
  return shown ? EMOJI_STYLE : TEXT_STYLE;
}

/** Whether a face's glyphs are in colours of their own, or null where it
 *  carries no file to say. */
function isColoured(face: unknown): boolean | null {
  if (!hasTable(face, 'cmap')) return null;
  return ['COLR', 'CBDT', 'sbix', 'SVG '].some((tag) => hasTable(face, tag));
}

/** What a face says of its characters, where its engine can. */
interface Glyphs {
  hasGlyph?(point: number): boolean;
}

/** Whether a face has a character, kept by the face: every character of a
 *  text in a list with a scaled face is asked for. */
const HAS_GLYPH = new WeakMap<object, Map<number, boolean>>();
function hasCharacter(
  face: { hasGlyph(point: number): boolean },
  point: number,
): boolean {
  let known = HAS_GLYPH.get(face);
  if (!known) HAS_GLYPH.set(face, (known = new Map()));
  let has = known.get(point);
  if (has === undefined) known.set(point, (has = face.hasGlyph(point)));
  return has;
}

/**
 * Runs whose `font-size-adjust` holds every face to its metric (CSS Fonts 5,
 * 2.5, which applies the value to each face used), cut where another face of
 * the list draws their characters — the first whose file has the
 * character, as an engine picks one — each piece in the list from that face
 * on and at the size that makes that face's metric the one the first
 * available font has at the run's size. The run's size is already the one
 * that sets the first available font's metric at the value
 * (`Cascade._settleAdjust`), so text in that face keeps it, and a run with
 * no character in another face is handed on as it is. A character no face
 * of the list has is left in the list at the run's size: the engine's own
 * fallback is no face this can measure. And a family whose `unicode-range`
 * leaves a character out is no face for it (`forText`), whose pieces this
 * cuts further.
 *
 * Runs in a list with a face a `size-adjust` scales are cut the same way,
 * each piece in the list from its own face on, so that each is scaled by
 * its own rule: a run was scaled whole by its first face's, the characters
 * of the faces after it and of the engine's fallback with it (WPT's
 * size-adjust-unicode-range-system-fallback).
 *
 * And a character with a variation selector, or an emoji `font-variant-emoji`
 * shows one way, is in the first face of the list that has the two together,
 * whichever has the character alone first (CSS Fonts 4, 5.3, "cluster
 * matching"); an emoji in none goes to the first that shows it that way.
 */
function adjustedByFace(
  engine: FontsLike,
  faces: FaceSettings,
  content: DocumentRun[],
  style: Record<string, unknown>,
): DocumentRun[] {
  const out: DocumentRun[] = [];
  // what a face comes to, asked once a layout
  const aspects = new Map<string, number>();
  const glyphs = new Map<string, Face | null>();
  for (const run of content) {
    const metric = run.adjustBy;
    const asked = run.family ?? style.family;
    const size = run.size ?? style.size;
    const text = run.text;
    // cut by face whatever its characters, or only at its sequences
    const byFace =
      metric !== undefined ||
      !!run.palette?.faces ||
      (typeof asked === 'string' && !!faces.unscaled?.(asked));
    if (
      (!byFace && !run.emoji && !SELECTOR.test(text)) ||
      typeof asked !== 'string' ||
      typeof size !== 'number' ||
      !(size > 0) ||
      !text
    ) {
      out.push(run);
      continue;
    }
    const at = faceAsked(run, style as Partial<DocumentRun>);
    const aspect = (list: string): number => {
      if (metric === undefined) return 1;
      const key = `${metric}|${list}|${at.key}`;
      let found = aspects.get(key);
      if (found === undefined) {
        found = aspectOf(engine, faces, list, metric, at);
        aspects.set(key, found);
      }
      return found;
    };
    const face = (list: string): Face | null => {
      const key = `${list}|${at.key}`;
      let found = glyphs.get(key);
      if (found === undefined) {
        const setting = faces.active
          ? faces.setting(
              list,
              at.weight,
              at.slant,
              at.stretch,
              at.angle,
              at.emboldens,
            )
          : null;
        try {
          found = engine.match(setting?.family ?? list, {
            weight: at.weight,
            style: at.style,
          });
        } catch {
          found = null;
        }
        glyphs.set(key, found);
      }
      return found;
    };
    const primary = faces.primary(asked);
    const target = size * aspect(primary);
    const fit = faces.ranged ? faces.forText(asked, text) : asked;
    const pieces: readonly TextPiece[] =
      typeof fit === 'string' ? [{ end: text.length, family: fit }] : fit;
    const parts: DocumentRun[] = [];
    let from = 0;
    for (const piece of pieces) {
      const lists = faces.fallbacks?.(piece.family) ?? suffixes(piece.family);
      // the face a character is set in: the first of the list's that has
      // it, -1 for none, and the first where the engine cannot say
      const which = (point: number): number => {
        for (let k = 0; k < lists.length; k += 1) {
          const found = face(lists[k]) as Glyphs | null;
          if (typeof found?.hasGlyph !== 'function') return k;
          if (hasCharacter(found as Required<typeof found>, point)) return k;
        }
        return -1;
      };
      // the face of a character with a variation selector, or null where
      // none of the list's has the two
      const together = (point: number, selector: number): number | null => {
        const found = lists.map(face);
        const k = found.findIndex((f) => hasSequence(f, point, selector));
        if (k >= 0) return k;
        if (selector !== TEXT_STYLE && selector !== EMOJI_STYLE) return null;
        const so = found.findIndex(
          (f) =>
            isColoured(f) === (selector === EMOJI_STYLE) &&
            hasCharacter(f as unknown as Required<Glyphs>, point),
        );
        return so >= 0 ? so : null;
      };
      let start = from;
      let current: number | null = null;
      const close = (end: number): void => {
        if (end <= start) return;
        const k = current ?? 0;
        const family =
          !byFace && k === 0
            ? piece.family
            : k >= 0
              ? lists[k]
              : (faces.unscaled?.(piece.family) ?? piece.family);
        const set =
          metric === undefined || k < 0 || family === primary
            ? size
            : target / aspect(family);
        const part = {
          ...run,
          text: text.slice(start, end),
          family,
          size: set,
        };
        // the palette of the face it is drawn in (CSS Fonts 4, 9.2)
        if (run.palette?.faces) {
          const first = family.split(',', 1)[0].trim();
          part.palette = run.palette.faces.get(
            k < 0 ? '' : (faces.familyOf?.(first) ?? first.toLowerCase()),
          );
        }
        parts.push(part);
        start = end;
      };
      let i = from;
      while (i < piece.end) {
        const point = text.codePointAt(i)!;
        const width = point > 0xffff ? 2 : 1;
        // a line feed or a tab is in no face, and is drawn in none
        if (point >= 0x20 && !isFollower(point)) {
          const selector = selectorAt(text, i + width, point, run.emoji);
          const k =
            (selector ? together(point, selector) : null) ??
            (byFace ? which(point) : 0);
          if (current !== null && k !== current) close(i);
          current = k;
        }
        i += width;
      }
      close(piece.end);
      from = piece.end;
    }
    const only = parts.length === 1 ? parts[0] : null;
    if (
      only &&
      only.family === asked &&
      only.size === size &&
      only.palette === run.palette
    ) {
      out.push(run);
    } else out.push(...parts);
  }
  return out;
}

/** A layout's style as a document hands it over. A private-use character
 *  no family of its list has is that list's missing glyph (CSS Fonts 4,
 *  5.3): what an installed font nobody named has there means something else.
 *  An engine that has no such option goes on looking. */
function documentStyle(
  style: Record<string, unknown>,
): Record<string, unknown> {
  return { ...style, privateUseFallback: false };
}

/** `engine`, laying each run out in the family list, at the axis values
 *  and at the size `faces` gives its family list, weight, slant and width,
 *  and answering a face's metrics as its rule has them. Its lines are
 *  measured in whole pixels, as every line metric this document asks a face
 *  for is (`FontsLike.match`'s `metrics`). */
export function fontAxes(engine: FontsLike, faces: FaceSettings): FontsLike {
  const laid = withLayout(engine, (given, asked, asOptions) => {
    const style = documentStyle(asked);
    const options = { ...asOptions, wholePixelMetrics: true };
    if (!Array.isArray(given)) return engine.layout(given, style, options);
    const ranged = faces.ranged;
    let content = given;
    for (const run of given) {
      const list = run.family ?? style.family;
      if (
        run.adjustBy !== undefined ||
        run.palette?.faces ||
        run.emoji ||
        SELECTOR.test(run.text) ||
        (typeof list === 'string' && faces.unscaled?.(list))
      ) {
        content = adjustedByFace(engine, faces, given, style);
        break;
      }
    }
    if (!faces.active && !ranged) {
      return engine.layout(content, style, options);
    }
    const active = faces.active;
    let runs: DocumentRun[] | null = null;
    // the face of overridden lines every run is in, at one size, or null
    let lined: FaceRuleMetrics | null = null;
    let linedSize = NaN;
    for (let i = 0; i < content.length; i += 1) {
      const run = content[i];
      const asked = run.family ?? style.family;
      // in no family whose `unicode-range` leaves its characters out: one
      // list, or a piece of the run for each
      const fit =
        ranged && typeof asked === 'string' && typeof run.text === 'string'
          ? faces.forText(asked, run.text)
          : asked;
      const pieces = Array.isArray(fit) ? (fit as TextPiece[]) : null;
      let from = 0;
      for (let p = 0; p < (pieces ? pieces.length : 1); p += 1) {
        let part = run;
        let family: unknown = fit;
        if (pieces) {
          family = pieces[p].family;
          part = {
            ...run,
            text: (run.text as string).slice(from, pieces[p].end),
            family: pieces[p].family,
          };
          from = pieces[p].end;
        }
        const weight = run.weight ?? style.weight ?? 400;
        const stretch = run.stretch ?? style.stretch ?? 100;
        const setting =
          active && typeof family === 'string'
            ? faces.setting(
                family,
                numeric(weight),
                slantOfRun(run, style),
                typeof stretch === 'number' ? stretch : 100,
                angleOfRun(run, style),
                run.synthesizesBold !== false,
              )
            : null;
        const metrics = setting?.metrics ?? null;
        const size = run.size ?? style.size;
        if (i === 0 && p === 0 && metrics && overrides(metrics)) {
          lined = metrics;
          linedSize = typeof size === 'number' ? size * metrics.scale : NaN;
        } else if (lined && (metrics !== lined || size !== content[0].size)) {
          lined = null;
        }
        let set: DocumentRun & { variations?: object } = part;
        if (setting || (!pieces && family !== asked)) {
          if (!pieces) set = { ...run };
          if (family !== asked && typeof family === 'string') {
            set.family = family;
          }
          if (setting) {
            if (setting.family !== family) set.family = setting.family;
            if (setting.variations) {
              set.variations = run.variations
                ? overSetting(setting.variations, run.variations)
                : setting.variations;
            }
            // the face's features, and over them the run's own, which its
            // style asked for (CSS Fonts 4, 7.2)
            if (setting.features) {
              // and letters spaced apart take none of its optional
              // ligatures, which only the style's own settings put back
              // (CSS Fonts 4, 6.12)
              const face =
                (run.letterSpacing ?? style.letterSpacing)
                  ? unligated(setting.features)
                  : setting.features;
              set.features = run.features
                ? overFeatures(face, run.features)
                : face;
            }
            const scale = metrics?.scale ?? 1;
            if (scale !== 1 && typeof size === 'number') {
              set.size = size * scale;
            }
          }
        }
        if (runs) runs.push(set);
        else if (set !== run) (runs = content.slice(0, i)).push(set);
      }
    }
    if (!lined || !runs || !(linedSize > 0)) {
      return engine.layout(runs ?? content, style, options);
    }
    return linedLayout(engine, runs, style, options, lined, linedSize);
  });
  const match: FontsLike['match'] = (asked, style) => {
    // a face is asked for to be measured, and a list is measured by its
    // first available font
    const family = faces.primary(asked);
    const setting = faces.active
      ? faces.setting(
          family,
          numeric(style.weight ?? 400),
          slantOfRun(style, style),
          100,
          angleOfRun(style, style),
        )
      : null;
    const face = engine.match(setting?.family ?? family, style);
    return setting?.metrics ? withMetrics(face, setting.metrics) : face;
  };
  return new Proxy(laid, {
    get(target, key) {
      if (key === 'match') return match;
      return Reflect.get(target, key, target);
    },
  });
}

/** What two points on a face's axes come to, one object for the pair. */
type Point = Readonly<Record<string, number>>;
const MERGED = new WeakMap<object, WeakMap<Point, Point>>();

/** The point the weight and the width set a face at, with the axes a
 *  page's `font-variation-settings` names put over it (CSS Fonts 4, 7.7,
 *  which is applied last): one object for the pair, as the engine tells
 *  two runs' variations apart by identity. */
function overSetting(face: object, page: Point): Point {
  let byPage = MERGED.get(face);
  if (!byPage) MERGED.set(face, (byPage = new WeakMap()));
  let merged = byPage.get(page);
  if (!merged) {
    byPage.set(page, (merged = Object.freeze({ ...face, ...page }) as Point));
  }
  return merged;
}

type Features = Readonly<Record<string, number>>;

/** What a face's features and a run's come to, one object for the pair:
 *  the engine tells runs apart by their objects. */
const FEATURES = new WeakMap<Features, WeakMap<Features, Features>>();

/** A face's features with its optional ligatures off, one object a face's
 *  (`overFeatures`' reason): what letter spacing leaves of them. */
const UNLIGATED = new WeakMap<Features, Features>();

function unligated(face: Features): Features {
  let off = UNLIGATED.get(face);
  if (!off) {
    let changed = false;
    const out: Record<string, number> = { ...face };
    for (const tag in out) {
      if (OPTIONAL_LIGATURES.has(tag) && out[tag] !== 0) {
        out[tag] = 0;
        changed = true;
      }
    }
    off = changed ? Object.freeze(out) : face;
    UNLIGATED.set(face, off);
  }
  return off;
}

function overFeatures(face: Features, run: Features): Features {
  let byRun = FEATURES.get(face);
  if (!byRun) FEATURES.set(face, (byRun = new WeakMap()));
  let merged = byRun.get(run);
  if (!merged) byRun.set(run, (merged = Object.freeze({ ...face, ...run })));
  return merged;
}

/** Whether a rule overrides any of a face's line metrics. */
function overrides(rule: FaceRuleMetrics): boolean {
  return rule.ascent !== null || rule.descent !== null || rule.lineGap !== null;
}

/**
 * Text in one face whose rule overrides its line metrics, at one size: laid
 * out in lines as tall as the overridden metrics make them, which say where
 * the text stands on its line. The engine scales its own natural line height
 * by the multiplier it is handed, which the layout worked out against the
 * overridden one (`lineHeightMultiplier`), so the multiplier is made the
 * engine's; and its lines' ascent and descent, which the layout places
 * text by (`lineAscent`), are the rule's. Content of more than one face is
 * laid out as the engine sets it.
 */
function linedLayout(
  engine: FontsLike,
  runs: DocumentRun[],
  style: Record<string, unknown>,
  options: Parameters<FontsLike['layout']>[2],
  rule: FaceRuleMetrics,
  size: number,
): ReturnType<FontsLike['layout']> {
  const first = runs[0];
  let own: FaceMetrics;
  try {
    own = engine
      .match(String(first.family ?? style.family), {
        size,
        weight: first.weight ?? style.weight,
        style: first.style ?? style.style,
      })
      .metrics(size, true);
  } catch {
    return engine.layout(runs, style, options);
  }
  const { ascent, descent, gap } = ruledLine(own, rule, size, true);
  const natural = naturalOf(own);
  const wanted = ascent + descent + (Number.isFinite(gap) ? gap : 0);
  if (!(natural > 0)) return engine.layout(runs, style, options);
  const layout = engine.layout(runs, style, {
    ...options,
    lineHeight: ((options.lineHeight ?? 1) * wanted) / natural,
  });
  let lines: typeof layout.lines | null = null;
  return new Proxy(layout, {
    get(target, key) {
      if (key === 'lines') {
        lines ??= target.lines.map((line) => ({ ...line, ascent, descent }));
        return lines;
      }
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** A face's own line height (`faceLineHeight`, which this is below). */
function naturalOf(m: FaceMetrics): number {
  if (typeof m.lineHeight === 'number' && Number.isFinite(m.lineHeight)) {
    return m.lineHeight;
  }
  const gap = m.lineGap ?? m.leading ?? 0;
  return m.ascent + m.descent + (Number.isFinite(gap) ? gap : 0);
}

function numeric(weight: unknown): number {
  return typeof weight === 'number'
    ? weight
    : (NUMERIC[weight as string] ?? 400);
}

type Face = ReturnType<FontsLike['match']>;

/** A face's line metrics at `size` with those a rule overrides in place of
 *  its own, each a fraction of that size (CSS Fonts 4, 11.1): a whole pixel
 *  where whole ones are asked for and the engine's own are, as Blink rounds
 *  a font's metrics after it overrides them. */
function ruledLine(
  own: FaceMetrics,
  rule: FaceRuleMetrics,
  size: number,
  whole: boolean | undefined,
): { ascent: number; descent: number; gap: number } {
  const rounds =
    whole && Number.isInteger(own.ascent) && Number.isInteger(own.descent);
  const of = (part: number | null, its: number): number => {
    if (part === null) return its;
    return rounds ? Math.round(part * size) : part * size;
  };
  return {
    ascent: of(rule.ascent, own.ascent),
    descent: of(rule.descent, own.descent),
    gap: of(rule.lineGap, own.lineGap ?? own.leading ?? 0),
  };
}

/** A face that answers its metrics as a rule has them: its own at the size
 *  scaled, each the rule overrides a fraction of that size, and the line
 *  height theirs together. */
function withMetrics(face: Face, rule: FaceRuleMetrics): Face {
  return new Proxy(face, {
    get(target, key) {
      if (key !== 'metrics') {
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      }
      return (size: number, whole?: boolean): FaceMetrics => {
        const scaled = size * rule.scale;
        const own = target.metrics(scaled, whole);
        // a face its rule only scales has the lines it has at that size
        if (rule.ascent === null && rule.descent === null) {
          if (rule.lineGap === null) return own;
        }
        const { ascent, descent, gap } = ruledLine(own, rule, scaled, whole);
        return {
          ...own,
          ascent,
          descent,
          lineGap: gap,
          leading: gap,
          lineHeight: ascent + descent + (Number.isFinite(gap) ? gap : 0),
        };
      };
    },
  });
}
