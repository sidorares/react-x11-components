// What `<iframe csp>` asks of the document it shows (Content Security Policy:
// Embedded Enforcement): whether the attribute may be sent, and whether the
// policies a response came with are at least as strict as the one required.
// Policies are compared as text, with no request to ask about, so a source is
// compared with a source: everything the one matches, the other has to.

import { directiveFor, parseCsp } from './csp.js';
import type { CspPolicy } from './csp.js';

/** The longest `csp` a frame sends. */
const LONGEST = 4096;

/** An `<iframe csp>` as it is sent, or null where it is no policy a frame may
 *  require: one that says nothing, holds a character a header may not or a
 *  comma, which would make it two, names no directive, or has the document
 *  report to an address of the embedder's. */
export function requiredCsp(value: string | undefined): string | null {
  const text = value?.trim() ?? '';
  if (!text || text.length > LONGEST || !/^[\t -+\--~]*$/.test(text)) {
    return null;
  }
  for (const piece of text.split(';')) {
    const name = piece.trim().split(/[\t ]+/)[0];
    if (!name) continue;
    if (!/^[a-z0-9-]+$/i.test(name)) return null;
    if (/^report-(?:uri|to)$/i.test(name)) return null;
  }
  return text;
}

/** Whether a response lets the document at `origin` impose its policy. */
export function allowsCspFrom(value: string | null, origin: string): boolean {
  const said = value?.trim();
  return !!said && (said === '*' || said === origin);
}

interface Source {
  scheme: string;
  /** '' for a source that is its scheme alone, and `*` for any host. */
  host: string;
  port: string;
  path: string;
}

const SECURES: Record<string, string> = { http: 'https', ws: 'wss' };
const PORTS: Record<string, string> = {
  http: '80',
  https: '443',
  ws: '80',
  wss: '443',
};
const SOURCE =
  /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*|(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.?|\[[0-9a-f:.]+\])(?::(\*|\d+))?(\/[^?#]*)?$/i;

/** The sources a list names, `'self'` as the origin it is and `*` as the
 *  schemes it stands for. */
function sourcesOf(list: readonly string[], self: string): Source[] {
  const out: Source[] = [];
  const own = /^([a-z][a-z0-9+.-]*):\/\/(\[[^\]]*\]|[^:/]*)(?::(\d+))?/i.exec(
    self,
  );
  const ownScheme = own?.[1].toLowerCase() ?? '';
  for (const item of list) {
    const text = item.toLowerCase();
    if (text === '*') {
      for (const scheme of new Set(['http', 'ws', 'ftp', ownScheme])) {
        if (scheme) out.push({ scheme, host: '', port: '', path: '' });
      }
    } else if (text === "'self'") {
      if (own) {
        out.push({
          scheme: ownScheme,
          host: own[2].toLowerCase(),
          port: own[3] ?? '',
          path: '',
        });
      }
    } else if (/^[a-z][a-z0-9+.-]*:$/.test(text)) {
      out.push({ scheme: text.slice(0, -1), host: '', port: '', path: '' });
    } else {
      const m = SOURCE.exec(item);
      if (!m) continue;
      out.push({
        scheme: m[1]?.toLowerCase() ?? ownScheme,
        host: m[2].toLowerCase(),
        port: m[3] ?? '',
        path: m[4] && m[4] !== '/' ? m[4] : '',
      });
    }
  }
  return out;
}

/** What both of two values match, where `wide` says one matches all the other
 *  does; undefined where they share nothing. */
function narrower<T>(a: T, b: T, wide: (a: T, b: T) => boolean): T | undefined {
  return wide(a, b) ? b : wide(b, a) ? a : undefined;
}

const schemeWide = (a: string, b: string): boolean =>
  a === b || SECURES[a] === b;
const hostWide = (a: string, b: string): boolean =>
  a === b || a === '*' || (a.startsWith('*.') && b.endsWith(a.slice(1)));
const pathWide = (a: string, b: string): boolean =>
  a === b || !a || (a.endsWith('/') && b.startsWith(a));
/** A port said as its scheme's default is, which one upgraded with it is too. */
const portWide = (a: Source, b: Source): boolean => {
  if (a.port === b.port || a.port === '*') return true;
  if (b.port === '*') return false;
  const plain = (s: Source) => !s.port || s.port === PORTS[s.scheme];
  return plain(a) && plain(b);
};

/** The source that matches what two both do, or null where nothing is. */
function intersect(a: Source, b: Source): Source | null {
  const scheme = narrower(a.scheme, b.scheme, schemeWide);
  if (scheme === undefined) return null;
  if (!a.host) return { ...b, scheme };
  if (!b.host) return { ...a, scheme };
  const host = narrower(a.host, b.host, hostWide);
  const path = narrower(a.path, b.path, pathWide);
  const port = narrower(a, b, portWide)?.port;
  if (host === undefined || path === undefined || port === undefined) {
    return null;
  }
  return { scheme, host, port, path };
}

/** Whether a source matches all another does. */
function sourceWide(a: Source, b: Source): boolean {
  if (!schemeWide(a.scheme, b.scheme)) return false;
  if (!a.host) return true;
  return (
    !!b.host &&
    hostWide(a.host, b.host) &&
    portWide(a, b) &&
    pathWide(a.path, b.path)
  );
}

/** What a source list says besides its sources. */
function flagsOf(list: readonly string[], script: boolean) {
  const words = new Set(list.map((item) => item.toLowerCase()));
  const nonces = list.filter((item) => /^'nonce-/i.test(item));
  const hashes = list.filter((item) => /^'sha(?:256|384|512)-/i.test(item));
  const dynamic = script && words.has("'strict-dynamic'");
  return {
    words,
    nonces,
    hashes,
    dynamic,
    /** Any inline script or style at all. */
    inline:
      words.has("'unsafe-inline'") &&
      !nonces.length &&
      !hashes.length &&
      !dynamic,
  };
}

/** Whether a source list lets through all that several do together. */
function listSubsumes(
  required: readonly string[],
  returned: readonly (readonly string[])[],
  /** A script's list, and whether inline code is its to say. */
  script: boolean,
  inlines: boolean,
  self: string,
): boolean {
  const a = flagsOf(required, script);
  const b = returned.map((list) => flagsOf(list, script));
  if (inlines) {
    for (const word of [
      "'unsafe-eval'",
      "'wasm-unsafe-eval'",
      "'unsafe-hashes'",
    ]) {
      if (
        !a.words.has(word) &&
        !(word === "'wasm-unsafe-eval'" && a.words.has("'unsafe-eval'")) &&
        b.every((flags) => flags.words.has(word))
      ) {
        return false;
      }
    }
    const inline = b.every((flags) => flags.inline);
    if (inline && !a.inline) return false;
    // any nonce required stands for any the document may use, and a hash for
    // what it is of alone
    const shared = (pick: 'nonces' | 'hashes'): string[] =>
      b[0][pick].filter((item) =>
        b.every((flags) => flags[pick].includes(item)),
      );
    if (!a.nonces.length && shared('nonces').length) return false;
    if (shared('hashes').some((item) => !a.hashes.includes(item))) return false;
    const dynamic = b.every((flags) => flags.dynamic);
    if (dynamic && !a.dynamic) return false;
    // under `'strict-dynamic'` a list's sources are not read, and so let
    // nothing through
    if (b.some((flags) => flags.dynamic)) return true;
    if (a.dynamic) return !intersection(returned, self).length;
  }
  const wide = sourcesOf(required, self);
  return intersection(returned, self).every((source) =>
    wide.some((from) => sourceWide(from, source)),
  );
}

/** What every one of several lists matches. */
function intersection(
  lists: readonly (readonly string[])[],
  self: string,
): Source[] {
  let out = sourcesOf(lists[0], self);
  for (const list of lists.slice(1)) {
    const next = sourcesOf(list, self);
    out = out.flatMap((a) =>
      next.map((b) => intersect(a, b)).filter((s) => s !== null),
    );
  }
  return out;
}

/** What several `trusted-types` allow together, as one text. */
function namesText(lists: readonly (readonly string[])[]): string {
  const any = (list: readonly string[]) => list.includes('*');
  const names = lists.every(any)
    ? ['*']
    : [...new Set(lists.flat())].filter(
        (name) =>
          !/^['*]/.test(name) &&
          lists.every((list) => any(list) || list.includes(name)),
      );
  // which says nothing where there is no name to repeat
  const twice =
    names.length && lists.every((list) => list.includes("'allow-duplicates'"));
  return [...names.sort(), ...(twice ? ["'allow-duplicates'"] : [])].join(' ');
}

const LISTS = [
  'child-src',
  'connect-src',
  'font-src',
  'frame-src',
  'img-src',
  'manifest-src',
  'media-src',
  'object-src',
  'script-src',
  'script-src-elem',
  'script-src-attr',
  'style-src',
  'style-src-elem',
  'style-src-attr',
  'worker-src',
  'base-uri',
  'form-action',
  'frame-ancestors',
];
const NO_FALLBACK = /^(?:base-uri|form-action|frame-ancestors)$/;

const listOf = (policy: CspPolicy, name: string): string[] | undefined =>
  NO_FALLBACK.test(name) ? policy.get(name) : directiveFor(policy, name);

/** Whether the policies a response came with, `self` its origin, let through
 *  nothing the required one would not. */
export function cspSubsumes(
  required: string,
  returned: readonly CspPolicy[],
  self: string,
): boolean {
  const policy = parseCsp(required);
  for (const name of LISTS) {
    const list = listOf(policy, name);
    if (!list) continue;
    const lists = returned
      .map((other) => listOf(other, name))
      .filter((other) => other !== undefined);
    // a worker's list is the script's where it has none of its own
    const script =
      name.startsWith('script-src') ||
      (name === 'worker-src' &&
        !policy.has('worker-src') &&
        !policy.has('child-src'));
    const inlines = script || name.startsWith('style-src');
    if (!lists.length || !listSubsumes(list, lists, script, inlines, self)) {
      return false;
    }
  }
  const sandbox = policy.get('sandbox');
  if (sandbox) {
    const lists = returned
      .map((other) => other.get('sandbox'))
      .filter((other) => other !== undefined);
    if (
      !lists.length ||
      lists[0].some(
        (flag) =>
          !sandbox.includes(flag) && lists.every((l) => l.includes(flag)),
      )
    ) {
      return false;
    }
  }
  // the names its policies may go by have to be the same ones (tentative)
  const types = policy.get('trusted-types');
  if (types) {
    const lists = returned
      .map((other) => other.get('trusted-types'))
      .filter((other) => other !== undefined);
    if (!lists.length || namesText(lists) !== namesText([types])) return false;
  }
  const forced = policy.get('require-trusted-types-for');
  return (
    !forced?.length ||
    forced.every((sink) =>
      returned.some((other) =>
        other.get('require-trusted-types-for')?.includes(sink),
      ),
    )
  );
}
