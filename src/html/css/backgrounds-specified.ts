// The background layers' properties as `el.style` keeps them (CSS
// Backgrounds 3, 3; CSS Backgrounds 4's `border-area` and the logical
// positions): a comma-separated list, a layer at a time, each in its
// canonical form as Chromium keeps it, or none for a value the property does
// not take. `background-image` and the `background` shorthand are not here.
// And `box-shadow` (7.1), a list of shadows each in Chromium's order.

import { colorSpecified } from './borders-specified.js';
import { serializeMath } from './calc-tree.js';
import { parseLength, splitCommas, splitValue } from './values.js';
import type { UnitContext } from './values.js';

const CHECK: UnitContext = { em: 16, rem: 16, vw: 1, vh: 1, scale: 1 };
const CSS_WIDE = /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/i;
const MATH = /^(?:calc(?:-mix)?|min|max|clamp|round|mod|rem|abs|sign)\(/i;
const DIMENSION = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|[a-z]+)?$/i;

const num = (n: number): string => {
  const r = Number(n.toPrecision(6));
  return Object.is(r, -0) ? '0' : String(r);
};

/** A `<length-percentage>` as kept, `0` as `0px`; with `nonNegative`, none
 *  below nought; null for none. */
function lengthPercentage(token: string, nonNegative = false): string | null {
  const t = token.trim();
  if (MATH.test(t)) {
    const v = parseLength(t, CHECK);
    if (v === null || v === 'auto') return null;
    return serializeMath(t) ?? null;
  }
  const m = DIMENSION.exec(t);
  if (!m) return null;
  const n = Number(m[1]);
  if (nonNegative && n < 0) return null;
  const unit = (m[2] ?? '').toLowerCase();
  if (!unit) return n === 0 ? '0px' : null;
  if (unit === '%') return `${num(n)}%`;
  if (parseLength(`1${unit}`, CHECK) === null) return null;
  return num(n) + unit;
}

/** Each layer of a list read by `layer`, joined as CSS writes a list; null
 *  where any layer is none, or the list is empty. */
function layers(
  value: string,
  layer: (words: string[]) => string | null,
): string | null {
  const parts = splitCommas(value);
  if (!parts.length) return null;
  const out: string[] = [];
  for (const part of parts) {
    const words = splitValue(part.trim()).filter(Boolean);
    if (!words.length) return null;
    const v = layer(words);
    if (v === null) return null;
    out.push(v);
  }
  return out.join(', ');
}

/** One keyword of `words`, from `set`. */
const oneOf =
  (set: ReadonlySet<string>) =>
  (words: string[]): string | null => {
    if (words.length !== 1) return null;
    const w = words[0].toLowerCase();
    return set.has(w) ? w : null;
  };

const ATTACHMENTS = new Set(['scroll', 'fixed', 'local']);
const BOXES = new Set(['border-box', 'padding-box', 'content-box']);
/** A `<geometry-box>` (CSS Masking 1, 7.5). */
const MASK_BOXES = new Set([
  'border-box',
  'padding-box',
  'content-box',
  'fill-box',
  'stroke-box',
  'view-box',
]);

/** A layer's `background-clip` (Backgrounds 4, 2.3): a box, or
 *  `border-area` and `text`, either or both, `border-area` first. */
function clipOf(words: string[]): string | null {
  const w = words.map((x) => x.toLowerCase());
  if (w.length === 1 && BOXES.has(w[0])) return w[0];
  const set = new Set(w);
  if (
    set.size !== w.length ||
    ![...set].every((x) => x === 'border-area' || x === 'text')
  ) {
    return null;
  }
  return ['border-area', 'text'].filter((x) => set.has(x)).join(' ');
}

const REPEATS = new Set(['repeat', 'space', 'round', 'no-repeat']);
/** A layer's `background-repeat`: `repeat-x`, `repeat-y`, or one or two
 *  of the four, the second left out where it is the first, and a pair
 *  `repeat-x` and `repeat-y` say written as they say it. */
function repeatOf(words: string[]): string | null {
  const w = words.map((x) => x.toLowerCase());
  if (w.length === 1 && (w[0] === 'repeat-x' || w[0] === 'repeat-y'))
    return w[0];
  if (w.length > 2 || !w.every((x) => REPEATS.has(x))) return null;
  const [x, y = x] = w;
  if (x === y) return x;
  if (x === 'repeat' && y === 'no-repeat') return 'repeat-x';
  if (x === 'no-repeat' && y === 'repeat') return 'repeat-y';
  return `${x} ${y}`;
}

/** A layer's `background-size`: `cover`, `contain`, or one or two of
 *  `auto` and a length-percentage not below nought, the second `auto`
 *  where it is left out, and `auto auto` as `auto`. */
function sizeOf(words: string[]): string | null {
  const w = words.map((x) => x.toLowerCase());
  if (w.length === 1 && (w[0] === 'cover' || w[0] === 'contain')) return w[0];
  if (w.length > 2) return null;
  const v = words.map((x) =>
    x.toLowerCase() === 'auto' ? 'auto' : lengthPercentage(x, true),
  );
  if (v.some((x) => x === null)) return null;
  const [a, b = 'auto'] = v as string[];
  return a === 'auto' && b === 'auto' ? 'auto' : `${a} ${b}`;
}

const X_SIDES = new Set(['left', 'right']);
const Y_SIDES = new Set(['top', 'bottom']);
const X_LOGICAL_SIDES = new Set([...X_SIDES, 'x-start', 'x-end']);
const Y_LOGICAL_SIDES = new Set([...Y_SIDES, 'y-start', 'y-end']);

/** A layer's `background-position` (Backgrounds 3, 3.6): one to four
 *  values, as Chromium writes them back — across first, then down, a
 *  side's offset after it, and a value down the middle said `center`. */
function positionOf(words: string[]): string | null {
  return positionSpecified(words, true);
}

/**
 * A `<position>` as Chromium writes it back: across first, then down, a
 * side's offset after it, and a value down the middle said `center`. Its
 * three-value forms are `background-position`'s alone (`threes`): CSS
 * Values 4's `<position>`, which `perspective-origin` takes, has none.
 */
export function positionSpecified(
  words: string[],
  threes = false,
  /** Whether the sides the writing mode names are taken too (CSS Values 5,
   *  4.1): `x-start`, `y-end` and the two others. */
  logical = false,
): string | null {
  const X = logical ? X_LOGICAL_SIDES : X_SIDES;
  const Y = logical ? Y_LOGICAL_SIDES : Y_SIDES;
  const kw = (w: string): string | null => {
    const l = w.toLowerCase();
    return l === 'center' || X.has(l) || Y.has(l) ? l : null;
  };
  const len = (w: string): string | null =>
    kw(w) ? null : lengthPercentage(w);
  const n = words.length;
  if (n === 1) {
    const k = kw(words[0]);
    if (k) return Y.has(k) ? `center ${k}` : `${k} center`;
    const l = len(words[0]);
    return l && `${l} center`;
  }
  if (n === 2) {
    const [a, b] = words;
    const ka = kw(a);
    const kb = kw(b);
    if (!ka && !kb) {
      const la = len(a);
      const lb = len(b);
      return la && lb ? `${la} ${lb}` : null;
    }
    if (ka && kb) {
      // either order, so long as each is on an axis of its own
      const across = X.has(ka) || (ka === 'center' && !X.has(kb));
      const [x, y] = across ? [ka, kb] : [kb, ka];
      if (Y.has(x) || X.has(y)) return null;
      return `${x} ${y}`;
    }
    // a keyword and a length: the keyword says its axis by where it is
    if (ka) {
      if (Y.has(ka)) return null;
      const lb = len(b);
      return lb && `${ka} ${lb}`;
    }
    if (X.has(kb!)) return null;
    const la = len(a);
    return la && `${la} ${kb}`;
  }
  if (n > 4 || (n === 3 && !threes)) return null;
  // three or four: keywords, each but `center` with an offset or none
  const parts: { side: string; offset: string | null }[] = [];
  for (let i = 0; i < n; i += 1) {
    const k = kw(words[i]);
    if (!k) return null;
    const next = words[i + 1];
    const offset = next !== undefined && !kw(next) ? len(next) : null;
    if (next !== undefined && !kw(next) && offset === null) return null;
    if (offset !== null) {
      if (k === 'center') return null;
      i += 1;
    }
    parts.push({ side: k, offset });
  }
  if (parts.length !== 2 || !parts.some((p) => p.offset !== null)) return null;
  const [p, q] = parts;
  const xFirst =
    X.has(p.side) ||
    Y.has(q.side) ||
    (p.side === 'center' && q.side !== 'center' && !X.has(q.side));
  const [x, y] = xFirst ? [p, q] : [q, p];
  if (Y.has(x.side) || X.has(y.side)) return null;
  if (x.side === 'center' && y.side === 'center') return null;
  const say = (s: { side: string; offset: string | null }): string =>
    s.offset === null ? s.side : `${s.side} ${s.offset}`;
  return `${say(x)} ${say(y)}`;
}

/** A layer's `background-position-x` or `-y` (Backgrounds 4, 2.4):
 *  `center`, a length-percentage, or a side of the axis and an offset
 *  or none. */
function axisOf(sides: ReadonlySet<string>) {
  return (words: string[]): string | null => {
    const k = words[0].toLowerCase();
    if (words.length === 1) {
      if (k === 'center' || sides.has(k)) return k;
      return lengthPercentage(words[0]);
    }
    if (words.length !== 2 || !sides.has(k)) return null;
    const l = lengthPercentage(words[1]);
    return l && `${k} ${l}`;
  };
}
const X_AXIS = axisOf(X_LOGICAL_SIDES);
const Y_AXIS = axisOf(Y_LOGICAL_SIDES);

const READERS: Record<string, (words: string[]) => string | null> = {
  'background-attachment': oneOf(ATTACHMENTS),
  'background-origin': oneOf(BOXES),
  'background-clip': clipOf,
  'background-repeat': repeatOf,
  'background-size': sizeOf,
  'background-position': positionOf,
  'background-position-x': X_AXIS,
  'background-position-y': Y_AXIS,
  // a mask layer's (CSS Masking 1, 7): a background's repeat, size and
  // position, and boxes, an operator and a mode of its own
  'mask-repeat': repeatOf,
  'mask-size': sizeOf,
  // CSS Values 4's `<position>`, with no three-value forms
  'mask-position': (words) => positionSpecified(words),
  'mask-origin': oneOf(MASK_BOXES),
  'mask-clip': oneOf(new Set([...MASK_BOXES, 'no-clip'])),
  'mask-composite': oneOf(new Set(['add', 'subtract', 'intersect', 'exclude'])),
  'mask-mode': oneOf(new Set(['alpha', 'luminance', 'match-source'])),
};

/** A shadow's length: `0` as `0px`, no percentage; with `nonNegative`,
 *  none below nought, but for a math function, which the cascade clamps. */
function shadowLength(token: string, nonNegative: boolean): string | null {
  if (MATH.test(token)) {
    const v = parseLength(token, CHECK);
    return typeof v === 'number' ? (serializeMath(token) ?? null) : null;
  }
  const length = lengthPercentage(token, nonNegative);
  return length?.endsWith('%') ? null : length;
}

/** One shadow of `box-shadow`, or of `text-shadow`, which has no spread and
 *  is never inset, as Chromium writes it: its colour, its offsets, its blur
 *  and spread where said, then `inset`, whatever order they were written
 *  in; null where it is no shadow this can say. */
function shadowText(words: string[], text = false): string | null {
  let color: string | null = null;
  let inset = false;
  let lengths: string[] | null = null;
  for (let i = 0; i < words.length;) {
    const word = words[i];
    if (word.toLowerCase() === 'inset') {
      if (inset || text) return null;
      inset = true;
      i += 1;
    } else if (MATH.test(word) || DIMENSION.test(word)) {
      if (lengths) return null;
      let end = i;
      while (
        end < words.length &&
        (MATH.test(words[end]) || DIMENSION.test(words[end]))
      ) {
        end += 1;
      }
      const run = words.slice(i, end);
      if (run.length < 2 || run.length > (text ? 3 : 4)) return null;
      lengths = run.map((w, k) => shadowLength(w, k === 2)) as string[];
      if (lengths.some((l) => l === null)) return null;
      i = end;
    } else {
      if (color !== null) return null;
      color = colorSpecified(word);
      if (color === null) return null;
      i += 1;
    }
  }
  if (!lengths) return null;
  return [color, ...lengths, inset ? 'inset' : null]
    .filter((w) => w !== null)
    .join(' ');
}

/**
 * A `filter` list as `el.style` keeps it (Filter Effects 1, 5), as Chromium
 * writes it: each function's argument canonical, a share of an effect past
 * all of it all of it, a zero with its unit, and a shadow as `box-shadow`'s
 * are written. Of a list the cascade takes with no math function in it; null
 * where a `url()` is none.
 */
export function filterSpecified(list: string): string | null {
  const out: string[] = [];
  for (const part of splitValue(list)) {
    const m = /^([a-z-]+)\((.*)\)$/is.exec(part.trim());
    if (!m) return part.trim().toLowerCase() === 'none' ? 'none' : null;
    const name = m[1].toLowerCase();
    const arg = m[2].trim();
    let text: string | null;
    if (name === 'url') {
      // written with no quotes, it holds no white space, quote or bracket
      // (CSS Syntax 3, 4.3.6)
      if (!/^["']/.test(arg) && /[\s"'(]/.test(arg)) return null;
      out.push(part.trim());
      continue;
    }
    if (!arg) text = '';
    else if (name === 'drop-shadow') text = shadowText(splitValue(arg));
    else if (name === 'blur') text = lengthPercentage(arg, true);
    else {
      const [, digits, unit = ''] = DIMENSION.exec(arg) ?? [];
      let n = Number(digits);
      if (digits === undefined || Number.isNaN(n)) return null;
      if (SHARES.has(name)) n = Math.min(n, unit ? 100 : 1);
      text =
        num(n) + (unit.toLowerCase() || (name === 'hue-rotate' ? 'deg' : ''));
    }
    if (text === null) return null;
    out.push(`${name}(${text})`);
  }
  return out.join(' ');
}

/** The filter functions whose amount is a share of the effect. */
const SHARES = new Set(['grayscale', 'invert', 'opacity', 'sepia']);

/** `box-shadow`, or `text-shadow`, as `el.style` keeps it: `none`, or each
 *  shadow as Chromium writes it; null for a percentage, which no shadow
 *  takes; undefined where
 *  a shadow is none this can say, which is kept as written for the cascade
 *  to judge. */
function shadowSpecified(
  value: string,
  text: boolean,
): string | null | undefined {
  const v = value.trim();
  if (v.toLowerCase() === 'none') return 'none';
  if (/\b(?:var|env|attr|random-item)\(/i.test(v)) return undefined;
  // a percentage is no shadow's length, inside a math function as much as
  // out of one
  for (const part of splitCommas(v)) {
    for (const word of splitValue(part.trim())) {
      if (MATH.test(word) && typeof parseLength(word, CHECK) === 'object')
        return null;
    }
  }
  return layers(v, (words) => shadowText(words, text)) ?? undefined;
}

/** A background layer property as `el.style` keeps it; undefined for a
 *  name this is not, or a value every property takes. */
export function backgroundSpecified(
  name: string,
  value: string,
): string | null | undefined {
  // a `-webkit-` mask longhand is the same property, but for an operator,
  // whose prefixed names are Porter-Duff's (Compatibility, 5)
  const read =
    READERS[name] ??
    (name.startsWith('-webkit-mask-') && name !== '-webkit-mask-composite'
      ? READERS[name.slice(8)]
      : undefined);
  if (CSS_WIDE.test(value.trim())) return undefined;
  if (name === 'box-shadow') return shadowSpecified(value, false);
  if (name === 'text-shadow') return shadowSpecified(value, true);
  if (!read) return undefined;
  return layers(value, read);
}
