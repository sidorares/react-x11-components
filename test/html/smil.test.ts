// SMIL in a drawing (src/html/scripts/smil.ts): `<animate>`, `<set>`,
// `<animateTransform>` and `<animateMotion>` on the document's timeline,
// which `pauseAnimations()` and `setCurrentTime()` drive, read back through
// an attribute's `animVal`, `getComputedStyle()`, `getBBox()` and `getCTM()`,
// and the begin, repeat and end events. WPT's `svg/animations/` holds the
// rest; what each case expects is what Chromium answers.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup, waitForPixel } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** What a page's script logs as `out …` once its `load` is told, with the
 *  drawing's timeline paused at 0. */
async function atLoad(svg: string, code: string): Promise<unknown> {
  const page = await scriptedPage(
    `<svg id="root" width="200" height="100">${svg}</svg>
     <script>addEventListener('load', function () {
       var root = document.getElementById('root');
       root.pauseAnimations();
       var at = function (t) { root.setCurrentTime(t); };
       var $ = function (id) { return document.getElementById(id); };
       Promise.resolve().then(function () { ${code} }).then(
         function (v) { console.log('out ' + JSON.stringify(v)); },
         function (e) { console.log('out ' + JSON.stringify(String(e))); });
     });</script>`,
  );
  const out = JSON.parse(
    await page.until('out ').catch((e) => {
      throw new Error(page.logs.join('\n') || String(e));
    }),
  );
  page.result.unmount();
  return out;
}

test('an animate sets an attribute through its animVal, frozen at its end', async () => {
  const out = await atLoad(
    `<rect id="r" width="100" height="10">
       <animate attributeName="width" from="100px" to="5cm" dur="4s" fill="freeze"/>
     </rect>`,
    `var r = $('r'), out = [];
     [0, 2, 3.999, 5].forEach(function (t) {
       at(t); out.push(Math.round(r.width.animVal.value * 10) / 10);
     });
     out.push(r.width.baseVal.value, r.getAttribute('width'));
     return out;`,
  );
  assert.deepEqual(out, [100, 144.5, 189, 189, 100, '100']);
});

test('a by animation adds to what is under it, and a later one goes over it', async () => {
  const out = await atLoad(
    `<rect id="r" width="10" height="100">
       <animate attributeName="width" fill="freeze" by="40" begin="0s" dur="4s"/>
       <animate attributeName="width" additive="replace" fill="freeze" by="50" begin="5s" dur="4s"/>
     </rect>`,
    `var r = $('r'), out = [];
     [2, 4, 7, 9].forEach(function (t) { at(t); out.push(r.width.animVal.value); });
     return out;`,
  );
  assert.deepEqual(out, [30, 50, 75, 100]);
});

test('a drawing whose animations go on is drawn as they have it, however often it was drawn before', async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // a raster of it was found under the text it was read from, which says
  // nothing of its animations, and stood for it from then on
  const page = await scriptedPage(
    `<style>body{margin:0}</style>
     <svg id="root" width="200" height="60" style="display:block">
       <rect id="r" width="60" height="60" fill="yellow">
         <animate attributeName="x" from="0" to="100" dur="100s"/>
         <set attributeName="fill" to="green" begin="50s"/>
       </rect></svg>
     <script>addEventListener('load', function () {
       var root = document.getElementById('root'), t = 0;
       root.pauseAnimations();
       (function step() {
         root.setCurrentTime(t < 6 ? t : 60);
         if (t++ < 9) setTimeout(step, 40); else console.log('out');
       })();
     });</script>`,
  );
  await page.until('out');
  await waitForPixel(page.result.ctx, 90, 30, '#008000');
  page.result.unmount();
});

test('an invalid value leaves the attribute as it was', async () => {
  const out = await atLoad(
    `<rect id="r" width="100" height="100" fill="green">
       <animate attributeName="fill" from="gr   een" to="red" dur="3s" fill="freeze"/>
       <animate attributeName="width" dur="4s" by="200   px"/>
     </rect>`,
    `var r = $('r'); at(2);
     return [getComputedStyle(r).fill, r.width.animVal.value];`,
  );
  assert.deepEqual(out, ['rgb(0, 128, 0)', 100]);
});

test('a set and a colour animation are what a computed style reads, inherited too', async () => {
  const out = await atLoad(
    `<g id="g" fill="red">
       <set attributeName="fill" to="blue" begin="1s" dur="2s"/>
       <rect id="r" width="10" height="10"/>
     </g>
     <rect id="c" width="10" height="10" fill="#000">
       <animate attributeName="fill" from="#000" to="#fff" dur="2s"/>
     </rect>`,
    `var out = [];
     [0.5, 1.5, 3.5].forEach(function (t) {
       at(t);
       out.push(getComputedStyle($('g')).fill, getComputedStyle($('r')).fill);
     });
     at(1); out.push(getComputedStyle($('c')).fill);
     return out;`,
  );
  assert.deepEqual(out, [
    'rgb(255, 0, 0)',
    'rgb(255, 0, 0)',
    'rgb(0, 0, 255)',
    'rgb(0, 0, 255)',
    'rgb(255, 0, 0)',
    'rgb(255, 0, 0)',
    'rgb(128, 128, 128)',
  ]);
});

test('a paint in currentColor reads the colour an animation of color has come to', async () => {
  const out = await atLoad(
    `<rect id="r" width="10" height="10" fill="currentColor" color="red">
       <animate attributeName="color" from="red" to="green" dur="3s" fill="freeze"/>
     </rect>
     <rect id="s" width="10" height="10" style="stroke: currentcolor" color="#000">
       <animate attributeName="color" from="#000" to="#fff" dur="2s"/>
     </rect>
     <rect id="b" width="10" height="10" color="#000">
       <animate attributeName="color" from="#000" to="#fff" dur="2s"/>
     </rect>`,
    `var out = [];
     at(1.5);
     out.push(getComputedStyle($('r')).fill);
     at(1);
     out.push(getComputedStyle($('s')).stroke, getComputedStyle($('b')).fill);
     return out;`,
  );
  assert.deepEqual(out, [
    'rgb(128, 64, 0)',
    'rgb(128, 128, 128)',
    'rgb(0, 0, 0)',
  ]);
});

test('animateMotion moves what getBBox and getCTM read', async () => {
  const out = await atLoad(
    `<rect id="r" width="10" height="10">
       <animateMotion path="M0,0 L100,0" dur="4s" fill="freeze"/>
     </rect>`,
    `var out = [];
     [0, 2, 5].forEach(function (t) {
       at(t); out.push($('root').getBBox().x, $('r').getCTM().e);
     });
     return out;`,
  );
  assert.deepEqual(out, [0, 0, 50, 50, 100, 100]);
});

test("a discrete animateMotion jumps between a path's own points, and a repeat adds where it ends", async () => {
  const out = await atLoad(
    `<rect id="p" width="10" height="10">
       <animateMotion calcMode="discrete" dur="4s" fill="freeze"
         path="M0,0 L100,0 L100,100 L0,100"/>
     </rect>
     <rect id="k" width="10" height="10">
       <animateMotion calcMode="discrete" dur="4s" fill="freeze"
         path="M0,0 L100,0 L100,100" keyTimes="0;0.25;1"/>
     </rect>
     <rect id="a" width="10" height="10">
       <animateMotion path="M 100 100 L 100 100" dur="2s"
         repeatCount="2" accumulate="sum" fill="freeze"/>
     </rect>
     <rect id="j" width="10" height="10">
       <animateMotion calcMode="discrete" dur="4s" fill="freeze"
         from="0,0" to="200,100 junk"/>
     </rect>`,
    `var out = [];
     var xy = function (id) { var m = $(id).getCTM(); return m.e + ',' + m.f; };
     [0.5, 1.5, 2.5, 3.5].forEach(function (t) { at(t); out.push(xy('p')); });
     [0.5, 1, 3, 4].forEach(function (t) { at(t); out.push(xy('k')); });
     [1, 2, 4].forEach(function (t) { at(t); out.push(xy('a')); });
     at(3); out.push(xy('j'));
     return out;`,
  );
  assert.deepEqual(out, [
    '0,0',
    '100,0',
    '100,100',
    '0,100',
    '0,0',
    '100,0',
    '100,0',
    '100,100',
    '100,100',
    '200,200',
    '200,200',
    '0,0',
  ]);
});

test('an mpath follows the animated geometry of what it names', async () => {
  const out = await atLoad(
    `<line id="l" x2="500" display="none">
       <set attributeName="x2" to="100" begin="1s" fill="freeze"/>
     </line>
     <rect id="r" width="10" height="10">
       <animateMotion dur="4s" fill="freeze"><mpath href="#l"/></animateMotion>
     </rect>`,
    `var out = [];
     [0.5, 2].forEach(function (t) { at(t); out.push($('r').getCTM().e); });
     return out;`,
  );
  assert.deepEqual(out, [62.5, 50]);
});

test('seeking tells what began and ended, and nothing it passed over', async () => {
  const out = await atLoad(
    `<set id="a" attributeName="fill" to="green" begin="5s" dur="1s" repeatCount="2" fill="freeze"/>
     <set id="b" attributeName="fill" to="green" begin="9s" dur="11s"/>`,
    `var seen = [];
     ['a', 'b'].forEach(function (id) {
       ['beginEvent', 'repeatEvent', 'endEvent'].forEach(function (type) {
         $(id).addEventListener(type, function () { seen.push(id + ' ' + type); });
       });
     });
     var wait = function () { return new Promise(function (go) { setTimeout(go, 50); }); };
     at(10);
     return wait().then(function () {
       seen.push('|'); at(5.5); return wait();
     }).then(function () { return seen; });`,
  );
  assert.deepEqual(out, ['b beginEvent', '|', 'b endEvent', 'a beginEvent']);
});

test('a repeatCount past what a double holds is unspecified, and the animation ends', async () => {
  const out = await atLoad(
    `<rect width="10" height="10">
       <animate id="a" attributeName="width" from="10" to="20" dur="1s" fill="freeze" repeatCount="1${'0'.repeat(310)}"/>
     </rect>`,
    `var seen = [];
     $('a').addEventListener('endEvent', function () { seen.push('end'); });
     var wait = function () { return new Promise(function (go) { setTimeout(go, 50); }); };
     at(0.5);
     return wait().then(function () { at(5); return wait(); }).then(function () { return seen; });`,
  );
  assert.deepEqual(out, ['end']);
});

test('the timing methods answer for the interval', async () => {
  const out = await atLoad(
    `<rect><animate id="a" attributeName="x" from="0" to="10" begin="2s" dur="3s"/></rect>`,
    `var a = $('a'), out = [a.getStartTime(), a.getSimpleDuration()];
     at(3); out.push(a.getCurrentTime(), $('root').animationsPaused());
     try { $('root').setCurrentTime(NaN); } catch (e) { out.push(e.name); }
     return out;`,
  );
  assert.deepEqual(out, [2, 3, 3, true, 'TypeError']);
});

test('currentColor and inherit are what the element and its parent compute', async () => {
  const out = await atLoad(
    `<rect id="r" width="10" height="10" fill="red" color="green">
       <animate attributeName="fill" from="red" to="currentColor" dur="3s" fill="freeze"/>
     </rect>
     <g fill="green">
       <rect id="i" width="10" height="10" fill="red">
         <animate attributeName="fill" from="red" to="inherit" dur="3s" fill="freeze"/>
       </rect>
     </g>`,
    `at(1.5);
     return [getComputedStyle($('r')).fill, getComputedStyle($('i')).fill,
             getComputedStyle($('r')).color];`,
  );
  assert.deepEqual(out, [
    'rgb(128, 64, 0)',
    'rgb(128, 64, 0)',
    'rgb(0, 128, 0)',
  ]);
});

test("an event named `end` runs no `onend`, which is `endEvent`'s", async () => {
  const out = await atLoad(
    `<rect><animate id="a" attributeName="x" from="0" to="1" dur="1s" onend="window.ran = (window.ran || 0) + 1"/></rect>`,
    `var a = $('a');
     a.dispatchEvent(new Event('end'));
     var seen = [window.ran || 0, typeof a.onend];
     var wait = function () { return new Promise(function (go) { setTimeout(go, 50); }); };
     at(0.5);
     return wait().then(function () {
       a.onend = function () { seen.push('idl'); };
       at(2);
       return wait();
     }).then(function () { seen.push(window.ran || 0); return seen; });`,
  );
  assert.deepEqual(out, [0, 'function', 'idl', 0]);
});

test("an inline drawing is drawn with what the page's SMIL sets, a use of an animated symbol in another drawing too", async (t) => {
  if (!FONTS) return t.skip('no font files for the in-process server');
  // WPT's svg/animations reftests: what a page's SMIL set was read back
  // through animVal, getComputedStyle and getCTM, and the drawing was drawn
  // at rest
  const page = await scriptedPage(
    `<svg width="20" height="20" style="display:block">
       <rect width="20" height="20" fill="#ff0000">
         <set attributeName="fill" to="#008000" begin="0s" fill="freeze"/>
       </rect>
     </svg>
     <svg width="20" height="20" style="display:block"><use href="#s"/></svg>
     <svg style="display:none"><symbol id="s">
       <rect width="20" height="20" fill="#ff0000">
         <set attributeName="fill" to="#008000" begin="0s" fill="freeze"/>
       </rect>
     </symbol></svg>`,
  );
  await waitForPixel(page.result.ctx, 10, 10, '#008000', {
    message: 'the set fill',
    tolerance: 2,
  });
  await waitForPixel(page.result.ctx, 10, 30, '#008000', {
    message: "the symbol's set fill, through the use",
    tolerance: 2,
  });
  page.result.unmount();
});

test('a to animation of what does not interpolate is what is under it for its first half, and one in an element conditional processing turns off runs nothing', async () => {
  // WPT's animate-display-to-none-001 and conditional-processing-01
  const out = await atLoad(
    `<rect id="g" width="100" height="10">
       <animate attributeName="display" to="none" begin="0s" dur="4s"/>
     </rect>
     <g systemLanguage="x-xl">
       <set href="#w" attributeName="width" begin="0s" to="0"/>
     </g>
     <rect id="w" width="100" height="10"/>`,
    `var out = [];
     [3, 1].forEach(function (t) {
       at(t); out.push(getComputedStyle($('g')).display);
     });
     out.push($('w').width.animVal.value);
     return out;`,
  );
  assert.deepEqual(out, ['none', 'inline', 100]);
});

test("an mpath follows the path its rules give it, over its attribute's", async () => {
  // WPT's svg/path/property/mpath.svg
  const out = await atLoad(
    `<style>#p { d: path("M20,50 h100") }</style><path id="p" d="M0 0V9"/>
     <circle id="c" r="5"><animateMotion dur="10s" keyPoints="0.5;0.5" keyTimes="0;1" calcMode="linear">
       <mpath href="#p"/></animateMotion></circle>`,
    `at(1); var m = $('c').getCTM(); return [m.e, m.f];`,
  );
  assert.deepEqual(out, [70, 50]);
});

test('animations that begin by each other go round, and a later one by either of them', async () => {
  // WPT's cyclic-syncbase, syncbase-after-removal and
  // correct-events-for-short-animations-with-syncbases: an element in the
  // middle of its own list was read as having no interval, so each of these
  // ran once
  const out = await atLoad(
    `<rect id="r" width="10" height="10">
       <set id="a" attributeName="x" to="100" begin="0; b.end" dur="1s"/>
       <set id="b" attributeName="y" to="100" begin="a.end" dur="1s"/>
       <set id="c" attributeName="width" to="100" begin="b.begin+0.25s" dur="0.5s"/>
     </rect>
     <rect id="q" width="10" height="10">
       <animate id="s" attributeName="width" from="10" to="20" begin="0s;s.end+10ms" dur="10ms" repeatCount="3"/>
       <set id="t" attributeName="height" to="1" begin="s.repeat(2)+1ms" end="t.begin+5ms"/>
     </rect>`,
    `var r = $('r'), q = $('q');
     var now = function (t) {
       at(t); return [r.x.animVal.value, r.y.animVal.value, r.width.animVal.value].join();
     };
     var start = function (t, id) { at(t); return Math.round($(id).getStartTime() * 1e3) / 1e3; };
     return [now(0.5), now(1.01), now(1.5), now(2.5), now(3.3), now(1.5),
             start(0.005, 's'), start(8.005, 's'), start(80.005, 's'), start(0.005, 's'),
             (at(0.023), q.height.animVal.value), (at(0.027), q.height.animVal.value),
             (at(40.023), q.height.animVal.value)];`,
  );
  assert.deepEqual(out, [
    '100,0,10',
    '0,100,10',
    '0,100,100',
    '100,0,10',
    '0,100,100',
    '0,100,100',
    0,
    8,
    80,
    0,
    1,
    10,
    1,
  ]);
});

test('an animation that begins by its own end is told of each time it does', async () => {
  const page = await scriptedPage(
    `<svg><rect width="10" height="10">
       <animate id="a" attributeName="width" from="50" to="100" begin="0s;a.end" dur="20ms"/>
     </rect></svg>
     <script>var n = 0;
       document.getElementById('a').addEventListener('beginEvent', function () {
         if (++n === 3) console.log('three');
       });</script>`,
  );
  await page.until('three');
  page.result.unmount();
});

test('an event a page dispatches in its onload begins what waits for it, no script having met the drawing', async () => {
  // WPT's beginevents-1 and use-instance-animate-event-base
  const page = await scriptedPage(
    `<svg><rect id="r" width="10" height="10">
       <animate begin="click" dur="10ms" fill="freeze" attributeName="width" from="1" to="7"/>
     </rect></svg>
     <script>window.onload = function () {
       var r = document.getElementById('r');
       r.firstElementChild.addEventListener('endEvent', function () {
         console.log('ended ' + r.width.animVal.value);
       });
       r.dispatchEvent(new Event('click'));
     };</script>`,
  );
  assert.equal(await page.until('ended '), '7');
  page.result.unmount();
});

test('an onbegin runs for any beginEvent, a page may dispatch one', async () => {
  const out = await atLoad(
    `<rect><animate id="a" attributeName="x" from="0" to="1" begin="9s" dur="1s" onbegin="window.seen = [event.type]" onbeginEvent="window.seen.push('no')"/></rect>`,
    `var a = $('a'), order = [];
     a.dispatchEvent(new Event('beginEvent'));
     a.onend = function (e) { order.push(this === a, e.type); };
     a.addEventListener('endEvent', function () { order.push('listener'); });
     a.dispatchEvent(new Event('endEvent'));
     a.dispatchEvent(new Event('end'));
     return window.seen.concat(order);`,
  );
  assert.deepEqual(out, ['beginEvent', true, 'endEvent', 'listener']);
});

test('a by animation of a keyword or of no path has no effect, and what cannot run between goes over at the middle', async () => {
  // WPT's non-additive-type-by-animation,
  // animate-path-from-by-animation-both-empty and svglengthlist-animation-3
  const out = await atLoad(
    `<filter id="f"><feConvolveMatrix id="c" preserveAlpha="false"><animate attributeName="preserveAlpha" by="true" dur="4s"/></feConvolveMatrix>
       <animate attributeName="filterUnits" by="userSpaceOnUse" dur="4s"/></filter>
     <path id="p" d="M 1 2 L 3 4"><animate attributeName="d" from="" by="" dur="4s"/></path>
     <text id="t" x="50"><animate attributeName="x" from="50" to="70 80" dur="4s"/></text>
     <marker id="m"><animate attributeName="orient" to="180deg" dur="4s"/></marker>
     <marker id="n"><animate attributeName="orient" from="auto" to="auto-start-reverse" dur="4s"/></marker>`,
    `var out = [];
     [1, 2, 3].forEach(function (t) {
       at(t);
       out.push([$('c').preserveAlpha.animVal, $('f').filterUnits.animVal,
         getComputedStyle($('p')).d, $('t').x.animVal.numberOfItems,
         $('m').orientAngle.animVal.value, $('n').orientType.animVal].join('|'));
     });
     $('n').orientType.baseVal = SVGMarkerElement.SVG_MARKER_ORIENT_AUTO_START_REVERSE;
     out.push($('n').getAttribute('orient'));
     return out;`,
  );
  assert.deepEqual(out, [
    'false|2|path("M 1 2 L 3 4")|1|45|1',
    'false|2|path("M 1 2 L 3 4")|2|90|1',
    'false|2|path("M 1 2 L 3 4")|2|135|3',
    'auto-start-reverse',
  ]);
});

test('times past what a float holds stay resolved', async () => {
  // WPT's syncbase-offset-overflow
  const huge = `3${'0'.repeat(38)}s`;
  const out = await atLoad(
    `<animate id="a" attributeName="x" begin="${huge}" dur="1s"/>
     <animate id="b" attributeName="x" begin="a.begin+${huge}" dur="1s"/>
     <animate id="c" attributeName="x" begin="0s" dur="${huge}" repeatCount="2"/>
     <animate id="d" attributeName="x" begin="c.end" dur="1s"/>`,
    `return ['a', 'b', 'd'].map(function (id) { return isFinite($(id).getStartTime()); });`,
  );
  assert.deepEqual(out, [true, true, true]);
});

test("an animated class is the rules' and no attribute's", async () => {
  // WPT's attribute-value-unaffected-by-animation-001 and
  // smil-values-empty-segments
  const out = await atLoad(
    `<style>.on { fill: blue } .on + .next { fill: lime } .off { fill: red }</style>
     <rect id="a" class="off"><set attributeName="class" to="on" begin="1s" end="2s"/></rect>
     <rect id="b" class="next" fill="black"/>
     <rect id="c"><animate attributeName="class" values="on;;off;" dur="3s" begin="0s" calcMode="discrete" fill="freeze"/></rect>`,
    `var now = function (t) {
       at(t);
       return ['a', 'b', 'c'].map(function (id) { return getComputedStyle($(id)).fill; }).join(' ');
     };
     return [now(0.5), now(1.5), $('a').getAttribute('class'), $('a').className.baseVal,
             $('a').className.animVal, $('c').hasAttribute('class'), now(2.5), now(0.5)];`,
  );
  assert.deepEqual(out, [
    'rgb(255, 0, 0) rgb(0, 0, 0) rgb(0, 0, 255)',
    'rgb(0, 0, 255) rgb(0, 255, 0) rgb(0, 0, 0)',
    'off',
    'off',
    'on',
    false,
    'rgb(255, 0, 0) rgb(0, 0, 0) rgb(255, 0, 0)',
    'rgb(255, 0, 0) rgb(0, 0, 0) rgb(0, 0, 255)',
  ]);
});

test('a repeat between a seek and the update that comes after it is told of', async () => {
  // an update comes when the page's task is over, however long after the
  // seek that is: taken for part of the seek, the repeat at 2 was told to
  // nobody, and the page waited for the one at 4 (WPT's
  // repeat-iteration-event-006, one run in five)
  const out = await atLoad(
    `<rect id="r" width="1" height="1">
       <animate id="a" attributeName="width" to="9" dur="2s" repeatCount="4"/>
       <set id="s" attributeName="height" to="5" begin="a.repeat(1)"/>
     </rect>`,
    `var out = [];
     ['a', 's'].forEach(function (id) {
       ['beginEvent', 'repeatEvent', 'endEvent'].forEach(function (type) {
         $(id).addEventListener(type, function (e) {
           out.push(id + ' ' + type + ' ' + e.detail);
         });
       });
     });
     root.unpauseAnimations();
     return new Promise(function (go) { setTimeout(go, 50); }).then(function () {
       out.push('sought');
       at(1.99);
       var from = performance.now();
       while (performance.now() - from < 30) {}
       return new Promise(function (go) { setTimeout(go, 50); });
     }).then(function () { return out.slice(out.indexOf('sought')); });`,
  );
  assert.deepEqual(out, ['sought', 's beginEvent 0', 'a repeatEvent 1']);
});

test('an event before the document has loaded is after the one before it', async () => {
  const page = await scriptedPage(
    `<svg><circle id="c" r="5" fill="#f00">
       <set attributeName="fill" to="#0f0" begin="mouseover"/>
       <set attributeName="fill" to="#00f" begin="mouseout"/>
     </circle></svg>
     <script>
       var c = document.getElementById('c'), out = [document.readyState];
       ['mouseover', 'mouseout', 'mouseover', 'mouseout'].forEach(function (type) {
         c.dispatchEvent(new Event(type));
         out.push(getComputedStyle(c).fill);
       });
       console.log('out ' + JSON.stringify(out));
     </script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('out ')), [
    'loading',
    'rgb(0, 255, 0)',
    'rgb(0, 0, 255)',
    'rgb(0, 255, 0)',
    'rgb(0, 0, 255)',
  ]);
  page.result.unmount();
});

test('an animation is none the worse for its attributeType, a unit on its rotate or a sum for its by', async () => {
  const out = await atLoad(
    `<polygon id="p" points="1 0 2 0"><set attributeName="points" attributeType="CSS" to="3 0 4 0"/></polygon>
     <rect id="m"><animateMotion from="0,0" to="200,0" rotate="45deg" fill="freeze" dur="4s"/></rect>
     <rect id="b" width="10"><animate attributeName="width" by="calc(4% + 8px)" dur="4s"/></rect>
     <rect id="c" width="9"><animateMotion path="M100,100c0,200 200,200 200,0" rotate="auto" dur="4s" fill="freeze"/></rect>`,
    `var out = [];
     at(2);
     out.push($('p').animatedPoints.getItem(0).x, $('m').getCTM().a, $('b').width.animVal.value);
     at(4);
     var c = $('c').getCTM();
     out.push(Math.round(c.a * 1000) / 1000 + 0, Math.round(c.b * 1000) / 1000);
     return out;`,
  );
  assert.deepEqual(out, [3, 1, 18, 0, -1]);
});

test('a path animation runs to a path up to its error, and to what its parent computes', async () => {
  const out = await atLoad(
    `<path id="e" d="M 4 4 L 6 4"><animate attributeName="d" from="M 0 0 L 9 9" to="ERROR" dur="4s" fill="freeze"/></path>
     <g style="d: path('M0,50h100')"><path id="i"><animate attributeName="d" values="M0,50h50; inherit" dur="4s" fill="freeze"/></path></g>
     <svg id="v" viewBox="0 0 100 100"><animate attributeName="viewBox" from="0 0 100 100" to="50 50 50 50," dur="4s"/></svg>`,
    `at(2);
     return [getComputedStyle($('e')).d, getComputedStyle($('i')).d, $('v').viewBox.animVal.x];`,
  );
  assert.deepEqual(out, ['none', 'path("M 0 50 H 75")', 0]);
});

test('a seek to before an interval takes back what a script began, and accessKey() begins nothing', async () => {
  const out = await atLoad(
    `<rect id="r"><animate id="a" attributeName="x" from="30" to="90" dur="3s" begin="indefinite" fill="freeze"/>
       <set id="k" attributeName="width" to="20" begin="accessKey(a)"/></rect>`,
    `var a = $('a'), out = [];
     at(1); a.beginElement(); out.push(a.getStartTime());
     at(2); a.beginElement(); at(3); out.push(a.getStartTime());
     at(2.5); out.push(a.getStartTime());
     at(0); try { a.getStartTime(); } catch (e) { out.push(e.name); }
     window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
     $('r').dispatchEvent(new Event('accessKey(a)'));
     try { $('k').getStartTime(); } catch (e) { out.push(e.name); }
     return out;`,
  );
  assert.deepEqual(out, [1, 2, 2, 'InvalidStateError', 'InvalidStateError']);
});

test('an animation put back while it repeats goes on telling its repeats', async () => {
  const out = await atLoad(
    `<animate id="a" attributeName="visibility" to="visible" begin="0s" dur="2s" repeatCount="4"/>
     <rect id="r" fill="red"><set attributeName="fill" to="lime" begin="a.repeat(3)"/></rect>`,
    `root.unpauseAnimations(); at(4.5);
     var a = $('a'); a.remove(); a = root.appendChild(a.cloneNode());
     var told = new Promise(function (go) { a.addEventListener('repeatEvent', function (e) { go(e.detail); }); });
     at(5.999);
     return told.then(function (n) {
       return new Promise(requestAnimationFrame).then(function () { return [n, getComputedStyle($('r')).fill]; });
     });`,
  );
  assert.deepEqual(out, [3, 'rgb(0, 255, 0)']);
});

test('an animation of pathLength is read as the property it presents', async () => {
  const out = await atLoad(
    `<path id="p" d="M0,0 L100,0" pathLength="100"><animate attributeName="pathLength" from="100" to="200" dur="4s" fill="freeze"/></path>`,
    `var out = [];
     [0, 1, 4].forEach(function (t) { at(t); out.push(getComputedStyle($('p')).getPropertyValue('path-length')); });
     return out;`,
  );
  assert.deepEqual(out, ['100px', '125px', '200px']);
});

test('an animation of xlink:href moves nothing of an element with an href, and the href of one without', async () => {
  const out = await atLoad(
    `<a id="a" href="#x"><set attributeName="xlink:href" to="#to"/></a>
     <a id="b" xlink:href="#x"><set attributeName="xlink:href" to="#to"/></a>`,
    `at(1); return [$('a').href.animVal, $('b').href.animVal];`,
  );
  assert.deepEqual(out, ['#x', '#to']);
});
