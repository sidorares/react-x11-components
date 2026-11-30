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
      ['offset-rotate', '5turn auto', 'auto 5turn'],
      // a bare zero is no angle here, and one mode is all it takes
      ['offset-rotate', '0', null],
      ['offset-rotate', 'auto reverse', null],
      // a math function is one part, spaces and all
      ['offset-anchor', 'calc(20% + 10px) center', 'calc(20% + 10px) center'],
      ['offset-position', 'right 10% bottom 20em', 'right 10% bottom 20em'],
      // three values are no `<position>` (CSS Values 4, 9.4)
      ['offset-position', 'left 10% top', null],
      ['offset-anchor', 'top left', 'top left'],
      ['offset-anchor', 'left left', null],
      // a ray's arguments in order, its default size left out
      [
        'offset-path',
        'ray(at 10px 10px 0deg contain)',
        'ray(0deg contain at 10px 10px)',
      ],
      ['offset-path', 'ray(0rad closest-side)', 'ray(0rad)'],
      ['offset-path', 'ray(closest-side)', null],
      ['offset-path', 'fill-box ellipse(50% 60%)', 'ellipse(50% 60%) fill-box'],
      ['offset-path', 'inset(10% 20%) border-box', 'inset(10% 20%)'],
      ['offset-path', 'path("M 20 30 A 60 70 80")', null],
      ['page', 'default', null],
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

test('the offset properties compute to their lengths and percentages, and their angle in degrees', async () => {
  // WPT's css/motion/parsing/offset-*-computed: a position's keywords are
  // percentages, an edge's offset from the far side 100% less it, an `em`
  // a length, and `reverse` half a turn after `auto`
  const page = await scriptedPage(
    `<div id="a" style="font-size: 40px"></div><script>
    var a = document.getElementById('a');
    var read = function (name, value) {
      a.style.setProperty(name, value);
      return getComputedStyle(a).getPropertyValue(name);
    };
    console.log('out ' + JSON.stringify([
      read('offset-position', 'left bottom'),
      read('offset-position', 'right 10% bottom 5em'),
      read('offset-position', 'top 10px right -20%'),
      read('offset-position', 'calc(5em + 20%) center'),
      read('offset-anchor', 'right 4em'),
      read('offset-anchor', 'auto'),
      read('offset-distance', 'calc(10px - 0.5em)'),
      read('offset-distance', 'calc(40% - 30px)'),
      read('offset-rotate', 'reverse'),
      read('offset-rotate', 'reverse -50grad'),
      read('offset-rotate', 'calc(90deg - 0.5turn - 300grad + 0rad)'),
      read('offset-rotate', 'auto'),
      read('offset-path', 'ray(0.25turn at center top)'),
    ]));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    '0% 100%',
    '90% calc(100% - 200px)',
    '120% 10px',
    'calc(20% + 200px) 50%',
    '100% 160px',
    'auto',
    '-10px',
    'calc(40% - 30px)',
    'auto 180deg',
    'auto 135deg',
    '-360deg',
    'auto',
    'ray(90deg at 50% 0%)',
  ]);
});
