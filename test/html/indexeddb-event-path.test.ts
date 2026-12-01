// A request's events go through its transaction and its database (IndexedDB
// 3, 4.2 "get the parent"): `success` does not bubble, but a listener
// capturing on the database or the transaction hears it, before the
// request's own.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a request’s success is captured on its database and transaction, and bubbles to neither',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'var r = [];' +
        'var open = indexedDB.open("path", 1);' +
        'open.onupgradeneeded = function () { open.result.createObjectStore("s"); };' +
        'open.onsuccess = function () {' +
        '  var db = open.result;' +
        '  var tx = db.transaction("s", "readwrite");' +
        '  db.addEventListener("success", function () { r.push("capture db"); }, true);' +
        '  db.addEventListener("success", function () { r.push("bubble db"); });' +
        '  tx.addEventListener("success", function () { r.push("capture tx"); }, true);' +
        '  tx.addEventListener("success", function () { r.push("bubble tx"); });' +
        '  tx.objectStore("s").put(1, 1).onsuccess = function () { r.push("request"); };' +
        '  tx.oncomplete = function () { console.log("out " + r.join("|")); };' +
        '};' +
        '</script>',
    );
    assert.equal(await page.until('out'), 'capture db|capture tx|request');
  },
);
