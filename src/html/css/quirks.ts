// The unitless length quirk (Quirks Mode, 3.3): in a document in quirks
// mode, a bare number where a length is taken is that many pixels, for the
// properties the quirk lists — `height: 100` is `height: 100px`. Old pages
// and their scripts (`el.style.height = 100`) are written for it.

/** The properties the quirk applies to, which WPT's `quirks/unitless-length`
 *  holds the three engines to: `margin`, `padding`, `border-width` and the
 *  rest of the box shorthands take it, `border`, its sides, `background`,
 *  `font` and `outline` do not. */
export const QUIRKY = new Set([
  'background-position',
  'border-spacing',
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
  'border-width',
  'bottom',
  'clip',
  'font-size',
  'height',
  'left',
  'letter-spacing',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'max-height',
  'max-width',
  'min-height',
  'min-width',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'right',
  'text-indent',
  'top',
  'vertical-align',
  'width',
  'word-spacing',
]);

const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

/**
 * A declaration's value with the quirk applied: each number of its own at
 * the top level, outside a function, made a length in pixels, for a
 * property the quirk lists. Anything else is answered as it came.
 */
export function quirkyLength(prop: string, value: string): string {
  if (!QUIRKY.has(prop.toLowerCase())) return value;
  // a function's arguments are its own grammar's, and the quirk is none of
  // theirs (`calc(10)` is no length); `clip`'s `rect()` is the exception
  if (/\(/.test(value) && !/^\s*rect\(/i.test(value)) return value;
  let changed = false;
  const out = value.replace(/[^\s,()]+/g, (word) => {
    if (!NUMBER.test(word) || Number(word) === 0) return word;
    changed = true;
    return `${word}px`;
  });
  return changed ? out : value;
}
