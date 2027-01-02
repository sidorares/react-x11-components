// <Html> — replaced elements: images, SVG, aspect-ratio and object-fit.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { deflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import {
  act,
  cleanup,
  expectPixel,
  fireEvent,
  renderX11,
  screen,
  waitFor,
  waitForPixel,
} from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import * as ntk from 'react-x11/ntk';
import type { ChildNode, Document, Element, ParentNode } from 'domhandler';
import { appendChild, getOuterHTML, removeElement } from 'domutils';
import { parseDocument } from 'htmlparser2';
import { Html, useHtmlHandle } from '../../src/index.js';
import type {
  HtmlChange,
  HtmlViewNode,
  ResourceResult,
} from '../../src/html/index.js';
import { decodesImageType } from '../../src/html/image-types.js';
import { isJxl, openJxl } from '../../src/html/jxl.js';
import {
  drawsForeignObjects,
  forgetDrawings,
  inlineDrawing,
} from '../../src/html/svg.js';
import { HtmlSource, shadowRootOf } from '../../src/html/dom.js';
import { pathLines, totalLength } from '../../src/html/scripts/svg-geometry.js';
import { nonScalingStroke } from '../../src/html/svg-strokes.js';
import type { Matrix } from '../../src/html/css/transform.js';
import {
  allowsAutoSizes,
  normalize,
  parseSizes,
  parseSrcset,
  pick,
  sourceSize,
} from '../../src/html/srcset.js';
import {
  FONTS,
  RED_PNG,
  SVG_NS,
  boxOf,
  bytesApart,
  fillsOf,
  drawnText,
  findById,
  h,
  imagesIn,
  metric,
  pixelsIn,
  renderScrolled,
  pixelsPng,
  render,
  render2x,
  renderWithBytes,
  renderWithImages,
  snapshot,
  solidPng,
  svgBytes,
  view,
  withForeignObjects,
} from './harness.js';
import type { LaidBox, PaintOp, ReplacedBox } from './harness.js';
import { animationClock } from '../../src/html/node.js';
import { imageDecoder } from '../../src/html/resources.js';
import { holdClock } from '../held-clock.js';
import { mulberry32 } from '../mulberry32.js';
import { svgAttributeLengths } from '../../src/html/css/quirks.js';
import { gifBytes } from '../gif-fixture.js';

afterEach(cleanup);

test('an iframe is a box of its size with nothing in it', async () => {
  const { node } = await render(
    '<iframe id="a" style="border:0"></iframe>' +
      '<iframe id="b" width="120" height="40" style="border:0">fallback</iframe>' +
      '<div style="position:relative;height:200px"><div id="c" ' +
      'style="position:absolute;height:50%;width:10px"></div></div>',
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  assert.deepStrictEqual([a.width, a.height], [300, 150], "HTML's default");
  const b = boxOf(el, 'b');
  assert.deepStrictEqual([b.width, b.height], [120, 40], 'its attributes');
  assert.ok(
    !el.textContent().includes('fallback'),
    'what an iframe holds is not the document',
  );
  const c = boxOf(el, 'c');
  assert.strictEqual(c.height, 100, 'half its containing block');
});

test('a canvas is the size of its bitmap, and keeps its proportions', async () => {
  // HTML 4.12.5: `width` and `height` give a canvas its bitmap, 300 by 150
  // where they do not, and no script draws in it here. Taken for an
  // element with no box of its own it took no room, and the attributes
  // were no size hints either, so a canvas set a height kept no width.
  const { node } = await render(
    '<div><canvas id="a"></canvas></div>' +
      '<div><canvas id="b" width="10" height="20" style="height:60px">' +
      'fallback</canvas></div>',
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  assert.deepStrictEqual([a.width, a.height], [300, 150], 'the default bitmap');
  const b = boxOf(el, 'b');
  assert.deepStrictEqual([b.width, b.height], [30, 60], 'its proportions');
  assert.ok(!el.textContent().includes('fallback'), 'a canvas is drawn');
});

metric(
  'an image on its way draws nothing, and one that never came a frame where it would be',
  async () => {
    // WPT's image-loading-lazy-slow: a frame drawn for the source before it
    // stayed while the next was on its way
    let answer = (_: null): void => {};
    const result = await renderX11(
      h(
        'box',
        { style: { width: 100, height: 60, backgroundColor: '#ffffff' } },
        h(Html, {
          source:
            '<body style="margin:0;color:#ff0000"><img id="i" width="40" height="30" src="none.png">',
          partial: false,
          'data-testname': 'doc',
          onResource: (request: { url: string }) =>
            request.url === 'slow.png'
              ? new Promise<null>((go) => (answer = go))
              : null,
        }),
      ),
      { width: 100, height: 60, fonts: FONTS! },
    );
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const corner = async () => [
      ...(
        await pixelsIn(result.ctx, { x: 0, y: 0, width: 1, height: 1 })
      ).slice(0, 3),
    ];
    assert.deepEqual(await corner(), [255, 0, 0], 'declined');
    const img = findById(el.document, 'i')!;
    img.attribs.src = 'slow.png';
    el.touchDocument([
      {
        type: 'attributes',
        target: img,
        attributeName: 'src',
        oldValue: 'none.png',
      },
    ]);
    await act();
    assert.deepEqual(await corner(), [255, 255, 255], 'on its way');
    answer(null);
    await imagesIn(el);
    assert.deepEqual(await corner(), [255, 0, 0], 'and never came');
  },
);

test("a canvas keeps its attributes' proportions where contain: size takes its natural ones away", async () => {
  // HTML 15.4.3: a canvas's `width` and `height` map to its `aspect-ratio`
  // as well, which a size-contained canvas, of no natural size or ratio,
  // is sized by (WPT's `css-flexbox/canvas-contain-size`)
  const { node } = await render(
    '<div style="display:flex;align-items:flex-start">' +
      '<canvas id="a" width="20" height="20" style="contain:size;width:100px">' +
      '</canvas></div>' +
      '<div><canvas id="b" width="250" height="100" ' +
      'style="contain:size;width:100px"></canvas></div>' +
      '<div><canvas id="c" width="x" height="100" ' +
      'style="contain:size;width:100px"></canvas></div>',
  );
  const el = view(node);
  const [a, b, c] = ['a', 'b', 'c'].map((id) => boxOf(el, id));
  assert.deepStrictEqual([a.width, a.height], [100, 100], 'in a flex row');
  assert.deepStrictEqual([b.width, b.height], [100, 40], 'in a block');
  assert.strictEqual(c.height, 0, 'no ratio where an attribute is none');
});

metric('an image set display: block is a block', async () => {
  // mail writes `img { display: block }` to lose the gap under its images;
  // they stacked on one line as inline images, and one beside a float
  // went under it
  const { node } = await render(
    '<div style="width:300px"><div id="f" style="float:left;width:40px;' +
      'height:100px"></div><img id="a" width="20" height="20" ' +
      'style="display:block"><img id="b" width="20" height="20" ' +
      'style="display:block"></div>',
  );
  const el = view(node);
  const [f, a, b] = ['f', 'a', 'b'].map((id) => boxOf(el, id));
  assert.strictEqual(b.y, a.y + a.height, 'one below the other');
  assert.strictEqual(a.x, f.x + f.width, 'beside the float, not under it');
});

/** The box laid out for an element, with the replaced fields this reads. */
test('an inline SVG is sized by the width, height and ratio it gives (CSS 2.1 10.3.2)', async () => {
  const { node } = await render(
    '<style>body{margin:0}svg{display:block}</style>' +
      // a height and no ratio: the width is the default object size's
      '<svg id="h" height="50"></svg>' +
      // nothing at all: the default object size, 300 by 150
      '<svg id="n"></svg>' +
      // a ratio alone: as wide as a block, and as tall as the ratio says
      '<svg id="r" viewBox="0 0 100 50"></svg>' +
      '<svg id="w" width="40" height="20"></svg>' +
      // the attributes are CSS lengths, a percentage too
      '<svg id="p" viewBox="0 0 10 10" width="25%"></svg>' +
      '<svg id="u" width="0.5in" height="1pc"></svg>',
    400,
  );
  const el = view(node);
  const size = (id: string): [number, number] => {
    const box = boxOf(el, id);
    return [box.width, box.height];
  };
  assert.deepStrictEqual(size('h'), [300, 50]);
  assert.deepStrictEqual(size('n'), [300, 150]);
  assert.deepStrictEqual(size('r'), [400, 200]);
  assert.deepStrictEqual(size('w'), [40, 20]);
  assert.deepStrictEqual(size('p'), [100, 100]);
  assert.deepStrictEqual(size('u'), [48, 16]);
  assert.strictEqual((boxOf(el, 'n') as ReplacedBox).replaced, 'svg');
});

test('an SVG root under a prefix bound to SVG is one, and a type selector sees it', async () => {
  const { node } = await render(
    '<style>body{margin:0}svg{display:block;width:77px}</style>' +
      '<div xmlns:svg="http://www.w3.org/2000/svg">' +
      '<svg:svg id="s" height="30"><svg:rect width="10" height="10"/></svg:svg>' +
      '</div>' +
      // a Word document's prefix: not SVG, and nothing a selector names
      '<div xmlns:o="urn:schemas-microsoft-com:office:office">' +
      '<o:svg id="o">x</o:svg></div>',
    400,
  );
  const el = view(node);
  const svg = boxOf(el, 's') as ReplacedBox;
  assert.strictEqual(svg.replaced, 'svg');
  assert.deepStrictEqual([svg.width, svg.height], [77, 30]);
  const other = boxOf(el, 'o') as ReplacedBox;
  assert.strictEqual(other.replaced, 'none');
  assert.notStrictEqual(other.width, 77);
});

test('a limit on one axis of an image carries to the other through its ratio (CSS 2.1 10.4)', async () => {
  // the 10 by 10 red square, in a column 5px wide
  const { el } = await renderWithBytes(
    '<style>body{margin:0}img{display:block}</style>' +
      '<div style="width:5px">' +
      '<img id="a" src="r.png" style="max-width:100%">' +
      // a width set, as a mail template sets it, and a limit under it
      '<img id="b" src="r.png" width="10" style="max-width:100%">' +
      '</div>' +
      '<img id="c" src="r.png" style="min-width:20px">' +
      '<img id="d" src="r.png" style="height:30px;max-width:15px">',
    { 'r.png': RED_PNG },
  );
  const size = (id: string): [number, number] => {
    const box = boxOf(el, id);
    return [box.width, box.height];
  };
  assert.deepStrictEqual(size('a'), [5, 5], 'max-width: 100%, both auto');
  assert.deepStrictEqual(size('b'), [5, 5], 'width set, height from it');
  assert.deepStrictEqual(size('c'), [20, 20], 'min-width, both auto');
  // a height set is kept: only the width follows the limit
  assert.deepStrictEqual(size('d'), [15, 30], 'height set');
});

/** A 4 by 4 GIF that is red for 20 ms, then green for 20 ms, `loops`. */
const blinking = (loops?: number) =>
  gifBytes({
    width: 4,
    height: 4,
    palette: [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [255, 255, 255],
    ],
    loops,
    frames: [
      { pixels: new Array(16).fill(0), delay: 2 },
      { pixels: new Array(16).fill(1), delay: 2 },
    ],
  });

/** `font: bold 24px monospace` as presentation attributes. */
const FONT_ATTRIBUTES =
  'font-weight="bold" font-size="24" font-family="monospace"';

metric(
  "a stylesheet's text-anchor, baseline, spacing and case reach a drawing's text, as does a font in a style, and what the page sets around it",
  async () => {
    // `.label { text-anchor: middle }` is how a chart centres its labels,
    // and `<g style="font: 10px sans-serif">` how d3 sets them: neither
    // reached the drawing, whose text started at its point at 16px
    const drawn = async (body: string, css = '') => {
      const { result, el } = await renderWithBytes(
        `<style>body { margin: 0 } svg { display: block } ${css}</style>${body}`,
        {},
      );
      const pixels = await snapshot(result, el);
      await cleanup();
      return pixels;
    };
    const svg = (inner: string) =>
      `<svg width="300" height="60">${inner}</svg>`;
    const text = (attrs: string) =>
      svg(`<g ${attrs}><text class="t" x="150" y="30">Willing em</text></g>`);
    const cases: Array<[string, string, string]> = [
      ['text-anchor: middle', '', 'text-anchor="middle"'],
      ['text-anchor: end', '', 'text-anchor="end"'],
      ['dominant-baseline: hanging', '', 'dominant-baseline="hanging"'],
      ['letter-spacing: 3px', '', 'letter-spacing="3"'],
      ['letter-spacing: .5em', '', 'letter-spacing=".5em"'],
      ['word-spacing: 12px', '', 'word-spacing="12"'],
      ['text-transform: uppercase', '', 'text-transform="uppercase"'],
      ['', 'style="font: bold 24px monospace"', FONT_ATTRIBUTES],
    ];
    const plain = await drawn(text(''));
    for (const [rule, style, attributes] of cases) {
      const ours = await drawn(text(style), rule && `.t { ${rule} }`);
      const theirs = await drawn(text(attributes));
      assert.strictEqual(bytesApart(ours, theirs), 0, rule || style);
      assert.ok(bytesApart(ours, plain) > 0, `${rule || style} does something`);
    }
    // and what the page around the drawing sets its text by
    assert.strictEqual(
      bytesApart(
        await drawn(
          `<div style="letter-spacing: 3px; text-transform: uppercase">${text('')}</div>`,
        ),
        await drawn(text('letter-spacing="3" text-transform="uppercase"')),
      ),
      0,
      'inherited from the page',
    );
  },
);

metric(
  'an image shows what object-fit draws past its box where its overflow is visible, and is cut to its content box where it is not',
  async () => {
    // The sheet's `overflow: clip` at the content box cuts it, as Blink's
    // and WebKit's do, and a page's `overflow: visible` lets it show, round
    // corners and all (CSS Overflow 4, 3.1; css-overflow/overflow-img.html)
    const { result, el } = await renderWithBytes(
      '<style>body{margin:0}img{display:block;width:10px;height:10px;' +
        'object-fit:none;object-position:0 0;margin-bottom:30px}</style>' +
        '<img src="a.png" style="overflow:visible;border-radius:50%">' +
        '<img src="a.png">',
      { 'a.png': solidPng(30, 20, [255, 0, 0]) },
    );
    const { ctx } = result;
    const abs = (el as unknown as DrawnNode).abs;
    await act();
    await expectPixel(ctx, abs.x + 25, abs.y + 15, '#ff0000', {
      message: 'past the box where its overflow is visible',
    });
    await expectPixel(ctx, abs.x + 1, abs.y + 1, '#ff0000', {
      message: 'and in a corner its radius would cut',
    });
    await expectPixel(ctx, abs.x + 25, abs.y + 55, '#ffffff', {
      message: 'cut to its box by the sheet',
    });
  },
);

metric(
  "an SVG image draws an element a filter reaches, its filter's primitives as the image's own sheet styles them",
  async () => {
    // docs.unkernel.dev's diagram: each card is filtered by a drop shadow
    // its sheet tones down with `.shadow { flood-opacity: var(--shadow) }`,
    // and an image drew no filtered element at all, so the page showed
    // through where every card was
    const svg = svgBytes(
      `<svg ${SVG_NS} width="40" height="40">` +
        '<style>svg { --shadow: 0 } .s { flood-opacity: var(--shadow) }</style>' +
        '<filter id="f" x="0" y="0" width="1" height="2">' +
        '<feDropShadow class="s" dx="0" dy="10" stdDeviation="0" flood-color="#000000"/>' +
        '</filter>' +
        '<rect width="40" height="20" fill="#00ff00" filter="url(#f)"/></svg>',
    );
    const { result, el } = await renderWithBytes(
      '<style>body{margin:0;background:#ff0000}img{display:block}</style>' +
        '<img src="a.svg">',
      { 'a.svg': svg },
    );
    const { ctx } = result;
    const abs = (el as unknown as DrawnNode).abs;
    await waitForPixel(ctx, abs.x + 20, abs.y + 10, '#00ff00', {
      message: 'the filtered element is drawn',
    });
    await expectPixel(ctx, abs.x + 20, abs.y + 25, '#ff0000', {
      message: "its shadow at the sheet's flood-opacity, which is none",
    });
  },
);

metric(
  'an SVG image runs its SMIL animations on its own clock, and draws what they set',
  async (t) => {
    // docs.unkernel.dev's diagram sends a dot along each arrow, an
    // `<animateMotion>` and an `<animate>` of its opacity a dot
    await import('../../src/html/scripts/smil.js');
    const clock = holdClock(t, animationClock);
    const svg = svgBytes(
      `<svg ${SVG_NS} width="40" height="40">` +
        '<rect width="20" height="20" fill="#00ff00" opacity="0">' +
        '<set attributeName="opacity" to="1" begin="0.1s" fill="freeze"/>' +
        '</rect>' +
        '<rect y="20" width="10" height="10" fill="#0000ff">' +
        '<animateMotion path="M0,0 L30,0" dur="0.2s" fill="freeze"/>' +
        '</rect></svg>',
    );
    const { result, el } = await renderWithBytes(
      '<style>body{margin:0;background:#ff0000}img{display:block}</style>' +
        '<img src="a.svg">',
      { 'a.svg': svg },
    );
    const { ctx } = result;
    const abs = (el as unknown as DrawnNode).abs;
    await act();
    await expectPixel(ctx, abs.x + 10, abs.y + 10, '#ff0000', {
      message: 'before it begins, at its opacity of 0',
    });
    await expectPixel(ctx, abs.x + 5, abs.y + 25, '#0000ff', {
      message: 'the motion at its start',
    });
    assert.ok(clock.pending, 'a frame is waited for');
    while (clock.time < 250) await clock.frame();
    await act();
    await expectPixel(ctx, abs.x + 10, abs.y + 10, '#00ff00', {
      message: 'set to 1 once it began',
    });
    await expectPixel(ctx, abs.x + 35, abs.y + 25, '#0000ff', {
      message: 'moved to the end of its path, and frozen there',
    });
    await expectPixel(ctx, abs.x + 5, abs.y + 25, '#ff0000', {
      message: 'and gone from its start',
    });
  },
);

metric(
  'an SVG image whose URL names a time is shown from it, and held at its end',
  async (t) => {
    // WPT's svg/animations/media-fragment-override-animation
    await import('../../src/html/scripts/smil.js');
    const clock = holdClock(t, animationClock);
    const svg = svgBytes(
      `<svg ${SVG_NS} width="20" height="20"><rect width="20" height="20" fill="#ff0000">` +
        '<set attributeName="fill" to="#00ff00" begin="3s" dur="1s"/>' +
        '<set attributeName="fill" to="#0000ff" begin="4s" dur="1s"/>' +
        '</rect></svg>',
    );
    const urls = [
      'a.svg#t=npt:3,3.01',
      'a.svg#t=3.9',
      'a.svg#t=00:04,2',
      'a.svg',
    ];
    const { result, el } = await renderWithBytes(
      '<style>body{margin:0}img{display:block}</style>' +
        urls.map((url) => `<img src="${url}">`).join(''),
      Object.fromEntries(urls.map((url) => [url, svg])),
    );
    const { ctx } = result;
    const abs = (el as unknown as DrawnNode).abs;
    const shows = async (colours: string[], message: string) => {
      await act();
      for (const [i, colour] of colours.entries()) {
        await expectPixel(ctx, abs.x + 10, abs.y + 10 + i * 20, colour, {
          message: `${urls[i]} ${message}`,
        });
      }
    };
    // the engine is a chunk each image asks for, in a frame or more after it
    // is first drawn, and its clock starts there
    const begun = async () => {
      await act();
      const { data } = await (
        ctx as {
          getImageData(
            x: number,
            y: number,
            w: number,
            h: number,
          ): Promise<{ data: ArrayLike<number> }>;
        }
      ).getImageData(abs.x + 10, abs.y + 10, 1, 1);
      return data[1] === 255;
    };
    for (let i = 0; i < 100 && !(await begun()); i += 1) await clock.frame();
    const from = clock.time;
    await shows(['#00ff00', '#00ff00', '#ff0000', '#ff0000'], 'as it is drawn');
    while (clock.time < from + 300) await clock.frame();
    await shows(['#00ff00', '#0000ff', '#ff0000', '#ff0000'], 'a while on');
  },
);

metric(
  'an animated GIF plays, in an <img> and in a background, repainting only where it is drawn',
  async (t) => {
    const clock = holdClock(t, animationClock);
    const { result, el } = await renderWithBytes(
      '<style>body{margin:0}img{display:block}</style>' +
        '<img id="a" src="a.gif" width="8" height="8">' +
        '<div id="b" style="width:8px;height:8px;background:url(a.gif)"></div>' +
        '<p>text below, which no frame repaints</p>',
      { 'a.gif': blinking(0) },
    );
    const { ctx } = result;
    const abs = (el as unknown as DrawnNode).abs;
    await act();
    await expectPixel(ctx, abs.x + 4, abs.y + 4, '#ff0000', {
      message: 'img, first',
    });
    await expectPixel(ctx, abs.x + 4, abs.y + 12, '#ff0000', {
      message: 'bg, first',
    });
    const damage: { width: number; height: number }[] = [];
    const invalidate = (el as unknown as { invalidate: Function }).invalidate;
    t.mock.method(
      el,
      'invalidate',
      function (this: unknown, ...args: unknown[]) {
        const rect = args[1] as { width: number; height: number } | undefined;
        if (rect && typeof rect === 'object') damage.push(rect);
        return invalidate.apply(this, args);
      },
    );
    assert.ok(clock.pending, 'a frame is waited for');
    await clock.frame();
    await clock.frame();
    await act();
    await expectPixel(ctx, abs.x + 4, abs.y + 4, '#00ff00', {
      message: 'img, second',
    });
    await expectPixel(ctx, abs.x + 4, abs.y + 12, '#00ff00', {
      message: 'bg, second',
    });
    assert.ok(damage.length > 0, 'the frame was repainted');
    for (const rect of damage) {
      assert.ok(
        rect.width <= 10 && rect.height <= 18,
        `damage ${rect.width}x${rect.height} is the boxes that drew it`,
      );
    }
    // And it comes round to the first picture again. Not in a count of
    // frames: each picture is waited for from the paint of the one before,
    // which a busy runner does some time after the `act` a `frame()` ends
    // in, so how many frames of the clock a picture takes is the runner's
    // to say. Counted, the image was read a frame short or a frame late,
    // green.
    let again = false;
    for (let i = 0; i < 12 && !again; i += 1) {
      await waitFor(() => assert.ok(clock.pending, 'a frame is waited for'));
      await clock.frame();
      await act();
      again = await expectPixel(ctx, abs.x + 4, abs.y + 4, '#ff0000').then(
        () => true,
        () => false,
      );
    }
    assert.ok(again, 'the first picture is drawn again');
  },
);

metric(
  'an animated WebP plays as a GIF does, once its decoder has loaded',
  async (t) => {
    const clock = holdClock(t, animationClock);
    // red for 20 ms, then green for 20, for ever; made with libwebp's webpmux
    const webp = new Uint8Array(
      Buffer.from(
        'UklGRoQAAABXRUJQVlA4WAoAAAACAAAAAwAAAwAAQU5JTQYAAAD/////AABBTk1GKAAAAAAA' +
          'AAAAAAMAAAMAABQAAAJWUDhMDwAAAC8DwAAABxD9j/4HIqL/AQBBTk1GKAAAAAAAAAAAAAMA' +
          'AAMAABQAAAJWUDhMDwAAAC8DwAAAB9D/iP4HIqL/AQA=',
        'base64',
      ),
    );
    const { result, el } = await renderWithBytes(
      '<style>body{margin:0}img{display:block}</style>' +
        '<img src="a.webp" width="8" height="8">',
      { 'a.webp': webp },
    );
    const { ctx } = result;
    const abs = (el as unknown as DrawnNode).abs;
    await waitFor(() =>
      assert.ok(clock.pending, 'decoded, and waiting for a frame'),
    );
    await act();
    await expectPixel(ctx, abs.x + 4, abs.y + 4, '#ff0000', {
      message: 'first',
    });
    await clock.frame();
    await clock.frame();
    await act();
    await expectPixel(ctx, abs.x + 4, abs.y + 4, '#00ff00', {
      message: 'second',
    });
  },
);

metric(
  'an animated GIF that has played its loops rests on its last frame, and waits for nothing',
  async (t) => {
    const clock = holdClock(t, animationClock);
    const { result, el } = await renderWithBytes(
      '<style>body{margin:0}img{display:block}</style>' +
        '<img src="a.gif" width="8" height="8">',
      { 'a.gif': blinking() },
    );
    const abs = (el as unknown as DrawnNode).abs;
    await act();
    assert.ok((await clock.finish()) > 0, 'it played');
    await act();
    assert.strictEqual(clock.pending, false);
    await expectPixel(result.ctx, abs.x + 4, abs.y + 4, '#00ff00');
  },
);

metric(
  'an animated GIF out of view asks for no frame until it is drawn',
  async (t) => {
    const clock = holdClock(t, animationClock);
    const gif = blinking(0);
    await renderX11(
      h(
        'box',
        {
          'data-testname': 'pane',
          style: { width: 200, height: 50, overflow: 'scroll' },
        },
        h(Html, {
          source:
            '<style>body{margin:0}img{display:block}</style>' +
            '<div style="height:400px"></div><img src="a.gif" width="8" height="8">',
          partial: false,
          'data-testname': 'doc',
          onResource: (r: { kind: string }) =>
            r.kind === 'image' ? { kind: 'image' as const, bytes: gif } : null,
        }),
      ),
      { width: 240, height: 100, fonts: FONTS! },
    );
    await act();
    assert.strictEqual(clock.pending, false, 'below the pane, nothing ticks');
    const pane = screen.getByTestName('pane') as unknown as {
      scrollTo(y: number): void;
    };
    await act(async () => pane.scrollTo(380));
    await act();
    assert.ok(clock.pending, 'scrolled into view, it plays');
  },
);

metric(
  "a paint server's transform is its CSS transform, an empty one is its template's, and one undone by none paints the fallback",
  async () => {
    // WPT's svg/pservers: `SvgView` read the attribute alone, took an empty
    // one for the server's own transform, and drew through a matrix of no
    // inverse, where SVG 2, 14.2 disables the server and paints the fallback
    const { result } = await renderWithBytes(
      '<!doctype html><body style="margin:0;background:#fff">' +
        '<svg width="20" height="20" style="display:block">' +
        '<linearGradient id="z" gradientTransform="scale(0)">' +
        '<stop offset="0" stop-color="#ffff00"/><stop offset="1" stop-color="#ff0000"/>' +
        '</linearGradient><rect width="20" height="20" fill="url(#z) #008000"/></svg>' +
        '<svg width="20" height="20" style="display:block">' +
        '<linearGradient id="base" gradientTransform="translate(1,0)">' +
        '<stop offset="0" stop-color="#008000"/><stop offset="1" stop-color="#ff0000"/>' +
        '</linearGradient><linearGradient id="e" href="#base" gradientTransform=""/>' +
        '<rect width="20" height="20" fill="url(#e)"/></svg>' +
        '<svg width="20" height="20" style="display:block">' +
        '<pattern id="p" width="20" height="20" patternUnits="userSpaceOnUse" style="transform:scale(2)">' +
        '<rect width="10" height="10" fill="#008000"/>' +
        '<rect x="10" y="10" width="10" height="10" fill="#ff0000"/>' +
        '</pattern><rect width="20" height="20" fill="url(#p)"/></svg>',
      {},
      100,
    );
    await act();
    const at = async (x: number, y: number): Promise<number[]> =>
      [...(await pixelsIn(result.ctx, { x, y, width: 1, height: 1 }))].slice(
        0,
        3,
      );
    assert.deepEqual(await at(10, 10), [0, 128, 0], 'the fallback');
    assert.deepEqual(await at(10, 30), [0, 128, 0], "the template's transform");
    assert.deepEqual(await at(15, 55), [0, 128, 0], 'the CSS transform');
  },
);

metric(
  'a colour only the cascade reads paints a drawing, as an attribute, in a style and in an image',
  async () => {
    // Figma writes the sRGB colour and then the P3 one, and `SvgView` hands a
    // paint to the context as it is written: `color(display-p3 …)` was no
    // colour to it, so nothing was painted, and tldraw's logo, a mask of such
    // a drawing, was not there
    const square = (attributes: string, id: string): string =>
      `<svg id="${id}" width="20" height="20" style="display:block">` +
      `<rect width="20" height="20" ${attributes}/></svg>`;
    const mask = svgBytes(
      `<svg ${SVG_NS} width="20" height="20" viewBox="0 0 20 20" fill="none">` +
        '<rect width="20" height="20" fill="#2E2E2E" ' +
        'style="fill:#2E2E2E;fill:color(display-p3 0.1804 0.1804 0.1804);fill-opacity:1;"/></svg>',
    );
    const scheme = svgBytes(
      `<svg ${SVG_NS} width="20" height="20">` +
        '<rect width="20" height="20" style="fill:light-dark(rgb(0, 200, 0), rgb(200, 0, 0))"/></svg>',
    );
    const { result } = await renderWithBytes(
      '<!doctype html><body style="margin:0;background:#fff">' +
        square('style="fill:#0000ff;fill:color(display-p3 0 0 0)"', 'a') +
        square('fill="oklch(0% 0 0)"', 'b') +
        square('fill="color(srgb 0 0 0)"', 'c') +
        square('style="fill:#000;fill:oklch(nonsense)"', 'd') +
        '<div style="width:20px;height:20px;background:#000;mask-image:url(mask.svg)"></div>' +
        '<div style="width:20px;height:20px;background:url(scheme.svg)"></div>' +
        '<div style="width:20px;height:20px;color-scheme:dark;background:url(scheme.svg)"></div>' +
        '<svg width="20" height="20" style="display:block;color-scheme:dark">' +
        '<rect width="20" height="20" style="fill:light-dark(rgb(0, 200, 0), rgb(200, 0, 0))"/></svg>' +
        '<svg width="20" height="20" style="display:block"><linearGradient id="g">' +
        '<stop offset="0" stop-color="color(srgb 0 0 0)"/><stop offset="1" stop-color="oklch(0% 0 0)"/>' +
        '</linearGradient><rect width="20" height="20" fill="url(#g)"/></svg>',
      { 'mask.svg': mask, 'scheme.svg': scheme },
      100,
    );
    await act();
    const at = async (row: number): Promise<number[]> =>
      [
        ...(await pixelsIn(result.ctx, {
          x: 10,
          y: row * 20 + 10,
          width: 1,
          height: 1,
        })),
      ].slice(0, 3);
    for (const [row, name] of ['a', 'b', 'c', 'd'].entries()) {
      assert.deepEqual(await at(row), [0, 0, 0], `the square ${name}`);
    }
    assert.deepEqual(await at(4), [0, 0, 0], 'what the mask shows');
    assert.deepEqual(await at(5), [0, 200, 0], "a light element's image");
    assert.deepEqual(await at(6), [200, 0, 0], "a dark element's image");
    assert.deepEqual(await at(7), [200, 0, 0], 'a dark drawing');
    assert.deepEqual(await at(8), [0, 0, 0], 'a gradient');
  },
);

test('an SVG image is sized by what its document says, and a PNG still decodes', async () => {
  const { el } = await renderWithBytes(
    '<style>body{margin:0}img{display:block}</style>' +
      '<img id="h" src="h.svg"><img id="r" src="r.svg">' +
      '<img id="w" src="w.svg"><img id="p" src="p.png">',
    {
      'h.svg': svgBytes(`<svg ${SVG_NS} height="25"><rect/></svg>`),
      // after a byte order mark and an XML declaration: still sniffed
      'r.svg': svgBytes(
        `﻿<?xml version="1.0"?>\n<svg ${SVG_NS} viewBox="0 0 2 1"/>`,
      ),
      'w.svg': svgBytes(`<svg ${SVG_NS} width="50" viewBox="0 0 1 2"/>`),
      'p.png': RED_PNG,
    },
  );
  const size = (id: string): [number, number] => {
    const box = boxOf(el, id);
    return [box.width, box.height];
  };
  await waitFor(() => assert.deepStrictEqual(size('h'), [300, 25]));
  assert.deepStrictEqual(size('r'), [400, 200]);
  assert.deepStrictEqual(size('w'), [50, 100]);
  assert.deepStrictEqual(size('p'), [10, 10]);
});

test('a JPEG XL is decoded by its optional decoder, and sized by what it holds', async () => {
  // WPT's green-32x32.jxl, a bare codestream of 28 bytes
  const jxl = new Uint8Array(
    Buffer.from('/wpHQCQIBAEARABLGIsVgF38/wDOVacAgCSqPw==', 'base64'),
  );
  assert.ok(isJxl(jxl));
  const png = (await openJxl(jxl)).frame(0).png;
  assert.deepStrictEqual([...png.slice(1, 4)], [0x50, 0x4e, 0x47], 'a PNG');
  const { el } = await renderWithBytes(
    '<style>body{margin:0}img{display:block}</style><img id="g" src="g.jxl">',
    { 'g.jxl': jxl },
  );
  await waitFor(() => {
    const box = boxOf(el, 'g');
    assert.deepStrictEqual([box.width, box.height], [32, 32]);
  });
});

test('an object is its image once its data is one, and its content until then', async () => {
  const { el } = await renderWithBytes(
    '<style>body{margin:0}</style>' +
      '<object id="o" data="r.png" type="image/png">fallback</object>' +
      '<object id="f" data="gone.png">still here</object>',
    { 'r.png': RED_PNG },
  );
  await waitFor(() =>
    assert.strictEqual((boxOf(el, 'o') as ReplacedBox).replaced, 'image'),
  );
  const o = boxOf(el, 'o');
  assert.deepStrictEqual([o.width, o.height], [10, 10]);
  assert.strictEqual((boxOf(el, 'f') as ReplacedBox).replaced, 'none');
  assert.ok(el.textContent().includes('still here'), 'the fallback content');
  assert.ok(!el.textContent().includes('fallback'), 'not the loaded one');
});

test('an object whose data is a document is a frame, and what it holds is not drawn; one whose data is nothing is what it holds', async () => {
  // Acid3's test 16: a 404, holding an object of a page, holding an object
  // of a picture and the word FAIL. The page shows, so neither does.
  const later: Array<() => void> = [];
  await renderX11(
    h(
      'box',
      { style: { width: 400, flexDirection: 'column' } },
      h(Html, {
        source:
          '<style>body{margin:0}object{border:0}</style>' +
          '<object id="a" data="gone.png"><object id="b" data="page.png">' +
          '<object id="c" data="r.png">FAIL</object></object></object>',
        partial: false,
        'data-testname': 'doc',
        onResource: (r: { url: string; kind: string }) => {
          const answer =
            r.url === 'page.png'
              ? { kind: 'document' as const }
              : r.url === 'r.png'
                ? { kind: 'image' as const, bytes: RED_PNG }
                : null;
          // the page arrives after the boxes are built
          return answer && r.url === 'page.png'
            ? new Promise<typeof answer>((ok) => later.push(() => ok(answer)))
            : answer;
        },
      }),
    ),
    { backend: 'mock' },
  );
  const el = () => view(screen.getByTestName('doc') as DrawnNode);
  await waitFor(() => assert.strictEqual(later.length, 1));
  assert.strictEqual(
    (boxOf(el(), 'c') as ReplacedBox).replaced,
    'image',
    'until the page is in, what the object holds is drawn',
  );
  await act(async () => later[0]());
  await waitFor(() =>
    assert.strictEqual((boxOf(el(), 'b') as ReplacedBox).replaced, 'frame'),
  );
  assert.strictEqual(
    (boxOf(el(), 'a') as ReplacedBox).replaced,
    'none',
    'the object of nothing is what it holds',
  );
  const b = boxOf(el(), 'b');
  assert.deepStrictEqual(
    [b.width, b.height],
    [300, 150],
    'a frame of its size',
  );
  assert.throws(() => boxOf(el(), 'c'), /has a box/, 'nor what it holds');
  assert.ok(!el().textContent().includes('FAIL'));
});

// An image that arrives after the boxes were built takes its size in place:
// it builds no boxes, and lays the document out again only where a size
// moves — an `<img>` its attributes size whatever its image is is painted.

/** The box tree the element holds: a build makes another. */
const treeOf = (el: HtmlViewNode): unknown =>
  (el as unknown as { _tree: unknown })._tree;

test('an image the size its attributes said is painted where it arrives, and builds nothing', async () => {
  const doc = await choosing(
    '<img id="a" width="20" height="10" src="small.png">' +
      '<img id="b" width="30" height="30" src="small.png">',
    { 'small.png': SMALL },
    { later: true },
  );
  await waitFor(() => assert.deepStrictEqual(doc.size('a'), [20, 10]));
  const tree = treeOf(doc.el());
  await doc.release();
  assert.strictEqual(treeOf(doc.el()), tree, 'the same boxes');
  assert.deepStrictEqual(doc.size('a'), [20, 10]);
  assert.deepStrictEqual(
    doc.size('b'),
    [30, 30],
    'the size its attributes give',
  );
  assert.strictEqual(
    (boxOf(doc.el(), 'b') as unknown as { intrinsic: { ratio: number } })
      .intrinsic.ratio,
    2,
    "the image's ratio, which object-fit fits it by",
  );
});

test('an image its own size lays out lays the document out again where it arrives, and builds nothing', async () => {
  const doc = await choosing(
    '<img id="a" src="large.png"><img id="b" width="20" height="20" ' +
      'style="height:auto" src="small.png"><p id="p">after</p>',
    { 'small.png': SMALL, 'large.png': LARGE },
    { later: true },
  );
  await waitFor(() => assert.deepStrictEqual(doc.size('b'), [20, 20]));
  const tree = treeOf(doc.el());
  const before = boxOf(doc.el(), 'p').y;
  await doc.release();
  await waitFor(() => assert.deepStrictEqual(doc.size('a'), [40, 20]));
  assert.deepStrictEqual(
    doc.size('b'),
    [20, 10],
    "an auto height, its ratio's",
  );
  assert.strictEqual(treeOf(doc.el()), tree, 'the same boxes');
  assert.strictEqual(boxOf(doc.el(), 'p').y, before + 20 - 10, 'what follows');
});

test('an image held by a limit that is its content lays out again where it arrives, sized or not', async () => {
  // a width and a height of its own, and a `min-width: min-content` its
  // ratio makes of the height (CSS Sizing 3, 5.1), which there was none of
  // before the image came
  const doc = await choosing(
    '<img id="a" style="width:30px;height:40px;min-width:min-content" ' +
      'src="small.png"><img id="b" style="width:80px;height:10px;' +
      'max-width:min-content" src="small.png">',
    { 'small.png': SMALL },
    { later: true },
  );
  await waitFor(() => assert.deepStrictEqual(doc.size('a'), [30, 40]));
  await doc.release();
  await waitFor(() => assert.deepStrictEqual(doc.size('a'), [80, 40]));
  assert.deepStrictEqual(doc.size('b'), [20, 10], 'a maximum alike');
});

/** Hold every decode `resources.ts` hands core's ladder, for the rest of
 *  `t`: each lands, as `pixels` says, only when the test lets it go. */
function holdDecodes(
  t: { mock: { method: typeof import('node:test').mock.method } },
  pixels: (bytes: Uint8Array) => Uint8Array | null = (bytes) => bytes,
): { held: () => number; release: (count?: number) => Promise<void> } {
  const waiting: Array<() => void> = [];
  t.mock.method(
    imageDecoder,
    'decode',
    (bytes: Uint8Array) =>
      new Promise<{ width: number; height: number }>((resolve, reject) => {
        waiting.push(() => {
          const decoded = pixels(bytes);
          if (decoded) resolve(ntk.decodeImageBytes(decoded) as never);
          else reject(new Error('not an image'));
        });
      }),
  );
  return {
    held: () => waiting.length,
    /** The first `count` held, in the order asked; all of them by default. */
    release: async (count = waiting.length) => {
      for (const go of waiting.splice(0, count)) go();
      await act();
    },
  };
}

/** How many images `el` draws, by its own idea of which it has. */
async function imagesDrawn(el: HtmlViewNode): Promise<number> {
  const ops: PaintOp[] = [];
  const { imageFor } = (
    el as unknown as {
      _paintOptions(r: null, d: null): { imageFor(box: unknown): unknown };
    }
  )._paintOptions(null, null);
  await fillsOf(el, ops, { imageFor: imageFor as () => unknown });
  return ops.filter((op) => op.op === 'image').length;
}

/** A JPEG as far as its EXIF Orientation, which is as far as the store
 *  reads one for it: its pixels are whatever the decoder is held to. */
const exifJpeg = (orientation: number): Uint8Array =>
  new Uint8Array([
    // SOI, and an APP1 segment of 34 bytes: "Exif", a big-endian TIFF
    // header and one entry, Orientation, a SHORT
    0xff,
    0xd8,
    0xff,
    0xe1,
    0x00,
    0x22,
    0x45,
    0x78,
    0x69,
    0x66,
    0x00,
    0x00,
    0x4d,
    0x4d,
    0x00,
    0x2a,
    0x00,
    0x00,
    0x00,
    0x08,
    0x00,
    0x01,
    0x01,
    0x12,
    0x00,
    0x03,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    orientation,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0xff,
    0xd9,
  ]);

test('image-orientation: none sizes and draws an image as its file stores it, with no turn for its EXIF orientation', async (t) => {
  // CSS Images 3, 5.3. The decoder turns a JPEG by its EXIF Orientation,
  // which is `from-image`, and that was all there was: the property was
  // kept for a script to read and nothing drew by it, so `none` drew the
  // image turned all the same (image-orientation-none.html and seven more
  // of WPT's). The image a decode comes to here is the turned one, 2 by 3,
  // every pixel a colour of its own
  const colour = (x: number, y: number): [number, number, number] => [
    50 + x * 100,
    20 + y * 80,
    7,
  ];
  const turned = pixelsPng(2, 3, colour);
  t.mock.method(imageDecoder, 'decode', () => ntk.decodeImageBytes(turned));
  const images: Record<string, Uint8Array> = {};
  let source = '<img id="from" src="6.jpg">';
  for (let o = 1; o <= 8; o += 1) {
    images[`${o}.jpg`] = exifJpeg(o);
    source += `<img id="o${o}" src="${o}.jpg" style="image-orientation:none">`;
  }
  // it inherits, and what an element draws besides its content goes by it
  source +=
    '<div style="image-orientation:none"><img id="in" src="6.jpg">' +
    '<p id="bg" style="background:url(6.jpg);width:9px;height:9px"></p></div>';
  const doc = await choosing(source, images);
  const el = doc.el();
  const { imageFor, backgroundImageFor } = (
    el as unknown as {
      _paintOptions(
        r: null,
        d: null,
      ): {
        imageFor(box: unknown): unknown;
        backgroundImageFor(url: string, box: unknown): unknown;
      };
    }
  )._paintOptions(null, null);
  type Pixels = { width: number; height: number; data: Uint8ClampedArray };
  const shown = (id: string) => imageFor(boxOf(el, id)) as Pixels;
  const at = (image: Pixels, x: number, y: number) => [
    ...image.data.slice(
      (y * image.width + x) * 4,
      (y * image.width + x) * 4 + 3,
    ),
  ];
  // as the decoder turned it, with no `none`
  assert.deepStrictEqual(doc.size('from'), [2, 3]);
  // a page's `naturalWidth` is the turned image's either way (HTML
  // 4.8.4.3.15), as WPT's natural-size-orientation reads it
  for (const id of ['from', 'o6', 'in']) {
    const { naturalWidth, naturalHeight } = el.imageState(
      findById(el.document, id)!,
    );
    assert.deepStrictEqual([naturalWidth, naturalHeight], [2, 3], id);
  }
  assert.deepStrictEqual(at(shown('from'), 1, 2), colour(1, 2));
  // where each pixel of the image as stored is in the image as turned
  // (EXIF 2.32, 4.6.4): `width` and `height` are the stored image's
  const turnedAt: ((
    x: number,
    y: number,
    width: number,
    height: number,
  ) => [number, number])[] = [
    (x, y) => [x, y],
    (x, y, w) => [w - 1 - x, y],
    (x, y, w, h) => [w - 1 - x, h - 1 - y],
    (x, y, w, h) => [x, h - 1 - y],
    (x, y) => [y, x],
    (x, y, w, h) => [h - 1 - y, x],
    (x, y, w, h) => [h - 1 - y, w - 1 - x],
    (x, y, w) => [y, w - 1 - x],
  ];
  for (let o = 1; o <= 8; o += 1) {
    // on its side for the four that turn it a quarter
    const [width, height] = o >= 5 ? [3, 2] : [2, 3];
    assert.deepStrictEqual(doc.size(`o${o}`), [width, height], `size, ${o}`);
    const stored = shown(`o${o}`);
    assert.deepStrictEqual([stored.width, stored.height], [width, height]);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const [tx, ty] = turnedAt[o - 1](x, y, width, height);
        assert.deepStrictEqual(
          at(stored, x, y),
          colour(tx, ty),
          `orientation ${o} at ${x},${y}`,
        );
      }
    }
  }
  // a quarter turn clockwise, said out: the stored top row is the turned
  // right column, read down it
  assert.deepStrictEqual(
    [0, 1, 2].map((x) => at(shown('o6'), x, 0)),
    [colour(1, 0), colour(1, 1), colour(1, 2)],
  );
  // inherited, the same; and a background of the box is drawn so too
  assert.deepStrictEqual(doc.size('in'), [3, 2]);
  assert.strictEqual(shown('in'), shown('o6'), 'made once an image');
  const ground = backgroundImageFor('6.jpg', boxOf(el, 'bg')) as {
    image: Pixels;
    width: number;
    height: number;
  };
  assert.deepStrictEqual([ground.width, ground.height], [3, 2]);
  assert.strictEqual(ground.image, shown('o6'));
  const upright = backgroundImageFor('6.jpg', boxOf(el, 'from')) as {
    image: Pixels;
    width: number;
  };
  assert.deepStrictEqual([upright.width, upright.image.width], [2, 2]);
  // and a script reads the property as it computes
  const computed = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!['image-orientation'];
  assert.deepStrictEqual(
    [computed('from'), computed('o6'), computed('in')],
    ['from-image', 'none', 'none'],
  );
});

test('a canvas draws an image with image-orientation: none as its file stores it', async (t) => {
  // csswg-drafts#4666, as Blink has it (WPT's image-orientation-none-
  // cross-origin-canvas): what a page's canvas reads of an <img> was the
  // turned image whatever the element said
  const colour = (x: number, y: number): [number, number, number] => [
    50 + x * 100,
    20 + y * 80,
    7,
  ];
  const turned = pixelsPng(2, 3, colour);
  t.mock.method(imageDecoder, 'decode', () => ntk.decodeImageBytes(turned));
  const doc = await choosing(
    '<img id="from" src="6.jpg"><img id="none" src="6.jpg" style="image-orientation:none">',
    { '6.jpg': exifJpeg(6) },
  );
  const el = doc.el() as unknown as {
    document: never;
    imagePixels(
      img: unknown,
      wide?: boolean,
      unstyled?: boolean,
    ): { width: number; height: number } | null;
  };
  const size = (id: string, unstyled = false) => {
    const px = el.imagePixels(findById(el.document, id), false, unstyled);
    return px && [px.width, px.height];
  };
  assert.deepStrictEqual(size('from'), [2, 3]);
  assert.deepStrictEqual(size('none'), [3, 2]);
  // and `createImageBitmap` copies the image, not the element's drawing of it
  // (WPT's imagebitmap-replication-exif-orientation)
  assert.deepStrictEqual(size('none', true), [2, 3]);
});

/** A PNG with an `eXIf` chunk that says `orientation` put in before its
 *  image data, or after it where `late`. */
function withExif(
  png: Uint8Array,
  orientation: number,
  late = false,
  /** In a compressed text chunk, as ImageMagick wrote it. */
  text = false,
): Uint8Array {
  // a big-endian TIFF header and one entry, Orientation, a SHORT
  const tiff = [
    0x4d,
    0x4d,
    0x00,
    0x2a,
    0x00,
    0x00,
    0x00,
    0x08,
    0x00,
    0x01,
    0x01,
    0x12,
    0x00,
    0x03,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    orientation,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
  ];
  const data = text
    ? Buffer.concat([
        Buffer.from('Raw profile type exif\0\0', 'latin1'),
        deflateSync(
          `\nexif\n${String(tiff.length + 6).padStart(8)}\n` +
            `457869660000${Buffer.from(tiff).toString('hex')}\n`,
        ),
      ])
    : Buffer.from(tiff);
  const body = Buffer.concat([
    Buffer.from(text ? 'zTXt' : 'eXIf', 'latin1'),
    data,
  ]);
  let crc = ~0;
  for (const byte of body) {
    crc ^= byte;
    for (let k = 0; k < 8; k += 1)
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(~crc >>> 0, 8 + data.length);
  // a chunk starts four bytes before its type, with its length
  const at = Buffer.from(png).indexOf(late ? 'IEND' : 'IDAT', 0, 'latin1') - 4;
  return new Uint8Array(
    Buffer.concat([png.subarray(0, at), chunk, png.subarray(at)]),
  );
}

test('a PNG is turned by an eXIf chunk before its image data, and not by one after it', async () => {
  // CSS Images 3, 5.3: `from-image` is an image's own orientation, and a
  // PNG says its in an `eXIf` chunk, which no decoder here reads: a PNG was
  // drawn as stored whatever it said (image-orientation-exif-png-2, -3).
  // One after the image data is too late to be read, in Chrome, Firefox and
  // Safari alike. 3 by 2 as stored, a quarter turn clockwise is 2 by 3
  const colour = (x: number, y: number): [number, number, number] => [
    50 + x * 60,
    20 + y * 90,
    7,
  ];
  const stored = pixelsPng(3, 2, colour);
  const doc = await choosing(
    '<img id="early" src="early.png"><img id="late" src="late.png">' +
      '<img id="text" src="text.png">' +
      '<img id="plain" src="plain.png">' +
      '<img id="none" src="early.png" style="image-orientation:none">',
    {
      'early.png': withExif(stored, 6),
      'late.png': withExif(stored, 6, true),
      'text.png': withExif(stored, 6, false, true),
      'plain.png': stored,
    },
  );
  const el = doc.el();
  await waitFor(() => assert.deepStrictEqual(doc.size('early'), [2, 3]));
  assert.deepStrictEqual(doc.size('text'), [2, 3], 'in a text chunk');
  assert.deepStrictEqual(doc.size('late'), [3, 2], 'too late to turn it');
  assert.deepStrictEqual(doc.size('plain'), [3, 2]);
  assert.deepStrictEqual(doc.size('none'), [3, 2], 'as stored');
  const { imageFor } = (
    el as unknown as {
      _paintOptions(r: null, d: null): { imageFor(box: unknown): unknown };
    }
  )._paintOptions(null, null);
  type Pixels = { width: number; height: number; data: Uint8ClampedArray };
  const pixels = (id: string) => {
    const image = imageFor(boxOf(el, id)) as Pixels;
    const out: number[][] = [];
    for (let i = 0; i < image.width * image.height; i += 1) {
      out.push([...image.data.slice(i * 4, i * 4 + 3)]);
    }
    return { size: [image.width, image.height], out };
  };
  // the stored left column, read up it, is the turned top row
  assert.deepStrictEqual(pixels('early'), {
    size: [2, 3],
    out: [
      colour(0, 1),
      colour(0, 0),
      colour(1, 1),
      colour(1, 0),
      colour(2, 1),
      colour(2, 0),
    ],
  });
  const asStored = {
    size: [3, 2],
    out: [0, 1].flatMap((y) => [0, 1, 2].map((x) => colour(x, y))),
  };
  assert.deepStrictEqual(pixels('late'), asStored);
  assert.deepStrictEqual(pixels('none'), asStored);
});

test('an image is laid out at the size its header says before its decode lands, and drawn only once it has', async (t) => {
  // Apple's MacBook Pro page: an `<img>` only its image sizes, answered
  // from the host's cache, was still decoding on a worker 2.5 s later, and
  // everything under it was laid out 284px too high until it landed. A
  // browser lays it out from the bytes that say its size.
  const decodes = holdDecodes(t);
  for (const later of [false, true]) {
    const doc = await choosing(
      '<style>p{margin:0}</style><img id="a" src="large.png">' +
        '<img id="s" srcset="dense.png 2x"><p id="p">after</p>',
      { 'large.png': LARGE, 'dense.png': LARGE },
      { later },
    );
    if (later) {
      assert.deepStrictEqual(doc.size('a'), [0, 0], 'nothing has said yet');
      await doc.release();
    }
    await waitFor(() => assert.strictEqual(decodes.held(), 2));
    assert.deepStrictEqual(doc.size('a'), [40, 20], `at its size (${later})`);
    assert.deepStrictEqual(doc.size('s'), [20, 10], 'a choice at its density');
    assert.strictEqual(boxOf(doc.el(), 'p').y, 30, 'and what follows under');
    assert.strictEqual(await imagesDrawn(doc.el()), 0, 'with nothing drawn');
    const tree = treeOf(doc.el());
    await decodes.release();
    await waitFor(async () =>
      assert.strictEqual(await imagesDrawn(doc.el()), 2, 'drawn'),
    );
    assert.strictEqual(treeOf(doc.el()), tree, 'the same boxes');
    assert.deepStrictEqual(doc.size('a'), [40, 20]);
    assert.strictEqual(boxOf(doc.el(), 'p').y, 30, 'nothing moved');
    cleanup();
  }
});

test('a decode that comes to another size than its header said lays out at that one, and one that fails as a broken image', async (t) => {
  // the header is believed only until the pixels are in: a file whose
  // header lies, or that does not decode, is laid out as it decodes
  const decodes = holdDecodes(t, (bytes) =>
    bytes === LARGE ? SMALL : bytes === SMALL ? null : bytes,
  );
  const doc = await choosing(
    '<style>p{margin:0}</style><img id="a" src="large.png">' +
      '<img id="b" src="small.png"><p id="p">after</p>',
    { 'small.png': SMALL, 'large.png': LARGE },
  );
  await waitFor(() => assert.strictEqual(decodes.held(), 2));
  assert.deepStrictEqual(doc.size('a'), [40, 20], "the header's");
  assert.deepStrictEqual(doc.size('b'), [20, 10]);
  assert.strictEqual(boxOf(doc.el(), 'p').y, 30);
  await decodes.release(1);
  await waitFor(() => assert.deepStrictEqual(doc.size('a'), [20, 10]));
  assert.deepStrictEqual(doc.size('b'), [20, 10], 'still its header');
  assert.strictEqual(boxOf(doc.el(), 'p').y, 20, 'what follows moved up');
  await decodes.release();
  // a broken image's icon, since it says nothing of what it is (HTML 15.4.2)
  await waitFor(() => assert.deepStrictEqual(doc.size('b'), [16, 16]));
  assert.strictEqual(boxOf(doc.el(), 'p').y, 26, 'and the icon');
  assert.strictEqual(await imagesDrawn(doc.el()), 1, 'only what decoded');
});

test('a chosen source is laid out at the size its header says, and one chosen in place of a picture shows that picture until its pixels are in', async (t) => {
  // `ImageSources.sizePending`: the first choice has nothing to show
  // meanwhile, and takes its header's size at its density; a later one
  // keeps the picture on screen, at that picture's size, rather than a
  // frame the size of one not decoded yet
  const decodes = holdDecodes(t);
  const doc = await choosing(
    '<img id="s" srcset="large.png 2x"><picture>' +
      '<source media="(min-width: 300px)" srcset="wide.png">' +
      '<img id="p" src="small.png"></picture>',
    { 'small.png': SMALL, 'large.png': LARGE, 'wide.png': LARGE },
    { width: 200 },
  );
  await waitFor(() => assert.strictEqual(decodes.held(), 2));
  assert.deepStrictEqual(doc.size('s'), [20, 10], 'over its density');
  assert.deepStrictEqual(doc.size('p'), [20, 10]);
  await decodes.release();
  await waitFor(async () => assert.strictEqual(await imagesDrawn(doc.el()), 2));
  await doc.resize(400);
  await waitFor(() => assert.strictEqual(decodes.held(), 1));
  assert.ok(doc.asked.includes('wide.png'));
  assert.deepStrictEqual(doc.size('p'), [20, 10], 'the picture it has');
  assert.strictEqual(await imagesDrawn(doc.el()), 2, 'drawn meanwhile');
  await decodes.release();
  await waitFor(() => assert.deepStrictEqual(doc.size('p'), [40, 20]));
});

test('an image that arrives after the first layout widens the boxes that shrink to it, as one there from the start does', async () => {
  // what a flex item and an inline-block measured of the image while it
  // was on its way is kept for their lives, and was kept after it arrived:
  // the item was as narrow as no image, and the image hung out of it
  const source =
    '<div style="display:flex;width:10px"><div id="i"><img id="a" ' +
    'src="large.png"></div></div><span id="ib" style="display:inline-block">' +
    '<img id="b" src="large.png"></span><div id="f" style="float:left">' +
    '<img id="c" src="large.png"></div>';
  const laid = (doc: Awaited<ReturnType<typeof choosing>>) =>
    ['i', 'a', 'ib', 'b', 'f', 'c'].map((id) => [id, ...doc.size(id)]);
  const at = await choosing(source, { 'large.png': LARGE });
  const expected = laid(at);
  assert.deepStrictEqual(expected[0], ['i', 40, 20], 'as wide as the image');
  cleanup();
  const later = await choosing(source, { 'large.png': LARGE }, { later: true });
  assert.deepStrictEqual(later.size('i'), [0, 0], 'no image yet');
  const tree = treeOf(later.el());
  await later.release();
  await waitFor(() => assert.deepStrictEqual(later.size('a'), [40, 20]));
  assert.strictEqual(treeOf(later.el()), tree, 'the same boxes');
  assert.deepStrictEqual(laid(later), expected);
});

test('an image whose w candidate shows at another density takes its size in place at a new width, and lays out as a build does', async () => {
  // BBC's images: `w` candidates and a `sizes` in `vw`, so at every step
  // of a drag the candidate shown is another density, another size — and
  // the boxes were built for each. A flex item and an inline-block hold
  // two of them, and what they measured of the image is measured again.
  const source =
    '<div style="display:flex;width:5px"><div id="i"><img id="a" ' +
    'srcset="small.png 20w, large.png 40w" sizes="50vw"></div></div>' +
    '<span id="ib" style="display:inline-block"><img id="b" ' +
    'srcset="small.png 20w, large.png 40w" sizes="25vw"></span>';
  const doc = await choosing(
    source,
    { 'small.png': SMALL, 'large.png': LARGE },
    { width: 80 },
  );
  const laid = () => ['i', 'a', 'ib', 'b'].map((id) => [id, ...doc.size(id)]);
  assert.deepStrictEqual(doc.size('a'), [40, 20]);
  for (const width of [60, 100, 72, 80]) {
    const tree = treeOf(doc.el());
    await doc.resize(width);
    assert.strictEqual(treeOf(doc.el()), tree, `built again at ${width}`);
    assert.deepStrictEqual(doc.size('a'), [width / 2, width / 4]);
    const inPlace = laid();
    // and the document styled and built again whole, at the same width
    const el = doc.el() as unknown as {
      _invalidate(stale: number): void;
      layoutNow(): void;
    };
    el._invalidate(3);
    el.layoutNow();
    assert.deepStrictEqual(inPlace, laid(), `at ${width}`);
  }
});

test('an object built before its image arrived is built again as one', async () => {
  const doc = await choosing(
    '<object id="o" data="small.png" type="image/png">fallback</object>',
    { 'small.png': SMALL },
    { later: true },
  );
  await waitFor(() =>
    assert.strictEqual((boxOf(doc.el(), 'o') as ReplacedBox).replaced, 'none'),
  );
  await doc.release();
  await waitFor(() =>
    assert.strictEqual((boxOf(doc.el(), 'o') as ReplacedBox).replaced, 'image'),
  );
  assert.deepStrictEqual(doc.size('o'), [20, 10]);
});

// --- choosing an image's source ----------------------------------------------
//
// HTML's "selecting an image source" (4.8.4.3). Every case below was put to
// Chrome 154, Firefox and WebKit through Playwright, at 1x and 2x and at two
// viewport widths, and each answer here is theirs — all three agree on all
// of these but where a comment says otherwise.

test('a srcset is read as every browser reads it: a URL to white space, its descriptors, a candidate dropped whole', () => {
  const read = (srcset: string) =>
    parseSrcset(srcset).map((c) =>
      c.width !== undefined
        ? `${c.url} ${c.width}w`
        : c.density !== undefined
          ? `${c.url} ${c.density}`
          : c.url,
    );
  assert.deepStrictEqual(read('a.png, b.png 2x'), ['a.png', 'b.png 2']);
  assert.deepStrictEqual(
    read('  ,, a.png  1x  ,,b.png 2x ,'),
    ['a.png 1', 'b.png 2'],
    'commas and white space around candidates',
  );
  // a URL runs to white space: a comma inside one is the URL's, and a data:
  // URL is one candidate
  assert.deepStrictEqual(read('a.png,b.png 2x'), ['a.png,b.png 2']);
  assert.deepStrictEqual(read('data:image/png;base64,iVBO= 1x, b.png 2x'), [
    'data:image/png;base64,iVBO= 1',
    'b.png 2',
  ]);
  assert.deepStrictEqual(
    read('a.png 400w, b.png 0400w, c.png 400w 200h'),
    ['a.png 400w', 'b.png 400w', 'c.png 400w'],
    'a width, leading zeros and all, and a height beside one',
  );
  assert.deepStrictEqual(
    read('a.png .5x, b.png 1e1x, c.png -0x'),
    ['a.png 0.5', 'b.png 10', 'c.png 0'],
    'a density is any valid floating-point number at or above zero',
  );
  for (const none of [
    'a.png 1X',
    'a.png 400W',
    'a.png 1.x',
    'a.png +1x',
    'a.png -1x',
    'a.png 0w',
    'a.png 1x 2x',
    'a.png 400w 1x',
    'a.png 200h',
    'a.png 1x (foo, bar)',
  ]) {
    assert.deepStrictEqual(read(none), [], `${none} is no candidate`);
  }
  assert.deepStrictEqual(
    read('a.png 1x (foo, bar), b.png 2x'),
    ['b.png 2'],
    'a comma in parentheses is the descriptor’s, and the next goes on',
  );
});

test('sizes: the first entry whose condition holds, past entries that are none, and the viewport where none does', () => {
  const env = (width: number) => ({
    width,
    height: 700,
    scale: 1,
    scheme: 'light' as const,
    reader: false,
    scripting: false,
    decodes: () => true,
  });
  const size = (sizes: string, width = 1000) =>
    sourceSize(parseSizes(sizes), env(width));
  assert.strictEqual(size('(max-width: 600px) 100vw, 420px'), 420);
  assert.strictEqual(size('(max-width: 600px) 100vw, 420px', 500), 500);
  assert.strictEqual(size('(max-width:600px)100vw,500px', 500), 500);
  assert.strictEqual(size('calc(50vw - 100px)'), 400);
  assert.strictEqual(size('calc(50vw - 100px)', 100), 0, 'held at zero');
  assert.strictEqual(
    size('(min-width: 2000px) 10px, 20em'),
    320,
    'an em is the initial font size, as in a media query',
  );
  assert.strictEqual(
    size('(max-width: 600px) 100vw, 50em, 10px'),
    800,
    'what follows a size with no condition is never reached',
  );
  assert.strictEqual(size('0'), 0, 'a zero needs no unit');
  // none of these is a size, and the list goes on past it
  assert.strictEqual(size('50%'), 1000, 'a percentage');
  assert.strictEqual(size('300'), 1000, 'a number');
  assert.strictEqual(size('-10px, 300px'), 300, 'a negative length');
  assert.strictEqual(size('screen 300px, 600px'), 600, 'a media type');
  // read as CSS's tokenizer reads it: comments, escapes, a function the
  // attribute ends in, and a bracket nothing opened, which is no condition
  assert.strictEqual(size('/* */ 300px /* */'), 300, 'comments');
  assert.strictEqual(size('3/**/00px'), 1000, 'a comment parts two tokens');
  assert.strictEqual(size('300\\p\\x'), 300, 'a unit with escapes');
  assert.strictEqual(size('min(300px, 200vw'), 300, 'left open');
  assert.strictEqual(
    size('(min-width: 0) or (]) 100vw, 300px'),
    300,
    'a bracket nothing opened',
  );
  // `auto` is the laid-out width of a lazy image, and with none it is
  // passed over, as Firefox and WebKit pass it over — Chrome takes 100vw
  // for the whole list
  assert.strictEqual(size('auto, 300px'), 300, 'auto, with no width');
  assert.strictEqual(size('AUTO'), 1000, 'auto alone, with none');
  assert.strictEqual(size(''), 1000, 'none at all is 100vw');
  const laidOut = (sizes: string, width: number) =>
    sourceSize(parseSizes(sizes), env(1000), width);
  assert.strictEqual(laidOut('auto, 300px', 120), 120, 'auto is the width');
  assert.strictEqual(laidOut('Auto,300px', 120), 120, 'in any case');
  assert.strictEqual(
    laidOut('auto, (min-width: 2000px) auto, 300px', 0),
    0,
    'of nothing',
  );
  assert.strictEqual(
    laidOut('(min-width: 2000px) auto, 300px', 120),
    300,
    'under a condition that does not hold',
  );
  assert.strictEqual(
    laidOut('(min-width: 600px) auto, 300px', 120),
    300,
    'and one that does, which an auto is never under',
  );
});

test("sizes of a width and a height: each candidate's width is its own ratio's, covering the box or contained in it", () => {
  const env = {
    width: 1000,
    height: 700,
    scale: 1,
    scheme: 'light' as const,
    reader: false,
    scripting: false,
    decodes: () => true,
  };
  const densities = (sizes: string, set: string, ratio?: number) =>
    normalize(parseSrcset(set), sourceSize(parseSizes(sizes), env), ratio).map(
      (c) => c.density,
    );
  const set = 'a 600w 400h, b 600w 1200h, c 600w, d 2x';
  assert.deepStrictEqual(densities('cover 300px 400px', set), [1, 2, 2, 2]);
  assert.deepStrictEqual(densities('CONTAIN 300px 400px', set), [2, 3, 2, 2]);
  assert.deepStrictEqual(
    densities('cover 300px 400px', set, 1),
    [1, 2, 1.5, 2],
    'the dimension attributes stand for an h left out',
  );
  assert.deepStrictEqual(
    densities(
      '(max-width: 0px) 1px, (min-width: 0px)cover 50vw calc(1px)',
      'c 600w',
    ),
    [1.2],
    'after a condition, a function among them',
  );
  // none of these is a size, and the list goes on past it
  for (const none of [
    'cover 600px',
    'cover 600px 600px 600px',
    'contain -600px 600px',
    'fill 600px 600px',
    '(min-width: 0px) cover 600px',
    '(min-width: 0px) cover 1px 2px 600px',
  ]) {
    assert.deepStrictEqual(densities(`${none}, 300px`, 'c 600w'), [2], none);
  }
});

test('an image allows auto in its sizes where it loads lazily and its sizes starts with it, as written', () => {
  const img = (attribs: string) =>
    parseDocument(`<img ${attribs}>`).children[0] as Element;
  assert.ok(allowsAutoSizes(img('loading="lazy" sizes="auto"')));
  assert.ok(allowsAutoSizes(img('loading="LAZY" sizes="AUTO,100px"')));
  assert.ok(allowsAutoSizes(img('loading="lazy" sizes="auto, 100px"')));
  // Firefox and WebKit allow none of these, as HTML says; Chrome 154 takes
  // the second and the third, and 100vw for the first
  assert.ok(!allowsAutoSizes(img('sizes="auto, 100px"')), 'not lazy');
  assert.ok(
    !allowsAutoSizes(img('loading="lazy" sizes=" auto, 100px"')),
    'a space before it',
  );
  assert.ok(
    !allowsAutoSizes(img('loading="lazy" sizes="(min-width: 1px) 1px, auto"')),
    'after another entry',
  );
  assert.ok(!allowsAutoSizes(img('loading="lazy" sizes="autoplay"')));
  assert.ok(!allowsAutoSizes(img('loading="lazy"')), 'no sizes');
});

test('the least dense candidate at or above the scale is chosen, else the densest, and of equal ones the first', () => {
  const at = (srcset: string, scale: number, size = 1000) =>
    pick(normalize(parseSrcset(srcset), size), scale)?.url;
  assert.strictEqual(at('a 1x, b 2x', 1), 'a');
  assert.strictEqual(at('a 1x, b 2x', 1.5), 'b');
  assert.strictEqual(at('a 1x, b 2x', 3), 'b', 'the densest, short of it');
  // Chrome once chose 1x here at 1.5 and 2 — below the scale, where the
  // scale fell short of the geometric mean of the two — and 154 does not
  assert.strictEqual(at('a 1x, b 5x', 1.5), 'b');
  assert.strictEqual(at('a 1.5x, b 3x', 1), 'a');
  assert.strictEqual(at('a 0.5x, b 1x', 2), 'b');
  assert.strictEqual(at('a 1x, b 1x', 1), 'a', 'the first of equal ones');
  assert.strictEqual(at('b 2x, a 1x', 1), 'a', 'in any order');
  assert.strictEqual(
    at('s 400w, m 800w, l 1600w', 2, 420),
    'l',
    'a width over the size: 0.95x, 1.9x and 3.8x',
  );
  assert.strictEqual(at('s 400w, m 800w, l 1600w', 1, 420), 'm');
  // and a denser candidate already asked for is taken over a lighter one
  // asked for anew, as Chrome takes one it has cached: Firefox would take
  // the lighter one
  const held = (url: string) => url === 'l';
  assert.strictEqual(
    pick(normalize(parseSrcset('s 400w, m 800w, l 1600w'), 500), 1, held)?.url,
    'l',
  );
  assert.strictEqual(
    pick(
      normalize(parseSrcset('s 400w, m 800w, l 1600w'), 500),
      1,
      (u) => u === 's',
    )?.url,
    'm',
    'a lighter one held is not',
  );
});

test("a source's type is one the decoders here read, parameters and case aside", (t) => {
  for (const type of [
    'image/webp',
    ' IMAGE/WEBP ; codecs=x',
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/gif',
    'image/svg+xml',
    'image/bmp',
    '',
  ]) {
    assert.ok(decodesImageType(type), `${type || 'none'} decodes`);
  }
  const g = globalThis as { Bun?: unknown };
  const had = 'Bun' in g;
  const bun = g.Bun;
  t.after(() => {
    if (had) g.Bun = bun;
    else delete g.Bun;
  });
  delete g.Bun;
  for (const type of ['image/avif', 'webp']) {
    assert.ok(!decodesImageType(type), `${type} does not, under Node`);
  }
  // JPEG XL, wherever its optional decoder is installed, as it is here
  assert.ok(decodesImageType('image/jxl'), 'a JPEG XL, by jxl-oxide');
  // `Bun.Image`, found as core's ladder finds it: BMP everywhere, and AVIF
  // where macOS's ImageIO decodes it — never JPEG XL, which Bun sniffs for
  // itself and turns down
  g.Bun = { Image: function Image() {} };
  const darwin =
    (globalThis as { process?: { platform?: string } }).process?.platform ===
    'darwin';
  assert.ok(decodesImageType('image/bmp'), 'a BMP under Bun');
  assert.strictEqual(decodesImageType('image/avif'), darwin);
  assert.ok(decodesImageType('image/jxl'), 'a JPEG XL is decoded here first');
});

/** A document whose images are answered from `images` — at once, or, with
 *  `later`, each when the test lets it go — in a column the test can make
 *  another width. What it asked for is `asked`, in order. */
async function choosing(
  source: string,
  images: Record<string, Uint8Array>,
  options: { width?: number; scale?: number; later?: boolean } = {},
) {
  const asked: string[] = [];
  const waiting: Array<() => void> = [];
  const doc = (width: number) =>
    h(
      'box',
      { style: { width, flexDirection: 'column' } },
      h(Html, {
        source: '<style>body{margin:0}img{display:block}</style>' + source,
        partial: false,
        'data-testname': 'doc',
        onResource: (r: { url: string; kind: string; element: unknown }) => {
          if (r.kind !== 'image') return null;
          asked.push(r.url);
          const bytes = images[r.url];
          if (!bytes) return null;
          const answer = { kind: 'image' as const, bytes };
          if (!options.later) return answer;
          return new Promise<typeof answer>((resolve) => {
            waiting.push(() => resolve(answer));
          });
        },
      }),
    );
  const result = await renderX11(doc(options.width ?? 400), {
    backend: 'mock',
    ...(options.scale && { scale: options.scale }),
  });
  const el = () => view(screen.getByTestName('doc') as DrawnNode);
  return {
    asked,
    el,
    size: (id: string): [number, number] => {
      const box = boxOf(el(), id);
      return [box.width, box.height];
    },
    resize: async (width: number) => {
      await result.rerender(doc(width));
      await act();
    },
    release: async () => {
      for (const go of waiting.splice(0)) go();
      await waitFor(() => assert.strictEqual(waiting.length, 0));
      await act();
    },
  };
}

const SMALL = solidPng(20, 10, [255, 0, 0]);
const LARGE = solidPng(40, 20, [0, 0, 255]);

test('an <img srcset> with no src shows its candidate, as large as its density makes it', async () => {
  // An `<img srcset>` with no `src` showed nothing, and one with a `src`
  // showed the `src` whatever the set said.
  const source =
    '<img id="a" srcset="small.png 1x, large.png 2x">' +
    '<img id="b" srcset="large.png 2x">';
  const at1 = await choosing(source, {
    'small.png': SMALL,
    'large.png': LARGE,
  });
  assert.deepStrictEqual(at1.asked, ['small.png', 'large.png']);
  assert.deepStrictEqual(at1.size('a'), [20, 10], 'the 1x, at its pixels');
  assert.deepStrictEqual(at1.size('b'), [20, 10], 'the 2x, at half of them');
  cleanup();
  const at2 = await choosing(
    source,
    { 'small.png': SMALL, 'large.png': LARGE },
    { scale: 2 },
  );
  assert.deepStrictEqual(at2.asked, ['large.png'], 'the 2x alone, at 2x');
  // device pixels: 20 by 10 CSS pixels at 2x
  assert.deepStrictEqual(at2.size('a'), [40, 20]);
  assert.deepStrictEqual(at2.size('b'), [40, 20]);
});

test("Next.js's srcset is chosen at 1x, and its src, the 2x, is not asked for", async () => {
  // The course card on joshwcomeau.com: `next/image` writes the 2x as the
  // `src` for a browser with no `srcset`, and Chrome loads the 640.
  const url = (w: number) => `/_next/image/?url=%2Fcourse.jpg&w=${w}&q=75`;
  const markup = (w: number) => url(w).replace(/&/g, '&amp;');
  const source =
    `<img id="card" alt="" width="640" height="337.5" ` +
    `srcset="${markup(640)} 1x, ${markup(1920)} 2x" src="${markup(1920)}">`;
  const at1 = await choosing(source, {}, { width: 700 });
  assert.deepStrictEqual(at1.asked, [url(640)]);
  cleanup();
  const at2 = await choosing(source, {}, { width: 700, scale: 2 });
  assert.deepStrictEqual(at2.asked, [url(1920)]);
});

test("a <picture>'s first source that decodes here is its image's, and the <img> is the fallback", async () => {
  // The footer of joshwcomeau.com: a WebP source, and a PNG `<img>` for a
  // browser without WebP. The PNG was loaded, where every browser loads
  // the WebP.
  const webp = new Uint8Array(
    Buffer.from('UklGRhwAAABXRUJQVlA4TA8AAAAvCUACAAcQ/Y/+ByKi/wEA', 'base64'),
  );
  const { asked, size } = await choosing(
    '<picture><source type="image/avif" srcset="a.avif">' +
      '<source type="image/jp2" srcset="a.jp2">' +
      '<source type=" IMAGE/WEBP ; codecs=x" srcset="a.webp">' +
      '<img id="a" src="a.png"></picture>',
    { 'a.webp': webp, 'a.png': SMALL },
  );
  // AVIF is past what Node decodes, and JPEG 2000 past what anything here
  // does: a browser without either goes on the same way
  assert.deepStrictEqual(asked, ['a.webp']);
  await waitFor(() => assert.deepStrictEqual(size('a'), [10, 10]));
});

test("a <picture>'s sources: a media that does not hold, a source after the <img>, one with no srcset, and one not the picture's child", async () => {
  const { asked } = await choosing(
    '<picture><source media="(min-width: 600px)" srcset="wide.png">' +
      '<source media="print" srcset="print.png">' +
      '<source media="(prefers-color-scheme: dark)" srcset="dark.png">' +
      '<img id="a" src="a.png"></picture>' +
      '<picture><source srcset=""><source src="src.png">' +
      '<div><source srcset="nested.png"></div>' +
      '<img id="b" src="b.png"><source srcset="after.png"></picture>' +
      '<picture><source media="" srcset="any.png"><img src="c.png"></picture>' +
      '<picture><img srcset="d2.png 2x" src="d.png"></picture>',
    {},
  );
  assert.deepStrictEqual(asked, ['a.png', 'b.png', 'any.png', 'd.png']);
});

test('a broken image that renders its alt text takes no ratio from its width and height attributes', async () => {
  // HTML 15.4.3 (WPT's img-aspect-ratio-alt-text): its box is its text's,
  // where the attributes' ratio made one 420 wide 236 tall
  const { node } = await render(
    // blocks, since an inline one's text has no width of its own
    '<style>img{display:block}</style><div style="width:420px"><img id="s" src="a.png" width="1600" height="900" alt="alt text" style="width:100%;height:auto"></div>' +
      '<img id="n" src="a.png" width="1600" height="900" alt="alt text" style="width:auto;height:auto">' +
      '<img id="r" src="a.png" alt="alt" style="display:block;width:100px;aspect-ratio:1/2">',
    500,
    { onResource: () => null },
  );
  for (let i = 0; i < 20; i += 1) {
    await act(() => new Promise((done) => setTimeout(done, 10)));
  }
  const doc = view(node);
  const s = boxOf(doc, 's') as unknown as {
    kind: string;
    width: number;
    height: number;
  };
  const n = boxOf(doc, 'n') as unknown as { height: number };
  assert.equal(s.kind, 'block', 'its alt text');
  assert.equal(s.width, 420);
  assert.equal(s.height, n.height, "its text's height, not the ratio's");
  // but one its page's rules give it is its box's (WPT's css-sizing
  // replaced-element-036)
  assert.equal((boxOf(doc, 'r') as unknown as { height: number }).height, 200);
});

test('a broken image is an icon’s box with no alt, its alt text where it has one, and nothing where its alt is empty', async () => {
  // WPT's img-empty-alt-replaced, and HTML 15.4.2: one that says what it
  // is draws it, one that says nothing is a broken image's icon, as
  // Chromium's 16 pixels, and `alt=""` represents nothing
  const { result, node } = await render(
    '<style>.w { width: 50px; height: auto }</style>' +
      '<p><img id="none" src="a.png"><img id="said" src="b.png" alt="a fox">' +
      '<img id="empty" src="c.png" alt="">' +
      '<img id="wide" class="w" src="d.png"><img id="sized" src="e.png" width="30" height="12">' +
      '<img id="late" src="late.png"><img id="lateSaid" src="late2.png" alt="late fox"></p>',
    400,
    {
      // the first five refused at once, as they are asked for; the last two
      // a moment later, after the boxes were built waiting for them
      onResource: (r: { url: string }) =>
        r.url.includes('late')
          ? new Promise((done) => setTimeout(() => done(null), 5))
          : null,
    },
  );
  void result;
  for (let i = 0; i < 40; i += 1) {
    await act(() => new Promise((done) => setTimeout(done, 10)));
    const late = boxOf(view(node), 'lateSaid') as unknown as { kind: string };
    if (late.kind !== 'replaced') break;
  }
  const doc = view(node);
  const size = (id: string): [number, number] => {
    const box = boxOf(doc, id) as unknown as {
      kind: string;
      width: number;
      height: number;
    };
    assert.equal(box.kind, 'replaced', `#${id} is replaced`);
    return [box.width, box.height];
  };
  // an inline box of its text, as `<b>` is
  const text = (id: string): string => {
    const box = boxOf(doc, id) as unknown as { kind: string };
    assert.equal(box.kind, 'inline', `#${id} is its alt text`);
    const rect = doc.elementRect(findById(doc.document, id) as never)!;
    assert.ok(rect.width > 0 && rect.height > 0, `#${id} takes room`);
    const all = (b: { text?: string; children: unknown[] }): string =>
      (b.text ?? '') +
      b.children
        .map((c) => all(c as { text?: string; children: unknown[] }))
        .join('');
    return all(box as unknown as { text?: string; children: unknown[] });
  };
  assert.deepStrictEqual(size('none'), [16, 16]);
  assert.equal(text('said'), 'a fox');
  assert.deepStrictEqual(size('empty'), [0, 0]);
  // a width of its own keeps the icon's proportions, and attributes their own
  assert.deepStrictEqual(size('wide'), [50, 50]);
  assert.deepStrictEqual(size('sized'), [30, 12]);
  // and one that fails once its box was built is built again so
  assert.deepStrictEqual(size('late'), [16, 16]);
  assert.equal(text('lateSaid'), 'late fox');
});

metric(
  'an image that scrolls its alt text shows it to its padding edge',
  async () => {
    // the user agent cuts a picture at its content box, and alternative text
    // is none: a scroll container of it is cut where a `<div>`'s is (WPT's
    // css-overflow/overflow-img-scroll-non-replaced)
    const text = 'WWWWWWWWWWWWWWWWWWWW';
    const page = (box: string) =>
      '<!doctype html><style>body{margin:0}.b{display:block;width:60px;' +
      'height:30px;padding:0 20px;overflow:hidden;font:20px/30px sans-serif}' +
      `</style>${box}`;
    const drawn: Uint8ClampedArray[] = [];
    for (const box of [
      `<img class="b" src="about:invalid" alt="${text}">`,
      `<div class="b">${text}</div>`,
    ]) {
      const { result } = await renderScrolled(page(box), 60, 200);
      const area = { x: 0, y: 0, width: 200, height: 40 };
      drawn.push(new Uint8ClampedArray(await pixelsIn(result.ctx, area)));
      result.unmount();
    }
    // some of it is in the padding, and nothing past it
    const inked = (from: number, to: number): number => {
      let n = 0;
      for (let y = 0; y < 30; y += 1) {
        for (let x = from; x < to; x += 1) {
          if (drawn[0][4 * (y * 200 + x)] < 128) n += 1;
        }
      }
      return n;
    };
    assert.ok(inked(82, 98) > 0, 'text in the end padding');
    assert.strictEqual(inked(101, 200), 0);
    assert.deepStrictEqual(drawn[0], drawn[1]);
  },
);

test('a broken image that renders its alt text is an inline box, which its width and height do not size', async () => {
  // HTML 15.4.2, and Chrome's sizes: WPT's css-multicol/multicol-on-broken-
  // image-alt-text, whose `columns` an inline box has none of
  const image = (id: string, style: string): string =>
    `<div style="width:400px"><img id="${id}" src="a.png" alt="ab cd" ` +
    `width="300" height="200" style="${style}"></div>`;
  const sizes = async (doctype: string, want: string[]): Promise<void> => {
    const { node } = await render(
      doctype +
        '<html><style>body{margin:0;font-size:20px;line-height:20px}' +
        '</style><body>' +
        image('plain', '') +
        image('columns', 'columns:5') +
        // but a block, and an inline-block, are sized as any is
        image('block', 'display:block') +
        image('atomic', 'display:inline-block') +
        image('auto', 'width:auto;height:auto'),
      500,
      { onResource: () => null },
    );
    const doc = view(node);
    const sized = (): string[] =>
      ['plain', 'columns', 'block', 'atomic', 'auto'].map((id) => {
        const el = findById(doc.document, id) as never as {
          parent: never;
        };
        const rect = doc.elementRect(el as never)!;
        const line = doc.elementRect(el.parent)!;
        return `${rect.width === 300 ? 300 : 'text'} ${line.height}`;
      });
    // once each image is known to be broken
    await waitFor(() => assert.deepStrictEqual(sized(), want));
  };
  await sizes('<!DOCTYPE html>', [
    'text 20',
    'text 20',
    '300 200',
    '300 200',
    'text 20',
  ]);
  // and in quirks mode one with both is a box of that size
  const old = '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 3.2//EN">';
  await sizes(old, ['300 200', '300 200', '300 200', '300 200', 'text 20']);
});

test('an image that names none is its alt text, and nothing where it says nothing', async () => {
  // WPT's blocked-by-csp, whose reference is `<img alt="PASS">`: with no
  // source its request is broken from the start (HTML 4.8.4.3.4)
  const { node } = await render(
    '<p><img id="said" alt="PASS"><img id="blank" src=" " alt="also">' +
      '<img id="none"></p>',
    400,
  );
  const doc = view(node);
  const said = boxOf(doc, 'said') as unknown as { kind: string };
  assert.equal(said.kind, 'inline', 'its alt text');
  assert.ok(doc.elementRect(findById(doc.document, 'said') as never)!.height);
  assert.equal(
    (boxOf(doc, 'blank') as unknown as { kind: string }).kind,
    'inline',
  );
  // one with no alt is the empty box it was, with no icon's room
  const none = boxOf(doc, 'none') as unknown as {
    width: number;
    height: number;
  };
  assert.deepStrictEqual([none.width, none.height], [0, 0]);
});

test('a choice that is declined is a declined image, and its src is not asked for in its place', async () => {
  const { asked, size } = await choosing(
    '<img id="a" srcset="gone.png 1x" src="small.png" width="30" height="12">',
    { 'small.png': SMALL },
  );
  assert.deepStrictEqual(asked, ['gone.png']);
  assert.deepStrictEqual(size('a'), [30, 12], 'framed at its attributes');
});

test('sizes and w descriptors: the image is as wide as sizes says, and a narrower window keeps the denser image it has', async () => {
  // 20w and 40w over a size of 100vw: at 40 CSS pixels the 40w is 1x; at
  // 20 the 20w is, but the 40w is in hand, and Chrome keeps it, at 2x —
  // Firefox asks for the 20w, and Safari asks nothing and keeps the 40w at
  // 1x, 40 pixels wide in a 20 pixel window
  const doc = await choosing(
    '<img id="a" srcset="small.png 20w, large.png 40w" sizes="100vw">',
    { 'small.png': SMALL, 'large.png': LARGE },
    { width: 40 },
  );
  assert.deepStrictEqual(doc.asked, ['large.png']);
  assert.deepStrictEqual(doc.size('a'), [40, 20]);
  await doc.resize(20);
  assert.deepStrictEqual(doc.asked, ['large.png'], 'nothing asked anew');
  assert.deepStrictEqual(doc.size('a'), [20, 10], 'the 40w at 2x');
  await doc.resize(30);
  assert.deepStrictEqual(doc.size('a'), [30, 15], 'at 4/3x');
  cleanup();
  // and a wider one asks for the denser image it now needs
  const widening = await choosing(
    '<img id="a" srcset="small.png 20w, large.png 40w" sizes="(max-width: 25px) 20px, 40px">',
    { 'small.png': SMALL, 'large.png': LARGE },
    { width: 20 },
  );
  assert.deepStrictEqual(widening.asked, ['small.png']);
  assert.deepStrictEqual(widening.size('a'), [20, 10]);
  await widening.resize(40);
  assert.deepStrictEqual(widening.asked, ['small.png', 'large.png']);
  assert.deepStrictEqual(widening.size('a'), [40, 20]);
});

test('a resize across a source’s media chooses again, and the image shown stays until the new one arrives', async () => {
  const doc = await choosing(
    '<picture><source media="(min-width: 300px)" srcset="large.png">' +
      '<img id="a" src="small.png"></picture>',
    { 'small.png': SMALL, 'large.png': LARGE },
    { width: 200, later: true },
  );
  assert.deepStrictEqual(doc.asked, ['small.png']);
  await doc.release();
  await waitFor(() => assert.deepStrictEqual(doc.size('a'), [20, 10]));
  await doc.resize(320);
  assert.deepStrictEqual(doc.asked, ['small.png', 'large.png']);
  // HTML's current request, beside the pending one: not a frame while the
  // new one is on its way
  assert.deepStrictEqual(doc.size('a'), [20, 10], 'the small one meanwhile');
  await doc.release();
  await waitFor(() => assert.deepStrictEqual(doc.size('a'), [40, 20]));
  // and back: both in hand, so nothing is asked for again
  await doc.resize(200);
  assert.deepStrictEqual(doc.size('a'), [20, 10]);
  assert.deepStrictEqual(doc.asked, ['small.png', 'large.png']);
});

test("a <picture>'s chosen source sizes its image with its width and height, in place of the image's own", async () => {
  // HTML's dimension attribute source: an art-directed picture reserves
  // another shape at each breakpoint, as Chrome, Firefox and Safari all
  // have it. The two images are written alike, and have two styles.
  const picture = (width: number, height: number) =>
    '<picture><source media="(min-width: 300px)" srcset="large.png" ' +
    `width="${width}" height="${height}">` +
    '<img src="small.png" width="30" height="30"></picture>';
  const doc = await choosing(picture(50, 10) + picture(60, 12), {
    'small.png': SMALL,
    'large.png': LARGE,
  });
  const sizes = () => {
    const root = (doc.el() as unknown as { _tree: { root: LaidBox } })._tree
      .root;
    const out: [number, number][] = [];
    const walk = (box: LaidBox): void => {
      if ((box.el as { name?: string } | null)?.name === 'img') {
        out.push([box.width, box.height]);
      }
      box.children.forEach(walk);
    };
    walk(root);
    return out;
  };
  assert.deepStrictEqual(sizes(), [
    [50, 10],
    [60, 12],
  ]);
  // a resize that takes the <img>'s own restyles it, with the boxes built
  // again around every other style
  await doc.resize(200);
  assert.deepStrictEqual(sizes(), [
    [30, 30],
    [30, 30],
  ]);
  await doc.resize(400);
  assert.deepStrictEqual(sizes(), [
    [50, 10],
    [60, 12],
  ]);
});

test("a source's width and height map as every browser maps them: one alone, one that is no length, one that sizes nothing", async () => {
  const img = (id: string, style = '') =>
    `<img id="${id}" src="small.png" width="30" height="30"${style}></picture>`;
  const { size } = await choosing(
    // a width alone: the height is the image's, at its ratio, and not the
    // <img>'s; and a height alone
    '<picture><source srcset="large.png" width="50">' +
      img('w') +
      '<picture><source srcset="large.png" height="10">' +
      img('h') +
      // one that is no length leaves the <img>'s, and so its ratio
      '<picture><source srcset="large.png" width="wide" height="10">' +
      img('x') +
      '<picture><source srcset="large.png" width="50%" height="10">' +
      img('p') +
      // a source with neither, one not chosen, and one after the <img>
      '<picture><source srcset="large.png">' +
      img('n') +
      '<picture><source type="image/x-none" srcset="large.png" width="50" height="10">' +
      img('t') +
      '<picture><img id="f" src="small.png" width="30" height="30">' +
      '<source srcset="large.png" width="50" height="10"></picture>' +
      // and an image that never comes takes the ratio the source gives
      '<picture><source srcset="gone.png" width="40" height="10">' +
      img('g', ' style="width:20px;height:auto"'),
    { 'small.png': SMALL, 'large.png': LARGE },
    { width: 400 },
  );
  assert.deepStrictEqual(size('w'), [50, 25]);
  assert.deepStrictEqual(size('h'), [20, 10]);
  assert.deepStrictEqual(size('x'), [30, 10]);
  assert.deepStrictEqual(size('p'), [200, 10], 'half the column');
  assert.deepStrictEqual(size('n'), [30, 30]);
  assert.deepStrictEqual(size('t'), [30, 30]);
  assert.deepStrictEqual(size('f'), [30, 30]);
  assert.deepStrictEqual(size('g'), [20, 5]);
});

/** WordPress 6.7's lazy image: `auto`, and the sizes for a browser without
 *  it, which is any image that is not lazy. */
const wordpress = (id: string, lazy = true) =>
  `<img id="${id}" ${lazy ? 'loading="lazy" ' : ''}width="40" height="20" ` +
  'sizes="auto, (max-width: 40px) 100vw, 40px" ' +
  'srcset="small.png 20w, large.png 40w" src="large.png" ' +
  'style="max-width:100%;height:auto">';

test('an image whose sizes is auto is chosen for the width it is laid out at, and nothing else is asked for', async () => {
  const images = { 'small.png': SMALL, 'large.png': LARGE };
  const lazy = await choosing(
    `<div style="width:20px">${wordpress('a')}</div>`,
    images,
  );
  assert.deepStrictEqual(lazy.asked, ['small.png'], 'the 20w for 20 pixels');
  assert.deepStrictEqual(lazy.size('a'), [20, 10]);
  cleanup();
  // 20 CSS pixels at 2x: the 40w
  const at2 = await choosing(
    `<div style="width:20px">${wordpress('a')}</div>`,
    images,
    { scale: 2 },
  );
  assert.deepStrictEqual(at2.asked, ['large.png']);
  assert.deepStrictEqual(at2.size('a'), [40, 20]);
  cleanup();
  // an image that is not lazy has no auto: its 40px, as Firefox and WebKit
  // have it, where Chrome 154 takes 100vw
  const eager = await choosing(
    `<div style="width:20px">${wordpress('a', false)}</div>`,
    images,
  );
  assert.deepStrictEqual(eager.asked, ['large.png']);
  assert.deepStrictEqual(eager.size('a'), [20, 10]);
});

test("auto: in a lazy image's sizes as written, a source's with none, at 2x and in no box at all", async () => {
  const set = 'srcset="small.png 20w, large.png 40w"';
  const images = { 'small.png': SMALL, 'large.png': LARGE };
  const { asked } = await choosing(
    // 15 pixels wide: the 20w, where auto is; the 40w, for 30px, where not
    `<img loading="lazy" sizes="auto, 30px" ${set} style="width:15px;height:5px">` +
      `<img sizes="auto, 30px" srcset="a.png 20w, b.png 40w" style="width:15px;height:5px">` +
      `<img loading="lazy" sizes=" auto, 30px" srcset="c.png 20w, d.png 40w" style="width:15px;height:5px">` +
      // a <source> with no sizes before a lazy image's auto is auto
      `<picture><source srcset="e.png 20w, f.png 40w">` +
      `<img loading="lazy" sizes="auto" src="g.png" style="width:15px;height:5px"></picture>` +
      // and an image with no box is passed over to the size after it
      `<img loading="lazy" sizes="auto, 30px" srcset="h.png 20w, i.png 40w" style="display:none">`,
    images,
  );
  // the images that are not auto as the boxes are built, and those that
  // are once they are laid out
  assert.deepStrictEqual(asked, [
    'b.png',
    'd.png',
    'small.png',
    'e.png',
    'i.png',
  ]);
  cleanup();
  // the width is in CSS pixels: 10 of them at 2x is the 20w
  const at2 = await choosing(
    `<img loading="lazy" sizes="auto" ${set} style="width:10px;height:5px">`,
    images,
    { scale: 2 },
  );
  assert.deepStrictEqual(at2.asked, ['small.png']);
});

test("an image whose sizes is auto is laid out as though it had none, over any rule of the page, so its width is no candidate's", async () => {
  // HTML's `contain: size !important` and `contain-intrinsic-size: 300px
  // 150px` for it: with no size of its own it is 300 by 150 whichever
  // candidate it holds, and a page cannot take that back
  const doc = await choosing(
    '<style>img{contain:none !important}</style>' +
      '<img id="a" loading="lazy" sizes="auto" srcset="small.png 20w, large.png 40w">' +
      '<img id="b" loading="lazy" sizes="auto" srcset="small.png 20w, large.png 40w" ' +
      'style="width:25px;height:15px;object-fit:none">' +
      // and in a flex row, whose item's height was the 40w's ratio's
      '<div style="display:flex;width:60px">' +
      '<img id="c" loading="lazy" sizes="auto" srcset="small.png 20w, large.png 40w" ' +
      'style="flex:1;min-width:0"></div>',
    { 'small.png': SMALL, 'large.png': LARGE },
  );
  assert.deepStrictEqual(doc.size('a'), [300, 150]);
  assert.deepStrictEqual(doc.size('b'), [25, 15]);
  assert.deepStrictEqual(doc.size('c'), [60, 150]);
  // what it holds is the 40w at 40/25x, 25 by 12.5: what `object-fit:
  // none` draws, built again for once it was picked
  const held = boxOf(doc.el(), 'b') as unknown as {
    intrinsic: { width: number; height: number };
  };
  assert.deepStrictEqual(
    [held.intrinsic.width, held.intrinsic.height],
    [25, 12.5],
  );
  assert.deepStrictEqual(doc.asked, ['large.png']);
});

test('an image whose sizes is auto is chosen again as its width moves, and picking settles', async () => {
  const doc = await choosing(
    '<img id="a" loading="lazy" sizes="auto" srcset="small.png 20w, large.png 40w" ' +
      'style="width:50%;height:10px">',
    { 'small.png': SMALL, 'large.png': LARGE },
    { width: 40 },
  );
  const el = doc.el() as unknown as {
    _chooseLaidOut(tree: unknown): boolean;
    _invalidate(stale: number): void;
  };
  const picked: boolean[] = [];
  const real = el._chooseLaidOut.bind(el);
  el._chooseLaidOut = (tree) => {
    const changed = real(tree);
    picked.push(changed);
    return changed;
  };
  assert.deepStrictEqual(doc.asked, ['small.png']);
  await doc.resize(80);
  assert.deepStrictEqual(doc.asked, ['small.png', 'large.png']);
  // what it draws changed once, for the boxes built again around it, and
  // that build's layout picked nothing anew
  assert.deepStrictEqual(picked, [true]);
  // a layout at the same width picks the same, and builds nothing
  el._invalidate(1);
  await act();
  assert.deepStrictEqual(picked, [true, false]);
  // and narrower again: the 40w in hand, at 2x, as for any width
  await doc.resize(40);
  assert.deepStrictEqual(doc.asked, ['small.png', 'large.png']);
  const box = boxOf(doc.el(), 'a') as unknown as {
    intrinsic: { width: number };
  };
  assert.strictEqual(box.intrinsic.width, 20);
});

metric(
  'an SVG draws its viewport: percentages, the fit of its viewBox, the clip and currentColor',
  async () => {
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}</style>' +
        // 100% of a 300 by 20 viewport
        '<svg height="20"><rect width="100%" height="100%" fill="#00ff00"/></svg>' +
        // a square viewBox in a 40 by 20 box: 20 by 20, in the middle
        '<svg viewBox="0 0 10 10" style="width:40px;height:20px">' +
        '<rect width="10" height="10" fill="#0000ff"/></svg>' +
        // a rect larger than its viewport is clipped to it
        '<svg width="10" height="10"><rect width="50" height="50" fill="#ff0000"/></svg>' +
        // currentColor is the colour the box inherits
        '<div style="color:#ff00ff"><svg width="10" height="10">' +
        '<rect width="10" height="10" fill="currentColor"/></svg></div>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 250, 10, '#00ff00', { message: '100% wide' });
    await expectPixel(ctx, 5, 30, '#ffffff', { message: 'beside the fit' });
    await expectPixel(ctx, 20, 30, '#0000ff', { message: 'the fitted square' });
    await expectPixel(ctx, 35, 30, '#ffffff', { message: 'beside the fit' });
    await expectPixel(ctx, 5, 45, '#ff0000', { message: 'inside the clip' });
    await expectPixel(ctx, 20, 45, '#ffffff', { message: 'outside the clip' });
    await expectPixel(ctx, 5, 55, '#ff00ff', { message: 'currentColor' });
  },
);

metric(
  'a gradient in user space has its percentages, and the ends it does not say, of the viewport',
  async () => {
    // SVG 2, 14.2.2: `x2` is 100% where nothing says, of the viewport for
    // `userSpaceOnUse`. `SvgView` reads one user unit, so all but the first
    // pixel of each shape was the last stop's colour (WPT's css-transforms/
    // gradientTransform/svg-gradientTransform-combination-001)
    const stops =
      '<stop offset="50%" stop-color="#00ff00"/>' +
      '<stop offset="50%" stop-color="#ff0000"/>';
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}</style>' +
        '<svg width="80" height="80"><defs>' +
        `<linearGradient id="a" gradientUnits="userSpaceOnUse">${stops}</linearGradient>` +
        '<linearGradient id="b" gradientUnits="userSpaceOnUse"' +
        ` gradientTransform="translate(20 0) translate(20 0)">${stops}</linearGradient>` +
        // a percentage its template says, in the units it says itself
        `<linearGradient id="c" x2="50%">${stops}</linearGradient>` +
        '<linearGradient id="d" gradientUnits="userSpaceOnUse" href="#c"/>' +
        `<radialGradient id="e" gradientUnits="userSpaceOnUse">${stops}</radialGradient>` +
        '</defs>' +
        '<rect fill="url(#a)" width="80" height="10"/>' +
        '<rect fill="url(#b)" y="10" width="80" height="10"/>' +
        '<rect fill="url(#d)" y="20" width="80" height="10"/>' +
        '<rect fill="url(#e)" y="30" width="80" height="20"/></svg>',
      {},
    );
    const ctx = result.ctx;
    const [green, red] = ['#00ff00', '#ff0000'];
    await expectPixel(ctx, 35, 5, green, { message: 'the first half' });
    await expectPixel(ctx, 45, 5, red, { message: 'and the second' });
    await expectPixel(ctx, 75, 15, green, { message: 'moved by half' });
    await expectPixel(ctx, 15, 25, green, { message: 'a quarter' });
    await expectPixel(ctx, 25, 25, red, { message: 'and past it' });
    // a circle of half the viewport's diagonal about its middle
    await expectPixel(ctx, 40, 40, green, { message: 'its middle' });
    await expectPixel(ctx, 55, 40, green, { message: 'in its half' });
    await expectPixel(ctx, 65, 40, red, { message: 'past its half' });
  },
);

metric(
  "a shape's transform attribute turns about its transform-origin, in its transform-box, and one that is no list of SVG's moves nothing",
  async () => {
    // CSS Transforms 1, 6 and SVG 2, 6.2: `SvgView` read no
    // `transform-origin`, and read the numbers out of `translate(10px
    // 10px)`, which all three browsers drop for its units — 97 of WPT's
    // css-transforms reftests on a drawing
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}' +
        '.box{transform-box:fill-box}</style>' +
        // a quarter turn about (10, 0): the 20 by 10 bar hangs below it
        '<svg width="40" height="30">' +
        '<rect width="20" height="10" fill="#00ff00" transform="rotate(90)"' +
        ' transform-origin="10 0"/></svg>' +
        // and about its own box's centre, a keyword alone
        '<svg width="40" height="30">' +
        '<rect class="box" x="10" y="10" width="20" height="10" fill="#0000ff"' +
        ' transform="rotate(90)translate(0,0)" transform-origin="center"/></svg>' +
        // a unit, and a rotate() of two numbers: both draw it where it is
        '<svg width="40" height="20">' +
        '<rect width="10" height="10" fill="#ff0000" transform="translate(10px 10px)"/>' +
        '<rect x="20" width="10" height="10" fill="#ff00ff" transform="rotate(90 20)"/></svg>' +
        // and an inline style's transform about its own box
        '<svg width="40" height="20">' +
        '<rect x="10" width="20" height="10" fill="#00ffff"' +
        ' style="transform:rotate(90deg);transform-box:fill-box;transform-origin:center"/></svg>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 5, 5, '#00ff00', {
      message: 'turned about (10, 0)',
    });
    await expectPixel(ctx, 15, 5, '#ffffff', { message: 'not where it was' });
    await expectPixel(ctx, 20, 30 + 7, '#0000ff', { message: 'its centre' });
    await expectPixel(ctx, 12, 30 + 15, '#ffffff', {
      message: 'its ends turned',
    });
    await expectPixel(ctx, 20, 30 + 22, '#0000ff', {
      message: 'down the turn',
    });
    await expectPixel(ctx, 5, 60 + 5, '#ff0000', { message: 'no unit' });
    await expectPixel(ctx, 25, 60 + 5, '#ff00ff', { message: 'two numbers' });
    await expectPixel(ctx, 20, 80 + 13, '#00ffff', { message: 'the style' });
    await expectPixel(ctx, 12, 80 + 5, '#ffffff', { message: 'turned' });
  },
);

metric(
  "a rule's transform that is no value leaves a shape its attribute's, and a stroke-box under a stroke that does not scale is the fill's",
  async () => {
    // CSS Transforms 1, 6 and 8. The invalid rule was kept, and left
    // `SvgView` to read the 90 out of `rotate(90,)`, which is no list of
    // SVG's (WPT's css-transforms svg-external-styles-014); and a stroke of
    // one width at any scale has no box in the shape's own user space
    // (csswg-drafts#9640, svgbox-stroke-box-003 and -004)
    const box = (which: string) =>
      '<svg width="60" height="60"><rect x="20" y="40" width="20" height="20"' +
      ' fill="#0000ff" stroke="#000000" stroke-width="8"' +
      ' vector-effect="non-scaling-stroke"' +
      ` style="transform-box:${which};transform:scale(.5) translateY(-100%)"` +
      '/></svg>';
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}' +
        '.no{transform:scale(nothing)}</style>' +
        '<svg width="60" height="20">' +
        '<rect class="no" width="10" height="10" fill="#00ff00" transform="rotate(90,)"/>' +
        '<rect class="no" width="10" height="10" fill="#ff0000" transform="translate(40)"/>' +
        '</svg>' +
        box('stroke-box') +
        box('border-box'),
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 5, 5, '#00ff00', { message: 'not turned away' });
    await expectPixel(ctx, 45, 5, '#ff0000', { message: "its attribute's" });
    // half its size from its fill's corner, and up by all of it: from
    // (20, 40) to (20, 30), 10 by 10
    for (const [top, which] of [
      [20, 'stroke-box'],
      [80, 'border-box'],
    ] as const) {
      await expectPixel(ctx, 25, top + 35, '#0000ff', { message: which });
      await expectPixel(ctx, 30, top + 35, '#000000', { message: 'stroked' });
      await expectPixel(ctx, 25, top + 47, '#ffffff', { message: 'moved up' });
    }
  },
);

metric(
  'a shape placed by the viewport its drawing makes is placed again as the drawing is laid out at another size, and an image by its own box as that changes',
  async () => {
    // What the rules make of a drawing's elements is kept by its box, and a
    // percentage in a transform was of the size the box had when it was
    // first painted (WPT's css-transforms/transform-percent-010 and
    // transform-box/fill-box-mutation-002)
    let handle: ReturnType<typeof useHtmlHandle> | null = null;
    const source =
      '<style>body{margin:0}svg{display:block}' +
      '#i{transform-box:fill-box;transform:translate(-50%,0)}</style>' +
      '<div id="c" style="width:200px;height:40px">' +
      '<svg width="100%" height="100%"><g style="transform:translate(50%,50%)">' +
      '<rect x="-10" y="-10" width="20" height="20" fill="#0000ff"/></g></svg>' +
      '</div>' +
      '<svg width="200" height="40"><image id="i" x="40" width="20" height="40"' +
      ' preserveAspectRatio="none" href="a.png"/></svg>';
    function Doc() {
      handle = useHtmlHandle();
      return h(Html, {
        source,
        partial: false,
        ref: handle.ref,
        'data-testname': 'doc',
        onResource: (r: { kind: string }) =>
          r.kind === 'image'
            ? { kind: 'image' as const, bytes: RED_PNG }
            : null,
      });
    }
    const result = await renderX11(
      h('box', { style: { width: 400, flexDirection: 'column' } }, h(Doc)),
      { width: 440, height: 200, fonts: FONTS! },
    );
    const el = view(screen.getByTestName('doc') as DrawnNode);
    await imagesIn(el);
    await expectPixel(result.ctx, 100, 20, '#0000ff', {
      message: 'its middle',
    });
    await expectPixel(result.ctx, 35, 60, '#ff0000', { message: 'half back' });
    const change = async (id: string, name: string, value: string) => {
      const target = findById(el.document, id)!;
      target.attribs[name] = value;
      await act(() =>
        handle!.refresh([{ type: 'attributes', target, attributeName: name }]),
      );
      await act();
    };
    await change('c', 'style', 'width:100px;height:40px');
    await waitForPixel(result.ctx, 50, 20, '#0000ff', { message: 'moved' });
    await expectPixel(result.ctx, 100, 20, '#ffffff', { message: 'and gone' });
    await change('i', 'width', '40');
    await waitForPixel(result.ctx, 55, 60, '#ff0000', { message: 'wider' });
    await expectPixel(result.ctx, 25, 60, '#ff0000', { message: 'half back' });
    await expectPixel(result.ctx, 65, 60, '#ffffff', { message: 'its end' });
  },
);

metric(
  'a shape on a motion path is placed by its anchor on the path in its user space, and turned the way the path goes',
  async () => {
    // CSS Motion Path 1, 4: a drawing's element read no offset-path, and
    // stayed where it was drawn (WPT's offset-anchor-transform-box-fill-box)
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}' +
        // its origin, a quarter of its box, the anchor; the path runs down,
        // so it turns a quarter about the anchor, which lands at (15, 5)
        '#a{transform-box:fill-box;transform-origin:25% 25%;' +
        'offset-path:path("M15,-5v20");offset-distance:50%}' +
        // an anchor of its own, and no turn
        '#b{transform-box:fill-box;offset-anchor:0 0;' +
        'offset-path:path("M5,5h10");offset-rotate:0deg}</style>' +
        '<svg width="40" height="40">' +
        '<rect id="a" x="30" y="20" width="20" height="20" fill="#00ff00"/></svg>' +
        '<svg width="40" height="40">' +
        '<rect id="b" x="30" y="20" width="10" height="10" fill="#0000ff"/></svg>',
      {},
    );
    const ctx = result.ctx;
    // turned about (15, 5): x from 0 to 20, y from 0 to 20
    await expectPixel(ctx, 2, 2, '#00ff00', { message: 'at the path' });
    await expectPixel(ctx, 18, 18, '#00ff00', { message: 'all of it' });
    await expectPixel(ctx, 35, 25, '#ffffff', { message: 'not where it was' });
    // its corner on the path's start: x from 5 to 15, y from 5 to 15
    await expectPixel(ctx, 7, 40 + 7, '#0000ff', { message: 'its corner' });
    await expectPixel(ctx, 3, 40 + 3, '#ffffff', { message: 'not before it' });
  },
);

metric(
  'a stroke that does not scale is as wide as it says where its shape is drawn, whatever the viewBox, a transform, a nested viewport or a <use> scales it by',
  async () => {
    // SVG 2, 13.6: a stroke of 10 was 40 in a viewBox drawn four times its
    // size (WPT's non-scaling-stroke-005 to -008)
    const line = (d: string, more = '') =>
      `<path d="${d}" fill="none" stroke="#0000ff" stroke-width="10" ${more}/>`;
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}' +
        '.n{vector-effect:non-scaling-stroke}</style>' +
        // four times its size, by an attribute
        '<svg width="40" height="40" viewBox="0 0 10 10">' +
        line('M0 5H10', 'vector-effect="non-scaling-stroke"') +
        '</svg>' +
        // eight times across and once down, by a rule, in a transform: a
        // line down is 10 across and one across 10 down
        '<svg width="80" height="40" viewBox="0 0 20 80" ' +
        'preserveAspectRatio="none"><g transform="scale(2 2)">' +
        line('M5 0V40', 'class="n"') +
        '</g></svg>' +
        // what a <use> draws, by the use's transform and not its own
        '<svg width="40" height="40"><defs><g id="u">' +
        line('M0 1H8', 'class="n"') +
        '</g></defs><use href="#u" transform="scale(5 20)"/></svg>' +
        // a stroke that scales is as it was
        '<svg width="40" height="40" viewBox="0 0 80 80">' +
        line('M0 40H80') +
        '</svg>',
      {},
    );
    const ctx = result.ctx;
    const inked = async (x: number, y: number, on: boolean, message: string) =>
      expectPixel(ctx, x, y, on ? '#0000ff' : '#ffffff', { message });
    await inked(20, 16, true, 'ten wide');
    await inked(20, 23, true, 'ten wide, below');
    await inked(20, 12, false, 'no wider');
    await inked(20, 28, false, 'no wider, below');
    await inked(36, 60, true, 'ten across');
    await inked(43, 60, true, 'ten across, after');
    await inked(32, 60, false, 'no wider across');
    await inked(48, 60, false, 'no wider across, after');
    await inked(20, 80 + 16, true, 'ten in a use');
    await inked(20, 80 + 12, false, 'no wider in a use');
    await inked(20, 120 + 18, true, 'one that scales');
    await inked(20, 120 + 15, false, 'which is half as wide');
  },
);

test('a stroke worked out not to scale says so no more, for a view that reads vector-effect itself', () => {
  // sidorares/ntk#608: `SvgView` divided the stroke again, and one of 2 at
  // four times its size came out half a pixel wide
  const drawn = (matrix: Matrix, attribs: Record<string, string>): string => {
    const made = nonScalingStroke(
      'path',
      'path',
      { d: 'M0 0H8', stroke: 'red', 'stroke-width': '2', ...attribs },
      [],
      matrix,
      [],
      (own) => [own, {}],
    );
    assert.ok(made, 'not worked out');
    return getOuterHTML(made);
  };
  const plain = { 'vector-effect': 'non-scaling-stroke' };
  const styled = { style: 'vector-effect: non-scaling-stroke' };
  for (const [what, matrix] of [
    ['evenly', [4, 0, 0, 4, 0, 0]],
    ['not at all', [1, 0, 0, 1, 3, 3]],
    ['one way more', [4, 0, 0, 1, 0, 0]],
  ] as [string, Matrix][]) {
    assert.doesNotMatch(drawn(matrix, plain), /non-scaling/, what);
    assert.match(drawn(matrix, styled), /;vector-effect:none/, what);
  }
  assert.match(drawn([4, 0, 0, 4, 0, 0], plain), /stroke-width:0\.5/);
});

metric(
  "a drawing's view-box is its <svg> as its style sizes it, a nested one's is of the viewport around it, and an image's CSS pixel is its box's under a zoom",
  async () => {
    // CSS Transforms 1, 4, and WPT's non-scaling-stroke-003 and -010: the
    // reference box of an <svg> a rule sizes was the 300 by 150 it has
    // without one, and an image's stroke was the unzoomed page's
    const image = svgBytes(
      `<svg ${SVG_NS} viewBox="0 0 10 10"><path d="M0 5H10" stroke="#0000ff"` +
        ' stroke-width="10" vector-effect="non-scaling-stroke"/></svg>',
    );
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg,img{display:block}' +
        '.s{width:40px;height:40px}' +
        '.t{transform-origin:center;transform:scale(.5)}</style>' +
        '<svg class="s"><rect class="t" width="40" height="40" fill="#00ff00"/></svg>' +
        // half of its viewport, 40 wide, about the middle of that
        '<svg class="s" width="80" style="width:80px"><svg width="50%">' +
        '<rect class="t" width="40" height="40" fill="#00ff00"/></svg></svg>' +
        '<img style="zoom:2;width:20px;height:20px" src="z.svg">',
      { 'z.svg': image },
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 12, 12, '#00ff00', { message: 'about the middle' });
    await expectPixel(ctx, 28, 28, '#00ff00', { message: 'half its size' });
    await expectPixel(ctx, 8, 8, '#ffffff', { message: 'and no more' });
    await expectPixel(ctx, 12, 52, '#00ff00', { message: 'in a nested one' });
    await expectPixel(ctx, 32, 68, '#ffffff', { message: 'of its own width' });
    await expectPixel(ctx, 20, 80 + 12, '#0000ff', { message: 'zoomed' });
    await expectPixel(ctx, 20, 80 + 28, '#0000ff', { message: 'twice over' });
    await expectPixel(ctx, 20, 80 + 7, '#ffffff', { message: 'and no wider' });
  },
);

metric(
  "a shape's translate, rotate and scale go before its transform, a view-box is its nearest viewport's, and a stroke-box takes in its stroke",
  async () => {
    // CSS Transforms 2, 6 and CSS Transforms 1, 4
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}' +
        '.vb{transform-box:view-box;transform:translate(50%)}' +
        '.sb{transform-box:stroke-box;transform-origin:0 0;rotate:90deg}</style>' +
        // moved 20 across and 5 down by `translate` alone
        '<svg width="40" height="20">' +
        '<rect width="10" height="10" fill="#ff0000" style="translate:20px 5px"/></svg>' +
        // half the width of the `<svg>` it is in, 20, and not the drawing's
        '<svg width="40" height="20"><svg width="20" height="20">' +
        '<rect class="vb" width="10" height="10" fill="#0000ff"/></svg></svg>' +
        // turned about its stroke's corner (8, 3), not its fill's (10, 5)
        '<svg width="40" height="20">' +
        '<rect class="sb" x="10" y="5" width="10" height="10" fill="#00ff00"' +
        ' stroke="#000000" stroke-width="4"/></svg>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 25, 10, '#ff0000', { message: 'translated' });
    await expectPixel(ctx, 5, 5, '#ffffff', { message: 'not at its start' });
    await expectPixel(ctx, 15, 25, '#0000ff', { message: 'half its viewport' });
    await expectPixel(ctx, 25, 25, '#ffffff', { message: "not the drawing's" });
    await expectPixel(ctx, 3, 50, '#00ff00', { message: 'turned' });
    await expectPixel(ctx, 9, 50, '#ffffff', {
      message: "the stroke's corner",
    });
  },
);

metric(
  "a drawing's element clipped to a basic shape is cut to it in its reference box",
  async () => {
    // CSS Masking 1, 5.1: `SvgView` cuts to a `<clipPath>` alone, and a
    // shape of CSS's own clipped nothing; the shape is laid down in the
    // element's stroke box, or the box it names
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}.i{clip-path:inset(5px) fill-box}</style>' +
        // a circle in a 20 by 20 rect: its corners are cut away
        '<svg width="40" height="20">' +
        '<rect width="20" height="20" fill="#00ff00" style="clip-path:circle()"/>' +
        // a rule's inset, in a rect that starts 20 across
        '<rect class="i" x="20" width="20" height="20" fill="#0000ff"/></svg>' +
        // and the attribute, a polygon of the left half
        '<svg width="40" height="20">' +
        '<rect width="40" height="20" fill="#ff0000" clip-path="polygon(0 0, 50% 0, 50% 100%, 0 100%)"/></svg>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 10, 10, '#00ff00', { message: 'the circle' });
    await expectPixel(ctx, 1, 1, '#ffffff', { message: 'its corner cut' });
    await expectPixel(ctx, 30, 10, '#0000ff', { message: 'inside the inset' });
    await expectPixel(ctx, 22, 2, '#ffffff', { message: 'the inset cut' });
    await expectPixel(ctx, 10, 30, '#ff0000', { message: 'the polygon' });
    await expectPixel(ctx, 30, 30, '#ffffff', { message: 'past it' });
  },
);

metric(
  "a clip-path attribute's bare numbers are lengths, as a presentation attribute's are",
  async (t) => {
    withForeignObjects(t);
    // SVG 2, 6.6: a presentation attribute takes a bare number where a
    // length goes, in user units, as Chromium's SVG attribute mode and
    // Gecko's unitless lengths do; read as CSS, `inset(0 50 0 0)` was no
    // value and clipped nothing (WPT clip-path-shape-foreignobject-non-zero-xy)
    const { result } = await render(
      '<style>body{margin:0;background:#fff}svg{display:block}</style>' +
        '<svg viewBox="25 50 200 100" width="200">' +
        '<rect x="25" y="50" width="100" height="100" fill="#ff0000"/>' +
        '<foreignObject x="25" y="50" width="150" height="100" ' +
        'clip-path="inset(0 50 0 0)">' +
        '<div style="width:100px;height:100px;background:#00ff00;' +
        'border-right:50px solid #ff0000"></div></foreignObject>' +
        // a shape's, and an <svg> box's own, in a drawing below it
        '</svg><svg width="80" height="20" clip-path="inset(0 20 0 0)">' +
        '<rect width="60" height="20" fill="#0000ff" ' +
        'clip-path="polygon(0 0, 40 0, 40 20, 0 20)"/>' +
        '<rect x="60" width="20" height="20" fill="#00ff00"/></svg>',
      300,
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 50, 50, '#00ff00', { message: 'the object' });
    await expectPixel(ctx, 120, 50, '#ffffff', { message: 'its right cut' });
    await expectPixel(ctx, 145, 50, '#ffffff', { message: 'its border cut' });
    await expectPixel(ctx, 10, 110, '#0000ff', { message: 'the polygon' });
    await expectPixel(ctx, 50, 110, '#ffffff', { message: 'past it' });
    await expectPixel(ctx, 70, 110, '#ffffff', { message: "the box's cut" });
    // `path()` is a string's, and keeps its numbers
    assert.strictEqual(
      svgAttributeLengths('inset(0 50 0 0 round 5 / 2)'),
      'inset(0 50px 0 0 round 5px / 2px)',
    );
    for (const kept of [
      'path("M 0 0 L 10 10")',
      'circle(calc(10) at 50% 5px)',
      'url(#a10)',
    ]) {
      assert.strictEqual(svgAttributeLengths(kept), kept);
    }
  },
);

metric(
  "a drawing's element masked by CSS is masked by its layers, in its boxes",
  async () => {
    // CSS Masking 1, 7: `SvgView` masks by a <mask> alone, and an element's
    // mask-image drew it whole. A gradient's layer is laid down in its fill
    // box, its tiles placed and repeated as a background's; a url(#id) is
    // the <mask> the mask property would be, by the type a mask-mode gives
    // it (WPT mask-position-8, mask-mode-e, mask-mode-to-mask-type-svg)
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}' +
        '.g{mask-image:linear-gradient(#000 50%,transparent 50%)}' +
        '.t{mask:linear-gradient(90deg,#000 50%,transparent 50%) 0 0/10px 10px}' +
        '.l{mask-image:linear-gradient(#ffffff,#ffffff);mask-mode:luminance}' +
        '.k{mask-image:linear-gradient(#000000,#000000);mask-mode:luminance}' +
        '.a{mask-image:url(#black);mask-mode:alpha}</style>' +
        '<svg width="120" height="20">' +
        '<rect class="g" width="20" height="20" fill="#00ff00"/>' +
        '<rect class="t" x="20" width="20" height="20" fill="#0000ff"/>' +
        '<rect class="l" x="40" width="20" height="20" fill="#ff0000"/>' +
        '<rect class="k" x="60" width="20" height="20" fill="#ff0000"/>' +
        '<rect class="a" x="80" width="20" height="20" fill="#ff00ff"/>' +
        '<rect x="100" width="20" height="20" fill="#ff00ff" ' +
        'style="mask-image:url(#black)"/>' +
        '<mask id="black"><rect width="200" height="20" fill="#000000"/>' +
        '</mask></svg>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 10, 5, '#00ff00', { message: "the gradient's top" });
    await expectPixel(ctx, 10, 15, '#ffffff', { message: 'its bottom, clear' });
    await expectPixel(ctx, 22, 5, '#0000ff', { message: 'a tile, sized' });
    await expectPixel(ctx, 27, 5, '#ffffff', { message: 'its clear half' });
    await expectPixel(ctx, 32, 15, '#0000ff', { message: 'repeated' });
    await expectPixel(ctx, 50, 10, '#ff0000', {
      message: 'white, by luminance',
    });
    await expectPixel(ctx, 70, 10, '#ffffff', {
      message: 'black, by luminance',
    });
    await expectPixel(ctx, 90, 10, '#ff00ff', {
      message: 'a <mask> of black, by the alpha the layer asks for',
    });
    await expectPixel(ctx, 110, 10, '#ffffff', {
      message: 'and by its own luminance, in a style',
    });
  },
);

metric(
  "a drawing's element masked by a fetched image is masked by its tiles",
  async () => {
    // CSS Masking 1, 7.2: an image layer of a drawing's element was a
    // transparent one, and the element drew nothing. Its tiles are the
    // document's to draw, at the image's own size, placed and repeated in
    // the fill box, which a rule may size (WPT mask-repeat-1-svg,
    // mask-repeat-2-svg, mask-position-1a-svg)
    const square = svgBytes(
      `<svg ${SVG_NS} width="10" height="10">` +
        '<rect width="10" height="10" fill="#0000ff"/></svg>',
    );
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}' +
        'rect{mask-image:url(square.svg)}' +
        '.n{mask-repeat:no-repeat}.p{mask-position:10px 0}' +
        '.c{width:30px;height:20px;mask-position:right top}</style>' +
        '<svg width="120" height="20">' +
        '<rect class="n" width="30" height="20" fill="#00ff00"/>' +
        '<rect x="30" width="30" height="20" fill="#00ff00"/>' +
        '<rect class="n p" x="60" width="30" height="20" fill="#00ff00"/>' +
        // a box a rule sizes, which its attributes do not
        '<rect class="n c" x="90" fill="#00ff00"/>' +
        '</svg>',
      { 'square.svg': square },
      100,
    );
    await act();
    await act();
    await act();
    const ctx = result.ctx;
    await expectPixel(ctx, 5, 5, '#00ff00', { message: 'the one tile' });
    await expectPixel(ctx, 15, 5, '#ffffff', { message: 'not repeated' });
    await expectPixel(ctx, 5, 15, '#ffffff', { message: 'nor down' });
    await expectPixel(ctx, 45, 15, '#00ff00', { message: 'repeated' });
    await expectPixel(ctx, 65, 5, '#ffffff', { message: 'before its place' });
    await expectPixel(ctx, 75, 5, '#00ff00', { message: 'placed' });
    await expectPixel(ctx, 95, 5, '#ffffff', { message: 'not at the left' });
    await expectPixel(ctx, 115, 5, '#00ff00', {
      message: 'at the right of the box a rule sizes',
    });
  },
);

metric(
  "a drawing's element's mask layers are combined as mask-composite says",
  async () => {
    // CSS Masking 1, 7.8: each layer with what those under it came to. They
    // were added together whatever it said (WPT's mask-composite-2d)
    const left = svgBytes(
      `<svg ${SVG_NS} width="30" height="10">` +
        '<rect width="20" height="10" fill="#0000ff"/></svg>',
    );
    const right = svgBytes(
      `<svg ${SVG_NS} width="30" height="10">` +
        '<rect x="10" width="20" height="10" fill="#0000ff"/></svg>',
    );
    const rects = (y: number, cls: string) =>
      ['add', 'subtract', 'intersect', 'exclude']
        .map(
          (op, i) =>
            `<rect class="${cls}" style="mask-composite:${op}" x="${i * 30}" ` +
            `y="${y}" width="30" height="10" fill="#00ff00"/>`,
        )
        .join('');
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}' +
        'rect{mask-image:url(left.svg),url(right.svg)}' +
        '.g{mask-image:linear-gradient(to right,#000 20px,transparent 20px),' +
        'linear-gradient(to right,transparent 10px,#000 10px)}' +
        '.none{mask-image:linear-gradient(#000,#000),none;' +
        'mask-composite:intersect}</style>' +
        `<svg width="120" height="30">${rects(0, 'i')}${rects(10, 'g')}` +
        '<rect class="none" y="20" width="30" height="10" fill="#00ff00"/>' +
        '</svg>',
      { 'left.svg': left, 'right.svg': right },
      130,
    );
    await act();
    await act();
    await act();
    const shown = {
      add: [true, true, true],
      subtract: [true, false, false],
      intersect: [false, true, false],
      exclude: [true, false, true],
    };
    for (const [row, of] of [
      [5, 'images'],
      [15, 'gradients'],
    ] as const) {
      for (const [i, [op, parts]] of Object.entries(shown).entries()) {
        for (const [k, there] of parts.entries()) {
          await expectPixel(
            result.ctx,
            i * 30 + k * 10 + 5,
            row,
            there ? '#00ff00' : '#ffffff',
            { message: `${op} of ${of}, part ${k}` },
          );
        }
      }
    }
    await expectPixel(result.ctx, 15, 25, '#ffffff', {
      message: 'nothing is in both a layer and none',
    });
  },
);

metric(
  "a drawing's element masked by an image that comes to nothing is drawn whole",
  async () => {
    // CSS Masking 1, 7.1: a layer whose image fails to load is ignored, and
    // a mask of that layer alone is none, as every engine draws it; the
    // element was masked by a transparent layer and drew nothing (WPT
    // bad-mask-image-svg-2, mask-image-svg-loading-error). Two such layers
    // mask it all (bad-mask-image-svg)
    const square = svgBytes(
      `<svg ${SVG_NS} width="10" height="10">` +
        '<rect width="10" height="10" fill="#0000ff"/></svg>',
    );
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}' +
        '.m{mask-image:url(missing.png)}.t{mask-image:url(bad.png)}' +
        '.b{mask:url(missing.png),url(square.svg) no-repeat}' +
        '.two{mask-image:url(missing.png),url(bad.png)}</style>' +
        '<svg width="120" height="20">' +
        '<rect class="m" width="30" height="20" fill="#00ff00"/>' +
        '<rect class="t" x="30" width="30" height="20" fill="#00ff00"/>' +
        '<rect class="b" x="60" width="30" height="20" fill="#00ff00"/>' +
        '<rect class="two" x="90" width="30" height="20" fill="#00ff00"/>' +
        '</svg>',
      // a file cut short, which decodes to nothing
      { 'square.svg': square, 'bad.png': new Uint8Array([0x50, 0x4e, 0x47]) },
      130,
    );
    await act();
    await act();
    await act();
    const ctx = result.ctx;
    await expectPixel(ctx, 25, 15, '#00ff00', { message: 'no image' });
    await expectPixel(ctx, 55, 15, '#00ff00', {
      message: 'an image cut short',
    });
    await expectPixel(ctx, 65, 5, '#00ff00', {
      message: 'the layer whose image came',
    });
    await expectPixel(ctx, 85, 15, '#ffffff', {
      message: 'and only it, beside the one that did not',
    });
    await expectPixel(ctx, 105, 10, '#ffffff', {
      message: 'two layers of nothing mask it all',
    });
  },
);

metric(
  "a drawing's <image> draws its picture, fitted as its preserveAspectRatio says",
  async () => {
    // SVG 2, 12.3: `SvgView` draws no `<image>`, and every one in a drawing
    // drew nothing. The copy stands an object for it, which the document
    // draws the picture into: fitted into its rectangle (12.3.2), an `auto`
    // length the picture's own (12.3.1), cut to the rectangle by a `slice`
    // (WPT's svg/embedded/image-*)
    const wide = solidPng(10, 5, [0, 0, 255]);
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}</style>' +
        '<svg width="120" height="20">' +
        '<image width="20" height="20" href="wide.png"/>' +
        '<image x="30" width="20" href="wide.png"/>' +
        '<image x="60" width="20" height="20" preserveAspectRatio="none"' +
        ' href="wide.png"/>' +
        '<image x="90" width="20" height="20"' +
        ' preserveAspectRatio="xMinYMin slice" xlink:href="wide.png"/>' +
        '</svg>',
      { 'wide.png': wide },
      130,
    );
    await act();
    await act();
    const ctx = result.ctx;
    await expectPixel(ctx, 10, 2, '#ffffff', { message: 'met: above' });
    await expectPixel(ctx, 10, 10, '#0000ff', { message: 'met: centred' });
    await expectPixel(ctx, 40, 5, '#0000ff', { message: 'auto height' });
    await expectPixel(ctx, 40, 15, '#ffffff', {
      message: "as tall as the picture's ratio makes it",
    });
    await expectPixel(ctx, 70, 18, '#0000ff', { message: 'stretched' });
    await expectPixel(ctx, 100, 18, '#0000ff', { message: 'sliced' });
    await expectPixel(ctx, 115, 10, '#ffffff', {
      message: 'and cut to its rectangle',
    });
  },
);

metric(
  "a drawing's <image> drawn larger than its picture is its colour to its edges, moved and scaled as much as not",
  async () => {
    // ntk blends an image it draws through a transform with nothing at its
    // edge, half of one of its pixels in: a picture a pixel wide was faded
    // nearly to its middle (WPT's transform-box/fill-box-mutation-002)
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}</style>' +
        '<svg width="100" height="40"><g transform="translate(10,0) scale(2)">' +
        '<image width="40" height="20" preserveAspectRatio="none" ' +
        'href="dot.png"/></g></svg>',
      { 'dot.png': solidPng(1, 1, [0, 0, 255]) },
      130,
    );
    await act();
    await act();
    const ctx = result.ctx;
    for (const [x, y] of [
      [11, 1],
      [50, 20],
      [88, 38],
    ]) {
      await expectPixel(ctx, x, y, '#0000ff', { message: `at ${x},${y}` });
    }
    await expectPixel(ctx, 91, 20, '#ffffff', { message: 'and no further' });
    await expectPixel(ctx, 8, 20, '#ffffff', { message: 'nor before' });
  },
);

metric(
  "a group's stroke-box is what it holds with their strokes, through their transforms",
  async () => {
    // SVG 2, 8.10: a container's stroke bounding box is the union of what
    // is in it, each grown by its stroke; the group's was its fill box, and
    // a circle of its stroke box was the fill box's, 20 across too small
    // (WPT clip-path-strokeBox-1c)
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}</style>' +
        '<svg width="100" height="100">' +
        '<g style="clip-path:circle(50%) stroke-box">' +
        '<rect x="0" y="20" width="40" height="40" fill="#0000ff" ' +
        'stroke="#0000ff" stroke-width="20" transform="translate(30,0)"/>' +
        '</g></svg>',
      {},
    );
    const ctx = result.ctx;
    // the stroke box is 20..80 across and 10..70 down: a circle of radius
    // 30 about (50, 40), where the fill box's was of radius 20
    await expectPixel(ctx, 50, 13, '#0000ff', {
      message: 'inside the stroke box circle, outside the fill box one',
    });
    await expectPixel(ctx, 22, 12, '#ffffff', { message: 'its corner cut' });
  },
);

metric(
  "a drawing's element clipped to a circle() or a rounded inset() is set as a <circle> or a rounded <rect> is",
  async () => {
    // The circle was handed to `SvgView` as chords of our own, a quarter of
    // a pixel from its own curve: 64 levels apart from a <circle> of the
    // same size (WPT clip-path-shape-circle-001, svg-clip-path-circle-offset);
    // a rounded inset's corners the same (clip-path-shape-inset-001)
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}</style>' +
        '<svg width="100" height="400">' +
        '<rect width="100" height="100" fill="#008000" style="clip-path:circle()"/>' +
        '<circle cx="50" cy="150" r="50" fill="#008000"/>' +
        '<rect y="200" width="100" height="100" fill="#008000" style="clip-path:inset(10% round 30%)"/>' +
        '<rect x="10" y="310" width="80" height="80" rx="30" fill="#008000"/></svg>',
      {},
    );
    await act();
    const at = (y: number) =>
      pixelsIn(result.ctx, { x: 0, y, width: 100, height: 100 });
    const apart = async (y: number) => {
      const [a, b] = [await at(y), await at(y + 100)];
      let most = 0;
      for (let i = 0; i < a.length; i++)
        most = Math.max(most, Math.abs(a[i] - b[i]));
      return most;
    };
    assert.strictEqual(await apart(0), 0, 'the circle');
    // a level, where the rect's corners are the context's roundRect
    const inset = await apart(200);
    assert.ok(inset <= 2, `the rounded inset: ${inset} apart`);
  },
);

metric(
  "a box is cut to its clipPath through the transform a script sets in the clipPath's style",
  async () => {
    // CSS Masking 1, 8.2: the `transform` property in the clipPath's
    // `style` is over its attribute, its presentation hint. Read from the
    // attribute alone, a unit square scaled to the box cut it to a pixel
    // (WPT's clip-path-transform-mutated-001)
    const { result } = await renderWithBytes(
      '<style>body{margin:0}div{width:40px;height:20px;background:#00ff00;' +
        'clip-path:url(#c)}</style><div></div>' +
        '<svg width="0" height="0"><clipPath id="c" transform="scale(5)"' +
        ' style="transform: scale(20, 20)">' +
        '<rect width="1" height="1"/></clipPath></svg>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 10, 10, '#00ff00', { message: 'inside the clip' });
    await expectPixel(ctx, 30, 10, '#ffffff', { message: 'cut past it' });
  },
);

metric(
  "an <svg>'s clip-path attribute cuts it, as its property does",
  async () => {
    // SVG 2, 6.6: `clip-path` is a presentation attribute, and `SvgView`
    // clips no drawing's root, which is the box's to cut (WPT
    // clip-path-on-svg-001, 002 and 004): the attribute drew the whole square
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}</style>' +
        '<svg width="40" height="40" clip-path="url(#c)">' +
        '<clipPath id="c"><rect x="10" y="10" width="20" height="20"/></clipPath>' +
        '<rect width="40" height="40" fill="#00ff00"/></svg>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 20, 20, '#00ff00', { message: 'inside the clip' });
    await expectPixel(ctx, 5, 5, '#ffffff', { message: 'cut outside it' });
  },
);

metric(
  "a drawing's url() into a data: SVG document names the element there",
  async () => {
    // CSS Masking 1, 5.1 and Filter Effects 1, 4: a reference may be into
    // another document, and one written out in the URL needs no fetch. The
    // copy brings the element in, since SvgView looks only in its tree, and
    // the circle and the flood were nothing (WPT's
    // clip-path-url-reference-data-uri-svg-element, svg-data-uri-filter-resource)
    const data = (svg: string) =>
      'data:image/svg+xml;base64,' +
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg">${svg}</svg>`,
      ).toString('base64');
    const clip = data(
      '<clipPath id="c" clipPathUnits="objectBoundingBox">' +
        '<rect width="0.5" height="1"/></clipPath>',
    );
    const flood = data(
      '<filter id="f"><feFlood flood-color="#0000ff"/></filter>',
    );
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}</style>' +
        '<svg width="40" height="20">' +
        `<rect width="40" height="20" fill="#00ff00" clip-path="url(${clip}#c)"/></svg>` +
        '<svg width="40" height="20">' +
        `<rect width="40" height="20" fill="#00ff00" filter="url(${flood}#f)"/></svg>`,
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 10, 10, '#00ff00', { message: 'inside the clip' });
    await expectPixel(ctx, 30, 10, '#ffffff', { message: 'cut past it' });
    await waitForPixel(ctx, 20, 30, '#0000ff', { message: 'flooded' });
  },
);

metric(
  "an SVG's currentcolor and none are paint keywords in any case",
  async () => {
    // CSS Values 4, 2.5: Apple's tab strips draw their arrows with
    // `fill="currentcolor"`, as CSS Color 4 writes the keyword, and drew
    // none, since ntk took it for a colour nobody knows (sidorares/ntk#554)
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}</style>' +
        '<div style="color:#ff00ff"><svg width="10" height="10">' +
        '<rect width="10" height="10" fill="currentcolor"/></svg></div>' +
        '<div style="color:#00ff00"><svg width="10" height="10">' +
        '<rect width="10" height="10" fill="CURRENTCOLOR"/></svg></div>' +
        '<svg width="10" height="10"><rect width="10" height="10" fill="NONE"/></svg>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 5, 5, '#ff00ff', { message: 'currentcolor' });
    await expectPixel(ctx, 5, 15, '#00ff00', { message: 'CURRENTCOLOR' });
    await expectPixel(ctx, 5, 25, '#ffffff', { message: 'NONE fills nothing' });
  },
);

metric(
  'an SVG geometry attribute that is a math function is of the viewport, as a percentage is',
  async () => {
    // SVG 2's geometry properties take a <length-percentage>, and a
    // presentation attribute is read as CSS: `width="calc(100% - 1px)"` is
    // the viewport's width less a pixel. SvgView reads no math function,
    // and a dashed border drawn as such a rect drew nothing.
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}</style>' +
        // x 10% + 2px of 300 is 32, and the width 300 less 64 is 236
        '<svg height="20" style="width:300px"><rect x="calc(10% + 2px)" ' +
        'width="calc(100% - 64px)" height="calc(50% + 0.25in)" ' +
        'fill="#00ff00"/></svg>' +
        // the least of the two, 40
        '<svg height="20" style="width:300px"><rect ' +
        'width="min(100%, 40px)" height="100%" fill="#0000ff"/></svg>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 31, 10, '#ffffff', { message: 'before 32' });
    await expectPixel(ctx, 33, 10, '#00ff00', { message: 'from 32' });
    await expectPixel(ctx, 267, 10, '#00ff00', { message: 'to 268' });
    await expectPixel(ctx, 269, 10, '#ffffff', { message: 'past 268' });
    // 50% of 20 and a quarter of an inch: past the viewport, and clipped
    await expectPixel(ctx, 100, 19, '#00ff00', { message: 'all the way down' });
    await expectPixel(ctx, 39, 30, '#0000ff', { message: 'min(), to 40' });
    await expectPixel(ctx, 41, 30, '#ffffff', { message: 'min(), past 40' });
  },
);

metric(
  "a stroke is dashed as its stroke-dasharray and stroke-dashoffset say, from an attribute or a document's rule",
  async () => {
    // ntk's SvgView dashes a stroke from 8.25.0 (sidorares/ntk#548); a rule
    // of the document's reaches a shape through the drawing's cascade
    // (`shapes.ts`), which carries the two as user units
    const line = (attrs = '') =>
      '<svg width="100" height="10"><line x1="0" y1="5" x2="100" y2="5" ' +
      `stroke="#000000" stroke-width="4" ${attrs}/></svg>`;
    const { result } = await renderWithBytes(
      '<style>body{margin:0} svg{display:block}' +
        '.d line{stroke-dasharray:10px,10px;stroke-dashoffset:5}' +
        '.e line{stroke-dasharray:4 -1}</style>' +
        line('stroke-dasharray="10 10"') +
        `<div class="d">${line()}</div>` +
        `<div class="e">${line()}</div>`,
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 5, 5, '#000000', { message: 'a dash' });
    await expectPixel(ctx, 15, 5, '#ffffff', { message: 'a gap' });
    await expectPixel(ctx, 25, 5, '#000000', { message: 'the next dash' });
    // 5 into the pattern: a dash to 5, a gap to 15, a dash to 25
    await expectPixel(ctx, 2, 15, '#000000', { message: 'offset, a dash' });
    await expectPixel(ctx, 10, 15, '#ffffff', { message: 'offset, a gap' });
    await expectPixel(ctx, 20, 15, '#000000', { message: 'offset, a dash' });
    // a negative length is an error, and the stroke is solid
    await expectPixel(ctx, 6, 25, '#000000', { message: 'solid' });
    await expectPixel(ctx, 50, 25, '#000000', { message: 'solid' });
  },
);

metric(
  "an inline drawing inherits its stroke's width and dashes from the document around it, its math worked out",
  async () => {
    // SVG 2, 13: `stroke-width`, `stroke-dasharray` and their kin inherit,
    // so a rule on a `<div>` reaches the lines of an `<svg>` in it — WPT's
    // zoom/stroke sets them so, its reference with `calc()` and a `var()`
    const line =
      '<svg width="100" height="20"><line x1="0" y1="10" x2="100" y2="10"/></svg>';
    const { result } = await renderWithBytes(
      '<style>body{margin:0} svg{display:block}' +
        '.d{--k:2;stroke:#000000;stroke-width:calc(5px * var(--k));stroke-dasharray:calc(5px * var(--k))}</style>' +
        `<div class="d">${line}${line.replace('<svg ', '<svg stroke-width="2" ')}</div>`,
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 5, 6, '#000000', { message: 'ten wide, a dash' });
    await expectPixel(ctx, 15, 10, '#ffffff', { message: 'a gap' });
    await expectPixel(ctx, 25, 14, '#000000', { message: 'the next dash' });
    // an attribute of the drawing's own is over what it inherits
    await expectPixel(ctx, 5, 30, '#000000', { message: 'its own width' });
    await expectPixel(ctx, 5, 26, '#ffffff', { message: 'two wide' });
  },
);

for (const scale of [1, 2]) {
  metric(
    `zoom draws an inline drawing as one four times its size, its lengths in every unit, its strokes and its text with it, at ${scale}x`,
    async () => {
      // WPT's zoom/svg.html: a drawing under two zooms of 2 is the drawing
      // four times the size with every number in it four times as large.
      // Its user unit is a CSS pixel, so a `2.5em` is of its font size, a
      // `5rem` of the root's and a `1vw` of the viewport, all unzoomed, and
      // a rule's stroke and font are in user units too. SvgView read the
      // three units as the number before them, and a rule's `font` was
      // none: the text was set in what it inherited, 80px here and 20 in
      // the reference
      const style = (k: number) =>
        `<style>:root{font-size:10px${k === 1 ? ';zoom:2' : ''}}` +
        'body{margin:0}svg{display:block;background:#ff0000}' +
        '.container{font-size:20px}' +
        (k === 1 ? '.child{zoom:2}' : '') +
        `line{stroke:#00ff00;stroke-width:${10 * k}px}` +
        `.e{stroke-width:${0.5 * k}em}` +
        `polygon,text{fill:#00ff00}text{font:${10 * k}px/1 sans-serif}</style>`;
      const test =
        style(1) +
        '<div class="container"><div class="child">' +
        '<svg width="100" height="100">' +
        '<rect width="10rem" height="100" fill="#0000ff"/>' +
        '<line y1="0" y2="0" x1="0" x2="50"/>' +
        '<line y1="10" y2="10" x1="0" x2="2.5em"/>' +
        '<line y1="20" y2="20" x1="0" x2="5rem"/>' +
        '<line y1="30" y2="30" x1="0" x2="50%"/>' +
        '<line y1="40" y2="40" x1="0" x2="1vw"/>' +
        '<line class="e" y1="55" y2="55" x1="60" x2="70"/>' +
        '<polygon points="0,60 50,60 50,70 0,70"/>' +
        '<text x="80" y="60">X</text></svg></div></div>';
      const reference =
        style(4) +
        '<div class="container"><svg width="400" height="400">' +
        '<rect width="400" height="400" fill="#0000ff"/>' +
        '<line y1="0" y2="0" x1="0" x2="200"/>' +
        '<line y1="40" y2="40" x1="0" x2="10em"/>' +
        '<line y1="80" y2="80" x1="0" x2="20rem"/>' +
        '<line y1="120" y2="120" x1="0" x2="50%"/>' +
        '<line y1="160" y2="160" x1="0" x2="4vw"/>' +
        '<line class="e" y1="220" y2="220" x1="240" x2="280"/>' +
        '<polygon points="0,240 200,240 200,280 0,280"/>' +
        '<text x="320" y="240">X</text></svg></div>';
      const area = { x: 0, y: 0, width: 400 * scale, height: 400 * scale };
      const drawn = async (source: string) => {
        const { result } = await renderWithBytes(source, {}, 400, scale);
        await act();
        const pixels = await pixelsIn(result.ctx, area);
        cleanup();
        return pixels;
      };
      const ours = await drawn(test);
      const theirs = await drawn(reference);
      const at = (px: Uint8ClampedArray, x: number, y: number): string => {
        const i = (y * scale * area.width + x * scale) * 4;
        return [px[i], px[i + 1], px[i + 2]]
          .map((c) => c.toString(16).padStart(2, '0'))
          .join('');
      };
      // what the reference draws is what CSS has it draw: an em of 20px,
      // a rem of 10 and a vw of 4, a stroke 40 wide, the text 40px tall
      assert.strictEqual(at(theirs, 190, 45), '00ff00', 'ten ems');
      assert.strictEqual(at(theirs, 210, 45), '0000ff', 'and no more');
      assert.strictEqual(at(theirs, 190, 85), '00ff00', 'twenty rems');
      assert.strictEqual(at(theirs, 14, 165), '00ff00', 'four vw');
      assert.strictEqual(at(theirs, 18, 165), '0000ff', 'of 400px');
      assert.strictEqual(at(theirs, 260, 202), '00ff00', 'two ems wide');
      let rows = 0;
      for (let y = 180; y < 260; y += 1) {
        for (let x = 300; x < 380; x += 1) {
          if (at(theirs, x, y) === '00ff00') {
            rows += 1;
            break;
          }
        }
      }
      assert.ok(rows > 24 && rows < 34, `an X 40px tall, not ${rows} rows`);
      // and the zoomed drawing is that, pixel for pixel
      assert.strictEqual(bytesApart(ours, theirs), 0, 'drawn as the reference');
    },
  );
}

metric(
  'a <use> draws an element from anywhere in the document, a symbol fitted to its viewport',
  async () => {
    // SVG 2, 5.5: a `<use>` refers to an element of the document, and a
    // `<symbol>` is drawn in a viewport of the use's, its `viewBox` fitted
    // to it. An icon sprite is a drawing that is not displayed, of symbols
    // every icon on the page is a `<use>` of: Docusaurus's external-link
    // arrow, GitHub's octicons. The drawing looked among its own elements
    // and found nothing, and a symbol of its own was drawn unfitted.
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}</style>' +
        '<svg style="display:none"><symbol id="half" viewBox="0 0 24 24">' +
        '<rect x="12" width="12" height="24" fill="currentColor"/></symbol>' +
        '<rect id="bar" width="30" height="10" fill="#0000ff"/></svg>' +
        // 24 units across 12 pixels: the right half, in the box's colour
        '<div style="color:#ff0000"><svg width="12" height="12">' +
        '<use href="#half"/></svg></div>' +
        // a symbol of the drawing's own, in the viewport the use gives it
        '<svg width="40" height="20"><symbol id="own" viewBox="0 0 2 2">' +
        '<rect width="1" height="2" fill="#00ff00"/></symbol>' +
        '<use xlink:href="#own" x="20" width="20" height="20"/></svg>' +
        // an element that is no symbol, moved by the use's `x`
        '<svg width="60" height="10"><use href="#bar" x="20"/></svg>' +
        // and one that refers to nothing draws nothing
        '<svg width="10" height="10"><use href="#none"/></svg>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 3, 6, '#ffffff', { message: 'the left half' });
    await expectPixel(ctx, 9, 6, '#ff0000', { message: 'the right, fitted' });
    await expectPixel(ctx, 10, 22, '#ffffff', { message: 'before its x' });
    await expectPixel(ctx, 25, 22, '#00ff00', { message: 'its left half' });
    await expectPixel(ctx, 35, 22, '#ffffff', { message: 'its right' });
    await expectPixel(ctx, 10, 37, '#ffffff', { message: 'moved by x' });
    await expectPixel(ctx, 35, 37, '#0000ff', { message: 'the other’s rect' });
    await expectPixel(ctx, 55, 37, '#ffffff', { message: 'and no wider' });
    await expectPixel(ctx, 5, 47, '#ffffff', { message: 'nothing found' });
  },
);

metric(
  "an SVG image's fragment shows the view it names: an svgView() or a <view>",
  async () => {
    // SVG 2, 16.1.3: `image.svg#svgView(viewBox(…);preserveAspectRatio(…);
    // transform(…))`, or the id of a `<view>`, puts its view in place of
    // the root's, and the image's natural ratio is of it. A sprite of four
    // quadrants was drawn whole whatever the fragment said
    const squares = svgBytes(
      `<svg ${SVG_NS} width="20" height="20" viewBox="0 0 20 20">` +
        '<rect width="10" height="10" fill="#ff0000"/>' +
        '<rect x="10" width="10" height="10" fill="#00aa00"/>' +
        '<rect y="10" width="10" height="10" fill="#0000ff"/>' +
        '<rect x="10" y="10" width="10" height="10" fill="#ffff00"/>' +
        '<view id="low" viewBox="0 10 10 10"/>' +
        '<view id="bad" viewBox="0 0 -1 10"/></svg>',
    );
    const views = {
      top: 'squares.svg#svgView(viewBox(10,0,10,10))',
      stretched:
        'squares.svg#svgView(preserveAspectRatio(none)%3BviewBox(10,10,10,10))',
      scaled: 'squares.svg#svgView(transform(scale(2)))',
      low: 'squares.svg#low',
      bad: 'squares.svg#bad',
    };
    const { result } = await renderWithBytes(
      '<style>body{margin:0} img{display:block;width:20px;height:20px}' +
        ' .wide{width:40px}</style>' +
        `<img src="${views.top}"><img class="wide" src="${views.stretched}">` +
        `<img src="${views.scaled}"><img src="${views.low}">` +
        `<img src="${views.bad}">`,
      Object.fromEntries(Object.values(views).map((v) => [v, squares])),
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 3, 3, '#00aa00', { message: 'a viewBox()' });
    await expectPixel(ctx, 16, 16, '#00aa00', { message: 'all of it' });
    await expectPixel(ctx, 3, 23, '#ffff00', { message: 'stretched' });
    await expectPixel(ctx, 36, 36, '#ffff00', { message: 'across' });
    await expectPixel(ctx, 16, 56, '#ff0000', { message: 'a transform()' });
    await expectPixel(ctx, 10, 70, '#0000ff', { message: 'a <view>' });
    await expectPixel(ctx, 3, 83, '#ff0000', { message: 'an invalid one' });
    await expectPixel(ctx, 16, 96, '#ffff00', { message: "is the root's" });
  },
);

metric(
  "an SVG image's spatial media fragment shows the region it names at the image's own size",
  async () => {
    // Media Fragments URI 1.0, 4.2.2 and SVG 2, 16.1.3:
    // `image.svg#xywh=x,y,w,h`, in whole pixels or with `percent:`, shows
    // that region as the root's `viewBox`, the image as large as it was; the last of several
    // wins, and a fragment with an svgView() in it is neither. A sprite's
    // quadrant was drawn as the whole sprite
    const squares = svgBytes(
      `<svg ${SVG_NS} width="20" height="20">` +
        '<rect width="10" height="10" fill="#ff0000"/>' +
        '<rect x="10" width="10" height="10" fill="#00aa00"/>' +
        '<rect y="10" width="10" height="10" fill="#0000ff"/>' +
        '<rect x="10" y="10" width="10" height="10" fill="#ffff00"/></svg>',
    );
    const urls = {
      pixels: 'squares.svg#xywh=10,0,10,10',
      percent: 'squares.svg#xywh=percent:50,50,50,50',
      last: 'squares.svg#xywh=0,0,10,10&xywh=0,10,10,10',
      clamped: 'squares.svg#xywh=10,10,30,30',
      mixed: 'squares.svg#svgView(viewBox(0,0,10,10))&xywh=10,10,10,10',
      fraction: 'squares.svg#xywh=10.5,10,10,10',
      over: 'squares.svg#xywh=percent:50,50,60,40',
      spaced: 'squares.svg#xywh=10,%2010,10,10',
      view: 'squares.svg#svgView( viewBox(10,10,10,10))',
      directive: 'squares.svg#xywh=10,10,10,10:~:text=a',
    };
    const { result, el } = await renderWithBytes(
      '<style>body{margin:0} img{display:block}</style>' +
        `<img id="p" src="${urls.pixels}"><img src="${urls.percent}">` +
        `<img src="${urls.last}"><img src="${urls.clamped}">` +
        `<img id="m" src="${urls.mixed}"><img src="${urls.fraction}">` +
        `<img src="${urls.over}"><img src="${urls.spaced}">` +
        `<img src="${urls.view}"><img src="${urls.directive}">`,
      Object.fromEntries(Object.values(urls).map((v) => [v, squares])),
    );
    const ctx = result.ctx;
    const p = boxOf(el, 'p');
    assert.deepStrictEqual([p.width, p.height], [20, 20], 'its natural size');
    await expectPixel(ctx, 5, 5, '#00aa00', { message: 'in pixels' });
    await expectPixel(ctx, 5, 30, '#ffff00', { message: 'in percent' });
    await expectPixel(ctx, 5, 50, '#0000ff', { message: 'the last wins' });
    await expectPixel(ctx, 5, 70, '#ffff00', { message: 'cut to the image' });
    const m = boxOf(el, 'm');
    assert.deepStrictEqual([m.width, m.height], [20, 20], 'no region');
    await expectPixel(ctx, 5, 85, '#ff0000', { message: 'with an svgView()' });
    await expectPixel(ctx, 5, 105, '#ff0000', { message: 'nor a fraction' });
    await expectPixel(ctx, 5, 125, '#ff0000', { message: 'nor past 100%' });
    await expectPixel(ctx, 5, 145, '#ff0000', { message: 'nor with a space' });
    await expectPixel(ctx, 5, 165, '#ff0000', { message: 'nor a view' });
    await expectPixel(ctx, 5, 185, '#ffff00', { message: 'less a directive' });
  },
);

metric(
  "a percentage in a stroke's dashes, its offset and its width is of the viewport's diagonal, in an attribute and a rule",
  async () => {
    // SVG 2, 13.5.6: each is a <length-percentage>, a percentage of the
    // viewport's normalized diagonal. `SvgView` reads none of them, and the
    // rules' cascade dropped a percentage it had no viewport to work out,
    // so a dash pattern of percentages drew a solid line
    const { result } = await renderWithBytes(
      '<style>body{margin:0} svg{display:block}' +
        ' .r{stroke-width:10%;stroke-dashoffset:-10%}</style>' +
        '<svg width="100" height="100" viewBox="0 0 100 100">' +
        // the diagonal of 100 by 100 is 100: dashes of 50 and gaps of 200
        '<line x1="0" y1="10" x2="100" y2="10" stroke="#00aa00"' +
        ' stroke-width="20" stroke-dasharray="50% 200"/>' +
        // a dash of 30 starting 10 in, 10 wide
        '<line class="r" x1="0" y1="60" x2="100" y2="60" stroke="#0000ff"' +
        ' stroke-dasharray="30 200"/></svg>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 25, 10, '#00aa00', { message: 'a dash of 50%' });
    await expectPixel(ctx, 75, 10, '#ffffff', { message: 'and then a gap' });
    await expectPixel(ctx, 5, 60, '#ffffff', { message: 'offset -10%' });
    await expectPixel(ctx, 25, 60, '#0000ff', { message: 'a dash of 30' });
    await expectPixel(ctx, 50, 60, '#ffffff', { message: 'that ends there' });
    await expectPixel(ctx, 25, 63, '#0000ff', { message: 'a width of 10%' });
    await expectPixel(ctx, 25, 68, '#ffffff', { message: 'and no more' });
  },
);

metric(
  "a <use>'s width and height size the viewport of the symbol or the <svg> it draws, and a percentage in it is of that",
  async () => {
    // SVG 2, 5.6.3: a symbol is drawn in a viewport its own `width` and
    // `height` size, or the `<use>`'s over them, 100% of the viewport the
    // `<use>` is in where neither says; and an `<svg>` a `<use>` draws
    // takes the `<use>`'s size over its own. What is in either is of that
    // viewport. The copy took a percentage as of the root's viewport, a
    // symbol of no `viewBox` had no viewport at all, and an `<svg>` kept
    // its own size whatever the `<use>` said.
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}</style>' +
        '<svg width="100" height="60"><defs>' +
        '<symbol id="s"><rect width="100%" height="100%" fill="#00aa00"/></symbol>' +
        '<symbol id="t" width="10" height="10"><rect width="100%" height="100%"' +
        ' fill="#0000ff"/></symbol>' +
        '<svg id="v" width="10" height="10"><rect width="100%" height="100%"' +
        ' fill="#ff0000"/></svg></defs>' +
        // the symbol is 100% of the nested viewport, and so is its rect
        '<svg width="10" height="10" overflow="visible">' +
        '<use href="#s"/><use href="#s" x="20" width="20" height="5"/></svg>' +
        // a symbol's own size, and the use's over it
        '<use href="#t" y="20"/><use href="#t" x="20" y="20" width="20"/>' +
        // an svg's own size, and the use's over it
        '<use href="#v" y="40"/><use href="#v" x="20" y="40" height="15"/></svg>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 5, 5, '#00aa00', {
      message: 'the symbol fills its viewport',
    });
    await expectPixel(ctx, 15, 5, '#ffffff', { message: 'and no more' });
    await expectPixel(ctx, 35, 2, '#00aa00', { message: "the use's width" });
    await expectPixel(ctx, 35, 7, '#ffffff', {
      message: "and the use's height",
    });
    await expectPixel(ctx, 5, 25, '#0000ff', {
      message: "the symbol's own size",
    });
    await expectPixel(ctx, 15, 25, '#ffffff', { message: 'and no more' });
    await expectPixel(ctx, 35, 25, '#0000ff', {
      message: "the use's width over it",
    });
    await expectPixel(ctx, 35, 35, '#ffffff', {
      message: "and the symbol's height",
    });
    await expectPixel(ctx, 5, 45, '#ff0000', { message: "the svg's own size" });
    await expectPixel(ctx, 5, 52, '#ffffff', { message: 'and no more' });
    await expectPixel(ctx, 25, 52, '#ff0000', {
      message: "the use's height over it",
    });
    await expectPixel(ctx, 35, 45, '#ffffff', {
      message: "and the svg's width",
    });
  },
);

metric(
  "an SVG image draws its own <image>s of data: URLs, an SVG's and a PNG's, and nothing of another kind",
  async () => {
    // SVG 2, 12.3: an SVG image's `<image>` shows its picture, and an
    // image's document loads only a `data:` URL, as every engine draws one.
    // It drew none, so WPT's image-embedding-nested-data-url came out red
    const inner =
      "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20'>" +
      "<rect width='20' height='20' fill='%2300aa00'/></svg>";
    const png = solidPng(20, 20, [0, 0, 255]);
    const pngUrl =
      'data:image/png;base64,' + Buffer.from(png).toString('base64');
    const outer =
      '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="20">' +
      '<rect width="80" height="20" fill="#ff0000"/>' +
      `<image width="20" height="20" href="${inner.replace(/'/g, '&apos;')}"/>` +
      `<image x="20" width="20" height="20" href="${pngUrl}"/>` +
      '<image x="40" width="20" height="20" href="other.png"/></svg>';
    const { result } = await renderWithBytes(
      '<style>body{margin:0}img{display:block}</style><img src="outer.svg">',
      {
        'outer.svg': new TextEncoder().encode(outer),
        [inner]: new TextEncoder().encode(
          decodeURIComponent(inner.slice(inner.indexOf(',') + 1)),
        ),
        [pngUrl]: png,
        'other.png': solidPng(20, 20, [0, 0, 255]),
      },
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 10, 10, '#00aa00', { message: 'the SVG it holds' });
    await expectPixel(ctx, 30, 10, '#0000ff', { message: 'the PNG it holds' });
    await expectPixel(ctx, 50, 10, '#ff0000', {
      message: 'nothing of a URL that is no data: one',
    });
  },
);

metric(
  'an SVG image draws the HTML its <foreignObject>s hold, styled by its own sheets, with the data: images in it',
  async (t) => {
    // a page that draws a part of itself on a canvas puts the part's markup
    // in such an image, and it drew nothing of it; WPT's
    // image-embedding-svg-nested-svg-in-foreignobject is one as well
    withForeignObjects(t);
    const png = solidPng(20, 20, [0, 0, 255]);
    const pngUrl =
      'data:image/png;base64,' + Buffer.from(png).toString('base64');
    const image =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">' +
      '<style>.a { background: #00aa00; height: 20px }</style>' +
      '<rect width="100" height="50" fill="#ff0000"/>' +
      '<foreignObject x="10" width="60" height="50">' +
      '<div xmlns="http://www.w3.org/1999/xhtml"><p style="margin:0" class="a"></p>' +
      `<img style="display:block" src="${pngUrl}"/><img src="other.png"/></div>` +
      '</foreignObject></svg>';
    const { result } = await renderWithBytes(
      '<style>body{margin:0}img{display:block} .a{background:#ff00ff}</style>' +
        '<img src="outer.svg"><img src="outer.svg" width="200" height="100">',
      {
        'outer.svg': new TextEncoder().encode(image),
        [pngUrl]: png,
        'other.png': solidPng(20, 20, [255, 255, 0]),
      },
    );
    const ctx = result.ctx;
    await waitForPixel(ctx, 40, 10, '#00aa00', { message: 'a box of its own' });
    await expectPixel(ctx, 20, 30, '#0000ff', { message: 'an image in it' });
    await expectPixel(ctx, 5, 10, '#ff0000', { message: 'before the object' });
    await expectPixel(ctx, 75, 10, '#ff0000', { message: 'after the object' });
    await expectPixel(ctx, 40, 45, '#ff0000', {
      message: 'nothing of a URL that is no data: one',
    });
    // and twice the size
    await expectPixel(ctx, 80, 70, '#00aa00');
    await expectPixel(ctx, 40, 110, '#0000ff');
    await expectPixel(ctx, 10, 70, '#ff0000');
  },
);

metric(
  "an SVG image's text is set in the faces its own sheets load, and in the font a rule gives its root",
  async () => {
    // an exported diagram carries its fonts in it as data: URLs; WPT's
    // text-font-face-load-image
    const bytes = readFileSync(FONTS!.monospace);
    const face =
      '@font-face { font-family: Own;' +
      ` src: url(data:font/ttf;base64,${bytes.toString('base64')}) }`;
    const drawing = (css: string) =>
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="40">' +
      `<style>${css}</style>` +
      '<text x="4" y="30">Willing</text></svg>';
    const drawn = async (source: string, files: Record<string, string>) => {
      const result = await renderX11(
        h(Html, {
          source: `<style>body { margin: 0 } img, svg { display: block }</style>${source}`,
          partial: false,
          'data-testname': 'doc',
          onResource: (r: { url: string; kind: string }) => {
            const data = /^data:font[^,]*,(.*)$/.exec(r.url);
            if (r.kind === 'font' && data) {
              // a task later, as a network answers
              return new Promise<ResourceResult>((go) =>
                setImmediate(go, {
                  kind: 'font',
                  bytes: new Uint8Array(Buffer.from(data[1], 'base64')),
                }),
              );
            }
            return r.kind === 'image' && files[r.url]
              ? {
                  kind: 'image' as const,
                  bytes: new TextEncoder().encode(files[r.url]),
                }
              : null;
          },
        }),
        { width: 220, height: 60, fonts: FONTS! },
      );
      const el = view(screen.getByTestName('doc') as DrawnNode);
      await imagesIn(el);
      await act(() => el.fontsSettled());
      await act();
      const pixels = await snapshot(result, el);
      await cleanup();
      return pixels;
    };
    const css = 'svg { font: 24px Own }';
    const image = await drawn('<img src="a.svg">', {
      'a.svg': drawing(face + css),
    });
    const inline = await drawn(drawing(face + css), {});
    assert.strictEqual(bytesApart(image, inline), 0, 'as in a page');
    const without = await drawn('<img src="a.svg">', { 'a.svg': drawing(css) });
    assert.ok(bytesApart(image, without) > 0, 'in its own face');
    const small = await drawn('<img src="a.svg">', { 'a.svg': drawing(face) });
    assert.ok(bytesApart(without, small) > 0, "at its root's size");
  },
);

metric(
  'a paint that names no paint server is its fallback, or none, and a url() names the element its decoded id is',
  async () => {
    // SVG 2, 13.2: `fill="url(#x) green"` is green where #x is no paint
    // server, and nothing where no fallback is given; and a fragment is
    // percent-decoded before the id is looked up (URL's fragment). `SvgView`
    // read neither, and drew nothing for both
    const { result } = await renderWithBytes(
      '<style>body{margin:0} svg{display:block}' +
        ' .s{fill:url(#none) #0000ff}</style>' +
        '<svg width="100" height="20">' +
        '<linearGradient id="g"><stop stop-color="#00aa00"/></linearGradient>' +
        '<rect width="20" height="20" fill="url(#missing) #00aa00"/>' +
        '<rect x="20" width="20" height="20" fill="url(#missing)"/>' +
        '<rect x="40" width="20" height="20" fill="url(#%67)"/>' +
        '<rect x="60" width="20" height="20" class="s"/>' +
        '<rect x="80" width="20" height="20" fill="#ff0000"' +
        ' style="fill: url(#%67)"/></svg>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 10, 10, '#00aa00', { message: 'its fallback' });
    await expectPixel(ctx, 30, 10, '#ffffff', { message: 'none' });
    await expectPixel(ctx, 50, 10, '#00aa00', { message: 'a decoded id' });
    await expectPixel(ctx, 70, 10, '#0000ff', { message: "a rule's fallback" });
    await expectPixel(ctx, 90, 10, '#00aa00', { message: "a style's id" });
  },
);

metric(
  "a shape's pathLength scales its dash pattern and its offset, in an attribute and a rule",
  async () => {
    // SVG 2, 9.4.3: `pathLength` says how long the author takes the outline
    // to be, and a dash pattern is laid along it in those units; 0 is a
    // factor of infinity, whose first dash is all of it. `SvgView` reads
    // nothing of it, so every dash was its length in user units
    const { result } = await renderWithBytes(
      '<style>body{margin:0} svg{display:block}' +
        ' .l{stroke-dasharray:1 1}</style>' +
        '<svg width="100" height="60">' +
        '<path d="M0 10 H100" pathLength="10" stroke-dasharray="2 8"' +
        ' stroke="#00aa00" stroke-width="10"/>' +
        '<line class="l" x1="0" y1="30" x2="100" y2="30" pathLength="4"' +
        ' stroke="#0000ff" stroke-width="10"/>' +
        '<path d="M0 50 H100" pathLength="0" stroke-dasharray="1 9"' +
        ' stroke="#00aa00" stroke-width="10"/></svg>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 10, 10, '#00aa00', { message: 'a dash of 2 in 10' });
    await expectPixel(ctx, 50, 10, '#ffffff', { message: 'and its gap' });
    await expectPixel(ctx, 10, 30, '#0000ff', {
      message: "a rule's, of 1 in 4",
    });
    await expectPixel(ctx, 35, 30, '#ffffff', { message: 'its gap' });
    await expectPixel(ctx, 60, 30, '#0000ff', { message: 'its next dash' });
    await expectPixel(ctx, 90, 50, '#00aa00', { message: 'a pathLength of 0' });
  },
);

test("a path's arcs are cut fine enough for a pathLength to lay its dashes where a circle's lie", () => {
  // WPT's pathlength-002: a `<path>` of two half circles beside a
  // `<circle>`, each `pathLength="4"`. Cut at 15°, the path came 1.8 user
  // units short of the circle's 2πr, and each dash it laid was that much
  // shorter by the last: the two drew apart
  const circle = 'm 220,240 a 100,100 0 0 1 -200,0 100,100 0 0 1 200,0 z';
  const whole = 2 * Math.PI * 100;
  assert.ok(whole - totalLength(pathLines(circle)) > 1, 'coarse, for a box');
  assert.ok(
    Math.abs(totalLength(pathLines(circle, 64)) - whole) < 0.001,
    'fine, for a length',
  );
});

test('a pathLength set on a shape that had none scales its dashes, where the change was taken for none', async () => {
  // WPT's pathlength-004b: a script gives a polygon a `pathLength` after
  // its first paint. The record says it had no value, and read back by its
  // name lowercased, `pathlength`, it had none still: a change that changed
  // nothing, which drew nothing again
  let handle: ReturnType<typeof useHtmlHandle> | null = null;
  const source =
    '<style>body{margin:0} svg{display:block}</style>' +
    '<svg width="100" height="20"><g style="fill:none;stroke:#0000ff;stroke-width:10px">' +
    '<polyline id="p" points="0,10, 100,10" style="stroke-dasharray:1"/></g></svg>';
  function Doc() {
    handle = useHtmlHandle();
    return h(Html, {
      source,
      partial: false,
      ref: handle.ref,
      'data-testname': 'doc',
    });
  }
  const result = await renderX11(
    h('box', { style: { width: 200, flexDirection: 'column' } }, h(Doc)),
    FONTS
      ? { width: 240, height: 100, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  if (!FONTS) return;
  const el = view(screen.getByTestName('doc') as DrawnNode);
  await act();
  const path = findById(el.document, 'p')!;
  path.attribs.pathLength = '4';
  await act(() =>
    handle!.refresh([
      {
        type: 'attributes',
        target: path,
        attributeName: 'pathLength',
        oldValue: null,
      },
    ]),
  );
  await act();
  const ctx = result.ctx;
  await expectPixel(ctx, 10, 10, '#0000ff', { message: 'a dash of 1 in 4' });
  await expectPixel(ctx, 30, 10, '#ffffff', { message: 'and its gap' });
  await expectPixel(ctx, 60, 10, '#0000ff', { message: 'its next dash' });
});

metric(
  "an ellipse's or a rectangle's radius that is auto, none or negative is its other one, and a style's geometry is drawn",
  async () => {
    // SVG 2, 10.3 and 10.4: `rx` and `ry` are `auto` initially, and a
    // negative one is an error, so `auto`, which is the other radius; with
    // both so an ellipse draws nothing and a rectangle's corners are square.
    // `SvgView` drew no ellipse missing a radius, read `auto` as no number,
    // and read no geometry property from a `style`
    const { result } = await renderWithBytes(
      '<style>body{margin:0} svg{display:block}</style>' +
        '<svg width="120" height="80">' +
        '<ellipse cx="20" cy="20" ry="15" fill="#00aa00"/>' +
        '<ellipse cx="60" cy="20" rx="auto" ry="15" fill="#00aa00"/>' +
        '<ellipse cx="100" cy="20" rx="-5" ry="15" fill="#00aa00"/>' +
        '<rect x="0" y="40" width="40" height="40" rx="-1" ry="20" fill="#0000ff"/>' +
        '<rect x="40" y="40" width="40" height="40" rx="-1" ry="-1" fill="#0000ff"/>' +
        '<rect x="80" y="40" width="40" height="40" style="rx: 20px" fill="#0000ff"/>' +
        '</svg>',
      {},
    );
    const ctx = result.ctx;
    for (const [x, what] of [
      [20, 'none'],
      [60, 'auto'],
      [100, 'negative'],
    ] as const) {
      await expectPixel(ctx, x - 12, 20, '#00aa00', {
        message: `${what}: as wide as tall`,
      });
      await expectPixel(ctx, x - 12, 9, '#ffffff', {
        message: `${what}: a circle`,
      });
    }
    await expectPixel(ctx, 2, 42, '#ffffff', { message: 'a corner of 20' });
    await expectPixel(ctx, 42, 42, '#0000ff', { message: 'a square corner' });
    await expectPixel(ctx, 82, 42, '#ffffff', { message: "a style's rx" });
    await expectPixel(ctx, 100, 60, '#0000ff', { message: 'and all of it' });
  },
);

metric(
  "a nested svg's width and height are its attributes, whatever a style or a rule says",
  async () => {
    // svgwg#1059: on an `<svg>` that is not the outermost one, `width` and
    // `height` are no properties, so a `style` or a rule that sets them
    // sizes nothing. Taken for geometry, each cut its circle to 50px
    const { result } = await renderWithBytes(
      '<style>body{margin:0} svg{display:block} .r{width:50px;height:50px}</style>' +
        '<svg width="200" height="100">' +
        '<svg style="width:50px;height:50px"><circle cx="50" cy="50" r="40" fill="#00aa00"/></svg>' +
        '<svg x="100" class="r"><circle cx="50" cy="50" r="40" fill="#00aa00"/></svg>' +
        '</svg>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 75, 50, '#00aa00', {
      message: "past the style's width",
    });
    await expectPixel(ctx, 50, 75, '#00aa00', {
      message: "past the style's height",
    });
    await expectPixel(ctx, 175, 50, '#00aa00', {
      message: "past the rule's width",
    });
    await expectPixel(ctx, 150, 75, '#00aa00', {
      message: "past the rule's height",
    });
  },
);

metric(
  'a drawing is cut to the clipPath its clip-path names, through a use in it as Illustrator writes one, in an image and inline',
  async () => {
    // CSS Zen Garden 215's arm in a circle: an Illustrator drawing whose
    // shapes are cut to a `<use>` of a circle (CSS Masking 1, 6). ntk drew
    // no clip path at all, and the arm reached out of its circle. Inline,
    // a rule that reaches into a drawing has it drawn from a copy, where a
    // `<use>` was a group, which a clipPath takes nothing from; and one in
    // a clipPath may name an element of another drawing, as a `<use>`
    // anywhere may.
    const arm = (id: string) =>
      `<defs><circle id="${id}c" cx="10" cy="10" r="8"/></defs>` +
      `<clipPath id="${id}k"><use xlink:href="#${id}c" overflow="visible"/></clipPath>` +
      `<rect width="20" height="20" fill="#ff0000" clip-path="url(#${id}k)"/>`;
    const XLINK = 'xmlns:xlink="http://www.w3.org/1999/xlink"';
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg,div{display:block} .ruled rect{stroke:none}' +
        ' .cut{clip-path:url(#ck)} .eo{clip-rule:evenodd}</style>' +
        // an SVG image, as 215's `::after` draws it
        '<div style="width:20px;height:20px;background:url(arm.svg)"></div>' +
        `<svg class="ruled" width="20" height="20" ${XLINK}>${arm('a')}</svg>` +
        '<svg style="display:none"><circle id="far" cx="10" cy="10" r="8"/></svg>' +
        '<svg width="20" height="20"><clipPath id="bk"><use href="#far"/></clipPath>' +
        '<rect width="20" height="20" fill="#ff0000" clip-path="url(#bk)"/></svg>' +
        // what the rules give a clip path and what is in one
        '<svg width="20" height="20"><clipPath id="ck">' +
        '<path class="eo" d="M2 2h16v16h-16zM6 6h8v8h-8z"/></clipPath>' +
        '<rect class="cut" width="20" height="20" fill="#ff0000"/></svg>',
      {
        'arm.svg': svgBytes(
          `<svg ${SVG_NS} ${XLINK} width="20" height="20">${arm('i')}</svg>`,
        ),
      },
    );
    const ctx = result.ctx;
    for (const [y, what] of [
      [0, 'an image'],
      [20, 'inline, with a rule that reaches it'],
      [40, 'its use naming the circle of another drawing'],
    ] as const) {
      await expectPixel(ctx, 10, y + 10, '#ff0000', {
        message: `${what}: inside the circle`,
      });
      await expectPixel(ctx, 2, y + 18, '#ffffff', {
        message: `${what}: a corner it leaves out`,
      });
    }
    await expectPixel(ctx, 4, 64, '#ff0000', { message: 'a ring' });
    await expectPixel(ctx, 10, 70, '#ffffff', { message: 'its hole, evenodd' });
    await expectPixel(ctx, 19, 79, '#ffffff', { message: 'outside it' });
  },
);

metric(
  'a <use> draws a symbol of an icon sprite of its own URL once it is in',
  async () => {
    // SVG 2, 5.6: an element of another document, as blog.google draws
    // every icon (`<use href="/static/icons.svg#arrow-forward">`), which
    // drew nothing at all. What the symbol names by a `url(#…)` is of the
    // sprite: its clip path inside it, and a gradient outside it
    const sprite = svgBytes(
      '<svg xmlns="http://www.w3.org/2000/svg">' +
        '<defs><linearGradient id="g"><stop offset="0" stop-color="#00ff00"/>' +
        '<stop offset="1" stop-color="#00ff00"/></linearGradient></defs>' +
        '<symbol id="red" viewBox="0 0 2 2"><g clip-path="url(#k)">' +
        '<rect width="2" height="2" fill="currentColor"/></g>' +
        '<defs><clipPath id="k"><rect width="1" height="2"/></clipPath></defs>' +
        '</symbol>' +
        '<symbol id="green" viewBox="0 0 2 2">' +
        '<rect width="2" height="2" fill="url(#g)"/></symbol></svg>',
    );
    const { result } = await renderWithBytes(
      '<style>body{margin:0;color:#ff0000}svg{display:block}</style>' +
        '<svg width="20" height="20"><use href="icons.svg#green"/></svg>' +
        '<svg width="20" height="20"><use href="icons.svg#red"/></svg>' +
        '<svg width="20" height="20"><use href="icons.svg#none"/></svg>',
      { 'icons.svg': sprite },
    );
    // the sprite is asked for by the paint, and lands after it
    await act(() => new Promise((ok) => setTimeout(ok, 20)));
    await act();
    const ctx = result.ctx;
    await expectPixel(ctx, 10, 10, '#00ff00', {
      message: "the sprite's gradient",
    });
    await expectPixel(ctx, 5, 30, '#ff0000', { message: 'currentColor' });
    await expectPixel(ctx, 15, 30, '#ffffff', { message: 'clipped away' });
    await expectPixel(ctx, 10, 50, '#ffffff', { message: 'no such symbol' });
  },
);

metric(
  "a document nobody gave an address owns the relative URLs it wrote, and none its <base> makes another site's",
  async () => {
    const other = 'https://other.test/';
    const drawing = svgBytes(
      '<svg xmlns="http://www.w3.org/2000/svg"><symbol id="s" viewBox="0 0 2 2">' +
        '<rect width="2" height="2" fill="#00ff00"/></symbol></svg>',
    );
    const page =
      '<style>body{margin:0}svg{display:block}</style>' +
      '<svg width="20" height="20"><use href="icons.svg#s"/></svg>';
    for (const [base, drawn] of [
      ['', '#00ff00'],
      [`<base href="${other}">`, '#ffffff'],
    ]) {
      const { result } = await renderWithBytes(base + page, {
        'icons.svg': drawing,
        [`${other}icons.svg`]: drawing,
      });
      await act(() => new Promise((ok) => setTimeout(ok, 20)));
      await act();
      await expectPixel(result.ctx, 10, 10, drawn, { message: base });
      await cleanup();
    }
  },
);

test("an image a <base> makes another site's is turned by its EXIF whatever image-orientation says, in a document with no address", async (t) => {
  // CSS Images 3, 5.3: `none` would tell a page how the file stores it
  const other = 'https://other.test/';
  const turned = pixelsPng(2, 3, () => [1, 2, 3]);
  t.mock.method(imageDecoder, 'decode', () => ntk.decodeImageBytes(turned));
  const img = '<img id="i" src="6.jpg" style="image-orientation:none">';
  const images = { '6.jpg': exifJpeg(6), [`${other}6.jpg`]: exifJpeg(6) };
  const own = await choosing(img, images);
  assert.deepStrictEqual(own.size('i'), [3, 2]);
  await cleanup();
  const refused = await choosing(`<base href="${other}">${img}`, images);
  assert.deepStrictEqual(refused.size('i'), [2, 3]);
});

metric(
  'a <use> finds its element by a percent-encoded id, and with no fragment draws a document whole',
  async () => {
    // WPT's svg/struct/reftests/use-encoding and
    // use-external-svg-resource-no-fragment-id: the id was looked for as it
    // is written in the URL, and a URL with no fragment named nothing
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}</style>' +
        '<svg width="20" height="20"><defs><rect id="a b" width="20" height="20" fill="#00ff00"/></defs>' +
        '<use href="#a%20b"/></svg>' +
        '<svg width="20" height="20"><use href="whole.svg"/></svg>',
      {
        'whole.svg': svgBytes(
          '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="20" fill="#0000ff"/></svg>',
        ),
      },
    );
    await act(() => new Promise((ok) => setTimeout(ok, 20)));
    await act();
    const ctx = result.ctx;
    await expectPixel(ctx, 10, 10, '#00ff00', { message: 'an encoded id' });
    await expectPixel(ctx, 5, 30, '#0000ff', { message: 'a whole document' });
    await expectPixel(ctx, 15, 30, '#ffffff', { message: 'beside it' });
  },
);

metric(
  'an SVG image of a fraction of a pixel is fitted at the size it is laid out at, and one a hair under a pixel is that pixel',
  async () => {
    // WPT's svg/as-image/sprite-sheet-fractional-size and svg/embedded/
    // image-embedding-svg-with-near-integral-width
    const svg = 'xmlns="http://www.w3.org/2000/svg"';
    const { result } = await renderWithBytes(
      '<style>body{margin:0}img{display:block}</style>' +
        '<img src="sheet.svg" style="width:412px;height:10.3px">' +
        '<img src="near.svg" style="position:absolute;left:7.5px;top:20px">',
      {
        'sheet.svg': svgBytes(
          `<svg ${svg} width="400" height="10" viewBox="0 0 400 10"><rect width="400" height="10" fill="#00ff00"/></svg>`,
        ),
        'near.svg': svgBytes(
          `<svg ${svg} width="19.99999" height="10"><rect width="100%" height="10" fill="#0000ff"/></svg>`,
        ),
      },
    );
    await expectPixel(result.ctx, 1, 5, '#00ff00', { message: 'to its edge' });
    // 7.5 to 27.5, each edge to the pixel after it
    await expectPixel(result.ctx, 27, 25, '#0000ff', { message: 'a whole 20' });
  },
);

metric(
  "a sprite's <use> of another document is of that one's address, and a document with no <svg> of its own holds a symbol",
  async () => {
    // SVG 2, 5.6; WPT's use-external-resource-nested-symbol, and
    // -no-svg-root: a sprite that names another drew nothing of it, and a
    // file whose root is no `<svg>` was no document at all
    const svg = 'xmlns="http://www.w3.org/2000/svg"';
    const outer = svgBytes(
      `<svg ${svg}><symbol id="s"><use href="more.svg#r"/></symbol></svg>`,
    );
    const inner = svgBytes(
      `<svg ${svg}><rect id="r" width="20" height="20" fill="#00ff00"/></svg>`,
    );
    const bare = svgBytes(
      `<pack><symbol id="s" ${svg}><rect width="20" height="20" fill="#0000ff"/></symbol></pack>`,
    );
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg,img{display:block}</style>' +
        '<svg width="20" height="20"><use href="kit/icons.svg#s"/></svg>' +
        '<svg width="20" height="20"><use href="bare.xml#s"/></svg>',
      {
        'kit/icons.svg': outer,
        'kit/more.svg': inner,
        'bare.xml': bare,
      },
    );
    // each is asked for by a paint, and lands after it
    for (let i = 0; i < 3; i += 1) {
      await act(() => new Promise((ok) => setTimeout(ok, 20)));
      await act();
    }
    await expectPixel(result.ctx, 10, 10, '#00ff00', { message: 'nested' });
    await expectPixel(result.ctx, 10, 30, '#0000ff', { message: 'no <svg>' });
  },
);

metric(
  "a <use> draws nothing of another origin's sprite, nor of one its own origin redirected to another, beside its own",
  async () => {
    // browsers draw a `<use>` of another document only from the page's
    // origin, or with CORS, by where its response landed: another origin's
    // names nothing, as an id the page's own document lacks does
    const sprite = svgBytes(
      '<svg xmlns="http://www.w3.org/2000/svg">' +
        '<symbol id="s" viewBox="0 0 2 2">' +
        '<rect width="2" height="2" fill="#00ff00"/></symbol></svg>',
    );
    const OWN = 'https://app.test/';
    const OTHER = 'https://other.test/';
    const answers: Record<string, { url: string; redirects?: string[] }> = {
      [`${OWN}icons.svg`]: { url: `${OWN}icons.svg` },
      [`${OTHER}icons.svg`]: { url: `${OTHER}icons.svg` },
      // asked for at the page's origin, and answered from another's
      [`${OWN}away.svg`]: {
        url: `${OTHER}icons.svg`,
        redirects: [`${OWN}away.svg`],
      },
    };
    const icon = (url: string): string =>
      '<svg width="20" height="20"><rect width="20" height="20" fill="#ff0000"/>' +
      `<use href="${url}#s"/></svg>`;
    const result = await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0}svg{display:block}</style>' +
            icon('icons.svg') +
            icon(`${OTHER}icons.svg`) +
            icon('away.svg'),
          baseUrl: OWN,
          partial: false,
          onResource: (r: { url: string; kind: string }) => {
            const answer = answers[r.url];
            return r.kind === 'image' && answer
              ? { kind: 'image' as const, bytes: sprite, ...answer }
              : null;
          },
        }),
      ),
      { width: 440, height: 400, fonts: FONTS ?? undefined },
    );
    // the sprites are asked for by the paint, and land after it
    await act(() => new Promise((ok) => setTimeout(ok, 20)));
    await act();
    const ctx = result.ctx;
    await expectPixel(ctx, 10, 10, '#00ff00', { message: 'its own sprite' });
    await expectPixel(ctx, 10, 30, '#ff0000', {
      message: "another origin's sprite drew",
    });
    await expectPixel(ctx, 10, 50, '#ff0000', {
      message: "a redirect to another origin's sprite drew",
    });
  },
);

metric(
  'a shape fills and clips with what a url() names in another document, once it is in',
  async () => {
    // CSS Masking 1, 5.1 and SVG 2, 13.3: a paint server or a clip path may
    // be in another document, which is asked for as a `<use>`'s sprite is
    // (WPT's referrer-policy/css-integration/svg asks for each), from an
    // attribute, a `style` and a rule alike
    const paints = svgBytes(
      '<svg xmlns="http://www.w3.org/2000/svg"><defs>' +
        '<linearGradient id="g"><stop offset="0" stop-color="#00ff00"/>' +
        '<stop offset="1" stop-color="#00ff00"/></linearGradient>' +
        '<clipPath id="k"><rect width="10" height="20"/></clipPath>' +
        '</defs></svg>',
    );
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}' +
        '.ruled{fill:url(paints.svg#g)}</style>' +
        '<svg width="20" height="20"><rect width="20" height="20" fill="url(paints.svg#g)"/></svg>' +
        '<svg width="20" height="20"><rect width="20" height="20" style="fill:url(paints.svg#g)"/></svg>' +
        '<svg width="20" height="20"><rect class="ruled" width="20" height="20"/></svg>' +
        '<svg width="20" height="20"><rect width="20" height="20" fill="#ff0000" clip-path="url(paints.svg#k)"/></svg>',
      { 'paints.svg': paints },
    );
    // the document is asked for by the paint, and lands after it
    await act(() => new Promise((ok) => setTimeout(ok, 20)));
    await act();
    const ctx = result.ctx;
    await expectPixel(ctx, 10, 10, '#00ff00', { message: 'an attribute' });
    await expectPixel(ctx, 10, 30, '#00ff00', { message: 'a style' });
    await expectPixel(ctx, 10, 50, '#00ff00', { message: 'a rule' });
    await expectPixel(ctx, 5, 70, '#ff0000', { message: 'inside the clip' });
    await expectPixel(ctx, 15, 70, '#ffffff', { message: 'clipped away' });
  },
);

metric(
  "a paint server, a clip and a mask of another origin's document draw nothing, nor one its own origin redirected to another, beside its own",
  async () => {
    // browsers load an SVG resource document a url() names only from the
    // page's origin or with CORS, by where its response landed: another
    // origin's names nothing, as a reference to an id the page's own
    // document does not have names nothing
    const paints = svgBytes(
      '<svg xmlns="http://www.w3.org/2000/svg"><defs>' +
        '<linearGradient id="g"><stop offset="0" stop-color="#00ff00"/>' +
        '<stop offset="1" stop-color="#00ff00"/></linearGradient>' +
        '<clipPath id="k"><rect width="10" height="20"/></clipPath>' +
        '<mask id="m"><rect width="10" height="20" fill="#ffffff"/></mask>' +
        '</defs></svg>',
    );
    const OWN = 'https://app.test/';
    const OTHER = 'https://other.test/';
    const answers: Record<string, { url: string; redirects?: string[] }> = {
      [`${OWN}paints.svg`]: { url: `${OWN}paints.svg` },
      [`${OTHER}paints.svg`]: { url: `${OTHER}paints.svg` },
      // asked for at the page's origin, and answered from another's
      [`${OWN}away.svg`]: {
        url: `${OTHER}paints.svg`,
        redirects: [`${OWN}away.svg`],
      },
    };
    // a column of a fill, a clip and a mask, each over red where it names
    // something and draws nothing over it
    const column = (url: string): string =>
      '<div><svg width="20" height="20"><rect width="20" height="20" fill="#ff0000"/>' +
      `<rect width="20" height="20" fill="url(${url}#g)"/></svg>` +
      `<svg width="20" height="20"><rect width="20" height="20" fill="#0000ff" clip-path="url(${url}#k)"/></svg>` +
      `<svg width="20" height="20"><rect width="20" height="20" fill="#0000ff" mask="url(${url}#m)"/></svg></div>`;
    const result = await renderX11(
      h(
        'box',
        { style: { width: 400, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0}svg{display:block}</style>' +
            '<div style="display:flex">' +
            column('paints.svg') +
            column(`${OTHER}paints.svg`) +
            column('away.svg') +
            // what names an id the page's own document does not have
            column('') +
            '</div>',
          baseUrl: OWN,
          partial: false,
          onResource: (r: { url: string; kind: string }) => {
            const answer = answers[r.url];
            return r.kind === 'image' && answer
              ? { kind: 'image' as const, bytes: paints, ...answer }
              : null;
          },
        }),
      ),
      { width: 440, height: 400, fonts: FONTS ?? undefined },
    );
    // the documents are asked for by the paint, and land after it
    await act(() => new Promise((ok) => setTimeout(ok, 20)));
    await act();
    const ctx = result.ctx;
    // its own origin's: the gradient covers the red, the clip and the mask
    // keep the left half
    await expectPixel(ctx, 10, 10, '#00ff00', { message: 'its own paint' });
    await expectPixel(ctx, 5, 30, '#0000ff', { message: 'its own clip' });
    await expectPixel(ctx, 15, 30, '#ffffff', { message: 'its own clip cut' });
    await expectPixel(ctx, 5, 50, '#0000ff', { message: 'its own mask' });
    await expectPixel(ctx, 15, 50, '#ffffff', { message: 'its own mask hid' });
    // the others are as the column of references to nothing, at x 60
    const nothing = await pixelsIn(ctx, { x: 60, y: 0, width: 20, height: 60 });
    for (const [x, what] of [
      [20, 'another origin'],
      [40, 'a redirect to another origin'],
    ] as const) {
      const drawn = await pixelsIn(ctx, { x, y: 0, width: 20, height: 60 });
      for (const [y, part] of [
        [10, 'paint server'],
        [30, 'clip'],
        [50, 'mask'],
      ] as const) {
        for (const at of [5, 15]) {
          const i = (y * 20 + at) * 4;
          assert.deepEqual(
            [...drawn.slice(i, i + 3)],
            [...nothing.slice(i, i + 3)],
            `${what}'s ${part} drew what it names, at ${at},${y}`,
          );
        }
      }
    }
  },
);

metric(
  "a paint naming another document's paint server that is not to be had is its fallback",
  async () => {
    // WPT's svg/linking/reftests/url-processing-fetch-properties-002, whose
    // server is another origin's: nothing was drawn
    const paints = svgBytes(
      '<svg xmlns="http://www.w3.org/2000/svg"><linearGradient id="g">' +
        '<stop stop-color="#ff0000"/></linearGradient></svg>',
    );
    const square = (attributes: string): string =>
      `<svg width="20" height="20" style="display:block"><rect width="20" height="20" ${attributes}/></svg>`;
    const far = "url('https://other.test/paints.svg#g')";
    const result = await renderX11(
      h(
        'box',
        { style: { width: 200, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0}.r{fill:url(gone.svg#g) #008000}</style>' +
            square(`fill="${far} #008000"`) +
            square(`style="fill:${far} #008000"`) +
            square('class="r"'),
          baseUrl: 'https://app.test/',
          partial: false,
          onResource: (r: { url: string; kind: string }) =>
            r.url.startsWith('https://other.test/')
              ? { kind: 'image' as const, bytes: paints, url: r.url }
              : null,
        }),
      ),
      { width: 240, height: 100, fonts: FONTS ?? undefined },
    );
    await act(() => new Promise((ok) => setTimeout(ok, 20)));
    await act();
    for (const [y, what] of [
      [10, 'an attribute'],
      [30, 'a style'],
      [50, 'a rule'],
    ] as const) {
      await expectPixel(result.ctx, 10, y, '#008000', { message: what });
    }
  },
);

metric(
  'a drawing asks for the image a rule masks its element by, though the element draws nothing',
  async () => {
    // a browser fetches what a style names; this asks as the drawing is
    // painted, which an element filled with a paint server that is not
    // there asked by nothing (WPT's referrer-policy/css-integration/svg)
    const asked: string[] = [];
    const images = new Proxy({} as Record<string, Uint8Array>, {
      get: (_, key) => {
        if (typeof key === 'string') asked.push(key);
        return undefined;
      },
    });
    await renderWithBytes(
      '<style>body{margin:0}svg{display:block}' +
        'path{fill:url(nothing.svg#x);mask-image:url(masked.png)}</style>' +
        '<svg width="20" height="20"><path d="M0 0H20V20H0z"/></svg>',
      images,
    );
    await act(() => new Promise((ok) => setTimeout(ok, 20)));
    await act();
    assert.ok(asked.includes('masked.png'), asked.join(' '));
    assert.ok(asked.includes('nothing.svg'), asked.join(' '));
  },
);

metric(
  'a <use> finds the element a document that is still arriving brings later',
  async () => {
    // a sprite at the end of the body, after the icons that use it
    const icon =
      '<style>body{margin:0}svg{display:block}</style>' +
      '<svg width="12" height="12"><use href="#late"/></svg><p>text</p>';
    const doc = (source: string) =>
      h(
        'box',
        { style: { width: 300, flexDirection: 'column' } },
        h(Html, { source, 'data-testname': 'doc' }),
      );
    const result = await renderX11(doc(icon), {
      width: 340,
      height: 200,
      fonts: FONTS!,
    });
    await expectPixel(result.ctx, 6, 6, '#ffffff', { message: 'not yet' });
    await act(() =>
      result.rerender(
        doc(
          icon +
            '<svg style="display:none"><symbol id="late" viewBox="0 0 2 2">' +
            '<rect width="2" height="2" fill="#ff0000"/></symbol></svg>',
        ),
      ),
    );
    await expectPixel(result.ctx, 6, 6, '#ff0000', { message: 'now it has' });
  },
);

metric(
  "a sprite's symbol a rule styles is drawn as more of it arrives",
  async () => {
    // the sprite after the icons, and its symbol cut between two chunks
    const icon =
      '<style>body{margin:0}svg{display:block} symbol .a{fill:#00aa00}' +
      '</style><svg width="12" height="12"><use href="#late"/></svg><p>text</p>';
    const doc = (source: string) =>
      h(
        'box',
        { style: { width: 300, flexDirection: 'column' } },
        h(Html, { source, 'data-testname': 'doc' }),
      );
    const result = await renderX11(doc(icon), {
      width: 340,
      height: 200,
      fonts: FONTS!,
    });
    await expectPixel(result.ctx, 3, 6, '#ffffff', { message: 'not yet' });
    const half =
      icon +
      '<svg style="display:none"><symbol id="late" viewBox="0 0 2 2">' +
      '<rect class="a" width="1" height="2" fill="#ff0000"/>';
    await act(() => result.rerender(doc(half)));
    await expectPixel(result.ctx, 3, 6, '#00aa00', { message: 'its first' });
    await expectPixel(result.ctx, 9, 6, '#ffffff', { message: 'and no more' });
    await act(() =>
      result.rerender(
        doc(
          half +
            '<rect class="a" x="1" width="1" height="2" fill="#ff0000"/>' +
            '</symbol></svg>',
        ),
      ),
    );
    await expectPixel(result.ctx, 9, 6, '#00aa00', { message: 'its second' });
  },
);

metric(
  "a sprite's symbol is drawn as more of it arrives, with no rule for it",
  async () => {
    // The symbol cut between two chunks, as the test above has it, and no
    // rule to restyle anything when the second lands: what the copy was
    // made from has to say so itself. The first copy found the symbol with
    // one of its rects, and the icon kept only that one for good.
    const icon =
      '<style>body{margin:0}svg{display:block}</style>' +
      '<svg width="12" height="12"><use href="#late"/></svg><p>text</p>';
    const doc = (source: string) =>
      h(
        'box',
        { style: { width: 300, flexDirection: 'column' } },
        h(Html, { source, 'data-testname': 'doc' }),
      );
    const result = await renderX11(doc(icon), {
      width: 340,
      height: 200,
      fonts: FONTS!,
    });
    await expectPixel(result.ctx, 3, 6, '#ffffff', { message: 'not yet' });
    const half =
      icon +
      '<svg style="display:none"><symbol id="late" viewBox="0 0 2 2">' +
      '<rect width="1" height="2" fill="#0000ff"/>';
    await act(() => result.rerender(doc(half)));
    await expectPixel(result.ctx, 3, 6, '#0000ff', { message: 'its first' });
    await expectPixel(result.ctx, 9, 6, '#ffffff', { message: 'and no more' });
    await act(() =>
      result.rerender(
        doc(
          half +
            '<rect x="1" width="1" height="2" fill="#0000ff"/></symbol></svg>',
        ),
      ),
    );
    await expectPixel(result.ctx, 9, 6, '#0000ff', { message: 'its second' });
    await expectPixel(result.ctx, 3, 6, '#0000ff', {
      message: 'and its first',
    });
  },
);

metric(
  'a drawing read from a copy is drawn as more of a group or a text in it arrives',
  async () => {
    // A percentage has the drawing read from a copy, and a chunk that ends
    // inside a group of it leaves the root's last child as it was. A chunk
    // that ends inside a text leaves even the last node as it was: the
    // next one's text goes on the end of it.
    const doc = (source: string) =>
      h(
        'box',
        { style: { width: 300, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0}svg{display:block}</style>' +
            '<svg width="200" height="24"><g>' +
            '<rect width="5%" height="4" fill="#0000ff"/>' +
            source,
        }),
      );
    const result = await renderX11(doc(''), {
      width: 340,
      height: 200,
      fonts: FONTS!,
    });
    await expectPixel(result.ctx, 5, 2, '#0000ff', { message: 'its first' });
    await expectPixel(result.ctx, 105, 2, '#ffffff', { message: 'no more' });
    const second = '<rect x="50%" width="5%" height="4" fill="#0000ff"/>';
    await act(() => result.rerender(doc(second)));
    await expectPixel(result.ctx, 105, 2, '#0000ff', { message: 'its second' });
    // one letter, and then ten more of the same text
    const text = second + '<text y="22" font-size="16" fill="#ff0000">M';
    const red = async (x: number, width: number) => {
      const data = await pixelsIn(result.ctx, { x, y: 6, width, height: 18 });
      let n = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 200 && data[i + 1] < 80 && data[i + 2] < 80) n += 1;
      }
      return n;
    };
    await act(() => result.rerender(doc(text)));
    assert.ok((await red(0, 60)) > 0, 'the letter');
    assert.strictEqual(await red(60, 140), 0, 'and nothing past it');
    await act(() => result.rerender(doc(text + 'MMMMMMMMMM')));
    assert.ok((await red(60, 140)) > 0, 'the rest of the text');
  },
);

metric(
  "an inline SVG is painted with the fill and stroke the document's styles give it",
  async () => {
    // `fill` and `stroke` are properties (SVG 2, 13.2): a rule of the
    // document's sets them on an `<svg>` over its presentation attributes,
    // they inherit into it, and what is in the drawing inherits them from
    // its root. Only the attributes were read, so an icon set that paints
    // its icons from a style sheet — `.octicon { fill: currentColor }`, and
    // a muted tab's `fill: var(--fgColor-muted)` — drew them all black.
    const rect = '<rect width="10" height="10"/>';
    const svg = (attrs: string, inside = rect) =>
      `<svg width="10" height="10" ${attrs}>${inside}</svg>`;
    const { result } = await renderWithBytes(
      '<style>body{margin:0;color:#0000ff} svg{display:block}' +
        ':root{--muted:#ff0000} .i{fill:currentColor}' +
        '.m{color:var(--muted);fill:var(--muted)} .g{fill:#00aa00}' +
        '.s{stroke:#ff00ff} .n{fill:none}</style>' +
        svg('class="i"') +
        svg('class="i m"') +
        svg('class="g"') +
        // nothing set: the drawing's own, black
        svg('') +
        // a rule over the attribute, and the attribute over what is inherited
        svg('class="i" fill="#00aa00"') +
        `<div style="fill:#ff0000">${svg('fill="#00aa00"')}</div>` +
        `<div style="fill:#ff00ff">${svg('')}</div>` +
        // and what is in the drawing says for itself
        svg('class="g"', '<rect width="10" height="10" fill="#0000ff"/>') +
        svg('class="s" fill="none" stroke-width="4"') +
        svg('class="n"'),
      {},
    );
    const ctx = result.ctx;
    const row = (n: number) => n * 10 + 5;
    await expectPixel(ctx, 5, row(0), '#0000ff', { message: 'currentColor' });
    await expectPixel(ctx, 5, row(1), '#ff0000', { message: 'a variable' });
    await expectPixel(ctx, 5, row(2), '#00aa00', { message: 'a colour' });
    await expectPixel(ctx, 5, row(3), '#000000', { message: 'none set' });
    await expectPixel(ctx, 5, row(4), '#0000ff', { message: 'over its own' });
    await expectPixel(ctx, 5, row(5), '#00aa00', { message: 'its attribute' });
    await expectPixel(ctx, 5, row(6), '#ff00ff', { message: 'inherited' });
    await expectPixel(ctx, 5, row(7), '#0000ff', { message: "a shape's own" });
    await expectPixel(ctx, 1, row(8), '#ff00ff', { message: 'a stroke' });
    await expectPixel(ctx, 5, row(8), '#ffffff', { message: 'and no fill' });
    await expectPixel(ctx, 5, row(9), '#ffffff', { message: 'fill: none' });
  },
);

metric(
  "a custom property a rule sets on a drawing's element is what a var() in its attributes and its children's reads",
  async () => {
    // WPT's svg/styling/css-var-on-length-attributes: `rect { --length:
    // 100px }` set a custom property no element of the drawing read, since
    // the drawing's cascade asked only the rules of its shapes' properties,
    // so `width="var(--length)"` was no length and nothing was drawn
    const { result } = await renderWithBytes(
      '<style>body{margin:0} svg{display:block} rect{--w:20px} g.k{--c:#00aa00}</style>' +
        '<svg width="40" height="10"><rect width="var(--w)" height="10" fill="#00aa00"/></svg>' +
        '<svg width="40" height="10"><g class="k"><rect width="40" height="10" fill="var(--c)"/></g></svg>',
      {},
    );
    await expectPixel(result.ctx, 10, 5, '#00aa00', { message: 'its width' });
    await expectPixel(result.ctx, 30, 5, '#ffffff', { message: 'no wider' });
    await expectPixel(result.ctx, 30, 15, '#00aa00', {
      message: "its group's colour",
    });
  },
);

metric(
  "a shape in an inline SVG is painted as the document's rules say",
  async () => {
    // A rule's subject may be an element inside a drawing: `fill`, `stroke`
    // and their kin are properties (SVG 2, 6.2), which a rule sets on a
    // `<path>` over its presentation attributes, under its `style`. An
    // `<svg>` is a replaced box, so the cascade never reached what is in
    // it, and only the attributes were read: a logo coloured by
    // `.logo path { fill: … }` was black, and a drawing exported with a
    // style sheet of its own, `.st0 { fill: #fff }`, was all black too.
    const rect = (attrs = '') => `<rect width="10" height="10" ${attrs}/>`;
    const svg = (inside: string, attrs = '') =>
      `<svg width="10" height="10" ${attrs}>${inside}</svg>`;
    const rows: [string, string, string, number?][] = [
      [svg(rect('class="g"')), '#00aa00', 'a rule that names the shape'],
      [
        svg(rect('class="g" fill="var(--brand)"')),
        '#00aa00',
        'over an attribute with a variable',
      ],
      [svg(rect('fill="var(--brand)"')), '#ff00ff', 'and the attribute'],
      [
        svg(rect('class="f"'), 'fill="none" stroke="currentColor"'),
        '#00aa00',
        "over what it inherits from its root's attribute",
      ],
      [svg(rect('class="g" fill="#ff0000"')), '#00aa00', 'over its own'],
      [
        svg(rect('class="g" style="fill:#0000ff"')),
        '#0000ff',
        'and under its style attribute',
      ],
      [
        svg(rect('class="m" style="fill:#ff0000"')),
        '#00aa00',
        'but for an important one',
      ],
      [svg(rect('class="c"'), 'fill="#ff0000"'), '#0000ff', 'currentColor'],
      [svg(rect('class="v"')), '#ff00ff', 'a variable'],
      [svg(`<g class="g">${rect()}</g>`), '#00aa00', 'inherited from a group'],
      [
        svg(`<g fill="#00aa00">${rect('class="u" fill="#ff0000"')}</g>`),
        '#00aa00',
        'put back to what it inherits',
      ],
      [svg(rect('class="g x"')), '#00aa00', 'a value that is none is no rule'],
      [svg(rect('class="s" fill="none"')), '#ff0000', 'a stroke', 1],
      [svg(rect('class="s" fill="none"')), '#ffffff', 'and no fill'],
      [
        svg(rect(), 'class="k" fill="none" stroke="#ff0000"'),
        '#ff0000',
        "the root's own stroke width",
        1,
      ],
      [svg(rect('class="h" fill="#ff0000"')), '#ffffff', 'display: none'],
      [
        svg(`<g class="i">${rect('fill="#ff0000"')}</g>`),
        '#ffffff',
        'hidden with its group',
      ],
      [
        svg(`<g class="i">${rect('class="w" fill="#00aa00"')}</g>`),
        '#00aa00',
        'and shown again in it',
      ],
      [svg(rect('class="o" fill="#ff0000"')), '#ffffff', 'opacity'],
      [
        svg(`<defs>${rect('id="r" class="g"')}</defs><use href="#r"/>`),
        '#00aa00',
        'a shape a <use> draws',
      ],
      // a rule for every shape of a type, under some ancestor: around the
      // drawing, in it, or a sibling of one, and no rule's where it has none
      [`<div class="on">${svg(rect())}</div>`, '#00aa00', 'under a class'],
      [svg(`<g class="on">${rect()}</g>`), '#00aa00', 'one in the drawing'],
      [
        `<div id="w">${svg('<circle cx="5" cy="5" r="5"/>')}</div>`,
        '#00aa00',
        'under an id',
      ],
      [
        svg(`<g class="sib"></g><g>${rect()}</g>`),
        '#00aa00',
        'after a sibling',
      ],
      [svg(rect()), '#000000', 'and under none of them'],
      // a rule kept by a class that names an ancestor, of every element it
      // matches, where it gave the first and none after it
      [
        `<div class="scope">${svg(rect('class="kept"'))}</div>`,
        '#00aa00',
        'a class under a class',
      ],
      [
        `<div class="scope">${svg(rect('class="kept"'))}</div>`,
        '#00aa00',
        'and the next it matches',
      ],
      [svg(rect('class="kept"')), '#000000', 'and not outside the class'],
      // a drawing's own style sheet is one of the document's
      [
        svg(
          '<defs><style type="text/css"><![CDATA[\n.st0{fill:#00aa00;}\n]]>' +
            `</style></defs>${rect('class="st0"')}`,
        ),
        '#00aa00',
        'a style sheet in the drawing',
      ],
    ];
    const { result } = await renderWithBytes(
      '<style>body{margin:0;color:#0000ff} svg{display:block}' +
        ':root{--brand:#ff00ff} .g{fill:#00aa00} svg rect.f{fill:#00aa00}' +
        '.m{fill:#00aa00 !important} .c{fill:currentColor}' +
        '.v{fill:var(--brand)} .u{fill:inherit} .x{fill:no-colour}' +
        '.s{stroke:#ff0000;stroke-width:4px} .k{stroke-width:4px}' +
        '.h{display:none} .i{visibility:hidden} .w{visibility:visible}' +
        '.o{opacity:0} .on rect{fill:#00aa00} #w circle{fill:#00aa00}' +
        '.sib + g rect{fill:#00aa00} .off rect{fill:#ff0000}' +
        '.scope .kept{fill:#00aa00}</style>' +
        rows.map(([markup]) => markup).join(''),
      {},
    );
    const ctx = result.ctx;
    for (const [i, [, colour, message, x = 5]] of rows.entries()) {
      await expectPixel(ctx, x, i * 10 + 5, colour, { message });
    }
  },
);

metric(
  "a shape's geometry is a property, which a rule sets over its attribute",
  async () => {
    // x, y, width, height, cx, cy, r, rx, ry and d are properties (SVG 2,
    // 6.1), each of the elements it applies to, and the attribute is their
    // presentation hint: read from the attributes alone, a <rect> a rule
    // sized was drawn at the markup's size, or not at all with none (WPT's
    // filter-effects/filter-invalid)
    const svg = (inside: string) =>
      `<svg width="40" height="10">${inside}</svg>`;
    const rows: [string, number, string, string][] = [
      [svg('<rect class="w"/>'), 25, '#00aa00', 'a rect sized by a rule'],
      [
        svg('<g class="chart"><rect class="bar" height="10"/></g>'),
        25,
        '#00aa00',
        'by a rule that names an ancestor',
      ],
      [svg('<rect class="w"/>'), 35, '#ffffff', 'and no wider'],
      [
        svg('<rect class="w" width="40"/>'),
        35,
        '#ffffff',
        'over the attribute',
      ],
      [svg('<rect class="x" width="10" height="10"/>'), 25, '#00aa00', 'x'],
      [svg('<rect class="x" width="10" height="10"/>'), 5, '#ffffff', 'moved'],
      [
        svg('<circle class="c" cx="5" cy="5" r="2"/>'),
        25,
        '#00aa00',
        'cx and r',
      ],
      [
        svg('<circle class="w" cx="5" cy="5" r="5"/>'),
        25,
        '#ffffff',
        "a width is no circle's",
      ],
      [svg('<path class="d" d="M0 0H10V10H0Z"/>'), 35, '#00aa00', 'd'],
      [
        svg('<circle class="n" cx="5" cy="5" r="5"/>'),
        1,
        '#00aa00',
        'a number is no length: the attribute stands',
      ],
      [
        svg('<rect class="p" height="10"/>'),
        15,
        '#00aa00',
        'a percentage of the viewport',
      ],
      [svg('<rect class="p" height="10"/>'), 25, '#ffffff', 'and no more'],
    ];
    const { result } = await renderWithBytes(
      '<style>body{margin:0} svg{display:block;fill:#00aa00}' +
        '.w{width:30px;height:10px} .x{x:20px} .c{cx:25px;r:5px}' +
        '.d{d:path("M30 0H40V10H30Z")} .p{width:50%} .chart .bar{width:30px} .n{r:1}</style>' +
        rows.map(([markup]) => markup).join(''),
      {},
    );
    const ctx = result.ctx;
    for (const [i, [, x, colour, message]] of rows.entries()) {
      await expectPixel(ctx, x, i * 10 + 5, colour, { message });
    }
  },
);

metric(
  'a var() in a presentation attribute is the custom property it names',
  async () => {
    // A presentation attribute is a declaration (SVG 2, 6.2), and its
    // value is CSS, `var()` and all, as Chrome, Firefox and WebKit read
    // it. `SvgView` reads the attribute as written, and a `var()` is no
    // colour: a callout's corner, `fill="var(--color-page-background)"`,
    // was drawn black on macOS and not at all on X11, and so were the
    // clouds of the page it is on. This document has no rule that reaches
    // a shape, which is where the attributes were never looked at.
    const rect = (attrs = '') => `<rect width="10" height="10" ${attrs}/>`;
    const svg = (inside: string, attrs = '') =>
      `<svg width="10" height="10" ${attrs}>${inside}</svg>`;
    const rows: [string, string, string, number?][] = [
      [svg(rect('fill="var(--g)"')), '#00aa00', 'a variable'],
      [
        svg(`<g fill="#0000ff">${rect('fill="var(--none)"')}</g>`),
        '#0000ff',
        'one that names none is as though unset',
      ],
      [
        svg(`<g fill="#0000ff">${rect('fill="var(--wide)"')}</g>`),
        '#0000ff',
        'and so is one that is no colour',
      ],
      [svg(rect('fill="var(--none, #ff00ff)"')), '#ff00ff', 'a fallback'],
      [
        svg(rect('style="fill:var(--g)" fill="#ff0000"')),
        '#00aa00',
        'in a style, over the attribute',
      ],
      [
        svg(`<g style="--b:#0000ff">${rect('fill="var(--b)"')}</g>`),
        '#0000ff',
        'a custom property set in the drawing',
      ],
      [
        svg(rect('fill="none" stroke="var(--g)" stroke-width="var(--w, 4)"')),
        '#00aa00',
        'a stroke and its width',
        1,
      ],
      [
        svg(rect('fill="none" stroke="var(--g)" stroke-width="var(--w, 4)"')),
        '#ffffff',
        'and no fill',
      ],
      [svg(rect(), 'fill="var(--g)"'), '#00aa00', "the root's"],
      [svg(rect(), 'fill="var(--none)"'), '#000000', 'and one unset'],
      [svg('<use href="#sym"/>'), '#00aa00', 'what a <use> draws'],
    ];
    const { result } = await renderWithBytes(
      '<style>body{margin:0} svg{display:block}' +
        ':root{--g:#00aa00;--wide:10px}</style>' +
        '<svg width="0" height="0" style="position:absolute">' +
        `<symbol id="sym">${rect('fill="var(--g)"')}</symbol></svg>` +
        rows.map(([markup]) => markup).join(''),
      {},
    );
    const ctx = result.ctx;
    for (const [i, [, colour, message, x = 5]] of rows.entries()) {
      await expectPixel(ctx, x, i * 10 + 5, colour, { message });
    }
  },
);

metric(
  'an inline SVG an application changed is drawn as it is now after refresh()',
  async () => {
    // A drawing was kept by its element, and handed `SvgView` its tree
    // again only where a stream had added to it — and `SvgView` reads the
    // root's `viewBox` and the ids its `url()`s name as it is handed the
    // tree. So a `viewBox` an application changed, and a `refresh()`, was
    // fitted to the box as the new one and drawn through as the old, and a
    // gradient given an id was no paint server; and what of a shape's
    // attributes had a `var()` in it was kept by the element as well: one
    // taken out was still substituted, and one put in was not.
    const rect = (id: string, fill: string) =>
      `<svg width="10" height="10">` +
      `<rect id="${id}" width="10" height="10" fill="${fill}"/></svg>`;
    const { result, el } = await renderWithBytes(
      '<style>body{margin:0} svg{display:block} :root{--g:#00aa00}</style>' +
        rect('a', '#ff0000') +
        rect('b', 'var(--g)') +
        rect('c', '#ff0000') +
        '<svg id="d" width="10" height="10" viewBox="0 0 20 20">' +
        '<rect width="10" height="10" fill="#00aa00"/></svg>' +
        '<svg width="10" height="10"><defs><linearGradient id="x">' +
        '<stop offset="0" stop-color="#00aa00"/>' +
        '<stop offset="1" stop-color="#00aa00"/></linearGradient></defs>' +
        '<rect id="e" width="10" height="10" fill="#ff0000"/></svg>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 5, 5, '#ff0000');
    await expectPixel(ctx, 5, 15, '#00aa00');
    await expectPixel(ctx, 5, 25, '#ff0000');
    await expectPixel(ctx, 7, 37, '#ffffff');
    await expectPixel(ctx, 5, 45, '#ff0000');
    const set = (id: string, name: string, value: string) => {
      (findById(el.document, id) as unknown as Element).attribs[name] = value;
    };
    set('a', 'fill', '#0000ff');
    set('b', 'fill', '#0000ff');
    set('c', 'fill', 'var(--g)');
    set('d', 'viewBox', '0 0 10 10');
    set('x', 'id', 'g');
    set('e', 'fill', 'url(#g)');
    el.touchDocument();
    await act();
    await expectPixel(ctx, 5, 5, '#0000ff', { message: 'a shape changed' });
    await expectPixel(ctx, 5, 15, '#0000ff', { message: 'a var() taken out' });
    await expectPixel(ctx, 5, 25, '#00aa00', { message: 'and one put in' });
    await expectPixel(ctx, 7, 37, '#00aa00', { message: 'its viewBox' });
    await expectPixel(ctx, 5, 45, '#00aa00', { message: 'a paint server' });
  },
);

metric(
  'an SVG image is painted as its own style sheets say, and the page’s rules stay out of it',
  async () => {
    // An SVG image is a document of its own, and its `<style>` elements are
    // its style sheets: a drawing exported from Illustrator has its colours
    // in `.st0 { fill: … }`, and was drawn all black, since only the
    // attributes were read. No rule of the page's reaches into an image,
    // and `prefers-color-scheme` in one answers the colour scheme of the
    // element that embeds it, as Chrome has them.
    const svg = (sheet: string, shapes: string) =>
      svgBytes(
        `<svg ${SVG_NS} width="30" height="20" viewBox="0 0 30 20">` +
          `${sheet}${shapes}</svg>`,
      );
    const rect = (x: number, attrs = '') =>
      `<rect x="${x}" width="10" height="20" ${attrs}/>`;
    const images = {
      'st.svg': svgBytes(
        '<?xml version="1.0" encoding="utf-8"?>\n' +
          '<!-- Generator: Adobe Illustrator 27.0.0 -->\n' +
          `<svg version="1.1" ${SVG_NS} viewBox="0 0 30 20" ` +
          'xml:space="preserve">\n<style type="text/css">\n' +
          '\t.st0{fill:#00AA00;}\n\t.st1{fill:#0000FF;}\n</style>\n' +
          `${rect(0, 'class="st0"')}${rect(10, 'class="st1"')}` +
          `${rect(20, 'class="st0"')}</svg>`,
      ),
      'cdata.svg': svg(
        '<defs><style><![CDATA[ g > .a { fill: #00aa00 } ' +
          '/* a < in the text */ .b { fill: #0000ff } ]]></style></defs>',
        `<g>${rect(0, 'class="a"')}${rect(10, 'class="b"')}</g>`,
      ),
      'root.svg': svg(
        '<style>:root { --c: #ff00ff; color: #0000ff } svg { fill: #00aa00 }' +
          ' .v { fill: var(--c) } .c { fill: currentColor }</style>',
        rect(0) + rect(10, 'class="v"') + rect(20, 'class="c"'),
      ),
      'scheme.svg': svg(
        '<style>rect { fill: #0000ff } @media (prefers-color-scheme: dark) ' +
          '{ rect { fill: #ff00ff } }</style>',
        rect(0) + rect(10) + rect(20),
      ),
      'media.svg': svg(
        '<style>.a { fill: #0000ff } @media (max-width: 20px) ' +
          '{ .a { fill: #00aa00 } }</style>' +
          '<style type="text/plain">.a { fill: #ff0000 }</style>' +
          '<style media="(prefers-color-scheme: dark)">.a { fill: #ff0000 }' +
          '</style>',
        rect(0, 'class="a"') + rect(10, 'class="a"') + rect(20, 'class="a"'),
      ),
      'bare.svg': svg(
        '',
        rect(0, 'class="st0" fill="#00aa00"') + rect(10, 'fill="#0000ff"'),
      ),
      // a `var()` in an attribute, and no sheet: its fallback, and what a
      // `style` in the image sets — the page's `--c` stays out of it
      'vars.svg': svg(
        '',
        rect(0, 'fill="var(--none, #00aa00)"') +
          `<g style="--c:#0000ff">${rect(10, 'fill="var(--c)"')}</g>` +
          `<g fill="#00aa00">${rect(20, 'fill="var(--c)"')}</g>`,
      ),
    };
    // the element an image's URL names by its fragment is its `:target`,
    // which a sprite sheet shows its icons with
    const target = svg(
      '<style>.t { fill: #0000ff } .t:target { fill: #00aa00 } ' +
        '.u:not(:target) { fill: #ff00ff }</style>',
      `<g id="on" class="t">${rect(0)}</g><g class="t">${rect(10)}</g>` +
        `<g class="u">${rect(20)}</g>`,
    );
    Object.assign(images, { 'target.svg': target, 'target.svg#on': target });
    const rows: [string, string[], string][] = [
      ['<img src="st.svg">', ['#00aa00', '#0000ff'], 'its own style sheet'],
      [
        '<div class="bg"></div>',
        ['#00aa00', '#0000ff', '#00aa00'],
        'and a background',
      ],
      ['<img src="cdata.svg">', ['#00aa00', '#0000ff'], 'a CDATA section'],
      [
        '<img src="root.svg">',
        ['#00aa00', '#ff00ff', '#0000ff'],
        "its root's fill, a variable and colour",
      ],
      ['<img src="scheme.svg">', ['#0000ff'], 'a light scheme'],
      ['<img class="dark" src="scheme.svg">', ['#ff00ff'], 'a dark one'],
      ['<img src="media.svg">', ['#0000ff', '#0000ff'], 'its viewport, wide'],
      ['<img class="n" src="media.svg">', ['#00aa00'], 'and narrow'],
      ['<img src="bare.svg">', ['#00aa00', '#0000ff'], 'no sheet of its own'],
      [
        '<img src="vars.svg">',
        ['#00aa00', '#0000ff', '#00aa00'],
        'a variable in an attribute',
      ],
      [
        '<img src="target.svg#on">',
        ['#00aa00', '#0000ff', '#ff00ff'],
        "the element its URL's fragment names",
      ],
      [
        '<img src="target.svg">',
        ['#0000ff', '#0000ff', '#ff00ff'],
        'and none where it names none',
      ],
    ];
    const { result } = await renderWithBytes(
      '<style>body{margin:0} img,div{display:block;width:30px;height:20px}' +
        '.bg{background:url(st.svg)} .dark{color-scheme:dark} .n{width:20px}' +
        // what would reach into an image, if anything did
        ' svg,rect,.st0,.st1,.a,.b,g>rect{fill:#ff0000 !important;' +
        'stroke:none !important;color:#ff0000}' +
        ':root{--c:#ff0000}</style>' +
        rows.map(([markup]) => markup).join(''),
      images,
    );
    const ctx = result.ctx;
    for (const [i, [, colours, message]] of rows.entries()) {
      for (const [j, colour] of colours.entries()) {
        await expectPixel(ctx, j * 10 + 5, i * 20 + 10, colour, {
          message: `${message}, ${j}`,
        });
      }
    }
  },
);

metric(
  'an SVG image with no viewBox is stretched from its own size to its box',
  async () => {
    // Blink gives one a `viewBox` of its own size, fitted with
    // `preserveAspectRatio: none`, an axis at a time: an icon of
    // `width="20" height="20"` shown 60 wide was a third of its box, and
    // one with no height is laid out down the box's
    const sq = (attrs: string, shape: string) =>
      svgBytes(`<svg ${SVG_NS} ${attrs}>${shape}</svg>`);
    const { result } = await renderWithBytes(
      '<style>body{margin:0} img{display:block;width:60px;height:20px}' +
        '</style><img src="wh.svg"><img src="w.svg"><img src="vb.svg">',
      {
        'wh.svg': sq(
          'width="20" height="20"',
          '<rect width="20" height="20" fill="#00aa00"/>',
        ),
        'w.svg': sq(
          'width="20"',
          '<rect width="20" height="10" fill="#0000ff"/>',
        ),
        // with one, it is fitted as before, and keeps its shape
        'vb.svg': sq(
          'width="20" height="20" viewBox="0 0 20 20"',
          '<rect width="20" height="20" fill="#ff00ff"/>',
        ),
      },
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 55, 10, '#00aa00', { message: 'stretched across' });
    await expectPixel(ctx, 55, 25, '#0000ff', {
      message: 'across, at its height',
    });
    await expectPixel(ctx, 55, 35, '#ffffff', { message: 'and not down' });
    await expectPixel(ctx, 30, 50, '#ff00ff', {
      message: 'fitted, in the middle',
    });
    await expectPixel(ctx, 5, 50, '#ffffff', { message: 'and not stretched' });
  },
);

metric(
  'an SVG image with a size of 0 is no image to stretch: its viewport is its box',
  async () => {
    // A `width="0"` makes no ratio, and Blink gives such an image no
    // `viewBox` of its own size: a percentage in it is of the box. Stretched
    // down from its 20px height, a circle of `r="50%"` was a bar down the
    // whole box (WPT's grid-item-no-aspect-ratio-stretch-4 and 5)
    const { result } = await renderWithBytes(
      '<style>body{margin:0} img{display:block;width:100px;height:100px}' +
        '</style><img src="c.svg">',
      {
        'c.svg': svgBytes(
          `<svg ${SVG_NS} width="0" height="20">` +
            '<circle cx="50%" cy="50%" r="20%" fill="#0000ff"/></svg>',
        ),
      },
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 50, 50, '#0000ff', { message: 'its middle' });
    await expectPixel(ctx, 50, 5, '#ffffff', { message: 'and not its top' });
    await expectPixel(ctx, 50, 95, '#ffffff', { message: 'nor its bottom' });
  },
);

metric(
  'a drawing finds a marker or a gradient its url(#…) names in another <svg>, styled where it stands',
  async () => {
    // A `url(#…)` names an element of the document, wherever it is (SVG 2,
    // 16.1). A flow editor draws each edge in an `<svg>` of its own and the
    // `<marker>`s of its arrowheads in another, and a page keeps its
    // gradients in a hidden one. `SvgView` looks a reference up among the
    // elements of the drawing it is handed, and every edge was drawn with
    // no arrowhead.
    const marker = (id: string, attrs: string, inside: string) =>
      `<marker id="${id}" ${attrs} viewBox="0 0 10 10" refY="5" ` +
      'markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse">' +
      `${inside}</marker>`;
    const square = (attrs = '') => `<path d="M0,0H10V10H0Z" ${attrs}/>`;
    // a line to x = 10, the marker the ten pixels past it
    const edge = (end: string) =>
      '<svg width="40" height="10"><path d="M0,5 L10,5" stroke="#000000" ' +
      `stroke-width="2" marker-end="${end}"/></svg>`;
    const rows: [string, string, string][] = [
      [edge("url('#var')"), '#ff0000', "its fill a var(), the page's"],
      [edge('url(#ruled)'), '#0000ff', 'a rule that names its marker'],
      [edge('url(#bare)'), '#000000', 'and no rule'],
      [edge('url(#nowhere)'), '#ffffff', 'and one that names nothing'],
      [
        '<svg width="40" height="10"><rect width="20" height="10" ' +
          'fill="url(#g)"/></svg>',
        '#00aa00',
        'a gradient, after the one it takes after',
      ],
    ];
    const { result } = await renderWithBytes(
      '<style>:root{--ink:#ff0000} body{margin:0} svg{display:block}' +
        '.arrows .ruled path{fill:#0000ff}</style>' +
        '<svg class="arrows" width="0" height="0" ' +
        'style="position:absolute"><defs>' +
        marker('var', '', square('style="fill: var(--ink)"')) +
        marker('ruled', 'class="ruled"', square()) +
        marker('bare', '', square()) +
        '<linearGradient id="g0"><stop stop-color="#00aa00"/></linearGradient>' +
        '<linearGradient id="g" href="#g0"/>' +
        '</defs></svg>' +
        rows.map(([markup]) => markup).join(''),
      {},
    );
    for (const [i, [, colour, message]] of rows.entries()) {
      const line = i < 4 ? '#000000' : colour;
      await expectPixel(result.ctx, 5, i * 10 + 5, line, {
        message: `${message}: the line`,
      });
      await expectPixel(result.ctx, 15, i * 10 + 5, colour, { message });
      await expectPixel(result.ctx, 25, i * 10 + 5, '#ffffff', {
        message: `${message}: no further`,
      });
    }
  },
);

test('a marker a rule gives a shape is drawn', async () => {
  // SVG 2, 11.6.2: `marker-start`, `marker-mid` and `marker-end` are
  // properties. The drawing's own cascade read none of them, so a rule's
  // marker was neither drawn nor asked for where it was in another document
  const { result } = await render(
    '<style>body{margin:0} svg{display:block}' +
      '.m path { marker-end: url(#k) }</style>' +
      '<svg class="m" width="40" height="10"><defs>' +
      '<marker id="k" viewBox="0 0 10 10" refY="5" markerWidth="10" ' +
      'markerHeight="10" markerUnits="userSpaceOnUse">' +
      '<path d="M0,0H10V10H0Z" fill="#0000ff"/></marker></defs>' +
      '<path d="M0,5 L10,5" stroke="#000000" stroke-width="2"/></svg>',
  );
  await expectPixel(result.ctx, 5, 5, '#000000', { message: 'the line' });
  await expectPixel(result.ctx, 15, 5, '#0000ff', { message: 'its marker' });
});

test('an attr() in a rule for a drawing’s shape reads that shape’s attribute', async () => {
  // CSS Values 5, 7.7. A drawing's shapes are styled by a cascade of their
  // own, which substituted a `var()` and left an `attr()` as it was
  // written, which is no colour: the shape kept its own fill. WPT's
  // svg-attr-case-sensitivity reads an SVG element's attribute by its name
  // in its case, as `attributeIn` does for any element
  const { result } = await render(
    '<style>body{margin:0} svg{display:block}' +
      '.a rect { fill: attr(data-ink type(<color>), #ff0000) }' +
      '.b rect { fill: attr(data-none type(<color>), #0000ff) }' +
      '.c rect { fill: attr(data-ink type(<color>), #ff0000) }</style>' +
      '<svg class="a" width="10" height="10"><rect width="10" height="10" ' +
      'data-ink="#00aa00"/></svg>' +
      '<svg class="b" width="10" height="10"><rect width="10" height="10" ' +
      'data-ink="#00aa00"/></svg>' +
      '<svg class="c" width="10" height="10"><rect width="10" height="10" ' +
      'data-ink="not a colour"/></svg>',
  );
  await expectPixel(result.ctx, 5, 5, '#00aa00', { message: 'its own' });
  await expectPixel(result.ctx, 5, 15, '#0000ff', {
    message: 'none: fallback',
  });
  await expectPixel(result.ctx, 5, 25, '#ff0000', {
    message: 'no colour: fallback',
  });
});

/** A window pixel as `[r, g, b]`. */
async function rgbAt(ctx: unknown, x: number, y: number): Promise<number[]> {
  return [...(await pixelsIn(ctx, { x, y, width: 1, height: 1 }))].slice(0, 3);
}

/** Whether two pixels are a level or two apart at most. */
const alike = (a: number[], b: number[]): boolean =>
  a.every((v, i) => Math.abs(v - b[i]) <= 2);

metric(
  'context-fill and context-stroke in a marker paint the shape it is drawn on, a gradient as it lies on the shape',
  async () => {
    // SVG 2, 13.3: a marker's `context-fill` is the fill of the shape that
    // names it, laid against that shape's box in its user space. Handed to
    // the context as written, the keyword threw, and the drawing was given
    // up where it was: nothing after the first marker was drawn. A strip
    // in a gradient, and a marker below it that reaches past it, where its
    // rect shows what the strip's gradient comes to at each x; and a rule's
    // `fill: context-stroke`, a diagram's arrowhead in its line's colour.
    const { result } = await render(
      '<style>body{margin:0} svg{display:block}' +
        '.arrow path{fill:context-stroke}</style>' +
        '<svg width="200" height="140"><defs>' +
        '<linearGradient id="lg"><stop offset="0" stop-color="#ff0000"/>' +
        '<stop offset="1" stop-color="#0000ff"/></linearGradient>' +
        '<marker id="m" markerUnits="userSpaceOnUse" markerWidth="60" ' +
        'markerHeight="60"><rect width="60" height="60" fill="context-fill"/>' +
        '</marker>' +
        '<marker id="a" class="arrow" markerUnits="userSpaceOnUse" ' +
        'markerWidth="10" markerHeight="10" refY="5">' +
        '<path d="M0,0H10V10H0Z"/></marker></defs>' +
        '<path d="M0,0 H200 V20 H0 Z" fill="url(#lg)" marker-start="url(#m)"/>' +
        '<path d="M100,100 H150" stroke="#0000ff" stroke-width="2" ' +
        'marker-end="url(#a)"/>' +
        '<rect x="180" y="120" width="20" height="20" fill="#00aa00"/></svg>',
      300,
    );
    const ctx = result.ctx;
    for (const x of [5, 30, 55]) {
      const strip = await rgbAt(ctx, x, 10);
      const marker = await rgbAt(ctx, x, 40);
      assert.ok(
        alike(strip, marker),
        `the strip's colour at x ${x}, ${strip}, under it: ${marker}`,
      );
    }
    assert.ok(
      !alike(await rgbAt(ctx, 5, 40), await rgbAt(ctx, 55, 40)),
      'and it runs across the marker as across the strip',
    );
    await expectPixel(ctx, 155, 100, '#0000ff', {
      message: "the arrowhead in its line's colour",
    });
    await expectPixel(ctx, 190, 130, '#00aa00', {
      message: 'and what comes after the markers is drawn',
    });
  },
);

metric(
  'a context-fill with no marker or use to be drawn for paints nothing, and the drawing goes on',
  async () => {
    // a context's paint is nothing outside a marker and a use (SVG 2, 13.3)
    const shapes =
      '<rect width="40" height="40" fill="context-fill"/>' +
      '<rect x="50" width="40" height="40" fill="#00aa00"' +
      ' stroke="context-stroke" stroke-width="8"/>';
    const inline = await render(
      `<style>body{margin:0} svg{display:block}</style><svg width="100" height="50">${shapes}</svg>`,
      200,
    );
    const own = await render(
      `<svg ${SVG_NS} width="100" height="50">${shapes}</svg>`,
      200,
      { contentType: 'image/svg+xml' },
    );
    for (const [{ result }, what] of [
      [inline, 'inline'],
      [own, 'its own document'],
    ] as const) {
      await expectPixel(result.ctx, 20, 20, '#ffffff', {
        message: `${what}: no fill`,
      });
      await expectPixel(result.ctx, 70, 20, '#00aa00', {
        message: `${what}: what comes after it`,
      });
      await expectPixel(result.ctx, 51, 20, '#00aa00', {
        message: `${what}: and no stroke over it`,
      });
    }
  },
);

metric(
  'a <use> the drawing is drawn from a copy of is still what a context-fill in what it draws paints',
  async () => {
    // A symbol with a `viewBox`, and one in a sprite outside the drawing,
    // are drawn from a copy (`copyTree`), whose group for the `<use>` was
    // no context: what was in it painted nothing.
    const { result } = await render(
      '<style>body{margin:0} svg{display:block}</style>' +
        '<svg style="display:none"><symbol id="out" viewBox="0 0 10 10">' +
        '<rect width="10" height="10" fill="context-fill"/></symbol></svg>' +
        '<svg width="100" height="40"><defs><symbol id="in" ' +
        'viewBox="0 0 10 10"><rect width="10" height="10" ' +
        'style="fill:context-stroke"/></symbol></defs>' +
        '<use href="#in" width="40" height="40" stroke="#0000ff"/>' +
        '<use href="#out" x="50" width="40" height="40" fill="#00aa00"/>' +
        '</svg>',
      200,
    );
    await expectPixel(result.ctx, 20, 20, '#0000ff', {
      message: "a symbol of the drawing's, in its use's stroke",
    });
    await expectPixel(result.ctx, 70, 20, '#00aa00', {
      message: "and a sprite's, in its use's fill",
    });
  },
);

metric(
  'an inline <svg> is cut to its box unless its overflow is visible, and is repainted where it draws past it',
  async () => {
    // Every engine's sheet cuts an inline drawing to its box
    // (`svg:not(:root) { overflow: hidden }`, SVG 2, 6.14), and a page that
    // sets `overflow: visible` shows what is past it, on the axes it sets
    // it on. A flow editor draws each edge in an `<svg>` of the default
    // size, 300 by 150, at the corner of its graph, and the edge wherever
    // it goes: the edges below the first 150 pixels were cut away. What it
    // draws past its box is the box's ink, so a hover that repaints what
    // is under it repaints it.
    const { result, node } = await render(
      '<style>body{margin:0} svg{position:absolute;left:0}' +
        '#under{position:absolute;top:60px;width:60px;height:40px}' +
        '#under:hover{background:#eeeeee}</style>' +
        '<div id="under"></div>' +
        // shown past its box both ways
        '<svg id="shown" style="top:0;overflow:visible" width="20" height="20">' +
        '<rect x="30" y="70" width="10" height="10" fill="#00aa00"/></svg>' +
        // cut across, with `clip`, and shown down
        '<svg style="top:120px;overflow-x:clip;overflow-y:visible" ' +
        'width="20" height="20">' +
        '<rect x="5" y="25" width="10" height="10" fill="#00aa00"/>' +
        '<rect x="25" width="10" height="10" fill="#ff0000"/></svg>' +
        // cut as the page says nothing, and with `auto`
        '<svg id="cut" style="top:180px" width="20" height="20">' +
        '<rect x="25" width="10" height="10" fill="#ff0000"/></svg>' +
        '<svg style="top:210px;overflow:auto" width="20" height="20">' +
        '<rect x="25" width="10" height="10" fill="#ff0000"/></svg>',
      200,
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 35, 75, '#00aa00', { message: 'past it both ways' });
    await expectPixel(ctx, 10, 150, '#00aa00', { message: 'shown down' });
    await expectPixel(ctx, 30, 125, '#ffffff', { message: 'cut across' });
    await expectPixel(ctx, 30, 185, '#ffffff', { message: 'cut by default' });
    await expectPixel(ctx, 30, 215, '#ffffff', { message: 'and with auto' });
    const el = view(node);
    const overflow = (id: string) =>
      (el.computedStyle(findById(el.document, id)!) as { overflow: string })
        .overflow;
    assert.strictEqual(overflow('cut'), 'hidden', "the sheet's");
    assert.strictEqual(overflow('shown'), 'visible', "the page's");
    // the pointer onto what is under the drawing, beside its rect
    const abs = (el as unknown as DrawnNode).abs;
    fireEvent.mouseMove(el as unknown as DrawnNode, {
      dx: 10 - abs.width / 2,
      dy: 95 - abs.height / 2,
    });
    await waitFor(() =>
      expectPixel(ctx, 10, 95, '#eeeeee', { message: 'the hover' }),
    );
    await expectPixel(ctx, 35, 75, '#00aa00', {
      message: 'and what the drawing draws over it, repainted',
    });
  },
);

test('what a drawing paints past its box takes in its strokes, markers, uses and transforms', () => {
  // The ink of an inline drawing whose overflow shows is as far as it
  // paints (`SvgDrawing.reach`): reaching less, a repaint of what is past
  // its box leaves that part out.
  const doc = parseDocument(
    '<svg id="d" width="20" height="20">' +
      '<defs><marker id="m" markerWidth="10" markerHeight="10" ' +
      'markerUnits="userSpaceOnUse"><path d="M0,0H10V10H0Z"/></marker>' +
      '<rect id="r" width="10" height="10"/></defs>' +
      '<g transform="translate(100,0)"><rect width="10" height="10"/></g>' +
      '<g marker-end="url(#m)"><path d="M0,0 V200" stroke-width="4"/></g>' +
      '<use href="#r" x="-50"/>' +
      '<text x="0" y="-30">ab</text></svg>',
  );
  const root = findById(doc, 'd')!;
  const r = inlineDrawing(root).reach(0, 0, 20, 20, 1, null, 16)!;
  assert.ok(
    r.x + r.width >= 110,
    `the group moved right: ${JSON.stringify(r)}`,
  );
  assert.ok(r.y + r.height >= 210, 'the stroke, and the marker at its end');
  assert.ok(r.x <= -50, 'what the use moved left');
  assert.ok(r.y <= -30 - 16, 'the text above the box');
  assert.ok(r.x + r.width < 400 && r.y + r.height < 400, 'and no further');
  // drawn at twice the size, at a corner of its own
  const twice = inlineDrawing(root).reach(5, 5, 40, 40, 2, null, 16)!;
  assert.ok(twice.x + twice.width >= 5 + 220, 'scaled with it');
  assert.ok(twice.x <= 5 - 100, 'and moved with it');
});

test("a replaced box's keyword limits are its content's size, through its ratio from the size it has the other way", async () => {
  // CSS Sizing 3, 5.1; every size is Chromium's
  const cases: [string, string, number, number][] = [
    ['canvas', 'width:1000px;height:60px;max-width:min-content', 40, 60],
    ['canvas', 'width:10px;height:60px;min-width:max-content', 40, 60],
    ['canvas', 'width:10px;min-width:fit-content', 20, 30],
    ['canvas', 'height:100px;max-height:min-content', 20, 30],
    ['canvas', 'width:40px;height:10px;min-height:min-content', 40, 60],
    [
      'canvas',
      'height:100px;min-width:min-content;max-height:30px;width:7px',
      20,
      30,
    ],
    ['svg', 'height:50px;min-width:max-content;max-width:20px', 100, 50],
    // of a ratio alone, whose width is its room's, no limit
    ['svg', 'width:10px;min-width:min-content', 10, 5],
    ['svg', 'width:200px;max-width:min-content', 200, 100],
  ];
  const { node } = await render(
    '<style>body{margin:0}canvas,svg{display:block}</style>' +
      cases
        .map(
          ([tag, style], i) =>
            `<${tag} id="r${i}" ` +
            (tag === 'canvas'
              ? 'width="20" height="30"'
              : 'viewBox="0 0 20 10"') +
            ` style="${style}"></${tag}>`,
        )
        .join(''),
    400,
  );
  const el = view(node);
  assert.deepStrictEqual(
    cases.map(([tag, style], i) => {
      const { width, height } = boxOf(el, `r${i}`);
      return [tag, style, width, height];
    }),
    cases,
  );
});

test("a quirks document's line of an image alone is the image's height, but a list item's and an atomic's with a margin keep the strut", async () => {
  // Quirks Mode Standard 3.3 (css-sizing/intrinsic-percent-replaced-006 and
  // -036); a list item keeps its line height (whatwg/quirks#38), and so does
  // a line an atomic with a margin down it is on (WPT's
  // quirks/line-height-limited-quirks-mode)
  const source = (doctype: string) =>
    `${doctype}<html><body style="margin:0;font:20px/1 monospace">` +
    '<div id="a"><canvas width="50" height="10"></canvas></div>' +
    '<li id="b" style="list-style:none"><canvas width="50" height="10"></canvas></li>' +
    '<div id="c"><canvas width="50" height="10" style="margin-top:1px"></canvas></div>' +
    '</body></html>';
  for (const [doctype, a] of [
    ['', 10],
    ['<!DOCTYPE html>', 20],
  ] as const) {
    const { node } = await render(source(doctype), 400, { scripting: true });
    const el = view(node);
    assert.deepStrictEqual(
      ['a', 'b', 'c'].map((id) => Math.round(boxOf(el, id).height)),
      [a, 20, 20],
      doctype || 'quirks',
    );
    cleanup();
  }
});

test("a quirks document's line of a <br> alone is the <br>'s line height, and a line of text all in spans the spans'", async () => {
  // Quirks Mode Standard 3.3, as all three engines have it (WPT's
  // css-inline/br-line-height-*-quirks): the block's strut holds a line
  // open only where the block holds text on it of its own, a `<br>` alone
  // on a line is as tall as its own line height, and one beside anything
  // else takes no room
  const source = (doctype: string) =>
    `${doctype}<html><body style="margin:0;font:20px/1 monospace">` +
    '<div id="z"><br style="line-height:5px"></div>' +
    '<div id="o"><br style="line-height:0"></div>' +
    '<div id="s"><br style="line-height:40px">X</div>' +
    '<div id="i" style="line-height:100px"><span style="line-height:20px">X</span>' +
    '<br><span style="line-height:40px">X</span></div>' +
    '<div id="r" style="line-height:30px">X<span style="line-height:10px">Y</span></div>' +
    '</body></html>';
  const heights = async (doctype: string) => {
    const { node } = await render(source(doctype), 400, { scripting: true });
    const el = view(node);
    const out = ['z', 'o', 's', 'i', 'r'].map((id) =>
      Math.round(boxOf(el, id).height),
    );
    cleanup();
    return out;
  };
  assert.deepStrictEqual(await heights(''), [5, 0, 60, 60, 30], 'quirks');
  const standard = await heights('<!DOCTYPE html>');
  assert.deepStrictEqual(
    [standard[0], standard[1], standard[3], standard[4]],
    [20, 20, 200, 30],
    'standards',
  );
});

test("a limited-quirks document's lines take the line height calculation quirk", async () => {
  // Quirks Mode Standard 3.3 applies in quirks and limited-quirks mode,
  // the parser's for a transitional or frameset doctype (HTML 13.2.6.4.1):
  // there was no limited-quirks mode, so such a document's lines kept the
  // strut (WPT's quirks/blocks-ignore-line-height, "almost standards mode")
  const source = (doctype: string) =>
    `${doctype}<html><body style="margin:0;font:20px/1 monospace">` +
    '<div id="z"><br style="line-height:5px"></div>' +
    '<div id="i" style="line-height:100px"><span style="line-height:20px">X</span>' +
    '<br><span style="line-height:40px">X</span></div>' +
    '</body></html>';
  const read = async (doctype: string) => {
    const { node } = await render(source(doctype), 400, { scripting: true });
    const el = view(node);
    const out = ['z', 'i'].map((id) => Math.round(boxOf(el, id).height));
    cleanup();
    return out;
  };
  for (const doctype of [
    '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN" "http://www.w3.org/TR/html4/loose.dtd">',
    '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "">',
  ]) {
    assert.deepStrictEqual(await read(doctype), [5, 60], doctype);
  }
});

test("a percentage of a vertical canvas's block size does not compress it at its narrowest", async () => {
  // css-sizing/intrinsic-percent-replaced-029 and -030 (csswg-drafts#12133):
  // its width is its block size, so a percentage of it leaves the canvas
  // its natural width in a `min-content` box, where it took it to nothing
  const { node } = await render(
    '<style>body{margin:0}canvas{writing-mode:vertical-rl}</style>' +
      '<div id="a" style="inline-size:min-content"><canvas id="ca" ' +
      'width="100" height="100" style="block-size:100%"></canvas></div>' +
      '<div id="b" style="inline-size:min-content"><canvas id="cb" ' +
      'width="200" height="200" style="max-block-size:50%"></canvas></div>',
  );
  const el = view(node);
  const size = (id: string) => {
    const { width, height } = boxOf(el, id);
    return [width, height];
  };
  assert.deepStrictEqual(
    [size('a')[0], size('ca'), size('b')[0], size('cb')],
    [100, [100, 100], 200, [100, 100]],
  );
});

test('a box sized by its content measures it with its own percentage padding taken off its height', async () => {
  // css-sizing/intrinsic-percent-replaced-012 and -013: the canvas is as
  // tall as the box's height less its padding, `100%` of the 25px around
  // it, and the box as wide as the canvas is through its ratio. With the
  // padding of nothing as the content was measured, the canvas took all 50
  // and the box was 200 wide.
  const { node } = await render(
    '<style>body{margin:0}.outer{width:25px;height:50px}' +
      '.inner{box-sizing:border-box;height:100%;padding-top:100%}' +
      'canvas{height:100%}</style>' +
      ['max-content', 'min-content']
        .map(
          (size, i) =>
            `<div class="outer"><div class="inner" id="i${i}" ` +
            `style="width:${size}"><canvas id="c${i}" width="40" ` +
            'height="10"></canvas></div></div>',
        )
        .join(''),
  );
  const el = view(node);
  for (const i of [0, 1]) {
    const inner = boxOf(el, `i${i}`);
    const canvas = boxOf(el, `c${i}`);
    assert.deepStrictEqual(
      [inner.width, inner.height, canvas.width, canvas.height],
      [100, 50, 100, 25],
      `#i${i}`,
    );
  }
});

test("a replaced box's content width is its natural width within what its least and greatest heights make of it", async () => {
  // a canvas 100px square under `min-height: 200px` is 200 wide through its
  // ratio, and a limit of its content's is that, not its own 100 (CSS
  // Sizing 4, 5.1; WPT's css-sizing/aspect-ratio/
  // replaced-element-intrinsic-contribution-transferred-min-width-001):
  // the float around it was 100 wide
  const float = (id: string, style: string) =>
    `<div id="${id}" style="float:left;clear:left">` +
    `<canvas width="100" height="100" style="min-height:200px;${style}">` +
    '</canvas></div>';
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      float('px', 'max-width:50px') +
      float('min', 'max-width:min-content') +
      float('max', 'max-width:max-content') +
      float('most', 'max-height:50px;max-width:min-content'),
  );
  const el = view(node);
  const width = (id: string) => boxOf(el, id).width;
  assert.strictEqual(width('px'), 50, 'a length of its own');
  assert.strictEqual(width('min'), 200, 'its least height through its ratio');
  assert.strictEqual(width('max'), 200);
  assert.strictEqual(width('most'), 200, 'the least winning');
});

test('a percentage of a size compresses a control along its line, and a canvas no keyword limit', async () => {
  // its narrowest is nothing (CSS Sizing 3, 5.2.2), and a range has no least
  // size across its line; every width and height is Chromium's
  const cases: [string, number, number][] = [
    ['<input type="range" style="width:50%;min-width:min-content">', 30, 16],
    ['<input type="range" style="width:50%;min-width:fit-content">', 60, 16],
    ['<input type="range" style="width:50%;min-width:max-content">', 129, 16],
    ['<input type="range" style="width:5px;min-width:min-content">', 129, 16],
    ['<input type="range" style="height:5px;min-height:min-content">', 129, 5],
    [
      '<canvas width="100" height="50" style="width:50%;min-width:min-content"></canvas>',
      100,
      50,
    ],
  ];
  const { node } = await render(
    '<style>body{margin:0}input{margin:0;display:block}canvas{display:block}' +
      'div{width:60px}</style>' +
      cases
        .map(
          ([html], i) =>
            `<div>${html.replace(' style', ` id="r${i}" style`)}</div>`,
        )
        .join(''),
    400,
  );
  const el = view(node);
  assert.deepStrictEqual(
    cases.map(([html], i) => {
      const { width, height } = boxOf(el, `r${i}`);
      return [html, width, height];
    }),
    cases,
  );
});

test('a percentage width compresses a control in what holds it, and a percentage greatest width does not', async () => {
  // CSS Sizing 3, 5.2.2, as Chrome, Firefox and Safari have a range: under
  // a percentage width it has no min-content size, which a grid's `auto`
  // column took as its natural 129; under `max-width: 50%` it keeps its
  // size, which it gave up in a box that shrinks to fit it (WPT's
  // css-sizing range-percent-intrinsic-size-1). Every width is Chromium's.
  const { node } = await render(
    '<style>body{margin:0}input{margin:0}' +
      '.h{display:inline-block;vertical-align:top}' +
      '.g{display:inline-grid;grid-template-columns:minmax(auto,30px);' +
      'place-items:start;vertical-align:top}</style>' +
      '<div id="h0" class="g"><input id="r0" type="range" ' +
      'style="width:50%;min-width:min-content"></div>' +
      // in a box too narrow for it, which it shrinks to fit only where it
      // gives up its size
      '<div class="h" style="width:30px"><div id="h1" class="h">' +
      '<input id="r1" type="range" style="max-width:50%"></div></div>' +
      '<div class="h" style="width:30px"><div id="h2" class="h">' +
      '<input id="r2" type="range" style="max-width:50%;' +
      'min-width:min-content"></div></div>',
    400,
  );
  const el = view(node);
  assert.deepStrictEqual(
    [0, 1, 2].map((i) => [boxOf(el, `h${i}`).width, boxOf(el, `r${i}`).width]),
    [
      [30, 15],
      [129, 64.5],
      [129, 129],
    ],
  );
});

metric(
  'a shape a <use> draws is styled where its copy is, from a sprite outside the drawing too',
  async () => {
    // A `<use>` draws a copy of what it names, in a tree of the copy's own
    // (SVG 2, 5.5.3, as Chrome has it): a rule is matched against the
    // original with nothing above what the `<use>` names, and the copy
    // inherits from the `<use>`. An icon sprite's `<symbol>` is outside the
    // drawing, in a hidden `<svg>` of them, so no rule reached it, and
    // every sprite icon was drawn from its attributes alone.
    const sq = (attrs = '') => `<rect width="10" height="10" ${attrs}/>`;
    const symbol = (id: string, inside: string, attrs = '') =>
      `<symbol id="${id}" viewBox="0 0 10 10" ${attrs}>${inside}</symbol>`;
    const use = (id: string, attrs = '') =>
      `<svg width="10" height="10"><use href="#${id}" ${attrs}/></svg>`;
    const sprite =
      '<svg class="sprite" style="display:none"><g></g>' +
      symbol('a', sq('class="ln"')) +
      symbol('b', sq('class="sp" fill="#00aa00"')) +
      symbol('c', sq('class="ho" fill="#00aa00"')) +
      symbol('d', sq()) +
      symbol('e', sq(), 'fill="#00aa00"') +
      '<g id="f" class="k">' +
      sq() +
      '</g>' +
      symbol('g', sq('class="v"')) +
      symbol('h', sq('class="cc"')) +
      symbol('i', sq('class="fc"')) +
      symbol('inner', sq('class="in"')) +
      symbol('j', '<use href="#inner"/>') +
      symbol('k', sq('fill="#00aa00"') + sq('class="hd" fill="#ff0000"')) +
      symbol('l', sq()) +
      symbol('o', sq('fill="#ff0000"'), 'class="dn"') +
      symbol('p', sq('fill="#ff0000"'), 'class="vh"') +
      '</svg>';
    const rows: [string, string, string][] = [
      [use('a'), '#00aa00', 'a rule that names the symbol above it'],
      [use('b'), '#00aa00', "and none that names the sprite's"],
      [`<div class="host">${use('c')}</div>`, '#00aa00', "nor the <use>'s"],
      [use('d'), '#00aa00', 'a rule on the symbol, inherited'],
      [use('e'), '#00aa00', "the symbol's own fill"],
      [use('f'), '#00aa00', 'a group of the sprite'],
      [
        `<div class="hv">${use('g')}</div>`,
        '#00aa00',
        "a variable, the <use>'s",
      ],
      [
        `<div style="color:#00aa00">${use('h')}</div>`,
        '#00aa00',
        "currentColor, the <use>'s",
      ],
      [use('i'), '#00aa00', 'the top of its tree is its first child'],
      [use('j'), '#00aa00', 'a <use> in the copy, and its copy'],
      [use('k'), '#00aa00', 'display: none in the copy'],
      [use('l'), '#000000', 'and no rule'],
      [use('o'), '#ffffff', 'a symbol a rule gives display: none'],
      [use('p'), '#ffffff', 'and one it hides'],
      // one of the drawing's own: its copy is not where it stands
      [
        '<svg class="x" width="10" height="10"><defs>' +
          sq('id="m" fill="#00aa00"') +
          '</defs><use href="#m"/></svg>',
        '#00aa00',
        'a rule that reaches the original alone',
      ],
      [
        '<svg class="y" width="10" height="10"><defs>' +
          sq('id="n"') +
          '</defs><use href="#n"/></svg>',
        '#00aa00',
        'a rule on the <use>, inherited',
      ],
    ];
    const { result } = await renderWithBytes(
      '<style>body{margin:0} svg{display:block}' +
        'symbol .ln{fill:#00aa00} .sprite .sp{fill:#ff0000}' +
        '.host .ho{fill:#ff0000} #d{fill:#00aa00} .k rect{fill:#00aa00}' +
        '.sprite{--c:#ff0000} .hv{--c:#00aa00} .v{fill:var(--c)}' +
        '.cc{fill:currentColor} symbol:first-child .fc{fill:#00aa00}' +
        '.in{fill:#00aa00} .hd{display:none} .dn{display:none}' +
        '.vh{visibility:hidden}' +
        '.x rect{fill:#ff0000} .y use{fill:#00aa00}</style>' +
        sprite +
        rows.map(([markup]) => markup).join(''),
      {},
    );
    for (const [i, [, colour, message]] of rows.entries()) {
      await expectPixel(result.ctx, 5, i * 10 + 5, colour, { message });
    }
  },
);

metric(
  'an SVG image fills the size it is drawn at, whatever its root says',
  async () => {
    // A root's width and height are what an image's intrinsic size is read
    // from. Drawn, it fills the size that sizing gave it, as every browser
    // draws one: `width="40%"` in an 80 by 100 area is all of it, where it
    // was drawn 32 wide and left `background-size: contain` two fifths
    // full. (CSS 2.1's background-intrinsic-006 asks for the old reading,
    // and no browser passes it.)
    const { result } = await renderWithBytes(
      '<style>body{margin:0}div{width:80px;height:100px;' +
        'background:#ffffff url(g.svg) no-repeat}' +
        '.c{background-size:contain}</style>' +
        '<div></div><div class="c"></div>',
      {
        'g.svg': svgBytes(
          `<svg ${SVG_NS} width="40%" height="60%">` +
            '<rect width="100%" height="100%" fill="#00ff00"/></svg>',
        ),
      },
    );
    const ctx = result.ctx;
    for (const [top, what] of [
      [0, 'no size of its own'],
      [100, 'contained'],
    ] as const) {
      await expectPixel(ctx, 30, top + 55, '#00ff00', { message: what });
      await expectPixel(ctx, 70, top + 10, '#00ff00', {
        message: `${what}: past two fifths of its width`,
      });
      await expectPixel(ctx, 10, top + 90, '#00ff00', {
        message: `${what}: past three fifths of its height`,
      });
    }
  },
);

metric('a viewBox of no height, or no width, draws nothing', async () => {
  // SVG: a zero extent disables the drawing, where a negative one is an
  // error and as though there were no viewBox. Both were read as no
  // viewBox, and the drawing filled its viewport.
  const { result } = await renderWithBytes(
    '<style>body{margin:0}div{width:80px;height:40px;' +
      'background:#ffffff url(z.svg) no-repeat}svg{display:block}</style>' +
      '<div></div>' +
      '<svg width="80" height="40" viewBox="0 0 0 8" preserveAspectRatio="none">' +
      '<rect width="100%" height="100%" fill="#ff0000"/></svg>' +
      '<svg width="80" height="40" viewBox="0 0 -8 8">' +
      '<rect width="100%" height="100%" fill="#0000ff"/></svg>',
    {
      'z.svg': svgBytes(
        `<svg ${SVG_NS} viewBox="0 0 8 0" preserveAspectRatio="none">` +
          '<rect width="100%" height="100%" fill="#ff0000"/></svg>',
      ),
    },
  );
  const ctx = result.ctx;
  await expectPixel(ctx, 40, 20, '#ffffff', { message: 'the image' });
  await expectPixel(ctx, 40, 60, '#ffffff', { message: 'the inline one' });
  await expectPixel(ctx, 40, 100, '#0000ff', {
    message: 'a negative extent is no viewBox, and draws',
  });
});

/** The part of a context the stand-ins for `SvgView.draw` below call. */
interface CanvasLike {
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  beginPath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  clip(): void;
}

/** A document of an inline SVG and a band after it, the band's colour
 *  given. */
function afterAnSvg(svg: string, band: string) {
  return h(
    'box',
    { style: { width: 200, flexDirection: 'column' } },
    h(Html, {
      source:
        '<style>body{margin:0}svg,div{display:block}</style>' +
        `${svg}<div style="height:20px;background:${band}"></div>`,
      partial: false,
    }),
  );
}

metric(
  'an inline SVG ntk cannot draw leaves the rest of the document drawn, and every frame after',
  async () => {
    // nextjs.org's icons: a root that sets `color: currentColor`, which
    // ntk reads as a colour named "currentColor", and a presentation
    // attribute that is a `var()`. ntk throws on both halfway through the
    // drawing, and the clip to the icon's box stayed on the window's
    // context: nothing past the icon was drawn, in that frame or any after.
    const icons =
      '<svg viewBox="0 0 16 16" width="16" height="16" style="color:currentColor">' +
      '<path fill="currentColor" d="M0 0h16v16H0z"/></svg>' +
      '<svg viewBox="0 0 6 6" width="7" height="7">' +
      '<path d="M0 0h6v6H0z" fill="var(--accents-3)"/></svg>';
    const result = await renderX11(afterAnSvg(icons, '#0000ff'), {
      width: 240,
      height: 100,
      fonts: FONTS!,
    });
    await expectPixel(result.ctx, 100, 33, '#0000ff', {
      message: 'the band after the icons',
    });
    await act(() => result.rerender(afterAnSvg(icons, '#ff0000')));
    await expectPixel(result.ctx, 100, 33, '#ff0000', {
      message: 'and a frame after that',
    });
  },
);

metric(
  'a drawing that throws with saves open is unwound to where it began',
  async (t) => {
    // Whatever throws out of `SvgView`, however deep: the saves it made and
    // did not restore are restored after it, the clip and the transform it
    // left with them, and what follows is drawn where it is.
    const SvgView = (
      ntk as unknown as {
        SvgView: { prototype: { draw(ctx: unknown): void } };
      }
    ).SvgView;
    t.mock.method(SvgView.prototype, 'draw', (ctx: CanvasLike) => {
      ctx.save();
      ctx.translate(50, 0);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, 1, 1);
      ctx.clip();
      throw new Error('a drawing ntk cannot read');
    });
    const svg = '<svg width="10" height="10"></svg>';
    const result = await renderX11(afterAnSvg(svg, '#0000ff'), {
      width: 240,
      height: 100,
      fonts: FONTS!,
    });
    await expectPixel(result.ctx, 5, 20, '#0000ff', {
      message: 'from the left edge, unclipped',
    });
    await act(() => result.rerender(afterAnSvg(svg, '#ff0000')));
    await expectPixel(result.ctx, 5, 20, '#ff0000', {
      message: 'and in a frame after',
    });
  },
);

test('a drawing on a context lent at an alpha is drawn at a fraction of it', (t) => {
  // SvgView sets `globalAlpha` to each mark's own, from 1 at its root, and
  // a native context fades an element a thing at a time where no group
  // goes on a surface: reactmelbourne.com's grain, a full-window rect at
  // `opacity: .025`, drew the whole window black on macOS
  const SvgView = (
    ntk as unknown as {
      SvgView: { prototype: { draw(ctx: unknown): void } };
    }
  ).SvgView;
  const seen: number[] = [];
  const raw = {
    globalAlpha: 0.25,
    stack: [] as number[],
    save() {
      this.stack.push(this.globalAlpha);
    },
    restore() {
      this.globalAlpha = this.stack.pop() ?? this.globalAlpha;
    },
    beginPath() {},
    rect() {},
    clip() {},
    fill() {
      seen.push(this.globalAlpha);
    },
  };
  t.mock.method(SvgView.prototype, 'draw', (ctx: typeof raw) => {
    ctx.save();
    ctx.globalAlpha = 0.5;
    seen.push(ctx.globalAlpha);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fill();
    ctx.restore();
  });
  const svg = parseDocument(
    '<svg viewBox="0 0 10 10" width="10" height="10"><rect width="10" height="10"/></svg>',
  ).children[0] as Element;
  inlineDrawing(svg).draw(raw, 0, 0, 10, 10, 1);
  // what it reads is what it set, and what it draws is a fraction of what
  // it was lent at; and the alpha is the lender's again after it
  assert.deepStrictEqual(seen, [0.5, 0.125, 0.25]);
  assert.strictEqual(raw.globalAlpha, 0.25);
});

metric('a drawing restores none of what it did not save', async (t) => {
  // A restore past a drawing's own saves would take its caller's: the
  // clip of the box the drawing is in, which the box after it — painted
  // after it, a replaced element in its place — is cut to
  const SvgView = (
    ntk as unknown as {
      SvgView: { prototype: { draw(ctx: unknown): void } };
    }
  ).SvgView;
  t.mock.method(SvgView.prototype, 'draw', (ctx: CanvasLike) => {
    for (let i = 0; i < 4; i += 1) ctx.restore();
  });
  const result = await renderX11(
    afterAnSvg(
      '<div style="overflow:hidden;height:15px">' +
        '<svg width="10" height="10"></svg>' +
        '<svg width="10" height="40" style="background:#ff0000"></svg></div>',
      '#0000ff',
    ),
    { width: 240, height: 100, fonts: FONTS! },
  );
  await expectPixel(result.ctx, 5, 12, '#ff0000', { message: 'inside' });
  await expectPixel(result.ctx, 5, 25, '#0000ff', { message: 'the band' });
  await expectPixel(result.ctx, 5, 42, '#ffffff', {
    message: 'the box still clips what it holds',
  });
});

/** What `SvgView.draw` was handed, each time a drawing was drawn. */
interface DrawCall {
  /** The context's transform as the drawing began. */
  matrix: { a: number; b: number; c: number; d: number };
  opts: {
    surface?: (w: number, h: number) => { destroy?(): void } | null;
    font?: unknown;
  };
}

function recordDraws(t: { mock: { method: typeof test.mock.method } }) {
  const SvgView = (
    ntk as unknown as {
      SvgView: { prototype: { draw(...args: unknown[]): void } };
    }
  ).SvgView;
  const calls: DrawCall[] = [];
  t.mock.method(
    SvgView.prototype,
    'draw',
    (ctx: { getTransform(): DrawCall['matrix'] }, ...rest: unknown[]) => {
      calls.push({
        matrix: ctx.getTransform(),
        opts: (rest[4] ?? {}) as DrawCall['opts'],
      });
    },
  );
  return calls;
}

metric(
  "an inline drawing's text is set in its box's font, and a mask in it is drawn on the document's surfaces",
  async (t) => {
    // bun.sh's badge names its family as `var(--font-sans)`, which only
    // the page around it can answer, and a browser sets a drawing's text
    // in the page's font where it names none; at 2x the size is still the
    // CSS pixels a user unit is
    const calls = recordDraws(t);
    await renderX11(
      h(
        'box',
        { style: { width: 200, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0;font:italic 600 20px "Font Awesome 6 Free", serif}</style>' +
            '<svg width="40" height="20"><text y="15">x</text></svg>',
          partial: false,
        }),
      ),
      { width: 240, height: 100, fonts: FONTS!, scale: 2 },
    );
    await waitFor(() => assert.ok(calls.length > 0, 'drawn'));
    const { opts } = calls[calls.length - 1];
    assert.deepStrictEqual(opts.font, {
      // quoted, or a context's parser drops the whole shorthand at the 6
      family: '"Font Awesome 6 Free", serif',
      size: 20,
      weight: 600,
      style: 'italic',
    });
    // what a masked element in the drawing is drawn on: the document's
    // own, since a macOS context has no surface of ntk's to make
    assert.strictEqual(typeof opts.surface, 'function');
    const surface = opts.surface!(4, 4);
    assert.ok(surface, 'a surface');
    surface.destroy?.();
  },
);

metric(
  'a turned drawing with text in it is drawn level on a surface where the context turns no glyphs',
  async (t) => {
    // ntk sets a glyph as it was shaped, where the matrix puts it: drawn
    // through the matrix, bun.sh's rotated badge kept its words level.
    // A drawing of paths alone is still drawn through it.
    const calls = recordDraws(t);
    await renderX11(
      h(
        'box',
        { style: { width: 200, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body{margin:0}svg{display:block;transform:rotate(30deg)}</style>' +
            '<svg width="40" height="20"><text y="15">x</text></svg>' +
            '<svg width="40" height="20"><path d="M0 0h40v20z"/></svg>',
          partial: false,
        }),
      ),
      { width: 240, height: 100, fonts: FONTS! },
    );
    await waitFor(() => assert.ok(calls.length >= 2, 'both drawn'));
    const [text, paths] = calls.slice(-2);
    assert.strictEqual(text.matrix.b, 0, 'the text drawn level, on a surface');
    assert.ok(
      Math.abs(paths.matrix.b - 0.5) < 1e-6,
      'the paths through the turn',
    );
  },
);

/** A document of drawings, laid out from the window's corner. */
const ALONE = '<style>body{margin:0;background:#fff}svg{display:block}</style>';

/** How many of a region's pixels are within `tolerance` of a colour, in
 *  each channel. */
async function pixelsNear(
  ctx: unknown,
  region: { x: number; y: number; width: number; height: number },
  colour: [number, number, number],
  tolerance = 24,
): Promise<number> {
  const px = await pixelsIn(ctx, region);
  let n = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (
      Math.abs(px[i] - colour[0]) <= tolerance &&
      Math.abs(px[i + 1] - colour[1]) <= tolerance &&
      Math.abs(px[i + 2] - colour[2]) <= tolerance
    ) {
      n += 1;
    }
  }
  return n;
}

/** The `<foreignObject>`s a document's last build made a tree for. */
function foreignOf(node: DrawnNode): Map<unknown, unknown> | undefined {
  return (
    view(node) as unknown as { _tree: { foreign?: Map<unknown, unknown> } }
  )._tree.foreign;
}

metric(
  'a shape a pattern fills is filled with its tile, as a diagram editor draws its grid',
  async () => {
    // SVG 2, 14.3: a `<pattern>`'s tile repeated across the plane from its
    // corner. draw.io's grid is a pattern of two lines filling the pane, and
    // drew nothing, as `SvgView` drew no pattern before ntk 8.27.0
    const { result } = await render(
      ALONE +
        '<svg width="80" height="40"><defs>' +
        '<pattern id="dots" width="10" height="10" patternUnits="userSpaceOnUse">' +
        '<rect width="5" height="5" fill="#ff0000"/></pattern>' +
        '<pattern id="grid" width="10" height="10" patternUnits="userSpaceOnUse">' +
        '<path d="M 10 0 L 0 0 0 10" fill="none" stroke="#0000ff" stroke-width="2"/>' +
        '</pattern></defs>' +
        '<rect width="40" height="40" fill="url(#dots)"/>' +
        '<rect x="40" width="40" height="40" fill="url(#grid)"/></svg>',
      100,
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 2, 2, '#ff0000', { message: 'the first tile' });
    await expectPixel(ctx, 32, 22, '#ff0000', { message: 'a tile across' });
    await expectPixel(ctx, 7, 7, '#ffffff', { message: 'between the dots' });
    await expectPixel(ctx, 37, 37, '#ffffff', { message: 'the last gap' });
    await expectPixel(ctx, 60, 5, '#0000ff', { message: "a grid's line down" });
    await expectPixel(ctx, 55, 20, '#0000ff', { message: 'and across' });
    await expectPixel(ctx, 65, 15, '#ffffff', { message: 'inside a cell' });
  },
);

metric(
  "a percentage in a pattern's tile is of the viewport, with no other length in the drawing to work out",
  async () => {
    // SVG 2, 7.10 (WPT's svg/pservers/reftests/pattern-text-01, down since
    // #4636 draws a stretched drawing's text with its fill): `width="8%"` in
    // a tile was 8 user units, a sliver of it
    const { result } = await render(
      ALONE +
        '<svg width="100" height="100" viewBox="0 0 1000 300" preserveAspectRatio="none"><defs>' +
        '<pattern id="p" width="20%" height="20%" patternUnits="userSpaceOnUse">' +
        '<rect width="15%" height="15%" fill="#ff0000"/></pattern></defs>' +
        '<rect width="1000" height="300" fill="url(#p)"/></svg>',
      100,
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 2, 2, '#ff0000');
    await expectPixel(ctx, 13, 13, '#ff0000', { message: 'all of the tile' });
    await expectPixel(ctx, 53, 33, '#ff0000', { message: 'and of the next' });
    await expectPixel(ctx, 17, 5, '#ffffff', { message: 'between two' });
    await expectPixel(ctx, 5, 17, '#ffffff', { message: 'and down' });
  },
);

metric(
  'a hidden foreignObject draws what in it is visible, and nothing that inherits it hidden',
  async (t) => {
    withForeignObjects(t);
    // WPT's foreign-object-visibility-hidden-visible-content: `SvgView`
    // draws nothing hidden and handed no hidden object over, so a
    // `visibility: visible` inside it was not drawn
    const { result } = await render(
      ALONE +
        '<svg width="160" height="40">' +
        '<foreignObject width="40" height="40" visibility="hidden">' +
        '<div style="width:20px;height:20px;background:#ff0000"></div>' +
        '<div style="visibility:visible;width:20px;height:20px;background:#00aa00"></div>' +
        '</foreignObject>' +
        '<g visibility="hidden"><foreignObject x="80" width="40" height="40">' +
        '<div style="visibility:visible;width:20px;height:20px;background:#00aa00"></div>' +
        '</foreignObject></g></svg>',
      200,
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 10, 10, '#ffffff', { message: 'what is hidden' });
    await expectPixel(ctx, 10, 30, '#00aa00', { message: 'what is visible' });
    await expectPixel(ctx, 90, 10, '#00aa00', {
      message: 'in an object in a hidden group',
    });
  },
);

test('what blends in a foreignObject meets what it holds, and an object that blends or is filtered is drawn with its HTML', async (t) => {
  // CSS Compositing 1, 3.2, and WPT's svg/extensibility/foreignObject/
  // isolation-with-svg and svg/render/reftests/blending-svg-foreign-object:
  // the first was blended with the drawing behind the object, and the
  // second drew none of its HTML
  withForeignObjects(t);
  const { result } = await render(
    ALONE +
      '<div style="background:#008000;width:160px;height:40px"><svg width="160" height="40" style="display:block">' +
      '<rect width="40" height="40" fill="#ffff00"/>' +
      '<foreignObject width="40" height="40"><svg width="40" height="40">' +
      '<rect width="40" height="40" style="fill:#00ff00;mix-blend-mode:difference"/></svg></foreignObject>' +
      '<foreignObject x="80" width="40" height="40" style="mix-blend-mode:multiply">' +
      '<div style="width:40px;height:40px;background:#ff0000"></div></foreignObject>' +
      '</svg></div>',
    200,
  );
  await expectPixel(result.ctx, 20, 20, '#00ff00', {
    message: 'a difference with nothing',
  });
  await expectPixel(result.ctx, 100, 20, '#000000', {
    message: 'red multiplied by the green under the object',
  });
  await expectPixel(result.ctx, 60, 20, '#008000', {
    message: 'between them',
  });
});

test('a filtered foreignObject is read whole, whatever part of the window the paint that reads it repaints', async (t) => {
  // WPT's svg/extensibility/foreignObject/filter-repaint, one run in three:
  // the HTML was cut to the paint's damage on the surface the filter reads,
  // and a paint beside it left the object drawn from an empty one
  withForeignObjects(t);
  const { result, node } = await render(
    ALONE +
      '<div style="position:relative;width:160px;height:40px"><svg width="160" height="40" style="display:block">' +
      '<filter id="f"><feOffset dx="0"/></filter>' +
      '<foreignObject width="40" height="40" filter="url(#f)">' +
      '<div style="width:40px;height:40px;background:#ff0000"></div></foreignObject></svg>' +
      '<div id="over" style="position:absolute;left:120px;top:0;width:20px;height:20px;background:#0000ff"></div></div>',
    200,
  );
  await waitForPixel(result.ctx, 20, 20, '#ff0000', { message: 'filtered' });
  const el = view(node);
  const over = findById(el.document, 'over') as unknown as Element;
  over.attribs.style = over.attribs.style!.replace('#0000ff', '#008000');
  await act(() =>
    el.touchDocument([
      { type: 'attributes', target: over, attributeName: 'style' },
    ]),
  );
  await waitForPixel(result.ctx, 130, 10, '#008000', { message: 'beside it' });
  await waitFor(() => {
    const store = (el as unknown as { _filtered: { busy: boolean } })._filtered;
    assert.ok(!store.busy, 'the read is in');
  });
  await act();
  await expectPixel(result.ctx, 20, 20, '#ff0000', {
    message: 'still filtered from all of it',
  });
});

test('a page asking whether a filtered foreignObject has painted reads nothing of it', async (t) => {
  // paint timing draws a drawing on a context that records what it fills,
  // which asked for the filter's read as a paint does: of an object with no
  // HTML, which the paint after it kept
  withForeignObjects(t);
  const { result, node } = await render(
    ALONE +
      '<svg width="160" height="40" style="display:block">' +
      '<filter id="f"><feOffset dx="0"/></filter>' +
      '<foreignObject width="40" height="40" filter="url(#f)">' +
      '<div id="in" style="width:40px;height:40px;background:#ff0000"></div></foreignObject></svg>',
    200,
  );
  await waitForPixel(result.ctx, 20, 20, '#ff0000', { message: 'filtered' });
  const el = view(node);
  const inside = findById(el.document, 'in') as unknown as Element;
  inside.attribs.style = inside.attribs.style!.replace('#ff0000', '#008000');
  await act(() => {
    el.touchDocument([
      { type: 'attributes', target: inside, attributeName: 'style' },
    ]);
    el.paintTiming();
  });
  await waitForPixel(result.ctx, 20, 20, '#008000', {
    message: 'filtered from what it holds now',
  });
});

test("a percentage height in a foreignObject is of the object's height", async (t) => {
  withForeignObjects(t);
  // what an object holds is laid out in its rectangle, as Chromium has it
  // (WPT's mask-image-svg-foreignobject-zoomed): it came to nothing
  const { result } = await render(
    ALONE +
      '<svg width="100" height="100">' +
      '<foreignObject x="10" y="10" width="60" height="60">' +
      '<div style="width:100%;height:100%;background:#0000ff"></div>' +
      '</foreignObject></svg>',
    200,
  );
  await expectPixel(result.ctx, 40, 60, '#0000ff', {
    message: 'the object filled',
  });
});

metric(
  "a rule that names a drawing's element by its type reaches it, whichever element of SVG it is",
  async (t) => {
    withForeignObjects(t);
    // the types a rule could reach into a drawing by were a list with no
    // `foreignObject`, `textPath`, paint server or filter primitive in it,
    // and such a rule said nothing
    const { result } = await render(
      ALONE +
        '<style>foreignObject{opacity:0}feFlood{flood-color:#00ff00}' +
        'pattern{transform:translateX(10px)}</style>' +
        '<svg width="120" height="40"><defs>' +
        '<filter id="f" x="0" y="0" width="1" height="1"><feFlood/></filter>' +
        '<pattern id="p" width="20" height="40" patternUnits="userSpaceOnUse">' +
        '<rect width="10" height="40" fill="#0000ff"/></pattern></defs>' +
        '<foreignObject width="40" height="40">' +
        '<div style="background:#ff0000;height:40px"></div></foreignObject>' +
        '<rect x="40" width="40" height="40" fill="#ff0000" filter="url(#f)"/>' +
        '<rect x="80" width="40" height="40" fill="url(#p)"/></svg>',
      200,
    );
    const { ctx } = result;
    await waitForPixel(ctx, 60, 20, '#00ff00', { message: 'the flood' });
    await expectPixel(ctx, 20, 20, '#ffffff', { message: 'the object' });
    await expectPixel(ctx, 85, 20, '#ffffff', { message: 'the pattern moved' });
    await expectPixel(ctx, 95, 20, '#0000ff', { message: 'by a tile’s half' });
  },
);

metric(
  'a masked foreignObject is drawn wherever in the page its drawing is',
  async (t) => {
    withForeignObjects(t);
    // A masked element is drawn on a surface of its own, from its corner,
    // and an object on it was cut to the part of the window being painted:
    // in a drawing far from the window's corner, the paint its mask's image
    // asked for as it landed drew nothing (WPT's mask-clip-5)
    const image = svgBytes(
      `<svg ${SVG_NS} width="50" height="50">` +
        '<rect width="50" height="50" fill="#0000ff"/></svg>',
    );
    const { ctx } = await renderX11(
      h(Html, {
        source:
          '<style>foreignObject{mask-image:url(m.svg);mask-clip:fill-box;' +
          'mask-origin:fill-box;mask-repeat:no-repeat}</style>' +
          '<svg width="200" height="200" style="position:absolute;' +
          'left:220px;top:10px"><foreignObject x="50" y="50" width="150" ' +
          'height="150"><div style="background:#00ff00;height:150px"></div>' +
          '</foreignObject></svg>',
        partial: false,
        onResource: async () => {
          await new Promise((go) => setTimeout(go, 20));
          return { kind: 'image' as const, bytes: image };
        },
      }),
      { width: 440, height: 440, fonts: FONTS! },
    );
    await waitForPixel(ctx, 290, 80, '#00ff00', { message: 'drawn' });
    await expectPixel(ctx, 360, 80, '#ffffff', { message: 'and masked' });
  },
);

metric(
  "a foreignObject's HTML is laid out in the object's box and drawn there",
  async (t) => {
    withForeignObjects(t);
    // SVG 2, 23.2: what a `<foreignObject>` holds is HTML, a formatting
    // context of the object's size at the object's place in the drawing.
    // It drew nothing: an inline drawing is one replaced box, and
    // `SvgView` draws nothing of an object. Mermaid's labels are these.
    const { result, node } = await render(
      ALONE +
        '<svg width="160" height="100">' +
        '<rect width="160" height="100" fill="#ddeeff"/>' +
        '<foreignObject x="20" y="10" width="120" height="60">' +
        '<div style="background:#00ff00;height:20px"></div>' +
        '<p style="margin:0;color:#000000;font:16px/18px sans-serif">Hello there world</p>' +
        '</foreignObject></svg>',
      200,
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 25, 15, '#00ff00', { message: 'its first block' });
    await expectPixel(ctx, 135, 28, '#00ff00', {
      message: 'as wide as the object',
    });
    await expectPixel(ctx, 15, 15, '#ddeeff', { message: 'left of it' });
    await expectPixel(ctx, 145, 15, '#ddeeff', { message: 'right of it' });
    await expectPixel(ctx, 25, 8, '#ddeeff', { message: 'above it' });
    // its text, in the 120 pixels the object is wide: two lines of it
    const first = await pixelsNear(
      ctx,
      { x: 20, y: 30, width: 120, height: 18 },
      [0, 0, 0],
      64,
    );
    const second = await pixelsNear(
      ctx,
      { x: 20, y: 48, width: 120, height: 18 },
      [0, 0, 0],
      64,
    );
    assert.ok(first > 20, `its first line is drawn (${first})`);
    assert.ok(second > 10, `and the words that wrapped (${second})`);
    assert.strictEqual(foreignOf(node)?.size, 1);
  },
);

metric(
  "an inline svg's overflow attribute shows what it draws past its box, and a foreignObject sized by a percentage lays its HTML out across it",
  async (t) => {
    withForeignObjects(t);
    // SVG 2, 6.6: `overflow` is a presentation attribute, over the UA
    // sheet's `svg:not(:root) { overflow: hidden }`, and an outermost
    // `<svg>`'s is its box's, which its drawing is cut by. It was no
    // attribute of the cascade's, and every drawing was cut. A
    // foreignObject's `width` is a presentation attribute too, and its HTML
    // still laid out at the percentage of the viewport, not of itself
    const { result } = await render(
      ALONE +
        '<div style="padding:10px">' +
        '<svg width="40" height="40" overflow="visible">' +
        '<rect width="80" height="10" fill="#ff0000"/>' +
        '<foreignObject y="20" width="50%" height="20">' +
        '<div style="background:#00ff00;height:20px"></div>' +
        '</foreignObject></svg></div>',
      200,
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 15, 15, '#ff0000', { message: 'inside the box' });
    await expectPixel(ctx, 80, 15, '#ff0000', { message: 'past its right' });
    await expectPixel(ctx, 25, 35, '#00ff00', { message: "the object's HTML" });
    await expectPixel(ctx, 35, 35, '#ffffff', { message: 'past its half' });
  },
);

metric(
  "a foreignObject's HTML has no canvas of its own, in a document of the other scheme",
  async (t) => {
    withForeignObjects(t);
    // A document whose scheme is not the palette's is drawn on an opaque
    // canvas of its own (`paintDocument`); what an object holds is drawn
    // as a document is, and its canvas would have hidden the drawing
    // under it. Its own background is still drawn.
    const { result } = await render(
      ALONE +
        '<style>:root{color-scheme:dark}</style>' +
        '<svg width="160" height="60">' +
        '<rect width="160" height="60" fill="#ddeeff"/>' +
        '<foreignObject width="160" height="30">' +
        '<div style="height:10px;width:20px;background:#00ff00"></div>' +
        '</foreignObject>' +
        '<foreignObject y="30" width="160" height="30" ' +
        'style="background:#ff00ff"></foreignObject>' +
        '</svg>',
      200,
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 10, 5, '#00ff00', { message: 'what it holds' });
    await expectPixel(ctx, 80, 20, '#ddeeff', {
      message: 'the drawing, under the rest of it',
    });
    await expectPixel(ctx, 80, 45, '#ff00ff', {
      message: "an object's own background",
    });
  },
);

metric(
  "a switch draws a foreignObject that asks for SVG 1.1's Extensibility, ahead of its fallback",
  async (t) => {
    withForeignObjects(t);
    // draw.io's exports: the object in a group that asks for the feature,
    // in a `<switch>` ahead of a `<text>` for a renderer without it, which
    // was the one drawn here
    const { result } = await render(
      ALONE +
        '<svg width="160" height="40"><switch>' +
        '<g requiredFeatures="http://www.w3.org/TR/SVG11/feature#Extensibility">' +
        '<foreignObject width="160" height="40">' +
        '<div style="background:#00ff00;height:40px"></div>' +
        '</foreignObject></g>' +
        '<rect width="160" height="40" fill="#ff0000"/>' +
        '</switch></svg>',
      200,
    );
    await expectPixel(result.ctx, 80, 20, '#00ff00', {
      message: 'the object, and not the fallback after it',
    });
  },
);

metric(
  'a switch draws a foreignObject whose requiredExtensions names the namespaces the document draws there, and passes over one naming another',
  async (t) => {
    withForeignObjects(t);
    // SVG 1.1, 5.8.4: HTML and MathML are drawn in an object, so naming
    // their namespaces holds, as WPT's mathml required-extensions-2 asks
    const { result } = await render(
      ALONE +
        '<svg width="160" height="80"><switch>' +
        '<foreignObject width="160" height="40" ' +
        'requiredExtensions="http://www.w3.org/1998/Math/MathML">' +
        '<div style="background:#00ff00;height:40px"></div></foreignObject>' +
        '<rect width="160" height="40" fill="#ff0000"/>' +
        '</switch><switch>' +
        '<foreignObject y="40" width="160" height="40" ' +
        'requiredExtensions="http://example.com/unknown">' +
        '<div style="background:#ff0000;height:40px"></div></foreignObject>' +
        '<rect y="40" width="160" height="40" fill="#0000ff"/>' +
        '</switch></svg>',
      200,
    );
    await expectPixel(result.ctx, 80, 20, '#00ff00', {
      message: 'the object a known extension asks for',
    });
    await expectPixel(result.ctx, 80, 60, '#0000ff', {
      message: 'the fallback after one an unknown extension asks for',
    });
  },
);

metric(
  'where SvgView hands no foreignObject over, none is built, and a switch draws its fallback',
  async (t) => {
    // an ntk from before the hook (sidorares/ntk#549): an object draws
    // nothing, as it did, and nothing is built or laid out for it
    if (drawsForeignObjects()) {
      t.skip('this ntk hands an object over');
      return;
    }
    const source =
      ALONE +
      '<svg width="160" height="40"><switch>' +
      '<foreignObject width="160" height="20" ' +
      'requiredFeatures="http://www.w3.org/TR/SVG11/feature#Extensibility">' +
      '<div style="background:#00ff00;height:40px"></div></foreignObject>' +
      '<rect width="160" height="40" fill="#ff0000"/>' +
      '</switch></svg>';
    const { result, node } = await render(source, 200);
    assert.strictEqual(foreignOf(node), undefined, 'none built');
    await expectPixel(result.ctx, 80, 10, '#ff0000', {
      message: 'the fallback',
    });
    // and the stand-in for the hook is one the view is asked about
    withForeignObjects(t);
    assert.ok(drawsForeignObjects(), 'the hook, found where it is');
  },
);

test('a document with no foreignObject builds none', async () => {
  // what every walk over them asks first, so a page of icons pays nothing
  const { node } = await render(
    '<svg width="10" height="10"><rect width="10" height="10"/></svg><p>x</p>',
  );
  assert.strictEqual(foreignOf(node), undefined);
});

metric(
  "a foreignObject's HTML is drawn through the drawing's viewBox and transforms",
  async (t) => {
    withForeignObjects(t);
    // A user unit is a CSS pixel of what the object holds, so a `viewBox`
    // that doubles the drawing doubles it, and a `rotate()` on a group
    // around it turns it: a picture of it, on a surface, where the context
    // sets glyphs as they were shaped (ntk's)
    const { result } = await render(
      ALONE +
        '<svg width="160" height="100" viewBox="0 0 80 50">' +
        '<foreignObject x="10" y="5" width="60" height="30">' +
        '<div style="background:#00ff00;height:10px"></div>' +
        '<div style="background:#0000ff;height:5px;width:20px"></div>' +
        '</foreignObject></svg>' +
        '<svg width="160" height="160">' +
        '<g transform="rotate(90 80 80)">' +
        '<foreignObject x="20" y="60" width="120" height="40">' +
        '<div style="background:#ff00ff;height:10px"></div>' +
        '<p style="margin:0;color:#000000">Turned</p>' +
        '</foreignObject></g></svg>',
      200,
    );
    const ctx = result.ctx;
    // the first drawing: the object at (20, 10), 120 by 60, its blocks
    // 20 and 10 tall
    await expectPixel(ctx, 25, 15, '#00ff00', { message: 'scaled: its top' });
    await expectPixel(ctx, 135, 28, '#00ff00', {
      message: 'scaled: as wide as the object, twice over',
    });
    await expectPixel(ctx, 25, 35, '#0000ff', {
      message: 'scaled: its second block, under the first',
    });
    await expectPixel(ctx, 65, 35, '#ffffff', {
      message: 'scaled: forty wide, and no wider',
    });
    // the second, 100 down: (x, y) turned about (80, 80) is (160 - y, x)
    await expectPixel(ctx, 95, 100 + 30, '#ff00ff', {
      message: 'turned: its first block runs down the drawing',
    });
    await expectPixel(ctx, 95, 100 + 130, '#ff00ff', {
      message: 'turned: all of its length',
    });
    await expectPixel(ctx, 50, 100 + 30, '#ffffff', {
      message: 'turned: and not across it',
    });
    const text = await pixelsNear(
      ctx,
      { x: 60, y: 100 + 20, width: 30, height: 120 },
      [0, 0, 0],
      96,
    );
    assert.ok(text > 20, `turned: its text, beside the block (${text})`);
  },
);

metric(
  "a drawing's text is drawn on its path, to its textLength, and turned with what it is in",
  async () => {
    // WPT's svg/text/reftests lengthAdjust-large-font, textpath-* and
    // url-reference-local-textpath: ntk's `SvgView` sets a `<textPath>` as a
    // line from the corner, no `textLength`, and glyphs level in a group
    // that turns them
    const { result } = await render(
      ALONE +
        '<svg width="200" height="100"><text font-size="20">' +
        '<textPath path="M 50 0 V 100">MMMM</textPath></text></svg>' +
        '<svg width="200" height="40"><text x="10" y="30" font-size="20"' +
        ' textLength="180" lengthAdjust="spacingAndGlyphs">MM</text></svg>' +
        '<svg width="200" height="100"><g transform="translate(50 0) rotate(90)">' +
        '<text font-size="20">MMMM</text></g></svg>',
      200,
    );
    const ink = (x: number, y: number, width: number, height: number) =>
      pixelsNear(result.ctx, { x, y, width, height }, [0, 0, 0], 96);
    // down the path, their tops to its right
    assert.ok((await ink(50, 0, 16, 75)) > 100, 'on its path');
    assert.equal(await ink(70, 0, 130, 100), 0, 'and not across');
    assert.equal(await ink(0, 0, 48, 100), 0, 'on one side of it');
    // each of two as wide as half its length
    assert.ok((await ink(100, 100, 90, 40)) > 100, 'as long as it says');
    // and as the first, by a transform
    assert.ok((await ink(50, 140, 16, 75)) > 100, 'turned');
    assert.equal(await ink(70, 140, 130, 100), 0, 'with its group');
  },
);

metric(
  "a drawing's text in more than one element is ordered as one line, a letter that runs from right to left in either",
  async () => {
    // WPT's tspan-opacity-mixed-direction: each element's run was ordered by
    // itself, so the second's letter was drawn after its Latin
    const drawn = async (text: string, style = '') => {
      const { result, node } = await render(
        `${ALONE}<svg width="200" height="60"><text x="20" y="40" font-size="30" style="${style}">${text}</text></svg>`,
        200,
      );
      const pixels = await snapshot(result, view(node));
      await cleanup();
      return pixels;
    };
    const red = (s: string) => `<tspan fill="#ff0000">${s}</tspan>`;
    const ours = await drawn(`${red('a\u05d1')}\u05d2b`);
    // the same characters where the eye has them, each run set as written
    const theirs = await drawn(
      `${red('a')}\u05d2${red('\u05d1')}b`,
      'unicode-bidi: bidi-override',
    );
    const single = await drawn(`a\u05d1\u05d2b`);
    assert.ok(bytesApart(ours, single) > 0, 'in its colours');
    assert.strictEqual(bytesApart(ours, theirs), 0, 'in the order it is read');
    // and an element's own override orders what it holds
    assert.strictEqual(
      bytesApart(
        await drawn(
          'M<tspan style="unicode-bidi: bidi-override; direction: rtl">\u05d1ab</tspan>i',
        ),
        await drawn('M<tspan>ba\u05d1</tspan>i', 'unicode-bidi: bidi-override'),
      ),
      0,
      'turned round by its style',
    );
  },
);

metric(
  "a gradient's stops are its own colour, mixed in the space it says from its focal radius out, a pattern with no tile paints nothing, and a shape is painted in its paint-order",
  async () => {
    // WPT's svg/pservers stop-color-currentcolor-dynamic-001,
    // gradient-color-interpolation, gradient-objectBoundingBox-absolute-units,
    // radialgradient-basic-002 and pattern-inheritance-template-pattern-removed
    // and svg/painting paint-order-001: ntk's `SvgView` reads none of it
    const { result } = await render(
      ALONE +
        '<style>svg{color:#0000ff}.o{paint-order:stroke}</style>' +
        '<svg width="200" height="140"><defs>' +
        '<linearGradient id="ink" color="#00ff00"><stop stop-color="currentcolor"/></linearGradient>' +
        '<linearGradient id="light" color-interpolation="linearRGB"><stop stop-color="#000000"/><stop offset="1" stop-color="#ffffff"/></linearGradient>' +
        '<linearGradient id="inch" x2="1in"><stop stop-color="#ff0000"/><stop offset="1" stop-color="#ffffff"/></linearGradient>' +
        '<radialGradient id="focal" fr="25%"><stop stop-color="#ff00ff"/><stop offset="0" stop-color="#00ff00"/><stop offset="1" stop-color="#00ff00"/></radialGradient>' +
        '<pattern id="none" href="#gone"/>' +
        '<pattern id="flat" width="10" height="10" viewBox="0 0 0 5"><rect width="9" height="9" fill="#ff0000"/></pattern>' +
        '</defs>' +
        '<rect width="20" height="20" fill="url(#ink)"/>' +
        '<rect x="40" width="100" height="20" fill="url(#light)"/>' +
        '<rect y="40" width="20" height="20" fill="url(#inch)"/>' +
        '<rect x="40" y="40" width="40" height="40" fill="url(#focal)"/>' +
        '<rect y="100" width="20" height="20" fill="url(#none) #00ff00"/>' +
        '<rect x="40" y="100" width="20" height="20" fill="url(#flat)"/>' +
        '<rect class="o" x="110" y="50" width="20" height="20" fill="#00ff00" stroke="#ff0000" stroke-width="20"/>' +
        '<rect x="160" y="50" width="20" height="20" fill="color-mix(in srgb, currentColor 100%, transparent 0%)"/>' +
        '</svg>' +
        // and in the order its `<use>` says, with no rule in the drawing
        // beside one that says none
        '<svg width="100" height="40"><defs><rect id="u" x="10" y="10" width="20" height="20" fill="#00ff00" stroke="#ff0000" stroke-width="20"/></defs>' +
        '<use href="#u" x="50"/><use href="#u" style="paint-order:stroke"/></svg>',
      200,
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 10, 10, '#00ff00', { message: 'its own colour' });
    // half way from black to white is 188 in light, where it is 128 in sRGB
    await expectPixel(ctx, 90, 10, '#bcbcbc', {
      tolerance: 6,
      message: 'mixed in light',
    });
    await expectPixel(ctx, 18, 50, '#ff0303', {
      tolerance: 4,
      message: 'ninety-six boxes wide',
    });
    await expectPixel(ctx, 56, 60, '#ff00ff', { message: 'in the focus' });
    await expectPixel(ctx, 74, 60, '#00ff00', { message: 'and out of it' });
    await expectPixel(ctx, 10, 110, '#00ff00', { message: 'the fallback' });
    await expectPixel(ctx, 45, 105, '#ffffff', { message: 'no tile' });
    await expectPixel(ctx, 113, 60, '#00ff00', { message: 'fill over stroke' });
    await expectPixel(ctx, 105, 60, '#ff0000', { message: 'and its stroke' });
    await expectPixel(ctx, 170, 60, '#0000ff', { message: 'a mix of ink' });
    await expectPixel(ctx, 13, 160, '#00ff00', { message: "a use's order" });
    await expectPixel(ctx, 5, 160, '#ff0000', { message: 'and stroke' });
    await expectPixel(ctx, 63, 160, '#ff0000', { message: 'the usual one' });
  },
);

metric(
  "a foreignObject's HTML is cut to the object, and to a clip-path on it or a group around it",
  async (t) => {
    withForeignObjects(t);
    const { result } = await render(
      ALONE +
        // a block taller than the object: cut at its foot, unless its
        // overflow is visible — by a rule, or by its presentation attribute
        '<svg width="160" height="40">' +
        '<foreignObject width="50" height="20">' +
        '<div style="background:#00ff00;height:40px"></div></foreignObject>' +
        '<foreignObject x="55" width="50" height="20" style="overflow:visible">' +
        '<div style="background:#00ff00;height:40px"></div></foreignObject>' +
        '<foreignObject x="110" width="50" height="20" overflow="visible">' +
        '<div style="background:#00ff00;height:40px"></div></foreignObject>' +
        '</svg>' +
        // a circle on the object
        '<svg width="160" height="100">' +
        '<clipPath id="round"><circle cx="80" cy="50" r="40"/></clipPath>' +
        '<foreignObject width="160" height="100" clip-path="url(#round)">' +
        '<div style="background:#ff00ff;height:100px"></div>' +
        '</foreignObject></svg>' +
        // the middle of the object's box, on the group around it
        '<svg width="160" height="100">' +
        '<clipPath id="mid" clipPathUnits="objectBoundingBox">' +
        '<rect x="0.25" y="0.25" width="0.5" height="0.5"/></clipPath>' +
        '<g clip-path="url(#mid)"><foreignObject width="160" height="100">' +
        '<div style="background:#0000ff;height:100px"></div>' +
        '</foreignObject></g></svg>',
      200,
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 25, 10, '#00ff00', { message: 'in the object' });
    await expectPixel(ctx, 25, 30, '#ffffff', {
      message: "below it, cut: SVG's UA sheet hides its overflow",
    });
    await expectPixel(ctx, 80, 30, '#00ff00', {
      message: 'below one a rule makes visible',
    });
    await expectPixel(ctx, 135, 30, '#00ff00', {
      message: 'below one its attribute makes visible',
    });
    await expectPixel(ctx, 80, 40 + 50, '#ff00ff', {
      message: 'in the circle',
    });
    await expectPixel(ctx, 5, 40 + 5, '#ffffff', {
      message: 'a corner the circle cuts away',
    });
    await expectPixel(ctx, 80, 140 + 50, '#0000ff', {
      message: 'in the middle of its box',
    });
    await expectPixel(ctx, 20, 140 + 50, '#ffffff', {
      message: 'outside the middle, which the clip is of its box',
    });
  },
);

metric(
  "a foreignObject's HTML is painted in the drawing's order, styled by the document's rules, and faded with its group",
  async (t) => {
    withForeignObjects(t);
    const { result } = await render(
      ALONE +
        '<style>g.ink{color:#ff0000}.label{background:#00ff00}</style>' +
        '<svg width="160" height="60">' +
        '<rect width="80" height="60" fill="#0000ff"/>' +
        '<g class="ink"><foreignObject width="160" height="60">' +
        '<div class="label" style="height:20px;width:120px"></div>' +
        '<div style="font:40px/40px sans-serif;margin-left:84px">MM</div>' +
        '</foreignObject></g>' +
        '<rect x="100" width="60" height="10" fill="#ff00ff"/>' +
        '</svg>' +
        '<svg width="160" height="40">' +
        '<g opacity="0.5"><foreignObject width="160" height="40">' +
        '<div style="background:#000000;height:40px"></div>' +
        '</foreignObject></g></svg>',
      200,
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 40, 10, '#00ff00', {
      message: 'over the rect before it, in a class of the page',
    });
    await expectPixel(ctx, 40, 30, '#0000ff', {
      message: 'what it does not cover shows through',
    });
    await expectPixel(ctx, 110, 5, '#ff00ff', {
      message: 'under the rect after it',
    });
    await expectPixel(ctx, 110, 15, '#00ff00', {
      message: 'and below that rect, its own',
    });
    const red = await pixelsNear(
      ctx,
      { x: 80, y: 20, width: 80, height: 40 },
      [255, 0, 0],
      32,
    );
    assert.ok(red > 40, `its text in the colour a group's rule gives (${red})`);
    await expectPixel(ctx, 80, 60 + 20, [128, 128, 128], {
      tolerance: 3,
      message: 'faded as the group around it',
    });
  },
);

metric(
  "a foreignObject's HTML is laid out in CSS pixels at 2x, and drawn on the device's grid",
  async (t) => {
    withForeignObjects(t);
    // a user unit is a CSS pixel, two device pixels here: the object, its
    // block and its text are twice the device pixels across
    const { result, node } = await render2x(
      ALONE +
        '<svg width="160" height="100">' +
        '<foreignObject x="20" y="10" width="120" height="60">' +
        '<div style="background:#00ff00;height:20px"></div>' +
        '<p style="margin:0;color:#000000;font:16px/18px sans-serif">Hello there world</p>' +
        '</foreignObject></svg>',
      200,
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    const ctx = result.ctx;
    await expectPixel(ctx, abs.x + 42, abs.y + 22, '#00ff00', {
      message: 'its corner, two device pixels to a user unit',
    });
    await expectPixel(ctx, abs.x + 278, abs.y + 58, '#00ff00', {
      message: 'its far corner',
    });
    await expectPixel(ctx, abs.x + 282, abs.y + 30, '#ffffff', {
      message: 'past the object',
    });
    await expectPixel(ctx, abs.x + 42, abs.y + 61, '#ffffff', {
      message: 'below the block, on the grid',
    });
    const second = await pixelsNear(
      ctx,
      { x: abs.x + 40, y: abs.y + 96, width: 240, height: 36 },
      [0, 0, 0],
      64,
    );
    assert.ok(second > 40, `its text wraps where it does at 1x (${second})`);
  },
);

test('an area the author gives a display is drawn, in its map', async () => {
  // <map> is inline (HTML 15.3.1); hidden, it took its areas with it
  const { node } = await render(
    '<map><area style="display:block;height:10px;' +
      'border:2px solid #00ff00"></map>',
  );
  const fills = await fillsOf(view(node));
  assert.ok(fills.some((f) => f.style === '#00ff00'));
});

test("a ratio of the page's makes a replaced box's natural height of its natural width", async () => {
  // CSS Sizing 4, 5.1: a ratio written without `auto` is the box's
  // preferred one over its own, so its natural size is its natural width
  // and what the ratio makes of it: a 40 by 10 canvas at `aspect-ratio: 1`
  // is 40 by 40. It kept its natural height, 40 by 10, a size at no ratio
  // of anyone's (aspect-ratio/replaced-element-045.html and -046)
  const { node } = await render(
    '<style>body{margin:0}canvas{display:block}</style>' +
      '<canvas id="wide" width="40" height="10" style="aspect-ratio:1"></canvas>' +
      '<canvas id="tall" width="10" height="40" style="aspect-ratio:1"></canvas>' +
      // of the border box, where `box-sizing` says so
      '<canvas id="padded" width="40" height="10" style="aspect-ratio:1;' +
      'padding-right:60px;padding-bottom:60px;box-sizing:border-box"></canvas>' +
      '<canvas id="limited" width="10" height="40" style="aspect-ratio:1;' +
      'padding-right:90px;padding-bottom:90px;box-sizing:border-box;' +
      'max-height:110px"></canvas>' +
      // written with `auto`, its own ratio stands, and its own size
      '<canvas id="own" width="40" height="10" style="aspect-ratio:auto 1">' +
      '</canvas>',
  );
  const el = view(node);
  const sizeOf = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(sizeOf('wide'), [40, 40]);
  assert.deepStrictEqual(sizeOf('tall'), [10, 10]);
  assert.deepStrictEqual(sizeOf('padded'), [100, 100]);
  assert.deepStrictEqual(sizeOf('limited'), [100, 100]);
  assert.deepStrictEqual(sizeOf('own'), [40, 10]);
});

test('a video with no frame is as wide as its room under a ratio of the page\u2019s, and 300 by 150 with none', async () => {
  // WPT's video-intrinsic-width-height: no size of its own, so a ratio alone
  const { node } = await render(
    '<style>body{margin:0;width:500px}video{display:block}</style>' +
      '<video id="plain"></video>' +
      '<video id="hint" width="100" height="100" style="width:auto;height:auto"></video>' +
      '<video id="held" style="aspect-ratio:1;max-height:80px"></video>' +
      '<iframe id="frame" style="display:block;border:0;aspect-ratio:1"></iframe>',
  );
  const el = view(node);
  const sizeOf = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(sizeOf('plain'), [300, 150]);
  assert.deepStrictEqual(sizeOf('hint'), [500, 500]);
  assert.deepStrictEqual(sizeOf('held'), [80, 80]);
  assert.deepStrictEqual(sizeOf('frame'), [300, 300]);
});

test('aspect-ratio: a ratio, auto, or both', async () => {
  const { node } = await render(
    '<div id="a" style="aspect-ratio:16 / 9"></div>' +
      '<div id="b" style="aspect-ratio:auto 4/3"></div>' +
      '<div id="c" style="aspect-ratio:1;aspect-ratio:auto"></div>' +
      '<div id="d" style="aspect-ratio:2;aspect-ratio:0 / 1"></div>' +
      '<div id="e" style="aspect-ratio:3;aspect-ratio:wide"></div>',
  );
  const el = view(node);
  const ratioOf = (id: string) =>
    (boxOf(el, id) as unknown as { style: { aspectRatio: unknown } }).style
      .aspectRatio;
  assert.deepStrictEqual(ratioOf('a'), { ratio: 16 / 9, auto: false });
  assert.deepStrictEqual(ratioOf('b'), { ratio: 4 / 3, auto: true });
  assert.strictEqual(ratioOf('c'), null);
  // a ratio with a nought in it is none, and a word that is no ratio is
  // dropped, leaving the one before
  assert.strictEqual(ratioOf('d'), null);
  assert.deepStrictEqual(ratioOf('e'), { ratio: 3, auto: false });
});

test('aspect-ratio makes an auto height of the width, grown to what it holds', async () => {
  // Tailwind's aspect-video and aspect-square, whose boxes were as tall as
  // their content, and so nothing at all when empty
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="a" style="width:320px;aspect-ratio:16/9"></div>' +
      // of the border box where box-sizing says so, and of the content box
      '<div id="b" style="width:100px;padding:10px;box-sizing:border-box;' +
      'aspect-ratio:1"></div>' +
      '<div id="c" style="width:100px;padding:10px;aspect-ratio:1"></div>' +
      // grown to its content, unless it clips
      '<div id="d" style="width:100px;aspect-ratio:4"><div style="height:60px">' +
      '</div></div>' +
      '<div id="e" style="width:100px;aspect-ratio:4;overflow:hidden">' +
      '<div style="height:60px"></div></div>' +
      // and a height it gives is one a percentage resolves against
      '<div style="width:200px;aspect-ratio:2"><div id="f" style="height:50%">' +
      '</div></div>' +
      '<iframe id="g" style="width:320px;aspect-ratio:16/9;border:0"></iframe>' +
      // a replaced box's too, its ratio written without `auto`; with it,
      // of the content box whatever the box-sizing
      '<iframe id="h" style="box-sizing:border-box;width:100px;' +
      'aspect-ratio:2;border:0;border-left:20px solid"></iframe>' +
      '<iframe id="i" style="box-sizing:border-box;width:100px;' +
      'aspect-ratio:auto 2;border:0;border-left:20px solid"></iframe>',
  );
  const el = view(node);
  const heightOf = (id: string) => boxOf(el, id).height;
  assert.strictEqual(heightOf('a'), 180);
  assert.strictEqual(heightOf('b'), 100);
  assert.strictEqual(heightOf('c'), 120);
  assert.strictEqual(heightOf('d'), 60);
  assert.strictEqual(heightOf('e'), 25);
  assert.strictEqual(heightOf('f'), 50);
  // a frame has no ratio of its own, and takes the one it is given
  assert.strictEqual(heightOf('g'), 180);
  assert.strictEqual(heightOf('h'), 50, 'its border box half as tall');
  assert.strictEqual(heightOf('i'), 40, 'its content box half as tall');
});

test('object-fit places an image in its box, and object-position in it', async () => {
  const fits = ['fill', 'cover', 'contain', 'none', 'scale-down'];
  const { node } = await render(
    '<style>body{margin:0} img{display:block;width:90px;height:90px}</style>' +
      fits
        .map(
          (fit, i) => `<img id="i${i}" src="a.png" style="object-fit:${fit}">`,
        )
        .join('') +
      '<img id="i5" src="a.png" style="object-fit:cover;object-position:left">' +
      '<img id="i6" src="a.png" style="object-fit:scale-down;width:400px;height:200px">',
  );
  const el = view(node);
  // an image twice as wide as it is tall: 240 by 120
  for (let i = 0; i < 7; i += 1) {
    (boxOf(el, `i${i}`) as unknown as { intrinsic: unknown }).intrinsic = {
      width: 240,
      height: 120,
      missing: 0,
      ratio: 2,
    };
  }
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops, { imageFor: () => ({}) });
  const drawn = ops.filter((op) => op.op === 'image');
  const at = (i: number) => {
    const op = drawn[i];
    return op.op === 'image' ? [op.x, op.y - i * 90, op.w, op.h] : [];
  };
  assert.deepStrictEqual(at(0), [0, 0, 90, 90], 'fill: stretched');
  assert.deepStrictEqual(at(1), [-45, 0, 180, 90], 'cover: the middle');
  assert.deepStrictEqual(at(2), [0, 23, 90, 45], 'contain: all of it');
  assert.deepStrictEqual(at(3), [-75, -15, 240, 120], 'none: its own size');
  assert.deepStrictEqual(at(4), [0, 23, 90, 45], 'scale-down, when smaller');
  assert.deepStrictEqual(at(5), [0, 0, 180, 90], 'cover, from the left');
  // scale-down in a box larger than the image: its own size, in the middle
  const big = drawn[6];
  assert.ok(big.op === 'image');
  assert.deepStrictEqual([big.x, big.w, big.h], [80, 240, 120]);
  // what falls past its box is clipped to it, and nothing else is
  const clips = ops.filter((op) => op.op === 'clip').length;
  assert.strictEqual(clips, 3, 'cover twice and none');
});

test('a replaced box of a ratio and no size is no wider, where its box waits on it, than its least sizes make it', async () => {
  // all three engines: 0 by 0 in a box `width: max-content`, and in a flex
  // item what a least height makes through the ratio (WPT's
  // `svg-intrinsic-size-004`, `replaced-element-transferred-size-flex`),
  // where it was the default object size, 300 wide
  const { node } = await render(
    '<style>body{margin:0}svg{display:block}</style>' +
      '<div id="a" style="width:max-content"><svg id="b" viewBox="0 0 4 1">' +
      '</svg></div>' +
      '<div style="display:flex"><div id="c"><svg id="d" ' +
      'viewBox="0 0 100 50" style="min-height:30px"></svg></div>' +
      '<div>text</div></div>' +
      '<div style="width:200px"><svg id="e" viewBox="0 0 4 1"></svg></div>',
  );
  const el = view(node);
  const size = (id: string) => {
    const box = boxOf(el, id);
    return [box.width, box.height];
  };
  assert.deepStrictEqual(size('a'), [0, 0]);
  assert.deepStrictEqual(size('b'), [0, 0]);
  assert.deepStrictEqual(size('c')[0], 60, 'the flex item');
  assert.deepStrictEqual(size('d'), [60, 30]);
  assert.deepStrictEqual(size('e'), [200, 50], 'a block it does not wait on');
});

test('object-position places a filled image, and one with a ratio and no size', async () => {
  // CSS Images 3, 5.5: `fill` was drawn at the box whatever object-position
  // said — its lengths still move it — and an image with a ratio and no
  // size of its own, an SVG with only a viewBox, was stretched to the box
  // whatever the fit. And it is placed on the pixel grid, as a
  // background's tile is: 13% of 15 pixels is 1.95
  const { node } = await render(
    '<style>body{margin:0} img{display:block;width:90px;height:60px}</style>' +
      '<img id="a" src="a.png" style="object-position:right 2px bottom 1px">' +
      '<img id="b" src="b.svg" style="object-fit:contain">' +
      '<img id="c" src="c.svg" style="object-fit:none">' +
      '<img id="d" src="d.png" style="object-fit:contain;' +
      'object-position:50% 13%">',
  );
  const el = view(node);
  const own = (id: string, missing: number) => {
    (boxOf(el, id) as unknown as { intrinsic: unknown }).intrinsic = {
      width: missing ? 300 : 240,
      height: missing ? 150 : 120,
      missing,
      ratio: 2,
    };
  };
  own('a', 0);
  own('b', 3);
  own('c', 3);
  own('d', 0);
  const ops: PaintOp[] = [];
  await fillsOf(view(node), ops, { imageFor: () => ({}) });
  const drawn = ops.filter((op) => op.op === 'image');
  const at = (i: number) => {
    const op = drawn[i];
    return op.op === 'image' ? [op.x, op.y - i * 60, op.w, op.h] : [];
  };
  assert.deepStrictEqual(at(0), [-2, -1, 90, 60], 'fill, moved by lengths');
  assert.deepStrictEqual(at(1), [0, 8, 90, 45], 'contain: at its ratio');
  assert.deepStrictEqual(at(2), [0, 8, 90, 45], 'none, with no size: within');
  assert.deepStrictEqual(at(3), [0, 2, 90, 45], 'on the pixel grid');
});

metric("a video's poster and an embedded image are drawn", async () => {
  // A `<video>` and an `<embed>` were frames whatever they pointed at: a
  // video shows its poster, which it fits into its box by the HTML style
  // sheet's `object-fit: contain`, and an embed its image
  const ctx = await renderWithImages(
    '<style>body{margin:0} *{display:block}</style>' +
      '<video poster="p.png" style="width:40px;height:20px"></video>' +
      '<embed src="e.png" style="width:20px;height:20px">',
  );
  await expectPixel(ctx, 20, 10, '#ff0000', { message: "the poster's middle" });
  await expectPixel(ctx, 5, 10, '#ffffff', { message: 'contained: not here' });
  await expectPixel(ctx, 10, 30, '#ff0000', { message: 'the embed' });
});

metric(
  'an embed with neither a src nor a type draws nothing, its background included',
  async () => {
    // it represents nothing (HTML 4.8.6; WPT's embed-represent-nothing-01)
    const ctx = await renderWithImages(
      '<style>body{margin:0} embed{display:block;width:20px;height:20px;background:red}</style>' +
        '<embed><embed src="e.png">',
    );
    await expectPixel(ctx, 10, 10, '#ff0000', {
      message: 'the embed with a src, laid out where the empty one is not',
    });
    await expectPixel(ctx, 10, 30, '#ffffff', { message: 'nothing after it' });
  },
);

test('a box sized by its content measures it again where the height its content takes percentages of moves', async () => {
  // a `width: min-content` box `height: 100%` around a canvas `height:
  // 100%` is as wide as the canvas its height makes: measured once, while
  // its container had no height, it kept the canvas's own 200 after the
  // container was 100 and 150 tall (WPT's
  // css-sizing/fieldset-intrinsic-size-percent)
  let handle: ReturnType<typeof useHtmlHandle> | null = null;
  const source =
    '<style>body{margin:0}canvas{display:block;height:100%}</style>' +
    '<div id="c" style="width:300px"><div id="f" style="width:min-content;' +
    'height:100%"><canvas id="i" width="200" height="200"></canvas></div></div>';
  function Doc() {
    handle = useHtmlHandle();
    return h(Html, {
      source,
      partial: false,
      ref: handle.ref,
      'data-testname': 'doc',
    });
  }
  await renderX11(
    h('box', { style: { width: 400, flexDirection: 'column' } }, h(Doc)),
    FONTS
      ? { width: 440, height: 600, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const widths = () => [boxOf(el, 'f').width, boxOf(el, 'i').width];
  assert.deepStrictEqual(widths(), [200, 200], 'its own size, with none');
  const container = findById(el.document, 'c')!;
  for (const [height, width] of [
    ['100px', 100],
    ['150px', 150],
    ['auto', 200],
  ] as const) {
    container.attribs.style = `width:300px;height:${height}`;
    await act(() =>
      handle!.refresh([
        { type: 'attributes', target: container, attributeName: 'style' },
      ]),
    );
    await act();
    assert.deepStrictEqual(widths(), [width, width], height);
  }
});

test('a float that shrinks to fit measures its content again where the height its content takes percentages of moves', async () => {
  // a float `height: 100%` around a canvas `height: 100%` is as wide as the
  // canvas's ratio makes it of the float's height: measured once, at its
  // container's 200, it kept that width after the container was 100 tall,
  // where Chrome, Firefox and Safari have it 100 (WPT's css-sizing/
  // aspect-ratio-affects-container-width-when-height-changes)
  let handle: ReturnType<typeof useHtmlHandle> | null = null;
  const source =
    '<style>body{margin:0}canvas{display:block;height:100%}</style>' +
    '<div id="c" style="height:200px"><div style="height:100%">' +
    '<div id="f" style="float:left;height:100%">' +
    '<canvas id="i" width="1" height="1"></canvas></div></div></div>';
  function Doc() {
    handle = useHtmlHandle();
    return h(Html, {
      source,
      partial: false,
      ref: handle.ref,
      'data-testname': 'doc',
    });
  }
  await renderX11(
    h('box', { style: { width: 400, flexDirection: 'column' } }, h(Doc)),
    FONTS
      ? { width: 440, height: 600, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const widths = () => [boxOf(el, 'f').width, boxOf(el, 'i').width];
  assert.deepStrictEqual(widths(), [200, 200], 'at 200');
  const container = findById(el.document, 'c')!;
  for (const [height, width] of [
    ['100px', 100],
    ['150px', 150],
  ] as const) {
    container.attribs.style = `height:${height}`;
    await act(() =>
      handle!.refresh([
        { type: 'attributes', target: container, attributeName: 'style' },
      ]),
    );
    await act();
    assert.deepStrictEqual(widths(), [width, width], height);
  }
});

test("a keyword for a limit on a ratio's height is the ratio's height, not the content's", async () => {
  // CSS Sizing 4, 5.1: only `min-height: auto` is the content's size for a
  // box with a ratio. `min-content`, `max-content` and `fit-content` down
  // the block are the size the ratio makes of the width
  // (w3c/csswg-drafts#5032), so a box 100 wide at 4/1 with 50 of content
  // and `min-height: min-content` is 25 tall. Read as the content's, the
  // keyword held it at 50 (aspect-ratio/intrinsic-size-010.html)
  const held = '<div style="height:50px"></div>';
  const { node } = await render(
    '<style>body{margin:0}div[id]{width:100px;aspect-ratio:4}</style>' +
      `<div id="min" style="min-height:min-content">${held}</div>` +
      `<div id="fit" style="min-height:fit-content">${held}</div>` +
      // the automatic minimum is still what it holds
      `<div id="auto">${held}</div>` +
      // and with no ratio the keyword is the content's, as it was
      `<div style="width:100px;height:10px;min-height:min-content" id="none">${held}</div>`,
  );
  const el = view(node);
  const heightOf = (id: string) => boxOf(el, id).height;
  assert.strictEqual(heightOf('min'), 25);
  assert.strictEqual(heightOf('fit'), 25);
  assert.strictEqual(heightOf('auto'), 50);
  assert.strictEqual(heightOf('none'), 50);
});

test("aspect-ratio makes a box's width of its height, and crosses its limits over", async () => {
  // A height and a ratio gave a block the width of its container, and
  // `width: min-content` the width of what was in it
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div id="a" style="height:50px;aspect-ratio:2"></div>' +
      '<div id="b" style="height:50px;width:min-content;aspect-ratio:2"></div>' +
      // a greatest height is a greatest width through the ratio
      '<div id="c" style="aspect-ratio:1;max-height:40px"></div>' +
      // and a least height of 0 lets the ratio hold its content in
      '<div style="position:relative;height:200px">' +
      '<div id="d" style="position:absolute;aspect-ratio:1;width:100px;' +
      'min-height:0"><div style="height:200px"></div></div>' +
      // both offsets stretch a width that a greatest height then holds
      '<div id="e" style="position:absolute;inset:0;max-height:100px;' +
      'aspect-ratio:1"></div></div>' +
      // a height its ratio gives it parts its two margins, which went on
      // through it as through an empty block's
      '<div id="f"></div><div id="w">' +
      '<div style="width:100px;aspect-ratio:4;margin:10px 0 30px"></div></div>' +
      '<div id="g"></div>',
  );
  const el = view(node);
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(size('a'), [100, 50]);
  assert.deepStrictEqual(size('b'), [100, 50]);
  assert.deepStrictEqual(size('c'), [40, 40]);
  assert.deepStrictEqual(size('d'), [100, 100]);
  assert.deepStrictEqual(size('e'), [100, 100]);
  assert.strictEqual(boxOf(el, 'w').y - boxOf(el, 'f').y, 10);
  assert.strictEqual(boxOf(el, 'g').y - boxOf(el, 'f').y, 10 + 25 + 30);
});

metric("an SVG image's root background covers the image", async () => {
  // A browser paints it over the canvas, which is the whole image, wherever
  // the viewBox puts the drawing; it was not painted at all
  const { result } = await renderWithBytes(
    '<style>body{margin:0}img{display:block}</style>' +
      '<img src="g.svg" style="width:100px;height:40px">',
    {
      'g.svg': svgBytes(
        `<svg ${SVG_NS} viewBox="0 0 1 1" style="background-color:#00ff00">` +
          '</svg>',
      ),
    },
  );
  const ctx = result.ctx;
  await expectPixel(ctx, 50, 20, '#00ff00', { message: 'the middle' });
  await expectPixel(ctx, 5, 20, '#00ff00', { message: 'beside the viewBox' });
});

metric(
  'an image drawn at another size than its own is copied from a raster of it, the pixels it draws',
  async () => {
    // CoreGraphics reads all of a source for a draw that scales it, so a
    // photograph drawn small cost its whole size at every paint that
    // reached any of it: nine previews of the Zen Garden's all-designs
    // page at each frame of a card's hover. Its second drawing at a size
    // keeps a raster, and every drawing after copies it.
    const photo = pixelsPng(171, 129, (x, y) => [
      (x * 37 + y * 11) % 256,
      (x * x + y * 3) % 256,
      (x ^ y) & 255,
    ]);
    const small = pixelsPng(20, 15, (x, y) => [x * 12, y * 17, (x + y) * 7]);
    for (const scale of [1, 2]) {
      const { result, el } = await renderWithBytes(
        '<style>body{margin:0}img{display:block;margin:3px}</style>' +
          '<img src="p.png" style="width:57px;height:43px;border-radius:6px">' +
          '<img src="p.png" style="width:171px;height:129px">' +
          '<img src="s.png" style="width:63px;height:47px">',
        { 'p.png': photo, 's.png': small },
        200,
        scale,
      );
      // every image the document asks to be drawn at a size: those the
      // context resamples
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
        _drawings: { destroy(): void } | null;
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
        // the middle one is drawn at its own size, but at 1x only
        const scaled = scale === 1 ? 2 : 3;
        const first = await repaint();
        assert.strictEqual(resampled, scaled, `${scale}x: drawn as they are`);
        const second = await repaint();
        assert.strictEqual(resampled, scaled, `${scale}x: rasters are made`);
        const third = await repaint();
        assert.strictEqual(resampled, 0, `${scale}x: and copied`);
        // the same pixels, but where the rounded one's curve cuts it: there
        // the copy is rounded to a level before the curve fades it, where
        // the image drawn there is faded as it is resampled, and the two
        // may be a level apart
        const width = (el as unknown as DrawnNode).abs.width;
        const [x0, y0, r] = [3 * scale, 3 * scale, 6 * scale];
        const [x1, y1] = [x0 + 57 * scale, y0 + 43 * scale];
        const apart = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
          let n = Math.abs(a.length - b.length);
          for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
            if (a[i] === b[i]) continue;
            const x = Math.floor(i / 4) % width;
            const y = Math.floor(i / 4 / width);
            const curve =
              x >= x0 &&
              x < x1 &&
              y >= y0 &&
              y < y1 &&
              (x < x0 + r || x >= x1 - r) &&
              (y < y0 + r || y >= y1 - r);
            if (!curve || Math.abs(a[i] - b[i]) > 1) n += 1;
          }
          return n;
        };
        assert.strictEqual(apart(first, second), 0, `${scale}x: second`);
        assert.strictEqual(apart(first, third), 0, `${scale}x: third`);
      } finally {
        proto.drawImage = draw;
      }
      cleanup();
    }
  },
);

/** `SvgView`, off ntk's exports as `SvgDrawing` reaches it. */
const SvgView = (
  ntk as unknown as {
    SvgView: {
      prototype: {
        draw(...args: unknown[]): unknown;
        setSvgDom(...args: unknown[]): unknown;
      };
    };
  }
).SvgView;

/**
 * Whole repaints of a document, with how many drawings were set from their
 * paths (`drawn`) and how many trees `SvgView` was handed (`read`); and what
 * a paint with no rasters kept comes to, which is what each has to be.
 */
function repaints(
  t: { mock: typeof import('node:test').mock },
  result: Awaited<ReturnType<typeof render>>['result'],
  el: HtmlViewNode,
) {
  const draw = t.mock.method(SvgView.prototype, 'draw');
  const read = t.mock.method(SvgView.prototype, 'setSvgDom');
  const node = el as unknown as {
    invalidate(all: boolean, by: unknown, why: string): void;
    _drawingKept?: unknown;
    _drawings: { kept: Map<string, unknown>; destroy(): void } | null;
    _drawnOnce: Set<string>;
  };
  const repaint = async () => {
    draw.mock.resetCalls();
    read.mock.resetCalls();
    node.invalidate(false, el, 'layout');
    const pixels = await snapshot(result, el);
    return {
      pixels,
      drawn: draw.mock.callCount(),
      read: read.mock.callCount(),
    };
  };
  return {
    repaint,
    /** How many were set since the last repaint began. */
    drawnYet: () => draw.mock.callCount(),
    /** How many trees it was handed since then. */
    readYet: () => read.mock.callCount(),
    kept: () => [...(node._drawings?.kept.keys() ?? [])],
    /** No raster kept, and no drawing noted. */
    forget: () => {
      node._drawings?.destroy();
      node._drawings = null;
      node._drawnOnce.clear();
    },
    /** The document with every drawing set from its paths. */
    direct: async () => {
      node._drawingKept = () => null;
      try {
        return (await repaint()).pixels;
      } finally {
        delete node._drawingKept;
      }
    },
  };
}

/** The most two snapshots differ by in any byte. */
function levelsApart(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  assert.strictEqual(a.length, b.length);
  let most = 0;
  for (let i = 0; i < a.length; i += 1) {
    most = Math.max(most, Math.abs(a[i] - b[i]));
  }
  return most;
}

/** A change to an attribute, as a refresh is told of it. */
function setAttribute(target: Element, name: string, value: string) {
  const oldValue = target.attribs[name] ?? null;
  target.attribs[name] = value;
  return {
    type: 'attributes' as const,
    target,
    attributeName: name,
    oldValue,
  };
}

/** What is put into an element that holds it already, as it is told once it
 *  has been out and come back: all a change said of it while it was out was
 *  told to nobody (`DomHost._tell`). */
function cameBack(target: ParentNode, node: ChildNode): HtmlChange {
  return {
    type: 'childList',
    target,
    addedNodes: [node],
    removedNodes: [],
  };
}

metric(
  'an inline drawing drawn again at its size is copied from a raster of it, the pixels its paths set',
  async (t) => {
    // Sixty icons were parsed and set from their paths at every paint that
    // reached them, which was a seventh of each frame of a window's edge
    // on a webmail page. Its second drawing keeps a raster, and every
    // drawing after copies it: none of it is parsed or set again.
    const icon =
      '<svg class="i" width="24" height="24" viewBox="0 0 24 24">' +
      '<defs><linearGradient id="g"><stop offset="0" stop-color="#0000ff"/>' +
      '<stop offset="1" stop-color="#ff00ff"/></linearGradient></defs>' +
      '<rect width="24" height="24" rx="5" fill="url(#g)"/>' +
      '<path d="M3 12 Q 12 1 21 12 T 3 12" fill="currentColor"' +
      ' stroke="#ffffff" stroke-width="1.3" fill-opacity=".6"/></svg>';
    for (const scale of [1, 2]) {
      const over = scale === 1 ? render : render2x;
      const { result, node } = await over(
        '<style>body{margin:0;background:#20406a;color:#ffcc00}' +
          'svg{display:block;margin:3.3px}.b{color:#00ff99}</style>' +
          icon +
          icon +
          `<div class="b">${icon}</div>`,
        300,
      );
      const el = view(node);
      const { repaint, direct, kept, forget } = repaints(t, result, el);
      forget();
      // two alike, of which the second makes the raster, and one in another
      // colour, whose raster waits for its second paint
      const first = await repaint();
      assert.strictEqual(first.drawn, 3, `${scale}x: from their paths`);
      const second = await repaint();
      assert.strictEqual(second.drawn, 1, `${scale}x: the other raster`);
      const third = await repaint();
      assert.strictEqual(third.drawn, 0, `${scale}x: and nothing is set`);
      assert.strictEqual(third.read, 0, `${scale}x: or read`);
      assert.strictEqual(kept().length, 2, `${scale}x: the first two are one`);
      const set = await direct();
      assert.ok(levelsApart(set, second.pixels) <= 1, `${scale}x: second`);
      assert.ok(levelsApart(set, third.pixels) <= 1, `${scale}x: third`);
      cleanup();
    }
  },
);

metric(
  'a refresh that leaves an inline drawing as it was copies its raster, and draws nothing anew',
  async (t) => {
    // A refresh makes every drawing of a document again (`inlineDrawing`),
    // and the page this was measured on refreshed at most frames, so a
    // raster of a drawing object would hardly ever have been asked for
    // twice. It is kept by what the drawing says.
    const { result, node } = await render(
      '<style>body{margin:0}.on{color:#ff0000}</style>' +
        '<p id="p">Some text</p>' +
        '<svg width="30" height="30"><circle cx="15" cy="15" r="9"/></svg>',
      300,
    );
    const el = view(node);
    const { repaint } = repaints(t, result, el);
    await repaint();
    await repaint();
    assert.strictEqual((await repaint()).drawn, 0);
    const p = findById(el.document, 'p')!;
    el.touchDocument([setAttribute(p, 'class', 'on')]);
    await act();
    let after = await repaint();
    assert.deepStrictEqual([after.drawn, after.read], [0, 0], 'told');
    el.touchDocument();
    await act();
    after = await repaint();
    assert.deepStrictEqual([after.drawn, after.read], [0, 0], 'not told');
  },
);

metric(
  'a refresh told of a change elsewhere reads no inline drawing again',
  async (t) => {
    // Each drawing was made again at every refresh, and was read for what
    // it says to find its raster: a webmail page refreshed at most of its
    // frames, and the reading was up to half of what was left of drawing
    // sixty icons. And what no raster stands for was handed to `SvgView`
    // again, for a change on the far side of the page.
    const { result, node } = await render(
      '<style>body{margin:0}svg{display:block}.on{color:#ff0000}</style>' +
        '<p id="p">Some text</p>' +
        '<svg id="copied" width="30" height="30"><circle cx="15" cy="15"' +
        ' r="9"/></svg>' +
        '<svg id="set" width="60" height="24"><text y="16">A</text></svg>' +
        '<svg style="display:none"><symbol id="s"><rect width="9"' +
        ' height="9"/></symbol></svg>' +
        '<svg id="used" width="30" height="30"><use href="#s"/></svg>',
      300,
    );
    const el = view(node);
    const { repaint, readYet } = repaints(t, result, el);
    await repaint();
    await repaint();
    const by = (id: string) => findById(el.document, id)!;
    const drawings = () =>
      ['copied', 'set', 'used'].map((id) => inlineDrawing(by(id)));
    const [copied, set, used] = drawings();
    // what reaches outside itself holds while nothing changes
    await repaint();
    assert.ok(inlineDrawing(by('used')) === used, 'a repaint keeps every one');
    el.touchDocument([setAttribute(by('p'), 'class', 'on')]);
    await act();
    const read = readYet();
    await repaint();
    const [nowCopied, nowSet, nowUsed] = drawings();
    assert.ok(nowCopied === copied, 'what a raster stands for');
    assert.ok(nowSet === set, 'and what it does not');
    assert.ok(nowUsed !== used, 'but what it names may be what changed');
    assert.strictEqual(read + readYet(), 0, 'and no tree is handed over');
    el.touchDocument();
    await act();
    const [wholeCopied, wholeSet] = drawings();
    assert.ok(wholeCopied !== copied, 'told nothing, it may be anything');
    assert.ok(wholeSet !== set, 'and that is every drawing');
  },
);

metric(
  'a drawing that failed is tried again at a refresh told of a change elsewhere',
  async (t) => {
    // What it failed on is not known, and may be outside it
    const { result, node } = await render(
      '<style>body{margin:0}svg{display:block}</style><p id="p">Text</p>' +
        '<svg id="d" width="60" height="24"><text y="16">A</text>' +
        '<rect width="60" height="24" fill="#00aa00"/></svg>',
      300,
    );
    const el = view(node);
    const handOver = SvgView.prototype.setSvgDom;
    let failing = true;
    t.mock.method(
      SvgView.prototype,
      'setSvgDom',
      function (this: unknown, tree: unknown) {
        if (failing) throw new Error('no such tree');
        return handOver.call(this, tree);
      },
    );
    const { repaint } = repaints(t, result, el);
    el.touchDocument();
    await act();
    const failed = (await repaint()).pixels;
    failing = false;
    const p = findById(el.document, 'p')!;
    el.touchDocument([setAttribute(p, 'class', 'on')]);
    await act();
    const after = await repaint();
    assert.ok(bytesApart(after.pixels, failed) > 0, 'it is drawn now');
  },
);

metric(
  'a drawing is drawn as a whole refresh draws it after a told change to what it reads',
  async (t) => {
    // Everything a drawing was read from has to say so, as each record
    // told is all that drops one now: its elements, its root, what it names
    // outside itself, what it named and did not find, and what no record
    // could tell of. Each case stands on one way of saying so.
    const box = 'width="60" height="24"';
    const sprite =
      '<svg style="display:none"><symbol id="s" viewBox="0 0 10 10">' +
      '<rect id="in-sprite" width="5" height="10"/></symbol></svg>';
    const icon = `<svg ${box}><use href="#s"/></svg>`;
    const cases: {
      name: string;
      html: string;
      style?: string;
      change: (by: (id: string) => Element) => HtmlChange[];
    }[] = [
      {
        name: 'a shape in it',
        html: `<svg ${box}><path id="x" d="M0 0h9v9z"/></svg>`,
        change: (by) => [setAttribute(by('x'), 'd', 'M9 9h9v9z')],
      },
      {
        name: 'an id what it paints with names, which no raster stands for',
        html:
          `<svg ${box}><linearGradient id="a"><stop stop-color="#00aa00"/>` +
          `</linearGradient><rect ${box} fill="url(#b)"/>` +
          '<text y="16">A</text></svg>',
        change: (by) => [setAttribute(by('a'), 'id', 'b')],
      },
      {
        name: 'a child put in it',
        html: `<svg id="d" ${box}><g id="g"></g></svg>`,
        change: (by) => {
          const made = parseDocument(
            '<rect width="30" height="24" fill="#ff0000"/>',
          ).children[0] as Element;
          const g = by('g');
          made.parent = g;
          g.children.push(made);
          return [cameBack(g, made)];
        },
      },
      {
        name: 'its root, as a raster has it',
        html:
          `<svg id="d" ${box} viewBox="0 0 60 24"><rect width="30"` +
          ' height="24"/></svg>',
        change: (by) => [setAttribute(by('d'), 'viewBox', '0 0 30 12')],
      },
      {
        name: 'its root, where no raster stands for it',
        html:
          `<svg id="d" ${box} viewBox="0 0 60 24"><rect width="30"` +
          ' height="24"/><text y="16">A</text></svg>',
        change: (by) => [setAttribute(by('d'), 'viewBox', '0 0 30 12')],
      },
      {
        // the third is copied from the raster the second made, and is
        // nothing but a key
        name: "a sprite's symbol",
        html: sprite + icon + icon + icon,
        change: (by) => [setAttribute(by('in-sprite'), 'fill', '#00aa00')],
      },
      {
        name: 'a gradient only a rule names',
        html:
          '<svg style="display:none"><linearGradient id="far"><stop id="stop"' +
          ` stop-color="#ff0000"/></linearGradient></svg>` +
          `<svg id="by-rule" ${box}><rect ${box}/></svg>`,
        style: '#by-rule rect{fill:url(#far)}',
        change: (by) => [setAttribute(by('stop'), 'stop-color', '#00aa00')],
      },
      {
        // put in before the drawing, so the document's last node stays as
        // it was, and drawn through a matrix, so no key has looked for it
        name: 'what it named and did not find',
        html:
          '<div id="holder"></div><div style="transform:rotate(180deg)">' +
          `<svg ${box}><use href="#later"/></svg></div>`,
        change: (by) => {
          const made = parseDocument(
            '<svg style="display:none"><rect id="later" width="30"' +
              ' height="24" fill="#ff0000"/></svg>',
          ).children[0] as Element;
          const holder = by('holder');
          made.parent = holder;
          holder.children.push(made);
          return [cameBack(holder, made)];
        },
      },
      {
        name: 'a drawing that went out and came back',
        html:
          `<div id="holder"><svg id="d" ${box} viewBox="0 0 60 24">` +
          '<rect width="30" height="24"/></svg></div>',
        change: (by) => {
          by('d').attribs.viewBox = '0 0 30 12';
          return [cameBack(by('holder'), by('d'))];
        },
      },
      {
        name: 'a drawing in what went out and came back',
        html:
          `<div id="holder"><div id="in"><svg id="d" ${box}` +
          ' viewBox="0 0 60 24"><rect width="30" height="24"/></svg></div>' +
          '</div>',
        change: (by) => {
          by('d').attribs.viewBox = '0 0 30 12';
          return [cameBack(by('holder'), by('in'))];
        },
      },
      {
        name: 'a drawing in the shadow tree of what went out and came back',
        html:
          '<div id="holder"><div id="host"><template shadowrootmode="open">' +
          `<svg id="d" ${box} viewBox="0 0 60 24"><rect width="30"` +
          ' height="24"/></svg></template></div></div>',
        change: (by) => {
          const host = by('host');
          const tree = shadowRootOf(host)!;
          const d = tree.children.find((n) => n.type === 'tag') as Element;
          d.attribs.viewBox = '0 0 30 12';
          return [cameBack(by('holder'), host)];
        },
      },
    ];
    for (const { name, html, style, change } of cases) {
      const { result, node } = await render(
        `<style>body{margin:0}svg{display:block}${style ?? ''}</style>${html}`,
        300,
      );
      const el = view(node);
      const { repaint } = repaints(t, result, el);
      await repaint();
      await repaint();
      const was = (await repaint()).pixels;
      const by = (id: string) => findById(el.document, id)!;
      el.touchDocument(change(by));
      await act();
      const told = (await repaint()).pixels;
      assert.ok(bytesApart(told, was) > 0, `${name}: drawn as it was`);
      el.touchDocument();
      await act();
      const whole = (await repaint()).pixels;
      assert.ok(levelsApart(told, whole) <= 1, `${name}: what it reads now`);
      cleanup();
    }
  },
);

metric(
  'a told change to what an inline drawing names shows, with nothing else asking for a paint',
  async (t) => {
    // The drawing a change was in was drawn again, and that was all: a told
    // `fill` on a shape in a hidden sprite moved no pixel, and the icons that
    // `<use>` it stayed as they were until some other paint reached them.
    // Each case is three drawings alike, the third of which is copied from a
    // raster and read for nothing but its key, and then one set in a box that
    // turns, which text puts on a surface kept for the box.
    const box = 'width="60" height="24"';
    const defs =
      '<svg style="display:none"><symbol id="s" viewBox="0 0 10 10">' +
      '<rect id="in-s" class="k" width="5" height="10"/></symbol>' +
      '<symbol id="chain" viewBox="0 0 10 10"><use href="#s" width="10"' +
      ' height="10"/></symbol><linearGradient id="base"><stop id="stop" stop-color="#ff0000"/>' +
      '</linearGradient><linearGradient id="g" href="#base"/></svg>';
    const taken = (el: Element): HtmlChange[] => {
      const target = el.parent!;
      removeElement(el);
      return [
        { type: 'childList', target, addedNodes: [], removedNodes: [el] },
      ];
    };
    const painted = `<rect ${box} fill="url(#g)"/>`;
    const cases: {
      name: string;
      inside: string;
      outside?: string;
      style?: string;
      change: (by: (id: string) => Element) => HtmlChange[];
    }[] = [
      {
        name: "a shape in a sprite's symbol",
        inside: '<use href="#s"/>',
        change: (by) => [setAttribute(by('in-s'), 'fill', '#00aa00')],
      },
      {
        name: 'a symbol, by way of another it uses',
        inside: '<use href="#chain"/>',
        change: (by) => [setAttribute(by('in-s'), 'fill', '#00aa00')],
      },
      {
        name: 'a stop of a gradient, by way of the one that takes it',
        inside: painted,
        change: (by) => [setAttribute(by('stop'), 'stop-color', '#00aa00')],
      },
      {
        name: 'a gradient only a rule names',
        inside: `<rect ${box}/>`,
        style: '.d rect{fill:url(#g)}',
        change: (by) => [setAttribute(by('stop'), 'stop-color', '#00aa00')],
      },
      {
        name: 'the class of a shape in a symbol, which its copy is matched by',
        inside: '<use href="#s"/>',
        style: '.k{fill:#ff0000}.k.on{fill:#00aa00}',
        change: (by) => [setAttribute(by('in-s'), 'class', 'k on')],
      },
      {
        name: 'an id taken from what it names',
        inside: painted,
        change: (by) => [setAttribute(by('g'), 'id', 'other')],
      },
      {
        name: 'an id given to what it named and did not find',
        inside: '<use href="#late"/>',
        outside:
          '<svg style="display:none"><rect id="soon" width="30" height="24"' +
          ' fill="#ff0000"/></svg>',
        change: (by) => [setAttribute(by('soon'), 'id', 'late')],
      },
      {
        name: 'a child put in a symbol',
        inside: '<use href="#s"/>',
        change: (by) => {
          const made = parseDocument(
            '<rect x="5" width="5" height="10" fill="#00aa00"/>',
          ).children[0] as Element;
          delete (made as { parent?: unknown }).parent;
          appendChild(by('s'), made);
          return [cameBack(by('s'), made)];
        },
      },
      {
        name: 'what it names taken out, with what holds it',
        inside: '<use href="#s"/>',
        change: (by) => taken(by('s').parent as Element),
      },
      {
        name: 'what it names, out and back under another id',
        inside: '<use href="#s"/>',
        change: (by) => {
          const symbol = by('s');
          const holder = symbol.parent as Element;
          const out = taken(symbol);
          // told to nobody, as a change to what is in no document is
          symbol.attribs.id = 'other';
          appendChild(holder, symbol);
          return [...out, cameBack(holder, symbol)];
        },
      },
      {
        name: 'a child put in a drawing, with an id it named and did not find',
        inside: '<use href="#late"/>',
        outside: '<svg id="holder" style="display:none"></svg>',
        change: (by) => {
          const made = parseDocument(
            '<rect id="late" width="30" height="24" fill="#ff0000"/>',
          ).children[0] as Element;
          delete (made as { parent?: unknown }).parent;
          appendChild(by('holder'), made);
          return [cameBack(by('holder'), made)];
        },
      },
      {
        // what a change at its root takes from it is what it reads, and a
        // restyle sees nothing here to draw it again for
        name: 'what it names, told beside its own root',
        inside: '<use href="#s"/>',
        change: (by) => [
          setAttribute(by('d'), 'data-seen', '1'),
          setAttribute(by('in-s'), 'fill', '#00aa00'),
        ],
      },
      {
        name: 'a text in what it names',
        inside: '<use href="#titled"/>',
        outside:
          '<svg style="display:none"><text id="titled" y="16">one</text></svg>',
        change: (by) => {
          const text = by('titled').children[0] as unknown as { data: string };
          text.data = 'an other word';
          return [{ type: 'characterData', target: text as never }];
        },
      },
      {
        name: 'what it names of what no drawing holds',
        inside: '<use href="#free"/>',
        outside:
          '<div style="display:none"><rect id="free" width="30" height="24"' +
          ' fill="#ff0000"/></div>',
        change: (by) => [setAttribute(by('free'), 'fill', '#00aa00')],
      },
      {
        name: 'what it names, grown past the box it shows its overflow from',
        inside: '<use href="#free"/>',
        outside:
          '<svg style="display:none"><rect id="free" width="10" height="24"' +
          ' fill="#ff0000"/></svg>',
        // a turned box goes on growing to its left, which needs room
        style: '.d{overflow:visible}div{margin-left:200px}',
        change: (by) => [setAttribute(by('free'), 'width', '200')],
      },
      {
        name: 'what it names, grown from where no paint of it has been',
        inside: '<use href="#free"/>',
        outside:
          '<svg style="display:none"><rect id="free" width="60" height="24"' +
          ' fill="#ff0000"/></svg>',
        style:
          '.d{overflow:visible;position:absolute;left:0;top:-100px}' +
          'body{height:200px}',
        change: (by) => [setAttribute(by('free'), 'height', '200')],
      },
      {
        name: 'a shape of its own, grown past that box',
        inside: '<rect id="own" width="10" height="24" fill="#ff0000"/>',
        style: '.d{overflow:visible}',
        change: (by) => [setAttribute(by('own'), 'width', '200')],
      },
      {
        name: 'what it names, grown past a drawing on a line',
        inside: '<use href="#free"/>',
        outside:
          '<svg style="display:none"><rect id="free" width="10" height="24"' +
          ' fill="#ff0000"/></svg>',
        style: 'svg.d{display:inline;overflow:visible}',
        change: (by) => [setAttribute(by('free'), 'width', '200')],
      },
      {
        name: 'a shape of its own, past that box by the stroke a rule gives it',
        inside: '<rect id="own" width="10" height="24"/>',
        style: '.d{overflow:visible}.d rect{stroke:#ff0000;stroke-width:60}',
        change: (by) => [setAttribute(by('own'), 'x', '50')],
      },
      {
        name: "a drawing's own, named by another",
        inside: '<use href="#kin"/>',
        outside: `<svg ${box}><rect id="kin" ${box} fill="#ff0000"/></svg>`,
        change: (by) => [setAttribute(by('kin'), 'fill', '#00aa00')],
      },
    ];
    for (const { name, inside, outside, style, change } of cases) {
      for (const turns of [false, true]) {
        const drawing = (own: string) =>
          `<svg id="d" class="d" ${box}>${own}</svg>`;
        const drawings = turns
          ? '<div style="transform:rotate(180deg);width:60px">' +
            `${drawing(`${inside}<text y="16">A</text>`)}</div>`
          : drawing(inside).repeat(3);
        const { result, node } = await render(
          `<style>body{margin:0}svg{display:block}${style ?? ''}</style>` +
            `${defs}${outside ?? ''}${drawings}`,
          300,
        );
        const el = view(node);
        const { repaint } = repaints(t, result, el);
        await repaint();
        await repaint();
        const was = (await repaint()).pixels;
        const by = (id: string) => findById(el.document, id)!;
        const where = `${name}${turns ? ', in a box that turns' : ''}`;
        el.touchDocument(change(by));
        await act();
        const told = await snapshot(result, el);
        assert.ok(bytesApart(told, was) > 0, `${where}: drawn as it was`);
        el.touchDocument();
        await act();
        const whole = await snapshot(result, el);
        assert.ok(levelsApart(told, whole) <= 1, `${where}: not what it reads`);
        cleanup();
      }
    }
  },
);

metric(
  'a told change draws again the drawings that name what it reached, and no other',
  async (t) => {
    // A page of sprite icons would otherwise pay for a repaint of all of them
    // at each change: what is asked is what each read outside itself.
    const shape = '<rect width="9" height="9"/>';
    const { result, node } = await render(
      '<html><style>body{margin:0}svg{display:block}</style><body>' +
        '<div id="free"><i id="spare"></i></div>' +
        '<svg id="sprite" style="display:none">' +
        `<symbol id="a" viewBox="0 0 9 9">${shape}</symbol>` +
        `<symbol id="b" viewBox="0 0 9 9">${shape}</symbol></svg>` +
        '<svg id="uses-a" width="24" height="24"><use id="u" href="#a"/></svg>' +
        '<svg id="uses-b" width="24" height="24"><use href="#b"/></svg>' +
        `<svg id="plain" width="24" height="24">${shape}</svg></body></html>`,
      300,
    );
    const el = view(node);
    const { repaint } = repaints(t, result, el);
    await repaint();
    await repaint();
    const by = (id: string) => findById(el.document, id)!;
    const drawn = t.mock.method(
      el as unknown as { _drawAgain(drawings: Set<Element>): void },
      '_drawAgain',
    );
    /** The ids of what a list of changes draws again. */
    const told = (changes: HtmlChange[]): string[] => {
      drawn.mock.resetCalls();
      el.touchDocument(changes);
      return drawn.mock.calls
        .flatMap((call) => [...call.arguments[0]])
        .map((drawing) => drawing.attribs.id)
        .sort();
    };
    const inA = () => by('a').children[0] as Element;
    assert.deepStrictEqual(
      told([setAttribute(inA(), 'fill', '#ff0000')]),
      ['sprite', 'uses-a'],
      'what names it, and the drawing it is in',
    );
    await repaint();
    assert.deepStrictEqual(
      told([setAttribute(inA(), 'fill', '#00aa00')]),
      ['sprite', 'uses-a'],
      'and again, once it has been read again',
    );
    await repaint();
    const own = by('plain').children[0] as Element;
    assert.deepStrictEqual(
      told([setAttribute(own, 'fill', '#ff0000')]),
      ['plain'],
      'a shape nothing names',
    );
    await repaint();
    assert.deepStrictEqual(
      told([setAttribute(by('free'), 'class', 'on')]),
      [],
      'a change in no drawing',
    );
    assert.deepStrictEqual(
      told([setAttribute(by('free'), 'id', 'other')]),
      [],
      'an id nothing names',
    );
    const free = by('other');
    const made = parseDocument('<i id="fresh"></i>').children[0] as Element;
    delete (made as { parent?: unknown }).parent;
    appendChild(free, made);
    assert.deepStrictEqual(
      told([cameBack(free, made)]),
      [],
      'a child put in with an id nothing names',
    );
    const spare = by('spare');
    removeElement(spare);
    assert.deepStrictEqual(
      told([
        {
          type: 'childList',
          target: free,
          addedNodes: [],
          removedNodes: [spare],
        },
      ]),
      [],
      'an element taken out that nothing names',
    );
    await repaint();

    // what it has stopped naming is no more to do with it
    assert.deepStrictEqual(
      told([setAttribute(by('u'), 'href', '#b')]),
      ['uses-a'],
      'a drawing that names something else',
    );
    await repaint();
    assert.deepStrictEqual(
      told([setAttribute(inA(), 'fill', '#0000ff')]),
      ['sprite'],
      'leaves what it named',
    );
    await repaint();

    // told nothing, it may name anything now, and what it reads says so
    by('u').attribs.href = '#a';
    el.touchDocument();
    await repaint();
    by('u').attribs.href = '#b';
    el.touchDocument();
    await repaint();
    assert.deepStrictEqual(
      told([setAttribute(inA(), 'fill', '#00aa00')]),
      ['sprite'],
      'what it named before a refresh told nothing',
    );
    await repaint();

    // what is gone reaches what named it once, and nothing draws it again
    // here to say what it names now
    const sprite = by('sprite');
    const body = sprite.parent!;
    removeElement(sprite);
    assert.deepStrictEqual(
      told([
        {
          type: 'childList',
          target: body,
          addedNodes: [],
          removedNodes: [sprite],
        },
      ]),
      ['uses-a', 'uses-b'],
      'taken out',
    );
    const fresh = by('fresh');
    const holder = fresh.parent!;
    removeElement(fresh);
    assert.deepStrictEqual(
      told([
        {
          type: 'childList',
          target: holder,
          addedNodes: [],
          removedNodes: [fresh],
        },
      ]),
      [],
      'and no more than once',
    );
  },
);

metric(
  'what a <use> copies is matched anew for a drawing that nothing reached',
  async (t) => {
    // A change in it takes what it read, and before it is read again what it
    // names changes: no name reaches it, and its next paint asks what its
    // copy matched
    const { result, node } = await render(
      '<style>body{margin:0}svg{display:block}.k{fill:#ff0000}' +
        '.k.on{fill:#00aa00}</style>' +
        '<svg style="display:none"><symbol id="s" viewBox="0 0 10 10">' +
        '<rect id="in-s" class="k" width="5" height="10"/></symbol></svg>' +
        '<svg width="60" height="24"><use href="#s"/><path id="own"' +
        ' d="M0 0h1v1z"/></svg>',
      300,
    );
    const el = view(node);
    const { repaint } = repaints(t, result, el);
    await repaint();
    await repaint();
    const by = (id: string) => findById(el.document, id)!;
    el.touchDocument([setAttribute(by('own'), 'd', 'M0 0h2v2z')]);
    el.touchDocument([setAttribute(by('in-s'), 'class', 'k on')]);
    await act();
    const told = await snapshot(result, el);
    el.touchDocument();
    await act();
    const whole = await snapshot(result, el);
    assert.ok(levelsApart(told, whole) <= 1, 'as its copy matched before');
  },
);

metric(
  'a told change reaches a drawing in a shadow tree that names what is in it',
  async (t) => {
    // A name is looked for in the tree its drawing is in, and a document's
    // list of its drawings passed over those in shadow trees
    const { result, node } = await render(
      '<style>body{margin:0}</style><div id="host"><template' +
        ' shadowrootmode="open"><style>svg{display:block}</style>' +
        '<svg style="display:none"><symbol id="s" viewBox="0 0 10 10"><rect' +
        ' id="in-s" width="5" height="10"/></symbol></svg>' +
        '<svg width="60" height="24"><use href="#s"/></svg></template></div>',
      300,
    );
    const el = view(node);
    const { repaint } = repaints(t, result, el);
    await repaint();
    await repaint();
    const was = (await repaint()).pixels;
    const tree = shadowRootOf(findById(el.document, 'host')!)!;
    const shape = findById(tree, 'in-s')!;
    el.touchDocument([setAttribute(shape, 'fill', '#00aa00')]);
    await act();
    const told = await snapshot(result, el);
    assert.ok(bytesApart(told, was) > 0, 'drawn as it was');
    el.touchDocument();
    await act();
    const whole = await snapshot(result, el);
    assert.ok(levelsApart(told, whole) <= 1, 'what it reads now');
  },
);

test('an image a box shrinks through its transform is drawn from a raster kept at the size it shows, on a context that draws through a matrix', async () => {
  // CoreGraphics reads all of a source for a draw that scales it:
  // chrome.dev's stack of cards, 2160px photographs at 800 device pixels
  // under scale(0.84) to scale(0.96), were 1.5 to 10 ms a card a frame
  const doc = (scale: number) =>
    '<style>body{margin:0}</style><img src="a.png" width="200" height="200"' +
    ` style="display:block;transform:scale(${scale});transform-origin:0 0">`;
  const photo = { width: 400, height: 400 };
  const paint = async (scale: number) => {
    const { node } = await render(doc(scale));
    const kept: { key: string; width: number; height: number }[] = [];
    const raster = { raster: true };
    const ops: PaintOp[] = [];
    await fillsOf(view(node), ops, {
      scalesText: true,
      imageFor: () => photo,
      drawingKept: (key, width, height, draw) => {
        kept.push({ key, width, height });
        void draw;
        return raster;
      },
    });
    cleanup();
    return { kept, images: ops.filter((o) => o.op === 'image') };
  };
  const shrunk = await paint(0.75);
  assert.deepStrictEqual(
    shrunk.kept.map((k) => [k.key.split('|').slice(2).join('|'), k.width]),
    [['150x150|through', 150]],
    'kept at the size it comes to in the window',
  );
  assert.deepStrictEqual(
    shrunk.images.map((o) => (o.op === 'image' ? [o.x, o.y, o.w, o.h] : null)),
    [[0, 0, 200, 200]],
    'and drawn over the box',
  );
  // one it does not shrink is drawn itself
  const grown = await paint(3);
  assert.deepStrictEqual(grown.kept, [], 'nothing kept for one drawn larger');
});

test('what an inline drawing reaches past its box follows what it names', () => {
  // Asked of a drawing no paint has reached: the ink of one off screen
  const doc = parseDocument(
    '<svg><defs><marker id="m" markerWidth="10" markerHeight="10" ' +
      'markerUnits="userSpaceOnUse"><path d="M0,0H10V10H0Z"/></marker>' +
      '</defs></svg>' +
      '<svg id="d" width="20" height="20"><g marker-end="url(#m)">' +
      '<path d="M0,0 V200" stroke-width="4"/></g></svg>',
  );
  const root = findById(doc, 'd')!;
  const reach = () => inlineDrawing(root).reach(0, 0, 20, 20, 1, null, 16)!;
  const before = reach();
  const changed = setAttribute(findById(doc, 'm')!, 'markerwidth', '90');
  new HtmlSource().touch(true);
  forgetDrawings([changed]);
  const after = reach();
  assert.ok(
    after.x + after.width > before.x + before.width + 50,
    `as far as the marker reaches now: ${JSON.stringify(after)}`,
  );
});

metric('a document taken over is read as it stands', async () => {
  // What changed while nothing drew it was told to nobody
  const doc = parseDocument(
    '<svg id="d" width="60" height="24" viewBox="0 0 60 24"><rect width="30"' +
      ' height="24"/></svg>',
  ) as unknown as Document;
  const page = (shown: boolean) =>
    h(
      'box',
      { style: { width: 300, flexDirection: 'column' } },
      shown && h(Html, { source: '', document: doc, 'data-testname': 'doc' }),
    );
  const result = await renderX11(page(true), {
    width: 340,
    height: 100,
    fonts: FONTS!,
  });
  await act();
  const before = await snapshot(
    result,
    view(screen.getByTestName('doc') as DrawnNode),
  );
  const root = findById(doc, 'd')!;
  await act(() => result.rerender(page(false)));
  root.attribs.viewBox = '0 0 30 12';
  await act(() => result.rerender(page(true)));
  await act();
  const after = await snapshot(
    result,
    view(screen.getByTestName('doc') as DrawnNode),
  );
  assert.ok(bytesApart(after, before) > 0, 'drawn as it was');
});

metric(
  'a script stopped in the middle of what it asked leaves no drawing as it was',
  async (t) => {
    // What it was cut in the middle of told nobody what it changed
    const { result, node } = await render(
      '<style>body{margin:0}svg{display:block}</style>' +
        '<svg id="d" width="60" height="24" viewBox="0 0 60 24"><rect' +
        ' width="30" height="24"/></svg>',
      300,
    );
    const el = view(node);
    const { repaint } = repaints(t, result, el);
    await repaint();
    await repaint();
    const was = (await repaint()).pixels;
    findById(el.document, 'd')!.attribs.viewBox = '0 0 30 12';
    el.interrupted();
    await act();
    const after = await repaint();
    assert.ok(bytesApart(after.pixels, was) > 0, 'drawn as it was');
  },
);

metric(
  'told what changed, generated drawings are drawn as a whole refresh draws them',
  async () => {
    // Drawings that hold shapes, name a sprite and a gradient outside them,
    // name what is not there yet, set text or are drawn through a matrix,
    // and changes to each of those, a few at a time before a whole refresh
    // says what they should have come to. DRAWING_SEEDS sweeps more of
    // them, and DRAWING_FROM starts at one.
    const { env } = process;
    const seeds = Number(env.DRAWING_SEEDS ?? 24);
    const from = Number(env.DRAWING_FROM ?? 0);
    const colours = ['#ff0000', '#00aa00', '#0000ff', '#ff00ff', '#00aaaa'];
    for (let seed = from; seed < from + seeds; seed += 1) {
      const next = mulberry32(seed * 7001 + 1);
      const below = (n: number) => Math.floor(next() * n);
      const colour = () => colours[below(colours.length)];
      const count = 3 + below(4);
      const parts = [
        `<rect id="r-@" width="20" height="20" fill="${colour()}"/>`,
        '<use href="#s"/>',
        `<rect id="g-@" y="20" width="40" height="20" fill="url(#g)"/>`,
        '<use href="#late-@" x="20"/>',
        '<text y="30">A</text>',
        `<linearGradient id="own-@"><stop id="stop-@" stop-color="${colour()}"/></linearGradient>` +
          '<rect x="20" width="20" height="20" fill="url(#own-@)"/>',
      ];
      let html =
        '<style>body{margin:0}svg{display:block}</style>' +
        '<div id="head"></div>' +
        '<svg id="sprite" style="display:none"><symbol id="s" viewBox="0 0 10 10">' +
        `<rect id="in-s" width="5" height="10" fill="${colour()}"/></symbol>` +
        `<linearGradient id="g"><stop id="stop" stop-color="${colour()}"/>` +
        '</linearGradient></svg>';
      for (let i = 0; i < count; i += 1) {
        const turns = next() < 0.25;
        const own = parts
          .filter(() => next() < 0.5)
          .join('')
          .replaceAll('@', String(i));
        const svg =
          `<svg id="d${i}" width="40" height="40" viewBox="0 0 40 40">` +
          `<rect id="x${i}" width="9" height="9"/>${own}</svg>`;
        const style = turns ? ' style="transform:rotate(180deg)"' : '';
        html += `<div id="h${i}"${style}>${svg}</div>`;
      }
      const { result, node } = await render(html, 300);
      const el = view(node);
      // what a step has to let go of is there to let go of: the rasters take
      // a second paint, and the surfaces around what turns are kept from it
      for (let paint = 0; paint < 2; paint += 1) {
        (
          el as unknown as {
            invalidate(all: boolean, by: unknown, why: string): void;
          }
        ).invalidate(false, el, 'layout');
        await snapshot(result, el);
      }
      const by = (id: string) => findById(el.document, id);
      const made = (text: string) => {
        const node = parseDocument(text).children[0] as Element;
        delete (node as { parent?: unknown }).parent;
        return node;
      };
      const steps: (() => HtmlChange[])[] = [
        () => [setAttribute(by(`x${below(count)}`)!, 'fill', colour())],
        () => [setAttribute(by(`d${below(count)}`)!, 'viewBox', '0 0 20 20')],
        () => {
          const shape = by('in-s');
          return shape ? [setAttribute(shape, 'fill', colour())] : [];
        },
        () => {
          const stop = by('stop');
          return stop ? [setAttribute(stop, 'stop-color', colour())] : [];
        },
        () => {
          const added = made(
            `<svg style="display:none"><rect id="late-${below(count)}"` +
              ` width="20" height="20" fill="${colour()}"/></svg>`,
          );
          const head = by('head')!;
          appendChild(head, added);
          return [cameBack(head, added)];
        },
        () => {
          const added = made(
            `<rect width="9" height="9" y="30" fill="${colour()}"/>`,
          );
          const d = by(`d${below(count)}`)!;
          appendChild(d, added);
          return [cameBack(d, added)];
        },
        () => {
          const sprite = by('sprite');
          if (!sprite) return [];
          const target = sprite.parent!;
          removeElement(sprite);
          return [
            {
              type: 'childList',
              target,
              addedNodes: [],
              removedNodes: [sprite],
            },
          ];
        },
        () => {
          const g = by('g');
          return g ? [setAttribute(g, 'id', 'not-g')] : [];
        },
        () => {
          const i = below(count);
          const d = by(`d${i}`)!;
          const holder = by(`h${i}`)!;
          // out and back, changed on the way, which is all that is told
          removeElement(d);
          d.attribs.viewBox = '0 0 30 30';
          appendChild(holder, d);
          return [
            {
              type: 'childList',
              target: holder,
              addedNodes: [],
              removedNodes: [d],
            },
            cameBack(holder, d),
          ];
        },
      ];
      for (let step = 0; step < 8; step += 1) {
        el.touchDocument(steps[below(steps.length)]());
        await act();
        const told = await snapshot(result, el);
        if (next() < 0.5) continue;
        el.touchDocument();
        await act();
        const whole = await snapshot(result, el);
        assert.ok(
          levelsApart(told, whole) <= 1,
          `seed ${seed}, step ${step}: drawn otherwise than a whole refresh`,
        );
      }
      cleanup();
    }
  },
);

metric(
  'a raster of an inline drawing is held to everything the drawing is set from',
  async (t) => {
    // Each drawing reads one thing, and each step changes that thing and
    // nothing else, so a key that leaves it out draws the raster it kept.
    const { result, node } = await render(
      '<html><style>html{font-size:10px}html.big{font-size:20px}' +
        'body{margin:0;color:#000000}' +
        'svg{display:block;margin:2px}' +
        '.color{color:#00aa00}.fill #fill{fill:#ff0000}' +
        '.stroke #stroke{stroke:#ff0000}.shape #shape rect{fill:#0000ff}' +
        '.width{stroke-width:7}.em{font-size:40px}.size #size{width:34px}' +
        '.zoom #zoom{zoom:2;width:12px;height:12px}#prop{--c:#ff0000}.prop #prop{--c:#00aa00}#rem{font-size:13px}' +
        '</style>' +
        '<div id="top"><svg style="display:none">' +
        '<symbol id="sprite" viewBox="0 0 10 10"><rect id="in-sprite"' +
        ' width="5" height="10"/></symbol><linearGradient id="far">' +
        '<stop id="far-stop" stop-color="#ff0000"/></linearGradient></svg>' +
        '<svg id="color" width="24" height="24"><rect width="24" height="24"' +
        ' fill="currentColor"/></svg>' +
        '<svg id="fill" width="24" height="24"><rect width="24" height="24"/>' +
        '</svg>' +
        '<svg id="stroke" width="24" height="24"><line x1="2" y1="12" x2="22"' +
        ' y2="12" stroke-width="4"/></svg>' +
        '<svg id="shape" width="24" height="24"><rect width="24" height="24"/>' +
        '</svg>' +
        '<svg id="width" width="24" height="24" stroke="#000000"><line x1="2"' +
        ' y1="12" x2="22" y2="12"/></svg>' +
        '<svg id="em" width="60" height="24"><rect width="1em" height="24"/>' +
        '</svg>' +
        '<svg id="rem" width="60" height="24"><rect width="2rem" height="24"/>' +
        '</svg>' +
        '<svg id="size" width="24" height="24" viewBox="0 0 24 24"><rect' +
        ' width="12" height="24"/></svg>' +
        '<svg id="zoom" width="24" height="24"><rect width="12" height="12"/>' +
        '</svg>' +
        '<svg id="prop" width="24" height="24"><rect width="24" height="24"' +
        ' fill="var(--c)"/></svg>' +
        '<svg id="used" width="24" height="24"><use href="#sprite"/></svg>' +
        '<svg id="far-fill" width="24" height="24"><rect width="24" height="24"' +
        ' fill="url(#far)"/></svg>' +
        '<svg id="d" width="24" height="24"><path id="d-path" d="M0 0h9v9z"/>' +
        '</svg>' +
        '<svg id="box" width="24" height="24" viewBox="0 0 24 24"><rect' +
        ' id="in-box" width="24" height="12"/></svg>' +
        // alike but for the name of an element, and alike but for what a
        // group holds
        '<svg width="24" height="24"><rect width="24" height="24" r="4"' +
        ' cx="12" cy="12"/></svg>' +
        '<svg width="24" height="24"><circle width="24" height="24" r="4"' +
        ' cx="12" cy="12"/></svg>' +
        '<svg width="24" height="24"><g fill="#ff0000"><rect width="24"' +
        ' height="24"/></g></svg>' +
        '<svg width="24" height="24"><g fill="#ff0000"></g><rect width="24"' +
        ' height="24"/></svg></div>',
      300,
    );
    const el = view(node);
    const { repaint, direct, drawnYet } = repaints(t, result, el);
    const by = (id: string) => findById(el.document, id)!;
    const top = by('top');
    const root = el.document.children.find(
      (n): n is Element => n.type === 'tag',
    )!;
    const addClass = (name: string) => () => [
      setAttribute(top, 'class', `${top.attribs.class ?? ''} ${name}`.trim()),
    ];
    const steps: [string, () => readonly HtmlChange[] | null][] = [
      ['its currentColor', addClass('color')],
      ['its fill', addClass('fill')],
      ['its stroke', addClass('stroke')],
      ['what a rule gives a shape', addClass('shape')],
      ['what it inherits', addClass('width')],
      ['its font size', addClass('em')],
      ['the root font size', () => [setAttribute(root, 'class', 'big')]],
      ['its size', addClass('size')],
      ['its zoom', addClass('zoom')],
      ['a custom property', addClass('prop')],
      [
        "a sprite's symbol",
        () => [setAttribute(by('in-sprite'), 'fill', '#00aa00')],
      ],
      [
        'a gradient outside it',
        () => [setAttribute(by('far-stop'), 'stop-color', '#00aa00')],
      ],
      ['a shape, told', () => [setAttribute(by('d-path'), 'd', 'M9 9h9v9z')]],
      [
        'a shape, not told',
        () => {
          by('d-path').attribs.d = 'M0 9h9v9z';
          return null;
        },
      ],
      ['its viewBox', () => [setAttribute(by('box'), 'viewBox', '0 0 12 12')]],
    ];
    await repaint();
    await repaint();
    let was = (await repaint()).pixels;
    for (const [name, change] of steps) {
      el.touchDocument(change());
      await act();
      // the paint the change asked for, and maybe more than one
      const set = drawnYet();
      const first = await repaint();
      assert.ok(bytesApart(first.pixels, was) > 0, `${name}: drawn the same`);
      assert.ok(set + first.drawn > 0, `${name}: nothing set anew`);
      await repaint();
      const copied = await repaint();
      assert.strictEqual(copied.drawn, 0, `${name}: kept in the end`);
      was = copied.pixels;
      assert.strictEqual(
        levelsApart(await direct(), was),
        0,
        `${name}: the raster`,
      );
    }
  },
);

metric(
  'a raster of an inline drawing follows a stream through it and through what it names',
  async (t) => {
    // A chunk adds to what a drawing holds, and to a sprite's symbol, and
    // says so to nothing: no `refresh`, and no new drawing
    const head = '<style>body{margin:0}</style>';
    const parts = [
      '<svg width="40" height="40"><rect width="10" height="40" fill="#f00"/>',
      '<rect x="10" width="10" height="40" fill="#0f0"/></svg>' +
        '<svg width="40" height="40"><use href="#s"/></svg>',
      '<svg style="display:none"><symbol id="s"><rect width="10" height="10"' +
        ' fill="#00f"/>',
      '<rect x="10" width="10" height="10" fill="#f0f"/></symbol></svg>',
    ];
    let source = head + parts[0];
    const doc = (text: string) =>
      h(
        'box',
        { style: { width: 300, flexDirection: 'column' } },
        h(Html, { source: text, partial: true, 'data-testname': 'doc' }),
      );
    const result = await renderX11(doc(source), {
      width: 340,
      height: 300,
      fonts: FONTS!,
    });
    await act();
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const { repaint, direct } = repaints(t, result, el);
    const settled = async (when: string) => {
      for (let i = 0; i < 3; i += 1) await repaint();
      const copied = await repaint();
      assert.strictEqual(levelsApart(await direct(), copied.pixels), 0, when);
      return copied;
    };
    for (const part of parts.slice(1)) {
      await settled(`before ${JSON.stringify(part.slice(0, 40))}`);
      source += part;
      await act(() => result.rerender(doc(source)));
      await act();
    }
    // and all of it is kept, the drawing that named what had not come too
    assert.strictEqual((await settled('at the end')).drawn, 0);
  },
);

metric(
  'no raster stands for an inline drawing that sets text, holds HTML, shows what is past its box or names what no key holds',
  async (t) => {
    withForeignObjects(t);
    const { result, node } = await render(
      '<style>body{margin:0}svg{display:block;margin:2px}' +
        '#by-rule rect{fill:url(#far)}</style>' +
        '<svg style="display:none"><linearGradient id="far"><stop' +
        ' stop-color="#ff0000"/></linearGradient><text id="label" y="16">A' +
        '</text></svg>' +
        '<svg width="60" height="24"><text y="16">A</text></svg>' +
        '<svg width="60" height="24"><use href="#label"/></svg>' +
        '<svg width="60" height="24"><foreignObject width="60" height="24">' +
        '<p xmlns="http://www.w3.org/1999/xhtml">A</p></foreignObject></svg>' +
        '<svg width="24" height="24" style="overflow:visible"><circle cx="12"' +
        ' cy="12" r="20"/></svg>' +
        '<svg id="by-rule" width="24" height="24"><rect width="24"' +
        ' height="24"/></svg>' +
        '<svg width="24" height="24"><use href="#nothing"/><rect width="24"' +
        ' height="24"/></svg>' +
        '<svg width="24" height="24"><rect width="24" height="24"/></svg>',
      300,
    );
    const el = view(node);
    const { repaint, kept } = repaints(t, result, el);
    await repaint();
    await repaint();
    const last = await repaint();
    // the one that is none of them
    assert.strictEqual(kept().length, 1, kept().join('\n'));
    assert.strictEqual(last.drawn, 6);
  },
);

metric(
  'an inline drawing drawn through a matrix is set from its paths',
  async (t) => {
    // on a context that draws through it, as macOS's does: a raster of it
    // is the drawing resampled, where the context would set it anew
    const { result, node } = await render(
      '<style>body{margin:0}svg{display:block;margin:40px;' +
        'transform:rotate(30deg)}</style>' +
        '<svg width="40" height="40"><rect width="40" height="20"/></svg>',
      300,
    );
    const el = view(node);
    const { repaint, kept } = repaints(t, result, el);
    await repaint();
    await repaint();
    await repaint();
    assert.ok(
      kept().every((key) => !key.startsWith('inline|')),
      kept().join('\n'),
    );
  },
);

/** A drawing that reads as much of what `SvgView` draws as a raster has to
 *  stand for: shapes over one another, in colours, strokes and fractions of
 *  a pixel; a gradient, a clip, a mask, a transform and an opacity. */
function drawingFrom(next: () => number, id: number): string {
  const pick = <T>(list: readonly T[]): T =>
    list[Math.floor(next() * list.length)];
  const at = () => (next() * 40).toFixed(2);
  const colour = () =>
    pick(['#ff0000', '#00aa00', '#0000ff', '#ffcc00', 'currentColor', 'none']);
  const shape = (): string => {
    const paint =
      ` fill="${pick([colour(), colour(), `url(#g${id})`])}"` +
      ` stroke="${colour()}" stroke-width="${(next() * 4).toFixed(1)}"` +
      ` opacity="${pick(['1', '1', '.5'])}"` +
      pick(['', '', ` transform="rotate(${at()} 20 20)"`]) +
      pick(['', '', ` clip-path="url(#c${id})"`, ` mask="url(#m${id})"`]);
    switch (Math.floor(next() * 4)) {
      case 0:
        return `<rect x="${at()}" y="${at()}" width="${at()}" height="${at()}" rx="3"${paint}/>`;
      case 1:
        return `<circle cx="${at()}" cy="${at()}" r="${at()}"${paint}/>`;
      case 2:
        return `<path d="M${at()} ${at()}Q${at()} ${at()} ${at()} ${at()}T${at()} ${at()}z"${paint}/>`;
      default:
        return `<polyline points="${at()},${at()} ${at()},${at()} ${at()},${at()}"${paint}/>`;
    }
  };
  const box = 20 + Math.floor(next() * 40);
  return (
    `<svg width="${box}" height="${box}"` +
    pick(['', ' viewBox="0 0 40 40"', ' viewBox="5 5 20 30"']) +
    ` style="display:block;margin:${(next() * 4).toFixed(2)}px;` +
    `color:${pick(['#123456', '#fedcba', '#00aa00'])}"><defs>` +
    `<linearGradient id="g${id}"><stop stop-color="${pick(['#ff0000', '#00ff00'])}"/>` +
    '<stop offset="1" stop-color="#0000ff" stop-opacity=".5"/></linearGradient>' +
    `<clipPath id="c${id}"><circle cx="20" cy="20" r="${at()}"/></clipPath>` +
    `<mask id="m${id}"><rect width="40" height="40" fill="#808080"/></mask>` +
    `</defs>${Array.from({ length: 1 + Math.floor(next() * 4) }, shape).join('')}` +
    '</svg>'
  );
}

const DRAWING_FROM = Number(process.env.DRAWING_FROM ?? 1);
const DRAWING_SEEDS = Number(process.env.DRAWING_SEEDS ?? 6);

for (const scale of [1, 2]) {
  metric(
    `a raster of an inline drawing is the drawing, in generated drawings at ${scale}x`,
    async (t) => {
      for (let i = 0; i < DRAWING_SEEDS; i += 1) {
        const seed = DRAWING_FROM + i;
        const next = mulberry32(seed * 7001);
        const drawings = Array.from({ length: 8 }, (_, id) =>
          drawingFrom(next, id),
        ).join('');
        const over = scale === 1 ? render : render2x;
        const { result, node } = await over(
          '<style>body{margin:0;background:#c0d0e0}</style>' +
            `<div style="columns:3">${drawings}</div>`,
          300,
        );
        const el = view(node);
        const { repaint, direct } = repaints(t, result, el);
        await repaint();
        await repaint();
        const copied = await repaint();
        assert.strictEqual(copied.drawn, 0, `seed ${seed}`);
        const apart = levelsApart(await direct(), copied.pixels);
        // a translucent edge rounded on the surface and again over the page
        assert.ok(apart <= 3, `seed ${seed}: ${apart} levels apart`);
        t.mock.restoreAll();
        cleanup();
      }
    },
  );
}

test('an svg with a ratio and a percentage width gives a box that waits on it the default object width', async () => {
  // the percentage comes to `auto` while the box it is of is sized, and so
  // to the default object width, where a width of `auto` with a ratio and
  // no size comes to nothing; then it is its share (WPT's
  // svg-intrinsic-size-006, as Chromium and WebKit size it)
  const box = (id: string, svg: string) =>
    `<div id="${id}" style="width:max-content;line-height:0">${svg}</div>`;
  const { node } = await render(
    '<style>body{margin:0}svg{vertical-align:top}</style>' +
      box('pct', '<svg id="s" viewBox="0 0 1 1" style="width:10%"></svg>') +
      box('ratio', '<svg style="width:10%;aspect-ratio:1/1"></svg>') +
      box('none', '<svg viewBox="0 0 1 1"></svg>'),
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'pct').width, 300);
  assert.deepStrictEqual(
    [boxOf(el, 's').width, boxOf(el, 's').height],
    [30, 30],
  );
  assert.strictEqual(boxOf(el, 'ratio').width, 300);
  assert.strictEqual(boxOf(el, 'none').width, 0, 'with no width, nothing');
});

test("an inline svg of no height but a width, with a viewBox, takes its height from the viewBox's ratio", async () => {
  // a 0 height beside a width is no natural height where the viewBox gives
  // the ratio the two do not, as all three engines size it (WPT's
  // svg-intrinsic-size-007 and -zero-img-and-object); a 0 width stays one,
  // and a 0 height with no viewBox too
  const svg = (id: string, attrs: string) =>
    `<div><svg id="${id}" ${attrs} style="width:auto;height:auto;display:block"></svg></div>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      svg('tall', 'viewBox="0 0 1 1" width="100" height="0"') +
      svg('wide', 'viewBox="0 0 2 1" width="100" height="0"') +
      svg('flat', 'width="100" height="0"') +
      svg('thin', 'viewBox="0 0 1 1" width="0" height="100"'),
  );
  const el = view(node);
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(size('tall'), [100, 100]);
  assert.deepStrictEqual(size('wide'), [100, 50]);
  assert.deepStrictEqual(size('flat'), [100, 0]);
  assert.deepStrictEqual(size('thin'), [0, 100]);
});

test('a select whose ratio makes its width of its height is no narrower than the option it shows, where its least width is auto', async () => {
  // a control is no replaced element to CSS but an inline block (HTML's
  // rendering section), so its automatic minimum width along the axis a
  // ratio sizes is its content's (CSS Sizing 4, 5.2; WPT's
  // select-element-001), which a `min-width` of its own takes away, and a
  // text area, a scroll container, has none
  const long = '<option>The long text is selected</option>';
  const { node } = await render(
    '<style>body{margin:0}select,textarea{margin:0;height:50px;' +
      'aspect-ratio:1/1;background:#008000}</style>' +
      '<select id="empty"><option></option></select><br>' +
      `<select id="held" style="min-width:0">${long}</select><br>` +
      `<select id="long">${long}</select><br>` +
      `<select id="free" style="aspect-ratio:auto">${long}</select><br>` +
      '<textarea id="area">The long text is selected</textarea>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'empty').width, 50);
  assert.strictEqual(boxOf(el, 'held').width, 50);
  const natural = boxOf(el, 'free').width;
  assert.ok(natural > 100, `its natural width: ${natural}`);
  assert.strictEqual(boxOf(el, 'long').width, natural);
  const area = boxOf(el, 'area');
  assert.strictEqual(area.width, area.height, 'a text area keeps its ratio');
});

metric(
  "display: contents unboxes a drawing's group and draws none of its shape",
  async () => {
    // a <g>, a nested <svg> and a <use> hand on what they hold, without
    // their opacity, and a shape is not drawn (CSS Display 3, 2.7; WPT's
    // css-display/display-contents-svg-elements)
    const { result, node } = await render(
      '<style>body{margin:0}</style><svg width="60" height="20">' +
        '<defs><rect id="r" x="40" width="20" height="20" fill="#00ff00"/></defs>' +
        '<g style="display:contents;opacity:0"><rect width="20" height="20" fill="#00ff00"/></g>' +
        '<svg style="display:contents;opacity:0"><rect x="20" width="20" height="20" fill="#00ff00"/></svg>' +
        '<use href="#r" style="display:contents;opacity:0"/>' +
        '<rect width="60" height="20" fill="#ff0000" style="display:contents"/>' +
        '</svg>',
    );
    const abs = (node as unknown as DrawnNode).abs;
    await act();
    for (const x of [10, 30, 50]) {
      await expectPixel(result.ctx, abs.x + x, abs.y + 10, '#00ff00', {
        message: `at ${x}`,
      });
    }
  },
);

metric(
  "a gradient in a pseudo-element's content is as large as its box, and of no height where that has none",
  async () => {
    // WPT's css-content/pseudo-element-gradient, and the rest as Chrome has
    // it: an image across the box's width, which the text after it wraps past
    const gradient = 'content:linear-gradient(#00ff00,#00ff00)';
    const { result, node } = await render(
      '<style>body{margin:0;font:16px/20px sans-serif}' +
        `#a::before{${gradient};display:block;width:60px;height:30px}` +
        '#b::before{content:"x" linear-gradient(#00ff00,#00ff00);' +
        'display:block;width:40px;height:20px}' +
        `#c::before,#d::before{${gradient}}` +
        '#b{margin-bottom:20px}#d{display:flex}</style>' +
        '<div id="a"></div><div id="b"></div><div id="c">t</div><div id="d">t</div>',
    );
    const el = view(node);
    const { abs } = node as unknown as DrawnNode;
    await act();
    const green = async (x: number, y: number, is: boolean) =>
      expectPixel(
        result.ctx,
        abs.x + x,
        abs.y + y,
        is ? '#00ff00' : '#ffffff',
        {
          message: `${x}, ${y}`,
        },
      );
    await green(1, 1, true);
    await green(58, 28, true);
    await green(62, 15, false);
    // after a line of its box's text
    await green(38, 35, false);
    await green(2, 52, true);
    await green(38, 68, true);
    await green(42, 60, false);
    assert.strictEqual(
      el.elementRect(findById(el.document, 'c')!)!.height,
      40,
      'a line for it, and one after',
    );
    assert.strictEqual(
      el.elementRect(findById(el.document, 'd')!)!.height,
      20,
      'no width in a flex item',
    );
  },
);

metric("a video shows its content's image in its poster's place", async () => {
  // as Chrome does (WPT's css-content/element-replacement-on-replaced-element)
  const images: Record<string, Uint8Array> = {
    'red.png': RED_PNG,
    'green.png': solidPng(8, 8, [0, 255, 0]),
  };
  const { result, node } = await render(
    '<style>body{margin:0}</style><video poster="red.png" width="40" height="40"' +
      ' style="display:block;object-fit:cover;content:url(green.png)"></video>',
    400,
    {
      onResource: (r: { url: string; kind: string }) =>
        r.kind === 'image' ? { kind: 'image', bytes: images[r.url] } : null,
    },
  );
  const { abs } = node as unknown as DrawnNode;
  await waitForPixel(result.ctx, abs.x + 20, abs.y + 20, '#00ff00');
});

metric(
  'an element whose content is one gradient is replaced by it, and what it holds makes no boxes',
  async () => {
    // an image of no size of its own, drawn across the content box (CSS
    // Content 3, 1; WPT's css-content/element-replacement-gradient)
    const { result, node } = await render(
      '<style>body{margin:0}#g{width:40px;height:20px;color:#ff0000;' +
        'content:linear-gradient(#00ff00, #00ff00)}</style>' +
        '<div id="g">text</div>',
    );
    const el = view(node);
    const abs = (node as unknown as DrawnNode).abs;
    await act();
    await expectPixel(result.ctx, abs.x + 10, abs.y + 10, '#00ff00');
    await expectPixel(result.ctx, abs.x + 30, abs.y + 10, '#00ff00');
    assert.ok(!drawnText(el).includes('text'), 'its text makes no box');
  },
);

metric(
  "a shape's path-length is a property, in a rule and a style, over its attribute, which its dashes are of",
  async () => {
    // WPT's svg/path/distance/path-length-css-*: 100 long, taken to be 10
    const line = (y: number, more: string) =>
      `<path d="M0 ${y} H100" stroke="#00aa00" stroke-width="10" stroke-dasharray="5" ${more}/>`;
    const { result } = await renderWithBytes(
      '<style>body{margin:0} svg{display:block} .r{path-length:10px}' +
        ' .n{path-length:none} .z{path-length:0}</style>' +
        '<svg width="100" height="100">' +
        line(5, 'class="r"') +
        line(25, 'class="r" pathLength="100"') +
        line(45, 'class="n" pathLength="10"') +
        line(65, 'style="path-length:10px"') +
        line(85, 'class="z"') +
        '</svg>',
      {},
    );
    const at = (x: number, y: number, color: string, message: string) =>
      expectPixel(result.ctx, x, y, color, { message });
    for (const y of [5, 25, 65]) {
      await at(30, y, '#00aa00', `in a dash of half of it at ${y}`);
      await at(70, y, '#ffffff', `in its gap at ${y}`);
    }
    await at(7, 45, '#ffffff', 'none: a gap 5 long');
    await at(70, 85, '#00aa00', '0: one dash without end');
  },
);

test('a nested svg with overflow: auto is cut, and what a foreignObject shows past itself is drawn where the drawing is out of sight', async (t) => {
  // svgwg#1072, and WPT's inner-outer-svg-overflow-auto and
  // foreignObject-visible-overflow-negative-position
  withForeignObjects(t);
  const { result } = await renderWithBytes(
    `<style>body{margin:0;background:#fff}svg{display:block}foreignObject{overflow:visible}</style>
     <svg width="40" height="40" style="overflow:visible"><svg width="20" height="20" style="overflow:auto"><rect width="40" height="40" fill="#00f"/></svg></svg>
     <svg width="20" height="20" style="position:absolute;top:-20px;left:0;overflow:visible">
       <foreignObject width="1" height="1"><div style="margin-top:70px;width:20px;height:20px;background:#0f0"></div></foreignObject></svg>`,
    {},
  );
  await act();
  const at = async (x: number, y: number) => [
    ...(await pixelsIn(result.ctx, { x, y, width: 1, height: 1 })).slice(0, 3),
  ];
  assert.deepEqual(
    [await at(10, 10), await at(30, 10), await at(10, 30), await at(10, 60)],
    [
      [0, 0, 255],
      [255, 255, 255],
      [255, 255, 255],
      [0, 255, 0],
    ],
  );
  result.unmount();
});

metric(
  "what a <use> draws of another document has that document's sheets, its :target, and images relative to it",
  async (t) => {
    // WPT's use-external-resource-target-pseudo-002 and -nested-image
    withForeignObjects(t);
    const SVG = '<svg xmlns="http://www.w3.org/2000/svg" ';
    const rect = '<rect width="20" height="20"';
    const { result } = await renderWithBytes(
      '<style>body{margin:0}svg{display:block}</style>' +
        '<svg width="20" height="20"><use href="kit/a.svg#r"/></svg>' +
        '<svg width="20" height="20"><use href="kit/a.svg#q"/></svg>' +
        '<svg width="20" height="20"><use href="kit/a.svg#i"/></svg>',
      {
        'kit/a.svg': svgBytes(
          `${SVG}><style>:target{fill:#00ff00}.q{fill:#0000ff}</style>` +
            `${rect} id="r"/><g id="q">${rect} class="q"/></g>` +
            '<symbol id="i"><image width="20" height="20" href="b.svg"/></symbol></svg>',
        ),
        'kit/b.svg': svgBytes(
          `${SVG}width="20" height="20">${rect} fill="#ff00ff"/></svg>`,
        ),
      },
    );
    // each is asked for by a paint, and lands after it
    for (let i = 0; i < 3; i += 1) {
      await act(() => new Promise((ok) => setTimeout(ok, 20)));
      await act();
    }
    await expectPixel(result.ctx, 10, 10, '#00ff00', { message: ':target' });
    await expectPixel(result.ctx, 10, 30, '#0000ff', { message: 'a class' });
    await expectPixel(result.ctx, 10, 50, '#ff00ff', { message: 'an image' });
  },
);

test("an SVG image with no viewBox is scaled by its width and its height's percentages too", async () => {
  // a viewBox is made of its own size an axis at a time, a percentage being of
  // the rectangle it is drawn in, and none where it has a size of 0 (WPT's
  // viewBox-synthesized-in-img-001 and -002)
  const svg = (size: string) =>
    new TextEncoder().encode(
      `<svg xmlns="http://www.w3.org/2000/svg" ${size}><rect x="2" y="2" width="3" height="3" fill="#00f"/></svg>`,
    );
  const sizes = [
    ['width="50%" height="50%"', [4, 4, 10, 10]],
    ['width="10" height="0%"', [2, 2, 5, 5]],
    ['width="10"', [4, 2, 10, 5]],
    ['width="10" height="-5%"', [4, 2, 10, 5]],
  ] as const;
  const images: Record<string, Uint8Array> = {};
  sizes.forEach(([size], i) => (images[`${i}.svg`] = svg(size)));
  const { result } = await renderWithBytes(
    `<style>body{margin:0;background:#fff}img{display:block}</style>${sizes
      .map((_, i) => `<img src="${i}.svg" width="20" height="30">`)
      .join('')}`,
    images,
  );
  const data = await pixelsIn(result.ctx, {
    x: 0,
    y: 0,
    width: 20,
    height: 30 * sizes.length,
  });
  const found = sizes.map((_, i) => {
    const at = [Infinity, Infinity, 0, 0];
    for (let y = 0; y < 30; y += 1) {
      for (let x = 0; x < 20; x += 1) {
        if (data[((i * 30 + y) * 20 + x) * 4] > 100) continue;
        at[0] = Math.min(at[0], x);
        at[1] = Math.min(at[1], y);
        at[2] = Math.max(at[2], x + 1);
        at[3] = Math.max(at[3], y + 1);
      }
    }
    return at;
  });
  result.unmount();
  assert.deepEqual(
    found,
    sizes.map(([, at]) => [...at]),
  );
});
