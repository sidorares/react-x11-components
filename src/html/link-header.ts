// A response's `Link` header (RFC 8288), as HTML's "process link headers"
// reads it (HTML 4.6.4): each link's target and its parameters, first of a
// name winning. Pure and side-effect free; `<Html>` makes a stand-in
// `<link>` of each `rel=preload` one, which is asked for as the element
// would be (`HtmlViewNode._headerLinks`).

/** One link of a `Link` header: its target as written, and its
 *  parameters by lower-cased name, a parameter with no value `''`. */
export interface HeaderLink {
  href: string;
  params: Record<string, string>;
}

const TOKEN = /[!#$%&'*+\-.^_`|~0-9A-Za-z]/;

/**
 * The links of each `Link` field value among `headers`, in order (RFC 8288,
 * Appendix B.2 and B.3): a link is `<target>` and `;`-separated parameters,
 * `name`, `name=token` or `name="quoted"`, links separated by commas. What
 * cannot be read as a link is passed over to the next comma.
 */
export function linksOf(headers: readonly [string, string][]): HeaderLink[] {
  const links: HeaderLink[] = [];
  for (const [name, value] of headers) {
    if (name.toLowerCase() === 'link') links.push(...parseLinks(value));
  }
  return links;
}

/** The links of one `Link` field value. */
export function parseLinks(field: string): HeaderLink[] {
  const links: HeaderLink[] = [];
  let i = 0;
  const n = field.length;
  const space = () => {
    while (i < n && (field[i] === ' ' || field[i] === '\t')) i += 1;
  };
  // past what is left of a link that could not be read, to the next one
  const skip = () => {
    let quoted = false;
    while (i < n) {
      const c = field[i];
      if (quoted) {
        if (c === '\\') i += 1;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === ',') break;
      i += 1;
    }
    i += 1;
  };
  while (i < n) {
    space();
    if (field[i] === ',') {
      i += 1;
      continue;
    }
    if (field[i] !== '<') {
      skip();
      continue;
    }
    const close = field.indexOf('>', i + 1);
    if (close < 0) break;
    const href = field.slice(i + 1, close).trim();
    i = close + 1;
    const params: Record<string, string> = {};
    for (;;) {
      space();
      if (i >= n || field[i] === ',') break;
      if (field[i] !== ';') {
        skip();
        i -= 1;
        break;
      }
      i += 1;
      space();
      let key = '';
      while (i < n && TOKEN.test(field[i])) key += field[i++];
      space();
      let value = '';
      if (field[i] === '=') {
        i += 1;
        space();
        if (field[i] === '"') {
          i += 1;
          while (i < n && field[i] !== '"') {
            if (field[i] === '\\' && i + 1 < n) i += 1;
            value += field[i++];
          }
          i += 1;
        } else {
          while (i < n && field[i] !== ';' && field[i] !== ',') {
            value += field[i++];
          }
          value = value.trim();
        }
      }
      key = key.toLowerCase();
      if (key && !Object.hasOwn(params, key)) params[key] = value;
    }
    links.push({ href, params });
  }
  return links;
}

/** The stand-in `<link>`s that stand for an Early Hints response's preloads
 *  (HTML 7.4.6, "process early hint headers"), which a resource timing entry
 *  names `initiatorType: "early-hints"`. */
export const EARLY_HINT_LINKS = new WeakSet<object>();

/** What a `<link>` an HTML `Link` header stands for may say, by parameter:
 *  the attributes "process link headers" reads (HTML 4.6.4). */
export const LINK_HEADER_ATTRIBUTES = [
  'rel',
  'as',
  'crossorigin',
  'type',
  'media',
  'integrity',
  'imagesrcset',
  'imagesizes',
  'nonce',
  'referrerpolicy',
  'fetchpriority',
] as const;
