// IndexedDB's store of record in memory (`HtmlIndexedDB`), for a document
// whose host keeps none past it: one for the document's host, made as its
// realm first asks, and gone with it, as a private window's databases are.
// The profile's is SQLite (`profile.ts`); both answer the same questions,
// and what a transaction has yet to commit is neither's (`idb-engine.ts`).
import type {
  HtmlIdbBlobs,
  HtmlIdbCommit,
  HtmlIdbEntry,
  HtmlIdbMeta,
  HtmlIdbRange,
  HtmlIdbRecord,
  HtmlIndexedDB,
} from '../storage.js';
import { SortedMap } from './idb-sorted.js';

/** A code past the first code of every key's encoding, whose first code is
 *  its type's, 0x50 at most: `key + KEY_END` is past every index entry whose
 *  key is `key`, and `[key, KEY_END]` past every one as a start. */
export const KEY_END = '\u00ff';

/** Whether a key's encoding is in a range. */
export function inIdbRange(range: HtmlIdbRange, key: string): boolean {
  if (range.lower !== undefined) {
    if (range.lowerOpen ? key <= range.lower : key < range.lower) return false;
  }
  if (range.upper !== undefined) {
    if (range.upperOpen ? key >= range.upper : key > range.upper) return false;
  }
  return true;
}

/**
 * Where a walk of a range starts, as `SortedMap.next`'s arguments: at
 * `start` (past it where `open`) where that is inside the range's near end,
 * else at that end.
 */
export function startOf(
  range: HtmlIdbRange,
  reverse: boolean,
  start: string | undefined,
  open: boolean,
): [string | undefined, boolean, boolean] {
  const near = reverse ? range.upper : range.lower;
  const nearOpen = !!(reverse ? range.upperOpen : range.lowerOpen);
  if (start === undefined) return [near, nearOpen, reverse];
  if (near === undefined) return [start, open, reverse];
  if (start === near) return [start, open || nearOpen, reverse];
  const inside = reverse ? start < near : start > near;
  return inside ? [start, open, reverse] : [near, nearOpen, reverse];
}

/** Whether a key a walk reached is still short of the range's far end. */
export function withinFar(
  range: HtmlIdbRange,
  reverse: boolean,
  key: string,
): boolean {
  if (!reverse) {
    return (
      range.upper === undefined ||
      (range.upperOpen ? key < range.upper : key <= range.upper)
    );
  }
  return (
    range.lower === undefined ||
    (range.lowerOpen ? key > range.lower : key >= range.lower)
  );
}

/** An index's entries, each its key's encoding and its record's run
 *  together, and each record's entries, to take them out as it goes. */
interface IndexData {
  entries: SortedMap<string>;
  byRecord: Map<string, string[]>;
}

interface Database {
  meta: HtmlIdbMeta;
  stores: Map<number, SortedMap<string>>;
  indexes: Map<string, IndexData>;
}

/** An index entry's bounds in the space of keys and record keys together,
 *  for a range of keys. */
export function entryBounds(range: HtmlIdbRange): HtmlIdbRange {
  return {
    lower:
      range.lower === undefined
        ? undefined
        : range.lowerOpen
          ? range.lower + KEY_END
          : range.lower,
    lowerOpen: false,
    upper:
      range.upper === undefined
        ? undefined
        : range.upperOpen
          ? range.upper
          : range.upper + KEY_END,
    upperOpen: true,
  };
}

class MemoryBlobs implements HtmlIdbBlobs {
  private _blobs = new Map<string, { origin: string; bytes: Uint8Array }>();
  private _next = 0;
  create(origin: string, size: number): string {
    const id = `m${++this._next}`;
    this._blobs.set(id, {
      origin,
      bytes: new Uint8Array(Math.max(0, Math.floor(size))),
    });
    return id;
  }
  write(origin: string, id: string, at: number, bytes: Uint8Array): void {
    const blob = this._blobs.get(id);
    if (!blob || blob.origin !== origin) return;
    blob.bytes.set(bytes.subarray(0, Math.max(0, blob.bytes.length - at)), at);
  }
  read(origin: string, id: string, at: number, length: number): Uint8Array {
    const blob = this._blobs.get(id);
    if (!blob || blob.origin !== origin || at < 0) return new Uint8Array(0);
    return blob.bytes.slice(at, at + Math.max(0, length));
  }
}

/** A document's databases in memory. */
export class MemoryIndexedDB implements HtmlIndexedDB {
  private _dbs = new Map<string, Database>();
  private _blobs = new MemoryBlobs();
  // A blob is kept for the document's life, as one a page reads from a
  // record it deleted still has its bytes, which a browser keeps while
  // anything holds the blob.
  readonly blobs: HtmlIdbBlobs = this._blobs;

  private _db(origin: string, name: string): Database | undefined {
    return this._dbs.get(`${origin}\u0000${name}`);
  }

  list(origin: string): { name: string; version: number }[] {
    const out: { name: string; version: number }[] = [];
    for (const [key, db] of this._dbs) {
      const cut = key.indexOf('\u0000');
      if (key.slice(0, cut) === origin) {
        out.push({ name: key.slice(cut + 1), version: db.meta.version });
      }
    }
    return out;
  }

  meta(origin: string, name: string): HtmlIdbMeta | null {
    const db = this._db(origin, name);
    return db ? structuredMeta(db.meta) : null;
  }

  stamp(origin: string, name: string): number {
    return this._db(origin, name)?.meta.stamp ?? 0;
  }

  get(
    origin: string,
    name: string,
    store: number,
    key: string,
  ): string | undefined {
    return this._db(origin, name)?.stores.get(store)?.get(key);
  }

  records(
    origin: string,
    name: string,
    store: number,
    range: HtmlIdbRange,
    reverse: boolean,
    start: string | undefined,
    open: boolean,
    limit: number,
    values: boolean,
  ): HtmlIdbRecord[] {
    const map = this._db(origin, name)?.stores.get(store);
    const out: HtmlIdbRecord[] = [];
    if (!map) return out;
    let entry = map.next(...startOf(range, reverse, start, open));
    while (entry && out.length < limit) {
      if (!withinFar(range, reverse, entry[0])) break;
      out.push(values ? [entry[0], entry[1]] : [entry[0]]);
      entry = map.next(entry[0], true, reverse);
    }
    return out;
  }

  count(
    origin: string,
    name: string,
    store: number,
    range: HtmlIdbRange,
  ): number {
    const map = this._db(origin, name)?.stores.get(store);
    if (!map) return 0;
    return map.count(
      range.lower,
      !!range.lowerOpen,
      range.upper,
      !!range.upperOpen,
    );
  }

  entries(
    origin: string,
    name: string,
    store: number,
    index: number,
    range: HtmlIdbRange,
    reverse: boolean,
    start: [string, string] | undefined,
    open: boolean,
    limit: number,
    values: boolean,
  ): HtmlIdbEntry[] {
    const db = this._db(origin, name);
    const data = db?.indexes.get(`${store}:${index}`);
    const out: HtmlIdbEntry[] = [];
    if (!db || !data) return out;
    const records = db.stores.get(store);
    const b = entryBounds(range);
    let entry = data.entries.next(
      ...startOf(b, reverse, start && start[0] + start[1], open),
    );
    while (entry && out.length < limit) {
      const composite = entry[0];
      if (!withinFar(b, reverse, composite)) break;
      const primary = entry[1];
      const key = composite.slice(0, composite.length - primary.length);
      out.push(values ? [key, primary, records?.get(primary)] : [key, primary]);
      entry = data.entries.next(composite, true, reverse);
    }
    return out;
  }

  countEntries(
    origin: string,
    name: string,
    store: number,
    index: number,
    range: HtmlIdbRange,
  ): number {
    const data = this._db(origin, name)?.indexes.get(`${store}:${index}`);
    if (!data) return 0;
    const b = entryBounds(range);
    return data.entries.count(b.lower, !!b.lowerOpen, b.upper, !!b.upperOpen);
  }

  commit(origin: string, name: string, commit: HtmlIdbCommit): number {
    const id = `${origin}\u0000${name}`;
    let db = this._dbs.get(id);
    if (!db) {
      db = {
        meta: { version: 0, stamp: 0, stores: [], next: 1 },
        stores: new Map(),
        indexes: new Map(),
      };
      this._dbs.set(id, db);
    }
    const was = new Map(db.meta.stores.map((s) => [s.id, s.current]));
    for (const store of commit.dropStores) {
      db.stores.delete(store);
      for (const k of [...db.indexes.keys()]) {
        if (k.startsWith(`${store}:`)) db.indexes.delete(k);
      }
    }
    for (const [store, index] of commit.dropIndexes) {
      db.indexes.delete(`${store}:${index}`);
    }
    for (const [store, range] of commit.clear) {
      const map = db.stores.get(store);
      if (!map) continue;
      for (const key of map.keysBetween(
        range.lower,
        !!range.lowerOpen,
        range.upper,
        !!range.upperOpen,
      )) {
        this._remove(db, store, key);
      }
    }
    for (const [store, key] of commit.delete) this._remove(db, store, key);
    for (const [store, key, value, entries] of commit.put) {
      this._remove(db, store, key);
      let map = db.stores.get(store);
      if (!map) db.stores.set(store, (map = new SortedMap()));
      map.set(key, value);
      for (const [index, ikey] of entries) {
        this._addEntry(db, store, index, ikey, key);
      }
    }
    for (const [store, index, ikey, primary] of commit.entries) {
      this._addEntry(db, store, index, ikey, primary);
    }
    db.meta = {
      version: commit.version,
      stamp: db.meta.stamp + 1,
      next: Math.max(commit.next, db.meta.next),
      stores: commit.stores.map((s) => ({
        ...s,
        current: Math.max(s.current, was.get(s.id) ?? 0),
        indexes: s.indexes.map((i) => ({ ...i })),
      })),
    };
    return db.meta.stamp;
  }

  delete(origin: string, name: string): void {
    const id = `${origin}\u0000${name}`;
    this._dbs.delete(id);
  }

  usage(origin: string): number {
    let size = 0;
    for (const [key, db] of this._dbs) {
      if (!key.startsWith(`${origin}\u0000`)) continue;
      size += 4096;
      for (const map of db.stores.values()) {
        size += 1024;
        let entry = map.next(undefined, false, false);
        while (entry) {
          size += (entry[0].length + entry[1].length) * 2;
          entry = map.next(entry[0], true, false);
        }
      }
    }
    return size;
  }

  private _addEntry(
    db: Database,
    store: number,
    index: number,
    ikey: string,
    primary: string,
  ): void {
    const key = `${store}:${index}`;
    let data = db.indexes.get(key);
    if (!data) {
      db.indexes.set(
        key,
        (data = { entries: new SortedMap(), byRecord: new Map() }),
      );
    }
    data.entries.set(ikey + primary, primary);
    const mine = data.byRecord.get(primary);
    if (mine) mine.push(ikey + primary);
    else data.byRecord.set(primary, [ikey + primary]);
  }

  /** A record gone, with its entries in every index. */
  private _remove(db: Database, store: number, key: string): void {
    const map = db.stores.get(store);
    if (!map?.delete(key)) return;
    for (const [where, data] of db.indexes) {
      if (!where.startsWith(`${store}:`)) continue;
      for (const entry of data.byRecord.get(key) ?? []) {
        data.entries.delete(entry);
      }
      data.byRecord.delete(key);
    }
  }
}

/** A schema as handed out: a copy, which nothing done to it changes the
 *  store's. */
function structuredMeta(meta: HtmlIdbMeta): HtmlIdbMeta {
  return {
    version: meta.version,
    stamp: meta.stamp,
    next: meta.next,
    stores: meta.stores.map((s) => ({
      ...s,
      keyPath: Array.isArray(s.keyPath) ? [...s.keyPath] : s.keyPath,
      indexes: s.indexes.map((i) => ({
        ...i,
        keyPath: Array.isArray(i.keyPath) ? [...i.keyPath] : i.keyPath,
      })),
    })),
  };
}
