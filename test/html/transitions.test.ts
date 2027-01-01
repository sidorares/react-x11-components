// <Html> — transitions: `transition` and its longhands, what a style change
// starts, and how one under way turns back, runs on to a new end or stops.
import { afterEach, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert';
import React from 'react';
import type { DrawnNode } from 'react-x11';
import { act, cleanup, renderX11, screen } from 'react-x11/test';
import {
  NO_TRANSITIONS,
  parseTransition,
} from '../../src/html/css/animation.js';
import {
  AnimationTimeline,
  noteAnimated,
} from '../../src/html/css/timeline.js';
import { interpolateField } from '../../src/html/css/interpolate.js';
import { parseStylesheet } from '../../src/html/css/parse.js';
import { parseColor } from '../../src/html/css/values.js';
import {
  copyStyle,
  initialStyle,
  propertyOfField,
  transitionableFields,
} from '../../src/html/css/style.js';
import type { ComputedStyle } from '../../src/html/css/style.js';
import { markMove } from '../../src/html/dom.js';
import { animationClock } from '../../src/html/node.js';
import { stacksLayers } from '../../src/html/paint.js';
import type { Box } from '../../src/html/layout/boxes.js';
import { Html } from '../../src/index.js';
import { holdClock } from '../held-clock.js';
import {
  FONTS,
  boxOf,
  bytesApart,
  drawnCorners,
  findById,
  h,
  layerCorners,
  metric,
  rebuilt,
  render,
  samePoints,
  snapshot,
  treeOf,
  view,
} from './harness.js';

afterEach(cleanup);

/** The computed style of the element with `id`. */
function styleOf(node: Parameters<typeof view>[0], id: string): ComputedStyle {
  return (boxOf(view(node), id) as unknown as { style: ComputedStyle }).style;
}

const near = (a: number, b: number, by = 1e-6) => Math.abs(a - b) <= by;

/** A document on a clock the test holds: `at(ms)` runs the frames up to
 *  then, and `hover(id)` moves the pointer over an element, or off every
 *  one, at the time the clock is at. */
async function holding(
  t: TestContext,
  source: string,
  props: Record<string, unknown> = {},
) {
  const clock = holdClock(t, animationClock);
  const { node, result } = await render(source, 400, props);
  const el = view(node);
  return {
    node,
    result,
    el,
    clock,
    style: (id: string) => styleOf(node, id),
    hover(id: string | null) {
      const abs = (el as unknown as DrawnNode).abs;
      if (id === null) {
        el.setHover(-1, -1);
        return;
      }
      const box = boxOf(el, id);
      // its middle: a corner may be outside a rounded box, which takes no
      // pointer there
      el.setHover(
        abs.x + box.x + box.width / 2,
        abs.y + box.y + box.height / 2,
      );
    },
    /** The frames up to `ms` on the held clock — which moves only while a
     *  frame waits, so a change that asks for none leaves it where it is. */
    async at(ms: number) {
      await act();
      while (animationClock.now() + 16 <= ms) {
        if (!(await clock.frame())) break;
      }
      await act();
    },
  };
}

test('`transition` and its longhands are read into their lists', async () => {
  const lists = parseTransition(
    'opacity 160ms ease-in 32ms, transform 1s allow-discrete',
  )!;
  assert.deepStrictEqual(lists.properties, ['opacity', 'transform']);
  assert.deepStrictEqual(lists.durations, [160, 1000]);
  assert.deepStrictEqual(lists.delays, [32, 0]);
  assert.deepStrictEqual(lists.behaviors, ['normal', 'allow-discrete']);
  assert.deepStrictEqual(parseTransition('none')!.properties, []);
  assert.strictEqual(parseTransition('none, opacity 1s'), null, 'none alone');
  assert.strictEqual(parseTransition('opacity -1s'), null, 'no duration');
  const { node } = await render(
    '<style>#a { transition: opacity 1s; transition-delay: 2s, 3s }' +
      '#b { -webkit-transition: color .5s linear }' +
      '#c { transition-property: none }</style>' +
      '<p id="a">a</p><p id="b">b</p><p id="c">c</p><p id="d">d</p>',
  );
  const a = styleOf(node, 'a').transitions;
  assert.deepStrictEqual(
    [a.properties, a.durations, a.delays],
    [['opacity'], [1000], [2000, 3000]],
  );
  const b = styleOf(node, 'b').transitions;
  assert.deepStrictEqual([b.properties, b.durations], [['color'], [500]]);
  assert.deepStrictEqual(styleOf(node, 'c').transitions.properties, []);
  assert.strictEqual(styleOf(node, 'd').transitions, NO_TRANSITIONS);
});

test('a hover that changes a property a transition names runs it, from the value before through its timing function to the value after, and then asks for no frame', async (t) => {
  const doc = await holding(
    t,
    '<style>#a { width: 40px; height: 20px; transition: opacity 160ms linear }' +
      '#a:hover { opacity: .2 }</style><div id="a"></div>',
  );
  assert.strictEqual(doc.clock.pending, false, 'nothing to run yet');
  doc.hover('a');
  await act();
  assert.strictEqual(doc.style('a').opacity, 1, 'where it starts');
  assert.strictEqual(doc.clock.pending, true, 'frames of it');
  await doc.at(80);
  assert.ok(near(doc.style('a').opacity, 0.6), `${doc.style('a').opacity}`);
  await doc.at(176);
  assert.ok(near(doc.style('a').opacity, 0.2));
  assert.strictEqual(doc.clock.pending, false, 'over');
});

test('letter-spacing runs as its length, one transition told as letter-spacing, whatever a style keeps beside it', async (t) => {
  // a style keeps its percentage and its length apart for its children
  // (`settleSpacing`), which a transition of `all` ran on as well and told
  // as `all`: two `transitionend`s for one change
  assert.strictEqual(propertyOfField('letterSpacing', 'all'), 'letter-spacing');
  assert.strictEqual(propertyOfField('wordSpacing', 'all'), 'word-spacing');
  const fields = transitionableFields();
  assert.ok(fields.has('letterSpacing'));
  assert.ok(!fields.has('letterSpacingFixed' as keyof ComputedStyle));
  const doc = await holding(
    t,
    '<style>#a { width: 40px; height: 20px; transition: all 160ms linear }' +
      '#a:hover { letter-spacing: 10px }</style><div id="a">ab</div>',
  );
  doc.hover('a');
  await act();
  await doc.at(80);
  assert.ok(
    near(doc.style('a').letterSpacing, 5),
    `${doc.style('a').letterSpacing}`,
  );
  await doc.at(176);
  assert.ok(near(doc.style('a').letterSpacing, 10));
});

test('background-position-x runs, as the field of positions both axes share, and a child that inherits it follows', async (t) => {
  // a longhand that keeps part of a field names the whole field for what
  // animates it: with none, a transition named background-position-x ran
  // nothing (WPT's css-transitions properties-value-inherit-001)
  const doc = await holding(
    t,
    '<style>#a { width: 40px; height: 20px; background-position-x: 0px;' +
      ' transition: background-position-x 160ms linear }' +
      '#a:hover { background-position-x: 100px }' +
      '#b { background-position-x: inherit }</style>' +
      '<div id="a"><div id="b">ab</div></div>',
  );
  const read = (id: string) =>
    doc.el.computedStyle(findById(doc.el.document, id)!)![
      'background-position-x'
    ];
  doc.hover('a');
  await act();
  await doc.at(80);
  assert.deepStrictEqual([read('a'), read('b')], ['50px', '50px']);
  await doc.at(176);
  assert.deepStrictEqual([read('a'), read('b')], ['100px', '100px']);
  // one transition, though the style keeps the first layer's position
  // beside the list of every layer's
  const ends = doc.el
    .takeCssEvents()
    .filter((e) => e.type === 'transitionend')
    .map(
      (e) =>
        `${(e.element as { attribs?: { id?: string } }).attribs?.id} ${e.name}`,
    );
  assert.deepStrictEqual(ends, ['a background-position-x']);
});

test('a transition a change starts runs where its element comes out as it was beside what is built', async (t) => {
  // named in `will-change`, its element's style at the first frame is the
  // style it has, and no seed: the frames are what carries it on
  const doc = await holding(
    t,
    '<style>#a { height: 20px; will-change: opacity;' +
      ' transition: opacity 160ms linear } .on #a { opacity: .2 }' +
      ' .on #b { display: flex }</style><main id="top"><section><div id="a">' +
      '</div></section><section><p id="b">x</p></section></main>',
  );
  const top = findById(doc.el.document, 'top')!;
  top.attribs.class = 'on';
  doc.el.touchDocument([
    { type: 'attributes', target: top, attributeName: 'class', oldValue: null },
  ]);
  await act();
  assert.strictEqual(doc.style('b').display, 'flex', 'nothing was built');
  assert.strictEqual(doc.style('a').opacity, 1, 'where it starts');
  await doc.at(80);
  assert.ok(near(doc.style('a').opacity, 0.6), `${doc.style('a').opacity}`);
  await doc.at(176);
  assert.ok(near(doc.style('a').opacity, 0.2));
  assert.strictEqual(doc.clock.pending, false, 'over');
});

test('a transition that ends at a frame whose build waits for the scroll of its pane is where it ends', async (t) => {
  // the frame's restyle styles `#a`, which ends its transition, and gives up
  // on `#b`, whose weight builds the boxes; with the pane scrolled since the
  // last paint the build waits a frame, by when nothing runs on `#a`
  const clock = holdClock(t, animationClock);
  const pane = React.createRef<DrawnNode & { scrollTo(y: number): void }>();
  await renderX11(
    h(
      'box',
      { ref: pane, style: { width: 300, height: 200, overflow: 'scroll' } },
      h(Html, {
        source:
          '<style>body { margin: 0 } #a { height: 20px; background: red;' +
          ' transition: opacity 160ms linear } .on #a { opacity: .2 }' +
          '@keyframes w { from { font-weight: 100 } to { font-weight: 900 } }' +
          '#b { animation: w 2s linear infinite }</style>' +
          '<main id="top"><div id="a">a</div><p id="b">b</p>' +
          '<div style="height: 2000px"></div></main>',
        partial: false,
        'data-testname': 'doc',
      }),
    ),
    FONTS
      ? { width: 340, height: 240, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  await act();
  const el = view(screen.getByTestName('doc') as DrawnNode);
  const opacity = () =>
    (boxOf(el, 'a') as unknown as { style: ComputedStyle }).style.opacity;
  const run = async (ms: number) => {
    while (animationClock.now() < ms) {
      if (!(await clock.frame())) break;
    }
  };
  await run(48);
  const top = findById(el.document, 'top')!;
  top.attribs.class = 'on';
  el.touchDocument([
    { type: 'attributes', target: top, attributeName: 'class', oldValue: null },
  ]);
  await act();
  await run(animationClock.now() + 80);
  assert.ok(opacity() < 1 && opacity() > 0.2, `${opacity()}`);
  // past its end, and scrolled with no paint yet
  clock.pass(200);
  pane.current!.scrollTo(10);
  await clock.frame();
  await run(animationClock.now() + 160);
  assert.strictEqual(opacity(), 0.2);
});

test('under interpolate-size: allow-keywords a height runs between 0 and auto, and back', async (t) => {
  const sheet = (size: string) =>
    `<style>:root{interpolate-size:${size}}` +
    '#w{padding:10px}#a{height:0;overflow:hidden;transition:height 160ms linear}' +
    '#w:hover #a{height:auto}.c{height:100px}</style>' +
    '<div id="w"><div id="a"><div class="c"></div></div></div>';
  const doc = await holding(t, sheet('allow-keywords'));
  const height = () => boxOf(doc.el, 'a').height;
  assert.strictEqual(height(), 0);
  doc.hover('w');
  await doc.at(80);
  // half of its content's height, as a calc-size() of auto
  assert.ok(Math.abs(height() - 50) <= 1, `half way: ${height()}`);
  await doc.at(176);
  assert.strictEqual(height(), 100, 'its content');
  assert.strictEqual(doc.style('a').height, 'auto', 'and auto once over');
  assert.strictEqual(doc.style('a').heightSize, null);
  // back to 0 the same way
  doc.hover(null);
  await doc.at(176 + 48);
  assert.ok(height() > 50 && height() < 100, `on the way back: ${height()}`);
  await doc.at(176 + 176);
  assert.strictEqual(height(), 0);
  // numeric-only, the initial value: no keyword runs, and it goes at once
  const plain = await holding(t, sheet('numeric-only'));
  plain.hover('w');
  await plain.at(80);
  assert.strictEqual(boxOf(plain.el, 'a').height, 100);
});

test('under interpolate-size: allow-keywords a limit runs between a length and a keyword, both ways, read as the sum it is', async (t) => {
  // CSS Values 5, 12.1 (WPT's interpolate-size-max-height-interpolation
  // and the min- and logical ones): a limit keeps its keyword beside
  // `none`, which the keyword path passed over, and a transition from a
  // keyword was drawn as discrete
  const { sizeText } = await import('../../src/html/computed.js');
  const doc = await holding(
    t,
    '<style>:root{interpolate-size:allow-keywords}' +
      '#w{padding:10px}#a{max-height:0;overflow:hidden;' +
      'transition:max-height 160ms linear}#w:hover #a{max-height:max-content}' +
      '.c{height:100px}</style>' +
      '<div id="w"><div id="a"><div class="c"></div></div></div>',
  );
  const height = () => boxOf(doc.el, 'a').height;
  doc.hover('w');
  await doc.at(80);
  assert.ok(Math.abs(height() - 50) <= 1, `half way: ${height()}`);
  const half = doc.style('a');
  assert.strictEqual(
    sizeText(half.maxHeight, half.maxHeightKeyword, half.maxHeightSize, 1),
    'calc-size(max-content, 0px + (0.5 * size))',
  );
  await doc.at(176);
  assert.strictEqual(height(), 100, 'its content');
  doc.hover(null);
  await doc.at(176 + 80);
  assert.ok(height() > 0 && height() < 100, `on the way back: ${height()}`);
});

test('a calc-size() runs from a keyword, a length and a function of it whatever interpolate-size says, but not from a percentage of its own', async (t) => {
  const { sizeText } = await import('../../src/html/computed.js');
  // content 100 tall; each from the first size to the second
  const rows: [string, string, number][] = [
    ['auto', 'calc-size(auto, size * 2)', 150],
    ['0', 'calc-size(max-content, size)', 50],
    ['calc-size(any, 20px)', 'calc-size(fit-content, size)', 60],
    ['calc-size(auto, min(size, 40px))', 'calc-size(auto, size)', 70],
    // no basis of both: it goes at once
    ['min-content', 'calc-size(max-content, size * 2)', 200],
    ['auto', 'calc-size(50%, size)', 150],
  ];
  const doc = await holding(
    t,
    '<style>#w{height:300px}.c{height:100px}' +
      rows
        .map(
          ([from, to], i) =>
            `#r${i}{height:${from};transition:height 160ms linear}` +
            `#w:hover #r${i}{height:${to}}`,
        )
        .join('') +
      '</style><div id="w">' +
      rows.map((_, i) => `<div id="r${i}"><p class="c"></p></div>`).join('') +
      '</div>',
  );
  doc.hover('w');
  await doc.at(80);
  const heights = rows.map((_, i) => boxOf(doc.el, `r${i}`).height);
  rows.forEach(([from, to, half], i) => {
    assert.ok(
      Math.abs(heights[i] - half) <= 2,
      `${from} to ${to}: ${heights[i]}, not ${half}`,
    );
  });
  const first = doc.style('r0');
  assert.strictEqual(
    sizeText(first.height, first.heightKeyword, first.heightSize, 1),
    'calc-size(auto, (0.5 * size) + size)',
  );
});

test('allow-discrete runs a value that does not interpolate, content-visibility shown all the while', async (t) => {
  const doc = await holding(
    t,
    '<style>#w{padding:10px}#a{content-visibility:hidden;' +
      'transition:content-visibility 160ms allow-discrete, opacity 160ms}' +
      '#w:hover #a{content-visibility:visible;opacity:.5}' +
      '#b{content-visibility:hidden;transition:content-visibility 160ms}' +
      '#w:hover #b{content-visibility:visible}</style>' +
      '<div id="w"><div id="a">a</div><div id="b">b</div></div>',
  );
  // times from where the held clock is, which stops when nothing runs
  const after = async (ms: number) => doc.at(animationClock.now() + ms);
  doc.hover('w');
  await after(32);
  assert.strictEqual(
    doc.style('a').contentVisibility,
    'visible',
    'from the first',
  );
  await after(200);
  doc.hover(null);
  await after(96);
  // shutting, it stays visible to the end of the run
  assert.strictEqual(doc.style('a').contentVisibility, 'visible');
  await after(96);
  assert.strictEqual(doc.style('a').contentVisibility, 'hidden');
  // where the transition does not allow it, it goes over at once
  doc.hover('w');
  await after(32);
  assert.strictEqual(doc.style('b').contentVisibility, 'visible');
  doc.hover(null);
  await after(32);
  assert.strictEqual(doc.style('b').contentVisibility, 'hidden');
});

test('contain-intrinsic-size runs as one longhand a side: from auto and a length to a length alone nothing runs, and under allow-discrete it goes over whole half way', async (t) => {
  const doc = await holding(
    t,
    '<style>#w{padding:10px}' +
      '#w div{contain:strict;contain-intrinsic-size:auto 10px 15px;' +
      'transition:contain-intrinsic-size 160ms linear}' +
      '#w:hover div{contain-intrinsic-size:20px 15px}' +
      '#b{transition-behavior:allow-discrete !important}' +
      '#c{contain-intrinsic-size:auto 10px 15px !important}' +
      '#w:hover #c{contain-intrinsic-size:auto 20px 25px !important}</style>' +
      '<div id="w"><div id="a"></div><div id="b"></div><div id="c"></div></div>',
  );
  const after = async (ms: number) => doc.at(animationClock.now() + ms);
  const size = (id: string) => {
    const style = doc.style(id);
    return [
      style.containIntrinsicAutoWidth,
      style.containIntrinsicWidth,
      style.containIntrinsicAutoHeight,
      style.containIntrinsicHeight,
    ];
  };
  doc.hover('w');
  await after(48);
  // where its `auto` goes over at once, its length does too
  assert.deepStrictEqual(size('a'), [false, 20, false, 15], 'at once');
  // under allow-discrete, both halves before half way and after it
  assert.deepStrictEqual(size('b'), [true, 10, false, 15], 'not yet');
  // where both ends are `auto`, the length runs
  const c = doc.style('c');
  const width = c.containIntrinsicWidth ?? 0;
  const height = c.containIntrinsicHeight ?? 0;
  assert.ok(c.containIntrinsicAutoWidth, 'auto');
  assert.ok(width > 10 && width < 20, `${width}`);
  assert.ok(height > 15 && height < 25, `${height}`);
  await after(64);
  assert.deepStrictEqual(size('b'), [false, 20, false, 15], 'over');
});

test('a line height and a tab size run as one longhand each: from a number to a length nothing runs, and neither goes below nothing', async (t) => {
  // each is a number and whether it is of pixels, and the number ran while
  // the pixels went over at once: `line-height: 4` to `14px` went through 7px
  // (WPT's line-height-interpolation and tab-size-interpolation)
  const doc = await holding(
    t,
    '<style>#w{padding:10px}' +
      '#w div{height:10px;line-height:4;tab-size:4;' +
      'transition:line-height 160ms linear,tab-size 160ms linear}' +
      '#w:hover div{line-height:14px;tab-size:14px}' +
      '#b{transition-behavior:allow-discrete !important}' +
      '#w #c{line-height:30px;tab-size:10px;' +
      'transition-timing-function:cubic-bezier(0,-9,0,-9)}' +
      '#w:hover #c{line-height:40px;tab-size:20px}</style>' +
      '<div id="w"><div id="a"></div><div id="b"></div><div id="c"></div></div>',
  );
  const after = async (ms: number) => doc.at(animationClock.now() + ms);
  const read = (id: string) => {
    const s = doc.style(id);
    return [s.lineHeight, s.lineHeightIsLength, s.tabSize, s.tabSizeIsLength];
  };
  doc.hover('w');
  await after(48);
  assert.deepStrictEqual(read('a'), [14, true, 14, true], 'at once');
  assert.deepStrictEqual(read('b'), [4, false, 4, false], 'not yet');
  assert.deepStrictEqual(read('c'), [0, true, 0, true], 'and no less');
  await after(64);
  assert.deepStrictEqual(read('b'), [14, true, 14, true], 'over');
});

test('column-wrap and column-height run where a transition names them alone', async (t) => {
  // a page reads their fields, which the `columns` shorthand runs as well
  // (WPT's css-multicol/animation/discrete-no-interpolation)
  const doc = await holding(
    t,
    '<style>#w{padding:10px}#a{column-wrap:wrap;column-height:10px;' +
      'transition:column-wrap 160ms linear allow-discrete,column-height 160ms linear}' +
      '#w:hover #a{column-wrap:nowrap;column-height:30px}</style>' +
      '<div id="w"><div id="a">a</div></div>',
  );
  const after = async (ms: number) => doc.at(animationClock.now() + ms);
  doc.hover('w');
  await after(48);
  assert.strictEqual(doc.style('a').columnWrap, 'wrap');
  const height = doc.style('a').columnHeight ?? 0;
  assert.ok(height > 10 && height < 30, `${height}`);
  await after(64);
  assert.strictEqual(doc.style('a').columnWrap, 'nowrap');
});

test('a gap runs as one longhand: from normal to a length nothing runs, and under allow-discrete it goes over whole half way', async (t) => {
  // a gap is a length and whether it is `normal`, and its length ran from
  // nothing while `normal` went over at once (WPT's css-align
  // row-gap-interpolation and column-gap-interpolation)
  const doc = await holding(
    t,
    '<style>#w{padding:10px}' +
      '#w div{display:flex;height:10px;transition:gap 160ms linear}' +
      '#w:hover div{gap:20px}' +
      '#b{transition-behavior:allow-discrete !important}' +
      '#c{gap:10px}</style>' +
      '<div id="w"><div id="a"></div><div id="b"></div><div id="c"></div></div>',
  );
  const after = async (ms: number) => doc.at(animationClock.now() + ms);
  const gap = (id: string) => {
    const style = doc.style(id);
    return [
      style.rowGapNormal,
      style.rowGap,
      style.columnGapNormal,
      style.columnGap,
    ];
  };
  doc.hover('w');
  await after(48);
  // where its `normal` goes over at once, its length does too
  assert.deepStrictEqual(gap('a'), [false, 20, false, 20], 'at once');
  // under allow-discrete, both halves before half way and after it
  assert.deepStrictEqual(gap('b'), [true, 0, true, 0], 'not yet');
  // from a length, the length runs
  const c = doc.style('c');
  assert.ok(!c.rowGapNormal && !c.columnGapNormal, 'no normal');
  for (const length of [c.rowGap, c.columnGap]) {
    assert.ok(
      typeof length === 'number' && length > 10 && length < 20,
      `${JSON.stringify(length)}`,
    );
  }
  await after(64);
  assert.deepStrictEqual(gap('b'), [false, 20, false, 20], 'over');
});

test('text-indent runs as one longhand: with other keywords nothing runs, and under allow-discrete it goes over whole half way', async (t) => {
  // its length ran while `hanging` and `each-line` went over at once (WPT's
  // css-text text-indent-interpolation)
  const doc = await holding(
    t,
    '<style>#w{padding:10px}' +
      '#w p{text-indent:0px each-line;transition:text-indent 160ms linear}' +
      '#w:hover p{text-indent:50px hanging}' +
      '#w #b{transition-behavior:allow-discrete}' +
      '#w #c{text-indent:10px hanging}#w:hover #c{text-indent:50px hanging}' +
      '</style>' +
      '<div id="w"><p id="a">a</p><p id="b">b</p><p id="c">c</p></div>',
  );
  const after = async (ms: number) => doc.at(animationClock.now() + ms);
  const indent = (id: string) => {
    const style = doc.style(id);
    return [
      style.textIndent,
      style.textIndentHanging,
      style.textIndentEachLine,
    ];
  };
  doc.hover('w');
  await after(48);
  assert.deepStrictEqual(indent('a'), [50, true, false], 'at once');
  assert.deepStrictEqual(indent('b'), [0, false, true], 'not yet');
  // with the same keywords, the length runs
  const [length, hanging] = indent('c');
  assert.ok(hanging && (length as number) > 10 && (length as number) < 50);
  await after(64);
  assert.deepStrictEqual(indent('b'), [50, true, false], 'over');
});

test('a property nothing here lays out runs under allow-discrete by its own name, told as it, and not for a change of another', async (t) => {
  // it is an entry of a record, which only `all` ran on (WPT's
  // baseline-source-no-interpolation, initial-letter-no-interpolation and
  // css-text-decor's discrete-no-interpolation)
  const doc = await holding(
    t,
    '<style>#w{padding:10px}' +
      '#w p{transition:text-underline-position 160ms linear allow-discrete,' +
      'baseline-source 160ms linear allow-discrete}' +
      '#w:hover #a{baseline-source:last}' +
      '#w:hover #b{text-underline-position:under}' +
      '#w:hover #c{initial-letter:3}</style>' +
      '<div id="w"><p id="a">a</p><p id="b">b</p><p id="c">c</p></div>',
  );
  const after = async (ms: number) => doc.at(animationClock.now() + ms);
  const read = () => [
    doc.style('a').passive['baseline-source'],
    doc.style('b').passiveInherited['text-underline-position'],
    doc.style('c').passive['initial-letter'],
  ];
  doc.hover('w');
  await after(48);
  assert.deepStrictEqual(read(), [undefined, undefined, '3']);
  await after(64);
  assert.deepStrictEqual(read(), ['last', 'under', '3']);
});

metric(
  'a panel a hover straightens out of a perspective is drawn at every frame as the document built at that frame draws it',
  async (t) => {
    // the Zen Garden's 219: its sidebar's panel turned away, straightening
    // as the pointer comes to it
    const clock = holdClock(t, animationClock);
    const { result, node } = await render(
      '<style>html{background:#fff}body{margin:0}' +
        '#s{position:relative;width:360px;height:300px;perspective:400px}' +
        '#w{position:absolute;left:30px;top:50px;width:300px;height:200px;' +
        'background:#c00;border-left:20px solid #00c;font:20px sans-serif;' +
        'color:#fff;transform:rotateY(40deg);transition:transform 160ms linear}' +
        '#w:hover{transform:rotateY(0)}</style>' +
        '<div id="s"><div id="w">Steel by Dan Mall</div></div>',
    );
    await act();
    const el = view(node);
    const abs = (el as unknown as DrawnNode).abs;
    const at = async (ms: number) => {
      await act();
      while (animationClock.now() + 16 <= ms) {
        if (!(await clock.frame())) break;
      }
      await act();
    };
    // its near edge, which is there at every angle of it
    el.setHover(abs.x + 40, abs.y + 150);
    await act();
    const angles: number[] = [];
    for (const ms of [48, 96, 144, 192]) {
      await at(ms);
      const fn = (styleOf(node, 'w').transform ?? [])[0];
      angles.push(
        fn && 'fn' in fn && fn.fn ? (fn.fn as { angle: number }).angle : 0,
      );
      const frame = await snapshot(result, el);
      assert.strictEqual(
        bytesApart(frame, await rebuilt(result, el)),
        0,
        `at ${ms}ms`,
      );
    }
    // straightening, and straight at its end
    assert.ok(angles[0] < 40 && angles[0] > angles[2], `${angles}`);
    assert.strictEqual(angles[3], 0);
  },
);

test('a transition holds where it starts through its delay', async (t) => {
  const doc = await holding(
    t,
    '<style>#a { width: 40px; height: 20px;' +
      ' transition: opacity 160ms linear 64ms } #a:hover { opacity: .2 }' +
      '</style><div id="a"></div>',
  );
  doc.hover('a');
  await doc.at(48);
  assert.strictEqual(doc.style('a').opacity, 1, 'in its delay');
  await doc.at(64 + 80);
  assert.ok(near(doc.style('a').opacity, 0.6), `${doc.style('a').opacity}`);
});

test('a transition starts at the paint that first shows it, however long before that its style was worked out', async (t) => {
  // as an animation does: a menu that slides in and has its style read as
  // it is put in — a page's getComputedStyle — slid before the paint that
  // first drew it. A CSSTransition is held at its start until the frame
  // that renders it (Web Animations 1, 4.4.2).
  let time = 0;
  const armed = new Set<() => void>();
  t.mock.method(animationClock, 'now', () => time);
  t.mock.method(animationClock, 'arm', (step: () => void) => {
    armed.add(step);
    return step;
  });
  t.mock.method(animationClock, 'disarm', (step: () => void) => {
    armed.delete(step);
  });
  const { node } = await render(
    '<style>#a { transition: opacity 100ms linear } #a.off { opacity: 0 }' +
      '</style><p id="a">x</p>',
  );
  const el = view(node);
  const a = findById(el.document, 'a')!;
  a.attribs.class = 'off';
  el.touchDocument();
  el.computedStyle(a);
  // the paint that first shows it, 300ms on
  time = 300;
  await act();
  assert.strictEqual(styleOf(node, 'a').opacity, 1, 'drawn where it starts');
  // and a frame 50ms after that paint has it half way
  time = 350;
  const due = [...armed];
  armed.clear();
  await act(() => {
    for (const step of due) step();
  });
  assert.ok(
    near(styleOf(node, 'a').opacity, 0.5),
    `${styleOf(node, 'a').opacity}`,
  );
});

test('a transition the paint has just started is at its beginning, and not before it', async (t) => {
  // WPT's css-transitions/CSSTransition-effect: read by the time its style
  // was made at, its current time was below 0
  const doc = await holding(
    t,
    '<style>#a { height: 20px; transition: opacity 160ms linear }' +
      '#a:hover { opacity: .2 }</style><div id="a"></div>',
  );
  doc.hover('a');
  const { _timeline: timeline } = doc.el as unknown as {
    _timeline: AnimationTimeline;
  };
  const [{ run }] = timeline.cssTransitions();
  assert.strictEqual(run.pending, true);
  timeline.startPending(timeline.now + 3);
  assert.strictEqual(run.pending, false);
  assert.strictEqual(timeline.now - run.created, 0);
});

test('a hover let go of half way turns back, in half the time', async (t) => {
  const doc = await holding(
    t,
    '<style>#a { width: 40px; height: 20px; transition: opacity 160ms linear }' +
      '#a:hover { opacity: .2 }</style><div id="a"></div>',
  );
  doc.hover('a');
  await doc.at(80);
  assert.ok(near(doc.style('a').opacity, 0.6));
  doc.hover(null);
  await act();
  assert.ok(near(doc.style('a').opacity, 0.6), 'from where it was');
  // back over half the way it came, in half the time: 0.6 to 1 in 80ms
  await doc.at(80 + 48);
  assert.ok(near(doc.style('a').opacity, 0.84), `${doc.style('a').opacity}`);
  await doc.at(80 + 96);
  assert.strictEqual(doc.style('a').opacity, 1);
  assert.strictEqual(doc.clock.pending, false);
});

test('a faded inline element with a background keeps the boxes it was given as its fade began, and each frame is the pixels a build draws', async (t) => {
  // its text is laid out apart while it fades (`groupFades`), from the first
  // frame to the last, which `will-change` names it for
  const doc = await holding(
    t,
    '<style>#a { background: #ffff00; transition: opacity 160ms linear }' +
      '#p:hover #a { opacity: .2 }</style><p id="p">x <b id="a">word</b> y</p>',
  );
  const el = view(doc.node);
  doc.hover('p');
  await doc.at(32);
  for (const [ms, opacity] of [
    [64, 0.68],
    [96, 0.52],
  ]) {
    const tree = treeOf(el);
    await doc.at(ms);
    assert.ok(
      near(doc.style('a').opacity, opacity),
      `at ${ms}ms: ${doc.style('a').opacity}`,
    );
    const drawn = await snapshot(doc.result, el);
    assert.ok(treeOf(el) === tree, `built again at ${ms}ms`);
    assert.strictEqual(
      bytesApart(drawn, await rebuilt(doc.result, el)),
      0,
      `at ${ms}ms, not the pixels a build draws`,
    );
  }
});

test('what transitions and what does not: the first style nothing, a keyword at once, and a document that runs no animation none of it', async (t) => {
  const page =
    '<style>#a { width: 40px; height: 20px; opacity: .5;' +
    ' transition: all 160ms linear } #a:hover { opacity: 1;' +
    ' text-align: center }</style><div id="a">x</div>';
  const doc = await holding(t, page);
  assert.strictEqual(doc.clock.pending, false, 'drawn as it is at first');
  doc.hover('a');
  await act();
  assert.strictEqual(doc.style('a').textAlign, 'center', 'a keyword at once');
  assert.strictEqual(doc.style('a').opacity, 0.5, 'a number from where it was');
  await doc.at(80);
  assert.ok(near(doc.style('a').opacity, 0.75));
  const still = await holding(t, page, { animate: false });
  still.hover('a');
  await act();
  assert.strictEqual(still.style('a').opacity, 1, 'at once');
  assert.strictEqual(still.clock.pending, false);
});

test('a rule under @starting-style is marked and keeps its place in the sheet, nested or not, and what else it holds is the sheet’s', () => {
  const sheet = parseStylesheet(
    '.a { color: red } @starting-style { .a { color: blue }' +
      ' @keyframes k { to { opacity: 0 } } }' +
      '.b { color: red; @starting-style { color: blue } }' +
      '@starting-style x { .c { color: blue } }',
  );
  assert.deepStrictEqual(
    sheet.rules.map((r) => [r.selector, r.starting ?? false]),
    [
      ['.a', false],
      ['.a', true],
      ['.b', false],
      ['.b', true],
    ],
  );
  assert.ok(sheet.rules[0].order < sheet.rules[1].order);
  assert.strictEqual(sheet.keyframes?.[0].name, 'k');
});

test('under a parent whose inherited property is in transition, a child’s transition runs to the value it inherits from the parent’s after-change style', async (t) => {
  // CSS Transitions 1, 3: the after-change style
  const doc = await holding(
    t,
    '<style>#p { color: #000000; transition: color 160ms linear }' +
      '#p.on { color: #ffffff }' +
      '#c { color: #000000; transition: color 160ms linear }' +
      '#p.on #c { color: inherit }</style>' +
      '<div id="p"><span id="c">text</span></div>',
  );
  findById(doc.el.document, 'p')!.attribs.class = 'on';
  doc.el.touchDocument();
  await act();
  await doc.at(animationClock.now() + 80);
  // both from black to white, each half way: the child's to the parent's
  // white, not to the grey the parent is drawn in
  assert.strictEqual(doc.style('c').color, doc.style('p').color);
});

test('a transition of a logical property runs on the physical ones it stands for, by the element’s writing mode and direction', async (t) => {
  // CSS Logical Properties 1, 4
  const doc = await holding(
    t,
    '<style>div { width: 0; height: 0; margin: 0;' +
      ' transition: margin-inline-start 160ms linear, block-size 160ms linear }' +
      '.on { margin-inline-start: 100px; block-size: 100px }' +
      '#b { direction: rtl; writing-mode: vertical-rl }</style>' +
      '<div id="a"></div><div id="b"></div>',
  );
  for (const id of ['a', 'b']) {
    findById(doc.el.document, id)!.attribs.class = 'on';
  }
  doc.el.touchDocument();
  await act();
  await doc.at(animationClock.now() + 80);
  const a = doc.style('a');
  assert.deepStrictEqual(
    [a.height, a.width, a.marginLeft, a.marginRight],
    [50, 0, 50, 0],
    'down the page, from the left',
  );
  const b = doc.style('b');
  assert.deepStrictEqual(
    [b.width, b.height, b.marginBottom, b.marginTop],
    [50, 0, 50, 0],
    'across, from the bottom',
  );
});

test('a starting style is what an element not drawn before transitions from: at the first style, and shown from display: none, but not where it comes to none, nor what no starting rule reaches', async (t) => {
  // CSS Transitions 2, 3.1
  const doc = await holding(
    t,
    '<style>.t { transition: opacity 160ms linear; opacity: 1 }' +
      '@starting-style { .t { opacity: 0 } }' +
      '#n { transition: opacity 160ms linear }' +
      '@starting-style { #gone { display: none; opacity: 0 } }' +
      '#h[hidden] { display: none }' +
      '#c { opacity: .5; transition: opacity 160ms linear }' +
      '#c > p { opacity: 1; transition: opacity 160ms linear }' +
      '@starting-style { #c > p { opacity: 0 } }' +
      '</style><div id="a" class="t">a</div><div id="gone" class="t">x</div>' +
      '<div id="n">n</div><div id="h" class="t" hidden>h</div>' +
      '<div id="c"><p id="cp">c</p></div>',
  );
  assert.strictEqual(doc.style('a').opacity, 0, 'from the starting style');
  assert.strictEqual(doc.style('gone').opacity, 1, 'none where it is none');
  assert.strictEqual(doc.style('n').opacity, 1, 'none where no rule reaches');
  assert.strictEqual(doc.style('cp').opacity, 0, 'a child, its own rule');
  await doc.at(80);
  assert.ok(near(doc.style('a').opacity, 0.5), 'half way');
  await doc.at(400);
  assert.strictEqual(doc.style('a').opacity, 1);
  const h = findById(doc.el.document, 'h')!;
  delete h.attribs.hidden;
  doc.el.touchDocument();
  await act();
  assert.strictEqual(doc.style('h').opacity, 0, 'shown: from its start');
  await doc.at(animationClock.now() + 80);
  assert.ok(near(doc.style('h').opacity, 0.5), 'half way');
});

test('an inherited property in transition is what the element holds inherits, at every frame', async (t) => {
  const doc = await holding(
    t,
    '<style>#a { color: #000000; transition: color 160ms linear }' +
      '#a:hover { color: #ffffff }</style>' +
      '<div id="a"><span id="in">text</span></div>',
  );
  doc.hover('a');
  await doc.at(80);
  const mid = doc.style('a').color;
  assert.notStrictEqual(mid, '#000000');
  assert.notStrictEqual(mid, '#ffffff');
  assert.strictEqual(doc.style('in').color, mid, 'the child at the same frame');
});

test('a transition makes the stacking context an animation of its property would, from its delay to its end: an opacity at 1 is one while it waits to fall', async (t) => {
  // Web Animations 1, 5.6, which CSS transitions are animations under
  const doc = await holding(
    t,
    '<style>#b { width: 40px; height: 20px;' +
      ' transition: opacity 160ms linear 64ms } #b:hover { opacity: .5 }' +
      '</style><div id="b"></div>',
  );
  const stacks = () => stacksLayers(boxOf(doc.el, 'b') as unknown as Box);
  assert.strictEqual(stacks(), false, 'none before');
  doc.hover('b');
  await doc.at(32);
  assert.strictEqual(doc.style('b').opacity, 1, 'in its delay');
  assert.strictEqual(stacks(), true, 'a stacking context for all that');
  await doc.at(240);
  assert.strictEqual(doc.style('b').opacity, 0.5);
  assert.strictEqual(doc.clock.pending, false, 'over');
});

test('a stylesheet that arrives later starts no transition: the change it makes is not one a browser that waits for it shows', async (t) => {
  holdClock(t, animationClock);
  let arrive!: (sheet: { kind: 'stylesheet'; text: string }) => void;
  const late = new Promise<{ kind: 'stylesheet'; text: string }>((r) => {
    arrive = r;
  });
  await renderX11(
    h(
      'box',
      { style: { width: 300, flexDirection: 'column' } },
      h(Html, {
        // linked to after the text, in the body, where a sheet holds no
        // rendering: the document is drawn before it arrives
        source:
          '<style>p { color: #000000; transition: color 1s linear }</style>' +
          '<p id="p">text</p><link rel="stylesheet" href="a.css">',
        partial: false,
        onResource: (r: { kind: string }) =>
          r.kind === 'stylesheet' ? late : null,
        'data-testname': 'doc',
      }),
    ),
    FONTS
      ? { width: 340, height: 300, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  const node = screen.getByTestName('doc') as DrawnNode;
  assert.strictEqual(styleOf(node, 'p').color, '#000000');
  arrive({ kind: 'stylesheet', text: 'p { color: #ff0000 }' });
  await act();
  await act();
  assert.strictEqual(styleOf(node, 'p').color, '#ff0000', 'at once');
});

test('a sheet a script writes is a change like any: an element’s own change in the same refresh still runs, and so does what the sheet changes', async (t) => {
  const doc = await holding(
    t,
    '<style id="s">#b { width: 40px }</style>' +
      '<style>div { height: 10px; transition: width 160ms linear }' +
      '#a { width: 40px }</style><div id="a"></div><div id="b"></div>',
  );
  const after = async (ms: number) => doc.at(animationClock.now() + ms);
  await after(16);
  // as WPT's interpolation harness does: an element's end set, and then
  // a `<style>` of keyframes written before anything is styled again
  const a = findById(doc.el.document, 'a')!;
  a.attribs.style = 'width: 80px';
  const text = findById(doc.el.document, 's')!.children[0] as {
    data: string;
  };
  text.data = '#b { width: 80px } @keyframes k { to { opacity: 0 } }';
  doc.el.touchDocument([
    { type: 'attributes', target: a, attributeName: 'style', oldValue: null },
    { type: 'characterData', target: text as never },
  ]);
  await after(80);
  for (const id of ['a', 'b']) {
    const width = doc.style(id).width as unknown as number;
    assert.ok(width > 45 && width < 75, `${id}: ${width}`);
  }
  await after(160);
  assert.strictEqual(doc.style('a').width, 80);
  assert.strictEqual(doc.style('b').width, 80);
});

test('one under way: turned back, it runs back as far as it came; given a new end, it runs on from where it is; no longer named, it is at its new value at once', () => {
  const base = initialStyle(LOOK, 1);
  base.transitions = parseTransition('opacity 100ms linear')!;
  const at = (opacity: number, transitions = base.transitions) => {
    const s = copyStyle(base);
    s.opacity = opacity;
    s.transitions = transitions;
    return s;
  };
  const tl = new AnimationTimeline();
  const el = {};
  let drawn = at(1);
  const step = (now: number, after: ComputedStyle) => {
    tl.now = now;
    const was = drawn;
    drawn = tl.transition(el, '', after, () => was);
    return drawn.opacity;
  };
  assert.strictEqual(step(0, at(0)), 1, 'from where it was');
  assert.ok(near(step(40, at(0)), 0.6));
  // back where it came from: 0.6 to 1 in 40ms, as far as it had come
  assert.ok(near(step(40, at(1)), 0.6));
  assert.ok(near(step(60, at(1)), 0.8));
  assert.strictEqual(step(80, at(1)), 1, 'back');
  // to a new end, from where it is, in the whole of its duration
  assert.strictEqual(step(100, at(0)), 1);
  assert.ok(near(step(150, at(0)), 0.5));
  assert.ok(near(step(150, at(0.25)), 0.5), 'on from where it is');
  assert.ok(near(step(200, at(0.25)), 0.375));
  // its property no longer named: the new value at once
  const none = parseTransition('none')!;
  assert.strictEqual(step(210, at(0.25, none)), 0.25);
  assert.strictEqual(tl.isLive(el), false);
});

test('a property an animation sets starts no transition, though the animation changes it every frame, nor where an animation starts or stops setting it', async (t) => {
  // CSS Transitions 1, 3: the style before a change has the animations
  // brought up to the time of the change, so what they change is none
  const doc = await holding(
    t,
    '<style>@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      'div { width: 40px; height: 20px; transition: opacity 160ms linear }' +
      '#a { animation: fade 320ms linear infinite }' +
      '#b { opacity: .5; animation: fade 320ms linear infinite }' +
      '#b:hover { animation: none }' +
      '#c { opacity: .5 } #c:hover { animation: fade 320ms linear infinite }' +
      '</style><div id="a"></div><div id="b"></div><div id="c"></div>',
  );
  const transiting = (id: string) =>
    (
      doc.el as unknown as { _timeline: AnimationTimeline }
    )._timeline.transiting(boxOf(doc.el, id).el!);
  await doc.at(48);
  assert.ok(near(doc.style('a').opacity, 0.15), `${doc.style('a').opacity}`);
  await doc.at(96);
  assert.ok(near(doc.style('a').opacity, 0.3), `${doc.style('a').opacity}`);
  assert.strictEqual(transiting('a'), false, 'the animation’s frames are none');
  // an animation that stops setting it leaves its own value, at once
  doc.hover('b');
  await act();
  assert.strictEqual(doc.style('b').opacity, 0.5);
  assert.strictEqual(transiting('b'), false);
  // and one that starts setting it, its first frame
  doc.hover('c');
  await act();
  assert.strictEqual(doc.style('c').opacity, 0);
  assert.strictEqual(transiting('c'), false);
});

test('a transition under way that an animation starts on runs on beneath it, the animation’s value over it, and is where it has got to once the animation stops', () => {
  const base = initialStyle(LOOK, 1);
  base.transitions = parseTransition('opacity 100ms linear')!;
  const at = (opacity: number) => {
    const s = copyStyle(base);
    s.opacity = opacity;
    return s;
  };
  const tl = new AnimationTimeline();
  const el = {};
  const fading = new Set(['opacity']);
  let drawn = at(1);
  const step = (now: number, after: ComputedStyle, animated = false) => {
    tl.now = now;
    const was = drawn;
    drawn = tl.transition(el, '', after, () => was, animated ? fading : null);
    if (animated) noteAnimated(drawn, fading);
    return drawn.opacity;
  };
  assert.strictEqual(step(0, at(0)), 1);
  assert.ok(near(step(40, at(0)), 0.6));
  // an animation of the opacity starts: its value is the element's
  assert.strictEqual(step(50, at(0.9), true), 0.9);
  assert.strictEqual(step(60, at(0.8), true), 0.8, 'its frames, as written');
  // and stops: the transition has run on, to where it is at 70ms of 100
  assert.ok(near(step(70, at(0)), 0.3), `${drawn.opacity}`);
  assert.strictEqual(step(100, at(0)), 0);
  // what an animation leaves as it stops is no change to run from
  step(110, at(0.4), true);
  assert.strictEqual(step(120, at(0)), 0, 'at once');
  assert.strictEqual(tl.isLive(el), false);
});

/** A document whose `#a` fades to .2 on a hover, linearly or as `timing`
 *  says. */
const FADE = (timing = '160ms linear') =>
  '<style>body { margin: 0 } #a { width: 40px; height: 20px;' +
  ` background: red; transition: opacity ${timing} }` +
  ' #a:hover { opacity: .2 }</style><div id="a"></div>';

test('the frame that takes an opacity in transition off 1 restyles it in place: named in will-change on both sides of it, it is a layer of its context either way', async (t) => {
  const doc = await holding(t, FADE());
  doc.hover('a');
  // the change that starts it names the opacity, and builds
  await act();
  const tree = () => (doc.el as unknown as { _tree: unknown })._tree;
  const built = tree();
  await doc.at(16);
  assert.ok(doc.style('a').opacity < 1, `${doc.style('a').opacity}`);
  assert.ok(tree() === built, 'not built again');
});

// --- on a layer of its own ------------------------------------------------------
//
// react-x11's surface presenter on macOS asks for the parts of the document
// it may lift onto layers of their own (`Node.sprites()`), and runs their
// animations in the render server. Nothing asks in this suite: these ask as
// it would and answer as it would, as test/html/animations.test.ts does for
// an animation.

test('a transition a layer can carry is offered as a sprite: from where it starts to where it ends, in its duration, as the document runs it, resting at its end', async (t) => {
  const doc = await holding(t, FADE());
  assert.strictEqual(doc.el.sprites(), null, 'nothing runs yet');
  doc.hover('a');
  await act();
  const sprites = doc.el.sprites();
  assert.strictEqual(sprites?.length, 1);
  const [sprite] = sprites!;
  const [fade] = sprite.animations;
  assert.deepStrictEqual(
    [fade.property, fade.duration, fade.repeat, fade.delay],
    ['opacity', 160, 1, 0],
  );
  // a display's frames, from 1 through half way at half time to a breath
  // short of .2
  const values = fade.values as number[];
  assert.strictEqual(values.length, 11);
  assert.strictEqual(values[0], 1);
  assert.ok(near(values[5], 0.6));
  assert.ok(values[10] > 0.2 && values[10] < 0.21, `${values[10]}`);
  assert.strictEqual(sprite.opacity, 0.2, 'at rest, its end');
  // eased as it runs: ease-in is slow to leave
  const eased = await holding(t, FADE('160ms ease-in'));
  eased.hover('a');
  await act();
  const curve = eased.el.sprites()![0].animations[0].values as number[];
  assert.ok(curve[5] > 0.7, `${curve[5]}`);
});

test('a fade out that hides what it faded once it ends is offered as a sprite: the `visibility` that jumps at the end of a delay is the document’s, once the layer is given back; one that jumps before the fade ends keeps it on the document’s clock', async (t) => {
  // A deck's slide going out fades with `transition: opacity .4s,
  // visibility 0s .6s`, and was turned down for the jump: painted by the
  // document at every frame of its fade.
  const OUT = (jump: string) =>
    '<style>body { margin: 0 } #a { width: 40px; height: 20px;' +
    ' background: red; transition: opacity 160ms linear,' +
    ` visibility 0s ${jump} } #a:hover { opacity: 0; visibility: hidden }` +
    '</style><div id="a"></div>';
  const doc = await holding(t, OUT('160ms'));
  doc.hover('a');
  await act();
  const sprites = doc.el.sprites();
  assert.strictEqual(sprites?.length, 1, 'offered');
  const [fade] = sprites![0].animations;
  assert.deepStrictEqual([fade.property, fade.duration], ['opacity', 160]);
  const early = await holding(t, OUT('64ms'));
  early.hover('a');
  await act();
  assert.strictEqual(early.el.sprites(), null, 'hidden before it has faded');
});

test('a turn beside a transition no layer carries, which begins once the turn is over, is offered as a sprite, and given back when the layer says it ended; one that begins sooner keeps it on the document’s clock', async (t) => {
  // Zen Garden 219's sidebar flattens in a second and then moves down
  const OUT = (delay: string) =>
    '<style>body { margin: 0 } #a { position: absolute; top: 0; width: 40px;' +
    ' height: 20px; background: red; transition: transform 160ms linear,' +
    ` top 160ms linear ${delay} }` +
    ' #a:hover { transform: rotate(90deg); top: 40px }</style>' +
    '<div id="a"></div>';
  const doc = await holding(t, OUT('160ms'));
  doc.hover('a');
  await act();
  const sprites = doc.el.sprites();
  assert.strictEqual(sprites?.length, 1, 'offered while `top` waits');
  const [turn] = sprites!;
  assert.deepStrictEqual(
    turn.animations.map((a) => a.property),
    ['transform'],
  );
  doc.el.spritesLifted(new Set([turn.key]));
  doc.el.spriteAnimationEnded(turn.key, turn.animations[0].id, true);
  assert.strictEqual(doc.el.sprites(), null, 'given back');
  doc.el.spritesLifted(new Set());
  await doc.at(240);
  assert.strictEqual(boxOf(doc.el, 'a').y, 20, 'moved by the document');
  const early = await holding(t, OUT('64ms'));
  early.hover('a');
  await act();
  assert.strictEqual(early.el.sprites(), null, 'moves before it has turned');
});

test('a part a frame turns down for a moment keeps the frames sampled for it: offered again, it takes them as they are', async (t) => {
  // A deck's title slide fades as the next slide comes in, and the tokens
  // floating on it were no part for the frames between: offered again
  // once the slide was on a layer, each sampled its six seconds again, a
  // third of a second at the click.
  const doc = await holding(
    t,
    '<style>@keyframes fade { from { opacity: .2 } to { opacity: 1 } }' +
      'body { margin: 0 } #p { padding-top: 10px }' +
      '#p:hover { filter: blur(1px) }' +
      '#a { width: 40px; height: 20px; background: red;' +
      ' animation: fade 6s linear infinite }</style>' +
      '<div id="p"><div id="a"></div></div>',
  );
  await doc.at(16);
  const offered = () =>
    (doc.el.sprites() ?? []).find((part) =>
      part.animations.some((a) => a.property === 'opacity'),
    );
  const before = offered();
  assert.ok(before, 'offered');
  doc.hover('p');
  await act();
  assert.strictEqual(offered(), undefined, 'turned down under a filter');
  doc.hover(null);
  await act();
  const again = offered();
  assert.ok(again, 'offered again');
  assert.ok(
    again!.animations[0].values === before!.animations[0].values,
    'not sampled again',
  );
});

test('a transition in its delay is offered already, its delay ahead, the layer holding where it starts until then as the document does', async (t) => {
  const doc = await holding(t, FADE('160ms linear 64ms'));
  doc.hover('a');
  await act();
  const [sprite] = doc.el.sprites()!;
  const [fade] = sprite.animations;
  assert.strictEqual(fade.delay, 64);
  assert.strictEqual((fade.values as number[])[0], 1);
  await doc.at(32);
  const [again] = doc.el.sprites()!;
  assert.ok(again.animations[0].values === fade.values, 'not sampled again');
  assert.strictEqual(again.animations[0].delay, 32, 'from the new now');
});

test('a lifted transition is no frame of the document’s; given back, it is drawn where it has got to', async (t) => {
  const doc = await holding(t, FADE());
  doc.hover('a');
  await act();
  const [sprite] = doc.el.sprites()!;
  assert.strictEqual(doc.clock.pending, true, 'its frames are the clock’s');
  doc.el.spritesLifted(new Set([sprite.key]));
  assert.strictEqual(doc.clock.pending, false, 'and not now it is lifted');
  // a timer of our own, so that time can pass with nothing of the
  // document's waiting on it
  const step = animationClock.arm(() => {}, 1000);
  t.after(() => animationClock.disarm(step));
  await doc.at(80);
  assert.strictEqual(doc.style('a').opacity, 1, 'not restyled while lifted');
  doc.el.spritesLifted(new Set());
  assert.ok(near(doc.style('a').opacity, 0.6), `${doc.style('a').opacity}`);
});

test('a lifted transition turned back asks for the frame that hands its layer the way back: a new animation, from where it had come to, in as much of its duration', async (t) => {
  const doc = await holding(t, FADE());
  doc.hover('a');
  await act();
  const [sprite] = doc.el.sprites()!;
  doc.el.spritesLifted(new Set([sprite.key]));
  const step = animationClock.arm(() => {}, 1000);
  t.after(() => animationClock.disarm(step));
  await doc.at(80);
  const asked = t.mock.method(doc.el, 'spritesChanged');
  doc.hover(null);
  await act();
  assert.ok(asked.mock.callCount() > 0, 'a frame asked for');
  const [back] = doc.el.sprites()!;
  assert.strictEqual(back.key, sprite.key, 'the same layer');
  const [fade] = back.animations;
  assert.notStrictEqual(fade.id, sprite.animations[0].id, 'a new animation');
  assert.deepStrictEqual([fade.duration, fade.delay], [80, 0]);
  const values = fade.values as number[];
  assert.ok(near(values[0], 0.6), `${values[0]}`);
  assert.ok(values.at(-1)! > 0.99 && values.at(-1)! < 1);
  assert.strictEqual(back.opacity, 1);
});

test('a transition the render server ran to its end is not offered again', async (t) => {
  const doc = await holding(t, FADE());
  doc.hover('a');
  await act();
  const [sprite] = doc.el.sprites()!;
  doc.el.spritesLifted(new Set([sprite.key]));
  doc.el.spriteAnimationEnded(sprite.key, sprite.animations[0].id, true);
  assert.strictEqual(doc.el.sprites(), null);
});

test('a transform in transition is offered as matrices, and goes on one layer with an animation of the opacity; what a layer cannot carry stays on the document’s clock: a colour, a jump at the end of a delay', async (t) => {
  const doc = await holding(
    t,
    '<style>@keyframes fade { from { opacity: .2 } to { opacity: 1 } }' +
      'body { margin: 0 } div { width: 40px; height: 20px; background: red }' +
      '#a { animation: fade 1s infinite; transition: transform 160ms linear }' +
      '#a:hover { transform: translateX(80px) }' +
      '#b { margin-top: 40px; transition: background-color 160ms }' +
      '#b:hover { background-color: blue }' +
      '#c { margin-top: 40px; transition: opacity 0s 64ms }' +
      '#c:hover { opacity: .2 }</style>' +
      '<div id="a"></div><div id="b"></div><div id="c"></div>',
  );
  doc.hover('a');
  await act();
  const [sprite] = doc.el.sprites()!;
  const [fade, slide] = sprite.animations;
  assert.deepStrictEqual(
    [fade.property, fade.repeat, slide.property, slide.duration, slide.repeat],
    ['opacity', Infinity, 'transform', 160, 1],
  );
  const matrices = slide.values as number[][];
  assert.deepStrictEqual(matrices[0], [1, 0, 0, 1, 0, 0]);
  assert.ok(near(matrices[5][4], 40, 1e-6), `${matrices[5]}`);
  assert.strictEqual(sprite.transform[4], 80, 'at rest, its end');
  for (const id of ['b', 'c']) {
    doc.hover(id);
    await act();
    const ys = (doc.el.sprites() ?? []).map((p) => p.rect.y);
    assert.ok(
      !ys.includes(
        (doc.el as unknown as DrawnNode).abs.y + boxOf(doc.el, id).y,
      ),
      `#${id} not offered`,
    );
  }
});

test('a panel turned out of the plane is a part with no animation, and a transition of its turn goes on the same layer as `matrix3d()` frames that put it where the document draws it, from where it was; turned back into the plane, it is the document’s, as Zen Garden 219’s panels are on a hover', async (t) => {
  const doc = await holding(
    t,
    '<style>body { margin: 0 } #s { perspective: 400px; padding: 20px }' +
      '#w { width: 80px; height: 40px; background: red;' +
      ' transform: rotateY(40deg); transition: transform 160ms linear }' +
      '#w:hover { transform: rotateY(0) scale(1.2) }</style>' +
      '<div id="s"><div id="w"></div></div>',
  );
  const [still, ...more] = doc.el.sprites()!;
  assert.strictEqual(more.length, 0);
  assert.deepStrictEqual(still.animations, [], 'still');
  assert.ok(samePoints(layerCorners(still), drawnCorners(doc.el, 'w')));
  const abs = (doc.el as unknown as DrawnNode).abs;
  const box = boxOf(doc.el, 'w');
  doc.el.setHover(abs.x + box.x + 40, abs.y + box.y + 20);
  await act();
  const [turning] = doc.el.sprites()!;
  assert.strictEqual(turning.key, still.key, 'the same layer');
  const [turn] = turning.animations;
  assert.deepStrictEqual(
    [turn.property, turn.duration, turn.repeat],
    ['transform', 160, 1],
  );
  const frames = turn.values as number[][];
  assert.ok(frames.every((m) => m.length === 16));
  assert.ok(
    samePoints(layerCorners(turning, frames[0]), layerCorners(still)),
    'from where it was',
  );
  await doc.at(48);
  assert.ok(
    samePoints(layerCorners(turning, frames[3]), drawnCorners(doc.el, 'w')),
  );
  // its end is in the plane, 1.2 times the size: drawn through a matrix of
  // the plane, which the document does as cheaply as any
  await doc.at(176);
  assert.strictEqual(doc.el.sprites(), null);
});

/** A card of two faces back to back in `#i`'s 3D rendering context, its
 *  back hidden, that a hover turns round (melbcss's "tap to flip"), or turns
 *  part way, with `transform-style` as `style` says. */
const FLIP = (turn: string, style = 'preserve-3d') =>
  '<style>body { margin: 0 } #c { perspective: 1200px; padding: 20px }' +
  `#i { position: relative; height: 60px; transform-style: ${style};` +
  ' transition: transform 160ms linear }' +
  `#i:hover { transform: rotateY(${turn}) }` +
  '#i span { position: absolute; inset: 0; backface-visibility: hidden }' +
  '#f { background: lime } #b { background: red; transform: rotateY(180deg) }' +
  '</style><div id="c"><div id="i"><span id="f"></span>' +
  '<span id="b"></span></div></div>';

test('a box that holds a 3D rendering context, and a box sorted in one, is no part: a layer is a flat picture, and a card turned round on one showed its front mirrored, where the document shows its back', async (t) => {
  // flat, its faces drawn in its plane: a layer turns that as the
  // document does, so this is what the test would see lifted
  const flat = await holding(t, FLIP('180deg', 'flat'));
  flat.hover('i');
  await act();
  assert.strictEqual(flat.el.sprites()?.length, 1, 'a flat one is lifted');
  // the card in its 3D rendering context, on the way round and at rest
  // part way round, which a still part would carry
  for (const turn of ['180deg', '40deg']) {
    const doc = await holding(t, FLIP(turn));
    doc.hover('i');
    await act();
    assert.strictEqual(doc.el.sprites(), null, `turning to ${turn}`);
    await doc.at(176);
    assert.strictEqual(doc.el.sprites(), null, `at rest at ${turn}`);
  }
  // nor is a face sorted in it alone, turned towards the viewer and seen
  // in the context's perspective
  const face = await holding(
    t,
    FLIP('0deg')
      .replace(
        '#f { background: lime }',
        '#f { background: lime; transform: rotateY(30deg) }',
      )
      .replace('<span id="b"></span>', ''),
  );
  assert.strictEqual(face.el.sprites(), null, 'a face');
});

test('box-shadow runs between two lists: the shorter padded with shadows of nothing, the colours mixed as `color` mixes them, and a pair inset at one end and not the other goes over whole', async (t) => {
  // CSS Backgrounds 3, 7.2: what the all-designs page's cards do as they
  // are hovered, a small shadow becoming a glow of three — which went over
  // at once, a list of one and a list of three having nothing between
  const one = { x: 0, y: 3, blur: 2, spread: 0, inset: false };
  const glow = { x: 0, y: 0, blur: 40, spread: 4, inset: false };
  const half = interpolateField(
    'boxShadow',
    [{ ...one, color: '#000000' }],
    [
      { ...glow, color: '#18a0ca' },
      { ...glow, blur: 10, color: 'rgba(24, 160, 202, 0.5)' },
    ],
    0.5,
  );
  assert.deepStrictEqual(half, [
    { x: 0, y: 1.5, blur: 21, spread: 2, color: '#0c5065', inset: false },
    // from nothing, in transparent: the hue all the way, fading in
    {
      x: 0,
      y: 0,
      blur: 5,
      spread: 2,
      color: 'rgba(24, 160, 202, 0.25)',
      inset: false,
    },
  ]);
  // `none` is the empty list, and a blur that overshoots stops at nothing
  assert.deepStrictEqual(
    interpolateField('boxShadow', null, [{ ...one, color: '#000' }], -0.5),
    [{ x: 0, y: -1.5, blur: 0, spread: 0, color: 'transparent', inset: false }],
  );
  assert.strictEqual(
    interpolateField(
      'boxShadow',
      [{ ...one, color: '#000' }],
      [{ ...one, inset: true, color: '#000' }],
      0.5,
    ),
    undefined,
  );
  // and a document runs it: half way through the card's hover, the glow
  // half grown
  const doc = await holding(t, CARD());
  doc.hover('a');
  await doc.at(80);
  const shadows = doc.style('a').boxShadow!;
  assert.strictEqual(shadows.length, 2);
  assert.ok(Math.abs(shadows[0].blur - 21) < 1, `${shadows[0].blur}`);
});

/** A card as the Zen Garden's all-designs page has one: a rounded box
 *  that clips what it holds, whose small shadow becomes a glow as it is
 *  hovered, with a border colour that changes beside it. */
const CARD = (more = '') =>
  '<style>body { margin: 0; background: #fff }' +
  ' #a { margin: 80px; width: 100px; height: 60px; border: 1px solid #ccc;' +
  ' border-radius: 8px; overflow: hidden; box-shadow: 0 3px 2px rgba(0, 0, 0, .1) }' +
  ' #a:hover { border-color: #e5ede8; transform: scale(1.01) translateY(-1px);' +
  ' box-shadow: 0 0 40px rgba(24, 160, 202, .25), 0 0 10px rgba(24, 160, 202, .5);' +
  ` transition: all 160ms linear }${more}</style><div id="a"></div>`;

type ShadowSprite = {
  key: string;
  rect: { x: number; y: number; width: number; height: number };
  rectRadius: number;
  paint?: unknown;
  shadows: { blur?: number; x?: number; y?: number; color: number[] }[];
  animations: {
    property: string;
    shadow?: number;
    values: unknown[];
    duration: number;
    delay: number;
  }[];
};

test("a box's shadows in transition beside what no layer carries are offered as a part that is its shadows alone: each frame's, padded as CSS pads a list, resting where the transition ends", async (t) => {
  const doc = await holding(t, CARD());
  assert.strictEqual(doc.el.sprites(), null, 'nothing runs yet');
  doc.hover('a');
  await act();
  const sprites = doc.el.sprites() as unknown as ShadowSprite[] | null;
  assert.strictEqual(sprites?.length, 1);
  const [part] = sprites!;
  assert.strictEqual(part.paint, undefined, 'nothing painted');
  // its border box with no transform, and its corners
  const abs = (doc.el as unknown as DrawnNode).abs;
  assert.deepStrictEqual(part.rect, {
    x: abs.x + 80,
    y: abs.y + 80,
    width: 102,
    height: 62,
  });
  assert.strictEqual(part.rectRadius, 8);
  // where the transition leaves them, the glow first
  const rest = part.shadows.map((s) => [s.blur, s.x ?? 0, s.y ?? 0]);
  assert.ok(near(rest[0][0]!, 40, 0.1) && near(rest[1][0]!, 10, 0.1));
  assert.deepStrictEqual(
    part.shadows.map((s) => s.color.map((c) => Math.round(c * 1000) / 1000)),
    [
      [0.094, 0.627, 0.792, 0.25],
      [0.094, 0.627, 0.792, 0.5],
    ],
  );
  const runs = new Map(
    part.animations.map((a) => [`${a.property}${a.shadow ?? ''}`, a]),
  );
  assert.deepStrictEqual(
    [...runs.keys()].sort(),
    [
      'shadowBlur0',
      'shadowBlur1',
      'shadowColor0',
      'shadowColor1',
      'shadowOffset0',
      'transform',
    ],
    'what changes, and nothing that does not',
  );
  for (const a of runs.values()) {
    assert.deepStrictEqual([a.duration, a.delay], [160, 0]);
  }
  // from the small shadow, and the second from nothing, as CSS pads it
  const blur = runs.get('shadowBlur0')!.values as number[];
  assert.strictEqual(blur[0], 2);
  assert.ok(near(blur[5], 21, 0.5), `${blur[5]}`);
  assert.strictEqual((runs.get('shadowBlur1')!.values as number[])[0], 0);
  assert.deepStrictEqual(
    (runs.get('shadowColor1')!.values as number[][])[0],
    [0, 0, 0, 0],
  );
  assert.deepStrictEqual(
    (runs.get('shadowOffset0')!.values as number[][])[0],
    [0, 3],
  );
  // over at its end: the document's again
  await doc.at(176);
  assert.strictEqual(doc.el.sprites(), null);
});

metric(
  "a box's shadows on a layer are no paint and no damage of the document's: a frame of the box repaints its border box, and the glow is the layer's",
  async (t) => {
    const doc = await holding(t, CARD());
    doc.hover('a');
    await act();
    const [part] = doc.el.sprites() as unknown as ShadowSprite[];
    const abs = (doc.el as unknown as DrawnNode).abs;
    // 8px right of the box, in the glow
    const at = { x: 80 + 102 + 8, y: 110 };
    const pixel = (shot: Uint8ClampedArray) => {
      const i = (at.y * abs.width + at.x) * 4;
      return [shot[i], shot[i + 1], shot[i + 2]];
    };
    await doc.at(80);
    const drawn = pixel(await rebuilt(doc.result, doc.el));
    assert.ok(drawn[0] < 250, `the document draws the glow: ${drawn}`);
    doc.el.spritesLifted(new Set([part.key]));
    const lifted = pixel(await rebuilt(doc.result, doc.el));
    assert.deepStrictEqual(lifted, [255, 255, 255], 'the page under it');
    // what a frame of the box repaints: its border box, through its
    // transform, and not the glow's reach
    const node = doc.el as unknown as {
      invalidate(all: boolean, rect: unknown, why: string): void;
    };
    const rects: { x: number; y: number; width: number; height: number }[] = [];
    const invalidate = node.invalidate;
    node.invalidate = function (this: unknown, all, rect, why) {
      if (rect && typeof rect === 'object') rects.push(rect as never);
      return invalidate.call(this, all, rect, why);
    };
    try {
      await doc.at(112);
    } finally {
      node.invalidate = invalidate;
    }
    assert.ok(rects.length > 0, 'the frame repainted the box');
    for (const r of rects) {
      assert.ok(
        r.width < 120 && r.height < 80,
        `no wider than the box: ${JSON.stringify(r)}`,
      );
    }
  },
);

test("what the document paints after the box within its shadows' reach keeps them the document's", async (t) => {
  // a box painted later, positioned as the card is, 20px under it: in
  // the glow's reach
  const doc = await holding(
    t,
    CARD(
      ' #b { position: relative; margin-top: -60px; width: 20px;' +
        ' height: 10px; background: #000 }',
    ) + '<div id="b"></div>',
  );
  doc.hover('a');
  await act();
  assert.strictEqual(doc.el.sprites(), null);
});

test('an inset shadow, an outline, corners that are not one circle each, what is drawn past the border box and a fade keep a box’s shadows the document’s', async (t) => {
  const cases = [
    ' #a:hover { box-shadow: inset 0 0 10px #000 }',
    ' #a:hover { outline: 2px solid #000 }',
    ' #a { border-top-left-radius: 20px 6px }',
    ' #a { overflow: visible } #a::before { content: ""; display: block;' +
      ' width: 140px; height: 4px; background: #000 }',
    ' #a:hover { opacity: .9 }',
  ];
  for (const more of cases) {
    const doc = await holding(t, CARD(more));
    doc.hover('a');
    await act();
    assert.strictEqual(doc.el.sprites(), null, more);
    cleanup();
  }
});

/** A palette to make an initial style from, every colour its own. */
const LOOK = {
  color: '#010101',
  fontFamily: 'sans-serif',
  fontSize: 14,
  monoFamily: 'monospace',
  linkColor: '#020202',
  borderColor: '#030303',
  mutedColor: '#040404',
  background: '#050505',
  colorScheme: 'light' as const,
  surface: '#060606',
  controlPadY: 4,
  controlBorder: 1,
  controlRadius: 4,
};

metric(
  'a ::before of display: contents runs its transitions and its animations from its own style',
  async (t) => {
    // what its text is set in is less than its style, and a transition is
    // from its style: from the box's, the opacity it has no box to fade would
    // start from 1 at every build
    const doc = await holding(
      t,
      '<style>@keyframes f { from { color: #000000 } to { color: #0000ff } }' +
        '#a::before { content: "x"; display: contents; color: #000000;' +
        ' opacity: .5; transition: color 100ms linear, opacity 100ms linear }' +
        '#a.on::before { color: #ff0000 }' +
        '#b::before { content: "y"; display: contents;' +
        ' animation: f 100ms linear infinite }</style>' +
        '<p id="a">a</p><p id="b">b</p>',
    );
    const generated = (id: string) => {
      type Generated = { pseudo: string | null; children: Generated[] };
      const box = boxOf(doc.el, id) as unknown as Generated;
      return box.children.find((c) => c.pseudo === 'before') as unknown as {
        style: ComputedStyle;
      };
    };
    const running = () =>
      doc.el
        .cssAnimationsOf(null, true)
        .map((a) => [a.pseudo, a.name, a.duration, a.iterations]);
    assert.deepStrictEqual(running(), [['::before', 'f', 100, Infinity]]);
    await doc.at(50);
    // somewhere between its ends, a frame's worth from half way
    const part = (color: string, at: number) =>
      Number.parseInt(color.slice(at, at + 2), 16);
    const halfWay = (value: number) => value > 96 && value < 160;
    assert.ok(halfWay(part(generated('b').style.color, 5)));
    const a = findById(doc.el.document, 'a')!;
    a.attribs.class = 'on';
    doc.el.touchDocument();
    await doc.at(100);
    assert.ok(halfWay(part(generated('a').style.color, 1)));
    // from the box's style it would be fading from 1, at every build
    const timeline = (doc.el as unknown as { _timeline: AnimationTimeline })
      ._timeline;
    assert.deepStrictEqual(
      [...timeline.transitsOf(a, 'before')!.keys()],
      ['color'],
    );
    await doc.at(300);
    assert.strictEqual(generated('a').style.color, '#ff0000');
  },
);

test('`display` runs with allow-discrete: a box going to `none` is kept to the end of the run, with what runs beside it', async (t) => {
  const doc = await holding(
    t,
    '<style>#w{padding:10px;height:200px}#a{height:50px;' +
      'transition:display 160ms allow-discrete,opacity 160ms linear}' +
      '#w:hover #a{display:none;opacity:0}</style>' +
      '<div id="w"><div id="a">a</div></div>',
  );
  const shown = () => {
    try {
      return doc.style('a');
    } catch {
      return null;
    }
  };
  doc.hover('w');
  await doc.at(animationClock.now() + 80);
  assert.strictEqual(shown()?.display, 'block', 'held while it runs');
  assert.ok(shown()!.opacity < 1, 'and the fade with it');
  await doc.at(animationClock.now() + 240);
  assert.strictEqual(shown(), null, 'gone at its end');
});

test("a mask's image goes over half way under allow-discrete, and a transition of its positions leaves its other lists where they are", async (t) => {
  // CSS Transitions 2, 3.1; WPT's mask-image-interpolation: `mask-image` in
  // transition was no transition at all, and a mask's lists are one field,
  // so a size changed beside the positions stopped them
  const doc = await holding(
    t,
    '<style>div { width: 40px; height: 20px; mask-size: 8px 8px; mask-position: 0 0;' +
      ' mask-image: linear-gradient(red, red) }' +
      '#a { transition: mask-image 160ms linear allow-discrete }' +
      '#a:hover { mask-image: linear-gradient(red, blue); mask-size: 4px 4px }' +
      '#b { transition: mask-size 160ms linear, mask-position 160ms linear }' +
      '#b:hover { mask-position: 10px 0; mask-repeat: no-repeat }' +
      '#c { transition: mask-size 160ms linear }' +
      '#c:hover { mask-position: 10px 0 }</style>' +
      '<div id="a"></div><div id="b"></div><div id="c"></div>',
  );
  const read = (id: string) => {
    const mask = doc.style(id).mask!;
    return [
      mask.imageTexts[0]!.includes('blue'),
      mask.sizes[0],
      mask.positions[0][0],
      mask.repeats[0],
    ];
  };
  doc.hover('a');
  await doc.at(32);
  const before = read('a');
  assert.strictEqual(before[0], false, 'the image it had');
  assert.deepStrictEqual(before[1], [4, 4], 'the size it has now');
  await doc.at(128);
  assert.strictEqual(read('a')[0], true, 'over half way');
  await doc.at(320);
  doc.hover('b');
  await act();
  const start = animationClock.now();
  await doc.at(start + 80);
  const [, , x, repeat] = read('b');
  assert.ok((x as number) > 0 && (x as number) < 10, `the positions run: ${x}`);
  assert.deepStrictEqual(repeat, doc.style('b').mask!.repeats[0]);
  assert.notDeepStrictEqual(repeat, read('c')[3], 'what none runs on is now');
  doc.hover('c');
  await act();
  assert.strictEqual(read('c')[2], 10, 'none of a list no transition names');
});

test('a registered custom property runs as its syntax, and a property reading it with var() runs with it, on the element and what inherits it', async (t) => {
  const doc = await holding(
    t,
    '<style>@property --w { syntax: "<length>"; inherits: true; initial-value: 40px }' +
      '@property --c { syntax: "<color>"; inherits: false; initial-value: rgb(0, 0, 0) }' +
      '@property --i { syntax: "<custom-ident>"; inherits: false; initial-value: a }' +
      '#a { width: var(--w); height: 10px; transition: --w 160ms linear, --c 160ms linear, --i 160ms linear }' +
      '#a:hover { --w: 120px; --c: rgb(200, 100, 0); --i: b }' +
      '#b { width: var(--w); height: 4px }</style>' +
      '<div id="a"><div id="b"></div></div>',
  );
  doc.hover('a');
  await act();
  await doc.at(80);
  const a = doc.style('a');
  assert.strictEqual(a.custom?.get('--w'), '80px');
  assert.strictEqual(a.custom?.get('--c'), 'rgb(100, 50, 0)');
  assert.strictEqual(a.width, 80, 'what reads it with var() runs with it');
  assert.strictEqual(doc.style('b').width, 80, 'and what inherits it');
  // a syntax that does not interpolate goes over at once
  assert.strictEqual(a.custom?.get('--i'), 'b');
  await doc.at(176);
  assert.strictEqual(doc.style('a').width, 120);
  assert.strictEqual(doc.clock.pending, false, 'over');
});

test('an lh measures the line height in transition, as an em measures the font size', async (t) => {
  // CSS Transitions 1, 3: the transition origin is a cascade origin, so
  // what reads the line height reads the one drawn; WPT's
  // line-height-lh-transition, where the width stayed at either end
  const doc = await holding(
    t,
    '<style>#t { width: 20lh; height: 10px; line-height: 10px;' +
      ' transition: line-height 160ms linear }' +
      ' #t.on { line-height: 20px }</style><div id="t"></div>',
  );
  const el = findById(doc.el.document, 't')!;
  el.attribs.class = 'on';
  doc.el.touchDocument([
    { type: 'attributes', target: el, attributeName: 'class', oldValue: '' },
  ]);
  await doc.at(80);
  const width = doc.style('t').width as number;
  assert.ok(width > 200 && width < 400, `running: ${width}`);
  await doc.at(176);
  assert.strictEqual(doc.style('t').width, 400, 'at its end');
});

test('a custom property in transition from or to an attr() is attr()-tainted all the way, so an if() it chooses a URL by reaches none', async (t) => {
  // CSS Values 5, 8.7.2; WPT's attr-security-transition and
  // attr-security-transition-interpolated
  const doc = await holding(
    t,
    '<style>@property --n { syntax: "<number>"; inherits: false; initial-value: 0 }' +
      '#a, #b { --n: 0; transition: --n 160ms linear; height: 10px;' +
      ' background-image: if(style(--n >= 1): url(x.png); else: none) }' +
      '#a.on { --n: attr(data-n type(<number>)) } #b.on { --n: 42 }</style>' +
      '<div id="a" data-n="42"></div><div id="b"></div>',
  );
  for (const id of ['a', 'b']) {
    const el = findById(doc.el.document, id)!;
    el.attribs.class = 'on';
    doc.el.touchDocument([
      { type: 'attributes', target: el, attributeName: 'class', oldValue: '' },
    ]);
  }
  await doc.at(80);
  const n = Number(doc.style('a').custom?.get('--n'));
  assert.ok(n > 1 && n < 42, `running: ${n}`);
  assert.strictEqual(doc.style('a').backgroundImage, null, 'tainted');
  // the same run from a value written as it is chooses its URL
  assert.ok(doc.style('b').backgroundImage, 'untainted');
  await doc.at(176);
  assert.strictEqual(doc.style('a').backgroundImage, null, 'at its end');
});

test('what an attr() and an animation make stays marked through an animation, a transition to the same value and an image-set()', async (t) => {
  // CSS Values 5, 8.7.2 and CSS Custom Properties 1, 3; WPT's
  // attr-security-animation, attr-security-transition-retarget-taint,
  // attr-security-image-set and ident-function-taint-animation
  const url = (name: string): string => `url(${name}.png)`;
  const doc = await holding(
    t,
    '<style>@property --n { syntax: "<number>"; inherits: false; initial-value: 0 }' +
      '@keyframes hold { to { --n: 0 } } @keyframes name { from, to { --s: foo } }' +
      // what the animation adds nothing to is the element's own
      '.n { --n: attr(data-n type(<number>)); animation: hold 100s linear paused;' +
      ` background-image: if(style(--n >= 40): ${url('x')}; else: none) }` +
      '#b { --n: 42 }' +
      // to the value it has, by way of an attribute
      '#c { --n: 42; transition: --n 100s;' +
      ` background-image: if(style(--n: 42): ${url('x')}; else: none) }` +
      '#c.on { --n: min(attr(data-n type(<number>)), 42) }' +
      // an attribute picks no option, and may colour one
      `#d { background-image: image-set(${url('x')} attr(data-r type(<resolution>)), ${url('y')} 2x) }` +
      `#e { background-image: image-set(${url('x')} 1x type(attr(data-t)), ${url('y')} 2x) }` +
      `#f { background-image: image-set(${url('x')} 1x,` +
      ' linear-gradient(attr(data-c type(<color>)), black) 2x) }' +
      // and no animation is named by what one set
      '#g { animation: name 100s paused both } #h { --d: ident(var(--s)); animation-name: var(--d, none) }' +
      '#i { --d: foo; animation-name: var(--d, none) }</style>' +
      '<div id="a" class="n" data-n="42"></div><div id="b" class="n"></div>' +
      '<div id="c" data-n="99"></div><div id="d" data-r="1x"></div>' +
      '<div id="e" data-t="image/png"></div><div id="f" data-c="red"></div>' +
      '<div id="g"><div id="h"></div><div id="i"></div></div>',
  );
  const image = (id: string): boolean => !!doc.style(id).backgroundImage;
  assert.strictEqual(Number(doc.style('a').custom?.get('--n')), 42);
  assert.deepStrictEqual([...'abcdef'].map(image), [
    false,
    true,
    true,
    false,
    false,
    true,
  ]);
  const el = findById(doc.el.document, 'c')!;
  el.attribs.class = 'on';
  doc.el.touchDocument([
    { type: 'attributes', target: el, attributeName: 'class', oldValue: '' },
  ]);
  await doc.at(32);
  assert.strictEqual(Number(doc.style('c').custom?.get('--n')), 42);
  assert.strictEqual(image('c'), false);
  assert.strictEqual(doc.style('h').custom?.get('--d'), 'foo');
  assert.deepStrictEqual(
    ['h', 'i'].map((id) => doc.style(id).animations?.names),
    [[null], ['foo']],
  );
});

test('an unregistered custom property in a discrete transition from no value holds no value through its first half, where the cascade threw on it', async (t) => {
  // WPT's attr-security-transition-2: an attr() of `type(<url>)` is no
  // value, its guaranteed-invalid value, and a transition from it under
  // allow-discrete ran from that, which the cascade read as a keyword
  const doc = await holding(
    t,
    '<style>#a { --w: attr(data-leak type(<url>)); background-image: var(--w);' +
      ' transition: --w 160ms allow-discrete; height: 10px }' +
      '#a.on { --w: url("data:,harmless") }</style>' +
      `<div id="a" data-leak='url("private")'></div>`,
  );
  const el = findById(doc.el.document, 'a')!;
  el.attribs.class = 'on';
  doc.el.touchDocument([
    { type: 'attributes', target: el, attributeName: 'class', oldValue: '' },
  ]);
  await doc.at(32);
  assert.strictEqual(doc.style('a').custom?.get('--w') ?? null, null);
  assert.strictEqual(doc.style('a').backgroundImage, null, 'no value');
  await doc.at(176);
  assert.strictEqual(
    doc.style('a').custom?.get('--w'),
    'url("data:,harmless")',
  );
});

test('an element taken out of the document and put back, and a ::before that comes to generate no box, have no transition left', async (t) => {
  const doc = await holding(
    t,
    '<style>.t { margin-left: 100px; transition: margin-left 160ms linear }' +
      ' .t.on { margin-left: 200px } #a::before { content: "x";' +
      ' margin-left: 0; transition: margin-left 160ms linear }' +
      ' #a.on::before { margin-left: 100px } #a.off::before { content: none }' +
      '</style><div id="p"><div id="m" class="t">m</div></div><div id="q">' +
      '</div><div id="a">a</div>',
  );
  const m = findById(doc.el.document, 'm')!;
  m.attribs.class = 't on';
  doc.el.touchDocument([
    { type: 'attributes', target: m, attributeName: 'class', oldValue: 't' },
  ]);
  await doc.at(80);
  const midway = doc.style('m').marginLeft;
  assert.ok(midway !== 200, `running: ${midway}`);
  // moved to another parent: cancelled, and at its end at once
  const p = findById(doc.el.document, 'p')!;
  const q = findById(doc.el.document, 'q')!;
  p.children.splice(p.children.indexOf(m), 1);
  q.children.push(m);
  m.parent = q;
  doc.el.touchDocument([
    { type: 'childList', target: p, addedNodes: [], removedNodes: [m] },
    { type: 'childList', target: q, addedNodes: [m], removedNodes: [] },
  ]);
  await act();
  assert.strictEqual(doc.style('m').marginLeft, 200);
  const a = findById(doc.el.document, 'a')!;
  a.attribs.class = 'on';
  doc.el.touchDocument();
  await doc.at(160);
  a.attribs.class = 'on off';
  doc.el.touchDocument();
  await doc.at(240);
  assert.strictEqual(doc.clock.pending, false, 'nothing left to run');
});

test('an element moved by a move keeps its transition running where it is put', async (t) => {
  // DOM 4.2.3, "move" (`moveBefore`): no removing steps, so nothing is
  // cancelled; what a removal and an insertion do is the test above
  const doc = await holding(
    t,
    '<style>.t { margin-left: 100px; transition: margin-left 160ms linear }' +
      ' .t.on { margin-left: 200px }</style><div id="p"><div id="m"' +
      ' class="t">m</div></div><div id="q"></div>',
  );
  const m = findById(doc.el.document, 'm')!;
  m.attribs.class = 't on';
  doc.el.touchDocument([
    { type: 'attributes', target: m, attributeName: 'class', oldValue: 't' },
  ]);
  await doc.at(80);
  const midway = doc.style('m').marginLeft as number;
  assert.ok(midway > 100 && midway < 200, `running: ${midway}`);
  const p = findById(doc.el.document, 'p')!;
  const q = findById(doc.el.document, 'q')!;
  p.children.splice(p.children.indexOf(m), 1);
  q.children.push(m);
  m.parent = q;
  doc.el.touchDocument([
    markMove({
      type: 'childList',
      target: p,
      addedNodes: [],
      removedNodes: [m],
    }),
    markMove({
      type: 'childList',
      target: q,
      addedNodes: [m],
      removedNodes: [],
    }),
  ]);
  await act();
  const moved = doc.style('m').marginLeft as number;
  assert.ok(moved > 100 && moved < 200, `still running: ${moved}`);
  await doc.at(240);
  assert.strictEqual(doc.style('m').marginLeft, 200);
});

test('a font size in transition is the size an em of the element measures, and a height in transition reaches the children that inherit it', async (t) => {
  // the transition origin is a cascade origin: `width: 2em` is two of the
  // font size drawn, not the one it runs to (CSS Transitions 1, 3)
  const doc = await holding(
    t,
    '<style>#a { font-size: 10px; width: 2em; height: 10px;' +
      ' transition: font-size 160ms linear } #a:hover { font-size: 20px }' +
      ' #o { height: 40px; transition: height 160ms linear }' +
      ' #o:hover { height: 0 } #o div { height: inherit }</style>' +
      '<div id="a">a</div><div id="o"><div><div id="i">x</div></div></div>',
  );
  doc.hover('a');
  await act();
  await doc.at(80);
  assert.ok(near(doc.style('a').fontSize, 15), `${doc.style('a').fontSize}`);
  assert.ok(near(doc.style('a').width as number, 30), 'two of the 15px drawn');
  await doc.at(176);
  assert.ok(near(doc.style('a').width as number, 40));
  doc.hover('o');
  await act();
  await doc.at(260);
  const half = doc.style('i').height as number;
  assert.ok(half > 0 && half < 40, `follows its parent's: ${half}`);
  await doc.at(400);
  assert.strictEqual(doc.style('i').height, 0, 'and ends where it ends');
});

test('a transition between colours runs in Oklab where either end is no legacy sRGB colour, and reads as an oklab()', async (t) => {
  // CSS Color 4, 12.4: a mix keeps a form of its own, so it and an `rgb()`
  // interpolate in Oklab, premultiplied, and so does a `color()`
  const doc = await holding(
    t,
    '<style>#a { color: black; height: 10px;' +
      ' background-color: color-mix(in srgb, white 50%, currentcolor);' +
      ' transition: background-color 160ms linear }' +
      ' #a:hover { background-color: rgb(0, 255, 0) }' +
      ' #b { height: 10px; background-color: #000;' +
      ' transition: background-color 160ms linear }' +
      ' #b:hover { background-color: #fff }</style>' +
      '<div id="a">a</div><div id="b">b</div>',
  );
  doc.hover('a');
  await act();
  await doc.at(80);
  const a = doc.style('a');
  assert.match(
    String(a.backgroundColorSource),
    /^oklab\(0\.73\d+ -0\.11\d+ 0\.08\d+\)$/,
  );
  assert.strictEqual(
    parseColor(String(a.backgroundColorSource)),
    a.backgroundColor,
  );
  await doc.at(400);
  assert.strictEqual(doc.style('a').backgroundColor, '#00ff00');
  // two legacy colours stay in sRGB, with no form of their own
  doc.hover('b');
  await act();
  await doc.at(animationClock.now() + 80);
  const b = doc.style('b');
  assert.strictEqual(b.backgroundColorSource, null);
  assert.strictEqual(b.backgroundColor, '#808080');
});

/** The builds `el` makes while `step` runs: a frame's (`_rebuildFrame`) and
 *  any other (`_invalidate` with the boxes stale). */
async function buildsIn(
  el: ReturnType<typeof view>,
  step: () => Promise<void>,
): Promise<number> {
  const node = el as unknown as {
    _invalidate(stale: number, ...rest: unknown[]): void;
    _rebuildFrame(...rest: unknown[]): void;
  };
  const invalidate = node._invalidate;
  const rebuildFrame = node._rebuildFrame;
  let builds = 0;
  node._invalidate = function (stale: number, ...rest: unknown[]) {
    if (stale >= 2) builds += 1;
    return invalidate.call(this, stale, ...rest);
  };
  node._rebuildFrame = function (...rest: unknown[]) {
    builds += 1;
    return rebuildFrame.apply(this, rest);
  };
  try {
    await step();
  } finally {
    node._invalidate = invalidate;
    node._rebuildFrame = rebuildFrame;
  }
  return builds;
}

metric(
  'a transition of opacity and transform on a box out of the flow starts and ends with no build, its z-index and what will-change its run names changing in place, to the pixels a build draws',
  async (t) => {
    // the melbcss deck's slides: an absolute card fades and slides in as
    // its toggle is checked, `z-index: auto` to 1, and out again. What the
    // run names in `will-change` comes and goes as it starts and ends, and
    // each start and end built the slide's boxes and laid the page out —
    // and so did the end of a button's lift, a box in the flow whose
    // transform and what its run names went together
    const doc = await holding(
      t,
      '<style>html { background: #fff } body { margin: 0; font: 14px sans-serif }' +
        '#page { position: relative; height: 160px; background: #eee }' +
        '#s { position: absolute; left: 30px; top: 30px; width: 160px;' +
        ' height: 90px; padding: 8px; background: #c00; color: #fff;' +
        ' border-radius: 8px; box-shadow: 0 10px 20px #0008;' +
        ' opacity: .3; transform: translateX(60px) scale(.9);' +
        ' transition: opacity 160ms linear, transform 160ms linear }' +
        '#page:hover #s { z-index: 1; opacity: 1; transform: none }' +
        '#k { position: absolute; left: 10px; top: 40px; width: 20px;' +
        ' height: 20px; background: #00c; z-index: 2 }' +
        '#o { position: absolute; left: 90px; top: 60px; width: 200px;' +
        ' height: 40px; background: #0a0 }' +
        '#b { width: 60px; height: 20px; background: #880;' +
        ' transition: transform 160ms linear }' +
        '#page:hover #b { transform: translateY(-6px) }</style>' +
        '<div id="page"><p>flow text</p><div id="b"><i>b</i></div>' +
        '<div id="s">a slide <span id="k"></span></div>' +
        '<div id="o"></div></div>',
    );
    const steps: [string, () => Promise<void>][] = [
      [
        'the pointer comes',
        async () => {
          doc.hover('page');
          await act();
        },
      ],
      ['its run', () => doc.at(animationClock.now() + 80)],
      ['its end', () => doc.at(animationClock.now() + 160)],
      [
        'the pointer goes',
        async () => {
          doc.hover(null);
          await act();
        },
      ],
      ['its run back', () => doc.at(animationClock.now() + 80)],
      ['the end of that', () => doc.at(animationClock.now() + 160)],
    ];
    const drawn: Uint8ClampedArray[] = [];
    for (const [what, step] of steps) {
      const tree = treeOf(doc.el);
      const builds = await buildsIn(doc.el, step);
      assert.strictEqual(builds, 0, `${what} built the boxes`);
      assert.ok(treeOf(doc.el) === tree, `${what} built the boxes`);
      const frame = await snapshot(doc.result, doc.el);
      assert.strictEqual(
        bytesApart(frame, await rebuilt(doc.result, doc.el)),
        0,
        `${what} drew what a build does`,
      );
      drawn.push(frame);
    }
    assert.strictEqual(doc.clock.pending, false, 'over');
    // the slide came over the green box as it was given its z-index, and
    // went back under it
    assert.ok(bytesApart(drawn[0], drawn[2]) > 0, 'it moved');
    assert.ok(bytesApart(drawn[2], drawn[5]) > 0, 'and back');
  },
);

metric(
  'a transition that ends a box being a stacking context, as what its run names goes, hands what it held below its flow and over it to its context, to the pixels a build draws',
  async (t) => {
    // in place, the box kept the lists of layers it had as a context
    // (`stackLayers`, `hoistNegative`), and drew them a second time
    const doc = await holding(
      t,
      '<style>html { background: #fff } body { margin: 0 }' +
        '#p { margin: 20px; width: 100px; height: 60px; background: #ddd;' +
        ' opacity: .5; transition: opacity 160ms linear }' +
        '#page:hover #p { opacity: 1 }' +
        '#n, #c { position: absolute; width: 60px; height: 60px }' +
        '#n { left: 50px; top: 50px; background: #c00; z-index: -1 }' +
        '#c { left: 90px; top: 30px; background: rgba(0, 0, 200, .5) }' +
        '</style><div id="page"><div id="p"><div id="n"></div>' +
        '<div id="c"></div></div></div>',
    );
    const steps: [string, () => Promise<void>][] = [
      [
        'the pointer comes',
        async () => {
          doc.hover('page');
          await act();
        },
      ],
      ['its end', () => doc.at(animationClock.now() + 200)],
    ];
    for (const [what, step] of steps) {
      const builds = await buildsIn(doc.el, step);
      assert.strictEqual(builds, 0, `${what} built the boxes`);
      const frame = await snapshot(doc.result, doc.el);
      assert.strictEqual(
        bytesApart(frame, await rebuilt(doc.result, doc.el)),
        0,
        `${what} drew what a build does`,
      );
    }
    assert.strictEqual(doc.style('p').opacity, 1);
  },
);

/** A document where hovering `#a` gives it `hover`, with the box `inner`
 *  in it: what a build draws, and built where `built` says — where what the
 *  hover makes of `#a` places `inner` against another box. */
async function heldOnHover(
  t: TestContext,
  hover: string,
  inner: string,
  built: boolean,
) {
  const doc = await holding(
    t,
    '<style>html { background: #fff } body { margin: 0 }' +
      '#a { margin: 20px 0 0 60px; width: 80px; height: 40px;' +
      ' background: #ddd }' +
      `#a:hover { ${hover} }` +
      `#i { width: 20px; height: 20px; background: #c00; ${inner} }` +
      '</style><div id="a"><div id="i"></div></div>',
  );
  const before = await snapshot(doc.result, doc.el);
  const builds = await buildsIn(doc.el, async () => {
    doc.hover('a');
    await act();
  });
  assert.strictEqual(builds > 0, built, built ? 'taken in place' : 'built');
  const frame = await snapshot(doc.result, doc.el);
  assert.strictEqual(
    bytesApart(frame, await rebuilt(doc.result, doc.el)),
    0,
    'what a build draws',
  );
  assert.ok(bytesApart(before, frame) > 0, 'nothing moved');
}

const ABSOLUTE = 'position: absolute; left: 0; bottom: 0';
const FIXED = 'position: fixed; right: 0; top: 0';

metric(
  'what will-change names that makes a box the containing block of an absolute box in it builds the boxes, as the box it is placed against changes',
  (t) => heldOnHover(t, 'will-change: transform', ABSOLUTE, true),
);

metric(
  'what will-change names that makes a box the containing block of a fixed box in it builds the boxes, as the box it is placed against changes',
  (t) => heldOnHover(t, 'will-change: transform', FIXED, true),
);

metric(
  'a transform that makes a box in the flow the containing block of an absolute box in it builds the boxes',
  (t) => heldOnHover(t, 'transform: translateX(4px)', ABSOLUTE, true),
);

metric(
  'a transform that makes a box in the flow the containing block of a fixed box in it builds the boxes',
  (t) => heldOnHover(t, 'transform: translateX(4px)', FIXED, true),
);

metric(
  'what will-change names over a background fixed to the viewport restyles in place, the background scrolling with the box at the paint that reads it',
  (t) =>
    heldOnHover(
      t,
      'will-change: transform',
      'background: linear-gradient(#c00, #00c) fixed',
      false,
    ),
);
