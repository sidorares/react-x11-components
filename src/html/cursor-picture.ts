// A `cursor`'s images (CSS UI 4, 5.1) as the pictures core shows: which of a
// computed value's images are tried, and the picture one of them comes to.
// Pure, but for the parsers: what loads an image is the view's (`node.ts`).
//
// A picture is react-x11's `CursorImage`, written out here because a core
// from before it has no such type, and shows none: the view asks first.

import { imageSetUrl } from './css/style.js';
import { parseUrl } from './css/parse.js';
import { splitCommas, splitValue } from './css/values.js';

/** The largest side of a cursor, in CSS pixels: a larger image is no
 *  cursor, as in every browser. */
export const CURSOR_MOST = 128;

/** One image a `cursor` names, in the order it is tried. */
export interface CursorSource {
  url: string;
  /** Its image's pixels to a CSS pixel, as an `image-set()` chose it. */
  density: number;
  /** Its hot spot, in CSS pixels, or null where the value gives none. */
  spot: readonly [number, number] | null;
}

export interface CursorPicture {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
  hotX: number;
  hotY: number;
  scale: number;
  fallback: string;
}

/**
 * The images of a computed `cursor`, for a display at `scale` in the colour
 * scheme its element is drawn in. A `url()` of a fragment names a paint
 * server's element, which is no image here.
 */
export function cursorSources(
  cursor: string,
  scale: number,
  dark: boolean,
): CursorSource[] {
  const out: CursorSource[] = [];
  for (const item of splitCommas(cursor).slice(0, -1)) {
    const [written, x, y] = splitValue(item.trim()).filter(Boolean);
    if (!written) continue;
    const either = /^light-dark\((.*)\)$/is.exec(written)?.[1];
    const image =
      either === undefined
        ? written
        : (splitCommas(either)[dark ? 1 : 0] ?? '').trim();
    const chosen = /^url\(/i.test(image)
      ? { url: parseUrl(image) ?? '', density: 1 }
      : imageSetUrl(image, scale);
    if (!chosen?.url || chosen.url[0] === '#') continue;
    out.push({
      url: chosen.url,
      density: chosen.density,
      spot: x === undefined || y === undefined ? null : [Number(x), Number(y)],
    });
  }
  return out;
}

/**
 * The picture of an image's pixels, `width` by `height` of them shown
 * `cssWidth` CSS pixels wide. Null for one too large to be a cursor.
 */
export function cursorPicture(
  image: {
    width: number;
    height: number;
    data: Uint8Array | Uint8ClampedArray;
  },
  cssWidth: number,
  cssHeight: number,
  spot: readonly [number, number] | null,
  fallback: string,
): CursorPicture | null {
  if (!(cssWidth >= 1 && cssHeight >= 1)) return null;
  if (cssWidth > CURSOR_MOST || cssHeight > CURSOR_MOST) return null;
  const scale = image.width / cssWidth;
  const inside = (v: number, side: number) =>
    Math.max(0, Math.min(side - 1, Math.round(v * scale)));
  return {
    width: image.width,
    height: image.height,
    data: image.data,
    hotX: inside(spot?.[0] ?? 0, image.width),
    hotY: inside(spot?.[1] ?? 0, image.height),
    scale,
    fallback,
  };
}
