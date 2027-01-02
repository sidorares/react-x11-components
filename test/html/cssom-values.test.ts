// CSSOM as a page reads and writes it back: a specified value kept as
// written is serialized as CSSOM 6.7.2 has it, its numbers canonical, its
// strings in double quotes and a `url()`'s argument a string; and a style
// rule's `selectorText` takes a selector that parses, serialized, and leaves
// the rule as it was for one that does not. WPT's `css/cssom/` holds the
// rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { mediaListText } from '../../src/html/css/media-text.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

async function inPage(markup: string, code: string): Promise<unknown> {
  const page = await scriptedPage(
    `${markup}<script>console.log("out " + JSON.stringify((function () {
      ${code}
    })()));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

test("a rule's colours, and a style attribute's, read back in their canonical form", async () => {
  const out = await inPage(
    '<style id="s">#e { background-color: #FF0000; color: RED; border-color: hsl(120 100% 50%) }</style><div id="e" style="outline-color: #00f"></div>',
    `var rule = document.querySelector('style#s').sheet.cssRules[0];
     return [rule.cssText, document.getElementById('e').style.cssText];`,
  );
  assert.deepEqual(out, [
    '#e { background-color: rgb(255, 0, 0); color: red; border-color: rgb(0, 255, 0); }',
    'outline-color: rgb(0, 0, 255);',
  ]);
});

test("a block with every radius writes border-radius, and a side's where it has only those", async () => {
  const out = await inPage(
    '<div id="e"></div>',
    `var s = document.getElementById('e').style, out = [];
     s.borderRadius = '10px'; out.push(s.cssText);
     s.borderTopLeftRadius = '20px'; out.push(s.cssText);
     s.cssText = 'border-top-radius: 5px'; out.push(s.cssText);
     s.cssText = 'corner: bevel 5px'; out.push(s.cssText);
     return out;`,
  );
  assert.deepEqual(out, [
    'border-radius: 10px;',
    'border-radius: 20px 10px 10px;',
    'border-top-radius: 5px;',
    'corner: bevel 5px;',
  ]);
});

test('a value kept as written serializes its numbers, strings and urls as CSSOM does', async () => {
  const cases = [
    ['background-position', '.5% -.5%'],
    ['background-position', '-0px .5%'],
    ['width', 'calc(100% - .5em)'],
    ['line-height', '-0'],
    ['content', '\'say "hi"\''],
    ['background-image', 'url(http://localhost/a.png)'],
    // the white space around a `url(`'s string is no part of it (WPT's
    // css-syntax/url-whitespace-consumption)
    ['background-image', 'url( "http://localhost/b.png")'],
    ['background-image', "url('http://localhost/c.png'  )"],
    ['transform', 'translate3d(1.50px, +2px, 0)'],
    ['color', '#0f0'],
    ['grid-row', 'col-1 / 2'],
    ['width', 'var(--x, .5px)'],
  ];
  const out = await inPage(
    '<div id="e"></div>',
    `var e = document.getElementById('e');
     return ${JSON.stringify(cases)}.map(function (c) {
       e.setAttribute('style', c[0] + ': ' + c[1]);
       return e.style.getPropertyValue(c[0]);
     });`,
  );
  assert.deepEqual(out, [
    '0.5% -0.5%',
    '0px 0.5%',
    'calc(100% - 0.5em)',
    '0',
    '"say \\"hi\\""',
    'url("http://localhost/a.png")',
    'url("http://localhost/b.png")',
    'url("http://localhost/c.png")',
    'translate3d(1.5px, 2px, 0)',
    // a colour in its canonical form, as `el.style` keeps one it is set to
    'rgb(0, 255, 0)',
    'col-1 / 2',
    'var(--x, .5px)',
  ]);
});

test("a custom property's name is written back with its escapes, in cssText and in the style attribute", async () => {
  // CSSOM 6.7.2 (WPT's css/cssom/variable-names)
  const out = await inPage(
    '<p id="p"></p>',
    String.raw`var e = document.getElementById('p'), r = [];
     ['--a\\;b', '--\\\\', '--\\61 b', '--\\30 '].forEach(function (name) {
       e.style = name + ':value';
       var first = e.style[0];
       e.style = e.style.cssText;
       r.push([first, e.style.length, e.style[0] === first, e.style.getPropertyValue(first), e.getAttribute('style')]);
     });
     return r;`,
  );
  assert.deepEqual(out, [
    ['--a;b', 1, true, 'value', String.raw`--a\;b: value;`],
    ['--\\', 1, true, 'value', String.raw`--\\: value;`],
    ['--ab', 1, true, 'value', '--ab: value;'],
    ['--0', 1, true, 'value', '--0: value;'],
  ]);
});

test("a custom property's value is serialized exactly as it was written, its url() tokens, numbers and strings too", async () => {
  // CSS Variables 1, 2.4: what a property's value has canonical, a custom
  // property's keeps as written, so `url(image.png)` is no string and `.5`
  // no `0.5` (WPT's url-token-serialization and escaped-eof)
  const out = await inPage(
    '<div id="t"></div><style id="s">p { --u: url(foo\\</style>',
    `var t = document.getElementById('t');
    var values = ['url(image.png)', 'url(https://example.com/a.png?q=1&v=2#f)',
      '.5', "'a'", 'url( b.png )'];
    var read = values.map(function (v) {
      t.style.setProperty('--x', v);
      return t.style.getPropertyValue('--x');
    });
    t.style.setProperty('background-image', 'url(c.png)');
    read.push(t.style.getPropertyValue('background-image'));
    read.push(document.getElementById('s').sheet.cssRules[0].style
      .getPropertyValue('--u'));
    return read;`,
  );
  assert.deepEqual(out, [
    'url(image.png)',
    'url(https://example.com/a.png?q=1&v=2#f)',
    '.5',
    "'a'",
    'url( b.png )',
    // a property's is written as CSSOM has it
    'url("c.png")',
    'url(foo\ufffd)',
  ]);
});

test("CSS 2.1's page breaks are shorthands of the break properties, and in no cssText", async () => {
  // CSS Fragmentation 3, 3.4; csswg-drafts#3332. Each answer is Chrome's: the
  // block's text, both properties of it, and both as computed
  const out = (await inPage(
    '<div id="e"></div>',
    `var e = document.getElementById('e'), cs = getComputedStyle(e);
     return ['page-break-before: ALWAYS', 'page-break-before: page',
       'page-break-before: avoid', 'break-before: column',
       'break-before: page', 'page-break-before: inherit',
       'break-before: left; page-break-before: always !important',
       '--a: always; page-break-before: var(--a)'].map(function (css) {
       e.style.cssText = css;
       return [e.style.cssText, e.style.pageBreakBefore, e.style.breakBefore,
         cs.pageBreakBefore, cs.breakBefore].join('|');
     }).concat([
       [].slice.call(cs).indexOf('page-break-inside'),
       CSS.supports('page-break-inside', 'avoid-page'),
       CSS.supports('page-break-after', 'always')
     ]);`,
  )) as unknown[];
  assert.deepEqual(out, [
    'break-before: page;|always|page|always|page',
    '|||auto|auto',
    'break-before: avoid;|avoid|avoid|avoid|avoid',
    'break-before: column;||column||column',
    'break-before: page;|always|page|always|page',
    'break-before: inherit;|inherit|inherit|auto|auto',
    'break-before: page !important;|always|page|always|page',
    '--a: always; break-before: ;|var(--a)||always|page',
    -1,
    false,
    true,
  ]);
});

test("a style attribute's url() and a script's keyframe's compute against the document's base, as a sheet's do", async () => {
  // CSSOM's base URI is the document's (WPT's css/cssom/base-uri): what
  // the element's style keeps is as written, and its computed value
  // absolute; a reference into the document stays one, and a custom
  // property's value is as written
  const out = await inPage(
    '<base href="http://example.test/base/"><div id="a" style="background-image: url(a.png)"></div><div id="b"></div><div id="c"></div><div id="d" style="mask-image: url(#m); --x: url(x.png)"></div>',
    `var b = document.getElementById('b'), c = document.getElementById('c');
     b.style.backgroundImage = 'url(b.png)';
     c.animate([{ backgroundImage: 'url(c.png)' }, { backgroundImage: 'url(c.png)' }], 100000);
     return [getComputedStyle(document.getElementById('a')).backgroundImage,
       getComputedStyle(b).backgroundImage, b.style.backgroundImage,
       getComputedStyle(c).backgroundImage,
       getComputedStyle(document.getElementById('d')).maskImage,
       getComputedStyle(document.getElementById('d')).getPropertyValue('--x')];`,
  );
  assert.deepEqual(out, [
    'url("http://example.test/base/a.png")',
    'url("http://example.test/base/b.png")',
    'url("b.png")',
    'url("http://example.test/base/c.png")',
    'url("#m")',
    // a custom property's value is as written (CSS Variables 1, 2.4)
    'url(x.png)',
  ]);
});

test("a url() in a sheet's @keyframes computes against the sheet's base, in a function too", async () => {
  // WPT's css-backgrounds/animations/background-image-interpolation
  const out = await inPage(
    '<base href="http://example.test/base/"><style>@keyframes k { from, to { background-image: cross-fade(url(a.png) 50%, url(b.png) 50%) } }</style>' +
      '<div id="a" style="animation: k 100s paused"></div><div id="b" style="background-image: cross-fade(url(a.png) 50%, url(b.png) 50%)"></div>',
    `return ['a', 'b'].map(function (id) { return getComputedStyle(document.getElementById(id)).backgroundImage; });`,
  );
  assert.deepEqual(out, [
    'cross-fade(url("http://example.test/base/a.png") 50%, url("http://example.test/base/b.png") 50%)',
    'cross-fade(url("http://example.test/base/a.png") 50%, url("http://example.test/base/b.png") 50%)',
  ]);
});

test('a sheet in a shadow tree has no title, whatever its element says', async () => {
  // HTML 4.2.6 and CSSOM 6.1.1 (WPT's stylesheet-title-002)
  const out = await inPage(
    '<style id="d" title="Doc">p {}</style><div id="h"></div>',
    `var root = document.getElementById('h').attachShadow({ mode: 'open' });
     root.innerHTML = '<style title="Foo">div {}</style>';
     var sheet = root.styleSheets[0];
     return [sheet.title, document.getElementById('d').sheet.title];`,
  );
  assert.deepEqual(out, [null, 'Doc']);
});

test("a style rule's selectorText takes a selector that parses, and keeps its own for one that does not", async () => {
  const out = await inPage(
    '<style id="s">.a { color: rgb(0, 0, 255) }</style><div id="e" lang="zh-CN"></div>',
    `var rule = document.getElementById('s').sheet.cssRules[0];
     var e = document.getElementById('e');
     var r = [];
     ['', ':gibberish', '{}', '123'].forEach(function (s) { rule.selectorText = s; r.push(rule.selectorText); });
     rule.selectorText = '  #e  ';
     r.push(rule.selectorText, getComputedStyle(e).color);
     rule.selectorText = '*|div';
     r.push(rule.selectorText);
     rule.selectorText = '[|lang]';
     r.push(rule.selectorText, rule.cssText);
     rule.selectorText = 'div::before';
     r.push(rule.selectorText);
     // CSS 2's pseudo-elements serialize with two colons (CSSOM 6.7.2)
     rule.selectorText = 'p:after, a:First-Line, .x\\\\:before';
     r.push(rule.selectorText);
     // a nested rule that starts with a combinator has its \`&\` before it
     var c = new CSSStyleSheet();
     c.replaceSync('.foo { > & .bar { color: green } + .bar & { color: red } }');
     var held = c.cssRules[0].cssRules;
     r.push(held[0].selectorText, held[1].selectorText);
     return r;`,
  );
  assert.deepEqual(out, [
    '.a',
    '.a',
    '.a',
    '.a',
    '#e',
    'rgb(0, 0, 255)',
    'div',
    '[lang]',
    '[lang] { color: rgb(0, 0, 255); }',
    'div::before',
    'p::after, a::first-line, .x\\:before',
    '& > & .bar',
    '& + .bar &',
  ]);
});

test('an @page rule is a CSSPageRule, its style with an attribute for each descriptor and for no other property', async () => {
  const out = await inPage(
    '<style id="s">@page { size: a3; margin: 1em 24px 2in 101.5mm } @page { size: 216mm }</style>',
    `var rules = document.getElementById('s').sheet.cssRules;
     var st = rules[0].style, other = rules[1].style;
     other.size = 'portrait';
     other.size = 'notarealsize';
     other.setProperty('float', 'left');
     rules[1].selectorText = 'named:First';
     var kept = rules[1].selectorText;
     rules[1].selectorText = 'named :first';
     return [
       rules[0] instanceof CSSPageRule,
       Object.getPrototypeOf(st) === CSSPageDescriptors.prototype,
       st.size, st.marginLeft, st['margin-bottom'],
       other.size, other.cssFloat === undefined,
       kept, rules[1].selectorText, rules[1].cssText,
     ];`,
  );
  assert.deepEqual(out, [
    true,
    true,
    'a3',
    '101.5mm',
    '2in',
    'portrait',
    true,
    'named:first',
    'named:first',
    '@page named:first { size: portrait; }',
  ]);
});

test('an @page rule takes a list of page selectors, the page context and its descriptors by their grammars', async () => {
  // CSS Paged Media 3, 4.1, 7.2 and 8: WPT's css-page/parsing/size-*,
  // page-rules-001 and page-rule-declarations-*
  const out = await inPage(
    '<style id="s">@page :visited { color: red }' +
      '@page -3 { size: 1in }' +
      '@page a, B { margin: 10px 20px; size: portrait A4; color: green;' +
      ' float: left; page-orientation: hotpink }' +
      '@page n,-XYZ:First { size: landscape jis-b4; size: 50%;' +
      ' page-orientation: rotate-left }' +
      'h5 { page-orientation: rotate-right; display: block }</style>',
    `var sheet = document.getElementById('s').sheet;
     var rules = sheet.cssRules, a = rules[0], n = rules[1];
     var count = rules.length, h5 = rules[2].style.cssText;
     var thrown = [];
     ['@page , { }', '@page a, { }', '@page ,a { }', '@top-left { }']
       .forEach(function (text) {
         try { sheet.insertRule(text); thrown.push(''); }
         catch (e) { thrown.push(e.name); }
       });
     var added = sheet.insertRule('@page name1\\\\{\\\\}name2 { }', 0);
     var escaped = sheet.cssRules[added].selectorText;
     a.selectorText = '--a';
     var kept = a.selectorText;
     a.style.setProperty('margin', 'auto');
     var div = document.createElement('div');
     div.style.setProperty('page-orientation', 'upright');
     return [
       count, a.selectorText, n.selectorText,
       kept, escaped, thrown.join(),
       n.style.cssText, h5,
       a.style.length, a.style.marginLeft, a.style.size,
       a.style.cssText, div.style.getPropertyValue('page-orientation'),
     ];`,
  );
  assert.deepEqual(out, [
    3,
    'a, B',
    'n, -XYZ:first',
    'a, B',
    'name1\\{\\}name2',
    'SyntaxError,SyntaxError,SyntaxError,SyntaxError',
    'size: jis-b4 landscape; page-orientation: rotate-left;',
    'display: block;',
    6,
    'auto',
    'a4',
    'margin: auto; size: a4; color: green;',
    '',
  ]);
});

test('a selector reads back as CSSOM serializes it, its namespaces and its arguments canonical', async () => {
  const cases = [
    '*|e',
    '*.c',
    '*|*:hover',
    'e:nth-child(  3n - 0)',
    ':nth-child( even   )',
    ':lang( ja )',
    '[a="*.c"]',
    '@namespace url(d); @namespace nd url(d); nd|*.c',
    '@namespace url(d); *|e',
    // a view transition pseudo-element's `*` is a name pattern
    '::view-transition-group(*.c)',
    ':root::view-transition-new(\\*.c.d):only-child',
    '*.a::view-transition-old(*)',
  ];
  const out = await inPage(
    '<style id="s"></style>',
    `var st = document.getElementById('s');
     return ${JSON.stringify(cases)}.map(function (c) {
       st.textContent = c + ' { }';
       var rules = st.sheet.cssRules;
       return rules[rules.length - 1].selectorText;
     });`,
  );
  assert.deepEqual(out, [
    'e',
    '.c',
    ':hover',
    'e:nth-child(3n)',
    ':nth-child(2n)',
    ':lang(ja)',
    '[a="*.c"]',
    '.c',
    '*|e',
    '::view-transition-group(*.c)',
    ':root::view-transition-new(\\*.c.d):only-child',
    '.a::view-transition-old(*)',
  ]);
});

test('a ::slotted() takes one compound selector and no pseudo-class after it, in a query and a rule alike', async () => {
  // CSS Scoping 1, 3.2.2: WPT's parse-slotted. One of a selector a
  // function holds was left to css-select, which threw, and `::slotted`,
  // `::slotted(0)` and `::slotted(a):hover` were each taken
  const out = await inPage(
    '<style id="s"></style>',
    `var sheet = document.getElementById('s').sheet;
     function q(s) {
       try { document.querySelector(s); } catch (e) { return e.name; }
       try { sheet.insertRule(s + ' {}', 0); } catch (e) { return 'rule ' + e.name; }
       return sheet.cssRules[0].selectorText;
     }
     return ['::slotted(:not(foo))', '::slotted(:has(:first-child:last-child))',
       '::slotted', '::slotted()', '::slotted(0)', '::slotted(a):hover',
       '::slotted(a) + ::slotted(b)'].map(q);`,
  );
  assert.deepEqual(out, [
    '::slotted(:not(foo))',
    '::slotted(:has(:first-child:last-child))',
    'SyntaxError',
    'SyntaxError',
    'SyntaxError',
    'SyntaxError',
    'SyntaxError',
  ]);
});

test("an escape at a sheet's end is U+FFFD, and nothing in a string", async () => {
  // CSS Syntax 3, 4.3.7: WPT's escaped-eof. The rule was closed after the
  // backslash, which escaped the brace that closed it
  const out = await inPage(
    '<style id="a">a { --a:foo\\</style>' +
      '<style id="b">a { --a:1foo\\</style>' +
      '<style id="c">a { --a:"foo\\</style>' +
      '<style id="d">a { --a:foo\\ </style>',
    `return ['a', 'b', 'c', 'd'].map(function (id) {
       var s = document.getElementById(id).sheet;
       return s.cssRules[0].style.getPropertyValue('--a');
     });`,
  );
  assert.deepEqual(out, ['foo\uFFFD', '1foo\uFFFD', '"foo"', 'foo\\ ']);
});

test('a } at the top of a sheet that closes no block is the next rule’s prelude, and no rule ends at it', async () => {
  // CSS Syntax 3, "consume an at-rule" and "consume a qualified rule" when
  // not nested: WPT's at-scope-parsing holds `@scope }{}` to be no rule
  const out = await inPage(
    '<style id="s"></style>',
    `var st = document.getElementById('s'), r = [];
     function list() {
       return [].map.call(st.sheet.cssRules, function (x) {
         return x.selectorText || x.cssText.split(' ')[0];
       }).join(',');
     }
     st.textContent = '@scope }{}';
     r.push(st.sheet.cssRules.length);
     st.textContent = 'a {} } b { color: red } c {}';
     r.push(list());
     st.textContent = '@media screen { a {} } } b {} c {}';
     r.push(list());
     st.textContent = 'a[x="}"] {} :is(}) {}';
     r.push(st.sheet.cssRules.length);
     try { st.sheet.insertRule('} b {}'); r.push('inserted'); }
     catch (e) { r.push(e.name); }
     return r;`,
  );
  assert.deepEqual(out, [0, 'a,c', '@media,c', 2, 'SyntaxError']);
});

test('the preferred style sheet set is the first titled sheet added, whatever its place in the tree', async () => {
  // CSSOM 6.1; WPT's cssom/preferred-stylesheet-reversed-order
  const out = await inPage(
    '<p id="t">x</p>',
    `function sheet(text, title) {
       var s = document.createElement('style');
       s.title = title; s.textContent = text; return s;
     }
     document.head.insertBefore(sheet('#t { color: rgb(0, 128, 0) }', 'first'), document.head.firstChild);
     document.head.insertBefore(sheet('#t { color: rgb(255, 0, 0) }', 'second'), document.head.firstChild);
     return getComputedStyle(document.getElementById('t')).color;`,
  );
  assert.equal(out, 'rgb(0, 128, 0)');
});

test('a sheet the document adopts styles it in the task that adopted it', async () => {
  const out = await inPage(
    '<span id="g">x</span>',
    `var g = document.getElementById('g'), r = [];
     var s = new CSSStyleSheet();
     s.replaceSync('span { color: rgb(0, 128, 0) }');
     var before = getComputedStyle(g).color;
     document.adoptedStyleSheets = [s];
     r.push(getComputedStyle(g).color);
     s.replaceSync('span { color: rgb(255, 0, 0) }');
     r.push(getComputedStyle(g).color);
     document.adoptedStyleSheets = [];
     r.push(getComputedStyle(g).color === before);
     return r;`,
  );
  assert.deepEqual(out, ['rgb(0, 128, 0)', 'rgb(255, 0, 0)', true]);
});

test('adoptedStyleSheets refuses what is no sheet with a TypeError, and hands no setter on Array.prototype its list', async () => {
  // Web IDL 3.2.30 and CSSOM; WPT's cssom/adoptedstylesheets-observablearray
  const out = await inPage(
    '<style id="o"></style>',
    `var r = [];
     try { document.adoptedStyleSheets.push('foo'); } catch (e) { r.push(e.name); }
     try { document.adoptedStyleSheets.push(document.getElementById('o').sheet); }
     catch (e) { r.push(e.name); }
     try { document.adoptedStyleSheets = [1]; } catch (e) { r.push(e.name); }
     var backing = null;
     Object.defineProperty(Array.prototype, '1', {
       configurable: true, set: function () { backing = this; },
     });
     document.adoptedStyleSheets = [new CSSStyleSheet(), new CSSStyleSheet()];
     delete Array.prototype['1'];
     r.push(backing === null, document.adoptedStyleSheets.length);
     return r;`,
  );
  assert.deepEqual(out, ['TypeError', 'NotAllowedError', 'TypeError', true, 2]);
});

test('a shadow tree keeps the sheets it adopted through a template, and lets go of them as it goes to another document', async () => {
  // CSSOM 6.2.1 (WPT's css/cssom/CSSStyleSheet-template-adoption and
  // CSSStyleSheet-constructable): they went with it into a frame's document
  const out = await inPage(
    '<div id="host"></div><template id="t"></template><iframe id="f"></iframe>',
    `var host = document.getElementById('host'), r = [];
     var root = host.attachShadow({ mode: 'open' });
     root.innerHTML = '<b>x</b><style>b { color: rgb(1, 2, 3) }</style>';
     var sheet = new CSSStyleSheet();
     sheet.replaceSync('b { color: rgb(0, 0, 255) }');
     root.adoptedStyleSheets = [sheet];
     var held = root.adoptedStyleSheets;
     function read() {
       r.push(held.length + ' ' + getComputedStyle(root.firstChild).color);
     }
     read();
     document.getElementById('t').content.appendChild(host);
     r.push(held.length);
     document.body.appendChild(host);
     read();
     document.getElementById('f').contentDocument.body.appendChild(host);
     read();
     r.push(held === root.adoptedStyleSheets);
     // and what it adopts there and back here is the page's to say again
     document.body.appendChild(host);
     root.adoptedStyleSheets = [sheet];
     read();
     return r;`,
  );
  assert.deepEqual(out, [
    '1 rgb(0, 0, 255)',
    1,
    '1 rgb(0, 0, 255)',
    '0 rgb(1, 2, 3)',
    true,
    '1 rgb(0, 0, 255)',
  ]);
});

test("a frame's document adopts the sheets its own window constructs, and no document another's", async () => {
  // CSSOM 6.1.2 and 6.2.1 (WPT's css/cssom/CSSStyleSheet-constructable and
  // CSSStyleSheet-modify-after-removal): a frame's adopted none
  const out = await inPage(
    '<iframe id="f"></iframe>',
    `var f = document.getElementById('f'), w = f.contentWindow, d = f.contentDocument, r = [];
     d.body.innerHTML = '<style>b { display: block; width: 11px; color: rgb(1, 2, 3) }</style><b>x</b>';
     var b = d.querySelector('b');
     function read() { r.push(w.getComputedStyle(b).color + ' ' + b.offsetWidth); }
     function refused(run) { try { run(); return 'taken'; } catch (e) { return e.name; } }
     read();
     var sheet = new w.CSSStyleSheet(), mine = new CSSStyleSheet();
     sheet.replaceSync('b { color: rgb(0, 0, 255); width: 22px }');
     d.adoptedStyleSheets = [sheet];
     r.push(d.adoptedStyleSheets.length, sheet instanceof CSSStyleSheet);
     read();
     sheet.insertRule('b { color: rgb(0, 128, 0); width: 33px }', 1);
     read();
     r.push(refused(function () { d.adoptedStyleSheets = [mine]; }),
       refused(function () { d.adoptedStyleSheets.push(mine); }),
       refused(function () { document.adoptedStyleSheets = [sheet]; }));
     d.adoptedStyleSheets = [];
     read();
     w.eval('let made = new CSSStyleSheet(); document.adoptedStyleSheets = [made];');
     var made = d.adoptedStyleSheets[0];
     f.remove();
     made.insertRule('i {}', 0);
     r.push(made.cssRules.length, document.adoptedStyleSheets.length);
     return r;`,
  );
  assert.deepEqual(out, [
    'rgb(1, 2, 3) 11',
    1,
    true,
    'rgb(0, 0, 255) 22',
    'rgb(0, 128, 0) 33',
    'NotAllowedError',
    'NotAllowedError',
    'NotAllowedError',
    'rgb(1, 2, 3) 11',
    1,
    0,
  ]);
});

test('a keyword every property takes is kept in lower case, set by itself, in cssText and in a rule', async () => {
  // CSSOM 6.7.2 (WPT's css/cssom/system-color-lowercase)
  const out = await inPage(
    '<style id="s">p { color: Revert; --x: INHERIT }</style><p id="p" style="top: Unset"></p>',
    `var p = document.getElementById('p'), r = [p.style.top];
     p.style.color = 'INHERIT';
     p.style.margin = 'Initial';
     p.style.setProperty('display', 'UNSET');
     r.push(p.style.color, p.style.margin, p.style.marginLeft, p.style.display);
     p.style.cssText = 'color: INITIAL; padding: Inherit';
     r.push(p.style.cssText, document.getElementById('s').sheet.cssRules[0].style.color);
     return r;`,
  );
  assert.deepEqual(out, [
    'unset',
    'inherit',
    'initial',
    'initial',
    'unset',
    'color: initial; padding: inherit;',
    'revert',
  ]);
});

test("an animation named for one of the shorthand's keywords keeps its name through the shorthand", async () => {
  // CSS Animations 1, 4.2 (WPT's css-animations/style-animation-parsing and
  // computed-style-animation-parsing): it read back as the keyword alone
  const values = [
    'none forwards',
    'normal reverse',
    'running paused',
    'ease linear',
    'infinite infinite',
    '1s none 2s normal normal',
    'forwards',
    '2s spin',
  ];
  const out = await inPage(
    '<p id="a"></p><p id="b"></p>',
    `var a = document.getElementById('a'), b = document.getElementById('b');
     return ${JSON.stringify(values)}.map(function (v) {
       a.style.animation = v; b.style.animation = a.style.animation;
       var named = [a.style.animationName, b.style.animationName];
       b.style.animation = getComputedStyle(a).animation;
       return named.concat(b.style.animationName, a.style.animation === b.style.animation).join(' ');
     });`,
  );
  assert.deepEqual(out, [
    'forwards forwards forwards true',
    'reverse reverse reverse true',
    'paused paused paused true',
    'linear linear linear true',
    'infinite infinite infinite true',
    'normal normal normal true',
    'none none none true',
    'spin spin spin true',
  ]);
});

test('an animation of 0s keeps its duration as the shorthand is read back, which is not the initial auto', async () => {
  // WPT's scroll-animations/css/progress-based-animation-animation-longhand-
  // properties: written back without it, it was `auto`, all of the timeline
  const out = await inPage(
    '<p id="a"></p>',
    `var a = document.getElementById('a');
     return ['0s linear k forwards', 'k', 'auto k', '0s 1s k', 'k, 0s j'].map(function (v) {
       a.style.animation = v;
       return [a.style.animation, a.getAttribute('style'), a.style.animationDuration, getComputedStyle(a).animation].join(' | ');
     });`,
  );
  assert.deepEqual(out, [
    '0s linear forwards k | animation: 0s linear forwards k; | 0s | linear forwards k',
    'k | animation: k; | auto | k',
    'k | animation: k; | auto | k',
    '0s 1s k | animation: 0s 1s k; | 0s | 0s 1s k',
    'k, 0s j | animation: k, 0s j; | auto, 0s | k, j',
  ]);
});

test('a shorthand set to a keyword every property takes reads back as it, whichever it is', async () => {
  // CSSOM 6.7.2 (WPT's css/cssom/cssom-setProperty-shorthand): list-style
  // read an empty string
  const out = await inPage(
    '<p id="a"></p>',
    `var a = document.getElementById('a');
     return ['list-style', 'animation', 'transition', 'overflow', 'text-decoration', 'offset', 'column-rule', 'margin', 'flex'].filter(function (p) {
       return ['initial', 'inherit'].some(function (v) {
         a.style.setProperty(p, v, 'important');
         var read = a.style.getPropertyValue(p) === v && a.style.getPropertyPriority(p) === 'important';
         a.style.removeProperty(p);
         return !read || a.style.length;
       });
     });`,
  );
  assert.deepEqual(out, []);
  // and where a longhand is missing, or says something else, it says nothing
  const part = await inPage(
    '<p id="a"></p>',
    `var a = document.getElementById('a');
     return ['overflow-x: initial', 'list-style: initial; list-style-type: disc', 'list-style-type: inherit'].map(function (t) {
       a.style.cssText = t; return a.style.overflow + '|' + a.style.listStyle; });`,
  );
  assert.deepEqual(part, ['|', '|', '|']);
});

test('a grid shorthand in cssText is its longhands, read back as the longest shorthand they make', async () => {
  // WPT's css/css-grid/parsing/grid-shorthand-serialization: `cssText`
  // keeps `grid` as its six longhands, as `el.style.grid` does, and writes
  // `grid` back where they make one and `grid-template` where they make
  // only that
  const out = await inPage(
    '<div id="e"></div>',
    `var e = document.getElementById('e'), r = [];
     function read(text) {
       e.style.cssText = text;
       return [e.style.grid, e.style.gridTemplate, e.style.gridAutoFlow,
         e.style.gridTemplateRows, e.style.cssText].join(' | ');
     }
     r.push(read('grid: auto-flow / 10px; grid-template-rows: 20px'));
     r.push(read('grid: 30px 40px / 50px 60px; grid-auto-flow: column'));
     r.push(read('grid: auto-flow 1px / 2px; grid-auto-columns: 3px'));
     return r;`,
  );
  assert.deepEqual(out, [
    '20px / 10px | 20px / 10px | row | 20px | grid: 20px / 10px;',
    ' | 30px 40px / 50px 60px | column | 30px 40px | ' +
      'grid-template: 30px 40px / 50px 60px; grid-auto-rows: auto; ' +
      'grid-auto-columns: auto; grid-auto-flow: column;',
    // the auto columns declared again stand where they were last declared
    ' | none / 2px | row | none | grid-template: none / 2px; ' +
      'grid-auto-rows: 1px; grid-auto-flow: row; grid-auto-columns: 3px;',
  ]);
});

test('a block keeps overflow, list-style, transition and animation as their longhands, and writes each back where it has all of them', async () => {
  // CSSOM 6.7.2 (WPT's css/cssom/overflow-serialization, shorthand-values):
  // `cssText` and the attribute said the longhands `el.style` set, and a
  // longhand of a shorthand a rule or an attribute declared read nothing
  const out = await inPage(
    '<style id="s">a { transition: opacity 1s; overflow-x: scroll; overflow-y: hidden }</style><div id="e"></div>',
    `var e = document.getElementById('e'), r = [];
     e.style.transition = 'opacity 1s';
     e.style.overflow = 'hidden';
     r.push(e.getAttribute('style'), e.style.cssText, e.style.length, e.style.transitionDuration);
     e.style.transitionDuration = '2s';
     e.style.overflowY = 'scroll';
     r.push(e.style.cssText);
     e.style.cssText = 'list-style-type: circle; list-style-position: inside; list-style-image: none; animation: a 1s';
     r.push(e.style.cssText, e.style.animationName);
     // a keyword every property takes is every longhand's or none's
     e.style.cssText = 'overflow-x: initial; overflow-y: initial';
     r.push(e.style.cssText);
     e.style.cssText = 'overflow-x: initial; overflow-y: scroll';
     r.push(e.style.cssText);
     // and a var() leaves the shorthand as it was written
     e.style.cssText = 'transition: var(--t); overflow: hidden';
     r.push(e.style.cssText);
     var rule = document.getElementById('s').sheet.cssRules[0];
     r.push(rule.style.cssText, rule.style.transitionDuration);
     return r;`,
  );
  assert.deepEqual(out, [
    'transition: opacity 1s; overflow: hidden;',
    'transition: opacity 1s; overflow: hidden;',
    7,
    '1s',
    'transition: opacity 2s; overflow: hidden scroll;',
    'list-style: inside circle; animation: 1s a;',
    'a',
    'overflow: initial;',
    'overflow-x: initial; overflow-y: scroll;',
    'transition: var(--t); overflow: hidden;',
    'transition: opacity 1s; overflow: scroll hidden;',
    '1s',
  ]);
});

test('a shorthand says nothing where its longhands are not of one priority, and what they say over an all before them', async () => {
  // CSSOM 6.7.2, `getPropertyValue` (WPT's css/cssom/shorthand-
  // serialization, cssstyledeclaration-all-shorthand and border-shorthand-
  // serialization)
  const out = await inPage(
    '<div id="e"></div>',
    `var e = document.getElementById('e'), r = [];
     function read(text, name) { e.style.cssText = text; return e.style.getPropertyValue(name); }
     r.push(read('margin: 10px; margin-top: 10px !important', 'margin'));
     r.push(read('margin: 10px !important', 'margin'));
     r.push(read('all: revert; margin: initial', 'margin'));
     r.push(read('all: revert; margin: 1px 2px', 'margin'));
     r.push(read('all: revert; margin-top: 1px', 'margin'));
     r.push(read('margin: 1px; all: revert', 'margin'));
     // the image is reset by border alone, so three longhands are no border
     r.push(read('border-width: 1px; border-style: solid; border-color: black', 'border'));
     r.push(read('border: 1px solid black', 'border'));
     return r;`,
  );
  assert.deepEqual(out, [
    '',
    '10px',
    'initial',
    '1px 2px',
    '',
    'revert',
    '',
    '1px solid black',
  ]);
});

test('a shorthand set through el.style is written whole into the style attribute, and one the attribute says reads as its longhands', async () => {
  // `el.style.overflow = 'hidden'` wrote `overflow-x: hidden; overflow-y:
  // hidden;`, and a decoration four longhands, where every browser writes
  // the shorthand (WPT's editing/run/delete); and one written in the
  // attribute said nothing of its longhands
  const cases: [string, string, string][] = [
    ['overflow', 'hidden scroll', 'overflow-y'],
    ['overscroll-behavior', 'contain', 'overscroll-behavior-x'],
    ['text-decoration', 'underline 2px dotted red', 'text-decoration-style'],
    ['list-style', 'inside square', 'list-style-type'],
    ['transition', 'color 1s, width 2s ease-in', 'transition-duration'],
    ['scroll-margin', '1px 2px', 'scroll-margin-left'],
    ['scroll-padding', 'auto', 'scroll-padding-top'],
    // kept as it was written, which no longhand says yet
    ['overflow', 'var(--x)', 'overflow-x'],
  ];
  const out = await inPage(
    '<div id="e"></div>',
    `var e = document.getElementById('e');
     var said = ${JSON.stringify(cases)}.map(function (c) {
       e.removeAttribute('style');
       e.style.setProperty(c[0], c[1]);
       var written = e.getAttribute('style');
       e.setAttribute('style', c[0] + ':' + c[1]);
       return [written, e.style.getPropertyValue(c[2]), e.style.cssText];
     });
     // a longhand changed after leaves no shorthand it is not said by
     e.setAttribute('style', 'overflow: hidden');
     e.style.removeProperty('overflow-x');
     return said.concat([[e.getAttribute('style')]]);`,
  );
  const whole = (i: number) => `${cases[i][0]}: ${cases[i][1]};`;
  const longhands = ['scroll', 'contain', 'dotted', 'square', '1s, 2s'];
  longhands.push('2px', 'auto', '');
  assert.deepEqual(out, [
    ...longhands.map((v, i) => [whole(i), v, whole(i)]),
    ['overflow-y: hidden;'],
  ]);
});

test('CSS.supports() is false for a property a style has not got, a value that is no colour, and what is no condition', async () => {
  // CSSOM's `CSS.supports()` answers what the page could set: an unknown
  // name, `color: rainbow`, `;` and a condition cut short are false, where
  // all four were true. A function this knows nothing of stays true, and a
  // property named `not-…` is no `not` (WPT's css/cssom/CSS-supports).
  const out = await inPage(
    '<div></div>',
    `return [CSS.supports('color', 'red'), CSS.supports('--x', 'y'),
       CSS.supports('not-a-real-property', 'red'), CSS.supports('color', 'rainbow'),
       CSS.supports('(color: red)'), CSS.supports('color: red'),
       CSS.supports('not (colour: red)'), CSS.supports(';'),
       CSS.supports('(color: red) and'), CSS.supports(' color', 'red')];`,
  );
  assert.deepEqual(out, [
    true,
    true,
    false,
    false,
    true,
    true,
    true,
    false,
    false,
    false,
  ]);
});

test('the CSS namespace object is `[object CSS]`, by an @@toStringTag of its own a page can change or delete', async () => {
  // Web IDL 3.13: a namespace object's class string, configurable and not
  // writable or enumerable (WPT's css/cssom/CSS-namespace-object-class-string)
  const out = await inPage(
    '<div></div>',
    `const d = Object.getOwnPropertyDescriptor(CSS, Symbol.toStringTag);
     const r = [d && [d.value, d.writable, d.enumerable, d.configurable], String(CSS)];
     delete CSS[Symbol.toStringTag];
     r.push(Object.prototype.toString.call(CSS));
     return r;`,
  );
  assert.deepEqual(out, [
    ['CSS', false, false, true],
    '[object CSS]',
    '[object Object]',
  ]);
});

test('CSS.supports() takes every property a browser knows and every colour a colour property takes', async () => {
  // a property nothing here draws is still one a page sets, and a WPT
  // interpolation test asks before anything else; a colour is held to a
  // colour only where it is one word, and `border-color` takes four
  const out = await inPage(
    '<div></div>',
    `return [CSS.supports('font-size-adjust', 'none'),
       CSS.supports('font-variation-settings', 'normal'),
       CSS.supports('initial-letter', 'normal'),
       CSS.supports('caret-color', 'auto'), CSS.supports('accent-color', 'auto'),
       CSS.supports('border-color', 'red yellow'), CSS.supports('color', 'Field'),
       CSS.supports('color', 'revert-rule'), CSS.supports('color:revert-rule'),
       CSS.supports('color', 'r\\gb(0, 51, 102)'),
       CSS.supports('color', '/**/transparent'),
       CSS.supports('background-color', 'contrast-color(buttonface)'),
       CSS.supports('selector(::details-content:hover'),
       'fontSizeAdjust' in document.body.style,
       CSS.supports('not-a-real-property', 'red'),
       CSS.supports('color', 'rainbow'), CSS.supports('caret-color', 'rainbow')];`,
  );
  assert.deepEqual(out, [...Array(14).fill(true), false, false, false]);
});

test("AccentColor is the element's own accent-color, its parent's in accent-color itself, and AccentColorText reads on it", async () => {
  // CSS Color 4, 6.2 and CSS UI 4, 7.1; WPT's css/css-ui/accent-color-
  // keyword-* and accentcolor-*. It was the system's whatever the page set
  const out = await inPage(
    `<style>
       #up { accent-color: rgb(38, 18, 0) }
       #light { accent-color: white }
       #own { color: rgb(1, 2, 3); accent-color: currentColor }
       #up *, #light, #own { background-color: AccentColor; fill: AccentColor;
         border-top-color: AccentColorText }
       #kid { accent-color: AccentColor }
       #mix { border-top-color: color-mix(in srgb, AccentColor 50%, white) }
       #run { transition: accent-color 10s -5s linear }
     </style>
     <div id="up"><div id="in"></div><div id="kid"></div><div id="mix"></div></div>
     <div id="light"></div><div id="own"></div><div id="sys"></div><div id="run"></div>`,
    `const of = (id) => getComputedStyle(document.getElementById(id));
     const r = ['in', 'kid', 'light', 'own'].map((id) => {
       const c = of(id); return [c.backgroundColor, c.fill, c.borderTopColor];
     });
     r.push(of('mix').borderTopColor, of('kid').accentColor);
     document.getElementById('up').style.accentColor = 'rgb(0, 0, 100)';
     r.push(of('in').backgroundColor);
     const run = document.getElementById('run');
     run.style.accentColor = 'rgb(0, 0, 0)'; of('run').accentColor;
     run.style.accentColor = 'rgb(200, 100, 0)'; r.push(of('run').accentColor);
     return r;`,
  );
  const brown = 'rgb(38, 18, 0)';
  assert.deepEqual(out, [
    [brown, brown, 'rgb(255, 255, 255)'],
    [brown, brown, 'rgb(255, 255, 255)'],
    ['rgb(255, 255, 255)', 'rgb(255, 255, 255)', 'rgb(0, 0, 0)'],
    ['rgb(1, 2, 3)', 'rgb(1, 2, 3)', 'rgb(255, 255, 255)'],
    'color(srgb 0.57451 0.535294 0.5)',
    brown,
    'rgb(0, 0, 100)',
    'rgb(100, 50, 0)',
  ]);
});

test("a background's or a border's relative colour of rgb() or hsl() is kept as written, as color's is, and computes as one", async () => {
  // CSS Color 5, 4: WPT's color-valid-contrast-color-function and
  // color-computed-contrast-color-function. Read as the legacy colour it
  // came to, `rgb(from contrast-color(blue) r g b)` was `rgb(255, 255,
  // 255)` in the style, and computed so, and one from `currentcolor` was
  // refused
  const out = await inPage(
    '<div id="e" style="color: rgb(0, 128, 0)"></div>',
    `var e = document.getElementById('e'); var r = [];
     for (var v of ['rgb(from contrast-color(blue) r g b)',
                    'hsl(from red h s l)',
                    'rgb(from currentcolor r g b)',
                    'rgb(255 0 0)']) {
       e.style.backgroundColor = '';
       e.style.backgroundColor = v;
       r.push(e.style.backgroundColor, getComputedStyle(e).backgroundColor);
     }
     e.style.borderTopColor = 'rgb(from red r g b)';
     r.push(e.style.borderTopColor);
     return r;`,
  );
  assert.deepEqual(out, [
    'rgb(from contrast-color(blue) r g b)',
    'color(srgb 1 1 1)',
    'hsl(from red h s l)',
    'color(srgb 1 0 0)',
    'rgb(from currentcolor r g b)',
    'color(srgb 0 0.501961 0)',
    'rgb(255, 0, 0)',
    'rgb(255, 0, 0)',
    'rgb(from red r g b)',
  ]);
});

test('a grouping rule takes rules in and gives them up, and the page is styled by them', async () => {
  // CSSOM 6.4.2: `insertRule` and `deleteRule` on `@media` and on a style
  // rule that nests, where both threw (WPT's CSSGroupingRule-insertRule)
  const out = await inPage(
    '<style id="s">@media all { .x { color: red } } .n { color: blue; .m { color: red } }</style>' +
      '<div id="e" class="y"></div>',
    `var sheet = document.getElementById('s').sheet;
     var media = sheet.cssRules[0];
     var r = [media.insertRule('.y { color: rgb(0, 128, 0) }', 1)];
     r.push(media.cssRules.length, getComputedStyle(document.getElementById('e')).color);
     media.deleteRule(0);
     r.push(media.cssRules.length, media.cssRules[0].selectorText);
     try { media.insertRule('@import url(a.css);'); } catch (e) { r.push(e.name); }
     try { media.insertRule('nonsense'); } catch (e) { r.push(e.name); }
     try { media.deleteRule(5); } catch (e) { r.push(e.name); }
     var nest = sheet.cssRules[1];
     nest.insertRule('.k { color: green }', 0);
     r.push(nest.cssRules.length, nest.cssRules[0].style.color, nest.style.color);
     return r;`,
  );
  assert.deepEqual(out, [
    1,
    2,
    'rgb(0, 128, 0)',
    1,
    '.y',
    'HierarchyRequestError',
    'SyntaxError',
    'IndexSizeError',
    2,
    'green',
    'blue',
  ]);
});

test('an An+B is read as CSS reads one: selectorText takes +1 and 0n + 0, and a sheet, insertRule and a query refuse n- 1 2', async () => {
  // CSS Syntax 3, 6.2 (WPT's anb-parsing, anb-serialization and
  // parse-anplusb): css-select reads more as one than CSS does
  const out = await inPage(
    '<style id="s">foo { color: blue } :nth-child(n- 1 2) { color: red }' +
      ' :nth-of-type(+ 1n) { } :nth-child(n- 3) { }</style>',
    `var sheet = document.getElementById('s').sheet;
     var rule = sheet.cssRules[0];
     var r = [sheet.cssRules.length, sheet.cssRules[1].selectorText];
     ['+1', '0n + 0', '5n -5', '-n- 1'].forEach(function (anb) {
       rule.selectorText = 'foo';
       rule.selectorText = ':nth-child(' + anb + ')';
       r.push(rule.selectorText);
     });
     try { document.querySelector(':nth-child(12 n)'); r.push('queried'); }
     catch (e) { r.push(e.name); }
     try { sheet.insertRule(':nth-child(n-+1) {}'); r.push('inserted'); }
     catch (e) { r.push(e.name); }
     return r;`,
  );
  assert.deepEqual(out, [
    2,
    ':nth-child(n-3)',
    ':nth-child(1)',
    ':nth-child(0)',
    ':nth-child(5n-5)',
    ':nth-child(-n-1)',
    'SyntaxError',
    'SyntaxError',
  ]);
});

test('getComputedStyle answers ::picker(select) of any element by its rules, and no picker of anything but a select', async () => {
  // WPT's css/cssom/getComputedStyle-pseudo-picker
  const out = await inPage(
    '<style>#d::picker(select) { background-color: rgb(0, 0, 255) }</style>' +
      '<div id="d" style="background-color: rgb(9, 9, 9)"></div><div id="n"></div>',
    `var d = document.getElementById('d'), n = document.getElementById('n');
     return [getComputedStyle(d, '::picker(select)').backgroundColor,
       getComputedStyle(n, '::PICKER( select )').backgroundColor]
       .concat(['::picker()', '::picker(div)', '::picker( )', '::picker(select)a'].map(function (p) {
         return getComputedStyle(d, p).length;
       }));`,
  );
  assert.deepEqual(out, ['rgb(0, 0, 255)', 'rgba(0, 0, 0, 0)', 0, 0, 0, 0]);
});

test('an at-rule of a name CSS has not is no rule of a sheet, and insertRule takes none', async () => {
  // CSS Syntax 3, 9.2 (WPT's css/cssom/CSSStyleSheet-replace-parse-errors)
  const out = await inPage(
    '<style id="s">p { color: red } @invalid; @nonsense { a { color: red } } @media all { @invalid x; b { color: blue } }</style>',
    `var s = document.getElementById('s').sheet, c = new CSSStyleSheet();
     c.replaceSync('p { color: red } @invalid; @-x-made-up {} div { color: blue }');
     function names(list) { return Array.from(list, function (r) { return r.cssText.split(' ')[0]; }).join(' '); }
     function refused(sheet, text) {
       try { sheet.insertRule(text, 0); return 'taken'; } catch (e) { return e.name; }
     }
     return [names(s.cssRules), names(s.cssRules[1].cssRules), names(c.cssRules),
       refused(s, '@invalid;'), refused(c, '@nonsense {}'), refused(s.cssRules[1], '@invalid {}'),
       refused(c, '@-webkit-keyframes k {}'), s.cssRules.length, c.cssRules.length];`,
  );
  assert.deepEqual(out, [
    'p @media',
    'b',
    'p div',
    'SyntaxError',
    'SyntaxError',
    'SyntaxError',
    'taken',
    2,
    3,
  ]);
});

test('@layer a, b; is a CSSLayerStatementRule with its nameList, and an @layer that names what it may not is no rule', async () => {
  // CSS Cascade 5, 6.4 and 7.2 (WPT's layer-rules-cssom, parsing/layer and
  // layer-rule-invalid-name)
  const out = await inPage(
    '<style id="s">@layer outer.foo,  baz; @layer x { @layer y.z, w; }' +
      ' @layer; @layer 123; @layer a . b; @layer a, b { } @layer - { }</style>',
    `var sheet = document.getElementById('s').sheet;
     var rules = sheet.cssRules;
     var r = [rules.length, rules[0].constructor.name,
       JSON.stringify(rules[0].nameList), Object.isFrozen(rules[0].nameList),
       rules[0].cssText, rules[1].name, rules[1].cssRules[0].nameList.join('|')];
     try { sheet.insertRule('@layer;'); r.push('inserted'); }
     catch (e) { r.push(e.name); }
     return r;`,
  );
  assert.deepEqual(out, [
    2,
    'CSSLayerStatementRule',
    '["outer.foo","baz"]',
    true,
    '@layer outer.foo, baz;',
    'x',
    'y.z|w',
    'SyntaxError',
  ]);
});

test("a page's selector is closed where it ends open, its & is :scope, :is() and :where() forgive what they hold, and a :has() holds no :has()", async () => {
  // CSS Syntax 3, 4.3, CSS Nesting 1, 2 and Selectors 4, 4.2 and 14.1
  // (WPT's missing-right-token, unclosed-constructs, top-level-is-scope,
  // forgiving-selector-list-comma-in-block, is-where-error-recovery and
  // parse-has-disallow-nesting-has-inside-has)
  const out = await inPage(
    '<style>:is(:total-nonsense, #d) { color: rgb(0, 0, 255) }' +
      ' .x:has(.y:has(.z)) { color: rgb(255, 0, 0) }</style>' +
      '<div id="d" class="x" data-a="b"><p class="y"><i class="z">i</i></p>' +
      '<span class="m">m</span></div>',
    `var d = document.getElementById('d');
     var r = [];
     r.push(document.querySelector('div[data-a="b"').id);
     r.push(document.querySelectorAll(':nth-child(1').length > 0);
     r.push(d.querySelectorAll('& > .m').length);
     r.push(d.matches(':is(:unknown(1, .x), #d)'));
     r.push(d.matches(':where(.x[a, .b, #d])'));
     try { document.querySelector('.x:has(.y:has(.z))'); r.push('none thrown'); }
     catch (e) { r.push(e.name); }
     r.push(document.documentElement.matches(':has(:is(:has(*)))'));
     r.push(getComputedStyle(d).color);
     try { document.styleSheets[0].insertRule('.a:has(.b:has(.c)) {}'); r.push('inserted'); }
     catch (e) { r.push(e.name); }
     // an :is() around the inner :has() forgives the entry it is in, and
     // the rule stands, matching nothing (parse-has-forgiving-selector)
     for (var s of [':has(:is(:has(*)))', ':is(:has(:has(*)))', '.x:has(:not(:has(*)))']) {
       try { document.styleSheets[0].insertRule(s + ' { color: rgb(255, 0, 0) }');
         r.push(document.styleSheets[0].cssRules[0].selectorText); }
       catch (e) { r.push(e.name); }
     }
     r.push(getComputedStyle(d).color);
     return r;`,
  );
  assert.deepEqual(out, [
    'd',
    true,
    1,
    true,
    false,
    'SyntaxError',
    false,
    'rgb(0, 0, 255)',
    'SyntaxError',
    ':has(:is(:has(*)))',
    ':is(:has(:has(*)))',
    'SyntaxError',
    'rgb(0, 0, 255)',
  ]);
});

test('selectorText is serialized as CSSOM writes a selector: quoted attribute values, spaced combinators and lists, no comments, An+B clamped', async () => {
  // CSSOM 6.6.4 (WPT's parse-attribute, parse-child, parse-is and
  // attribute-case/cssom), and each An+B term an integer Chrome and WebKit
  // hold (nth-child-large-anplusb-clamp)
  const out = await inPage(
    "<style id=\"s\">[att=val], span[class='e\\'x'] {} div ol>li+p~a {}" +
      ' :is(ul,ol,.list) > [hidden] {} [foo="bar" /**/ I] /* after */ {}' +
      ' :nth-child(100000000000000000000n+3) {}</style>',
    `var rules = document.getElementById('s').sheet.cssRules;
     var r = [];
     for (var i = 0; i < rules.length; i += 1) r.push(rules[i].selectorText);
     rules[0].selectorText = '[a="b"/**/s]>x';
     r.push(rules[0].selectorText);
     return r;`,
  );
  assert.deepEqual(out, [
    '[att="val"], span[class="e\'x"]',
    'div ol > li + p ~ a',
    ':is(ul, ol, .list) > [hidden]',
    '[foo="bar" i]',
    ':nth-child(2147483647n+3)',
    '[a="b" s] > x',
  ]);
});

test('a selectorText takes a namespace prefix its sheet declares, and none it does not', async () => {
  // CSS Namespaces 3, 5 (WPT's css/cssom/CSSStyleRule-set-selectorText-
  // namespace): a query knows no prefix, so every one was refused
  const out = await inPage(
    '<style id="s">@namespace url(http://www.w3.org/1999/xhtml); @namespace svg url(http://www.w3.org/2000/svg); .none { color: red }</style><svg id="g" class="a"></svg>',
    `var rule = document.getElementById('s').sheet.cssRules[2], r = [];
     function set(text) {
       rule.selectorText = text;
       r.push(rule.selectorText + ' ' + (getComputedStyle(document.getElementById('g')).color === 'rgb(255, 0, 0)'));
     }
     set('svg|*.a ');
     set('.a');
     set('*|*.a');
     set('html|*.a');
     set('svg|svg:is(.a, svg|b), [svg|x="p|q"]');
     return r;`,
  );
  assert.deepEqual(out, [
    'svg|*.a true',
    '.a false',
    '*|*.a true',
    '*|*.a true',
    'svg|svg:is(.a, svg|b), [svg|x="p|q"] true',
  ]);
});

test('a selectorText of a pseudo-element alone is a selector, by itself, in a list and after a combinator', async () => {
  // WPT's css/cssom/CSSStyleRule-set-selectorText
  const out = await inPage(
    '<style id="s">.a { color: red } .p { & .n { color: red } }</style>',
    `var rules = document.getElementById('s').sheet.cssRules, r = [];
     ['::after', ':first-line', '.a, ::before', 'p > ::marker', '.a::after', '::gibberish', '::after,', ''].forEach(function (given) {
       rules[0].selectorText = '.a';
       rules[0].selectorText = given;
       r.push(rules[0].selectorText);
     });
     var nested = rules[1].cssRules[0];
     nested.selectorText = '&::after';
     r.push(nested.selectorText);
     nested.selectorText = '& > ::before';
     r.push(nested.selectorText);
     return r;`,
  );
  assert.deepEqual(out, [
    '::after',
    '::first-line',
    '.a, ::before',
    'p > ::marker',
    '.a::after',
    '.a',
    '.a',
    '.a',
    '&::after',
    '& > ::before',
  ]);
});

test("a rule's selectorText set keeps the rules nested in it, which go on relative to the new selector", async () => {
  // WPT's css-nesting/set-selector-text and invalidation-004: the rule was
  // written back with its own declarations alone
  const out = await inPage(
    '<style id="s">.a { color: rgb(1, 1, 1); & .x { z-index: 1 }' +
      ' @media all { & .y { z-index: 2 } } }</style>' +
      '<div class="a"><p class="x"></p><p class="y"></p></div>' +
      '<div class="b"><p class="x" id="bx"></p><p class="y" id="by"></p></div>',
    `var rule = document.getElementById('s').sheet.cssRules[0];
     rule.selectorText = '.b';
     return [rule.cssRules.length, rule.style.color,
       getComputedStyle(document.getElementById('bx')).zIndex,
       getComputedStyle(document.getElementById('by')).zIndex];`,
  );
  assert.deepEqual(out, [2, 'rgb(1, 1, 1)', '1', '2']);
});

test("a nested rule's selectorText says the & it is relative to", async () => {
  // CSS Nesting 1, 3.2: a nested selector with no `&` is relative to one at
  // its start, which it serializes with (WPT's css-nesting/parsing)
  const out = await inPage(
    '<style id="s">.a { > .b { color: red } .c, &.d, .e & { color: red }' +
      ' @media all { .f { color: red } } }</style>',
    `var rules = document.getElementById('s').sheet.cssRules[0].cssRules;
     return [rules[0].selectorText, rules[1].selectorText,
       rules[2].cssRules[0].selectorText];`,
  );
  assert.deepEqual(out, ['& > .b', '& .c, &.d, .e &', '& .f']);
});

test('declarations after a nested rule are a CSSNestedDeclarations, and a style rule and a grouping rule serialize as CSSOM writes them', async () => {
  // CSS Nesting 1, 3.2 and CSSOM 6.4.2 (WPT's nested-declarations-cssom and
  // serialize-group-rules-with-decls): what a rule holds on a line of its
  // own, as written, never indented again
  const out = await inPage(
    '<style id="s">.a { --a:1; & { --c:1 } --d:1; --e:1;' +
      ' @media screen { color: red; .b { } } } @media print {}</style>',
    `var sheet = document.getElementById('s').sheet;
     var a = sheet.cssRules[0], media = a.cssRules[2];
     return [a.cssRules.length, a.cssRules[1].constructor.name,
       a.cssRules[1].cssText, a.style.cssText, media.cssRules.length,
       media.cssRules[0].constructor.name, media.cssRules[1].cssText,
       a.cssText, sheet.cssRules[1].cssText];`,
  );
  assert.deepEqual(out, [
    3,
    'CSSNestedDeclarations',
    '--d: 1; --e: 1;',
    '--a: 1;',
    2,
    'CSSNestedDeclarations',
    '& .b { }',
    '.a {\n  --a: 1;\n  & { --c: 1; }\n  --d: 1; --e: 1;\n  @media screen {\n  color: red;\n  & .b { }\n}\n}',
    '@media print {\n}',
  ]);
});

test('a CSSNestedDeclarations edited or emptied is written back into the rule that holds it, and its parent after it', async () => {
  // what a page edits of a nested rule is its parent's text too: a rule a
  // sheet put back after an edit had let go of what it holds
  const out = await inPage(
    '',
    `var s = new CSSStyleSheet();
     s.replaceSync('.a { & { } left: 1px; & { } right: 1px; }');
     var a = s.cssRules[0];
     for (var child of a.cssRules) child.style = '';
     var r = [a.cssText];
     a.insertRule('top: 2px;', 2);
     r.push(a.cssRules[2].constructor.name, a.cssText);
     try { a.insertRule('xwidth: 1px;'); r.push('inserted'); }
     catch (e) { r.push(e.name); }
     try { a.insertRule('@font-face {}'); r.push('inserted'); }
     catch (e) { r.push(e.name); }
     try { a.insertRule('% {}'); r.push('inserted'); }
     catch (e) { r.push(e.name); }
     return r;`,
  );
  assert.deepEqual(out, [
    '.a {\n  & { }\n  & { }\n}',
    'CSSNestedDeclarations',
    '.a {\n  & { }\n  & { }\n  top: 2px;\n}',
    'SyntaxError',
    'HierarchyRequestError',
    'SyntaxError',
  ]);
});

test('a NULL and a lone surrogate are U+FFFD to CSS, in a selectorText and in a sheet', async () => {
  // CSS Syntax 3, 3.3 (WPT's css-syntax/input-preprocessing): a NULL made
  // the selector no selector, and a lone surrogate was kept as written
  const out = await inPage(
    '<style id="s">foo { }</style>',
    `var rule = document.getElementById('s').sheet.cssRules[0];
     var r = [];
     var c = String.fromCharCode;
     ['f' + c(0) + 'oo', c(0), 'a' + c(0xd800), c(0xdc00) + 'b'].forEach(function (s) {
       rule.selectorText = 'original';
       rule.selectorText = s;
       r.push(rule.selectorText);
     });
     var sheet = new CSSStyleSheet();
     sheet.replaceSync('x' + c(0) + 'y { }');
     r.push(sheet.cssRules[0].selectorText);
     return r;`,
  );
  assert.deepEqual(out, [
    'f\ufffdoo',
    '\ufffd',
    'a\ufffd',
    '\ufffdb',
    'x\ufffdy',
  ]);
});

test('a list of rules is what CSS Syntax makes of it: no --> before a rule, no rule that reads as a custom property, no nested rule that does not parse', async () => {
  // WPT's cdc-vs-ident-tokens, custom-property-rule-ambiguity and
  // invalid-nested-rules: a `-->` where a rule starts was the rule's
  // selector, a top-level `--x:hover {}` a rule, and a nested rule whose
  // selector does not parse, or a run of declarations none of which does,
  // an item of the rule they are in
  const out = await inPage(
    '<style id="s">\n-->\n--foo { color: blue; }\n.a { }\n--x:hover { }\n' +
      '.b { }\n--y:hover { ] }\n.c { .d <:::> {} & .e {} --z:hover { ] } .f { } }' +
      '</style>',
    `var rules = document.getElementById('s').sheet.cssRules;
     var r = [];
     for (var i = 0; i < rules.length; i += 1) r.push(rules[i].selectorText);
     var c = rules[rules.length - 1].cssRules;
     for (var j = 0; j < c.length; j += 1) r.push(c[j].selectorText);
     return r;`,
  );
  assert.deepEqual(out, ['--foo', '.a', '.b', '.c', '& .e']);
});

test('a selector the cascade does not take makes no rule, and a ::-webkit- pseudo-element is one that matches nothing', async () => {
  // WPT's invalid-pseudos, webkit-pseudo-element and css3-modsel-177a: a
  // name with a vendor's prefix was a pseudo whatever it named, and
  // neither cssRules nor insertRule asked whether a selector was one
  const out = await inPage(
    '<style id="s">p:selection { color: red } :-khtml-drag { color: red }' +
      ' span::-WeBkIt-x, #t { color: rgb(0, 255, 0) } ::-webkitfoo, #t { color: red }' +
      '</style><div id="t"></div>',
    `var sheet = document.getElementById('s').sheet;
     var r = [sheet.cssRules.length, sheet.cssRules[0].selectorText,
       getComputedStyle(document.getElementById('t')).color];
     ['::-apple-attachment-controls-container {}', ':-webkit-full-screen-ancestor {}',
      '::part(p)::target-text {}', 'input::-webkit-inner-spin-button {}'].forEach(function (text) {
       try { sheet.insertRule(text, sheet.cssRules.length); r.push('in'); }
       catch (e) { r.push(e.name); }
     });
     r.push(String(document.querySelector('span::-webkit-x:hover')));
     try { document.querySelector('span::-webkit-x::before'); r.push('found'); }
     catch (e) { r.push(e.name); }
     return r;`,
  );
  assert.deepEqual(out, [
    1,
    'span::-webkit-x, #t',
    'rgb(0, 255, 0)',
    'SyntaxError',
    'SyntaxError',
    'in',
    'in',
    'null',
    'SyntaxError',
  ]);
});

test('a pseudo-element that is a function alone, written bare, makes no rule', async () => {
  // `::part`, `::slotted` and `::highlight` take an argument (CSS Shadow
  // Parts, CSS Scoping 1, CSS Highlight API 1): `::part {}` was a rule
  // (WPT's css/cssom/invalid-pseudo-elements)
  const out = await inPage(
    '<style id="s">::part {} ::slotted {} ::highlight {} ::part(x) {} ::highlight(y) {}</style>',
    `var sheet = document.getElementById('s').sheet;
     var r = Array.from(sheet.cssRules, function (rule) { return rule.selectorText; });
     try { sheet.insertRule('::highlight {}', 0); r.push('in'); }
     catch (e) { r.push(e.name); }
     return r;`,
  );
  assert.deepEqual(out, ['::part(x)', '::highlight(y)', 'SyntaxError']);
});

test("an @scope's start may hold :: in a string, which names no pseudo-element", async () => {
  // WPT's scope-rule-attr-with-colons: an attribute selector's value is
  // text, and the rule stands
  const out = await inPage(
    '<style id="s">@scope ([data-x="::"]) { .a { color: red } }' +
      ' @scope (div::before) { }</style>',
    `var rules = document.getElementById('s').sheet.cssRules;
     return [rules.length, rules[0].constructor.name, rules[0].start];`,
  );
  assert.deepEqual(out, [1, 'CSSScopeRule', '[data-x="::"]']);
});

test('@scope is a CSSScopeRule, with its start and end, whose block takes declarations and whose rules are relative to its root', async () => {
  // CSS Cascade 6, 2.5 (WPT's scope-cssom and at-scope-parsing): an invalid
  // prelude is no rule
  const out = await inPage(
    '<style id="s">@scope (.a)to (.b) { color: red; div { display: block } }' +
      ' @scope { } @scope (div::before) { } @scope (.a) to () { }</style>',
    `var rules = document.getElementById('s').sheet.cssRules;
     var scope = rules[0];
     return [rules.length, scope.constructor.name,
       scope instanceof CSSGroupingRule, scope.start, scope.end,
       rules[1].start, scope.cssRules[1].selectorText, scope.cssText,
       rules[1].cssText];`,
  );
  assert.deepEqual(out, [
    2,
    'CSSScopeRule',
    true,
    '.a',
    '.b',
    null,
    'div',
    '@scope (.a) to (.b) {\n  color: red;\n  div { display: block; }\n}',
    '@scope {\n}',
  ]);
});

test('getComputedStyle answers a unitless line-height as the length it comes to, as all three engines do (rida.dev sized its selection bands from it)', async () => {
  const out = await inPage(
    '<p id="a" style="line-height: 1.5; font-size: 16px">x</p>' +
      '<p id="b" style="line-height: normal">y</p>' +
      '<p id="c" style="line-height: 150%; font-size: 20px">z</p>' +
      '<p id="d" style="line-height: 22px">w</p>',
    `return ['a', 'b', 'c', 'd'].map(function (id) {
       return getComputedStyle(document.getElementById(id)).lineHeight;
     });`,
  );
  assert.deepEqual(out, ['24px', 'normal', '30px', '22px']);
});

test('getComputedStyle keeps six significant digits of a length, as Chrome writes one, and drops float noise', async () => {
  const out = await inPage(
    '<div id="a" style="scroll-margin: 10.4375px 6.5px; width: 33.33333333px; height: calc(0.1px + 0.2px)">x</div>',
    `var s = getComputedStyle(document.getElementById('a'));
     return [s.scrollMargin, s.width, s.height];`,
  );
  assert.deepEqual(out, ['10.4375px 6.5px', '33.3333px', '0.3px']);
});

test('getComputedStyle writes an integer out whole, where a number takes six significant digits', async () => {
  // `order` is an <integer> (CSS Flexbox 1, 5.4), which no exponent says
  // (WPT's `css-flexbox/parsing/order-computed`)
  const out = await inPage(
    '<div id="a" style="order: 1234567; flex-grow: 1234567"></div>' +
      '<div id="b" style="order: -1234567"></div>' +
      '<div id="c" style="order: 2147483647"></div>',
    `var at = function (id) { return getComputedStyle(document.getElementById(id)); };
     return [at('a').order, at('a').flexGrow, at('b').order, at('c').order];`,
  );
  assert.deepEqual(out, ['1234567', '1.23457e+06', '-1234567', '2147483647']);
});

test("a computed style's items are in lexicographical order, a vendor's after the standard ones", async () => {
  // CSSOM 9; WPT's cssom/getComputedStyle-property-order
  const out = await inPage(
    '',
    `var names = Array.from(getComputedStyle(document.documentElement));
     var sorted = names.slice().sort(function (a, b) {
       if ((a[0] === '-') !== (b[0] === '-')) return a[0] === '-' ? 1 : -1;
       return a < b ? -1 : 1;
     });
     return [names.length > 100, names.join() === sorted.join(),
       names.indexOf('display') > names.indexOf('color'),
       // and those composed as they are read among them (WPT's
       // css-overflow/parsing/scroll-markers-computed)
       ['scroll-marker-group', 'scroll-axis-lock', 'pointer-events', 'offset-path']
         .filter((name) => names.indexOf(name) < 0).join(),
       names.length === new Set(names).size];`,
  );
  assert.deepEqual(out, [true, true, true, '', true]);
});

test("a table's client box is its wrapper's, its captions and its grid's border in it, from no border", async () => {
  // CSSOM View 6 over CSS Tables 3's table wrapper box, as Gecko reads it
  // (WPT's cssom-view/table-client-props, table-scroll-props and
  // table-*-client-width-height): what offsetWidth and offsetHeight read
  const out = await inPage(
    '<table id="a" style="width: 20px; height: 30px; border: 3px solid;' +
      ' box-sizing: content-box"><tr><td></td></tr></table>' +
      '<table id="b"><caption style="width: 40px; height: 50px">x</caption></table>' +
      '<table id="c" style="border-collapse: collapse"><tr>' +
      '<td style="border: 8px solid; width: 10px; height: 10px"></td></tr></table>',
    `return ['a', 'b', 'c'].map((id) => {
       var t = document.getElementById(id);
       return [t.clientWidth === t.offsetWidth, t.clientHeight === t.offsetHeight,
         t.clientTop, t.clientLeft, t.scrollWidth === t.offsetWidth, t.clientWidth];
     });`,
  );
  assert.deepEqual(out, [
    [true, true, 0, 0, true, 26],
    [true, true, 0, 0, true, 40],
    [true, true, 0, 0, true, 28],
  ]);
});

test("a table's client box in a vertical flow is read in the page's axes", async () => {
  // its size, on the page already, was turned a second time, and its width
  // read as its height (WPT's css-tables/absolute-tables-001)
  const out = await inPage(
    '<div style="writing-mode:vertical-rl">' +
      '<table id="t" style="border-spacing:0"><tr><td style="padding:0">' +
      '<div style="width:40px;height:30px"></div></td></tr></table></div>',
    `var t = document.getElementById('t');
     return [t.clientWidth, t.clientHeight, t.offsetWidth, t.offsetHeight];`,
  );
  assert.deepEqual(out, [40, 30, 40, 30]);
});

test("an element's offsets are read in its own CSS pixels, its effective zoom taken off", async () => {
  // CSS Viewport 1, 5: a button `min-width: 200px` under `zoom: 2` is
  // 200 wide to a page (WPT's `css-sizing/button-min-width`), where it
  // was 400
  const out = await inPage(
    '<div style="margin:0;zoom:2"><div id="a" style="width:30px;height:10px;' +
      'margin-left:5px"></div></div><div id="b" style="width:30px;height:10px"></div>',
    `var a = document.getElementById('a');
     var b = document.getElementById('b');
     return [a.offsetWidth, a.offsetHeight, b.offsetWidth, b.offsetHeight];`,
  );
  assert.deepEqual(out, [30, 10, 30, 10]);
});

test("an element's offsetParent is the nearest box around it at another zoom, where none nearer is positioned", async () => {
  // as Blink and WebKit have it (WPT's cssom-view/
  // offsetTop-offsetLeft-with-zoom): what is read is in one zoom's pixels
  const out = await inPage(
    '<div id="o" style="position:relative;padding:8px 4px">' +
      '<div id="m"><div id="a" style="zoom:2;margin:0 5px;height:4px"></div></div>' +
      '<div id="z" style="zoom:2;padding:6px"><p id="b" style="margin:0"></p></div></div>',
    `return ['a', 'b'].map(function (id) {
       var e = document.getElementById(id);
       return [e.offsetParent.id, e.offsetLeft, e.offsetTop];
     });`,
  );
  // `b` is at its parent's zoom, and goes on up to what is positioned
  assert.deepEqual(out, [
    ['m', 5, 0],
    ['o', 8, 14],
  ]);
});

test("an element's client box and its scroll are read and set in its own CSS pixels, its effective zoom taken off", async () => {
  // CSS Viewport 1, 5, as its offsets are: a scroller under `zoom: 4` is as
  // wide, and scrolls as far, as one with none, and what a zoomed child of
  // it holds is twice as far (WPT's cssom-view/client-props-zoom and
  // scroll-zoom), where each read four times what was set
  const out = await inPage(
    '<style>.s { width: 50px; height: 50px; overflow: scroll; scrollbar-width: none }' +
      ' .c { width: 100px; height: 120px }</style>' +
      '<div class="s" id="p"><div class="c"></div></div>' +
      '<div class="s" id="z" style="zoom: 4"><div class="c"></div></div>' +
      '<div class="s" id="w"><div class="c" style="zoom: 2"></div></div>' +
      '<div id="k" style="zoom: 2; width: 16px; height: 8px; border: 1px solid"></div>',
    `var p = document.getElementById('p');
     var z = document.getElementById('z');
     var w = document.getElementById('w');
     var k = document.getElementById('k');
     z.scrollTo(30, 40);
     return [z.clientWidth, z.clientHeight, z.scrollWidth, z.scrollHeight,
       z.scrollLeft, z.scrollTop, p.scrollHeight, w.scrollHeight,
       k.clientWidth, k.clientHeight, k.clientTop];`,
  );
  assert.deepEqual(out, [50, 50, 100, 120, 30, 40, 120, 240, 16, 8, 1]);
});

test('setProperty takes its priority in any case and refuses any other, and reads null and undefined as WebIDL converts them', async () => {
  const out = await inPage(
    '<div id="e"></div>',
    `var s = document.getElementById('e').style;
     var r = [];
     s.setProperty('color', 'red', 'ImPoRtAnt');
     r.push(s.getPropertyPriority('color'));
     s.setProperty('color', 'blue', 'high');
     r.push(s.color);
     s.setProperty('color', 'green', undefined);
     r.push(s.color, s.getPropertyPriority('color'));
     s.setProperty('color', 'white', null);
     r.push(s.color);
     s.setProperty('color', undefined);
     r.push(s.color);
     s.color = undefined;
     r.push(s.color);
     s.setProperty('color', null);
     r.push(s.color);
     try { s.opacity = Symbol('1'); } catch (e) { r.push(e.name); }
     return r;`,
  );
  assert.deepEqual(out, [
    'important',
    'red',
    'green',
    '',
    'white',
    'white',
    'white',
    '',
    'TypeError',
  ]);
});

test('setProperty puts a property after the declarations of its logical group of the other mapping logic, and leaves it where it is among its own', async () => {
  // CSSOM 6.7.2, "set a CSS declaration"; WPT's cssom/cssstyledeclaration-setter-logical
  const out = await inPage(
    '<div id="t" style="padding-top: 1px; margin-left: 2px; padding-block-start: 3px; color: red"></div>',
    `var s = document.getElementById('t').style, r = [];
     s.setProperty('margin-left', '4px'); r.push(Array.from(s).join());
     s.setProperty('padding-top', '5px'); r.push(Array.from(s).join());
     s.setProperty('padding-block-start', '6px'); r.push(Array.from(s).join());
     // a shorthand's longhands with one of the other logic between them
     // stay apart, or setting one as it was would undo its move
     var u = document.createElement('div').style;
     u.cssText = 'padding: 1px 2px 3px 4px; padding-inline-start: 5px';
     u.setProperty('padding-top', '1px');
     r.push(Array.from(u).join(), u.getPropertyValue('padding'));
     return r;`,
  );
  assert.deepEqual(out, [
    'padding-top,margin-left,padding-block-start,color',
    'margin-left,padding-block-start,color,padding-top',
    'margin-left,color,padding-top,padding-block-start',
    'padding-right,padding-bottom,padding-left,padding-inline-start,padding-top',
    '1px 2px 3px 4px',
  ]);
});

test("getComputedStyle reads a pseudo-element's name with its escapes", async () => {
  const out = await inPage(
    '<style>#t::before, #t::after { content: ""; display: block; width: 50px }</style><div id="t"></div>',
    `var t = document.getElementById('t');
     return [':bef\\\\oRE', '::\\\\000041fter', '::bef\\\\ore0'].map(function (p) {
       return getComputedStyle(t, p).width;
     });`,
  );
  assert.deepEqual(out, ['50px', '50px', '']);
});

test("getComputedStyle reads a pseudo-element's content as it computes, a hidden element's as much as a shown one's", async () => {
  const out = await inPage(
    '<style>' +
      '#a::before { content: "mobile" } #a::after { content: none }' +
      '#b { display: none } #b::before { content: "Foo" counter(c, upper-roman) open-quote }' +
      '#c::after { content: counters(c, ".") url(http://localhost/x.png) }' +
      '</style><div id="a"></div><div id="b"></div><div id="c"></div>',
    `var cs = function (id, p) { return getComputedStyle(document.getElementById(id), p).content; };
     return [cs('a', '::before'), cs('a', '::after'), cs('a', null), cs('b', '::before'), cs('c', '::after')];`,
  );
  assert.deepEqual(out, [
    '"mobile"',
    'none',
    'normal',
    '"Foo" counter(c, upper-roman) open-quote',
    'counters(c, ".") url("http://localhost/x.png")',
  ]);
});

test("a sticky box's percentage insets read as lengths of its scroll container's content box", async () => {
  const out = await inPage(
    '<div style="overflow: hidden; height: 200px; width: 100px; padding: 8px">' +
      '<div style="height: 50px"><div id="in" style="position: sticky; top: 10%; left: calc(10% + 1px)"></div></div></div>',
    `var cs = function (id) { return getComputedStyle(document.getElementById(id)); };
     return [cs('in').top, cs('in').left, cs('in').bottom];`,
  );
  assert.deepEqual(out, ['20px', '11px', 'auto']);
});

test("a sheet's title is its element's title attribute, and none where that is empty", async () => {
  const out = await inPage(
    '<style id="a" title="Dark"></style><style id="b" title=""></style><style id="c"></style>',
    `var t = function (id) { return document.getElementById(id).sheet.title; };
     var r = [t('a'), t('b'), t('c')];
     document.getElementById('a').setAttribute('title', '');
     r.push(t('a'));
     return r;`,
  );
  assert.deepEqual(out, ['Dark', null, null, null]);
});

test('the style attribute is the declaration block serialized, and a change that changes nothing queues no record', async () => {
  const out = await inPage(
    '<div id="e" style="z-index: 40; invalid"></div>',
    `var e = document.getElementById('e');
     var s = e.style;
     var o = new MutationObserver(function () {});
     o.observe(e, { attributes: true, attributeOldValue: true });
     var r = [];
     var take = function () {
       r.push(o.takeRecords().map(function (m) { return m.oldValue; }));
     };
     s.setProperty('z-index', '40');
     s.removeProperty('position');
     s.setProperty('margin', '');
     take();
     s.removeProperty('z-index');
     r.push(e.getAttribute('style'));
     take();
     s.setProperty('margin', '1px');
     take();
     s.cssText = 'z-index: 33; invalid';
     r.push(e.getAttribute('style'));
     return r;`,
  );
  assert.deepEqual(out, [
    [],
    '',
    ['z-index: 40; invalid'],
    [''],
    'z-index: 33;',
  ]);
});

nodeTest(
  'a media query list is serialized as CSSOM serializes one, a query that is none as not all',
  () => {
    // what Chrome answers: WPT css/mediaqueries/match-media-parsing,
    // aspect-ratio-serialization, mq-invalid-media-type-005 and -layer-002
    const rows: [string, string][] = [
      ['', ''],
      ['  ', ''],
      [' all , ALL ', 'all, all'],
      [' ( color  ', '(color)'],
      ['  color ), ( color', 'not all, (color)'],
      [' , ', 'not all, not all'],
      ['(min-width:0px)', '(min-width: 0px)'],
      ['(aspect-ratio: 1/3)', '(aspect-ratio: 1 / 3)'],
      ['(WIDTH>=600px)', '(width >= 600px)'],
      ['(100px<width<=200px)', '(100px < width <= 200px)'],
      ['(resolution: calc(1x + 2x))', '(resolution: calc(3dppx))'],
      ['all and (orientation)', '(orientation)'],
      ['NOT Screen and (color)', 'not screen and (color)'],
      ['only screen', 'only screen'],
      ['only (orientation)', 'not all'],
      ['not not (orientation)', 'not all'],
      ['(a) and (b) or (c)', 'not all'],
      ['(a) and not (b)', 'not all'],
      ['(a) or ((b) and (not (c)))', '(a) or ((b) and (not (c)))'],
      ['not and', 'not all'],
      ['layer', 'not all'],
      ['screen and (foo: layer(bar))', 'screen and (foo: layer(bar))'],
      ['(0px : width : 0px)', '(0px : width : 0px)'],
      ['foo(bar)', 'foo(bar)'],
      ['(prefers-bold-text: BOLD)', '(prefers-bold-text: bold)'],
    ];
    assert.deepEqual(
      rows.map(([query]) => [query, mediaListText(query)]),
      rows,
    );
  },
);

test("matchMedia's media and a @media rule's conditionText are the list as CSSOM serializes it", async () => {
  const out = await inPage(
    '<style id="s">@media (min-width:0px) { @media not and { p { color: red } } }</style>',
    `var outer = document.getElementById('s').sheet.cssRules[0];
     return [matchMedia(' ( color  ').media, outer.conditionText,
       outer.cssRules[0].conditionText, outer.media.mediaText];`,
  );
  assert.deepEqual(out, [
    '(color)',
    '(min-width: 0px)',
    'not all',
    '(min-width: 0px)',
  ]);
});

test("an @import's prelude reads as its URL, its layer, its supports() and its media, a layer inside a condition naming none", async () => {
  const preludes = [
    '"a.css" layer screen, print',
    "url('q\"q') layer(foo.bar) supports(display: grid) screen",
    'url( b.css ) supports((font-family: layer))',
    '"c.css" screen and (foo: layer(bar))',
    // a `layer()` with no layer's name in it is a query of the media list
    // that never holds, and takes what follows it with it
    '"d.css" layer() screen, print',
    '"e.css" layer(foo bar) supports((display: grid)) screen',
  ];
  const out = await inPage(
    '<style id="s"></style>',
    `var sheet = document.getElementById('s').sheet;
     return ${JSON.stringify(preludes)}.map(function (p) {
       while (sheet.cssRules.length) sheet.deleteRule(0);
       sheet.insertRule('@import ' + p + ';', 0);
       var r = sheet.cssRules[0];
       return [r.href, r.layerName, r.supportsText, r.media.mediaText, r.cssText];
     });`,
  );
  assert.deepEqual(out, [
    [
      'a.css',
      '',
      null,
      'screen, print',
      '@import url("a.css") layer screen, print;',
    ],
    [
      'q"q',
      'foo.bar',
      'display: grid',
      'screen',
      '@import url("q\\"q") layer(foo.bar) supports(display: grid) screen;',
    ],
    [
      'b.css',
      null,
      '(font-family: layer)',
      '',
      '@import url("b.css") supports((font-family: layer));',
    ],
    [
      'c.css',
      null,
      null,
      'screen and (foo: layer(bar))',
      '@import url("c.css") screen and (foo: layer(bar));',
    ],
    [
      'd.css',
      null,
      null,
      'not all, print',
      '@import url("d.css") not all, print;',
    ],
    ['e.css', null, null, 'not all', '@import url("e.css") not all;'],
  ]);
});

test('all in a declaration block sets every property it covers, and reads as its keyword only while none is declared after it', async () => {
  const out = await inPage(
    '<div id="e"></div>',
    `var s = document.getElementById('e').style;
     var r = [];
     var read = function (text) {
       s.cssText = text;
       return [s.getPropertyValue('all'), s.width, s.direction, s.cssText];
     };
     r.push(read('width: 50px; direction: rtl; all: revert'));
     r.push(read('all: revert; width: 50px'));
     r.push(read('all: revert; width: 50px; all: unset'));
     r.push(read('all: inherit; height: inherit'));
     s.cssText = 'width: 50px; color: green; direction: rtl';
     s.removeProperty('all');
     r.push([s.width, s.color, s.direction]);
     s.setProperty('all', 'initial');
     r.push([s.getPropertyValue('all'), s.color, s.cssText]);
     s.setProperty('color', 'red');
     r.push([s.getPropertyValue('all'), s.color, s.width]);
     return r;`,
  );
  assert.deepEqual(out, [
    ['revert', 'revert', 'rtl', 'direction: rtl; all: revert;'],
    ['', '50px', '', 'all: revert; width: 50px;'],
    ['unset', 'unset', '', 'all: unset;'],
    ['inherit', 'inherit', '', 'all: inherit;'],
    ['', '', 'rtl'],
    ['initial', 'initial', 'direction: rtl; all: initial;'],
    ['', 'red', 'initial'],
  ]);
});

test('insertRule refuses a selector whose namespace prefix the sheet does not declare', async () => {
  // CSS Namespaces 3, 5: such a rule is invalid, and a sheet's parse drops
  // it (WPT's css/cssom/at-namespace); `*|`, `|`, `|=` and a declared
  // prefix stand
  const out = await inPage(
    '<style id="a">@namespace svg url(http://www.w3.org/2000/svg); div {}</style>',
    `var a = document.getElementById('a').sheet;
     function name(text) { try { a.insertRule(text, a.cssRules.length); return 'ok'; } catch (e) { return e.name; } }
     return ['myhtml|div {}', '[x|a] {}', 'svg|rect {}', '*|div {}', '|div {}', '[a|=b] {}', '[title="a|b"] {}'].map(name);`,
  );
  assert.deepEqual(out, [
    'SyntaxError',
    'SyntaxError',
    'ok',
    'ok',
    'ok',
    'ok',
    'ok',
  ]);
});

test('an @import and a @namespace are rules only where CSS lets them stand, and insertRule keeps them there', async () => {
  // CSSOM 6.4.2 and 6.4.3: WPT's at-namespace, insertRule-import-no-index,
  // delete-namespace-rule-when-child-rule-exists, nested-import-namespace-
  // invalid and import-namespace-invalid-prelude
  const out = await inPage(
    '<style id="a">@import url("data:text/css,"); @namespace svg url(http://x);</style>' +
      '<style id="b">@charset "x"; @import ; @namespace foo bar; @media all { @import "data:text/css,"; p {} } i {} @import "data:text/css,";</style>',
    `var r = [];
     function name(f) { try { f(); return 'ok'; } catch (e) { return e.name; } }
     var a = document.getElementById('a').sheet;
     r.push(a.cssRules.length, a.cssRules[1].cssText);
     r.push(name(function () { a.insertRule('p {}', 0); }));
     r.push(name(function () { a.insertRule('@import "x.css";', 2); }));
     r.push(name(function () { a.insertRule('@namespace url(y);', 0); }));
     r.push(a.insertRule('p {}', 2), a.cssRules.length);
     r.push(name(function () { a.insertRule('@namespace z url(z);', 2); }));
     r.push(name(function () { a.deleteRule(1); }));
     var b = document.getElementById('b').sheet;
     r.push(b.cssRules.length, b.cssRules[0].cssRules.length);
     r.push(name(function () { b.insertRule('@charset "y";', 0); }));
     r.push(name(function () { new CSSStyleSheet().insertRule('@import "x.css";'); }));
     return r;`,
  );
  assert.deepEqual(out, [
    2,
    '@namespace svg url("http://x");',
    'HierarchyRequestError',
    'HierarchyRequestError',
    'HierarchyRequestError',
    2,
    3,
    'InvalidStateError',
    'InvalidStateError',
    2,
    1,
    'SyntaxError',
    'SyntaxError',
  ]);
});

test("a rule list is the same object across edits, and a rule taken out is no sheet's", async () => {
  // CSSOM 6.4.2 (`[SameObject]`) and 6.4.3, "remove a CSS rule": WPT's
  // CSSGroupingRule-cssRules, CSSStyleSheet-replace-detach-old-rules and
  // cssimportrule-parent
  const out = await inPage(
    '<style id="s">@import "data:text/css,b{}" screen; @media all { a {} }</style>',
    `var r = [];
     var c = new CSSStyleSheet();
     var list = c.cssRules;
     c.replaceSync('@media all { p { color: red } }');
     var media = c.cssRules[0], inner = media.cssRules[0];
     r.push(list === c.cssRules, media.cssRules === media.cssRules);
     media.cssRules.mark = 'm';
     // a list read before an insert lists the new rule
     r.push(media.cssRules[media.insertRule('.x {}', 0)].selectorText);
     r.push(c.cssRules[c.insertRule('.y {}', 1)].selectorText);
     c.deleteRule(1);
     r.push(media.cssRules.mark, media.cssRules.length, c.cssRules[0] === media);
     c.replaceSync('div {}');
     r.push(list === c.cssRules, media.parentStyleSheet, inner.parentStyleSheet);
     var d = new CSSStyleSheet();
     d.replaceSync('a {} b {}');
     var b = d.cssRules[1];
     d.deleteRule(1);
     r.push(b.parentStyleSheet, d.cssRules.length);
     var s = document.getElementById('s').sheet;
     var imp = s.cssRules[0], first = s.cssRules[1], child = imp.styleSheet;
     r.push(imp.media === child.media, child.cssRules.length);
     r.push(child.parentStyleSheet === s);
     s.insertRule('i {}', 1);
     r.push(s.cssRules[2] === first);
     s.deleteRule(2);
     r.push(first.parentStyleSheet);
     s.deleteRule(0);
     r.push(child.parentStyleSheet);
     return r;`,
  );
  assert.deepEqual(out, [
    true,
    true,
    '.x',
    '.y',
    'm',
    2,
    true,
    true,
    null,
    null,
    null,
    1,
    true,
    1,
    true,
    true,
    null,
    null,
  ]);
});

test('field-sizing is a property a page asks for, reads and sets, as Chrome has it', async () => {
  // CSS Basic UI 4, 5.1: `fixed` or `content`, not inherited
  const out = await inPage(
    '<style>.c{field-sizing:content}</style>' +
      '<form class="c"><input id="a"></form><textarea id="b" class="c"></textarea>',
    `var a = document.getElementById('a'), b = document.getElementById('b');
     var out = [
       CSS.supports('field-sizing: content'),
       CSS.supports('field-sizing', 'fixed'),
       CSS.supports('field-sizing: auto'),
       CSS.supports('field-sizing: content fixed'),
       getComputedStyle(a).fieldSizing,
       getComputedStyle(b).getPropertyValue('field-sizing'),
     ];
     a.style.fieldSizing = 'CONTENT';
     out.push(a.style.fieldSizing, a.style.cssText, getComputedStyle(a).fieldSizing);
     a.style.fieldSizing = 'auto';
     out.push(a.style.fieldSizing);
     a.style.fieldSizing = 'inherit';
     out.push(getComputedStyle(a).fieldSizing);
     return out;`,
  );
  assert.deepEqual(out, [
    true,
    true,
    false,
    false,
    'fixed',
    'content',
    'content',
    'field-sizing: content;',
    'content',
    'content',
    'content',
  ]);
});

test('a nested rule whose selectors do not parse splits no declarations, as a block in a declaration makes it one', async () => {
  // CSS Syntax 3, "consume a block's contents", csswg-drafts#9317: WPT's
  // var-with-blocks. `color: var(--x) { }` is a bad declaration and then
  // a rule of no selector, and what follows it was a CSSNestedDeclarations
  const out = await inPage(
    '<style id="s">.a { color: rgb(2, 2, 2); color: var(--x) { };' +
      ' background-color: rgb(1, 1, 1); }' +
      '.b { color: rgb(2, 2, 2); color: x { var(--x) }; margin-left: 1px;' +
      ' & .c {} padding-left: 2px; }</style>',
    `var rules = document.getElementById('s').sheet.cssRules;
     var a = rules[0], b = rules[1];
     return [rules.length, a.style.color, a.style.backgroundColor,
       a.cssRules.length, b.style.marginLeft, b.cssRules.length,
       b.cssRules[0].selectorText, b.cssRules[1].style.paddingLeft];`,
  );
  assert.deepEqual(out, [
    2,
    'rgb(2, 2, 2)',
    'rgb(1, 1, 1)',
    0,
    '1px',
    2,
    '& .c',
    '2px',
  ]);
});

test('an at-rule that may not stand in a block splits no declarations, in a style rule and in an @page', async () => {
  // CSS Syntax 3, "consume a block's contents": WPT's
  // at-rule-in-declaration-list. In a style rule `@at {}` and `@at at;` are
  // dropped, where what followed was a CSSNestedDeclarations; in an @page
  // the declaration after `@at {}` was read as one named `@at {} margin-top`
  const out = await inPage(
    '<style id="s">.a { @at {} color: rgb(1, 1, 1); }' +
      '.b { @at at; color: rgb(2, 2, 2); @media all { } margin-left: 3px; }' +
      '@page { @at {} margin-top: 20px; @top-left { content: "x" } margin-bottom: 4px; }' +
      '</style>',
    `var rules = document.getElementById('s').sheet.cssRules;
     var a = rules[0], b = rules[1], page = rules[2];
     return [a.style.color, a.cssRules.length, b.style.color,
       b.cssRules.length, b.cssRules[1].style.marginLeft,
       page.style.marginTop, page.style.marginBottom];`,
  );
  assert.deepEqual(out, [
    'rgb(1, 1, 1)',
    0,
    'rgb(2, 2, 2)',
    2,
    '3px',
    '20px',
    '4px',
  ]);
});

test('a vertical tab after a selector makes it none, for selectorText and a query, where it was trimmed off as white space', async () => {
  // CSS Syntax 3, 4.2: WPT's inclusive-ranges. U+000B is no CSS white
  // space, and JavaScript's trim, and a query's list of type names, read
  // `foo\v` as `foo`
  const out = await inPage(
    '<style id="s">p { color: rgb(1, 1, 1); }</style>',
    `var rule = document.getElementById('s').sheet.cssRules[0];
     rule.selectorText = 'foo' + String.fromCharCode(11);
     var kept = rule.selectorText;
     var thrown = '';
     try { document.querySelector('p' + String.fromCharCode(11)); }
     catch (e) { thrown = e.name; }
     rule.selectorText = ' q' + String.fromCharCode(12);
     return [kept, thrown, rule.selectorText];`,
  );
  assert.deepEqual(out, ['p', 'SyntaxError', 'q']);
});

test('white-space is the shorthand of its collapse, wrap and trim, in el.style and as it computes', async () => {
  const out = await inPage(
    '<p id="t"></p>',
    `const s = t.style, read = () =>
       [getComputedStyle(t).whiteSpace, getComputedStyle(t).whiteSpaceTrim];
     const out = [];
     s.whiteSpace = 'nowrap discard-inner';
     out.push(read());
     // set again, it takes back the longhands before it
     s.whiteSpace = 'pre';
     out.push(read());
     s.whiteSpaceTrim = 'discard-before';
     out.push(read());
     s.whiteSpace = 'normal';
     out.push(read());
     s.whiteSpaceTrim = 'discard-after';
     out.push(read());
     return out;`,
  );
  assert.deepEqual(out, [
    ['nowrap discard-inner', 'discard-inner'],
    ['pre', 'none'],
    // a trim stands beside the two longhands' own keywords alone
    ['preserve nowrap discard-before', 'discard-before'],
    ['normal', 'none'],
    ['discard-after', 'discard-after'],
  ]);
});

test("a gap rule's inset is held to its grammar as el.style sets it", async () => {
  const out = await inPage(
    '<div id="t"></div>',
    `const read = [];
    for (const p of ['column-rule-inset', 'row-rule-inset', 'rule-inset']) {
      for (const v of ['auto', '10', '10px 10px 20px', '10px 20px / 30px -10px']) {
        t.style.removeProperty(p);
        t.style.setProperty(p, v);
        read.push(t.style.getPropertyValue(p));
      }
    }
    return read;`,
  );
  const each = ['', '', '', '10px 20px / 30px -10px'];
  assert.deepEqual(out, [...each, ...each, ...each]);
});

test('a single-axis scroll container scrolls nothing on the axis it clips, and a sticky box in it sticks to the scroller outside it there', async () => {
  // CSS Overflow 4, 3.1; each number is Chrome 158's
  const page = await scriptedPage(
    `<style>
    #s{width:200px;height:100px;overflow-x:auto;overflow-y:clip}
    #c{width:400px;height:300px}
    #o{width:300px;height:200px;overflow:auto}
    #i{width:200px;height:100px;overflow-x:clip;overflow-y:auto}
    #st{position:sticky;top:0;left:0;width:20px;height:20px}
    </style>
    <div id=s><div id=c><div id=t style="position:relative;left:300px;top:250px;width:10px;height:10px"></div></div></div>
    <div id=o><div style="height:600px;width:600px"><div style="height:120px"></div>
    <div id=i><div id=st></div><div style="height:400px;width:400px"></div></div></div></div>
    <div style="overflow:hidden;width:200px;height:150px">
    <div style="overflow:hidden clip;width:120px;height:80px">
    <div id=u style="position:sticky;inset:50% calc(20% + 5px) 20% 60%"></div></div></div>
    <script>
    var s = document.getElementById('s'), o = document.getElementById('o');
    var i = document.getElementById('i'), st = document.getElementById('st');
    var out = [getComputedStyle(s).overflow, s.scrollWidth, s.scrollHeight];
    s.scrollTo(50, 50); out.push(s.scrollLeft, s.scrollTop);
    s.scrollTop = 30; out.push(s.scrollTop);
    s.scrollTo(0, 0); document.getElementById('t').scrollIntoView();
    out.push(s.scrollLeft, s.scrollTop);
    o.scrollTo(40, 0); i.scrollTo(0, 50);
    out.push(st.getBoundingClientRect().x - i.getBoundingClientRect().x,
      st.getBoundingClientRect().y - i.getBoundingClientRect().y);
    // a percentage is of what scrolls on its own axis (WPT's css-position/
    // sticky/position-sticky-single-axis-used-values)
    var used = getComputedStyle(document.getElementById('u'));
    out.push(used.top, used.right, used.bottom, used.left);
    console.log('out ' + JSON.stringify(out));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    ...['auto clip', 400, 300, 50, 0, 0, 110, 0, 40, 0],
    ...['75px', '29px', '30px', '72px'],
  ]);
});

test("a rule's sizes, margins and insets of nought read back as lengths, in a group rule as at the top", async () => {
  // CSSOM 6.7.2, as `el.style` keeps them (WPT's css-conditional/js/001):
  // a block kept them as written
  const out = await inPage(
    '<style id="s">dfn { width: 0; margin-left: 0; top: 0 }' +
      '@supports (padding: 0) { br { height: 0 } }</style>',
    `var rules = document.getElementById('s').sheet.cssRules;
     var e = document.createElement('div');
     e.style.width = '0';
     return [rules[0].cssText, rules[1].cssRules[0].cssText, e.style.width];`,
  );
  assert.deepEqual(out, [
    'dfn { width: 0px; margin-left: 0px; top: 0px; }',
    'br { height: 0px; }',
    '0px',
  ]);
});

test('an escaped space at the end of a ::part() name is kept as the selector is serialized', async () => {
  // CSSOM 6.7.2 (WPT css-shadow/part/serialization): the space after
  // the backslash was taken for one just inside the bracket
  const out = await inPage(
    '<style id="s">::part(   bar\\    ) {} ::part( -foo  bar    ) {}</style>',
    `var rules = document.getElementById('s').sheet.cssRules;
     return [rules[0].selectorText, rules[1].selectorText];`,
  );
  assert.deepEqual(out, ['::part(bar\\ )', '::part(-foo bar)']);
});

test('a calculation where an <integer> is taken is rounded to one, and a number token in scientific notation is none', async () => {
  // CSS Values 4, 10.9 (WPT's calc-rounds-to-integer): grid-row, max-lines
  // and the hyphenation limits refused a calc(), steps() took `1e1` and
  // refused `calc(10.1)`
  const out = await inPage(
    '<div id="e"></div>',
    `var e = document.getElementById('e'), cs = getComputedStyle(e), r = [];
     [['grid-row', 'calc(10.1)'], ['max-lines', 'calc(1e1)'],
      ['hyphenate-limit-lines', 'calc(1.1e1)'],
      ['transition-timing-function', 'steps(calc(10.1))'],
      ['transition-timing-function', 'steps(1e1)']].forEach(function (pair) {
       e.removeAttribute('style');
       e.style.setProperty(pair[0], pair[1]);
       r.push(cs.getPropertyValue(pair[0]));
     });
     return r;`,
  );
  assert.deepEqual(out, ['10', '10', '11', 'steps(10)', 'ease']);
});

test('a media rule and a supports rule say whether their condition holds, and CSS.supports() takes one argument', async () => {
  // CSS Conditional 5, 6 (WPT's css-conditional/idlharness): neither had
  // a `matches`, and `supports` was a function of no parameters
  const out = await inPage(
    '<style id="s">@media all { a {} } @media not all { b {} } @supports (color: red) { c {} } @supports (display: nonsense) { d {} }</style>',
    `var rules = document.querySelector('style#s').sheet.cssRules;
     return [rules[0].matches, rules[1].matches, rules[2].matches, rules[3].matches, 'matches' in CSSMediaRule.prototype, CSS.supports.length];`,
  );
  assert.deepEqual(out, [true, false, true, false, true, 1]);
});

test("a style's background-position is read from its axes and sets them, and a background's position is theirs", async () => {
  const out = await inPage(
    '<div id="e"></div>',
    `var e = document.getElementById('e'), r = [];
     e.style.backgroundPosition = 'left 10px top 20px';
     r.push(e.style.backgroundPositionX, e.style.backgroundPositionY, e.style.cssText, e.style.length);
     e.style.backgroundPositionX = 'right 5px';
     r.push(e.style.backgroundPosition);
     e.style.backgroundPosition = '';
     r.push(e.style.length);
     e.style.background = 'url(a.png) 10px 20px / 30px 40px no-repeat';
     r.push(e.style.backgroundPosition, e.style.backgroundPositionY);
     e.style.backgroundPositionY = 'bottom';
     r.push(e.style.background);
     return r;`,
  );
  assert.deepEqual(out, [
    'left 10px',
    'top 20px',
    'background-position: left 10px top 20px;',
    2,
    'right 5px top 20px',
    0,
    '10px 20px',
    '20px',
    'url("a.png") 10px bottom / 30px 40px no-repeat',
  ]);
});

test('a shorthand declared with a var() reads as written only while no later declaration sets a longhand of it', async () => {
  // CSSOM 6.7.2 (WPT's variable-reference-shorthands, border-shorthand-
  // keyword): it read back its var() whatever came after it
  const out = await inPage(
    '<div id="a" style="margin: var(--p); margin-top: 10px"></div><div id="b" style="margin: var(--p) !important; margin-top: 10px"></div><div id="c"></div>',
    `var c = document.getElementById('c');
     c.style.borderBottom = 'var(--w, 1px)';
     c.style.borderColor = 'rgba(117,117,117,1)';
     return [document.getElementById('a').style.margin, document.getElementById('b').style.margin, c.style.borderBottom, c.style.borderColor];`,
  );
  assert.deepEqual(out, ['', 'var(--p)', '', 'rgb(117, 117, 117)']);
});

test('scroll-state(scrolled) keeps the way an axis went last through a scroll along the other', async () => {
  // CSS Conditional 5, 3.2.6 (WPT's scroll-state-scrolled-hv): a scroll
  // down cleared that the container had been scrolled right
  const page = await scriptedPage(
    `<style>
       #s { width: 100px; height: 100px; overflow: scroll; container-type: scroll-state }
       #f { width: 400px; height: 400px }
       #t { --x: no; @container scroll-state(scrolled: right) { --x: yes } }
     </style>
     <div id="s"><div id="f"><div id="t"></div></div></div>
     <script>(async () => {
       const frames = () => new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go)));
       const s = document.getElementById('s');
       s.scrollBy(50, 0);
       await frames();
       s.scrollBy(0, 50);
       await frames();
       console.log('out ' + getComputedStyle(document.getElementById('t')).getPropertyValue('--x'));
     })();</script>`,
  );
  const out = await page.until('out');
  page.result.unmount();
  assert.strictEqual(out.trim(), 'yes');
});

test('a property no browser has is no declaration of a style attribute, whatever its value', async () => {
  // CSS Syntax 3, 5.4.6 (WPT's variable-cssText, style-set-cssText): it
  // was kept, with a var() or not
  const out = await inPage(
    `<div id="a" style="expando: red; width: 1px"></div>
     <div id="b" style="expando: var(--p); --x: 1"></div>`,
    `return [
       document.getElementById('a').style.cssText,
       document.getElementById('b').style.cssText,
     ];`,
  );
  assert.deepStrictEqual(out, ['width: 1px;', '--x: 1;']);
});

test('an SVG element that declares itself a size container is the container a size query finds, and never matches', async () => {
  // CSS Conditional 5 (WPT's never-match-container): a drawing's elements
  // have no style of their own, and the query went past the <g> to the
  // div around the drawing
  const out = await inPage(
    `<style>
       #o { width: 100px; container-type: inline-size }
       #g { container-type: inline-size }
       @container (width >= 0px) { #a, #b { fill: red } }
     </style>
     <div id="o"><svg><g id="g"><text id="a">x</text></g><g><text id="b">y</text></g></svg></div>`,
    `return [
       getComputedStyle(document.getElementById('a')).fill,
       getComputedStyle(document.getElementById('b')).fill,
     ];`,
  );
  assert.deepStrictEqual(out, ['rgb(0, 0, 0)', 'rgb(255, 0, 0)']);
});

test('a script that sets a line clamp sets its longhands, whichever name it was set by before', async () => {
  // kept beside its longhands, `-webkit-line-clamp: none` left the block
  // clamped (WPT's webkit-line-clamp-computed)
  const out = await inPage(
    '<div id="t"></div>',
    `const t = document.getElementById('t'), out = [];
     const show = () => out.push([
       t.style.cssText,
       getComputedStyle(t).webkitLineClamp,
       getComputedStyle(t).maxLines,
       t.style.webkitLineClamp,
     ]);
     t.style.webkitLineClamp = '1'; show();
     t.style.blockEllipsis = 'no-ellipsis'; show();
     t.style.webkitLineClamp = '2'; show();
     t.style.lineClamp = '3'; show();
     t.style.webkitLineClamp = 'none'; show();
     t.style.webkitLineClamp = ''; show();
     t.style.webkitLineClamp = 'var(--n)'; t.style.setProperty('--n', '4'); show();
     return out;`,
  );
  assert.deepStrictEqual(out, [
    ['-webkit-line-clamp: 1;', '1', '1', '1'],
    ['line-clamp: 1 no-ellipsis -webkit-legacy;', '', '1', ''],
    ['-webkit-line-clamp: 2;', '2', '2', '2'],
    ['line-clamp: 3;', '', '3', ''],
    ['line-clamp: none;', 'none', 'auto', 'none'],
    ['', 'none', 'auto', ''],
    ['-webkit-line-clamp: var(--n); --n: 4;', '4', '4', 'var(--n)'],
  ]);
});

test("a var() in a size query's length is the container's, its fallback taken where it is invalid", async () => {
  // w3c/csswg-drafts#8088 (WPT's var-evaluation): the length was read as
  // written, and no length
  const out = await inPage(
    `<style>
       #c { container-type: size; width: 200px; height: 50px; --query: 100px; --invalid: initial }
       @container (width > var(--invalid, var(--query, 500px))) { #t { color: rgb(0, 128, 0) } }
     </style>
     <div id="c"><div id="t">x</div></div>`,
    `return [getComputedStyle(document.getElementById('t')).color];`,
  );
  assert.deepStrictEqual(out, ['rgb(0, 128, 0)']);
});

test('an @page rule keeps a property that does not apply to a page, as any block does', async () => {
  // WPT's css-page/cssom/margin-001
  const page = await scriptedPage(
    '<style>@page { color: red; column-count: 7; margin-left: 1px }</style>' +
      '<script>var s = document.styleSheets[1].cssRules[0].style;' +
      's.setProperty("z-index", "3"); console.log("is " + Array.from(s))</script>',
  );
  assert.equal(
    await page.until('is'),
    'color,column-count,margin-left,z-index',
  );
});

test('a keyframe’s block takes no animation property', async () => {
  const out = await inPage(
    '<style>@keyframes abcd { from { top: 1px } }</style>',
    `var rules = document.styleSheets[1].cssRules, style = rules[0].cssRules[0].style;
     style.setProperty('animation-name', 'none');
     var set = style.cssText;
     style.cssText = 'left: 2px; animation-name: none; animation-timing-function: linear';
     return [set, style.cssText];`,
  );
  assert.deepEqual(out, [
    'top: 1px;',
    'left: 2px; animation-timing-function: linear;',
  ]);
});

test('getComputedStyle keeps min-width auto beside an aspect ratio', async () => {
  const out = await inPage(
    '<div id="a" style="aspect-ratio: 0/1"></div><span id="b" style="aspect-ratio: 1"></span><div id="c"></div><div id="d" style="display:none;aspect-ratio:1"></div>',
    `var read = function (id, name) { return getComputedStyle(document.getElementById(id))[name]; };
     return ['a', 'b', 'c', 'd'].map(function (id) { return read(id, 'minWidth'); });`,
  );
  assert.deepEqual(out, ['auto', 'auto', '0px', '0px']);
});

test('a sheet that failed to load is no page’s to read', async () => {
  const page = await scriptedPage(
    `<link id="l" rel="stylesheet" href="gone.css"><script>
addEventListener('load', function () {
  var sheet = document.getElementById('l').sheet, out = '';
  try { sheet.cssRules; } catch (e) { out = e.name; }
  console.log('out ' + out);
});</script>`,
  );
  assert.equal(await page.until('out'), 'SecurityError');
});

test('the CSSOM’s interfaces ask what they are called on, and a block says as little as it has to', async () => {
  const out = await inPage(
    '<style id="s"></style><p id="t" style="font-family: \'Twisty Tie\', \'34J\'"></p>',
    `var t = document.getElementById('t'), name = function (f) { try { return String(f()); } catch (e) { return e.name; } };
     var family = t.style.fontFamily;
     t.style.cssText = 'font: menu';
     var variant = t.style.fontVariant;
     t.style.cssText = '-webkit-line-clamp: none';
     return [family, variant, t.style.cssText, CSSRule.length, getComputedStyle.length,
       name(function () { return Document.prototype.styleSheets; }),
       name(function () { return HTMLStyleElement.prototype.sheet; }),
       'cssFloat' in CSSStyleProperties.prototype,
       CSSStyleSheet.prototype.replace.call({}, '') instanceof Promise];`,
  );
  assert.deepEqual(out, [
    'Twisty Tie, "34J"',
    '',
    'line-clamp: none;',
    0,
    1,
    'TypeError',
    'TypeError',
    true,
    true,
  ]);
});

test('a column height inherited at another zoom reads as its parent’s, and a trigger’s whole range stays unsaid', async () => {
  // WPT's css-viewport/zoom/explicit-inherit/all-length-properties
  const out = (await inPage(
    '<div style="column-height: 10px; timeline-trigger: --t view() 10px"><div id="a" style="zoom: 3; column-height: inherit; timeline-trigger: inherit"></div></div>',
    `var a = document.getElementById('a'), of = function (el) { var s = getComputedStyle(el); return [s.columnHeight, s.getPropertyValue('timeline-trigger')]; };
     return [of(a), of(a.parentNode)];`,
  )) as [string[], string[]];
  assert.equal(out[0][0], '10px');
  assert.deepEqual(out[0], out[1]);
});

test('an @page rule takes nothing that lays a box out among others', async () => {
  // WPT's css-cascade/declaration-context, where css-page/cssom/margin-001
  // keeps the rest of what does not apply
  const out = await inPage(
    '<style>@page { display: grid; float: left; column-count: 7 }</style>',
    `var s = document.styleSheets[1].cssRules[0].style;
     s.setProperty('display', 'grid'); s.setProperty('position', 'fixed');
     return [s.cssText];`,
  );
  assert.deepEqual(out, ['column-count: 7;']);
});

test('font-variant beside a system font is what the page set of it, and nothing where it set none', async () => {
  // WPT's css-fonts/parsing/font-variant-serialization
  const out = await inPage(
    '<p id="t"></p>',
    `var s = document.getElementById('t').style, out = [];
     s.font = 'menu'; out.push(s.fontVariant);
     s.fontVariantNumeric = 'tabular-nums'; out.push(s.fontVariant);
     s.fontVariant = s.fontVariant; out.push(s.fontVariant);
     s.font = 'menu'; s.fontVariantCaps = 'small-caps';
     s.fontVariantNumeric = 'tabular-nums'; out.push(s.fontVariant);
     return out;`,
  );
  assert.deepEqual(out, [
    '',
    'tabular-nums',
    'tabular-nums',
    'small-caps tabular-nums',
  ]);
});
