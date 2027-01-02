// <Html> — a finger, and the user's scroll of a snap container as it comes to
// rest. A press the backend says is a finger's (core's `nativeEvent.pointerType`,
// which react-x11's Wayland seat sets on what it emulates of a touch point)
// pans what it presses once it has gone the touch slop, as a browser's touch
// scrolling does: the page's pointer is cancelled, the content follows the
// finger, and a finger let go while it moves flings on and snaps ahead. The
// in-process server has no touch device, so the window's events are tagged as
// they are emitted, as the conformance harness does for a `touch` source.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import {
  Html,
  HtmlViewNode,
  preloadHtmlScripts,
} from '../../src/html/index.js';
import { specifiedValue } from '../../src/html/css/specified.js';
import { snapClock } from '../../src/html/node.js';
import { holdClock, type HeldClock } from '../held-clock.js';
import { findById, FONTS } from './harness.js';

afterEach(cleanup);
await preloadHtmlScripts();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A page in a window of 400 by 300, what its `console.log` says, and the
 *  server's pointer, as a mouse's or, with `finger`, a finger's. */
async function page(source: string, scripts = true) {
  const log: string[] = [];
  const result = await renderX11(
    React.createElement(
      'box',
      { style: { width: 400, height: 300 } },
      React.createElement(Html, {
        source: `<!DOCTYPE html><html><body>${source}</body></html>`,
        baseUrl: 'https://example.test/',
        partial: false,
        ...(scripts && {
          scripts: { log: (_: string, text: string) => log.push(text) },
        }),
      } as never),
    ),
    { width: 400, height: 300, fonts: FONTS! },
  );
  const step = async (ms = 20) => {
    await act(async () => {
      await wait(ms);
    });
    await wait(5);
  };
  await step(100);
  const server = result.server!;
  // what react-x11's Wayland seat puts on the pointer events it emulates of
  // a touch point
  let finger = false;
  /** What the backend says of the finger's contact, as a seat may. */
  let contact: Record<string, number> = {};
  const win = result.window as unknown as {
    emit(name: string, ev: unknown, ...rest: unknown[]): boolean;
  };
  const emit = win.emit;
  win.emit = function (name, ev, ...rest) {
    if (
      finger &&
      (name === 'mousedown' || name === 'mouseup' || name === 'mousemove') &&
      ev &&
      typeof ev === 'object'
    ) {
      Object.assign(ev, { pointerType: 'touch', touchId: 1, ...contact });
    }
    return emit.call(this, name, ev, ...rest);
  };
  let node: HtmlViewNode | null = null;
  const find = (n: unknown): void => {
    if (node) return;
    if (n instanceof HtmlViewNode) node = n;
    for (const c of (n as { children?: unknown[] }).children ?? []) find(c);
  };
  find(result.windowNode);
  assert.ok(node, 'the document');
  const view = node as HtmlViewNode;
  return {
    log,
    view,
    step,
    contact: (said: Record<string, number>) => void (contact = said),
    el: (id: string) => findById(view.document, id)!,
    /** A finger down at a point, moved through the others a frame apart,
     *  and lifted `rest` ms after its last move: a frame apart on `clock`
     *  where the test holds the gesture's (`snapClock`), which a finger's
     *  speed is read on. */
    swipe: async (points: [number, number][], rest = 16, clock?: HeldClock) => {
      const apart = async (ms: number) => {
        clock?.pass(ms);
        await step(ms);
      };
      finger = true;
      server.injectPointerMove(points[0][0], points[0][1]);
      await apart(16);
      server.injectButton(1, true);
      await apart(16);
      for (const [x, y] of points.slice(1)) {
        server.injectPointerMove(x, y);
        await apart(16);
      }
      if (rest > 16) await apart(rest - 16);
      server.injectButton(1, false);
      await apart(16);
      finger = false;
    },
    /** A mouse's drag from one point to another, a frame at each. */
    drag: async (from: [number, number], to: [number, number]) => {
      server.injectPointerMove(from[0], from[1]);
      await step(16);
      server.injectButton(1, true);
      await step(16);
      server.injectPointerMove(to[0], to[1]);
      await step(16);
    },
    lift: async () => {
      server.injectButton(1, false);
      await step(16);
    },
    /** A turn of the wheel down where the pointer is, at a point. */
    wheel: async (x: number, y: number) => {
      server.injectPointerMove(x, y);
      await step();
      server.injectButton(5, true);
      server.injectButton(5, false);
      await step();
    },
    /** A mouse's press and release where the pointer is. */
    click: async (x: number, y: number) => {
      server.injectPointerMove(x, y);
      await step();
      server.injectButton(1, true);
      server.injectButton(1, false);
      await step();
    },
  };
}

const LOGS = (types: string[]) =>
  `<script>for (const n of ${JSON.stringify(types)}) document.addEventListener(n, (e) => console.log(n + (e.pointerType ? ':' + e.pointerType : '') + '@' + (e.target.id || e.target.localName)), true);</script>`;

/** A list 200px tall of 40px rows that snaps on each, at the top left. */
const LIST =
  '<style>body{margin:0}#s{width:200px;height:200px;overflow-y:auto;' +
  'scroll-snap-type:y mandatory}.r{height:40px;scroll-snap-align:start}' +
  '#t{touch-action:none}</style>' +
  `<div id="s">${Array.from({ length: 30 }, (_, i) => `<div class="r" id="r${i}">${i}</div>`).join('')}</div>`;

const scrollTop = (p: Awaited<ReturnType<typeof page>>, id: string) =>
  p.view.scrollStateOf(p.el(id))?.y ?? NaN;

test('a finger that pans cancels the page’s pointer, scrolls what it pressed with the finger, and clicks nothing', async () => {
  const p = await page(
    LIST.replace('scroll-snap-type:y mandatory', '') +
      LOGS([
        'pointerdown',
        'pointermove',
        'pointercancel',
        'pointerup',
        'mousedown',
        'mouseup',
        'click',
      ]),
  );
  // slowly, so that nothing flings: 100px up, and still before it lifts
  await p.swipe(
    [
      [50, 150],
      [50, 145],
      [50, 120],
      [50, 80],
      [50, 50],
    ],
    150,
  );
  await p.step(100);
  assert.equal(p.log[0], 'pointerdown:touch@r3');
  // a move inside the slop is the page's, and the pan cancels the pointer
  assert.deepEqual(p.log.slice(1), [
    'pointermove:touch@r3',
    'pointercancel:touch@r3',
  ]);
  assert.equal(scrollTop(p, 's'), 100, 'the content followed the finger');
});

test('a tap is the pointer’s down and up, then the mouse’s events a tap is compatible with, and the click', async () => {
  const p = await page(
    LIST +
      LOGS([
        'pointerdown',
        'pointerup',
        'pointerout',
        'mousedown',
        'mouseup',
        'click',
      ]),
  );
  await p.swipe([[50, 50]]);
  await p.step(50);
  assert.deepEqual(p.log, [
    'pointerdown:touch@r1',
    'pointerup:touch@r1',
    'pointerout:touch@r1',
    'mousedown@r1',
    'mouseup@r1',
    'click:touch@r1',
  ]);
  assert.equal(scrollTop(p, 's'), 0);
});

test('a finger comes and goes as it presses and lifts, so its boundary events are of the main button, where a mouse’s are of none', async () => {
  // WPT's pointerevent_attributes?touch
  const p = await page(
    LIST +
      `<script>for (const n of ['pointerover', 'pointerout']) r1.addEventListener(n, (e) => console.log(n + ':' + e.pointerType + ' ' + e.button));</script>`,
  );
  await p.swipe([[50, 50]]);
  await p.step(50);
  // the mouse went over the row as the finger was moved there
  assert.deepEqual(
    p.log.filter((l) => l.includes(':touch')),
    ['pointerover:touch 0', 'pointerout:touch 0'],
  );
  await p.click(50, 50);
  await p.click(300, 250);
  assert.deepEqual(p.log.filter((l) => l.includes(':mouse')).slice(-2), [
    'pointerover:mouse -1',
    'pointerout:mouse -1',
  ]);
});

test('a tap goes to what is under the finger as it ends, where its press moved what it went down on', async () => {
  // WPT's pointerevent_touch_target_after_pointerdown_target_removed: the
  // press's implicit capture is lost with the element, put back elsewhere
  // or not, and the touch is its own all the same
  const p = await page(
    `<style>body{margin:0}#a,#t{height:100px}</style><div id="a"><div id="t"></div></div>
     <script>const el = document.getElementById('t'); el.addEventListener('pointerdown', () => { el.remove(); document.body.append(el); });</script>` +
      LOGS(['pointerdown', 'pointerup', 'touchend', 'click']),
  );
  await p.swipe([[50, 50]]);
  await p.step(50);
  assert.deepEqual(p.log, [
    'pointerdown:touch@t',
    'pointerup:touch@a',
    'touchend@t',
    'click:touch@a',
  ]);
});

test('what the backend says of a finger’s contact is its pointer’s width, height and pressure while it is down, and a mouse’s is a pixel and a half', async () => {
  const p = await page(
    LIST +
      `<script>for (const n of ['pointerdown', 'pointerup']) document.addEventListener(n, (e) => console.log(n + ':' + e.pointerType + ' ' + [e.width, e.height, Math.round(e.pressure * 100) / 100].join()), true);</script>`,
  );
  p.contact({ width: 23, height: 31, pressure: 0.78 });
  await p.swipe([[50, 50]]);
  p.contact({});
  await p.step(50);
  await p.click(50, 50);
  assert.deepEqual(p.log, [
    'pointerdown:touch 23,31,0.78',
    'pointerup:touch 23,31,0',
    'pointerdown:mouse 1,1,0.5',
    'pointerup:mouse 1,1,0',
  ]);
});

/** What a page's listeners log of a finger's Touch Events: the type, where
 *  it went, whether it was cancelable, and its touches, target touches and
 *  changed touches counted. */
const TOUCH_LOGS = (on: string, passive: string) =>
  `<script>for (const n of ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'pointerdown', 'pointerup', 'pointercancel', 'mousedown', 'click']) ${on}.addEventListener(n, (e) => console.log(n + '@' + e.target.id + (e.changedTouches ? ' ' + e.cancelable + ' ' + [e.touches.length, e.targetTouches.length, e.changedTouches.length, e.changedTouches[0].target.id, e.changedTouches.item(0).identifier, e instanceof TouchEvent].join() : '')), ${passive});</script>`;

test('a touch’s target is retargeted where it is heard, so a closed shadow tree’s node reaches no listener outside it', async () => {
  // DOM 2.9, a path's touch target list; WPT
  // shadow-dom/touch-event-retargeting-leak
  const p = await page(
    `<style>body{margin:0}#host{width:100px;height:100px}</style>
     <div id="host"><template shadowrootmode="closed"><div id="inner" style="width:100%;height:100%"></div></template></div>
     <script>
     let kept;
     for (const capture of [true, false]) {
       window.addEventListener('touchstart', (e) => {
         kept = e.changedTouches[0];
         console.log((capture ? 'capture ' : 'bubble ') + e.target.id + ' ' + kept.target.id);
       }, { capture });
     }
     window.addEventListener('touchend', () => console.log('after ' + kept.target.id));
     </script>`,
  );
  await p.swipe([[50, 50]]);
  await p.step(50);
  assert.deepEqual(p.log, [
    'capture host host',
    'bubble host host',
    'after host',
  ]);
});

test('a finger’s tap is told as Touch Events after the pointer’s, in Chromium’s order, the touch ending before the mouse’s compatible events', async () => {
  const p = await page(LIST + TOUCH_LOGS('document', '{ passive: false }'));
  await p.swipe([[50, 50]]);
  await p.step(50);
  assert.deepEqual(p.log, [
    'pointerdown@r1',
    'touchstart@r1 true 1,1,1,r1,0,true',
    'pointerup@r1',
    'touchend@r1 true 0,0,1,r1,0,true',
    'mousedown@r1',
    'click@r1',
  ]);
});

test('a finger’s touchstart and touchmove are cancelable only where a listener on their way may cancel them', async () => {
  // DOM 2.7's default: a listener on the document is passive unless it says
  // (WPT's non-cancelable-when-passive)
  for (const [passive, cancelable] of [
    ['{}', false],
    ['{ passive: true }', false],
    ['{ passive: false }', true],
  ] as const) {
    const p = await page(
      `<div id="t" style="width:100px;height:100px"></div><script>for (const n of ['touchstart', 'touchmove']) document.addEventListener(n, (e) => console.log(n + ' ' + e.cancelable), ${passive});</script>`,
    );
    await p.swipe([
      [20, 20],
      [30, 30],
    ]);
    await p.step(50);
    assert.deepEqual(
      p.log,
      [`touchstart ${cancelable}`, `touchmove ${cancelable}`],
      passive,
    );
    cleanup();
  }
  // a listener on an element of the page is not passive by default
  const p = await page(
    `<div id="t" style="width:100px;height:100px"></div><script>t.addEventListener('touchstart', (e) => console.log(String(e.cancelable)));</script>`,
  );
  await p.swipe([[20, 20]]);
  await p.step(50);
  assert.deepEqual(p.log, ['true']);
});

test('a finger that has hardly moved is told as a pointer’s move and no touchmove, and its tap’s mousemove counts no click', async () => {
  // WPT's touch-events/touchmove-within-slop and mouseevents-after-touchend
  const p = await page(
    `<div id="t" style="width:200px;height:150px"></div><script>for (const n of ['pointermove', 'touchmove', 'mousemove', 'mousedown', 'click']) t.addEventListener(n, (e) => console.log(n + ' ' + e.detail));
      t.addEventListener('pointerdown', (e) => { t.device = e.persistentDeviceId; });
      t.addEventListener('click', () => console.log('device ' + t.device));</script>`,
  );
  await p.swipe([
    [20, 20],
    [22, 20],
  ]);
  await p.step(50);
  assert.deepEqual(p.log, [
    'pointermove 0',
    'mousemove 0',
    'mousedown 1',
    'click 1',
    'device 0',
  ]);
  // and once it has gone further, every move is told, a small one as well
  p.log.length = 0;
  await p.swipe([
    [20, 20],
    [30, 20],
    [31, 20],
  ]);
  await p.step(50);
  assert.deepEqual(
    p.log.filter((l) => /^(pointer|touch)move/.test(l)),
    ['pointermove 0', 'touchmove 0', 'pointermove 0', 'touchmove 0'],
  );
});

test('a cancelled touchstart keeps the mouse’s events back, and the click with them', async () => {
  const p = await page(
    LIST +
      `<script>r1.addEventListener('touchstart', (e) => e.preventDefault());</script>` +
      LOGS(['mousedown', 'mouseup', 'click']),
  );
  await p.swipe([[50, 50]]);
  await p.step(50);
  assert.deepEqual(p.log, []);
  // and the mouse's next click is a click
  await p.click(50, 50);
  assert.deepEqual(p.log, ['mousedown@r1', 'mouseup@r1', 'click:mouse@r1']);
});

test('a finger that pans ends its touch with a touchcancel after the pointer’s', async () => {
  const p = await page(
    LIST.replace('scroll-snap-type:y mandatory', '') +
      TOUCH_LOGS('document', '{ capture: true }'),
  );
  await p.swipe(
    [
      [50, 150],
      [50, 145],
      [50, 120],
      [50, 80],
    ],
    150,
  );
  await p.step(100);
  assert.deepEqual(p.log, [
    'pointerdown@r3',
    'touchstart@r3 false 1,1,1,r3,0,true',
    // the first move, of 5px, is the pointer's alone, and the move past the slop is heard as a touch before the pan
    'touchmove@r3 false 1,1,1,r3,0,true',
    'pointercancel@r3',
    'touchcancel@r3 false 0,0,1,r3,0,true',
  ]);
});

test('a cancelled touchmove keeps the finger a press, which the page goes on hearing, and a touch is told once a move', async () => {
  // Chromium tells the move that would scroll to the page first, and a
  // page that cancels it keeps the page where it is
  const p = await page(
    LIST.replace('scroll-snap-type:y mandatory', '') +
      `<script>let n = 0; r3.addEventListener('touchmove', (e) => { console.log('touchmove ' + e.cancelable); if (++n === 1) e.preventDefault(); }, { passive: false });</script>` +
      LOGS(['pointermove', 'pointercancel', 'pointerup']),
  );
  await p.swipe([
    [50, 150],
    [50, 120],
    [50, 80],
  ]);
  await p.step(100);
  assert.equal(scrollTop(p, 's'), 0, 'nothing panned');
  assert.deepEqual(p.log, [
    'touchmove true',
    'pointermove:touch@r3',
    'pointermove:touch@r3',
    'touchmove true',
    'pointerup:touch@r3',
  ]);
});

test('a user’s wheel heard by a mousewheel listener that is not passive is cancelable', async () => {
  // a target with no `wheel` listener is heard by its `mousewheel` ones, so
  // they say whether it may be cancelled (WPT's
  // non-passive-mousewheel-event-listener-on-*)
  const p = await page(
    `<div id="t" style="height:2000px"></div><script>window.addEventListener('mousewheel', (e) => console.log(e.type + ' ' + e.cancelable), { passive: false }); document.addEventListener('mousewheel', (e) => console.log('passive ' + e.cancelable), { passive: true });</script>`,
  );
  await p.wheel(50, 50);
  await p.step(50);
  assert.deepEqual(p.log, ['passive true', 'mousewheel true']);
});

test('a finger let go as it moves flings on, comes to rest at the snap position ahead, and the list’s scrollend is told once it has', async (t) => {
  // the gesture's clock held, the finger's speed read on it: on the wall
  // clock a slow runner moved the finger more than the speed's window apart,
  // which read as a finger that stopped, or ran the fling out before it was
  // looked at
  const clock = holdClock(t, snapClock);
  const p = await page(
    LIST +
      `<script>const s = document.getElementById('s'); s.addEventListener('scrollend', () => console.log('scrollend ' + s.scrollTop));</script>`,
  );
  await p.swipe(
    [
      [50, 180],
      [50, 160],
      [50, 140],
      [50, 120],
      [50, 100],
    ],
    16,
    clock,
  );
  // the finger took it 80px, and it goes on from there
  const lifted = scrollTop(p, 's');
  assert.ok(lifted >= 80, `${lifted}`);
  assert.ok(p.view.scrollGestureOwed(p.el('s')), 'still on its way');
  await clock.finish();
  // told at the page's next rendering update, which the wall clock brings
  for (let i = 0; i < 100 && !p.log.length; i += 1) await p.step(20);
  const rest = scrollTop(p, 's');
  assert.ok(rest > lifted, `it went on, to ${rest}`);
  assert.equal(rest % 40, 0, 'at a snap position');
  assert.equal(p.view.scrollGestureOwed(p.el('s')), false);
  assert.deepEqual(p.log, [`scrollend ${rest}`]);
});

test('a finger that stops before it lifts flings nothing, and snaps to the position nearest where it left it, ahead of where it began', async () => {
  const p = await page(LIST);
  await p.swipe(
    [
      [50, 150],
      [50, 130],
      [50, 110],
      [50, 100],
    ],
    200,
  );
  await p.step(600);
  // 50px down, past the row at 40: the nearest position ahead of where it
  // began, which a fling would have taken farther
  assert.equal(scrollTop(p, 's'), 40);
});

test('touch-action reads back from a style with its words in order, and takes one of a kind', () => {
  // WPT's pointerevents/parsing/touch-action-valid and -invalid
  const read = (value: string) => specifiedValue('touch-action', value);
  assert.equal(read('pan-y pan-x'), 'pan-x pan-y');
  assert.equal(
    read('PINCH-ZOOM pan-up pan-left'),
    'pan-left pan-up pinch-zoom',
  );
  assert.equal(read('manipulation'), 'manipulation');
  for (const bad of ['auto none', 'manipulation pan-x', 'pan-y pan-x pan-y']) {
    assert.equal(read(bad), null, bad);
  }
});

test('touch-action: none keeps a finger’s press a press, which the page goes on hearing', async () => {
  const p = await page(
    LIST.replace('<div class="r" id="r1">', '<div class="r" id="t">') +
      LOGS(['pointermove', 'pointercancel', 'pointerup']),
  );
  await p.swipe([
    [50, 50],
    [50, 30],
    [50, 10],
  ]);
  await p.step(100);
  assert.equal(scrollTop(p, 's'), 0);
  assert.ok(!p.log.some((l) => l.startsWith('pointercancel')), p.log.join());
  // held by what it pressed, as a finger is
  assert.deepEqual(p.log, [
    'pointermove:touch@t',
    'pointermove:touch@t',
    'pointerup:touch@t',
  ]);
});

test('a finger the page kept from panning is no tap: past the slop its release tells no mouse’s events and no click', async () => {
  const p = await page(
    LIST.replace('id="r1"', 'id="t"') +
      LOGS(['pointerup', 'mousedown', 'mouseup', 'click']),
  );
  await p.swipe([
    [50, 60],
    [50, 30],
  ]);
  await p.step(50);
  assert.deepEqual(p.log, ['pointerup:touch@t']);
  // and the next tap is one
  await p.swipe([[50, 60]]);
  await p.step(50);
  assert.deepEqual(p.log.slice(1), [
    'pointerup:touch@t',
    'mousedown@t',
    'mouseup@t',
    'click:touch@t',
  ]);
});

test('a finger on a scroll container’s bar presses what the bar is drawn over, and pages nothing', async () => {
  // WPT's pointerevent_touch-action-inherit_child-auto-child-none
  const p = await page(
    '<style>body{margin:0}#s{width:200px;height:200px;overflow:auto;' +
      'touch-action:none}#c{height:1000px}</style>' +
      '<div id="s"><div id="c"></div></div>' +
      LOGS(['pointerdown', 'pointerup', 'pointercancel']),
  );
  // the bar is the mouse's: its track pages there
  await p.click(195, 190);
  assert.ok(scrollTop(p, 's') > 0, 'the mouse paged it');
  const was = scrollTop(p, 's');
  p.log.length = 0;
  await p.swipe([
    [195, 190],
    [195, 160],
    [195, 130],
  ]);
  await p.step(50);
  assert.equal(scrollTop(p, 's'), was);
  assert.deepEqual(p.log, ['pointerdown:touch@c', 'pointerup:touch@c']);
});

test('a finger going the way nothing under it can scroll has its pointer cancelled, and its touch told to its end', async () => {
  // WPT's pointerevent_sequence_at_implicit_release_on_drag and
  // pointerevent_touch-propagates-when-target-is-video
  const p = await page(
    '<style>body{margin:0}#a{height:100px}</style><div id="a"></div>' +
      LOGS([
        'pointerup',
        'pointercancel',
        'touchmove',
        'touchend',
        'touchcancel',
        'mouseup',
        'click',
      ]),
  );
  await p.swipe([
    [50, 80],
    [50, 50],
    [50, 20],
  ]);
  await p.step(50);
  assert.deepEqual(p.log, [
    'touchmove@a',
    'pointercancel:touch@a',
    'touchmove@a',
    'touchend@a',
  ]);
  // and the next tap is one
  p.log.length = 0;
  await p.swipe([[50, 60]]);
  await p.step(50);
  assert.deepEqual(p.log, [
    'pointerup:touch@a',
    'touchend@a',
    'mouseup@a',
    'click:touch@a',
  ]);
});

test('touch-action: pan-right pans for a finger that sets off to the left alone, which may then come back', async (t) => {
  // on the wall clock a slow runner's first step fell out of the window the
  // finger's speed is read over, and what was left flung the pan back
  const clock = holdClock(t, snapClock);
  // WPT's pointerevent_touch-action-pan-right-css
  const p = await page(
    '<style>body{margin:0}#s{width:200px;height:200px;overflow:auto;' +
      'touch-action:pan-right}#c{width:1000px;height:100px}</style>' +
      '<div id="s"><div id="c"></div></div><script>s.scrollLeft = 200;</script>',
  );
  const left = () => p.view.scrollStateOf(p.el('s'))?.x;
  await p.swipe([
    [50, 50],
    [80, 50],
    [110, 50],
  ]);
  await p.step(50);
  assert.equal(left(), 200);
  await p.swipe(
    [
      [150, 50],
      [100, 50],
      [120, 50],
      [120, 50],
    ],
    16,
    clock,
  );
  await clock.finish();
  assert.ok(left()! > 200, String(left()));
});

test('a finger that sets off across what pans down alone is the page’s, and drifts into no pan', async () => {
  const p = await page(
    LIST.replace('touch-action:none', 'touch-action:pan-y').replace(
      'id="r3"',
      'id="t"',
    ) + LOGS(['pointercancel', 'pointerup']),
  );
  await p.swipe([
    [150, 150],
    [120, 145],
    [90, 100],
  ]);
  await p.step(50);
  assert.equal(scrollTop(p, 's'), 0);
  assert.deepEqual(p.log, ['pointerup:touch@t']);
});

test('a finger along a range drags its thumb, and pans nothing', async () => {
  // WPT's pointerevent_range_input?touch
  const p = await page(
    '<style>body{margin:0}#s{width:200px;height:200px;overflow:auto}' +
      '#c{width:600px;height:600px}#r{width:160px;margin:20px}</style>' +
      '<div id="s"><div id="c"><input type="range" id="r" min="0" max="100" value="50"></div></div>' +
      LOGS(['pointercancel', 'pointerup']) +
      `<script>r.addEventListener('change', () => console.log('change ' + r.value));</script>`,
  );
  await p.swipe([
    [100, 28],
    [60, 28],
    [20, 28],
  ]);
  await p.step(50);
  assert.equal(p.view.scrollStateOf(p.el('s'))?.x, 0);
  assert.deepEqual(p.log, ['pointerup:touch@r', 'change 0']);
});

test('each snap container’s wheel rests and snaps on its own: a wheel on another leaves the first to snap', async (t) => {
  // the wheel's rest held, as the fling's is: on the wall clock a slow
  // runner could take the 150ms waited before either rest came due
  const clock = holdClock(t, snapClock);
  const p = await page(
    '<style>body{margin:0;display:flex}.s{width:150px;height:200px;' +
      'overflow-y:auto;scroll-snap-type:y mandatory}.r{height:100px;' +
      'scroll-snap-align:start}</style>' +
      ['a', 'b']
        .map(
          (id) =>
            `<div class="s" id="${id}">${'<div class="r"></div>'.repeat(10)}</div>`,
        )
        .join(''),
    false,
  );
  const a = p.el('a');
  const b = p.el('b');
  await act(async () => {
    p.view.wheelAt({ x: 50, y: 50 });
    p.view.scrollBy({ y: 30 });
    p.view.wheelAt({ x: 200, y: 50 });
    p.view.scrollBy({ y: 70 });
  });
  assert.ok(p.view.scrollGestureOwed(a) && p.view.scrollGestureOwed(b));
  await clock.finish();
  assert.equal(p.view.scrollStateOf(a)?.y, 100, 'the first snapped ahead');
  assert.equal(p.view.scrollStateOf(b)?.y, 100, 'and the second');
  assert.equal(p.view.scrollGestureOwed(a), false);
});

test('a wheel’s scrollend waits for the snap it ends in', async () => {
  const p = await page(
    LIST +
      `<script>const s = document.getElementById('s'); s.addEventListener('scroll', () => console.log('scroll ' + s.scrollTop)); s.addEventListener('scrollend', () => console.log('scrollend ' + s.scrollTop));</script>`,
  );
  await act(async () => {
    p.view.wheelAt({ x: 50, y: 50 });
    p.view.scrollBy({ y: 10 });
  });
  await p.step(300);
  // the wheel's scroll, the snap's, then the end of it at the snap
  assert.equal(p.log[p.log.length - 1], 'scrollend 40');
  assert.equal(p.log.filter((l) => l.startsWith('scrollend')).length, 1);
});

test('a scroll bar’s thumb dragged in a snap container snaps once it is let go of, ahead of where the drag began', async () => {
  const p = await page(LIST, false);
  const list = p.el('s');
  // 200 of 1200 is a thumb 33px long, with 167 to travel for 1000: 15px
  // down it is some 90
  await p.drag([195, 10], [195, 25]);
  const dragged = p.view.scrollStateOf(list)?.y ?? NaN;
  assert.ok(
    dragged > 80 && dragged < 100,
    `${dragged}, not snapped while held`,
  );
  assert.ok(p.view.scrollGestureOwed(list));
  await p.lift();
  await p.step(600);
  assert.equal(p.view.scrollStateOf(list)?.y, 80);
  assert.equal(p.view.scrollGestureOwed(list), false);
});

test('a finger whose pressed element was taken out is over what is there as it lifts', async () => {
  // WPT's pointerevent_after_target_removed
  const p = await page(
    '<style>*{margin:0;touch-action:none}div{width:100px;height:100px}</style>' +
      '<div id="a"><div id="b"></div></div><script>["over", "enter", "down", "up", "out", "leave"].forEach(function (t) {' +
      '  [a, b].forEach(function (el) { el.addEventListener("pointer" + t, function (e) {' +
      '    if (e.eventPhase === 2) console.log(t + "@" + el.id); }); }); });' +
      'b.addEventListener("pointerdown", function () { b.remove(); });</script>',
  );
  await p.swipe([[50, 50]]);
  await p.step();
  assert.deepEqual(p.log, [
    'over@b',
    'enter@a',
    'enter@b',
    'down@b',
    'over@a',
    'up@a',
    'out@a',
    'leave@a',
  ]);
});
