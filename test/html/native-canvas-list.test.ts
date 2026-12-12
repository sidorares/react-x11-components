// A native canvas's frame replayed on the host (`src/html/native-canvas.ts`)
// is written as one react-x11 draw list where the context runs one in a call
// (`ListBatch`), and as calls otherwise. What it writes leaves out what has
// not changed and draws a path the stroke shares with the fill once, so these
// hold it to the calls pixel for pixel, over a frame that crosses every case:
// the clips a draw is under coming and going, a transform, alpha and
// operator changing, dashes, and a gradient and a text that are drawn a call
// at a time in the middle of it. Needs the Cocoa bridge with `ctxDrawList`
// (@windowkit/appkit 0.38, react-x11 3.13).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React from 'react';
import { createRoot, useApp } from 'react-x11';

import { NativeCanvas, setNativeApp } from '../../src/html/native-canvas.js';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const W = 160;
const H = 120;
let app: Any = null;
let root: Any = null;

async function cocoaApp(): Promise<Any> {
  if (process.platform !== 'darwin') return null;
  try {
    root = await createRoot({ backend: 'cocoa' } as Any);
  } catch {
    return null;
  }
  let got: Any = null;
  function Grab() {
    got = useApp();
    return null;
  }
  root.render(React.createElement(Grab));
  for (let i = 0; i < 50 && !got; i++)
    await new Promise((r) => setTimeout(r, 10));
  return got;
}

before(async () => {
  process.env.REACT_X11_NO_LAYER_CANVAS = '1';
  app = await cocoaApp();
  if (app) setNativeApp(app);
});
after(() => {
  root?.unmount?.();
  delete process.env.REACT_X11_NO_LAYER_CANVAS;
});

const M = 0;
const L = 1;
const C = 3;
const Z = 4;
const K = 0.5523;

/** A circle as the realm records one: four curves, closed. */
const circle = (x: number, y: number, r: number): number[] => [
  M, x + r, y,
  C, x + r, y + r * K, x + r * K, y + r, x, y + r,
  C, x - r * K, y + r, x - r, y + r * K, x - r, y,
  C, x - r, y - r * K, x - r * K, y - r, x, y - r,
  C, x + r * K, y - r, x + r, y - r * K, x + r, y,
  Z,
]; // prettier-ignore

const I = [1, 0, 0, 1, 0, 0];
const S2 = [1.5, 0, 0, 1.5, 4, 2];
const solid = (r: number, g: number, b: number, a = 255) => ({
  rgba: [r, g, b, a],
});
const stroke = (w: number, dash: number[] = [], offset = 0) => [
  w,
  'round',
  'miter',
  10,
  dash,
  offset,
];

/** A frame that goes through every way the list is written. */
function frame(): Any[][] {
  const rect = [M, 10, 10, L, 150, 10, L, 150, 110, L, 10, 110, Z];
  const tri = [M, 80, 5, L, 155, 115, L, 5, 115, Z];
  const cmds: Any[][] = [
    ['K', 1, rect, I, 'nonzero'],
    ['K', 2, tri, I, 'evenodd'],
    ['D', 1, solid(250, 250, 250), 1, 'source-over', I, undefined],
    ['D', 2, solid(200, 30, 30), 1, 'source-over', I, [1]],
    ['D', 3, solid(30, 30, 200, 200), 0.6, 'source-over', I, [1]],
    ['D', 4, solid(20, 140, 20), 1, 'multiply', S2, [1, 2]],
    [
      'D',
      5,
      {
        k: 'l',
        x0: 0,
        y0: 0,
        x1: 160,
        y1: 0,
        stops: [
          [0, 255, 0, 0, 255],
          [1, 0, 0, 255, 255],
        ],
      },
      1,
      'source-over',
      I,
      undefined,
    ],
    ['D', 6, solid(0, 0, 0), 1, 'source-over', I, undefined],
    ['D', 7, solid(240, 200, 0, 128), 1, 'source-over', S2, undefined],
    ['X'],
    ['FR', 0, 0, W, H, 1],
  ];
  // a scatter of filled and stroked circles, a clip that holds most of them
  for (let i = 0; i < 40; i++) {
    const x = 6 + ((i * 37) % 150);
    const y = 6 + ((i * 53) % 110);
    const path = circle(x, y, 3 + (i % 4));
    const sid = i % 3 === 0 ? 3 : 2;
    cmds.push(['F', path, I, 'nonzero', sid]);
    cmds.push(['S', path, I, stroke(1 + (i % 2), i % 5 ? [] : [2, 1]), sid]);
  }
  // a gradient, drawn a call at a time, in the middle of it
  cmds.push(['F', circle(80, 60, 20), I, 'nonzero', 5]);
  // under a transform, two clips, a non-default operator
  for (let i = 0; i < 12; i++) {
    const path = circle(10 + i * 7, 30 + (i % 3) * 15, 5);
    cmds.push(['F', path, S2, 'nonzero', 4]);
    cmds.push(['S', path, S2, stroke(1.5, [3, 2, 1], i), 4]);
  }
  cmds.push([
    'T',
    'Ab',
    '12px sans-serif',
    'left',
    'alphabetic',
    20,
    100,
    null,
    false,
    1,
    6,
  ]);
  cmds.push(['CR', 60, 40, 20, 15, 1]);
  cmds.push(['FR', 100, 70, 30, 20, 7]);
  cmds.push(['S', [M, 5, 5, L, 150, 110], I, stroke(3), 6]);
  return cmds;
}

/** The frame drawn by a canvas of its own, its pixels and the draw lists
 *  its context ran. */
function draw(lists: boolean): { pixels: string; ran: number } {
  const canvas = new NativeCanvas(() => null);
  canvas.run(`${W},${H}`, '[]');
  canvas.ensure();
  const ctx = canvas.ctx;
  assert.ok(ctx, 'a surface was made');
  if (!lists) Object.defineProperty(ctx, 'batchesDrawLists', { value: false });
  let ran = 0;
  const run = ctx.drawList?.bind(ctx);
  if (run)
    ctx.drawList = (list: Float64Array) => {
      ran++;
      return run(list);
    };
  canvas.run(`${W},${H}`, JSON.stringify(frame()));
  const pixels = canvas.read(0, 0, W, H);
  canvas.dispose();
  return { pixels, ran };
}

test('a frame written as draw lists draws what its calls draw', async (t) => {
  if (!app) return t.skip('no Cocoa app here');
  const probe = new NativeCanvas(() => null);
  probe.run('2,2', '[]');
  probe.ensure();
  const lists = probe.ctx?.batchesDrawLists === true;
  probe.dispose();
  if (!lists)
    return t.skip('this react-x11 or @windowkit/appkit has no ctxDrawList');

  const calls = draw(false);
  const listed = draw(true);
  assert.equal(calls.ran, 0);
  // the gradient and the text cut it in three
  assert.equal(listed.ran, 3);
  assert.ok(calls.pixels.length > 0);
  const a = Buffer.from(calls.pixels, 'base64');
  const b = Buffer.from(listed.pixels, 'base64');
  let differ = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) differ++;
  assert.equal(differ, 0);
  // and it is a picture, not an empty one both ways
  assert.ok(new Set(a).size > 10);
});
