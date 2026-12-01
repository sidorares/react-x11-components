// A new index is filled as a step of its transaction, after the requests
// asked before it (IndexedDB 3, 4.5 `createIndex`): those writes are not
// checked against it, and where the records then share a key, a unique
// index aborts the upgrade with a ConstraintError, after their successes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a unique index made over records that share a key aborts the upgrade once the writes before it succeed',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'var r = [];' +
        'var open = indexedDB.open("population", 1);' +
        'open.onupgradeneeded = function () {' +
        '  var db = open.result;' +
        '  var s = db.createObjectStore("s");' +
        '  s.add({ k: "same" }, 1).onsuccess = function () { r.push("one"); };' +
        '  s.add({ k: "same" }, 2).onsuccess = function () { r.push("two"); };' +
        '  s.createIndex("k", "k", { unique: true });' +
        '  db.onerror = function () { r.push("error"); };' +
        '  open.transaction.onabort = function () { r.push("abort " + open.transaction.error.name); };' +
        '};' +
        'open.onsuccess = function () { r.push("success"); console.log("out " + r.join("|")); };' +
        'open.onerror = function () { r.push(open.error.name); console.log("out " + r.join("|")); };' +
        '</script>',
    );
    assert.equal(
      await page.until('out'),
      'one|two|abort ConstraintError|AbortError',
    );
  },
);
