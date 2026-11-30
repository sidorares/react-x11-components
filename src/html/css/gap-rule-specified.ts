// A gap's rule as `el.style` keeps it (CSS Gap Decorations 1, 4; CSS
// Multi-column 1, 4): `column-rule-width`, `-style` and `-color`, their
// `row-` kin and `rule-*` over both, each a comma-separated list of values
// with `repeat(n, …)` and one `repeat(auto, …)` in it, in its canonical
// form, or none for what is no value of it; and the shorthands `column-rule`,
// `row-rule` and `rule`, a list of `<line-width> || <line-style> ||
// <line-color>`, set as their longhands' lists of the same shape and read
// back from them where those have one shape.
import {
  colorSpecified,
  lineOf,
  lineText,
  styleSpecified,
  widthSpecified,
} from './borders-specified.js';
import { splitCommas } from './values.js';

/** An entry of a list: a value, or a repeat of some. */
type Entry<T> = { count: null; one: T } | { count: number | 'auto'; of: T[] };

const REPEAT = /^repeat\(\s*([^,]*?)\s*,([\s\S]*)\)$/i;

/** A list's entries, each read by `item`; null where an entry is none, a
 *  repeat's count is no integer of one or more, or there are two auto
 *  repeats (4.1). */
function entriesOf<T>(
  value: string,
  item: (text: string) => T | null,
): Entry<T>[] | null {
  const out: Entry<T>[] = [];
  let autos = 0;
  for (const part of splitCommas(value.trim())) {
    const text = part.trim();
    if (!text) return null;
    const repeat = REPEAT.exec(text);
    if (!repeat) {
      if (/^repeat\(/i.test(text)) return null;
      const one = item(text);
      if (one === null) return null;
      out.push({ count: null, one });
      continue;
    }
    const word = repeat[1].toLowerCase();
    let count: number | 'auto';
    if (word === 'auto') {
      autos += 1;
      if (autos > 1) return null;
      count = 'auto';
    } else if (/^\+?\d+$/.test(word) && Number(word) >= 1) {
      count = Number(word);
    } else return null;
    const of: T[] = [];
    for (const inner of splitCommas(repeat[2])) {
      const t = inner.trim();
      if (!t || /^repeat\(/i.test(t)) return null;
      const v = item(t);
      if (v === null) return null;
      of.push(v);
    }
    if (!of.length) return null;
    out.push({ count, of });
  }
  return out.length ? out : null;
}

/** A list as it serializes, each value by `text`. */
function listText<T>(entries: Entry<T>[], text: (v: T) => string): string {
  return entries
    .map((e) =>
      e.count === null
        ? text(e.one)
        : `repeat(${e.count}, ${e.of.map(text).join(', ')})`,
    )
    .join(', ');
}

type Line = [string, string, string];

/** Which part of a rule a longhand's name is: its width, style or colour. */
const PART = /^(column-|row-)?rule-(width|style|color)$/;
const SHORTHAND = /^(column-|row-)?rule$/;

const ITEMS: Record<string, (t: string) => string | null> = {
  width: widthSpecified,
  style: styleSpecified,
  color: colorSpecified,
};

/** A gap rule property as `el.style` keeps it; undefined for a name this
 *  is not. CSS-wide keywords are left to the caller. */
export function gapRuleSpecified(
  name: string,
  value: string,
): string | null | undefined {
  const part = PART.exec(name);
  if (part) {
    const entries = entriesOf(value, ITEMS[part[2]]);
    return entries && listText(entries, (v) => v);
  }
  if (!SHORTHAND.test(name)) return undefined;
  const entries = entriesOf(value, lineOf);
  return entries && listText(entries, lineText);
}

/** The longhands a gap rule shorthand sets from its canonical value:
 *  `rule-*` and `rule` each of the column's and the row's. Null for a name
 *  that is none. */
export function gapRuleLonghands(
  name: string,
  value: string,
): [string, string][] | null {
  const part = PART.exec(name);
  if (part) {
    if (part[1]) return null;
    return [
      [`column-rule-${part[2]}`, value],
      [`row-rule-${part[2]}`, value],
    ];
  }
  const short = SHORTHAND.exec(name);
  if (!short) return null;
  const sides = short[1] ? [short[1]] : ['column-', 'row-'];
  const entries = entriesOf(value, lineOf);
  const text = (i: number): string =>
    entries ? listText(entries, (l: Line) => l[i]) : value;
  return sides.flatMap((side) =>
    (['width', 'style', 'color'] as const).map(
      (p, i) => [`${side}rule-${p}`, text(i)] as [string, string],
    ),
  );
}

/** A gap rule shorthand read back from its longhands, '' where they do not
 *  make one — lists of other shapes, or a column's and a row's that
 *  differ; null for a name that is none. */
export function gapRuleComposed(
  name: string,
  longhand: (name: string) => string | null,
): string | null {
  const part = PART.exec(name);
  if (part) {
    if (part[1]) return null;
    const a = longhand(`column-rule-${part[2]}`);
    const b = longhand(`row-rule-${part[2]}`);
    return a === null || a !== b ? '' : a;
  }
  const short = SHORTHAND.exec(name);
  if (!short) return null;
  const side = (prefix: string): string => {
    const lists = (['width', 'style', 'color'] as const).map((p) => {
      const v = longhand(`${prefix}rule-${p}`);
      return v === null ? null : entriesOf(v, ITEMS[p]);
    });
    if (lists.some((l) => l === null)) return '';
    const [w, s, c] = lists as Entry<string>[][];
    if (s.length !== w.length || c.length !== w.length) return '';
    const zipped: Entry<Line>[] = [];
    for (let i = 0; i < w.length; i += 1) {
      const [x, y, z] = [w[i], s[i], c[i]];
      if (x.count === null || y.count === null || z.count === null) {
        if (x.count !== null || y.count !== null || z.count !== null) {
          return '';
        }
        zipped.push({ count: null, one: [x.one, y.one, z.one] });
        continue;
      }
      if (
        x.count !== y.count ||
        x.count !== z.count ||
        x.of.length !== y.of.length ||
        x.of.length !== z.of.length
      ) {
        return '';
      }
      zipped.push({
        count: x.count,
        of: x.of.map((v, k) => [v, y.of[k], z.of[k]] as Line),
      });
    }
    return listText(zipped, lineText);
  };
  if (short[1]) return side(short[1]);
  const column = side('column-');
  return column && column === side('row-') ? column : '';
}
