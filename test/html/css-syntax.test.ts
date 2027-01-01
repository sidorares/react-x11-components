// <Html> — the CSS parser: rules, selectors, escapes, and what a broken sheet
// keeps.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { act, cleanup, renderX11, screen } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import type { Element } from 'domhandler';
import { Html } from '../../src/index.js';
import {
  importHead,
  parseDeclarations,
  parseStylesheet,
  specificityOf,
} from '../../src/html/css/parse.js';
import {
  parseColor,
  parseLength,
  parseNumber,
} from '../../src/html/css/values.js';
import {
  boxOf,
  findById,
  h,
  metric,
  render,
  renderWithBytes,
  view,
} from './harness.js';
import type { LaidBox } from './harness.js';

afterEach(cleanup);

test('declarations survive semicolons, comments and !important', () => {
  const decls = parseDeclarations(
    'color: red; /* a note; with a semicolon */ margin : 0 auto ; width:50% !important',
  );
  assert.deepStrictEqual(
    decls.map((d) => [d.prop, d.value, d.important]),
    [
      ['color', 'red', false],
      ['margin', '0 auto', false],
      ['width', '50%', true],
    ],
  );
});

test('a value with tens of thousands of open brackets parses, with no frame a bracket', () => {
  // WPT's css-syntax/crashtests/unclosed-open-brackets: a `style` of 60,000
  // open brackets ran the stack out, and the error took the page with it
  const value = '('.repeat(60000) + '";';
  const decls = parseDeclarations(`content: ${value} color: red`);
  assert.strictEqual(decls.length, 1);
  assert.strictEqual(decls[0].prop, 'content');
  const sheet = parseStylesheet(`p { content: ${'['.repeat(60000)} }`);
  assert.ok(Array.isArray(sheet.rules));
});

test('the end of a declaration block closes the brackets its last value leaves open', () => {
  // CSS Syntax 3, 5.4.8: a `style` attribute ending inside a function
  assert.deepStrictEqual(
    parseDeclarations('left: 1px; top: anchor-size(--a1 width').map((d) => [
      d.prop,
      d.value,
    ]),
    [
      ['left', '1px'],
      ['top', 'anchor-size(--a1 width)'],
    ],
  );
  // a bracket in a string is none
  assert.strictEqual(
    parseDeclarations('content: "(" attr(x').at(-1)!.value,
    '"(" attr(x)',
  );
});

test('pseudo-class names and :lang() fold ASCII case only', async () => {
  // CSS 2.1 4.1.3: `:LINK` is `:link`, but a Kelvin sign is no K, where
  // Unicode's lower case makes one of it — and a rule with no pseudo-class
  // CSS knows is dropped
  const { node } = await render(
    '<style>p { color: #0000ff } :LiNk { color: #00ff00 }' +
      ' :lin\u212a { color: #ff0000 } :lang(\u212al) { color: #ff0000 }' +
      ' :lang(KL) { font-style: italic }</style>' +
      '<p><a id="a" href="x">link</a></p><p id="k" lang="kl">kl</p>',
  );
  const el = view(node);
  const style = (id: string) =>
    (boxOf(el, id) as LaidBox & { style: { color: string; fontStyle: string } })
      .style;
  assert.strictEqual(style('a').color, '#00ff00');
  assert.strictEqual(style('k').color, '#0000ff', 'not a K');
  assert.strictEqual(style('k').fontStyle, 'italic', 'but KL is kl');
});

test("a document's language is its meta's, where no element says", async () => {
  // HTML's pragma-set default language: `<meta http-equiv=
  // "content-language">` is the language of what no `lang` covers
  const { node } = await render(
    '<meta http-equiv="content-language" content="fr">' +
      '<style>:lang(fr) { color: #00ff00 } :lang(de) { color: #0000ff }</style>' +
      '<p id="a">a</p><div lang="de"><p id="b">b</p></div>',
  );
  const el = view(node);
  const color = (id: string) =>
    (boxOf(el, id) as LaidBox & { style: { color: string } }).style.color;
  assert.strictEqual(color('a'), '#00ff00', "the document's");
  assert.strictEqual(color('b'), '#0000ff', "an element's own wins");
});

test("the document's language follows a meta a stream brings and one an application changes", async () => {
  // what the meta said was kept by the document for good: a `:lang()` asked
  // before the chunk that brought it in answered no language from then on,
  // and so did one asked before an application gave it another and called
  // refresh()
  const sheet =
    '<style>:lang(fr) { color: #00ff00 } :lang(de) { color: #0000ff }</style>';
  const doc = (source: string) =>
    h(
      'box',
      { style: { width: 300 } },
      h(Html, { source, partial: true, 'data-testname': 'doc' }),
    );
  const head = sheet + '<p id="a">a</p>';
  const result = await renderX11(doc(head), { backend: 'mock' });
  const el = () => view(screen.getByTestName('doc') as DrawnNode);
  const color = (id: string): string => {
    el().textContent();
    return (boxOf(el(), id) as LaidBox & { style: { color: string } }).style
      .color;
  };
  assert.notStrictEqual(color('a'), '#00ff00');
  const more =
    head + '<meta id="m" http-equiv="content-language" content="fr">';
  await act(() => result.rerender(doc(more)));
  assert.strictEqual(color('a'), '#00ff00', 'the meta the chunk brought');
  const meta = findById(el().document, 'm') as unknown as Element;
  meta.attribs.content = 'de';
  el().touchDocument();
  await act();
  assert.strictEqual(color('a'), '#0000ff', 'and the language it was given');
});

test("a document's language is its response's Content-Language, where nothing in it says", async () => {
  // HTML 3.2.6.2: after a `lang` and the pragma-set default language, the
  // language the response came in says; a header that lists two says the
  // first, as two headers joined do (WPT's the-lang-attribute-011)
  const sheet =
    '<style>:lang(fr) { color: #00ff00 } :lang(de) { color: #0000ff }</style>';
  const doc = (source: string, headers: [string, string][]) =>
    h(
      'box',
      { style: { width: 300 } },
      h(Html, { source, headers, 'data-testname': 'doc' }),
    );
  const color = (id: string): string =>
    (
      boxOf(view(screen.getByTestName('doc') as DrawnNode), id) as LaidBox & {
        style: { color: string };
      }
    ).style.color;
  const source = sheet + '<p id="a">a</p><div lang="de"><p id="b">b</p></div>';
  const result = await renderX11(doc(source, [['Content-Language', 'fr']]), {
    backend: 'mock',
  });
  assert.strictEqual(color('a'), '#00ff00', "the response's");
  assert.strictEqual(color('b'), '#0000ff', "an element's own wins");
  await act(() =>
    result.rerender(doc(source, [['content-language', 'de, fr']])),
  );
  assert.strictEqual(color('a'), '#0000ff', 'of two languages, the first');
  await act(() =>
    result.rerender(
      doc(source, [
        ['content-language', 'fr'],
        ['content-language', 'de'],
      ]),
    ),
  );
  assert.strictEqual(color('a'), '#00ff00', 'of two headers, the first');
  await act(() =>
    result.rerender(
      doc('<meta http-equiv="content-language" content="de">' + source, [
        ['Content-Language', 'fr'],
      ]),
    ),
  );
  assert.strictEqual(color('a'), '#0000ff', "a meta's comes first");
});

test("a meta inside a <template> does not set the document's language", async () => {
  // the last pragma would win, but a <template>'s content is no part of
  // the document
  const { node } = await render(
    '<meta http-equiv="content-language" content="fr">' +
      '<template><meta http-equiv="content-language" content="de"></template>' +
      '<style>:lang(fr) { color: #00ff00 } :lang(de) { color: #0000ff }</style>' +
      '<p id="a">a</p>',
  );
  const el = view(node);
  const color = (boxOf(el, 'a') as LaidBox & { style: { color: string } }).style
    .color;
  assert.strictEqual(color, '#00ff00');
});

test('an attribute operator needs a value, and an empty word is none', async () => {
  // `[title~=]` is no selector, and takes its group (CSS 2.1 4.1.7); and
  // `[title~=""]` represents nothing (Selectors 3, 6.3.1), where it was
  // taken for the empty word between two spaces
  const { node } = await render(
    '<style>p { color: #00ff00 } [title~=], p.a { color: #ff0000 }' +
      ' [title~=""] { color: #ff0000 }</style>' +
      '<p id="a" class="a">a</p><p id="b" title=" ">b</p>' +
      '<p id="c" title="">c</p>',
  );
  const el = view(node);
  const color = (id: string) =>
    (boxOf(el, id) as LaidBox & { style: { color: string } }).style.color;
  assert.deepStrictEqual(['a', 'b', 'c'].map(color), [
    '#00ff00',
    '#00ff00',
    '#00ff00',
  ]);
});

test("an attribute selector's value is a name or a string, and one flag may follow it, escaped or not", async () => {
  // Selectors 4, 6.3 (WPT's selectors/attribute-selectors/attribute-case/
  // syntax): anything in the brackets was one, and an escaped flag none
  const rules = (selector: string): number =>
    parseStylesheet(`${selector} { color: red }`).rules.length;
  const flags = ['i', 'S', '/**/ i /**/', '\\i', '\\69', '\\53 ', ''];
  for (const flag of flags) {
    assert.strictEqual(rules(`[a='b' ${flag}]`), 1, flag);
    assert.strictEqual(rules(`[a=b ${flag}]`), 1, flag);
  }
  assert.strictEqual(rules("[a='b'i]"), 1);
  const none = [
    'i i',
    'ii',
    'j',
    '\\\\i',
    '(i)',
    '[i]',
    '{i}',
    '1',
    "'i'",
    ',i',
    '|i',
    '*',
  ];
  for (const flag of none) {
    assert.strictEqual(rules(`[a='b' ${flag}]`), 0, flag);
  }
  assert.strictEqual(rules("[a= i 'b']"), 0);
  assert.strictEqual(rules('[a=1]'), 0);
  const { node } = await render(
    "<style>p { color: #ff0000 } [title='X' \\69] { color: #00ff00 }" +
      " [title='X' \\s] { color: #0000ff }</style>" +
      '<p id="a" title="x">a</p><p id="b" title="X">b</p>',
  );
  const el = view(node);
  const color = (id: string) =>
    (boxOf(el, id) as LaidBox & { style: { color: string } }).style.color;
  assert.deepStrictEqual(['a', 'b'].map(color), ['#00ff00', '#0000ff']);
});

test('a selector list becomes one rule per selector', () => {
  const sheet = parseStylesheet('h1, h2 > .lead { color: red }');
  assert.deepStrictEqual(
    sheet.rules.map((r) => r.selector),
    ['h1', 'h2 > .lead'],
  );
});

test('specificity counts ids, classes and types', () => {
  assert.ok(specificityOf('#a') > specificityOf('.a.b.c'));
  assert.ok(specificityOf('.a') > specificityOf('div span p'));
  assert.strictEqual(specificityOf('div'), specificityOf('p'));
  // an attribute test and a pseudo-class both count as a class
  assert.strictEqual(specificityOf('a[href]'), specificityOf('a.x'));
});

test('a pseudo-class that takes selectors counts them as Selectors 4 has it', () => {
  const same = (a: string, b: string) =>
    assert.strictEqual(specificityOf(a), specificityOf(b), `${a} as ${b}`);
  // `:where()` counts nothing: a typography plugin's rule is a class
  same(':where(.a .b) p', 'p');
  same('.prose :where(p):not(:where([class~="not-prose"] *))', '.prose');
  // `:is()`, `:not()` and `:has()` the most specific in their list
  same(':is(#a, .b) span', '#a span');
  same(':not(.a, .b.c)', '.b.c');
  same(':has(> img.x)', 'img.x');
  // `:nth-child(An+B of S)` a class and the most specific in S
  same(':nth-child(even of .foo, #bar, target)', '#bar.foo');
  same(':nth-child(2n+1)', '.a');
  // and the rest a class each
  same('a:hover', 'a.x');
  same(':lang(en)', '.a');
  // an entry naming a pseudo-element is no selector there, and counts
  // nothing: WPT's contextually-invalid-selectors-002
  same(':is(*, ::before) *', '*');
  same(':is(.a, ::after, p::marker)', '.a');
  same(':is([data-x="::"], div)', '[x]');
});

test('a universal selector counts nothing, and does not stop the scan', () => {
  // The scan took `*` and `|` for the start of a name and then skipped
  // none of it, so it stood still on them for ever: `* { margin: 0 }` —
  // the commonest reset there is — hung the parser and the app with it.
  assert.strictEqual(specificityOf('*'), 0);
  assert.strictEqual(specificityOf('.tests *'), specificityOf('.tests'));
  assert.strictEqual(specificityOf('div > * + p'), specificityOf('div p'));
  assert.strictEqual(specificityOf('*|p'), specificityOf('p'));
  assert.strictEqual(specificityOf('.café'), specificityOf('.cafe'));
  const sheet = parseStylesheet('* { margin: 0 } .tests * { color: red }');
  assert.strictEqual(sheet.rules.length, 2);
});

test('a comment inside a selector leaves the rule standing', () => {
  // CSS drops a comment wherever it stands. One between a selector and its
  // brace stayed in the selector, the matcher refused it, and the rule went.
  const sheet = parseStylesheet(
    '[id=a] /* 0,0,1,0 */ { color: green }\n' +
      'div /* 0,0,0,1 */ { color: red }\n' +
      '.a/**/.b { color: blue }\n' +
      'p { content: "/* kept */" }\n' +
      // an escaped slash starts no comment: the declaration after it stands
      'q { \\/*; color: green; */ }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((r) => [r.selector, r.declarations[0].value]),
    [
      ['[id=a]', 'green'],
      ['div', 'red'],
      ['.a.b', 'blue'],
      ['p', '"/* kept */"'],
      ['q', 'green'],
    ],
  );
});

test('a block the end of the sheet cuts off keeps all of its body', () => {
  // The end of a style sheet closes what is open (CSS 2.1 4.2). The block
  // reader took the last character for the `}` it expected and cut it.
  const sheet = parseStylesheet('p { color: red } div { color: blue');
  assert.deepStrictEqual(
    sheet.rules.map((r) => r.declarations.map((d) => d.value)),
    [['red'], ['blue']],
  );
});

test('a colour ntk cannot read is dropped, and one left open at the end is closed', () => {
  // A functional colour was passed through unread, and ntk's X11 context
  // throws on one it cannot parse — from inside paint, so `rgb(foo)` in a
  // stylesheet took the application down. CSS ignores an invalid value.
  assert.strictEqual(parseColor('rgb(foo)'), null);
  assert.strictEqual(parseColor('rgb(0, 128, 0)'), '#008000');
  // the end of a style sheet closes what is open (CSS 2.1 4.2)
  assert.strictEqual(parseColor('rgb(0, 128, 0'), '#008000');
});

test('a functional colour is read as CSS Color 4 reads it, and handed on as ntk reads it', () => {
  const cases: [string, string | null][] = [
    // percentages are of 255: ntk read them as numbers, nearly black
    ['rgb(0%, 50%, 0%)', '#008000'],
    // the space-separated form, Tailwind 3's
    ['rgb(59 130 246 / 0.5)', 'rgba(59, 130, 246, 0.5)'],
    ['RGB(0 128 0 / 100%)', '#008000'],
    ['rgba(0,128,0,.5)', 'rgba(0, 128, 0, 0.5)'],
    // the legacy form takes one kind of channel and three or four of them
    ['rgb(100%, 0, 0)', null],
    ['rgb(255, 0)', null],
    ['rgb(0, 0 0)', null],
    ['rgb(1e2 0 0)', '#640000'],
    ['hsl(120, 100%, 25%)', '#008000'],
    ['hsl(120deg 100 25)', '#008000'],
    ['hsl(120, 100, 25)', null],
    ['hsl(0.5turn 100% 50%)', '#00ffff'],
    ['hwb(120 0% 49.8039%)', '#008000'],
    // Tailwind 4's palette, and the rest of Lab's family
    ['oklch(51.975% 0.17686 142.495)', '#008000'],
    ['oklab(51.975% -0.1403 0.10768)', '#008000'],
    ['lab(46.2775% -47.5621 48.5837)', '#008000'],
    ['lch(46.2775% 67.9892 134.3912)', '#008000'],
    // a lightness at either end is white or black, whatever its chroma
    ['lch(100% 110 60)', '#ffffff'],
    ['oklch(0% 1.1 60 / 0.5)', 'rgba(0, 0, 0, 0.5)'],
    ['oklch(100% 0.3 60)', '#ffffff'],
    // and one a millionth of the range from an end is at it: clipped with
    // its chroma it was a strong orange, a step from the white beside it
    ['oklab(99.9999% 0.15 0.15)', '#ffffff'],
    ['oklch(99.9999% 0.2 45)', '#ffffff'],
    ['oklab(0.0001% 0.15 0.15)', '#000000'],
    ['oklch(0.0001% 0.2 45)', '#000000'],
    ['lab(99.9999% 50 50)', '#ffffff'],
    ['lch(0.0001% 110 60)', '#000000'],
    // which a lightness a hundredth from it is not, and is gamut mapped:
    // its chroma brought down until clipping it moves it by less than a
    // just noticeable difference (CSS Color 4, 13.2), as colorjs.io's
    // `toGamut({ method: 'css' })` has each of these
    ['oklab(99% 0.15 0.15)', '#fff6ec'],
    ['oklch(70% 0.4 150)', '#00c248'],
    ['color(display-p3 1 0 0)', '#ff0b0c'],
    ['color(display-p3 0 1 0)', '#00fb29'],
    ['oklch(90% 0.3 100)', '#ffdf00'],
    ['lab(50% 120 -80)', '#e200e9'],
    ['color(rec2020 0 0 1)', '#005193'],
    // Display P3's green written in rec2020, whose transfer is a power of
    // 2.4 (CSS Color 4, 10.7): the same colour, drawn the same
    ['color(rec2020 0.5099046 0.9753154 0.1857724)', '#00fb29'],
    ['oklch(40% 0.35 30)', '#920000'],
    ['color(srgb 1.2 0.5 -0.1)', '#ff9f6b'],
    ['lch(30% 140 300)', '#004fc3'],
    // and `rgb()`'s channels are clamped as they are parsed, not mapped
    ['rgb(300 128 -20)', '#ff8000'],
    ['color(srgb 0 0.6 0)', '#009900'],
    ['color(display-p3 0.6 0.6 0.6)', '#999999'],
    ['color(nope 1 1 1)', null],
    // a channel may be a calculation; one that comes to no number drops the
    // declaration
    ['rgb(calc(1) 0 0)', '#010000'],
    ['rgb(calc(1px) 0 0)', null],
  ];
  for (const [value, want] of cases) {
    assert.strictEqual(parseColor(value), want, value);
  }
  // each space's matrix takes its white to white
  for (const space of [
    'display-p3',
    'display-p3-linear',
    'a98-rgb',
    'prophoto-rgb',
    'rec2020',
    'srgb-linear',
  ]) {
    assert.strictEqual(parseColor(`color(${space} 1 1 1)`), '#ffffff', space);
  }
  assert.strictEqual(
    parseColor('color(xyz-d50 0.9642957 1 0.8251046)'),
    '#ffffff',
  );
  assert.strictEqual(parseColor('color(xyz 0.9504559 1 1.0890578)'), '#ffffff');
});

test('@import is collected rather than followed', () => {
  const sheet = parseStylesheet('@import url("theme.css"); p { color: red }');
  assert.deepStrictEqual(sheet.imports, ['theme.css']);
  assert.strictEqual(sheet.rules.length, 1);
});

test("an @import's URL is read with its escapes, to the end of its url()", () => {
  // cascade-import-001: a data: sheet that imports another has a `\(` and a
  // `\)` in its url(), which the URL cut at
  const sheet = parseStylesheet(
    '@import url(data:text/css,@import%20url\\(a.css\\);) (min-width: 500px); ' +
      '@import "b\\.css"; @import url( c.css ); p { color: red }',
  );
  assert.deepStrictEqual(sheet.imports, [
    'data:text/css,@import%20url(a.css);',
    'b.css',
    'c.css',
  ]);
  assert.deepStrictEqual(
    sheet.importConditions.map((c) => c === null),
    [false, true, true],
  );
  // a bare word is no URL, and a bad url() imports nothing
  const bad = parseStylesheet('@import d.css; @import url(e f.css); p {}');
  assert.deepStrictEqual(bad.imports, []);
  // the end of the sheet closes a string it leaves open
  assert.deepStrictEqual(parseStylesheet('@import "g.css').imports, ['g.css']);
});

test('a broken rule does not eat the rest of the sheet', () => {
  const sheet = parseStylesheet('p { color: } h1 { color: red }');
  const h1 = sheet.rules.find((r) => r.selector === 'h1');
  assert.ok(h1, 'the rule after a broken one still parses');
  assert.strictEqual(h1.declarations[0].value, 'red');
});

test('escapes resolve in selectors, names and values', () => {
  const sheet = parseStylesheet(
    '\\64\\69\\76 { \\63\\6F\\6C\\6F\\72: \\67\\72\\65\\65\\6E }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((r) => [
      r.selector,
      r.declarations[0].prop,
      r.declarations[0].value,
    ]),
    [['\\64\\69\\76', 'color', 'green']],
  );
});

test('a rule runs to its block: a stray semicolon or a bare @ is part of it', () => {
  // CSS Syntax: a style rule's selector is everything up to its block, so
  // `@ import "x"; div {…}` is one rule whose selector is not one. A stray
  // `;` used to end the sheet there, and `@ import` read as an at-rule let
  // the rule after it through.
  const sheet = parseStylesheet(
    '@ import "red.css"; div { color: red }\n' +
      'foo; span { color: red }\n' +
      '@1import "red.css"; em { color: red }\n' +
      'p { color: green }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((r) => r.selector),
    ['p'],
  );
  assert.deepStrictEqual(sheet.imports, [], 'and nothing is imported');
});

test('one invalid selector drops its whole group', () => {
  const sheet = parseStylesheet(
    '[1digit="true"], div { color: red }\n' +
      '.-1ident, .three { color: red }\n' +
      '.-ident, #-ident, .-\\31ident, .x { color: green }\n' +
      'a, , b { color: red }\n' +
      'a > { color: red }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((r) => r.selector),
    ['.-ident', '#-ident', '.-\\31ident', '.x'],
  );
});

test('a pseudo-class takes an argument where it takes one, and only there', () => {
  // `:lang()` names no language, `:not()` negates nothing and `:hover(x)`
  // is no pseudo-class: each makes its group invalid, as an unknown name
  // does (the WPT suite's lang-selector-002). `:is()` forgives an empty
  // list, and `:host` is a pseudo-class with an argument or without
  const sheet = parseStylesheet(
    ':lang(), div { color: red }\n' +
      ':not( ), a { color: red }\n' +
      ':hover(x), b { color: red }\n' +
      'p:nth-child { color: red }\n' +
      ':is(), :lang(fr), :nth-child(2n), :host, :host(.x) { color: green }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((r) => r.selector),
    [':is()', ':lang(fr)', ':nth-child(2n)', ':host', ':host(.x)'],
  );
});

test('a :lang() takes identifiers and strings, and nothing else', () => {
  // Selectors 4, 7.2; WPT selectors-4/lang-013 and -014: a range that is
  // neither made no difference, and the rest of the list matched
  for (const range of [
    'fr',
    'de-CH',
    'de-1996',
    '\\30',
    '\\*-Latn',
    '-x',
    '"*-Latn"',
    '\'fr\', "de"',
    ' fr , nl',
    '""',
  ]) {
    assert.strictEqual(
      parseStylesheet(`:lang(${range}) { color: red }`).rules.length,
      1,
      range,
    );
  }
  for (const range of [
    '0',
    'de, nl, 0, fr',
    '*-Latn',
    '*',
    'fr,',
    ', fr',
    'fr nl',
    '"fr" "nl"',
    '-1',
    'a|b',
    '.a',
  ]) {
    assert.strictEqual(
      parseStylesheet(`:lang(${range}) { color: red }`).rules.length,
      0,
      range,
    );
  }
});

test('@import counts only first, and never inside @media', () => {
  const first = parseStylesheet('@charset "utf-8"; @import "a.css"; p {}');
  assert.deepStrictEqual(first.imports, ['a.css']);
  const late = parseStylesheet('p { color: red } @import "b.css";');
  assert.deepStrictEqual(late.imports, [], 'after a rule');
  const nested = parseStylesheet('@media screen { @import "c.css"; }');
  assert.deepStrictEqual(nested.imports, [], 'inside @media');
});

test('only a rule that is one closes the imports', () => {
  // `@media;` and `@page;` want blocks, `@badat-rule` is no rule, `#` and
  // `:unknownpseudo` are no selectors: each is dropped as though never
  // written, and an `@import` after them still counts.
  for (const sheet of [
    '@media; @page; @charset; @import "a.css";',
    '@badat-rule foo; @import "a.css";',
    '# { color: red } :unknownpseudo { color: red } @import "a.css";',
  ]) {
    assert.deepStrictEqual(parseStylesheet(sheet).imports, ['a.css'], sheet);
    // and what the document places the imports from reads it the same: it
    // stopped at the first rule, valid or not, and asked for no import
    // after one (WPT's CSS2/cascade/at-import-010, syntax/at-rule-009)
    assert.deepStrictEqual(
      importHead(sheet, null).map((step) => 'url' in step && step.url),
      ['a.css'],
      `the head of ${sheet}`,
    );
  }
  assert.deepStrictEqual(
    importHead('p { color: red } @import "a.css";', null),
    [],
    'a rule that is one closes them',
  );
});

test('an escape is read whole, and stays part of its identifier', () => {
  // six hex digits take the white space after them — a newline included, so
  // the string goes on — and an escape that names a tab is not a tab
  const [content, color] = parseDeclarations(
    'content: "Filler\\\nText\\00000a\n Filler"; color: red \\9',
  );
  assert.strictEqual(content.value, '"Filler\\\nText\\00000a\n Filler"');
  assert.strictEqual(
    color.value,
    'red \\9',
    'left for the value parser to refuse',
  );
});

test('a declaration list reads at-rules and junk to where they end', () => {
  const decls = (text: string) =>
    parseDeclarations(text).map((d) => `${d.prop}:${d.value}`);
  assert.deepStrictEqual(decls('color: red; @import "x.css"; color: green'), [
    'color:red',
    'color:green',
  ]);
  assert.deepStrictEqual(decls('@foo {color: red} color: green'), [
    'color:green',
  ]);
  assert.deepStrictEqual(decls('12; color: green'), ['color:green']);
  assert.deepStrictEqual(decls('color: green; 12 color: red'), ['color:green']);
  assert.deepStrictEqual(
    decls(
      'background: red ! fail; color: red ! important fail; x: 1 !important',
    ),
    ['x:1'],
    'a `!` that is not `!important` is not a value',
  );
  assert.deepStrictEqual(
    decls('content: "a;b" ; background: url(a;b.png)'),
    ['content:"a;b"', 'background:url(a;b.png)'],
    'a semicolon in a string or a url ends nothing',
  );
});

test('an escaped class selector matches its element', async () => {
  // Tailwind writes its variants as escapes — `.md\\:flex`, `.w-1\\/2` —
  // and a rule was filed under the name as written, cut at the escape, so it
  // was never tried against the element it names.
  const { node } = await render(
    '<style>.md\\:green { color: #00ff00 } .w-1\\/2 { width: 50% }</style>' +
      '<div id="d" class="md:green w-1/2">x</div>',
  );
  const d = boxOf(view(node), 'd') as LaidBox & {
    style: { color: string; width: unknown };
  };
  assert.strictEqual(d.style.color, '#00ff00');
  assert.deepStrictEqual(d.style.width, { pct: 50 });
});

test('an escaped space at the end of a selector is part of it: an id that is a space', async () => {
  // Acid3 hides a FAIL in a `<div id=" ">` with `#\ { color: transparent }`;
  // the selector was trimmed to `#\`, no selector, and the rule dropped
  const { node } = await render(
    '<style>#\\ { color: #00ff00 } #\\  #in, .a\\ , .b { width: 10px }</style>' +
      '<div id=" " class="a b">space<p id="in">in</p></div>',
  );
  const el = view(node);
  const space = findById(
    (el as unknown as { _source: { document: Element } })._source.document,
    ' ',
  )!;
  const box = (id: string) =>
    boxOf(el, id) as LaidBox & { style: { color: string; width: unknown } };
  assert.ok(space, 'the element');
  assert.strictEqual(
    (
      el as unknown as { computedStyle(e: Element): { color: string } }
    ).computedStyle(space as Element).color,
    'rgb(0, 255, 0)',
  );
  assert.deepStrictEqual(
    box('in').style.width,
    10,
    'and the id before a combinator',
  );
});

test('a url() is read as CSS Syntax reads it, and a bad one drops its declaration', async () => {
  const { node } = await render(
    '<style>' +
      // `/*` in an unquoted url is no comment: taken for one, it ran on
      // through the rest of the sheet, and #a lost its colour
      '#a { background-image: url(a/*b) } #a { color: #00ff00 }' +
      "#b { background-image: url(a\\ b\\'c) }" +
      // a bad url, and anything after one, drop the declaration whole
      '#c { background: #0000ff } #c { background: #ff0000 url(a b) }' +
      '#d { background-image: url(x.png) } #d { background-image: url(y.png) repeat }' +
      // the end of the sheet closes a url
      '#e { background-image: url("e.png' +
      '</style>' +
      '<div id="a"></div><div id="b"></div><div id="c"></div>' +
      '<div id="d"></div><div id="e"></div>',
  );
  const el = view(node);
  const style = (id: string) =>
    (
      boxOf(el, id) as unknown as {
        style: {
          backgroundImage: string | null;
          backgroundColor: string | null;
          color: string;
        };
      }
    ).style;
  assert.strictEqual(style('a').backgroundImage, 'a/*b');
  assert.strictEqual(style('a').color, '#00ff00');
  assert.strictEqual(style('b').backgroundImage, "a b'c");
  assert.strictEqual(style('c').backgroundColor, '#0000ff');
  assert.strictEqual(style('d').backgroundImage, 'x.png');
  assert.strictEqual(style('e').backgroundImage, 'e.png');
});

test('a pseudo-element ends its selector: a group with one inside is dropped', async () => {
  const { selectorList } = await import('../../src/html/css/parse.js');
  assert.strictEqual(selectorList('p:first-line p, #p1'), null);
  assert.strictEqual(selectorList('p::before.x'), null);
  assert.deepStrictEqual(selectorList('div > p:first-line'), [
    'div > p:first-line',
  ]);
  // the user action pseudo-classes may follow one (Selectors 4)
  assert.deepStrictEqual(selectorList('a::before:hover'), ['a::before:hover']);
  // but none a `::column`, as in all three engines (WPT's css-multicol/
  // parsing/column-pseudo-invalid)
  for (const state of ['hover', 'active', 'focus', 'focus-within']) {
    assert.strictEqual(selectorList(`.a::column:${state}`), null, state);
  }
  assert.deepStrictEqual(selectorList('.a::column'), ['.a::column']);
});

test("::picker() is a select's, and what follows it is its own box's pseudo-elements and another picker", async () => {
  // CSS Forms 1, the ::picker() pseudo-element (WPT's
  // picker-select-pseudo-element): `::picker(foo)` was a selector, and
  // nothing could follow `::picker(select)`
  const { selectorList } = await import('../../src/html/css/parse.js');
  const valid = (s: string): boolean => selectorList(s) !== null;
  for (const s of [
    '::picker(select)',
    '::picker(SELECT)',
    '::picker(select)::picker(select)',
    '::picker(select)::before',
    '::picker(select)::marker',
    '::picker(select)::backdrop',
    '::picker(select)::first-letter',
    '::picker(select)::first-line',
    '::picker(select)::placeholder',
    '::part(foo)::picker(select)',
    '::slotted(*)::picker(select)',
  ]) {
    assert.ok(valid(s), s);
  }
  for (const s of [
    '::picker(foo)',
    '::picker()',
    '::picker',
    '::picker(select) *',
    '::before::picker(select)',
    '::slotted(*)::picker(select)::slotted(*)',
  ]) {
    assert.ok(!valid(s), s);
  }
});

test("::scroll-button() is one direction's, or every one's", async () => {
  // CSS Overflow 5, 3.2 (WPT's parsing/scroll-buttons-valid and -invalid):
  // it took whatever was in it
  const { selectorList } = await import('../../src/html/css/parse.js');
  const valid = (s: string): boolean => selectorList(s) !== null;
  for (const of of ['*', ' * ', 'up', 'LEFT', 'block-end', 'inline-start']) {
    assert.ok(valid(`::scroll-button(${of})`), of);
  }
  for (const of of ['', "'up'", 'up, down', 'up down', 'north', '5051']) {
    assert.ok(!valid(`::scroll-button(${of})`), of);
  }
});

test("a class prefix, .foo-*, is a selector wherever one is read, a :has()'s argument among them, and .foo* is none", async () => {
  // CSS Selectors 5, tentative: a class ending in `-` and then `*`; a
  // `:has()`'s argument is judged as a sheet's selector, and took it for
  // none (WPT's parse-has-class-prefix.tentative, parse-class-prefix)
  const { selectorList } = await import('../../src/html/css/parse.js');
  const valid = (s: string): boolean => selectorList(s) !== null;
  for (const s of [
    '.foo-*',
    ':has(.foo-*)',
    ':has(~ .bar > .foo-*)',
    '.a:has(.foo-*)',
    ':not(:has(.foo-*))',
  ]) {
    assert.ok(valid(s), s);
  }
  for (const s of ['.foo*', ':has(.foo*)', ':has(.foo-*, .bar*)']) {
    assert.ok(!valid(s), s);
  }
});

test('a :host() takes one compound, and what follows a ::part() or a ::slotted() is what may', async () => {
  const { selectorList } = await import('../../src/html/css/parse.js');
  const valid = (s: string): boolean => selectorList(s) !== null;
  // one compound, and only one (CSS Scoping 1, 3.2)
  for (const s of [':host()', ':host(.a, .b)', ':host(.a + .b)']) {
    assert.ok(!valid(s), s);
  }
  assert.ok(!valid(':host-context(.a, .b)'));
  assert.ok(valid(':host(div.a)'));
  // a part takes a state and a :not() of one, and no place among siblings
  // and no host
  for (const s of ['::part(a):hover', '::part(a):not(:hover)']) {
    assert.ok(valid(s), s);
  }
  for (const s of [
    '::part(a):host',
    '::part(a):scope',
    '::part(a):left',
    '::part(a):not(:first-child)',
  ]) {
    assert.ok(!valid(s), s);
  }
  for (const s of ['::part(a)::cue', '::part(a)::search-text']) {
    assert.ok(valid(s), s);
  }
  // a slotted element takes an :is() and a :where(), which forgive, and the
  // pseudo-elements of its box and not of its text
  for (const s of [
    '::slotted(*):is(:hover)',
    '::slotted(*):where(#id)',
    '::slotted(*)::details-content',
    '::slotted(select)::picker(select)',
    '::slotted(*)::scroll-button(up)',
  ]) {
    assert.ok(valid(s), s);
  }
  for (const s of [
    '::slotted(*):hover',
    '::slotted(*)::first-line',
    '::slotted(*)::selection',
    '::slotted(select)::picker',
  ]) {
    assert.ok(!valid(s), s);
  }
});

test('a comment ends the token before it in a declaration, and not in a selector', () => {
  // two values and no length, no negative length, and three channels
  assert.deepStrictEqual(
    parseDeclarations(
      'height: 1/**/0px; margin: -/**/10px; color: rgb(0/**/128/**/0)',
    ).map((d) => d.value),
    ['1 0px', '- 10px', 'rgb(0 128 0)'],
  );
  const sheet = parseStylesheet(
    '.a/**/.b { color: red } @media/**/all { p { margin: 1/**/0px } }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((r) => [r.selector, r.declarations[0].value]),
    [
      ['.a.b', 'red'],
      ['p', '1 0px'],
    ],
  );
});

test("a function ends its component value: a minified sheet's next one follows its ) straight", async () => {
  // what a minifier writes, and what bun.sh's sheet has: Tailwind 3's
  // transform list, a shadow's `inset` and a background's repeat after a
  // function with no space, each dropped whole when read as one word
  const { node } = await render(
    '<style>' +
      '#a { --x: 2px; transform: translate(var(--x),0)rotate(90deg)scaleX(1) }' +
      '#b { box-shadow: 0 0 0 1px rgb(1 2 3)inset }' +
      '#c { background: url(c.png)no-repeat }' +
      // a comma or a slash after one is still where its caller finds it
      '#d { box-shadow: 0 0 1px rgb(1 2 3),0 0 2px red }' +
      // and a grid's track list, which has a reader of its own
      '#e { display: grid; grid-template-columns: minmax(0,1.25fr)minmax(0,1fr)[end] }' +
      '</style>' +
      '<div id="a"></div><div id="b"></div><div id="c"></div>' +
      '<div id="d"></div><div id="e"></div>',
  );
  const el = view(node);
  const style = (id: string) =>
    (
      boxOf(el, id) as unknown as {
        style: {
          transform: ({ by: unknown } | { fn?: { kind: string } })[] | null;
          boxShadow: { spread: number; color: string; inset: boolean }[];
          backgroundImage: string | null;
          backgroundRepeat: string[];
          gridColumns: { tracks: unknown[]; names: string[][] } | null;
        };
      }
    ).style;
  assert.deepStrictEqual(
    style('a').transform?.map((fn) => ('by' in fn ? fn.by : fn.fn?.kind)),
    [[2, 0], 'rotate', 'scale'],
  );
  assert.deepStrictEqual(
    style('b').boxShadow.map((s) => [s.spread, s.color, s.inset]),
    [[1, '#010203', true]],
  );
  assert.strictEqual(style('c').backgroundImage, 'c.png');
  assert.deepStrictEqual(style('c').backgroundRepeat, [
    'no-repeat',
    'no-repeat',
  ]);
  assert.strictEqual(style('d').boxShadow.length, 2);
  assert.strictEqual(style('e').gridColumns?.tracks.length, 2);
  assert.deepStrictEqual(style('e').gridColumns?.names, [[], [], ['end']]);
});

test("a selector is trimmed of CSS's white space alone, and a byte order mark a host left is none of the sheet", () => {
  // CSS Syntax 3, 4.2: WPT's inclusive-ranges. JavaScript's trim takes a
  // vertical tab and a no-break space for white space, so `p\v` was `p`
  // and `q\u00a0`'s class lost its last letter; CSS's decode takes a BOM
  // off, which a host reading a file with `utf8` keeps
  const sheet = parseStylesheet(
    '\ufeffbody { color: red } p\u000b { color: blue }' +
      ' .q\u00a0 { color: blue } i { color: green }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((rule) => rule.selector),
    ['body', '.q\u00a0', 'i'],
  );
});

test("a number is CSS's: an exponent, a sign, and a digit after any point", () => {
  const ctx = { em: 20, rem: 16, vw: 1000, vh: 500, scale: 1 };
  assert.strictEqual(parseLength('1e1px', ctx), 10);
  assert.strictEqual(parseLength('0.1e1em', ctx), 20);
  assert.strictEqual(parseLength('+20px', ctx), 20);
  assert.strictEqual(parseLength('1em', ctx), 20);
  assert.strictEqual(parseLength('1.px', ctx), null);
  assert.strictEqual(parseNumber('1e3'), 1000);
  assert.strictEqual(parseNumber('0x10'), null);
  assert.strictEqual(parseNumber('1.'), null);
});

metric(
  'a hex escape takes the space after it, and a string its escaped newline',
  async () => {
    const { el } = await renderWithBytes(
      '<style>p.c\\06C ass { color: #00ff00 }' +
        '[title="a\\\n b"] { background: #0000ff }' +
        // CSS's other white space is a descendant combinator too
        'div\fp { font-weight: bold }</style>' +
        '<div><p id="p" class="class" title="a b">x</p></div>',
      {},
    );
    const style = (
      boxOf(el, 'p') as unknown as { style: Record<string, unknown> }
    ).style;
    assert.strictEqual(style.color, '#00ff00');
    assert.strictEqual(style.backgroundColor, '#0000ff');
    assert.strictEqual(style.fontWeight, 700);
  },
);

metric("a var() is read as CSS's tokenizer reads it", async () => {
  const { el } = await renderWithBytes(
    '<html><head><style>body { color: #00ff00; --k: red }' +
      // a name keeps its case
      '#a { --brand: #0000ff; --Brand: red; color: var(--brand) }' +
      // `initial` is no value, and the fallback stands in
      '#b { --k: initial; color: var(--k, #0000ff) }' +
      // a bracket closed that nothing opened is no value either
      '#c { --u: #0000ff; --u: red); color: var(--u) }' +
      // `<!--` is a token, not a `!`
      '#d { --w: #0000ff; color: red; color: var(--w, <!--) }' +
      '#e { --q: 1px <!--; margin-left: var(--q, 4px) }' +
      // an escaped name is the name it spells
      '#f { --0: #0000ff; color: var(--\\30) }' +
      '</style>' +
      // the end of a style sheet closes a var(), but a newline in a string
      // it leaves open makes a bad one
      '<style>#g { --g: #0000ff; color: var(--g</style>' +
      '<style>#h { --h: red; color: #0000ff; color: var(--h, "\n</style>' +
      '</head><body><p id="a">a</p><p id="b">b</p><p id="c">c</p><p id="d">d</p>' +
      '<p id="e">e</p><p id="f">f</p><p id="g">g</p><p id="h">h</p></body></html>',
    {},
  );
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: Record<string, unknown> }).style;
  for (const id of ['a', 'b', 'c', 'd', 'f', 'g', 'h']) {
    assert.strictEqual(style(id).color, '#0000ff', id);
  }
  // the value is there, and no margin: unset
  assert.strictEqual(style('e').marginLeft, 0);
});

test("a canvas maps a colour into its own colour space's gamut", async () => {
  const { rgbaIn } = await import('../../src/html/css/color.js');
  const round = (c: number[] | null) =>
    c!.map((x) => Math.round(x * 1e4) / 1e4);
  // in P3's gamut: kept, where sRGB maps it, each as colorjs.io's
  // `toGamut({ method: 'css' })` has it
  assert.deepStrictEqual(
    round(rgbaIn('color(display-p3 1 0 0)', 'display-p3')),
    [1, 0, 0, 1],
  );
  assert.deepStrictEqual(
    round(rgbaIn('color(display-p3 1 0 0)', 'srgb')),
    [1, 0.0446, 0.0459, 1],
  );
  // past it: mapped into P3, as colorjs.io's `toGamut({ space: 'p3' })`
  assert.deepStrictEqual(
    round(rgbaIn('oklch(70% 0.4 150)', 'display-p3')),
    [0, 0.7825, 0.1944, 1],
  );
});
