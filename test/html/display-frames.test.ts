// A page's frames beside its window's: what a page waits for by frames is
// there by them, whatever rate the display has (WPT's dom/events/scrolling and
// css/css-transitions ask it at 60Hz).
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { animationClock } from '../../src/html/animation-clock.js';
import { Html } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

/** A page in a window whose display keeps its own rate, on the wall clock:
 *  what it logged by the time it logs `done`. */
async function onDisplay(
  period: number,
  source: string,
  painted?: number,
): Promise<string[]> {
  const logs: string[] = [];
  const view = await renderX11(
    React.createElement(Html, {
      source: `<!doctype html><body>${source}`,
      partial: false,
      scripts: {
        log: (level: string, text: string) =>
          void logs.push(level === 'log' ? text : level + text),
      },
    }),
  );
  (
    view.windowNode as unknown as { window: { frameInterval: number } }
  ).window.frameInterval = period;
  // and one that paints `painted` ms after it is asked to, where given
  if (painted !== undefined) {
    (
      view.windowNode as unknown as {
        window: { requestAnimationFrame(step: () => void): void };
      }
    ).window.requestAnimationFrame = (step) =>
      void setTimeout(() => {
        logs.push('paint');
        step();
      }, painted);
  }
  for (let i = 0; i < 3000 && !logs.includes('done'); i += 1) {
    const turn = () => new Promise<void>((r) => setTimeout(r, 0));
    // `act` paints the window as it ends, ahead of its own clock
    await (painted === undefined ? act(turn) : turn());
  }
  return logs;
}

test("a scroll's events are told by the page's frames on any display: its scroll in the first and its scrollend before the second", async () => {
  const logs = await onDisplay(
    4,
    `<div id=d style="overflow:auto;width:50px;height:50px"><div style="height:500px"></div></div>
     <div style="height:5000px"></div>
     <script>
       var wait = function (n, then) { n ? requestAnimationFrame(function () { wait(n - 1, then); }) : then(); };
       addEventListener('load', function () { wait(3, function () {
         d.onscroll = function () { console.log('scroll'); };
         d.onscrollend = function () { console.log('scrollend'); };
         d.scrollTop = 40;
         wait(1, function () { console.log('frame'); wait(1, function () { console.log('done'); }); });
       }); });
     </script>`,
  );
  assert.deepEqual(logs, ['scroll', 'frame', 'scrollend', 'done']);
});

test('a frame waits for the window to paint what the one before it changed', async () => {
  const logs = await onDisplay(
    60,
    `<div id=d>x</div>
     <script>
       // once what the load left to paint is painted
       addEventListener('load', function () { setTimeout(function () {
         requestAnimationFrame(function () {
           // most of a frame spent in it, so that the next one is due soon
           for (var until = performance.now() + 40; performance.now() < until;);
           console.log('change');
           d.style.color = 'red';
           requestAnimationFrame(function () { console.log('done'); });
         });
       }, 300); });
     </script>`,
    45,
  );
  assert.deepEqual(logs.slice(logs.indexOf('change')), [
    'change',
    'paint',
    'done',
  ]);
});

test("a page's frame runs the document's animations due by it, on no clock of theirs", async (t) => {
  // the document's own frames, asked for and never come
  t.mock.method(animationClock, 'arm', () => ({}));
  const logs = await onDisplay(
    16,
    `<style>@keyframes m { to { margin-left: 9px } }</style><div id=d>x</div>
     <script>
       addEventListener('load', function () {
         d.onanimationstart = function () { console.log('start'); };
         d.style.animation = 'm 60s';
         requestAnimationFrame(function () { requestAnimationFrame(function () {
           requestAnimationFrame(function () { console.log('done'); });
         }); });
       });
     </script>`,
  );
  assert.deepEqual(logs, ['start', 'done']);
});

test('a field keeps the focus as a script changes its type, whatever its widget is swapped for', async () => {
  // the swap comes as the widget before has just taken the focus it was
  // owed, which a page reaches within two frames
  const logs = await onDisplay(
    16,
    `<script>
       var tick = function () { return new Promise(function (r) { requestAnimationFrame(function () { requestAnimationFrame(r); }); }); };
       addEventListener('load', async function () {
         var lost = [];
         for (var k = 0; k < 4; k++) for (var [from, to] of [['submit', 'text'], ['text', 'color'], ['image', 'text'], ['text', 'image'], ['text', 'number'], ['number', 'text']]) {
           var i = document.createElement('input');
           i.type = from; document.body.append(i); i.focus();
           i.onblur = function () { lost.push('blur'); };
           i.type = to; await tick();
           if (document.activeElement !== i || !i.matches(':focus')) lost.push(from + ' to ' + to);
           i.onblur = null;
         }
         console.log('lost ' + lost.join()); console.log('done');
       });
     </script>`,
    0,
  );
  assert.deepEqual(
    logs.filter((l) => l !== 'paint'),
    ['lost ', 'done'],
  );
});

test('an animation of an element put in as the one before it ended tells its start', async () => {
  // the frame the ended one left comes with the new element's build owed to
  // the window's frame, and dropped its animation as one of no element
  const logs = await onDisplay(
    16,
    `<style>@keyframes fade { from { opacity: 1 } to { opacity: 0 } }</style>
     <script>
       addEventListener('load', async function () {
         var lost = 0;
         var on = function (e, type, then) {
           return Promise.race([
             new Promise(function (r) { e.addEventListener(type, function () { if (then) e.style.animationDelay = then; r(0); }); }),
             new Promise(function (r) { setTimeout(r, 400, 1); }),
           ]);
         };
         for (var k = 0; k < 24; k++) {
           var e = document.createElement(['button', 'input', 'select', 'textarea', 'fieldset'][k % 5]);
           document.body.append(e);
           var all = [on(e, 'animationstart', '-100s'), on(e, 'animationiteration', '-200s'), on(e, 'animationend')];
           e.style.animation = 'fade 100s 2';
           lost += (await Promise.all(all))[0];
           e.remove();
         }
         console.log('lost ' + lost); console.log('done');
       });
     </script>`,
    0,
  );
  assert.deepEqual(
    logs.filter((l) => l !== 'paint'),
    ['lost 0', 'done'],
  );
});

test('a text field and a text area say where they are scrolled to as a script asks, before any paint puts them there', async () => {
  const logs = await onDisplay(
    16,
    `<input id="i" style="width:60px;font-family:monospace"><div id="d"></div>
     <script>
       addEventListener('load', function () { setTimeout(function () {
         i.value = 'veryveryveryveryverylongvalue'; i.focus();
         i.setSelectionRange(i.value.length, i.value.length);
         var end = i.scrollLeft;
         i.setSelectionRange(0, 0);
         console.log('field ' + (end > 50) + ' ' + i.scrollLeft);
         var t = document.createElement('textarea');
         t.rows = 2; t.value = 'a\\nb\\nc\\nd\\ne\\nf\\ng\\nh';
         d.append(t); t.scrollTop = 1000;
         var far = t.scrollTop;
         console.log('area ' + (far > 0) + ' ' + (Math.abs(far - (t.scrollHeight - t.clientHeight)) <= 1));
         console.log('done');
       }, 100); });
     </script>`,
    0,
  );
  assert.deepEqual(
    logs.filter((l) => l !== 'paint'),
    ['field true 0', 'area true true', 'done'],
  );
});
