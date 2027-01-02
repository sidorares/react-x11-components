// Where a line may break in text whose `word-break` or `line-break` moves
// the places UAX #14 gives (CSS Text 3, 5.2 and 5.3): `break-all` adds one
// between any two letters, `keep-all` takes away those between two
// letters, and `line-break: anywhere` puts one between any two grapheme
// clusters. Neither engine reads either property — each breaks where UAX
// #14 says — so a paragraph with one is broken a line at a time from these
// (`layoutOwnBreaks` in inline.ts). Pure: asserted with no display.
import { LineBreaker } from 'linebreak';
import { JAPANESE, phraseStarts } from './phrases.js';

/** How a stretch of the text breaks. */
export interface BreakRule {
  /** Where it starts and ends in the joined text. */
  start: number;
  end: number;
  wordBreak: string;
  anywhere: boolean;
  /** Whether its lines wrap at all: `nowrap` and `pre` text adds none. */
  wraps: boolean;
  /** Whether it keeps its spaces where its lines wrap, `pre-wrap` and
   *  `break-spaces`: a line may then start with one. */
  keepsSpaces?: boolean;
  /** `line-break`'s strictness (CSS Text 3, 5.3). */
  lineBreak?: 'auto' | 'loose' | 'normal' | 'strict';
  /** Whether its content language is Chinese or Japanese, which `normal`
   *  and `loose` break before U+301C and U+30A0 in, and `loose` before the
   *  centred punctuation and the postfixes (`LOOSE_CJK`). */
  cjk?: boolean;
  /** Whether its content language is Chinese, whose quotation marks are
   *  brackets: a line breaks before one that opens and after one that
   *  closes, whatever is on the other side (`CHINESE_QUOTE`). */
  chinese?: boolean;
  /** Whether it keeps them as `break-spaces` does, a place to break after
   *  each (CSS Text 3, 4.1.3). */
  breakSpaces?: boolean;
  /** Whether it is set by phrases (`word-break: auto-phrase`): 'japanese'
   *  text breaks where one starts, and any other text only not at its soft
   *  hyphens, while a line holds what that makes (CSS Text 4, 6.1). */
  phrases?: 'japanese' | 'hyphens';
  /** What cuts a word of it that no line holds (`overflow-wrap`, CSS Text
   *  3, 5.5), where not all of the paragraph's are cut so. */
  cuts?: 'anywhere' | 'break-word';
  /** The boxes of `wrap-inside: avoid` it is in. */
  avoids?: ReadonlySet<object>;
  /** And what cuts between it and the text before it, where neither wraps
   *  and the box both are in does, which is what says so (5.1). */
  cutsBefore?: 'anywhere' | 'break-word';
}

/** A place a line may break: before the character at `at`. */
export interface BreakAt {
  at: number;
  /** A forced break: a line feed or a paragraph separator ends there. */
  required: boolean;
  /** One for a line that has no other: inside a phrase, or inside a word
   *  `overflow-wrap` cuts there, by which of its values. */
  within?: 'phrase' | 'anywhere' | 'break-word';
  /** How many boxes of `wrap-inside: avoid` it is inside (CSS Text 4, 6.5):
   *  a line takes the place inside the fewest that it holds. */
  avoided?: number;
}

/**
 * UAX #14 with the classes `word-break` moves (CSS Text 3, 5.2), as Blink
 * breaks it: `break-all` reads a letter or a number as an ideograph (AL, HL
 * and NU as ID), which UAX #14 then lets a line break between, and
 * `keep-all` an ideograph or a Hangul syllable as a letter, which it does
 * not. Everything else UAX #14 says stands: no break before a full stop,
 * after a prefix such as `\\`, or inside a cluster. `_nextCharClass` is the
 * one place the package reads a character, a method of the class it exports:
 * it returns the class and keeps it on the character's context, which the
 * pair rules read, so a class moved is moved in both.
 */
class RemappedBreaker extends LineBreaker {
  constructor(
    text: string,
    private remap: (cls: number, at: number) => number,
  ) {
    super(text);
  }
  _nextCharClass(): number {
    const self = this as unknown as BreakerInternals;
    const { pos, context } = self;
    const read = (LineBreaker.prototype as unknown as BreakerInternals)
      ._nextCharClass;
    const cls = read.call(this);
    const to = this.remap(cls, pos);
    // a mark keeps its base's context, and no rule moves a mark
    if (to !== cls && self.context && self.context !== context) {
      self.context.type = to;
      self.context.numeric = false;
    }
    return to;
  }
}

/** What `linebreak` declares nothing of: where it reads next, what it keeps
 *  of the last character, and the method that reads one. */
interface BreakerInternals {
  pos: number;
  context: { type: number; numeric: boolean } | null;
  _nextCharClass(): number;
}

/** The class `linebreak` gives a character, read off the breaker itself so
 *  no number of the package's is written here. */
function classOf(ch: string): number {
  let seen = -1;
  const probe = new RemappedBreaker(ch, (cls) => (seen = cls));
  probe.nextBreak();
  return seen;
}

let classes: {
  letters: Set<number>;
  ideographs: Set<number>;
  ID: number;
  OP: number;
  CL: number;
  AL: number;
} | null = null;
function classesOf() {
  return (classes ??= {
    // AL, NU, HL
    letters: new Set(['a', '1', '\u05d0'].map(classOf)),
    // ID, H2, H3, JL, JV, JT
    ideographs: new Set(
      ['\u4e2d', '\uac00', '\uac01', '\u1100', '\u1161', '\u11a8'].map(classOf),
    ),
    ID: classOf('\u4e2d'),
    OP: classOf('('),
    CL: classOf('\u3009'),
    AL: classOf('a'),
  });
}

const OPENS_QUOTE = /[\u2018\u201c]/;
const CLOSES_QUOTE = /[\u2019\u201d]/;
/** A quotation mark between an ideograph and what is none, or nothing: UAX
 *  #14 glues it to the ideograph (LB19a), and read as a bracket, as ICU reads
 *  one in Chinese, it parts from it. Between two ideographs both say so. One
 *  at a text's start is taken for such, as it may follow another text. */
export const CHINESE_QUOTE =
  /(?:^|[\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef])[\u2018\u201c](?![\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef])|(?:^|[^\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef\s])[\u2019\u201d](?=[\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff])/;

/** Whether any rule moves the places UAX #14 gives. */
export function movesBreaks(
  rules: readonly BreakRule[],
  text: string,
): boolean {
  // (`break-spaces` alone is `layoutBreakSpaces`'s)
  return rules.some(
    (r) =>
      r.cutsBefore !== undefined ||
      (r.wraps &&
        (r.anywhere ||
          r.cuts !== undefined ||
          r.avoids !== undefined ||
          r.phrases !== undefined ||
          r.wordBreak === 'break-all' ||
          r.wordBreak === 'keep-all' ||
          r.lineBreak === 'loose' ||
          r.chinese ||
          (r.lineBreak !== 'strict' &&
            SMALL_KANA.test(text.slice(r.start, r.end))) ||
          DICTIONARY_LETTERS.test(text.slice(r.start, r.end)))),
  );
}

/**
 * The letters of the scripts written without spaces between their words
 * whose words a dictionary finds (CSS Text 3, 5.1): Thai, Lao, Myanmar
 * and Khmer, which UAX #14 reads as SA, and then as letters a line breaks
 * nowhere between. A browser breaks them at the words ICU's dictionaries
 * find, and so does `breakOpportunities`, by `Intl.Segmenter`'s words,
 * which are those dictionaries'; an engine finds none, and cut a run of
 * them only where no line held it whole, a grapheme at a time. Ranges
 * rather than scripts, so that every paragraph can be asked cheaply.
 */
export const DICTIONARY_LETTERS =
  /[\u0E00-\u0EFF\u1000-\u109F\u1780-\u17FF\u19E0-\u19FF\uA9E0-\uA9FF\uAA60-\uAA7F]/;

/** A run of those letters, and the marks on them. */
const DICTIONARY_RUN =
  /[\u0E00-\u0EFF\u1000-\u109F\u1780-\u17FF\u19E0-\u19FF\uA9E0-\uA9FF\uAA60-\uAA7F\p{M}\u200C\u200D]+/gu;

let words: Intl.Segmenter | null = null;

/**
 * UAX #14's CJ: small kana and the prolonged sound marks, which `linebreak`
 * resolves as NS, the strict reading; and the CJK hyphens U+301C and U+30A0,
 * which are NS. CSS lets a line break before each in `normal` and `loose`
 * (CSS Text 3, 5.3), as every browser does by default, which is reading it
 * as an ideograph: before a hyphen only where the text is Chinese or
 * Japanese (`CJK_HYPHENS`), in `loose` as much as in `normal`.
 */
export const SMALL_KANA =
  /[\u301C\u30A0\u3041\u3043\u3045\u3047\u3049\u3063\u3083\u3085\u3087\u308E\u3095\u3096\u30A1\u30A3\u30A5\u30A7\u30A9\u30C3\u30E3\u30E5\u30E7\u30EE\u30F5\u30F6\u30FC\u31F0-\u31FF\uFF67-\uFF70]/;

/** The two of `SMALL_KANA` that break before only in Chinese or Japanese. */
export const CJK_HYPHENS = /[\u301C\u30A0]/;

/**
 * What `line-break: loose` breaks before besides (CSS Text 3, 5.3): the
 * iteration marks, the inseparable leaders and the prefixes of East Asian
 * width wherever they are, read as ideographs (WPT's
 * css-text-line-break-de-pr-loose).
 */
const LOOSE =
  /[\u3005\u303B\u309D\u309E\u30FD\u30FE\u2024-\u2026\u22EF\uFE19\u00A5\u20AC\u2116\uFF04\uFFE1\uFFE5]/;

/**
 * …and what it breaks before only where the text is Chinese or Japanese
 * (`BreakRule.cjk`): the centred punctuation, and the postfixes those
 * languages set apart. Broken before in German text too, as it was,
 * where every browser keeps them with what is before (WPT's
 * css-text-line-break-de-{cpm,po,hyphens}-loose, and the unknown-lang ones).
 */
export const LOOSE_CJK =
  /[\u30FB\uFF1A\uFF1B\uFF65\u203C\u2047-\u2049\uFF01\uFF1F\u00B0\u2030\u2032\u2033\u2035\u2103\u2109\uFE6A\uFF05\uFFE0]/;

/** A letter, a number or a mark: what `keep-all` keeps together. */
const WORD_LETTER = /[\p{L}\p{N}\p{M}]/u;
/** A closing bracket or quote, which `keep-all` keeps with the letter
 *  after it. */
const CLOSES_WORD = /[\p{Pe}\p{Pf}"']/u;
/** An opening bracket or quote, which it keeps with the letter before it. */
const OPENS_WORD = /[\p{Ps}\p{Pi}]/u;

let graphemes: Intl.Segmenter | null = null;

/** The code point that ends before `at`, and the one that starts there. */
function before(text: string, at: number): string {
  const low = text.charCodeAt(at - 1);
  return low >= 0xdc00 && low < 0xe000 && at >= 2
    ? text.slice(at - 2, at)
    : text.charAt(at - 1);
}
function after(text: string, at: number): string {
  return String.fromCodePoint(text.codePointAt(at) ?? 0);
}

/** A forced break, which stays on the line it ends. */
const FORCED = /[\n\v\f\r\u0085\u2028\u2029]/;

/** A control that opens an embedding or an isolate, and one that closes it
 *  or marks a direction: the first goes with what is after it and the other
 *  with what is before. */
const OPENS_BIDI = /[\u202a\u202b\u202d\u202e\u2066-\u2068]/;
const CLOSES_BIDI = /[\u200e\u200f\u202c\u2069]/;

/** Whether a place is between such a control and the text it goes with. */
const besideControl = (text: string, at: number): boolean =>
  CLOSES_BIDI.test(text[at]) || OPENS_BIDI.test(text[at - 1]);

const isSpace = (code: number): boolean => code === 0x20 || code === 0x09;

/**
 * The places a line of `text` may break, in order, as the text engines have
 * them: UAX #14's, and after any space or tab, whatever comes next, as in
 * Chrome and Safari. UAX #14 keeps a `!`, a `/` or a closing bracket with the
 * space before it (LB13 to LB17). A run of spaces and tabs is one: it hangs
 * whole at a line's end. `breaker` reads the text, where its classes are not
 * its own.
 */
export function engineBreaks(
  text: string,
  breaker: {
    nextBreak(): { position: number; required: boolean } | null;
  } = new LineBreaker(text),
): BreakAt[] {
  const out: BreakAt[] = [];
  let next = 1;
  for (let bk = breaker.nextBreak(); bk; bk = breaker.nextBreak()) {
    const { position, required } = bk;
    for (; next < position; next += 1) {
      if (
        isSpace(text.charCodeAt(next - 1)) &&
        !isSpace(text.charCodeAt(next)) &&
        !FORCED.test(text[next])
      ) {
        out.push({ at: next, required: false });
      }
    }
    next = position + 1;
    if (
      !required &&
      isSpace(text.charCodeAt(position)) &&
      isSpace(text.charCodeAt(position - 1))
    ) {
      continue;
    }
    out.push({ at: position, required });
  }
  return out;
}

/**
 * The places a line may break in `text`, in order. A break between two
 * characters is the call of what holds both (CSS Text 3, 5.1), which for
 * two stretches of other rules is taken as the stricter: a break `break-all`
 * adds stands only where both sides break so.
 */
export function breakOpportunities(
  text: string,
  rules: readonly BreakRule[],
): BreakAt[] {
  const ruleAt = (at: number): BreakRule | null => {
    for (const r of rules) if (at >= r.start && at < r.end) return r;
    return null;
  };
  const out = new Map<number, boolean>();
  const moved = rules.some(
    (r) =>
      r.wordBreak === 'break-all' ||
      r.wordBreak === 'keep-all' ||
      r.chinese ||
      r.lineBreak !== 'strict',
  );
  const c = moved ? classesOf() : null;
  let k = 0;
  // the class the character before was read as
  let last = -1;
  const breaker = c
    ? new RemappedBreaker(text, (cls, at) => (last = remap(cls, at)))
    : new LineBreaker(text);
  function remap(cls: number, at: number): number {
    const c = classesOf();
    while (k < rules.length - 1 && rules[k].end <= at) k += 1;
    const r = rules[k];
    if (!r || !r.wraps || at < r.start) return cls;
    if (r.chinese) {
      if (OPENS_QUOTE.test(text[at])) return c.OP;
      if (CLOSES_QUOTE.test(text[at])) return c.CL;
    }
    if (r.lineBreak !== 'strict') {
      const ch = text[at];
      if (CJK_HYPHENS.test(ch) && !r.cjk) return cls;
      if (SMALL_KANA.test(ch)) {
        return r.wordBreak === 'keep-all' ? c.AL : c.ID;
      }
      if (r.lineBreak === 'loose' && LOOSE.test(ch)) return c.ID;
      if (r.lineBreak === 'loose' && r.cjk && LOOSE_CJK.test(ch)) return c.ID;
      // and a hyphen after an ideograph, `break-all`'s letters among
      // them (WPT's line-break-loose-hyphens-*)
      if (
        r.lineBreak === 'loose' &&
        (ch === '\u2010' || ch === '\u2013') &&
        last === c.ID
      ) {
        return c.ID;
      }
    }
    if (r.wordBreak === 'break-all' && c.letters.has(cls)) return c.ID;
    if (r.wordBreak === 'keep-all' && c.ideographs.has(cls)) return c.AL;
    return cls;
  }
  for (const { at: found, required } of engineBreaks(text, breaker)) {
    // one that opens goes with what is after it, and a line of it alone is
    // no line: the place is before it, or none at the start
    let at = found;
    while (!required && at > 0 && OPENS_BIDI.test(text[at - 1])) at -= 1;
    if (at === 0) continue;
    // none between two characters of text that does not wrap
    if (
      !required &&
      at < text.length &&
      ruleAt(at - 1)?.wraps === false &&
      ruleAt(at)?.wraps === false
    ) {
      continue;
    }
    out.set(at, required);
  }
  // `break-all` breaks between typographic letter units, which are
  // grapheme clusters (CSS Text 3, 5.2): read as ideographs, a consonant,
  // its virama and the consonant after them, or a Hangul syllable's jamo,
  // took a break inside the cluster they make (WPT's
  // word-break-break-all-008 and -032)
  if (rules.some((r) => r.wordBreak === 'break-all')) {
    graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    const starts = new Set<number>();
    for (const { index } of graphemes.segment(text)) starts.add(index);
    for (const [at, required] of out) {
      if (required || at >= text.length) continue;
      // nor after a prefix before another, a `\\` or a `$`, as no browser
      // does in ASCII (WPT's word-break-break-all-023)
      if (starts.has(at) && !/[\\$+]{2}/.test(text.slice(at - 1, at + 1))) {
        continue;
      }
      const a = ruleAt(at - 1);
      const b = ruleAt(at);
      if (a?.wordBreak === 'break-all' || b?.wordBreak === 'break-all') {
        out.delete(at);
      }
    }
  }
  // keep-all keeps a word whole where a bracket or quote is inside it,
  // which UAX #14 breaks after a closing one and before an East Asian
  // opening one: Chromium, Firefox and WebKit set `（普通席）は` and `"라고`
  // on one line, and still break after `、` (WPT's word-break-keep-all-001
  // and -002)
  if (rules.some((r) => r.wordBreak === 'keep-all')) {
    for (const [at, required] of out) {
      if (required || at <= 0 || at >= text.length) continue;
      const a = ruleAt(at - 1);
      const b = ruleAt(at);
      if (a?.wordBreak !== 'keep-all' || b?.wordBreak !== 'keep-all') continue;
      const prev = before(text, at);
      const next = after(text, at);
      if (
        (WORD_LETTER.test(next) &&
          (WORD_LETTER.test(prev) || CLOSES_WORD.test(prev))) ||
        (WORD_LETTER.test(prev) && OPENS_WORD.test(next))
      ) {
        out.delete(at);
      }
    }
  }
  // break-spaces: after each space it keeps, a run of them included
  for (const r of rules) {
    if (!r.breakSpaces || !r.wraps) continue;
    for (let at = r.start; at < r.end; at += 1) {
      if (text.charCodeAt(at) === 0x20 && !out.has(at + 1)) {
        out.set(at + 1, false);
      }
    }
  }
  // a dictionary's words, where a line may break between two letters of
  // a script written without spaces: not under `keep-all`, which keeps
  // two letters together, and `break-all` breaks between any two already
  if (DICTIONARY_LETTERS.test(text)) {
    words ??= new Intl.Segmenter(undefined, { granularity: 'word' });
    for (const run of text.matchAll(DICTIONARY_RUN)) {
      for (const { index } of words.segment(run[0])) {
        const at = run.index + index;
        if (index <= 0 || out.has(at)) continue;
        const a = ruleAt(at - 1);
        const b = ruleAt(at);
        if (!a?.wraps || !b?.wraps || a.anywhere || b.anywhere) continue;
        if (a.wordBreak === 'keep-all' || b.wordBreak === 'keep-all') continue;
        out.set(at, false);
      }
    }
  }
  // anywhere: between grapheme clusters
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const anywhere = rules.some((r) => r.anywhere);
  for (const { index } of anywhere ? graphemes.segment(text) : []) {
    if (index <= 0 || out.has(index)) continue;
    const a = ruleAt(index - 1);
    const b = ruleAt(index);
    if (!a || !b || !a.wraps || !b.wraps) continue;
    const prev = before(text, index);
    const next = after(text, index);
    if (a.anywhere && b.anywhere) {
      // a collapsible space a line ends on hangs, so a break before one is
      // the break after it; a line never starts with a line feed
      if (next === '\n' || prev === '\n') continue;
      if (next === ' ' && !b.keepsSpaces) continue;
      if (besideControl(text, index)) continue;
      out.set(index, false);
    }
  }
  const places: BreakAt[] = [...out]
    .map(([at, required]) => ({ at, required }))
    .sort((x, y) => x.at - y.at);
  if (rules.some((r) => r.phrases)) {
    const japanese = rules.some((r) => r.phrases === 'japanese');
    const starts = japanese ? phraseStarts(text) : null;
    for (const place of places) {
      const { at } = place;
      if (place.required || at <= 0 || at >= text.length) continue;
      const a = ruleAt(at - 1);
      const b = ruleAt(at);
      if (!a?.phrases || !b?.phrases) continue;
      const prev = text[at - 1];
      if (
        prev === '\u00ad' ||
        // a `<wbr>` and a space are places whatever phrase they are in
        (a.phrases === 'japanese' &&
          b.phrases === 'japanese' &&
          !/[\s\u200b]/.test(prev) &&
          JAPANESE.test(before(text, at) + after(text, at)) &&
          !starts!.has(at))
      ) {
        place.within = 'phrase';
      }
    }
  }
  if (!rules.some((r) => r.cuts || r.cutsBefore)) return avoided(places);
  const cut = new Map<number, BreakAt['within']>();
  for (const { index } of graphemes.segment(text)) {
    if (index <= 0 || out.has(index)) continue;
    const a = ruleAt(index - 1);
    const b = ruleAt(index);
    if (!a || !b) continue;
    // either side of a word it cuts as much as inside it, but after a space
    // of text that does not wrap
    const how =
      b.start === index && b.cutsBefore && !isSpace(text.charCodeAt(index - 1))
        ? b.cutsBefore
        : (a.wraps && a.cuts) || (b.wraps && b.cuts);
    if (how && !/\s/.test(text[index]) && !besideControl(text, index)) {
      cut.set(index, how);
    }
  }
  for (const [at, within] of cut) places.push({ at, required: false, within });
  return avoided(places.sort((x, y) => x.at - y.at));

  function avoided(places: BreakAt[]): BreakAt[] {
    if (!rules.some((r) => r.avoids)) return places;
    for (const place of places) {
      if (place.required || place.at <= 0 || place.at >= text.length) continue;
      const a = ruleAt(place.at - 1)?.avoids;
      const b = ruleAt(place.at)?.avoids;
      if (!a || !b) continue;
      let both = 0;
      for (const box of a) if (b.has(box)) both += 1;
      if (both) place.avoided = both;
    }
    return places;
  }
}
