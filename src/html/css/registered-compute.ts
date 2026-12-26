// A registered custom property's computed value (CSS Properties and Values
// 1, 2.4): the value of its syntax that it is, computed as a property of
// that type computes it, and written as CSSOM writes one. A length is in
// pixels, a calculation done, an angle in degrees, a time in seconds, a
// resolution in `dppx`, a colour `rgb()` — so that what an element
// inherits, and what a `var()` of it substitutes, is that value and not
// the text it was written as: `14em` on an element of 10px is `140px` to
// its children, whatever their own font. The universal syntax `*` holds
// its tokens as they are.

import { parseLength, parseNumber, splitCommas, splitValue } from './values.js';
import type { UnitContext } from './values.js';
import { syntaxMatch } from './syntax.js';
import { readString } from './grammars.js';
import { cssString } from './vars.js';
import { lengthIn, parseAngle } from './transform.js';
import { parseMath, parseMathNumberWith } from './calc.js';
import { parseTime } from './animation.js';
import { computedColorText } from '../computed.js';
import { LIGHT_DARK, SYSTEM_COLOR, lightDark, systemColors } from './color.js';

/** A number as Chrome serializes a computed one: six significant digits,
 *  but for the whole part of a large one, and no `-0`. */
function num(n: number): string {
  const r =
    Math.abs(n) < 1e6 ? Number(n.toPrecision(6)) : Math.round(n * 1e6) / 1e6;
  return String(Object.is(r, -0) ? 0 : r);
}

/** What a registered property's value is measured against: the element's
 *  units, and the colour scheme a `light-dark()` picks a branch by. */
export interface RegisteredContext extends UnitContext {
  colorScheme?: 'light' | 'dark';
}

/**
 * `value` as a property registered with `syntax` computes it, as
 * `getComputedStyle` writes it. Null where it is of no component of the
 * syntax: what a `var()` substituted there makes the property invalid at
 * computed-value time. The universal syntax keeps the value as it is.
 */
export function computeRegistered(
  value: string,
  syntax: string,
  ctx: RegisteredContext,
): string | null {
  // the universal syntax keeps its tokens, and an `anchor-size()` is a
  // length only where it is used: its fallback, outside a size (CSS Anchor
  // Positioning 1, 5.1)
  if (syntax.trim() === '*' || ANCHOR_SIZE.test(value)) return value;
  const match = syntaxMatch(value, syntax);
  if (!match) return null;
  const { component, items } = match;
  const out: string[] = [];
  for (const item of items) {
    const computed = component.type
      ? computeType(component.name, item, ctx)
      : item;
    // what this does not compute is kept as it was written
    out.push(computed ?? item);
  }
  return out.join(component.multiplier === '#' ? ', ' : ' ');
}

const ANCHOR_SIZE = /(?<![\w-])anchor-size\(/i;

/** One value of a type, computed; null where this does not compute it. */
function computeType(
  type: string,
  value: string,
  ctx: RegisteredContext,
): string | null {
  switch (type) {
    case 'length': {
      const len = parseLength(value, ctx);
      return typeof len === 'number' ? `${num(len / ctx.scale)}px` : null;
    }
    case 'percentage':
    case 'length-percentage':
      return lengthPercentage(value, ctx);
    case 'number': {
      const n = numberIn(value, ctx);
      return n === null ? null : num(n);
    }
    case 'integer': {
      // a calculation's integer is rounded, a half up (CSS Values 4, 10.9)
      const n = numberIn(value, ctx);
      return n === null ? null : String(Math.floor(n + 0.5));
    }
    case 'angle': {
      // a length in it is the element's, `sign(20rem - 20px) * 180deg`
      const deg = parseAngle(value, false, ctx);
      return deg === null ? null : `${num(deg)}deg`;
    }
    case 'time': {
      const ms = parseTime(value);
      return ms === null ? null : `${num(ms / 1000)}s`;
    }
    case 'resolution':
      return resolution(value);
    // written as CSSOM writes a string, in double quotes
    case 'string': {
      const read = readString(value.trim());
      return read && cssString(read.value);
    }
    case 'color': {
      // a system colour is the `light-dark()` of its two, as in a property
      // that takes a colour (WPT's registered-property-computation-color-
      // 003, `Canvas` under `color-scheme: dark`), where it was no colour
      const system = SYSTEM_COLOR.test(value)
        ? systemColors(value, ctx.systemColors)
        : value;
      const picked = LIGHT_DARK.test(system)
        ? lightDark(system, ctx.colorScheme ?? 'light')
        : system;
      return picked === null ? null : computedColorText(picked);
    }
    case 'transform-function':
      return transformFunction(value, ctx);
    case 'transform-list': {
      const fns = splitValue(value).map((fn) => transformFunction(fn, ctx));
      return fns.every((fn) => fn !== null) ? fns.join(' ') : null;
    }
  }
  return null;
}

/** A number, a math function of one with a length in it read in the
 *  element's units: `sign(1em - 1px)` is a number of the element's. */
function numberIn(value: string, ctx: UnitContext): number | null {
  return parseNumber(value) ?? parseMathNumberWith(value, lengthIn(ctx));
}

/** A length, a percentage or a sum of both: pixels, a percentage, or the
 *  percentage and then the pixels in a `calc()`. Null for a `min()` of a
 *  percentage and a length, which no sum says. */
function lengthPercentage(value: string, ctx: UnitContext): string | null {
  const len = parseLength(value, ctx);
  if (len === null || len === 'auto') return null;
  if (typeof len === 'number') return `${num(len / ctx.scale)}px`;
  if (len.of) return null;
  const px = (len.px ?? 0) / ctx.scale;
  if (!len.px) return `${num(len.pct)}%`;
  const sign = px < 0 ? '-' : '+';
  return `calc(${num(len.pct)}% ${sign} ${num(Math.abs(px))}px)`;
}

const RESOLUTION = /^([+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?)(dppx|x|dpi|dpcm)$/i;
const DPPX: Record<string, number> = {
  dppx: 1,
  x: 1,
  dpi: 1 / 96,
  dpcm: 2.54 / 96,
};

function resolution(value: string): string | null {
  const v = value.trim();
  const m = RESOLUTION.exec(v);
  if (m) return `${num(Number(m[1]) * DPPX[m[2].toLowerCase()])}dppx`;
  // a calculation of them: `calc(1dppx + 96dpi)`
  if (!v.includes('(')) return null;
  const sum = parseMath(v.toLowerCase(), (token) => {
    const unit = RESOLUTION.exec(token);
    return unit ? Number(unit[1]) * DPPX[unit[2].toLowerCase()] : null;
  });
  return typeof sum === 'number' ? `${num(sum)}dppx` : null;
}

/** A transform function with its arguments computed: a length in pixels,
 *  a calculation done, an angle in degrees. */
function transformFunction(value: string, ctx: UnitContext): string | null {
  const v = value.trim();
  const open = v.indexOf('(');
  if (open <= 0 || !v.endsWith(')')) return null;
  // its name as written: `translateX`
  const name = v.slice(0, open);
  const args = splitCommas(v.slice(open + 1, -1)).map((arg) => {
    const a = arg.trim();
    const n = numberIn(a, ctx);
    if (n !== null) return num(n);
    const deg = parseAngle(a, false, ctx);
    if (deg !== null) return `${num(deg)}deg`;
    return lengthPercentage(a, ctx) ?? a;
  });
  return `${name}(${args.join(', ')})`;
}
