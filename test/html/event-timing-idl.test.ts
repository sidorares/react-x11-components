// Event Timing 1's interfaces as Web IDL has them: `EventCounts` a maplike
// whose @@iterator is its `entries`, `performance.eventCounts` and
// `interactionCount` attributes that check what they are read off, and a
// `PerformanceEventTiming` that names its target (`targetSelector`).
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cleanup } from 'react-x11/test';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

afterEach(cleanup);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'Event Timing’s interfaces are in Web IDL’s shape',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'function threw(f) { try { f(); return "none"; } catch (e) { return e.name; } }' +
        'var P = Performance.prototype, E = EventCounts.prototype;' +
        'var g = Object.getOwnPropertyDescriptor(P, "eventCounts").get;' +
        'console.log("out " + [EventCounts.length, E.forEach.length, E[Symbol.iterator] === E.entries,' +
        '  g.name, threw(function () { return P.eventCounts; }), threw(function () { return P.interactionCount; }),' +
        '  performance.eventCounts.get("click"), "targetSelector" in PerformanceEventTiming.prototype].join("|"));' +
        '</script>',
    );
    assert.equal(
      await page.until('out'),
      '0|1|true|get eventCounts|TypeError|TypeError|0|true',
    );
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'the timeline’s interfaces are in Web IDL’s shape, each entry with an id and its navigation’s',
  async () => {
    // WPT's performance-timeline/idlharness, navigation-id-initial-load and
    // navigation-id-mark-measure
    const page = await scriptedPage(
      '<script>' +
        'function threw(f) { try { f(); return "none"; } catch (e) { return e.name; } }' +
        'var P = Performance.prototype, a = performance.mark("a"), b = performance.mark("b");' +
        'var enumerable = function (o) { return function (n) { return Object.getOwnPropertyDescriptor(o, n).enumerable; }; };' +
        'console.log("out " + [Object.keys(performance).filter(function (n) { return n[0] !== "_"; }).length, PerformanceEntry.length, P.getEntriesByName.length, P.now.length,' +
        '  ["now", "timeOrigin", "getEntries", "getEntriesByType", "getEntriesByName", "timing", "navigation", "toJSON"].every(enumerable(P)),' +
        '  ["observe", "disconnect", "takeRecords"].every(enumerable(PerformanceObserver.prototype)),' +
        '  threw(function () { performance.getEntriesByType(); }), threw(function () { P.now.call({}); }), threw(function () { P.timeOrigin; }),' +
        '  threw(function () { PerformanceObserver.prototype.disconnect.call({}); }), threw(function () { PerformanceObserver.prototype.takeRecords.call({}); }),' +
        '  a.id !== b.id, a.navigationId > 0, a.toJSON().navigationId === a.navigationId,' +
        '  performance.getEntries().every(function (e) { return e.navigationId === a.navigationId; })].join("|"));' +
        '</script>',
    );
    assert.equal(
      await page.until('out'),
      '0|0|1|0|true|true|TypeError|TypeError|TypeError|TypeError|TypeError|true|true|true|true',
    );
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a worker’s Performance has none of Event Timing’s members, which are a window’s',
  async () => {
    // Event Timing 1, 3.4: `[Exposed=Window] partial interface Performance`
    const worker =
      'var P = Performance.prototype;' +
      'postMessage(["eventCounts" in P, "interactionCount" in P, typeof EventCounts, typeof performance.now, "timing" in performance, performance.mark("m").navigationId].join("|"));';
    const page = await scriptedPage(
      '<script>' +
        `var w = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}], { type: "text/javascript" })));` +
        'w.onmessage = function (e) { console.log("out " + e.data); };' +
        '</script>',
    );
    assert.equal(
      await page.until('out'),
      'false|false|undefined|function|false|0',
    );
  },
);
