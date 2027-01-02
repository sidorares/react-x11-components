// <Html scripts>' Web Animations, as a page hands them keyframes and reads
// them back: a keyframe-like object is read as Web Animations 1, 5.2.2 has
// it, its animatable properties alone and in code-point order;
// `commitStyles` writes the values of an element a script made a moment
// ago; and `getComputedStyle` reads the box-shadow and clip an animation
// sets. WPT's `web-animations/` holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup } from 'react-x11/test';

import { animationClock } from '../../src/html/animation-clock.js';
import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { timerClock } from '../../src/html/scripts/host.js';
import { holdClock } from '../held-clock.js';
import { FONTS, pixelsIn, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;
const drawn = SCRIPTS_CONTAINED && FONTS ? nodeTest : nodeTest.skip;

/** What a function of the page's comes to, through JSON. */
async function inPage(code: string): Promise<unknown> {
  const page = await scriptedPage(
    `<div id="c"><div id="e"></div></div><script>console.log("out " + JSON.stringify((function () {
      var e = document.getElementById('e');
      var c = document.getElementById('c');
      ${code}
    })()));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

test("a keyframe-like object's getters are called for its animatable properties alone, in code-point order", async () => {
  const out = await inPage(
    `var read = [];
     var frame = {};
     ['opacity', 'animationName', 'direction', 'left', 'fontSize', 'font-size', 'willChange'].forEach(function (name) {
       Object.defineProperty(frame, name, {
         get: function () { read.push(name); return '1'; }, enumerable: true });
     });
     new KeyframeEffect(null, frame);
     var indexed = read.slice();
     read.length = 0;
     new KeyframeEffect(null, [frame]);
     return [indexed, read];`,
  );
  const order = ['fontSize', 'left', 'opacity'];
  assert.deepEqual(out, [order, order]);
});

test('an animation a page starts in a frame’s document is in what getComputedStyle reads there', async () => {
  // WPT's web-animations/responsive/fill-forwards-viewport-units: a length
  // was read from the frame's sheets, which know of no script's animation
  const page = await scriptedPage(
    '<iframe id="f" style="width:200px" srcdoc="<style>div{width:0;opacity:1}</style><div id=e><b id=b>x</b></div>"></iframe>' +
      `<script>onload = () => { const d = f.contentDocument, e = d.getElementById('e');
       const read = () => { const s = f.contentWindow.getComputedStyle(e); return s.width + ' ' + s.opacity; };
       const out = [read()];
       const a = e.animate([{ width: '10vw', opacity: 0, color: 'red' }, { width: '50vw', opacity: 0.5, color: 'blue' }], { duration: 1000, fill: 'forwards' });
       a.currentTime = 500; out.push(read());
       a.finish(); out.push(read(), getComputedStyle(d.getElementById('b')).color);
       a.cancel(); out.push(read());
       console.log('out ' + out.join('|')); };</script>`,
  );
  assert.equal(
    await page.until('out'),
    '0px 1|60px 0.25|100px 0.5|rgb(0, 0, 255)|0px 1',
  );
  page.result.unmount();
});

test('Web Animations’ interfaces are in Web IDL’s shape', async () => {
  const out = await inPage(
    `function threw(f) { try { f(); return 'none'; } catch (e) { return e.name; } }
     var A = Animation.prototype;
     var a = e.animate(null, { duration: 100, id: 'x' });
     var ev = new AnimationPlaybackEvent('finish', { currentTime: 5 });
     return [
       ['id', 'effect', 'replaceState', 'ready', 'onfinish', 'play', 'commitStyles'].filter(function (k) {
         return Object.keys(A).indexOf(k) < 0;
       }),
       ['getTiming', 'getComputedTiming', 'updateTiming'].filter(function (k) {
         return Object.keys(AnimationEffect.prototype).indexOf(k) < 0;
       }),
       Object.keys(KeyframeEffect.prototype).sort(),
       [a.id, a.replaceState, Object.keys(a).filter(function (k) { return k[0] !== '_'; })],
       threw(function () { return A.playState; }),
       threw(function () { return AnimationTimeline.prototype.currentTime; }),
       threw(function () { return Document.prototype.timeline; }),
       threw(function () { new AnimationEffect(); }),
       threw(function () { new KeyframeEffect(null, null).setKeyframes(); }),
       KeyframeEffect.length,
       A.ready instanceof Promise && (A.ready.catch(function () {}), true),
       [ev.currentTime, ev.timelineTime, Object.keys(ev).join()],
     ];`,
  );
  assert.deepEqual(out, [
    [],
    [],
    [
      'composite',
      'getKeyframes',
      'iterationComposite',
      'pseudoElement',
      'setKeyframes',
      'target',
    ],
    ['x', 'active', []],
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    'TypeError',
    1,
    true,
    [5, null, 'isTrusted'],
  ]);
});

test('commitStyles writes the values of an element the script made a moment ago', async () => {
  const out = await inPage(
    `var d = document.createElement('div');
     document.body.appendChild(d);
     var a = d.animate({ opacity: ['0.2', '0.2'] }, { duration: 1, fill: 'forwards' });
     a.finish();
     a.commitStyles();
     return d.style.opacity;`,
  );
  assert.equal(out, '0.2');
});

test('getComputedStyle reads an element’s box-shadow and clip, an animated one among them', async () => {
  const out = await inPage(
    `var before = [getComputedStyle(e).boxShadow, getComputedStyle(e).clip];
     e.style.position = 'absolute';
     e.style.clip = 'rect(1px, auto, 3px, 4px)';
     c.style.color = 'rgb(0, 128, 0)';
     var a = e.animate([{ boxShadow: '2px 3px 4px 5px currentColor inset' },
       { boxShadow: '2px 3px 4px 5px currentColor inset' }], 10);
     a.pause();
     a.currentTime = 5;
     return before.concat([getComputedStyle(e).boxShadow, getComputedStyle(e).clip]);`,
  );
  assert.deepEqual(out, [
    'none',
    'auto',
    'rgb(0, 128, 0) 2px 3px 4px 5px inset',
    'rect(1px, auto, 3px, 4px)',
  ]);
});

test('a keyframe’s composite is its enum, repeated over the frames, and its easing is read as CSS reads it after every frame', async () => {
  const out = await inPage(
    `var repeated = new KeyframeEffect(null, { left: ['1px', '2px', '3px'], composite: 'add' })
       .getKeyframes().map(function (k) { return k.composite; });
     var easing = new KeyframeEffect(null, [{ left: '1px', easing: 'Ease\\\\2d in-out' }, { left: '2px' }])
       .getKeyframes()[0].easing;
     var bad = '';
     try { new KeyframeEffect(null, { left: ['1px', '2px'], composite: 'Replace' }); } catch (x) { bad = x.name; }
     var read = false;
     var late = '';
     try {
       new KeyframeEffect(null, [{ easing: '' }, { get left() { read = true; return '1px'; } }]);
     } catch (x) { late = x.name; }
     return [repeated, easing, bad, late, read];`,
  );
  assert.deepEqual(out, [
    ['add', 'add', 'add'],
    'ease-in-out',
    'TypeError',
    'TypeError',
    true,
  ]);
});

test('of several keyframes at one offset, a span ends on the first and starts on the last', async () => {
  const out = await inPage(
    `var read = function () { return Number(getComputedStyle(e).opacity).toFixed(3); };
     var a = e.animate([{ offset: 0, opacity: 0 }, { offset: 0.5, opacity: 0.3 },
       { offset: 0.5, opacity: 0.7 }, { offset: 1, opacity: 1 }], 1000);
     var got = [250, 500, 750].map(function (t) { a.currentTime = t; return read(); });
     a.cancel();
     a = e.animate([{ offset: 0, opacity: 0 }, { offset: 0, opacity: 0.2 },
       { offset: 1, opacity: 0.8 }, { offset: 1, opacity: 1 }],
       { duration: 1000, easing: 'cubic-bezier(0.5, -0.5, 0.5, 1.5)' });
     // an overshoot past an end is the outermost keyframe there, and no
     // extrapolation of the span between the two
     return got.concat([0, 150, 850].map(function (t) { a.currentTime = t; return read(); }));`,
  );
  assert.deepEqual(out, ['0.150', '0.700', '0.850', '0.200', '0.000', '1.000']);
});

test('a step has not been made outside the active phase on the side an animation plays from', async () => {
  const out = await inPage(
    `var at = function (frames, options, t) {
       var a = e.animate(frames, Object.assign({ duration: 1000, fill: 'both' }, options));
       a.currentTime = t;
       var v = getComputedStyle(e).opacity;
       a.cancel();
       return v;
     };
     var start = [{ easing: 'steps(1, start)', opacity: 0 }, { opacity: 1 }];
     return [
       at(start, { direction: 'reverse' }, 1001),
       at(start, { direction: 'reverse' }, 999),
       at(start, { delay: 500 }, 1),
       at(start, { delay: 500 }, 501),
       at([{ opacity: 0 }, { opacity: 1 }], { delay: 500, easing: 'steps(1, start)' }, 1),
     ];`,
  );
  assert.deepEqual(out, ['0', '1', '0', '1', '0']);
});

test('a position left out at one end, or added to what is there, is mixed once and not once a side', async () => {
  // WPT's web-animations/responsive/background-position-responsive
  const out = await inPage(
    `var s = getComputedStyle(e);
     e.style.backgroundPosition = '20px 60px';
     var a = e.animate({ backgroundPosition: '100px 100px' }, 1000);
     a.currentTime = 250;
     var got = [s.backgroundPosition];
     a.cancel();
     a = e.animate({ backgroundPosition: ['0px 0px', '40px 80px'] }, { duration: 1000, composite: 'add' });
     a.currentTime = 500;
     return got.concat(s.backgroundPosition);`,
  );
  assert.deepEqual(out, ['40px 70px', '40px 100px']);
});

test('a shorthand’s keyframes run as its longhands’, each beside the longhand’s own', async () => {
  const out = await inPage(
    `var s = getComputedStyle(e);
     var a = e.animate([{ background: 'red' }, { backgroundPositionY: '10px', background: 'blue' }], 1000);
     a.currentTime = 200;
     var got = [s.backgroundPositionX, s.backgroundPositionY];
     a.cancel();
     // the image goes over half-way, and the colour runs all the same
     a = e.animate([{ background: 'rgb(0, 0, 0)' }, { background: 'linear-gradient(red, red) rgb(100, 0, 0)' }], 1000);
     a.currentTime = 200;
     got.push(s.backgroundColor, s.backgroundImage);
     a.cancel();
     e.style.opacity = '0';
     a = e.animate({ all: 'initial' }, 1000);
     a.currentTime = 500;
     got.push(s.opacity);
     return got;`,
  );
  assert.deepEqual(out, [
    '0%',
    'calc(0% + 2px)',
    'rgb(20, 0, 0)',
    'none',
    '0.5',
  ]);
});

test('a time set as a number of CSS is milliseconds, and a reversed animation finished is at 0 and not -0', async () => {
  const out = await inPage(
    `var a = e.animate(null, 100000);
     a.currentTime = CSSNumericValue.parse('3000');
     var set = a.currentTime;
     var b = e.animate(null, 100000);
     b.reverse();
     b.finish();
     return [set, Object.is(b.currentTime, -0)];`,
  );
  assert.deepEqual(out, [3000, false]);
});

test('getAnimations() takes a pseudo-element, and a document lists only what is in it', async () => {
  const out = await inPage(
    `var a = e.animate({ opacity: [0, 1] }, { duration: 100000, pseudoElement: '::before' });
     var mine = e.animate({ opacity: [0, 1] }, 100000);
     var gone = document.createElement('div');
     gone.animate({ opacity: [0, 1] }, 100000);
     var bad = '';
     try { e.getAnimations({ pseudoElement: ':invalid-pseudo' }); } catch (x) { bad = x.name; }
     return [
       e.getAnimations().length,
       e.getAnimations({ pseudoElement: ':before' }).length,
       e.getAnimations({ subtree: true }).length,
       document.getAnimations().length,
       a.effect.pseudoElement,
       bad,
     ];`,
  );
  assert.deepEqual(out, [1, 1, 2, 2, '::before', 'SyntaxError']);
});

test('getKeyframes writes a value as CSS serializes it, and one that is none as it was given', async () => {
  const out = await inPage(
    `return new KeyframeEffect(e, [{ backgroundColor: 'rgb(1,2,3)', left: 'nonsense', opacity: '.5', '--x': 'A  b' }, {}])
       .getKeyframes().slice(0, 1).map(function (f) { return [f.backgroundColor, f.left, f.opacity, f['--x'], f.offset, f.easing]; });`,
  );
  assert.deepEqual(out, [
    ['rgb(1, 2, 3)', 'nonsense', '0.5', 'A  b', null, 'linear'],
  ]);
});

test('a CSS animation and a transition tell their objects cancel where their element is removed', async () => {
  const page = await scriptedPage(
    `<style>@keyframes a { to { opacity: 0; } }</style>
     <div id="a" style="animation: a 100s"></div>
     <div id="t" style="transition: opacity 100s; opacity: 1"></div>
     <script>
     var a = document.getElementById('a'), t = document.getElementById('t');
     getComputedStyle(t).opacity;
     t.style.opacity = '0';
     var told = [];
     var note = function (what) { told.push(what); if (told.length === 2) console.log('out ' + told.sort()); };
     var both = [a, t].map(function (el) {
       var x = el.getAnimations()[0];
       x.oncancel = function () { note(x.constructor.name + ' ' + x.playState); };
       return x.ready;
     });
     Promise.all(both).then(function () { a.remove(); t.remove(); });
     </script>`,
  );
  assert.equal(await page.until('out'), 'CSSAnimation idle,CSSTransition idle');
});

test('an animation-name no @keyframes answers is no animation, a shadow tree’s keyframes its own', async () => {
  // CSS Animations 1, 3, and the tree-scoped names of CSS Scoping 1, 3.5:
  // WPT's css-shadow/keyframes-001 and -005, and css-animations'
  // Element-getAnimations "animation-name: missing"
  const out = await inPage(
    `var s = document.createElement('style');
     s.textContent = '@keyframes anim1 { to { left: 10px } }';
     document.head.appendChild(s);
     e.style.animation = 'missing 100s';
     var missing = e.getAnimations().length;
     e.style.animation = 'anim1 100s, missing 100s';
     var one = e.getAnimations().length;
     e.style.animation = 'inner 100s';
     c.attachShadow({ mode: 'open' }).innerHTML =
       '<style>@keyframes inner { to { left: 5px } } #i { animation: inner 100s }</style><slot></slot><div id="i"></div>';
     var leaked = e.getAnimations().length;
     var own = c.shadowRoot.getElementById('i').getAnimations().length;
     return [missing, one, leaked, own];`,
  );
  assert.deepEqual(out, [0, 1, 0, 1]);
});

test('a background colour runs from its initial transparent black, by a transition and by an animation', async () => {
  // CSS Color 4, 12.3: the initial value was kept as null, which ran to
  // nothing, so no transition started from it (WPT's
  // background-color-transition-with-initially-transparent and the
  // background-color-interpolation cases from initial)
  const out = await inPage(
    `e.style.transition = 'background-color 100s linear';
     getComputedStyle(e).backgroundColor;
     e.style.backgroundColor = 'rgb(200, 0, 0)';
     var list = document.getAnimations();
     var t = list[0];
     if (t) { t.pause(); t.currentTime = 50000; }
     var mid = getComputedStyle(e).backgroundColor;
     var a = c.animate({ backgroundColor: ['initial', 'rgb(0, 100, 0)'] }, 100000);
     a.pause();
     a.currentTime = 50000;
     return [list.length, mid, getComputedStyle(c).backgroundColor];`,
  );
  assert.deepEqual(out, [1, 'rgba(200, 0, 0, 0.5)', 'rgba(0, 100, 0, 0.5)']);
});

test('a colour run past its ends is clipped, and currentColor runs as the colour it is', async () => {
  // CSS Color 4, 12.3: past 1 the alpha is clamped before the channels are
  // divided by it, and the channels clipped and not gamut mapped; and a
  // border's initial `currentColor` ran to nothing (WPT's
  // background-color-interpolation and border-color-interpolation)
  const out = await inPage(
    `var at = function (el, frames, t, easing) {
       var a = el.animate(frames, { duration: 100000, easing: easing || 'linear' });
       a.pause();
       a.currentTime = t;
       return a;
     };
     var a = at(e, { backgroundColor: ['transparent', 'green'] }, 50000, 'linear(1.5, 1.5)');
     var b = at(c, { backgroundColor: ['white', 'orange'] }, 50000, 'linear(1.5, 1.5)');
     var over = [getComputedStyle(e).backgroundColor, getComputedStyle(c).backgroundColor];
     a.cancel(); b.cancel();
     e.style.color = 'rgb(0, 0, 0)';
     e.style.borderTopStyle = 'solid';
     at(e, { borderTopColor: ['initial', 'orange'] }, 30000);
     return [over, getComputedStyle(e).borderTopColor];`,
  );
  assert.deepEqual(out, [
    ['rgb(0, 192, 0)', 'rgb(255, 120, 0)'],
    'rgb(77, 50, 0)',
  ]);
});
test('a colour change starts no transition of a property whose value is currentColor before and after', async () => {
  // CSS Color 4, 4.5: such a property's computed value is `currentColor`
  // both times, and a transition runs on computed values, though the colour
  // it is drawn in moved (WPT's css-transitions/currentcolor-animation-001)
  const out = await inPage(
    `var cs = getComputedStyle(e);
     e.style.color = 'red';
     e.style.backgroundColor = 'currentcolor';
     cs.backgroundColor;
     e.style.transition = 'background-color linear 50s -10s';
     e.style.color = 'blue';
     return [cs.backgroundColor, e.getAnimations().length];`,
  );
  assert.deepEqual(out, ['rgb(0, 0, 255)', 0]);
});

test('an element an effect no longer targets reads its own style at once', async () => {
  const out = await inPage(
    `e.style.marginLeft = '10px';
     c.style.marginLeft = '20px';
     var a = e.animate({ marginLeft: ['0px', '100px'] }, 100000);
     a.currentTime = 50000;
     var before = getComputedStyle(e).marginLeft;
     a.effect.target = c;
     var moved = [getComputedStyle(e).marginLeft, getComputedStyle(c).marginLeft];
     a.effect.target = null;
     return [before, moved, getComputedStyle(c).marginLeft];`,
  );
  assert.deepEqual(out, ['50px', ['10px', '50px'], '20px']);
});

test('a filling animation another replaces is removed after the call that finished it, a shorthand counted as its longhands', async () => {
  const page = await scriptedPage(
    `<div id="e"></div><script>(async function () {
      var e = document.getElementById('e');
      var frame = function () { return new Promise(function (go) { requestAnimationFrame(go); }); };
      var a = e.animate({ opacity: 1 }, { duration: 1, fill: 'forwards' });
      var b = e.animate({ opacity: 1 }, { duration: 100000, fill: 'forwards' });
      await a.finished;
      var states = [a.replaceState];
      b.finish();
      states.push(a.replaceState);
      await frame();
      states.push(a.replaceState, b.replaceState);
      var c = e.animate({ marginLeft: '10px' }, { duration: 1, fill: 'forwards' });
      var d = e.animate({ margin: '20px' }, { duration: 30, fill: 'forwards' });
      await d.finished;
      await frame();
      states.push(c.replaceState, d.replaceState);
      console.log('out ' + JSON.stringify(states));
    })();</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'active',
    'active',
    'removed',
    'active',
    'removed',
    'active',
  ]);
});

test('a replaced animation tells remove after what replaced it finished, in composite order, and persists', async () => {
  const page = await scriptedPage(
    `<div id="d" style="opacity: 0.1"></div><script>
     var d = document.getElementById('d');
     var o = { duration: 1, fill: 'forwards' };
     var told = [];
     var all = ['A', 'B', 'C', 'D'].map(function (name, i) {
       var a = d.animate({ opacity: 0.2 + i / 10 }, o);
       a.onremove = function () { told.push('remove ' + name); };
       a.onfinish = function () { told.push('finish ' + name); };
       return a;
     });
     all[0].finished.then(function () { requestAnimationFrame(function () { told.push('frame'); }); });
     requestAnimationFrame(function wait() {
       if (told.length < 8) return requestAnimationFrame(wait);
       var before = getComputedStyle(d).opacity;
       all[3].cancel();
       var under = getComputedStyle(d).opacity;
       all[1].persist();
       console.log('out ' + JSON.stringify([told, before, under, getComputedStyle(d).opacity]));
     });
     </script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    [
      'finish A',
      'finish B',
      'finish C',
      'finish D',
      'remove A',
      'remove B',
      'remove C',
      'frame',
    ],
    '0.5',
    '0.1',
    '0.3',
  ]);
});

test('animations that end together finish in one frame, though it comes between their timers', async (t) => {
  // each waits for its end on a timer of its own, and a frame finished those
  // whose timer had fired: A and B, then A's remove and the page's frame, and
  // only then C and D. The clock is held, and each timer set a moment after
  // the one before, so the frame asked for between B and C comes there
  const held = holdClock(t, timerClock);
  const now = timerClock.now.bind(timerClock);
  let asked = 0;
  t.mock.method(timerClock, 'now', () => now() + (asked += 1) / 1e4);
  const page = await scriptedPage(
    `<div id="d"></div><script>
     var told = [];
     var make = function (name) {
       var a = d.animate({ opacity: 0.5 }, { duration: 16, fill: 'forwards' });
       a.onremove = function () { told.push('remove ' + name); };
       a.onfinish = function () { told.push('finish ' + name); };
     };
     setTimeout(function () {
       make('A'); make('B');
       queueMicrotask(function () {
         requestAnimationFrame(function () { told.push('frame'); });
         make('C'); make('D');
         var from = performance.now();
         setTimeout(function () {
           // the animations' own time runs on: it is past their end by now
           while (performance.now() < from + 20);
         }, 0);
       });
     }, 320);
     setTimeout(function () { console.log('out ' + JSON.stringify(told)); }, 960);
     </script>`,
  );
  for (let i = 0; i < 100 && !page.logs.length; i += 1) {
    await held.frame();
    await act(() => new Promise((go) => setTimeout(go, 0)));
  }
  assert.deepEqual(JSON.parse(await page.until('out')), [
    'finish A',
    'finish B',
    'finish C',
    'finish D',
    'remove A',
    'remove B',
    'remove C',
    'frame',
  ]);
});

test('finish() is told before the cancel() after it, whatever the length, and animations finished together in composite order', async () => {
  // WPT's update-and-send-events: a finish was scheduled for its start and
  // its length added up, which rounds to a hair past now as often as not
  const out = await scriptedPage(
    `<div id="d"></div><script>
     var told = [], order = [];
     var make = function (length) {
       return Array.from({ length: 200 }, function (_, i) { return d.animate({ opacity: 0.5 }, length + i * 7.1); });
     };
     var a = make(100000), b = make(200000);
     Promise.all(a.concat(b).map(function (one) { return one.ready; })).then(function () {
       a.forEach(function (one) {
         var seen = [];
         one.onfinish = function () { seen.push('finish'); };
         one.oncancel = function () { seen.push('cancel'); told.push(seen.join()); };
         one.finish(); one.cancel();
       });
       b.forEach(function (one, i) { one.onfinish = function () { order.push(i); }; one.finish(); });
     });
     (function wait() {
       if (told.length < 200 || order.length < 200) return setTimeout(wait, 5);
       console.log('out ' + JSON.stringify([
         told.filter(function (t) { return t !== 'finish,cancel'; }).length,
         order.filter(function (n, at) { return n !== at; }).length]));
     })();
     </script>`,
  );
  assert.deepEqual(JSON.parse(await out.until('out')), [0, 0]);
});

test('finish() and a seek to the end finish an animation at once, however old its timeline is', async () => {
  // the start is worked back from the end, and the two add up to a hair
  // under it by the timeline's time and the length: one of 100 s finished on
  // a timeline five minutes old was still running, and finished a frame later
  const page = await scriptedPage(
    `<div id="d"></div><script>
     var out = [];
     [0, 40000, 300000, 500000, 5000000].forEach(function (age) {
       var line = new DocumentTimeline({ originTime: -age }), wrong = 0;
       for (var i = 0; i < 100; i += 1) {
         var length = 100000 + i * 7.1;
         var make = function () {
           var a = d.animate({ opacity: 0.5 }, { duration: length, timeline: line });
           a.startTime = line.currentTime - 10;
           return a;
         };
         var a = make(); a.finish();
         var b = make(); b.currentTime = length;
         var c = make(); c.playbackRate = -1; c.finish();
         if (a.playState !== 'finished' || a.currentTime !== length) wrong += 1;
         if (b.playState !== 'finished' || b.currentTime !== length) wrong += 1;
         if (c.playState !== 'finished' || c.currentTime !== 0) wrong += 1;
         a.effect.updateTiming({ iterations: 1 });
         if (a.playState !== 'finished') wrong += 1;
         a.cancel(); b.cancel(); c.cancel();
       }
       out.push(wrong);
     });
     console.log('out ' + JSON.stringify(out));
     </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [0, 0, 0, 0, 0]);
});

test('a size an animation is sought to is laid out before a page reads it, and a keyword runs in a min-width', async () => {
  const page = await scriptedPage(
    `<div style="width: 600px; interpolate-size: allow-keywords"><div id="t"><div style="height: 100px; width: 23px"></div></div></div><script>
      var t = document.getElementById('t'), r = [];
      var a = t.animate({ height: ['calc-size(auto, size)', 'calc-size(auto, size * 2)'] }, 1000);
      a.pause();
      a.currentTime = 250;
      r.push(getComputedStyle(t).height);
      a.currentTime = 500;
      r.push(getComputedStyle(t).height);
      a.cancel();
      var b = t.animate({ minWidth: ['initial', '20px'] }, 1000);
      b.pause();
      b.currentTime = 300;
      r.push(getComputedStyle(t).minWidth);
      console.log('out ' + JSON.stringify(r));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    '125px',
    '150px',
    'calc-size(auto, 6px + (0.7 * size))',
  ]);
});

test("a CSS animation's keyframe composites as its animation-composition says", async () => {
  const page = await scriptedPage(
    `<style>@keyframes k { from { margin-left: 10px; animation-composition: add } to { margin-left: 30px; animation-composition: add } }
      #t { margin-left: 100px; animation: k 1s linear paused }</style><div id="t"></div><script>
      var t = document.getElementById('t');
      var a = t.getAnimations()[0];
      a.currentTime = 500;
      console.log('out ' + JSON.stringify([getComputedStyle(t).marginLeft]));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, ['120px']);
});

test('a size adds onto a keyword as a calc-size() of it where interpolate-size lets the two meet, and interpolate-size itself does not animate', async () => {
  // WPT's css-values/calc-size/animation/interpolate-size-*-composition
  const page = await scriptedPage(
    `<div id="w" style="width: 600px"><div id="t" style="height: fit-content"><div style="height: 100px"></div></div></div><script>
      var t = document.getElementById('t'), w = document.getElementById('w'), r = [];
      var at = (frames, name) => {
        var a = t.animate(frames, { duration: 1000, composite: 'add' });
        a.pause();
        a.currentTime = 500;
        r.push(getComputedStyle(t)[name]);
        a.cancel();
      };
      for (var allow of ['numeric-only', 'allow-keywords']) {
        w.style.interpolateSize = allow;
        at({ height: ['20px', '40px'] }, 'height');
        at({ height: ['20px', 'min-content'] }, 'height');
      }
      t.style.maxHeight = 'fit-content';
      at({ maxHeight: ['20px', '40px'] }, 'maxHeight');
      w.style.interpolateSize = '';
      at({ interpolateSize: ['allow-keywords', 'allow-keywords'] }, 'interpolateSize');
      console.log('out ' + JSON.stringify(r));
    </script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    '30px',
    '100px',
    '130px',
    '100px',
    'calc-size(fit-content, (0.5 * (20px + size)) + (0.5 * (40px + size)))',
    'numeric-only',
  ]);
});

test("a keyframe sets no container's name or type, which are not animatable, from a sheet or a script", async () => {
  // CSS Conditional 5, 3.1 and 3.2; WPT's container-longhand-animation-type
  const page = await scriptedPage(
    '<style>@keyframes run { from { --ref: PASS; container-name: FAIL;' +
      ' container-type: size } to { --ref: PASS; container: FAIL / size } }' +
      ' #a { --ref: FAIL; container-name: PASS; container-type: inline-size;' +
      ' animation: run 1s linear paused }' +
      ' #b { container-name: PASS; container-type: inline-size }</style>' +
      '<div id="a"></div><div id="b"></div><script>' +
      'var b = document.getElementById("b");' +
      'b.animate({ containerName: ["FAIL", "FAIL"], containerType: ["size", "size"],' +
      ' opacity: [0.5, 0.5] }, { duration: 1000 }).pause();' +
      'console.log("out " + JSON.stringify(["a", "b"].map(function (id) {' +
      ' var s = getComputedStyle(document.getElementById(id));' +
      ' return [s.getPropertyValue("--ref"), s.containerName, s.containerType, s.opacity].join(" "); })));' +
      '</script>',
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    'PASS PASS inline-size 1',
    ' PASS inline-size 0.5',
  ]);
});

test('a keyframe sets no contain, which is not animatable, from a sheet or a script', async () => {
  // CSS Containment 2, 2; WPT's contain-animation-001, a paused animation
  // whose first frame says `contain: none` over a `contain: strict` box
  const page = await scriptedPage(
    '<style>@keyframes bad { from { contain: none; opacity: 0.5 } }' +
      ' .s { contain: strict; animation: bad 1s paused }</style>' +
      '<div id="a" class="s"></div><div id="b" style="contain: strict"></div>' +
      '<script>' +
      'document.getElementById("b").animate({ contain: ["none", "none"],' +
      ' opacity: [0.5, 0.5] }, { duration: 1000 }).pause();' +
      'console.log("out " + JSON.stringify(["a", "b"].map(function (id) {' +
      ' var s = getComputedStyle(document.getElementById(id));' +
      ' return [s.contain, s.opacity].join(" "); })));' +
      '</script>',
  );
  assert.deepEqual(JSON.parse(await page.until('out')), [
    'strict 0.5',
    'strict 0.5',
  ]);
});

test("a script's animation of a ::marker or a ::backdrop runs, a marker's of what applies to a marker alone", async () => {
  // WPT's css-pseudo/marker-animate and backdrop-animate: an `opacity`
  // does not apply to a marker (CSS Pseudo 4, 4.3)
  const page = await scriptedPage(
    `<ul style="color: rgb(0, 128, 0)"><li id="i">x</li></ul>
    <dialog id="d">d</dialog><script>
    var i = document.getElementById('i');
    var d = document.getElementById('d');
    d.showModal();
    var m = i.animate(
      [{ color: 'rgb(0, 100, 200)', opacity: 0.2 },
       { color: 'rgb(200, 0, 100)', opacity: 0.8 }],
      { duration: 2000, delay: -1000, pseudoElement: '::marker' });
    var marker = getComputedStyle(i, '::marker');
    var out = [marker.color, marker.opacity];
    m.cancel();
    out.push(marker.color);
    d.animate(
      [{ backgroundColor: 'rgb(0, 100, 200)' },
       { backgroundColor: 'rgb(200, 0, 100)' }],
      { duration: 2000, delay: -1000, pseudoElement: '::backdrop' });
    out.push(getComputedStyle(d, '::backdrop').backgroundColor);
    console.log('out ' + JSON.stringify(out));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'rgb(100, 50, 150)',
    '1',
    'rgb(0, 128, 0)',
    'rgb(100, 50, 150)',
  ]);
});

test("a ::first-line's and a ::first-letter's animations run, of what applies to them alone", async () => {
  // WPT's css-pseudo/first-line-animate and first-letter-animate
  const page = await scriptedPage(
    `<style>p::first-line { color: black } p::first-letter { color: black }
    #b::first-letter { animation: a 2s -1s paused linear }
    @keyframes a { from { color: rgb(0, 100, 200); opacity: 0 }
      to { color: rgb(200, 0, 100); opacity: 1 } }</style>
    <p id="a">text</p><p id="b">text</p><script>
    var a = document.getElementById('a');
    var out = [];
    for (var pseudo of ['::first-line', '::first-letter']) {
      var run = a.animate(
        [{ color: 'rgb(0, 100, 200)', transform: 'translateX(0px)' },
         { color: 'rgb(200, 0, 100)', transform: 'translateX(100px)' }],
        { duration: 2000, delay: -1000, pseudoElement: pseudo });
      var style = getComputedStyle(a, pseudo);
      out.push(style.color, style.transform);
      run.cancel();
      out.push(style.color);
    }
    var b = getComputedStyle(document.getElementById('b'), '::first-letter');
    out.push(b.color, b.opacity);
    a.animate([{ textEmphasis: 'dot rgb(0, 100, 200)' },
      { textEmphasis: 'dot rgb(200, 0, 100)' }], { duration: 2000, delay: -1000 });
    out.push(getComputedStyle(a).textEmphasisColor);
    console.log('out ' + JSON.stringify(out));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  const half = ['rgb(100, 50, 150)', 'none', 'rgb(0, 0, 0)'];
  assert.deepEqual(out, [
    ...half,
    ...half,
    'rgb(100, 50, 150)',
    '0.5',
    'rgb(100, 50, 150)',
  ]);
});

test('a ::marker takes what applies to it alone, and runs its animations and transitions', async () => {
  // WPT's css-pseudo/parsing/marker-supported-properties and its
  // -in-animation twin: a layout or list property is the item's, and reads
  // its initial value on the marker
  const page = await scriptedPage(
    `<style>
    .p::marker { position: absolute; float: right; list-style-position: inside;
      opacity: 0.5; color: rgb(255, 0, 0); letter-spacing: 3px }
    .a::marker { animation: a 2s -1s paused linear }
    @keyframes a { from { color: rgb(0, 100, 200); opacity: 0.2 }
      to { color: rgb(200, 0, 100); opacity: 0.8 } }
    .t::marker { transition: color 2s -1s linear; color: rgb(0, 100, 200) }
    .t.to::marker { color: rgb(200, 0, 100) }
    </style>
    <ul><li id="p" class="p">p</li><li id="a" class="a">a</li><li id="t" class="t">t</li></ul>
    <script>
    var p = getComputedStyle(document.getElementById('p'), '::marker');
    var a = getComputedStyle(document.getElementById('a'), '::marker');
    var t = document.getElementById('t');
    var out = [p.position, p.float, p.listStylePosition, p.opacity, p.color,
      p.letterSpacing, a.color, a.opacity, getComputedStyle(t, '::marker').color];
    t.classList.add('to');
    out.push(getComputedStyle(t, '::marker').color);
    console.log('out ' + JSON.stringify(out));</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'static',
    'none',
    'outside',
    '1',
    'rgb(255, 0, 0)',
    '3px',
    'rgb(100, 50, 150)',
    '1',
    'rgb(0, 100, 200)',
    'rgb(100, 50, 150)',
  ]);
});

drawn(
  "a marker a script's animation colours is drawn in that colour",
  async () => {
    // WPT's css-pseudo/marker-animate-002: the item was built before the
    // script ran, and a marker is drawn in its item's box
    const page = await scriptedPage(
      `<ul style="margin: 0; padding-left: 40px; color: #000; font: 20px/30px sans-serif">
    <li id="i">x</li></ul><script>
    document.getElementById('i').animate(
      { color: ['#00ff00', '#00ff00'], opacity: [0.1, 0.1] },
      { pseudoElement: '::marker', duration: Infinity });
    console.log('out');</script>`,
    );
    await page.until('out');
    const green = (d: Uint8ClampedArray) => {
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 1] > 200 && d[i] < 80 && d[i + 2] < 80) n += 1;
      }
      return n;
    };
    let seen = 0;
    for (let turn = 0; turn < 50 && !seen; turn += 1) {
      await act(() => new Promise((go) => setImmediate(go)));
      seen = green(
        await pixelsIn(page.result.ctx, { x: 0, y: 0, width: 40, height: 30 }),
      );
    }
    page.result.unmount();
    assert.ok(seen > 0, 'the marker is drawn green');
  },
);

test('an animation of infinite duration holds its first frame', async () => {
  // its duration crosses to the host as JSON's null, which was refused,
  // and the animation drew nothing (WPT's marker-animate-002)
  const out = await inPage(
    `e.animate({ marginLeft: ['7px', '20px'] }, { duration: Infinity });
     return [getComputedStyle(e).marginLeft];`,
  );
  assert.deepEqual(out, ['7px']);
});

drawn(
  'an animation makes a stacking context while its active phase is ahead of it the way it plays',
  async (t) => {
    // the document's own frame is late, and the page's comes before it, as
    // on a busy machine: a hit test answers for the animations all the same
    const arm = animationClock.arm.bind(animationClock);
    t.mock.method(animationClock, 'arm', (step: () => void, ms: number) =>
      arm(step, ms + 1000),
    );
    // Web Animations 1, 5.6: a current effect acts as `will-change` naming
    // what it sets, and one played away from its active phase is not current
    const page = await scriptedPage(
      `<style>.c { position: relative; width: 50px; height: 20px }
       .c div { width: 50px; height: 20px } .o { position: absolute; top: 0 }</style>
     <div class="c"><div class="o"></div><div class="t"></div></div>
     <div class="c"><div class="o"></div><div class="t"></div></div>
     <div class="c"><div class="o"></div><div class="t"></div></div>
     <div class="c"><div class="o"></div><div class="t"></div></div><script>
     [[500, 1], [500, -1], [2500, 1], [2500, -1]].forEach(function (at, i) {
       var a = document.querySelectorAll('.t')[i].animate([{ opacity: 1 }, { opacity: 1 }],
         { duration: 1000, delay: 1000, endDelay: 1000 });
       a.pause();
       a.currentTime = at[0];
       a.playbackRate = at[1];
     });
     requestAnimationFrame(function () {
       console.log('out ' + [10, 30, 50, 70].map(function (y) { return document.elementFromPoint(10, y).className; }));
     });
     </script>`,
    );
    assert.equal(await page.until('out'), 't,o,o,t');
  },
);

test("an animation its style took away runs as a script's own once the page plays it", async () => {
  // CSS Animations 2, 4.1: with no owning element it is a script's, drawn
  // by the keyframes it had, and told its end. WPT's content-visibility-
  // animation-in-auto-subtree and animation-display-lock
  const page = await scriptedPage(
    `<style>@keyframes w { from { opacity: 0.25 } to { opacity: 0.75 } }
     .run { animation: w 20s linear }</style><div id="t" class="run">x</div><script>
     onload = async function () {
       var a = t.getAnimations()[0], css = 0;
       t.addEventListener('animationend', function () { css += 1; });
       t.className = '';
       var gone = a.finished; // taken before anything tells it of the change
       var out = [t.getAnimations().length, a.playState];
       a.play();
       out.push(t.getAnimations()[0] === a, a.effect.getKeyframes().length);
       a.currentTime = 10000;
       out.push(getComputedStyle(t).opacity);
       a.currentTime = 19999;
       await gone;
       out.push(a.playState, css);
       console.log('out ' + out);
     };
     </script>`,
  );
  assert.equal(await page.until('out'), '0,idle,true,2,0.5,finished,0');
});

test('a transition goes on in what content-visibility hides, and finishes once shown', async () => {
  // CSS Containment 2, 4.1; WPT's animation-display-lock. It was listed by
  // no one there, which cancelled it as the page asked its state
  const page = await scriptedPage(
    `<style>#t { transition: opacity 10s linear }</style>
     <div id="c"><div id="t">x</div></div><script>
     onload = async function () {
       var frame = function () { return new Promise(function (r) { requestAnimationFrame(r); }); };
       await frame(); await frame();
       t.style.opacity = 0;
       var a = t.getAnimations()[0], done = 0;
       await a.ready;
       a.finished.then(function () { done = 1; });
       c.style.contentVisibility = 'hidden';
       a.currentTime = 9999;
       var out = [a.playState, t.getAnimations().length];
       await frame(); await frame(); await frame();
       out.push(done);
       c.style.contentVisibility = 'visible';
       await a.finished;
       out.push(a.playState);
       console.log('out ' + out);
     };
     </script>`,
  );
  assert.equal(await page.until('out'), 'running,1,0,finished');
});

test('an effect taken from a CSS animation keeps the frames its rule gives, and none made of a style', async () => {
  // WPT's KeyframeEffect-getKeyframes-non-css-animation
  const page = await scriptedPage(
    `<style>@keyframes w { to { opacity: 0.5 } }</style>
     <div id="t" style="animation: w 100s"></div>
     <div id="u" style="animation: w 100s"></div><script>
     onload = function () {
       var out = [];
       var a = t.getAnimations()[0], effect = a.effect;
       out.push(effect.getKeyframes().length);
       var own = new Animation(effect);
       out.push(a.effect === null, own.effect.getKeyframes().length,
         effect.getTiming().duration);
       var b = u.getAnimations()[0], kept = b.effect;
       b.effect = null;
       b.effect = kept;
       out.push(kept.getKeyframes().length, kept.getKeyframes()[0].opacity);
       var hidden = document.createElement('div');
       hidden.style.animation = 'w 100s';
       document.body.append(hidden);
       var c = hidden.getAnimations()[0];
       hidden.style.display = 'none';
       out.push(c.effect.getKeyframes().length);
       console.log('out ' + out);
     };</script>`,
  );
  assert.equal(await page.until('out'), '2,true,1,100000,1,0.5,1');
});

test('a CSS animation given an element of another document has its own document’s frames there, and one in skipped content its implicit one', async () => {
  // WPT's css-animations/KeyframeEffect-getKeyframes-cross-document
  const page = await scriptedPage(
    '<style>@keyframes k { to { background-color: currentcolor } }</style>' +
      '<div id="o"><p id="p" style="color:rgb(0,0,255);animation:k 9s"></p></div>' +
      '<iframe id="f" srcdoc="<p id=q style=color:rgb(1,2,3)></p>"></iframe>' +
      '<script>onload = function () {' +
      ' var e = p.getAnimations()[0].effect, r = [];' +
      ' var g = function () { var k = e.getKeyframes();' +
      '  r.push(k.length, k[k.length - 1].backgroundColor) };' +
      ' o.style.contentVisibility = "hidden"; p.style.color = "rgb(4,5,6)"; g();' +
      ' e.target = f.contentDocument.getElementById("q"); g();' +
      ' e.target.style.color = "rgb(7,8,9)"; g();' +
      ' console.log("got " + r.join("|")) }</script>',
  );
  assert.equal(
    await page.until('got'),
    '2|rgb(4, 5, 6)|2|rgb(1, 2, 3)|2|rgb(7, 8, 9)',
  );
});

test('a scroll-driven animation out of the page’s view is where the last frame’s scroll has it', async () => {
  // WPT's scroll-animations/css/scroll-timeline-range-animation: an element
  // no frame showed a change of waits for its next, and one a scroll drives
  // has no frame but the scroll's
  const page = await scriptedPage(
    '<style>@keyframes z { from { z-index: 0; color: red } to { z-index: 100; color: blue } }' +
      '#s { overflow-y: scroll; width: 200px; height: 200px; scroll-timeline: --t }' +
      '#t { margin: 800px 0; width: 100px; height: 100px; z-index: -1; animation: z auto linear both;' +
      ' animation-timeline: --t; animation-range: 10% 100% }</style><div id="s"><div id="t"></div></div><script>' +
      `addEventListener('animationend', () => {}); // whose frames are never skipped
     var s = document.getElementById('s'), t = document.getElementById('t'), r = [];
     var frame = async () => { await new Promise(requestAnimationFrame); };
     (async () => {
       for (const [y, fill] of [[150, 'both'], [825, 'both'], [1500, 'both'], [140, 'initial']]) {
         t.style.animationFillMode = fill;
         await frame(); await Promise.all(t.getAnimations().map((a) => a.ready)); s.scrollTop = y; await frame();
         r.push(getComputedStyle(t).zIndex);
       }
       console.log('out ' + r);
     })();</script>`,
    5000,
    {},
    1,
    '<!doctype html>',
    {},
    {},
    true,
  );
  assert.equal(await page.until('out'), '0,50,100,-1');
  page.result.unmount();
});
