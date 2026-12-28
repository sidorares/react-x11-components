// <Html> — what HTML's own elements and attributes look like.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import {
  act,
  cleanup,
  fireEvent,
  renderX11,
  screen,
  userEvent,
} from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import { Html, useHtmlHandle } from '../../src/index.js';
import { animationClock } from '../../src/html/node.js';
import type { Box } from '../../src/html/layout/boxes.js';
import { holdClock } from '../held-clock.js';
import { parseColor } from '../../src/html/css/values.js';
import { setModal, shadowRootOf } from '../../src/html/dom.js';
import { isInert } from '../../src/html/focus.js';
import type { Element, HtmlViewNode } from '../../src/html/index.js';
import {
  FONTS,
  boxOf,
  bytesApart,
  clipsAround,
  drawnText,
  edgesOf,
  fillsOf,
  findById,
  h,
  metric,
  pixelsIn,
  pointIn,
  render,
  snapshot,
  view,
} from './harness.js';
import type { LaidBox, PaintOp } from './harness.js';

afterEach(cleanup);

test("a body's margin attributes are two sides each, and rightmargin and bottommargin nothing", async () => {
  const margins = async (attrs: string) => {
    const { node } = await render(`<body id="b" ${attrs}>x</body>`);
    const box = boxOf(view(node), 'b') as unknown as Record<string, number>;
    return [box.marginTop, box.marginRight, box.marginBottom, box.marginLeft];
  };
  assert.deepStrictEqual(await margins('marginwidth=30'), [8, 30, 8, 30]);
  assert.deepStrictEqual(await margins('marginheight=30'), [30, 8, 30, 8]);
  assert.deepStrictEqual(await margins('leftmargin=30'), [8, 30, 8, 30]);
  assert.deepStrictEqual(await margins('topmargin=30'), [30, 8, 30, 8]);
  assert.deepStrictEqual(await margins('rightmargin=30'), [8, 8, 8, 8]);
  assert.deepStrictEqual(await margins('bottommargin=30'), [8, 8, 8, 8]);
  // the first that is a number, whatever follows it, and none that is below 0
  assert.deepStrictEqual(
    await margins('marginwidth=30 leftmargin=40 rightmargin=50'),
    [8, 30, 8, 30],
  );
  assert.deepStrictEqual(
    await margins('marginwidth=abc leftmargin=40'),
    [8, 40, 8, 40],
  );
  assert.deepStrictEqual(await margins('marginwidth=30%'), [8, 30, 8, 30]);
  assert.deepStrictEqual(await margins('marginwidth=30.7'), [8, 30, 8, 30]);
  assert.deepStrictEqual(await margins('marginwidth=-5'), [8, 8, 8, 8]);
  assert.deepStrictEqual(await margins('marginwidth=0'), [8, 0, 8, 0]);
  // and a rule of the page's is over all of them
  const { node } = await render(
    '<style>body { margin: 2px }</style><body id="b" marginwidth=30>x</body>',
  );
  assert.strictEqual(edgesOf(boxOf(view(node), 'b')).marginLeft, 2);
});

test('a fieldset is a block container, whatever display it is given', async () => {
  // HTML's rendering section, the fieldset and legend elements: an outer
  // display type of inline behaves as `inline-block`, and anything else as
  // `flow-root`. Left an inline box, a fieldset's size applied to nothing
  // (display-inline-on-block-container.html); left a table's cell, it was
  // wrapped in a table nobody wrote (table-display-on-fieldset.html)
  const fieldset = (id: string, display: string) =>
    `<fieldset id="${id}" style="display:${display};width:40px;height:20px;` +
    'margin:0;padding:0;border:none"></fieldset>';
  const square = '<i style="display:inline-block;width:20px;height:20px"></i>';
  const row = (id: string, display: string) =>
    `<div id="${id}-row" style="width:200px;font-size:0;line-height:0">` +
    `${square}${fieldset(id, display)}${square}</div>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      row('inline', 'inline') +
      row('itable', 'inline-table') +
      row('cell', 'table-cell') +
      row('caption', 'table-caption') +
      row('trow', 'table-row') +
      row('item', 'list-item') +
      row('flex', 'flex'),
  );
  const el = view(node);
  const displayOf = (id: string) =>
    (boxOf(el, id) as unknown as { style: { display: string } }).style.display;
  const sizeOf = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
  // on the line between the two squares, at its own size
  for (const id of ['inline', 'itable']) {
    assert.strictEqual(displayOf(id), 'inline-block', id);
    assert.deepStrictEqual(sizeOf(id), [40, 20], id);
    assert.strictEqual(boxOf(el, id).x, 20, id);
    assert.strictEqual(boxOf(el, `${id}-row`).height, 20, id);
  }
  // a block, between the lines of the squares, in no table of its own
  for (const id of ['cell', 'caption', 'trow', 'item']) {
    assert.strictEqual(displayOf(id), 'block', id);
    assert.deepStrictEqual(sizeOf(id), [40, 20], id);
    assert.strictEqual(boxOf(el, id).x, 0, id);
    assert.strictEqual(boxOf(el, `${id}-row`).height, 60, id);
  }
  // and a flex box is one
  assert.strictEqual(displayOf('flex'), 'flex');
});

test('a fieldset reads back the display it was given, laid out as a block container', async () => {
  // HTML's rendering section: the used value is a block container's, and
  // the computed value is what was written, which getComputedStyle reads.
  // It read the used value, `block` for a table's part or a list item and
  // `inline-block` for `inline` (fieldset-display.html)
  const shown = [
    'table',
    'table-cell',
    'list-item',
    'inline',
    'inline-table',
    'ruby',
    'ruby-text',
    'block ruby',
  ];
  const { node } = await render(
    shown
      .map((d) => `<fieldset id="${d}" style="display:${d}">x</fieldset>`)
      .join('') + '<fieldset id="flow" style="display:flow-root">x</fieldset>',
  );
  const el = view(node);
  const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  for (const d of shown) assert.strictEqual(style(d).display, d, d);
  assert.strictEqual(style('flow').display, 'flow-root');
  // and the box is still laid out as one
  const box = (id: string) =>
    (boxOf(el, id) as unknown as { style: { display: string } }).style.display;
  assert.strictEqual(box('table'), 'block');
  assert.strictEqual(box('inline'), 'inline-block');
  assert.strictEqual(box('ruby'), 'inline-block');
  assert.strictEqual(box('block ruby'), 'block');
});

test("a button told to be a table's part is an atomic inline, in no table and no row", async () => {
  // CSS Display 3, 2.4: a layout-internal `display` on a replaced element
  // is handled as `inline`, and a button's box is a widget's, as Blink and
  // WebKit have it. Left a cell, two buttons were the cells of one row of a
  // table nobody wrote: the second as tall as the first, and each with its
  // label where `vertical-align` puts a cell's
  // (display-table-cell-on-button.html)
  const button = (id: string, display: string, height = '') =>
    `<button id="${id}" style="display:${display};vertical-align:bottom;` +
    `width:100px;margin:0;${height}">x</button>`;
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      `<div>${button('tall', 'table-cell', 'height:100px')}` +
      `${button('short', 'table-cell')}</div>` +
      `<div>${button('row', 'table-row')}${button('group', 'table-row-group')}` +
      `${button('caption', 'table-caption')}${button('column', 'table-column')}</div>` +
      `<div>${button('ref', 'inline-block')}</div>`,
  );
  const el = view(node);
  const displayOf = (id: string) =>
    (boxOf(el, id) as unknown as { style: { display: string } }).style.display;
  for (const id of ['tall', 'short', 'row', 'group', 'caption', 'column']) {
    assert.strictEqual(displayOf(id), 'inline-block', id);
    assert.strictEqual(boxOf(el, id).width, 100, id);
  }
  const ref = boxOf(el, 'ref');
  const [tall, short] = [boxOf(el, 'tall'), boxOf(el, 'short')];
  assert.strictEqual(tall.height, 100);
  // as tall as its own label makes it, beside the tall one, on its line
  assert.strictEqual(short.height, ref.height);
  assert.strictEqual(short.x, 100);
  assert.strictEqual(short.y + short.height, tall.y + tall.height);
  // and the four others side by side on a line of their own
  assert.deepStrictEqual(
    ['row', 'group', 'caption', 'column'].map((id) => boxOf(el, id).x),
    [0, 100, 200, 300],
  );
});

test('a fieldset clamps none of its lines, whatever its line-clamp says', async () => {
  // HTML 15.3.13: what a fieldset holds is in an anonymous box of its own,
  // so the fieldset is no line-clamp container, and no engine clamps it
  // (WPT's line-clamp-form-fieldset-001)
  const lines = '<i></i>'.repeat(4);
  const { node } = await render(
    '<style>body{margin:0}fieldset{margin:0;padding:0;border:0}' +
      'i{display:block;height:10px}p{margin:0;font-size:10px}</style>' +
      `<fieldset id="f" style="line-clamp:2">${lines}` +
      '<p id="p">a<br>b<br>c</p></fieldset>' +
      `<div id="d" style="line-clamp:2"><p id="q">a<br>b<br>c</p></div>`,
  );
  const el = view(node);
  const { y, height } = boxOf(el, 'p');
  assert.strictEqual(y, 40);
  assert.strictEqual(boxOf(el, 'f').height, y + height, 'all it holds');
  assert.ok(boxOf(el, 'd').height < height, 'where a block is clamped');
});

test('a -webkit-box fieldset is laid out as a block, and reads back -webkit-box', async () => {
  // only `flex` and `grid` reach a fieldset's content box; Blink lays a
  // `-webkit-box` one out as a block (WPT's compat/webkit-box-fieldset)
  const { node } = await render(
    '<fieldset id="f" style="display: -webkit-box"><div id="c" style="height: 10px"></div></fieldset>' +
      '<fieldset id="g" style="display: -webkit-inline-box">x</fieldset>',
  );
  const el = view(node);
  const fieldset = el.elementRect(findById(el.document, 'f')!)!;
  const child = el.elementRect(findById(el.document, 'c')!)!;
  assert.ok(
    child.width > fieldset.width - 40,
    `child ${child.width} of ${fieldset.width}`,
  );
  const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  assert.strictEqual(style('f').display, '-webkit-box');
  assert.strictEqual(style('g').display, '-webkit-inline-box');
});

test("a fieldset's first baseline is its content's, past its legend", async () => {
  // HTML's rendering section, the fieldset and legend elements: the
  // rendered legend is no part of the fieldset's content, and the
  // fieldset's baselines are its anonymous content box's. Aligned by its
  // first baseline in a flex box, a fieldset stood by its legend's line,
  // a line above where every engine stands it
  // (css-flexbox/fieldset-baseline-alignment.html)
  const { node } = await render(
    '<style>body{margin:0;font:16px/20px sans-serif}' +
      'fieldset{margin:0;padding:0;border:0}legend{padding:0}</style>' +
      '<div style="display:flex;align-items:baseline">' +
      '<div id="beside">beside</div>' +
      '<fieldset id="set"><legend id="legend">legend</legend>' +
      '<div id="content">content</div></fieldset>' +
      // and one with no legend by its first line, as any block is
      '<fieldset id="bare"><div id="first">first</div></fieldset></div>',
  );
  const el = view(node);
  const y = (id: string) => boxOf(el, id).y;
  assert.strictEqual(y('beside'), y('content'), 'level with its content');
  assert.strictEqual(y('legend'), y('content') - 20, 'the legend a line up');
  assert.strictEqual(y('first'), y('content'));
});

test("a fieldset's last baseline is its content's, past a legend after it", async () => {
  // as its first baseline is: a legend after the content is still laid out
  // over the block-start border, and is no part of the content. Aligned by
  // its last baseline, a fieldset stood by its legend's line, the
  // content's last line below where every engine has it (WPT's
  // css-flexbox flex-align-baseline-fieldset-001)
  const { node } = await render(
    '<style>body{margin:0;font:16px/20px sans-serif}' +
      'fieldset{margin:0;padding:0;border:0}legend{padding:0}</style>' +
      '<div style="display:flex;align-items:last baseline">' +
      '<div id="beside">beside</div>' +
      '<fieldset id="set"><div>first</div><div id="content">content</div>' +
      '<legend id="legend">legend</legend></fieldset></div>',
  );
  const el = view(node);
  const y = (id: string) => boxOf(el, id).y;
  assert.strictEqual(y('beside'), y('content'), 'level with its last line');
  assert.strictEqual(y('legend'), 0, 'the legend at the top');
});

test("a fieldset's rendered legend is in the room its block-start border takes, its border box centred over the border", async () => {
  // HTML 15.3.13: the first `<legend>` child that neither floats nor is
  // absolutely positioned, whatever comes before it, is laid out over the
  // block-start border, as wide as it needs, and what else the fieldset
  // holds is laid out after it. It was a block in the fieldset's flow, as
  // wide as the fieldset, after what came before it
  // (legend-block-position-centering.html, legend-float-abspos.html)
  const { node } = await render(
    '<style>body{margin:0}fieldset{margin:0;padding:0}' +
      'legend{padding:0}</style>' +
      // a border wider than the legend: centred on it
      '<fieldset id="wide" style="border:100px solid"><legend id="w1" ' +
      'style="height:0;border:25px solid">&#8203;</legend><br></fieldset>' +
      // a legend taller than the border: at the top, and the content past it
      '<fieldset id="tall" style="border:2px solid;padding:0 20px">' +
      '<div id="before" style="height:10px"></div>' +
      '<legend id="float" style="float:left;height:5px;width:5px"></legend>' +
      '<legend id="abs" style="position:absolute;height:5px"></legend>' +
      '<legend id="t1" style="height:50px;width:30px"></legend>' +
      '<legend id="t2" style="height:5px"></legend></fieldset>' +
      // a height of its own less the legend's room past the border
      '<fieldset id="sized" style="border:2px solid;block-size:200px">' +
      '<legend style="height:102px"></legend>' +
      '<div id="filled" style="height:100%"></div></fieldset>' +
      // and auto margins centre it
      '<fieldset id="mid" style="border:2px solid;width:200px">' +
      '<legend id="m1" style="margin:0 auto;width:40px;height:10px">' +
      '</legend></fieldset>',
  );
  const el = view(node);
  const at = (id: string) => boxOf(el, id);
  assert.strictEqual(at('w1').y - at('wide').y, 25, 'centred on the border');
  const tall = at('tall');
  const t1 = at('t1');
  assert.deepStrictEqual(
    [t1.x - tall.x, t1.y - tall.y, t1.width],
    [22, 0, 30],
    'at the top, past the border and the padding, as wide as it is',
  );
  assert.strictEqual(
    at('before').y - tall.y,
    50,
    'what came before it is laid out past it',
  );
  assert.strictEqual(at('t2').y, at('before').y + 10, 'a second one too');
  assert.strictEqual(tall.height, 50 + 10 + 5 + 2, 'its room and its flow');
  assert.ok(at('float').y > tall.y + 2, 'a float is no rendered legend');
  assert.strictEqual(at('filled').height, 100, 'its height less the spill');
  assert.strictEqual(at('sized').height, 204, 'as tall as its height says');
  const mid = at('mid');
  assert.strictEqual(at('m1').x - mid.x, 2 + 80, 'centred by its margins');
});

test("a flex or grid fieldset's rendered legend is in its block-start border, and no item of the rest", async () => {
  // HTML 15.3.13: the legend is laid out in the border's room whatever the
  // fieldset's display, and the anonymous fieldset content box is the flex
  // or grid container. It was laid out as one of the items, beside the
  // rest (flex-legend-float-abspos.html)
  const fieldset = (display: string) =>
    `<fieldset id="${display}" style="display:${display};margin:0;` +
    'padding:20px;border:10px solid;width:300px">' +
    `<div id="${display}-div" style="height:16px">div</div>` +
    `<legend id="${display}-float" style="float:left;height:10px"></legend>` +
    `<legend id="${display}-legend" style="height:10px;width:40px"></legend>` +
    '</fieldset>';
  const { node } = await render(
    '<style>body{margin:0}legend{padding:0}</style>' +
      fieldset('flex') +
      fieldset('grid'),
  );
  const el = view(node);
  for (const d of ['flex', 'grid']) {
    const box = boxOf(el, d);
    const legend = boxOf(el, `${d}-legend`);
    assert.deepStrictEqual(
      [legend.x - box.x, legend.y - box.y],
      [30, 0],
      `${d}: over the border, at the content box's start`,
    );
    // the rest laid out past the border, the padding and nothing more
    assert.strictEqual(boxOf(el, `${d}-div`).y - box.y, 30, d);
    // a floated legend is an item of the rest
    assert.strictEqual(boxOf(el, `${d}-float`).y > box.y + 10, true, d);
  }
});

test("a fieldset's content either side of its rendered legend is one run, changed in place as built whole", async () => {
  // HTML 15.3.13: all but the legend is in a box of its own, so the text
  // before the legend and after it is on one line. The legend broke it in
  // two (WPT's fieldset-content-before-legend, fieldset-generated-content)
  const page = (before: string) =>
    '<style>fieldset{display:inline-block;padding:0;margin:0}legend{' +
    'padding:0}.g::before{content:"X"}.f{display:inline-flex}</style>' +
    `<fieldset id="t">${before} <legend id="l">A</legend> Y</fieldset>` +
    `<fieldset id="r"><legend>A</legend>${before} Y</fieldset>` +
    '<fieldset id="tg" class="g"><legend>A</legend>Y</fieldset>' +
    '<fieldset id="rg"><legend>A</legend>XY</fieldset>' +
    '<fieldset id="tf" class="f">X<legend>A</legend>Y</fieldset>' +
    '<fieldset id="rf" class="f"><legend>A</legend>XY</fieldset>' +
    // and after a block, the run is on its own, before the legend or not
    '<fieldset id="tb"><p>P</p>X <legend>A</legend>Y</fieldset>' +
    '<fieldset id="rb"><legend>A</legend><p>P</p>X Y</fieldset>';
  const { node } = await render(page('XXXX'), 800);
  const el = view(node);
  const size = (id: string) => {
    const r = boxOf(el, id);
    return [r.width, r.height];
  };
  const same = (when: string) => {
    for (const k of ['', 'g', 'f', 'b']) {
      const [t, r] = [size(`t${k}`), size(`r${k}`)];
      assert.strictEqual(t[1], r[1], `${when}, ${k}`);
      // each run of text is rounded up to a 64th on its own
      assert.ok(Math.abs(t[0] - r[0]) < 0.1, `${when}, ${k}: ${t[0]} ${r[0]}`);
    }
  };
  same('built');
  const wide = size('t')[0];
  // a change to the legend, and one to the text before it
  const text = (id: string, at: number, data: string) => {
    const parent = findById(el.document, id)!;
    const target = parent.children[at] as unknown as { data: string };
    target.data = data;
    return act(() =>
      el.touchDocument([
        { type: 'characterData', target: target as never, oldValue: null },
      ] as never),
    );
  };
  await text('l', 0, '');
  assert.deepStrictEqual(size('t')[0], wide, 'the legend emptied');
  await text('l', 0, 'A');
  await text('t', 0, 'X ');
  assert.ok(size('t')[0] < wide, 'the text before it shorter');
  await text('t', 0, 'XXXX ');
  same('put back');
});

test('the text of a display: contents legend is no rendered legend, and a legend in it is', async () => {
  // WPT's css-display/display-contents-fieldset-nested-legend: a text is its
  // element's, and the outer legend's was taken for the legend it is in
  const { node } = await render(
    '<fieldset id="nested"><legend style="display:contents">P' +
      '<legend>legend</legend>ASS</legend></fieldset>' +
      '<fieldset id="plain">P<legend>legend</legend>ASS</fieldset>',
  );
  const el = view(node);
  const height = (id: string) =>
    el.elementRect(findById(el.document, id) as never)!.height;
  assert.equal(height('nested'), height('plain'));
});

test("an inline flex fieldset stands by its last baseline on its content's last line, and not on its legend's", async () => {
  // WPT's css-inline/baseline-source/baseline-source-last-002: with the
  // legend after the content, the line it is on was taken for the last
  const { node } = await render(
    '<style>body{margin:0;font:16px/20px serif}legend{padding:0}' +
      'fieldset{display:inline-flex;flex-direction:column;margin:0;' +
      'padding:0;border:10px solid;baseline-source:last}</style>' +
      '<div id="a"><i id="x">x</i><fieldset>one<br>two</fieldset></div>' +
      '<div id="b"><i id="y">x</i><fieldset>one<br>two<legend>l</legend>' +
      '</fieldset></div>',
  );
  const el = view(node);
  const down = (id: string, line: string) =>
    el.elementRect(findById(el.document, id) as never)!.y - boxOf(el, line).y;
  // the legend's line makes the border 10px deeper, and moves the content
  // and the line beside it as far
  assert.equal(down('y', 'b') - down('x', 'a'), 10);
});

test('a size-contained fieldset is sized as though it had no legend, and a set height is not grown for one', async () => {
  // WPT's contain-size-fieldset-002/-003: under size containment the
  // legend counts for nothing, as what else the fieldset holds does; and
  // its room comes out of a height the fieldset sets, at least the room
  // and the padding (Chromium's fieldset layout). Since the legend went
  // in the border (#2698) a contained fieldset added its legend's room
  const { node } = await render(
    '<style>body{margin:0}fieldset{margin:0;padding:0;border:2px solid}' +
      'legend{padding:0;height:20px}</style>' +
      '<fieldset id="auto" style="contain:size"><legend></legend><div style="height:50px"></div></fieldset>' +
      '<fieldset id="min" style="contain:size;min-height:30px"><legend></legend></fieldset>' +
      '<fieldset id="set" style="contain:size;height:30px"><legend></legend></fieldset>' +
      '<fieldset id="free" style="height:30px"><legend></legend></fieldset>' +
      '<fieldset id="short" style="height:5px"><legend></legend></fieldset>' +
      '<fieldset id="grown"><legend></legend><div style="height:50px"></div></fieldset>',
  );
  const el = view(node);
  const height = (id: string) => boxOf(el, id).height;
  assert.strictEqual(height('auto'), 4, 'its borders alone');
  assert.strictEqual(height('min'), 34, 'its least height and borders');
  assert.strictEqual(height('set'), 34, 'its height and borders');
  assert.strictEqual(height('free'), 34, 'the legend eats from its height');
  assert.strictEqual(height('short'), 22, 'and no shorter than its room');
  assert.strictEqual(height('grown'), 20 + 50 + 2, 'its room and its flow');
});

metric(
  "a fieldset's border is drawn through the middle of its legend, and none of it behind the legend",
  async () => {
    const { result, node } = await render(
      '<style>body{margin:0;background:#ffffff}' +
        'fieldset{margin:0;padding:0;width:100px;height:40px;' +
        'border:2px solid #ff0000;background:#00ff00}' +
        'legend{margin-left:30px;padding:0;width:40px;height:20px}</style>' +
        '<fieldset id="f"><legend id="l"></legend></fieldset>',
    );
    await act();
    const el = view(node);
    const at = (node as unknown as { abs: { x: number; y: number } }).abs;
    const f = boxOf(el, 'f');
    const pixel = async (x: number, y: number) => {
      const [r, g, b] = await pixelsIn(result.ctx, {
        x: at.x + f.x + x,
        y: at.y + f.y + y,
        width: 1,
        height: 1,
      });
      return `${r},${g},${b}`;
    };
    // the border's top through the legend's middle, 9px down
    assert.strictEqual(await pixel(10, 10), '255,0,0', 'the border');
    assert.strictEqual(await pixel(10, 4), '255,255,255', 'none above it');
    assert.strictEqual(await pixel(50, 10), '0,255,0', 'none behind it');
    assert.strictEqual(await pixel(90, 10), '255,0,0', 'past the legend');
  },
);

test('an anchor with no href is drawn as the text around it', async () => {
  const { node } = await render(
    '<p style="color:#123456"><a id="n">name</a> <a id="l" href="#">link</a></p>',
  );
  const el = view(node);
  const styleOf = (id: string) =>
    (
      boxOf(el, id) as unknown as {
        style: { color: string; textDecorationLine: string };
      }
    ).style;
  assert.strictEqual(styleOf('n').color, parseColor('#123456'));
  assert.strictEqual(styleOf('n').textDecorationLine, 'none');
  assert.notStrictEqual(styleOf('l').color, parseColor('#123456'));
});

test('an hr with no width set is as wide as its line', async () => {
  const { node } = await render(
    '<style>body{margin:0}</style><hr id="a"><hr id="b" style="width:50%">',
    400,
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').width, 400);
  // a percentage of its content box, its two 1px borders outside it
  assert.strictEqual(boxOf(el, 'b').width, 202);
});

test('a marquee is an inline block, as wide as its line where it sets no width, and what follows it is on its line', async () => {
  // HTML 15.5.10; WPT's marquee-with-trusted-types and
  // marquee-min-intrinsic-size
  const { node } = await render(
    '<style>body{margin:0}</style><marquee id="a" scrollamount="0">x</marquee>' +
      '<div><marquee id="b" scrollamount="0" style="width:50px">x</marquee><span id="after" style="display:inline-block">y</span></div>',
    400,
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').width, 400);
  const marquee = boxOf(el, 'b');
  const after = boxOf(el, 'after');
  assert.ok(after.x >= marquee.x + 50, `after at ${after.x}`);
  assert.ok(after.y < marquee.y + marquee.height, 'on the same line');
});

test("an hr is HTML's grey inset rule, its size its height or its borders, and beside a float", async () => {
  // HTML 15.3.11: a box of no content with a 1px inset border, a shaded
  // one's `size` its height and a solid one's (`color`, `noshade`) its
  // borders' twice; it hides its overflow, so it stands beside a float
  const { node } = await render(
    '<style>body{margin:0}hr{margin:0}</style>' +
      '<hr id="a"><hr id="b" size="10"><hr id="c" size="1">' +
      '<hr id="d" size="8" noshade>' +
      '<div style="float:left;width:50px;height:50px"></div><hr id="e">',
    400,
  );
  const el = view(node);
  type Ruled = LaidBox & {
    style: {
      borderTopWidth: number;
      borderBottomWidth: number;
      borderTopStyle: string;
    };
  };
  const box = (id: string) => boxOf(el, id) as Ruled;
  const a = box('a');
  assert.strictEqual(a.height, 2, 'two borders and nothing between');
  assert.strictEqual(a.style.borderTopStyle, 'inset');
  assert.strictEqual(box('b').height, 10, 'its size, borders and all');
  assert.strictEqual(box('c').height, 1, 'its bottom border gone at 1');
  const d = box('d');
  assert.strictEqual(d.style.borderTopStyle, 'solid', 'noshade is solid');
  assert.strictEqual(d.style.borderTopWidth, 4, 'each border half its size');
  assert.strictEqual(box('e').x, 50, 'beside the float');
  assert.strictEqual(box('e').width, 350);
});

test('align places a table, and <center> or an aligned cell centres the blocks in it', async () => {
  const { node } = await render(
    '<style>body{margin:0}table{border-spacing:0}td{padding:0}</style>' +
      // the frame of nearly every mail: centred, its text left alone
      '<table id="t1" align="center" width="200"><tr><td id="c1">x</td></tr></table>' +
      '<center><table id="t2" width="100"><tr><td>x</td></tr></table></center>' +
      '<div align="center"><table id="t3" width="100"><tr><td>x</td></tr></table></div>' +
      // a button: no width, so centred once it has shrunk to its cell
      '<table id="t4" align="center"><tr><td>Button</td></tr></table>' +
      '<table id="t5" align="right" width="100"><tr><td>x</td></tr></table>' +
      '<table width="400" style="clear:both"><tr><td align="center">' +
      '<table id="t6" width="50"><tr><td>x</td></tr></table></td></tr></table>' +
      // what mail's own CSS writes for it
      '<div style="text-align:-webkit-center"><div id="d" style="width:100px">x</div></div>',
    400,
  );
  const el = view(node);
  const x = (id: string) => boxOf(el, id).x;
  assert.strictEqual(x('t1'), 100);
  assert.strictEqual(x('t2'), 150);
  assert.strictEqual(x('t3'), 150);
  const t4 = boxOf(el, 't4');
  assert.ok(Math.abs(t4.x - (400 - t4.width) / 2) < 0.01, 'centred shrunk');
  assert.strictEqual(x('t5'), 300, 'floated right');
  assert.strictEqual(x('t6'), 175);
  assert.strictEqual(x('d'), 150);
  const align = (boxOf(el, 'c1') as unknown as { style: { textAlign: string } })
    .style.textAlign;
  assert.notStrictEqual(align, 'center', "the table's text is its own");
});

test('align is image alignment on an image button and an embedded object as on an image, abscenter among its keywords', async () => {
  // HTML 15.4.3: `<input type=image align=right>` floats right, as an
  // `<img>` does; it, an `<object>`, an `<embed>` and an `<iframe>` had no
  // image alignment at all (input-align-right-1.html), and `abscenter` was
  // no keyword of it
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<input id="button" type="image" align="right" alt="x">' +
      '<input id="text" align="right">' +
      '<object id="object" align="left"></object>' +
      '<embed id="embed" align="RIGHT">' +
      '<iframe id="frame" align="left"></iframe>' +
      '<img id="center" align="abscenter" width="5" height="5">',
  );
  const el = view(node);
  const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  assert.strictEqual(style('button').float, 'right');
  assert.strictEqual(style('text').float, 'none', 'a text field has none');
  assert.strictEqual(style('object').float, 'left');
  assert.strictEqual(style('embed').float, 'right');
  assert.strictEqual(style('frame').float, 'left');
  assert.strictEqual(style('center')['vertical-align'], 'middle');
});

test('border is a solid border on an image, an object and an image button, as wide as a number above zero', async () => {
  // HTML 15.4.3: the attribute parsed as a non-negative integer, `50%` as
  // 50, sets each side's width and a solid style where it is above zero
  // (img_border_percent.xhtml, object_border_pixel.xhtml); zero, what is
  // no number and another element's set nothing
  const { node } = await render(
    '<img id="i" border="50%" width="5" height="5">' +
      '<img id="z" border="0" width="5" height="5">' +
      '<img id="n" border="x" width="5" height="5">' +
      '<object id="o" border="7"></object>' +
      '<input id="b" type="image" border="+3" alt="x">' +
      '<input id="t" border="3">' +
      '<embed id="e" border="3">',
  );
  const el = view(node);
  const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  const border = (id: string) =>
    `${style(id)['border-top-width']} ${style(id)['border-left-style']}`;
  assert.strictEqual(border('i'), '50px solid');
  assert.strictEqual(border('z'), '0px none');
  assert.strictEqual(border('n'), '0px none');
  assert.strictEqual(border('o'), '7px solid');
  assert.strictEqual(border('b'), '3px solid');
  assert.notStrictEqual(border('t'), '3px solid', 'a text field has none');
  assert.strictEqual(border('e'), '0px none', 'nor an embed');
});

test("a popover attribute hides an HTML element and nothing of another language's", async () => {
  // HTML's sheet is in HTML's namespace (15.2), so its `[popover]` rules
  // reach no SVG or MathML element (WPT popover-and-svg): an `<svg>` with
  // the attribute is drawn where it is, and a `<div>` with it is hidden
  const { node } = await render(
    '<div id="d" popover>x</div>' +
      '<svg id="s" popover width="10" height="10"></svg>' +
      '<math id="m" popover><mi>x</mi></math>',
  );
  const el = view(node);
  const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  assert.strictEqual(style('d').display, 'none');
  assert.strictEqual(style('d').position, 'fixed');
  assert.notStrictEqual(style('s').display, 'none', 'an svg is drawn');
  assert.strictEqual(style('s').position, 'static');
  assert.notStrictEqual(style('m').display, 'none', 'and a formula');
});

test("a list, a definition and a figure are indented the HTML standard's 40px, whatever the size", async () => {
  // HTML 15.3.3 and 15.3.8: the indents are lengths, not ems. At 2.5em, a
  // list in a 10px sidebar was indented 25px, and one in a 20px article 50
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<div style="font-size:10px"><ul id="u"><li id="a">item</li></ul>' +
      '<dl><dt>term</dt><dd id="d">definition</dd></dl>' +
      '<figure id="f">figure</figure></div>' +
      '<ol id="o" style="font-size:20px"><li id="b">item</li></ol>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'a').x, 40, 'a list item at 10px');
  assert.strictEqual(boxOf(el, 'b').x, 40, 'and at 20px');
  assert.strictEqual(boxOf(el, 'd').x, 40, 'a definition');
  assert.strictEqual(boxOf(el, 'f').x, 40, 'a figure');
});

test("a pre and its code are HTML's: no padding, no scroll, no size of their own", async () => {
  // HTML 15.3.3 and 15.3.4 give a `<pre>` its margins, `white-space: pre`
  // and the generic monospace, and code, kbd, samp and tt the family alone.
  // The sheet framed every pre in 0.7em 0.9em of padding and a scroll, and
  // set it and its code at 0.9em: joshwcomeau.com's code blocks, which no
  // browser pads, were 20px taller than Chrome's and their code a tenth
  // smaller. The code face is the generic's, at its size
  const { node } = await render(
    '<style>body{margin:0}</style>' +
      '<pre id="p">pre</pre>' +
      '<div id="d" style="font-family:monospace;white-space:pre">pre</div>' +
      '<pre><code id="c" style="font-family:Menlo, Courier">code</code></pre>' +
      '<p>a <code id="i">code</code> <kbd id="k">kbd</kbd></p>' +
      '<div style="font-size:15px"><pre id="r">pre</pre></div>',
    400,
    { fontSize: 16 },
  );
  const el = view(node);
  const box = (id: string) =>
    boxOf(el, id) as LaidBox & {
      style: {
        fontSize: number;
        paddingTop: unknown;
        paddingLeft: unknown;
        marginTop: unknown;
        overflowX: string;
      };
    };
  const pre = box('p');
  assert.strictEqual(pre.style.fontSize, 13, "the generic's medium");
  assert.strictEqual(pre.style.paddingTop, 0);
  assert.strictEqual(pre.style.paddingLeft, 0);
  assert.strictEqual(pre.style.overflowX, 'visible');
  assert.strictEqual(pre.style.marginTop, 13, 'an em of its own size');
  assert.strictEqual(pre.height, box('d').height, 'its line, and no more');
  assert.strictEqual(box('c').style.fontSize, 16, 'a family of its own');
  assert.strictEqual(box('i').style.fontSize, 13);
  assert.strictEqual(box('k').style.fontSize, 13);
  assert.strictEqual(box('r').style.fontSize, 15, 'under a length, the length');
});

/** A `<details>`'s `::details-content` box, by the details' id. */
function contentBoxOf(el: HtmlViewNode, id: string): Box {
  const details = boxOf(el, id) as unknown as Box;
  const box = details.children.find((c) => c.pseudo === 'details-content');
  assert.ok(box, `${id} has a ::details-content`);
  return box;
}

test("only a details' first summary is a list item, and what a details of display: contents holds is the items of the grid around it", async () => {
  // HTML 15.3.4 (WPT's details-display.html, details-blockification.html):
  // a summary that is no details' first, or in none, is a block, where
  // every summary was a list item with a marker; and a details of
  // `display: contents` in a grid, its ::details-content `contents` too,
  // hands the grid what it holds, blockified as any item is
  const { node } = await render(
    '<style>details[open]::details-content{display:contents}</style>' +
      '<details open><summary id="first">a</summary><p>b</p>' +
      '<summary id="second">c</summary></details>' +
      '<summary id="alone">d</summary>' +
      '<div style="display:grid"><details style="display:contents" open>' +
      '<summary style="display:inline" id="s">e</summary>' +
      '<span id="held">f</span></details></div>',
  );
  const el = view(node);
  const display = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.display;
  assert.strictEqual(display('first'), 'list-item');
  assert.strictEqual(display('second'), 'block');
  assert.strictEqual(display('alone'), 'block');
  assert.strictEqual(display('s'), 'block');
  assert.strictEqual(display('held'), 'block', 'an item of the grid');
});

test('a hidden input and a form straight in a table part are no box, whatever the page says', async () => {
  // HTML 15.3.1 and 15.3.8: the UA sheet's display: none !important (WPT's
  // input-type-hidden-important and form-in-tables)
  const { node } = await render(
    '<style>input { display: block !important } form { display: block !important }</style>' +
      '<input type="HIDDEN" id="hidden" style="display: grid">' +
      '<input id="shown">' +
      '<table><form id="inTable"></form><tr><form id="inRow"></form></tr></table>' +
      '<form id="outside"></form>',
  );
  const el = view(node);
  const display = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.display;
  assert.strictEqual(display('hidden'), 'none');
  assert.strictEqual(display('shown'), 'block');
  assert.strictEqual(display('inTable'), 'none');
  assert.strictEqual(display('inRow'), 'none');
  assert.strictEqual(display('outside'), 'block');
});

test('a dir of three values isolates and plaintext is only where the text is plain, a bdi isolates, a bdo overrides, and a search is a block', async () => {
  // WPT's unicode-bidi-ua-rules and search-styles (HTML 15.3.5, 15.3.3)
  const { node } = await render(
    '<search id="search"></search><p><span id="span">a</span>' +
      '<span id="rtl" dir="RtL">a</span><span id="bad" dir="up">a</span><a id="auto" dir="auto">a</a>' +
      '<bdi id="bdi">a</bdi><bdo id="bdo" dir="up">a</bdo>' +
      '<textarea id="ta" dir="auto"></textarea><input id="email" type="EMAIL" dir="auto">' +
      '<input id="number" type="number" dir="auto"><input id="plain"></p><pre id="pre" dir="auto">a</pre>',
  );
  const el = view(node);
  const bidi = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.['unicode-bidi'];
  const ids = [
    'span',
    'rtl',
    'bad',
    'auto',
    'bdi',
    'bdo',
    'ta',
    'email',
    'number',
    'plain',
    'pre',
  ];
  assert.deepStrictEqual(Object.fromEntries(ids.map((id) => [id, bidi(id)])), {
    span: 'normal',
    rtl: 'isolate',
    bad: 'normal',
    auto: 'isolate',
    bdi: 'isolate',
    bdo: 'isolate-override',
    ta: 'plaintext',
    email: 'plaintext',
    number: 'isolate',
    plain: 'normal',
    pre: 'plaintext',
  });
  assert.strictEqual(
    el.computedStyle(findById(el.document, 'search')!)?.display,
    'block',
  );
});

test('the hidden elements are HTML 15.3.1’s list, with a source and a track inline boxes of nothing', async () => {
  // WPT's hidden-elements: basefont, noembed and noframes are hidden, which
  // they were not, and source and track are not, which they were
  const { node } = await render(
    '<p><source id="source"><track id="track"><basefont id="basefont">' +
      '<span id="span"></span></p><div><noembed id="noembed">x</noembed>' +
      '<noframes id="noframes">x</noframes><datalist id="datalist"></datalist></div>',
  );
  const el = view(node);
  const display = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.display;
  assert.deepStrictEqual(
    ['source', 'track', 'basefont', 'noembed', 'noframes', 'datalist'].map(
      display,
    ),
    ['inline', 'inline', 'none', 'none', 'none', 'none'],
  );
});

test('a details holds all but its summary in its ::details-content, and :open tells open from shut', async () => {
  const { node } = await render(
    '<style>body{margin:0}details::details-content{padding:5px;background:#00ff00}' +
      'details:open > summary{color:#ff0000}details:closed > summary{color:#0000ff}' +
      'details p{margin:0;height:20px}</style>' +
      '<details id="shut"><p id="a1">A</p><summary id="s1">Q</summary></details>' +
      '<details id="open" open><summary id="s2">Q</summary><p id="a2">A</p></details>',
  );
  const el = view(node);
  const color = (id: string) =>
    (boxOf(el, id) as unknown as { style: { color: string } }).style.color;
  assert.strictEqual(color('s1'), parseColor('#0000ff'), ':closed');
  assert.strictEqual(color('s2'), parseColor('#ff0000'), ':open');
  // open: the summary first, then the content box, the paragraph in it
  const open = contentBoxOf(el, 'open');
  const details = boxOf(el, 'open') as unknown as Box;
  assert.strictEqual(
    details.children.indexOf(open),
    details.children.length - 1,
  );
  assert.strictEqual(open.padTop, 5, 'its own rules');
  assert.strictEqual(open.style.backgroundColor, parseColor('#00ff00'));
  assert.ok(
    open.children.some((c) => c.el === findById(el.document, 'a2')),
    'what it holds',
  );
  assert.strictEqual(open.height, 30);
  // shut: the box is there, with nothing in it and no size, after the
  // summary wherever it was written
  const shut = contentBoxOf(el, 'shut');
  assert.strictEqual(shut.children.length, 0);
  assert.strictEqual(shut.height - shut.padTop - shut.padBottom, 0);
  const shutDetails = boxOf(el, 'shut') as unknown as Box;
  assert.strictEqual(shutDetails.children[0].el, findById(el.document, 's1'));
});

test('a ::details-content has a ::before, an ::after, a first line, a first letter and a :hover of its own', async () => {
  // CSS Pseudo 4, 4.2 (WPT's details-pseudo-elements-004 to -006 and
  // details-content-pseudo-attr): no rule of one reached anything
  const style = (rules: string) =>
    `<style>body{margin:0}b{font-weight:400}${rules}</style>`;
  const drawn = async (source: string) => {
    const { result, node } = await render(source);
    return snapshot(result, view(node));
  };
  const inside = await drawn(
    style(
      'details::details-content::before{content:attr(data-b);color:#ff0000}' +
        'details::details-content::after{content:"[z]";color:#0000ff}' +
        'details::details-content::first-line{background:#00ff00}' +
        'details::details-content::first-letter{font-size:2em}',
    ) +
      '<details open data-b="abc "><summary>s</summary>text<br>more </details>',
  );
  const written = await drawn(
    style('') +
      '<details open><summary>s</summary>' +
      '<b style="background:#00ff00"><b style="color:#ff0000">' +
      '<b style="font-size:2em">a</b>bc </b>text</b><br>more ' +
      '<b style="color:#0000ff">[z]</b></details>',
  );
  assert.strictEqual(bytesApart(inside, written), 0);
});

test('a ::details-content is hovered where its details is and its summary is not', async () => {
  const { node } = await render(
    '<style>body{margin:0}details{width:100px}summary{height:30px}' +
      'details::details-content:hover{color:#ff0000}</style>' +
      '<details open><summary id="s">s</summary><p id="p">held</p></details>',
  );
  const el = view(node);
  const color = () =>
    (boxOf(el, 'p') as unknown as Box).style.color === parseColor('#ff0000');
  const over = async (x: number, y: number) => {
    el.setHover(x, y);
    await act();
    return color();
  };
  const [x, y] = pointIn(el, 'p');
  assert.ok(!(await over(300, y)), 'beside it');
  assert.ok(await over(x, y), 'over what it holds');
  assert.ok(!(await over(...pointIn(el, 's'))), 'over the summary');
});

test('a ::details-content of display: contents makes no box, and what it holds is in the flow around it, open or shut', async () => {
  // CSS Display 3, 2.5: it is a box of the display it is given, and
  // `contents` is none, so what it holds goes in the flow around it,
  // inheriting from it. It was a block whatever it said, a line of its own
  // between the summary and what followed the details. Shut it shows what
  // it holds too: the `content-visibility: hidden` that hides it has no box
  // to apply to, which is what Chromium, Firefox and WebKit draw
  // (css-display/display-contents-details.html)
  const { node } = await render(
    '<style>body{margin:0}details,summary{display:contents}' +
      'details::details-content{display:contents;color:#ff0000}' +
      'span{display:inline-block;width:10px;height:10px}</style>' +
      '<div id="a"><span></span><details open><summary><span></span>' +
      '</summary><span id="in"></span></details><span></span></div>' +
      '<div id="b"><details><summary>Q</summary><span id="shut"></span>' +
      '</details></div>',
  );
  const el = view(node);
  const box = (id: string) => boxOf(el, id) as unknown as Box;
  // one line, the content's beside the summary's
  const xs = box('a').lines!.length;
  assert.strictEqual(xs, 1, 'one line');
  assert.strictEqual(box('in').x, 20);
  assert.strictEqual(box('in').style.color, parseColor('#ff0000'), 'its style');
  assert.ok(
    !box('a').children.some((c) => c.pseudo === 'details-content'),
    'no box of its own',
  );
  // shut, what it holds is drawn all the same
  assert.strictEqual(box('shut').width, 10);
});

test("an accordion opens and shuts its ::details-content's height to and from auto", async (t) => {
  const clock = holdClock(t, animationClock);
  let handle: ReturnType<typeof useHtmlHandle> | null = null;
  function Accordion() {
    handle = useHtmlHandle();
    return h(Html, {
      source:
        '<style>:root{interpolate-size:allow-keywords}body{margin:0}' +
        'details::details-content{height:0;overflow:clip;' +
        'transition:height 160ms linear,content-visibility 160ms allow-discrete}' +
        'details:open::details-content{height:auto}' +
        '.c{height:100px}</style>' +
        '<details id="d"><summary>Q</summary><div class="c"></div></details>',
      partial: false,
      ref: handle.ref,
      'data-testname': 'doc',
    });
  }
  await renderX11(
    h('box', { style: { width: 300, flexDirection: 'column' } }, h(Accordion)),
    { width: 300, height: 300, ...(FONTS && { fonts: FONTS }) },
  );
  await act();
  const node = view(screen.getByTestName('doc') as DrawnNode);
  const details = findById(handle!.document, 'd')!;
  const height = () => contentBoxOf(node, 'd').height;
  assert.strictEqual(height(), 0, 'shut');
  const frames = async (ms: number) => {
    const until = animationClock.now() + ms;
    await act();
    while (animationClock.now() + 16 <= until) {
      if (!(await clock.frame())) break;
    }
    await act();
  };
  details.attribs.open = '';
  await act(() => handle!.refresh());
  await frames(80);
  assert.ok(height() > 20 && height() < 80, `opening: ${height()}`);
  await frames(160);
  assert.strictEqual(height(), 100, 'open');
  delete details.attribs.open;
  await act(() => handle!.refresh());
  await frames(80);
  // its content still drawn as it shuts, content-visibility being
  // visible for as long as the transition runs
  assert.ok(height() > 20 && height() < 80, `shutting: ${height()}`);
  assert.ok(contentBoxOf(node, 'd').children.length > 0, 'its content');
  await frames(160);
  assert.strictEqual(height(), 0, 'shut again');
});

test('a closed details shows its summary, and an open one all of it', async () => {
  // a closed `<details>` showed everything in it: an FAQ of them was every
  // answer at once
  const { node } = await render(
    '<details id="closed"><summary id="s1">Question</summary>' +
      '<p id="hidden">Answer</p></details>' +
      '<details id="open" open><summary id="s2">Question</summary>' +
      '<p id="shown">Answer</p></details>' +
      '<details id="two"><summary id="s3">First</summary>' +
      '<summary id="s4">Second</summary></details>',
  );
  const el = view(node);
  const has = (id: string) => {
    try {
      boxOf(el, id);
      return true;
    } catch {
      return false;
    }
  };
  assert.ok(has('s1'), 'the summary');
  assert.ok(!has('hidden'), 'not the answer');
  assert.ok(has('shown'), "an open one's answer");
  assert.ok(has('s3') && !has('s4'), 'the first summary only');
  // with the marker HTML gives a summary, turned down when open
  const type = (id: string) =>
    (boxOf(el, id) as unknown as { style: { listStyleType: string } }).style
      .listStyleType;
  assert.strictEqual(type('s1'), 'disclosure-closed');
  assert.strictEqual(type('s2'), 'disclosure-open');
  // and no margin, as HTML's rendering section and every browser have it:
  // GitHub's pricing accordions were a third of an em taller each side
  const margins = (id: string) => {
    const style = (
      boxOf(el, id) as unknown as {
        style: { marginTop: unknown; marginBottom: unknown };
      }
    ).style;
    return [style.marginTop, style.marginBottom];
  };
  assert.deepStrictEqual(margins('closed'), [0, 0]);
  assert.deepStrictEqual(margins('open'), [0, 0]);
});

test('a details with no summary is given one, which a press and a key open and shut it by', async () => {
  // HTML 4.11.1, the user agent's own summary (WPT's details-toggle-source
  // and popover-focus-5)
  const { node } = await render(
    '<style>body{margin:0}</style><details id="d"><p id="p">Answer</p></details>' +
      '<details id="own"><summary>Mine</summary></details>',
  );
  const el = view(node);
  const document = (el as unknown as HtmlViewNode).document;
  const d = findById(document, 'd')! as unknown as Element;
  const isOpen = () => d.attribs.open !== undefined;
  assert.match(drawnText(el), /\u25b8 Details/);
  assert.doesNotMatch(drawnText(el), /Details[^]*Details/);
  const press = async (id: string) => {
    // the view is as tall as the document, which the press changes
    const { abs } = el as unknown as DrawnNode;
    const box = boxOf(el, id);
    await act(async () => {
      fireEvent.click(el as unknown as DrawnNode, {
        dx: Math.round(box.x + 20 - abs.width / 2),
        dy: Math.round(box.y + 9 - abs.height / 2),
      });
    });
    await act();
  };
  await press('d');
  assert.ok(isOpen(), 'a press on it opens');
  assert.match(drawnText(el), /\u25be Details/);
  await press('p');
  assert.ok(isOpen(), 'one on what it holds does nothing');
  await press('d');
  assert.ok(!isOpen(), 'and another shuts');
  assert.equal((el as unknown as HtmlViewNode).focusedElement, d);
  await userEvent.key(0xff0d); // XK_Return
  await act();
  assert.ok(isOpen(), 'a key opens it');
});

test('hidden until found keeps its box and skips what it holds, whatever display the page gives it', async () => {
  // HTML 15.3.1: `hidden="until-found"` is `content-visibility: hidden`,
  // not `display: none`. A mega menu keeps the panels it has not opened so,
  // under a `display: block` of its own, which won over `display: none`:
  // every panel was drawn at once, one over the other.
  const { node } = await render(
    '<style>body{margin:0} .panel{display:block;height:30px}</style>' +
      '<div class="panel" id="a" hidden="until-found"><p id="in-a">A</p></div>' +
      '<div id="b" hidden="Until-Found"><p id="in-b">B</p></div>' +
      '<div id="c" hidden><p id="in-c">C</p></div>' +
      '<div id="d" hidden="hidden" class="panel"><p id="in-d">D</p></div>',
  );
  const el = view(node);
  const has = (id: string) => {
    try {
      boxOf(el, id);
      return true;
    } catch {
      return false;
    }
  };
  assert.deepStrictEqual(
    [has('a'), has('in-a')],
    [true, false],
    'a box of the size the page gives it, with nothing in it',
  );
  assert.strictEqual(boxOf(el, 'a').height, 30);
  assert.deepStrictEqual(
    [has('b'), boxOf(el, 'b').height, has('in-b')],
    [true, 0, false],
    'whatever its case, and laid out as though it held nothing',
  );
  assert.ok(!has('c'), 'hidden is still no box');
  // and a page's display still wins over the hidden state, as it does in
  // every browser: only until-found keeps the box and drops what is in it
  assert.ok(has('in-d'));
});

test('a closed dialog is not drawn, and an open one is a framed box centred across its containing block, out of the flow', async () => {
  // docs.github.com keeps its search dialog in the page, empty and closed,
  // styled as a card fixed under the header: with no rule for a dialog it
  // was drawn there, an empty rounded box over the breadcrumbs
  const { node } = await render(
    '<style>body{margin:0;font-size:16px}</style>' +
      '<div style="position:relative;width:400px;height:300px">' +
      '<p id="p" style="margin:0;height:20px"></p>' +
      '<dialog id="closed" style="position:fixed;padding:16px">closed</dialog>' +
      '<dialog id="open" open><div style="width:100px;height:30px"></div>' +
      '</dialog><p id="q" style="margin:0;height:20px"></p></div>',
  );
  const el = view(node);
  assert.throws(() => boxOf(el, 'closed'), 'a closed dialog has no box');
  // Chrome 154: 1em of padding and a medium solid border round what it
  // holds, at its static position down and centred across
  const open = boxOf(el, 'open');
  assert.deepStrictEqual(
    [open.x, open.y, open.width, open.height],
    [131, 20, 138, 68],
  );
  assert.strictEqual(boxOf(el, 'q').y, 20, 'and the flow goes on under it');
});

/** Make a dialog modal, or not, as `showModal()` and `close()` do through
 *  the script engine's `modal` op, and tell the document. */
async function modal(el: HtmlViewNode, id: string, on: boolean): Promise<void> {
  const d = findById(el.document, id)!;
  if (on) d.attribs.open = '';
  else delete d.attribs.open;
  setModal(d, on);
  el.touchDocument([
    { type: 'attributes', target: d, attributeName: '-rx-modal' },
    { type: 'attributes', target: d, attributeName: 'open' },
  ] as never);
  await act();
}

test('a modal dialog is in the top layer: centred in the viewport over every stacking context, its ::backdrop under it, and out of the box that clips, moves and fades it', async () => {
  const { node } = await render(
    '<style>body{margin:0;font-size:16px}</style>' +
      '<div style="position:relative;z-index:1;transform:scale(2);transform-origin:0 0;' +
      'overflow:hidden;opacity:.5;width:300px;height:100px;background:blue">' +
      '<dialog id="d"><div id="in" style="width:100px;height:30px;background:lime"></div></dialog></div>' +
      '<div id="top" style="position:fixed;z-index:2147483647;left:0;top:0;width:50px;height:50px;background:red"></div>',
  );
  const el = view(node);
  await modal(el, 'd', true);
  // Chrome 152 in a 400 by 600 viewport: HTML's `dialog:modal` rule
  // centres it there, whatever it is in
  const d = boxOf(el, 'd');
  assert.deepStrictEqual([d.x, d.y, d.width, d.height], [131, 266, 138, 68]);
  assert.strictEqual(
    el.computedStyle(findById(el.document, 'd')!)?.position,
    'fixed',
  );
  const ops: PaintOp[] = [];
  const fills = await fillsOf(el, ops);
  const at = (color: string) =>
    fills.findIndex((f) => f.style === parseColor(color));
  // the backdrop over the box at the greatest `z-index` there is, as wide
  // and tall as the viewport, and the dialog over it
  const backdrop = fills.findIndex((f) => f.style === 'rgba(0, 0, 0, 0.1)');
  assert.ok(at('red') < backdrop && backdrop < at('white'), 'painted last');
  const { x, y, w, h } = fills[backdrop];
  assert.deepStrictEqual([x, y, w, h], [0, 0, 400, 600]);
  // and none of what the box it is in does to what it holds: no matrix,
  // and no clip but its own padding box, which `overflow: auto` cuts at
  const lime = fills[at('lime')];
  assert.strictEqual(lime.matrix, undefined);
  assert.deepStrictEqual([lime.x, lime.y, lime.w, lime.h], [150, 285, 100, 30]);
  assert.deepStrictEqual(clipsAround(ops, 'lime'), [
    [{ op: 'clip', x: 134, y: 269, w: 132, h: 62, radii: null }],
  ]);
  // a press anywhere around it is the dialog's
  const { abs } = el as unknown as { abs: { x: number; y: number } };
  const hit = (px: number, py: number) =>
    el.elementAtPoint(abs.x + px, abs.y + py)?.attribs.id;
  assert.strictEqual(hit(5, 5), 'd', 'over the fixed box, the backdrop');
  assert.strictEqual(hit(200, 300), 'in');
  // closed, it is in the box it is in again
  await modal(el, 'd', false);
  assert.throws(() => boxOf(el, 'd'));
  assert.ok(
    !(await fillsOf(el)).some((f) => f.style === 'rgba(0, 0, 0, 0.1)'),
    'and its backdrop goes with it',
  );
});

test('a fixed box in a modal dialog is placed against the viewport, whatever containment or transform the dialog is in', async () => {
  // WPT fixed-position-child-with-{contain,transformed,will-change}-ancestor
  for (const around of [
    'contain:layout',
    'transform:translate(10px,10px)',
    'will-change:transform',
  ]) {
    const { node } = await render(
      `<style>body{margin:20px}</style><div style="${around}">` +
        '<dialog id="d">centred' +
        '<div id="f" style="position:fixed;top:5px;left:7px;width:10px;height:10px"></div>' +
        '<div id="a" style="position:absolute;top:3px;left:4px;width:10px;height:10px"></div>' +
        '</dialog></div>',
    );
    const el = view(node);
    await modal(el, 'd', true);
    const f = boxOf(el, 'f');
    assert.deepStrictEqual(
      [f.x, f.y],
      [7, 5],
      `${around}: against the viewport`,
    );
    // and an absolute one against the dialog, which is positioned
    const d = boxOf(el, 'd') as LaidBox & {
      borderLeft: number;
      borderTop: number;
    };
    const a = boxOf(el, 'a');
    assert.deepStrictEqual(
      [a.x, a.y],
      [d.x + d.borderLeft + 4, d.y + d.borderTop + 3],
      `${around}: against the dialog`,
    );
    cleanup();
  }
});

test('a modal dialog and its ::backdrop at display: contents are blocks in the top layer', async () => {
  // WPT modal-dialog-display-contents
  const { node } = await render(
    '<style>dialog{display:contents;background-color:rgb(0,128,0)}' +
      'dialog::backdrop{display:contents;background-color:rgb(9,9,9)}</style>' +
      '<dialog id="d">x</dialog>',
  );
  const el = view(node);
  await modal(el, 'd', true);
  assert.strictEqual(
    el.computedStyle(findById(el.document, 'd')!)?.display,
    'block',
  );
  const fills = await fillsOf(el);
  assert.ok(
    fills.some((f) => f.style === parseColor('rgb(0,128,0)')),
    'the dialog has a box',
  );
  assert.ok(
    fills.some((f) => f.style === parseColor('rgb(9,9,9)')),
    'and its backdrop',
  );
});

test("a modal dialog's ::backdrop is the page's to style, and inherits from its dialog", async () => {
  // Primer's search dialog sets its own
  const { node } = await render(
    '<style>body{margin:0} dialog{color:rgb(4,5,6)}' +
      '.search::backdrop{background-color:rgba(1,2,3,0.5);border-top:5px solid}</style>' +
      '<dialog id="d" class="search">x</dialog>',
  );
  const el = view(node);
  await modal(el, 'd', true);
  const fills = await fillsOf(el);
  const dim = fills.find((f) => f.style === 'rgba(1, 2, 3, 0.5)');
  assert.ok(dim, 'its own background');
  // `currentColor` is the dialog's colour
  const edge = fills.find(
    (f) => f.style === parseColor('rgb(4,5,6)') && f.h === 5,
  );
  assert.ok(edge, 'a border in the colour it takes from the dialog');
  assert.deepStrictEqual([edge.x, edge.y, edge.w], [0, 0, 400]);
});

test("a select's ::picker(select) reads its own computed style, not the select's", async () => {
  // CSS UI 4, customizable select: the picker's `appearance` is its own,
  // `none` until a rule says otherwise, whatever the select's is
  const { node } = await render(
    '<style>#a::picker(select){background-color:rgb(255,0,0)}' +
      '#b,#b::picker(select){appearance:base-select}</style>' +
      '<select id="a" style="appearance:base-select;color:rgb(1,2,3)">' +
      '<option>x</option></select><select id="b"><option>y</option></select>',
  );
  const el = view(node);
  const a = findById(el.document, 'a')!;
  const picker = el.computedStyle(a, 'picker(select)')!;
  assert.strictEqual(el.computedStyle(a)!.appearance, 'base-select');
  assert.strictEqual(picker.appearance, 'none', 'its own appearance');
  assert.strictEqual(picker['background-color'], 'rgb(255, 0, 0)');
  assert.strictEqual(picker.color, 'rgb(1, 2, 3)', 'inherited from the select');
  const b = findById(el.document, 'b')!;
  assert.strictEqual(
    el.computedStyle(b, 'picker(select)')!.appearance,
    'base-select',
  );
});

test('a select drawn as a list box has no ::picker(select), and reads as itself', async () => {
  // HTML 15.5.15: only a select drawn as a drop-down box has a picker; one
  // a size or multiple makes a list box reads its own style for it (WPT's
  // select-picker-pseudo-box-type)
  const { node } = await render(
    '<style>select::picker(select){background-color:rgb(1,2,3)}' +
      'select{background-color:rgb(4,5,6)}</style>' +
      '<select id="d"><option>x</option></select>' +
      '<select id="s" size="4"><option>x</option></select>' +
      '<select id="m" multiple><option>x</option></select>',
  );
  const el = view(node);
  const bg = (id: string) =>
    el.computedStyle(findById(el.document, id)!, 'picker(select)')?.[
      'background-color'
    ];
  assert.strictEqual(bg('d'), 'rgb(1, 2, 3)', 'a drop-down has one');
  assert.strictEqual(bg('s'), 'rgb(4, 5, 6)', 'a list box by its size');
  assert.strictEqual(bg('m'), 'rgb(4, 5, 6)', 'and by multiple');
});

test("an element in no top layer still reads a ::backdrop's computed style, inheriting what an attr() sets on it", async () => {
  const { node } = await render(
    '<style>#d::backdrop{background-color:rgb(1,2,3)}</style>' +
      '<section id="s"><div id="d" data-size="150%" ' +
      'style="font-size:attr(data-size type(<percentage>))">x</div></section>',
  );
  const el = view(node);
  const d = findById(el.document, 'd')!;
  const own = el.computedStyle(d)!;
  const backdrop = el.computedStyle(d, 'backdrop');
  assert.ok(backdrop, 'a style, though no box is built for it');
  const size = (style: Record<string, string>) => style['font-size']!;
  assert.strictEqual(size(backdrop), size(own), 'inherited from it');
  const parent = parseFloat(
    size(el.computedStyle(findById(el.document, 's')!)!),
  );
  assert.ok(parent > 0);
  assert.strictEqual(parseFloat(size(own)), parent * 1.5, 'the attr() read');
  assert.strictEqual(
    backdrop['background-color'],
    'rgb(1, 2, 3)',
    'its own rule',
  );
  assert.strictEqual(backdrop.position, 'fixed', "and the UA sheet's");
});

test('a ::backdrop is tree-abiding: a rule may style it after ::slotted() and after ::part()', async () => {
  const { node } = await render(
    '<div><template shadowrootmode="open">' +
      '<style>::slotted(dialog)::backdrop{background-color:rgb(0,128,0)}</style>' +
      '<slot></slot></template><dialog id="slotted"></dialog></div>' +
      '<style>#host::part(p)::backdrop{background-color:rgb(0,0,255)}</style>' +
      '<div id="host"><template shadowrootmode="open">' +
      '<dialog part="p"></dialog></template></div>',
  );
  const el = view(node);
  const slotted = findById(el.document, 'slotted')!;
  assert.strictEqual(
    el.computedStyle(slotted, 'backdrop')?.['background-color'],
    'rgb(0, 128, 0)',
    "the slot's tree's rule",
  );
  const part = shadowRootOf(findById(el.document, 'host')!)!.children.find(
    (c) => (c as Element).name === 'dialog',
  ) as Element;
  assert.strictEqual(
    el.computedStyle(part, 'backdrop')?.['background-color'],
    'rgb(0, 0, 255)',
    "the host's tree's rule",
  );
});

test('a modal dialog blocks the rest of the document: its controls get no widget, and none of it takes the focus', async () => {
  const { node } = await render(
    '<p><input id="page"> <a id="link" href="#x">link</a></p>' +
      '<dialog id="d"><input id="field"></dialog>',
  );
  const el = view(node);
  const byId = (id: string) => findById(el.document, id)!;
  assert.strictEqual(screen.getAllByRole('textbox').length, 1);
  assert.ok(!isInert(byId('link')));
  await modal(el, 'd', true);
  await act();
  // the one in the dialog is its widget, and the page's is not mounted
  assert.strictEqual(screen.getAllByRole('textbox').length, 1);
  assert.ok(isInert(byId('page')) && isInert(byId('link')));
  assert.ok(!isInert(byId('field')));
  await modal(el, 'd', false);
  await act();
  assert.ok(!isInert(byId('link')));
  assert.strictEqual(screen.getAllByRole('textbox').length, 1);
});

test('the pointer is on nothing inert: through an inert box to what is under it, and outside a modal dialog on the root alone', async () => {
  const { node } = await render(
    '<style>body{margin:0}div{position:absolute;left:0;width:100px;height:40px}' +
      'dialog{position:fixed;inset:auto;left:200px;top:0;margin:0;padding:0;' +
      'border:0;width:50px;height:50px}dialog::backdrop{display:none}' +
      'b{display:block;width:20px;height:20px}</style>' +
      '<div id="under" style="top:0"></div>' +
      '<div id="over" inert style="top:0"><span id="kid">x</span></div>' +
      '<div id="walled" inert style="top:60px">' +
      '<dialog id="d"><b id="in">x</b></dialog></div>' +
      '<div id="page" style="top:120px"></div>',
  );
  const el = view(node);
  const { abs } = el as unknown as { abs: { x: number; y: number } };
  const at = (x: number, y: number) =>
    el.elementAtPoint(abs.x + x, abs.y + y)?.attribs.id ?? tagAt(x, y);
  const tagAt = (x: number, y: number) =>
    el.elementAtPoint(abs.x + x, abs.y + y)?.name;
  // `inert` on what is over it, and on what it holds
  assert.strictEqual(at(50, 20), 'under');
  assert.strictEqual(at(50, 130), 'page');
  await modal(el, 'd', true);
  // the dialog is the one thing hit, and escapes the inert box around it
  assert.ok(!isInert(findById(el.document, 'in')!));
  assert.strictEqual(at(210, 10), 'in');
  assert.strictEqual(at(240, 40), 'd');
  // and what it blocks is no target, nor what is under that
  assert.notStrictEqual(at(50, 130), 'page');
  assert.ok(!['under', 'over', 'kid'].includes(at(50, 20)!));
  await modal(el, 'd', false);
  assert.strictEqual(at(50, 130), 'page');
  // a dialog with `inert` of its own is inert, modal or not
  findById(el.document, 'd')!.attribs.inert = '';
  await modal(el, 'd', true);
  assert.ok(isInert(findById(el.document, 'in')!));
  assert.notStrictEqual(at(240, 40), 'd');
});

test("a body's text and link colours, and a background attribute", async () => {
  const { node } = await render(
    '<body text="#123456" link="#00ff00">' +
      '<p id="p">x</p><a id="a" href="#">l</a>' +
      '<table id="t" background="bg.png"><tr><td>x</td></tr></table></body>',
  );
  const el = view(node);
  const style = (id: string) =>
    (
      boxOf(el, id) as unknown as {
        style: { color: string; backgroundImage: string | null };
      }
    ).style;
  assert.strictEqual(style('p').color, '#123456');
  assert.strictEqual(style('a').color, '#00ff00');
  assert.strictEqual(style('t').backgroundImage, 'bg.png');
});

test("a background attribute's URL is the document's, resolved against its base and its query in its encoding", async () => {
  // HTML 15.3.10 and 2.4.2, "encoding-parse a URL" (WPT's query-encoding
  // attributes `getComputedStyle <body background>`)
  const { node } = await render(
    '<body id="b" background="?\u00ff"><table id="t" background="t.png">' +
      '<tr><td>x</td></tr></table></body>',
    400,
    { baseUrl: 'https://a.test/dir/page.html' },
  );
  const el = view(node);
  const image = (id: string) =>
    el.computedStyle(findById(el.document, id)!)!['background-image'];
  assert.strictEqual(image('b'), 'url("https://a.test/dir/page.html?%C3%BF")');
  assert.strictEqual(image('t'), 'url("https://a.test/dir/t.png")');
});

test("nowrap, a clearing br, an image aligned in its line, and a rule's own attributes", async () => {
  const { node } = await render(
    '<style>body{margin:0}table{border-spacing:0}td{padding:0}p{margin:0}</style>' +
      '<div style="width:60px"><table><tr>' +
      '<td id="n" nowrap>one two three</td></tr></table></div>' +
      '<img id="f" src="a.png" width="30" height="30" style="float:left">x' +
      '<br clear="all"><p id="after">after</p>' +
      '<p><img id="m" src="a.png" width="10" height="10" align="middle">x</p>' +
      '<hr id="h" width="50%" size="3" color="#ff0000">' +
      '<hr id="l" width="50%" align="left">',
    400,
  );
  const el = view(node);
  type Styled = LaidBox & {
    lines: unknown[] | null;
    style: {
      borderTopWidth: number;
      color: string;
    };
  };
  const box = (id: string) => boxOf(el, id) as Styled;
  assert.strictEqual(box('n').lines?.length, 1, 'one line, and no wrap');
  const f = box('f');
  assert.ok(box('after').y >= f.y + f.height, 'below the float');
  // the image's middle on the baseline, which CSS has no keyword for and
  // Chromium reads back so (HTML 15.4.3)
  assert.strictEqual(
    el.computedStyle(findById(el.document, 'm')!)?.['vertical-align'],
    '-webkit-baseline-middle',
  );
  const h = box('h');
  assert.strictEqual(h.x, 99, 'centred, as a browser centres a rule');
  // a coloured rule's borders are each half its size (HTML 15.3.11), a
  // width snapped down to the device pixel, as a border's is
  assert.strictEqual(h.style.borderTopWidth, 1);
  assert.strictEqual(h.style.color, parseColor('#ff0000'));
  assert.strictEqual(box('l').x, 0);
});

test('an abbreviation with a title is underlined dotted, as the HTML standard sets it', async () => {
  // HTML 15.3.4: `abbr[title], acronym[title] { text-decoration: dotted
  // underline }`. The user-agent sheet said `none`, so the Zen Garden's
  // first design had its W3C and WaSP plain where a browser marks them
  const { node } = await render(
    '<p><abbr id="t" title="World Wide Web Consortium">W3C</abbr> ' +
      '<acronym id="a" title="Web Standards Project">WaSP</acronym> ' +
      '<abbr id="n">CSS</abbr></p>',
  );
  const el = view(node);
  const styleOf = (id: string) =>
    (
      boxOf(el, id) as unknown as {
        style: { textDecorationLine: string; textDecorationStyle: string };
      }
    ).style;
  for (const id of ['t', 'a']) {
    assert.strictEqual(styleOf(id).textDecorationLine, 'underline', id);
    assert.strictEqual(styleOf(id).textDecorationStyle, 'dotted', id);
  }
  assert.strictEqual(styleOf('n').textDecorationLine, 'none', 'no title');
});
