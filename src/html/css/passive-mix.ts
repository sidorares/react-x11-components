// The offset properties a passive record keeps (`passive-properties.ts`)
// that an animation or a transition runs (CSS Motion Path 1, 3),
// `baseline-shift`, a length-percentage as `offset-distance` is, and the
// counts of `hyphenate-limit-chars` in the record that inherits: each entry
// of the record mixed and added by its own type, in the computed form the
// record keeps it in, which is what a page reads back. The record is one
// field of a style (`passive`), so what mixes is the record, an entry at a
// time, and it runs as a whole only where every entry that differs does.

import { blend } from './color.js';
import { mixFontPalettes } from './palette-mix.js';
import { absoluteSegments, pathSegments, pathText } from './shape-outside.js';

/** The passive properties whose entries run here. */
export const MIXED_PASSIVE: ReadonlySet<string> = new Set([
  'offset-distance',
  'offset-rotate',
  'offset-anchor',
  'offset-position',
  'offset-path',
  // a time, `normal` going over whole (HTML's interest invokers)
  'interest-delay-start',
  'interest-delay-end',
]);

/** The inherited passive properties whose entries run here, in the record
 *  that inherits (`passiveInherited`). */
export const MIXED_PASSIVE_INHERITED: ReadonlySet<string> = new Set([
  'hyphenate-limit-chars',
  'hyphenate-limit-lines',
  // a colour, `auto` and the element's own going over whole
  'accent-color',
  'text-emphasis-color',
  // each keyword's share, run as a sum of the two ends' shares (CSS Color
  // HDR 1, 5.1)
  'dynamic-range-limit',
  // a mix of the two palettes (CSS Fonts 4, 9.1)
  'font-palette',
  // a percentage, a keyword going over whole (CSS Mobile Text Size
  // Adjustment 1)
  'text-size-adjust',
]);

/** `dynamic-range-limit`'s keywords, in the order its computed mix names
 *  them. */
const RANGE_LIMITS = ['standard', 'constrained', 'no-limit'];

/** A computed `dynamic-range-limit`'s shares of its keywords, or null where
 *  it is none: a keyword alone, or a mix of keywords at percentages. */
function rangeShares(text: string): number[] | null {
  const t = text.trim().toLowerCase();
  const word = RANGE_LIMITS.indexOf(t);
  if (word >= 0) return RANGE_LIMITS.map((_, i) => (i === word ? 1 : 0));
  const m = /^dynamic-range-limit-mix\(([^()]*)\)$/.exec(t);
  if (!m) return null;
  const shares = [0, 0, 0];
  let total = 0;
  for (const part of m[1].split(',')) {
    const [name, pct] = part.trim().split(/\s+/);
    const i = RANGE_LIMITS.indexOf(name);
    const p = pct?.endsWith('%') ? Number(pct.slice(0, -1)) : NaN;
    if (i < 0 || !Number.isFinite(p)) return null;
    shares[i] += p;
    total += p;
  }
  return total > 0 ? shares.map((x) => x / total) : null;
}

/** Shares as a computed `dynamic-range-limit` writes them: a keyword that
 *  has all of it, else a mix of those with any. */
function rangeSharesText(shares: number[]): string {
  const kept = RANGE_LIMITS.map((name, i) => ({
    name,
    share: Math.round(shares[i] * 1e6) / 1e4,
  })).filter((k) => k.share > 0);
  if (kept.length === 1) return kept[0].name;
  return `dynamic-range-limit-mix(${kept
    .map((k) => `${k.name} ${num(k.share)}%`)
    .join(', ')})`;
}

/** `hyphenate-limit-chars` as its three counts, `auto` or a whole number:
 *  a second left out is `auto`, and a third the second (CSS Text 4, 6.3). */
function limitCounts(text: string): (number | 'auto')[] | null {
  const words = text.trim().split(/\s+/);
  if (!words.length || words.length > 3) return null;
  const counts = words.map((w) =>
    w === 'auto' ? ('auto' as const) : /^-?\d+$/.test(w) ? Number(w) : null,
  );
  if (counts.includes(null)) return null;
  const out = counts as (number | 'auto')[];
  if (out.length === 1) out.push('auto');
  if (out.length === 2) out.push(out[1]);
  return out;
}

/** Two counts of `hyphenate-limit-lines` combined; undefined where either
 *  is `no-limit`. */
function linesWith(
  a: string,
  b: string,
  f: (x: number, y: number) => number,
): string | undefined {
  if (!/^\d+$/.test(a) || !/^\d+$/.test(b)) return undefined;
  return String(Math.max(0, f(Number(a), Number(b))));
}

/** Three counts as an interpolated `hyphenate-limit-chars` is written, as
 *  Chrome writes it: a third the same as the second left out, and the
 *  second kept. */
function limitCountsText(counts: (number | 'auto')[]): string {
  const out = counts.map(String);
  if (out[2] === out[1]) out.pop();
  return out.join(' ');
}

/** Each count of two `hyphenate-limit-chars` combined, an integer run as
 *  integers do and `auto` kept where both are; undefined where one is a
 *  number and the other `auto`, and the value goes over whole. */
function limitCountsWith(
  a: string,
  b: string,
  f: (x: number, y: number) => number,
): string | undefined {
  const x = limitCounts(a);
  const y = limitCounts(b);
  if (!x || !y) return undefined;
  const out: (number | 'auto')[] = [];
  for (let i = 0; i < 3; i += 1) {
    const u = x[i];
    const v = y[i];
    if (u === 'auto' || v === 'auto') {
      if (u !== v) return undefined;
      out.push('auto');
    } else out.push(f(u, v));
  }
  // a count is one or more, and three of which one is less say nothing
  if (out.some((count) => count !== 'auto' && count < 1)) return 'auto';
  return limitCountsText(out);
}

/**
 * Two basic shapes of `offset-path` `q` of the way between, each as its
 * computed value writes it and without its `<coord-box>`, or undefined
 * where they do not run: `clip-path`'s interpolation, which `interpolate.ts`
 * hands in, since reading a shape takes the cascade's parser.
 */
export type ShapeMix = (a: string, b: string, q: number) => string | undefined;

/** A length-percentage, computed: CSS pixels and a percentage. */
interface LengthPct {
  px: number;
  pct: number;
  /** Whether a percentage was written, which keeps one in what it reads. */
  hasPct: boolean;
}

const NUMBER = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:e[+-]?\\d+)?';
const PX = new RegExp(`^(${NUMBER})px$`, 'i');
const PCT = new RegExp(`^(${NUMBER})%$`);
const CALC = new RegExp(`^calc\\((${NUMBER})% ([+-]) (${NUMBER})px\\)$`, 'i');

function lengthPct(text: string): LengthPct | null {
  const t = text.trim();
  if (t === '0') return { px: 0, pct: 0, hasPct: false };
  let m = PX.exec(t);
  if (m) return { px: Number(m[1]), pct: 0, hasPct: false };
  m = PCT.exec(t);
  if (m) return { px: 0, pct: Number(m[1]), hasPct: true };
  m = CALC.exec(t);
  if (m) {
    const px = Number(m[3]);
    return { px: m[2] === '-' ? -px : px, pct: Number(m[1]), hasPct: true };
  }
  return null;
}

/** A number as a computed value says it: three places at most. */
function num(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
}

function lengthPctText(v: LengthPct): string {
  if (!v.hasPct) return `${num(v.px)}px`;
  if (!v.px) return `${num(v.pct)}%`;
  const sign = v.px < 0 ? '-' : '+';
  return `calc(${num(v.pct)}% ${sign} ${num(Math.abs(v.px))}px)`;
}

function mixLength(a: LengthPct, b: LengthPct, q: number): LengthPct {
  return {
    px: a.px + (b.px - a.px) * q,
    pct: a.pct + (b.pct - a.pct) * q,
    hasPct: a.hasPct || b.hasPct,
  };
}

function addLength(a: LengthPct, b: LengthPct): LengthPct {
  return { px: a.px + b.px, pct: a.pct + b.pct, hasPct: a.hasPct || b.hasPct };
}

/** A `<position>`, computed: two length-percentages. */
function position(text: string): [LengthPct, LengthPct] | null {
  const parts = topLevelWords(text);
  if (parts.length !== 2) return null;
  const x = lengthPct(parts[0]);
  const y = lengthPct(parts[1]);
  return x && y ? [x, y] : null;
}

function topLevelWords(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let word = '';
  for (const ch of text.trim()) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    if (/\s/.test(ch) && depth === 0) {
      if (word) out.push(word);
      word = '';
    } else word += ch;
  }
  if (word) out.push(word);
  return out;
}

/** `offset-rotate`, computed: `auto` or not, and an angle in degrees. */
function rotation(text: string): { auto: boolean; deg: number } | null {
  let auto = false;
  let deg = 0;
  for (const w of topLevelWords(text)) {
    if (w === 'auto') auto = true;
    else {
      const m = new RegExp(`^(${NUMBER})deg$`, 'i').exec(w);
      if (!m) return null;
      deg = Number(m[1]);
    }
  }
  return { auto, deg };
}

function rotationText(r: { auto: boolean; deg: number }): string {
  if (!r.auto) return `${num(r.deg)}deg`;
  return r.deg ? `auto ${num(r.deg)}deg` : 'auto';
}

/** A computed time in seconds, or null for `normal`. */
function seconds(text: string): number | null {
  return text.endsWith('s') ? Number(text.slice(0, -1)) : null;
}

/** One entry `q` of the way from `a` to `b`, or undefined where the two
 *  are not of a type that runs (`auto` beside a position, `auto` beside an
 *  angle alone). */
function mixEntry(
  name: string,
  a: string,
  b: string,
  q: number,
  shapes?: ShapeMix,
): string | undefined {
  switch (name) {
    // an integer each, rounded as integers run (CSS Values 4, 3.1)
    case 'hyphenate-limit-chars':
      return limitCountsWith(a, b, (x, y) => Math.floor(x + (y - x) * q + 0.5));
    // and this one held to what it takes, no less than none
    case 'hyphenate-limit-lines':
      return linesWith(a, b, (x, y) => Math.floor(x + (y - x) * q + 0.5));
    case 'accent-color':
    case 'text-emphasis-color':
      return blend(a, b, q) ?? undefined;
    case 'dynamic-range-limit': {
      const x = rangeShares(a);
      const y = rangeShares(b);
      if (!x || !y) return undefined;
      // at the ends each is itself, past them held there
      const t = Math.min(1, Math.max(0, q));
      return rangeSharesText(x.map((v, i) => v + (y[i] - v) * t));
    }
    case 'font-palette':
      return mixFontPalettes(a, b, q);
    case 'text-size-adjust': {
      const x = PCT.exec(a);
      const y = PCT.exec(b);
      if (!x || !y) return undefined;
      const from = Number(x[1]);
      return `${num(Math.max(0, from + (Number(y[1]) - from) * q))}%`;
    }
    case 'interest-delay-start':
    case 'interest-delay-end': {
      const x = seconds(a);
      const y = seconds(b);
      if (x === null || y === null) return undefined;
      // a delay is never negative, however far past an end it runs
      return `${num(Math.max(0, x + (y - x) * q))}s`;
    }
    case 'offset-path':
      return mixOffsetPath(a, b, q, shapes);
    case 'offset-distance': {
      const x = lengthPct(a);
      const y = lengthPct(b);
      return x && y ? lengthPctText(mixLength(x, y, q)) : undefined;
    }
    case 'offset-rotate': {
      const x = rotation(a);
      const y = rotation(b);
      if (!x || !y || x.auto !== y.auto) return undefined;
      return rotationText({ auto: x.auto, deg: x.deg + (y.deg - x.deg) * q });
    }
    case 'offset-anchor':
    case 'offset-position': {
      const x = position(a);
      const y = position(b);
      if (!x || !y) return undefined;
      return `${lengthPctText(mixLength(x[0], y[0], q))} ${lengthPctText(
        mixLength(x[1], y[1], q),
      )}`;
    }
  }
  return undefined;
}

/** One entry added onto the one under it (Web Animations 1, 5.4.4), or
 *  undefined where the two do not add, and it replaces it. */
function addEntry(
  name: string,
  under: string,
  value: string,
): string | undefined {
  switch (name) {
    case 'text-size-adjust': {
      const x = PCT.exec(under);
      const y = PCT.exec(value);
      return x && y ? `${num(Number(x[1]) + Number(y[1]))}%` : undefined;
    }
    case 'hyphenate-limit-chars':
      return limitCountsWith(under, value, (x, y) => x + y);
    case 'hyphenate-limit-lines':
      return linesWith(under, value, (x, y) => x + y);
    case 'offset-distance': {
      const x = lengthPct(under);
      const y = lengthPct(value);
      return x && y ? lengthPctText(addLength(x, y)) : undefined;
    }
    case 'offset-path':
      return addOffsetPath(under, value);
    case 'offset-rotate': {
      const x = rotation(under);
      const y = rotation(value);
      if (!x || !y || x.auto !== y.auto) return undefined;
      return rotationText({ auto: x.auto, deg: x.deg + y.deg });
    }
    case 'offset-anchor':
    case 'offset-position': {
      const x = position(under);
      const y = position(value);
      if (!x || !y) return undefined;
      return `${lengthPctText(addLength(x[0], y[0]))} ${lengthPctText(
        addLength(x[1], y[1]),
      )}`;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// `offset-path` (CSS Motion Path 1, 2.1: "by computed value", each kind of
// path as its own type runs)

const COORD_BOX = /^(?:content|padding|border|margin|fill|stroke|view)-box$/i;

/** A computed `offset-path`: its path, if it says one, and its
 *  `<coord-box>`, `border-box` where it says none. */
function offsetPathParts(text: string): { path: string | null; box: string } {
  let path: string | null = null;
  let box = 'border-box';
  for (const w of topLevelWords(text)) {
    if (COORD_BOX.test(w)) box = w.toLowerCase();
    else path = w;
  }
  return { path, box };
}

/** The function a path is, in lower case. */
function functionOf(text: string): string {
  return /^([a-z-]+)\(/i.exec(text)?.[1].toLowerCase() ?? '';
}

/**
 * Two `offset-path`s `q` of the way between, or undefined where they go
 * over at the half: two in one `<coord-box>` and of one kind — two rays of
 * one size, both or neither containing and both or neither said where, by
 * their angles and where they start; two `path()`s of commands alike, by
 * their numbers; two basic shapes as `clip-path` runs them.
 */
function mixOffsetPath(
  a: string,
  b: string,
  q: number,
  shapes?: ShapeMix,
): string | undefined {
  const x = offsetPathParts(a);
  const y = offsetPathParts(b);
  if (x.box !== y.box || !x.path || !y.path) return undefined;
  const kind = functionOf(x.path);
  if (kind !== functionOf(y.path)) {
    // a shape runs to a shape of another kind where `clip-path`'s does
    // (an inset to a `rect()` or an `xywh()`, which come to insets)
    if (kind === 'ray' || kind === 'path' || kind === 'url') return undefined;
  }
  let path: string | undefined;
  if (kind === 'ray') path = mixRays(x.path, y.path, q);
  else if (kind === 'path') path = mixPaths(x.path, y.path, q);
  else if (kind === 'url') path = undefined;
  else path = shapes?.(x.path, y.path, q);
  if (path === undefined) return undefined;
  return x.box === 'border-box' ? path : `${path} ${x.box}`;
}

/** An `offset-path` added onto the one under it (Web Animations 1, 5.4.4):
 *  two rays that would run, by their angles and where they start; any
 *  other replaces the one under it. */
function addOffsetPath(under: string, value: string): string | undefined {
  const x = offsetPathParts(under);
  const y = offsetPathParts(value);
  if (x.box !== y.box || !x.path || !y.path) return undefined;
  if (functionOf(x.path) !== 'ray' || functionOf(y.path) !== 'ray') {
    return undefined;
  }
  const r = ray(x.path);
  const s = ray(y.path);
  if (!r || !s || !raysRun(r, s)) return undefined;
  const at =
    r.at && s.at
      ? ([addLength(r.at[0], s.at[0]), addLength(r.at[1], s.at[1])] as const)
      : null;
  const path = rayText({ ...r, deg: r.deg + s.deg, at });
  return x.box === 'border-box' ? path : `${path} ${x.box}`;
}

/** A computed `ray()`: its angle in degrees, its size (`null` for
 *  `closest-side`, which it leaves out), whether it contains, and where it
 *  starts. */
interface Ray {
  deg: number;
  size: string | null;
  contain: boolean;
  at: readonly [LengthPct, LengthPct] | null;
}

function ray(text: string): Ray | null {
  const m = /^ray\(([\s\S]*)\)$/i.exec(text.trim());
  if (!m) return null;
  const words = topLevelWords(m[1]);
  let deg: number | null = null;
  let size: string | null = null;
  let contain = false;
  let at: [LengthPct, LengthPct] | null = null;
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i].toLowerCase();
    const angle = new RegExp(`^(${NUMBER})deg$`, 'i').exec(w);
    if (angle) deg = Number(angle[1]);
    else if (w === 'contain') contain = true;
    else if (w === 'at') {
      const px = lengthPct(words[i + 1] ?? '');
      const py = lengthPct(words[i + 2] ?? '');
      if (!px || !py) return null;
      at = [px, py];
      i += 2;
    } else if (/^(?:closest|farthest)-(?:side|corner)$|^sides$/.test(w)) {
      size = w === 'closest-side' ? null : w;
    } else return null;
  }
  return deg === null ? null : { deg, size, contain, at };
}

/** Whether two rays run: one size, both or neither containing, and both or
 *  neither said where. */
function raysRun(r: Ray, s: Ray): boolean {
  return r.size === s.size && r.contain === s.contain && !r.at === !s.at;
}

function rayText(r: Ray): string {
  const at = r.at && `at ${lengthPctText(r.at[0])} ${lengthPctText(r.at[1])}`;
  return `ray(${[`${num(r.deg)}deg`, r.size, r.contain ? 'contain' : null, at]
    .filter(Boolean)
    .join(' ')})`;
}

function mixRays(a: string, b: string, q: number): string | undefined {
  const r = ray(a);
  const s = ray(b);
  if (!r || !s || !raysRun(r, s)) return undefined;
  const at =
    r.at && s.at
      ? ([
          mixLength(r.at[0], s.at[0], q),
          mixLength(r.at[1], s.at[1], q),
        ] as const)
      : null;
  return rayText({ ...r, deg: r.deg + (s.deg - r.deg) * q, at });
}

/** A computed `path()`'s data, every command absolute, or null. */
function pathData(text: string): Array<[string, number[]]> | null {
  const m = /^path\(\s*(["'])([\s\S]*)\1\s*\)$/i.exec(text.trim());
  if (!m) return null;
  const segs = pathSegments(m[2]);
  return segs && absoluteSegments(segs);
}

/**
 * Two `path()`s between (CSS Shapes 1, 4.1, "interpolating paths"): every
 * command made absolute, and where the two say the same commands in the
 * same order, each number by its own — an arc's flags too, as a number
 * read as one where it comes to more than nothing, as Chrome, Firefox and
 * WebKit read them — written absolute, as all three write it.
 */
function mixPaths(a: string, b: string, q: number): string | undefined {
  const x = pathData(a);
  const y = pathData(b);
  if (!x || !y || x.length !== y.length) return undefined;
  const out: Array<[string, number[]]> = [];
  for (let i = 0; i < x.length; i += 1) {
    const [cmd, u] = x[i];
    const v = y[i][1];
    if (cmd !== y[i][0] || u.length !== v.length) return undefined;
    out.push([
      cmd,
      u.map((n, k) => {
        const at = n + (v[k] - n) * q;
        return cmd === 'A' && (k === 3 || k === 4) ? (at > 0 ? 1 : 0) : at;
      }),
    ]);
  }
  return `path("${pathText(out, true)}")`;
}

type Record_ = Readonly<Record<string, string>>;

function mixes(name: string): boolean {
  return MIXED_PASSIVE.has(name) || MIXED_PASSIVE_INHERITED.has(name);
}

/** The initial value of each entry, which an entry no record holds is. */
const INITIAL: Record_ = {
  'offset-distance': '0px',
  'offset-rotate': 'auto',
  'offset-anchor': 'auto',
  'offset-position': 'normal',
  'offset-path': 'none',
  'interest-delay-start': 'normal',
  'interest-delay-end': 'normal',
  'hyphenate-limit-chars': 'auto',
  'hyphenate-limit-lines': 'no-limit',
  'accent-color': 'auto',
  'text-emphasis-color': 'currentcolor',
  'font-palette': 'normal',
  'text-size-adjust': 'auto',
};

/** A passive record `q` of the way from `a` to `b`: every entry that is
 *  the same at both ends kept, and every one that differs mixed, or
 *  undefined where one that differs does not run, and the record goes over
 *  as a whole. */
export function mixPassive(
  a: Record_ | undefined,
  b: Record_ | undefined,
  q: number,
  shapes?: ShapeMix,
): Record_ | undefined {
  const x = a ?? {};
  const y = b ?? {};
  const out: Record<string, string> = { ...x };
  for (const name of new Set([...Object.keys(x), ...Object.keys(y)])) {
    const u = x[name] ?? INITIAL[name];
    const v = y[name] ?? INITIAL[name];
    if (u === v) {
      if (y[name] !== undefined) out[name] = v;
      continue;
    }
    if (!mixes(name) || u === undefined || v === undefined) {
      return undefined;
    }
    const mixed = mixEntry(name, u, v, q, shapes);
    if (mixed === undefined) return undefined;
    out[name] = mixed;
  }
  return out;
}

/** A passive record whose entry `name` is added onto the same entry of the
 *  record under it, the rest of it as it is: the property an animation runs
 *  is the one that adds, and the record's other entries are the element's
 *  own at both ends. Undefined where the entry does not add, and it
 *  replaces the one under it. */
export function addPassive(
  under: Record_ | undefined,
  value: Record_ | undefined,
  name: string,
): Record_ | undefined {
  if (!mixes(name)) return undefined;
  const v = value?.[name] ?? INITIAL[name];
  const below = under?.[name] ?? INITIAL[name];
  const added = addEntry(name, below, v);
  if (added === undefined) return undefined;
  return { ...(value ?? {}), [name]: added };
}
