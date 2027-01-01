// <Html scripts>' 2d canvas beyond its paths and shadows: `drawImage`
// composited as any fill is, under every operator, the clip and the shadow
// (`raster.ts`'s `image`); colours read as CSS reads one, `currentColor`
// and mixes among them; `roundRect`'s radii; strokes traced under the
// transform; and `ImageData`'s and the context's argument checks, as Web
// IDL has them. WPT's `html/canvas/element/` and `offscreen/` hold the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { deflateSync } from 'node:zlib';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { encodeJpeg } from '../../src/html/scripts/png.js';
import { PAGE, scriptedPage, withDensity } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What a function of the page's comes to, through JSON. */
async function inPage(code: string, markup = ''): Promise<unknown> {
  const page = await scriptedPage(
    `${markup}<script>console.log("out " + JSON.stringify((function () {
      var c = document.createElement('canvas'); c.width = 100; c.height = 50;
      var x = c.getContext('2d');
      var at = function (px, py) {
        return Array.from(x.getImageData(px, py, 1, 1).data);
      };
      var thrown = function (f) {
        try { f(); return 'none'; } catch (e) { return e.name; }
      };
      ${code}
    })()));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

test("a context's filter takes a filter list or none, as written, and ignores anything else", async () => {
  // WPT's 2d.filter.value: what is no filter, a CSS-wide keyword among
  // them, was kept as the filter
  const out = await inPage(
    `var seen = [x.filter];
     x.filter = 'blur(5px)'; seen.push(x.filter);
     x.save(); x.filter = 'none'; seen.push(x.filter); x.restore(); seen.push(x.filter);
     ['blur(10)', 'blur 10px', 'inherit', 'initial', 'unset', '', null, undefined]
       .forEach(function (v) { x.filter = v; seen.push(x.filter); });
     x.filter = 'blur(  5px)'; seen.push(x.filter);
     x.filter = 'grayscale(50%) drop-shadow(2px 2px 0 red)'; seen.push(x.filter);
     return seen;`,
  );
  assert.deepEqual(out, [
    'none',
    'blur(5px)',
    'none',
    'blur(5px)',
    ...Array(8).fill('blur(5px)'),
    'blur(  5px)',
    'grayscale(50%) drop-shadow(2px 2px 0 red)',
  ]);
});

test("a canvas in another colour space is had as a file in sRGB's numbers, which a PNG that names no space is read in", async () => {
  // WPT's 2d.color.space.toBlob.convert and toDataURL.convert: a linear
  // canvas's 0.8 was written as the 154 it stores, and read back as 0.6
  const page = await scriptedPage(
    `<script>
      var made = function (space) {
        var c = document.createElement('canvas'); c.width = 1; c.height = 1;
        var x = c.getContext('2d', { colorSpace: space });
        x.fillStyle = 'color(srgb 0.8 0.2 0.8)'; x.fillRect(0, 0, 1, 1);
        return c;
      };
      var read = function (blob) {
        return createImageBitmap(blob).then(function (bitmap) {
          var d = document.createElement('canvas').getContext('2d');
          d.drawImage(bitmap, 0, 0);
          return Array.from(d.getImageData(0, 0, 1, 1).data).join(',');
        });
      };
      var linear = made('srgb-linear');
      var url = linear.toDataURL();
      var bytes = atob(url.slice(url.indexOf(',') + 1));
      var view = new Uint8Array(bytes.length);
      for (var i = 0; i < bytes.length; i += 1) view[i] = bytes.charCodeAt(i);
      Promise.all([
        read(new Blob([view])),
        new Promise(function (go) { made('srgb-linear').toBlob(go); }).then(read),
        (function () {
          var o = new OffscreenCanvas(1, 1);
          var x = o.getContext('2d', { colorSpace: 'srgb-linear' });
          x.fillStyle = 'color(srgb 0.8 0.2 0.8)'; x.fillRect(0, 0, 1, 1);
          return o.convertToBlob();
        })().then(read),
        new Promise(function (go) { made('srgb').toBlob(go); }).then(read),
      ]).then(function (r) { console.log('out ' + JSON.stringify(r)); });
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  // within a level of what the srgb canvas writes as it is
  const near = (got: string, want: number[]) =>
    got.split(',').every((v, i) => Math.abs(Number(v) - want[i]) <= 1);
  assert.ok(near(out[0], [204, 51, 204, 255]), out[0]);
  assert.ok(near(out[1], [204, 51, 204, 255]), out[1]);
  assert.ok(near(out[2], [204, 51, 204, 255]), out[2]);
  assert.equal(out[3], '204,51,204,255');
});

test("getContext's options that are no object are none, on a canvas and an OffscreenCanvas, and an object's are read", async () => {
  // WPT's 2d.canvas.context.extraargs.create: HTML's getContext sets
  // options that are no object to null first, so a number, a string or a
  // symbol is a context with the default settings, not a TypeError
  const out = await inPage(
    `var made = function (make) {
       return [false, 123, 'test', undefined, null, Symbol.hasInstance].map(function (o) {
         try { var c = make().getContext('2d', o, {}, [], 1); return c !== null && c.getContextAttributes().alpha; }
         catch (e) { return e.name; }
       });
     };
     var seen = made(function () { return document.createElement('canvas'); })
       .concat(made(function () { return new OffscreenCanvas(1, 1); }));
     seen.push(document.createElement('canvas').getContext('2d', { alpha: false }).getContextAttributes().alpha);
     seen.push(thrown(function () { document.createElement('canvas').getContext('2d', { colorSpace: 'nope' }); }));
     return seen;`,
  );
  assert.deepEqual(out, [...Array(12).fill(true), false, 'TypeError']);
});

test('a canvas set to a size through its attributes is that size at once, and cleared', async () => {
  // the size is kept between draws (`canvasSizeNow`): each way an
  // attribute is set has to be read at the next draw of the same task
  const out = await inPage(
    `var seen = [];
     var note = function () {
       x.fillStyle = 'red'; x.fillRect(0, 0, 1, 1);
       seen.push([c.width, c.height, x.getImageData(0, 0, c.width, c.height).data.length]);
       x.fillRect(0, 0, 1, 1);
     };
     note();
     c.setAttribute('width', '20'); note();
     c.removeAttribute('height'); note();
     c.setAttributeNS(null, 'height', '7'); note();
     c.getAttributeNode('width').value = '9'; note();
     c.toggleAttribute('width'); note();
     c.setAttribute('height', '8'); seen.push(at(0, 0));
     return seen;`,
  );
  assert.deepEqual(out, [
    [100, 50, 100 * 50 * 4],
    [20, 50, 20 * 50 * 4],
    [20, 150, 20 * 150 * 4],
    [20, 7, 20 * 7 * 4],
    [9, 7, 9 * 7 * 4],
    [300, 7, 300 * 7 * 4],
    [0, 0, 0, 0],
  ]);
});

test('drawImage composites a canvas under the operator, as a fill does', async () => {
  const out = (await inPage(
    `var d = document.createElement('canvas'); d.width = 100; d.height = 50;
     var y = d.getContext('2d');
     y.fillStyle = 'rgba(255, 255, 0, 0.75)';
     y.fillRect(0, 0, 100, 50);
     var ops = ['source-in', 'destination-over', 'xor', 'copy'];
     return ops.map(function (op) {
       x.globalCompositeOperation = 'source-over';
       x.clearRect(0, 0, 100, 50);
       x.fillStyle = 'rgba(0, 255, 255, 0.5)';
       x.fillRect(0, 0, 100, 50);
       x.globalCompositeOperation = op;
       x.drawImage(d, 0, 0);
       return at(50, 25);
     });`,
  )) as number[][];
  // WPT's 2d.composite.canvas.*, within 5 of each channel
  const want = [
    [255, 255, 0, 96],
    [109, 255, 146, 223],
    [191, 255, 64, 128],
    [255, 255, 0, 191],
  ];
  out.forEach((got, i) =>
    got.forEach((v, k) =>
      assert.ok(Math.abs(v - want[i][k]) <= 5, `${i}: ${got} for ${want[i]}`),
    ),
  );
});

test('hue, saturation, color and luminosity mix a colour whole, as Chrome does', async () => {
  // they fell to source-over, and WPT's 2d.composite.grid.* drew the last
  // four of their cells so
  const out = (await inPage(
    `var ops = ['hue', 'saturation', 'color', 'luminosity'];
     var cases = [['rgb(0,102,240)', 'rgb(52,255,52)'],
       ['rgba(0,102,240,0.8)', 'rgba(52,255,52,0.5)'],
       ['rgb(200,30,90)', 'rgb(10,120,250)']];
     var out = [];
     ops.forEach(function (op) {
       cases.forEach(function (c) {
         x.globalCompositeOperation = 'source-over';
         x.clearRect(0, 0, 100, 50);
         x.fillStyle = c[0]; x.fillRect(0, 0, 100, 50);
         x.globalCompositeOperation = op;
         x.fillStyle = c[1]; x.fillRect(0, 0, 100, 50);
         out.push(at(50, 25));
       });
     });
     return out;`,
  )) as number[][];
  // headless Chrome 158's pixels for the same draws
  const want = [
    [0, 147, 0, 255],
    [6, 140, 112, 230],
    [23, 101, 193, 255],
    [13, 100, 216, 255],
    [12, 119, 208, 230],
    [246, 6, 91, 255],
    [0, 147, 0, 255],
    [6, 140, 112, 230],
    [0, 106, 230, 255],
    [125, 180, 255, 255],
    [61, 154, 225, 230],
    [214, 44, 104, 255],
  ];
  out.forEach((got, i) =>
    got.forEach((v, k) =>
      assert.ok(Math.abs(v - want[i][k]) <= 1, `${i}: ${got} for ${want[i]}`),
    ),
  );
});

test("an operator that reaches past drawImage's rectangle clears what it leaves", async () => {
  const out = await inPage(
    `var d = document.createElement('canvas'); d.width = 10; d.height = 10;
     d.getContext('2d').fillRect(0, 0, 10, 10);
     x.fillStyle = '#0f0';
     x.fillRect(0, 0, 100, 50);
     x.globalCompositeOperation = 'source-in';
     x.drawImage(d, 0, 0);
     return [at(5, 5), at(50, 25)];`,
  );
  assert.deepEqual(out, [
    [0, 0, 0, 255],
    [0, 0, 0, 0],
  ]);
});

test('drawImage is clipped, casts a shadow, takes the transform and reads itself as it was', async () => {
  const out = await inPage(
    `var d = document.createElement('canvas'); d.width = 50; d.height = 50;
     var y = d.getContext('2d'); y.fillStyle = '#f00'; y.fillRect(0, 0, 50, 50);
     x.save();
     x.beginPath(); x.rect(0, 0, 25, 50); x.clip();
     x.drawImage(d, 0, 0);
     x.restore();
     var clipped = [at(10, 10), at(40, 10)];
     x.clearRect(0, 0, 100, 50);
     x.shadowColor = '#00f'; x.shadowOffsetX = 50;
     x.drawImage(d, -50, 0);
     var shadow = at(25, 25);
     x.shadowColor = 'transparent';
     x.clearRect(0, 0, 100, 50);
     x.setTransform(0.5, 0, 0, 0.5, 50, 0);
     x.drawImage(d, 0, 0);
     x.setTransform(1, 0, 0, 1, 0, 0);
     var scaled = [at(60, 10), at(80, 10)];
     // onto itself: the canvas as it was before the draw
     x.clearRect(0, 0, 100, 50);
     x.fillStyle = '#0f0'; x.fillRect(0, 1, 100, 49);
     x.fillStyle = '#f00'; x.fillRect(0, 0, 100, 1);
     x.drawImage(c, 0, 1);
     return [clipped, shadow, scaled, at(50, 49)];`,
  );
  assert.deepEqual(out, [
    [
      [255, 0, 0, 255],
      [0, 0, 0, 0],
    ],
    [0, 0, 255, 255],
    [
      [255, 0, 0, 255],
      [0, 0, 0, 0],
    ],
    [0, 255, 0, 255],
  ]);
});

test('drawFocusIfNeeded rings the path where its fallback element has the focus, and leaves the state as it was', async () => {
  // WPT's drawFocusIfNeeded_001, 004 and 005: it drew nothing
  const out = await inPage(
    `var c2 = document.getElementById('c2'), y = c2.getContext('2d');
     var inside = document.getElementById('inside'), outside = document.getElementById('outside');
     var ink = function () {
       var d = y.getImageData(0, 0, 40, 40).data, n = 0;
       for (var i = 3; i < d.length; i += 4) if (d[i]) n += 1;
       return n;
     };
     y.rect(5, 5, 30, 30);
     y.drawFocusIfNeeded(inside);
     var unfocused = ink();
     outside.focus(); y.drawFocusIfNeeded(outside);
     var notInCanvas = ink();
     inside.focus(); y.drawFocusIfNeeded(inside);
     var ringed = ink();
     y.clearRect(0, 0, 40, 40);
     var p = new Path2D(); p.rect(10, 10, 10, 10);
     y.drawFocusIfNeeded(p, inside);
     var path = ink();
     return [unfocused, notInCanvas, ringed > 100, path > 30 && path < ringed,
       y.strokeStyle, y.lineWidth, thrown(function () { y.drawFocusIfNeeded({}); })];`,
    '<canvas id="c2" width="40" height="40"><button id="inside">in</button></canvas><button id="outside">out</button>',
  );
  assert.deepEqual(out, [0, 0, true, true, '#000000', 1, 'TypeError']);
});

test("drawImage's arguments are Web IDL's", async () => {
  const out = await inPage(
    `return [
       thrown(function () { x.drawImage(null, 0, 0); }),
       thrown(function () { x.drawImage(undefined, 0, 0); }),
       thrown(function () { x.drawImage(document.createElement('p'), 0, 0); }),
       thrown(function () { x.drawImage(c); }),
       thrown(function () { x.drawImage(c, 0, 0, 1); }),
       thrown(function () { x.drawImage(c, 0, 0, NaN, 1); }),
       thrown(function () { x.drawImage(new Image(), 0, 0); }),
     ];`,
  );
  assert.deepEqual(out, [
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'none',
    'none',
  ]);
});

test('a context is made with its settings, read in their order, and one made with alpha false is opaque', async () => {
  // WPT's 2d.getContext.options, getContextAttributes and the
  // *_alpha_false reftests: every setting was ignored
  const out = await inPage(
    `var read = [];
     var options = {
       get alpha() { read.push('alpha'); return false; },
       get willReadFrequently() { read.push('willReadFrequently'); return true; },
       get desynchronized() { read.push('desynchronized'); return false; },
       get colorSpace() { read.push('colorSpace');
         return { toString: function () { read.push('colorSpace toString'); return 'srgb'; } }; },
     };
     var o = document.createElement('canvas'); o.width = 20; o.height = 10;
     var y = o.getContext('2d', options);
     var a = y.getContextAttributes();
     var at2 = function (px, py) { return Array.from(y.getImageData(px, py, 1, 1).data); };
     var made = at2(5, 5);
     y.fillStyle = 'rgba(0, 255, 0, 0.5)'; y.fillRect(0, 0, 10, 10);
     var half = at2(5, 5);
     y.clearRect(0, 0, 20, 10);
     var cleared = at2(5, 5);
     y.fillRect(0, 0, 20, 10);
     y.globalCompositeOperation = 'copy'; y.fillStyle = 'rgba(0, 0, 0, 0)'; y.fillRect(0, 0, 5, 5);
     var copied = at2(2, 2);
     y.globalCompositeOperation = 'source-over'; y.fillStyle = '#f00'; y.fillRect(0, 0, 20, 10);
     o.width = 20;
     var reset = at2(5, 5);
     return [read, a.alpha, a.colorSpace, a.colorType, a.desynchronized, a.willReadFrequently,
       a.toneMapping.mode, x.getContextAttributes().alpha,
       document.createElement('canvas').getContext('2d', { colorSpace: 'display-p3', colorType: 'float16' }).getContextAttributes().colorSpace,
       at(5, 5), made, half, cleared, copied, reset,
       thrown(function () { document.createElement('canvas').getContext('2d', { colorSpace: 'rec2020' }); })];`,
  );
  assert.deepEqual(out, [
    [
      'alpha',
      'colorSpace',
      'colorSpace toString',
      'desynchronized',
      'willReadFrequently',
    ],
    false,
    'srgb',
    'unorm8',
    false,
    true,
    'standard',
    true,
    'display-p3',
    [0, 0, 0, 0],
    [0, 0, 0, 255],
    [0, 128, 0, 255],
    [0, 0, 0, 255],
    [0, 0, 0, 255],
    [0, 0, 0, 255],
    'TypeError',
  ]);
});

test('a legacy colour with a channel of none reads back from a canvas as the hex it draws', async () => {
  // WPT's canvas/color.window: it read as the `color(srgb …)` a computed
  // style keeps
  const out = await inPage(
    `return ['rgb(none none none)', 'rgb(300 none 400)', 'color(srgb 1 none 1)']
       .map(function (v) { x.fillStyle = v; return x.fillStyle; });`,
  );
  assert.deepEqual(out, ['#000000', '#ff00ff', 'color(srgb 1 none 1)']);
});

test('createImageBitmap rejects an empty blob in a task, after the microtasks queued since', async () => {
  // HTML 8.11.3 (WPT's createImageBitmap-resolves-in-task)
  const page = await scriptedPage(
    `<script>var order = [];
     createImageBitmap(new Blob([])).catch(function (e) {
       order.push(e.name); console.log('out ' + order.join());
     });
     Promise.resolve().then(function () { order.push('microtask'); });</script>`,
  );
  const out = await page.until('out');
  page.result.unmount();
  assert.equal(out, 'microtask,InvalidStateError');
});

test('a colour is read as CSS reads one, and read back as the canvas serializes it', async () => {
  const out = await inPage(
    `var out = [];
     var set = function (v) { x.fillStyle = '#123456'; x.fillStyle = v; out.push(x.fillStyle); };
     set('rgb(255, 0, 0 / 1)');
     set('hsl(0, 100%, 50% /)');
     set('rgba(255, 0, 0, 1.)');
     set('rgb(0, 255, 0');
     set('rgba(0, 255, 0, -2)');
     set('color-mix(in srgb, red, blue)');
     set('rgb(from red g r b)');
     set({ toString: function () { return '#008000'; } });
     c.style.color = 'magenta';
     document.body.appendChild(c);
     set('currentColor');
     set('rgb(from currentcolor g r b)');
     c.remove();
     set('currentColor');
     x.globalAlpha = 0.5; x.globalAlpha = 1.1; out.push(x.globalAlpha);
     return out;`,
  );
  assert.deepEqual(out, [
    '#123456',
    '#123456',
    '#123456',
    '#00ff00',
    'rgba(0, 255, 0, 0)',
    'color(srgb 0.5 0 0.5)',
    'color(srgb 0 1 0)',
    '#008000',
    '#ff00ff',
    'color(srgb 0 1 1)',
    '#000000',
    0.5,
  ]);
});

test('a canvas stores its own colour space, and its pixels are read, put and drawn into another', async () => {
  // WPT's wide-gamut-canvas and color-type tests: every canvas and every
  // ImageData was sRGB, whatever it was made in or asked for
  const out = (await inPage(
    `x.fillStyle = 'color(srgb 0.8 0.2 0.8)'; x.fillRect(0, 0, 1, 1);
     var read = ['srgb', 'srgb-linear', 'display-p3', 'display-p3-linear'].map(function (space) {
       var d = x.getImageData(0, 0, 1, 1, { colorSpace: space });
       return [d.colorSpace].concat(Array.from(d.data));
     });
     x.putImageData(new ImageData(new Uint8ClampedArray([5, 250, 128, 255]), 1, 1, { colorSpace: 'display-p3' }), 1, 0);
     var back = Array.from(x.getImageData(1, 0, 1, 1, { colorSpace: 'display-p3' }).data);
     var p3 = document.createElement('canvas'); p3.width = p3.height = 2;
     var y = p3.getContext('2d', { colorSpace: 'display-p3' });
     y.fillStyle = 'color(display-p3 0.918 0.2 0.137)'; y.fillRect(0, 0, 2, 2);
     var own = y.getImageData(0, 0, 1, 1);
     x.drawImage(p3, 2, 0);
     var lin = document.createElement('canvas').getContext('2d', { colorSpace: 'srgb-linear' });
     lin.fillStyle = 'color(srgb 0.8 0.2 0.8)'; lin.fillRect(0, 0, 1, 1);
     var linear = Array.from(lin.getImageData(0, 0, 1, 1, { colorSpace: 'srgb' }).data);
     return [read, back, own.colorSpace, Array.from(own.data), at(2, 0), linear];`,
  )) as unknown[];
  const near = (got: number[], want: number[], what: string) =>
    want.forEach((v, k) =>
      assert.ok(Math.abs(got[k] - v) <= 2, `${what}: ${got} for ${want}`),
    );
  const read = out[0] as [string, ...number[]][];
  assert.deepEqual(
    read.map((r) => r[0]),
    ['srgb', 'srgb-linear', 'display-p3', 'display-p3-linear'],
  );
  near(read[0].slice(1) as number[], [204, 51, 204, 255], 'srgb');
  near(read[1].slice(1) as number[], [154, 8, 154, 255], 'srgb-linear');
  near(read[2].slice(1) as number[], [188, 64, 198, 255], 'display-p3');
  near(read[3].slice(1) as number[], [128, 13, 143, 255], 'display-p3-linear');
  // put as sRGB, which has no (5, 250, 128) in Display P3, and read back
  near(out[1] as number[], [116, 251, 129, 255], 'put and read back');
  assert.equal(out[2], 'display-p3');
  near(out[3] as number[], [234, 51, 35, 255], 'a P3 colour in a P3 canvas');
  // and drawn into an sRGB canvas, as close as sRGB comes
  near(out[4] as number[], [255, 0, 0, 255], 'drawn into sRGB');
  // a rectangle of a colour is filled in the canvas's space as a path is
  near(out[5] as number[], [204, 51, 204, 255], 'filled in linear light');
});

/** A 1 by 1 PNG of one RGBA pixel, with a `cICP` naming Display P3. */
function p3Png(rgba: number[]): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    let c = 0xffffffff;
    for (let i = 4; i < 8 + data.length; i += 1) {
      c = crcTable[(c ^ out[i]) & 0xff] ^ (c >>> 8);
    }
    view.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0);
    return out;
  };
  const ihdr = new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
  return new Uint8Array([
    137,
    80,
    78,
    71,
    13,
    10,
    26,
    10,
    ...chunk('IHDR', ihdr),
    ...chunk('cICP', new Uint8Array([12, 13, 0, 1])),
    ...chunk('IDAT', deflateSync(new Uint8Array([0, ...rgba]))),
    ...chunk('IEND', new Uint8Array(0)),
  ]);
}

test("an image's colours past sRGB reach a display-p3 canvas as they are, by drawImage, a bitmap, a pattern and a file", async () => {
  // WPT's wide-gamut-canvas: a Display P3 image was made sRGB's as it was
  // decoded, so a P3 canvas drew its red as sRGB's (234, 51, 35); and a P3
  // canvas written to a file, or made a bitmap, lost its colours past sRGB
  const page = await scriptedPage(
    `<img id="i" src="p3.png"><script>
      var made = function (space) {
        var c = document.createElement('canvas'); c.width = 1; c.height = 1;
        return c.getContext('2d', { colorSpace: space });
      };
      var read = function (x) { return Array.from(x.getImageData(0, 0, 1, 1).data).join(','); };
      var drawn = function (source, space) {
        var x = made(space); x.drawImage(source, 0, 0); return read(x);
      };
      onload = function () {
        var img = document.getElementById('i');
        var p = made('display-p3');
        p.fillStyle = p.createPattern(img, 'repeat'); p.fillRect(0, 0, 1, 1);
        var canvas = made('display-p3');
        canvas.fillStyle = 'color(display-p3 0.7333 0 0)'; canvas.fillRect(0, 0, 1, 1);
        var data = new ImageData(new Uint8ClampedArray([187, 0, 0, 255]), 1, 1, { colorSpace: 'display-p3' });
        var file = made('display-p3');
        file.fillStyle = 'color(display-p3 1 0 0)'; file.fillRect(0, 0, 1, 1);
        Promise.all([
          createImageBitmap(img),
          createImageBitmap(canvas.canvas),
          createImageBitmap(data),
          new Promise(function (go) { file.canvas.toBlob(go); }).then(function (b) { return createImageBitmap(b); }),
        ]).then(function (bitmaps) {
          console.log('out ' + JSON.stringify([
            drawn(img, 'display-p3'), drawn(img, 'srgb'), read(p),
            drawn(bitmaps[0], 'display-p3'),
            drawn(structuredClone(bitmaps[0]), 'display-p3'),
            drawn(bitmaps[1], 'srgb'), drawn(bitmaps[2], 'srgb'),
            drawn(bitmaps[3], 'display-p3'),
          ]));
        });
      };
    </script>`,
    5000,
    { 'https://example.test/p3.png': p3Png([255, 0, 0, 255]) },
  );
  const out = JSON.parse(await page.until('out')) as string[];
  page.result.unmount();
  const near = (got: string, want: number[], what: string) =>
    assert.ok(
      got.split(',').every((v, i) => Math.abs(Number(v) - want[i]) <= 2),
      `${what}: ${got} for ${want}`,
    );
  near(out[0], [255, 0, 0, 255], 'a P3 image into a P3 canvas');
  near(out[1], [255, 0, 0, 255], 'and into an sRGB one, clipped');
  near(out[2], [255, 0, 0, 255], 'as a pattern');
  near(out[3], [255, 0, 0, 255], "an image's bitmap");
  near(out[4], [255, 0, 0, 255], 'cloned');
  near(out[5], [205, 0, 0, 255], "a P3 canvas's bitmap into sRGB");
  near(out[6], [205, 0, 0, 255], "a P3 ImageData's bitmap into sRGB");
  near(out[7], [255, 0, 0, 255], "a P3 canvas's file, read back into P3");
});

test("a context's url() filter runs the <filter> it names in the canvas's document, and one in a link drawing in currentColor taints the canvas", async () => {
  // WPT's manual/filters/2d.filter.function-then-svg-reference and its
  // svg-*-filter-visited-color-taints: a url() ran nothing, so the canvas
  // drew red and was never tainted
  const out = (await inPage(
    `var fill = function (filter) {
       var c = document.createElement('canvas'); c.width = c.height = 50;
       var y = c.getContext('2d');
       y.filter = filter; y.fillStyle = 'red'; y.fillRect(0, 0, 50, 50);
       try { return Array.from(y.getImageData(25, 25, 1, 1).data); }
       catch (e) { return e.name; }
     };
     return [fill('url(#green)'), fill('brightness(1.8) url(#green)'),
       fill('url(#nothing)'), fill('url(#linked)'), fill('url(#plain)')];`,
    `<svg width="0" height="0">
       <filter id="green" color-interpolation-filters="sRGB">
         <feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 1  0 0 0 0 0  0 0 0 0 1"/>
       </filter>
       <filter id="plain"><feFlood flood-color="currentColor"/></filter>
     </svg>
     <a href=""><svg width="0" height="0">
       <filter id="linked"><feFlood flood-color="currentColor"/></filter>
     </svg></a>`,
  )) as unknown[];
  assert.deepEqual(out.slice(0, 4), [
    [0, 255, 0, 255],
    [0, 255, 0, 255],
    // a url() that names no <filter> has the whole list ignored
    [255, 0, 0, 255],
    'SecurityError',
  ]);
  // out of a link, currentColor floods in the <filter>'s own colour, and
  // the canvas is read as any other
  const plain = out[4] as number[];
  assert.equal(plain[3], 255);
  assert.notDeepEqual(plain, [255, 0, 0, 255]);
});

test('a float16 canvas keeps the colours past its gamut of a bitmap drawn on it, at any size', async () => {
  // WPT's 2d.imageData.createImageBitmap.p3.rgba.unorm8: an sRGB canvas of
  // half floats read a P3 red back as (234, 51, 35)
  const page = await scriptedPage(
    `<script>
     var im = new ImageData(new Uint8ClampedArray([255, 0, 0, 255]), 1, 1, { colorSpace: 'display-p3' });
     createImageBitmap(im).then(function (b) {
       var read = function (type, w) {
         var c = document.createElement('canvas'); c.width = c.height = 4;
         var y = c.getContext('2d', { colorType: type });
         if (w) y.drawImage(b, 1, 1, w, w); else y.drawImage(b, 1, 1);
         return Array.from(y.getImageData(1, 1, 1, 1, { colorSpace: 'display-p3' }).data);
       };
       console.log('out ' + JSON.stringify([read('float16'), read('float16', 2), read('unorm8')[0] < 255]));
     });</script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    [255, 0, 0, 255],
    [255, 0, 0, 255],
    true,
  ]);
});

test('a float16 canvas keeps what is put in it past its gamut, whatever else draws', async () => {
  // WPT's color-type/2d.color.type.*.f16*: a float16 canvas was bytes, so
  // Display P3's (5, 250, 128), which is out of sRGB, came back clipped,
  // and sRGB's (5, 250, 128) came back from a P3 canvas a few levels off
  const out = (await inPage(
    `var put = function (space, from, into) {
       var c = document.createElement('canvas'); c.width = c.height = 2;
       var y = c.getContext('2d', { colorType: 'float16', colorSpace: space });
       y.putImageData(new ImageData(new Uint8ClampedArray([5, 250, 128, 255]), 1, 1, { colorSpace: from }), 1, 1);
       var read = function () {
         return Array.from(y.getImageData(1, 1, 1, 1, { colorSpace: into }).data);
       };
       var first = read();
       y.fillStyle = '#000'; y.fillRect(0, 0, 1, 1);
       return [first, read()];
     };
     return [put('srgb', 'display-p3', 'display-p3'), put('display-p3', 'srgb', 'srgb')];`,
  )) as number[][][];
  for (const [first, after] of out) {
    assert.deepEqual(first, [5, 250, 128, 255]);
    assert.deepEqual(after, [5, 250, 128, 255]);
  }
});

test('a float16 canvas draws in floats: no colour is rounded to a byte or cut to its gamut', async () => {
  // WPT's color-type/2d.color.type.float16.*: 0.3 is 76.5 of 255, which
  // bytes cannot hold, and every way of drawing one is read back
  const out = (await inPage(
    `var make = function (space) {
       return new OffscreenCanvas(20, 4).getContext('2d', { colorType: 'float16', colorSpace: space });
     };
     var run = function (space) {
       var col = function (r, g, b, a) { return 'color(' + space + ' ' + r + ' ' + g + ' ' + b + ' / ' + (a === undefined ? 1 : a) + ')'; };
       var y = make(space);
       var px = function (c, i) { return Array.from(c.getImageData(i, 1, 1, 1, { colorSpace: space }).data, function (v) { return v; }); };
       // read at a hundredth of a byte, by spreading a narrow range over all
       // of one: a byte canvas has the steps of its bytes, a float one none
       var fine = function (c, i) {
         var d = make(space); d.drawImage(c.canvas, -i, -1);
         d.globalCompositeOperation = 'difference'; d.fillStyle = col(0.298, 0.498, 0.698); d.fillRect(0, 0, 1, 1);
         d.globalCompositeOperation = 'lighter';
         for (var k = 0; k < 6; k++) d.drawImage(d.canvas, 0, 0);
         return Array.from(d.getImageData(0, 0, 1, 1).data.slice(0, 3));
       };
       y.fillStyle = col(0.3, 0.5, 0.7); y.fillRect(0, 0, 2, 4);
       y.beginPath(); y.rect(2, 0, 2, 4); y.fill();
       y.save(); y.beginPath(); y.rect(4, 0, 1, 4); y.clip(); y.fillRect(4, 0, 2, 4); y.restore();
       var g = y.createLinearGradient(6, 0, 8, 0); g.addColorStop(0, col(0.3, 0.5, 0.7)); g.addColorStop(1, col(0.3, 0.5, 0.7));
       y.fillStyle = g; y.fillRect(6, 0, 2, 4);
       var s = make(space); s.fillStyle = col(0.3, 0.5, 0.7); s.fillRect(0, 0, 20, 4);
       y.fillStyle = y.createPattern(s.canvas, 'repeat'); y.fillRect(8, 0, 2, 4);
       y.shadowColor = col(0.3, 0.5, 0.7); y.shadowOffsetX = 2; y.fillStyle = '#000'; y.fillRect(10, 0, 2, 4);
       y.shadowColor = 'transparent';
       y.fillStyle = col(1.5, 0.5, 0.25); y.fillRect(14, 0, 1, 4);
       // what is past the gamut is there still: a third of it is a half
       var dim = make(space); dim.fillStyle = '#000'; dim.fillRect(0, 0, 20, 4); dim.globalAlpha = 1 / 3; dim.drawImage(y.canvas, 0, 0);
       return [[0, 2, 4, 6, 8, 12].map(function (i) { return fine(y, i); }), px(dim, 14)];
     };
     return ['srgb', 'srgb-linear', 'display-p3', 'display-p3-linear'].map(run);`,
  )) as [number[][], number[]][];
  for (const [draws, dim] of out) {
    // 0.002 doubled six times is 0.128, 32.6 of 255, where the bytes nearest
    // these are a tenth of a level to a half off, or 6 to 33 from it
    for (const rgb of draws) {
      for (const v of rgb) assert.ok(Math.abs(v - 32.6) <= 2, `${rgb}`);
    }
    assert.ok(Math.abs(dim[0] - 127.5) <= 1, `${dim}`);
  }
});

test('an ImageData keeps its colour space and its format as it is cloned, and a float16 bitmap its floats', async () => {
  const page = await scriptedPage(
    `<script>
     var half = typeof Float16Array === 'function';
     var im = new ImageData(1, 1, { colorSpace: 'display-p3', pixelFormat: half ? 'rgba-float16' : 'rgba-unorm8' });
     if (half) im.data.set([1.5, -0.25, 0.3, 1]); else im.data.set([255, 0, 77, 255]);
     var say = function (d) { return [d.colorSpace, d.pixelFormat, Array.from(d.data, function (v) { return Math.round(v * 1000) / 1000; })]; };
     var c = new OffscreenCanvas(1, 1).getContext('2d', { colorType: 'float16', colorSpace: 'display-p3' });
     c.fillStyle = 'color(display-p3 1.5 0.5 0.25)'; c.fillRect(0, 0, 1, 1);
     var moved = c.canvas.transferToImageBitmap();
     var read = function (b) {
       var y = new OffscreenCanvas(1, 1).getContext('2d', { colorType: 'float16', colorSpace: 'display-p3' });
       y.fillRect(0, 0, 1, 1); y.globalAlpha = 1 / 3; y.drawImage(b, 0, 0);
       return Array.from(y.getImageData(0, 0, 1, 1).data);
     };
     var w = new Worker(URL.createObjectURL(new Blob(['onmessage = function (e) { postMessage(e.data); }'])));
     w.onmessage = function (e) {
       console.log('out ' + JSON.stringify([half, say(im), say(structuredClone(im)), say(e.data[0]), read(moved), read(structuredClone(moved)), read(e.data[1])]));
     };
     w.postMessage([im, moved]);
     </script>`,
  );
  const [half, im, clone, across, ...bitmaps] = JSON.parse(
    await page.until('out'),
  );
  assert.deepEqual(im.slice(0, 2), [
    'display-p3',
    half ? 'rgba-float16' : 'rgba-unorm8',
  ]);
  assert.deepEqual(clone, im);
  assert.deepEqual(across, im);
  for (const rgb of bitmaps) {
    assert.ok(Math.abs(rgb[0] - 127.5) <= 1, `${rgb}`);
  }
});

test("roundRect's radii are points or numbers, and a negative side winds it back", async () => {
  const out = await inPage(
    `x.fillStyle = '#f00'; x.fillRect(0, 0, 100, 50);
     x.roundRect(0, 0, 100, 50, [new DOMPoint(40, 20), 0, 0, 0]);
     x.fillStyle = '#0f0'; x.fill();
     // two radii of none on a side limit nothing
     var corner = [at(20, 1), at(41, 1), at(1, 10), at(1, 21), at(98, 48)];
     x.fillStyle = '#0f0'; x.fillRect(0, 0, 100, 50);
     x.beginPath(); x.fillStyle = '#f00';
     x.roundRect(0, 0, 50, 50, [0]);
     x.roundRect(100, 50, -50, -50, [0]);
     x.roundRect(0, 25, 100, -25, [0]);
     x.roundRect(100, 25, -100, 25, [0]);
     x.fill();
     var winding = [at(25, 12), at(75, 37)];
     return [corner, winding,
       thrown(function () { x.roundRect(0, 0, 10, 10, 0n); }),
       thrown(function () { x.roundRect(0, 0, 10, 10, [-1]); }),
       thrown(function () { x.roundRect(0, 0, 10, 10, [NaN, -1]); })];`,
  );
  assert.deepEqual(out, [
    [
      [255, 0, 0, 255],
      [0, 255, 0, 255],
      [255, 0, 0, 255],
      [0, 255, 0, 255],
      [0, 255, 0, 255],
    ],
    [
      [0, 255, 0, 255],
      [0, 255, 0, 255],
    ],
    'TypeError',
    'RangeError',
    'none',
  ]);
});

test('a path made under a scale as large as a number can be still holds its points, and one under a scale of nothing holds none', async () => {
  // WPT's 2d.path.isPointInPath.basic: the path reached infinity, which the
  // identity matrix made NaN, and held nothing
  const out = await inPage(
    `x.save(); x.scale(Number.MAX_VALUE, Number.MAX_VALUE);
     x.beginPath(); x.rect(-10, -10, 20, 20);
     var huge = [x.isPointInPath(0, 0, 'nonzero'), x.isPointInPath(0, 0, 'evenodd'),
       x.isPointInPath(-1, 0)];
     x.restore();
     x.save(); x.scale(0, 0);
     x.beginPath(); x.rect(-10, -10, 20, 20);
     var none = [x.isPointInPath(0, 0, 'nonzero'), x.isPointInPath(0, 0, 'evenodd')];
     x.restore();
     return [huge, none];`,
  );
  assert.deepEqual(out, [
    [true, true, true],
    [false, false],
  ]);
});

test('a stroke is traced under the transform, and a point of no length draws nothing', async () => {
  const out = await inPage(
    `x.fillStyle = '#f00'; x.fillRect(0, 0, 100, 50);
     x.beginPath(); x.rect(25, 12.5, 50, 25);
     x.save(); x.scale(50, 25); x.strokeStyle = '#0f0'; x.stroke(); x.restore();
     var scaled = [at(1, 1), at(50, 25), at(98, 48)];
     x.fillStyle = '#0f0'; x.fillRect(0, 0, 100, 50);
     x.strokeStyle = '#f00'; x.lineWidth = 100; x.lineCap = 'round';
     x.beginPath(); x.moveTo(50, 25); x.lineTo(50, 25); x.stroke();
     var pruned = at(50, 25);
     // a rectangle of no height goes there and back, a join at each end
     x.clearRect(0, 0, 100, 50);
     x.lineWidth = 250; x.lineCap = 'butt'; x.lineJoin = 'round';
     x.strokeStyle = '#0f0'; x.strokeRect(100, 25, 100, 0);
     return [scaled, pruned, at(50, 25)];`,
  );
  assert.deepEqual(out, [
    [
      [0, 255, 0, 255],
      [0, 255, 0, 255],
      [0, 255, 0, 255],
    ],
    [0, 255, 0, 255],
    [0, 255, 0, 255],
  ]);
});

test("ImageData and the context's pixel methods check their arguments", async () => {
  const out = await inPage(
    `var d = new ImageData(2, 3);
     d.width = 9;
     return [
       d.width, d.pixelFormat, d.colorSpace,
       thrown(function () { new ImageData(10); }),
       thrown(function () { new ImageData(0, 10); }),
       thrown(function () { new ImageData(new Uint8ClampedArray(0), 1); }),
       thrown(function () { new ImageData(new Uint8ClampedArray(3), 1); }),
       thrown(function () { new ImageData(new Uint8ClampedArray(4), 1, 2); }),
       thrown(function () { new ImageData(self, 4, 4); }),
       thrown(function () { new ImageData(4, 4, { pixelFormat: 'unorm8' }); }),
       thrown(function () { x.createImageData(null); }),
       thrown(function () { x.createImageData(Infinity, 10); }),
       thrown(function () { CanvasRenderingContext2D.prototype.createImageData.call({}, d); }),
       thrown(function () { x.getImageData(NaN, 0, 1, 1); }),
       thrown(function () { x.getImageData(10, 0xffffffff, 1, 1); }),
       thrown(function () { x.putImageData(d, Infinity, 0); }),
       thrown(function () { x.scale(1); }),
       thrown(function () { x.setTransform(1, 0); }),
       thrown(function () { x.isPointInPath(0, 0, 'gazonk'); }),
       thrown(function () { c.getContext(); }),
     ];`,
  );
  assert.deepEqual(out, [
    2,
    'rgba-unorm8',
    'srgb',
    'TypeError',
    'IndexSizeError',
    'InvalidStateError',
    'InvalidStateError',
    'IndexSizeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
  ]);
});

test('an arc from 0 to a whole turn anticlockwise is a circle, a stop of no legacy colour mixes in Oklab, and a stop needs both its arguments', async () => {
  const out = await inPage(
    `x.fillStyle = '#f00';
     x.beginPath(); x.arc(50, 25, 20, 0, 2 * Math.PI, true); x.fill();
     var circle = [at(50, 25), at(50, 10), at(5, 5)];
     x.clearRect(0, 0, 100, 50);
     var g = x.createLinearGradient(0, 0, 100, 0);
     g.addColorStop(0, '#f00');
     g.addColorStop(1, 'color-mix(in srgb, #0f0, #00f)');
     x.fillStyle = g; x.fillRect(0, 0, 100, 50);
     var mixed = at(50, 25);
     x.fillStyle = '#f00'; x.fillStyle = 'ThreeDDarkShadow';
     return [circle, mixed, x.fillStyle !== '#ff0000' && x.fillStyle[0] === '#',
       thrown(function () { g.addColorStop(Infinity, '#000'); }),
       [thrown(function () { g.addColorStop(); }),
        thrown(function () { g.addColorStop(0); }),
        g.addColorStop.length]];`,
  );
  const [circle, mixed, system, stop, missing] = out as [
    number[][],
    number[],
    boolean,
    string,
    unknown[],
  ];
  assert.deepEqual(circle, [
    [255, 0, 0, 255],
    [255, 0, 0, 255],
    [0, 0, 0, 0],
  ]);
  // Chrome's 167, 106, 88 at the middle, where sRGB would be 128, 64, 64
  [167, 106, 88, 255].forEach((v, k) =>
    assert.ok(Math.abs(mixed[k] - v) <= 3, `${mixed} for 167,106,88`),
  );
  assert.equal(system, true, 'a system colour is a colour');
  assert.equal(stop, 'TypeError');
  // WPT's 2d.conformance.requirements.missingargs: a colour of undefined
  // was read, and refused as a SyntaxError
  assert.deepEqual(missing, ['TypeError', 'TypeError', 2]);
});

test('a filled ring is as round as the circle a wide pen strokes', async () => {
  // WPT's 2d.strokeStyle.gradient.arc: a filled curve was cut into chords a
  // quarter of a pixel off it, a polygon up to 61 levels from the stroke
  const worst = (await inPage(
    `c.width = 200; c.height = 200;
     x.lineWidth = 20; x.beginPath(); x.arc(100, 100, 60, 0, 2 * Math.PI); x.stroke();
     var stroked = x.getImageData(0, 0, 200, 200).data;
     x.clearRect(0, 0, 200, 200);
     x.beginPath(); x.arc(100, 100, 70, 0, 2 * Math.PI); x.arc(100, 100, 50, 0, 2 * Math.PI, true); x.fill();
     var filled = x.getImageData(0, 0, 200, 200).data;
     var worst = 0;
     for (var i = 3; i < filled.length; i += 4) worst = Math.max(worst, Math.abs(filled[i] - stroked[i]));
     return worst;`,
  )) as number;
  assert.ok(worst > 0 && worst <= 16, `${worst} levels apart`);
});

test('a sprite drawn at a device scale, clipped, is the copy the general path makes', async () => {
  // a page at 2x draws a bitmap its own size through scale(2), under a
  // rounded clip: a row copy, which is every pixel the resampling path
  // makes of it, and the same each time the scene is drawn again
  const out = (await inPage(
    `var d = document.createElement('canvas'); d.width = 80; d.height = 40;
     var y = d.getContext('2d');
     for (var i = 0; i < 80; i += 1) {
       y.fillStyle = 'rgba(' + (i * 3) + ', 200, 40, ' + (i % 5 === 0 ? 0.5 : 1) + ')';
       y.fillRect(i, 0, 1, 40);
     }
     var draw = function (w) {
       x.setTransform(1, 0, 0, 1, 0, 0);
       x.clearRect(0, 0, 100, 50);
       x.save();
       x.scale(2, 2);
       x.beginPath();
       x.roundRect(2, 2, 36, 18, 8);
       x.clip();
       x.globalAlpha = 0.9;
       x.drawImage(d, 0, 0, w, 20);
       x.restore();
       return Array.from(x.getImageData(0, 0, 100, 50).data);
     };
     var fast = draw(40);
     var again = draw(40);
     var general = draw(40 + 1e-9);
     var worst = 0;
     for (var k = 0; k < fast.length; k += 1) {
       worst = Math.max(worst, Math.abs(fast[k] - general[k]));
     }
     return { same: fast.every(function (v, k) { return v === again[k]; }),
              worst: worst, drawn: fast.some(function (v) { return v > 0; }) };`,
  )) as { same: boolean; worst: number; drawn: boolean };
  assert.equal(out.drawn, true);
  assert.equal(out.same, true);
  assert.ok(out.worst <= 1, `${out.worst} levels from the general path`);
});

test('a large opaque fill, a ring and a copy of a canvas keep to a clip and to what they cover', async () => {
  const out = (await inPage(
    `c.width = 220; c.height = 140;
     var at2 = function (px, py) { return Array.from(x.getImageData(px, py, 1, 1).data); };
     x.fillStyle = 'rgb(10, 20, 30)';
     x.fillRect(0, 0, 220, 140);
     // a rounded window: the clip cuts a fill that covers all of the canvas
     x.save();
     x.beginPath();
     x.roundRect(20, 10, 180, 120, 30);
     x.clip();
     x.fillStyle = 'rgb(200, 100, 50)';
     x.fillRect(0, 0, 220, 140);
     x.restore();
     var fill = [at2(110, 70), at2(5, 5), at2(21, 11), at2(22, 70), at2(19, 70), at2(110, 11), at2(110, 9)];
     // a ring: only its line is drawn, whatever its box
     x.fillStyle = 'rgb(0, 0, 0)';
     x.fillRect(0, 0, 220, 140);
     x.strokeStyle = 'rgb(255, 0, 0)';
     x.lineWidth = 2;
     x.strokeRect(10, 10, 200, 120);
     var ring = [at2(110, 70), at2(110, 10), at2(10, 70), at2(110, 30)];
     // a copy of a canvas with a soft edge, under a clip
     var d = document.createElement('canvas'); d.width = 220; d.height = 140;
     var y = d.getContext('2d');
     y.fillStyle = 'rgb(0, 200, 0)';
     y.fillRect(40, 30, 140, 80);
     y.fillStyle = 'rgba(0, 0, 255, 0.5)';
     y.fillRect(0, 0, 40, 140);
     x.fillStyle = 'rgb(255, 255, 255)';
     x.fillRect(0, 0, 220, 140);
     x.save();
     x.beginPath();
     x.roundRect(10, 10, 200, 120, 20);
     x.clip();
     x.drawImage(d, 0, 0);
     x.restore();
     var copy = [at2(100, 70), at2(20, 70), at2(2, 70), at2(100, 20), at2(11, 11)];
     return { fill: fill, ring: ring, copy: copy };`,
  )) as Record<string, number[][]>;
  // inside the window the colour, outside the old, and a corner is cut round
  assert.deepEqual(out.fill[0], [200, 100, 50, 255]);
  assert.deepEqual(out.fill[1], [10, 20, 30, 255]);
  assert.deepEqual(out.fill[2], [10, 20, 30, 255], 'the corner is rounded off');
  assert.deepEqual(out.fill[3], [200, 100, 50, 255]);
  assert.deepEqual(out.fill[4], [10, 20, 30, 255]);
  assert.deepEqual(out.fill[5], [200, 100, 50, 255]);
  assert.deepEqual(out.fill[6], [10, 20, 30, 255]);
  // the ring draws its line and nothing inside it
  assert.deepEqual(out.ring[0], [0, 0, 0, 255]);
  assert.deepEqual(out.ring[1], [255, 0, 0, 255]);
  assert.deepEqual(out.ring[2], [255, 0, 0, 255]);
  assert.deepEqual(out.ring[3], [0, 0, 0, 255]);
  // the copy: opaque where it is, mixed where it is not, cut by the clip
  assert.deepEqual(out.copy[0], [0, 200, 0, 255]);
  assert.deepEqual(out.copy[1], [127, 127, 255, 255]);
  assert.deepEqual(out.copy[2], [255, 255, 255, 255]);
  assert.deepEqual(out.copy[3], [255, 255, 255, 255]);
  assert.deepEqual(out.copy[4], [255, 255, 255, 255]);
});

test('a line dash keeps what it was for a value that is not finite or below 0, and says an odd list twice', async () => {
  // WPT's manual/line-styles/setLineDash
  const out = await inPage(
    `x.setLineDash([1, 2, 3, 4]); var seen = [];
     [[Infinity], [NaN], [-1], [1, -1]].forEach(function (d) {
       x.setLineDash(d); seen.push(x.getLineDash().join());
     });
     x.setLineDash([5, 10, 15]); seen.push(x.getLineDash().join());
     x.setLineDash(['1', 2]); seen.push(x.getLineDash().join());
     x.setLineDash([]); seen.push(x.getLineDash().join());
     return seen;`,
  );
  assert.deepEqual(out, [
    '1,2,3,4',
    '1,2,3,4',
    '1,2,3,4',
    '1,2,3,4',
    '5,10,15,5,10,15',
    '1,2',
    '',
  ]);
});

test("a context's filter runs over what a draw paints, before its alpha, its shadow and its clip", async () => {
  // WPT's manual/filters/canvas-filter-*: the filter was kept and ran over
  // nothing
  const out = await inPage(
    `var seen = [];
     x.filter = 'drop-shadow(10px 10px 0 red)';
     x.fillStyle = '#000'; x.fillRect(5, 5, 20, 20);
     seen.push(at(10, 10), at(28, 28), at(40, 40));
     x.clearRect(0, 0, 100, 50); seen.push(at(28, 28));
     x.filter = 'opacity(50%)'; x.fillStyle = '#00f'; x.fillRect(50, 0, 10, 10);
     seen.push(at(55, 5));
     x.filter = 'invert(1)'; x.globalAlpha = 0.5; x.fillStyle = '#fff';
     x.fillRect(70, 0, 10, 10); seen.push(at(75, 5));
     x.globalAlpha = 1; x.filter = 'blur(2px)'; x.fillStyle = '#0f0';
     x.fillRect(80, 30, 10, 10); seen.push(at(79, 35)[3] > 0, at(85, 35)[3] > 240);
     x.filter = 'none'; x.fillRect(0, 40, 4, 4); seen.push(at(1, 41));
     return seen;`,
  );
  assert.deepEqual(out, [
    [0, 0, 0, 255],
    [255, 0, 0, 255],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 255, 128],
    [0, 0, 0, 128],
    true,
    true,
    [0, 255, 0, 255],
  ]);
});

test("a context's filter takes a system colour and a light-dark(), as its fill does", async () => {
  // WPT's canvas_shadows_system_colors: a list with one was no filter, and
  // was ignored
  const out = await inPage(
    `var seen = [];
     x.filter = 'drop-shadow(0px 30px 0 GrayText)'; seen.push(x.filter);
     x.fillRect(0, 0, 20, 20); seen.push(at(10, 40));
     x.filter = 'none'; x.fillStyle = 'GrayText'; x.fillRect(50, 0, 10, 10); seen.push(at(55, 5));
     x.filter = 'drop-shadow(0px 30px 0 light-dark(red, blue))';
     x.fillRect(70, 0, 20, 20); seen.push(at(80, 40));
     var e = document.createElement('i'); e.style.color = 'GrayText';
     document.body.appendChild(e);
     seen.push(getComputedStyle(e).color.match(/\\d+/g).map(Number));
     return seen;`,
  );
  const [text, shadow, fill, picked, css] = out as unknown[];
  assert.equal(text, 'drop-shadow(0px 30px 0 GrayText)');
  assert.deepEqual(shadow, fill);
  // the one the page's text is set in, which is the palette's
  assert.deepEqual((fill as number[]).slice(0, 3), css);
  assert.deepEqual(picked, [255, 0, 0, 255]);
});

test('a layer is drawn as one with the alpha, the operator and the filter there were, which are set back in it', async () => {
  // Chromium's canvas layers (WPT's 2d.layer.*): what is drawn in it is
  // composited once, at endLayer, as an image is
  const out = await inPage(
    `x.fillStyle = 'rgb(0, 0, 255)'; x.fillRect(0, 0, 100, 50);
     x.globalAlpha = 0.5; x.filter = 'blur(1px)';
     x.beginLayer();
     var inside = [x.globalAlpha, x.filter, x.globalCompositeOperation];
     x.fillStyle = 'rgb(255, 0, 0)'; x.fillRect(0, 0, 50, 50);
     x.fillRect(0, 0, 50, 50);
     x.endLayer();
     var after = [x.globalAlpha, x.filter];
     return [inside, after, at(10, 25), at(90, 25)];`,
  );
  assert.deepEqual(out, [
    [1, 'none', 'source-over'],
    [0.5, 'blur(1px)'],
    // red over blue at half once, not twice; the half is of the layer's own
    // bytes, before its filter, so a level of it is the rounding's
    [128, 0, 127, 255],
    [0, 0, 255, 255],
  ]);
});

test('a layer is closed by endLayer alone, and its pixels are no image while it is open', async () => {
  const out = await inPage(
    `var r = [];
     r.push(thrown(function () { x.endLayer(); }));
     x.beginLayer(); r.push(thrown(function () { x.restore(); }));
     x.save(); r.push(thrown(function () { x.endLayer(); })); x.restore();
     r.push(thrown(function () { x.getImageData(0, 0, 1, 1); }));
     r.push(thrown(function () { c.toDataURL(); }));
     r.push(thrown(function () { x.createPattern(c, 'repeat'); }));
     x.endLayer();
     r.push(thrown(function () { x.getImageData(0, 0, 1, 1); }));
     x.beginLayer(); x.reset(); r.push(thrown(function () { x.endLayer(); }));
     r.push(thrown(function () { x.beginLayer(1); }));
     r.push(thrown(function () {
       x.beginLayer({filter: {name: 'colorMatrix', values: 'foo'}});
     }));
     r.push(thrown(function () { x.endLayer(); }));
     return r;`,
  );
  assert.deepEqual(out, [
    'InvalidStateError',
    'InvalidStateError',
    'InvalidStateError',
    'InvalidStateError',
    'InvalidStateError',
    'InvalidStateError',
    'none',
    'InvalidStateError',
    'TypeError',
    'TypeError',
    'InvalidStateError',
  ]);
});

test("a layer's filter objects are run over it, and a clip there was cuts it after them", async () => {
  const out = await inPage(
    `x.beginPath(); x.rect(0, 0, 50, 50); x.clip();
     x.beginLayer({filter: [
       {name: 'colorMatrix', values: [0,0,0,0,0, 1,1,1,1,0, 0,0,0,0,0, 0,0,0,1,0]},
     ]});
     x.fillStyle = 'rgb(255, 0, 0)'; x.fillRect(0, 0, 100, 50);
     x.endLayer();
     return [at(10, 25), at(90, 25)];`,
  );
  // red made green by the matrix; outside the clip, nothing
  assert.deepEqual(out, [
    [0, 255, 0, 255],
    [0, 0, 0, 0],
  ]);
});

test("a layer's blur brings in what is drawn past the canvas's edge, and its room is no transform a page reads", async () => {
  // WPT's 2d.layer.blur-from-outside-canvas: a layer the canvas's size had
  // nothing past its edge for the blur to spread back in
  const out = await inPage(
    `x.filter = 'blur(10px)';
     x.beginLayer();
     var m = x.getTransform();
     x.beginPath(); x.rect(0, 0, 20, 20);
     var hit = [x.isPointInPath(10, 10), x.isPointInPath(30, 10)];
     x.fillStyle = 'rgb(0, 0, 255)'; x.fillRect(101, 0, 50, 50);
     x.endLayer();
     return [[m.e, m.f], hit, at(99, 25)[2] > 0, at(10, 25)];`,
  );
  assert.deepEqual(out, [[0, 0], [true, false], true, [0, 0, 0, 0]]);
});

test('a canvas asked for image/jpeg is had as a JPEG, and as a PNG for any other type', async () => {
  // HTML 4.12.5 (WPT density-size-correction/density-corrected-natural-
  // size, whose piexif refused the PNG `toDataURL('image/jpeg')` gave)
  const out = await inPage(
    `x.fillStyle = 'rgba(0, 128, 0, 0.5)'; x.fillRect(0, 0, 100, 50);
     var jpeg = c.toDataURL('image/jpeg', 0.9);
     var bytes = atob(jpeg.slice(jpeg.indexOf(',') + 1));
     return [jpeg.slice(0, 23), bytes.charCodeAt(0), bytes.charCodeAt(1),
       c.toDataURL('image/webp').slice(0, 22),
       c.toDataURL().slice(0, 22)];`,
  );
  assert.deepEqual(out, [
    'data:image/jpeg;base64,',
    0xff,
    0xd8,
    'data:image/png;base64,',
    'data:image/png;base64,',
  ]);
});

test("an image's source rectangle is in its density-corrected size, which its EXIF makes other than its pixels'", async () => {
  // HTML 4.12.5.1.14 (WPT's density-corrected-image-in-canvas): a JPEG of
  // 20 by 10 pixels made at 144 dpi is 10 by 5, so a source rectangle from
  // x 5 is its right half, which is blue, where it read its left, red
  const jpeg = (await import('jpeg-js')).default;
  const data = new Uint8Array(20 * 10 * 4);
  for (let i = 0; i < 200; i += 1) {
    const right = i % 20 >= 10;
    data.set(right ? [0, 0, 255, 255] : [255, 0, 0, 255], i * 4);
  }
  const bytes = withDensity(
    new Uint8Array(jpeg.encode({ data, width: 20, height: 10 }, 95).data),
    { x: 144, y: 144, width: 10, height: 5 },
  );
  const page = await scriptedPage(
    `<img id="i" src="dense.jpg"><script>
      onload = function () {
        var i = document.getElementById('i');
        var c = document.createElement('canvas'); c.width = c.height = 4;
        var x = c.getContext('2d');
        x.drawImage(i, 5, 0, 5, 5, 0, 0, 4, 4);
        var p = x.getImageData(2, 2, 1, 1).data;
        console.log('out ' + JSON.stringify([i.naturalWidth, p[0] < 64, p[2] > 192]));
      };
    </script>`,
    5000,
    { 'https://example.test/dense.jpg': bytes },
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [10, true, true]);
});

test("getContext('2d') converts its options each time, whether or not there is a context to answer", async () => {
  // Web IDL converts the argument before anything else is asked: a getter
  // runs again, and what is no colour space throws on a canvas that has one
  const out = await inPage(
    `var read = [];
     var options = {
       get willReadFrequently() { read.push('reads'); return false; },
       get alpha() { read.push('alpha'); return true; },
       get colorSpace() {
         return { toString: function () { read.push('space'); return 'srgb'; } };
       },
     };
     var d = document.createElement('canvas');
     var first = d.getContext('2d', options);
     var once = read.join();
     read = [];
     var same = d.getContext('2d', options) === first;
     return [once, read.join(), same,
       thrown(function () { d.getContext('2d', { colorSpace: 'x' }); })];`,
  );
  assert.deepEqual(out, [
    'alpha,space,reads',
    'alpha,space,reads',
    true,
    'TypeError',
  ]);
});

test('a CanvasFilter is a filter of objects, which a context reads back, runs over each draw and takes from another', async () => {
  // WPT's 2d.filter.canvasFilterObject.*: `CanvasFilter` was not defined
  const out = await inPage(
    `var seen = [];
     var why = function (f) { try { f(); } catch (e) { return e.name; } };
     seen.push(why(function () { new CanvasFilter(); }), why(function () { new CanvasFilter({ name: 'gaussianBlur' }); }));
     var red = new CanvasFilter({ name: 'componentTransfer', funcR: { type: 'linear', slope: 0, intercept: 1 } });
     x.filter = red; seen.push(x.filter === red, String(x.filter));
     x.filter = 'no filter'; seen.push(x.filter === red);
     x.fillStyle = '#000'; x.fillRect(5, 5, 10, 10); seen.push(at(10, 10), at(20, 10));
     x.save(); x.filter = 'none'; x.fillRect(20, 5, 10, 10); seen.push(at(25, 10)); x.restore();
     x.fillRect(35, 5, 10, 10); seen.push(at(40, 10));
     x.filter = new CanvasFilter([{ name: 'dropShadow', dx: 15, dy: 10, stdDeviation: 0, floodColor: '#0f0' }, { name: 'nothing known' }]);
     x.fillRect(60, 5, 10, 10); seen.push(at(65, 10), at(80, 20));
     x.filter = new CanvasFilter({ name: 'nothing known' }); x.fillRect(90, 5, 5, 5); seen.push(at(92, 7));
     var o = new OffscreenCanvas(40, 40).getContext('2d');
     o.filter = new CanvasFilter({ name: 'turbulence', baseFrequency: 0.1, type: 'fractalNoise' }); o.fillRect(0, 0, 1, 1);
     seen.push(o.getImageData(35, 35, 1, 1).data[3] > 0);
     return seen;`,
  );
  assert.deepEqual(out, [
    'TypeError',
    'TypeError',
    true,
    '[object CanvasFilter]',
    true,
    [255, 0, 0, 255],
    [0, 0, 0, 0],
    [0, 0, 0, 255],
    [255, 0, 0, 255],
    [0, 0, 0, 255],
    [0, 255, 0, 255],
    [0, 0, 0, 255],
    true,
  ]);
});

test("what a context's filter casts shows through a shape its alpha half draws", async () => {
  // WPT's 2d.filter.drop-shadow-globalAlpha: the alpha was the whole's
  const out = (await inPage(
    `x.filter = 'drop-shadow(10px 0 0 #f00)'; x.globalAlpha = 0.5;
     x.fillStyle = '#00f'; x.fillRect(5, 5, 20, 20);
     var seen = [at(8, 10), at(20, 10), at(30, 10)];
     // and a layer under it the same
     x.reset(); x.filter = 'drop-shadow(10px 0 0 #f00)'; x.globalAlpha = 0.5;
     x.beginLayer(); x.fillStyle = '#00f'; x.fillRect(5, 5, 20, 20); x.endLayer();
     return seen.concat([at(8, 10), at(20, 10), at(30, 10)]);`,
  )) as number[][];
  assert.deepEqual(out[0], [0, 0, 255, 128]);
  assert.deepEqual(out[2], [255, 0, 0, 128]);
  assert.deepEqual(out.slice(3), out.slice(0, 3));
  const [red, , blue, alpha] = out[1];
  assert.ok(red > 75 && blue > 160 && alpha > 185, String(out[1]));
});

test('a gradient mixes in the colour space and round the hue a page asks for', async () => {
  // WPT's 2d.gradient.colorInterpolationMethod and hueInterpolationMethod
  const out = await inPage(
    `var g = x.createLinearGradient(0, 0, 100, 0);
     g.addColorStop(0, '#f00'); g.addColorStop(1, '#0f0');
     var draw = function (space, hue) {
       if (space) g.colorInterpolationMethod = space;
       if (hue) g.hueInterpolationMethod = hue;
       x.fillStyle = g; x.fillRect(0, 0, 100, 50); return at(50, 25).slice(0, 3);
     };
     var names = [g.colorInterpolationMethod, g.hueInterpolationMethod];
     var drawn = [draw(), draw('hsl'), draw('hsl', 'longer'), draw('srgb-linear'), draw('none', 'none')];
     return [names, drawn, g.colorInterpolationMethod, g.hueInterpolationMethod];`,
  );
  const [names, drawn, space, hue] = out as [
    string[],
    number[][],
    string,
    string,
  ];
  assert.deepEqual(names, ['srgb', 'shorter']);
  const near = [
    [127, 128, 0],
    [252, 255, 0],
    [0, 4, 255],
    [187, 188, 0],
    [187, 188, 0],
  ];
  drawn.forEach((rgb, i) =>
    rgb.forEach((v, k) =>
      assert.ok(Math.abs(v - near[i][k]) <= 5, `${i}: ${rgb}`),
    ),
  );
  assert.deepEqual([space, hue], ['srgb-linear', 'longer']);
});

test("a canvas's light-dark() is its own scheme's, and one that is no colour is ignored", async () => {
  // WPT's 2d.fillStyle.lightdark.* and 2d.gradient.lightdark.*
  const out = await inPage(
    `document.documentElement.appendChild(c);
     var set = function (v) { x.fillStyle = v; return x.fillStyle; };
     var said = [set('light-dark(#f00, #00f)')];
     c.style.colorScheme = 'dark'; said.push(set('light-dark(#f00, #00f)'));
     c.style.colorScheme = 'light'; said.push(set('light-dark(#f00, #00f)'));
     x.fillStyle = '#0f0';
     said.push(set('light-dark(red)'), set('light-dark(red, notacolor)'), set('light-dark(red, blue) extra'));
     var g = x.createLinearGradient(0, 0, 100, 0);
     g.addColorStop(0, '#f00'); g.addColorStop(1, 'light-dark(rgb(0, 255, 0), blue)');
     x.fillStyle = g; x.fillRect(0, 0, 100, 50);
     return [said, at(50, 25), thrown(function () { g.addColorStop(0, 'light-dark(red, notacolor)'); })];`,
  );
  const [said, mid, error] = out as [string[], number[], string];
  assert.deepEqual(said, [
    '#ff0000',
    '#0000ff',
    '#ff0000',
    '#00ff00',
    '#00ff00',
    '#00ff00',
  ]);
  assert.ok(Math.abs(mid[0] - 127) <= 3 && Math.abs(mid[1] - 128) <= 3);
  assert.match(String(error), /SyntaxError/);
});

test("a filter of one drop shadow is exact, and a layer's falls the way the drawing was turned", async () => {
  // WPT's 2d.layer.opaque-canvas.* and 2d.layer.ctm.layer-filter: the layer
  // went to the host and back as bytes, a level off once it was drawn
  const out = (await inPage(
    `var two = function (y) {
       y.fillStyle = 'green'; y.fillRect(20, 10, 30, 30);
       y.globalAlpha = 0.8; y.fillStyle = 'yellow'; y.fillRect(30, 5, 30, 30);
     };
     var make = function () {
       var y = document.createElement('canvas').getContext('2d', { alpha: false });
       y.fillStyle = 'purple'; y.fillRect(0, 0, 100, 50); return y;
     };
     var all = function (y) { return Array.from(y.getImageData(0, 0, 80, 50).data).join(); };
     var shade = 'rgba(200, 100, 50, 0.5)';
     var layer = document.createElement('canvas').getContext('2d'); two(layer);
     var want = make(); want.shadowColor = shade; want.shadowOffsetX = -10; want.shadowOffsetY = 10; want.drawImage(layer.canvas, 0, 0);
     var css = make(); css.filter = 'drop-shadow(-10px 10px 0 ' + shade + ')'; css.beginLayer(); two(css); css.endLayer();
     var own = make(); own.beginLayer({ filter: { name: 'dropShadow', dx: -10, dy: 10, stdDeviation: 0, floodColor: shade } }); two(own); own.endLayer();
     // turned a quarter and doubled, 5 across and 5 down is 10 left and 10 down
     x.translate(50, 10); x.rotate(Math.PI / 2); x.scale(2, 2);
     x.beginLayer({ filter: 'drop-shadow(5px 5px 0 #0f0)' }); x.fillRect(0, 0, 5, 5); x.endLayer();
     return [all(css) === all(want), all(own) === all(want), at(45, 15), at(35, 25), at(55, 25)];`,
  )) as unknown[];
  assert.deepEqual(out, [
    true,
    true,
    [0, 0, 0, 255],
    [0, 255, 0, 255],
    [0, 0, 0, 0],
  ]);
});

test("a canvas with image-orientation: none draws an image as its file has it, and so does a bitmap made with imageOrientation 'none'", async () => {
  // csswg-drafts#4666, WPT's drawImage-from-element-orientation-none and
  // createImageBitmap-exif-orientation_none
  const rgba = new Uint8Array(32 * 16 * 4);
  for (let i = 0; i < 32 * 16; i += 1) {
    rgba.set(i % 32 < 16 ? [255, 0, 0, 255] : [0, 0, 255, 255], i * 4);
  }
  const jpeg = Buffer.from(encodeJpeg(32, 16, rgba, 1)!);
  // an APP1 segment whose EXIF says 6, a quarter turn clockwise
  const exif = Buffer.from(
    'ffe1002245786966' +
      '00004d4d002a00000008000101120003000000010006' +
      '000000000000',
    'hex',
  );
  const turned = Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]);
  const page = await scriptedPage(
    `<img id="i" src="turned.jpg">
     <canvas id="a" width="32" height="32"></canvas>
     <canvas id="b" width="32" height="32" style="image-orientation: none"></canvas>
     <script>
     var i = document.getElementById('i');
     i.onload = function () {
       var draw = function (id, what) {
         var y = document.getElementById(id).getContext('2d'); y.clearRect(0, 0, 32, 32); y.drawImage(what, 0, 0);
         return [[4, 4], [28, 4], [4, 28]].map(function (p) {
           var d = y.getImageData(p[0], p[1], 1, 1).data; return !d[3] ? '-' : d[0] > d[2] ? 'r' : 'b';
         }).join('');
       };
       var drawn = [draw('a', i), draw('b', i)];
       createImageBitmap(i, { imageOrientation: 'none' }).then(function (none) {
         return createImageBitmap(i).then(function (own) {
           console.log('out ' + JSON.stringify(drawn.concat(draw('a', none), draw('a', own), draw('b', own), none.width, own.width)));
         });
       });
     };
     </script>`,
    5000,
    { [new URL('turned.jpg', PAGE).href]: turned },
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    'r-b',
    'rb-',
    'rb-',
    'r-b',
    // a bitmap of the image as it is turned, on the canvas that turns none
    'rb-',
    32,
    16,
  ]);
});

test("a canvas's url() filter draws in the colours rules give its primitives, and one that would tell of a visited link taints it", async () => {
  // Filter Effects 1, 14, and WPT's svg-filter-visited-link-color-taints and
  // svg-filter-feImage-cross-origin-taint
  const page = await scriptedPage(
    `<style>.f { flood-color: #0f0 } a:visited .f { flood-color: #f00 } .g, a:visited .g { flood-color: #00f }</style>
     <svg width="0" height="0">
       <filter id="plain" color-interpolation-filters="sRGB"><feFlood class="f"/></filter>
       <a href="elsewhere"><filter id="link" color-interpolation-filters="sRGB"><feFlood class="f"/></filter>
         <filter id="same" color-interpolation-filters="sRGB"><feFlood class="g"/></filter></a>
       <a id="later"><filter id="late" color-interpolation-filters="sRGB"><feFlood class="f"/></filter></a>
       <filter id="image"><feImage href="https://other.test/a.png"/></filter>
     </svg>
     <script>
     var drawn = function (id) {
       var y = document.createElement('canvas').getContext('2d');
       y.filter = 'url(#' + id + ')'; y.fillRect(0, 0, 50, 50);
       try { return Array.from(y.getImageData(25, 25, 1, 1).data).join(); } catch (e) { return e.name; }
     };
     var out = ['plain', 'link', 'same', 'late', 'image'].map(drawn);
     document.getElementById('later').setAttribute('href', '');
     out.push(drawn('late'));
     console.log('out ' + JSON.stringify(out));
     </script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    '0,255,0,255',
    'SecurityError',
    '0,0,255,255',
    '0,255,0,255',
    'SecurityError',
    'SecurityError',
  ]);
});

test("a canvas reads AccentColor as its element's accent-color", async () => {
  // WPT's accent-color-keyword-resolution
  const page = await scriptedPage(
    `<div style="accent-color:rgb(12,34,56)"><canvas id="c"></canvas></div><script>
     var x = document.getElementById('c').getContext('2d'), r = [];
     x.fillStyle = 'AccentColor'; r.push(x.fillStyle);
     c.style.accentColor = 'rgb(78,90,123)';
     x.fillStyle = 'accentcolor'; r.push(x.fillStyle);
     console.log('out ' + r.join(' '));</script>`,
  );
  assert.strictEqual(await page.until('out'), '#0c2238 #4e5a7b');
});

test('getContext reads its options each time and before it asks what the canvas is, whose getters may have given it a context', async () => {
  const out = (await inPage(
    `var seen = [];
     var made = function () { return document.createElement('canvas'); };
     ['2d', 'bitmaprenderer', 'webgl', 'webgl2'].forEach(function (outer) {
       var c = made(), inner;
       var o = { get alpha() { inner = inner || c.getContext('2d'); return true; } };
       var got = c.getContext(outer, o);
       seen.push([outer, outer === '2d' ? got === inner && !!got : got === null, c.getContext('2d') === inner]);
       // one that has a context is asked all the same
       var reads = 0;
       c.getContext(outer, { get alpha() { reads++; } });
       seen.push(reads);
       // one that gives its control away as its options are read
       var gone = made();
       seen.push(thrown(function () {
         gone.getContext(outer, { get alpha() { gone.transferControlToOffscreen(); } });
       }));
       // and one that had, whose getter's error comes first
       seen.push(thrown(function () {
         gone.getContext(outer, { get alpha() { throw new RangeError('x'); } });
       }));
     });
     return seen;`,
  )) as unknown[];
  assert.deepEqual(
    out,
    ['2d', 'bitmaprenderer', 'webgl', 'webgl2'].flatMap((kind) => [
      [kind, true, true],
      1,
      'InvalidStateError',
      'RangeError',
    ]),
  );
});

test('a canvas in no document sets its text in the direction its own dir says, and a null takes no room', async () => {
  const out = (await inPage(
    `var c = document.createElement('canvas');
     c.dir = 'rtl';
     var x = c.getContext('2d');
     x.font = '20px sans-serif';
     var m = x.measureText('ABC');
     var plain = document.createElement('canvas').getContext('2d');
     plain.font = '20px sans-serif';
     var p = plain.measureText('ABC');
     return [m.actualBoundingBoxLeft > 10, p.actualBoundingBoxLeft > 10,
       x.measureText('\\u0000').width,
       plain.measureText('A\\u0000B').width === plain.measureText('A\\u200bB').width];`,
  )) as unknown[];
  assert.deepEqual(out, [true, false, 0, true]);
});
