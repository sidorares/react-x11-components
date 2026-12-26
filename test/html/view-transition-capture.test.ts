// View transition capture clip: the ink a named element yields when it
// intersects the expanded viewport, and the near-edge strip when it does not
// (WPT massive-element-*-offscreen, far-away-capture).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup } from 'react-x11/test';
import type { HtmlViewNode } from '../../src/html/index.js';
import type { SurfaceLike } from '../../src/html/surfaces.js';
import { metric, pixelsIn, render, view } from './harness.js';
import {
  captureClipRect,
  groupTransform,
  placedAfter,
} from '../../src/html/transition.js';
import { invertProjection, project } from '../../src/html/css/transform3d.js';
import type { Projection } from '../../src/html/css/transform3d.js';

afterEach(cleanup);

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

test('an element that ends just above the viewport has a viewport of itself taken', () => {
  // WPT on-top-offscreen: inset-block-start -40100, height 40000 → [-40100, -100]
  const clip = captureClipRect(
    { x: 0, y: -40100, width: 100, height: 40000 },
    vp(),
  );
  assert.deepEqual(clip, { x0: 0, y0: -700, x1: 100, y1: -100 });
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

/** The surfaces a view transition captures on, as a context that sets text
 *  through its matrix makes them (react-x11's macOS one): each one's size
 *  and the matrices it was set to, and whether a picture was drawn on it. */
function textThroughMatrix(el: HtmlViewNode) {
  const made: {
    width: number;
    height: number;
    matrices: number[][];
    images: number;
  }[] = [];
  const own = el as unknown as {
    _surface(w: number, h: number): SurfaceLike | null;
  };
  const surface = own._surface.bind(el);
  own._surface = (width, height) => {
    const s = surface(width, height);
    if (!s) return s;
    const ctx = s.getContext('2d') as {
      setTransform(...m: number[]): void;
      drawImage(...args: unknown[]): void;
    };
    // the same context at each ask, as a native surface hands it
    s.getContext = () => ctx;
    const seen = { width, height, matrices: [] as number[][], images: 0 };
    made.push(seen);
    Object.defineProperty(ctx, 'scalesText', { value: true });
    const set = ctx.setTransform.bind(ctx);
    ctx.setTransform = (...m: number[]) => {
      seen.matrices.push(m);
      set(...m);
    };
    const draw = ctx.drawImage.bind(ctx);
    ctx.drawImage = (...args: unknown[]) => {
      seen.images += 1;
      draw(...args);
    };
    return s;
  };
  return made;
}

interface Captured {
  _vt: {
    entries: Map<
      string,
      {
        old: {
          dense?: boolean;
          inkX: number;
          inkY: number;
          inkWidth: number;
          inkHeight: number;
        };
      }
    >;
  } | null;
}

metric(
  "an old image is captured at the scale its group draws it at, where the context sets text through a scale, and not stretched from the element's own size",
  async () => {
    // WPT css-view-transitions/content-with-transform-old-image: a box
    // `scale(2, 3)` was painted 100 by 100 and its picture stretched, where
    // the page it is compared with sets its text at the scale on macOS
    const { node } = await render(
      '<style>body{margin:0}#t{width:100px;height:100px;' +
        'transform:scale(2,3);transform-origin:0 0;' +
        'view-transition-name:t;contain:paint}</style>' +
        '<div id="t"><div style="height:50px;background:#00a000">Shared' +
        '</div></div>',
      400,
    );
    const el = view(node);
    const made = textThroughMatrix(el);
    el.transitionCaptureOld();
    const old = (el as unknown as Captured)._vt!.entries.get('t')!.old;
    assert.equal(old.dense, true);
    const shot = made.find(
      (s) =>
        s.width === Math.ceil(old.inkWidth * 2) &&
        s.height === Math.ceil(old.inkHeight * 3),
    );
    assert.ok(shot, JSON.stringify(made));
    assert.deepEqual(shot.matrices[0], [2, 0, 0, 3, 0, 0]);
    el.transitionEnd();
  },
);

metric(
  "a box in a vertical frame is captured through the frame's turn, where the context sets text through a matrix, and not painted level and turned after",
  async () => {
    // WPT css-view-transitions/new-content-container-writing-modes and the
    // massive-element ones under vertical-lr: on macOS the page sets a
    // turned frame's text through the turn (`paintThroughInside`), and a
    // picture of it painted level and turned had every glyph set otherwise.
    // Its line has room for any face: one taller in whole pixels than its
    // `normal` line has its ink a hair past the box, and a column more here
    const { node } = await render(
      '<style>body{margin:0;line-height:20px}.lr{writing-mode:vertical-lr}' +
        '#t{width:80px;height:120px;view-transition-name:t;' +
        'background:#00a000;contain:paint}</style>' +
        '<div class="lr"><div id="t">Shared</div></div>',
      400,
    );
    const el = view(node);
    const made = textThroughMatrix(el);
    el.transitionCaptureOld();
    const old = (el as unknown as Captured)._vt!.entries.get('t')!.old;
    assert.equal(old.inkWidth, 80);
    // one surface for it, the page's size, painted through the turn, with
    // no picture of a level one drawn on it — and then the document's,
    // held while its rendering is suppressed
    assert.equal(made.length, 2, JSON.stringify(made));
    assert.deepEqual([made[0].width, made[0].height], [80, 120]);
    assert.equal(made[0].images, 0);
    assert.ok(
      made[0].matrices.some((m) => m[0] === 0 && m[3] === 0),
      JSON.stringify(made[0].matrices),
    );
    el.transitionEnd();
  },
);

metric(
  'an inline box broken around a block is captured whole, its pieces and the block in its image and none of them left in the root’s',
  async () => {
    // WPT css-view-transitions/inline-with-block-child-old and -new: the
    // block and the box's last piece stand beside its first piece in the
    // tree (`breakAround`), and the capture was of the first line alone
    const { node } = await render(
      '<style>body{margin:0;font:20px/1 sans-serif}' +
        'span{view-transition-name:t}.b{width:100px;height:40px;background:#00ff00}</style>' +
        '<div style="width:250px">x<span>Before<div class="b"></div>After</span></div>',
      400,
    );
    const el = view(node);
    el.transitionCaptureOld();
    const old = (el as unknown as Captured)._vt!.entries.get('t')!.old;
    // its first line, the 40px block and its last line
    assert.ok(old.inkHeight >= 80, String(old.inkHeight));
    assert.ok(old.inkWidth >= 100, String(old.inkWidth));
    // and the block painted in it, where the root's capture, which holds
    // it in the tree, had taken it for its own and left it out
    const full = (
      el as unknown as {
        _vt: {
          entries: Map<
            string,
            { old: { surface: { getContext(k: string): unknown } } }
          >;
        };
      }
    )._vt.entries.get('t')!.old;
    const px = await pixelsIn(full.surface.getContext('2d'), {
      x: 50 - old.inkX,
      y: 40 - old.inkY,
      width: 1,
      height: 1,
    });
    assert.deepEqual([...px], [0, 255, 0, 255]);
    el.transitionEnd();
  },
);
