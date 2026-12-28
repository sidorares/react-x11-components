// What the address bar offers for what is typed, and how a history entry is
// matched and ranked. No I/O and nothing drawn: the store (`history.ts`)
// hands its pages in, and the list and the history page draw what comes out.
//
// A query is words, and every word has to be found, in the title or in the
// address. Where it is found decides the rank — the start of the host beats
// the start of a word, which beats the middle of one — and among equal
// matches the page visited more, and more lately, wins (`frecency`).

/** A page someone has been to. */
export interface HistoryPage {
  url: string;
  title: string;
  visits: number;
  /** How many of those were typed into the address bar. */
  typed: number;
  /** When it was last visited, in ms since the epoch. */
  lastVisit: number;
}

/** A run of a shown string that matched: `[from, to)`. */
export type Range = [from: number, to: number];

export interface Match<T extends HistoryPage = HistoryPage> {
  page: T;
  score: number;
  /** The address as it is shown (`shownUrl`), and what of it matched. */
  url: string;
  urlRanges: Range[];
  titleRanges: Range[];
  /** Whether what was typed is the start of the shown address, which is
   *  what Enter goes to without the arrow keys. */
  prefix: boolean;
}

/** An address as a list shows it: no scheme of the web's, no `www.`, no
 *  lone slash, and its escapes read where they are text. */
export function shownUrl(url: string): string {
  const short = url
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/^([^/?#]+)\/$/, '$1');
  try {
    // controls and spaces stay written out, or a path reads as two words
    return decodeURI(short).replace(/[\u0000- ]/g, encodeURIComponent);
  } catch {
    return short;
  }
}

/** The words of what was typed, lowercased, its scheme dropped. */
export function queryWords(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?/, '')
    .split(/\s+/)
    .filter(Boolean);
}

const DAY = 24 * 60 * 60 * 1000;

/** How much a page is wanted: its visits, a typed one counted over, fading
 *  by half every month since the last. */
export function frecency(page: HistoryPage, now: number): number {
  const age = Math.max(0, now - page.lastVisit) / DAY;
  return (1 + page.visits + page.typed * 3) * 2 ** (-age / 30);
}

const WORD = /[\p{L}\p{N}]/u;

/** The best place `word` is in `text` (lowercased), and how good it is: 3
 *  at the text's start, 2 at a word's, 1 anywhere, 0 nowhere. */
function find(text: string, word: string): [rank: number, at: number] {
  let at = text.indexOf(word);
  if (at < 0) return [0, -1];
  if (at === 0) return [3, 0];
  const first = at;
  while (at >= 0) {
    if (!WORD.test(text[at - 1])) return [2, at];
    at = text.indexOf(word, at + 1);
  }
  return [1, first];
}

/** Sorted, and those that touch or cross made one. */
function merged(ranges: Range[]): Range[] {
  ranges.sort((a, b) => a[0] - b[0]);
  const out: Range[] = [];
  for (const [from, to] of ranges) {
    const last = out[out.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

/** A page's strings as they are matched, worked out once: decoding and
 *  lowercasing every address at every keystroke was most of a search. A
 *  page that changes is a new object. */
const PREPARED = new WeakMap<
  HistoryPage,
  { url: string; lowUrl: string; lowTitle: string; depth: number }
>();

function prepared(page: HistoryPage) {
  let out = PREPARED.get(page);
  if (!out) {
    const url = shownUrl(page.url);
    out = {
      url,
      lowUrl: url.toLowerCase(),
      lowTitle: page.title.toLowerCase(),
      depth: url.split(/[/?#]/).filter(Boolean).length - 1,
    };
    PREPARED.set(page, out);
  }
  return out;
}

/** `page` as a match for `words`, or null where one of them is nowhere in
 *  it. */
export function matchPage<T extends HistoryPage>(
  page: T,
  words: readonly string[],
  now: number,
): Match<T> | null {
  const { url, lowUrl, lowTitle, depth } = prepared(page);
  const urlRanges: Range[] = [];
  const titleRanges: Range[] = [];
  let quality = 0;
  for (const word of words) {
    const [inUrl, urlAt] = find(lowUrl, word);
    const [inTitle, titleAt] = find(lowTitle, word);
    if (!inUrl && !inTitle) return null;
    // the start of the address is the host's, which is what an address bar
    // is mostly asked for
    quality += Math.max(inUrl === 3 ? 6 : inUrl, inTitle === 3 ? 2 : inTitle);
    if (inUrl) urlRanges.push([urlAt, urlAt + word.length]);
    if (inTitle) titleRanges.push([titleAt, titleAt + word.length]);
  }
  const prefix = words.length === 1 && lowUrl.startsWith(words[0]);
  // and a site's front page over a page deep in it, where both match alike
  const score =
    (quality / Math.max(1, words.length)) * 10 +
    Math.log2(1 + frecency(page, now)) * 8 +
    (prefix ? 20 : 0) -
    Math.min(depth, 6);
  return {
    page,
    score,
    url,
    urlRanges: merged(urlRanges),
    titleRanges: merged(titleRanges),
    prefix,
  };
}

/** The best `limit` of `pages` for `query`; none for an empty one. */
export function searchPages<T extends HistoryPage>(
  pages: Iterable<T>,
  query: string,
  limit: number,
  now = Date.now(),
): Match<T>[] {
  const words = queryWords(query);
  if (!words.length) return [];
  const out: Match<T>[] = [];
  for (const page of pages) {
    const match = matchPage(page, words, now);
    if (match) out.push(match);
  }
  out.sort((a, b) => b.score - a.score || b.page.lastVisit - a.page.lastVisit);
  return out.slice(0, limit);
}

/** `text` cut into the parts that matched and the parts that did not. */
export function segments(
  text: string,
  ranges: readonly Range[],
): { text: string; hit: boolean }[] {
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [from, to] of ranges) {
    if (from > at) out.push({ text: text.slice(at, from), hit: false });
    out.push({ text: text.slice(from, to), hit: true });
    at = to;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out;
}
