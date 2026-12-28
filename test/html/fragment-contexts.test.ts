// What `innerHTML` makes of markup by the element it is set on (HTML 13.4,
// "parsing HTML fragments"): the tokenizer state its context starts it in,
// and the language its content is in.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What an expression of the page's comes to, through JSON. */
async function inPage(code: string): Promise<unknown> {
  const page = await scriptedPage(
    `<script>console.log("out " + JSON.stringify((function () {${code}})()));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

test('an end tag of its own ends no title, textarea or raw text element innerHTML is set on, and a NULL in one is U+FFFD', async () => {
  // WPT's tokenizer-modes-001, and html5lib's plain-text-unsafe
  const names = ['title', 'textarea', 'style', 'script', 'xmp', 'plaintext'];
  assert.deepEqual(
    await inPage(
      `return ${JSON.stringify(names)}.map(function (n) {` +
        '  var e = document.createElement(n);' +
        '  e.innerHTML = "a\\0&lt;<\\/" + n + "><b>"; return e.textContent; });',
    ),
    names.map(
      (n) =>
        `a\ufffd${n === 'title' || n === 'textarea' ? '<' : '&lt;'}</${n}><b>`,
    ),
  );
});

test("an integration point holds HTML whatever prefix its name has, and a CDATA section's NULL is U+FFFD", async () => {
  // html5lib's foreign-fragment and plain-text-unsafe
  assert.deepEqual(
    await inPage(
      'var M = "http://www.w3.org/1998/Math/MathML", S = "http://www.w3.org/2000/svg";' +
        'return [[M, "math:mi"], [M, "math:mrow"], [S, "svg:desc"], [S, "svg:g"]].map(function (c) {' +
        '  var e = document.createElementNS(c[0], c[1]); e.innerHTML = "<figure></figure>";' +
        '  return e.firstChild.namespaceURI.split("/").pop(); }).concat((function () {' +
        '  var d = document.createElement("div"); d.innerHTML = "<svg><![CDATA[a\\0b]]></svg>";' +
        '  return d.textContent; })());',
    ),
    ['xhtml', 'MathML', 'xhtml', 'svg', 'a\ufffdb'],
  );
});

test('a dataset sets the attribute in no namespace, beside one of its name in another', async () => {
  // WPT's custom-attrs
  assert.deepEqual(
    await inPage(
      'var d = document.createElement("div"); d.setAttributeNS("foo", "data-a-b", "1");' +
        'd.dataset.aB = "2"; d.dataset.aB = "3"; d.dataset["c:d"] = "4";' +
        'return Array.from(d.attributes, function (a) { return [a.name, a.value, a.namespaceURI]; });',
    ),
    [
      ['data-a-b', '1', 'foo'],
      ['data-a-b', '3', null],
      ['data-c:d', '4', null],
    ],
  );
});
