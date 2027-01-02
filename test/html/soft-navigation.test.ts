// <Html scripts> — Soft Navigations (WICG): a URL and a paint that are one
// user's interaction's, followed through the page's tasks, and that a page
// observing neither makes nothing of it. WPT's soft-navigation-heuristics/
// holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { act, cleanup, fireEvent, screen } from 'react-x11/test';

import type { DrawnNode } from 'react-x11';
import { preloadHtmlScripts } from '../../src/html/index.js';
import type { HtmlViewNode } from '../../src/html/node.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { SoftPaints } from '../../src/html/scripts/soft-paints.js';
import { FONTS, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED && FONTS ? nodeTest : nodeTest.skip;

/** A press and a release at the document's corner, where each page here has
 *  its button. */
const click = (): Promise<void> =>
  act(async () => {
    const [node] = screen.all((n) => n.kind === 'htmlview') as DrawnNode[];
    const at = { dx: 5 - node.abs.width / 2, dy: 5 - node.abs.height / 2 };
    fireEvent.mouseDown(node, at);
    fireEvent.mouseUp(node, at);
  });

const PAGE = (onclick: string, before = ''): string =>
  `<div id="go" style="height:20px">go</div><div id="main"></div>
   <script>
     ${before}
     var log = function (l) { l.getEntries().forEach(function (e) {
       console.log(e.entryType === 'soft-navigation'
         ? 'nav ' + [e.name.split('/').pop(), e.navigationType, e.interactionId > 0, e.duration >= 0, e.navigationId]
         : 'paint ' + [e.largestContentfulPaint.id, e.interactionId > 0, e.navigationId]);
     }); };
     var add = function (id, text) { var p = document.createElement('p'); p.id = id; p.textContent = text; main.append(p); };
     go.addEventListener('mousedown', function () { scheduler.postTask(function () {}); });
     go.addEventListener('click', async function () { ${onclick} });
     setTimeout(function () { console.log('ready ' + performance.mark('m').navigationId); }, 50);
   </script>`;
const WATCH =
  "setTimeout(function () { ['soft-navigation', 'interaction-contentful-paint'].forEach(function (type) { new PerformanceObserver(log).observe({ type: type }); }); }, 0);";

for (const [name, code] of Object.entries({
  'at once': "history.pushState({}, '', 'two'); add('a', 'words');",
  'after an await, a timer and a frame':
    "await 1; setTimeout(function () { requestAnimationFrame(async function () { history.pushState({}, '', 'two'); await scheduler.yield(); scheduler.postTask(function () { add('a', 'words'); }); }); }, 5);",
  'in a task queued behind one that is nobody’s':
    "scheduler.postTask(function () { history.pushState({}, '', 'two'); add('a', 'words'); });",
  'by a fragment, painted first':
    "add('a', 'words'); setTimeout(function () { location.hash = 'two'; }, 60);",
})) {
  test(`a URL and a paint of one click are a soft navigation: ${name}`, async () => {
    const page = await scriptedPage(PAGE(code, WATCH));
    const id = Number(await page.until('ready '));
    await click();
    const url = name.startsWith('by') ? 'page.html#two' : 'two';
    assert.equal(await page.until('nav '), `${url},push,true,true,${id + 1}`);
    assert.match(await page.until('paint '), /^a,true,\d+$/);
  });
}

test('a URL with no paint of the same click, and a paint with no URL, are none', async () => {
  const page = await scriptedPage(
    PAGE(
      "if (!window.n) { n = 1; history.pushState({}, '', 'two'); } else { add('b', 'words'); setTimeout(function () { console.log('late'); }, 150); }",
      WATCH,
    ),
  );
  await page.until('ready ');
  // nor is what a timer set by nobody's click does
  await click();
  await click();
  assert.match(await page.until('paint '), /^b,/);
  await page.until('late');
  assert.ok(!page.logs.some((l) => l.includes('nav ')), page.logs.join('\n'));
});

test('a page that observes neither has no interaction followed, no node marked and nothing more walked', async (t) => {
  let marks = 0;
  const { mark } = SoftPaints.prototype;
  t.after(() => void (SoftPaints.prototype.mark = mark));
  SoftPaints.prototype.mark = function (...args) {
    marks += 1;
    mark.apply(this, args);
  };
  const page = await scriptedPage(
    PAGE(
      "history.pushState({}, '', 'two'); add('a', 'words'); await 1; setTimeout(function () { console.log('done'); }, 100);",
      "new PerformanceObserver(function () {}).observe({ type: 'largest-contentful-paint' });",
    ),
  );
  const view = screen.all((n) => n.kind === 'htmlview')[0];
  await page.until('ready ');
  const node = view as unknown as HtmlViewNode;
  const walk = node.contentCandidates;
  let walks = 0;
  node.contentCandidates = function () {
    walks += 1;
    return walk.call(this);
  };
  await click();
  await page.until('done');
  assert.deepEqual([marks, walks], [0, 0]);
});
