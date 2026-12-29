// <Html scripts> — Layout Instability 1: what a page that observes
// `layout-shift` is told moved, and that a page that does not costs nothing.
// WPT's layout-instability/ holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { HtmlViewNode } from '../../src/html/node.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED && FONTS ? nodeTest : nodeTest.skip;

const FRAMES =
  'function frames(n) { return new Promise(function (go) { (function f() { if (n-- <= 0) setTimeout(go, 60); else requestAnimationFrame(f); })(); }); }';

/** Runs each step two frames apart and logs the shifts each brought, as
 *  `share of the viewport`x`how far`, its sources after it. */
const page = (body: string, steps: string[]): string =>
  `${body}<script>${FRAMES}
    var got = [];
    new PerformanceObserver(function (l) { got.push.apply(got, l.getEntries()); }).observe({ type: 'layout-shift' });
    (async function () {
      await frames(3); got = [];
      var out = [];
      var steps = [${steps.map((s) => `function () { ${s} }`).join(',')}];
      for (var i = 0; i < steps.length; i++) {
        steps[i](); await frames(3);
        out.push(got.map(function (e) {
          return e.value.toFixed(4) + ' ' + e.sources.map(function (s) {
            var r = function (q) { return [q.x, q.y, q.width, q.height].join('/'); };
            return (s.node ? s.node.id || s.node.nodeName : null) + ' ' + r(s.previousRect) + '>' + r(s.currentRect);
          }).join('+');
        }).join(';'));
        got = [];
      }
      console.log('out ' + JSON.stringify(out));
    })();
  </script>`;

const score = (area: number, distance: number): string =>
  ((area / (200 * 120)) * (distance / 200)).toFixed(4);

test('a box layout moves is a shift, and a scroll, a transform and what makes up for one are none', async () => {
  const doc = await scriptedPage(
    page(
      `<div id="b" style="position:relative;width:100px;height:40px;background:red"><i id="in" style="display:block;width:10px;height:10px"></i></div>
       <div style="height:900px"></div>`,
      [
        "b.style.top = '20px'",
        "b.style.transform = 'translateY(30px)'",
        "b.style.top = '50px'; b.style.transform = ''",
        'scrollTo(0, 10)',
        "b.style.top = '52px'",
        "b.style.visibility = 'hidden'; b.style.top = '0'",
      ],
    ),
  );
  const out = JSON.parse((await doc.until('out ')) as string);
  assert.deepEqual(out, [
    `${score(100 * 60, 20)} b 0/0/100/40>0/20/100/40`,
    '',
    '',
    '',
    '',
    '',
  ]);
});

test('lines of text shift one by one, and what is in a box that clips by what shows of it', async () => {
  const doc = await scriptedPage(
    page(
      `<div style="line-height:20px;width:200px">one<br><b id="s" style="display:inline-block;width:0;height:10px"></b>two<br>three</div>
       <div style="overflow:hidden;width:50px;height:60px"><p id="p" style="margin:0;position:relative;width:90px;height:20px;background:red"></p></div>`,
      ["s.style.width = '30px'", "p.style.top = '20px'"],
    ),
  );
  const [text, clipped] = JSON.parse((await doc.until('out ')) as string);
  assert.match(text, /^0\.\d+ .*#text 0\/20\/\d.*>30\/20\/\d/);
  assert.ok(!/#text 0\/(0|40)\//.test(text), text);
  assert.equal(clipped, `${score(50 * 40, 20)} p 0/60/50/20>0/80/50/20`);
});

test('a page that observes no layout shifts has none of its boxes looked at', async (t) => {
  let asked = 0;
  const { layoutShift } = HtmlViewNode.prototype;
  t.after(() => void (HtmlViewNode.prototype.layoutShift = layoutShift));
  HtmlViewNode.prototype.layoutShift = function () {
    asked += 1;
    return layoutShift.call(this);
  };
  const doc = await scriptedPage(
    `<div id="b" style="position:relative;width:100px;height:40px;background:red"></div>
     <script>${FRAMES}
      new PerformanceObserver(function () {}).observe({ entryTypes: ['paint', 'longtask', 'element'] });
      frames(2).then(function () { b.style.top = '20px'; return frames(3); }).then(function () { console.log('out'); });
    </script>`,
  );
  await doc.until('out');
  assert.equal(asked, 0);
});
