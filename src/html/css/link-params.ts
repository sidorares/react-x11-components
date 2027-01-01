// The parameters a document hands an SVG image it shows (CSS Linked
// Parameters 1): `link-parameters` on the element, `param()`s after the
// string of a `url()`, and `param()`s in an image's URL, in its fragment
// directive. Inside the image each is an environment variable, which an
// `env()` there reads, and `color` is its root's as well.

import { validSyntax } from './syntax.js';
import { closingParen, isDeclarationValue } from './vars.js';
import { FRAGMENT_DIRECTIVE_DELIMITER } from '../text-fragments.js';

/** One `param()`: the name of the variable it makes, the syntax its value
 *  is computed by, and the value as it was written, null for the element's
 *  own, which only `color` and `accent-color` may leave out. */
export interface LinkParam {
  name: string;
  type: string | null;
  value: string | null;
}

const NAME = /^--(?:[\w-]|[^\x00-\x7f]|\\[^\n\r\f])*/;
const OWN = /^(?:color|accent-color)(?![\w-])/i;

/** A `<css-type>` (CSS Mixins 1) as its syntax: a component alone, or
 *  several in a `type()`. Null for no type. */
function typeOf(text: string): string | null {
  const call = /^type\((.*)\)$/is.exec(text);
  const syntax = (call ? call[1] : text).trim();
  if (!validSyntax(syntax)) return null;
  return call || (syntax !== '*' && !syntax.includes('|')) ? syntax : null;
}

/** What is between a `param()`'s parentheses, or null for none. */
function paramOf(inner: string): LinkParam | null {
  const text = inner.trim();
  const own = OWN.exec(text);
  const named = own ?? NAME.exec(text);
  if (!named) return null;
  const name = own ? own[0].toLowerCase() : named[0];
  const rest = text.slice(named[0].length);
  // a type has no colon in it, so the first ends it
  const colon = rest.indexOf(':');
  const between = (colon < 0 ? rest : rest.slice(0, colon)).trim();
  if (colon < 0)
    return own && !between ? { name, type: null, value: null } : null;
  const type = between ? typeOf(between) : null;
  if (between && (own || type === null)) return null;
  const value = rest.slice(colon + 1).trim();
  return isDeclarationValue(value) ? { name, type, value } : null;
}

/** A `param()` that is all of `text`, or null. */
export function parseLinkParam(text: string): LinkParam | null {
  const v = text.trim();
  if (!/^param\(/i.test(v)) return null;
  const close = closingParen(v, 6);
  return close === v.length - 1 ? paramOf(v.slice(6, close)) : null;
}

/** `link-parameters` but for `none`: its `param()`s, or null for no value
 *  of it. */
export function parseLinkParams(value: string): LinkParam[] | null {
  const out: LinkParam[] = [];
  let rest = value.trim();
  for (;;) {
    const close = /^param\(/i.test(rest) ? closingParen(rest, 6) : -1;
    const param = close < 0 ? null : paramOf(rest.slice(6, close));
    if (!param) return null;
    out.push(param);
    rest = rest.slice(close + 1).trim();
    if (!rest) return out;
    if (rest[0] !== ',') return null;
    rest = rest.slice(1).trim();
  }
}

/** A `param()` as CSSOM writes it: a type of one component bare. */
export function linkParamText({ name, type, value }: LinkParam): string {
  if (value === null) return `param(${name})`;
  const said =
    type === null
      ? ''
      : type === '*' || type.includes('|')
        ? ` type(${type})`
        : ` ${type}`;
  return `param(${name}${said}: ${value})`;
}

/** `link-parameters` in its canonical form, or null for no value. */
export function linkParametersText(value: string): string | null {
  if (/^none$/i.test(value.trim())) return 'none';
  return parseLinkParams(value)?.map(linkParamText).join(', ') ?? null;
}

/** An image's URL with `params` after any its fragment directive has,
 *  which they win over: how a `url()`'s `param()`s, and an `feImage`'s
 *  `link-parameters`, reach what draws the image. */
export function withLinkParams(
  url: string,
  params: readonly string[],
  before = false,
): string {
  if (!params.length) return url;
  const said = params.map(encodeURIComponent).join('&');
  const at = url.indexOf(FRAGMENT_DIRECTIVE_DELIMITER, url.indexOf('#'));
  if (!url.includes('#') || at < 0) {
    return `${url}${url.includes('#') ? '' : '#'}${FRAGMENT_DIRECTIVE_DELIMITER}${said}`;
  }
  const start = at + FRAGMENT_DIRECTIVE_DELIMITER.length;
  const has = url.slice(start);
  return url.slice(0, start) + (before ? `${said}&${has}` : `${has}&${said}`);
}

/** The `param()`s in a URL's fragment directive, each part that is none
 *  passed over. */
export function paramsInUrl(url: string): LinkParam[] {
  const hash = url.indexOf('#');
  const at = hash < 0 ? -1 : url.indexOf(FRAGMENT_DIRECTIVE_DELIMITER, hash);
  if (at < 0) return [];
  const out: LinkParam[] = [];
  for (const part of url
    .slice(at + FRAGMENT_DIRECTIVE_DELIMITER.length)
    .split('&')) {
    let text = part;
    try {
      text = decodeURIComponent(part);
    } catch {
      // a `%` that starts no escape is itself
    }
    const param = parseLinkParam(text);
    if (param) out.push(param);
  }
  return out;
}
