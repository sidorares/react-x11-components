// Where a page's `localStorage`, `sessionStorage` and IndexedDB are kept:
// the seam `<Html scripts>` asks (`HtmlScripts.storage`), shaped so that
// memory and a profile several processes share (`./profile.ts`) answer it
// alike.
//
// **Nothing is stored by construction**, so the default is memory
// (`memoryStorage()`): an origin's items for as long as the process, which
// is the tab in the example browser, and IndexedDB for as long as the
// document, as a private window's are. A host that keeps a profile hands
// one in.
//
// Every method is synchronous, because `localStorage` is, and because an
// IndexedDB transaction commits between two tasks with nothing to wait on.
// Keys and values cross as strings: the page's realm encodes an IndexedDB
// value (a structured clone, `serializeClone`) and a key, and a store keeps
// the text without reading it.
//
// Light on purpose: `<Html>` reaches it whether or not a document runs
// scripts.
import { memoryCaches } from './cache-storage.js';
import type { HtmlCacheStore } from './cache-storage.js';

/** One origin's `localStorage` or `sessionStorage` (HTML 12.2). */
export interface HtmlStorageArea {
  get(key: string): string | null;
  /** False where the item would take the origin past its quota, and it is
   *  not set: the page's `setItem` throws `QuotaExceededError`. */
  set(key: string, value: string): boolean;
  remove(key: string): void;
  clear(): void;
  /** Its keys, in the order `key(n)` hands them out. */
  keys(): string[];
}

/** A change one document made to its origin's storage, as the others are
 *  told of it (HTML 12.2.4, the `storage` event). */
export interface HtmlStorageChange {
  kind: 'local' | 'session';
  origin: string;
  /** The key, or null where the area was cleared. */
  key: string | null;
  oldValue: string | null;
  newValue: string | null;
  /** The address of the document that made it. */
  url: string;
  /** Who made it, which hears nothing of its own change: a token the host
   *  makes for each document. */
  source: string;
  /** For a `sessionStorage` change, the window's own areas where it has
   *  them (a window a page opened): only the documents of that window hear
   *  it. Absent where they are the storage's. */
  shed?: unknown;
}

/** An object store's shape, as IndexedDB keeps it across transactions. */
export interface HtmlIdbStoreSchema {
  /** What its records and index entries are kept by: a number the
   *  database gives each store and index it makes, never another's. */
  id: number;
  name: string;
  keyPath: string | string[] | null;
  autoIncrement: boolean;
  /** The key generator's next number. */
  current: number;
  indexes: {
    id: number;
    name: string;
    keyPath: string | string[];
    unique: boolean;
    multiEntry: boolean;
  }[];
}

/** A database's schema as it was last committed. */
export interface HtmlIdbMeta {
  version: number;
  /** How many commits it has had: what tells a document that another one
   *  committed since it read the schema. */
  stamp: number;
  stores: HtmlIdbStoreSchema[];
  /** The next id a new store or index takes. */
  next: number;
  /** Indexes whose entries are to be made again from their records before
   *  anything reads them, by store id: a profile from before index entries
   *  were kept has records and no entries. */
  rebuild?: [store: number, index: number][];
}

/**
 * A range of keys, each bound a key's encoding (`idb-codec.ts`), which
 * sorts as the keys do; a bound left out is open-ended.
 */
export interface HtmlIdbRange {
  lower?: string;
  upper?: string;
  lowerOpen?: boolean;
  upperOpen?: boolean;
}

/** What a transaction changed, committed whole, in this order: the stores
 *  and indexes dropped, the ranges cleared, the records deleted and
 *  written, and the entries added to records it did not write. */
export interface HtmlIdbCommit {
  version: number;
  /** Every store the database has after it. */
  stores: HtmlIdbStoreSchema[];
  next: number;
  /** Stores gone, with their records and entries. */
  dropStores: number[];
  /** Indexes gone, with their entries: store, index. */
  dropIndexes: [store: number, index: number][];
  /** Ranges of a store's records deleted, with their entries. */
  clear: [store: number, range: HtmlIdbRange][];
  delete: [store: number, key: string][];
  /** Each record written, in place of whatever it was, with its index
   *  entries (index, index key) in place of its old ones, and the blobs of
   *  `HtmlIndexedDB.blobs` its value names. */
  put: [
    store: number,
    key: string,
    value: string,
    entries: [index: number, key: string][],
    blobs?: string[],
  ][];
  /** Entries a new index has for records the transaction did not write:
   *  store, index, index key, record key. */
  entries: [store: number, index: number, key: string, primary: string][];
  /** Indexes made again (`HtmlIdbMeta.rebuild`) that need it no more. */
  rebuilt?: [store: number, index: number][];
}

/** A record as a store hands it out: its key, and its value where it was
 *  asked for. */
export type HtmlIdbRecord = [key: string, value?: string];
/** An index entry: its key, its record's key, and the record's value where
 *  it was asked for. */
export type HtmlIdbEntry = [key: string, primary: string, value?: string];

/**
 * Where the bytes of the blobs a database's records hold are kept, apart
 * from the records (`HtmlIndexedDB.blobs`). A record's value names a blob
 * by its id, and a page reads it a range at a time as it asks, so a page
 * that keeps gigabytes of files opens its database with none of them read.
 * A blob's bytes are written before the commit whose record names it, and
 * never change: what a page still holds of a record it overwrote reads as
 * it did. One no record names any more is the host's to let go of
 * (`HtmlProfile.endSession` does), at a time no document can hold it.
 */
export interface HtmlIdbBlobs {
  /** A new blob of the origin's, of `size` bytes, to write before a
   *  commit names it. */
  create(origin: string, size: number): string;
  /** Its bytes from `at`, written in order from the start. */
  write(origin: string, id: string, at: number, bytes: Uint8Array): void;
  /** Up to `length` of its bytes from `at`: fewer at its end, and none for
   *  a blob that is not the origin's, or is gone. */
  read(origin: string, id: string, at: number, length: number): Uint8Array;
}

/**
 * Where an origin's IndexedDB databases are kept (`HtmlStorage.indexedDB`):
 * the store of record, which the page's realm reads as it asks and writes
 * each committed transaction to. Keys cross as their encodings
 * (`idb-codec.ts`) and values as the realm's text (a structured clone,
 * `serializeClone`), neither of which a store reads: it orders keys as
 * strings, which is their order. What a transaction wrote before it
 * commits is the host's (`idb-engine.ts`), and none of it is here.
 *
 * A store and an index are told apart by their ids (`HtmlIdbStoreSchema`),
 * so a rename is a change to the schema alone.
 */
export interface HtmlIndexedDB {
  /** The origin's databases, by name, and their versions. */
  list(origin: string): { name: string; version: number }[];
  /** A database's schema, or null for none. */
  meta(origin: string, name: string): HtmlIdbMeta | null;
  /** Its stamp, or 0 for none: a document reads the schema again where
   *  another committed since. */
  stamp(origin: string, name: string): number;
  /** A record's value, or undefined where there is none. */
  get(
    origin: string,
    name: string,
    store: number,
    key: string,
  ): string | undefined;
  /**
   * Up to `limit` of a store's records in the range, in key order or its
   * reverse, from `start` on in that direction where it is given (past it
   * where `open`), each with its value where `values` asks.
   */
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
  ): HtmlIdbRecord[];
  /** How many of a store's records are in the range. */
  count(
    origin: string,
    name: string,
    store: number,
    range: HtmlIdbRange,
  ): number;
  /**
   * Up to `limit` of an index's entries whose keys are in the range, by
   * key and then by record key, or the reverse, from `start` on (a key and
   * a record key, the pair compared as one; past it where `open`), each
   * with its record's value where `values` asks. A record key of `''` is
   * before every record's, and `'\u00ff'` past every one.
   */
  entries(
    origin: string,
    name: string,
    store: number,
    index: number,
    range: HtmlIdbRange,
    reverse: boolean,
    start: [key: string, primary: string] | undefined,
    open: boolean,
    limit: number,
    values: boolean,
  ): HtmlIdbEntry[];
  /** How many of an index's entries have keys in the range. */
  countEntries(
    origin: string,
    name: string,
    store: number,
    index: number,
    range: HtmlIdbRange,
  ): number;
  /** A transaction's changes, all or none: the stamp the database has
   *  after them. A store's key generator goes no lower than another
   *  document took it since. */
  commit(origin: string, name: string, commit: HtmlIdbCommit): number;
  delete(origin: string, name: string): void;
  /** About how many bytes the origin's databases hold, for
   *  `navigator.storage.estimate()`. */
  usage?(origin: string): number;
  /** Where the blobs records hold are kept. Absent, a blob is written into
   *  its record's value, all its bytes, and read back with it. */
  blobs?: HtmlIdbBlobs;
  /**
   * What a `CryptoKey` kept in a database is sealed with: 32 random bytes,
   * made once and kept with the databases, and the same for every process
   * that opens them. It is what opens such a key again, so one lost is every
   * key kept lost. No page reads it, and a sealed key is no use without it.
   * Absent, a key kept in a database opens only in the process that sealed
   * it, and reads back as no record after that.
   */
  keySecret?(): Uint8Array;
}

/** A page's storage (`HtmlScripts.storage`). */
export interface HtmlStorage {
  /** An origin's `localStorage`, which every document of the origin
   *  shares. */
  local(origin: string): HtmlStorageArea;
  /** An origin's `sessionStorage`, which the documents of one tab share. */
  session(origin: string): HtmlStorageArea;
  /** A change a document made, for the others to hear: each listener
   *  `watch` was given hears it, and so does every other process that
   *  shares the storage. */
  tell?(change: HtmlStorageChange): void;
  /** Told of each change a document made, here or in another process that
   *  shares the storage, until the function it answers is called. */
  watch?(listener: (change: HtmlStorageChange) => void): () => void;
  /** Where IndexedDB is kept past the document. Absent, a database lives
   *  as long as the document that opened it, in the host's memory. */
  indexedDB?: HtmlIndexedDB;
  /** What a page's `caches` keep. Absent, the process's memory. */
  caches?: HtmlCacheStore;
}

/** What a storage keeps by a key let go of, all of it, as a server asks of
 *  its origin's (Clear Site Data 4.2.3). */
export function clearStorage(storage: HtmlStorage, key: string): void {
  storage.local(key).clear();
  storage.session(key).clear();
  for (const { name } of storage.indexedDB?.list(key) ?? []) {
    storage.indexedDB!.delete(key, name);
  }
  for (const name of storage.caches?.names(key) ?? []) {
    storage.caches!.remove(key, name);
  }
}

/** How much an origin may keep in `localStorage` or `sessionStorage`, in
 *  UTF-16 code units of its keys and values: 5 MiB, as Firefox and Safari
 *  allow. */
export const STORAGE_QUOTA = 5 * 1024 * 1024;

/** An area in memory, which counts what it holds against the quota. */
export class MemoryStorageArea implements HtmlStorageArea {
  private _items = new Map<string, string>();
  private _size = 0;
  constructor(entries?: Iterable<[string, string]>) {
    for (const [k, v] of entries ?? []) {
      this._items.set(k, v);
      this._size += k.length + v.length;
    }
  }
  get(key: string): string | null {
    return this._items.get(key) ?? null;
  }
  set(key: string, value: string): boolean {
    const old = this._items.get(key);
    const size =
      this._size -
      (old === undefined ? 0 : key.length + old.length) +
      key.length +
      value.length;
    if (size > STORAGE_QUOTA && size > this._size) return false;
    this._items.set(key, value);
    this._size = size;
    return true;
  }
  remove(key: string): void {
    const old = this._items.get(key);
    if (old === undefined) return;
    this._items.delete(key);
    this._size -= key.length + old.length;
  }
  clear(): void {
    this._items.clear();
    this._size = 0;
  }
  keys(): string[] {
    return [...this._items.keys()];
  }
}

/**
 * Storage in memory, for as long as the process, per origin: the default.
 * Its listeners hear the changes the documents of this process make — a
 * frame's, beside the page that holds it.
 */
export function memoryStorage(): HtmlStorage {
  const local = new Map<string, MemoryStorageArea>();
  const session = new Map<string, MemoryStorageArea>();
  const listeners = new Set<(change: HtmlStorageChange) => void>();
  const area = (all: Map<string, MemoryStorageArea>, origin: string) => {
    let found = all.get(origin);
    if (!found) all.set(origin, (found = new MemoryStorageArea()));
    return found;
  };
  return {
    local: (origin) => area(local, origin),
    session: (origin) => area(session, origin),
    caches: memoryCaches(),
    tell(change) {
      for (const listener of [...listeners]) listener(change);
    },
    watch(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

let shared: HtmlStorage | null = null;

/** The storage a document is given where its host hands none: memory, one
 *  a process, made the first time it is asked for. */
export function defaultStorage(): HtmlStorage {
  return (shared ??= memoryStorage());
}
