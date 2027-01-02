// <Html scripts> — Long Animation Frames: a frame whose tasks and rendering
// update took 50 ms or more, and the scripts in it. WPT's
// long-animation-frame/ holds the rest.
import assert from 'node:assert/strict';
import { afterEach, test as nodeTest } from 'node:test';
import { cleanup } from 'react-x11/test';

import { preloadHtmlScripts } from '../../src/html/index.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { HtmlViewNode } from '../../src/html/node.js';
import { animationClock } from '../../src/html/animation-clock.js';
import { DomHost } from '../../src/html/scripts/host.js';
import { LongFrames } from '../../src/html/scripts/long-frames.js';
import type { LongFrame } from '../../src/html/scripts/long-frames.js';
import { FONTS, RED_PNG, scriptedPage } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED && FONTS ? nodeTest : nodeTest.skip;

const BUSY =
  'function busy(ms) { var to = performance.now() + ms; while (performance.now() < to); }';
/** Says the first long frame that holds a script `named` runs. */
const watching = (named: string, say: string): string =>
  `new PerformanceObserver(function (l, o) { l.getEntries().forEach(function (e) {
     var s = e.scripts.filter(function (s) { return s.sourceFunctionName === '${named}'; })[0];
     if (s) { o.disconnect(); console.log('out ' + (${say})); } }); }).observe({ type: 'long-animation-frame' });`;

nodeTest(
  'a frame adds its update to its longest task, drops short scripts, and one that waited and did little is none',
  () => {
    const told: LongFrame[] = [];
    const frames = new LongFrames((f) => told.push(f));
    const script = (start: number, end: number, fn: string) =>
      frames.note({
        type: 'user-callback',
        invoker: 'x',
        start,
        end,
        execution: start,
        url: '',
        fn,
      });
    // a short task that asked for no update, and one that waited for it
    frames.task(0, 20);
    frames.at('owed', 100);
    frames.task(100, 5);
    frames.at('render', 200);
    frames.at('style', 201);
    frames.at('done', 202);
    frames.task(200, 3);
    assert.equal(told.length, 0);
    // two tasks and an update
    frames.at('owed', 300);
    script(301, 303, 'short');
    frames.task(300, 4);
    script(310, 389, 'long');
    frames.task(310, 80);
    frames.at('render', 400);
    script(400, 430, 'raf');
    frames.at('style', 430);
    frames.worked(431, 2, 3);
    frames.at('done', 440);
    frames.task(400, 60);
    assert.equal(told.length, 1);
    const [{ scripts, ...frame }] = told;
    assert.deepEqual(frame, {
      start: 300,
      duration: 160,
      renderStart: 400,
      styleStart: 430,
      style: 2,
      layout: 3,
      blocking: 90,
      uiEvent: 0,
    });
    assert.deepEqual(
      scripts.map((s) => [s.fn, s.end - s.start, s.extra]),
      [
        ['long', 80, undefined],
        ['raf', 30, 20],
      ],
    );
  },
);

test('a long callback is an entry with its script, its forced layout and the update after it', async () => {
  const page = await scriptedPage(
    `<p id=p>x</p><script>${BUSY}
     ${watching('slow', '[e.name, e.duration >= 100, e.renderStart > e.startTime, e.blockingDuration > 50, s.invoker, s.invokerType, s.windowAttribution, s.window === window, s.forcedLayoutDuration > 0, JSON.parse(JSON.stringify(e)).scripts.length === e.scripts.length].join()')}
     setTimeout(function slow() { busy(100); p.style.width = '40px'; p.offsetHeight; requestAnimationFrame(function () {}); }, 20);
     </script>`,
  );
  assert.equal(
    await page.until('out '),
    'long-animation-frame,true,true,true,TimerHandler:setTimeout,user-callback,self,true,true,true',
  );
});

test("a listener is named by its element, and what a promise's reactions took is a promise's", async () => {
  const page = await scriptedPage(
    `<p id=p>x</p><script>${BUSY}
     new PerformanceObserver(function (l) { l.getEntries().forEach(function (e) { e.scripts.forEach(function (s) { console.log(s.invokerType + ' ' + s.invoker); }); }); }).observe({ type: 'long-animation-frame' });
     var img = new Image(); img.id = 'i'; img.onload = function () { busy(60); }; img.src = 'https://example.test/a.png';
     var c = new MessageChannel(); c.port1.onmessage = function () { busy(60); }; setTimeout(function () { c.port2.postMessage(1); }, 20);
     crypto.subtle.digest('SHA-256', new Uint8Array(1)).then(function () { busy(60); });
     </script>`,
    5000,
    { 'https://example.test/a.png': RED_PNG },
  );
  assert.equal(await page.until('event-listener IMG'), '#i.onload');
  assert.equal(await page.until('event-listener Mess'), 'agePort.onmessage');
  assert.equal(await page.until('resolve-promise '), 'Promise.then');
});

test('a page that observes none has nothing noted', async () => {
  let calls = 0;
  const real = LongFrames.prototype.task;
  LongFrames.prototype.task = function (from, took) {
    calls += 1;
    real.call(this, from, took);
  };
  const seen: (LongFrames | null)[] = [];
  const settled = DomHost.prototype.settled;
  DomHost.prototype.settled = function () {
    seen.push(this.longFrames);
    settled.call(this);
  };
  try {
    const page = await scriptedPage(
      `<script>${BUSY} setTimeout(function () { busy(60); requestAnimationFrame(function () { console.log('out'); }); }, 20);</script>`,
    );
    await page.until('out');
  } finally {
    LongFrames.prototype.task = real;
    DomHost.prototype.settled = settled;
  }
  assert.ok(seen.length > 0);
  assert.deepEqual([calls, seen.every((f) => f === null)], [0, true]);
});

test("a page's callbacks, their order and its transitions are the same observed and not, and naming a callback runs none of its code", async (t) => {
  // the transition's clock is held, and moves on past its end once it has
  // started: a runner whose next frame came 50 ms late told its start and its
  // end in one frame, and the run beside it in two
  let time = Date.now();
  t.mock.method(animationClock, 'now', () => time);
  const run = async (observe: string): Promise<string> => {
    const page = await scriptedPage(
      `<style>#t { transition: opacity 50ms; opacity: 1 } #t.on { opacity: 0 }</style>
       <div id=t>x</div><div id=r style="width:10px">y</div><script>${BUSY} ${observe}
       var log = [], frames = 0;
       function say(w) { return function () { log.push(w); Promise.resolve().then(function () { log.push(w + '-micro'); }); }; }
       ['transitionrun', 'transitionstart', 'transitionend'].forEach(function (e) { t.addEventListener(e, say(e)); });
       function Target() {} ; var made = Reflect.construct(EventTarget, [], Target);
       Target.prototype = Object.create(EventTarget.prototype); Object.setPrototypeOf(made, Target.prototype);
       Object.defineProperty(Target.prototype, Symbol.toStringTag, { get: function () { log.push('tag read'); return 'X'; } });
       made.addEventListener('go', say('go'));
       var trapped = new Proxy(say('proxy'), { getOwnPropertyDescriptor: function (f, k) { log.push('trap'); return Reflect.getOwnPropertyDescriptor(f, k); }, get: function (f, k) { log.push('get'); return f[k]; } });
       var ready = false;
       t.addEventListener('transitionstart', function () { console.log('started'); });
       t.addEventListener('transitionend', function () { setTimeout(function () { console.log('out ' + log.join(' ')); }, 0); });
       // once the page has loaded and each observer has told where it starts
       var loaded = new Promise(function (ok) { addEventListener('load', ok); });
       var sized = new Promise(function (ok) { new ResizeObserver(function () { ok(); if (!ready) return; say('resize')(); t.className = ''; }).observe(r); });
       var seen = new Promise(function (ok) { new IntersectionObserver(function () { ok(); say('intersection')(); }).observe(r); });
       Promise.all([loaded, sized, seen]).then(function () { setTimeout(function () {
         ready = true; log.length = 0;
         setTimeout(trapped, 0); made.dispatchEvent(new Event('go'));
         requestAnimationFrame(function () { say('raf')(); busy(60); t.className = 'on'; r.style.width = '20px';
           requestAnimationFrame(function () { say('raf2')(); setTimeout(function () { t.className = 'on'; }, 30); }); });
       }, 0); });</script>`,
    );
    await page.until('started');
    time += 100;
    const out = await page.until('out ');
    page.result.unmount();
    return out;
  };
  const alone = await run('');
  assert.match(alone, /raf resize raf-micro .*transitionend/);
  assert.equal(
    await run(
      "new PerformanceObserver(function () {}).observe({ type: 'long-animation-frame' });",
    ),
    alone,
  );
});

test('an observed update asks the view for no layout an unobserved one does not', async () => {
  const run = async (observe: string): Promise<number> => {
    let updates = 0;
    const real = HtmlViewNode.prototype.elementRect;
    HtmlViewNode.prototype.elementRect = function (...args) {
      updates += 1;
      return real.apply(this, args);
    };
    try {
      const page = await scriptedPage(
        `<div id=t>x</div><script>${observe}
         setTimeout(function () { var n = 0; requestAnimationFrame(function go() {
           t.style.width = 10 + n + 'px'; if (++n < 10) requestAnimationFrame(go); else setTimeout(function () { console.log('out'); }, 50); }); }, 100);</script>`,
      );
      await page.until('out');
      page.result.unmount();
    } finally {
      HtmlViewNode.prototype.elementRect = real;
    }
    return updates;
  };
  const alone = await run('');
  assert.equal(
    await run(
      "new PerformanceObserver(function () {}).observe({ type: 'long-animation-frame' });",
    ),
    alone,
  );
});

test('a long task before anyone observed is a frame of its own, in the timeline and for an observer that asks for what was', async () => {
  const page = await scriptedPage(
    `<script>${BUSY}
     setTimeout(function () { busy(70); setTimeout(function () {
       var kept = performance.getEntriesByType('long-animation-frame').filter(function (e) { return e.duration >= 70; });
       new PerformanceObserver(function (l) {
         console.log('out ' + [kept.length > 0, performance.getEntries().includes(kept[0]), l.getEntries().includes(kept[0]), kept[0].scripts.length, kept[0].blockingDuration >= 20]);
       }).observe({ type: 'long-animation-frame', buffered: true });
     }, 30); }, 20);</script>`,
  );
  assert.equal(await page.until('out '), 'true,true,true,0,true');
});
