// `Cross-Origin-Opener-Policy` (HTML 7.1.3): what a response says of the window
// it comes to, and whether that takes the window out of its browsing context
// group. `./popups.ts` is what acts on it.
//
// Pure, read from the headers alone, and asked by the host alone: a page's
// realm hears that a window has gone, and nothing of why.
import { headerList } from './sandbox.js';

declare const URL: new (url: string, base?: string) => { href: string };

/** What a document asks of the windows around it (HTML, "opener policy
 *  value"). `same-origin-plus-coep` is `same-origin` with a
 *  `Cross-Origin-Embedder-Policy` that isolates, which no header says alone. */
export type OpenerPolicy =
  | 'unsafe-none'
  | 'same-origin-allow-popups'
  | 'same-origin'
  | 'same-origin-plus-coep'
  | 'noopener-allow-popups';

/** A response, or a document, as this asks about it: its policy and its
 *  origin, `null` for an opaque one. */
export interface PolicyOf {
  value: OpenerPolicy;
  origin: string;
  /** Where the document reports a group switch to, where it says
   *  (`openerReportingOf`). */
  reporting?: OpenerReporting;
}

/** What a response's opener policy reports, and where (HTML 7.1.3.1, an
 *  opener policy's reporting endpoint and report-only value): its URL, its
 *  `Cross-Origin-Opener-Policy-Report-Only` value, and the endpoints its
 *  `report-to` names, resolved against its `Reporting-Endpoints`. */
export interface OpenerReporting {
  url: string;
  reportOnly: OpenerPolicy;
  endpoint: string | null;
  reportOnlyEndpoint: string | null;
}

/** A report of a group switch to send, its endpoint and its JSON. */
export interface CoopReport {
  endpoint: string;
  body: string;
}

/** A response on the way to a document, that redirected it. */
export type { HtmlDocumentHop as DocumentHop } from '../network.js';

/** What starts a token (RFC 9651, 4.2.6), and what goes on with one. */
const TOKEN_START = /[A-Za-z*]/;
const TOKEN = /[!#$%&'*+\-.^_`|~0-9A-Za-z:/]/;
/** What starts a parameter's key, and what goes on with one. */
const KEY_START = /[a-z*]/;
const KEY = /[a-z0-9_\-.*]/;

/** A cursor over a field (RFC 9651, 4.2). Each `read` answers whether what it
 *  read parsed, and leaves the cursor past it. */
class Field {
  at = 0;
  constructor(readonly text: string) {}

  /** The character under the cursor, or `''` at the end: a method, since a
   *  getter's narrowing outlives the step that moves it. */
  char(): string {
    return this.text[this.at] ?? '';
  }

  spaces(): void {
    while (this.char() === ' ') this.at += 1;
  }

  /** As many characters as `test` takes, and how many that came to. */
  private _run(test: RegExp): number {
    const from = this.at;
    while (this.char() && test.test(this.char())) this.at += 1;
    return this.at - from;
  }

  /** A bare item (4.2.3.1): what it is a token of, or `''` for any other
   *  type, and null where it does not parse. */
  bare(): string | null {
    const c = this.char();
    if (c && TOKEN_START.test(c)) {
      const from = this.at;
      this._run(TOKEN);
      return this.text.slice(from, this.at);
    }
    return this._other(c) ? '' : null;
  }

  /** A bare item of any type but a token. */
  private _other(c: string): boolean {
    if (c === '"') return this._string();
    if (c === ':') return this._bytes();
    if (c === '?') return this._boolean();
    if (c === '%') return this._display();
    if (c === '@') this.at += 1;
    return this._number();
  }

  /** An integer or a decimal (4.2.4). */
  private _number(): boolean {
    if (this.char() === '-') this.at += 1;
    const whole = this._run(/[0-9]/);
    if (!whole) return false;
    if (this.char() !== '.') return whole <= 15;
    this.at += 1;
    const part = this._run(/[0-9]/);
    return whole <= 12 && part >= 1 && part <= 3;
  }

  /** A string (4.2.5): printable ASCII, with `\"` and `\\` its only escapes. */
  private _string(): boolean {
    this.at += 1;
    for (; this.at < this.text.length; this.at += 1) {
      const c = this.char();
      if (c === '"') {
        this.at += 1;
        return true;
      }
      if (c === '\\') {
        this.at += 1;
        if (this.char() !== '"' && this.char() !== '\\') return false;
      } else if (c < ' ' || c > '~') return false;
    }
    return false;
  }

  /** A byte sequence (4.2.7): base64 between colons. */
  private _bytes(): boolean {
    this.at += 1;
    this._run(/[A-Za-z0-9+/=]/);
    if (this.char() !== ':') return false;
    this.at += 1;
    return true;
  }

  /** A boolean (4.2.8). */
  private _boolean(): boolean {
    this.at += 1;
    if (this.char() !== '0' && this.char() !== '1') return false;
    this.at += 1;
    return true;
  }

  /** A display string (RFC 9651, 4.2.10): `%"`, printable ASCII and `%xx` in
   *  lower case, and a `"`. */
  private _display(): boolean {
    this.at += 1;
    if (this.char() !== '"') return false;
    this.at += 1;
    for (; this.at < this.text.length; this.at += 1) {
      const c = this.char();
      if (c === '"') {
        this.at += 1;
        return true;
      }
      if (c === '%') {
        if (!/^[0-9a-f]{2}/.test(this.text.slice(this.at + 1))) return false;
        this.at += 2;
      } else if (c < ' ' || c > '~') return false;
    }
    return false;
  }

  /** An item's parameters (4.2.3.2). */
  parameters(): boolean {
    while (this.char() === ';') {
      this.at += 1;
      this.spaces();
      if (!this.char() || !KEY_START.test(this.char())) return false;
      this._run(KEY);
      if (this.char() === '=') {
        this.at += 1;
        if (this.bare() === null) return false;
      }
    }
    return true;
  }
}

/**
 * A field read as a structured item, RFC 9651's rules: what it is a token of,
 * or null where it is no such thing, which is the same news here as a field
 * that does not parse (HTML: "parsedItem is not null and parsedItem[0] is a
 * token"). Case counts, and two values of one header are a list and so no
 * item: `same-origin, same-origin` is nothing.
 */
export function itemToken(value: string): string | null {
  // HTTP's whitespace around a field is no part of it; what parsing a field
  // takes off is its spaces, and a tab inside is an error
  const text = value.replace(/^[\t ]+|[\t ]+$/g, '');
  // eslint-disable-next-line no-control-regex
  if (/[^\x00-\x7f]/.test(text)) return null;
  const field = new Field(text);
  const bare = field.bare();
  if (!bare || !field.parameters()) return null;
  field.spaces();
  return field.at === text.length ? bare : null;
}

/** Whether a field read as a structured item is the boolean true (RFC 9651,
 *  4.2.8), whatever parameters it has: `?1;a=b` is, and `?0`, `"?1"`, `1` and
 *  `(?1)` are not. */
export function itemIsTrue(value: string): boolean {
  const text = value.replace(/^[\t ]+|[\t ]+$/g, '');
  if (!text.startsWith('?1')) return false;
  const field = new Field(text);
  if (field.bare() === null || !field.parameters()) return false;
  field.spaces();
  return field.at === text.length;
}

/** Whether a response's `Cross-Origin-Embedder-Policy` is one a document can
 *  be cross-origin isolated under (HTML, "compatible with cross-origin
 *  isolation"). */
function embedderIsolates(headers: [string, string][]): boolean {
  const raw = headerList(headers, 'cross-origin-embedder-policy');
  const token = raw === null ? null : itemToken(raw);
  return token === 'require-corp' || token === 'credentialless';
}

/** A document's embedder policy value (HTML 7.1.4). */
export type EmbedderPolicy = 'unsafe-none' | 'require-corp' | 'credentialless';

/** What a response's `Cross-Origin-Embedder-Policy` makes its document's
 *  embedder policy (HTML, "obtain an embedder policy"): nothing outside a
 *  secure context, and nothing but its two values. */
export function embedderPolicyOf(
  headers: [string, string][],
  secure: boolean,
): EmbedderPolicy {
  if (!secure) return 'unsafe-none';
  const raw = headerList(headers, 'cross-origin-embedder-policy');
  const token = raw === null ? null : itemToken(raw);
  return token === 'require-corp' || token === 'credentialless'
    ? token
    : 'unsafe-none';
}

/** A response's embedder policy and its report-only one, each with the
 *  `report-to` group it names (HTML, "obtain an embedder policy"): what the
 *  violations of either are reported to. */
export interface EmbedderReporting {
  value: EmbedderPolicy;
  reportTo: string | null;
  reportOnly: EmbedderPolicy;
  reportOnlyTo: string | null;
}

export function embedderReportingOf(
  headers: [string, string][],
  secure: boolean,
): EmbedderReporting {
  const read = (name: string): [EmbedderPolicy, string | null] => {
    if (!secure) return ['unsafe-none', null];
    const raw = headerList(headers, name);
    const token = raw === null ? null : itemToken(raw);
    return token === 'require-corp' || token === 'credentialless'
      ? [token, reportToOf(raw)]
      : ['unsafe-none', null];
  };
  const [value, reportTo] = read('cross-origin-embedder-policy');
  const [reportOnly, reportOnlyTo] = read(
    'cross-origin-embedder-policy-report-only',
  );
  return { value, reportTo, reportOnly, reportOnlyTo };
}

/** What a response's `Document-Isolation-Policy` holds its document's
 *  subresources to, as the embedder policy of the same kind would (WICG's
 *  Document Isolation Policy): nothing outside a secure context. A document
 *  with one is cross-origin isolated by itself, in an agent cluster of its
 *  origin and its policy, whatever is around it and whatever it frames. */
const ISOLATION_POLICIES: Record<string, EmbedderPolicy | undefined> = {
  'isolate-and-require-corp': 'require-corp',
  'isolate-and-credentialless': 'credentialless',
};

/** A response's isolation policy and its report-only one, as
 *  `embedderReportingOf` reads the embedder's. */
export function isolationReportingOf(
  headers: [string, string][],
  secure: boolean,
): EmbedderReporting {
  const read = (name: string): [EmbedderPolicy, string | null] => {
    const raw = secure ? headerList(headers, name) : null;
    const value = ISOLATION_POLICIES[(raw !== null && itemToken(raw)) || ''];
    return value ? [value, reportToOf(raw!)] : ['unsafe-none', null];
  };
  const [value, reportTo] = read('document-isolation-policy');
  const [reportOnly, reportOnlyTo] = read(
    'document-isolation-policy-report-only',
  );
  return { value, reportTo, reportOnly, reportOnlyTo };
}

export function isolationPolicyOf(
  headers: [string, string][],
  secure: boolean,
): EmbedderPolicy {
  return isolationReportingOf(headers, secure).value;
}

/** What a response's two policies hold its document's own `no-cors`
 *  subresources to: the stricter. */
export function resourcePolicyOf(
  headers: [string, string][],
  secure: boolean,
): EmbedderPolicy {
  const both = [
    embedderPolicyOf(headers, secure),
    isolationPolicyOf(headers, secure),
  ];
  return both.includes('require-corp')
    ? 'require-corp'
    : both.includes('credentialless')
      ? 'credentialless'
      : 'unsafe-none';
}

/**
 * What a response asks of the windows around it (HTML, "obtain an opener
 * policy"). `secure` is whether its address is a secure context, which COOP
 * says nothing outside of. `Cross-Origin-Opener-Policy-Report-Only` changes
 * nothing a page sees, and only reports (`openerReportingOf`).
 */
export function openerPolicyOf(
  headers: [string, string][],
  secure: boolean,
): OpenerPolicy {
  if (!secure) return 'unsafe-none';
  const raw = headerList(headers, 'cross-origin-opener-policy');
  switch (raw === null ? null : itemToken(raw)) {
    case 'same-origin':
      return embedderIsolates(headers)
        ? 'same-origin-plus-coep'
        : 'same-origin';
    case 'same-origin-allow-popups':
      return 'same-origin-allow-popups';
    case 'noopener-allow-popups':
      return 'noopener-allow-popups';
    default:
      return 'unsafe-none';
  }
}

/** Whether two origins are one: an opaque origin is no other's. */
const sameOrigin = (a: string, b: string): boolean => a === b && a !== 'null';

/** A structured item's `report-to` parameter, where it is a string (HTML,
 *  "obtain an opener policy": a token or anything else names nothing). */
function reportToOf(raw: string | null): string | null {
  if (raw === null || itemToken(raw) === null) return null;
  const m = /;\s*report-to\s*=\s*"((?:[^"\\]|\\.)*)"/.exec(raw);
  return m ? m[1].replace(/\\(.)/g, '$1') : null;
}

/** The opener policy a value of `Cross-Origin-Opener-Policy-Report-Only`
 *  comes to, `same-origin` with a COEP of either kind being
 *  `same-origin-plus-coep`. */
function reportOnlyOf(
  headers: [string, string][],
  secure: boolean,
): OpenerPolicy {
  if (!secure) return 'unsafe-none';
  const raw = headerList(headers, 'cross-origin-opener-policy-report-only');
  switch (raw === null ? null : itemToken(raw)) {
    case 'same-origin': {
      const ro = headerList(
        headers,
        'cross-origin-embedder-policy-report-only',
      );
      const token = ro === null ? null : itemToken(ro);
      return embedderIsolates(headers) ||
        token === 'require-corp' ||
        token === 'credentialless'
        ? 'same-origin-plus-coep'
        : 'same-origin';
    }
    case 'same-origin-allow-popups':
      return 'same-origin-allow-popups';
    case 'noopener-allow-popups':
      return 'noopener-allow-popups';
    default:
      return 'unsafe-none';
  }
}

/** What a response's opener policy reports, and where (`OpenerReporting`).
 *  `endpoints` is its `Reporting-Endpoints`, by group, as written. */
export function openerReportingOf(
  headers: [string, string][],
  url: string,
  secure: boolean,
  endpoints: Map<string, string>,
): OpenerReporting {
  const resolve = (group: string | null): string | null => {
    const at = group === null ? undefined : endpoints.get(group);
    if (!secure || !at) return null;
    try {
      return new URL(at, url).href;
    } catch {
      return null;
    }
  };
  return {
    url,
    reportOnly: reportOnlyOf(headers, secure),
    endpoint: resolve(
      reportToOf(headerList(headers, 'cross-origin-opener-policy')),
    ),
    reportOnlyEndpoint: resolve(
      reportToOf(headerList(headers, 'cross-origin-opener-policy-report-only')),
    ),
  };
}

/**
 * HTML, "check if enforcing report-only COOP would require a browsing context
 * group switch": the two policies' report-only values would, where enforcing
 * either one's report-only value against the other's value would.
 */
export function reportOnlyRequiresSwitch(
  initial: boolean,
  active: PolicyOf,
  response: PolicyOf,
): boolean {
  const ro = (p: PolicyOf): PolicyOf => ({
    value: p.reporting?.reportOnly ?? 'unsafe-none',
    origin: p.origin,
  });
  if (!requiresGroupSwitch(initial, ro(active), ro(response))) return false;
  return (
    requiresGroupSwitch(initial, active, ro(response)) ||
    requiresGroupSwitch(initial, ro(active), response)
  );
}

/**
 * The violation reports a navigation's responses send where they take a
 * window out of a group of more than one, or would under their report-only
 * values (HTML 7.1.3.4, "enforce a response's opener policy", and its two
 * "queue a violation report for browsing context group switch"): to the
 * response's endpoint a `navigation-to-response`, and to the document's it
 * leaves a `navigation-from-response`, where that document is of the
 * navigation's source's origin. `referrer` is the first request's.
 */
export function groupSwitchReports(
  initial: boolean,
  active: PolicyOf,
  responses: readonly PolicyOf[],
  source: string,
  referrer: string,
): CoopReport[] {
  const out: CoopReport[] = [];
  let current = active;
  let navigationSource = sameOrigin(active.origin, source);
  responses.forEach((response, i) => {
    for (const disposition of ['enforce', 'reporting'] as const) {
      const switches =
        disposition === 'enforce'
          ? requiresGroupSwitch(initial, current, response)
          : reportOnlyRequiresSwitch(initial, current, response);
      if (!switches) continue;
      const to = response.reporting;
      const toEndpoint =
        disposition === 'enforce' ? to?.endpoint : to?.reportOnlyEndpoint;
      if (to && toEndpoint) {
        out.push(
          coopReport(toEndpoint, to.url, {
            disposition,
            effectivePolicy:
              disposition === 'enforce' ? response.value : to.reportOnly,
            previousResponseURL:
              current.reporting && sameOrigin(current.origin, response.origin)
                ? current.reporting.url
                : '',
            referrer: i === 0 ? referrer : '',
            type: 'navigation-to-response',
          }),
        );
      }
      const from = current.reporting;
      const fromEndpoint =
        disposition === 'enforce' ? from?.endpoint : from?.reportOnlyEndpoint;
      if (from && fromEndpoint && navigationSource) {
        out.push(
          coopReport(fromEndpoint, from.url, {
            disposition,
            effectivePolicy:
              disposition === 'enforce' ? current.value : from.reportOnly,
            nextResponseURL: to?.url ?? '',
            type: 'navigation-from-response',
          }),
        );
      }
    }
    current = response;
    navigationSource = true;
  });
  return out;
}

/** A window as an access between two windows of a group reports it
 *  (`accessReports`): the document it shows, its top-level document's
 *  policy, and what its top-level window had as it was made. */
export interface AccessSide {
  url: string;
  origin: string;
  /** Its top-level document's opener policy's reporting, where it says. */
  reporting: OpenerReporting | null;
  /** Its top-level document's referrer. */
  referrer: string;
  /** Its top-level window's initial URL (HTML, "initial URL"). */
  initialUrl: string | null;
  /** The origin of the document that opened its top-level window, as it
   *  was then (HTML, "opener origin at creation"). */
  openerOrigin: string | null;
}

/** One side's report of an access, to its endpoint and to its observers. */
export interface AccessReport {
  url: string;
  endpoint: string | null;
  body: Record<string, unknown>;
}

/** A URL as a report holds it (HTML, "sanitize a URL to send in a
 *  report"): no credentials and no fragment. */
function sanitized(url: string): string {
  try {
    const u = new URL(url) as unknown as {
      username: string;
      password: string;
      hash: string;
      href: string;
    };
    u.username = '';
    u.password = '';
    u.hash = '';
    return u.href;
  } catch {
    return url;
  }
}

/**
 * The reports of an access between two windows whose top-level windows are in
 * one browsing context group and two virtual ones (HTML 7.1.3.3, "queue
 * violation reports for accesses"): to the accessor's an
 * `access-from-coop-page-to-*`, with where the page's script was, and to the
 * accessed one's an `access-to-coop-page-from-*`, each only where that side's
 * top-level document has a report-only policy. The names are Chromium's,
 * which WPT reads.
 */
export function accessReports(
  relation: 'opener' | 'openee' | 'other',
  property: string,
  accessor: AccessSide,
  accessed: AccessSide,
  where: { sourceFile?: string; lineNumber?: number; columnNumber?: number },
): { from: AccessReport | null; to: AccessReport | null } {
  const same = (a: string | null, b: string | null): boolean =>
    !!a && !!b && sameOrigin(a, b);
  const urlOf = (self: AccessSide, other: AccessSide): string =>
    same(self.origin, other.origin) ? sanitized(other.url) : '';
  const initialOf = (self: AccessSide, popup: AccessSide): string =>
    same(self.origin, popup.openerOrigin) && popup.initialUrl
      ? sanitized(popup.initialUrl)
      : '';
  const side = (
    self: AccessSide,
    type: string,
    fields: Record<string, unknown>,
  ): AccessReport | null => {
    const r = self.reporting;
    if (!r || r.reportOnly === 'unsafe-none') return null;
    return {
      url: r.url,
      endpoint: r.reportOnlyEndpoint,
      body: {
        disposition: 'reporting',
        effectivePolicy: r.reportOnly,
        property,
        ...fields,
        type,
      },
    };
  };
  const at = {
    ...(where.sourceFile ? { sourceFile: where.sourceFile } : {}),
    ...(where.lineNumber ? { lineNumber: where.lineNumber } : {}),
    ...(where.columnNumber ? { columnNumber: where.columnNumber } : {}),
  };
  if (relation === 'opener') {
    return {
      from: side(accessor, 'access-from-coop-page-to-openee', {
        ...at,
        openeeURL: urlOf(accessor, accessed),
        initialPopupURL: initialOf(accessor, accessed),
      }),
      to: side(accessed, 'access-to-coop-page-from-opener', {
        openerURL: urlOf(accessed, accessor),
        referrer: accessed.referrer,
      }),
    };
  }
  if (relation === 'openee') {
    return {
      from: side(accessor, 'access-from-coop-page-to-opener', {
        ...at,
        openerURL: urlOf(accessor, accessed),
        referrer: accessor.referrer,
      }),
      to: side(accessed, 'access-to-coop-page-from-openee', {
        openeeURL: urlOf(accessed, accessor),
        initialPopupURL: initialOf(accessed, accessor),
      }),
    };
  }
  return {
    from: side(accessor, 'access-from-coop-page-to-other', {
      ...at,
      otherDocumentURL: urlOf(accessor, accessed),
    }),
    to: side(accessed, 'access-to-coop-page-from-other', {
      otherDocumentURL: urlOf(accessed, accessor),
    }),
  };
}

/** A report of type `coop`, as the Reporting API sends it. */
function coopReport(
  endpoint: string,
  url: string,
  body: Record<string, string>,
): CoopReport {
  return {
    endpoint,
    body: JSON.stringify([{ type: 'coop', age: 0, url, user_agent: '', body }]),
  };
}

/** HTML, "match opener policy values". */
export function policiesMatch(a: PolicyOf, b: PolicyOf): boolean {
  if (a.value === 'unsafe-none' && b.value === 'unsafe-none') return true;
  if (a.value === 'unsafe-none' || b.value === 'unsafe-none') return false;
  return a.value === b.value && sameOrigin(a.origin, b.origin);
}

/**
 * HTML, "check if COOP values require a browsing context group switch", with
 * "check if popup COOP values require" for `initial`: the window still shows
 * the `about:blank` it opened with, which a `same-origin-allow-popups` opener
 * lets go anywhere with no policy of its own. That is the rule a popup login
 * stands on: the opener keeps its window through a provider's pages.
 */
export function requiresGroupSwitch(
  initial: boolean,
  active: PolicyOf,
  response: PolicyOf,
): boolean {
  if (initial) {
    if (response.value === 'noopener-allow-popups') return true;
    if (
      (active.value === 'same-origin-allow-popups' ||
        active.value === 'noopener-allow-popups') &&
      response.value === 'unsafe-none'
    ) {
      return false;
    }
  }
  return !policiesMatch(active, response);
}

/**
 * Whether a navigation's responses take a window out of its group: each is
 * held to the one before it (HTML, "enforce a response's opener policy"), the
 * first to the document the window shows, and once one has, none puts it back.
 * So a redirect's own policy counts, whatever the last response says.
 */
export function leavesGroup(
  initial: boolean,
  active: PolicyOf,
  responses: readonly PolicyOf[],
): boolean {
  let leaves = false;
  let current = active;
  for (const response of responses) {
    if (requiresGroupSwitch(initial, current, response)) leaves = true;
    current = response;
  }
  return leaves;
}

/**
 * Which of a navigation's responses a window's sandboxing flags turn down, or
 * null: a response with a policy is a network error there, since a document
 * cannot be given a clean slate and sandboxed at once (HTML, "create navigation
 * params by fetching"), and what comes after it is never read. Those are the
 * window's flags, and not a response's own `sandbox`: HTML's text counts both,
 * and Chrome and Safari load such a document with an opaque origin, which is
 * what WPT holds to (`coop-navigate-same-origin-csp-sandbox.html`).
 */
export function refusedAt(
  flags: number,
  responses: readonly PolicyOf[],
): number | null {
  if (!flags) return null;
  const at = responses.findIndex((r) => r.value !== 'unsafe-none');
  return at < 0 ? null : at;
}
