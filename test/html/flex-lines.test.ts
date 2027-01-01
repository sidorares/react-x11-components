// A flex box's lines: how `flex-wrap: balance` sizes the box, collapsed items
// (CSS Flexbox 1, 4.4; CSS Flexbox 2), safe alignment of a static position
// and boxes that scroll along one axis. WPT's `css/css-flexbox/balance/`,
// `flexbox-collapsed-item-*` and `css-align/abspos/safe-*` hold the rest.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { cleanup } from 'react-x11/test';
import {
  composeShorthand,
  expandShorthand,
} from '../../src/html/css/specified.js';
import { interpolateField } from '../../src/html/css/interpolate.js';
import { gridSpecified } from '../../src/html/css/grid-specified.js';
import { parseGridLine } from '../../src/html/css/style.js';
import { boxOf, metric, render, view } from './harness.js';

afterEach(cleanup);

const items = (...widths: number[]): string =>
  widths
    .map((w) => `<div style="width:${w}px;height:10px;flex:none"></div>`)
    .join('');

metric(
  'a balanced row at its widest is as wide as its least count of lines needs',
  async () => {
    const box = (id: string, widths: number[], style = '') =>
      `<div><div id="${id}" style="display:inline-flex;flex-wrap:balance;gap:0 20px;flex-line-count:2;${style}">${items(...widths)}</div></div>`;
    const { node } = await render(
      box('a', [40, 40, 40]) +
        box('b', [100, 30, 30]) +
        box('c', [80, 40, 40]) +
        // and one line where it asks for no more
        box('d', [40, 40, 40], 'flex-line-count:1'),
    );
    const el = view(node);
    const widths = ['a', 'b', 'c', 'd'].map((id) => boxOf(el, id).width);
    assert.deepStrictEqual(widths, [100, 100, 100, 160]);
  },
);

metric(
  'a collapsed item takes no room along its line, and holds the line to its size across',
  async () => {
    const flex = (id: string, dir: string, hidden: string) =>
      `<div><div style="display:inline-flex;flex-direction:${dir}" id="${id}">` +
      `<div style="width:50px;height:20px"></div><div style="visibility:collapse;${hidden}"></div><div id="${id}2" style="width:30px;height:20px"></div></div></div>`;
    const { node } = await render(
      flex('a', 'row', 'width:40px;height:60px') +
        flex('b', 'column', 'width:90px;height:40px'),
    );
    const el = view(node);
    const [a, a2] = [boxOf(el, 'a'), boxOf(el, 'a2')];
    assert.deepStrictEqual([a.width, a.height, a2.x - a.x], [80, 60, 50]);
    const [b, b2] = [boxOf(el, 'b'), boxOf(el, 'b2')];
    assert.deepStrictEqual([b.width, b.height, b2.y - b.y], [90, 40, 20]);
  },
);

metric(
  'a static position aligned safely is held within its containing block',
  async () => {
    const abs = (id: string, align: string) =>
      '<div style="position:relative;padding:10px 0;width:100px"><div style="display:grid;height:40px">' +
      `<div id="${id}" style="position:absolute;width:20px;height:80px;align-self:${align}"></div></div></div>`;
    const { node } = await render(
      `<div id="top">${abs('a', 'safe center')}</div>` +
        `<div id="next">${abs('b', 'center')}</div>`,
    );
    const el = view(node);
    // `safe` stops at the start of the box it is positioned in, past the
    // grid it is aligned in, and unsafe hangs out either side of both
    assert.strictEqual(boxOf(el, 'a').y - boxOf(el, 'top').y, 0);
    assert.strictEqual(boxOf(el, 'b').y - boxOf(el, 'next').y, -10);
  },
);

metric(
  'an item gives up its automatic least size only along the axis it scrolls',
  async () => {
    const item = (id: string, x: string, y: string) =>
      `<div id="${id}" style="overflow-x:${x};overflow-y:${y}"><div style="width:100px;height:100px"></div></div>`;
    const { node } = await render(
      `<div style="display:flex;width:0;align-items:flex-start">${item('a', 'hidden', 'clip')}${item('b', 'clip', 'hidden')}</div>` +
        `<div style="display:flex;flex-direction:column;height:0;align-items:flex-start">${item('c', 'clip', 'hidden')}${item('d', 'hidden', 'clip')}</div>` +
        `<div style="display:grid;grid-template-columns:auto auto;width:0">${item('e', 'hidden', 'clip')}${item('f', 'clip', 'hidden')}</div>`,
    );
    const el = view(node);
    const widths = ['a', 'b', 'e', 'f'].map((id) => boxOf(el, id).width);
    assert.deepStrictEqual(widths, [0, 100, 0, 100]);
    const heights = ['c', 'd'].map((id) => boxOf(el, id).height);
    assert.deepStrictEqual(heights, [0, 100]);
  },
);

metric('a margin stays inside a box whose ratio makes its height', async () => {
  const { node } = await render(
    '<div id="a" style="width:100px;aspect-ratio:1/1"><div style="height:10px;margin-bottom:200px"></div></div><div id="b">x</div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 'b').y - boxOf(el, 'a').y, 100);
});

test('a grid line and a track read back with their calculations worked out', () => {
  const said = gridSpecified;
  assert.deepStrictEqual(parseGridLine('\\31 st 2'), { line: 2, name: '1st' });
  assert.strictEqual(said('grid-row-start', 'span calc(0)'), 'span calc(0)');
  assert.strictEqual(said('grid-row-start', 'calc(1 + 2) a'), 'calc(3) a');
  assert.strictEqual(said('grid-row-start', '\\31st'), '\\31 st');
  assert.strictEqual(
    said(
      'grid-template-columns',
      'calc(10px + 20px) minmax(1px, calc(5% + 1%))',
    ),
    'calc(30px) minmax(1px, calc(6%))',
  );
});

test('the columns shorthand sets back column-height and column-wrap', () => {
  const set = Object.fromEntries(expandShorthand('columns', '2 10px / 50px')!);
  assert.deepStrictEqual(set, {
    'column-width': '10px',
    'column-count': '2',
    'column-height': '50px',
    'column-wrap': 'auto',
  });
  const said = (over: Record<string, string> = {}) =>
    composeShorthand('columns', (n) => ({ ...set, ...over })[n] ?? null);
  assert.strictEqual(said(), '10px 2 / 50px');
  assert.strictEqual(said({ 'column-height': 'auto' }), '10px 2');
  assert.strictEqual(said({ 'column-wrap': 'wrap' }), '');
  // and its height runs, to nothing at the least
  assert.strictEqual(interpolateField('columnHeight', 100, 900, 0.5), 500);
  assert.strictEqual(interpolateField('columnHeight', 100, 900, -0.5), 0);
});

metric(
  'balanced columns are taller where a break is avoided, and a box in a filtered inline box spans none',
  async () => {
    const { node } = await render(
      '<div style="width:100px"><div id="a" style="columns:4"><div style="break-inside:avoid;break-after:avoid;height:50px"></div><div style="break-inside:avoid;height:50px"></div></div></div>' +
        '<div style="columns:2;column-gap:0;width:200px;height:100px;column-fill:auto"><span style="filter:grayscale(1)"><div id="b" style="column-span:all;height:10px"></div></span></div>',
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'a').height, 100);
    assert.strictEqual(boxOf(el, 'b').width, 100);
  },
);
