// <Html scripts> — Long Tasks 1 and Element Timing 1, what a page's
// `PerformanceObserver` is told of a task that took 50 ms or more and of an
// element that asks to be timed, and the memory a host says the page uses.
// WPT's longtask-timing/, element-timing/ and measure-memory/ hold the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, RED_PNG, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;
const drawn = SCRIPTS_CONTAINED && FONTS ? nodeTest : nodeTest.skip;

const BUSY =
  'function busy(ms) { var end = performance.now() + ms; while (performance.now() < end); }';

test('a task of 50 ms is an entry of its page, buffered for an observer that comes after it, and a short one none', async () => {
  const page = await scriptedPage(
    `<script>${BUSY}
      setTimeout(function () {
        var from = performance.now();
        busy(5);
        // its microtasks are the task's as well
        Promise.resolve().then(function () { busy(60); });
        setTimeout(function () {
          new PerformanceObserver(function (list) {
            var e = list.getEntries().filter(function (e) { return e.startTime >= from - 5; });
            var a = e[0].attribution[0];
            console.log('out ' + [e.length, e[0].name, e[0].duration >= 60, Number.isInteger(e[0].duration),
              a.entryType, a.name, a.containerType, a.containerId === '', Object.isFrozen(e[0].attribution),
              e[0].toJSON().attribution[0] === a, performance.getEntriesByType('longtask').length].join());
          }).observe({ type: 'longtask', buffered: true });
        }, 30);
      }, 0);
    </script>`,
  );
  assert.equal(
    await page.until('out '),
    '1,self,true,true,taskattribution,unknown,window,true,true,true,0',
  );
});

test("a frame's long task is told to the documents around it, by whose it was", async () => {
  const observe = (who: string): string =>
    `new PerformanceObserver(function (list) { list.getEntries().forEach(function (e) {
      if (e.name === 'self') return; var a = e.attribution[0];
      top.postMessage('${who} ' + [e.name, a.containerType, a.containerId, a.containerName].join(), '*');
    }); }).observe({ type: 'longtask' });`;
  const page = await scriptedPage(
    `<script>${BUSY} var heard = [];
      onmessage = function (e) {
        if (e.data === 'ready') { frames[1].postMessage('go', '*'); return; }
        heard.push(e.data);
        if (heard.length === 2) console.log('out ' + heard.sort().join(' | '));
      };
      ${observe('page')}</script>
     <iframe srcdoc="<script>${observe('sibling').replace(/"/g, '&quot;')}</script>"></iframe>
     <iframe id="i" name="n" srcdoc="<script>${BUSY} onmessage = function () { busy(60); }; onload = function () { parent.postMessage('ready', '*'); };</script>"></iframe>`,
  );
  assert.equal(
    await page.until('out '),
    'page same-origin-descendant,iframe,i,n | sibling same-origin,window,,',
  );
});

drawn(
  'an element with an elementtiming is timed as it first shows its image and its text, and no other is',
  async () => {
    const page = await scriptedPage(
      `<p elementtiming="words" id="p" style="margin:0;width:50px">text</p>
     <p>other</p>
     <img id="i" src="a.png" style="display:block;width:20px;height:40px;margin-left:190px">
     <script>
      var out = [];
      document.getElementById('i').elementTiming = 'pic';
      new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (e) {
          var r = e.intersectionRect;
          out.push([e.name, e.identifier, e.id, e.url.split('/').pop(), e.element === document.getElementById(e.id),
            e.name === 'image-paint' ? [r.x, r.width, r.height, e.naturalWidth, e.naturalHeight, e.loadTime > 0].join('/') : r.width > 0,
            e.startTime === e.renderTime, e.toJSON().element === undefined].join());
        });
        if (out.length === 2) setTimeout(function () { console.log('out ' + out.sort().join(' | ')); }, 100);
      }).observe({ type: 'element', buffered: true });
    </script>`,
      5000,
      { 'https://example.test/a.png': RED_PNG },
    );
    assert.equal(
      await page.until('out '),
      'image-paint,pic,i,a.png,true,190/10/40/10/10/true,true,true | text-paint,words,p,,true,true,true,true',
    );
  },
);

test('measureUserAgentSpecificMemory is there only for a page a host isolates and measures', async () => {
  const headers: [string, string][] = [
    ['cross-origin-opener-policy', 'same-origin'],
    ['cross-origin-embedder-policy', 'require-corp'],
  ];
  const source =
    '<script>if (!performance.measureUserAgentSpecificMemory) console.log("out none");' +
    ' else performance.measureUserAgentSpecificMemory().then(function (r) { console.log("out " + JSON.stringify(r)); });</script>';
  const answer = async (scripts: Record<string, unknown>): Promise<string> => {
    const logs: string[] = [];
    const page = await scriptedPage(
      source,
      5000,
      {},
      1,
      undefined,
      {},
      {
        scripts: {
          log: (_: string, text: string) => logs.push(text),
          ...scripts,
        },
      },
    );
    const end = Date.now() + 5000;
    while (!logs.length && Date.now() < end) {
      await new Promise((go) => setTimeout(go, 5));
    }
    page.result.unmount();
    return logs.join();
  };
  const measureMemory = (): number => 1234;
  assert.equal(await answer({ headers, measureMemory }), 'out none');
  assert.equal(
    await answer({ headers, crossOriginIsolation: 'concrete' }),
    'out none',
  );
  const told = await answer({
    headers,
    measureMemory,
    crossOriginIsolation: 'concrete',
  });
  if (told === 'out none') return; // a runtime that isolates nothing (Bun)
  assert.deepEqual(JSON.parse(told.slice(4)), {
    bytes: 1234,
    breakdown: [
      { bytes: 1234, attribution: [], types: [] },
      { bytes: 0, attribution: [], types: [] },
    ],
  });
});

test("an element's timing takes a generated image for its own, an image button's image and not the text before it, and nothing in a shadow tree", async () => {
  const page = await scriptedPage(
    `<style>#g::before { content: url(https://example.test/a.png); display: block }</style>
     <div id=g elementtiming=g></div><input type=image id=b elementtiming=b src="https://example.test/b.png">
     <div id=host></div>
     <script>
       host.attachShadow({ mode: 'open' }).innerHTML = '<p id=s elementtiming=s>words</p>';
       setTimeout(function () {
         new PerformanceObserver(function (l) {
           console.log('out ' + l.getEntries().map(function (e) { return e.id + ' ' + e.name; }).sort());
         }).observe({ type: 'element', buffered: true });
       }, 300);
     </script>`,
    5000,
    {
      'https://example.test/a.png': RED_PNG,
      'https://example.test/b.png': RED_PNG,
    },
  );
  assert.equal(await page.until('out '), 'b image-paint,g image-paint');
});

test("an observer's first call says how many entries had no room, and no later one does", async () => {
  const page = await scriptedPage(
    `<div id=d style="font-size:2px;line-height:2px"></div><script>
       var calls = [];
       function say(n) { for (var i = 0; i < n; i++) { var p = document.createElement('div'); p.setAttribute('elementtiming', 'x'); p.style.cssText = 'float:left;width:4px'; p.textContent = 'x'; d.insertBefore(p, d.firstChild); } }
       say(152);
       setTimeout(function () {
         new PerformanceObserver(function (l, o, options) {
           calls.push(l.getEntries().length + ' ' + JSON.stringify(options));
           if (calls.length === 1) say(1); else console.log('out ' + calls.join(' | '));
         }).observe({ type: 'element', buffered: true });
       }, 400);
     </script>`,
  );
  assert.equal(
    await page.until('out '),
    '150 {"droppedEntriesCount":2} | 1 {}',
  );
});

test('what an element paints is timed as it shows: a first letter’s ground by its letter, an svg image by its drawing, a line of text by its glyphs, and a slide each time it comes', async () => {
  const page = await scriptedPage(
    `<style>#f::first-letter { background: url(https://example.test/a.png) } p { margin: 0; font-size: 10px; line-height: 30px }</style>
     <p id=f elementtiming=f>Words that go on</p>
     <svg width=30 height=20 style="display:block"><image id=v elementtiming=v href="https://example.test/b.png" width=60 height=60 /></svg>
     <p id=k elementtiming=k style="color:transparent;-webkit-text-stroke:1px red">stroked</p>
     <p id=c elementtiming=c style="display:none">slide</p>
     <script>
       var got = [], times = 0;
       new PerformanceObserver(function (l) {
         l.getEntries().forEach(function (e) {
           var r = e.intersectionRect;
           if (e.id === 'c') times += 1;
           else got.push(e.id + ' ' + e.name + ' ' + [r.y, r.width < 20, r.height < 30].join());
         });
         if (times === 2) console.log('out ' + got.sort().join('|'));
       }).observe({ type: 'element', buffered: true });
       var on = false;
       setInterval(function () { on = !on; c.style.display = on ? 'block' : 'none'; }, 60);
     </script>`,
    5000,
    {
      'https://example.test/a.png': RED_PNG,
      'https://example.test/b.png': RED_PNG,
    },
  );
  const out = await page.until('out ');
  const top = (id: string) =>
    Number(new RegExp(id + ' text-paint ([\\d.]+)').exec(out)?.[1]);
  assert.match(out, /f image-paint [\d.]+,true,true/);
  assert.match(out, /v image-paint 30,false,true/);
  // ten pixels of a thirty-pixel line, in its middle
  assert.ok(top('f') > 5 && top('k') > 55, out);
});

test('a timed element a page scrolls into view is told of, with nothing laid out', async () => {
  const page = await scriptedPage(
    `<div style="height:200px"></div><p elementtiming="p">words</p>
    <script>
      new PerformanceObserver(function (l) { console.log('got ' + l.getEntries()[0].identifier); }).observe({ type: 'element', buffered: true });
      onload = function () { scrollTo(0, document.scrollingElement.scrollHeight); };
    </script>`,
    5000,
    {},
    1,
    '<!doctype html>',
    {},
    {},
    true,
  );
  assert.equal(await page.until('got '), 'p');
});
