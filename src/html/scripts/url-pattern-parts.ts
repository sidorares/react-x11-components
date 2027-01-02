// What a component of a `URLPattern` is made of (URL Pattern 2.1), for the two
// methods the runtime's own has not: `compareComponent()`, which orders two
// patterns by how much each holds a URL to, and `generate()`, which writes a
// component from its groups. Both are Chromium's. A component is read from the
// string the runtime serializes it to, which is canonical and encoded already,
// so nothing here encodes the fixed text or refuses a pattern.

declare const URL: new (url: string) => {
  hostname: string;
  pathname: string;
  search: string;
  hash: string;
  username: string;
  password: string;
};

type PartType = 'fixed' | 'regexp' | 'segment' | 'wildcard';
interface Part {
  type: PartType;
  name: string;
  prefix: string;
  value: string;
  suffix: string;
  modifier: '' | '?' | '*' | '+';
}

/** The code point a `:name` stops at, which is also what is taken into a
 *  group written after it, for a path alone (2.1.4). */
const DELIMITERS: Record<string, string> = { hostname: '.', pathname: '/' };

const NAME_START = /[\p{ID_Start}$_]/u;
const NAME_PART = /[\p{ID_Continue}$\u200c\u200d]/u;

/** A component's parts (2.1.5, "parse a pattern string"). */
export function patternParts(component: string, pattern: string): Part[] {
  const text = [...pattern];
  const delimiter = DELIMITERS[component] ?? '';
  const prefixed = component === 'pathname' ? delimiter : '';
  const parts: Part[] = [];
  let at = 0;
  let pending = '';
  const fixed = (value: string, modifier: Part['modifier']): void => {
    if (value) {
      const text = { name: '', prefix: '', suffix: '' };
      parts.push({ type: 'fixed', value, modifier, ...text });
    }
  };
  const flush = (): void => {
    fixed(pending, '');
    pending = '';
  };
  /** A character that is itself, escaped or not; '' for one of the syntax's. */
  const char = (): string => {
    const c = text[at];
    if (c === '\\') {
      at += 2;
      return text[at - 1] ?? '';
    }
    if (c === undefined || '{}(*+?'.includes(c)) return '';
    if (c === ':' && NAME_START.test(text[at + 1] ?? '')) return '';
    at += 1;
    return c;
  };
  const chars = (): string => {
    let out = '';
    for (let c = char(); c; c = char()) out += c;
    return out;
  };
  /** `:name`, `(regexp)`, `:name(regexp)` or `*`. */
  const group = (): Pick<Part, 'type' | 'name' | 'value'> | null => {
    let name = '';
    if (text[at] === ':') {
      at += 1;
      while (NAME_PART.test(text[at] ?? '')) name += text[at++];
    }
    if (text[at] === '(') {
      let value = '';
      let depth = 1;
      for (at += 1; at < text.length; at += 1) {
        const c = text[at];
        if (c === '\\') value += text[at++];
        else if (c === '(') depth += 1;
        else if (c === ')' && --depth === 0) break;
        value += text[at] ?? '';
      }
      at += 1;
      if (value === '.*') return { type: 'wildcard', name, value: '' };
      return { type: 'regexp', name, value };
    }
    if (name) return { type: 'segment', name, value: '' };
    if (text[at] !== '*') return null;
    at += 1;
    return { type: 'wildcard', name, value: '' };
  };
  const modifier = (): Part['modifier'] => {
    const c = text[at];
    if (c !== '?' && c !== '*' && c !== '+') return '';
    at += 1;
    return c;
  };
  while (at < text.length) {
    if (text[at] === '{') {
      at += 1;
      const prefix = chars();
      const found = group();
      const suffix = chars();
      at += 1;
      const said = modifier();
      if (found) {
        flush();
        parts.push({ ...found, prefix, suffix, modifier: said });
      } else if (said) {
        flush();
        fixed(prefix, said);
      } else pending += prefix;
      continue;
    }
    const c = char();
    const from = at;
    const found = c === '' || c === prefixed ? group() : null;
    if (!found) {
      // no character and no group is a `}` or the like the runtime wrote, and
      // is passed over so that the walk ends
      if (!c && at === from) at += 1;
      pending += c;
      continue;
    }
    flush();
    parts.push({ ...found, prefix: c, suffix: '', modifier: modifier() });
  }
  flush();
  return parts;
}

const TYPES: PartType[] = ['wildcard', 'segment', 'regexp', 'fixed'];
const MODIFIERS: Part['modifier'][] = ['*', '?', '+', ''];
const EMPTY: Part = {
  type: 'fixed',
  name: '',
  prefix: '',
  value: '',
  suffix: '',
  modifier: '',
};

/** Which of two components holds a URL to more: 1 for the first, -1 for the
 *  second and 0 where neither does. The names of their groups say nothing. */
export function comparePatterns(
  component: string,
  left: string,
  right: string,
): number {
  const a = patternParts(component, left);
  const b = patternParts(component, right);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    // past the shorter's end is a fixed text of nothing, so that `/foo/` is
    // more than `/foo/*`
    const l = a[i] ?? EMPTY;
    const r = b[i] ?? EMPTY;
    const by =
      TYPES.indexOf(l.type) - TYPES.indexOf(r.type) ||
      MODIFIERS.indexOf(l.modifier) - MODIFIERS.indexOf(r.modifier) ||
      order(l.prefix, r.prefix) ||
      order(l.value, r.value) ||
      order(l.suffix, r.suffix);
    if (by) return by < 0 ? -1 : 1;
  }
  return 0;
}
const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A component written from its groups, each encoded as the component's text
 *  is; null where a part of it is no fixed text and no `:name`, or a group has
 *  no value its name would match. */
export function generateComponent(
  component: string,
  pattern: string,
  groups: Record<string, string>,
  special: boolean,
): string | null {
  const delimiter = DELIMITERS[component] ?? '';
  let out = '';
  for (const part of patternParts(component, pattern)) {
    if (part.modifier) return null;
    if (part.type === 'fixed') {
      out += part.value;
      continue;
    }
    const given = Object.hasOwn(groups, part.name) ? groups[part.name] : '';
    if (part.type !== 'segment' || !given) return null;
    const value = encoded(component, given, special);
    if (!value || (delimiter && value.includes(delimiter))) return null;
    out += part.prefix + value + part.suffix;
  }
  return out;
}

/** A group's value as the URL parser writes the component it is in. */
function encoded(
  component: string,
  value: string,
  special: boolean,
): string | null {
  try {
    const url = new URL(special ? 'https://a/' : 'a:b');
    switch (component) {
      case 'hostname':
        return /[/?#\\@:]/.test(value)
          ? null
          : new URL(`https://${value}/`).hostname;
      case 'pathname':
        // an opaque path keeps its spaces, which end it where nothing follows
        if (!special) return new URL(`a:-${value}-`).pathname.slice(1, -1);
        url.pathname = `/-${value.replace(/[?#]/g, encodeURIComponent)}`;
        return url.pathname.slice(2);
      case 'port':
        return /^\d+$/.test(value) ? value : null;
      case 'protocol':
        return /^[a-z][a-z\d+.-]*$/i.test(value) ? value.toLowerCase() : null;
      case 'search':
        url.search = value;
        return url.search.slice(1);
      case 'hash':
        url.hash = value;
        return url.hash.slice(1);
      default: {
        const own = new URL('https://a/');
        if (component === 'username') own.username = value;
        else own.password = value;
        return component === 'username' ? own.username : own.password;
      }
    }
  } catch {
    return null;
  }
}
