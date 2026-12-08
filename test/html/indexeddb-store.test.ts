// IndexedDB's records below the page's realm, with no document: the key
// encoding (`idb-codec.ts`), the sorted map, both stores of record — memory
// and a profile's SQLite — and a transaction's writes over them
// (`idb-engine.ts`), each held to a plain model of what it should hold.
//
// Generated: `IDB_STORE_SEEDS` sweeps more seeds, `IDB_STORE_FROM` starts at
// one that failed.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { HtmlProfile } from '../../src/html/profile.js';
import type {
  HtmlIdbRange,
  HtmlIdbStoreSchema,
  HtmlIndexedDB,
} from '../../src/html/storage.js';
import { installIdbKeys } from '../../src/html/scripts/idb-codec.js';
import { IdbEngine } from '../../src/html/scripts/idb-engine.js';
import { MemoryIndexedDB } from '../../src/html/scripts/idb-memory.js';
import { SortedMap } from '../../src/html/scripts/idb-sorted.js';
import { mulberry32 } from '../mulberry32.js';

const SEEDS = Number(process.env.IDB_STORE_SEEDS) || 25;
const FROM = Number(process.env.IDB_STORE_FROM) || 1;
const codec = installIdbKeys();

/** IndexedDB 3, 2.4.3, as written: the order the encodings must keep. */
function keyType(key: unknown): number {
  if (typeof key === 'number') return 1;
  if (key instanceof Date) return 2;
  if (typeof key === 'string') return 3;
  if (key instanceof ArrayBuffer || ArrayBuffer.isView(key)) return 4;
  return 5;
}
function bytes(key: unknown): Uint8Array {
  return key instanceof ArrayBuffer
    ? new Uint8Array(key)
    : new Uint8Array(
        (key as Uint8Array).buffer,
        (key as Uint8Array).byteOffset,
        (key as Uint8Array).byteLength,
      );
}
function cmp(a: unknown, b: unknown): number {
  const ta = keyType(a);
  const tb = keyType(b);
  if (ta !== tb) return ta < tb ? -1 : 1;
  if (ta === 1 || ta === 3) {
    const x = a as number;
    const y = b as number;
    return x < y ? -1 : x > y ? 1 : 0;
  }
  if (ta === 2) return cmp((a as Date).getTime(), (b as Date).getTime());
  if (ta === 4) {
    const x = bytes(a);
    const y = bytes(b);
    for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
      if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    }
    return cmp(x.length, y.length);
  }
  const x = a as unknown[];
  const y = b as unknown[];
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
    const c = cmp(x[i], y[i]);
    if (c) return c;
  }
  return cmp(x.length, y.length);
}

/** A key, of any type, made of a few values each, so that keys meet. */
function keyMaker(random: () => number): () => unknown {
  const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)];
  const numbers = [
    0,
    -0,
    1,
    -1,
    0.5,
    -2.5,
    1e300,
    -1e-300,
    Infinity,
    -Infinity,
    2 ** 53,
    Number.MIN_VALUE,
  ];
  const units = [0, 1, 0x7e, 0x7f, 0x80, 0x407e, 0x407f, 0xd800, 0xffff, 97];
  const make = (depth: number): unknown => {
    switch (Math.floor(random() * (depth > 1 ? 4 : 5))) {
      case 0:
        return random() < 0.6 ? pick(numbers) : Math.floor(random() * 9) - 4;
      case 1:
        return new Date(pick([0, -1, 1e12, 86400000]));
      case 2: {
        const n = Math.floor(random() * 4);
        let s = '';
        for (let i = 0; i < n; i += 1) s += String.fromCharCode(pick(units));
        return s;
      }
      case 3: {
        const n = Math.floor(random() * 4);
        return new Uint8Array(
          Array.from({ length: n }, () => pick([0, 1, 2, 0x7f, 0xff])),
        ).buffer;
      }
      default: {
        const n = Math.floor(random() * 3);
        return Array.from({ length: n }, () => make(depth + 1));
      }
    }
  };
  return () => make(0);
}

test('a key encoding sorts as the keys do, and reads back as the key', () => {
  for (let seed = FROM; seed < FROM + SEEDS; seed += 1) {
    const random = mulberry32(seed);
    const key = keyMaker(random);
    const keys = Array.from({ length: 200 }, key);
    for (let i = 0; i < keys.length; i += 1) {
      const a = keys[i];
      const b = keys[(i * 7 + 3) % keys.length];
      const ea = codec.encode(a);
      const eb = codec.encode(b);
      const want = Math.sign(cmp(a, b));
      const got = ea < eb ? -1 : ea > eb ? 1 : 0;
      assert.equal(got, want, `seed ${seed}: ${String(a)} vs ${String(b)}`);
      assert.equal(cmp(codec.decode(ea), a), 0, `seed ${seed}: round trip`);
      for (const c of ea) assert.ok(c.charCodeAt(0) < 256);
    }
  }
});

test('a sorted map answers as a sorted array does', () => {
  for (let seed = FROM; seed < FROM + SEEDS; seed += 1) {
    const random = mulberry32(seed);
    const map = new SortedMap<number>();
    const model = new Map<string, number>();
    const word = (): string =>
      String(Math.floor(random() * 3000)).padStart(4, '0');
    for (let step = 0; step < 4000; step += 1) {
      const k = word();
      if (random() < 0.7) {
        map.set(k, step);
        model.set(k, step);
      } else {
        assert.equal(map.delete(k), model.delete(k));
      }
    }
    const sorted = [...model.keys()].sort();
    assert.equal(map.size, sorted.length);
    for (let probe = 0; probe < 300; probe += 1) {
      const k = word();
      const open = random() < 0.5;
      const reverse = random() < 0.5;
      const want = reverse
        ? [...sorted].reverse().find((x) => (open ? x < k : x <= k))
        : sorted.find((x) => (open ? x > k : x >= k));
      assert.equal(map.next(k, open, reverse)?.[0], want, `seed ${seed}`);
      const hi = word();
      const [lo, up] = k < hi ? [k, hi] : [hi, k];
      const lowerOpen = random() < 0.5;
      const upperOpen = random() < 0.5;
      const inside = sorted.filter(
        (x) => (lowerOpen ? x > lo : x >= lo) && (upperOpen ? x < up : x <= up),
      );
      assert.equal(map.count(lo, lowerOpen, up, upperOpen), inside.length);
      assert.deepEqual(map.keysBetween(lo, lowerOpen, up, upperOpen), inside);
      assert.equal(map.get(k), model.get(k));
    }
  }
});

/** The stores to hold to the model: memory, and a profile's where this
 *  runtime has SQLite. */
async function stores(): Promise<
  { name: string; store: HtmlIndexedDB; done(): void }[]
> {
  const out: { name: string; store: HtmlIndexedDB; done(): void }[] = [
    { name: 'memory', store: new MemoryIndexedDB(), done() {} },
  ];
  const dir = mkdtempSync(join(tmpdir(), 'idb-store-'));
  const profile = await HtmlProfile.open(dir);
  if (profile?.storage.indexedDB) {
    out.push({
      name: 'profile',
      store: profile.storage.indexedDB,
      done() {
        profile.close();
        rmSync(dir, { recursive: true, force: true });
      },
    });
  } else rmSync(dir, { recursive: true, force: true });
  return out;
}

const ORIGIN = 'https://store.test';
const STORE = 1;
const INDEX = 2;
const schema = (): HtmlIdbStoreSchema[] => [
  {
    id: STORE,
    name: 's',
    keyPath: null,
    autoIncrement: false,
    current: 1,
    indexes: [
      { id: INDEX, name: 'i', keyPath: 'k', unique: false, multiEntry: true },
    ],
  },
];

/** What a store should hold: values by key, and each record's index keys. */
interface Model {
  records: Map<string, { value: string; ikeys: string[] }>;
}

function inRange(range: HtmlIdbRange, key: string): boolean {
  if (range.lower !== undefined) {
    if (range.lowerOpen ? key <= range.lower : key < range.lower) return false;
  }
  if (range.upper !== undefined) {
    if (range.upperOpen ? key >= range.upper : key > range.upper) return false;
  }
  return true;
}

/** A store's records in a range from a start, as the model has them. */
function modelRecords(
  model: Model,
  range: HtmlIdbRange,
  reverse: boolean,
  start: string | undefined,
  open: boolean,
  limit: number,
): [string, string][] {
  let keys = [...model.records.keys()].filter((k) => inRange(range, k)).sort();
  if (reverse) keys.reverse();
  if (start !== undefined) {
    keys = keys.filter((k) =>
      reverse ? (open ? k < start : k <= start) : open ? k > start : k >= start,
    );
  }
  return keys.slice(0, limit).map((k) => [k, model.records.get(k)!.value]);
}

/** An index's entries in a range from a start, as the model has them. */
function modelEntries(
  model: Model,
  range: HtmlIdbRange,
  reverse: boolean,
  start: [string, string] | undefined,
  open: boolean,
  limit: number,
): [string, string, string][] {
  const all: [string, string, string][] = [];
  for (const [primary, { value, ikeys }] of model.records) {
    for (const ikey of ikeys) {
      if (inRange(range, ikey)) all.push([ikey, primary, value]);
    }
  }
  const order = (
    a: readonly [string, string, ...string[]],
    b: readonly [string, string, ...string[]],
  ): number =>
    a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;
  all.sort(order);
  if (reverse) all.reverse();
  return all
    .filter((e) => {
      if (!start) return true;
      const c = order([e[0], e[1]], start);
      return reverse ? (open ? c < 0 : c <= 0) : open ? c > 0 : c >= 0;
    })
    .slice(0, limit);
}

/** A random range of keys made by `key`, or the whole store. */
function rangeMaker(
  random: () => number,
  key: () => string,
): () => HtmlIdbRange {
  return () => {
    const r = random();
    if (r < 0.2) return {};
    const a = key();
    const b = key();
    const [lower, upper] = a < b ? [a, b] : [b, a];
    if (r < 0.4) return { lower, lowerOpen: random() < 0.5 };
    if (r < 0.6) return { upper, upperOpen: random() < 0.5 };
    if (r < 0.7) return { lower, upper: lower };
    return {
      lower,
      upper,
      lowerOpen: random() < 0.5,
      upperOpen: random() < 0.5,
    };
  };
}

test('a transaction reads its own writes over a store, commits them all, and aborts them all', async () => {
  for (const { name, store, done } of await stores()) {
    try {
      for (let seed = FROM; seed < FROM + SEEDS; seed += 1) {
        const random = mulberry32(seed * 7919 + (name === 'memory' ? 0 : 1));
        const keyOf = keyMaker(random);
        const key = (): string => codec.encode(keyOf());
        const range = rangeMaker(random, key);
        const db = `db${seed}`;
        const committed: Model = { records: new Map() };
        const engine = new IdbEngine(store, () => ORIGIN);
        let txs = 0;
        // a store with records in it, committed
        engine.begin(db, ++txs, 'versionchange');
        for (let i = 0; i < 40; i += 1) {
          const k = key();
          const ikeys = [...new Set([key(), key()].slice(0, 1 + (i % 2)))];
          engine.put(
            txs,
            { s: STORE, k, e: [[INDEX, ikeys]], u: [] },
            `v${seed}.${i}`,
          );
          committed.records.set(k, { value: `v${seed}.${i}`, ikeys });
        }
        engine.commit(txs, {
          version: 1,
          stores: schema(),
          next: 3,
          changed: true,
        });
        for (let round = 0; round < 6; round += 1) {
          const tx = ++txs;
          engine.begin(db, tx, 'readwrite');
          const mine: Model = {
            records: new Map(
              [...committed.records].map(([k, v]) => [k, { ...v }]),
            ),
          };
          for (let step = 0; step < 30; step += 1) {
            const r = random();
            if (r < 0.45) {
              const k = key();
              const ikeys = [...new Set([key(), key()])].slice(
                0,
                Math.floor(random() * 3),
              );
              const add = random() < 0.2;
              const value = `w${seed}.${round}.${step}`;
              const refused = engine.put(
                tx,
                { s: STORE, k, e: [[INDEX, ikeys]], u: [], a: add },
                value,
              );
              assert.equal(refused === 'exists', add && mine.records.has(k));
              if (!refused) mine.records.set(k, { value, ikeys });
            } else if (r < 0.6) {
              const k = key();
              engine.remove(tx, STORE, { lower: k, upper: k });
              mine.records.delete(k);
            } else if (r < 0.7) {
              const q = range();
              engine.remove(tx, STORE, q);
              for (const k of [...mine.records.keys()]) {
                if (inRange(q, k)) mine.records.delete(k);
              }
            } else {
              // a read: records or entries, from a start or not
              const q = range();
              const reverse = random() < 0.5;
              const limit = 1 + Math.floor(random() * 12);
              const start = random() < 0.4 ? key() : undefined;
              const open = random() < 0.5;
              assert.deepEqual(
                engine.records(tx, STORE, q, reverse, start, open, limit, true),
                modelRecords(mine, q, reverse, start, open, limit),
                `${name} seed ${seed} round ${round} step ${step}: records`,
              );
              const at: [string, string] | undefined =
                random() < 0.4
                  ? [key(), random() < 0.5 ? key() : '']
                  : undefined;
              assert.deepEqual(
                engine.entries(
                  tx,
                  STORE,
                  INDEX,
                  q,
                  reverse,
                  at,
                  open,
                  limit,
                  true,
                ),
                modelEntries(mine, q, reverse, at, open, limit),
                `${name} seed ${seed} round ${round} step ${step}: entries`,
              );
              assert.equal(
                engine.count(tx, STORE, q),
                modelRecords(mine, q, false, undefined, false, Infinity).length,
              );
              assert.equal(
                engine.countEntries(tx, STORE, INDEX, q),
                modelEntries(mine, q, false, undefined, false, Infinity).length,
              );
            }
          }
          if (random() < 0.3) {
            engine.abort(tx);
          } else {
            engine.commit(tx, {
              version: 1,
              stores: schema(),
              next: 3,
              changed: false,
            });
            committed.records = mine.records;
          }
          // what a reader after it sees: the store's, all of it or none
          const reader = ++txs;
          engine.begin(db, reader, 'readonly');
          assert.deepEqual(
            engine.records(
              reader,
              STORE,
              {},
              false,
              undefined,
              false,
              Infinity,
              true,
            ),
            modelRecords(committed, {}, false, undefined, false, Infinity),
            `${name} seed ${seed} round ${round}: committed records`,
          );
          assert.deepEqual(
            engine.entries(
              reader,
              STORE,
              INDEX,
              {},
              false,
              undefined,
              false,
              Infinity,
              true,
            ),
            modelEntries(committed, {}, false, undefined, false, Infinity),
            `${name} seed ${seed} round ${round}: committed entries`,
          );
          engine.abort(reader);
        }
      }
    } finally {
      done();
    }
  }
});

test('a new index has entries for the records before it, and a unique one finds two that share a key', async () => {
  for (const { name, store, done } of await stores()) {
    try {
      const engine = new IdbEngine(store, () => ORIGIN);
      const k = (n: number): string => codec.encode(n);
      engine.begin('ix', 1, 'versionchange');
      for (let n = 0; n < 5; n += 1) {
        engine.put(1, { s: STORE, k: k(n), e: [], u: [] }, `v${n}`);
      }
      engine.commit(1, {
        version: 1,
        stores: [{ ...schema()[0], indexes: [] }],
        next: 3,
        changed: true,
      });
      engine.begin('ix', 2, 'versionchange');
      // a record written in the upgrade before the index was made, and
      // its entry given twice, by the write and by the population
      engine.put(2, { s: STORE, k: k(9), e: [[INDEX, [k(1)]]], u: [] }, 'v9');
      engine.populate(2, STORE, INDEX, [
        [k(0), [k(10)]],
        [k(1), [k(20)]],
        [k(2), [k(20)]],
        [k(9), [k(1)]],
      ]);
      assert.equal(engine.duplicates(2, STORE, INDEX), true, name);
      assert.deepEqual(
        engine
          .entries(2, STORE, INDEX, {}, false, undefined, false, 10, false)
          .map(([key, primary]) => [codec.decode(key), codec.decode(primary)]),
        [
          [1, 9],
          [10, 0],
          [20, 1],
          [20, 2],
        ],
        name,
      );
      engine.remove(2, STORE, { lower: k(2), upper: k(2) });
      assert.equal(engine.duplicates(2, STORE, INDEX), false, name);
      engine.commit(2, {
        version: 2,
        stores: schema(),
        next: 3,
        changed: true,
      });
      engine.begin('ix', 3, 'readonly');
      assert.deepEqual(
        engine
          .entries(3, STORE, INDEX, {}, true, undefined, false, 10, true)
          .map(([key, primary, value]) => [
            codec.decode(key),
            codec.decode(primary),
            value,
          ]),
        [
          [20, 1, 'v1'],
          [10, 0, 'v0'],
          [1, 9, 'v9'],
        ],
        name,
      );
      assert.equal(store.meta(ORIGIN, 'ix')?.version, 2);
      store.delete(ORIGIN, 'ix');
      assert.equal(store.meta(ORIGIN, 'ix'), null);
      assert.deepEqual(store.list(ORIGIN), []);
    } finally {
      done();
    }
  }
});
