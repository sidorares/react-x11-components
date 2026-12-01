/**
 * `text-spacing-trim` (CSS Text 4, 9.3): the fullwidth punctuation two of
 * which stand side by side, one of them set half its width — with the
 * face's own alternate, `halt` across a line and `vhal` down one, as
 * Chromium sets it (`HanKerning`), so a face with no alternate trims
 * nothing.
 *
 * What a character is to the rule is its class (9.3.1, "text spacing
 * classes"), and a dot, a colon, a semicolon and a quote are of the class
 * their glyph's place in the em says, which Chromium reads off the face's
 * bounds. Those places follow the conventions of a language's fonts —
 * Adobe's, which Noto CJK keeps: a full stop and a comma centred only in
 * Traditional Chinese, a colon and a semicolon at the left only in
 * Simplified Chinese, quotes proportional in Japanese — so they are read
 * off the language here, and a face that breaks its language's convention
 * is trimmed as though it kept it.
 */

/** No class, an opening, a closing and a middle punctuation, and narrow
 *  (proportional) opening and closing punctuation, which only make their
 *  neighbours trim. An ideographic space is a middle punctuation to the
 *  rule. */
export const TrimClass = {
  Other: 0,
  Open: 1,
  Close: 2,
  Middle: 3,
  OpenNarrow: 4,
  CloseNarrow: 5,
} as const;
export type TrimClass = (typeof TrimClass)[keyof typeof TrimClass];

/** The writing system a text's punctuation follows the conventions of. */
export type TrimLanguage = 'ja' | 'zh-hans' | 'zh-hant';

/** Which convention a content language's fonts keep: Japanese where it is
 *  neither Chinese script, as Chromium's default locale for Han is. */
export function trimLanguage(lang: string): TrimLanguage {
  if (!/^zh(?:-|$)/i.test(lang)) return 'ja';
  return /^zh-(?:hant|tw|hk|mo)(?:-|$)/i.test(lang) ? 'zh-hant' : 'zh-hans';
}

const OPEN = new Set([
  0x3008, 0x300a, 0x300c, 0x300e, 0x3010, 0x3014, 0x3016, 0x3018, 0x301a,
  0x301d, 0xff08, 0xff3b, 0xff5b, 0xff5f,
]);
const CLOSE = new Set([
  0x3009, 0x300b, 0x300d, 0x300f, 0x3011, 0x3015, 0x3017, 0x3019, 0x301b,
  0x301e, 0x301f, 0xff09, 0xff3d, 0xff5d, 0xff60,
]);
const DOT = new Set([0x3001, 0x3002, 0xff0c, 0xff0e]);

/** A character's class to the rule, where its text runs `vertical`ly
 *  upright or across. */
export function trimClass(
  cp: number,
  lang: TrimLanguage,
  vertical: boolean,
): TrimClass {
  if (OPEN.has(cp)) return TrimClass.Open;
  if (CLOSE.has(cp)) return TrimClass.Close;
  if (DOT.has(cp)) {
    return lang === 'zh-hant' ? TrimClass.Middle : TrimClass.Close;
  }
  switch (cp) {
    case 0x3000:
    case 0x30fb:
      return TrimClass.Middle;
    case 0xff1a: // a colon turns down a line in Japanese, and stands upright in Chinese
      if (vertical) return lang === 'ja' ? TrimClass.Middle : TrimClass.Other;
      return lang === 'zh-hans' ? TrimClass.Close : TrimClass.Middle;
    case 0xff1b: // a semicolon stands upright down a line in all three
      if (vertical) return TrimClass.Other;
      return lang === 'zh-hans' ? TrimClass.Close : TrimClass.Middle;
    case 0x2018:
    case 0x201c:
      return lang === 'ja' ? TrimClass.OpenNarrow : TrimClass.Open;
    case 0x2019:
    case 0x201d:
      return lang === 'ja' ? TrimClass.CloseNarrow : TrimClass.Close;
    case 0x28:
    case 0x5b:
    case 0x7b:
      return TrimClass.OpenNarrow;
    case 0x29:
    case 0x5d:
    case 0x7d:
      return TrimClass.CloseNarrow;
  }
  return TrimClass.Other;
}

/** Whether a closing punctuation before `next` is trimmed: before another
 *  closing punctuation, narrow or not, or a middle one. */
export function trimsBefore(prev: TrimClass, next: TrimClass): boolean {
  return (
    prev === TrimClass.Close &&
    (next === TrimClass.Close ||
      next === TrimClass.CloseNarrow ||
      next === TrimClass.Middle)
  );
}

/** Whether an opening punctuation after `prev` is trimmed: after another
 *  opening punctuation, narrow or not, a closing one or a middle one. */
export function trimsAfter(prev: TrimClass, next: TrimClass): boolean {
  return (
    next === TrimClass.Open &&
    (prev === TrimClass.Open ||
      prev === TrimClass.OpenNarrow ||
      prev === TrimClass.Close ||
      prev === TrimClass.Middle)
  );
}

/** Whether a `text-spacing-trim` value trims adjacent pairs: every value
 *  but `space-all` (whose trim of the start and the end of a line is laid
 *  out elsewhere). */
export function trimsAdjacent(value: string): boolean {
  return value !== 'space-all';
}

/** The features a face is asked for that set a punctuation's spacing
 *  themselves, under which no trim is made (Chromium's exclusive list). */
const EXCLUSIVE = [
  'halt',
  'hwid',
  'palt',
  'pwid',
  'qwid',
  'twid',
  'valt',
  'vhal',
  'vpal',
];

/** Whether a run's features already set its punctuation's spacing. */
export function spacesItself(
  features: Readonly<Record<string, number>> | null | undefined,
): boolean {
  if (!features) return false;
  for (const tag of EXCLUSIVE) if (features[tag]) return true;
  return false;
}

type Features = Readonly<Record<string, number>>;
const NONE: Features = Object.freeze({});
const WITH = new Map<string, WeakMap<Features, Features>>();

/** A run's features with one more turned on: one object for the pair, as
 *  the engine tells runs apart by their features' objects. */
export function withFeature(
  features: Features | null | undefined,
  tag: string,
): Features {
  const base = features ?? NONE;
  let byBase = WITH.get(tag);
  if (!byBase) WITH.set(tag, (byBase = new WeakMap()));
  let out = byBase.get(base);
  if (!out) byBase.set(base, (out = Object.freeze({ ...base, [tag]: 1 })));
  return out;
}
