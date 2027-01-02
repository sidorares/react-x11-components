// Text layouts kept from one layout pass to the next, by what they lay out.
//
// An edit runs the whole pipeline again — parse, cascade, boxes, layout —
// because an HTML document is one string and any character of it can change
// any box. Most of a pass over a long document was the text engine laying
// every paragraph out again: three quarters of an edit to 600 KB, identical
// to the last time for all but the paragraph that changed.
//
// So a layout is kept with what went into it — the runs' text and styles,
// the block's style and the options — and a pass that asks for the same
// again gets the same layout back. Nothing a layout is found by names a box or
// an element, which is what makes it survive a re-parse: the runs carry no
// element (hit testing finds a run's element through the document's text
// index, `LineText.spans`), so a layout says nothing about which parse it
// was made for.
//
// Two generations bound it: a pass may take what the pass before used, and
// what neither used is dropped. A long document costs one pass's layouts
// and the layouts an edit replaced, never the history of every edit.
import type { TextLayoutLike } from './boxes.js';
import type { DocumentRun, FontsLike } from './inline.js';

/** The size text set at no size is handed to an engine at where the engine
 *  reads 0 as a size of its own: a thousandth of a pixel, which rounds to
 *  no room and no ink. */
const NEXT_TO_NONE = 1 / 1024;

/** Whether an engine lays text of no size out at some size, by engine. */
const READS_NONE_AS_SOME = new WeakMap<FontsLike, boolean>();

/**
 * Whether an engine reads a size of 0 as a size of its own: asked of it,
 * once, with a letter. CoreText reads 0 as its default twelve points, so
 * a line holding text of no size was twelve points tall on macOS, and the
 * text was drawn; ntk lays it out at no size.
 */
function readsNoneAsSome(engine: FontsLike): boolean {
  let answer = READS_NONE_AS_SOME.get(engine);
  if (answer === undefined) {
    answer = false;
    try {
      const probe = engine.layout([{ text: 'x', size: 0 }], { size: 0 }, {});
      const line = probe.lines[0];
      answer = !!line && (line.height > 0.25 || line.width > 0.25);
    } catch {
      // an engine that will not lay it out at all is asked nothing more
    }
    READS_NONE_AS_SOME.set(engine, answer);
  }
  return answer;
}

/**
 * The engine's layout of these runs, with text of no size handed over at
 * next to none where the engine would read 0 as a size of its own
 * (`readsNoneAsSome`): each run that says 0, or says nothing under a block
 * that does. The block's own size is handed over as it came, so nothing
 * else about such a block's lines changes. What the layout is kept by is
 * what was asked for.
 */
export function sizedFor(
  engine: FontsLike,
  content: DocumentRun[],
  style: Record<string, unknown>,
  options: Parameters<FontsLike['layout']>[2],
): TextLayoutLike {
  const inherited = style.size === 0;
  const none = (run: DocumentRun): boolean => {
    const size = (run as { size?: number }).size;
    return size === 0 || (inherited && size === undefined);
  };
  if (!content.some(none) || !readsNoneAsSome(engine)) {
    return engine.layout(content, style, options);
  }
  return engine.layout(
    content.map((run) => (none(run) ? { ...run, size: NEXT_TO_NONE } : run)),
    style,
    options,
  );
}

export class TextLayoutCache {
  /** The fonts to lay out with: the engine's, answered from here when a
   *  layout is already on hand. One object for the cache's life, since the
   *  measurements keyed on the fonts (a space's advance) are kept per
   *  object. */
  readonly fonts: FontsLike;
  private _now = new Map<number, Kept[]>();
  private _before = new Map<number, Kept[]>();
  /** Each layout handed out, and what it was made from (`inputsOf`). */
  private _inputs = new WeakMap<TextLayoutLike, Kept>();

  constructor(
    readonly engine: FontsLike,
    /** The cache this one follows, where faces came and the text it set
     *  stays drawn until it is set again: a restyle in place of its ink
     *  (`inputsOf`) makes it again from what it was made from. */
    before: TextLayoutCache | null = null,
  ) {
    if (before) this._inputs = before._inputs;
    this.fonts = {
      engine,
      layout: (content, style, options) =>
        this._layout(content, style, options),
      match: (family, style) => engine.match(family, style),
      // the engine's, which a layout asked of the cache is laid out by
      justifies:
        engine.justifies === true || engine.justifies === 'rest'
          ? engine.justifies
          : false,
      justifiesIdeographs: engine.justifiesIdeographs === true,
    };
  }

  /** A pass is starting: what the last one used, this one may reuse. */
  begin(): void {
    this._before = this._now;
    this._now = new Map();
  }

  /**
   * The layout for these inputs: one this pass has already made or used,
   * else one the pass before used, else the engine's.
   *
   * A layout is filed under a hash of its width and a summary of its text
   * (`keyOf`), and found by comparing everything it was made from, field by
   * field, text and all. The first version spelled all of it into one
   * string key, every field of every run, and that string was the cost: a
   * pass over a 600 KB document asks for 8,800 layouts of 15,400 runs. The
   * text alone as the key was still the whole document built, flattened and
   * hashed a pass, and even a summary spelled as a string was one to build
   * and hash for every layout; the comparison that finds the layout reads
   * the text once.
   */
  private _layout(
    content: DocumentRun[],
    style: Record<string, unknown>,
    options: Parameters<FontsLike['layout']>[2],
  ): TextLayoutLike {
    const key = keyOf(content, options.maxWidth);
    const now = this._now.get(key);
    let kept = now && find(now, content, style, options);
    if (kept) return kept.layout;
    kept = find(this._before.get(key), content, style, options) ?? {
      // copies, so that nothing done to the inputs afterwards can change
      // what this layout is found by
      content: content.map((run) => ({ ...run })),
      style: { ...style },
      options: { ...options },
      layout: sizedFor(this.engine, content, style, options),
    };
    if (now) now.push(kept);
    else this._now.set(key, [kept]);
    this._inputs.set(kept.layout, kept);
    return kept.layout;
  }

  /**
   * What a layout this cache handed out was made from — its runs, the
   * block's style and the options, copies all — or undefined for one it
   * did not. A pointer move that changes only a paragraph's ink lays the
   * same text out again with the new ink from these, where the pass would
   * have laid out the document (`HtmlViewNode._hoverInPlace`).
   */
  inputsOf(layout: TextLayoutLike):
    | {
        readonly content: readonly DocumentRun[];
        readonly style: Record<string, unknown>;
        readonly options: Options;
      }
    | undefined {
    return this._inputs.get(layout);
  }
}

/** How many characters of a text's start and of its end go into its key. */
const KEY_EDGE = 16;

/**
 * What a layout is filed under: a hash of its width, its runs' count, its
 * text's length, and the text's first and last few characters, small
 * enough to stay a small integer. Paragraphs that share all of that, or
 * whose hashes meet, are told apart by `find`; a key of the whole text was
 * the text copied and hashed for every layout of every pass.
 */
function keyOf(content: readonly DocumentRun[], maxWidth: unknown): number {
  let length = 0;
  for (const run of content) length += run.text.length;
  let h = Math.imul(content.length ^ length, 0x9e3779b1);
  if (typeof maxWidth === 'number') {
    h = Math.imul(h ^ Math.round(maxWidth * 64), 0x85ebca6b);
  }
  let n = 0;
  for (let i = 0; i < content.length && n < KEY_EDGE; i += 1) {
    const text = content[i].text;
    for (let j = 0; j < text.length && n < KEY_EDGE; j += 1, n += 1) {
      h = Math.imul(h ^ text.charCodeAt(j), 0x01000193);
    }
  }
  n = 0;
  for (let i = content.length - 1; i >= 0 && n < KEY_EDGE; i -= 1) {
    const text = content[i].text;
    for (let j = text.length - 1; j >= 0 && n < KEY_EDGE; j -= 1, n += 1) {
      h = Math.imul(h ^ text.charCodeAt(j), 0x01000193);
    }
  }
  return h & 0x3fffffff;
}

type Options = Parameters<FontsLike['layout']>[2];

/** A layout, and a copy of everything it was made from. */
interface Kept {
  content: DocumentRun[];
  style: Record<string, unknown>;
  options: Options;
  layout: TextLayoutLike;
}

/** The layout among `kept` made from exactly these inputs. */
function find(
  kept: Kept[] | undefined,
  content: readonly DocumentRun[],
  style: Record<string, unknown>,
  options: Options,
): Kept | undefined {
  if (!kept) return undefined;
  outer: for (const candidate of kept) {
    if (candidate.content.length !== content.length) continue;
    if (!sameOptions(candidate.options, options)) continue;
    if (!sameStyle(candidate.style, style)) continue;
    for (let i = 0; i < content.length; i += 1) {
      if (!sameRun(candidate.content[i], content[i])) continue outer;
    }
    if (!sameGroups(candidate.content, content)) continue;
    return candidate;
  }
  return undefined;
}

/**
 * Whether two paragraphs' runs fall into the same `nowrap` groups. A group
 * is the element its runs share (`holdNoWrap`), a `Box` a build makes anew,
 * and nothing reads it but to ask whether two runs share one — ntk where it
 * breaks a line, `pretty.ts` where it scores the breaks — so runs whose
 * groups answer one to one are the same runs. Told apart by the box, every
 * paragraph with a `nowrap` element in it was laid out again after every
 * build: Wikipedia's reference marks, 530 layouts of an article a pass.
 */
function sameGroups(
  a: readonly DocumentRun[],
  b: readonly DocumentRun[],
): boolean {
  let i = 0;
  while (i < a.length && a[i].nowrap === b[i].nowrap) i += 1;
  if (i === a.length) return true;
  const there = new Map<unknown, unknown>();
  const back = new Map<unknown, unknown>();
  for (i = 0; i < a.length; i += 1) {
    const x = a[i].nowrap;
    const y = b[i].nowrap;
    if (!x || !y) {
      if (x || y) return false;
      continue;
    }
    const seen = there.get(x);
    if (seen === undefined) {
      if (back.has(y)) return false;
      there.set(x, y);
      back.set(y, x);
    } else if (seen !== y) {
      return false;
    }
  }
  return true;
}

/**
 * Every field of a run: two runs are the same run when these are. Checked
 * against `DocumentRun` by the compiler, so a field added there or to
 * `TextRun` cannot be left out of the list, and `sameRun` compares each of
 * them, which a test holds it to.
 */
export const RUN_FIELDS = [
  'text',
  'family',
  'size',
  'weight',
  'style',
  'color',
  'letterSpacing',
  'bg',
  'bgFill',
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
  'overlineAscent',
  'href',
  'features',
  'nowrap',
  'shapeApart',
  'kernAcross',
  'inline',
  'stretch',
  'slant',
  'angle',
  'opticalSizing',
  'synthesizesBold',
  'palette',
  'emphasis',
  'hyphen',
  'variations',
  'language',
  'adjustBy',
  'emoji',
  'asWritten',
] as const satisfies readonly (keyof DocumentRun)[];

/** A field of `DocumentRun` missing from `RUN_FIELDS` names itself here. */
type Unlisted = Exclude<keyof DocumentRun, (typeof RUN_FIELDS)[number]>;
const everyField: [Unlisted] extends [never] ? true : Unlisted = true;
void everyField;

/**
 * Whether two runs are the same run: `RUN_FIELDS`, spelled out. A
 * paragraph's runs are compared on every pass over a long document, and
 * walking each run's own fields, or the list's, was most of what finding
 * its layout cost. A field `DocumentRun` does not name is not the engine's
 * to read, nor the document's below the cache (`axes.ts`), and two runs
 * that differ only there are the same. `nowrap` is compared across the
 * paragraph instead (`sameGroups`).
 */
function sameRun(a: DocumentRun, b: DocumentRun): boolean {
  return (
    a.text === b.text &&
    a.family === b.family &&
    a.size === b.size &&
    a.weight === b.weight &&
    a.style === b.style &&
    a.color === b.color &&
    a.letterSpacing === b.letterSpacing &&
    a.emphasis === b.emphasis &&
    a.bg === b.bg &&
    a.bgFill === b.bgFill &&
    a.underline === b.underline &&
    a.underlineStyle === b.underlineStyle &&
    a.underlineOffset === b.underlineOffset &&
    a.underlineThickness === b.underlineThickness &&
    a.strike === b.strike &&
    a.strikeStyle === b.strikeStyle &&
    a.strikeThickness === b.strikeThickness &&
    a.overline === b.overline &&
    a.overlineStyle === b.overlineStyle &&
    a.overlineThickness === b.overlineThickness &&
    a.overlineAscent === b.overlineAscent &&
    a.href === b.href &&
    a.features === b.features &&
    a.shapeApart === b.shapeApart &&
    a.kernAcross === b.kernAcross &&
    a.inline === b.inline &&
    a.stretch === b.stretch &&
    a.slant === b.slant &&
    a.angle === b.angle &&
    a.opticalSizing === b.opticalSizing &&
    a.synthesizesBold === b.synthesizesBold &&
    a.palette === b.palette &&
    a.emphasis === b.emphasis &&
    a.hyphen === b.hyphen &&
    a.variations === b.variations &&
    a.language === b.language &&
    a.adjustBy === b.adjustBy &&
    a.emoji === b.emoji &&
    a.asWritten === b.asWritten
  );
}

/** Whether two blocks' styles are the same: a block's style is a run's
 *  fields, which the engine reads as the paragraph's, without the text. */
function sameStyle(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): boolean {
  return (
    a.family === b.family &&
    a.size === b.size &&
    a.weight === b.weight &&
    a.style === b.style &&
    a.color === b.color &&
    a.letterSpacing === b.letterSpacing &&
    a.bg === b.bg &&
    a.bgFill === b.bgFill &&
    a.underline === b.underline &&
    a.underlineStyle === b.underlineStyle &&
    a.underlineOffset === b.underlineOffset &&
    a.underlineThickness === b.underlineThickness &&
    a.strike === b.strike &&
    a.strikeStyle === b.strikeStyle &&
    a.strikeThickness === b.strikeThickness &&
    a.overline === b.overline &&
    a.overlineStyle === b.overlineStyle &&
    a.overlineThickness === b.overlineThickness &&
    a.overlineAscent === b.overlineAscent &&
    a.href === b.href &&
    a.features === b.features &&
    a.nowrap === b.nowrap &&
    a.shapeApart === b.shapeApart &&
    a.kernAcross === b.kernAcross &&
    a.inline === b.inline &&
    a.stretch === b.stretch &&
    a.slant === b.slant &&
    a.angle === b.angle &&
    a.opticalSizing === b.opticalSizing &&
    a.synthesizesBold === b.synthesizesBold &&
    a.palette === b.palette &&
    a.emphasis === b.emphasis &&
    a.hyphen === b.hyphen &&
    a.variations === b.variations &&
    a.language === b.language &&
    a.adjustBy === b.adjustBy &&
    a.emoji === b.emoji &&
    a.asWritten === b.asWritten
  );
}

/** Every option a layout is made with, held to the engine's by the
 *  compiler as `RUN_FIELDS` is to `DocumentRun`. */
export const OPTION_FIELDS = [
  'maxWidth',
  'lineHeight',
  'align',
  'direction',
  'maxLines',
  'overflow',
  'overflowWrap',
  'wrap',
  'fit',
  'wholePixelMetrics',
  'justify',
] as const satisfies readonly (keyof Options)[];

/** An option missing from `OPTION_FIELDS` names itself here. */
type UnlistedOption = Exclude<keyof Options, (typeof OPTION_FIELDS)[number]>;
const everyOption: [UnlistedOption] extends [never] ? true : UnlistedOption =
  true;
void everyOption;

/** Whether two layouts' options are the same: `OPTION_FIELDS`, spelled
 *  out. */
function sameOptions(a: Options, b: Options): boolean {
  return (
    a.maxWidth === b.maxWidth &&
    a.lineHeight === b.lineHeight &&
    a.align === b.align &&
    a.direction === b.direction &&
    a.maxLines === b.maxLines &&
    a.overflow === b.overflow &&
    a.overflowWrap === b.overflowWrap &&
    a.wrap === b.wrap &&
    a.justify === b.justify &&
    a.fit === b.fit &&
    a.wholePixelMetrics === b.wholePixelMetrics
  );
}
