// Subresource Integrity (SRI 3.3): whether what a `<script integrity>`
// fetched is what its metadata says. A script that is not is a network
// error, and runs nothing. Pure but for the digest, which is node's.
import { builtinModule } from './platform.js';
import { SRI_ALGORITHMS, sriDigestMatches, sriHashes } from '../sri.js';

interface CryptoModule {
  createHash(name: string): {
    update(
      data: string | Uint8Array,
      encoding?: 'utf8',
    ): { digest(enc: 'base64'): string };
  };
}
const { createHash } = builtinModule<CryptoModule>('crypto');

/** A body's digest under `algorithm`, as SRI and CSP write one: base64,
 *  of its text as UTF-8, or of its bytes. */
export function digestOf(algorithm: string, text: string | Uint8Array): string {
  return typeof text === 'string'
    ? createHash(algorithm).update(text, 'utf8').digest('base64')
    : createHash(algorithm).update(text).digest('base64');
}

/** The algorithms `Unencoded-Digest` names that browsers hold a body to. */
const DIGEST_FIELDS: Record<string, string> = {
  'sha-256': 'sha256',
  'sha-512': 'sha512',
};

/** The digests a response's `Unencoded-Digest` says its body has with its
 *  content coding taken off (HTTP Unencoded Digest), by algorithm: a
 *  structured dictionary of byte sequences, the last of a name standing.
 *  Null where it says none this knows. */
export function unencodedDigests(
  headers: readonly (readonly [string, string])[] | undefined,
): Map<string, string> | null {
  let found: Map<string, string> | null = null;
  for (const [name, value] of headers ?? []) {
    if (name.toLowerCase() !== 'unencoded-digest') continue;
    for (const member of value.split(',')) {
      const m = /^\s*([a-z0-9-]+)=:([A-Za-z0-9+/=]*):\s*(?:;.*)?$/.exec(member);
      const algorithm = m && DIGEST_FIELDS[m[1]];
      if (algorithm) (found ??= new Map()).set(algorithm, m[2]);
    }
  }
  return found;
}

/** Whether a body is what its response's `Unencoded-Digest` says: every
 *  digest it names that this knows has to be its. */
export function unencodedDigestHolds(
  digests: Map<string, string>,
  body: string | Uint8Array,
): boolean {
  for (const [algorithm, value] of digests) {
    if (digestOf(algorithm, body) !== value) return false;
  }
  return true;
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
  const known = sriHashes(metadata);
  if (!known.length) return true;
  if (!eligible) return false;
  const strongest = Math.max(...known.map((m) => m.algorithm));
  return sriDigestMatches(known, digestOf(SRI_ALGORITHMS[strongest], text));
}
