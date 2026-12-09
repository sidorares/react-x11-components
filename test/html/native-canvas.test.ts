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
