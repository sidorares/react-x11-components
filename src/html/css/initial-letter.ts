// `initial-letter` (CSS Inline 3, 7): a drop cap, a `::first-letter` as tall
// as several lines, which the lines beside it go around.
import type { ComputedStyle } from './style.js';

/** An `initial-letter` that is not `normal`. */
export interface InitialLetter {
  /** How many lines tall its capitals are. */
  size: number;
  /** Which line its baseline is on, counted from 1. */
  sink: number;
}

/** Whether any letter was ever made one, which a layout asks first. */
export const initialLetters = { any: false };

/** A style's `initial-letter`, null for `normal`. A size alone, and `drop`,
 *  sink it as many whole lines as it is tall, and `raise` by none. */
export function initialLetterOf(style: ComputedStyle): InitialLetter | null {
  const value = style.passive['initial-letter'];
  if (!value || value === 'normal') return null;
  const words = value.split(' ');
  const sizeAt = words.findIndex((word) => word !== 'drop' && word !== 'raise');
  const size = Number(words[sizeAt]);
  if (!(size >= 1)) return null;
  const how = words.find((_, i) => i !== sizeAt);
  const sink =
    how === 'raise'
      ? 1
      : how && how !== 'drop'
        ? Number(how)
        : Math.floor(size);
  return { size, sink: Math.max(1, sink) };
}
