// Decoded images and rebuilt font files kept for the process. A suite that
// loads the same bytes again skips the decode and the WOFF2 rebuild. Each
// cache is bounded by the bytes it holds, and the least recently used entry
// goes first.

const IMAGE_LIMIT = 48 * 1024 * 1024;
const FONT_LIMIT = 16 * 1024 * 1024;

interface Held<T> {
  value: T;
  bytes: number;
}

class Lru<T> {
  private readonly kept = new Map<string, Held<T>>();
  private used = 0;

  constructor(private readonly limit: number) {}

  clear(): void {
    this.kept.clear();
    this.used = 0;
  }

  take(key: string): T | undefined {
    const hit = this.kept.get(key);
    if (!hit) return undefined;
    this.kept.delete(key);
    this.kept.set(key, hit);
    return hit.value;
  }

  keep(key: string, value: T, bytes: number): void {
    if (bytes <= 0 || bytes > this.limit / 2 || this.kept.has(key)) return;
    while (this.used + bytes > this.limit && this.kept.size) {
      const oldest = this.kept.keys().next().value as string;
      const gone = this.kept.get(oldest);
      this.kept.delete(oldest);
      this.used -= gone?.bytes ?? 0;
    }
    this.kept.set(key, { value, bytes });
    this.used += bytes;
  }
}

const images = new Lru<unknown>(IMAGE_LIMIT);
const fonts = new Lru<{ sfnt: Uint8Array | null; invalid: boolean }>(
  FONT_LIMIT,
);
const decoding = new Map<string, Promise<unknown>>();

export function bytesKey(bytes: Uint8Array): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i];
    a = Math.imul(a ^ byte, 0x01000193);
    b = Math.imul(b ^ byte, 0x5bd1e995);
  }
  return `${bytes.length}:${(a >>> 0).toString(16)}:${(b >>> 0).toString(16)}`;
}

export function takeDecodedImage(key: string): unknown {
  return images.take(key);
}

export function keepDecodedImage(
  key: string,
  image: unknown,
  bytes: number,
): void {
  images.keep(key, image, bytes);
}

export function decodedImagePending(key: string): Promise<unknown> | undefined {
  return decoding.get(key);
}

export function holdDecodedImage(key: string, pending: Promise<unknown>): void {
  decoding.set(key, pending);
  // `then` with both arms, never `finally`: what `finally` returns rejects
  // with a decode that failed, and nothing would handle it, so a broken
  // image was an unhandled rejection of the process's
  const done = (): void => {
    if (decoding.get(key) === pending) decoding.delete(key);
  };
  pending.then(done, done);
}

export function takeFontFile(
  key: string,
): { sfnt: Uint8Array | null; invalid: boolean } | undefined {
  return fonts.take(key);
}

export function keepFontFile(
  key: string,
  value: { sfnt: Uint8Array | null; invalid: boolean },
): void {
  const bytes = value.sfnt?.byteLength ?? 1;
  fonts.keep(key, value, bytes);
}

/** Forget everything kept, for a test that holds the decoder: what a held
 *  decoder makes of some bytes is no picture another test should take. */
export function forgetMediaCaches(): void {
  images.clear();
  fonts.clear();
  decoding.clear();
}
