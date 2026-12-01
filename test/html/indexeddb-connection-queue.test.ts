// A database's connection queue (IndexedDB 3, 2.1.1): an open or a delete
// runs once every one asked before it has finished. A version change tells
// the other open connections first, then the request that it is `blocked`
// where one stays open, and goes on once each has closed.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

(SCRIPTS_CONTAINED ? test : test.skip)(
  'opens and deletes wait in turn, each blocked until the connections before it close',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'var r = [];' +
        'var first = indexedDB.open("queue", 1);' +
        'first.onsuccess = function () {' +
        '  var db = first.result;' +
        '  db.onversionchange = function (e) { r.push("first versionchange " + e.newVersion); };' +
        '  var up = indexedDB.open("queue", 2);' +
        '  up.onblocked = function () { r.push("up blocked"); db.close(); };' +
        '  up.onupgradeneeded = function () { r.push("up upgradeneeded"); };' +
        '  up.onsuccess = function () {' +
        '    r.push("up success");' +
        '    var later = up.result;' +
        '    later.onversionchange = function () { r.push("later versionchange"); setTimeout(function () { later.close(); }, 0); };' +
        '  };' +
        '  var del = indexedDB.deleteDatabase("queue");' +
        '  del.onblocked = function () { r.push("delete blocked"); };' +
        '  del.onsuccess = function () { r.push("delete success"); console.log("out " + r.join("|")); };' +
        '};' +
        '</script>',
    );
    assert.equal(
      await page.until('out'),
      'first versionchange 2|up blocked|up upgradeneeded|up success|later versionchange|delete blocked|delete success',
    );
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a connection that closes in its own versionchange listener blocks nothing',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'var r = [];' +
        'var first = indexedDB.open("unblocked", 1);' +
        'first.onsuccess = function () {' +
        '  var db = first.result;' +
        '  db.onversionchange = function () { Promise.resolve().then(function () { db.close(); }); };' +
        '  var up = indexedDB.open("unblocked", 2);' +
        '  up.onblocked = function () { r.push("blocked"); };' +
        '  up.onsuccess = function () { r.push("success"); console.log("out " + r.join("|")); };' +
        '};' +
        '</script>',
    );
    assert.equal(await page.until('out'), 'success');
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a connection closed while it is upgraded answers its open with an AbortError once the upgrade completes',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'var r = [];' +
        'var open = indexedDB.open("closed-upgrade", 1);' +
        'var db;' +
        'open.onupgradeneeded = function () {' +
        '  db = open.result;' +
        '  db.createObjectStore("s");' +
        '  db.close();' +
        '  open.transaction.oncomplete = function () { r.push("complete"); };' +
        '};' +
        'open.onsuccess = function () { r.push("success"); console.log("out " + r.join("|")); };' +
        'open.onerror = function () {' +
        '  r.push(open.error.name, db.version, db.objectStoreNames.length);' +
        '  console.log("out " + r.join("|"));' +
        '};' +
        '</script>',
    );
    assert.equal(await page.until('out'), 'complete|AbortError|1|1');
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'closing the last connection lets a blocked open go on in a task of its own, not inside close()',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'var r = [];' +
        'var first = indexedDB.open("close-later", 1);' +
        'first.onsuccess = function () {' +
        '  var db = first.result;' +
        '  var up = indexedDB.open("close-later", 2);' +
        '  up.onblocked = function () { db.close(); r.push("closed"); };' +
        '  up.onupgradeneeded = function () { r.push("upgradeneeded"); };' +
        '  up.onsuccess = function () { console.log("out " + r.join("|")); };' +
        '};' +
        '</script>',
    );
    assert.equal(await page.until('out'), 'closed|upgradeneeded');
  },
);
