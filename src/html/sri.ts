// Subresource Integrity (SRI 3.3) as the document's own requests are held to
// it: what an `integrity` attribute or a `url()`'s `integrity()` modifier
// names, and whether a body is what it says. Side-effect free, and reaching
// no node module at import, so `<Html>` takes it without the script runtime;
// the runtime's synchronous check (`scripts/integrity.ts`) reads the
// metadata here too.

declare const TextEncoder: new () => { encode(text: string): Uint8Array };

/** The hash functions SRI knows, weakest first (SRI 3.3.4). */
export const SRI_ALGORITHMS = ['sha256', 'sha384', 'sha512'] as const;

/** One hash of an integrity metadata list: its function, by its place in
 *  `SRI_ALGORITHMS`, and its value as written. */
export interface SriHash {
  algorithm: number;
  value: string;
}

/**
 * The hashes integrity metadata names that SRI knows (SRI 3.3.3, "Parse
 * metadata"): of each token, the function before its first `-` and the
 * value after it, its options after a `?` read as nothing. A token of a
 * function it does not know, or whose value is no base64, is passed over.
 */
export function sriHashes(metadata: string): SriHash[] {
  const known: SriHash[] = [];
  for (const token of metadata.split(/[\t\n\f\r ]+/)) {
    const dash = token.indexOf('-');
    if (dash < 0) continue;
    const algorithm = (SRI_ALGORITHMS as readonly string[]).indexOf(
      token.slice(0, dash).toLowerCase(),
    );
    if (algorithm < 0) continue;
    const value = token.slice(dash + 1).split('?')[0];
    if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(value))
      known.push({ algorithm, value });
  }
  return known;
}

/** Whether a digest, as base64, is one of the strongest hashes `known`
 *  names: base64url is read as base64, and padding left off as there, as
 *  browsers read them (SRI 3.3.5). */
export function sriDigestMatches(known: SriHash[], digest: string): boolean {
  const strongest = Math.max(...known.map((m) => m.algorithm));
  const plain = (value: string) =>
    value.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  return known.some(
    (m) => m.algorithm === strongest && plain(m.value) === plain(digest),
  );
}

const DIGEST_NAMES = ['SHA-256', 'SHA-384', 'SHA-512'];

interface Subtle {
  digest(name: string, data: Uint8Array): Promise<ArrayBuffer>;
}
declare const btoa: (text: string) => string;

/**
 * Whether `bytes` match integrity metadata (SRI 3.3.5, "Do bytes match
 * metadataList?"), for a response that may be checked at all: one of no
 * CORS from another origin is not eligible, and fails any metadata that
 * names a hash SRI knows. Metadata that names none holds of anything; else
 * the strongest hash it names decides. Asked of the runtime's
 * `crypto.subtle`, which has a digest on Node and on Bun; where there is
 * none, metadata that names a hash holds of nothing, since nothing can say
 * that it does.
 */
export async function sriMatches(
  metadata: string,
  bytes: Uint8Array | null,
  eligible: boolean,
): Promise<boolean> {
  const known = sriHashes(metadata);
  if (!known.length) return true;
  if (!eligible || !bytes) return false;
  const subtle = (globalThis as { crypto?: { subtle?: Subtle } }).crypto
    ?.subtle;
  if (!subtle) return false;
  const strongest = Math.max(...known.map((m) => m.algorithm));
  const digest = new Uint8Array(
    await subtle.digest(DIGEST_NAMES[strongest], bytes),
  );
  let text = '';
  for (const byte of digest) text += String.fromCharCode(byte);
  return sriDigestMatches(known, btoa(text));
}

/** The bytes a host answered a request with, for its integrity: a script or
 *  a sheet handed over as text is its UTF-8. */
export function answeredBytes(result: unknown): Uint8Array | null {
  const answer = result as { bytes?: Uint8Array; text?: string } | null;
  if (!answer) return null;
  if (answer.bytes instanceof Uint8Array) return answer.bytes;
  return typeof answer.text === 'string'
    ? new TextEncoder().encode(answer.text)
    : null;
}
