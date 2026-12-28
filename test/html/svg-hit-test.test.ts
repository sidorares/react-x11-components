// What a point over an inline `<svg>` is over (src/html/scripts/svg-geometry.ts,
// `svgElementAt`): the shape drawn topmost there, by its fill and its stroke
// and its `pointer-events` (SVG 2, 15.6), a text's run, and the `<svg>` where
// it is over none. WPT's `svg/interact/scripted/` holds the rest; what each
// case expects is what Chromium answers.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test('elementFromPoint finds the shape drawn topmost, by fill, stroke and pointer-events', async () => {
  const page = await scriptedPage(
    `<svg width="200" height="100" style="display:block">
       <rect id="under" x="0" y="0" width="100" height="100" fill="blue"/>
       <g transform="translate(50 0)">
         <circle id="over" cx="25" cy="50" r="20" fill="green"/>
       </g>
       <rect id="hollow" x="120" y="10" width="60" height="60" fill="none" stroke="black" stroke-width="10"/>
       <rect id="ghost" x="0" y="80" width="40" height="20" fill="red" pointer-events="none"/>
     </svg>
     <script>addEventListener('load', function () {
       var at = function (x, y) {
         var el = document.elementFromPoint(x, y);
         return el ? (el.id || el.localName) : null;
       };
       console.log('out ' + JSON.stringify([
         at(75, 50), at(10, 10), at(150, 40), at(120, 40), at(20, 90), at(195, 95),
       ]));
     });</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, ['over', 'under', 'svg', 'hollow', 'under', 'svg']);
});

test('an ellipse’s stroke is hit where its outline closes, and an empty foreignObject is no part of its group’s box', async () => {
  // WPT's svg/interact/scripted/ellipse-hittest and
  // SVGGraphicsElement.getBBox-01
  const page = await scriptedPage(
    `<body style="margin:0"><svg width="200" height="100" style="display:block">
       <ellipse id="e" cx="50" cy="50" rx="30" ry="30" fill="none" stroke="red" stroke-width="20"/>
       <g id="g"><foreignObject/><rect x="100" y="5" width="10" height="20"/></g></svg>
     <script>addEventListener('load', function () {
       var b = document.getElementById('g').getBBox();
       console.log('out ' + JSON.stringify([document.elementFromPoint(90, 50).id, b.x, b.y, b.width, b.height]));
     });</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, ['e', 100, 5, 10, 20]);
});

test("a drawing's rounded corners are none of it", async () => {
  // WPT's svg/interact/scripted/svg-root-border-radius
  const page = await scriptedPage(
    `<body style="margin:0"><svg width="100" height="100" style="border-radius:50%;background:blue"></svg>
     <script>addEventListener('load', function () {
       var at = function (x, y) { return document.elementFromPoint(x, y).localName; };
       console.log('out ' + JSON.stringify([at(5, 5), at(95, 5), at(5, 95), at(50, 50)]));
     });</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, ['body', 'body', 'body', 'svg']);
});

test('elementsFromPoint lists every shape under the point, and a container only where pointer-events say so', async () => {
  // CSSOM View 6 (WPT's css/cssom-view/elementsFromPoint-svg and -svg-text):
  // the topmost shape alone was listed, with every container around it
  const page = await scriptedPage(
    `<style>.none { pointer-events: none } .hollow { fill: none }</style>
     <svg id="svg" width="200" height="100" style="display:block">
       <rect id="a" width="100" height="100" fill="blue"/>
       <rect id="none" width="100" height="100" class="none"/>
       <rect id="hollow" width="100" height="100" class="hollow"/>
       <g id="g"><rect id="b" x="10" y="10" width="40" height="40"/></g>
       <g id="boxed" pointer-events="bounding-box">
         <rect id="c" x="20" y="20" width="10" height="10"/>
         <rect id="d" x="60" y="20" width="10" height="10"/>
       </g>
       <text id="t" x="120" y="50" font-size="20">under<tspan id="s" x="120">over</tspan></text>
     </svg>
     <script>addEventListener('load', function () {
       var at = function (x, y) {
         return document.elementsFromPoint(x, y).map(function (el) { return el.id || el.localName; }).join(' ');
       };
       console.log('out ' + JSON.stringify([
         at(25, 25), at(12, 12), at(55, 25), at(125, 45), at(150, 90),
       ]));
     });</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  assert.deepEqual(out, [
    'c boxed b a svg body html',
    'b a svg body html',
    'boxed a svg body html',
    's t svg body html',
    'svg body html',
  ]);
});

/** What `at(x, y)` answers for each point once a page has loaded. */
async function hits(
  body: string,
  points: readonly (readonly [number, number])[],
): Promise<unknown> {
  const page = await scriptedPage(
    `${body}<script>addEventListener('load', function () {
       var at = function (p) {
         var el = document.elementFromPoint(p[0], p[1]);
         return el ? (el.id || el.localName) : null;
       };
       console.log('out ' + JSON.stringify(${JSON.stringify(points)}.map(at)));
     });</script>`,
  );
  const out = JSON.parse(await page.until('out'));
  page.result.unmount();
  return out;
}

test("a shape is hit where its rules draw it: their size, their stroke, their pointer-events and a zoom's", async () => {
  const body = `<style>
      #sized { width: 40px; height: 40px; x: 10px; fill: green }
      #stroked { fill: none; stroke: black; stroke-width: 20px }
      #passed { pointer-events: none }
      #kept { pointer-events: all; fill: none }
    </style>
    <svg width="200" height="100" style="display:block">
      <rect id="sized"/>
      <path id="stroked" d="M80 0V100"/>
      <rect id="passed" x="100" width="40" height="40"/>
      <rect id="kept" x="150" width="40" height="40"/>
    </svg>`;
  assert.deepEqual(
    await hits(body, [
      [30, 30],
      [5, 5],
      [72, 50],
      [110, 10],
      [170, 20],
    ]),
    ['sized', 'svg', 'stroked', 'svg', 'kept'],
  );
  const zoomed = `<svg width="60" height="50" style="display:block;zoom:2">
      <rect id="far" x="40" y="30" width="10" height="10"/></svg>`;
  assert.deepEqual(
    await hits(zoomed, [
      [90, 70],
      [45, 35],
    ]),
    ['far', 'svg'],
  );
});

test('what a clip path cuts away of a drawing is not hit, by a shape in any of its boxes or by a <clipPath>, clipped in its turn', async () => {
  const shapes = `<style>
      rect { width: 40px; height: 40px }
      #b { stroke: black; stroke-width: 20px }
    </style>
    <svg width="200" height="100" style="display:block">
      <rect id="a" x="0" y="0" style="clip-path:inset(10px) fill-box"/>
      <g style="clip-path:inset(5px) stroke-box">
        <rect id="b" x="70" y="20"/>
      </g>
    </svg>`;
  // `b`'s group is as large as what the rules size and stroke in it, from
  // 60,10 to 120,70, and its clip five in from that
  assert.deepEqual(
    await hits(shapes, [
      [20, 20],
      [5, 5],
      [67, 17],
      [62, 12],
      [113, 63],
    ]),
    ['a', 'svg', 'b', 'svg', 'b'],
  );
  const named = `<svg width="200" height="100" style="display:block">
      <clipPath id="half" clipPathUnits="objectBoundingBox">
        <rect width="0.5" height="1"/>
      </clipPath>
      <clipPath id="both" clip-path="url(#top)">
        <circle cx="150" cy="50" r="40"/>
      </clipPath>
      <clipPath id="top"><rect x="100" width="100" height="50"/></clipPath>
      <rect id="a" width="80" height="80" clip-path="url(#half)"/>
      <rect id="b" x="100" width="100" height="100" clip-path="url(#both)"/>
    </svg>`;
  assert.deepEqual(
    await hits(named, [
      [20, 40],
      [60, 40],
      [150, 30],
      [150, 70],
      [105, 5],
    ]),
    ['a', 'svg', 'b', 'svg', 'svg'],
  );
});

test('pointer-events: bounding-box hits all of a box, and a text by the paint of the element its characters are in', async () => {
  const body = `<svg width="200" height="100" style="display:block" font-size="20">
      <g id="group" pointer-events="bounding-box">
        <circle id="one" cx="20" cy="20" r="10"/>
        <circle cx="80" cy="80" r="10"/>
      </g>
      <text id="empty" x="110" y="40" fill="none">MMM</text>
      <text id="outer" x="110" y="90" fill="none"><tspan id="inner" fill="black">MMM</tspan></text>
    </svg>`;
  assert.deepEqual(
    await hits(body, [
      [50, 50],
      [120, 35],
      [120, 85],
    ]),
    ['group', 'svg', 'inner'],
  );
});

test("a shape's far edge is its own, in a drawing and in an image map", async () => {
  // where a box's right and bottom are not in it: #4670 took every point a
  // hair on for a box's sake (WPT's svg/interact/scripted/rect-hittest-002
  // and svg-pointer-events-bbox, and the-area-element/area-shape)
  const body = `<svg width="200" height="100" style="display:block">
      <rect id="a" x="20" y="20" width="60" height="40" fill="none" stroke="red" stroke-width="20"/>
      <circle id="b" cx="150" cy="50" r="30" pointer-events="bounding-box"/>
    </svg>
    <map name="m"><area id="tri" shape="poly" coords="10,10,30,10,10,30"></map>
    <img id="img" usemap="#m" style="display:block;width:100px;height:50px">`;
  assert.deepEqual(
    await hits(body, [
      [10, 10],
      [90, 10],
      [90, 70],
      [10, 70],
      [30, 30],
      [180, 80],
      [11, 111],
      [29, 111],
      [11, 129],
      [28, 128],
    ]),
    ['a', 'a', 'a', 'a', 'a', 'b', 'tri', 'tri', 'tri', 'img'],
  );
});

test('a shape with no area is under no point, however wide its stroke', async () => {
  // WPT's svg/shapes/scripted/disabled-shapes-not-hit
  const body = `<svg width="200" height="100" style="display:block" stroke="red" stroke-width="60">
      <rect id="a" x="40" y="50" width="0" height="10"/>
      <rect id="b" x="40" y="50" style="width: calc(-10px); height: 10px"/>
      <circle id="c" cx="40" cy="50" style="r: calc(-10px)"/>
      <ellipse id="d" cx="40" cy="50" style="rx: calc(-10px); ry: calc(-10px)"/>
      <rect id="e" x="140" y="50" width="1" height="1"/>
    </svg>`;
  assert.deepEqual(
    await hits(body, [
      [40, 50],
      [150, 50],
    ]),
    ['svg', 'e'],
  );
});

test("a dash's own ends are in the stroke, whatever the drawing is scaled by", async () => {
  // WPT's svg/shapes/scripted/stroke-dashes-hit-at-high-scale: 11 of 36 user
  // units across 600 pixels comes back a hair short of 11, and 10 of 10
  const body = `<svg viewBox="0 0 36 36" width="600" height="600" style="display:block" fill="none" stroke="red">
      <circle id="a" cx="6" cy="10" r="5" stroke-dasharray="10 21.4159"/>
    </svg>`;
  const at = (x: number, y: number): [number, number] => [
    (x * 600) / 36,
    (y * 600) / 36,
  ];
  assert.deepEqual(
    await hits(body, [
      at(11, 10),
      at(11, 9.9),
      at(8.7, 14.21),
      at(4.1, 14.63),
      at(3.74, 14.46),
    ]),
    ['a', 'svg', 'a', 'a', 'svg'],
  );
});
