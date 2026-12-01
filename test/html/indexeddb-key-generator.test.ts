// A store's key generator (IndexedDB 3, 2.11) moves only for a record that
// is stored: a put a unique index refuses leaves it where it was, as every
// browser has it, so the add after it takes the number it would have.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a store that fails takes no number from the key generator',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'var r = [];' +
        'var open = indexedDB.open("generator", 1);' +
        'open.onupgradeneeded = function () {' +
        '  var s = open.result.createObjectStore("s", { keyPath: "id", autoIncrement: true });' +
        '  s.createIndex("k", "k", { unique: true });' +
        '};' +
        'open.onsuccess = function () {' +
        '  var s = open.result.transaction("s", "readwrite").objectStore("s");' +
        '  s.add({ k: "a" }).onsuccess = function (e) { r.push(e.target.result); };' +
        '  var refused = s.put({ k: "a" });' +
        '  refused.onerror = function (e) { e.preventDefault(); r.push(refused.error.name); };' +
        '  s.add({ k: "b" }).onsuccess = function (e) {' +
        '    r.push(e.target.result);' +
        '    console.log("out " + r.join("|"));' +
        '  };' +
        '};' +
        '</script>',
    );
    assert.equal(await page.until('out'), '1|ConstraintError|2');
  },
);
