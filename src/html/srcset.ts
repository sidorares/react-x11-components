// Which image an `<img>` shows: HTML's "selecting an image source"
// (4.8.4.3) — its `srcset` and `sizes`, and the `<source>` elements of a
// `<picture>` around it.
//
// An `<img src>` alone is one URL, asked for as the markup is read
// (`HtmlViewNode._sweep`). An `<img srcset>`, or one in a `<picture>`, is a
// choice: the first `<source>` whose `media` holds, whose `type` decodes here
// and whose `srcset` has a candidate, else the `<img>`'s own; of its
// candidates, the one dense enough for the display. That turns on the
// viewport, the display's scale, the colour scheme and the desktop's
// preference for motion — a `<source media="(prefers-reduced-motion:
// reduce)">` is a still frame in place of an animated image — so it is made
// where those are known, before the boxes are built, for the width they are
// built at, and made again when one of them moves, as a browser makes it
// again when its window does.
//
// The choice is a URL and a pixel density, and the density is the image's
// size: a candidate drawn at 2x is half its pixels across, and a `w`
// candidate is as wide as `sizes` says, whatever its file is. So a choice
// that keeps its URL and changes its density still changes the box.
//
// Two things a choice decides besides the image. The `<source>` it took is
// the `<img>`'s dimension attribute source where it has a `width` or a
// `height`, whose attributes size the image in place of its own
// (`dimensionSource`), so the cascade asks it. And an image whose `sizes`
// is `auto` is as wide as it is laid out, so its candidate is picked once
// layout has said (`chooseLaidOut`), from a set chosen with the rest.
//
// Asking for the chosen URL is still the host's (`onResource`), and a
// declined one is an ordinary state: the image is framed as any declined
// image is. A lazy image chooses as any does, and what it chose waits to be
// near the viewport to be asked for (`HtmlViewNode._waitsLazily`).
import type { AnyNode, Element } from 'domhandler';
import {
  attr,
  childrenOf,
  imageCors,
  isElement,
  loadsLazily,
  tagOf,
} from './dom.js';
import { corsKeyed } from './url.js';
import {
  mediaMatches,
  parseMediaQuery,
  readerKey,
  readIdent,
  splitSelectors,
} from './css/parse.js';
import { closeBrackets } from './css/vars.js';
import type { MediaCondition, ReaderPreferences } from './css/parse.js';
import { parseLength } from './css/values.js';

/** An image candidate as a `srcset` writes it: a URL and its `w` or `x`
 *  descriptor, or neither, which is `1x`. */
export interface Candidate {
  url: string;
  width?: number;
  /** Its `h` descriptor, which says its ratio where `sizes` says a width
   *  and a height (`FittedSize`). */
  height?: number;
  density?: number;
}

/** A candidate with its pixel density: device pixels of the image to the
 *  CSS pixel it is drawn at. */
export interface ImageSource {
  url: string;
  density: number;
  /** The filter list a `filter()` puts the image through, its pixels
   *  filtered before it is drawn (Filter Effects 1, 12). */
  filter?: readonly import('./css/filter.js').FilterFunction[];
}

/** What a choice turns on. */
export interface SourceEnv {
  /** The viewport, in CSS pixels: what a `media` query asks about, and
   *  what a `vw` or a `vh` in `sizes` is a hundredth of. */
  width: number;
  height: number;
  /** Device pixels to the CSS pixel: the density a candidate is chosen
   *  for. */
  scale: number;
  scheme: 'light' | 'dark';
  /** Whether the desktop has asked for less motion: a `media` query's
   *  `prefers-reduced-motion`. */
  reader: boolean | ReaderPreferences;
  /** Whether the host runs the document's scripts, which a `media` may
   *  ask (`scripting`). */
  scripting: boolean;
  /** Whether an image of this MIME type decodes here: a `<source type>`'s
   *  question (`decodesImageType`). */
  decodes(type: string): boolean;
}

/** One entry of a `sizes` list: a media condition, or none, and a length
 *  as written, evaluated against the viewport each time it is asked — or
 *  `auto`, the image's laid-out width. */
export interface SizeEntry {
  media: MediaCondition[] | null;
  length: string;
  /** What a size of both axes, `cover 300px 200px`, says besides. */
  fit?: 'cover' | 'contain';
  height?: string;
}

/** A source size of both axes: the box an image covers or is contained in,
 *  which each candidate's own ratio makes a width of (`widthIn`). */
export interface FittedSize {
  width: number;
  height: number;
  fit: 'cover' | 'contain';
}

/** What a `sizes` list comes to, in CSS pixels. */
export type SourceSize = number | FittedSize;

/** The width an image of `ratio` is drawn at for a source size: the box's
 *  own where it has no ratio. */
function widthIn(size: SourceSize, ratio: number | null): number {
  if (typeof size === 'number') return size;
  if (ratio === null) return size.width;
  const scaled = size.height * ratio;
  return size.fit === 'cover'
    ? Math.max(size.width, scaled)
    : Math.min(size.width, scaled);
}

function sameSize(
  a: SourceSize | null | undefined,
  b: SourceSize | null | undefined,
): boolean {
  if (a === b) return true;
  return (
    !!a &&
    !!b &&
    typeof a === 'object' &&
    typeof b === 'object' &&
    a.width === b.width &&
    a.height === b.height &&
    a.fit === b.fit
  );
}

/** HTML's "ASCII whitespace". */
function isSpace(c: string): boolean {
  return c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';
}

/** A valid floating-point number (HTML 2.3.4.3): `1`, `1.5`, `.5`, `1e1`,
 *  signed with a minus and never a plus; `1.` is none. */
const FLOAT = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?$/;
const INTEGER = /^\d+$/;

/**
 * A `srcset` attribute's candidates (HTML 4.8.4.3, "parse a srcset
 * attribute"). A URL runs to white space, not to a comma, so a `data:` URL
 * and a URL with a comma in its query are one candidate each; commas after
 * a URL end it. A candidate whose descriptors are not one `w`, one `x`, or
 * a `w` with an `h`, is dropped and the rest are kept — `1X`, `1.x`, `+1x`
 * and `0w` are each a candidate nobody chooses, in every browser.
 */
export function parseSrcset(input: string): Candidate[] {
  const out: Candidate[] = [];
  const n = input.length;
  let i = 0;
  for (;;) {
    while (i < n && (isSpace(input[i]) || input[i] === ',')) i += 1;
    if (i >= n) return out;
    const start = i;
    while (i < n && !isSpace(input[i])) i += 1;
    let url = input.slice(start, i);
    const descriptors: string[] = [];
    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '');
    } else {
      while (i < n && isSpace(input[i])) i += 1;
      // the descriptor tokenizer: white space parts descriptors, a comma
      // ends the candidate, and a comma inside parentheses does not
      let current = '';
      let state: 'in' | 'parens' | 'after' = 'in';
      for (; ; i += 1) {
        const c = i < n ? input[i] : null;
        if (state === 'in') {
          if (c === null) {
            if (current) descriptors.push(current);
            break;
          }
          if (isSpace(c)) {
            if (current) {
              descriptors.push(current);
              current = '';
              state = 'after';
            }
          } else if (c === ',') {
            i += 1;
            if (current) descriptors.push(current);
            break;
          } else {
            current += c;
            if (c === '(') state = 'parens';
          }
        } else if (state === 'parens') {
          if (c === null) {
            descriptors.push(current);
            break;
          }
          current += c;
          if (c === ')') state = 'in';
        } else {
          if (c === null) break;
          if (!isSpace(c)) {
            // read again, in a descriptor
            state = 'in';
            i -= 1;
          }
        }
      }
    }
    const candidate = candidateOf(url, descriptors);
    if (candidate) out.push(candidate);
  }
}

/** A URL and its descriptors as one candidate, or null where they are not
 *  one (the "descriptor parser"). Case matters: `400W` is no width. */
function candidateOf(url: string, descriptors: string[]): Candidate | null {
  let width: number | undefined;
  let density: number | undefined;
  let height: number | undefined;
  for (const d of descriptors) {
    const kind = d[d.length - 1];
    const value = d.slice(0, -1);
    if (kind === 'w' && INTEGER.test(value)) {
      if (width !== undefined || density !== undefined) return null;
      width = Number(value);
      if (width === 0) return null;
    } else if (kind === 'x' && FLOAT.test(value)) {
      if (width !== undefined || density !== undefined) return null;
      if (height !== undefined) return null;
      density = Number(value);
      if (density < 0) return null;
    } else if (kind === 'h' && INTEGER.test(value)) {
      // a candidate with one and no width is none
      if (height !== undefined || density !== undefined) return null;
      height = Number(value);
      if (height === 0) return null;
    } else {
      return null;
    }
  }
  if (height !== undefined && width === undefined) return null;
  return width !== undefined
    ? height !== undefined
      ? { url, width, height }
      : { url, width }
    : density !== undefined
      ? { url, density }
      : { url };
}

/**
 * A `sizes` attribute's entries (HTML's "parse a sizes attribute"), each a
 * media condition, or none, before a length or `auto`: the first whose
 * condition holds is the size, and with none, `100vw`. An entry whose
 * length is no non-negative length — a percentage, a number, `-10px` — or
 * whose condition is no condition — `screen` — is passed over. `auto` is
 * kept, for `sourceSize` to pass over where it has no width for it.
 *
 * A size may be a width and a height after `cover` or `contain`
 * (whatwg/html's two-dimensional source sizes): `cover 300px 200px`.
 */
export function parseSizes(input: string): SizeEntry[] {
  const out: SizeEntry[] = [];
  // a comment parts what is on either side of it, as a space does
  const text = input.replace(/\/\*[^]*?(?:\*\/|$)/g, ' ');
  for (const written of splitSelectors(text)) {
    // as CSS's tokenizer reads it: a function the attribute ends in is
    // closed there, and a unit may be written with escapes
    const entry = closeBrackets(written);
    const at = lastComponent(entry);
    if (at < 0) continue;
    let length = writtenLength(entry.slice(at));
    const auto = /^auto$/i.test(length);
    if (auto) length = 'auto';
    else if (!isSourceSize(length)) continue;
    let condition = entry.slice(0, at).trim();
    const size: Omit<SizeEntry, 'media'> = { length };
    const fitted = auto ? null : fittedSize(condition);
    if (fitted) {
      size.fit = fitted.fit;
      size.height = length;
      size.length = fitted.width;
      condition = fitted.before;
    }
    if (!condition) {
      out.push({ media: null, ...size });
      // a size with no condition is the size; what follows it is never
      // reached — but past an `auto` it is, where there is no width
      if (!auto) break;
      continue;
    }
    // a `<media-condition>`, which has no media type: `(…)` or `not (…)`
    // and no `auto` is under one
    if (auto || !/^(?:not\s+)?\(/i.test(condition)) continue;
    if (straysFrom(condition)) continue;
    out.push({ media: parseMediaQuery(condition), ...size });
  }
  return out;
}

/** A length as written, its unit's escapes read. */
function writtenLength(text: string): string {
  const length = text.trim();
  const number = /^[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/i.exec(length)?.[0];
  if (number && length.includes('\\')) {
    const unit = readIdent(length, number.length);
    if (unit.end === length.length) return number + unit.value;
  }
  return length;
}

/** The fit and the width ahead of an entry's height, and what is before
 *  them; null where the entry is of one length. */
function fittedSize(
  text: string,
): { fit: 'cover' | 'contain'; width: string; before: string } | null {
  const at = lastComponent(text);
  if (at <= 0) return null;
  const fit = /(?:^|[\s)])(cover|contain)\s*$/i.exec(text.slice(0, at))?.[1];
  const width = writtenLength(text.slice(at));
  if (!fit || !isSourceSize(width)) return null;
  return {
    fit: fit.toLowerCase() as 'cover' | 'contain',
    width,
    before: text.slice(0, at).trimEnd().slice(0, -fit.length).trim(),
  };
}

/** Whether a media condition has a token between its brackets that is none
 *  of a condition's: `(min-width: 0) cover 10px`. */
function straysFrom(condition: string): boolean {
  let depth = 0;
  let outside = '';
  for (const c of condition) {
    if (c === '(') {
      if (!depth) outside += ' ';
      depth += 1;
    } else if (c === ')') depth -= 1;
    else if (!depth) outside += c;
  }
  return /\b(?:cover|contain)\b|(?:^|\s)[-+.\d]/i.test(outside);
}

/** Where the last component value of an entry starts: a function with its
 *  name, a block, or a token — `calc(100vw - 2rem)`, or `100vw` after
 *  `(max-width: 600px)` with no space between. -1 where its parentheses do
 *  not balance. */
function lastComponent(text: string): number {
  if (text.endsWith(')')) {
    let depth = 0;
    for (let i = text.length - 1; i >= 0; i -= 1) {
      if (text[i] === ')') depth += 1;
      else if (text[i] === '(' && --depth === 0) {
        let start = i;
        while (start > 0 && /[\w-]/.test(text[start - 1])) start -= 1;
        return start;
      }
    }
    return -1;
  }
  let start = text.length;
  while (start > 0 && !/[\s()]/.test(text[start - 1])) start -= 1;
  return start;
}

/** Units against a viewport nobody has, to tell whether a length is one. */
const PROBE = { em: 16, rem: 16, vw: 1000, vh: 1000, scale: 1 };

/** A math function's name, which may come out below zero and is held at
 *  zero where it does, where a length written below zero is none. */
const MATH = /^(?:-webkit-)?(?:calc(?:-mix)?|min|max|clamp)\(/i;

/** Whether a `sizes` length is a non-negative `<length>`, or a math
 *  function of lengths. */
function isSourceSize(length: string): boolean {
  const px = parseLength(length, PROBE);
  return typeof px === 'number' && (px >= 0 || MATH.test(length));
}

/**
 * The size, in CSS pixels, a `sizes` list comes to: the length of its first
 * entry whose condition holds, and the viewport's width where none does.
 * Its units are a media query's (Media Queries 4, 1.3): an `em` is the
 * initial font size, 16px, whatever the document sets.
 *
 * `auto` is `width`, the image's laid-out width, and is passed over where
 * that is null: where the image does not allow `auto` (`allowsAutoSizes`),
 * or has not been laid out — as Firefox and WebKit pass it over, and HTML
 * does. Chrome 154 takes `100vw` for the whole list in an image that does
 * not load lazily.
 */
export function sourceSize(
  entries: SizeEntry[],
  env: SourceEnv,
  width: SourceSize | null = null,
): SourceSize {
  for (const { media, length, fit, height } of entries) {
    const auto = length === 'auto';
    if (auto && width === null) continue;
    if (
      media &&
      !mediaMatches(
        [media],
        env.width,
        env.scheme,
        env.height,
        env.scale,
        env.reader,
        env.scripting,
      )
    ) {
      continue;
    }
    if (auto) return width ?? env.width;
    const units = {
      em: 16,
      rem: 16,
      vw: env.width,
      vh: env.height,
      scale: 1,
    };
    const px = parseLength(length, units);
    if (typeof px !== 'number') continue;
    if (!fit) return Math.max(0, px);
    const down = parseLength(height!, units);
    if (typeof down === 'number') {
      return { width: Math.max(0, px), height: Math.max(0, down), fit };
    }
  }
  return env.width;
}

/**
 * Each candidate's pixel density (HTML's "normalize the source densities"):
 * an `x` as written, a `w` over the source size, and `1x` for neither. A
 * size of 0 makes every `w` candidate infinitely dense, and its image no
 * size at all, as in every browser. Under a size of both axes each is over
 * the width its own ratio comes to there, its `h` descriptor's or else
 * `ratio`, the dimension attributes'.
 */
export function normalize(
  set: Candidate[],
  size: SourceSize,
  ratio: number | null = null,
): ImageSource[] {
  return set.map((c) => ({
    url: c.url,
    density:
      c.density ??
      (c.width !== undefined
        ? c.width / widthIn(size, c.height ? c.width / c.height : ratio)
        : 1),
  }));
}

/**
 * The candidate a display of `scale` device pixels to the CSS pixel shows:
 * the least dense at or above it, else the densest; of equal densities, the
 * first written. Chrome, Firefox and Safari all choose this way — Chrome
 * once took a candidate below the scale where the scale fell short of the
 * geometric mean of the two around it, and no longer does (Chrome 154: `1x,
 * 5x` at 1.5 is `5x`). An `image-set()` chooses among its options the
 * same way (`style.ts`), and its `T` carries what each option draws.
 *
 * `held` names a URL this document has already asked for, and a denser
 * candidate held is taken over a lighter one asked for anew: Chrome's
 * `AvoidDownloadIfHigherDensityResourceIsInCache`, which is why a window
 * that narrows keeps the image it has, at the new density, where Firefox
 * fetches the lighter one.
 */
export function pick<T extends ImageSource>(
  sources: readonly T[],
  scale: number,
  held?: (url: string) => boolean,
): T | null {
  if (!sources.length) return null;
  const sorted = sources
    .map((source, order) => ({ source, order }))
    .sort((a, b) => a.source.density - b.source.density || a.order - b.order);
  const unique: T[] = [];
  for (const { source } of sorted) {
    const last = unique[unique.length - 1];
    if (!last || last.density !== source.density) unique.push(source);
  }
  let winner = unique.findIndex((s) => s.density >= scale);
  if (winner < 0) winner = unique.length - 1;
  if (held) {
    for (let i = unique.length - 1; i > winner; i -= 1) {
      if (held(unique[i].url)) return unique[i];
    }
  }
  return unique[winner];
}

/** The elements an `<img>`'s choice reads: its `<picture>`'s children, the
 *  `<source>`s before it among them, or only itself. */
function sourcesOf(img: Element): readonly AnyNode[] {
  const parent = img.parent;
  return parent && isElement(parent) && tagOf(parent) === 'picture'
    ? childrenOf(parent)
    : [img];
}

/**
 * Whether an `<img>` allows `auto` in its `sizes`, and its `<source>`s' (HTML
 * 4.8.3, "allows auto-sizes"): it loads lazily, and its own `sizes` is
 * `auto` or starts with `auto,` — as written, so a space before it, or an
 * `auto` after another entry, is none, as Firefox and WebKit read it.
 * Chrome 154 takes either, and `100vw` for the whole list in an image that
 * does not load lazily.
 */
export function allowsAutoSizes(img: Element): boolean {
  if (!loadsLazily(img)) return false;
  const sizes = attr(img, 'sizes')?.toLowerCase();
  return sizes === 'auto' || sizes?.startsWith('auto,') === true;
}

/**
 * An `<img>`'s dimension attribute source, given the `<source>` its
 * candidates came from: that source where it has a `width` or a `height`,
 * and the `<img>` otherwise (HTML's "update the source set").
 */
function dimensionsOf(img: Element, source: Element | null): Element {
  return source &&
    (attr(source, 'width') !== undefined ||
      attr(source, 'height') !== undefined)
    ? source
    : img;
}

/** The ratio an element's `width` and `height` make (HTML 15.4.3), where
 *  both are numbers and neither is zero. */
function attributeRatio(el: Element): number | null {
  const width = plainNumber(attr(el, 'width'));
  const height = plainNumber(attr(el, 'height'));
  return width && height ? width / height : null;
}

/** An attribute that is a dimension value and no percentage. */
function plainNumber(value: string | undefined): number | null {
  const m = /^[\t\n\f\r ]*(\d+(?:\.\d*)?)(%?)/.exec(value ?? '');
  return m && !m[2] ? Number(m[1]) : null;
}

/** The store a choice asks for its URLs through, and asks the state of:
 *  `'pending'` until an image's pixels are in, and whether its size is
 *  known, which its header may say before them (`ResourceStore`). Asked
 *  for a URL that waits to be near the viewport, it asks nothing, and the
 *  state stays null (`HtmlViewNode._waitsLazily`). */
export interface SourceStore {
  request(url: string, element: Element): void;
  /** Whether an element waits to be near the viewport for this URL of its
   *  own, whatever the store has of it for another. */
  waits(element: Element, url: string): boolean;
  state(url: string): 'pending' | 'ready' | 'failed' | null;
  sized(url: string): boolean;
}

/** What a round of choices changed (`ImageSources.choose`). */
export interface SourceChanges {
  /** The images whose source shown changed: its URL, or its density. */
  shown: Element[];
  /** The images whose dimension attribute source is another element now,
   *  whose styles the attributes it has make (`dimensionSource`). */
  restyle: Element[];
}

interface Choice {
  /** The attributes it was made from (`signatureOf`). */
  signature: string;
  /** The environment it was made in (`envKey`). */
  env: string;
  /** The `<source>` its candidates came from, or null for the `<img>`'s
   *  own. */
  source: Element | null;
  /** Those candidates, and the `sizes` they are measured against. */
  set: Candidate[];
  sizes: SizeEntry[];
  /** Whether the size may be the image's laid-out width: `auto` in
   *  `sizes`, in an image that allows it. Its candidate is picked once
   *  the image is laid out (`chooseLaidOut`). */
  auto: boolean;
  /** The laid-out width it was picked at, in CSS pixels, where `auto`:
   *  null where it had none, and undefined until it is picked. */
  width: SourceSize | null | undefined;
  /** The dimension attributes' ratio it was picked with. */
  ratio: number | null;
  chosen: ImageSource | null;
  /** What the element showed when this was chosen, which it goes on
   *  showing while `chosen` is on its way: HTML's current request, beside
   *  the pending one. Null where it showed nothing that had arrived. */
  previous: ImageSource | null;
}

/** Parses kept between choices, by the text parsed; a bound keeps a
 *  long-lived element fed one document after another from keeping them
 *  all. */
const KEPT = 512;

/**
 * The choices a document's `<img srcset>`s and `<picture>`s have made.
 *
 * A choice is made again when the environment it was made in moves, or the
 * attributes it was made from change — not when an image arrives, nor when
 * the document is merely read again (a streamed append): `held` makes a
 * choice depend on what has been asked for, and a choice made again on any
 * of those would trade an image for a denser one some other element asked
 * for, which no browser does once an image has its source.
 *
 * An image whose `sizes` is `auto` is chosen in two halves: its source with
 * the rest, before the boxes are built, since that turns on the viewport
 * and its attributes size the box; and its candidate once it is laid out,
 * again when its width moves. HTML gives such an image `contain: size`
 * (the UA sheet), so its width is no candidate's to change, and the second
 * half cannot change what it was made from.
 */
export class ImageSources {
  private _store: SourceStore;
  private _choices = new WeakMap<Element, Choice>();
  /** HTML's "last auto-sizes width": what an image was last laid out at,
   *  which `auto` is while it is not laid out at all. */
  private _widths = new WeakMap<Element, SourceSize>();
  /** Whether any image was measured for an `auto` (`_widths`). */
  measured = false;
  /** Whether each image allows `auto` in its `sizes`, as it did at the end
   *  of the task of its last relevant mutation (HTML 4.8.4.3.8). A `loading`
   *  set after that is none: an image that chose while it was lazy asks for
   *  what it chose as it turns eager. */
  private _allows = new WeakMap<Element, boolean>();
  /** The environment of the last round (`choose`), which the candidates
   *  picked after layout are picked in. */
  private _env: SourceEnv | null = null;
  private _srcsets = new Map<string, Candidate[]>();
  private _sizes = new Map<string, SizeEntry[]>();
  private _media = new Map<string, MediaCondition[]>();
  /** Whether some choice read the viewport's height: a `media` on it, an
   *  orientation or an aspect ratio, or a `vh` in `sizes`. */
  readsHeight = false;

  constructor(
    store: SourceStore,
    /** The environment there is before the first round, which a style read
     *  as the page is parsed is worked out in (`dimensionSource`). */
    private readonly _envNow: () => SourceEnv | null = () => null,
  ) {
    this._store = store;
  }

  /**
   * Choose each element's source in `env`, and ask for each one chosen —
   * but an image whose `sizes` waits on its layout, whose candidate
   * `chooseLaidOut` picks, and which shows what it showed until then. What
   * changed: which of them show another source, and which are sized by
   * another element now.
   */
  choose(
    elements: readonly Element[],
    env: SourceEnv,
    /** Whether they are in no document, where an `auto` has no width to
     *  wait for (HTML's "last auto-sizes width", which leaving one clears):
     *  the size its `sizes` goes on to, or `100vw`. */
    apart = false,
  ): SourceChanges {
    this._env = env;
    const key = envKey(env);
    const changes: SourceChanges = { shown: [], restyle: [] };
    for (const el of elements) {
      const kept = this._choices.get(el);
      if (kept && kept.env !== key) this._allows.delete(el);
      this.settle(el);
      const signature = this._signatureOf(el);
      if (kept && kept.signature === signature && kept.env === key) {
        // one that waited and is lazy no more asks for what it chose
        if (kept.chosen && this._store.waits(el, kept.chosen.url)) {
          this._store.request(kept.chosen.url, el);
        }
        continue;
      }
      const before = this.shown(el);
      const { source, set, sizes } = this._select(el, env);
      const choice: Choice = {
        signature,
        env: key,
        source,
        set,
        sizes,
        auto: this._allowsAuto(el) && sizes.some((s) => s.length === 'auto'),
        width: undefined,
        ratio: null,
        chosen: kept?.chosen ?? null,
        previous: kept?.previous ?? null,
      };
      this._choices.set(el, choice);
      if (!choice.auto || apart) this._pick(el, choice, null, env);
      if (dimensionsOf(el, source) !== dimensionsOf(el, kept?.source ?? null)) {
        changes.restyle.push(el);
      }
      const after = this.shown(el);
      if (before?.url !== after?.url || before?.density !== after?.density) {
        changes.shown.push(el);
      }
    }
    return changes;
  }

  /**
   * Pick the candidate of each image whose `sizes` is `auto`, for the width
   * it was laid out at — `widthOf`, its content box's, in CSS pixels, its
   * height with it where its `object-fit` covers or contains, or
   * null where it is not laid out, which is the width it last had or none
   * — and ask for it. Picked again only where that width moved. Whether
   * what any of them draws changed: an image that has arrived, or its
   * density.
   */
  chooseLaidOut(
    elements: readonly Element[],
    widthOf: (el: Element) => SourceSize | null,
  ): boolean {
    const env = this._env;
    if (!env) return false;
    let changed = false;
    for (const el of elements) {
      const choice = this._choices.get(el);
      if (!choice?.auto) continue;
      let width = widthOf(el);
      if (width === null) width = this._widths.get(el) ?? null;
      else {
        this._widths.set(el, width);
        this.measured = true;
      }
      if (
        choice.width !== undefined &&
        sameSize(choice.width, width) &&
        // a box of both axes reads the dimension attributes' ratio as well
        (typeof width !== 'object' ||
          width === null ||
          choice.ratio === attributeRatio(dimensionsOf(el, choice.source)))
      ) {
        continue;
      }
      const before = this._drawn(el);
      this._pick(el, choice, width, env);
      const after = this._drawn(el);
      if (before?.url !== after?.url || before?.density !== after?.density) {
        changed = true;
      }
    }
    return changed;
  }

  /**
   * The source an element shows: its choice, once that has arrived or
   * failed, and until then what it showed before, where that had arrived.
   * Null for an element that chose nothing: no candidate anywhere, which
   * is an `<img>` with no image at all, or one whose `sizes` waits on a
   * layout it has not had. Arrived is its pixels, not its size: a choice
   * whose header said its size is not shown over a picture that is in,
   * since it has nothing to draw yet.
   */
  shown(el: Element): ImageSource | null {
    const choice = this._choices.get(el);
    if (!choice?.chosen) return null;
    if (
      choice.previous &&
      this._onItsWay(el, choice.chosen.url) &&
      this._store.state(choice.previous.url) === 'ready'
    ) {
      return choice.previous;
    }
    return choice.chosen;
  }

  /** An image left the document, and what it was last laid out at goes
   *  with it (HTML 4.8.3, the removing steps). A move keeps it. */
  removed(el: Element): void {
    this._widths.delete(el);
  }

  /** An image had a relevant mutation: whether it allows `auto` is what it
   *  says at the end of the task (`settle`). */
  mutated(el: Element): void {
    this._allows.delete(el);
  }

  /** The end of the task that changed an image (`mutated`). */
  settle(el: Element): void {
    if (!this._allows.has(el)) this._allows.set(el, allowsAutoSizes(el));
  }

  private _allowsAuto(el: Element): boolean {
    return this._allows.get(el) ?? allowsAutoSizes(el);
  }

  /** What an `<img>`'s choice reads, as one string: a choice is made again
   *  when it changes. Whether its `sizes` may be `auto` is among it, and its
   *  `loading` is not. */
  private _signatureOf(img: Element): string {
    let out = '';
    for (const el of sourcesOf(img)) {
      if (el === img) {
        // and its dimensions, where a size of both axes reads their ratio
        if (/cover|contain/i.test(out + attr(img, 'sizes'))) {
          for (const from of sourcesOf(img)) {
            if (!isElement(from)) continue;
            out += `\u0002${attr(from, 'width')}\u0001${attr(from, 'height')}`;
          }
        }
        return `${out}\u0000${attr(img, 'srcset')}\u0001${attr(img, 'sizes')}\u0001${attr(img, 'src')}\u0001${this._allowsAuto(img)}\u0001${imageCors(img)}`;
      }
      if (!isElement(el) || tagOf(el) !== 'source') continue;
      out += `\u0000${attr(el, 'srcset')}\u0001${attr(el, 'sizes')}\u0001${attr(el, 'media')}\u0001${attr(el, 'type')}`;
    }
    return out;
  }

  /** Whether a candidate costs no download: asked for already, or in its
   *  own URL. */
  private _held(url: string): boolean {
    if (/^data:/i.test(url)) return true;
    const state = this._store.state(url);
    return state === 'ready' || state === 'pending';
  }

  /** Whether a URL chosen is still to arrive: asked for, or waiting to be
   *  near the viewport to be asked for. */
  private _onItsWay(el: Element, url: string): boolean {
    if (this._store.waits(el, url)) return true;
    const state = this._store.state(url);
    return state === 'pending' || state === null;
  }

  /**
   * The source an element chose, whether or not it shows it yet: null for
   * one that chose nothing, and undefined while that is still to say — no
   * choice made, or a `sizes` of `auto` waiting on a layout it has not had.
   */
  chosen(el: Element): ImageSource | null | undefined {
    const choice = this._choices.get(el);
    if (!choice || (choice.auto && choice.width === undefined)) {
      return undefined;
    }
    return choice.chosen;
  }

  /** Whether the size an element's box takes is still to come: the image
   *  it chose is on its way, and either it shows the one it chose before
   *  meanwhile, or it shows the one it chose and that one's header has not
   *  said its size. */
  sizePending(el: Element): boolean {
    const chosen = this._choices.get(el)?.chosen;
    if (!chosen || !this._onItsWay(el, chosen.url)) return false;
    return this.shown(el) !== chosen || !this._store.sized(chosen.url);
  }

  /**
   * The element whose `width` and `height` size an `<img>` (HTML 15.4.3):
   * the `<source>` it chose, where that has either, and the `<img>`
   * otherwise — one that chooses nothing among them too.
   */
  dimensionSource(el: Element): Element {
    const choice = this._choices.get(el);
    // one nothing has chosen for yet, whose style a page reads in the task
    // that put it in, is answered by what it would choose
    const env = choice === undefined ? (this._env ?? this._envNow()) : null;
    const source = env
      ? this._select(el, env).source
      : (choice?.source ?? null);
    return dimensionsOf(el, source);
  }

  /** What an element shows of an image that has arrived. */
  private _drawn(el: Element): ImageSource | null {
    const shown = this.shown(el);
    return shown && this._store.state(shown.url) === 'ready' ? shown : null;
  }

  /** Pick a choice's candidate, for `width` where its size is `auto`, and
   *  ask for it. */
  private _pick(
    el: Element,
    choice: Choice,
    width: SourceSize | null,
    env: SourceEnv,
  ): void {
    const before = this.shown(el);
    const ratio = attributeRatio(dimensionsOf(el, choice.source));
    const sources = normalize(
      choice.set,
      sourceSize(choice.sizes, env, choice.auto ? width : null),
      ratio,
    );
    const chosen = pick(sources, env.scale, (url) => this._held(url));
    // what is on screen stays there while its successor is asked for — at
    // the density the new choice gives its URL, where it is among the
    // candidates still, so that an image whose size follows `sizes` goes on
    // following it
    let previous: ImageSource | null = null;
    if (
      before &&
      chosen &&
      before.url !== chosen.url &&
      this._store.state(before.url) === 'ready'
    ) {
      previous = sources.find((s) => s.url === before.url) ?? before;
    }
    choice.chosen = chosen;
    choice.previous = previous;
    choice.width = width;
    choice.ratio = ratio;
    if (chosen) this._store.request(chosen.url, el);
  }

  /**
   * The candidate an `<img>` chooses in `env`, for a speculative parse to
   * ask for before the parse has made it (`speculate.ts`), the `<img>` a
   * stand-in, in a stand-in `<picture>` where it is in one: chosen as
   * `choose` chooses, with nothing kept and nothing asked for. Null where
   * it chooses nothing yet: no candidate, or a `sizes` of `auto`, which
   * waits on a layout it has not had.
   */
  speculate(img: Element, env: SourceEnv): string | null {
    const read = this.readsHeight;
    const { source, set, sizes } = this._select(img, env);
    // nothing is chosen again for a stand-in's sake
    this.readsHeight = read;
    if (this._allowsAuto(img) && sizes.some((s) => s.length === 'auto')) {
      return null;
    }
    const sources = normalize(
      set,
      sourceSize(sizes, env, null),
      attributeRatio(dimensionsOf(img, source)),
    );
    const chosen = pick(sources, env.scale, (url) => this._held(url));
    return chosen?.url ?? null;
  }

  /**
   * The image a `<link rel=preload as=image>` with an `imagesrcset` asks for
   * (HTML 4.6.7.12): its candidates, its `href` among them as `1x` where the
   * set sizes nothing by width and has no `1x` (HTML's "create a source
   * set"), measured by its `imagesizes`, and chosen as an `<img>`'s are.
   * Null where it chooses nothing, its `sizes` `auto` included, which no
   * layout of a link answers.
   */
  preloadSource(link: Element, env: SourceEnv): string | null {
    const read = this.readsHeight;
    const own = this._srcset(attr(link, 'imagesrcset') ?? '');
    const href = attr(link, 'href');
    const set =
      href && !own.some((c) => c.width !== undefined || (c.density ?? 1) === 1)
        ? [...own, { url: href }]
        : own;
    const sizes = this._sizesOf(attr(link, 'imagesizes'));
    // nothing is chosen again for a link's sake
    this.readsHeight = read;
    const chosen = pick(
      normalize(
        set,
        sourceSize(
          sizes.filter((s) => s.length !== 'auto'),
          env,
          null,
        ),
      ),
      env.scale,
    );
    return chosen?.url ?? null;
  }

  /** What an `<img>` chooses between (HTML's "update the source set"): the
   *  first `<source>` that offers a set, or its own, with the `sizes`
   *  that measures it. */
  private _select(
    img: Element,
    env: SourceEnv,
  ): { source: Element | null; set: Candidate[]; sizes: SizeEntry[] } {
    const chosen = this._choiceOf(img, env);
    // what an `<img>` asks for by CORS is kept by the mode it asks in
    const mode = imageCors(img);
    return mode
      ? {
          ...chosen,
          set: chosen.set.map((c) => ({ ...c, url: corsKeyed(c.url, mode) })),
        }
      : chosen;
  }

  private _choiceOf(
    img: Element,
    env: SourceEnv,
  ): { source: Element | null; set: Candidate[]; sizes: SizeEntry[] } {
    for (const child of sourcesOf(img)) {
      if (child === img) {
        const own = this._srcset(attr(img, 'srcset') ?? '');
        const src = attr(img, 'src');
        // `src` is a `1x` candidate where the set has none, and is no
        // candidate where the set sizes by width
        const set =
          src &&
          !own.some((c) => c.width !== undefined || (c.density ?? 1) === 1)
            ? [...own, { url: src }]
            : own;
        return { source: null, set, sizes: this._sizesOf(attr(img, 'sizes')) };
      }
      if (!isElement(child) || tagOf(child) !== 'source') continue;
      const srcset = attr(child, 'srcset');
      if (srcset === undefined) continue;
      const set = this._srcset(srcset);
      if (!set.length) continue;
      const media = attr(child, 'media');
      if (media !== undefined && !this._matches(media, env)) continue;
      const type = attr(child, 'type');
      if (type !== undefined && !env.decodes(type)) continue;
      // a source's `sizes` left out is its image's (HTML 4.8.2)
      return {
        source: child,
        set,
        sizes: this._sizesOf(attr(child, 'sizes') ?? attr(img, 'sizes')),
      };
    }
    return { source: null, set: [], sizes: [] };
  }

  private _srcset(text: string): Candidate[] {
    let set = this._srcsets.get(text);
    if (!set) {
      if (this._srcsets.size >= KEPT) this._srcsets.clear();
      this._srcsets.set(text, (set = parseSrcset(text)));
    }
    return set;
  }

  private _sizesOf(text: string | undefined): SizeEntry[] {
    if (!text) return [];
    let entries = this._sizes.get(text);
    if (!entries) {
      if (this._sizes.size >= KEPT) this._sizes.clear();
      this._sizes.set(text, (entries = parseSizes(text)));
    }
    for (const entry of entries) {
      if (/v(?:h|b|min|max)\b/i.test(entry.length + (entry.height ?? ''))) {
        this.readsHeight = true;
      }
      if (entry.media && readsHeight(entry.media)) this.readsHeight = true;
    }
    return entries;
  }

  private _matches(text: string, env: SourceEnv): boolean {
    let media = this._media.get(text);
    if (!media) {
      if (this._media.size >= KEPT) this._media.clear();
      this._media.set(text, (media = parseMediaQuery(text)));
    }
    if (readsHeight(media)) this.readsHeight = true;
    return mediaMatches(
      [media],
      env.width,
      env.scheme,
      env.height,
      env.scale,
      env.reader,
      env.scripting,
    );
  }
}

/** Whether a media query asks about the viewport's height. */
function readsHeight(media: MediaCondition[]): boolean {
  return media.some(
    (c) =>
      c.minHeight !== undefined ||
      c.maxHeight !== undefined ||
      c.minAspect !== undefined ||
      c.maxAspect !== undefined ||
      c.minDeviceHeight !== undefined ||
      c.maxDeviceHeight !== undefined ||
      c.minDeviceAspect !== undefined ||
      c.maxDeviceAspect !== undefined ||
      c.relative !== undefined,
  );
}

function envKey(env: SourceEnv): string {
  return `${env.width}|${env.height}|${env.scale}|${env.scheme}|${readerKey(env.reader)}|${env.scripting}`;
}
