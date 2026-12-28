// A Windows icon as an image (`src/html/ico.ts`).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decodeIco, icoSize } from '../../src/html/ico.js';
import { headerSize } from '../../src/html/image-header.js';
import { decodesImageType } from '../../src/html/image-types.js';
import { RED_PNG } from './harness.js';

const le16 = (n: number): number[] => [n & 255, n >>> 8];
const le32 = (n: number): number[] => [
  n & 255,
  (n >>> 8) & 255,
  (n >>> 16) & 255,
  n >>> 24,
];

/** A bitmap as an icon holds one: a header that counts its mask's rows, the
 *  pixels from the bottom row, and the mask. */
function dib(
  width: number,
  height: number,
  bits: number,
  pixels: number[],
  mask: number[],
): number[] {
  return [
    ...le32(40),
    ...le32(width),
    ...le32(height * 2),
    ...le16(1),
    ...le16(bits),
    ...new Array<number>(24).fill(0),
    ...pixels,
    ...mask,
  ];
}

/** An icon of `images`, whose directory says nothing true of their sizes. */
function ico(images: readonly (readonly number[])[], type = 1): Uint8Array {
  const out = [0, 0, ...le16(type), ...le16(images.length)];
  let at = 6 + images.length * 16;
  for (const image of images) {
    out.push(0, 0, 0, 0, 0, 0, 0, 0, ...le32(image.length), ...le32(at));
    at += image.length;
  }
  return Uint8Array.from([...out, ...images.flat()]);
}

const pixel = (
  image: { width: number; data: Uint8Array },
  x: number,
  y: number,
): number[] => {
  const o = (y * image.width + x) * 4;
  return [...image.data.slice(o, o + 4)];
};

test('an icon is its largest image, transparent where its mask says, or by its own alpha', () => {
  // 2 by 2 at 24 bits: rows from the bottom, each padded to four bytes, and
  // a mask that takes the pixel at the top right away
  const masked = dib(
    2,
    2,
    24,
    [3, 2, 1, 6, 5, 4, 0, 0, 9, 8, 7, 12, 11, 10, 0, 0],
    [0, 0, 0, 0, 0b01000000, 0, 0, 0],
  );
  const one = dib(1, 1, 24, [1, 1, 1, 0], [0, 0, 0, 0]);
  const image = decodeIco(ico([one, masked]));
  assert.ok(image && !('png' in image));
  assert.deepEqual([image.width, image.height], [2, 2]);
  assert.deepEqual(pixel(image, 0, 0), [7, 8, 9, 255]);
  assert.deepEqual(pixel(image, 1, 0), [0, 0, 0, 0]);
  assert.deepEqual(pixel(image, 0, 1), [1, 2, 3, 255]);
  assert.deepEqual(pixel(image, 1, 1), [4, 5, 6, 255]);
  // an alpha channel is what a 32-bit one is seen through, its mask unread,
  // and one that is all 0 is none
  const alpha = decodeIco(ico([dib(1, 1, 32, [3, 2, 1, 128], [255, 0, 0, 0])]));
  assert.ok(alpha && !('png' in alpha));
  assert.deepEqual(pixel(alpha, 0, 0), [1, 2, 3, 128]);
  const none = decodeIco(ico([dib(1, 1, 32, [3, 2, 1, 0], [0, 0, 0, 0])]));
  assert.ok(none && !('png' in none));
  assert.deepEqual(pixel(none, 0, 0), [1, 2, 3, 255]);
});

test('an icon’s PNG is handed on as one, a cursor is read as an icon, and other bytes are none', () => {
  const small = dib(1, 1, 24, [1, 1, 1, 0], [0, 0, 0, 0]);
  const icon = ico([small, [...RED_PNG]], 2);
  const size = headerSize(RED_PNG)!;
  assert.deepEqual(icoSize(icon), {
    width: size.width,
    height: size.height,
  });
  assert.deepEqual(headerSize(icon), icoSize(icon));
  const image = decodeIco(icon);
  assert.ok(image && 'png' in image);
  assert.deepEqual([...image.png], [...RED_PNG]);
  assert.equal(decodeIco(RED_PNG), null);
  assert.equal(decodeIco(ico([])), null);
  assert.equal(decodeIco(icon.slice(0, 30)), null);
  assert.ok(decodesImageType('image/x-icon'));
  assert.ok(decodesImageType('image/vnd.microsoft.icon'));
});
