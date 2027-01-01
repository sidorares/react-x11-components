// A page's canvas drawn on the host's native context
// (REACT_X11_NATIVE_CANVAS, `src/html/native-canvas.ts`) is recorded by
// the realm; what the host's context draws differently from a browser's — a
// shadow, a pattern, an operator that clears what a draw misses — sends the
// canvas on in the realm (`nativeBail`). These run with no Cocoa app, where
// the host never draws what was recorded: what they pin is the realm's side,
// that the canvas that goes on in JavaScript draws what the page asked for,
// cut by the clips it had been given while it was recorded.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';
import * as ntk from 'react-x11/ntk';

import { NativeCanvas, decodeBatch } from '../../src/html/native-canvas.js';
import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test =
  SCRIPTS_CONTAINED && process.platform === 'darwin' ? nodeTest : nodeTest.skip;

async function inPage(code: string): Promise<unknown> {
  const was = [
    process.env.REACT_X11_NATIVE_CANVAS,
    process.env.REACT_X11_BACKEND,
  ];
  process.env.REACT_X11_NATIVE_CANVAS = '1';
  process.env.REACT_X11_BACKEND = 'cocoa';
  try {
    const page = await scriptedPage(
      `<script>console.log("out " + JSON.stringify((function () {
        var c = document.createElement('canvas'); c.width = 40; c.height = 30;
        var x = c.getContext('2d');
        var at = function (px, py) {
          return Array.from(x.getImageData(px, py, 1, 1).data);
        };
        ${code}
      })()));</script>`,
    );
    const out = JSON.parse(await page.until('out'));
    page.result.unmount();
    return out;
  } finally {
    if (was[0] === undefined) delete process.env.REACT_X11_NATIVE_CANVAS;
    else process.env.REACT_X11_NATIVE_CANVAS = was[0];
    if (was[1] === undefined) delete process.env.REACT_X11_BACKEND;
    else process.env.REACT_X11_BACKEND = was[1];
  }
}

test('a canvas that draws a shadow goes on in the realm, and draws it', async () => {
  const out = (await inPage(
    `x.fillStyle = 'rgb(255, 0, 0)';
     x.shadowColor = 'rgb(0, 0, 255)';
     x.shadowOffsetX = 10;
     x.fillRect(2, 2, 10, 10);
     return { shape: at(5, 5), shadow: at(15, 5), none: at(35, 25) };`,
  )) as Record<string, number[]>;
  assert.deepEqual(out.shape, [255, 0, 0, 255]);
  assert.deepEqual(out.shadow, [0, 0, 255, 255], 'the shadow is cast');
  assert.deepEqual(out.none, [0, 0, 0, 0]);
});

test('a clip given while the canvas was recorded still cuts what is drawn after it goes on in the realm', async () => {
  const out = (await inPage(
    `x.beginPath();
     x.rect(0, 0, 20, 30);
     x.clip();
     x.shadowColor = 'rgb(0, 0, 255)';
     x.shadowOffsetX = 1;
     x.fillStyle = 'rgb(255, 0, 0)';
     x.fillRect(0, 0, 40, 30);
     return { inside: at(10, 10), outside: at(30, 10) };`,
  )) as Record<string, number[]>;
  assert.deepEqual(out.inside, [255, 0, 0, 255]);
  assert.deepEqual(out.outside, [0, 0, 0, 0], 'cut by the clip');
});

test('a saved state with a clip is restored to it after the canvas goes on in the realm', async () => {
  const out = (await inPage(
    `x.save();
     x.beginPath();
     x.rect(0, 0, 20, 30);
     x.clip();
     x.shadowColor = 'rgb(0, 0, 255)';
     x.shadowOffsetX = 1;
     x.fillStyle = 'rgb(255, 0, 0)';
     x.fillRect(0, 0, 10, 10);
     x.restore();
     x.shadowOffsetX = 0;
     x.fillStyle = 'rgb(0, 255, 0)';
     x.fillRect(30, 0, 10, 10);
     return { was: at(5, 5), after: at(35, 5) };`,
  )) as Record<string, number[]>;
  assert.deepEqual(out.was, [255, 0, 0, 255]);
  assert.deepEqual(out.after, [0, 255, 0, 255], 'no clip left');
});

/**
 * A page's script, run until it logs `out`, with its canvases on the native
 * path for real: the harness's app is X11's, which `nativeCanvasEnabled()`
 * turns down, so for the page's life it says it is a native one
 * (`nativeBezels`) and a surface's 2d context reads back at once, as the
 * Cocoa context's `readPixels` does. The surface is X11's and its read
 * answers a transparent rectangle: what this holds is the realm's side, that
 * a canvas recorded for the host goes on where the page's own code has to
 * see its pixels.
 */
async function inNativePage(code: string): Promise<unknown> {
  const was = [
    process.env.REACT_X11_NATIVE_CANVAS,
    process.env.REACT_X11_BACKEND,
  ];
  process.env.REACT_X11_NATIVE_CANVAS = '1';
  process.env.REACT_X11_BACKEND = 'cocoa';
  // X11's app, which `react-x11/ntk` exports and does not declare
  const { App } = ntk as unknown as { App: { prototype: unknown } };
  const appProto = App.prototype as {
    nativeBezels?: unknown;
    createSurface(...args: unknown[]): unknown;
  };
  const createSurface = appProto.createSurface;
  Object.defineProperty(appProto, 'nativeBezels', {
    configurable: true,
    get: () => ({}),
  });
  appProto.createSurface = function (this: unknown, ...args: unknown[]) {
    const surface = createSurface.apply(this, args) as {
      getContext(kind: string): Record<string, unknown> | null;
    };
    const getContext = surface.getContext;
    surface.getContext = function (kind: string) {
      const ctx = getContext.call(this, kind);
      if (ctx && kind === '2d') {
        ctx.readPixels = (_x: number, _y: number, w: number, h: number) => ({
          width: w,
          height: h,
          data: new Uint8ClampedArray(w * h * 4),
        });
      }
      return ctx;
    };
    return surface;
  };
  try {
    const page = await scriptedPage(
      `<video id="v" style="width:40px;height:30px"></video>
       <script>(async function () {
         var out;
         try { out = await (async function () { ${code} })(); }
         catch (e) { out = { failed: e.name + ': ' + e.message }; }
         console.log("out " + JSON.stringify(out));
       })();</script>`,
    );
    const out = JSON.parse(await page.until('out'));
    page.result.unmount();
    return out;
  } finally {
    if (was[0] === undefined) delete process.env.REACT_X11_NATIVE_CANVAS;
    else process.env.REACT_X11_NATIVE_CANVAS = was[0];
    if (was[1] === undefined) delete process.env.REACT_X11_BACKEND;
    else process.env.REACT_X11_BACKEND = was[1];
    delete appProto.nativeBezels;
    appProto.createSurface = createSurface;
  }
}

// WPT's WebRTC helpers draw on a canvas and send what it captures, and on
// the Cocoa backend nine of them sent no frame at all: the capture reads the
// realm's pixels, as `markCanvas` tells them, and a native canvas's are the
// host's.
for (const [what, order] of [
  ['a canvas captured after its context is made', 'context first'],
  ['a canvas captured before its context is made', 'capture first'],
] as const) {
  test(`${what} sends what is drawn on it`, async () => {
    const out = (await inNativePage(
      `var c = document.createElement('canvas'); c.width = 40; c.height = 30;
       var x, stream;
       ${
         order === 'context first'
           ? `x = c.getContext('2d'); x.fillStyle = 'red'; x.fillRect(0, 0, 40, 30);
              stream = c.captureStream();`
           : `stream = c.captureStream(); x = c.getContext('2d');`
       }
       var v = document.getElementById('v');
       v.srcObject = stream;
       v.play();
       x.fillStyle = 'rgb(0, 255, 0)';
       x.fillRect(0, 0, 40, 30);
       await new Promise(function (r) { v.oncanplay = r; });
       var after = await new Promise(function (r) {
         v.requestVideoFrameCallback(function (now, m) { r(m.presentedFrames); });
         x.fillRect(0, 0, 10, 10);
       });
       stream.getTracks()[0].stop();
       return { size: [v.videoWidth, v.videoHeight], after: after > 0,
                pixel: Array.from(x.getImageData(5, 5, 1, 1).data) };`,
    )) as Record<string, unknown>;
    assert.equal(out.failed, undefined, String(out.failed));
    assert.deepEqual(out.size, [40, 30], 'a frame came');
    assert.equal(out.after, true, 'and another as it is drawn on again');
    assert.deepEqual(out.pixel, [0, 255, 0, 255]);
  });
}

// chart.js gives every axis title a width to fit, and the first one sent
// the canvas on in the realm for good: a text that fits its width is set
// as one with none (HTML 4.12.5.1.15), which the host draws as a browser
// does. Only one wider than its width, which the host fits otherwise, goes
// on in the realm. The host's surface here reads back as nothing, so a
// canvas still recorded reads transparent, and one gone on in the realm
// reads what it drew.
test('a text that fits the width it is given leaves the canvas on the host, and one wider than it does not', async () => {
  const out = (await inNativePage(
    `var read = function (maxWidth) {
       var c = document.createElement('canvas'); c.width = 40; c.height = 30;
       var x = c.getContext('2d');
       x.font = '10px sans-serif';
       x.fillText('ab', 0, 20, maxWidth);
       x.fillStyle = 'rgb(255, 0, 0)';
       x.fillRect(30, 0, 10, 10);
       return Array.from(x.getImageData(35, 5, 1, 1).data);
     };
     return { fits: read(500), wider: read(2) };`,
  )) as Record<string, number[]>;
  assert.deepEqual(out.fits, [0, 0, 0, 0], 'still on the host');
  assert.deepEqual(out.wider, [255, 0, 0, 255], 'gone on in the realm');
});

// The host's surface reads back as nothing, as above.
test("a canvas that draws through a context's filter goes on in the realm, and is filtered", async () => {
  // the host's context was handed the draw and no filter
  const out = (await inNativePage(
    `var read = function (filter) {
       var c = document.createElement('canvas'); c.width = 40; c.height = 30;
       var x = c.getContext('2d');
       x.fillStyle = 'rgb(255, 255, 255)';
       x.filter = filter;
       x.fillRect(2, 2, 10, 10);
       return Array.from(x.getImageData(5, 5, 1, 1).data);
     };
     return { plain: read('none'), through: read('invert(1)') };`,
  )) as Record<string, number[]>;
  assert.deepEqual(out.plain, [0, 0, 0, 0], 'still on the host');
  assert.deepEqual(out.through, [0, 0, 0, 255], 'gone on in the realm');
});

// A batch goes to the host as numbers for what a frame is mostly made of
// and JSON for the rest (`NativeRec` in scripts/dom.ts, `decodeBatch` in
// native-canvas.ts, written against each other). This holds the two to one
// another: what the page drew is what the host reads, in the order it was
// drawn, every field of it.
test('what a native canvas draws reaches the host as it was drawn', async () => {
  const batches: Array<[string, string]> = [];
  const run = NativeCanvas.prototype.run;
  NativeCanvas.prototype.run = function (
    this: NativeCanvas,
    size: string,
    json: string,
    nums = '',
  ) {
    batches.push([json, nums]);
    return run.call(this, size, json, nums);
  };
  try {
    const out = (await inNativePage(
      `var c = document.createElement('canvas'); c.width = 40; c.height = 30;
       var x = c.getContext('2d');
       x.fillStyle = 'rgb(255, 0, 0)';
       x.fillRect(1, 2, 3, 4);
       x.beginPath(); x.moveTo(1, 1); x.lineTo(9, 1); x.quadraticCurveTo(9, 9, 1, 9);
       x.bezierCurveTo(0, 5, 0, 4, 1, 1); x.closePath();
       x.fill('evenodd');
       x.setTransform(2, 0, 0, 2, 3, 4);
       x.setLineDash([2, 1, 3]); x.lineDashOffset = 1.5;
       x.lineCap = 'round'; x.lineJoin = 'bevel'; x.lineWidth = 0.75; x.miterLimit = 4;
       x.strokeStyle = 'rgb(0, 0, 255)';
       x.stroke();
       x.resetTransform();
       x.clearRect(0, 0, 5, 5);
       x.beginPath(); x.rect(0, 0, 10, 10); x.clip();
       x.fillRect(2, 2, 2, 2);
       await new Promise(function (r) { setTimeout(r, 0); });
       return 1;`,
    )) as Record<string, unknown>;
    assert.equal(out.failed, undefined, String(out.failed));
  } finally {
    NativeCanvas.prototype.run = run;
  }
  const cmds = batches.flatMap(([json, nums]) => decodeBatch(json, nums));
  const kinds = cmds.map((c) => c[0]).filter((k) => k !== 'D');
  assert.deepEqual(kinds, ['FR', 'F', 'S', 'CR', 'K', 'FR']);
  const plain = (c: unknown[]) =>
    JSON.parse(
      JSON.stringify(c, (_k, v) =>
        v instanceof Float64Array ? Array.from(v) : v,
      ),
    );
  const [fr, fill, stroke, cr, , fr2] = cmds
    .filter((c) => c[0] !== 'D')
    .map(plain);
  assert.deepEqual(fr.slice(0, 5), ['FR', 1, 2, 3, 4]);
  assert.equal(typeof fr[5], 'number');
  assert.equal(fill[3], 'evenodd');
  assert.deepEqual(fill[2], [1, 0, 0, 1, 0, 0]);
  // M L Q C Z, as the realm's path holds them
  assert.deepEqual(
    fill[1].filter((_: number, i: number) => [0, 3, 6, 11, 18].includes(i)),
    [0, 1, 2, 3, 4],
  );
  assert.deepEqual(fill[1].slice(1, 3), [1, 1]);
  assert.deepEqual(stroke[1], fill[1]);
  assert.deepEqual(stroke[2], [1, 0, 0, 1, 0, 0]);
  assert.deepEqual(stroke[3], [
    0.75,
    'round',
    'bevel',
    4,
    [2, 1, 3, 2, 1, 3],
    1.5,
  ]);
  assert.deepEqual(cr.slice(0, 5), ['CR', 0, 0, 5, 5]);
  assert.deepEqual(fr2.slice(0, 5), ['FR', 2, 2, 2, 2]);
  // each draw names a draw state the host was told of
  const defined = new Set(cmds.filter((c) => c[0] === 'D').map((c) => c[1]));
  for (const c of [fr, fill, stroke, fr2])
    assert.ok(defined.has(c[c.length - 1]), `${c[0]} names a state`);
});

test('each draw names the draw state it was made in, a fill and a stroke in turn', async () => {
  // the realm names the last two states without asking again (`_sid`): a
  // chart fills a point in one colour and strokes it in another
  const batches: Array<[string, string]> = [];
  const run = NativeCanvas.prototype.run;
  NativeCanvas.prototype.run = function (
    this: NativeCanvas,
    size: string,
    json: string,
    nums = '',
  ) {
    batches.push([json, nums]);
    return run.call(this, size, json, nums);
  };
  try {
    const out = (await inNativePage(
      `var c = document.createElement('canvas'); c.width = 40; c.height = 30;
       var x = c.getContext('2d');
       for (var i = 0; i < 6; i += 1) {
         x.beginPath(); x.arc(5 + i * 5, 5, 2, 0, Math.PI * 2);
         x.fillStyle = 'rgb(255, 0, 0)'; x.fill();
         x.strokeStyle = 'rgb(0, 0, 255)'; x.stroke();
         if (i === 3) x.translate(0, 10);
         x.globalAlpha = i === 1 ? 0.5 : 1;
       }
       await new Promise(function (r) { setTimeout(r, 0); });
       return 1;`,
    )) as Record<string, unknown>;
    assert.equal(out.failed, undefined, String(out.failed));
  } finally {
    NativeCanvas.prototype.run = run;
  }
  const cmds = batches.flatMap(([json, nums]) => decodeBatch(json, nums));
  const states = new Map<unknown, unknown[]>();
  const drawn: unknown[] = [];
  for (const c of cmds) {
    if (c[0] === 'D') states.set(c[1], c);
    else if (c[0] === 'F' || c[0] === 'S') {
      const d = states.get(c[c.length - 1]);
      assert.ok(d, `${c[0]} names a state the host was told of`);
      drawn.push([
        c[0],
        (d[2] as { rgba: number[] }).rgba.slice(0, 3).join(','),
        d[3],
        (d[5] as number[])[5],
      ]);
    }
  }
  const point = (a: number, ty: number) => [
    ['F', '255,0,0', a, ty],
    ['S', '0,0,255', a, ty],
  ];
  assert.deepEqual(drawn, [
    ...point(1, 0),
    ...point(1, 0),
    ...point(0.5, 0),
    ...point(1, 0),
    ...point(1, 10),
    ...point(1, 10),
  ]);
});

test('a batch the realm could have spoiled is read as far as it holds', () => {
  const nums = (values: number[]) =>
    String.fromCharCode(...new Uint16Array(new Float64Array(values).buffer));
  // a fill whose count runs past the end, after a good clear
  assert.deepEqual(
    decodeBatch('[]', nums([5, 1, 7, 0, 1, 0, 0, 1, 0, 0, 99, 0])),
    [['X']],
  );
  // a code nobody knows ends it; a side command with nothing beside it too
  assert.deepEqual(decodeBatch('[]', nums([5, 42, 5])), [['X']]);
  assert.deepEqual(decodeBatch('[]', nums([6, 5])), []);
  assert.deepEqual(decodeBatch('not json', nums([5])), [['X']]);
  // an odd number of bytes, and none
  assert.deepEqual(decodeBatch('[]', nums([5]) + 'x'), [['X']]);
  assert.deepEqual(decodeBatch('[["X"]]', ''), [['X']]);
});
