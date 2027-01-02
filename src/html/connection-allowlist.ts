// Connection Allowlists (WICG): `Connection-Allowlist`, a response's list of
// the only places its document may connect to, and
// `Connection-Allowlist-Report-Only`, one that refuses nothing and tells what
// it would have. The header's grammar and what it lets through, alone: a
// document holds one beside its Content Security Policies
// (`scripts/csp-host.ts`), and is asked of it wherever it is asked of them,
// at each hop.
//
// A pattern is a `URLPattern`, the runtime's. One that is an origin and no
// more is compared as one, with none asked for; any other lets nothing
// through where the runtime has no `URLPattern` (Node before 23.8), since a
// policy that cannot be read refuses.

import type { UrlClass } from './scripts/platform.js';

declare const URL: UrlClass;

/** A `Connection-Allowlist` as it was read. */
export interface ConnectionAllowlist {
  /** Each pattern as it was written, `response-origin` the origin it stood
   *  for: what a report lists. */
  patterns: string[];
  /** Whether what was let through may be redirected, wherever to. */
  redirects: boolean;
  /** Whether the document may make peer connections, which name no URL. */
  webrtc: boolean;
  /** The reporting group it tells, or null. */
  reportTo: string | null;
}

interface Pattern {
  test(url: string): boolean;
}

/** A structured field's pieces as far as this header has them (RFC 9651):
 *  a string, a token, and what stands between two. */
const PIECE =
  /[ \t]*(?:"((?:[^"\\]|\\["\\])*)"|([A-Za-z*][\w!#$%&'*+.^`|~:/-]*)|([();=,]))/y;

/** A header's value as the lists it holds, `origin` that of the response it
 *  came with: each an inner list of strings and tokens, with parameters. One
 *  that is no structured list is none, as any such header. */
export function parseConnectionAllowlists(
  value: string,
  origin: string,
): ConnectionAllowlist[] {
  const pieces: { text: string; kind: 'string' | 'token' | 'mark' }[] = [];
  const end = value.trimEnd();
  for (PIECE.lastIndex = 0; PIECE.lastIndex < end.length;) {
    const piece = PIECE.exec(end);
    if (!piece) return [];
    const [, string, token, mark] = piece;
    pieces.push(
      string !== undefined
        ? { text: string.replace(/\\(["\\])/g, '$1'), kind: 'string' }
        : { text: token ?? mark, kind: token ? 'token' : 'mark' },
    );
  }
  let at = 0;
  const mark = (text: string): boolean => {
    const here = pieces[at];
    if (here?.kind !== 'mark' || here.text !== text) return false;
    at += 1;
    return true;
  };
  const out: ConnectionAllowlist[] = [];
  while (at < pieces.length) {
    if ((out.length && !mark(',')) || !mark('(')) return [];
    const list: ConnectionAllowlist = {
      patterns: [],
      redirects: false,
      webrtc: false,
      reportTo: null,
    };
    for (; pieces[at] && pieces[at].kind !== 'mark'; at += 1) {
      const { kind, text } = pieces[at];
      if (kind === 'string') list.patterns.push(text);
      else if (text === 'response-origin') list.patterns.push(origin);
    }
    if (!mark(')')) return [];
    while (mark(';')) {
      const name = pieces[at++];
      if (name?.kind !== 'token') return [];
      if (!mark('=')) continue;
      const said = pieces[at++];
      if (!said || said.kind === 'mark') return [];
      if (name.text === 'redirects') list.redirects = said.text === 'allow';
      else if (name.text === 'webrtc') list.webrtc = said.text === 'allow';
      else if (name.text === 'report-to') list.reportTo = said.text;
    }
    out.push(list);
  }
  return out;
}

/** A list as a header says it, for a worker or a document that inherits it,
 *  whose own origin is another. */
export function connectionAllowlistText(list: ConnectionAllowlist): string {
  const quoted = (text: string) => `"${text.replace(/["\\]/g, '\\$&')}"`;
  return (
    `(${list.patterns.map(quoted).join(' ')})` +
    (list.redirects ? ';redirects=allow' : '') +
    (list.webrtc ? ';webrtc=allow' : '') +
    (list.reportTo ? `;report-to=${quoted(list.reportTo)}` : '')
  );
}

/** The allowlist an `<iframe>`'s `connectionallowlist` requires of its
 *  document, as the request says it, or null where it has none: one that is no
 *  list, a line break in it among the reasons, requires nothing. */
export function requiredAllowlist(
  attribute: string | undefined,
): string | null {
  const text = (attribute ?? '').trim();
  return parseConnectionAllowlists(text, '').length === 1 ? text : null;
}

/** Whether a response has the allowlist its frame requires: one of its own
 *  that lets through no more, or else `'allowed'` where it says the document
 *  around the frame, of the origin `embedder`, may hold it to one. */
export function meetsAllowlist(
  required: string,
  headers: readonly (readonly [string, string])[],
  origin: string,
  embedder: string,
): boolean | 'allowed' {
  const said = (name: string) =>
    headers.filter(([key]) => key.toLowerCase() === name).map(([, v]) => v);
  const [want] = parseConnectionAllowlists(required, origin);
  const has = said('connection-allowlist').flatMap((value) =>
    parseConnectionAllowlists(value, origin),
  );
  if (
    has.some(
      (list) =>
        list.patterns.every((pattern) => want.patterns.includes(pattern)) &&
        (want.redirects || !list.redirects) &&
        (want.webrtc || !list.webrtc),
    )
  ) {
    return true;
  }
  const from = said('allow-connection-allowlist-from').join(',').trim();
  return from === '*' || (from === embedder && embedder !== 'null')
    ? 'allowed'
    : false;
}

const PATTERNS = new WeakMap<ConnectionAllowlist, Pattern[]>();

function patternOf(text: string): Pattern | null {
  try {
    if (new URL(text).origin === text) {
      return {
        test: (url) => new URL(url).origin === text,
      };
    }
  } catch {
    // no URL, which a pattern need not be
  }
  const Pattern = (
    globalThis as { URLPattern?: new (pattern: string) => Pattern }
  ).URLPattern;
  if (!Pattern) return null;
  try {
    return new Pattern(text);
  } catch {
    return null;
  }
}

/** Whether a list lets a document connect to a URL. One no connection is
 *  made for, an `about:`, a `data:` or a `blob:` URL, always may; a
 *  WebSocket's is the `http:` URL its handshake is sent to. */
export function connectionAllowed(
  list: ConnectionAllowlist,
  url: string,
): boolean {
  if (!/^(?:https?|wss?|ftp):/i.test(url)) return true;
  let patterns = PATTERNS.get(list);
  if (!patterns) {
    patterns = list.patterns
      .map(patternOf)
      .filter((pattern) => pattern !== null);
    PATTERNS.set(list, patterns);
  }
  const at = url.replace(/^ws/i, 'http');
  return patterns.some((pattern) => pattern.test(at));
}
