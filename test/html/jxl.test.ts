// JPEG XL (src/html/jxl.ts, jxl-header.ts, jxl-image.ts), and the PNG colour
// chunks its WPT references are written with (src/html/png-colour.ts). The
// images are WPT's, from jpegxl/resources.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { cleanup } from 'react-x11/test';

import { AnimatedImage } from '../../src/html/animated.js';
import { headerSize } from '../../src/html/image-header.js';
import { readJxlHeader } from '../../src/html/jxl-header.js';
import { decodeJxl, jxlAnimation } from '../../src/html/jxl-image.js';
import { pngGamma } from '../../src/html/png-colour.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { taggedColours } from '../../src/html/scripts/png.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
const scripted = SCRIPTS_CONTAINED ? test : test.skip;

const bytes = (base64: string): Uint8Array =>
  new Uint8Array(Buffer.from(base64, 'base64'));
/** 8 by 8, four frames of half a second, played twice. */
const TWICE = bytes(
  '/wpBBA2ABDEBCAQBADwASxiLFYBd1P8AIjBTqok/CAQBADwASxiLFYBd1P8ADgOrqok/CAQBADwASxiLFYBd1P8AIgOrqok/CAQFAGAASxiLFQDUjDHojgcQK4m3AKBA/fuhklEW',
);
/** 64 by 128, grey, premultiplied by its alpha. */
const GREY = bytes(
  '/wofDhgAUVwICAAQAFQBSzhA9ULNP7h+8H4FBQUjANRhDAYcQI39jRtj3AscAIAAAEmyAAa4Af8A/oC9it+/37/fv9+/3x+Q1PkH+AF+/v4Am/7+RSC+IHnB1IA1jmQAXUFCNg==',
);
/** 64 by 64, four stripes of Display P3. */
const P3 = bytes(
  '/wpPQEAmNwIIBAEAyABLKDfGnw5JKJhihCtR/8aPMX7cCwQBACQ4HAiJ/b3LAFz7tJvQAsc47pHEG2B8waCyCQ==',
);

test("a JPEG XL's header says its size, its ticks and whether its alpha is premultiplied", () => {
  assert.deepStrictEqual(readJxlHeader(TWICE), {
    width: 8,
    height: 8,
    ticks: 2,
    premultiplied: false,
  });
  assert.deepStrictEqual(readJxlHeader(GREY), {
    width: 64,
    height: 128,
    ticks: null,
    premultiplied: true,
  });
  // in a container, whose codestream is a box of its own
  const box = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(8 + data.length);
    new DataView(out.buffer).setUint32(0, out.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    return out;
  };
  const boxed = Buffer.concat([
    box('JXL ', new Uint8Array([0x0d, 0x0a, 0x87, 0x0a])),
    box('ftyp', new TextEncoder().encode('jxl \0\0\0\0jxl ')),
    box('jxlp', Buffer.concat([new Uint8Array(4), P3])),
  ]);
  assert.strictEqual(readJxlHeader(boxed)?.width, 64);
  assert.strictEqual(headerSize(boxed)?.height, 64, 'before it is decoded');
  assert.strictEqual(readJxlHeader(P3.subarray(0, 3)), null, 'cut short');
  assert.strictEqual(readJxlHeader(new Uint8Array(40)), null, 'none');
});

test("a JPEG XL's colours are made sRGB's, and its premultiplied ones straight", async () => {
  const p3 = await decodeJxl(P3);
  // color(display-p3 0.823529 0.313725 0.509804), clipped to sRGB
  assert.deepStrictEqual([...p3.data.subarray(0, 4)], [227, 67, 131, 255]);
  assert.ok(p3.wide, 'and kept as they were for a P3 canvas');
  const grey = await decodeJxl(GREY);
  const seen = new Set<number>();
  for (let i = 0; i < grey.data.length; i += 4) {
    const [g, , , a] = grey.data.subarray(i, i + 4);
    if (a > 0 && a < 255) seen.add(g);
  }
  assert.ok(seen.has(255), 'white at half its alpha is white');
});

test('an animated JPEG XL plays its frames for as long as it says', async () => {
  const source = await jxlAnimation(TWICE);
  assert.deepStrictEqual(
    source.frames.map((f) => f.delay),
    [500, 500, 500, 500],
  );
  assert.strictEqual(source.plays, 2);
  const first = [...source.at(0).slice(0, 4)];
  assert.notDeepStrictEqual([...source.at(1).slice(0, 4)], first);
  assert.deepStrictEqual([...source.at(0).slice(0, 4)], first);
  const image = new AnimatedImage(source, (rgba) => rgba);
  assert.strictEqual(image.indexAt(0), 0);
  assert.strictEqual(image.indexAt(700), 1);
  assert.strictEqual(image.indexAt(9000), 3, 'its last, once it has played');
});

scripted('an ImageDecoder and createImageBitmap read a JPEG XL', async () => {
  const page = await scriptedPage(
    `<script>(async function () {
        var jxl = Uint8Array.from(${JSON.stringify([...TWICE])});
        var out = [await ImageDecoder.isTypeSupported('image/jxl')];
        var d = new ImageDecoder({ type: 'image/jxl', data: new Blob([jxl]).stream() });
        await d.tracks.ready;
        var t = d.tracks.selectedTrack;
        out.push(t.animated, t.frameCount, t.repetitionCount);
        await d.completed;
        var last = (await d.decode({ frameIndex: 3 })).image;
        out.push(last.timestamp, last.duration, last.displayWidth);
        var bad = new ImageDecoder({ type: 'image/jxl', data: new Uint8Array([255, 10, 1]) });
        await bad.tracks.ready.catch(function (e) { out.push(e.name); });
        var b = await createImageBitmap(new Blob([jxl]));
        out.push(b.width);
        console.log('out ' + JSON.stringify(out));
      })();</script>`,
    5000,
    {},
  );
  assert.deepStrictEqual(JSON.parse(await page.until('out')), [
    true,
    true,
    4,
    1,
    1500000,
    500000,
    8,
    'EncodingError',
    8,
  ]);
  page.result.unmount();
});

/** A 1 by 1 grey PNG with these chunks before its image data. */
function png(...extra: [string, number[]][]): Uint8Array {
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    new DataView(out.buffer).setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    return out;
  };
  const words = (values: number[]): Uint8Array => {
    const out = new DataView(new ArrayBuffer(values.length * 4));
    values.forEach((v, i) => out.setUint32(i * 4, v));
    return new Uint8Array(out.buffer);
  };
  return new Uint8Array(
    Buffer.concat([
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0])),
      ...extra.map(([type, values]) => chunk(type, words(values))),
      chunk('IDAT', deflateSync(new Uint8Array([0, 128, 64, 64, 255]))),
      chunk('IEND', new Uint8Array(0)),
    ]),
  );
}

test("a PNG's samples are in the power and the primaries its gAMA and cHRM say", () => {
  const SRGB = [31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000];
  const P3_PRIMARIES = [31270, 32900, 68000, 32000, 26500, 69000, 15000, 6000];
  const made = (file: Uint8Array): number[] => {
    const rgba = new Uint8Array([128, 64, 64, 255]);
    taggedColours(rgba, file);
    return [...rgba];
  };
  // 2.2 is not sRGB's curve: a level above it at the middle, two below it
  // in the shade
  assert.deepStrictEqual(
    made(png(['gAMA', [45455]], ['cHRM', SRGB])),
    [129, 62, 62, 255],
  );
  const wide = made(png(['gAMA', [45455]], ['cHRM', P3_PRIMARIES]));
  assert.ok(wide[0] > 135 && wide[1] < 60, `P3's primaries: ${wide}`);
  // an sRGB chunk wins over both, and one of them alone says nothing
  assert.strictEqual(
    pngGamma(png(['sRGB', []], ['gAMA', [45455]], ['cHRM', SRGB])),
    null,
  );
  assert.strictEqual(pngGamma(png(['gAMA', [45455]])), null);
});
