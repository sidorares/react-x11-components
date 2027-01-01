// CSS Painting API 1: a painter a page registers in `CSS.paintWorklet`, drawn
// as a `paint()` image (`src/html/painted.ts`, `scripts/paint-scope.ts`).
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup, screen, userEvent, waitForPixel } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, pixelsIn, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED && FONTS ? nodeTest : nodeTest.skip;

/** A page with a paint module added, which says `added|` once it is. */
const page = (html: string, module: string, then = ''): string =>
  `<style>body{margin:0}div{width:40px;height:20px}</style>${html}<script>` +
  `CSS.paintWorklet.addModule(URL.createObjectURL(new Blob([${JSON.stringify(module)}], { type: 'text/javascript' })))` +
  `.then(function () { ${then}; console.log('added|'); }, function (e) { console.log('added|' + e); });` +
  '</script>';

/** Fills the box green where `pass` holds in the painter, and red. */
const checks = (name: string, statics: string, pass: string): string =>
  `registerPaint('${name}', class { ${statics}
     paint(ctx, size, styles, args) {
       ctx.fillStyle = (${pass}) ? '#008000' : '#ff0000';
       ctx.fillRect(0, 0, size.width, size.height);
     } });`;

test('a painter draws its box, handed its size, its styles and its arguments', async () => {
  const p = await scriptedPage(
    page(
      '<style>' +
        '@property --n { syntax: "<length>+"; inherits: false; initial-value: 1px }' +
        '#a { background-image: paint(size); --n: 2px 3px }' +
        '#b { background-image: paint(args, 12px, blue) }' +
        '#c::before { content: ""; display: block; width: 40px; height: 20px; color: rgb(1, 2, 3); background: paint(pseudo) }' +
        '</style><div id="a"></div><div id="b"></div><div id="c"></div>',
      checks(
        'size',
        "static get inputProperties() { return ['--n', 'width']; }",
        `size.width === 40 && size.height === 20 && styles.getAll('--n').join() === '2px,3px'
          && styles.get('width') instanceof CSSUnitValue && styles.get('width').value === 40
          && styles.get('--n').unit === 'px' && [...styles.keys()].length === 2`,
      ) +
        checks(
          'args',
          "static get inputArguments() { return ['<length>', '<color>']; }",
          "args.length === 2 && args[0].value === 12 && String(args[1]) === 'blue'",
        ) +
        checks(
          'pseudo',
          "static get inputProperties() { return ['color']; }",
          "String(styles.get('color')) === 'rgb(1, 2, 3)'",
        ),
    ),
    15000,
  );
  assert.equal(await p.until('added|'), '');
  for (const [i, what] of ['size and styles', 'arguments', 'pseudo'].entries())
    await waitForPixel(p.result.ctx, 20, 20 * i + 10, '#008000', {
      message: what,
    });
});

test('a painter draws with a gradient, a path and its matrix, a tile at a time', async () => {
  const p = await scriptedPage(
    page(
      '<style>#a { background: paint(marks) 0 0 / 20px 20px }</style><div id="a"></div>',
      `registerPaint('marks', class { paint(ctx) {
         const g = ctx.createLinearGradient(0, 0, 1, 0);
         g.addColorStop(0, '#0000ff'); g.addColorStop(1, '#0000ff');
         ctx.fillStyle = g;
         ctx.save(); ctx.translate(10, 0); ctx.fillRect(0, 0, 10, 10); ctx.restore();
         const path = new Path2D(); path.rect(0, 0, 5, 10);
         ctx.setTransform(2, 0, 0, 1, 0, 10);
         ctx.fillStyle = '#ffff00';
         ctx.fill(path);
         ctx.setTransform({ a: NaN });
         ctx.resetTransform();
         ctx.fillStyle = '#00ff00';
         ctx.fillRect(0, 0, 10, 10);
       } });`,
    ),
    15000,
  );
  assert.equal(await p.until('added|'), '');
  for (const x of [0, 20]) {
    await waitForPixel(p.result.ctx, x + 5, 5, '#00ff00');
    await waitForPixel(p.result.ctx, x + 15, 5, '#0000ff');
    await waitForPixel(p.result.ctx, x + 5, 15, '#ffff00');
  }
});

test('a painter that throws, and one nobody registered, draw nothing, and a custom property it reads draws it again', async () => {
  const p = await scriptedPage(
    page(
      '<style>div { background-color: #ffffff }' +
        '#a { background-image: paint(throws) } #b { background-image: paint(nobody) }' +
        '#c { --ink: #ff0000; background-image: paint(ink) }</style>' +
        '<div id="a"></div><div id="b"></div><div id="c"></div>',
      `registerPaint('throws', class { paint(ctx) { ctx.fillRect(0, 0, 40, 20); throw 1; } });
       registerPaint('ink', class { static get inputProperties() { return ['--ink']; }
         paint(ctx, size, styles) { ctx.fillStyle = String(styles.get('--ink')); ctx.fillRect(0, 0, 40, 20); } });
       let e = ''; try { registerPaint('ink', class { paint() {} }); } catch (x) { e = x.name; }
       registerPaint(e, class { paint() {} });`,
    ) +
      '<script>document.getElementById("c").onclick = function () {' +
      '  this.style.setProperty("--ink", "#008000"); };</script>',
    15000,
    {},
    1,
    '<!doctype html>',
    {},
    { 'data-testname': 'doc' },
  );
  assert.equal(await p.until('added|'), '');
  await waitForPixel(p.result.ctx, 20, 50, '#ff0000', { message: 'first' });
  const [r, g, b] = await pixelsIn(p.result.ctx, {
    x: 20,
    y: 10,
    width: 1,
    height: 1,
  });
  assert.deepEqual([r, g, b], [255, 255, 255], 'one that throws');
  const node = screen.getByTestName('doc');
  const [at] = node.getClientRects();
  await userEvent.click(node, {
    dx: 20 - at.width / 2,
    dy: 50 - at.height / 2,
  });
  await waitForPixel(p.result.ctx, 20, 50, '#008000', { message: 'again' });
});

test("a painter draws an inline box, a pseudo-element's as much, by that box's own styles", async () => {
  // WPT's css-paint-api/style-before-pseudo and style-background-image
  const p = await scriptedPage(
    page(
      '<style>div { line-height: 20px; color: rgb(9, 9, 9) } span, #b::before { padding: 10px; margin-left: 2px; background: paint(inline); --foo: bar }' +
        '#b::before { content: "" }</style><div><span></span></div><div id="b"></div>',
      checks(
        'inline',
        "static get inputProperties() { return ['--foo', '--none', 'margin-left']; }",
        `size.width === 20 && String(styles.get('--foo')) === 'bar' && styles.get('margin-left').value === 2
          && styles.get('--none') instanceof CSSUnparsedValue && String(styles.get('--none')) === ''`,
      ),
    ),
    15000,
  );
  assert.equal(await p.until('added|'), '');
  for (const y of [10, 30]) await waitForPixel(p.result.ctx, 12, y, '#008000');
});

test('a painter reads its transform back, and sets one it changed', async () => {
  const p = await scriptedPage(
    page(
      '<div style="background: paint(matrix)"></div>',
      `registerPaint('matrix', class { paint(ctx) {
         ctx.fillStyle = '#008000';
         ctx.translate(4, 0); ctx.scale(2, 1);
         ctx.save(); ctx.rotate(1); ctx.restore();
         const m = ctx.getTransform();
         if (m.a !== 2 || m.b !== 0 || m.e !== 4) return;
         m.a = 4; m.e = 0; m.d = 2;
         ctx.setTransform(m);
         ctx.fillRect(0, 0, 10, 10);
       } });`,
    ),
    15000,
  );
  assert.equal(await p.until('added|'), '');
  await waitForPixel(p.result.ctx, 38, 18, '#008000', { message: 'matrix' });
});

test('a paint() reads back with its name and its arguments alone', async () => {
  const p = await scriptedPage(
    "<p></p><script>const s = document.querySelector('p').style, r = [];" +
      "for (const v of ['paint( a )', 'paint(a,  blue', 'paint(a, {})']) { s.backgroundImage = v; r.push(s.backgroundImage); }" +
      "console.log('read|' + r.join('|'));</script>",
    15000,
  );
  assert.equal(await p.until('read|'), 'paint(a)|paint(a, blue)|paint(a, {})');
});

test('a painter draws through a CanvasFilter, one it made before it drew as well', async () => {
  // WPT's css-paint-api/paint2d-canvasFilter
  const p = await scriptedPage(
    page(
      '<div style="background: paint(filtered)"></div>',
      `const redAsGreen = new CanvasFilter({ filter: 'colorMatrix', values: [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0] });
       registerPaint('filtered', class { paint(ctx) {
         ctx.filter = redAsGreen; ctx.fillStyle = '#800000'; ctx.fillRect(0, 0, 40, 20); } });`,
    ),
    15000,
  );
  assert.equal(await p.until('added|'), '');
  await waitForPixel(p.result.ctx, 20, 10, '#008000');
});
