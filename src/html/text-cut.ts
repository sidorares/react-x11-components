// A line of ntk's layout cut at its characters, glyphs kept whole and where
// they are: a highlight's text in a colour of its own (`paint.ts`), and the
// parts of a canvas's shaped text (`canvas-text.ts`).

import type { LineText } from './layout/boxes.js';

/** A glyph of ntk's, as much of it as `cutRun` reads. */
export interface NtkGlyph {
  ax: number;
  codePoints: readonly number[];
}

export type LaidOutRun = LineText['layout']['lines'][number]['runs'][number];

/**
 * A run of ntk's layout cut where `keyAt` changes, by the first code unit
 * of each glyph's cluster — in logical order from the run's start, or from
 * its end where the glyphs are in visual order right to left — each piece
 * the run's glyphs from one to the next, from where its first glyph is in
 * the run, with the key it is cut for. A run with no glyphs to cut is one
 * piece, of its start's key.
 */
export function cutRun<K>(
  r: LaidOutRun,
  keyAt: (at: number) => K | null,
): { run: LaidOutRun; key: K | null }[] {
  const glyphs = (r.run as { glyphs?: readonly NtkGlyph[] } | undefined)
    ?.glyphs;
  if (!glyphs) return [{ run: r, key: keyAt(r.start) }];
  const rtl = r.run!.direction === 'rtl';
  let at = rtl ? r.end : r.start;
  let last: K | null = null;
  const of = glyphs.map((g) => {
    let units = 0;
    for (const cp of g.codePoints) units += cp > 0xffff ? 2 : 1;
    if (!units) return last;
    if (rtl) at -= units;
    last = keyAt(at);
    if (!rtl) at += units;
    return last;
  });
  const out: { run: LaidOutRun; key: K | null }[] = [];
  let from = 0;
  let x = r.x;
  for (let i = 1; i <= glyphs.length; i += 1) {
    if (i < glyphs.length && of[i] === of[from]) continue;
    let width = 0;
    for (let k = from; k < i; k += 1) width += glyphs[k].ax;
    out.push({
      run: {
        ...r,
        x,
        width,
        run: { ...r.run!, glyphs: glyphs.slice(from, i) } as typeof r.run,
      },
      key: of[from],
    });
    x += width;
    from = i;
  }
  return out;
}

/** The last of some stretches of a layout's text over a code unit. */
export function lastOver<T extends { from: number; to: number }>(
  stretches: readonly T[],
  at: number,
): T | null {
  for (let i = stretches.length - 1; i >= 0; i -= 1) {
    if (stretches[i].from <= at && at < stretches[i].to) return stretches[i];
  }
  return null;
}

/** ntk's layout with only the text of some stretches of it: the glyphs
 *  where the layout has them, for a highlight's shadow to be cast from. */
export function onlyOf(
  layout: LineText['layout'],
  stretches: readonly { from: number; to: number }[],
): LineText['layout'] {
  const lines = layout.lines.map((line) => {
    const runs: LaidOutRun[] = [];
    for (const r of line.runs) {
      if (!stretches.some((p) => p.from < r.end && p.to > r.start)) continue;
      for (const { run, key } of cutRun(r, (at) => lastOver(stretches, at))) {
        if (key) runs.push(run);
      }
    }
    return { ...line, runs };
  });
  return Object.create(layout, { lines: { value: lines } });
}
