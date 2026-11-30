// The properties a style holds and reads back that nothing here lays out or
// paints by yet (`src/html/css/passive-properties.ts`): `el.style` takes
// each only as its grammar does, an inherited one passes to the children,
// and `getComputedStyle` and Typed OM read them. WPT's
// `css-typed-om/the-stylepropertymap/properties/` holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { specifiedValue } from '../../src/html/css/specified.js';
import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

nodeTest(
  'each passive property takes its grammar, in its canonical form',
  () => {
    const cases: [string, string, string | null][] = [
      ['resize', 'Both', 'both'],
      ['resize', 'up', null],
      ['text-underline-position', 'right under', 'under right'],
      ['scrollbar-gutter', 'both-edges stable', 'stable both-edges'],
      [
        'white-space-trim',
        'discard-inner discard-before',
        'discard-before discard-inner',
      ],
      ['background-blend-mode', 'multiply, SCREEN', 'multiply, screen'],
      ['background-blend-mode', 'multiply, up', null],
      ['column-height', '-1px', null],
      ['offset-rotate', 'reverse 30deg', 'reverse 30deg'],
      ['page', 'default', null],
      ['hyphenate-limit-chars', 'auto auto auto', 'auto'],
      ['hyphenate-limit-chars', '5 2 2', '5 2'],
      ['hyphenate-limit-chars', 'auto auto 2', 'auto auto 2'],
      ['hyphenate-limit-chars', '5 2 calc(3.1)', '5 2 3'],
      ['hyphenate-limit-chars', '1 2 1.2', null],
      ['hyphenate-limit-chars', '1 2 3 4', null],
      ['hyphenate-limit-lines', 'NO-LIMIT', 'no-limit'],
      ['hyphenate-limit-lines', '-1', null],
      ['text-spacing-trim', 'trim-start', 'trim-start'],
      ['text-spacing-trim', 'allow-end space-first', null],
      ['text-fit', 'grow per-line 132%', 'grow per-line 132%'],
      ['text-fit', 'grow 150% consistent', null],
      ['text-emphasis-style', 'filled dot', 'dot'],
      ['text-emphasis-style', 'filled', 'filled'],
      ['text-emphasis-style', 'open', 'open'],
      ['text-emphasis-position', 'right under', 'under'],
      ['text-emphasis-position', 'left over', 'over left'],
      ['word-break', 'manual', 'manual'],
      ['word-break', 'normal keep-all', null],
      ['text-align', 'Justify-All', 'justify-all'],
      ['text-align', 'auto', null],
      ['text-wrap', 'balance nowrap', 'nowrap balance'],
      ['text-wrap', 'auto wrap', 'wrap'],
      ['text-wrap', 'wrap wrap', null],
      [
        'text-decoration',
        'double overline underline',
        'underline overline double',
      ],
      [
        'text-decoration',
        'overline green from-font',
        'overline from-font green',
      ],
      ['text-decoration', 'solid currentcolor auto', 'none'],
      ['text-decoration', 'overline blue underline', null],
      ['text-decoration', 'red line-through green', null],
    ];
    for (const [name, value, expected] of cases) {
      assert.equal(specifiedValue(name, value), expected, `${name}: ${value}`);
    }
  },
);

test('a passive property computes as it was set, an inherited one in the children, and reads at its initial value otherwise', async () => {
  const page = await scriptedPage(
    `<div id="a" style="hyphens: auto; resize: both"><p id="b"></p></div><script>
    var a = document.getElementById('a'), b = document.getElementById('b');
    console.log('out ' + JSON.stringify([
      getComputedStyle(a).hyphens, getComputedStyle(b).hyphens,
      getComputedStyle(a).resize, getComputedStyle(b).resize,
      getComputedStyle(b).scrollBehavior,
      b.computedStyleMap().get('hyphens').toString(),
      (b.style.resize = 'nonsense', b.style.resize),
    ]));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, ['auto', 'auto', 'both', 'none', 'auto', 'auto', '']);
});

test("css-text's properties compute as their grammars and their writing modes say", async () => {
  const page = await scriptedPage(
    `<div id="a" style="text-emphasis: open; line-break: anywhere; text-wrap: nowrap stable"></div>
    <div id="b" style="writing-mode: vertical-lr; text-emphasis-style: filled; text-emphasis-color: red"></div>
    <script>
    var a = getComputedStyle(document.getElementById('a'));
    var b = getComputedStyle(document.getElementById('b'));
    console.log('out ' + JSON.stringify([
      a.textEmphasisStyle, a.lineBreak, a.textWrapMode, a.textWrapStyle,
      a.textWrap, b.textEmphasisStyle, b.textEmphasis,
    ]));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'open circle',
    'anywhere',
    'nowrap',
    'stable',
    'nowrap stable',
    'sesame',
    'sesame rgb(255, 0, 0)',
  ]);
});
