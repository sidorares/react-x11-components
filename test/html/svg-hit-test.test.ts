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
