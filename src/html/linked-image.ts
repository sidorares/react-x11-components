// What an element hands an SVG image it shows (CSS Linked Parameters 1), as
// the environment variables the image is drawn with: its `param()`s
// (`css/link-params.ts`) resolved against the element.

import { parseLinkParams, paramsInUrl } from './css/link-params.js';
import { computeRegistered } from './css/registered-compute.js';
import type { RegisteredContext } from './css/registered-compute.js';
import { matchesSyntax } from './css/syntax.js';
import { inkColor } from './css/values.js';
import { FRAGMENT_DIRECTIVE_DELIMITER } from './text-fragments.js';

/** What the parameters of the image at `url` are resolved against: the
 *  element that shows it. */
export interface LinkContext {
  /** Its `link-parameters`, as it computed. */
  parameters: string | undefined;
  color: string;
  /** Its `accent-color`, null where it is `auto`. */
  accent: string | null;
  units: RegisteredContext;
}

/**
 * The environment variables the image at `url` is shown with, or null for
 * none: the element's `link-parameters` first and the URL's after, the last
 * of a name winning. A value of a type is computed against the element, its
 * `currentcolor` the element's colour, and passed over where it is none; an
 * untyped one is handed on as it is.
 */
export function linkedParameters(
  url: string,
  context: LinkContext | null,
): Map<string, string> | null {
  const list = context?.parameters
    ? (parseLinkParams(context.parameters) ?? [])
    : [];
  if (url.includes(FRAGMENT_DIRECTIVE_DELIMITER))
    list.push(...paramsInUrl(url));
  let out: Map<string, string> | null = null;
  for (const { name, type, value } of list) {
    const own = !name.startsWith('--');
    const syntax = own ? '<color>' : type;
    let resolved = value;
    if (syntax !== null) {
      if (!context) continue;
      resolved = computed(
        value ?? (name === 'color' ? context.color : context.accent),
        syntax,
        context,
      );
    }
    if (resolved === null) continue;
    (out ??= new Map()).set(name, resolved);
  }
  return out;
}

function computed(
  value: string | null,
  syntax: string,
  { color, units }: LinkContext,
): string | null {
  if (value === null || !value || !matchesSyntax(value, syntax)) return null;
  const text = computeRegistered(value, syntax, units);
  if (text === null || syntax === '*') return text;
  return /^currentcolor$/i.test(text) ? color : inkColor(text, color);
}
