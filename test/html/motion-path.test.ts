// <Html> — motion paths: `offset-path` and the properties with it place a
// box on a path, as one of its transforms, between `scale` and `transform`
// (CSS Motion Path 1, 4), and the box is drawn and found where that puts it.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { act, cleanup, expectPixel } from 'react-x11/test';
import {
  offsetMatrix,
  pathLength,
  pathSubpaths,
  pointAlong,
} from '../../src/html/css/motion.js';
import type { Motion, MotionFrame } from '../../src/html/css/motion.js';
import { addPassive, mixPassive } from '../../src/html/css/passive-mix.js';
import { interpolateField } from '../../src/html/css/interpolate.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { preloadHtmlScripts } from '../../src/html/index.js';
import {
  FONTS,
  findById,
  render,
  render2x,
  scriptedPage,
  view,
} from './harness.js';

afterEach(cleanup);

const near = (a: readonly number[], b: readonly number[], by = 1e-6) =>
  a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < by);

const PAGE = '<style>html{background:#ffffff}body{margin:0}</style>';
const GREEN = '#008000';
const WHITE = '#ffffff';

const frame = (
  width: number,
  height: number,
  origin: [number, number],
): MotionFrame => ({
  width,
  height,
  origin,
  ref: { x: 0, y: 0, w: 800, h: 600 },
  radii: [0, 0, 0, 0],
  radiiY: null,
  scale: 1,
});

const onPath = (d: string, distance: Motion['distance']): Motion => ({
  path: { kind: 'path', segments: pathSubpaths(d, 1)! },
  box: 'border-box',
  distance,
  position: 'normal',
  anchor: 'auto',
  rotate: { auto: true, angle: 0 },
});

test('a distance along a path is taken round a closed one and held to an open one', () => {
  // WPT's offset-distance-00x: 600 round, 200 across then 150 down
  const loop = pathSubpaths('m 0 0 h 200 v 150 z', 1)!;
  assert.strictEqual(pathLength(loop), 600);
  const at = (motion: Motion) => offsetMatrix(motion, frame(100, 40, [0, 0]));
  // 20%, 120% and -280% of a loop are all 120 along it
  for (const d of [{ pct: 20 }, { pct: 120 }, { pct: -280 }]) {
    assert.ok(
      near(at(onPath('m 0 0 h 200 v 150 z', d)), [1, 0, 0, 1, 120, 0]),
      JSON.stringify(d),
    );
  }
  // an open path stops at its ends, turned the way its last piece goes
  assert.ok(
    near(at(onPath('m -80 0 h 200', { pct: 120 })), [1, 0, 0, 1, 120, 0]),
  );
  assert.ok(
    near(
      at(onPath('m 120 0 h 200 v 150', { pct: -280 })),
      [1, 0, 0, 1, 120, 0],
    ),
  );
  // and one of no length holds the box at its start
  assert.ok(
    near(at(onPath('m 120 0 h 0 v 0 z', { pct: 20 })), [1, 0, 0, 1, 120, 0]),
  );
});

test('a curve is followed along its length, turned the way it goes', () => {
  // a quarter of a circle, from the right going down: halfway round is at
  // 45 degrees, going down and left
  const arc = pathSubpaths('M 100 0 A 100 100 0 0 1 0 100', 1)!;
  assert.ok(Math.abs(pathLength(arc) - (Math.PI * 100) / 2) < 0.05);
  const half = pointAlong(arc, pathLength(arc) / 2);
  const r = 100 * Math.SQRT1_2;
  assert.ok(near([half.x, half.y], [r, r], 0.05), JSON.stringify(half));
  assert.ok(Math.abs(half.angle - 135) < 0.1, String(half.angle));
});

test('the anchor point goes on the path, and the box turns about it', () => {
  // WPT's offset-path-string-001: down a path 120px, turned a quarter
  // about its top left; and about its centre, where the anchor is
  const down = onPath('m 0 0 v 200', 120);
  assert.ok(
    near(offsetMatrix(down, frame(300, 200, [0, 0])), [0, 1, -1, 0, 0, 120]),
  );
  // with the origin at the centre, the centre goes to (0, 120), from it
  assert.ok(
    near(
      offsetMatrix(down, frame(300, 200, [150, 100])),
      [0, 1, -1, 0, -150, 20],
    ),
  );
  // an anchor of its own: its top left goes on the path, turned about the
  // origin's coordinates as before
  const anchored: Motion = { ...down, anchor: [0, 0] };
  const m = offsetMatrix(anchored, frame(300, 200, [150, 100]));
  // the top left (-150, -100 from the origin) lands on (0, 120)
  assert.ok(
    near(
      [
        m[0] * -150 + m[2] * -100 + m[4] + 150,
        m[1] * -150 + m[3] * -100 + m[5] + 100,
      ],
      [0, 120],
    ),
  );
});

test('a box is drawn and measured where its path puts it', async () => {
  // a 20px square 50px along a line across from where it is, and one on a
  // circle laid down in its containing block, a quarter round from its
  // rightmost point, which is its bottom
  const { result, node } = await render(
    PAGE +
      '<div style="position:relative;width:200px;height:200px">' +
      '<div id="a" style="width:20px;height:20px;background:#008000;' +
      "transform-origin:0 0;offset-path:path('m 0 0 h 100');" +
      'offset-distance:50px"></div>' +
      '<div id="b" style="position:absolute;top:0;left:0;width:20px;' +
      'height:20px;background:#008000;offset-path:circle(80px at 100px 100px);' +
      'offset-distance:25%;offset-rotate:0deg"></div></div>',
  );
  const el = view(node);
  const rect = (id: string) => el.elementRect(findById(el.document, id)!);
  assert.deepStrictEqual(rect('a'), { x: 50, y: 0, width: 20, height: 20 });
  const b = rect('b')!;
  assert.ok(
    near([b.x, b.y, b.width, b.height], [90, 170, 20, 20], 1e-6),
    JSON.stringify(b),
  );
  await expectPixel(result.ctx, 60, 10, GREEN);
  await expectPixel(result.ctx, 5, 10, WHITE);
  await expectPixel(result.ctx, 100, 180, GREEN);
});

test('a ray goes from where the box is, and turns it the way it goes', async () => {
  // WPT's offset-path-ray-001's shape: from the box's own corner, down and
  // to the right at 135 degrees, 20px — turned an eighth about its corner
  const { node } = await render(
    PAGE +
      '<div id="r" style="position:absolute;left:100px;top:50px;width:40px;' +
      'height:40px;transform-origin:0 0;offset-path:ray(180deg closest-side);' +
      'offset-position:auto;offset-distance:30px"></div>',
  );
  const el = view(node);
  // a ray down turns the box a quarter, its corner 30px below where it was
  assert.deepStrictEqual(el.elementRect(findById(el.document, 'r')!), {
    x: 60,
    y: 80,
    width: 40,
    height: 40,
  });
});

test('a path is laid down in CSS pixels on a display of two device ones', async () => {
  const { node } = await render2x(
    PAGE +
      '<div id="a" style="width:20px;height:20px;background:#008000;' +
      "transform-origin:0 0;offset-path:path('m 0 0 h 100');" +
      'offset-distance:50%"></div>',
  );
  const el = view(node);
  assert.deepStrictEqual(el.elementRect(findById(el.document, 'a')!), {
    x: 50,
    y: 0,
    width: 20,
    height: 20,
  });
});

test('the offset properties run an entry of the passive record at a time', () => {
  // a distance, an angle, and a position each run as their types, in the
  // computed form the record keeps (CSS Motion Path 1, 3)
  const mixed = mixPassive(
    {
      'offset-distance': '-30px',
      'offset-rotate': 'auto 10deg',
      'offset-anchor': '220px 240px',
      'transform-style': 'flat',
    },
    {
      'offset-distance': 'calc(100% + 50px)',
      'offset-rotate': 'auto 90deg',
      'offset-anchor': '300px 400px',
      'transform-style': 'flat',
    },
    -1,
  );
  assert.deepStrictEqual(mixed, {
    'offset-distance': 'calc(-100% - 110px)',
    'offset-rotate': 'auto -70deg',
    'offset-anchor': '140px 80px',
    'transform-style': 'flat',
  });
  // an entry missing is its initial value
  assert.deepStrictEqual(mixPassive({}, { 'offset-distance': '20px' }, 0.3), {
    'offset-distance': '6px',
  });
  // and one that does not run makes the record go over as a whole
  assert.strictEqual(
    mixPassive({ 'offset-rotate': 'auto' }, { 'offset-rotate': '90deg' }, 0.5),
    undefined,
  );
  assert.strictEqual(
    mixPassive(
      { 'transform-style': 'flat' },
      {
        'transform-style': 'preserve-3d',
      },
      0.5,
    ),
    undefined,
  );
  // what adds is the entry the animation runs, the rest as it is
  assert.deepStrictEqual(
    addPassive(
      { 'offset-anchor': '40px 60px', 'offset-distance': '10px' },
      { 'offset-anchor': '60px 40px', 'offset-distance': '10px' },
      'offset-anchor',
    ),
    { 'offset-anchor': '100px 100px', 'offset-distance': '10px' },
  );
});

test('offset-path runs as the kind of path it is', () => {
  // WPT's offset-path-interpolation-001 to -009: what runs is the passive
  // record, its path entry by the kind of path both ends are
  const at = (a: string, b: string, q: number) =>
    (
      interpolateField(
        'passive',
        { 'offset-path': a },
        { 'offset-path': b },
        q,
      ) as Record<string, string> | undefined
    )?.['offset-path'];
  // two rays of one size by their angles, and where they start
  assert.strictEqual(
    at(
      'ray(-10deg farthest-corner at 0% 0px)',
      'ray(-50deg farthest-corner at 100% 100px)',
      0.125,
    ),
    'ray(-15deg farthest-corner at 12.5% 12.5px)',
  );
  assert.strictEqual(
    at('ray(10deg sides contain)', 'ray(50deg sides contain)', -1),
    'ray(-30deg sides contain)',
  );
  // and not of sizes, or containing, apart
  assert.strictEqual(
    at('ray(200deg farthest-side)', 'ray(300deg sides)', 0.5),
    undefined,
  );
  assert.strictEqual(
    at('ray(200deg sides contain)', 'ray(300deg sides)', 0.5),
    undefined,
  );
  // two paths of alike commands by their numbers, each made absolute, an
  // arc's flags read as one where they come to more than nothing
  assert.strictEqual(
    at('path("m 10 20 h 30 v 60")', 'path("M 130 140 H 120 V 160")', 0.125),
    'path("M 25 35 H 50 V 90")',
  );
  assert.strictEqual(
    at(
      'path("m 10 20 a 10 20 30 1 0 40 50")',
      'path("M 18 12 A 50 100 70 0 1 90 110")',
      -1,
    ),
    'path("M 2 28 A -30 -60 -10 1 0 10 30")',
  );
  assert.strictEqual(
    at('path("M 10 20 z l 40 60")', 'path("M 30 40 z l 60 80")', 0.5),
    'path("M 20 30 Z L 70 100")',
  );
  // and not where the commands differ
  assert.strictEqual(
    at('path("M 10 0 H 11")', 'path("M 20 0 V 2")', 0.5),
    undefined,
  );
  assert.strictEqual(
    at('path("M 0 0 H 1 H 2")', 'path("M 0 0 H 3")', 0.5),
    undefined,
  );
  // two basic shapes as clip-path runs them, written as a computed one is
  assert.strictEqual(at('circle(10px)', 'circle(20px)', 0.3), 'circle(13px)');
  assert.strictEqual(
    at('ellipse(10% 10% at 50% 50%)', 'ellipse(40% 50% at 25% 25%)', 0.3),
    'ellipse(19% 22% at 42.5% 42.5%)',
  );
  assert.strictEqual(
    at(
      'shape(from 0px 0px, line to 10px 10px) view-box',
      'shape(from 10px 10px, line to 20px 20px) view-box',
      0.5,
    ),
    'shape(from 5px 5px, line to 15px 15px) view-box',
  );
  // in one box alone, and a shape never runs to a ray or a path
  assert.strictEqual(
    at('circle(10px)', 'circle(30px) content-box', 0.5),
    undefined,
  );
  assert.strictEqual(at('circle(10px)', 'inset(20px)', 0.5), undefined);
  assert.strictEqual(at('ray(0deg)', 'circle(10px)', 0.5), undefined);
  // a ray adds its angle onto one of its size beneath it, and any other
  // replaces it (offset-path-composition)
  assert.deepStrictEqual(
    addPassive(
      { 'offset-path': 'ray(20deg sides)' },
      { 'offset-path': 'ray(10deg sides)' },
      'offset-path',
    ),
    { 'offset-path': 'ray(30deg sides)' },
  );
  assert.strictEqual(
    addPassive(
      { 'offset-path': 'ray(20deg closest-corner contain)' },
      { 'offset-path': 'ray(10deg closest-corner)' },
      'offset-path',
    ),
    undefined,
  );
});

test('a box an animation of offset-path runs is drawn on the path it comes to', async () => {
  // WPT's offset-path-path-interpolation-001: halfway from a path down and
  // to the right to one up and to the right is one straight across
  const { node } = await render(
    PAGE +
      '<style>@keyframes run{from{offset-path:path("m 100 100 l 100 100")}' +
      'to{offset-path:path("m 100 200 l 100 -100")}}</style>' +
      '<div id="a" style="position:absolute;left:0;top:0;width:40px;' +
      'height:20px;transform-origin:0 0;' +
      'animation:run 10s -5s paused linear"></div>',
  );
  const el = view(node);
  const rect = el.elementRect(findById(el.document, 'a')!)!;
  assert.ok(
    near([rect.x, rect.y, rect.width, rect.height], [100, 150, 40, 20], 1e-6),
    JSON.stringify(rect),
  );
});

test('a shape of a drawing goes along the path a url() names, and goes with it as it changes', async () => {
  // WPT's css/motion/offset-path-url-012
  const { result, node } = await render(
    PAGE +
      '<style>rect{offset-path:url(#p);offset-distance:50%;' +
      'offset-rotate:0deg;offset-anchor:0 0}</style>' +
      '<svg width="200" height="100" style="display:block">' +
      '<path id="p" d="M0,0h100"/>' +
      '<rect width="40" height="40" fill="#008000"/></svg>' +
      '<div id="d" style="width:20px;height:20px;offset-path:url(#p);' +
      'offset-distance:100%;offset-rotate:0deg;offset-anchor:0 0"></div>',
  );
  const el = view(node);
  await expectPixel(result.ctx, 70, 20, GREEN);
  await expectPixel(result.ctx, 20, 20, WHITE);
  assert.strictEqual(el.elementRect(findById(el.document, 'd')!)!.x, 100);
  const path = findById(el.document, 'p')!;
  await act(() => {
    path.attribs.d = 'M0,0h200';
    el.touchDocument([
      { type: 'attributes', target: path, attributeName: 'd', oldValue: '' },
    ]);
  });
  await expectPixel(result.ctx, 110, 20, GREEN);
  await expectPixel(result.ctx, 70, 20, WHITE);
  assert.strictEqual(el.elementRect(findById(el.document, 'd')!)!.x, 200);
});

test(
  'a rectangle read straight after a script seeks its animation is where the animation puts it',
  { skip: !SCRIPTS_CONTAINED || !FONTS },
  async () => {
    await preloadHtmlScripts();
    const { until } = await scriptedPage(
      '<div id="t" style="width:20px;height:20px"></div><script>' +
        'addEventListener("load", () => {' +
        '  const a = t.animate({ translate: ["0px", "100px"] }, 1000);' +
        '  a.pause(); const at = [];' +
        '  for (const time of [0, 500, 250]) { a.currentTime = time;' +
        '    at.push(t.getBoundingClientRect().x); }' +
        '  a.cancel(); at.push(t.getBoundingClientRect().x);' +
        '  console.log("at " + at); });</script>',
    );
    assert.strictEqual(await until('at'), '0,50,25,0');
  },
);
