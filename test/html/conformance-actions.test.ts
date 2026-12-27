// Where the WPT runner (`scripts/conformance/testharness.tsx`) sends the
// pointer for test_driver's action sequences.
import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';

import { RUNNER_RUNS, runTests } from './conformance-runner.js';

const test = RUNNER_RUNS ? nodeTest : nodeTest.skip;

// The part of testharness.js the runner's reporter asks for, and the part of
// testdriver.js its vendor script fills in.
const HARNESS = `
  var told = [];
  function setup() {}
  function add_result_callback() {}
  function add_completion_callback(tell) { told.push(tell); }
  function end(name) {
    told.forEach(function (tell) {
      tell([{ name: name, status: 0, message: null }], { status: 0, message: null });
    });
  }`;
const LOAD = `<!doctype html>
<script src="/resources/testharness.js"></script>
<script src="/resources/testharnessreport.js"></script>
<script>window.test_driver_internal = {};</script>
<script src="/resources/testdriver-vendor.js"></script>`;
const ACTIONS = {
  'resources/testharness.js': HARNESS,
  // two wheels turned in one tick, each its own way
  'wheels.html': `${LOAD}<script>
    var x = 0, y = 0;
    document.addEventListener('wheel', function (e) { x += e.deltaX; y += e.deltaY; });
    test_driver_internal.action_sequence([
      { type: 'wheel', id: 'v', actions: [{ type: 'scroll', x: 5, y: 5, deltaX: 0, deltaY: 50 }] },
      { type: 'wheel', id: 'w', actions: [{ type: 'scroll', x: 5, y: 5, deltaX: 30, deltaY: 0 }] },
    ]).then(function () { end([Math.round(x), Math.round(y)].join()); }, function (e) { end('failed: ' + e); });
  </script>`,
  'centre.html': `${LOAD}<style>
    #t { position: fixed; left: -100px; top: -25px; width: 200px; height: 75px; background: blue }
  </style><div id="t"></div><script>
    var t = document.getElementById('t'), at = [];
    t.addEventListener('click', function (e) { at.push(e.clientX, e.clientY); });
    test_driver_internal.action_sequence([{ type: 'pointer', id: 'p', actions: [
      { type: 'pointerMove', x: 0, y: 0, origin: t },
      { type: 'pointerDown', button: 0 },
      { type: 'pointerUp', button: 0 },
    ] }]).then(function () { end(at.join()); }, function (e) { end('failed: ' + e); });
  </script>`,
  'sources.html': `${LOAD}<button id="a">a</button> <button id="b">b</button><script>
    var a = document.getElementById('a'), b = document.getElementById('b'), pressed = [];
    [a, b].forEach(function (x) {
      x.addEventListener('mousedown', function () { pressed.push(x.id); });
    });
    test_driver_internal.action_sequence([
      { type: 'pointer', id: 'one', actions: [
        { type: 'pointerMove', x: 0, y: 0, origin: a },
        { type: 'pointerDown', button: 0 },
        { type: 'pointerUp', button: 0 },
      ] },
      { type: 'pointer', id: 'two', actions: [
        { type: 'pointerMove', x: 0, y: 0, origin: b },
        { type: 'pointerDown', button: 0 },
        { type: 'pointerUp', button: 0 },
      ] },
    ]).then(function () { end(pressed.join()); }, function (e) { end('failed: ' + e); });
  </script>`,
  // a pause of another source beside the move, as testdriver writes
  // `.pointerMove().pause(300).pointerUp()`
  'pause.html': `${LOAD}<button id="a">a</button><script>
    var a = document.getElementById('a'), heard = [];
    a.addEventListener('mouseover', function () {
      heard.push('over');
      setTimeout(function () { heard.push('later'); }, 100);
    });
    a.addEventListener('mouseup', function () { heard.push('up'); });
    test_driver_internal.action_sequence([
      { type: 'none', id: 'n', actions: [
        { type: 'pause' }, { type: 'pause', duration: 300 }, { type: 'pause' },
      ] },
      { type: 'pointer', id: 'p', actions: [
        { type: 'pointerDown', button: 0 },
        { type: 'pointerMove', x: 0, y: 0, origin: a },
        { type: 'pointerUp', button: 0 },
      ] },
    ]).then(function () { end(heard.join()); }, function (e) { end('failed: ' + e); });
  </script>`,
};

test('two wheel sources turned in one tick each scroll by what they were asked to', async () => {
  // WPT's uievents/order-of-events/mouse-events/wheel-multiple-sources-
  // deadlock: the second's pixels took the place of the first's
  const [outcome] = await runTests(['wheels.html'], ACTIONS, 60000);
  assert.equal(outcome?.subtests?.[0]?.name, '30,50');
});

test("an action's element origin is its in-view centre point, and each pointer source presses where it is", async () => {
  const names = async (page: string) =>
    (await runTests([page], ACTIONS, 60000)).map((o) =>
      o.subtests?.map((s) => s.name).join(),
    );
  // the part of the box in the viewport is 100 by 50, where its whole box's
  // middle is at (0, 12.5)
  assert.deepEqual(await names('centre.html'), ['50,25']);
  // each tick runs the first source's action, then the second's: the second
  // moved the pointer to b last, and the first presses at a all the same
  assert.deepEqual(await names('sources.html'), ['a,b']);
  // a tick is as long as its pause, from its start: the pause is time for
  // what the move beside it brings about
  assert.deepEqual(await names('pause.html'), ['over,later,up']);
});
