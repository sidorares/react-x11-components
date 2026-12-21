// What a page's request does at each hop of its way (Fetch 4.1, 4.3 and
// 4.4), which the host works through a hop at a time (`DomHost._fetchFor`):
// a redirect is a hop, and CORS, a preflight, a page's cookies and what its
// `Origin` says are all asked again at it. Followed out of sight by the
// network, a page's `DELETE` that another origin's preflight let through went
// on to wherever that origin sent it, with no preflight of its own.
//
// Pure, so that every rule here is asserted with no document, and the origin
// it answers for is the host's own: nothing here reads anything of a page's.

declare const URL: new (
  url: string,
  base?: string,
) => {
  href: string;
  origin: string;
  protocol: string;
  username: string;
  password: string;
};

/** An address's origin, serialized: `null` for one that has none. */
export function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return 'null';
  }
}

/**
 * Whether a `no-cors` response's `Cross-Origin-Resource-Policy` keeps it
 * from `origin` (Fetch 3.7, "cross-origin resource policy internal check"):
 * `same-origin` from any other origin, and `same-site` from another site,
 * or from an insecure origin over https. Any other value, or none, keeps it
 * from nothing but where the document's `embedder` policy stands in for
 * one; a response of the request's own origin is never kept.
 * `site` is a host's registrable domain (`registrableSite`), passed in so
 * this stays pure.
 */
export function corpBlocked(
  origin: string,
  url: string,
  headers: [string, string][],
  site: (host: string) => string,
  embedder: 'unsafe-none' | 'require-corp' | 'credentialless' = 'unsafe-none',
  withCredentials = false,
): boolean {
  const raw = headerOf(headers, 'cross-origin-resource-policy');
  const value = raw === null ? null : raw.replace(/^[ \t]+|[ \t]+$/g, '');
  const field =
    value === 'same-origin' || value === 'same-site' || value === 'cross-origin'
      ? value
      : null;
  // with no policy of its own, the embedder's stands in for one: under
  // `require-corp` every response, and under `credentialless` one sent with
  // credentials, is `same-origin` (Fetch 3.7, step 4)
  const policy =
    field === null
      ? embedder === 'require-corp' ||
        (embedder === 'credentialless' && withCredentials)
        ? 'same-origin'
        : null
      : field;
  if (policy === null || policy === 'cross-origin') return false;
  const target = originOf(url);
  if (origin !== 'null' && origin === target) return false;
  if (policy === 'same-origin') return true;
  if (origin === 'null' || target === 'null') return true;
  const hostOf = (o: string) =>
    o.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/:\d+$/, '');
  if (site(hostOf(origin)) !== site(hostOf(target))) return true;
  return !origin.startsWith('https:') && target.startsWith('https:');
}

/** A request CORS refused, which the page sees as a failed fetch and the
 *  console tells why. */
export class CorsError extends Error {}

/** A request the document's policies refused, its Content Security Policy
 *  or Mixed Content: a network error to the page, as any is, and one an
 *  `EventSource` knows is futile to ask again (HTML 9.2.3). */
export class PolicyRefusal extends TypeError {}

/** A header's value, its last where there are several. */
export function headerOf(
  headers: [string, string][],
  name: string,
): string | null {
  let value: string | null = null;
  for (const [k, v] of headers) if (k.toLowerCase() === name) value = v;
  return value;
}

/** The CORS check (Fetch 4.10): whether an answer lets `origin` read it.
 *  Throws why it does not. */
export function corsCheck(
  headers: [string, string][],
  credentials: string,
  origin: string,
): void {
  const allow = headerOf(headers, 'access-control-allow-origin');
  if (allow === null) {
    throw new CorsError(
      "No 'Access-Control-Allow-Origin' header is present on the requested resource.",
    );
  }
  if (allow.includes(',')) {
    throw new CorsError(
      `The 'Access-Control-Allow-Origin' header contains multiple values '${allow}', but only one is allowed.`,
    );
  }
  const include = credentials === 'include';
  if (allow === '*' && !include) return;
  if (allow === '*') {
    throw new CorsError(
      "The value of the 'Access-Control-Allow-Origin' header in the response must not be the wildcard '*' when the request's credentials mode is 'include'.",
    );
  }
  if (allow !== origin) {
    throw new CorsError(
      `The 'Access-Control-Allow-Origin' header has a value '${allow}' that is not equal to the supplied origin.`,
    );
  }
  if (include) {
    const credentialed = headerOf(headers, 'access-control-allow-credentials');
    if (credentialed !== 'true') {
      throw new CorsError(
        `The value of the 'Access-Control-Allow-Credentials' header in the response is '${credentialed ?? ''}' which must be 'true' when the request's credentials mode is 'include'.`,
      );
    }
  }
}

/** Whether a CORS check passes, for what only wants to know. */
export function corsAllows(
  headers: [string, string][],
  credentials: string,
  origin: string,
): boolean {
  try {
    corsCheck(headers, credentials, origin);
    return true;
  } catch {
    return false;
  }
}

/** The methods no page may send (Fetch 2.2.1, "forbidden method"). */
export function forbiddenMethod(method: string): boolean {
  return /^(?:connect|trace|track)$/i.test(method);
}

/**
 * The headers of a page's request CORS asks nothing of, where the user agent
 * set them for an `EventSource` (HTML 9.2.3): those two names on a `GET`, and
 * none of what a page set itself. What the facade says of this is a page's to
 * change, so it says no more than which of them to ask about.
 */
export function agentHeaders(
  named: unknown,
  method: string,
  headers: [string, string][],
): string[] | undefined {
  if (!Array.isArray(named) || method !== 'GET') return undefined;
  const out = named.filter(
    (name): name is string =>
      name === 'last-event-id' ||
      (name === 'cache-control' &&
        headerOf(headers, 'cache-control') === 'no-cache'),
  );
  return out.length ? out : undefined;
}

/**
 * Whether a request's way has left its origin and come through another that
 * is not its own (Fetch 3.1.5, "redirect-tainted origin"): what it asks of
 * the next is asked in nobody's name, as `Origin: null`, since a server
 * trusting the page's origin would otherwise be trusting whoever sent it on.
 */
export function redirectTainted(urls: string[], origin: string): boolean {
  for (let i = 1; i < urls.length; i += 1) {
    const from = originOf(urls[i - 1]);
    if (originOf(urls[i]) !== from && origin !== from) return true;
  }
  return false;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_HOPS = 20;

/** Whether a status is a redirect's (Fetch 2.2.6, "redirect status"). */
export function isRedirectStatus(status: number): boolean {
  return REDIRECTS.has(status);
}

/** The address a response sends a request on to, as it says it: null where it
 *  sends it nowhere. */
export function redirectOf(
  status: number,
  headers: [string, string][],
): string | null {
  if (!REDIRECTS.has(status)) return null;
  const location = headerOf(headers, 'location');
  return location === null ? null : locationText(location);
}

/**
 * A `Location` field's bytes as a URL is parsed from: each byte past ASCII
 * percent-encoded as it is, as every browser does it (whatwg/fetch#883), so
 * `\xe2\x98\x83` is `%E2%98%83` and a byte that is no UTF-8, `\xff`, is
 * `%FF`. A field is a byte a character as the runtime hands it over; a
 * character past U+00FF, which a host may have decoded already, is its
 * UTF-8 percent-encoded.
 */
export function locationText(field: string): string {
  if (!/[^\x00-\x7f]/.test(field)) return field;
  let out = '';
  for (const ch of field) {
    const code = ch.codePointAt(0)!;
    if (code < 0x80) out += ch;
    else if (code <= 0xff) {
      out += '%' + code.toString(16).toUpperCase().padStart(2, '0');
    } else out += encodeURIComponent(ch);
  }
  return out;
}

/** A request as it stands at a hop. */
export interface Hop {
  url: string;
  method: string;
  headers: [string, string][];
  body: string | null;
  bytes?: Uint8Array;
  /** Whether nothing could send its body again (`FetchRequest.streamedBody`). */
  streamedBody?: boolean;
}

/**
 * The next hop of a request a redirect sent on (Fetch 4.4, "HTTP-redirect
 * fetch"), or a `TypeError` where it may not go: `hops` is how many there have
 * been, and `cors` whether another origin's answer is being read.
 */
export function nextHop(
  hop: Hop,
  location: string,
  status: number,
  hops: number,
  cors: { origin: string; tainting: boolean } | null,
): Hop {
  let next: InstanceType<typeof URL>;
  try {
    next = new URL(location, hop.url);
  } catch {
    throw new TypeError('Failed to fetch');
  }
  if (next.protocol !== 'http:' && next.protocol !== 'https:') {
    throw new TypeError('Failed to fetch');
  }
  if (hops >= MAX_HOPS) throw new TypeError('Failed to fetch');
  // a page's reading another origin's answer, by way of a URL with a name in
  // it, is that name sent where the page could not otherwise have sent it
  const named = !!(next.username || next.password);
  if (named && cors && (cors.tainting || next.origin !== cors.origin)) {
    throw new TypeError('Failed to fetch');
  }
  if (hop.streamedBody && status !== 303) {
    throw new TypeError('Failed to fetch');
  }
  // what is left goes on, with no name in its URL: a URL's credentials are
  // for an authentication fetch (Fetch 4.5, step 13), and no `Request` takes
  // a URL that has them
  if (named) {
    next.username = '';
    next.password = '';
  }
  const out: Hop = { ...hop, url: next.href };
  if (
    ((status === 301 || status === 302) && hop.method === 'POST') ||
    (status === 303 && hop.method !== 'GET' && hop.method !== 'HEAD')
  ) {
    out.method = 'GET';
    out.body = null;
    delete out.bytes;
    delete out.streamedBody;
    out.headers = hop.headers.filter(
      ([k]) => !/^content-(?:encoding|language|location|type)$/i.test(k),
    );
  }
  if (originOf(hop.url) !== next.origin) {
    out.headers = out.headers.filter(
      ([k]) => k.toLowerCase() !== 'authorization',
    );
  }
  return out;
}
