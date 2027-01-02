// <Html> — backgrounds: images, gradients, layers, their size, position and
// clip.
import { afterEach, test } from 'node:test';
import { PNG } from 'pngjs';
import { mulberry32 } from '../mulberry32.js';
import {
  crc32,
  crcsMended,
  decodePartialPng,
  keyMasked,
} from '../../src/html/png-partial.js';
import assert from 'node:assert';
import {
  act,
  cleanup,
  expectPixel,
  isNear,
  pixelAt,
  renderX11,
  screen,
  waitFor,
} from 'react-x11/test';
import { parseColor } from '../../src/html/css/values.js';
import { specifiedValue } from '../../src/html/css/specified.js';
import { absoluteImageText } from '../../src/html/css/image-text.js';
import { backgroundImageText, cssomStyle } from '../../src/html/computed.js';
import { blend, mixIn, rgbaOf } from '../../src/html/css/color.js';
import type { ComputedStyle } from '../../src/html/css/style.js';
import { SvgDrawing } from '../../src/html/svg.js';
import { gradientLinesOn } from '../../src/html/paint.js';
import {
  FONTS,
  RED_PNG,
  SVG_NS,
  boxOf,
  bytesApart,
  fillsIn,
  fillsOf,
  findById,
  h,
  imagesIn,
  metric,
  pixelsIn,
  pathsOf,
  pixelsPng,
  render,
  render2x,
  renderAsking,
  rebuilt,
  renderWithBytes,
  renderWithImages,
  snapshot,
  solidPng,
  svgBytes,
  treeOf,
  view,
  windingAt,
  drawnApart,
} from './harness.js';
import type { Fill, PaintOp } from './harness.js';
import { Html } from '../../src/index.js';
import type { DrawnNode } from 'react-x11';
import type {
  HtmlViewNode,
  ResourceRequest,
  ResourceResult,
} from '../../src/html/index.js';

afterEach(cleanup);

test('a background-position keyword says which axis it is on', async () => {
  const { node } = await render(
    '<div id="a" style="background-position:bottom"></div>' +
      '<div id="b" style="background-position:top right"></div>' +
      '<div id="c" style="background:url(x.png) repeat-x left 10px"></div>',
  );
  const el = view(node);
  const at = (id: string) => {
    const s = (
      boxOf(el, id) as unknown as {
        style: { backgroundPositionX: unknown; backgroundPositionY: unknown };
      }
    ).style;
    return [s.backgroundPositionX, s.backgroundPositionY];
  };
  assert.deepStrictEqual(at('a'), [{ pct: 50 }, { pct: 100 }], 'alone');
  assert.deepStrictEqual(at('b'), [{ pct: 100 }, { pct: 0 }], 'either order');
  assert.deepStrictEqual(at('c'), [{ pct: 0 }, 10], 'in the shorthand');
});

test('background-attachment is read, in its longhand and the shorthand', async () => {
  // `fixed` positions the image against the viewport, the element, rather
  // than the box (CSS 2.1 14.2.1); the shorthand sets it back to `scroll`
  const { node } = await render(
    '<div id="a" style="background-attachment:fixed"></div>' +
      '<div id="b" style="background:url(x.png) fixed repeat-x"></div>' +
      '<div id="c" style="background-attachment:fixed;background:red"></div>',
  );
  const el = view(node);
  const of = (id: string) =>
    (boxOf(el, id) as unknown as { style: { backgroundAttachment: string } })
      .style.backgroundAttachment;
  assert.deepStrictEqual(['a', 'b', 'c'].map(of), ['fixed', 'fixed', 'scroll']);
});

metric(
  'a background image is placed, repeated and clipped as CSS says',
  async () => {
    // Parsed and never drawn: background-image had no request and no paint.
    const ctx = await renderWithImages(
      '<style>body{margin:0}div{width:60px;height:30px;' +
        'background:#00ff00 url(red.png) no-repeat 20px 10px}' +
        '.x{background-repeat:repeat-x;background-position:0 0}</style>' +
        '<div></div><div class="x"></div>',
    );
    await expectPixel(ctx, 25, 15, '#ff0000', {
      message: 'the tile, at 20,10',
    });
    await expectPixel(ctx, 5, 5, '#00ff00', {
      message: 'the colour around it',
    });
    await expectPixel(ctx, 45, 15, '#00ff00', {
      message: 'no-repeat: one tile',
    });
    // repeat-x: a row of tiles across the second box, and nothing under them
    await expectPixel(ctx, 55, 35, '#ff0000', { message: 'repeated across' });
    await expectPixel(ctx, 55, 50, '#00ff00', { message: 'one row only' });
  },
);

metric(
  'a repeated background image is tiled on a context that answers createPattern with null',
  async (t) => {
    // The Wayland backend's 2d context has no patterns yet and answers
    // null, as canvas does for a source it cannot use; set as the fill, it
    // painted the tiles' whole area black there, and threw on X11.
    const proto = Object.getPrototypeOf(
      (await render('<div></div>')).result.ctx,
    ) as { createPattern(image: unknown, repetition: string): unknown };
    await cleanup();
    t.mock.method(proto, 'createPattern', () => null);
    const ctx = await renderWithImages(
      '<style>body{margin:0}div{width:60px;height:30px;' +
        'background:#00ff00 url(red.png) repeat-x 0 0}</style><div></div>',
    );
    await expectPixel(ctx, 5, 5, '#ff0000', { message: 'the first tile' });
    await expectPixel(ctx, 55, 5, '#ff0000', { message: 'repeated across' });
    await expectPixel(ctx, 55, 25, '#00ff00', { message: 'one row only' });
  },
);

metric(
  "a table row's gradient is painted, placed against the row and seen through its cells",
  async () => {
    // CSS 2.1 17.5.1: a row's background is painted in its cells' areas and
    // placed against the row's own box, a gradient as an image is. A
    // gradient alone was no background (`paintsPart` asked for a colour or
    // an image), and placed against each cell it would be drawn once a cell
    // (css-backgrounds/background-image-table-cells-straddling-no-repeat)
    const table = (left: number, position: string) =>
      `<table style="border-spacing:0;margin-left:${left}px">` +
      '<tr style="background-image:linear-gradient(#00ff00,#00ff00);' +
      `background-position:${position};background-repeat:no-repeat;` +
      'background-size:100px 100px">' +
      '<td style="padding:0;height:100px;width:150px"></td>' +
      '<td style="padding:0;height:100px;width:50px"></td></tr></table>';
    const { result } = await render(
      '<style>body{margin:0}</style>' +
        table(0, '0 0') +
        table(0, '100px 0') +
        table(-100, '100px 0'),
      400,
    );
    const across = async (y: number) => {
      const out: number[] = [];
      for (const x of [5, 60, 120, 180]) {
        const [r, g] = await pixelAt(result.ctx, x, y);
        out.push(r === 0 && g === 255 ? 1 : 0);
      }
      return out;
    };
    assert.deepStrictEqual(
      await across(50),
      [1, 1, 0, 0],
      'from the row start',
    );
    // across the boundary between the cells, once
    assert.deepStrictEqual(await across(150), [0, 0, 1, 1], 'straddling');
    assert.deepStrictEqual(await across(250), [1, 1, 0, 0], 'pulled left');
  },
);

metric(
  'background-position-x and -y move one axis of each layer, and leave the other',
  async () => {
    // CSS Backgrounds 4, 2.4: each longhand sets one axis of each layer's
    // position, a side with an offset or not, `center`, or a length. The
    // cascade had no case for either, and dropped them: a table part's
    // reference that offsets each cell's image by `background-position-x`
    // drew all of them at the cell's corner
    // (css-tables/tentative/paint/background-image-row-ref.html)
    const g =
      'background-image:linear-gradient(to right,#ff0000 50%,#0000ff 50%);' +
      'background-size:200px 50px;background-repeat:no-repeat';
    const box = (style: string) =>
      `<div style="width:100px;height:50px;${g};${style}"></div>`;
    const { result } = await render(
      '<style>body{margin:0}</style>' +
        box('background-position-x:-100px') +
        box('background-position:-100px 0;background-position-x:0') +
        box('background-position-x:right') +
        box('background-position-x:x-end 0') +
        `<div style="width:100px;height:50px;background-image:linear-gradient(#ff0000 50%,#0000ff 50%);background-size:100px 100px;background-repeat:no-repeat;background-position-y:-50px"></div>` +
        box('background-position:0 0, 0 0;background-position-x:-100px'),
      300,
    );
    const colour = async (x: number, y: number) => {
      const [r, , b] = await pixelAt(result.ctx, x, y);
      return r === 255 && b === 0
        ? 'red'
        : b === 255 && r === 0
          ? 'blue'
          : 'white';
    };
    assert.strictEqual(await colour(50, 25), 'blue', 'x alone moves it');
    assert.strictEqual(await colour(50, 75), 'red', 'set back by x');
    assert.strictEqual(await colour(50, 125), 'blue', 'right is the far end');
    assert.strictEqual(await colour(50, 175), 'blue', 'x-end is right');
    // y alone, x left as it was
    assert.strictEqual(await colour(50, 225), 'blue', 'y moves it up');
    assert.strictEqual(await colour(50, 275), 'blue', 'each layer');
  },
);

test('background-position-x and -y take inherit, initial and unset, the other axis of each layer kept', async () => {
  // a longhand that keeps part of a field takes that part alone: with no
  // FIELD_PARTS entry, `inherit` and its kin went nowhere, and a child
  // inheriting 10px read 0% (WPT's css-transitions
  // properties-value-inherit-001)
  const { node } = await render(
    '<div id="p" style="background-position:10px 20px, 30px 40px">' +
      '<div id="x" style="background-position:1px 2px, 3px 4px;background-position-x:inherit"></div>' +
      '<div id="y" style="background-position:1px 2px, 3px 4px;background-position-y:inherit"></div>' +
      '<div id="i" style="background-position:1px 2px;background-position-x:initial"></div>' +
      '<div id="u" style="background-position:1px 2px;background-position-y:unset"></div>' +
      '</div>',
  );
  const el = view(node);
  const read = (id: string, name: string) =>
    el.computedStyle(findById(el.document, id)!)![name];
  assert.deepStrictEqual(
    ['x', 'y', 'i', 'u'].map((id) => [
      read(id, 'background-position-x'),
      read(id, 'background-position-y'),
    ]),
    [
      ['10px, 30px', '2px, 4px'],
      ['1px, 3px', '20px, 40px'],
      ['0%', '2px'],
      ['1px', '0%'],
    ],
  );
});

metric("the root's background covers the whole canvas", async () => {
  // CSS 2.1 14.2: <body>'s background, where <html> has none, is the
  // canvas's — the margin round the body included — as an email's
  // <body bgcolor> is meant to be.
  const ctx = await renderWithImages(
    '<html><body style="background:#00ff00;margin:20px"><p>x</p></body></html>',
  );
  await expectPixel(ctx, 4, 4, '#00ff00', {
    message: 'inside the body margin',
  });
  await expectPixel(ctx, 100, 110, '#00ff00', {
    message: 'below the document, where the element has grown',
  });
});

test('a background-size calculation out of the range is held to it', async () => {
  // CSS Values 4, 10.12; WPT calc-background-size-1: a negative one was no
  // value, and the image was its own size. Each is Chrome's, over a `7px`,
  // but for the second `auto`, which Firefox and Safari write too
  const cases: [string, string][] = [
    ['calc(50px + 50%) calc(10px - 50%)', 'calc(50% + 50px) calc(-50% + 10px)'],
    ['calc(-10px) 5px', '0px 5px'],
    ['-10px 5px', '7px auto'],
    ['calc(-10%) auto', '0% auto'],
    ['-10% auto', '7px auto'],
    ['calc(10px - 50%)', 'calc(-50% + 10px) auto'],
    ['min(1px, -3px)', '0px auto'],
  ];
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      cases
        .map(
          ([value], i) =>
            `<div id="c${i}" style="background-size:7px;background-size:${value}"></div>`,
        )
        .join('') +
      '<p style="margin:0;height:40px;background:url(a.png) no-repeat;' +
      'background-size:20px calc(10px - 50%)"></p>' +
      '<p style="margin:0;height:40px;background:url(a.png) no-repeat;' +
      'background-size:20px calc(30px - 50%)"></p>',
  );
  const el = view(node);
  cases.forEach(([value, want], i) => {
    assert.strictEqual(
      el.computedStyle(findById(el.document, `c${i}`)!)!['background-size'],
      want,
      value,
    );
  });
  // and one that comes to nothing at the box draws nothing
  const ops: PaintOp[] = [];
  await fillsOf(el, ops, {
    backgroundImageFor: () => ({ image: {}, width: 20, height: 10, ratio: 2 }),
  });
  assert.deepStrictEqual(
    ops.flatMap((op) => (op.op === 'image' ? [[op.w, op.h]] : [])),
    [[20, 10]],
  );
});

metric(
  "a background tile's far edge is snapped where its box's is, at a fraction of a pixel",
  async () => {
    // at 80% zoom a box 504px wide is 403.2 device pixels from x 6.4, its
    // background's edges snapped to 6 and 410; a cover image that size was
    // snapped from the rounded 6 to 409, a column short, and the red under
    // it showed (WPT's background-image-cover-zoomed-1)
    const { result } = await renderWithBytes(
      '<style>body{margin:8px;zoom:80%;background:#fff}' +
        '#p{background:#f00;width:504px;height:252px}' +
        '#c{width:504px;height:252px;background:url(g.png) no-repeat;' +
        'background-size:cover}</style><div id="p"><div id="c"></div></div>',
      { 'g.png': pixelsPng(40, 20, () => [0, 128, 0]) },
      600,
    );
    const column = await pixelsIn(result.ctx, {
      x: 409,
      y: 10,
      width: 1,
      height: 190,
    });
    let red = 0;
    for (let i = 0; i < column.length; i += 4) {
      if (column[i] === 255 && column[i + 1] === 0) red += 1;
    }
    assert.strictEqual(red, 0, 'no red at its last column');
    const [r, g] = await pixelsIn(result.ctx, {
      x: 409,
      y: 100,
      width: 1,
      height: 1,
    });
    assert.deepStrictEqual([r, g], [0, 128], 'the image reaches it');
  },
);

test('background-size is in CSS pixels at 2x', async () => {
  // a length and a percentage are device pixels by the time they are
  // stored, and an image's own size is CSS pixels until it is drawn
  const { node } = await render2x(
    '<style>body{margin:0}div{width:100px;height:100px;' +
      'background:url(x.png) no-repeat}</style>' +
      '<div style="background-size:20px 10px"></div>' +
      '<div style="background-size:contain"></div>' +
      '<div style="background-size:auto 15px"></div>' +
      '<div style="background-size:50%"></div>',
  );
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops, {
    scale: 2,
    backgroundImageFor: () => ({ image: {}, width: 20, height: 10, ratio: 2 }),
  });
  assert.deepStrictEqual(
    ops.flatMap((op) => (op.op === 'image' ? [[op.w, op.h]] : [])),
    [
      [40, 20],
      [200, 100],
      [60, 30],
      [100, 50],
    ],
  );
});

test('a drag drawn cheaper draws a background whose size moves with it on a step: over where it covers, under where it fits, and its own size where it holds', async () => {
  // Each width of a drag sized a photograph that covers its box anew, and
  // drew it resampled at every frame. Sizes 4% apart hold across a few per
  // cent of the drag, and the raster kept of one is copied (`steppedTile`):
  // two widths on one step draw the same size, a side `auto` keeps the
  // image's ratio, and a size the area does not decide is left alone.
  const { node } = await render(
    '<style>body{margin:0}div{height:80px;' +
      'background:url(x.png) center no-repeat}</style>' +
      '<div style="width:300px;background-size:cover"></div>' +
      '<div style="width:302px;background-size:cover"></div>' +
      '<div style="width:300px;background-size:contain"></div>' +
      '<div style="width:300px;background-size:50% auto"></div>' +
      '<div style="width:300px;background-size:30px 20px"></div>',
  );
  let drawn = 0;
  const sizes = async (cheap?: boolean, moved = true) => {
    const ops: PaintOp[] = [];
    await fillsOf(view(node), ops, {
      backgroundImageFor: () => ({
        image: {},
        width: 50,
        height: 40,
        ratio: 1.25,
      }),
      ...(cheap !== undefined && {
        drag: {
          cheap,
          moved: () => moved,
          paused: () => false,
          drawn: () => {
            drawn += 1;
          },
        },
      }),
    });
    return ops.flatMap((op) => (op.op === 'image' ? [[op.w, op.h]] : []));
  };
  const exact = await sizes();
  assert.deepStrictEqual(await sizes(false), exact, 'a drag at rest');
  assert.deepStrictEqual(await sizes(true, false), exact, 'sizes that hold');
  assert.strictEqual(drawn, 0);
  const [cover, wider, contain, half, fixed] = await sizes(true);
  assert.strictEqual(drawn, 4, 'told of each drawn on a step');
  const [w, h] = exact[0];
  assert.ok(cover[0] >= w && cover[1] >= h, `still covers: ${cover}`);
  assert.ok(cover[0] <= w * 1.04 + 1, `within a step: ${cover}`);
  assert.ok(Math.abs(cover[0] / cover[1] - 1.25) < 0.02, 'in its ratio');
  assert.deepStrictEqual(wider, cover, 'a width on the same step');
  assert.ok(
    contain[0] <= exact[2][0] && contain[1] <= exact[2][1],
    `still fits: ${contain}`,
  );
  assert.ok(contain[0] >= exact[2][0] / 1.04 - 1, `within a step: ${contain}`);
  assert.ok(half[0] >= exact[3][0] && half[0] <= exact[3][0] * 1.04 + 1);
  assert.deepStrictEqual(fixed, exact[4], 'a size of its own');
});

metric(
  'a gradient tile as large as its area is placed by a length all the same',
  async () => {
    // CSS Backgrounds 3, 3.6: a length moves a tile whatever its size. A
    // gradient tile as tall as its area, or as wide, was set at the area's
    // edge on that axis, as a percentage would set it, so a `no-repeat`
    // gradient `0 20px` filled its box from the top
    const g = (to: string, position: string) =>
      `<div style="width:100px;height:50px;background:linear-gradient(${to},` +
      `#ff0000,#ff0000) ${position} / 100px 50px no-repeat"></div>`;
    const { result } = await render(
      '<style>body{margin:0}</style>' +
        g('to right', '0 20px') +
        g('to bottom', '20px 0') +
        g('to right', '0 100%'),
      300,
    );
    const red = async (x: number, y: number) => {
      const [r, gr, b] = await pixelAt(result.ctx, x, y);
      return r === 255 && gr === 0 && b === 0;
    };
    assert.ok(!(await red(50, 10)), 'nothing above 20px');
    assert.ok(await red(50, 30), 'the tile from 20px down');
    assert.ok(!(await red(10, 75)), 'nothing left of 20px');
    assert.ok(await red(30, 75), 'the tile from 20px across');
    // a percentage of no room is the area's edge, as it was
    assert.ok(await red(50, 105), 'a percentage');
  },
);

metric(
  "an inline box's background image is drawn, as its colour is",
  async () => {
    // CSS Backgrounds 3: an inline box's background is its images as much
    // as its colour, on each of its fragments. Only its colour was drawn:
    // design 021's resource links, each with an arrow in its left padding,
    // came out as coloured boxes with none
    const { result } = await renderWithBytes(
      '<style>body{margin:0;font:16px/30px sans-serif}p{margin:0}' +
        'span{padding:0 0 0 20px;background:#ffffff url(a.svg) 0 5px ' +
        'no-repeat}</style><p><span>word</span></p>',
      {
        'a.svg': svgBytes(
          `<svg ${SVG_NS} width="10" height="10">` +
            '<rect width="10" height="10" fill="#ff0000"/></svg>',
        ),
      },
    );
    await act();
    const ctx = result.ctx;
    // the image, 10px square at 0 5px of the span's padding box: its top
    // is the span's content area's, which a 30px line puts below the top
    let found = -1;
    for (let y = 0; y < 30 && found < 0; y += 1) {
      const px = await new Promise<Uint8ClampedArray>((ok, fail) =>
        (
          ctx as unknown as {
            getImageData(
              x: number,
              y: number,
              w: number,
              h: number,
              cb: (e: unknown, d: { data: Uint8ClampedArray }) => void,
            ): void;
          }
        ).getImageData(5, y, 1, 1, (e, d) => (e ? fail(e) : ok(d.data))),
      );
      if (px[0] > 200 && px[1] < 60 && px[2] < 60) found = y;
    }
    assert.ok(found >= 0, 'the image is drawn in the padding');
    await expectPixel(ctx, 15, found + 2, '#ffffff', {
      message: 'and no further than its own width',
    });
  },
);

metric(
  "a fragment's implied html paints the canvas, and its body is as tall as it says",
  async () => {
    // A document with neither tag has the root box standing in for its
    // body, and the `<html>` around it implied: what an `html` or `:root`
    // rule gave that `<html>` beyond what it passes down was drawn nowhere
    // — its background, which a reftest's reference sets on a document
    // with no tags at all — and the box took the body's font and colours
    // but not its height, so `html, body { height: 100% }` left a page as
    // short as its text
    const first = await renderWithBytes(
      '<style>:root{background:#00ff00}</style><p>x</p>',
      {},
    );
    await expectPixel(first.result.ctx, 200, 10, '#00ff00', {
      message: "the implied html's background",
    });
    cleanup();
    // a body a quarter of the window tall, and a page taller than it
    const { result } = await renderWithBytes(
      '<style>html{height:100%;background:#00ff00}' +
        'body{margin:0;height:25%;background:#0000ff}div{height:300px}' +
        '</style><div></div>',
      {},
    );
    await expectPixel(result.ctx, 200, 50, '#0000ff', {
      message: "the body's own background",
    });
    await expectPixel(result.ctx, 200, 200, '#00ff00', {
      message: 'the canvas below the body, under what overflows it',
    });
  },
);

metric(
  "an invalid background is dropped whole, and CSS3's forms are kept",
  async () => {
    const { el } = await renderWithBytes(
      '<style>p { background: #00ff00 }' +
        '#a { background: "red" } #b { background: red\\; }' +
        '#c { background: red green } #d { background: red, url(b.png) }' +
        '#e { background: url(a.png) no-repeat right 10px center / cover #fff }' +
        '#f { background: #333 linear-gradient(to right, #fff, #000) }' +
        '#g { background-position: 5px 5px; background: #fff }</style>' +
        '<p id="a">a</p><p id="b">b</p><p id="c">c</p><p id="d">d</p>' +
        '<p id="e">e</p><p id="f">f</p><p id="g">g</p>',
      {},
    );
    const style = (id: string) =>
      (boxOf(el, id) as unknown as { style: Record<string, unknown> }).style;
    // each of these was a background reset to nothing
    for (const id of ['a', 'b', 'c', 'd']) {
      assert.strictEqual(style(id).backgroundColor, '#00ff00', id);
    }
    const e = style('e');
    assert.strictEqual(e.backgroundColor, '#fff');
    assert.strictEqual(e.backgroundImage, 'a.png');
    assert.deepStrictEqual(e.backgroundRepeat, ['no-repeat', 'no-repeat']);
    assert.strictEqual(e.backgroundSize, 'cover');
    assert.deepStrictEqual(e.backgroundPositionX, { pct: 100, px: -10 });
    assert.deepStrictEqual(e.backgroundPositionY, { pct: 50 });
    // a gradient is drawn as nothing, over the colour beside it
    assert.strictEqual(style('f').backgroundColor, '#333');
    // and the shorthand resets what it does not name
    assert.deepStrictEqual(style('g').backgroundPositionX, { pct: 0 });
  },
);

metric('a body with no html tag paints the canvas', async () => {
  const { result } = await renderWithBytes(
    '<body style="background: #00ff00; margin: 20px"><p>x</p></body>',
    {},
  );
  // outside the body's margin, where only the canvas is
  const [r, g, b] = await pixelAt(result.ctx, 4, 4);
  assert.ok(g > 200 && r < 60 && b < 60, `the canvas is green: ${r},${g},${b}`);
});

metric('a body in an html set to be a table paints the canvas', async () => {
  // the body is in an anonymous row and cell there, and the canvas looked
  // for it among the root's children only
  const { result } = await renderWithBytes(
    '<html style="display:table"><body style="position:absolute;' +
      'left:50px;top:50px;width:20px;height:20px;margin:0;' +
      'background:#00ff00"></body></html>',
    {},
  );
  const [r, g, b] = await pixelAt(result.ctx, 4, 4);
  assert.ok(g > 200 && r < 60 && b < 60, `the canvas is green: ${r},${g},${b}`);
});

metric(
  'a background position from the far edge is that far in from it',
  async () => {
    const { result } = await renderWithBytes(
      '<style>body { margin: 0 }</style>' +
        '<div style="width: 100px; height: 40px; ' +
        'background: url(r.png) no-repeat right 20px top 5px"></div>',
      { 'r.png': RED_PNG },
    );
    // the 10px image's right edge twenty pixels in from the box's
    const red = async (x: number, y: number) => {
      const [r, g, b] = await pixelAt(result.ctx, x, y);
      return r > 200 && g < 60 && b < 60;
    };
    await waitFor(async () =>
      assert.ok(await red(75, 10), 'in from the right'),
    );
    assert.ok(!(await red(95, 10)), 'not against the right edge');
    assert.ok(!(await red(75, 2)), 'and five down');
  },
);

test('a gradient reads back as CSSOM writes one, specified and computed', () => {
  // CSS Images 4, 3, as Chromium serializes it: the method after the rest
  // and left out where it is the stops' default, sRGB for legacy colours
  // and Oklab for any other; a direction's, a shape's and a centre's
  // defaults left out; a position across then down
  const specified: [string, string][] = [
    ['linear-gradient(to bottom, blue, green)', 'linear-gradient(blue, green)'],
    [
      'linear-gradient(#0000ff, hwb(120 0 50))',
      'linear-gradient(rgb(0, 0, 255), rgb(0, 128, 0))',
    ],
    [
      'linear-gradient(in lab 30deg, red, blue)',
      'linear-gradient(30deg in lab, red, blue)',
    ],
    [
      'linear-gradient(in srgb to top left, red, 50%, blue)',
      'linear-gradient(to left top, red, 50%, blue)',
    ],
    [
      'linear-gradient(in oklab, color(srgb 1 0 0), blue)',
      'linear-gradient(color(srgb 1 0 0), blue)',
    ],
    [
      'linear-gradient(in oklab, red, blue)',
      'linear-gradient(in oklab, red, blue)',
    ],
    ['linear-gradient(red 0, blue)', 'linear-gradient(red 0px, blue)'],
    [
      'radial-gradient(50px in hsl shorter hue, red, blue)',
      'radial-gradient(50px in hsl, red, blue)',
    ],
    [
      'radial-gradient(in xyz ellipse 50% 40em, red, blue)',
      'radial-gradient(50% 40em in xyz-d65, red, blue)',
    ],
    [
      'radial-gradient(ellipse farthest-corner at center, blue, green)',
      'radial-gradient(blue, green)',
    ],
    [
      'radial-gradient(circle farthest-corner, red, blue)',
      'radial-gradient(circle, red, blue)',
    ],
    [
      'radial-gradient(circle 10px, red, blue)',
      'radial-gradient(10px, red, blue)',
    ],
    [
      'radial-gradient(circle closest-side at top left, red, blue)',
      'radial-gradient(circle closest-side at left top, red, blue)',
    ],
    [
      'radial-gradient(at bottom 10% right 20%, red, blue)',
      'radial-gradient(at right 20% bottom 10%, red, blue)',
    ],
    ['conic-gradient(at center, blue, green)', 'conic-gradient(blue, green)'],
    [
      'conic-gradient(red calc(0deg + 100%), blue)',
      'conic-gradient(red calc(100% + 0deg), blue)',
    ],
    [
      "-webkit-image-set('a.png' 1x, url(b.png) calc(96dpi * 2))",
      'image-set(url("a.png") 1x, url(b.png) calc(2dppx))',
    ],
    [
      'image-set(url(a.png), url(b.png) 2x)',
      'image-set(url(a.png) 1x, url(b.png) 2x)',
    ],
    ['cross-fade( 1% red, green)', 'cross-fade(red 1%, green)'],
  ];
  assert.deepStrictEqual(
    specified.map(([v]) => [v, specifiedValue('background-image', v)]),
    specified,
  );
  const computed: [string, string][] = [
    [
      'linear-gradient(in lab to right bottom, red, blue)',
      'linear-gradient(to right bottom in lab, rgb(255, 0, 0), rgb(0, 0, 255))',
    ],
    [
      'linear-gradient(red 0, blue 1in)',
      'linear-gradient(rgb(255, 0, 0) 0px, rgb(0, 0, 255) 96px)',
    ],
    [
      'radial-gradient(at bottom 10% right 20%, red, blue)',
      'radial-gradient(at 80% 90%, rgb(255, 0, 0), rgb(0, 0, 255))',
    ],
    [
      'radial-gradient(10px 10px at center, red, blue)',
      'radial-gradient(10px 10px, rgb(255, 0, 0), rgb(0, 0, 255))',
    ],
    [
      'radial-gradient(circle -10px at 20px 30px, red, blue)',
      'radial-gradient(0px at 20px 30px, rgb(255, 0, 0), rgb(0, 0, 255))',
    ],
    [
      'conic-gradient(at right 10px top 20px, red, blue)',
      'conic-gradient(at calc(100% - 10px) 20px, rgb(255, 0, 0), rgb(0, 0, 255))',
    ],
    [
      'conic-gradient(from 0deg at 50% 50%, red 0deg, gold 1turn)',
      'conic-gradient(rgb(255, 0, 0) 0deg, rgb(255, 215, 0) 360deg)',
    ],
    [
      "-webkit-image-set(url(a.png) type('image/png'))",
      'image-set(url("a.png") 1dppx type("image/png"))',
    ],
    // a calculation comes to what it computes to: an angle in degrees, and
    // a sum of percentages a percentage, nought or not
    [
      'linear-gradient(calc(0.1turn + 0.15turn), red calc(0%), blue)',
      'linear-gradient(90deg, rgb(255, 0, 0) 0%, rgb(0, 0, 255))',
    ],
    [
      'linear-gradient(calc(200grad - 90deg), red calc(0px), blue)',
      'linear-gradient(90deg, rgb(255, 0, 0) 0px, rgb(0, 0, 255))',
    ],
    [
      'conic-gradient(red calc(50% + 10%), blue calc(30deg + 0.25turn))',
      'conic-gradient(rgb(255, 0, 0) 60%, rgb(0, 0, 255) 120deg)',
    ],
  ];
  assert.deepStrictEqual(
    computed.map(([v]) => [v, backgroundImageText(v)]),
    computed,
  );
  // what a gradient's stops are positioned by is of their type, and a lone
  // stop is a colour
  for (const v of [
    'linear-gradient(top)',
    'linear-gradient(red calc(50% + 30deg), blue)',
    'conic-gradient(from calc(50% + 30deg), red, blue)',
    'conic-gradient(red calc(50% + 0), blue)',
    'cross-fade(calc(1% + 1px) red, green)',
    'image-set(url(a.png) calc(3 * 4))',
  ]) {
    assert.strictEqual(specifiedValue('background-image', v), null, v);
  }
});

test('a gradient computes its relative lengths to CSS pixels, at any display scale', () => {
  // only the cascade knows what an em is, so it is resolved there, and the
  // rest of the computed value as it is read (`absoluteImageText`)
  const ctx = { em: 80, rem: 32, vw: 2000, vh: 1000, scale: 2 };
  const text = absoluteImageText(
    'radial-gradient(ellipse 50% 2em at left 10px top calc(1em + 2px), red, blue), url(a1em.png)',
    ctx,
  );
  assert.strictEqual(
    backgroundImageText(text),
    'radial-gradient(50% 80px at 10px 42px, rgb(255, 0, 0), rgb(0, 0, 255)), url("a1em.png")',
  );
  const plain = 'linear-gradient(red 10px, blue)';
  assert.strictEqual(absoluteImageText(plain, ctx), plain, 'none to resolve');
});

test('a linear gradient is drawn over the colour, across the box', async () => {
  // CSS Images 3: Tailwind 4's `bg-linear-to-r from-… to-…` is written
  // `linear-gradient(to right in oklab, …)`, and a gradient was drawn as
  // nothing
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:200px;height:100px;background:#ffffff ' +
      'linear-gradient(to right in oklab, #ff0000, #00ff00 40%, #0000ff)">' +
      '</div><div style="width:100px;height:100px;background-image:' +
      'linear-gradient(to top right, #ff0000 20px, #0000ff)"></div>',
  );
  const fills = await fillsOf(view(node));
  const gradients = fills
    .map((f) => f.style as { line?: number[]; stops?: [number, string][] })
    .filter((g) => g && g.line);
  assert.strictEqual(gradients.length, 2);
  const [across, corner] = gradients;
  assert.deepStrictEqual(
    across.line!.map((v) => Math.round(v)),
    [0, 50, 200, 50],
  );
  // mixed in oklab, so drawn as many straight runs (CSS Images 4, 3.5.2),
  // through the stops it was written with
  const at = across.stops!.map(([t]) => t);
  assert.strictEqual(at[0], 0);
  assert.ok(
    at.some((t) => Math.abs(t - 0.4) < 1e-9),
    'the 40% stop',
  );
  assert.strictEqual(at[at.length - 1], 1);
  assert.ok(at.length > 3, `${at.length} stops`);
  // a corner's line is the square's diagonal, its first stop 20px along it
  const [x0, y0, x1, y1] = corner.line!;
  assert.ok(Math.abs(x1 - x0 - 100) < 1e-6 && Math.abs(y0 - y1 - 100) < 1e-6);
  assert.ok(Math.abs(corner.stops![0][0] - 20 / Math.hypot(100, 100)) < 1e-6);
  // and the white is painted under the first one
  assert.ok(fills.some((f) => f.style === parseColor('#ffffff')));
});

test("a gradient's colours mix in the space it names, or oklab for a colour no legacy one, eased by its hints; one stop is that colour", async () => {
  // CSS Images 4, 3.5: each transition of a gradient mixed in another
  // space than sRGB is drawn as straight runs between colours worked out in
  // it, a hint eases the transition, and a single stop fills the box
  const { node } = await render(
    '<style>body{margin:0}div{width:100px;height:10px}</style>' +
      '<div style="background-image:linear-gradient(to right,#ff0000,#0000ff)"></div>' +
      '<div style="background-image:linear-gradient(to right in hsl longer hue,#ff0000,#0000ff)"></div>' +
      '<div style="background-image:linear-gradient(to right,#ff0000,oklch(0.5 0.2 250))"></div>' +
      '<div style="background-image:linear-gradient(to right,#ff0000,25%,#0000ff)"></div>' +
      '<div style="background-image:linear-gradient(#00ff00)"></div>',
  );
  const fills = await fillsOf(view(node));
  const gradients = fills
    .map((f) => f.style as { line?: number[]; stops?: [number, string][] })
    .filter((g) => g && g.line);
  const [plain, longer, modern, hinted, single] = gradients;
  // sRGB and no hint: drawn as written
  assert.strictEqual(plain.stops!.length, 2);
  // hsl the long way round from red to blue is through yellow and green,
  // not through magenta: the middle is green
  const middle = (g: { stops?: [number, string][] }): string =>
    g.stops!.reduce((best, s) =>
      Math.abs(s[0] - 0.5) < Math.abs(best[0] - 0.5) ? s : best,
    )[1];
  const [r, gr, b] = parseRgb(middle(longer));
  assert.ok(gr > r && gr > b, `longer hue's middle ${middle(longer)}`);
  // an oklch() colour mixes in oklab by default
  assert.ok(modern.stops!.length > 2, 'oklab, by default');
  // a hint at 25% puts the transition's middle there
  const at25 = hinted.stops!.reduce((best, s) =>
    Math.abs(s[0] - 0.25) < Math.abs(best[0] - 0.25) ? s : best,
  );
  const [hr, , hb] = parseRgb(at25[1]);
  assert.ok(Math.abs(hr - hb) < 40, `half way at the hint: ${at25[1]}`);
  // one stop: its colour all the way
  assert.deepStrictEqual(
    single.stops!.map(([, c]) => c.toLowerCase()),
    ['#00ff00', '#00ff00'],
  );
});

test("a gradient stop's channel may be a calculation of the element's lengths, and is legacy still", async () => {
  // CSS Values 4, 10.13: `sign(1em)` is resolved with the style, and an
  // `rgb()` or an `hsl()` of it is a legacy colour mixed in sRGB
  const { node } = await render(
    '<style>body{margin:0}div{width:100px;height:10px}</style>' +
      '<div style="background-image:linear-gradient(to right,rgb(calc(255 * sign(1em)),0,0),rgb(0,255,0))"></div>' +
      '<div style="background-image:linear-gradient(to right,#ff0000,hsl(calc(120 * sign(1em)) 100% 50%))"></div>',
  );
  const fills = await fillsOf(view(node));
  const gradients = fills
    .map((f) => f.style as { line?: number[]; stops?: [number, string][] })
    .filter((g) => g && g.line);
  assert.strictEqual(gradients.length, 2);
  for (const g of gradients) {
    // sRGB and no hint: drawn as the two stops written
    assert.strictEqual(g.stops!.length, 2);
    assert.deepStrictEqual(
      g.stops!.map(([, c]) => parseColor(c)),
      [parseColor('#ff0000'), parseColor('#00ff00')],
    );
  }
});

test("a colour's component may be a calculation of the element's lengths, in whatever type it is and however deep", async () => {
  // CSS Values 4, 10.13: only the style knows an `em` or a `cqw`, and the
  // colour was dropped (WPT's color-computed-rgb, -hwb, -lab and
  // contrast-color-function-calc-container)
  const rows: [string, string, string][] = [
    [
      'color',
      'rgb(calc(50% + (sign(1em - 10px) * 10%)) 0% 0% / 50%)',
      'rgba(153, 0, 0, 0.5)',
    ],
    [
      'color',
      'rgba(calc(50 + (sign(1em - 10px) * 10)), 0, 0, 0.5)',
      'rgba(60, 0, 0, 0.5)',
    ],
    [
      'background-color',
      'hwb(calc(110deg + (sign(1em - 10px) * 10deg)) 30% 50% / 0.5)',
      'rgba(77, 128, 77, 0.5)',
    ],
    [
      'border-top-color',
      'lab(calc(50 + (sign(1em - 10px) * 10)) 30 50 / 50%)',
      'lab(60 30 50 / 0.5)',
    ],
    [
      'outline-color',
      'color(srgb 0.5 0 0 / calc(50% + (sign(1em - 30px) * 10%)))',
      'color(srgb 0.5 0 0 / 0.4)',
    ],
    [
      'background-color',
      'contrast-color(color(srgb calc(1 + (sign(20cqw - 10px) * 1)) 0 0))',
      'rgb(255, 255, 255)',
    ],
    // the length is in a part of a sum the colour alone can finish
    [
      'color',
      'rgb(from rgb(100 0 0) calc(r + sign(1em - 1px)) g b)',
      'color(srgb 0.396078 0 0)',
    ],
    [
      'border-bottom',
      '2px solid rgb(0 calc(50% * sign(1em)) 0)',
      '2px solid rgb(0, 128, 0)',
    ],
  ];
  const { node } = await render(
    '<style>#c { container-type: inline-size; width: 10px } #c div { font-size: 20px }</style>' +
      `<div id="c">${rows
        .map(
          ([name, value], i) =>
            `<div id="r${i}" style="${name}: ${value}">x</div>`,
        )
        .join('')}</div>`,
  );
  const el = view(node);
  rows.forEach(([name, value, want], i) => {
    const read = el.computedStyle(findById(el.document, `r${i}`)!)!;
    assert.strictEqual(read[name], want, value);
  });
});

test('a gradient mixes in a predefined space whose name has a digit in it', async () => {
  // `in display-p3`, `in rec2020`, `in xyz-d50`: the method was cut from
  // the first argument at its first digit, and what was left of it was no
  // direction, so the gradient was dropped (WPT's css-images/gradient/
  // display-p3-linear-gradient)
  const spaces = [
    'display-p3',
    'display-p3-linear',
    'rec2020',
    'a98-rgb',
    'xyz-d50',
  ];
  const { node } = await render(
    '<style>body{margin:0}div{width:100px;height:4px}</style>' +
      spaces
        .map(
          (space) =>
            `<div style="background-image:linear-gradient(to right in ${space},#ff0000,#00ff00)"></div>`,
        )
        .join(''),
  );
  const gradients = (await fillsOf(view(node)))
    .map((f) => f.style as { line?: number[]; stops?: [number, string][] })
    .filter((g) => g && g.line);
  assert.strictEqual(gradients.length, spaces.length);
  for (const [i, g] of gradients.entries()) {
    assert.ok(g.stops!.length > 2, `${spaces[i]}: mixed in its space`);
  }
});

test('a gradient mixes the colours of its stops as written, outside sRGB as much as in it', async () => {
  // CSS Images 4, 3.5.2: the transition is mixed from the colours, and
  // only what it comes to is mapped into sRGB. Mixed from the stops clipped to
  // sRGB, a linear red of 2 came to the middle of red and black, where it
  // is red, and lch() stops a hue apart came round the hue another way
  // (WPT's css-images/gradient/gradient-*-hue-lch and its kin)
  const { node } = await render(
    '<style>body{margin:0}div{width:100px;height:10px}</style>' +
      '<div style="background-image:linear-gradient(to right in srgb-linear,color(srgb-linear 2 0 0),color(srgb-linear 0 0 0))"></div>',
  );
  const [g] = (await fillsOf(view(node)))
    .map((f) => f.style as { line?: number[]; stops?: [number, string][] })
    .filter((f) => f && f.line);
  const middle = g.stops!.reduce((best, s) =>
    Math.abs(s[0] - 0.5) < Math.abs(best[0] - 0.5) ? s : best,
  );
  // linear 1 at the middle is #ff0000, where mixed from 1 and 0 it is 0.5,
  // #bc0000
  assert.deepStrictEqual(parseRgb(middle[1]), [255, 0, 0]);
  // and the stops themselves are drawn gamut mapped (CSS Color 4, 13.2):
  // a linear red of 2 is lighter than red, so its chroma gives way to keep
  // that lightness, as colorjs.io maps it
  assert.deepStrictEqual(parseRgb(g.stops![0][1]), [255, 148, 132]);
});

test("a gradient's mixed stops keep a hundredth of a level", async () => {
  // a stop rounded to a whole level came a level apart from the same
  // transition drawn through other stops (WPT's
  // gradient-longer-hue-hsl-002): the context lerps at more than 8 bits
  const { node } = await render(
    '<style>body{margin:0}div{width:100px;height:10px}</style>' +
      '<div style="background-image:linear-gradient(to right in hsl,#ff0000,#00ff00)"></div>',
  );
  const [g] = (await fillsOf(view(node)))
    .map((f) => f.style as { line?: number[]; stops?: [number, string][] })
    .filter((f) => f && f.line);
  // the first step is a 64th of 120deg along, 1.875deg: green at
  // 255 * 1.875 / 60
  assert.deepStrictEqual(parseRgb(g.stops![1][1]), [255, 7.97, 0]);
});

test('a gradient mixed in another space is drawn within a level or two of the mix all along it', async () => {
  // Drawn as straight runs in sRGB between colours mixed in lch, a
  // transition that leaves sRGB bends where it is clipped, and a run across
  // the bend was tens of levels off (WPT's gradient-decreasing-hue-lch)
  const { node } = await render(
    '<style>body{margin:0}div{width:200px;height:10px}</style>' +
      '<div style="background-image:linear-gradient(to right in lch decreasing hue,#ff00ff,#00ff00)"></div>',
  );
  const [g] = (await fillsOf(view(node)))
    .map((f) => f.style as { line?: number[]; stops?: [number, string][] })
    .filter((f) => f && f.line);
  const stops = g.stops!.map(([at, c]) => [at, parseRgb(c)] as const);
  let worst = 0;
  for (let i = 0; i <= 1000; i += 1) {
    const t = i / 1000;
    let j = 1;
    while (j < stops.length - 1 && stops[j][0] < t) j += 1;
    const [t0, c0] = stops[j - 1];
    const [t1, c1] = stops[j];
    const f = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
    const want = parseRgb(mixIn('#ff00ff', '#00ff00', t, 'lch', 'decreasing')!);
    for (let k = 0; k < 3; k += 1) {
      worst = Math.max(worst, Math.abs(c0[k] + (c1[k] - c0[k]) * f - want[k]));
    }
  }
  assert.ok(worst <= 2, `${worst.toFixed(1)} levels from the mix`);
});

test('a gradient round the hue is drawn as the two halves of it are, stopped at the colour it has between them', async () => {
  // WPT's gradient-longer-hue-hsl-001 and three like it compare the two:
  // each transition was 64 runs whatever its arc, so the whole was cut where
  // the halves are not, and what lay on a half came to either side of it
  const pairs = ['hsl', 'lch', 'oklch', 'hwb'].flatMap((space) => [
    `linear-gradient(to right in ${space} longer hue,#ff0000,#0000ff)`,
    `linear-gradient(to right in ${space},#ff0000,color-mix(in ${space} longer hue,#ff0000,#0000ff),#0000ff)`,
  ]);
  const { node } = await render(
    '<style>body{margin:0}div{width:200px;height:10px}</style>' +
      pairs.map((g) => `<div style="background-image:${g}"></div>`).join(''),
  );
  const drawn = (await fillsOf(view(node)))
    .map((f) => f.style as { line?: number[]; stops?: [number, string][] })
    .filter((f) => f && f.line)
    .map((g) => g.stops!.map(([at, c]) => [at, parseRgb(c)] as const));
  assert.strictEqual(drawn.length, pairs.length);
  const at = (stops: (typeof drawn)[number], t: number): number[] => {
    let j = 1;
    while (j < stops.length - 1 && stops[j][0] < t) j += 1;
    const [t0, c0] = stops[j - 1];
    const [t1, c1] = stops[j];
    const f = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
    return c0.map((v, k) => v + (c1[k] - v) * f);
  };
  for (let i = 0; i < drawn.length; i += 2) {
    let worst = 0;
    for (let x = 0.5; x < 200; x += 1) {
      const whole = at(drawn[i], x / 200);
      at(drawn[i + 1], x / 200).forEach((v, k) => {
        // the colour between them is one of whole levels, and the run either
        // side of it is off by what that left out
        if (Math.abs(x - 100) > 2)
          worst = Math.max(worst, Math.abs(v - whole[k]));
      });
    }
    assert.ok(worst < 0.02, `${pairs[i]}: ${worst} of a level apart`);
  }
});

test('a gradient with currentcolor in it mixes in its space, by its hints, with the colour of the element that draws it', async () => {
  // CSS Images 4, 3.5.2: its stops were mixed in sRGB with no hint, for want
  // of the colour as it is parsed (WPT's css-backgrounds
  // background-image-gradient-currentcolor-self-repaint)
  const ink = '#003f80';
  const images = (color: string) => [
    `linear-gradient(to right in lch,#ff0000,${color})`,
    `linear-gradient(to right,color-mix(in srgb,${color} 0%,transparent),color-mix(in srgb,${color} 100%,transparent))`,
    `linear-gradient(to right,${color},25%,#00ff00)`,
    `repeating-linear-gradient(to right in oklab,${color},#ffffff 50px)`,
  ];
  const { node } = await render(
    '<style>body{margin:0}div{width:200px;height:10px}' +
      '#own div{color:#003f80}</style>' +
      [...images(ink)]
        .map((i) => `<div style="background-image:${i}"></div>`)
        .join('') +
      '<section id="own">' +
      [...images('currentcolor')]
        .map((i) => `<div style="background-image:${i}"></div>`)
        .join('') +
      '</section>',
  );
  const gradients = (await fillsOf(view(node)))
    .map((f) => f.style as { line?: number[]; stops?: [number, string][] })
    .filter((g) => g && g.line);
  assert.strictEqual(gradients.length % 2, 0);
  const half = gradients.length / 2;
  assert.ok(half >= 4, `${half} gradients`);
  for (let i = 0; i < half; i += 1) {
    const want = gradients[i].stops!;
    const got = gradients[half + i].stops!;
    assert.ok(want.length > 2, `gradient ${i} is mixed`);
    assert.deepStrictEqual(got, want, `gradient ${i}`);
  }
});

test("an inline box on a first line draws currentcolor in the ::first-line's colour, as its text is set, and in its own on the next", async () => {
  // CSS Pseudo 4, 2.1.2: what is on the line inherits from it (WPT's
  // css-backgrounds/linear-gradient-currentcolor-first-line)
  const { node } = await render(
    '<style>div{color:#ff0000}div::first-line{color:#00ff00}' +
      'span{background-image:linear-gradient(currentcolor,currentcolor);' +
      'border-bottom:3px solid}' +
      '#blue{color:#0000ff}</style>' +
      '<div><span>one<br>two</span></div>' +
      '<div><span id="blue">three</span></div>',
  );
  const fills = await fillsOf(view(node));
  const colors = fills
    .map((f) => f.style as { stops?: [number, string][] })
    .filter((g) => g?.stops)
    .map((g) => parseColor(g.stops![0][1]));
  const [red, green, blue] = ['#ff0000', '#00ff00', '#0000ff'].map((c) =>
    parseColor(c),
  );
  // each once, its tiles repeated under its border left out
  assert.deepStrictEqual([...new Set(colors)], [green, red, blue]);
  // and its borders with it
  const borders = fills
    .filter((f) => f.h === 3 && f.style !== null && typeof f.style === 'string')
    .map((f) => parseColor(f.style as string));
  assert.deepStrictEqual(borders, [green, red, blue]);
});

/** A colour's channels, 0 to 255, from a hex or an rgb()/rgba() string. */
function parseRgb(color: string): number[] {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [n >> 16, (n >> 8) & 255, n & 255];
  }
  return (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
}

metric(
  'a conic gradient goes round its centre from the angle it starts at, and a repeating one round again',
  async () => {
    // CSS Images 4, 3.3: drawn as nothing before, since no context has a
    // conic gradient of its own; worked out a pixel at a time
    const ctx = await renderWithImages(
      '<style>body{margin:0}div{width:40px;height:40px}</style>' +
        // red for the first quarter turn clockwise from up, blue after
        '<div style="background:conic-gradient(#ff0000 25%,#0000ff 25%)"></div>' +
        // started a quarter turn round, at the box's top left
        '<div style="background:conic-gradient(from 90deg at 0 0,#00ff00 25%,#ff00ff 25%)"></div>' +
        // and repeated every quarter turn: red and blue by turns
        '<div style="background:repeating-conic-gradient(#ff0000 0 45deg,#0000ff 45deg 90deg)"></div>',
    );
    await expectPixel(ctx, 30, 10, '#ff0000', { message: 'top right' });
    await expectPixel(ctx, 30, 30, '#0000ff', { message: 'bottom right' });
    await expectPixel(ctx, 10, 10, '#0000ff', { message: 'top left' });
    await expectPixel(ctx, 30, 50, '#00ff00', { message: 'from 90deg at 0 0' });
    // past the box's corner the second quarter is all there is
    await expectPixel(ctx, 30, 75, '#00ff00', {
      message: 'still its first quarter',
    });
    await expectPixel(ctx, 25, 82, '#ff0000', { message: 'the first eighth' });
    await expectPixel(ctx, 32, 95, '#0000ff', { message: 'the second eighth' });
    await expectPixel(ctx, 8, 95, '#ff0000', { message: 'round again' });
  },
);

test("a gradient's angle may be a math function, and one that comes to infinity is held to the largest there is", async () => {
  // CSS Values 4, 10.9: `from calc(Infinity * 1deg)` is an angle, of the
  // largest size a calculation comes to, and `calc(Infinity * 0deg)` one of
  // none; both were refused, and the layer drew nothing
  // (css-images/gradient/conic-gradient-001)
  const { node } = await render(
    '<div id="inf" style="background:conic-gradient(from calc(Infinity * 1deg),lime 0 100%)"></div>' +
      '<div id="nan" style="background:conic-gradient(from calc(Infinity * 0deg),lime 0 100%)"></div>' +
      '<div id="sum" style="background:conic-gradient(from calc(45deg + 0.25turn),lime,red)"></div>' +
      '<div id="em" style="font-size:10px;background:conic-gradient(lime calc(1em / 1px * 1deg),red)"></div>' +
      '<div id="linear" style="background:linear-gradient(calc(45deg * 2),lime,red)"></div>',
  );
  const el = view(node);
  const gradient = (id: string) =>
    (
      boxOf(el, id) as unknown as {
        style: {
          backgroundGradient: {
            kind: string;
            from?: number;
            angle?: number;
            stops: { at: unknown }[];
          } | null;
        };
      }
    ).style.backgroundGradient;
  const degrees = (radians: number | undefined) =>
    Math.round(((radians ?? NaN) * 180) / Math.PI);
  assert.strictEqual(degrees(gradient('inf')?.from), 33554428);
  assert.strictEqual(degrees(gradient('nan')?.from), 0);
  assert.strictEqual(degrees(gradient('sum')?.from), 135);
  // a stop's angle is its share of a turn
  assert.deepStrictEqual(gradient('em')?.stops[0].at, { pct: 10 / 3.6 });
  assert.strictEqual(gradient('linear')?.kind, 'linear');
  assert.strictEqual(degrees(gradient('linear')?.angle), 90);
});

metric(
  'a repeating conic gradient whose stops span nothing is its last colour',
  async () => {
    // CSS Images 3, 3.5.1: a repeating gradient whose first and last stops
    // meet is one colour, the last as every engine draws it, which a
    // repeating linear or radial one was already. A conic one was drawn as
    // though it did not repeat: orange for half a turn and blue for the
    // rest (css-images/normalization-conic-degenerate.html)
    const ctx = await renderWithImages(
      '<style>body{margin:0}div{width:40px;height:40px}</style>' +
        '<div style="background:repeating-conic-gradient(#ffa500 50%,#0000ff 50%)"></div>',
    );
    await expectPixel(ctx, 30, 10, '#0000ff', {
      message: 'the first half turn',
    });
    await expectPixel(ctx, 30, 30, '#0000ff', { message: 'top right, lower' });
    await expectPixel(ctx, 10, 30, '#0000ff', { message: 'the second half' });
    await expectPixel(ctx, 10, 10, '#0000ff', { message: 'top left' });
  },
);

metric(
  'a repeating gradient lays its stops down again along its whole line',
  async () => {
    // CSS Images 3, 3.4: from the first stop to the last, again and again,
    // both ways along a linear gradient's line and out to a radial one's
    // farthest corner. Neither was drawn at all: a card's holographic sheen,
    // a repeating gradient, was missing from every card a pointer was over
    const { result, node } = await render(
      '<style>body{margin:0;background:#ffffff}div{width:100px}</style>' +
        '<div style="height:20px;background:repeating-linear-gradient(90deg,' +
        '#ff0000 -5px 5px,#0000ff 5px 15px)"></div>' +
        '<div style="height:20px;background:repeating-radial-gradient(' +
        'circle at 0 0,#ff0000 0 10px,#0000ff 10px 20px)"></div>' +
        // a period no device can show is its average colour
        '<div style="height:20px;background:repeating-linear-gradient(90deg,' +
        '#ff0000 0 0.01px,#0000ff 0.01px 0.02px)"></div>',
    );
    const at = (node as unknown as { abs: { x: number; y: number } }).abs;
    const check = async (
      x: number,
      y: number,
      want: [number, number, number],
    ) => {
      const [r, g, b] = await pixelAt(result.ctx, at.x + x, at.y + y);
      assert.ok(
        Math.abs(r - want[0]) < 40 &&
          Math.abs(g - want[1]) < 40 &&
          Math.abs(b - want[2]) < 40,
        `at ${x},${y}: ${r},${g},${b}`,
      );
    };
    const red: [number, number, number] = [255, 0, 0];
    const blue: [number, number, number] = [0, 0, 255];
    await waitFor(async () => {
      for (const [x, want] of [
        [1, red],
        [10, blue],
        [20, red],
        [30, blue],
        [90, blue],
        [99, red],
      ] as [number, [number, number, number]][]) {
        await check(x, 10, want);
      }
      for (const [x, want] of [
        [5, red],
        [15, blue],
        [25, red],
        [35, blue],
        [85, red],
      ] as [number, [number, number, number]][]) {
        await check(x, 21, want);
      }
      await check(50, 50, [128, 0, 128]);
    });
  },
);

/** The gradients a paint filled with, and where. */ /** The gradients a paint filled with, and where. */
function gradientFills(fills: Fill[]) {
  return fills
    .filter((f) => (f.style as { line?: number[] } | null)?.line)
    .map((f) => {
      const g = f.style as { line: number[]; stops: [number, string][] };
      // to the thousandth, where a sine of pi is not quite nought
      const line = g.line.map((v) => Math.round(v * 1000) / 1000 + 0);
      return { x: f.x, y: f.y, w: f.w, h: f.h, line, stops: g.stops };
    });
}

test('a gradient is the size of the padding box, and repeats under the borders', async () => {
  // CSS Backgrounds 3: an image with no size of its own is the size of the
  // background positioning area, the padding box, and tiles from there; a
  // gradient measured on the border box put every stop a border's width
  // early (WPT floats-clear/clear-on-replaced-element's red bands)
  const { node } = await render(
    '<style>body{margin:0}</style><div style="width:100px;height:40px;' +
      'border:10px dashed transparent;background-image:' +
      'linear-gradient(to right, #ff0000, #0000ff)"></div>',
  );
  const tiles = gradientFills(await fillsOf(view(node)));
  assert.strictEqual(
    tiles.length,
    9,
    'the padding box and the eight around it',
  );
  const middle = tiles.find((t) => t.x === 10 && t.y === 10)!;
  assert.deepStrictEqual([middle.w, middle.h], [100, 40]);
  assert.deepStrictEqual(middle.line, [10, 30, 110, 30]);
  // the left border shows the end of the tile before, not the start colour
  const left = tiles.find((t) => t.x === 0 && t.y === 10)!;
  assert.deepStrictEqual([left.w, left.h], [10, 40]);
  assert.deepStrictEqual(left.line, [-90, 30, 10, 30]);
});

test("a gradient's stops past its ends lengthen its line", async () => {
  // the colours at the box's edges are the ones between, not the stops'
  const { node } = await render(
    '<style>body{margin:0}</style><div style="width:100px;height:20px;' +
      'background-image:linear-gradient(90deg, #ff0000 -50%, #00ff00, ' +
      '#0000ff 150%)"></div>',
  );
  const [only] = gradientFills(await fillsOf(view(node)));
  assert.deepStrictEqual(only.line, [-50, 10, 150, 10]);
  assert.deepStrictEqual(
    only.stops.map(([at]) => at),
    [0, 0.5, 1],
  );
});

test('a gradient far off the window is drawn from the part of its line it shows', async () => {
  // X RENDER takes a gradient's ends in 16.16 fixed point, and a line that
  // ended past ±32,767 pixels threw from the paint: a gradient down a long
  // wrapper scrolled far enough, or a stop at calc(Infinity * 1px) (WPT
  // css-images/gradient/gradient-infinity-001). The line is cut to what
  // the fill covers, and its ends are the colours the whole line has there.
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:100px;height:20px;background:linear-gradient(' +
      'to right, #00ff00 100px, #ff0000 calc(Infinity * 1px))"></div>' +
      '<div style="position:relative;top:-40020px;height:50000px;' +
      'background:linear-gradient(#000000,#ffffff)"></div>',
  );
  const fills = gradientFills(await fillsOf(view(node)));
  assert.strictEqual(fills.length, 2);
  for (const fill of fills) {
    for (const v of fill.line) assert.ok(Math.abs(v) < 32768, `${fill.line}`);
  }
  const grey = (color: string) => parseInt(color.slice(1, 3), 16);
  const [far, tall] = fills;
  const [, top, , bottom] = tall.line;
  const [[first, from], [last, to]] = [
    tall.stops[0],
    tall.stops[tall.stops.length - 1],
  ];
  assert.deepStrictEqual([first, last], [0, 1]);
  const at = (y: number) => (255 * (y + 40000)) / 50000;
  assert.ok(Math.abs(grey(from) - at(top)) <= 1, `${from} at ${top}`);
  assert.ok(Math.abs(grey(to) - at(bottom)) <= 1, `${to} at ${bottom}`);
  assert.ok(bottom > top, 'down the box');
  // the far stop is past the whole box: all of it is the first colour
  assert.deepStrictEqual(
    [...new Set(far.stops.map(([, color]) => color))],
    ['#00ff00'],
  );
});

test('a gradient on the root repeats down a canvas taller than the page', async () => {
  // the root's background is sized by the root element and tiled over the
  // canvas: the stripes a browser shows under a short page
  const { node } = await render(
    '<style>body{margin:0;background:linear-gradient(#ff0000, #0000ff)}' +
      '</style><div style="height:100px"></div>',
  );
  const tiles = gradientFills(
    await fillsOf(view(node), undefined, {
      canvas: { x: 0, y: 0, width: 400, height: 250 },
    }),
  );
  assert.deepStrictEqual(
    tiles.map((t) => [t.y, t.h, t.line[1], t.line[3]]),
    [
      [0, 100, 0, 100],
      [100, 100, 100, 200],
      [200, 50, 200, 300],
    ],
  );
});

test("a root's transform moves the box its canvas's gradient is placed by none", async () => {
  // the canvas is no part of the root's box: Chrome and Firefox keep the
  // gradient where it was under translate(0, -250px), where it went up with
  // the translation layout gives the box
  const { node } = await render(
    '<html><head><style>html{background:linear-gradient(#00ff00 50%, ' +
      '#ff0000 50%);transform:translate(0,-250px);overflow:hidden}' +
      'body{margin:0}</style></head><body><div style="height:400px"></div>' +
      '</body></html>',
  );
  const tiles = gradientFills(
    await fillsOf(view(node), undefined, {
      canvas: { x: 0, y: 0, width: 400, height: 300 },
    }),
  );
  assert.ok(tiles.length > 0, 'a gradient was painted');
  assert.strictEqual(tiles[0].line[1], 0, 'from the top of the canvas');
  assert.strictEqual(tiles[0].line[3], 400, 'down the root box');
});

/** The radial gradients a paint filled with: the circles each was made
 *  from, its stops, and the matrix it was filled under, an ellipse's. */
function radialFills(fills: Fill[]) {
  return fills
    .filter((f) => (f.style as { circles?: number[] } | null)?.circles)
    .map((f) => {
      const g = f.style as { circles: number[]; stops: [number, string][] };
      const round = (v: number) => Math.round(v * 1000) / 1000 + 0;
      return {
        rect: [f.x, f.y, f.w, f.h],
        circles: g.circles.map(round),
        stops: g.stops.map(([at, color]) => [round(at), color]),
        matrix: f.matrix?.map(round) ?? null,
      };
    });
}

const radial = (gradient: string, more = ''): string =>
  '<style>body{margin:0}</style><div style="width:200px;height:100px;' +
  `background-image:radial-gradient(${gradient});${more}"></div>`;

test('a radial gradient is an ellipse through the farthest corner, from the middle of the box', async () => {
  // CSS Images 3, 3.2: with no shape, size or position, an ellipse centred
  // in the box through its corners, in the shape the box's sides give it.
  // It was drawn as nothing: the Zen Garden's 216 has its preamble on a
  // disc of one, white at the middle, and ours had no disc at all. A
  // context's radial gradients are circles, so an ellipse is one as wide as
  // the ellipse is narrow, filled under a matrix that stretches it
  const { node } = await render(radial('#ff0000, #0000ff'));
  const [g] = radialFills(await fillsOf(view(node)));
  assert.ok(g, 'a radial gradient is filled with');
  assert.deepStrictEqual(g.rect, [0, 0, 200, 100], 'across the box');
  assert.deepStrictEqual(
    g.circles,
    [0, 0, 0, 0, 0, 70.711],
    'a circle of the smaller radius, 50 by the root of two',
  );
  assert.deepStrictEqual(
    g.matrix,
    [2, 0, 0, 1, 100, 50],
    'stretched to the larger, about the middle of the box',
  );
  assert.deepStrictEqual(
    g.stops,
    [
      [0, parseColor('#ff0000')],
      [1, parseColor('#0000ff')],
    ],
    'its stops from the centre to the edge',
  );
});

test("a radial gradient's shape, size and centre are the ones it names", async () => {
  const shape = async (gradient: string) => {
    const { node } = await render(radial(`${gradient}, #ff0000, #0000ff`));
    const [g] = radialFills(await fillsOf(view(node)));
    cleanup();
    return g ? [g.circles, g.matrix] : null;
  };
  // a circle is filled where it is, under no matrix
  assert.deepStrictEqual(
    await shape('circle closest-side at 30px 40px'),
    [[30, 40, 0, 30, 40, 30], null],
    'a circle to the nearest side',
  );
  assert.deepStrictEqual(
    await shape('farthest-side circle at 50px 20px'),
    [[50, 20, 0, 50, 20, 150], null],
    'to the furthest, the keywords in either order',
  );
  assert.deepStrictEqual(
    await shape('circle at left top'),
    [[0, 0, 0, 0, 0, 223.607], null],
    'and, with no size, to the furthest corner',
  );
  assert.deepStrictEqual(
    await shape('25px at 100% 100%'),
    [[200, 100, 0, 200, 100, 25], null],
    'one length is a circle of that radius',
  );
  assert.deepStrictEqual(
    await shape('closest-side at 50px 20px'),
    [
      [0, 0, 0, 0, 0, 20],
      [2.5, 0, 0, 1, 50, 20],
    ],
    'an ellipse to the nearest sides, 50 across and 20 down',
  );
  assert.deepStrictEqual(
    await shape('ellipse closest-corner at 50px 20px'),
    [
      [0, 0, 0, 0, 0, 28.284],
      [2.5, 0, 0, 1, 50, 20],
    ],
    'through the nearest corner, in that shape',
  );
  assert.deepStrictEqual(
    await shape('25% 80px at center'),
    [
      [0, 0, 0, 0, 0, 50],
      [1, 0, 0, 1.6, 100, 50],
    ],
    'two sizes are its radii, a percentage of the box each way',
  );
  // what the grammar has no place for is no gradient
  for (const bad of [
    'circle 10px 20px',
    'ellipse 10px',
    'circle 50%',
    '10px -5px',
    'closest-side 10px',
    'circle circle',
    'at nowhere',
  ]) {
    assert.strictEqual(await shape(bad), null, `${bad} is drawn as nothing`);
  }
});

test("a radial gradient's stops run from its centre, along the ray to its edge and past it", async () => {
  const stops = async (gradient: string) => {
    const { node } = await render(radial(gradient));
    const fills = await fillsOf(view(node));
    const [g] = radialFills(fills);
    cleanup();
    return g ? { r: g.circles[5], stops: g.stops } : fills.map((f) => f.style);
  };
  const [black, white, red, blue] = [
    '#000000',
    '#ffffff',
    '#ff0000',
    '#0000ff',
  ].map((c) => parseColor(c)!);
  // a length is a distance along the ray, a percentage a share of it; a
  // stop past the edge makes the circle that much larger
  assert.deepStrictEqual(
    await stops('circle 40px, #ff0000 10px, #0000ff 150%'),
    {
      r: 60,
      stops: [
        [0.167, red],
        [1, blue],
      ],
    },
    'a stop past the edge carries the gradient on',
  );
  // the ray starts at the centre: a stop before it gives the colour there
  assert.deepStrictEqual(
    await stops('circle 100px, #000000 -100px, #ffffff 100px'),
    {
      r: 100,
      stops: [
        [0, blend(black, white, 0.5)],
        [1, white],
      ],
    },
    'a stop before the centre is the colour between, at it',
  );
  // a shape with no width or no height is its last colour, as Chrome
  // draws each
  for (const flat of [
    'circle 0px, #ff0000, #0000ff',
    '0px 50px, #ff0000, #0000ff',
    'closest-side at 0 50%, #ff0000, #0000ff',
  ]) {
    assert.deepStrictEqual(
      await stops(flat),
      [blue],
      `${flat} is its last colour`,
    );
  }
});

test('a radial gradient a context cannot carry is cut to what is seen of it', async () => {
  // a context's gradients are 16.16 fixed point, and a circle too large
  // for that is one only to where the box sees it: its stops past there
  // are never drawn, and the colour at the cut ends it
  const { node } = await render(
    radial('circle 100000px, #ff0000, #0000ff 100%'),
  );
  const [g] = radialFills(await fillsOf(view(node)));
  const [red, blue] = ['#ff0000', '#0000ff'].map((c) => parseColor(c)!);
  // the box's corners are 111.8px from its middle
  assert.deepStrictEqual(g.circles, [100, 50, 0, 100, 50, 111.803]);
  assert.deepStrictEqual(
    g.stops,
    [
      [0, red],
      [1, blend(red, blue, Math.hypot(100, 50) / 100000)],
    ],
    'the colour that far along its ray, at the edge',
  );
});

test('a radial gradient centred out of reach is drawn as the line it is where it is seen', async () => {
  // `at 0 calc(infinity * 1px)` is a centre at the largest length there
  // is, thirty million pixels down, which no context's matrix carries:
  // from there the rings are straight across the box, and the gradient is
  // the linear one that runs the way they spread. WPT's
  // css-images/gradient/gradient-infinity-003 has one whose first stop is
  // as far off as its centre, so all of its box is that stop's colour
  const { node } = await render(
    radial(
      'circle at 0 calc(infinity * 1px), #00ff00 calc(infinity * 1px), #ff0000 0',
    ),
  );
  const fills = await fillsOf(view(node));
  assert.strictEqual(radialFills(fills).length, 0, 'no circle is asked for');
  const [line] = gradientFills(fills);
  assert.ok(line, 'a linear gradient is');
  // all of it but the corner furthest from the centre, a sliver of a
  // pixel past the stop
  const lime = parseColor('#00ff00');
  const other = line.stops.find(([, color]) => color !== lime);
  assert.ok(
    line.stops[0][1] === lime && (!other || other[0] > 0.9999),
    `in the first stop's colour across it: ${JSON.stringify(line.stops)}`,
  );
  // up the box, away from a centre far below it
  const [x0, y0, x1, y1] = line.line;
  assert.ok(
    Math.abs(x1 - x0) < 1 && y0 <= 101 && y1 >= -1 && y1 < y0,
    `within the box, away from the centre: ${line.line}`,
  );
});

test('a radial gradient in a rounded box is the rounded shape, filled under its matrix', async () => {
  // the shape is laid down before the matrix is set, which a context
  // applies to a fill's paint and not to the path it already has: the
  // matrix first would have stretched the box with the gradient
  const { node } = await render(
    radial('#ff0000, #0000ff', 'border-radius:50%'),
  );
  const ops: PaintOp[] = [];
  const fills = await fillsOf(view(node), ops);
  const [g] = radialFills(fills);
  assert.deepStrictEqual(g.rect, [0, 0, 200, 100], "the box's own bounds");
  assert.deepStrictEqual(g.matrix, [2, 0, 0, 1, 100, 50]);
  const fill = fills.find((f) => f.matrix)!;
  assert.ok(
    fill.radii !== null || (fill.corners?.length ?? 0) > 0,
    'and its rounded corners',
  );
  // and the matrix is gone after it
  const at = ops.findIndex((op) => op.op === 'fill' && op.matrix);
  assert.strictEqual(ops[at + 1]?.op, 'restore', 'restored after the fill');
});

test('a conic gradient on a context that makes no pattern is its picture drawn in the box', async () => {
  // react-x11's macOS context has no `createPattern`, and every conic
  // gradient there drew nothing: rewind.haveibeenpwned.com's dial, a
  // repeating one of ticks, was not there at all
  const { node } = await render(
    '<div style="margin:0;width:100px;height:80px;' +
      'background:conic-gradient(red, blue)"></div>',
  );
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops);
  const at = ops.findIndex((o) => o.op === 'image');
  assert.ok(at > 0, `the picture is drawn: ${JSON.stringify(ops)}`);
  const clip = ops
    .slice(0, at)
    .reverse()
    .find((o) => o.op === 'clip') as Extract<PaintOp, { op: 'clip' }>;
  assert.ok(clip, 'cut to the box');
  assert.deepStrictEqual([clip.w, clip.h], [100, 80]);
});

test('a context that paints a radial gradient flat is not asked for one', async () => {
  // react-x11's macOS and Windows contexts have `createRadialGradient` and
  // paint what it returns in one colour: a vignette would cover what it
  // darkens the edges of. Theirs takes no circles, and nothing is drawn
  const { node } = await render(
    radial('#ff0000, #0000ff', 'background-color:#00ff00'),
  );
  const fills = await fillsOf(view(node), undefined, { flatRadial: true });
  assert.ok(
    fills.every((f) => !(f.style as { flat?: boolean } | null)?.flat),
    'no fill is the flat gradient',
  );
  assert.ok(
    fills.some((f) => f.style === parseColor('#00ff00')),
    'and the colour under it is drawn',
  );
  // one that comes to a single colour needs no gradient, and is drawn
  cleanup();
  const { node: flat } = await render(radial('circle 0px, #ff0000, #0000ff'));
  assert.ok(
    (await fillsOf(view(flat), undefined, { flatRadial: true })).some(
      (f) => f.style === parseColor('#0000ff'),
    ),
    'a shape with no size is still its last colour',
  );
});

test('a stop with no alpha is drawn in the colour beside it, and one of another alpha in steps, so a context that interpolates straight fades as CSS does', async () => {
  // CSS interpolates a gradient's colours premultiplied (CSS Images 3,
  // 3.5.2); canvas specifies straight RGBA, and CoreGraphics follows it, so
  // an orb fading to `transparent` faded through grey, the colour of
  // transparent black, on a Mac. A transparent stop takes each neighbour's
  // colour, which interpolates the same in either; partly transparent ones
  // of other alphas are cut into steps worked out premultiplied
  const stopsOf = async (gradient: string) => {
    const { node } = await render(radial(gradient));
    const [g] = radialFills(await fillsOf(view(node)));
    cleanup();
    return g.stops;
  };
  assert.deepStrictEqual(await stopsOf('#ff0000, transparent'), [
    [0, parseColor('#ff0000')],
    [1, 'rgba(255, 0, 0, 0)'],
  ]);
  assert.deepStrictEqual(
    await stopsOf('#ff0000, transparent, #0000ff'),
    [
      [0, parseColor('#ff0000')],
      [0.5, 'rgba(255, 0, 0, 0)'],
      [0.5, 'rgba(0, 0, 255, 0)'],
      [1, parseColor('#0000ff')],
    ],
    'a transparent stop between two colours is each of them, at no alpha',
  );
  const steps = await stopsOf('#ff0000, rgba(0, 0, 255, 0.5)');
  assert.strictEqual(steps.length, 9, 'seven steps between the two');
  assert.deepStrictEqual(
    steps[4],
    [0.5, blend(parseColor('#ff0000')!, 'rgba(0, 0, 255, 0.5)', 0.5)],
    'each worked out premultiplied',
  );
  assert.deepStrictEqual(
    await stopsOf('#ff0000, #0000ff'),
    [
      [0, parseColor('#ff0000')],
      [1, parseColor('#0000ff')],
    ],
    'opaque stops are as they were',
  );
});

test('a radial gradient that changes slowly is drawn from a raster of it made small and kept, on a context that draws through a matrix', async () => {
  // CoreGraphics shades a radial gradient a pixel at a time: six orbs the
  // size of the window an animation moves were 65 ms of every frame on a
  // Mac. Two stops 400px apart are smooth to a sample every 16 pixels, and
  // drawn from a raster a quarter of the tile each way, since CoreGraphics
  // shades one smaller unevenly and drawn up it was a mottle of squares
  const big =
    '<style>body{margin:0}</style><div style="width:1000px;height:600px;' +
    'background:radial-gradient(#ff0000, #0000ff)"></div>';
  const { node } = await render(big);
  const kept: { key: string; width: number; height: number }[] = [];
  const cached = (
    key: string,
    width: number,
    height: number,
    draw: (ctx: never) => void,
  ) => {
    kept.push({ key, width, height });
    void draw;
    return { raster: key };
  };
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops, { scalesText: true, cached });
  assert.deepStrictEqual(
    kept.map((k) => [k.width, k.height]),
    [[250, 150]],
    'a quarter of the tile each way, however smooth it is',
  );
  const images = ops.filter((o) => o.op === 'image');
  assert.deepStrictEqual(
    images.map((o) => (o.op === 'image' ? [o.x, o.y, o.w, o.h] : null)),
    [[0, 0, 1000, 600]],
    'drawn back up over the tile',
  );
  assert.strictEqual(radialFills(await fillsOf(view(node))).length, 1);
  // drawn as it is where the context shades in the server, and where a
  // hard stop would be blurred by a sample
  kept.length = 0;
  await fillsOf(view(node), undefined, { cached });
  assert.strictEqual(kept.length, 0, 'not on ntk');
  cleanup();
  const { node: hard } = await render(
    big.replace('#ff0000, #0000ff', '#ff0000 50%, #0000ff 50%'),
  );
  await fillsOf(view(hard), undefined, { scalesText: true, cached });
  assert.strictEqual(kept.length, 0, 'nor with a hard stop');
});

test('a radial gradient that ends in no ink is shaded only where its last stop reaches', async () => {
  // a sparkle is a dot a few pixels across over a box the size of the page,
  // and CoreGraphics shaded all of the box for it: twenty of them were most
  // of every frame of villagecinemas.com.au's resize on a Mac
  const { node } = await render(
    '<style>body{margin:0}</style><div style="width:1000px;height:600px;' +
      'background:radial-gradient(circle at 20% 50%, #ffffff 1px, #0000 4px)">' +
      '</div>',
  );
  const fills = radialFills(await fillsOf(view(node)));
  assert.strictEqual(fills.length, 1);
  const [x, y, w, h] = fills[0].rect;
  assert.ok(w <= 10 && h <= 10, `a ${w}x${h} fill`);
  assert.ok(x <= 200 && x + w >= 200 && y <= 300 && y + h >= 300, 'round it');
});

test('a canvas of slowly changing radial gradients over a colour is painted small on a surface of its own and drawn up once', async () => {
  // drawn up one layer at a time, six orbs were still 43 ms of a frame at
  // 2x: an image drawn larger is some 2 ns a pixel on a Mac
  const { node } = await render(
    '<style>html{background:radial-gradient(#ff0000, transparent) fixed,' +
      'radial-gradient(#00ff00, transparent) fixed #e5eefb}</style><p>x</p>',
  );
  const made: [number, number][] = [];
  const surface = (width: number, height: number) => {
    made.push([width, height]);
    return {
      getContext: () => ({
        transform() {},
        fillRect() {},
        drawImage() {},
        save() {},
        restore() {},
      }),
    };
  };
  const cached = () => ({});
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops, {
    scalesText: true,
    cached,
    surface,
    canvas: { x: 0, y: 0, width: 1000, height: 600 },
    viewport: { x: 0, y: 0, width: 1000, height: 600 },
  });
  assert.deepStrictEqual(made, [[250, 150]], 'one surface, a quarter');
  const images = ops.filter((o) => o.op === 'image');
  assert.deepStrictEqual(
    images.map((o) => (o.op === 'image' ? [o.x, o.y, o.w, o.h] : null)),
    [[0, 0, 1000, 600]],
    'drawn once over the canvas',
  );
});

metric(
  'a radial gradient is drawn as an ellipse, not as a circle',
  async () => {
    // real pixels, where the matrix has to be one the context fills through:
    // a hard stop half way out an ellipse 100 across and 50 down is 50 from
    // the centre sideways and 25 down
    const { result, node } = await render(
      '<style>body{margin:0}</style><div style="width:200px;height:100px;' +
        'background:radial-gradient(closest-side, #ff0000 50%, #0000ff 50%)">' +
        '</div>',
    );
    const at = (node as unknown as { abs: { x: number; y: number } }).abs;
    await waitFor(async () => {
      for (const [x, y, red] of [
        [100, 50, true],
        [140, 50, true],
        [160, 50, false],
        [100, 70, true],
        [100, 80, false],
        [60, 50, true],
        [100, 20, false],
      ] as [number, number, boolean][]) {
        const [r, , b] = await pixelAt(result.ctx, at.x + x, at.y + y);
        assert.ok(
          red ? r > 200 && b < 60 : b > 200 && r < 60,
          `${red ? 'red' : 'blue'} at ${x},${y}: ${r},${b}`,
        );
      }
    });
  },
);

test('background-size is read, in its longhand and after the position', async () => {
  const { node } = await render(
    '<div id="a" style="background-size:cover"></div>' +
      '<div id="b" style="background-size:50% auto"></div>' +
      '<div id="c" style="background-size:20px 10px"></div>' +
      '<div id="d" style="background-size:auto"></div>' +
      '<div id="e" style="background:url(x.png) center / 100px no-repeat">' +
      '</div>' +
      '<div id="f" style="background-size:contain, 10px"></div>' +
      '<div id="g" style="background-size:cover 10px"></div>',
  );
  const el = view(node);
  const size = (id: string) =>
    (boxOf(el, id) as unknown as { style: { backgroundSize: unknown } }).style
      .backgroundSize;
  assert.strictEqual(size('a'), 'cover');
  assert.deepStrictEqual(size('b'), [{ pct: 50 }, 'auto']);
  assert.deepStrictEqual(size('c'), [20, 10]);
  assert.strictEqual(size('d'), 'auto');
  assert.deepStrictEqual(size('e'), [100, 'auto']);
  assert.strictEqual(size('f'), 'contain', 'the first layer');
  assert.strictEqual(size('g'), 'auto', 'no such size');
});

test('a background is drawn at the size background-size gives it', async () => {
  // it was read and never drawn: a hero's `cover` photograph was tiled at
  // its own size. A 20×10 image in boxes 100 square
  const { node } = await render(
    '<style>body{margin:0}div{width:100px;height:100px;' +
      'background:url(x.png) no-repeat}</style>' +
      '<div style="background-size:cover"></div>' +
      '<div style="background-size:contain"></div>' +
      '<div style="background-size:50% auto"></div>' +
      '<div style="background-size:20px 20px;background-repeat:repeat"></div>',
  );
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops, {
    backgroundImageFor: () => ({ image: {}, width: 20, height: 10, ratio: 2 }),
  });
  const images = ops.filter(
    (op): op is Extract<PaintOp, { op: 'image' }> => op.op === 'image',
  );
  const at = (top: number) =>
    images.filter((op) => op.y >= top && op.y < top + 100);
  // covering, it is as tall as the box and twice as wide
  assert.deepStrictEqual(
    at(0).map((op) => [op.w, op.h]),
    [[200, 100]],
  );
  // contained, as wide as the box
  assert.deepStrictEqual(
    at(100).map((op) => [op.w, op.h]),
    [[100, 50]],
  );
  // half the box's width, and as tall as its ratio makes it
  assert.deepStrictEqual(
    at(200).map((op) => [op.w, op.h]),
    [[50, 25]],
  );
  // twenty square, and tiled
  const tiles = at(300);
  assert.ok(tiles.length >= 25, `${tiles.length} tiles`);
  assert.ok(tiles.every((op) => op.w === 20 && op.h === 20));
});

metric(
  'a background tile under a pixel along an axis it repeats on is a pixel',
  async () => {
    // tiles a fifth of a pixel apart, 250,000 of them, are past what is
    // drawn one by one, and the one tile drawn instead covered no pixel:
    // the box was empty where browsers fill it with the image (WPT's
    // background-size-near-zero-png)
    const { result } = await renderWithBytes(
      '<style>body{margin:0;background:#fff}div{width:100px;height:40px;' +
        'background:url(g.png);background-size:0.2px 0.2px}</style>' +
        '<div></div><div style="background-repeat:no-repeat"></div>',
      { 'g.png': pixelsPng(50, 50, () => [0, 128, 0]) },
    );
    const at = async (x: number, y: number) => [
      ...(await pixelsIn(result.ctx, { x, y, width: 1, height: 1 })).slice(
        0,
        3,
      ),
    ];
    assert.deepStrictEqual(await at(50, 20), [0, 128, 0], 'repeated: filled');
    // where it does not repeat it is the fifth of a pixel it is
    assert.deepStrictEqual(await at(50, 60), [255, 255, 255], 'one: nothing');
  },
);

/** `<Html>`'s paint options with no surface to keep a block of tiles on:
 *  the document drawn a tile at a time. */
function withoutTileBlocks(el: HtmlViewNode): void {
  const node = el as unknown as {
    _paintOptions(...a: unknown[]): Record<string, unknown>;
  };
  const options = node._paintOptions;
  node._paintOptions = function (this: unknown, ...a: unknown[]) {
    const out = options.apply(this, a);
    delete out.tilesKept;
    return out;
  };
}

metric(
  'a small image tiled at 2x is drawn from a block of its tiles, pixel for pixel as a tile at a time',
  async () => {
    // A tile is a drawImage of its own where the context has no pattern,
    // on macOS and on X11 at any scale but 1, so the 4 by 4 GIF Zen Garden
    // 008 lays across its boxes was thousands of calls a paint, 35 ms a
    // frame of a resize. A block of tiles kept on a surface stands in for
    // them, and has to draw what they drew: along both axes, along one, and
    // from a position that is no multiple of the tile
    const { result, el } = await renderWithBytes(
      '<style>body{margin:0}div{width:200px;height:60px}</style>' +
        '<div style="background:url(t.png)"></div>' +
        '<div style="background:url(s.png) repeat-x 0 7px"></div>' +
        '<div style="background:url(t.png) 5px 3px repeat-y"></div>' +
        '<div style="background:url(t.png) 1px 1px;border:3px solid;' +
        'border-radius:9px"></div>',
      {
        't.png': pixelsPng(3, 2, (x, y) => [x * 100, y * 200, 50]),
        's.png': pixelsPng(1, 5, (_, y) => [200, y * 50, 0]),
      },
      240,
      2,
    );
    const blocks = await snapshot(result, el);
    const kept = (
      el as unknown as { _tileBlocks: { kept: Map<string, unknown> } }
    )._tileBlocks;
    assert.ok(kept && kept.kept.size > 0, 'drawn from blocks');
    withoutTileBlocks(el);
    const tiles = await rebuilt(result, el);
    assert.strictEqual(bytesApart(blocks, tiles), 0);
  },
);

test('a small gradient tiled many times is copied from a block of its tiles, pixel for pixel as a tile at a time', async (t) => {
  // the hard stop is lines as well (`gradientLines`): kept to the blocks
  gradientLinesOn(false);
  t.after(() => gradientLinesOn(true));
  // Tailwind's docs hatch their gutters with a repeating-linear-gradient
  // ten pixels a side, and each tile a paint reached was shaded again:
  // most of a frame of a scroll on a Mac. One tile is shaded on a raster
  // and its block copied, and has to draw what the tiles drew: a hatch, a
  // hard stop from a position that is no multiple of the tile, and a
  // radial one along one axis — and one cut to a rounded box, whose edge
  // takes a copied pixel a level apart from a shaded one
  const drawn = async (
    divs: string,
    gradients: number,
  ): Promise<[Uint8ClampedArray, Uint8ClampedArray]> => {
    const { result, el } = await renderWithBytes(
      `<style>body{margin:0}div{width:200px;height:60px}</style>${divs}`,
      {},
      240,
      2,
    );
    const blocks = await snapshot(result, el);
    const kept = (
      el as unknown as { _tileBlocks: { kept: Map<string, unknown> } }
    )._tileBlocks;
    const shaded = [...(kept?.kept.keys() ?? [])].filter((k) =>
      k.startsWith('gradient '),
    );
    assert.strictEqual(shaded.length, gradients, 'each shaded once');
    withoutTileBlocks(el);
    const tiles = await rebuilt(result, el);
    await cleanup();
    return [blocks, tiles];
  };
  const [blocks, tiles] = await drawn(
    '<div style="background:repeating-linear-gradient(315deg,#c03 0,' +
      '#c03 1px,#fff 0,#fff 50%) 0 0/10px 10px"></div>' +
      '<div style="background:linear-gradient(to right,#06c 50%,#fc0 50%)' +
      ' 3px 7px/12px 12px"></div>' +
      '<div style="background:radial-gradient(#0a0,#00f) 0 0/8px 8px ' +
      'repeat-x"></div>',
    3,
  );
  assert.strictEqual(bytesApart(blocks, tiles), 0);
  const [cut, uncut] = await drawn(
    '<div style="background:linear-gradient(#f00,#00f) 1px 1px/9px 9px;' +
      'border:3px solid;border-radius:9px"></div>',
    1,
  );
  let most = 0;
  for (let i = 0; i < cut.length; i += 1) {
    most = Math.max(most, Math.abs(cut[i] - uncut[i]));
  }
  assert.ok(most <= 1, `${most} levels apart`);
});

test('a repeating gradient straight down or across is drawn from a cell of its periods, pixel for pixel as the whole', async (t) => {
  // its periods are flat runs, which are lines as well (`gradientLines`):
  // kept to the cell, and the lines held to the whole after it
  gradientLinesOn(false);
  t.after(() => gradientLinesOn(true));
  // buttons.joshwcomeau.com hatches its whole window with one-pixel lines,
  // a repeating gradient of some sixteen hundred stops, which CoreGraphics
  // searched for every pixel and `gradientRuns` filled a line at a time:
  // four seconds of its first frame. The period is a few whole pixels, so
  // a cell of them is shaded once and copied; the box is no multiple of
  // the period and each direction has the stops somewhere else, and
  // `no-repeat` draws the same box from the gradient itself
  const hatch = (to: string, repeat: string, size: string) =>
    `<div style="${size};background:repeating-linear-gradient(${to},` +
    `#c03 0 1px,#fff 1px 4px,#06c 4px 5px,transparent 5px 6px) ${repeat}"></div>`;
  for (const [to, size] of [
    ['to bottom', 'width:90px;height:203px'],
    ['to top', 'width:90px;height:203px'],
    ['to right', 'width:203px;height:90px'],
    ['to left', 'width:203px;height:90px'],
  ]) {
    const drawn = async (repeat: string) => {
      const { result, el } = await renderWithBytes(
        `<style>body{margin:0}</style>${hatch(to, repeat, size)}`,
        {},
        240,
        2,
      );
      const bytes = await snapshot(result, el);
      const kept = (
        el as unknown as { _tileBlocks: { kept: Map<string, unknown> } }
      )._tileBlocks;
      const cells = [...(kept?.kept.keys() ?? [])].filter((k) =>
        k.startsWith('gradient '),
      );
      await cleanup();
      return { bytes, cells };
    };
    const cell = await drawn('repeat');
    const whole = await drawn('no-repeat');
    assert.ok(cell.cells.length > 0, `${to}: drawn from a cell`);
    assert.strictEqual(whole.cells.length, 0, `${to}: the whole is shaded`);
    assert.strictEqual(bytesApart(cell.bytes, whole.bytes), 0, to);
    gradientLinesOn(true);
    const lines = await drawn('repeat');
    gradientLinesOn(false);
    assert.strictEqual(lines.cells.length, 0, `${to}: drawn as lines`);
    assert.strictEqual(bytesApart(lines.bytes, whole.bytes), 0, `${to}: lines`);
  }
});

test('a repeating gradient of flat runs straight down or across is filled as its lines, pixel for pixel as a tile at a time', async (t) => {
  // microsoft.github.io/FreeHand lays a grid of 1px lines every 26px under
  // its whole page, two gradients of a colour and transparent, and each
  // strip a scroll exposed was copied from blocks of their tiles: a
  // megapixel of copies a step on a Mac, nearly all of it transparent.
  // They are a few dozen rectangles. Held to the tiles drawn one at a
  // time: a grid, hard stops in no tile's middle from a position that is
  // no multiple of the tile, each direction, and a box cut round
  t.after(() => gradientLinesOn(true));
  const page =
    '<style>body{margin:0}div{width:200px;height:60px}</style>' +
    '<div style="background:#fff linear-gradient(#e3ebf6 1px,transparent ' +
    '1px),linear-gradient(90deg,#e3ebf6 1px,transparent 1px);' +
    'background-size:13px 13px"></div>' +
    '<div style="background:linear-gradient(to left,#06c 30%,#fc0 30%,' +
    '#fc0 70%,transparent 70%) 3px 7px/12px 12px"></div>' +
    '<div style="background:linear-gradient(to top,#0a0 2px,transparent ' +
    '2px) 0 5px/9px 9px repeat-y"></div>' +
    '<div style="background:linear-gradient(90deg,#f00 3px,#00f 3px) ' +
    '1px 1px/9px 9px;border:3px solid;border-radius:9px"></div>';
  const drawn = async (lines: boolean) => {
    gradientLinesOn(lines);
    const { result, el } = await renderWithBytes(page, {}, 240, 2);
    if (!lines) withoutTileBlocks(el);
    const bytes = lines
      ? await snapshot(result, el)
      : await rebuilt(result, el);
    const kept = (
      el as unknown as { _tileBlocks: { kept: Map<string, unknown> } | null }
    )._tileBlocks;
    const blocks = [...(kept?.kept.keys() ?? [])].filter((k) =>
      k.startsWith('gradient '),
    );
    await cleanup();
    return { bytes, blocks };
  };
  const lines = await drawn(true);
  const tiles = await drawn(false);
  assert.strictEqual(lines.blocks.length, 0, 'no tile shaded');
  assert.strictEqual(bytesApart(lines.bytes, tiles.bytes), 0);
});

test('a gradient tiled in a box drawn small is copied from a block of its tiles, and comes out as the tiles do', async () => {
  // tailwindcss.com draws a 20px dot grid of a hundred-stop gradient inside
  // a thumbnail of its stage at a twelfth of its size: over a thousand
  // tiles, each shaded again at every frame of a scroll, 3 s of 6 on a Mac.
  // Drawn through a matrix that shrinks, the tiles are copied from a kept
  // one; a shrunk copy is no pixel for pixel anything, so it is held to a
  // few levels where it is seen
  const { result, el } = await renderWithBytes(
    '<style>body{margin:0}div{width:600px;height:400px;' +
      'transform:scale(.25);transform-origin:0 0;' +
      'background:radial-gradient(circle,#0a0 30%,#fff 31%,#00f) 0 0/20px 20px}' +
      '</style><div></div>',
    {},
    240,
    2,
  );
  const blocks = await snapshot(result, el);
  const kept = (
    el as unknown as { _tileBlocks: { kept: Map<string, unknown> } }
  )._tileBlocks;
  assert.ok(
    [...(kept?.kept.keys() ?? [])].some((k) => k.startsWith('gradient ')),
    'drawn from blocks',
  );
  withoutTileBlocks(el);
  const tiles = await rebuilt(result, el);
  let most = 0;
  for (let i = 0; i < blocks.length; i += 1) {
    most = Math.max(most, Math.abs(blocks[i] - tiles[i]));
  }
  assert.ok(most <= 64, `${most} levels apart`);
});

metric(
  'a large image drawn at another size is copied from tiles of a raster kept at it, pixel for pixel as the image drawn there',
  async () => {
    // Zen Garden 101's page is a 1972 by 667 GIF behind the whole
    // document, which CoreGraphics resampled whole at 2x at every paint: 4
    // to 6 ms of each frame of a resize. Too large for one kept surface,
    // it is kept a tile at a time, and only the tiles that reach the paint
    // are made. A background and an <img>, each placed so the window cuts
    // it and reaches four of its tiles, two of them a few pixels wide.
    const photo = pixelsPng(600, 600, (x, y) => [
      (x * 37 + y * 11) % 256,
      (x * x + y * 3) % 256,
      (x ^ y) & 255,
    ]);
    const { result, el } = await renderWithBytes(
      '<style>body{margin:0;height:620px;' +
        'background:url(p.png) no-repeat -400px -300px}' +
        'img{position:absolute;left:-200px;top:-250px;' +
        'width:520px;height:520px}</style><img src="p.png">',
      { 'p.png': photo },
      600,
      2,
    );
    let proto = Object.getPrototypeOf(result.ctx);
    while (!Object.prototype.hasOwnProperty.call(proto, 'drawImage')) {
      proto = Object.getPrototypeOf(proto);
    }
    const draw = proto.drawImage;
    let resampled = 0;
    proto.drawImage = function (this: unknown, ...args: unknown[]) {
      const [image, , , w, h] = args as [
        { width?: number; height?: number },
        number,
        number,
        number?,
        number?,
      ];
      if (w !== undefined && (w !== image.width || h !== image.height)) {
        resampled += 1;
      }
      return draw.apply(this, args);
    };
    const node = el as unknown as {
      invalidate(all: boolean, by: unknown, why: string): void;
      _drawings: {
        kept: Map<string, { surface: { destroy?(): void } }>;
        destroy(): void;
      } | null;
      _drawnOnce: Set<string>;
    };
    try {
      const repaint = async () => {
        resampled = 0;
        node.invalidate(false, el, 'test');
        return snapshot(result, el);
      };
      node._drawings?.destroy();
      node._drawings = null;
      node._drawnOnce.clear();
      const first = await repaint();
      assert.strictEqual(resampled, 2, 'drawn as they are, once each');
      const second = await repaint();
      assert.strictEqual(resampled, 8, 'four tiles of each are made');
      const keys = [...node._drawings!.kept.keys()];
      assert.strictEqual(keys.length, 8, keys.join(' '));
      const third = await repaint();
      assert.strictEqual(resampled, 0, 'and copied');
      assert.strictEqual(bytesApart(first, second), 0, 'second');
      assert.strictEqual(bytesApart(first, third), 0, 'third');
      // a tile given up is drawn under a clip to it, beside the copies
      const corner = keys.find((k) => k.endsWith('|1040x1040|1,1'))!;
      node._drawings!.kept.get(corner)!.surface.destroy?.();
      node._drawings!.kept.delete(corner);
      const fourth = await repaint();
      assert.strictEqual(resampled, 1, 'the one tile drawn itself');
      assert.strictEqual(bytesApart(first, fourth), 0, 'fourth');
    } finally {
      proto.drawImage = draw;
    }
  },
);

metric(
  'a tile of a pixel covers a box it takes more than 4096 of',
  async () => {
    // a tile at a time stops at 4096 and draws the image once, at its
    // place: a pixel square at the top left of a box it was to fill
    const { result, el } = await renderWithBytes(
      '<style>body{margin:0}div{width:200px;height:100px;' +
        'background:url(p.png)}</style><div></div>',
      { 'p.png': solidPng(1, 1, [0, 0, 255]) },
      240,
      2,
    );
    await act();
    const { abs } = el as unknown as DrawnNode;
    await expectPixel(result.ctx, abs.x + 390, abs.y + 190, '#0000ff', {
      message: 'the far corner of the box',
    });
  },
);

// `image-set()`: recognised as an image and never resolved, so a layer that
// named one drew nothing and asked for nothing (CSS Images 4, 2.4). Every
// answer below is Chrome's, Firefox's and WebKit's alike, at a device
// scale factor of 1 and of 2.

const SMALL = solidPng(20, 10, [255, 0, 0]);
const LARGE = solidPng(40, 20, [0, 0, 255]);

/** What a box's first background layer is: its url's image, or the kind
 *  of its gradient. */
function layerOf(el: HtmlViewNode, id: string): unknown {
  const style = (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
  return style.backgroundGradient?.kind ?? style.backgroundImage;
}

test("an image-set() is the option the display's scale chooses, and that alone is asked for", async () => {
  const source =
    '<style>div{width:60px;height:30px}</style>' +
    `<div id="a" style="background-image:image-set('small.png' 1x, 'large.png' 2x)"></div>` +
    '<div id="b" style="background:#fff -webkit-image-set(url(small.png) 1x,' +
    ' url(large.png) 2x) no-repeat"></div>' +
    `<div id="c" style="border:10px solid;border-image:image-set('small.png' 1x, 'large.png' 2x) 10"></div>` +
    `<div id="d" style="mask-image:image-set('small.png' 1x, 'large.png' 2x)"></div>`;
  const images = { 'small.png': SMALL, 'large.png': LARGE };
  const at1 = await renderAsking(source, images);
  assert.deepStrictEqual(at1.asked, ['small.png']);
  assert.strictEqual(layerOf(at1.el, 'a'), 'small.png', 'a 1x is its url');
  assert.strictEqual(layerOf(at1.el, 'b'), 'small.png', 'in the shorthand');
  cleanup();
  const at2 = await renderAsking(source, images, 2);
  assert.deepStrictEqual(at2.asked, ['large.png']);
  const large = { url: 'large.png', density: 2 };
  assert.deepStrictEqual(layerOf(at2.el, 'a'), large, 'a 2x is its density');
  assert.deepStrictEqual(layerOf(at2.el, 'b'), large);
});

test('an image-set() takes the least dense option at or above the scale, else the densest, of those whose type decodes', async () => {
  const set = (id: string, value: string) =>
    `<div id="${id}" style="background-image:url(before.png);` +
    `background-image:${value}"></div>`;
  const source =
    set('a', `image-set('y.png' 0.5x, 'b.png' 1.5x)`) +
    // the units of a <resolution>, and options in any order
    set('b', `image-set('b.png' 2dppx, 'r.png' 96dpi)`) +
    set('c', `image-set('r.png' 1x, 'b.png' 75.6dpcm)`) +
    // a type this cannot decode is passed over, whatever its density
    set('d', `image-set('g.jp2' type('image/jp2') 2x, 'r.png' 1x)`) +
    set(
      'e',
      `image-set('b.png' type('IMAGE/PNG') 2x, 'r.png' type('image/png'))`,
    ) +
    // of two at one density, the first
    set('f', `image-set('b.png' 1x, 'r.png' 1x, 'g.png')`) +
    // a string between the quotes is the type as written, which no engine
    // has with a parameter, white space round it, or nothing in it: an
    // image-set() with no option left is an image that draws nothing, and
    // the declaration stands
    set('g', `image-set('b.png' type('image/png; q=1'))`) +
    set('h', `image-set('b.png' type(' image/png'), 'r.png' type(''))`) +
    // a gradient is an option as a url is
    set('i', `image-set(linear-gradient(#f00, #00f) 1x, 'b.png' 2x)`) +
    set('j', `image-set('b.png'2x)`) +
    // none of these is an image-set(), and the url before it stands
    set('k', 'image-set()') +
    set('l', `image-set('b.png' -1x)`) +
    set('m', `image-set('b.png' 1x 2x)`) +
    set('n', `image-set(image-set('b.png' 2x) 1x)`) +
    set('o', `image-set('b.png' type(image/png))`) +
    set('p', `image-set('b.png' x)`) +
    set('q', `image-set('b.png' 2x,)`) +
    set('r', `image-set(none 1x)`);
  const at = (density: number, url: string) =>
    density === 1 ? url : { url, density };
  const want: Record<string, [unknown, unknown]> = {
    a: [at(1.5, 'b.png'), at(1.5, 'b.png')],
    b: ['r.png', at(2, 'b.png')],
    // a hair over 2x
    c: ['r.png', at(75.6 * (2.54 / 96), 'b.png')],
    d: ['r.png', 'r.png'],
    e: ['r.png', at(2, 'b.png')],
    f: ['b.png', 'b.png'],
    g: [null, null],
    h: [null, null],
    i: ['linear', at(2, 'b.png')],
    j: [at(2, 'b.png'), at(2, 'b.png')],
  };
  for (const id of 'klmnopqr') want[id] = ['before.png', 'before.png'];
  for (const [i, scale] of [1, 2].entries()) {
    const { node } = await (scale === 1 ? render(source) : render2x(source));
    const el = view(node);
    for (const [id, layer] of Object.entries(want)) {
      assert.deepStrictEqual(layerOf(el, id), layer[i], `#${id} at ${scale}x`);
    }
    cleanup();
  }
});

test("an image-set() option's resolution may be a calculation, and an option of no resolution at all is an image that is none", async () => {
  // CSS Images 4, 2.4: a `<resolution>` is a calculation too, which was no
  // resolution here, so `image-set(url(g.png) calc(0.5x * 2))` was no
  // image-set() and its declaration dropped (image-set-calc-x-rendering).
  // One that comes to less than nothing is none, as `0x` is, which was
  // drawn at no density at all: the option is no image, and the
  // declaration stands (image-set-zero-resolution-rendering, -2,
  // image-set-negative-resolution-rendering-3). What is and is not a
  // resolution, and how each computes, is WPT's image-set-parsing and
  // image-set-computed
  const set = (id: string, value: string) =>
    `<div id="${id}" style="background-image:url(before.png);` +
    `background-image:${value}"></div>`;
  const source =
    set('a', `image-set('g.png' calc(0.5x * 2))`) +
    set('b', `image-set('g.png' calc(0.5x * 2), 'r.png' 2x)`) +
    set('c', `image-set('r.png' 1x, 'b.png' calc(96dpi * 2))`) +
    set('d', `image-set('b.png' calc(1 * 96dpi) type('image/png'))`) +
    set('e', `image-set('r.png' min(1x, 3x), 'b.png' calc(2x * 3))`) +
    // no resolution at all: an image that is none, and not the url before
    set('f', `image-set('r.png' 0x)`) +
    set('g', `image-set('r.png' calc(-1 * 1x))`) +
    set('h', `image-set('r.png' calc(0dppx * -1))`) +
    set('i', `image-set('r.png' calc(1x + -1x))`) +
    // and one that is passed over for an option that has one
    set('j', `image-set('r.png' 0x, 'b.png' 2x)`) +
    // none of these is a resolution, and the url before it stands
    set('k', `image-set('b.png' calc(3 * 4))`) +
    set('l', `image-set('b.png' calc(2x - 1))`) +
    set('m', `image-set('b.png' calc(1 + 4dpi))`) +
    set('n', `image-set('b.png' calc(1x * 1px))`) +
    set('o', `image-set('b.png' calc(1x) 2x)`) +
    set('p', `image-set('b.png' calc(1x) calc(2x))`);
  const at = (density: number, url: string) =>
    density === 1 ? url : { url, density };
  const want: Record<string, [unknown, unknown]> = {
    a: ['g.png', 'g.png'],
    b: ['g.png', at(2, 'r.png')],
    c: ['r.png', at(2, 'b.png')],
    d: ['b.png', 'b.png'],
    e: ['r.png', at(6, 'b.png')],
    f: [null, null],
    g: [null, null],
    h: [null, null],
    i: [null, null],
    j: [at(2, 'b.png'), at(2, 'b.png')],
  };
  for (const id of 'klmnop') want[id] = ['before.png', 'before.png'];
  for (const [i, scale] of [1, 2].entries()) {
    const { node } = await (scale === 1 ? render(source) : render2x(source));
    const el = view(node);
    for (const [id, layer] of Object.entries(want)) {
      assert.deepStrictEqual(layerOf(el, id), layer[i], `#${id} at ${scale}x`);
    }
    if (scale === 1) {
      // a calculation computes to what it comes to, in dppx
      const computed = (id: string) =>
        el.computedStyle(findById(el.document, id)!)!['background-image'];
      assert.strictEqual(computed('a'), 'image-set(url("g.png") 1dppx)');
      assert.strictEqual(
        computed('c'),
        'image-set(url("r.png") 1dppx, url("b.png") 2dppx)',
      );
      assert.strictEqual(computed('g'), 'image-set(url("r.png") 0dppx)');
    }
    cleanup();
  }
});

test('an image-set() option is as large as its pixels over its density', async () => {
  // a 40 by 20 image: at 2x it is 20 CSS pixels across, whatever the
  // display's scale, and `background-size` reads that size
  const source =
    '<style>body{margin:0}div{width:100px;height:100px;' +
    `background:image-set('i.png' 2x) no-repeat}</style>` +
    '<div></div>' +
    '<div style="background-size:30px auto"></div>' +
    `<div style="background-image:image-set('i.png' 1.25x)"></div>`;
  const backgroundImageFor = () => ({
    image: {},
    width: 40,
    height: 20,
    ratio: 2,
  });
  const sizes = async (node: DrawnNode, scale: number) => {
    const ops: PaintOp[] = [];
    await fillsOf(view(node), ops, { scale, backgroundImageFor });
    return ops.flatMap((op) => (op.op === 'image' ? [[op.w, op.h]] : []));
  };
  assert.deepStrictEqual(await sizes((await render(source)).node, 1), [
    [20, 10],
    [30, 15],
    [32, 16],
  ]);
  cleanup();
  // device pixels: a 2x image at 2x is drawn a pixel a pixel
  assert.deepStrictEqual(await sizes((await render2x(source)).node, 2), [
    [40, 20],
    [60, 30],
    [64, 32],
  ]);
});

test('a border image an image-set() chose is sliced in its own pixels over its density', async () => {
  // `border-image-slice: 10` is ten of the image's CSS pixels, which at 2x
  // are twenty of its pixels, as Chrome, Firefox and WebKit slice it
  const { node } = await render(
    '<style>body{margin:0}div{width:40px;height:40px;' +
      'border:20px solid #000}</style>' +
      '<div style="border-image:url(i.png) 10"></div>' +
      `<div style="border-image:image-set('i.png' 2x) 10"></div>`,
  );
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops, {
    backgroundImageFor: () => ({ image: {}, width: 40, height: 40, ratio: 1 }),
  });
  // each top left corner, the piece of the image it is
  const corners = ops.flatMap((op) =>
    op.op === 'image' && op.src?.[0] === 0 && op.src[1] === 0 ? [op.src] : [],
  );
  assert.deepStrictEqual(corners, [
    [0, 0, 10, 10],
    [0, 0, 20, 20],
  ]);
});

test('a gradient is tiled at the size background-size gives it', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style><div style="width:100px;height:40px;' +
      'background:linear-gradient(#ff0000,#0000ff);background-size:20px 20px">' +
      '</div>',
  );
  const fills = await fillsOf(view(node));
  const tiles = fills.filter(
    (f) => typeof f.style === 'object' && f.style !== null,
  );
  assert.strictEqual(tiles.length, 10, 'five across and two down');
  assert.ok(tiles.every((f) => f.w === 20 && f.h === 20));
});

test('a sized gradient in a rounded box is tiled and cut to its corners', async () => {
  // a rounded box's gradient was one fill of its shape, whatever its size
  const { node } = await render(
    '<style>body{margin:0}</style><div style="width:100px;height:40px;' +
      'border-radius:8px;background:linear-gradient(#ff0000,#0000ff);' +
      'background-size:20px 20px"></div>',
  );
  const ops: PaintOp[] = [];
  const fills = await fillsOf(view(node), ops);
  const tiles = fills.filter(
    (f) => typeof f.style === 'object' && f.style !== null,
  );
  assert.strictEqual(tiles.length, 10, 'five across and two down');
  assert.ok(tiles.every((f) => f.w === 20 && f.h === 20 && !f.radii));
  const clip = ops.findIndex((op) => op.op === 'clip');
  const first = ops.findIndex(
    (op) => op.op === 'fill' && typeof op.style === 'object',
  );
  assert.ok(clip >= 0 && clip < first, 'clipped before the first tile');
});

test('a gradient given only a width is as tall as its box', async () => {
  // it has no ratio to take a height from, and no height of its own
  const { node } = await render(
    '<style>body{margin:0}</style><div style="width:100px;height:40px;' +
      'background:linear-gradient(#ff0000,#0000ff);background-size:25px">' +
      '</div>',
  );
  const fills = await fillsOf(view(node));
  const tiles = fills.filter(
    (f) => typeof f.style === 'object' && f.style !== null,
  );
  assert.deepStrictEqual(
    tiles.map((f) => [f.w, f.h]),
    [
      [25, 40],
      [25, 40],
      [25, 40],
      [25, 40],
    ],
  );
});

metric(
  'a background image painted through text shows in the glyphs',
  async () => {
    // only a gradient and a colour were drawn through text, and a layer
    // that is an image drew nothing (WPT's
    // clip-text-multiline-background-image): the background is now a
    // picture of its layers, which the glyphs are filled with
    const { result } = await renderWithBytes(
      '<style>body{margin:0;background:#fff}span{font-size:40px;' +
        'color:transparent;background:url(g.png);background-clip:text}' +
        '</style><div style="width:300px;line-height:1"><span>HHHH HHHH</span>' +
        '</div>',
      { 'g.png': pixelsPng(4, 4, () => [0, 128, 0]) },
    );
    const px = await pixelsIn(result.ctx, {
      x: 0,
      y: 0,
      width: 300,
      height: 40,
    });
    let green = 0;
    let other = 0;
    for (let i = 0; i < px.length; i += 4) {
      const white = px[i] === 255 && px[i + 1] === 255 && px[i + 2] === 255;
      if (px[i] === 0 && px[i + 1] === 128 && px[i + 2] === 0) green += 1;
      else if (!white && px[i + 1] < px[i]) other += 1;
    }
    assert.ok(green > 500, `${green} pixels of the image in the glyphs`);
    assert.strictEqual(other, 0, 'and nothing of another colour');
    // and none of it outside them: the gap between the words is the page
    const gap = await pixelsIn(result.ctx, { x: 0, y: 0, width: 1, height: 1 });
    assert.deepStrictEqual([...gap.slice(0, 3)], [255, 255, 255]);
  },
);

metric(
  'a background shown through text is as strong under text an opacity or a filter fades',
  async () => {
    // WPT's clip-text-stacking-context-child: what fades the text fades none
    // of the background seen through it, however deep the text is
    const line = (inner: string) => `<div class="c">${inner}</div>`;
    const { result } = await render(
      '<style>body{margin:0;background:#fff}.c{font-size:40px;line-height:1;' +
        'height:40px;width:300px;color:transparent;background:#008000;' +
        'background-clip:text}</style>' +
        line('HHHHHHHH') +
        line('<div style="opacity:0.5">HHHHHHHH</div>') +
        line('<div style="opacity:0"><p style="margin:0">HHHHHHHH</p></div>') +
        line('<div style="filter:opacity(0.5)">HHHHHHHH</div>') +
        line('<div style="display:inline-block;opacity:0.5">HHHHHHHH</div>') +
        // what cuts or turns its text is painted where it stands, faded
        line('<div style="opacity:0.5;overflow:hidden">HHHHHHHH</div>'),
    );
    await act();
    const green = async (row: number, level: number): Promise<number> => {
      const area = { x: 0, y: row * 40, width: 300, height: 40 };
      const px = await pixelsIn(result.ctx, area);
      let n = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (Math.abs(px[i] - level) < 2 && px[i + 1] > px[i]) n += 1;
      }
      return n;
    };
    const whole = await green(0, 0);
    assert.ok(whole > 500, `${whole} green pixels of the text`);
    for (const row of [1, 2, 3, 4]) {
      assert.equal(await green(row, 0), whole, `row ${row}`);
    }
    assert.equal(await green(5, 0), 0);
    assert.ok((await green(5, 127)) > 500);
  },
);

test('background-clip: text and -webkit-text-fill-color are read', async () => {
  const { node } = await render(
    '<style>.clip{-webkit-background-clip:text}</style>' +
      '<div id="a" style="background-clip:text"></div>' +
      '<div id="b" class="clip"></div>' +
      '<div id="c" style="background-clip:text;background-clip:padding-box"></div>' +
      '<div id="d" class="clip" style="background:#ff0000"></div>' +
      '<div id="e" style="color:#00ff00;-webkit-text-fill-color:transparent">' +
      '<span id="f"></span></div>',
  );
  const el = view(node);
  const style = (id: string) =>
    (
      boxOf(el, id) as unknown as {
        style: { backgroundClipText: boolean; textFillColor: string | null };
      }
    ).style;
  assert.strictEqual(style('a').backgroundClipText, true);
  assert.strictEqual(style('b').backgroundClipText, true, 'prefixed');
  assert.strictEqual(style('c').backgroundClipText, false);
  assert.strictEqual(
    style('d').backgroundClipText,
    false,
    'the shorthand resets it',
  );
  assert.strictEqual(style('e').textFillColor, 'transparent');
  assert.strictEqual(style('f').textFillColor, 'transparent', 'inherited');
});

metric(
  'a background painted through its text fills the glyphs, and not its box',
  async () => {
    // `bg-clip-text text-transparent`: the box was painted with its gradient
    // and the text drawn in no ink over it, a bar where the headline was
    const { result } = await render(
      '<style>body{margin:0}h1{margin:0;font:48px/1 sans-serif;width:360px;' +
        'background:linear-gradient(90deg,#ff0000,#0000ff);' +
        '-webkit-background-clip:text;background-clip:text;color:transparent}' +
        '</style><h1>HHHHHHH</h1>',
    );
    const ink: [number, number, number][] = [];
    let white = 0;
    for (let x = 0; x < 360; x += 2) {
      const [r, g, b] = await pixelAt(result.ctx, x, 24);
      if (r > 240 && g > 240 && b > 240) white += 1;
      else if (g < 60) ink.push([x, r, b]);
    }
    assert.ok(ink.length > 20, `${ink.length} pixels of ink`);
    assert.ok(
      white > 20,
      'the box between and after the glyphs is not painted',
    );
    const [, r0, b0] = ink[0];
    const [, r1, b1] = ink[ink.length - 1];
    assert.ok(r0 > b0, `the first glyph is the gradient's start: ${r0}, ${b0}`);
    assert.ok(b1 > r1, `and the last towards its end: ${r1}, ${b1}`);
    // above the glyphs, inside the box
    assert.ok(isNear(await pixelAt(result.ctx, 180, 2), '#ffffff'));
  },
);

metric(
  'an elliptical gradient painted through text fills the glyphs where they are',
  async () => {
    // an ellipse is a circle filled under a matrix, which glyphs drawn
    // under it would be stretched by too: the text is filled with a
    // picture of the gradient instead
    const { result } = await render(
      '<style>body{margin:0}h1{margin:0;font:48px/1 sans-serif;width:360px;' +
        'background:radial-gradient(closest-side,#ff0000 50%,#0000ff 50%);' +
        'background-clip:text;color:transparent}</style><h1>HHHHHHH</h1>',
    );
    await waitFor(async () => {
      const ink: [number, number, number][] = [];
      for (let x = 0; x < 360; x += 2) {
        const [r, g, b] = await pixelAt(result.ctx, x, 24);
        if (g < 60 && (r > 200 || b > 200)) ink.push([x, r, b]);
      }
      assert.ok(ink.length > 20, `${ink.length} pixels of ink`);
      assert.ok(ink[0][0] < 12, `the first glyph where it is: ${ink[0][0]}`);
      // half way out the ellipse is 90 either side of the middle
      for (const [x, r, b] of ink) {
        if (Math.abs(x - 180) < 80) assert.ok(r > b, `red at ${x}: ${r},${b}`);
        if (Math.abs(x - 180) > 100)
          assert.ok(b > r, `blue at ${x}: ${r},${b}`);
      }
      assert.ok(
        ink.some(([x]) => Math.abs(x - 180) < 80) &&
          ink.some(([x]) => Math.abs(x - 180) > 100),
        'glyphs in both',
      );
    });
  },
);

metric(
  'a glyph that reaches past its advance at the end of its line is filled whole by the background shown through it',
  async () => {
    // rewind.haveibeenpwned.com's italic headline, letter-spaced tight: the
    // fill was cut to each run's advance, and the top of its last letter,
    // which leans past it, was gone
    const word = (style: string) =>
      `<h1 style="margin:0;font:italic 700 96px/1 sans-serif;` +
      `letter-spacing:-0.1em;width:400px;${style}">ld</h1>`;
    const { result } = await render(
      '<style>body{margin:0}</style>' +
        word('color:#00ff00') +
        word('background:#00ff00;background-clip:text;color:transparent'),
    );
    const right = async (top: number) => {
      let most = -1;
      for (let y = top + 4; y < top + 60; y += 2) {
        for (let x = 0; x < 400; x += 1) {
          const [r, g, b] = await pixelAt(result.ctx, x, y);
          if (g > 160 && r < 120 && b < 120) most = Math.max(most, x);
        }
      }
      return most;
    };
    const ink = await right(0);
    assert.ok(ink > 0, 'the plain word has ink');
    assert.strictEqual(await right(96), ink, 'and reaches as far filled');
  },
);

metric(
  'text a span paints its background through keeps its neighbours ink',
  async () => {
    const { result } = await render(
      '<style>body{margin:0}p{margin:0;font:48px/1 sans-serif}' +
        'span{background:linear-gradient(#00ff00,#00ff00);' +
        '-webkit-background-clip:text;-webkit-text-fill-color:transparent}' +
        '</style><p style="color:#0000ff">HHH<span>HHH</span></p>',
    );
    let blue = 0;
    let green = 0;
    for (let x = 0; x < 240; x += 1) {
      const [r, g, b] = await pixelAt(result.ctx, x, 24);
      if (b > 200 && g < 80 && r < 80) blue += 1;
      if (g > 200 && b < 80 && r < 80) green += 1;
    }
    assert.ok(blue > 10, `${blue} blue`);
    assert.ok(
      green > 10,
      `${green} green: the span's glyphs, in its background`,
    );
  },
);

metric(
  "a background painted through text shows through its descendants' text",
  async () => {
    // CSS Backgrounds 4: the text of the box and of its descendants in flow
    // and floating, a block, an inline-block or a flex item's among them:
    // `bg-clip-text` on a `<div>` round a heading showed nothing through
    // it. An absolutely positioned descendant's text is its own.
    const { node, result } = await render(
      '<style>body{margin:0}.c{background:#00ff00;background-clip:text;' +
        'color:transparent;font:48px/1 sans-serif}p{margin:0}' +
        'i{position:absolute;left:300px;top:0;font-style:normal;' +
        'color:#0000ff}</style>' +
        '<div class="c"><p id="b">HH</p>' +
        '<span style="display:inline-block">HH</span>' +
        '<div style="display:flex"><span>HH</span></div><i>HH</i></div>',
    );
    const green = async (y: number) => {
      let n = 0;
      for (let x = 0; x < 120; x += 1) {
        const [r, g, b] = await pixelAt(result.ctx, x, y);
        if (g > 200 && r < 80 && b < 80) n += 1;
      }
      return n;
    };
    const top = boxOf(view(node), 'b').y;
    for (const [i, what] of [
      'a block',
      'an inline-block',
      'a flex item',
    ].entries()) {
      assert.ok((await green(top + 48 * i + 24)) > 10, what);
    }
    // the absolute box's own ink, not the background
    let blue = 0;
    for (let x = 300; x < 400; x += 1) {
      const [, g, b] = await pixelAt(result.ctx, x, top + 24);
      if (b > 200 && g < 80) blue += 1;
    }
    assert.ok(blue > 10, `${blue} blue in the absolute box`);
  },
);

test('background layers are read, top first, from the shorthand and the longhands', async () => {
  const { node } = await render(
    '<style>.d{background-image:url(a.png),url(b.png)}' +
      '.d{background-image:url(c.png)}</style>' +
      '<div id="r" style="background:#eeeeee"></div>' +
      '<div id="a" style="background:linear-gradient(#000000,#ffffff),' +
      'url(a.png) center / cover no-repeat #eeeeee"></div>' +
      '<div id="b" style="background-image:url(a.png),url(b.png);' +
      'background-position:left top,right bottom;' +
      'background-repeat:no-repeat"></div>' +
      '<div id="c" style="background:#eeeeee;' +
      'background:#ff0000,url(a.png)"></div>' +
      '<div id="d" class="d"></div>',
  );
  const el = view(node);
  type Layered = {
    backgroundColor: string | null;
    backgroundImage: string | null;
    backgroundGradient: object | null;
    backgroundSize: unknown;
    backgroundRepeat: readonly string[];
    backgroundPositionX: unknown;
    backgroundImages: unknown[] | null;
    backgroundRepeats: (readonly string[])[] | null;
    backgroundSizes: unknown[] | null;
    backgroundPositions: unknown[] | null;
  };
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: Layered }).style;
  const a = style('a');
  assert.strictEqual(a.backgroundImages?.length, 2);
  assert.strictEqual(a.backgroundGradient, a.backgroundImages![0]);
  assert.strictEqual(a.backgroundImage, null, 'the first layer is the top');
  assert.strictEqual(a.backgroundImages![1], 'a.png');
  assert.deepStrictEqual(a.backgroundSizes, ['auto', 'cover']);
  assert.deepStrictEqual(a.backgroundRepeats, [
    ['repeat', 'repeat'],
    ['no-repeat', 'no-repeat'],
  ]);
  assert.deepStrictEqual(a.backgroundPositions, [
    [{ pct: 0 }, { pct: 0 }],
    [{ pct: 50 }, { pct: 50 }],
  ]);
  assert.strictEqual(
    a.backgroundColor,
    style('r').backgroundColor,
    'the last layer carries the colour',
  );
  const b = style('b');
  assert.deepStrictEqual(b.backgroundImages, ['a.png', 'b.png']);
  assert.deepStrictEqual(b.backgroundPositions, [
    [{ pct: 0 }, { pct: 0 }],
    [{ pct: 100 }, { pct: 100 }],
  ]);
  assert.strictEqual(b.backgroundRepeats, null, 'one value, for every layer');
  assert.deepStrictEqual(b.backgroundRepeat, ['no-repeat', 'no-repeat']);
  const c = style('c');
  assert.strictEqual(
    c.backgroundColor,
    style('r').backgroundColor,
    'a colour before the last layer makes the declaration invalid',
  );
  assert.strictEqual(c.backgroundImages, null);
  const d = style('d');
  assert.strictEqual(d.backgroundImages, null, 'one image is one layer');
  assert.strictEqual(d.backgroundImage, 'c.png');
});

test('background layers are painted bottom first, over the colour', async () => {
  // only the last layer of a shorthand was kept, and only the first of
  // `background-image`: a gradient over a photograph drew one of them
  const { node } = await render(
    '<style>body{margin:0}div{width:100px;height:100px}</style>' +
      '<div style="background:url(top.png) no-repeat,' +
      'url(bottom.png) no-repeat 50px 50px,#eeeeee"></div>' +
      '<div style="background:linear-gradient(rgba(0,0,0,.5),' +
      'rgba(0,0,0,.5)),url(photo.png) center / cover"></div>',
  );
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops, {
    backgroundImageFor: (url) =>
      url === 'top.png'
        ? { image: {}, width: 10, height: 10, ratio: 1 }
        : url === 'bottom.png'
          ? { image: {}, width: 20, height: 20, ratio: 1 }
          : { image: {}, width: 20, height: 10, ratio: 2 },
  });
  const drawn = ops.flatMap((op): object[] =>
    op.op === 'image'
      ? [{ at: [op.x, op.y], size: [op.w, op.h] }]
      : op.op === 'fill' && op.y < 200
        ? [{ fill: typeof op.style === 'object' ? 'gradient' : 'colour' }]
        : [],
  );
  assert.deepStrictEqual(drawn, [
    { fill: 'colour' },
    { at: [50, 50], size: [20, 20] },
    { at: [0, 0], size: [10, 10] },
    // covering a square, centred
    { at: [-50, 100], size: [200, 100] },
    { fill: 'gradient' },
  ]);
});

test('a property with fewer values than the images takes them over again', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style><div style="width:100px;height:100px;' +
      'background-image:url(a.png),url(b.png),url(c.png);' +
      'background-size:10px 10px,20px 20px;background-repeat:no-repeat">' +
      '</div>',
  );
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops, {
    backgroundImageFor: () => ({ image: {}, width: 5, height: 5, ratio: 1 }),
  });
  // c, b and a, bottom up: the first size, the second, and the first again
  assert.deepStrictEqual(
    ops.flatMap((op) => (op.op === 'image' ? [op.w] : [])),
    [10, 20, 10],
  );
});

test("the root's background layers cover the canvas", async () => {
  const { node } = await render(
    '<html style="background:url(a.png) no-repeat,' +
      'url(b.png) no-repeat 30px 30px"><body></body></html>',
  );
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops, {
    backgroundImageFor: (url) =>
      url === 'a.png'
        ? { image: {}, width: 10, height: 10, ratio: 1 }
        : { image: {}, width: 20, height: 20, ratio: 1 },
  });
  assert.deepStrictEqual(
    ops.flatMap((op) => (op.op === 'image' ? [[op.x, op.y, op.w]] : [])),
    [
      [30, 30, 20],
      [0, 0, 10],
    ],
  );
});

metric('a layer is drawn over the one under it', async () => {
  const ctx = await renderWithImages(
    '<style>body{margin:0}div{width:60px;height:30px;' +
      'background:linear-gradient(#0000ff,#0000ff) no-repeat 20px 10px / ' +
      '5px 5px,url(red.png) no-repeat 20px 10px,#00ff00}</style><div></div>',
  );
  await expectPixel(ctx, 22, 12, '#0000ff', {
    message: 'the top layer, over the image',
  });
  await expectPixel(ctx, 27, 17, '#ff0000', { message: 'the image' });
  await expectPixel(ctx, 5, 5, '#00ff00', { message: 'the colour' });
});

test("an image is trimmed to its box's corners", async () => {
  // an avatar is a round photograph: a replaced image is clipped to the
  // curve of its content edge, and a background to its box's
  const { node } = await render(
    '<style>body{margin:0}</style><img src="a.png" style="display:block;' +
      'width:40px;height:40px;border-radius:50%;border:2px solid #000">' +
      '<div style="width:60px;height:30px;border-radius:50%;' +
      'background-image:url(b.png)"></div><img src="c.png" ' +
      'style="display:block;width:40px;height:40px">',
  );
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops, {
    imageFor: () => ({}),
    backgroundImageFor: () => ({ image: {}, width: 60, height: 30, ratio: 2 }),
  });
  // each image, and the clip in force where it is drawn
  const drawn = (x: number, y: number) => {
    const i = ops.findIndex(
      (op) => op.op === 'image' && op.x === x && op.y === y,
    );
    assert.ok(i >= 0, `an image drawn at ${x},${y}`);
    let depth = 0;
    for (let j = i - 1; j >= 0; j -= 1) {
      const op = ops[j];
      if (op.op === 'restore') depth += 1;
      else if (op.op === 'save') depth = Math.max(0, depth - 1);
      else if (op.op === 'clip' && depth === 0) return op;
    }
    return null;
  };
  // inside a 2px border: a circle 40px across, its radius 22px less 2px
  const avatar = drawn(2, 2)!;
  assert.deepStrictEqual(
    [avatar.x, avatar.y, avatar.w, avatar.h, avatar.radii],
    [2, 2, 40, 40, [20, 20, 20, 20]],
  );
  // the background's box is 60 by 30: an ellipse, clipped in curves
  const background = drawn(0, 44)!;
  assert.deepStrictEqual(
    [background.x, background.y, background.w, background.h, background.radii],
    [0, 44, 60, 30, null],
  );
  // and a square image is drawn with no clip of its own
  assert.strictEqual(drawn(0, 74), null);
});

metric(
  "a padding edge's corner wider than the padding box is cut to it",
  async () => {
    // CSS Backgrounds 3, 5.2: the padding edge's radius is the border's less
    // the border's width, 125px here in a padding box 100px across, and what
    // a background clipped to it covers is the box and inside the curve; the
    // curve ran on past the box, and the background was drawn in the border
    // beside it (WPT's background-clip-padding-box-with-border-radius-003)
    const { result } = await render(
      '<style>body{margin:0;background:#fff}</style><div style="width:50px;' +
        'height:50px;padding:25px;border:25px solid transparent;' +
        'border-radius:100% 0 0 0;background:#000;background-clip:padding-box">' +
        '</div>',
    );
    const at = async (x: number, y: number) =>
      (await pixelsIn(result.ctx, { x, y, width: 1, height: 1 }))[0];
    assert.strictEqual(await at(100, 100), 0, 'inside the curve: black');
    assert.strictEqual(await at(30, 30), 255, 'outside it: the page');
    assert.strictEqual(await at(135, 25), 255, 'the right border: the page');
    assert.strictEqual(await at(25, 135), 255, 'the bottom border: the page');
  },
);

test('background-clip and background-origin name the boxes a layer takes', async () => {
  // only `text` was read: a background was painted over the border box
  // and placed at the padding box's corner whatever they said (CSS
  // Backgrounds 3, 3.7 and 3.8)
  const frame =
    'width:100px;height:50px;padding:10px;border:5px solid transparent;';
  const fills = await fillsIn(
    `<div style="${frame}background:#fe0000 content-box"></div>` +
      `<div style="${frame}background:#fe0000;background-clip:padding-box;` +
      'border-radius:20px"></div>' +
      // two boxes: the origin, and then the clip
      `<div style="${frame}background:#fe0000 padding-box content-box"></div>`,
    '#fe0000',
  );
  assert.deepStrictEqual(
    fills.map((f) => [f.x, f.y, f.w, f.h, f.radii]),
    [
      [15, 15, 100, 50, null],
      [5, 85, 120, 70, [15, 15, 15, 15]],
      [15, 175, 100, 50, null],
    ],
  );
  const { node } = await render(
    '<style>body{margin:0}div{background:linear-gradient(#0000fe,#0000fe) ' +
      `no-repeat;background-size:10px 10px;${frame}}</style>` +
      '<div style="background-origin:content-box"></div>' +
      '<div style="background-origin:border-box"></div>' +
      '<div></div>',
  );
  assert.deepStrictEqual(
    gradientFills(await fillsOf(view(node))).map((t) => [t.x, t.y]),
    [
      [15, 15],
      [0, 80],
      [5, 165],
    ],
  );
});

test('background-clip reads border-area, alone and with text', async () => {
  // CSS Backgrounds 4, 2.1: a layer painted in what its border paints; and
  // in the shorthand a clip of its own, where a box is the origin
  const { node } = await render(
    '<div id="a" style="background-clip:border-area"></div>' +
      '<div id="b" style="background-clip:text border-area"></div>' +
      '<div id="c" style="background-clip:border-area, padding-box"></div>' +
      '<div id="d" style="background:url(x.png) border-area content-box"></div>' +
      '<div id="e" style="background:url(x.png) content-box border-area"></div>' +
      // three boxes is one too many
      '<div id="f" style="background:url(x.png) padding-box content-box ' +
      'border-area"></div>',
  );
  const el = view(node);
  const style = (id: string) =>
    (
      boxOf(el, id) as unknown as {
        style: Pick<
          ComputedStyle,
          | 'backgroundClip'
          | 'backgroundClips'
          | 'backgroundClipText'
          | 'backgroundOrigin'
          | 'backgroundImage'
        >;
      }
    ).style;
  assert.deepStrictEqual(
    [style('a').backgroundClip, style('a').backgroundClipText],
    ['border-area', false],
  );
  assert.deepStrictEqual(
    [style('b').backgroundClip, style('b').backgroundClipText],
    ['border-area', true],
    'the text as well',
  );
  assert.deepStrictEqual(style('c').backgroundClips, [
    'border-area',
    'padding-box',
  ]);
  for (const id of ['d', 'e']) {
    assert.deepStrictEqual(
      [style(id).backgroundOrigin, style(id).backgroundClip],
      ['content-box', 'border-area'],
      id,
    );
  }
  assert.strictEqual(style('f').backgroundImage, null, 'dropped');
});

metric(
  'background-clip: border-area paints where the border would, whatever its colour',
  async () => {
    // A transparent border still has its width and style, and a layer so
    // clipped is painted in them: a solid border's band, a double border's
    // two lines, a rounded border's ring. The value was not read, and the
    // background filled the box under the border.
    const { result } = await renderWithBytes(
      '<style>body{margin:0}div{width:60px;height:30px;margin-bottom:10px;' +
        'border:21px solid transparent;' +
        'background:linear-gradient(#0000ff,#0000ff);' +
        'background-clip:border-area}</style>' +
        '<div></div>' +
        '<div style="border-style:double"></div>' +
        '<div style="border-radius:50%"></div>' +
        // and in the border where the text has nothing to show it through
        '<div style="background-clip:text border-area"></div>',
      {},
    );
    const ctx = result.ctx;
    // each 102 by 72, 82 apart
    await expectPixel(ctx, 10, 10, '#0000ff', { message: 'in the border' });
    await expectPixel(ctx, 92, 36, '#0000ff', { message: 'its right side' });
    await expectPixel(ctx, 51, 36, '#ffffff', { message: 'inside it' });
    await expectPixel(ctx, 51, 85, '#0000ff', { message: 'the outer line' });
    await expectPixel(ctx, 51, 92, '#ffffff', { message: 'between the two' });
    await expectPixel(ctx, 51, 99, '#0000ff', { message: 'the inner line' });
    // and joined at the corners as the border's lines are painted: the
    // outer lines a frame, and the inner ones a frame inside it
    await expectPixel(ctx, 3, 92, '#0000ff', {
      message: 'the outer frame round the corner',
    });
    await expectPixel(ctx, 10, 99, '#ffffff', {
      message: "the top's inner line stopped at the left's",
    });
    await expectPixel(ctx, 2, 166, '#ffffff', { message: 'past the curve' });
    await expectPixel(ctx, 51, 170, '#0000ff', { message: 'in the ring' });
    await expectPixel(ctx, 51, 200, '#ffffff', { message: 'inside the ring' });
    await expectPixel(ctx, 10, 256, '#0000ff', {
      message: 'with the text, in the border too',
    });
    await expectPixel(ctx, 51, 282, '#ffffff', {
      message: 'and nowhere else',
    });
  },
);

test('a border-area clip is the border wherever the paint is cut', async () => {
  // A paint that reaches part of a box is cut to 64 pixels round what it
  // repaints, and the clip was built from that cut as though it were the
  // box. A 3D border's bands were placed a border's width in from each cut
  // edge, so 500px sides on a cut 148 across ran backwards, wound the other
  // way and cancelled the rest: a strip repainted across the border's
  // inner edge had no background in the border at all. A rounded border's
  // ring was the cut and the cut inset by the borders, which leaves no
  // hole once the border is wider than the margin: the background was
  // painted over the content, and a corner the cut went through was a
  // curve 300 across on a rectangle 148 across.
  const solid = 'border:500px solid #888888';
  // the border area of a box 2000 across, less the content's 1000
  const border = (x: number, y: number) =>
    !(x > 500 && x < 1500 && y > 500 && y < 1500);
  const inContent = { x: 1000, y: 1000, width: 20, height: 20 };
  const acrossEdge = { x: 490, y: 990, width: 20, height: 20 };
  const cases = [
    ['a 3D border', 'border:500px inset #888888', inContent, border],
    ['a 3D border', 'border:500px inset #888888', acrossEdge, border],
    ['a rounded one', `${solid};border-radius:20px`, inContent, border],
    ['a rounded one', `${solid};border-radius:20px`, acrossEdge, border],
    [
      'a rounded one, across its curve',
      `${solid};border-radius:300px`,
      { x: 80, y: 80, width: 20, height: 20 },
      (x: number, y: number) => Math.hypot(x - 300, y - 300) < 300,
    ],
  ] as const;
  for (const [name, style, damage, inside] of cases) {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        `<div style="width:1000px;height:1000px;${style};` +
        'background:#ff0000;background-clip:border-area"></div>',
    );
    const { clips } = await pathsOf(view(node), damage);
    const at = `${name}, repainted at ${damage.x},${damage.y}`;
    assert.ok(clips.length <= 1, `one clip, or none: ${at}`);
    const wrong: string[] = [];
    for (let y = damage.y; y < damage.y + damage.height; y += 1) {
      for (let x = damage.x; x < damage.x + damage.width; x += 1) {
        const [px, py] = [x + 0.5, y + 0.5];
        // clear of the curve, which the recorder bends in straight lines
        if (Math.abs(Math.hypot(px - 300, py - 300) - 300) < 1) continue;
        const clipped = clips.length === 1 && windingAt(clips[0], px, py) !== 0;
        if (clipped !== inside(px, py)) wrong.push(`${x},${y}`);
      }
    }
    assert.deepStrictEqual(
      wrong.slice(0, 4),
      [],
      `the border area and nothing else, ${at}: ${wrong.length} wrong`,
    );
  }
});

test("a border-area clip is a dashed or dotted side's pattern wherever the paint is cut", async () => {
  // The clip is made of the rectangles the border's dashes and dots are
  // painted as, and those were measured from the side cut to 64 pixels
  // round what is repainted: a 500px side in a strip 20 across had dashes
  // 296 long every 444, where they are 1000 long every 1500, so the
  // background showed in the gaps of a pattern the border did not have
  const cases = [
    [
      'a dashed left side',
      'border-left:500px dashed #888888',
      { x: 240, y: 700, width: 20, height: 1000 },
      (x: number, y: number) => x < 500 && y % 1500 < 1000,
    ],
    [
      'a dotted top',
      'border-top:500px dotted #888888',
      { x: 300, y: 240, width: 1000, height: 20 },
      (x: number, y: number) => y < 500 && x % 1000 < 500,
    ],
  ] as const;
  for (const [name, style, damage, inside] of cases) {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        `<div style="width:3000px;height:3000px;${style};` +
        'background:#ff0000;background-clip:border-area"></div>',
    );
    const { clips } = await pathsOf(view(node), damage);
    assert.ok(clips.length <= 1, `one clip, or none: ${name}`);
    const wrong: string[] = [];
    for (let y = damage.y; y < damage.y + damage.height; y += 1) {
      for (let x = damage.x; x < damage.x + damage.width; x += 1) {
        const [px, py] = [x + 0.5, y + 0.5];
        const clipped = clips.length === 1 && windingAt(clips[0], px, py) !== 0;
        if (clipped !== inside(px, py)) wrong.push(`${x},${y}`);
      }
    }
    assert.deepStrictEqual(
      wrong.slice(0, 4),
      [],
      `the side's own pattern, ${name}: ${wrong.length} wrong`,
    );
  }
});

test('a rounded background cut to what the paint reaches keeps its shape', async () => {
  // A paint that reaches part of a box cuts its background to 64 pixels
  // round what it repaints, and the cut was filled with the box's own
  // corners: a corner left at a cut edge curves no further into it than
  // its radius, which leaves what is painted alone while the radius is no
  // more than 64. A circle's is more. A strip repainted across the curve of
  // one 400 across was filled as a rectangle 148 across with corners of
  // 200, a path that crosses itself, and an image in the box was clipped
  // to it: the strip was filled outside the circle and left bare inside.
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="width:380px;height:380px;border:10px solid #0000ff;' +
      'background:#ffcc00 url(a.png);border-radius:50%"></div>',
  );
  const ink = parseColor('#ffcc00');
  const circle = (x: number, y: number) => Math.hypot(x - 200, y - 200) < 200;
  // across the curve, by its top, its left and two of its corners
  const strips = [
    { x: 150, y: 0, width: 20, height: 20 },
    { x: 0, y: 150, width: 20, height: 20 },
    { x: 330, y: 40, width: 20, height: 20 },
    { x: 50, y: 50, width: 20, height: 20 },
  ];
  for (const damage of strips) {
    const { fills, clips } = await pathsOf(view(node), damage, () => ({
      image: {},
      width: 400,
      height: 400,
      ratio: 1,
    }));
    const at = `repainted at ${damage.x},${damage.y}`;
    const colour = fills.filter((f) => f.style === ink);
    assert.strictEqual(colour.length, 1, `one fill of the colour, ${at}`);
    assert.strictEqual(clips.length, 1, `one clip, the image's, ${at}`);
    const wrong: string[] = [];
    for (let y = damage.y; y < damage.y + damage.height; y += 1) {
      for (let x = damage.x; x < damage.x + damage.width; x += 1) {
        const [px, py] = [x + 0.5, y + 0.5];
        // clear of the curve, which the recorder bends in straight lines
        if (Math.abs(Math.hypot(px - 200, py - 200) - 200) < 1) continue;
        const inside = circle(px, py);
        if ((windingAt(colour[0].outlines, px, py) !== 0) !== inside) {
          wrong.push(`colour ${x},${y}`);
        }
        if ((windingAt(clips[0], px, py) !== 0) !== inside) {
          wrong.push(`image ${x},${y}`);
        }
      }
    }
    assert.deepStrictEqual(
      wrong.slice(0, 4),
      [],
      `the circle and nothing else, ${at}: ${wrong.length} wrong`,
    );
  }
});

metric(
  'an inline box whose background is an image or a gradient alone is painted',
  async () => {
    // A span was painted where it had a background colour, a border or an
    // outline, so an image with no colour under it was asked for and never
    // drawn, and a gradient alone — a highlighter's — was not drawn either
    const { result } = await renderWithBytes(
      '<style>body{margin:0}p{margin:0;font:20px/40px sans-serif;' +
        'color:transparent}span{background:url(b.svg)}</style>' +
        '<p><span>xxxxxxxx</span></p>' +
        '<p><span style="border:6px solid transparent;' +
        'background-clip:border-area">xxxxxxxx</span></p>' +
        '<p><span style="background:linear-gradient(#00ff00,#00ff00)">' +
        'xxxxxxxx</span></p>',
      {
        'b.svg': svgBytes(
          `<svg ${SVG_NS} width="10" height="10">` +
            '<rect width="10" height="10" fill="#0000ff"/></svg>',
        ),
      },
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 30, 20, '#0000ff', { message: 'the image' });
    await expectPixel(ctx, 3, 60, '#0000ff', { message: 'in its border' });
    await expectPixel(ctx, 30, 60, '#ffffff', { message: 'and not inside it' });
    await expectPixel(ctx, 30, 100, '#00ff00', { message: 'the gradient' });
  },
);

test("background-repeat's space and round fit whole tiles", async () => {
  // Both were read as `repeat` (CSS Backgrounds 3, 3.4): `space` sets as
  // many whole tiles as fit, the first and last against the edges and the
  // rest spread between, or one where two do not fit; `round` sizes the
  // tile so that a whole number of them fit
  const { node } = await render(
    '<style>body{margin:0}div{width:96px;height:30px;' +
      'background:linear-gradient(#0000fe,#0000fe);background-size:30px 30px}' +
      '</style>' +
      '<div style="background-repeat:space no-repeat"></div>' +
      '<div style="background-repeat:round no-repeat"></div>' +
      '<div style="background-repeat:space no-repeat;background-size:60px 30px;' +
      'background-position:right"></div>',
  );
  assert.deepStrictEqual(
    gradientFills(await fillsOf(view(node))).map((t) => [t.x, t.y, t.w]),
    [
      [0, 0, 30],
      [33, 0, 30],
      [66, 0, 30],
      [0, 30, 32],
      [32, 30, 32],
      [64, 30, 32],
      [36, 60, 60],
    ],
  );
});

test('a rounded background stops a pixel under an opaque border, which hides its edge, and goes out to it under any other', async () => {
  // Out to the border's own edge, both were smoothed over the same pixels at
  // each corner, and the background showed as a fringe round the border
  // (WPT's css-backgrounds/background-image-centered-with-border-radius)
  const box = (style: string) =>
    '<div style="width:40px;height:20px;border-radius:8px;' +
    `background:#ff0000;${style}"></div>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      box('border:4px solid #00ff00') +
      // a hair of a border, one that lets it through, one with gaps and one
      // with a side missing
      box('border:1px solid #00ff00') +
      box('border:4px solid rgba(0,255,0,0.5)') +
      box('border:4px dashed #00ff00') +
      box('border:4px solid #00ff00;border-top:none') +
      // and square, whose edges fall on whole pixels
      box('border:4px solid #00ff00;border-radius:0'),
  );
  const red = (await fillsOf(view(node)))
    .filter((f) => f.style === parseColor('#ff0000'))
    .map((f) => [f.x, f.y, f.w, f.h, f.radii?.[0] ?? 0]);
  assert.deepStrictEqual(red, [
    [1, 1, 46, 26, 7],
    [0, 28, 42, 22, 8],
    [0, 50, 48, 28, 8],
    [0, 78, 48, 28, 8],
    [0, 106, 48, 24, 8],
    [0, 130, 48, 28, 0],
  ]);
});

test('a background stops under the border at a rounded corner of any shape, and whatever a side with square corners has', async () => {
  // WPT's css-break/borders-003 and -004, whose reference has a box a column
  // and the columns one box, and css-borders/corner-shape/corner-shape-square
  const own =
    'width:40px;border:4px solid #00ff00;border-radius:8px;background:#ff0000;';
  const red = async (body: string) => {
    const { node } = await render(`<style>body{margin:0}</style>${body}`, 300);
    const fills = (await fillsOf(view(node))).filter(
      (f) => f.style === parseColor('#ff0000'),
    );
    cleanup();
    return fills.map((f) => [f.x, f.y, f.w, f.h]);
  };
  assert.deepStrictEqual(
    await red(
      `<div style="${own}height:20px;border-bottom:none;` +
        'border-bottom-left-radius:0;border-bottom-right-radius:0"></div>',
    ),
    [[1, 1, 46, 23]],
  );
  // round at one corner and square at the others, by its shape or its radii
  const shaped = await red(
    `<div style="${own}height:20px;` +
      'corner-shape:square square round square"></div>',
  );
  assert.deepStrictEqual(shaped, [[1, 1, 46, 26]]);
  assert.deepStrictEqual(
    await red(`<div style="${own}height:20px;border-radius:0 0 8px 0"></div>`),
    shaped,
  );
});

test("background-repeat: space sets an image's tiles from the box's own edge, on the pixels each falls nearest", async () => {
  // A box a fraction of a pixel down the page had that counted twice, so
  // its tiles were a pixel off the colour under them (WPT's
  // css-backgrounds/background-repeat/background-repeat-space)
  const { node } = await render(
    '<style>body{margin:0;padding:10.4px 0 0 20.3px}' +
      'div{width:100px;height:44px;background:#0000fe url(t.png) space}' +
      '</style><div></div>',
  );
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops, {
    backgroundImageFor: () => ({
      image: { width: 40, height: 20 },
      width: 40,
      height: 20,
      ratio: 2,
    }),
  });
  assert.deepStrictEqual(
    shownImages(ops).map(({ x, y, w, h }) => [x, y, w, h]),
    // 40px tiles 60px apart, and 20px ones 24px apart
    [
      [20, 10, 40, 20],
      [80, 10, 40, 20],
      [20, 34, 40, 20],
      [80, 34, 40, 20],
    ],
  );
});

/** The images a paint drew that show through the clips around them. */
function shownImages(ops: PaintOp[]) {
  type Area = { x: number; y: number; w: number; h: number };
  const meet = (a: Area, b: Area): Area => {
    const x = Math.max(a.x, b.x);
    const y = Math.max(a.y, b.y);
    return {
      x,
      y,
      w: Math.min(a.x + a.w, b.x + b.w) - x,
      h: Math.min(a.y + a.h, b.y + b.h) - y,
    };
  };
  let clip: Area | null = null;
  const saved: (Area | null)[] = [];
  const shown: Area[] = [];
  for (const op of ops) {
    if (op.op === 'save') saved.push(clip);
    else if (op.op === 'restore') clip = saved.pop() ?? null;
    else if (op.op === 'clip') clip = clip ? meet(clip, op) : op;
    else if (op.op === 'image') {
      const seen = clip ? meet(clip, op) : op;
      if (seen.w > 0 && seen.h > 0) {
        shown.push({ x: op.x, y: op.y, w: op.w, h: op.h });
      }
    }
  }
  return shown;
}

metric(
  "a wrapped inline box's image is placed in its fragments laid end to end",
  async () => {
    // CSS Fragmentation 3, 5.4: `box-decoration-break: slice`, CSS's
    // default, places a box's background as though its fragments were one
    // box end to end, of which each shows its slice. An arrow `no-repeat`
    // in a link's left padding was placed in each fragment's own padding
    // box, and so drawn again over the text at the start of every line the
    // link wrapped onto
    const { node } = await render(
      '<style>body{margin:0;font:16px/30px sans-serif}p{margin:0;' +
        'width:160px}a{padding-left:20px;background:#ffff00 url(i.png) ' +
        '0 3px no-repeat}</style><p>Read <a href="#">the guide for the ' +
        'whole design team</a> first.</p>',
    );
    const ops: PaintOp[] = [];
    await fillsOf(view(node), ops, {
      backgroundImageFor: () => ({
        image: {},
        width: 10,
        height: 10,
        ratio: 1,
      }),
    });
    const yellow = parseColor('#ffff00');
    const fragments = ops.flatMap((op) =>
      op.op === 'fill' && op.style === yellow ? [op] : [],
    );
    assert.ok(fragments.length >= 2, 'the link wraps');
    assert.deepStrictEqual(
      shownImages(ops).map((r) => [r.x, r.y]),
      [[fragments[0].x, fragments[0].y + 3]],
      'on the first fragment alone',
    );
  },
);

metric(
  "a wrapped inline box's gradient runs across its fragments, and `clone` starts it on each",
  async () => {
    // Sliced, a gradient spans the strip a box's fragments make laid end
    // to end in its direction, the first line's fragment at its start —
    // the left, or the right where the box is right to left — and each
    // line's carries on where the line before's stopped; it started again
    // on each. `box-decoration-break: clone` places it in each fragment's
    // own box, as it was
    const { node } = await render(
      '<style>body{margin:0;font:16px/30px sans-serif}p{margin:0;' +
        'width:160px;height:150px}span{background:linear-gradient(' +
        'to right,#ff0000,#0000ff)}#c{box-decoration-break:clone}</style>' +
        '<p>A <span>gradient across every line this wraps onto</span></p>' +
        '<p dir="rtl">A <span>gradient across every line this wraps onto' +
        '</span></p><p>A <span id="c">gradient across every line this ' +
        'wraps onto</span></p><p><i id="w" style="-webkit-box-decoration-' +
        'break:clone">prefixed</i></p>',
    );
    const el = view(node);
    const fills = gradientFills(await fillsOf(el));
    // each paragraph's fragments, a line at a time, and each one's slice
    // of its gradient's line: from how far along it its left edge is to
    // how far its right edge is, in pixels
    const slices = (p: number) =>
      fills
        .filter((f) => f.y >= p * 150 && f.y < (p + 1) * 150)
        .sort((a, b) => a.y - b.y)
        .map((f) => ({
          from: f.x - f.line[0],
          to: f.x + f.w - f.line[0],
          length: f.line[2] - f.line[0],
        }));
    const near = (a: number, b: number, message: string) =>
      assert.ok(Math.abs(a - b) <= 1, `${message}: ${a} against ${b}`);
    const ltr = slices(0);
    assert.ok(ltr.length >= 2, 'the span wraps');
    near(ltr[0].from, 0, 'the first line starts it');
    for (let i = 1; i < ltr.length; i += 1) {
      near(ltr[i].from, ltr[i - 1].to, `line ${i + 1} carries it on`);
    }
    near(ltr.at(-1)!.to, ltr.at(-1)!.length, 'and the last ends it');

    const rtl = slices(1);
    assert.ok(rtl.length >= 2, 'the right-to-left span wraps');
    near(rtl[0].to, rtl[0].length, 'its first line is at the right end');
    for (let i = 1; i < rtl.length; i += 1) {
      near(rtl[i].to, rtl[i - 1].from, `line ${i + 1} carries it on leftward`);
    }
    near(rtl.at(-1)!.from, 0, 'and its last is at the left');

    const cloned = slices(2);
    assert.ok(cloned.length >= 2, 'the cloned span wraps');
    for (const [i, slice] of cloned.entries()) {
      near(slice.from, 0, `line ${i + 1} starts it again`);
      near(slice.to, slice.length, `and line ${i + 1} ends it`);
    }
    assert.strictEqual(
      (boxOf(el, 'w') as unknown as { style: ComputedStyle }).style
        .boxDecorationBreak,
      'clone',
      'under its prefixed name too',
    );
  },
);

metric(
  'nothing of a box is shown while an image of its mask, or the document its clip path is in, is on its way',
  async () => {
    // as Chrome has it (WPT mask-image-multi-layer-while-loading,
    // clip-path-url-reference-empty-while-loading): what the gradient alone
    // shows is no step on the way
    const waiting = new Map<string, () => void>();
    const svg = (inside: string) =>
      new TextEncoder().encode(
        '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20">' +
          `${inside}</svg>`,
      );
    const answers: Record<string, Uint8Array | null> = {
      'mask.svg': svg('<rect width="20" height="20"/>'),
      'gone.svg': null,
      'clip.svg?a=f(1)': svg(
        '<clipPath id="c"><rect width="20" height="20"/></clipPath>',
      ),
    };
    const result = await renderX11(
      h(
        'box',
        { style: { width: 300, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0;background:#fff}div{width:40px;height:20px;' +
            'background:#008000}</style>' +
            '<div style="mask-image:linear-gradient(#000,#000),url(mask.svg)">' +
            '</div><div style="mask-image:linear-gradient(#000,#000),' +
            'url(gone.svg)"></div>' +
            '<div style="clip-path:url(\'clip.svg?a=f(1)#c\')"></div>',
          partial: false,
          'data-testname': 'doc',
          onResource: (r: ResourceRequest) =>
            r.kind !== 'image'
              ? null
              : new Promise<ResourceResult | null>((answer) => {
                  waiting.set(r.url, () => {
                    const bytes = answers[r.url];
                    answer(bytes ? { kind: 'image', bytes } : null);
                  });
                }),
        }),
      ),
      { width: 340, height: 200, fonts: FONTS! },
    );
    await act();
    const white: [number, number, number] = [255, 255, 255];
    const green: [number, number, number] = [0, 128, 0];
    for (const url of Object.keys(answers)) {
      await waitFor(() =>
        assert.ok(waiting.has(url), `${url} is not asked for`),
      );
    }
    for (const y of [10, 30, 50]) await expectPixel(result.ctx, 10, y, white);
    for (const go of waiting.values()) go();
    await waitFor(async () => {
      for (const y of [10, 30, 50]) await expectPixel(result.ctx, 10, y, green);
    });
    await expectPixel(result.ctx, 30, 30, green);
    await expectPixel(result.ctx, 30, 50, white);
  },
);

metric(
  'an image that arrives to be painted only repaints the boxes that asked for it, and not the document',
  async () => {
    // glisse writes a data URL for its menu's rim at each size the menu
    // comes to as it opens, and each that arrived repainted the window
    let release: (() => void) | null = null;
    const paragraphs = Array.from(
      { length: 30 },
      (_, i) => `<p style="margin:0">Paragraph ${i}</p>`,
    ).join('');
    const result = await renderX11(
      h(
        'box',
        { style: { width: 300, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0}#bg{width:40px;height:20px;' +
            'background:url(bg.png)}</style>' +
            paragraphs +
            '<div id="bg"></div>',
          partial: false,
          'data-testname': 'doc',
          onResource: (r: ResourceRequest) =>
            r.kind !== 'image'
              ? null
              : new Promise<ResourceResult>((answer) => {
                  release = () => answer({ kind: 'image', bytes: RED_PNG });
                }),
        }),
      ),
      { width: 340, height: 700, fonts: FONTS! },
    );
    await act();
    const el = view(screen.getByTestName('doc') as DrawnNode);
    await waitFor(() => assert.ok(release, 'not asked for'));
    await snapshot(result, el);
    const damage: unknown[] = [];
    const invalidate = el.invalidate.bind(el);
    el.invalidate = ((
      layout?: boolean,
      rect?: unknown,
      reason?: Parameters<typeof el.invalidate>[2],
    ) => {
      damage.push(rect);
      return invalidate(layout, rect as never, reason);
    }) as typeof el.invalidate;
    try {
      release!();
      const box = boxOf(el, 'bg');
      await waitFor(() =>
        expectPixel(result.ctx, 20, Math.round(box.y) + 10, [255, 0, 0]),
      );
    } finally {
      delete (el as { invalidate?: unknown }).invalidate;
    }
    assert.ok(damage.length > 0, 'nothing repainted');
    assert.ok(!damage.includes(el), 'the whole document repainted');
    assert.strictEqual(
      bytesApart(await snapshot(result, el), await rebuilt(result, el)),
      0,
      'as a build of the whole document draws it',
    );
  },
);

metric(
  'an icon a hundred rows share repaints the rows as it arrives, and not the document around them',
  async () => {
    // TodoMVC draws each row's tick box with one image: past sixteen boxes
    // its arrival repainted the whole window
    let release: (() => void) | null = null;
    const result = await renderX11(
      h(
        'box',
        { style: { width: 300, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0}p{margin:0}li{display:block;height:4px;' +
            'background:url(bg.png) no-repeat}ul{margin:0;padding:0}</style>' +
            '<p>Above the list</p><ul>' +
            '<li></li>'.repeat(100) +
            '</ul>' +
            '<p>Below the list</p>'.repeat(10),
          partial: false,
          'data-testname': 'doc',
          onResource: (r: ResourceRequest) =>
            r.kind !== 'image'
              ? null
              : new Promise<ResourceResult>((answer) => {
                  release = () => answer({ kind: 'image', bytes: RED_PNG });
                }),
        }),
      ),
      { width: 340, height: 700, fonts: FONTS! },
    );
    await act();
    const el = view(screen.getByTestName('doc') as DrawnNode);
    await waitFor(() => assert.ok(release, 'not asked for'));
    await snapshot(result, el);
    const damage: unknown[] = [];
    const invalidate = el.invalidate.bind(el);
    el.invalidate = ((
      layout?: boolean,
      rect?: unknown,
      reason?: Parameters<typeof el.invalidate>[2],
    ) => {
      damage.push(rect);
      return invalidate(layout, rect as never, reason);
    }) as typeof el.invalidate;
    release!();
    await imagesIn(el);
    delete (el as { invalidate?: unknown }).invalidate;
    assert.ok(damage.length > 0, 'nothing repainted');
    assert.ok(!damage.includes(el), 'the whole document repainted');
    assert.strictEqual(
      bytesApart(await snapshot(result, el), await rebuilt(result, el)),
      0,
      'as a build of the whole document draws it',
    );
  },
);

metric(
  'an image painted only, under glass or in a box scaled as a menu opens, repaints its box and not the document',
  async () => {
    // glisse's menus are glass, and grow into place while the rim written for
    // each size arrives: an `<img>`'s arrival repaints all of the document
    // there, and these may not
    for (const around of [
      'backdrop-filter:blur(4px)',
      'transform:scale(.96)',
    ]) {
      let release: (() => void) | null = null;
      const result = await renderX11(
        h(
          'box',
          { style: { width: 300, flexDirection: 'column' } },
          h(Html, {
            source:
              '<style>body{margin:0}p{margin:0}#bg{width:40px;height:20px;' +
              'background:url(bg.png)}</style>' +
              `<div style="${around}"><div id="bg"></div></div>` +
              '<p>Text under it</p>'.repeat(20),
            partial: false,
            'data-testname': 'doc',
            onResource: (r: ResourceRequest) =>
              r.kind !== 'image'
                ? null
                : new Promise<ResourceResult>((answer) => {
                    release = () => answer({ kind: 'image', bytes: RED_PNG });
                  }),
          }),
        ),
        { width: 340, height: 700, fonts: FONTS! },
      );
      await act();
      const el = view(screen.getByTestName('doc') as DrawnNode);
      await waitFor(() => assert.ok(release, 'not asked for'));
      await snapshot(result, el);
      const damage: unknown[] = [];
      const invalidate = el.invalidate.bind(el);
      el.invalidate = ((
        layout?: boolean,
        rect?: unknown,
        reason?: Parameters<typeof el.invalidate>[2],
      ) => {
        damage.push(rect);
        return invalidate(layout, rect as never, reason);
      }) as typeof el.invalidate;
      release!();
      await imagesIn(el);
      delete (el as { invalidate?: unknown }).invalidate;
      assert.ok(damage.length > 0, `${around}: nothing repainted`);
      assert.ok(!damage.includes(el), `${around}: the whole document`);
      cleanup();
    }
  },
);

metric(
  'an image that arrives to be painted only is painted, the boxes kept; one an image is sized by lays them out again',
  async () => {
    // A page's backgrounds arrive one at a time over a network, after the
    // build that asked for them. None of them is a box's size, and each was a
    // build and a layout of the whole document; an <img> without a size is
    // one, and is laid out again at it, on the same boxes (`_imageArrived`).
    const BLUE = solidPng(30, 16, [0, 0, 255]);
    const waiting = new Map<string, () => void>();
    const { result } = await (async () => {
      const result = await renderX11(
        h(
          'box',
          { style: { width: 300, flexDirection: 'column' } },
          h(Html, {
            source:
              '<style>body{margin:0}#bg{width:40px;height:20px;' +
              'background:url(bg.png)}#bd{width:40px;height:20px;' +
              'border:4px solid;border-image:url(bg.png) 4}' +
              'img{display:block}</style>' +
              '<div id="bg"></div><div id="bd"></div><img id="im" src="im.png">',
            partial: false,
            'data-testname': 'doc',
            onResource: (r: ResourceRequest) => {
              if (r.kind !== 'image') return null;
              const bytes = r.url === 'im.png' ? BLUE : RED_PNG;
              return new Promise<ResourceResult>((answer) =>
                waiting.set(r.url, () => answer({ kind: 'image', bytes })),
              );
            },
          }),
        ),
        { width: 340, height: 200, fonts: FONTS! },
      );
      await act();
      return { result };
    })();
    const el = view(screen.getByTestName('doc') as DrawnNode);
    await waitFor(() =>
      assert.ok(waiting.has('bg.png') && waiting.has('im.png')),
    );
    const before = treeOf(el);
    await expectPixel(result.ctx, 20, 10, [255, 255, 255], {
      message: 'nothing yet',
    });
    // the background: painted, from the same boxes
    waiting.get('bg.png')!();
    await waitFor(() => expectPixel(result.ctx, 20, 10, [255, 0, 0]));
    assert.strictEqual(treeOf(el), before, 'not built again');
    await expectPixel(result.ctx, 2, 22, [255, 0, 0], {
      message: 'the border image too',
    });
    assert.strictEqual(
      bytesApart(await snapshot(result, el), await rebuilt(result, el)),
      0,
      'as a build of the whole document draws it',
    );
    // the image without a size: laid out again at its size
    const built = treeOf(el);
    assert.deepStrictEqual(
      [boxOf(el, 'im').width, boxOf(el, 'im').height],
      [0, 0],
    );
    waiting.get('im.png')!();
    await waitFor(() =>
      assert.deepStrictEqual(
        [boxOf(el, 'im').width, boxOf(el, 'im').height],
        [30, 16],
      ),
    );
    assert.strictEqual(treeOf(el), built, 'on the same boxes');
    assert.strictEqual(
      bytesApart(await snapshot(result, el), await rebuilt(result, el)),
      0,
      'as a build of the whole document draws it',
    );
  },
);

metric(
  'an SVG background drawn again at its size is copied from a raster of it, the pixels its paths set',
  async () => {
    // Set from its paths at every paint that reached it, a drawing of a
    // few tens of kilobytes was milliseconds a paint: Zen Garden 219's
    // fixed backgrounds at every frame of a scroll. Its second drawing at a
    // size keeps a raster, and every drawing after copies it: a repeated
    // tile from the first paint, a lone one from the second.
    const drawing = svgBytes(
      `<svg ${SVG_NS} width="40" height="30" viewBox="0 0 40 30">` +
        '<defs><linearGradient id="g"><stop offset="0" stop-color="#0000ff"/>' +
        '<stop offset="1" stop-color="#ff00ff"/></linearGradient></defs>' +
        '<rect width="40" height="30" fill="url(#g)"/>' +
        '<circle cx="17.3" cy="13.6" r="9.4" fill="#ffcc00"/></svg>',
    );
    for (const scale of [1, 2]) {
      const { result, el } = await renderWithBytes(
        '<style>body{margin:0}div{height:60px}' +
          '#lone{background:url(a.svg) 3px 4px/33.3px auto no-repeat}' +
          '#tiled{background:url(a.svg) 0 0/21.7px auto}</style>' +
          '<div id="lone"></div><div id="tiled"></div>',
        { 'a.svg': drawing },
        200,
        scale,
      );
      const proto = SvgDrawing.prototype;
      const draw = proto.drawImage;
      let set = 0;
      proto.drawImage = function (
        this: SvgDrawing,
        ...args: Parameters<typeof draw>
      ) {
        set += 1;
        return draw.apply(this, args);
      };
      try {
        const repaint = async () => {
          set = 0;
          (
            el as unknown as {
              invalidate(all: boolean, by: unknown, why: string): void;
            }
          ).invalidate(false, el, 'test');
          return snapshot(result, el);
        };
        const first = await snapshot(result, el);
        const second = await repaint();
        assert.strictEqual(set, 1, `${scale}x: the lone one's raster is made`);
        const third = await repaint();
        assert.strictEqual(set, 0, `${scale}x: and nothing is set from paths`);
        assert.strictEqual(bytesApart(first, second), 0, `${scale}x: second`);
        assert.strictEqual(bytesApart(first, third), 0, `${scale}x: third`);
      } finally {
        proto.drawImage = draw;
      }
      cleanup();
    }
  },
);

metric(
  'a gradient straight across or down is filled a run of one colour at a time, the pixels its shading draws',
  async () => {
    // Zen Garden 214's page is `linear-gradient(to right, #fff 66%,
    // #e5ede8 66%)` behind its sidebar, two colours, which was shaded and
    // copied down the window at every frame of a resize. Each opaque run is
    // filled, a transparent one is not drawn, and what runs between two
    // colours is shaded as it was: across, back across, down, mixed, and a
    // stop on a pixel's centre, which is left to the shading
    const page =
      '<style>body{margin:0}div{height:50px;margin:6px 0}' +
      '#a{width:333px;background:linear-gradient(to right,#ffffff 66%,#e5ede8 66%)}' +
      '#b{width:301px;background:linear-gradient(to left,#ff0000 30%,#0000ff 30%)}' +
      '#c{width:120px;height:150px;background:linear-gradient(to bottom,' +
      '#00aa00 0 40px,#aa0000 40px 62%,#0000aa 62%)}' +
      '#d{width:316px;background:linear-gradient(to right,#ffffff 0 25%,' +
      '#000000 75% 100%)}' +
      '#e{width:290px;background:linear-gradient(to right,' +
      'rgba(255,255,255,0) 50%,rgba(0,0,255,.5) 50%,rgba(0,0,255,0))}' +
      '#f{width:200px;background:linear-gradient(to right,#ff0000 50.25%,' +
      '#00ff00 50.25%)}' +
      '#g{width:333px;background:linear-gradient(to right,' +
      '#11aa44 50%,#fafa00 50%)}</style>' +
      '<div id="a"></div><div id="b"></div><div id="c"></div>' +
      '<div id="d"></div><div id="e"></div><div id="f"></div>' +
      '<div id="g"></div>';
    for (const scale of [1, 2]) {
      const result = await renderX11(
        h(
          'box',
          { style: { width: 400, flexDirection: 'column' } },
          h(Html, { source: page, partial: false, 'data-testname': 'doc' }),
        ),
        { width: 440, height: 600, fonts: FONTS!, scale },
      );
      const el = view(screen.getByTestName('doc') as DrawnNode);
      let proto = Object.getPrototypeOf(result.ctx);
      while (!Object.prototype.hasOwnProperty.call(proto, 'getTransform')) {
        proto = Object.getPrototypeOf(proto);
      }
      const get = proto.getTransform;
      let shades = 0;
      let draw = proto;
      while (
        !Object.prototype.hasOwnProperty.call(draw, 'createLinearGradient')
      ) {
        draw = Object.getPrototypeOf(draw);
      }
      const create = draw.createLinearGradient;
      draw.createLinearGradient = function (this: unknown, ...a: unknown[]) {
        shades += 1;
        return create.apply(this, a);
      };
      try {
        const repaint = () => {
          shades = 0;
          (
            el as unknown as {
              invalidate(all: boolean, by: unknown, why: string): void;
            }
          ).invalidate(false, el, 'props');
          return snapshot(result, el);
        };
        const runs = await repaint();
        // #a and #b are two colours each, and #c three: shaded nothing; #d
        // and #e shade what runs between, and #f and #g, whose stops fall
        // on a pixel's centre, all of it
        assert.ok(shades <= 4, `${scale}x: ${shades} shaded`);
        // a context with no matrix to read shades all of each, as it was
        proto.getTransform = undefined;
        const shaded = await repaint();
        assert.strictEqual(bytesApart(runs, shaded), 0, `${scale}x`);
      } finally {
        proto.getTransform = get;
        draw.createLinearGradient = create;
      }
      cleanup();
    }
  },
);

metric(
  'a large gradient straight down or across is copied from a strip of it, the pixels it fills',
  async () => {
    // Shaded a pixel at a time, a page's body gradient was 7 ms of every
    // frame that repainted most of a window on macOS at 2x. One that runs
    // straight down does not change across, so a strip of it is shaded on
    // a surface and copied along; and one straight across, down. A small
    // one, a tile of one and one at a slant are filled as they were.
    // Where it is opaque, the pixels are the ones the fill drew.
    const page =
      '<style>body{margin:0;background:linear-gradient(to bottom,' +
      ' #102030, #e5ede8 120px, #ffffff)}' +
      '#a{height:280px;margin:10px 7px;background:linear-gradient(90deg,' +
      ' #ff0000, #00ff0080 30%, #0000ff)}' +
      '#b{height:40px;margin:10px;background:linear-gradient(45deg,' +
      ' #ff0000, #0000ff)}' +
      '#c{width:200px;height:200px;margin:10px;background:' +
      'linear-gradient(to top, #ff000080, #0000ff) 0 0/50px 50px}</style>' +
      '<div id="a"></div><div id="b"></div><div id="c"></div>';
    for (const scale of [1, 2]) {
      const result = await renderX11(
        h(
          'box',
          { style: { width: 400, flexDirection: 'column' } },
          h(Html, { source: page, partial: false, 'data-testname': 'doc' }),
        ),
        { width: 440, height: 600, fonts: FONTS!, scale },
      );
      const el = view(screen.getByTestName('doc') as DrawnNode);
      let proto = Object.getPrototypeOf(result.ctx);
      while (!Object.prototype.hasOwnProperty.call(proto, 'getTransform')) {
        proto = Object.getPrototypeOf(proto);
      }
      const get = proto.getTransform;
      let draw = proto;
      while (!Object.prototype.hasOwnProperty.call(draw, 'drawImage')) {
        draw = Object.getPrototypeOf(draw);
      }
      const drawImage = draw.drawImage;
      let copies = 0;
      draw.drawImage = function (this: unknown, ...args: unknown[]) {
        if (args.length === 9) copies += 1;
        return drawImage.apply(this, args);
      };
      try {
        const repaint = () => {
          copies = 0;
          (
            el as unknown as {
              invalidate(all: boolean, by: unknown, why: string): void;
            }
          ).invalidate(false, el, 'test');
          return snapshot(result, el);
        };
        const strips = await repaint();
        // the body's, 400 wide, and #a's, 280 down, at 64 a copy
        const wide = 400 * scale;
        const tall = 280 * scale;
        assert.strictEqual(
          copies,
          Math.ceil(wide / 64) + Math.ceil(tall / 64),
          `${scale}x: copied`,
        );
        // a context with no matrix to read fills each as it is
        proto.getTransform = undefined;
        const filled = await repaint();
        assert.strictEqual(copies, 0, `${scale}x: filled`);
        // the same pixels where the gradient is opaque; where it is not, a
        // strip holds it rounded to a level before it is laid over what
        // is under it, and may be a level off the fill
        const a = boxOf(el, 'a');
        const width = (el as unknown as DrawnNode).abs.width;
        let off = Math.abs(strips.length - filled.length);
        for (let i = 0; i < Math.min(strips.length, filled.length); i += 1) {
          if (strips[i] === filled[i]) continue;
          const x = Math.floor(i / 4) % width;
          const y = Math.floor(i / 4 / width);
          const inA =
            x >= a.x && x < a.x + a.width && y >= a.y && y < a.y + a.height;
          if (!inA || Math.abs(strips[i] - filled[i]) > 1) off += 1;
        }
        assert.strictEqual(off, 0, `${scale}x`);
      } finally {
        proto.getTransform = get;
        draw.drawImage = drawImage;
      }
      cleanup();
    }
  },
);

/** A PNG of RGBA pixels, `width` across. */
function rgbaPng(width: number, pixels: number[][]): Uint8Array {
  const png = new PNG({ width, height: pixels.length / width });
  png.data = Buffer.from(pixels.flat());
  return new Uint8Array(PNG.sync.write(png));
}

metric(
  'image-rendering: pixelated scales an image, and its background, to the nearest pixel',
  async () => {
    // CSS Images 3, 6.1: an image drawn larger than it is has each of its
    // pixels a block of one colour, where it was smoothed into the next.
    // WPT's progressive PNGs draw a 5x3 image at 95x57 so
    const image = rgbaPng(2, [
      [255, 0, 0, 255],
      [0, 0, 255, 255],
    ]);
    const { result } = await renderWithBytes(
      '<style>body{margin:0}img,div{display:block;width:40px;height:20px}' +
        '.p{image-rendering:pixelated}' +
        'div{background:url(a.png) 0 0/100% 100% no-repeat}</style>' +
        '<img class="p" src="a.png"><img src="a.png">' +
        '<div class="p"></div>',
      { 'a.png': image },
    );
    await act();
    const ctx = result.ctx;
    // a pixel short of the middle, which smoothing mixes and pixelated
    // leaves the left pixel's
    await expectPixel(ctx, 19, 10, '#ff0000', { message: 'pixelated' });
    await expectPixel(ctx, 20, 10, '#0000ff', { message: 'pixelated' });
    await expectPixel(ctx, 19, 50, '#ff0000', {
      message: "a background's tile",
    });
    const smooth = await new Promise<Uint8ClampedArray>((ok, fail) =>
      (
        ctx as unknown as {
          getImageData(
            x: number,
            y: number,
            w: number,
            h: number,
            cb: (e: unknown, d: { data: Uint8ClampedArray }) => void,
          ): void;
        }
      ).getImageData(19, 30, 1, 1, (e, d) => (e ? fail(e) : ok(d.data))),
    );
    assert.ok(
      smooth[0] < 250 && smooth[2] > 5,
      `smoothed where it is not asked: ${[...smooth]}`,
    );
  },
);

metric('a PNG cut short draws the rows its data reached', async () => {
  // PNG 3, 13.10: a browser shows an image as far as it has arrived.
  // Core's decoder refuses a file whose stream ends early, which drew
  // nothing at all. A row of red, then rows of noise, which no compression
  // shortens
  const width = 32;
  const random = mulberry32(7);
  const noise = () => Math.floor(random() * 256);
  const whole = rgbaPng(width, [
    ...new Array(width).fill([255, 0, 0, 255]),
    ...Array.from({ length: width * 7 }, () => [
      noise(),
      noise(),
      noise(),
      255,
    ]),
  ]);
  // cut a few rows into the noise, past the block's Huffman tables, which
  // hold back every byte before them: the IDAT's end and the IEND go
  const idat = Buffer.from(whole).indexOf('IDAT');
  const cut = whole.slice(0, idat + 4 + 300);
  const { result } = await renderWithBytes(
    '<style>body{margin:0;background:#ffffff}' +
      'img{display:block;width:32px;height:64px;' +
      'image-rendering:pixelated}</style><img src="a.png">',
    { 'a.png': cut },
  );
  await act();
  await expectPixel(result.ctx, 20, 4, '#ff0000', {
    message: 'the first row',
  });
  await expectPixel(result.ctx, 20, 60, '#ffffff', {
    message: 'and nothing where the data did not reach',
  });
});

test('an interlaced PNG cut short has the passes it reached, each pixel at its final value', () => {
  // a 2x2 image's Adam7 passes: the first is (0,0), the sixth (1,0) and
  // the seventh the second row; the rest hold none of it. Cut after the
  // sixth, the second row is not there
  const R = [255, 0, 0, 255];
  const G = [0, 255, 0, 255];
  const B = [0, 0, 255, 255];
  const raw = new Uint8Array([0, ...R, 0, ...G, 0, ...B, ...B]);
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, 2);
  new DataView(header.buffer).setUint32(4, 2);
  header.set([8, 6, 0, 0, 1], 8);
  const chunk = (name: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    new DataView(out.buffer).setUint32(0, data.length);
    out.set(
      [...name].map((c) => c.charCodeAt(0)),
      4,
    );
    out.set(data, 8);
    return out;
  };
  const bytes = Buffer.concat([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', new Uint8Array([1, 2, 3])),
  ]);
  const full = decodePartialPng(bytes, () => raw);
  assert.deepStrictEqual(
    [...full!.data],
    [...R, ...G, ...B, ...B],
    'every pass',
  );
  const cut = decodePartialPng(bytes, () => raw.subarray(0, 10));
  assert.deepStrictEqual(
    [...cut!.data],
    [...R, ...G, 0, 0, 0, 0, 0, 0, 0, 0],
    'the first and the sixth',
  );
  assert.strictEqual(
    decodePartialPng(new Uint8Array(4), () => raw),
    null,
  );
  // a file that reaches its IEND is whole, and not this one's to draw
  assert.strictEqual(
    decodePartialPng(
      Buffer.concat([bytes, chunk('IEND', new Uint8Array(0))]),
      () => raw,
    ),
    null,
  );
});

test("a PNG's tRNS key is read at its bit depth, and a chunk with a wrong CRC is still read", async () => {
  // as libpng and every browser read one (PNG 3, 11.3.2.1; WPT's
  // png/trns-chunk and png/errors/idat-crc-error-recovery), where pngjs
  // compared the key's two bytes whole and refused the file
  const red = pixelsPng(4, 4, () => [255, 0, 0]);
  const chunk = (name: string, data: number[]) => {
    const body = new Uint8Array([
      ...[...name].map((c) => c.charCodeAt(0)),
      ...data,
    ]);
    const out = new Uint8Array(12 + data.length);
    new DataView(out.buffer).setUint32(0, data.length);
    out.set(body, 4);
    new DataView(out.buffer).setUint32(8 + data.length, crc32(body));
    return out;
  };
  // a key of red, `ffff 0000 0000`, in an 8-bit image of red and green
  // halves: its high bits go, and the red half is transparent
  const halves = pixelsPng(4, 4, (x) => (x < 2 ? [255, 0, 0] : [0, 255, 0]));
  const keyed = Buffer.concat([
    halves.subarray(0, 33),
    chunk('tRNS', [0xff, 0xff, 0, 0, 0, 0]),
    halves.subarray(33),
  ]);
  const masked = keyMasked(keyed);
  assert.deepStrictEqual([...masked.subarray(41, 47)], [0, 0xff, 0, 0, 0, 0]);
  assert.deepStrictEqual([...keyed.subarray(41, 47)], [0xff, 0xff, 0, 0, 0, 0]);
  assert.strictEqual(crcsMended(masked), null, 'its CRC made again');
  assert.strictEqual(keyMasked(red), red, 'nothing to mask, nothing copied');
  // the image data's CRC wrong: the IEND after it is 12 bytes
  const bad = new Uint8Array(red);
  bad[bad.length - 13] ^= 0xff;
  assert.deepStrictEqual([...crcsMended(bad)!], [...red]);
  assert.strictEqual(crcsMended(red), null);
  assert.notDeepStrictEqual([...bad], [...red], 'the bytes handed in kept');
  const { result } = await renderWithBytes(
    '<style>body{margin:0;background:#fff}img{display:block}</style>' +
      '<img src="k.png"><img src="b.png">',
    { 'k.png': keyed, 'b.png': bad },
  );
  const at = async (x: number, y: number) => [
    ...(await pixelsIn(result.ctx, { x, y, width: 1, height: 1 })).slice(0, 3),
  ];
  assert.deepStrictEqual(await at(3, 1), [0, 255, 0], 'keyed: drawn');
  assert.deepStrictEqual(await at(1, 1), [255, 255, 255], 'its red keyed out');
  assert.deepStrictEqual(await at(1, 5), [255, 0, 0], 'a wrong CRC: drawn');
});

test('a filter() of a gradient through colour functions is the gradient with its stops filtered', async () => {
  // Filter Effects 1, 12: each colour function is a map of one colour to
  // another, so the gradient filtered is its stops filtered (WPT's
  // css/filter-effects/filter-function/filter-function-linear-gradient)
  const { node } = await render(
    '<div id="a" style="background-image:' +
      'filter(linear-gradient(red, orange), invert(1))"></div>' +
      '<div id="b" style="background-image:' +
      'filter(conic-gradient(red, blue), opacity(0.5))"></div>' +
      // an image needs pixels, and a blur: neither is drawn yet, and the
      // declaration goes as one this does not know
      '<div id="c" style="background-image:' +
      'filter(linear-gradient(red, blue), blur(2px))"></div>',
  );
  const el = view(node);
  const gradient = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style
      .backgroundGradient;
  const a = gradient('a')!;
  assert.strictEqual(a.kind, 'linear');
  assert.deepStrictEqual(
    a.stops.map((s) => parseColor(s.color)),
    [parseColor('rgb(0, 255, 255)'), parseColor('rgb(0, 90, 255)')],
  );
  const b = gradient('b')!;
  assert.strictEqual(b.kind, 'conic');
  assert.deepStrictEqual(
    b.stops.map((s) => parseColor(s.color)),
    [parseColor('rgba(255, 0, 0, 0.5)'), parseColor('rgba(0, 0, 255, 0.5)')],
  );
  assert.strictEqual(gradient('c'), null);
});

test('a filter() of an image is the image, with the list its pixels are put through', async () => {
  // its pixels are filtered as it is drawn, at the size it is drawn at
  // (WPT's css/filter-effects/filter-function/filter-function-003 and -007)
  const { node } = await render(
    '<div id="a" style="background-image:' +
      'filter(url(a.png), drop-shadow(5px 0 0 green))"></div>' +
      '<div id="b" style="background-image:filter(url(a.png), none)"></div>' +
      '<div id="c" style="background-image:filter(url(a.png), url(b.png), ' +
      'blur(3px))"></div>' +
      '<div id="d" style="background-image:filter(cross-fade(url(a.png), ' +
      'url(b.png)), none)"></div>',
  );
  const el = view(node);
  const image = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style
      .backgroundImage;
  const a = image('a') as { url: string; filter?: { fn: string }[] };
  assert.ok(a.url.endsWith('a.png'), a.url);
  assert.deepStrictEqual(
    a.filter?.map((f) => f.fn),
    ['drop-shadow'],
  );
  // `none` is no list of filters, and there is one list
  // (WPT's css/filter-effects/parsing/filter-function-invalid)
  assert.strictEqual(image('b'), null);
  assert.strictEqual(image('c'), null);
  assert.strictEqual(image('d'), null);
});

metric(
  'a fixed background in a transformed box scrolls with it, its own among them',
  async () => {
    // CSS Transforms 1, 3; each row is Chromium's: red where the gradient
    // starts at the box, and not where it starts at the viewport
    const box = (style: string, around = '') =>
      `<div style="${around}"><div class="b" style="${style}"></div></div>`;
    const { node, result } = await render(
      '<style>body{margin:0;background:#ffffff}.b{width:30px;height:20px;' +
        'background:linear-gradient(#ff0000 0 10px,#00ff00 10px) fixed}' +
        '</style><div style="height:20px"></div>' +
        box('') +
        box('transform:translate(0)') +
        box('', 'transform:translate(0)') +
        box('rotate:0deg') +
        box('will-change:transform') +
        box('', 'will-change:translate') +
        box('opacity:.99') +
        box('perspective:100px') +
        box('', 'filter:brightness(1)') +
        box('', 'contain:paint') +
        box('', 'writing-mode:vertical-rl'),
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    const scrolls: boolean[] = [];
    for (let i = 0; i < 11; i += 1) {
      const [red, green] = await pixelsIn(result.ctx, {
        x: abs.x + 15,
        y: abs.y + 20 + i * 20 + 4,
        width: 1,
        height: 1,
      });
      scrolls.push(red > 200 && green < 50);
    }
    assert.deepStrictEqual(scrolls, [
      false,
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
  },
);

metric(
  'cover and contain size an image in an area of no height or no width, and cover fills a box of padding alone',
  async () => {
    // CSS Backgrounds 3, 3.9: `cover` scales an image to cover its
    // positioning area, and an area of no height is wider than any ratio,
    // so a 2:1 image is as wide as the area and half that tall, drawn in
    // the box's padding below it. The width was divided by the height, and
    // an area of no height drew nothing; one of no width drew the image
    // (css-backgrounds/background-size-cover-003.html)
    const green = solidPng(100, 50, [0, 255, 0]);
    const box = (size: string, area: string) =>
      `<div style="${area};background:url(g.png) top left / ${size} ` +
      'no-repeat;background-origin:content-box"></div>';
    const { result } = await renderWithBytes(
      '<style>body{margin:0}</style>' +
        box('cover', 'height:0;width:100px;padding-bottom:100px') +
        box('cover', 'height:100px;width:0;padding-right:100px') +
        box('contain', 'height:0;width:100px;padding-bottom:100px') +
        box('cover', 'height:0;width:0;padding:0 100px 100px 0'),
      { 'g.png': green },
    );
    await act();
    const at = async (x: number, y: number) =>
      [...(await pixelAt(result.ctx, x, y))].slice(0, 3).join(',');
    const lime = '0,255,0';
    // no height: 100 by 50 from the top of the padding
    assert.strictEqual(await at(50, 25), lime, 'cover of no height');
    assert.notStrictEqual(await at(50, 75), lime, 'and no further down');
    // no width: 200 by 100, cut to the box
    assert.strictEqual(await at(90, 150), lime, 'cover of no width');
    // contain in no height, and either in no area at all, are nothing
    assert.notStrictEqual(await at(50, 225), lime, 'contain of no height');
    assert.notStrictEqual(await at(50, 325), lime, 'cover of no area');
  },
);

test('a background longhand reads as many values as it was given, and a side as a percentage', async () => {
  // CSS Backgrounds 3, 2.2 and 3.6; WPT background-computed and
  // background-position-x-computed, as Firefox and Safari read them
  const { node } = await render(
    '<div id="a" style="background-image:url(a.png),url(b.png),url(c.png);' +
      'background-attachment:local"></div>' +
      '<div id="b" style="background-attachment:scroll, fixed, local"></div>' +
      '<div id="c" style="background-position-x:center, left, right;' +
      'background-position-y:top"></div>' +
      '<div id="d" style="background-position:5% top;object-position:40px top"></div>',
  );
  const el = view(node);
  const read = (id: string, name: string) =>
    el.computedStyle(findById(el.document, id)!)![name];
  assert.strictEqual(read('a', 'background-attachment'), 'local');
  assert.strictEqual(
    read('b', 'background-attachment'),
    'scroll, fixed, local',
  );
  assert.strictEqual(read('c', 'background-position-x'), '50%, 0%, 100%');
  assert.strictEqual(read('d', 'background-position'), '5% 0%');
  assert.strictEqual(read('d', 'object-position'), '40px 0%');
});

test('two background position lists run repeated to the length both divide, at their ends too', async () => {
  // Web Animations 1, repeatable lists; WPT background-position-interpolation
  const { interpolateField } =
    await import('../../src/html/css/interpolate.js');
  const from = [
    [0, 0],
    [80, 0],
  ];
  const to = [
    [40, 40],
    [80, 80],
    [0, 80],
  ];
  const at = (q: number) =>
    interpolateField('backgroundPositions', from, to, q);
  assert.deepStrictEqual(at(0), [
    from[0],
    from[1],
    from[0],
    from[1],
    from[0],
    from[1],
  ]);
  assert.deepStrictEqual(at(1), [...to, ...to]);
  assert.deepStrictEqual((at(0.5) as unknown[])[2], [0, 40]);
  assert.strictEqual(
    interpolateField('backgroundSizes', ['cover'], [[1, 1]], 0.5),
    undefined,
  );
});

test('a length that takes nothing below zero runs to no less than nothing, and a zoom of nothing is normal', async () => {
  // an easing that overshoots, at -0.5 (WPT's border-spacing-, font-size-
  // adjust- and zoom-interpolation)
  const { interpolateField } =
    await import('../../src/html/css/interpolate.js');
  for (const field of [
    'borderSpacing',
    'borderSpacingY',
    'tabSize',
    'scrollPaddingTop',
    'scrollPaddingLeft',
    'shapeMargin',
  ]) {
    assert.strictEqual(interpolateField(field, 0, 20, -0.5), 0, field);
    assert.strictEqual(interpolateField(field, 0, 20, 1.5), 30, field);
  }
  assert.deepStrictEqual(
    interpolateField('scrollPaddingTop', { pct: 0 }, { pct: 20 }, -0.5),
    { pct: 0 },
  );
  const adjust = (value: number) => ({ metric: 'ex-height', value });
  assert.deepStrictEqual(
    interpolateField('fontSizeAdjust', adjust(0.2), adjust(1.2), -0.5),
    adjust(0),
  );
  assert.strictEqual(interpolateField('zoom', 1, 2, -0.3), 0.7);
  assert.strictEqual(interpolateField('zoom', 1, 2, -5), 1);
  assert.strictEqual(interpolateField('zoom', 1, 3, -0.5), 1);
});

test('a background size runs to no less than nothing', async () => {
  // an easing that overshoots, at 1.25 (WPT's background-size-interpolation)
  const { interpolateField } =
    await import('../../src/html/css/interpolate.js');
  assert.deepStrictEqual(
    interpolateField(
      'backgroundSizes',
      [[10, 10]],
      [
        [20, { pct: 0 }],
        [0, 0],
      ],
      1.25,
    ),
    // a percentage beside a length is a calc(), held where it is used
    [
      [22.5, { pct: 0, px: -2.5 }],
      [0, 0],
    ],
  );
  assert.deepStrictEqual(
    interpolateField('backgroundSize', [{ pct: 50 }, 10], [{ pct: 0 }, 0], 1.5),
    [{ pct: 0 }, 0],
  );
});

test("a gradient computes with a conic's angle in degrees, a currentcolor its border image's colour, and shape-outside's image as background-image's", async () => {
  // CSS Values 4, 7.1 and CSS Images 4, 3 (WPT's border-image-source-
  // computed, shape-outside-gradient-computed, content-computed)
  const { shapeOutsideText } = await import('../../src/html/computed.js');
  assert.equal(
    backgroundImageText('conic-gradient(from 2rad at 50% 50%, red, blue)'),
    'conic-gradient(from 114.592deg, rgb(255, 0, 0), rgb(0, 0, 255))',
  );
  assert.equal(
    backgroundImageText('conic-gradient(from 0.5turn, red, blue)'),
    'conic-gradient(from 180deg, rgb(255, 0, 0), rgb(0, 0, 255))',
  );
  assert.equal(
    backgroundImageText(
      'linear-gradient(-45deg, red, currentcolor)',
      'rgb(0, 0, 255)',
    ),
    'linear-gradient(-45deg, rgb(255, 0, 0), rgb(0, 0, 255))',
  );
  assert.equal(
    backgroundImageText('linear-gradient(-45deg, red, currentcolor)'),
    'linear-gradient(-45deg, rgb(255, 0, 0), currentcolor)',
  );
  assert.equal(
    shapeOutsideText('linear-gradient(45deg, red, blue)', 1),
    'linear-gradient(45deg, rgb(255, 0, 0), rgb(0, 0, 255))',
  );
});

test("a mask image's lengths compute in the element's own font size, as a background's do", async () => {
  // WPT's mask-image-computed: read back, an `em` was of 16px
  const gradient =
    'radial-gradient(circle 1em at calc(-1em + 10px) 1lh, red, blue)';
  const { node } = await render(
    `<style>div { font-size: 40px; line-height: 2 } #a { mask-image: ${gradient} }` +
      ` #b { mask: ${gradient} }</style><div id="a"></div><div id="b"></div>`,
  );
  for (const id of ['a', 'b']) {
    const style = (boxOf(view(node), id) as unknown as { style: ComputedStyle })
      .style;
    assert.equal(
      cssomStyle(style, 1, null)['mask-image'],
      'radial-gradient(40px at -30px 80px, rgb(255, 0, 0), rgb(0, 0, 255))',
    );
  }
});

test('a mask on an inline box masks a block that breaks it', async () => {
  // a mask applies to all an element draws (CSS Masking 1, 7), and the
  // block is drawn by its own box (WPT's mask-image-ib-split)
  const { node } = await render(
    '<x style="mask-image:linear-gradient(black, transparent)">' +
      '<span>a</span><div id="d">b</div></x>',
    200,
  );
  const style = (
    boxOf(view(node), 'd') as unknown as {
      style: { mask: { images: readonly unknown[] } };
    }
  ).style;
  // no mask is one layer of no image
  assert.ok(style.mask.images[0], 'the block has the mask');
});

test('a rounded box draws no colour under an opaque image that hides it, whose edge it would show through', async () => {
  // WPT's css-borders/border-radius-clip-002: the colour covered each of the
  // edge's pixels in part, and the image the same part of what was left, so
  // the corners had a rim twice as strong as one edge has
  const drawn = async (background: string, png: Uint8Array) => {
    const { result, el } = await renderWithBytes(
      '<style>body{margin:0}div{width:40px;height:40px;border-radius:20px}</style>' +
        `<div style="background:${background}"></div>`,
      { 'i.png': png },
      40,
    );
    const data = await snapshot(result, el);
    await cleanup();
    return data;
  };
  const green = solidPng(8, 8, [0, 128, 0]);
  const bare = await drawn('url(i.png)', green);
  assert.strictEqual(bytesApart(await drawn('red url(i.png)', green), bare), 0);
  assert.strictEqual(
    bytesApart(await drawn('red url(i.png) 0 0 / cover', green), bare),
    0,
    'and one that covers it',
  );
  // one that leaves some of the box bare leaves its colour there
  const some = await drawn('red url(i.png) no-repeat 16px 16px', green);
  assert.deepStrictEqual(
    [...some.slice((20 * 40 + 4) * 4).slice(0, 3)],
    [255, 0, 0],
  );
  assert.deepStrictEqual(
    [...some.slice((20 * 40 + 20) * 4).slice(0, 3)],
    [0, 128, 0],
  );
});

metric(
  'a cross-fade() is its images added at their shares, as large as they average',
  async () => {
    // CSS Images 4, 2.6; WPT css-images/cross-fade-*
    const { result, el } = await renderWithBytes(
      '<style>body{margin:0}div{width:20px;height:20px}#c{color:#008000}' +
        '#a{background:cross-fade(50% #f00,#00f)}' +
        '#b{background:cross-fade(100% #f00,100% #00f)}' +
        '#c{background:cross-fade(image(currentcolor),green)}' +
        '#d{background:cross-fade(25% url(red),25% #00f)}' +
        '#e{width:60px;background:cross-fade(75% url(wide),25% url(red)) no-repeat}' +
        '#f{width:auto;height:auto;float:left}' +
        '#f::before{content:cross-fade(75% url(wide),25% url(red))}</style>' +
        '<div id="a"></div><div id="b"></div><div id="c"></div><div id="d"></div>' +
        '<div id="e"></div><div id="f"></div>',
      { red: solidPng(8, 8, [255, 0, 0]), wide: solidPng(40, 8, [255, 0, 0]) },
    );
    const data = await snapshot(result, el);
    const width = (el as unknown as DrawnNode).abs.width;
    const at = (x: number, y: number) =>
      [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 3)].join();
    const near = (got: string, want: number[], what: string) =>
      got
        .split(',')
        .forEach((v, i) =>
          assert.ok(Math.abs(Number(v) - want[i]) <= 1, `${what}: ${got}`),
        );
    near(at(5, 5), [128, 0, 127], 'the share left is the other’s');
    near(at(5, 25), [128, 0, 127], 'past 100 together, brought down to it');
    assert.strictEqual(at(5, 45), '0,128,0', 'two halves are the whole');
    // a quarter of each over white, its 8 by 8 image repeated
    near(at(12, 65), [191, 127, 191], 'less than 100 is that much through');
    // 40 by 8 and 8 by 8, three to one
    assert.strictEqual(at(31, 85), '255,0,0');
    assert.strictEqual(at(32, 85), '255,255,255');
    assert.strictEqual(boxOf(el, 'f').width, 32);
    result.unmount();
  },
);

test('a cross-fade() computes its colours and its percentages', () => {
  const read = (text: string) =>
    backgroundImageText(
      absoluteImageText(text, { em: 16, rem: 16, vw: 1, vh: 1, scale: 1 }),
      null,
      '#ff0000',
    );
  assert.strictEqual(
    read('cross-fade(30% color-mix(in srgb, currentcolor, blue), white)'),
    'cross-fade(color(srgb 0.5 0 0.5) 30%, rgb(255, 255, 255))',
  );
  assert.strictEqual(
    read('cross-fade(calc(101%) red, url("a.png") 20%)'),
    'cross-fade(rgb(255, 0, 0) 100%, url("a.png") 20%)',
  );
  assert.strictEqual(
    read('cross-fade(calc(50% + 1% * sign(1em - 10000px)) red, green)'),
    'cross-fade(rgb(255, 0, 0) 49%, rgb(0, 128, 0))',
  );
});

test('a conic stop is at what its calculation comes to, and a component a stop leaves out is its neighbour’s', async () => {
  // WPT conic-gradient-math-function-percentage and -calc-angle-percentage,
  // gradient/gradient-none-interpolation
  const { node } = await render(
    '<style>#a{background:conic-gradient(lime max(0%,25%),blue clamp(0%,50%,100%))}' +
      '#b{background:conic-gradient(lime calc(45deg + 12.5%),blue)}' +
      '#c{background:linear-gradient(in srgb,color(srgb .5 0 0),color(srgb none .5 .5) 50%,color(srgb 1 1 1))}' +
      '</style><div id="a"></div><div id="b"></div><div id="c"></div>',
  );
  const stops = (id: string) => {
    const el = view(node);
    const style = boxOf(el, id) as unknown as { style: ComputedStyle };
    return (
      style.style.backgroundGradient as unknown as {
        stops: { color: string; at: { pct: number } | null }[];
      }
    ).stops;
  };
  assert.deepEqual(
    stops('a').map((s) => s.at?.pct),
    [25, 50],
  );
  assert.strictEqual(stops('b')[0].at?.pct, 25);
  // half red up to the stop, and white's red from it on
  const reds = stops('c').map((s) => [
    s.at?.pct ?? null,
    Math.round(rgbaOf(s.color)![0] * 255),
  ]);
  const middle = reds.filter(([pct]) => pct === 50).map(([, red]) => red);
  assert.deepEqual(middle, [128, 255], JSON.stringify(reds));
});

metric(
  'mask-border cuts a box by an image sliced as a border image is',
  async () => {
    const { result } = await render(
      '<style>body{margin:0;background:#fff}div{width:40px;height:40px;' +
        'background:#008000}</style>' +
        // a frame of 10, with nothing in the middle
        '<div style="mask-border:linear-gradient(#000,#000) 10 / 10px"></div>' +
        // all of the image over all of the box, as WebKit has it
        '<div style="-webkit-mask-box-image:' +
        'linear-gradient(90deg,transparent 50%,#000 50%)"></div>' +
        // its light and not its alpha
        '<div style="mask-border:linear-gradient(90deg,#fff 50%,#000 50%) ' +
        '0 fill luminance"></div>' +
        // and `mask` takes it off
        '<div style="mask-border:linear-gradient(#000,#000) 10 / 10px;' +
        'mask:none"></div>',
    );
    const data = await pixelsIn(result.ctx, {
      x: 0,
      y: 0,
      width: 40,
      height: 160,
    });
    const green = (x: number, y: number) => data[(y * 40 + x) * 4] < 100;
    assert.ok(green(5, 20) && green(20, 5), 'the frame');
    assert.ok(!green(20, 20), 'and not in it');
    assert.ok(!green(10, 60) && green(30, 60), 'the right half');
    assert.ok(green(10, 100) && !green(30, 100), 'the light half');
    assert.ok(green(20, 140), 'set back by mask');
  },
);

metric(
  'background-clip: text takes the text’s decorations and its emphasis marks with it',
  async () => {
    // CSS Backgrounds 4, 2.7 (WPT's clip-text-text-decorations and
    // clip-text-text-emphasis): transparent, they are holes the background
    // shows through, and it stopped at the letters
    const text = (style: string) =>
      `<div style="font:40px/2 sans-serif;${style}">AAAA</div>`;
    const clipped =
      'color:transparent;background-color:#008000;background-clip:text;';
    for (const line of ['underline', 'line-through', 'overline']) {
      const rule = `text-decoration:${line};text-decoration-thickness:20px`;
      // but for an edge of a glyph on the line, composited twice over
      const apart = await drawnApart(
        text(clipped + rule),
        text(`color:#008000;${rule}`),
      );
      assert.ok(apart < 10, `${line}: ${apart}`);
    }
    const marks = await drawnApart(
      text(`${clipped}text-emphasis:filled dot transparent`),
      text('color:#008000;text-emphasis:filled dot #008000'),
    );
    assert.ok(marks < 10, `the marks: ${marks}`);
  },
);
