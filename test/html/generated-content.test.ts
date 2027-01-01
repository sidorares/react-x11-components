// <Html> — generated content: ::before and ::after, counters, quotes,
// markers, ::first-letter and ::first-line.
import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import {
  act,
  cleanup,
  expectPixel,
  fireEvent,
  isNear,
  pixelAt,
  renderX11,
  screen,
} from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import type { Element as DomElement } from 'domhandler';
import {
  CounterStyles,
  counterStyleDescriptorText,
  counterStyleName,
  counterStyleRule,
  counterStyleRuleParts,
} from '../../src/html/css/counter-styles.js';
import { specifiedValue } from '../../src/html/css/specified.js';
import type { CounterStyleRule } from '../../src/html/css/counter-styles.js';
import { shadowRootOf } from '../../src/html/dom.js';
import {
  appendChild,
  createHtmlElement as createElement,
  removeNode,
} from '../../src/html/index.js';
import { parseStylesheet } from '../../src/html/css/parse.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { parseColor } from '../../src/html/css/values.js';
import {
  counterText,
  parseContent,
  parseCounterList,
  parseQuotes,
} from '../../src/html/css/content.js';
import type { ComputedStyle } from '../../src/html/css/style.js';
import {
  SVG_NS,
  FONTS,
  boxOf,
  bytesApart,
  documentText,
  drawnText,
  fillsOf,
  findById,
  h,
  linesOf,
  metric,
  pixelsIn,
  pixelsPng,
  pointIn,
  rebuilt,
  render,
  renderAsking,
  renderWithBytes,
  renderWithImages,
  scriptedPage,
  snapshot,
  solidPng,
  svgBytes,
  treeOf,
  view,
} from './harness.js';
import type { LaidBox } from './harness.js';
import type { HtmlViewNode } from '../../src/html/index.js';
import { Html, useHtmlHandle } from '../../src/index.js';

afterEach(cleanup);

test('content values: strings with escapes, attr(), counters and quotes', () => {
  assert.deepStrictEqual(parseContent('none'), 'none');
  assert.deepStrictEqual(parseContent('NORMAL'), 'normal');
  // a hex escape takes up to six digits and one space after them
  assert.deepStrictEqual(parseContent('"\\201C x\\A0" attr(Title)'), [
    { kind: 'string', text: '“x ' },
    { kind: 'attr', name: 'title' },
  ]);
  assert.deepStrictEqual(
    parseContent('counter(c, upper-roman) counters(c, ".") open-quote'),
    [
      { kind: 'counter', name: 'c', style: 'upper-roman' },
      { kind: 'counters', name: 'c', separator: '.', style: 'decimal' },
      { kind: 'open-quote' },
    ],
  );
  // an image is an item among the rest; what cannot be read drops all
  assert.deepStrictEqual(parseContent('url(x.png) "a"'), [
    { kind: 'url', url: 'x.png' },
    { kind: 'string', text: 'a' },
  ]);
  assert.strictEqual(parseContent('"a", "b"'), null);
  assert.strictEqual(parseContent('counter()'), null);
  // no counter is named by a CSS-wide keyword, nor by `default`, in any
  // case, which Chrome drops as no value
  for (const name of [
    'inherit',
    'initial',
    'unset',
    'revert',
    'revert-layer',
    'revert-rule',
    'default',
    'Inherit',
  ]) {
    assert.strictEqual(parseContent(`counter(${name})`), null, name);
    assert.strictEqual(parseContent(`counters(${name}, ".")`), null, name);
    assert.strictEqual(parseCounterList(`${name} 3`, 0), null, name);
    assert.strictEqual(parseCounterList(`x ${name} 3`, 0), null, name);
  }
  assert.deepStrictEqual(parseCounterList('x auto 3', 0), [
    { name: 'x', value: 0 },
    { name: 'auto', value: 3 },
  ]);
  assert.deepStrictEqual(parseCounterList('a b 3 c -2', 1), [
    { name: 'a', value: 1 },
    { name: 'b', value: 3 },
    { name: 'c', value: -2 },
  ]);
  assert.strictEqual(parseCounterList('none', 0), 'none');
  assert.strictEqual(parseCounterList('a 1.5', 0), null);
  assert.deepStrictEqual(parseQuotes('"<" ">" \'(\' \')\''), [
    '<',
    '>',
    '(',
    ')',
  ]);
  assert.strictEqual(parseQuotes('"<"'), null);
});

test('counter styles, and decimal past where a style has a form', () => {
  const at = (n: number, style: string) => counterText(n, style);
  assert.deepStrictEqual(
    [at(4, 'upper-roman'), at(14, 'lower-roman'), at(4000, 'upper-roman')],
    ['IV', 'xiv', '4000'],
  );
  assert.deepStrictEqual(
    [at(1, 'lower-alpha'), at(27, 'upper-latin'), at(0, 'lower-alpha')],
    ['a', 'AA', '0'],
  );
  assert.deepStrictEqual(
    [at(3, 'lower-greek'), at(25, 'lower-greek')],
    ['γ', 'αα'],
  );
  assert.deepStrictEqual(
    [at(1, 'armenian'), at(1999, 'armenian'), at(10001, 'georgian')],
    ['Ա', 'ՌՋՂԹ', 'ჵა'],
  );
  // `pad` counts the negative sign among the two (CSS Counter Styles 3,
  // 3.6)
  assert.deepStrictEqual(
    [at(7, 'decimal-leading-zero'), at(-3, 'decimal-leading-zero')],
    ['07', '-3'],
  );
  assert.deepStrictEqual([at(5, 'none'), at(5, 'square')], ['', '▪']);
});

test('the predefined counter styles write what CSS Counter Styles 3 has them write', () => {
  // Past a dozen of them every style name was decimal: the numeric ones of
  // twenty-odd scripts, the kana, the CJK longhands and ethiopic-numeric
  const styles = new CounterStyles();
  const cases: [number, string, string][] = [
    [42, 'arabic-indic', '٤٢'],
    [0, 'cjk-decimal', '〇'],
    [15, 'hebrew', 'טו'],
    [3, 'katakana-iroha', 'ハ'],
    [13, 'cjk-earthly-branch', '一三'],
    [1111, 'japanese', '千百十一'],
    [6001, 'japanese-formal', '六阡壱'],
    [-5, 'korean-hangul', '마이너스 오'],
    // past 9999, where their `@counter-style` rules end, in groups of four
    // digits (WPT's `counter-*-extended-range`)
    [10000, 'korean-hanja', '萬'],
    [100010000, 'korean-hanja', '一億 萬'],
    [123456789, 'korean-hanja-formal', '壹億 貳仟參百四拾五萬 六仟七百八拾九'],
    [-12345, 'korean-hangul', '마이너스 일만 이천삼백사십오'],
    [1000000000001, 'korean-hangul', '일조 일'],
    [11000, 'japanese', '一万千'],
    [110000000, 'japanese', '一億千万'],
    [2147483647, 'japanese-formal', '弐拾壱億四阡七百四拾八萬参阡六百四拾七'],
    [1e16, 'japanese', '一〇〇〇〇〇〇〇〇〇〇〇〇〇〇〇〇'],
    [101, 'trad-chinese-formal', '壹佰零壹'],
    [11, 'simp-chinese', '十一'],
    [10010, 'simp-chinese', '一万零十'],
    [1001001001001, 'simp-chinese-formal', '壹万亿零壹拾亿零壹佰万壹仟零壹'],
    [78010092, 'ethiopic-numeric', '፸፰፻፩፼፺፪'],
    [0, 'ethiopic-numeric', '0'],
    [21, 'nko-ordinal', '߂߁\u0307'],
    [-10, 'nko-ordinal', '-߁߀\u0323'],
    // past the rule's own range, as every browser goes on
    [10999, 'hebrew', 'י׳תתקצט'],
    [999999, 'hebrew', 'תתקצט׳תתקצט'],
    [1000000, 'hebrew', '1000000'],
    [4000, 'upper-roman', '4000'],
  ];
  for (const [n, style, text] of cases) {
    assert.strictEqual(styles.text(n, style), text, `${n} in ${style}`);
  }
  assert.deepStrictEqual(styles.marker(3, 'cjk-decimal'), {
    prefix: '',
    text: '三',
    suffix: '、',
  });
});

test('the ready-made counter styles are every document’s, under any it defines itself', () => {
  // CSS Counter Styles 3 (8) has them in the user agent's sheet: each was an
  // unknown name, and its numbers were decimal
  const styles = new CounterStyles();
  const cases: [number, string, string][] = [
    [-12, 'binary', '-1100'],
    [11, 'adlam', '𞥑𞥑'],
    // a symbol of two characters
    [16, 'greek-lower-modern', 'ιστ'],
    [28, 'lower-alpha-symbolic', 'bb'],
    // digits written as the first and the last of them
    [120, 'meetei', '꯱꯲꯰'],
    // a range
    [4, 'simple-lower-roman', 'iiii'],
    [5000, 'simple-lower-roman', '5000'],
    [21, 'circled-decimal', '㉑'],
    // a name is the style's own, in its own case
    [5, 'BINARY', '5'],
  ];
  for (const [n, style, text] of cases) {
    assert.strictEqual(styles.text(n, style), text, `${n} in ${style}`);
  }
  assert.deepStrictEqual(styles.marker(1, 'parenthesized-decimal'), {
    prefix: '',
    text: '⑴',
    suffix: ' ',
  });
  const own = counterStyleRule(
    'binary',
    parseStylesheet('@counter-style binary { symbols: x }').counterStyles![0]
      .declarations,
  )!;
  assert.strictEqual(
    new CounterStyles(new Map([[own.name, own.rule]])).text(2, 'binary'),
    'xx',
  );
});

test('a longhand style’s old name is an alias of the one it has now, and a style’s own names are read in any case', () => {
  assert.deepStrictEqual(
    [
      'Japanese-Informal',
      'korean-hangul-formal',
      'CJK-Ideographic',
      'NKO-Ordinal',
      'Foo',
    ].map(counterStyleName),
    ['japanese', 'korean-hangul', 'trad-chinese', 'nko-ordinal', 'Foo'],
  );
  assert.strictEqual(
    counterText(11, counterStyleName('cjk-ideographic')),
    '十一',
  );
  // so an element's `style` keeps it
  assert.deepStrictEqual(
    [
      specifiedValue('list-style-type', 'cjk-ideographic'),
      specifiedValue('list-style', 'japanese-informal inside'),
      specifiedValue('content', 'counter(a, UPPER-Roman)'),
    ],
    ['trad-chinese', 'inside japanese', 'counter(a, upper-roman)'],
  );
  // and a rule's own name, and those it names, as a page reads them
  assert.strictEqual(
    counterStyleRuleParts(' UPPER-Roman ', [])?.name,
    'upper-roman',
  );
  // an alias is of a value alone: a rule defines the name it says
  assert.strictEqual(
    counterStyleRuleParts('Japanese-Informal', [])?.name,
    'japanese-informal',
  );
  assert.strictEqual(
    counterStyleDescriptorText('system', 'extends Disc'),
    'extends disc',
  );
  assert.strictEqual(counterStyleDescriptorText('fallback', 'Foo'), 'Foo');
});

test('@counter-style defines a style, extends one, and falls back', () => {
  const styles = (css: string) => {
    const sheet = parseStylesheet(css);
    const rules = new Map<string, CounterStyleRule>();
    for (const { prelude, declarations } of sheet.counterStyles ?? []) {
      const style = counterStyleRule(prelude, declarations);
      if (style) rules.set(style.name, style.rule);
    }
    return new CounterStyles(rules);
  };
  const s = styles(
    '@counter-style chapter { system: extends upper-roman; ' +
      'prefix: "Ch. "; range: 1 3; fallback: lower-alpha }' +
      "@counter-style box { system: fixed; symbols: ◰ ◳; suffix: ': ' }" +
      '@counter-style w { system: additive; additive-symbols: 5 V, 1 I, ' +
      'calc(-1) Z; negative: "(" ")"; pad: 3 "*"; range: infinite infinite }' +
      '@counter-style bad { system: alphabetic; symbols: a inherit }' +
      '@counter-style decimal { system: cyclic; symbols: x }',
  );
  assert.deepStrictEqual(
    [1, 3, 4].map((n) => s.text(n, 'chapter')),
    ['I', 'III', 'd'],
    'its range, and its fallback past it',
  );
  assert.deepStrictEqual(s.marker(4, 'chapter').prefix, 'Ch. ', 'its prefix');
  assert.deepStrictEqual(
    [1, 2, 3].map((n) => s.text(n, 'box')),
    ['◰', '◳', '3'],
    'fixed: its symbols, then decimal',
  );
  assert.deepStrictEqual(
    [6, 0, -2].map((n) => s.text(n, 'w')),
    ['*VI', '**Z', '(II)'],
    'additive, a calc() of -1 clamped to 0, pad and a negative sign',
  );
  assert.strictEqual(s.text(2, 'bad'), '2', 'inherit is no symbol');
  assert.strictEqual(s.text(2, 'decimal'), '2', 'decimal is not redefined');
});

test("a @counter-style's integers are calculations too, and it keeps what a style between it and its base sets", () => {
  // WPT's descriptor-calc: a relative length is of the initial font
  const s = new CounterStyles(
    new Map(
      (
        parseStylesheet(
          '@counter-style a { system: extends upper-roman; ' +
            'range: calc(2 - sign(100em - 1px)) calc(5 + sign(100em - 1px)); ' +
            "pad: max(3, 4) '*'; prefix: '<' }" +
            '@counter-style b { system: fixed calc(1 + sign(100em - 1px)); symbols: g h }' +
            '@counter-style c { system: additive; ' +
            "additive-symbols: calc(2 + sign(100em - 1px)) 'calc(1)', 2 b, 1 a }" +
            "@counter-style d { system: extends a; suffix: '>' }",
        ).counterStyles ?? []
      ).map(({ prelude, declarations }) => {
        const { name, rule } = counterStyleRule(prelude, declarations)!;
        return [name, rule] as [string, CounterStyleRule];
      }),
    ),
  );
  assert.deepStrictEqual(
    [1, 6, 7].map((n) => s.text(n, 'a')),
    ['***I', '**VI', '7'],
  );
  assert.deepStrictEqual(
    [1, 2, 3, 4].map((n) => s.text(n, 'b')),
    ['1', 'g', 'h', '4'],
  );
  assert.deepStrictEqual(
    [1, 2, 3].map((n) => s.text(n, 'c')),
    ['a', 'b', 'calc(1)'],
  );
  assert.deepStrictEqual(s.marker(2, 'd'), {
    prefix: '<',
    text: '**II',
    suffix: '>',
  });
});

test('a disclosure triangle points along the lines closed and across them open', () => {
  // CSS Counter Styles 3, 6.3, and WPT's disclosure-styles: a style that
  // extends one is one, and a page's own triangle is not turned
  const s = new CounterStyles(
    new Map<string, CounterStyleRule>([
      ['mine', { extends: 'disclosure-closed' }],
      ['drawn', { system: 'cyclic', symbols: ['▸'] }],
    ]),
  );
  const at = (writingMode: string) =>
    ['ltr', 'rtl']
      .map(
        (direction) =>
          s.text(1, 'mine', { writingMode, direction }) +
          s.text(1, 'disclosure-open', { writingMode, direction }),
      )
      .join(' ');
  assert.strictEqual(at('horizontal-tb'), '▸▾ ◂▾');
  assert.strictEqual(at('vertical-rl'), '▾◂ ▴◂');
  assert.strictEqual(at('vertical-lr'), '▾▸ ▴▸');
  assert.strictEqual(at('sideways-rl'), '▾◂ ▴◂');
  assert.strictEqual(at('sideways-lr'), '▴▸ ▾▸');
  assert.strictEqual(s.text(1, 'drawn', { direction: 'rtl' }), '▸');
});

test('a counter style is looked for from the shadow tree whose rule named it, outward', async () => {
  // CSS Scoping 1, 3.5, WPT's override-in-shadow-dom, fallbacks-in-shadow-dom
  // and shadow-dom-part: a tree's `@counter-style` rules were not read
  const html = (inner: string) =>
    '<style>ol{list-style-position:inside;margin:0;padding:0}' +
    "@counter-style foo{system:cyclic;symbols:A B;suffix:' '}" +
    "@counter-style bar{system:fixed 9;symbols:Q;fallback:foo;suffix:' '}" +
    '#p::part(l){list-style-type:foo}</style>' +
    '<ol style="list-style-type:foo"><li>doc</li></ol>' +
    '<div id="p"><template shadowrootmode="open"><style id="own">' +
    inner +
    '</style><style>ol{list-style:inside}.f{list-style-type:foo}' +
    '.b{list-style-type:bar}.z{list-style-type:baz}.k{list-style-type:circle}' +
    'p::before{counter-increment:c;content:counter(c,foo) " "}' +
    '::slotted(i){display:list-item;list-style:inside foo}</style>' +
    '<ol class="f"><li>own</li></ol><ol class="b"><li>outer</li></ol>' +
    '<ol class="z"><li>fallen</li></ol><ol part="l"><li>part</li></ol>' +
    '<p>text</p><b class="k"></b><slot></slot></template><i>slotted</i></div>';
  const rules =
    "@counter-style foo{system:cyclic;symbols:X Y;suffix:' '}" +
    "@counter-style baz{system:fixed 9;symbols:R;fallback:foo;suffix:' '}";
  let handle: ReturnType<typeof useHtmlHandle> | null = null;
  function Doc() {
    handle = useHtmlHandle();
    return h(Html, {
      source: html(rules),
      partial: false,
      ref: handle.ref,
      'data-testname': 'doc',
    });
  }
  await renderX11(h(Doc), { backend: 'mock' });
  const el = view(screen.getByTestName('doc') as DrawnNode);
  assert.strictEqual(
    drawnText(el),
    'A docX ownA outerX fallenA partX textY slotted',
  );
  // a name no rule may define is the same from every tree: what names it
  // moving to another is no change (WPT's
  // list-style-type-transition-tree-scope-keyword)
  const root = shadowRootOf(findById(el.document, 'p')!)!;
  const treeOf = (cls: string) => {
    const found = root.children.find(
      (n) => (n as DomElement).attribs?.class === cls,
    ) as DomElement;
    const { styles } = (
      el as unknown as {
        _tree: { styles: Map<DomElement, { style: ComputedStyle }> };
      }
    )._tree;
    return styles.get(found)!.style.listStyleTypeTree;
  };
  assert.ok(treeOf('f') === root, 'foo is of the tree');
  assert.ok(treeOf('k') === null, 'circle is of none');
  // a page's script writes the tree's sheet again
  const own = root.children[0] as DomElement;
  const text = own.children[0] as unknown as { data: string };
  text.data = "@counter-style foo{system:cyclic;symbols:M N;suffix:' '}";
  await act(() =>
    handle!.refresh([{ type: 'characterData', target: text as never }]),
  );
  assert.strictEqual(
    drawnText(el),
    'A docM ownA outer1. fallenA partM textN slotted',
  );
});

test('a ::marker counts, the first thing its item holds, and what it resets is within its item', async () => {
  // WPT's css-lists/marker-counter, which Firefox passes
  assert.strictEqual(
    await documentText(
      '<style>ol{counter-reset:n;list-style-position:inside}' +
        'li::marker{counter-increment:n;content:"[" counters(n,":") "] "}' +
        '.set::marker{counter-set:n 10}.reset::marker{counter-reset:n}' +
        '.reset::after{counter-increment:n;content:" (" counters(n,":") ")"}' +
        '</style><ol><li>a</li><li class="set">b</li><li>c</li>' +
        '<li class="reset">d</li><li>e</li></ol>',
    ),
    '[1] a[10] b[11] c[11:1] d (11:2)[12] e',
  );
  // and its own list-item is the number it shows
  assert.strictEqual(
    await documentText(
      '<style>ol{list-style-position:inside}' +
        '.two::marker{counter-increment:list-item 2}</style>' +
        '<ol><li>a</li><li class="two">b</li><li>c</li></ol>',
    ),
    '1. a4. b5. c',
  );
});

metric("a list's marker is written in its counter style", async () => {
  // A `@counter-style` was skipped whole and every style past a dozen was
  // decimal. A marker is its style's prefix, its number and its suffix:
  // `、` sets it against the text, where a suffix that ends in a space is
  // set off by that space's width in the marker's face
  const text = await documentText(
    '<style>@counter-style star { system: cyclic; symbols: "*"; ' +
      'suffix: " " } ol { list-style-position: inside }</style>' +
      '<ol style="list-style-type: star"><li>a</li></ol>' +
      '<ol style="list-style-type: cjk-decimal"><li>b</li></ol>' +
      '<ol style="list-style-type: symbols(alphabetic \'x\' \'y\')" start="3">' +
      '<li>c</li></ol><p style="counter-reset: n 12">' +
      '<span style="content: none"></span></p>',
  );
  assert.ok(text.includes('* a'), JSON.stringify(text));
  assert.ok(text.includes('一、b'), JSON.stringify(text));
  assert.ok(text.includes('xx c'), JSON.stringify(text));
});

test('a <q> is in quotation marks, and a nested one in the next pair', async () => {
  // HTML's rendering: `q::before { content: open-quote }` and its close,
  // which the user-agent sheet did not have, so a quotation was bare
  const text = await documentText('<p><q>say <q>hi</q></q></p>');
  assert.strictEqual(text.trim(), '\u201csay \u2018hi’\u201d');
});

test("a <q>'s marks are its language's", async () => {
  // `quotes: auto`, the initial value (CSS Content 3, 2.1): the marks of
  // the element's language, from CLDR as Chrome has them, a region's
  // where they differ from its language's, and English's for one with
  // none of its own
  const marks = async (markup: string) => (await documentText(markup)).trim();
  const nested = '<q>a <q>b</q></q>';
  assert.strictEqual(await marks(`<p lang="fr">${nested}</p>`), '«a «b»»');
  assert.strictEqual(await marks(`<p lang="fr-CH">${nested}</p>`), '«a ‹b›»');
  assert.strictEqual(await marks(`<p lang="de">${nested}</p>`), '„a ‚b‘“');
  assert.strictEqual(await marks(`<p lang="ja">${nested}</p>`), '「a 『b』」');
  assert.strictEqual(await marks(`<p lang="en-GB">${nested}</p>`), '“a ‘b’”');
  // the page's own language, and a pair a rule sets over it
  assert.strictEqual(
    await marks(
      '<meta http-equiv="content-language" content="ru"><p>' + nested + '</p>',
    ),
    '«a „b“»',
  );
  assert.strictEqual(
    await marks(`<style>p{quotes:"<" ">"}</style><p lang="fr">${nested}</p>`),
    '<a <b>>',
  );
});

test('quotes: auto is for the language around the element, and match-parent keeps the marks of what it is in', async () => {
  // CSS Content 3, 2.4.1, WPT's quotes-030, quotes-match-parent-001 and
  // quotes-computed
  const marks = async (markup: string) => (await documentText(markup)).trim();
  const nested =
    '<p lang="en"><q>two <q lang="ja">three <q lang="fr">four</q></q></q></p>';
  assert.strictEqual(await marks(nested), '“two ‘three 『four』’”');
  const french =
    '<div lang="fr"><q lang="de">a <q lang="sv">b <q lang="en">c</q></q></q></div>';
  assert.strictEqual(
    await marks(`<style>q q{quotes:match-parent}</style>${french}`),
    '«a «b «c»»»',
  );
  // on a pseudo-element, down through what only inherits it, and over a
  // pair of strings
  assert.strictEqual(
    await marks(
      `<style>q q::before,q q::after{quotes:match-parent}</style>` + nested,
    ),
    '“two ‘three 『four』’”',
  );
  assert.strictEqual(
    await marks(
      '<style>.m{quotes:match-parent}.m q{quotes:inherit}</style>' +
        '<div lang="fr"><div lang="de"><div class="m" lang="sv"><i><q>a</q></i></div></div></div>',
    ),
    '«a»',
  );
  assert.strictEqual(
    await marks(
      '<style>div{quotes:"<" ">" "[" "]"}q{quotes:match-parent}</style>' +
        '<div><q>a <q>b</q></q></div>',
    ),
    '<a [b]>',
  );
  const { node } = await render(
    '<div id="p" style="quotes:Match-Parent"><p id="c">x</p></div>',
  );
  const el = view(node);
  for (const id of ['p', 'c']) {
    assert.strictEqual(
      el.computedStyle(findById(el.document, id)!)!.quotes,
      'match-parent',
      id,
    );
  }
});

test('::before and ::after hold their content, around the element', async () => {
  assert.strictEqual(
    await documentText(
      '<style>p:before{content:"[" attr(title) "] "}' +
        // the space after a hex escape is the escape's, so two for one
        'p::after{content:" \\2014  end"}</style><p title="T">body</p>',
    ),
    '[T] body — end',
  );
  // `none` after a string makes no box, and nothing else gets content
  assert.strictEqual(
    await documentText(
      '<style>div:before{content:"FAIL";content:none}' +
        'div{content:"FAIL"}</style><div>ok</div>',
    ),
    'ok',
  );
});

test('counters nest, and a reset reaches the siblings after it', async () => {
  assert.strictEqual(
    await documentText(
      '<style>ol{counter-reset:item;list-style:none}' +
        'li:before{counter-increment:item;content:counters(item,".") " "}' +
        '</style><ol><li>a<ol><li>b</li><li>c</li></ol></li><li>d</li></ol>',
    ),
    '1 a1.1 b1.2 c2 d',
  );
  // `h1` resets `sub` for the `h2`s after it, and each `h2` counts both
  assert.strictEqual(
    await documentText(
      '<style>body{counter-reset:sec}' +
        'h1{counter-increment:sec;counter-reset:sub}' +
        'h1:before{content:counter(sec) ". "}' +
        'h2{counter-increment:sub}' +
        'h2:before{content:counter(sec) "." counter(sub) " "}</style>' +
        '<h1>A</h1><h2>x</h2><h2>y</h2><h1>B</h1><h2>z</h2>',
    ),
    '1. A1.1 x1.2 y2. B2.1 z',
  );
});

/** The markers a document's list items draw, in document order. */
async function markersOf(source: string): Promise<string[]> {
  const { node } = await render(source, 300);
  type B = { marker: { text: string } | null; children: B[] };
  const root = (view(node) as unknown as { _tree: { root: B } })._tree.root;
  const out: string[] = [];
  const walk = (b: B): void => {
    if (b.marker) out.push(b.marker.text);
    b.children.forEach(walk);
  };
  walk(root);
  cleanup();
  return out;
}

metric('a pseudo-element set list-item has a marker', async () => {
  // CSS 2.1 12.5: outside it, or its content's start where it is inside
  const { node } = await render(
    '<style>#a::after{content:"x";display:list-item;margin-left:1em}' +
      '#b::before{content:"y";display:list-item;' +
      'list-style-position:inside}</style>' +
      '<div id="a">a</div><div id="b">b</div>',
  );
  const el = view(node);
  type Marked = LaidBox & {
    pseudo: string | null;
    marker: { text: string } | null;
  };
  const after = (boxOf(el, 'a').children as Marked[]).find(
    (child) => child.pseudo === 'after',
  );
  assert.ok(after?.marker, 'an outside marker');
  assert.strictEqual(after.marker.text, '\u2022');
  assert.ok(drawnText(el).includes('\u2022 y'), 'an inside one, in its text');
});

metric(
  'an inline flow-root list-item counts and has its marker, and is the block one as an item or a float',
  async () => {
    // WPT's css-lists/inline-block-list and -marker
    const li = 'display: inline flow-root list-item';
    const { node } = await render(
      `<style>.i { ${li} } .b { display: inline-block }</style>` +
        '<ol style="padding-left: 40px"><li id="a" class="i">a</li> <li id="b" class="i">b</li>' +
        '<li id="c">c</li></ol>' +
        '<div style="display: flex"><span id="flex" class="i">x</span></div>' +
        '<span id="float" class="i" style="float: left">x</span>' +
        '<ruby><rt id="rt" style="display: flow-root">x</rt></ruby>' +
        '<span id="plain" class="b">x</span>',
    );
    const el = view(node);
    type Item = { x: number; marker: { text: string; x: number } | null };
    const box = (id: string) => boxOf(el, id) as unknown as Item;
    const display = (id: string) =>
      el.computedStyle(findById(el.document, id)!)!.display;
    assert.deepStrictEqual(
      ['a', 'b', 'c'].map((id) => box(id).marker?.text),
      ['1.', '2.', '3.'],
    );
    // outside its own box, on the one line both are on
    for (const id of ['a', 'b']) {
      const { x, marker } = box(id);
      assert.ok(marker && marker.x < x && marker.x > x - 40, id);
    }
    assert.strictEqual(display('a'), 'inline flow-root list-item');
    assert.strictEqual(display('flex'), 'flow-root list-item');
    assert.strictEqual(display('float'), 'flow-root list-item');
    assert.ok(box('flex').marker, 'a flex item has its marker');
    // and an inline block that is none has none, whatever it was made of
    assert.strictEqual(box('plain').marker ?? null, null);
    assert.strictEqual(box('rt').marker ?? null, null);
  },
);

metric(
  'an inline list-item is an inline box that counts, its marker at the start of its text',
  async () => {
    // CSS Lists 3, 3.4: an inline box has no outside for a marker, so it is
    // inside whatever `list-style-position` says (WPT's css-lists/inline-
    // list and inline-list-marker). Dropped, the value left an <li> the
    // block its user agent rule makes it
    const { node } = await render(
      '<style>.i { display: inline list-item } .b::before { content: "g"; display: inline list-item }</style>' +
        '<ol style="width: 600px"><li id="a" class="i">one</li> <li id="b" class="i" style="list-style-position: inside">two</li>' +
        '<li id="c">three</li></ol>' +
        '<ul><li id="d" class="i">four<div>five</div>six</li></ul>' +
        '<p id="p" class="b">x</p>' +
        '<div style="display: flex"><span id="flex" class="i">x</span></div>' +
        '<span id="float" class="i" style="float: left">x</span>' +
        '<ruby id="ruby"><li id="r" class="i"><span id="s" style="display: block">x</span></li></ruby>',
    );
    const el = view(node);
    const display = (id: string) =>
      el.computedStyle(findById(el.document, id)!)!.display;
    const text = drawnText(el);
    assert.ok(text.includes('1. one 2. two'), text);
    // once, however many pieces a block breaks it into: `d`'s, the
    // ::before's and the ruby's
    assert.strictEqual(text.split('\u2022').length - 1, 3, text);
    assert.ok(/\u2022 four\s*five\s*six/.test(text), text);
    assert.ok(text.includes('\u2022 gx'), text);
    const c = boxOf(el, 'c') as unknown as { marker: { text: string } | null };
    assert.strictEqual(c.marker?.text, '3.');
    assert.strictEqual(display('a'), 'inline list-item');
    // a block for being an item or a float, its marker outside it
    assert.strictEqual(display('flex'), 'list-item');
    assert.strictEqual(display('float'), 'list-item');
    // and what one in a ruby holds is inlinified
    assert.strictEqual(display('s'), 'inline-block');
  },
);

metric("an outside marker takes its item's emphasis marks", async () => {
  // it is no part of a line, so the marks a line's text takes were not
  // drawn over it (WPT's css-pseudo/marker-content-024); an inside one is
  // in the line, and takes them there
  const { node } = await render(
    '<style>li{text-emphasis-style:circle}::marker{content:"XY"}' +
      '#b{list-style-position:inside}</style>' +
      '<ol><li id="a">a</li><li id="b">b</li></ol>',
  );
  const el = view(node);
  type Marked = LaidBox & { marker: { marks?: unknown[] | null } | null };
  assert.strictEqual(
    (boxOf(el, 'a') as Marked).marker?.marks?.length,
    2,
    'a mark over each of its letters',
  );
  assert.ok(
    !(boxOf(el, 'b') as Marked).marker?.marks?.length,
    'none of its own inside',
  );
});

test('a list counts with the list-item counter, down where it is reversed', async () => {
  // `<ol reversed>` counts its items down to 1, and to an item's `value`
  // before it: its counter is `reversed(list-item)`, which starts at as
  // many as its scope counts (CSS Lists 3, 4.4.2)
  assert.deepStrictEqual(await markersOf('<ol reversed><li>a<li>b<li>c</ol>'), [
    '3.',
    '2.',
    '1.',
  ]);
  assert.deepStrictEqual(
    await markersOf('<ol reversed><li>a<li value=6>b<li>c</ol>'),
    ['7.', '6.', '5.'],
  );
  assert.deepStrictEqual(
    await markersOf('<ol reversed start=10><li>a<li>b</ol>'),
    ['10.', '9.'],
  );
  // a list in an item is a counter of its own, and the outer goes on
  assert.deepStrictEqual(
    await markersOf('<ol reversed><li>a<ol reversed><li>x<li>y</ol><li>b</ol>'),
    ['2.', '2.', '1.', '1.'],
  );
  // and it starts from the items it holds, whatever list item comes after
  // it (HTML 4.4.5; WPT's grouping-ol-rev-reftest-001): it started at 4
  assert.deepStrictEqual(
    await markersOf(
      '<span><ol reversed><li>a<li>b<li>c</ol>' +
        '<p style="display:list-item">p</p></span>',
    ),
    ['3.', '2.', '1.', '•'],
  );
  // but where it holds none, from what counts on it (CSS Lists 3, 4.4.2;
  // WPT's css-lists/li-value-reversed-006e): it started at 0
  assert.deepStrictEqual(
    await markersOf(
      '<ol reversed></ol><ol style="counter-reset:none">' +
        '<li style="counter-increment:list-item -2">a' +
        '<li style="counter-increment:list-item -2">b' +
        '<li style="counter-increment:list-item -2">c</ol>',
    ),
    ['6.', '4.', '2.'],
  );
  // `start`, `value` and `type`, and an item that counts by what it says
  assert.deepStrictEqual(
    await markersOf(
      '<ol start=5><li>a<li value=10>b<li>c' +
        '<li style="counter-increment:list-item 5">d</ol>' +
        '<ol type=a><li>a<li type=I>b</ol><ul type=square><li>x</ul>',
    ),
    ['5.', '10.', '11.', '16.', 'a.', 'II.', '▪'],
  );
});

test('a counter is given no value a double cannot count from by one', () => {
  // WPT's css-counter-styles/simp-chinese-formal: 10^16 - 1 is no double,
  // and read as 10^16 it was past the last number a Chinese style writes
  const limit = Number.MAX_SAFE_INTEGER;
  assert.deepStrictEqual(
    parseCounterList('a 9999999999999999 b -9999999999999999 c 5000000000', 0),
    [
      { name: 'a', value: limit },
      { name: 'b', value: -limit },
      { name: 'c', value: 5000000000 },
    ],
  );
});

test('a dir counts nothing of its own, so its items go on with the list around it', async () => {
  // HTML 15.3.7's sheet resets `list-item` on an `ol`, a `ul` and a `menu`,
  // and not on a `dir` (WPT's grouping-li-reftest-list-owner-not-dir)
  assert.deepStrictEqual(
    await markersOf(
      '<style>li{list-style-type:decimal}</style>' +
        '<ol><li>a<dir><li>b<li>c</dir><li>d</ol>',
    ),
    ['1.', '2.', '3.', '4.'],
  );
});

test("an item is aligned as its list is, its start and end its list's", async () => {
  // HTML 15.3.7: `li { text-align: match-parent }`, so an item that runs
  // the other way from its list still starts where the list does
  const { node } = await render(
    '<ul dir="rtl"><li id="a" dir="ltr">a</li></ul>' +
      '<ul><li id="b" dir="rtl">b</li></ul>',
    300,
  );
  const el = view(node);
  const align = (id: string) =>
    (boxOf(el, id) as unknown as { style: { textAlign: string } }).style
      .textAlign;
  assert.strictEqual(align('a'), 'right');
  assert.strictEqual(align('b'), 'left');
});

test('a marker is its type written out, a string, or its ::marker content', async () => {
  assert.deepStrictEqual(
    await markersOf(
      '<ol style="list-style-type:lower-greek"><li>a<li>b</ol>' +
        '<ul style="list-style-type:\'→ \'"><li>x</ul>' +
        '<style>.m li::marker { content: "(" counter(list-item) ")" }</style>' +
        '<ol class=m><li>a<li>b</ol>',
    ),
    ['α.', 'β.', '→ ', '(1)', '(2)'],
  );
});

test('a reset in an element whose parent has the counter reaches its later siblings too', async () => {
  // an element inherits its counters from the sibling before it, and from
  // its parent where there is none (CSS Lists 3, 4.4.1, as
  // w3c/csswg-drafts#5477 has it; WPT css-lists/counters-scope-00*,
  // 2026-11-19): the parent's counter is the one outside
  assert.strictEqual(
    await documentText(
      '<style>.reset{counter-reset:c} .use{counter-increment:c}' +
        '.use:before{content:counters(c,".") " "}' +
        '.rb:before{counter-reset:c;content:"R "}</style>' +
        '<div><span class=reset></span><span class=use></span>' +
        '<span class=reset></span><span class=use></span>' +
        '<span class=rb><span class=use></span><span class=reset></span>' +
        '<span class=use></span></span></div>',
    ),
    '1 1 R 1.1 1.1',
  );
  const scope = (body: string) =>
    documentText(
      '<style>.s{counter-reset:c 1}.s::before,.s::after{content:counter(c)}' +
        '.c::before{content:counter(c)}.one::before{counter-reset:c 2}' +
        '.two{counter-reset:c 3}</style>' +
        body,
    );
  // a pseudo-element's reaches what comes after it in its element, and no
  // further; an element's reaches its siblings and their descendants, the
  // parent's ::after among them, and not what is beside the parent
  assert.strictEqual(
    (
      await scope(
        '<div><span class=s><span class="one c"><span class=c></span></span>' +
          '<span class=c></span></span><span class=c></span></div>',
      )
    ).replace(/\s/g, ''),
    '122111',
  );
  assert.strictEqual(
    (
      await scope(
        '<div><span class=s><span class="two c"><span class=c></span></span>' +
          '<span class=c></span></span><span class=c></span></div>',
      )
    ).replace(/\s/g, ''),
    '133331',
  );
  // a later sibling's reset takes its place rather than nesting in it, at
  // whatever depth it is
  assert.strictEqual(
    (
      await documentText(
        '<style>.r{counter-reset:c}.i{counter-increment:c}' +
          '.i::before{content:counters(c,".") " "}</style>' +
          '<div class=r><b class=i></b><b class=r></b><b class=i></b>' +
          '<b class=r></b><b class=i></b></div>',
      )
    ).trim(),
    '1 1.1 1.1',
  );
  // and a list counts in its item alone, whatever is beside it
  assert.strictEqual(
    await documentText(
      '<style>li{list-style:none}li::before{content:counters(list-item,".")}' +
        '</style><ol><li><ol><li></li><li></li></ol><p></p></li><li></li>' +
        '<ol><li></li></ol><li></li></ol>',
    ),
    '11.11.222.13',
  );
  // counter-set changes the counter in scope, after the element counts
  assert.strictEqual(
    await documentText(
      '<style>body{counter-reset:n} p{counter-increment:n}' +
        'p:before{content:counter(n) " "} .jump{counter-set:n 10}</style>' +
        '<p>a</p><p class=jump>b</p><p>c</p>',
    ),
    '1 a10 b11 c',
  );
});

test('a counter is reset, set and incremented by a calculation, rounded to an integer', async () => {
  // CSS Values 4, 10.9. `counter-reset: a calc(3 + 5)` was no value. Each
  // is what Chrome computes.
  const cases: [string, string][] = [
    ['a calc(3 + 5)', 'a 8'],
    ['a calc(2.5)', 'a 3'],
    ['a calc(-2.5)', 'a -2'],
    ['a calc(2.4) b', 'a 2 b *'],
    ['a calc(infinity)', 'a 2147483647'],
    ['a calc(NaN)', 'a 0'],
    ['a min(3,4) b', 'a 3 b *'],
    ['a calc(1em/1px)', 'a 16'],
    ['a sign(2em - 1px)', 'a 1'],
    ['a calc(1px)', 'none'],
    ['a calc(1) 2', 'none'],
    ['a calc(1)calc(2)', 'none'],
    ['calc(1) a', 'none'],
    ['a 2.5', 'none'],
  ];
  const properties = ['counter-reset', 'counter-set', 'counter-increment'];
  const { node } = await render(
    '<body style="font-size:16px">' +
      cases
        .map(([value], i) =>
          properties
            .map((p, k) => `<p id="c${i}-${k}" style="${p}:${value}"></p>`)
            .join(''),
        )
        .join('') +
      '<style>#x{counter-reset:n calc(3 + 5)}#x::before{content:counter(n)}' +
      '</style><p id="x"></p>',
  );
  const el = view(node);
  cases.forEach(([value, want], i) =>
    properties.forEach((p, k) => {
      assert.strictEqual(
        el.computedStyle(findById(el.document, `c${i}-${k}`)!)![p],
        want.replace('*', k === 2 ? '1' : '0'),
        `${p}: ${value}`,
      );
    }),
  );
  assert.match(drawnText(el), /8/);
});

test('an increment past the range of a counter leaves it where it was', async () => {
  // WPT counter-reset-increment-overflow-underflow: it stopped at the end
  // of the range, 2147483647. Chrome's answers
  assert.strictEqual(
    await documentText(
      '<style>p:before{content:counter(o) " "} p{counter-increment:o 50000000}' +
        ' #d p:before{content:counter(u) " "}' +
        ' #d p{counter-increment:u -50000000}</style>' +
        '<div style="counter-reset:o 2000000000"><p></p><p></p><p></p>' +
        '<p style="counter-increment:o 47483647"></p>' +
        '<p style="counter-increment:o 1"></p>' +
        '<p style="counter-increment:o -1"></p></div>' +
        '<div id="d" style="counter-reset:u -2000000000"><p></p><p></p><p></p>' +
        '<p style="counter-increment:u -47483648"></p>' +
        '<p style="counter-increment:u -1"></p></div>',
    ),
    '205000000021000000002100000000214748364721474836472147483646' +
      '-2050000000-2100000000-2100000000-2147483648-2147483648',
  );
});

test('quotes open and close by depth, and none writes nothing', async () => {
  assert.strictEqual(
    await documentText(
      '<style>q:before{content:open-quote} q:after{content:close-quote}' +
        '</style><p><q>outer <q>inner</q> back</q></p>',
    ),
    '“outer ‘inner’ back”',
  );
  assert.strictEqual(
    await documentText(
      '<style>q{quotes:"<" ">"} q:before{content:open-quote}' +
        'q:after{content:close-quote} i:before{content:close-quote "!"}' +
        '</style><q>a<q>b</q></q><i></i>',
    ),
    // the innermost pair repeats, and a close with nothing open writes
    // nothing of its own
    '<a<b>>!',
  );
});

/** The first letters a document has: the text in each, its colour, and
 *  whether it floats. */
async function firstLetters(
  source: string,
): Promise<{ text: string; color: string; float: boolean }[]> {
  const { node } = await render(source, 300);
  type B = {
    pseudo: string | null;
    text: string;
    isFloat: boolean;
    style: { color: string };
    children: B[];
  };
  const root = (view(node) as unknown as { _tree: { root: B } })._tree.root;
  const out: { text: string; color: string; float: boolean }[] = [];
  const walk = (b: B): void => {
    if (b.pseudo === 'first-letter') {
      out.push({
        text: b.children.map((c) => c.text).join(''),
        color: b.style.color,
        float: b.isFloat,
      });
    }
    b.children.forEach(walk);
  };
  walk(root);
  return out;
}

test('::first-letter takes the letter and the punctuation around it', async () => {
  const green = parseColor('green');
  assert.deepStrictEqual(
    await firstLetters(
      '<style>p::first-letter{color:green}</style><p>\u201cT\u201d est</p>',
    ),
    [{ text: '\u201cT\u201d', color: green, float: false }],
  );
  // CSS 2's single colon, down into the first block, inside a span, and a
  // float for a drop cap; the text is the document's all the same
  assert.deepStrictEqual(
    await firstLetters(
      '<style>div:first-letter{color:green;float:left}</style>' +
        '<div><p><b>(Q)uick</b></p><p>Later</p></div>',
    ),
    [{ text: '(Q)', color: green, float: true }],
  );
  assert.strictEqual(
    await documentText(
      '<style>p::first-letter{color:green}</style><p>(Q)uick</p>',
    ),
    '(Q)uick',
  ); // a letter is a grapheme cluster, a conjunct's too, and takes any
  // punctuation before it with the space between, and after it all but an
  // open or a dash, across typographic space that is no word separator
  // (css-pseudo/first-letter-trailing-punctuation.html, first-letter-hi-001)
  const letters = async (text: string) =>
    (
      await firstLetters(
        '<style>p::first-letter{color:green}</style><p>' + text + '</p>',
      )
    ).map((l) => l.text);
  for (const [text, letter] of [
    ['_T_est', '_T_'],
    ['\u2013Test', '\u2013T'],
    ['T(rail', 'T'],
    ['T\u2013rail', 'T'],
    ['\u00abT\u00a0\u00bbest', '\u00abT'],
    ['T\u2003.est', 'T\u2003.'],
    ['T.\u2003est', 'T.'],
    ['\u0915\u094d\u0937\u0923', '\u0915\u094d\u0937'],
  ]) {
    assert.deepStrictEqual(await letters(text), [letter], text);
  }
});

test('a floated ::first-letter is no part of the line, so a space after it in a text of its own goes', async () => {
  // WPT's css-pseudo/first-letter-and-whitespace: Chrome draws "AA"
  const page = (text: string) =>
    '<style>p::first-letter{float:left}</style><p>' + text + '</p>';
  assert.strictEqual(
    await documentText(page(' <!---->A<!----> <!---->A')),
    'AA',
  );
  assert.strictEqual(await documentText(page('A B')), 'AB');
  // one that is in the line keeps it
  assert.strictEqual(
    await documentText(
      '<style>p::first-letter{color:green}</style><p> <!---->A<!----> <!---->A</p>',
    ),
    'A A',
  );
});

test("::first-letter takes Dutch's ij as one letter, by the language the text is in", async () => {
  // CSS Pseudo 4, 2.4 (WPT's first-letter-digraph): `ij` and `IJ`, and not
  // `Ij`, in Dutch by any region, whoever's `lang` it is; in any other
  // language the `i` alone
  const letters = async (body: string) =>
    (
      await firstLetters('<style>p::first-letter{color:green}</style>' + body)
    ).map((l) => l.text);
  assert.deepStrictEqual(
    await letters(
      '<div lang="nl"><p>IJsselmeer</p><p>ijsselmeer</p>' +
        '<p>\u201cIJssel\u201d</p><p>Ijotalen</p></div>' +
        '<p lang="nl-SR">IJssel</p>',
    ),
    ['IJ', 'ij', '\u201cIJ', 'I', 'IJ'],
  );
  assert.deepStrictEqual(
    await letters('<p lang="en">IJsselmeer</p><p>ijssel</p>'),
    ['I', 'i'],
  );
});

test('::first-letter is not found past a break or an inline-block', async () => {
  const css = '<style>p::first-letter{color:green}</style>';
  assert.deepStrictEqual(await firstLetters(css + '<p><br>Two</p>'), []);
  assert.deepStrictEqual(
    await firstLetters(
      css + '<p><span style="display:inline-block">x</span> y</p>',
    ),
    [],
  );
  // a float is no part of the line, and an empty element is nothing on it
  assert.deepStrictEqual(
    (
      await firstLetters(
        css + '<p><span style="float:left">f</span><i></i> Yes</p>',
      )
    ).map((l) => l.text),
    ['Y'],
  );
  // `<q>`'s open quote is in a text of its own, and is the first letter
  // on its own, the letter after it in its own style; a quote that no
  // letter follows on its line gives the style back
  const q = '<style>q::before{content:open-quote}</style>';
  assert.deepStrictEqual(
    (await firstLetters(css + q + '<p><q>Hi</q> there</p>')).map((l) => l.text),
    ['\u201c'],
  );
  assert.deepStrictEqual(
    (await firstLetters(css + '<p><span>"</span>abc"</p>')).map((l) => l.text),
    ['"'],
  );
  assert.deepStrictEqual(
    await firstLetters(css + '<p><i>\u201c</i><br>Hi</p>'),
    [],
  );
  // the first formatted line is in the first block in the flow, which an
  // empty one has none of, and the text after it is on no first line
  // (css-pseudo/first-letter-require-first-formatted-line.html)
  const div = '<style>.t::first-letter{color:green}</style>';
  assert.deepStrictEqual(
    await firstLetters(div + '<div class="t"><div> </div>X</div>'),
    [],
  );
  assert.deepStrictEqual(
    (await firstLetters(div + '<div class="t"><div>Y</div>X</div>')).map(
      (l) => l.text,
    ),
    ['Y'],
  );
});

test("::first-letter is looked for after an item's own marker, an inside one's text too", async () => {
  // CSS Pseudo 4, 2.3: a list item's marker is no part of what its first
  // letter is found in. An inside marker is an inline box at the start of
  // the item, and its text was the first the search met: the bullet, or
  // the first letter of a marker written as a string
  // (css-pseudo/first-letter-skip-marker.html)
  const css =
    '<style>li::first-letter{color:green}' +
    'ol,ul{list-style-position:inside}</style>';
  const letters = async (list: string) =>
    (await firstLetters(css + list)).map((l) => l.text);
  assert.deepStrictEqual(await letters('<ul><li>item</li></ul>'), ['i']);
  assert.deepStrictEqual(
    await letters('<ol><li style="list-style-type:\'marker \'">item</li></ol>'),
    ['i'],
  );
  assert.deepStrictEqual(
    await letters(
      '<style>.m::marker{content:"marker "}</style>' +
        '<ol><li class="m">item</li></ol>',
    ),
    ['i'],
  );
  // and a list's own first letter is past its first item's marker
  assert.deepStrictEqual(
    (
      await firstLetters(
        '<style>ul::first-letter{color:green}' +
          'ul{list-style-position:inside}</style><ul><li>item</li></ul>',
      )
    ).map((l) => l.text),
    ['i'],
  );
});

test('a pseudo-element is a box of its own display', async () => {
  const { node } = await render(
    '<style>.cf:after{content:"";display:block;height:10px}' +
      '.cf:before{content:"x";display:table-column}</style>' +
      '<div class="cf" id="cf"><span>in</span></div>',
    300,
  );
  type B = { pseudo: string | null; kind: string; children: B[] };
  const cf = boxOf(view(node), 'cf') as unknown as B;
  const pseudos = cf.children
    .filter((b) => b.pseudo)
    .map((b) => [b.pseudo, b.kind]);
  // the column renders nothing, so it makes no box
  assert.deepStrictEqual(pseudos, [['after', 'block']]);
});

test("a display: contents element's ::before and ::after are items of the flex or grid box around it", async () => {
  // Styled from the element's own `contents`, which says nothing of what it
  // is in, the two went inline in one anonymous block: no `gap` between them
  // and neither sized. Every number and `display` here is Chrome's, and
  // every `min-width`, which keeps its `auto` on an item alone.
  const sheet =
    '<style>body{margin:0}.i{width:40px;height:20px}.c{display:contents}' +
    '.b::before{content:"";width:10px;height:20px}' +
    '.b::after{content:"";width:30px;height:20px}' +
    '.row{display:flex;gap:5px;position:relative}' +
    '.cols,.incols{grid-template-columns:10px 40px 30px 20px;gap:5px}' +
    '.cols{display:grid}.incols{display:inline-grid}' +
    '.inrow{display:inline-flex;gap:5px;width:300px}' +
    '.wb{display:-webkit-box}' +
    '.o::before{order:1}.o::after{order:-1}' +
    '.p::before{grid-column:4}.p::after{grid-column:2}' +
    '.ib::before{display:inline-block}.ib::after{display:inline-flex}' +
    '.tc::before{display:table-cell}.tc::after{display:inline-table}' +
    '.fl::before{float:left}.fl::after{position:absolute;left:0;top:0}' +
    '</style>';
  const items = {
    a: [15, 0],
    z: [95, 0],
    before: 'block',
    after: 'block',
    minWidth: { before: 'auto', after: 'auto' },
    boxes: ['before', 'a', 'after', 'z'],
  };
  // each in an anonymous block, with nothing in it to make it any size
  const inline = {
    a: [0, 0],
    z: [40, 0],
    before: 'inline',
    after: 'inline',
    minWidth: { before: '0px', after: '0px' },
    boxes: [null, 'a', null, 'z'],
  };
  const cases: (Omit<typeof items, 'boxes'> & {
    holder: string;
    classes?: string;
    /** In a second `display: contents` element. */
    nested?: boolean;
    style?: string;
    boxes: (string | null)[];
  })[] = [
    { ...items, holder: 'row' },
    { ...items, holder: 'cols' },
    { ...items, holder: 'inrow' },
    { ...items, holder: 'incols' },
    { ...items, holder: 'row', nested: true },
    // what places an item places them
    { ...items, holder: 'row', classes: 'o', a: [35, 0], z: [80, 0] },
    { ...items, holder: 'cols', classes: 'p', a: [0, 25], z: [60, 25] },
    // blockified as any item is
    { ...items, holder: 'row', classes: 'ib', after: 'flex' },
    { ...items, holder: 'row', classes: 'tc', after: 'table' },
    // a float is an item all the same, and an absolute box is none
    {
      ...items,
      holder: 'row',
      classes: 'fl',
      z: [60, 0],
      minWidth: { before: 'auto', after: '0px' },
    },
    // a zoom styles it from a copy of its parent's style
    {
      ...items,
      holder: 'row',
      nested: true,
      style: 'zoom:2',
      a: [25, 0],
      z: [175, 0],
    },
    // and what holds no items, a `-webkit-box` in a browser, leaves them be
    { ...inline, holder: 'wb' },
    { ...inline, holder: 'wb', nested: true },
    { ...inline, holder: 'plain', z: [0, 20] },
  ];
  const page = cases.map(({ holder, classes, nested, style }, i) => {
    const held =
      `<div id="c${i}" class="c b ${classes ?? ''}" style="${style ?? ''}">` +
      `<div id="a${i}" class="i"></div></div>`;
    return (
      `<div id="h${i}" class="${holder}">` +
      (nested ? `<div class="c">${held}</div>` : held) +
      `<div id="z${i}" class="i"></div></div>`
    );
  });
  const { node } = await render(sheet + page.join(''), 1280);
  const el = view(node);
  cases.forEach((c, i) => {
    const what = `${c.holder} ${c.classes ?? ''} ${c.style ?? ''}`;
    const holder = boxOf(el, `h${i}`);
    const at = (id: string) => {
      const box = boxOf(el, `${id}${i}`);
      return [box.x - holder.x, box.y - holder.y];
    };
    assert.deepStrictEqual(at('a'), c.a, what);
    assert.deepStrictEqual(at('z'), c.z, what);
    assert.deepStrictEqual(
      holder.children.map(
        (box) => box.pseudo ?? box.el?.attribs.id?.[0] ?? null,
      ),
      c.boxes,
      what,
    );
    const contents = findById(el.document, `c${i}`)!;
    for (const which of ['before', 'after'] as const) {
      const style = el.computedStyle(contents, which)!;
      assert.strictEqual(style.display, c[which], `${what} ::${which}`);
      assert.strictEqual(
        style['min-width'],
        c.minWidth[which],
        `${what} ::${which}`,
      );
    }
  });
});

metric(
  "an empty list item's marker stands where its first line would",
  async () => {
    const { node } = await render(
      '<ul style="margin:0"><li id="a"></li></ul>' +
        '<ul style="margin:0"><li id="b">&nbsp;</li></ul>',
    );
    const el = view(node);
    type Marked = LaidBox & { marker: { y: number } | null };
    const a = boxOf(el, 'a') as Marked;
    const b = boxOf(el, 'b') as Marked;
    assert.ok(a.marker && b.marker, 'both have markers');
    assert.ok(
      Math.abs(a.marker.y - a.y - (b.marker.y - b.y)) < 0.5,
      `the same distance below its item's top: ${a.marker.y - a.y} and ${b.marker.y - b.y}`,
    );
  },
);

metric(
  'a ::marker content ending in a no-break space stands where the default marker does',
  async () => {
    // `content: "1.\a0"` is how a page writes the default marker's `1. `:
    // the line keeps the no-break space, and it had the gap a stripped
    // space is given as well, so the number stood a space further out
    const { node } = await render(
      '<style>ol{margin:0} .c li::marker{content:counter(list-item) ".\\a0"}' +
        '.s li::marker{content:counter(list-item) ". "}</style>' +
        '<ol><li id="a">x</li></ol><ol class="c"><li id="b">x</li></ol>' +
        '<ol class="s"><li id="c">x</li></ol>',
    );
    const el = view(node);
    type Marked = LaidBox & { marker: { x: number } | null };
    const x = (id: string) => (boxOf(el, id) as Marked).marker!.x;
    assert.ok(Math.abs(x('b') - x('a')) < 0.5, `${x('b')} by ${x('a')}`);
    // and one ending in a space, which the line strips, has it back
    assert.ok(Math.abs(x('c') - x('a')) < 0.5, `${x('c')} by ${x('a')}`);
  },
);

test("an outside marker's tabs are spaces to the next stop of its tab-size", async () => {
  // A marker's white space is `pre`, and no engine draws a tab, so its tabs
  // were set as missing glyphs (css-pseudo/marker-tab-size)
  const { node } = await render(
    '<style>li{font:20px monospace;list-style-type:"X\\9p"}' +
      '#small::marker{tab-size:1}</style>' +
      '<ol><li id="wide">a</li><li id="small">b</li></ol>',
  );
  const el = view(node);
  type Marked = {
    marker: {
      layout: {
        width: number;
        lines: { runs: { span: { text: string } }[] }[];
      };
    } | null;
  };
  const marker = (id: string) =>
    (boxOf(el, id) as unknown as Marked).marker!.layout;
  for (const id of ['wide', 'small']) {
    const texts = marker(id).lines[0].runs.map((r) => r.span.text);
    assert.ok(!texts.some((t) => t.includes('\t')), `${id}: no tab drawn`);
  }
  // `X`, then to the eighth space, then `p`; and to the second
  assert.ok(
    marker('wide').width > marker('small').width + 4 * 10,
    `${marker('wide').width} against ${marker('small').width}`,
  );
});

test('a gradient list-style-image is the marker, a square an image of no size of its own is given, and computes as background-image writes one', async () => {
  // CSS Lists 3, 3.1 (WPT's list-style-image-gradients and
  // list-style-image-computed)
  const { node } = await render(
    '<ul><li id="a" style="list-style-image:linear-gradient(blue, blue)">x</li>' +
      '<li id="b" style="list-style:inside radial-gradient(10px at 20px 30px, red, blue) square">x</li>' +
      '</ul>',
  );
  const el = view(node);
  type Marked = LaidBox & {
    marker: {
      text: string;
      image?: { width: number; height: number; gradient?: unknown };
    } | null;
  };
  const marker = (id: string) => (boxOf(el, id) as Marked).marker;
  const a = marker('a')!.image!;
  assert.ok(a.gradient, 'a gradient');
  assert.ok(a.width > 0 && a.width === a.height, `${a.width} by ${a.height}`);
  const read = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  assert.strictEqual(
    read('a')['list-style-image'],
    'linear-gradient(rgb(0, 0, 255), rgb(0, 0, 255))',
  );
  assert.strictEqual(
    read('b')['list-style'],
    'inside radial-gradient(10px at 20px 30px, rgb(255, 0, 0), rgb(0, 0, 255)) square',
  );
});

metric(
  "an outside marker hangs off its item's border box, whatever its padding, border or indent",
  async () => {
    // as Chrome places it: what sets the content in moves the content and
    // not the marker (WPT's CSS2 text-indent-applies-to-003, whose
    // reference pads the content in where the test indents it)
    const { node } = await render(
      '<style>ul{margin:0;padding:0 40px}li{margin:0}</style><ul>' +
        '<li id="a">x</li><li id="b" style="padding-left:30px">x</li>' +
        '<li id="c" style="border-left:20px solid">x</li>' +
        '<li id="d" style="text-indent:25px">x</li></ul>' +
        '<ul dir="rtl"><li id="e">x</li>' +
        '<li id="f" style="padding-right:30px">x</li></ul>',
    );
    const el = view(node);
    type Marked = LaidBox & { marker: { x: number } | null };
    const x = (id: string) => (boxOf(el, id) as Marked).marker!.x;
    for (const id of ['b', 'c', 'd']) {
      assert.ok(Math.abs(x(id) - x('a')) < 0.5, `${id}: ${x(id)} by ${x('a')}`);
    }
    assert.ok(x('a') < boxOf(el, 'a').x, 'outside its border box');
    assert.ok(Math.abs(x('f') - x('e')) < 0.5, `rtl: ${x('f')} by ${x('e')}`);
    const e = boxOf(el, 'e');
    assert.ok(x('e') >= e.x + e.width, 'past its right in rtl');
  },
);

metric(
  "an outside marker stands before the line a float beside its item shortens, an empty item's and an image's as much as one with text",
  async () => {
    // CSS 2.1 12.5.1, as Chrome sets it: the line box starts past the
    // float, and the marker is outside the line box (WPT's CSS2
    // list-style-*-applies-to-017)
    const { node } = await render(
      '<style>body{margin:0}li{margin:0}.f{width:96px;height:40px}</style>' +
        '<div class="f" style="float:left"></div>' +
        '<ul style="margin:0;padding:0"><li id="a"></li><li id="b">x</li>' +
        '<li id="c" style="list-style-image:linear-gradient(red,red)"></li>' +
        '</ul><ul style="margin:0;padding:0;clear:both"><li id="d"></li></ul>' +
        '<div class="f" style="float:right"></div>' +
        '<ul dir="rtl" style="margin:0;padding:0"><li id="e"></li></ul>' +
        '<ul dir="rtl" style="margin:0;padding:0;clear:both"><li id="f"></li></ul>',
      400,
    );
    const el = view(node);
    type Marked = LaidBox & { marker: { x: number } | null };
    const x = (id: string) => (boxOf(el, id) as Marked).marker!.x;
    // where nothing floats beside it, off the item's border box
    assert.ok(x('d') < 0, `${x('d')}`);
    for (const id of ['a', 'b']) {
      assert.ok(Math.abs(x(id) - (x('d') + 96)) < 0.5, `${id}: ${x(id)}`);
    }
    assert.ok(x('c') > 80 && x('c') < 96, `an image: ${x('c')}`);
    assert.ok(Math.abs(x('e') - (x('f') - 96)) < 0.5, `rtl: ${x('e')}`);
  },
);

metric(
  'an item with no line of its own holding a float sets its outside marker off its own edge, not past the float',
  async () => {
    // Chrome sets such a marker before what the item holds is laid out, so
    // its own floats do not move it (WPT's display-flow-root-list-item-001)
    const { node } = await render(
      '<style>body{margin:0}.f{float:left;width:20px;height:40px}</style>' +
        '<ul style="margin:0;padding:0 0 0 100px">' +
        '<li id="a" style="display:flow-root list-item"><div class="f"></div></li>' +
        '<li id="b"></li></ul>',
      400,
    );
    const el = view(node);
    type Marked = LaidBox & { marker: { x: number } | null };
    const x = (id: string) => (boxOf(el, id) as Marked).marker!.x;
    assert.ok(x('a') < 100, `${x('a')}`);
    assert.ok(Math.abs(x('a') - x('b')) < 0.5, `${x('a')} ${x('b')}`);
  },
);

metric(
  'a relatively positioned ::before moves, in a document where nothing else does',
  async () => {
    // the pass that moves relative boxes runs only where the build found
    // one, and generated content is built apart from its element
    const { node } = await render(
      '<style>#p::before { content: "x"; display: block; position: relative;' +
        ' left: 20px }</style><p id="p" style="margin:0">text</p>',
    );
    const el = view(node);
    const p = boxOf(el, 'p');
    const before = p.children.find(
      (b) => (b as unknown as { pseudo: string | null }).pseudo === 'before',
    );
    assert.ok(before, 'the ::before has a box');
    assert.strictEqual(before.x, p.x + 20);
  },
);

metric(
  'a list item with a line of its own for its marker still paints the blocks it holds',
  async () => {
    // A list item none of whose content has a line gets one for its marker
    // (`layoutBlock`), so it is a box with a line and blocks in its flow.
    // The painter took every child of a box with lines for one placed on a
    // line, which the lines paint, so the blocks were painted by nothing:
    // a list item holding an empty bordered `<div>` drew its bullet alone
    // (CSS2/margin-padding-clear/padding-left-applies-to-010.xht)
    const { node, result } = await render(
      '<style>body{margin:0 0 0 50px;background:#ffffff}' +
        '#item{display:list-item;width:200px;height:100px}' +
        '#held{height:100px;border-left:10px solid #ffa500;' +
        'background:#008000}</style>' +
        '<div id="item"><div id="held"></div></div>',
    );
    const el = view(node);
    const held = boxOf(el, 'held');
    assert.deepStrictEqual(
      [held.x, held.y, held.width, held.height],
      [50, 0, 200, 100],
    );
    await expectPixel(result.ctx, 55, 50, '#ffa500', {
      message: 'its border',
      tolerance: 8,
    });
    await expectPixel(result.ctx, 150, 50, '#008000', {
      message: 'and its background',
      tolerance: 8,
    });
    // and it is what is under the pointer there
    const at = el.elementAtPoint(150, 50) as {
      attribs?: { id?: string };
    } | null;
    assert.strictEqual(at?.attribs?.id, 'held');
  },
);

metric("a point over an outside marker is its item's", async () => {
  // drawn past its item's box, which is all the walk named (CSS Pseudo 4,
  // 3.2; WPT's css-pseudo/marker-hit-testing)
  const { node } = await render(
    '<style>ol { padding-left: 100px; margin: 0 } li { font-size: 40px; width: 50px }' +
      '.s { list-style-type: "XX" } .m::marker { content: "XX" }</style>' +
      '<ol id="ol"><li id="a" class="s">a</li><li id="b" class="m">b</li></ol>',
  );
  const el = view(node);
  const at = (id: string) => {
    const box = boxOf(el, id) as unknown as {
      y: number;
      height: number;
      marker: { x: number } | null;
    };
    const hit = el.elementAtPoint(
      box.marker!.x + 4,
      box.y + box.height / 2,
    ) as { attribs?: { id?: string } } | null;
    return hit?.attribs?.id;
  };
  assert.strictEqual(at('a'), 'a');
  assert.strictEqual(at('b'), 'b');
});

metric("a list item's marker goes where its item is moved", async () => {
  // a table cell is laid out at the origin and then placed; the marker was
  // left behind, a bullet at the document's corner
  const { node } = await render(
    '<table style="margin-left:60px"><tr><td>' +
      '<ul style="margin:0"><li id="li">item</li></ul></td></tr></table>',
  );
  const el = view(node);
  const li = boxOf(el, 'li') as LaidBox & {
    marker: { x: number; y: number } | null;
  };
  assert.ok(
    li.marker!.x < li.x + 40 && li.marker!.x > li.x - 40,
    `beside its item: ${li.marker!.x} by ${li.x}`,
  );
  assert.ok(li.marker!.y >= li.y - 2 && li.marker!.y < li.y + li.height);
});

metric(
  "a marker's glyphs are filled with -webkit-text-fill-color, its own or its item's",
  async () => {
    // WPT css-lists/marker-webkit-text-fill-color: they were set in `color`
    const { result } = await render(
      '<style>body{margin:0;color:#ff0000;-webkit-text-fill-color:#00ff00;' +
        'font:30px/40px sans-serif} ul{margin:0;padding-left:60px}' +
        '.own::marker{color:#ff0000;-webkit-text-fill-color:#0000ff}' +
        '.in{list-style-position:inside}</style>' +
        '<ul><li>a</li><li style="list-style-type:decimal">b</li>' +
        '<li class="own">c</li><li class="in">d</li></ul>',
    );
    const data = await pixelsIn(result.ctx, {
      x: 0,
      y: 0,
      width: 58,
      height: 160,
    });
    // which of red, green and blue each item's marker has, where it is
    // nearer the colour than the white around it
    const seen = [0, 1, 2].map((item) => {
      const has = [false, false, false];
      for (let y = item * 40; y < item * 40 + 40; y += 1) {
        for (let x = 0; x < 58; x += 1) {
          const i = (y * 58 + x) * 4;
          const rgb = [data[i], data[i + 1], data[i + 2]];
          rgb.forEach((v, k) => {
            if (v > 200 && rgb[(k + 1) % 3] < 100 && rgb[(k + 2) % 3] < 100) {
              has[k] = true;
            }
          });
        }
      }
      return has;
    });
    assert.deepStrictEqual(seen, [
      [false, true, false],
      [false, true, false],
      [false, false, true],
    ]);
  },
);

test('a ::marker rule styles the marker, and not its item', async () => {
  // `::marker` rules were read and never applied: Tailwind's `prose` sets
  // its bullets in a grey, and they came out in the text's colour
  const { node } = await render(
    '<style>li::marker{color:#ff0000;font-weight:700}' +
      '.arrow::marker{content:"-> ";color:#0000ff}</style>' +
      '<ul><li id="a">item</li></ul>' +
      '<ol><li id="b">one</li><li id="c" class="arrow">two</li>' +
      '<li id="d">three</li></ol>' +
      '<ul><li id="e" style="list-style-position:inside">inside</li></ul>',
  );
  const el = view(node);
  type Marked = {
    style: ComputedStyle;
    marker: { text: string; style: ComputedStyle | null } | null;
  };
  const item = (id: string) => boxOf(el, id) as unknown as Marked;
  const a = item('a');
  assert.strictEqual(a.marker?.style?.color, '#ff0000');
  assert.strictEqual(a.marker?.style?.fontWeight, 700);
  assert.notStrictEqual(a.style.color, '#ff0000', 'not the item');
  assert.strictEqual(a.style.fontWeight, 400);
  // a `content` is what the marker is set as, and the list counts on
  assert.strictEqual(item('c').marker?.text, '-> ');
  assert.strictEqual(item('c').marker?.style?.color, '#0000ff');
  assert.strictEqual(item('d').marker?.text, '3.');
  // an inside marker is an inline box in the marker's style
  const inside = (boxOf(el, 'e') as unknown as { children: Marked[] })
    .children[0];
  assert.strictEqual(inside.style.color, '#ff0000');
});

test("a marker is written in its ::marker's text-transform, outside its item or inside, and in none of its item's", async () => {
  // CSS Lists 3, 3.1.1: `text-transform` applies to a `::marker`, and the
  // user agent's sheet gives it `none`, so an item's own is not its
  // marker's. An inside marker took it from the item's style, a `::marker`
  // rule's or not, and an outside one was written as its counter style
  // writes it whatever any rule said
  // (css-pseudo/marker-text-transform-uppercase.html)
  const list = (position: string) =>
    `<ol style="list-style-position:${position}">` +
    `<li id="${position}-roman" class="up" style="list-style-type:lower-roman">a</li>` +
    `<li id="${position}-string" class="up" style="list-style-type:'ii. '">b</li>` +
    `<li id="${position}-content" class="up content">c</li>` +
    // an item in capitals, whose marker no rule transforms
    `<li id="${position}-item" style="list-style-type:lower-roman;` +
    'text-transform:uppercase">d</li></ol>';
  const { node } = await render(
    '<style>.up::marker{text-transform:uppercase}' +
      '.content::marker{content:counter(list-item, lower-roman) ". "}</style>' +
      list('outside') +
      list('inside'),
  );
  const el = view(node);
  type Marked = { marker: { text: string } | null };
  const outside = (id: string) =>
    (boxOf(el, `outside-${id}`) as unknown as Marked).marker?.text;
  assert.strictEqual(outside('roman'), 'I.');
  assert.strictEqual(outside('string'), 'II. ');
  assert.strictEqual(outside('content'), 'III. ');
  assert.strictEqual(outside('item'), 'iv.', "not its item's capitals");
  const drawn = drawnText(el);
  // an inside marker is in the item's text, before what the item says
  for (const marker of ['I. a', 'II. b', 'III. c', 'iv. D']) {
    assert.ok(drawn.includes(marker), `${marker} in ${JSON.stringify(drawn)}`);
  }
});

test("an outside marker is set in its item's weight and slant, and stands on a line where its item holds only an empty inline box", async () => {
  // A marker inherits its item's text style. Its face took its weight and
  // slant only from a ::marker rule of its own, so a bold item's number
  // was set regular (css-pseudo/marker-inherit-values). And an item that
  // holds only an empty <span> has one line, a phantom one of no height,
  // where a browser makes the marker a line as it does for an empty item:
  // the marker stood on a baseline at the item's top
  // (css-pseudo/marker-font-properties)
  const { node } = await render(
    '<style>ol{line-height:30px;font-size:24px}' +
      'li{list-style-type:lower-alpha}</style>' +
      '<ol><li id="bold" style="font-weight:700;font-style:italic">x</li>' +
      '<li id="empty"></li><li id="span"><span></span></li></ol>',
  );
  const el = view(node);
  type Marked = {
    height: number;
    marker: {
      layout: { lines: { runs: { span: Record<string, unknown> }[] }[] };
    } | null;
  };
  const item = (id: string) => boxOf(el, id) as unknown as Marked;
  const span = item('bold').marker!.layout.lines[0].runs[0].span;
  assert.strictEqual(span.weight, 700);
  assert.strictEqual(span.style, 'italic');
  assert.ok(item('empty').height > 0, 'an empty item is a line tall');
  assert.strictEqual(
    item('span').height,
    item('empty').height,
    'and so is one holding an empty span',
  );
});

test("a marker's digits are as wide as one another, unless a ::marker rule says how they are set", async () => {
  // CSS Lists 3, 3.1.1: the user agent's sheet gives a `::marker`
  // `font-variant-numeric: tabular-nums`, so the numbers down a list end in
  // a line in a face whose digits are of several widths. A marker was set
  // in its item's digits, and an outside one with no features at all
  // (css-pseudo/marker-font-variant-numeric-default.html)
  const list = (position: string) =>
    `<ol style="list-style-position:${position}">` +
    `<li id="${position}-plain">a</li>` +
    // a rule that says nothing of its digits leaves them tabular
    `<li id="${position}-ruled" class="ruled">b</li>` +
    `<li id="${position}-normal" class="normal">c</li>` +
    `<li id="${position}-old" class="old">d</li>` +
    // and an item's own digits are not its marker's
    `<li id="${position}-item" style="font-variant-numeric:oldstyle-nums">` +
    'e</li></ol>';
  const { node } = await render(
    '<style>.ruled::marker{color:red}' +
      '.normal::marker{font-variant-numeric:normal}' +
      '.old::marker{font-variant-numeric:oldstyle-nums}</style>' +
      list('outside') +
      list('inside'),
  );
  const el = view(node);
  type Shaped = { span: { features?: Record<string, number> } };
  type Marked = {
    marker: { layout: { lines: { runs: Shaped[] }[] } } | null;
    children: { pseudo?: string; style: { fontVariantNumeric: string } }[];
  };
  const item = (id: string) => boxOf(el, id) as unknown as Marked;
  const outside = (id: string) =>
    item(`outside-${id}`).marker!.layout.lines[0].runs[0].span.features ?? null;
  assert.deepStrictEqual(outside('plain'), { tnum: 1 });
  assert.deepStrictEqual(outside('ruled'), { tnum: 1 });
  assert.strictEqual(outside('normal'), null, 'a rule takes them back');
  assert.deepStrictEqual(outside('old'), { onum: 1 });
  assert.deepStrictEqual(outside('item'), { tnum: 1 }, "not its item's");
  // an inside marker is a box at the start of its item
  const inside = (id: string) => {
    const box = item(`inside-${id}`).children[0];
    assert.strictEqual(box.pseudo, 'before', `${id} has a marker box`);
    return box.style.fontVariantNumeric;
  };
  assert.strictEqual(inside('plain'), 'tnum=1');
  assert.strictEqual(inside('ruled'), 'tnum=1');
  assert.strictEqual(inside('normal'), '');
  assert.strictEqual(inside('old'), 'onum=1');
  assert.strictEqual(inside('item'), 'tnum=1');
});

metric(
  'an inside marker takes its room at the start of the first line',
  async () => {
    // it was drawn at the content edge, over the first letters of the item:
    // every `list-style-position: inside` list, and every `<summary>`
    const { node } = await render(
      '<style>body{margin:0} ul{margin:0;padding:0}</style>' +
        '<ul style="list-style-position:inside"><li id="in">Item</li></ul>' +
        '<ul style="list-style:none"><li id="bare">Item</li></ul>',
    );
    const el = view(node);
    const [inside] = linesOf(el, 'in');
    const [bare] = linesOf(el, 'bare');
    assert.ok(
      inside.width > bare.width + 4,
      `the bullet and its space: ${inside.width} beside ${bare.width}`,
    );
    // and it is no marker set beside the line any more
    assert.strictEqual(
      (boxOf(el, 'in') as unknown as { marker: unknown }).marker,
      null,
    );
  },
);

test("the first line's strut is its ::first-line's font and line height, not the block's", async () => {
  // The line's root inline box takes the ::first-line style, as Chrome
  // sets it. The strut was the larger of the two, so a first line set
  // smaller kept the block's height (css-pseudo/first-line-line-height-002)
  const { node } = await render(
    '<style>#d{font:24px/2em monospace;width:200px}' +
      '#d::first-line{font-size:16px;line-height:1em}</style>' +
      '<div id="d">first line<br>second line</div>',
  );
  const lines = linesOf(view(node), 'd');
  assert.strictEqual(lines[0].height, 16, 'the first line');
  assert.strictEqual(lines[1].height, 48, "the block's after it");
});

metric(
  '::first-line paints its background image and gradient, not only its colour',
  async () => {
    // a line was given its `::first-line` background only where the colour
    // was opaque, and the background was painted with no painter of images
    // and never asked for (WPT's background-image-first-line)
    const { result } = await renderWithBytes(
      '<style>body{margin:0;background:#fff}div{width:200px;' +
        'color:transparent;font:40px/50px sans-serif}' +
        '#i::first-line{background-image:url(g.png)}' +
        '#g::first-line{background-image:linear-gradient(#0000ff,#0000ff)}' +
        '</style><div id="i">III</div><div id="g">III</div>',
      { 'g.png': pixelsPng(8, 8, () => [0, 128, 0]) },
    );
    const colour = async (y: number) => [
      ...(await pixelsIn(result.ctx, { x: 5, y, width: 1, height: 1 })).slice(
        0,
        3,
      ),
    ];
    assert.deepStrictEqual(await colour(25), [0, 128, 0], 'the image');
    assert.deepStrictEqual(await colour(75), [0, 0, 255], 'the gradient');
  },
);

metric(
  '::first-line colours the first line, and paints its background behind it',
  async () => {
    const { result, el } = await renderWithBytes(
      '<style>body{margin:0}div{width:90px;color:#ff0000;' +
        'font:bold 40px/50px sans-serif}p{margin:0}' +
        'div::first-line{color:#00ff00;background:#0000ff}</style>' +
        // the div's first line is its first paragraph's
        '<div><p id="p">III <span style="color:#ff00ff">III III</span> III</p>' +
        '<p>III</p></div>',
      {},
    );
    const { lines } = boxOf(el, 'p') as unknown as {
      lines: { textStart: number; textEnd: number }[];
    };
    assert.strictEqual(lines.length, 2, 'the words wrap');
    // the span is across the first line's end, and the text after it is
    // still all on the second
    assert.deepStrictEqual(
      lines.map((l) => [l.textStart, l.textEnd]),
      [
        [0, 8],
        [8, 15],
      ],
    );
    const count = async (y0: number, y1: number) => {
      const w = 90;
      const data: Uint8ClampedArray = await new Promise((ok, fail) =>
        (
          result.ctx as unknown as {
            getImageData(
              x: number,
              y: number,
              w: number,
              h: number,
              cb: (e: unknown, d: { data: Uint8ClampedArray }) => void,
            ): void;
          }
        ).getImageData(0, y0, w, y1 - y0, (e, d) => (e ? fail(e) : ok(d.data))),
      );
      const seen = { green: 0, red: 0, blue: 0, magenta: 0 };
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
        if (g > 200 && r < 60 && b < 60) seen.green += 1;
        if (r > 200 && g < 60 && b < 60) seen.red += 1;
        if (b > 200 && r < 60 && g < 60) seen.blue += 1;
        if (r > 200 && b > 200 && g < 60) seen.magenta += 1;
      }
      return seen;
    };
    const first = await count(0, 50);
    const second = await count(50, 100);
    const third = await count(100, 150);
    assert.ok(first.green > 0 && first.red === 0, 'the first line is green');
    assert.ok(first.magenta > 0, 'but for the span, in its own colour');
    assert.ok(first.blue > 0, 'on its background');
    assert.ok(second.red > 0 && second.green === 0, 'the second is not');
    assert.ok(second.magenta > 0);
    assert.strictEqual(second.blue, 0);
    assert.ok(third.red > 0 && third.green === 0, 'nor the next paragraph');
    assert.strictEqual(third.blue, 0);
  },
);

metric(
  "::first-line's text-transform sets the first line in capitals, and nothing else",
  async () => {
    // CSS 2.1 5.12.1: `text-transform` applies to the first line. Design
    // 030's summary is capitals on its first line in Chrome, which wrap it
    // onto three lines where the lower case made two
    const { el } = await renderWithBytes(
      '<style>body{margin:0}p{margin:0;width:300px;font:16px sans-serif}' +
        '#t::first-line{text-transform:uppercase}</style>' +
        '<p id="t">straße and words</p><p id="u">straße and words</p>' +
        '<p id="w" style="width:60px" class="w">abc def</p>' +
        '<style>#w::first-line{text-transform:uppercase}</style>',
      {},
    );
    const width = (id: string) =>
      (boxOf(el, id) as unknown as { lines: { width: number }[] }).lines[0]
        .width;
    assert.ok(
      width('t') > width('u') * 1.1,
      `capitals are wider: ${width('t')} against ${width('u')}`,
    );
    // the document's text is its own, capitals or not
    assert.ok(el.textContent().startsWith('straße and words'));
    // and a second line is not the first
    const lines = (boxOf(el, 'w') as unknown as { lines: { width: number }[] })
      .lines;
    assert.strictEqual(lines.length, 2);
    assert.ok(lines[1].width < lines[0].width, 'def in lower case');
  },
);

metric(
  '::first-line fonts break the first line, and what is on it inherits them (CSS Pseudo 4, 2.1.2)',
  async () => {
    const { el } = await renderWithBytes(
      '<style>body{margin:0}p{margin:0;width:300px;font:12px/13px monospace}' +
        'p::first-line{font:24px/30px monospace}small{font-size:50%}</style>' +
        '<p id="p"><span id="a">aaaa</span> bbbb <small id="c">cccc</small> ' +
        'dddd eeee ffff gggg hhhh iiii jjjj kkkk llll mmmm nnnn</p>',
      {},
    );
    const { lines } = boxOf(el, 'p') as unknown as {
      lines: { height: number; textStart: number; textEnd: number }[];
    };
    // the first line in the pseudo-element's 24px holds what fits in them:
    // in the block's 12px it held some forty letters
    assert.strictEqual(lines.length, 3, 'the text is on three lines');
    assert.ok(lines[0].textEnd <= 25, `line 1 ends at ${lines[0].textEnd}`);
    // at the pseudo-element's line height, the block's strut still on it,
    // and the lines after it at the block's
    assert.ok(lines[0].height >= 30, `line 1 is ${lines[0].height} tall`);
    assert.strictEqual(lines[1].height, 13);
    assert.strictEqual(lines[2].height, 13);
    // an element on the line computes its size from the line's font: the
    // <small> is half of 24px, not half of the block's 12px
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    const ratio = rect('a').width / rect('c').width;
    assert.ok(Math.abs(ratio - 2) < 0.1, `aaaa is ${ratio} times cccc`);
  },
);

metric(
  "::first-line word spacing is the first line's alone, moves where it breaks, and is balanced with",
  async () => {
    // It was no property that sets the line's fonts, so the line was set and
    // broken at the block's (WPT's text-wrap-balance-word-spacing-001)
    const { el } = await renderWithBytes(
      '<style>body{margin:0}p{margin:0;width:200px;font:20px/20px monospace}' +
        '.w::first-line{word-spacing:30px}#u{word-spacing:30px}' +
        '#n::first-line{word-spacing:0}#b{width:240px;text-wrap:balance}' +
        '</style>' +
        '<p id="p" class="w">aa bb cc dd ee ff gg</p>' +
        '<p id="i" class="w">aa <b style="font-weight:400">bb cc</b> dd ee</p>' +
        '<p id="u">aa bb cc dd</p><p id="n" style="word-spacing:30px">' +
        'aa bb cc dd ee ff gg hh</p>' +
        '<p id="b" class="w">aa bb cc dd eeee</p>',
      {},
    );
    const text = drawnText(el);
    const linesIn = (id: string) =>
      linesOf(el, id).map((line) =>
        line.texts.map((t) => text.slice(t.textStart, t.textEnd)).join(''),
      );
    // a letter is 12px: three words are 156px spaced so, and four 222
    assert.deepStrictEqual(linesIn('p'), ['aa bb cc ', 'dd ee ff gg']);
    assert.deepStrictEqual(linesIn('i'), ['aa bb cc ', 'dd ee']);
    assert.deepStrictEqual(linesIn('u'), ['aa bb cc ', 'dd']);
    // and as wide as the block's own spacing sets them
    const width = (id: string) => linesOf(el, id)[0].width;
    assert.ok(Math.abs(width('p') - width('u')) < 0.1, `${width('p')}`);
    assert.ok(Math.abs(width('i') - width('u')) < 0.1, `${width('i')}`);
    // none on the line, where the block has some
    assert.deepStrictEqual(linesIn('n'), ['aa bb cc dd ee ', 'ff gg hh']);
    // `aa bb cc dd` fits the 240px, and `aa bb`, 90px, over the 120px of the
    // rest is evener
    assert.deepStrictEqual(linesIn('b'), ['aa bb ', 'cc dd eeee']);
  },
);

metric(
  'an image generated content names is drawn, at its size, among its text',
  async () => {
    // `content: url(…)` was dropped from the value: the rest was drawn and
    // the image was not (CSS 2.1 12.2). It is asked for as a background image
    // is, and a host that answers at once is answered in the same pass.
    const ctx = await renderWithImages(
      '<style>body{margin:0;font:10px/10px monospace}' +
        'p{margin:0;color:#0000ff}p::before{content:url(red.png) "x"}</style>' +
        '<p>y</p>',
    );
    await expectPixel(ctx, 5, 5, '#ff0000', {
      message: 'the ten-pixel square, first on the line',
    });
    const [r, g, b] = await pixelAt(ctx, 14, 5);
    assert.ok(
      b > 150 && r < 100,
      `the text after it, beside it: ${r},${g},${b}`,
    );
  },
);

test('content: url() is an item of the value, and a bad url is no value', async () => {
  const { parseContent } = await import('../../src/html/css/content.js');
  assert.deepStrictEqual(parseContent('url(a.png) "b"'), [
    { kind: 'url', url: 'a.png' },
    { kind: 'string', text: 'b' },
  ]);
  assert.deepStrictEqual(parseContent('url("a b.png")'), [
    { kind: 'url', url: 'a b.png' },
  ]);
  assert.strictEqual(parseContent('url(a b.png)'), null);
});

const SMALL = solidPng(20, 10, [255, 0, 0]);
const LARGE = solidPng(40, 20, [0, 0, 255]);

test('an element whose content is one image is replaced by it, and what it holds makes no boxes', async () => {
  // CSS Content 3, 1: `content: <image>` on an element, not only on a
  // ::before. It was a style no box read, so the element drew its text and
  // an <img> its own src (WPT's css-content/element-replacement*)
  const source =
    '<style>body{margin:0}.r{content:url(small.png)}</style>' +
    '<div id="a" class="r">text<span id="in">x</span></div>' +
    '<img id="b" class="r" src="large.png" alt="Alt">' +
    '<div id="c" style="content:url(small.png) \'x\'">two items</div>' +
    '<input id="d" class="r">' +
    '<input id="e" class="r" type="image">';
  const { asked, el } = await renderAsking(source, {
    'small.png': SMALL,
    'large.png': LARGE,
  });
  const a = boxOf(el, 'a') as LaidBox & { kind: string; replaced: string };
  assert.strictEqual(a.kind, 'replaced');
  assert.strictEqual(a.replaced, 'image');
  assert.deepStrictEqual([a.width, a.height], [20, 10], "the image's size");
  assert.deepStrictEqual(a.children, [], 'nothing of what it holds');
  // an <img> shows its content, at the content's size, and not its src
  const b = boxOf(el, 'b');
  assert.deepStrictEqual([b.width, b.height], [20, 10]);
  assert.ok(asked.includes('small.png'), 'the content image is asked for');
  // more than an image is no replacement, nor is a control's content
  assert.strictEqual(
    (boxOf(el, 'c') as LaidBox & { kind: string }).kind,
    'block',
  );
  assert.notStrictEqual(
    (boxOf(el, 'd') as LaidBox & { replaced: string }).replaced,
    'image',
  );
  // but for an image button, which Blink lays out as the image it shows
  // (WPT's html/rendering/replaced-elements/images/input-image-content)
  const e = boxOf(el, 'e') as LaidBox & { replaced: string };
  assert.strictEqual(e.replaced, 'image');
  assert.deepStrictEqual([e.width, e.height], [20, 10]);
});

metric(
  'an element replaced by its content draws the image, and the root as much',
  async () => {
    const { result } = await renderWithBytes(
      '<!doctype html><style>:root{content:url(small.png);background:#00ff00}</style>' +
        '<p>This text should not be visible</p>',
      { 'small.png': SMALL },
    );
    await expectPixel(result.ctx, 5, 5, '#ff0000', { message: 'the image' });
    await expectPixel(result.ctx, 30, 5, '#00ff00', {
      message: "and the root's background is the canvas's still",
    });
  },
);

test("generated content's image-set() is the option the scale chooses, as large as its density makes it", async () => {
  // `content: image-set(…)` dropped the declaration, and the ::before had
  // no image (CSS Images 4, 2.4)
  const source =
    `<style>#a::before{content:image-set('small.png' 1x, 'large.png' 2x)}` +
    '#b::before{content:-webkit-image-set(url(large.png) 2x)}' +
    // no option this decodes: an image that draws nothing and takes no
    // room, and the declaration stands, as in Chrome, Firefox and WebKit
    "#c::before{content:'xxxx'}" +
    `#c::before{content:image-set('a.jp2' type('image/jp2'))}` +
    '</style><span id="a"></span><span id="b"></span><span id="c"></span>';
  const images = { 'small.png': SMALL, 'large.png': LARGE };
  // what each ::before holds: an image's size, or text
  const held = (el: HtmlViewNode) =>
    ['a', 'b', 'c'].map((id) => {
      const out: unknown[] = [];
      const walk = (box: LaidBox & { kind?: string; text?: string }) => {
        if (box.kind === 'replaced') out.push([box.width, box.height]);
        else if (box.kind === 'text') out.push(box.text);
        for (const child of box.children) walk(child);
      };
      walk(boxOf(el, id));
      return out;
    });
  const at1 = await renderAsking(source, images);
  assert.deepStrictEqual(at1.asked, ['small.png', 'large.png']);
  assert.deepStrictEqual(held(at1.el), [[[20, 10]], [[20, 10]], []]);
  cleanup();
  const at2 = await renderAsking(source, images, 2);
  assert.deepStrictEqual(at2.asked, ['large.png']);
  // device pixels: 20 by 10 CSS pixels each
  assert.deepStrictEqual(held(at2.el), [[[40, 20]], [[40, 20]], []]);
});

test('a list-style-image image-set() is the option the scale chooses, its marker as large as its density makes it', async () => {
  const source =
    `<ul><li id="a" style="list-style-image:image-set('small.png' 1x, 'large.png' 2x)">a</li>` +
    '<li id="b" style="list-style:-webkit-image-set(url(large.png) 2x)">b</li>' +
    '</ul>';
  const images = { 'small.png': SMALL, 'large.png': LARGE };
  type Marked = LaidBox & {
    marker: { image?: { width: number; height: number } } | null;
  };
  const markers = (el: HtmlViewNode) =>
    ['a', 'b'].map((id) => {
      const image = (boxOf(el, id) as Marked).marker?.image;
      return image && [image.width, image.height];
    });
  const at1 = await renderAsking(source, images);
  assert.deepStrictEqual(at1.asked, ['small.png', 'large.png']);
  assert.deepStrictEqual(markers(at1.el), [
    [20, 10],
    [20, 10],
  ]);
  cleanup();
  const at2 = await renderAsking(source, images, 2);
  assert.deepStrictEqual(at2.asked, ['large.png']);
  assert.deepStrictEqual(markers(at2.el), [
    [40, 20],
    [40, 20],
  ]);
});

test('a ::marker whose content is an image is drawn as one, with no gap, and one of none draws no list-style-image', async () => {
  // css-pseudo/marker-content-012 and -019: an image of the marker's own
  // content is its marker, set as list-style-image's is but as its content
  // a string would be, against the text; `content: none` is no marker,
  // whatever image the item has
  const source =
    '<style>#a::marker{content:url(small.png)}#b::marker{content:none}' +
    '#c::marker{content:"x" url(small.png)}</style>' +
    '<ul style="list-style-image:url(large.png)">' +
    '<li id="a">a</li><li id="b">b</li><li id="c">c</li><li id="d">d</li>' +
    '</ul>';
  const images = { 'small.png': SMALL, 'large.png': LARGE };
  type Marked = LaidBox & {
    marker: {
      text: string;
      image?: { width: number; height: number; gap: number };
    } | null;
  };
  const { el } = await renderAsking(source, images);
  const markers = ['a', 'b', 'c', 'd'].map((id) => {
    const marker = (boxOf(el, id) as Marked).marker;
    const image = marker?.image;
    return (
      marker && (image ? [image.width, image.height, image.gap] : marker.text)
    );
  });
  assert.strictEqual((markers[0] as number[])[2], 0, 'no gap');
  assert.deepStrictEqual((markers[0] as number[]).slice(0, 2), [20, 10]);
  assert.strictEqual(markers[1], null, 'none');
  // a string beside the image is the marker, and the item's image is not
  assert.strictEqual(markers[2], 'x');
  assert.notStrictEqual((markers[3] as number[])[2], 0, "the item's image");
});

test('list-style-image and the list-style shorthand are read', async () => {
  // CSS 2.1 12.5.1: a `none` is whichever of the type and the image is not
  // otherwise given, both where neither is, and invalid where both are
  const { node } = await render(
    '<style>li{list-style:disc outside}</style><ul>' +
      '<li id="a" style="list-style:none"></li>' +
      '<li id="b" style="list-style:none square"></li>' +
      '<li id="c" style="list-style:url(d.png) none inside"></li>' +
      '<li id="d" style="list-style:none url(d.png)"></li>' +
      '<li id="e" style="list-style:none none"></li>' +
      '<li id="f" style="list-style:circle;list-style:none square none"></li>' +
      '<li id="g" style="list-style-image:url(g.png)"></li>' +
      '<li id="h" style="list-style-image:url(g.png);list-style:square"></li>' +
      '</ul>',
  );
  const el = view(node);
  type Listed = {
    listStyleType: string;
    listStylePosition: string;
    listStyleImage: string | null;
  };
  const seen = (id: string) => {
    const s = (boxOf(el, id) as unknown as { style: Listed }).style;
    return [s.listStyleType, s.listStylePosition, s.listStyleImage];
  };
  assert.deepStrictEqual(seen('a'), ['none', 'outside', null]);
  assert.deepStrictEqual(seen('b'), ['square', 'outside', null]);
  assert.deepStrictEqual(seen('c'), ['none', 'inside', 'd.png']);
  assert.deepStrictEqual(seen('d'), ['none', 'outside', 'd.png']);
  assert.deepStrictEqual(seen('e'), ['none', 'outside', null]);
  assert.deepStrictEqual(seen('f'), ['circle', 'outside', null], 'invalid');
  assert.deepStrictEqual(seen('g'), ['disc', 'outside', 'g.png']);
  assert.deepStrictEqual(seen('h'), ['square', 'outside', null], 'reset');
});

metric(
  "a list item's marker is its list-style-image where it loads",
  async () => {
    // dropped: every custom bullet was the type's disc
    const ctx = await renderWithImages(
      '<style>body{margin:0}ul{margin:0;padding:0 0 0 40px;font-size:16px;' +
        'line-height:30px}</style><ul style="list-style-image:url(dot.png)">' +
        '<li>Item</li></ul>',
    );
    let red = 0;
    for (let y = 0; y < 30; y += 1) {
      for (let x = 16; x < 40; x += 1) {
        if (isNear(await pixelAt(ctx, x, y), '#ff0000')) red += 1;
      }
    }
    // the ten pixel square of red the image is, before the text
    assert.ok(red >= 80, `${red} red pixels`);
  },
);

metric(
  "a list marker's image with no size of its own is a square half its face's ascent across",
  async () => {
    // CSS Lists 3 (3.3) sizes it by CSS Images' default sizing in a 1em
    // square, which Blink and Gecko both find too large
    // (w3c/csswg-drafts#4207): Blink's square is half the ascent, rounded
    // first, and what has only a ratio is fitted into it. An SVG with only
    // a `viewBox` came to 0 by 0 and drew no marker, and inside the item
    // to the 300 by 150 a generated image defaults to
    const images = {
      'square.svg': svgBytes(
        `<svg ${SVG_NS} viewBox="0 0 40 40">` +
          '<rect width="40" height="40" fill="#ff0000"/></svg>',
      ),
      'wide.svg': svgBytes(
        `<svg ${SVG_NS} viewBox="0 0 80 40">` +
          '<rect width="80" height="40" fill="#ff0000"/></svg>',
      ),
      'bare.svg': svgBytes(
        `<svg ${SVG_NS}><rect width="100%" height="100%" fill="#ff0000"/>` +
          '</svg>',
      ),
      'narrow.svg': svgBytes(
        `<svg ${SVG_NS} width="30"><rect width="100%" height="100%" ` +
          'fill="#ff0000"/></svg>',
      ),
    };
    const source =
      '<style>body{margin:0}ul{margin:0;padding:0 0 0 80px;' +
      'font:40px/60px sans-serif}li{margin:0;' +
      'list-style-image:url(square.svg)}#b{list-style-image:url(wide.svg)}' +
      '#c{list-style-image:url(bare.svg)}' +
      '#d{list-style-image:url(narrow.svg)}' +
      '#e{list-style-position:inside}</style><ul><li id="a">a</li>' +
      '<li id="b">b</li><li id="c">c</li><li id="d">d</li>' +
      '<li id="e">e</li></ul>';
    const { result, el } = await renderWithBytes(source, images);
    await act();
    const fonts = (
      result as unknown as {
        app: {
          fonts: {
            match(
              family: string,
              opts: { size: number },
            ): { metrics(size: number): { ascent: number } };
          };
        };
      }
    ).app.fonts;
    const sideAt = (size: number) =>
      Math.round(fonts.match('sans-serif', { size }).metrics(size).ascent) / 2;
    const side = sideAt(40);
    // 18 in Arial, whose ascent at 40px is 36.2, as Chrome has it
    assert.ok(side > 15 && side < 20, `half the ascent: ${side}`);
    type Marked = LaidBox & {
      marker: { image?: { width: number; height: number } } | null;
    };
    const imageOf = (id: string) => (boxOf(el, id) as Marked).marker?.image;
    const sizes = Object.fromEntries(
      ['a', 'b', 'c', 'd'].map((id) => [id, imageOf(id)]),
    );
    assert.deepStrictEqual(
      Object.fromEntries(
        Object.entries(sizes).map(([id, image]) => [
          id,
          image && [image.width, image.height],
        ]),
      ),
      {
        a: [side, side],
        // a ratio alone, as large as fits in the square
        b: [side, side / 2],
        // no size and no ratio, the square
        c: [side, side],
        // a width and no ratio, the square's height
        d: [30, side],
      },
    );

    // drawn: the square, its bottom on the first line's baseline and the
    // gap a bullet has between it and the text
    const reach = async (...edges: [number, number, number, number]) => {
      // whole pixels: a box's edge can be a float's residue off one, and a
      // read of 59.99… rows is refused
      const [x0, x1, y0, y1] = edges.map(Math.round);
      const w = x1 - x0;
      const data: Uint8ClampedArray = await new Promise((ok, fail) =>
        (
          result.ctx as unknown as {
            getImageData(
              x: number,
              y: number,
              w: number,
              h: number,
              cb: (e: unknown, d: { data: Uint8ClampedArray }) => void,
            ): void;
          }
        ).getImageData(x0, y0, w, y1 - y0, (e, d) =>
          e ? fail(e) : ok(d.data),
        ),
      );
      let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -1];
      for (let i = 0; i < data.length; i += 4) {
        // red over white, more than half covered
        if (data[i] < 200 || data[i + 1] > 127 || data[i + 2] > 127) continue;
        const x = x0 + ((i / 4) % w);
        const y = y0 + Math.floor(i / 4 / w);
        [left, right] = [Math.min(left, x), Math.max(right, x + 1)];
        [top, bottom] = [Math.min(top, y), Math.max(bottom, y + 1)];
      }
      return { width: right - left, height: bottom - top, left, bottom };
    };
    const outside = await reach(0, 80, 0, 60);
    const baseline = linesOf(el, 'a')[0].baseline;
    assert.ok(
      Math.abs(outside.width - side) <= 1 &&
        Math.abs(outside.height - side) <= 1,
      `a ${side}px square: ${outside.width} by ${outside.height}`,
    );
    assert.ok(
      Math.abs(outside.bottom - baseline) <= 1,
      `on the baseline, ${baseline}: ${outside.bottom}`,
    );
    // inside the item, the first thing on its line, and as large
    const e = boxOf(el, 'e');
    const inside = await reach(e.x, e.x + 40, e.y, e.y + 60);
    assert.ok(
      Math.abs(inside.width - side) <= 1 && Math.abs(inside.height - side) <= 1,
      `inside, a ${side}px square: ${inside.width} by ${inside.height}`,
    );
    // within a pixel: where half the ascent is a half pixel — DejaVu's 37
    // at 40px, on Linux — the square is drawn on whole pixels 19 by 18, its
    // drawing centred in that, so its edge is on a half pixel, and pixman's
    // 17 sample columns cover 8 of the pixel there, which reads as less
    // than half covered
    assert.ok(
      Math.abs(inside.left - Math.round(e.x)) <= 1,
      `at the start of the line, ${Math.round(e.x)}: ${inside.left}`,
    );

    // the square is device pixels: twice as large at 2x
    cleanup();
    const twice = await renderWithBytes(source, images, 400, 2);
    await act();
    const image = (boxOf(twice.el, 'a') as Marked).marker?.image;
    assert.deepStrictEqual(image && [image.width, image.height], [
      sideAt(80),
      sideAt(80),
    ]);
    assert.ok(
      Math.abs(sideAt(80) - 2 * side) <= 1,
      `twice ${side}: ${sideAt(80)}`,
    );
  },
);

metric(
  "a list item's first line is as tall as its marker's image",
  async () => {
    // CSS 2.1 12.5.1 leaves where an outside marker goes to the user
    // agent; Blink and Gecko set it on the item's first line, its image's
    // bottom on the baseline, and make the line as tall as it. Design 032's
    // bullets are taller than its 10px text, and every item came out
    // shorter than Chrome's
    const { el } = await renderWithBytes(
      '<style>body{margin:0}ul{margin:0;padding:0 0 0 40px;font:10px/12px ' +
        'sans-serif;list-style-image:url(tall.svg)}li{margin:0}</style>' +
        '<ul><li id="a">item one</li><li id="b"></li>' +
        '<li id="c"><div>in a block</div></li></ul>',
      {
        'tall.svg': svgBytes(
          `<svg ${SVG_NS} width="10" height="30">` +
            '<rect width="10" height="30" fill="#ff0000"/></svg>',
        ),
      },
    );
    await act();
    const first = (id: string) => linesOf(el, id)[0];
    for (const id of ['a', 'b']) {
      const line = first(id);
      assert.ok(line, `#${id} has a first line`);
      assert.ok(
        line.baseline >= 30 - 0.01,
        `#${id}: the image's 30px above the baseline: ${line.baseline}`,
      );
    }
    assert.ok(boxOf(el, 'b').height >= 30, 'an empty item holds it too');
    // and one whose first line is in a block inside it, which goes lower
    assert.ok(boxOf(el, 'c').height >= 30, 'an item around a block');
  },
);

metric(
  "a list marker's image is 7px from the content, outside the item and inside it, as Chrome sets it",
  async () => {
    // CSS 2.1 12.5.1 leaves where a marker goes to the user agent. Blink
    // puts an image 7px from the content (`kCMarkerPaddingPx`): outside
    // the item, between the image and the content's edge, and inside it,
    // after the image, where ours was a space. Outside, ours was 0.4em,
    // 16px at 40px text, and Chrome draws the image at x 53 to 72 before
    // content at 80; inside, a space, 11px in 40px Arial, and the
    // content's own space after the image went into it
    const images = {
      'x.svg': svgBytes(
        `<svg ${SVG_NS} width="20" height="20">` +
          '<rect width="20" height="20" fill="#ff0000"/></svg>',
      ),
    };
    const sheet =
      '<style>body{margin:0}ul{margin:0;padding:0 0 0 80px;' +
      'font:40px/50px sans-serif;list-style-image:url(x.svg)}li{margin:0}' +
      'b{display:inline-block;width:10px;height:10px;background:#0000ff}' +
      '.s{font-size:16px;line-height:30px}.in{list-style-position:inside}' +
      '.pre{white-space:pre}.rtl{direction:rtl;padding:0 80px 0 0}</style>';
    // the red image's and the blue box's columns on an item's line, in
    // device pixels, a pixel counted where it is more than half covered;
    // the item's whole rows, since an item a marker made taller ends where
    // the face puts its baseline — 30.15px down, in DejaVu Sans
    const inkOf = async (
      result: { ctx: unknown },
      at: { y: number; height: number },
      width: number,
    ) => {
      const y = Math.ceil(at.y);
      const height = Math.floor(at.y + at.height) - y;
      const data = await pixelsIn(result.ctx, { x: 0, y, width, height });
      const red = [Infinity, -Infinity];
      const blue = [Infinity, -Infinity];
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
        const ink =
          r > 200 && g < 128 && b < 128
            ? red
            : b > 200 && r < 128 && g < 128
              ? blue
              : null;
        if (!ink) continue;
        const x = (i / 4) % width;
        [ink[0], ink[1]] = [Math.min(ink[0], x), Math.max(ink[1], x + 1)];
      }
      return { red, blue };
    };
    const { result, el } = await renderWithBytes(
      sheet +
        '<ul><li id="a"><b></b>a</li></ul>' +
        '<ul class="s"><li id="s"><b></b>a</li></ul>' +
        '<ul class="in"><li id="i"><b></b>a</li></ul>' +
        '<ul class="in"><li id="sp"> <b></b>a</li></ul>' +
        '<ul class="in pre"><li id="pre"> <b></b>a</li></ul>' +
        '<ul class="rtl"><li id="r"><b></b>a</li></ul>' +
        '<ul class="rtl in"><li id="ri"><b></b>a</li></ul>',
      images,
    );
    await act();
    const ink = (id: string) => inkOf(result, boxOf(el, id), 440);
    // outside: the image ends 7px before the content, at any text size
    for (const id of ['a', 's']) {
      assert.deepStrictEqual(
        await ink(id),
        { red: [53, 73], blue: [80, 90] },
        `#${id}, outside`,
      );
    }
    // inside: the image at the content's edge, the content 7px after it
    assert.deepStrictEqual(
      await ink('i'),
      { red: [80, 100], blue: [107, 117] },
      'inside',
    );
    // and the content's own space after that, kept as it is after an
    // image, one space whether it collapses or not
    const spaced = (await ink('sp')).blue[0];
    assert.ok(spaced > 107 + 5, `a space after the gap: ${spaced}`);
    assert.strictEqual((await ink('pre')).blue[0], spaced, 'white-space: pre');
    // at the start of a right-to-left line, which is its right
    assert.deepStrictEqual(
      await ink('r'),
      { red: [327, 347], blue: [310, 320] },
      'right to left, outside',
    );
    assert.deepStrictEqual(
      await ink('ri'),
      { red: [300, 320], blue: [283, 293] },
      'right to left, inside',
    );

    // 7 CSS pixels: 14 device pixels at 2x, so the page is the page at 1x
    // doubled. Blink writes its 7 into the marker's margins unzoomed, and
    // Chrome's is 7 device pixels at a device scale of 2
    cleanup();
    const twice = await renderWithBytes(
      sheet +
        '<ul><li id="a"><b></b>a</li></ul>' +
        '<ul class="in"><li id="i"><b></b>a</li></ul>',
      images,
      400,
      2,
    );
    await act();
    const device = (id: string) =>
      inkOf(twice.result, boxOf(twice.el, id), 880);
    assert.deepStrictEqual(
      await device('a'),
      { red: [106, 146], blue: [160, 180] },
      'outside, at 2x',
    );
    assert.deepStrictEqual(
      await device('i'),
      { red: [160, 200], blue: [214, 234] },
      'inside, at 2x',
    );
  },
);

metric(
  "an outside marker that reaches above a block's first baseline moves the block down, and its line keeps its height",
  async () => {
    // CSS 2.1 12.5.1 leaves it to the user agent. Blink aligns the
    // marker's baseline with the first baseline of the item's first block
    // and pushes the block down by what the marker reaches above it
    // (`UnpositionedListMarker::AddToBox`); the block's first line grew
    // instead. Design 196's `display: block` links, under 18px bullets,
    // were 21px tall where Chrome sets them 14px tall and 7px lower
    const { el } = await renderWithBytes(
      '<style>body{margin:0}ul{margin:0;padding:0 0 0 40px;font:10px/12px ' +
        'sans-serif;list-style-image:url(tall.svg)}li,p{margin:0}' +
        'a{display:block}</style><ul><li id="a"><a id="l">in a block</a>' +
        '</li><li id="b"><div><p id="p">two blocks down</p></div></li>' +
        // a float in the block goes down with it, and the next paragraph's
        // line, which only the moved float reaches, is set beside it
        '<li><p><span style="float:left;width:30px;height:25px"></span>x' +
        '</p><p id="after">after</p></li></ul>',
      {
        'tall.svg': svgBytes(
          `<svg ${SVG_NS} width="10" height="30">` +
            '<rect width="10" height="30" fill="#ff0000"/></svg>',
        ),
      },
    );
    await act();
    for (const [item, id] of [
      ['a', 'l'],
      ['b', 'p'],
    ]) {
      const block = boxOf(el, id);
      const [line] = linesOf(el, id);
      assert.ok(line, `#${id} has a line`);
      assert.ok(
        Math.abs(block.height - 12) < 0.01,
        `#${id}'s line keeps its 12px: ${block.height}`,
      );
      const baseline = line.y + line.baseline - block.y;
      assert.ok(
        Math.abs(block.y - boxOf(el, item).y - (30 - baseline)) < 0.01,
        `#${id} is 30px less its baseline, ${baseline}, into #${item}: ` +
          `${block.y - boxOf(el, item).y}`,
      );
    }
    const after = linesOf(el, 'after')[0];
    assert.ok(
      Math.abs(after.x - boxOf(el, 'after').x - 30) < 0.01,
      `the line after the float is beside it: ${after.x}`,
    );

    // a bullet reaches its item's ascent, on a line of the item's height
    const { node, result } = await render(
      '<style>body{margin:0}ul{margin:0;padding:0 0 0 40px;font:20px/30px ' +
        'sans-serif}li,p{margin:0}p{font:10px/12px sans-serif}</style>' +
        '<ul><li id="own">own line</li><li id="i"><p id="q">small</p></li>' +
        '</ul>',
    );
    const text = view(node);
    const ascent = linesOf(text, 'own')[0].baseline;
    const q = boxOf(text, 'q');
    const [line] = linesOf(text, 'q');
    const push = ascent - (line.y + line.baseline - q.y);
    assert.ok(push > 5, `a 20px bullet reaches above 10px text: ${push}`);
    assert.ok(
      Math.abs(q.y - boxOf(text, 'i').y - push) < 0.01,
      `the paragraph goes ${push}px lower: ${q.y - boxOf(text, 'i').y}`,
    );
    await result.unmount();
  },
);

test('an image generated content names, arriving after the build, builds the boxes again with every style kept', async () => {
  // Wikipedia's interlanguage links carry a `list-style-image` star, which
  // arrives after the first build: every element of the article was matched
  // again for it, 600 ms on the article on the United States
  let answer: (() => void) | null = null;
  const held = new Promise<void>((resolve) => (answer = resolve));
  const rows = Array.from({ length: 30 }, (_, i) => `<p>row ${i}</p>`).join('');
  await renderX11(
    h(
      'box',
      { style: { width: 400, flexDirection: 'column' } },
      h(Html, {
        source:
          '<style>.star{list-style-image:url(star.png)}' +
          'b::before{content:url(icon.png)}</style>' +
          `<ul><li id="s" class="star">a</li><li>b</li></ul><b id="b">x</b>${rows}`,
        partial: false,
        'data-testname': 'doc',
        onResource: async (r: { url: string; kind: string }) => {
          if (r.kind !== 'image') return null;
          await held;
          return { kind: 'image' as const, bytes: SMALL };
        },
      }),
    ),
    { backend: 'mock' },
  );
  await act();
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const styles = () =>
    (treeOf(el) as { styles: Map<unknown, { style: unknown }> }).styles;
  const before = new Map(
    [...styles()].map(([element, { style }]) => [element, style]),
  );
  const marker = () =>
    (boxOf(el, 's') as unknown as { marker: { image?: unknown } | null }).marker
      ?.image;
  assert.strictEqual(marker(), undefined, 'no image yet');
  answer!();
  await held;
  for (let i = 0; i < 4; i += 1) await act();
  assert.ok(marker(), "the item's marker is the image");
  const icon: number[][] = [];
  const walk = (box: LaidBox & { kind?: string }) => {
    if (box.kind === 'replaced') icon.push([box.width, box.height]);
    for (const child of box.children) walk(child);
  };
  walk(boxOf(el, 'b'));
  assert.deepStrictEqual(icon, [[20, 10]], 'the ::before is the image');
  const kept = [...styles()].filter(
    ([element, { style }]) => before.get(element) === style,
  ).length;
  assert.strictEqual(kept, before.size, 'every element kept its style');
});

/**
 * A page of `::before`s and `::after`s of `display: contents` in a face of one
 * width, and what its boxes came to. Chrome's answers are read through the
 * bench's Chrome, where a letter of this face is 9.63 across and here it need
 * not be, so a test says them in letters: its 58.17 is `5 * ch + 10`.
 */
const CONTENTS_SHEET =
  'body{margin:0;font:16px/20px monospace}.c{display:contents}' +
  '.dc::before{content:"x";display:contents}' +
  '.dc::after{content:"yyyy";display:contents}' +
  '.flex{display:flex;gap:10px}' +
  '.grid{display:grid;grid-template-columns:50px 50px 50px;gap:10px}';

async function contentsPage(body: string, sheet = '') {
  const { result, node } = await render(
    `<style>${CONTENTS_SHEET}${sheet}</style>` +
      `<span id="ruler">xxxxxxxxxx</span>${body}`,
    600,
  );
  const el = view(node);
  const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
  const ch = rect('ruler').width / 10;
  const near = (got: number, want: number, what: string) =>
    assert.ok(Math.abs(got - want) < 0.1, `${what}: ${got}, and not ${want}`);
  return { result, el, rect, ch, near };
}

/** The `::before` or `::after` of the element with `id`, as it was built. */
function generatedOf(
  el: HtmlViewNode,
  id: string,
  which: 'before' | 'after',
): LaidBox & { kind: string; style: ComputedStyle } {
  type Generated = LaidBox & {
    kind: string;
    pseudo: string | null;
    style: ComputedStyle;
  };
  const stack = [...boxOf(el, id).children] as Generated[];
  while (stack.length) {
    const box = stack.pop()!;
    if (box.pseudo === which) return box;
    stack.push(...(box.children as Generated[]));
  }
  throw new Error(`#${id} has no ::${which}`);
}

metric(
  'a ::before and an ::after of display: contents are text in what is around them',
  async () => {
    const { rect, ch, near } = await contentsPage(
      '<div class="flex"><div class="c dc"></div><b id="a">z</b></div>' +
        '<div class="flex dc"><b id="b">z</b></div>' +
        '<div class="flex"><div class="c dc"><i id="c">mid</i></div>' +
        '<b id="d">z</b></div>' +
        '<div class="flex dc">txt<i id="e">mid</i><b id="f">z</b></div>' +
        '<div class="grid"><div class="c dc"></div><b id="g">z</b></div>' +
        '<div class="grid dc"><b id="h">z</b></div>' +
        '<div id="block" class="dc">abc<b id="i">z</b></div>' +
        '<div><span class="dc">abc</span><b id="j">z</b></div>',
    );
    // one anonymous item, the two side by side in it, and then the gap, where
    // each was a block and the gap fell between them
    near(rect('a').x, 5 * ch + 10, 'through an element');
    near(rect('b').x, ch + 10, 'of the flex box');
    // an element between them ends the item
    near(rect('c').x, ch + 10, 'an element after it');
    near(rect('d').x, 8 * ch + 30, 'the item after that');
    // and the flex box's own text is in the same item
    near(rect('e').x, 4 * ch + 10, 'beside text');
    near(rect('f').x, 7 * ch + 20, 'and past the next');
    // a grid's cells take the same items
    near(rect('g').x, 60, 'the next of a grid');
    near(rect('h').x, 60, 'the next of a grid, of the grid');
    // a block's line and an inline box's run straight through them
    near(rect('i').x, 4 * ch, 'on the line of a block');
    near(rect('block').height, 20, 'one line');
    near(rect('j').x, 8 * ch, 'on the line of an inline box');
  },
);

metric(
  'a ::before of display: contents is an item of a flex box or a grid with nothing in it',
  async () => {
    // Blink and WebKit keep an inline box for one that no one sees, and it is
    // that box, with no text to wrap, that is the item. Firefox reads it as an
    // inline box outright, and comes to the same: all three take the gap
    const { rect, ch, near } = await contentsPage(
      '<div class="flex"><b id="a">a</b><div class="c empty"></div>' +
        '<b id="b">b</b></div>' +
        '<div class="flex empty"><b id="c">b</b></div>' +
        '<div class="flex space"><b id="d">b</b></div>' +
        '<div class="flex quote"><b id="e">b</b></div>' +
        '<div class="grid empty"><b id="f">b</b></div>' +
        '<div id="g" class="empty"></div><p id="h">after</p>',
      '.empty::before{content:"";display:contents}' +
        '.space::before{content:" ";display:contents}' +
        '.quote::before{content:no-open-quote;display:contents}' +
        'p{margin:0}',
    );
    near(rect('b').x, ch + 20, 'a gap either side of nothing');
    near(rect('c').x, 10, 'empty');
    near(rect('d').x, 10, 'white space');
    near(rect('e').x, 10, 'a quote that writes nothing');
    near(rect('f').x, 60, "a cell of a grid's");
    // and in a block, as an inline box with nothing in it does, no line
    near(rect('g').height, 0, 'no line');
    near(rect('h').y, rect('g').y, 'nothing above what follows');
  },
);

metric(
  'a table takes a ::before of display: contents as it takes text',
  async () => {
    const { rect, ch, near } = await contentsPage(
      '<table id="t" class="dc"><tr><td id="a">cell</td></tr></table>' +
        '<table><tr class="dc"><td id="b">cell</td></tr></table>' +
        '<table><tr><td id="c" class="dc">cell</td></tr></table>',
    );
    // a row around each, with no cell's padding, spaced 2px apart: 70 tall
    near(rect('t').height, 70, 'three rows');
    near(rect('a').y - rect('t').y, 24, 'the row after the ::before');
    // a cell around each, either side of the row's own
    near(rect('b').x, ch + 4, 'the cell after the ::before');
    // and a cell's line
    near(rect('c').width, 9 * ch + 2, "on a cell's line");
  },
);

metric(
  'what a ::before of display: contents says of a box does nothing, and what it says of text does',
  async () => {
    const { el, rect, ch, near } = await contentsPage(
      '<div id="a" class="box">abc<b id="az">z</b></div>' +
        '<div id="b" class="out">abc<b id="bz">z</b></div>' +
        '<div id="c" class="moved">abc<b id="cz">z</b></div>' +
        '<div id="d" class="tall">a<b id="dz">z</b></div>' +
        '<div id="e" class="spaced">a<b id="ez">z</b></div>' +
        '<div id="f" class="hidden">a<b id="fz">z</b></div>' +
        '<div id="g" class="big">a<b id="gz">z</b></div>' +
        '<div id="h" class="bigger">a<b id="hz">z</b></div>',
      '.box::before{content:"x";display:contents;padding:7px;margin:9px;' +
        'border:3px solid;background:#00ff00;box-shadow:0 0 0 4px #00ff00;' +
        'outline:4px solid #00ff00;width:100px;height:100px}' +
        '.out::before{content:"x";display:contents;position:absolute;left:300px}' +
        '.moved::before{content:"x";display:contents;position:relative;' +
        'left:30px;float:left;transform:translateX(50px);opacity:.1}' +
        '.tall::before{content:"x";display:contents;line-height:50px}' +
        '.spaced::before{content:"ab";display:contents;letter-spacing:5px}' +
        '.hidden::before{content:"xxxx";display:contents;visibility:hidden}' +
        '.big::before{content:"x";display:contents;font-size:32px}' +
        '.bigger::before{content:"x";font-size:32px}',
    );
    near(rect('az').x, 4 * ch, 'its padding and its size');
    near(rect('a').height, 20, 'its height');
    near(rect('bz').x, 4 * ch, 'its position');
    near(rect('cz').x, 4 * ch, 'its float and its offsets');
    assert.deepStrictEqual(
      (await fillsOf(el)).filter((f) => f.style === parseColor('#00ff00')),
      [],
      'it draws no box',
    );
    assert.strictEqual(generatedOf(el, 'c', 'before').style.opacity, 1);
    // a line is as tall as the text on it asks, as an inline box's is
    near(rect('d').height, 50, 'its line height');
    near(rect('dz').x, 2 * ch, 'on one line');
    near(rect('ez').x, 3 * ch + 10, 'its letter spacing');
    near(rect('fz').x, 5 * ch, 'hidden, it holds its room');
    near(rect('g').height, rect('h').height, 'its font size');
    near(rect('gz').x, rect('hz').x, 'its letters');
  },
);

test("a ::before of display: contents draws its element's decorations and none of its own", async () => {
  const { node } = await render(
    '<style>.u{text-decoration:underline #0000ff}' +
      '.o::before{content:"x";display:contents;' +
      'text-decoration:underline #ff0000}' +
      '.d{display:contents;text-decoration:underline #ff0000}</style>' +
      '<p id="a" class="u o">a</p><p id="b" class="o">b</p>' +
      '<p id="c" class="u"><span class="d"><b id="e">c</b></span></p>' +
      '<p class="d"><b id="f">d</b></p>',
  );
  const el = view(node);
  assert.strictEqual(
    generatedOf(el, 'a', 'before').style.underline,
    parseColor('#0000ff'),
    'from above',
  );
  assert.strictEqual(generatedOf(el, 'b', 'before').style.underline, null);
  // no box to decorate, and it stops nothing, as a display: contents element
  // does neither
  const style = (id: string) =>
    (boxOf(el, id) as unknown as { style: ComputedStyle }).style;
  assert.strictEqual(style('e').underline, parseColor('#0000ff'));
  assert.strictEqual(style('f').underline, null);
});

// CSS Lists 3, 4.5. The numbers are Chrome's.
test('an element of display: contents changes no counter, and one made in it is beside it', async () => {
  const of = (body: string) =>
    documentText(
      '<style>.c { display: contents } .i { counter-increment: n }' +
        ' .s { counter-set: n 50 } .r { counter-reset: n 10 }' +
        ' section { counter-reset: n }' +
        ' .u::before { content: counter(n) " " }' +
        ' .us::before { content: counters(n, ".") " " }' +
        ' li::before { content: counters(list-item, ".") " " }</style>' +
        body,
    );
  for (const [body, says] of [
    // it counts, sets and resets nothing
    [
      '<section><b class="c i u"></b><b class="c s u"></b>' +
        '<b class="c r us"></b><b class="us"></b></section>',
      '0 0 0 0',
    ],
    ['<section><b class="c r"><b class="i us"></b></b></section>', '1'],
    // a counter nothing made is made outside it
    [
      '<div><b class="c"><b class="i u"></b></b><b class="c"><b class="i u">' +
        '</b></b><b class="i u"></b></div>',
      '1 2 3',
    ],
    [
      '<div><b class="c"><b class="c"><b class="i u"></b></b>' +
        '<b class="i u"></b></b><b class="i u"></b></div>',
      '1 2 3',
    ],
    // one a box in it made is that box's, as anywhere
    ['<div><b class="c"><b class="r"></b></b><b class="u"></b></div>', '0'],
    // a list of no box numbers with the one around it, and an item of none
    // has no number
    [
      '<ol><li>a<ol class="c" start="9"><li>x<li>y</ol><li>b</ol>',
      '1 a2 x3 y4 b',
    ],
    ['<ol><li class="c">a<li>b</ol>', '0 a1 b'],
    ['<ol><li value="7" class="c">a<li>b</ol>', '0 a1 b'],
    // and neither counts where a reversed list starts
    ['<ol reversed><li>a<li class="c">z<li>b</ol>', '2 a2 z1 b'],
    [
      '<ol reversed><li>a<li>q<ol class="c"><li>m</ol><li>b</ol>',
      '4 a3 q2 m1 b',
    ],
  ])
    assert.strictEqual(
      (await of(body)).trim().replace(/\s+/g, ' '),
      says,
      body,
    );
});

test('a ::before of display: contents reads counters and changes none', async () => {
  // no box, no count (CSS Lists 3, 4.5): Chrome and WebKit have each of these
  // 1, and a counter they do not touch is 1 past them
  assert.strictEqual(
    await documentText(
      '<style>div{counter-reset:n 1}' +
        '.i::before{counter-increment:n 3;content:counter(n);display:contents}' +
        '.r::before{counter-reset:n 7;content:counter(n);display:contents}' +
        '.s::before{counter-set:n 5;content:counter(n);display:contents}' +
        '.read::before{content:" " counter(n)}</style>' +
        '<div><span class="i"></span><span class="read"></span></div>' +
        '<div><span class="r"></span><span class="read"></span></div>' +
        '<div><span class="s"></span><span class="read"></span></div>',
    ),
    '1 11 11 1',
  );
  // nor does the walk that adds up a reversed counter count one, or it would
  // start 5 a ::before too high. Only Firefox has `reversed()`, and it reads
  // these as inline boxes, so no browser has an answer: it starts where the
  // boxes that count take it to 1
  assert.strictEqual(
    await documentText(
      '<style>ol{counter-reset:reversed(n);list-style:none}' +
        'li{counter-increment:n -1}li::after{content:counter(n)}' +
        'li::before{content:"";display:contents;counter-increment:n -5}' +
        '</style><ol><li></li><li></li><li></li></ol>',
    ),
    '321',
  );
});

test('a ::before of display: contents moves the depth of the quotes around it', async () => {
  assert.strictEqual(
    await documentText(
      '<style>p{quotes:"[" "]" "<" ">"}' +
        '.o::before{content:open-quote;display:contents}' +
        '.n::before{content:no-open-quote;display:contents}' +
        '.c::after{content:close-quote;display:contents}' +
        '.r::before{content:open-quote}.e::after{content:close-quote}</style>' +
        '<p><span class="o"></span><span class="r"></span>' +
        '<span class="e"></span><span class="c"></span></p>' +
        '<p><span class="n"></span><span class="r"></span>' +
        '<span class="e"></span><span class="c"></span></p>',
    ),
    '[<>]<>]',
  );
});

test("a ::marker reads as its own style, and its box's size, not as its item", async () => {
  // CSS Pseudo 4, 3 (WPT marker-default-styles, marker-computed-size,
  // marker-display-computed): it answered for the <li>
  const { node } = await render(
    '<style>li { color: #000000; font: 20px/1 sans-serif; text-transform: uppercase; text-indent: 3px }' +
      ' .c::marker { color: #00ff00 } .in { list-style-position: inside }' +
      ' .none { list-style-type: none } .s::marker { content: "x" }</style>' +
      '<ul><li id="a">a</li><li id="c" class="c">c</li>' +
      '<li id="i" class="in">i</li><li id="n" class="none">n</li>' +
      '<li id="s" class="s">s</li></ul>',
  );
  const el = view(node);
  const read = (id: string) =>
    el.computedStyle(findById(el.document, id)!, 'marker')!;
  assert.strictEqual(read('a')['unicode-bidi'], 'isolate');
  assert.strictEqual(read('a')['text-transform'], 'none');
  assert.strictEqual(read('a')['font-variant-numeric'], 'tabular-nums');
  assert.strictEqual(read('a')['text-indent'], '0px');
  assert.strictEqual(read('a').color, 'rgb(0, 0, 0)');
  assert.strictEqual(read('c').color, 'rgb(0, 255, 0)');
  assert.strictEqual(read('c')['unicode-bidi'], 'isolate');
  assert.strictEqual(read('a').display, 'block');
  assert.strictEqual(read('i').display, 'inline');
  assert.strictEqual(read('a').content, 'normal');
  assert.strictEqual(read('s').content, '"x"');
  assert.match(read('a').width, /^[1-9][\d.]*px$/);
  assert.strictEqual(read('a').height, '20px');
  assert.strictEqual(read('n').width, 'auto');
  assert.strictEqual(read('n').height, 'auto');
});

metric(
  'a ::marker’s content that a custom property comes to give it is its marker, and an image stands on a line',
  async () => {
    // WPT's css-pseudo/marker-computed-size: the item was restyled in place,
    // and its marker was the one it had, or none
    const { node } = await render(
      '<style>li { list-style-type: none; font: 20px/1 sans-serif; --c: normal }' +
        ' li::marker { content: var(--c) }</style><ul><li id="a">a</li></ul>' +
        '<style>p::after { content: url(small.png) }</style><p>loads it</p>',
      400,
      { onResource: () => ({ kind: 'image', bytes: SMALL }) },
    );
    await act();
    const el = view(node);
    const item = findById(el.document, 'a')!;
    const read = () => {
      const style = el.computedStyle(item, 'marker')!;
      return [style.width, style.height];
    };
    const set = (value: string) => {
      const before = item.attribs.style ?? null;
      item.attribs.style = `--c: ${value}`;
      el.touchDocument([
        {
          type: 'attributes',
          target: item,
          attributeName: 'style',
          oldValue: before,
        },
      ] as never);
    };
    assert.deepStrictEqual(read(), ['auto', 'auto']);
    set("'foo' 'bar'");
    const [width, height] = read();
    assert.match(width, /^[1-9]/);
    assert.strictEqual(height, '20px');
    set('url(small.png)');
    assert.strictEqual(read()[0], '20px');
    assert.ok(
      parseFloat(read()[1]) > 10,
      `${read()[1]}, past the image's 10px`,
    );
    set('none');
    assert.deepStrictEqual(read(), ['auto', 'auto']);
  },
);

test("a ::marker's rule that reverts goes back to the HTML sheet's ::marker rule", async () => {
  // CSS Cascade 4, 7.3.3 (WPT marker-reverted-styles): `revert` rolls back
  // to the user agent's origin, whose `::marker` rule sets the digits
  // tabular, the direction isolated, the case as it is and no indent
  const { node } = await render(
    '<style>li { font: 20px/1 sans-serif; text-transform: uppercase; text-indent: 3px }' +
      ' .r::marker { all: revert } .t::marker { text-transform: revert; font-variant-numeric: revert }' +
      ' .u::marker { all: unset }</style>' +
      '<ol><li id="a">a</li><li id="r" class="r">r</li>' +
      '<li id="t" class="t">t</li><li id="u" class="u">u</li></ol>',
  );
  const el = view(node);
  const read = (id: string) =>
    el.computedStyle(findById(el.document, id)!, 'marker')!;
  for (const prop of [
    'font-variant-numeric',
    'unicode-bidi',
    'text-transform',
    'text-indent',
  ]) {
    assert.strictEqual(
      read('r')[prop],
      read('a')[prop],
      `all: revert, ${prop}`,
    );
  }
  assert.strictEqual(read('t')['text-transform'], 'none');
  assert.strictEqual(read('t')['font-variant-numeric'], 'tabular-nums');
  // and one that unsets them is no revert: its digits are the item's
  assert.strictEqual(read('u')['font-variant-numeric'], 'normal');
});

test('a ::before of display: contents reads as it was written', async () => {
  const { node } = await render(
    '<style>.flex{display:flex}' +
      '.f::before{content:"x";display:contents}' +
      '.b::before{content:"x";display:contents;width:100px;color:#ff0000}' +
      '.p::before{content:"x";display:contents;position:relative;float:left}' +
      '.c{display:contents}</style><div id="a" class="flex f"></div>' +
      '<div class="flex"><div id="d" class="c f"></div></div>' +
      '<div id="b" class="b"></div><div id="c" class="p"></div>',
  );
  const el = view(node);
  const read = (id: string) =>
    el.computedStyle(findById(el.document, id)!, 'before')!;
  // no box, so no item of the flex box, whose item is the box around it
  assert.strictEqual(read('a').display, 'contents');
  assert.strictEqual(read('a')['min-width'], '0px');
  assert.strictEqual(read('a').width, 'auto');
  // nor through a `display: contents` element, whose box this is found by
  assert.strictEqual(read('d').display, 'contents');
  assert.strictEqual(read('d')['min-width'], '0px');
  assert.strictEqual(read('b').display, 'contents');
  assert.strictEqual(read('b').width, '100px');
  assert.strictEqual(read('b').color, 'rgb(255, 0, 0)');
  assert.strictEqual(read('c').position, 'relative');
  assert.strictEqual(read('c').float, 'left');
});

test("a ::before's and an ::after's content of normal computes to none, and an element's stays normal", async () => {
  // CSS Generated Content 3, 2 (WPT's css-content/computed-value)
  const { node } = await render(
    '<style>#s::after{color:red}#t::before{content:"x"}</style>' +
      '<p id="p">a</p><p id="s">b</p><p id="t">c</p>',
  );
  const el = view(node);
  const read = (id: string, which: 'before' | 'after' | null) =>
    el.computedStyle(findById(el.document, id)!, which)!;
  assert.strictEqual(read('p', 'before').content, 'none');
  assert.strictEqual(read('s', 'after').content, 'none');
  assert.strictEqual(read('t', 'before').content, '"x"');
  assert.strictEqual(read('p', null).content, 'normal');
});

test("a ::first-line's and a ::first-letter's computed style are what their rules give them, as getComputedStyle reads them", async () => {
  // WPT's css3-modsel-38 and 39: read as the element's own, the letter's
  // lime was its paragraph's black
  const { node } = await render(
    '<style>p{color:#000}' +
      '#l::first-line{background-color:#00ff00;display:flex;float:left;position:absolute}' +
      '#t::first-letter{color:#00ff00;font-size:xx-large;display:block;position:absolute}' +
      '#t::before{content:"T";color:#ff0000}</style>' +
      '<p id="l">a line</p><p id="t">his paragraph</p><p id="n">none</p>',
  );
  const el = view(node);
  const read = (id: string, which: 'first-line' | 'first-letter') =>
    el.computedStyle(findById(el.document, id)!, which)!;
  assert.strictEqual(
    read('l', 'first-line')['background-color'],
    'rgb(0, 255, 0)',
  );
  // an inline box whatever its rules say, none of which applies to it
  // (CSS Pseudo 4, 2.1.1)
  const line = read('l', 'first-line');
  assert.deepStrictEqual(
    [line.display, line.float, line.position],
    ['inline', 'none', 'static'],
  );
  assert.strictEqual(read('l', 'first-letter').color, 'rgb(0, 0, 0)');
  const letter = read('t', 'first-letter');
  assert.strictEqual(letter.color, 'rgb(0, 255, 0)');
  // an inline box or a float whatever the rules say (CSS 2.1 5.12.2)
  assert.strictEqual(letter.display, 'inline');
  assert.strictEqual(letter.position, 'static');
  // and one no rule reaches is its element's, inherited
  assert.strictEqual(
    read('n', 'first-line')['background-color'],
    'rgba(0, 0, 0, 0)',
  );
  assert.strictEqual(read('n', 'first-letter').color, 'rgb(0, 0, 0)');
});

metric(
  'an image a ::before of display: contents names is an item, or on the line',
  async () => {
    const { el } = await renderWithBytes(
      '<style>body{margin:0;font:16px/20px monospace}' +
        '.flex{display:flex;gap:10px}' +
        '.i::before{content:url(i.png);display:contents}</style>' +
        '<div class="flex i"><b id="a">b</b></div>' +
        '<div class="i">a<b id="b">b</b></div>',
      { 'i.png': solidPng(20, 8, [255, 0, 0]) },
    );
    const rect = (id: string) => el.elementRect(findById(el.document, id)!)!;
    // Chrome's 20px image, then its gap
    assert.strictEqual(rect('a').x, 30);
    assert.ok(Math.abs(rect('b').x - 20 - rect('a').width) < 0.1);
  },
);

metric(
  '::first-letter and ::first-line find a ::before of display: contents',
  async () => {
    const { rect, ch, near } = await contentsPage(
      '<div id="a" class="letter contents">abc</div>' +
        '<div id="b" class="letter inline">abc</div>' +
        '<div class="line contents">a<b id="c">z</b></div>',
      '.letter::first-letter{font-size:40px}' +
        '.line::first-line{font-size:32px}' +
        '.contents::before{content:"qrs";display:contents}' +
        '.inline::before{content:"qrs"}',
    );
    // the letter is the first of its content, in a line taller for it: 29 in
    // Chrome in its face, and whatever the face comes to here, as an inline
    // one's
    assert.ok(rect('a').height > 20, 'its first letter is large');
    near(rect('a').height, rect('b').height, 'as an inline one');
    // and all of its content is on the first line, at twice the size
    near(rect('c').x, 8 * ch, 'its first line is large');
  },
);

metric(
  'a ::before of display: contents takes a hover as a build draws it',
  async () => {
    const { result, el } = await contentsPage(
      '<p id="a" class="h">abc</p><p id="b">away</p>',
      '.h::before{content:"xxxx";display:contents;color:#888888}' +
        '.h:hover::before{color:#00aa00}',
    );
    const quiet = await snapshot(result, el);
    el.setHover(...pointIn(el, 'a'));
    const drawn = await snapshot(result, el);
    assert.ok(bytesApart(drawn, quiet) > 0, 'the text drew nothing new');
    assert.strictEqual(bytesApart(drawn, await rebuilt(result, el)), 0);
  },
);

test("a scroll container's ::scroll-marker-group is a box beside it, holding the ::scroll-marker of each element in it", async () => {
  // CSS Overflow 5, 3: `scroll-marker-group: before` puts the group before
  // the scroller, and each element in it with a marker of some `content`
  // has one in the group, in the order of the tree; one with none has none
  // (WPT's css-overflow/scroll-markers/scroll-marker-002)
  const { node } = await render(
    '<style>body{margin:0}#s{width:200px;height:50px;overflow:scroll;' +
      'scroll-marker-group:before}#s::scroll-marker-group{display:flex;' +
      'height:10px}#s div{height:50px}#s div::scroll-marker{content:"";' +
      'width:10px;height:10px}#s #none::scroll-marker{content:none}</style>' +
      '<div id="s"><div id="a"></div><div id="none"></div><div id="b"></div>' +
      '</div>',
  );
  const scroller = boxOf(view(node), 's') as LaidBox & {
    parent: LaidBox | null;
  };
  const siblings = scroller.parent!.children;
  const group = siblings[siblings.indexOf(scroller) - 1];
  assert.strictEqual(group?.pseudo, 'scroll-marker-group', 'before it');
  assert.deepStrictEqual(
    group.children.map((m) => [m.pseudo, m.x - group.x, m.width, m.height]),
    [
      ['scroll-marker', 0, 10, 10],
      ['scroll-marker', 10, 10, 10],
    ],
    'a marker each for a and b, blockified as flex items',
  );
  assert.strictEqual(scroller.y, group.y + group.height, 'the group above');
});

test("a scroll container's ::scroll-marker-group leaves out what is in one inside it with a group of its own", async () => {
  // a marker is in the group of the nearest scroll container around its
  // element that has one (CSS Overflow 5, 3.2), and was in each group around
  // it: a carousel in a carousel had its slides' dots in both. A scroll
  // container with no group leaves what it holds to the one around it (WPT's
  // scroll-markers/nested-scroll-markers-under-content-visibility-auto)
  const { node } = await render(
    '<style>body{margin:0}.s{width:200px;height:50px;overflow:scroll}' +
      '.g{scroll-marker-group:after}.i{height:50px}' +
      '.i::scroll-marker,#in::scroll-marker{content:"";width:10px;' +
      'height:10px}</style><div id="out" class="s g">' +
      '<div class="i"></div><div id="in" class="s g"><div class="i"></div>' +
      '<div class="i"></div></div><div class="s"><div class="i"></div>' +
      '</div></div>',
  );
  const markers = (id: string) => {
    const scroller = boxOf(view(node), id) as LaidBox & {
      parent: LaidBox | null;
    };
    const siblings = scroller.parent!.children;
    const group = siblings[siblings.indexOf(scroller) + 1];
    assert.strictEqual(group?.pseudo, 'scroll-marker-group', id);
    return group.children.length;
  };
  assert.strictEqual(markers('in'), 2, 'its own two');
  assert.strictEqual(
    markers('out'),
    3,
    'its item, the scroller in it, and the item of the one with no group',
  );
});

test('a ::scroll-marker-group no rule styles is made, a block, and holds its positioned markers', async () => {
  // the group is made wherever `scroll-marker-group` asks for one, of the
  // initial style blockified, and is the containing block of its markers
  // positioned out of the flow, fixed ones too (CSS Overflow 5, 3.1; WPT's
  // scroll-marker-group-015 and -017)
  const { node } = await render(
    '<style>body{margin:0}#s{overflow:hidden;scroll-marker-group:after;' +
      'margin-top:30px}#s>div::scroll-marker{content:"";position:fixed;' +
      'top:0;left:0;width:10px;height:10px}</style>' +
      '<div id="s"><div></div></div>',
  );
  type Laid = LaidBox & { parent: Laid | null; kind?: string };
  const scroller = boxOf(view(node), 's') as Laid;
  const siblings = scroller.parent!.children as Laid[];
  const group = siblings[siblings.indexOf(scroller) + 1];
  assert.strictEqual(group?.pseudo, 'scroll-marker-group', 'after it');
  assert.strictEqual(group.kind, 'block', 'blockified');
  const marker = group.children[0];
  assert.deepStrictEqual(
    [marker.x - group.x, marker.y - group.y],
    [0, 0],
    'placed against the group, not the viewport',
  );
});

/** A carousel: a scroller of `slides` 20px squares, its markers 6px
 *  squares in a flex group after it that no rule gives a height, and a
 *  button after it, with `after` following it in the document. */
function carousel(slides: number, after = ''): string {
  return (
    '<style>body{margin:0}#s{display:flex;width:20px;height:20px;' +
    'overflow-x:auto;scroll-marker-group:after}#s>div{flex:0 0 100%}' +
    '#s::scroll-marker-group{display:flex}' +
    '#s>div::scroll-marker{content:"";width:6px;height:6px}' +
    '#s>.big::scroll-marker{width:10px}#s>.big{color:#ff0000}' +
    '#s::scroll-button(right){content:"";display:block;width:4px;height:4px}' +
    `</style><div id="w"><div id="s">${'<div></div>'.repeat(slides)}</div></div>` +
    after
  );
}

/** What the scroller's parent holds after it: its button and its group,
 *  with how many markers the group holds. */
function besideScroller(el: HtmlViewNode): string[] {
  type Laid = LaidBox & { parent: Laid | null; pseudo?: string; kind: string };
  const s = boxOf(el, 's') as Laid;
  const kids = s.parent!.children as Laid[];
  return kids
    .slice(kids.indexOf(s) + 1)
    .map((b) =>
      b.pseudo === 'scroll-marker-group'
        ? `group of ${b.children.length}`
        : (b.pseudo ?? b.kind),
    );
}

test("a stream's chunk after a carousel keeps the ::scroll-marker-group and ::scroll-button() made beside it", async () => {
  // a tail of what holds the scroller is built from the node after it, and
  // left out what the scroller made beside itself: a script's read in the
  // middle of the parse, then a line feed after it, took every marker away
  const doc = (source: string) =>
    h(
      'box',
      { style: { width: 200, flexDirection: 'column' } },
      h(Html, { source, partial: true, 'data-testname': 'doc' }),
    );
  const head = carousel(2)
    .replace('<div id="w">', '')
    .replace(/<\/div>$/, '');
  const result = await renderX11(
    doc(head),
    FONTS ? { width: 240, height: 200, fonts: FONTS } : { backend: 'mock' },
  );
  await act();
  const el = view(screen.getByTestName('doc') as DrawnNode);
  assert.deepStrictEqual(besideScroller(el), ['scroll-button', 'group of 2']);
  await act(() => result.rerender(doc(head + '\n<p>after</p>')));
  await act();
  assert.deepStrictEqual(
    besideScroller(el),
    ['scroll-button', 'group of 2', 'block'],
    'the button and the group, then the paragraph',
  );
  if (FONTS) {
    const drawn = await snapshot(result, el);
    assert.strictEqual(bytesApart(drawn, await rebuilt(result, el)), 0);
  }
});

test('a slide added to a carousel or taken out of it has its ::scroll-marker in the group, as a build of the whole document makes it', async () => {
  // the group is the scroller's sibling: a build of something in the
  // scroller, a tail of it here, left the group with the markers it had
  const { result, node } = await render(
    carousel(2)
      .replace('<div id="w">', '')
      .replace(/<\/div>$/, '') + '<p>after</p>',
    200,
  );
  const el = view(node);
  await snapshot(result, el);
  const s = findById(el.document, 's')!;
  const last = s.children[s.children.length - 1] as DomElement;
  const slide = createElement('div', {}, []);
  appendChild(s, slide);
  // where it went, as a script's record says
  el.touchDocument([
    {
      type: 'childList',
      target: s,
      addedNodes: [slide],
      removedNodes: [],
      previousSibling: last,
      nextSibling: null,
    },
  ]);
  await act();
  assert.deepStrictEqual(besideScroller(el), [
    'scroll-button',
    'group of 3',
    'block',
  ]);
  const drawn = await snapshot(result, el);
  assert.strictEqual(bytesApart(drawn, await rebuilt(result, el)), 0);
  removeNode(slide);
  el.touchDocument([
    {
      type: 'childList',
      target: s,
      addedNodes: [],
      removedNodes: [slide],
      previousSibling: last,
      nextSibling: null,
    },
  ]);
  await act();
  assert.deepStrictEqual(besideScroller(el), [
    'scroll-button',
    'group of 2',
    'block',
  ]);
  // and a slide restyled, which only its marker shows: a build of the slide
  // made the slide again and left its marker as it was
  last.attribs.class = 'big';
  el.touchDocument([
    { type: 'attributes', target: last, attributeName: 'class' },
  ]);
  await act();
  type Laid = LaidBox & { parent: Laid | null; pseudo?: string };
  const scroller = boxOf(el, 's') as Laid;
  const kids = scroller.parent!.children as Laid[];
  const group = kids.find((b) => b.pseudo === 'scroll-marker-group')!;
  assert.deepStrictEqual(
    group.children.map((m) => m.width),
    [6, 10],
    'the restyled marker',
  );
  assert.strictEqual(
    bytesApart(await snapshot(result, el), await rebuilt(result, el)),
    0,
  );
});

test('an element has a ::scroll-button() box for each direction a rule gives a content, after it', async () => {
  // siblings after the element, in the order block-start, inline-start,
  // inline-end, block-end, `*` naming each and `right` the inline end, and
  // none for a direction no rule gives a `content` (CSS Overflow 5, 4; WPT's
  // css-pseudo/relative-box-order-of-pseudo-elements)
  const { node } = await render(
    '<style>body{margin:0}#s::scroll-button(*){display:block;height:10px;padding:0;border:0}' +
      '#s::scroll-button(right){content:""}#s::scroll-button(up){content:""}' +
      '</style><div id="s"></div><p id="after"></p>',
  );
  type Laid = LaidBox & { parent: Laid | null };
  const el = view(node);
  const s = boxOf(el, 's') as Laid;
  const siblings = s.parent!.children as Laid[];
  const at = siblings.indexOf(s);
  const buttons = siblings.slice(at + 1, at + 3);
  assert.deepStrictEqual(
    buttons.map((b) => [b.pseudo, b.y - s.y - s.height]),
    [
      ['scroll-button', 0],
      ['scroll-button', 10],
    ],
    'up, then right, each 10px tall, after the element',
  );
  assert.strictEqual(siblings[at + 3], boxOf(el, 'after'), 'and no more');
});

test('a ::scroll-button() is :enabled where its element can scroll its way, and :disabled where not', async () => {
  // the inline-end button of a box scrolled across: enabled at the start,
  // disabled at the end, as the scroll tells it (CSS Overflow 5, 4.1; WPT's
  // scroll-buttons-enabled and -disabled); and the inline-start one the
  // other way round
  const { node } = await render(
    '<style>body{margin:0}#s{width:100px;height:20px;overflow:auto;' +
      'white-space:nowrap}#s div{display:inline-block;width:100px;' +
      'height:10px}#s::scroll-button(*){content:"";display:block;' +
      'height:5px;background:blue}#s::scroll-button(*):enabled{' +
      'background:gold}#s::scroll-button(*):disabled{background:gray}' +
      '</style><div id="s"><div></div><div></div></div>',
  );
  type Laid = LaidBox & {
    parent: Laid | null;
    style: { backgroundColor: unknown };
  };
  const el = view(node);
  const colours = () => {
    const s = boxOf(el, 's') as Laid;
    const siblings = s.parent!.children as Laid[];
    const at = siblings.indexOf(s);
    return siblings.slice(at + 1, at + 5).map((b) => b.style.backgroundColor);
  };
  const [gold, gray] = [parseColor('gold'), parseColor('gray')];
  await act();
  assert.deepStrictEqual(
    colours(),
    [gray, gray, gold, gray],
    'block-start, inline-start, inline-end, block-end at the start',
  );
  el.scrollElementTo(findById(el.document, 's')!, { x: 100 });
  await act();
  await act();
  assert.deepStrictEqual(colours(), [gray, gold, gray, gray], 'and at the end');
});

test('a ::scroll-button() holds the text its content says, a counter in it counted', async () => {
  // as a `::before` holds its (CSS Overflow 5, 4; WPT's scroll-buttons-
  // contents-appearance and -counter-appearance)
  const { node } = await render(
    '<style>body{margin:0}#s{counter-reset:n 3}#s::scroll-button(right){' +
      'content:"next " counter(n);display:block}</style><div id="s"></div>',
  );
  type Laid = LaidBox & {
    parent: Laid | null;
    kind?: string;
    text?: string;
  };
  const s = boxOf(view(node), 's') as Laid;
  const siblings = s.parent!.children as Laid[];
  const button = siblings[siblings.indexOf(s) + 1];
  assert.strictEqual(button?.pseudo, 'scroll-button');
  const text = (box: Laid): string =>
    box.kind === 'text'
      ? (box.text ?? '')
      : (box.children as Laid[]).map(text).join('');
  assert.strictEqual(text(button), 'next 3');
});

test("a ::scroll-button() has a button's look: the palette's, and the web's where the page styles it", async () => {
  // as a `<button>` has (CSS Overflow 5, 4; WPT's scroll-buttons-appearance
  // and scroll-buttons-enabled): its padding and frame from the user agent,
  // the palette's chrome where the page leaves its look alone, and Chrome's
  // outset border where it gives it a background
  const { node } = await render(
    '<style>body{margin:0}#a::scroll-button(right),#b::scroll-button(right){' +
      'content:"p"}#b::scroll-button(right){background:gold}</style>' +
      '<div id="a"></div><div id="b"></div><button id="plain">p</button>' +
      '<button id="styled" style="background:gold">p</button>',
  );
  type Laid = LaidBox & {
    parent: Laid | null;
    style: { borderTopStyle: string; borderRadius: unknown; display: string };
  };
  const el = view(node);
  const button = (id: string) => {
    const s = boxOf(el, id) as Laid;
    const siblings = s.parent!.children as Laid[];
    // inline-level among blocks, in the anonymous block after its element
    const after = siblings[siblings.indexOf(s) + 1];
    return after.pseudo ? after : (after.children[0] as Laid);
  };
  const look = (b: Laid) => [b.style.borderTopStyle, b.style.borderRadius];
  assert.strictEqual(button('a').style.display, 'inline-block');
  assert.deepStrictEqual(
    look(button('a')),
    look(boxOf(el, 'plain') as Laid),
    "the palette's, as a <button>'s",
  );
  assert.deepStrictEqual(
    look(button('b')),
    look(boxOf(el, 'styled') as Laid),
    "the web's, as a styled <button>'s",
  );
  assert.strictEqual(button('b').style.borderTopStyle, 'outset');
});

test('a ::before that is a list item has a marker, which ::before::marker styles and ::marker does not', async () => {
  // CSS Pseudo 4, 4.2: a `::before` or an `::after` that is a list item has
  // a `::marker` of its own, which `::before::marker` selects. Such a rule
  // was refused as a selector, and an inside marker was text at the start
  // of the `::before`, with none of a marker's style: not its digits, its
  // case or its direction (css-pseudo/marker-font-variant-numeric-*)
  const { node } = await render(
    '<style>' +
      'li{display:block}' +
      'li::before{content:"x";display:list-item}' +
      '.inside::before{list-style-position:inside}' +
      '.styled::before::marker{color:rgb(255, 0, 0)}' +
      // an element's ::marker is no pseudo-element's
      '::marker{color:rgb(0, 0, 255)}' +
      '</style><ol>' +
      '<li id="outside" class="styled">a</li>' +
      '<li id="inside" class="inside styled">b</li>' +
      '<li id="plain" class="inside">c</li></ol>',
  );
  const el = view(node);
  type Styled = { fontVariantNumeric: string; color: string };
  type Laid = {
    pseudo?: string;
    style: Styled;
    marker: { text: string; style: Styled | null } | null;
    children: Laid[];
  };
  const before = (id: string) =>
    (boxOf(el, id) as unknown as Laid).children.find(
      (c) => c.pseudo === 'before',
    )!;
  const outside = before('outside').marker!;
  assert.strictEqual(outside.text, '1.');
  assert.strictEqual(outside.style!.color, '#ff0000');
  // inside, a box of its own at the start of the ::before
  const marker = (id: string) => before(id).children[0];
  assert.strictEqual(marker('inside').pseudo, 'before');
  assert.strictEqual(marker('inside').style.color, '#ff0000');
  assert.strictEqual(marker('inside').style.fontVariantNumeric, 'tnum=1');
  assert.strictEqual(marker('plain').style.fontVariantNumeric, 'tnum=1');
  assert.notStrictEqual(marker('plain').style.color, '#0000ff');
  assert.ok(drawnText(el).includes('3. x'), drawnText(el));
});

test("a ::before's marker is set as its ::before::marker content, and none is no marker", async () => {
  // as an element's ::marker is (WPT's css-lists/nested-marker-styling)
  const { node } = await render(
    '<style>' +
      'div::before{content:"x";display:list-item;list-style-position:inside}' +
      'div::after{content:"y";display:list-item}' +
      '#a::before::marker{content:"m"}' +
      '#a::after::marker{content:"n"}' +
      '#b::before::marker{content:none}' +
      '</style><div id="a"></div><div id="b"></div>',
  );
  const el = view(node);
  const text = drawnText(el);
  assert.ok(text.includes('mx'), text);
  type Laid = {
    pseudo?: string;
    marker: { text: string } | null;
    children: Laid[];
  };
  const after = (boxOf(el, 'a') as unknown as Laid).children.find(
    (c) => c.pseudo === 'after',
  )!;
  assert.strictEqual(after.marker?.text, 'n');
  assert.ok(!/\d|\u2022/.test(text.replace(/[mnxy]/g, '')), text);
});

test('content takes an alternative text after a slash, which draws nothing and reads back after the content', async () => {
  // CSS Content 3, 2: `<content-list> / [ <string> | <counter> | attr() ]+`,
  // what the UA sheet gives a customizable select's `::checkmark`; read as
  // no value, every `content` with one drew nothing; each read is Chrome 158's
  const { node } = await render(
    '<style>#a::before{content:"x" / "alt"}' +
      '#b::before{content:"y" / attr(title) counter(c)}' +
      '#c::before{content:"z" /}#d::before{content:/ "w"}' +
      '#e::before{content:"v" / url(a.png)}</style>' +
      '<p id="a">A</p><p id="b" title="t">B</p><p id="c">C</p>' +
      '<p id="d">D</p><p id="e">E</p>',
  );
  const el = view(node);
  const read = (id: string) =>
    el.computedStyle(findById(el.document, id)!, 'before')!.content;
  assert.strictEqual(read('a'), '"x" / "alt"');
  // its `attr()` substituted, as Chrome's is
  assert.strictEqual(read('b'), '"y" / "t" counter(c)');
  // a slash with nothing after it, or nothing before it, is no value, and
  // an image is no alternative text
  for (const id of ['c', 'd', 'e']) assert.strictEqual(read(id), 'none', id);
  assert.ok(drawnText(el).includes('x'), 'and the content is drawn');
  assert.ok(!drawnText(el).includes('alt'), 'the alternative is not');
});

(SCRIPTS_CONTAINED ? test : test.skip)(
  'element.pseudo() hands a page one CSSPseudoElement a pseudo-element, whether or not it is generated, and its getBoxQuads() is the box it names',
  async () => {
    // CSS Pseudo-Elements 4, 4, and WPT's CSSPseudoElement-identity,
    // -selectorText, -scroll-button and -getBoxQuads
    const page = await scriptedPage(
      `<style>
       #t { position: absolute; left: 100px; top: 50px; width: 200px; height: 100px; }
       #t::before { content: ''; display: block; width: 50px; height: 30px;
         padding: 5px; border: 2px solid blue; margin: 3px; }
       #s { width: 100px; height: 100px; overflow: auto; }
       #s::scroll-button(*) { content: ''; display: inline-block; height: 10px;
         padding: 0; border: none; }
       #s::scroll-button(block-start) { width: 10px; }
       #s::scroll-button(inline-start) { width: 20px; }
       #s::scroll-button(inline-end) { width: 30px; }
       #s::scroll-button(block-end) { width: 40px; }
       </style>
       <div id="t"></div><div id="s"><div style="width:500px;height:500px"></div></div>
       <script>
       var t = document.getElementById('t');
       var s = document.getElementById('s');
       var before = t.pseudo('::before');
       var out = [before instanceof CSSPseudoElement, before.type,
         before.element === t, before.parent === t,
         before === t.pseudo('::BEFORE'), before.selectorText];
       var marker = before.pseudo('::marker');
       out.push(marker.selectorText, marker.parent === before,
         marker.element === t, before.pseudo('::before'),
         t.pseudo('before'), t.pseudo('::first-line'),
         s.pseudo('::scroll-button(*)'));
       var w = function (p, box) {
         var q = p.getBoxQuads(box && { box: box });
         return q.length ? q[0].getBounds().width + 'x' + q[0].getBounds().height : 'none';
       };
       out.push(w(before), w(before, 'content'), w(before, 'padding'),
         w(before, 'margin'), w(t.pseudo('::after')));
       var up = s.pseudo('::scroll-button(UP)');
       out.push(up.type, up.selectorText, up === s.pseudo('::scroll-button(up)'),
         up !== s.pseudo('::scroll-button(block-start)'),
         w(up), w(s.pseudo('::scroll-button(left)')),
         w(s.pseudo('::scroll-button(right)')), w(s.pseudo('::scroll-button(down)')));
       s.style.direction = 'rtl';
       out.push(w(s.pseudo('::scroll-button(left)')));
       s.style.direction = '';
       s.style.writingMode = 'vertical-rl';
       out.push(w(s.pseudo('::scroll-button(left)')),
         w(s.pseudo('::scroll-button(block-start)')));
       out.push(document.createElement('div').pseudo('::after').selectorText);
       try { new CSSPseudoElement(); out.push('made'); }
       catch (e) { out.push(e.name); }
       console.log('out ' + JSON.stringify(out));
       </script>`,
    );
    assert.deepStrictEqual(JSON.parse(await page.until('out')), [
      true,
      '::before',
      true,
      true,
      true,
      '::before',
      '::marker',
      true,
      true,
      null,
      null,
      null,
      null,
      '64x44',
      '50x30',
      '60x40',
      '70x50',
      // not generated, which still has an object
      'none',
      '::scroll-button',
      '::scroll-button(up)',
      true,
      true,
      '10x10',
      '20x10',
      '30x10',
      '40x10',
      // left is inline-end from right to left, and block-end in vertical-rl
      '30x10',
      '40x10',
      '10x10',
      '::after',
      'TypeError',
    ]);
    page.result.unmount();
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  "a press and a click on an element's ::after carry it as their pseudoTarget, and a boundary event carries none",
  async () => {
    // CSS Pseudo-Elements 4, 4.2, and WPT's events-on-after-before-marker
    const page = await scriptedPage(
      `<style>
       #t { margin: 20px; }
       #t::after { content: 'A'; display: inline-block; width: 40px;
         height: 30px; background: red; }
       </style>
       <div id="t">text</div><p id="other">other</p>
       <script>
       var t = document.getElementById('t');
       var heard = [];
       var clicks = 0;
       ['mousedown', 'mouseup', 'click', 'mouseover', 'pointerdown'].forEach(
         function (type) {
           document.addEventListener(type, function (e) {
             var p = e.pseudoTarget;
             heard.push(type + ':' + e.target.id + ':' +
               (p ? p.selectorText + (p === t.pseudo('::after') ? '=' : '!') : 'null'));
             if (type === 'click') {
               clicks += 1;
               console.log('c' + clicks + ' ' + JSON.stringify(heard));
               heard = [];
             }
           });
         });
       var q = t.pseudo('::after').getBoxQuads()[0].getBounds();
       var o = document.getElementById('other').getBoundingClientRect();
       console.log('at ' + JSON.stringify([q.x + q.width / 2, q.y + q.height / 2,
         o.x + 5, o.y + o.height / 2,
         typeof new MouseEvent('click').pseudoTarget,
         new MouseEvent('click').pseudoTarget, 'pseudoTarget' in new Event('x')]));
       </script>`,
    );
    const at = JSON.parse(await page.until('at'));
    assert.deepStrictEqual(at.slice(4), ['object', null, false]);
    const find = (n: unknown): DrawnNode | null => {
      const node = n as { kind?: string; children?: unknown[] };
      if (node?.kind === 'htmlview') return node as unknown as DrawnNode;
      for (const c of node?.children ?? []) {
        const f = find(c);
        if (f) return f;
      }
      return null;
    };
    const node = find(page.result.windowNode)!;
    const press = async (x: number, y: number) => {
      const dx = x - node.abs.width / 2;
      const dy = y - node.abs.height / 2;
      await act(async () => {
        fireEvent.mouseMove(node, { dx, dy });
        fireEvent.mouseDown(node, { dx, dy });
        fireEvent.mouseUp(node, { dx, dy });
      });
    };
    await press(at[0], at[1]);
    const first = JSON.parse(await page.until('c1'));
    assert.deepStrictEqual(
      first.filter((e: string) => !e.startsWith('mouseover')),
      [
        'pointerdown:t:::after=',
        'mousedown:t:::after=',
        'mouseup:t:::after=',
        'click:t:::after=',
      ],
    );
    assert.ok(
      first.includes('mouseover:t:null'),
      `a boundary event carries none: ${first}`,
    );
    // and nothing on one where the press is on none
    await press(at[2], at[3]);
    const second = JSON.parse(await page.until('c2'));
    assert.ok(second.includes('click:other:null'), String(second));
    page.result.unmount();
  },
);

test('a light-dark() branch of none is an image of transparency where an image goes, and draws no marker', async () => {
  // CSS Color 5, 6.1 (WPT's css-color/light-dark-image-none)
  const { node } = await render(
    '<ul><li id="a" style="list-style-image:light-dark(none, none)">x</li>' +
      '<li id="b" style="list-style-image:none">x</li></ul>',
  );
  const el = view(node);
  const image = (id: string) =>
    (
      boxOf(el, id) as unknown as {
        style: { listStyleImage: { text?: string } | null };
      }
    ).style.listStyleImage;
  assert.strictEqual(image('a')?.text, 'image(transparent)');
  assert.strictEqual(image('b'), null);
});

test('a light-dark() is of two images or of two colours, and none in either branch is an image', async () => {
  // CSS Color 5, 6.1 and 7 (WPT's css-color/light-dark-image), and Chrome's
  // answers. `background` took no `light-dark()` of colours at all
  const taken: [string, string, string][] = [
    ['light-dark(url(a.png), red)', '', ''],
    ['light-dark(red, blue)', '', 'light-dark(red, blue)'],
    ['light-dark(none, red)', '', ''],
    ['light-dark(url(a.png))', '', ''],
    ['light-dark(url(a.png), foo(1))', '', ''],
    ['light-dark(light-dark(none, url(b.png)), none)', 'image', 'image'],
  ];
  const page = await scriptedPage(
    `<div id="t"></div><script>
      var t = document.getElementById('t');
      var set = function (name, value) {
        t.style.cssText = '';
        t.style.setProperty(name, value);
        return t.style.getPropertyValue(name);
      };
      var out = ${JSON.stringify(taken.map(([v]) => v))}.map(function (v) {
        return [set('background-image', v) && 'image',
          set('mask-image', v) && 'image',
          set('background', v)];
      });
      set('background-image', 'light-dark(none, none)');
      out.push(getComputedStyle(t).backgroundImage);
      t.style.colorScheme = 'dark';
      out.push(getComputedStyle(t).backgroundImage);
      set('background', 'light-dark(#010203, blue)');
      out.push(getComputedStyle(t).backgroundColor);
      console.log('out ' + JSON.stringify(out));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(
    out
      .slice(0, taken.length)
      .map((o: string[]) => [
        o[0],
        o[1],
        o[2] && !/^light-dark\(red/.test(o[2]) ? 'image' : o[2],
      ]),
    taken.map(([, image, background]) => [image, image, background]),
  );
  assert.deepEqual(out.slice(taken.length), [
    'image(rgba(0, 0, 0, 0))',
    'image(rgba(0, 0, 0, 0))',
    'rgb(1, 2, 3)',
  ]);
});

test('a counter-reset in a slot reaches what follows the slot', async () => {
  // a slot makes no box, and Blink's counters go by the boxes (WPT's
  // css-lists/counter-slot-order-scoping)
  const { node } = await render(
    '<style>.c{counter-increment:n}.c::before{content:counter(n)}</style>' +
      '<div><template shadowrootmode="open">' +
      '<style>.c{counter-increment:n}.c::before{content:counter(n)}</style>' +
      '<div class="c">a</div><slot name="r"></slot><div class="c">b</div>' +
      '</template><div slot="r" style="counter-reset:n">r</div></div>',
  );
  const text = drawnText(view(node));
  assert.ok(text.includes('1b'), text);
});

test('a content with counter(c, none) in it is no value, and generates nothing', async () => {
  // `none` is no counter style's name (CSS Lists 3, 4.1), so the cascade
  // drops the declaration as el.style does (WPT's CSS2 content-counter-001)
  const { node } = await render(
    '<style>#t{counter-reset:c} #t span{counter-increment:c}' +
      '#t span::before{content:counter(c, none) "z"}' +
      '#t span::after{content:counter(c, lower-roman) "y"}</style>' +
      '<div id="t"><span></span><span></span></div>',
  );
  const text = drawnText(view(node));
  assert.ok(!text.includes('z'), text);
  assert.ok(text.includes('iy'), text);
});
