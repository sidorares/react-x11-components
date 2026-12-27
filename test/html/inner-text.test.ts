// <Html scripts>' `innerText` and `outerText` (HTML 3.2.7): what an element
// draws as text, with a line break around a block, a blank line around a
// paragraph, a tab between a row's cells and nothing of what is hidden
// (`src/html/inner-text.ts`), and the setters' line breaks as `<br>`s.
// WPT's `html/dom/elements/the-innertext-and-outertext-properties/` holds
// all of it; each case here is one the first cut got wrong.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** The `innerText` of each piece of markup, put in a container one at a
 *  time, as WPT's getter test does. */
async function innerTexts(cases: string[]): Promise<string[]> {
  const page = await scriptedPage(
    `<div id="c"></div><script>
      var c = document.getElementById('c');
      var out = ${JSON.stringify(cases)}.map(function (html) {
        c.innerHTML = html;
        var t = document.getElementById('t') || c.firstElementChild;
        return t.innerText;
      });
      console.log('out ' + JSON.stringify(out));
    </script>`,
  );
  const out = JSON.parse(await page.until('out')) as string[];
  page.result.unmount();
  return out;
}

test('innerText collapses white space as it is drawn and breaks lines around blocks', async () => {
  const out = await innerTexts([
    '<div> abc  def </div>',
    '<div>abc<div>123</div>def</div>',
    '<div>abc<p>123</p>def</div>',
    '<div>abc <br> def</div>',
    '<div><span>abc </span> def</div>',
    '<div style="text-transform:uppercase">abc</div>',
  ]);
  assert.deepEqual(out, [
    'abc def',
    'abc\n123\ndef',
    'abc\n\n123\n\ndef',
    'abc\ndef',
    'abc def',
    'ABC',
  ]);
});

test('innerText keeps each segment break pre-line keeps, one a text node ends with among them', async () => {
  // WPT's innertext-whitespace-pre-line: a node that ends in a line feed
  // and spaces, before a comment, keeps its line feed
  const out = await innerTexts([
    '<div style="white-space:pre-line">two\n   <!-- c -->\n three</div>',
    '<div style="white-space:pre-line">abc <br>def</div>',
  ]);
  assert.deepEqual(out, ['two\n\nthree', 'abc\ndef']);
});

test('innerText reads no character for a collapsed space a line may break at after nowrap text', async () => {
  // the space after a `nowrap` element's own collapses, and a line may
  // break where it was (CSS Text 3, 4.1.1): the space of no advance the
  // drawn text holds for it is no text of the page's
  const out = await innerTexts([
    '<div id="t"><span style="white-space:nowrap">12345 </span> 67890</div>',
    '<div id="t"><span style="white-space:nowrap">a </span> <span style="white-space:nowrap">b </span> c</div>',
  ]);
  assert.deepEqual(out, ['12345 67890', 'a b c']);
});

test('innerText leaves out what is hidden or not rendered', async () => {
  const out = await innerTexts([
    '<div>123<span style="display:none">abc</span></div>',
    '<div>123<span style="visibility:hidden">abc</span></div>',
    '<div style="visibility:hidden">123<span style="visibility:visible">abc</span></div>',
    '<div><textarea>abc</textarea></div>',
    '<div><details><summary>abc</summary>123</details></div>',
  ]);
  assert.deepEqual(out, ['123', '123', 'abc', '', 'abc']);
});

test("innerText of an element in a frame's document is what the frame's view draws of it", async () => {
  // a frame's document with no realm of its own is the page realm's, and
  // its elements read their text content where the page's view was asked
  // (WPT's shadow-dom/declarative/declarative-shadow-dom-write-to-iframe)
  const page = await scriptedPage(
    '<iframe srcdoc="<div>\n  <p>one</p>\n  <p>two</p>\n</div>' +
      '<section>\n <template shadowrootmode=open><slot></slot></template>\n <b>slotted</b>\n</section>"></iframe>' +
      '<script>onload = () => {' +
      '  const doc = document.querySelector("iframe").contentDocument;' +
      '  console.log("text " + JSON.stringify([doc.querySelector("div").innerText, doc.querySelector("section").innerText]));' +
      '};</script>',
  );
  assert.deepEqual(JSON.parse(await page.until('text')), [
    'one\n\ntwo',
    'slotted',
  ]);
  page.result.unmount();
});

test("innerText keeps an inline-block's edges its own and the spaces beside it", async () => {
  // its own trailing space goes with its line; the ones either side of it
  // stay, as an atom's do
  const out = await innerTexts([
    '<div>abc <span style="display:inline-block">def </span> ghi</div>',
    '<div>abc <span style="display:inline-block"></span> def</div>',
    '<div>abc <input> def</div>',
  ]);
  assert.deepEqual(out, ['abc def ghi', 'abc  def', 'abc  def']);
});

test("innerText separates a table's cells with tabs and its rows with line feeds", async () => {
  const out = await innerTexts([
    '<div><table><tr><td>a<td>b<tr><td>c<td>d</table></div>',
    '<div><select><option>one<option>two</select></div>',
  ]);
  assert.deepEqual(out, ['a\tb\nc\td', 'one\ntwo']);
});

test("a formula's text is in innerText, and in a selection as it is drawn", async () => {
  // as Chrome has it, a line for each of its boxes, and an <mi>'s one letter
  // in italic (WPT's mathvariant-auto-selection): it was left out whole
  const out = await innerTexts([
    '<p>x <math><mi>a</mi><mo>+</mo><mfrac><mi>b</mi><mn>2</mn></mfrac></math> y</p>',
    '<div><math><mrow>stray<mi> sin  x </mi></mrow><mtext>two words</mtext></math>end</div>',
    '<div><math><semantics><mi>a</mi><annotation>a</annotation></semantics></math></div>',
  ]);
  assert.deepEqual(out, [
    'x \n\u{1d44e}\n+\n\u{1d44f}\n2\n y',
    'sin x\ntwo words\nend',
    '\u{1d44e}',
  ]);
  const page = await scriptedPage(
    `<math><mi id="m">A</mi></math><script>
      var m = document.getElementById('m');
      getSelection().setBaseAndExtent(m.firstChild, 0, m.firstChild, 1);
      console.log('selected ' + getSelection());
    </script>`,
  );
  assert.equal(await page.until('selected'), '\u{1d434}');
  page.result.unmount();
});

test('a selection beside a table has none of its tabs and line feeds', async () => {
  // Chrome's answers. Every cell's tab and every row's line feed was in a
  // selection wherever it was: a paragraph before the table read "before"
  // and four of them
  const page = await scriptedPage(
    `<p id="a">before</p><table><tr><td id="c1">one<td id="c2">two<tr><td id="c3">three<td>four</table><p id="z">after</p><script>
      var text = function (id) { return document.getElementById(id).firstChild; };
      var out = [['a', 0, 'a', 6], ['z', 0, 'z', 5], ['c1', 0, 'c1', 3],
        ['c1', 1, 'c2', 2], ['c2', 1, 'c3', 2]].map(function (r) {
        getSelection().setBaseAndExtent(text(r[0]), r[1], text(r[2]), r[3]);
        return String(getSelection());
      });
      console.log('selected ' + JSON.stringify(out));
    </script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('selected')), [
    'before',
    'after',
    'one',
    'ne\ttw',
    'wo\nth',
  ]);
  page.result.unmount();
});

test('innerText and outerText set line breaks as <br>s', async () => {
  const page = await scriptedPage(
    `<div id="a"></div><p>x<span id="b">y</span>z</p><script>
      var a = document.getElementById('a');
      a.innerText = 'one\\r\\ntwo\\nthree\\r';
      var b = document.getElementById('b');
      var p = b.parentNode;
      b.outerText = 'Y';
      console.log('out ' + JSON.stringify([a.innerHTML, p.childNodes.length, p.textContent]));
    </script>`,
  );
  // the text either side of what outerText replaced takes it in
  assert.deepEqual(JSON.parse(await page.until('out')), [
    'one<br>two<br>three<br>',
    1,
    'xYz',
  ]);
  page.result.unmount();
});
