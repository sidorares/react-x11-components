// <Html> — media queries, and the colour scheme.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import {
  act,
  cleanup,
  pixelAt,
  renderX11,
  screen,
  waitFor,
} from 'react-x11/test';
import { ThemeProvider } from 'react-x11';
import type { DrawnNode } from 'react-x11';
import { Html } from '../../src/index.js';
import {
  mediaMatches,
  parseMediaQuery,
  parseStylesheet,
} from '../../src/html/css/parse.js';
import { HtmlSource, shadowRootOf } from '../../src/html/dom.js';
import { animationClock } from '../../src/html/node.js';
import { lightDark, usedColorScheme } from '../../src/html/css/color.js';
import type { ComputedStyle } from '../../src/html/css/style.js';
import { sameValue } from '../../src/html/css/style.js';
import { Cascade } from '../../src/html/css/cascade.js';
import type { HtmlViewNode } from '../../src/html/index.js';
import type { Element } from 'domhandler';
import {
  FONTS,
  boxOf,
  drawnText,
  fillsOf,
  findById,
  h,
  render,
  render2x,
  renderScrolled,
  treeOf,
  view,
} from './harness.js';
import { holdClock } from '../held-clock.js';

afterEach(cleanup);

test('@media width queries become conditions, and their breakpoints are collected', () => {
  const sheet = parseStylesheet(
    '@media (min-width: 600px) { p { color: red } }',
  );
  assert.strictEqual(sheet.rules.length, 1);
  assert.deepStrictEqual(sheet.rules[0].media, [[{ min: 600 }]]);
  assert.deepStrictEqual(sheet.breakpoints, [600]);
});

test('a print-only stylesheet is not applied', () => {
  const source = new HtmlSource();
  source.setSource('<style media="print">p{color:red}</style>', true);
  assert.strictEqual(source.facts().sheets.length, 0);
});

test("a sheet's media attribute is the condition it is under, and one that holds nowhere leaves it out", () => {
  // HTML 4.2.4, 4.2.6: a `<link>` or a `<style>` applies where its `media`
  // matches. The attribute was a string check: a query that started with
  // `(` held at every width, so a phone sheet styled a desktop window, and
  // one that started with `not` held at none
  const source = new HtmlSource();
  source.setSource(
    '<style media="(max-width: 600px)">a{}</style>' +
      '<style media="not all and (min-width: 640px)">b{}</style>' +
      '<style media="screen">c{}</style>' +
      '<style media="">d{}</style>' +
      '<style media="print">e{}</style>' +
      '<style media="speech, (min-height: 500px)">f{}</style>' +
      '<style media="tv and (min-width: 1px)">g{}</style>' +
      '<link rel="stylesheet" href="phone.css" media="(max-width: 600px)">' +
      '<link rel="stylesheet" href="print.css" media="print">' +
      '<link rel="stylesheet" href="all.css">',
    true,
  );
  const { sheets, resources } = source.facts();
  assert.deepStrictEqual(
    sheets.map((s) => (s.kind === 'inline' ? s.text : s.href)),
    ['a{}', 'b{}', 'c{}', 'd{}', 'f{}', 'phone.css', 'all.css'],
    'a list that holds nowhere leaves its sheet out',
  );
  assert.deepStrictEqual(
    sheets.map((s) => s.media),
    [
      [{ max: 600 }],
      [{ max: 640 - 1 / 64 }],
      null,
      null,
      [{ staticPass: false }, { minHeight: 500 }],
      [{ max: 600 }],
      null,
    ],
    'any other is its condition, and one that always holds none',
  );
  assert.deepStrictEqual(
    resources.map((el) => el.attribs.href),
    ['phone.css', 'print.css', 'all.css'],
    'a link under a width is asked for, and so is one left out, as Chrome asks for it: a page waits for its load',
  );
});

test('prefers-color-scheme is a live condition, alone and beside a width', () => {
  const sheet = parseStylesheet(
    '@media (prefers-color-scheme: dark) { p { color: red } }' +
      '@media (prefers-color-scheme: light) and (max-width: 520px) { p { color: blue } }' +
      '@media not (prefers-color-scheme: dark) { p { color: green } }' +
      '@media (prefers-color-scheme: no-preference) { p { color: gray } }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((r) => r.media),
    [
      [[{ scheme: 'dark' }]],
      [[{ max: 520, scheme: 'light' }]],
      [[{ scheme: 'light' }]],
      [[{ staticPass: false }]],
    ],
  );
  // a scheme is not a width: the only breakpoint is the width test's, just
  // past the widest width it holds at
  assert.deepStrictEqual(sheet.breakpoints, [520 + 1 / 64]);

  assert.ok(mediaMatches([[{ scheme: 'dark' }]], 800, 'dark'));
  assert.ok(!mediaMatches([[{ scheme: 'dark' }]], 800, 'light'));
  assert.ok(mediaMatches([[{ max: 520, scheme: 'light' }]], 400, 'light'));
  assert.ok(!mediaMatches([[{ max: 520, scheme: 'light' }]], 600, 'light'));
  assert.ok(!mediaMatches([[{ max: 520, scheme: 'light' }]], 400, 'dark'));
  // with no scheme given the light branch holds, as before
  assert.ok(mediaMatches([[{ scheme: 'light' }]], 400));
});

test('a medium other than the screen matches nothing, an @import included', () => {
  // `print` and `speech`, and the media CSS 2.1 named that Media Queries
  // retired: `braille`, `embossed`, `handheld`, `projection`, `tty`, `tv`.
  // A term that is no name, `(color)`, is left as it was.
  const sheet = parseStylesheet(
    '@import url(a.css) tv; @import "b.css" screen, print; @import "c.css";' +
      '@media braille { p { color: red } } @media (color) { p { color: blue } }',
  );
  assert.deepStrictEqual(sheet.imports, ['b.css', 'c.css']);
  assert.deepStrictEqual(
    sheet.rules.map((r) => r.media),
    [[[{ staticPass: false }]], [[{ staticPass: true }]]],
  );
});

test("an @import's media queries are the conditions the sheet it imports is under", async () => {
  // CSS Cascade 4, 2: an import's media query list is its import
  // conditions, and the sheet it imports applies as though an `@media`
  // block of them were around all of it. The list was taken to hold at
  // every width, so a design that imports a sheet a breakpoint had all of
  // them at once: the Zen Garden's 219, `@import url("219-1367.css") all
  // and (min-width: 1367px)`, laid out for a screen wider than it had
  const sheet = parseStylesheet(
    '@import "wide.css" all and (min-width: 800px) and (max-width: 1366px);' +
      '@import url(tall.css) (min-height: 900px), (min-width: 2000px);' +
      '@import "always.css" screen; @import "never.css" print;',
  );
  assert.deepStrictEqual(
    sheet.imports,
    ['wide.css', 'tall.css', 'always.css'],
    'a list that holds nowhere leaves its sheet out',
  );
  assert.deepStrictEqual(
    sheet.importConditions,
    [[{ min: 800, max: 1366 }], [{ minHeight: 900 }, { min: 2000 }], null],
    'and one that always holds is no condition',
  );
  // the sheet an import brings in, parsed under its conditions: every rule
  // in it, a face and the blocks inside it, and its breakpoints
  const under = [sheet.importConditions[0]!];
  const wide = parseStylesheet(
    '@import "inner.css" (min-width: 1200px);' +
      'p { color: red } @media (min-width: 1000px) { p { color: blue } }' +
      '@font-face { font-family: F; src: url(f.woff) }',
    0,
    undefined,
    null,
    under,
  );
  assert.deepStrictEqual(
    wide.rules.map((r) => r.media),
    [[[{ min: 800, max: 1366 }]], [[{ min: 800, max: 1366 }], [{ min: 1000 }]]],
    'each rule under the import, and under its own block inside that',
  );
  assert.deepStrictEqual(wide.fontFaces[0].media, [[{ min: 800, max: 1366 }]]);
  assert.deepStrictEqual(
    [...wide.breakpoints].sort((a, b) => a - b).map(Math.floor),
    [800, 1000, 1366],
    'the widths a resize restyles at',
  );
  assert.deepStrictEqual(
    [wide.imports, wide.importConditions],
    [['inner.css'], [[{ min: 1200 }]]],
    'a sheet imported under a condition may import',
  );
  assert.ok(
    mediaMatches(wide.rules[0].media, 1280) &&
      !mediaMatches(wide.rules[0].media, 1400) &&
      !mediaMatches(wide.rules[0].media, 700),
    'which hold where the import does',
  );
});

test('a range of an aspect ratio, a resolution or a number is read', () => {
  // Media Queries 4, 2.4.3: only the viewport's sizes took one, so the rest
  // held nowhere. Each is Chrome's `matchMedia`, 800 by 513 at one device
  // pixel to the pixel.
  for (const [query, matches] of [
    ['(aspect-ratio > 1/1)', true],
    ['(aspect-ratio >= 1/1)', true],
    ['(aspect-ratio < 1/1)', false],
    ['(aspect-ratio <= 800/513)', true],
    ['(aspect-ratio < 800/513)', false],
    ['(aspect-ratio = 800/513)', true],
    ['(aspect-ratio > 800/513)', false],
    ['(1/1 < aspect-ratio)', true],
    ['(1/1 <= aspect-ratio <= 2/1)', true],
    ['(1/1 < aspect-ratio < 3/2)', false],
    ['(2/1 > aspect-ratio > 1/1)', true],
    ['(2/1 >= aspect-ratio >= 1.6)', false],
    ['(1/1 < aspect-ratio > 2/1)', false],
    ['(1/1 = aspect-ratio = 1/1)', false],
    ['not (aspect-ratio > 2/1)', true],
    ['not (aspect-ratio < 2/1)', false],
    ['(device-aspect-ratio > 0.1)', true],
    ['(resolution > 1dppx)', false],
    ['(resolution >= 1dppx)', true],
    ['(resolution = 1x)', true],
    ['(resolution < 96dpi)', false],
    ['(resolution <= 96dpi)', true],
    ['(resolution > 0.5x)', true],
    ['(0.5x < resolution < 2x)', true],
    ['(2x > resolution >= 1x)', true],
    ['(1x < resolution <= 2x)', false],
    ['not (resolution > 1x)', true],
    ['(color > 7)', true],
    ['(color >= 8)', true],
    ['(color = 8)', true],
    ['(color < 8)', false],
    ['(7 < color < 9)', true],
    ['(8 <= color)', true],
    ['(monochrome = 0)', true],
    ['(monochrome > 0)', false],
    ['(color-index >= 0)', true],
    ['(color > 1.5)', false],
    ['(resolution > 1px)', false],
    ['(resolution > 1)', false],
    ['(min-aspect-ratio > 1/1)', false],
    ['(aspect-ratio>1/1)', true],
    ['(aspect-ratio >1/ 1)', true],
    ['(foo > 1)', false],
    ['(hover > 1)', false],
    ['(grid > 0)', false],
    ['(grid = 0)', false],
    ['(1 < grid)', false],
    // a part nobody knows is none of what the rest decides, a function
    // first as much as one in parentheses (Media Queries 4, 3.2)
    ['not (unknown(width) and (height < 1px))', true],
    ['not (unknown(width) and (height))', false],
  ] as const) {
    assert.strictEqual(
      mediaMatches([parseMediaQuery(query)], 800, 'light', 513, 1),
      matches,
      query,
    );
  }
});

test('a ratio, a resolution and an integer in a media feature are read by their grammar, calculations and all', () => {
  // Media Queries 4 and CSS Values 4: a ratio of 0/0 was no value, and
  // neither was a `calc()` in any of them, so the query held nowhere. Each
  // is Chrome's `matchMedia`, 800 by 513 at one device pixel to the pixel.
  for (const [query, matches] of [
    ['(max-aspect-ratio: 0/0)', true],
    ['(min-aspect-ratio: 0/0)', false],
    ['(aspect-ratio: 0/0)', false],
    ['(max-aspect-ratio: 1/0)', true],
    ['(min-aspect-ratio: 1/0)', false],
    ['(min-aspect-ratio: 0/1)', true],
    ['(max-aspect-ratio: 0/1)', false],
    ['(min-aspect-ratio: 0)', true],
    ['(max-aspect-ratio: 0)', false],
    ['not (max-aspect-ratio: 0/0)', false],
    ['not (min-aspect-ratio: 0/0)', true],
    ['not (max-aspect-ratio: -1/1)', false],
    ['(max-aspect-ratio: -1/1)', false],
    ['(min-aspect-ratio: -1/1)', false],
    ['(min-aspect-ratio: calc(59/79))', true],
    ['(min-aspect-ratio: calc(79/39))', false],
    ['(min-aspect-ratio: calc(1)/calc(2))', true],
    ['(min-aspect-ratio: 1 / calc(2))', true],
    [
      '(min-aspect-ratio: calc(sign(17px - 1rem) * 59) / calc(79 * sign(17px - 1rem)))',
      true,
    ],
    ['(min-aspect-ratio: 1/2/3)', false],
    ['(min-aspect-ratio: 1/)', false],
    ['(min-aspect-ratio: 1e0/2)', true],
    ['(min-aspect-ratio: +1/2)', true],
    ['(min-aspect-ratio: calc(infinity))', false],
    ['(max-aspect-ratio: calc(infinity))', true],
    ['(min-aspect-ratio: min(1,2))', true],
    ['(min-resolution: calc(2x - 96dpi))', true],
    ['(max-resolution: calc(2x - 96dpi))', true],
    ['(resolution: calc(2x - 96dpi))', true],
    ['(min-resolution: calc(96dpi))', true],
    ['(min-resolution: calc(1px))', false],
    ['(min-resolution: calc(1))', false],
    ['(min-resolution: calc(1x * 2))', false],
    ['(min-resolution: calc(-1x))', true],
    ['(min-resolution: -1x)', false],
    ['(max-resolution: calc(-1x))', false],
    ['(min-resolution: calc(1dppx * sign(17px - 1rem)))', true],
    ['(max-resolution: calc(infinity * 1x))', true],
    ['(min-resolution: max(1x, .5x))', true],
    ['(-webkit-min-device-pixel-ratio: calc(1))', true],
    ['(-webkit-min-device-pixel-ratio: calc(1x))', false],
    ['(-webkit-min-device-pixel-ratio: calc(3 - 1))', false],
    ['(grid: calc(0))', true],
    ['(grid: calc(2 * sign(16px - 1rem)))', true],
    ['(grid: calc(2 * sign(17px - 1rem)))', false],
    ['(grid: calc(1))', false],
    ['(min-color: calc(4 + 4))', true],
    ['(min-color: calc(8.4))', true],
    ['(min-color: calc(8.6))', false],
    ['(color: calc(8px))', false],
    ['(min-color: -1)', true],
    ['(min-color: calc(-1))', true],
    ['(max-monochrome: calc(0.2))', true],
    ['(min-monochrome: calc(0.5))', false],
    ['(min-color-index: calc(1 - 1))', true],
  ] as const) {
    assert.strictEqual(
      mediaMatches([parseMediaQuery(query)], 800, 'light', 513, 1),
      matches,
      query,
    );
  }
});

test('a sheet imported under a width is applied at that width, and dropped past it', async () => {
  const sheets: Record<string, string> = {
    'narrow.css': 'p { color: #ff0000 }',
    'wide.css': '@import "inner.css" (min-width: 450px); p { color: #0000ff }',
    'inner.css': 'p { margin-left: 30px }',
  };
  const asked: string[] = [];
  const doc = (width: number) =>
    h(
      'box',
      { style: { width, flexDirection: 'column' } },
      h(Html, {
        source:
          '<style>@import "narrow.css" (max-width: 399px);' +
          '@import "wide.css" (min-width: 400px);</style>' +
          '<p id="p">x</p>',
        partial: false,
        onResource: (r: { kind: string; url: string }) => {
          asked.push(r.url);
          return r.kind === 'stylesheet'
            ? { kind: 'stylesheet' as const, text: sheets[r.url] }
            : null;
        },
        'data-testname': 'doc',
      }),
    );
  const result = await renderX11(doc(300), { backend: 'mock' });
  const p = () =>
    boxOf(view(screen.getByTestName('doc') as DrawnNode), 'p') as unknown as {
      style: { color: string };
      marginLeft: number;
    };
  assert.deepStrictEqual(
    [p().style.color, p().marginLeft],
    ['#ff0000', 0],
    'the narrow sheet at 300',
  );
  assert.deepStrictEqual(
    [...new Set(asked)].sort(),
    ['inner.css', 'narrow.css', 'wide.css'],
    'each asked for once, whatever the width',
  );
  await result.rerender(doc(420));
  await act();
  assert.deepStrictEqual(
    [p().style.color, p().marginLeft],
    ['#0000ff', 0],
    'the wide one at 420, and not yet what it imports',
  );
  await result.rerender(doc(500));
  await act();
  assert.deepStrictEqual(
    [p().style.color, p().marginLeft],
    ['#0000ff', 30],
    'and at 500 the sheet it imports under its own width',
  );
});

test('an @import is left out where its supports() does not hold, and read past where it does', () => {
  // CSS Cascade 5, 2.1; WPT import-conditional-002: the condition was read
  // as a media query nobody knows, and no such sheet was asked for
  const imports = (after: string) =>
    parseStylesheet(`@import "a.css" ${after};`).imports.length === 1;
  for (const after of [
    'supports(display: block)',
    'supports((display: block))',
    'supports(not (grid-template-rows: masonry))',
    'supports((display: block) and (color: red))',
    'SUPPORTS(display: block) screen',
    'layer(x) supports(color: red) screen and (min-width: 1px)',
    'layer supports(selector(a > b))',
    'supports(content: ")")',
  ]) {
    assert.ok(imports(after), after);
  }
  for (const after of [
    'supports(grid-template-rows: masonry)',
    'supports(not (grid-template-rows: subgrid))',
    'supports((display: block) and (grid-template-rows: masonry))',
    'layer(x) supports(grid-template-rows: masonry)',
    'supports(display: block) print',
  ]) {
    assert.ok(!imports(after), after);
  }
  // its media hold it as any other's
  assert.deepStrictEqual(
    parseStylesheet(
      '@import "a.css" supports(display: block) (min-width: 40px);',
    ).importConditions,
    [[{ min: 40 }]],
  );
});

test('a @counter-style counts where its media hold, and a resize across one writes the numbers again', async () => {
  // its media were not read, so the last rule of a name stood whatever it
  // was under
  const style = (symbols: string) =>
    `@counter-style c { system: cyclic; symbols: ${symbols}; suffix: "" }`;
  const doc = (width: number) =>
    h(
      'box',
      { style: { width, flexDirection: 'column' } },
      h(Html, {
        source:
          `<style>@media all { ${style("'A'")} }` +
          `@media (min-width: 400px) { ${style("'B'")} }` +
          `@media (min-width: 400px) { @media (min-width: 500px) { ${style("'C'")} } }` +
          `@media not all { ${style("'D'")} }` +
          'p::before { content: counter(n, c) } li { list-style: c inside }' +
          '</style><p>p</p><ol><li>i</li></ol>',
        partial: false,
        'data-testname': 'doc',
      }),
    );
  const result = await renderX11(doc(300), { backend: 'mock' });
  const text = () => drawnText(view(screen.getByTestName('doc') as DrawnNode));
  const got: string[] = [text().replace(/\s/g, '')];
  for (const width of [420, 500, 350]) {
    await result.rerender(doc(width));
    await act();
    got.push(text().replace(/\s/g, ''));
  }
  assert.deepStrictEqual(got, ['ApAi', 'BpBi', 'CpCi', 'ApAi']);
});

test('a sheet under its media attribute applies where it holds, and a resize across one restyles', async () => {
  const sheets: Record<string, string> = {
    'phone.css':
      '@import "tiny.css" (max-width: 300px); #p { margin-left: 10px }',
    'tiny.css': '#t { margin-left: 20px }',
    'print.css': '#p { margin-left: 99px }',
  };
  const asked: string[] = [];
  const doc = (width: number) =>
    h(
      'box',
      { style: { width, flexDirection: 'column' } },
      h(Html, {
        source:
          '<link rel="stylesheet" href="phone.css" media="(max-width: 600px)">' +
          '<link rel="stylesheet" href="print.css" media="print">' +
          '<style media="not all and (min-width: 640px)">#q { margin-left: 30px }</style>' +
          '<p id="p">p</p><p id="t">t</p><p id="q">q</p>',
        partial: false,
        onResource: (r: { kind: string; url: string }) => {
          asked.push(r.url);
          return r.kind === 'stylesheet'
            ? { kind: 'stylesheet' as const, text: sheets[r.url] }
            : null;
        },
        'data-testname': 'doc',
      }),
    );
  const result = await renderX11(doc(800), { backend: 'mock' });
  const margins = () =>
    ['p', 't', 'q'].map(
      (id) =>
        (
          boxOf(
            view(screen.getByTestName('doc') as DrawnNode),
            id,
          ) as unknown as { marginLeft: number }
        ).marginLeft,
    );
  assert.deepStrictEqual(margins(), [0, 0, 0], 'none of them at 800');
  assert.deepStrictEqual(
    [...new Set(asked)].sort(),
    ['phone.css', 'print.css', 'tiny.css'],
    'the phone sheet asked for at 800, and what it imports, and the print one, which styles nothing',
  );
  for (const [width, expected] of [
    [620, [0, 0, 30]],
    [500, [10, 0, 30]],
    [250, [10, 20, 30]],
    [800, [0, 0, 0]],
  ] as const) {
    await result.rerender(doc(width));
    await act();
    assert.deepStrictEqual(margins(), expected, `at ${width}`);
  }
});

test('a sheet under its media attribute stays parsed through an append, and is parsed again under another', async () => {
  // the document's facts are made again at every revision, so the
  // conditions are compared by what they are rather than which list
  const doc = (source: string) =>
    h(
      'box',
      { style: { width: 300 } },
      h(Html, { source, 'data-testname': 'doc' }),
    );
  const sheet = (media: string) =>
    `<style media="${media}">p { color: #0b0b0b }</style><p id="a">one</p>`;
  const head = sheet('(max-width: 600px)');
  const result = await renderX11(doc(head), { backend: 'mock' });
  const el = () => view(screen.getByTestName('doc') as DrawnNode);
  const cascadeOf = () => (el() as unknown as { _cascade: unknown })._cascade;
  const color = () =>
    (boxOf(el(), 'a') as unknown as { style: { color: string } }).style.color;
  el().textContent();
  const before = cascadeOf();
  assert.strictEqual(color(), '#0b0b0b', 'the sheet holds at 300');
  await act(() => result.rerender(doc(head + '<p>two</p>')));
  assert.strictEqual(el().textContent(), 'onetwo');
  assert.strictEqual(cascadeOf(), before, 'the same cascade after an append');
  await act(() =>
    result.rerender(doc(sheet('(min-width: 600px)') + '<p>two</p>')),
  );
  el().textContent();
  assert.notStrictEqual(cascadeOf(), before, 'another under another media');
  assert.notStrictEqual(color(), '#0b0b0b', 'which does not hold at 300');
});

test('the palette in force answers prefers-color-scheme, and a switch re-cascades', async () => {
  const source =
    '<style>p{margin:0;color:#ff0000}' +
    '@media (prefers-color-scheme: dark){p{color:#00ff00}}</style><p>x</p>';
  // The window is the test's own, so the same tree can be rendered again
  // with the provider switched: the harness's raw `root.render` does not
  // wrap, and a window is the one thing a root may hold.
  const doc = (scheme: 'light' | 'dark') =>
    h(
      'window',
      { width: 340, height: 200 } as Record<string, unknown>,
      h(
        ThemeProvider,
        { colorScheme: scheme },
        h(
          'box',
          { style: { width: 300, flexDirection: 'column' } },
          h(Html, { source, partial: false, 'data-testname': 'doc' }),
        ),
      ),
    );
  const result = await renderX11(
    doc('light'),
    FONTS ? { fonts: FONTS, wrap: false } : { backend: 'mock', wrap: false },
  );
  const colorOf = (): string | undefined => {
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const tree = (
      el as unknown as {
        _tree: { root: { children: { style: { color: string } }[] } } | null;
      }
    )._tree;
    return tree?.root.children[0]?.style.color;
  };
  assert.strictEqual(colorOf(), '#ff0000', 'the light branch under light');

  // The provider switches scheme: the look changes, and with it the answer
  // to the query — a restyle, not a re-parse.
  await act(async () => {
    result.root.render(doc('dark'));
  });
  await waitFor(() =>
    assert.strictEqual(colorOf(), '#00ff00', 'the dark branch under dark'),
  );
});

test('light-dark() takes the branch the scheme picks, wherever a colour stands', () => {
  assert.strictEqual(lightDark('light-dark(red, blue)', 'light'), 'red');
  assert.strictEqual(lightDark('light-dark(red, blue)', 'dark'), 'blue');
  // in a shorthand, with functions for branches, and the spelling's case
  assert.strictEqual(
    lightDark(
      '1px solid LIGHT-DARK(oklab(89.755% 0 -0.0001), oklch(38% 0 271))',
      'dark',
    ),
    '1px solid oklch(38% 0 271)',
  );
  // two in one value, and one inside another's branch
  assert.strictEqual(
    lightDark(
      '0 0 1px light-dark(#111, #222), 0 0 2px light-dark(light-dark(#333, #444), #555)',
      'light',
    ),
    '0 0 1px #111, 0 0 2px #333',
  );
  // a name that only ends in it is some other function
  assert.strictEqual(
    lightDark('--my-light-dark(red, blue)', 'dark'),
    '--my-light-dark(red, blue)',
  );
  // one argument, or three, is no light-dark(): the declaration is invalid
  assert.strictEqual(lightDark('light-dark(red)', 'light'), null);
  assert.strictEqual(lightDark('light-dark(red, blue, green)', 'light'), null);
  assert.strictEqual(lightDark('light-dark(, blue)', 'light'), null);
});

test("color-scheme resolves against the palette's scheme, which stands for the preference", () => {
  // the preferred one where the element supports it
  assert.strictEqual(usedColorScheme('light dark', 'dark'), 'dark');
  assert.strictEqual(usedColorScheme('light dark', 'light'), 'light');
  assert.strictEqual(usedColorScheme('dark light', 'light'), 'light');
  // else the first it names that is a scheme
  assert.strictEqual(usedColorScheme('dark', 'light'), 'dark');
  assert.strictEqual(usedColorScheme('only light', 'dark'), 'light');
  assert.strictEqual(usedColorScheme('sepia dark', 'light'), 'dark');
  // `normal`, and a list of none the renderer has: the palette's own
  assert.strictEqual(usedColorScheme('normal', 'dark'), 'dark');
  assert.strictEqual(usedColorScheme('sepia', 'dark'), 'dark');
  // or the user agent's default where the host names one, which the
  // preference is still taken over where the element supports it
  assert.strictEqual(usedColorScheme('normal', 'dark', 'light'), 'light');
  assert.strictEqual(usedColorScheme('sepia', 'dark', 'light'), 'light');
  assert.strictEqual(usedColorScheme('light dark', 'dark', 'light'), 'dark');
  // not a color-scheme
  for (const bad of [
    'only',
    'light only dark',
    'normal dark',
    '12px',
    'light, dark',
  ]) {
    assert.strictEqual(usedColorScheme(bad, 'light'), null, bad);
  }
});

test('a theme of light-dark() custom properties follows the palette, and color-scheme overrides it', async () => {
  // melbcss.com's shape: every colour of the page a `light-dark()` on
  // `:root`, reached through `var()`. Unread, every one of them was
  // invalid at computed-value time: no backgrounds, no icons, no borders.
  const source =
    '<style>' +
    ':root{color-scheme:light dark;--bg:light-dark(#ff0000,#00ff00)}' +
    'p{margin:0;background-color:var(--bg);' +
    'color:light-dark(#010101,#020202);' +
    'border:1px solid light-dark(#030303,#040404)}' +
    '.light{color-scheme:light}.dark{color-scheme:only dark}' +
    '.normal{color-scheme:normal}' +
    '</style>' +
    '<p id="a">a</p><p id="l" class="light">l</p>' +
    '<div class="dark"><p id="d">d</p><p id="n" class="normal">n</p></div>';
  const doc = (scheme: 'light' | 'dark') =>
    h(
      'window',
      { width: 340, height: 200 } as Record<string, unknown>,
      h(
        ThemeProvider,
        { colorScheme: scheme },
        h(
          'box',
          { style: { width: 300, flexDirection: 'column' } },
          h(Html, { source, partial: false, 'data-testname': 'doc' }),
        ),
      ),
    );
  const result = await renderX11(
    doc('light'),
    FONTS ? { fonts: FONTS, wrap: false } : { backend: 'mock', wrap: false },
  );
  const looks = () => {
    const el = view(screen.getByTestName('doc') as DrawnNode);
    return Object.fromEntries(
      ['a', 'l', 'd', 'n'].map((id) => {
        const style = (boxOf(el, id) as unknown as { style: ComputedStyle })
          .style;
        return [
          id,
          [style.backgroundColor, style.color, style.borderTopColor].join(' '),
        ];
      }),
    );
  };
  const LIGHT = '#ff0000 #010101 #030303';
  const DARK = '#00ff00 #020202 #040404';
  assert.deepStrictEqual(looks(), { a: LIGHT, l: LIGHT, d: DARK, n: LIGHT });

  await act(async () => {
    result.root.render(doc('dark'));
  });
  // `light` alone stays light, and `normal` is the palette's again under
  // a parent that is only dark
  await waitFor(() =>
    assert.deepStrictEqual(looks(), { a: DARK, l: LIGHT, d: DARK, n: DARK }),
  );
});

test("color: initial is CanvasText in the element's own scheme, not the page's", async () => {
  // CSS Color Adjust 1, 2.1: the initial `color` is `CanvasText`, which
  // each element's used scheme picks. The initial style holds the page's,
  // so a dark element in a light page took the light text.
  const source =
    '<style>.dark{color-scheme:only dark}.light{color-scheme:light}' +
    '.initial{color:initial}.canvas{color:CanvasText}</style>' +
    '<p id="d" class="dark initial">d</p>' +
    '<p id="dc" class="dark canvas">d</p>' +
    '<p id="l" class="light initial">l</p>' +
    '<p id="lc" class="light canvas">l</p>';
  await renderX11(
    h(
      'window',
      { width: 340, height: 200 } as Record<string, unknown>,
      h(
        ThemeProvider,
        { colorScheme: 'light' },
        h(
          'box',
          { style: { width: 300, flexDirection: 'column' } },
          h(Html, { source, partial: false, 'data-testname': 'doc' }),
        ),
      ),
    ),
    FONTS ? { fonts: FONTS, wrap: false } : { backend: 'mock', wrap: false },
  );
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const color = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style.color;
  assert.strictEqual(color('d'), color('dc'));
  assert.strictEqual(color('l'), color('lc'));
  assert.notStrictEqual(color('d'), color('l'));
});

test('a document of the scheme the palette is not is drawn on that scheme’s canvas, in its colours', async () => {
  // CSS Color Adjust 1, 2.2: the canvas, the initial `color` and the
  // system colours follow the root's used scheme, and a document embedded
  // on a transparent canvas whose scheme is not its embedder's gets an
  // opaque one. A Docusaurus page is `color-scheme: light` with its text
  // dark and no background at all — a script picks the dark theme — and
  // was dark text on the dark palette's ground.
  const page = (scheme: string, more = '') =>
    `<style>:root{color-scheme:${scheme}}body{margin:0}${more}</style>` +
    '<p id="p">x <a id="a" href="#">y</a></p>';
  const doc = (source: string, palette: 'light' | 'dark') =>
    h(
      'window',
      { width: 340, height: 200 } as Record<string, unknown>,
      h(
        ThemeProvider,
        { colorScheme: palette },
        h(
          'box',
          { style: { width: 300, flexDirection: 'column' } },
          h(Html, { source, partial: false, 'data-testname': 'doc' }),
        ),
      ),
    );
  const result = await renderX11(
    doc(page('light'), 'dark'),
    FONTS ? { fonts: FONTS, wrap: false } : { backend: 'mock', wrap: false },
  );
  const look = async () => {
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const color = (id: string) =>
      (boxOf(el, id) as unknown as { style: ComputedStyle }).style.color;
    const fills = await fillsOf(el);
    return {
      // what is filled across the element: a link's underline is a fill too
      canvas: fills.filter((f) => f.w === 300).map((f) => f.style),
      text: color('p'),
      link: color('a'),
    };
  };
  const show = async (source: string, palette: 'light' | 'dark') => {
    await act(async () => {
      result.root.render(doc(source, palette));
    });
    for (let i = 0; i < 4; i += 1) await act();
    return look();
  };
  assert.deepStrictEqual(
    await look(),
    { canvas: ['#ffffff'], text: '#000000', link: '#0000ee' },
    'a light page under a dark palette',
  );
  // a page of both schemes, or of none it names, is the palette's: no
  // canvas of its own, and the palette's text and links
  const both = await show(page('light dark'), 'dark');
  assert.deepStrictEqual(both.canvas, [], 'the palette’s ground shows');
  assert.notStrictEqual(both.text, '#000000');
  assert.deepStrictEqual(await show(page('normal'), 'dark'), both);
  // the palette turned light: the light page is of its scheme now
  const light = await show(page('light'), 'light');
  assert.deepStrictEqual(light.canvas, []);
  assert.notStrictEqual(light.text, both.text, 'the light palette’s text');
  // and a dark page under it is a browser's dark
  const DARK_PAGE = { canvas: ['#121212'], text: '#ffffff', link: '#9e9eff' };
  assert.deepStrictEqual(await show(page('dark'), 'light'), DARK_PAGE);
  // a `<meta name="color-scheme">` says it as well, where no rule sets the
  // root's (HTML 4.2.5.4), in a fragment and in a whole document
  const meta = (content: string, more = '') =>
    `<meta name="color-scheme" content="${content}">` +
    `<style>body{margin:0}${more}</style>` +
    '<p id="p">x <a id="a" href="#">y</a></p>';
  assert.deepStrictEqual(await show(meta('dark'), 'light'), DARK_PAGE);
  assert.deepStrictEqual(
    await show(
      '<!doctype html><html><head><meta name="color-scheme" ' +
        'content="only dark"><style>body{margin:0}</style></head><body>' +
        '<p id="p">x <a id="a" href="#">y</a></p></body></html>',
      'light',
    ),
    DARK_PAGE,
  );
  // one in the body, the first in tree order, as in every engine (WPT's
  // meta-color-scheme-single-value-in-body), and not one in a `<template>`,
  // whose content is no part of the document
  assert.deepStrictEqual(
    await show(
      '<!doctype html><html><head><style>body{margin:0}</style></head><body>' +
        '<p id="p">x <a id="a" href="#">y</a></p>' +
        '<meta name="color-scheme" content="dark"></body></html>',
      'light',
    ),
    DARK_PAGE,
  );
  const templated =
    '<template><meta name="color-scheme" content="dark"></template>' +
    '<style>body{margin:0}</style><p id="p">x <a id="a" href="#">y</a></p>';
  assert.deepStrictEqual((await show(templated, 'light')).canvas, []);
  // a rule over it, and a content that is no scheme
  const ruled = await show(meta('dark', ':root{color-scheme:light}'), 'light');
  assert.deepStrictEqual(ruled.canvas, []);
  assert.deepStrictEqual((await show(meta('only'), 'light')).canvas, []);
  // the page's own colours are over the scheme's: its background over
  // the canvas — which leaves none of the scheme's to be seen where it is
  // opaque, and is all that is filled — its text where it sets one
  assert.deepStrictEqual(
    await show(
      page('light', 'html{background:#ff0000}p{color:#010101}'),
      'dark',
    ),
    {
      canvas: ['#ff0000'],
      text: '#010101',
      link: '#0000ee',
    },
  );
  assert.deepStrictEqual(
    (await show(page('light', 'html{background:#ff000080}'), 'dark')).canvas,
    ['#ffffff', '#ff000080'],
    'a translucent one over the scheme’s',
  );
});

test("color-scheme: normal is the scheme the page's meta gives, on any element, and the palette's where there is none", async () => {
  // as every engine has it (WPT's meta-color-scheme-normal-descendant-change)
  const scheme = async (source: string) => {
    const { node } = await render(
      source +
        '<div style="color-scheme: dark"><p id="n" style="color-scheme: normal">x</p></div>',
    );
    return (boxOf(view(node), 'n') as unknown as { style: ComputedStyle }).style
      .colorScheme;
  };
  assert.strictEqual(
    await scheme('<meta name="color-scheme" content="dark">'),
    'dark',
  );
  assert.strictEqual(
    await scheme('<meta name="color-scheme" content="light">'),
    'light',
    'not the dark it is in',
  );
  assert.strictEqual(await scheme(''), 'light', "with no meta, the palette's");
});

test('a document in a box that fades covers nothing under it', async () => {
  // core asks the element alone, and drew each repaint of it over the one
  // before, half-transparent (WPT's css-view-transitions/
  // paint-holding-in-iframe-ancestor-opacity)
  const doc = (opacity: number) =>
    h(
      'box',
      { style: { width: 100, flexDirection: 'column', opacity } },
      h(Html, {
        source:
          '<style>html{background:#0000ff}body{margin:0}</style>' +
          '<div style="height:40px"></div>',
        partial: false,
        'data-testname': 'doc',
      }),
    );
  const result = await renderX11(
    doc(0.5),
    FONTS ? { fonts: FONTS } : { backend: 'mock' as const },
  );
  const el = view(screen.getByTestName('doc') as DrawnNode);
  await act();
  assert.strictEqual(el.opaqueRect(), null, 'faded');
  if (FONTS) {
    for (let i = 0; i < 2; i += 1) {
      await act(() => el.invalidate(false, el, 'props'));
    }
    const [r, g, b] = await pixelAt(result.ctx, 50, 20);
    assert.ok(
      Math.abs(r - 128) < 4 && Math.abs(g - 128) < 4 && b === 255,
      `once at half, however often it is painted: ${r},${g},${b}`,
    );
  }
  await act(async () => result.rerender(doc(1)));
  await act();
  assert.ok(el.opaqueRect(), 'and whole');
});

test("a page's meta color-scheme is what prefers-color-scheme answers, where it leaves the reader's out", async () => {
  // CSS Color Adjust 1, 2.2, w3c/csswg-drafts#13377, and WPT's
  // prefers-color-scheme-meta-dark
  const colour = async (content: string, palette: 'light' | 'dark') => {
    const { node } = await render(
      `<meta name="color-scheme" content="${content}">` +
        '<style>p{color:#000001}@media (prefers-color-scheme:dark)' +
        '{p{color:#000002}}</style><p id="p">x</p>',
      400,
      { preferredColorScheme: palette },
    );
    return (boxOf(view(node), 'p') as unknown as { style: ComputedStyle }).style
      .color;
  };
  assert.strictEqual(await colour('dark', 'light'), '#000002');
  assert.strictEqual(await colour('only light', 'dark'), '#000001');
  assert.strictEqual(await colour('light dark', 'dark'), '#000002');
  assert.strictEqual(await colour('dark light', 'light'), '#000001');
  assert.strictEqual(await colour('normal', 'dark'), '#000002');
  assert.strictEqual(await colour('sepia', 'dark'), '#000002');
});

test('a document whose canvas is opaque says so to core, and only then', async () => {
  // A page with a background of its own was drawn over the window's
  // ground and the background of every box around the element, each
  // filled whole at every repaint of the window. The element covers its
  // rect with the canvas first (`opaqueCanvas`), so it answers core's
  // `opaqueRect()` with it — where the canvas is opaque, and only there.
  const doc = (css: string, palette: 'light' | 'dark') =>
    h(
      'window',
      { width: 340, height: 200 } as Record<string, unknown>,
      h(
        ThemeProvider,
        { colorScheme: palette },
        h(
          'box',
          {
            style: {
              width: 300,
              flexDirection: 'column',
              backgroundColor: '#00ff00',
            },
          },
          h(Html, {
            source: `<style>body{margin:0}${css}</style><p>x</p>`,
            partial: false,
            'data-testname': 'doc',
          }),
        ),
      ),
    );
  const result = await renderX11(
    doc('', 'light'),
    FONTS ? { fonts: FONTS, wrap: false } : { backend: 'mock', wrap: false },
  );
  const answer = async (css: string, palette: 'light' | 'dark') => {
    await act(async () => {
      result.root.render(doc(css, palette));
    });
    for (let i = 0; i < 4; i += 1) await act();
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const rect = el.opaqueRect();
    return rect && [rect.x, rect.y, rect.width, rect.height];
  };
  assert.strictEqual(await answer('', 'light'), null, 'the palette’s ground');
  const whole = await answer('html{background:#ff0000}', 'light');
  assert.ok(whole && whole[2] === 300, `a colour of its own: ${whole}`);
  assert.strictEqual(
    await answer('html{background:#ff000080}', 'light'),
    null,
    'a translucent one',
  );
  assert.strictEqual(
    await answer('html{background:#ff0000;visibility:hidden}', 'light'),
    null,
    'one not drawn',
  );
  assert.ok(
    await answer(':root{color-scheme:light}', 'dark'),
    'the canvas of a scheme of its own',
  );
});

test('a host that shows the web draws a page that names no scheme light, on white, under a dark palette that still answers prefers-color-scheme', async () => {
  // Every browser draws a page of `color-scheme: normal` light, whatever
  // the reader prefers (CSS Color Adjust 1, 2.1: the user agent's default
  // scheme). Zen Garden 215 names none and leaves its canvas bare under a
  // panel of 90% white, which came out grey over the dark palette's ground
  // in the browser example, and white in Chrome.
  const page = (root: string) =>
    `<style>${root}body{margin:0}` +
    '@media (prefers-color-scheme: dark){#m{color:#00ff00}}</style>' +
    '<p id="p">x <a id="a" href="#">y</a></p><p id="m">m</p>';
  const doc = (source: string, light: boolean) =>
    h(
      'window',
      { width: 340, height: 200 } as Record<string, unknown>,
      h(
        ThemeProvider,
        { colorScheme: 'dark' },
        h(
          'box',
          { style: { width: 300, flexDirection: 'column' } },
          h(Html, {
            source,
            partial: false,
            ...(light && { defaultColorScheme: 'light' as const }),
            'data-testname': 'doc',
          }),
        ),
      ),
    );
  const result = await renderX11(
    doc(page(''), true),
    FONTS ? { fonts: FONTS, wrap: false } : { backend: 'mock', wrap: false },
  );
  const look = async () => {
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const color = (id: string) =>
      (boxOf(el, id) as unknown as { style: ComputedStyle }).style.color;
    const fills = await fillsOf(el);
    return {
      canvas: fills.filter((f) => f.w === 300).map((f) => f.style),
      text: color('p'),
      link: color('a'),
      preferred: color('m'),
    };
  };
  const show = async (source: string, light: boolean) => {
    await act(async () => {
      result.root.render(doc(source, light));
    });
    for (let i = 0; i < 4; i += 1) await act();
    return look();
  };
  assert.deepStrictEqual(
    await look(),
    {
      canvas: ['#ffffff'],
      text: '#000000',
      link: '#0000ee',
      preferred: '#00ff00',
    },
    'light, on white, and the reader still prefers dark',
  );
  assert.deepStrictEqual(
    await show(page(':root{color-scheme:normal}'), true),
    await look(),
    '`normal` written out is the same',
  );
  // a page that supports both is drawn in the one the reader prefers: the
  // palette's, on its own ground
  const both = await show(page(':root{color-scheme:light dark}'), true);
  assert.deepStrictEqual(both.canvas, [], 'the palette’s ground shows');
  assert.notStrictEqual(both.text, '#000000');
  // and with no default named, a page that names no scheme is the
  // palette's, as an embedded document is
  assert.deepStrictEqual(await show(page(''), false), both);
});

test("a system colour is the palette's in its scheme, and Chrome's in the other", async () => {
  // CSS Color 4, 6.2: `Canvas`, `CanvasText`, `ButtonBorder` and the rest
  // name the platform's colours, and the palette is this renderer's
  // platform. The deprecated ones are the same as one of them (6.3), and
  // a name a system colour has is no colour where a property takes none.
  const source =
    '<style>body{margin:0}p{margin:0}' +
    '#a,#d{background-color:Canvas;color:CanvasText;' +
    'border:1px solid ButtonBorder}' +
    '#b{background-color:Window;color:WindowText;' +
    'border:1px solid ThreeDShadow}' +
    '.dark{color-scheme:only dark}#e{font-family:Mark, serif}</style>' +
    '<p id="a">a</p><p id="b">b</p>' +
    '<div class="dark"><p id="d">d</p></div><p id="e">e</p>';
  await renderX11(
    h(
      'window',
      { width: 340, height: 200 } as Record<string, unknown>,
      h(
        ThemeProvider,
        { colorScheme: 'light' },
        h(
          'box',
          { style: { width: 300, flexDirection: 'column' } },
          h(Html, { source, partial: false, 'data-testname': 'doc' }),
        ),
      ),
    ),
    FONTS ? { fonts: FONTS, wrap: false } : { backend: 'mock', wrap: false },
  );
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
  const look = (id: string) => {
    const s = style(id);
    return [s.backgroundColor, s.color, s.borderTopColor];
  };
  // the light palette's ground, ink and border
  assert.deepStrictEqual(look('a'), ['white', '#2d3436', '#b2bec3']);
  assert.deepStrictEqual(look('b'), look('a'));
  assert.deepStrictEqual(look('d'), ['#121212', '#ffffff', '#6b6b6b']);
  assert.match(style('e').fontFamily, /Mark/);
});

test("a media range is a width's bounds", () => {
  // Media Queries 4: Tailwind 4 writes its breakpoints so
  assert.deepStrictEqual(parseMediaQuery('(width >= 48rem)'), [{ min: 768 }]);
  assert.deepStrictEqual(parseMediaQuery('(40rem <= width < 60rem)'), [
    { min: 640, max: 960 - 1 / 64 },
  ]);
  assert.deepStrictEqual(parseMediaQuery('(60rem > width)'), [
    { max: 960 - 1 / 64 },
  ]);
  assert.deepStrictEqual(parseMediaQuery('screen and (width > 30em)'), [
    { min: 480 + 1 / 64 },
  ]);
});

test('a media query joins features with or, and its not is the other side of each', () => {
  // Media Queries 4, 3. `(max-width: 600px) or (min-width: 900px)` was one
  // term that was no feature and no medium, passed over, and its rules held
  // at every width; `not (max-width: 600px)` was decided once, and held at
  // none. A `not` over a width is a bound on its other side, just past it,
  // so its breakpoint is the one the width it negates has.
  const sheet = parseStylesheet(
    '@media (max-width: 600px) or (min-width: 900px) { p { color: red } }' +
      '@media not (max-width: 600px) { p { color: blue } }' +
      '@media not all and (min-width: 640px) { p { color: green } }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((r) => r.media),
    [
      [[{ max: 600 }, { min: 900 }]],
      [[{ min: 600 + 1 / 64 }]],
      // Tailwind 3 writes its `max-sm:` variant so
      [[{ max: 640 - 1 / 64 }]],
    ],
  );
  assert.deepStrictEqual(sheet.breakpoints, [600 + 1 / 64, 640, 900]);

  // Each row is where Chrome 154, Firefox and WebKit hold the query, by
  // `matchMedia`, at each of these widths.
  const widths = [300, 500, 600, 601, 700, 800, 900, 1000];
  const rows: [string, string][] = [
    ['(max-width: 600px) or (min-width: 900px)', '111...11'],
    ['(max-width: 600px) OR (min-width: 900px)', '111...11'],
    ['(max-width: 600px)or (min-width: 900px)', '111...11'],
    ['(width > 600px) or (width < 300px)', '...11111'],
    ['not (max-width: 600px)', '...11111'],
    ['not (width > 600px)', '111.....'],
    ['not (width: 600px)', '11.11111'],
    ['not (400px <= width <= 700px)', '1....111'],
    ['not all and (max-width: 600px)', '...11111'],
    ['screen and not (max-width: 600px)', '...11111'],
    ['not (not (not (max-width: 600px)))', '...11111'],
    ['not ((max-width: 600px) or (min-width: 900px))', '...111..'],
    [
      '((max-width: 600px) or (min-width: 900px)) and (min-width: 400px)',
      '.11...11',
    ],
    [
      '(max-width: 600px) and ((min-width: 400px) or (min-width: 900px))',
      '.11.....',
    ],
    ['not ((min-width: 900px) and (max-width: 600px))', '11111111'],
    // `and` and `or` at one level, a `not` before more than one part, `only`
    // before no medium and a function where `or` should be are no queries
    [
      '(max-width: 600px) and (min-width: 100px) or (min-width: 900px)',
      '........',
    ],
    ['screen and (max-width: 600px) or (min-width: 900px)', '........'],
    ['not (max-width: 600px) and (min-width: 100px)', '........'],
    ['not (max-width: 600px) or (min-width: 900px)', '........'],
    ['(max-width: 600px)or(min-width: 900px)', '........'],
    ['only (max-width: 600px)', '........'],
    ['(min-width: 600px) or print', '........'],
    // a feature nothing knows, or a value its feature does not take, is
    // neither true nor false, under a `not` as well
    ['not (unknown-feature: 1)', '........'],
    ['not (min-width: tall)', '........'],
    ['not (min-width: 0\\0)', '........'],
    ['not (prefers-color-scheme: no-preference)', '........'],
    ['not (hover: bogus)', '........'],
    ['not func(x)', '........'],
    ['(min-width: tall) or (min-width: 0)', '11111111'],
    ['not ((unknown: 1) and (min-width: 600px))', '11......'],
    ['not ((unknown: 1) or (min-width: 600px))', '........'],
    ['not screen and (unknown: 1)', '........'],
    ['not print and (unknown: 1)', '11111111'],
    ['not (hover)', '........'],
    ['not (hover: none)', '11111111'],
    ['not (monochrome)', '11111111'],
  ];
  for (const [query, holds] of rows) {
    const media = [parseMediaQuery(query)];
    const ours = widths
      .map((w) => (mediaMatches(media, w, 'light', 600) ? '1' : '.'))
      .join('');
    assert.strictEqual(ours, holds, query);
  }

  // the opposite of a scheme is the other one, and of a run of tests any
  // one of their opposites
  assert.deepStrictEqual(
    parseMediaQuery(
      'not ((prefers-color-scheme: dark) and (max-width: 600px))',
    ),
    [{ scheme: 'light' }, { min: 600 + 1 / 64 }],
  );
  // and a square viewport is portrait, so it is not landscape
  const landscape = [parseMediaQuery('not (orientation: landscape)')];
  assert.ok(mediaMatches(landscape, 500, 'light', 500));
  assert.ok(!mediaMatches(landscape, 501, 'light', 500));
});

test('a document restyles across the widths an or and a not change their minds at', async () => {
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}div{height:10px}' +
      '@media (max-width:300px) or (min-width:500px){#or{height:20px}}' +
      '@media not (max-width:300px){#not{height:20px}}' +
      '@media not all and (min-width:500px){#max{height:20px}}' +
      '@media not ((max-width:300px) or (min-width:500px)){#mid{height:20px}}' +
      '</style><div id="or"></div><div id="not"></div>' +
      '<div id="max"></div><div id="mid"></div>',
    300,
    250,
  );
  const heights = () =>
    ['or', 'not', 'max', 'mid'].map((id) => boxOf(el, id).height);
  assert.deepStrictEqual(heights(), [20, 10, 20, 10], 'at 250');
  await resize(300, 400);
  assert.deepStrictEqual(heights(), [10, 20, 20, 20], 'at 400');
  await resize(300, 550);
  assert.deepStrictEqual(heights(), [20, 20, 10, 10], 'at 550');
  await resize(300, 250);
  assert.deepStrictEqual(heights(), [20, 10, 20, 10], 'and back at 250');
});

/** Whether two computed styles are the same, their custom properties by
 *  what they hold: a build that styles every element makes new sets. */
function sameComputed(a: ComputedStyle, b: ComputedStyle): boolean {
  type Props = { own: Map<string, string | null>; parent: Props | null };
  const flat = (c: unknown): Map<string, string> => {
    const out = new Map<string, string>();
    const links: Props[] = [];
    for (let at = c as Props | null; at; at = at.parent) links.push(at);
    for (const link of links.reverse()) {
      for (const [k, v] of link.own) {
        if (v === null) out.delete(k);
        else out.set(k, v);
      }
    }
    return out;
  };
  const x = a as unknown as Record<string, unknown>;
  const y = b as unknown as Record<string, unknown>;
  for (const key in y) {
    const same =
      key === 'custom'
        ? sameValue(flat(x[key]), flat(y[key]))
        : sameValue(x[key], y[key]);
    if (!same) return false;
  }
  return true;
}

/** Every element's style as a build that styles every element makes it:
 *  how many of the element's differ, and which. */
function againstWhole(el: HtmlViewNode): string[] {
  type Node = {
    _tree: { styles: Map<Element, { style: ComputedStyle }> };
    _invalidate(stale: number): void;
    _prepare(width: number): void;
    _laidOutWidth: number;
  };
  const node = el as unknown as Node;
  const partial = new Map(node._tree.styles);
  node._invalidate(3);
  node._prepare(node._laidOutWidth);
  const differ: string[] = [];
  for (const [element, { style }] of node._tree.styles) {
    const had = partial.get(element);
    if (!had || !sameComputed(had.style, style)) {
      differ.push(element.attribs.id ?? element.name);
    }
  }
  return differ;
}

test('a breakpoint whose rules match nothing in the document restyles nothing', async () => {
  // Wikipedia's 1400px breakpoint turns two rules over, which match none of
  // its elements: every element was styled again, and every box built again
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}div{height:10px}' +
      '@media (max-width:300px){.absent{height:20px}}</style>' +
      '<div id="a"></div>',
    300,
    400,
  );
  const tree = treeOf(el);
  await resize(300, 250);
  assert.ok(treeOf(el) === tree, 'no box built again');
  await resize(300, 400);
  assert.ok(treeOf(el) === tree, 'nor crossing back');
  assert.deepStrictEqual(againstWhole(el), []);
});

test('a breakpoint restyles what its rules reach, and under it what is computed from a change, as a whole restyle does', async (t) => {
  // Its 1120px breakpoint turns 55 rules over that match 27 elements, the
  // grid of the page at the top of each subtree: every element under them
  // was styled again, where only their children have a parent of another
  // style, and those children's children one of the same
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}' +
      '@media (max-width:300px){' +
      '#flex{display:flex;color:rgb(255,0,0)}' +
      '#plain{width:50px}' +
      '.x::before{content:"a"}}</style>' +
      '<div id="flex"><span id="f1"><b id="f2">x</b></span></div>' +
      '<div id="plain"><p id="p1"><i id="p2">y</i></p></div>' +
      '<div id="x" class="x">z</div>',
    300,
    400,
  );
  const styled: string[] = [];
  const proto = Cascade.prototype as unknown as {
    _computeStyle(el: Element, ...rest: unknown[]): unknown;
  };
  const compute = proto._computeStyle;
  t.mock.method(
    proto,
    '_computeStyle',
    function (this: unknown, element: Element, ...rest: unknown[]) {
      styled.push(element.attribs?.id ?? element.name);
      return compute.call(this, element, ...rest);
    },
  );
  await resize(300, 250);
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
  assert.strictEqual(style('f1').display, 'block', 'a flex item, blockified');
  assert.strictEqual(style('f2').color, '#ff0000', 'the colour inherited');
  assert.strictEqual(boxOf(el, 'plain').width, 50);
  assert.ok(styled.includes('f2'), 'under a colour that changed');
  assert.ok(styled.includes('p1'), 'a child of a style that changed');
  assert.ok(!styled.includes('p2'), 'and not under one that did not');
  t.mock.restoreAll();
  assert.deepStrictEqual(againstWhole(el), [], 'as a whole restyle');
  await resize(300, 400);
  assert.strictEqual(style('f1').display, 'inline', 'and back');
  assert.deepStrictEqual(againstWhole(el), [], 'crossing back');
});

test('a breakpoint keeps the ::before and ::after of the elements it keeps', async (t) => {
  // A crossing's build matched every element's `::before` and `::after`
  // again, half the build on Wikipedia, where an element whose style it
  // keeps keeps what its pseudo-elements were worked out from
  const items = Array.from(
    { length: 20 },
    (_, i) => `<p id="i${i}" class="x">${i}</p>`,
  ).join('');
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}.x::before{content:"\\2022"}' +
      '@media (max-width:300px){#i3{margin-left:4px}}</style>' +
      items,
    300,
    400,
  );
  const worked: string[] = [];
  const proto = Cascade.prototype as unknown as {
    _pseudoStyle(el: Element, ...rest: unknown[]): unknown;
  };
  const work = proto._pseudoStyle;
  t.mock.method(
    proto,
    '_pseudoStyle',
    function (this: unknown, element: Element, ...rest: unknown[]) {
      worked.push(element.attribs?.id ?? element.name);
      return work.call(this, element, ...rest);
    },
  );
  await resize(300, 250);
  assert.deepStrictEqual([...new Set(worked)], ['i3'], 'the one reached');
  t.mock.restoreAll();
  assert.strictEqual(boxOf(el, 'i3').x, 4);
  assert.deepStrictEqual(againstWhole(el), []);
});

test('a breakpoint over @keyframes under a media query restyles the document whole', async () => {
  // a rule's media are what `crossed` reads, and a `@keyframes`' are not
  // a rule's: it answers that it cannot tell
  const { el } = await renderScrolled(
    '<style>@media (max-width:300px){@keyframes k{to{opacity:0}}}' +
      '@media (max-width:300px){.absent{height:2px}}</style><div>a</div>',
    300,
    400,
  );
  const node = el as unknown as {
    _cascade: Cascade;
    _source: { document: { children: unknown[] } };
  };
  assert.strictEqual(
    node._cascade.crossed(400, 250, node._source.document),
    null,
  );
});

test('a breakpoint restyles what it reaches past @keyframes under a media query no width turns', async () => {
  // GitHub keeps its `@keyframes` under `prefers-reduced-motion`, which no
  // resize turns, and every breakpoint a drag crossed styled the whole page
  // again: the crossing restyles the elements its rules reach, keeps the
  // rest's styles, and comes out as a style of the whole document does
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}@media (prefers-reduced-motion:no-preference){' +
      '@keyframes k{to{opacity:.5}}}' +
      '@media (max-width:300px){#i3{margin-left:4px}}' +
      '#i2{animation:k 1s paused}</style>' +
      '<div id="i1">a</div><div id="i2">b</div><div id="i3">c</div>',
    300,
    400,
  );
  const node = el as unknown as {
    _cascade: Cascade;
    _source: { document: { children: unknown[] } };
    _tree: { styles: Map<unknown, { style: unknown }> };
  };
  const reached = node._cascade.crossed(400, 250, node._source.document);
  assert.ok(reached, 'told, where it was null');
  assert.deepStrictEqual(
    [...reached].map((e) => e.attribs.id),
    ['i3'],
  );
  const styleOf = (id: string) =>
    node._tree.styles.get(findById(el.document, id))!.style;
  const [one, two, three] = ['i1', 'i2', 'i3'].map(styleOf);
  await resize(300, 250);
  assert.strictEqual(styleOf('i1'), one, 'kept');
  assert.strictEqual(styleOf('i2'), two, 'kept, its animation and all');
  assert.notStrictEqual(styleOf('i3'), three, 'the one reached');
  assert.strictEqual(boxOf(el, 'i3').x, 4);
  assert.deepStrictEqual(againstWhole(el), []);
});

test('a breakpoint restyles what it reaches in a shadow tree, and goes into every tree', async () => {
  // MDN's pages are custom elements with trees of their own, and a document
  // with a shadow tree answered every crossing with a style of the whole
  // document: the walk did not go into the trees. A tree's own rules are
  // in the indexes under it, and the walk goes in; a rule at a tree's edge
  // under a media query is still none it can tell.
  const tree =
    '<template shadowrootmode="open"><style>p{margin:0;color:rgb(255,0,0)}' +
    '@media (max-width:300px){p{color:rgb(0,128,0);margin-left:3px}}' +
    ':host(.wide) p{padding-left:1px}' +
    '@media (max-width:300px){:host(.wide) p{padding-left:5px}}</style>' +
    '<p id="inner">in the tree</p><slot></slot></template>';
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}' +
      '@media (max-width:300px){.light{color:rgb(0,0,255)}' +
      '#host{font-size:20px}}</style>' +
      `<div id="host" class="wide">${tree}` +
      '<span id="slotted" class="light">slotted</span></div>' +
      '<p id="outside">outside</p>',
    300,
    400,
  );
  const node = el as unknown as {
    _cascade: Cascade;
    _source: { document: { children: unknown[] } };
    _tree: { styles: Map<Element, { style: ComputedStyle }> };
  };
  const reached = node._cascade.crossed(400, 250, node._source.document);
  assert.ok(reached, 'told, where it was null');
  assert.deepStrictEqual([...reached].map((e) => e.attribs.id).sort(), [
    'host',
    'inner',
    'slotted',
  ]);
  const host = findById(el.document, 'host') as unknown as Element;
  const inner = (shadowRootOf(host)!.children as unknown as Element[]).find(
    (e) => e.attribs?.id === 'inner',
  )!;
  const outside = findById(el.document, 'outside') as unknown as Element;
  const kept = node._tree.styles.get(outside)!.style;
  await resize(300, 250);
  assert.strictEqual(
    node._tree.styles.get(outside)!.style,
    kept,
    'what it reaches nothing of keeps its style',
  );
  const style = node._tree.styles.get(inner)!.style;
  assert.strictEqual(style.color, '#008000', 'the tree’s rule');
  assert.strictEqual(style.fontSize, 20, 'inherited from its host');
  assert.strictEqual(style.paddingLeft, 5, 'a `:host()` rule under the media');
  assert.deepStrictEqual(againstWhole(el), []);
  await cleanup();

  // and one at the tree's edge under a media query: told nothing
  const edge = await renderScrolled(
    '<div id="host"><template shadowrootmode="open"><style>' +
      '@media (max-width:300px){:host{color:rgb(0,0,255)}}</style>' +
      '<p>x</p></template></div>',
    300,
    400,
  );
  const edgeNode = edge.el as unknown as {
    _cascade: Cascade;
    _source: { document: { children: unknown[] } };
  };
  assert.strictEqual(
    edgeNode._cascade.crossed(400, 250, edgeNode._source.document),
    null,
  );
});

test('a map is the same as another only with the same entries', () => {
  assert.ok(sameValue(new Map([['a', 1]]), new Map([['a', 1]])));
  assert.ok(!sameValue(new Map([['a', 1]]), new Map([['a', 2]])));
  assert.ok(!sameValue(new Map([['a', 1]]), new Map()));
  assert.ok(!sameValue(new Map(), {}));
});

test("a media feature's value may hold parentheses of its own", async () => {
  // MediaWiki writes its breakpoints `(max-width: calc(640px - 1px))`: the
  // value was read to the first `)`, found no feature, and the term was
  // passed over — every narrow-screen rule held at every width, and hid
  // Wikipedia's Read, Edit and View history tabs on a desktop
  assert.deepStrictEqual(
    parseMediaQuery('screen and (max-width:calc(640px - 1px))'),
    [{ max: 639 }],
  );
  assert.deepStrictEqual(
    parseMediaQuery(
      '(min-width: calc(40rem - 1px)) and (max-width: calc(1680px - 1px))',
    ),
    [{ min: 639, max: 1679 }],
  );
  const { node } = await render(
    '<style>@media screen and (max-width:calc(200px - 1px)){#a{display:none}}' +
      '@media screen and (min-width:calc(200px - 1px)){#b{display:none}}' +
      '</style><p id="a">wide</p><p id="b">narrow</p>',
  );
  const text = view(node).textContent();
  assert.ok(text.includes('wide'), `the wide rule holds: ${text}`);
  assert.ok(!text.includes('narrow'), `and the narrow one does not: ${text}`);
});

test("device-width is the screen's, which is the viewport where none is given", async () => {
  // The Web-exposed screen area may be the viewport's (CSSOM View 2.3),
  // and a page's is here. DuckDuckGo Lite keeps its phone sheet under
  // `(max-device-width: 700px)`; the feature went unread, the query held at
  // every width, and a desktop window drew the phone's 12px dropdowns,
  // measured too narrow for the caption the widget draws
  assert.deepStrictEqual(
    parseMediaQuery('only screen and (max-device-width: 700px)'),
    [{ maxDevice: 700 }],
  );
  assert.deepStrictEqual(parseMediaQuery('(min-device-width: 30em)'), [
    { minDevice: 480 },
  ]);
  assert.deepStrictEqual(parseMediaQuery('(device-width < 700px)'), [
    { maxDevice: 700 - 1 / 64 },
  ]);
  assert.deepStrictEqual(parseMediaQuery('(max-device-height: 500px)'), [
    { maxDeviceHeight: 500 },
  ]);
  assert.deepStrictEqual(parseMediaQuery('(device-height >= 30em)'), [
    { minDeviceHeight: 480 },
  ]);
  assert.deepStrictEqual(parseMediaQuery('(min-device-aspect-ratio: 2/1)'), [
    { minDeviceAspect: 2 },
  ]);
  // and its landscape one runs a term into the `and` after it: two terms,
  // the width's and the orientation's, which is the viewport's aspect
  assert.deepStrictEqual(
    parseMediaQuery(
      'only screen and (max-device-width: 701px)and (orientation: landscape)',
    ),
    [{ maxDevice: 701, minAspect: 1 + 2 ** -30 }],
  );
  // answered from the viewport where no screen is given, as a page's are,
  // and from the screen where one is, as a frame's are from the page's
  const holds = (
    query: string,
    screen: { width: number; height: number } | null,
  ) =>
    mediaMatches(
      [parseMediaQuery(query)],
      117,
      'light',
      76,
      1,
      false,
      false,
      screen,
    );
  const page = { width: 800, height: 600 };
  assert.strictEqual(holds('(device-width: 117px)', null), true);
  assert.strictEqual(holds('(device-width: 117px)', page), false);
  assert.strictEqual(holds('(device-width: 800px)', page), true);
  assert.strictEqual(
    holds('(width: 117px) and (device-height: 600px)', page),
    true,
  );
  assert.strictEqual(holds('(device-aspect-ratio: 4/3)', page), true);
  assert.strictEqual(holds('(max-device-width: 200px)', page), false);
  // and in the boolean context, as the viewport's aspect ratio is
  assert.strictEqual(holds('(device-aspect-ratio)', page), true);
  const source =
    '<style>#phone{display:none}' +
    '@media only screen and (max-device-width: 700px){' +
    '#phone{display:block}#desk{display:none}}</style>' +
    '<p id="desk">desk</p><p id="phone">phone</p>';
  const wide = view((await render(source, 800)).node).textContent();
  assert.strictEqual(wide.trim(), 'desk', 'a desktop window');
  const narrow = view((await render(source, 400)).node).textContent();
  assert.strictEqual(narrow.trim(), 'phone', 'a narrow one');
});

test('a size in a viewport unit is measured as the query is matched, and a size in the boolean context is not nought', () => {
  // a frame 100 by 10: `200vh + 5em` is its width, as `100vw` is; a number
  // made of them at parse time was nought
  const holds = (query: string, width = 100, height = 10) =>
    mediaMatches([parseMediaQuery(query)], width, 'light', height);
  assert.strictEqual(holds('(width: 100vw)'), true);
  assert.strictEqual(holds('(width: 100vw)', 300, 50), true);
  assert.strictEqual(holds('(width: 99vw)'), false);
  assert.strictEqual(holds('(width: calc(200vh + 5em))'), true);
  assert.strictEqual(holds('(width: calc((50vh * 5em) / 4px))'), true);
  assert.strictEqual(
    holds('(height: calc(50vw * 10vh / 0.3125em * 10px / 100vh))'),
    true,
  );
  assert.strictEqual(holds('(min-width: 50vh)'), true);
  assert.strictEqual(holds('(width > 100vw)'), false);
  assert.strictEqual(holds('(50vw < width <= 100vw)'), true);
  assert.strictEqual(holds('not (width: 100vw)'), false);
  assert.strictEqual(holds('(width: 100vw) and (height: 100vh)'), true);
  // the boolean context: a size of nought is false
  assert.strictEqual(holds('(height)'), true);
  assert.strictEqual(holds('(height)', 100, 0), false);
  assert.strictEqual(holds('not (height)', 100, 0), true);
  assert.strictEqual(holds('(width) and (height)', 100, 0), false);
});

test("a size in a container unit in a media query is the small viewport's, since a query has no container", () => {
  // CSS Conditional 5, 3.4: a frame 100 by 10, whose `100cqw` is its width
  // and `100cqh` its height; read at parse time they were nought
  const holds = (query: string, width = 100, height = 10) =>
    mediaMatches([parseMediaQuery(query)], width, 'light', height);
  assert.strictEqual(holds('(width: 100cqw)'), true);
  assert.strictEqual(holds('(width: 100cqi)', 300, 50), true);
  assert.strictEqual(holds('(width: 100cqmax)'), true);
  assert.strictEqual(holds('(height: 100cqh)'), true);
  assert.strictEqual(holds('(height: 100cqb)'), true);
  assert.strictEqual(holds('(height: 100cqmin)'), true);
  assert.strictEqual(holds('(width: 90cqw)'), false);
  assert.strictEqual(holds('(height: 90cqh)'), false);
  assert.strictEqual(holds('(width: calc(50cqw + 500cqh))'), true);
  assert.strictEqual(holds('(min-width: 120cqw)'), false);
});

test("a media query on the viewport's height is answered from it, and again as it moves", async () => {
  // Media Queries 4's `height` is the viewport's, as `width` is: a query
  // on it was a feature nothing read, so it held at every height, and the
  // Zen Garden's 216, which sets its heading's size in steps of the
  // window's height, took the tallest step's
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}#t{height:10px}' +
      '@media (min-height:400px){#t{height:40px}}' +
      '@media (height >= 600px){#t{height:60px}}' +
      '@media screen and (max-height:250px){#t{height:5px}}</style>' +
      '<div id="t"></div>',
    300,
  );
  const height = () => boxOf(el, 't').height;
  assert.strictEqual(height(), 10, 'at 300px, none of the queries hold');
  await resize(450);
  assert.strictEqual(height(), 40, 'min-height: 400px holds at 450');
  await resize(650);
  assert.strictEqual(height(), 60, 'and the range at 650');
  await resize(200);
  assert.strictEqual(height(), 5, 'and max-height: 250px at 200');
});

test('a media query whose size is no length does not parse, and holds nowhere', async () => {
  // Media Queries 4 (3.2): a query that does not parse is `not all`. The
  // hack `@media screen and (min-width:0\0)` kept a block of rules for
  // Internet Explorer 9 and 10, which no other browser reads; here the
  // query asked nothing and its rules applied, and the Zen Garden's 220 set
  // its banner heading at the width meant for Internet Explorer
  const { node, result } = await render(
    '<style>body{margin:0}#t{height:10px}' +
      '@media screen and (min-width:0\\0){#t{height:50px}}' +
      '@media (max-height:tall){#t{height:60px}}' +
      '@media (min-width:0){#u{height:20px}}</style>' +
      '<div id="t"></div><div id="u"></div>',
  );
  const el = view(node);
  assert.strictEqual(boxOf(el, 't').height, 10, 'neither hack applies');
  assert.strictEqual(boxOf(el, 'u').height, 20, 'a query that parses does');
  await result.unmount();
});

test('a media query on the resolution, the pointer or a feature nothing knows is answered as a desktop screen answers it', async () => {
  // Media Queries 4 makes a feature nothing knows false (3.2), and every
  // feature `<Html>` did not read held: the Zen Garden's 214 keeps its
  // high-DPI rules under `(min-resolution: 1.5dppx),
  // (min-device-pixel-ratio: 1.5)` and Firefox's and Opera's spellings
  // beside them, and at one dot to the pixel took the rules it keeps for
  // two. The resolution is the display scale's; a pointer is a mouse
  const source =
    '<style>body{margin:0}div{height:10px}' +
    '@media (min-resolution:1.5dppx),(-webkit-min-device-pixel-ratio:1.5)' +
    '{#r{height:20px}}' +
    '@media (min--moz-device-pixel-ratio:1.5),(min-device-pixel-ratio:1.5),' +
    '(unknown-feature:1){#u{height:30px}}' +
    '@media (hover:hover) and (pointer:fine) and (color){#p{height:40px}}' +
    '</style><div id="r"></div><div id="u"></div><div id="p"></div>';
  const cases: [string, (s: string) => Promise<{ node: DrawnNode }>, number][] =
    [
      ['1x', (s) => render(s), 1],
      ['2x', (s) => render2x(s), 2],
    ];
  for (const [name, draw, scale] of cases) {
    const { node } = await draw(source);
    const el = view(node);
    const css = (id: string) => boxOf(el, id).height / scale;
    assert.strictEqual(
      css('r'),
      scale >= 1.5 ? 20 : 10,
      `${name}: the high-DPI rule holds at 2x and not at 1x`,
    );
    assert.strictEqual(css('u'), 10, `${name}: features nothing knows fail`);
    assert.strictEqual(css('p'), 40, `${name}: a mouse hovers and is fine`);
  }

  // and the orientation is the viewport's, as it moves
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}#o{height:10px}' +
      '@media (orientation:portrait){#o{height:20px}}</style>' +
      '<div id="o"></div>',
    300,
  );
  assert.strictEqual(boxOf(el, 'o').height, 10, '400 by 300 is landscape');
  await resize(500);
  assert.strictEqual(boxOf(el, 'o').height, 20, '400 by 500 is portrait');
  await resize(500, 800);
  assert.strictEqual(
    boxOf(el, 'o').height,
    10,
    'and 800 by 500 landscape again, a change of width alone',
  );
});

test("prefers-reduced-motion is answered from the desktop's setting, as a browser answers it under each", () => {
  // It answered neither value while nothing here moved, so a page that
  // keeps its animations under `no-preference` lost them, and one that
  // writes the reduced branch as `not (… no-preference)` took it; then it
  // answered `no-preference` whatever the desktop said. Each row is where
  // Chromium 151, Firefox 153 and WebKit 26.5 hold the query, by
  // `matchMedia`, at 500px and at 1000px — with no preference, then with
  // Playwright's `reducedMotion: 'reduce'` — and all three agree on every
  // one. The opposite of one preference is the other, as the opposite of
  // a scheme is the other scheme.
  const rows: [string, string, string][] = [
    ['(prefers-reduced-motion: no-preference)', '11', '..'],
    ['(PREFERS-REDUCED-MOTION: No-Preference)', '11', '..'],
    ['screen and (prefers-reduced-motion: no-preference)', '11', '..'],
    ['(prefers-reduced-motion: reduce)', '..', '11'],
    // the boolean context: anything but `no-preference`
    ['(prefers-reduced-motion)', '..', '11'],
    ['not (prefers-reduced-motion: no-preference)', '..', '11'],
    ['not (prefers-reduced-motion: reduce)', '11', '..'],
    ['not (prefers-reduced-motion)', '11', '..'],
    ['not all and (prefers-reduced-motion: reduce)', '11', '..'],
    ['not all and (prefers-reduced-motion)', '11', '..'],
    ['(prefers-reduced-motion: reduce) or (min-width: 600px)', '.1', '11'],
    [
      '(prefers-reduced-motion: no-preference) or (min-width: 600px)',
      '11',
      '.1',
    ],
    ['(prefers-reduced-motion: reduce) and (min-width: 600px)', '..', '.1'],
    [
      'not ((prefers-reduced-motion: reduce) and (min-width: 600px))',
      '11',
      '1.',
    ],
    ['not ((prefers-reduced-motion) or (max-width: 600px))', '.1', '..'],
    // both at once holds nowhere
    [
      '(prefers-reduced-motion: reduce) and (prefers-reduced-motion: no-preference)',
      '..',
      '..',
    ],
    // a value it does not take is neither true nor false, and it is no
    // range feature
    ['(prefers-reduced-motion: bogus)', '..', '..'],
    ['not (prefers-reduced-motion: bogus)', '..', '..'],
    ['(min-prefers-reduced-motion: reduce)', '..', '..'],
  ];
  for (const [query, still, reduced] of rows) {
    const media = [parseMediaQuery(query)];
    const at = (reducedMotion: boolean) =>
      [500, 1000]
        .map((w) =>
          mediaMatches(media, w, 'light', 600, 1, reducedMotion) ? '1' : '.',
        )
        .join('');
    assert.strictEqual(at(false), still, `${query}, no preference`);
    assert.strictEqual(at(true), reduced, `${query}, reduce`);
  }
  // asked nothing about it, the answer is no preference
  assert.ok(
    mediaMatches(
      [parseMediaQuery('(prefers-reduced-motion: no-preference)')],
      800,
    ),
  );
});

test('a page animated under (prefers-reduced-motion: no-preference) runs its animations, and holds them at rest under animate={false}', async (t) => {
  // joshwcomeau.com writes its animations so, and hides under the same
  // query what it shows under `reduce`. `animate={false}` holds the page's
  // animations at rest and asks for no less motion: the reduced branch is
  // another page, and Chrome, which the Zen Garden bench holds still with
  // every animation at no length, draws this one. With no `reducedMotion`, the
  // desktop's setting answers, which the harness pins at no preference.
  const source =
    '<style>body{margin:0}div{height:10px}' +
    '@keyframes grow{to{height:30px}}' +
    '@media (prefers-reduced-motion:no-preference)' +
    '{#a{animation:grow 160ms linear forwards}}' +
    '@media (prefers-reduced-motion:reduce){#b{height:20px}}' +
    '@media not (prefers-reduced-motion:no-preference){#c{height:20px}}' +
    '@media (prefers-reduced-motion){#d{height:20px}}' +
    '</style><div id="a"></div><div id="b"></div><div id="c"></div>' +
    '<div id="d"></div>';
  const heights = (el: ReturnType<typeof view>) =>
    ['a', 'b', 'c', 'd'].map((id) => boxOf(el, id).height);

  const clock = holdClock(t, animationClock);
  const first = await render(source);
  const running = view(first.node);
  assert.deepStrictEqual(heights(running), [10, 10, 10, 10], 'as it starts');
  assert.ok(clock.pending, 'the animation asks for its frames');
  for (let i = 0; i < 5; i++) await clock.frame();
  await act();
  assert.strictEqual(boxOf(running, 'a').height, 20, 'halfway through');
  await clock.finish();
  await act();
  assert.deepStrictEqual(heights(running), [30, 10, 10, 10], 'at its end');
  await first.result.unmount();

  const still = view((await render(source, 400, { animate: false })).node);
  assert.deepStrictEqual(
    heights(still),
    [30, 10, 10, 10],
    'at rest it holds the frame it ends on, and no reduced branch is taken',
  );
});

test('a document restyles when the desktop asks for less motion, and again when it stops, over the sheets it parsed', async (t) => {
  // The setting is the desktop's (`useSystemAppearance().reducedMotion`),
  // which the harness pins at no preference and offers a test no way to
  // change, so the change comes in through the prop that overrides it:
  // the same path to the element, from the same render.
  const source =
    '<style>body{margin:0}div{height:10px}' +
    '@keyframes grow{to{height:30px}}' +
    '@media (prefers-reduced-motion:no-preference)' +
    '{#a{animation:grow 160ms linear forwards}}' +
    '@media (prefers-reduced-motion:reduce){#b{height:20px}}' +
    '@media not (prefers-reduced-motion:no-preference){#c{height:20px}}' +
    '@media (prefers-reduced-motion){#d{height:20px}}' +
    // a shadow tree's part, which the page's rules reach from outside
    '@media (prefers-reduced-motion:reduce){x-card::part(e){height:20px}}' +
    '</style><div id="a"></div><div id="b"></div><div id="c"></div>' +
    '<div id="d"></div><x-card><template shadowrootmode="open">' +
    '<div id="e" part="e"></div></template></x-card>';
  const doc = (props: Record<string, unknown>) =>
    h(
      'box',
      { style: { width: 400, flexDirection: 'column' } },
      h(Html, { source, partial: false, 'data-testname': 'doc', ...props }),
    );
  const el = () => view(screen.getByTestName('doc') as DrawnNode);
  const heights = () =>
    ['a', 'b', 'c', 'd', 'e'].map((id) => boxOf(el(), id).height);
  const cascadeOf = () => (el() as unknown as { _cascade: unknown })._cascade;

  const clock = holdClock(t, animationClock);
  const { result } = await render(source, 400, { reducedMotion: true });
  assert.deepStrictEqual(heights(), [10, 20, 20, 20, 20], 'the reduced branch');
  assert.ok(!clock.pending, 'and nothing animates in it');
  const parsed = cascadeOf();

  await result.rerender(doc({ reducedMotion: false }));
  await act();
  assert.deepStrictEqual(heights(), [10, 10, 10, 10, 0], 'the page that moves');
  assert.ok(clock.pending, 'its animation asks for its frames');
  assert.strictEqual(cascadeOf(), parsed, 'a restyle, not a parse');
  await clock.finish();
  await act();
  assert.deepStrictEqual(heights(), [30, 10, 10, 10, 0], 'and runs to its end');

  // and back, live, as a browser follows the setting: the animation, and
  // the frame it filled forwards with, go with the branch they were in
  await result.rerender(doc({ reducedMotion: true }));
  await act();
  assert.deepStrictEqual(heights(), [10, 20, 20, 20, 20], 'reduced again');
  assert.ok(!clock.pending, 'with nothing left asking for a frame');
  assert.strictEqual(cascadeOf(), parsed, 'over the same sheets');

  // `animate={false}` is no answer to it either way: held at rest, the
  // page is the one the setting picks
  await result.rerender(doc({ reducedMotion: true, animate: false }));
  await act();
  assert.deepStrictEqual(heights(), [10, 20, 20, 20, 20], 'reduced, held');
  await result.rerender(doc({ reducedMotion: false, animate: false }));
  await act();
  assert.deepStrictEqual(heights(), [30, 10, 10, 10, 0], 'moving, held');
});

test("a <picture>'s source under prefers-reduced-motion is chosen again when the setting changes", async () => {
  // A still frame in place of an animated image is what the feature is
  // most often written for in markup: the source the setting picks is
  // asked for, at the first choice and at a change.
  const source =
    '<picture>' +
    '<source media="(prefers-reduced-motion: reduce)" srcset="still.png">' +
    '<img id="a" src="moving.gif"></picture>';
  const asked: string[] = [];
  const onResource = (r: { url: string; kind: string }) => {
    if (r.kind === 'image') asked.push(r.url);
    return null;
  };
  const doc = (reducedMotion: boolean) =>
    h(
      'box',
      { style: { width: 400, flexDirection: 'column' } },
      h(Html, {
        source,
        partial: false,
        reducedMotion,
        onResource,
        'data-testname': 'doc',
      }),
    );
  const { result } = await render(source, 400, {
    reducedMotion: false,
    onResource,
  });
  await act();
  assert.deepStrictEqual(asked, ['moving.gif'], 'with no preference');
  await result.rerender(doc(true));
  await act();
  assert.deepStrictEqual(asked, ['moving.gif', 'still.png'], 'under reduce');
});

test('an @property under a media query registers only where the query holds, and again as the viewport moves it', async () => {
  // CSS Properties and Values 1, 3; WPT's at-property-media-query: read
  // whatever the query said, the last rule of a name registered it
  const { el, resize } = await renderScrolled(
    '<style>body{margin:0}' +
      '@property --h { syntax: "<length>"; inherits: false; initial-value: 10px }' +
      '@media (min-height: 400px) {' +
      ' @property --h { syntax: "<length>"; inherits: false; initial-value: 40px } }' +
      '#t { height: var(--h) }</style><div id="t"></div>',
    300,
  );
  const height = () => boxOf(el, 't').height;
  assert.strictEqual(height(), 10, 'at 300px the query does not hold');
  await resize(450);
  assert.strictEqual(height(), 40, 'at 450 it does');
  await resize(300);
  assert.strictEqual(height(), 10, 'and at 300 again it does not');
});
