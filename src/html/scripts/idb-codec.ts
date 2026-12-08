// IndexedDB keys as text that sorts as the keys do (IndexedDB 3, 2.4.3,
// "compare two keys"): a key's encoding is a string of code units from 0 to
// 255, so two encodings compared with `<` — and two `BLOB`s SQLite compares
// with `memcmp` — come out in the order the keys do. The host keeps records
// and index entries by it and compares nothing else.
//
// Source text as much as a module: the realm is handed `installIdbKeys` by
// `toString()` (`engine.ts`), as it is `installRaster`, so it closes over
// nothing, and the host and the tests import it as they would any function.
// A realm's `Date`, `ArrayBuffer` and arrays are its own, which is why it is
// made again in the realm rather than called across.
//
// The layout, a byte each for the type in the standard's order, then:
//
//   number  0x10, its float64 with its sign bit flipped, or every bit where
//           it is negative, most significant byte first; -0 as 0
//   date    0x20, its time as a number's
//   string  0x30, each code unit — 0x00–0x7E as one byte, the next 0x4000 as
//           two from 0x80, the rest as 0xC0 and two — and 0x00
//   binary  0x40, each byte — 0x00 as 0x01 0x01, 0x01 as 0x01 0x02, the rest
//           as itself — and 0x00
//   array   0x50, each member's encoding, and 0x00
//
// No encoding is a prefix of another's, so a key's encoding followed by
// another's sorts as the pair does: an index entry is its key's encoding and
// then its record's.

/** Keys to text and back. `encode` is handed a valid key alone. */
export interface IdbKeyCodec {
  encode(key: unknown): string;
  decode(text: string): unknown;
}

export function installIdbKeys(): IdbKeyCodec {
  // Every buffer is a typed array and every array handed out is made with
  // own data properties: a page may put a setter on `Object.prototype` for
  // an index, which an array's `push` and an assignment would reach.
  const f64 = new Float64Array(1);
  const u8 = new Uint8Array(f64.buffer);
  // the platform's byte order: a float64's most significant byte first
  const little = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
  /** Codes written so far, grown as needed. */
  let out = new Uint8Array(64);
  let n = 0;
  const room = (more: number): void => {
    if (n + more <= out.length) return;
    const next = new Uint8Array(Math.max(out.length * 2, n + more));
    next.set(out.subarray(0, n));
    out = next;
  };
  const put = (code: number): void => {
    room(1);
    out[n++] = code;
  };
  const numberCodes = (value: number): void => {
    f64[0] = value === 0 ? 0 : value;
    room(8);
    const negative = u8[little ? 7 : 0] & 0x80;
    for (let i = 0; i < 8; i += 1) {
      const b = u8[little ? 7 - i : i];
      out[n++] = negative ? ~b & 0xff : i === 0 ? b | 0x80 : b;
    }
  };
  const numberOf = (text: string, at: number): number => {
    const negative = !(text.charCodeAt(at) & 0x80);
    for (let i = 0; i < 8; i += 1) {
      let b = text.charCodeAt(at + i);
      if (negative) b = ~b & 0xff;
      else if (i === 0) b &= 0x7f;
      u8[little ? 7 - i : i] = b;
    }
    return f64[0];
  };
  const codes = (key: any): void => {
    if (typeof key === 'number') {
      put(0x10);
      numberCodes(key);
    } else if (key instanceof Date) {
      put(0x20);
      numberCodes(key.getTime());
    } else if (typeof key === 'string') {
      room(key.length * 3 + 2);
      out[n++] = 0x30;
      for (let i = 0; i < key.length; i += 1) {
        const c = key.charCodeAt(i);
        if (c < 0x7f) out[n++] = c + 1;
        else if (c < 0x407f) {
          const v = c - 0x7f;
          out[n++] = 0x80 | (v >> 8);
          out[n++] = v & 0xff;
        } else {
          out[n++] = 0xc0;
          out[n++] = c >> 8;
          out[n++] = c & 0xff;
        }
      }
      out[n++] = 0;
    } else if (Array.isArray(key)) {
      put(0x50);
      for (let i = 0; i < key.length; i += 1) codes(key[i]);
      put(0);
    } else {
      const bytes =
        key instanceof ArrayBuffer
          ? new Uint8Array(key)
          : new Uint8Array(key.buffer, key.byteOffset, key.byteLength);
      room(bytes.length * 2 + 2);
      out[n++] = 0x40;
      for (let i = 0; i < bytes.length; i += 1) {
        const b = bytes[i];
        if (b < 2) {
          out[n++] = 1;
          out[n++] = b + 1;
        } else out[n++] = b;
      }
      out[n++] = 0;
    }
  };
  /** A typed array's codes as a string, a run at a time. */
  const textOf = (codes: Uint8Array | Uint16Array, length: number): string => {
    let s = '';
    for (let i = 0; i < length; i += 8192) {
      s += String.fromCharCode.apply(
        null,
        codes.subarray(i, Math.min(length, i + 8192)) as unknown as number[],
      );
    }
    return s;
  };
  /** The key at `at`, and where its encoding ends. */
  const read = (s: string, at: number): [unknown, number] => {
    const tag = s.charCodeAt(at);
    at += 1;
    switch (tag) {
      case 0x10:
        return [numberOf(s, at), at + 8];
      case 0x20:
        return [new Date(numberOf(s, at)), at + 8];
      case 0x30: {
        // no more code units than codes
        const units = new Uint16Array(s.length - at);
        let k = 0;
        for (;;) {
          const c = s.charCodeAt(at);
          if (c === 0) break;
          if (c < 0x80) {
            units[k++] = c - 1;
            at += 1;
          } else if (c < 0xc0) {
            units[k++] = (((c & 0x3f) << 8) | s.charCodeAt(at + 1)) + 0x7f;
            at += 2;
          } else {
            units[k++] = (s.charCodeAt(at + 1) << 8) | s.charCodeAt(at + 2);
            at += 3;
          }
        }
        return [textOf(units, k), at + 1];
      }
      case 0x40: {
        const bytes = new Uint8Array(s.length - at);
        let k = 0;
        for (;;) {
          const c = s.charCodeAt(at);
          if (c === 0) break;
          if (c === 1) {
            bytes[k++] = s.charCodeAt(at + 1) - 1;
            at += 2;
          } else {
            bytes[k++] = c;
            at += 1;
          }
        }
        return [bytes.slice(0, k).buffer, at + 1];
      }
      case 0x50: {
        const items: unknown[] = [];
        let k = 0;
        while (s.charCodeAt(at) !== 0) {
          const [item, next] = read(s, at);
          Object.defineProperty(items, k++, {
            value: item,
            writable: true,
            enumerable: true,
            configurable: true,
          });
          at = next;
        }
        return [items, at + 1];
      }
      default:
        throw new RangeError('Not a key encoding.');
    }
  };
  return {
    encode(key: unknown): string {
      n = 0;
      codes(key);
      const text = textOf(out, n);
      // a buffer a long key grew is not kept for the next
      if (out.length > 4096) out = new Uint8Array(64);
      return text;
    },
    decode(s: string): unknown {
      return read(s, 0)[0];
    },
  };
}

/** The end of an encoding: where the key at 0 stops, which is where an
 *  index entry's record key starts. */
export function idbKeyLength(s: string, at = 0): number {
  const tag = s.charCodeAt(at);
  at += 1;
  if (tag === 0x10 || tag === 0x20) return at + 8;
  if (tag === 0x30) {
    for (;;) {
      const c = s.charCodeAt(at);
      if (c === 0) return at + 1;
      at += c < 0x80 ? 1 : c < 0xc0 ? 2 : 3;
    }
  }
  if (tag === 0x40) {
    for (;;) {
      const c = s.charCodeAt(at);
      if (c === 0) return at + 1;
      at += c === 1 ? 2 : 1;
    }
  }
  if (tag === 0x50) {
    while (s.charCodeAt(at) !== 0) at = idbKeyLength(s, at);
    return at + 1;
  }
  throw new RangeError('Not a key encoding.');
}
