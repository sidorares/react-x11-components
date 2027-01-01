// `stretch()` and `fit-content()` of a length or a percentage as sizes (CSS
// Sizing 4, 6.2), and the `min-size` and `max-size` shorthands. WPT's
// `css/css-sizing/stretch-function-*`, `fit-content-length-percentage-*`
// and `css-sizing/parsing/` hold the rest.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { cleanup } from 'react-x11/test';
import { interpolateField } from '../../src/html/css/interpolate.js';
import {
  composeShorthand,
  expandShorthand,
  specifiedValue,
} from '../../src/html/css/specified.js';
import { boxOf, findById, metric, render, view } from './harness.js';

afterEach(cleanup);

const EDGES =
  'margin:5px 10px;border:2px solid;padding:3px 4px;width:stretch(100px);height:stretch(50px);';

metric(
  'a stretch() makes the margin box its argument, whatever the box-sizing',
  async () => {
    const { node } = await render(
      `<div id="a" style="${EDGES}"></div>` +
        `<div id="b" style="${EDGES}box-sizing:border-box"></div>` +
        // percentages of the edges are of the box around it, 400px
        '<div style="width:400px"><div id="c" style="width:stretch(50%);margin-left:10%;padding-right:5%;box-sizing:border-box"></div></div>' +
        // an auto margin is none, and takes what is left
        '<div id="d" style="width:stretch(100px);margin:0 auto"></div>' +
        '<div style="display:flex;width:300px"><div id="e" style="flex:0 0 stretch(50%);margin-right:50px">x</div></div>' +
        '<div id="f" style="width:300px;max-width:stretch(80px);margin-left:30px"></div>',
    );
    const el = view(node);
    const size = (id: string) => [boxOf(el, id).width, boxOf(el, id).height];
    assert.deepStrictEqual(size('a'), [80, 40]);
    assert.deepStrictEqual(size('b'), [80, 40]);
    assert.strictEqual(boxOf(el, 'c').width, 160);
    assert.strictEqual(boxOf(el, 'd').width, 100);
    assert.strictEqual(boxOf(el, 'd').x - boxOf(el, 'f').x + 30, 142);
    assert.strictEqual(boxOf(el, 'e').width, 100);
    assert.strictEqual(boxOf(el, 'f').width, 50);
  },
);

const CELL =
  '<i style="display:inline-block;width:60px;height:5px"></i> ' +
  '<i style="display:inline-block;width:60px;height:5px"></i>';

metric(
  'a fit-content() takes the margins off its argument, and a percentage of no width is no limit',
  async () => {
    const { node } = await render(
      '<div style="font-size:0">' +
        `<div id="a" style="width:fit-content(100px);margin-right:10px;padding:0 5px">${CELL}</div>` +
        `<div id="b" style="width:max-content"><div id="c" style="width:fit-content(50%)">${CELL}</div></div>` +
        `<div id="d" style="width:min-content"><div style="width:200px;max-width:fit-content(50%)">${CELL}</div></div>` +
        `<div id="e" style="width:max-content"><div style="width:200px;max-width:fit-content(50%)">${CELL}</div></div>` +
        // but no less than the narrowest of the content
        `<div id="f" style="width:max-content"><div style="width:50px;min-width:fit-content(50%)">${CELL}</div></div>` +
        '</div>',
    );
    const el = view(node);
    assert.strictEqual(boxOf(el, 'f').width, 60);
    assert.strictEqual(boxOf(el, 'a').width, 90);
    assert.strictEqual(boxOf(el, 'b').width, 120);
    assert.strictEqual(boxOf(el, 'c').width, 60);
    assert.strictEqual(boxOf(el, 'd').width, 120);
    assert.strictEqual(boxOf(el, 'e').width, 120);
  },
);

metric(
  'both read back as they were written, their lengths resolved',
  async () => {
    const { node } = await render(
      '<div id="a" style="font-size:20px;width:stretch(2em);height:fit-content(10%);max-width:stretch(calc(50% + 1em));flex-basis:fit-content(1em)"></div>' +
        '<div id="b" style="display:none;width:stretch(-10px);min-width:stretch(auto);max-width:stretch(1px 2px)"></div>',
    );
    const el = view(node);
    const read = (id: string, name: string) =>
      el.computedStyle(findById(el.document, id)!)![name];
    assert.strictEqual(read('a', 'width'), '40px');
    assert.strictEqual(read('a', 'max-width'), 'stretch(calc(50% + 20px))');
    assert.strictEqual(read('a', 'flex-basis'), 'fit-content(20px)');
    assert.strictEqual(read('b', 'width'), 'auto');
    assert.strictEqual(read('b', 'min-width'), '0px');
    assert.strictEqual(read('b', 'max-width'), 'none');
  },
);

test('a stretch() runs with another by its argument and with no plain length', () => {
  const of = (stretch: unknown) => ({ size: 0, plus: 0, stretch });
  const mix = (a: unknown, b: unknown, q: number) =>
    interpolateField('widthSize', a, b, q);
  assert.deepStrictEqual(mix(of(10), of(30), 0.5), of(20));
  assert.deepStrictEqual(
    mix(of(10), of({ pct: 0.2 }), 0),
    of({ pct: 0, px: 10 }),
  );
  assert.strictEqual(mix(of(10), null, 0.5), undefined);
});

test('min-size and max-size are a width and a height', () => {
  for (const name of ['size', 'min-size', 'max-size']) {
    const of = name.slice(0, -4);
    const specified = specifiedValue(name, '10px  stretch(20%)')!;
    assert.deepStrictEqual(expandShorthand(name, specified), [
      [`${of}width`, '10px'],
      [`${of}height`, 'stretch(20%)'],
    ]);
    assert.strictEqual(
      composeShorthand(name, () => '10px'),
      '10px',
    );
    assert.strictEqual(specifiedValue(name, '1px 2px 3px'), null);
  }
  assert.strictEqual(specifiedValue('max-size', 'auto'), null);
  assert.strictEqual(specifiedValue('min-size', 'none'), null);
});

metric('an alignment of flex-start computes to flow-start', async () => {
  const { node } = await render(
    '<div id="a" style="align-items:safe flex-start;justify-self:flex-end;align-content:flex-start;justify-items:unsafe normal"></div>' +
      '<div id="b" style="align-items:anchor-center"></div>',
  );
  const el = view(node);
  const read = (id: string, name: string) =>
    el.computedStyle(findById(el.document, id)!)![name];
  assert.strictEqual(read('a', 'align-items'), 'safe flow-start');
  assert.strictEqual(read('a', 'justify-self'), 'flow-end');
  assert.strictEqual(read('a', 'align-content'), 'flow-start');
  assert.strictEqual(read('a', 'justify-items'), 'unsafe normal');
  assert.strictEqual(read('b', 'align-items'), 'normal');
  assert.strictEqual(specifiedValue('align-items', 'anchor-center'), null);
  assert.strictEqual(
    specifiedValue('align-self', 'anchor-center'),
    'anchor-center',
  );
});
