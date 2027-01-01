// Grammars a page's script is answered by, for properties the cascade
// reads otherwise or not at all: what `el.style`'s setter, `setProperty`,
// `cssText` and `CSS.supports()` take of a value, and its canonical text.
// Each is null for a value its property does not take and undefined where
// it cannot say, as `specifiedValue` is, and is asked after a CSS-wide
// keyword and a substituted value have been let through. Each refuses only
// what Chromium, Firefox and WebKit all refuse, from WPT's `-invalid`
// parsing tests and the `-valid` ones beside them.
import { positionSpecified } from './backgrounds-specified.js';
import { lengthSpecified } from './borders-specified.js';
import { mathNumber } from './math.js';
import { parseShapeFunction } from './shape-function.js';
import { basicShapeSpecified } from './shape-outside.js';
import { parseColor, parseLength, splitValue } from './values.js';
import type { UnitContext } from './values.js';

const CHECK: UnitContext = { em: 16, rem: 16, vw: 1, vh: 1, scale: 1 };

const NUMBER = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i;
const MATH = /^[a-z-]+\(/i;

/** A number as CSSOM serializes one. */
function numberText(word: string): string {
  return String(Number(word));
}

/** A `<number>`, or a math function coming to one, as it serializes. */
function numberOf(word: string): string | null {
  if (NUMBER.test(word)) return numberText(word);
  if (!MATH.test(word)) return null;
  const math = mathNumber(word);
  return math === undefined ? word : math;
}

/** The text of a CSS string at the start of `text`, its escapes read, and
 *  where it ends; null where `text` starts with none or it is not closed. */
export function readString(
  text: string,
): { value: string; end: number } | null {
  const quote = text[0];
  if (quote !== '"' && quote !== "'") return null;
  let value = '';
  for (let i = 1; i < text.length; i += 1) {
    const c = text[i];
    if (c === quote) return { value, end: i + 1 };
    if (c === '\n') return null;
    if (c !== '\\') {
      value += c;
      continue;
    }
    const hex = /^[0-9a-f]{1,6}[ \t\n]?/i.exec(text.slice(i + 1));
    if (hex) {
      const code = parseInt(hex[0], 16);
      value +=
        code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)
          ? '\ufffd'
          : String.fromCodePoint(code);
      i += hex[0].length;
    } else if (i + 1 < text.length) {
      i += 1;
      if (text[i] !== '\n') value += text[i];
    }
  }
  return null;
}

/** A string as CSSOM serializes one. */
function stringText(value: string): string {
  return `"${value.replace(/["\\]/g, '\\$&')}"`;
}

/** Commas at the top level of a value, outside brackets and strings. */
function splitTop(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    else if (c === ',' && depth === 0) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out.map((part) => part.trim());
}

/** `normal`, or a list of a four-character tag of printable ASCII and a
 *  number for it (CSS Fonts 4, 9.3). */
function fontVariationSettings(word: string): string | null {
  if (/^normal$/i.test(word)) return 'normal';
  const out: string[] = [];
  for (const part of splitTop(word)) {
    const tag = readString(part);
    if (!tag || !/^[\x20-\x7e]{4}$/.test(tag.value)) return null;
    const rest = part.slice(tag.end).trim();
    if (!rest || /\s/.test(rest.replace(/\([^]*\)/, '()'))) return null;
    const n = numberOf(rest);
    if (n === null) return null;
    out.push(`${stringText(tag.value)} ${n}`);
  }
  return out.join(', ');
}

/** Each of `set`'s keywords at most once, and nothing else; null where a
 *  word is none of them or comes twice. */
function keywordsOf(word: string, set: ReadonlySet<string>): string[] | null {
  const words = splitValue(word).map((w) => w.toLowerCase());
  if (!words.length || new Set(words).size !== words.length) return null;
  return words.every((w) => set.has(w)) ? words : null;
}

/** `words`, in the order `order` gives them. */
function inOrder(words: readonly string[], order: readonly string[]): string {
  return order.filter((w) => words.includes(w)).join(' ');
}

/** `object-fit` (CSS Images 3, 5.5; 4, 5.5): one keyword, or `contain` or
 *  `cover` with `scale-down`, which with `contain` is `scale-down`. */
export function objectFit(word: string): string | null {
  const words = keywordsOf(
    word,
    new Set(['fill', 'contain', 'cover', 'none', 'scale-down']),
  );
  if (!words || words.length > 2) return null;
  if (words.length === 1) return words[0];
  if (!words.includes('scale-down')) return null;
  const other = words.find((w) => w !== 'scale-down');
  if (other === 'contain') return 'scale-down';
  return other === 'cover' ? 'cover scale-down' : null;
}

const SYNTHESIS = ['weight', 'style', 'oblique-only', 'small-caps', 'position'];

/** `font-synthesis` (CSS Fonts 4, 7.6): `none`, or each of its kinds at
 *  most once, `style` and `oblique-only` not both, in the order CSS lists
 *  them. */
function fontSynthesis(word: string): string | null {
  if (/^none$/i.test(word)) return 'none';
  const words = keywordsOf(word, new Set(SYNTHESIS));
  if (!words || (words.includes('style') && words.includes('oblique-only'))) {
    return null;
  }
  return inOrder(words, SYNTHESIS);
}

/** `font-style` (CSS Fonts 4, 3.3): a keyword, or `oblique` and an angle,
 *  which the cascade judges. */
function fontStyle(word: string): string | null | undefined {
  const words = splitValue(word);
  const first = words[0]?.toLowerCase();
  if (words.length === 1) {
    return first === 'normal' || first === 'italic' || first === 'oblique'
      ? first
      : null;
  }
  return words.length === 2 && first === 'oblique' ? undefined : null;
}

const DECORATION_LINES = ['underline', 'overline', 'line-through', 'blink'];

/** `text-decoration-line` (CSS Text Decoration 4, 2.1): `none`, a
 *  spelling or grammar error alone, or the lines each at most once, in
 *  the order CSS lists them. */
function textDecorationLine(word: string): string | null {
  const lower = word.toLowerCase();
  if (/^(?:none|spelling-error|grammar-error)$/.test(lower)) return lower;
  const words = keywordsOf(word, new Set(DECORATION_LINES));
  return words && inOrder(words, DECORATION_LINES);
}

/** What `text-decoration` sets each of its longhands to, as each is
 *  written back: what it does not name at its initial value. */
export interface TextDecorationParts {
  line: string;
  thickness: string;
  style: string;
  color: string;
}

/** `text-decoration` (CSS Text Decoration 4, 2.6): the lines, together,
 *  a style, a colour and a thickness, each at most once and in any order,
 *  written back lines, thickness, style, colour, each left out where it is
 *  at its initial value, and `none` where all of them are. */
function textDecoration(word: string): string | null | undefined {
  const parts = textDecorationParts(word);
  return parts ? textDecorationText(parts) : parts;
}

/** `text-decoration` read into its longhands' values; null where it is
 *  no value of it, undefined where a function in it is not judged here. */
export function textDecorationParts(
  word: string,
): TextDecorationParts | null | undefined {
  const words = splitValue(word);
  const lines: string[] = [];
  let lineAt = -1;
  let none = false;
  let style: string | null = null;
  let color: string | null = null;
  let thickness: string | null = null;
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    const lower = w.toLowerCase();
    if (DECORATION_LINES.includes(lower)) {
      // the lines are one value, and nothing comes between them
      if (none || lines.includes(lower)) return null;
      if (lines.length && lineAt !== i - 1) return null;
      lines.push(lower);
      lineAt = i;
    } else if (/^(?:none|spelling-error|grammar-error)$/.test(lower)) {
      if (none || lines.length) return null;
      none = true;
      lines.push(lower);
    } else if (/^(?:solid|double|dotted|dashed|wavy)$/.test(lower)) {
      if (style !== null) return null;
      style = lower;
    } else if (
      lower === 'auto' ||
      lower === 'from-font' ||
      /^(?:calc(?:-mix)?|min|max|clamp)\(/.test(lower) ||
      /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?(?:[a-z]+|%)$/.test(lower) ||
      lower === '0'
    ) {
      if (thickness !== null) return null;
      thickness = lower === '0' ? '0px' : lower;
    } else if (parseColor(w) !== null) {
      if (color !== null) return null;
      color = /^[a-z-]+$/i.test(w) ? lower : w;
    } else return w.includes('(') ? undefined : null;
  }
  if (!words.length) return null;
  return {
    line: lines.length ? inOrder(lines, DECORATION_LINES) || lines[0] : 'none',
    thickness: thickness ?? 'auto',
    style: style ?? 'solid',
    color: color ?? 'currentcolor',
  };
}

/** `text-decoration` written back from its longhands' values. */
export function textDecorationText(parts: TextDecorationParts): string {
  const written = [
    parts.line === 'none' ? null : parts.line,
    parts.thickness === 'auto' ? null : parts.thickness,
    parts.style === 'solid' ? null : parts.style,
    parts.color === 'currentcolor' ? null : parts.color,
  ];
  return written.filter(Boolean).join(' ') || 'none';
}

/** `text-overflow` (CSS Overflow 4, 4.1): one or two of `clip`,
 *  `ellipsis` and a string. */
function textOverflow(word: string): string | null | undefined {
  const words = splitValue(word);
  if (words.length < 1 || words.length > 2) return null;
  const read = words.map((w) => {
    const lower = w.toLowerCase();
    if (lower === 'clip' || lower === 'ellipsis') return lower;
    const s = readString(w);
    return s && s.end === w.length ? w : null;
  });
  if (read.some((w) => w === null)) return null;
  return words.length === 1 ? read[0] : undefined;
}

const ALIGNMENT_BASELINES = new Set([
  'baseline',
  'text-bottom',
  'alphabetic',
  'ideographic',
  'middle',
  'central',
  'mathematical',
  'hanging',
  'text-top',
]);
const SHIFTS = new Set(['sub', 'super', 'top', 'center', 'bottom']);

/** A length or a percentage, or a calculation, as written; null for
 *  anything else. A plain 0 is a length. */
function lengthPercentage(word: string): string | null {
  if (MATH.test(word)) return word;
  if (/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?%$/i.test(word)) return word;
  const m = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)([a-z]*)$/i.exec(
    word,
  );
  if (!m) return null;
  if (!m[2]) return Number(m[1]) === 0 ? '0px' : null;
  return parseLength(`1${m[2]}`, CHECK) === null ? null : word;
}

/** `vertical-align` (CSS Inline 3, 4.2): a baseline source, an alignment
 *  baseline and a shift, each at most once and in any order, written
 *  back in that order with `baseline` and a shift of nought left out. */
function verticalAlign(word: string): string | null {
  const words = splitValue(word);
  if (!words.length || words.length > 3) return null;
  let source: string | null = null;
  let alignment: string | null = null;
  let shift: string | null = null;
  for (const w of words) {
    const lower = w.toLowerCase();
    if (lower === 'first' || lower === 'last') {
      if (source) return null;
      source = lower;
    } else if (
      ALIGNMENT_BASELINES.has(lower) ||
      lower === '-webkit-baseline-middle'
    ) {
      if (alignment) return null;
      alignment = lower;
    } else {
      if (shift) return null;
      shift = SHIFTS.has(lower) ? lower : lengthPercentage(w);
      if (shift === null) return null;
    }
  }
  if (shift !== null && /^[+-]?0(?:\.0*)?(?:[a-z]+)?$/i.test(shift)) {
    shift = null;
  }
  const out = [source, alignment === 'baseline' ? null : alignment, shift];
  return out.filter(Boolean).join(' ') || 'baseline';
}

const OUTER = new Set(['block', 'inline', 'run-in']);
const INNER = new Set([
  'flow',
  'flow-root',
  'table',
  'flex',
  'grid',
  'ruby',
  'grid-lanes',
  'math',
]);

/** `display` of more than one word (CSS Display 3, 2): an outer type, an
 *  inner one and `list-item`, each at most once, `list-item` only with
 *  `flow` or `flow-root`, written back in its shortest form. One word is
 *  the cascade's to judge, but `flow`, which is `block`. */
function display(word: string): string | null | undefined {
  const words = splitValue(word).map((w) => w.toLowerCase());
  if (words.length === 1) return words[0] === 'flow' ? 'block' : undefined;
  if (words.length > 3 || new Set(words).size !== words.length) return null;
  let outer = 'block';
  let inner = 'flow';
  let listItem = false;
  let saidOuter = false;
  let saidInner = false;
  for (const w of words) {
    if (w === 'list-item') listItem = true;
    else if (OUTER.has(w) && !saidOuter) [outer, saidOuter] = [w, true];
    else if (INNER.has(w) && !saidInner) [inner, saidInner] = [w, true];
    else return null;
  }
  if (listItem) {
    if (inner !== 'flow' && inner !== 'flow-root') return null;
    return [
      outer === 'block' ? null : outer,
      inner === 'flow' ? null : inner,
      'list-item',
    ]
      .filter(Boolean)
      .join(' ');
  }
  if (outer === 'run-in')
    return inner === 'flow' ? 'run-in' : `run-in ${inner}`;
  if (outer === 'block') {
    if (inner === 'flow') return 'block';
    return inner === 'ruby' || inner === 'math' ? `block ${inner}` : inner;
  }
  switch (inner) {
    case 'flow':
      return 'inline';
    case 'flow-root':
      return 'inline-block';
    case 'ruby':
      return 'ruby';
    case 'grid-lanes':
      return 'inline grid-lanes';
    case 'math':
      return 'math';
    default:
      return `inline-${inner}`;
  }
}

/** `opacity` (CSS Color 4, 6.2): a number, or a percentage, which is the
 *  number it stands for; a calculation is the cascade's. */
function opacity(word: string): string | null | undefined {
  if (/^auto$/i.test(word)) return 'auto';
  if (MATH.test(word)) return undefined;
  if (NUMBER.test(word)) return numberText(word);
  const pct = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)%$/i.exec(word);
  return pct ? String(Number(pct[1]) / 100) : null;
}

/** `image-orientation` (CSS Images 3, 5.3): `from-image` or `none`; the
 *  angles of an earlier draft are no longer taken. */
function imageOrientation(word: string): string | null {
  const lower = word.toLowerCase();
  return lower === 'from-image' || lower === 'none' ? lower : null;
}

/** `caret-color` (CSS UI 4, 6.2.2): `auto` or a colour, and after a colour
 *  that of the character under a block caret or `auto`, which the cascade
 *  judges. */
function caretColor(word: string): null | undefined {
  const words = splitValue(word);
  if (words.some((w) => /^[+-]?[\d.]/.test(w))) return null;
  if (words.length === 2) return /^auto$/i.test(words[0]) ? null : undefined;
  return words.length === 1 ? undefined : null;
}

/** `scroll-marker-group` (CSS Overflow 5, 3.1.3): `none`, or `before` or
 *  `after` with `links` or `tabs` after it or none. The draft's `||` takes
 *  the two in either order, and no engine does, nor WPT's parsing tests
 *  (scroll-markers-invalid.tentative: `links after` is refused). */
export function scrollMarkerGroup(word: string): string | null {
  const words = splitValue(word).map((w) => w.toLowerCase());
  if (words.length === 1 && words[0] === 'none') return 'none';
  if (!words.length || words.length > 2) return null;
  if (words[0] !== 'before' && words[0] !== 'after') return null;
  if (words.length === 2 && words[1] !== 'links' && words[1] !== 'tabs') {
    return null;
  }
  return words.join(' ');
}

/** One keyword of a few, in lower case. */
const oneOf =
  (...words: string[]) =>
  (word: string): string | null => {
    const lower = word.toLowerCase();
    return words.includes(lower) ? lower : null;
  };

/** `initial-letter` (CSS Inline 3, 7.2): `normal`, or a size of 1 or more
 *  with a sink of 1 or more, `drop` or `raise` after it or none, written
 *  back size first. */
function initialLetter(word: string): string | null {
  const words = splitValue(word).map((w) => w.toLowerCase());
  if (words.length === 1 && words[0] === 'normal') return 'normal';
  if (!words.length || words.length > 2) return null;
  const sinks: string[] = words.filter((w) => w === 'drop' || w === 'raise');
  const numbers = words.filter((w) => !sinks.includes(w));
  if (sinks.length > 1 || numbers.length < 1) return null;
  const atLeastOne = (w: string): boolean =>
    MATH.test(w) || (NUMBER.test(w) && Number(w) >= 1);
  if (!numbers.every(atLeastOne)) return null;
  // the sink is a whole number of lines (CSS Inline 3, 7.2; WPT's
  // initial-letter-invalid)
  if (numbers.length === 2 && !MATH.test(numbers[1])) {
    if (!/^\+?\d+$/.test(numbers[1])) return null;
  }
  return [...numbers, ...sinks].join(' ');
}

/** `hanging-punctuation` (CSS Text 3, 8.2): `none`, or `first`, `last`
 *  and one of `force-end` and `allow-end`, each at most once, as written. */
export function hangingPunctuation(word: string): string | null {
  if (/^none$/i.test(word)) return 'none';
  const words = keywordsOf(
    word,
    new Set(['first', 'last', 'force-end', 'allow-end']),
  );
  if (!words || (words.includes('force-end') && words.includes('allow-end'))) {
    return null;
  }
  return words.join(' ');
}

/** `block-ellipsis` (CSS Overflow 4, 5.4): `no-ellipsis`, `ellipsis` or a
 *  string. */
function blockEllipsis(word: string): string | null {
  const lower = word.toLowerCase();
  if (lower === 'no-ellipsis' || lower === 'ellipsis') return lower;
  const s = readString(word);
  return s && s.end === word.length ? word : null;
}

/** `max-lines` (CSS Overflow 4, 5.3): `auto`, or a count of 1 or more
 *  with `auto` beside it or none, written back count first. */
function maxLines(word: string): string | null {
  const words = splitValue(word).map((w) => w.toLowerCase());
  if (words.length === 1 && words[0] === 'auto') return 'auto';
  const counts = words.filter((w) => w !== 'auto');
  if (counts.length !== 1 || words.length > 2) return null;
  const n = counts[0];
  if (!MATH.test(n) && !(/^[+-]?\d+$/.test(n) && Number(n) >= 1)) return null;
  return words.length === 2 ? `${n} auto` : n;
}

/** A basic shape at its shortest, with the corner radii CSS Borders 4
 *  adds to `circle()` and `ellipse()` (6.1), which a shape outside
 *  takes none of: read as the one side that is no default of theirs, and
 *  put back. */
function basicShapeOf(token: string): string | null {
  const corners: string[] = [];
  const read = token.replace(
    /\b(?:(?:closest|farthest)-corner|farthest-side)\b/gi,
    (m) => {
      corners.push(m.toLowerCase());
      return 'farthest-side';
    },
  );
  const shape = basicShapeSpecified(read) ?? null;
  if (!shape || !corners.length) return shape;
  let at = 0;
  return shape.replace(/\bfarthest-side\b/g, () => corners[at++]);
}

/** `border-shape` (CSS Borders 4, 6): `none`, or one or two shapes, each
 *  with a box after it or none, left out where it is the one it would be in
 *  by default. */
function borderShape(word: string): string | null {
  if (/^none$/i.test(word)) return 'none';
  const shapes: string[] = [];
  const boxes: string[] = [];
  for (const token of splitValue(word)) {
    if (BOXES.test(token) || /^half-border-box$/i.test(token)) {
      const at = shapes.length - 1;
      if (at < 0 || boxes[at]) return null;
      boxes[at] = token.toLowerCase();
      continue;
    }
    const shape = /^shape\(/i.test(token)
      ? (parseShapeFunction(token, CHECK)?.text ?? null)
      : basicShapeOf(token);
    if (!shape || shapes.length === 2) return null;
    shapes.push(shape);
  }
  const initial =
    shapes.length === 2 ? ['border-box', 'padding-box'] : ['half-border-box'];
  return shapes.length
    ? shapes
        .map((s, i) =>
          boxes[i] && boxes[i] !== initial[i] ? `${s} ${boxes[i]}` : s,
        )
        .join(' ')
    : null;
}

/** A `column-width` (CSS Multi-column 1, 3.1): `auto`, or a length not
 *  below nought, `0` kept as `0px`. */
function columnWidth(word: string): string | null {
  if (/^auto$/i.test(word)) return 'auto';
  return lengthSpecified(word, false);
}

/** `columns` (CSS Multi-column 2, 3.3): a width and a count in either
 *  order, `auto` for either, each said once, then a `column-height` after
 *  a slash. Each `auto` is left out, the width goes first, and a height of
 *  `auto` goes too: `2 10px / auto` is `10px 2`. */
function columns(word: string): string | null {
  const slash = word.indexOf('/');
  const before = slash < 0 ? word : word.slice(0, slash);
  const words = splitValue(before.trim()).filter(Boolean);
  if (!words.length || words.length > 2) return null;
  let width: string | null = null;
  let count: string | null = null;
  for (const w of words) {
    if (/^auto$/i.test(w)) continue;
    // a count is an integer of one or more; `0` is a width
    if (/^\+?\d+$/.test(w) && Number(w) >= 1) {
      if (count !== null) return null;
      count = String(Number(w));
      continue;
    }
    const len = lengthSpecified(w, false);
    if (len === null || width !== null) return null;
    width = len;
  }
  let height = '';
  if (slash >= 0) {
    const h = word.slice(slash + 1).trim();
    if (!h) return null;
    if (!/^auto$/i.test(h)) {
      const len = lengthSpecified(h, false);
      if (len === null) return null;
      height = ` / ${len}`;
    }
  }
  const head = [width, count].filter(Boolean).join(' ') || 'auto';
  return head + height;
}

/** `column-span` (CSS Multi-column 2, 6.1): one keyword, or an integer of
 *  one or more. */
function columnSpan(word: string): string | null {
  const w = word.toLowerCase();
  if (w === 'none' || w === 'all' || w === 'auto') return w;
  return /^\+?\d+$/.test(w) && Number(w) >= 1 ? String(Number(w)) : null;
}

const BOXES =
  /^(?:margin-box|border-box|padding-box|content-box|fill-box|stroke-box|view-box)$/i;

/** `text-wrap` (CSS Text 4, 6.1): `text-wrap-mode` and `text-wrap-style`
 *  in either order, each at most once, written with what is at its
 *  initial value left out, and `wrap` where both are. */
function textWrap(word: string): string | null {
  let mode: string | null = null;
  let kind: string | null = null;
  for (const w of splitValue(word.toLowerCase())) {
    if ((w === 'wrap' || w === 'nowrap') && mode === null) mode = w;
    else if (/^(?:auto|balance|pretty|stable)$/.test(w) && kind === null) {
      kind = w;
    } else return null;
  }
  if (mode === null && kind === null) return null;
  const parts = [
    mode === 'nowrap' ? mode : null,
    kind === 'auto' ? null : kind,
  ];
  return parts.filter(Boolean).join(' ') || 'wrap';
}

/** `aspect-ratio` (CSS Sizing 4, 7.1) as `el.style` keeps it: `auto`, a
 *  `<ratio>` of both its numbers, a lone one over 1, or both, `auto`
 *  first, whichever order they were written in. */
function aspectRatio(word: string): string | null {
  const words = splitValue(word);
  let auto = false;
  const rest: string[] = [];
  for (const w of words) {
    if (/^auto$/i.test(w)) {
      if (auto) return null;
      auto = true;
    } else rest.push(w);
  }
  if (!rest.length) return auto ? 'auto' : null;
  if (auto && !/^auto$/i.test(words[0]) && !/^auto$/i.test(words.at(-1)!)) {
    return null;
  }
  const halves = rest.join(' ').split('/');
  if (halves.length > 2) return null;
  const parts = halves.map((half) => {
    const w = half.trim();
    return w.startsWith('-') ? null : numberOf(w);
  });
  if (parts.some((part) => part === null)) return null;
  const ratio = `${parts[0]} / ${parts[1] ?? '1'}`;
  return auto ? `auto ${ratio}` : ratio;
}

/** `quotes` (CSS Generated Content 3, 2.1): `none`, `auto`,
 *  `match-parent`, or strings in pairs, each written back quoted. */
function quotes(word: string): string | null {
  const lower = word.toLowerCase();
  if (lower === 'none' || lower === 'auto' || lower === 'match-parent') {
    return lower;
  }
  const out: string[] = [];
  let rest = word;
  while (rest) {
    const read = readString(rest);
    if (!read) return null;
    out.push(stringText(read.value));
    rest = rest.slice(read.end).trimStart();
  }
  return out.length && out.length % 2 === 0 ? out.join(' ') : null;
}

const INTEGER = /^[+-]?\d+$/;

/** A `<custom-ident>`, escapes and all. */
const IDENT =
  /^(?:-?(?:[a-z_]|[^\x00-\x7f]|\\[^\n])|--)(?:[\w-]|[^\x00-\x7f]|\\[^\n])*$/i;

/** What no counter is named (CSS Lists 3, 4). */
const NOT_A_COUNTER =
  /^(?:none|default|inherit|initial|unset|revert|revert-layer|revert-rule)$/i;

function counterName(word: string): boolean {
  return IDENT.test(word) && !NOT_A_COUNTER.test(word);
}

/**
 * `counter-reset`, `counter-increment` and `counter-set` (CSS Lists 3,
 * 4.2–4.4): `none`, or names each with an integer or a math function
 * coming to a number, which serializes with the default it stands for
 * where none is written, `1` for an increment and `0` for the other two.
 * Only `counter-reset` takes `reversed()`, whose number is left out where
 * none is written, since it counts down from the items.
 */
function counters(fallback: string, reversed: boolean) {
  return (word: string): string | null => {
    if (word.toLowerCase() === 'none') return 'none';
    const words = splitValue(word);
    const out: string[] = [];
    for (let i = 0; i < words.length; i += 1) {
      let name = words[i];
      const rev = /^reversed\((.*)\)$/is.exec(name);
      if (rev) {
        const inner = rev[1].trim();
        if (!reversed || !counterName(inner)) return null;
        name = `reversed(${inner})`;
      } else if (!counterName(name)) {
        return null;
      }
      const next = words[i + 1];
      if (next !== undefined && INTEGER.test(next)) {
        out.push(`${name} ${numberText(next)}`);
        i += 1;
      } else if (
        next !== undefined &&
        MATH.test(next) &&
        !/^reversed\(/i.test(next)
      ) {
        if (mathNumber(next) === null) return null;
        out.push(`${name} ${next}`);
        i += 1;
      } else {
        out.push(rev ? name : `${name} ${fallback}`);
      }
    }
    return out.length ? out.join(' ') : null;
  };
}

/** The properties read here, by name. */
export const GRAMMARS: Readonly<
  Record<string, (word: string) => string | null | undefined>
> = {
  'font-variation-settings': fontVariationSettings,
  // a `<position>` of CSS Values 4, which has no three-value form
  'object-position': (word) => positionSpecified(splitValue(word), false, true),
  'object-fit': objectFit,
  'aspect-ratio': aspectRatio,
  'font-synthesis': fontSynthesis,
  'font-style': fontStyle,
  'text-decoration-line': textDecorationLine,
  'text-decoration': textDecoration,
  'text-overflow': textOverflow,
  'vertical-align': verticalAlign,
  'alignment-baseline': oneOf(...ALIGNMENT_BASELINES),
  'baseline-shift': (word) =>
    word.toLowerCase() === 'baseline' || SHIFTS.has(word.toLowerCase())
      ? word.toLowerCase()
      : splitValue(word).length === 1
        ? lengthPercentage(word)
        : null,
  display,
  opacity,
  'image-orientation': imageOrientation,
  'caret-color': caretColor,
  'initial-letter': initialLetter,
  'baseline-source': oneOf('auto', 'first', 'last'),
  'wrap-inside': oneOf('auto', 'avoid'),
  'text-group-align': oneOf('none', 'start', 'end', 'left', 'right', 'center'),
  'hanging-punctuation': hangingPunctuation,
  'block-ellipsis': blockEllipsis,
  'scroll-marker-group': scrollMarkerGroup,
  'scroll-target-group': oneOf('none', 'auto'),
  'max-lines': maxLines,
  'border-shape': borderShape,
  continue: oneOf('normal', 'discard', 'collapse', '-webkit-legacy'),
  'word-break': oneOf(
    'normal',
    'keep-all',
    'break-all',
    'break-word',
    'manual',
    'auto-phrase',
  ),
  'text-align': oneOf(
    'start',
    'end',
    'left',
    'right',
    'center',
    'justify',
    'match-parent',
    'justify-all',
    '-webkit-left',
    '-webkit-right',
    '-webkit-center',
  ),
  'text-wrap': textWrap,
  'column-width': columnWidth,
  columns,
  'column-span': columnSpan,
  quotes,
  'counter-reset': counters('0', true),
  'counter-increment': counters('1', false),
  'counter-set': counters('0', false),
};
