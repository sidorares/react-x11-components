// <Html> — animations: `@keyframes`, `animation` and its longhands, the
// values an animation passes through as it runs, and what one leaves on a
// style where none runs.
import { afterEach, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert';
import type { DrawnNode } from 'react-x11';
import { act, cleanup, renderX11, screen } from 'react-x11/test';
import { parseStylesheet } from '../../src/html/css/parse.js';
import {
  NO_ANIMATIONS,
  animationLonghand,
  ease,
  easingSpecified,
  easingText,
  parseAnimation,
  parseEasing,
  parseTime,
  progressAt,
} from '../../src/html/css/animation.js';
import type { Timing } from '../../src/html/css/animation.js';
import { TIME_LARGEST } from '../../src/html/css/calc.js';
import { blend } from '../../src/html/css/color.js';
import { readEffect } from '../../src/html/css/scripted.js';
import {
  addField,
  interpolateField,
  interpolateTransforms,
} from '../../src/html/css/interpolate.js';
import {
  parseRotate,
  parseTransform,
  primitiveSolid,
} from '../../src/html/css/transform.js';
import type { Turn } from '../../src/html/css/transform.js';
import {
  interpolateMatrix4,
  multiply4,
  perspective4,
  rotate4,
  translate4,
} from '../../src/html/css/transform3d.js';
import {
  NO_MASK,
  NOUGHT_PERCENT,
  animatedFields,
} from '../../src/html/css/style.js';
import type {
  ClipPath,
  ComputedStyle,
  MaskLayers,
} from '../../src/html/css/style.js';
import {
  HtmlViewNode as ViewNode,
  animationClock,
} from '../../src/html/node.js';
import { Cascade } from '../../src/html/css/cascade.js';
import { cssomTransform } from '../../src/html/computed.js';
import {
  timelineTriggersOf,
  triggerActive,
  viewEdgeAt,
} from '../../src/html/css/triggers.js';
import type { RangeName } from '../../src/html/css/triggers.js';
import type { DocumentSprite } from '../../src/html/sprites.js';
import {
  fixedToViewport,
  inkWalked,
  ownBounds,
  stacksLayers,
} from '../../src/html/paint.js';
import type { Box } from '../../src/html/layout/boxes.js';
import type { HtmlViewNode } from '../../src/html/node.js';
import { SpriteStore } from '../../src/html/surfaces.js';
import { Html } from '../../src/index.js';
import { holdClock } from '../held-clock.js';
import { setPopoverOpen, shadowRootOf } from '../../src/html/dom.js';
import type { Element } from 'domhandler';
import {
  FONTS,
  boxOf,
  drawnCorners,
  findById,
  h,
  layerCorners,
  metric,
  paneOf,
  render,
  renderScrolled,
  render2x,
  samePoints,
  snapshot,
  treeOf,
  view,
} from './harness.js';
import { cssomStyle } from '../../src/html/computed.js';
import type { LaidBox } from './harness.js';

afterEach(cleanup);

/** A document drawn with its animations at rest: each as it stands once
 *  it has run one iteration at no length. */
const rest = (source: string) => render(source, 400, { animate: false });

/** The computed style of the element with `id`. */
function styleOf(node: Parameters<typeof view>[0], id: string): ComputedStyle {
  return (boxOf(view(node), id) as unknown as { style: ComputedStyle }).style;
}

test('@keyframes is read into its frames', () => {
  const sheet = parseStylesheet(
    '@keyframes slide {' +
      ' from { top: -500px; opacity: 1 !important }' +
      ' 20%, 40.5% { top: 50%; animation-timing-function: ease-in;' +
      ' animation-duration: 3s; transition: none }' +
      ' 120% { top: 0 }' +
      ' to { top: 10px } }' +
      '@-webkit-keyframes "quoted name" { to { color: red } }' +
      '@-moz-keyframes slide { to { top: 1px } }' +
      '@keyframes none { to { top: 1px } }' +
      '@keyframes two words { to { top: 1px } }' +
      'p { color: blue }',
  );
  const keyframes = sheet.keyframes ?? [];
  assert.deepStrictEqual(
    keyframes.map((k) => [k.name, k.prefixed]),
    [
      ['slide', false],
      ['quoted name', true],
    ],
  );
  const [slide] = keyframes;
  // a frame's `!important` declaration is ignored, and so is a frame whose
  // selector is no offset; the animation's own properties are not a
  // frame's, but for the easing it takes to the next one
  assert.deepStrictEqual(
    slide.frames.map((f) => ({
      offsets: f.offsets,
      props: f.declarations.map((d) => `${d.prop}: ${d.value}`),
      easing: f.easing,
    })),
    [
      { offsets: [0], props: ['top: -500px'], easing: null },
      { offsets: [0.2, 0.405], props: ['top: 50%'], easing: 'ease-in' },
      { offsets: [1], props: ['top: 10px'], easing: null },
    ],
  );
  // the style rule after them is still read
  assert.strictEqual(sheet.rules.length, 1);
});

test('the animation shorthand reads its longhands in any order', () => {
  const marquee = parseAnimation('marquee 15s infinite linear')!;
  assert.deepStrictEqual(marquee.names, ['marquee']);
  assert.deepStrictEqual(marquee.durations, [15000]);
  assert.deepStrictEqual(marquee.iterations, [Infinity]);
  assert.deepStrictEqual(marquee.easings, [{ type: 'linear' }]);
  assert.deepStrictEqual(marquee.fillModes, ['none']);

  // the first time is the duration and the second the delay
  const timed = parseAnimation('1s -250ms slide, .5s fade both')!;
  assert.deepStrictEqual(timed.names, ['slide', 'fade']);
  assert.deepStrictEqual(timed.durations, [1000, 500]);
  assert.deepStrictEqual(timed.delays, [-250, 0]);
  assert.deepStrictEqual(timed.fillModes, ['none', 'both']);

  // a keyword is its longhand's first, and only then a name: `none` is a
  // fill mode, and a second `ease` names the animation
  const none = parseAnimation('none')!;
  assert.deepStrictEqual(none.names, [null]);
  assert.deepStrictEqual(none.fillModes, ['none']);
  const named = parseAnimation('ease ease 2 reverse paused forwards')!;
  assert.deepStrictEqual(named.names, ['ease']);
  assert.deepStrictEqual(named.iterations, [2]);
  assert.deepStrictEqual(named.directions, ['reverse']);
  assert.deepStrictEqual(named.playStates, ['paused']);
  assert.deepStrictEqual(named.fillModes, ['forwards']);
  assert.deepStrictEqual(parseAnimation('1s forwards slide')!.names, ['slide']);

  // `auto` is the duration, and a time after it the delay; a duration left
  // out is `auto` too (CSS Animations 2, 3.2)
  const auto = parseAnimation('anim auto linear, b 1s, c auto 2s')!;
  assert.deepStrictEqual(auto.durations, ['auto', 1000, 'auto']);
  assert.deepStrictEqual(auto.delays, [0, 0, 2000]);
  assert.deepStrictEqual(parseAnimation('c')!.durations, ['auto']);

  // what is none: three times, a negative duration, two names, `inherit`
  // inside a list, an empty item
  for (const bad of [
    '1s 2s 3s a',
    '-1s a',
    'a b',
    'a, inherit',
    'a,,b',
    '1s 3px',
  ]) {
    assert.strictEqual(parseAnimation(bad), null, bad);
  }
});

test('a longhand sets its own list, and the others keep theirs', () => {
  let a = parseAnimation('a 1s, b 2s')!;
  a = animationLonghand(a, 'durations', '9s')!;
  a = animationLonghand(a, 'delays', '.1s, 200ms')!;
  assert.deepStrictEqual(a.names, ['a', 'b']);
  assert.deepStrictEqual(a.durations, [9000]);
  assert.deepStrictEqual(a.delays, [100, 200]);
  assert.deepStrictEqual(
    animationLonghand(NO_ANIMATIONS, 'names', 'none, x')!.names,
    [null, 'x'],
  );
  assert.strictEqual(animationLonghand(a, 'durations', '-1s'), null);
  assert.strictEqual(animationLonghand(a, 'delays', '0'), null);
  assert.strictEqual(animationLonghand(a, 'iterations', '-1'), null);
  assert.strictEqual(animationLonghand(a, 'fillModes', 'forward'), null);
  assert.strictEqual(animationLonghand(a, 'names', 'initial'), null);
});

test('a time is in seconds or milliseconds, and calc() adds them', () => {
  assert.strictEqual(parseTime('2s'), 2000);
  assert.strictEqual(parseTime('150MS'), 150);
  assert.strictEqual(parseTime('calc(1s + 100ms)'), 1100);
  assert.strictEqual(parseTime('0'), null);
  assert.strictEqual(parseTime('2'), null);
});

test('a calculation in an easing, a time and a count is held to what it may be, and reads back simplified', () => {
  const em = (token: string): number | null => {
    const m = /^(-?[\d.]+)(em|px)$/.exec(token);
    return m ? Number(m[1]) * (m[2] === 'em' ? 16 : 1) : null;
  };
  // each value, what it computes to, and what `el.style` keeps
  for (const [value, computed, specified] of [
    ['step-start', 'steps(1, start)', 'steps(1, start)'],
    ['steps( 2, end )', 'steps(2)', 'steps(2)'],
    ['steps(2, jump-start)', 'steps(2, jump-start)', 'steps(2, jump-start)'],
    ['steps(calc(-10), start)', 'steps(1, start)', 'steps(calc(-10), start)'],
    ['steps(calc(5 / 2), start)', 'steps(3, start)', 'steps(calc(2.5), start)'],
    [
      'steps(calc(2 + sign(2em - 1px)))',
      'steps(3)',
      'steps(calc(2 + sign(2em - 1px)))',
    ],
    [
      'cubic-bezier(calc(-2), calc(0.7 / 2), calc(1.5), 0)',
      'cubic-bezier(0, 0.35, 1, 0)',
      'cubic-bezier(calc(-2), calc(0.35), calc(1.5), 0)',
    ],
    ['linear(0% 0, 100% 1)', 'linear(0 0%, 1 100%)', 'linear(0 0%, 1 100%)'],
    [
      'linear(0 calc(50% - 50%), 1 calc(50% + 50%))',
      'linear(0 0%, 1 100%)',
      'linear(0 calc(0%), 1 calc(100%))',
    ],
    [
      'linear(0, 1, 0, 1)',
      'linear(0 0%, 1 33.333333%, 0 66.666667%, 1 100%)',
      'linear(0, 1, 0, 1)',
    ],
  ]) {
    const easing = parseEasing(value, em);
    assert.ok(easing, value);
    assert.strictEqual(easingText(easing), computed, value);
    assert.strictEqual(easingSpecified(value), specified, value);
  }
  for (const value of [
    'linear(0% 1 50%, 1)',
    'linear(0 0% 100%)',
    'linear(0 calc(50px - 50%), 0)',
    'steps(calc(0/0), jump-none)',
  ]) {
    assert.strictEqual(parseEasing(value, em), null, value);
  }
  assert.strictEqual(parseTime('calc(10s - 5s * sign(1em - 1px))', em), 5000);
  // an infinity below nought, by the nought the sign comes to
  assert.strictEqual(
    parseTime('calc(1s / (-1 * sign(1em - 16px)))', em),
    -TIME_LARGEST,
  );
  assert.deepStrictEqual(
    animationLonghand(NO_ANIMATIONS, 'durations', 'calc(1s - 2s)')!.durations,
    [0],
  );
  assert.deepStrictEqual(
    animationLonghand(NO_ANIMATIONS, 'iterations', 'calc(3 * sign(1em))', em)!
      .iterations,
    [3],
  );
});

test('easing functions: keywords, cubic-bezier(), steps() and linear()', () => {
  assert.deepStrictEqual(parseEasing('ease-out'), {
    type: 'cubic',
    x1: 0,
    y1: 0,
    x2: 0.58,
    y2: 1,
  });
  assert.deepStrictEqual(parseEasing('cubic-bezier(0.1, -0.6, 0.2, 1.5)'), {
    type: 'cubic',
    x1: 0.1,
    y1: -0.6,
    x2: 0.2,
    y2: 1.5,
  });
  // an x outside the interval is no time
  assert.strictEqual(parseEasing('cubic-bezier(1.1, 0, 0, 1)'), null);
  assert.deepStrictEqual(parseEasing('steps(4)'), {
    type: 'steps',
    count: 4,
    position: 'jump-end',
  });
  assert.deepStrictEqual(parseEasing('step-start'), {
    type: 'steps',
    count: 1,
    position: 'start',
  });
  assert.deepStrictEqual(parseEasing('steps(2, start)'), {
    type: 'steps',
    count: 2,
    position: 'start',
  });
  assert.strictEqual(parseEasing('steps(1, jump-none)'), null);
  assert.strictEqual(parseEasing('steps(1.5)'), null);
  // the inputs a linear() leaves out are placed: the ends at 0 and 1, an
  // input under one before it raised to it, and the rest spread between
  assert.deepStrictEqual(parseEasing('linear(0, 0.25 75%, 0.5 50%, 0.9, 1)'), {
    type: 'points',
    points: [
      { input: 0, output: 0 },
      { input: 0.75, output: 0.25 },
      { input: 0.75, output: 0.5 },
      { input: 0.875, output: 0.9 },
      { input: 1, output: 1 },
    ],
  });
  assert.deepStrictEqual(parseEasing('linear(0, 1 20% 80%)'), {
    type: 'points',
    points: [
      { input: 0, output: 0 },
      { input: 0.2, output: 1 },
      { input: 0.8, output: 1 },
    ],
  });
  assert.strictEqual(parseEasing('linear(0)'), null);
  assert.strictEqual(parseEasing('bounce'), null);
});

test('an animation that fills forwards leaves the frame it ends on', async () => {
  // what Chrome holds a page at with every animation run at no length,
  // which is how the Zen Garden bench captures it
  const { node } = await rest(
    '<style>' +
      '@keyframes show { from { opacity: 0 } 50% { color: blue }' +
      ' to { opacity: .5; margin-left: 2em } }' +
      '#forwards { animation: show 1s forwards; font-size: 10px }' +
      '#both { animation: show 1s 2s infinite both }' +
      '#none { animation: show 1s }' +
      '#backwards { animation: show 1s backwards }' +
      '#reverse { animation: show 1s reverse forwards }' +
      '#alternate { animation: show 1s alternate-reverse forwards }' +
      '#missing { animation: nothing 1s forwards }' +
      '</style>' +
      '<p id="forwards">x</p><p id="both">x</p><p id="none">x</p>' +
      '<p id="backwards">x</p><p id="reverse">x</p><p id="alternate">x</p>' +
      '<p id="missing">x</p>',
  );
  const style = (id: string) => styleOf(node, id);
  for (const id of ['forwards', 'both']) {
    assert.strictEqual(style(id).opacity, 0.5, id);
    // an em in a frame is the element's own
    assert.strictEqual(style(id).marginLeft, 2 * style(id).fontSize, id);
  }
  assert.strictEqual(style('forwards').marginLeft, 20);
  // nothing else, and the frame between is no frame it ends on
  for (const id of ['none', 'backwards', 'missing']) {
    assert.strictEqual(style(id).opacity, 1, id);
    assert.strictEqual(style(id).marginLeft, 0, id);
  }
  assert.strictEqual(style('forwards').color, style('none').color);
  // played backwards, it ends on its `from`
  for (const id of ['reverse', 'alternate']) {
    assert.strictEqual(style(id).opacity, 0, id);
    assert.strictEqual(style(id).marginLeft, 0, id);
  }
});

test('an animation is over the author’s declarations and under their !important ones', async () => {
  const { node } = await rest(
    '<style>' +
      '@keyframes a { to { opacity: .25; z-index: 3 } }' +
      '@keyframes b { to { opacity: .5 } }' +
      '#over { opacity: .9; z-index: 9 !important;' +
      ' animation: a 1s forwards, b 1s forwards; position: relative }' +
      '#order { animation: b 1s forwards, a 1s forwards }' +
      '</style>' +
      '<p id="over" style="opacity: .8">x</p><p id="order">x</p>',
  );
  // over a rule and the inline style, and the later animation over the
  // earlier; under an !important
  assert.strictEqual(styleOf(node, 'over').opacity, 0.5);
  assert.strictEqual(styleOf(node, 'over').zIndex, 9);
  assert.strictEqual(styleOf(node, 'order').opacity, 0.25);
});

test('which @keyframes a name finds', async () => {
  const { node } = await rest(
    '<style>' +
      // the last of a name, but that a prefixed rule never replaces one
      // that is not, wherever it comes
      '@keyframes k { to { opacity: .1 } }' +
      '@keyframes k { to { opacity: .2 } }' +
      '@-webkit-keyframes k { to { opacity: .3 } }' +
      '@-webkit-keyframes w { to { opacity: .3 } }' +
      '@-webkit-keyframes w { to { opacity: .4 } }' +
      // one whose media do not hold is none
      '@keyframes m { to { opacity: .5 } }' +
      '@media (max-width: 100px) { @keyframes m { to { opacity: .6 } } }' +
      // a later layer over an earlier, and no layer over any
      '@layer one, two;' +
      '@keyframes l { to { opacity: .7 } }' +
      '@layer two { @keyframes l { to { opacity: .8 } } }' +
      '@layer one { @keyframes l { to { opacity: .9 } } }' +
      '@layer two { @keyframes n { to { opacity: .8 } } }' +
      '@layer one { @keyframes n { to { opacity: .9 } } }' +
      // the frames at one offset merge, a later one's over an earlier
      '@keyframes merged { to { opacity: .1; z-index: 2 } 100% { opacity: .2 } }' +
      '#k { animation: k 1s forwards } #w { animation: w 1s forwards }' +
      '#m { animation: m 1s forwards } #l { animation: l 1s forwards }' +
      '#n { animation: n 1s forwards }' +
      '#merged { animation: merged 1s forwards; position: relative }' +
      '</style>' +
      '<p id="k">x</p><p id="w">x</p><p id="m">x</p><p id="l">x</p>' +
      '<p id="n">x</p><p id="merged">x</p>',
  );
  const opacity = (id: string) => styleOf(node, id).opacity;
  assert.strictEqual(opacity('k'), 0.2);
  assert.strictEqual(opacity('w'), 0.4);
  assert.strictEqual(opacity('m'), 0.5);
  assert.strictEqual(opacity('l'), 0.7);
  assert.strictEqual(opacity('n'), 0.8);
  assert.strictEqual(opacity('merged'), 0.2);
  assert.strictEqual(styleOf(node, 'merged').zIndex, 2);
});

test('each longhand of the animation inherits and resets on its own', async () => {
  const { node } = await rest(
    '<style>' +
      '@keyframes a { to { opacity: .5 } }' +
      '#outer { animation: a 1s forwards }' +
      '#inner { -webkit-animation-name: a; animation-fill-mode: inherit }' +
      '#reset { animation: a 1s forwards; animation-fill-mode: initial }' +
      '</style>' +
      '<div id="outer"><p id="inner">x</p></div><p id="reset">x</p>',
  );
  // not inherited: the outer's opacity is its own, and the inner's comes
  // of its own animation, its fill mode taken from the outer
  assert.strictEqual(styleOf(node, 'inner').opacity, 0.5);
  assert.deepStrictEqual(styleOf(node, 'inner').animations.durations, ['auto']);
  assert.strictEqual(styleOf(node, 'reset').opacity, 1);
});

test('a design that cycles its panels shows them as they are without one', async () => {
  // Zen Garden 219: every panel is hidden, and an infinite animation that
  // fills nothing makes each visible in turn
  const { node } = await rest(
    '<style>' +
      '@keyframes slider { from { visibility: visible; top: -500px }' +
      ' 1% { visibility: visible; top: 50% } 20% { visibility: hidden }' +
      ' to { visibility: hidden; top: 50% } }' +
      '#panel { visibility: hidden; animation: slider 100s infinite linear }' +
      '</style><div id="panel">x</div>',
  );
  assert.strictEqual(styleOf(node, 'panel').visibility, 'hidden');
  assert.deepStrictEqual(styleOf(node, 'panel').animations.names, ['slider']);
});

// --- running -------------------------------------------------------------------

/**
 * A document whose animations run on a held clock: `at(ms)` takes the frames
 * up to that time, a frame each 16 ms, and lets the document draw what they
 * restyled.
 */
async function running(
  t: TestContext,
  source: string,
  width = 400,
  how: typeof render = render,
) {
  const clock = holdClock(t, animationClock);
  const { node, result } = await how(source, width);
  const el = view(node);
  let time = 0;
  return {
    node,
    result,
    el,
    clock,
    style: (id: string) => styleOf(node, id),
    async at(ms: number) {
      while (time + 16 <= ms) {
        time += 16;
        if (!(await clock.frame())) break;
      }
      time = ms;
      await act();
    },
  };
}

/** `render`, in a pane 200px tall that scrolls the document. */
async function inPane(
  source: string,
  width = 400,
  props: Record<string, unknown> = {},
) {
  const result = await renderX11(
    h(
      'box',
      {
        'data-testname': 'pane',
        style: { width, height: 200, overflow: 'scroll' },
      },
      h(Html, { source, partial: false, 'data-testname': 'doc', ...props }),
    ),
    FONTS
      ? { width: width + 40, height: 300, fonts: FONTS }
      : { backend: 'mock' as const },
  );
  return { result, node: screen.getByTestName('doc') as DrawnNode };
}

test('an animation runs its frames as time passes, and is over at its end', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      '#a { animation: fade 160ms linear; opacity: .8 }</style>' +
      '<p id="a">x</p>',
  );
  assert.strictEqual(doc.style('a').opacity, 0);
  await doc.at(80);
  assert.strictEqual(doc.style('a').opacity, 0.5);
  await doc.at(160);
  // filling nothing, it leaves the element's own value
  assert.strictEqual(doc.style('a').opacity, 0.8);
  assert.strictEqual(doc.clock.pending, false, 'no frame is asked for');
});

test('a logical property in a @keyframes runs on the physical ones it stands for by the element’s writing mode and direction, and meets them in one track', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes grow { from { block-size: 0; margin-inline-start: 0 }' +
      ' to { block-size: 100px; margin-inline-start: 100px } }' +
      '@keyframes mixed { from { block-size: 200px } to { height: 300px } }' +
      'div { width: 0; height: 0; animation: grow 160ms linear }' +
      '#b { direction: rtl; writing-mode: vertical-rl }' +
      '#c { animation-name: mixed }</style>' +
      '<div id="a"></div><div id="b"></div><div id="c"></div>',
  );
  await doc.at(80);
  const a = doc.style('a');
  assert.deepStrictEqual(
    [a.height, a.width, a.marginLeft, a.marginRight],
    [50, 0, 50, 0],
    'down the page, from the left',
  );
  // in vertical-rl the block axis runs across, and a right-to-left line
  // starts at the bottom
  const b = doc.style('b');
  assert.deepStrictEqual(
    [b.width, b.height, b.marginBottom, b.marginTop],
    [50, 0, 50, 0],
    'across, from the bottom',
  );
  // block-size at 0 and height at 1 are one track of height between them
  assert.strictEqual(doc.style('c').height, 250);
});

test('a shorthand in a frame is its longhands, and one that goes over half-way leaves the rest to run', async (t) => {
  // CSS Animations 1, 3: a longhand of `font` that goes over as its
  // declaration set the whole `font` again, over the line height that ran
  const doc = await running(
    t,
    '<style>@keyframes f { from { font: 100px/100px serif } to { font: 20px/40px monospace } }' +
      '@keyframes b { from { border: 10px solid #000000 } to { border: 30px dashed #640000 } }' +
      '#f { animation: f 160ms linear } #b { animation: b 160ms linear }</style>' +
      '<p id="f">x</p><p id="b">x</p>',
  );
  await doc.at(48);
  const font = doc.style('f');
  assert.deepStrictEqual(
    [font.fontSize, font.lineHeight, font.fontFamilyText],
    [76, 82, 'serif'],
  );
  const border = doc.style('b');
  assert.deepStrictEqual(
    [border.borderTopWidth, border.borderTopStyle, border.borderTopColor],
    [16, 'solid', '#1e0000'],
  );
  await doc.at(128);
  assert.deepStrictEqual(
    [doc.style('f').fontSize, doc.style('f').fontFamilyText],
    [36, 'monospace'],
  );
  assert.deepStrictEqual(
    [doc.style('b').borderLeftWidth, doc.style('b').borderLeftStyle],
    [26, 'dashed'],
  );
});

test('a weight stops at the ends of its range where an easing overshoots or a sum passes them', () => {
  // WPT's css-fonts/animations/font-weight-composition
  const weight = (from: number, to: number, q: number) =>
    interpolateField('fontWeight', from, to, q);
  assert.deepStrictEqual(
    [weight(600, 1000, 1.5), weight(100, 900, -1), weight(100, 900, 0.5)],
    [1000, 1, 500],
  );
});

test('a script’s keyframe puts a longhand over a shorthand and a physical property over a logical one, whatever order their names come in', () => {
  const effect = readEffect(
    JSON.stringify([
      '',
      [
        [
          0,
          'linear',
          [
            ['bottom', '1px'],
            ['height', '2px'],
            ['inset', '3px'],
            ['margin', '4px'],
            ['margin-inline', '5px'],
            ['margin-inline-start', '6px'],
            ['block-size', '7px'],
          ],
        ],
      ],
      [0, 0, 'none', 0, 1, 1000, 'normal', 'linear', 'replace', 'replace'],
    ]),
  )!;
  assert.deepStrictEqual(
    effect.rule.frames[0].declarations.map((d) => d.prop),
    [
      // logical shorthands, then physical, then the longhands so
      'margin-inline',
      'inset',
      'margin',
      'margin-inline-start',
      'block-size',
      'bottom',
      'height',
    ],
  );
});

test('an animation starts at the paint that first shows it, however long before that its style was worked out', async (t) => {
  // A page that reads the style of what it has just put in — Radix reads a
  // menu's `getComputedStyle` as it mounts it — has it worked out well
  // before the paint that shows it, and a fade of 100ms was over before the
  // menu was first drawn. A browser holds a new animation at its start
  // until the frame that renders it (Web Animations 1, 4.4.2).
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
    '<style>@keyframes f { from { opacity: 0 } to { opacity: 1 } }' +
      '.on { animation: f 100ms linear }</style><p id="a">x</p>',
  );
  const el = view(node);
  const a = findById(el.document, 'a')!;
  a.attribs.class = 'on';
  el.touchDocument();
  el.computedStyle(a);
  // the paint that first shows it, 300ms on
  time = 300;
  await act();
  assert.strictEqual(styleOf(node, 'a').opacity, 0, 'drawn at its start');
  // and a frame 50ms after that paint has it half way
  time = 350;
  const due = [...armed];
  armed.clear();
  await act(() => {
    for (const step of due) step();
  });
  assert.strictEqual(styleOf(node, 'a').opacity, 0.5);
});

test('an animation whose start is what the window shows already starts at once, with no paint to wait for', async (t) => {
  // a colour from the element's own, on a hover: its first frame changes
  // nothing, so nothing is painted for it, and it would have waited for a
  // paint that was not coming
  const doc = await running(
    t,
    '<style>@keyframes c { to { color: #ffffff } }' +
      '#a { color: #000000 } #a:hover { animation: c 160ms linear }</style>' +
      '<p id="a">x</p>',
  );
  const abs = (doc.el as unknown as DrawnNode).abs;
  const box = boxOf(doc.el, 'a');
  doc.el.setHover(abs.x + box.x + 2, abs.y + box.y + 2);
  await doc.at(80);
  assert.notStrictEqual(doc.style('a').color, '#000000', 'under way');
  assert.notStrictEqual(doc.style('a').color, '#ffffff');
});

/**
 * A document whose animations' clock is held, and says how long each frame
 * it asks for waits: `next()` runs the frame asked for soonest, at its time.
 */
async function asking(
  t: TestContext,
  source: string,
  /** More of `<Html>`'s props. */
  props: Record<string, unknown> = {},
) {
  let time = 0;
  const armed = new Map<object, { step: () => void; at: number }>();
  const waits: number[] = [];
  t.mock.method(animationClock, 'now', () => time);
  t.mock.method(animationClock, 'arm', (step: () => void, ms: number) => {
    const handle = {};
    armed.set(handle, { step, at: time + ms });
    waits.push(ms);
    return handle;
  });
  t.mock.method(animationClock, 'disarm', (handle: object) => {
    armed.delete(handle);
  });
  const { node } = await render(source, 400, props);
  await act();
  return {
    node,
    /** How long the frame asked for last waits. */
    wait: () => waits[waits.length - 1],
    async next(): Promise<number | null> {
      let soonest: [object, { step: () => void; at: number }] | null = null;
      for (const entry of armed) {
        if (!soonest || entry[1].at < soonest[1].at) soonest = entry;
      }
      if (!soonest) return null;
      armed.delete(soonest[0]);
      time = soonest[1].at;
      soonest[1].step();
      await act();
      return time;
    },
  };
}

test('a slow fade asks for its next frame a level of opacity on, and not a frame from now', async (t) => {
  // Zen Garden 214's enso scales from 1 to 3 in ten hours, and had a frame
  // forty times a second that moved its edge a hundred-millionth of a pixel
  const doc = await asking(
    t,
    '<style>@keyframes f { from { opacity: 1 } to { opacity: 0 } }' +
      '#a { animation: f 255s linear }</style><p id="a">x</p>',
  );
  assert.strictEqual(doc.wait(), 1000, 'a level of 255 a second');
  assert.strictEqual(await doc.next(), 1000);
  assert.strictEqual(round(styleOf(doc.node, 'a').opacity * 255), 254);
  assert.strictEqual(doc.wait(), 1000, 'and the next a second on');
});

test('a transition out of the pane that moves what is laid out, or its own box, runs to its end where no page hears what it tells', async (t) => {
  // aurora-feed's bars, `transition: width` below the fold: passed over as
  // out of view, none was ever sampled, so none ended, and a frame was
  // asked for every millisecond from then on
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '#a { width: 10px; height: 10px; transition: width 160ms linear }' +
      '#b { width: 10px; height: 10px; transform: translateY(0);' +
      ' transition: transform 160ms linear }' +
      '.on #a { width: 100px } .on #b { transform: translateY(-500px) }' +
      '#tall { height: 500px }</style>' +
      '<main id="top"><div id="tall"></div><div id="a"></div>' +
      '<div id="b"></div></main>',
    400,
    inPane,
  );
  const top = findById(doc.el.document, 'top')!;
  top.attribs.class = 'on';
  doc.el.touchDocument([
    {
      type: 'attributes',
      target: top,
      attributeName: 'class',
      oldValue: null,
    },
  ]);
  await act();
  await doc.at(400);
  assert.strictEqual(doc.style('a').width, 100);
  assert.strictEqual(boxOf(doc.el, 'b').y, 10, 'moved up into the pane');
  assert.strictEqual(doc.clock.pending, false, 'no frame is asked for');
});

test('a fade out of the pane asks for no frame until its iteration ends, and runs once a scroll brings it into view', async (t) => {
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '@keyframes f { from { opacity: 0 } to { opacity: 1 } }' +
      '#p { width: 40px; height: 40px; margin-top: 800px;' +
      ' animation: f 10s linear infinite }' +
      '#tall { height: 2000px }</style>' +
      '<div id="p"></div><div id="tall"></div>',
    400,
    inPane,
  );
  await doc.at(48);
  const frames = t.mock.method(
    doc.el as unknown as { _animationReach(tree: unknown): unknown },
    '_animationReach',
  );
  for (let i = 0; i < 30; i += 1) await doc.clock.frame();
  assert.strictEqual(frames.mock.callCount(), 0, 'no frame until it is due');
  await scrollPane(doc, 800);
  const seen = doc.style('p').opacity;
  await doc.clock.frame();
  await act();
  assert.notStrictEqual(doc.style('p').opacity, seen, 'a frame a frame');
});

/** An animation that hides its element from end to end, which changes
 *  nothing anyone sees and is paced to the end of its iteration. */
const HIDING =
  '<style>@keyframes gone { from, to { display: none } }' +
  '#a { animation: gone 1s infinite }</style><p id="a">x</p>';

test('an animation that changes nothing anyone sees waits for the end of its iteration where no page hears what it tells', async (t) => {
  const doc = await asking(t, HIDING);
  assert.strictEqual(doc.wait(), 1000);
});

test('an animation paced to the end of its iteration has a frame as it starts where a page hears what it tells, which tells its start', async (t) => {
  // CSS Animations 1, 4.2: animationstart is told at the frame after the
  // animation starts. One that hides its element changes nothing anyone
  // sees, and its first frame after the paint that started it waited for
  // the end of its iteration, a second later (WPT's css-animations
  // display-none-dont-cancel)
  const doc = await asking(t, HIDING, { _cssEventsHeard: () => true });
  assert.ok(doc.wait() <= 16, `a frame from now, not ${doc.wait()}`);
});

test('a slow scale asks for its next frame an eighth of a pixel on, as far from where it scales about as the box reaches', async (t) => {
  // a 100px box scaled by a thousandth in ten seconds: its sides, twice
  // over, are 400px of reach, which the two factors move 0.8px — 6.4
  // eighths of a pixel, one every 1562.5 ms
  const doc = await asking(
    t,
    '<style>@keyframes g { from { transform: scale(1) }' +
      ' to { transform: scale(1.001) } }' +
      '#b { width: 100px; height: 100px; animation: g 10s linear }</style>' +
      '<div id="b"></div>',
  );
  assert.strictEqual(Math.round(doc.wait() * 10) / 10, 1562.5);
});

test('an animation over and filling forwards holds its value, and hurries no frame of one under way beside it', async (t) => {
  const doc = await asking(
    t,
    '<style>@keyframes done { to { color: #ff0000 } }' +
      '@keyframes f { from { opacity: 1 } to { opacity: 0 } }' +
      '#a { animation: done 8ms forwards, f 255s linear }</style>' +
      '<p id="a">x</p>',
  );
  // a frame from now, while the first runs, and then the second's pace
  assert.strictEqual(doc.wait(), 16);
  assert.strictEqual(await doc.next(), 16);
  assert.strictEqual(styleOf(doc.node, 'a').color, '#ff0000', 'filling');
  assert.strictEqual(doc.wait(), 1000, 'a level of opacity on');
});

test('a frame where an animation holds its values waits for them to move, and one that moves quickly is a frame from now', async (t) => {
  const doc = await asking(
    t,
    '<style>@keyframes h { from { opacity: .5 } 50% { opacity: .5 }' +
      ' to { opacity: 1 } }' +
      '#a { animation: h 2s linear }</style><p id="a">x</p>',
  );
  assert.strictEqual(doc.wait(), 1000, 'to the end of the hold');
  assert.strictEqual(await doc.next(), 1000);
  assert.strictEqual(doc.wait(), 16, 'a level of 255 every 8 ms after it');
});

test('a turn, a step and the end of a slow animation each have their frame', async (t) => {
  const turn = await asking(
    t,
    '<style>@keyframes r { to { transform: rotate(360deg) } }' +
      '#a { width: 40px; height: 40px; animation: r 1s linear infinite }' +
      '</style><div id="a"></div>',
  );
  assert.strictEqual(turn.wait(), 16, 'a turn of a second');
  cleanup();
  const steps = await asking(
    t,
    '<style>@keyframes f { from { opacity: 1 } to { opacity: 0 } }' +
      '#a { animation: f 255s steps(4) }</style><p id="a">x</p>',
  );
  assert.strictEqual(steps.wait(), 16, 'steps, which jump');
  cleanup();
  // a thousandth of its opacity over four seconds, of which it runs two:
  // a level of 255 would take longer than it runs, and it is over at two
  // seconds, half way through its frames
  const ends = await asking(
    t,
    '<style>@keyframes f { from { opacity: 1 } to { opacity: .999 } }' +
      '#a { opacity: .5; animation: f 4s linear .5 }</style><p id="a">x</p>',
  );
  assert.strictEqual(ends.wait(), 2000, 'to its end');
  assert.strictEqual(await ends.next(), 2000);
  assert.strictEqual(styleOf(ends.node, 'a').opacity, 0.5, 'and over then');
  assert.strictEqual(await ends.next(), null, 'with nothing more to ask');
});

test('a delay, a fill, iterations and a direction', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes slide { from { margin-left: 0 } to { margin-left: 100px } }' +
      'p { margin-left: 7px }' +
      '#back { animation: slide 160ms 32ms linear backwards }' +
      '#late { animation: slide 160ms 32ms linear }' +
      '#alt { animation: slide 160ms 2 alternate linear forwards }' +
      '#rev { animation: slide 160ms reverse linear }</style>' +
      '<p id="back">x</p><p id="late">x</p><p id="alt">x</p><p id="rev">x</p>',
  );
  const left = (id: string) => round(doc.style(id).marginLeft as number);
  // before its delay: its first frame where it fills backwards, and the
  // element's own value where it does not
  assert.strictEqual(left('back'), 0);
  assert.strictEqual(left('late'), 7);
  assert.strictEqual(left('rev'), 100);
  await doc.at(112);
  assert.strictEqual(left('back'), 50);
  assert.strictEqual(left('late'), 50);
  assert.strictEqual(left('alt'), 70);
  assert.strictEqual(left('rev'), 30);
  // the second iteration of an alternating one plays backwards
  await doc.at(240);
  assert.strictEqual(left('alt'), 50);
  // and filling forwards, it holds where its last iteration ended: at its
  // `from`, having played back to it
  await doc.at(320);
  assert.strictEqual(left('alt'), 0);
  assert.strictEqual(left('back'), 7);
});

test('an animation acts as though will-change named what it sets: a stacking context from its delay to its end, at an opacity of 1 as well, and for good where it fills forwards; a transform holds what is fixed in it as long', async (t) => {
  // Web Animations 1, 5.6: every property an animation that is current or
  // in effect sets, as though `will-change` named it
  const doc = await running(
    t,
    '<style>@keyframes fade { from { opacity: 1 } to { opacity: .5 } }' +
      '@keyframes rise { from { opacity: .5 } to { opacity: 1 } }' +
      '@keyframes slide { to { transform: translateX(10px) } }' +
      'div { width: 20px; height: 20px }' +
      '#late { animation: fade 160ms 64ms linear }' +
      '#first { animation: fade 160ms linear }' +
      '#held { animation: rise 160ms linear forwards }' +
      '#moved { animation: slide 160ms 64ms linear }' +
      '#pinned { position: fixed; top: 0 }</style>' +
      '<div id="late"></div><div id="first"></div><div id="held"></div>' +
      '<div id="moved"><div id="pinned"></div></div>',
  );
  const stacks = (id: string) =>
    stacksLayers(boxOf(doc.el, id) as unknown as Box);
  const pinned = () =>
    fixedToViewport(boxOf(doc.el, 'pinned') as unknown as Box);
  assert.strictEqual(doc.style('late').opacity, 1);
  assert.strictEqual(stacks('late'), true, 'in its delay');
  assert.strictEqual(doc.style('first').opacity, 1);
  assert.strictEqual(stacks('first'), true, 'at an opacity of 1');
  assert.strictEqual(pinned(), false, "held by a transform's delay");
  await doc.at(240);
  assert.strictEqual(stacks('late'), false, 'over');
  assert.strictEqual(stacks('first'), false, 'over');
  assert.strictEqual(doc.style('held').opacity, 1);
  assert.strictEqual(stacks('held'), true, 'filling forwards');
  assert.strictEqual(pinned(), true, 'fixed to the viewport once it is over');
});

test('a turn is interpolated by its angle, a whole one included', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes spin { from { transform: rotate(0) } to { transform: rotate(360deg) } }' +
      '#s { animation: spin 256ms linear infinite; width: 10px; height: 10px }' +
      '</style><div id="s"></div>',
  );
  const angle = () => {
    const [fn] = doc.style('s').transform!;
    assert.ok('fn' in fn && fn.fn?.kind === 'rotate');
    return fn.fn.angle;
  };
  const tree = treeOf(doc.el);
  await doc.at(64);
  assert.strictEqual(angle(), 90);
  await doc.at(192);
  assert.strictEqual(angle(), 270);
  // a transform moves nothing else: restyled in place, frame by frame
  assert.ok(treeOf(doc.el) === tree, 'the document was built again');
  // round again, for ever
  await doc.at(320);
  assert.strictEqual(angle(), 90);
  assert.strictEqual(doc.clock.pending, true);
});

test('translate, rotate and scale run out of the plane: a depth by its value, and a turn about one axis to one about another through the turn between them', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes tilt { from { rotate: x 90deg } to { rotate: y 90deg } }' +
      '@keyframes rise { to { translate: 0 0 100px; scale: 1 1 3 } }' +
      '#a { animation: tilt 256ms linear; width: 10px; height: 10px }' +
      '#b { animation: rise 256ms linear; width: 10px; height: 10px }' +
      '</style><div id="a"></div><div id="b"></div>',
  );
  const tree = treeOf(doc.el);
  await doc.at(128);
  // halfway from a quarter about one axis to a quarter about the other: a
  // turn about the axis between them
  const tilt = doc.style('a').rotate!;
  const angle = (2 * Math.acos(Math.sqrt(2 / 3)) * 180) / Math.PI;
  assert.ok(
    tilt.kind === 'rotate3d' &&
      near(tilt.x, Math.SQRT1_2, 1e-9) &&
      near(tilt.y, Math.SQRT1_2, 1e-9) &&
      near(tilt.z, 0, 1e-9) &&
      near(tilt.angle, angle, 1e-9),
    JSON.stringify(tilt),
  );
  // from `none`, which is nothing in depth as well
  assert.deepStrictEqual(doc.style('b').translate, [0, 0, 50]);
  assert.deepStrictEqual(doc.style('b').scale, [1, 1, 2]);
  assert.ok(treeOf(doc.el) === tree, 'the document was built again');
});

test('colours, lengths of two kinds, visibility, and a value that goes over half-way', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes all {' +
      ' from { background-color: #000; top: -500px; visibility: hidden; text-align: left }' +
      ' to { background-color: #fff; top: 50%; visibility: hidden; text-align: right } }' +
      '@keyframes show { from { visibility: hidden } to { visibility: visible } }' +
      '#a { animation: all 160ms linear; position: relative }' +
      '#v { animation: show 160ms linear; visibility: hidden }' +
      '</style><div id="a">x</div><div id="v">x</div>',
  );
  await doc.at(64);
  const a = doc.style('a');
  assert.strictEqual(a.backgroundColor, blend('#000', '#fff', 0.4));
  assert.deepStrictEqual(a.top, { pct: 20, px: -300 });
  assert.strictEqual(a.visibility, 'hidden');
  assert.strictEqual(a.textAlign, 'left');
  // visible all the way between an end that is and one that is not
  assert.strictEqual(doc.style('v').visibility, 'visible');
  await doc.at(96);
  assert.strictEqual(doc.style('a').textAlign, 'right');
});

test('a frame eases to the next by its own timing function', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes e {' +
      ' from { opacity: 0; animation-timing-function: steps(2, end) }' +
      ' 50% { opacity: .5 } to { opacity: 1 } }' +
      '#a { animation: e 160ms steps(4, start) }</style><p id="a">x</p>',
  );
  // the first half steps twice, by its frame's own function
  await doc.at(32);
  assert.strictEqual(doc.style('a').opacity, 0);
  await doc.at(48);
  assert.strictEqual(doc.style('a').opacity, 0.25);
  // the second by the animation's: four steps, each at its start — a
  // fifth of the way through the half is past the first
  await doc.at(96);
  assert.strictEqual(doc.style('a').opacity, 0.625);
});

test('what an animation does to an inherited property reaches what the element holds', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes c { from { color: #000000 } to { color: #ffffff } }' +
      '@keyframes f { from { opacity: 0 } to { opacity: 1 } }' +
      '#p { animation: c 160ms linear } #b { animation: f 160ms linear }' +
      '#b::before { content: "x"; animation: f 160ms linear reverse }' +
      '</style><p id="p">a <span id="s">b</span></p><p id="b">x</p>',
  );
  // a pseudo-element's animations run on their own
  const before = () =>
    (
      boxOf(doc.el, 'b').children.find(
        (box) => (box as LaidBox & { pseudo?: string }).pseudo === 'before',
      ) as unknown as { style: ComputedStyle }
    ).style;
  await doc.at(48);
  assert.strictEqual(round(doc.style('b').opacity), 0.3);
  assert.strictEqual(round(before().opacity), 0.7);
  // a colour and an opacity are restyled in place — but where an opacity
  // comes to 1 or leaves it, which paints the box as a group or not
  const tree = treeOf(doc.el);
  await doc.at(80);
  assert.strictEqual(doc.style('p').color, blend('#000000', '#ffffff', 0.5));
  assert.strictEqual(doc.style('s').color, doc.style('p').color);
  assert.ok(treeOf(doc.el) === tree, 'the document was built again');
});

metric(
  'a frame restyled in place draws what the document built again draws',
  async (t) => {
    // an opacity on a block and on a run of text, a colour inherited, a turn,
    // a visibility that comes on, and a pseudo-element's colour: each
    // restyled in place every frame, which has to come to the pixels a
    // build of the whole document at the same moment does
    const doc = await running(
      t,
      '<style>body { margin: 0; font: 14px sans-serif }' +
        '@keyframes f { from { opacity: .2 } to { opacity: .8 } }' +
        '@keyframes c { from { color: #ff0000 } to { color: #0000ff } }' +
        '@keyframes r { from { transform: rotate(0) } to { transform: rotate(90deg) } }' +
        '@keyframes v { 0%, 49% { visibility: hidden } 50%, 100% { visibility: visible } }' +
        '.box { width: 40px; height: 20px; background: #00aa00; margin: 4px }' +
        '#o, #i { animation: f 160ms linear } #p { animation: c 160ms linear }' +
        '#t { animation: r 160ms linear } #v { animation: v 160ms linear }' +
        '#b::before { content: "ab"; animation: c 160ms linear }</style>' +
        '<div class="box" id="o"></div>' +
        '<p>text <span id="i" style="background: #ffff00">fading</span> on</p>' +
        '<p id="p">red to <em>blue</em></p>' +
        '<div class="box" id="t"></div><div class="box" id="v"></div>' +
        '<p id="b">x</p>',
      300,
    );
    let tree = treeOf(doc.el);
    const frames: Uint8ClampedArray[] = [];
    for (const ms of [48, 96]) {
      await doc.at(ms);
      assert.ok(treeOf(doc.el) === tree, `built again by ${ms} ms`);
      const drawn = await snapshot(doc.result, doc.el);
      (doc.el as unknown as { _invalidate(stale: number): void })._invalidate(
        2,
      );
      const built = await snapshot(doc.result, doc.el);
      assert.ok(
        drawn.length === built.length && drawn.every((v, i) => v === built[i]),
        `at ${ms} ms the frame drew what a build does`,
      );
      frames.push(drawn);
      tree = treeOf(doc.el);
    }
    assert.ok(
      frames[0].some((v, i) => v !== frames[1][i]),
      'the animations drew something',
    );
  },
);

/** Each frame of `doc` at `times`: the rects it repainted — the node
 *  where it repainted all of it — and whether what it drew is what the
 *  document built again at the same moment draws. */
async function framesAgainstBuilds(
  doc: Awaited<ReturnType<typeof running>>,
  times: number[],
): Promise<{ repainted: unknown[]; frames: Uint8ClampedArray[] }> {
  const node = doc.el as unknown as {
    invalidate(...args: unknown[]): void;
  };
  const invalidate = node.invalidate.bind(node);
  let repainted: unknown[] = [];
  node.invalidate = (...args: unknown[]) => {
    repainted.push(args[1]);
    invalidate(...args);
  };
  const all: unknown[] = [];
  const frames: Uint8ClampedArray[] = [];
  for (const ms of times) {
    repainted = [];
    await doc.at(ms);
    all.push(...repainted);
    const drawn = await snapshot(doc.result, doc.el);
    (doc.el as unknown as { _invalidate(stale: number): void })._invalidate(2);
    const built = await snapshot(doc.result, doc.el);
    assert.ok(
      drawn.length === built.length && drawn.every((v, i) => v === built[i]),
      `at ${ms} ms the frame drew what a build does`,
    );
    frames.push(drawn);
  }
  return { repainted: all, frames };
}

test('a box that turns walks its own ink and what has to grow around it, and none of the rest of the document', async (t) => {
  const rows = '<div class="row">a row</div>'.repeat(300);
  const doc = await running(
    t,
    '<style>@keyframes r { to { transform: rotate(360deg) } }' +
      '#t, #s { animation: r 320ms linear infinite; width: 20px;' +
      ' height: 20px } #s { display: inline-block }' +
      '.list { height: 100px; overflow: auto }</style>' +
      `<div class="list"><div id="t"></div><p>on a line <span id="s"></span>` +
      ` and all</p>${rows}</div>`,
  );
  const tree = treeOf(doc.el);
  await doc.at(32);
  const before = inkWalked();
  await doc.at(160);
  const walked = inkWalked() - before;
  assert.ok(treeOf(doc.el) === tree, 'the document was built again');
  assert.ok(walked > 0, 'no frame moved them');
  // eight frames, a box or two each: the rows walked in any one of them is
  // the whole document's walk
  assert.ok(walked < 100, `walked ${walked} boxes`);
});

metric(
  'a repaint of what a turned corner reached over finds it, in the stacking context it left the bounds of',
  async (t) => {
    // the turn is over by the time the colour under its corner changes: all
    // that repaints then is the strip, which meets the box's turned corner
    // and not the box it is in, whose own ink has to have grown to take it
    const doc = await running(
      t,
      '<style>body { margin: 0 }' +
        '@keyframes r { to { transform: rotate(45deg) } }' +
        '@keyframes c { from { background: #ffff00 } to { background: #00ffff } }' +
        '.context { position: relative; z-index: 1; width: 40px;' +
        ' height: 40px; margin: 30px 0 0 30px }' +
        '#b { animation: r 64ms linear forwards; width: 40px; height: 40px;' +
        ' background: #00aa00 }' +
        '.strip { animation: c 256ms linear; height: 20px }</style>' +
        '<div class="context"><div id="b"></div></div>' +
        '<div class="strip"></div>',
      300,
    );
    const tree = treeOf(doc.el);
    const { frames } = await framesAgainstBuilds(doc, [128]);
    assert.ok(treeOf(doc.el) !== tree, 'the check built the document');
    assert.ok(frames.length === 1);
  },
);

metric(
  'a frame that lays out a box out of the flow again repaints that box, to the pixels a build draws',
  async (t) => {
    // Zen Garden 219's marquees: `text-indent` across a box placed
    // absolutely, which nothing around it is laid out by
    const doc = await running(
      t,
      '<style>body { margin: 0; font: 14px sans-serif }' +
        '@keyframes m { from { text-indent: 100% } to { text-indent: -100% } }' +
        '@keyframes s { from { left: 0 } to { left: 100px } }' +
        '#page { position: relative; height: 100px; background: #eeeeee }' +
        '#a { position: absolute; top: 30px; width: 150px; height: 20px;' +
        ' overflow: hidden; white-space: nowrap; background: #333333;' +
        ' color: #ffffff; animation: m 160ms linear infinite }' +
        '#b { position: absolute; top: 60px; width: 30px; height: 20px;' +
        ' background: #aa0000; animation: s 160ms linear infinite }</style>' +
        '<div id="page"><p>flow text stays</p><div id="a">a marquee name</div>' +
        '<div id="b"></div></div>',
      300,
    );
    const { repainted, frames } = await framesAgainstBuilds(doc, [48, 96]);
    assert.ok(repainted.length > 0, 'something was repainted');
    assert.ok(
      repainted.every((r) => r !== doc.el),
      'only what moved was repainted',
    );
    assert.ok(
      frames[0].some((v, i) => v !== frames[1][i]),
      'it moved',
    );
  },
);

metric(
  'a frame that lays out again what is in a box out of the flow repaints that box and builds only what it reached, to the pixels a build draws',
  async (t) => {
    // joshwcomeau.com's like button: a sparkle's drawing turns in a span
    // placed absolutely, and the start and end of each turn, which change
    // what the drawing is a stacking context of, built the whole article,
    // laid all of it out and repainted all of it
    const doc = await running(
      t,
      '<style>body { margin: 0; font: 14px sans-serif }' +
        // a letter's spacing is set as the boxes are built
        '@keyframes m { from { letter-spacing: 0 } to { letter-spacing: 8px } }' +
        '#page { position: relative; height: 100px; background: #eeeeee }' +
        '#a { position: absolute; top: 30px; width: 150px; height: 20px;' +
        ' overflow: hidden; white-space: nowrap; background: #333333;' +
        ' color: #ffffff }' +
        '#m { margin: 0; animation: m 160ms linear infinite }</style>' +
        '<div id="page"><p id="flow">flow text stays</p>' +
        '<div id="a"><p id="m">a marquee name</p></div></div>',
      300,
    );
    const rebuilt = t.mock.method(
      doc.el as unknown as { _rebuildFrame(reach: unknown): void },
      '_rebuildFrame',
    );
    // what the frame did not reach keeps its box
    const flow = boxOf(doc.el, 'flow');
    await doc.at(32);
    assert.ok(rebuilt.mock.callCount() > 0, 'built for the frame');
    assert.ok(boxOf(doc.el, 'flow') === flow, 'the page was built again');
    const { repainted, frames } = await framesAgainstBuilds(doc, [64, 112]);
    assert.ok(repainted.length > 0, 'something was repainted');
    assert.ok(
      repainted.every((r) => r !== doc.el),
      'only the box it is in was repainted',
    );
    assert.ok(
      frames[0].some((v, i) => v !== frames[1][i]),
      'it moved',
    );
  },
);

metric(
  'a frame that gives a relative box with no z-index a transform restyles it in place, to the pixels a build draws',
  async (t) => {
    // Webflow's split text moves each word with a transform it sets and
    // takes off: a box in the flow with no z-index is painted in the slot
    // a z-index of 0 has, so it came to be built again at every one
    const doc = await running(
      t,
      '<style>body { margin: 0 }' +
        '@keyframes g { 0% { transform: none } 100% { transform: translate(0, 30px) } }' +
        '#s { position: relative; width: 40px; height: 20px; background: #aa0000;' +
        ' animation: g 320ms linear infinite }</style>' +
        '<div id="s"></div><p>after it</p>',
      300,
    );
    const node = doc.el as unknown as {
      _invalidate(stale: number, ...rest: unknown[]): void;
      _rebuildFrame(reach: unknown): void;
    };
    const invalidated = t.mock.method(node, '_invalidate');
    const { frames } = await framesAgainstBuilds(doc, [48, 144, 240]);
    const built = invalidated.mock.calls.filter(
      (call) => call.arguments[0] === 2 && call.arguments[2] !== undefined,
    );
    assert.strictEqual(built.length, 0, 'the boxes were built again');
    assert.ok(
      frames[0].some((v, i) => v !== frames[2][i]),
      'it moved',
    );
  },
);

metric(
  'a frame that scales a box out of the flow from nothing restyles it in place and lays nothing out, to the pixels a build draws',
  async (t) => {
    // joshwcomeau.com's sparkles start their turns scaled to nothing, which
    // draws nothing: the bounds of no ink are at infinity, which were taken
    // for reaching past the document's end, and the whole document was laid
    // out at every frame of every start
    const doc = await running(
      t,
      '<style>body { margin: 0 }' +
        '@keyframes g { 0%, 50% { transform: scale(0) }' +
        ' 100% { transform: scale(1) } }' +
        '#w { position: relative; height: 100px }' +
        '#s { position: absolute; left: 10px; top: 10px; width: 20px;' +
        ' height: 20px; background: #aa0000;' +
        ' animation: g 320ms linear infinite }</style>' +
        '<div id="w"><div id="s"></div></div><p>after it</p>',
      300,
    );
    const node = doc.el as unknown as {
      _invalidate(stale: number, ...rest: unknown[]): void;
      _rebuildFrame(reach: unknown): void;
    };
    const rebuilt = t.mock.method(node, '_rebuildFrame');
    const invalidated = t.mock.method(node, '_invalidate');
    // into the second half of the turn, where it grows from nothing
    const { frames } = await framesAgainstBuilds(doc, [144, 192, 240]);
    assert.strictEqual(rebuilt.mock.callCount(), 0, 'restyled in place');
    const laidOut = invalidated.mock.calls.filter(
      (call) => call.arguments[0] === 1,
    );
    assert.strictEqual(laidOut.length, 0, 'the document was laid out');
    assert.ok(
      frames[0].some((v, i) => v !== frames[2][i]),
      'it grew',
    );
  },
);

metric(
  'a frame that moves or sizes a background restyles it in place, to the pixels a build draws',
  async (t) => {
    // a slide deck's sparkle runs `background-position` on a slide's
    // `::after`, and its progress bar grows by `background-size`: neither
    // was taken for ink, and every frame of the deck, shown or at rest,
    // built the boxes, laid them out and repainted the window
    const doc = await running(
      t,
      '<style>body { margin: 0 }' +
        '@keyframes p { from { background-position: 0 0 }' +
        ' to { background-position: 40px 20px } }' +
        '@keyframes s { from { background-size: 10px 10px }' +
        ' to { background-size: 40px 40px } }' +
        '#a, #b { width: 120px; height: 60px;' +
        ' background-image: linear-gradient(90deg, #aa0000 50%, #0000aa 50%) }' +
        '#a { animation: p 320ms linear infinite }' +
        '#b { animation: s 320ms linear infinite }' +
        '#c { position: relative; width: 120px; height: 40px }' +
        '#c::after { content: ""; position: absolute; inset: 0;' +
        ' background-image: radial-gradient(circle, #00aa00 0 4px, transparent 5px);' +
        ' background-size: 20px 20px; animation: p 320ms linear infinite }' +
        '</style><div id="a"></div><div id="b"></div><div id="c"></div>' +
        '<p>after them</p>',
      300,
    );
    const node = doc.el as unknown as {
      _invalidate(stale: number, ...rest: unknown[]): void;
      _rebuildFrame(reach: unknown): void;
    };
    const rebuilt = t.mock.method(node, '_rebuildFrame');
    const invalidated = t.mock.method(node, '_invalidate');
    const { repainted, frames } = await framesAgainstBuilds(
      doc,
      [48, 144, 240],
    );
    assert.strictEqual(rebuilt.mock.callCount(), 0, 'built for the frames');
    const laidOut = invalidated.mock.calls.filter(
      (call) => call.arguments[0] === 1,
    );
    assert.strictEqual(laidOut.length, 0, 'the document was laid out');
    assert.ok(
      repainted.every((r) => r !== doc.el),
      'the whole document was repainted',
    );
    assert.ok(
      frames[0].some((v, i) => v !== frames[2][i]),
      'they moved',
    );
  },
);

metric(
  'a frame of an animation in what draws nothing repaints nothing',
  async (t) => {
    // a slide deck keeps every slide but the one shown at `visibility:
    // hidden`, over it, and a sparkle on a hidden slide's `::after` as large
    // as the slide repainted the slide shown at every frame
    const doc = await running(
      t,
      '<style>body { margin: 0 }' +
        '@keyframes p { from { background-position: 0 0; opacity: 1 }' +
        ' to { background-position: 40px 20px; opacity: .2 } }' +
        '#deck { position: relative; height: 100px }' +
        '#shown { height: 100px; background: #00aa00 }' +
        '#hidden { visibility: hidden; position: absolute; inset: 0 }' +
        '#fx, #seen { animation: p 320ms linear infinite;' +
        ' background-image: linear-gradient(90deg, #aa0000 50%, #0000aa 50%) }' +
        '#fx { position: absolute; inset: 0 }' +
        '#seen { width: 80px; height: 30px }</style>' +
        '<div id="deck"><div id="shown"></div>' +
        '<div id="hidden"><div id="fx"></div></div></div>' +
        '<div id="seen"></div>',
      300,
    );
    const node = doc.el as unknown as {
      _rebuildFrame(reach: unknown): void;
    };
    const rebuilt = t.mock.method(node, '_rebuildFrame');
    const deck = boxOf(doc.el, 'deck');
    const fade = (): number => doc.style('fx').opacity;
    const was = fade();
    const { repainted, frames } = await framesAgainstBuilds(
      doc,
      [48, 144, 240],
    );
    assert.strictEqual(rebuilt.mock.callCount(), 0, 'built for the frames');
    assert.notStrictEqual(fade(), was, 'the hidden one ran no frame');
    assert.ok(repainted.length > 0, 'the one seen was not repainted');
    for (const r of repainted) {
      if (typeof r === 'symbol') continue;
      assert.ok(r && r !== doc.el, 'the whole document was repainted');
      const rect = r as { y: number; height: number };
      assert.ok(
        rect.y >= deck.y + deck.height,
        `repainted ${JSON.stringify(r)}, over the hidden one`,
      );
    }
    assert.ok(
      frames[0].some((v, i) => v !== frames[2][i]),
      'the one seen did not move',
    );
  },
);

metric(
  'a frame that turns a box out of the flow whose shadow reaches past the end of the document lays nothing out, to the pixels a build draws',
  async (t) => {
    // a slide deck casts an 80px shadow under each slide, past the end of
    // the document, and slides one in with a `transform` transition: a
    // shadow is ink and no overflow, and the document is no taller for it,
    // but it was taken for reaching the end, and every frame of the slide
    // laid the whole document out and repainted all of it
    const doc = await running(
      t,
      '<style>body { margin: 0 }' +
        '@keyframes g { from { transform: translateX(-20px) scale(.9) }' +
        ' to { transform: none } }' +
        '#w { position: relative; height: 120px }' +
        '#s { position: absolute; left: 40px; top: 20px; width: 100px;' +
        ' height: 80px; background: #aa0000;' +
        ' box-shadow: 0 30px 60px #000000aa;' +
        ' animation: g 320ms linear infinite }</style>' +
        '<div id="w"><div id="s"></div></div>',
      300,
    );
    const node = doc.el as unknown as {
      _invalidate(stale: number, ...rest: unknown[]): void;
      _rebuildFrame(reach: unknown): void;
      _documentHeight: number;
    };
    assert.strictEqual(node._documentHeight, 120);
    const rebuilt = t.mock.method(node, '_rebuildFrame');
    const invalidated = t.mock.method(node, '_invalidate');
    const { frames } = await framesAgainstBuilds(doc, [48, 144, 240]);
    assert.strictEqual(rebuilt.mock.callCount(), 0, 'built for the frames');
    const laidOut = invalidated.mock.calls.filter(
      (call) => call.arguments[0] === 1,
    );
    assert.strictEqual(laidOut.length, 0, 'the document was laid out');
    assert.strictEqual(node._documentHeight, 120);
    assert.ok(
      frames[0].some((v, i) => v !== frames[2][i]),
      'it moved',
    );
  },
);

metric(
  'a frame that turns a box holding an anchor and the containing block of what is placed against it lays nothing out, to the pixels a build draws',
  async (t) => {
    // an anchor's position includes the transforms of the boxes between it
    // and the containing block of the box placed against it, and no more:
    // a slide deck slides in a slide holding a demonstration of anchors,
    // and every frame of the slide laid the whole document out for it
    const doc = await running(
      t,
      '<style>body { margin: 0 }' +
        '@keyframes g { from { transform: translateX(-20px) scale(.9) }' +
        ' to { transform: none } }' +
        '#w { position: relative; height: 140px }' +
        '#slide { position: absolute; left: 20px; top: 10px; width: 200px;' +
        ' height: 100px; background: #eeeeee;' +
        ' animation: g 320ms linear infinite }' +
        '#cb { position: relative; height: 80px }' +
        '#a { anchor-name: --a; width: 40px; height: 20px;' +
        ' margin-left: 30px; background: #0000aa }' +
        '#t { position: absolute; position-anchor: --a;' +
        ' top: anchor(bottom); left: anchor(left); width: 40px;' +
        ' height: 10px; background: #aa0000 }</style>' +
        '<div id="w"><div id="slide"><div id="cb"><div id="a"></div>' +
        '<div id="t"></div></div></div></div>',
      300,
    );
    const node = doc.el as unknown as {
      _invalidate(stale: number, ...rest: unknown[]): void;
      _rebuildFrame(reach: unknown): void;
    };
    const rebuilt = t.mock.method(node, '_rebuildFrame');
    const invalidated = t.mock.method(node, '_invalidate');
    const { frames } = await framesAgainstBuilds(doc, [48, 144, 240]);
    assert.strictEqual(rebuilt.mock.callCount(), 0, 'built for the frames');
    const laidOut = invalidated.mock.calls.filter(
      (call) => call.arguments[0] === 1,
    );
    assert.strictEqual(laidOut.length, 0, 'the document was laid out');
    assert.ok(
      frames[0].some((v, i) => v !== frames[2][i]),
      'it moved',
    );
  },
);

metric(
  'a frame that moves a box out of the flow past the end of the document lays it out, as tall as a build makes it',
  async (t) => {
    // and one whose border box does reach the end makes the document taller
    // or shorter with it, which only a layout says
    const doc = await running(
      t,
      '<style>body { margin: 0 }' +
        '@keyframes d { from { transform: none }' +
        ' to { transform: translateY(200px) } }' +
        '#w { position: relative; height: 120px }' +
        '#s { position: absolute; left: 10px; top: 20px; width: 50px;' +
        ' height: 40px; background: #aa0000; box-shadow: 0 4px 8px #0008;' +
        ' animation: d 320ms linear infinite }</style>' +
        '<div id="w"><div id="s"></div></div>',
      300,
    );
    const node = doc.el as unknown as { _documentHeight: number };
    assert.strictEqual(node._documentHeight, 120);
    await doc.at(240);
    await act();
    const height = node._documentHeight;
    assert.ok(height > 180, `the document is ${height} tall`);
    (doc.el as unknown as { _invalidate(stale: number): void })._invalidate(2);
    await act();
    assert.ok(
      Math.abs(node._documentHeight - height) <= 1,
      `${height} where a build has ${node._documentHeight}`,
    );
  },
);

test('a frame that turns a box a scroller holds below the end of the document lays nothing out', async (t) => {
  // A mail page's spinner turns at the foot of its message list, a
  // scroller far shorter than the list: the spinner's ink is far below the
  // end of the document, which was taken for reaching it, and every frame
  // laid the whole page out again — seconds a frame, on that page
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '@keyframes spin { from { transform: rotate(0) }' +
      ' to { transform: rotate(1turn) } }' +
      '#list { height: 60px; overflow: auto }' +
      '#rows { height: 400px }' +
      '#spin { display: inline-block; width: 12px; height: 12px;' +
      ' background: #aa0000; animation: spin 320ms linear infinite }' +
      '#after { height: 20px }</style>' +
      '<div id="list"><div id="rows"></div><span id="spin"></span></div>' +
      '<div id="after"></div>',
    300,
  );
  const node = doc.el as unknown as {
    _invalidate(stale: number, ...rest: unknown[]): void;
    _restyleInPlace(...rest: unknown[]): boolean;
  };
  const invalidated = t.mock.method(node, '_invalidate');
  const restyled = t.mock.method(node, '_restyleInPlace');
  const before = JSON.stringify(doc.style('spin').transform);
  await doc.at(96);
  assert.notStrictEqual(
    JSON.stringify(doc.style('spin').transform),
    before,
    'it turned',
  );
  assert.ok(restyled.mock.callCount() > 0, 'no frame was made');
  const laidOut = invalidated.mock.calls.filter(
    (call) => call.arguments[0] === 1,
  );
  assert.strictEqual(laidOut.length, 0, 'the document was laid out');
});

metric(
  'a frame that turns, scales or fades a ::before in the flow restyles it where it is and repaints what it draws, to the pixels a build draws',
  async (t) => {
    // Zen Garden 214's enso: an `h1::before` an animation scales and
    // fades, in the flow, built the document again and repainted all of
    // it at every frame — forty times a second, for a change no one saw
    const doc = await running(
      t,
      '<style>body { margin: 0; font: 14px sans-serif }' +
        '@keyframes k { from { transform: scale(1); opacity: 1 }' +
        ' to { transform: scale(1.5) rotate(45deg); opacity: .4 } }' +
        'h1 { margin: 20px; font-size: 20px }' +
        'h1::before { content: ""; display: inline-block; width: 30px;' +
        ' height: 30px; margin-right: 10px; vertical-align: middle;' +
        ' background: #aa0000; animation: k 320ms linear infinite }' +
        '@keyframes t { from { transform: translateX(0) }' +
        ' to { transform: translateX(30px) } }' +
        'p { margin: 20px }' +
        'p::before { content: ""; display: inline-block; width: 20px;' +
        ' height: 10px; margin: 0 6px; background: #0000aa;' +
        ' animation: t 320ms linear infinite }</style>' +
        '<h1>A heading</h1><p>flow text stays where it is</p>',
      300,
    );
    const rebuilt = t.mock.method(
      doc.el as unknown as { _rebuildFrame(reach: unknown): void },
      '_rebuildFrame',
    );
    const { repainted, frames } = await framesAgainstBuilds(doc, [48, 96]);
    assert.strictEqual(rebuilt.mock.callCount(), 0, 'restyled where it is');
    assert.ok(repainted.length > 0, 'something was repainted');
    assert.ok(
      repainted.every((r) => r !== doc.el),
      'only what it draws was repainted',
    );
    assert.ok(
      frames[0].some((v, i) => v !== frames[1][i]),
      'it moved',
    );
  },
);

metric(
  'a frame that grows a ::after’s shadow repaints as far as the shadow reaches now, to the pixels a build draws',
  async (t) => {
    const doc = await running(
      t,
      '<style>body { margin: 0; font: 14px sans-serif }' +
        '@keyframes g { from { box-shadow: 0 0 0 #000 }' +
        ' to { box-shadow: 12px 12px 0 #000 } }' +
        'p { margin: 20px }' +
        'p::after { content: ""; display: inline-block; width: 20px;' +
        ' height: 10px; margin-left: 6px; background: #0000aa;' +
        ' animation: g 320ms linear infinite }</style>' +
        '<p>flow text stays where it is</p>',
      300,
    );
    const rebuilt = t.mock.method(
      doc.el as unknown as { _rebuildFrame(reach: unknown): void },
      '_rebuildFrame',
    );
    const { frames } = await framesAgainstBuilds(doc, [48, 96, 144]);
    assert.strictEqual(rebuilt.mock.callCount(), 0, 'restyled where it is');
    assert.ok(
      frames[0].some((v, i) => v !== frames[1][i]),
      'it grew',
    );
  },
);

metric(
  'a frame that takes a ::after over a box it lies under paints it in its new place among its layers, to the pixels a build draws',
  async (t) => {
    const doc = await running(
      t,
      '<style>body { margin: 0 }' +
        '@keyframes z { from { z-index: 0 } to { z-index: 2 } }' +
        '#p { position: relative; height: 60px }' +
        '#p::after { content: ""; position: relative; display: block;' +
        ' width: 40px; height: 40px; background: #0000aa;' +
        ' animation: z 160ms linear }' +
        '#over { position: absolute; left: 20px; top: 20px; width: 40px;' +
        ' height: 40px; background: #aa0000; z-index: 1 }</style>' +
        '<div id="p"><div id="over"></div></div>',
      300,
    );
    const rebuilt = t.mock.method(
      doc.el as unknown as { _rebuildFrame(reach: unknown): void },
      '_rebuildFrame',
    );
    const { frames } = await framesAgainstBuilds(doc, [32, 128]);
    assert.strictEqual(rebuilt.mock.callCount(), 0, 'restyled where it is');
    assert.ok(
      frames[0].some((v, i) => v !== frames[1][i]),
      'it went over',
    );
  },
);

/** What moves a marquee in the panel below: its indent, which a frame lays
 *  out again where it is, and its letters' spacing, which it builds. */
const MARQUEES: [string, string][] = [
  [
    'laid out again',
    '@keyframes m { from { text-indent: 100% } to { text-indent: -100% } }',
  ],
  [
    'built again',
    '@keyframes m { from { letter-spacing: 0 } to { letter-spacing: 8px } }',
  ],
];

/** What `doc` keeps of its boxes, each a surface and what drew it: another
 *  where one was dropped and made again, though the surface itself is taken
 *  up again. */
const keptSurfaces = (doc: Awaited<ReturnType<typeof running>>) => [
  ...(
    doc.el as unknown as {
      _sprites: {
        kept: Map<
          object,
          { surface: { pixmap: { listenerCount(name: string): number } } }
        >;
      };
    }
  )._sprites.kept.values(),
];

for (const [how, keyframes] of MARQUEES) {
  metric(
    `a box turned in a perspective keeps its surface across the frames of an animation inside it that is ${how}, painting again only what moved, to the pixels a build draws`,
    async (t) => {
      // Zen Garden 219's sidebar: a panel turned in a perspective, larger
      // than a still surface is kept for, with marquees in it; a box in it
      // moving by a length, and one outside it too
      const doc = await running(
        t,
        '<style>body { margin: 0; font: 14px sans-serif }' +
          keyframes +
          '@keyframes s { from { left: 0 } to { left: 100px } }' +
          '#s { position: relative; width: 600px; height: 380px;' +
          ' perspective: 800px }' +
          '#w { position: absolute; left: 40px; top: 30px; width: 500px;' +
          ' height: 300px; background: #224466; transform: rotateY(30deg) }' +
          '#a { position: absolute; left: 20px; top: 40px; width: 300px;' +
          ' height: 24px; overflow: hidden; white-space: nowrap;' +
          ' color: #ffffff; background: #333333;' +
          ' animation: m 160ms linear infinite }' +
          // a box the frame moves and does not restyle: the one after it, as
          // it grows, in a box out of the flow
          '#g { position: absolute; top: 80px; left: 0; width: 440px }' +
          '#d { width: 40px; height: 20px; margin-left: 300px;' +
          ' background: #ffcc00; animation: h 160ms linear infinite }' +
          '@keyframes h { from { height: 10px } to { height: 90px } }' +
          '#e { width: 40px; height: 20px; margin-left: 380px;' +
          ' background: #00ccff }' +
          '#c { position: absolute; left: 20px; top: 200px; width: 200px;' +
          ' height: 40px; background: #aa0000 }' +
          '#b { position: absolute; top: 360px; width: 30px; height: 15px;' +
          ' background: #00aa00; animation: s 160ms linear infinite }</style>' +
          '<div id="s"><div id="w"><div id="a">a marquee name</div>' +
          '<div id="c"></div><div id="g"><div id="d"></div><div id="e">' +
          '</div></div></div><div id="b"></div></div>',
        640,
      );
      // a surface made for one paint, as the panel was painted at every frame
      const fresh = t.mock.method(
        doc.el as unknown as { _surface(w: number, h: number): unknown },
        '_surface',
      );
      await framesAgainstBuilds(doc, [24]);
      assert.ok(keptSurfaces(doc).length, 'a surface is kept');
      // the check builds the document, which drops it; the next frames'
      // come from the paint of each
      (doc.el as unknown as { _invalidate(stale: number): void })._invalidate(
        2,
      );
      await snapshot(doc.result, doc.el);
      const [first] = keptSurfaces(doc);
      const made = fresh.mock.callCount();
      const frames: Uint8ClampedArray[] = [];
      for (const ms of [48, 96]) {
        await doc.at(ms);
        frames.push(await snapshot(doc.result, doc.el));
        assert.strictEqual(keptSurfaces(doc)[0], first, 'its surface is kept');
      }
      assert.ok(
        frames[0].some((v, i) => v !== frames[1][i]),
        'it moved',
      );
      assert.strictEqual(
        fresh.mock.callCount(),
        made,
        'and no surface made for a paint alone',
      );
      // and frames on the kept surface are the pixels a build draws, the
      // box that moves gone round to the other end too, far from where it
      // was
      await framesAgainstBuilds(doc, [144, 176]);
    },
  );

  metric(
    `a surface kept across the frames of an animation that is ${how} is drawn through one context, however many frames paint it again`,
    async (t) => {
      // the panel and marquee above: each frame paints what moved on the
      // kept surface again, and each used to make a context that stayed on
      // the surface's pixmap — three listeners apiece, and node's
      // MaxListenersExceededWarning by the eleventh
      const doc = await running(
        t,
        '<style>body { margin: 0; font: 14px sans-serif }' +
          keyframes +
          '#s { position: relative; width: 600px; height: 380px;' +
          ' perspective: 800px }' +
          '#w { position: absolute; left: 40px; top: 30px; width: 500px;' +
          ' height: 300px; background: #224466; transform: rotateY(30deg) }' +
          '#a { position: absolute; left: 20px; top: 40px; width: 300px;' +
          ' height: 24px; overflow: hidden; white-space: nowrap;' +
          ' color: #ffffff; background: #333333;' +
          ' animation: m 160ms linear infinite }</style>' +
          '<div id="s"><div id="w"><div id="a">a marquee name</div></div></div>',
        640,
      );
      await snapshot(doc.result, doc.el);
      for (const ms of [24, 48, 72, 96, 120, 144]) {
        await doc.at(ms);
        await snapshot(doc.result, doc.el);
      }
      const surfaces = keptSurfaces(doc);
      assert.ok(surfaces.length > 0, 'a surface is kept');
      for (const { surface } of surfaces) {
        assert.strictEqual(
          surface.pixmap.listenerCount('_backing'),
          1,
          'one context on the surface',
        );
      }
    },
  );
}

metric(
  'a faded box drawn through its matrix keeps its group across the frames of an animation inside it, painting it again where they changed it, to the pixels a build draws',
  async (t) => {
    // a bar a frame moves inside a turned panel: the group kept for the
    // panel holds the bar where it was, until the frame says it moved
    const doc = await running(
      t,
      '<style>body { margin: 0 }' +
        '@keyframes s { from { left: 0 } to { left: 140px } }' +
        '#w { position: relative; width: 300px; height: 120px; margin: 30px;' +
        ' background: #224466; transform: rotate(8deg); opacity: .8 }' +
        '#a { position: absolute; left: 0; top: 40px; width: 60px;' +
        ' height: 24px; background: #ffcc00;' +
        ' animation: s 160ms linear infinite }</style>' +
        '<div id="w"><div id="a"></div></div>',
      400,
    );
    await doc.at(16);
    const made = surfacesMade(t);
    const { frames } = await framesAgainstBuilds(doc, [48, 96, 144]);
    assert.ok(
      frames[0].some((v, i) => v !== frames[1][i]),
      'it moved',
    );
    assert.ok(made() > 0, 'drawn from a group kept for it');
  },
);

metric(
  'a frame of the animations waits once the paint it is owed is two frames late, and is made anyway a quarter of a second on',
  async (t) => {
    const doc = await running(
      t,
      '<style>body { margin: 0; font: 14px sans-serif }' +
        '@keyframes m { from { text-indent: 100% } to { text-indent: -100% } }' +
        '#a { position: absolute; top: 30px; width: 150px; height: 20px;' +
        ' overflow: hidden; white-space: nowrap;' +
        ' animation: m 1600ms linear infinite }</style>' +
        '<div id="a">a marquee name</div>',
      300,
    );
    const el = doc.el as unknown as {
      _restyleInPlace(...rest: unknown[]): boolean;
      paint(ctx: unknown): void;
    };
    // a frame restyles the marquee, whatever it does after
    const built = t.mock.method(el, '_restyleInPlace');
    // a window that paints nothing: a server slower than the clock
    const paint = t.mock.method(el, 'paint', () => {});
    await doc.at(16);
    assert.strictEqual(built.mock.callCount(), 1, 'the first frame is made');
    await doc.at(32);
    assert.strictEqual(built.mock.callCount(), 2, 'and one ahead of the paint');
    await doc.at(208);
    assert.strictEqual(
      built.mock.callCount(),
      2,
      'and none while its paint is late',
    );
    await doc.at(272);
    assert.strictEqual(
      built.mock.callCount(),
      3,
      'until a quarter of a second has gone by',
    );
    await doc.at(304);
    const waiting = built.mock.callCount();
    await doc.at(400);
    assert.strictEqual(built.mock.callCount(), waiting, 'and it waits again');
    // the window paints again: the next frame is made at the clock's next
    paint.mock.restore();
    el.paint(doc.result.ctx);
    await doc.at(432);
    const before = waiting;
    assert.ok(built.mock.callCount() > before, 'a paint lets the next one go');
  },
);

metric(
  'a frame that builds a box in the flow again repaints the document',
  async (t) => {
    // a border's width is no length taken in place
    const doc = await running(
      t,
      '<style>body { margin: 0; font: 14px sans-serif }' +
        '@keyframes s { from { border-left-width: 0 }' +
        ' to { border-left-width: 100px } }' +
        '#a { width: 30px; height: 20px; background: #aa0000;' +
        ' border-left: 0 solid #0000aa; animation: s 160ms linear infinite }' +
        '</style><div id="a"></div><p>text after it</p>',
      300,
    );
    const { repainted } = await framesAgainstBuilds(doc, [48, 96]);
    assert.ok(repainted.includes(doc.el), 'the document was repainted');
  },
);

metric(
  'a frame that moves a box in the flow by a length lays it out again where it is, and repaints what moved, to the pixels a build draws',
  async (t) => {
    const doc = await running(
      t,
      '<style>body { margin: 0; font: 14px sans-serif }' +
        '@keyframes s { from { margin-left: 0 } to { margin-left: 100px } }' +
        '@keyframes h { from { height: 10px } to { height: 60px } }' +
        '#a { width: 30px; height: 20px; background: #aa0000;' +
        ' animation: s 160ms linear infinite }' +
        '#room { height: 120px }' +
        '#b { width: 30px; background: #0000aa;' +
        ' animation: h 160ms linear infinite }</style>' +
        '<div id="a"></div><div id="room"><div id="b"></div><p>text after' +
        ' it, pushed down as the box above grows</p></div>',
      300,
    );
    const rebuilt = t.mock.method(
      doc.el as unknown as { _rebuildFrame(reach: unknown): void },
      '_rebuildFrame',
    );
    const { repainted, frames } = await framesAgainstBuilds(doc, [48, 96]);
    assert.strictEqual(rebuilt.mock.callCount(), 0, 'laid out again');
    assert.ok(repainted.length > 0, 'something was repainted');
    assert.ok(
      repainted.every((r) => r !== doc.el),
      'only what moved was repainted',
    );
    assert.ok(
      frames[0].some((v, i) => v !== frames[1][i]),
      'it moved',
    );
  },
);

metric(
  'a frame that moves a ::before or an ::after out of the flow repaints it, to the pixels a build draws',
  async (t) => {
    // Zen Garden 215's robot rises into the page as an `aside::after`: a
    // pseudo-element has no element of its own to compare, and its frames
    // repainted nothing
    const doc = await running(
      t,
      '<style>body { margin: 0 }' +
        '@keyframes rise { from { top: 80px } to { top: 0 } }' +
        '#page { position: relative; height: 100px; background: #eeeeee }' +
        '#page::after { content: ""; position: absolute; left: 20px;' +
        ' width: 30px; height: 20px; background: #aa0000;' +
        ' animation: rise 160ms linear infinite }</style>' +
        '<div id="page"></div>',
      300,
    );
    const { repainted, frames } = await framesAgainstBuilds(doc, [48, 96]);
    assert.ok(repainted.length > 0, 'something was repainted');
    assert.ok(
      repainted.every((r) => r !== doc.el),
      'only what moved was repainted',
    );
    assert.ok(
      frames[0].some((v, i) => v !== frames[1][i]),
      'it moved',
    );
  },
);

metric(
  'a frame that changes the ::before or the ::after of a display: contents element in a flex box repaints it, to the pixels a build draws',
  async (t) => {
    // each an item of the box around the element, which has none to find
    // them in or to compare: what moves here, in the flow and out of it
    const doc = await running(
      t,
      '<style>body { margin: 0 }' +
        '@keyframes turn { from { transform: rotate(0deg) }' +
        ' to { transform: rotate(45deg) } }' +
        '@keyframes rise { from { top: 80px } to { top: 0 } }' +
        '#row { display: flex; gap: 4px; position: relative; height: 100px;' +
        ' background: #eeeeee }' +
        '#c { display: contents }' +
        '#c::before { content: ""; width: 30px; height: 20px;' +
        ' background: #0000aa; animation: turn 160ms linear infinite }' +
        '#c::after { content: ""; position: absolute; left: 60px;' +
        ' width: 30px; height: 20px; background: #aa0000;' +
        ' animation: rise 160ms linear infinite }</style>' +
        '<div id="row"><div id="c"><div style="width:10px"></div></div></div>',
      300,
    );
    const { repainted, frames } = await framesAgainstBuilds(doc, [48, 96]);
    assert.ok(repainted.length > 0, 'something was repainted');
    assert.ok(
      frames[0].some((v, i) => v !== frames[1][i]),
      'it moved',
    );
  },
);

metric(
  'a frame of a box fixed to the viewport repaints it where the viewport has it, however far the pane has scrolled the document under it',
  async (t) => {
    // Zen Garden 215's starburst turns, fixed to the viewport, behind its
    // robot rising the same way: a frame repainted where each was laid out,
    // at the document's top, and they moved only as a scroll repainted them
    const doc = await running(
      t,
      '<style>body { margin: 0 } #tall { height: 1000px }' +
        '@keyframes spin { to { transform: rotate(360deg) } }' +
        '@keyframes rise { from { top: 120px } to { top: 40px } }' +
        '#star { position: fixed; top: 20px; left: 20px; width: 80px;' +
        ' height: 20px; background: #000080;' +
        ' animation: spin 160ms linear infinite }' +
        '#bot::after { content: ""; position: fixed; top: 40px; left: 200px;' +
        ' width: 40px; height: 40px; background: #aa0000;' +
        ' animation: rise 160ms linear infinite }</style>' +
        '<div id="tall"></div><div id="star"></div><div id="bot"></div>',
      400,
      inPane,
    );
    const pane = screen.getByTestName('pane') as DrawnNode & {
      scrollTo(y: number): void;
    };
    await act(async () => pane.scrollTo(100));
    const shot = async (): Promise<Uint8ClampedArray> => {
      await act();
      const { x, y, width, height } = pane.abs;
      return new Promise((ok, fail) =>
        (
          doc.result.ctx as unknown as {
            getImageData(
              x: number,
              y: number,
              w: number,
              h: number,
              cb: (e: unknown, d: { data: Uint8ClampedArray }) => void,
            ): void;
          }
        ).getImageData(x, y, width, height, (e, d) =>
          e ? fail(e) : ok(d.data),
        ),
      );
    };
    const frames: Uint8ClampedArray[] = [];
    for (const ms of [48, 96]) {
      await doc.at(ms);
      const drawn = await shot();
      // the whole element painted again, at the same moment
      (
        doc.el as unknown as { invalidate(layout: boolean, at: unknown): void }
      ).invalidate(false, doc.el);
      const whole = await shot();
      assert.ok(
        drawn.every((v, i) => v === whole[i]),
        `at ${ms} ms the frame drew what a whole repaint does`,
      );
      frames.push(drawn);
    }
    assert.ok(
      frames[0].some((v, i) => v !== frames[1][i]),
      'they moved',
    );
  },
);

metric(
  "a frame of an inline element's fade fades its text, in place, to the pixels a build draws",
  async (t) => {
    // a prompt's cursor that blinks by its opacity: its text is in its
    // paragraph's glyphs, drawn in the ink the frame's fade gives them, and
    // its background on the line beside them
    const doc = await running(
      t,
      '<style>body { margin: 0; font: 14px sans-serif }' +
        '@keyframes blink { from { opacity: .9 } to { opacity: .1 } }' +
        '#c { color: #aa0000; background: #ffff00;' +
        ' animation: blink 160ms linear infinite }</style>' +
        '<p>a prompt <span id="c">_ </span>blinking</p>',
      300,
    );
    const tree = treeOf(doc.el);
    await doc.at(32);
    assert.ok(treeOf(doc.el) === tree, 'the document was built again');
    const { frames } = await framesAgainstBuilds(doc, [64, 112]);
    assert.ok(
      frames[0].some((v, i) => v !== frames[1][i]),
      'it faded',
    );
  },
);

metric(
  'a frame that takes an opacity off 1, or back to it, fades a block or an inline element in place, to the pixels a build draws',
  async (t) => {
    // named in will-change for as long as the animation runs, the opacity
    // makes the element a layer of its context at 1 as well, and the order
    // the document paints in is the same on both sides of 1
    const doc = await running(
      t,
      '<style>body { margin: 0; font: 14px sans-serif }' +
        '@keyframes out { from { opacity: 1 } to { opacity: .2 } }' +
        '#c { color: #aa0000; background: #ffff00;' +
        ' animation: out 160ms linear infinite }' +
        '#b { width: 60px; padding: 4px; background: #0000aa;' +
        ' color: #ffffff; animation: out 160ms linear infinite }</style>' +
        '<p>a prompt <span id="c">_ </span>blinking</p>' +
        '<div id="b">a block</div>',
      300,
    );
    const tree = treeOf(doc.el);
    await doc.at(16);
    assert.ok(treeOf(doc.el) === tree, 'the document was built again');
    // off 1, back at 1 as an iteration begins, and off it again
    const { frames } = await framesAgainstBuilds(doc, [32, 160, 176]);
    assert.ok(
      frames[1].some((v, i) => v !== frames[2][i]),
      'it faded',
    );
  },
);

metric(
  'a frame that takes a box out of the plane by translate, rotate or scale restyles it in place, to the pixels a build draws',
  async (t) => {
    // the first two start flat, at `none`, and leave the plane at their
    // first frame; the third deepens a box a turn has already taken out of
    // it. Each is drawn through a projection, and reaches where that puts it
    const doc = await running(
      t,
      '<style>body { margin: 0 }' +
        '.s { position: relative; width: 300px; height: 120px;' +
        ' perspective: 300px }' +
        '.w { position: absolute; left: 50px; top: 20px; width: 200px;' +
        ' height: 80px; background: #aa0000 }' +
        '@keyframes tilt { to { rotate: y 60deg } }' +
        '@keyframes rise { to { translate: 0 0 100px } }' +
        '@keyframes deepen { to { scale: 1 1 3 } }' +
        '#a { animation: tilt 160ms linear }' +
        '#b { animation: rise 160ms linear }' +
        '#c { animation: deepen 160ms linear; transform: rotateY(40deg) }' +
        '</style><div class="s"><div class="w" id="a"></div></div>' +
        '<div class="s"><div class="w" id="b"></div></div>' +
        '<div class="s"><div class="w" id="c"></div></div>',
      300,
    );
    const tree = treeOf(doc.el);
    await doc.at(32);
    assert.ok(treeOf(doc.el) === tree, 'the document was built again');
    const { frames } = await framesAgainstBuilds(doc, [48, 96, 144]);
    assert.ok(
      frames[0].some((v, i) => v !== frames[2][i]),
      'they moved',
    );
  },
);

metric(
  'a hover that pauses a running animation holds it, in place',
  async (t) => {
    // Zen Garden 219's marquees stop under the pointer
    const doc = await running(
      t,
      '<style>body { margin: 0 } @keyframes f { from { opacity: 0 } to { opacity: 1 } }' +
        '#m { animation: f 160ms linear infinite }' +
        '#m:hover { animation-play-state: paused }</style><p id="m">marquee</p>',
      300,
    );
    await doc.at(48);
    const tree = treeOf(doc.el);
    const target = findElement(doc.el, 'm');
    const rect = doc.el.elementRect(target as never)!;
    const { abs } = doc.el as unknown as { abs: { x: number; y: number } };
    doc.el.setHover(abs.x + rect.x + 4, abs.y + rect.y + rect.height / 2);
    await doc.at(64);
    const held = doc.style('m').opacity;
    await doc.at(128);
    assert.strictEqual(doc.style('m').opacity, held, 'held under the pointer');
    assert.ok(treeOf(doc.el) === tree, 'the document was built again');
    doc.el.clearHover();
    await doc.at(160);
    assert.strictEqual(round(doc.style('m').opacity), round(held + 0.2));
  },
);

// --- a box whose transform is animating -------------------------------------
//
// Drawn on a surface once and drawn through each frame's matrix after it,
// where the context draws such a box on a surface at all (`paintSprite`) —
// the in-process server's does, as X11's does. Each frame here is held to a
// build of the whole document at the same moment, which draws the box on a
// surface made for it then.

const CARD =
  '<style>body { margin: 0; font: 14px sans-serif }' +
  '#card { width: 120px; margin: 30px; padding: 8px; background: #ddeeff;' +
  ' border: 2px solid #335577; box-shadow: 0 2px 6px #00000066 }' +
  '@keyframes r { to { transform: rotate(90deg) } }</style>';

const CARD_TEXT = '<b>A card</b> with a line of text that wraps';

/** How many surfaces the kept ones were made of, from now on. */
function surfacesMade(t: TestContext): () => number {
  const make = t.mock.method(SpriteStore.prototype, 'make');
  return () => make.mock.callCount();
}

/** What the document draws now with nothing kept: each box drawn on a
 *  surface made for the paint alone, as every one was before. */
async function drawnAlone(
  t: TestContext,
  doc: Awaited<ReturnType<typeof running>>,
): Promise<Uint8ClampedArray> {
  t.mock.method(SpriteStore.prototype, 'make', () => null);
  const el = doc.el as unknown as {
    _sprites: { clear(): void } | null;
    _invalidate(stale: number): void;
  };
  el._sprites?.clear();
  el._invalidate(0);
  return snapshot(doc.result, doc.el);
}

/** The surfaces a document keeps, by box. */
const kept = (el: HtmlViewNode) =>
  (el as unknown as { _sprites: { size: number } | null })._sprites?.size ?? 0;

/** Whether each frame drew something other than the one before. */
function moved(frames: Uint8ClampedArray[]): boolean {
  return frames.every(
    (frame, i) => i === 0 || frame.some((v, j) => v !== frames[i - 1][j]),
  );
}

metric(
  'a turning box is drawn from a surface it keeps, to the pixels a build draws',
  async (t) => {
    const made = surfacesMade(t);
    const doc = await running(
      t,
      CARD +
        '<style>#card { animation: r 640ms linear }</style>' +
        `<div id="card">${CARD_TEXT}</div>`,
      300,
    );
    await doc.at(16);
    assert.strictEqual(made(), 1, 'drawn on a surface once it turned');
    assert.strictEqual(kept(doc.el), 1, 'and the surface kept');
    await doc.at(160);
    assert.strictEqual(made(), 1, 'and not drawn again as it turned');
    const { frames } = await framesAgainstBuilds(doc, [176, 320]);
    assert.ok(moved(frames), 'it turned');
    assert.strictEqual(
      kept(doc.el),
      1,
      'the builds’ boxes keep one between them',
    );
    // a build draws it on a kept surface too: held to a surface made for
    // one paint, as each was before any was kept
    await doc.at(336);
    const drawn = await snapshot(doc.result, doc.el);
    const alone = await drawnAlone(t, doc);
    assert.ok(
      drawn.every((v, i) => v === alone[i]),
      'what a surface made for the paint alone draws',
    );
  },
);

metric(
  'a turning box moved a fraction of a pixel is drawn again where it falls',
  async (t) => {
    // what is on the surface is snapped to the pixel grid from where its
    // corner falls within a pixel, which a translation moves
    const doc = await running(
      t,
      CARD +
        '<style>@keyframes m { to { transform: translateX(7.3px) rotate(90deg) } }' +
        '#card { animation: m 640ms linear }</style>' +
        `<div id="card">${CARD_TEXT}</div>`,
      300,
    );
    const { frames } = await framesAgainstBuilds(doc, [48, 96, 144]);
    assert.ok(moved(frames), 'it moved');
  },
);

metric(
  'a box that grows and fades in at once keeps its surface, faded as a group',
  async (t) => {
    // a turn, a scale and an opacity are where and how faded the surface
    // is drawn, and leave what is on it as it was
    const made = surfacesMade(t);
    const doc = await running(
      t,
      CARD +
        '<style>@keyframes z { from { transform: scale(.5); opacity: 0 }' +
        ' to { transform: scale(1.5); opacity: .9 } }' +
        '#card { animation: z 640ms linear }</style>' +
        `<div id="card">${CARD_TEXT}</div>`,
      300,
    );
    await doc.at(32);
    const first = made();
    await doc.at(160);
    assert.strictEqual(made(), first, 'one surface all the way');
    const { frames } = await framesAgainstBuilds(doc, [176, 320]);
    assert.ok(moved(frames), 'it grew');
  },
);

metric(
  'a fading box keeps the surface its group is drawn on, to the pixels a build draws',
  async (t) => {
    // a frame of a fade draws the group at another opacity and paints
    // nothing, on any backend with a surface to keep
    const made = surfacesMade(t);
    const doc = await running(
      t,
      CARD +
        '<style>@keyframes f { from { opacity: .2 } to { opacity: .9 } }' +
        '#card { animation: f 640ms linear }</style>' +
        `<div id="card">${CARD_TEXT}</div>`,
      300,
    );
    await doc.at(16);
    assert.strictEqual(made(), 1, 'drawn on a surface once');
    await doc.at(160);
    assert.strictEqual(made(), 1, 'and not drawn again as it faded');
    const { frames } = await framesAgainstBuilds(doc, [176, 320]);
    assert.ok(moved(frames), 'it faded');
    await doc.at(336);
    const drawn = await snapshot(doc.result, doc.el);
    const alone = await drawnAlone(t, doc);
    assert.ok(
      drawn.every((v, i) => v === alone[i]),
      'what a surface made for the paint alone draws',
    );
  },
);

metric(
  'what changes inside a turning box, or with its turn, draws its surface again',
  async (t) => {
    // a colour animating inside it, a box inside it turning on its own, and
    // a turning box's own background animating with its turn: each frame
    // draws what is on the surface again, as a build does
    const doc = await running(
      t,
      CARD +
        '<style>@keyframes c { from { color: #ff0000 } to { color: #0000ff } }' +
        '@keyframes rb { from { transform: rotate(10deg); background: #ffffff }' +
        ' to { transform: rotate(60deg); background: #ffcc00 } }' +
        '#a { animation: r 640ms linear } #a b { animation: c 640ms linear }' +
        '#n { animation: r 640ms linear }' +
        '#n i { display: inline-block; animation: r 320ms linear infinite }' +
        '#o { animation: rb 640ms linear }</style>' +
        `<div id="card"><div id="a">${CARD_TEXT}</div>` +
        `<div id="n"><i>turning</i> inside</div>` +
        '<div id="o">turning and colouring</div></div>',
      300,
    );
    const { frames } = await framesAgainstBuilds(doc, [48, 96, 112]);
    assert.ok(moved(frames), 'they changed');
  },
);

metric(
  'a hover in a turning box, a selection across it, and a resize draw its surface again',
  async (t) => {
    const source =
      CARD +
      '<style>#card { width: 40%; animation: r 640ms linear }' +
      '#card:hover b { color: #ff0000; background: #ffff00 }</style>' +
      `<div id="card">${CARD_TEXT}</div>`;
    const doc = await running(t, source, 300);
    await doc.at(48);
    const made = surfacesMade(t);
    // the pointer over the middle of the card, which a turn about it keeps
    // under the pointer
    const rect = doc.el.elementRect(findElement(doc.el, 'card') as never)!;
    const { abs } = doc.el as unknown as { abs: { x: number; y: number } };
    doc.el.setHover(
      abs.x + rect.x + rect.width / 2,
      abs.y + rect.y + rect.height / 2,
    );
    await framesAgainstBuilds(doc, [64]);
    assert.ok(made() > 0, 'drawn again under the pointer');
    // drawn again with the pointer gone, before the selection is made
    doc.el.clearHover();
    await doc.at(72);
    await act(async () => {
      (doc.node as unknown as { selectAll(): void }).selectAll();
    });
    assert.ok(doc.el.selectionRange, 'selected');
    await framesAgainstBuilds(doc, [80]);
    await act(async () => {
      (doc.node as unknown as { clearSelection(): void }).clearSelection();
    });
    await doc.result.rerender(
      h(
        'box',
        { style: { width: 220, flexDirection: 'column' } },
        h(Html, { source, partial: false, 'data-testname': 'doc' }),
      ),
    );
    await framesAgainstBuilds(doc, [96, 112]);
  },
);

metric(
  'a hover that recolours a drawing in a turning box draws its surface again',
  async (t) => {
    // what the rules give the shapes in a drawing is no box's style
    // (`BoxTree.shapeStyler`): a hover changes it and restyles no box
    const doc = await running(
      t,
      CARD +
        '<style>#card { animation: r 640ms linear }' +
        '#s:hover path { fill: #ff0000 }</style>' +
        '<div id="card">A drawing <svg id="s" width="24" height="24">' +
        '<path d="M0 0h24v24H0z" fill="#0000ff"/></svg></div>',
      300,
    );
    await doc.at(48);
    const made = surfacesMade(t);
    const rect = doc.el.elementRect(findElement(doc.el, 's') as never)!;
    const { abs } = doc.el as unknown as { abs: { x: number; y: number } };
    doc.el.setHover(
      abs.x + rect.x + rect.width / 2,
      abs.y + rect.y + rect.height / 2,
    );
    await framesAgainstBuilds(doc, [64]);
    assert.ok(made() > 0, 'drawn again under the pointer');
  },
);

metric(
  'a turning box at a display scale of 2 is drawn from its surface where a build draws it',
  async (t) => {
    const made = surfacesMade(t);
    const doc = await running(
      t,
      CARD +
        '<style>#card { animation: r 640ms linear }</style>' +
        `<div id="card">${CARD_TEXT}</div>`,
      300,
      render2x,
    );
    await doc.at(32);
    const first = made();
    await doc.at(160);
    assert.strictEqual(made(), first, 'one surface all the way');
    const { frames } = await framesAgainstBuilds(doc, [176, 320]);
    assert.ok(moved(frames), 'it turned');
  },
);

metric(
  'a turning box keeps no surface once its animation is over',
  async (t) => {
    // back unturned at its end, it draws on no surface: the one kept for
    // the animation is given up
    const doc = await running(
      t,
      CARD +
        '<style>#card { animation: r 160ms linear }</style>' +
        `<div id="card">${CARD_TEXT}</div>`,
      300,
    );
    await doc.at(80);
    assert.strictEqual(kept(doc.el), 1, 'kept while it turns');
    await doc.at(176);
    assert.strictEqual(doc.clock.pending, false, 'over');
    assert.strictEqual(kept(doc.el), 0, 'and given up');
    await framesAgainstBuilds(doc, [192]);
  },
);

metric(
  'a still box drawn on a surface keeps a small one, and draws a large one where each paint reaches it',
  async (t) => {
    // a faded card, and a turned one, are composited from what they drew
    // the paint before; a panel past the size kept still is drawn again
    const made = surfacesMade(t);
    const { result, node } = await render(
      '<style>body { margin: 0; font: 14px sans-serif }' +
        '.c { width: 120px; margin: 30px; padding: 8px; background: #ddeeff;' +
        ' border: 2px solid #335577; box-shadow: 0 2px 6px #00000066 }' +
        '#faded:hover b { color: #ff0000 }</style>' +
        `<div id="faded" class="c" style="opacity:.6">${CARD_TEXT}</div>` +
        `<div class="c" style="transform:rotate(5deg)">${CARD_TEXT}</div>` +
        '<div class="c" style="opacity:.6;width:600px;height:300px">' +
        `${CARD_TEXT}</div>`,
      700,
    );
    const el = view(node);
    const invalidate = (stale: number) =>
      (el as unknown as { _invalidate(stale: number): void })._invalidate(
        stale,
      );
    assert.strictEqual(made(), 2, 'the card and the turned card');
    const drawn = await snapshot(result, el);
    invalidate(0);
    const again = await snapshot(result, el);
    assert.strictEqual(made(), 2, 'and nothing made again to paint them');
    assert.ok(
      drawn.every((v, i) => v === again[i]),
      'what they drew before',
    );
    // a hover in the faded card draws its group again, to what a build of
    // the document under the pointer draws
    const rect = el.elementRect(findElement(el, 'faded') as never)!;
    const { abs } = el as unknown as { abs: { x: number; y: number } };
    el.setHover(abs.x + rect.x + 10, abs.y + rect.y + rect.height / 2);
    const hovered = await snapshot(result, el);
    assert.ok(made() > 2, 'drawn again under the pointer');
    invalidate(2);
    const built = await snapshot(result, el);
    assert.ok(
      hovered.every((v, i) => v === built[i]),
      'what a build under the pointer draws',
    );
    assert.ok(
      hovered.some((v, i) => v !== again[i]),
      'the hover changed it',
    );
    el.clearHover();
    await act();
    const alone = await drawnAlone(t, {
      el,
      result,
    } as unknown as Awaited<ReturnType<typeof running>>);
    assert.ok(
      drawn.every((v, i) => v === alone[i]),
      'what a surface made for the paint alone draws',
    );
  },
);

metric(
  'a still box keeps its surface while something else on the page animates',
  async (t) => {
    // the frames give up only what was kept for an animation of their own
    const made = surfacesMade(t);
    const doc = await running(
      t,
      CARD +
        '<style>@keyframes c { from { color: #ff0000 } to { color: #0000ff } }' +
        '#x { animation: c 640ms linear }</style>' +
        '<p id="x">a colour that changes</p>' +
        `<div id="card" style="opacity:.6">${CARD_TEXT}</div>`,
      300,
    );
    assert.strictEqual(made(), 1, 'the faded card');
    await doc.at(160);
    const el = doc.el as unknown as { _invalidate(stale: number): void };
    el._invalidate(0);
    await act();
    assert.strictEqual(made(), 1, 'kept through ten frames of another');
  },
);

test('a paused animation holds where it was, and plays on from there', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes slide { from { margin-left: 0 } to { margin-left: 100px } }' +
      '#a { animation: slide 160ms linear }' +
      '#a.paused { animation-play-state: paused }</style><p id="a">x</p>',
  );
  const left = () => doc.style('a').marginLeft;
  const a = findElement(doc.el, 'a');
  await doc.at(48);
  assert.strictEqual(left(), 30);
  a.attribs.class = 'paused';
  doc.el.touchDocument();
  await doc.at(64);
  assert.strictEqual(left(), 40, 'paused where the change found it');
  // nothing is asked for while it is held
  assert.strictEqual(doc.clock.pending, false);
  await doc.at(160);
  assert.strictEqual(left(), 40);
  delete a.attribs.class;
  doc.el.touchDocument();
  await doc.at(176);
  assert.strictEqual(left(), 40);
  await doc.at(224);
  assert.strictEqual(left(), 70);
});

test('an animation a style stops naming is over, and named again starts again', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes f { from { opacity: 0 } to { opacity: 1 } }' +
      '.on { animation: f 160ms linear }</style>' +
      '<p id="a" class="on">x</p><p id="b" class="on">x</p>',
  );
  const a = findElement(doc.el, 'a');
  await doc.at(80);
  assert.strictEqual(doc.style('a').opacity, 0.5);
  a.attribs.class = '';
  doc.el.touchDocument();
  await doc.at(96);
  assert.strictEqual(doc.style('a').opacity, 1);
  a.attribs.class = 'on';
  doc.el.touchDocument();
  await doc.at(112);
  // started again, where its sibling, which kept it, is further on
  assert.strictEqual(doc.style('a').opacity, 0);
  assert.strictEqual(doc.style('b').opacity, 0.7);
});

test('an element not displayed runs no animation, and asks for no frame', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes f { from { opacity: 0 } to { opacity: 1 } }' +
      '#a { animation: f 1s infinite; display: none }' +
      '#c { animation: f 1s infinite }</style>' +
      '<p id="a">x</p><div style="display: none"><p id="c">x</p></div>',
  );
  assert.strictEqual(doc.clock.pending, false);
});

test('an animation in what draws nothing asks for no frame, but one with something seen in it, one that shows it, and one a page hears do', async (t) => {
  // A slide deck keeps every slide but one `visibility: hidden`, and its
  // loops on those had a restyle at every frame, half a core with nothing
  // on screen moving. Each of the last three can show what moves.
  const rule =
    '@keyframes f { from { opacity: 0 } to { opacity: 1 } }' +
    '@keyframes v { from { visibility: hidden } to { visibility: visible } }';
  const none = await running(
    t,
    `<style>${rule}#a { animation: f 1s infinite; visibility: hidden }` +
      '#b { visibility: hidden } #c { animation: f 1s infinite }</style>' +
      '<p id="a">x</p><div id="b"><p id="c">x</p></div>',
  );
  assert.strictEqual(none.clock.pending, false, 'nothing seen moves');
  cleanup();
  const seen = await running(
    t,
    `<style>${rule}#a { animation: f 1s infinite; visibility: hidden }` +
      '#a b { visibility: visible }</style><p id="a">x <b>y</b></p>',
  );
  assert.strictEqual(seen.clock.pending, true, 'what it holds is seen');
  cleanup();
  const shows = await running(
    t,
    `<style>${rule}#a { animation: v 1s infinite; visibility: hidden }` +
      '</style><p id="a">x</p>',
  );
  assert.strictEqual(shows.clock.pending, true, 'it animates visibility');
  cleanup();
  const heard = await running(
    t,
    `<style>${rule}#a { animation: f 1s infinite; visibility: hidden }` +
      '</style><p id="a">x</p>',
    400,
    (source, width) => render(source, width, { _cssEventsHeard: () => true }),
  );
  assert.strictEqual(heard.clock.pending, true, 'a page hears its events');
});

test('a document drawn at rest asks for no frame', async (t) => {
  const clock = holdClock(t, animationClock);
  const { node } = await render(
    '<style>@keyframes f { from { opacity: 0 } to { opacity: .5 } }' +
      '#a { animation: f 1s infinite forwards }</style><p id="a">x</p>',
    400,
    { animate: false },
  );
  assert.strictEqual(clock.pending, false);
  assert.strictEqual(styleOf(node, 'a').opacity, 0.5);
});

test('an element that is taken away takes its timer with it', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes f { from { opacity: 0 } to { opacity: 1 } }' +
      '#a { animation: f 1s infinite }</style><p id="a">x</p>',
  );
  assert.strictEqual(doc.clock.pending, true);
  await doc.result.unmount();
  assert.strictEqual(doc.clock.pending, false);
});

// --- sprites: an animation a layer of its own can carry -----------------------
//
// react-x11's surface presenter on macOS asks a drawn element for the parts
// of its drawing it may lift onto layers of their own (`Node.sprites()`,
// sidorares/react-x11#819), and runs their animations in the render server.
// Nothing asks in this suite: these ask as the presenter would, and answer
// as it would.

/** A context that records what is filled, where its translation puts it,
 *  and does nothing else. */
function recorder() {
  const fills: {
    style: unknown;
    x: number;
    y: number;
    w: number;
    h: number;
  }[] = [];
  let tx = 0;
  let ty = 0;
  const saved: [number, number][] = [];
  const own = {
    fillStyle: null as unknown,
    globalAlpha: 1,
    save() {
      saved.push([tx, ty]);
    },
    restore() {
      [tx, ty] = saved.pop() ?? [0, 0];
    },
    translate(x: number, y: number) {
      tx += x;
      ty += y;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      fills.push({ style: own.fillStyle, x: x + tx, y: y + ty, w, h });
    },
    drawImage() {
      images.count += 1;
    },
  };
  const images = { count: 0 };
  const ctx = new Proxy(own, {
    get: (target, key) =>
      key in target ? target[key as keyof typeof target] : () => undefined,
  });
  return { ctx, fills, images };
}

const near = (a: number, b: number, by = 1e-6) => Math.abs(a - b) <= by;

test('a fade is on no layer where it holds a box that a clip around it does not cut', async (t) => {
  // a layer is cut to the clips around its box, and what the box holds that
  // is positioned from further out goes past them, faded with the rest
  const page = (held: string) =>
    '<style>@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
    '#a { animation: fade 160ms linear; width: 40px; height: 20px }' +
    '#c { overflow: hidden; width: 30px }' +
    `#a b { position: absolute; ${held} }</style>` +
    '<div style="position: relative"><div id="c"><div id="a"><b>x</b></div>' +
    '</div></div>';
  const past = await running(t, page('top: 0'));
  await past.at(48);
  assert.strictEqual(past.el.sprites()?.length ?? 0, 0);
  cleanup();
  const inside = await running(
    t,
    page('top: 0').replace('#c {', '#c { position: relative;'),
  );
  await inside.at(48);
  assert.strictEqual(inside.el.sprites()?.length, 1);
});

test('an element whose animation a layer can carry is offered as a sprite: its frames sampled as the document runs them, its delay from now', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      '#a { animation: fade 160ms linear; width: 40px; height: 20px;' +
      ' background: red; opacity: .8 }</style><div id="a"></div>',
  );
  await doc.at(48);
  const sprites = doc.el.sprites();
  assert.strictEqual(sprites?.length, 1);
  const [sprite] = sprites!;
  const box = boxOf(doc.el, 'a');
  const abs = (doc.el as unknown as DrawnNode).abs;
  assert.deepStrictEqual(sprite.rect, {
    x: abs.x + box.x,
    y: abs.y + box.y,
    width: box.width,
    height: box.height,
  });
  const [fade] = sprite.animations;
  assert.deepStrictEqual(
    [fade.property, fade.duration, fade.repeat, fade.delay],
    ['opacity', 160, 1, -48],
  );
  // a display's frames: from 0, through half way at half time, to a breath
  // short of 1
  const values = fade.values as number[];
  assert.strictEqual(values.length, 11);
  assert.strictEqual(values[0], 0);
  assert.ok(near(values[5], 0.5));
  assert.ok(values[10] > 0.99 && values[10] < 1);
  // what it rests at once it is over, filling nothing: its own value
  assert.strictEqual(sprite.opacity, 0.8);
  // a frame later the same part, sampled once, its delay from the new now
  await doc.at(64);
  const [again] = doc.el.sprites()!;
  assert.strictEqual(again.key, sprite.key);
  assert.ok(again.animations[0].values === fade.values, 'not sampled again');
  assert.strictEqual(again.animations[0].delay, -64);
});

test('a turn is offered as matrices about the transform origin, a whole turn turning, and an alternating slide as two iterations a cycle', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes spin { to { transform: rotate(360deg) } }' +
      '@keyframes slide { to { transform: translateX(30px) } }' +
      '#s { animation: spin 256ms linear infinite; width: 10px; height: 10px;' +
      ' background: red }' +
      '#t { animation: slide 160ms 3 alternate linear; width: 10px;' +
      ' height: 10px; margin-top: 20px; background: blue }</style>' +
      '<div id="s"></div><div id="t"></div>',
  );
  const sprites = doc.el.sprites()!;
  const abs = (doc.el as unknown as DrawnNode).abs;
  const s = boxOf(doc.el, 's');
  const spin = sprites.find((p) => p.rect.y === abs.y + s.y)!;
  assert.deepStrictEqual(spin.origin, {
    x: abs.x + s.x + 5,
    y: abs.y + s.y + 5,
  });
  const [turn] = spin.animations;
  assert.deepStrictEqual(
    [turn.property, turn.duration, turn.repeat],
    ['transform', 256, Infinity],
  );
  // every frame the turn its time has — which no interpolation of the
  // matrices of `rotate(0)` and `rotate(360deg)`, the same one, would give
  const matrices = turn.values as number[][];
  const n = matrices.length - 1;
  matrices.forEach((m, k) => {
    const angle = (2 * Math.PI * Math.min(k, n - 1e-6)) / n;
    assert.ok(
      near(m[0], Math.cos(angle), 1e-3) && near(m[1], Math.sin(angle), 1e-3),
      `frame ${k} of ${n}: ${m}`,
    );
  });
  const slide = sprites.find((p) => p !== spin)!;
  const [move] = slide.animations;
  // there and back is the cycle, run a time and a half
  assert.deepStrictEqual([move.duration, move.repeat], [320, 1.5]);
  // there 30px, and back: the value each frame's time has
  const slid = move.values as number[][];
  const last = slid.length - 1;
  slid.forEach((m, k) => {
    const u = k === last ? 320 - 1e-3 : (k / last) * 320;
    const x = u <= 160 ? (30 * u) / 160 : (30 * (320 - u)) / 160;
    assert.ok(near(m[4], x, 1e-6), `frame ${k}: ${m[4]} for ${x}`);
  });
});

test('a turn out of the plane goes over as `matrix3d()` frames, each the 4×4 of its time seen in the perspective the document sees the box in, so that its layer has the box where the document draws it; the fade of a box turned out of the plane carries the turn', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes flip { to { transform: rotateY(180deg) } }' +
      '@keyframes fade { from { opacity: .2 } }' +
      'body { margin: 0 }' +
      '#s { perspective: 200px; perspective-origin: 30% 40%;' +
      ' padding: 10px 30px }' +
      '#f { width: 40px; height: 20px; background: red;' +
      ' transform-origin: 30% 60% 6px; animation: flip 160ms linear infinite }' +
      '#t { margin-top: 40px; width: 40px; height: 20px; background: blue;' +
      ' transform: translateX(20px) rotateX(30deg);' +
      ' animation: fade 160ms linear infinite }</style>' +
      '<div id="s"><div id="f"></div><div id="t"></div></div>',
  );
  await doc.at(48);
  const abs = (doc.el as unknown as DrawnNode).abs;
  const sprites = doc.el.sprites()! as DocumentSprite[];
  assert.strictEqual(sprites.length, 2);
  const of = (id: string) =>
    sprites.find((p) => p.rect.y === abs.y + boxOf(doc.el, id).y)!;
  const flip = of('f');
  const frames = flip.animations[0].values as number[][];
  assert.strictEqual(frames.length, 11);
  assert.ok(
    frames.every((m) => m.length === 16),
    'each a matrix3d',
  );
  // a display's frame each 16ms, the fourth the document's now: the
  // layer's corners are where the document draws the box's, and so are
  // they where it rests, a loop resting where it is
  assert.ok(
    samePoints(layerCorners(flip, frames[3]), drawnCorners(doc.el, 'f')),
  );
  assert.ok(samePoints(layerCorners(flip), drawnCorners(doc.el, 'f')));
  await doc.at(80);
  assert.ok(
    samePoints(layerCorners(flip, frames[5]), drawnCorners(doc.el, 'f')),
  );
  // the fading box, turned out of the plane and moved 20px across: its
  // layer is placed where it would be with no transform, and turned and
  // seen as the document draws it
  const fade = of('t');
  assert.strictEqual(fade.transform.length, 16);
  assert.strictEqual(fade.rect.x, abs.x + boxOf(doc.el, 't').x - 20);
  assert.ok(samePoints(layerCorners(fade), drawnCorners(doc.el, 't')));
});

/** A panel turned out of the plane, moved and seen in a perspective: Zen
 *  Garden 219's sidebar, at rest. */
const TILTED =
  'body { margin: 0 }' +
  '#s { perspective: 400px; perspective-origin: 30% 40%; padding: 20px }' +
  '#p { width: 120px; height: 60px; background: red;' +
  ' transform: translateX(20px) rotateY(40deg); transform-origin: 30% 60% }';

test('a box turned out of the plane and seen in a perspective is a part with no animation, which its layer draws where the document does — and at rest too — but not one drawn through a matrix of the plane, nor one with a corner behind the viewer', async () => {
  const page =
    '<style>' +
    TILTED +
    '#n { perspective: 50px; margin-bottom: 40px }' +
    '#b { width: 300px; height: 20px; background: green;' +
    ' transform: rotateY(60deg) }' +
    '#flat { margin-top: 200px; width: 40px; height: 20px;' +
    ' background: blue; transform: rotateY(40deg) }</style>' +
    '<div id="n"><div id="b"></div></div>' +
    '<div id="s"><div id="p"></div></div><div id="flat"></div>';
  const el = view((await render(page, 400)).node);
  const sprites = el.sprites()! as DocumentSprite[];
  assert.strictEqual(sprites?.length, 1, 'the panel alone');
  const [panel] = sprites;
  assert.deepStrictEqual(panel.animations, []);
  assert.strictEqual(panel.transform.length, 16);
  assert.ok(samePoints(layerCorners(panel), drawnCorners(el, 'p')));
  const still = view((await rest(page)).node).sprites();
  assert.strictEqual(still?.length, 1, 'drawn at rest');
});

test('a part that holds still is painted no further than what its matrix takes into a pane with nothing to scroll, and all of it where the pane scrolls', async () => {
  // Zen Garden 219's tilted sidebar reached a thousand device pixels above
  // the window, and was painted and copied at every frame of its marquees
  const page = (under: string) =>
    '<style>body { margin: 0 } #s { perspective: 400px; padding: 20px }' +
    '#p { width: 120px; height: 600px; margin-top: -450px; background: red;' +
    ' transform: rotateY(40deg); transform-origin: 30% 60% }</style>' +
    '<div id="s"><div id="p"></div></div>' +
    under;
  const el = view((await inPane(page(''))).node);
  const [part] = el.sprites()! as DocumentSprite[];
  const pane = (screen.getByTestName('pane') as DrawnNode).abs;
  const { rect } = part;
  const reach = part.reach!;
  assert.ok(reach.height < rect.height / 2, `held ${reach.height}px of it`);
  // all of the box its matrix puts in the pane is in its raster
  for (let x = rect.x; x <= rect.x + rect.width; x += 4) {
    for (let y = rect.y; y <= rect.y + rect.height; y += 4) {
      const [[qx, qy]] = layerCorners({
        ...part,
        rect: { x, y, width: 0, height: 0 },
      });
      const shown =
        qx > pane.x &&
        qx < pane.x + pane.width &&
        qy > pane.y &&
        qy < pane.y + pane.height;
      assert.ok(
        !shown ||
          (x >= reach.x &&
            x <= reach.x + reach.width &&
            y >= reach.y &&
            y <= reach.y + reach.height),
        `(${x}, ${y}) shows at (${qx}, ${qy}), out of the raster`,
      );
    }
  }
  cleanup();
  // a scroll would paint the raster again at every step
  const long = view(
    (await inPane(page('<div style="height: 1000px"></div>'))).node,
  );
  const [whole] = long.sprites()! as DocumentSprite[];
  assert.deepStrictEqual(whole.reach, whole.rect);
});

test('a part cut to what shows is painted again where a change of its matrix alone moves what of it shows', async () => {
  // the same size of raster, so nothing but its version has core paint it
  const page =
    '<style>body { margin: 0 } #w { height: 200px; overflow: hidden }' +
    '#s { perspective: 400px; padding: 20px }' +
    '#p { width: 120px; height: 600px; margin-top: -250px; background: red;' +
    ' transform: rotateY(40deg) }' +
    '#p:hover { transform: translateY(-64px) rotateY(40deg) }</style>' +
    '<div id="w"><div id="s"><div id="p"></div></div></div>';
  const el = view((await inPane(page)).node);
  const [before] = el.sprites()! as DocumentSprite[];
  const abs = (el as unknown as DrawnNode).abs;
  el.setHover(abs.x + 80, abs.y + 100);
  await act();
  const [after] = el.sprites()! as DocumentSprite[];
  assert.strictEqual(after.reach!.height, before.reach!.height, 'as large');
  assert.strictEqual(after.reach!.y - before.reach!.y, 64, 'lower down');
  assert.notStrictEqual(after.version, before.version);
});

test('a box a scroll turns out of the plane is a part with no animation, whose matrix follows the scroll and whose raster stays', async (t) => {
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '@keyframes tilt { from { transform: rotateY(0deg) }' +
      ' to { transform: rotateY(50deg) } }' +
      '#s { position: sticky; top: 0; perspective: 400px; height: 80px }' +
      '#p { width: 80px; height: 40px; background: red;' +
      ' animation: tilt linear; animation-timeline: scroll(root) }' +
      '#tall { height: 2000px }</style>' +
      '<div id="s"><div id="p"></div></div><div id="tall"></div>',
    400,
    inPane,
  );
  const pane = screen.getByTestName('pane') as DrawnNode & {
    scrollTo(y: number): void;
  };
  const offered = () => doc.el.sprites() as DocumentSprite[] | null;
  await act();
  for (let i = 0; i < 2; i += 1) await doc.clock.frame();
  await act();
  // at the start of the timeline the box is still in the plane
  await act(async () => pane.scrollTo(200));
  await act();
  for (let i = 0; i < 3; i += 1) await doc.clock.frame();
  await act();
  const first = inHeld(offered());
  assert.deepStrictEqual(first.animations, []);
  assert.strictEqual(first.transform.length, 16);
  assert.ok(
    samePoints(layerCorners(first), drawnCorners(doc.el, 'p')),
    'the layer draws the box where the document does, in the held box',
  );
  const before = first.transform.slice();
  await act(async () => pane.scrollTo(800));
  await act();
  for (let i = 0; i < 3; i += 1) await doc.clock.frame();
  await act();
  const again = inHeld(offered());
  assert.ok(
    again.transform.some((v, i) => v !== before[i]),
    'the matrix followed the scroll',
  );
  assert.ok(
    samePoints(layerCorners(again), drawnCorners(doc.el, 'p')),
    'the layer draws the box where the document does',
  );
});

test('a tilted box under a sticky header is offered cut to below the header, so the header can stay in the bitmap', async (t) => {
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '#h { position: sticky; top: 0; z-index: 10; height: 24px; background: white }' +
      '#s { perspective: 400px; height: 80px }' +
      '#p { width: 80px; height: 60px; margin-top: -16px; background: red;' +
      ' transform: rotateY(40deg) }' +
      '#tall { height: 2000px }</style>' +
      '<div id="h"></div><div id="s"><div id="p"></div></div>' +
      '<div id="tall"></div>',
    400,
    inPane,
  );
  await act();
  const sprites = (doc.el.sprites() ?? []) as DocumentSprite[];
  const tilted = sprites.find((p) => p.transform.length === 16);
  assert.ok(tilted, 'the tilted box is a part');
  const abs = (doc.el as unknown as DrawnNode).abs;
  const pane = screen.getByTestName('pane') as DrawnNode & {
    contentBox(): { x: number; y: number; width: number; height: number };
  };
  const shown = pane.contentBox();
  assert.ok(tilted!.clip, 'cut to the pane');
  assert.ok(
    tilted!.clip!.x >= shown.x - 1 &&
      tilted!.clip!.y >= shown.y - 1 &&
      tilted!.clip!.x + tilted!.clip!.width <= shown.x + shown.width + 1 &&
      tilted!.clip!.y + tilted!.clip!.height <= shown.y + shown.height + 1,
    `clipped to the pane: ${JSON.stringify({ clip: tilted!.clip, shown })}`,
  );
  const headerBottom = abs.y + boxOf(doc.el, 'h').y + boxOf(doc.el, 'h').height;
  assert.ok(
    tilted!.clip!.y + 0.5 >= headerBottom,
    `cut below the header: clip ${JSON.stringify(tilted!.clip)} headerBottom ${headerBottom}`,
  );
});

/** Whether a sprite's layer shows the whole of `id` as the document draws
 *  it, cut by nothing: every corner inside its clip. */
function uncut(
  sprite: DocumentSprite,
  el: Parameters<typeof drawnCorners>[0],
  id: string,
): boolean {
  const clip = sprite.clip;
  return drawnCorners(el, id).every(
    ([x, y]) =>
      !clip ||
      (x >= clip.x - 0.5 &&
        x <= clip.x + clip.width + 0.5 &&
        y >= clip.y - 0.5 &&
        y <= clip.y + clip.height + 0.5),
  );
}

test('a tilted box is not cut by a box that lies over the clip around it and nowhere near it', async (t) => {
  // Zen Garden 219's header, hovered, cut the whole of its tilted sidebar
  // above the header's foot, which no one then drew
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '#w { overflow: hidden; width: 400px; height: 200px;' +
      ' position: relative }' +
      '#s { perspective: 400px; padding-top: 30px }' +
      '#p { width: 120px; height: 120px; margin-left: 20px;' +
      ' background: red; transform: rotateY(30deg) }' +
      '#h { position: absolute; z-index: 5; left: 170px; top: 0;' +
      ' width: 230px; height: 60px; background: white }</style>' +
      '<div id="w"><div id="s"><div id="p"></div></div>' +
      '<div id="h"></div></div>',
    400,
    inPane,
  );
  await act();
  const sprites = (doc.el.sprites() ?? []) as DocumentSprite[];
  const tilted = sprites.find((p) => p.transform.length === 16);
  assert.ok(tilted, 'the tilted box is a part');
  assert.ok(
    uncut(tilted!, doc.el, 'p'),
    `whole: ${JSON.stringify({ clip: tilted!.clip, at: drawnCorners(doc.el, 'p') })}`,
  );
});

test('what is painted over a box over a tilted one is a layer as well, so that all of them can be', async (t) => {
  // 219's `.summary` overlaps its header, which lies over the sidebar
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '#s { perspective: 400px; height: 180px }' +
      '#p { width: 120px; height: 120px; margin: 20px; background: red;' +
      ' transform: rotateY(30deg) }' +
      '#a { position: absolute; z-index: 5; left: 100px; top: 20px;' +
      ' width: 100px; height: 40px; background: green }' +
      '#b { position: absolute; z-index: 6; left: 180px; top: 30px;' +
      ' width: 60px; height: 40px; background: blue }</style>' +
      '<div id="s"><div id="p"></div></div>' +
      '<div id="a"></div><div id="b"></div>',
    400,
    inPane,
  );
  await act();
  const sprites = (doc.el.sprites() ?? []) as DocumentSprite[];
  assert.strictEqual(sprites.length, 3, 'the tilted box and the two over it');
  assert.strictEqual(sprites[0].transform.length, 16, 'painted first');
  assert.ok(uncut(sprites[0], doc.el, 'p'), 'whole, under the layers over it');
});

/** `inPane`, on a display at twice the scale. */
/** The part a scroll moves in a sticky box the viewport holds, which is a
 *  part of its own with the other's layer in it (`heldLiftOf`): asserted
 *  so, and handed back. */
function inHeld(sprites: DocumentSprite[] | null): DocumentSprite {
  assert.strictEqual(sprites?.length, 2, 'the held box, and the box in it');
  const held = sprites!.find((p) => p.parent === undefined)!;
  const kid = sprites!.find((p) => p.parent !== undefined)!;
  assert.ok(held && kid, 'one in the other');
  assert.strictEqual(kid.parent, held.key, "in the held box's layer");
  assert.deepStrictEqual(held.animations, []);
  return kid;
}

async function inPane2x(source: string, width = 400) {
  const result = await renderX11(
    h(
      'box',
      {
        'data-testname': 'pane',
        style: { width, height: 200, overflow: 'scroll' },
      },
      h(Html, { source, partial: false, 'data-testname': 'doc' }),
    ),
    FONTS
      ? { width: width + 40, height: 300, fonts: FONTS, scale: 2 }
      : { backend: 'mock' as const, scale: 2 },
  );
  return { result, node: screen.getByTestName('doc') as DrawnNode };
}

/** Scroll the pane of a `running` document to `y`, and run what that asks. */
async function scrollPane(
  doc: { clock: { frame(): Promise<unknown> } },
  y: number,
) {
  const pane = screen.getByTestName('pane') as DrawnNode & {
    scrollTo(y: number): void;
  };
  await act(async () => pane.scrollTo(y));
  await act();
  for (let i = 0; i < 3; i += 1) await doc.clock.frame();
  await act();
}

test('a box a scroll moves in the plane is a part with no animation, on a layer between the steps of the scroll too, whose matrix follows the scroll and whose raster stays', async (t) => {
  // chrome.dev's hero: pictures a view timeline turns and moves apart in a
  // sticky stage, each frame of which was a repaint of their ink before
  // and after, the whole window
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '@keyframes slide { from { transform: translateX(0) rotate(0deg) }' +
      ' to { transform: translateX(120px) rotate(30deg) } }' +
      '#s { position: sticky; top: 0; height: 80px }' +
      '#p { width: 80px; height: 40px; background: red;' +
      ' animation: slide linear; animation-timeline: scroll(root) }' +
      '#tall { height: 2000px }</style>' +
      '<div id="s"><div id="p"><span>a</span><div>b</div></div></div>' +
      '<div id="tall"></div>',
    400,
    inPane2x,
  );
  const offered = () => doc.el.sprites() as DocumentSprite[] | null;
  await act();
  for (let i = 0; i < 2; i += 1) await doc.clock.frame();
  await scrollPane(doc, 200);
  const sprites = offered();
  const first = inHeld(sprites);
  assert.deepStrictEqual(first.animations, []);
  assert.notStrictEqual(first.transform.length, 16, 'in the plane');
  assert.ok(
    samePoints(layerCorners(first), drawnCorners(doc.el, 'p')),
    'the layer draws the box where the document does',
  );
  doc.el.spritesLifted(new Set(sprites!.map((p) => p.key)));
  // the scroll is still: the animation is no frame's to restyle, and the
  // part stays a part rather than being given back until the next step
  for (let i = 0; i < 3; i += 1) await doc.clock.frame();
  await act();
  const still = inHeld(offered());
  assert.strictEqual(still.key, first.key);
  await scrollPane(doc, 800);
  const again = inHeld(offered());
  assert.ok(
    again.transform.some((v, i) => v !== first.transform[i]),
    'the matrix followed the scroll',
  );
  assert.strictEqual(
    again.version,
    first.version,
    'what it holds draws as it did, and its raster is kept',
  );
  assert.ok(
    samePoints(layerCorners(again), drawnCorners(doc.el, 'p')),
    'the layer draws the box where the document does after the scroll',
  );
});

test('a part in a sticky box the scroll holds is placed where the box is, though its own animation has stopped moving it', async (t) => {
  // chrome.dev's header: a part kept from where it was made was drawn
  // five steps of the scroll above the header
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '@keyframes turn { from { transform: rotate(0deg) } to { transform: rotate(10deg) } }' +
      '#gap { height: 120px }' +
      '#s { position: sticky; top: 0; height: 80px }' +
      '#p { width: 80px; height: 40px; background: red;' +
      ' animation: turn linear both; animation-timeline: scroll(root);' +
      ' animation-range: 0px 20px }' +
      '#tall { height: 2000px }</style>' +
      '<div id="gap"></div><div id="s"><div id="p"></div></div>' +
      '<div id="tall"></div>',
    400,
    inPane2x,
  );
  const offered = () => doc.el.sprites() as DocumentSprite[] | null;
  await act();
  await scrollPane(doc, 300);
  const first = offered();
  inHeld(first);
  doc.el.spritesLifted(new Set(first!.map((p) => p.key)));
  await scrollPane(doc, 700);
  const again = inHeld(offered());
  assert.ok(
    samePoints(layerCorners(again), drawnCorners(doc.el, 'p')),
    `the layer draws the box where the sticky box holds it: ${JSON.stringify({ layer: layerCorners(again), drawn: drawnCorners(doc.el, 'p') })}`,
  );
});

test('a sticky box the viewport holds with a part in it is a part of its own, pinned for the scroll blit only until its layer is up, and placed where it is held when asked straight after a scroll', async (t) => {
  // chrome.dev's hero stage, held over the whole viewport: its pin made
  // every step of the scroll a repaint of the window, and a layer offered
  // from where the step before had left it jumped a step and back
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '@keyframes slide { from { transform: translateX(0) }' +
      ' to { transform: translateX(120px) } }' +
      '#gap { height: 40px }' +
      '#s { position: sticky; top: 0; height: 160px; background: #eee }' +
      '#p { width: 80px; height: 40px; background: red;' +
      ' animation: slide linear; animation-timeline: scroll(root) }' +
      '#tall { height: 2000px }</style>' +
      '<div id="gap"></div><div id="s"><div id="p"></div></div>' +
      '<div id="tall"></div>',
    400,
    inPane2x,
  );
  const pane = screen.getByTestName('pane') as DrawnNode & {
    scrollTo(y: number): void;
    contentBox(): { x: number; y: number; width: number; height: number };
  };
  const offered = () => doc.el.sprites() as DocumentSprite[] | null;
  await act();
  await scrollPane(doc, 200);
  const sprites = offered();
  inHeld(sprites);
  const held = sprites!.find((p) => p.parent === undefined)!;
  const shown = pane.contentBox();
  assert.ok(
    Math.abs(held.rect.y - shown.y) < 1,
    `held at the top of the pane: ${JSON.stringify({ held: held.rect, shown })}`,
  );
  // its raster is what the pane shows of it, and no more
  assert.ok(
    held.reach!.height <= shown.height + 1,
    `what the pane shows of it: ${JSON.stringify(held.reach)}`,
  );
  const pinned = () =>
    (doc.el.viewportFixedRects() ?? []).some(
      (r) => r.width * r.height >= held.rect.width * held.rect.height * 0.9,
    );
  assert.ok(pinned(), 'pinned while the document draws it');
  doc.el.spritesLifted(new Set(sprites!.map((p) => p.key)));
  // where the document drew it is repaired once more, and after a paint
  // without it, nothing
  await scrollPane(doc, 230);
  assert.ok(!pinned(), 'and not once its layer is up');
  // asked before any pass or paint has placed it for the scroll
  let asked: DocumentSprite[] | null = null;
  await act(async () => {
    pane.scrollTo(260);
    asked = offered();
  });
  inHeld(asked);
  const after = asked!.find((p) => p.parent === undefined)!;
  assert.strictEqual(after.rect.y, held.rect.y, 'where it is held');
  assert.strictEqual(after.version, held.version, 'and its raster kept');
});

test('a box a scroll moves under where a bar fixed to the viewport can be is still a part, once the bar is a layer of its own over it', async (t) => {
  // chrome.dev's cookie bar, across the foot of the window, kept every
  // picture of its hero off a layer: the scroll could take each under it
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '@keyframes slide { from { transform: translateX(0) }' +
      ' to { transform: translateX(120px) } }' +
      '#s { position: sticky; top: 0; height: 200px }' +
      '#p { margin-top: 150px; width: 80px; height: 40px; background: red;' +
      ' animation: slide linear; animation-timeline: scroll(root) }' +
      '#bar { position: fixed; bottom: 0; left: 0; right: 0; height: 30px;' +
      ' background: #222; z-index: 10 }' +
      '#tall { height: 2000px }</style>' +
      '<div id="s"><div id="p"></div></div><div id="tall"></div>' +
      '<div id="bar"></div>',
    400,
    inPane2x,
  );
  await act();
  await scrollPane(doc, 200);
  const sprites = (doc.el.sprites() ?? []) as DocumentSprite[];
  const bar = boxOf(doc.el, 'bar');
  const pane = screen.getByTestName('pane') as DrawnNode;
  const barPart = sprites.find(
    (p) =>
      p.parent === undefined && Math.abs(p.rect.y - (pane.abs.y + bar.y)) < 1,
  );
  assert.ok(
    barPart,
    `the bar is a part: ${JSON.stringify(sprites.map((p) => p.rect))}`,
  );
  assert.ok(
    sprites.some((p) => p.parent !== undefined),
    'and the box the scroll moves, in the held box under it',
  );
  // listed after them: its layer stands over theirs
  assert.strictEqual(sprites.at(-1), barPart, 'the bar last');
});

test('a part in a held box partly under an opaque sticky header is in its layer, cut with it to below the header', async (t) => {
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '#h { position: sticky; top: 0; z-index: 10; height: 24px; background: white }' +
      '@keyframes slide { from { transform: translateX(0) }' +
      ' to { transform: translateX(120px) } }' +
      '#s { position: sticky; top: 0; height: 160px }' +
      '#p { width: 80px; height: 60px; background: red;' +
      ' animation: slide linear; animation-timeline: scroll(root) }' +
      '#tall { height: 2000px }</style>' +
      '<div id="h"></div><div id="s"><div id="p"></div></div>' +
      '<div id="tall"></div>',
    400,
    inPane2x,
  );
  await act();
  await scrollPane(doc, 200);
  const kid = inHeld(doc.el.sprites() as DocumentSprite[] | null);
  const abs = (doc.el as unknown as DrawnNode).abs;
  const headerBottom = abs.y + boxOf(doc.el, 'h').y + boxOf(doc.el, 'h').height;
  assert.ok(
    kid.clip && kid.clip.y + 0.5 >= headerBottom,
    `cut below the header: ${JSON.stringify({ clip: kid.clip, headerBottom })}`,
  );
});

test('a tilted part under a part a scroll moves in the plane is not cut beside it, which is a layer over it', async (t) => {
  // chrome.dev's "wrapped" banner, turned in a perspective under pictures
  // a scroll moves, was cut beside each of them to nothing
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '@keyframes rise { from { transform: translateY(0) }' +
      ' to { transform: translateY(-20px) } }' +
      '#s { perspective: 400px; height: 80px; position: relative }' +
      '#b { width: 120px; height: 60px; background: blue;' +
      ' transform: rotateY(20deg) }' +
      '#d { position: absolute; z-index: 5; left: 40px; top: 10px;' +
      ' width: 30px; height: 30px; background: red;' +
      ' animation: rise linear; animation-timeline: scroll(root) }' +
      '#tall { height: 2000px }</style>' +
      '<div id="s"><div id="b"></div><div id="d"></div></div>' +
      '<div id="tall"></div>',
    400,
    inPane2x,
  );
  await act();
  await scrollPane(doc, 4);
  const sprites = (doc.el.sprites() ?? []) as DocumentSprite[];
  const tilted = sprites.find((p) => p.transform.length === 16);
  assert.ok(tilted, 'the tilted box is a part');
  assert.ok(
    sprites.some((p) => p !== tilted && p.transform.length !== 16),
    'and the box over it',
  );
  const shown = (
    screen.getByTestName('pane') as DrawnNode & {
      contentBox(): { x: number; y: number; width: number; height: number };
    }
  ).contentBox();
  const corners = layerCorners(tilted!);
  // what of it the pane shows, which is all a cut may keep
  const width =
    Math.min(shown.x + shown.width, Math.max(...corners.map(([x]) => x))) -
    Math.max(shown.x, Math.min(...corners.map(([x]) => x)));
  assert.ok(
    !tilted!.clip || tilted!.clip.width >= width - 2,
    `not cut beside the box over it: clip ${JSON.stringify(tilted!.clip)} width ${width}`,
  );
});

test('a box a scroll recolours in the plane is no part, whose raster would be painted again at every frame', async (t) => {
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '@keyframes tint { from { background: red } to { background: blue } }' +
      '#p { width: 80px; height: 40px;' +
      ' animation: tint linear; animation-timeline: scroll(root) }' +
      '#tall { height: 2000px }</style>' +
      '<div id="p"></div><div id="tall"></div>',
    400,
    inPane2x,
  );
  await act();
  await scrollPane(doc, 200);
  assert.strictEqual(doc.el.sprites(), null);
});

test('a part a scroll moves under an opaque sticky header is cut to below it, and the header stays in the bitmap', async (t) => {
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '@keyframes rise { from { transform: translateY(0) }' +
      ' to { transform: translateY(-80px) } }' +
      '#h { position: sticky; top: 0; z-index: 10; height: 24px; background: white }' +
      '#p { width: 80px; height: 60px; background: red;' +
      ' animation: rise linear; animation-timeline: scroll(root) }' +
      '#tall { height: 2000px }</style>' +
      '<div id="h"></div><div id="p"></div><div id="tall"></div>',
    400,
    inPane2x,
  );
  await act();
  await scrollPane(doc, 10);
  const sprites = (doc.el.sprites() ?? []) as DocumentSprite[];
  assert.strictEqual(
    sprites.length,
    1,
    'the box is a part, and the header none',
  );
  const [part] = sprites;
  const abs = (doc.el as unknown as DrawnNode).abs;
  const header = boxOf(doc.el, 'h');
  const headerBottom = abs.y + header.y + header.height;
  assert.ok(part.clip, 'cut');
  assert.ok(
    Math.abs(part.clip!.y - headerBottom) < 1,
    `cut where the header ends: clip ${JSON.stringify(part.clip)} headerBottom ${headerBottom}`,
  );
});

test('a part a scroll moves under a box that hides only some of it is not cut to the side of the box', async (t) => {
  // cut to the largest piece beside what was over it, chrome.dev's red
  // star went missing: what a cut leaves out is shown by no one
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '@keyframes rise { from { transform: translateY(0) }' +
      ' to { transform: translateY(-20px) } }' +
      '#w { position: relative }' +
      '#c { position: absolute; z-index: 5; left: 30px; top: 10px;' +
      ' width: 20px; height: 20px; background: white }' +
      '#p { width: 80px; height: 60px; background: red;' +
      ' animation: rise linear; animation-timeline: scroll(root) }' +
      '#tall { height: 2000px }</style>' +
      '<div id="w"><div id="p"></div><div id="c"></div></div>' +
      '<div id="tall"></div>',
    400,
    inPane2x,
  );
  await act();
  await scrollPane(doc, 4);
  const sprites = (doc.el.sprites() ?? []) as DocumentSprite[];
  const abs = (doc.el as unknown as DrawnNode).abs;
  const p = boxOf(doc.el, 'p');
  // what of it the pane shows, which is all a cut may keep
  const shown = (
    screen.getByTestName('pane') as DrawnNode & {
      contentBox(): { x: number; y: number; width: number; height: number };
    }
  ).contentBox();
  assert.ok(sprites.length > 0, 'the box is a part');
  for (const sprite of sprites) {
    if (!sprite.clip) continue;
    const corners = layerCorners(sprite);
    const right = Math.min(
      shown.x + shown.width,
      Math.max(...corners.map(([x]) => x)),
    );
    const bottom = Math.min(
      shown.y + shown.height,
      Math.max(...corners.map(([, y]) => y)),
    );
    const left = Math.max(shown.x, Math.min(...corners.map(([x]) => x)));
    const top = Math.max(shown.y, Math.min(...corners.map(([, y]) => y)));
    const mine = Math.abs(left - (abs.x + p.x)) < 2 && right - left > 100;
    if (!mine) continue;
    assert.ok(
      sprite.clip.x <= left + 1 &&
        sprite.clip.y <= top + 1 &&
        sprite.clip.x + sprite.clip.width >= right - 1 &&
        sprite.clip.y + sprite.clip.height >= bottom - 1,
      `nothing of it cut away: clip ${JSON.stringify(sprite.clip)} part ${JSON.stringify({ left, top, right, bottom })}`,
    );
  }
});

test('a scroll-driven animation whose ink is out of the pane waits until a scroll brings it back', async (t) => {
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '@keyframes fade { from { opacity: 0.2 } to { opacity: 1 } }' +
      '#p { width: 40px; height: 40px; margin-top: 800px; background: red;' +
      ' animation: fade linear; animation-timeline: scroll(root) }' +
      '#tall { height: 2000px }</style>' +
      '<div id="p"></div><div id="tall"></div>',
    400,
    inPane,
  );
  const pane = screen.getByTestName('pane') as DrawnNode & {
    scrollTo(y: number): void;
  };
  const opacity = () => doc.style('p')?.opacity;
  await act();
  const start = opacity();
  await act(async () => pane.scrollTo(80));
  await act();
  for (let i = 0; i < 3; i += 1) await doc.clock.frame();
  await act();
  assert.strictEqual(opacity(), start, 'still out of the pane');
  await act(async () => pane.scrollTo(800));
  await act();
  for (let i = 0; i < 3; i += 1) await doc.clock.frame();
  await act();
  assert.notStrictEqual(opacity(), start, 'restyled once it is in the pane');
});

test('a transition of a box of no height in the pane runs at its frames and ends, and ends at the next frame where a page seeks it there, and one out of the pane ends where a page hears what it tells', async (t) => {
  // an empty <div>'s ink has no area, and taken for out of the pane no
  // frame sampled it: WPT's CSSTransition-currentTime "skipping forwards"
  // waited for a transitionend that never came
  const sheet =
    '<style>body { margin: 0 }' +
    '#a { height: 0; margin-left: 0; transition: margin-left 160ms linear }' +
    '.on #a { margin-left: 100px }' +
    '#tall { height: 2000px }</style>';
  const start = async (doc: Awaited<ReturnType<typeof running>>) => {
    const top = findById(doc.el.document, 'top')!;
    top.attribs.class = 'on';
    doc.el.touchDocument([
      {
        type: 'attributes',
        target: top,
        attributeName: 'class',
        oldValue: null,
      },
    ]);
    await act();
  };
  const ended = (doc: Awaited<ReturnType<typeof running>>) =>
    doc.el
      .takeCssEvents()
      .filter((e) => e.type === 'transitionend')
      .map((e) => e.name);
  const empty = await running(
    t,
    sheet + '<main id="top"><div id="a"></div><div id="tall"></div></main>',
    400,
    inPane,
  );
  // a length, which the style holds as pixels here
  const left = () => empty.style('a').marginLeft as number;
  await start(empty);
  await empty.at(80);
  assert.ok(Math.abs(left() - 50) <= 1, `half way: ${left()}`);
  await empty.at(400);
  assert.strictEqual(left(), 100);
  assert.deepStrictEqual(ended(empty), ['margin-left'], 'it ended');
  cleanup();
  const away = await running(
    t,
    sheet + '<main id="top"><div id="tall"></div><div id="a"></div></main>',
    400,
    (source, width) => inPane(source, width, { _cssEventsHeard: () => true }),
  );
  await start(away);
  await away.at(400);
  assert.deepStrictEqual(ended(away), ['margin-left'], 'it ended unseen');
  cleanup();
  // and one a page seeks to its end, in its delay, ends at the next frame,
  // which restyles it in place: WPT's "skipping forwards" case itself
  const sought = await running(
    t,
    sheet.replace('160ms linear', '100s linear 100s') +
      '<main id="top"><div id="a"></div><div id="tall"></div></main>',
    400,
    inPane,
  );
  await start(sought);
  await sought.at(16);
  const node = sought.el as unknown as {
    cssTransitionsOf(el: unknown, subtree: boolean): { key: number }[];
    seekTransition(key: number, time: number): void;
  };
  const [run] = node.cssTransitionsOf(findById(sought.el.document, 'a'), false);
  assert.ok(run, 'a transition under way');
  node.seekTransition(run.key, 200_000);
  await sought.at(64);
  assert.strictEqual(sought.style('a').marginLeft as number, 100, 'at its end');
  assert.deepStrictEqual(ended(sought), ['margin-left'], 'it ended sought');
});

metric(
  'a scroll-driven frame that inherits a custom property through more than 300 elements restyles them in place',
  async (t) => {
    const kids = Array.from({ length: 320 }, (_, i) => `<i>${i}</i>`).join('');
    // an eighth of a document this large is past 320, which is the limit
    // a frame restyles in place up to
    const pads = '<b></b>'.repeat(2600);
    const doc = await running(
      t,
      '<style>body { margin: 0 }' +
        '@keyframes n { from { --n: 0 } to { --n: 1 } }' +
        '#list { animation: n linear; animation-timeline: scroll(root) }' +
        'i { display: block; height: 2px; opacity: var(--n) }' +
        'b { display: block; height: 0 }' +
        '#tall { height: 2000px }</style>' +
        `<div id="list">${kids}</div>${pads}<div id="tall"></div>`,
      400,
      inPane,
    );
    const node = doc.el as unknown as {
      _rebuildFrame(reach: unknown): void;
    };
    const rebuilt = t.mock.method(node, '_rebuildFrame');
    const pane = screen.getByTestName('pane') as DrawnNode & {
      scrollTo(y: number): void;
    };
    await act(async () => pane.scrollTo(200));
    await act();
    for (let i = 0; i < 3; i += 1) await doc.clock.frame();
    await act();
    assert.ok(doc.clock.time > 0, 'the scroll asked for a frame');
    assert.strictEqual(rebuilt.mock.callCount(), 0, 'restyled in place');
  },
);

test('a box whose back is hidden is offered only where no frame shows its back, which the document leaves undrawn and a layer would draw; one whose back shows is offered turned round', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes flip { to { transform: rotateY(180deg) } }' +
      '@keyframes tilt { to { transform: rotateY(60deg) } }' +
      'body { margin: 0 } #s { perspective: 200px }' +
      '#s div { width: 40px; height: 20px; background: red;' +
      ' margin-bottom: 40px; backface-visibility: hidden }' +
      '#f { animation: flip 160ms linear infinite }' +
      '#t { animation: tilt 160ms linear infinite }' +
      '#s #m { transform: rotateY(150deg); backface-visibility: visible }' +
      '#s #h { transform: rotateY(150deg) }</style>' +
      '<div id="s"><div id="f"></div><div id="t"></div>' +
      '<div id="m"></div><div id="h"></div></div>',
  );
  await doc.at(32);
  const abs = (doc.el as unknown as DrawnNode).abs;
  const ys = (doc.el.sprites() ?? []).map((p) => p.rect.y - abs.y);
  assert.deepStrictEqual(ys, [boxOf(doc.el, 't').y, boxOf(doc.el, 'm').y]);
});

test('a box turned out of the plane is a hole in the document once lifted, and drawn again given back', async () => {
  const el = view(
    (
      await render(
        '<style>' + TILTED + '</style><div id="s"><div id="p"></div></div>',
        400,
      )
    ).node,
  );
  const [panel] = el.sprites()!;
  // drawn on a surface a tile at a time, or through a matrix where there
  // is none to be had
  const drawn = () => {
    const { ctx, fills, images } = recorder();
    el.paint(ctx as never);
    return images.count + fills.filter((f) => f.w === 120 && f.h === 60).length;
  };
  assert.ok(drawn() > 0, 'the document draws it');
  el.spritesLifted(new Set([panel.key]));
  assert.strictEqual(drawn(), 0, 'a hole');
  el.spritesLifted(new Set());
  assert.ok(drawn() > 0, 'drawn again');
});

test('an element animating inside a box turned out of the plane goes in its layer, and one turned out of the plane inside a part stays in that part’s raster', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes fade { from { opacity: .2 } to { opacity: 1 } }' +
      TILTED +
      '#d { margin: 10px; width: 20px; height: 20px; background: white;' +
      ' animation: fade 160ms linear infinite }</style>' +
      '<div id="s"><div id="p"><div id="d"></div></div></div>',
  );
  const sprites = doc.el.sprites()! as DocumentSprite[];
  assert.strictEqual(sprites.length, 2);
  const [panel, dot] = sprites;
  assert.deepStrictEqual(panel.animations, []);
  assert.strictEqual(dot.parent, panel.key, 'in the panel’s layer');
  // placed as though the panel had not moved, in the panel's raster
  const abs = (doc.el as unknown as DrawnNode).abs;
  const box = boxOf(doc.el, 'd');
  assert.deepStrictEqual(
    [dot.rect.x, dot.rect.y],
    [abs.x + box.x - 20, abs.y + box.y],
  );
  const own = (fills: ReturnType<typeof recorder>['fills']) =>
    fills.filter((f) => f.w === 20 && f.h === 20).length;
  const whole = recorder();
  panel.paint(whole.ctx as never);
  assert.strictEqual(own(whole.fills), 1, 'drawn in the panel');
  const holed = recorder();
  panel.paint(holed.ctx as never, new Set([dot.key]));
  assert.strictEqual(own(holed.fills), 0, 'a hole where it is lifted');
  // a card that pulses, with a box turned out of the plane in it: the card
  // alone, its raster drawing the box as the document would
  const card = await running(
    t,
    '<style>@keyframes pulse { from { opacity: 1 } to { opacity: .6 } }' +
      'body { margin: 0 } #c { width: 200px; height: 120px;' +
      ' background: blue; perspective: 400px;' +
      ' animation: pulse 1s infinite alternate }' +
      '#q { margin: 20px; width: 60px; height: 30px; background: red;' +
      ' transform: rotateY(40deg) }</style>' +
      '<div id="c"><div id="q"></div></div>',
  );
  assert.strictEqual(card.el.sprites()!.length, 1, 'the card alone');
});

test('what the document paints over a box turned out of the plane goes on a layer of its own too, after it, so that both can; where it cannot be a part, or would be a raster larger than the document shows, neither is', async () => {
  const page = (over: string) =>
    '<style>' +
    TILTED +
    '#o { position: absolute; top: 30px; left: 40px; width: 50px;' +
    ` height: 20px; background: blue; transform: rotate(-5deg); ${over} }` +
    '</style><div id="s"><div id="p"></div></div><div id="o"></div>';
  const el = view((await render(page(''), 400)).node);
  const sprites = el.sprites()! as DocumentSprite[];
  assert.strictEqual(sprites?.length, 2);
  const [panel, over] = sprites;
  assert.strictEqual(panel.transform.length, 16, 'the panel first');
  assert.deepStrictEqual(over.animations, [], 'what is over it, still');
  assert.ok(samePoints(layerCorners(over), drawnCorners(el, 'o')));
  // a box a layer cannot draw over it keeps both in the document: a
  // filter is run over the document's pixels
  const masked = view(
    (await render(page('filter: hue-rotate(10deg)'), 400)).node,
  );
  assert.strictEqual(masked.sprites(), null);
  // and nor does one larger than what shows the document, which would be a
  // raster as large on a layer of its own
  const huge = view(
    (await render(page('width: 3000px; height: 3000px'), 400)).node,
  );
  assert.strictEqual(huge.sprites(), null);
});

/** What moves a box out of the flow: its `left`, which a frame lays out
 *  again where it is, and a border's width, which it builds. */
const SLIDES: [string, string][] = [
  ['lays out', '@keyframes slide { to { left: 100px } }'],
  [
    'builds',
    '@keyframes slide { to { border-left-width: 100px } }' +
      '#m { border-left: 0 solid red }',
  ],
];

for (const [how, keyframes] of SLIDES) {
  test(`a part is painted again only where what it holds changed: a frame that ${how} a box out of the flow beside it keeps its version, and one inside it changes it, and asks for the frame that paints its layer while the hole repaints nothing`, async (t) => {
    const page = (inside: boolean) =>
      '<style>' +
      keyframes +
      TILTED +
      '#m { position: absolute; left: 0; width: 10px; height: 10px;' +
      ` background: blue; top: ${inside ? 5 : 300}px;` +
      ' animation: slide 160ms linear infinite }</style>' +
      '<div id="s"><div id="p">' +
      (inside ? '<div id="m"></div>' : '') +
      '</div></div>' +
      (inside ? '' : '<div id="m"></div>');
    const panelOf = (doc: Awaited<ReturnType<typeof running>>) =>
      (doc.el.sprites() as DocumentSprite[]).find(
        (p) => p.transform.length === 16,
      )!;
    const tree = (doc: Awaited<ReturnType<typeof running>>) =>
      (doc.el as unknown as { _tree: object })._tree;
    const beside = await running(t, page(false));
    await beside.at(16);
    const before = panelOf(beside);
    const built = tree(beside);
    await beside.at(32);
    assert.strictEqual(
      tree(beside) !== built,
      how === 'builds',
      'built again, or laid out',
    );
    assert.strictEqual(panelOf(beside).version, before.version, 'the same');
    const inside = await running(t, page(true));
    await inside.at(16);
    const first = panelOf(inside);
    // lifted, so that its raster is one to paint again
    inside.el.spritesLifted(new Set([first.key]));
    await inside.at(32);
    const next = panelOf(inside);
    assert.notStrictEqual(next.version, first.version, 'painted again');
    // lifted, the slide inside it claims nothing of the document's, and asks
    // for the frame that paints the layer
    inside.el.spritesLifted(new Set([next.key]));
    const claims = t.mock.method(inside.el, 'invalidate');
    const asked = t.mock.method(inside.el, 'spritesChanged');
    await inside.at(48);
    assert.ok(asked.mock.callCount() > 0, 'a frame asked for');
    assert.strictEqual(claims.mock.callCount(), 0, 'no hole repainted');
  });
}

metric(
  'a lifted part is painted again for a told change to what a drawing in it names',
  async (t) => {
    const doc = await running(
      t,
      '<style>@keyframes fade { from { opacity: .2 } to { opacity: 1 } }' +
        '#a { animation: fade 160ms linear infinite; width: 40px; height: 20px }' +
        '</style><svg style="display:none"><symbol id="s" viewBox="0 0 10 10">' +
        '<rect id="in-s" width="5" height="10"/></symbol></svg><div id="a">' +
        '<svg width="40" height="20"><use href="#s"/></svg></div>',
    );
    await doc.at(16);
    const [part] = doc.el.sprites()!;
    doc.el.spritesLifted(new Set([part.key]));
    const shape = findById(doc.el.document, 'in-s')!;
    shape.attribs.fill = '#00aa00';
    doc.el.touchDocument([
      { type: 'attributes', target: shape, attributeName: 'fill' },
    ]);
    const [again] = doc.el.sprites()!;
    assert.notStrictEqual(again.version, part.version, 'painted as it was');
  },
);

test('the frames of a lifted part are kept through a build a frame makes beside it, which keeps its style', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes fade { from { opacity: .2 } to { opacity: 1 } }' +
      // a border's width, which the frame builds
      '@keyframes slide { to { border-left-width: 100px } }' +
      'body { margin: 0 } #a { width: 40px; height: 20px; background: red;' +
      ' animation: fade 160ms linear infinite }' +
      '#m { position: absolute; top: 200px; left: 0; width: 10px;' +
      ' height: 10px; background: blue; border-left: 0 solid red;' +
      ' animation: slide 160ms linear infinite }</style>' +
      '<div id="a"></div><div id="m"></div>',
  );
  const [fade] = doc.el.sprites()!;
  doc.el.spritesLifted(new Set([fade.key]));
  const built = (doc.el as unknown as { _tree: object })._tree;
  await doc.at(32);
  assert.ok(
    (doc.el as unknown as { _tree: object })._tree !== built,
    'built again',
  );
  const [again] = doc.el.sprites()!;
  assert.strictEqual(again.key, fade.key);
  assert.ok(
    again.animations[0].values === fade.animations[0].values,
    'not sampled again',
  );
});

test('a hover that turns a box out of the plane in place makes it a part', async () => {
  const el = view(
    (
      await render(
        '<style>body { margin: 0 } #s { perspective: 400px; padding: 20px }' +
          '#p { width: 120px; height: 60px; background: red;' +
          ' transform: rotate(10deg) }' +
          '#p:hover { transform: rotateY(40deg) }</style>' +
          '<div id="s"><div id="p"></div></div>',
        400,
      )
    ).node,
  );
  assert.strictEqual(el.sprites(), null, 'turned in the plane');
  const abs = (el as unknown as DrawnNode).abs;
  const box = boxOf(el, 'p');
  el.setHover(abs.x + box.x + 60, abs.y + box.y + 30);
  await act();
  const sprites = el.sprites();
  assert.strictEqual(sprites?.length, 1);
  assert.ok(samePoints(layerCorners(sprites![0]), drawnCorners(el, 'p')));
});

test('so do translate, rotate and scale out of the plane, and the fade of a box one of them takes out of it, each a `matrix3d()` with the box where the document draws it; and rotate in the plane is a matrix of it', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes tilt { to { rotate: y 180deg } }' +
      '@keyframes rise { to { translate: 0 0 50px } }' +
      '@keyframes deepen { to { scale: 1 1 3 } }' +
      '@keyframes fade { from { opacity: .2 } }' +
      '@keyframes spin { to { rotate: 360deg } }' +
      'body { margin: 0 } #p { perspective: 200px }' +
      '#p div { width: 10px; height: 10px; margin-bottom: 30px;' +
      ' background: red }' +
      '#r { animation: tilt 160ms linear infinite }' +
      '#z { animation: rise 160ms linear infinite }' +
      '#d { animation: deepen 160ms linear infinite }' +
      '#f { animation: fade 160ms linear infinite; translate: 0 0 10px }' +
      '#s { animation: spin 160ms linear infinite }</style>' +
      '<div id="p"><div id="r"></div><div id="z"></div><div id="d"></div>' +
      '<div id="f"></div><div id="s"></div></div>',
  );
  await doc.at(32);
  const sprites = doc.el.sprites()! as DocumentSprite[];
  const abs = (doc.el as unknown as DrawnNode).abs;
  const ids = ['r', 'z', 'd', 'f', 's'];
  assert.deepStrictEqual(
    sprites.map((p) => p.rect.y - abs.y),
    ids.map((id) => boxOf(doc.el, id).y),
  );
  sprites.forEach((sprite, i) => {
    const id = ids[i];
    assert.strictEqual(sprite.transform.length, id === 's' ? 6 : 16, id);
    // a loop rests where it is, and the third of its frames is now
    assert.ok(
      samePoints(layerCorners(sprite), drawnCorners(doc.el, id)),
      `#${id} at rest`,
    );
    const turn = sprite.animations.find((a) => a.property === 'transform');
    if (!turn) return;
    const frame = (turn.values as number[][])[2];
    assert.ok(
      samePoints(layerCorners(sprite, frame), drawnCorners(doc.el, id)),
      `#${id} now`,
    );
  });
});

test('a fade and a turn on one element go over as two animations on its layer, each with its own cycle and delay; a name with no frames is none', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes fade { from { opacity: .2 } to { opacity: 1 } }' +
      '@keyframes spin { to { transform: rotate(360deg) } }' +
      '#a { animation: fade 160ms linear infinite, spin 256ms 32ms linear' +
      ' infinite, nothing 1s; width: 10px; height: 10px; background: red }' +
      '</style><div id="a"></div>',
  );
  // before the turn's delay is out, it is not yet under way
  assert.strictEqual(doc.el.sprites(), null);
  await doc.at(48);
  const [sprite] = doc.el.sprites()!;
  const [fade, turn] = sprite.animations;
  assert.deepStrictEqual(
    [fade.property, fade.duration, fade.repeat, fade.delay],
    ['opacity', 160, Infinity, -48],
  );
  assert.deepStrictEqual(
    [turn.property, turn.duration, turn.repeat, turn.delay],
    ['transform', 256, Infinity, -16],
  );
  // each sampled through its own cycle: the fade's opacities rise, and
  // the turn turns once
  const opacities = fade.values as number[];
  assert.ok(near(opacities[0], 0.2) && opacities.at(-1)! > 0.99);
  const matrices = turn.values as number[][];
  const n = matrices.length - 1;
  matrices.forEach((m, k) => {
    const angle = (2 * Math.PI * Math.min(k, n - 1e-6)) / n;
    assert.ok(
      near(m[0], Math.cos(angle), 1e-3) && near(m[1], Math.sin(angle), 1e-3),
      `frame ${k} of ${n}: ${m}`,
    );
  });
  // and both of one property are the cascade's to choose between: not lifted
  const both = await running(
    t,
    '<style>@keyframes fade { to { opacity: .2 } }' +
      '#b { animation: fade 1s infinite, fade 2s infinite; width: 10px;' +
      ' height: 10px }</style><div id="b"></div>',
  );
  assert.strictEqual(both.el.sprites(), null);
});

test('what a layer cannot carry stays on the document’s clock: a colour, two animations of one property, a paused one, a fade around it, and ink beside it', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes fade { to { opacity: .2 } }' +
      '@keyframes tint { to { background: blue } }' +
      'div { width: 20px; height: 20px; background: red }' +
      '#colour { animation: tint 1s infinite }' +
      '#two { animation: fade 1s infinite, fade 2s infinite }' +
      '#paused { animation: fade 1s infinite paused }' +
      '#faded { opacity: .5; height: auto; background: none }' +
      '#inside { animation: fade 1s infinite }' +
      '#under { animation: fade 1s infinite; margin-top: 10px }' +
      '#over { position: relative; top: -15px; left: 5px; background: green;' +
      ' filter: hue-rotate(10deg) }' +
      '#free { animation: fade 1s infinite; margin-top: 30px }</style>' +
      '<div id="colour"></div><div id="two"></div><div id="paused"></div>' +
      '<div id="faded"><div id="inside"></div></div>' +
      '<div id="under"></div><div id="over"></div><div id="free"></div>',
  );
  const sprites = doc.el.sprites()!;
  const abs = (doc.el as unknown as DrawnNode).abs;
  const free = boxOf(doc.el, 'free');
  assert.deepStrictEqual(
    sprites.map((p) => p.rect.y),
    [abs.y + free.y],
    'only the one nothing is near',
  );
});

test('an element with an animation a scroll drives stays on the document’s clock, which has none of its time', async (t) => {
  // its fade is the clock's, and its turn the scroll's
  const doc = await running(
    t,
    '<style>@keyframes fade { to { opacity: .2 } }' +
      '@keyframes turn { to { transform: rotate(90deg) } }' +
      'div { width: 20px; height: 20px; background: red }' +
      '#driven { animation: fade 1s infinite, turn 1s infinite;' +
      ' animation-timeline: auto, scroll(root) }' +
      '#free { animation: fade 1s infinite; margin-top: 30px }</style>' +
      '<div id="driven"></div><div id="free"></div>',
  );
  const sprites = doc.el.sprites()!;
  const abs = (doc.el as unknown as DrawnNode).abs;
  const free = boxOf(doc.el, 'free');
  assert.deepStrictEqual(
    sprites.map((p) => p.rect.y),
    [abs.y + free.y],
    'only the one on the clock',
  );
});

test('what the document paints before an element is under its layer, as it is under the element: a toast over the text before it, a block that slides over the flow after it', async (t) => {
  // a stacking context is painted with the positioned boxes, after the flow
  // it is in, the flow after it among it
  const doc = await running(
    t,
    '<style>@keyframes fade { from { opacity: .2 } to { opacity: 1 } }' +
      '@keyframes rise { from { transform: translateY(20px) }' +
      ' to { transform: none } }' +
      'body { margin: 0 }' +
      'p { margin: 0; height: 20px; background: #eee }' +
      '#toast { position: absolute; top: 0; left: 0; width: 40px;' +
      ' height: 20px; background: red; animation: fade 1s infinite }' +
      '#rise { height: 20px; background: blue; animation: rise 1s infinite }' +
      '</style><p>under the toast</p><div id="rise"></div><p>after it</p>' +
      '<div id="toast"></div>',
  );
  const abs = (doc.el as unknown as DrawnNode).abs;
  const ys = (doc.el.sprites() ?? []).map((p) => p.rect.y - abs.y);
  // the rise where it is with no transform, and the toast at the top
  assert.deepStrictEqual(ys, [20, 0]);
});

test('the outline of the stacking context an element is in keeps it in the document where the ring is within its reach, and not where the element is inside the ring', async (t) => {
  // a stacking context paints its outline over all it holds
  const doc = await running(
    t,
    '<style>@keyframes fade { to { opacity: .2 } }' +
      'body { margin: 0 }' +
      'section { position: relative; z-index: 0; padding: 10px;' +
      ' outline: 2px solid green }' +
      'div { width: 20px; height: 20px; background: red;' +
      ' animation: fade 1s infinite }' +
      '#tight { outline-offset: -12px }</style>' +
      '<section><div></div></section><section id="tight"><div></div></section>',
  );
  const abs = (doc.el as unknown as DrawnNode).abs;
  const ys = (doc.el.sprites() ?? []).map((p) => p.rect.y - abs.y);
  assert.deepStrictEqual(ys, [10], 'inside the first ring, under the second');
});

test('a box fixed to the viewport that is a layer of its own keeps no element in the document while the scroll has it within the element’s reach', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes fade { to { opacity: .2 } }' +
      'body { margin: 0 }' +
      '#bar { position: fixed; top: 0; left: 0; right: 0; height: 20px;' +
      ' background: navy; z-index: 1 }' +
      '#fade { margin-top: 100px; width: 20px; height: 20px;' +
      ' background: red; animation: fade 1s infinite }' +
      '#tall { height: 1000px }</style>' +
      '<div id="bar"></div><div id="fade"></div><div id="tall"></div>',
    400,
    inPane,
  );
  const pane = screen.getByTestName('pane') as DrawnNode & {
    scrollTo(y: number): void;
  };
  // the element's part, beside the bar's, which a layer carries too
  const offered = () =>
    (doc.el.sprites() ?? []).filter((p) => p.animations.length).length;
  assert.strictEqual(offered(), 1, 'clear of it');
  // under it, which is a layer over it (`fixedLiftOf`)
  await act(async () => pane.scrollTo(90));
  assert.strictEqual(offered(), 1, 'under it, under its layer');
  await act(async () => pane.scrollTo(200));
  assert.strictEqual(offered(), 1, 'past it');
});

test('a toast fixed to the viewport goes on a layer that stays where the viewport is as the pane scrolls the document under it, and is a hole where the document draws it', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes fade { from { opacity: .2 } to { opacity: 1 } }' +
      'body { margin: 0 } #tall { height: 1000px }' +
      '#toast { position: fixed; bottom: 10px; left: 10px; width: 120px;' +
      ' height: 30px; background: navy; z-index: 10;' +
      ' animation: fade 1s infinite }</style>' +
      '<div id="tall"></div><div id="toast"></div>',
    400,
    inPane,
  );
  const pane = screen.getByTestName('pane') as DrawnNode & {
    scrollTo(y: number): void;
  };
  const toast = boxOf(doc.el, 'toast');
  const at = {
    x: pane.abs.x + toast.x,
    y: pane.abs.y + toast.y,
    width: 120,
    height: 30,
  };
  const [sprite] = doc.el.sprites()!;
  assert.deepStrictEqual(sprite.rect, at, 'at the viewport');
  // and still there after a scroll, which moves the document under it
  await act(async () => pane.scrollTo(300));
  const [again] = doc.el.sprites()!;
  assert.deepStrictEqual(again.rect, at, 'where the viewport is');
  // drawn there by its own paint
  const own = (fills: ReturnType<typeof recorder>['fills']) =>
    fills.filter((f) => f.w === 120 && f.h === 30);
  const drawn = recorder();
  again.paint!(drawn.ctx as never);
  assert.deepStrictEqual(
    own(drawn.fills).map((f) => [f.x, f.y]),
    [[at.x, at.y]],
  );
  doc.el.spritesLifted(new Set([again.key]));
  const hole = recorder();
  doc.el.paint(hole.ctx as never);
  assert.strictEqual(own(hole.fills).length, 0, 'a hole in the document');
});

const FIXED_BAR =
  '<style>body { margin: 0 } #tall { height: 1000px; background: #08f }' +
  '#bar { position: fixed; bottom: 0; left: 0; right: 0; height: 40px;' +
  ' background: #222; z-index: 10 }' +
  '#bar i { display: block; margin: 10px; width: 60px; height: 20px;' +
  ' background: #fc0 }</style>' +
  '<div id="tall"></div><div id="bar"><i></i></div>';

test('a still box fixed to the viewport goes on a layer, pinned for the scroll blit only until its layer is up, and the document with its layer over it draws what the document drew', async (t) => {
  // chrome.dev's cookie bar: pinned, the strip under it was repainted at
  // every step of the scroll, half of each frame's paint
  const doc = await running(t, FIXED_BAR, 400, inPane);
  const pane = screen.getByTestName('pane') as DrawnNode & {
    scrollTo(y: number): void;
  };
  await act(async () => pane.scrollTo(300));
  await act();
  const before = FONTS ? await snapshot(doc.result, doc.el) : null;
  const sprites = doc.el.sprites() as DocumentSprite[] | null;
  assert.strictEqual(sprites?.length, 1, 'the bar');
  const [bar] = sprites!;
  assert.deepStrictEqual(bar.animations, []);
  const box = boxOf(doc.el, 'bar');
  assert.deepStrictEqual(
    bar.rect,
    { x: pane.abs.x + box.x, y: pane.abs.y + box.y, width: 400, height: 40 },
    'at the viewport',
  );
  const pinned = () =>
    (doc.el.viewportFixedRects() ?? []).some((r) => r.height === 40);
  assert.ok(pinned(), 'pinned while the document draws it');
  doc.el.spritesLifted(new Set([bar.key]));
  assert.ok(!pinned(), 'and not once its layer is up');
  // a hole in the document, drawn by its own paint where the viewport is
  const own = (fills: ReturnType<typeof recorder>['fills']) =>
    fills.filter((f) => f.w === 400 && f.h === 40);
  const hole = recorder();
  doc.el.paint(hole.ctx as never);
  assert.strictEqual(own(hole.fills).length, 0, 'a hole in the document');
  const drawn = recorder();
  bar.paint!(drawn.ctx as never);
  assert.deepStrictEqual(
    own(drawn.fills).map((f) => [f.x, f.y]),
    [[bar.rect.x, bar.rect.y]],
  );
  // and still there after a scroll, its raster kept
  await act(async () => pane.scrollTo(500));
  await act();
  const [again] = doc.el.sprites() as DocumentSprite[];
  assert.deepStrictEqual(again.rect, bar.rect, 'where the viewport is');
  assert.strictEqual(again.version, bar.version, 'its raster kept');
  if (!before) return;
  // the pixels: the document with the hole, the layer painted over it,
  // come to what the document drew with the bar in it
  await act(async () => pane.scrollTo(300));
  await act();
  (doc.el as unknown as { invalidate(): void }).invalidate();
  await act();
  const holed = await snapshot(doc.result, doc.el);
  assert.ok(
    holed.some((v, i) => v !== before[i]),
    'the bar is not in the document',
  );
  again.paint!(doc.result.ctx as never);
  const composed = await snapshot(doc.result, doc.el);
  let apart = 0;
  for (let i = 0; i < before.length; i += 1) {
    if (composed[i] !== before[i]) apart += 1;
  }
  assert.strictEqual(apart, 0, 'what the document drew');
});

test('a box fixed to the viewport that something painted after it can reach is not lifted, and stays pinned', async (t) => {
  // a box over the bar in the paint order, far down the document: a
  // scroll brings it over the bar, which a layer would draw over it
  const doc = await running(
    t,
    FIXED_BAR.replace(
      '</style>',
      '#over { position: absolute; top: 700px; left: 20px; width: 40px;' +
        ' height: 20px; background: red; z-index: 20 }</style>',
    ) + '<div id="over"></div>',
    400,
    inPane,
  );
  assert.strictEqual(doc.el.sprites(), null);
  assert.ok(
    (doc.el.viewportFixedRects() ?? []).some((r) => r.height === 40),
    'pinned',
  );
});

test('a box fixed to the viewport and painted under everything, a backdrop at z-index: -1, keeps no animation over it off a layer', async (t) => {
  // rewind.haveibeenpwned.com fixes its glow under the whole page, and every
  // turning ring and floating badge over it was painted by the document at
  // each of its frames: the backdrop was within each one's reach, and had
  // no place in the paint order to be told to be under them
  const page =
    '<style>body { margin: 0 } #tall { height: 1000px }' +
    '#glow { position: fixed; inset: -24%; z-index: -1; background: #036 }' +
    '@keyframes spin { to { transform: rotate(360deg) } }' +
    '#a { position: absolute; top: 40px; left: 40px; width: 60px;' +
    ' height: 60px; background: #fc0; animation: spin 4s linear infinite }' +
    '</style><div id="glow"></div><div id="a"></div><div id="tall"></div>';
  const under = await running(t, page, 400, inPane);
  await under.at(32);
  const parts = (under.el.sprites() ?? []) as DocumentSprite[];
  const a = boxOf(under.el, 'a');
  assert.ok(
    parts.some((p) => Math.abs(p.rect.width - a.width) < 1),
    `the spinning box is a part: ${JSON.stringify(parts.map((p) => p.rect))}`,
  );
});

test('a turning box masked to a ring is a part, its mask turning on its layer with it, and nothing goes on a layer inside it, which the mask would not cut', async (t) => {
  // rewind.haveibeenpwned.com's dial is a conic gradient of ticks masked to
  // a ring and turning, and was painted by the document at every frame
  const doc = await running(
    t,
    '<style>@keyframes spin { to { transform: rotate(360deg) } }' +
      'body { margin: 0 }' +
      '#dial { position: absolute; top: 20px; left: 20px; width: 100px;' +
      ' height: 100px; border-radius: 50%; background: #fc0;' +
      ' mask-image: radial-gradient(closest-side, transparent 80%, black 81%);' +
      ' animation: spin 4s linear infinite }' +
      '#kid { width: 10px; height: 10px; background: red;' +
      ' animation: spin 1s linear infinite }' +
      '</style><div id="dial"><div id="kid"></div></div>',
  );
  await doc.at(32);
  const parts = (doc.el.sprites() ?? []) as DocumentSprite[];
  assert.deepStrictEqual(
    parts.map((p) => p.rect.width),
    [100],
    'the dial, and not the box inside it',
  );
  assert.strictEqual(parts[0].animations.length, 1);
});

test('a turning box is asked about where what it draws can go, and not where its box turned whole can: a circle turning keeps its bounds, and a ring of boxes turning sweeps no further than they do', async (t) => {
  // A box the clock turns reached everywhere its square could turn to, √2
  // as far as a circle in it draws: rewind.haveibeenpwned.com's dial and
  // ring of logos reached the headline beside them and the header above,
  // and stayed off layers. Beside each here, a box no layer can carry
  // (a filter) where the turned square reaches and nothing drawn does.
  const page = (what: string) =>
    '<style>@keyframes spin { to { transform: rotate(360deg) } }' +
    'body { margin: 0 }' +
    '#s { position: absolute; top: 20px; left: 20px; width: 100px;' +
    ' height: 100px; animation: spin 4s linear infinite }' +
    '#k { position: absolute; left: 45px; top: 0; width: 10px; height: 10px;' +
    ' background: red; animation: spin 1s linear infinite reverse }' +
    '#near { position: absolute; left: 132px; top: 67px; width: 6px;' +
    ' height: 6px; background: blue; filter: hue-rotate(10deg) }' +
    `${what}</style><div id="s"><div id="k"></div></div><div id="near"></div>`;
  const offered = async (what: string) => {
    const doc = await running(t, page(what));
    await doc.at(32);
    return ((doc.el.sprites() ?? []) as DocumentSprite[]).map(
      (p) => p.rect.width,
    );
  };
  // a disc: as far as its edge, 50px from its middle, whichever way it turns
  assert.deepStrictEqual(
    await offered(
      '#s { border-radius: 50%; background: #fc0 } #k { display: none }',
    ),
    [100],
    'the circle',
  );
  // a square turned does reach it
  assert.deepStrictEqual(
    await offered('#s { background: #fc0 } #k { display: none }'),
    [],
    'the square',
  );
  // a ring drawing nothing of its own, holding a box at its edge that turns
  // the other way: the box sweeps a disc about the ring's middle out to
  // the box's far corner, some 57px
  const ring = await offered('');
  assert.ok(ring.includes(100), `the ring: ${JSON.stringify(ring)}`);
});

test('what the document paints over a part the clock runs goes on a layer of its own over it, where it is a few boxes no larger than what shows the document; and nothing does where one of them cannot be a part', async (t) => {
  // rewind.haveibeenpwned.com's floating `@` and turning dial sit under
  // arcs drawn over them, and each of their frames repainted everything
  // under and over them
  const page = (over: string) =>
    '<style>@keyframes float { 50% { transform: translateY(-4px) } }' +
    'body { margin: 0 }' +
    '#a { position: absolute; top: 20px; left: 20px; width: 60px;' +
    ' height: 60px; background: #fc0; animation: float 2s infinite }' +
    '#arc { position: absolute; top: 60px; left: 10px; width: 80px;' +
    ` height: 10px; background: blue; transform: rotate(-10deg); ${over} }` +
    '</style><div id="a"></div><div id="arc"></div>';
  const doc = await running(t, page(''));
  await doc.at(32);
  const parts = (doc.el.sprites() ?? []) as DocumentSprite[];
  assert.deepStrictEqual(
    parts.map((p) => [p.rect.width, p.animations.length > 0]),
    [
      [60, true],
      [80, false],
    ],
    'the floating box, then the arc over it, still',
  );
  // an arc a layer cannot draw keeps both in the document
  const filtered = await running(t, page('filter: hue-rotate(10deg)'));
  await filtered.at(32);
  assert.strictEqual(filtered.el.sprites(), null);
  // and so does one larger than what shows the document
  const huge = await running(t, page('width: 3000px; height: 3000px'));
  await huge.at(32);
  assert.strictEqual(huge.el.sprites(), null);
});

test('what is painted after a part and meets what it shows by less than half a pixel does not keep it off a layer', async (t) => {
  // rewind.haveibeenpwned.com's header ends 0.13 of a pixel into the main
  // area its hero's arcs are clipped to, and kept them off layers
  const page = (into: number) =>
    '<style>@keyframes float { 50% { transform: translateY(4px) } }' +
    'body { margin: 0 }' +
    '#clip { overflow: hidden; height: 50px; width: 100px }' +
    '#a { height: 60px; background: #fc0; animation: float 2s infinite }' +
    `#after { position: relative; margin-top: -${into}px; height: 10px;` +
    ' background: blue; filter: hue-rotate(10deg) }' +
    '</style><div id="clip"><div id="a"></div></div><div id="after"></div>';
  const graze = await running(t, page(0.2));
  await graze.at(32);
  assert.strictEqual(graze.el.sprites()?.length, 1, 'a graze');
  const into = await running(t, page(2));
  await into.at(32);
  assert.strictEqual(into.el.sprites(), null, 'two pixels into it');
});

test('an element in the top layer over a part is a still part of its own, listed after it, and keeps it on its layer; its backdrop, which draws nothing, keeps nothing off one', async (t) => {
  // Opening rewind.haveibeenpwned.com's soundtrack menu, a popover in its
  // header, took every part of its hero off its layer: the popover was
  // painted over them, its `::backdrop` was a box over the whole viewport,
  // and the header that holds the popover could be no part of its own.
  const page = (header: string) =>
    '<style>@keyframes spin { to { transform: rotate(360deg) } }' +
    'body { margin: 0 } #tall { height: 1000px }' +
    '#a { position: absolute; top: 20px; left: 20px; width: 60px;' +
    ' height: 60px; background: #fc0; animation: spin 4s linear infinite }' +
    `header { position: relative; z-index: 1; height: 30px; ${header} }` +
    '#menu { position: fixed; inset: auto; left: 40px; top: 30px;' +
    ' width: 80px; height: 40px; margin: 0; padding: 0; border: 0;' +
    ' background: navy }</style>' +
    '<div id="a"></div><header><div id="menu" popover></div></header>' +
    '<div id="tall"></div>';
  const open = async (header: string, how: typeof render) => {
    const doc = await running(t, page(header), 400, how);
    await doc.at(32);
    const menu = findById(doc.el.document, 'menu')!;
    setPopoverOpen(menu, true);
    await act(() =>
      doc.el.touchDocument([
        { type: 'attributes', target: menu, attributeName: '-rx-popover-open' },
      ]),
    );
    await doc.at(64);
    return ((doc.el.sprites() ?? []) as DocumentSprite[]).map((p) => [
      p.rect.width,
      p.animations.length > 0,
    ]);
  };
  for (const how of [render, inPane]) {
    const where = how === render ? 'no pane' : 'in a pane';
    assert.deepStrictEqual(
      await open('background: #036', how),
      [
        [60, true],
        [400, false],
        [80, false],
      ],
      `${where}: the turning box, the header over it, and the menu over both`,
    );
    // a header that draws nothing is over nothing, the menu it holds being
    // painted in the top layer and asked about there
    assert.deepStrictEqual(
      await open('', how),
      [
        [60, true],
        [80, false],
      ],
      `${where}: the turning box and the menu, and no header`,
    );
  }
});

test('a box fixed to the viewport of a document nothing scrolls is no part', async (t) => {
  const doc = await running(t, FIXED_BAR);
  assert.strictEqual(doc.el.sprites(), null);
});

test('what is painted after a part at the viewport is asked of everywhere the scroll can take it over the document, and what is fixed after it of where it is', async (t) => {
  const page = (after: string) =>
    '<style>@keyframes fade { from { opacity: .2 } to { opacity: 1 } }' +
    'body { margin: 0 } #tall { height: 1000px }' +
    '#toast { position: fixed; top: 10px; left: 10px; width: 120px;' +
    ' height: 30px; background: navy; z-index: 10;' +
    ' animation: fade 1s infinite }' +
    '#after { width: 40px; height: 20px; background: red;' +
    ` filter: hue-rotate(10deg); ${after} }` +
    '</style><div id="tall"></div><div id="toast"></div><div id="after"></div>';
  const offered = async (after: string, how = inPane) => {
    const doc = await running(t, page(after), 400, how);
    // the toast's part, and not one of a box fixed after it
    return (doc.el.sprites() ?? []).filter((p) => p.animations.length).length;
  };
  // a box over it in the paint order, far down the document: a scroll
  // brings it under the toast
  assert.strictEqual(
    await offered('position: absolute; top: 700px; left: 20px; z-index: 20'),
    0,
    'scrolled under it',
  );
  // under it in the paint order, wherever the scroll takes it
  assert.strictEqual(
    await offered('position: absolute; top: 700px; left: 20px; z-index: 5'),
    1,
    'under it',
  );
  // fixed over it, clear of it and on it
  assert.strictEqual(
    await offered('position: fixed; top: 100px; left: 20px; z-index: 20'),
    1,
    'fixed clear of it',
  );
  // a layer over it, as a box fixed to the viewport is (`fixedLiftOf`)
  assert.strictEqual(
    await offered(
      'position: fixed; top: 20px; left: 20px; z-index: 20; filter: none',
    ),
    1,
    'fixed on it, on a layer over it',
  );
  // where nothing scrolls the element, the box far down is only that
  assert.strictEqual(
    await offered(
      'position: absolute; top: 700px; left: 20px; z-index: 20',
      render,
    ),
    1,
    'no pane',
  );
});

test('an element inside a box fixed to the viewport goes on a layer at the viewport too', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes spin { to { transform: rotate(360deg) } }' +
      'body { margin: 0 } #tall { height: 1000px }' +
      '#toast { position: fixed; bottom: 10px; left: 10px; width: 120px;' +
      ' height: 30px; background: navy; z-index: 10 }' +
      '#spin { margin: 5px; width: 20px; height: 20px; background: white;' +
      ' animation: spin 1s linear infinite }</style>' +
      '<div id="tall"></div><div id="toast"><div id="spin"></div></div>',
    400,
    inPane,
  );
  const pane = screen.getByTestName('pane') as DrawnNode & {
    scrollTo(y: number): void;
  };
  await act(async () => pane.scrollTo(300));
  const spin = boxOf(doc.el, 'spin');
  // in the toast's, which is a part of its own
  const sprite = doc.el.sprites()!.find((p) => p.animations.length)!;
  assert.deepStrictEqual(
    [sprite.rect.x, sprite.rect.y],
    [pane.abs.x + spin.x, pane.abs.y + spin.y],
  );
});

test('parts that overlap are offered together and listed in the order the document paints them, the later over the earlier', async (t) => {
  // A staggered list: each row slides in from 8px below, into the row
  // before it. Every row's layer stands over the ones painted before it,
  // so each is offered on the word that the rows after it are lifted too,
  // which the presenter keeps (react-x11's `Node.sprites()`). The document
  // used to keep every row but the last for itself. The first row's
  // z-index paints it last, and it is listed last.
  const doc = await running(
    t,
    '<style>@keyframes in { from { opacity: 0; transform: translateY(8px) }' +
      ' to { opacity: 1; transform: none } }' +
      '.r { animation: in 400ms ease-out both; height: 10px; margin: 0;' +
      ' background: #ccd }</style>' +
      '<div class="r" id="a" style="position: relative; z-index: 2"></div>' +
      '<div class="r" id="b" style="animation-delay: 40ms"></div>' +
      '<div class="r" id="c" style="animation-delay: 80ms"></div>',
  );
  await doc.at(100);
  const sprites = doc.el.sprites()!;
  const abs = (doc.el as unknown as DrawnNode).abs;
  // where layout puts each row, with no transform: a row of 10px each
  const top = sprites.at(-1)!.rect.y - abs.y;
  assert.deepStrictEqual(
    sprites.map((s) => s.rect.y - abs.y),
    [top + 10, top + 20, top],
    'every row, b and c in the order they are painted and a after them',
  );

  // a box painted over the last row, which no layer carries, keeps that
  // row for the document, and every row whose slide reaches one the
  // document keeps: c, then b, then a
  const page = (gap: number) =>
    '<style>@keyframes in { from { opacity: 0; transform: translateY(8px) }' +
    ' to { opacity: 1; transform: none } }' +
    '.r { animation: in 400ms ease-out both; height: 10px; margin: 0;' +
    ' background: #ccd } #o { position: relative; height: 4px;' +
    ' margin-top: -4px; background: #000; filter: hue-rotate(10deg) }' +
    '</style>' +
    `<div class="r" id="a" style="margin-bottom: ${gap}px"></div>` +
    '<div class="r" id="b"></div><div class="r" id="c"></div><div id="o"></div>';
  const covered = await running(t, page(0));
  await covered.at(100);
  assert.strictEqual(covered.el.sprites(), null, 'no row is offered');

  // …and a row clear of the ones it keeps keeps its layer
  const clear = await running(t, page(20));
  await clear.at(100);
  const kept = clear.el.sprites() ?? [];
  const clearAbs = (clear.el as unknown as DrawnNode).abs;
  assert.deepStrictEqual(
    kept.map((s) => s.rect.y - clearAbs.y),
    [top],
    'only a, which its slide keeps 12px clear of b',
  );
});

test('a box that clips an element cuts its layer: the sprite is offered with the clip, and what is painted after it outside the clip keeps nothing from it', async (t) => {
  const page = (overflow: string) =>
    '<style>@keyframes slide { from { transform: translateX(-40px) }' +
    ' to { transform: translateX(120px) } }' +
    'body { margin: 0 }' +
    `#frame { overflow: ${overflow}; width: 100px; height: 30px;` +
    ' margin: 10px; border: 2px solid }' +
    '#marquee { width: 40px; height: 20px; background: red;' +
    ' animation: slide 1s linear infinite }' +
    '#after { position: absolute; left: 130px; top: 10px; width: 20px;' +
    ' height: 20px; background: blue; filter: hue-rotate(10deg) }</style>' +
    '<div id="frame"><div id="marquee"></div></div><div id="after"></div>';
  const doc = await running(t, page('hidden'));
  const abs = (doc.el as unknown as DrawnNode).abs;
  const [sprite] = doc.el.sprites() ?? [];
  // the padding box, inside the border: 10 + 2 across and down
  assert.deepStrictEqual(sprite?.clip, {
    x: abs.x + 12,
    y: abs.y + 12,
    width: 100,
    height: 30,
  });
  // the blue box is painted after it, where its slide takes it: outside
  // the clip it covers nothing that shows, and unclipped it does
  const open = await running(t, page('visible'));
  assert.strictEqual(open.el.sprites(), null);
});

test('a box that clips cuts only what it holds: an absolute element whose containing block is outside it is not cut by it, and a rounded one cuts an element clear of its corners not at all, and one that reaches them with its corners', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes fade { to { opacity: .2 } }' +
      'body { margin: 0; position: relative }' +
      '.clip { overflow: hidden; width: 100px; height: 60px }' +
      '.round { border-radius: 10px }' +
      'i { display: block; width: 20px; height: 20px; background: red;' +
      ' animation: fade 1s infinite }' +
      '#out { position: absolute; left: 0; top: 0 }' +
      '#corner { margin: 0 }' +
      '#middle { margin: 20px 40px }</style>' +
      '<div class="clip"><i id="out"></i></div>' +
      '<div class="clip round"><i id="middle"></i></div>' +
      '<div class="clip round" id="card"><i id="corner"></i></div>',
  );
  const abs = (doc.el as unknown as DrawnNode).abs;
  const sprites = doc.el.sprites()!;
  const at = (id: string) =>
    sprites.find((p) => p.rect.y === abs.y + boxOf(doc.el, id).y);
  assert.ok(at('out'), 'positioned against the body, outside the clip');
  assert.strictEqual(at('out')!.clip, undefined);
  assert.ok(at('middle'), 'clear of the corners');
  assert.strictEqual(at('middle')!.clip, undefined);
  // in the corner: cut to the card with its corners
  const card = boxOf(doc.el, 'card');
  const corner = at('corner') as DocumentSprite | undefined;
  assert.ok(corner, 'in the corner');
  assert.deepStrictEqual(corner.clip, {
    x: abs.x + card.x,
    y: abs.y + card.y,
    width: 100,
    height: 60,
  });
  assert.strictEqual(corner.clipRadius, 10);
});

test('a rounded box cuts a layer with its corners only where they are one circle’s, inside its border, and no other clip cuts it again', async (t) => {
  const offered = async (card: string, outer = '') => {
    const doc = await running(
      t,
      '<style>@keyframes fade { to { opacity: .2 } }' +
        'body { margin: 0 } .outer { overflow: hidden; width: 300px;' +
        ` height: 200px; ${outer} }` +
        `.card { overflow: hidden; width: 100px; height: 60px; ${card} }` +
        'i { display: block; width: 20px; height: 20px; background: red;' +
        ' animation: fade 1s infinite }</style>' +
        '<div class="outer"><div class="card"><i></i></div></div>',
    );
    return (doc.el.sprites() ?? []) as DocumentSprite[];
  };
  // inside a border, its padding box's corners: the radius less the border
  const [inset] = await offered('border-radius: 10px; border: 2px solid');
  assert.deepStrictEqual(
    [inset?.clip?.width, inset?.clip?.height, inset?.clipRadius],
    [100, 60, 8],
  );
  // an ellipse, and corners of two sizes, are no one circle's
  assert.strictEqual((await offered('border-radius: 10px / 20px')).length, 0);
  assert.strictEqual((await offered('border-radius: 10px 0 0 0')).length, 0);
  // cut again by a smaller box around it, and by a rounded one
  assert.strictEqual(
    (await offered('border-radius: 10px', 'width: 50px')).length,
    0,
    'cut again',
  );
  assert.strictEqual(
    (await offered('border-radius: 10px', 'border-radius: 20px; width: 100px'))
      .length,
    0,
    'two rounded',
  );
});

test('a lifted element is a hole in the document, and its animation is no frame of the document’s; given back, it is drawn where its animation has got to', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes fade { from { opacity: .2 } to { opacity: 1 } }' +
      'body { margin: 0; background: white }' +
      '#a { animation: fade 320ms linear; width: 40px; height: 20px;' +
      ' background: red }</style><div id="a"></div>',
  );
  await doc.at(32);
  const [sprite] = doc.el.sprites()!;
  assert.strictEqual(doc.clock.pending, true, 'its frames are the clock’s');
  doc.el.spritesLifted(new Set([sprite.key]));
  assert.strictEqual(doc.clock.pending, false, 'and not now it is lifted');
  // its paint leaves it out
  const own = (fills: ReturnType<typeof recorder>['fills']) =>
    fills.filter((f) => f.w === 40 && f.h === 20).length;
  const before = recorder();
  doc.el.paint(before.ctx as never);
  assert.strictEqual(own(before.fills), 0, 'the document drew it');
  // a timer of our own, so that time can pass with nothing of the
  // document's waiting on it
  const step = animationClock.arm(() => {}, 1000);
  t.after(() => animationClock.disarm(step));
  await doc.at(160);
  const style = styleOf(doc.node, 'a');
  assert.ok(near(style.opacity, 0.28, 1e-9), 'not restyled while lifted');
  // given back: restyled to now, drawn, and on the clock again
  doc.el.spritesLifted(new Set());
  assert.ok(near(styleOf(doc.node, 'a').opacity, 0.6, 1e-9));
  assert.strictEqual(doc.clock.pending, true);
  const after = recorder();
  doc.el.paint(after.ctx as never);
  assert.strictEqual(own(after.fills), 1, 'drawn again');
});

test("a lifted ::before keeps its frames across a build that styles its element again the same, and a build that keeps its element keeps the document's time", async (t) => {
  // Zen Garden 214's h1::before fades and grows over 36000 s: each
  // breakpoint a resize crossed styled the h1 again, the same, and the
  // part sampled the 600 frames of its cycle again, 80 ms a frame. The
  // frames are styles at a fork's times, and `pseudoStyleFor` kept the
  // last of them for the element's style, so a build that kept the h1
  // gave its ::before the end of the cycle
  const doc = await running(
    t,
    '<style>@keyframes k { from { opacity: .5 } to { opacity: 0 } }' +
      'body { margin: 0 } #h { margin: 0 }' +
      '#h::before { content: ""; display: block; width: 20px;' +
      ' height: 20px; background: red;' +
      ' animation: k 36000s linear infinite }' +
      '</style><div id="p"><div id="h">x</div></div><div id="q">y</div>',
  );
  await doc.at(48);
  const [part] = doc.el.sprites()!;
  assert.strictEqual(part.animations[0].property, 'opacity');
  const values = part.animations[0].values;
  doc.el.spritesLifted(new Set([part.key]));
  const node = doc.el as unknown as {
    _invalidate(stale: number, restyle?: ReadonlySet<unknown>): void;
  };
  const before = () =>
    (
      boxOf(doc.el, 'h').children.find(
        (box) => (box as LaidBox & { pseudo?: string }).pseudo === 'before',
      ) as unknown as { style: ComputedStyle }
    ).style;
  // a build that styles #p and what it holds again, which come out the
  // same: the part keeps the frames it sampled
  node._invalidate(2, new Set([boxOf(doc.el, 'p').el]));
  await doc.at(64);
  const [again] = doc.el.sprites()!;
  assert.strictEqual(again.key, part.key);
  assert.ok(again.animations[0].values === values, 'not sampled again');
  // a build that keeps #h: its ::before as the document has it, half way
  // to nothing, not as the fork last sampled it, at the end of the cycle,
  // nor as it is with no animation running
  node._invalidate(2, new Set([boxOf(doc.el, 'q').el]));
  await doc.at(80);
  assert.ok(near(before().opacity, 0.5, 1e-3), `opacity ${before().opacity}`);
});

test('a `::before` or an `::after` whose animation a layer can carry is a sprite of its own, a hole in the document and no frame of its clock once lifted; one whose element is on a layer too goes in its element’s layer', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes spin { to { transform: rotate(360deg) } }' +
      '@keyframes fade { to { opacity: .2 } }' +
      'body { margin: 0; background: white }' +
      '#a { position: relative; width: 40px; height: 40px }' +
      '#a::after { content: ""; position: absolute; left: 10px; top: 10px;' +
      ' width: 20px; height: 20px; background: red;' +
      ' animation: spin 320ms linear infinite }' +
      '#b { width: 40px; height: 20px; animation: fade 1s infinite }' +
      '#b::before { content: ""; display: block; width: 10px;' +
      ' height: 10px; background: blue; animation: spin 1s linear infinite }' +
      '</style><div id="a"></div><div id="b"></div>',
  );
  const sprites = doc.el.sprites()! as DocumentSprite[];
  assert.strictEqual(sprites.length, 3);
  const abs = (doc.el as unknown as DrawnNode).abs;
  const a = boxOf(doc.el, 'a');
  const b = boxOf(doc.el, 'b');
  const at = (x: number, y: number) =>
    sprites.find((p) => p.rect.x === abs.x + x && p.rect.y === abs.y + y)!;
  const spin = at(a.x + 10, a.y + 10);
  assert.deepStrictEqual(spin.rect, {
    x: abs.x + a.x + 10,
    y: abs.y + a.y + 10,
    width: 20,
    height: 20,
  });
  assert.deepStrictEqual(
    [spin.animations[0].property, spin.animations[0].duration],
    ['transform', 320],
  );
  // #b fades and its `::before` turns: the `::before` in #b's layer
  const fade = sprites.find(
    (p) => p.rect.width === 40 && p.rect.height === 20,
  )!;
  assert.deepStrictEqual(
    [fade.rect.x, fade.rect.y],
    [abs.x + b.x, abs.y + b.y],
  );
  const turn = sprites.find((p) => p.rect.width === 10)!;
  assert.strictEqual(turn.parent, fade.key, 'inside its element’s');
  const small = (fills: ReturnType<typeof recorder>['fills']) =>
    fills.filter((f) => f.w === 10 && f.h === 10).length;
  const whole = recorder();
  fade.paint(whole.ctx as never);
  assert.strictEqual(small(whole.fills), 1, 'its element draws it');
  const holed = recorder();
  fade.paint(holed.ctx as never, new Set([turn.key]));
  assert.strictEqual(small(holed.fills), 0, 'but where it is lifted');
  // the `::after` draws itself, and once lifted the document does not
  const own = (fills: ReturnType<typeof recorder>['fills']) =>
    fills.filter((f) => f.w === 20 && f.h === 20).length;
  const drawn = recorder();
  spin.paint!(drawn.ctx as never);
  assert.strictEqual(own(drawn.fills), 1, 'by its own paint');
  doc.el.spritesLifted(new Set([spin.key]));
  const hole = recorder();
  doc.el.paint(hole.ctx as never);
  assert.strictEqual(own(hole.fills), 0, 'a hole in the document');
  // #b's frames are the clock's still, and the `::after`'s are not
  const live = () =>
    (
      doc.el as unknown as {
        _timeline: {
          live(skip: unknown): { el: unknown; targets: string[] }[];
        };
        _skipLifted: unknown;
      }
    )._timeline.live(
      (doc.el as unknown as { _skipLifted: unknown })._skipLifted,
    );
  assert.deepStrictEqual(
    live().map((l) => l.targets),
    [['', 'before']],
    'only #b and its own',
  );
  // #b and its `::before` lifted too: nothing is the clock's
  doc.el.spritesLifted(new Set([spin.key, fade.key, turn.key]));
  assert.deepStrictEqual(live(), []);
  // given back, the document draws them again
  doc.el.spritesLifted(new Set());
  const back = recorder();
  doc.el.paint(back.ctx as never);
  assert.strictEqual(own(back.fills), 1, 'drawn again');
  assert.strictEqual(small(back.fills), 1, 'and the `::before`');
});

test('a `::before` of a display: contents element is a sprite of its own, placed as the item it is, and a hole once lifted', async (t) => {
  // the box is the flex box's, which the element has none of its own to
  // find it in
  const doc = await running(
    t,
    '<style>@keyframes spin { to { transform: rotate(360deg) } }' +
      'body { margin: 0 } #row { display: flex; gap: 4px }' +
      '#c { display: contents } .i { width: 40px; height: 20px }' +
      '#c::before { content: ""; width: 20px; height: 20px;' +
      ' background: #000080; animation: spin 320ms linear infinite }</style>' +
      '<div id="row"><div id="c"><div class="i"></div></div></div>',
  );
  await doc.at(32);
  const sprites = doc.el.sprites()! as DocumentSprite[];
  assert.strictEqual(sprites.length, 1);
  const [spin] = sprites;
  const abs = doc.el.abs;
  assert.deepStrictEqual(spin.rect, {
    x: abs.x,
    y: abs.y,
    width: 20,
    height: 20,
  });
  const own = (fills: ReturnType<typeof recorder>['fills']) =>
    fills.filter((f) => f.w === 20 && f.h === 20).length;
  const drawn = recorder();
  spin.paint!(drawn.ctx as never);
  assert.strictEqual(own(drawn.fills), 1, 'by its own paint');
  doc.el.spritesLifted(new Set([spin.key]));
  const hole = recorder();
  doc.el.paint(hole.ctx as never);
  assert.strictEqual(own(hole.fills), 0, 'a hole in the document');
});

test('a lifted element that moves is hit where its animation has it, with nothing repainted and nothing sampled again', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes slide { from { transform: translateX(0) }' +
      ' to { transform: translateX(200px) } }' +
      'body { margin: 0 }' +
      '#a { animation: slide 320ms linear; width: 40px; height: 20px;' +
      ' background: red }</style><div id="a"></div>',
  );
  await doc.at(32);
  const [sprite] = doc.el.sprites()!;
  doc.el.spritesLifted(new Set([sprite.key]));
  // time passes with nothing of the document's waiting on it
  const step = animationClock.arm(() => {}, 1000);
  t.after(() => animationClock.disarm(step));
  await doc.at(160);
  const abs = (doc.el as unknown as DrawnNode).abs;
  const idAt = (dx: number) =>
    doc.el.elementAtPoint(abs.x + dx, abs.y + 10)?.attribs.id ?? null;
  const claims = t.mock.method(doc.el, 'invalidate');
  // lifted 20px across, and half way through it is 100px across
  assert.strictEqual(idAt(120), 'a', 'where its layer has it now');
  assert.notStrictEqual(idAt(30), 'a', 'not where it was lifted');
  assert.strictEqual(claims.mock.callCount(), 0, 'nothing repainted');
  const [again] = doc.el.sprites()!;
  assert.ok(
    again.animations[0].values === sprite.animations[0].values,
    'not sampled again',
  );
});

test('a point a lifted element cannot reach leaves it where it is, and one it can brings it up to date', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes r { to { transform: rotate(360deg) } }' +
      'body { margin: 0 }' +
      '#a { animation: r 320ms linear infinite; width: 40px; height: 40px;' +
      ' margin-left: 200px; background: red }' +
      '#b { width: 100px; height: 40px; background: blue }</style>' +
      '<div id="a"></div><div id="b"></div>',
  );
  const [sprite] = doc.el.sprites()!;
  doc.el.spritesLifted(new Set([sprite.key]));
  const step = animationClock.arm(() => {}, 1000);
  t.after(() => animationClock.disarm(step));
  await doc.at(80);
  const followed = t.mock.method(
    doc.el as unknown as { _restyleInPlace(): boolean },
    '_restyleInPlace',
  );
  const abs = (doc.el as unknown as DrawnNode).abs;
  assert.strictEqual(
    doc.el.elementAtPoint(abs.x + 10, abs.y + 60)?.attribs.id,
    'b',
  );
  assert.strictEqual(followed.mock.callCount(), 0, 'far from it');
  assert.strictEqual(
    doc.el.elementAtPoint(abs.x + 220, abs.y + 20)?.attribs.id,
    'a',
  );
  assert.strictEqual(followed.mock.callCount(), 1, 'under the point');
});

test('a lifted element a hover draws otherwise asks for the frame that paints its layer again, and repaints no hole', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes fade { from { opacity: .2 } to { opacity: 1 } }' +
      'body { margin: 0 }' +
      '#a { animation: fade 320ms linear infinite; width: 40px;' +
      ' height: 20px; background: red }' +
      '#a:hover { background: blue }</style><div id="a"></div>',
  );
  const [sprite] = doc.el.sprites()!;
  doc.el.spritesLifted(new Set([sprite.key]));
  const asked = t.mock.method(doc.el, 'spritesChanged');
  const claims = t.mock.method(doc.el, 'invalidate');
  const abs = (doc.el as unknown as DrawnNode).abs;
  doc.el.setHover(abs.x + 10, abs.y + 10);
  assert.strictEqual(asked.mock.callCount(), 1, 'a frame asked for');
  assert.strictEqual(claims.mock.callCount(), 0, 'no hole repainted');
  const [again] = doc.el.sprites()!;
  assert.notStrictEqual(again.version, sprite.version, 'painted again');
});

test('an element that animates inside a lifted one paints the lifted one’s layer again at each of its frames, and samples none of the lifted one’s frames again', async (t) => {
  // a spinner in a card that pulses: the card's frames are sampled from
  // its own style and its animation, which the spinner's frames leave as
  // they were
  const doc = await running(
    t,
    '<style>@keyframes pulse { from { opacity: 1 } to { opacity: .6 } }' +
      '@keyframes spin { to { transform: rotate(360deg) } }' +
      'body { margin: 0 } #card { width: 200px; height: 80px;' +
      ' background: blue; animation: pulse 1s infinite alternate }' +
      '#spin { width: 20px; height: 20px; background: white;' +
      ' animation: spin 1s linear infinite }</style>' +
      '<div id="card"><div id="spin"></div></div>',
  );
  const [sprite] = doc.el.sprites()!;
  doc.el.spritesLifted(new Set([sprite.key]));
  await doc.at(32);
  const [again] = doc.el.sprites()!;
  assert.strictEqual(again.key, sprite.key);
  assert.notStrictEqual(again.version, sprite.version, 'painted again');
  assert.ok(
    again.animations[0].values === sprite.animations[0].values,
    'not sampled again',
  );
});

test('a `::before` whose animation no layer carries, inside a lifted element, is a layer of its own in its element’s: its frames are the document’s clock’s, and paint its layer again and not its element’s', async (t) => {
  // A deck's slide coming in grows a progress bar 6px tall across its
  // top, a `background-size` in its `::before`, and each of the bar's
  // frames painted the slide's whole raster again.
  const doc = await running(
    t,
    '<style>@keyframes pulse { from { opacity: 1 } to { opacity: .6 } }' +
      '@keyframes grow { from { background-size: 0 100% } }' +
      'body { margin: 0 } #card { position: relative; width: 200px;' +
      ' height: 80px; background: blue;' +
      ' animation: pulse 1s infinite alternate }' +
      '#card::before { content: ""; position: absolute; left: 10px;' +
      ' top: 10px; width: 100px; height: 6px; background-color: grey;' +
      ' background-image: linear-gradient(red, red);' +
      ' background-repeat: no-repeat; background-size: 100% 100%;' +
      ' animation: grow 1s linear }</style>' +
      '<div id="card"></div>',
  );
  const sprites = doc.el.sprites()!;
  assert.strictEqual(sprites.length, 2);
  const [card, bar] = sprites;
  assert.strictEqual(bar.parent, card.key, 'in the card’s layer');
  assert.deepStrictEqual(bar.animations, [], 'none of its own');
  doc.el.spritesLifted(new Set([card.key, bar.key]));
  const before = () =>
    (
      boxOf(doc.el, 'card').children.find(
        (box) => (box as LaidBox & { pseudo?: string }).pseudo === 'before',
      ) as unknown as { style: ComputedStyle }
    ).style;
  const was = JSON.stringify(before().backgroundSize);
  assert.strictEqual(doc.clock.pending, true, 'its frames are the clock’s');
  await doc.at(160);
  assert.notStrictEqual(
    JSON.stringify(before().backgroundSize),
    was,
    'the bar grew',
  );
  const [cardAgain, barAgain] = doc.el.sprites()!;
  assert.strictEqual(barAgain.key, bar.key);
  assert.notStrictEqual(barAgain.version, bar.version, 'the bar painted');
  assert.strictEqual(cardAgain.version, card.version, 'not the card');
});

test('a `::before` on a layer of its own in its element’s stays where it is in its element’s layer as the element moves on its own: each of its frames moves the element in the document, and the element’s part is made again from there', async (t) => {
  // A deck's progress bar jumped about as its slide came in: its frames
  // restyle the slide, which moves where the document has the slide, and
  // the bar was placed against where the slide's part had been made.
  const doc = await running(
    t,
    '<style>@keyframes move { from { transform: translateX(0) }' +
      ' to { transform: translateX(100px) } }' +
      '@keyframes grow { from { background-size: 0 100% } }' +
      'body { margin: 0 } #card { position: relative; width: 200px;' +
      ' height: 80px; background: blue; animation: move 1s linear }' +
      '#card::before { content: ""; position: absolute; left: 10px;' +
      ' top: 10px; width: 100px; height: 6px; background-color: grey;' +
      ' background-image: linear-gradient(red, red);' +
      ' background-repeat: no-repeat; background-size: 100% 100%;' +
      ' animation: grow 1s linear }</style>' +
      '<div id="card"></div>',
  );
  const [card, bar] = doc.el.sprites()! as DocumentSprite[];
  assert.strictEqual(bar.parent, card.key);
  doc.el.spritesLifted(new Set([card.key, bar.key]));
  for (const ms of [160, 320]) {
    await doc.at(ms);
    const [cardAgain, barAgain] = doc.el.sprites()! as DocumentSprite[];
    assert.ok(
      near(barAgain.rect.x, bar.rect.x, 1e-6) &&
        near(barAgain.rect.y, bar.rect.y, 1e-6),
      `where it was in the card at ${ms} ms: ` +
        `${barAgain.rect.x},${barAgain.rect.y} for ${bar.rect.x},${bar.rect.y}`,
    );
    assert.strictEqual(cardAgain.version, card.version, 'not painted again');
    // nor at another fraction of a pixel, which a presenter paints again
    // for, though it is made again where the document has it
    assert.deepStrictEqual(
      [cardAgain.rect, cardAgain.reach, barAgain.rect, barAgain.reach],
      [card.rect, card.reach, bar.rect, bar.reach],
    );
  }
});

test('an element animating inside one that goes on a layer is offered inside it: in its layer, placed as though it did not move, and left out of its raster where the presenter lifts it', async (t) => {
  // a card that pulses, moved 20px across, and a spinner in it
  const doc = await running(
    t,
    '<style>@keyframes pulse { from { opacity: 1 } to { opacity: .6 } }' +
      '@keyframes spin { to { transform: rotate(360deg) } }' +
      'body { margin: 0 } #card { width: 200px; height: 80px;' +
      ' background: blue; transform: translateX(20px);' +
      ' animation: pulse 1s infinite alternate }' +
      '#spin { margin: 10px; width: 20px; height: 20px; background: white;' +
      ' animation: spin 1s linear infinite }</style>' +
      '<div id="card"><div id="spin"></div></div>',
  );
  const sprites = doc.el.sprites()! as DocumentSprite[];
  assert.strictEqual(sprites.length, 2);
  const [card, spin] = sprites;
  assert.strictEqual(card.parent, undefined);
  assert.strictEqual(spin.parent, card.key, 'the card is its parent');
  const abs = (doc.el as unknown as DrawnNode).abs;
  const box = boxOf(doc.el, 'spin');
  // layout moved the spinner with the card; in the card's raster it is
  // where it would be with the card where it was laid out
  assert.deepStrictEqual(
    [spin.rect.x, spin.rect.y],
    [abs.x + box.x - 20, abs.y + box.y],
  );
  // the card's raster has the spinner in it, but for where the presenter
  // hands it its key
  const own = (fills: ReturnType<typeof recorder>['fills']) =>
    fills.filter((f) => f.w === 20 && f.h === 20).length;
  const whole = recorder();
  card.paint(whole.ctx as never);
  assert.strictEqual(own(whole.fills), 1, 'drawn in the card');
  const holed = recorder();
  card.paint(holed.ctx as never, new Set([spin.key]));
  assert.strictEqual(own(holed.fills), 0, 'a hole where it is lifted');
  // lifted together, neither is a frame of the document's
  doc.el.spritesLifted(new Set([card.key, spin.key]));
  assert.strictEqual(doc.clock.pending, false);
});

test('what is between a part and one inside it is asked about as for any part: a fade or a turn keeps the inner one in the document, and a box that clips cuts its layer in the outer one’s', async (t) => {
  // the card in a box that clips it narrower than what is between: that
  // box cuts the card's layer, and the part inside it is cut no more
  const page = (between: string) =>
    '<style>@keyframes pulse { from { opacity: 1 } to { opacity: .6 } }' +
    '@keyframes slide { to { transform: translateX(30px) } }' +
    'body { margin: 0 } #outer { width: 100px; overflow: hidden }' +
    '#card { width: 200px; height: 80px;' +
    ' background: blue; animation: pulse 1s infinite alternate }' +
    `#between { width: 120px; height: 60px; ${between} }` +
    '#move { width: 20px; height: 20px; background: white;' +
    ' animation: slide 1s linear infinite }</style>' +
    '<div id="outer"><div id="card"><div id="between"><div id="move">' +
    '</div></div></div></div>';
  const faded = await running(t, page('opacity: .5'));
  assert.strictEqual(faded.el.sprites()!.length, 1, 'the card alone');
  const turned = await running(t, page('transform: rotate(5deg)'));
  assert.strictEqual(turned.el.sprites()!.length, 1, 'the card alone');
  const clipped = await running(t, page('overflow: hidden'));
  const sprites = clipped.el.sprites()! as DocumentSprite[];
  assert.strictEqual(sprites.length, 2);
  const abs = (clipped.el as unknown as DrawnNode).abs;
  const between = boxOf(clipped.el, 'between');
  assert.strictEqual(sprites[1].parent, sprites[0].key);
  assert.deepStrictEqual(sprites[1].clip, {
    x: abs.x + between.x,
    y: abs.y + between.y,
    width: 120,
    height: 60,
  });
});

test('the frames the document runs for what is not lifted restyle nothing that is', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes fade { from { opacity: .2 } to { opacity: 1 } }' +
      '@keyframes tint { to { color: blue } }' +
      '#a { animation: fade 320ms linear; width: 40px; height: 20px }' +
      '#b { animation: tint 320ms linear; margin-top: 40px }</style>' +
      '<div id="a"></div><p id="b">x</p>',
  );
  await doc.at(32);
  const [sprite] = doc.el.sprites()!;
  doc.el.spritesLifted(new Set([sprite.key]));
  assert.strictEqual(doc.clock.pending, true, 'the colour runs on');
  const tinted = styleOf(doc.node, 'b').color;
  await doc.at(160);
  assert.ok(near(styleOf(doc.node, 'a').opacity, 0.28, 1e-9), 'restyled');
  assert.notStrictEqual(styleOf(doc.node, 'b').color, tinted, 'its frames');
});

test('a sprite paints its element as the document would, at full opacity and where it would be with no transform; an ended one is not offered again', async (t) => {
  const doc = await running(
    t,
    '<style>@keyframes slide { from { transform: translateX(10px) }' +
      ' to { transform: translateX(50px) } }' +
      'body { margin: 0 }' +
      '#a { animation: slide 160ms linear forwards; width: 40px;' +
      ' height: 20px; background: red; opacity: .9 }</style>' +
      '<div id="a"></div>',
  );
  await doc.at(80);
  const [sprite] = doc.el.sprites()!;
  const abs = (doc.el as unknown as DrawnNode).abs;
  // with no transform the box is at the document's left: layout moved it by
  // the 30px this frame's translation has, and its layer's matrix carries
  // every frame's
  assert.strictEqual(sprite.rect.x, abs.x);
  const { ctx, fills } = recorder();
  sprite.paint!(ctx as never);
  const own = fills.filter((f) => f.w === 40 && f.h === 20);
  assert.strictEqual(own.length, 1, JSON.stringify(fills));
  assert.strictEqual(own[0].x, abs.x, 'drawn untranslated');
  // filling forwards, it rests at its last frame
  assert.ok(near(sprite.transform[4], 50, 1e-6), `${sprite.transform}`);
  // the render server ran it out: no longer offered, so the presenter gives
  // it back, to be drawn as it ended
  const [slide] = sprite.animations;
  doc.el.spriteAnimationEnded(sprite.key, slide.id, true);
  assert.strictEqual(doc.el.sprites(), null);
});

// --- the arithmetic ---------------------------------------------------------------

test('progress through an iteration: phases, fills, directions', () => {
  const timing = (over: Partial<Timing>): Timing => ({
    duration: 100,
    delay: 0,
    iterations: 1,
    direction: 'normal',
    fill: 'none',
    ...over,
  });
  // and which way the progress is going, and how long the active phase
  // goes on
  assert.deepStrictEqual(progressAt(timing({}), 25), {
    progress: 0.25,
    phase: 'active',
    forwards: true,
    left: 75,
  });
  assert.deepStrictEqual(progressAt(timing({ delay: 50 }), 25), {
    progress: null,
    phase: 'before',
    forwards: true,
    left: 0,
  });
  assert.strictEqual(
    progressAt(timing({ delay: 50, fill: 'both' }), 25).progress,
    0,
  );
  // a negative delay starts part of the way through
  assert.strictEqual(progressAt(timing({ delay: -50 }), 0).progress, 0.5);
  assert.strictEqual(progressAt(timing({}), 100).progress, null);
  assert.strictEqual(progressAt(timing({ fill: 'forwards' }), 100).progress, 1);
  // half of an iteration fills where it stopped
  assert.strictEqual(
    progressAt(timing({ iterations: 0.5, fill: 'forwards' }), 900).progress,
    0.5,
  );
  assert.strictEqual(
    progressAt(timing({ iterations: 3, direction: 'alternate' }), 150).progress,
    0.5,
  );
  assert.strictEqual(
    progressAt(timing({ iterations: 3, direction: 'alternate' }), 175).progress,
    0.25,
  );
  assert.strictEqual(
    progressAt(timing({ iterations: 3, direction: 'alternate' }), 175).forwards,
    false,
    'back the other way',
  );
  assert.strictEqual(
    progressAt(timing({ iterations: Infinity }), 175).left,
    Infinity,
  );
  assert.strictEqual(
    progressAt(timing({ direction: 'alternate-reverse' }), 25).progress,
    0.75,
  );
  // no length: over as it starts
  assert.deepStrictEqual(progressAt(timing({ duration: 0, fill: 'both' }), 0), {
    progress: 1,
    phase: 'after',
    forwards: true,
    left: 0,
  });
  assert.strictEqual(
    round(progressAt(timing({ iterations: Infinity }), 1e6 + 30).progress!),
    0.3,
  );
});

test('easing functions eased', () => {
  const at = (value: string, t: number) => ease(parseEasing(value)!, t);
  assert.strictEqual(at('linear', 0.3), 0.3);
  // ease-in-out is symmetric about its middle
  assert.ok(Math.abs(at('ease-in-out', 0.5) - 0.5) < 1e-6);
  assert.ok(Math.abs(at('cubic-bezier(0, 0, 1, 1)', 0.37) - 0.37) < 1e-6);
  assert.ok(at('ease-in', 0.25) < 0.25 && at('ease-out', 0.25) > 0.25);
  // CSS Easing 2's own example of a curve that overshoots
  assert.ok(at('cubic-bezier(0.3, 1.5, 0.8, 1.5)', 0.5) > 1);
  assert.strictEqual(at('steps(4)', 0.3), 0.25);
  assert.strictEqual(at('steps(4, start)', 0.3), 0.5);
  assert.strictEqual(at('steps(3, jump-both)', 0.5), 0.5);
  assert.strictEqual(at('steps(3, jump-none)', 0.5), 0.5);
  assert.strictEqual(at('linear(0, 0.25 75%, 1)', 0.375), 0.125);
  assert.strictEqual(at('linear(0, 1 20% 80%, 0)', 0.5), 1);
});

test('a perspective of no distance runs from a pixel, as it is drawn', () => {
  // perspective(0px) is drawn as perspective(1px), and runs from there:
  // halfway to perspective(3px) is perspective(1.5px), where it ran from
  // none and came to 6px (WPT's transform-interpolation-perspective)
  const ctx = { em: 16, rem: 16, vw: 0, vh: 0, scale: 1 } as never;
  const list = (v: string) => parseTransform(v, ctx)!;
  const [half] = interpolateTransforms(
    list('perspective(0px)'),
    list('perspective(3px)'),
    0.5,
  )!;
  const fn = 'fn' in half ? half.fn : undefined;
  assert.strictEqual(fn?.kind, 'perspective');
  assert.ok(
    Math.abs((fn as { depth: number }).depth - 1.5) < 1e-9,
    'halfway from a pixel',
  );
});

test('skewX() and skewY() interpolate only with their own kind', () => {
  // every engine runs skewX(0deg) rotate(0deg) to skewY(0deg) rotate(360deg)
  // as matrices, which are the same at both ends, where a pair of skews
  // and a turn halfway came out turned round (WPT's
  // transform-interpolation-skew)
  const ctx = { em: 16, rem: 16, vw: 0, vh: 0, scale: 1 } as never;
  const list = (v: string) => parseTransform(v, ctx)!;
  const half = interpolateTransforms(
    list('skewX(0deg) rotate(0deg)'),
    list('skewY(0deg) rotate(360deg)'),
    0.5,
  )!;
  assert.strictEqual(half.length, 1);
  assert.ok('matrix' in half[0]);
  const m = half[0].matrix;
  assert.deepStrictEqual(
    m.map((v) => Math.round(v * 1e9) / 1e9 + 0),
    [1, 0, 0, 1, 0, 0],
  );
  // and one of a kind runs function by function
  const same = interpolateTransforms(
    list('skewX(0deg)'),
    list('skewX(60deg)'),
    0.5,
  )!;
  const fn = 'fn' in same[0] ? same[0].fn : undefined;
  assert.strictEqual(fn?.kind, 'skew');
  assert.strictEqual((fn as { x: number }).x, 30);
});

test('two transform lists between', () => {
  const ctx = { em: 16, rem: 16, vw: 0, vh: 0, scale: 1 } as never;
  const list = (v: string) => parseTransform(v, ctx)!;
  const close = (a: readonly number[], b: readonly number[]) =>
    a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  // alike, function by function; `none` is the other's at nothing
  const half = interpolateTransforms(
    list('translateX(10px) scale(2)'),
    null,
    0.5,
  )!;
  assert.deepStrictEqual(half[0], { by: [5, 0], along: 'x' });
  assert.ok('fn' in half[1] && half[1].fn?.kind === 'scale');
  assert.strictEqual((half[1] as { fn: { x: number } }).fn.x, 1.5);
  // a translation by a percentage stays one
  assert.deepStrictEqual(
    interpolateTransforms(
      list('translate(-50%, 0)'),
      list('translate(0, 10px)'),
      0.5,
    ),
    [{ by: [{ pct: -25 }, 5] }],
  );
  // not alike: the rest as matrices, taken apart. Zen Garden 219's sign
  // turns back from its tilt as it straightens
  const tilted = list('rotate(-5deg) skew(-5deg) scale(0.8)');
  for (const q of [0, 1]) {
    const [end] = interpolateTransforms(tilted, list('scale(1)'), q)!;
    assert.ok('matrix' in end);
    const want = q
      ? [1, 0, 0, 1, 0, 0]
      : product(tilted as { matrix: readonly number[] }[]);
    assert.ok(close(end.matrix, want), `${q}: ${end.matrix}`);
  }
  const mid = interpolateTransforms(
    list('rotate(30deg)'),
    list('scale(2)'),
    0.5,
  )!;
  assert.strictEqual(mid.length, 1);
  const [one] = mid;
  assert.ok('matrix' in one && !one.fn);
  const c = Math.cos(Math.PI / 12);
  const s = Math.sin(Math.PI / 12);
  assert.ok(
    close(one.matrix, [1.5 * c, 1.5 * s, -1.5 * s, 1.5 * c, 0, 0]),
    `${one.matrix}`,
  );
  // a percentage in the rest is no matrix: the property goes over
  assert.strictEqual(
    interpolateTransforms(
      list('translate(10%) rotate(1deg)'),
      list('scale(2)'),
      0.5,
    ),
    undefined,
  );
});

test('a transform between two is read back as the function both were, and as the general one of their kind between any others', () => {
  // CSS Transforms 2, 14, as Chrome and Safari read a typed value and what
  // commitStyles() writes (WPT's css-transforms/animation/
  // transform-interpolation-{computed,inline}-value). Each was translate(),
  // scale() or rotate() whatever it was written as
  const ctx = { em: 16, rem: 16, vw: 0, vh: 0, scale: 2 } as never;
  const list = (v: string) => parseTransform(v, ctx)!;
  for (const [from, to, typed, written] of [
    [
      'translateX(0px)',
      'translateX(50px)',
      'translate(25px, 0px)',
      'translateX(25px)',
    ],
    [
      'translateY(0%)',
      'translateX(50%)',
      'translate(25%, 0px)',
      'translate(25%)',
    ],
    [
      'translate(0%)',
      'translate(50%, 50%)',
      'translate(25%, 25%)',
      'translate(25%, 25%)',
    ],
    [
      'translateZ(-50px)',
      'translateZ(50px)',
      'translate3d(0px, 0px, 0px)',
      'translateZ(0px)',
    ],
    [
      'translate3d(0,0,-50px)',
      'translateZ(50px)',
      'translate3d(0px, 0px, 0px)',
      'translate3d(0px, 0px, 0px)',
    ],
    [
      'translateX(50px)',
      'translateZ(50px)',
      'translate3d(25px, 0px, 25px)',
      'translate3d(25px, 0px, 25px)',
    ],
    ['rotate(30deg)', 'rotate(90deg)', 'rotate(60deg)', 'rotate(60deg)'],
    [
      'rotateZ(30deg)',
      'rotateZ(90deg)',
      'rotate3d(0, 0, 1, 60deg)',
      'rotateZ(60deg)',
    ],
    [
      'rotate(0deg)',
      'rotateZ(90deg)',
      'rotate3d(0, 0, 1, 45deg)',
      'rotate3d(0, 0, 1, 45deg)',
    ],
    [
      'rotateX(0deg)',
      'rotateX(90deg)',
      'rotate3d(1, 0, 0, 45deg)',
      'rotateX(45deg)',
    ],
    ['scale(1)', 'scale(2)', 'scale(1.5, 1.5)', 'scale(1.5)'],
    ['scaleY(1)', 'scaleY(2)', 'scale(1, 1.5)', 'scaleY(1.5)'],
    ['scaleX(2)', 'scaleY(3)', 'scale(1.5, 2)', 'scale(1.5, 2)'],
    ['scaleZ(1)', 'scale(2)', 'scale3d(1.5, 1.5, 1)', 'scale3d(1.5, 1.5, 1)'],
    ['skewX(0deg)', 'skewX(60deg)', 'skewX(30deg)', 'skewX(30deg)'],
    [
      'skew(45deg, 0deg)',
      'skew(0deg, 45deg)',
      'skew(22.5deg, 22.5deg)',
      'skew(22.5deg, 22.5deg)',
    ],
  ]) {
    const half = interpolateTransforms(list(from), list(to), 0.5)!;
    const name = `${from} to ${to}`;
    assert.strictEqual(cssomTransform(half, 2), typed, name);
    assert.strictEqual(cssomTransform(half, 2, true), written, name);
  }
});

test('two transform lists between, out of the plane', () => {
  const ctx = { em: 16, rem: 16, vw: 0, vh: 0, scale: 1 } as never;
  const list = (v: string) => parseTransform(v, ctx)!;
  const close = (a: readonly number[], b: readonly number[]) =>
    a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  const fnOf = (f: object) => ('fn' in f ? f.fn : undefined);
  // a turn about one axis, by its angle: the Zen Garden's 219 straightens
  // its panel from rotateY(40deg)
  const [half] = interpolateTransforms(
    list('rotateY(40deg)'),
    list('rotateY(0)'),
    0.5,
  )!;
  assert.deepStrictEqual(fnOf(half), {
    kind: 'rotate3d',
    x: 0,
    y: 1,
    z: 0,
    angle: 20,
    along: 'y',
  });
  assert.ok('solid' in half && close(half.solid, rotate4(0, 1, 0, 20)));
  // a turn of none is about any axis: 219's sign turns back in the plane
  const sign = interpolateTransforms(
    list('rotate(-5deg) skew(-5deg) scale(0.8)'),
    list('rotateY(0) scale(1)'),
    0.5,
  )!;
  assert.deepStrictEqual(fnOf(sign[0]), { kind: 'rotate', angle: -2.5 });
  // and its header's scale meets a turn: not alike, and in the plane, so
  // one matrix of the plane from there
  const header = interpolateTransforms(
    list('scale(0.8)'),
    list('rotateY(0) scale(1)'),
    0.5,
  )!;
  assert.strictEqual(header.length, 1);
  assert.ok(
    'matrix' in header[0] && close(header[0].matrix, [0.9, 0, 0, 0.9, 0, 0]),
  );
  // two turns about axes of their own: the shorter way round, in space —
  // halfway from a quarter about one to a quarter about the other is a
  // turn about the axis between them
  const [both] = interpolateTransforms(
    list('rotateX(90deg)'),
    list('rotateY(90deg)'),
    0.5,
  )!;
  const angle = (2 * Math.acos(Math.sqrt(2 / 3)) * 180) / Math.PI;
  assert.ok('solid' in both && close(both.solid, rotate4(1, 1, 0, angle)));
  // a matrix in space taken apart and put together again at either end is
  // that end
  const a = multiply4(perspective4(400), rotate4(1, 2, 3, 50));
  const b = multiply4(translate4(10, 20, 30), rotate4(0, 1, 0, -20));
  assert.ok(close(interpolateMatrix4(a, b, 0), a));
  assert.ok(close(interpolateMatrix4(a, b, 1), b));
  // a perspective by how much it divides: halfway to none is twice as far
  const [far] = interpolateTransforms(
    list('perspective(100px)'),
    list('perspective(none)'),
    0.5,
  )!;
  assert.deepStrictEqual(fnOf(far), { kind: 'perspective', depth: 200 });
  // and a move toward the viewer by its depth
  assert.deepStrictEqual(
    interpolateTransforms(
      list('translateZ(0)'),
      list('translate3d(10px, 0, 100px)'),
      0.5,
    ),
    [{ by: [5, 0], z: 50 }],
  );
});

test("a gap's rule runs its width and its colour, a list of them value by value, and starts no transition from itself", async (t) => {
  // WPT's css-multicol column-rule-width-interpolation and -color-, and
  // css-gaps rule-width-interpolation-repeaters
  const doc = await running(
    t,
    '<!DOCTYPE html><style>' +
      '#c{color:rgb(70,170,70);transition:all 1s linear}' +
      '@keyframes wide{to{column-rule-width:20px}}' +
      '@keyframes red{to{column-rule-color:rgb(170,70,70)}}' +
      '@keyframes odd{from{column-rule-width:3px}' +
      'to{column-rule-width:20px}}' +
      '@keyframes many{from{row-rule-width:10px}' +
      'to{row-rule-width:20px,repeat(2,30px)}}' +
      '@keyframes auto{from{row-rule-width:1px,repeat(auto,10px)}' +
      'to{row-rule-width:3px,repeat(auto,20px,30px)}}' +
      '@keyframes parts{from{row-rule-width:1px,repeat(auto,10px)}' +
      'to{row-rule-width:repeat(auto,20px)}}' +
      'p{color:rgb(70,170,70);column-rule-width:10px;animation:1s linear}' +
      '#w{animation-name:wide}#r{animation-name:red}#m{animation-name:many}' +
      '#a{animation-name:auto}#p{animation-name:parts}' +
      '#o{animation-name:odd}</style>' +
      '<p id="w"><p id="r"><p id="m"><p id="a"><p id="p"><p id="o">' +
      '<div id="c"></div>',
  );
  const read = (id: string, name: string) =>
    doc.el.computedStyle(findById(doc.el.document, id)!)![name];
  await doc.at(520);
  const half = [
    read('w', 'column-rule-width'),
    read('r', 'column-rule-color'),
    read('m', 'row-rule-width'),
    read('a', 'row-rule-width'),
  ].map((v) => v.replace(/[\d.]+/g, (n) => String(Math.round(Number(n)))));
  assert.deepStrictEqual(half, [
    '15px',
    'rgb(121, 119, 70)',
    '15px, 20px, 20px',
    '2px, repeat(auto, 15px, 20px)',
  ]);
  assert.strictEqual(
    read('p', 'row-rule-width'),
    'repeat(auto, 20px)',
    'over at the middle, the parts of the lists not alike',
  );
  // whole pixels, as a border's width computes: 11.57px
  assert.strictEqual(read('o', 'column-rule-width'), '11px');
  // the same rule said again, and the colour it is drawn in alone
  const el = findById(doc.el.document, 'c')!;
  el.attribs.style = 'column-rule-width:medium;color:rgb(0,0,0)';
  doc.el.touchDocument([
    { type: 'attributes', target: el, attributeName: 'style', oldValue: null },
  ]);
  await act();
  await doc.at(536);
  assert.deepStrictEqual(
    doc.el
      .takeCssEvents()
      .filter((e) => e.type === 'transitionrun' && e.element === el)
      .map((e) => e.name),
    ['color'],
  );
});

test('an aspect-ratio runs by the logarithm of its ratio, a degenerate one goes over, and none adds', () => {
  // CSS Values 4, 5.9.1, "combination of <ratio>"
  const written = (width: number, height: number, auto = false) => ({
    auto,
    width,
    height,
  });
  const close = (value: unknown, width: number, auto = false) => {
    const r = value as { auto: boolean; width: number; height: number };
    assert.strictEqual(r.auto, auto);
    assert.strictEqual(r.height, 1);
    assert.ok(Math.abs(r.width - width) < 1e-9, `${r.width} for ${width}`);
  };
  const half = written(1, 2);
  const two = written(2, 1);
  close(interpolateField('aspectRatioWritten', half, two, -0.5), 0.25);
  close(interpolateField('aspectRatioWritten', half, two, 0), 0.5);
  close(interpolateField('aspectRatioWritten', half, two, 0.5), 1);
  close(interpolateField('aspectRatioWritten', half, two, 1.5), 4);
  close(
    interpolateField(
      'aspectRatioWritten',
      written(1, 2, true),
      written(2, 1, true),
      0.5,
    ),
    1,
    true,
  );
  // what layout reads runs the same way
  const ratio = interpolateField(
    'aspectRatio',
    { ratio: 0.5, auto: false },
    { ratio: 2, auto: false },
    -0.5,
  ) as { ratio: number; auto: boolean };
  assert.ok(Math.abs(ratio.ratio - 0.25) < 1e-9, `${ratio.ratio}`);
  // a number of 0 or none, `auto` on one side alone, or `auto` alone,
  // goes over at the half-way point
  for (const [a, b] of [
    [written(0, 1), written(1, 0)],
    [written(0, 1), two],
    [two, written(1, 0)],
    [written(1, 1, true), two],
    [null, two],
  ]) {
    assert.strictEqual(
      interpolateField('aspectRatioWritten', a, b, 0.25),
      undefined,
    );
  }
  // a ratio adds nothing to what is under it
  assert.deepStrictEqual(
    addField('aspectRatioWritten', two, written(1, 1), false),
    two,
  );
});

test('contain-intrinsic-size runs to no less than nothing', () => {
  // CSS Sizing 4, 5.1: WPT's contain-intrinsic-size-interpolation, which
  // #2451 had read the property once it computed, ran 0px to 10px at -0.3
  // to -3px, and 50px 60px to 20px 10px at 1.5 to -15px
  assert.strictEqual(interpolateField('containIntrinsicWidth', 0, 10, -0.3), 0);
  assert.strictEqual(
    interpolateField('containIntrinsicHeight', 60, 10, 1.5),
    0,
  );
  assert.strictEqual(interpolateField('containIntrinsicWidth', 50, 20, 1.5), 5);
});

test('flex-basis runs to no less than nothing, a percentage as much as a length', () => {
  // WPT's css-flexbox flex-basis-interpolation: 0px to 100px at -0.3 ran
  // to -30px, and 0% to 100% to -30%
  assert.strictEqual(interpolateField('flexBasis', 0, 100, -0.3), 0);
  assert.deepStrictEqual(
    interpolateField('flexBasis', { pct: 0 }, { pct: 100 }, -0.3),
    { pct: 0 },
  );
  assert.deepStrictEqual(
    interpolateField('width', { pct: 100 }, { pct: 0 }, 1.5),
    { pct: 0 },
  );
  // a percentage and a length together are a calc(), held where it is used
  assert.deepStrictEqual(
    interpolateField('flexBasis', { pct: 0, px: 10 }, { pct: 100 }, -0.3),
    { pct: -30, px: 13 },
  );
  assert.strictEqual(interpolateField('flexBasis', 0, 100, 0.25), 25);
});

test("overflow-clip-margin's length goes over at the half-way point, as its box does", () => {
  // WPT's css-overflow/overflow-no-interpolation, which passed while
  // getComputedStyle read the property as nothing: every engine has the
  // length step, and it ran from 0 to 123px through 36.9px
  assert.strictEqual(
    interpolateField('overflowClipMargin', 0, 123, 0.3),
    undefined,
  );
  assert.strictEqual(interpolateField('overflowClipMargin', 0, 123, 0), 0);
  assert.strictEqual(interpolateField('overflowClipMargin', 0, 123, 1), 123);
});

test('translate, rotate and scale between, out of the plane', () => {
  const close = (a: readonly number[], b: readonly number[]) =>
    a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  const turn = (value: string) => parseRotate(value)!;
  const between = (a: Turn | null, b: Turn | null, q: number) =>
    interpolateField('rotate', a, b, q) as Turn;
  // a move and a scale by their values, a depth with them, and `none` the
  // other's at nothing
  assert.deepStrictEqual(
    interpolateField('translate', [0, { pct: 50 }, 0], [10, 0, 100], 0.5),
    [5, { pct: 25 }, 50],
  );
  assert.deepStrictEqual(
    interpolateField('translate', null, [0, 0, 100], 0.25),
    [0, 0, 25],
  );
  assert.deepStrictEqual(
    interpolateField('scale', [2, 2, 1], [1, 1, 3], 0.5),
    [1.5, 1.5, 2],
  );
  assert.deepStrictEqual(
    interpolateField('scale', null, [1, 1, 3], 0.5),
    [1, 1, 2],
  );
  // about one axis by the angle: a whole turn in the plane, and in space
  // about axes of any length that point one way
  assert.deepStrictEqual(between(null, turn('360deg'), 0.25), {
    kind: 'rotate',
    angle: 90,
  });
  assert.deepStrictEqual(between(turn('y 40deg'), turn('0 2 0 80deg'), 0.5), {
    kind: 'rotate3d',
    x: 0,
    y: 1,
    z: 0,
    angle: 60,
  });
  // a turn of none is about the other's axis, `none` among them
  assert.deepStrictEqual(between(null, turn('x 90deg'), 0.5), {
    kind: 'rotate3d',
    x: 1,
    y: 0,
    z: 0,
    angle: 45,
  });
  assert.deepStrictEqual(between(turn('45deg'), turn('y 0deg'), 0.5), {
    kind: 'rotate',
    angle: 22.5,
  });
  // two about axes of their own as their matrices, taken apart and put
  // together again, which is a turn: halfway from a quarter about one to a
  // quarter about the other is a turn about the axis between them, as
  // rotateX() to rotateY() is
  const both = between(turn('x 90deg'), turn('y 90deg'), 0.5);
  const angle = (2 * Math.acos(Math.sqrt(2 / 3)) * 180) / Math.PI;
  assert.ok(
    both.kind === 'rotate3d' &&
      close(
        [both.x, both.y, both.z, both.angle],
        [Math.SQRT1_2, Math.SQRT1_2, 0, angle],
      ),
    JSON.stringify(both),
  );
  assert.ok(
    close(
      primitiveSolid(both),
      interpolateMatrix4(rotate4(1, 0, 0, 90), rotate4(0, 1, 0, 90), 0.5),
    ),
  );
  // and a turn in the plane to one out of it, where Chrome, Firefox and
  // WebKit all come to 36.1357deg about (0, 0.3235, 0.9462)
  const tilt = between(turn('45deg'), turn('y 45deg'), 0.25);
  assert.ok(
    close(
      primitiveSolid(tilt),
      interpolateMatrix4(rotate4(0, 0, 1, 45), rotate4(0, 1, 0, 45), 0.25),
    ),
    JSON.stringify(tilt),
  );
  assert.ok(
    tilt.kind === 'rotate3d' &&
      [tilt.x, tilt.y, tilt.z, tilt.angle].every(
        (v, i) => Math.abs(v - [0, 0.323459, 0.946242, 36.135673][i]) < 1e-6,
      ),
    JSON.stringify(tilt),
  );
  // a turn past a half is the matrix's, the shorter one the other way, as
  // Chrome and WebKit have it; Firefox slerps the turn as written, and is
  // half a turn about (1, 1, 0) here
  const past = between(turn('x 270deg'), turn('y 90deg'), 0.5);
  assert.ok(
    past.kind === 'rotate3d' &&
      close(
        [past.x, past.y, past.z, past.angle],
        [-Math.SQRT1_2, Math.SQRT1_2, 0, angle],
      ),
    JSON.stringify(past),
  );
});

test('a turn past either end of an interpolation keeps the quaternion it slerped to', () => {
  // WPT's rotate-interpolation at 2: Chrome, Firefox and WebKit all read
  // the turn about (-0.52, 0.29, 0.81) by 208.96deg, the quaternion the
  // slerp comes to, where its matrix taken apart again is the same turn
  // about the axis the other way by 151.04deg
  const past = interpolateField(
    'rotate',
    parseRotate('1 1 0 90deg'),
    parseRotate('0 1 1 135deg'),
    2,
  ) as Turn;
  assert.ok(
    past.kind === 'rotate3d' &&
      Math.abs(past.x + 0.52) < 0.01 &&
      Math.abs(past.y - 0.29) < 0.01 &&
      Math.abs(past.z - 0.81) < 0.01 &&
      Math.abs(past.angle - 208.96) < 0.01,
    JSON.stringify(past),
  );
});

test('rotate adds about the axis two turns share, or the one that turns, and otherwise one turn after the other', () => {
  // WPT's rotate-composition: Chromium adds the angles about a common axis
  // and multiplies the quaternions about two of their own
  const add = (u: string, v: string) =>
    addField('rotate', parseRotate(u), parseRotate(v), false) as Turn | null;
  const read = (t: Turn | null) =>
    !t
      ? 'none'
      : t.kind === 'rotate'
        ? `z ${+t.angle.toFixed(2)}`
        : [t.x, t.y, t.z, t.angle].map((n) => +n.toFixed(2) + 0).join(' ');
  // a turn of none about x is none about any axis
  assert.strictEqual(read(add('1 0 0 0deg', '1 1 0 90deg')), '0.71 0.71 0 90');
  assert.strictEqual(read(add('1 2 3 90deg', 'none')), '0.27 0.53 0.8 90');
  // the angles added as they come to, past a whole turn
  assert.strictEqual(
    read(add('1 2 3 270deg', '2 4 6 90deg')),
    '0.27 0.53 0.8 360',
  );
  assert.strictEqual(read(add('none', 'none')), 'none');
  // a quarter turn about x and one about y are a third of a turn about
  // the diagonal, as rotateX(90deg) rotateY(90deg) is
  assert.strictEqual(read(add('x 90deg', 'y 90deg')), '0.58 0.58 0.58 120');
});

test('perspective is no shorter than nothing, as an easing that overshoots takes one', () => {
  // WPT's perspective-interpolation, at -20 and -0.3
  assert.strictEqual(interpolateField('perspective', 50, 100, -20), 0);
  assert.strictEqual(interpolateField('perspective', 0, 10, -0.3), 0);
  assert.strictEqual(interpolateField('perspective', 0, 10, 0.5), 5);
});

test('a transform, a move, a turn, a scale and the offsets are interpolated at either end too', () => {
  // WPT's transform-interpolation-001 and its kin: `none` run to a list is
  // the list's functions at nothing, at its start as well, which reads
  // matrix(1, 0, 0, 1, 0, 0) and no `none`
  const ctx = { em: 16, rem: 16, vw: 0, vh: 0, scale: 1 } as never;
  const list = (v: string) => parseTransform(v, ctx)!;
  assert.deepStrictEqual(
    interpolateField('transform', null, list('rotate(90deg)'), 0),
    list('rotate(0deg)'),
  );
  assert.deepStrictEqual(
    interpolateField('transform', list('scale(2)'), null, 1),
    list('scale(1)'),
  );
  // a length beside a percentage is the sum of both at either end
  // (translate-interpolation)
  assert.deepStrictEqual(
    interpolateField('translate', [480, 400, 320], [{ pct: 240 }, 160, 0], 0),
    [{ pct: 0, px: 480 }, 400, 320],
  );
  assert.deepStrictEqual(
    interpolateField('translate', null, [8, { pct: 80 }, 800], 0),
    [0, { pct: 0 }, 0],
  );
  assert.deepStrictEqual(
    interpolateField('scale', null, [4, 3, 2], 0),
    [1, 1, 1],
  );
  // a turn about an axis of its own has an axis of length one
  // (rotate-interpolation)
  assert.deepStrictEqual(
    interpolateField('rotate', null, parseRotate('0 1 0 10deg'), 0),
    { kind: 'rotate3d', x: 0, y: 1, z: 0, angle: 0 },
  );
  const tilted = interpolateField(
    'rotate',
    parseRotate('1 1 0 90deg'),
    parseRotate('0 1 1 135deg'),
    0,
  ) as Turn;
  assert.ok(
    tilted.kind === 'rotate3d' &&
      Math.abs(tilted.x - Math.SQRT1_2) < 1e-6 &&
      Math.abs(tilted.y - Math.SQRT1_2) < 1e-6 &&
      Math.abs(tilted.z) < 1e-6 &&
      Math.abs(tilted.angle - 90) < 1e-6,
    JSON.stringify(tilted),
  );
  // and so is a distance beside a percentage (offset-distance-interpolation)
  assert.deepStrictEqual(
    interpolateField(
      'passive',
      { 'offset-distance': '10px' },
      { 'offset-distance': '100%' },
      0,
    ),
    { 'offset-distance': 'calc(0% + 10px)' },
  );
  // where the two are alike, the end is the end
  const same = list('rotate(10deg)');
  assert.strictEqual(interpolateField('transform', same, same, 0), same);
});

test('font-style runs between normal and an oblique as an angle, and italic goes over at the half', () => {
  // CSS Fonts 4, 2.4: `normal` is an oblique of nought, an oblique that
  // says no angle is 14deg, and an angle stops at ninety degrees
  assert.strictEqual(
    interpolateField('fontStyle', 'normal', 'oblique', 0.3),
    'oblique',
  );
  assert.strictEqual(
    interpolateField('fontStyle', 'oblique', 'normal', 1.5),
    'oblique',
  );
  assert.strictEqual(
    interpolateField('fontStyle', 'normal', 'italic', 0.3),
    undefined,
  );
  assert.strictEqual(interpolateField('fontStyleAngle', 0, 10, 0.3), 3);
  assert.strictEqual(interpolateField('fontStyleAngle', 20, 0, 1.5), -10);
  assert.strictEqual(interpolateField('fontStyleAngle', null, 0, 0.5), 7);
  assert.strictEqual(interpolateField('fontStyleAngle', -90, 90, -2), -90);
  assert.strictEqual(interpolateField('fontStyleAngle', -90, 90, 1.5), 90);
});

test('fields between: lengths, integers, a visibility, what cannot be', () => {
  assert.deepStrictEqual(interpolateField('top', -500, { pct: 50 }, 0.5), {
    pct: 25,
    px: -250,
  });
  assert.strictEqual(interpolateField('zIndex', 1, 4, 0.5), 3);
  assert.strictEqual(interpolateField('width', 10, 20, -2), 0);
  assert.strictEqual(interpolateField('opacity', 0, 1, 1.5), 1);
  assert.strictEqual(interpolateField('top', 'auto', 10, 0.5), undefined);
  assert.strictEqual(
    interpolateField('visibility', 'hidden', 'visible', 0),
    'hidden',
  );
  assert.strictEqual(
    interpolateField('visibility', 'hidden', 'visible', 0.01),
    'visible',
  );
  assert.strictEqual(
    interpolateField('display', 'block', 'flex', 0.5),
    undefined,
  );
});

test('a visibility of collapse runs to visible as hidden does, and to hidden not at all', () => {
  const at = (q: number) =>
    interpolateField('visibility', 'collapse', 'visible', q);
  assert.strictEqual(at(-1), 'collapse', 'the nearer end, before it');
  assert.strictEqual(at(0), 'collapse', 'and at it');
  assert.strictEqual(at(0.1), 'visible', 'visible all the way between');
  assert.strictEqual(
    interpolateField('visibility', 'visible', 'collapse', 1),
    'collapse',
    'and at the other end',
  );
  assert.strictEqual(
    interpolateField('visibility', 'collapse', 'hidden', 0.5),
    undefined,
    'neither end visible: no interpolation',
  );
});

/** A number to the precision a test says it in. */
const round = (n: number) => Math.round(n * 1e9) / 1e9;

/** What a list of matrices comes to. */
function product(list: readonly { matrix?: readonly number[] }[]): number[] {
  let m = [1, 0, 0, 1, 0, 0];
  for (const fn of list) {
    const [a, b, c, d, e, f] = fn.matrix!;
    m = [
      m[0] * a + m[2] * b,
      m[1] * a + m[3] * b,
      m[0] * c + m[2] * d,
      m[1] * c + m[3] * d,
      m[0] * e + m[2] * f + m[4],
      m[1] * e + m[3] * f + m[5],
    ];
  }
  return m;
}

/** The element with `id` in the document. */
function findElement(
  el: HtmlViewNode,
  id: string,
): { attribs: Record<string, string> } {
  const stack: unknown[] = [el.document];
  while (stack.length) {
    const at = stack.pop() as {
      attribs?: Record<string, string>;
      children?: unknown[];
    };
    if (at.attribs?.id === id) return at as { attribs: Record<string, string> };
    for (const child of at.children ?? []) stack.push(child);
  }
  throw new Error(`no #${id}`);
}

test('animation-trigger, timeline-trigger and trigger-scope are read', async () => {
  const { node } = await render(
    '<style>' +
      '#a{animation:a 1s,b 1s;animation-trigger:--t play-forwards play-backwards,none}' +
      // one trigger an animation (csswg-drafts#12399): two are none
      '#b{animation-trigger:--t play --u pause}' +
      // `animation` sets it back to none
      '#c{animation-trigger:--t play;animation:a 1s}' +
      // a value that is none leaves it as it was
      '#d{animation-trigger:--t play;animation-trigger:--t jump}' +
      '#e{timeline-trigger:--t view() contain / cover, view(x 10px 20%) --u}' +
      '#f{timeline-trigger:--t scroll(root x) 10% 50%;trigger-scope:--t}' +
      '#h{timeline-trigger:view(), --u view(x) / cover}' +
      '#i{timeline-trigger:--t view() / cover 10% auto}' +
      '#g{timeline-trigger-name:--t;timeline-trigger-source:view(inline);' +
      'timeline-trigger-activation-range:entry 100% exit 0%;' +
      'timeline-trigger-active-range-end:cover 90%;trigger-scope:all}' +
      '</style>' +
      '<p id="a">a</p><p id="b">b</p><p id="c">c</p><p id="d">d</p>' +
      '<p id="e">e</p><p id="f">f</p><p id="g">g</p>' +
      '<p id="h">h</p><p id="i">i</p><p id="k">k</p>' +
      '<p id="j" style="timeline-trigger-name:none;timeline-trigger-source:view()">j</p>',
  );
  const style = (id: string) => styleOf(node, id);
  assert.deepStrictEqual(style('a').animations.triggers, [
    [{ name: '--t', actions: ['play-forwards', 'play-backwards'] }],
    null,
  ]);
  assert.deepStrictEqual(style('b').animations.triggers, [null]);
  assert.deepStrictEqual(style('c').animations.triggers, [null]);
  assert.deepStrictEqual(style('d').animations.triggers, [
    [{ name: '--t', actions: ['play'] }],
  ]);
  const e = timelineTriggersOf(style('e').timelineTriggers);
  assert.deepStrictEqual(
    e.map((t) => [t.name, t.source.kind]),
    [
      ['--t', 'view'],
      ['--u', 'view'],
    ],
  );
  assert.deepStrictEqual(e[0].activation, [
    { name: 'contain', offset: { pct: 0 } },
    { name: 'contain', offset: { pct: 100 } },
  ]);
  assert.deepStrictEqual(e[0].active, [
    { name: 'cover', offset: { pct: 0 } },
    { name: 'cover', offset: { pct: 100 } },
  ]);
  // with no active range, the activation range
  assert.deepStrictEqual(e[1].active, e[1].activation);
  assert.deepStrictEqual(e[1].source, {
    kind: 'view',
    axis: 'x',
    inset: [10, { pct: 20 }],
  });
  // and written back: a trigger with no name without one, an end of `auto`
  // kept (WPT's timeline-trigger-shorthand of December 2026)
  const back = (id: string) =>
    cssomStyle(style(id), 1, null)['timeline-trigger'];
  assert.strictEqual(back('h'), 'view(), --u view(x) / cover');
  assert.strictEqual(back('j'), 'view()');
  assert.strictEqual(back('k'), 'none');
  assert.strictEqual(back('i'), '--t view() / cover 10% auto');
  const [f] = timelineTriggersOf(style('f').timelineTriggers);
  assert.deepStrictEqual(f.source, {
    kind: 'scroll',
    axis: 'x',
    scroller: 'root',
  });
  assert.deepStrictEqual(f.activation, [
    { name: null, offset: { pct: 10 } },
    { name: null, offset: { pct: 50 } },
  ]);
  assert.deepStrictEqual(style('f').triggerScope, ['--t']);
  const [g] = timelineTriggersOf(style('g').timelineTriggers);
  assert.deepStrictEqual(g.source, {
    kind: 'view',
    axis: 'inline',
    inset: [0, 0],
  });
  assert.deepStrictEqual(g.activation, [
    { name: 'entry', offset: { pct: 100 } },
    { name: 'exit', offset: { pct: 0 } },
  ]);
  assert.deepStrictEqual(g.active, [
    { name: 'entry', offset: { pct: 100 } },
    { name: 'cover', offset: { pct: 90 } },
  ]);
  assert.strictEqual(style('g').triggerScope, 'all');
});

test("a view timeline's ranges are where its subject crosses the scrollport", () => {
  // a subject from 150 to 190 below a scrollport 100 tall, scrolled to 0
  const place = { start: 150, end: 190, portStart: 0, portEnd: 100 };
  const at = (name: RangeName | null, pct: number) =>
    viewEdgeAt({ name, offset: { pct } }, place);
  assert.deepStrictEqual([at('cover', 0), at('cover', 100)], [50, 190]);
  assert.deepStrictEqual([at('contain', 0), at('contain', 100)], [90, 150]);
  assert.deepStrictEqual([at('entry', 0), at('entry', 100)], [50, 90]);
  assert.deepStrictEqual([at('exit', 0), at('exit', 100)], [150, 190]);
  assert.deepStrictEqual(
    [at('entry-crossing', 0), at('entry-crossing', 100)],
    [50, 90],
  );
  assert.deepStrictEqual(
    [at('exit-crossing', 0), at('exit-crossing', 100)],
    [150, 190],
  );
  // `normal` and a length alone are into `cover`
  assert.strictEqual(viewEdgeAt({ name: null, offset: 10 }, place), 60);
  // a subject taller than the scrollport is contained while it covers it
  const tall = { start: 150, end: 400, portStart: 0, portEnd: 100 };
  assert.strictEqual(viewEdgeAt({ name: 'contain', offset: 0 }, tall), 150);
  assert.strictEqual(
    viewEdgeAt({ name: 'contain', offset: { pct: 100 } }, tall),
    300,
  );
  // active from the activation range, and on until the active range ends
  assert.strictEqual(triggerActive(false, 0, [-10, 10], [-50, 50]), true);
  assert.strictEqual(triggerActive(false, 20, [-10, 10], [-50, 50]), false);
  assert.strictEqual(triggerActive(true, 20, [-10, 10], [-50, 50]), true);
  assert.strictEqual(triggerActive(true, 60, [-10, 10], [-50, 50]), false);
});

/**
 * A document of `body` in a list 100px tall that scrolls, run on a held
 * clock (`running`), with `fade`: an opacity from 0 to 1. A trigger acts
 * at the time the clock has come to, which moves only while a frame is
 * asked for, so its frames are counted from there (`frames`).
 */
async function triggering(t: TestContext, css: string, body: string) {
  const doc = await running(
    t,
    '<style>body{margin:0}' +
      '@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      `#list{height:100px;overflow:auto}${css}</style>` +
      `<div id="list">${body}</div>`,
  );
  return {
    opacity: (id: string) => doc.style(id).opacity,
    pending: () => doc.clock.pending,
    async scroll(y: number) {
      doc.el.scrollElementTo(findById(doc.el.document, 'list')!, { y });
      await act();
    },
    /** `n` frames of 16ms, or as many as are asked for. */
    async frames(n: number) {
      for (let i = 0; i < n; i += 1) if (!(await doc.clock.frame())) break;
      await act();
    },
  };
}

/** A card 40px tall, 300px down the list and with 300px under it. */
const TRIGGER_CARD =
  '<div style="height:300px"></div><div id="card" style="height:40px"></div>' +
  '<div style="height:300px"></div>';

test('an animation on a scroll() timeline is where its scroller is scrolled, and one on a view() timeline where its subject crosses the scrollport', async (t) => {
  const doc = await triggering(
    t,
    '#bar{animation:fade linear;animation-timeline:scroll()}' +
      '#card{animation:fade linear;animation-timeline:view()}' +
      '#named{animation:fade linear;animation-timeline:--list}' +
      '#list{scroll-timeline:--list}' +
      '#none{animation:fade linear both;animation-timeline:none}',
    '<div id="bar" style="height:10px"></div>' +
      '<div style="height:290px"></div><div id="card" style="height:40px"></div>' +
      '<div id="named" style="height:10px"></div><div id="none"></div>' +
      '<div style="height:250px"></div>',
  );
  // the list scrolls 500: at 0, once it is laid out, the bar is at its
  // start and the card, 300 down, has yet to come into view (its cover
  // range is 200 to 340)
  await doc.frames(2);
  assert.strictEqual(doc.opacity('bar'), 0);
  assert.strictEqual(doc.opacity('card'), 1, 'before its range: no effect');
  assert.strictEqual(doc.opacity('none'), 1, 'no timeline, no effect');
  await doc.scroll(250);
  await doc.frames(2);
  assert.strictEqual(doc.opacity('bar'), 0.5);
  assert.strictEqual(doc.opacity('named'), 0.5, 'its scroller named');
  // 250 is 50 into the card's 140 of cover
  assert.ok(
    Math.abs(doc.opacity('card') - 50 / 140) < 1e-6,
    `card ${doc.opacity('card')}`,
  );
  // at the end of its scroll, the end of the active phase is in it
  await doc.scroll(500);
  await doc.frames(2);
  assert.strictEqual(doc.opacity('bar'), 1);
  assert.strictEqual(doc.pending(), false, 'and no frame is asked for');
});

test('a read of an element whose scroll-driven animation no frame sampled out of the viewport styles and lays it out where its timeline is', async (t) => {
  // the target hangs below the 200px pane, so a frame passes it over; a
  // page's read is still where the scroll has it, as in a browser, size
  // and all (WPT's scroll-timeline-axis-writing-mode, -nearest-with-
  // absolute-positioned-element)
  const doc = await running(
    t,
    '<style>body{margin:0}' +
      '@keyframes grow { from { width: 100px } to { width: 200px } }' +
      '#sc{width:100px;height:100px;overflow:hidden;scroll-timeline:--t inline}' +
      '#sc>div{width:200px;height:200px}' +
      '#far{position:absolute;top:600px;width:0;height:10px;' +
      'animation:grow 10s linear;animation-timeline:--t}' +
      '</style><div id="sc"><div></div></div><div id="far"></div>' +
      '<div style="height:900px"></div>',
    400,
    inPane,
  );
  const width = () =>
    doc.el.computedStyle(findById(doc.el.document, 'far')!)!.width;
  await doc.at(32);
  doc.el.scrollElementTo(findById(doc.el.document, 'sc')!, { x: 25 });
  await doc.at(80);
  assert.strictEqual(width(), '125px');
  doc.el.scrollElementTo(findById(doc.el.document, 'sc')!, { x: 75 });
  await doc.at(128);
  assert.strictEqual(width(), '175px');
});

test('a scroll() timeline of a vertical-rl document counts from its scroll origin at the right, where its boxes are in the frame the root turns', async (t) => {
  // WPT's scroll-timeline-default-writing-mode-rl: the box was taken for
  // one out of the viewport by its ink, which is in the frame's axes, and
  // no frame moved it
  const doc = await running(
    t,
    '<!DOCTYPE html><style>html{writing-mode:vertical-rl;min-block-size:100%;' +
      'padding-block-end:100px} *{margin-block:0}' +
      '@keyframes slide { to { transform: translateX(-200px) } }' +
      '#box{width:100px;height:100px;animation:slide 1s linear;' +
      'animation-timeline:scroll()}</style><div id="box"></div>',
    400,
    async (source, width) => {
      const { result } = await renderScrolled(source, 200, width);
      return { node: screen.getByTestName('doc') as DrawnNode, result };
    },
  );
  await act();
  await act();
  await doc.at(32);
  const box = findById(doc.el.document, 'box')!;
  const left = () => doc.el.elementRect(box)!.x;
  const before = left();
  const pane = paneOf(doc.node) as unknown as {
    scrollTo(to: { x: number }): void;
  };
  // half way: 50 of the 100 that spill past the left
  await act(() => pane.scrollTo({ x: doc.el.scrollOriginX() - 50 }));
  await doc.at(96);
  console.log(
    before,
    left(),
    doc.el.scrollOriginX(),
    JSON.stringify(doc.style('box').transform),
    (pane as any).scrollX,
  );
  assert.strictEqual(left() - before, -100, 'half way, slid 100');
});

test("a scroll() and a view() timeline take block and inline from their scroller's writing mode, and count from its scroll origin at the right of an rtl or a vertical-rl one", async (t) => {
  const doc = await running(
    t,
    '<style>body{margin:0}' +
      '@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      '.sc{width:100px;height:100px;overflow:auto}' +
      '.sc>.wide{width:600px;height:10px}' +
      '#rtl{direction:rtl} #vrl{writing-mode:vertical-rl}' +
      '.bar{width:10px;height:10px;animation:fade linear}' +
      '#ri{animation-timeline:scroll(inline)} #vb{animation-timeline:scroll(block)}' +
      '#vi{animation-timeline:scroll(inline)}' +
      '#card{width:50px;height:10px;animation:fade linear;animation-timeline:view(inline)}' +
      '</style>' +
      '<div class="sc" id="rtl"><div class="wide" style="display:flex">' +
      '<div style="width:300px;flex:none"></div><div id="card"></div></div>' +
      '<div class="bar" id="ri"></div></div>' +
      '<div class="sc" id="vrl"><div class="wide"></div>' +
      '<div class="bar" id="vb"></div><div class="bar" id="vi"></div></div>',
  );
  const opacity = (id: string) => Number(doc.style(id).opacity);
  const scroll = async (id: string, to: { x?: number; y?: number }) => {
    doc.el.scrollElementTo(findById(doc.el.document, id)!, to);
    await act();
    for (let i = 0; i < 2; i += 1) await doc.clock.frame();
    await act();
  };
  for (let i = 0; i < 2; i += 1) await doc.clock.frame();
  await act();
  // the rtl one scrolls 500 across, from its origin at the right, which is
  // where each is before anything scrolls it
  assert.strictEqual(opacity('ri'), 0, 'rtl inline, at its origin');
  assert.strictEqual(opacity('vb'), 0, 'vertical-rl block, at its origin');
  // the card, 300 from the right and 50 wide in a scrollport 100 wide, is
  // covered from 200 to 350 of the scroll from the right
  assert.strictEqual(opacity('card'), 1, 'before its range: no effect');
  await scroll('rtl', { x: -250 });
  assert.strictEqual(opacity('ri'), 0.5, 'rtl inline, half way');
  assert.ok(
    Math.abs(opacity('card') - 50 / 150) < 1e-6,
    `card ${opacity('card')}`,
  );
  // the vertical-rl one 520, the two bars beside what is wide
  await scroll('vrl', { x: -130 });
  assert.strictEqual(opacity('vb'), 0.25, 'vertical-rl block, across');
  // the inline axis of a vertical-rl scroller is down it, where nothing
  // overflows: an inactive timeline, which has no effect
  assert.strictEqual(opacity('vi'), 1, 'vertical-rl inline scrolls nothing');
});

test('an anonymous scroll() looks past a scroll container that clips its axis, resolved against the nearest one, and overflow-block and overflow-inline are its axes', async (t) => {
  const doc = await running(
    t,
    '<style>body{margin:0}' +
      '@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      '#outer{width:100px;height:100px;overflow:auto}' +
      '#inner{width:100px;height:300px;overflow-inline:scroll;overflow-block:clip}' +
      '.bar{width:10px;height:10px;animation:fade linear}' +
      '#block{animation-timeline:scroll(nearest block)}' +
      '#inline{animation-timeline:scroll(nearest inline)}' +
      '</style>' +
      '<div id="outer"><div id="inner"><div style="width:300px;height:1px"></div>' +
      '<div class="bar" id="block"></div><div class="bar" id="inline"></div>' +
      '</div></div>',
  );
  const opacity = (id: string) => Number(doc.style(id).opacity);
  const scroll = async (id: string, to: { x?: number; y?: number }) => {
    doc.el.scrollElementTo(findById(doc.el.document, id)!, to);
    await act();
    for (let i = 0; i < 2; i += 1) await doc.clock.frame();
    await act();
  };
  assert.strictEqual(doc.style('inner').overflowX, 'scroll');
  // the inner one scrolls across and clips down, which it is written to:
  // the block timeline passes it for the outer, which scrolls 200 down
  await scroll('outer', { y: 100 });
  assert.strictEqual(opacity('block'), 0.5, 'down the outer');
  // and the inline one is the inner's, 200 across
  await scroll('inner', { x: 50 });
  assert.strictEqual(opacity('inline'), 0.25, 'across the inner');
  assert.strictEqual(opacity('block'), 0.5, 'the inner moves no block');
});

test('a view() timeline places its subject where layout put it, with no transform on it or between it and its scroller', async (t) => {
  const doc = await running(
    t,
    '<style>body{margin:0}' +
      '@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      '@keyframes drop { from { opacity: 0; translate: 0 0 } to { opacity: 1; translate: 0 300px } }' +
      '#list{height:100px;overflow:auto}' +
      '#moved{translate:0 50px}' +
      '.card{height:40px}' +
      '#a{animation:fade linear;animation-timeline:view()}' +
      '#b{animation:drop linear;animation-timeline:view()}' +
      '</style><div id="list"><div style="height:300px"></div>' +
      '<div id="moved"><div class="card" id="a"></div></div>' +
      '<div class="card" id="b"></div><div style="height:300px"></div></div>',
  );
  const opacity = (id: string) => Number(doc.style(id).opacity);
  for (let i = 0; i < 2; i += 1) await doc.clock.frame();
  await act();
  // the card at 300 is covered from 200 to 340, whatever its parent's
  // translate draws it at; the one under it, at 340, from 240 to 380,
  // however far its own animation moves it
  doc.el.scrollElementTo(findById(doc.el.document, 'list')!, { y: 270 });
  await act();
  for (let i = 0; i < 3; i += 1) await doc.clock.frame();
  await act();
  assert.ok(Math.abs(opacity('a') - 70 / 140) < 1e-6, `a ${opacity('a')}`);
  assert.ok(Math.abs(opacity('b') - 30 / 140) < 1e-6, `b ${opacity('b')}`);
});

test("a view timeline's ranges follow its subject as a sticky box around it holds it and lets it go", async (t) => {
  // WPT's view-timeline-sticky-offscreen-1: a box `top: 400px` with 200px
  // of its containing block below it, the subject 100 tall 50 into it, in a
  // scrollport 500 tall; at rest the subject is 750 down. Its cover range is
  // from 250 to 1050, and it is held as it enters, so it is contained only
  // once the box has run out of room, from 550 to 950
  const doc = await running(
    t,
    '<style>body{margin:0}' +
      '@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      '#sc{height:500px;overflow:auto} .sp{height:550px}' +
      '#st{position:sticky;top:400px;height:200px}' +
      '#t{position:relative;top:50px;height:100px;animation:fade linear;' +
      'animation-timeline:view();animation-range:contain}' +
      '#c{height:100px;animation:fade linear;animation-timeline:view()}' +
      '</style><div id="sc"><div class="sp"></div><div class="sp">' +
      '<div style="height:150px"></div><div id="st"><div id="t"></div></div>' +
      '</div><div class="sp"></div></div>',
    400,
  );
  const opacity = (id: string) => Number(doc.style(id).opacity);
  const scroll = async (y: number) => {
    doc.el.scrollElementTo(findById(doc.el.document, 'sc')!, { y });
    await act();
    for (let i = 0; i < 3; i += 1) await doc.clock.frame();
    await act();
  };
  await scroll(500);
  assert.strictEqual(opacity('t'), 1, 'held as it enters: not contained yet');
  await scroll(650);
  assert.ok(Math.abs(opacity('t') - 0.25) < 1e-6, `t ${opacity('t')}`);
  await scroll(850);
  assert.ok(Math.abs(opacity('t') - 0.75) < 1e-6, `t ${opacity('t')}`);
  // and the crossings themselves: held at the top, its end reaches the
  // far edge first at 550, and its start leaves the near one at last at 1050
  const place = {
    start: 750,
    end: 850,
    portStart: 0,
    portEnd: 500,
    stickies: [{ start: 700, low: 400, high: null, min: -150, max: 200 }],
  };
  const edge = (name: RangeName, pct: number) =>
    Math.round(viewEdgeAt({ name, offset: { pct } }, place) * 1e6) / 1e6;
  assert.deepStrictEqual(
    [
      edge('cover', 0),
      edge('cover', 100),
      edge('contain', 0),
      edge('contain', 100),
    ],
    [250, 1050, 550, 950],
  );
});

test('a view() on an inline box is where its fragments are, and a sticky inline box around a block moves its timeline as a sticky block does', async (t) => {
  const doc = await running(
    t,
    '<style>body{margin:0}' +
      '@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      '.sc{overflow-y:scroll;height:100px;width:200px} .sp{height:300px}' +
      '.w{position:sticky;top:40px}' +
      '.su{height:50px;animation:fade linear both;animation-timeline:view()}' +
      '#word{animation:fade linear both;animation-timeline:view()}' +
      '</style>' +
      '<div class="sc" id="a"><div class="sp"></div><div class="w">' +
      '<div class="su" id="sa"></div></div><div class="sp"></div></div>' +
      '<div class="sc" id="b"><div class="sp"></div><span class="w">' +
      '<div class="su" id="sb"></div></span><div class="sp"></div></div>' +
      '<div class="sc" id="c"><div class="sp"></div>' +
      '<p style="margin:0;line-height:20px">a <span id="word">word</span></p>' +
      '<div class="sp"></div></div>',
  );
  const opacity = (id: string) => Number(doc.style(id).opacity);
  const scroll = async (y: number) => {
    for (const id of ['a', 'b', 'c']) {
      doc.el.scrollElementTo(findById(doc.el.document, id)!, { y });
    }
    await act();
    for (let i = 0; i < 3; i += 1) await doc.clock.frame();
    await act();
  };
  // the word, on a line 20 tall at 300, is covered from about 200 to 320:
  // its fragment is its font's content area, which is about the line's
  await scroll(260);
  assert.ok(Math.abs(opacity('word') - 0.5) < 0.02, `word ${opacity('word')}`);
  await scroll(280);
  const [a0, b0] = [opacity('sa'), opacity('sb')];
  await scroll(320);
  const [a1, b1] = [opacity('sa'), opacity('sb')];
  // held at the top, each moves along its timeline as far for the same
  // scroll; it had stood still for the inline one, whose box is beside
  // the block's and around none of it
  assert.ok(b1 - b0 > 0.05, `inline: ${b0} to ${b1}`);
  assert.ok(Math.abs(b1 - b0 - (a1 - a0)) < 1e-4, `${a1 - a0} ${b1 - b0}`);
});

test("an anonymous scroll() of a box positioned against something outside a scroll container is no timeline of that container's", async (t) => {
  const doc = await running(
    t,
    '<style>body{margin:0}' +
      '@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      '#sc{width:100px;height:50px;overflow-x:scroll;display:flex}' +
      '#sc>.e{flex:none;width:100px;height:10px}' +
      '.bar{width:10px;height:10px;animation:fade linear;animation-timeline:scroll(inline nearest)}' +
      '#apart{position:absolute;left:0;top:0}' +
      '</style><div id="sc"><div class="bar" id="apart"></div><div class="bar" id="in"></div>' +
      '<div class="e"></div><div class="e"></div><div class="e"></div></div>',
  );
  doc.el.scrollElementTo(findById(doc.el.document, 'sc')!, { x: 100 });
  await act();
  for (let i = 0; i < 3; i += 1) await doc.clock.frame();
  await act();
  // the one in the flow is scrolled by the flex box, half way across; the
  // absolute one is positioned against the root, which the flex box is
  // inside, and its nearest scroller is the pane, which scrolls nothing
  // across: no timeline, and no effect
  assert.strictEqual(Number(doc.style('in').opacity), 0.5);
  assert.strictEqual(Number(doc.style('apart').opacity), 1);
});

test("a ::before's own scroll() and view() are from its box, and a view timeline has a place in a scroller that scrolls nothing its way", async (t) => {
  const doc = await running(
    t,
    '<style>body{margin:0}' +
      '@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      '@keyframes dim { from { opacity: 1 } to { opacity: 0 } }' +
      '.sc{width:100px;height:100px;overflow:auto}' +
      '.in{width:100px;height:300px}' +
      // its own scroll(nearest): the scroller it is generated in, at 0
      '#a::before{content:"";display:block;height:10px;animation:fade linear;' +
      'animation-timeline:scroll(nearest)}' +
      // a view() across, where nothing scrolls across: still a place
      '#b::before{content:"";display:block;height:10px;animation:dim linear;' +
      'animation-timeline:view(inline)}' +
      '</style>' +
      '<div class="sc" id="a"><div class="in"></div></div>' +
      '<div class="sc" id="b"><div class="in"></div></div>',
  );
  for (let i = 0; i < 3; i += 1) await doc.clock.frame();
  await act();
  const before = (id: string) =>
    Number(
      (
        boxOf(doc.el, id).children.find(
          (box) => (box as LaidBox & { pseudo?: string }).pseudo === 'before',
        ) as unknown as { style: ComputedStyle }
      ).style.opacity,
    );
  assert.strictEqual(before('a'), 0, 'its scroller, at its start');
  // the subject is as wide as the scrollport, which scrolls nothing
  // across: half way through its cover range, where it was inactive
  assert.strictEqual(before('b'), 0.5, 'a view across');
});

test('a keyframe at a timeline offset is placed in the range on a view timeline, outside it where it falls outside, and nowhere on the clock', async (t) => {
  const doc = await triggering(
    t,
    '@keyframes span{cover 0%{opacity:0} cover 100%{opacity:1}}' +
      '#card{animation:span linear both;animation-timeline:view();' +
      'animation-range:contain}' +
      '#clock{animation:span 1s linear both}',
    TRIGGER_CARD + '<div id="clock" style="height:10px"></div>',
  );
  const sheet = parseStylesheet(
    '@keyframes k { entry 10%, 50% { opacity: 0 } exit -20% { opacity: 1 } }',
  );
  const rule = sheet.keyframes![0];
  assert.deepStrictEqual(
    rule.frames.map((f) => [f.offsets, f.ranges]),
    [
      [[0.5], [{ name: 'entry', pct: 10 }]],
      [[], [{ name: 'exit', pct: -20 }]],
    ],
  );
  // the card, 40 tall at 300 in a 100 tall scrollport, is covered from 200
  // to 340 and contained from 240 to 300: cover 0% is at -2/3 of the
  // range and cover 100% at 5/3, so at the range's start the opacity is
  // 2/7 of the way
  await doc.scroll(240);
  await doc.frames(2);
  assert.ok(
    Math.abs(doc.opacity('card') - 2 / 7) < 1e-6,
    `card ${doc.opacity('card')}`,
  );
  await doc.scroll(270);
  await doc.frames(2);
  assert.ok(Math.abs(doc.opacity('card') - 0.5) < 1e-6);
  // on the clock's timeline its frames are placed nowhere
  assert.strictEqual(doc.opacity('clock'), 1);
});

test('a named timeline is found through a timeline-scope, and from anywhere in the document where no scope stands between', async (t) => {
  const doc = await running(
    t,
    '<style>body{margin:0}' +
      '@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      '.sc{height:50px;overflow:auto} .sc>div{height:150px}' +
      '#s1{scroll-timeline:--a} #s2{scroll-timeline:--b}' +
      '#scope{timeline-scope:--b} #empty{timeline-scope:--a}' +
      '.on-a{animation:fade linear;animation-timeline:--a}' +
      '.on-b{animation:fade linear;animation-timeline:--b}</style>' +
      '<div id="sibling" class="on-a"></div>' +
      '<div class="sc" id="s1"><div></div></div>' +
      '<div id="scope"><div id="inside" class="on-b"></div>' +
      '<div class="sc" id="s2"><div></div></div></div>' +
      '<div id="outside" class="on-b"></div>' +
      '<div id="empty"><div id="stopped" class="on-a"></div></div>',
  );
  const scroll = async (id: string, y: number) => {
    doc.el.scrollElementTo(findById(doc.el.document, id)!, { y });
    await act();
    for (let i = 0; i < 2; i += 1) await doc.clock.frame();
    await act();
  };
  await scroll('s1', 50);
  await scroll('s2', 25);
  // a sibling's timeline, with no scope between: the document's
  assert.strictEqual(doc.style('sibling').opacity, 0.5);
  // a timeline the scope around both takes
  assert.strictEqual(doc.style('inside').opacity, 0.25);
  // one a scope keeps from outside it, and a scope that holds none of
  // the name: no timeline, and no effect
  assert.strictEqual(doc.style('outside').opacity, 1);
  assert.strictEqual(doc.style('stopped').opacity, 1);
});

test("a timeline name a shadow tree's rule declares is no name a reference outside it sees", async (t) => {
  const doc = await running(
    t,
    '<style>body{margin:0}' +
      '@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      '.sc{height:50px;overflow:auto} .sc>div{height:150px}' +
      '#outer{scroll-timeline:--t} #other{scroll-timeline:--o}' +
      '#target{animation:fade linear;animation-timeline:--t}</style>' +
      '<div class="sc" id="outer"><div></div></div>' +
      '<div class="sc" id="other"><div></div></div>' +
      '<div class="sc" id="host"><template shadowrootmode="open">' +
      '<style>:host{scroll-timeline:--t}' +
      ' #own{animation:fade linear;animation-timeline:--t}' +
      ' #doc{animation:fade linear;animation-timeline:--o}</style>' +
      '<div id="own"></div><div id="doc"></div><slot></slot></template>' +
      '<div><div id="target"></div></div></div>',
  );
  const scroll = async (id: string, y: number) => {
    doc.el.scrollElementTo(findById(doc.el.document, id)!, { y });
    await act();
    for (let i = 0; i < 2; i += 1) await doc.clock.frame();
    await act();
  };
  await scroll('outer', 25);
  await scroll('host', 75);
  await scroll('other', 50);
  // the document's `--t`, a quarter along, and not the host's, which only
  // a reference in its tree sees
  assert.strictEqual(doc.style('target').opacity, 0.25);
  // and in the tree, its own `--t`, and the document's `--o` around it
  const inTree = (id: string) => {
    const root = shadowRootOf(findById(doc.el.document, 'host')!)!;
    const tree = (
      doc.el as unknown as {
        _tree: { styles: Map<object, { style: ComputedStyle }> };
      }
    )._tree;
    return tree.styles.get(findById(root, id)!)!.style.opacity;
  };
  assert.strictEqual(inTree('own'), 0.75);
  assert.strictEqual(inTree('doc'), 0.5);
});

test('a named timeline an element stops declaring and another takes is followed, where the document finds it once for every animation in it', async (t) => {
  // a page whose elements all run on one named scroll timeline asked the
  // document for it at every frame of every one of them; that is found once
  // now, and found again where a style that declares it changes
  const doc = await running(
    t,
    '<style>body{margin:0}' +
      '@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      '.sc{height:50px;overflow:auto} .sc>div{height:150px}' +
      '.owner{scroll-timeline:--a}' +
      '.on-a{animation:fade linear;animation-timeline:--a}</style>' +
      '<div id="one" class="on-a"></div><div id="two" class="on-a"></div>' +
      '<div class="sc owner" id="s1"><div></div></div>' +
      '<div class="sc" id="s2"><div></div></div>',
  );
  const scroll = async (id: string, y: number) => {
    doc.el.scrollElementTo(findById(doc.el.document, id)!, { y });
    await act();
    for (let i = 0; i < 2; i += 1) await doc.clock.frame();
    await act();
  };
  await scroll('s1', 50);
  assert.strictEqual(doc.style('one').opacity, 0.5, 'the first owner');
  assert.strictEqual(doc.style('two').opacity, 0.5, 'for each of them');
  // the declaration moves to the other scroller
  findById(doc.el.document, 's1')!.attribs.class = 'sc';
  findById(doc.el.document, 's2')!.attribs.class = 'sc owner';
  doc.el.touchDocument();
  await act();
  await scroll('s2', 25);
  assert.strictEqual(doc.style('one').opacity, 0.25, 'the second owner');
  assert.strictEqual(doc.style('two').opacity, 0.25);
  // and none declares it
  findById(doc.el.document, 's2')!.attribs.class = 'sc';
  doc.el.touchDocument();
  await act();
  await scroll('s2', 50);
  assert.strictEqual(doc.style('one').opacity, 1, 'no timeline, no effect');
});

test("a view timeline's subject is placed on a grid of a 64th of a pixel, so an edge float32 sets a hair off still meets the scrollport's", async (t) => {
  // three items a column flex box grows to fill it come to 42.666… each,
  // which Yoga's float32 sets the last of to end 160.0000114 down a
  // scrollport 160 tall: its `contain` range starts there, at the
  // scroller's start, as Blink's layout units have it (`onLayoutGrid`)
  const doc = await running(
    t,
    '<style>body{margin:0}' +
      '@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      '#s{width:160px;height:160px;overflow:auto;display:flex;' +
      'flex-direction:column;gap:16px}' +
      '#s>div{flex-grow:1;width:32px;height:32px;animation:fade linear;' +
      'animation-timeline:view();animation-range:contain}</style>' +
      '<div id="s"><div id="a"></div><div id="b"></div><div id="c"></div></div>',
  );
  for (let i = 0; i < 2; i += 1) await doc.clock.frame();
  await act();
  assert.strictEqual(doc.style('c').opacity, 0, 'at the start of its range');
  assert.ok(Math.abs(doc.style('b').opacity - 0.5) < 1e-3);
});

test("a view timeline's scroll range is all of its scroller's scroll", async (t) => {
  const doc = await running(
    t,
    '<style>body{margin:0}' +
      '@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      '#s{height:100px;overflow:auto} #s>div{height:100px;margin:400px 0}' +
      '#target{animation:fade linear both;animation-timeline:view();' +
      'animation-range:scroll 100px scroll 700px}</style>' +
      '<div id="s"><div id="target"></div></div>',
  );
  const scroll = async (y: number) => {
    doc.el.scrollElementTo(findById(doc.el.document, 's')!, { y });
    await act();
    for (let i = 0; i < 2; i += 1) await doc.clock.frame();
    await act();
  };
  // a scroll of 100 to 700 of its 800, whatever the subject's place
  await scroll(400);
  assert.strictEqual(doc.style('target').opacity, 0.5);
  await scroll(250);
  assert.strictEqual(doc.style('target').opacity, 0.25);
});

test('an animation-range narrows the part of a scroll timeline an animation runs over, a named range of a view timeline among them', async (t) => {
  const doc = await triggering(
    t,
    '#bar{animation:fade linear both;animation-timeline:scroll();' +
      'animation-range:20% 60%}' +
      '#card{animation:fade linear both;animation-timeline:view();' +
      'animation-range:contain}',
    '<div id="bar" style="height:10px"></div>' +
      '<div style="height:290px"></div><div id="card" style="height:40px"></div>' +
      '<div style="height:260px"></div>',
  );
  await doc.frames(2);
  // the list scrolls 500; 20% to 60% is 100 to 300
  assert.strictEqual(doc.opacity('bar'), 0, 'before its range, filling back');
  await doc.scroll(200);
  await doc.frames(2);
  assert.strictEqual(doc.opacity('bar'), 0.5);
  // the card, 40 tall at 300 in a 100 tall scrollport, is contained from
  // 240 to 300 of the scroll
  await doc.scroll(270);
  await doc.frames(2);
  assert.strictEqual(doc.opacity('card'), 0.5);
  await doc.scroll(400);
  await doc.frames(2);
  assert.strictEqual(doc.opacity('bar'), 1, 'past its range, filling on');
  assert.strictEqual(doc.opacity('card'), 1);
});

test('a triggered animation waits at its start, plays forwards as its subject comes into view and backwards as it leaves', async (t) => {
  const doc = await triggering(
    t,
    '#card{timeline-trigger:--t view() contain;' +
      'animation:fade 160ms linear both;' +
      'animation-trigger:--t play-forwards play-backwards}',
    TRIGGER_CARD,
  );
  assert.strictEqual(doc.opacity('card'), 0, 'held at its start');
  assert.strictEqual(doc.pending(), false, 'and no frame is asked for');
  // the card from 50 to 90 of the list's 100: contained
  await doc.scroll(250);
  await doc.frames(5);
  assert.strictEqual(doc.opacity('card'), 0.5, 'half way, forwards');
  await doc.frames(20);
  assert.strictEqual(doc.opacity('card'), 1, 'played to its end');
  assert.strictEqual(doc.pending(), false, 'and held there');
  // no longer contained, 80 to 120: backwards from its end — while it is
  // in view, since a frame of what draws nothing waits for a paint
  await doc.scroll(220);
  await doc.frames(5);
  assert.strictEqual(doc.opacity('card'), 0.5, 'half way back');
  await doc.frames(20);
  assert.strictEqual(doc.opacity('card'), 0, 'back at its start');
  assert.strictEqual(doc.pending(), false, 'and finished');
  // and in again, forwards again
  await doc.scroll(250);
  await doc.frames(5);
  assert.strictEqual(doc.opacity('card'), 0.5);
});

test('a trigger whose source is a named timeline reads the view-timeline or scroll-timeline the name finds, as an animation-timeline of it would', async (t) => {
  const doc = await triggering(
    t,
    // the card names a view timeline; another element's trigger reads it
    '#card{view-timeline:--seen block}' +
      '#watch{timeline-trigger:--t --seen contain;' +
      'animation:fade 160ms linear both;' +
      'animation-trigger:--t play-forwards play-backwards}' +
      // the list names a scroll timeline, which a trigger reads from 40%
      '#list{scroll-timeline:--list}' +
      '#bar{timeline-trigger:--b --list 40% 100%;' +
      'animation:fade 160ms linear both;animation-trigger:--b play-forwards}',
    '<div style="height:300px"></div><div id="card" style="height:40px"></div>' +
      // beside the card, so in view with it
      '<div id="watch" style="height:10px"></div><div id="bar" style="height:10px"></div>' +
      '<div style="height:300px"></div>',
  );
  assert.strictEqual(doc.opacity('watch'), 0, 'its card out of view');
  assert.strictEqual(doc.opacity('bar'), 0);
  // the card from 50 to 90 of the list's 100
  await doc.scroll(250);
  await doc.frames(25);
  assert.strictEqual(doc.opacity('watch'), 1, 'the card it names contained');
  assert.strictEqual(doc.opacity('bar'), 1, 'the list past 40%, 250 of 560');
});

test('an animation hears the trigger its own element, or the nearest around it, defines before the last one of the name, as Chrome does', async (t) => {
  // each card defines `--t` and animates on it, CSS Wrapped 2026's pattern:
  // the one in view at load plays, and the one below waits for its own
  const doc = await triggering(
    t,
    '.card{height:20px;timeline-trigger:--t view() contain;' +
      'animation:fade 160ms linear both;' +
      'animation-trigger:--t play-forwards play-backwards}' +
      '#holder{timeline-trigger:--t view() contain}' +
      '.anim{height:10px;animation:fade 160ms linear both;' +
      'animation-trigger:--t play-forwards play-backwards}',
    '<div class="card" id="top"></div>' +
      // in view, under the holder's trigger: hears it, not the last card's
      '<div id="holder"><div class="anim" id="under"></div></div>' +
      // hears the last of the name, the card below, out of view
      '<div class="anim" id="loose"></div>' +
      '<div style="height:300px"></div><div class="card" id="bottom"></div>' +
      '<div style="height:300px"></div>',
  );
  await doc.frames(25);
  assert.strictEqual(doc.opacity('top'), 1, 'in view at load: played');
  assert.strictEqual(doc.opacity('under'), 1, "its holder's trigger");
  assert.strictEqual(doc.opacity('bottom'), 0, 'out of view: waits');
  assert.strictEqual(doc.opacity('loose'), 0, "the last card's trigger");
  // the bottom card comes into view, and the top one leaves
  await doc.scroll(300);
  await doc.frames(25);
  assert.strictEqual(doc.opacity('bottom'), 1);
  assert.strictEqual(doc.opacity('loose'), 1);
  assert.strictEqual(doc.opacity('top'), 0);
});

test('a trigger pauses what it plays, and an animation hears the trigger its scope lets it see', async (t) => {
  const doc = await triggering(
    t,
    '#card{timeline-trigger:--t view() contain}' +
      '#spin{animation:fade 160ms linear both;animation-trigger:--t play pause}' +
      // each section's own trigger, which only what the section holds sees
      'section{trigger-scope:--s}section p{height:10px;margin:0}' +
      '.trig{timeline-trigger:--s view()}' +
      '.anim{animation:fade 160ms linear both;animation-trigger:--s play-once}',
    '<section><p class="trig"></p><p class="anim" id="near"></p></section>' +
      '<div style="height:280px"></div><div id="card" style="height:40px"></div>' +
      '<div id="spin" style="height:10px"></div><div style="height:400px"></div>' +
      '<section><p class="trig"></p><p class="anim" id="far"></p></section>',
  );
  await doc.frames(5);
  // the first section is in the list's view and the last is not: each
  // animation hears its own section's trigger, and not the last one
  assert.strictEqual(doc.opacity('near'), 0.5);
  assert.strictEqual(doc.opacity('far'), 0);
  assert.strictEqual(doc.opacity('spin'), 0);
  await doc.frames(20);
  assert.strictEqual(doc.opacity('near'), 1);
  // the card comes into view: play; and out again half way: pause
  await doc.scroll(250);
  await doc.frames(5);
  assert.strictEqual(doc.opacity('spin'), 0.5);
  await doc.scroll(220);
  await doc.frames(20);
  assert.strictEqual(doc.opacity('spin'), 0.5, 'paused where it was');
  // and once played, `play-once` plays no more
  await doc.scroll(0);
  await doc.frames(20);
  assert.strictEqual(doc.opacity('near'), 1);
  assert.strictEqual(doc.pending(), false);
});

test('a scroll timeline trigger is active across its range of its scroller', async (t) => {
  const doc = await triggering(
    t,
    '#card{timeline-trigger:--t scroll() 50% 100%;' +
      'animation:fade 160ms linear both;animation-trigger:--t play reset}',
    TRIGGER_CARD,
  );
  // the list scrolls 540: half way is 270
  await doc.scroll(200);
  await doc.frames(10);
  assert.strictEqual(doc.opacity('card'), 0);
  await doc.scroll(300);
  await doc.frames(5);
  assert.strictEqual(doc.opacity('card'), 0.5);
  // back out of the range: reset, held at its start
  await doc.scroll(100);
  await doc.frames(1);
  assert.strictEqual(doc.opacity('card'), 0);
  assert.strictEqual(doc.pending(), false);
});

test('a trigger whose subject the pane scrolls into view plays its animation', async (t) => {
  const clock = holdClock(t, animationClock);
  const { node } = await inPane(
    '<style>body{margin:0}' +
      '@keyframes fade { from { opacity: 0 } to { opacity: 1 } }' +
      '#card{height:40px;timeline-trigger:--t view();' +
      'animation:fade 160ms linear both;animation-trigger:--t play}</style>' +
      '<div style="height:400px"></div><div id="card"></div>' +
      '<div style="height:400px"></div>',
  );
  await act();
  const opacity = () => styleOf(node, 'card').opacity;
  assert.strictEqual(opacity(), 0, 'below the pane, held at its start');
  assert.strictEqual(clock.pending, false);
  const pane = screen.getByTestName('pane') as DrawnNode & {
    scrollTo(y: number): void;
  };
  await act(async () => pane.scrollTo(300));
  // the paint that follows the pane notes the scroll, and the trigger is
  // asked after it
  await act();
  await act();
  for (let i = 0; i < 5; i += 1) await clock.frame();
  await act();
  assert.strictEqual(opacity(), 0.5);
});

/** The colour at a point of the element's pixels, from its corner. */
async function pixelAt(
  doc: Awaited<ReturnType<typeof running>>,
  x: number,
  y: number,
): Promise<[number, number, number]> {
  const data = await snapshot(doc.result, doc.el);
  const { width } = (doc.el as unknown as { abs: { width: number } }).abs;
  const i = (y * width + x) * 4;
  return [data[i], data[i + 1], data[i + 2]];
}

const DRAWING_FADE =
  '<style>body { margin: 0; background: #fff }' +
  '.fx { opacity: 0 } .play .fx { animation: rise 160ms linear forwards }' +
  '@keyframes rise { from { opacity: 0; transform: translateY(20px) }' +
  ' to { opacity: 1; transform: none } }</style>' +
  '<svg width="100" height="50" viewBox="0 0 100 50"><g class="play">' +
  '<g class="fx"><rect width="100" height="20" fill="#ff0000"/></g>' +
  '</g></svg>';

metric(
  "a drawing's elements run their animations, and keep where they end",
  async (t) => {
    // sshhole.com builds its diagrams up a group at a time, each `.fx` at
    // `opacity: 0` until an animation that fills forwards ends at 1: not
    // run, every group stayed where it started and nothing was drawn
    const doc = await running(t, DRAWING_FADE, 100);
    assert.deepStrictEqual(await pixelAt(doc, 50, 5), [255, 255, 255]);
    await doc.at(80);
    const [, g] = await pixelAt(doc, 50, 15);
    assert.ok(g > 60 && g < 200, `half way in, half faded: ${g}`);
    // and moved down by half the way it rises
    assert.deepStrictEqual(
      await pixelAt(doc, 50, 25),
      await pixelAt(doc, 50, 15),
    );
    assert.deepStrictEqual(await pixelAt(doc, 50, 5), [255, 255, 255]);
    await doc.at(400);
    assert.deepStrictEqual(await pixelAt(doc, 50, 5), [255, 0, 0]);
    assert.deepStrictEqual(await pixelAt(doc, 50, 25), [255, 255, 255]);
  },
);

metric(
  'a drawn at rest drawing is drawn at the start of its animations',
  async () => {
    const { result, node } = await render(DRAWING_FADE, 100, {
      animate: false,
    });
    await act();
    const data = await snapshot(result, view(node));
    assert.deepStrictEqual([...data.slice(0, 3)], [255, 255, 255]);
  },
);

metric(
  "a drawing's element animates its geometry from its attribute",
  async (t) => {
    // a circle's `r` and a rect's `width` are properties (SVG 2, 6.1), held
    // at their keyframes' and run between them in user units, from the
    // attribute where a keyframe leaves the value out
    const doc = await running(
      t,
      '<style>body { margin: 0; background: #fff }' +
        'rect { animation: w 1s linear paused; animation-delay: -0.5s }' +
        '@keyframes w { to { width: 80px } }</style>' +
        '<svg width="100" height="20">' +
        '<rect width="20" height="20" fill="#ff0000"/></svg>',
      100,
    );
    // half way from 20 to 80
    assert.deepStrictEqual(await pixelAt(doc, 45, 10), [255, 0, 0]);
    assert.deepStrictEqual(await pixelAt(doc, 55, 10), [255, 255, 255]);
  },
);

metric(
  "an element of a drawing turns about its own box's centre where its transform-box says so",
  async (t) => {
    const doc = await running(
      t,
      '<style>body { margin: 0; background: #fff }' +
        'rect { transform-box: fill-box; transform-origin: center;' +
        ' animation: s 1s linear paused }' +
        '@keyframes s { from { transform: scale(.5) } }</style>' +
        '<svg width="100" height="50" viewBox="0 0 100 50">' +
        '<rect x="20" y="10" width="20" height="20" fill="#ff0000"/></svg>',
      100,
    );
    // held at its start: half its size, about (30, 20)
    assert.deepStrictEqual(await pixelAt(doc, 30, 20), [255, 0, 0]);
    assert.deepStrictEqual(await pixelAt(doc, 22, 12), [255, 255, 255]);
    assert.deepStrictEqual(await pixelAt(doc, 38, 28), [255, 255, 255]);
    assert.deepStrictEqual(await pixelAt(doc, 26, 16), [255, 0, 0]);
  },
);

metric(
  'a group placed about its stroke box reads the strokes the rules give what it holds',
  async (t) => {
    // WPT's stroke-box-mutation-003 and -004: a `<g>`'s stroke box is its
    // children's, and their `stroke-width` was read from their attributes
    // alone, so a rule's 4 left the group's origin 2 too far in
    const doc = await running(
      t,
      '<style>body { margin: 0; background: #fff }' +
        'g { transform-box: stroke-box; transform-origin: 0 0;' +
        ' transform: scale(2) }' +
        'rect { stroke: #000; stroke-width: 4 }</style>' +
        '<svg width="100" height="80" viewBox="0 0 100 80"><g>' +
        '<rect x="20" y="20" width="10" height="10" fill="#ff0000"/>' +
        '</g></svg>',
      100,
    );
    // the stroke box is (18, 18)–(32, 32), and doubled about its corner:
    // the stroke from (18, 18) out, the fill it leaves (26, 26)–(38, 38)
    assert.deepStrictEqual(await pixelAt(doc, 32, 32), [255, 0, 0]);
    assert.deepStrictEqual(await pixelAt(doc, 20, 20), [0, 0, 0]);
    assert.deepStrictEqual(await pixelAt(doc, 16, 16), [255, 255, 255]);
  },
);

metric(
  'an element of a drawing runs the animation its style attribute names, as one a rule names',
  async (t) => {
    // WPT's css-animations svg-transform-animation and -zoom: an
    // `animation` in a shape's `style` reached no shape cascade, which only
    // a rule or a transform in its `style` brought it to, so the rect stood
    // where its attributes put it
    const doc = await running(
      t,
      '<style>body { margin: 0; background: #fff }' +
        '@keyframes m { from, to { transform: translate(50px, 20px) } }</style>' +
        '<svg width="100" height="50" viewBox="0 0 100 50">' +
        '<rect style="animation: m 2s infinite" width="20" height="20" fill="#00ff00"/></svg>',
      100,
    );
    assert.deepStrictEqual(await pixelAt(doc, 5, 5), [255, 255, 255]);
    assert.deepStrictEqual(await pixelAt(doc, 60, 30), [0, 255, 0]);
  },
);

metric(
  "a drawing's element is animated by a page's script, and in a `<use>`'s copy by the rules, its clip path with it",
  async (t) => {
    // a chart that moves its bars by `animate()` stood still, an icon in a
    // sprite whose rules turn it did where it was used, and a basic shape
    // went from one keyframe to the other half way (WPT's
    // clip-path-animation-svg, use-keyframes, animated-dashoffset-…)
    const doc = await running(
      t,
      '<style>body { margin: 0; background: #fff }' +
        '@keyframes m { from, to { transform: translate(50px, 20px) } }' +
        '@keyframes c { from { clip-path: inset(0 100% 0 0) } to { clip-path: inset(0) } }' +
        '#c { animation: c 10s linear -5s paused }</style>' +
        '<svg width="100" height="60" viewBox="0 0 100 60">' +
        '<symbol id="i"><rect style="animation: m 2s infinite" width="10" height="10" fill="#00ff00"/></symbol>' +
        '<use href="#i"/><rect id="s" width="10" height="10" fill="#ff0000"/>' +
        '<rect id="c" y="40" width="100" height="20" fill="#0000ff"/></svg>',
      100,
    );
    assert.deepStrictEqual(await pixelAt(doc, 55, 25), [0, 255, 0]);
    assert.deepStrictEqual(await pixelAt(doc, 45, 50), [0, 0, 255]);
    assert.deepStrictEqual(await pixelAt(doc, 55, 50), [255, 255, 255]);
    assert.deepStrictEqual(await pixelAt(doc, 5, 5), [255, 0, 0]);
    const effect = JSON.stringify([
      '',
      [
        [0, 'linear', []],
        [1, 'linear', [['transform', 'translateX(80px)']]],
      ],
      [0, 0, 'forwards', 0, 1, 1000, 'normal', 'linear'],
    ]);
    const el = findById(doc.el.document, 's')!;
    doc.el.setScriptAnimation(el, 1, effect, '0,500,1');
    await act();
    assert.deepStrictEqual(await pixelAt(doc, 5, 5), [255, 255, 255]);
    assert.deepStrictEqual(await pixelAt(doc, 45, 5), [255, 0, 0]);
    // let go, it is where its attributes put it again
    doc.el.setScriptAnimation(el, 1, null, null);
    await act();
    assert.deepStrictEqual(await pixelAt(doc, 5, 5), [255, 0, 0]);
    assert.deepStrictEqual(await pixelAt(doc, 45, 5), [255, 255, 255]);
  },
);

metric(
  'an element of a drawing runs its rotate, scale and translate, before its transform',
  async (t) => {
    // WPT's rotate-animation-on-svg and scale-animation-on-svg: only a
    // `transform` in a drawing's keyframes was run, and these stood still
    const doc = await running(
      t,
      '<style>body { margin: 0; background: #fff }' +
        '#r { transform-origin: 20px 20px; animation: r 1s linear paused }' +
        '#s { transform-origin: 60px 0; animation: s 1s linear paused;' +
        ' transform: translateY(10px) }' +
        '@keyframes r { from { rotate: 180deg } }' +
        '@keyframes s { from { scale: 2 } }</style>' +
        '<svg width="100" height="50" viewBox="0 0 100 50">' +
        '<rect id="r" width="20" height="20" fill="#ff0000"/>' +
        '<rect id="s" x="60" width="10" height="10" fill="#0000ff"/></svg>',
      100,
    );
    // half a turn about (20, 20): from (0, 0)–(20, 20) to (20, 20)–(40, 40)
    assert.deepStrictEqual(await pixelAt(doc, 5, 5), [255, 255, 255]);
    assert.deepStrictEqual(await pixelAt(doc, 30, 30), [255, 0, 0]);
    // twice its size from its corner, its transform's move of 10 down
    // doubled with it, since the scale comes first in the list: (60, 20)
    // to (80, 40)
    assert.deepStrictEqual(await pixelAt(doc, 75, 35), [0, 0, 255]);
    assert.deepStrictEqual(await pixelAt(doc, 75, 15), [255, 255, 255]);
  },
);

metric(
  'what a <use> copies runs its transform and its animations, from what the <use> hands it',
  async (t) => {
    // SVG 2, 5.6.1: a copy's animations are its own. A copy was given its
    // rules' paint and none of what moves it, so a sprite's spinner stood
    // still; and WPT's use-element-animations runs a `font-size` from the
    // `<use>`'s in the copy and from the group's where it stands
    const doc = await running(
      t,
      '<style>body { margin: 0; background: #fff }' +
        '.move { transform: translate(50px, 0) }' +
        '.slide { animation: m 160ms linear forwards }' +
        '@keyframes m { to { transform: translate(40px, 0) } }' +
        'use.fine { stroke-width: 20 } line { animation: w 1s steps(2, start) paused }' +
        '@keyframes w { to { stroke-width: 40 } }</style>' +
        '<svg style="display: none"><symbol id="still">' +
        '<rect class="move" width="10" height="10" fill="#ff0000"/></symbol>' +
        '<symbol id="spin"><rect class="slide" width="10" height="10" fill="#0000ff"/></symbol></svg>' +
        '<svg width="100" height="100" viewBox="0 0 100 100" style="display: block">' +
        '<use href="#still"/><use href="#spin" y="20"/>' +
        '<g style="stroke-width: 0"><line id="l" x1="0" y1="70" x2="10" y2="70" stroke="#00ff00"/></g>' +
        '<use class="fine" href="#l" x="50"/></svg>',
      100,
    );
    assert.deepStrictEqual(await pixelAt(doc, 5, 5), [255, 255, 255]);
    assert.deepStrictEqual(await pixelAt(doc, 55, 5), [255, 0, 0]);
    // as it starts, and half way
    assert.deepStrictEqual(await pixelAt(doc, 5, 25), [0, 0, 255]);
    // half of the way from 0 to 40 where it stands, and from 20 in the copy
    assert.deepStrictEqual(await pixelAt(doc, 5, 62), [0, 255, 0]);
    assert.deepStrictEqual(await pixelAt(doc, 5, 57), [255, 255, 255]);
    assert.deepStrictEqual(await pixelAt(doc, 55, 57), [0, 255, 0]);
    assert.deepStrictEqual(await pixelAt(doc, 55, 53), [255, 255, 255]);
    await doc.at(80);
    assert.deepStrictEqual(await pixelAt(doc, 5, 25), [255, 255, 255]);
    assert.deepStrictEqual(await pixelAt(doc, 25, 25), [0, 0, 255]);
    await doc.at(400);
    assert.deepStrictEqual(await pixelAt(doc, 45, 25), [0, 0, 255]);
  },
);

metric(
  'an animation in a shadow tree sets what names something of that tree',
  async (t) => {
    // WPT's keyframes-tree-scoped-property-with-var: the tree went with the
    // value, and was copied node by node until the stack ran out
    const doc = await running(
      t,
      '<style>body { margin: 0; background: #fff } @position-try --f { position-area: right center }</style><div><template shadowrootmode="open"><style>' +
        '@keyframes a { from { position-try-fallbacks: var(--none, --f) } }' +
        '@position-try --f { position-area: center }' +
        '#a { width: 100px; height: 100px; anchor-name: --a; background: #ff0000 }' +
        '#b { position: absolute; position-anchor: --a; position-area: left center; width: 100px; height: 100px; background: #00ff00; animation: a 1000s step-end }' +
        '</style><div id="a"></div><div id="b"></div></template></div>',
      200,
    );
    assert.deepStrictEqual(await pixelAt(doc, 50, 50), [0, 255, 0]);
  },
);

metric(
  "a frame of a drawing's animation reads the custom properties a rule sets on its element, and on what is around it",
  async (t) => {
    // WPT's svg-use-transform-keyframes-custom-property-override: nothing
    // else in the drawing reads one, so its rules' were asked of nothing in it
    const doc = await running(
      t,
      '<style>body { margin: 0; background: #fff } svg { --x: 0px }' +
        '@keyframes s { from { transform: translateX(var(--x)) } to { transform: translateX(var(--x)) } }' +
        '.a { animation: s 1s paused } #b { --x: 50px } #g { --x: 80px }</style>' +
        '<svg width="100" height="100" viewBox="0 0 100 100" style="display: block"><defs><rect id="r" width="10" height="10" fill="#ff0000"/></defs>' +
        '<use class="a" href="#r"/><use class="a" id="b" href="#r" y="20"/><g id="g"><use class="a" href="#r" y="40"/></g></svg>',
      100,
    );
    assert.deepStrictEqual(await pixelAt(doc, 5, 5), [255, 0, 0]);
    assert.deepStrictEqual(await pixelAt(doc, 55, 25), [255, 0, 0]);
    assert.deepStrictEqual(await pixelAt(doc, 5, 25), [255, 255, 255]);
    assert.deepStrictEqual(await pixelAt(doc, 85, 45), [255, 0, 0]);
  },
);

metric(
  "a drawing's text runs a font-size between two lengths, and from the one it inherits",
  async (t) => {
    // it went from one to the other half way (WPT's use-element-animations)
    const doc = await running(
      t,
      '<style>body { margin: 0; background: #fff }' +
        'g { font: 80px sans-serif } text { animation: f 1s steps(2, start) paused }' +
        '@keyframes f { to { font-size: 20px } }</style>' +
        '<svg width="200" height="100" style="display: block"><g>' +
        '<text y="80">███</text></g></svg>',
      200,
    );
    const width = async (): Promise<number> => {
      const data = await snapshot(doc.result, doc.el);
      const { width } = (doc.el as unknown as { abs: { width: number } }).abs;
      let right = 0;
      for (let x = 0; x < 200; x += 1) {
        if (data[(75 * width + x) * 4] < 128) right = x;
      }
      return right;
    };
    const half = await width();
    const still = await running(
      t,
      '<style>body { margin: 0; background: #fff }</style>' +
        '<svg width="200" height="100" style="display: block">' +
        '<text y="80" font-size="50" font-family="sans-serif">███</text></svg>',
      200,
    );
    const data = await snapshot(still.result, still.el);
    const w = (still.el as unknown as { abs: { width: number } }).abs.width;
    let right = 0;
    for (let x = 0; x < 200; x += 1) {
      if (data[(75 * w + x) * 4] < 128) right = x;
    }
    assert.ok(right > 0 && Math.abs(half - right) <= 1, `${half}, ${right}`);
  },
);

test('a clip-path adds onto one of its kind, length by length, and replaces any other', () => {
  // CSS Shapes 1, 4.1: an inset's edges and its corners, a square corner
  // as one of nothing, where `add` replaced what was under it
  const inset = (
    lengths: ClipPath['lengths'],
    radii: ClipPath['radii'] = null,
  ): ClipPath => ({
    box: 'border-box',
    shape: 'inset',
    lengths,
    points: null,
    fillRule: 'nonzero',
    radii,
    radiiY: null,
  });
  const out = addField(
    'clipPath',
    inset([1, 2, 1, 2], [100, 100, 100, 100]),
    inset([101, 102, 101, 102]),
    false,
  ) as ClipPath;
  assert.deepStrictEqual(out.lengths, [102, 104, 102, 104]);
  assert.deepStrictEqual(out.radii, [100, 100, 100, 100]);
  const polygon = (points: ClipPath['points']): ClipPath => ({
    ...inset([0, 0, 0, 0]),
    shape: 'polygon',
    points,
  });
  assert.strictEqual(
    addField('clipPath', inset([1, 1, 1, 1]), polygon([0, 0]), false),
    undefined,
  );
  assert.deepStrictEqual(
    (
      addField(
        'clipPath',
        polygon([1, 2]),
        polygon([10, 20]),
        false,
      ) as ClipPath
    ).points,
    [11, 22],
  );
  // and how far its corners are rounded, square ones by nothing
  const rounded = (round: number): ClipPath => ({ ...polygon([1, 2]), round });
  const at = (v: unknown) => (v as ClipPath).round;
  assert.strictEqual(
    at(addField('clipPath', rounded(10), rounded(30), false)),
    40,
  );
  const mixed = (a: ClipPath, b: ClipPath, q: number) =>
    at(interpolateField('clipPath', a, b, q));
  assert.strictEqual(mixed(polygon([1, 2]), rounded(20), 0.25), 5);
  assert.strictEqual(mixed(rounded(20), rounded(10), 0.5), 15);
  assert.strictEqual(mixed(polygon([1, 2]), rounded(20), -1), 0);
});

test('a mask runs its positions, a list repeated to the length both divide, and goes over where anything else in it differs', () => {
  // CSS Masking 1, 7.4: mask-position is a repeatable list, where every
  // mask longhand went over at the half-way point
  assert.deepStrictEqual(animatedFields('mask-position'), ['mask']);
  const mask = (over: Partial<MaskLayers>): MaskLayers => ({
    ...NO_MASK,
    ...over,
  });
  const a = mask({ positions: [[0, 0]] });
  const b = mask({
    positions: [
      [20, 40],
      [40, 20],
    ],
  });
  const mid = interpolateField('mask', a, b, 0.5) as MaskLayers;
  assert.deepStrictEqual(mid.positions, [
    [10, 20],
    [20, 10],
  ]);
  // the list each is repeated to is its value at either end too
  assert.deepStrictEqual(
    (interpolateField('mask', a, b, 0) as MaskLayers).positions,
    [
      [0, 0],
      [0, 0],
    ],
  );
  const c = mask({ positions: [[20, 40]], composites: ['exclude'] });
  assert.strictEqual(interpolateField('mask', a, c, 0.5), undefined);
});

test('orphans, widows and a column count run as whole numbers no less than one', () => {
  for (const key of ['orphans', 'widows', 'columnCount']) {
    assert.strictEqual(interpolateField(key, 10, 20, -3), 1, key);
    assert.strictEqual(interpolateField(key, 10, 20, 0.26), 13, key);
  }
  assert.strictEqual(interpolateField('zIndex', 10, 20, -3), -20);
});

test('a matrix of the plane runs through its skew across, as Chromium takes one apart', () => {
  // WPT's transform-interpolation-005: CSS Transforms 1 leaves a matrix over
  // once the turn and the scale are out of it, and runs that, where
  // Chromium takes out a skew across and runs it with the scale
  const ctx = { em: 16, rem: 16, vw: 0, vh: 0, scale: 1 } as never;
  const list = (v: string) => parseTransform(v, ctx)!;
  const at = (u: string, v: string, q: number) => {
    const out = interpolateField('transform', list(u), list(v), q) as {
      matrix: number[];
    }[];
    return out[0].matrix.map((n) => Math.round(n * 100) / 100 + 0);
  };
  // scaleY(7) to skewX(45deg) scaleX(7)
  const from = 'matrix(1, 0, 0, 7, 0, 0)';
  const to = 'matrix(7, 0, 1, 1, 0, 0)';
  assert.deepStrictEqual(at(from, to, -1), [-5, 0, -13, 13, 0, 0]);
  assert.deepStrictEqual(at(from, to, 1 / 3), [3, 0, 1.67, 5, 0, 0]);
  assert.deepStrictEqual(at(from, to, 0.5), [4, 0, 2, 4, 0, 0]);
  assert.deepStrictEqual(at(from, to, 2), [13, 0, -10, -5, 0, 0]);
  // a skew down is a turn and a skew across, each run to none
  const down = 'matrix(1, 0.36, 0, 1, 200, 200)';
  const moved = 'matrix(1, 0, 0, 1, 200, 200)';
  assert.deepStrictEqual(
    at(down, moved, 0.5),
    [1.02, 0.18, 0.01, 0.99, 200, 200],
  );
  assert.deepStrictEqual(at(down, moved, 2), [0.88, -0.32, 0, 1.13, 200, 200]);
});

test('a matrix that cannot be taken apart is a step, and accumulated onto is replaced, and a matrix in space accumulates in space', () => {
  // WPT's transform-matrix-composition: adding is putting the lists one
  // after the other, and accumulating is adding their parts (CSS
  // Transforms 2, 16)
  const ctx = { em: 16, rem: 16, vw: 0, vh: 0, scale: 1 } as never;
  const list = (v: string) => parseTransform(v, ctx)!;
  const singular = list('matrix(1, 1, 0, 0, 0, 100)');
  const add = (u: string, v: string, accumulate = false) =>
    addField('transform', list(u), list(v), accumulate);
  // underlying × from and underlying × to are no interpolation, where one
  // of them takes the plane to a line: the whole is a step, at either end
  // as much as in between
  const from = addField(
    'transform',
    singular,
    list('matrix(1, 0, 0, 1, 100, 0)'),
    false,
  );
  const to = addField(
    'transform',
    singular,
    list('matrix(1, 0, 0, 1, 200, 0)'),
    false,
  );
  for (const q of [-0.5, 0, 0.25, 0.75, 1.5]) {
    assert.strictEqual(interpolateField('transform', from, to, q), undefined);
  }
  assert.strictEqual(
    interpolateField(
      'transform',
      list('matrix(1, 1, 0, 0, 0, 100)'),
      list('translateX(10px)'),
      0.5,
    ),
    undefined,
  );
  // and in space: `none` to a matrix that flattens depth to nothing is no
  // transition (WPT's transform-non-invertible-no-transition)
  assert.strictEqual(
    interpolateField(
      'transform',
      null,
      list('matrix3d(2,0,0,0, 0,2,0,0, 0,0,0,0, 0,0,0,1)'),
      0.5,
    ),
    undefined,
  );
  // accumulated onto one, the value replaces it; accumulating one is the
  // underlying value replaced by it
  assert.deepStrictEqual(
    addField('transform', singular, list('matrix(1, 0, 0, 1, 100, 0)'), true),
    list('matrix(1, 0, 0, 1, 100, 0)'),
  );
  assert.deepStrictEqual(
    add('matrix(1, 0, 0, 1, 100, 0)', 'matrix(1, 1, 0, 0, 0, 100)', true),
    singular,
  );
  // a turn and a move accumulate as their parts: the moves added, the
  // turn kept
  const close = (a: readonly number[], b: readonly number[]) =>
    a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
  const plane = add(
    'matrix(0, 1, -1, 0, 100, 0)',
    'matrix(1, 0, 0, 1, 100, 0)',
    true,
  ) as { matrix: number[] }[];
  assert.ok(
    close(plane[0].matrix, [0, 1, -1, 0, 200, 0]),
    `${plane[0].matrix}`,
  );
  // and in space, where a `matrix3d()` was taken for one of the plane
  const turned = multiply4(translate4(100, 0, 0), rotate4(1, 1, 0, 45));
  const space = addField(
    'transform',
    [{ solid: turned }],
    list('matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1)'),
    true,
  ) as { solid: number[] }[];
  assert.ok('solid' in space[0], JSON.stringify(space));
  assert.ok(
    close(
      space[0].solid,
      multiply4(translate4(200, 0, 0), rotate4(1, 1, 0, 45)),
    ),
    `${space[0].solid}`,
  );
});

test('a translation by a percentage, accumulated onto a matrix, is kept in front of what the matrices accumulate to', () => {
  // CSS Transforms 2, 16 (WPT's translate-matrix-zoom-anim-accumulated-
  // computed): no box flattens a percentage, so the whole was no value
  const ctx = { em: 16, rem: 16, vw: 0, vh: 0, scale: 1 } as never;
  const list = (v: string) => parseTransform(v, ctx)!;
  const out = addField(
    'transform',
    list('translateX(10%)'),
    list('matrix(1, 0, 0, 1, 25, 50)'),
    true,
  ) as unknown[] | undefined;
  assert.ok(out, 'it accumulates');
  assert.strictEqual(out.length, 2);
  assert.ok('by' in (out[0] as object), 'the translation stays a translation');
});

test('a layout a page forces again and again in one task styles no element whose transition is not due, and the transition goes on to its end', async (t) => {
  // A page's task holds the clock, so nothing a transition makes of an
  // element moves until the task is over. Speedometer's NewsSite steps
  // open and close a menu fifty times in one task, forcing a layout at
  // each, and every link a transition ran on was styled again at each.
  const links = Array.from({ length: 8 }, (_, i) => `<a>${i}</a>`).join('');
  const doc = await running(
    t,
    '<style>.links a { color: #000000; transition: color 400ms linear }' +
      ' .links.red a { color: #ff0000 } .menu { display: none }' +
      ' #t:checked ~ .menu { display: block }</style>' +
      '<header><nav><input type="checkbox" id="t">' +
      '<ul class="menu"><li>m</li></ul></nav></header>' +
      `<footer><div class="links" id="l">${links}</div></footer>`,
  );
  const el = doc.el;
  const linksEl = findById(el.document, 'l')!;
  const toggle = findById(el.document, 't')!;
  linksEl.attribs.class = 'links red';
  el.touchDocument([
    {
      type: 'attributes',
      target: linksEl,
      attributeName: 'class',
      oldValue: 'links',
    },
  ]);
  await doc.at(100);
  const mid = doc.style('l');
  const cascade = (el as unknown as { _cascade: Record<string, unknown> })
    ._cascade;
  const compute = cascade._computeStyle as (...args: unknown[]) => unknown;
  const styled: string[] = [];
  cascade._computeStyle = function (this: unknown, ...args: unknown[]) {
    styled.push((args[0] as Element).name);
    return compute.apply(this, args);
  };
  try {
    for (let i = 0; i < 6; i += 1) {
      const was = 'checked' in toggle.attribs ? '' : null;
      if (was === null) toggle.attribs.checked = '';
      else delete toggle.attribs.checked;
      el.touchDocument([
        {
          type: 'attributes',
          target: toggle,
          attributeName: 'checked',
          oldValue: was,
        },
      ]);
      el.elementRect(toggle);
    }
  } finally {
    delete cascade._computeStyle;
  }
  assert.ok(
    !styled.includes('a'),
    `a link not due was styled: ${styled.join(',')}`,
  );
  assert.ok(styled.includes('li'), 'the menu was built');
  assert.deepStrictEqual(doc.style('l'), mid);
  // and it runs on once the clock does
  await doc.at(300);
  const a = el.document && findById(el.document, 'l')!.children[0];
  const now = el.computedStyle(a as Element)!.color;
  assert.notStrictEqual(now, 'rgb(0, 0, 0)');
  assert.notStrictEqual(now, 'rgb(255, 0, 0)');
  await doc.at(600);
  assert.strictEqual(el.computedStyle(a as Element)!.color, 'rgb(255, 0, 0)');
});

/** How many times `styleFor` styles an element `which` picks, while `run`
 *  runs. */
async function stylesWhile(
  t: TestContext,
  which: (el: Element) => boolean,
  run: () => Promise<void>,
): Promise<number> {
  const proto = Cascade.prototype as unknown as {
    styleFor(el: Element, ...rest: unknown[]): unknown;
  };
  const styleFor = proto.styleFor;
  let n = 0;
  t.mock.method(
    proto,
    'styleFor',
    function (this: unknown, el: Element, ...rest: unknown[]) {
      if (which(el)) n += 1;
      return styleFor.call(this, el, ...rest);
    },
  );
  await run();
  return n;
}

test("a frame that turns a box restyles nothing it holds, where nothing it changed is a child's", async (t) => {
  // chrome.dev's marquees each restyled their 48 words at every frame of a
  // translation, which no child reads of its parent
  const words = Array.from({ length: 40 }, (_, i) => `<span>w${i}</span>`).join(
    ' ',
  );
  const doc = await running(
    t,
    '<style>@keyframes slide { from { transform: translateX(0); opacity: 1 }' +
      ' to { transform: translateX(-50px); opacity: .5 } }' +
      '#m { color: #0000ff; animation: slide 1s linear infinite }' +
      '#m b { color: inherit }</style>' +
      `<div id="m">${words}<b id="b">x</b></div>`,
  );
  await doc.at(32);
  const inside = (el: Element) => el.name === 'span' || el.attribs?.id === 'b';
  const styled = await stylesWhile(t, inside, () => doc.at(320));
  // the `<b>` that takes its colour as `inherit` is styled again, as an
  // explicit `inherit` reads past what inherits; no word is
  assert.ok(styled <= 20, `${styled} styles of what #m holds`);
  assert.ok(doc.style('m').opacity < 1, 'the box runs');
  assert.strictEqual(doc.style('b').color, '#0000ff');
});

test('a scroll that keeps a view timeline past its range restyles nothing of its animation', async (t) => {
  // chrome.dev's hero, pictures and cards a view timeline turns, was
  // restyled at every step of a scroll 36,000 pixels below it: an
  // animation of what inherits is restyled out of view, and its value
  // past the range is what it was at the last step
  const items = Array.from(
    { length: 10 },
    (_, i) => `<div class="h" id="h${i}">${i}</div>`,
  ).join('');
  const doc = await running(
    t,
    '<style>body{margin:0}' +
      '@keyframes tint { from { color: #ff0000 } to { color: #0000ff } }' +
      '#list{height:100px;overflow:auto}' +
      '.h{height:10px;animation:tint linear both;animation-timeline:view()}' +
      `</style><div id="list">${items}<div style="height:3000px"></div></div>`,
  );
  const list = findById(doc.el.document, 'list')!;
  const scroll = async (y: number) => {
    doc.el.scrollElementTo(list, { y });
    await act();
    for (let i = 0; i < 2; i += 1) if (!(await doc.clock.frame())) break;
    await act();
  };
  const color = (id: string) =>
    (doc.style(id) as unknown as { color: string }).color;
  await scroll(0);
  await scroll(1000);
  assert.strictEqual(color('h0'), '#0000ff', 'past its range, at its end');
  const styled = await stylesWhile(
    t,
    (e) => (e.attribs?.class ?? '') === 'h',
    async () => {
      for (let y = 1020; y <= 1400; y += 20) await scroll(y);
    },
  );
  assert.strictEqual(styled, 0, `${styled} styles past the range`);
  await scroll(0);
  assert.notStrictEqual(color('h0'), '#0000ff', 'back in its range');
});

test('a frame far from a canvas does not place what is mounted over it again, and one that moves over it does', async (t) => {
  // chrome.dev's marquee, 30,000 pixels from any of its frames and videos,
  // placed every one of them again at each frame of its translation
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '@keyframes slide { from { transform: translateY(0) }' +
      ' to { transform: translateY(var(--to)) } }' +
      '#m { width: 40px; height: 10px; background: red;' +
      ' animation: slide 1s linear infinite }' +
      '#c { display: block; width: 50px; height: 50px }</style>' +
      '<div id="m" style="--to: 20px"></div>' +
      '<div style="height: 400px"></div><canvas id="c"></canvas>',
  );
  await doc.at(32);
  const reports = (): (() => number) => {
    const proto = ViewNode.prototype as unknown as {
      _reportEmbedded(): void;
    };
    const was = proto._reportEmbedded;
    let n = 0;
    proto._reportEmbedded = function (this: unknown) {
      n += 1;
      return was.call(this);
    };
    t.after(() => (proto._reportEmbedded = was));
    return () => n;
  };
  const count = reports();
  await doc.at(320);
  assert.strictEqual(count(), 0, 'far from it');
  // and over it
  const m = findElement(doc.el, 'm');
  m.attribs.style = '--to: 600px';
  doc.el.touchDocument([
    { type: 'attributes', target: m as never, attributeName: 'style' },
  ]);
  await doc.at(900);
  assert.ok(count() > 0, 'over it');
});

test('a box a scroll turned and turned back is rastered where it is drawn, not where it was last turned', async (t) => {
  // chrome.dev's hero pictures turn as the page scrolls down and turn back
  // as it comes up: their ink inside the matrix they had was kept once they
  // had none, and their layers were rastered from where they had been the
  // last time they turned, lower down the window
  const doc = await running(
    t,
    '<style>body { margin: 0 }' +
      '@keyframes turn { from { transform: translateY(0) }' +
      ' to { transform: translateY(150px) rotate(30deg) } }' +
      '#s { position: sticky; top: 0; height: 160px }' +
      '#p { width: 80px; height: 40px; background: red;' +
      ' animation: turn linear both; animation-timeline: scroll(root);' +
      ' animation-range: 0 400px }' +
      '#tall { height: 2000px }</style>' +
      '<div id="s"><div id="p"><span>a</span></div></div>' +
      '<div id="tall"></div>',
    400,
    inPane2x,
  );
  // at the top the stage is not held, and the box is a layer of its own
  const reachOf = () => {
    const sprites = (doc.el.sprites() as DocumentSprite[] | null) ?? [];
    assert.strictEqual(sprites.length, 1, 'the box alone');
    return { rect: sprites[0].rect, reach: sprites[0].reach };
  };
  await act();
  for (let i = 0; i < 2; i += 1) await doc.clock.frame();
  await scrollPane(doc, 10);
  await scrollPane(doc, 0);
  const at = reachOf();
  for (const y of [100, 200, 300]) await scrollPane(doc, y);
  for (const y of [200, 100, 10, 0]) await scrollPane(doc, y);
  assert.deepStrictEqual(reachOf(), at, 'its raster where it started');
  // and what a part is made from: the box draws through no matrix, so its
  // ink in its own coordinates is its ink
  const box = boxOf(doc.el, 'p') as unknown as Box;
  assert.deepStrictEqual(
    ownBounds(box),
    {
      x: box.boundsX,
      y: box.boundsY,
      width: box.boundsWidth,
      height: box.boundsHeight,
    },
    'no ink of the matrix it had',
  );
});

test('a scroll-driven animation that moves its box is sampled again when its scroller moves, wherever its box was drawn', async (t) => {
  // WPT's scroll-animation-initial-offset: a box at the top of a scroller
  // that a script scrolls away is out of view by its ink until its
  // animation, the one thing that brings it back, is sampled again. The
  // frame passed it over as out of view, and only a frame of another
  // element's animation that restyled all of the body sampled it
  const doc = await running(
    t,
    '<style>body{margin:0}' +
      '@keyframes down { from { transform: translateY(0) }' +
      ' to { transform: translateY(800px) } }' +
      '#sc{height:200px;overflow-y:auto;position:relative}' +
      '#a{position:absolute;top:0;width:100%;height:50px;' +
      'animation:down 10s linear;animation-timeline:scroll()}' +
      '</style><div id="sc"><div id="a"></div><div style="height:1000px"></div></div>',
    400,
    inPane,
  );
  await doc.at(32);
  const sc = findById(doc.el.document, 'sc')!;
  const styled = await stylesWhile(
    t,
    (e) => e.attribs?.id === 'a',
    async () => {
      doc.el.scrollElementTo(sc, { y: 200 });
      await act();
      for (let i = 0; i < 3; i += 1) if (!(await doc.clock.frame())) break;
      await act();
    },
  );
  assert.ok(styled > 0, 'a frame samples it where its scroller is now');
  const at = doc.style('a').transform;
  assert.deepStrictEqual(at, [{ by: [0, 200], along: 'y' }]);
});

test("a CSS animation's frames are added onto what is under them as its animation-composition says", async () => {
  // CSS Animations 2, 4: the element's `animation-composition` reached no
  // CSS animation, whose frames replaced the transform they were to be
  // added to (WPT's css-transforms transform-additive-animation)
  const { node } = await render(
    '<style>@keyframes s { 0%, 100% { transform: scale(2) } }' +
      'body { margin: 0 } div { width: 100px; height: 100px }' +
      '#a { transform: translateX(100px); animation: s 1s infinite;' +
      ' animation-composition: add }' +
      '#r { transform: translateX(100px); animation: s 1s infinite }</style>' +
      '<div id="a"></div><div id="r"></div>',
  );
  await act();
  const transform = (id: string) => styleOf(node, id).transform;
  assert.deepStrictEqual(
    transform('a')?.[0],
    { by: [100, 0], along: 'x' },
    'added onto',
  );
  assert.strictEqual(transform('a')?.length, 2);
  assert.strictEqual(transform('r')?.length, 1, 'and replaced where not');
});

test('a min() or a max() with a percentage in it runs as the weighted sum of the two ends', async () => {
  // CSS Values 4, 10.11 (WPT's min-max-percentage-length-interpolation):
  // no sum of a percentage and a length says either, so it went over at
  // the half-way point
  const { resolve } = await import('../../src/html/css/values.js');
  const from = { pct: 0, of: { max: false, args: [50, { pct: 30 }] } };
  const to = { pct: 0, of: { max: true, args: [{ pct: 75 }, 100] } };
  const half = interpolateField('width', from, to, 0.5) as Parameters<
    typeof resolve
  >[0];
  // of 200: min(50px, 60px) and max(150px, 100px), half way
  assert.strictEqual(resolve(half, 200), 100);
  assert.strictEqual(
    resolve(interpolateField('width', from, to, 0) as never, 200),
    50,
  );
});

test('a length run to a percentage of nought is a sum of both all the way', () => {
  // WPT's text-underline-offset-interpolation: `calc(0% + 16px)` at the start
  for (const field of [
    'textUnderlineOffsetPct',
    'textDecorationThicknessPct',
    'letterSpacingPct',
    'wordSpacingPct',
  ] as const) {
    for (const q of [0, 0.3, 0.6, 1, 1.5]) {
      assert.equal(
        interpolateField(field, 0, NOUGHT_PERCENT, q),
        NOUGHT_PERCENT,
      );
      assert.equal(interpolateField(field, 0, 0, q), 0);
    }
    assert.equal(interpolateField(field, 0, 0.5, 0), NOUGHT_PERCENT);
    assert.equal(interpolateField(field, 0, 0.5, 0.5), 0.25);
  }
  // `from-font` is no percentage, and is itself at its end
  assert.equal(interpolateField('textDecorationThicknessPct', -1, 0.5, 0), -1);
  assert.equal(
    interpolateField('textDecorationThicknessPct', -1, 0.5, 0.5),
    undefined,
  );
});

metric(
  "a drawing's elements run their transitions, each `<use>`'s copy its own, and one turned back comes back in the time it took",
  async (t) => {
    // an icon's `fill .16s` on hover, and a part of it that moves
    const doc = await running(
      t,
      '<style>body { margin: 0; background: #fff } svg { display: block }' +
        'path { fill: #000; transition: fill 160ms linear }' +
        '#m { transition: transform 160ms linear } .on path { fill: #c80000 }' +
        '.on #m { transform: translateX(40px) } .on .n { transition: none }</style>' +
        '<svg id="s" width="100" height="60"><path d="M0 0h20v20H0z"/>' +
        '<path class="n" d="M30 0h20v20H30z"/>' +
        '<rect id="m" y="20" width="20" height="20" fill="#0000ff"/></svg>' +
        '<svg width="100" height="20"><defs><g id="g"><path d="M0 0h20v20H0z"/></g></defs><use href="#g"/></svg>',
      100,
    );
    const set = async (id: string, on: boolean) => {
      const el = findById(doc.el.document, id)!;
      if (on) el.attribs.class = 'on';
      else delete el.attribs.class;
      doc.el.touchDocument([
        {
          type: 'attributes',
          target: el,
          attributeName: 'class',
          oldValue: on ? null : 'on',
        },
      ]);
      await act();
    };
    await set('s', true);
    await set('g', true);
    assert.deepStrictEqual(await pixelAt(doc, 10, 10), [0, 0, 0]);
    assert.deepStrictEqual(await pixelAt(doc, 40, 10), [200, 0, 0]);
    await doc.at(80);
    assert.deepStrictEqual(await pixelAt(doc, 10, 10), [100, 0, 0]);
    assert.deepStrictEqual(await pixelAt(doc, 10, 70), [100, 0, 0]);
    assert.deepStrictEqual(await pixelAt(doc, 30, 30), [0, 0, 255]);
    assert.deepStrictEqual(await pixelAt(doc, 10, 30), [255, 255, 255]);
    // back from half way, in half the time
    await set('s', false);
    await doc.at(128);
    const [back] = await pixelAt(doc, 10, 10);
    assert.ok(back > 30 && back < 50, `part of the way back: ${back}`);
    await doc.at(176);
    assert.deepStrictEqual(await pixelAt(doc, 10, 10), [0, 0, 0]);
    assert.deepStrictEqual(await pixelAt(doc, 10, 30), [0, 0, 255]);
    assert.deepStrictEqual(await pixelAt(doc, 10, 70), [200, 0, 0]);
  },
);
