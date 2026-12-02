// What a store's or an index's request asks first (IndexedDB 3, 4.5 and
// 4.6): its arguments, then whether the store or the index was deleted,
// then whether the transaction is active, then whether it may write, and
// the key only after all of them. A transaction is active through the task
// that made it and those that fire its requests' events, the microtasks
// after them among them, so a promise that awaits a request goes on in it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a request on a deleted store, an inactive transaction or a read-only one throws in IndexedDB’s order',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'var r = [];' +
        'function threw(f) { try { f(); return "none"; } catch (e) { return e.name; } }' +
        'var open = indexedDB.open("order", 1);' +
        'open.onupgradeneeded = function () {' +
        '  var db = open.result;' +
        '  db.createObjectStore("s");' +
        '  var gone = db.createObjectStore("gone");' +
        '  var index = gone.createIndex("i", "x");' +
        '  db.deleteObjectStore("gone");' +
        '  setTimeout(function () {' +
        '    r.push(threw(function () { gone.get({}); }), threw(function () { index.count({}); }));' +
        '  }, 0);' +
        '};' +
        'open.onsuccess = function () {' +
        '  var db = open.result;' +
        '  var tx = db.transaction("s", "readonly");' +
        '  var store = tx.objectStore("s");' +
        '  r.push(threw(function () { store.put(1, {}); }), threw(function () { store.get({}); }));' +
        '  setTimeout(function () {' +
        '    r.push(threw(function () { store.get({}); }), threw(function () { store.put(1, {}); }), threw(function () { store.getAll(null, -1); }));' +
        '    var rw = db.transaction("s", "readwrite").objectStore("s");' +
        '    var put = rw.put("a", 1);' +
        '    new Promise(function (go) { put.onsuccess = go; }).then(function () {' +
        '      r.push(threw(function () { rw.get(1); }));' +
        '      console.log("out " + r.join("|"));' +
        '    });' +
        '  }, 0);' +
        '};' +
        '</script>',
    );
    assert.equal(
      await page.until('out'),
      'InvalidStateError|InvalidStateError|ReadOnlyError|DataError|TransactionInactiveError|TransactionInactiveError|TypeError|none',
    );
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a request a success listener asks is answered in a task of its own, and commit() leaves a transaction inactive',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'var r = [];' +
        'function threw(f) { try { f(); return "none"; } catch (e) { return e.name; } }' +
        'var open = indexedDB.open("spin", 1);' +
        'open.onupgradeneeded = function () { open.result.createObjectStore("s"); };' +
        'open.onsuccess = function () {' +
        '  var db = open.result;' +
        '  var tx = db.transaction("s", "readonly");' +
        '  var store = tx.objectStore("s");' +
        '  var spins = 0, spinning = true, ticks = 0;' +
        '  (function spin() { if (!spinning) return; spins += 1; store.get(0).onsuccess = spin; })();' +
        '  (function tick() {' +
        '    ticks += 1;' +
        '    if (ticks < 5) { setTimeout(tick, 0); return; }' +
        '    spinning = false;' +
        '    r.push(spins > 1, spins < 1000);' +
        '    var w = db.transaction("s", "readwrite");' +
        '    var ws = w.objectStore("s");' +
        '    ws.put(1, 1);' +
        '    w.commit();' +
        '    r.push(threw(function () { ws.put(2, 2); }), threw(function () { w.commit(); }), threw(function () { w.abort(); }));' +
        '    w.oncomplete = function () { console.log("out " + r.join("|")); };' +
        '  })();' +
        '};' +
        '</script>',
    );
    assert.equal(
      await page.until('out'),
      'true|true|TransactionInactiveError|InvalidStateError|InvalidStateError',
    );
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a transaction waits for an earlier one it overlaps where either writes, and a throw after commit() leaves it to commit',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'var r = [];' +
        'window.onerror = function () { return true; };' +
        'var open = indexedDB.open("waits", 1);' +
        'open.onupgradeneeded = function () { open.result.createObjectStore("s"); };' +
        'open.onsuccess = function () {' +
        '  var db = open.result;' +
        '  var one = db.transaction("s", "readwrite");' +
        '  one.oncomplete = function () { r.push("one"); };' +
        '  var store = one.objectStore("s");' +
        '  store.put("a", 1).onsuccess = function () {' +
        '    var two = db.transaction("s", "readonly");' +
        '    two.oncomplete = function () {' +
        '      r.push("two");' +
        '      var three = db.transaction("s", "readwrite");' +
        '      var put = three.objectStore("s").put("c", 3);' +
        '      three.commit();' +
        '      put.onsuccess = function () { throw new Error("after commit"); };' +
        '      three.oncomplete = function () { r.push("committed"); console.log("out " + r.join("|")); };' +
        '      three.onabort = function () { r.push("aborted"); console.log("out " + r.join("|")); };' +
        '    };' +
        '    store.put("b", 2);' +
        '  };' +
        '};' +
        '</script>',
    );
    assert.equal(await page.until('out'), 'one|two|committed');
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a change to the schema checks for an upgrade, then that it is active, then its arguments',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'var r = [];' +
        'function threw(f) { try { f(); return "none"; } catch (e) { return e.name; } }' +
        'var open = indexedDB.open("schema", 1);' +
        'open.onupgradeneeded = function () {' +
        '  var db = open.result;' +
        '  var s = db.createObjectStore("s");' +
        '  s.createIndex("i", "x");' +
        '  r.push(threw(function () { db.createObjectStore("s", { keyPath: "not valid" }); }));' +
        '  open.transaction.abort();' +
        '  r.push(' +
        '    threw(function () { db.createObjectStore("t", { keyPath: "-bad-" }); }),' +
        '    threw(function () { db.deleteObjectStore("nothing"); }),' +
        '    threw(function () { s.deleteIndex("i"); }),' +
        '    threw(function () { s.index("i"); })' +
        '  );' +
        '};' +
        'open.onerror = function () {' +
        '  r.push(threw(function () { open.result; }));' +
        '  console.log("out " + r.join("|"));' +
        '};' +
        '</script>',
    );
    assert.equal(
      await page.until('out'),
      'SyntaxError|TransactionInactiveError|TransactionInactiveError|InvalidStateError|InvalidStateError|none',
    );
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'an upgrade that committed or aborted is no upgrade by the time its complete or abort is told',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'var r = [];' +
        'function threw(f) { try { f(); return "none"; } catch (e) { return e.name; } }' +
        'function heard(db, open, tx) {' +
        '  r.push(open.transaction === tx,' +
        '    threw(function () { db.createObjectStore("t"); }),' +
        '    threw(function () { db.deleteObjectStore("s"); }));' +
        '}' +
        'function step(version, upgrade, then) {' +
        '  var open = indexedDB.open("ends", version);' +
        '  open.onupgradeneeded = function () { upgrade(open.result, open, open.transaction); };' +
        '  open.onsuccess = function () { open.result.close(); then(); };' +
        '  open.onerror = function (e) { e.preventDefault(); then(); };' +
        '}' +
        'step(1, function (db, open, tx) {' +
        '  db.createObjectStore("s").add(1, 1);' +
        '  tx.oncomplete = function () { heard(db, open, tx); };' +
        '}, function () {' +
        '  step(2, function (db, open, tx) {' +
        '    tx.onabort = function () { heard(db, open, tx); };' +
        '    tx.abort();' +
        '    r.push(threw(function () { db.createObjectStore("t"); }));' +
        '  }, function () {' +
        '    step(3, function (db, open, tx) {' +
        '      tx.onabort = function () { heard(db, open, tx); };' +
        '      tx.objectStore("s").add(2, 1);' +
        '    }, function () { console.log("out " + r.join("|")); });' +
        '  });' +
        '});' +
        '</script>',
    );
    assert.equal(
      await page.until('out'),
      [
        'true|InvalidStateError|InvalidStateError',
        'TransactionInactiveError|true|InvalidStateError|InvalidStateError',
        'true|InvalidStateError|InvalidStateError',
      ].join('|'),
    );
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a transaction is inactive while a value is cloned for it, and a cursor’s update clones once',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'function threw(f) { try { f(); return "none"; } catch (e) { return e.name; } }' +
        'var open = indexedDB.open("clone-inactive", 1);' +
        'open.onupgradeneeded = function () { open.result.createObjectStore("s", { keyPath: "id" }); };' +
        'open.onsuccess = function () {' +
        '  var tx = open.result.transaction("s", "readwrite");' +
        '  var s = tx.objectStore("s"); var r = []; var reads = 0;' +
        '  var v = { id: 1 };' +
        '  Object.defineProperty(v, "x", { enumerable: true, get: function () { r.push(threw(function () { s.get(1); })); return 1; } });' +
        '  s.put(v);' +
        '  s.openCursor().onsuccess = function (e) {' +
        '    var c = e.target.result;' +
        '    var w = {};' +
        '    Object.defineProperty(w, "id", { enumerable: true, get: function () { reads += 1; return 1; } });' +
        '    c.update(w);' +
        '  };' +
        '  tx.oncomplete = function () { console.log("out " + r.join("|") + "|" + reads); };' +
        '};' +
        '</script>',
    );
    assert.equal(await page.until('out'), 'TransactionInactiveError|1');
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'open() drops a version’s fraction, as [EnforceRange] does, and refuses what comes to 0',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'function threw(f) { try { f(); return "none"; } catch (e) { return e.name; } }' +
        'var r = [0.5, NaN, Infinity, -1].map(function (v) { return threw(function () { indexedDB.open("v", v); }); });' +
        'var o = indexedDB.open("version-fraction", 1.5);' +
        'o.onsuccess = function () { r.push(o.result.version); console.log("out " + r.join("|")); };' +
        '</script>',
    );
    assert.equal(
      await page.until('out'),
      'TypeError|TypeError|TypeError|TypeError|1',
    );
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'an array with a hole is no key',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'function threw(f) { try { f(); return "none"; } catch (e) { return e.name; } }' +
        'var sparse = []; sparse[2] = 1;' +
        'console.log("out " + [threw(function () { indexedDB.cmp([, 1], 1); }), threw(function () { indexedDB.cmp(sparse, 1); }), threw(function () { indexedDB.cmp([[1], [, 2]], 1); }), threw(function () { indexedDB.cmp([1, 2], 1); })].join("|"));' +
        '</script>',
    );
    assert.equal(await page.until('out'), 'DataError|DataError|DataError|none');
  },
);

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a transaction with no request left is committing once it is inactive, and abort() throws',
  async () => {
    const page = await scriptedPage(
      '<script>' +
        'function threw(f) { try { f(); return "none"; } catch (e) { return e.name; } }' +
        'var open = indexedDB.open("committing", 1);' +
        'open.onupgradeneeded = function () { open.result.createObjectStore("s"); };' +
        'open.onsuccess = function () {' +
        '  var tx = open.result.transaction("s", "readwrite");' +
        '  var r = [];' +
        '  tx.objectStore("s").put(1, 1).onsuccess = function () {' +
        '    setTimeout(function () { r.push(threw(function () { tx.abort(); })); }, 0);' +
        '  };' +
        '  tx.oncomplete = function () { setTimeout(function () { console.log("out " + r.join("|") + "|complete"); }, 0); };' +
        '  tx.onabort = function () { console.log("out abort"); };' +
        '};' +
        '</script>',
    );
    assert.equal(await page.until('out'), 'InvalidStateError|complete');
  },
);
