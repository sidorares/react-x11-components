// A worker's IndexedDB is its origin's (IndexedDB 3, 2.1): the databases a
// page opens are the ones its worker does, whichever made them. The page's
// process keeps them, and a worker's thread asks it (`idb-remote.ts`).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerDatabases } from '../../src/html/scripts/idb-remote.js';
import { MemoryIndexedDB } from '../../src/html/scripts/idb-memory.js';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { scriptedPage } from './harness.js';

/** What the page and its worker both run: a store's records written, and
 *  one read. */
const SHARED = `
  function open(name) {
    return new Promise(function (resolve, reject) {
      var r = indexedDB.open(name);
      r.onupgradeneeded = function () {
        r.result.createObjectStore('s').createIndex('by', 'n');
      };
      r.onsuccess = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
    });
  }
  function write(name, records, abort) {
    return open(name).then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction('s', 'readwrite');
        records.forEach(function (r) { tx.objectStore('s').put(r[1], r[0]); });
        tx.oncomplete = tx.onabort = function (e) { db.close(); resolve(e.type); };
        if (abort) tx.abort();
      });
    });
  }
  function read(name) {
    return open(name).then(function (db) {
      return new Promise(function (resolve) {
        var s = db.transaction('s').objectStore('s');
        var all = s.getAll();
        var by = s.index('by').count(IDBKeyRange.lowerBound(2));
        by.onsuccess = function () {
          db.close();
          Promise.all(all.result.map(function (v) {
            return v.b ? v.b.text().then(function (t) { return v.n + t; }) : '' + v.n;
          })).then(function (said) { resolve(said.join() + ' ' + by.result); });
        };
      });
    });
  }
`;

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a page and its worker have one set of databases, each reading what the other committed and nothing it aborted',
  async () => {
    const worker = `${SHARED}
      onmessage = function () {
        read('page').then(function (page) {
          return write('worker', [[1, { n: 1, b: new Blob(['x']) }], [2, { n: 2 }]])
            .then(function () { return write('worker', [[3, { n: 3 }]], true); })
            .then(function (last) {
              return indexedDB.databases().then(function (all) {
                postMessage(page + '|' + last + '|' + all.map(function (d) { return d.name; }).sort().join());
              });
            });
        }).catch(function (e) { postMessage('failed ' + e); });
      };`;
    const page = await scriptedPage(
      `<script>${SHARED}
        write('page', [['a', { n: 5, b: new Blob(['yz']) }]]).then(function () {
          var w = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}], { type: 'text/javascript' })));
          w.onmessage = function (e) {
            read('worker').then(function (r) { console.log('out ' + e.data + '|' + r); });
          };
          w.postMessage('go');
        });
      </script>`,
      15000,
    );
    assert.equal(
      await page.until('out'),
      '5yz 1|abort|page,worker|1x,2 1',
      page.logs.join('\n'),
    );
    // its worker's thread would hold the process open
    page.result.unmount();
  },
);

test("a worker's thread asks the store by its own key, whatever it names, and only for what a store answers", () => {
  const store = new MemoryIndexedDB();
  store.commit('https://a.test', 'db', {
    version: 1,
    stores: [],
    next: 1,
    dropStores: [],
    dropIndexes: [],
    clear: [],
    delete: [],
    put: [],
    entries: [],
  });
  const asked = (key: string, ...ask: [string, ...unknown[]]): unknown =>
    answerDatabases(store, key, ask);
  assert.deepEqual(asked('https://a.test', 'list'), [
    { name: 'db', version: 1 },
  ]);
  assert.deepEqual(asked('https://b.test', 'list', 'https://a.test'), []);
  // no method but the store's own
  for (const method of ['constructor', '_db', 'toString', 'blobs.constructor'])
    assert.equal(asked('https://a.test', method, 'db'), undefined);
});
