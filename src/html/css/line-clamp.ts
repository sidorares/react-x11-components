/**
 * `line-clamp` and `-webkit-line-clamp` as CSSOM reads and writes them: the
 * shorthands of `max-lines`, `block-ellipsis` and `continue` (CSS Overflow
 * 4, 5.1). Kept as written beside its longhands, one a script set after them
 * was still under them: `el.style.webkitLineClamp = 'none'` left a block
 * clamped.
 */
import { collapsed } from './background-shorthand.js';
import { splitValue } from './values.js';
import { readBlockEllipsis } from './style.js';

const LONGHANDS = ['max-lines', 'block-ellipsis', 'continue'] as const;

const WIDE = /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/i;

/** A shorthand's longhands, each as it is written back; null where the
 *  value is none, and undefined for another property. */
export function clampLonghands(
  name: string,
  value: string,
): [string, string][] | null | undefined {
  if (name !== 'line-clamp' && name !== '-webkit-line-clamp') return undefined;
  const v = value.trim();
  const said = (lines: string, ellipsis: string, goesOn: string) => {
    const values = [lines, ellipsis, goesOn];
    return LONGHANDS.map((longhand, i): [string, string] => [
      longhand,
      values[i],
    ]);
  };
  if (WIDE.test(v)) return said(v, v, v);
  if (v.toLowerCase() === 'none') return said('auto', 'no-ellipsis', 'normal');
  if (name === '-webkit-line-clamp') {
    return /^\d+$/.test(v) && Number(v) >= 1
      ? said(String(Number(v)), 'ellipsis', '-webkit-legacy')
      : null;
  }
  let lines = '';
  let auto = false;
  let ellipsis = '';
  let legacy = false;
  for (const part of splitValue(v)) {
    const word = part.toLowerCase();
    if (/^\d+$/.test(word) && !lines && Number(word) >= 1) {
      lines = String(Number(word));
    } else if (word === 'auto' && !auto) auto = true;
    else if (word === '-webkit-legacy' && !legacy) legacy = true;
    else if (!ellipsis && word !== 'auto') {
      const read = readBlockEllipsis(part);
      if (!read) return null;
      ellipsis = read.text;
    } else return null;
  }
  if (!lines && !auto && !ellipsis) return null;
  return said(
    lines ? (auto ? `${lines} auto` : lines) : 'auto',
    ellipsis || 'ellipsis',
    legacy ? '-webkit-legacy' : 'collapse',
  );
}

/** A shorthand from its longhands, '' where it cannot say them, and null
 *  for another property. */
export function clampComposed(
  name: string,
  longhand: (name: string) => string | null,
): string | null {
  if (name !== 'line-clamp' && name !== '-webkit-line-clamp') return null;
  const values = LONGHANDS.map(longhand);
  if (values.some((v) => v === null || /var\(/i.test(v))) return '';
  const [lines, ellipsis, goesOn] = values as string[];
  if ([lines, ellipsis, goesOn].some((v) => WIDE.test(v))) {
    return lines === ellipsis && ellipsis === goesOn ? lines : '';
  }
  if (goesOn === 'normal') {
    return lines === 'auto' && ellipsis === 'no-ellipsis' ? 'none' : '';
  }
  const legacy = goesOn === '-webkit-legacy';
  if (name === '-webkit-line-clamp') {
    return legacy && ellipsis === 'ellipsis' && /^\d+$/.test(lines)
      ? lines
      : '';
  }
  if (!legacy && goesOn !== 'collapse') return '';
  const parts = [lines];
  if (ellipsis !== 'ellipsis') parts.push(ellipsis);
  if (legacy) parts.push('-webkit-legacy');
  return parts.join(' ');
}

/** A block's declarations with the longhands written as the shorthand that
 *  says them, as `cssText` writes them (CSSOM 6.7.2): the prefixed one
 *  where it can, which is the one pages set. */
export function collapseClamps<
  D extends { prop: string; value: string; important: boolean },
>(
  declarations: readonly D[],
): readonly (D | { prop: string; value: string; important: boolean })[] {
  if (!declarations.some((d) => d.prop === 'block-ellipsis')) {
    return declarations;
  }
  // a `none` is `line-clamp`'s, which is the one property's name
  const none = declarations.some(
    (d) => d.prop === 'continue' && d.value === 'normal',
  );
  const names = ['-webkit-line-clamp', 'line-clamp'];
  for (const prop of none ? names.reverse() : names) {
    const out = collapsed(
      declarations,
      prop,
      LONGHANDS,
      (longhand) => clampComposed(prop, longhand) ?? '',
    );
    if (out !== declarations) return out;
  }
  return declarations;
}
