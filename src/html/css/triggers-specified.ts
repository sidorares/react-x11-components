// The trigger properties as `el.style` keeps them (CSS Animation Triggers
// 1): `timeline-trigger` and its longhands, `animation-trigger` and
// `trigger-scope`, each refused where it is no value of the property and
// otherwise kept in the canonical form Chromium writes — a range's end left
// out where leaving it out means it, `0` as `0px`, a math function's terms
// in their order — and the shorthands expanded and read back from their
// longhands. What they compute to is `computed.ts`'s.

import { specifiedMath } from './math.js';
import { splitCommas, splitValue } from './values.js';

const CSS_WIDE = /^(?:inherit|initial|unset|revert|revert-layer|revert-rule)$/i;
const DASHED = /^--(?:[\w\u0080-￿-]|\\.)+$/;
const RANGE_NAME =
  /^(?:cover|contain|entry|exit|entry-crossing|exit-crossing)$/i;
const AXIS = /^(?:block|inline|x|y)$/i;
const LENGTH_UNIT =
  /^(?:px|em|rem|ex|rex|ch|rch|ic|ric|cap|rcap|lh|rlh|vw|vh|vi|vb|vmin|vmax|svw|svh|svi|svb|svmin|svmax|lvw|lvh|lvi|lvb|lvmin|lvmax|dvw|dvh|dvi|dvb|dvmin|dvmax|cqw|cqh|cqi|cqb|cqmin|cqmax|cm|mm|q|in|pt|pc)$/i;

/** The longhands of each shorthand, in the order a value is read back. */
const ACTIVATION = [
  'timeline-trigger-activation-range-start',
  'timeline-trigger-activation-range-end',
];
const ACTIVE = [
  'timeline-trigger-active-range-start',
  'timeline-trigger-active-range-end',
];
const LONGHANDS: Record<string, readonly string[]> = {
  'timeline-trigger': [
    'timeline-trigger-name',
    'timeline-trigger-source',
    ...ACTIVATION,
    ...ACTIVE,
  ],
  'timeline-trigger-activation-range': ACTIVATION,
  'timeline-trigger-active-range': ACTIVE,
};

/** A length or a percentage as it is kept: `0` as `0px`, a math
 *  function's terms in their order; null for anything else. */
function offsetText(word: string): string | null {
  if (word === '0') return '0px';
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|[a-z]+)$/i.exec(word);
  if (m)
    return m[2] === '%' || LENGTH_UNIT.test(m[2])
      ? m[1] + m[2].toLowerCase()
      : null;
  if (!/^[a-z-]+\(/i.test(word)) return null;
  const math = specifiedMath('left', word);
  if (typeof math !== 'string') return null;
  // one that comes to a percentage alone is that percentage, as Chromium
  // keeps a range's offset
  const pct = /^calc\(([+-]?[\d.e+-]+%)\)$/i.exec(math);
  return pct ? pct[1] : math;
}

/** One end of a range, read from `words` at `at`: its text with its
 *  offset left in, whether it is a range's name, and where the next one
 *  starts; null where none is there. `auto` only where `auto` is taken. */
interface EdgeRead {
  name: string | null;
  offset: string | null;
  keyword: 'normal' | 'auto' | null;
  next: number;
}
function readEdge(
  words: readonly string[],
  at: number,
  auto: boolean,
): EdgeRead | null {
  const w = words[at];
  if (w === undefined) return null;
  const lower = w.toLowerCase();
  if (lower === 'normal') {
    return { name: null, offset: null, keyword: 'normal', next: at + 1 };
  }
  if (auto && lower === 'auto') {
    return { name: null, offset: null, keyword: 'auto', next: at + 1 };
  }
  if (RANGE_NAME.test(w)) {
    const after = words[at + 1];
    const offset = after === undefined ? null : offsetText(after);
    return {
      name: lower,
      offset,
      keyword: null,
      next: at + (offset === null ? 1 : 2),
    };
  }
  const offset = offsetText(w);
  if (offset === null) return null;
  return { name: null, offset, keyword: null, next: at + 1 };
}

/** An end as it is kept: a name's offset left out where it is the one the
 *  name alone means, 0% at a start and 100% at an end. */
function edgeText(e: EdgeRead, end: boolean): string {
  if (e.keyword) return e.keyword;
  if (e.name === null) return e.offset!;
  return e.offset === null || e.offset === (end ? '100%' : '0%')
    ? e.name
    : `${e.name} ${e.offset}`;
}

/** A range's two ends as kept, from one item of a range shorthand: where
 *  there is no end, the end of the start's range, or `normal` — `auto` on
 *  an active range. Null for anything else. `auto` at a start is an active
 *  range's alone. */
function rangeItem(item: string, active: boolean): [string, string] | null {
  const words = splitValue(item.trim()).filter(Boolean);
  const start = readEdge(words, 0, active);
  if (!start) return null;
  if (start.next === words.length) {
    const end = start.name !== null ? start.name : active ? 'auto' : 'normal';
    return [edgeText(start, false), end];
  }
  const end = readEdge(words, start.next, active);
  if (!end || end.next !== words.length) return null;
  return [edgeText(start, false), edgeText(end, true)];
}

/** A range from its kept ends, the end left out where leaving it out
 *  means it (`rangeItem`). */
function rangeText(start: string, end: string, active: boolean): string {
  const name = start.split(' ')[0];
  const named = RANGE_NAME.test(name) ? name : null;
  const implied = named ?? (active ? 'auto' : 'normal');
  return end === implied || (active && end === 'auto')
    ? start
    : `${start} ${end}`;
}

/** A list of one end: each item `normal`, an offset, or a name and an
 *  offset — or, on an active range, `auto`. */
function edgesText(
  value: string,
  end: boolean,
  active: boolean,
): string | null {
  const out: string[] = [];
  for (const item of splitCommas(value)) {
    const words = splitValue(item.trim()).filter(Boolean);
    const e = readEdge(words, 0, active);
    if (!e || e.next !== words.length) return null;
    out.push(edgeText(e, end));
  }
  return out.join(', ');
}

/** A source as `animation-timeline` takes one: `auto`, `none`, a name, or
 *  `scroll()` or `view()` with their defaults left out. */
function sourceText(word: string): string | null {
  const lower = word.toLowerCase();
  if (lower === 'auto' || lower === 'none') return lower;
  if (DASHED.test(word)) return word;
  const fn = /^(scroll|view)\(([\s\S]*)\)$/i.exec(word);
  if (!fn) return null;
  const words = splitValue(fn[2].trim()).filter(Boolean);
  if (fn[1].toLowerCase() === 'scroll') {
    let scroller: string | null = null;
    let axis: string | null = null;
    for (const w of words) {
      const l = w.toLowerCase();
      if (/^(?:root|nearest|self)$/.test(l) && scroller === null) scroller = l;
      else if (AXIS.test(l) && axis === null) axis = l;
      else return null;
    }
    const parts: string[] = [];
    if (scroller && scroller !== 'nearest') parts.push(scroller);
    if (axis && axis !== 'block') parts.push(axis);
    return `scroll(${parts.join(' ')})`;
  }
  let axis: string | null = null;
  if (words.length && AXIS.test(words[0])) axis = words.shift()!.toLowerCase();
  else if (words.length && AXIS.test(words[words.length - 1])) {
    axis = words.pop()!.toLowerCase();
  }
  if (words.length > 2) return null;
  const inset: string[] = [];
  for (const w of words) {
    const text = w.toLowerCase() === 'auto' ? 'auto' : offsetText(w);
    if (text === null) return null;
    inset.push(text);
  }
  if (inset.length === 2 && inset[0] === inset[1]) inset.pop();
  if (inset.length === 1 && inset[0] === 'auto') inset.pop();
  const parts: string[] = [];
  if (axis && axis !== 'block') parts.push(axis);
  parts.push(...inset);
  return `view(${parts.join(' ')})`;
}

/** Each item of a comma list through `item`, or null where one is none. */
function listOf(
  value: string,
  item: (text: string) => string | null,
): string | null {
  const out: string[] = [];
  for (const part of splitCommas(value)) {
    const text = item(part.trim());
    if (text === null) return null;
    out.push(text);
  }
  return out.join(', ');
}

/** One `timeline-trigger` item's longhands: a name, a source, an
 *  activation range and after a `/` an active range, each but the name
 *  optional. Null for anything else. */
function triggerItem(item: string): string[] | null {
  const halves = item.split('/');
  if (halves.length > 2) return null;
  const words = splitValue(halves[0].trim()).filter(Boolean);
  // a name, or none, which defines no trigger
  const name = words.length && DASHED.test(words[0]) ? words.shift()! : 'none';
  let source = 'auto';
  if (words.length) {
    const read = sourceText(words[0]);
    if (read !== null) {
      source = read;
      words.shift();
    }
  }
  let activation: [string, string] = ['normal', 'normal'];
  if (words.length) {
    const read = rangeItem(words.join(' '), false);
    if (!read) return null;
    activation = read;
  }
  let active: [string, string] = ['auto', 'auto'];
  if (halves.length === 2) {
    if (!halves[1].trim()) return null;
    const read = rangeItem(halves[1], true);
    if (!read) return null;
    active = read;
  }
  return [name, source, ...activation, ...active];
}

/** A `timeline-trigger` item from its longhands' values, the parts that
 *  are their initial values left out. */
function triggerItemText(parts: readonly string[]): string {
  const [name, source, a, b, c, d] = parts;
  const words = name === 'none' ? [] : [name];
  if (source !== 'auto' || !words.length) words.push(source);
  if (!(a === 'normal' && b === 'normal')) words.push(rangeText(a, b, false));
  if (!(c === 'auto' && d === 'auto')) words.push('/', rangeText(c, d, true));
  return words.join(' ');
}

/** What `el.style` keeps for a trigger property: its canonical value, null
 *  where it is none, and undefined for a property that is none of these or
 *  a value every property takes. */
export function triggerSpecified(
  name: string,
  value: string,
): string | null | undefined {
  const word = value.trim();
  if (CSS_WIDE.test(word)) return undefined;
  switch (name) {
    case 'timeline-trigger-name':
      return listOf(word, (item) =>
        /^none$/i.test(item) ? 'none' : DASHED.test(item) ? item : null,
      );
    case 'timeline-trigger-source':
      return listOf(word, sourceText);
    case 'timeline-trigger-activation-range-start':
    case 'timeline-trigger-activation-range-end':
    case 'timeline-trigger-active-range-start':
    case 'timeline-trigger-active-range-end':
      return edgesText(
        word,
        name.endsWith('-end'),
        name.startsWith('timeline-trigger-active-'),
      );
    case 'timeline-trigger-activation-range':
    case 'timeline-trigger-active-range': {
      const active = name === 'timeline-trigger-active-range';
      return listOf(word, (item) => {
        const range = rangeItem(item, active);
        return range && rangeText(range[0], range[1], active);
      });
    }
    case 'timeline-trigger':
      if (/^none$/i.test(word)) return 'none';
      return listOf(word, (item) => {
        const parts = triggerItem(item);
        return parts && triggerItemText(parts);
      });
    case 'trigger-scope': {
      const lower = word.toLowerCase();
      if (lower === 'none' || lower === 'all') return lower;
      return listOf(word, (item) => (DASHED.test(item) ? item : null));
    }
    case 'animation-trigger':
      // `none`, or one trigger and an action or two (csswg-drafts#12399)
      return listOf(word, (item) => {
        const words = splitValue(item).filter(Boolean);
        if (words.length === 1 && /^none$/i.test(words[0])) return 'none';
        if (words.length < 2 || words.length > 3 || !DASHED.test(words[0])) {
          return null;
        }
        const actions = words.slice(1).map((w) => w.toLowerCase());
        return actions.every((a) =>
          /^(?:none|play|play-forwards|play-backwards|play-once|pause|reset|replay)$/.test(
            a,
          ),
        )
          ? [words[0], ...actions].join(' ')
          : null;
      });
  }
  return undefined;
}

/** A trigger shorthand's longhands and their values; null for what is no
 *  such shorthand, or no value of it. */
export function triggerLonghands(
  name: string,
  value: string,
): [string, string][] | null {
  const longhands = LONGHANDS[name];
  if (!longhands) return null;
  const word = value.trim();
  const lists: string[][] = longhands.map(() => []);
  if (name === 'timeline-trigger') {
    if (/^none$/i.test(word)) {
      return longhands.map((l, i) => [
        l,
        ['none', 'auto', 'normal', 'normal', 'auto', 'auto'][i],
      ]);
    }
    for (const item of splitCommas(word)) {
      const parts = triggerItem(item);
      if (!parts) return null;
      parts.forEach((p, i) => lists[i].push(p));
    }
  } else {
    const active = name === 'timeline-trigger-active-range';
    if (/^none$/i.test(word)) {
      return longhands.map((l) => [l, active ? 'auto' : 'normal']);
    }
    for (const item of splitCommas(word)) {
      const range = rangeItem(item, active);
      if (!range) return null;
      lists[0].push(range[0]);
      lists[1].push(range[1]);
    }
  }
  return longhands.map((l, i) => [l, lists[i].join(', ')]);
}

/** A trigger shorthand read back from its longhands: '' where their lists
 *  are not of one length; null for what is no such shorthand. */
export function triggerComposed(
  name: string,
  longhand: (name: string) => string | null,
): string | null {
  const longhands = LONGHANDS[name];
  if (!longhands) return null;
  const lists: string[][] = [];
  for (const l of longhands) {
    const v = longhand(l);
    if (v === null) return '';
    lists.push(splitCommas(v).map((x) => x.trim()));
  }
  const count = lists[0].length;
  if (lists.some((l) => l.length !== count)) return '';
  const items: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const parts = lists.map((l) => l[i]);
    if (name === 'timeline-trigger') items.push(triggerItemText(parts));
    else {
      items.push(
        rangeText(parts[0], parts[1], name === 'timeline-trigger-active-range'),
      );
    }
  }
  return items.join(', ');
}
