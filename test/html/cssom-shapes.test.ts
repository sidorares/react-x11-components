// What a page's script reads of CSSOM, CSSOM View and Geometry Interfaces
// where the answer is a shape: a rule's text, a computed `clamp()`, a
// pseudo-element's style, a scroller's extent in a vertical writing mode,
// and what an interface's members check. WPT's `css/cssom`, `css/cssom-view`
// and `css/geometry` hold the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What each expression comes to in a page of `body`, as a string, or the
 *  name of what it threw. */
async function inPage(body: string, expressions: string[]): Promise<string[]> {
  const page = await scriptedPage(
    `<!DOCTYPE html><body>${body}<script>onload = () => console.log("out " + JSON.stringify([${expressions
      .map(
        (e) =>
          `(function () { try { return String(${e}); } catch (x) { return '!' + x.name; } })()`,
      )
      .join(', ')}]));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

test('a vertical scroller’s end padding is past its children’s margin boxes, and not past what a negative margin leaves out', async () => {
  // cssom-view/scrollWidthHeight-negative-margin-002: the frame of a vertical
  // writing mode was one rectangle, with the padding past all of it
  const scroller = (id: string, style: string) =>
    `<div id="${id}" style="overflow: hidden; width: 80px; height: 80px; padding: 1px 4px 8px 16px; ${style}"><div style="margin: -100px; width: 300px; height: 300px"></div></div>`;
  const read = (id: string) => `[${id}.scrollWidth, ${id}.scrollHeight]`;
  assert.deepEqual(
    await inPage(
      scroller('rl', 'writing-mode: vertical-rl') +
        scroller('lr', 'writing-mode: vertical-lr') +
        scroller('up', 'writing-mode: vertical-lr; direction: rtl') +
        scroller('across', '') +
        '<div id="plain" style="writing-mode: vertical-lr; overflow: hidden; width: 80px; height: 80px; padding: 1px 4px 8px 16px"><div style="margin: 0 10px 20px 0; width: 100px; height: 100px"></div></div>',
      ['rl', 'lr', 'up', 'across', 'plain'].map(read),
    ),
    ['204,201', '216,201', '216,208', '216,201', '130,129'],
  );
});

test('the scrolling element of a frame’s document is as wide as what its viewport scrolls', async () => {
  // cssom-view/scrolling-quirks-vs-nonquirks
  assert.deepEqual(
    await inPage(
      '<iframe id="f" style="width: 300px; height: 200px; border: 0"></iframe>',
      [
        `(() => {
          const d = f.contentDocument;
          d.body.style.cssText = 'margin: 0; border: 0 solid; border-width: 10px 0 0 20px';
          d.body.innerHTML = '<div style="width: 700px; height: 900px"></div>';
          const at = d.scrollingElement;
          return [at.localName, at.scrollWidth, at.scrollHeight];
        })()`,
      ],
    ),
    ['body,720,910'],
  );
});

test('a computed clamp() reads as one while a percentage waits for layout', async () => {
  const width = (value: string) =>
    `(e.style.width = ${JSON.stringify(value)}, getComputedStyle(e).width)`;
  assert.deepEqual(
    await inPage('<div id="e" style="display: none"></div>', [
      width('clamp(10px, 50%, 20px)'),
      width('clamp(10px, 50% + 1px, 20px)'),
      width('clamp(10px, 15px, 20px)'),
      width('clamp(10px, 50%, none)'),
      width('max(10px, min(50%, 20px))'),
    ]),
    [
      'clamp(10px, 50%, 20px)',
      'clamp(10px, 50% + 1px, 20px)',
      '15px',
      'max(10px, 50%)',
      'max(10px, min(50%, 20px))',
    ],
  );
});

test('getComputedStyle answers for a pseudo-element its rules would style, on any element', async () => {
  const read = (id: string, pseudo: string, name = 'color') =>
    `getComputedStyle(${id}, ${JSON.stringify(pseudo)}).${name}`;
  assert.deepEqual(
    await inPage(
      `<style>
        #p { color: rgb(255, 0, 0) }
        #p::placeholder, #p::file-selector-button, #p::highlight(name) { color: rgb(0, 128, 0) }
      </style><p id="p"></p><div id="flex" style="display: flex"></div><div id="block"></div>`,
      [
        read('p', '::placeholder'),
        read('p', '::file-selector-button'),
        // a function the end of the text closes
        read('p', '::highlight(name'),
        read('p', '::highlight( name'),
        // an item of a flex box, with no rule to say so
        read('flex', '::before', 'display'),
        read('block', '::before', 'display'),
      ],
    ),
    [
      'rgb(0, 128, 0)',
      'rgb(0, 128, 0)',
      'rgb(0, 128, 0)',
      'rgb(0, 128, 0)',
      'block',
      'inline',
    ],
  );
});

test('a rule’s text has its media list between two spaces and an attribute’s name as an identifier', async () => {
  const text = (rule: string, name: string) =>
    `(() => { const s = new CSSStyleSheet(); s.insertRule(${JSON.stringify(rule)}); return s.cssRules[0].${name}; })()`;
  assert.deepEqual(
    await inPage('', [
      text('@media {}', 'cssText'),
      text('@media print {}', 'cssText'),
      text('[\\30zonk] {}', 'selectorText'),
      text('[data-a="b"] {}', 'selectorText'),
    ]),
    ['@media  {\n}', '@media print {\n}', '[\\30 zonk]', '[data-a="b"]'],
  );
});

test('an attribute whose value HTML folds is folded on an HTML element alone', async () => {
  // HTML, "case-sensitivity of selectors"
  assert.deepEqual(
    await inPage(
      `<style>.a { color: rgb(255, 0, 0) } .a[type=hey] { color: rgb(0, 128, 0) }</style>
       <a id="html" class="a" type="HEY"></a><svg id="svg" class="a" type="HEY"></svg>`,
      [
        'getComputedStyle(html).color',
        'getComputedStyle(svg).color',
        `html.matches('[type^=he]')`,
        `svg.matches('[type^=he]')`,
        `svg.matches('[type^=HE]')`,
        `svg.matches('[type^=he i]')`,
        `svg.matches(':not([type=hey])')`,
        `document.querySelectorAll('[type="hey"]').length`,
        // and a change of its case is a change to it
        `(svg.setAttribute('type', 'hey'), getComputedStyle(svg).color)`,
      ],
    ),
    [
      'rgb(0, 128, 0)',
      'rgb(255, 0, 0)',
      'true',
      'false',
      'true',
      'true',
      'true',
      '1',
      'rgb(0, 128, 0)',
    ],
  );
});

test('an event’s isTrusted, a media query list’s members and addPath() check what they are given', async () => {
  assert.deepEqual(
    await inPage('', [
      `Object.getOwnPropertyDescriptor(new Event('x'), 'isTrusted').get.call({})`,
      `new Event('x').isTrusted`,
      'AbortSignal.abort.length',
      `matchMedia('all').addListener()`,
      `Object.keys(new MediaQueryListEvent('change', { media: 'print', matches: 1 }))`,
      `(() => { const e = new MediaQueryListEvent('change', { media: 'print', matches: 1 }); return [e.media, e.matches]; })()`,
      'new Path2D().addPath(new Path2D(), { a: 1, m11: 2 })',
      'new Path2D().addPath(new Path2D(), { a: NaN, m11: NaN })',
      'new Path2D().addPath(new Path2D(), new DOMMatrix())',
      // HTML's white space alone ends a custom element's name
      `customElements.define('a-a\\u3000', class extends HTMLElement {})`,
      `customElements.define('a-a b', class extends HTMLElement {})`,
    ]),
    [
      '!TypeError',
      'false',
      '0',
      '!TypeError',
      'isTrusted',
      'print,true',
      '!TypeError',
      'undefined',
      'undefined',
      'undefined',
      '!SyntaxError',
    ],
  );
});

test('a rule put in an imported sheet, or in one that imports, styles the page', async () => {
  // cssom/CSSImportRule-styleSheet-insertRule-computed
  const one = 'https://sheets.test/one.css';
  const two = 'https://sheets.test/two.css';
  const page = await scriptedPage(
    `<style id="s">@import url("${one}");</style>` +
      `<style id="n">@import url("${two}");</style>` +
      '<div id="t"></div><script>onload = () => {' +
      'const color = () => getComputedStyle(t).color;' +
      'const out = [color()];' +
      'const one = s.sheet.cssRules[0].styleSheet;' +
      'n.sheet.disabled = true;' +
      'one.insertRule("#t { color: green }", 1); out.push(color());' +
      'one.cssRules[1].style.color = "blue"; out.push(color());' +
      'one.deleteRule(1); out.push(color());' +
      'n.sheet.disabled = false;' +
      'n.sheet.cssRules[0].styleSheet.cssRules[0].styleSheet' +
      '.insertRule("#t { color: green }", 1); out.push(color());' +
      'console.log("out " + JSON.stringify(out)); };</script>',
    5000,
    {},
    1,
    undefined,
    { [one]: '#t { color: red }', [two]: '@import "one.css";' },
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'rgb(255, 0, 0)',
    'rgb(0, 128, 0)',
    'rgb(0, 0, 255)',
    'rgb(255, 0, 0)',
    'rgb(0, 128, 0)',
  ]);
});

test('a @keyframes name written as a string reads as the identifier it is', async () => {
  // cssom/CSSKeyframesRule
  const text = (i: number) =>
    `s.sheet.cssRules[${i}].cssText.replace(/\\s/g, '')`;
  assert.deepEqual(
    await inPage(
      '<style id="s">@keyframes "abcd" {} @keyframes "initial" {} @keyframes "a b" {}</style>',
      [text(0), text(1), text(2)],
    ),
    ['@keyframesabcd{}', '@keyframes"initial"{}', '@keyframes"ab"{}'],
  );
});

test('a relative inline box’s percentage insets read as the lengths they come to', async () => {
  // cssom/getComputedStyle-insets-relpos-inline-002
  const read = (id: string) =>
    `(() => { const c = getComputedStyle(${id}); return [c.top, c.right, c.bottom, c.left]; })()`;
  assert.deepEqual(
    await inPage(
      '<div style="width: 100px; height: 100px"><span id="a" style="position: relative; top: 50%; left: 75%">X' +
        '<b id="b" style="position: relative; left: 10%">Y</b></span></div>',
      [read('a'), read('b')],
    ),
    ['50px,-75px,-50px,75px', '0px,-10px,0px,10px'],
  );
});

test('a <style> emptied with no child keeps the rules put in its sheet, and loses them with its first', async () => {
  // cssom/css-style-reparse
  const put = "(s.sheet.insertRule('#t { min-width: 42px }'), width())";
  const width = 'getComputedStyle(t).minWidth';
  assert.deepEqual(
    await inPage(
      '<style id="s"></style><div id="t" style="display: block"></div><script>const width = () => getComputedStyle(t).minWidth;</script>',
      [
        put,
        `(s.textContent = '', ${width})`,
        `(s.innerHTML = '', ${width})`,
        `(s.textContent = ' ', ${width})`,
        put,
        `(s.textContent = '', ${width})`,
        put,
        `(s.appendChild(document.createTextNode('')), ${width})`,
      ],
    ),
    ['42px', '42px', '42px', '0px', '42px', '0px', '42px', '0px'],
  );
});

test('an edit of an imported sheet is a change by itself, and one under a false supports() is none', async () => {
  const one = 'https://sheets.test/one.css';
  const page = await scriptedPage(
    `<style id="s">@import url("${one}"); @import url("${one}") supports(not (display: flex));</style><div id="t"></div>` +
      '<script>onload = () => { const color = () => getComputedStyle(t).color;' +
      'const out = [color()]; const sheet = s.sheet.cssRules[0].styleSheet;' +
      'sheet.insertRule("#t { color: green }", 1);' +
      'out.push(color(), s.sheet.cssRules[1].styleSheet);' +
      'console.log("out " + JSON.stringify(out)); };</script>',
    5000,
    {},
    1,
    undefined,
    { [one]: '#t { color: red }' },
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, ['rgb(255, 0, 0)', 'rgb(0, 128, 0)', null]);
});

test('a scoped rule’s selectorText may be relative, and :not(:scope) leaves with its root', async () => {
  // css-cascade/scope-invalidation
  const green = (id: string) =>
    `getComputedStyle(${id}).color === 'rgb(0, 128, 0)'`;
  assert.deepEqual(
    await inPage(
      '<style id="s">@scope (.a) { .none { color: green } }</style>' +
        '<style>@scope (.root) { :not(:scope) { color: green } }</style>' +
        '<div class="a"><p id="b" class="b"></p></div>' +
        '<div id="r" class="root"><p id="c"></p></div>',
      [
        green('b'),
        "(s.sheet.cssRules[0].cssRules[0].selectorText = '> .b', " +
          green('b') +
          ')',
        green('c'),
        `(r.className = '', ${green('c')})`,
        `(r.className = 'root', ${green('c')})`,
        green('r'),
      ],
    ),
    ['false', 'true', 'true', 'false', 'true', 'false'],
  );
});
