// The syntax a value is held to where CSS gives it a type of its own: a
// custom function's parameters and its `returns` (CSS Mixins 1, 2.1), in
// the grammar `@property` writes (CSS Properties and Values 1, 5) — `*`,
// or components joined by `|`, each a data type in angle brackets or an
// ident, with a `+` (a space-separated list) or a `#` (a comma-separated
// one) after it.
//
// A value is checked, not computed: it is handed on as written, and the
// property it ends up in reads it as it reads any other. So the lengths
// here are measured against a context of no element's, which is enough to
// say whether `1em + 2px` is a length and nothing else is asked of them.

import {
  parseColor,
  parseLength,
  parseNumber,
  splitCommas,
  splitValue,
} from './values.js';
import type { UnitContext } from './values.js';
import { LIGHT_DARK, SYSTEM_COLOR, lightDark, systemColors } from './color.js';
import { parseMathNumberWith } from './calc.js';

/** An `@property` statement as far as its `{`, where its value holds one: it
 *  has a colon, which no `@property` with a block has in its prelude. */
export const PROPERTY_STATEMENT = /^\s*@property(?![\w-])[^{]*:/i;

/**
 * An `@property` with no block (CSS Properties and Values 2): what its
 * prelude says after the name, `<length>: 10px` — one type or a `type(…)`,
 * the universal syntax with neither, then a colon and the initial value. Its
 * property inherits. Null where it is none.
 */
export function propertyStatement(
  rest: string,
): { syntax: string; initial: string | null } | null {
  const m =
    /^\s*(?:(<[a-z-]+>[+#]?)|type\(([^()]*)\))?\s*(?::([\s\S]*))?$/i.exec(rest);
  if (!m) return null;
  const syntax = (m[1] ?? m[2] ?? '*').trim();
  const initial = m[3]?.trim() ?? null;
  if (!validSyntax(syntax)) return null;
  if (initial !== null && /!\s*[a-z]+$/i.test(initial)) return null;
  return { syntax, initial };
}

/** One component of a syntax: a type or an ident, and its multiplier. */
export interface Component {
  /** A data type's name without its brackets — `length` — or an ident. */
  name: string;
  type: boolean;
  multiplier: '' | '+' | '#';
}

/** Components by the syntax they came from, since the few a document
 *  writes are asked again at every call. Null for a syntax that is none. */
const PARSED = new Map<string, Component[] | null>();

/** The data types a component may name (CSS Properties and Values 1, 5.1). */
const TYPES = new Set([
  'length',
  'number',
  'percentage',
  'length-percentage',
  'color',
  'image',
  'url',
  'integer',
  'angle',
  'time',
  'resolution',
  'transform-function',
  'transform-list',
  'custom-ident',
  'string',
]);

/** An ident in a syntax, or a value a `<custom-ident>` may be. */
const IDENT = /^-?(?:[_a-zA-Z]|[^\x00-\x7f])(?:[\w-]|[^\x00-\x7f])*$/;

/** An ident in a syntax as written, its escapes and all: `I\ dent` names
 *  one ident, which a value matches as it is written. */
const SYNTAX_IDENT =
  /^-?(?:[_a-zA-Z]|[^\x00-\x7f]|\\[\s\S])(?:[\w-]|[^\x00-\x7f]|\\[\s\S])*$/;

const CSS_WIDE =
  /^(?:inherit|initial|unset|revert|revert-layer|revert-rule|default)$/i;

/** A length in a unit that reads an element — its font, its line, its
 *  container — which no initial value under a syntax other than `*` may
 *  hold, since it is every element's alike (CSS Properties and Values 1,
 *  2.5), for `@property` and `registerProperty` alike. Not the viewport's,
 *  which is the same for every element: `10vw` and `sign(100vh - 10px)` are
 *  computationally independent, as WPT holds them. */
export const RELATIVE_LENGTH =
  /\d(?:em|rem|ex|rex|cap|rcap|ch|rch|ic|ric|lh|rlh|cq(?:w|h|i|b|min|max))\b/i;

/** Whether `syntax` is one. */
export function validSyntax(syntax: string): boolean {
  return syntax.trim() === '*' || components(syntax) !== null;
}

/**
 * Whether `value` is of `syntax`: the universal `*` holds everything, and
 * a list of components holds a value that is one of them. A CSS-wide
 * keyword is none of them.
 */
export function matchesSyntax(value: string, syntax: string): boolean {
  if (syntax.trim() === '*') return true;
  const parts = components(syntax);
  const v = value.trim();
  if (!parts || !v || CSS_WIDE.test(v)) return false;
  return parts.some((c) => {
    if (!c.multiplier) return matchesComponent(v, c);
    const items = c.multiplier === '+' ? splitValue(v) : splitCommas(v);
    return items.length > 0 && items.every((item) => matchesComponent(item, c));
  });
}

/**
 * The component of `syntax` that `value` is, the first that holds it, and
 * the items it is of — the value itself, or each of a list's: what its
 * computed value is computed from (`computeRegistered`). Null where it is
 * of none, or the syntax is the universal one.
 */
export function syntaxMatch(
  value: string,
  syntax: string,
): { component: Component; items: string[] } | null {
  const parts = components(syntax);
  const v = value.trim();
  if (!parts || !v || CSS_WIDE.test(v)) return null;
  for (const c of parts) {
    if (!c.multiplier) {
      if (matchesComponent(v, c)) return { component: c, items: [v] };
      continue;
    }
    const items = (c.multiplier === '+' ? splitValue(v) : splitCommas(v)).map(
      (item) => item.trim(),
    );
    if (items.length > 0 && items.every((item) => matchesComponent(item, c))) {
      return { component: c, items };
    }
  }
  return null;
}

const ZERO = /^[+-]?(?:0+|0*\.0+)(?:e[+-]?\d+)?$/i;

/**
 * A registered property's value with a `0` that its syntax reads as a length
 * written as one, as its computed value is (CSS Properties and Values 1, 2.4):
 * `calc(1px + var(--x))` takes no `0`.
 */
export function lengthZero(value: string, syntax: string): string {
  if (!ZERO.test(value.trim())) return value;
  const part = components(syntax)?.find((c) =>
    matchesComponent('0', { ...c, multiplier: '' }),
  );
  return part?.type && /^length(?:-percentage)?$/.test(part.name)
    ? '0px'
    : value;
}

function components(syntax: string): Component[] | null {
  const known = PARSED.get(syntax);
  if (known !== undefined) return known;
  let out: Component[] | null = [];
  for (const raw of syntax.split('|')) {
    const part = raw.trim();
    const m = /^(?:<([a-z-]+)>|((?:\\[\s\S]|[^\s<>+#\\])+))([+#]?)$/.exec(part);
    if (!m) {
      out = null;
      break;
    }
    const [, type, ident, multiplier] = m;
    if (type !== undefined && !TYPES.has(type)) {
      out = null;
      break;
    }
    if (
      ident !== undefined &&
      (!SYNTAX_IDENT.test(ident) || CSS_WIDE.test(ident))
    ) {
      out = null;
      break;
    }
    // a list of lists is no syntax, and a transform list is a list already
    if (multiplier && type === 'transform-list') {
      out = null;
      break;
    }
    out.push({
      name: type ?? ident,
      type: type !== undefined,
      multiplier: multiplier as Component['multiplier'],
    });
  }
  PARSED.set(syntax, out);
  return out;
}

/** What a length is measured against here: no element's font and no
 *  viewport, which a length is a length against all the same. */
const CHECK: UnitContext = { em: 16, rem: 16, vw: 1000, vh: 1000, scale: 1 };

const NUMBER = '[+-]?(?:\\d*\\.\\d+|\\d+)(?:e[+-]?\\d+)?';
const DIMENSION = (units: string): RegExp =>
  new RegExp(`^${NUMBER}(?:${units})$`, 'i');
const ANGLE = DIMENSION('deg|grad|rad|turn');
const TIME = DIMENSION('s|ms');
const RESOLUTION = DIMENSION('dpi|dpcm|dppx|x');
const INTEGER = /^[+-]?\d+$/;
const PERCENTAGE = new RegExp(`^${NUMBER}%$`);
const MATH = /^(?:calc(?:-mix)?|min|max|clamp|round|mod|rem|abs|sign)\(/i;
const FUNCTION = /^(?:[\w-]|[^\x00-\x7f])+\(/;

/** A number, or a math function that comes to one, where a length in it
 *  is measured as `CHECK` measures one: `sign(100vh - 10px)` is a number,
 *  whatever the viewport it is read against. */
function numberOf(value: string): number | null {
  return (
    parseNumber(value) ??
    (FUNCTION.test(value)
      ? parseMathNumberWith(value, (token) => {
          const len = parseLength(token, CHECK);
          return typeof len === 'number' ? len : null;
        })
      : null)
  );
}

function matchesComponent(value: string, c: Component): boolean {
  if (!c.type) return value === c.name;
  switch (c.name) {
    case 'length': {
      const len = parseLength(value, CHECK);
      return typeof len === 'number';
    }
    case 'percentage': {
      if (PERCENTAGE.test(value)) return true;
      const len = MATH.test(value) ? parseLength(value, CHECK) : null;
      return (
        len !== null &&
        typeof len === 'object' &&
        !len.px &&
        len.of === undefined
      );
    }
    case 'length-percentage': {
      const len = parseLength(value, CHECK);
      return len !== null && len !== 'auto';
    }
    case 'number':
      return numberOf(value) !== null;
    case 'integer': {
      if (INTEGER.test(value)) return true;
      // a math function's integer is rounded from whatever it comes to
      return MATH.test(value) && numberOf(value) !== null;
    }
    case 'angle':
      return (
        ANGLE.test(value) ||
        (MATH.test(value) && /deg|grad|rad|turn/i.test(value))
      );
    case 'time':
      return (
        TIME.test(value) || (MATH.test(value) && /\d(?:s|ms)\b/i.test(value))
      );
    case 'resolution':
      return (
        RESOLUTION.test(value) ||
        (MATH.test(value) && /\d(?:dppx|x|dpi|dpcm)\b/i.test(value))
      );
    case 'color':
      // a `light-dark()` of two colours is one (CSS Color 5, 7), which the
      // cascade picks a branch of by the scheme: an `attr()` typed as a
      // colour took the background a page wrote so for none
      return (
        parseColor(value) !== null ||
        // and a system colour is one, the `light-dark()` of its two (CSS
        // Color 4, 6.2): `Canvas` was no `<color>`
        // or in a function of it
        (/^[a-z]+$/i.test(value.trim()) && SYSTEM_COLOR.test(value)) ||
        ((LIGHT_DARK.test(value) || SYSTEM_COLOR.test(value)) &&
          (['light', 'dark'] as const).every((scheme) => {
            const picked = lightDark(systemColors(value, undefined), scheme);
            return picked !== null && parseColor(picked) !== null;
          }))
      );
    case 'url':
      return /^url\(/i.test(value) || /^src\(/i.test(value);
    case 'image':
      return /^(?:url|src|image-set|-webkit-image-set|cross-fade|(?:repeating-)?(?:linear|radial|conic)-gradient)\(/i.test(
        value,
      );
    case 'string':
      return /^(["'])[\s\S]*\1$/.test(value);
    case 'custom-ident':
      return IDENT.test(value) && !CSS_WIDE.test(value);
    case 'transform-function':
      return (
        FUNCTION.test(value) &&
        value.endsWith(')') &&
        splitValue(value).length === 1
      );
    case 'transform-list': {
      if (value.toLowerCase() === 'none') return false;
      const items = splitValue(value);
      return items.every((item) => FUNCTION.test(item) && item.endsWith(')'));
    }
  }
  return false;
}
