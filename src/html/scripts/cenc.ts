// Common Encryption's samples decrypted (ISO/IEC 23001-7), for the one key
// system here, Clear Key (`eme.ts`), whose keys the page hands over itself:
// what a feed's segments are cut from has to be H.264 and AAC again, since
// the platform's player is handed no key (`feeds.ts`).

import { nodeModule } from './platform.js';
import type { SampleCrypt } from './fmp4.js';

interface Decipher {
  update(data: Uint8Array): Uint8Array;
  setAutoPadding(on: boolean): void;
}
const { createDecipheriv } = await nodeModule<{
  createDecipheriv(name: string, key: Uint8Array, iv: Uint8Array): Decipher;
}>('crypto');

const BLOCK = 16;

/** Whether a scheme is one of the two decrypted here. */
export const decrypts = (scheme: string): boolean =>
  scheme === 'cenc' || scheme === 'cbcs';

/**
 * A sample's bytes decrypted with its key. In `cenc` its encrypted parts are
 * one stream, AES-128 in counter mode (9.4 and 10.1). In `cbcs` each part is a
 * chain of its own from the same vector, of the blocks its pattern says, and
 * what is left past its last whole block is clear (9.6 and 10.4).
 */
export function decryptSample(
  data: Uint8Array,
  by: SampleCrypt,
  key: Uint8Array,
): Uint8Array {
  const out = data.slice();
  const iv = new Uint8Array(BLOCK);
  iv.set(by.iv.subarray(0, BLOCK));
  const parts = by.parts ?? [[0, data.length]];
  const counter =
    by.scheme === 'cenc' ? createDecipheriv('aes-128-ctr', key, iv) : null;
  let at = 0;
  for (const [clear, sealed] of parts) {
    at += clear;
    const end = Math.min(at + sealed, data.length);
    if (counter) {
      if (end > at) out.set(counter.update(data.subarray(at, end)), at);
    } else if (end - at >= BLOCK) {
      const chain = createDecipheriv('aes-128-cbc', key, iv);
      chain.setAutoPadding(false);
      const run = (by.crypt || Infinity) * BLOCK;
      const step = run + by.skip * BLOCK;
      for (let from = at; from + BLOCK <= end; from += step) {
        const whole = Math.min(run, end - from);
        const blocks = data.subarray(from, from + whole - (whole % BLOCK));
        // a pattern's last run is whole or none of it is encrypted
        if (by.skip && blocks.length < run) break;
        out.set(chain.update(blocks), from);
      }
    }
    at = end;
  }
  return out;
}
