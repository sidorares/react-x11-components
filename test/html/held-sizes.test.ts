// Sizes held by more than one limit, and by a box turned on its side: a
// ratio under two limits, a track's growth limit, percentage rows under a
// `max-height`, and vertical items of a flex box. WPT's `css/css-sizing/
// aspect-ratio/`, `css-grid/` and `css-flexbox/` hold the rest.
import { afterEach } from 'node:test';
import assert from 'node:assert';
import { cleanup } from 'react-x11/test';
import { boxOf, findById, metric, render, view } from './harness.js';

afterEach(cleanup);

metric(
  'a border-box ratio is held to both limits of its border box, and a table to its least height through one',
  async () => {
    const canvas = (id: string, w: number, h: number, style: string) =>
      `<canvas id="${id}" width="${w}" height="${h}" style="box-sizing:border-box;aspect-ratio:1;${style}"></canvas>`;
    const { node } = await render(
      canvas('a', 100, 50, 'max-width:50px;max-height:70px;padding-top:50px') +
        canvas(
          'b',
          50,
          100,
          'max-width:70px;max-height:50px;padding-left:50px',
        ) +
        canvas(
          'c',
          50,
          100,
          'min-width:150px;min-height:175px;padding-left:50px',
        ) +
        '<table id="t" style="aspect-ratio:2;min-height:60px;border-spacing:0"><tr><td style="padding:0"><div style="width:9px;height:9px"></div></table>',
    );
    const el = view(node);
    const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
    assert.deepStrictEqual(size('a'), [50, 50]);
    assert.deepStrictEqual(size('b'), [50, 50]);
    assert.deepStrictEqual(size('c'), [175, 175]);
    assert.deepStrictEqual(size('t'), [120, 60]);
  },
);

metric(
  'an auto track an item was held in keeps its growth limit, and rows of a percentage are of a height no greater than the grid is',
  async () => {
    const { node } = await render(
      '<div id="a" style="display:grid;grid-template-columns:repeat(4,auto);width:350px">' +
        '<div style="grid-column:1/3;width:100px"></div>' +
        '<div id="b" style="grid-column:2/5;grid-row:2"><div style="width:300px"></div></div>' +
        '<div id="c" style="grid-column:3;grid-row:1/3"></div></div>' +
        '<div style="display:grid;max-height:50px;grid-auto-rows:50%"><div id="r"><div style="height:100px"></div></div></div>',
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'b').x - boxOf(el, 'a').x, 50);
    assert.strictEqual(boxOf(el, 'r').height, 25);
  },
);

metric(
  "a vertical item takes a column's share for its lines, its basis by its content's name, and an empty editable one is a line wide",
  async () => {
    const two = '<i style="float:left;width:50px;height:50px"></i>'.repeat(2);
    const item = (id: string, basis: string) =>
      '<div style="display:flex;flex-flow:column;width:75px;height:75px">' +
      `<div id="${id}" style="writing-mode:vertical-rl;flex:none;flex-basis:${basis};min-height:0">${two}</div></div>`;
    const { node } = await render(
      '<div style="height:100px"><div style="display:flex;flex-flow:column;min-height:100%">' +
        '<div style="flex-grow:1;writing-mode:vertical-rl"><div id="s" style="height:100%"></div></div></div></div>' +
        item('min', 'min-content') +
        item('max', 'max-content') +
        item('fit', 'fit-content') +
        '<div id="e" contenteditable style="display:flex;writing-mode:vertical-rl;height:50px;font-size:20px;line-height:24px"></div>' +
        '<div id="g" contenteditable style="display:flex;font-size:20px;line-height:24px"></div>',
    );
    const el = view(node);
    // in the axes of its frame, whose lines run down the page
    assert.strictEqual(boxOf(el, 's').width, 100);
    const heights = ['min', 'max', 'fit'].map((id) => boxOf(el, id).height);
    assert.deepStrictEqual(heights, [50, 100, 75]);
    assert.strictEqual(boxOf(el, 'e').width, 24);
    assert.strictEqual(boxOf(el, 'g').height, 24);
  },
);

metric(
  "an absolute box in a vertical scroller is held to the side its scroll starts at, in its frame's axes",
  async () => {
    const { node } = await render(
      '<div id="c" style="position:relative;overflow:scroll;width:100px;height:100px;writing-mode:vertical-rl;direction:rtl">' +
        '<div style="position:absolute;width:150px;height:150px;inset:50px;place-self:start"></div></div>',
    );
    const el = view(node);
    const state = el.scrollStateOf(findById(el.document, 'c')!)!;
    assert.deepStrictEqual([state.width, state.height], [200, 200]);
  },
);

metric(
  'a canvas is held by a limit of its content through its other limit, a drawing has no natural size in its font, and a float is no narrower than a max-content block',
  async () => {
    const canvas = (id: string, style: string) =>
      `<canvas id="${id}" width="100" height="100" style="display:block;${style}"></canvas>`;
    const block = (w: number) =>
      `<span style="display:inline-block;width:${w}px;height:5px"></span>`;
    const { node } = await render(
      canvas('a', 'height:200px;max-width:50px;max-height:fit-content') +
        canvas('b', 'height:0;min-width:150px;min-height:min-content') +
        '<svg id="s" width="1em" height="1em" style="display:block;width:auto;height:auto"></svg>' +
        '<div style="width:100px"><div id="f" style="float:left"><div style="width:max-content;font-size:0">' +
        `${block(60)} ${block(80)}</div></div></div>`,
    );
    const el = view(node);
    const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
    assert.deepStrictEqual(size('a'), [50, 50]);
    assert.deepStrictEqual(size('b'), [150, 150]);
    assert.deepStrictEqual(size('s'), [300, 150]);
    assert.strictEqual(boxOf(el, 'f').width, 140);
  },
);

metric(
  "a greatest height of stretch on a wrapped row is its line's, which it makes no taller, and lanes its items size fill a least height",
  async () => {
    const { node } = await render(
      '<div style="display:flex;flex-flow:row wrap;height:50px;width:40px">' +
        '<div id="a" style="margin:2px 0 3px;border:5px solid;width:10px;height:55px;max-height:stretch"></div>' +
        '<div style="height:60px"></div></div>' +
        '<div id="g" style="display:grid-lanes;grid-template-rows:repeat(auto-fill,auto);min-height:200px;float:left">' +
        '<div id="i" style="grid-row:-2;width:30px;height:50px"></div></div>',
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'a').height, 55);
    assert.strictEqual(boxOf(el, 'i').y - boxOf(el, 'g').y, 112.5);
  },
);

metric(
  "align-content moves what a vertical flow's root holds down the flow, floats and all, and an unsafe one goes past a cell's top",
  async () => {
    const root = (id: string, mode: string) =>
      `<div id="${id}" style="writing-mode:${mode};width:100px;height:60px;align-content:end">` +
      `<i id="${id}f" style="float:left;width:20px;height:20px"></i><div style="width:20px;height:30px"></div></div>`;
    const { node } = await render(
      root('l', 'vertical-lr') +
        root('r', 'vertical-rl') +
        '<table style="border-spacing:0"><tr style="height:30px"><td id="c" rowspan="2" style="padding:0;align-content:unsafe end">' +
        '<div id="d" style="width:9px;height:60px"></div></td></tr><tr style="height:30px;visibility:collapse"></tr></table>',
    );
    const el = view(node);
    const at = (id: string) =>
      el.elementRect(findById(el.document, id)!)!.x -
      el.elementRect(findById(el.document, id[0])!)!.x;
    assert.strictEqual(at('lf'), 80);
    assert.strictEqual(at('rf'), 0);
    assert.strictEqual(boxOf(el, 'd').y - boxOf(el, 'c').y, -30);
  },
);

metric(
  "a turned grid counts its columns against its greatest size, a replaced box is held to its widest, and justify-self leaves a static position's room",
  async () => {
    const { node } = await render(
      '<div style="writing-mode:vertical-rl;width:500px"><div id="g" style="display:grid;writing-mode:horizontal-tb;grid-auto-rows:50px;grid-template-columns:repeat(auto-fill,50px);max-width:50%"><div></div></div></div>' +
        '<div style="width:0;height:100px"><canvas id="c" width="100" height="100" style="width:100%;min-width:max-content"></canvas></div>' +
        '<div style="position:relative;width:400px;height:20px"><div style="margin-left:80px;width:140px">' +
        '<div id="a" style="position:absolute;justify-self:center"><i style="display:inline-block;width:250px"></i> <i style="display:inline-block;width:250px"></i></div></div></div>',
    );
    const el = view(node);
    // along its lines, down the frame it is in
    assert.strictEqual(boxOf(el, 'g').height, 250);
    assert.strictEqual(boxOf(el, 'c').width, 100);
    // twice the 150 from its centre to the nearer side
    assert.strictEqual(boxOf(el, 'a').width, 300);
  },
);

metric(
  'columns about a multicol container cut its rows, go on with them in the next, and give way to a break it avoids',
  async () => {
    const { node } = await render(
      // css-multicol/column-height-025: a row 150 tall goes on in the second
      '<div style="columns:3;column-fill:auto;height:100px;gap:0;width:60px"><div style="columns:2;column-fill:auto;column-height:150px;column-wrap:wrap;gap:0">' +
        '<div id="a" style="height:300px"></div></div></div>' +
        // multicol-nested-015 and -020: left where it is, the next after it
        '<div style="columns:2;column-fill:auto;height:100px;gap:0;width:40px"><div style="contain:size;height:70px"></div>' +
        '<div id="b" style="break-before:avoid;columns:2;column-fill:auto;gap:0"><div style="break-inside:avoid;height:60px"></div></div>' +
        '<div id="c" style="height:50px"></div></div>' +
        // multicol-fill-balance-038: 30 of its margin is above the columns
        '<div id="d" style="columns:2;width:50px"><div style="margin-bottom:-30px"></div>' +
        '<div style="float:left;width:1px;contain:size;height:20px;margin:40px 0 70px"></div></div>',
    );
    const el = view(node);
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    assert.strictEqual(rect('a').width, 40);
    assert.strictEqual(boxOf(el, 'b').height, 30);
    assert.strictEqual(rect('c').x - rect('b').x, 20);
    assert.strictEqual(boxOf(el, 'd').height, 100);
  },
);

metric(
  'a wrapping column is as wide as its baselines reach, a token keeps the width its flex box gives it, and a field fills its line for justify-self',
  async () => {
    const { node } = await render(
      '<div id="a" style="display:flex;flex-flow:column wrap;height:100px;width:max-content;align-items:baseline">' +
        '<div style="flex:0 0 40px;width:10px;margin-left:20px"></div><div style="flex:0 0 40px;width:10px;margin-right:20px"></div>' +
        '<div style="flex:0 0 100px;width:10px"></div></div>' +
        '<math style="display:flex"><mi id="b" style="width:100px;height:10px"></mi></math>' +
        '<div style="width:300px"><input id="c" style="display:block;justify-self:stretch"></div>',
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'a').width, 60);
    assert.strictEqual(boxOf(el, 'b').width, 100);
    assert.strictEqual(boxOf(el, 'c').width, 300);
  },
);
