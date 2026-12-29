// A page's promise rejected with nothing to handle it (HTML 8.1.6.3):
// `unhandledrejection`, and `rejectionhandled` once something handles it.
// WPT's html/webappapis/scripting/processing-model-2/unhandled-promise-
// rejections is the check.
import { afterEach, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, renderX11 } from 'react-x11/test';

import { Html } from '../../src/html/index.js';
import { preloadHtmlScripts } from '../../src/html/scripts/hook.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { timerClock } from '../../src/html/scripts/host.js';

afterEach(cleanup);
await preloadHtmlScripts();

const test = SCRIPTS_CONTAINED ? nodeTest : nodeTest.skip;

test('a rejection handled after the page was told of it is rejectionhandled, and what its handler throws is reported', async () => {
  const logs: string[] = [];
  // all it said, for a failure to tell a page that never ran from one that
  // heard nothing: on CI it once logged nothing in five seconds
  const said: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>console.info("ran");' +
        'var reason = new Error("e");' +
        'window.onerror = function (m, f, l, c, error) { console.log("onerror " + error.message); };' +
        'window.onunhandledrejection = function (e) { console.log("unhandled " + (e.reason === reason)); };' +
        'window.onrejectionhandled = function (e) {' +
        '  console.log("handled " + (e.promise === p) + " " + (e.reason === reason) + " " + e.cancelable);' +
        '  throw new Error("e2"); };' +
        'var p = Promise.reject(reason);' +
        'setTimeout(function () { setTimeout(function () { p.catch(function () {}); }, 0); }, 0);' +
        '</script>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) => {
          said.push(`${level}: ${text}`);
          if (level === 'log') logs.push(text);
        },
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (logs.length < 3 && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(
    logs,
    ['unhandled true', 'handled true true false', 'onerror e2'],
    `it said:\n${said.join('\n')}`,
  );
});

test('a rejection is told before a timer the page sets after it, which another timer brings along early', async (t) => {
  // Node wakes a timer up to a millisecond early, and a page timer runs every
  // other due by its own time: a frame's ran one the page set after a
  // rejection, which handled the promise, ahead of the report waiting on the
  // runtime's clock. One page in 270 heard nothing. Here a timer of no wait
  // set by another runs as that one's turn ends, which no clock comes before
  const { arm } = timerClock;
  let inside = false;
  t.mock.method(timerClock, 'arm', (step: () => void, ms: number) => {
    if (ms > 0) return arm(step, ms);
    const run = (): void => {
      inside = true;
      try {
        step();
      } finally {
        inside = false;
      }
    };
    if (inside) process.nextTick(run);
    else setImmediate(run);
    return undefined;
  });
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>' +
        'window.onunhandledrejection = function () { console.log("unhandled"); };' +
        'window.onrejectionhandled = function () { console.log("handled"); };' +
        'var p = Promise.reject(new Error("e"));' +
        'setTimeout(function () { setTimeout(function () {' +
        '  console.log("caught"); p.catch(function () {}); }, 0); }, 0);' +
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
  const end = Date.now() + 5000;
  while (!logs.includes('handled') && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, ['unhandled', 'caught', 'handled']);
});

test('a rejection the page handles in its own unhandledrejection is never rejectionhandled', async () => {
  // HTML 8.1.6.3: a promise is outstanding only where it is still unhandled
  // once `unhandledrejection` has been heard. The runtime tells
  // `rejectionHandled` of one handled in the event all the same, and the
  // page heard `rejectionhandled` (WPT's promise-rejection-events-attached-
  // in-event and disallow-crossorigin). One handled in a later task still is
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>' +
        'var inEvent = Promise.reject(new Error("a"));' +
        'var later = Promise.reject(new Error("b"));' +
        'window.onunhandledrejection = function (e) {' +
        '  if (e.promise === inEvent) { console.log("unhandled a"); inEvent.catch(function () {}); }' +
        '  else { console.log("unhandled b"); setTimeout(function () { later.catch(function () {}); }, 0); }' +
        '};' +
        'window.onrejectionhandled = function (e) {' +
        '  console.log("handled " + (e.promise === inEvent ? "a" : "b")); };' +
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
  const end = Date.now() + 5000;
  while (!logs.includes('handled b') && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  // and a few turns more, for a `rejectionhandled` of `a` to come if it would
  for (let i = 0; i < 5; i += 1) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, ['unhandled a', 'unhandled b', 'handled b']);
});

test('a rejection the page handled while it heard of another of its batch is never unhandledrejection', async () => {
  // HTML 8.1.6.3, "notify about rejected promises": each promise of the
  // list is skipped whose [[PromiseIsHandled]] is true by its turn, which
  // the runtime tells all the same (WPT's promise-rejection-events-many-
  // promises, "handling a reported batch")
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>' +
        'var ps = [1, 2, 3, 4].map(function (i) { return Promise.reject(new Error("r" + i)); });' +
        'var told = [];' +
        'window.onunhandledrejection = function (e) {' +
        '  told.push(ps.indexOf(e.promise));' +
        '  if (told.length === 1) ps.forEach(function (p) { p.catch(function () {}); });' +
        '};' +
        'setTimeout(function () { setTimeout(function () { console.log("told " + told.join(",")); }, 50); }, 0);' +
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
  const end = Date.now() + 5000;
  while (!logs.length && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, ['told 0']);
});

test("a rejection of a frame's realm that is gone is no one's, and ends nothing", async () => {
  // WPT's service-workers/partitioned*: a frame's async `unload` listener
  // rejected as the frame was taken out, and with its engine disposed the
  // rejection fell to the host's listeners as the host's own, and with none
  // to Node's default, which ended the process
  const logs: string[] = [];
  const heard: unknown[] = [];
  const onRejection = (reason: unknown): void => void heard.push(reason);
  process.on('unhandledRejection', onRejection);
  try {
    await renderX11(
      React.createElement(Html, {
        source:
          '<!doctype html><body><iframe id="f" srcdoc="' +
          "<script>addEventListener('unload', async function () { await null; throw new Error('gone'); });</script>" +
          '"></iframe><script>' +
          'document.getElementById("f").onload = function () {' +
          '  document.getElementById("f").remove();' +
          '  setTimeout(function () { setTimeout(function () { console.log("still here"); }, 50); }, 0);' +
          '};' +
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
    const end = Date.now() + 5000;
    while (!logs.length && Date.now() < end) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    assert.deepEqual(logs, ['still here']);
    assert.deepEqual(heard, [], 'the host heard nothing of it');
  } finally {
    process.off('unhandledRejection', onRejection);
  }
});

test('a rejection is told after what its own task queued before it, whatever was waiting to be told already', async () => {
  // HTML 8.1.6.3 queues a task for each checkpoint: told with an earlier
  // one's, the second went ahead of the toggle queued before it
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>' +
        'function queue(run) { var d = document.createElement("details"); d.ontoggle = run; d.setAttribute("open", ""); }' +
        'onunhandledrejection = function (e) { e.preventDefault(); console.log(e.reason); };' +
        'Promise.reject("first");' +
        'queue(function () { Promise.reject("second"); queue(function () { console.log("task"); }); });' +
        // an empty address is no address, and errs in a task too
        'var s = document.createElement("script"); s.setAttribute("src", "");' +
        's.onerror = function () { console.log("no address"); }; document.body.append(s);' +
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
  const end = Date.now() + 5000;
  while (logs.length < 4 && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(
    logs.filter((l) => l !== 'no address'),
    ['first', 'task', 'second'],
  );
  assert.ok(logs.includes('no address'), logs.join());
});

test('a rejection is told before a timer of the same script, where work after the script held the report past the timer’s wait', async () => {
  // the runtime tells of a rejection once all that is running has ended: on a
  // slow machine the first layout took longer than the page's timer waited,
  // which then ran first and heard of nothing
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>' +
        'var heard = 0; window.onunhandledrejection = function () { heard += 1; };' +
        'Promise.reject(new Error("e"));' +
        'setTimeout(function () { console.log("heard " + heard); }, 20);' +
        'console.log("stall");' +
        '</script>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) => {
          if (level !== 'log') return;
          logs.push(text);
          if (text !== 'stall') return;
          // after the script, and before the runtime tells of anything
          queueMicrotask(() => {
            const until = performance.now() + 60;
            while (performance.now() < until);
          });
        },
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (logs.length < 2 && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, ['stall', 'heard 1']);
});

test('a timer due before its own script ended runs ahead of the script’s rejections, which a task queued in it may handle', async () => {
  // WPT's promise-rejection-events: a 10ms timer an early test set came due
  // while the file still ran, and what a later one rejected was told with it,
  // ahead of the task that handled the promise
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>' +
        'window.onunhandledrejection = function () { console.log("unhandled"); };' +
        'setTimeout(function () { console.log("timer"); }, 8);' +
        'var p = Promise.reject(new Error("e"));' +
        'for (var until = performance.now() + 20; performance.now() < until;);' +
        'setTimeout(function () { p.catch(function () {}); console.log("caught"); }, 0);' +
        'setTimeout(function () { console.log("done"); }, 60);' +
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
  const end = Date.now() + 5000;
  while (!logs.includes('done') && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, ['timer', 'caught', 'done']);
});

test('a report held past a timer keeps its place behind the tasks queued before it', async () => {
  // a details' toggle, queued in the script, handles the promise: the timer
  // that waits for the report must not bring it ahead of that
  const logs: string[] = [];
  await renderX11(
    React.createElement(Html, {
      source:
        '<!doctype html><body><script>' +
        'window.onunhandledrejection = function (e) { console.log("unhandled " + e.reason.message); };' +
        'var p = Promise.reject(new Error("caught")); Promise.reject(new Error("lost"));' +
        'setTimeout(function () { console.log("timer"); }, 20);' +
        'var d = document.createElement("details");' +
        'd.ontoggle = function () { p.catch(function () {}); console.log("toggle"); };' +
        'd.setAttribute("open", "");' +
        'console.log("stall");' +
        '</script>',
      partial: false,
      baseUrl: 'https://example.test/page.html',
      scripts: {
        log: (level: string, text: string) => {
          if (level !== 'log') return;
          logs.push(text);
          if (text !== 'stall') return;
          queueMicrotask(() => {
            const until = performance.now() + 60;
            while (performance.now() < until);
          });
        },
      },
    }),
    { backend: 'mock' },
  );
  const end = Date.now() + 5000;
  while (!logs.includes('timer') && Date.now() < end) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  assert.deepEqual(logs, ['stall', 'toggle', 'unhandled lost', 'timer']);
});
