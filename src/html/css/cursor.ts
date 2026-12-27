// `cursor` (CSS UI 4, 5.1): images to try, each a `url()`, an
// `image-set()` or a `light-dark()` of two, with its hot spot after it, and
// the keyword they fall back on, which is not optional. Read once here, for
// what `el.style` keeps and for the cascade.
import { parseNumber, splitCommas, splitValue } from './values.js';
import { mathNumber } from './math.js';

/** The cursors CSS UI 4 names (5.1), and the prefixed ones Chrome takes. */
const CURSORS = new Set([
  'auto',
  'default',
  'none',
  'context-menu',
  'help',
  'pointer',
  'progress',
  'wait',
  'cell',
  'crosshair',
  'text',
  'vertical-text',
  'alias',
  'copy',
  'move',
  'no-drop',
  'not-allowed',
  'grab',
  'grabbing',
  'e-resize',
  'n-resize',
  'ne-resize',
  'nw-resize',
  's-resize',
  'se-resize',
  'sw-resize',
  'w-resize',
  'ew-resize',
  'ns-resize',
  'nesw-resize',
  'nwse-resize',
  'col-resize',
  'row-resize',
  'all-scroll',
  'zoom-in',
  'zoom-out',
  '-webkit-grab',
  '-webkit-grabbing',
  '-webkit-zoom-in',
  '-webkit-zoom-out',
]);

/** One of a `cursor`'s images: its text, and its hot spot's two numbers as
 *  written, or none. */
export interface CursorImage {
  image: string;
  spot: readonly [string, string] | null;
}

/** An image a cursor takes, which is no gradient, in an `image-set()` or a
 *  `light-dark()` as much as alone. */
function takesImage(text: string): boolean {
  const open = text.indexOf('(');
  if (open <= 0 || !text.endsWith(')')) return false;
  const name = text.slice(0, open).toLowerCase();
  if (name === 'url' || name === 'src') return true;
  const args = splitCommas(text.slice(open + 1, -1)).map((a) => a.trim());
  if (name === 'light-dark') return args.length === 2 && args.every(takesImage);
  if (name !== 'image-set' && name !== '-webkit-image-set') return false;
  return args.every((option) => {
    const first = splitValue(option)[0] ?? '';
    return /^["']/.test(first) || takesImage(first);
  });
}

/** A `cursor` read by its grammar, or null where it is none: Acid3's
 *  `cursor: bogus`, a list with no keyword at its end. */
export function parseCursor(
  value: string,
): { images: CursorImage[]; keyword: string } | null {
  const items = splitCommas(value).map((item) => item.trim());
  const keyword = items.pop()?.toLowerCase();
  if (!keyword || !CURSORS.has(keyword)) return null;
  const images: CursorImage[] = [];
  for (const item of items) {
    const [image, x, y, ...more] = splitValue(item).filter(Boolean);
    if (!image || more.length || !takesImage(image)) return null;
    if (x === undefined) {
      images.push({ image, spot: null });
      continue;
    }
    if (y === undefined || !isNumber(x) || !isNumber(y)) return null;
    images.push({ image, spot: [x, y] });
  }
  return { images, keyword };
}

/** Whether a hot spot's word is a number, or a calculation that may be one:
 *  a length in it is the element's to know. */
function isNumber(word: string): boolean {
  if (parseNumber(word) !== null) return true;
  // `mathNumber` says nothing of what is no function at all: `1px`
  return /^[-a-z]+\(/i.test(word) && mathNumber(word) !== null;
}

/** A `cursor` as `el.style` keeps it, its images as `background-image`'s
 *  are and its calculations simplified; null where it is none. */
export function cursorSpecified(
  value: string,
  specify: (prop: string, value: string) => string | null | undefined,
): string | null {
  const read = parseCursor(value);
  if (!read) return null;
  const image = (text: string): string => {
    const args = /^light-dark\((.*)\)$/is.exec(text)?.[1];
    if (args === undefined) return specify('background-image', text) ?? text;
    return `light-dark(${splitCommas(args)
      .map((a) => image(a.trim()))
      .join(', ')})`;
  };
  const number = (word: string): string => {
    const n = /\(/.test(word) ? null : parseNumber(word);
    return n === null ? (mathNumber(word) ?? word) : String(n);
  };
  return [
    ...read.images.map(({ image: text, spot }) =>
      [image(text), ...(spot ?? []).map(number)].join(' '),
    ),
    read.keyword,
  ].join(', ');
}
