// A frame's document as the page around it has it: laid out at the frame's new
// size in the task that resized it, as a browser lays it out for the read, and
// its window's `load` heard by what the page listened with.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

for (const [how, inner] of [
  ['no realm of its own', ''],
  ['a realm of its own', '<script>var own = 1</script>'],
]) {
  test(`a frame of ${how} read in the task that resized it is laid out at its new size`, async () => {
    const page = await scriptedPage(
      `<iframe id="f" style="border:0;width:100px;height:40px" srcdoc='<style>body{margin:0;color:black}#c{container-type:inline-size;width:50%}#t{color:red}@container (min-width: 80px){#t{color:green}}@media (min-width: 150px){#m{color:green}}</style><div id="c"><div id="t">t</div></div><div id="m">m</div>${inner}'></iframe>
      <script>
        onload = function () {
          // once the frame's view is drawn, which is what lags its frame
          requestAnimationFrame(function () { requestAnimationFrame(function () {
            var w = f.contentWindow, doc = f.contentDocument;
            var el = function (id) { return doc.getElementById(id); };
            var read = function () {
              return [el('c').offsetWidth, el('t').getBoundingClientRect().width,
                w.getComputedStyle(el('t')).color, w.getComputedStyle(el('m')).color,
                w.getComputedStyle(el('c')).width].join(' ');
            };
            var out = [read()];
            f.style.width = '200px';
            out.push(read());
            f.style.width = '100px';
            out.push(read());
            console.log('out ' + JSON.stringify(out));
          }); });
        };
      </script>`,
    );
    const small = '50 50 rgb(255, 0, 0) rgb(0, 0, 0) 50px';
    assert.deepEqual(JSON.parse(await page.until('out')), [
      small,
      '100 100 rgb(0, 128, 0) rgb(0, 128, 0) 100px',
      small,
    ]);
  });
}

for (const [how, inner] of [
  ['no realm of its own', ''],
  ['a realm of its own', '<script>var own = 1</script>'],
]) {
  test(`a load listener on the window of a frame of ${how}, set before its document came, hears its load and no other document's`, async () => {
    const page = await scriptedPage(
      `<iframe id="f" srcdoc='<p>one</p>${inner}'></iframe>
      <script>
        var heard = [], w = f.contentWindow, loads = 0;
        w.addEventListener('load', function () { heard.push('listener'); });
        w.onload = function () { heard.push('handler'); };
        f.onload = function () {
          if (++loads === 1) f.srcdoc = '<p>two</p>';
          else console.log('out ' + heard.join(' '));
        };
      </script>`,
    );
    assert.equal(await page.until('out'), 'listener handler');
  });
}

test('a control of a frame of no size does what a script asks of it', async () => {
  // no window draws the frame's document (Acid3's test 43)
  const page = await scriptedPage(
    `<iframe id="f" style="width:0;height:0;border:0" srcdoc="<!DOCTYPE html><style>:checked{z-index:1;position:absolute}</style><input id=i type=checkbox><form id=r><input id=t value=was></form>"></iframe>
    <script>
      onload = function () {
        var doc = f.contentDocument, i = doc.getElementById('i'), t = doc.getElementById('t');
        var out = [];
        var say = function () { out.push(i.checked + ' ' + doc.defaultView.getComputedStyle(i).zIndex); };
        i.click(); say();
        i.checked = false; say();
        t.value = 'now'; out.push(t.value);
        doc.getElementById('r').reset(); out.push(t.value);
        console.log('out ' + out.join(','));
      };
    </script>`,
  );
  assert.equal(await page.until('out'), 'true 1,false auto,now,was');
});

test("a frame's visualViewport is where its document is scrolled to, and its onresize is called", async () => {
  const page = await scriptedPage(
    `<iframe id="f" style="width:100px;height:80px;border:0"></iframe>
    <script>
      onload = function () {
        var w = f.contentWindow, out = [];
        w.document.body.style.cssText = 'width:900px;height:900px';
        w.scrollTo(50, 70);
        out.push(w.visualViewport.pageLeft, w.visualViewport.pageTop, visualViewport.pageTop);
        w.visualViewport.onresize = function (e) {
          console.log('out ' + out.concat(e.type, w.visualViewport.width));
        };
        requestAnimationFrame(function () { f.style.width = '140px'; });
      };
    </script>`,
  );
  assert.equal(await page.until('out'), '50,70,0,resize,140');
});

for (const [how, sized] of [
  ['resized after a page read it', "read(); f.style.width = '200px';"],
  [
    'resized, read and resized again',
    "f.style.width = '300px'; read(); f.style.width = '200px';",
  ],
  [
    'resized, read and put back',
    "f.style.width = '300px'; read(); f.style.width = '100px';",
  ],
]) {
  test(`a frame ${how} is laid out at the size it has, with nothing read since`, async () => {
    // WPT's resize-observer/observer-in-cross-origin-frame: the size of the

    // is not what it was laid out as before
    const page = await scriptedPage(
      `<iframe id="f" style="border:0;width:100px;height:40px" srcdoc='<style>body{margin:0}#c{width:50vw}</style><div id="c">t</div><script>new ResizeObserver(function (e) { parent.postMessage(e[0].contentRect.width, "*"); }).observe(c)</script>'></iframe>
      <script>
        var frames = function (n, then) { n ? requestAnimationFrame(function () { frames(n - 1, then); }) : then(); };
        var read = function () { return f.contentDocument.getElementById('c').offsetWidth; };
        var last; onmessage = function (e) { last = e.data; };
        onload = function () { frames(2, function () {
          ${sized}
          frames(8, function () { console.log('out ' + last); });
        }); };
      </script>`,
    );
    assert.equal(await page.until('out'), how.endsWith('back') ? '50' : '100');
  });
}
