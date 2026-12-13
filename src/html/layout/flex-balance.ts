// `flex-wrap: balance` (CSS Flexbox 2, 5.2): where a flex box's lines
// break so that they are as near one length as they can be.
//
// The specification says only that much, so this is Chromium's line
// breaker (third_party/blink/renderer/core/layout/flex/flex_line_breaker.cc,
// `BalanceBreakFlexItemsIntoLines`), ported step for step: Knuth-Plass over
// the items, each line scored as the square of the room it leaves, the last
// line too, as many lines as breaking them greedily makes and no more. A
// line holds what fits on it, and one item longer than the line is a line
// that scores nothing. It works in Blink's LayoutUnits, a 64th of a pixel,
// as Chromium does, so that where two ways of breaking score alike this
// picks the one Chromium picks. And `flex-line-count` (6.1) asks for more
// lines than that: the size lines are broken at is made smaller until
// greedy breaking makes that many, and where no size makes exactly that
// many, items that end a line exactly are pushed onto the next.
//
// Pure, and asked by `layout/flex.ts` with the items' hypothetical sizes.

/** A 64th of a pixel: Blink's `LayoutUnit`, which truncates. */
function units(px: number): number {
  return Math.max(0, Math.trunc(px * 64));
}

interface Score {
  limit: number;
  best: number;
  bestBreak: number;
  start: number;
  initialStart: number;
}

interface Context {
  gap: number;
  breakSize: number;
  /** Each item's margin box and the gap after it, added up to it. */
  sums: number[];
  scores: Score[];
}

const NONE = -1;

/** The best score of lines that end after item `end`, worked out lazily
 *  and only as far as `limit` asks (Chromium's `Score`). */
function score(end: number, limit: number, ctx: Context): number {
  const data = ctx.scores[end];
  let best = Infinity;
  let bestBreak = NONE;
  let start = data.initialStart;
  if (data.limit === Infinity) {
    if (data.best !== Infinity) return data.best;
  } else if (limit <= data.limit) {
    return data.best;
  } else {
    best = data.best;
    bestBreak = data.bestBreak;
    start = data.start;
  }
  for (; start <= end; start += 1) {
    const length =
      ctx.sums[end] - (start === 0 ? 0 : ctx.sums[start - 1]) - ctx.gap;
    const room = ctx.breakSize - length;
    const line = length > ctx.breakSize ? 0 : room * room;
    // a line's score only grows as it starts later
    if (line > best) break;
    if (line > limit) {
      data.best = best;
      data.bestBreak = bestBreak;
      data.limit = limit;
      data.start = start;
      return best;
    }
    const next = best === Infinity ? Infinity : best - line;
    const total = line + (start === 0 ? 0 : score(start - 1, next, ctx));
    if (total <= best) {
      best = total;
      bestBreak = start === 0 ? NONE : start - 1;
    }
  }
  data.best = best;
  data.bestBreak = bestBreak;
  data.limit = Infinity;
  data.start = NONE;
  return best;
}

/** The first index of `sums` whose value is more than `value`. */
function upperBound(sums: readonly number[], from: number, value: number) {
  let lo = from;
  let hi = sums.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sums[mid] <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** How many lines greedy breaking at `size` makes (`GreedyLineCount`). */
function greedyLineCount(ctx: Context, size: number): number {
  const { sums } = ctx;
  let it = 0;
  let previous = 0;
  let count = 1;
  for (;;) {
    const next = upperBound(sums, it, previous + size + ctx.gap);
    if (next === sums.length) break;
    // one item longer than the line is a line of its own; else the line
    // ends before the item that went over
    const single = (count === 1 ? 1 : 0) + (next - it) <= 1;
    it = single ? next : next - 1;
    previous = sums[it];
    if (it + 1 !== sums.length) count += 1;
  }
  return count;
}

/** Breaking at a smaller size, and then pushing items that end a line
 *  exactly onto the next, until there are `min` lines
 *  (`ApplyMinLineCount`). */
function applyMinLineCount(min: number, ctx: Context): number {
  let low = 0;
  let high = Math.min(ctx.breakSize, ctx.sums[ctx.sums.length - 1] - ctx.gap);
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2);
    if (greedyLineCount(ctx, mid) > min) low = mid + 1;
    else high = mid;
  }
  ctx.breakSize = high;
  let count = greedyLineCount(ctx, ctx.breakSize);
  if (count >= min) return count;
  const exact: number[] = [];
  let previous = 0;
  let hasContent = false;
  for (let i = 0; i < ctx.sums.length; i += 1) {
    const size = ctx.sums[i] - previous - ctx.gap;
    if (size === ctx.breakSize) exact.push(i);
    if (size > ctx.breakSize) {
      previous = hasContent ? ctx.sums[i - 1] : ctx.sums[i];
      hasContent = false;
      continue;
    }
    hasContent = true;
  }
  for (let k = exact.length - 1; k >= 0; k -= 1) {
    for (let i = exact[k]; i < ctx.sums.length; i += 1) ctx.sums[i] += 1;
    count = greedyLineCount(ctx, ctx.breakSize);
    if (count >= min) break;
  }
  return count;
}

/**
 * How many items each balanced line holds, in order: `sizes` the items'
 * hypothetical main sizes with their margins, `breakSize` the size the
 * flex box breaks lines at, `gap` the gap between two items on a line, and
 * `minLines` its `flex-line-count`.
 */
export function balancedLines(
  sizes: readonly number[],
  breakSize: number,
  gap: number,
  minLines = 1,
): number[] {
  const count = sizes.length;
  if (count === 0) return [];
  const min = Math.max(1, Math.min(minLines, count));
  const g = units(gap);
  const ctx: Context = {
    gap: g,
    breakSize: Number.isFinite(breakSize) ? units(breakSize) : Infinity,
    sums: [],
    scores: [],
  };
  let sum = 0;
  for (const size of sizes) {
    // a negative margin box is none, so that the sums only grow
    sum += units(size) + g;
    ctx.sums.push(sum);
    ctx.scores.push({
      limit: Infinity,
      best: Infinity,
      bestBreak: NONE,
      start: NONE,
      initialStart: NONE,
    });
  }
  if (ctx.breakSize === Infinity && min === 1) return [count];
  let lines =
    ctx.breakSize === Infinity ? 1 : greedyLineCount(ctx, ctx.breakSize);
  if (lines < min) lines = applyMinLineCount(min, ctx);
  // each line's earliest start: as many items as fit on it
  let i = 0;
  const length = (a: number, b: number) =>
    ctx.sums[b] - (a === 0 ? 0 : ctx.sums[a - 1]) - ctx.gap;
  for (let j = 0; j < count; j += 1) {
    while (i < j && length(i, j) > ctx.breakSize) i += 1;
    ctx.scores[j].initialStart = i;
    if (i === j && length(i, j) > ctx.breakSize) i += 1;
  }
  score(count - 1, Infinity, ctx);
  const counts: number[] = [];
  let previous = count - 1;
  let at = ctx.scores[previous].bestBreak;
  while (at !== NONE) {
    counts.push(previous - at);
    previous = at;
    at = ctx.scores[at].bestBreak;
  }
  counts.push(previous + 1);
  return counts.reverse();
}
