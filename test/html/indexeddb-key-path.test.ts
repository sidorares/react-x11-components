// A key path names an object's own properties (IndexedDB 3, 7.3), and a
// generated key is defined in a value, never set through it (7.7): what
// `Object.prototype` holds is neither read for a key nor written to, and a
// value no key can be put in is a `DataError` as it is stored.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a key path reads own properties, and a generated key is defined past the prototype chain',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'var r = [];' +
        'var called = false;' +
        'function threw(f) { try { f(); return "none"; } catch (e) { return e.name; } }' +
        'var open = indexedDB.open("paths", 1);' +
        'open.onupgradeneeded = function () {' +
        '  open.result.createObjectStore("deep", { keyPath: "a.b.c", autoIncrement: true });' +
        '  open.result.createObjectStore("id", { keyPath: "id", autoIncrement: true });' +
        '};' +
        'open.onsuccess = function () {' +
        '  Object.prototype.a = { b: { c: "on proto" } };' +
        '  Object.defineProperty(Object.prototype, "id", { configurable: true, set: function () { called = true; } });' +
        '  var tx = open.result.transaction(["deep", "id"], "readwrite");' +
        '  var deep = tx.objectStore("deep");' +
        '  r.push(threw(function () { deep.put({ a: { b: "foo" } }); }));' +
        '  deep.put({});' +
        '  tx.objectStore("id").put({});' +
        '  deep.get(1).onsuccess = function (e) {' +
        '    var v = e.target.result;' +
        '    r.push(v.hasOwnProperty("a"), v.a.b.c, Object.prototype.a.b.c);' +
        '  };' +
        '  tx.objectStore("id").get(1).onsuccess = function (e) {' +
        '    r.push(e.target.result.hasOwnProperty("id"), called);' +
        '    delete Object.prototype.a;' +
        '    delete Object.prototype.id;' +
        '    console.log("out " + r.join("|"));' +
        '  };' +
        '};' +
        '</script>',
    );
    assert.equal(
      await page.until('out'),
      'DataError|true|1|on proto|true|false',
    );
  },
);
