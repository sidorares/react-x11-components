// <Html> — overflow, clipping and containment.
import { afterEach, test } from 'node:test';
import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import assert from 'node:assert';
import { act, cleanup, expectPixel, pixelAt, waitFor } from 'react-x11/test';
import { parseColor } from '../../src/html/css/values.js';
import type { Box } from '../../src/html/layout/boxes.js';
import type { ComputedStyle } from '../../src/html/css/style.js';
import {
  RED_PNG,
  boxOf,
  clipsAround,
  documentText,
  drawnText as documentTextOf,
  fillsIn,
  fillsOf,
  findById,
  metric,
  paneOf,
  pixelsIn,
  render,
  renderScrolled,
  renderWithBytes,
  scriptedPage,
  view,
} from './harness.js';
import type { PaintOp, ReplacedBox } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

/** A test of a page whose scripts run, which Node runs only under
 *  `--experimental-vm-modules`. */
const scriptTest = SCRIPTS_CONTAINED ? test : test.skip;

test('a table caption takes every containment', async () => {
  // a block container, whatever is said of a table's inner parts (CSS
  // Containment 2, 3), and dropped here as if it were one of them; every
  // size and place is Chromium's
  const { node } = await render(
    '<style>body{margin:0}table{border-spacing:0}td{padding:0;width:60px;' +
      'height:20px}i{display:block;width:40px;height:30px}</style>' +
      '<table><caption id="a" style="contain:size"><i></i></caption>' +
      '<tr><td id="b"></td></tr></table>' +
      '<table><caption id="c" style="contain:size;' +
      'contain-intrinsic-size:80px 15px"><i></i></caption>' +
      '<tr><td id="d"></td></tr></table>' +
      '<table><caption id="e" style="contain:inline-size"><i></i></caption>' +
      '<tr><td></td></tr></table>' +
      '<table><caption style="contain:layout">' +
      '<i id="f" style="position:absolute;right:0;top:0"></i>' +
      '<i></i></caption><tr><td></td></tr></table>',
    400,
  );
  const el = view(node);
  const of = (id: string) => {
    const { x, y, width, height } = boxOf(el, id);
    return [x, y, width, height];
  };
  assert.deepStrictEqual(of('a'), [0, 0, 60, 0]);
  assert.deepStrictEqual(of('b'), [0, 0, 60, 20]);
  assert.deepStrictEqual(of('c'), [0, 20, 80, 15]);
  assert.deepStrictEqual(of('d'), [0, 35, 80, 20]);
  assert.deepStrictEqual(of('e'), [0, 55, 60, 30]);
  assert.deepStrictEqual(of('f'), [20, 105, 40, 30]);
});

metric(
  'a positioned box a clipping box holds makes the document no taller',
  async () => {
    // The document scrolls its scrollable overflow, and that takes in a
    // positioned box only where no box on the way to it clips it (CSS
    // Overflow 3, 2.2): one inside a box that clips it is that box's to
    // scroll. One whose containing block is outside the clipping box is not
    // clipped by it and still counts. Every positioned box counted, and a
    // page a browser shows no taller than its window scrolled on into blank
    const { node } = await render(
      '<style>body{margin:0}.clip{position:absolute;top:50px;width:100px;' +
        'height:150px;overflow:hidden}.deep{position:absolute;top:900px;' +
        'width:50px;height:50px}.flow{overflow:hidden;height:20px}' +
        '.out{position:absolute;top:400px;left:200px;width:10px;height:10px}' +
        '</style><div class="clip"><div class="deep"></div></div>' +
        '<div class="flow"><div class="out"></div></div>',
    );
    const el = view(node);
    await act();
    assert.strictEqual(
      el.abs.height,
      410,
      'as tall as the box that escapes its clip, not the one clipped',
    );
  },
);

metric(
  'what a positioned box holds past its end makes the document taller',
  async () => {
    // A positioned box's scrollable overflow is its border box and what it
    // holds, where it does not clip it (CSS Overflow 3, 2.2), and the
    // document's takes it in. It took the border box alone: design 094 sets
    // its page in an absolute wrapper 497px tall, and its text ran on
    // below the document's end, where no scroll could reach it
    const { node } = await render(
      '<style>body{margin:0}.w{position:absolute;top:0;width:300px;' +
        'height:200px}.t{height:900px}.c{overflow:hidden}</style>' +
        '<div class="w"><div class="t"></div></div>' +
        '<div class="w c"><div class="t" style="height:1500px"></div></div>',
    );
    const el = view(node);
    await act();
    assert.strictEqual(
      el.abs.height,
      900,
      'as tall as what runs past the wrapper, not what a clip cuts',
    );
  },
);

metric(
  'an empty block past the end of the content makes the document no taller',
  async () => {
    // A box of no area adds nothing to the scrollable overflow it is in, as
    // a browser has it: Blink's ScrollableOverflowCalculator unites no
    // empty rect. Design 068 sets html and body a window tall and ends on
    // a block with a 30px bottom margin and five empty ones after it, set
    // below the margin, and the page ran 30px past Chrome's
    const { node } = await render(
      '<style>html,body{height:100%;margin:0}.last{height:900px;' +
        'margin-bottom:30px}</style>' +
        '<div class="last"></div><div></div>' +
        '<div style="width:0;height:5px"></div>',
    );
    const el = view(node);
    await act();
    assert.strictEqual(
      el.abs.height,
      900,
      'as tall as the last block, not the empty ones after its margin',
    );
  },
);

metric('overflow clips what a box holds to its padding box', async () => {
  // HTML mail hides its preheader with `max-height: 0; overflow: hidden`,
  // and a box that did not clip drew it over the message
  const { node } = await render(
    '<div id="o" style="overflow:hidden;width:50px;height:20px;' +
      'padding:2px;border:3px solid #0000ff">' +
      '<div style="width:200px;height:200px;background:#ff0000"></div>' +
      '<div style="position:absolute;width:5px;height:5px;' +
      'background:#00ff00"></div></div>',
  );
  const el = view(node);
  const o = boxOf(el, 'o');
  const ops: PaintOp[] = [];
  await fillsOf(el, ops);
  const [red] = clipsAround(ops, '#ff0000');
  assert.deepStrictEqual(
    red.map((c) => c.op === 'clip' && [c.x, c.y, c.w, c.h]),
    [[Math.round(o.x) + 3, Math.round(o.y) + 3, 54, 24]],
    'the content, clipped to the padding box',
  );
  const [blue] = clipsAround(ops, '#0000ff');
  assert.deepStrictEqual(blue, [], 'and the box itself, not');
  const [green] = clipsAround(ops, '#00ff00');
  assert.deepStrictEqual(
    green,
    [],
    'nor a positioned box whose containing block is outside it',
  );
});

metric(
  "an overflow clip covers the pixels its box's background does",
  async () => {
    // A background at a fractional position rounds to the nearest pixel. A
    // clip rounded out to whole pixels let a row of what it clips show
    // beyond the background's edge, which a 2x display turns up.
    const { node } = await render(
      '<div style="height:10.5px"></div>' +
        '<div style="overflow:hidden;width:50px;height:20px;background:#0000ff">' +
        '<div style="height:200px;background:#ff0000"></div></div>',
    );
    const ops: PaintOp[] = [];
    const fills = await fillsOf(view(node), ops);
    const blue = fills.find((f) => f.style === parseColor('#0000ff'))!;
    const [[clip]] = clipsAround(ops, '#ff0000');
    assert.deepStrictEqual(
      clip.op === 'clip' && [clip.x, clip.y, clip.w, clip.h],
      [blue.x, blue.y, blue.w, blue.h],
    );
  },
);

metric('what a box clipped to no area holds is not painted', async () => {
  // A menu at `max-height: 0`: clipped to an empty rectangle, what it held
  // was painted through a mask the size of the window, which is what an
  // empty rectangle is to the context, and a nest of them made one at
  // every level. An absolute box whose containing block is outside it
  // still shows.
  const { node } = await render(
    '<div style="max-height:0;overflow:hidden">' +
      '<div style="height:20px;background:#ff0000"></div></div>' +
      '<div style="height:0;overflow:hidden">' +
      '<div style="position:absolute;top:50px;width:20px;height:20px;' +
      'background:#0000ff"></div></div>',
  );
  const fills = await fillsOf(view(node));
  const painted = (color: string) =>
    fills.some((f) => f.style === parseColor(color));
  assert.ok(!painted('#ff0000'), 'what it holds');
  assert.ok(painted('#0000ff'), 'an absolute box outside its clip');
});

metric(
  "a box that clips is painted in the flow's passes, what it holds under its clip",
  async () => {
    // CSS 2.1 Appendix E: a box that clips its overflow is no stacking
    // context, so its background is painted with the other blocks', what
    // it holds in the same passes, and its floats with the floats — under
    // its clip, as Chrome, Firefox and Safari paint and hit-test it. It was
    // painted whole at the lines' turn, over the block after it that a
    // negative margin drew up over it, while the hit test found that block.
    const doc = (overflow: string) =>
      '<style>body{margin:0}section{height:60px}' +
      `.a{${overflow}}.r{height:40px;background:#ff0000}` +
      '.b{height:40px;margin-top:-20px;background:#0000ff}' +
      '.f{float:left;width:100px;height:40px;background:#ff0000}</style>' +
      // its background under the block after it
      '<section><div class="a r" id="a1"></div><div class="b" id="b1">' +
      '</div></section>' +
      // and the background of a block in it
      '<section><div class="a"><div class="r" id="i2"></div></div>' +
      '<div class="b" id="b2"></div></section>' +
      // a float in it over the block after it
      '<section><div class="a" style="height:40px"><div class="f" id="f3">' +
      '</div></div><div class="b" id="b3"></div></section>' +
      // and a float after it over a block in it
      '<section><div class="a" style="height:40px"><div ' +
      'style="height:40px;background:#00ff00"></div></div>' +
      '<div style="margin-top:-20px"><div class="f" id="f4"></div></div>' +
      '</section>';
    const points: [number, number, string][] = [
      [10, 30, 'b1'],
      [10, 90, 'b2'],
      [10, 150, 'f3'],
      [10, 210, 'f4'],
    ];
    for (const overflow of [
      'overflow:hidden',
      'overflow:clip',
      'overflow:auto',
      'overflow-x:hidden',
      // and a box that clips nothing, which was right
      '',
    ]) {
      const { node, result } = await render(doc(overflow));
      const el = view(node);
      const { abs } = el as unknown as { abs: { x: number; y: number } };
      for (const [x, y, over] of points) {
        const [r, , b] = await pixelAt(result.ctx, abs.x + x, abs.y + y);
        const red = over.startsWith('f');
        assert.ok(
          red ? r > 200 && b < 100 : b > 200 && r < 100,
          `${overflow || 'none'}: ${over} drawn at ${x},${y}: ${r},${b}`,
        );
        assert.strictEqual(
          el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id,
          over,
          `${overflow || 'none'}: under the pointer at ${x},${y}`,
        );
      }
      cleanup();
    }
  },
);

metric(
  'a float and an outline in a box that clips are cut to it in their passes',
  async () => {
    // Painted in the passes of the flow around the box, each is still
    // under its clip: a float in it, with blocks beside it or text, and the
    // outline of a block in it. Its own outline is outside its clip, and
    // over the lines of the block after it, as a block's is.
    const { node } = await render(
      '<style>body{margin:0}.o{overflow:hidden;height:40px}' +
        '.f{float:left;width:20px;height:200px}</style>' +
        '<div class="o" id="o" style="outline:2px solid #00ff00">' +
        '<div class="f" style="background:#ff0000"></div>' +
        '<div style="height:10px;outline:3px solid #0000ff"></div></div>' +
        '<div class="o" id="p">x<span class="f" style="background:#ffff00">' +
        '</span></div>' +
        '<div style="margin-top:-90px"><span style="display:inline-block;' +
        'width:10px;height:10px;background:#00ffff"></span></div>',
    );
    const el = view(node);
    const cut = (id: string) => {
      const box = boxOf(el, id);
      return [Math.round(box.x), Math.round(box.y), box.width, box.height];
    };
    const ops: PaintOp[] = [];
    const fills = await fillsOf(el, ops);
    const clipsOf = (color: string) =>
      clipsAround(ops, color).map((clips) =>
        clips.map((c) => c.op === 'clip' && [c.x, c.y, c.w, c.h]),
      );
    assert.deepStrictEqual(clipsOf('#ff0000'), [[cut('o')]], 'the float');
    assert.deepStrictEqual(clipsOf('#ffff00'), [[cut('p')]], 'beside text');
    const outline = clipsOf('#0000ff');
    assert.ok(outline.length > 0, 'the outline is drawn');
    for (const clips of outline) {
      assert.deepStrictEqual(clips, [cut('o')], 'the outline');
    }
    for (const clips of clipsOf('#00ff00')) {
      assert.deepStrictEqual(clips, [], 'its own outline');
    }
    const at = (color: string) =>
      fills.findIndex((f) => f.style === parseColor(color));
    assert.ok(at('#00ffff') >= 0 && at('#00ffff') < at('#00ff00'));
  },
);

metric('a list item that clips cuts away its outside marker', async () => {
  // The marker is the item's, and under its clip with the rest of what it
  // holds, as all three browsers cut it: it was painted before the clip.
  const ink = async (overflow: string) => {
    const { node, result } = await render(
      '<style>body{margin:0}ul{margin:0;padding:0 0 0 40px;' +
        `font-size:30px;color:#ff00ff}li{height:40px;${overflow}}</style>` +
        '<ul><li>x</li></ul>',
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    const data = await pixelsIn(result.ctx, {
      x: abs.x,
      y: abs.y,
      width: 40,
      height: 40,
    });
    cleanup();
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 200 && data[i + 1] < 100 && data[i + 2] > 200) count += 1;
    }
    return count;
  };
  assert.ok((await ink('')) > 0, 'drawn where the item clips nothing');
  assert.strictEqual(await ink('overflow:hidden'), 0);
});

metric(
  'a rounded box clips rounded only where its padding leaves a corner to cut',
  async () => {
    const { node } = await render(
      '<div style="overflow:hidden;border-radius:6px;padding:8px">' +
        '<div style="height:10px;background:#ff0000"></div></div>' +
        '<div style="overflow:hidden;border-radius:6px;padding:8px 4px">' +
        '<div style="height:10px;background:#0000ff"></div></div>',
    );
    const ops: PaintOp[] = [];
    await fillsOf(view(node), ops);
    const [[red]] = clipsAround(ops, '#ff0000');
    assert.strictEqual(
      red.op === 'clip' && red.radii,
      null,
      'padding past every corner both ways: a rectangle clips the same',
    );
    const [[blue]] = clipsAround(ops, '#0000ff');
    assert.deepStrictEqual(
      blue.op === 'clip' && blue.radii,
      [6, 6, 6, 6],
      'a side thinner than its corner: rounded',
    );
  },
);

metric(
  'a rounded box clips what it holds as its rectangle but for what reaches a corner',
  async () => {
    // each positioned box in a rounded pane has the pane's clip pushed around
    // it, which on macOS is a mask of the pane: a pane of a mail page's made
    // one 375 times a paint
    const { node, result } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="overflow:hidden;border-radius:12px;width:200px;height:100px">' +
        '<div style="position:relative;width:30px;height:12px;background:#0000ff"></div>' +
        '<div style="position:relative;margin:20px;height:10px;background:#ff0000"></div>' +
        '<div style="position:relative;margin:0;height:28px"></div>' +
        '<div style="position:relative;height:10px;background:#00ff00;width:30px;margin-left:170px"></div>' +
        '</div>',
    );
    const ops: PaintOp[] = [];
    await fillsOf(view(node), ops);
    const radiiOf = (colour: string): unknown[] =>
      clipsAround(ops, colour).flatMap((clips) =>
        clips.flatMap((clip) =>
          clip.op === 'clip' && clip.radii ? [clip.radii] : [],
        ),
      );
    assert.deepStrictEqual(radiiOf('#ff0000'), [], 'clear of every corner');
    assert.deepStrictEqual(radiiOf('#0000ff'), [[12, 12, 12, 12]], 'a corner');
    assert.deepStrictEqual(radiiOf('#00ff00'), [[12, 12, 12, 12]], 'another');
    // and what reaches a corner is cut there
    const { abs } = node;
    const [corner] = await pixelAt(result.ctx, abs.x + 1, abs.y + 1);
    assert.ok(corner > 200, `the corner is drawn: red ${corner}`);
    const [inside] = await pixelAt(result.ctx, abs.x + 20, abs.y + 6);
    assert.strictEqual(inside, 0, 'what is inside it is cut');
  },
);

test('a size-contained multicol container is as wide as its columns and their gaps', async () => {
  // as though it held nothing, its columns as wide as `column-width` and no
  // wider; every width is Chromium's
  const { node } = await render(
    '<style>body{margin:0;font-size:16px}.c{contain:size;float:left;clear:left}' +
      'i{display:block;width:70px;height:9px}</style>' +
      '<div class="c" id="a" style="columns:3"><i></i></div>' +
      '<div class="c" id="b" style="columns:3 20px;column-gap:5px"><i></i></div>' +
      '<div class="c" id="c" style="columns:3 20px;' +
      'contain-intrinsic-width:33px"><i></i></div>' +
      '<div class="c" id="d" style="columns:2;contain:inline-size"><i></i></div>' +
      '<div style="display:flex;clear:left">' +
      '<div class="c" id="e" style="columns:2 30px"></div></div>' +
      '<div style="position:absolute">' +
      '<div class="c" style="float:none;columns:2 30px" id="f"></div></div>',
    400,
  );
  const el = view(node);
  const widths = [...'abcdef'].map((id) => boxOf(el, id).width);
  assert.deepStrictEqual(widths, [32, 70, 33, 16, 76, 76]);
});

test('overflow: clip cuts what overflows, and is no scroll container', async () => {
  // It was read as `hidden`: a formatting context of its own, and no
  // automatic minimum for a flex item (CSS Overflow 3, 3.1)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="display:flex;flex-direction:column;height:10px">' +
      '<div id="a" style="overflow:clip"><div style="height:50px"></div>' +
      '</div></div>' +
      '<div id="b" style="overflow:clip"><p id="c" style="margin:20px 0">x' +
      '</p></div>' +
      '<div id="d" style="overflow-x:hidden"></div>' +
      '<div id="e" style="overflow-x:clip"></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').height, 50, 'its content is its least');
  assert.strictEqual(
    boxOf(el, 'c').y,
    boxOf(el, 'b').y,
    'a margin in it collapses through its top',
  );
  const overflow = (id: string) => {
    const style = (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
    return [style.overflowX, style.overflowY];
  };
  // beside a value that scrolls, `visible` is `auto`; beside `clip`, it
  // stays
  assert.deepStrictEqual(overflow('d'), ['hidden', 'auto']);
  assert.deepStrictEqual(overflow('e'), ['clip', 'visible']);
});

metric(
  'paint containment cuts the absolute boxes it holds, as it is what they are placed in',
  async () => {
    // a box with layout or paint containment holds the absolute boxes in it
    // (CSS Containment 2, 3.3 and 3.5), which the layout placed them by and
    // the paint did not: it drew each past the box, as one placed by
    // something outside the clip is (WPT's contain-paint-clip-001,
    // contain-paint-014)
    const { node, result } = await render(
      '<style>body{margin:0;background:#ffffff}div{width:50px;height:50px;' +
        'margin:0 50px 50px}i{position:absolute;left:-20px;top:0;width:60px;' +
        'height:80px;background:#ff0000}</style>' +
        '<div style="contain:paint"><i></i></div>' +
        '<div style="contain:layout;overflow:hidden"><i></i></div>' +
        // and through a box it positions, a layer of the box's context
        '<div style="contain:paint"><p style="margin:0"><i style="z-index:1">' +
        '</i></p></div>',
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    for (const top of [0, 100, 200]) {
      const drawn = async (x: number, y: number) =>
        (
          await pixelsIn(result.ctx, {
            x: abs.x + x,
            y: abs.y + top + y,
            width: 1,
            height: 1,
          })
        )[1] === 0;
      assert.ok(await drawn(60, 25), `inside, at ${top}`);
      assert.ok(!(await drawn(40, 25)), `past the side, at ${top}`);
      assert.ok(!(await drawn(60, 65)), `past the foot, at ${top}`);
    }
  },
);

test('a size-contained box in a vertical writing mode is its contain-intrinsic-size, the logical two by its writing mode', async () => {
  // `contain-intrinsic-inline-size` and `-block-size` are the width and the
  // height by the box's writing mode (CSS Sizing 4, 4.1), and were the
  // width and the height whatever it was. And the root of a vertical flow
  // is as wide as its block size, which was read from what it holds: under
  // size containment it holds nothing, and the box was of no width
  // (contain-intrinsic-size-logical-002.html, and -008)
  const { node } = await render(
    '<style>body{margin:0}div{contain:size}' +
      '.v{writing-mode:vertical-lr}</style>' +
      '<div id="logical" class="v" style="contain-intrinsic-inline-size:50px;' +
      'contain-intrinsic-block-size:100px"></div>' +
      '<div id="physical" class="v" style="contain-intrinsic-size:100px 50px">' +
      'text it holds, which counts for nothing</div>' +
      // with its own edges around that
      '<div id="edged" class="v" style="contain-intrinsic-size:100px 50px;' +
      'padding:0 5px;border-left:3px solid">x</div>' +
      // in a horizontal one the logical two are the width and the height
      '<div id="across" style="float:left;contain-intrinsic-inline-size:70px;' +
      'contain-intrinsic-block-size:30px"></div>' +
      // and with none said, nothing
      '<div id="none" class="v">x</div>',
  );
  const el = view(node);
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(size('logical'), [100, 50]);
  assert.deepStrictEqual(size('physical'), [100, 50]);
  assert.deepStrictEqual(size('edged'), [113, 50]);
  assert.deepStrictEqual(size('across'), [70, 30]);
  assert.deepStrictEqual(size('none'), [0, 0]);
});

test('inline-size containment holds a vertical box down the page, where its lines run', async () => {
  // A box's inline size is its height in a vertical writing mode, and
  // under inline-size containment that is its `contain-intrinsic` size
  // that way, or nothing (CSS Containment 3, 3.2): what it holds counts
  // for nothing along its lines. The root of a vertical flow read its
  // height from what it holds all the same, 74 tall around two 35px
  // inline blocks where it says 50. Each size is Chromium's, Firefox's and
  // WebKit's (css-contain/contain-inline-size-intrinsic.html)
  const held =
    '<div style="display:inline-block;height:35px;width:30px"></div>';
  const box = (id: string, style: string, inside = held) =>
    `<div id="${id}" style="contain:inline-size;${style}">${inside}</div>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      box(
        'fit',
        'height:fit-content;width:100px;contain-intrinsic-inline-size:50px;' +
          'writing-mode:vertical-rl',
        `${held} ${held}`,
      ) +
      // with none said, no taller than its edges
      box('none', 'width:100px;writing-mode:vertical-rl') +
      // a height of its own is its own, and a least one holds
      box(
        'own',
        'height:80px;width:100px;contain-intrinsic-inline-size:50px;' +
          'writing-mode:vertical-rl',
      ) +
      box(
        'least',
        'width:100px;contain-intrinsic-inline-size:50px;min-height:60px;' +
          'padding:5px 0;writing-mode:vertical-lr',
      ) +
      // across the page it is as wide as what it holds, which nothing holds
      box(
        'auto',
        'contain-intrinsic-inline-size:50px;writing-mode:vertical-rl',
      ) +
      // and the physical two are read by the writing mode
      box(
        'physical',
        'contain-intrinsic-height:40px;contain-intrinsic-width:70px;' +
          'writing-mode:vertical-rl',
      ),
    800,
  );
  const el = view(node);
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(size('fit'), [100, 50]);
  assert.deepStrictEqual(size('none'), [100, 0]);
  assert.deepStrictEqual(size('own'), [100, 80]);
  assert.deepStrictEqual(size('least'), [100, 70]);
  assert.deepStrictEqual(size('auto'), [30, 50]);
  assert.deepStrictEqual(size('physical'), [30, 40]);
});

test('contain: size lays a box out as though it held nothing', async () => {
  // `contain` was dropped whole (CSS Containment 2): a size-contained box
  // is its `contain-intrinsic-size`, or nothing, whatever it holds
  const { el } = await renderWithBytes(
    '<style>body{margin:0} .w{width:120px;height:30px}</style>' +
      '<div id="a" style="float:left;contain:size"><div class="w"></div>' +
      '</div>' +
      '<div id="b" style="float:left;contain:size;' +
      'contain-intrinsic-size:70px 40px;padding:5px"><div class="w"></div>' +
      '</div>' +
      // `inline-size` holds its width and leaves its height its content's
      '<div id="c" style="float:left;contain:inline-size;' +
      'contain-intrinsic-width:25px"><div class="w"></div></div>' +
      '<div id="d" style="contain:strict;contain-intrinsic-height:15px">' +
      '<div class="w"></div></div>' +
      // an image is as though it had no size or ratio of its own
      '<img id="e" src="r.png" style="contain:size;display:block;' +
      'width:80px">' +
      // but the one its width and height attributes give it
      '<img id="f" src="r.png" width="4" height="2" style="contain:size;' +
      'display:block;width:80px;height:auto">',
    { 'r.png': RED_PNG },
  );
  await waitFor(() =>
    assert.strictEqual((boxOf(el, 'e') as ReplacedBox).replaced, 'image'),
  );
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(size('a'), [0, 0]);
  assert.deepStrictEqual(size('b'), [80, 50]);
  assert.deepStrictEqual(size('c'), [25, 30]);
  assert.strictEqual(boxOf(el, 'd').height, 15);
  assert.strictEqual(boxOf(el, 'e').height, 0);
  assert.deepStrictEqual(size('f'), [80, 40]);
});

test('a size-contained grid is as large as its tracks with nothing in them, and lays its items out in that', async () => {
  // CSS Containment 2, 3.2, as Blink, Gecko and WebKit size one (WPT's
  // contain-size-grid-002 to -006): its explicit tracks and gaps are there
  // with no items, a `minmax()` at its narrowest at the grid's narrowest
  // and at its widest at its widest, a track its content sizes nothing
  // and an `auto-fill` counted against its limits; its items still size
  // the tracks they are laid out in, and a row's percentage is of the
  // height it came to
  const { node } = await render(
    '<style>body{margin:0}.g{display:inline-grid;contain:size;' +
      'vertical-align:top;font:10px/1 monospace}</style>' +
      '<div><div id="fixed" class="g" style="grid:50px/100px"></div></div>' +
      '<div><div id="gaps" class="g" style="grid:40px 40px/auto 80px;' +
      'gap:20px"></div></div>' +
      '<div><div id="widest" class="g" style="grid:minmax(40px,60px)/' +
      'minmax(50px,100px)"></div></div>' +
      '<div><div id="narrowest" class="g" style="grid:minmax(40px,60px)/' +
      'minmax(50px,100px);width:min-content;height:min-content"></div></div>' +
      '<div><div id="repeat" class="g" style="grid:repeat(auto-fill,40px)/' +
      'repeat(auto-fill,40px);min-width:55px;min-height:55px"></div></div>' +
      '<div><div id="items" class="g" style="grid:auto 50px/100px auto">' +
      '<i id="i1">X</i><i id="i2">XXXX</i><i>X</i><i>X</i></div></div>' +
      '<div><div id="percent" class="g" style="grid:50%/200%;' +
      'height:min-content;width:min-content"><i id="p1">XXXX</i></div></div>' +
      '<div><div id="given" class="g" style="grid:50px/100px;' +
      'contain-intrinsic-size:30px 20px"></div></div>',
  );
  const el = view(node);
  const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  assert.deepStrictEqual(size('fixed'), [100, 50]);
  assert.deepStrictEqual(size('gaps'), [100, 100], 'an auto column is none');
  assert.deepStrictEqual(size('widest'), [100, 60]);
  assert.deepStrictEqual(size('narrowest'), [50, 60]);
  assert.deepStrictEqual(size('repeat'), [80, 80], 'two at its least');
  assert.deepStrictEqual(size('items'), [100, 50], 'no wider for its items');
  // which size the rows and columns they are in all the same: an `auto`
  // column as wide as its text, past the grid, and an `auto` row as tall
  const i2 = boxOf(el, 'i2');
  assert.strictEqual(i2.x - boxOf(el, 'items').x, 100);
  assert.ok(i2.width > 20, `${i2.width}`);
  assert.strictEqual(boxOf(el, 'i1').height, 10);
  // a row of half of nothing, stretched to nothing, whatever it holds
  assert.deepStrictEqual(size('percent'), [0, 0]);
  assert.strictEqual(boxOf(el, 'p1').height, 0);
  // and its contain-intrinsic-size in place of its tracks
  assert.deepStrictEqual(size('given'), [30, 20]);
});

test('a size-contained list box is as tall as its contain-intrinsic-size, and keeps its rows where it has none', async () => {
  // its rows are its height with no options in it, which the length takes
  // the place of under size containment, as Blink sizes one
  const { node } = await render(
    '<style>select{padding:0;border:1px solid} .c{contain:size}</style>' +
      '<select id="rows" multiple></select>' +
      '<select id="both" multiple class="c" ' +
      'style="contain-intrinsic-size:55px 66px"></select>' +
      '<select id="across" multiple class="c" ' +
      'style="contain-intrinsic-size:55px none"></select>' +
      '<select id="down" multiple size="10" class="c" ' +
      'style="contain-intrinsic-size:none 66px"></select>' +
      '<select id="free" multiple size="10" ' +
      'style="contain-intrinsic-size:none 66px"></select>',
  );
  const el = view(node);
  const height = (id: string) => boxOf(el, id).height;
  assert.ok(height('rows') > 68, 'four rows');
  assert.strictEqual(height('both'), 68, 'its length, and its border');
  assert.strictEqual(height('down'), 68, 'whatever its size');
  assert.strictEqual(height('across'), height('rows'), 'its rows, with none');
  assert.ok(height('free') > height('rows'), 'and ten rows uncontained');
});

test('inline-size containment leaves a replaced element nothing across and its own size down', async () => {
  // as Blink, Gecko and WebKit size them (WPT's
  // contain-inline-size-replaced): no natural width and no ratio, its
  // natural height its own; in a vertical writing mode the other way
  const { el } = await renderWithBytes(
    '<style>body{margin:0} .c{contain:inline-size;display:block}</style>' +
      '<canvas id="a" class="c"></canvas>' +
      '<img id="b" class="c" src="r.png">' +
      '<canvas id="c" class="c" style="contain-intrinsic-width:30px"></canvas>' +
      '<div style="writing-mode:vertical-rl;height:400px">' +
      '<canvas id="d" class="c"></canvas><img id="e" class="c" src="r.png">' +
      '</div>',
    { 'r.png': RED_PNG },
  );
  await waitFor(() =>
    assert.strictEqual((boxOf(el, 'b') as ReplacedBox).replaced, 'image'),
  );
  const size = (id: string) => {
    const r = el.elementRect(findById(el.document, id)!)!;
    return [r.width, r.height];
  };
  assert.deepStrictEqual(size('a'), [0, 150]);
  assert.deepStrictEqual(size('b'), [0, 10]);
  assert.deepStrictEqual(size('c'), [30, 150]);
  assert.deepStrictEqual(size('d'), [300, 0]);
  assert.deepStrictEqual(size('e'), [10, 0]);
});

test("layout containment keeps a box's baselines in, for a flex box, a grid, a table and a block around it", async () => {
  // CSS Containment 2, 3.3: it has none to whatever aligns it, which takes
  // its bottom edge. Every place is Chromium's, less the fonts
  const { node } = await render(
    '<style>body{margin:0;font:16px/20px monospace}.k{contain:layout}' +
      '.f{display:flex;align-items:baseline}.f>i{width:20px;height:80px}' +
      'td{padding:0;vertical-align:baseline}table{border-spacing:0}</style>' +
      '<div class="f"><i></i><div class="k" id="a">x</div>' +
      '<div id="b"><div class="k">x</div></div>' +
      '<div id="c" class="k" style="display:flex">x</div>' +
      '<div id="d" class="k" style="display:grid">x</div></div>' +
      '<div class="f" style="display:grid;grid-auto-flow:column"><i></i>' +
      '<div class="k" id="e">x</div></div>' +
      '<table><tr><td style="padding-top:30px">x</td>' +
      '<td class="k"><div id="g">x</div></td><td><div id="h">x</div></td></tr></table>' +
      // and a flex box's first item gives it none
      '<div class="f"><div id="n" style="padding-top:30px">x</div>' +
      '<div id="j" style="display:flex"><div class="k">x</div></div></div>' +
      // an inline block sits on the line before it
      '<div id="m">x<div style="display:inline-block">y<div class="k">z</div>' +
      '</div></div>',
    400,
  );
  const el = view(node);
  const at = (id: string) => boxOf(el, id).y;
  assert.deepStrictEqual(
    ['a', 'b', 'c', 'd', 'e'].map(at),
    [60, 60, 60, 60, 140],
  );
  // the bottom edge stands on the others' baseline
  const baseline = (id: string) => {
    const line = (boxOf(el, id) as unknown as Box).lines![0];
    return line.y + line.baseline;
  };
  assert.strictEqual(at('g') + 20, baseline('h'));
  assert.strictEqual(at('j') + 20, baseline('n'));
  assert.strictEqual(boxOf(el, 'm').height, 40);
});

metric(
  'content-visibility: hidden makes nothing of what a box holds, and draws the box',
  async () => {
    // what it holds is skipped (CSS Containment 2, 4.1): not drawn, and no
    // press, focus or find reaches it — so no box, no text and no widget are
    // made of it. Its own background is drawn, and a box no size
    // containment applies to, an inline one, skips nothing.
    const { node, result } = await render(
      '<style>body{margin:0;background:#fff}</style>' +
        '<div id="a" style="content-visibility:hidden;height:20px;' +
        'background:#0000ff"><a id="l" href="#x">link</a><input id="i">' +
        '<p style="height:300px;background:#ff0000">tall</p></div>' +
        '<div id="b" style="content-visibility:hidden"><p>held</p></div>' +
        '<p>before <span style="content-visibility:hidden">inline</span></p>',
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'a').height, 20);
    assert.strictEqual(boxOf(el, 'b').height, 0);
    const text = documentTextOf(el);
    assert.ok(!text.includes('link') && !text.includes('held'), text);
    assert.ok(text.includes('inline'), text);
    const controls = (el as unknown as { _controls: unknown[] })._controls;
    assert.strictEqual(controls.length, 0, 'no widget for the field in it');
    await expectPixel(result.ctx, 5, 5, '#0000ff', {
      message: 'its own ground',
    });
    await expectPixel(result.ctx, 5, 25, '#ffffff', {
      message: 'and nothing of what it holds below it',
    });
  },
);

test('layout and paint containment make a formatting context, a containing block and a clip', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      // an absolute box is placed against the box with layout containment
      '<div style="height:20px"></div>' +
      '<div id="a" style="contain:layout;margin-left:30px;height:40px">' +
      '<div id="b" style="position:absolute;left:0;top:0;width:5px;' +
      'height:5px"></div></div>' +
      // which holds its floats, and parts its child's margin from its own
      '<div id="c" style="contain:paint"><div style="float:left;width:5px;' +
      'height:25px"></div></div>' +
      '<div id="d" style="contain:layout"><p id="e" style="margin:10px 0">' +
      'x</p></div>' +
      // and keeps its baseline in: an inline-block with it sits on its
      // bottom, where one without sits on its first line
      '<div style="line-height:20px"><span id="f" style="display:inline-block;' +
      'contain:layout;height:40px">x</span><span id="g" ' +
      'style="display:inline-block;height:40px">x</span></div>',
  );
  const el = view(node);
  const at = (id: string) => [boxOf(el, id).x, boxOf(el, id).y];
  assert.deepStrictEqual(at('b'), at('a'));
  assert.strictEqual(boxOf(el, 'c').height, 25, 'its float held in');
  assert.strictEqual(boxOf(el, 'e').y - boxOf(el, 'd').y, 10);
  assert.ok(boxOf(el, 'f').y < boxOf(el, 'g').y, 'sat on its bottom');
});

metric('paint containment clips what overflows', async () => {
  const { result } = await renderWithBytes(
    '<style>body{margin:0;background:#ff0000;' +
      'width:50px;height:100px}</style>' +
      '<div style="contain:paint;width:20px;height:20px">' +
      '<div style="width:60px;height:20px;background:#0000ff"></div></div>',
    {},
  );
  const ctx = result.ctx;
  await expectPixel(ctx, 10, 10, '#0000ff', { message: 'inside the clip' });
  await expectPixel(ctx, 40, 10, '#ff0000', { message: 'clipped' });
});

metric(
  'paint containment on a table clips at its wrapper box, its captions in it',
  async () => {
    // the table wrapper box is its principal box (CSS Containment 2, 3.4),
    // where `overflow` clips the table box and leaves its captions outside
    const { result } = await renderWithBytes(
      '<style>body{margin:0;background:#ff0000;width:100px;height:100px}</style>' +
        '<div style="display:table;table-layout:fixed;width:20px;contain:paint;border:2px solid #00ff00">' +
        '<div style="display:table-caption;width:20px;height:20px">' +
        '<div style="width:60px;height:20px;background:#0000ff"></div></div>' +
        '<div style="display:table-cell;height:10px"></div></div>',
      {},
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 10, 10, '#0000ff', {
      message: 'the caption, inside',
    });
    await expectPixel(ctx, 40, 10, '#ff0000', { message: 'past the wrapper' });
    await expectPixel(ctx, 23, 25, '#00ff00', { message: 'the border' });
  },
);

test('inline-size containment of an orthogonal flow holds its height, which is its inline size, and not its width', async () => {
  const { node } = await render(
    '<div id="a" style="writing-mode:vertical-rl;contain:inline-size;width:fit-content;' +
      'border:solid;border-width:50px 0"><div style="width:100px;height:100px"></div></div>' +
      '<div id="b" style="contain:inline-size;width:fit-content;float:left">' +
      '<div style="width:100px;height:30px"></div></div>',
  );
  const el = view(node);
  const a = boxOf(el, 'a');
  const b = boxOf(el, 'b');
  assert.deepStrictEqual(
    [a.width, a.height, b.width, b.height],
    [100, 100, 0, 30],
  );
});

test("contain computes to what was declared, with nothing of content-visibility's", async () => {
  const { node } = await render(
    '<div id="a" style="contain:layout paint style"></div>' +
      '<div id="b" style="contain:layout size"></div>' +
      '<div id="c" style="content-visibility:hidden"></div>' +
      '<div id="d" style="contain:paint;content-visibility:auto"></div>' +
      '<div id="e" style="contain:strict"></div><div id="f"></div>' +
      '<div id="g" style="contain:style inline-size"></div>',
  );
  const el = view(node);
  const read = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!.contain;
  assert.deepStrictEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(read), [
    'content',
    'size layout',
    'none',
    'paint',
    'strict',
    'none',
    'inline-size style',
  ]);
});

metric(
  'content-visibility: hidden leaves the picture of a replaced element undrawn, and its ground',
  async () => {
    // Blink, Gecko and WebKit draw the box of an image with
    // `content-visibility: hidden` and none of the image (CSS Containment
    // 2, 4): WPT's content-visibility-021
    const { result } = await renderWithBytes(
      '<style>body{margin:0;background:#fff}img{display:block;width:20px;' +
        'height:20px;background:#0000ff;padding:5px}</style>' +
        '<img src="r.png" style="content-visibility:hidden"><img src="r.png">',
      { 'r.png': RED_PNG },
    );
    const ctx = result.ctx;
    await expectPixel(ctx, 2, 2, '#0000ff', { message: 'its ground' });
    await expectPixel(ctx, 15, 15, '#0000ff', { message: 'and no picture' });
    await expectPixel(ctx, 15, 45, '#ff0000', { message: 'one shown' });
  },
);

test("containment keeps the body's background to the body", async () => {
  // it was the canvas's: the whole document red around a 50px body
  const fills = await fillsIn(
    '<html style="contain:layout"><body style="background:#fe0000;' +
      'width:50px;height:40px"></body></html>',
    '#fe0000',
  );
  assert.deepStrictEqual(
    fills.map((f) => [f.w, f.h]),
    [[50, 40]],
  );
});

test('overflow-clip-margin moves the edge overflow: clip cuts at', async () => {
  // it was not read: `overflow: clip` cut at the padding box however far
  // out the margin let what overflows show; a scroller keeps its padding
  // box, and an axis let overflow is not cut (CSS Overflow 4, 3.2)
  const box = (id: string, extra: string) =>
    `<div id="${id}" style="width:100px;height:50px;padding:10px;` +
    `border:5px solid #0000fe;${extra}">` +
    '<div style="height:200px;background:#fe0000"></div></div>';
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      box('a', 'overflow:clip;overflow-clip-margin:20px') +
      box('b', 'overflow:clip;overflow-clip-margin:content-box -2px') +
      box('c', 'overflow:hidden;contain:paint;overflow-clip-margin:20px') +
      box('d', 'overflow-x:clip;overflow-clip-margin:border-box'),
  );
  const el = view(node);
  const ops: PaintOp[] = [];
  await fillsOf(el, ops);
  const top = (id: string) => Math.round(boxOf(el, id).y);
  assert.deepStrictEqual(
    clipsAround(ops, '#fe0000').map(
      ([c]) => c.op === 'clip' && [c.x, c.y, c.w, c.h],
    ),
    [
      [-15, top('a') - 15, 160, 110],
      [17, top('b') + 17, 96, 46],
      [0, -30000, 130, 60000],
      // paint containment makes `c` a stacking context, painted after the
      // flow with the positioned boxes
      [5, top('c') + 5, 120, 70],
    ],
  );
});

test('what overflow-clip-margin shows of what a box holds is under the pointer, cut to a border shape there', async () => {
  // WPT's overflow-clip-margin-hit-testing and
  // border-shape-overflow-clip-margin-hit-test: a box that clips left out
  // all it holds past its own rectangle, however far out the margin let
  // it show
  const box = (id: string, extra: string) =>
    `<div id="${id}" style="width:100px;height:100px;border:10px solid #000;` +
    `overflow:clip;${extra}"><div id="${id}-in" style="width:200px;` +
    'height:200px;position:relative;left:-50px;top:-50px"></div></div>';
  const { node } = await render(
    '<style>body{margin:0;padding:100px}</style>' +
      box('a', 'overflow-clip-margin:20px') +
      box('b', 'overflow-clip-margin:20px;border-shape:circle(50%)'),
  );
  const el = view(node);
  // a border box of 120 about 160,160: the margin takes the edge from the
  // padding box, 50 from the middle, out 20, to 70, and a circle laid down
  // there is radius 70
  const at = (id: string, dx: number, dy: number) => {
    const b = boxOf(el, id);
    return el.elementAtPoint(b.x + 60 + dx, b.y + 60 + dy)?.attribs.id;
  };
  assert.strictEqual(at('a', 65, 0), 'a-in', 'in the margin');
  assert.strictEqual(at('a', 65, 65), 'a-in', 'in its corner');
  assert.notStrictEqual(at('a', 75, 0), 'a-in', 'past it');
  assert.strictEqual(at('b', 65, 0), 'b-in', 'inside the circle');
  assert.notStrictEqual(at('b', 0, 75), 'b-in', 'past the circle');
  assert.notStrictEqual(
    at('b', 65, 65),
    'b-in',
    "in the margin's corner, past the circle",
  );
});

test('what overflow: clip lets past its padding box is scrollable overflow of the scroller around it', async () => {
  // WPT's overflow-clip-margin-002 and -005: out to its overflow clip edge,
  // and no further, as paint containment's
  const scroller = (id: string, inner: string) =>
    `<div id="${id}" style="overflow:auto;width:100px;height:100px">` +
    `<div style="width:100px;height:100px;${inner}">` +
    '<div style="width:200px;height:200px;position:relative;top:-50px;' +
    'left:-50px"></div></div></div>';
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      scroller('a', 'overflow:clip;overflow-clip-margin:10px') +
      scroller('b', 'contain:paint;overflow-clip-margin:100px') +
      scroller('c', 'overflow:clip'),
  );
  const el = view(node);
  const size = (id: string) => {
    const state = el.scrollStateOf(findById(el.document, id)!);
    return [state?.width, state?.height];
  };
  assert.deepStrictEqual(size('a'), [110, 110], 'to the clip edge');
  assert.deepStrictEqual(size('b'), [150, 150], 'to what it holds');
  assert.deepStrictEqual(size('c'), [100, 100], 'nothing past the box');
});

test('overflow-clip-margin narrows a scroller to its content box, or in by a length', async () => {
  // WPT's overflow-clip-margin-018 to -022: a scroll container cuts at its
  // padding box, and a content box or a length in cuts it further, where
  // a border box or a length out is nothing to it
  const box = (id: string, extra: string) =>
    `<div id="${id}" style="width:100px;height:50px;padding:10px;` +
    `border:5px solid #0000fe;overflow:hidden;${extra}">` +
    '<div style="height:200px;background:#fe0000"></div></div>';
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      box('a', 'overflow-clip-margin:content-box') +
      box('b', 'overflow-clip-margin:-4px') +
      box('c', 'overflow-clip-margin:border-box -20px') +
      box('d', 'overflow-clip-margin:padding-box 20px'),
  );
  const el = view(node);
  const ops: PaintOp[] = [];
  await fillsOf(el, ops);
  const top = (id: string) => Math.round(boxOf(el, id).y);
  assert.deepStrictEqual(
    clipsAround(ops, '#fe0000').map(
      ([c]) => c.op === 'clip' && [c.x, c.y, c.w, c.h],
    ),
    [
      [15, top('a') + 15, 100, 50],
      [9, top('b') + 9, 112, 62],
      [5, top('c') + 5, 120, 70],
      [5, top('d') + 5, 120, 70],
    ],
  );
});

test('an overflow clip edge rounds out as a spread shadow does', async () => {
  // The corners grow with the margin, by less where the radius is small
  // beside it — but an ellipse stays an ellipse (CSS Backgrounds 3, 4.2) —
  // from the padding box's, as browsers draw them — what it holds reaching
  // the corners, where a rounded clip and its rectangle differ
  const clip = async (radius: string, border = '') => {
    const { node } = await render(
      '<style>body{margin:0}</style>' +
        '<div style="width:100px;height:100px;overflow:clip;' +
        `overflow-clip-margin:20px;border-radius:${radius};${border}">` +
        '<div style="margin:-30px;height:200px;background:#fe0000"></div></div>',
    );
    const ops: PaintOp[] = [];
    await fillsOf(view(node), ops);
    const [[c]] = clipsAround(ops, '#fe0000');
    const radii = c.op === 'clip' ? c.radii : null;
    return radii?.map((r) => Math.round(r * 100) / 100);
  };
  assert.deepStrictEqual(await clip('50%'), [70, 70, 70, 70]);
  // 5 + 20 × (1 − (1 − 5/20)³ × (1 − 0.1³))
  assert.deepStrictEqual(await clip('5px'), [16.57, 16.57, 16.57, 16.57]);
  // the padding box's 10px, 20px and 30px, moved out by 20px
  assert.deepStrictEqual(
    await clip('0 15px 25px 35px', 'border:5px solid'),
    [0, 27.52, 40, 50],
  );
});

metric('layout containment makes a stacking context', async () => {
  // what is in it is stacked in it, however high its `z-index`: under a
  // positioned box after it
  const { result } = await renderWithBytes(
    '<style>body{margin:0}</style>' +
      '<div style="contain:layout;height:20px"><div style="position:absolute;' +
      'z-index:10;width:20px;height:20px;background:#ff0000"></div></div>' +
      '<div style="position:relative;z-index:1;top:-20px;width:20px;' +
      'height:20px;background:#00ff00"></div>',
    {},
  );
  await expectPixel(result.ctx, 10, 10, '#00ff00', { message: 'on top' });
});

test("what content-visibility: hidden skips is laid out for a page's read of it", async () => {
  // a browser lays skipped content out when it is asked about it (CSS
  // Containment 2, 4.1), and every number here is Chromium's: the box laid
  // out at the size it came to, its layout containment the containing block
  // of what is positioned in it, its percentages of its width
  const { node } = await render(
    '<style>body{margin:0}#outer{width:100px;margin:8px;padding:2px;' +
      'content-visibility:hidden}#inner{margin:25px;width:50px;height:50px}' +
      '#abs{position:absolute;top:10px;left:20px;width:30%;height:5px}' +
      '#pct{width:50%;height:7px}#after{margin:16px 0}</style>' +
      '<div id="outer"><div id="inner"></div><div id="pct"></div>' +
      '<div id="abs"></div></div><p id="after">after</p>',
  );
  const el = view(node);
  const rect = (id: string) => el.elementRect(findById(el.document, id)!);
  assert.deepStrictEqual(rect('outer'), { x: 8, y: 8, width: 104, height: 4 });
  assert.deepStrictEqual(rect('inner'), {
    x: 35,
    y: 35,
    width: 50,
    height: 50,
  });
  assert.deepStrictEqual(rect('pct'), { x: 10, y: 110, width: 50, height: 7 });
  assert.deepStrictEqual(rect('abs'), { x: 28, y: 18, width: 31.2, height: 5 });
  // its offset parent the hidden box, whose layout containment makes it
  // the containing block of what is positioned in it (CSSOM View 6.2)
  const offset = el.offsetRect(findById(el.document, 'inner')!)!;
  assert.deepStrictEqual([offset.x, offset.y], [27, 27]);
  assert.strictEqual(offset.parent, findById(el.document, 'outer'));
  assert.strictEqual(
    el.computedStyle(findById(el.document, 'pct')!)!.width,
    '50px',
  );
  // and nothing of it is drawn, or moves what is after the box
  assert.strictEqual(rect('after')!.y, 28);
  assert.strictEqual(boxOf(el, 'outer').height, 4);
});

test("what a shut details holds is laid out for a page's read, as its ::details-content skips it", async () => {
  // WPT's closed-details-layout-apis: the UA sheet's content-visibility:
  // hidden is the details-content's, a box no element's, and a read of
  // what it holds stopped at the details, whose box skips nothing, and
  // answered nothing. Laid out under the summary, at its own size
  const { node } = await render(
    '<style>body{margin:0}summary{height:20px}</style>' +
      '<details id="d"><summary>s</summary>' +
      '<div id="inner" style="width:100px;height:60px"></div></details>' +
      '<p id="after" style="margin:0">after</p>',
  );
  const el = view(node);
  const rect = (id: string) => el.elementRect(findById(el.document, id)!);
  assert.deepStrictEqual(rect('inner'), {
    x: 0,
    y: 20,
    width: 100,
    height: 60,
  });
  // and it moves nothing after the details, which stays shut
  assert.strictEqual(rect('after')!.y, 20);
});

test('a scroll container content-visibility: hidden skips scrolls as it would, laid out for the read', async () => {
  // WPT's content-visibility-hidden-scrollTop-left-width-height: a page
  // scrolls it and reads where it came to, and how far it reaches
  const { node } = await render(
    '<style>body{margin:0}#outer{width:200px;height:200px;' +
      'content-visibility:hidden}#inner{width:50px;height:50px;' +
      'overflow:auto}#content{width:100px;height:100px}</style>' +
      '<div id="outer"><div id="inner"><div id="content"></div></div></div>',
  );
  const el = view(node);
  const inner = findById(el.document, 'inner')!;
  assert.deepStrictEqual(el.scrollElementTo(inner, { x: 10, y: 20 }), {
    x: 10,
    y: 20,
  });
  const state = el.scrollStateOf(inner)!;
  assert.deepStrictEqual(
    [state.x, state.y, state.width, state.height],
    [10, 20, 100, 100],
  );
  assert.strictEqual(
    el.elementRect(findById(el.document, 'content')!)!.y,
    -20,
    'what it holds moved by its offset',
  );
});

test('a scroll container that is content-visibility: hidden itself scrolls and reads as far as what it skips reaches', async () => {
  // WPT's content-visibility-090: it read as one that holds nothing
  const { node } = await render(
    '<style>body{margin:0}#outer{width:100px;height:100px;overflow:hidden;' +
      'content-visibility:hidden}#inner{margin:25px;width:250px;' +
      'height:250px}</style><div id="outer"><div id="inner"></div></div>',
  );
  const el = view(node);
  const outer = findById(el.document, 'outer')!;
  assert.deepStrictEqual(el.scrollElementTo(outer, { x: 25, y: 30 }), {
    x: 25,
    y: 30,
  });
  const state = el.scrollStateOf(outer)!;
  assert.deepStrictEqual(
    [state.x, state.y, state.width, state.height],
    [25, 30, 300, 300],
  );
});

test('style containment keeps counters and quotes in its subtree', async () => {
  // a counter made outside is not counted on inside: a new one is made,
  // for the element that counts and its later siblings; and the quotes
  // are as deep after it as they were before it
  const counters = await documentText(
    '<style>div{contain:style;counter-increment:c 123}' +
      'span{counter-increment:c}span::before{content:counter(c)}</style>' +
      '<div><span></span> <span></span></div>',
  );
  assert.ok(counters.includes('1 2'), JSON.stringify(counters));
  // and one contained in another counts apart from it as well (WPT's
  // counter-scoping-004)
  const items = await documentText(
    '<style>p{margin:0;contain:style;counter-increment:n}' +
      'p::before{content:counter(n)}i{display:block;contain:style;' +
      'counter-increment:n}i::before{content:counter(n)}</style>' +
      '<p>a<i>b</i><i>c</i></p><p>d</p><p>e</p>',
  );
  assert.ok(
    /1a\s*1b\s*2c\s*2d\s*3e/.test(items),
    `${JSON.stringify(items)}: what is in an item counts apart`,
  );
  const quotes = await documentText(
    '<style>div{quotes:"A" "Z" "1" "9"}div::before,span::before' +
      '{content:open-quote}div::after{content:close-quote}' +
      'span{contain:style}</style><div><span></span></div>',
  );
  assert.ok(quotes.includes('A1Z'), JSON.stringify(quotes));
});

test('what a style-contained element resets, its subtree does not count on', async () => {
  // the first thing to count in it makes a counter of its own, in all three
  // engines; what is read there before that is the reset, in Chromium and
  // Firefox, where WebKit reads 0
  const sheet =
    '<style>.c{contain:style}.r{counter-reset:n 3}.i{counter-increment:n}' +
    '.i::before{content:"<" counter(n) ">"}' +
    '.s::before{content:"[" counter(n) "]"}</style>';
  const text = (body: string) => documentText(sheet + body);
  // with no `n` around it, which its reset reaches its siblings for
  assert.ok(
    (
      await text(
        '<div class="c r"><span class="s"></span><span class="i"></span>' +
          '<span class="i"></span></div><span class="s"></span>',
      )
    ).includes('[3]<1><2>[3]'),
  );
  // and with one, which its reset nests in: what a build of the element
  // apart, which sees no `n`, has to come to as well. What is beside it
  // reads 3 in Firefox and WebKit, and in Chromium from 160
  assert.ok(
    (
      await text(
        '<div style="counter-reset:n 10"><div class="c r"><span class="i">' +
          '</span><span class="i"></span></div><span class="s"></span></div>',
      )
    ).includes('<1><2>[3]'),
  );
  // a child's reset is in its subtree, as its later siblings are: all three
  assert.ok(
    (
      await text(
        '<div class="c"><span style="counter-reset:n 5"></span>' +
          '<span class="i"></span></div>',
      )
    ).includes('<6>'),
  );
});

test('a style-contained list numbers its items from its start, wherever it is', async () => {
  // Chromium's and WebKit's, whose lists are no counters; Firefox's lists
  // are, and its items start at 1 here
  const list = (attrs: string) =>
    `<ol class="c"${attrs}><li>a</li><li>b</li></ol>`;
  const text = (body: string) =>
    documentText(
      '<style>.c{contain:style}li{list-style-position:inside}</style>' + body,
    );
  assert.ok((await text(list(' start="7"'))).includes('7. a8. b'));
  assert.ok(
    (await text(`<ul><li>x${list(' start="7"')}</li></ul>`)).includes(
      '7. a8. b',
    ),
  );
  assert.ok((await text(list(' reversed'))).includes('2. a1. b'));
  assert.ok((await text(list(' reversed start="9"'))).includes('9. a8. b'));
  // and a box with style containment in one counts for itself, up from 1,
  // and is no part of what the list counts down from
  const inside = (attrs: string) =>
    `<ol${attrs}><li>a</li><li>b</li><div class="c"><li>x</li><li>y</li>` +
    '</div><li>c</li></ol>';
  assert.ok((await text(inside(' reversed'))).includes('3. a2. b1. x2. y1. c'));
  assert.ok(
    (await text(inside(' reversed start="9"'))).includes(
      '9. a8. b1. x2. y7. c',
    ),
  );
  // and it leaves a list around it as it found it
  assert.ok(
    (
      await text(`<ol start="4"><li>a</li>${list(' start="7"')}<li>c</li></ol>`)
    ).includes('4. a7. a8. b5. c'),
  );
});

metric(
  "an inline box's padding below its line makes the document taller, where nothing clips it",
  async () => {
    // An inline box's fragments count in the scrollable overflow of the
    // block they are in, their padding and border with them (CSS Overflow
    // 3, 2.2; Blink adds each inline box fragment's border box). Design
    // 150's footer links, 50px of padding under their text, made Chrome's
    // page 19px taller than the box they end
    const page = (wrap: string) =>
      '<style>html,body{margin:0}body{font:16px/20px sans-serif}</style>' +
      `<div style="height:900px"></div><div${wrap}><p style="margin:0">` +
      'text <a id="a" style="padding-bottom:100px">link</a></p></div>';
    const open = await render(page(''));
    const el = view(open.node);
    await act();
    const link = el.elementRect(findById(el.document, 'a')!)!;
    const reach = link.y + link.height;
    assert.ok(reach > 1000, `the link's padding reaches ${reach}`);
    assert.ok(
      Math.abs(el.abs.height - reach) <= 1,
      `and the document with it: ${el.abs.height}`,
    );
    await open.result.unmount();
    // a box that clips what it holds is where the overflow ends
    const clipped = await render(page(' style="overflow:hidden"'));
    const inside = view(clipped.node);
    await act();
    assert.strictEqual(inside.abs.height, 920, 'clipped, the page ends at 920');
    await clipped.result.unmount();
  },
);

metric(
  "an inline drawing is cut at its overflow-clip-margin's edge",
  async () => {
    // a replaced element's `overflow` clips it, and `overflow-clip-margin`
    // moves where, out from its content box: a drawing a hundred pixels on a
    // side with ten more shows what it draws ten pixels past it (WPT's
    // overflow-clip-margin-svg), where it was cut at its box
    const { node, result } = await render(
      '<style>body{margin:0;background:#ffffff}svg{width:100px;' +
        'height:100px;overflow-clip-margin:10px;display:block}</style>' +
        '<svg><rect width="150" height="150" fill="#00aa00"></rect></svg>',
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    const at = async (x: number, y: number) =>
      Array.from(
        (
          await pixelsIn(result.ctx, {
            x: abs.x + x,
            y: abs.y + y,
            width: 1,
            height: 1,
          })
        ).slice(0, 3),
      );
    assert.deepStrictEqual(
      await at(105, 105),
      [0, 170, 0],
      'inside the margin',
    );
    assert.deepStrictEqual(await at(115, 115), [255, 255, 255], 'past it');
  },
);

metric(
  'an inline drawing that shows its overflow is cut under paint containment',
  async () => {
    // CSS Containment 2, 3.4: paint containment cuts it whatever its
    // `overflow`, at the edge `overflow-clip-margin` moves (WPT's
    // css-overflow/paint-containment-svg). It was drawn whole
    const { node, result } = await render(
      '<style>body{margin:0;background:#ffffff}svg{width:100px;' +
        'height:100px;overflow:visible;contain:paint;display:block;' +
        'overflow-clip-margin:10px}</style>' +
        '<svg><rect width="150" height="150" fill="#00aa00"></rect></svg>',
    );
    const { abs } = view(node) as unknown as { abs: { x: number; y: number } };
    const at = async (x: number, y: number) =>
      Array.from(
        (
          await pixelsIn(result.ctx, {
            x: abs.x + x,
            y: abs.y + y,
            width: 1,
            height: 1,
          })
        ).slice(0, 3),
      );
    assert.deepStrictEqual(await at(105, 50), [0, 170, 0], 'in the margin');
    assert.deepStrictEqual(await at(115, 50), [255, 255, 255], 'past it');
  },
);

metric(
  'a size-contained select is as large as one with no options',
  async () => {
    const options = '<option>One with a long label to it</option>';
    const select = (id: string, style: string, held = options) =>
      `<p><select id="${id}" style="${style}">${held}</select></p>`;
    const { node } = await render(
      select('a', '', '') +
        select('b', 'contain:size') +
        select('c', 'background:#ffffff;border:1px solid', '') +
        select('d', 'background:#ffffff;border:1px solid;contain:size') +
        select('e', '') +
        select('f', 'contain:size;contain-intrinsic-size:70px 9px;border:0'),
    );
    const el = view(node);
    const size = (id: string) => {
      const { width, height } = boxOf(el, id);
      return [width, height];
    };
    assert.deepStrictEqual(size('b'), size('a'));
    assert.deepStrictEqual(size('d'), size('c'));
    assert.ok(size('e')[0] > size('a')[0]);
    assert.ok(size('f')[0] >= 70 && size('f')[0] < size('e')[0]);
  },
);

test('a stop in a rounded box an overlay clips is cut to the overlay', async () => {
  // core scrolls a focused stop into view, and one the clips leave whole
  // made the pane scroll by what the overlay cut off: a dialog in a sheet
  // with rounded corners, in an overlay a window tall that clips, opened
  // with its lower half below the window and the page shifted up by it
  const { node } = await render(
    '<style>body{margin:0}.o{position:absolute;top:0;left:0;width:300px;' +
      'height:100px;overflow:clip}.s{margin-top:50px;border-radius:20px;' +
      'overflow:clip}a{display:block;width:100%;height:200px}</style><div class="o"><div class="s">' +
      '<a id="b" href="#x"></a></div></div>',
  );
  const el = view(node);
  await act();
  const rect = el.stopRect(findById(el.document, 'b')!);
  assert.ok(rect, 'a stop');
  assert.ok(
    rect.y + rect.height <= 100.5,
    `ends at the overlay's edge, not at ${rect.y + rect.height}`,
  );
});

test('content-visibility: auto skips what it holds far from the viewport, and lays out what it holds near it', async () => {
  // CSS Containment 2, 4.1: an element not relevant to the user skips its
  // contents under size containment, as `hidden` does, decided from where
  // its first layout puts it; one near the viewport is laid out whole
  const { node } = await render(
    '<style>body{margin:0}.cv{content-visibility:auto;' +
      'contain-intrinsic-size:50px 100px}i{display:block;height:10px}' +
      '.spacer{height:3000px}</style>' +
      '<div id="near" class="cv"><i id="a"></i></div>' +
      '<div class="spacer"></div>' +
      '<div id="far" class="cv"><i id="b"></i></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'near').height, 10);
  assert.strictEqual(boxOf(el, 'far').height, 100);
  assert.strictEqual(boxOf(el, 'far').y, 3010);
  // what it skips has no box, and a page's read of it is laid out apart
  assert.strictEqual(
    el.computedStyle(findById(el.document, 'far')!)!.contain,
    'none',
  );
});

test('content-visibility: auto far from the viewport is relevant where its overflow-clip-margin reaches it, as Blink measures it from its clip edge', async () => {
  // WPT's overflow-clip-margin-007 and -012: paint containment clips at
  // the overflow clip edge, which is where what it paints can reach
  const { node } = await render(
    '<style>body{margin:0}.cv{content-visibility:auto;' +
      'contain-intrinsic-size:50px 100px}i{display:block;height:10px}' +
      '.spacer{height:3000px}#reach{overflow-clip-margin:2950px}</style>' +
      '<div class="spacer"></div>' +
      '<div id="far" class="cv"><i></i></div>' +
      '<div id="reach" class="cv"><i></i></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'far').height, 100, 'skipped');
  assert.strictEqual(boxOf(el, 'reach').height, 10, 'laid out');
});

test('content-visibility: auto keeps what it holds while a positioned box outside it is anchored there', async () => {
  // CSS Containment 2, 4.1, as Blink has it and WPT's
  // content-visibility-anchor-positioning-004 to -007 hold: skipping the
  // section as it scrolls away would take the anchor from the box
  const { el } = await renderScrolled(
    '<style>body{margin:0}#c{position:relative;height:3000px}' +
      '#lock{height:50px;width:50px;content-visibility:auto}' +
      '#anchor{anchor-name:--a;position:absolute;left:20px;width:10px;height:10px}' +
      '#p{position:absolute;position-anchor:--a;left:anchor(right);top:0;' +
      'width:5px;height:5px}</style>' +
      '<div id="c"><div id="lock"><div id="anchor"></div></div>' +
      '<div id="p"></div></div>',
    200,
  );
  assert.strictEqual(boxOf(el, 'p').x, 30, 'anchored');
  paneOf(el).scrollTo({ y: 2500 });
  for (let i = 0; i < 6; i += 1) {
    await act(() => new Promise((r) => setTimeout(r, 20)));
  }
  assert.strictEqual(boxOf(el, 'p').x, 30, 'still anchored');
});

scriptTest(
  'contain-intrinsic-size: auto stands for the last remembered size under size containment',
  async () => {
    // CSS Sizing 4, 5.4, as WPT's contain-intrinsic-size/auto-006 holds
    // Chromium to: taken at a rendering's resize step from a box laid out
    // with its content, kept by the element through a display: none and as
    // a logical pair, and forgotten where the style says no `auto`
    const page = await scriptedPage(
      `<style>#t{width:max-content;height:max-content}
      .a{contain-intrinsic-size:auto 1px auto 2px}.s{content-visibility:hidden}
      .big{width:100px;height:50px}.v{writing-mode:vertical-lr}
      .none{display:none}</style>
    <div id="p"><div id="t"><div id="c"></div></div></div>
    <script>
      const p = document.getElementById('p');
      const t = document.getElementById('t');
      const c = document.getElementById('c');
      const out = [];
      const size = () => out.push(t.clientWidth + 'x' + t.clientHeight);
      const frame = () => new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r)));
      (async () => {
        t.className = 'a s'; c.className = 'big';
        size(); // 1x2: nothing remembered
        t.classList.remove('s');
        size(); // 100x50
        await frame();
        t.classList.add('s'); c.className = '';
        size(); // 100x50: remembered
        t.classList.add('v');
        size(); // 50x100: logical
        t.classList.remove('v');
        p.className = 'none';
        await frame();
        p.className = '';
        size(); // 100x50: kept through display: none
        t.classList.remove('a');
        size(); // 0x0
        t.classList.add('a');
        size(); // 1x2: forgotten as the style was read
        console.log('out ' + out.join(' '));
      })();
    </script>`,
    );
    assert.strictEqual(
      await page.until('out'),
      '1x2 100x50 100x50 50x100 100x50 0x0 1x2',
    );
    page.result.unmount();
  },
);

scriptTest(
  'a last remembered size of a box columns took apart is the size it was laid out at, all its fragments',
  async () => {
    // csswg-drafts#7598, as WPT's contain-intrinsic-size/auto-010 holds
    // Chromium to: 50 by 150 in two columns of 100, not the 166 by 100
    // that takes both pieces in
    const page = await scriptedPage(
      `<style>#w{column-width:100px;column-gap:16px;width:max-content;
      height:100px}#t{width:max-content;height:max-content}
      #t::before{content:"";display:block;width:50px;height:150px}
      .a{contain-intrinsic-size:auto 1px}.s{content-visibility:hidden}</style>
    <div id="w"><div id="t" class="a"></div></div>
    <script>
      const t = document.getElementById('t');
      const frame = () => new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r)));
      (async () => {
        const out = [t.getClientRects().length];
        await frame();
        t.classList.add('s');
        out.push(t.clientWidth + 'x' + t.clientHeight);
        console.log('out ' + out.join(' '));
      })();
    </script>`,
    );
    assert.strictEqual(await page.until('out'), '2 50x150');
    page.result.unmount();
  },
);

scriptTest(
  "a frame's document with no realm of its own remembers its sizes at the page's resize step",
  async () => {
    // its view takes none at a paint, as a document whose scripts run does
    // not, and only the page's own was taken (WPT's
    // contain-intrinsic-size/forget-on-disconnect-in-iframe)
    const page = await scriptedPage(
      `<iframe id="f" srcdoc='<div id="t" style="contain-intrinsic-size:auto 1px auto 2px;width:max-content;height:max-content"><div id="c" style="width:100px;height:50px"></div></div>'></iframe>
    <script>
      const frame = () => new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r)));
      onload = async () => {
        const doc = document.getElementById('f').contentDocument;
        const t = doc.getElementById('t');
        const c = doc.getElementById('c');
        const out = [t.clientWidth + 'x' + t.clientHeight];
        await frame();
        t.style.contentVisibility = 'hidden';
        c.style.width = '66px';
        out.push(t.clientWidth + 'x' + t.clientHeight);
        console.log('out ' + out.join(' '));
      };
    </script>`,
    );
    assert.strictEqual(await page.until('out'), '100x50 100x50');
    page.result.unmount();
  },
);

scriptTest(
  'a CSS animation in what content-visibility: auto skips goes on: listed, sought into its style, and started where it was made there',
  async () => {
    // CSS Containment 2, 4.1: what is skipped is still in the document and
    // displayed, so its animations are not cancelled as under
    // `display: none`, as WPT's content-visibility-animation-in-auto-subtree
    // holds; one made in it starts, with no paint to start it
    const page = await scriptedPage(
      `<style>#c{content-visibility:auto}
      @keyframes f{from{opacity:1}to{opacity:0}}
      .a{animation:f 1s linear 2 alternate;height:10px}</style>
    <div id="s"></div><div id="c"></div>
    <script>
      const frames = (n) => new Promise((r) => {
        const f = () => (--n <= 0 ? r() : requestAnimationFrame(f));
        requestAnimationFrame(f);
      });
      (async () => {
        const c = document.getElementById('c');
        const s = document.getElementById('s');
        const t = document.createElement('div');
        t.className = 'a';
        c.appendChild(t);
        const a = t.getAnimations()[0];
        await a.ready;
        await frames(1);
        s.style.height = '300vh';
        await frames(1);
        const out = [t.getAnimations().length];
        a.currentTime = 1500;
        out.push(getComputedStyle(t).opacity);
        await frames(2);
        out.push(t.getAnimations().length);
        const u = document.createElement('div');
        u.className = 'a';
        c.appendChild(u);
        const b = u.getAnimations()[0];
        out.push(!!b);
        await b.ready;
        out.push(b.playState);
        console.log('out ' + out.join(' '));
      })();
    </script>`,
    );
    assert.strictEqual(await page.until('out'), '1 0.5 1 true running');
    page.result.unmount();
  },
);

test('a size-contained box a least height makes taller parts its last child’s margin from its bottom', async () => {
  // it is as tall as nothing without it (WPT's css-contain/
  // contain-size-min-height-margin-001)
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="contain:size;min-height:50px">' +
      '<div style="height:60px;margin-bottom:100px"></div></div>' +
      '<div id="a" style="height:10px"></div>',
  );
  assert.strictEqual(boxOf(view(node), 'a').y, 50);
});
