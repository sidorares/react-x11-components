// <Html> — transforms: a box turned, scaled or skewed is painted through
// its matrix, found under the pointer where that puts it, and laid out as
// though it had none.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import {
  act,
  cleanup,
  expectPixel,
  waitForPixel,
  pixelAt,
  renderX11,
  screen,
  waitFor,
} from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import type { Matrix } from '../../src/html/css/transform.js';
import {
  invert,
  mapPoint,
  mapRect,
  multiply,
  rotation,
  solidOf,
} from '../../src/html/css/transform.js';
import type { TransformFunction } from '../../src/html/css/transform.js';
import {
  IDENTITY4,
  multiply4,
  perspective4,
  rotate4,
  scale4,
} from '../../src/html/css/transform3d.js';
import { paintOrder } from '../../src/html/layout/planes.js';
import type { Corner, Plane } from '../../src/html/layout/planes.js';
import { Html } from '../../src/index.js';
import { SpriteStore } from '../../src/html/surfaces.js';
import {
  boxOf,
  fillsOf,
  findById,
  h,
  linesOf,
  metric,
  pixelsIn,
  render,
  render2x,
  renderWithBytes,
  solidPng,
  view,
} from './harness.js';
import type { LaidBox, PaintOp, Region } from './harness.js';

afterEach(cleanup);

const WHITE = '#ffffff';
const RED = '#ff0000';
const BLUE = '#0000ff';
const PAGE = '<style>html{background:#ffffff}body{margin:0}</style>';

type Styled = LaidBox & {
  style: {
    translate: unknown;
    rotate: unknown;
    scale: unknown;
    transform:
      | (
          | { by: unknown; z?: number }
          | { matrix: Matrix; fn?: { kind: string } }
          | { solid: readonly number[]; fn?: { kind: string } }
        )[]
      | null;
    transformOrigin: unknown;
  };
  boundsX: number;
  boundsY: number;
  boundsWidth: number;
  boundsHeight: number;
};

const near = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-9);

test('a matrix after another does the second written first', () => {
  // `translate(10px) rotate(90deg)` turns the box where it is and then
  // moves it across: the point (1, 0) goes down to (0, 1), and then right
  const turnThenMove = multiply([1, 0, 0, 1, 10, 0], rotation(90));
  assert.deepStrictEqual(mapPoint(turnThenMove, 1, 0), [10, 1]);
  // and written the other way round the move is turned with the axes
  const moveThenTurn = multiply(rotation(90), [1, 0, 0, 1, 10, 0]);
  assert.deepStrictEqual(mapPoint(moveThenTurn, 1, 0), [0, 11]);
  // a quarter turn is its numbers exactly, and four are none
  assert.deepStrictEqual([...rotation(90)], [0, 1, -1, 0, 0, 0]);
  assert.deepStrictEqual([...rotation(-90)], [0, -1, 1, 0, 0, 0]);
  assert.deepStrictEqual([...rotation(360)], [1, 0, 0, 1, 0, 0]);
  assert.ok(
    near(rotation(45), [
      Math.SQRT1_2,
      Math.SQRT1_2,
      -Math.SQRT1_2,
      Math.SQRT1_2,
      0,
      0,
    ]),
  );
  // what undoes a matrix, and none for one that flattens the plane
  const back = invert(turnThenMove)!;
  assert.ok(near(mapPoint(back, 10, 1), [1, 0]));
  assert.strictEqual(invert([0, 0, 0, 1, 0, 0]), null);
  assert.deepStrictEqual(mapRect(rotation(90), 0, 0, 20, 10), {
    x: -10,
    y: 0,
    width: 10,
    height: 20,
  });
});

test('a transform is read as its functions, in the order written', async () => {
  const { node } = await render(
    '<div id="a" style="transform:rotate(90deg)"></div>' +
      '<div id="b" style="transform:translate(-50%, -50%)"></div>' +
      '<div id="c" style="transform:translate(10px, 5px) rotate(0) skewX(0) ' +
      'skewY(0) scaleX(1) scaleY(1)"></div>' +
      '<div id="d" style="transform:scale(2) rotate(.25turn) scaleX(50%)">' +
      '</div>' +
      '<div id="e" style="transform:matrix(1, 2, 3, 4, 5, 6)"></div>' +
      '<div id="f" style="transform:translateZ(0)"></div>' +
      '<div id="g" style="transform:rotateX(45deg) rotate3d(0, 0, 1, 90deg) ' +
      'perspective(100px) scale3d(2, 3, 4)"></div>' +
      '<div id="h" style="transform:rotate(90deg);transform:rotate(90px)">' +
      '</div>' +
      '<div id="i" style="transform:rotate(45deg);transform:none"></div>' +
      '<div id="j" style="transform:skew(45deg)"></div>' +
      '<div id="k" style="transform:rotate(calc(90deg * -1))"></div>' +
      '<div id="l" style="-webkit-transform:matrix3d(1, 0, 0, 0, 0, 1, 0, 0, ' +
      '0, 0, 1, 0, 7, 8, 9, 1)"></div>' +
      '<div id="m" style="transform:rotate(90deg) scale()"></div>' +
      '<div id="n" style="transform:scale(calc(var(--icon, 22px) / 192px))">' +
      '</div>',
  );
  const el = view(node);
  const list = (id: string) => (boxOf(el, id) as Styled).style.transform;
  const matrix = (id: string, at = 0): number[] => {
    const fn = list(id)![at];
    assert.ok('matrix' in fn, `#${id}'s function ${at} is a matrix`);
    return [...fn.matrix];
  };
  // what a run of the functions that are numbers alone comes to: each is
  // kept, with what it was, for an animation to interpolate
  const product = (id: string, from = 0): number[] => {
    let m: Matrix = [1, 0, 0, 1, 0, 0];
    for (const fn of list(id)!.slice(from)) {
      assert.ok('matrix' in fn, `#${id} is matrices from ${from}`);
      m = multiply(m, fn.matrix);
    }
    return [...m];
  };
  assert.deepStrictEqual(matrix('a'), [0, 1, -1, 0, 0, 0]);
  assert.deepStrictEqual(list('b'), [{ by: [{ pct: -50 }, { pct: -50 }] }]);
  // Tailwind 3's list: the translation, and the rest coming to nothing
  assert.strictEqual(list('c')!.length, 6);
  assert.deepStrictEqual(list('c')![0], { by: [10, 5] });
  assert.ok(near(product('c', 1), [1, 0, 0, 1, 0, 0]), `${product('c', 1)}`);
  assert.deepStrictEqual(
    list('c')!.map((fn) => ('by' in fn ? 'by' : fn.fn?.kind)),
    ['by', 'rotate', 'skew', 'skew', 'scale', 'scale'],
  );
  // half as wide, then turned, then twice the size
  assert.strictEqual(list('d')!.length, 3);
  assert.ok(near(product('d'), [0, 1, -2, 0, 0, 0]), `${product('d')}`);
  assert.deepStrictEqual(matrix('e'), [1, 2, 3, 4, 5, 6]);
  assert.deepStrictEqual(
    list('f'),
    [{ by: [0, 0], z: 0, along: 'z' }],
    'a transform, and a move by nothing',
  );
  // out of the plane: each a 4×4, and about the axis out of the page a
  // turn in it
  assert.deepStrictEqual(
    list('g')!.map((fn) => ('by' in fn ? 'by' : fn.fn?.kind)),
    ['rotate3d', 'rotate', 'perspective', 'scale'],
  );
  assert.deepStrictEqual(
    list('g')!.map((fn) => ('solid' in fn ? 'solid' : 'plane')),
    ['solid', 'plane', 'solid', 'solid'],
  );
  const g = multiply4(
    multiply4(rotate4(1, 0, 0, 45), rotate4(0, 0, 1, 90)),
    multiply4(perspective4(100), scale4(2, 3, 4)),
  );
  let made: readonly number[] = IDENTITY4;
  for (const fn of list('g')!) {
    made = multiply4(made, solidOf(fn as TransformFunction, 0, 0));
  }
  assert.ok(near(made, g), `${made}`);
  assert.deepStrictEqual(matrix('h'), [0, 1, -1, 0, 0, 0], 'no angle: dropped');
  assert.strictEqual(list('i'), null);
  assert.ok(near(matrix('j'), [1, 0, 1, 1, 0, 0]), `${matrix('j')}`);
  assert.deepStrictEqual(matrix('k'), [0, -1, 1, 0, 0, 0]);
  // a 4×4 with a depth in it is one
  const l = list('l')![0];
  assert.ok('solid' in l, 'a matrix3d() that moves toward the viewer');
  assert.deepStrictEqual(
    [...l.solid],
    [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 7, 8, 9, 1],
  );
  assert.strictEqual(list('m'), null, 'a function with no argument: dropped');
  // a length over a length is a factor: a drawing made at 192px shrunk to
  // an icon's size, as Gmail draws its Gemini star
  const n = 22 / 192;
  assert.ok(near(matrix('n'), [n, 0, 0, n, 0, 0]), `${list('n')}`);
});

test('rotate, scale and transform-origin are read', async () => {
  const { node } = await render(
    '<div id="a" style="rotate:90deg"></div>' +
      '<div id="b" style="rotate:z -0.5turn"></div>' +
      '<div id="c" style="rotate:0 0 1 100grad"></div>' +
      '<div id="d" style="rotate:x 90deg"></div>' +
      '<div id="e" style="rotate:45deg;rotate:none"></div>' +
      '<div id="f" style="rotate:45deg;rotate:45"></div>' +
      '<div id="g" style="scale:2"></div>' +
      '<div id="h" style="scale:150% 50%"></div>' +
      '<div id="i" style="scale:2 3 4"></div>' +
      '<div id="j" style="scale:2;scale:none"></div>' +
      '<div id="k" style="--tw-scale-x:calc(150% * -1);--tw-scale-y:100%;' +
      'scale:var(--tw-scale-x) var(--tw-scale-y)"></div>' +
      '<div id="l"></div>' +
      '<div id="m" style="transform-origin:0 0"></div>' +
      '<div id="n" style="transform-origin:bottom"></div>' +
      '<div id="o" style="transform-origin:right 10px 5px"></div>' +
      '<div id="p" style="transform-origin:top left"></div>' +
      '<div id="q" style="rotate:30deg y"></div>' +
      '<div id="r" style="rotate:1 2 0 -45deg"></div>' +
      '<div id="s" style="rotate:0 0 -2 45deg"></div>' +
      '<div id="t" style="rotate:45deg;rotate:x y 45deg"></div>' +
      '<div id="u" style="rotate:45deg;rotate:w 45deg"></div>',
  );
  const el = view(node);
  const style = (id: string) => (boxOf(el, id) as Styled).style;
  // in the plane: about the axis out of the page, either way it points
  assert.deepStrictEqual(style('a').rotate, { kind: 'rotate', angle: 90 });
  assert.deepStrictEqual(style('b').rotate, { kind: 'rotate', angle: -180 });
  assert.deepStrictEqual(style('c').rotate, { kind: 'rotate', angle: 90 });
  assert.deepStrictEqual(
    style('s').rotate,
    { kind: 'rotate', angle: -45 },
    'about the axis into the page',
  );
  // and in space about any other: a letter or a vector, as written, its
  // angle before or after it
  assert.deepStrictEqual(style('d').rotate, {
    kind: 'rotate3d',
    x: 1,
    y: 0,
    z: 0,
    angle: 90,
  });
  assert.deepStrictEqual(style('q').rotate, {
    kind: 'rotate3d',
    x: 0,
    y: 1,
    z: 0,
    angle: 30,
  });
  assert.deepStrictEqual(style('r').rotate, {
    kind: 'rotate3d',
    x: 1,
    y: 2,
    z: 0,
    angle: -45,
  });
  assert.strictEqual(style('e').rotate, null);
  const turn = { kind: 'rotate', angle: 45 };
  assert.deepStrictEqual(style('f').rotate, turn, 'a number is no angle');
  assert.deepStrictEqual(style('t').rotate, turn, 'two axes are none');
  assert.deepStrictEqual(style('u').rotate, turn, 'an axis is x, y or z');
  // across, down and in depth, which is 1 where it is not written
  assert.deepStrictEqual(style('g').scale, [2, 2, 1]);
  assert.deepStrictEqual(style('h').scale, [1.5, 0.5, 1]);
  assert.deepStrictEqual(style('i').scale, [2, 3, 4], 'in depth');
  assert.strictEqual(style('j').scale, null);
  assert.deepStrictEqual(style('k').scale, [-1.5, 1, 1]);
  assert.deepStrictEqual(style('l').transformOrigin, [
    { pct: 50 },
    { pct: 50 },
  ]);
  assert.deepStrictEqual(style('m').transformOrigin, [0, 0]);
  assert.deepStrictEqual(style('n').transformOrigin, [
    { pct: 50 },
    { pct: 100 },
  ]);
  assert.deepStrictEqual(style('o').transformOrigin, [{ pct: 100 }, 10]);
  assert.deepStrictEqual(style('p').transformOrigin, [0, 0]);
});

test("a math function in rotate, scale and transform reads a length in it in the element's units", async () => {
  // WPT's transform-with-sign-function and the math-function interpolation
  // tests: sign(1em - 1px) is a number, which only the element's units say
  const { node } = await render(
    '<div id="a" style="rotate:calc(sign(20rem - 20px) * 180deg)"></div>' +
      '<div id="b" style="scale:calc(200% * sign(1em - 1px)) calc(1 + sign(1em - 1px))"></div>' +
      '<div id="c" style="transform:skewX(calc(sign(1em - 1px) * 2deg)) ' +
      'scale(calc(2 * sign(1em - 1px)))"></div>' +
      '<div id="d" style="rotate:calc(sign(1em - 1px) * 2) 0 0 calc(sign(1em - 1px) * 2deg)"></div>' +
      '<div id="e" style="transform:matrix(calc(sign(1em - 1px) * 2), 0, 0, 1, 0, 0)"></div>' +
      '<div id="f" style="font-size:0;rotate:calc(sign(1em - 1px) * 30deg)"></div>' +
      '<div id="g" style="scale:calc(2 * 1px)"></div>',
  );
  const el = view(node);
  const style = (id: string) => (boxOf(el, id) as Styled).style;
  assert.deepStrictEqual(style('a').rotate, { kind: 'rotate', angle: 180 });
  assert.deepStrictEqual(style('b').scale, [2, 2, 1]);
  assert.deepStrictEqual(
    style('c').transform?.map((fn) => ('fn' in fn ? fn.fn : fn)),
    [
      { kind: 'skew', x: 2, y: 0, along: 'x' },
      { kind: 'scale', x: 2, y: 2 },
    ],
  );
  assert.deepStrictEqual(style('d').rotate, {
    kind: 'rotate3d',
    x: 2,
    y: 0,
    z: 0,
    angle: 2,
  });
  assert.deepStrictEqual(
    style('e').transform?.map((fn) => ('matrix' in fn ? fn.matrix : fn)),
    [[2, 0, 0, 1, 0, 0]],
  );
  // a font of nothing makes 1em - 1px less than nothing
  assert.deepStrictEqual(style('f').rotate, { kind: 'rotate', angle: -30 });
  // and a length is no factor
  assert.strictEqual(style('g').scale, null);
});

test('a transform moves nothing but its box, by the translation it comes to', async () => {
  const { node } = await render(
    '<style>body{margin:0}div{width:40px;height:20px}</style>' +
      '<div id="a" style="transform:rotate(90deg)"></div>' +
      '<div id="b" style="transform:rotate(90deg) translate(10px, 0)"></div>' +
      '<div id="c" style="transform:translate(10px, 0) rotate(90deg)"></div>' +
      '<div id="d" style="translate:5px 0;rotate:90deg;scale:2;' +
      'transform:translate(50%, 0)"></div>' +
      '<div id="e" style="transform:matrix(1, 0, 0, 1, 10, 20)"></div>' +
      '<div id="f"></div>',
  );
  const el = view(node);
  const at = (id: string) => [boxOf(el, id).x, boxOf(el, id).y];
  assert.deepStrictEqual(at('a'), [0, 0], 'turned where it is');
  // across the turned box is down the page
  assert.deepStrictEqual(at('b'), [0, 30]);
  assert.deepStrictEqual(at('c'), [10, 40]);
  // `translate`, then `rotate`, then `scale`, then the list: half its
  // width along its own axis, which is down, and twice as far
  assert.deepStrictEqual(at('d'), [5, 100]);
  assert.deepStrictEqual(at('e'), [10, 100]);
  // and the flow goes on as though none of them had moved
  assert.deepStrictEqual(at('f'), [0, 100]);
});

test('transform-box: content-box and fill-box resolve against the content box', async () => {
  // a percentage translation and the origin are of the content box (CSS
  // Transforms 1, 4), fill-box being content-box for a CSS box; the border
  // box for border-box, stroke-box and view-box
  const { node } = await render(
    '<style>body{margin:0}div{width:40px;height:20px;padding:0 10px;' +
      'border-left:20px solid}</style>' +
      '<div id="a" style="transform:translate(50%, 0)"></div>' +
      '<div id="b" style="transform:translate(50%, 0);' +
      'transform-box:content-box"></div>' +
      '<div id="c" style="transform:translate(50%, 0);' +
      'transform-box:fill-box"></div>' +
      '<div id="d" style="transform:translate(50%, 0);' +
      'transform-box:view-box"></div>' +
      '<div id="e" style="transform:rotate(90deg);transform-origin:0 0;' +
      'transform-box:content-box"></div>',
  );
  const el = view(node);
  const x = (id: string) => boxOf(el, id).x;
  assert.strictEqual(x('a'), 40, 'half the border box');
  assert.strictEqual(x('b'), 20, 'half the content box');
  assert.strictEqual(x('c'), 20, 'fill-box is content-box');
  assert.strictEqual(x('d'), 40, 'view-box is border-box');
  // turned about the content box's corner, 30 in from the border box's:
  // the border box's corner goes 30 right of it and 30 up
  const r = el.elementRect(findById(el.document, 'e')!)!;
  assert.deepStrictEqual([r.x, r.y, r.width, r.height], [10, 50, 20, 80]);
});

metric(
  "an outermost <svg>'s transform attribute is its box's transform, under every rule, drawn once",
  async () => {
    // SVG 2, 8.5: `transform` on an outermost <svg> is a presentation
    // attribute for the `transform` property of its CSS box, read in SVG's
    // grammar and overridden by any rule. Nothing read it, and the drawing
    // took it as a transform inside its viewport (WPT's
    // svg/coordinate-systems/outer-svg-transform-attribute-*)
    const { result, node } = await render(
      PAGE +
        '<svg id="a" width="20" height="20" style="display:block"' +
        ' transform="translate(20, 0)">' +
        '<rect width="10" height="10" fill="#0000ff"/></svg>' +
        '<svg id="b" width="20" height="20" transform="translate(20)"' +
        ' style="display:block;transform:none">' +
        '<rect width="10" height="10" fill="#0000ff"/></svg>' +
        '<svg id="c" width="20" height="20" transform="rotate(45, 10, 20)"' +
        ' style="display:block"></svg>',
    );
    await act();
    const el = view(node);
    // about (10, 20), as SVG's three-number rotate has it: a move there, the
    // turn, and back
    const fns = (boxOf(el, 'c') as Styled).style.transform as Record<
      string,
      unknown
    >[];
    assert.deepStrictEqual(
      fns.map((fn) => Object.keys(fn)[0]),
      ['by', 'matrix', 'by'],
    );
    const turn = fns[1].matrix as Matrix;
    rotation(45).forEach((v, i) =>
      assert.ok(Math.abs(v - turn[i]) < 1e-9, `the turn's m${i}`),
    );
    await expectPixel(result.ctx, 5, 5, WHITE, { message: 'moved' });
    await expectPixel(result.ctx, 25, 5, BLUE, { message: 'moved once' });
    await expectPixel(result.ctx, 45, 5, WHITE, { message: 'and not twice' });
    await expectPixel(result.ctx, 5, 25, BLUE, {
      message: "a rule's transform over the attribute",
    });
  },
);

test("a point on the edge of a scaled box is in it at its start and out at its end, whatever its matrix's last digits", async () => {
  // WPT's css-transforms/transform-hit-testing: taken back through `scale:
  // 0.2` the point on its left edge came out a hair left of the box, and the
  // one on its right edge a hair inside
  const { node } = await render(
    '<style>body{margin:50px}</style>' +
      '<div id="s" style="width:10px;height:10px;scale:0.2"></div>',
  );
  const el = view(node);
  const s = findById(el.document, 's');
  for (const [x, y, inside] of [
    [54, 54, true],
    [54, 55, true],
    [55, 54, true],
    [55, 55, true],
    [53, 54, false],
    [54, 53, false],
    [55, 53, false],
    [54, 56, false],
    [55, 56, false],
    [56, 54, false],
    [56, 56, false],
  ] as const) {
    assert.strictEqual(el.elementAtPoint(x, y) === s, inside, `${x}, ${y}`);
  }
});

metric(
  'a box drawn through a matrix keeps the fraction its transform moves it by, and loses the one it was laid out at',
  async () => {
    // WPT's svg/coordinate-systems/outer-svg-transform-attribute-002: the
    // two were snapped together, and what was drawn stood up to half a pixel
    // from where its transform has it
    const box = (style: string) =>
      `<div style="position:absolute;left:0;width:20px;height:20px;background:#0000ff;transform-origin:0 0;${style}"></div>`;
    const { result } = await render(
      '<style>body{margin:0}</style>' +
        box('top:0;transform:translate(10.5px,0) scale(2)') +
        box('top:50.3px;left:10.3px;transform:scale(2)'),
    );
    const { ctx } = result;
    await expectPixel(ctx, 9, 20, WHITE);
    await expectPixel(ctx, 10, 20, '#8080ff', {
      tolerance: 12,
      message: 'half of it',
    });
    await expectPixel(ctx, 11, 20, BLUE);
    await expectPixel(ctx, 50, 20, '#8080ff', {
      tolerance: 12,
      message: 'and at its end',
    });
    await expectPixel(ctx, 9, 70, WHITE);
    await expectPixel(ctx, 10, 70, BLUE, {
      message: 'laid out on a whole pixel',
    });
    await expectPixel(ctx, 49, 70, BLUE);
    await expectPixel(ctx, 50, 70, WHITE);
  },
);

metric(
  'an image that is a drawing of paths is drawn through a scale from its paths',
  async () => {
    // WPT's svg/coordinate-systems/view-transform-viewBox: the raster of it
    // was stretched, and every edge in it was soft
    const { result } = await render(
      '<style>body{margin:0}img{display:block;transform:scale(8);' +
        'transform-origin:0 0}</style><img src="a.svg">',
      800,
      {
        onResource: () => ({
          kind: 'image',
          bytes: new TextEncoder().encode(
            '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">' +
              '<rect x="5" width="5" height="10" fill="#0000ff"/></svg>',
          ),
        }),
      },
    );
    const { ctx } = result;
    await waitForPixel(ctx, 60, 40, BLUE);
    await expectPixel(ctx, 39, 40, WHITE);
    await expectPixel(ctx, 40, 40, BLUE, { message: 'to its edge' });
    await expectPixel(ctx, 79, 79, BLUE);
  },
);

metric(
  'a box turned a quarter is painted on its side, about its centre',
  async () => {
    const { result, node } = await render(
      PAGE +
        '<div style="height:30px"></div>' +
        '<div id="r" style="margin-left:30px;width:20px;height:10px;' +
        'background:#ff0000;transform:rotate(90deg)"></div>',
    );
    await act();
    const el = view(node);
    // laid out 20 by 10 at (30, 30), and drawn 10 by 20 about (40, 35)
    const box = boxOf(el, 'r') as Styled;
    assert.deepStrictEqual(
      [box.x, box.y, box.width, box.height],
      [30, 30, 20, 10],
    );
    for (const [x, y] of [
      [36, 26],
      [44, 26],
      [40, 35],
      [36, 44],
      [44, 44],
    ]) {
      await expectPixel(result.ctx, x, y, RED, { message: 'turned' });
    }
    // where it was laid out and is not drawn, and just past where it is
    for (const [x, y] of [
      [31, 35],
      [49, 35],
      [34, 26],
      [46, 44],
      [40, 23],
      [40, 46],
    ]) {
      await expectPixel(result.ctx, x, y, WHITE, { message: 'not turned' });
    }
    // what it draws reaches as far as that: a repaint of the rows above
    // where it was laid out has to reach it
    assert.deepStrictEqual(
      [box.boundsX, box.boundsY, box.boundsWidth, box.boundsHeight],
      [35, 25, 10, 20],
    );
    // and it is where it is drawn for the pointer and for who asks
    const r = findById(el.document, 'r');
    assert.strictEqual(el.elementAtPoint(40, 27), r, 'under the pointer');
    assert.notStrictEqual(el.elementAtPoint(32, 35), r, 'not where it was');
    assert.deepStrictEqual(el.elementRect(r!), {
      x: 35,
      y: 25,
      width: 10,
      height: 20,
    });
  },
);

metric('a transform turns and scales about its transform-origin', async () => {
  const { result, node } = await render(
    PAGE +
      '<style>div{position:absolute;width:20px;height:20px}</style>' +
      '<div id="a" style="left:40px;top:40px;background:#ff0000;' +
      'transform:scale(2)"></div>' +
      '<div id="b" style="left:120px;top:40px;background:#0000ff;' +
      'transform:scale(2);transform-origin:0 0"></div>' +
      '<div id="c" style="left:220px;top:40px;height:10px;' +
      'background:#ff0000;rotate:90deg;transform-origin:top left"></div>' +
      '<div id="d" style="left:300px;top:40px;background:#0000ff;' +
      'scale:0.5 1"></div>',
  );
  await act();
  // about its centre: 40 by 40 around (50, 50)
  await expectPixel(result.ctx, 32, 32, RED);
  await expectPixel(result.ctx, 68, 68, RED);
  await expectPixel(result.ctx, 28, 50, WHITE);
  await expectPixel(result.ctx, 72, 50, WHITE);
  // from its corner: 40 by 40 from (120, 40)
  await expectPixel(result.ctx, 122, 42, BLUE);
  await expectPixel(result.ctx, 158, 78, BLUE);
  await expectPixel(result.ctx, 118, 50, WHITE);
  await expectPixel(result.ctx, 162, 50, WHITE);
  // turned about its top left: 20 across goes down, 10 down goes left
  await expectPixel(result.ctx, 212, 42, RED);
  await expectPixel(result.ctx, 218, 58, RED);
  await expectPixel(result.ctx, 225, 45, WHITE);
  // half as wide, about its centre: 10 by 20 from (305, 40)
  await expectPixel(result.ctx, 307, 50, BLUE);
  await expectPixel(result.ctx, 313, 50, BLUE);
  await expectPixel(result.ctx, 302, 50, WHITE);
  await expectPixel(result.ctx, 317, 50, WHITE);
  const el = view(node);
  const rect = (id: string) => el.elementRect(findById(el.document, id)!);
  assert.deepStrictEqual(rect('a'), { x: 30, y: 30, width: 40, height: 40 });
  assert.deepStrictEqual(rect('c'), { x: 210, y: 40, width: 10, height: 20 });
});

metric(
  'a box columns broke is transformed a fragment at a time, about its own origin',
  async () => {
    // WPT's css-break/transform-019: scaled from its bottom, the box's
    // second fragment, 50px of its second column, holds a box 25px tall
    // under that fragment's foot, which the scale takes down to the
    // column's. Turned about the rectangle around both fragments, it drew
    // it at the top of the second column, over the first fragment's red
    const { result } = await render(
      PAGE +
        '<div style="columns:2;gap:0;column-fill:auto;width:100px;' +
        'height:100px;background:#ff0000">' +
        '<div style="height:50px"><div style="height:150px;' +
        'background:#0000ff"></div></div>' +
        '<div style="transform:scaleY(2);transform-origin:bottom;' +
        'width:50px;height:100px"><div><div style="position:absolute;' +
        'top:100px;width:50px;height:25px;background:#0000ff"></div>' +
        '</div></div></div>',
    );
    await act();
    await expectPixel(result.ctx, 75, 25, BLUE);
    await expectPixel(result.ctx, 75, 60, BLUE);
    await expectPixel(result.ctx, 75, 95, BLUE);
  },
);

test('a turned box columns broke has the edges its fragments would have as boxes of their own', async () => {
  // WPT's css-break/transform-006: an edge a matrix turns is half covered
  // pixels, and the clip along it covered them by half again
  const turned = (height: number) =>
    `<div style="transform:rotate(25deg);background:#0000ff;` +
    `height:${height}px"></div>`;
  const draw = async (html: string) => {
    const { node, result } = await render(
      '<!DOCTYPE html><style>body{margin:0;background:#fff}</style>' +
        `<div style="padding:40px">${html}</div>`,
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    return Array.from(
      await pixelsIn(result.ctx, {
        x: abs.x,
        y: abs.y,
        width: 220,
        height: 140,
      }),
    );
  };
  const broken = await draw(
    '<div style="columns:2;gap:40px;column-fill:auto;width:140px;' +
      `height:50px">${turned(80)}</div>`,
  );
  await cleanup();
  const apart = await draw(
    '<div style="display:flex;gap:40px;width:140px;height:50px">' +
      `<div style="width:50px">${turned(50)}</div>` +
      `<div style="width:50px">${turned(30)}</div></div>`,
  );
  let off = 0;
  for (let i = 0; i < apart.length; i += 1)
    if (apart[i] !== broken[i]) off += 1;
  assert.ok(
    apart.some((v) => v !== 255),
    'something is drawn',
  );
  assert.strictEqual(off, 0, 'the same pixels');
});

metric(
  'a fragment scaled from a fraction of a pixel down is cut where its pieces are, and leaves no line at its head',
  async () => {
    // WPT's css-break/transform-018, 20.4px down the page: the fragment in
    // the second column is scaled twice from its foot, and was cut a pixel
    // inside what it drew, a line of the container's red at its head
    const { result } = await render(
      PAGE +
        '<div style="height:20.4px"></div>' +
        '<div style="display:flow-root;height:100px">' +
        '<div style="margin-top:50px;columns:4;gap:0;column-fill:auto;' +
        'width:100px;height:50px;background:#ff0000">' +
        '<div style="height:20px"></div>' +
        '<div style="transform:scaleY(2);transform-origin:bottom;' +
        'height:150px"><div><div style="position:absolute;width:100%;' +
        'height:100%;background:#0000ff"></div></div></div></div></div>',
    );
    await act();
    await expectPixel(result.ctx, 37, 20, BLUE);
    await expectPixel(result.ctx, 62, 20, BLUE);
  },
);

metric(
  'what a transformed box holds in a column it is not in is transformed about a fragment of it there',
  async () => {
    // WPT's css-break/transform-016: the box fills the first column, and
    // what is positioned under it is whole in the second, where the box has
    // a fragment of no size at the column's top, which it is turned about.
    // Turned about the box in the first, it was off the page's left
    const green = 'background:#00ff00';
    const { result } = await render(
      PAGE +
        '<div style="columns:2;column-fill:auto;gap:0;width:100px;' +
        'height:100px;background:#ff0000">' +
        `<div style="transform:rotate(180deg);height:100px;${green}">` +
        '<div style="position:absolute;width:100%;top:100px;height:100px;' +
        `transform:translateY(-100px);${green}"></div></div></div>`,
    );
    await act();
    await expectPixel(result.ctx, 25, 50, '#00ff00');
    await expectPixel(result.ctx, 75, 50, '#00ff00');
    await cleanup();
    // and what starts in a column before the box's is turned about where it
    // starts there (WPT's css-break/transform-009)
    const { result: before } = await render(
      PAGE +
        '<div style="columns:2;column-fill:auto;gap:0;width:200px;' +
        'height:100px"><div style="height:140px"></div>' +
        '<div style="transform:rotate(180deg);height:20px">' +
        '<div style="position:absolute;top:-90px;width:100%;height:110px;' +
        'background:#0000ff"></div></div></div>',
    );
    await act();
    // 50 to 100 in the first column, turned about its top
    await expectPixel(before.ctx, 50, 25, BLUE);
    await expectPixel(before.ctx, 50, 75, '#ffffff');
  },
);

metric(
  'what a transformed box holds past its last fragment is transformed about a fragment of no size at the top of its column',
  async () => {
    // WPT's css-break/transform-012 to -016: the box ends 20px into the
    // second column, and what it holds goes on into the third, where the
    // box has a fragment of no block size at the column's top. Scaled to
    // half from each fragment's top, the third column's content is drawn
    // in its column's top half, where it was not drawn at all
    const { result } = await render(
      PAGE +
        '<div style="columns:3;column-fill:auto;gap:0;width:150px;' +
        'height:100px;background:#ff0000"><div style="transform:scaleY(0.5);' +
        'transform-origin:top left;height:120px"><div style="position:absolute;' +
        'top:100px;width:100%;height:200px;background:#0000ff"></div></div>' +
        '</div>',
    );
    await act();
    await expectPixel(result.ctx, 75, 25, BLUE);
    await expectPixel(result.ctx, 125, 25, BLUE);
    await expectPixel(result.ctx, 125, 75, '#ff0000');
  },
);

metric(
  'a vertical writing mode around a multicol container draws every column of it',
  async () => {
    // the frame a vertical writing mode turns holds the columns and is in
    // none of them, so it is drawn whole, where cut to the pieces of the
    // block the columns break in it, it drew no column past the multicol
    // container's end (WPT's
    // css-position/multicol/static-position/vlr-in-multicol-ref)
    const { result } = await render(
      PAGE +
        '<div style="writing-mode:vertical-lr"><div style="column-count:2;' +
        'column-fill:auto;column-gap:0;block-size:100px;inline-size:160px;' +
        '"><div style="inline-size:80px;block-size:300px;' +
        'background:#0000ff"></div></div></div>',
    );
    await act();
    // three columns down the page, the last past the container's end
    await expectPixel(result.ctx, 50, 40, BLUE);
    await expectPixel(result.ctx, 50, 120, BLUE);
    await expectPixel(result.ctx, 50, 200, BLUE);
  },
);

metric('an inline icon turned a quarter points the other way', async () => {
  // GitHub's menu buttons hold a triangle pointing right, turned to point
  // down with `transform: rotate(90deg)`, and it pointed right
  const { result, node } = await render(
    PAGE +
      '<p style="margin:20px;line-height:20px">' +
      '<svg id="i" width="16" height="16" viewBox="0 0 16 16" ' +
      'style="transform:rotate(90deg);vertical-align:top">' +
      '<rect width="8" height="16" fill="#ff0000"/></svg></p>',
  );
  await act();
  const el = view(node);
  const { x, y } = boxOf(el, 'i');
  // its left half is red, which turned is its top half
  await expectPixel(result.ctx, x + 4, y + 4, RED);
  await expectPixel(result.ctx, x + 12, y + 4, RED, { message: 'top right' });
  await expectPixel(result.ctx, x + 4, y + 12, WHITE, {
    message: 'bottom left',
  });
  await expectPixel(result.ctx, x + 12, y + 12, WHITE);
  assert.strictEqual(
    el.elementAtPoint(x + 12, y + 4),
    findById(el.document, 'i'),
  );
});

metric(
  'what a transformed box holds is painted through its matrix',
  async () => {
    // a stacking context and a containing block: the absolute box in it is
    // placed against it, and turned with it
    const { result, node } = await render(
      PAGE +
        '<div id="p" style="margin:40px;width:40px;height:20px;' +
        'background:#ff0000;transform:rotate(90deg)">' +
        '<div id="c" style="position:absolute;left:0;top:0;width:10px;' +
        'height:10px;background:#0000ff"></div></div>',
    );
    await act();
    const el = view(node);
    const c = boxOf(el, 'c');
    assert.deepStrictEqual([c.x, c.y], [40, 40], 'against the turned box');
    // the box: 20 by 40 about (60, 50); its top left corner turned is its
    // top right
    await expectPixel(result.ctx, 65, 35, BLUE);
    await expectPixel(result.ctx, 55, 35, RED);
    await expectPixel(result.ctx, 55, 65, RED);
    await expectPixel(result.ctx, 45, 45, WHITE, { message: 'where it was' });
    assert.strictEqual(el.elementAtPoint(65, 35), findById(el.document, 'c'));
    assert.strictEqual(el.elementAtPoint(55, 35), findById(el.document, 'p'));
    assert.deepStrictEqual(el.elementRect(findById(el.document, 'c')!), {
      x: 60,
      y: 30,
      width: 10,
      height: 10,
    });
  },
);

/** The rectangle around the pixels of a window region that are darker than
 *  `below` in every channel. */
async function inkIn(
  ctx: unknown,
  region: Region,
  below = 96,
): Promise<{ width: number; height: number; count: number }> {
  const { width, height } = region;
  const data = await pixelsIn(ctx, region);
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  let count = 0;
  for (let i = 0; i < width * height; i += 1) {
    if (data[i * 4] >= below || data[i * 4 + 1] >= below) continue;
    if (data[i * 4 + 2] >= below) continue;
    count += 1;
    x1 = Math.min(x1, i % width);
    x2 = Math.max(x2, i % width);
    y1 = Math.min(y1, Math.floor(i / width));
    y2 = Math.max(y2, Math.floor(i / width));
  }
  return count
    ? { width: x2 - x1 + 1, height: y2 - y1 + 1, count }
    : { width: 0, height: 0, count };
}

metric(
  'a box drawn on a surface through its matrix is faded as the group it is',
  async () => {
    // A context that draws a turned box holding a gradient on a surface of
    // its own (`paintRaster`) — X11's, and the in-process server's — fades
    // the surface as it draws it: the red over the box's own blue shows no
    // blue through it (CSS Color 4, 3.2), where each thing drawn faded on
    // its own showed the one under it
    const { result } = await render(
      PAGE +
        '<div style="margin:20px;width:40px;height:40px;padding:10px;' +
        'background:#0000ff;opacity:.5;transform:rotate(180deg)">' +
        '<div style="height:40px;background:linear-gradient(#ff0000,#ff0000)">' +
        '</div></div>',
    );
    await act();
    await expectPixel(result.ctx, 50, 50, [255, 128, 128], {
      tolerance: 2,
      message: 'the red, half over the page',
    });
    await expectPixel(result.ctx, 24, 24, [128, 128, 255], {
      tolerance: 2,
      message: 'the blue around it, half over the page',
    });
  },
);

metric(
  'a box drawn through its matrix by the context is faded as the group it is',
  async () => {
    // paths and flat colour, which the context draws through the matrix
    // itself (`drawnAsPaths`), as the native contexts draw every box: drawn
    // so onto a surface where it lands, and the surface faded
    const { result } = await render(
      PAGE +
        '<div style="margin:20px;width:40px;height:40px;padding:10px;' +
        'background:#0000ff;opacity:.5;transform:rotate(180deg)">' +
        '<div style="height:40px;background:#ff0000"></div></div>',
    );
    await act();
    await expectPixel(result.ctx, 50, 50, [255, 128, 128], {
      tolerance: 2,
      message: 'the red, half over the page',
    });
    await expectPixel(result.ctx, 24, 24, [128, 128, 255], {
      tolerance: 2,
      message: 'the blue around it, half over the page',
    });
  },
);

metric('the text of a turned box is turned with it', async () => {
  // A context that draws glyphs as they were shaped puts each where the
  // matrix puts its origin, upright: the box is drawn on a surface of its
  // own there, and the surface through the matrix. An `l` is a stroke far
  // taller than it is wide, and on its side one far wider than it is tall.
  const page = (turn: string) =>
    PAGE +
    '<div id="t" style="margin:40px 0 0 40px;width:60px;height:60px;' +
    `font:48px/60px sans-serif;color:#000000;${turn}">l</div>`;
  const region = { x: 40, y: 40, width: 60, height: 60 };
  const upright = await render(page(''));
  await act();
  const stroke = await inkIn(upright.result.ctx, region);
  assert.ok(stroke.height > stroke.width * 3, `${JSON.stringify(stroke)}`);
  cleanup();
  const turned = await render(page('transform:rotate(90deg)'));
  await act();
  const side = await inkIn(turned.result.ctx, region);
  assert.ok(side.count > 0, 'the text is drawn');
  assert.ok(side.width > side.height * 3, `${JSON.stringify(side)}`);
  assert.ok(
    Math.abs(side.width - stroke.height) <= 2,
    `as long as it was tall: ${side.width} for ${stroke.height}`,
  );
});

metric(
  'a box scaled to nothing is not drawn, and not under the pointer',
  async () => {
    const { result, node } = await render(
      PAGE +
        '<div id="z" style="width:40px;height:40px;background:#ff0000;' +
        'transform:scale(0)"></div>',
    );
    await act();
    const el = view(node);
    await expectPixel(result.ctx, 20, 20, WHITE);
    assert.notStrictEqual(
      el.elementAtPoint(20, 20),
      findById(el.document, 'z'),
    );
    const box = boxOf(el, 'z') as Styled;
    assert.strictEqual(box.boundsWidth, 0, 'no ink');
  },
);

metric(
  'a box a fraction of a pixel down the page is turned about the pixel it is drawn from',
  async () => {
    // What is painted is snapped to the pixel grid a box at a time, and a
    // transform about where the box was laid out took it back off the grid:
    // a square mirrored onto itself showed a line of what was under it
    // along each side (WPT's transform-matrix-009). Its corner is snapped
    // before its transform, as a browser snaps it.
    const { result, node } = await render(
      PAGE +
        '<div style="height:10.4px"></div>' +
        '<div style="margin-left:20px;width:40px;height:40px;' +
        'background:#ff0000"><div id="m" style="width:40px;height:40px;' +
        'background:#0000ff;transform:matrix(0, 1, 1, 0, 0, 0)"></div></div>',
    );
    await act();
    const box = boxOf(view(node), 'm');
    assert.ok(box.y % 1 !== 0 && box.x % 1 === 0, `${box.x}, ${box.y}`);
    const region = { x: 10, y: 0, width: 60, height: 60 };
    const data = await pixelsIn(result.ctx, region);
    let blue = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (r === 0 && g === 0 && b === 255) blue += 1;
      else {
        const at = `${10 + ((i / 4) % 60)}, ${Math.floor(i / 4 / 60)}`;
        assert.ok(
          r === 255 && g === 255 && b === 255,
          `${r},${g},${b} at ${at}`,
        );
      }
    }
    assert.strictEqual(blue, 40 * 40, 'the square, whole, on the grid');
  },
);

metric(
  'the shift a transform comes to is drawn as it is, and not to a whole pixel with the corner of its box',
  async () => {
    // the same turn, about an origin off the plane and between two shifts
    // (WPT's transform3d-translatez-001 and transform3d-translate3d-001)
    const box = (style: string, around = '') =>
      `<div style="height:80px;${around}"><div style="width:40px;` +
      `height:40px;background:#0000ff;color:#ff0000;${style}">Tx</div></div>`;
    for (const around of ['', 'perspective:1000px;perspective-origin:0 0']) {
      const { result } = await render(
        PAGE +
          box(
            'transform:translate3d(10px,30px,-10px) rotateX(45deg) ' +
              'translate3d(-10px,-30px,10px);transform-origin:0 0 0',
            around,
          ) +
          box(
            'transform:rotateX(45deg);transform-origin:10px 30px -10px',
            around,
          ),
      );
      await act();
      const region = { x: 0, y: 0, width: 60, height: 80 };
      const one = await pixelsIn(result.ctx, region);
      const two = await pixelsIn(result.ctx, { ...region, y: 80 });
      let off = 0;
      for (let i = 0; i < one.length; i += 1) {
        off = Math.max(off, Math.abs(one[i] - two[i]));
      }
      assert.ok(off <= 1, `${off} levels apart, ${around || 'flat'}`);
      cleanup();
    }
  },
);

metric(
  'a large picture drawn small in a turned box far across a wide window is drawn',
  async () => {
    // ntk draws an image under a matrix through a transform the server
    // holds in 16.16 fixed point, in the window's coordinates: a picture at
    // a fortieth of its size 2,200 pixels across did not fit, the request
    // threw out of the paint, and the document was left blank. A box that
    // is more than paths is painted on a surface of its own as it was laid
    // out, and the surface through the matrix.
    const { result, el } = await renderWithBytes(
      PAGE +
        '<p id="p" style="margin:0">some text</p>' +
        '<img id="i" src="big.png" style="position:absolute;left:2200px;' +
        'top:40px;width:50px;height:30px;transform:rotate(90deg)">',
      { 'big.png': solidPng(2000, 1200, [0, 0, 255]) },
      2400,
    );
    // 30 by 50 about (2225, 55)
    await waitFor(() => expectPixel(result.ctx, 2225, 33, BLUE), {
      timeout: 5000,
    });
    await expectPixel(result.ctx, 2225, 77, BLUE);
    await expectPixel(result.ctx, 2204, 55, WHITE, { message: 'where it was' });
    await expectPixel(result.ctx, 2246, 55, WHITE);
    assert.deepStrictEqual(el.elementRect(findById(el.document, 'i')!), {
      x: 2210,
      y: 30,
      width: 30,
      height: 50,
    });
    // and the document with it
    const ink = await inkIn(result.ctx, { x: 0, y: 0, width: 100, height: 20 });
    assert.ok(ink.count > 0, 'the text is drawn');
  },
);

test('a widget in a box scaled to nothing is not mounted', async () => {
  const { node } = await render(
    '<div style="transform:scale(0)"><input id="closed"></div>' +
      '<div style="transform:scale(0.5)"><input id="small"></div>' +
      '<input id="plain">',
  );
  const ids = (
    view(node) as unknown as {
      _controls: { element: { attribs: Record<string, string> } }[];
    }
  )._controls.map((r) => r.element.attribs.id);
  assert.deepStrictEqual(ids, ['small', 'plain']);
});

test('on the mock backend a transformed document is laid out and asked, and paints nothing', async () => {
  // no path API and no surface there: paint is a structural no-op, and
  // the geometry is what it is anywhere
  await renderX11(
    h(
      'box',
      { style: { width: 300, flexDirection: 'column' } },
      h(Html, {
        source:
          '<style>body{margin:0}</style>' +
          '<div id="r" style="margin:10px 0 0 30px;width:20px;height:10px;' +
          'transform:rotate(90deg)"><b>x</b></div>',
        partial: false,
        'data-testname': 'doc',
      }),
    ),
    { backend: 'mock' },
  );
  await act();
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const r = findById(el.document, 'r')!;
  assert.deepStrictEqual(el.elementRect(r), {
    x: 35,
    y: 5,
    width: 10,
    height: 20,
  });
  const { abs } = el as unknown as DrawnNode;
  assert.notStrictEqual(el.elementAtPoint(abs.x + 40, abs.y + 7), null);
  assert.notStrictEqual(
    el.elementAtPoint(abs.x + 32, abs.y + 15),
    r,
    'not where it was laid out',
  );
});

test('a transformed box is under the pointer over the block after it', async () => {
  // it is painted with the positioned boxes, after the flow, whether or
  // not it is positioned: where a box scaled up covers the block after it,
  // the point is the scaled box's, and taken as a block of the flow it was
  // the later block's
  const { node } = await render(
    '<style>body{margin:0}div{width:40px;height:20px}</style>' +
      '<div id="a" style="transform:scale(2);transform-origin:0 0"></div>' +
      '<div id="b"></div>',
  );
  const el = view(node);
  const { abs } = el as unknown as DrawnNode;
  const at = (x: number, y: number) => el.elementAtPoint(abs.x + x, abs.y + y);
  assert.strictEqual(at(10, 30), findById(el.document, 'a'), 'over the next');
  assert.strictEqual(at(10, 10), findById(el.document, 'a'));
  assert.notStrictEqual(at(10, 45), findById(el.document, 'a'), 'past it');
});

test('a context with no transform draws a turned box where it was laid out', async () => {
  // the recorder has `save`, `restore` and fills, and no matrix: nothing
  // throws, and the box is drawn as it was laid out
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:20px;height:10px;background:#ff0000;' +
      'transform:rotate(90deg)"></div>',
  );
  const fills = (await fillsOf(view(node))).filter((f) => f.style === RED);
  assert.deepStrictEqual(
    fills.map((f) => [f.x, f.y, f.w, f.h]),
    [[0, 0, 20, 10]],
  );
});

test('a box drawn through its matrix casts its blurred shadow where it is drawn', async () => {
  // A context takes a shadow's offset and blur in the window's
  // coordinates, whatever matrix it draws through, and the shape a shadow
  // is cast from is drawn clear of the window with the shadow offset back.
  // The shape was moved in the box's coordinates and the shadow offset
  // back by as much in the window's: a card at scale(1.01) — the Zen
  // Garden's design list, hovered — cast its glow 20px left of itself on a
  // 2x display, where every box is drawn through its matrix.
  for (const [transform, scale] of [
    ['scale(2)', 2],
    ['scale(1.01)', 1.01],
    ['rotate(90deg)', 1],
    ['rotate(30deg) scale(1.5)', 1.5],
    ['scale(2, 0.5)', 1],
  ] as const) {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="margin:200px 0 0 300px;width:100px;height:40px;' +
        `background:#ffffff;box-shadow:0 0 10px #0d0d0d;transform:${transform}">` +
        '</div>',
    );
    const shadow = (await fillsOf(view(node))).find((f) => f.shadow);
    assert.ok(shadow?.matrix, `${transform}: a shadowed fill through a matrix`);
    const m = shadow.matrix as unknown as Matrix;
    const s = shadow.shadow!;
    // where the box's corner is drawn, and where the shadow of the shape's
    // corner lands
    const [bx, by] = mapPoint(m, 300, 200);
    const [sx, sy] = mapPoint(m, shadow.x, shadow.y);
    assert.ok(
      Math.abs(sx + s.x - bx) < 1e-6 && Math.abs(sy + s.y - by) < 1e-6,
      `${transform}: lands at ${[sx + s.x, sy + s.y]}, drawn at ${[bx, by]}`,
    );
    assert.ok(
      Math.abs(s.blur - 10 * scale) < 1e-9,
      `${transform}: blurred as the box is scaled, ${s.blur}`,
    );
    const drawn = mapRect(m, shadow.x, shadow.y, shadow.w, shadow.h);
    assert.ok(
      drawn.x + drawn.width < 0,
      `${transform}: the shape itself is clear of the window`,
    );
  }
});

test('a box drawn through its matrix casts its text shadow where its text is drawn', async () => {
  const { node } = await render(
    '<style>body{margin:0}p{margin:0;font-size:20px}</style>' +
      '<p id="t" style="margin:100px 0 0 200px;width:80px;transform:rotate(30deg) ' +
      'scale(2);text-shadow:3px 4px 2px #ff0000">Title</p>',
  );
  const el = view(node);
  const ops: PaintOp[] = [];
  await fillsOf(el, ops);
  const texts = ops.filter(
    (op): op is Extract<PaintOp, { op: 'text' }> => op.op === 'text',
  );
  const cast = texts.find((op) => op.shadow);
  const text = texts.find((op) => !op.shadow);
  assert.ok(cast?.matrix && text?.matrix, 'both drawn through the matrix');
  const m = cast.matrix as unknown as Matrix;
  const s = cast.shadow!;
  // the shadow's own offset is the box's, turned and scaled with it
  const [tx, ty] = mapPoint(m, text.x + 3, text.y + 4);
  const [cx, cy] = mapPoint(m, cast.x, cast.y);
  assert.ok(
    Math.abs(cx + s.x - tx) < 1e-6 && Math.abs(cy + s.y - ty) < 1e-6,
    `lands at ${[cx + s.x, cy + s.y]}, cast to ${[tx, ty]}`,
  );
  assert.ok(Math.abs(s.blur - 4) < 1e-9, `blurred twice as much: ${s.blur}`);
  const [line] = linesOf(el, 't');
  const right =
    cast.x + Math.max(...line.texts[0].layout.lines.map((l) => l.x + l.width));
  assert.ok(mapPoint(m, right, cast.y)[0] < 0, 'the glyphs clear of it');
});

metric(
  'a transform is drawn in device pixels at 2x, wherever the element is',
  async () => {
    // the element is 20 logical pixels in from the window's corner, so its
    // origin is no part of the matrix twice, and a `matrix()`'s translation
    // is CSS pixels
    const { result, node } = await render2x(
      PAGE +
        '<div style="height:10px"></div>' +
        '<div id="r" style="margin-left:30px;width:20px;height:10px;' +
        'background:#ff0000;transform:rotate(90deg)"></div>' +
        '<div id="m" style="width:10px;height:10px;background:#0000ff;' +
        'transform:matrix(0, 1, -1, 0, 100, 20)"></div>',
    );
    await act();
    const el = view(node);
    const { abs } = el as unknown as DrawnNode;
    const r = boxOf(el, 'r');
    assert.deepStrictEqual([r.x, r.y, r.width, r.height], [60, 20, 40, 20]);
    // drawn 20 by 40 about (80, 30), in the document's device pixels
    const at = (x: number, y: number) =>
      pixelAt(result.ctx, abs.x + x, abs.y + y);
    assert.deepStrictEqual(await at(72, 12), [255, 0, 0], 'turned, at the top');
    assert.deepStrictEqual(await at(88, 48), [255, 0, 0], 'and at the bottom');
    assert.deepStrictEqual(
      await at(62, 30),
      [255, 255, 255],
      'not where it was',
    );
    assert.deepStrictEqual(await at(98, 30), [255, 255, 255]);
    // the pointer is in logical pixels
    assert.strictEqual(
      el.elementAtPoint((abs.x + 80) / 2, (abs.y + 14) / 2),
      findById(el.document, 'r'),
    );
    assert.deepStrictEqual(el.elementRect(findById(el.document, 'r')!), {
      x: 35,
      y: 5,
      width: 10,
      height: 20,
    });
    const m = boxOf(el, 'm');
    assert.deepStrictEqual(
      [m.x, m.y],
      [200, 80],
      'a hundred across, twenty down',
    );
    assert.deepStrictEqual(await at(210, 90), [0, 0, 255]);
  },
);

/** Where CSS Transforms 2 puts a point of the plane turned `deg` about the
 *  upright through `o` — the transform's origin, its depth `o.z` — and then
 *  scaled `depth` times in depth about it, and seen from `d` in front of
 *  `p`: worked out here as the spec has it, to hold the projection to. */
function seen(
  x: number,
  y: number,
  o: { x: number; y: number; z?: number },
  deg: number,
  d: number | null,
  p: { x: number; y: number },
  depth = 1,
): [number, number] {
  const t = (deg * Math.PI) / 180;
  const oz = o.z ?? 0;
  const X = x - o.x;
  const Z = -oz;
  const wx = o.x + X * Math.cos(t) + Z * Math.sin(t);
  const wz = oz + depth * (-X * Math.sin(t) + Z * Math.cos(t));
  const w = d === null ? 1 : 1 - wz / d;
  return [p.x + (wx - p.x) / w, p.y + (y - p.y) / w];
}

/** The rectangle around a box's four corners where `at` puts them. */
function around(
  box: { x: number; y: number; width: number; height: number },
  at: (x: number, y: number) => [number, number],
) {
  const corners = [
    at(box.x, box.y),
    at(box.x + box.width, box.y),
    at(box.x, box.y + box.height),
    at(box.x + box.width, box.y + box.height),
  ];
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return {
    x,
    y,
    width: Math.max(...xs) - x,
    height: Math.max(...ys) - y,
  };
}

// a transformed box's rectangle reads in single precision, as Chromium maps
// a quad, so it is a few float32 ulps from what is worked out here in double
const nearSingle = (got: number, want: number) =>
  Math.abs(got - want) <= Math.max(1, Math.abs(want)) * 2 ** -20;

const closeRect = (
  got: { x: number; y: number; width: number; height: number } | null,
  want: { x: number; y: number; width: number; height: number },
  message: string,
) =>
  assert.ok(
    got &&
      nearSingle(got.x, want.x) &&
      nearSingle(got.y, want.y) &&
      nearSingle(got.width, want.width) &&
      nearSingle(got.height, want.height),
    `${message}: ${JSON.stringify(got)} for ${JSON.stringify(want)}`,
  );

metric(
  "a `perspective` is a child's, wherever it is positioned, and no grandchild's",
  async () => {
    // half the size at twice the distance; every answer is Chromium's
    const box = (id: string, style = '') =>
      `<div class="i" id="${id}" style="${style}"></div>`;
    const { node } = await render(
      PAGE +
        '<style>.o{perspective:100px;width:100px;height:100px}' +
        '.i{width:100px;height:100px;transform:translateZ(-100px)}' +
        '.o::before{content:"";display:block;width:0;height:0}</style>' +
        `<div class="o">${box('child')}</div>` +
        `<div class="o">${box('absolute', 'position:absolute')}</div>` +
        `<div class="o">${box('fixed', 'position:fixed')}</div>` +
        // through an anonymous block, and what is no box
        `<div class="o">text${box('anonymous')}</div>` +
        `<div class="o"><div style="display:contents">${box('contents')}</div></div>` +
        `<div class="o"><div style="transform-style:preserve-3d">${box('kept')}</div></div>` +
        `<div class="o"><div>${box('grandchild')}</div></div>` +
        `<div class="o"><div style="position:relative">${box('relative')}</div></div>` +
        `<div class="o"><div>${box('absoluteIn', 'position:absolute')}</div></div>` +
        `<div class="o"><div>${box('fixedIn', 'position:fixed')}</div></div>` +
        // a block an inline box was broken around is that box's child
        `<div class="o"><span>${box('broken')}</span></div>`,
    );
    const el = view(node);
    const wide = (id: string) =>
      Math.round(el.elementRect(findById(el.document, id)!)!.width);
    for (const id of 'child absolute fixed anonymous contents kept'.split(
      ' ',
    )) {
      assert.strictEqual(wide(id), 50, id);
    }
    for (const id of 'grandchild relative absoluteIn fixedIn broken'.split(
      ' ',
    )) {
      assert.strictEqual(wide(id), 100, id);
    }
  },
);

metric(
  'a box turned out of the plane in the perspective of the box it is laid out in is drawn smaller where it turns away, and is under the pointer there',
  async () => {
    // the Zen Garden's 219 at a third of the size: a panel turned about its
    // upright in a box with a perspective
    const { result, node } = await render(
      PAGE +
        '<style>#s{position:relative;width:400px;height:400px;' +
        'perspective:500px}#w{position:absolute;left:50px;top:100px;' +
        'width:300px;height:200px;background:#ff0000;' +
        'transform:rotateY(40deg)}</style>' +
        '<div id="s"><div id="w"></div></div>',
    );
    await act();
    const el = view(node);
    const w = findById(el.document, 'w')!;
    const at = (x: number, y: number) =>
      seen(x, y, { x: 200, y: 200 }, 40, 500, { x: 200, y: 200 });
    const want = around({ x: 50, y: 100, width: 300, height: 200 }, at);
    // the side that turns away is drawn shorter: it is the left that comes
    // near, and taller than the box is
    assert.ok(want.height > 200 && want.width < 300, JSON.stringify(want));
    closeRect(el.elementRect(w), want, 'where it is drawn');
    // drawn there: above the box at its near side, and short of where it
    // was laid out at its far one
    await expectPixel(result.ctx, 60, 80, RED, { message: 'near corner' });
    await expectPixel(result.ctx, 60, 320, RED, { message: 'near, below' });
    await expectPixel(result.ctx, 290, 120, RED, { message: 'far corner' });
    await expectPixel(result.ctx, 290, 110, WHITE, { message: 'above it' });
    await expectPixel(result.ctx, 330, 200, WHITE, { message: 'where it was' });
    // and the pointer finds it where it is drawn
    assert.strictEqual(el.elementAtPoint(60, 80), w, 'over its near corner');
    assert.strictEqual(el.elementAtPoint(290, 120), w, 'over its far corner');
    assert.notStrictEqual(el.elementAtPoint(330, 200), w, 'where it was');
    assert.notStrictEqual(el.elementAtPoint(290, 110), w, 'above it');
  },
);

metric(
  "the tiles a box in perspective is drawn in are drawn at 'low' smoothing where the context has the setting, as a layer in perspective is, and the context has its own back after",
  async () => {
    const { node } = await render(
      PAGE +
        '<style>#s{position:relative;width:400px;height:400px;' +
        'perspective:500px}#w{position:absolute;left:50px;top:100px;' +
        'width:300px;height:200px;background:#ff0000;' +
        'transform:rotateY(40deg)}</style>' +
        '<div id="s"><div id="w"></div></div>',
    );
    await act();
    const el = view(node);
    // a context that resamples at the quality it holds, as the native
    // contexts do, and draws nothing
    let quality: string = 'medium';
    const saved: string[] = [];
    const drawn: string[] = [];
    const own = {
      get imageSmoothingQuality() {
        return quality;
      },
      set imageSmoothingQuality(value: string) {
        quality = value;
      },
      save() {
        saved.push(quality);
      },
      restore() {
        quality = saved.pop() ?? quality;
      },
      drawImage() {
        drawn.push(quality);
      },
    };
    const ctx = new Proxy(own, {
      get: (target, key) =>
        key in target ? Reflect.get(target, key) : () => undefined,
    });
    el.paint(ctx as never);
    assert.ok(drawn.length > 1, `${drawn.length} tiles`);
    assert.ok(
      drawn.every((q) => q === 'low'),
      [...new Set(drawn)].join(),
    );
    assert.strictEqual(quality, 'medium', 'its own back');
  },
);

/** A context that records how a box in perspective reaches it: tiles, each a
 *  `drawImage`, or one `drawImageProjected` answering `projects`. */
function projectingContext(projects: boolean) {
  const tiles: unknown[] = [];
  const projected: { image: { width: number; height: number }; m: number[] }[] =
    [];
  const own = {
    drawImage(image: unknown) {
      tiles.push(image);
    },
    drawImageProjected(image: { width: number; height: number }, m: number[]) {
      projected.push({ image, m: [...m] });
      return projects;
    },
  };
  const ctx = new Proxy(own, {
    get: (target, key) =>
      key in target ? Reflect.get(target, key) : () => undefined,
  });
  return { ctx, tiles, projected };
}

metric(
  'a box in perspective is one projected draw where the context has one, its surface placed where the box is drawn, and no tiles',
  async () => {
    const { node } = await render(
      PAGE +
        '<style>#s{position:relative;width:400px;height:400px;' +
        'perspective:500px}#w{position:absolute;left:50px;top:100px;' +
        'width:300px;height:200px;background:#ff0000;' +
        'transform:rotateY(40deg)}</style>' +
        '<div id="s"><div id="w"></div></div>',
    );
    await act();
    const el = view(node);
    const { ctx, tiles, projected } = projectingContext(true);
    el.paint(ctx as never);
    assert.strictEqual(projected.length, 1, 'one draw');
    assert.strictEqual(tiles.length, 0, 'and no tiles');
    // the surface's corners land on the corners of where the box is drawn
    const { image, m } = projected[0];
    const xs: number[] = [];
    const ys: number[] = [];
    for (const [u, v] of [
      [0, 0],
      [image.width, 0],
      [image.width, image.height],
      [0, image.height],
    ]) {
      const w = m[6] * u + m[7] * v + m[8];
      assert.ok(w > 0, 'in front of the viewer');
      xs.push((m[0] * u + m[1] * v + m[2]) / w);
      ys.push((m[3] * u + m[4] * v + m[5]) / w);
    }
    const want = el.elementRect(findById(el.document, 'w')!)!;
    // the surface is the box's ink to the whole pixel round it
    assert.ok(Math.abs(Math.min(...xs) - want.x) <= 1.5, `left ${xs}`);
    assert.ok(Math.abs(Math.min(...ys) - want.y) <= 1.5, `top ${ys}`);
    assert.ok(
      Math.abs(Math.max(...xs) - (want.x + want.width)) <= 1.5,
      `right ${xs}`,
    );
    assert.ok(
      Math.abs(Math.max(...ys) - (want.y + want.height)) <= 1.5,
      `bottom ${ys}`,
    );
  },
);

metric(
  'a box in perspective is drawn in tiles where the context declines the projected draw, as for a corner behind the viewer',
  async () => {
    const { node } = await render(
      PAGE +
        '<style>#s{position:relative;width:400px;height:400px;' +
        'perspective:500px}#w{position:absolute;left:50px;top:100px;' +
        'width:300px;height:200px;background:#ff0000;' +
        'transform:rotateY(40deg)}</style>' +
        '<div id="s"><div id="w"></div></div>',
    );
    await act();
    const el = view(node);
    const { ctx, tiles, projected } = projectingContext(false);
    el.paint(ctx as never);
    assert.strictEqual(projected.length, 1, 'asked once');
    assert.ok(tiles.length > 1, `then ${tiles.length} tiles`);
  },
);

metric(
  "a box's perspective is the one of the element it is a child of, and not one further out, from its perspective-origin; and transform-origin's depth is the turn's",
  async () => {
    const { node } = await render(
      PAGE +
        '<style>.s{position:relative;width:300px;height:150px;' +
        'perspective:300px}.r{position:relative;height:150px}' +
        '.t{position:relative;height:150px;transform:translateX(0)}' +
        '.w{position:absolute;left:50px;top:25px;width:200px;height:100px;' +
        'background:#ff0000;transform:rotateY(40deg)}</style>' +
        '<div class="s"><div class="w" id="a"></div></div>' +
        '<div class="s"><div class="r"><div class="w" id="b"></div></div></div>' +
        '<div class="s"><div class="t"><div class="w" id="c"></div></div></div>' +
        '<div class="s" style="perspective-origin:right center">' +
        '<div class="w" id="d"></div></div>' +
        '<div class="s" style="perspective:none">' +
        '<div class="w" id="e" style="transform:perspective(300px) ' +
        'rotateY(40deg)"></div></div>',
    );
    const el = view(node);
    const rect = (id: string) => el.elementRect(findById(el.document, id)!);
    const box = (top: number) => ({
      x: 50,
      y: top + 25,
      width: 200,
      height: 100,
    });
    const turned = (top: number, d: number | null, px = 150, oz = 0) =>
      around(box(top), (x, y) =>
        seen(x, y, { x: 150, y: top + 75, z: oz }, 40, d, {
          x: px,
          y: top + 75,
        }),
      );
    closeRect(rect('a'), turned(0, 300), 'in its parent’s perspective');
    // flattened into the plane of the box between: as wide as it turns to,
    // and as tall as it is
    closeRect(rect('b'), turned(150, null), 'not through a positioned box');
    closeRect(rect('c'), turned(300, null), 'nor through a transform');
    assert.ok(Math.abs(rect('c')!.height - 100) < 1e-9);
    closeRect(rect('d'), turned(450, 300, 300), 'seen from the right');
    // a perspective of its own, from its origin, which is the middle of the
    // box a perspective around it would be seen from
    closeRect(rect('e'), turned(600, 300), 'its own perspective()');
  },
);

metric(
  'a box moved toward the viewer is drawn larger about the perspective origin, and one moved behind the viewer is not drawn',
  async () => {
    const { result, node } = await render(
      PAGE +
        '<style>.s{position:relative;width:300px;height:150px;' +
        'perspective:300px}.w{position:absolute;left:50px;top:25px;' +
        'width:200px;height:100px;background:#ff0000}</style>' +
        '<div class="s"><div class="w" id="a" style="transform:translateZ(100px)">' +
        '</div></div>' +
        '<div class="s"><div class="w" id="b" style="transform:translateZ(400px)">' +
        '</div></div>' +
        '<div class="s"><div class="w" id="c" ' +
        'style="transform-origin:50% 50% -100px;transform:rotateY(40deg)">' +
        '</div></div>',
    );
    await act();
    const el = view(node);
    const a = findById(el.document, 'a')!;
    const b = findById(el.document, 'b')!;
    // a third of the way to the viewer: half as large again, about the
    // middle of the box it is in
    closeRect(
      el.elementRect(a),
      { x: 0, y: 0, width: 300, height: 150 },
      'nearer',
    );
    await expectPixel(result.ctx, 4, 4, RED, { message: 'drawn larger' });
    assert.strictEqual(el.elementAtPoint(4, 4), a);
    // past the viewer: none of it is in front
    await expectPixel(result.ctx, 150, 225, WHITE, { message: 'behind' });
    assert.notStrictEqual(el.elementAtPoint(150, 225), b);
    // turned about a point behind its plane, it swings away as it turns
    closeRect(
      el.elementRect(findById(el.document, 'c')!),
      around({ x: 50, y: 325, width: 200, height: 100 }, (x, y) =>
        seen(x, y, { x: 150, y: 375, z: -100 }, 40, 300, { x: 150, y: 375 }),
      ),
      'about its origin’s depth',
    );
  },
);

metric(
  'at a display scale of 2 a box turned out of the plane is where it is at 1',
  async () => {
    const source =
      PAGE +
      '<style>#s{position:relative;width:300px;height:150px;' +
      'perspective:300px}#w{position:absolute;left:50px;top:25px;' +
      'width:200px;height:100px;background:#ff0000;' +
      'transform:rotateY(40deg)}</style>' +
      '<div id="s"><div id="w"></div></div>';
    const { result, node } = await render2x(source);
    await act();
    const el = view(node);
    const w = findById(el.document, 'w')!;
    const want = around({ x: 50, y: 25, width: 200, height: 100 }, (x, y) =>
      seen(x, y, { x: 150, y: 75 }, 40, 300, { x: 150, y: 75 }),
    );
    closeRect(el.elementRect(w), want, 'in logical pixels');
    // the document is 20 pixels in, and the window's pixels are two a pixel
    const { abs } = el as unknown as DrawnNode;
    const near = { x: want.x + 3, y: want.y + 8 };
    assert.strictEqual(el.elementAtPoint(20 + near.x, 20 + near.y), w);
    await expectPixel(result.ctx, abs.x + 2 * near.x, abs.y + 2 * near.y, RED);
    const flat = { x: 245, y: 75 };
    assert.notStrictEqual(el.elementAtPoint(20 + flat.x, 20 + flat.y), w);
    await expectPixel(
      result.ctx,
      abs.x + 2 * flat.x,
      abs.y + 2 * flat.y,
      WHITE,
    );
  },
);

metric(
  "a card's back face turned away from the viewer is not drawn under backface-visibility: hidden, and is drawn mirrored where it is visible",
  async () => {
    // a card that flips: its back is turned half round behind its front
    const { result, node } = await render(
      PAGE +
        '<style>.card{position:relative;width:100px;height:60px;' +
        'margin-bottom:20px;perspective:400px}.card div{position:absolute;' +
        'inset:0}.front{background:#ff0000}.back{background:#0000ff;' +
        'transform:rotateY(180deg)}.hidden .back{backface-visibility:hidden}' +
        '</style>' +
        '<div class="card hidden"><div class="front"></div>' +
        '<div class="back" id="a"></div></div>' +
        '<div class="card"><div class="front"></div>' +
        '<div class="back" id="b"></div></div>',
    );
    await act();
    const el = view(node);
    await expectPixel(result.ctx, 50, 30, RED, { message: 'its front' });
    assert.notStrictEqual(
      el.elementAtPoint(50, 30),
      findById(el.document, 'a'),
    );
    await expectPixel(result.ctx, 50, 110, BLUE, { message: 'its back' });
    assert.strictEqual(el.elementAtPoint(50, 110), findById(el.document, 'b'));
  },
);

/** Boxes of 200 by 100 at (50, 25) in boxes of 300 by 150 with a
 *  perspective of 300px, one under the other, each holding the one whose
 *  style is given. */
const IN_PERSPECTIVE =
  PAGE +
  '<style>.s{position:relative;width:300px;height:150px;' +
  'perspective:300px}.w{position:absolute;left:50px;top:25px;' +
  'width:200px;height:100px;background:#ff0000}</style>';

metric(
  'rotate turns a box about an axis in the page as the function does, in the perspective of the box it is laid out in; and turned half round under backface-visibility: hidden it is not drawn',
  async () => {
    const { result, node } = await render(
      IN_PERSPECTIVE +
        '<div class="s"><div class="w" id="a" style="rotate:y 40deg"></div>' +
        '</div><div class="s"><div class="w" id="b" style="rotate:0 2 0 40deg">' +
        '</div></div><div class="s"><div class="w"></div>' +
        '<div class="w" id="e" style="background:#0000ff;rotate:y 180deg;' +
        'backface-visibility:hidden"></div></div>' +
        '<div class="s"><div class="w" id="c" style="rotate:1 1 0 30deg">' +
        '</div></div><div class="s"><div class="w" id="d" ' +
        'style="transform:rotate3d(1, 1, 0, 30deg)"></div></div>',
    );
    await act();
    const el = view(node);
    const rect = (id: string) => el.elementRect(findById(el.document, id)!);
    const turned = (top: number) =>
      around({ x: 50, y: top + 25, width: 200, height: 100 }, (x, y) =>
        seen(x, y, { x: 150, y: top + 75 }, 40, 300, { x: 150, y: top + 75 }),
      );
    closeRect(rect('a'), turned(0), 'about the upright');
    closeRect(rect('b'), turned(150), 'about a vector of any length');
    // drawn there: above the box at its near side, and short of where it
    // was laid out at its far one
    await expectPixel(result.ctx, 60, 15, RED, { message: 'near side' });
    await expectPixel(result.ctx, 205, 40, RED, { message: 'far side' });
    await expectPixel(result.ctx, 205, 26, WHITE, { message: 'above it' });
    await expectPixel(result.ctx, 230, 75, WHITE, { message: 'where it was' });
    assert.strictEqual(el.elementAtPoint(60, 15), findById(el.document, 'a'));
    // its back to the viewer, the box under it shows
    await expectPixel(result.ctx, 150, 375, RED, { message: 'its back' });
    assert.notStrictEqual(
      el.elementAtPoint(150, 375),
      findById(el.document, 'e'),
    );
    // and about any axis as rotate3d() turns about it
    const c = rect('c')!;
    closeRect(rect('d'), { ...c, y: c.y + 150 }, 'as rotate3d()');
  },
);

metric(
  'translate with a depth moves a box toward the viewer: drawn larger about the perspective origin, from where its move across lays it out, and not drawn past the viewer',
  async () => {
    const { result, node } = await render(
      IN_PERSPECTIVE +
        '<div class="s"><div class="w" id="a" style="translate:0 0 100px">' +
        '</div></div><div class="s" style="perspective-origin:0 0">' +
        '<div class="w" id="b" style="translate:0 0 100px"></div></div>' +
        '<div class="s"><div class="w" id="c" style="translate:30px 0 100px">' +
        '</div></div><div class="s"><div class="w" id="d" ' +
        'style="translate:0 0 400px"></div></div>',
    );
    await act();
    const el = view(node);
    const rect = (id: string) => el.elementRect(findById(el.document, id)!);
    // a third of the way to the viewer: half as large again, about the
    // middle of the box it is in, as translateZ(100px) is
    closeRect(rect('a'), { x: 0, y: 0, width: 300, height: 150 }, 'nearer');
    await expectPixel(result.ctx, 4, 4, RED, { message: 'drawn larger' });
    assert.strictEqual(el.elementAtPoint(4, 4), findById(el.document, 'a'));
    // and about the corner where the viewer is in front of that
    closeRect(
      rect('b'),
      { x: 75, y: 187.5, width: 300, height: 150 },
      'about the corner',
    );
    // laid out where its move across puts it, and drawn nearer from there
    assert.strictEqual(boxOf(el, 'c').x, 80);
    closeRect(
      rect('c'),
      { x: 45, y: 300, width: 300, height: 150 },
      'moved across first',
    );
    // past the viewer: none of it is in front
    await expectPixel(result.ctx, 150, 525, WHITE, { message: 'behind' });
    assert.notStrictEqual(
      el.elementAtPoint(150, 525),
      findById(el.document, 'd'),
    );
  },
);

metric(
  'scale with a depth deepens what a turn in the list takes out of the plane, and is nothing to the flat box rotate turns after it',
  async () => {
    const { result, node } = await render(
      IN_PERSPECTIVE +
        '<div class="s"><div class="w" id="a" ' +
        'style="scale:1 1 2;transform:rotateY(40deg)"></div></div>' +
        '<div class="s"><div class="w" id="b" style="scale:1 1 2;' +
        'rotate:y 40deg"></div></div>',
    );
    await act();
    const el = view(node);
    const rect = (id: string) => el.elementRect(findById(el.document, id)!);
    const turned = (top: number, depth: number) =>
      around({ x: 50, y: top + 25, width: 200, height: 100 }, (x, y) =>
        seen(
          x,
          y,
          { x: 150, y: top + 75 },
          40,
          300,
          { x: 150, y: top + 75 },
          depth,
        ),
      );
    // the list turns the box, and the scale then puts each side of it
    // twice as far from the plane: the near one nearer, and drawn larger
    closeRect(rect('a'), turned(0, 2), 'turned, then deepened');
    await expectPixel(result.ctx, 25, 5, RED, { message: 'twice as near' });
    // `rotate` turns it after the scale, which found it flat
    closeRect(rect('b'), turned(150, 1), 'deepened, then turned');
  },
);

metric(
  'translate, rotate and scale are one transform before the list, in that order, each with its depth',
  async () => {
    const { node } = await render(
      IN_PERSPECTIVE +
        '<div class="s"><div class="w" id="a" style="translate:20px 10% 50px;' +
        'rotate:y 40deg;scale:0.8 1 2;transform:translateZ(30px) ' +
        'rotateX(20deg)"></div></div>' +
        '<div class="s"><div class="w" id="b" style="transform:' +
        'translate3d(20px, 10%, 50px) rotateY(40deg) scale3d(0.8, 1, 2) ' +
        'translateZ(30px) rotateX(20deg)"></div></div>',
    );
    const el = view(node);
    const a = boxOf(el, 'a');
    const b = boxOf(el, 'b');
    assert.deepStrictEqual([a.x, a.y + 150], [b.x, b.y], 'moved as the list');
    const drawn = el.elementRect(findById(el.document, 'a')!)!;
    closeRect(
      el.elementRect(findById(el.document, 'b')!),
      { ...drawn, y: drawn.y + 150 },
      'drawn as the list',
    );
  },
);

metric(
  "at a display scale of 2 translate's depth is where it is at 1",
  async () => {
    const { result, node } = await render2x(
      IN_PERSPECTIVE +
        '<div class="s"><div class="w" id="a" style="translate:0 0 100px">' +
        '</div></div>',
    );
    await act();
    const el = view(node);
    closeRect(
      el.elementRect(findById(el.document, 'a')!),
      { x: 0, y: 0, width: 300, height: 150 },
      'in logical pixels',
    );
    const { abs } = el as unknown as DrawnNode;
    await expectPixel(result.ctx, abs.x + 8, abs.y + 8, RED);
  },
);

metric(
  'a box whose transform has no inverse draws nothing, though its plane is whole',
  async () => {
    // flat in depth alone: each drew its plane as it was (CSS Transforms 2).
    // Every browser draws none of them
    const { result, node } = await render(
      PAGE +
        '<style>div{width:40px;height:20px;background:#ff0000;' +
        'transform-origin:0 0}</style>' +
        '<div></div><div style="transform:scale3d(2,2,0)"></div>' +
        '<div style="scale:1 1 0"></div>' +
        '<div style="transform:scaleZ(0)"></div>' +
        '<div style="scale:1 1 0.001"></div>',
    );
    await act();
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    const drawn = (y: number, colour: string, message: string) =>
      expectPixel(result.ctx, abs.x + 10, abs.y + y, colour, { message });
    await drawn(10, RED, 'the first');
    await drawn(30, WHITE, 'scale3d(2, 2, 0)');
    await drawn(50, WHITE, 'scale: 1 1 0');
    await drawn(70, WHITE, 'scaleZ(0)');
    await drawn(90, RED, 'not yet flat');
  },
);

metric(
  'a box turned in boxes turned that draw nothing is drawn through their projections together, in one resample',
  async (t) => {
    // each flat level was painted on a surface and that drawn through its
    // projection into the level around it, so a box three levels down was
    // resampled three times and its edges came out soft, where the same box
    // drawn once through the matrix they come to — a view transition's
    // image of it — was not (WPT's
    // css-view-transitions/new-content-flat-transform-ancestor)
    const { result, node } = await render(
      PAGE +
        '<style>body{perspective:1000px} .o{width:100px;height:100px;' +
        'transform:rotateY(60deg);perspective:1000px}' +
        '.b{width:100px;height:100px;background:#0000ff;' +
        'transform:rotateY(60deg)}</style>' +
        '<div class="o"><div class="o"><div class="b"></div></div></div>',
    );
    await act();
    const el = view(node) as unknown as {
      _sprites: { clear(): void } | null;
      _invalidate(stale: number): void;
    };
    const make = t.mock.method(SpriteStore.prototype, 'make');
    el._sprites?.clear();
    el._invalidate(0);
    await act();
    assert.strictEqual(make.mock.callCount(), 1, 'the box alone, once');
    const data = await pixelsIn(result.ctx, {
      x: 0,
      y: 50,
      width: 200,
      height: 1,
    });
    let blue = 0;
    for (let k = 0; k < data.length; k += 4) {
      if (data[k] === 0 && data[k + 1] === 0 && data[k + 2] === 255) blue += 1;
    }
    assert.ok(blue > 10, `and drawn: ${blue}`);
  },
);

test('what preserve-3d holds is turned through its parent in space, not flattened into its plane', async () => {
  // two quarter-eighth turns about the top add to a quarter of a turn about
  // x where the parent preserves 3D: the child is 100 / √2 tall, where
  // flattened into a plane already shortened it would be cos² of one
  const page = (style: string) =>
    '<style>body{margin:0}div{transform:rotateX(22.5deg);' +
    'transform-origin:top}</style>' +
    `<div style="${style}"><div id="c" ` +
    'style="height:141.421356px;width:100px"></div></div>';
  const height = async (style: string) => {
    const { node } = await render(page(style));
    const el = view(node);
    return el.elementRect(findById(el.document, 'c')!)!.height;
  };
  assert.ok(
    Math.abs((await height('transform-style:preserve-3d')) - 100) < 0.01,
    'turned by 45 degrees',
  );
  const flat = Math.cos(Math.PI / 8) ** 2 * 141.421356;
  assert.ok(Math.abs((await height('')) - flat) < 0.01, 'flattened');
  // and a grouping property flattens it all the same (CSS Transforms 2, 4)
  for (const grouping of ['opacity:0.9', 'backdrop-filter:invert(0)']) {
    const is = await height(`transform-style:preserve-3d;${grouping}`);
    assert.ok(Math.abs(is - flat) < 0.01, `${grouping} flattens`);
  }
});

test('a transformed box reads in single precision, so turns that undo each other in 3D come back to its size', async () => {
  // Chromium maps a quad in float, and a turn of -45 degrees about y with
  // one of 45 inside it comes to 200 wide wherever it stands, and to 100
  // flattened through a box between them, where in double each is a hair
  // over or under (3d-rendering-context-behavior)
  const pair = (id: string, child: string, between = false) =>
    '<div class="p">' +
    (between ? '<div>' : '') +
    `<div id="${id}" class="c" style="${child}"></div>` +
    (between ? '</div>' : '') +
    '</div>';
  const { node } = await render(
    '<style>div{width:200px;height:200px}' +
      '.p{transform:rotateY(-45deg);transform-style:preserve-3d}' +
      '.c{transform:rotateY(45deg)}</style>' +
      pair('a', '') +
      pair('b', 'position:absolute') +
      pair('c', 'position:fixed') +
      pair('d', '', true) +
      pair('e', 'position:absolute', true) +
      pair('f', 'position:fixed', true),
  );
  const el = view(node);
  for (const [id, width] of [
    ['a', 200],
    ['b', 200],
    ['c', 200],
    ['d', 100],
    ['e', 100],
    ['f', 100],
  ] as const) {
    const r = el.elementRect(findById(el.document, id)!)!;
    assert.strictEqual(r.width, width, id);
    for (const v of [r.x, r.y, r.width, r.height])
      assert.strictEqual(v, Math.fround(v), `${id} in single precision`);
  }
});

metric(
  'a box flattened by a grouping property hands on no perspective, a view transition name among them',
  async () => {
    // a child pushed back is seen smaller in its grandparent's perspective
    // where its parent preserves 3D, and as it is in the parent's plane
    // where a grouping property flattens the parent, which has no
    // perspective of its own (WPT's view-transition-name-is-grouping)
    const at = async (style: string) => {
      const { result, node } = await render(
        PAGE +
          '<style>body{perspective:1000px;perspective-origin:0 0}</style>' +
          '<div style="width:100px;height:100px;background:#ff0000;' +
          `transform-style:preserve-3d;${style}"><div style="width:100px;` +
          'height:100px;background:#0000ff;transform:translateZ(-500px)">' +
          '</div></div>',
      );
      await act();
      const { abs } = view(node) as unknown as {
        abs: { x: number; y: number };
      };
      return { result, abs };
    };
    for (const [style, colour, message] of [
      ['', RED, 'in perspective, a third smaller'],
      ['opacity:0.999', BLUE, 'opacity flattens'],
      ['view-transition-name:a', BLUE, 'a name flattens'],
    ] as const) {
      const { result, abs } = await at(style);
      await expectPixel(result.ctx, abs.x + 90, abs.y + 90, colour, {
        message,
      });
      cleanup();
    }
  },
);

metric(
  'a box a 3D rendering context sorts is cut by the overflow clips of the boxes it is in, the root’s among them',
  async () => {
    // `overflow: clip` is no grouping property, so the root still sorts
    // what it holds, and paints it past the root's own clip: cut where the
    // root's plane draws it, here a bevelled one (WPT's
    // corner-shape-bevel-overflow-composite)
    const { result, node } = await render(
      PAGE +
        '<div style="width:40px;height:40px;overflow:clip;' +
        'transform:translate3d(10px,10px,10px);transform-style:preserve-3d">' +
        '<div style="width:80px;height:80px;background:#0000ff;' +
        'transform:translate3d(10px,10px,10px)"></div></div>',
    );
    await act();
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    await expectPixel(result.ctx, abs.x + 30, abs.y + 30, BLUE, {
      message: 'inside the clip',
    });
    await expectPixel(result.ctx, abs.x + 70, abs.y + 70, WHITE, {
      message: 'past the root’s clip',
    });
  },
);

metric(
  'a 3D rendering context paints what it holds furthest first',
  async () => {
    // the red box is later in the document and further from the viewer, and
    // a parent turned over is behind a child moved toward it in its own
    // space; a box in the parent's plane hides its back where the parent is
    // seen from behind
    const { result, node } = await render(
      PAGE +
        '<style>.s{width:40px;height:40px}</style>' +
        '<div style="transform-style:preserve-3d">' +
        '<div class="s" style="background:#0000ff;transform:translateZ(10px)">' +
        '</div><div class="s" style="background:#ff0000;' +
        'transform:translateZ(-10px) translateY(-40px)"></div></div>' +
        '<div class="s" style="transform-style:preserve-3d;' +
        'transform:rotateX(180deg);background:#0000ff">' +
        '<div class="s" style="background:#ff0000;transform:translateZ(10px)">' +
        '</div></div>' +
        '<div class="s" style="transform-style:preserve-3d;' +
        'transform:rotateX(180deg);background:#0000ff">' +
        '<div class="s" style="background:#ff0000;' +
        'backface-visibility:hidden"></div></div>',
    );
    await act();
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    await expectPixel(result.ctx, abs.x + 20, abs.y + 20, BLUE, {
      message: 'nearer, though earlier',
    });
    await expectPixel(result.ctx, abs.x + 20, abs.y + 100, BLUE, {
      message: 'the parent, over a child turned behind it',
    });
    await expectPixel(result.ctx, abs.x + 20, abs.y + 140, BLUE, {
      message: 'a back that is hidden',
    });
  },
);

metric(
  'planes of a 3D rendering context that cross are split where they do, three that go round are each over the next, and two in one plane keep their order',
  async () => {
    // WPT's css-transform-3d-transform-style, ttwf-css-3d-polygon-cycle and
    // transform3d-sorting-006
    const { result, node } = await render(
      PAGE +
        '<style>.s{width:100px;height:40px}.a{position:absolute}' +
        '.c{position:relative;height:60px;transform-style:preserve-3d}' +
        '</style>' +
        // blue turned toward the viewer on the right, red on the left
        '<div class="c"><div class="s a" style="background:#0000ff;' +
        'transform:rotateY(-60deg)"></div><div class="s a" style="' +
        'background:#ff0000;transform:rotateY(60deg)"></div></div>' +
        // red over green over blue over red, none of which cross
        '<div class="c" style="height:120px">' +
        '<div class="a" style="background:#ff0000;width:100px;height:20px;' +
        'transform:rotateY(20deg)"></div>' +
        '<div class="a" style="background:#00ff00;width:20px;height:100px;' +
        'transform:rotateX(20deg)"></div>' +
        '<div class="a" style="background:#0000ff;width:20px;height:100px;' +
        'transform:rotate(45deg) translate(25px,-25px) rotateX(-20deg)">' +
        '</div></div>' +
        // the first of two in one turned plane has its middle nearer
        '<div class="c" style="transform:rotateY(-30deg);width:100px">' +
        '<div class="s a" style="background:#ff0000;left:0;width:200px;' +
        'transform:translateZ(5px)"></div><div class="s a" style="' +
        'background:#0000ff;transform:translateZ(5px)"></div></div>',
    );
    await act();
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    const at = (x: number, y: number, colour: string, message: string) =>
      expectPixel(result.ctx, abs.x + x, abs.y + y, colour, { message });
    await at(35, 20, RED, 'the left of two that cross');
    await at(65, 20, BLUE, 'the right');
    await at(10, 70, RED, 'red over green');
    await at(12, 140, '#00ff00', 'green over blue');
    await at(74, 76, BLUE, 'blue over red');
    await at(30, 200, BLUE, 'the later of two in one plane');
  },
);

test('paintOrder leaves an order that is right alone, and sorts and cuts what is not', () => {
  // a rectangle of the screen in the plane z = p·x + q·y + r
  const plane = (
    [x0, x1]: [number, number],
    [y0, y1]: [number, number],
    p: number,
    r: number,
    q = 0,
  ): Plane => {
    const corners = (
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ] as const
    ).map(([x, y]): Corner => [x, y, p * x + q * y + r, 1]);
    return { corners, reach: corners };
  };
  const all: [number, number] = [0, 100];
  const flat = (z: number) => plane(all, all, 0, z);
  assert.equal(paintOrder([flat(0), flat(1)], [0, 1]), null);
  assert.equal(paintOrder([flat(0), flat(0)], [0, 1]), null);
  // apart on the screen, whichever is nearer
  assert.equal(
    paintOrder([plane([0, 50], all, 0, 9), plane([60, 90], all, 0, 1)], [0, 1]),
    null,
  );
  const names = (order: ReturnType<typeof paintOrder>) =>
    order!.map(({ index, parts }) => (parts ? `${index}/` : `${index}`));
  assert.deepEqual(names(paintOrder([flat(1), flat(0)], [0, 1])), ['1', '0']);
  assert.deepEqual(names(paintOrder([flat(0), flat(0)], [1, 0])), ['0', '1']);
  // one that draws nothing goes first and cuts nothing
  assert.deepEqual(names(paintOrder([flat(1), null, flat(0)], [0, 1, 2])), [
    '1',
    '2',
    '0',
  ]);
  // two that cross down the middle: one whole, the other either side of it
  const crossed = paintOrder([flat(0), plane(all, all, 1, -50)], [0, 1])!;
  assert.deepEqual(names(crossed), ['1/', '0', '1/']);
  const across = (i: number) =>
    crossed[i].parts!.flat().map(([x]) => Math.round(x));
  assert.deepEqual([Math.min(...across(0)), Math.max(...across(0))], [0, 51]);
  assert.deepEqual([Math.min(...across(2)), Math.max(...across(2))], [50, 100]);
  // cut by the plane of a box that it is nowhere over: put back together
  const beside = paintOrder(
    [
      plane([0, 40], [0, 40], 0, 0),
      plane([0, 40], [0, 40], 1, -20),
      plane([60, 90], [0, 40], 0, -10, 0.5),
    ],
    [0, 1, 2],
  )!;
  assert.deepEqual(
    beside.filter(({ index }) => index === 2),
    [{ index: 2, parts: null }],
  );
  // seen from beside, and behind the eye
  const edge: Corner[] = [
    [0, 0, 0, 1],
    [0, 0, 50, 1],
    [0, 50, 50, 1],
  ];
  const behind = flat(5).corners.map(([x, y, z]): Corner => [x, y, z, -1]);
  assert.equal(
    paintOrder(
      [
        flat(0),
        { corners: edge, reach: edge },
        { corners: behind, reach: behind },
      ],
      [2, 1, 0],
    ),
    null,
  );
});

test('in a 3D rendering context what is nearer the viewer at a point is under it, and a back that is hidden is not', async () => {
  // CSS Transforms 2, 5 and 7: a child pushed behind its preserve-3d
  // parent's plane is under the parent's own box there, whatever its
  // layer, and one turned away with `backface-visibility: hidden` is no
  // target, though what it holds is (WPT's css-transforms
  // hittest-preserve-3d and preserve3d-backface-hit-test-1 and -2)
  const { node } = await render(
    PAGE +
      '<div id="p" style="width:300px;height:300px;background:#0000ff;' +
      'transform-style:preserve-3d">' +
      '<div id="a" style="width:200px;height:100px;background:#ff0000;' +
      'transform:translateZ(-10px)"></div>' +
      '<div id="b" style="width:200px;height:100px;background:#00ff00;' +
      'transform:translateZ(10px)"></div></div>' +
      '<div style="position:absolute;left:0;top:300px;perspective:600px;' +
      'width:200px;height:200px">' +
      '<div style="width:100%;height:100%;transform-style:preserve-3d;' +
      'transform:rotateY(-180deg)">' +
      '<div id="front" style="position:absolute;width:100%;height:100%;' +
      'backface-visibility:hidden;transform:rotateY(180deg)"></div>' +
      '<div id="back" style="position:absolute;width:100%;height:100%;' +
      'backface-visibility:hidden"></div></div></div>',
  );
  await act();
  const el = view(node);
  const id = (name: string) => findById(el.document, name);
  assert.strictEqual(el.elementAtPoint(50, 50), id('p'), 'behind the plane');
  assert.strictEqual(el.elementAtPoint(50, 150), id('b'), 'before it');
  assert.strictEqual(el.elementAtPoint(50, 250), id('p'), 'the plane alone');
  assert.strictEqual(
    el.elementAtPoint(100, 400),
    id('front'),
    'the back turned away is no target',
  );
});

metric(
  'an image a box scales up is sampled to its edge, with no rim of what is past it',
  async () => {
    // a scale and a move are drawn as the surface at its scaled size, which
    // the context samples clamped to its edge, as a browser samples a layer
    // it scales; drawn through the matrix, the outer pixels were blended
    // with the transparency past the surface (WPT's css-transforms
    // transform3d-image-scale-001)
    const { result, el } = await renderWithBytes(
      PAGE +
        '<img id="i" src="g.png" style="display:block;width:20px;' +
        'height:20px;transform:scale3d(2, 2, 2);transform-origin:0 0">',
      { 'g.png': solidPng(20, 20, [0, 0, 255]) },
    );
    await waitFor(() => expectPixel(result.ctx, 20, 20, BLUE), {
      timeout: 5000,
    });
    const { abs } = el as unknown as DrawnNode;
    for (const [x, y] of [
      [0, 0],
      [39, 0],
      [0, 39],
      [39, 39],
      [20, 0],
      [0, 20],
    ]) {
      assert.deepStrictEqual(
        await pixelAt(result.ctx, abs.x + x, abs.y + y),
        [0, 0, 255],
        `(${x}, ${y}) is the image's own`,
      );
    }
    assert.deepStrictEqual(
      await pixelAt(result.ctx, abs.x + 40, abs.y + 20),
      [255, 255, 255],
      'and past it nothing',
    );
  },
);

metric(
  'a box that preserves 3D and shows the back it hides draws what it holds, and nothing of its own',
  async () => {
    // CSS Transforms 2, 7: what a preserve-3d box holds is in its context,
    // each with a back of its own, so only the box's own painting is
    // turned away, as Chrome has it (WPT's css-transforms
    // composited-under-rotateY-180deg-preserve-3d)
    const { result } = await render(
      PAGE +
        '<div style="transform:rotateY(180deg);width:100px;height:100px;' +
        'background:#ff0000;backface-visibility:hidden;' +
        'transform-style:preserve-3d">' +
        '<div style="width:50px;height:100px;background:#0000ff"></div>' +
        '</div>',
    );
    await act();
    // the child, mirrored to the right half; the box's red nowhere
    await expectPixel(result.ctx, 75, 50, BLUE, { message: 'what it holds' });
    await expectPixel(result.ctx, 25, 50, WHITE, { message: 'not its own' });
  },
);
