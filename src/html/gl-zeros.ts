// Storage a page made and never wrote, which WebGL has read as zeros (WebGL 1,
// 4.1). GL leaves it undefined, so what was in that memory may still be there:
// another texture's pixels, of another page's where two share a process. So a
// texture or a renderbuffer is cleared as it is made with nothing to put in
// it, and one a page gives all of its pixels to is not.
import { pixelBytes } from './gl-bounds.js';

type GLCall = (name: string, ...args: unknown[]) => unknown;

const FRAMEBUFFER = 0x8d40;
const [COLOR, DEPTH, STENCIL] = [0x1800, 0x1801, 0x1802];
const DEPTH_STENCIL = 0x84f9;
/** Each target of a texture, what asks which is bound to it, and what each of
 *  its images is attached to a framebuffer by. A cube has six. */
const TEXTURES = new Map<number, { binding: number; images: number[] }>([
  [0xde1, { binding: 0x8069, images: [0xde1] }],
  [
    0x8513,
    {
      binding: 0x8514,
      images: [0x8515, 0x8516, 0x8517, 0x8518, 0x8519, 0x851a],
    },
  ],
  [0x806f, { binding: 0x806a, images: [] }], // TEXTURE_3D
  [0x8c1a, { binding: 0x8c1d, images: [] }], // TEXTURE_2D_ARRAY
]);
/** The formats that hold whole numbers, which are cleared as what they are. */
const SIGNED = new Set([
  0x8231, 0x8233, 0x8235, 0x8237, 0x8239, 0x823b, 0x8d8e, 0x8d88, 0x8d82,
]);
const UNSIGNED = new Set([
  0x8232, 0x8234, 0x8236, 0x8238, 0x823a, 0x823c, 0x8d7c, 0x8d76, 0x8d70,
  0x906f,
]);
/** What holds depth, or a stencil, or both: as what each is attached. */
const DEPTHS = new Set([0x1902, 0x81a5, 0x81a6, 0x81a7, 0x8cac]);
const BOTH = new Set([DEPTH_STENCIL, 0x88f0, 0x8cad]);
const STENCILS = new Set([0x1901, 0x8d48]);
/** The sized formats no framebuffer draws to, and what to upload each as. */
const UPLOADED = new Map<number, [format: number, type: number]>([
  [0x8f94, [0x1903, 0x1400]], // R8_SNORM
  [0x8f95, [0x8227, 0x1400]],
  [0x8f96, [0x1907, 0x1400]],
  [0x8f97, [0x1908, 0x1400]],
  [0x8c41, [0x1907, 0x1401]], // SRGB8
  [0x8c3d, [0x1907, 0x1406]], // RGB9_E5
  [0x881b, [0x1907, 0x1406]], // RGB16F
  [0x8815, [0x1907, 0x1406]],
  [0x8d8f, [0x8d98, 0x1400]], // RGB8I
  [0x8d7d, [0x8d98, 0x1401]],
  [0x8d89, [0x8d98, 0x1402]],
  [0x8d77, [0x8d98, 0x1403]],
  [0x8d83, [0x8d98, 0x1404]],
  [0x8d71, [0x8d98, 0x1405]],
  // drawn to only where an extension says so
  [0x822d, [0x1903, 0x1406]], // R16F
  [0x822e, [0x1903, 0x1406]],
  [0x822f, [0x8227, 0x1406]],
  [0x8230, [0x8227, 0x1406]],
  [0x881a, [0x1908, 0x1406]],
  [0x8814, [0x1908, 0x1406]],
  [0x8c3a, [0x1907, 0x1406]], // R11F_G11F_B10F
]);
/** The other sized formats storage is made of, all of them drawn to. */
const DRAWN = new Set([
  ...[...SIGNED, ...UNSIGNED, ...DEPTHS, ...BOTH, 0x8d48],
  ...[0x8229, 0x822b, 0x8051, 0x8058, 0x8d62, 0x8056, 0x8057, 0x8059, 0x8c43],
]);
/** The layout of an upload whose rows are packed. */
const UNPACK: [number, number][] = [
  [0xcf5, 1], // UNPACK_ALIGNMENT
  [0xcf2, 0],
  [0xcf3, 0],
  [0xcf4, 0],
  [0x806d, 0],
  [0x806e, 0],
];
/** How much is uploaded at once. */
const PIECE = 1 << 20;

const S3TC = new Map([
  [0x83f0, 8],
  [0x83f1, 8],
  [0x83f2, 16],
  [0x83f3, 16],
]);

/** The bytes an image of an S3TC format is, in blocks of 4 by 4, or 0 for a
 *  format that is none. */
export const compressedSize = (
  internal: number,
  width: number,
  height: number,
  depth = 1,
): number =>
  Math.ceil(width / 4) *
  Math.ceil(height / 4) *
  depth *
  (S3TC.get(internal) ?? 0);
export const isCompressed = (internal: number): boolean => S3TC.has(internal);

/** Whether `texStorage2D` and `texStorage3D` make a format this side clears:
 *  a compressed one is `compressedSize`'s. */
export const storesFormat = (internal: number): boolean =>
  UPLOADED.has(internal) || DRAWN.has(internal);

/** A size of storage: one of less than 1 is of nothing. */
export interface Extent {
  width: number;
  height: number;
  /** Of a 3D texture, or how many layers an array has. */
  depth?: number;
}

export class ZeroedStorage {
  private _framebuffer = 0;
  private _zeros: Uint8Array | null = null;

  constructor(private readonly _call: GLCall) {}

  private _int(name: number): number {
    return Number(this._call('getIntegerv', name)) || 0;
  }

  /** Makes storage with `make`, and clears it with `clear` where the driver
   *  made it: one it turned down left what was there before, which is the
   *  page's. Answers the first error there was. */
  made(make: () => void, clear: () => void): number {
    const before = this._errors();
    make();
    const error = this._errors();
    if (!error) {
      clear();
      // what this side tried is no error of the page's
      this._errors();
    }
    return before || error;
  }

  /** The first error the driver has, and none left: it keeps one of a kind. */
  private _errors(): number {
    let first = 0;
    for (let i = 0; i < 8; i += 1) {
      const error = Number(this._call('getError')) || 0;
      if (!error) break;
      first ||= error;
    }
    return first;
  }

  /** Runs `draw` with nothing of the page's in the way of a clear: its
   *  scissor, its masks and its framebuffers, which it has back after. */
  private _clear(draw: () => void): void {
    const gl = this._call;
    const read = this._int(0x8caa);
    const drawn = this._int(0x8ca6);
    const off = [0xc11, 0x8c89].filter((what) => gl('isEnabled', what)); // SCISSOR_TEST, RASTERIZER_DISCARD
    const color = gl('getParameter', 0xc23) as boolean[]; // COLOR_WRITEMASK
    const depth = gl('getParameter', 0xb72) as boolean; // DEPTH_WRITEMASK
    const front = this._int(0xb98); // STENCIL_WRITEMASK
    const back = this._int(0x8ca5);
    for (const what of off) gl('disable', what);
    gl('colorMask', true, true, true, true);
    gl('depthMask', true);
    gl('stencilMask', 0xff);
    this._framebuffer ||= gl('createFramebuffer') as number;
    gl('bindFramebuffer', FRAMEBUFFER, this._framebuffer);
    draw();
    gl('colorMask', ...color);
    gl('depthMask', depth);
    gl('stencilMaskSeparate', 0x404, front >>> 0);
    gl('stencilMaskSeparate', 0x405, back >>> 0);
    for (const what of off) gl('enable', what);
    gl('bindFramebuffer', 0x8ca8, read);
    gl('bindFramebuffer', 0x8ca9, drawn);
  }

  /** Clears what `attach` puts at the point it is handed, of `format`, and
   *  answers whether a framebuffer draws to it. */
  private _attached(
    format: number,
    attach: (point: number, on: boolean) => void,
  ): boolean {
    const gl = this._call;
    const point = BOTH.has(format)
      ? 0x821a
      : DEPTHS.has(format)
        ? 0x8d00
        : STENCILS.has(format)
          ? 0x8d20
          : 0x8ce0;
    attach(point, true);
    const whole = gl('checkFramebufferStatus', FRAMEBUFFER) === 0x8cd5;
    if (whole) {
      if (point === 0x821a) gl('clearBufferfi', DEPTH_STENCIL, 0, 0, 0);
      else if (point === 0x8d00)
        gl('clearBufferfv', DEPTH, 0, new Float32Array(4)); // prettier-ignore
      else if (point === 0x8d20)
        gl('clearBufferiv', STENCIL, 0, new Int32Array(4)); // prettier-ignore
      else if (SIGNED.has(format))
        gl('clearBufferiv', COLOR, 0, new Int32Array(4)); // prettier-ignore
      else if (UNSIGNED.has(format))
        gl('clearBufferuiv', COLOR, 0, new Uint32Array(4)); // prettier-ignore
      else gl('clearBufferfv', COLOR, 0, new Float32Array(4));
    }
    attach(point, false);
    return whole;
  }

  /** The renderbuffer bound, of `format`. */
  renderbuffer(format: number): void {
    const name = this._int(0x8ca7);
    this._clear(() =>
      this._attached(format, (point, on) =>
        this._call(
          'framebufferRenderbuffer',
          ...[FRAMEBUFFER, point, 0x8d41, on ? name : 0],
        ),
      ),
    );
  }

  /** The levels from `level` to `level + levels` of the texture bound to
   *  `target`, which may be one face of a cube: the first of `size`. Uploaded
   *  as `as` where no framebuffer draws to it. */
  texture(
    target: number,
    internal: number,
    { width, height, depth = 1 }: Extent,
    level: number,
    levels: number,
    as = UPLOADED.get(internal),
  ): void {
    const face = target >= 0x8515 && target <= 0x851a;
    const kind = TEXTURES.get(face ? 0x8513 : target);
    if (!kind || width <= 0 || height <= 0 || depth <= 0) return;
    const name = this._int(kind.binding);
    const layered = !kind.images.length;
    this._clear(() => {
      for (let n = 0; n < levels; n += 1) {
        const size = {
          width: Math.max(1, width >> n),
          height: Math.max(1, height >> n),
          // an array has as many layers at every level
          depth: target === 0x806f ? Math.max(1, depth >> n) : depth,
        };
        const images = layered
          ? Array.from({ length: size.depth }, (_, layer) => layer)
          : face
            ? [target]
            : kind.images;
        const drawn = images.every((image) =>
          this._attached(internal, (point, on) =>
            layered
              ? this._call(
                  'framebufferTextureLayer',
                  ...[FRAMEBUFFER, point, on ? name : 0, level + n, image],
                )
              : this._call(
                  'framebufferTexture2D',
                  ...[FRAMEBUFFER, point, image, on ? name : 0, level + n],
                ),
          ),
        );
        if (!drawn && as) {
          this._upload(
            layered ? [target] : images,
            layered,
            level + n,
            size,
            as,
          );
        }
      }
    });
  }

  /** Zeros, a piece at a time, whatever layout the page has its uploads in. */
  private _upload(
    images: number[],
    layered: boolean,
    level: number,
    { width, height, depth = 1 }: Extent,
    [format, type]: [number, number],
  ): void {
    const gl = this._call;
    const row = width * pixelBytes(format, type);
    const rows = Math.min(height, Math.max(1, Math.floor(PIECE / row)));
    if (!this._zeros || this._zeros.length < rows * row) {
      this._zeros = new Uint8Array(rows * row);
    }
    const zeros = this._zeros;
    const was = UNPACK.map(([key]) => this._int(key));
    const buffer = this._int(0x88ef);
    if (buffer) gl('bindBuffer', 0x88ec, 0);
    for (const [key, packed] of UNPACK) gl('pixelStorei', key, packed);
    for (const image of images) {
      for (let z = 0; z < depth; z += 1) {
        for (let y = 0; y < height; y += rows) {
          const some = Math.min(rows, height - y);
          if (layered) {
            gl(
              'texSubImage3D',
              ...[image, level, 0, y, z, width, some, 1, format, type, zeros],
            );
          } else {
            gl(
              'texSubImage2D',
              ...[image, level, 0, y, width, some, format, type, zeros],
            );
          }
        }
      }
    }
    UNPACK.forEach(([key], i) => gl('pixelStorei', key, was[i]));
    if (buffer) gl('bindBuffer', 0x88ec, buffer);
  }
}
