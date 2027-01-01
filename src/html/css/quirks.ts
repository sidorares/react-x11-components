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

/** What leaves its numbers alone in `svgAttributeLengths`: a math
 *  function, whose bare number is a number, and what holds no lengths. */
const NOT_LENGTHS =
  /^(?:calc(?:-mix)?|min|max|clamp|round|mod|rem|abs|sign|sin|cos|tan|asin|acos|atan|atan2|pow|sqrt|hypot|log|exp|path|url|src|var|env|attr|if)$/i;

/**
 * A presentation attribute's value with its lengths read as SVG reads
 * them: a bare number is that many user units, which are pixels (SVG 2,
 * 6.6; Chromium's SVG attribute mode and Gecko's unitless length parsing
 * mode take one wherever a length is taken). So `clip-path="inset(0 50 0
 * 0)"` cuts 50 pixels from the right, where a CSS parser refuses the whole
 * value. Every number of its own is made a length, at any depth, but in a
 * string and in a function `NOT_LENGTHS` names. Asked only of a property
 * every bare number of which is a length.
 */
export function svgAttributeLengths(value: string): string {
  if (!/\d/.test(value)) return value;
  let out = '';
  let changed = false;
  // for each open parenthesis, whether what it holds is left as it is
  const kept: boolean[] = [];
  let word = '';
  const flush = (): void => {
    if (word && !kept[kept.length - 1] && NUMBER.test(word) && +word !== 0) {
      word += 'px';
      changed = true;
    }
    out += word;
    word = '';
  };
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i];
    if (c === '"' || c === "'") {
      flush();
      const end = value.indexOf(c, i + 1);
      const to = end < 0 ? value.length : end + 1;
      out += value.slice(i, to);
      i = to - 1;
    } else if (c === '(') {
      const name = word;
      flush();
      kept.push(!!kept[kept.length - 1] || NOT_LENGTHS.test(name));
      out += c;
    } else if (c === ')' || c === ',' || c === '/' || /\s/.test(c)) {
      flush();
      if (c === ')') kept.pop();
      out += c;
    } else word += c;
  }
  flush();
  return changed ? out : value;
}
