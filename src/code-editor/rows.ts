// The editor's rows when `lineWrapping` is on: where a line breaks into
// rows (`rowEnd`), and how many rows each line takes and where each line's
// first row is (`LineRows`). Pure — no layout, no node — so both are held
// to their answers with no display.
//
// **Why not `../internal/heights.ts`.** That index is keyed by a row's id,
// which `<Tree>`'s and `<Table>`'s rows have and a line of text does not:
// every line after an Enter is a line further down, and a map of heights
// by line number would be wrong from there on. And it guesses every row it
// has not seen at one height, where a line's length says how many rows it
// will wrap to within a row or so — the difference between a scroll bar
// that holds still as a long file is read and one that jumps at every
// paragraph. So this keeps a count a line, by position, spliced with the
// lines themselves, and guesses each unseen line from its length. The
// prefix sums are the same Fenwick tree `RowHeights` keeps: O(log n) to
// find where a line starts, which line a row is in, or to correct one
// line's count, and a rebuild in O(n) only when lines come or go.
import { spliceAll } from '../internal/splice.js';

/**
 * How many rows each line takes, and where each line's first row is.
 *
 * Every row of the editor is one line height tall, so a count of rows is
 * all a line needs: a line's top is `rowOf(line) * lineHeight`. A count is
 * a line's measured rows where its layout has been broken at the current
 * width, and a guess from its length where it has not (the caller's
 * business — this holds numbers).
 */
export class LineRows {
  /** The rows of each line, in order. */
  private counts: number[] = [];
  /** Fenwick tree over `counts`, 1-based. */
  private tree: Float64Array = new Float64Array(1);
  /** Largest power of two <= the line count, for `lineAt`'s descent. */
  private power = 0;

  /** Replace every count: a new text, or a new width, where every line is
   *  guessed again. Takes the array. */
  reset(counts: number[]): void {
    this.counts = counts;
    this.rebuild();
  }

  get length(): number {
    return this.counts.length;
  }

  /** The rows line `line` takes (0 past either end). */
  rowsOf(line: number): number {
    return line >= 0 && line < this.counts.length ? this.counts[line] : 0;
  }

  /** Set a line's rows; how many it gained (negative: lost). */
  set(line: number, rows: number): number {
    if (line < 0 || line >= this.counts.length) return 0;
    const n = Math.max(1, Math.floor(rows));
    const delta = n - this.counts[line];
    if (delta === 0) return 0;
    this.counts[line] = n;
    const tree = this.tree;
    for (let i = line + 1; i < tree.length; i += i & -i) tree[i] += delta;
    return delta;
  }

  /**
   * `removed` lines at `from` become lines of `inserted` rows each — the
   * edit the text just took. In place where as many lines come as go, which
   * is every keystroke that is not an Enter or a join; rebuilt otherwise,
   * which the lines' own splice already is the cost of.
   */
  splice(from: number, removed: number, inserted: readonly number[]): void {
    if (removed === inserted.length) {
      for (let i = 0; i < removed; i++) this.set(from + i, inserted[i]);
      return;
    }
    // a paste of two hundred thousand lines is as many counts: no spread
    spliceAll(
      this.counts,
      from,
      removed,
      inserted.map((n) => Math.max(1, Math.floor(n))),
    );
    this.rebuild();
  }

  /** How many rows come before line `line`: where its first row is.
   *  `rowOf(length)` is every row. */
  rowOf(line: number): number {
    let sum = 0;
    const tree = this.tree;
    for (
      let i = Math.max(0, Math.min(line, this.counts.length));
      i > 0;
      i -= i & -i
    ) {
      sum += tree[i];
    }
    return sum;
  }

  total(): number {
    return this.rowOf(this.counts.length);
  }

  /** The line row `row` is in, clamped into the text. */
  lineAt(row: number): number {
    const n = this.counts.length;
    if (n === 0) return 0;
    let index = 0;
    let remaining = row;
    const tree = this.tree;
    for (let step = this.power; step > 0; step >>= 1) {
      const next = index + step;
      if (next <= n && tree[next] <= remaining) {
        index = next;
        remaining -= tree[next];
      }
    }
    return Math.max(0, Math.min(n - 1, index));
  }

  private rebuild(): void {
    const n = this.counts.length;
    // in O(n): each count at its own slot, then each slot into its parent
    const tree = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) tree[i + 1] = this.counts[i];
    for (let i = 1; i <= n; i++) {
      const parent = i + (i & -i);
      if (parent <= n) tree[parent] += tree[i];
    }
    this.tree = tree;
    this.power = n > 0 ? 2 ** Math.floor(Math.log2(n)) : 0;
  }
}

/** A guess at how many rows `length` columns wrap to at `columns` a row,
 *  for a line nobody has laid out. */
export function guessRows(length: number, columns: number): number {
  if (!(columns > 0) || length <= columns) return 1;
  return Math.ceil(length / columns);
}

const MARK = /\p{M}/u;

/** Whether the UTF-16 unit at `i` is the second half of a surrogate pair. */
function lowSurrogateAt(text: string, i: number): boolean {
  const code = text.charCodeAt(i);
  return code >= 0xdc00 && code <= 0xdfff;
}

/** Characters a row may end after, the way a browser breaks a line that
 *  wraps: a space, and a hyphen between two word characters. */
function breaksAfter(text: string, i: number, start: number): boolean {
  const code = text.charCodeAt(i);
  if (code === 32) return true;
  if (code === 45 /* - */ && i > start) {
    return /\w/.test(text.charAt(i - 1)) && /\w/.test(text.charAt(i + 1));
  }
  return false;
}

/**
 * Where the row that starts at `start` of a line's display text ends: the
 * offset the next row starts at, or `text.length` where the rest fits.
 *
 * What fits is what the line's own layout says: `xAt(i)` is the caret's x
 * at UTF-16 offset `i` across the line laid out whole, and the row is as
 * much as stays within `width` of `xAt(start)`. Read that way, a row breaks
 * where the glyphs the editor draws really end — a wide character, a bold
 * token, a fallback face — rather than at a column count; and a line is
 * shaped once, at any width. `column` is a guess at one character's width,
 * which for a monospace face makes the first guess the answer.
 *
 * Then, as `white-space: pre-wrap` breaks: the spaces after what fits stay
 * on the row, past its edge, rather than starting the next one; a row
 * breaks after the last space or hyphen it holds; and only where it holds
 * none — a word, a URL, a line of ideographs — inside a word, never between
 * the halves of a surrogate pair or before a combining mark. A row holds
 * something besides spaces, so an indented word too long for any row is cut
 * at the width rather than leaving its indentation a row of its own. A row
 * is never empty: one character that does not fit is a row by itself.
 */
export function rowEnd(
  text: string,
  start: number,
  width: number,
  xAt: (u16: number) => number,
  column: number,
): number {
  const length = text.length;
  if (start >= length) return length;
  const x0 = xAt(start);
  const fits = (i: number): boolean => xAt(i) - x0 <= width + 0.01;
  // a boundary at or after `i`, and at or before it: never inside a pair
  const boundary = (i: number): number =>
    i < length && lowSurrogateAt(text, i) ? i + 1 : i;
  const before = (i: number): number =>
    i > start && i < length && lowSurrogateAt(text, i) ? i - 1 : i;
  // The last boundary that fits, found from the guess outward: a gallop
  // to a bracket, then halving it. The caret's x only grows along a
  // left-to-right line, which is what makes either a search.
  let guess =
    column > 0 ? start + Math.max(1, Math.floor(width / column)) : start + 1;
  guess = boundary(Math.min(length, guess));
  let lo: number;
  let hi: number;
  if (fits(guess)) {
    if (guess >= length) return length;
    lo = guess;
    let step = 1;
    hi = boundary(Math.min(length, lo + step));
    while (fits(hi)) {
      lo = hi;
      if (lo >= length) return length;
      step *= 2;
      hi = boundary(Math.min(length, lo + step));
    }
  } else {
    hi = guess;
    let step = 1;
    lo = before(Math.max(start, hi - step));
    while (lo > start && !fits(lo)) {
      hi = lo;
      step *= 2;
      lo = before(Math.max(start, hi - step));
    }
  }
  while (hi - lo > 1) {
    const mid = boundary((lo + hi) >> 1);
    if (mid >= hi) break;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  lo = before(lo);
  let end = lo;
  // the spaces after what fits hang off the row's end
  if (end > start && text.charCodeAt(end) === 32) {
    while (end < length && text.charCodeAt(end) === 32) end++;
    return end;
  }
  // after the last space or hyphen on the row, where something not a space
  // comes before it
  for (let i = end - 1; i > start; i--) {
    if (!breaksAfter(text, i, start)) continue;
    let content = false;
    for (let j = start; j < i && !content; j++) {
      content = text.charCodeAt(j) !== 32;
    }
    if (content || text.charCodeAt(i) !== 32) return i + 1;
    break;
  }
  // inside a word: at the width, but whole characters, and not before a mark
  if (end <= start) end = boundary(start + 1);
  while (end > start + 1 && end < length && MARK.test(text.charAt(end))) {
    end--;
    if (lowSurrogateAt(text, end)) end--;
  }
  return Math.max(end, boundary(start + 1));
}
