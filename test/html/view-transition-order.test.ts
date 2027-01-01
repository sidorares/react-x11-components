// <Html scripts>' view transitions, in the order they paint and to the
// pointer: the groups come in the order the document paints the elements
// they capture (CSS View Transitions 1, 7.4), a scope's `::view-transition`
// is drawn over all its scope holds (CSS View Transitions 2, 4), and a
// point over a captured element is whatever is behind it, or the
// transition's pseudo-element over it. WPT's `css/css-view-transitions/`
// `css-tags-paint-order*`, `scoped/paint-order` and the `hit-test*` tests
// hold the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, waitFor } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { FONTS, pixelsIn, renderScrolled, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED && FONTS ? nodeTest : nodeTest.skip;

/** The colour at a window point, as `#rrggbb`. */
async function colourAt(
  page: Awaited<ReturnType<typeof scriptedPage>>,
  x: number,
  y: number,
): Promise<string> {
  for (let i = 0; i < 5; i += 1) {
    await act(() => new Promise((r) => setTimeout(r, 20)));
  }
  const d = await pixelsIn(page.result.ctx, { x, y, width: 1, height: 1 });
  return (
    '#' +
    [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('')
  );
}

test("a positioned element's group is drawn over those of the elements after it", async () => {
  const page = await scriptedPage(
    `<style>
       html { view-transition-name: none }
       div { width: 40px; height: 40px }
       #one { background: #00ff00; position: relative; z-index: 1; view-transition-name: one }
       #two { background: #0000ff; view-transition-name: two }
       #keep { width: 4px; height: 4px; view-transition-name: keep }
       ::view-transition-group(keep) { animation-duration: 300s }
       ::view-transition-group(one), ::view-transition-group(two) {
         animation: unset; transform: unset; position: absolute }
       ::view-transition-group(one) { top: 10px; left: 10px }
       ::view-transition-group(two) { top: 20px; left: 20px }
       ::view-transition-new(one), ::view-transition-new(two) { animation: unset; opacity: 0 }
       ::view-transition-old(one), ::view-transition-old(two) { animation: unset; opacity: 1 }
     </style>
     <div id="one"></div><div id="two"></div><div id="keep"></div>
     <script>
       onload = function () {
         document.startViewTransition().ready.then(function () {
           requestAnimationFrame(function () { console.log('ready'); });
         });
       };
     </script>`,
  );
  await page.until('ready');
  // where the two groups overlap, #one's: painted after #two for its
  // z-index, though it is first in the tree
  assert.equal(await colourAt(page, 30, 30), '#00ff00');
  page.result.unmount();
});

test('a transition whose animations are over goes at the next rendering update', async () => {
  // it went at the end of the update that found them over, so a task after
  // that found no transition, and `finished` was heard before it (WPT's
  // finished-promise-defers-cleanup)
  const page = await scriptedPage(
    `<style>#t { width: 20px; height: 20px; view-transition-name: t }
       ::view-transition-group(*), ::view-transition-old(*),
       ::view-transition-new(*) { animation-duration: 0s }</style>
     <div id="t"></div>
     <script>
       function there() {
         return getComputedStyle(document.documentElement,
           '::view-transition').width !== 'auto';
       }
       onload = function () {
         var t = document.startViewTransition(function () {});
         t.ready.then(function () {
           requestAnimationFrame(function () {
             setTimeout(function () {
               console.log('task ' + (document.activeViewTransition === t) + ' ' + there());
               requestAnimationFrame(function () { console.log('frame'); });
               t.finished.then(function () {
                 console.log('finished ' + document.activeViewTransition + ' ' + there());
               });
             }, 0);
           });
         });
       };
     </script>`,
  );
  await page.until('frame');
  assert.deepEqual(
    page.logs.map((line) => line.replace(/^log: /, '')),
    ['task true true', 'finished null false', 'frame'],
  );
  page.result.unmount();
});

test("a scope's ::view-transition is drawn over what in the scope has a z-index", async () => {
  const page = await scriptedPage(
    `<style>
       #scope { position: relative; width: 120px; height: 80px; contain: strict;
                background: #ffffff }
       #part { position: absolute; top: 0; left: 0; width: 40px; height: 40px;
               background: #00ff00; z-index: 1; view-transition-name: part }
       #high { position: absolute; top: 20px; left: 20px; width: 40px; height: 40px;
               background: #ff0000; z-index: 2 }
       #scope::view-transition-group(*) { animation-play-state: paused }
       #scope::view-transition-old(*) { animation: unset; opacity: 0 }
       #scope::view-transition-new(*) { animation: unset; opacity: 1;
         transform: translate(30px, 30px) }
     </style>
     <div id="scope"><div id="part"></div><div id="high"></div></div>
     <script>
       onload = function () {
         var scope = document.getElementById('scope');
         scope.startViewTransition().ready.then(function () {
           requestAnimationFrame(function () { console.log('ready'); });
         });
       };
     </script>`,
  );
  await page.until('ready');
  // #part's new image, moved to (30, 30), over #high, which is under the
  // scope's ::view-transition for all its z-index
  assert.equal(await colourAt(page, 45, 45), '#00ff00');
  page.result.unmount();
});

test('a point over a captured element is what is behind it, or the transition over it', async () => {
  const page = await scriptedPage(
    `<style>
       html { view-transition-name: none }
       #target { width: 50px; height: 50px; background: #00ff00; position: relative;
                 z-index: 1; view-transition-name: shared }
       #below { width: 50px; height: 50px; background: #0000ff; position: relative;
                top: -25px }
       ::view-transition { pointer-events: none }
       ::view-transition-group(*) { animation-play-state: paused }
       ::view-transition-group(shared) { pointer-events: auto; animation: unset;
         transform: translate(100px, 0) }
     </style>
     <div id="target"></div><div id="below"></div>
     <script>
       onload = function () {
         document.startViewTransition().ready.then(function () {
           requestAnimationFrame(function () {
             var name = function (el) { return el ? (el.id || el.localName) : null; };
             console.log('hits ' + JSON.stringify([
               name(document.elementFromPoint(10, 10)),
               name(document.elementFromPoint(10, 40)),
               name(document.elementFromPoint(110, 10)),
             ]));
           });
         });
       };
     </script>`,
  );
  // #target's own box is a hole while its group draws it: over its top is
  // the body, over where #below overlaps it #below, and over the group the
  // group's originating element, the root
  assert.deepEqual(JSON.parse(await page.until('hits')), [
    'body',
    'below',
    'html',
  ]);
  page.result.unmount();
});

test('a group draws its new element in the perspective it is seen in', async () => {
  // turned about x in a perspective of its own, the element's bottom edge
  // comes toward the viewer and is drawn wider than its box (WPT's
  // 3d-transform-incoming)
  const page = await scriptedPage(
    `<style>
       html { view-transition-name: none; background: #ffffff }
       body { margin: 0 }
       #t { margin: 20px; width: 100px; height: 100px; background: #00ff00;
            transform: perspective(100px) rotateX(20deg);
            view-transition-name: t }
       #keep { width: 4px; height: 4px; view-transition-name: keep }
       ::view-transition-group(keep) { animation-duration: 300s }
       ::view-transition-group(t) { animation: unset }
       ::view-transition-new(t) { animation: unset; opacity: 1 }
       ::view-transition-old(t) { animation: unset; opacity: 0 }
     </style>
     <div id="t"></div><div id="keep"></div>
     <script>
       onload = function () {
         document.startViewTransition().ready.then(function () {
           requestAnimationFrame(function () { console.log('ready'); });
         });
       };
     </script>`,
  );
  await page.until('ready');
  // past the box's right edge, toward its bottom, where the near edge is
  assert.equal(await colourAt(page, 122, 100), '#00ff00');
  // and inside its top corner, where the far edge is drawn narrower
  assert.equal(await colourAt(page, 23, 34), '#ffffff');
  page.result.unmount();
});

test('a group follows its new element where a script turns it after the transition started', async () => {
  // its group is placed where the element is at each rendering (7.8), not
  // where it was captured, where no animation of the group's says
  // otherwise (WPT's new-content-transform-change-001)
  const page = await scriptedPage(
    `<style>
       html { view-transition-name: none; background: #ffffff }
       body { margin: 0 }
       #t { margin: 50px; width: 100px; height: 100px; background: #00ff00;
            view-transition-name: t }
       #keep { width: 4px; height: 4px; view-transition-name: keep }
       ::view-transition-group(keep) { animation-duration: 300s }
       ::view-transition-group(t) { animation: unset }
       ::view-transition-new(t) { animation: unset; opacity: 1 }
       ::view-transition-old(t) { animation: unset; opacity: 0 }
     </style>
     <div id="t"></div><div id="keep"></div>
     <script>
       onload = function () {
         document.startViewTransition().ready.then(function () {
           requestAnimationFrame(function () {
             document.getElementById('t').style.transform = 'rotate(45deg)';
             requestAnimationFrame(function () {
               requestAnimationFrame(function () { console.log('ready'); });
             });
           });
         });
       };
     </script>`,
  );
  await page.until('ready');
  // the diamond's top corner, above where the square was
  assert.equal(await colourAt(page, 100, 36), '#00ff00');
  page.result.unmount();
});

test('an element a live transition captured as its new state stays flattened once its name goes', async () => {
  // a child pushed back in an element that preserves 3D is seen smaller in
  // the body's perspective; captured, the element is a grouping element for
  // as long as the transition draws it, so its new image is drawn flat,
  // the child over all of the element (WPT's
  // element-is-grouping-during-animation)
  const page = await scriptedPage(
    `<style>
       html { view-transition-name: none }
       body { margin: 0; perspective: 1000px; height: 300px }
       #t { position: absolute; top: 0; left: 0; width: 100px; height: 100px;
            background: #ff0000; transform-style: preserve-3d }
       .named { view-transition-name: t }
       #c { position: absolute; top: 0; left: 0; width: 100px; height: 100px;
            background: #00ff00; transform: translateZ(-500px) }
       #keep { width: 4px; height: 4px; view-transition-name: keep }
       ::view-transition-group(keep) { animation-duration: 300s }
       ::view-transition-group(t) { animation-duration: 0s }
       ::view-transition-new(t) { animation: unset; opacity: 1 }
       ::view-transition-old(t) { animation: unset; opacity: 0 }
     </style>
     <div id="t" class="named"><div id="c"></div></div><div id="keep"></div>
     <script>
       onload = function () {
         document.startViewTransition().ready.then(function () {
           requestAnimationFrame(function () {
             document.getElementById('t').classList.remove('named');
             requestAnimationFrame(function () { console.log('ready'); });
           });
         });
       };
     </script>`,
  );
  await page.until('ready');
  assert.equal(await colourAt(page, 2, 2), '#00ff00');
  page.result.unmount();
});

test("a group takes its element's backdrop-filter, and animates it from the old element's to the new one's", async () => {
  // a captured property, as its size and transform are (CSS View
  // Transitions 1, 7.8; WPT's backdrop-filter-animated)
  const page = await scriptedPage(
    `<style>
       html { view-transition-name: none }
       #t { width: 50px; height: 50px; backdrop-filter: grayscale(1);
            view-transition-name: t }
       #t.after { backdrop-filter: grayscale(0) }
       ::view-transition-group(t) { animation-duration: 1s;
         animation-timing-function: linear; animation-play-state: paused }
     </style>
     <div id="t"></div>
     <script>
       onload = function () {
         var t = document.getElementById('t');
         document.startViewTransition(function () { t.classList.add('after'); })
           .ready.then(function () {
             var group = function () {
               return getComputedStyle(document.documentElement,
                 '::view-transition-group(t)').backdropFilter;
             };
             var at = [group()];
             document.getAnimations().forEach(function (a) { a.currentTime = 500; });
             at.push(group());
             console.log('ready ' + JSON.stringify(at));
           });
       };
     </script>`,
  );
  assert.deepEqual(JSON.parse(await page.until('ready')), [
    'grayscale(1)',
    'grayscale(0.5)',
  ]);
  page.result.unmount();
});

test("the root's new image is the viewport and no more, where a group moved off it would show what the document draws below", async () => {
  // the snapshot containing block is the viewport, and the document drawn
  // past it is in no image (CSS View Transitions 1, 7.4; WPT's
  // content-with-clip-root): moved up half the viewport, the root's group
  // shows the bottom half of the viewport, and below it nothing of the blue
  // past the viewport's end
  const logs: string[] = [];
  const { result } = await renderScrolled(
    `<!doctype html><html><head><style>
       body { margin: 0 }
       div { width: 50px; height: 100px }
       ::view-transition-group(root) { animation-duration: 300s;
         top: -50px; bottom: 50px }
       ::view-transition-old(root) { animation: unset; opacity: 0; height: 100% }
       ::view-transition-new(root) { animation: unset; opacity: 1; height: 100% }
     </style></head><body>
     <div style="background: #00ff00"></div><div style="background: #0000ff"></div>
     <script>
       onload = function () {
         document.startViewTransition().ready.then(function () {
           requestAnimationFrame(function () { console.log('ready'); });
         });
       };
     </script></body></html>`,
    100,
    200,
    {
      scripts: { log: (_level: string, text: string) => void logs.push(text) },
    },
  );
  for (let i = 0; i < 200 && !logs.includes('ready'); i += 1) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.ok(logs.includes('ready'), logs.join('\n'));
  for (let i = 0; i < 5; i += 1) {
    await act(() => new Promise((r) => setTimeout(r, 20)));
  }
  const at = async (x: number, y: number) => {
    const d = await pixelsIn(result.ctx, { x, y, width: 1, height: 1 });
    return (
      '#' +
      [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('')
    );
  };
  // the image's lower half, at the viewport's top
  assert.equal(await at(20, 25), '#00ff00');
  // and under it none of the blue below the viewport
  assert.notEqual(await at(20, 75), '#0000ff');
});

test("a frame's view transition lets what is under the frame show where its document draws nothing", async () => {
  // a frame's canvas is transparent, and so is its root's image: the root
  // is no browser window, filled in its scheme's colour (WPT's
  // transition-in-empty-iframe)
  const inner =
    '<style>body{margin:0}::view-transition-group(root){animation-duration:300s}</style>' +
    '<script>onload=function(){document.startViewTransition().ready.then(function(){' +
    'requestAnimationFrame(function(){parent.postMessage("ready","*");});});};</script>';
  const page = await scriptedPage(
    `<style>
       html { view-transition-name: none }
       #under { position: absolute; left: 0; top: 0; width: 100px; height: 100px;
                background: #0000ff }
       iframe { position: absolute; left: 0; top: 0; width: 120px; height: 100px;
                border: 0 }
     </style>
     <div id="under"></div>
     <script>
       onmessage = function (e) { if (e.data === 'ready') console.log('ready'); };
       var f = document.createElement('iframe');
       f.srcdoc = ${JSON.stringify(inner).replace(/<\//g, '<\\/')};
       document.body.appendChild(f);
     </script>`,
  );
  await page.until('ready');
  assert.equal(await colourAt(page, 50, 50), '#0000ff');
  page.result.unmount();
});

test("a filter naming an SVG filter is left off a transition's images of a frame of no origin of the page's", async () => {
  // WPT's iframe-cross-origin-svg-filter: its pixels would be read through it
  const shown = async (sandbox: string) => {
    const page = await scriptedPage(
      `<style>
         html { view-transition-name: none }
         body { margin: 0 }
         iframe { position: absolute; left: 20px; top: 20px; width: 60px;
                  height: 60px; border: 0; view-transition-name: frame }
         ::view-transition { background: #ffffff }
         ::view-transition-group(frame) { animation-duration: 300s }
         ::view-transition-old(frame), ::view-transition-new(frame) {
           animation: unset; filter: url(#dyed) }
       </style>
       <svg width="0" height="0"><filter id="dyed" x="0" y="0" width="1"
         height="1"><feFlood flood-color="#ff0000"/></filter></svg>
       <iframe ${sandbox} srcdoc="&lt;body style='margin:0;background:#0000ff'>"></iframe>
       <script>
         onload = function () {
           document.startViewTransition().ready.then(function () {
             requestAnimationFrame(function () { console.log('ready'); });
           });
         };
       </script>`,
    );
    await page.until('ready');
    let seen = '';
    for (let i = 0; i < 60 && !/^#(?:0000ff|ff0000)$/.test(seen); i += 1) {
      await act(() => new Promise((r) => setTimeout(r, 20)));
      seen = await colourAt(page, 50, 50);
    }
    page.result.unmount();
    return seen;
  };
  assert.equal(await shown('sandbox'), '#0000ff');
  assert.equal(await shown(''), '#ff0000');
});

test("what the root's images leave of the viewport is the canvas, as an opaque window shows it", async () => {
  // the old root moved off the viewport's left, the new one not drawn and
  // #far's group not drawn either, #keep holding the transition open: the
  // strip the old root uncovers was painted by nothing, and showed whatever
  // the window held — its own ground here, and in a browser's pane, whose
  // surface keeps its pixels, #far as it was drawn before the transition
  const page = await scriptedPage(
    `<style>
       :root { color-scheme: dark }
       #box { width: 40px; height: 40px; background: #00ff00 }
       #far { position: absolute; left: 50px; top: 0; width: 40px; height: 40px;
              background: #00ff00; view-transition-name: far }
       ::view-transition-group(*), ::view-transition-old(*),
       ::view-transition-new(*) { animation: unset }
       ::view-transition-group(far) { display: none }
       #keep { position: absolute; left: 150px; top: 80px; width: 4px; height: 4px;
               view-transition-name: keep }
       @keyframes hold { from { opacity: 1 } to { opacity: 1 } }
       ::view-transition-group(keep) { animation: hold 300s }
       ::view-transition-old(root) { left: 100px }
       ::view-transition-new(root) { opacity: 0 }
     </style>
     <div id="box"></div><div id="far"></div><div id="keep"></div>
     <script>
       onload = function () {
         document.startViewTransition().ready.then(function () {
           requestAnimationFrame(function () { console.log('ready'); });
         });
       };
     </script>`,
  );
  await page.until('ready');
  // the dark scheme's Canvas, as an opaque window's
  assert.equal(await colourAt(page, 60, 20), '#121212');
  page.result.unmount();
});

test('under a transition that captured the root, the live page is drawn nowhere, wherever its images go', async () => {
  // the root's new image is hidden and its old one shown, so the live page
  // under them is the canvas's and nothing more, wherever a sheet adopted
  // after `ready` moves the old image (WPT's modify-style-via-cssom)
  const page = await scriptedPage(
    `<style>
       #box { width: 40px; height: 40px; background: #00ff00 }
       html::view-transition-group(root) { animation-duration: 300s }
       html::view-transition-new(root) { animation: none; opacity: 0 }
       html::view-transition-old(root) { animation: none; opacity: 1 }
     </style>
     <div id="box"></div>
     <script>
       onload = function () { requestAnimationFrame(function () { requestAnimationFrame(function () {
         document.startViewTransition(function () {
           document.getElementById('box').style.background = '#0000ff';
         }).ready.then(function () { requestAnimationFrame(function () { requestAnimationFrame(function () {
           var sheet = new CSSStyleSheet();
           sheet.replaceSync('::view-transition-old(root) { transform: translateX(60px) }');
           document.adoptedStyleSheets = [sheet];
           requestAnimationFrame(function () { console.log('ready'); });
         }); }); });
       }); }); };
     </script>`,
  );
  await page.until('ready');
  // the old image's green where the sheet moved it, and nothing where the
  // box is, which the live page's paint had drawn there, blue
  assert.equal(await colourAt(page, 80, 20), '#00ff00');
  assert.equal(await colourAt(page, 20, 20), '#ffffff');
  page.result.unmount();
});

test("a dialog's ::backdrop with a name of its own is captured, and drawn by its group", async () => {
  // the backdrop is a box of its own in the top layer, beside its dialog's,
  // which a name captures as it captures an element: its group, moved to
  // one side, draws it there, and it is drawn nowhere where it is laid out
  const page = await scriptedPage(
    `<style>
       #page { width: 200px; height: 80px }
       #target { width: 40px; height: 40px; background: #00ff00; border: 0;
                 margin: 0; padding: 0; outline: none;
                 view-transition-name: dialog }
       #target::backdrop { width: 40px; height: 40px; background: #808080;
                           view-transition-name: backdrop }
       html::view-transition-group(root) { animation-duration: 300s }
       html::view-transition-group(backdrop) { position: fixed; top: 0; left: 100px }
       html::view-transition-new(backdrop), html::view-transition-new(dialog) {
         animation: none; opacity: 1 }
     </style>
     <div id="page"></div>
     <dialog id="target"></dialog>
     <script>
       onload = function () { requestAnimationFrame(function () { requestAnimationFrame(function () {
         document.startViewTransition(function () {
           document.getElementById('target').showModal();
         }).ready.then(function () {
           requestAnimationFrame(function () { console.log('ready'); });
         });
       }); }); };
     </script>`,
  );
  await page.until('ready');
  assert.equal(await colourAt(page, 120, 20), '#808080');
  assert.equal(await colourAt(page, 20, 20), '#00ff00');
  page.result.unmount();
});

/** Waits until a window point is of a colour, as `#rrggbb`. */
async function becomes(
  page: Awaited<ReturnType<typeof scriptedPage>>,
  x: number,
  y: number,
  colour: string,
): Promise<void> {
  await waitFor(async () => {
    const d = await pixelsIn(page.result.ctx, { x, y, width: 1, height: 1 });
    const at = [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0'));
    assert.equal('#' + at.join(''), colour, `at ${x}, ${y}`);
  });
}

/** What a page of scoped transitions logs, once it has said `over`. */
async function scopedLog(html: string): Promise<string[]> {
  const page = await scriptedPage(html);
  await page.until('over');
  const said = page.logs
    .map((l) => l.replace(/^log: /, ''))
    .filter((l) => l !== 'over');
  page.result.unmount();
  return said;
}

test("a transition's scope is captured as root where no rule names it", async () => {
  assert.deepEqual(
    await scopedLog(
      `<style>
         div { width: 20px; height: 20px }
         #said { view-transition-name: none }
         #own { view-transition-name: mine }
         ::view-transition-group(*) { animation-play-state: paused }
       </style>
       <div id="plain"></div><div id="said"></div><div id="own"></div>
       <script>
         onload = async function () {
           for (const id of ['plain', 'said', 'own']) {
             const el = document.getElementById(id);
             const t = el.startViewTransition();
             await t.ready;
             const names = el.getAnimations({ subtree: true })
               .map((a) => a.effect.pseudoElement)
               .filter((n) => n.includes('group'));
             console.log(id + ' ' + names.join());
             t.skipTransition();
             await t.finished;
           }
           console.log('over');
         };
       </script>`,
    ),
    [
      'plain ::view-transition-group(root)',
      'said ',
      'own ::view-transition-group(mine)',
    ],
  );
});

test("a transition's scope keeps its size while its update runs, which its style does not say", async () => {
  assert.deepEqual(
    await scopedLog(
      `<style>
         #scope { display: inline-block; padding: 10px; border: 5px solid }
         #child { width: 60px; height: 30px }
       </style>
       <div id="scope"><div id="child"></div></div>
       <script>
         onload = async function () {
           const box = () => {
             const r = scope.getBoundingClientRect();
             return r.width + 'x' + r.height;
           };
           const t = scope.startViewTransition(() => {
             child.style.width = '100px';
             const s = getComputedStyle(scope);
             console.log(box() + ' ' + s.contain + ' ' + s.containIntrinsicSize);
           });
           await t.ready;
           console.log(box());
           console.log('over');
         };
       </script>`,
    ),
    ['90x60 none none', '130x60'],
  );
});

test('a scoped transition is skipped where its scope has no box, or another draws what it names', async () => {
  assert.deepEqual(
    await scopedLog(
      `<style>
         div { width: 20px; height: 20px }
         #in { view-transition-name: foo }
         ::view-transition-group(*) { animation-play-state: paused }
       </style>
       <div id="gone"></div><div id="out"><div id="in"></div></div>
       <script>
         onload = async function () {
           const how = (p) => p.then(() => 'ready', (e) => e.name);
           const t = gone.startViewTransition(() => {
             gone.style.display = 'none';
           });
           console.log(await how(t.ready));
           await t.finished;
           const first = document.startViewTransition();
           await first.ready;
           console.log(await how(out.startViewTransition().ready));
           console.log('over');
         };
       </script>`,
    ),
    ['InvalidStateError', 'InvalidStateError'],
  );
});

test('an update that changes how tall the document is resizes no window', async () => {
  // with no scroll pane around the element the window's height is the
  // document's own, so a transition was skipped wherever the window laid
  // its update out before it was ready
  assert.deepEqual(
    await scopedLog(
      `<style>
         div { width: 20px; height: 20px }
         ::view-transition-group(*) { animation-play-state: paused }
       </style>
       <div></div><div id="gone"></div>
       <script>
         onload = async function () {
           const was = innerHeight;
           const t = document.startViewTransition(async () => {
             gone.style.display = 'none';
             while (innerHeight === was) await new Promise((r) => setTimeout(r));
           });
           console.log(await t.ready.then(() => 'ready', (e) => e.message));
           t.skipTransition();
           await t.finished;
           console.log('over');
         };
       </script>`,
    ),
    ['ready'],
  );
});

test("a page that finishes or cancels one scope's animations ends its transition alone", async () => {
  assert.deepEqual(
    await scopedLog(
      `<style>
         div { width: 20px; height: 20px }
         ::view-transition-group(*), ::view-transition-old(*) { animation: unset }
         ::view-transition-new(*) { animation: hold 1s paused }
         @keyframes hold { from { opacity: 0.5 } }
       </style>
       <div id="a"></div><div id="b"></div>
       <script>
         onload = async function () {
           for (const how of ['finish', 'cancel']) {
             const one = a.startViewTransition();
             const two = b.startViewTransition();
             await Promise.all([one.ready, two.ready]);
             document.getAnimations()
               .filter((x) => x.effect.target === a)
               .forEach((x) => x[how]());
             await one.finished;
             console.log(how + ' ' + document.getAnimations()
               .map((x) => x.effect.target.id).join());
             two.skipTransition();
             await two.finished;
           }
           console.log('over');
         };
       </script>`,
    ),
    ['finish b', 'cancel b'],
  );
});

test('a group is styled by whether it is the only one', async () => {
  assert.deepEqual(
    await scopedLog(
      `<style>
         #scope, #part { width: 20px; height: 20px }
         #scope { view-transition-group: normal }
         ::view-transition-group(*) { animation-play-state: paused }
         ::view-transition-group(root):not(:only-child) { top: 7px }
         ::view-transition-group(root):only-child { top: 3px }
       </style>
       <div id="scope"><div id="part"></div></div>
       <script>
         onload = async function () {
           for (const name of ['none', 'part']) {
             part.style.viewTransitionName = name;
             const t = scope.startViewTransition();
             await t.ready;
             console.log(
               getComputedStyle(scope, '::view-transition-group(root)').top);
             t.skipTransition();
             await t.finished;
           }
           console.log('over');
         };
       </script>`,
    ),
    ['3px', '7px'],
  );
});

test('a transition draws its scope as it was while its update runs', async () => {
  const page = await scriptedPage(
    `<style>
       body { margin: 0 }
       #scope { width: 40px; height: 40px; background: #00ff00 }
       #scope.after { background: #ff0000 }
     </style>
     <div id="scope"></div><div id="next" style="width: 40px; height: 40px"></div>
     <script>
       onload = function () {
         scope.startViewTransition(() => new Promise(() => {
           scope.className = 'after';
           next.style.background = '#ffff00';
           console.log('updated');
         }));
       };
     </script>`,
  );
  await page.until('updated');
  // what is beside it is the update's, and it is not
  await becomes(page, 20, 60, '#ffff00');
  await becomes(page, 20, 20, '#00ff00');
  page.result.unmount();
});

test("a scope's tree is neither scrolled nor cut by the scope", async () => {
  const page = await scriptedPage(
    `<style>
       body { margin: 0 }
       #scope { width: 60px; height: 60px; overflow: auto; scrollbar-width: none }
       #part { width: 200px; height: 200px }
       #scope::view-transition { background: #0000ff; right: -40px }
       #scope::view-transition-group(*) { animation-play-state: paused; opacity: 0 }
     </style>
     <div id="scope">text<div id="part"></div></div>
     <script>
       onload = function () {
         scope.scrollTo(30, 30);
         scope.startViewTransition().ready.then(() => console.log('ready'));
       };
     </script>`,
  );
  await page.until('ready');
  await becomes(page, 2, 2, '#0000ff');
  await becomes(page, 90, 50, '#0000ff');
  page.result.unmount();
});

test('a transition inside the scope of another is drawn in its pictures', async () => {
  const page = await scriptedPage(
    `<style>
       body { margin: 0 }
       #outer { width: 100px; height: 100px; position: relative }
       #inner { width: 30px; height: 30px; border: 5px solid #ff0000;
                position: absolute; left: 20px; top: 20px }
       #inner::view-transition { background: #0000ff }
       ::view-transition-group(*) { animation-play-state: paused }
     </style>
     <div id="outer"><div id="inner"></div></div>
     <script>
       onload = async function () {
         await inner.startViewTransition().ready;
         await outer.startViewTransition().ready;
         console.log('ready');
       };
     </script>`,
  );
  await page.until('ready');
  // the inner one's tree, and its picture of the border, in the outer's
  await becomes(page, 40, 40, '#0000ff');
  await becomes(page, 22, 40, '#ff0000');
  page.result.unmount();
});

test("a scope's transition holds the groups of what is in it, cut on each axis the scope cuts or cut", async () => {
  // w3c/csswg-drafts#14995 and WPT's scoped/auto-nesting-overflow-clip
  const page = await scriptedPage(
    `<style>
       .s { width: 20px; height: 20px }
       .s div { width: 30px; height: 30px; view-transition-name: p }
       ::view-transition-group(*) { animation-play-state: paused }
     </style>
     <div class="s" id="a"><div></div></div>
     <div class="s" id="b" style="overflow-x: clip"><div></div></div>
     <div class="s" id="c" style="contain: paint"><div></div></div>
     <div class="s" id="d" style="view-transition-group: normal"><div></div></div>
     <script>
       onload = async function () {
         const out = [];
         for (const s of [a, b, c, d]) {
           const t = s.startViewTransition(() => {
             if (s === b) s.style.overflow = 'visible clip';
           });
           await t.ready;
           const k = getComputedStyle(s, '::view-transition-group-children(root)');
           out.push([getComputedStyle(s).viewTransitionGroup, k.overflowX,
             k.overflowY].join(' '));
           t.skipTransition();
           await t.finished;
           out.push(getComputedStyle(s).viewTransitionGroup);
         }
         console.log('out ' + out.join(', '));
       };
     </script>`,
  );
  assert.equal(
    await page.until('out'),
    'contain visible visible, normal, contain clip clip, normal, ' +
      'contain clip clip, normal, normal visible visible, normal',
  );
});

test('an update callback of a frame’s window that is gone is not run, and ends its transition with an AbortError', async () => {
  // WPT's transition-skipped-callback-from-detached-iframe
  const page = await scriptedPage(
    '<iframe id="f"></iframe><script>onload = async function () {' +
      ' var fn = f.contentWindow.Function("window.ran = true"); f.remove();' +
      ' var t = document.startViewTransition(fn); t.skipTransition();' +
      ' t.ready.catch(function () {}); t.updateCallbackDone.catch(function () {});' +
      ' var e = await t.finished.then(function () { return {} }, function (x) { return x });' +
      ' console.log("is " + [e.name, !!window.ran]) }</script>',
  );
  assert.equal(await page.until('is'), 'AbortError,false');
});
