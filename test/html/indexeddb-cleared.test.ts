// A database let go of with its origin's storage (Clear Site Data) while a page
// has it open (src/html/scripts/dom.ts, `idbRefresh`).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCRIPTS_CONTAINED } from '../../src/html/scripts/engine.js';
import { MemoryIndexedDB } from '../../src/html/scripts/idb-memory.js';
import { clearStorage, memoryStorage } from '../../src/html/storage.js';
import { scriptedPage } from './harness.js';

(SCRIPTS_CONTAINED ? test : test.skip)(
  'a database cleared with its origin closes what is open on it, and the next open makes it anew',
  async () => {
    const storage = { ...memoryStorage(), indexedDB: new MemoryIndexedDB() };
    const logs: string[] = [];
    const page = await scriptedPage(
      `<script>
      const open = () => new Promise((go) => {
        const asked = indexedDB.open('d', 1);
        asked.onupgradeneeded = (e) => { console.log('made from', e.oldVersion); asked.result.createObjectStore('s'); };
        asked.onsuccess = () => go(asked.result);
      });
      (async () => {
        const db = await open();
        db.onclose = () => console.log('closed');
        console.log('origin', location.origin);
        await new Promise((go) => setTimeout(go, 20));
        try { db.transaction('s'); console.log('still open'); } catch (e) { console.log('refused', e.name); }
        (await open()).transaction('s');
        console.log('done');
      })();
      </script>`,
      1500,
      {},
      1,
      '<!doctype html>',
      {},
      {
        scripts: {
          storage,
          log: (_level: string, text: string) => {
            logs.push(text);
            // what a server's answer does
            if (text.startsWith('origin '))
              clearStorage(storage, text.slice(7));
          },
        },
      },
    );
    await assert.rejects(page.until('never'), () => true);
    assert.deepEqual(logs.filter((l) => !l.startsWith('origin')).sort(), [
      'closed',
      'done',
      'made from 0',
      'made from 0',
      'refused InvalidStateError',
    ]);
  },
);
