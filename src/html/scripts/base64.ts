// What a page's scripts look for on `Uint8Array` that a runtime may not have
// yet: base64 and hex (ES2026, "Uint8Array to/from base64") —
// `Uint8Array.fromBase64`, `fromHex`, and `toBase64`, `toHex`,
// `setFromBase64` and `setFromHex` on its prototype. WPT's WebRTC tests read
// a certificate's DER with them, and every one of those threw. Node 24 has
// none of them and Bun 1.4 has its own, which are left where they are.
//
// **This function is source text**, as `installMath` is (`math.ts`): the
// engine hands it to the context through `Function.prototype.toString()`, so
// it closes over nothing, and it runs in every realm the engine makes, before
// any page code. What the methods call as they run they take here, since a
// page may replace any of it. Every step is the proposal's, in its order, so
// that what a page's options object is asked, and when it throws, is a
// browser's; `installDom`'s walk marks the methods as native.

export function installBase64(): void {
  'use strict';
  type Any = any;
  const U8 = Uint8Array;
  if ((U8 as Any).fromBase64 && (U8.prototype as Any).toBase64) return;

  const { apply, defineProperty, getOwnPropertyDescriptor, getPrototypeOf } =
    Reflect;
  const TA: Any = getPrototypeOf(U8.prototype);
  const tagOf = getOwnPropertyDescriptor(TA, Symbol.toStringTag)!.get!;
  const lengthOf = getOwnPropertyDescriptor(TA, 'length')!.get!;
  // ValidateTypedArray: a TypeError for a detached or out-of-bounds view,
  // which `keys()` is the one cheap step that performs
  const validate = TA.keys;
  const charCode = String.prototype.charCodeAt;
  const Syntax = SyntaxError;
  const Type = TypeError;
  const create = Object.create;
  const ALPHABET =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const URL_ALPHABET =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const HEX = '0123456789abcdef';
  // a code unit's value in either alphabet, 64 where it is in none
  const VALUE = new U8(128).fill(64);
  for (let i = 0; i < 64; i++) VALUE[apply(charCode, ALPHABET, [i])] = i;

  const isUint8Array = (o: Any): boolean => {
    if (o === null || (typeof o !== 'object' && typeof o !== 'function')) {
      return false;
    }
    return apply(tagOf, o, []) === 'Uint8Array';
  };
  // ValidateUint8Array
  const own = (o: Any): Any => {
    if (!isUint8Array(o)) throw new Type('this is not a Uint8Array');
    return o;
  };
  // GetOptionsObject
  const optionsOf = (options: Any): Any => {
    if (options === undefined) return create(null);
    if (
      options === null ||
      (typeof options !== 'object' && typeof options !== 'function')
    ) {
      throw new Type('options must be an object');
    }
    return options;
  };
  const alphabetOf = (opts: Any): 'base64' | 'base64url' => {
    const alphabet = opts.alphabet;
    if (alphabet === undefined) return 'base64';
    if (alphabet !== 'base64' && alphabet !== 'base64url') {
      throw new Type('alphabet must be "base64" or "base64url"');
    }
    return alphabet;
  };
  const lastChunkOf = (opts: Any): string => {
    const handling = opts.lastChunkHandling;
    if (handling === undefined) return 'loose';
    if (
      handling !== 'loose' &&
      handling !== 'strict' &&
      handling !== 'stop-before-partial'
    ) {
      throw new Type(
        'lastChunkHandling must be "loose", "strict" or "stop-before-partial"',
      );
    }
    return handling;
  };
  // the view's length, after a TypeError where it is detached or out of
  // bounds (GetUint8ArrayBytes, MakeTypedArrayWithBufferWitnessRecord)
  const lengthIn = (ta: Any): number => {
    apply(validate, ta, []);
    return apply(lengthOf, ta, []);
  };

  interface Decoded {
    read: number;
    bytes: number[];
    error: boolean;
  }
  const isSpace = (c: number): boolean =>
    c === 0x09 || c === 0x0a || c === 0x0c || c === 0x0d || c === 0x20;
  const skipSpace = (s: string, i: number): number => {
    while (i < s.length && isSpace(apply(charCode, s, [i]))) i++;
    return i;
  };
  // DecodeBase64Chunk: what was cut off a partial chunk is an error only
  // where `strict` asks for it
  const decodeChunk = (
    chunk: number[],
    bytes: number[],
    throwOnExtraBits: boolean,
  ): boolean => {
    const n = chunk.length;
    const word =
      (chunk[0] << 18) |
      (chunk[1] << 12) |
      ((n > 2 ? chunk[2] : 0) << 6) |
      (n > 3 ? chunk[3] : 0);
    const b0 = (word >> 16) & 255;
    const b1 = (word >> 8) & 255;
    const b2 = word & 255;
    if (n === 2) {
      if (throwOnExtraBits && b1 !== 0) return false;
      bytes[bytes.length] = b0;
    } else if (n === 3) {
      if (throwOnExtraBits && b2 !== 0) return false;
      bytes[bytes.length] = b0;
      bytes[bytes.length] = b1;
    } else {
      bytes[bytes.length] = b0;
      bytes[bytes.length] = b1;
      bytes[bytes.length] = b2;
    }
    return true;
  };
  // FromBase64
  const fromBase64 = (
    s: string,
    alphabet: string,
    lastChunk: string,
    maxLength: number,
  ): Decoded => {
    const bytes: number[] = [];
    if (maxLength === 0) return { read: 0, bytes, error: false };
    let read = 0;
    let chunk: number[] = [];
    let index = 0;
    const length = s.length;
    const fail = (): Decoded => ({ read, bytes, error: true });
    for (;;) {
      index = skipSpace(s, index);
      if (index === length) {
        if (chunk.length > 0) {
          if (lastChunk === 'stop-before-partial') {
            return { read, bytes, error: false };
          }
          if (lastChunk === 'loose') {
            if (chunk.length === 1) return fail();
            decodeChunk(chunk, bytes, false);
          } else {
            return fail();
          }
        }
        return { read: length, bytes, error: false };
      }
      let c = apply(charCode, s, [index]);
      index++;
      if (c === 0x3d /* = */) {
        if (chunk.length < 2) return fail();
        index = skipSpace(s, index);
        if (chunk.length === 2) {
          if (index === length) {
            if (lastChunk === 'stop-before-partial') {
              return { read, bytes, error: false };
            }
            return fail();
          }
          if (apply(charCode, s, [index]) === 0x3d) {
            index = skipSpace(s, index + 1);
          }
        }
        if (index < length) return fail();
        if (!decodeChunk(chunk, bytes, lastChunk === 'strict')) return fail();
        return { read: length, bytes, error: false };
      }
      if (alphabet === 'base64url') {
        if (c === 0x2b /* + */ || c === 0x2f /* / */) return fail();
        if (c === 0x2d /* - */) c = 0x2b;
        else if (c === 0x5f /* _ */) c = 0x2f;
      }
      const value = c < 128 ? VALUE[c] : 64;
      if (value === 64) return fail();
      const remaining = maxLength - bytes.length;
      if (
        (remaining === 1 && chunk.length === 2) ||
        (remaining === 2 && chunk.length === 3)
      ) {
        return { read, bytes, error: false };
      }
      chunk[chunk.length] = value;
      if (chunk.length === 4) {
        decodeChunk(chunk, bytes, false);
        chunk = [];
        read = index;
        if (bytes.length === maxLength) return { read, bytes, error: false };
      }
    }
  };
  const hexValue = (c: number): number => {
    if (c >= 0x30 && c <= 0x39) return c - 0x30;
    if (c >= 0x41 && c <= 0x46) return c - 0x37;
    if (c >= 0x61 && c <= 0x66) return c - 0x57;
    return -1;
  };
  // FromHex
  const fromHex = (s: string, maxLength: number): Decoded => {
    const length = s.length;
    const bytes: number[] = [];
    let read = 0;
    if (length % 2 !== 0) return { read: 0, bytes, error: true };
    while (read < length && bytes.length < maxLength) {
      const hi = hexValue(apply(charCode, s, [read]));
      const lo = hexValue(apply(charCode, s, [read + 1]));
      if (hi < 0 || lo < 0) return { read, bytes, error: true };
      read += 2;
      bytes[bytes.length] = (hi << 4) | lo;
    }
    return { read, bytes, error: false };
  };
  const made = (bytes: number[]): Uint8Array => {
    const out = new U8(bytes.length);
    for (let i = 0; i < bytes.length; i++) out[i] = bytes[i];
    return out;
  };
  const written = (into: Any, d: Decoded): Any => {
    for (let i = 0; i < d.bytes.length; i++) into[i] = d.bytes[i];
    if (d.error) throw new Syntax('the string is not valid');
    // data properties, which no setter a page put on `Object.prototype`
    // hears
    return { read: d.read, written: d.bytes.length };
  };
  const MAX = 2 ** 53 - 1;

  const statics = {
    fromBase64(string: Any, options: Any = undefined): Uint8Array {
      if (typeof string !== 'string') throw new Type('expected a string');
      const opts = optionsOf(options);
      const alphabet = alphabetOf(opts);
      const lastChunk = lastChunkOf(opts);
      const d = fromBase64(string, alphabet, lastChunk, MAX);
      if (d.error) throw new Syntax('the string is not valid base64');
      return made(d.bytes);
    },
    fromHex(string: Any): Uint8Array {
      if (typeof string !== 'string') throw new Type('expected a string');
      const d = fromHex(string, MAX);
      if (d.error) throw new Syntax('the string is not valid hex');
      return made(d.bytes);
    },
  };
  const methods = {
    toBase64(this: Any, options: Any = undefined): string {
      const o = own(this);
      const opts = optionsOf(options);
      const alphabet = alphabetOf(opts) === 'base64' ? ALPHABET : URL_ALPHABET;
      const omitPadding = !!opts.omitPadding;
      const n = lengthIn(o);
      let out = '';
      let i = 0;
      for (; i + 2 < n; i += 3) {
        const w = (o[i] << 16) | (o[i + 1] << 8) | o[i + 2];
        out +=
          alphabet[(w >> 18) & 63] +
          alphabet[(w >> 12) & 63] +
          alphabet[(w >> 6) & 63] +
          alphabet[w & 63];
      }
      if (n - i === 1) {
        const w = o[i] << 16;
        out += alphabet[(w >> 18) & 63] + alphabet[(w >> 12) & 63];
        if (!omitPadding) out += '==';
      } else if (n - i === 2) {
        const w = (o[i] << 16) | (o[i + 1] << 8);
        out +=
          alphabet[(w >> 18) & 63] +
          alphabet[(w >> 12) & 63] +
          alphabet[(w >> 6) & 63];
        if (!omitPadding) out += '=';
      }
      return out;
    },
    toHex(this: Any): string {
      const o = own(this);
      const n = lengthIn(o);
      let out = '';
      for (let i = 0; i < n; i++) out += HEX[o[i] >> 4] + HEX[o[i] & 15];
      return out;
    },
    setFromBase64(this: Any, string: Any, options: Any = undefined): Any {
      const into = own(this);
      if (typeof string !== 'string') throw new Type('expected a string');
      const opts = optionsOf(options);
      const alphabet = alphabetOf(opts);
      const lastChunk = lastChunkOf(opts);
      const byteLength = lengthIn(into);
      return written(into, fromBase64(string, alphabet, lastChunk, byteLength));
    },
    setFromHex(this: Any, string: Any): Any {
      const into = own(this);
      if (typeof string !== 'string') throw new Type('expected a string');
      const byteLength = lengthIn(into);
      return written(into, fromHex(string, byteLength));
    },
  };
  for (const [target, source] of [
    [U8, statics],
    [U8.prototype, methods],
  ] as const) {
    for (const name of Object.keys(source)) {
      if ((target as Any)[name]) continue;
      defineProperty(target, name, {
        writable: true,
        configurable: true,
        enumerable: false,
        value: (source as Any)[name],
      });
    }
  }
}
