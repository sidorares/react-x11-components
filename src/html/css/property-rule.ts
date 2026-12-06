// An `@property` rule as CSSOM reads it (CSS Properties and Values 1, 4.2,
// the CSSPropertyRule interface): its name, and each descriptor as it was
// written, or its default where it is missing or invalid — `syntax` the
// universal `*` and `inherits` true. A rule whose name is no custom
// property's, or whose `initial-value` does not stand for itself under its
// syntax, is no rule, and is in no `cssRules`.

import { readString } from './grammars.js';
import { serializeIdent, unescapeIdent } from './specified.js';
import { matchesSyntax, validSyntax } from './syntax.js';
import { hasVar } from './vars.js';

/** What a CSSPropertyRule reads. */
export interface PropertyRuleText {
  name: string;
  syntax: string;
  inherits: boolean;
  initialValue: string | null;
}

/** A custom property's name, its escapes and all. */
const NAME =
  /^--(?:[\w-]|[^\x00-\x7f]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f0-9a-fA-F]))*$/;

/** A length in a unit that reads an element — its font, its line, its
 *  container — which no initial value under a syntax other than `*` may
 *  hold, since it is every element's alike (2.5), for `@property` and
 *  `registerProperty` alike. Not the viewport's, which is the same for
 *  every element: `10vw` and `sign(100vh - 10px)` are computationally
 *  independent, as WPT holds them. */
export const RELATIVE_LENGTH =
  /\d(?:em|rem|ex|rex|cap|rcap|ch|rch|ic|ric|lh|rlh|cq(?:w|h|i|b|min|max))\b/i;

/** `text` cut at each `;` outside strings and brackets. */
function descriptors(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\\') i += 1;
    else if (c === '"' || c === "'") {
      const end = readString(text.slice(i));
      i = end ? i + end.end - 1 : text.length;
    } else if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') depth -= 1;
    else if (c === ';' && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

/** An `@property` rule's text as CSSOM reads it, or null where it is no
 *  rule. */
export function readPropertyRule(text: string): PropertyRuleText | null {
  const at = /^@property(?![\w-])([^{]*)\{([\s\S]*)\}\s*$/i.exec(text.trim());
  if (!at) return null;
  const written = at[1].trim();
  if (!NAME.test(written)) return null;
  const name = unescapeIdent(written);
  let syntax = '*';
  let inherits = true;
  let initialValue: string | null = null;
  for (const part of descriptors(at[2])) {
    const colon = part.indexOf(':');
    if (colon < 0) continue;
    const descriptor = part.slice(0, colon).trim().toLowerCase();
    const value = part.slice(colon + 1).trim();
    if (descriptor === 'syntax') {
      // one string, a syntax, exactly as written; anything else is ignored
      const read = readString(value);
      if (read && !value.slice(read.end).trim() && validSyntax(read.value)) {
        syntax = read.value;
      }
    } else if (descriptor === 'inherits') {
      const word = value.toLowerCase();
      if (word === 'true' || word === 'false') inherits = word === 'true';
    } else if (descriptor === 'initial-value') {
      initialValue = value;
    }
  }
  if (initialValue !== null) {
    if (hasVar(initialValue)) return null;
    if (
      syntax.trim() !== '*' &&
      (!matchesSyntax(initialValue, syntax) ||
        RELATIVE_LENGTH.test(initialValue))
    ) {
      return null;
    }
  }
  return { name, syntax, inherits, initialValue };
}

/** A string as CSSOM serializes one (CSSOM 2.1, "serialize a string"). */
function serializeString(value: string): string {
  return `"${value
    .replace(/[\\"]/g, '\\$&')
    .replace(
      /[\x01-\x1f\x7f]/g,
      (c) => `\\${c.charCodeAt(0).toString(16)} `,
    )}"`;
}

/** A rule's `cssText`: every descriptor it has, `syntax` and `inherits`
 *  always, in the interface's order. */
export function propertyRuleText(rule: PropertyRuleText): string {
  return (
    `@property ${serializeIdent(rule.name)} { syntax: ` +
    `${serializeString(rule.syntax)}; inherits: ${rule.inherits}; ` +
    (rule.initialValue === null
      ? ''
      : `initial-value: ${rule.initialValue}; `) +
    '}'
  );
}
