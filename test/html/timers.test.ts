// A page's timers (HTML 8.6): a 0ms timeout is no 1ms one, and a timer set
// from timers nested past five levels waits 4ms at least. WPT's
// html/webappapis/timers is the check.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { timerClock } from '../../src/html/scripts/host.js';
import { holdClock } from '../held-clock.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test('a 0ms timeout runs before a 1ms one set ahead of it, and a nesting past five levels is clamped to 4ms', async (t) => {
  // what each timer is armed to wait, as the host asks the clock for it:
  // the clamp is a delay asked for, which no wall clock need measure, and
  // which a busy runner's late timers cannot hide
  //
  // and the clock held, so that no time passes as the page sets its three
  // timers: on the wall clock, a runner slow enough to take 2ms over them
  // had the 2ms one genuinely due first
  const held = holdClock(t, timerClock);
  const armed: number[] = [];
  const arm = timerClock.arm.bind(timerClock);
  t.mock.method(timerClock, 'arm', (step: () => void, ms: number) => {
    armed.push(ms);
    return arm(step, ms);
  });
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>' +
        'var order = [];' +
        'setTimeout(function () { order.push(2); }, 2);' +
        'setTimeout(function () { order.push(1); }, 1);' +
        'setTimeout(function () { order.push(0); }, 0);' +
        'var depth = 0;' +
        'function nest() {' +
        '  if (++depth < 10) setTimeout(nest, 0);' +
        '  else console.log(order.join());' +
        '}' +
        'setTimeout(nest, 20);' +
        '</script>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
      },
    }),
    { backend: 'mock' },
  );
  for (let i = 0; i < 200 && !logs.length; i += 1) {
    await held.frame();
    await act(() => new Promise((r) => setTimeout(r, 0)));
  }
  assert.deepEqual(logs, ['0,1,2']);
  // the nesting's: the five set from timers nested five levels deep or
  // less at the 0ms asked for, and from the sixth level on, 4ms
  // (a frame the page's rendering asks for, 16ms, comes among them)
  const nested = armed
    .slice(armed.lastIndexOf(20) + 1)
    .filter((ms) => ms !== 16);
  assert.deepEqual(nested.slice(0, 5), [0, 0, 0, 0, 0], armed.join());
  assert.ok(
    nested.length > 5 && nested.slice(5).every((ms) => ms >= 4),
    armed.join(),
  );
});

test('a task the user agent queues is no timer: a message posted from timers nested past five levels is not clamped, and what its handler sets is at the first level', async (t) => {
  // WPT's IndexedDB/*.any.sharedworker.html: a port's message queued from
  // deep in timers waited 4ms and came after the next one, so a test's
  // result reached the page before it had started
  const held = holdClock(t, timerClock);
  const armed: number[] = [];
  const arm = timerClock.arm.bind(timerClock);
  t.mock.method(timerClock, 'arm', (step: () => void, ms: number) => {
    armed.push(ms);
    return arm(step, ms);
  });
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>' +
        'var ch = new MessageChannel(), depth = 0;' +
        'ch.port2.onmessage = function () {' +
        '  setTimeout(function () { console.log("done"); }, 0);' +
        '};' +
        'function nest() {' +
        '  if (++depth < 8) setTimeout(nest, 0);' +
        '  else ch.port1.postMessage("x");' +
        '}' +
        'setTimeout(nest, 20);' +
        '</script>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
      },
    }),
    { backend: 'mock' },
  );
  for (let i = 0; i < 200 && !logs.length; i += 1) {
    await held.frame();
    await act(() => new Promise((r) => setTimeout(r, 0)));
  }
  assert.deepEqual(logs, ['done']);
  // after the nesting's own 4ms ones: the message's delivery and the
  // timeout its handler set, each at 0ms (a frame the page's rendering asks
  // for, 16ms, comes among them)
  const after = armed
    .slice(armed.lastIndexOf(20) + 1)
    .filter((ms) => ms !== 16);
  assert.deepEqual(after.slice(-2), [0, 0], armed.join());
});

test('a timer further off than the runtime can wait is armed a part at a time', async (t) => {
  // WPT's webaudio audioparam-large-endtime: an automation event 1e300s away
  // arms a timer for it, which Node fires after 1ms where it is asked to
  // wait longer than 2^31 - 1ms, and every timer due before it ran with it,
  // the harness's own timeout among them
  const held = holdClock(t, timerClock);
  const armed: number[] = [];
  const arm = timerClock.arm.bind(timerClock);
  t.mock.method(timerClock, 'arm', (step: () => void, ms: number) => {
    armed.push(ms);
    return arm(step, ms);
  });
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>' +
        'var c = new OfflineAudioContext(1, 128, 44100);' +
        'c.createGain().gain.linearRampToValueAtTime(0.1, 1e300);' +
        'setTimeout(function () { console.log("soon"); }, 50);' +
        '</script>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void logs.push(level === 'log' ? text : `${level}: ${text}`),
      },
    }),
    { backend: 'mock' },
  );
  for (let i = 0; i < 200 && !logs.length; i += 1) {
    await held.frame();
    await act(() => new Promise((r) => setTimeout(r, 0)));
  }
  assert.deepEqual(logs, ['soon']);
  assert.ok(armed.includes(2 ** 31 - 1), armed.join());
  assert.ok(
    armed.every((ms) => ms <= 2 ** 31 - 1),
    armed.join(),
  );
});

test("a timer's timeout is a Web IDL long, taken modulo 2^32", async (t) => {
  // HTML 8.6's timeout is a `long`: 2^32ms is 0ms, 2^32 + 5 is 5 and 2^31
  // is negative, so 0 (WPT's type-long-settimeout and -setinterval, whose
  // 2^32ms timer runs before a 100ms one). Taken as it was, the page waited
  // 2^32ms, and the timer meant to fail the test ran first
  const held = holdClock(t, timerClock);
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>' +
        'var order = [];' +
        'function note(n) { order.push(n); if (order.length === 4) console.log(order.join()); }' +
        'setTimeout(function () { note("late"); }, 100);' +
        'setTimeout(function () { note("2^32"); }, Math.pow(2, 32));' +
        'setTimeout(function () { note("2^32+5"); }, Math.pow(2, 32) + 5);' +
        'var i = setInterval(function () { clearInterval(i); note("2^31"); }, Math.pow(2, 31));' +
        '</script>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void logs.push(level === 'log' ? text : `${level}: ${text}`),
      },
    }),
    { backend: 'mock' },
  );
  for (let i = 0; i < 200 && !logs.length; i += 1) {
    await held.frame();
    await act(() => new Promise((r) => setTimeout(r, 0)));
  }
  assert.deepEqual(logs, ['2^32,2^31,2^32+5,late']);
});

test('an idle callback waits for an idle period, which a page running timer after timer has none of, or for its timeout', async (t) => {
  // requestidlecallback: a callback ran a millisecond after it was asked
  // for whatever the page was doing, with a plain object for its deadline
  // (callback-timeout-when-busy, basic). A period starts once no timer of
  // the page's is due soon, and its deadline is an `IdleDeadline`; a
  // callback with a timeout the page's timers outlast runs at its timeout
  // with `didTimeout` and no time left, and with no `this`, as Web IDL
  // invokes a callback
  const held = holdClock(t, timerClock);
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>' +
        'var order = [];' +
        'requestIdleCallback(function (d) {' +
        '  "use strict";' +
        '  order.push("idle " + Object.prototype.toString.call(d) + " " + d.didTimeout + " " + (d.timeRemaining() <= 50) + " " + (this === undefined));' +
        '  console.log(order.join());' +
        '});' +
        'requestIdleCallback(function (d) {' +
        '  order.push("timeout " + d.didTimeout + " " + d.timeRemaining());' +
        '}, { timeout: 30 });' +
        'var left = 6;' +
        'function busy() { order.push("task"); if (--left) setTimeout(busy, 0); }' +
        'setTimeout(busy, 0);' +
        'try { new IdleDeadline(); } catch (e) { order.push(e.name); }' +
        '</script>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void logs.push(level === 'log' ? text : `${level}: ${text}`),
      },
    }),
    { backend: 'mock' },
  );
  for (let i = 0; i < 200 && !logs.length; i += 1) {
    await held.frame();
    await act(() => new Promise((r) => setTimeout(r, 0)));
  }
  assert.equal(logs.length, 1, logs.join('\n'));
  const order = logs[0].split(',');
  // the timeout's while the page is still busy, and the idle period's
  // once it is not
  assert.equal(order[0], 'TypeError');
  const timedOut = order.indexOf('timeout true 0');
  assert.ok(timedOut > 0 && timedOut < order.lastIndexOf('task'), logs[0]);
  assert.equal(order.filter((step) => step === 'task').length, 6, logs[0]);
  assert.equal(
    order[order.length - 1],
    'idle [object IdleDeadline] false true true',
  );
});

test("timers of one realm due together are tasks apart: what the first resolves of another realm's runs before the second", async (t) => {
  // HTML 8.1.7.3: a microtask checkpoint follows each task, and windows of
  // one origin share the event loop, so a page's `await` on a promise its
  // frame resolves goes on before the frame's next task. Two timers due
  // at once ran back to back, the drain of the page's microtasks after
  // both (WPT's navigate-history-traversal-during-onnavigate, under load:
  // the opener read its popup's index after the popup's next traversal)
  const held = holdClock(t, timerClock);
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>' +
        'window.go = null;' +
        'new Promise(function (r) { window.go = r; }).then(function () {' +
        '  console.log("saw " + frames[0].x);' +
        '});' +
        '</script>' +
        '<iframe srcdoc="<script>' +
        "setTimeout(function () { x = 'first'; parent.go(); }, 0);" +
        "setTimeout(function () { x = 'second'; }, 0);" +
        '</script>"></iframe>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) =>
          void (level === 'log' && logs.push(text)),
      },
    }),
    { backend: 'mock' },
  );
  for (let i = 0; i < 200 && !logs.length; i += 1) {
    await held.frame();
    await act(() => new Promise((r) => setTimeout(r, 0)));
  }
  assert.deepEqual(logs, ['saw first']);
});

test("an animation frame follows the display's rate, counted from the frame before and not from the end of its work", async (t) => {
  // a clock the test moves a millisecond at a time
  let time = 0;
  const waiting = new Map<object, { step: () => void; at: number }>();
  t.mock.method(timerClock, 'now', () => time);
  t.mock.method(timerClock, 'arm', (step: () => void, ms: number) => {
    const handle = {};
    waiting.set(handle, { step, at: time + ms });
    return handle;
  });
  t.mock.method(timerClock, 'disarm', (handle: object) => {
    waiting.delete(handle);
  });
  const frames: number[] = [];
  const view = await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>' +
        'requestAnimationFrame(function f() {' +
        '  console.log("frame");' +
        '  requestAnimationFrame(f);' +
        '});' +
        '</script>',
      partial: false,
      scripts: {
        log: (level: string) => void (level === 'log' && frames.push(time)),
      },
    }),
    { backend: 'mock' },
  );
  // a display at 120Hz
  (
    view.windowNode as unknown as { window: { frameInterval: number } }
  ).window.frameInterval = 1000 / 120;
  for (let i = 0; i < 2000 && frames.length < 60; i += 1) {
    time += 1;
    const due = [...waiting].filter(([, timer]) => timer.at <= time);
    await act(async () => {
      for (const [handle, timer] of due) {
        waiting.delete(handle);
        timer.step();
      }
    });
  }
  const last = frames.slice(-40);
  const each = (last.at(-1)! - last[0]!) / (last.length - 1);
  assert.ok(Math.abs(each - 1000 / 120) < 0.5, `a frame every ${each}ms`);
});
