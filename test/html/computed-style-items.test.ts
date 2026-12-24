// A computed style a page enumerates lists the element's custom properties
// after its longhands (CSSOM 6.7.2): each that has a value, its own and what
// it inherits, a registered one's initial value among them, and none that is
// guaranteed-invalid. WPT's get-computed-style-enumeration holds it.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test("a computed style's items are its longhands and then its custom properties that have a value", async () => {
  const page = await scriptedPage(
    '<style>@property --reg { syntax: "<length>"; inherits: false; initial-value: 4px; }' +
      '@property --none { syntax: "*"; inherits: false; }' +
      '#p { --up: a; --none: b; } #c { --own: c; }</style>' +
      '<div id="p"><div id="c"></div></div>' +
      '<script>var s = getComputedStyle(document.getElementById("c"));' +
      'var items = Array.from(s);' +
      'var custom = items.filter(function (n) { return n.startsWith("--"); });' +
      'console.log("custom " + custom.map(function (n) {' +
      ' return n + "=" + s.getPropertyValue(n); }).join(" "));' +
      'console.log("first " + (items.indexOf(custom[0]) > items.indexOf("display")));' +
      '</script>',
  );
  // a non-inherited one with no initial value is none on the child
  assert.equal(await page.until('custom'), '--own=c --reg=4px --up=a');
  assert.equal(await page.until('first'), 'true');
});

test("a computed style's items are in lexicographic order, every prefixed name after the rest", async () => {
  // as all three engines list them (WPT's
  // css/cssom/getComputedStyle-property-order): they were in the order the
  // host's record had them in
  const page = await scriptedPage(
    '<div id="d" style="--z: 1; --a: 2"></div>' +
      '<script>var items = Array.from(getComputedStyle(document.getElementById("d")));' +
      'var plain = items.filter(function (n) { return n[0] !== "-"; });' +
      'var prefixed = items.filter(function (n) { return n[0] === "-"; });' +
      'var sorted = function (l) { return l.every(function (n, i) { return !i || l[i - 1] < n; }); };' +
      'console.log("order " + [sorted(plain), sorted(prefixed),' +
      ' items.indexOf(prefixed[0]) === plain.length, prefixed.indexOf("--a") < prefixed.indexOf("--z")].join(" "));' +
      '</script>',
  );
  assert.equal(await page.until('order'), 'true true true true');
});

test('a computed style lists font-width, and reads font-stretch, its legacy name, as no item', async () => {
  // CSS Fonts 4, 3.3: `font-stretch` is an alias of `font-width`, which a
  // computed style holds (WPT's css-fonts/parsing/font-stretch-alias)
  const page = await scriptedPage(
    '<div id="d" style="font-stretch: ultra-condensed"></div>' +
      '<script>var s = getComputedStyle(document.getElementById("d"));' +
      'var items = Array.from(s);' +
      'console.log("read " + [items.indexOf("font-width") >= 0,' +
      ' items.indexOf("font-stretch") >= 0, s.fontStretch,' +
      ' s.getPropertyValue("font-stretch"), s.fontWidth].join(" "));' +
      '</script>',
  );
  assert.equal(await page.until('read'), 'true false 50% 50% 50%');
});
