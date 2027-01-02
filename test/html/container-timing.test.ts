// <Html scripts> — Container Timing: what an element with a `containertiming`
// attribute has painted so far, told once for each frame that painted more.
// WPT's container-timing/ holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { Document, Element } from 'domhandler';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import type { PaintedContent } from '../../src/html/paint-timing.js';
import { ContainerTiming } from '../../src/html/scripts/container-timing.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { RED_PNG, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** An element in `parent`, and what it paints at a place. */
function put(parent: Element | Document, attribs: Record<string, string>) {
  const el = new Element('div', attribs, []);
  el.parent = parent;
  parent.children.push(el);
  return el;
}
const paint = (el: Element, ...timed: number[]): PaintedContent => ({
  el,
  url: 'a.png',
  size: 0,
  timed,
});

nodeTest(
  'a container counts ground once, and names the largest element a frame brought',
  () => {
    const timing = new ContainerTiming();
    const root = put(new Document([]), { containertiming: 'r' });
    const shown = [
      paint(put(root, { id: 'big' }), 0, 0, 100, 100),
      paint(put(root, { id: 'over' }), 50, 50, 100, 90),
    ];
    const [one] = timing.take(shown, () => 1);
    assert.deepEqual(
      [one.first, one.size, one.bounds, one.largest.attribs.id],
      [true, 16500, [0, 0, 150, 140], 'big'],
    );
    // the same again is nothing new, and nor is what is over painted ground
    shown.push(paint(put(root, {}), 10, 10, 20, 20));
    assert.deepEqual(
      timing.take(shown, () => 2),
      [],
    );
    shown.push(paint(put(root, { id: 'far' }), 200, 0, 10, 10));
    const [two] = timing.take(shown, () => 3);
    assert.deepEqual([two.first, two.size], [false, 16600]);
  },
);

nodeTest(
  'a paint is told to each container around it, up to one that is ignored from outside',
  () => {
    const timing = new ContainerTiming();
    const outer = put(new Document([]), { containertiming: 'outer' });
    const inner = put(outer, { containertiming: 'inner' });
    const apart = put(outer, {
      containertiming: 'apart',
      containertimingignore: '',
    });
    const made = timing.take(
      [
        paint(put(inner, {}), 0, 0, 10, 10),
        paint(put(apart, {}), 50, 0, 10, 10),
      ],
      () => 1,
    );
    assert.deepEqual(
      made.map((m) => [m.root.attribs.containertiming, m.size]).sort(),
      [
        ['apart', 100],
        ['inner', 100],
        ['outer', 100],
      ],
    );
  },
);

nodeTest(
  'a container starts over as it is named again or put elsewhere, and tells no more once the user acted',
  () => {
    const timing = new ContainerTiming();
    const doc = new Document([]);
    const root = put(doc, { containertiming: 'r' });
    const old = paint(put(root, {}), 0, 0, 10, 10);
    assert.equal(timing.take([old], () => 1).length, 1);
    // named again: what was painted by then is none of its
    timing.named(root, 5);
    const late = paint(put(root, {}), 20, 0, 10, 10);
    const at = (c: PaintedContent) => (c === old ? 1 : 6);
    assert.deepEqual(
      timing.take([old, late], at).map((m) => [m.size, m.bounds]),
      [[100, [20, 0, 10, 10]]],
    );
    // taken out and put back: all it holds is painted from scratch
    timing.removed([root]);
    assert.deepEqual(
      timing.take([old, late], at).map((m) => m.size),
      [200],
    );
    timing.acted([root]);
    const after = paint(put(root, {}), 40, 0, 10, 10);
    assert.equal(timing.owed(after, 9), false);
    assert.deepEqual(
      timing.take([after], () => 9),
      [],
    );
    // and one that comes after the user acted does
    const next = put(doc, { containertiming: 'next' });
    const its = paint(put(next, {}), 0, 0, 5, 5);
    assert.equal(timing.owed(its, 10), true);
    assert.equal(timing.take([its], () => 10).length, 1);
  },
);

test('a page hears what its containers painted, buffered ones with no observer there, and a page with none is asked for nothing', async () => {
  const run = (markup: string) =>
    scriptedPage(
      `${markup}<script>
        setTimeout(function () {
          new PerformanceObserver(function (list) {
            list.getEntries().forEach(function (e) {
              var r = e.intersectionRect, json = e.toJSON();
              console.log('out ' + [e.entryType, e.name === '', e.identifier, e.size, r.x, r.width, r.height,
                e.rootElement === c, e.lastPaintedElement === i, e.firstRenderTime === e.startTime && json.paintTime === e.startTime && !('renderTime' in json) && e.startTime > 0, e.duration,
                'rootElement' in json, json.identifier, c.containerTiming, c.containerTimingIgnore].join());
            });
          }).observe({ type: 'container', buffered: true });
          setTimeout(function () { console.log('end'); }, 100);
        }, 200);</script>`,
      5000,
      { 'https://example.test/a.png': RED_PNG },
    );
  const img =
    '<img id=i src=a.png style="position:absolute;left:20px;top:0;width:40px;height:30px">';
  const page = await run(`<div id=c containertiming=hero>${img}</div>`);
  assert.equal(
    await page.until('out '),
    'container,true,hero,1200,20,40,30,true,true,true,0,false,hero,hero,false',
  );
  const none = await run(`<div id=c>${img}</div>`);
  await none.until('end');
  assert.ok(!none.logs.some((l) => l.includes('container')));
});
