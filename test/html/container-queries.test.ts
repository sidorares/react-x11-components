// <Html> — container queries: `container-type`, `container-name`,
// `@container`, and the container units. Each case's answer is Chromium's
// for the same markup.
import { afterEach, test } from 'node:test';
import React from 'react';
import assert from 'node:assert';
import { act, cleanup, renderX11, screen } from 'react-x11/test';
import type { DrawnNode } from 'react-x11';
import { Html } from '../../src/index.js';
import { parseStylesheet } from '../../src/html/css/parse.js';
import {
  containerHolds,
  parseContainerPrelude,
} from '../../src/html/css/containers.js';
import { substitute } from '../../src/html/css/vars.js';
import { parseColor, parseLength } from '../../src/html/css/values.js';
import { lightDark } from '../../src/html/css/color.js';
import {
  FONTS,
  boxOf,
  findById,
  h,
  metric,
  render,
  render2x,
  renderScrolled,
  scriptedPage,
  treeOf,
  view,
} from './harness.js';
import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import type { HtmlViewNode } from '../../src/html/index.js';
import { HtmlViewNode as ViewNode } from '../../src/html/node.js';
import { boxLayoutsMade } from '../../src/html/layout/block.js';

afterEach(cleanup);

const BLUE = '#0000ff';

/** An element's computed colour, its box's. */
function colorOf(el: HtmlViewNode, id: string): string {
  return (boxOf(el, id) as unknown as { style: { color: string } }).style.color;
}

test('a scroll-state() query reads stuck, scrollable, scrolled and snapped', () => {
  assert.deepStrictEqual(parseContainerPrelude('scroll-state(stuck: top)'), [
    {
      name: null,
      condition: 'scroll-state(stuck: top)',
      axes: 0,
      scroll: true,
    },
  ]);
  for (const ok of [
    'scroll-state(scrollable: y)',
    'scroll-state(scrolled: inline-end)',
    'scroll-state((stuck: top) or (stuck: bottom))',
    'scroll-state(not (scrollable: bottom))',
    'scroll-state(snapped: none)',
    'scroll-state(stuck)',
    'header scroll-state(stuck: block-start) and (width > 10px)',
  ]) {
    assert.ok(parseContainerPrelude(ok), ok);
  }
  // an edge `stuck` cannot be at, a feature nothing knows: `<general-enclosed>`,
  // which keeps the rule and is unknown (CSS Conditional 5, 3.2)
  for (const unknown of [
    'scroll-state(stuck: x)',
    'scroll-state(stuck: up)',
    'scroll-state(tilted)',
    'anchored(fallback < none)',
    'anchored(fallback: 0)',
    'anchored(style(fallback: top left))',
  ]) {
    assert.strictEqual(
      parseContainerPrelude(unknown)?.[0].unknown,
      true,
      unknown,
    );
  }
  assert.strictEqual(
    parseContainerPrelude('anchored(fallback: none)')?.[0].unknown,
    undefined,
  );
});

metric(
  'a scroll-state container answers what a scroll does to it, without a layout to ask for it',
  async () => {
    const { node } = await render(
      '<style>body{margin:0}' +
        '#list{height:100px;overflow:auto;container-type:scroll-state}' +
        '.row{height:40px} p{margin:0;color:#000000}' +
        '@container scroll-state(scrollable: bottom) { #more { color: #0000ff } }' +
        '@container scroll-state(scrollable: top) { #back { color: #0000ff } }' +
        '@container scroll-state(scrolled: top) { #up { color: #0000ff } }' +
        '@container scroll-state(scrolled: bottom) { #down { color: #0000ff } }' +
        // a sticky header that answers for what is in it
        '#pane{height:100px;overflow:auto}' +
        '#head{position:sticky;top:0;container-type:scroll-state}' +
        '@container scroll-state(stuck: top) { #title { color: #0000ff } }' +
        '</style>' +
        '<div id="list"><p id="more">more</p><p id="back">back</p>' +
        '<p id="up">up</p><p id="down">down</p>' +
        '<div class="row"></div><div class="row"></div><div class="row"></div>' +
        '<div class="row"></div></div>' +
        '<div id="pane"><div class="row"></div><div id="head">' +
        '<p id="title">title</p></div><div class="row"></div>' +
        '<div class="row"></div><div class="row"></div></div>',
    );
    const el = view(node);
    const blue = BLUE;
    const color = (id: string) => colorOf(el, id);
    // at the top: more below, none above, not scrolled yet
    assert.strictEqual(color('more'), blue);
    assert.notStrictEqual(color('back'), blue);
    assert.notStrictEqual(color('down'), blue);
    assert.notStrictEqual(color('title'), blue, 'not stuck yet');
    el.scrollElementTo(findById(el.document, 'list')!, { y: 30 }, true);
    await act();
    assert.strictEqual(color('back'), blue, 'something above now');
    assert.strictEqual(color('down'), blue, 'scrolled down');
    assert.strictEqual(color('more'), blue);
    // to the end: nothing more below; then back up
    el.scrollElementTo(findById(el.document, 'list')!, { y: 1000 }, true);
    await act();
    assert.notStrictEqual(color('more'), blue, 'at the end');
    el.scrollElementTo(findById(el.document, 'list')!, { y: 10 }, true);
    await act();
    assert.strictEqual(color('up'), blue, 'scrolled up last');
    assert.notStrictEqual(color('down'), blue);
    // a scroll to a place went no way, as `scrollTo()` and an End key go
    // (WPT's scroll-state-scrolled-programmatic-absolute-scrolls, and
    // -home-end-scroll)
    el.scrollElementTo(findById(el.document, 'list')!, { y: 80 });
    await act();
    assert.strictEqual(color('up'), blue, 'the last way it was scrolled');
    assert.notStrictEqual(color('down'), blue);
    // the header stuck once its pane scrolls past where the flow has it
    el.scrollElementTo(findById(el.document, 'pane')!, { y: 60 });
    await act();
    assert.strictEqual(color('title'), blue, 'stuck at the top');
    el.scrollElementTo(findById(el.document, 'pane')!, { y: 0 });
    await act();
    assert.notStrictEqual(color('title'), blue, 'unstuck');
  },
);

metric(
  'scrollable is of the axes a user scrolls, and snapped of what a container at rest is snapped to now',
  async () => {
    // WPT's scroll-state-scrollable-container-type-change,
    // -snapped-container-type-change and -snapped-layout-change
    const { node } = await render(
      '<style>body{margin:0}p{margin:0;color:#000000}.tall{height:800px}' +
        '#s{height:100px;overflow:auto;container-type:scroll-state;' +
        'scroll-snap-type:y proximity}' +
        '#a{position:relative;top:400px;scroll-snap-align:start;' +
        'container-type:scroll-state}' +
        '@container scroll-state(scrollable: bottom) { #m { color: #0000ff } }' +
        '@container scroll-state(snapped: y) { #n { color: #0000ff } }' +
        '</style><div id="s"><div style="height:10px"></div>' +
        '<div id="a"><p id="n">n</p></div><p id="m">m</p>' +
        '<div class="tall"></div></div>',
    );
    const el = view(node);
    const set = async (id: string, style: string): Promise<void> => {
      const at = findById(el.document, id)!;
      at.attribs.style = style;
      el.touchDocument([
        {
          type: 'attributes',
          target: at,
          attributeName: 'style',
          oldValue: null,
        },
      ]);
      await act();
      await act();
    };
    assert.strictEqual(colorOf(el, 'm'), BLUE, 'scrollable');
    assert.notStrictEqual(colorOf(el, 'n'), BLUE, 'too far to snap to');
    await set('a', 'top:auto');
    assert.strictEqual(colorOf(el, 'n'), BLUE, 'near, and snapped to');
    await set('s', 'scroll-snap-type:none');
    assert.notStrictEqual(colorOf(el, 'n'), BLUE, 'no snap container');
    await set('s', 'overflow:hidden');
    assert.notStrictEqual(colorOf(el, 'm'), BLUE, 'a script scrolls it alone');
  },
);

metric(
  'a header the viewport holds is stuck as the pane scrolls, and the root scrolled and scrollable',
  async () => {
    const pane = React.createRef<DrawnNode & { scrollTo(y: number): void }>();
    await renderX11(
      h(
        'box',
        { ref: pane, style: { width: 300, height: 200, overflow: 'scroll' } },
        h(Html, {
          source:
            '<html><head><style>html{container-type:scroll-state}body{margin:0}' +
            'p{margin:0;color:#000000}.tall{height:800px}' +
            'header{position:sticky;top:0;container-type:scroll-state}' +
            '@container scroll-state(stuck: top) { #title { color: #0000ff } }' +
            '@container scroll-state(scrollable: top) { #back { color: #0000ff } }' +
            '@container scroll-state(scrolled: bottom) { #down { color: #0000ff } }' +
            '</style></head><body><p id="back">back</p><p id="down">down</p>' +
            '<div style="height:40px"></div>' +
            '<header><p id="title">title</p></header><div class="tall"></div>' +
            '</body></html>',
          partial: false,
          'data-testname': 'doc',
        }),
      ),
      { width: 300, height: 200, ...(FONTS && { fonts: FONTS }) },
    );
    await act();
    const el = view(screen.getByTestName('doc') as DrawnNode);
    assert.notStrictEqual(colorOf(el, 'title'), BLUE, 'not stuck at first');
    assert.notStrictEqual(colorOf(el, 'back'), BLUE, 'nothing above');
    await act(async () => pane.current!.scrollTo(300));
    // the paint that follows the pane notes the scroll, and the restyle
    // it asks for comes after it
    await act();
    await act();
    assert.strictEqual(colorOf(el, 'title'), BLUE, 'stuck');
    assert.strictEqual(colorOf(el, 'back'), BLUE, 'something above');
    assert.strictEqual(colorOf(el, 'down'), BLUE, 'scrolled down');
  },
);

metric(
  'a header a scroll-state query hides is restyled in place as the wheel turns, and what reads a scroll state under display: none builds nothing',
  async () => {
    // chrome.dev/css-wrapped-2026: `scroll-state(scrolled: bottom)` gives its
    // header a `translate`, which each turn of the wheel's direction built
    // and laid out the document for; and a table of contents under a closed
    // `<aside>` read the same query, which no build styles, so its answer
    // was never noted again and every step of a scroll built the boxes
    const pane = React.createRef<DrawnNode & { scrollTo(y: number): void }>();
    await renderX11(
      h(
        'box',
        { ref: pane, style: { width: 300, height: 200, overflow: 'scroll' } },
        h(Html, {
          source:
            '<html><head><style>html{container-type:scroll-state}body{margin:0}' +
            'header{position:sticky;top:0;height:20px;background:#ccc}' +
            '@container scroll-state(scrolled: bottom) {' +
            ' header { translate: 0 -100% } .toc { color: #0000ff } }' +
            'aside{display:none}.tall{height:2000px}' +
            '</style></head><body><header id="head">h</header>' +
            '<aside><div class="toc" id="toc">toc</div></aside>' +
            '<div class="tall"></div></body></html>',
          partial: false,
          'data-testname': 'doc',
        }),
      ),
      { width: 300, height: 200, ...(FONTS && { fonts: FONTS }) },
    );
    await act();
    const el = view(screen.getByTestName('doc') as DrawnNode);
    const head = () => boxOf(el, 'head').y;
    // a page's read styles the element nothing draws, and notes its answer
    const toc = findById(el.document, 'toc')!;
    assert.notStrictEqual(el.computedStyle(toc)!.color, 'rgb(0, 0, 255)');
    const at = head();
    const scroll = async (y: number) => {
      await act(async () => pane.current!.scrollTo(y));
      await act();
      await act();
    };
    await scroll(100);
    assert.ok(head() < at + 100, 'hidden, scrolling down');
    // the boxes built, counted where a build is asked for
    const proto = ViewNode.prototype as unknown as {
      _invalidate(stale: number, ...rest: unknown[]): void;
    };
    const invalidate = proto._invalidate;
    let builds = 0;
    proto._invalidate = function (stale, ...rest) {
      if (stale >= 2) builds += 1;
      return invalidate.call(this, stale, ...rest);
    };
    try {
      const laid = boxLayoutsMade();
      for (let y = 120; y <= 400; y += 20) await scroll(y);
      assert.strictEqual(builds, 0, 'down: nothing built');
      const down = head() - 400;
      await scroll(380);
      assert.ok(head() - 380 > down, 'shown, scrolling up');
      await scroll(400);
      assert.strictEqual(head() - 400, down, 'hidden again');
      assert.strictEqual(builds, 0, 'the header turned in place both ways');
      assert.strictEqual(boxLayoutsMade() - laid, 0, 'and nothing laid out');
      // and what nothing draws reads the scroll as it is, asked again
      assert.strictEqual(el.computedStyle(toc)!.color, 'rgb(0, 0, 255)');
    } finally {
      proto._invalidate = invalidate;
    }
  },
);

test('a style query compares with its var()s substituted, holds nowhere where a feature is of no custom property, and takes unset as initial', () => {
  // CSS Conditional 5, 3.3: what a feature compares with is the
  // container's, `var()`s and all; a feature of what is no custom property
  // makes the whole query none, not one term of it unknown
  const custom = new Map([
    ['--a', '1'],
    ['--b', '1'],
  ]);
  const get = (name: string) => custom.get(name);
  const holds = (prelude: string) =>
    containerHolds(
      parseContainerPrelude(prelude)![0],
      null,
      get,
      () => null,
      null,
      (text) => substitute(text, get),
    );
  assert.strictEqual(holds('style(--a: var(--b))'), true);
  assert.strictEqual(holds('style(--a: var(--nope, 1))'), true);
  assert.strictEqual(holds('style(--a: var(--nope))'), false);
  assert.strictEqual(holds('style((--a: 1) or (unknown))'), false);
  assert.strictEqual(holds('style(not (unknown))'), false);
  assert.strictEqual(holds('style(--nope: unset)'), true);
  assert.strictEqual(holds('style(--a: unset)'), false);
});

test('a style range compares values of one type each, a registered length or colour compares as one, and what is no feature is unknown', () => {
  // CSS Conditional 5, 3.3: each side of a range a number or a dimension,
  // its math worked out, of one type — a zero with no unit a length — and
  // what a query holds that is no feature `<general-enclosed>`, unknown
  const custom = new Map([
    ['--x', '2'],
    ['--y', '3'],
    ['--reg', '10px'],
    ['--color', 'light-dark(white, black)'],
    ['--back', 'revert-rule'],
  ]);
  const get = (name: string) => custom.get(name);
  const length = (text: string) => {
    const px = parseLength(text, {
      em: 20,
      rem: 16,
      vw: 800,
      vh: 600,
      scale: 1,
    });
    return typeof px === 'number' ? px : null;
  };
  const registered = (name: string) =>
    name === '--reg'
      ? { syntax: '<length>', initial: '0px' }
      : name === '--color'
        ? { syntax: '<color>', initial: 'red' }
        : null;
  const color = (text: string) => {
    const picked = lightDark(text, 'light');
    return picked === null ? null : parseColor(picked);
  };
  const holds = (prelude: string) =>
    containerHolds(
      parseContainerPrelude(prelude)![0],
      null,
      get,
      length,
      null,
      (text) => substitute(text, get),
      registered,
      color,
    );
  for (const [query, want] of [
    ['style(5 >= calc(3 + 1))', true],
    ['style(1px <= 1em)', true],
    ['style(1em > 21px)', false],
    ['style(0 = 0px)', true],
    ['style(0 = 0deg)', false],
    ['style(3turn > 3deg)', true],
    ['style(3s > 3ms)', true],
    ['style(3dppx > 96dpi)', true],
    ['style(1px < 2 < 3px)', false],
    ['style(calc(var(--x) + 1) >= var(--y))', true],
    ['style(0px <= env(safe-area-inset-top))', true],
    ['style(--x: 2 !important)', true],
    ['style(--nope: var(--unknown))', true],
    ['style(--back: revert-rule)', false],
    ['style(--reg: 0.5em)', true],
    ['style(--reg: initial)', false],
    ['style(--color: white)', true],
    ['style(--color: black)', false],
  ] as const) {
    assert.strictEqual(holds(query), want, query);
  }
  // known either way, a test or its negation holds; unknown, neither does
  const either = (feature: string) =>
    holds(`(style(${feature})) or (not (style(${feature})))`);
  assert.strictEqual(either('--x: 2'), true);
  assert.strictEqual(either('10px < 10em < 10'), true);
  for (const unknown of [
    '--x: 2;',
    'style(--x: 2)',
    '10px < 10em > 10',
    ' < 10em',
    '10px < 10em !',
  ]) {
    assert.strictEqual(either(unknown), false, unknown);
  }
});

test('a style query takes inherit as what its container inherits, and unset as inherit where the property inherits', () => {
  // CSS Conditional 5, 3.3: the value is computed for the container, so
  // `inherit` is its parent's value — nothing set on either is the
  // guaranteed-invalid value both have — and `unset` is `inherit` for a
  // property that inherits and `initial` for one registered not to
  const own = new Map([
    ['--same', 'a'],
    ['--other', 'b'],
    ['--reg', '5px'],
  ]);
  const parent = new Map([
    ['--same', 'a'],
    ['--other', 'c'],
    ['--theirs', 'd'],
    ['--reg', '5px'],
  ]);
  const holds = (prelude: string) =>
    containerHolds(
      parseContainerPrelude(prelude)![0],
      null,
      (name) => own.get(name),
      () => null,
      null,
      undefined,
      (name) =>
        name === '--reg'
          ? { syntax: '*', initial: '0px', inherits: false }
          : null,
      undefined,
      (name) => parent.get(name),
    );
  for (const [query, want] of [
    ['style(--same: inherit)', true],
    ['style(--other: inherit)', false],
    ['style(--theirs: inherit)', false],
    ['style(--nope: inherit)', true],
    ['style(--same: unset)', true],
    ['style(--other: unset)', false],
    ['style(--nope: unset)', true],
    ['style(--reg: inherit)', true],
    ['style(--reg: unset)', false],
    ['style(--reg: initial)', false],
  ] as const) {
    assert.strictEqual(holds(query), want, query);
  }
});

test('an @container prelude is a name, a condition, or both, and a list of them', () => {
  assert.deepStrictEqual(parseContainerPrelude('(min-width: 400px)'), [
    { name: null, condition: '(min-width: 400px)', axes: 4 },
  ]);
  assert.deepStrictEqual(parseContainerPrelude('card (height > 2em)'), [
    { name: 'card', condition: '(height > 2em)', axes: 8 },
  ]);
  assert.deepStrictEqual(
    parseContainerPrelude('style(--x: 1), side (orientation: portrait)'),
    [
      { name: null, condition: 'style(--x: 1)', axes: 0 },
      { name: 'side', condition: '(orientation: portrait)', axes: 12 },
    ],
  );
  assert.deepStrictEqual(parseContainerPrelude('card'), [
    { name: 'card', condition: '', axes: 0 },
  ]);
  // a dashed identifier is a name too
  assert.deepStrictEqual(parseContainerPrelude('--root style(--foo: 1)'), [
    { name: '--root', condition: 'style(--foo: 1)', axes: 0 },
  ]);
  // `not` is no name, and a feature nothing knows, or a function, is a
  // `<general-enclosed>`: valid, and unknown (CSS Conditional 5, 3.1)
  assert.strictEqual(parseContainerPrelude('not (width < 1px)')![0].name, null);
  assert.deepStrictEqual(parseContainerPrelude('(colour: red)'), [
    { name: null, condition: '(colour: red)', axes: 0, unknown: true },
  ]);
  assert.deepStrictEqual(parseContainerPrelude('foo(bar), (width > 0px)'), [
    { name: null, condition: 'foo(bar)', axes: 0, unknown: true },
    { name: null, condition: '(width > 0px)', axes: 4 },
  ]);
  assert.strictEqual(parseContainerPrelude('none (width > 1px)'), null);
  assert.strictEqual(parseContainerPrelude('(a) and (b) or (c)'), null);
  // a word that is no name, or one with nothing to say of it, is none
  assert.strictEqual(parseContainerPrelude('name screen'), null);
  assert.strictEqual(parseContainerPrelude('foo foo not (width)'), null);
  assert.strictEqual(parseContainerPrelude('(width),'), null);
  // and a name may be escaped
  assert.deepStrictEqual(parseContainerPrelude('\\!-name (width > 1px)'), [
    { name: '\\!-name', condition: '(width > 1px)', axes: 4 },
  ]);
  // and a rule under one is the rule with its queries, nested or not
  const sheet = parseStylesheet(
    '@container card (width > 1px) { p { color: red } ' +
      '@container (height > 1px) { b { color: red } } } ' +
      '.x { @container (width > 1px) { color: red } } ' +
      '@container bogus 1 { i { color: red } }',
  );
  assert.strictEqual(sheet.containers, true);
  assert.deepStrictEqual(
    sheet.rules.map((r) => [r.selector, r.containers?.length ?? 0]),
    [
      ['p', 1],
      ['b', 2],
      ['.x', 1],
    ],
  );
});

test('a query with a <general-enclosed> in it selects no container, and the next of a list may', async () => {
  // CSS Conditional 5, 3.1, as Chrome has it: such a query is valid and
  // holds nowhere, even where an `or` would make it true, and it drops no
  // rule a query after it in the list holds for (WPT's
  // comma-separated-skip-invalid and container-selection-unknown-features)
  const { node } = await render(
    '<style>#c { container: --c / inline-size; width: 300px }' +
      '#a, #b { color: #008000 }' +
      '@container foo(bar), not (unknown: feature), --c (width > 200px) {' +
      ' #a { color: #0000ff } }' +
      '@container (width > 0px) or foo(bar) { #b { color: #ff0000 } }' +
      '</style><div id="c"><p id="a">a</p><p id="b">b</p></div>',
  );
  const el = view(node);
  const color = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.color;
  assert.strictEqual(color('a'), 'rgb(0, 0, 255)', 'the third of the list');
  assert.strictEqual(color('b'), 'rgb(0, 128, 0)', 'no container');
});

test(
  "an @container's CSSOM is the cascade's reading: a prelude it refuses is no rule, and each condition is written as CSSOM has it",
  { skip: !SCRIPTS_CONTAINED },
  async () => {
    // CSS Conditional 5, 3.3 (WPT's at-container-parsing,
    // at-container-serialization and container-rule-cssom)
    await preloadHtmlScripts();
    const page = await scriptedPage(
      `<style id="s"></style>
    <script>
      var sheet = document.getElementById('s').sheet;
      function rule(text) {
        while (sheet.cssRules.length) sheet.deleteRule(0);
        try { sheet.insertRule(text); } catch (e) { return null; }
        return sheet.cssRules[0] || null;
      }
      var out = [];
      out.push(rule('@container name screen {}') === null);
      out.push(rule('@container (width), {}') === null);
      var named = rule('@container Name {}');
      out.push(named.containerName, named.containerQuery);
      var list = rule('@container (width),(height) ,--foo ,--bar {}');
      out.push(list.conditionText, list.containerName, list.conditions.length);
      out.push(rule('@container NAMe   (inline-sizE  < 1300px ) {}').conditionText);
      out.push(rule('@container (100px>WIDTH>10px) {}').conditionText);
      out.push(rule('@container scroll-STate(  ( stuck: BOTTOM) OR ( STUCK: inline-START  )) {}').conditionText);
      out.push(rule('@container scroll-state(        stuck:top) {}').conditionText);
      var one = rule('@container card (width=100px) {}');
      out.push(JSON.stringify(one.conditions), one.conditions === one.conditions);
      out.push(Object.keys(Object.getPrototypeOf(one)).indexOf('containerName') >= 0);
      console.log('out ' + JSON.stringify(out));
    </script>`,
    );
    const out = JSON.parse(await page.until('out'));
    page.result.unmount();
    assert.deepStrictEqual(out, [
      true,
      true,
      'Name',
      '',
      '(width), (height), --foo, --bar',
      '',
      4,
      'NAMe (inline-size < 1300px)',
      '(100px > width > 10px)',
      // a scroll-state() query's keywords in lower case and its spaces
      // collapsed (WPT's at-container-*-serialization)
      'scroll-state((stuck: bottom) or (stuck: inline-start))',
      'scroll-state(stuck: top)',
      '[{"name":"card","query":"(width = 100px)"}]',
      true,
      true,
    ]);
  },
);

test('a container of no box is still one, its size features unknown; and a dashed name names one', async () => {
  // CSS Conditional 5, 3.1: `display: contents` leaves the element a
  // container whose size is unknown, so a style feature beside a size one
  // in an `or` answers for it; and `container-name: --root` is a name
  const { node } = await render(
    '<style>#c { container-type: inline-size; display: contents; --foo: bar }' +
      '@container (width >= 0px) or style(--foo: bar) { #t { color: #008000 } }' +
      '@container (width >= 0px) and style(--foo: bar) { #u { color: #ff0000 } }' +
      '#n { container-name: --n }' +
      '@container --n style(--nope: unset) { #r { color: #008000 } }</style>' +
      '<div id="c"><p id="t">t</p><p id="u">u</p></div>' +
      '<div id="n"><p id="r">r</p></div>',
  );
  const el = view(node);
  const color = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.color;
  assert.strictEqual(color('t'), 'rgb(0, 128, 0)', 'unknown or true');
  assert.notStrictEqual(color('u'), 'rgb(255, 0, 0)', 'unknown and true');
  assert.strictEqual(color('r'), 'rgb(0, 128, 0)', 'by its dashed name');
});

test('a style query compares a registered colour by what it computes to, however it was written', async () => {
  // CSS Conditional 5, 3.3: a registered property's value is its computed
  // value. A name and a hex were kept as they were read and a function as
  // the hex it came to, so `white` was no `#fff` and no
  // `contrast-color(#000)` (contrast-color-style-query.html)
  const { node } = await render(
    '<style>@property --c { syntax: "<color>"; initial-value: red; inherits: true }' +
      '@property --free { syntax: "*"; inherits: true }' +
      '#a { --c: contrast-color(#000) } #b { --c: #fff } #c { --c: WHITE }' +
      '#d { --c: rgb(255 255 255 / 50%) } #e { --free: #fff }' +
      '@container style(--c: white) { .t { color: #008000 } }' +
      '@container style(--c: rgba(255, 255, 255, 0.5)) { .u { color: #008000 } }' +
      '@container style(--free: white) { .v { color: #008000 } }' +
      '@container style(--free: #fff) { .w { color: #008000 } }</style>' +
      ['a', 'b', 'c', 'd', 'e']
        .map(
          (id) =>
            `<div id="${id}"><p id="${id}t" class="t">t</p>` +
            `<p id="${id}u" class="u">u</p><p id="${id}v" class="v">v</p>` +
            `<p id="${id}w" class="w">w</p></div>`,
        )
        .join(''),
  );
  const el = view(node);
  const green = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.color === 'rgb(0, 128, 0)';
  // white, whichever way it was said
  assert.deepStrictEqual(['at', 'bt', 'ct', 'dt'].map(green), [
    true,
    true,
    true,
    false,
  ]);
  // and its alpha is part of it
  assert.deepStrictEqual(['au', 'du'].map(green), [false, true]);
  // a property registered as anything is compared as it was written
  assert.deepStrictEqual(['ev', 'ew'].map(green), [false, true]);
});

test("a style query's inherit is the value the container has from its parent", async () => {
  // custom-property-style-queries.html's defaulting: `--inherit` is set on
  // the container and its parent alike, `--inherit-no` to another value on
  // the container, and `--unset-no` on the container alone
  const { node } = await render(
    '<style>#d { --inherit: baz; --inherit-no: baz }' +
      '#dc { --inherit-no: bar; --unset-no: baz }' +
      '@container style(--inherit: inherit) { #inherit { color: #008000 } }' +
      '@container not style(--inherit-no: inherit) { #inherit-no { color: #008000 } }' +
      '@container style(--unset: unset) { #unset { color: #008000 } }' +
      '@container not style(--unset-no: unset) { #unset-no { color: #008000 } }' +
      '</style><div id="d"><div id="dc"><p id="inherit">i</p>' +
      '<p id="inherit-no">n</p><p id="unset">u</p><p id="unset-no">v</p>' +
      '</div></div>',
  );
  const el = view(node);
  const color = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.color;
  for (const id of ['inherit', 'inherit-no', 'unset', 'unset-no']) {
    assert.strictEqual(color(id), 'rgb(0, 128, 0)', id);
  }
});

test("a ::before's style is its rules' whether or not they give it a content, as getComputedStyle reads it", async () => {
  // pseudo-elements-005.html: a `::before` matched against its element's
  // `style()`, and one the rules style with no `content`, which a browser
  // computes all the same
  const { node } = await render(
    '<style>#c1 { --theme: green }' +
      '@container style(--theme: green) { #c1::before { content: ""; ' +
      'color: #008000; display: block; height: 100px } }' +
      '#c2 { --theme: red } #c2::before { color: #ff0000; --mine: 1 }' +
      '@container style(--theme: green) { #c2::before { content: ""; color: #008000 } }' +
      '</style><div id="c1"></div><div id="c2"></div><div id="c3"></div>',
  );
  const el = view(node);
  const before = (id: string) =>
    el.computedStyle(findById(el.document, id)!, 'before');
  assert.strictEqual(before('c1')?.color, 'rgb(0, 128, 0)');
  assert.strictEqual(before('c1')?.height, '100px');
  assert.strictEqual(before('c2')?.color, 'rgb(255, 0, 0)');
  const c2 = findById(el.document, 'c2')!;
  assert.strictEqual(el.customProperty(c2, '--mine', 'before'), '1');
  assert.strictEqual(el.customProperty(c2, '--theme', 'before'), 'red');
  // one no rule reaches is its element's, inherited
  assert.strictEqual(
    before('c3')?.color,
    el.computedStyle(findById(el.document, 'c3')!)?.color,
  );
  // and it makes no box: the one `::before` is `#c1`'s
  const tree = treeOf(el) as unknown as { root: Pseudo };
  assert.deepStrictEqual(pseudoColors(tree.root), ['#008000']);
});

metric(
  "a rule under @container holds where its query holds of the nearest container's content box",
  async () => {
    const { node } = await render(
      '<style>body { margin: 0; font: 16px/20px sans-serif }' +
        '.c { container-type: inline-size; width: 300px }' +
        '@container (min-width: 1px) { .q { color: #0000ff } }' +
        '@container (width > 299px) { .w { color: #0000ff } }' +
        '@container (width > 300px) { .w2 { color: #0000ff } }' +
        // a query's em is its container's
        '@container (min-width: 18em) { .em { color: #0000ff } }' +
        '.big { font-size: 32px }' +
        // a container is not its own, but its ::before's
        '@container (min-width: 1px) { .self { color: #0000ff } }' +
        '@container (min-width: 1px) { .pse::before { content: "x"; color: #0000ff } }' +
        // by name, past a nearer container of another
        '.named { container: named / inline-size; width: 200px }' +
        '@container named (min-width: 1px) { .nm { color: #0000ff } }' +
        // a height is a `size` container's to answer, and an inline-size
        // one does not
        '@container (height > 1px) { .h { color: #0000ff } }' +
        '@container (orientation: landscape) { .o { color: #0000ff } }' +
        '@container not (width < 100px) { .not { color: #0000ff } }' +
        '@container (width >= 300px) and (width <= 300px) { .and { color: #0000ff } }' +
        '@container (100px < width < 400px) { .rng { color: #0000ff } }' +
        // any element is a style container
        '@container style(--v: 1) { .st { color: #0000ff } }' +
        // an inline box is no size container, and no container is unknown
        '.inlc { display: inline; container-type: inline-size }' +
        // the content box: a 300px border box less 100px of padding
        '.pad { container-type: inline-size; width: 300px; padding: 0 50px; box-sizing: border-box }' +
        '@container (width = 200px) { .cb { color: #0000ff } }' +
        '</style>' +
        '<div class="c"><p class="q" id="q">q</p><p class="w" id="w">w</p>' +
        '<p class="w2" id="w2">w2</p><p class="em" id="em1">em1</p>' +
        '<div class="big"><p class="em" id="em2">em2</p></div></div>' +
        '<div class="c big"><p class="em" id="em3">em3</p></div>' +
        '<div class="c self" id="self">self</div>' +
        '<div class="c pse" id="pse">p</div>' +
        '<div class="named"><div class="c"><p class="nm" id="nm">nm</p></div></div>' +
        '<div class="c"><p class="h" id="h">h</p><p class="o" id="o">o</p>' +
        '<p class="not" id="not">not</p><p class="and" id="and">and</p>' +
        '<p class="rng" id="rng">rng</p></div>' +
        '<div style="--v: 1"><p class="st" id="st">st</p></div>' +
        '<span class="inlc"><span class="q" id="inl">inl</span></span>' +
        '<p class="q" id="noc">noc</p>' +
        '<div class="pad"><p class="cb" id="cb">cb</p></div>',
      600,
    );
    const el = view(node);
    const blue = [
      'q',
      'w',
      'w2',
      'em1',
      'em2',
      'em3',
      'self',
      'nm',
      'h',
      'o',
      'not',
      'and',
      'rng',
      'st',
      'inl',
      'noc',
      'cb',
    ].filter((id) => colorOf(el, id) === BLUE);
    assert.deepStrictEqual(blue, [
      'q',
      'w',
      'em1',
      'em2',
      'nm',
      'not',
      'and',
      'rng',
      'st',
      'cb',
    ]);
    const before = (treeOf(el) as { root: unknown }).root as unknown as Pseudo;
    assert.deepStrictEqual(pseudoColors(before), [BLUE]);
  },
);

type Pseudo = { pseudo?: string; style: { color: string }; children: Pseudo[] };

function pseudoColors(box: Pseudo): string[] {
  const out: string[] = [];
  const walk = (b: Pseudo): void => {
    if (b.pseudo === 'before') out.push(b.style.color);
    for (const child of b.children ?? []) walk(child);
  };
  walk(box);
  return out;
}

metric(
  'a size container is a formatting context of its own, sized without its content in its axes, and holds no positioned box',
  async () => {
    const { node } = await render(
      '<style>body { margin: 0; font: 16px/20px sans-serif }' +
        '.c { container-type: inline-size; width: 300px }' +
        '#abs { position: absolute; top: 0; left: 0; width: 10px; height: 10px }' +
        '#flt { float: left; width: 20px; height: 50px }' +
        '#mc { margin-top: 30px; height: 10px }' +
        '.shrink { display: inline-block; container-type: inline-size }' +
        '.shrink2 { float: left; container-type: size }' +
        '</style>' +
        '<div class="c" id="abs-host" style="margin-top: 100px"><div id="abs"></div></div>' +
        '<div class="c" id="float-host"><div id="flt"></div></div>' +
        '<div class="c" id="mc-host"><div id="mc"></div></div>' +
        '<div class="shrink" id="shr"><span>content here</span></div>' +
        '<div class="shrink2" id="shr2"><span>content here</span></div>',
      600,
    );
    const el = view(node);
    const rect = (id: string) => {
      const r = el.elementRect(findById(el.document, id)!)!;
      return [r.x, r.y, r.width, r.height];
    };
    // placed against the document, not the container
    assert.deepStrictEqual(rect('abs'), [0, 0, 10, 10]);
    // the float inside, and the margin not through the edge
    assert.deepStrictEqual(rect('float-host'), [0, 100, 300, 50]);
    assert.deepStrictEqual(rect('mc-host'), [0, 150, 300, 40]);
    assert.deepStrictEqual(rect('mc'), [0, 180, 300, 10]);
    // no content in an axis it answers for
    assert.strictEqual(rect('shr')[2], 0);
    assert.deepStrictEqual(rect('shr2').slice(2), [0, 0]);
  },
);

metric(
  "a container unit is a hundredth of the nearest container's content box in its axis, or the viewport's",
  async () => {
    const { node } = await render(
      '<style>body { margin: 0 }' +
        '.c { container-type: inline-size; width: 300px }' +
        '.s { container-type: size; width: 200px; height: 100px }' +
        '.u { width: 50cqw; height: 10cqi }' +
        // a block axis no inline-size container has: the next one out's
        '.b { width: 10px; height: 50cqh }' +
        '.m { width: 10cqmax; height: 10cqmin }' +
        '</style>' +
        '<div class="c"><div class="u" id="u"></div></div>' +
        '<div class="s"><div class="c"><div class="b" id="b"></div>' +
        '<div class="m" id="m"></div></div></div>' +
        '<div class="b" id="vb"></div>',
      400,
    );
    const el = view(node);
    const size = (id: string) => {
      const r = el.elementRect(findById(el.document, id)!)!;
      return [r.width, r.height];
    };
    assert.deepStrictEqual(size('u'), [150, 30]);
    assert.deepStrictEqual(size('b'), [10, 50]);
    // the inline axis the nearer container's, the block axis the outer's
    assert.deepStrictEqual(size('m'), [30, 10]);
    // and with no container, the viewport's: 600px tall
    assert.deepStrictEqual(size('vb'), [10, 300]);
  },
);

metric(
  'a container sized by another container’s query answers for the size that gave it, however deep',
  async () => {
    const { node } = await render(
      '<style>body { margin: 0 }' +
        '.c { container-type: inline-size }' +
        '#outer { width: 600px }' +
        '#mid { width: 100px } #inner { width: 100px }' +
        '@container (min-width: 500px) { #mid { width: 450px } }' +
        '@container (min-width: 400px) { #inner { width: 350px } }' +
        '@container (min-width: 300px) { #leaf { color: #0000ff } }' +
        '</style>' +
        '<div class="c" id="outer"><div class="c" id="mid">' +
        '<div class="c" id="inner"><p id="leaf">leaf</p></div></div></div>',
      700,
    );
    const el = view(node);
    assert.strictEqual(colorOf(el, 'leaf'), BLUE);
    assert.strictEqual(
      el.elementRect(findById(el.document, 'inner')!)!.width,
      350,
    );
  },
);

test('a chain of containers each sized by the query on the one around it answers to its bottom, past four levels', async () => {
  // WPT's deep-nested-inline-size-containers: each a pixel narrower than
  // the one around it, which a layout learns a level a pass; four passes
  // left the fifth container as wide as the fourth
  const levels = 20;
  let rules = '';
  let markup = '';
  for (let width = 200; width > 200 - levels; width -= 1) {
    rules += `@container (width = ${width}px) { .c { max-width: ${width - 1}px } }`;
    markup += `<div class="c" id="c${200 - width}">`;
  }
  const { node } = await render(
    '<style>body { margin: 0 } .c { container-type: inline-size }' +
      `#c0 { width: 200px }${rules}</style>` +
      markup +
      '</div>'.repeat(levels),
    400,
  );
  const el = view(node);
  const widths = Array.from(
    { length: levels },
    (_, i) => el.elementRect(findById(el.document, `c${i}`)!)!.width,
  );
  assert.deepStrictEqual(
    widths,
    Array.from({ length: levels }, (_, i) => 200 - i),
  );
});

test('a query that answers again for what it answered for before stops at four passes, as a cycle does', async () => {
  // `.x` is tall enough to make its container scroll, which answers the
  // query that makes it short, which answers it the other way: each pass
  // answers for `.x` again, which is no chain going down the tree
  const proto = ViewNode.prototype as unknown as {
    _containersMoved(tree: unknown): Set<unknown> | null;
  };
  const real = proto._containersMoved;
  const answered: number[] = [];
  proto._containersMoved = function (tree) {
    const out = real.call(this, tree);
    answered.push(out ? out.size : 0);
    return out;
  };
  try {
    await render(
      '<style>body { margin: 0 }' +
        '.c { container-type: scroll-state; overflow-y: auto; height: 100px }' +
        '.x { height: 300px }' +
        '@container scroll-state(scrollable: y) { .x { height: 50px } }' +
        '</style><div class="c"><div class="x"></div></div>',
      400,
    );
  } finally {
    proto._containersMoved = real;
  }
  // it goes on moving, and is asked four times and once more, to find it
  // went nowhere down the tree, where a cap alone would ask 260 times
  assert.deepStrictEqual(answered.slice(0, 4), [1, 1, 1, 1]);
  assert.ok(answered.length <= 5, `asked ${answered.length} times`);
});

test(
  "a container in a vertical flow is queried by the page's height, its inline size",
  { skip: !SCRIPTS_CONTAINED },
  async () => {
    // WPT's inline-size-containment-vertical-rl: in `vertical-rl` a
    // container's inline size is its height on the page, which the frame lays
    // out as its width, and a query's `height` read the frame's height
    const page = await scriptedPage(
      '<style>body { margin: 0 } #v { writing-mode: vertical-rl }' +
        '#keg { container-type: inline-size }' +
        '@container (max-height: 200px) { #t { width: 40px } }' +
        '@container (min-height: 400px) { #t { width: 2px } }</style>' +
        '<div id="v"><div id="keg"><div id="t"><div style="width: 5px"></div>' +
        '</div></div></div><script>' +
        'var v = document.getElementById("v"), keg = document.getElementById("keg");' +
        'var out = [100, 300, 500].map(function (h) {' +
        ' v.style.height = h + "px"; return keg.offsetWidth; });' +
        'console.log("out " + out.join(" "));</script>',
    );
    assert.strictEqual(await page.until('out'), '40 5 2');
  },
);

metric(
  'two elements alike in every way take what their own containers answer, and their own units',
  async () => {
    // two cells of one grid, alike in every attribute, which the grid
    // makes one narrow and one wide: everything in them shares a key, and
    // the first one styled is the one whose query fails
    const cell =
      '<div class="cell"><div class="card"><p class="title">t</p>' +
      '<div class="bar"></div></div></div>';
    const { node } = await render(
      '<style>body { margin: 0 }' +
        '.grid { display: grid; grid-template-columns: 200px 400px }' +
        '.card { container-type: inline-size }' +
        '@container (min-width: 300px) { .title { color: #0000ff } }' +
        '.bar { width: 50cqw; height: 1px }' +
        '</style>' +
        `<div class="grid">${cell}${cell}</div>`,
      700,
    );
    const el = view(node);
    const all = (cls: string): HtmlViewNode['document'][] => {
      const out: unknown[] = [];
      const walk = (n: {
        attribs?: Record<string, string>;
        children?: unknown[];
      }): void => {
        if (n.attribs?.class === cls) out.push(n);
        for (const c of n.children ?? []) walk(c as typeof n);
      };
      walk(el.document as never);
      return out as never;
    };
    const styles = (
      el as unknown as {
        _tree: { styles: Map<unknown, { style: { color: string } }> };
      }
    )._tree.styles;
    assert.deepStrictEqual(
      all('title').map((t) => styles.get(t)!.style.color === BLUE),
      [false, true],
    );
    assert.deepStrictEqual(
      all('bar').map((b) => el.elementRect(b as never)!.width),
      [100, 200],
    );
  },
);

metric(
  'a resize that moves a container across its query restyles what it answers for',
  async () => {
    const doc = (width: number) =>
      h(
        'box',
        { style: { width, flexDirection: 'column' } },
        h(Html, {
          source:
            '<style>body { margin: 0 }' +
            '.c { container-type: inline-size; width: 50% }' +
            '@container (min-width: 300px) { p { color: #0000ff } }' +
            '.u { width: 10cqw; height: 1px }' +
            '</style><div class="c"><p id="p">p</p><div class="u" id="u"></div></div>',
          partial: false,
          'data-testname': 'doc',
        }),
      );
    const result = await renderX11(doc(400), {
      width: 900,
      height: 300,
      fonts: FONTS!,
    });
    const el = () => view(screen.getByTestName('doc') as DrawnNode);
    const unit = () => el().elementRect(findById(el().document, 'u')!)!.width;
    await act();
    assert.notStrictEqual(colorOf(el(), 'p'), BLUE);
    assert.strictEqual(unit(), 20);
    await act(() => result.rerender(doc(800)));
    await act();
    assert.strictEqual(colorOf(el(), 'p'), BLUE);
    assert.strictEqual(unit(), 40);
    await act(() => result.rerender(doc(400)));
    await act();
    assert.notStrictEqual(colorOf(el(), 'p'), BLUE);
    assert.strictEqual(unit(), 20);
  },
);

metric(
  "at a display scale of 2 a query's lengths are CSS pixels, as the container's box is",
  async () => {
    const { node } = await render2x(
      '<style>body { margin: 0 }' +
        '.c { container-type: inline-size; width: 200px }' +
        '@container (width > 199px) { .a { color: #0000ff } }' +
        '@container (width > 200px) { .b { color: #0000ff } }' +
        '@container (min-width: 12.5em) { .e { color: #0000ff } }' +
        '.u { width: 50cqw; height: 1px }' +
        '</style><div class="c" style="font-size: 16px"><p class="a" id="a">a</p>' +
        '<p class="b" id="b">b</p><p class="e" id="e">e</p>' +
        '<div class="u" id="u"></div></div>',
    );
    const el = view(node);
    assert.strictEqual(colorOf(el, 'a'), BLUE);
    assert.notStrictEqual(colorOf(el, 'b'), BLUE);
    assert.strictEqual(colorOf(el, 'e'), BLUE);
    // logical, as `elementRect` answers
    assert.strictEqual(el.elementRect(findById(el.document, 'u')!)!.width, 100);
  },
);

metric(
  "a query's container units are its container's: a hundredth of the nearest size container above it",
  async () => {
    // container-units-in-at-container.html, and the registered length of
    // custom-property-style-queries.html: a query's lengths are its
    // container's, and no container is the container of its own lengths,
    // so `50cqi` is half of #registered's 200px and not of #rc's 100px
    const { node } = await render(
      '<style>body { margin: 0 }' +
        '.ancestor { container-type: size; width: 64px; height: 160px }' +
        '.parent { container-type: inline-size; width: 32px; height: 77px }' +
        '.container { container-type: size; width: 16px; height: 16px }' +
        '@container ((width = 16px) and (width = 50cqw)) { #child { --cqw: 1 } }' +
        '@container ((width = 16px) and (width = 10cqh)) { #child { --cqh: 1 } }' +
        '@container ((width = 16px) and (width = 50cqmin)) { #child { --cqmin: 1 } }' +
        '@property --len { syntax: "<length>"; inherits: false; initial-value: 10px }' +
        '#registered { container-type: inline-size; width: 200px }' +
        '#rc { width: 100px; --len: 100px }' +
        '@container style(--len: 50cqi) { #rt { color: #0000ff } }' +
        '</style><div class="ancestor"><div class="parent"><div class="container">' +
        '<p id="child">c</p></div></div></div>' +
        '<div id="registered"><div id="rc"><p id="rt">r</p></div></div>',
      600,
    );
    const el = view(node);
    const child = findById(el.document, 'child')!;
    for (const name of ['--cqw', '--cqh', '--cqmin']) {
      assert.strictEqual(el.customProperty(child, name), '1', name);
    }
    assert.strictEqual(colorOf(el, 'rt'), BLUE);
  },
);

metric(
  "a layout that moves the container a query's unit reads restyles what the query answers for",
  async () => {
    // the query asks #i, which keeps its width: only #o, whose width its
    // `cqw` is a hundredth of, moves
    const { node } = await render(
      '<style>body { margin: 0 }' +
        '#o { container-type: inline-size; width: 200px } #o.wide { width: 400px }' +
        '#i { container-type: inline-size; width: 100px }' +
        '@container (width < 40cqw) { #p { color: #0000ff } }' +
        '</style><div id="o"><div id="i"><p id="p">p</p></div></div>',
      600,
    );
    const el = view(node);
    const color = () => el.computedStyle(findById(el.document, 'p')!)?.color;
    assert.notStrictEqual(color(), 'rgb(0, 0, 255)', '100px < 80px');
    const o = findById(el.document, 'o')!;
    o.attribs.class = 'wide';
    el.touchDocument([
      { type: 'attributes', target: o, attributeName: 'class', oldValue: null },
    ]);
    assert.strictEqual(color(), 'rgb(0, 0, 255)', '100px < 160px');
  },
);

test('a style() comparison in rem or rlh follows a root font size in vw across a resize', async () => {
  // style-query-registered-custom-rem-change.html at a resize: the root's
  // `font-size: 2vw` is taken in place at a new width, and the container
  // and the elements around it, whose styles stay, kept the answer it had
  const { el, resize } = await renderScrolled(
    '<!doctype html><style>html { font-size: 2vw; line-height: 2 }' +
      'body { margin: 0; font-size: 16px }' +
      '@property --len { syntax: "<length>"; inherits: false; initial-value: 0px }' +
      '#c { --len: 80px } #q, #r { color: #ff0000 }' +
      '@container style(--len: 10rem) { #q { color: #008000 } }' +
      '@container style(--len: 5rlh) { #r { color: #008000 } }' +
      '</style><div><div id="c"><p id="q">q</p><p id="r">r</p></div></div>',
    300,
    400,
  );
  const color = (id: string) =>
    el.computedStyle(findById(el.document, id)!)?.color;
  const GREEN = 'rgb(0, 128, 0)';
  const RED = 'rgb(255, 0, 0)';
  assert.deepStrictEqual([color('q'), color('r')], [GREEN, GREEN], 'of 8px');
  await resize(300, 800);
  assert.deepStrictEqual([color('q'), color('r')], [RED, RED], 'of 16px');
  await resize(300, 400);
  assert.deepStrictEqual([color('q'), color('r')], [GREEN, GREEN]);
});

test('a query answered otherwise after a layout builds what it styles, and keeps the rest', async () => {
  const { result, node } = await render(
    '<style>body{margin:0} .c{container-type:inline-size}' +
      '@container (min-width: 200px) { .q { color: #00aa00 } .q::before { content: "*" } .r { display: flex } }' +
      '</style><body><div id="far">far</div><div id="w" style="width:100px">' +
      '<div class="c"><p class="q" id="q">q</p><p class="r" id="r">r</p>' +
      '<p id="s">s</p></div></div><div id="last">last</div></body>',
    400,
  );
  const el = view(node);
  await act();
  const box = (id: string) =>
    (el as unknown as { _firstBoxesOf(t: unknown): Map<unknown, unknown> })
      ._firstBoxesOf(treeOf(el))
      .get(findById(el.document, id));
  const far = box('far');
  const wide = box('s');
  const w = findById(el.document, 'w')!;
  const was = w.attribs.style;
  w.attribs.style = 'width:300px';
  el.touchDocument([
    { type: 'attributes', target: w, attributeName: 'style', oldValue: was },
  ]);
  await act();
  await act();
  assert.ok(box('far') === far, 'what is around the container was built');
  assert.strictEqual(
    el.computedStyle(findById(el.document, 'q')!)?.color,
    'rgb(0, 170, 0)',
  );
  assert.strictEqual(
    el.computedStyle(findById(el.document, 'r')!)?.display,
    'flex',
  );
  // a pseudo-element the query gives, which its element's style says nothing of
  assert.ok(
    (box('q') as { children: { pseudo?: string }[] }).children.some(
      (c) => c.pseudo === 'before',
    ),
    'the query’s ::before was not built',
  );
  assert.ok(wide, 'the test reads a box');
  result.unmount();
});

test('an element that is a container reads what is above it, and its pseudo-element reads the element', async () => {
  const { node } = await render(
    '<style>body{margin:0}.o{width:300px;container-type:inline-size}' +
      '#t{width:100px;container-type:inline-size;color:#000000}' +
      '@container (min-width: 150px) { #t { color: #0000ff } #t::after { content: "x" } }' +
      '</style><body><div class="o"><div id="t">t</div></div></body>',
    400,
  );
  const el = view(node);
  await act();
  // one query, read twice over: of the 300px above `#t`, which holds, and of
  // `#t`'s own 100px, which does not
  assert.strictEqual(colorOf(el, 't'), BLUE);
  assert.ok(
    !(boxOf(el, 't') as unknown as { children: { pseudo?: string }[] }).children
      .map((c) => c.pseudo)
      .includes('after'),
    'the ::after read the container above its element',
  );
});

metric(
  'a container unit in an element and in its pseudo-element are of different containers',
  async () => {
    const { node } = await render(
      '<style>body{margin:0}.o{width:300px;container-type:inline-size}' +
        '#t{width:50cqw;container-type:inline-size}' +
        '#t::before{content:"";display:block;width:50cqw;height:1px}' +
        '</style><body><div class="o"><div id="t">t</div></div></body>',
      400,
    );
    const el = view(node);
    await act();
    const box = boxOf(el, 't') as unknown as {
      width: number;
      children: { pseudo?: string; width: number }[];
    };
    assert.strictEqual(box.width, 150);
    assert.strictEqual(
      box.children.find((c) => c.pseudo === 'before')?.width,
      75,
    );
  },
);

/** Each class step is a container that comes, goes or changes under an
 *  element no change reaches by what its own rules test. */
async function containerTurned(
  markup: string,
  id: string,
  to: Record<string, string>,
): Promise<HtmlViewNode> {
  const { node } = await render(
    '<style>body{margin:0}.c{container-type:inline-size}' +
      '.n{container-name:side}.i{display:inline}' +
      '.w{width:100px}.t{color:#000000}' +
      '@container (min-width: 150px) { .t { color: #0000ff } }' +
      '@container side (min-width: 50px) { .u { color: #0000ff } }' +
      `</style><body>${markup}</body>`,
    400,
  );
  const el = view(node);
  await act();
  const target = findById(el.document, id)!;
  const records = Object.entries(to).map(([attributeName, value]) => {
    const oldValue = target.attribs[attributeName] ?? null;
    target.attribs[attributeName] = value;
    return { type: 'attributes' as const, target, attributeName, oldValue };
  });
  el.touchDocument(records);
  await act();
  await act();
  return el;
}

test('a container that comes answers for what is under it, however far', async () => {
  const el = await containerTurned(
    '<div id="o"><p><b><i class="t" id="t">t</i></b></p></div>',
    'o',
    { class: 'c' },
  );
  assert.strictEqual(colorOf(el, 't'), BLUE);
});

test('a nearer container that comes takes the query from the one above it', async () => {
  const el = await containerTurned(
    '<div class="c"><div id="o" class="w"><p><b class="t" id="t">t</b></p></div></div>',
    'o',
    { class: 'w c' },
  );
  assert.strictEqual(colorOf(el, 't'), '#000000');
});

test('a container that goes hands the query to the one above it', async () => {
  const el = await containerTurned(
    '<div class="c"><div id="o" class="w c"><p><b class="t" id="t">t</b></p></div></div>',
    'o',
    { class: 'w' },
  );
  assert.strictEqual(colorOf(el, 't'), BLUE);
});

test('sibling-index() and sibling-count() in what a query compares are the container\u2019s', async () => {
  // CSS Values 5, 9: a query's values are its container's, its place among
  // its siblings as much as its lengths. Counted against the element that
  // asks, #y (the only child of the second container) and #x (the first of
  // three) answer otherwise
  const { node } = await render(
    '<style>body{margin:0}' +
      '@property --n { syntax: "<length>"; inherits: false; initial-value: 0px }' +
      '.c{container-type:inline-size;--n:200px}#a{width:100px}#b{width:200px}' +
      '@container (width = calc(100px * sibling-index())) { .t { color: #0000ff } }' +
      '@container style(--n: calc(100px * sibling-count())) { .t { background-color: #0000ff } }' +
      '</style><div>' +
      '<div id="a" class="c"><p class="t" id="x">x</p><p>-</p><p>-</p></div>' +
      '<div id="b" class="c"><p class="t" id="y">y</p></div></div>',
  );
  const el = view(node);
  const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  for (const id of ['x', 'y']) {
    assert.strictEqual(style(id).color, 'rgb(0, 0, 255)', `its width, ${id}`);
    assert.strictEqual(
      style(id)['background-color'],
      'rgb(0, 0, 255)',
      `its style, ${id}`,
    );
  }
});

test('a logical size feature reads a vertical container by its writing mode, and a vertical inline-size container answers no query of its width', async () => {
  // CSS Conditional 5, 3.1: `inline-size` is the container's own inline
  // axis, its height in a vertical writing mode, and an `inline-size`
  // container there answers queries of its height alone, so one of its
  // width goes to the next container out
  const { node } = await render(
    '<style>body{margin:0}.v{writing-mode:vertical-rl}' +
      '.h{writing-mode:horizontal-tb}' +
      '#s{container-type:size;width:100px;height:200px}' +
      '#o{container-type:inline-size;width:300px}' +
      '#i{container-type:inline-size;width:100px;height:150px}' +
      '@container (inline-size = 200px) and (block-size = 100px) { #a { color: #0000ff } }' +
      '@container (width = 300px) { #b { color: #0000ff } }' +
      '@container (inline-size = 150px) { #b { background-color: #0000ff } }' +
      '</style>' +
      '<div id="s" class="v"><div id="a" class="h">a</div></div>' +
      '<div id="o"><div id="i" class="v"><div id="b" class="h">b</div></div></div>',
  );
  const el = view(node);
  const style = (id: string) => el.computedStyle(findById(el.document, id)!)!;
  assert.strictEqual(style('a').color, 'rgb(0, 0, 255)', 'a size container');
  assert.strictEqual(style('b').color, 'rgb(0, 0, 255)', 'its width, outside');
  assert.strictEqual(
    style('b')['background-color'],
    'rgb(0, 0, 255)',
    'its inline size, its height',
  );
});

test('cqi and cqb are of the element’s writing mode, and cqw passes over a vertical inline-size container to the next one out', async () => {
  // CSS Conditional 5, 3.4: `cqw` and `cqh` are a container's width and
  // height, from the nearest that answers for that axis, and `cqi` and
  // `cqb` the element's own inline and block axes
  const { node } = await render(
    '<style>body{margin:0}.v{writing-mode:vertical-rl}' +
      '.h{writing-mode:horizontal-tb}' +
      '#o{container-type:size;width:500px;height:400px}' +
      '#c{container-type:inline-size;width:300px;height:200px}' +
      '.t{letter-spacing:10cqw;word-spacing:10cqh;text-indent:10cqi;' +
      'outline-offset:10cqb}</style>' +
      '<div id="o"><div id="c" class="v">' +
      '<div class="t h" id="h">h</div><div class="t" id="w">w</div>' +
      '</div></div>',
  );
  const el = view(node);
  const units = (id: string) => {
    const style = el.computedStyle(findById(el.document, id)!)!;
    return [
      style['letter-spacing'],
      style['word-spacing'],
      style['text-indent'],
      style['outline-offset'],
    ];
  };
  // #c answers for its height alone, its inline axis
  assert.deepStrictEqual(units('h'), ['50px', '20px', '50px', '20px']);
  assert.deepStrictEqual(units('w'), ['50px', '20px', '20px', '50px']);
});

test('a name that comes answers for a query of the name', async () => {
  const el = await containerTurned(
    '<div id="o" class="c"><p><b class="u" id="t">t</b></p></div>',
    'o',
    { class: 'c n' },
  );
  assert.strictEqual(colorOf(el, 't'), BLUE);
});

test('a container turned inline is still the query’s, and its size features are unknown', async () => {
  // CSS Conditional 5, 3.1: an inline box takes no size containment, and a
  // query that finds it is unknown, not the next container out's, which
  // here is as wide and would answer
  const markup =
    '<div class="c"><div id="o" class="c"><p><b class="t" id="t">t</b></p></div></div>';
  const kept = await containerTurned(markup, 'o', { class: 'c' });
  assert.strictEqual(colorOf(kept, 't'), BLUE, 'a block container answers');
  cleanup();
  const turned = await containerTurned(markup, 'o', { class: 'c i' });
  assert.strictEqual(colorOf(turned, 't'), '#000000');
});

test('a query of a container whose box takes no size containment is unknown, and a container unit passes over it', async () => {
  // CSS Conditional 5, 3.1 and 3.4: an inline box, a table cell and an
  // element of no box take no size containment. A query that finds one is
  // unknown, where the next container out would answer; a container unit
  // takes the next one's size.
  const displays = ['inline', 'table-cell', 'contents'];
  const { node } = await render(
    '<style>body{margin:0}.g{container-type:size;width:300px;height:50px}' +
      '.p{container-type:size;width:200px;height:20px}.t{width:10cqw}' +
      '@container (width >= 0px) { .t { color: #0000ff } }</style>' +
      displays
        .map(
          (display, i) =>
            `<div class="g"><div class="p" style="display: ${display}">` +
            `<div class="t" id="t${i}">t</div></div></div>`,
        )
        .join(''),
  );
  const el = view(node);
  displays.forEach((display, i) => {
    const style = el.computedStyle(findById(el.document, `t${i}`)!)!;
    assert.notStrictEqual(style.color, 'rgb(0, 0, 255)', `a query, ${display}`);
    assert.strictEqual(style.width, '30px', `a unit, ${display}`);
  });
});

/** An element's class set, and `refresh` told of it. */
function setClassOf(el: HtmlViewNode, id: string, value: string): void {
  const target = findById(el.document, id)!;
  const oldValue = target.attribs.class ?? null;
  target.attribs.class = value;
  el.touchDocument([
    { type: 'attributes', target, attributeName: 'class', oldValue },
  ]);
}

test('a restyle in place that is the first to read a container reads the size the last layout left it', async () => {
  const { result, node } = await render(
    '<style>body{margin:0} .l{container-type:inline-size}' +
      '@container (min-width: 150px) { .b { color: #123456 } }' +
      '</style><body><div id="w" style="width:300px"><div class="l">' +
      '<p id="p">p</p></div></div></body>',
    400,
  );
  const el = view(node);
  await act();
  const tree = treeOf(el);
  setClassOf(el, 'p', 'b');
  await act();
  assert.ok(treeOf(el) === tree, 'a colour builds no boxes');
  assert.strictEqual(colorOf(el, 'p'), '#123456');
  // and its read is one a layout asks again, as a build's is
  const w = findById(el.document, 'w')!;
  w.attribs.style = 'width:100px';
  el.touchDocument([
    {
      type: 'attributes',
      target: w,
      attributeName: 'style',
      oldValue: 'width:300px',
    },
  ]);
  await act();
  await act();
  assert.notStrictEqual(colorOf(el, 'p'), '#123456');
  result.unmount();
});

test('a restyle in place reads the size the last layout left a container no style read through that layout', async () => {
  const { result, node } = await render(
    '<style>body{margin:0} .l{container-type:inline-size}' +
      '@container (min-width: 150px) { .b { color: #123456 } }' +
      '</style><body><div id="w" style="width:300px"><div class="l">' +
      '<p id="p" class="b">p</p></div></div></body>',
    400,
  );
  const el = view(node);
  await act();
  assert.strictEqual(colorOf(el, 'p'), '#123456');
  // nothing reads it now, and a build forgets who did
  setClassOf(el, 'p', '');
  await act();
  (el as unknown as { _invalidate(stale: number): void })._invalidate(2);
  await act();
  const w = findById(el.document, 'w')!;
  const was = w.attribs.style;
  w.attribs.style = 'width:100px';
  el.touchDocument([
    { type: 'attributes', target: w, attributeName: 'style', oldValue: was },
  ]);
  await act();
  await act();
  const tree = treeOf(el);
  setClassOf(el, 'p', 'b');
  await act();
  assert.ok(treeOf(el) === tree, 'a colour builds no boxes');
  assert.notStrictEqual(colorOf(el, 'p'), '#123456');
  result.unmount();
});

test('a container unit a restyle in place is the first to read is the container’s, not the viewport’s', async () => {
  const { result, node } = await render(
    '<style>body{margin:0} .l{container-type:inline-size;width:200px}' +
      '.u{outline-style:solid;outline-width:10cqw}' +
      '</style><body><div class="l"><p id="p">p</p></div></body>',
    400,
  );
  const el = view(node);
  await act();
  const tree = treeOf(el);
  setClassOf(el, 'p', 'u');
  await act();
  assert.ok(treeOf(el) === tree, 'an outline builds no boxes');
  assert.strictEqual(
    (boxOf(el, 'p') as unknown as { style: { outlineWidth: number } }).style
      .outlineWidth,
    20,
  );
  result.unmount();
});

test('a query’s container unit a restyle in place is the first to read is its outer container’s', async () => {
  const { result, node } = await render(
    '<style>body{margin:0}' +
      '.o{container-type:inline-size;width:300px}' +
      '.i{container-type:inline-size;width:150px}' +
      '@container (width = 50cqw) { .b { color: #123456 } }' +
      '</style><body><div class="o"><div class="i"><p id="p">p</p></div></div></body>',
    400,
  );
  const el = view(node);
  await act();
  const tree = treeOf(el);
  setClassOf(el, 'p', 'b');
  await act();
  assert.ok(treeOf(el) === tree, 'a colour builds no boxes');
  assert.strictEqual(colorOf(el, 'p'), '#123456');
  result.unmount();
});

test('a document with a container and no query reads no size and finds no containers, whatever is restyled', async () => {
  const { result, node } = await render(
    '<style>body{margin:0} .l{container-type:inline-size}' +
      '.b{color:#123456}</style><body><div class="l"><p id="p">p</p></div></body>',
    400,
  );
  const el = view(node);
  await act();
  setClassOf(el, 'p', 'b');
  await act();
  assert.strictEqual(colorOf(el, 'p'), '#123456');
  assert.ok(
    (treeOf(el) as unknown as { containers?: unknown }).containers ===
      undefined,
    'a walk for what no read asks',
  );
  result.unmount();
});

test('a read after a layout that asked a question is of the last layout that did not', async () => {
  const { result, node } = await render(
    '<style>body{margin:0} .l{container-type:inline-size}' +
      '@container (min-width: 150px) { .b { color: #123456 } }' +
      '</style><body><div class="l"><p id="first" class="b">p</p>' +
      '<p id="p">p</p></div></body>',
    400,
  );
  const el = view(node);
  await act();
  assert.strictEqual(colorOf(el, 'first'), '#123456');
  // core's content floors, asking what the document needs in less room:
  // the boxes hold that layout's sizes until the one it comes before
  const asked = el as unknown as {
    measureContent(c: { width: number }): unknown;
  };
  asked.measureContent({ width: 100 });
  setClassOf(el, 'p', 'b');
  assert.strictEqual(colorOf(el, 'p'), '#123456');
  await act();
  assert.strictEqual(colorOf(el, 'p'), '#123456');
  result.unmount();
});

test('a second build before a layout reads the size the last layout left, not the boxes of the build before it', async () => {
  const { result, node } = await render(
    '<style>body{margin:0} .l{container-type:inline-size}' +
      '@container (min-width: 150px) { .b { color: #123456 } }' +
      '</style><body><div class="l"><p id="p" class="b">p</p></div></body>',
    400,
  );
  const el = view(node);
  await act();
  assert.strictEqual(colorOf(el, 'p'), '#123456');
  const inner = el as unknown as {
    _contentImagesArrived(tree: unknown): boolean;
    _containersMoved(tree: unknown): Set<unknown> | null;
    _invalidate(stale: number): void;
  };
  // what a build finds has arrived, which builds again at once
  const arrived = inner._contentImagesArrived;
  let again = 1;
  inner._contentImagesArrived = function (this: unknown, tree: unknown) {
    return arrived.call(this, tree) || again-- > 0;
  };
  const moved = inner._containersMoved;
  let answered = 0;
  inner._containersMoved = function (this: unknown, tree: unknown) {
    const out = moved.call(this, tree);
    if (out) answered += 1;
    return out;
  };
  inner._invalidate(2);
  await act();
  assert.strictEqual(again, 0, 'the test builds twice');
  assert.strictEqual(colorOf(el, 'p'), '#123456');
  assert.strictEqual(answered, 0, 'a build for nothing a query moved');
  result.unmount();
});

test('a restyle in place that is the first to read a scroll-state container reads where it stands', async () => {
  const { result, node } = await render(
    '<style>body{margin:0}' +
      '#list{height:100px;overflow:auto;container-type:scroll-state}' +
      '.row{height:60px}' +
      '@container scroll-state(scrollable: bottom) { .b { color: #123456 } }' +
      '@container scroll-state(scrollable: top) { .t { color: #123456 } }' +
      '</style><body><div id="list"><p id="p">p</p><p id="q">q</p>' +
      '<div class="row"></div><div class="row"></div><div class="row"></div>' +
      '</div></body>',
    400,
  );
  const el = view(node);
  await act();
  const tree = treeOf(el);
  setClassOf(el, 'p', 'b');
  await act();
  assert.ok(treeOf(el) === tree, 'a colour builds no boxes');
  assert.strictEqual(colorOf(el, 'p'), '#123456');
  // and a scroll no style's read has heard of yet is where it stands
  setClassOf(el, 'p', '');
  await act();
  (el as unknown as { _invalidate(stale: number): void })._invalidate(2);
  await act();
  el.scrollElementTo(findById(el.document, 'list')!, { y: 30 });
  await act();
  setClassOf(el, 'q', 't');
  await act();
  assert.strictEqual(colorOf(el, 'q'), '#123456');
  result.unmount();
});

test('a scroll asks a query that is a size’s too for the size a restyle in place read', async () => {
  const { result, node } = await render(
    '<style>body{margin:0}' +
      '#list{height:100px;overflow:auto;width:300px;' +
      'container-type:inline-size scroll-state}' +
      '.row{height:60px}' +
      '@container scroll-state(scrollable: bottom) and (min-width: 150px) ' +
      '{ .b { color: #123456 } }' +
      '</style><body><div id="list"><p id="p">p</p><div class="row"></div>' +
      '<div class="row"></div><div class="row"></div></div></body>',
    400,
  );
  const el = view(node);
  await act();
  setClassOf(el, 'p', 'b');
  await act();
  assert.strictEqual(colorOf(el, 'p'), '#123456');
  const tree = treeOf(el);
  el.scrollElementTo(findById(el.document, 'list')!, { y: 10 });
  await act();
  assert.ok(treeOf(el) === tree, 'an answer no scroll moved');
  assert.strictEqual(colorOf(el, 'p'), '#123456');
  result.unmount();
});

test(
  'a page that seeks its container’s animation reads what is under it as the container’s new size and custom properties answer',
  {
    skip: !SCRIPTS_CONTAINED,
  },
  async () => {
    await preloadHtmlScripts();
    const page = await scriptedPage(
      `<style>
      @keyframes size { from { width: 200px; --x: 0 } to { width: 100px; --x: 1 } }
      @property --x { syntax: "<number>"; inherits: true; initial-value: 0 }
      #c { container-type: inline-size; animation: size 1s linear paused forwards }
      #t { color: rgb(0, 128, 0) }
      @container (width: 200px) { #t { color: rgb(0, 0, 255) } }
      @container style(--x: 1) { #u { color: rgb(255, 0, 0) } }
    </style>
    <div id="c"><div id="t">t</div><div id="u">u</div></div>
    <script>
      var c = document.getElementById('c');
      var t = document.getElementById('t');
      var u = document.getElementById('u');
      var before = getComputedStyle(t).color;
      var a = c.getAnimations()[0];
      a.currentTime = 500;
      var half = getComputedStyle(t).color;
      a.currentTime = 1000;
      console.log('out ' + JSON.stringify([before, half, getComputedStyle(u).color]));
    </script>`,
    );
    const out = JSON.parse(await page.until('out'));
    page.result.unmount();
    assert.deepStrictEqual(out, [
      'rgb(0, 0, 255)',
      'rgb(0, 128, 0)',
      'rgb(255, 0, 0)',
    ]);
  },
);

test(
  'a page that seeks an animation of a custom property reads its value at that time, and a style query under it answers so',
  {
    skip: !SCRIPTS_CONTAINED,
  },
  async () => {
    await preloadHtmlScripts();
    const page = await scriptedPage(
      `<style>
      @property --x { syntax: "<integer>"; inherits: true; initial-value: 0 }
      @keyframes x { from, to { --x: 1 } }
      #c { animation: x 1s linear 1s paused }
      #t { color: rgb(255, 0, 0) }
      @container style(--x: 1) { #t { color: rgb(0, 128, 0) } }
    </style>
    <div id="c"><div id="t">t</div></div>
    <script>
      var c = document.getElementById('c');
      var t = document.getElementById('t');
      var before = getComputedStyle(t).color;
      c.getAnimations()[0].currentTime = 1500;
      console.log('out ' + JSON.stringify([before,
        getComputedStyle(c).getPropertyValue('--x'), getComputedStyle(t).color]));
    </script>`,
    );
    const out = JSON.parse(await page.until('out'));
    page.result.unmount();
    assert.deepStrictEqual(out, ['rgb(255, 0, 0)', '1', 'rgb(0, 128, 0)']);
  },
);

metric(
  "a query's ex, ch, cap, ic and lh are its container's font's, and rex and its kin the root's",
  async () => {
    // CSS Conditional 5, 3.2 (WPT's container-queries/font-relative-units):
    // the query's unit context had an em and no other font-relative unit,
    // so each fell to a guess at a fraction of the em
    const units = ['ex', 'ch', 'cap', 'lh'];
    const { node } = await render(
      '<style>:root{font:16px/24px monospace}' +
        '.c{container-type:inline-size;font:30px/45px monospace}' +
        units
          .map(
            (u) =>
              `#${u}{width:10${u}} #r${u}{width:20r${u}}` +
              `@container (width: 10${u}) { #${u} p { color: #0000ff } }` +
              `@container (width: 20r${u}) { #r${u} p { color: #0000ff } }`,
          )
          .join('') +
        '</style>' +
        units
          .map(
            (u) =>
              `<div class="c" id="${u}"><p id="${u}-p">x</p></div>` +
              `<div class="c" id="r${u}"><p id="r${u}-p">x</p></div>`,
          )
          .join(''),
      800,
    );
    const el = view(node);
    for (const u of units) {
      assert.strictEqual(colorOf(el, `${u}-p`), BLUE, u);
      assert.strictEqual(colorOf(el, `r${u}-p`), BLUE, `r${u}`);
    }
  },
);

test("a container query's ratio takes a calculation, held to nought as a number of a ratio is", () => {
  // CSS Values 4, 10.12 (WPT's aspect-ratio-calc-negative): a `calc()` in
  // a ratio made the query unknown, where a media query took it
  const size = { width: 400, height: 200 };
  const holds = (prelude: string) =>
    containerHolds(
      parseContainerPrelude(prelude)![0],
      size,
      () => undefined,
      () => null,
    );
  assert.strictEqual(holds('(aspect-ratio > calc(1))'), true);
  assert.strictEqual(holds('(min-aspect-ratio: calc(-1)/2)'), true);
  assert.strictEqual(holds('(aspect-ratio > calc(-1))'), true);
  assert.strictEqual(holds('(aspect-ratio < calc(-1))'), false);
  assert.strictEqual(holds('(aspect-ratio = calc(4 / 2))'), true);
});

test('a logical edge or axis in a scroll-state() query is read in the container’s writing mode', async () => {
  // CSS Conditional 5, 3.2.6 (WPT's scroll-state-scrollable-wm and
  // scroll-state-scrolled-wm): block-end was the bottom in every mode
  const { scrollStateHolds, NO_SCROLL_STATES, LEFT_EDGE } =
    await import('../../src/html/css/containers.js');
  const state = (writingMode: string, rtl = false) => ({
    ...NO_SCROLL_STATES,
    scrollable: LEFT_EDGE,
    rtl,
    writingMode,
  });
  assert.strictEqual(
    scrollStateHolds('scrollable: block-end', state('vertical-rl')),
    true,
  );
  assert.strictEqual(
    scrollStateHolds('scrollable: block-start', state('vertical-lr')),
    true,
  );
  assert.strictEqual(
    scrollStateHolds('scrollable: block-end', state('horizontal-tb')),
    false,
  );
  assert.strictEqual(
    scrollStateHolds('scrollable: block', state('vertical-rl')),
    true,
  );
  assert.strictEqual(
    scrollStateHolds('scrollable: inline', state('vertical-rl')),
    false,
  );
  assert.strictEqual(
    scrollStateHolds('scrollable: inline-start', state('horizontal-tb')),
    true,
  );
});

test('scroll-state(snapped) holds on the axes the container is its scroll container’s snap target on', async () => {
  // CSS Conditional 5, 3.2.6 (WPT's scroll-state-snapped-*): it answered
  // false whatever the snap
  const { scrollStateHolds, NO_SCROLL_STATES, TOP_EDGE, BOTTOM_EDGE } =
    await import('../../src/html/css/containers.js');
  const state = (snapped: number, writingMode = 'horizontal-tb') => ({
    ...NO_SCROLL_STATES,
    snapped,
    writingMode,
  });
  const y = TOP_EDGE | BOTTOM_EDGE;
  assert.strictEqual(scrollStateHolds('snapped: y', state(y)), true);
  assert.strictEqual(scrollStateHolds('snapped: block', state(y)), true);
  assert.strictEqual(
    scrollStateHolds('snapped: inline', state(y, 'vertical-rl')),
    true,
  );
  assert.strictEqual(scrollStateHolds('snapped: x', state(y)), false);
  assert.strictEqual(scrollStateHolds('snapped: both', state(y)), false);
  assert.strictEqual(scrollStateHolds('snapped', state(y)), true);
  assert.strictEqual(scrollStateHolds('snapped: none', state(0)), true);
});

test('a query of a container in a drawing’s foreignObject is asked again for the size the object’s layout gave it', async () => {
  // WPT's container-queries/svg-foreignobject-child-container
  const page = await scriptedPage(
    '<style>svg{display:block;width:200px;height:200px;container-type:size}' +
      '#c{width:100px;height:100px;container-type:size}' +
      '@container (width = 100px){#i{color:green}}</style>' +
      '<svg><foreignObject><div id="c"><div id="i">x</div></div>' +
      '</foreignObject></svg><script>' +
      'console.log("is " + getComputedStyle(i).color)</script>',
  );
  assert.equal(await page.until('is'), 'rgb(0, 128, 0)');
});
