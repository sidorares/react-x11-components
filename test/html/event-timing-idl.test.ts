// Event Timing 1's interfaces as Web IDL has them: `EventCounts` a maplike
// whose @@iterator is its `entries`, `performance.eventCounts` and
// `interactionCount` attributes that check what they are read off, and a
// `PerformanceEventTiming` that names its target (`targetSelector`).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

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
