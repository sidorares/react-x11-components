// An `@property` rule as CSSOM reads it (CSS Properties and Values 1, 4.2,
// the CSSPropertyRule interface): its name, and each descriptor as it was
// written, or its default where it is missing or invalid — `syntax` the
// universal `*` and `inherits` true. A rule whose name is no custom
// property's, or whose `initial-value` does not stand for itself under its
// syntax, is no rule, and is in no `cssRules`.

import { readString } from './grammars.js';
import { serializeIdent, unescapeIdent } from './specified.js';
import {
  matchesSyntax,
  PROPERTY_STATEMENT,
  propertyStatement,
  RELATIVE_LENGTH,
  validSyntax,
} from './syntax.js';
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
  const rule = text.trim();
  // a block's rule, or a statement: the name and what comes after it
  const block = PROPERTY_STATEMENT.test(rule)
    ? null
    : /^@property(?![\w-])([^{]*)\{([\s\S]*)\}$/i.exec(rule);
  const at = block
    ? [block[0], block[1].trim(), '']
    : /^@property\s+((?:[^\s:;\\{]|\\[\s\S])+)([\s\S]*?);?$/i.exec(rule);
  if (!at || !NAME.test(at[1])) return null;
  const said = propertyStatement(at[2]);
  if (!said) return null;
  const name = unescapeIdent(at[1]);
  let { syntax, initial: initialValue } = said;
  let inherits = true;
  for (const part of descriptors(block?.[2] ?? '')) {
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
