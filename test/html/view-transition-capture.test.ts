// View transition capture clip: the ink a named element yields when it
// intersects the expanded viewport, and the near-edge strip when it does not
// (WPT massive-element-*-offscreen, far-away-capture).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  captureClipRect,
  groupTransform,
  placedAfter,
} from '../../src/html/transition.js';
import { invertProjection, project } from '../../src/html/css/transform3d.js';
import type { Projection } from '../../src/html/css/transform3d.js';

const vp = (w = 800, h = 600) => ({ x: 0, y: 0, width: w, height: h });

test('captureClipRect intersects ink with the viewport expanded by one viewport', () => {
  // element from y=0 to 40000, partially onscreen: band is [-600, 1200]
  const clip = captureClipRect({ x: 0, y: 0, width: 100, height: 40000 }, vp());
  assert.deepEqual(clip, { x0: 0, y0: 0, x1: 100, y1: 1200 });
});

test('captureClipRect takes a viewport strip from the near edge when fully below the band', () => {
  // fixed at inset-block-start: 20000 — past the band's bottom (1200)
  const clip = captureClipRect(
    { x: 0, y: 20000, width: 100, height: 40000 },
    vp(),
  );
  assert.deepEqual(clip, { x0: 0, y0: 20000, x1: 100, y1: 20600 });
});

test('captureClipRect takes a viewport strip from the near edge when fully above the band', () => {
  // ends at -1000, past the band's top (-600)
  const clip = captureClipRect(
    { x: 0, y: -41000, width: 100, height: 40000 },
    vp(),
  );
  assert.deepEqual(clip, { x0: 0, y0: -1600, x1: 100, y1: -1000 });
});

test('an element that ends just above the viewport still intersects the band', () => {
  // WPT on-top-offscreen: inset-block-start -40100, height 40000 → [-40100, -100]
  const clip = captureClipRect(
    { x: 0, y: -40100, width: 100, height: 40000 },
    vp(),
  );
  assert.deepEqual(clip, { x0: 0, y0: -600, x1: 100, y1: -100 });
});

test('captureClipRect takes a viewport strip from the near edge when fully to the right of the band', () => {
  const clip = captureClipRect(
    { x: 20000, y: 0, width: 40000, height: 100 },
    vp(),
  );
  assert.deepEqual(clip, { x0: 20000, y0: 0, x1: 20800, y1: 100 });
});

test('captureClipRect takes a viewport strip from the near edge when fully to the left of the band', () => {
  // ends at -1000, past the band's left (-800)
  const clip = captureClipRect(
    { x: -41000, y: 0, width: 40000, height: 100 },
    vp(),
  );
  assert.deepEqual(clip, { x0: -1800, y0: 0, x1: -1000, y1: 100 });
});

test('captureClipRect keeps a far-away element that fits in one viewport whole', () => {
  // far-away-capture: a 500-tall box well below the expanded band
  const clip = captureClipRect(
    { x: 0, y: 6500, width: 100, height: 500 },
    vp(),
  );
  assert.deepEqual(clip, { x0: 0, y0: 6500, x1: 100, y1: 7000 });
});

test('captureClipRect returns null for empty ink or viewport', () => {
  assert.equal(
    captureClipRect({ x: 0, y: 0, width: 0, height: 10 }, vp()),
    null,
  );
  assert.equal(
    captureClipRect(
      { x: 0, y: 0, width: 10, height: 10 },
      { x: 0, y: 0, width: 0, height: 10 },
    ),
    null,
  );
});

test("a group's transform carries a projection as a matrix3d about its centre", () => {
  // an element seen in a perspective: its border box, 100 by 60 device
  // pixels at a scale of 2, drawn narrower at its top
  const p: Projection = [1, 0.1, 20, 0, 1.2, 10, 0, 0.004, 1];
  const text = groupTransform(p, 100, 60, 2);
  const m = /^matrix3d\((.*)\)$/.exec(text)![1].split(',').map(Number);
  assert.equal(m.length, 16);
  // where a CSS point of the box goes through it, about the centre, as a
  // device point: what the projection does to the device point
  const [cx, cy] = [25, 15];
  for (const [x, y] of [
    [0, 0],
    [100, 0],
    [0, 60],
    [100, 60],
    [37, 41],
  ]) {
    const u = x / 2 - cx;
    const v = y / 2 - cy;
    const X = m[0] * u + m[4] * v + m[12];
    const Y = m[1] * u + m[5] * v + m[13];
    const W = m[3] * u + m[7] * v + m[15];
    const want = project(p, x, y)!;
    assert.ok(Math.abs((X / W + cx) * 2 - want[0]) < 1e-6, `x at ${x},${y}`);
    assert.ok(Math.abs((Y / W + cy) * 2 - want[1]) < 1e-6, `y at ${x},${y}`);
  }
  // and a matrix of the plane is a matrix() as it was
  assert.match(groupTransform([1, 0, 0, 1, 4, 6], 100, 60, 2), /^matrix\(/);
});

test('placedAfter is a matrix of the plane wherever what it comes to is one', () => {
  assert.deepEqual(
    placedAfter([2, 0, 0, 2, 1, 0], [1, 0, 0, 1, 3, 4]),
    [2, 0, 0, 2, 7, 8],
  );
  const p: Projection = [1, 0.1, 20, 0, 1.2, 10, 0, 0.004, 1];
  assert.equal(placedAfter([1, 0, 0, 1, 5, 5], p).length, 9);
  const back = placedAfter(invertProjection(p)!, p);
  assert.equal(back.length, 6);
  back.forEach((v, i) =>
    assert.ok(Math.abs(v - [1, 0, 0, 1, 0, 0][i]) < 1e-9, `${back}`),
  );
});
