/**
 * `Integrity-Policy` and `Integrity-Policy-Report-Only` (SRI 2, "Integrity
 * Policy"): the destinations a document holds to integrity metadata, which a
 * request of one of them that carries none it can check — no metadata of a
 * known algorithm, or a `no-cors` request, whose body the page may not
 * read — is blocked by, or only reported to, and the reporting endpoints
 * each violation is sent to. Pure: the host reads the headers once a
 * document and asks `integrityViolation` of each request.
 */

/** What one of the two headers says. */
export interface IntegrityPolicy {
  /** The destinations it holds to integrity metadata. */
  destinations: ReadonlySet<string>;
  /** The reporting endpoints, by their names, its violations are sent to. */
  endpoints: readonly string[];
}

/** The sources a policy may name, of which only `inline` is known. */
const SOURCES = new Set(['inline']);

/** A structured field token (RFC 9651, 3.3.4). */
const TOKEN = /^[A-Za-z*][!#$%&'*+\-.^_`|~:/0-9A-Za-z]*$/;

/**
 * A structured field dictionary whose every value is an inner list of
 * tokens or a token (RFC 9651, 4.2.2), or null where the header does not
 * parse: what an Integrity-Policy is written as. A parameter is read and
 * dropped. Anything else — a string where a token is, a list not closed, a
 * comma inside one — fails the whole header, as structured fields do.
 */
function dictionaryOf(value: string): Map<string, string[] | string> | null {
  const out = new Map<string, string[] | string>();
  let i = 0;
  const s = value;
  const ows = () => {
    while (s[i] === ' ' || s[i] === '\t') i++;
  };
  const sp = () => {
    while (s[i] === ' ') i++;
  };
  const key = (): string | null => {
    const m = /^[a-z*][a-z0-9_\-.*]*/.exec(s.slice(i));
    if (!m) return null;
    i += m[0].length;
    return m[0];
  };
  const token = (): string | null => {
    const m = /^[A-Za-z*][!#$%&'*+\-.^_`|~:/0-9A-Za-z]*/.exec(s.slice(i));
    if (!m) return null;
    i += m[0].length;
    return m[0];
  };
  // parameters (`;key=value`), which nothing here reads
  const params = (): boolean => {
    while (s[i] === ';') {
      i++;
      sp();
      if (key() === null) return false;
      if (s[i] === '=') {
        i++;
        if (token() === null) return false;
      }
    }
    return true;
  };
  sp();
  if (i === s.length) return out;
  for (;;) {
    const k = key();
    if (k === null) return null;
    let v: string[] | string = '?1';
    if (s[i] === '=') {
      i++;
      if (s[i] === '(') {
        i++;
        const items: string[] = [];
        for (;;) {
          sp();
          if (s[i] === ')') {
            i++;
            break;
          }
          const t = token();
          if (t === null || !TOKEN.test(t)) return null;
          if (!params()) return null;
          items.push(t);
          if (s[i] !== ' ' && s[i] !== ')') return null;
        }
        v = items;
      } else {
        const t = token();
        if (t === null) return null;
        v = t;
      }
    }
    if (!params()) return null;
    out.set(k, v);
    ows();
    if (i === s.length) return out;
    if (s[i] !== ',') return null;
    i++;
    ows();
    if (i === s.length) return null;
  }
}

/**
 * An integrity policy from its header's value (SRI 2, "parse integrity
 * policy"), or null where there is none: no header, one that does not
 * parse, `blocked-destinations` that is no inner list, or `sources` that
 * names one no policy knows of.
 */
export function parseIntegrityPolicy(
  value: string | null | undefined,
): IntegrityPolicy | null {
  if (value === null || value === undefined) return null;
  const dict = dictionaryOf(value);
  if (!dict) return null;
  const blocked = dict.get('blocked-destinations');
  if (!Array.isArray(blocked)) return null;
  const sources = dict.get('sources');
  if (sources !== undefined) {
    if (!Array.isArray(sources)) return null;
    if (sources.some((source) => !SOURCES.has(source))) return null;
  }
  const endpoints = dict.get('endpoints');
  return {
    destinations: new Set(blocked),
    endpoints: Array.isArray(endpoints) ? endpoints : [],
  };
}

/** Whether integrity metadata names a hash of an algorithm SRI knows
 *  (SRI 3.3.3, "parse metadata"), or a signature's key (signature-based
 *  SRI's `ed25519-`, as Chrome takes one). */
export function hasValidMetadata(integrity: string): boolean {
  return integrity
    .split(/[ \t\n\f\r]+/)
    .some((token) => /^(?:sha256|sha384|sha512|ed25519)-/i.test(token));
}

/**
 * Whether a request violates an integrity policy (SRI 2, "should request be
 * blocked by integrity policy"): its destination one the policy holds, its
 * URL of HTTP(S) — a `data:`, a `blob:` or an `about:` script is the
 * document's own — and either no metadata of a known algorithm, or a
 * `no-cors` mode, under which its body could not be checked.
 */
export function integrityViolation(
  policy: IntegrityPolicy | null,
  url: string,
  destination: string,
  mode: string,
  integrity: string,
): boolean {
  if (!policy || !policy.destinations.has(destination)) return false;
  if (!/^https?:/i.test(url)) return false;
  return mode === 'no-cors' || !hasValidMetadata(integrity);
}
