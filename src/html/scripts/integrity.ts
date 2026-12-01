// Subresource Integrity (SRI 3.3): whether what a `<script integrity>`
// fetched is what its metadata says. A script that is not is a network
// error, and runs nothing. Pure but for the digest, which is node's.
import { nodeModule } from './platform.js';

interface CryptoModule {
  createHash(name: string): {
    update(
      data: string | Uint8Array,
      encoding?: 'utf8',
    ): { digest(enc: 'base64'): string };
  };
}
const { createHash } = await nodeModule<CryptoModule>('crypto');

/** The hash functions SRI knows, weakest first (SRI 3.3.4). */
const ALGORITHMS = ['sha256', 'sha384', 'sha512'];

/** A body's digest under `algorithm`, as SRI and CSP write one: base64,
 *  of its text as UTF-8, or of its bytes. */
export function digestOf(algorithm: string, text: string | Uint8Array): string {
  return typeof text === 'string'
    ? createHash(algorithm).update(text, 'utf8').digest('base64')
    : createHash(algorithm).update(text).digest('base64');
}

/**
 * Whether `text` matches an `integrity` attribute's metadata (SRI 3.3.5,
 * "Do bytes match metadataList?"), for a response that may be checked at
 * all: one of no CORS, another origin's, is not eligible, and fails any
 * metadata that names a hash it knows. Metadata that names none it knows
 * holds of anything; else the strongest hash it names decides, and one of
 * its values has to be the body's.
 */
export function integrityMatches(
  metadata: string,
  text: string | Uint8Array,
  eligible: boolean,
): boolean {
  const known: { algorithm: number; value: string }[] = [];
  for (const token of metadata.split(/[\t\n\f\r ]+/)) {
    const dash = token.indexOf('-');
    if (dash < 0) continue;
    const algorithm = ALGORITHMS.indexOf(token.slice(0, dash).toLowerCase());
    if (algorithm < 0) continue;
    // options after a `?` are reserved, and read as nothing
    const value = token.slice(dash + 1).split('?')[0];
    known.push({ algorithm, value });
  }
  if (!known.length) return true;
  if (!eligible) return false;
  const strongest = Math.max(...known.map((m) => m.algorithm));
  const digest = digestOf(ALGORITHMS[strongest], text);
  // base64url is read as base64, and padding left off as there, as
  // browsers read them
  const plain = (value: string) =>
    value.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  return known.some(
    (m) => m.algorithm === strongest && plain(m.value) === plain(digest),
  );
}
