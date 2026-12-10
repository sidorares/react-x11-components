// A registered custom property whose value reads the font, read by the
// font: a cycle (CSS Properties and Values 1, 2.5). The declaration is
// invalid at computed-value time, and every custom property on the way to
// the unit is too, a registered one coming to its initial value and an
// unregistered one to the guaranteed-invalid value. WPT's unit-cycles,
// var-reference-unit-cycles and typed_arithmetic_cycle hold it.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test('a registered property in a unit of the font, read by the font, is a cycle', async () => {
  const page = await scriptedPage(
    '<style>@property --x { syntax: "<length>"; inherits: false;' +
      ' initial-value: 3px }' +
      '@property --lh { syntax: "<length>"; inherits: false;' +
      ' initial-value: 0px }' +
      ':root { font-size: 16px } #p { font-size: 20px; line-height: 30px }' +
      '#a { --x: 2em; font-size: var(--x) }' +
      '#b { --x: 3em; --y: var(--x); font-size: var(--y);' +
      ' --zx: var(--x, 5px); --zy: var(--y, 5px) }' +
      '#c { --lh: 2lh; line-height: var(--lh) }' +
      '#d { --x: 2rem; font-size: var(--x) }' +
      '#e { --u: 2em; font-size: var(--u) }</style>' +
      '<div id="p"><div id="a"></div><div id="b"></div><div id="c"></div>' +
      '<div id="d"></div><div id="e"></div></div>' +
      '<script>function s(id, name) { return getComputedStyle(' +
      'document.getElementById(id)).getPropertyValue(name).trim(); }' +
      'console.log("cycles " + [s("a", "font-size"), s("a", "--x"),' +
      ' s("b", "font-size"), s("b", "--zx"), s("b", "--zy"),' +
      ' s("c", "line-height"), s("c", "--lh"),' +
      ' s("d", "font-size"), s("e", "font-size")].join(" "));</script>',
  );
  // the font inherited and the property its initial value; through an
  // unregistered one, which falls back; the line the same; and a `rem`
  // off the root, or an unregistered `em`, no cycle
  assert.equal(
    await page.until('cycles'),
    '20px 3px 20px 3px 5px 30px 0px 32px 40px',
  );
});

test('a cycle with the font is what the declaration reads, through an attribute and not an unused fallback', async () => {
  const page = await scriptedPage(
    '<style>@property --len { syntax: "<length>"; inherits: false;' +
      ' initial-value: 4px }' +
      ':root { font-size: 16px } #p { font-size: 20px }' +
      '#a { --len: 3em; font-size: attr(data-a type(*)) }' +
      '#b { --len: 3em; font-size: attr(data-b type(<length>), var(--len)) }' +
      '#c { --len: 3em; font-size: attr(data-missing type(*), var(--len)) }' +
      '</style>' +
      '<div id="p"><div id="a" data-a="var(--len)"></div>' +
      '<div id="b" data-b="5px"></div><div id="c"></div></div>' +
      '<script>function s(id) { return getComputedStyle(' +
      'document.getElementById(id)).fontSize; }' +
      'console.log("reads " + [s("a"), s("b"), s("c")].join(" "));</script>',
  );
  // the attribute's `var()` is read, and is a cycle; a fallback that is
  // not taken reads nothing; one that is taken is a cycle again
  assert.equal(await page.until('reads'), '20px 5px 20px');
});
