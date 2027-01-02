// Signature-based Subresource Integrity (the draft over RFC 9421, HTTP
// Message Signatures): a response its server signed with an Ed25519 key,
// which an `integrity` of `ed25519-<key>` holds it to, whatever its body is
// that day. The signature is of the response's `Unencoded-Digest` and of
// what else its `Signature-Input` names, so it says nothing of the body by
// itself: the digest does, which the body is held to apart.
//
// A signature tagged `ed25519-integrity` is checked whoever asked: one that
// is not its response's is a network error. One malformed is none at all.

interface Subtle {
  importKey(
    format: 'raw',
    key: Uint8Array,
    algorithm: string,
    extractable: boolean,
    uses: string[],
  ): Promise<unknown>;
  verify(
    algorithm: string,
    key: unknown,
    signature: Uint8Array,
    data: Uint8Array,
  ): Promise<boolean>;
}
declare const TextEncoder: new () => { encode(text: string): Uint8Array };
declare const atob: (text: string) => string;
declare const URL: new (url: string) => {
  href: string;
  protocol: string;
  host: string;
  pathname: string;
  search: string;
};

/** What a signature is of: the response, and the request it answers. */
export interface SignedExchange {
  headers: readonly (readonly [string, string])[];
  status: number;
  method: string;
  url: string;
}

/** The bytes of a base64 text, or null where it is none of `length`. */
function bytesOf(text: string, length: number): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null;
  try {
    const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    return bytes.length === length ? bytes : null;
  } catch {
    return null;
  }
}

/** The public keys integrity metadata names, each once, in its order. */
export function integrityKeys(metadata: string): string[] {
  const keys = new Set<string>();
  for (const token of metadata.split(/[\t\n\f\r ]+/)) {
    const m = /^ed25519-([^?]+)/i.exec(token);
    if (m && bytesOf(m[1], 32)) keys.add(m[1]);
  }
  return [...keys];
}

/** What a request that names keys asks its server to sign with. */
export function acceptSignature(metadata: string): string | null {
  const keys = integrityKeys(metadata);
  return keys.length
    ? keys
        .map(
          (key, i) =>
            `sig${i}=("unencoded-digest";sf);keyid="${key}";tag="ed25519-integrity"`,
        )
        .join(', ')
    : null;
}

/** A header's members, parted at the commas that are in no string and in no
 *  list. */
function membersOf(text: string): [label: string, value: string][] {
  const out: [string, string][] = [];
  const member =
    /\s*([a-z*][a-z0-9_.*-]*)=((?:"(?:[^"\\]|\\.)*"|\((?:"(?:[^"\\]|\\.)*"|[^")])*\)|[^",(])*)(?:,|$)/y;
  while (member.lastIndex < text.length) {
    const m = member.exec(text);
    // one that is no structured dictionary is none (RFC 8941, 4.2)
    if (!m) return [];
    out.push([m[1], m[2].trim()]);
  }
  return out;
}

const STRING = '"((?:[^"\\\\]|\\\\.)*)"';
const PARAMETERS = `((?:\\s*;\\s*[a-z*][a-z0-9_.*-]*(?:=(?:"(?:[^"\\\\]|\\\\.)*"|[^";,()\\s]+))?)*)`;

/** An item's parameters, a string's without its quotes. */
function parametersOf(text: string): Map<string, string | true> {
  const out = new Map<string, string | true>();
  for (const m of text.matchAll(
    /;\s*([a-z*][a-z0-9_.*-]*)(?:=(?:"((?:[^"\\]|\\.)*)"|([^";,()\s]+)))?/g,
  )) {
    out.set(m[1], m[2] ?? m[3] ?? true);
  }
  return out;
}

/** What a component named in a signature is of an exchange (RFC 9421, 2), or
 *  null for one this does not know, or `'missing'` for a header that did not
 *  come. */
function componentOf(
  name: string,
  given: Map<string, string | true>,
  exchange: SignedExchange,
): { value: string } | 'missing' | null {
  const said = (value: string) => ({ value });
  const of = (key: string): { value: string } | 'missing' => {
    const values = exchange.headers
      .filter(([k]) => k.toLowerCase() === key)
      .map(([, v]) => v.trim());
    return values.length ? said(values.join(', ')) : 'missing';
  };
  const flags = [...given.keys()].join();
  if (!name.startsWith('@')) {
    // the digest has to be signed as the structured field it is, and no
    // other header as more than its text
    return flags === (name === 'unencoded-digest' ? 'sf' : '')
      ? of(name)
      : null;
  }
  if (name === '@status') return flags ? null : said(String(exchange.status));
  if (flags !== 'req') return null;
  const url = new URL(exchange.url);
  switch (name) {
    case '@method':
      return said(exchange.method);
    case '@authority':
      return said(url.host);
    case '@scheme':
      return said(url.protocol.slice(0, -1));
    case '@path':
      return said(url.pathname);
    case '@query':
      return said(url.search || '?');
    case '@target-uri':
      return said(url.href.replace(/#.*$/, ''));
    default:
      return null;
  }
}

/**
 * The keys a response is signed with for integrity: none where it has no
 * signature of the kind, and null where one it has is not its own, which is
 * a network error whoever asked.
 */
export async function signedKeys(
  exchange: SignedExchange,
): Promise<string[] | null> {
  const field = (name: string): string =>
    exchange.headers
      .filter(([k]) => k.toLowerCase() === name)
      .map(([, v]) => v)
      .join(', ');
  const inputs = field('signature-input');
  if (!inputs) return [];
  const signatures = new Map(membersOf(field('signature')));
  const subtle = (globalThis as { crypto?: { subtle?: Subtle } }).crypto
    ?.subtle;
  const keys: string[] = [];
  const now = Date.now() / 1000;
  for (const [label, input] of membersOf(inputs)) {
    const list = new RegExp(`^\\(([^)]*)\\)${PARAMETERS}$`).exec(input);
    const given = list && parametersOf(list[2]);
    const signature = /^:([^:]*):$/.exec(signatures.get(label) ?? '');
    if (!given || !signature || given.get('tag') !== 'ed25519-integrity') {
      continue;
    }
    const keyid = String(given.get('keyid') ?? '');
    const key = bytesOf(keyid, 32);
    const signed = bytesOf(signature[1], 64);
    if (!key || !signed) continue;
    const lines: string[] = [];
    const seen = new Set<string>();
    for (const m of list[1].matchAll(
      new RegExp(`${STRING}${PARAMETERS}`, 'g'),
    )) {
      const part = componentOf(m[1], parametersOf(m[2]), exchange);
      // one that signs a header the response has not is not the response's
      if (part === 'missing' && m[1] !== 'unencoded-digest') return null;
      if (part === null || part === 'missing' || seen.has(m[0])) {
        lines.length = 0;
        break;
      }
      seen.add(m[0]);
      lines.push(`${m[0].replace(/\s/g, '')}: ${part.value}`);
    }
    // one that does not sign the digest signs nothing of the body
    if (!lines.some((line) => line.startsWith('"unencoded-digest";sf:'))) {
      continue;
    }
    if (Number(given.get('expires') ?? Infinity) < now || !subtle) return null;
    // as it was sent, but for the space a structured field is written without
    const parameters = input.replace(
      /("(?:[^"\\]|\\.)*")|\s*(;)\s*/g,
      (_all, string: string, semi: string) => string ?? semi,
    );
    lines.push(`"@signature-params": ${parameters}`);
    const own = await subtle
      .importKey('raw', key, 'Ed25519', false, ['verify'])
      .then((made) =>
        subtle.verify(
          'Ed25519',
          made,
          signed,
          new TextEncoder().encode(lines.join('\n')),
        ),
      )
      .catch(() => false);
    if (!own) return null;
    keys.push(keyid);
  }
  return keys;
}
