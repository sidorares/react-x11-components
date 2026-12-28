// JPEG XL (ISO/IEC 18181), which no ladder of core's reads: decoded by
// jxl-oxide (`jxl-oxide-wasm`), a decoder in Rust compiled to WebAssembly,
// MIT or Apache-2.0, some 1.7 megabytes installed. It is an optional peer,
// as `ondine` and `quico` are: never installed for anyone, since a page of
// photographs in JPEG XL is what most applications never show, and loaded
// the first time one arrives. Absent, a JPEG XL is an image no decoder here
// reads, which is a failed one, as it is in a browser with no JPEG XL.
//
// jxl-oxide hands over a frame as a PNG it encodes (`encodeToPng`), which
// is made pixels in `jxl-image.ts`. An encode and a decode more than a frame's
// pixels would cost, and the one way out of the module that every runtime
// it runs on agrees about.

/** The optional peer's name. */
export const JXL_MODULE = 'jxl-oxide-wasm';

/** What of jxl-oxide-wasm is used, written out so that the package is in
 *  no type graph where it is not installed. */
interface JxlImageLike {
  feedBytes(bytes: Uint8Array): number;
  tryInit(): boolean;
  render(keyframe?: number | null): JxlRenderLike;
  forceSrgb: boolean;
  readonly loaded: boolean;
  readonly numLoadedKeyframes: number;
  readonly numLoops: number | undefined;
  free(): void;
}
interface JxlRenderLike {
  readonly durationNumerator: number;
  readonly durationDenominator: number;
  readonly iccProfile: Uint8Array;
  free(): void;
  encodeToPng(): Uint8Array;
}
interface JxlModule {
  JxlImage: new () => JxlImageLike;
  initSync(input: { module: Uint8Array }): unknown;
}

/** A JPEG XL file's two signatures (18181-1, 9.1 and 18181-2, 3): a bare
 *  codestream's `FF 0A`, and the container's `JXL ` box. */
export function isJxl(bytes: Uint8Array): boolean {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0x0a) return true;
  const box = [0, 0, 0, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a];
  return (
    bytes.length >= box.length && box.every((byte, i) => bytes[i] === byte)
  );
}

let loading: Promise<JxlModule | null> | null = null;
let installed: boolean | null = null;

/** Whether a JPEG XL decodes here: the decoder is installed, which a
 *  module's synchronous resolution answers, and has not failed to load. A
 *  `<source type="image/jxl">` is asked before anything could load it
 *  (`decodesImageType`). */
export function jxlDecodes(): boolean {
  if (installed === null) {
    try {
      const meta = import.meta as { resolve?(specifier: string): string };
      installed =
        typeof meta.resolve === 'function' && !!meta.resolve(JXL_MODULE);
    } catch {
      installed = false;
    }
  }
  return installed;
}

/**
 * jxl-oxide, where it is installed, or null. Its own initializer fetches
 * its WebAssembly by URL, which no runtime's `fetch` does of a file, so the
 * bytes are read here and handed to `initSync`. The specifiers are
 * variables on purpose, for the reason `quico.ts` gives.
 */
export function loadJxl(): Promise<JxlModule | null> {
  loading ??= (async () => {
    try {
      const specifier = JXL_MODULE;
      const mod = (await import(/* @vite-ignore */ specifier)) as JxlModule;
      const meta = import.meta as { resolve?(specifier: string): string };
      if (typeof meta.resolve !== 'function') return null;
      const where = meta.resolve(`${JXL_MODULE}/module.wasm`);
      const fsName = 'node:fs/promises';
      const urlName = 'node:url';
      const fs = (await import(/* @vite-ignore */ fsName)) as {
        readFile(path: string): Promise<Uint8Array>;
      };
      const url = (await import(/* @vite-ignore */ urlName)) as {
        fileURLToPath(url: string): string;
      };
      mod.initSync({ module: await fs.readFile(url.fileURLToPath(where)) });
      if (typeof mod.JxlImage !== 'function') {
        installed = false;
        return null;
      }
      return mod;
    } catch {
      installed = false;
      return null;
    }
  })();
  return loading;
}

/** A frame as jxl-oxide draws it: a PNG, and the ICC profile its samples
 *  are in where they are in no space with a name. */
export interface JxlFrame {
  png: Uint8Array;
  icc: Uint8Array;
}

/** A JPEG XL opened. */
export interface JxlFile {
  /** How many frames it shows: 1 for a still image, or one cut short. */
  frames: number;
  /** How many times an animation plays, 0 for for ever. */
  loops: number;
  /** A frame's length as jxl-oxide says it (`jxlAnimation`). */
  length(index: number): number;
  frame(index: number): JxlFrame;
  close(): void;
}

/** Open a JPEG XL; rejects where the decoder is not installed or the bytes
 *  are no image it reads. */
export async function openJxl(bytes: Uint8Array): Promise<JxlFile> {
  const jxl = await loadJxl();
  if (!jxl) throw new Error('no JPEG XL decoder (jxl-oxide-wasm) is installed');
  const image = new jxl.JxlImage();
  try {
    image.forceSrgb = true;
    image.feedBytes(bytes);
    if (!image.tryInit()) throw new Error('a JPEG XL cut short');
  } catch (error) {
    image.free();
    throw error;
  }
  return {
    frames: Math.max(1, image.numLoadedKeyframes),
    loops: image.numLoops ?? 1,
    length(index) {
      const drawn = image.render(index);
      try {
        return drawn.durationNumerator / drawn.durationDenominator;
      } finally {
        drawn.free();
      }
    },
    frame(index) {
      const drawn = image.render(index);
      // before the encode, which takes the frame and frees it
      const icc = drawn.iccProfile;
      return { png: drawn.encodeToPng(), icc };
    },
    close: () => image.free(),
  };
}
