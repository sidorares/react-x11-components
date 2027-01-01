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
  lengthSpecified,
  lineOf,
  lineText,
  styleSpecified,
  widthSpecified,
} from './borders-specified.js';
import { repeatCount } from './gap-rule.js';
import { splitCommas, splitValue } from './values.js';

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
    } else {
      const times = repeatCount(word);
      if (times === null) return null;
      count = times;
    }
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

/** An end of a rule moved along its gap (3.3): a length, a percentage or
 *  `overlap-join`; null for none. */
function insetSpecified(token: string): string | null {
  const t = token.trim();
  if (/^overlap-join$/i.test(t)) return 'overlap-join';
  if (!/^-[\d.]/.test(t)) return lengthSpecified(t, true);
  const v = lengthSpecified(t.slice(1), true);
  return v && (parseFloat(v) ? `-${v}` : v);
}

/** The ends each `-inset` property sets, of `INSET_ENDS`. */
const INSET_ENDS = ['cap-start', 'cap-end', 'junction-start', 'junction-end'];
const INSET_SETS: Record<string, readonly number[]> = {
  '': [0, 1, 2, 3],
  '-cap': [0, 1],
  '-junction': [2, 3],
  '-start': [0, 2],
  '-end': [1, 3],
  '-cap-start': [0],
  '-cap-end': [1],
  '-junction-start': [2],
  '-junction-end': [3],
};
const INSET =
  /^(column-|row-)?rule-inset((?:-cap|-junction)?(?:-start|-end)?)$/;
const WORD = /^(column-|row-)?rule-(break|visibility-items)$/;
const WORDS: Record<string, readonly string[]> = {
  break: ['none', 'normal', 'intersection'],
  'visibility-items': ['normal', 'all', 'around', 'between'],
};

/** What an `-inset` property sets each of its ends to; null for no value
 *  of it: one or two values, and for `-inset` itself two such pairs, the
 *  caps' and after a slash the junctions', which are the caps' where left
 *  out. */
function insetValues(part: string, value: string): string[] | null {
  const pair = (text: string): string[] | null => {
    const values = splitValue(text.trim()).map(insetSpecified);
    if (!values.length || values.length > 2 || values.includes(null)) {
      return null;
    }
    const [start, end = start] = values as string[];
    return [start, end];
  };
  if (part === '') {
    const halves = value.split('/');
    if (halves.length > 2) return null;
    const cap = pair(halves[0]);
    const junction = halves.length > 1 ? pair(halves[1]) : cap;
    return cap && junction && [...cap, ...junction];
  }
  if (part === '-cap' || part === '-junction') return pair(value);
  const one = insetSpecified(value);
  return one === null ? null : INSET_SETS[part].map(() => one);
}

/** An `-inset` property read from its ends' values, '' where it cannot say
 *  them. */
function insetText(part: string, values: readonly string[]): string {
  const same = values.every((v) => v === values[0]);
  if (same) return values[0];
  if (part === '') {
    return `${values[0]} ${values[1]} / ${values[2]} ${values[3]}`;
  }
  return part === '-cap' || part === '-junction' ? values.join(' ') : '';
}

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
  const inset = INSET.exec(name);
  if (inset) {
    const values = insetValues(inset[2], value);
    return values && insetText(inset[2], values);
  }
  const word = WORD.exec(name);
  if (word) {
    const v = value.toLowerCase();
    // the name an earlier draft gave `normal`
    if (word[2] === 'break' && v === 'spanning-item') return 'normal';
    return WORDS[word[2]].includes(v) ? v : null;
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
  const inset = INSET.exec(name);
  if (inset) {
    const ends = INSET_SETS[inset[2]];
    if (inset[1] && ends.length === 1) return null;
    const values = insetValues(inset[2], value);
    return (inset[1] ? [inset[1]] : ['column-', 'row-']).flatMap((side) =>
      ends.map(
        (end, i) =>
          [`${side}rule-inset-${INSET_ENDS[end]}`, values?.[i] ?? value] as [
            string,
            string,
          ],
      ),
    );
  }
  const word = WORD.exec(name);
  if (word) {
    if (word[1]) return null;
    return [
      [`column-rule-${word[2]}`, value],
      [`row-rule-${word[2]}`, value],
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
  const inset = INSET.exec(name);
  if (inset) {
    const ends = INSET_SETS[inset[2]];
    if (inset[1] && ends.length === 1) return null;
    const [column, row] = (inset[1] ? [inset[1]] : ['column-', 'row-']).map(
      (side) => {
        const values = ends.map((end) =>
          longhand(`${side}rule-inset-${INSET_ENDS[end]}`),
        );
        return values.includes(null)
          ? ''
          : insetText(inset[2], values as string[]);
      },
    );
    return row === undefined || row === column ? column : '';
  }
  const word = WORD.exec(name);
  if (word) {
    if (word[1]) return null;
    const a = longhand(`column-rule-${word[2]}`);
    return a === null || a !== longhand(`row-rule-${word[2]}`) ? '' : a;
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

const AXES = ['column-', 'row-'];
/** The ends of a rule's inset, by longhand: the axis and its slot of
 *  `GapRule.inset`. */
export const RULE_INSET_LONGHANDS: readonly (readonly [
  string,
  0 | 1,
  number,
])[] = AXES.flatMap((side, axis) =>
  INSET_ENDS.map(
    (end, slot) => [`${side}rule-inset-${end}`, axis as 0 | 1, slot] as const,
  ),
);
/** Every gap rule property that is a shorthand of others. */
export const GAP_RULE_SHORTHANDS: readonly string[] = [
  ...['', ...AXES].map((side) => `${side}rule`),
  'rule-width',
  'rule-style',
  'rule-color',
  'rule-break',
  'rule-visibility-items',
  ...['', ...AXES].flatMap((side) =>
    Object.keys(INSET_SETS)
      .filter((part) => !side || INSET_SETS[part].length > 1)
      .map((part) => `${side}rule-inset${part}`),
  ),
];
