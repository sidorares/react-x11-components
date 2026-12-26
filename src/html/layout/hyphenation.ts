// Where a word may be hyphenated, for `hyphens: auto` (CSS Text 3, 5.4):
// Liang's algorithm over TeX's patterns, which the `hyphen` package has for
// some seventy languages. It is an optional peer, nine megabytes with every
// language's table, loaded a language at a time the first time a document
// asks for one; without it no word is hyphenated but at its soft hyphens, as
// the specification allows.
//
// It is required rather than imported: the first layout of a paragraph asks,
// and a table that came a turn later would lay the page out twice.

/** The languages asked for, by the package's own names for them.
 *
 *  Each pattern file of TeX's `hyph-utf8` says its licence in its header, and
 *  the package leaves the headers out and says ISC of them all. These are
 *  under the MIT licence, the LPPL, the BSD licence or terms as free. Left
 *  out are those with nothing but a copyleft licence — Czech, Hungarian,
 *  Armenian, Indonesian, Latvian, Macedonian and `sr-cyrl` — and Romanian,
 *  which names none: an application that installs a package that says ISC
 *  has not chosen those. Thai's words are a dictionary's here
 *  (`word-break.ts`). */
const LANGUAGES: ReadonlySet<string> = new Set(
  (
    'af as be bg bn ca cop cu cy da de de-1901 de-1996 de-ch-1901 el ' +
    'el-monoton el-polyton en en-gb en-us es et eu fi fi-x-school fr fur ga ' +
    'gl grc gu hi hr hsb ia is it ka kmr kn la la-x-classic la-x-liturgic lt ' +
    'ml mn mn-cyrl mr mul-ethi nb nl nn no oc or pa pi pl pms pt rm ru sa ' +
    'sh-cyrl sh-latn sk sl sq sv ta te tk tr uk zh-latn-pinyin'
  ).split(' '),
);

/** Tags whose patterns go by another. English outside the Americas is
 *  spelled, and hyphenated, as in Britain, and TeX hyphenates Serbian by the
 *  Serbo-Croatian patterns of its script. */
const NAMED: Readonly<Record<string, string>> = {
  'en-au': 'en-gb',
  'en-ie': 'en-gb',
  'en-in': 'en-gb',
  'en-nz': 'en-gb',
  'en-za': 'en-gb',
  sr: 'sh-cyrl',
  'sr-latn': 'sh-latn',
};

/** The languages whose patterns are for three letters or more after a
 *  hyphen, as their files say; the rest are for two. */
const THREE_AFTER = /^(?:cy|en|et|ga|pt|sa|sk)(?:-|$)/;

/** What the package has for a language, as this uses it. */
interface HyphenModule {
  hyphenateSync(text: string, options?: { minWordLength?: number }): string;
}

/** Where the package comes from: a test stands in for one that is not
 *  installed. */
export const hyphenPackage = {
  load(language: string): HyphenModule | null {
    const process = (
      globalThis as {
        process?: {
          getBuiltinModule?(id: string): {
            createRequire(url: string): (id: string) => unknown;
          };
        };
      }
    ).process;
    try {
      const require = process
        ?.getBuiltinModule?.('module')
        .createRequire((import.meta as { url: string }).url);
      return (require?.(`hyphen/${language}`) as HyphenModule) ?? null;
    } catch {
      return null;
    }
  },
};

/** The most words a language's places are kept of. */
const WORDS_KEPT = 20_000;

/** A language's places to hyphenate a word, and how many letters its
 *  patterns want after one. */
export interface Hyphenator {
  places(word: string): readonly number[];
  after: number;
}

const HYPHENATORS = new Map<string, Hyphenator | null>();

/** For a test that changed what `hyphenPackage` loads. */
export function forgetHyphenators(): void {
  HYPHENATORS.clear();
}

/** The hyphenator of a language tag, or of the nearest tag it is one of:
 *  `de-DE` is German. Null for no language, which hyphenates nothing (CSS
 *  Text 3, 5.4), one with no patterns, and where the package is not there. */
export function hyphenatorFor(tag: string): Hyphenator | null {
  let known = HYPHENATORS.get(tag);
  if (known !== undefined) return known;
  known = null;
  let at = tag.trim().toLowerCase();
  while (at) {
    const language = NAMED[at] ?? at;
    if (LANGUAGES.has(language)) {
      known = hyphenatorOf(language);
      break;
    }
    at = at.slice(0, Math.max(0, at.lastIndexOf('-')));
  }
  HYPHENATORS.set(tag, known);
  return known;
}

function hyphenatorOf(language: string): Hyphenator | null {
  const loaded = hyphenPackage.load(language);
  if (typeof loaded?.hyphenateSync !== 'function') return null;
  const kept = new Map<string, readonly number[]>();
  return {
    after: THREE_AFTER.test(language) ? 3 : 2,
    places(word) {
      let places = kept.get(word);
      if (places) return places;
      places = placesIn(word, loaded.hyphenateSync(word, { minWordLength: 1 }));
      if (kept.size >= WORDS_KEPT) kept.clear();
      kept.set(word, places);
      return places;
    },
  };
}

/** Where a word's soft hyphens were put, in the word without them. Nowhere
 *  where what came back is not the word with hyphens in it. */
function placesIn(word: string, hyphenated: string): readonly number[] {
  const parts = hyphenated.split('\u00ad');
  if (parts.length === 1 || parts.join('') !== word) return NOWHERE;
  const places: number[] = [];
  let at = 0;
  for (let i = 0; i + 1 < parts.length; i += 1) {
    at += parts[i].length;
    places.push(at);
  }
  return places;
}

const NOWHERE: readonly number[] = [];

/** How long a word has to be, and how many letters it keeps before a hyphen
 *  and after one (`hyphenate-limit-chars`, CSS Text 4, 6.3). `auto` is five
 *  letters, two before and what the language's patterns are for after. */
export interface HyphenLimits {
  word: number;
  before: number;
  after: number;
}

export function hyphenLimits(value: string, after: number): HyphenLimits {
  const parts = value.split(' ');
  const count = (part: string | undefined, auto: number): number => {
    const n = Number(part);
    return part === undefined || Number.isNaN(n) ? auto : n;
  };
  // a second or a third left out is as the one before it
  const before = parts[1] ?? 'auto';
  return {
    word: count(parts[0], 5),
    before: count(before, 2),
    after: count(parts[2] ?? before, after),
  };
}

/** A word, with the soft hyphens in it: one that has any is hyphenated at
 *  those alone (CSS Text 3, 5.4). */
const WORDS = /[\p{L}\p{M}\u00ad]+(?:['\u2019][\p{L}\p{M}\u00ad]+)*/gu;

/**
 * Where a text may be hyphenated, as offsets into it, ascending: `styleAt`
 * says for the letter at an offset which language it is in and its limits,
 * or null where `hyphens` is not `auto` there. A word is hyphenated in the
 * language of its first letter, at the places whose letters on both sides
 * are `auto` text.
 */
export function hyphenPlaces(
  text: string,
  styleAt: (
    offset: number,
  ) => { language: Hyphenator; limits: HyphenLimits } | null,
): number[] {
  const out: number[] = [];
  for (const found of text.matchAll(WORDS)) {
    const [word] = found;
    if (word.length < 2 || word.includes('\u00ad')) continue;
    const start = found.index;
    const first = styleAt(start);
    if (!first) continue;
    const { language, limits } = first;
    if (word.length < limits.word) continue;
    for (const place of language.places(word)) {
      if (place < limits.before || word.length - place < limits.after) continue;
      const at = start + place;
      if (styleAt(at - 1) && styleAt(at)) out.push(at);
    }
  }
  return out;
}
