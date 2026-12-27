// `font-palette`'s value (CSS Fonts 4, 9.1, and CSS Fonts 5's
// `palette-mix()`): `normal`, `light`, `dark`, the name of an
// `@font-palette-values`, or a mix of palettes, each one of those or
// another mix, in a colour space and at percentages as `color-mix()` has
// them. Its specified and its computed text, and two values part way
// between, which is the mix of the two. What each answers is
// WPT's `css/css-fonts/parsing/palette-mix-*` and
// `css/css-fonts/animations/font-palette-interpolation`.

import { HUE_METHODS, POLAR, RECTANGULAR } from './color-syntax.js';
import { mathPercentage } from './math.js';
import { splitCommas, splitValue } from './values.js';

const PERCENT = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?%$/i;
const MATH = /^[a-z-]+\(/i;

/** One of a mix's palettes, and how much of it: a number of percent, a
 *  math function of one in its specified form, or null where none is
 *  written. */
interface Part {
  palette: Palette;
  share: number | string | null;
}

/** A palette's name, or a mix: its method as it is written back, '' for the
 *  default, `in oklab`. */
type Palette = string | { method: string; parts: Part[] };

/** A percentage as CSSOM writes one. */
function percentText(n: number): string {
  const r = Number(n.toPrecision(6));
  return `${Object.is(r, -0) ? 0 : r}%`;
}

/** `in <space>` and a polar one's hue method, as they are written back; null
 *  where the words are none (CSS Color 4, 12.1). */
function methodText(words: string[]): string | null {
  const [, space, hue, last] = words.map((w) => w.toLowerCase());
  if (words.length === 2) {
    if (!RECTANGULAR.has(space) && !POLAR.has(space)) return null;
    if (space === 'oklab') return '';
    return `in ${space === 'xyz' ? 'xyz-d65' : space}`;
  }
  if (words.length !== 4 || !POLAR.has(space)) return null;
  if (!HUE_METHODS.has(hue) || last !== 'hue') return null;
  return hue === 'shorter' ? `in ${space}` : `in ${space} ${hue} hue`;
}

function read(value: string): Palette | null {
  const v = value.trim();
  if (/^(?:normal|light|dark)$/i.test(v)) return v.toLowerCase();
  if (/^--[\w-]*$/.test(v)) return v;
  const m = /^palette-mix\(([\s\S]*)\)$/i.exec(v);
  if (!m) return null;
  const args = splitCommas(m[1]);
  let method = '';
  if (/^in\s/i.test(args[0]?.trim() ?? '')) {
    const said = methodText(splitValue(args.shift()!.trim()));
    if (said === null) return null;
    method = said;
  }
  if (!args.length) return null;
  const parts: Part[] = [];
  for (const arg of args) {
    let palette: Palette | null = null;
    let share: number | string | null = null;
    for (const word of splitValue(arg.trim())) {
      if (share === null && PERCENT.test(word)) {
        share = Number(word.slice(0, -1));
        if (share < 0 || share > 100) return null;
      } else if (
        share === null &&
        MATH.test(word) &&
        !/^palette-mix\(/i.test(word)
      ) {
        const text = mathPercentage(word);
        if (text === null) return null;
        share = text ?? word;
      } else if (palette === null) {
        palette = read(word);
        if (palette === null) return null;
      } else return null;
    }
    if (palette === null) return null;
    parts.push({ palette, share });
  }
  return { method, parts };
}

/** A palette written back: a share left out is an even one of what the
 *  others leave of 100%, and none is written where every one is the even
 *  share. One that is a math function is kept as it is, and then nothing is
 *  worked out of the others. */
function write(palette: Palette): string {
  if (typeof palette === 'string') return palette;
  const { method, parts } = palette;
  const even = 100 / parts.length;
  let shares = parts.map((p) => p.share);
  if (!shares.some((s) => typeof s === 'string')) {
    const left = shares.filter((s) => s === null).length;
    if (left && left < shares.length) {
      const sum = (shares as (number | null)[]).reduce<number>(
        (t, s) => t + (s ?? 0),
        0,
      );
      const each = Math.max(0, 100 - sum) / left;
      shares = shares.map((s) => s ?? each);
    }
    if (shares.every((s) => s === null || Math.abs(+s - even) < 1e-9)) {
      shares = shares.map(() => null);
    }
  }
  const items = parts.map((p, i) => {
    const s = shares[i];
    const text = write(p.palette);
    if (s === null) return text;
    return `${text} ${typeof s === 'number' ? percentText(s) : s}`;
  });
  return `palette-mix(${[method, ...items].filter(Boolean).join(', ')})`;
}

/** A `font-palette` as `el.style` keeps it, or null where it is none. */
export function fontPaletteText(value: string): string | null {
  const palette = read(value);
  return palette === null ? null : write(palette);
}

/** What a `font-palette` as `fontPaletteText` keeps it computes to: each
 *  share that is a math function the number `weigh` says it comes to, within
 *  0% to 100%. */
export function fontPaletteComputed(
  taken: string,
  weigh: (math: string) => number | null,
): string {
  if (!taken.includes('(')) return taken;
  const settle = (palette: Palette): Palette => {
    if (typeof palette === 'string') return palette;
    return {
      method: palette.method,
      parts: palette.parts.map(({ palette: p, share }) => {
        const n = typeof share === 'string' ? weigh(share) : null;
        return {
          palette: settle(p),
          share: n === null ? share : Math.min(100, Math.max(0, n)),
        };
      }),
    };
  };
  const palette = read(taken);
  return palette === null ? taken : write(settle(palette));
}

/** Two computed `font-palette`s `q` of the way between: a mix of the two in
 *  Oklab, and past either end the end. */
export function mixFontPalettes(a: string, b: string, q: number): string {
  if (q <= 0 || a === b) return a;
  if (q >= 1) return b;
  const from = read(a);
  const to = read(b);
  if (from === null || to === null) return q < 0.5 ? a : b;
  return write({
    method: '',
    parts: [
      { palette: from, share: (1 - q) * 100 },
      { palette: to, share: q * 100 },
    ],
  });
}
