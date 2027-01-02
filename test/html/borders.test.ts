// <Html> — borders, radii, outlines, border images and box shadows.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { cleanup, expectPixel, renderX11, screen } from 'react-x11/test';
import { isTransparent, parseColor } from '../../src/html/css/values.js';
import {
  NO_BORDER_IMAGE,
  drawnShadows,
  parseBorderShape,
} from '../../src/html/css/style.js';
import { borderShapeText } from '../../src/html/computed.js';
import type {
  BorderImage,
  BorderShape,
  ComputedStyle,
} from '../../src/html/css/style.js';
import { SurfaceCache } from '../../src/html/surfaces.js';
import {
  halfCorner,
  oppositeScale,
  shapeAtHalfCorner,
} from '../../src/html/css/corner-shape.js';
import { interpolateField } from '../../src/html/css/interpolate.js';
import { roundedSubpath } from '../../src/html/css/motion.js';
import {
  dashPolygons,
  parseBasicShape,
  pathPolygons,
  shapePolygons,
} from '../../src/html/css/basic-shape.js';
import type { HtmlViewNode } from '../../src/html/index.js';
import {
  boxOf,
  fillsIn,
  fillsOf,
  findById,
  h,
  metric,
  pathsOf,
  pixelsIn,
  pixelsPng,
  render,
  render2x,
  renderWithBytes,
  snapshot,
  view,
  windingAt,
} from './harness.js';
import type { Fill, LaidBox, PaintOp, PathFill } from './harness.js';

afterEach(cleanup);

metric(
  "a border with no colour of its own follows the element's ink",
  async () => {
    // `border-bottom: 2px solid` then `color: red` in the same rule: the
    // border is currentColor, resolved when it is painted — not frozen to the
    // colour the cascade happened to hold mid-rule.
    const { node } = await render(
      '<style>p{border-bottom:2px solid;color:#ff0000;margin:0}</style><p>x</p>',
    );
    const el = view(node);
    // The recorder has no window for ntk's glyph path to draw through, so the
    // ink is stubbed out — the border fills are what this test is about.
    const tree = (el as unknown as { _tree: unknown })._tree as {
      root: {
        children: unknown[];
        lines: { texts: { layout: { draw(): void } }[] }[] | null;
      };
    };
    const stub = (box: typeof tree.root): void => {
      for (const line of box.lines ?? []) {
        for (const text of line.texts) text.layout.draw = () => {};
      }
      for (const child of box.children) stub(child as typeof tree.root);
    };
    stub(tree.root);
    const { paintDocument } = await import('../../src/html/paint.js');
    const fills: unknown[] = [];
    let fillStyle: unknown = null;
    paintDocument(
      {
        set fillStyle(v: unknown) {
          fillStyle = v;
        },
        get fillStyle() {
          return fillStyle;
        },
        save() {},
        restore() {},
        fillRect() {
          fills.push(fillStyle);
        },
      } as never,
      (el as unknown as { _tree: never })._tree,
      {
        originX: 0,
        originY: 0,
        damage: null,
        selection: null,
        selectionColor: null,
        imageFor: () => null,
      },
    );
    assert.ok(
      fills.includes('#ff0000'),
      `the border painted in the element's colour`,
    );
  },
);

test('a border style alone draws a medium border, and a negative width is dropped', async () => {
  const { node } = await render(
    '<div id="alone" style="border-style:solid">a</div>' +
      '<div id="negative" style="border:1px solid;border-width:-2px">b</div>' +
      '<div id="zeros" style="border:solid;border-top-width:-0;' +
      'border-right-width:+0;border-bottom-width:0.0">c</div>',
  );
  type Edges = LaidBox & {
    borderTop: number;
    borderRight: number;
    borderBottom: number;
    borderLeft: number;
  };
  const el = view(node);
  const alone = boxOf(el, 'alone') as Edges;
  assert.deepStrictEqual(
    [alone.borderTop, alone.borderRight, alone.borderBottom, alone.borderLeft],
    [3, 3, 3, 3],
    'medium, as CSS starts every border',
  );
  const negative = boxOf(el, 'negative') as Edges;
  assert.strictEqual(negative.borderTop, 1, 'the width before it stands');
  const zeros = boxOf(el, 'zeros') as Edges;
  assert.deepStrictEqual(
    [zeros.borderTop, zeros.borderRight, zeros.borderBottom, zeros.borderLeft],
    [0, 0, 0, 3],
    '-0, +0 and 0.0 are zeros',
  );
});

test('negative or auto padding is no padding value', async () => {
  // CSS 2.1 8.4: padding is never negative and never `auto`; a declaration
  // that says so is dropped, and what came before it stands
  const { node } = await render(
    '<div id="a" style="padding:5px;padding-left:-1px">a</div>' +
      '<div id="b" style="padding:5px;padding:2px -3px">b</div>' +
      '<div id="c" style="padding:5px;padding:auto">c</div>',
  );
  const el = view(node);
  const pads = (id: string) => {
    const b = boxOf(el, id) as LaidBox & { padLeft: number; padTop: number };
    return [b.padTop, b.padLeft];
  };
  assert.deepStrictEqual(pads('a'), [5, 5]);
  assert.deepStrictEqual(pads('b'), [5, 5], 'the whole shorthand goes');
  assert.deepStrictEqual(pads('c'), [5, 5]);
});

test('a border shorthand that names a part twice is no border', async () => {
  // `<line-width> || <line-style> || <color>`, each at most once: `red
  // solid 16px red` is invalid, and the border before it stands, where the
  // second colour was taken for the first
  const { node } = await render(
    '<div id="a" style="border:1px solid #00ff00;' +
      'border:#ff0000 solid 16px #ff0000"></div>',
  );
  const a = boxOf(view(node), 'a') as unknown as {
    style: { borderTopWidth: number; borderTopColor: string };
  };
  assert.strictEqual(a.style.borderTopWidth, 1);
  assert.strictEqual(a.style.borderTopColor, '#00ff00');
});

test('a shadow down a box far off the window is cut to what the paint reaches', async () => {
  // Its outline goes to the server in 16.16 fixed point, and a shadow cast
  // down a box tens of thousands of pixels tall, scrolled far, threw from
  // the paint. Cut where the blur cannot reach what is painted, as a
  // background is.
  const { node } = await render(
    '<style>body{margin:0}</style><div style="position:relative;' +
      'top:-40000px;height:50000px;margin:10px;border-radius:12px;' +
      'box-shadow:0 8px 30px #0006, inset 0 0 12px #ff0000"></div>',
  );
  const fills = await fillsOf(view(node));
  const shadows = fills.filter((f) => f.shadow);
  assert.strictEqual(shadows.length, 2, 'the outer shadow and the inset');
  for (const f of fills) {
    for (const v of [f.x, f.y, f.x + f.w, f.y + f.h]) {
      assert.ok(Math.abs(v) < 32768, `${f.x},${f.y} ${f.w}x${f.h}`);
    }
  }
});

test('a rounded shadow cut to what the paint reaches keeps its shape', async () => {
  // A shadow is cut, as a background is, to what the paint reaches and as
  // far again as its blur, and the cut was drawn with the shape's own
  // corners: a corner left on a cut edge curves into it as far as its
  // radius, which is outside what is painted while that is no more than 64
  // pixels. A circle's is more, and a strip repainted across one's curve
  // was another shape — the ring of a spread, a hard shadow under the box,
  // the box clipped out of a shadow and the hole an inset one is cast
  // round. The hole was also made from the cut padding box, so a spread
  // wider than the margin left none, and a strip repainted in the middle
  // of a box was all shadow.
  const ink = parseColor('#00ff00');
  const disc = (cx: number, cy: number, r: number) => (x: number, y: number) =>
    Math.hypot(x - cx, y - cy) < r;
  const square = (from: number, to: number) => (x: number, y: number) =>
    x > from && x < to && y > from && y < to;
  // a circle 400 across, or a square
  const circle = disc(240, 240, 200);
  const box = square(40, 440);
  /** Whether a point is clear of every curve, which the recorder bends in
   *  straight lines, and of every edge, which the snapping may move. */
  const clear = (x: number, y: number) =>
    [
      [240, 240, 200],
      [240, 240, 180],
      [240, 240, 220],
      [260, 260, 200],
      [240, 250, 220],
    ].every(([cx, cy, r]) => Math.abs(Math.hypot(x - cx, y - cy) - r) > 1) &&
    [40, 140, 340, 440].every(
      (e) => Math.abs(x - e) > 1 && Math.abs(y - e) > 1,
    );
  const ringed = (x: number, y: number) =>
    disc(240, 240, 220)(x, y) && !circle(x, y);
  const offset = (x: number, y: number) =>
    disc(260, 260, 200)(x, y) && !circle(x, y);
  // [the box's style, where the shadow shows] for a shadow with no blur:
  // the box's own colour is over what falls under it
  const hard = [
    ['border-radius:50%;box-shadow:0 0 0 20px #00ff00', ringed],
    [
      'border-radius:50%;background:#ffcc00;box-shadow:0 0 0 20px #00ff00',
      ringed,
    ],
    [
      'border-radius:50%;background:#ffcc00;box-shadow:20px 20px 0 #00ff00',
      offset,
    ],
    ['border-radius:50%;box-shadow:20px 20px 0 #00ff00', offset],
    [
      'border-radius:50%;box-shadow:inset 0 0 0 20px #00ff00',
      (x: number, y: number) => circle(x, y) && !disc(240, 240, 180)(x, y),
    ],
    [
      'border-radius:50%;box-shadow:inset 20px 20px 0 #00ff00',
      (x: number, y: number) => circle(x, y) && !disc(260, 260, 200)(x, y),
    ],
    [
      'box-shadow:inset 0 0 0 100px #00ff00',
      (x: number, y: number) => box(x, y) && !square(140, 340)(x, y),
    ],
  ] as const;
  // [the box's style, the shape whose shadow is cast, what it is clipped
  // to] for a blurred one, the shape asked as far round what is painted
  // as the blur reaches
  const blurred = [
    [
      'border-radius:50%;box-shadow:0 0 30px #00ff00',
      circle,
      (x: number, y: number) => !circle(x, y),
    ],
    [
      'border-radius:50%;background:#ffcc00;box-shadow:0 10px 30px 20px #00ff00',
      disc(240, 250, 220),
      () => true,
    ],
    [
      'border-radius:50%;box-shadow:inset 0 0 30px #00ff00',
      (x: number, y: number) => !circle(x, y),
      circle,
    ],
    [
      'box-shadow:inset 0 0 20px 100px #00ff00',
      (x: number, y: number) => !square(140, 340)(x, y),
      box,
    ],
  ] as const;
  // across the curve, by its top, its left and two of its corners, and in
  // the middle of the box
  const strips = [
    { x: 150, y: 30, width: 20, height: 20 },
    { x: 40, y: 190, width: 20, height: 20 },
    { x: 100, y: 60, width: 20, height: 20 },
    { x: 370, y: 60, width: 20, height: 20 },
    { x: 230, y: 230, width: 20, height: 20 },
  ];
  const inside = ({ rule, outlines }: PathFill, x: number, y: number) => {
    const winding = windingAt(outlines, x, y);
    return rule === 'evenodd' ? winding % 2 !== 0 : winding !== 0;
  };
  const within = (f: PathFill, x: number, y: number) =>
    f.clips.every((clip) => windingAt(clip, x, y) !== 0);
  const wrong: string[] = [];
  for (const [style, shows] of hard) {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        `<div style="margin:40px;width:400px;height:400px;${style}"></div>`,
    );
    for (const damage of strips) {
      const { fills } = await pathsOf(view(node), damage);
      for (let y = damage.y; y < damage.y + damage.height; y += 1) {
        for (let x = damage.x; x < damage.x + damage.width; x += 1) {
          const [px, py] = [x + 0.5, y + 0.5];
          if (!clear(px, py)) continue;
          // the colour of the last fill to reach the point
          let shown = false;
          for (const f of fills) {
            if (inside(f, px, py) && within(f, px, py)) shown = f.style === ink;
          }
          if (shown !== shows(px, py)) {
            wrong.push(`${style}, at ${damage.x},${damage.y}: ${x},${y}`);
          }
        }
      }
    }
  }
  for (const [style, casts, clip] of blurred) {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        `<div style="margin:40px;width:400px;height:400px;${style}"></div>`,
    );
    for (const damage of strips) {
      const { fills } = await pathsOf(view(node), damage);
      const shadow = fills.find((f) => f.shadow?.color === '#00ff00');
      assert.ok(shadow, `${style}: a shadow, at ${damage.x},${damage.y}`);
      const { x: dx, y: dy, blur } = shadow.shadow!;
      // as far round what is painted as the blur reaches, and no further
      // from the box, past which an inset one's frame is not drawn
      const reach = Math.ceil(blur * 1.5);
      const from = (at: number) => Math.max(40 - reach, at - reach);
      const to = (at: number) => Math.min(440 + reach, at + 20 + reach);
      for (let y = from(damage.y); y < to(damage.y); y += 2) {
        for (let x = from(damage.x); x < to(damage.x); x += 2) {
          const [px, py] = [x + 0.5, y + 0.5];
          if (!clear(px, py)) continue;
          const at = `${style}, at ${damage.x},${damage.y}`;
          if (inside(shadow, px - dx, py - dy) !== casts(px, py)) {
            wrong.push(`${at}: casts ${x},${y}`);
          }
          const painted =
            x >= damage.x &&
            x < damage.x + 20 &&
            y >= damage.y &&
            y < damage.y + 20;
          if (painted && within(shadow, px, py) !== clip(px, py)) {
            wrong.push(`${at}: clip ${x},${y}`);
          }
        }
      }
    }
  }
  assert.deepStrictEqual(wrong.slice(0, 4), [], `${wrong.length} wrong`);
});

test("a rounded box's border is a ring that follows its corners", async () => {
  // drawn a side at a time, its corners were square over the background's
  // rounded ones; the inside of the ring is rounded by the radius less the
  // border
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:100px;height:40px;border:2px solid #ff0000;' +
      'border-radius:8px"></div>' +
      '<div style="width:100px;height:40px;border-left:6px solid #0000ff;' +
      'border-radius:10px"></div>' +
      '<div style="width:100px;height:40px;border:2px solid #00ff00;' +
      'border-top-color:#ff00ff;border-radius:8px"></div>',
  );
  const fills = await fillsOf(view(node));
  const red = fills.find((f) => f.style === parseColor('#ff0000'));
  assert.ok(red, 'a fill in the border colour');
  assert.deepStrictEqual(
    [red.x, red.y, red.w, red.h, red.radii, red.rule],
    [0, 0, 104, 44, [8, 8, 8, 8], 'evenodd'],
  );
  assert.deepStrictEqual(red.inner, {
    x: 2,
    y: 2,
    w: 100,
    h: 40,
    radii: [6, 6, 6, 6],
  });
  // a border down one side curves into the corners it meets, the inside's
  // corners there ellipses 4px across and 10px down, and its hole is run
  // from the top left anticlockwise
  const blue = fills.find((f) => f.style === parseColor('#0000ff'));
  assert.deepStrictEqual(blue?.corners?.slice(4), [
    [4, 10],
    [4, 10],
    [10, 10],
    [10, 10],
  ]);
  // and sides of two colours are each a share of the ring: the top's across
  // the top, and the rest one fill round the other three
  const green = fills.filter((f) => f.style === parseColor('#00ff00'));
  const magenta = fills.filter((f) => f.style === parseColor('#ff00ff'));
  assert.strictEqual(green.length, 1, 'one fill for the three green sides');
  assert.strictEqual(magenta.length, 1, 'and one for the top');
  assert.deepStrictEqual(
    [green[0].x, green[0].y + green[0].h, green[0].w],
    [0, 128, 104],
  );
  assert.ok(green[0].y > 85, `from under the top: ${green[0].y}`);
  const top = magenta[0];
  assert.strictEqual(top.y, 84);
  assert.ok(
    top.h < 10 && top.x > 0 && top.x + top.w < 104,
    `the top alone, between its corners: ${top.x} ${top.w}x${top.h}`,
  );
});

/** The ink of the last fill a paint of `damage` puts on a point, in the
 *  clips it was made in; null for none. */
async function inkAt(
  node: HtmlViewNode,
  damage: { x: number; y: number; width: number; height: number },
): Promise<(x: number, y: number) => unknown> {
  const { fills } = await pathsOf(node, damage);
  return (x, y) => {
    let shown: unknown = null;
    for (const f of fills) {
      if (
        within(f.outlines, f.rule, x, y) &&
        f.clips.every((clip, i) => within(clip, f.clipRules[i], x, y))
      ) {
        shown = f.style;
      }
    }
    return shown;
  };
}

/** Whether outlines take in a point by a fill rule. */
function within(
  outlines: Parameters<typeof windingAt>[0],
  rule: string,
  x: number,
  y: number,
): boolean {
  const winding = windingAt(outlines, x, y);
  return rule === 'evenodd' ? winding % 2 !== 0 : winding !== 0;
}

test('corner-shape and its longhands give each corner a superellipse', async () => {
  const { node } = await render(
    '<style>div{width:10px;height:10px}' +
      '#a{corner-shape:bevel}' +
      '#b{corner-shape:scoop squircle}' +
      '#c{corner-shape:notch square superellipse(0.5)}' +
      '#d{corner-shape:superellipse(-infinity) round round superellipse(infinity)}' +
      '#e{corner-shape:bevel;corner-top-right-shape:scoop;corner-bottom-shape:notch}' +
      '#f{corner-start-end-shape:squircle} #g{direction:rtl;corner-start-end-shape:squircle}' +
      // a value that is none leaves the corners as they were
      '#h{corner-shape:bevel;corner-shape:rounded;corner-top-shape:a b c}' +
      '</style>' +
      '<div id="a"></div><div id="b"></div><div id="c"></div><div id="d"></div>' +
      '<div id="e"></div><div id="f"></div><div id="g"></div><div id="h"></div>',
  );
  const shape = (id: string) =>
    (boxOf(view(node), id) as unknown as { style: ComputedStyle }).style
      .cornerShape;
  assert.deepStrictEqual(shape('a'), [0, 0, 0, 0]);
  assert.deepStrictEqual(shape('b'), [-1, 2, -1, 2]);
  assert.deepStrictEqual(shape('c'), [-Infinity, Infinity, 0.5, Infinity]);
  assert.deepStrictEqual(shape('d'), [-Infinity, 1, 1, Infinity]);
  assert.deepStrictEqual(shape('e'), [0, -1, -Infinity, -Infinity]);
  assert.deepStrictEqual(shape('f'), [1, 2, 1, 1]);
  assert.deepStrictEqual(shape('g'), [2, 1, 1, 1]);
  assert.deepStrictEqual(shape('h'), [0, 0, 0, 0]);
});

test("getComputedStyle reads each corner's shape, which a border shape leaves as it was", async () => {
  // what Chrome answers for the longhands, by name, and under a
  // `border-shape`, which draws none of them and resets none (WPT's
  // border-shape-ignore-radius-computed)
  const { node } = await render(
    '<style>#a{corner-shape:bevel notch round squircle}' +
      '#b{border-shape:inset(0px) inset(0px round 20px);border-radius:999px;' +
      'corner-shape:bevel}' +
      '#c{direction:rtl;corner-shape:bevel notch round squircle}</style>' +
      '<div id="a"></div><div id="b"></div><div id="c"></div>',
  );
  const el = view(node);
  const read = (id: string) => {
    const style = el.computedStyle(findById(el.document, id)!)!;
    return [
      style['corner-top-left-shape'],
      style['corner-top-right-shape'],
      style['corner-bottom-right-shape'],
      style['corner-bottom-left-shape'],
    ];
  };
  assert.deepStrictEqual(read('a'), [
    'superellipse(0)',
    'superellipse(-infinity)',
    'superellipse(1)',
    'superellipse(2)',
  ]);
  assert.deepStrictEqual(read('b'), Array(4).fill('superellipse(0)'));
  // a side's two, one where they are the same, and a logical side's by
  // the direction: right to left, the inline start is the right
  const sides = (id: string) => {
    const style = el.computedStyle(findById(el.document, id)!)!;
    return [
      'top',
      'right',
      'bottom',
      'left',
      'block-start',
      'block-end',
      'inline-start',
      'inline-end',
    ].map((side) => style[`corner-${side}-shape`]);
  };
  assert.deepStrictEqual(sides('a'), [
    'superellipse(0) superellipse(-infinity)',
    'superellipse(-infinity) superellipse(1)',
    'superellipse(2) superellipse(1)',
    'superellipse(0) superellipse(2)',
    'superellipse(0) superellipse(-infinity)',
    'superellipse(2) superellipse(1)',
    'superellipse(0) superellipse(2)',
    'superellipse(-infinity) superellipse(1)',
  ]);
  assert.deepStrictEqual(sides('c').slice(4), [
    'superellipse(-infinity) superellipse(0)',
    'superellipse(1) superellipse(2)',
    'superellipse(-infinity) superellipse(1)',
    'superellipse(0) superellipse(2)',
  ]);
});

metric(
  'an outline is drawn round an empty inline box on a line with something on it, and round none alone',
  async () => {
    // WPT's css-inline/empty-span-size-001: it was drawn round neither
    const empty = '<i style="outline:2px solid rgb(1,2,3)"></i>';
    const ink = async (line: string) =>
      (await fillsIn(`<p style="margin:9px">${line}</p>`, 'rgb(1,2,3)')).length;
    assert.ok((await ink(`${empty}<b>x</b>`)) > 0, 'before a word');
    assert.ok((await ink(`<b>x</b>${empty}`)) > 0, 'after one');
    assert.ok(
      (await ink(`<b style="border:1px solid"></b>${empty}`)) > 0,
      'after an edge',
    );
    assert.equal(await ink(empty), 0, 'alone');
  },
);

test('an outline of auto is in the accent colour of its element, which one of its own overrides', async () => {
  // WPT's css-ui/outline-color-002..004
  const { result, node } = await render(
    `<div id="a" style="margin:10px;height:20px;width:40px;outline:auto;accent-color:rgb(0,128,0)"></div>
     <div id="b" style="margin:10px;height:20px;width:40px;outline:auto red;accent-color:rgb(0,128,0)"></div>`,
  );
  const ring = async (id: string) => {
    const box = boxOf(view(node), id);
    const at = { x: box.x + 20, y: box.y - 2, width: 1, height: 1 };
    return (await pixelsIn(result.ctx, at)).slice(0, 3).join();
  };
  assert.strictEqual(await ring('a'), '0,128,0');
  assert.strictEqual(await ring('b'), '255,0,0');
  result.unmount();
});

test("an inline box's outline is drawn over its text", async () => {
  // an outline is drawn over its box's content (CSS UI 4, 5.1): a negative
  // offset brings an inline box's over its fragments, and so over their
  // text, which was drawn after it (WPT's css-ui/outline-016)
  const { result } = await render(
    '<style>body{margin:0}div{font-size:20px;line-height:25px;padding:25px}' +
      'span{color:#ff0000;outline:solid #008000 25px;outline-offset:-35px}</style>' +
      '<div><span>x<br>x</span></div>',
  );
  const data = await pixelsIn(result.ctx, {
    x: 0,
    y: 0,
    width: 100,
    height: 100,
  });
  let red = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 200 && data[i + 1] < 80 && data[i + 2] < 80) red += 1;
  }
  assert.strictEqual(red, 0, 'no text shows through the outline');
});

test('a shaped corner draws its curve, and the border, shadow and outline follow it', async () => {
  // a corner of 40px in a box at 40,40: each shape tested at points of
  // its corner's square that one shape covers and another does not
  const red = parseColor('#ff0000');
  const blue = parseColor('#0000ff');
  const green = parseColor('#00ff00');
  const at = async (shape: string, extra = '') => {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="margin:40px;width:200px;height:200px;background:#ff0000;' +
        `border-radius:40px;corner-shape:${shape};${extra}"></div>`,
    );
    return inkAt(view(node), { x: 0, y: 0, width: 280, height: 280 });
  };
  // the corner's square is 40..80 down and across; (x, y) from its corner
  const corner =
    (ink: (x: number, y: number) => unknown) => (x: number, y: number) =>
      ink(40 + x, 40 + y);
  const round = corner(await at('round'));
  assert.strictEqual(round(12, 12), red, 'a quarter circle covers 12,12');
  assert.strictEqual(round(8, 8), null);
  const bevel = corner(await at('bevel'));
  // a line from 40,0 to 0,40 of the corner's square
  assert.strictEqual(bevel(12, 12), null, 'a bevel cuts 12,12 off');
  assert.strictEqual(bevel(21, 21), red);
  assert.strictEqual(bevel(38, 4), red);
  const squircle = corner(await at('squircle'));
  assert.strictEqual(squircle(8, 8), red, 'a squircle reaches 8,8');
  assert.strictEqual(squircle(3, 3), null);
  const square = corner(await at('square'));
  assert.strictEqual(square(1, 1), red);
  // a scoop is a quarter circle about the corner cut out of it
  const scoop = corner(await at('scoop'));
  assert.strictEqual(scoop(20, 20), null);
  assert.strictEqual(scoop(30, 30), red);
  assert.strictEqual(scoop(38, 5), null);
  // a notch is the corner's square cut out
  const notch = corner(await at('notch'));
  assert.strictEqual(notch(39, 39), null);
  assert.strictEqual(notch(41, 5), red);
  assert.strictEqual(notch(5, 41), red);
  // superellipse() between them: past a bevel, short of round
  const half = corner(await at('superellipse(0.5)'));
  assert.strictEqual(half(10, 10), null);
  assert.strictEqual(half(16, 16), red);
  assert.strictEqual(round(16, 16), red);
  assert.strictEqual(bevel(16, 16), null);

  // a border as thick across a bevel as along a side: its inner edge is
  // a bevel 10px in, which crosses the diagonal at 27 of the corner's
  // square where the outer one crosses it at 20
  const bordered = corner(await at('bevel', 'border:10px solid #0000ff'));
  assert.strictEqual(bordered(22, 22), blue);
  assert.strictEqual(bordered(26, 26), blue);
  assert.strictEqual(bordered(29, 29), red);
  assert.strictEqual(bordered(18, 18), null);
  // a shadow spread 10px follows the bevel out by 10px
  const shadowed = corner(await at('bevel', 'box-shadow:0 0 0 10px #00ff00'));
  assert.strictEqual(shadowed(14, 14), green);
  assert.strictEqual(shadowed(11, 11), null);
  assert.strictEqual(shadowed(21, 21), red);
  // and an outline, 6px out
  const outlined = corner(
    await at('bevel', 'outline:4px solid #00ff00;outline-offset:2px'),
  );
  // the outline's band from 2px to 6px out of the bevel, along the
  // diagonal: from 18.6 back to 15.8 of the square
  assert.strictEqual(outlined(17.2, 17.2), green);
  assert.strictEqual(outlined(19.5, 19.5), null);
  assert.strictEqual(outlined(14.5, 14.5), null);
});

test('a corner near a notch or near square ends on its side, not at its inner or outer point', async () => {
  // A curve far from a cubic is drawn as chords of the superellipse, the
  // last at a quarter turn, where cos(π/2) is 6e-17 and no 0: raised to
  // the 2/n of superellipse(-100) that is 1, and the run ended at the
  // corner's inner point, so the path cut across to the next corner and
  // took a wedge out of the box (WPT's corner-shape-superellipse-negative-
  // 100, render-corner-shape?corner-shape=-7)
  const red = parseColor('#ff0000');
  const at = async (shape: string) => {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="margin:40px;width:200px;height:200px;background:#ff0000;' +
        `border-radius:40px;corner-shape:${shape}"></div>`,
    );
    return inkAt(view(node), { x: 0, y: 0, width: 280, height: 280 });
  };
  const notched = await at('superellipse(-100)');
  // a cross: each arm reaches its side, and each corner's square is out
  for (const [x, y] of [
    [140, 42],
    [238, 140],
    [140, 238],
    [42, 140],
    [82, 42],
    [198, 238],
  ]) {
    assert.strictEqual(notched(x, y), red, `the cross at ${x},${y}`);
  }
  for (const [x, y] of [
    [60, 60],
    [220, 60],
    [220, 220],
    [60, 220],
  ]) {
    assert.strictEqual(notched(x, y), null, `no corner at ${x},${y}`);
  }
  // and near square, every corner is there
  const square = await at('superellipse(100)');
  for (const [x, y] of [
    [41, 41],
    [239, 41],
    [239, 239],
    [41, 239],
    [140, 41],
  ]) {
    assert.strictEqual(square(x, y), red, `square at ${x},${y}`);
  }
});

test('a large shaped corner follows its superellipse within half a pixel, not one cubic', async () => {
  // One cubic through a corner's ends, its tangents there and where it
  // crosses the diagonal strays from a squircle by a hundredth of its
  // radius, which at 200px is close to three pixels: a large corner of any
  // shape but round and scoop is drawn by chords of the curve itself
  // (WPT's render-corner-shape?corner-shape=-0.3)
  const red = parseColor('#ff0000');
  for (const [shape, k] of [
    ['squircle', 2],
    ['superellipse(-0.3)', -0.3],
  ] as const) {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="margin:40px;width:400px;height:400px;background:#ff0000;' +
        `border-radius:200px;corner-shape:${shape}"></div>`,
    );
    const ink = await inkAt(view(node), {
      x: 0,
      y: 0,
      width: 480,
      height: 480,
    });
    const n = 2 ** Math.abs(k);
    // the top left corner: O at 40,40, its radius 200 down and across, and
    // the curve |1 − u|ⁿ + |1 − v|ⁿ = 1 convex, |u|ⁿ + |v|ⁿ = 1 concave, u
    // down and v across
    for (let s = 1; s < 16; s += 1) {
      const turn = ((s / 16) * Math.PI) / 2;
      const sin = Math.sin(turn) ** (2 / n);
      const cos = Math.cos(turn) ** (2 / n);
      const u = k > 0 ? 1 - sin : cos;
      const v = k > 0 ? 1 - cos : sin;
      // the normal into the box: away from O on a convex curve, towards the
      // inner point on a concave one
      const gu = k > 0 ? (1 - u) ** (n - 1) : u ** (n - 1);
      const gv = k > 0 ? (1 - v) ** (n - 1) : v ** (n - 1);
      const l = Math.hypot(gu, gv);
      const x = 40 + v * 200;
      const y = 40 + u * 200;
      const ox = (-gv / l) * 0.5;
      const oy = (-gu / l) * 0.5;
      assert.strictEqual(ink(x - ox, y - oy), red, `${shape} in, at ${s}`);
      assert.strictEqual(ink(x + ox, y + oy), null, `${shape} out, at ${s}`);
    }
  }
});

test('a shaped corner moved in is the curve moved along its normals, not one of smaller radii', async () => {
  const red = parseColor('#ff0000');
  const blue = parseColor('#0000ff');
  const at = async (extra: string) => {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="margin:40px;width:100px;height:100px;box-sizing:border-box;' +
        `background:#ff0000;border:5px solid #0000ff;border-radius:25px;${extra}"></div>`,
    );
    const ink = await inkAt(view(node), {
      x: 0,
      y: 0,
      width: 200,
      height: 200,
    });
    return (x: number, y: number) => ink(40 + x, 40 + y);
  };
  // a notch's padding edge is the notch moved 5px in: its sides at 30px
  // from the box's corner, its radius no smaller (WPT's
  // corner-shape-notch), where one of smaller radii stood at 28.5px
  const notch = await at('corner-shape:notch');
  assert.strictEqual(notch(20, 12), null, 'the notch');
  assert.strictEqual(notch(29, 12), blue, 'the border along the notch');
  assert.strictEqual(notch(31, 12), red);
  assert.strictEqual(notch(12, 29), blue);
  assert.strictEqual(notch(12, 31), red);
  assert.strictEqual(notch(50, 3), blue, 'the top');
});

test('a shaped border of two colours is cut between them where the round one is', async () => {
  const red = parseColor('#ff0000');
  const blue = parseColor('#0000ff');
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="margin:40px;width:200px;height:200px;border:10px solid #0000ff;' +
      'border-top-color:#ff0000;border-radius:40px;corner-shape:bevel"></div>',
  );
  const ink = await inkAt(view(node), { x: 0, y: 0, width: 300, height: 300 });
  // the top's half of each bevel, and the sides' below the cut
  assert.strictEqual(ink(40 + 34, 40 + 9), red, 'the top, at its bevel');
  assert.strictEqual(ink(40 + 9, 40 + 34), blue, 'the left, at its bevel');
  assert.strictEqual(ink(40 + 120, 40 + 5), red, 'the top');
  assert.strictEqual(ink(40 + 5, 40 + 120), blue, 'the left');
  assert.strictEqual(ink(40 + 215, 40 + 120), blue, 'the right');
  // and the box's corner, cut off by the bevel, has neither
  assert.strictEqual(ink(40 + 5, 40 + 5), null);
});

test('border-shape reads one or two basic shapes, each in a box of its own', async () => {
  const { node } = await render(
    '<style>div{width:10px;height:10px}' +
      '#a{border-shape:circle()}' +
      '#b{border-shape:polygon(50% 0, 100% 50%, 50% 100%, 0 50%) margin-box ' +
      'inset(10px round 4px)}' +
      '#c{border-shape:ellipse(20px 30% at left top) circle(closest-side) content-box}' +
      "#d{border-shape:path(evenodd, 'M0 0 L10 0 L10 10 Z')}" +
      // a value that is none leaves the shape as it was
      '#e{border-shape:circle();border-shape:shape(from 0 0)}' +
      '#i{border-shape:shape(from 0 0, line to 10px 10px, vline to 0)}' +
      '#f{border-shape:circle();border-shape:border-box circle()}' +
      '#g{border-shape:circle();border-shape:circle() circle() circle()}' +
      '#h{border-shape:circle();border-shape:none}' +
      '</style>' +
      '<div id="a"></div><div id="b"></div><div id="c"></div><div id="d"></div>' +
      '<div id="e"></div><div id="f"></div><div id="g"></div><div id="h"></div>' +
      '<div id="i"></div>',
  );
  const shape = (id: string) =>
    (boxOf(view(node), id) as unknown as { style: ComputedStyle }).style
      .borderShape;
  // one shape is a stroke along the half-border box
  const a = shape('a')!;
  assert.strictEqual(a.outer.box, 'half-border-box');
  assert.strictEqual(a.outer.shape.kind, 'circle');
  assert.strictEqual(a.inner, null);
  // two are the border box and the padding box, where they say neither
  const b = shape('b')!;
  assert.deepStrictEqual(
    [b.outer.shape.kind, b.outer.box, b.inner?.shape.kind, b.inner?.box],
    ['polygon', 'margin-box', 'inset', 'padding-box'],
  );
  const c = shape('c')!;
  assert.deepStrictEqual(
    [c.outer.box, c.inner?.box],
    ['border-box', 'content-box'],
  );
  assert.deepStrictEqual(c.outer.shape, {
    kind: 'ellipse',
    rx: 20,
    ry: { pct: 30 },
    // a keyword is the percentage it stands for
    at: [{ pct: 0 }, { pct: 0 }],
  });
  const d = shape('d')!;
  assert.ok(d.outer.shape.kind === 'path');
  assert.strictEqual(d.outer.shape.rule, 'evenodd');
  assert.deepStrictEqual(d.outer.shape.polys, [[0, 0, 10, 0, 10, 10]]);
  for (const id of ['e', 'f', 'g']) {
    assert.strictEqual(shape(id)?.outer.shape.kind, 'circle', id);
  }
  assert.strictEqual(shape('h'), null);
  // `shape()` is a basic shape too (CSS Shapes 2, 4.2)
  assert.strictEqual(shape('i')?.outer.shape.kind, 'shape');
});

test('a basic shape is laid down in its box as polygons', () => {
  const ctx = { em: 16, rem: 16, vw: 800, vh: 600, scale: 1 };
  const lay = (text: string, w: number, h: number) =>
    shapePolygons(
      parseBasicShape(text, ctx, () => null)!,
      w,
      h,
    );
  const reach = (polys: number[][], cx: number, cy: number) => {
    let near = Infinity;
    let far = 0;
    for (const p of polys) {
      for (let i = 0; i < p.length; i += 2) {
        const d = Math.hypot(p[i] - cx, p[i + 1] - cy);
        near = Math.min(near, d);
        far = Math.max(far, d);
      }
    }
    return [near, far];
  };
  // a circle's percentage is of the diagonal over √2: 50% of a 60x80 box
  // is 35.36 — within a quarter pixel, the chords' allowance
  const [n, f] = reach(lay('circle(50%)', 60, 80).polys, 30, 40);
  assert.ok(n > 35.1 && f <= 35.36, `${n} ${f}`);
  // closest-side and farthest-side, from a centre at 10,20
  const [cn] = reach(lay('circle(at 10px 20px)', 60, 80).polys, 10, 20);
  assert.ok(Math.abs(cn - 10) < 0.3, `closest: ${cn}`);
  const far = lay('ellipse(farthest-side farthest-side at 10px 20px)', 60, 80);
  const xs = far.polys[0].filter((_, i) => i % 2 === 0);
  assert.ok(Math.abs(Math.max(...xs) - 60) < 0.01, 'across to the far side');
  // positions as keywords, in either order
  const corner = lay('circle(10px at right bottom)', 60, 80);
  const [, fc] = reach(corner.polys, 60, 80);
  assert.ok(Math.abs(fc - 10) < 0.01);
  assert.deepStrictEqual(
    lay('circle(10px at bottom right)', 60, 80).polys,
    corner.polys,
  );
  // a rectangle's sides, and a polygon's rule
  assert.deepStrictEqual(lay('inset(10px 20%)', 60, 80).polys, [
    [12, 10, 48, 10, 48, 70, 12, 70],
  ]);
  assert.deepStrictEqual(lay('xywh(5px 6px 10px 20px)', 60, 80).polys, [
    [5, 6, 15, 6, 15, 26, 5, 26],
  ]);
  assert.strictEqual(
    lay('polygon(evenodd, 0 0, 1px 0, 0 1px)', 9, 9).rule,
    'evenodd',
  );
  // a path's arc ends where it says, its relative commands from the pen
  const arc = pathPolygons('M0 0 a10 10 0 0 1 20 0 h-20 z', 1)!;
  const p = arc[0];
  assert.deepStrictEqual(p.slice(0, 2), [0, 0]);
  const ys = p.filter((_, i) => i % 2 === 1);
  assert.ok(Math.abs(Math.min(...ys) + 10) < 0.01, 'the arc bulges up 10');
  // its numbers are CSS pixels, laid down as device ones
  assert.deepStrictEqual(pathPolygons('M0 0 L10 0 L0 10 Z', 2), [
    [0, 0, 20, 0, 0, 20],
  ]);
  assert.strictEqual(pathPolygons('L0 0', 1), null, 'no moveto first');
  assert.strictEqual(pathPolygons('M0 0 L', 1), null, 'a number short');
});

/** A box 100px square at 40,40, its border drawn as `shape`, red inside
 *  and its border blue unless `extra` says otherwise; the ink at a point. */
async function shapedAt(
  shape: string,
  extra = '',
  child = '',
): Promise<(x: number, y: number) => unknown> {
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="margin:40px;width:100px;height:100px;box-sizing:border-box;' +
      'background:#ff0000;border:10px solid #0000ff;' +
      `border-shape:${shape};${extra}">${child}</div>`,
  );
  return inkAt(view(node), { x: 0, y: 0, width: 220, height: 220 });
}

/** A page's blue ink at a point, `ground` where nothing is painted. */
async function shapedPage(markup: string) {
  const { node } = await render(`<style>body{margin:0}</style>${markup}`);
  const el = view(node);
  const ink = await inkAt(el, { x: 0, y: 0, width: 220, height: 220 });
  const blue = parseColor('#0000ff');
  const pixel = (x: number, y: number): string => {
    const color = ink(x, y);
    return color === null ? 'ground' : color === blue ? 'blue' : 'other';
  };
  return { el, pixel };
}

/** The point `r` from 90,90 — the middle of `shapedAt`'s box — at an
 *  angle of `deg` down from across. */
function around(r: number, deg = 45): [number, number] {
  const a = (deg * Math.PI) / 180;
  return [90 + r * Math.cos(a), 90 + r * Math.sin(a)];
}

test('one border shape is a stroke along it, as wide as the border, over a background it cuts', async () => {
  const red = parseColor('#ff0000');
  const blue = parseColor('#0000ff');
  // a circle about the middle of the half-border box, 90x90 at 45,45:
  // radius 45, stroked 10px wide, from 40 to 50
  const ink = await shapedAt('circle()');
  assert.strictEqual(ink(90, 90), red, 'the background in the middle');
  assert.strictEqual(ink(...around(38)), red);
  assert.strictEqual(ink(...around(42)), blue, 'the stroke, inside the path');
  assert.strictEqual(ink(...around(48, 200)), blue, 'and outside it');
  assert.strictEqual(ink(...around(52)), null, 'past the stroke');
  // the box's corner, which its border and background would have filled
  assert.strictEqual(ink(43, 43), null);
  assert.strictEqual(ink(43, 90), blue, 'the stroke at the left');
  // its radii draw nothing: square corners, cut by the shape
  const square = await shapedAt('inset(0) border-box', 'border-radius:50px');
  assert.strictEqual(square(42, 42), blue);
  assert.strictEqual(square(55, 55), red);
});

test('a border shape’s stroke takes its side’s style, and its background its clip', async () => {
  // WPT border-shape-border-style and -background-clip: the circle of 45
  // about 90,90, stroked from 40 to 50
  const red = parseColor('#ff0000');
  const blue = parseColor('#0000ff');
  const ring = (ink: (x: number, y: number) => unknown, r: number) =>
    Array.from({ length: 72 }, (_, i) => ink(...around(r, i * 5)));
  const double = await shapedAt('circle()', 'border-style:double');
  assert.strictEqual(double(...around(41)), blue, 'the inner line');
  assert.strictEqual(double(...around(49)), blue, 'the outer one');
  assert.notStrictEqual(double(...around(45)), blue, 'and between them');
  const dashed = ring(
    await shapedAt('circle()', 'border-style:dashed;background:none'),
    45,
  );
  assert.ok(dashed.includes(blue) && dashed.includes(null), 'dashes');
  const groove = await shapedAt(
    'circle()',
    'border-style:groove;border-color:#008000',
  );
  assert.strictEqual(groove(...around(48)), 'rgba(0, 44, 0, 1)');
  assert.strictEqual(groove(...around(42)), 'rgba(0, 212, 0, 1)');
  const clip = async (box: string) =>
    shapedAt('circle()', `border-color:transparent;background-clip:${box}`);
  const border = await clip('border-box');
  assert.strictEqual(border(...around(48)), red, 'out to the stroke’s edge');
  assert.strictEqual(border(...around(52)), null);
  const padding = await clip('padding-box');
  assert.strictEqual(padding(...around(38)), red, 'in to its inner edge');
  assert.strictEqual(padding(...around(42)), null);
  // one that reaches past the border box is painted there
  const out = await shapedAt(
    'polygon(0 0, 140px 50px, 0 100px) border-box',
    'border-width:0',
  );
  assert.strictEqual(out(160, 90), red);
});

test('an outline along a border shape takes an inset’s shade and its like', async () => {
  // WPT border-shape-outline-inset, -outset, -groove and -ridge
  const at = async (style: string) => {
    const ink = await shapedAt(
      'circle(50px at 50px 50px) border-box',
      `border-width:0;outline:10px ${style} #008000`,
    );
    return [57, 53].map((r) => ink(...around(r)));
  };
  const dark = 'rgba(0, 44, 0, 1)';
  const light = 'rgba(0, 212, 0, 1)';
  assert.deepStrictEqual(await at('inset'), [dark, dark]);
  assert.deepStrictEqual(await at('outset'), [light, light]);
  assert.deepStrictEqual(await at('groove'), [dark, light]);
  assert.deepStrictEqual(await at('ridge'), [light, dark]);
});

test('opposite corners curving in are reduced until they touch', () => {
  // CSS Borders 4, 3.9.3; WPT corner-shape-opposite-scale-*, whose
  // references say the radii each comes to
  const notch = -Infinity;
  const near = (
    shape: [number, number],
    r: [number, number],
    box: [number, number],
    want: number,
  ) => {
    const corners = { x: [r[0], 0, r[0], 0], y: [r[1], 0, r[1], 0] };
    const f = oppositeScale(corners, [shape[0], 1, shape[1], 1], ...box);
    assert.ok(Math.abs(f * r[0] - want) < 0.01, `${shape}: ${f * r[0]}`);
  };
  near([-1, -1], [220, 220], [240, 240], 169.706);
  near([notch, notch], [220, 220], [240, 240], 120);
  near([-2, -2], [220, 220], [240, 240], 142.705);
  near([-1, 2], [220, 220], [240, 240], 198.823);
  near([-1, -1], [280, 180], [300, 200], 216.097);
  // two that curve out never meet, nor two with room
  near([2, 2], [220, 220], [240, 240], 220);
  near([-1, -1], [100, 100], [240, 240], 100);
});

metric(
  'a shaped corner is hit by its shape, and clips what the box holds where two of them meet',
  async () => {
    // WPT corner-shape-hittest and corner-shape-img-border
    const { node } = await render(
      '<style>body{margin:0}div{width:100px;height:100px;box-sizing:border-box;' +
        'border-radius:50px}</style><div id="b" style="corner-shape:bevel">' +
        '</div><div id="s" style="corner-shape:scoop;overflow:hidden;' +
        'border:20px solid #0000ff"><p style="margin:0;height:60px;' +
        'background:#ff0000"></p></div>',
    );
    const el = view(node);
    const { abs } = el;
    const at = (x: number, y: number) =>
      el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id;
    assert.notStrictEqual(at(20, 20), 'b', 'cut off by the bevel');
    assert.strictEqual(at(30, 30), 'b', 'where a round corner is too');
    assert.notStrictEqual(at(30, 130), 's', 'cut off by the scoop');
    assert.strictEqual(at(50, 104), 's');
    const ink = await inkAt(el, { x: 0, y: 0, width: 100, height: 200 });
    const red = parseColor('#ff0000');
    assert.notStrictEqual(ink(28, 128), red, 'what two corners both cut off');
  },
);

test('a shaped corner’s shadow and outline follow it however far they are moved', async () => {
  const { node } = await render(
    '<style>body{margin:0}div{position:absolute;left:40px;top:40px;' +
      'box-sizing:border-box}</style>' +
      // each corner's cut moved out, its radius of 8 by less than the 15
      // it is under (CSS Borders 4, 3)
      '<div style="width:80px;height:80px;background:#ff0000;' +
      'box-shadow:0 0 0 15px #008000;border-radius:8px/30px;' +
      'corner-shape:bevel"></div>' +
      // WPT corner-shape-outline-negative-offset-notch002: an outline moved
      // in past where a notched box has anything to go round
      '<div style="top:200px;width:200px;height:200px;border-radius:60px;' +
      'corner-shape:notch;outline:10px solid #0000ff;outline-offset:-60px">' +
      '</div>',
  );
  const ink = await inkAt(view(node), { x: 0, y: 0, width: 300, height: 420 });
  const green = parseColor('#008000');
  assert.strictEqual(ink(38, 26), green);
  assert.strictEqual(ink(32, 27), null, 'outside the cut moved out');
  const blue = parseColor('#0000ff');
  for (const [x, y] of [
    [140, 255],
    [100, 300],
    [140, 300],
  ] as const) {
    assert.notStrictEqual(ink(x, y), blue, `${x},${y}`);
  }
});

test('a shadow spread past a small shaped corner keeps the corner sharp', async () => {
  // CSS Borders 4's outset-adjusted radius: 20 of 50, where the whole
  // spread would be 55 (WPT render-corner-shape, border-radius=5)
  const { node } = await render(
    '<style>body{margin:0}</style><div style="position:absolute;left:60px;' +
      'top:60px;width:50px;height:30px;border-radius:5px;' +
      'corner-shape:squircle;box-shadow:0 0 0 50px #008000"></div>',
  );
  const ink = await inkAt(view(node), { x: 0, y: 0, width: 180, height: 160 });
  const green = parseColor('#008000');
  assert.strictEqual(ink(15, 15), green);
  assert.strictEqual(ink(154, 134), green);
  assert.notStrictEqual(ink(10, 10), green, 'and not square');
});

test('a motion path along a box goes round its shaped corners', () => {
  const box = { x: 0, y: 0, w: 100, h: 100 };
  const r = [20, 20, 20, 20];
  const points = (k: number) =>
    roundedSubpath(box, r, r, [k, k, k, k]).segments.map((s) => s.p.slice(2));
  assert.deepStrictEqual(points(0).slice(0, 3), [
    [80, 0],
    [100, 20],
    [100, 80],
  ]);
  assert.deepStrictEqual(points(-Infinity).slice(0, 4), [
    [80, 0],
    [80, 20],
    [100, 20],
    [100, 80],
  ]);
  const scoop = points(-1);
  assert.ok(
    scoop.some(([x, y]) => Math.hypot(x - 85.86, y - 14.14) < 0.1),
    'through the point nearest the middle',
  );
});

test("a border shape's stroke and its shadow's spread are mitred at a corner", async () => {
  const blue = parseColor('#0000ff');
  const green = parseColor('#00ff00');
  // a square on the half-border box, 90x90 at 45,45, stroked 10px wide:
  // out to the box's corner at 40,40, as SVG's default join draws it
  // (WPT's border-shape-shadow), where a round join left it empty
  const ink = await shapedAt(
    'inset(0)',
    'box-shadow:0 0 0 10px #00ff00;background:none',
  );
  assert.strictEqual(ink(41, 41), blue, 'the stroke, out to its corner');
  assert.strictEqual(ink(31, 31), green, 'the spread, out to its corner');
  assert.strictEqual(ink(29, 29), null);
  // a corner too sharp for the miter limit is bevelled
  const sharp = await shapedAt(
    'polygon(0 0, 100% 10%, 0 20%)',
    'background:none',
  );
  // the tip at 135,54 is 11 degrees: its miter would reach 50px past it,
  // ten times half the width
  assert.strictEqual(sharp(132, 54), blue, 'the stroke at the tip');
  assert.strictEqual(sharp(150, 54), null, 'bevelled, not mitred');
});

test("what a box of one border shape holds is cut at its stroke's inner edge", async () => {
  const blue = parseColor('#0000ff');
  const green = parseColor('#00ff00');
  // a circle of radius 45 about 90,90, stroked 10px wide from 40 to 50:
  // a child filling the padding box is cut at 40, under none of the
  // stroke (WPT's border-shape-overflow-child-clip)
  const ink = await shapedAt(
    'circle()',
    'overflow:hidden;background:none',
    '<div style="width:100%;height:100%;background:#00ff00"></div>',
  );
  assert.strictEqual(ink(...around(38)), green, 'the child inside');
  assert.strictEqual(ink(...around(42, 0)), blue, 'the stroke, at a side');
  assert.strictEqual(ink(...around(42)), blue, 'the stroke, across');
});

test('a layer of background-clip: border-area is painted where a border shape is, past the border box too', async () => {
  const red = parseColor('#ff0000');
  // a circle of radius 45 about 90,90, stroked 10px wide from 40 to 50 in
  // a transparent border: the background is the stroke's band, and nothing
  // inside it (WPT's clip-border-area-border-shape)
  const ink = await shapedAt(
    'circle()',
    'border-color:transparent;background-clip:border-area',
  );
  assert.strictEqual(ink(...around(45)), red, 'in the band');
  assert.strictEqual(ink(...around(30)), null, 'inside it');
  assert.strictEqual(ink(90, 90), null);
  // a square 10px out from the half-border box, 35 to 145, stroked from 30
  // to 150: past the border box, which ends at 40 and 140, where it was cut
  // to the box's own border area
  const out = await shapedAt(
    'inset(-10px)',
    'border-color:transparent;background-clip:border-area',
  );
  assert.strictEqual(out(32, 90), red, 'past the border box');
  assert.strictEqual(out(148, 90), red);
  assert.strictEqual(out(45, 90), null, 'inside the stroke');
  // two shapes: the area between them
  const diamond = 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)';
  const two = await shapedAt(
    `${diamond} ${diamond}`,
    'border-color:transparent;background-clip:border-area',
  );
  assert.strictEqual(two(90, 45), red);
  assert.strictEqual(two(90, 90), null);
});

metric(
  'a negative outline-offset brings the outline in no further than twice its width across, in each dimension',
  async () => {
    // CSS UI 4, 5.4: an outline drawn with any offset is drawn, its outer
    // edge no smaller across than twice its width, centred on the box (WPT's
    // outline-013 to -015 and negative-outline-offset). It was not drawn at
    // all, its outer edge coming to less than nothing.
    const { result } = await render(
      '<style>body{margin:0}div{background:#ff0000;' +
        'outline:solid 50px #00ff00}</style>' +
        '<div style="width:100px;height:100px;outline-offset:-150px"></div>' +
        // a wide box: in to its middle down, and across by the offset
        '<div style="width:300px;height:100px;margin-top:20px;' +
        'outline-offset:-60px"></div>',
    );
    const at = async (x: number, y: number) => [
      ...(await pixelsIn(result.ctx, { x, y, width: 1, height: 1 })).slice(
        0,
        3,
      ),
    ];
    const green = [0, 255, 0];
    const red = [255, 0, 0];
    assert.deepStrictEqual(await at(50, 50), green, 'the square, all of it');
    assert.deepStrictEqual(await at(2, 2), green, 'its corner');
    // 300 by 100 brought in by 10 across and floored at 100 down: a ring 280
    // by 100 from 10, 120, whose middle is 180 by 0
    assert.deepStrictEqual(await at(5, 170), red, 'past it across');
    assert.deepStrictEqual(await at(15, 170), green, 'its left band');
    assert.deepStrictEqual(await at(150, 125), green, 'its top band');
    assert.deepStrictEqual(await at(150, 215), green, 'its bottom band');
  },
);

test("a replaced element's picture is cut at its border shape's inner edge, as what a box holds is", async () => {
  // a border box of 120 at 0,0: circle(50%) on the half-border box is
  // radius 55 about 60,60, stroked from 50 to 60, and the image in the
  // content box, 10 to 110, is cut at 50 from the middle (WPT's
  // border-shape-overflow-replaced-self), where it was a square
  const image = pixelsPng(4, 4, () => [0, 255, 0]);
  const { result } = await renderWithBytes(
    '<style>body{margin:0}img{display:block;width:100px;height:100px;' +
      'border:10px solid #0000ff;border-shape:circle(50%);overflow:hidden}' +
      '</style><img src="i.png">',
    { 'i.png': image },
  );
  const at = async (x: number, y: number) => [
    ...(await pixelsIn(result.ctx, { x, y, width: 1, height: 1 })).slice(0, 3),
  ];
  assert.deepStrictEqual(await at(60, 60), [0, 255, 0], 'the middle');
  assert.deepStrictEqual(await at(15, 60), [0, 255, 0], 'inside the edge');
  assert.deepStrictEqual(await at(55, 6), [0, 0, 255], 'the stroke');
  assert.notDeepStrictEqual(
    await at(14, 14),
    [0, 255, 0],
    "the content box's corner, past the shape",
  );
});

test('two border shapes fill the area between them in the border colour', async () => {
  const red = parseColor('#ff0000');
  const blue = parseColor('#0000ff');
  // a diamond on the border box, and one on the padding box, 80x80 at 50,50
  const diamond = 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)';
  const ink = await shapedAt(`${diamond} ${diamond}`);
  assert.strictEqual(ink(90, 45), blue, 'between the outer and the inner');
  assert.strictEqual(ink(90, 52), red, 'inside the inner');
  assert.strictEqual(ink(127, 90), red);
  assert.strictEqual(ink(136, 90), blue);
  assert.strictEqual(ink(45, 45), null, 'outside the outer');
  // a background clipped to the padding box stops at the inner shape
  const clipped = await shapedAt(
    `${diamond} ${diamond}`,
    'background-clip:padding-box;border-color:transparent',
  );
  assert.strictEqual(clipped(90, 45), null);
  assert.strictEqual(clipped(90, 52), red);
});

test("a border shape's width and colour are the first side's whose style is not none", async () => {
  const red = parseColor('#ff0000');
  const green = parseColor('#00ff00');
  const sides =
    'border:4px solid #ff0000;border-top-style:none;' +
    'border-left:8px solid #00ff00;background:none';
  // the half-border box is 94x98 at 44,40: a circle of radius 47 about
  // 91,89, stroked 8px wide from the left side
  const ink = await shapedAt('circle()', sides);
  assert.strictEqual(ink(41, 89), green);
  assert.strictEqual(ink(47, 89), green);
  assert.strictEqual(ink(141, 89), green);
  assert.strictEqual(ink(91, 89), null);
  // right to left, the inline-start side is the right: 4px of red
  const rtl = await shapedAt('circle()', `${sides};direction:rtl`);
  assert.strictEqual(rtl(137, 89), red);
  assert.strictEqual(rtl(41, 89), null, 'no wider than the right side');
});

test("a border shape's shadow is cast from its outer edge, and not inside it", async () => {
  const red = parseColor('#ff0000');
  const blue = parseColor('#0000ff');
  const green = parseColor('#00ff00');
  // the stroke reaches 50 from the middle, and the spread 6 past it
  const ink = await shapedAt('circle()', 'box-shadow:0 0 0 6px #00ff00');
  assert.strictEqual(ink(...around(53)), green);
  assert.strictEqual(ink(...around(58)), null);
  assert.strictEqual(ink(...around(45)), blue);
  assert.strictEqual(ink(...around(20)), red);
  // offset: cast down and to the right, and out of the shape alone
  const moved = await shapedAt('circle()', 'box-shadow:20px 20px #00ff00');
  assert.strictEqual(moved(...around(62)), green);
  assert.strictEqual(moved(...around(62, 225)), null);
  assert.strictEqual(moved(...around(30)), red);
  // inset: inside the shape, as though all outside it were opaque
  const inset = await shapedAt(
    'circle()',
    'box-shadow:inset 0 0 0 0 #00ff00, inset 30px 0 #00ff00',
  );
  assert.strictEqual(inset(...around(43, 180)), blue);
  assert.strictEqual(inset(...around(30, 180)), green);
  assert.strictEqual(inset(...around(30, 0)), red);
});

test("a border shape's shadow is moved in by a spread below nought, and an inset one by its spread", async () => {
  const blue = parseColor('#0000ff');
  const green = parseColor('#00ff00');
  // a square on the half-border box, 45 to 135, stroked from 40 to 140: a
  // spread of -10 takes the shadow in past the stroke's outer half, to 50
  // to 130, and 20px down and across, to 70 to 150 (WPT's
  // border-shape-shadow-negative-spread), where it was cast as 60 to 160
  const ink = await shapedAt(
    'inset(0)',
    'box-shadow:20px 20px 0 -10px #00ff00;background:none',
  );
  assert.strictEqual(ink(145, 100), green);
  assert.strictEqual(ink(100, 148), green);
  assert.strictEqual(ink(152, 100), null, 'no further than it was moved in');
  assert.strictEqual(ink(100, 155), null);
  // an inset one falls inside the stroke's inner edge, 50 to 130, and is
  // the band its spread moves the edge in by (WPT's
  // border-shape-combined-shadow), where it fell inside the path and drew
  // nothing
  const inset = await shapedAt(
    'inset(0)',
    'box-shadow:inset 0 0 0 10px #00ff00;background:none',
  );
  assert.strictEqual(inset(55, 90), green);
  assert.strictEqual(inset(90, 125), green);
  assert.strictEqual(inset(65, 90), null, 'inside the spread');
  assert.strictEqual(inset(45, 90), blue, 'under the stroke');
});

test('a box that clips its overflow clips it to the inner border shape', async () => {
  const blue = parseColor('#0000ff');
  const green = parseColor('#00ff00');
  const child = '<div style="height:200px;background:#00ff00"></div>';
  const ink = await shapedAt('circle()', 'overflow:hidden', child);
  assert.strictEqual(ink(90, 90), green);
  assert.strictEqual(ink(...around(35, 135)), green);
  // past the shape, inside the padding box: not the child's
  assert.strictEqual(ink(52, 52), null);
  assert.strictEqual(ink(...around(48)), blue);
  // and two shapes clip to the inner one
  const diamond = 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)';
  const two = await shapedAt(`${diamond} ${diamond}`, 'overflow:hidden', child);
  assert.strictEqual(two(90, 55), green);
  assert.strictEqual(two(60, 60), null);
});

test('a border shape that reaches past its box is ink there', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="a" style="margin:40px;width:100px;height:100px;' +
      'border:4px solid #0000ff;' +
      'border-shape:polygon(-30px -20px, 100% 0, 100% 100%, 0 100%) border-box"></div>',
  );
  const box = boxOf(view(node), 'a') as unknown as {
    boundsX: number;
    boundsY: number;
  };
  assert.ok(box.boundsX <= 40 - 32, `across: ${box.boundsX}`);
  assert.ok(box.boundsY <= 40 - 22, `down: ${box.boundsY}`);
});

metric(
  'a border thick enough for its scooped corners to meet inside it has no hole, and stays in its outer curve',
  async () => {
    // WPT's css-borders/corner-shape/inner-corner-collapse001: each corner
    // is cut from the padding box, and what two of them cut was put back,
    // which punched the border and drew outside it
    const { result } = await render(
      '<style>body{margin:0}div{width:150px;height:150px;box-sizing:border-box;' +
        'border:35px solid #008000;border-radius:50%;corner-shape:scoop}</style><div></div>',
    );
    const { ctx } = result;
    const green = '#008000';
    await expectPixel(ctx, 75, 75, green, { message: 'the middle' });
    await expectPixel(ctx, 75, 40, green, { message: 'by an edge' });
    await expectPixel(ctx, 60, 60, green, { message: 'by a corner' });
    await expectPixel(ctx, 25, 75, green, { message: 'near a tip' });
    // the outer curve is 75 from the corner: (40, 40) is 57 from it
    await expectPixel(ctx, 40, 40, '#ffffff', { message: 'outside' });
    await expectPixel(ctx, 110, 38, '#ffffff', { message: 'outside, right' });
  },
);

metric(
  'a shaped corner is drawn on a real server as its path says',
  async () => {
    // red on white: a bevel leaves the corner's tip white and a scoop the
    // middle of its square, where a round corner is red at both
    const { result } = await render(
      '<style>body{margin:0;background:#ffffff}div{width:60px;height:60px;' +
        'background:#ff0000;border-radius:30px;margin-bottom:10px}</style>' +
        '<div style="corner-shape:bevel"></div>' +
        '<div style="corner-shape:scoop"></div>' +
        '<div></div>',
    );
    const data = await pixelsIn(result.ctx, {
      x: 0,
      y: 0,
      width: 60,
      height: 210,
    });
    const red = (x: number, y: number) => {
      const at = (y * 60 + x) * 4;
      return data[at] > 200 && data[at + 1] < 60 && data[at + 2] < 60;
    };
    // the top left corner of each: a point past a bevel's line, short of
    // a round curve, and one a scoop takes away
    assert.strictEqual(red(10, 10), false, 'a bevel cuts its tip off');
    assert.strictEqual(red(18, 18), true, 'and keeps what is in from its line');
    assert.strictEqual(
      red(10, 70 + 10),
      false,
      'a scoop takes a quarter circle',
    );
    assert.strictEqual(red(26, 70 + 26), true);
    assert.strictEqual(red(10, 140 + 10), true, 'a round corner covers both');
  },
);

test('a corner shape runs between two by where its curve crosses the diagonal', () => {
  for (const k of [-3, -1, -0.5, 0, 0.5, 1, 2, 5]) {
    assert.ok(Math.abs(shapeAtHalfCorner(halfCorner(k)) - k) < 1e-9, `${k}`);
  }
  assert.strictEqual(halfCorner(0), 0.5);
  assert.strictEqual(halfCorner(Infinity), 1);
  assert.strictEqual(halfCorner(-Infinity), 0);
  // half way from round to bevel is the curve whose crossing is half way
  const mid = interpolateField(
    'cornerShape',
    [1, 1, 1, 1],
    [0, 0, 0, 1],
    0.5,
  ) as number[];
  const want = shapeAtHalfCorner((halfCorner(1) + halfCorner(0)) / 2);
  assert.ok(Math.abs(mid[0] - want) < 1e-9 && mid[3] === 1, String(mid));
  // and to a square corner, short of it
  const near = interpolateField(
    'cornerShape',
    [1, 1, 1, 1],
    [Infinity, 1, 1, 1],
    0.9,
  ) as number[];
  assert.ok(near[0] > 2 && near[0] < Infinity, String(near));
});

test('a 3D border is shaded as Chromium shades one', async () => {
  const { borderShades } = await import('../../src/html/css/color.js');
  // the shadow is the colour darkened; where that leaves black, the colour
  // is the shadow and the light is lightened
  assert.deepStrictEqual(borderShades('black'), {
    lit: 'rgba(84, 84, 84, 1)',
    shadowed: 'rgba(0, 0, 0, 1)',
  });
  assert.deepStrictEqual(borderShades('white'), {
    lit: 'rgba(255, 255, 255, 1)',
    shadowed: 'rgba(171, 171, 171, 1)',
  });
  assert.deepStrictEqual(borderShades('rgba(0, 0, 0, 0.5)'), {
    lit: 'rgba(84, 84, 84, 0.5)',
    shadowed: 'rgba(0, 0, 0, 0.5)',
  });
});

test('groove and ridge are two bands, inset and outset one, lit from the top left', async () => {
  // a groove in its default colour was drawn as a solid border (WPT
  // borders/groove-default, ridge-default)
  const { node } = await render(
    '<style>body{margin:0} div{width:40px;height:20px;border:8px #ffffff}' +
      '</style><div style="border-style:groove"></div>' +
      '<div style="border-style:outset"></div>',
  );
  const fills = await fillsOf(view(node));
  const lit = 'rgba(255, 255, 255, 1)';
  const shadow = 'rgba(171, 171, 171, 1)';
  const of = (y0: number, y1: number) =>
    fills.filter((f) => f.y >= y0 && f.y < y1 && f.w > 0).map((f) => f.style);
  // the groove: its four corners laid first, each in the outer shade of the
  // side drawn first there, then its top's outer band in shadow and its
  // inner band lit, its bottom's the other way round — eight bands in all
  const groove = of(0, 36);
  assert.strictEqual(groove.length, 12);
  assert.deepStrictEqual(groove.slice(4, 6), [shadow, lit]);
  // the outset: its corners, the top's two lit and the bottom's two in
  // shadow, then a band a side, the top and the left lit
  const outset = of(36, 72);
  assert.deepStrictEqual(outset, [
    ...[lit, lit, shadow, shadow],
    ...[lit, shadow, shadow, lit],
  ]);
});

test('the halves of a ridge of an odd width are whole pixels, the nearer the larger', async () => {
  // css-gaps/grid/grid-gap-decorations-016's reference, in Blink
  const { node } = await render(
    '<style>body{margin:0} div{width:40px;height:20px}</style>' +
      '<div style="border-bottom:5px ridge #ffffff"></div>' +
      '<div style="border-top:5px ridge #ffffff"></div>',
  );
  const bands = (await fillsOf(view(node))).map((f) => [f.y, f.h]);
  assert.deepStrictEqual(bands, [
    [23, 2],
    [20, 3],
    [25, 3],
    [28, 2],
  ]);
});

metric(
  'sides of different colours meet on the diagonal of the corner they share',
  async () => {
    // CSS Backgrounds 3, 4.4: a corner is divided between its two sides on
    // the line from its outer point to its inner one. The top and the
    // bottom were drawn full width and the sides between them, so the CSS
    // triangle — one coloured border between transparent ones, on a box of
    // no size — was the rectangle around it: a dropdown's caret, a
    // tooltip's arrow
    const { result } = await render(
      '<style>body{margin:0;background:#ffffff}' +
        'div{width:0;height:0;margin-bottom:10px}</style>' +
        '<div style="border:20px solid transparent;' +
        'border-top-color:#ff0000;border-bottom:0"></div>' +
        '<div style="border-left:20px solid transparent;' +
        'border-right:20px solid transparent;' +
        'border-bottom:30px solid #0000ff"></div>' +
        '<div style="border:20px solid transparent;' +
        'border-left-color:#00ff00;border-right:0"></div>' +
        '<div style="width:20px;height:10px;border:20px solid;' +
        'border-color:#ff0000 #00ff00 #0000ff #ff00ff"></div>',
    );
    const ctx = result.ctx;
    const at = (x: number, y: number, color: string, message: string) =>
      expectPixel(ctx, x, y, color, { message, tolerance: 8 });
    // pointing down, 40 by 20 at the top
    await at(20, 3, '#ff0000', 'the down triangle, under its base');
    await at(5, 2, '#ff0000', 'along its base');
    await at(20, 15, '#ff0000', 'near its point');
    await at(3, 12, '#ffffff', 'beside its left slope');
    await at(36, 12, '#ffffff', 'beside its right slope');
    await at(0, 19, '#ffffff', 'the corner under its left slope');
    await at(39, 19, '#ffffff', 'the corner under its right slope');
    // pointing up, 40 by 30 from 30 down
    await at(20, 55, '#0000ff', 'the up triangle, over its base');
    await at(20, 40, '#0000ff', 'under its point');
    await at(1, 59, '#0000ff', 'the end of its base');
    await at(0, 30, '#ffffff', 'the corner over its left slope');
    await at(39, 30, '#ffffff', 'the corner over its right slope');
    await at(5, 40, '#ffffff', 'beside its left slope');
    // pointing right, 20 by 40 from 70 down: its top and bottom are
    // transparent and as tall as the box between them, which left the side
    // no height at all
    await at(3, 90, '#00ff00', 'the right triangle, by its base');
    await at(15, 90, '#00ff00', 'near its point');
    await at(19, 70, '#ffffff', 'the corner over its slope');
    await at(19, 109, '#ffffff', 'the corner under its slope');
    // four colours round a box, 60 by 50 from 120 down: each corner is
    // two colours, where it was all the top's or the bottom's
    await at(10, 123, '#ff0000', 'the top of the top left corner');
    await at(3, 130, '#ff00ff', "and the left's half of it");
    await at(56, 130, '#00ff00', "the right's half of the top right");
    await at(3, 160, '#ff00ff', "the left's half of the bottom left");
    await at(10, 166, '#0000ff', "and the bottom's");
    await at(56, 160, '#00ff00', "the right's half of the bottom right");
    await at(30, 145, '#ffffff', 'and nothing inside it');
  },
);

metric(
  "a double border's lines join at its corners, two frames one inside the other",
  async () => {
    // CSS Backgrounds 3, 4.2: two parallel solid lines, and Chrome draws a
    // double border of one colour as a frame along the border edge and one
    // along the padding edge. The top and the bottom were two lines the
    // width of the box and the sides two lines between them, so the outer
    // frame was open at each corner and the inner line of the top ran on
    // past the side's to the border edge
    const { result } = await render(
      '<style>body{margin:0;background:#ffffff}' +
        'div{width:40px;height:20px;margin:4px}</style>' +
        '<div style="border:6px double #ff0000"></div>' +
        '<div style="border:3px double #0000ff"></div>' +
        '<div style="border:double #00ff00;border-width:6px 12px"></div>',
    );
    const ctx = result.ctx;
    const at = (x: number, y: number, color: string, message: string) =>
      expectPixel(ctx, x, y, color, { message });
    // 6px, from 4,4 to 56,36: lines of two pixels, two apart
    await at(4, 4, '#ff0000', 'the corner of the outer frame');
    await at(4, 7, '#ff0000', 'its left line, beside the gap under the top');
    await at(55, 33, '#ff0000', 'its right line, over the bottom');
    await at(7, 7, '#ffffff', 'between the two lines at the corner');
    await at(7, 9, '#ffffff', "the top's inner line stops at the left's");
    await at(8, 9, '#ff0000', 'and meets it');
    await at(52, 31, '#ffffff', "the bottom's stops at the right's");
    await at(51, 31, '#ff0000', 'and meets it too');
    // 3px, from 4,40 to 50,66: a pixel each, a pixel apart
    await at(4, 41, '#0000ff', 'a one-pixel outer frame, closed');
    await at(5, 41, '#ffffff', 'between the lines');
    await at(5, 42, '#ffffff', 'no notch where the inner line ran on');
    await at(6, 42, '#0000ff', 'the corner of the inner frame');
    // the sides twice as wide as the top, from 4,70: each line a third of
    // its own side, and a frame whatever the widths
    await at(7, 73, '#00ff00', "the left's outer line, four wide");
    await at(8, 72, '#ffffff', 'the gap beside it');
    await at(11, 74, '#ffffff', "the top's inner line stops at the left's");
    await at(12, 74, '#00ff00', 'its inner line, twelve in less a third');
  },
);

test("a double border wider than the paint's reach keeps its lines at its edges", async () => {
  // Only the part of a side near the repaint goes to the server, and the
  // two lines were split out of that part: repainted 60px down a border
  // 300px wide, the top's lines were drawn a third of 144px each, at the
  // edges of what was left of it
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:0;height:0;border:300px double #0000ff"></div>',
  );
  const ink = parseColor('#0000ff');
  const fills = await fillsOf(view(node), undefined, {
    damage: { x: 290, y: 60, width: 20, height: 20 },
  });
  assert.deepStrictEqual(
    fills.filter((f) => f.style === ink).map((f) => [f.x, f.y, f.w, f.h]),
    [[226, 0, 148, 100]],
    'the outer line of the top, a third of 300px, cut across to the reach',
  );
});

/** The polygons a paint fills — paths of straight lines, each as its
 *  corners — and how many rectangles, over the part of the document `damage`
 *  names, or all of it. */
async function polygonsOf(
  node: Parameters<typeof view>[0],
  damage: { x: number; y: number; width: number; height: number } | null = null,
  paths = true,
): Promise<{
  polygons: { style: unknown; points: number[] }[];
  rects: number;
}> {
  const { paintDocument } = await import('../../src/html/paint.js');
  const polygons: { style: unknown; points: number[] }[] = [];
  let rects = 0;
  let points: number[] = [];
  const ctx = {
    fillStyle: null as unknown,
    save() {},
    restore() {},
    fillRect() {
      rects += 1;
    },
  };
  // a context with no path API is the mock backend's
  if (paths) {
    Object.assign(ctx, {
      beginPath() {
        points = [];
      },
      moveTo: (x: number, y: number) => points.push(x, y),
      lineTo: (x: number, y: number) => points.push(x, y),
      closePath() {},
      fill: () => polygons.push({ style: ctx.fillStyle, points }),
    });
  }
  paintDocument(
    ctx as never,
    (view(node) as unknown as { _tree: never })._tree,
    {
      originX: 0,
      originY: 0,
      damage,
      selection: null,
      selectionColor: null,
      imageFor: () => null,
    },
  );
  return { polygons, rects };
}

test('a corner is cut only where a cut would show, and a side only where a corner of it is', async () => {
  // Four sides alike are four rectangles, as they were: one colour makes the
  // same corner whichever side has it, whatever the widths. So are a corner
  // of one pixel, and dots and dashes.
  const plain = await render(
    '<style>body{margin:0}div{width:40px;height:20px}</style>' +
      '<div style="border:4px solid #ff0000"></div>' +
      '<div style="border:solid #00ff00;border-width:2px 8px"></div>' +
      '<div style="border:1px solid;border-color:#0000ff #ff00ff"></div>' +
      '<div style="border:4px dashed #00ffff;border-left-color:#ffff00"></div>',
  );
  const alike = await polygonsOf(plain.node);
  assert.deepStrictEqual(alike.polygons, [], 'no path among them');
  assert.ok(alike.rects >= 16, `${alike.rects} rectangles`);
  cleanup();
  // One side of another colour, opaque: it is drawn after the top and the
  // bottom and takes its half of each corner over them, so they stay
  // rectangles and it alone is a trapezoid, the height of the box
  const { node } = await render(
    '<style>body{margin:0}div{width:40px;height:20px}</style>' +
      '<div style="border:4px solid #ff0000;border-left-color:#0000ff"></div>',
  );
  const one = await polygonsOf(node);
  assert.deepStrictEqual(one.polygons, [
    { style: parseColor('#0000ff'), points: [0, 28, 0, 0, 4, 4, 4, 24] },
  ]);
  assert.strictEqual(one.rects, 3, 'the top, the bottom and the right');
  // and a context that draws no path draws the sides straight
  const straight = await polygonsOf(node, null, false);
  assert.strictEqual(straight.rects, 4);
  cleanup();
  // A side that shows what is under it covers nothing: the top and the
  // bottom are cut back to the diagonal too
  const sheer = await render(
    '<style>body{margin:0}div{width:40px;height:20px}</style>' +
      '<div style="border:4px solid #ff0000;' +
      'border-left-color:rgba(0,0,255,0.5)"></div>',
  );
  const three = await polygonsOf(sheer.node);
  assert.deepStrictEqual(
    three.polygons.map((p) => p.points),
    [
      [0, 0, 48, 0, 48, 4, 4, 4],
      [48, 28, 0, 28, 4, 24, 48, 24],
      [0, 28, 0, 0, 4, 4, 4, 24],
    ],
  );
  assert.strictEqual(three.rects, 1, 'the right');
});

test('a side cut to what the paint reaches keeps its slope', async () => {
  // A slanted divider is a triangle the width of the page, and only what is
  // near the painted area goes to the server. Cut by moving its corners in,
  // the diagonal turned and crossed the painted area somewhere else.
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:0;height:0;border-left:1000px solid transparent;' +
      'border-bottom:400px solid #00aa77"></div>',
  );
  const whole = await polygonsOf(node);
  assert.deepStrictEqual(
    whole.polygons.map((p) => p.points),
    [[1000, 400, 0, 400, 1000, 0, 1000, 0]],
  );
  const { polygons } = await polygonsOf(node, {
    x: 480,
    y: 180,
    width: 20,
    height: 20,
  });
  assert.strictEqual(polygons.length, 1);
  const corners: [number, number][] = [];
  for (let i = 0; i < polygons[0].points.length; i += 2) {
    corners.push([polygons[0].points[i], polygons[0].points[i + 1]]);
  }
  // the diagonal, from the bottom left to the top right
  const above = ([x, y]: [number, number]): number => 400 - 0.4 * x - y;
  assert.ok(
    corners.every(([x, y]) => x > 300 && x < 700 && y > 0 && y < 400),
    `cut to the neighbourhood of the paint: ${corners.join(' ')}`,
  );
  assert.ok(
    corners.every((c) => above(c) < 1e-6),
    `nothing over the diagonal: ${corners.join(' ')}`,
  );
  assert.strictEqual(
    corners.filter((c) => Math.abs(above(c)) < 1e-6).length,
    2,
    `and two corners on it, where it is cut: ${corners.join(' ')}`,
  );
});

test('a 3D side cut to what the paint reaches keeps its slope', async () => {
  // A thick 3D border's sides are four triangles that meet at the middle of
  // the box. Cut by clamping their corners to the painted area, the joins
  // crossed the damage at 45° wherever they really were: the top's triangle
  // repainted 240,100 as (175,35) (325,35) (325,185), whose slope runs
  // through the damage, where its true one is nowhere near it — and a
  // scrolled strip smeared the corners.
  const { borderShades } = await import('../../src/html/css/color.js');
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:0;height:0;border:500px inset #888888"></div>',
  );
  const { lit, shadowed } = borderShades(parseColor('#888888')!)!;
  // each side's triangle, as how far a point is inside both its diagonals
  const sides = {
    top: {
      shade: shadowed,
      in: (x: number, y: number) => [x - y, 1000 - x - y],
    },
    right: { shade: lit, in: (x: number, y: number) => [x - y, x + y - 1000] },
    bottom: { shade: lit, in: (x: number, y: number) => [y - x, x + y - 1000] },
    left: {
      shade: shadowed,
      in: (x: number, y: number) => [y - x, 1000 - x - y],
    },
  };
  const whole = await polygonsOf(node);
  assert.deepStrictEqual(
    whole.polygons.map((p) => p.points),
    [
      [0, 0, 1000, 0, 500, 500, 500, 500],
      [1000, 0, 1000, 1000, 500, 500, 500, 500],
      [1000, 1000, 0, 1000, 500, 500, 500, 500],
      [0, 1000, 0, 0, 500, 500, 500, 500],
    ],
  );
  // the damage beside the top's join with the left, where the two are one
  // shade, and beside the left's with the bottom, where they are not
  for (const { damage, join, pair } of [
    {
      damage: { x: 240, y: 100, width: 20, height: 20 },
      join: (x: number, y: number) => y - x,
      pair: ['top', 'left'],
    },
    {
      damage: { x: 240, y: 680, width: 20, height: 20 },
      join: (x: number, y: number) => x + y - 1000,
      pair: ['bottom', 'left'],
    },
  ]) {
    const { polygons } = await polygonsOf(node, damage);
    const found: string[] = [];
    for (const { style, points } of polygons) {
      const corners: [number, number][] = [];
      for (let i = 0; i < points.length; i += 2) {
        corners.push([points[i], points[i + 1]]);
      }
      const at = `${damage.x},${damage.y}: ${corners.join(' ')}`;
      assert.ok(
        corners.every(
          ([x, y]) =>
            x >= damage.x - 65 &&
            x <= damage.x + damage.width + 65 &&
            y >= damage.y - 65 &&
            y <= damage.y + damage.height + 65,
        ),
        `cut to the neighbourhood of the paint, ${at}`,
      );
      const name = (Object.keys(sides) as (keyof typeof sides)[]).find((side) =>
        corners.every(([x, y]) => sides[side].in(x, y).every((d) => d > -1e-6)),
      );
      assert.ok(name, `inside one side's diagonals, ${at}`);
      assert.strictEqual(style, sides[name].shade, `in its shade, ${at}`);
      assert.strictEqual(
        corners.filter(([x, y]) => Math.abs(join(x, y)) < 1e-6).length,
        2,
        `and two corners on the join, where it is cut, ${at}`,
      );
      found.push(name);
    }
    assert.deepStrictEqual(
      found.sort(),
      pair.sort(),
      `the two sides it reaches`,
    );
  }
});

test('a rounded border cut to what the paint reaches keeps its hole', async () => {
  // A rounded solid border is one ring, and it was filled between the
  // painted area — the box cut to 64 pixels round the damage — and that
  // area inset by the borders. So the hole was a border's width in from
  // wherever the paint was cut, and a border wider than the margin had
  // none: a strip repainted in the middle of the content was filled with
  // the border's colour, and a corner the cut went through was drawn as a
  // curve 300 across on a rectangle 148 across.
  const ink = parseColor('#0000ff');
  // the border area of a box 2000 across, less the content's 1000
  const border = (x: number, y: number) =>
    !(x > 500 && x < 1500 && y > 500 && y < 1500);
  const cases = [
    [20, { x: 1000, y: 1000, width: 20, height: 20 }, border],
    [20, { x: 490, y: 990, width: 20, height: 20 }, border],
    [
      300,
      { x: 80, y: 80, width: 20, height: 20 },
      (x: number, y: number) => Math.hypot(x - 300, y - 300) < 300,
    ],
  ] as const;
  for (const [radius, damage, inside] of cases) {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="width:1000px;height:1000px;border:500px solid #0000ff;' +
        `border-radius:${radius}px"></div>`,
    );
    const { fills } = await pathsOf(view(node), damage);
    const rings = fills.filter((f) => f.style === ink);
    const at = `a radius of ${radius}, repainted at ${damage.x},${damage.y}`;
    const wrong: string[] = [];
    for (let y = damage.y; y < damage.y + damage.height; y += 1) {
      for (let x = damage.x; x < damage.x + damage.width; x += 1) {
        const [px, py] = [x + 0.5, y + 0.5];
        // clear of the curve, which the recorder bends in straight lines
        if (Math.abs(Math.hypot(px - 300, py - 300) - 300) < 1) continue;
        const filled = rings.some(({ rule, outlines }) => {
          const winding = windingAt(outlines, px, py);
          return rule === 'evenodd' ? winding % 2 !== 0 : winding !== 0;
        });
        if (filled !== inside(px, py)) wrong.push(`${x},${y}`);
      }
    }
    assert.deepStrictEqual(
      wrong.slice(0, 4),
      [],
      `the border and nothing else, ${at}: ${wrong.length} wrong`,
    );
  }
});

test('a dashed or dotted side cut to what the paint reaches keeps its pattern', async () => {
  // A side was cut to 64 pixels round what the paint repaints before its
  // dashes were measured, and they were measured from the cut: a 500px
  // dashed side repainted in a strip 20 across was a cut 148 across, and
  // drew dashes 296 long every 444 where they are 1000 long every 1500.
  // So a strip down the middle of one dash was striped across it, and one
  // across a table's collapsed border the same.
  const ink = parseColor('#0000ff');
  const cases = [
    [
      'a dashed left side',
      '<div style="width:3000px;height:3000px;border-left:500px dashed #0000ff">' +
        '</div>',
      { x: 240, y: 700, width: 20, height: 1000 },
      // dashes twice as long as the side is wide, a gap of one width, from
      // the side's top
      (x: number, y: number) => x < 500 && y % 1500 < 1000,
    ],
    [
      'a dotted top',
      '<div style="width:3000px;height:3000px;border-top:500px dotted #0000ff">' +
        '</div>',
      { x: 300, y: 240, width: 1000, height: 20 },
      // dots as long as the side is wide, and a gap as long, from its left
      (x: number, y: number) => y < 500 && x % 1000 < 500,
    ],
    [
      "a collapsed table's dashed left side",
      '<table style="border-collapse:collapse;border-left:500px dashed #0000ff">' +
        '<tr><td style="padding:0;width:100px;height:3000px"></td></tr></table>',
      { x: 240, y: 700, width: 20, height: 1000 },
      (x: number, y: number) => x < 500 && y % 1500 < 1000,
    ],
    [
      "a collapsed table's double left side",
      '<table style="border-collapse:collapse;border-left:500px double #0000ff">' +
        '<tr><td style="padding:0;width:100px;height:3000px"></td></tr></table>',
      { x: 150, y: 700, width: 20, height: 1000 },
      // two lines a third of the side wide, at its two edges
      (x: number) => x < 166 || (x >= 334 && x < 500),
    ],
  ] as const;
  for (const [name, source, damage, inside] of cases) {
    const { node } = await render(`<style>body{margin:0}</style>${source}`);
    const { fills } = await pathsOf(view(node), damage);
    const sides = fills.filter((f) => f.style === ink);
    const wrong: string[] = [];
    for (let y = damage.y; y < damage.y + damage.height; y += 1) {
      for (let x = damage.x; x < damage.x + damage.width; x += 1) {
        const [px, py] = [x + 0.5, y + 0.5];
        const filled = sides.some(({ outlines }) =>
          windingAt(outlines, px, py),
        );
        if (filled !== inside(px, py)) wrong.push(`${x},${y}`);
      }
    }
    assert.deepStrictEqual(
      wrong.slice(0, 4),
      [],
      `the side's own pattern, ${name}: ${wrong.length} wrong`,
    );
  }
});

test('two corners rounded through a var() are both rounded', async () => {
  // GitHub's search box, whose left side is `leftRounded`: the second
  // longhand's var() set the radii back to nothing first, all four of them,
  // and the top corner was square under the round one below it
  const { node } = await render(
    '<style>body{margin:0}:root{--radius:6px}' +
      '.box{width:100px;height:40px;border:1px solid #ff0000}' +
      '.left{border-top-left-radius:var(--radius);' +
      'border-bottom-left-radius:var(--radius)}</style>' +
      '<div class="box left"></div>',
  );
  const fills = await fillsOf(view(node));
  const ring = fills.find((f) => f.style === parseColor('#ff0000'));
  assert.deepStrictEqual(ring?.radii, [6, 0, 0, 6]);
  assert.deepStrictEqual(ring?.inner?.radii, [5, 0, 0, 5]);
});

test("a percentage radius is of the box's width across and its height down", async () => {
  // `50%` was read as no radius, so an avatar was a square: a circle on a
  // square box, and an ellipse on any other, drawn as four curves
  const [circle] = await fillsIn(
    '<div style="width:44px;height:44px;border-radius:50%;' +
      'background:#fde68a"></div>',
    '#fde68a',
  );
  assert.deepStrictEqual(circle.radii, [22, 22, 22, 22]);
  const [ellipse] = await fillsIn(
    '<div style="width:120px;height:56px;border-radius:50%;' +
      'background:#bae6fd"></div>',
    '#bae6fd',
  );
  assert.deepStrictEqual(
    [ellipse.x, ellipse.y, ellipse.w, ellipse.h],
    [0, 0, 120, 56],
  );
  assert.deepStrictEqual(ellipse.corners, [
    [60, 28],
    [60, 28],
    [60, 28],
    [60, 28],
  ]);
});

test('a slash gives the corners their vertical radii', async () => {
  const [both] = await fillsIn(
    '<div style="width:120px;height:56px;border-radius:40px / 20px;' +
      'background:#fecdd3"></div>',
    '#fecdd3',
  );
  assert.deepStrictEqual(both.corners, [
    [40, 20],
    [40, 20],
    [40, 20],
    [40, 20],
  ]);
  // and a corner's own property takes the two
  const [one] = await fillsIn(
    '<div style="width:120px;height:56px;border-top-left-radius:30px 10px;' +
      'background:#fecdd4"></div>',
    '#fecdd4',
  );
  assert.deepStrictEqual(one.corners, [
    [0, 0],
    [0, 0],
    [0, 0],
    [30, 10],
  ]);
});

test('radii too large for their box are reduced together', async () => {
  // Tailwind 4's rounded-full: a pill, its ends half the height round
  const [pill] = await fillsIn(
    '<div style="width:100px;height:30px;border-radius:calc(infinity * 1px);' +
      'background:#dcfce7"></div>',
    '#dcfce7',
  );
  assert.deepStrictEqual(pill.radii, [15, 15, 15, 15]);
  // two corners down a side 40px tall share it: 60px each is 40px, which
  // the Cocoa context's roundRect would clamp to 20px, so it is drawn in
  // curves
  const [tab] = await fillsIn(
    '<div style="width:100px;height:40px;border-radius:60px 60px 0 0;' +
      'background:#e9d5ff"></div>',
    '#e9d5ff',
  );
  assert.ok(tab.corners, 'drawn in curves');
  const [tr, br, bl, tl] = tab.corners!;
  assert.deepStrictEqual(
    [tr, tl],
    [
      [40, 40],
      [40, 40],
    ],
  );
  assert.deepStrictEqual(
    [br, bl],
    [
      [0, 0],
      [0, 0],
    ],
  );
});

test('a border down one side of a rounded box curves its inside by the ellipse left', async () => {
  // the inside's corner is the radius less the border across it: 14px less
  // 6px across and 14px down, an ellipse, so the ring is drawn in curves,
  // its hole run backwards under the non-zero rule (ntk leaves a hairline
  // where two curves drawn the same way meet under the even-odd one)
  const [ring] = await fillsIn(
    '<div style="width:200px;height:40px;border-left:6px solid #0000fe;' +
      'border-radius:14px"></div>',
    '#0000fe',
  );
  assert.strictEqual(ring.rule, 'nonzero');
  assert.deepStrictEqual(ring.corners!.slice(0, 4), [
    [14, 14],
    [14, 14],
    [14, 14],
    [14, 14],
  ]);
  // the hole, from its top left anticlockwise
  assert.deepStrictEqual(ring.corners!.slice(4), [
    [8, 14],
    [8, 14],
    [14, 14],
    [14, 14],
  ]);
});

metric(
  'a rounded border whose sides differ in colour is a ring, each side in its share of it',
  async () => {
    // CSS Backgrounds 3, 4.4: two sides' colours change on the curve of
    // the corner they share. Drawn a side at a time, the web's spinner —
    // `border-radius: 50%` and one side of another colour — was a square
    // frame, and a card with a coloured side was square at every corner
    const { result } = await render(
      '<style>body{margin:0;background:#ffffff}div{margin-bottom:10px}</style>' +
        '<div style="width:24px;height:24px;border:3px solid #cccccc;' +
        'border-top-color:#0077cc;border-radius:50%"></div>' +
        '<div style="width:40px;height:30px;border:6px solid;' +
        'border-color:#ff0000 #00ff00 #0000ff #ff00ff;border-radius:14px">' +
        '</div>',
    );
    const at = (x: number, y: number, color: string, message: string) =>
      expectPixel(result.ctx, x, y, color, { message, tolerance: 8 });
    // the spinner, 30 across from the top left: its top a quarter of the
    // ring, between the diagonals
    await at(15, 1, '#0077cc', 'the top of the spinner');
    await at(8, 3, '#0077cc', 'the top, above the top left diagonal');
    await at(21, 3, '#0077cc', 'and above the top right one');
    await at(3, 8, '#cccccc', 'the left, below the top left diagonal');
    await at(26, 8, '#cccccc', 'the right, below the top right one');
    await at(1, 15, '#cccccc', 'the left');
    await at(15, 28, '#cccccc', 'the bottom');
    await at(1, 1, '#ffffff', 'no corner of a frame at the top left');
    await at(28, 28, '#ffffff', 'nor at the bottom right');
    await at(15, 15, '#ffffff', 'and nothing inside');
    // four colours round a card 52 by 42 from 40 down, each corner two
    await at(0, 40, '#ffffff', 'the card has no square corner');
    await at(51, 81, '#ffffff', 'at either end');
    await at(26, 42, '#ff0000', 'its top');
    await at(10, 43, '#ff0000', 'the top of the top left corner');
    await at(3, 50, '#ff00ff', 'and the left of it');
    await at(48, 50, '#00ff00', 'the right of the top right corner');
    await at(41, 43, '#ff0000', 'and the top of it');
    await at(41, 78, '#0000ff', 'the bottom of the bottom right corner');
    await at(3, 71, '#ff00ff', 'the left of the bottom left corner');
    await at(26, 61, '#ffffff', 'and nothing inside');
  },
);

metric(
  'where two sides of a ring meet, nothing under the border shows between them',
  async () => {
    // Two antialiased fills that meet on a line each cover part of the
    // pixels along it, and the page showed through between them: a pale
    // seam down each cut. The share drawn first reaches on under the one
    // drawn over it, whose edge is the cut.
    const { result } = await render(
      '<style>body{margin:0;background:#ffffff}</style>' +
        '<div style="width:40px;height:40px;border:10px solid;' +
        'border-color:#ff0000 #00ff00;border-radius:50%"></div>',
    );
    const data = await pixelsIn(result.ctx, {
      x: 0,
      y: 0,
      width: 60,
      height: 60,
    });
    // Red and green have no blue in them, and nor does any mix of the two:
    // blue in the ring, away from its edges, is the white under it
    let worst = 0;
    let where = '';
    for (let y = 0; y < 60; y += 1) {
      for (let x = 0; x < 60; x += 1) {
        const d = Math.hypot(x + 0.5 - 30, y + 0.5 - 30);
        if (d < 21.5 || d > 28.5) continue;
        const blue = data[(y * 60 + x) * 4 + 2];
        if (blue > worst) [worst, where] = [blue, `${x},${y}`];
      }
    }
    assert.ok(worst <= 16, `the page shows through at ${where}: ${worst}`);
  },
);

/** The polygons a paint fills in one colour, each as its corners. */
async function sharesOf(
  node: Parameters<typeof view>[0],
  color: string,
  damage: { x: number; y: number; width: number; height: number } | null = null,
): Promise<[number, number][][]> {
  const { polygons } = await polygonsOf(node, damage);
  return polygons
    .filter((p) => p.style === parseColor(color))
    .map((p) => {
      const corners: [number, number][] = [];
      for (let i = 0; i < p.points.length; i += 2) {
        corners.push([p.points[i], p.points[i + 1]]);
      }
      return corners;
    });
}

/** How far a point is from the line through two others. */
function offLine(
  [x, y]: [number, number],
  [x0, y0]: [number, number],
  [x1, y1]: [number, number],
): number {
  return (
    Math.abs((x - x0) * (y1 - y0) - (y - y0) * (x1 - x0)) /
    Math.hypot(x1 - x0, y1 - y0)
  );
}

test("a ring's share is cut on the line from the border box's corner through the padding box's", async () => {
  // Blink's line: it meets the curve where the widths of the two sides say,
  // and here, with a left three times the top, that is not the middle of
  // the corner. A circle 40 across, the padding box from 12,4 to 36,36.
  // Sides that show what is under them are not drawn over each other, so
  // each share ends on the line.
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:24px;height:32px;border-style:solid;' +
      'border-width:4px 4px 4px 12px;border-radius:50%;' +
      'border-color:rgba(255,0,0,.5) rgba(0,255,0,.5) rgba(0,0,255,.5) ' +
      'rgba(255,0,255,.5)"></div>',
  );
  const corner: [number, number][] = [
    [0, 0],
    [40, 0],
    [40, 40],
    [0, 40],
  ];
  const inner: [number, number][] = [
    [12, 4],
    [36, 4],
    [36, 36],
    [12, 36],
  ];
  const sides = [
    'rgba(255,0,0,.5)',
    'rgba(0,255,0,.5)',
    'rgba(0,0,255,.5)',
    'rgba(255,0,255,.5)',
  ];
  for (let side = 0; side < 4; side += 1) {
    const shares = await sharesOf(node, sides[side]);
    assert.strictEqual(shares.length, 1, `one share for side ${side}`);
    const [share] = shares;
    // the border edge clockwise, then the padding edge back
    const outside = (p: [number, number]) =>
      Math.abs(Math.hypot(p[0] - 20, p[1] - 20) - 20) < 1e-6;
    const turn = share.findIndex((p) => !outside(p));
    assert.ok(turn > 1, `side ${side} starts on the border edge`);
    assert.ok(
      share.slice(turn).every((p) => !outside(p)),
      `and comes back along the padding edge`,
    );
    // Its ends: the corner it starts at, from the last point to the
    // first, and the one it ends at, where it turns
    const cuts: [[number, number], [number, number], number][] = [
      [share[share.length - 1], share[0], side],
      [share[turn - 1], share[turn], (side + 1) % 4],
    ];
    for (const [a, b, c] of cuts) {
      for (const p of [a, b]) {
        assert.ok(
          offLine(p, corner[c], inner[c]) < 1e-6,
          `side ${side}'s cut at corner ${c} is on the line: ${p}`,
        );
      }
    }
  }
});

test('an opaque share is drawn over the one before it, which reaches on under it', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:24px;height:24px;border:3px solid #cccccc;' +
      'border-top-color:#0077cc;border-radius:50%"></div>',
  );
  const [top] = await sharesOf(node, '#0077cc');
  const [rest] = await sharesOf(node, '#cccccc');
  const { polygons } = await polygonsOf(node);
  assert.deepStrictEqual(
    polygons.map((p) => p.style),
    [parseColor('#0077cc'), parseColor('#cccccc')],
    'the top first',
  );
  // every corner of either on the circle round the box or the one inside
  // the border
  for (const p of [...top, ...rest]) {
    const d = Math.hypot(p[0] - 15, p[1] - 15);
    assert.ok(
      Math.abs(d - 15) < 1e-6 || Math.abs(d - 12) < 1e-6,
      `${p} on the ring's edges`,
    );
  }
  // the grey ends on the diagonals of the top corners, y = x and y = 30 - x …
  const onCut = rest.filter(([x, y]) =>
    x < 15 ? Math.abs(y - x) < 1e-6 : Math.abs(y - (30 - x)) < 1e-6,
  );
  assert.strictEqual(
    onCut.length,
    4,
    `the grey's four ends: ${rest.join(' ')}`,
  );
  // … and the blue reaches past them under it, and not far
  const under = top.filter(([x, y]) => y > x + 0.5 || y > 30 - x + 0.5);
  assert.ok(under.length > 0, `the blue goes on under the grey`);
  assert.ok(
    top.every(([x, y]) => y < x + 4 && y < 30 - x + 4),
    `but not far: ${top.join(' ')}`,
  );
});

test('a side with no width gives the corner to the one beside it, and a context with no paths draws the sides straight', async () => {
  // 4.4: where one of two sides is zero-width, the other takes up the whole
  // corner. No left: the bottom's share runs round the bottom left corner
  // to the left edge, 16 up from the bottom of a box 42 tall
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:40px;height:30px;border:6px solid #0000ff;' +
      'border-left:0;border-top-color:transparent;border-radius:16px"></div>',
  );
  const shares = await sharesOf(node, '#0000ff');
  assert.strictEqual(shares.length, 1);
  assert.ok(
    shares[0].some(([x, y]) => Math.abs(x) < 1e-6 && Math.abs(y - 26) < 1e-6),
    `to the left edge: ${shares[0].join(' ')}`,
  );
  assert.ok(
    shares[0].every(([x]) => x > -1e-6),
    'and nothing left of the box',
  );
  // the mock backend's context has no path API
  const straight = await polygonsOf(node, null, false);
  assert.deepStrictEqual(straight.polygons, []);
  assert.ok(straight.rects >= 2, `${straight.rects} rectangles`);
});

test('a ring repainted a piece at a time is the same ring', async () => {
  // A share is cut to what the paint reaches, edge by edge; cutting the box
  // it is drawn in instead would put its corners at the edges of the cut
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:380px;height:380px;border:10px solid #0000ff;' +
      'border-top-color:#ff0000;border-radius:50%"></div>',
    500,
  );
  // around the top left cut, which crosses the ring at 58.6,58.6
  const damage = { x: 50, y: 50, width: 20, height: 20 };
  const reach = [50 - 64, 70 + 64];
  const red = await sharesOf(node, '#ff0000', damage);
  const blue = await sharesOf(node, '#0000ff', damage);
  assert.strictEqual(red.length, 1, 'the top, near the paint');
  assert.strictEqual(blue.length, 1, 'and the rest');
  for (const p of [...red[0], ...blue[0]]) {
    const d = Math.hypot(p[0] - 200, p[1] - 200);
    const onRing = Math.abs(d - 200) < 1e-6 || Math.abs(d - 190) < 1e-6;
    const onCut =
      p.some((v) => Math.abs(v - reach[0]) < 1e-6) ||
      p.some((v) => Math.abs(v - reach[1]) < 1e-6);
    assert.ok(
      p.every((v) => v > reach[0] - 1e-6 && v < reach[1] + 1e-6),
      `${p} near the paint`,
    );
    assert.ok(onRing || onCut, `${p} on the ring's edges or the cut`);
  }
  // and the blue ends on the diagonal where the ring is painted whole
  const ends = blue[0].filter(([x, y]) => Math.abs(y - x) < 1e-6);
  assert.deepStrictEqual(
    ends.map(([x]) => Math.round(Math.hypot(x - 200, x - 200))).sort(),
    [190, 200],
  );
});

test('outline and its longhands are read', async () => {
  const { node } = await render(
    '<div id="a" style="outline:2px dashed #ff0000;outline-offset:-1px"></div>' +
      '<div id="b" style="outline:1px solid;outline:none"></div>' +
      '<div id="c" style="outline:auto;outline-color:invert"></div>' +
      '<div id="d" style="outline-style:dotted;outline-style:hidden"></div>' +
      '<div id="e" style="outline:thick groove #00ff00 bogus"></div>' +
      '<div id="f" style="outline:auto invert"></div>',
  );
  const el = view(node);
  type Outlined = {
    outlineStyle: string;
    outlineWidth: number;
    outlineColor: string;
    outlineOffset: number;
  };
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: Outlined }).style;
  const a = style('a');
  assert.deepStrictEqual(
    [a.outlineStyle, a.outlineWidth, a.outlineOffset],
    ['dashed', 2, -1],
  );
  assert.strictEqual(style('b').outlineStyle, 'none');
  // `auto` is the platform's ring, which is the palette's: its colour where
  // the outline's is the text's, which `invert` is, and its width
  const c = style('c');
  assert.deepStrictEqual(
    [c.outlineStyle, c.outlineColor, c.outlineWidth],
    ['auto', '#2980b9', 2],
  );
  assert.strictEqual(style('f').outlineColor, '#2980b9', 'in `outline` too');
  assert.strictEqual(
    style('d').outlineStyle,
    'dotted',
    'hidden is no outline style',
  );
  assert.strictEqual(
    style('e').outlineStyle,
    'none',
    'an unknown part drops it',
  );
});

test('outline-offset is snapped as a line width, its sign kept', async () => {
  // as `outline-width` is (CSS Values 4, "snap as a line width";
  // csswg-drafts#12906; WPT's outline-offset-rounding): under a device
  // pixel is one, and anything more is the whole pixels in it
  const offsets = ['0.25px', '-0.25px', '0.5px', '1.5px', '-2.75px', '-0px'];
  const { node } = await render(
    offsets
      .map(
        (o, i) =>
          `<div id="o${i}" style="outline:1px solid;outline-offset:${o}"></div>`,
      )
      .join(''),
  );
  const el = view(node);
  const offset = (i: number) =>
    (boxOf(el, `o${i}`) as unknown as { style: { outlineOffset: number } })
      .style.outlineOffset;
  assert.deepStrictEqual(
    offsets.map((_, i) => offset(i)),
    [1, -1, 1, 1, -2, 0],
  );
  assert.ok(Object.is(offset(5), 0), '-0px is nought, not minus nought');
});

test('an outline is drawn round the border box grown by its offset, over the content', async () => {
  // dropped: a focus ring, an avatar's ring and Tailwind UI's hairline
  // over an image's edge were not drawn at all
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:100px;height:40px;outline:3px solid #ff0000;' +
      'outline-offset:4px;margin:10px"></div>' +
      '<div style="width:100px;outline:2px solid #00ff00;outline-offset:-2px">' +
      '<div style="height:20px;background:#0000ff"></div></div>',
  );
  const fills = await fillsOf(view(node));
  const red = fills.filter((f) => f.style === '#ff0000');
  // four edges three pixels thick, round the 100 by 40 box at 10, 10
  // grown by the offset and the width, 7
  assert.deepStrictEqual(
    red.map((f) => [f.x, f.y, f.w, f.h]).sort(),
    [
      [3, 3, 114, 3],
      [3, 54, 114, 3],
      [3, 6, 3, 48],
      [114, 6, 3, 48],
    ].sort(),
  );
  const blue = fills.findIndex((f) => f.style === '#0000ff');
  const green = fills.findIndex((f) => f.style === '#00ff00');
  assert.ok(blue >= 0 && green > blue, 'over the block inside it');
});

test("a block's outline is drawn over the lines after it, and under positioned boxes", async () => {
  // as browsers draw it, after the flow's lines (CSS 2.1 Appendix E, step
  // 10 leaves the choice): drawn after its own, an inline-block after it
  // went over it
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="height:10px;outline:4px solid #ff00ff"></div>' +
      '<span style="display:inline-block;width:20px;height:20px;' +
      'background:#00ffff"></span>' +
      '<div style="position:relative;height:5px;background:#00ff00"></div>',
  );
  const fills = await fillsOf(view(node));
  const inline = fills.findIndex((f) => f.style === '#00ffff');
  const outline = fills.findIndex((f) => f.style === '#ff00ff');
  const positioned = fills.findIndex((f) => f.style === '#00ff00');
  assert.ok(
    inline >= 0 && outline > inline && positioned > outline,
    `${inline} ${outline} ${positioned}`,
  );
});

test("an inline box's outline is drawn round its fragment", async () => {
  const { node } = await render(
    '<style>body{margin:0}</style><p>a <span style="outline:1px solid ' +
      '#ff0000">framed</span> word</p>',
  );
  const fills = await fillsOf(view(node));
  assert.strictEqual(fills.filter((f) => f.style === '#ff0000').length, 4);
});

test('box-shadow: offsets, blur, spread, a colour and inset in either place', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="a" style="box-shadow:0 1px 3px 0 rgb(0 0 0 / 0.1), ' +
      'inset 0 0 0 1px #d1d5db, 0 0 #0000"></div>' +
      '<div id="b" style="box-shadow:2px 3px red inset"></div>' +
      '<div id="c" style="box-shadow:1px 1px;box-shadow:1px red 2px"></div>' +
      '<div id="d" style="box-shadow:0 0 0 1px #000;box-shadow:none"></div>',
  );
  const el = view(node);
  const shadowOf = (id: string) =>
    (boxOf(el, id) as unknown as { style: { boxShadow: unknown } }).style
      .boxShadow;
  // the transparent one, Tailwind's placeholder, is kept and not drawn
  const a = shadowOf('a') as never;
  const last = { x: 0, y: 0, blur: 0, spread: 0, color: '#0000', inset: false };
  assert.deepStrictEqual((a as unknown[])[2], last);
  assert.deepStrictEqual(drawnShadows(a), [
    {
      x: 0,
      y: 1,
      blur: 3,
      spread: 0,
      color: 'rgba(0, 0, 0, 0.1)',
      inset: false,
    },
    { x: 0, y: 0, blur: 0, spread: 1, color: '#d1d5db', inset: true },
  ]);
  assert.deepStrictEqual(shadowOf('b'), [
    { x: 2, y: 3, blur: 0, spread: 0, color: 'red', inset: true },
  ]);
  // a colour between the lengths drops the declaration, and the one
  // before stands, in currentColor
  assert.deepStrictEqual(shadowOf('c'), [
    { x: 1, y: 1, blur: 0, spread: 0, color: 'currentColor', inset: false },
  ]);
  assert.strictEqual(shadowOf('d'), null);
});

test('a shadow in no colour is read back and runs with the one in its place, and draws nothing', async () => {
  // Tailwind's `shadow-sm` beside `ring-2 shadow-sm`: the ring is first in
  // the list, and each runs from its own placeholder
  const { node } = await render(
    '<style>body{margin:0}div{width:40px;height:40px}</style>' +
      '<div id="none" style="box-shadow:0 0 #0000,0 0 #0000"></div>' +
      '<div id="plain" style="box-shadow:0 0 #0000,0 1px 2px red"></div>' +
      '<div id="ring" style="box-shadow:0 0 0 2px blue,0 1px 2px red"></div>',
  );
  const el = view(node);
  const read = (id: string) =>
    el.computedStyle(findById(el.document, id) as never)!['box-shadow'];
  assert.equal(
    read('none'),
    'rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px',
  );
  assert.equal(
    read('plain'),
    'rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgb(255, 0, 0) 0px 1px 2px 0px',
  );
  const shadows = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style.boxShadow!;
  assert.equal(drawnShadows(shadows('none')), null);
  assert.equal(drawnShadows(shadows('plain'))!.length, 1);
  assert.equal(drawnShadows(shadows('ring')), shadows('ring'));
  const half = interpolateField(
    'boxShadow',
    shadows('plain'),
    shadows('ring'),
    0.5,
  ) as { spread: number; blur: number; color: string }[];
  assert.deepEqual(
    half.map(({ spread, blur }) => [spread, blur]),
    [
      [1, 0],
      [0, 2],
    ],
  );
  assert.equal(parseColor(half[1].color), parseColor('red'));
  // and a shorter list is as long as the other at its own end
  const nothing = { x: 0, y: 0, blur: 0, spread: 0, inset: false };
  for (const [from, to, q] of [
    [null, shadows('plain'), 0],
    [shadows('plain'), null, 1],
  ] as const) {
    const end = interpolateField('boxShadow', from, to, q) as {
      color: string;
    }[];
    assert.deepEqual(
      end.map(({ color, ...rest }) => [isTransparent(color), rest]),
      [
        [true, nothing],
        [true, nothing],
      ],
    );
  }
  const reds = (await fillsOf(el)).filter((f) => f.style === '#0000');
  assert.equal(reds.length, 0);
});

test('a ring is the band between a box and its spread, and needs no clip', async () => {
  // Tailwind's `ring-1` on a box with no background of its own
  const [ring] = await fillsIn(
    '<div style="width:100px;height:40px;margin:5px;' +
      'box-shadow:0 0 0 2px #0f0f0f"></div>',
    '#0f0f0f',
  );
  assert.deepStrictEqual(
    [ring.x, ring.y, ring.w, ring.h, ring.rule],
    [3, 3, 104, 44, 'evenodd'],
  );
  assert.deepStrictEqual(ring.inner, {
    x: 5,
    y: 5,
    w: 100,
    h: 40,
    radii: [0, 0, 0, 0],
  });
  // and `ring-inset`, inside the padding edge
  const [inside] = await fillsIn(
    '<div style="width:100px;height:40px;border:1px solid #fff;' +
      'box-shadow:inset 0 0 0 2px #0e0e0e"></div>',
    '#0e0e0e',
  );
  assert.deepStrictEqual(
    [inside.x, inside.y, inside.w, inside.h],
    [1, 1, 100, 40],
  );
  assert.deepStrictEqual(
    [inside.inner!.x, inside.inner!.y, inside.inner!.w, inside.inner!.h],
    [3, 3, 96, 36],
  );
});

test('a blurred shadow is the shadow of a shape drawn clear of the window', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style><div style="width:100px;height:40px;' +
      'margin:20px;background:#fff;border-radius:8px;' +
      'box-shadow:0 4px 6px -1px #0d0d0d"></div>',
  );
  const ops: PaintOp[] = [];
  const fills = await fillsOf(view(node), ops);
  const shadow = fills.find((f) => f.shadow);
  assert.ok(shadow, 'a fill with a shadow');
  // the spread shrinks the shape and its corners by a pixel; the shape is
  // drawn left of the window, and its shadow offset back onto the box
  assert.deepStrictEqual(
    [shadow.x + shadow.shadow!.x, shadow.y, shadow.w, shadow.h],
    [21, 25, 98, 38],
  );
  assert.ok(shadow.x + shadow.w < 0, 'the shape itself is off the window');
  assert.deepStrictEqual(
    [shadow.shadow!.color, shadow.shadow!.blur, shadow.shadow!.y],
    ['#0d0d0d', 6, 0],
  );
  assert.deepStrictEqual(shadow.radii, [7, 7, 7, 7]);
  // an opaque box covers what falls under it: no clip
  assert.ok(!ops.some((op) => op.op === 'clip'));
});

test('a shadow is not drawn under a box that shows what is behind it', async () => {
  // a hard shadow under a box with no background: a square one is the part
  // of it outside the box, which needs no clip, and a rounded one is
  // clipped out of the box
  const { node } = await render(
    '<style>body{margin:0}</style><div style="width:90px;height:40px;' +
      'margin:10px;box-shadow:0 5px 0 #0c0c0c"></div>' +
      '<div style="width:90px;height:40px;margin:10px;border-radius:8px;' +
      'box-shadow:5px 5px 0 #0b0b0b"></div>',
  );
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops);
  const at = ops.findIndex(
    (op) => op.op === 'fill' && op.style === parseColor('#0c0c0c'),
  );
  assert.ok(at > 0, 'the shadow is filled');
  const fill = ops[at] as Fill;
  assert.deepStrictEqual(
    [fill.x, fill.y, fill.w, fill.h],
    [10, 50, 90, 5],
    'the band below the box',
  );
  assert.ok(!ops.slice(0, at).some((op) => op.op === 'clip'), 'and no clip');
  const round = ops.findIndex(
    (op) => op.op === 'fill' && op.style === parseColor('#0b0b0b'),
  );
  assert.ok(round > at, 'the rounded one is filled');
  const clip = ops
    .slice(at, round)
    .reverse()
    .find((op) => op.op === 'clip');
  assert.ok(clip, 'a clip around it');
});

metric('a box of no size casts the shadow its spread makes', async () => {
  // CSS Backgrounds 3, 7.1: a shadow is drawn as though the border box were
  // opaque, moved by its offsets and grown by its spread, so a box of no
  // width or no height still casts one. Nothing was drawn for an empty
  // box, its shadows with it (box-shadow-029.html)
  const { result } = await render(
    '<style>body{margin:0;background:#ffffff}</style>' +
      '<div style="width:0;height:0;' +
      'box-shadow:#008000 50px 50px 0 50px"></div>' +
      // and a line of no height, a rule drawn with a shadow
      '<div style="position:absolute;left:10px;top:120px;width:80px;height:0;' +
      'box-shadow:0 0 0 2px #0000ff"></div>',
  );
  const at = (x: number, y: number, color: string, message: string) =>
    expectPixel(result.ctx, x, y, color, { message, tolerance: 8 });
  await at(50, 50, '#008000', 'the spread, a square of 100');
  await at(2, 2, '#008000', 'from its corner');
  await at(97, 97, '#008000', 'to the other');
  await at(103, 50, '#ffffff', 'and no further');
  await at(50, 120, '#0000ff', 'a rule of no height, 4px of spread');
  await at(50, 124, '#ffffff', 'and none below it');
  // an inline box's shadows are its fragments', and its own rectangle is
  // no layout's: nothing is cast from the document's corner for it
  const { result: inline } = await render(
    '<style>body{margin:0;background:#ffffff}</style>' +
      '<p style="margin:40px;font:16px/40px sans-serif">' +
      '<span style="box-shadow:2px 2px 0 10px #000000">a<br>b</span></p>',
  );
  await expectPixel(inline.ctx, 4, 4, '#ffffff', {
    message: 'none at the corner',
    tolerance: 8,
  });
  await expectPixel(inline.ctx, 34, 60, '#000000', {
    message: 'and the fragment casts its own',
    tolerance: 8,
  });
});

metric(
  "a shadow is not drawn under a body whose background is the canvas's",
  async () => {
    // A box's own opaque background hides what of an outer shadow falls
    // under it, so that part is drawn and painted over. A `<body>` whose
    // background went to the canvas paints none in its box (CSS Backgrounds
    // 3, 2.11.2), and its shadow, a 4px ring, filled the whole of it
    // (box-shadow-body.html)
    const { result } = await render(
      '<!doctype html><style>html{margin:0}body{position:relative;' +
        'box-shadow:0 0 0 4px #ff0000;width:100px;height:60px;' +
        'margin:20px;background-color:#ffffff}</style><body></body>',
    );
    const at = (x: number, y: number, color: string, message: string) =>
      expectPixel(result.ctx, x, y, color, { message, tolerance: 8 });
    // the body is 20 to 120 across and 20 to 80 down
    await at(70, 50, '#ffffff', 'none under the body');
    await at(22, 22, '#ffffff', 'up to its corner');
    await at(18, 50, '#ff0000', 'the ring beside it');
    await at(70, 82, '#ff0000', 'and below it');
    await at(10, 50, '#ffffff', 'and the canvas past the ring');
  },
);

metric(
  'a hard shadow round a box with no background is drawn beside it and not under it, off the pixel grid too',
  async () => {
    // The part outside the box, as bands beside it: drawn as the shadow's
    // rectangle with the box's as an even-odd hole, a shadow offset 1.5px
    // shared the box's top and left edges off the pixel grid, and ntk drew
    // a hairline along each, inside the box
    const { result } = await render(
      '<style>body{margin:0;background:#ffffff}div{width:90px;' +
        'height:40px;margin:10px}</style>' +
        '<div style="box-shadow:5px 5px 0 #0000ff"></div>' +
        '<div style="box-shadow:1.5px 1.5px 0 #0000ff"></div>',
    );
    const at = (x: number, y: number, color: string, message: string) =>
      expectPixel(result.ctx, x, y, color, { message, tolerance: 8 });
    // the first box is 10 to 100 across and 10 to 50 down
    await at(50, 52, '#0000ff', 'the band below the box');
    await at(102, 30, '#0000ff', 'the band beside it');
    await at(102, 52, '#0000ff', 'and the corner they share');
    await at(102, 12, '#ffffff', 'not above the shadow');
    await at(12, 52, '#ffffff', 'nor before it');
    await at(50, 30, '#ffffff', 'and none under the box');
    await at(97, 47, '#ffffff', 'up to its edges');
    // the second, 60 to 100 down: a pixel of it, and a half
    await at(50, 100, '#0000ff', 'the whole pixel below the box');
    await at(100, 80, '#0000ff', 'and beside it');
    await at(50, 61, '#ffffff', 'no line inside its top');
    await at(11, 80, '#ffffff', 'nor inside its left');
  },
);

metric(
  'a blurred shadow round a rounded box with no background is drawn in bands of whole pixels round it, as one clip cut it',
  async () => {
    // Cut out of its reach with one clip, a rounded box made the clip a
    // mask the size of the reach on macOS, and CoreGraphics drew all of a
    // glow through it at four times what a rectangle costs: 16 ms a frame
    // for a Zen Garden card's 200px hover glow at 2x. Drawn in the bands
    // round the box, each a rectangle of whole pixels, and over the box
    // clipped by its outline too, it is drawn as it was: off the pixel
    // grid, and through a matrix that scales.
    const page =
      '<style>body{margin:0;display:flex;flex-wrap:wrap;background:#fff}' +
      'div{width:40px;height:30px;margin:25px;border-radius:9px}</style>' +
      '<div style="box-shadow:0 0 20px #0000ff"></div>' +
      '<div style="margin:25.3px 21.6px;border-top-left-radius:14px 6px;' +
      'box-shadow:3px 5px 12px 2px rgb(255 0 0 / 0.6), 0 0 18px #00ff0080">' +
      '</div>' +
      '<div style="transform:scale(1.01) translateY(-1px);' +
      'background:rgb(0 0 0 / 0.2);box-shadow:0 0 16px #ff00ff"></div>';
    for (const scale of [1, 2]) {
      const { result, node } =
        scale === 1 ? await render(page, 300) : await render2x(page, 300);
      const el = view(node);
      let proto = Object.getPrototypeOf(result.ctx);
      while (!Object.prototype.hasOwnProperty.call(proto, 'getTransform')) {
        proto = Object.getPrototypeOf(proto);
      }
      const get = proto.getTransform;
      const set = proto.setTransform;
      let banded = 0;
      proto.setTransform = function (this: unknown, ...args: unknown[]) {
        banded += 1;
        return set.apply(this, args);
      };
      try {
        const repaint = () => {
          (
            el as unknown as {
              invalidate(all: boolean, by: unknown, why: string): void;
            }
          ).invalidate(false, el, 'test');
          return snapshot(result, el);
        };
        const bands = await repaint();
        assert.ok(banded >= 3 * 5 * 2, `${scale}x: in bands, each shadow`);
        // a context with no matrix to read is cut with the one clip
        proto.getTransform = undefined;
        banded = 0;
        const one = await repaint();
        assert.strictEqual(banded, 0, `${scale}x: with one clip`);
        // the in-process server rounds a composite through a mask a level
        // or two from one through a rectangle, which is all the one clip's
        // pixels come to apart; a band drawn twice, or one missing, or the
        // glow drawn under the box, is tens of levels
        let levels = Math.abs(bands.length - one.length);
        for (let i = 0; i < Math.min(bands.length, one.length); i += 1) {
          levels = Math.max(levels, Math.abs(bands[i] - one[i]));
        }
        assert.ok(levels <= 2, `${scale}x: ${levels} levels apart`);
      } finally {
        proto.getTransform = get;
        proto.setTransform = set;
      }
      cleanup();
    }
  },
);

test("a shadow's reach is ink: a repaint beside the box reaches it", async () => {
  const { node } = await render(
    '<style>body{margin:0}</style><div id="s" style="width:100px;' +
      'height:40px;margin:30px;box-shadow:0 10px 15px -3px #000"></div>',
  );
  const box = boxOf(view(node), 's') as unknown as {
    y: number;
    height: number;
    boundsY: number;
    boundsHeight: number;
  };
  // 10px down, 3px in, and a blur of 15 reaching 23px past the edge: the
  // ink runs from 10px above the box to 30px below it
  assert.deepStrictEqual(
    [box.boundsY - box.y, box.boundsY + box.boundsHeight - box.y - box.height],
    [-10, 30],
  );
});

metric(
  'an inline box casts its shadow round each fragment, none where it breaks unless it is cloned',
  async () => {
    // CSS Backgrounds 3, 7.1, and CSS Fragmentation 3, 5.4: a sliced box is
    // drawn as though it had not broken and cut where it does, so a ring
    // round a wrapped span is open at the end of its first line and the
    // start of its second, and `clone` rings each fragment as a box of its
    // own. Chrome, Firefox and Safari draw both so. <Html> drew no shadow
    // on an inline box at all.
    const { result, node } = await render(
      '<style>body{margin:10px;background:#ffffff;font:20px/44px ' +
        'sans-serif}p{margin:0;width:130px}span{background:#ffff00;' +
        'box-shadow:0 0 0 4px #00ff00}#c{box-decoration-break:clone}' +
        '</style><p>xx <span>aaaa bbbb cc</span> z</p>' +
        '<p>xx <span id="c">aaaa bbbb cc</span> z</p>',
    );
    const fragments = (await fillsOf(view(node))).filter(
      (f) => f.style === parseColor('#ffff00'),
    );
    assert.strictEqual(fragments.length, 4, 'each span on two lines');
    const at = (x: number, y: number, color: string, message: string) =>
      expectPixel(result.ctx, x, y, color, { message, tolerance: 8 });
    for (const [i, f] of fragments.entries()) {
      const cloned = i >= 2;
      const opens = i % 2 === 0;
      const name = `${cloned ? 'cloned' : 'sliced'} fragment ${(i % 2) + 1}`;
      const left = Math.floor(f.x);
      const right = Math.ceil(f.x + f.w);
      const across = Math.round(f.x + f.w / 2);
      const down = Math.round(f.y + f.h / 2);
      await at(across, Math.floor(f.y) - 2, '#00ff00', `above the ${name}`);
      await at(across, Math.ceil(f.y + f.h) + 1, '#00ff00', `below it`);
      await at(
        left - 2,
        down,
        opens || cloned ? '#00ff00' : '#ffffff',
        `the left of the ${name}`,
      );
      await at(
        right + 1,
        down,
        !opens || cloned ? '#00ff00' : '#ffffff',
        `the right of the ${name}`,
      );
    }
  },
);

metric(
  'a link a shadow underlines has the line under each of its fragments',
  async () => {
    // joshwcomeau.com underlines its links with `box-shadow: 0 1.5px 0`
    // and no `text-decoration`, which drew nothing. Under a box that shows
    // what is behind it, the line is the part of the shadow below the box:
    // under the fragment on each line, cut where the link breaks, and 3
    // device pixels at 2x
    const source =
      '<style>body{margin:10px;background:#ffffff;font:20px/44px ' +
      'sans-serif}p{margin:0;width:130px}a{background:rgb(255 255 0 / ' +
      '0.5);box-shadow:0 1.5px 0 #ff0000}</style>' +
      '<p>xx <a href="#">aaaa bbbb cc</a> z</p>';
    const pale = parseColor('rgb(255 255 0 / 0.5)');
    const { result, node } = await render(source);
    const fragments = (await fillsOf(view(node))).filter(
      (f) => f.style === pale,
    );
    assert.strictEqual(fragments.length, 2, 'the link on two lines');
    const at = (x: number, y: number, color: string, message: string) =>
      expectPixel(result.ctx, x, y, color, { message, tolerance: 8 });
    for (const [i, f] of fragments.entries()) {
      const top = Math.round(f.y);
      const bottom = Math.round(f.y + f.h);
      const left = Math.round(f.x);
      const right = Math.round(f.x + f.w);
      const line = `line ${i + 1}`;
      await at(left + 1, bottom, '#ff0000', `under ${line}'s start`);
      await at(right - 2, bottom, '#ff0000', `and its end`);
      await at(left + 1, bottom + 2, '#ffffff', `a pixel and a half of it`);
      await at(left - 1, bottom, '#ffffff', `none before ${line}`);
      await at(right + 1, bottom, '#ffffff', `nor after it`);
      await at(left + 4, top + 1, '#ffff80', `nor inside its top`);
    }
    const { node: doubled } = await render2x(source);
    const fills = await fillsOf(view(doubled));
    const boxes = fills.filter((f) => f.style === pale);
    const lines = fills.filter((f) => f.style === parseColor('#ff0000'));
    assert.strictEqual(lines.length, 2, 'a line under each fragment at 2x');
    for (const [i, line] of lines.entries()) {
      assert.deepStrictEqual(
        [line.y, line.h],
        [boxes[i].y + boxes[i].h, 3],
        `line ${i + 1} from the box's bottom down`,
      );
    }
  },
);

metric(
  "an inline box's shadow is ink: a repaint of the strip under its line reaches it",
  async () => {
    // A shadow falls past the line where the line is no taller than the
    // text, and the paint culls a block's lines by where they draw: a
    // strip exposed under the line, a scroll's or a hover's, has to find
    // the line that casts into it. It is no overflow: the document is as
    // tall as it was.
    const page = (shadow: string) =>
      '<style>body{margin:0;font:20px/20px sans-serif}p{margin:0}' +
      `a{box-shadow:${shadow}}</style>` +
      '<p id="p">a <a href="#">link</a> here</p>';
    const { node } = await render(page('0 8px 0 #0d0d0d'));
    const el = view(node);
    const [line] = (await fillsOf(el)).filter(
      (f) => f.style === parseColor('#0d0d0d'),
    );
    assert.ok(line, 'the line under the link');
    const end = line.y + line.h;
    assert.ok(end > 25, `below the line and its glyphs: ${end}`);
    const p = boxOf(el, 'p') as unknown as LaidBox & {
      boundsY: number;
      boundsHeight: number;
    };
    assert.ok(
      p.boundsY + p.boundsHeight >= end,
      `the paragraph's ink reaches it: ${p.boundsY + p.boundsHeight}`,
    );
    const strip = { x: 0, y: Math.floor(end) - 3, width: 400, height: 3 };
    const repainted = (await fillsOf(el, undefined, { damage: strip })).filter(
      (f) => f.style === parseColor('#0d0d0d'),
    );
    assert.strictEqual(repainted.length, 1, 'the strip repaints it');
    const height = (source: string) =>
      render(source).then(
        ({ node }) =>
          (view(node) as unknown as { _documentHeight: number })
            ._documentHeight,
      );
    assert.strictEqual(
      await height(page('0 8px 0 #0d0d0d')),
      await height(page('none')),
    );
  },
);

test('a blurred shadow is a shadowed fill of a shape the context draws from a tile', async () => {
  // <Html> baked each shadow on a surface of its own, keyed on the part of
  // it a paint reached: every strip a scroll exposed across a shadow baked
  // a new one, which on a 2x display was most of each frame. The context
  // now draws a rect's or a rounded rect's shadow from a tile it keeps
  // (react-x11, ntk/shadow-tiles), and asks only that the shape be one it
  // knows: a rect, a roundRect, or a rect less a roundRect filled evenodd.
  const card =
    '<div style="width:100px;height:40px;margin:10px;background:#fff;' +
    'border-radius:8px;box-shadow:0 4px 6px -1px rgb(0 0 0 / 0.1)"></div>';
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      card.repeat(3) +
      '<div style="width:100px;height:40px;margin:10px;' +
      'box-shadow:0 4px 6px -1px rgb(0 0 0 / 0.1)"></div>' +
      '<div style="width:100px;height:40px;margin:10px;border-radius:6px;' +
      'border-top-left-radius:20px 10px;box-shadow:inset 0 0 12px #f00"></div>',
  );
  const keys: string[] = [];
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops, {
    cached: (key) => {
      keys.push(key);
      return {};
    },
  });
  assert.deepStrictEqual(keys, [], 'nothing baked of its own');
  const shadows = ops.filter(
    (op): op is { op: 'fill' } & Fill => op.op === 'fill' && !!op.shadow,
  );
  assert.strictEqual(shadows.length, 5, 'one fill a shadow');
  // each card's: its rounded rect less the spread, 4px down, thrown back
  // from clear of the window by the shadow's offset
  for (const [i, y] of [10, 60, 110].entries()) {
    const s = shadows[i];
    assert.deepStrictEqual(
      [s.x + s.shadow!.x, s.y, s.w, s.h, s.radii],
      [11, y + 5, 98, 38, [7, 7, 7, 7]],
      `card ${i}`,
    );
    assert.ok(s.x + s.w < 0, 'the shape itself is off the window');
  }
  // the box that shows what is behind it is a plain rect, clipped out of it
  assert.strictEqual(shadows[3].radii, null);
  const at = ops.indexOf(shadows[3]);
  assert.ok(
    ops.slice(0, at).some((op) => op.op === 'clip'),
    'a clip around the fourth',
  );
  // the inset one: a frame, a rect less a rounded rect filled evenodd, its
  // hole the padding box with the box's corners — the elliptical one as a
  // point, the circular ones as the numbers they always were
  const inset = shadows[4];
  assert.strictEqual(inset.rule, 'evenodd');
  assert.deepStrictEqual(inset.inner!.radii, [{ x: 20, y: 10 }, 6, 6, 6]);
  assert.strictEqual(inset.shadow!.blur, 12);
});

test('the shadow cache keeps a surface per key, the oldest given up first', async () => {
  const result = await renderX11(h('box', { 'data-testname': 'b' }), {
    width: 20,
    height: 20,
  });
  const app = (screen.getByTestName('b') as unknown as { app: unknown }).app;
  const cache = new SurfaceCache(app, 400);
  let drawn = 0;
  const draw = () => {
    drawn += 1;
  };
  const a = cache.get('a', 10, 10, draw);
  assert.ok(a, 'a surface');
  assert.strictEqual(cache.get('a', 10, 10, draw), a);
  assert.strictEqual(drawn, 1, 'drawn once');
  // one larger than a quarter of the budget is not made
  assert.strictEqual(cache.get('big', 11, 10, draw), null);
  // four more of 100 pixels: the first is given up for the fifth
  for (const key of ['b', 'c', 'd', 'e']) cache.get(key, 10, 10, draw);
  assert.strictEqual(drawn, 5);
  cache.get('a', 10, 10, draw);
  assert.strictEqual(drawn, 6, 'drawn again');
  cache.destroy();
  void result;
});

test("border-image's shorthand and longhands are read", async () => {
  // none of them was (CSS Backgrounds 3, 6)
  const { node } = await render(
    '<div id="a" style="border-image:url(a.png) 27 fill / 10px 2 / 5 round space">' +
      '</div>' +
      '<div id="b" style="border-image:linear-gradient(red,blue) fill 10% 20 / / 3px">' +
      '</div>' +
      '<div id="c" style="border-image-source:url(c.png);border-image-slice:1 2;' +
      'border-image-width:auto 50%;border-image-repeat:repeat;' +
      'border-image-slice:-1"></div>' +
      '<div id="d" style="border-image:url(a.png) 27 / -1px"></div>',
  );
  const el = view(node);
  const image = (id: string) =>
    (boxOf(el, id) as unknown as { style: { borderImage: BorderImage } }).style
      .borderImage;
  assert.deepStrictEqual(image('a'), {
    source: 'a.png',
    sourceText: 'url(a.png)',
    slice: [27, 27, 27, 27],
    fill: true,
    width: [10, { times: 2 }, 10, { times: 2 }],
    outset: [{ times: 5 }, { times: 5 }, { times: 5 }, { times: 5 }],
    repeat: ['round', 'space'],
  });
  const b = image('b');
  assert.ok(b.source && typeof b.source === 'object', 'a gradient');
  assert.deepStrictEqual(
    [b.slice, b.fill, b.width, b.outset],
    [
      [{ pct: 10 }, 20, { pct: 10 }, 20],
      true,
      NO_BORDER_IMAGE.width,
      [3, 3, 3, 3],
    ],
  );
  const c = image('c');
  // a negative slice is none, and the one before it stands
  assert.deepStrictEqual(
    [c.source, c.slice, c.width, c.repeat],
    [
      'c.png',
      [1, 2, 1, 2],
      ['auto', { pct: 50 }, 'auto', { pct: 50 }],
      ['repeat', 'repeat'],
    ],
  );
  assert.strictEqual(image('d'), NO_BORDER_IMAGE, 'a negative width is none');
});

test("a border image's width or outset from a math function is held to nought, where it was none", async () => {
  // CSS Values 4, 10.12: `calc()` below nought is nought where the value
  // may not be negative, and a length beside a percentage may come below it
  // only where it is drawn
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="a" style="border:10px solid;width:40px;height:20px;' +
      'border-image:url(a.png) 5 / calc(10% - 30px) 10px / calc(-1px) calc(2 * 1)"></div>',
  );
  const el = view(node);
  const image = (
    boxOf(el, 'a') as unknown as { style: { borderImage: BorderImage } }
  ).style.borderImage;
  assert.deepStrictEqual(image.width, [
    { pct: 10, px: -30 },
    10,
    { pct: 10, px: -30 },
    10,
  ]);
  assert.deepStrictEqual(image.outset, [0, { times: 2 }, 0, { times: 2 }]);
  const ops: PaintOp[] = [];
  await fillsOf(el, ops, {
    backgroundImageFor: () => ({ image: {}, width: 15, height: 15, ratio: 1 }),
  });
  const images = ops.flatMap((op) =>
    op.op === 'image' ? [[op.x, op.y, op.w, op.h]] : [],
  );
  // the top and the bottom are 10% of 40px less 30px, nothing, and no piece
  // is drawn turned inside out
  assert.ok(images.length > 0, 'the sides are drawn');
  for (const [, , w, h] of images) assert.ok(w >= 0 && h >= 0, `${w} by ${h}`);
  assert.ok(
    images.some(([x, , w]) => x === -20 && w === 10),
    JSON.stringify(images),
  );
});

test('a border image is cut into nine and drawn over the border', async () => {
  // It was not read: the border was drawn as its style said. The corners
  // are scaled into theirs, the edges along their sides, the middle drawn
  // for `fill`, and the border's own style not at all (CSS Backgrounds 3,
  // 6.2)
  const draw = async (style: string) => {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        `<div style="border:10px solid #fe0000;${style}"></div>`,
    );
    const ops: PaintOp[] = [];
    const fills = await fillsOf(view(node), ops, {
      backgroundImageFor: () => ({
        image: {},
        width: 15,
        height: 15,
        ratio: 1,
      }),
    });
    assert.ok(!fills.some((f) => f.style === parseColor('#fe0000')));
    return ops.flatMap((op) =>
      op.op === 'image' ? [[...(op.src ?? []), op.x, op.y, op.w, op.h]] : [],
    );
  };
  assert.deepStrictEqual(
    await draw('width:40px;height:20px;border-image:url(a.png) 5 fill'),
    [
      [0, 0, 5, 5, 0, 0, 10, 10],
      [10, 0, 5, 5, 50, 0, 10, 10],
      [0, 10, 5, 5, 0, 30, 10, 10],
      [10, 10, 5, 5, 50, 30, 10, 10],
      [5, 0, 5, 5, 10, 0, 40, 10],
      [5, 10, 5, 5, 10, 30, 40, 10],
      [0, 5, 5, 5, 0, 10, 10, 20],
      [10, 5, 5, 5, 50, 10, 10, 20],
      [5, 5, 5, 5, 10, 10, 40, 20],
    ],
  );
  // slices that overlap leave each corner all of its own, and no edges
  assert.deepStrictEqual(
    await draw('width:40px;height:20px;border-image:url(a.png) 10'),
    [
      [0, 0, 10, 10, 0, 0, 10, 10],
      [5, 0, 10, 10, 50, 0, 10, 10],
      [0, 5, 10, 10, 0, 30, 10, 10],
      [5, 5, 10, 10, 50, 30, 10, 10],
    ],
  );
  // `round` fits whole tiles along the top, and `space` sets them apart
  // down the sides, the tile the slice scaled to the side's width
  const tiles = await draw(
    'width:45px;height:26px;border-image:url(a.png) 5 / 10px round space',
  );
  assert.deepStrictEqual(
    tiles
      .filter((t) => t[5] === 0 && t[4] > 0 && t[4] < 55)
      .map((t) => [t[4], t[6]]),
    [
      [10, 9],
      [19, 9],
      [28, 9],
      [37, 9],
      [46, 9],
    ],
  );
  assert.deepStrictEqual(
    tiles
      .filter((t) => t[4] === 0 && t[5] > 0 && t[5] < 36)
      .map((t) => [t[5], t[7]]),
    [
      [12, 10],
      [24, 10],
    ],
  );
});

metric(
  'a border image under image-rendering: pixelated is scaled to the nearest pixel',
  async () => {
    // CSS Images 3, 6.1 is every image's, a border image's too, and each of
    // its pieces was drawn smooth: two columns blended where a 64px slice
    // scaled to 80 met its neighbour (css-borders/border-image-repeat-
    // round-003 and its stretch twins, css-images/image-rendering-border-
    // image). ntk's context has no smoothing switch, so a piece is copied
    // and scaled here. A 4 by 4 image, red then blue, stretched across 40
    const image = pixelsPng(4, 4, (x) => (x < 2 ? [255, 0, 0] : [0, 0, 255]));
    const { result } = await renderWithBytes(
      '<style>body{margin:0}div{width:40px;height:20px;' +
        'border-image:url(i.png) 0 fill}</style>' +
        '<div style="image-rendering:pixelated"></div><div></div>',
      { 'i.png': image },
    );
    const row = await pixelsIn(result.ctx, {
      x: 0,
      y: 5,
      width: 40,
      height: 1,
    });
    const at = (x: number) => [...row.slice(x * 4, x * 4 + 3)];
    assert.deepStrictEqual(at(19), [255, 0, 0], 'the last red column');
    assert.deepStrictEqual(at(20), [0, 0, 255], 'the first blue one');
    // and smooth without it, across the seam
    const smooth = await pixelsIn(result.ctx, {
      x: 0,
      y: 25,
      width: 40,
      height: 1,
    });
    assert.ok(
      smooth[19 * 4] < 255 && smooth[19 * 4 + 2] > 0,
      'smooth: the seam blends',
    );
  },
);

test('a border is as wide as the whole device pixels it covers', async () => {
  // Snapped as a border width (CSS Values 4): down to the pixel, and a
  // hairline up to one — two borders of 49.75px left their box half a
  // pixel, which painted nothing, where a browser leaves two
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="a" style="box-sizing:border-box;height:100px;' +
      'border-top:49.75px solid;border-bottom:49.75px solid"></div>' +
      '<div id="b" style="border:0.25px solid;outline:1.9px solid"></div>',
  );
  const el = view(node);
  type Bordered = {
    borderTop: number;
    borderBottom: number;
    borderLeft: number;
  };
  const a = boxOf(el, 'a') as unknown as Bordered;
  assert.deepStrictEqual([a.borderTop, a.borderBottom], [49, 49]);
  const b = boxOf(el, 'b') as unknown as Bordered & { style: ComputedStyle };
  assert.deepStrictEqual([b.borderLeft, b.style.outlineWidth], [1, 1]);
});

test('a border image runs a longhand at a time, and one whose sides are of other kinds goes over at the half-way point', () => {
  // CSS Backgrounds 3, 6: `50%` to `100` slices are of two kinds, and went
  // as though the number were pixels; a width of a length runs beside a
  // percentage, and a multiple of the border only beside a multiple
  const image = (over: Partial<BorderImage>): BorderImage => ({
    ...NO_BORDER_IMAGE,
    ...over,
  });
  const pct = { pct: 50 };
  const slice = (s: BorderImage['slice'][number]) =>
    [s, s, s, s] as BorderImage['slice'];
  const a = image({ slice: slice(pct) });
  const b = image({ slice: slice(100) });
  assert.strictEqual(interpolateField('borderImage', a, b, 0.3), undefined);
  const width = (w: BorderImage['width'][number]) =>
    [w, w, w, w] as BorderImage['width'];
  // the slice goes over while the width runs
  const c = image({ slice: slice(pct), width: width(10) });
  const d = image({ slice: slice(100), width: width(20) });
  const mid = interpolateField('borderImage', c, d, 0.3) as BorderImage;
  assert.deepStrictEqual(mid.slice, c.slice);
  assert.strictEqual(mid.width[0], 13);
  // a length beside a percentage runs, a multiple beside a length does not
  const e = image({ width: width(10) });
  const f = image({ width: width({ pct: 20 }) });
  assert.deepStrictEqual(
    (interpolateField('borderImage', e, f, 0.5) as BorderImage).width[0],
    { pct: 10, px: 5 },
  );
  const g = image({ width: width({ times: 2 }) });
  assert.strictEqual(interpolateField('borderImage', e, g, 0.5), undefined);
  // and nothing runs below nought
  const h = image({ slice: slice(0) });
  const i = image({ slice: slice(20) });
  assert.strictEqual(
    (interpolateField('borderImage', h, i, -0.3) as BorderImage).slice[0],
    0,
  );
});

test('a border-radius takes a calculation, divisions and all, held to the range', async () => {
  // CSS Values 4, 10.12: the `/` in a calculation ended the radii across,
  // and one out of the range was none. Each is Chrome's, over a `7px`
  const cases: [string, string, string][] = [
    ['calc(-10px)', '0px', '0px'],
    ['calc(-10px) calc(4px)', '0px', '4px'],
    ['-10px', '7px', '7px'],
    ['calc(1/2 * 10px)', '5px', '5px'],
    ['calc(1/2 * 10px) / calc(1/4 * 8px)', '5px 2px', '5px 2px'],
    [
      'calc((1/32 * 100%) + 5px) 3px / calc(1/16 * 100%) 2px',
      'calc(3.125% + 5px) 6.25%',
      '3px 2px',
    ],
    ['min(3px, -2px)', '0px', '0px'],
    ['10px / calc(-1px)', '10px 0px', '10px 0px'],
    ['10px / -1px', '7px', '7px'],
    ['calc(10px) / / 2px', '7px', '7px'],
    ['calc(1px / 2) / 3px', '0.5px 3px', '0.5px 3px'],
    ['10px/', '7px', '7px'],
    ['calc(-10%)', '0%', '0%'],
    ['-10%', '7px', '7px'],
  ];
  const { node } = await render(
    cases
      .map(
        ([value], i) =>
          `<div id="c${i}" style="border-radius:7px;border-radius:${value}"></div>`,
      )
      .join(''),
  );
  const el = view(node);
  cases.forEach(([value, left, right], i) => {
    const style = el.computedStyle(findById(el.document, `c${i}`)!)!;
    assert.deepStrictEqual(
      [style['border-top-left-radius'], style['border-top-right-radius']],
      [left, right],
      value,
    );
  });
});

test("a corner's radius part of the way between two is no less than nothing", () => {
  // CSS Backgrounds 3, 5.1, as WPT's `border-radius-interpolation` has it:
  // an easing that overshoots ran 10px to 50px at -0.3 to -2px
  assert.deepStrictEqual(
    interpolateField('borderRadius', [10, 10, 0, 0], [50, 50, 20, 20], -0.3),
    [0, 0, 0, 0],
  );
  assert.deepStrictEqual(
    interpolateField(
      'borderRadiusY',
      [{ pct: 10 }, 0, 0, 0],
      [{ pct: 50 }, 0, 0, 0],
      -0.3,
    ),
    [{ pct: 0 }, 0, 0, 0],
  );
  // a length beside a percentage is held to nothing where it is drawn
  assert.deepStrictEqual(
    interpolateField(
      'borderRadius',
      [10, 0, 0, 0],
      [{ pct: 100 }, 0, 0, 0],
      -0.5,
    ),
    [{ pct: -50, px: 15 }, 0, 0, 0],
  );
  assert.deepStrictEqual(
    interpolateField('borderRadius', [10, 0, 0, 0], [50, 0, 0, 0], 0.5),
    [30, 0, 0, 0],
  );
});

metric(
  "an inset or outset border in a vertical writing mode is lit on the page's top and left",
  async () => {
    // CSS Backgrounds 3, 4.2, as all three engines shade them (WPT's
    // table-cell-valign-001): a box laid out in a vertical flow's frame is
    // drawn turned with it, and its own top was shaded at the page's right
    const { result } = await render(
      '<style>body{margin:0}' +
        '.b{width:20px;height:20px;border:4px outset rgb(0,128,0)}</style>' +
        '<div style="writing-mode:vertical-lr"><div class="b"></div></div>' +
        '<div style="height:20px"></div>' +
        '<table style="writing-mode:vertical-rl;border:4px inset rgb(0,128,0);' +
        'border-spacing:0"><tr><td style="width:20px;height:20px;padding:0">' +
        '</td></tr></table>',
    );
    const at = async (x: number, y: number) =>
      [...(await pixelsIn(result.ctx, { x, y, width: 1, height: 1 }))]
        .slice(0, 3)
        .join(',');
    // the box in the frame, 28px across, at the page's corner
    const top = await at(14, 1);
    const left = await at(1, 14);
    const bottom = await at(14, 26);
    const right = await at(26, 14);
    assert.notStrictEqual(top, bottom, 'two shades');
    assert.strictEqual(left, top, 'outset: the left lit as the top is');
    assert.strictEqual(right, bottom, 'and the right shadowed as the bottom');
    // and a vertical table's own borders, which its frame draws
    const y = 48;
    assert.strictEqual(
      await at(1, y + 14),
      await at(14, y + 1),
      'inset: the left shadowed as the top is',
    );
    assert.strictEqual(await at(26, y + 14), await at(14, y + 26));
    assert.notStrictEqual(await at(14, y + 1), await at(14, y + 26));
  },
);

metric(
  "a 3D border's corner keeps what is under it out where its sides meet",
  async () => {
    // two antialiased halves of a corner's pixel let a quarter of the
    // background through them: red showed at each corner of an inset cell
    // over a background (WPT's table-cell-valign-003)
    const { result } = await render(
      '<style>body{margin:0}</style><div style="width:20px;height:20px;' +
        'background:rgb(255,0,0);border:1px inset rgb(0,128,0)"></div>',
    );
    for (const [x, y] of [
      [21, 0],
      [0, 21],
      [0, 0],
      [21, 21],
    ]) {
      const [red] = await pixelsIn(result.ctx, { x, y, width: 1, height: 1 });
      assert.strictEqual(red, 0, `no red at ${x},${y}`);
    }
  },
);

test('a border is run at the whole pixels it computes to, and a border image’s percentage is a sum at its end', () => {
  // WPT's border-width-interpolation and border-image-width-interpolation
  assert.equal(interpolateField('borderLeftWidth', 3, 13, -0.25), 1);
  assert.equal(interpolateField('outlineWidth', 3, 13, 0.57), 8);
  assert.equal(interpolateField('borderTopWidth', 3, 13, -1), 0);
  const image = (width: BorderImage['width'][0]): BorderImage => ({
    ...NO_BORDER_IMAGE,
    width: [width, width, width, width],
  });
  const [from, to] = [image({ pct: 10 }), image(20)];
  const width = (q: number) =>
    (interpolateField('borderImage', from, to, q) as typeof from).width[0];
  assert.deepEqual(width(0), { pct: 10 });
  assert.deepEqual(width(1), { pct: 0, px: 20 });
});

test('dashes and dots go round a closed line a whole number of times', () => {
  // a square 60 round by its middle, a rule 4 wide: 8 on and 4 off, five of
  // them; and dots 4 across every 8, seven or eight, whichever is nearer
  const line = [0, 0, 15, 0, 15, 15, 0, 15];
  const dashes = dashPolygons(line, 4, 'dashed');
  assert.equal(dashes.length, 5);
  const xs = dashes[0].filter((_, i) => !(i & 1));
  assert.deepEqual([Math.min(...xs), Math.max(...xs)], [0, 8]);
  assert.equal(dashPolygons(line, 4, 'dotted').length, 8);
  // a thin dotted one is squares, and a dash of it turns a corner
  assert.equal(dashPolygons(line, 2, 'dotted')[0].length, 8);
  const turned = dashes[1];
  assert.ok(Math.max(...turned.filter((_, i) => i & 1)) > 2, 'down the side');
  assert.equal(
    dashPolygons(line, 4, 'dashed', (x) => x > 20).length,
    0,
    'none where none is wanted',
  );
});

test('a dashed, a dotted and a double border follow the corners of a rounded box', async () => {
  // each was drawn straight, with the box's square corners
  for (const style of ['dashed', 'dotted', 'double']) {
    const { pixel } = await shapedPage(
      `<div style="margin:20px;width:80px;height:80px;border:10px ${style} #0000ff;border-radius:50px"></div>`,
    );
    assert.equal(pixel(22, 22), 'ground', `${style}: the corner is empty`);
    // the ring, from 40 to 50 out from the middle at 70,70
    let inked = 0;
    for (let a = 0; a < 90; a += 1) {
      const t = (a / 180) * Math.PI;
      const r = style === 'double' ? 49 : 45;
      if (pixel(70 - r * Math.cos(t), 70 - r * Math.sin(t)) === 'blue')
        inked += 1;
    }
    const [least, most] = {
      dashed: [45, 75],
      dotted: [30, 60],
      double: [85, 90],
    }[style] as number[];
    assert.ok(inked >= least && inked <= most, `${style}: ${inked} of 90`);
  }
});

test('the outline of a border shape goes round the shape, and a press outside it is not on the box', async () => {
  // WPT's border-shape-outline-offset and border-shape-circle-hit-test
  const { pixel, el } = await shapedPage(
    '<div id="a" style="margin:20px;width:100px;height:100px;border-shape:circle(50px);' +
      'outline:4px solid #0000ff;outline-offset:6px"></div>',
  );
  // 56 to 60 from the middle at 70,70, on the diagonal and across
  const d = 58 / Math.SQRT2;
  assert.equal(pixel(70 - d, 70 - d), 'blue');
  assert.equal(pixel(70, 12), 'blue');
  assert.equal(pixel(12, 12), 'ground', 'not round the border box');
  assert.equal(pixel(70, 17), 'ground', 'the offset');
  const at = (x: number, y: number) =>
    el.elementAtPoint(el.abs.x + x, el.abs.y + y)?.attribs.id ?? null;
  assert.equal(at(70, 70), 'a');
  assert.equal(at(24, 24), null, 'its border box’s corner');
});

test('a border shape computes to its shapes, each box it has by default left out, and runs shape by shape', () => {
  // WPT's border-shape-computed and border-shape-animation
  const shapeOf = (value: string) =>
    parseBorderShape(value, { em: 16, rem: 16, vw: 1, vh: 1, scale: 1 })!;
  for (const [value, read] of [
    ['circle()', 'circle()'],
    ['circle() border-box', 'circle() border-box'],
    ['circle() border-box circle() padding-box', 'circle() circle()'],
    ['circle() half-border-box circle() half-border-box', 'circle()'],
    [
      'polygon(10px 10px, 50px 10px, 10px 50px) inset(1px 2px) content-box',
      'polygon(10px 10px, 50px 10px, 10px 50px) inset(1px 2px) content-box',
    ],
  ]) {
    assert.equal(borderShapeText(shapeOf(value), 1), read, value);
  }
  const half = interpolateField(
    'borderShape',
    shapeOf('circle(20px at 10px 20px) circle(10px at 10px 20px)'),
    shapeOf('circle(40px at 30px 40px) circle(20px at 30px 40px)'),
    0.5,
  ) as BorderShape;
  assert.equal(
    borderShapeText(half, 1),
    'circle(30px at 20px 30px) circle(15px at 20px 30px)',
  );
  assert.equal(
    interpolateField(
      'borderShape',
      shapeOf('circle()'),
      shapeOf('inset(1px)'),
      0.5,
    ),
    undefined,
  );
});

test('a border image goes over to another at the half-way point, and no gradient runs into another', () => {
  // CSS Backgrounds 3, 5.1: an image is discrete (WPT's border-image-source-
  // interpolation, down further since #4654, which ran one at either end)
  const stops = (a: string, b: string) => [{ color: a }, { color: b }];
  const image = (angle: number, a: string, b: string, slice: number) =>
    ({
      ...NO_BORDER_IMAGE,
      source: { kind: 'linear', angle, stops: stops(a, b) },
      sourceText: `linear-gradient(${angle}deg, ${a}, ${b})`,
      slice: [slice, slice, slice, slice],
    }) as unknown as BorderImage;
  const from = image(-45, '#ff0000', '#ffff00', 10);
  const to = image(45, '#0000ff', '#ffa500', 10);
  // nothing in the two runs, so a transition does not run on it
  assert.equal(interpolateField('borderImage', from, to, 0.3), undefined);
  assert.equal(interpolateField('borderImage', from, to, 0), from);
  assert.equal(interpolateField('borderImage', from, to, 1), to);
  // and where the slice runs, the image goes over beside it
  const wide = image(45, '#0000ff', '#ffa500', 30);
  const at = (q: number) =>
    interpolateField('borderImage', from, wide, q) as BorderImage;
  assert.deepEqual(at(0.25).slice, [15, 15, 15, 15]);
  assert.equal(at(0.25).source, from.source);
  assert.equal(at(0.25).sourceText, from.sourceText);
  assert.deepEqual(at(0.75).slice, [25, 25, 25, 25]);
  assert.equal(at(0.75).source, wide.source);
  assert.equal(at(0.75).sourceText, wide.sourceText);
});

test("a side's corners are set together, by the writing mode where the side is logical", async () => {
  // WPT css-borders/corner-shape/corner-block-start-writing-modes
  const { node } = await render(
    '<style>div{border-radius:1px}' +
      '#a{corner-top:bevel 10px 20px / 5px}' +
      '#b{writing-mode:vertical-rl;corner-block-start:scoop 10px 20px}' +
      '#c{direction:rtl;border-inline-start-radius:10px 20px}' +
      '#d{--r:notch 9px;corner:var(--r)}' +
      '#e{corner:bevel 9px;corner:inherit}</style>' +
      '<div id="a"></div><div id="b"></div><div id="c"></div><div id="d"></div>' +
      '<div id="e"></div>',
  );
  const el = view(node);
  const read = (id: string): Record<string, string> =>
    el.computedStyle(findById(el.document, id)!)!;
  const notch = 'superellipse(-infinity)';
  assert.equal(
    read('a')['border-radius'],
    '10px 20px 1px 1px / 5px 5px 1px 1px',
  );
  assert.equal(read('a')['corner-top'], 'superellipse(0) 10px 20px / 5px');
  assert.equal(read('b')['border-radius'], '1px 10px 20px 1px');
  assert.equal(read('b')['corner-right-shape'], 'superellipse(-1)');
  assert.equal(read('b')['corner-start-start-shape'], 'superellipse(-1)');
  assert.equal(read('c')['border-radius'], '1px 10px 20px 1px');
  assert.equal(read('c')['border-right-radius'], '10px 20px');
  assert.equal(read('d')['corner'], `${notch} 9px`);
  assert.equal(read('e')['corner'], '0px');
});
