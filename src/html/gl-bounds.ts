// How far a driver reads or writes by a size a page states (`webgl.ts`). GL is
// handed an address and no length, so what a page's array holds and what its
// call asks for are compared here, on the host, or the driver goes on past
// the array: into this process's memory, which a page reads back out of a
// texture, or over it.
//
// Pure arithmetic, of numbers as the binding makes them. All of it stays a
// double, so a size past 2^53 is still larger than any array, where a product
// in 32 bits comes round to a small one.

/** A pixel's channels, by format. */
const CHANNELS: Record<number, number> = {
  0x1902: 1, // DEPTH_COMPONENT
  0x1903: 1, // RED
  0x1906: 1, // ALPHA
  0x1909: 1, // LUMINANCE
  0x8d94: 1, // RED_INTEGER
  0x190a: 2, // LUMINANCE_ALPHA
  0x8227: 2, // RG
  0x8228: 2, // RG_INTEGER
  0x84f9: 2, // DEPTH_STENCIL
  0x1907: 3, // RGB
  0x8c40: 3, // SRGB
  0x8d98: 3, // RGB_INTEGER
  0x1908: 4, // RGBA
  0x8c42: 4, // SRGB_ALPHA
  0x8d99: 4, // RGBA_INTEGER
};
/** A channel's bytes, by type. */
const BYTES: Record<number, number> = {
  0x1400: 1, // BYTE
  0x1401: 1, // UNSIGNED_BYTE
  0x1402: 2, // SHORT
  0x1403: 2, // UNSIGNED_SHORT
  0x140b: 2, // HALF_FLOAT
  0x8d61: 2, // HALF_FLOAT_OES
  0x1404: 4, // INT
  0x1405: 4, // UNSIGNED_INT
  0x1406: 4, // FLOAT
};
/** A whole pixel's bytes, by a type that packs its channels. */
const PACKED: Record<number, number> = {
  0x8033: 2, // UNSIGNED_SHORT_4_4_4_4
  0x8034: 2, // UNSIGNED_SHORT_5_5_5_1
  0x8363: 2, // UNSIGNED_SHORT_5_6_5
  0x8368: 4, // UNSIGNED_INT_2_10_10_10_REV
  0x84fa: 4, // UNSIGNED_INT_24_8
  0x8c3b: 4, // UNSIGNED_INT_10F_11F_11F_REV
  0x8c3e: 4, // UNSIGNED_INT_5_9_9_9_REV
  0x8dad: 8, // FLOAT_32_UNSIGNED_INT_24_8_REV
};

/** A pixel's bytes. One of a format or a type not known here is taken for the
 *  largest there is: a driver may know it where this does not. */
export const pixelBytes = (format: number, type: number): number =>
  PACKED[type] ?? (CHANNELS[format] ?? 4) * (BYTES[type] ?? 4);

/** How rows lie in memory, as `pixelStorei` set it. */
export interface PixelLayout {
  alignment: number;
  rowLength: number;
  skipPixels: number;
  skipRows: number;
  /** Of a 3D upload alone. */
  imageHeight?: number;
  skipImages?: number;
}

/** How many bytes past its address a driver goes for pixels of a size
 *  (GLES 3.0, 3.7.2 and 4.3.2): none for a size of nothing, and none for one
 *  below it, which it turns down. */
export function pixelReach(
  layout: PixelLayout,
  width: number,
  height: number,
  depth: number,
  format: number,
  type: number,
): number {
  if (width <= 0 || height <= 0 || depth <= 0) return 0;
  const pixel = pixelBytes(format, type);
  const { alignment, imageHeight = 0, skipImages = 0 } = layout;
  const row =
    Math.ceil(((layout.rowLength || width) * pixel) / alignment) * alignment;
  const image = (imageHeight || height) * row;
  return (
    (skipImages + depth - 1) * image +
    (layout.skipRows + height - 1) * row +
    (layout.skipPixels + width) * pixel
  );
}
