import assert from 'node:assert';
import { test } from 'node:test';
import { expectPixel, waitForPixel } from 'react-x11/test';
import {
  linkParametersText,
  withLinkParams,
} from '../../src/html/css/link-params.js';
import { linkedParameters } from '../../src/html/linked-image.js';
import { parseModifiedUrl } from '../../src/html/css/parse.js';
import { SVG_NS, metric, renderWithBytes, svgBytes } from './harness.js';

const context = (parameters: string, color = '#123456') => ({
  parameters,
  color,
  accent: null,
  units: { em: 16, rem: 16, vw: 100, vh: 100, scale: 1 },
});

test('link-parameters takes param()s with a type or without, and no other', () => {
  for (const [said, read = said] of [
    ['none'],
    ['param(--a: orange), param(--b: blue)'],
    ['param(--a: )'],
    ['param(color)'],
    ['param(--a type(<color>): orange)', 'param(--a <color>: orange)'],
    ['param(--a type(<color> | <length>): 1px)'],
  ]) {
    assert.strictEqual(linkParametersText(said), read);
  }
  for (const bad of [
    'param(--a)',
    'param(--a, red)',
    'param(-a: blue)',
    'param(--a red)',
    'param(--a: red) param(--b: blue)',
    'param(--a <notatype>: orange)',
    'param(<color>: orange)',
    'para(--a: b)',
  ]) {
    assert.strictEqual(linkParametersText(bad), null, bad);
  }
});

test("an image's parameters: the last of a name wins, the URL's after the element's", () => {
  const read = (url: string, said: string) =>
    Object.fromEntries(linkedParameters(url, context(said)) ?? []);
  assert.deepStrictEqual(read('a.svg', 'param(--a: 1), param(--a: 2)'), {
    '--a': '2',
  });
  const url = 'a.svg#id:~:param(--a:3)&param(--b:%20x)&text=q';
  assert.deepStrictEqual(read(url, 'param(--a: 1)'), {
    '--a': '3',
    '--b': 'x',
  });
  // what a `url()` says goes after what its URL does
  assert.deepStrictEqual(read(withLinkParams(url, ['param(--a: 4)']), ''), {
    '--a': '4',
    '--b': 'x',
  });
  // a typed value is the element's own colour, and passed over where it is
  // of no such type; an untyped one goes as it is written
  assert.deepStrictEqual(
    read(
      'a.svg',
      'param(--a <color>: currentcolor), param(--b: currentcolor), ' +
        'param(color: blue), param(color: 10px), param(--c <color>: no)',
    ),
    { '--a': '#123456', '--b': 'currentcolor', color: 'rgb(0, 0, 255)' },
  );
  // and one that needs an element has none without
  assert.strictEqual(linkedParameters('a.svg#:~:param(color)', null), null);
});

test("a url()'s param()s are modifiers of it", () => {
  const read = parseModifiedUrl('url("a.svg" param(--a type(<color>): red))');
  assert.deepStrictEqual(read?.modifiers, {
    params: ['param(--a <color>: red)'],
  });
  assert.strictEqual(
    parseModifiedUrl('url("a.svg" param(--a <no>: 1))'),
    undefined,
  );
});

metric(
  'an SVG image is drawn with the parameters each element hands it',
  async () => {
    // CSS Linked Parameters 1: one image, five colours, in `env()` and in
    // its root's `color`
    const icon = svgBytes(
      `<svg ${SVG_NS} width="20" height="20"><rect width="10" height="20"` +
        ' fill="env(--bg, #ff0000)"/><rect x="10" width="10" height="20"' +
        ' fill="currentColor"/></svg>',
    );
    const inUrl = 'icon.svg#:~:param(--bg:%230000ff)';
    const { result } = await renderWithBytes(
      '<style>body{margin:0} img,div{display:block;width:20px;height:20px}' +
        ' .a{link-parameters:param(--bg: #00aa00)}' +
        ' .b{--c:#aa00aa;color:#00aaaa;' +
        'link-parameters:param(--bg: var(--c)), param(color)}' +
        ' .c{background:url("icon.svg" param(--bg: #aaaa00))}</style>' +
        '<img src="icon.svg"><img class="a" src="icon.svg">' +
        `<img class="b" src="icon.svg"><img class="a" src="${inUrl}">` +
        '<div class="c"></div>',
      {
        'icon.svg': icon,
        [inUrl]: icon,
        [withLinkParams('icon.svg', ['param(--bg: #aaaa00)'])]: icon,
      },
    );
    const at = (y: number, color: string, message: string) =>
      expectPixel(result.ctx, 5, y, color, { message });
    await at(10, '#ff0000', 'none: its own fallback');
    await at(30, '#00aa00', "the element's");
    await at(50, '#aa00aa', "a var() of the element's");
    await expectPixel(result.ctx, 15, 50, '#00aaaa', { message: 'its colour' });
    await expectPixel(result.ctx, 15, 30, '#000000', { message: 'not handed' });
    await at(70, '#0000ff', "the URL's over it");
    await at(90, '#aaaa00', "a url()'s");
  },
);

metric(
  "an SVG image's geometry and a <feImage> read parameters too",
  async () => {
    const half = svgBytes(
      `<svg ${SVG_NS} width="40" height="40"><rect x="env(--x, 0)" width="20"` +
        ' height="40" fill="env(--bg, #ff0000)"/></svg>',
    );
    const said = ['param(--bg: #00aa00)', 'param(--x: 20)'];
    const { result } = await renderWithBytes(
      '<style>body{margin:0} img,svg{display:block}</style>' +
        '<img src="half.svg" style="link-parameters:param(--x: 20)">' +
        '<svg width="40" height="40"><filter id="f" filterUnits="userSpaceOnUse"' +
        ' x="0" y="0" width="40" height="40"><feImage href="half.svg"' +
        ` style="link-parameters:${said.join()}"/></filter>` +
        '<rect width="40" height="40" filter="url(#f)"/></svg>',
      { 'half.svg': half, [withLinkParams('half.svg', said)]: half },
    );
    await expectPixel(result.ctx, 30, 20, '#ff0000', { message: 'moved' });
    await expectPixel(result.ctx, 10, 20, '#ffffff', { message: 'from here' });
    await waitForPixel(result.ctx, 30, 60, '#00aa00');
  },
);

metric(
  'a reference in a drawing is read without the white space round its URL',
  async () => {
    const { result } = await renderWithBytes(
      '<style>body{margin:0} svg{display:block}</style>' +
        '<svg width="60" height="20"><linearGradient id="g">' +
        '<stop stop-color="#00aa00"/></linearGradient><defs>' +
        '<rect id="r" width="20" height="20" fill="#0000ff"/></defs>' +
        `<rect width="20" height="20" fill="url(' #g ') red"/>` +
        '<use href=" #r " x="20"/><linearGradient id="h" href=" #g"/>' +
        '<rect x="40" width="20" height="20" fill="url(#h)"/></svg>',
      {},
    );
    await expectPixel(result.ctx, 10, 10, '#00aa00', { message: 'a paint' });
    await expectPixel(result.ctx, 30, 10, '#0000ff', { message: 'a use' });
    await expectPixel(result.ctx, 50, 10, '#00aa00', { message: 'a template' });
  },
);
