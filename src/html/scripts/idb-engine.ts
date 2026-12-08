// IndexedDB's records on the host's side of the bridge: the store of record
// (`HtmlIndexedDB`, memory or a profile's SQLite), and what each of the
// realm's transactions has written and not yet committed.
//
// The realm runs IndexedDB's API — its transactions' order, their requests,
// events, key paths and the schema — and asks this for records as it needs
// them, a request at a time, so a database is never in the page's heap: a
// page that keeps a gigabyte in one holds what it reads. Keys cross as their
// encodings (`idb-codec.ts`), which sort as the keys do, and values as the
// realm's text.
//
// A transaction that writes keeps its writes here (`Overlay`), and its reads
// see them over the store's: a record written or deleted hides the store's
// record of that key, a range deleted hides the store's records in it, and
// an index's entries are the store's, but for the hidden records', and the
// written records'. A commit hands the store all of it at once, and an
// abort drops it. So another transaction — of this realm, of another
// document, of another process — sees nothing of a transaction's writes
// until it commits, and then all of them.
//
// Whether two transactions may run at once is still the realm's to say
// (`IDBTransaction._blocker`), as it was: two of this realm's that write
// one store never do. Two documents' are not held back for one another, as
// a browser holds them; the later commit wins, record by record.
import type {
  HtmlIdbCommit,
  HtmlIdbEntry,
  HtmlIdbMeta,
  HtmlIdbRange,
  HtmlIdbRecord,
  HtmlIdbStoreSchema,
  HtmlIndexedDB,
} from '../storage.js';
import {
  KEY_END,
  entryBounds,
  inIdbRange,
  startOf,
  withinFar,
} from './idb-memory.js';
import { SortedMap } from './idb-sorted.js';

/** A record a transaction wrote: its value, its index entries (index,
 *  key) and the blobs its value names. */
interface Written {
  value: string;
  entries: [number, string][];
  blobs?: string[];
}

/** What a transaction did to a store's records: each it wrote, or deleted
 *  (null), by key, and the ranges it deleted before them. */
interface StoreChanges {
  records: SortedMap<Written | null>;
  cleared: HtmlIdbRange[];
}

/** An index's entries a transaction made: those of the records it wrote
 *  (`own`), and those a new index has for records it did not write
 *  (`populated`), each by its record's key, and all of them in order. */
interface IndexChanges {
  /** Each entry, its key's encoding and its record's run together, to its
   *  record's key. */
  entries: SortedMap<string>;
  own: Map<string, string[]>;
  populated: Map<string, string[]>;
}

interface Overlay {
  stores: Map<number, StoreChanges>;
  indexes: Map<number, Map<number, IndexChanges>>;
  dropStores: number[];
  dropIndexes: [number, number][];
}

interface Tx {
  name: string;
  mode: string;
  overlay: Overlay | null;
}

/** What a read asks: a store, or an index of it, a range, a direction,
 *  where to start, how many and whether with values. */
export interface IdbQuery {
  s: number;
  i?: number;
  r: HtmlIdbRange;
  /** In reverse. */
  d?: boolean;
  /** One entry a key, for an index (`nextunique`, `prevunique`). */
  u?: boolean;
  /** Where to start: a key, and for an index a record key too. */
  at?: [string, string?];
  /** Past `at`, where false at it. */
  open?: boolean;
  n?: number;
  v?: boolean;
}

/** A cursor's step: from its position (`at`), to a key (`to`) and a record
 *  key (`top`) where asked, `n` steps, and `ahead` entries after it, which
 *  the realm keeps for the steps after while nothing is written. */
export interface IdbStep {
  s: number;
  i?: number;
  r: HtmlIdbRange;
  d?: boolean;
  u?: boolean;
  at?: [string, string];
  to?: string;
  top?: string;
  n: number;
  ahead: number;
  v?: boolean;
}

/** A record put: its store, its key, its index entries (index, keys),
 *  the unique indexes to hold it to, whether it is an `add`, and the blobs
 *  its value names. */
export interface IdbPut {
  s: number;
  k: string;
  e: [number, string[]][];
  u: number[];
  a?: boolean;
  b?: string[];
}

/** Strings run together with their lengths before them: what a read answers
 *  the realm, values and all, with no escaping. */
export function packStrings(list: readonly string[]): string {
  return `${list.length}:${list.map((s) => s.length).join(',')}:${list.join('')}`;
}

export function unpackStrings(text: string): string[] {
  const first = text.indexOf(':');
  const count = Number(text.slice(0, first));
  if (!count) return [];
  const second = text.indexOf(':', first + 1);
  const lengths = text.slice(first + 1, second).split(',');
  const out: string[] = [];
  let at = second + 1;
  for (let i = 0; i < count; i += 1) {
    const n = Number(lengths[i]);
    out.push(text.slice(at, at + n));
    at += n;
  }
  return out;
}

/** How many of the store's records a merged walk asks for at a time. */
const PAGE = 256;
/** About how many characters of values a cursor's step hands over ahead. */
const AHEAD_CHARS = 1 << 20;

const wholeRange: HtmlIdbRange = {};

export class IdbEngine {
  private _txs = new Map<number, Tx>();

  constructor(
    readonly store: HtmlIndexedDB,
    private readonly _origin: () => string,
  ) {}

  meta(name: string): HtmlIdbMeta | null {
    return this.store.meta(this._origin(), name);
  }

  /** A transaction starts: one that writes keeps its writes here. */
  begin(name: string, tx: number, mode: string): void {
    this._txs.set(tx, {
      name,
      mode,
      overlay:
        mode === 'readonly'
          ? null
          : {
              stores: new Map(),
              indexes: new Map(),
              dropStores: [],
              dropIndexes: [],
            },
    });
  }

  /** Aborted: its writes go. */
  abort(tx: number): void {
    this._txs.delete(tx);
  }

  /**
   * Committed: its writes and its schema to the store, all at once. The
   * stamp the database has after them, or null where there was nothing to
   * write. What the store throws is the caller's: the transaction failed.
   */
  commit(
    tx: number,
    schema: {
      version: number;
      stores: HtmlIdbStoreSchema[];
      next: number;
      rebuilt?: [number, number][];
      changed: boolean;
    },
  ): number | null {
    const t = this._txs.get(tx);
    this._txs.delete(tx);
    if (!t?.overlay) return null;
    const o = t.overlay;
    const indexes = new Set<string>();
    for (const store of schema.stores) {
      for (const index of store.indexes) indexes.add(`${store.id}:${index.id}`);
    }
    const commit: HtmlIdbCommit = {
      version: schema.version,
      stores: schema.stores,
      next: schema.next,
      dropStores: o.dropStores,
      dropIndexes: o.dropIndexes,
      clear: [],
      delete: [],
      put: [],
      entries: [],
      ...(schema.rebuilt?.length && { rebuilt: schema.rebuilt }),
    };
    for (const [s, ch] of o.stores) {
      for (const range of ch.cleared) commit.clear.push([s, range]);
      let entry = ch.records.next(undefined, false, false);
      while (entry) {
        const [key, written] = entry;
        if (written === null) commit.delete.push([s, key]);
        else {
          commit.put.push([
            s,
            key,
            written.value,
            written.entries.filter(([i]) => indexes.has(`${s}:${i}`)),
            ...(written.blobs?.length ? [written.blobs] : []),
          ] as HtmlIdbCommit['put'][number]);
        }
        entry = ch.records.next(key, true, false);
      }
    }
    for (const [s, byIndex] of o.indexes) {
      for (const [i, ix] of byIndex) {
        if (!indexes.has(`${s}:${i}`)) continue;
        for (const [primary, composites] of ix.populated) {
          for (const composite of composites) {
            commit.entries.push([
              s,
              i,
              composite.slice(0, composite.length - primary.length),
              primary,
            ]);
          }
        }
      }
    }
    if (
      !schema.changed &&
      !commit.dropStores.length &&
      !commit.dropIndexes.length &&
      !commit.clear.length &&
      !commit.delete.length &&
      !commit.put.length &&
      !commit.entries.length &&
      !commit.rebuilt
    ) {
      return null;
    }
    return this.store.commit(this._origin(), t.name, commit);
  }

  private _tx(tx: number): Tx {
    const t = this._txs.get(tx);
    if (!t) throw new Error(`IndexedDB: no transaction ${tx}`);
    return t;
  }

  private _writing(tx: number): Overlay {
    const t = this._tx(tx);
    if (!t.overlay) throw new Error('IndexedDB: a read-only transaction');
    return t.overlay;
  }

  private _storeChanges(o: Overlay, s: number): StoreChanges {
    let ch = o.stores.get(s);
    if (!ch) {
      o.stores.set(s, (ch = { records: new SortedMap(), cleared: [] }));
    }
    return ch;
  }

  private _indexChanges(o: Overlay, s: number, i: number): IndexChanges {
    let byIndex = o.indexes.get(s);
    if (!byIndex) o.indexes.set(s, (byIndex = new Map()));
    let ix = byIndex.get(i);
    if (!ix) {
      byIndex.set(
        i,
        (ix = {
          entries: new SortedMap(),
          own: new Map(),
          populated: new Map(),
        }),
      );
    }
    return ix;
  }

  /** Whether a store's record of this key is hidden by what the
   *  transaction did. */
  private static _hidden(ch: StoreChanges | undefined, key: string): boolean {
    if (!ch) return false;
    if (ch.records.has(key)) return true;
    for (const range of ch.cleared) if (inIdbRange(range, key)) return true;
    return false;
  }

  /** A record's value as the transaction sees it, or undefined. */
  value(tx: number, s: number, key: string): string | undefined {
    const t = this._tx(tx);
    const ch = t.overlay?.stores.get(s);
    if (ch) {
      const written = ch.records.get(key);
      if (written !== undefined) return written?.value;
      for (const range of ch.cleared) {
        if (inIdbRange(range, key)) return undefined;
      }
    }
    return this.store.get(this._origin(), t.name, s, key);
  }

  /** A store's records as the transaction sees them. */
  records(
    tx: number,
    s: number,
    range: HtmlIdbRange,
    reverse: boolean,
    start: string | undefined,
    open: boolean,
    limit: number,
    values: boolean,
  ): HtmlIdbRecord[] {
    const t = this._tx(tx);
    const origin = this._origin();
    const ch = t.overlay?.stores.get(s);
    if (!ch) {
      return this.store.records(
        origin,
        t.name,
        s,
        range,
        reverse,
        start,
        open,
        limit,
        values,
      );
    }
    const out: HtmlIdbRecord[] = [];
    // the store's, a page at a time, past what the transaction hides
    let page: HtmlIdbRecord[] = [];
    let at = 0;
    let from = start;
    let fromOpen = open;
    let done = false;
    const base = (): HtmlIdbRecord | undefined => {
      for (;;) {
        while (at < page.length) {
          const record = page[at];
          if (!IdbEngine._hidden(ch, record[0])) return record;
          at += 1;
        }
        if (done) return undefined;
        const want = Math.min(PAGE, Math.max(16, limit - out.length));
        page = this.store.records(
          origin,
          t.name,
          s,
          range,
          reverse,
          from,
          fromOpen,
          want,
          values,
        );
        at = 0;
        if (page.length < want) done = true;
        if (page.length) {
          from = page[page.length - 1][0];
          fromOpen = true;
        }
      }
    };
    // the transaction's own, past what it deleted
    let mine = ch.records.next(...startOf(range, reverse, start, open));
    const own = (): [string, Written] | undefined => {
      while (mine && mine[1] === null) {
        mine = ch.records.next(mine[0], true, reverse);
      }
      if (!mine || !withinFar(range, reverse, mine[0])) return undefined;
      return mine as [string, Written];
    };
    while (out.length < limit) {
      const b = base();
      const m = own();
      if (!b && !m) break;
      if (m && (!b || (reverse ? m[0] > b[0] : m[0] < b[0]))) {
        out.push(values ? [m[0], m[1].value] : [m[0]]);
        mine = ch.records.next(m[0], true, reverse);
      } else {
        out.push(b!);
        at += 1;
      }
    }
    return out;
  }

  /** How many of a store's records are in the range, as the transaction
   *  sees them. */
  count(tx: number, s: number, range: HtmlIdbRange): number {
    const t = this._tx(tx);
    const ch = t.overlay?.stores.get(s);
    if (!ch) return this.store.count(this._origin(), t.name, s, range);
    let n = 0;
    let start: string | undefined;
    for (;;) {
      const page = this.records(
        tx,
        s,
        range,
        false,
        start,
        true,
        PAGE * 4,
        false,
      );
      n += page.length;
      if (page.length < PAGE * 4) return n;
      start = page[page.length - 1][0];
    }
  }

  /** An index's entries as the transaction sees them. */
  entries(
    tx: number,
    s: number,
    i: number,
    range: HtmlIdbRange,
    reverse: boolean,
    start: [string, string] | undefined,
    open: boolean,
    limit: number,
    values: boolean,
  ): HtmlIdbEntry[] {
    const t = this._tx(tx);
    const origin = this._origin();
    const ch = t.overlay?.stores.get(s);
    const ix = t.overlay?.indexes.get(s)?.get(i);
    if (!ch && !ix) {
      return this.store.entries(
        origin,
        t.name,
        s,
        i,
        range,
        reverse,
        start,
        open,
        limit,
        values,
      );
    }
    const out: HtmlIdbEntry[] = [];
    let page: HtmlIdbEntry[] = [];
    let at = 0;
    let from = start;
    let fromOpen = open;
    let done = false;
    const base = (): HtmlIdbEntry | undefined => {
      for (;;) {
        while (at < page.length) {
          const entry = page[at];
          if (!IdbEngine._hidden(ch, entry[1])) return entry;
          at += 1;
        }
        if (done) return undefined;
        const want = Math.min(PAGE, Math.max(16, limit - out.length));
        page = this.store.entries(
          origin,
          t.name,
          s,
          i,
          range,
          reverse,
          from,
          fromOpen,
          want,
          values,
        );
        at = 0;
        if (page.length < want) done = true;
        if (page.length) {
          const last = page[page.length - 1];
          from = [last[0], last[1]];
          fromOpen = true;
        }
      }
    };
    const b = entryBounds(range);
    let mine = ix?.entries.next(
      ...startOf(b, reverse, start && start[0] + start[1], open),
    );
    const own = (): [string, string] | undefined => {
      if (!mine || !withinFar(b, reverse, mine[0])) return undefined;
      return mine;
    };
    while (out.length < limit) {
      const e = base();
      const mm = own();
      if (!e && !mm) break;
      if (mm && (!e || (reverse ? mm[0] > e[0] + e[1] : mm[0] < e[0] + e[1]))) {
        const [m, primary] = mm;
        const key = m.slice(0, m.length - primary.length);
        if (values) {
          const written = ch?.records.get(primary);
          out.push([
            key,
            primary,
            written
              ? written.value
              : this.store.get(origin, t.name, s, primary),
          ]);
        } else out.push([key, primary]);
        mine = ix!.entries.next(m, true, reverse);
      } else {
        out.push(e!);
        at += 1;
      }
    }
    return out;
  }

  /** How many of an index's entries have keys in the range. */
  countEntries(tx: number, s: number, i: number, range: HtmlIdbRange): number {
    const t = this._tx(tx);
    const ch = t.overlay?.stores.get(s);
    const ix = t.overlay?.indexes.get(s)?.get(i);
    if (!ch && !ix) {
      return this.store.countEntries(this._origin(), t.name, s, i, range);
    }
    let n = 0;
    let start: [string, string] | undefined;
    for (;;) {
      const page = this.entries(
        tx,
        s,
        i,
        range,
        false,
        start,
        true,
        PAGE * 4,
        false,
      );
      n += page.length;
      if (page.length < PAGE * 4) return n;
      const last = page[page.length - 1];
      start = [last[0], last[1]];
    }
  }

  /** What `getAll` and its kin ask, and `get`: up to `n` entries, each the
   *  first of its key where `u`, as strings run together — a record's key
   *  and value, or an entry's key, record key and value. */
  read(tx: number, q: IdbQuery): string[] {
    const reverse = !!q.d;
    const limit = q.n ?? Infinity;
    const values = !!q.v;
    const open = q.open ?? true;
    if (q.i === undefined) {
      const out: string[] = [];
      for (const r of this.records(
        tx,
        q.s,
        q.r,
        reverse,
        q.at?.[0],
        open,
        limit,
        values,
      )) {
        out.push(r[0]);
        if (values) out.push(r[1] ?? '');
      }
      return out;
    }
    const out: string[] = [];
    const push = (e: HtmlIdbEntry): void => {
      out.push(e[0], e[1]);
      if (values) out.push(e[2] ?? '');
    };
    const at: [string, string] | undefined = q.at
      ? [q.at[0], q.at[1] ?? '']
      : undefined;
    if (!q.u) {
      for (const e of this.entries(
        tx,
        q.s,
        q.i,
        q.r,
        reverse,
        at,
        open,
        limit,
        values,
      )) {
        push(e);
      }
      return out;
    }
    let from = at;
    let fromOpen = open;
    for (let taken = 0; taken < limit; taken += 1) {
      const e = this._uniqueNext(
        tx,
        q.s,
        q.i,
        q.r,
        reverse,
        from,
        fromOpen,
        values,
      );
      if (!e) break;
      push(e);
      from = [e[0], reverse ? '' : KEY_END];
      fromOpen = true;
    }
    return out;
  }

  /** The next entry of an index from a start, as `nextunique` and
   *  `prevunique` land: in reverse, on the first record of the key found. */
  private _uniqueNext(
    tx: number,
    s: number,
    i: number,
    range: HtmlIdbRange,
    reverse: boolean,
    start: [string, string] | undefined,
    open: boolean,
    values: boolean,
  ): HtmlIdbEntry | undefined {
    const found = this.entries(
      tx,
      s,
      i,
      range,
      reverse,
      start,
      open,
      1,
      false,
    )[0];
    if (!found) return undefined;
    if (!reverse) {
      if (!values) return found;
      return this.entries(
        tx,
        s,
        i,
        range,
        false,
        [found[0], found[1]],
        false,
        1,
        true,
      )[0];
    }
    return this.entries(
      tx,
      s,
      i,
      { lower: found[0], upper: found[0] },
      false,
      undefined,
      false,
      1,
      values,
    )[0];
  }

  /**
   * A cursor's step (IndexedDB 3, "iterate a cursor"): the entry it lands
   * on, past its position, at or past a key (and a record key) where one is
   * asked for, `n` times over; then up to `ahead` entries more, as plain
   * steps from there would land. Strings run together as `read`'s are.
   */
  step(tx: number, q: IdbStep): string[] {
    const reverse = !!q.d;
    const values = !!q.v;
    const index = q.i;
    const out: string[] = [];
    // one step from a position, to a target where asked
    const land = (
      at: [string, string] | undefined,
      to: string | undefined,
      top: string | undefined,
    ): HtmlIdbEntry | undefined => {
      // the start: the later in the direction of past the position and at
      // the target
      let start: [string, string] | undefined;
      let open = false;
      const later = (a: [string, string], aOpen: boolean): void => {
        if (!start) {
          start = a;
          open = aOpen;
          return;
        }
        const x = a[0] + a[1];
        const y = start[0] + start[1];
        if (x === y) open = open || aOpen;
        else if (reverse ? x < y : x > y) {
          start = a;
          open = aOpen;
        }
      };
      if (at) {
        if (index !== undefined && q.u) {
          later([at[0], reverse ? '' : KEY_END], true);
        } else later(at, true);
      }
      if (to !== undefined) {
        if (index === undefined) later([to, ''], false);
        else if (top !== undefined) later([to, top], false);
        else later([to, reverse ? KEY_END : ''], false);
      }
      if (index === undefined) {
        const r = this.records(
          tx,
          q.s,
          q.r,
          reverse,
          start?.[0],
          open,
          1,
          values,
        )[0];
        return r && [r[0], r[0], r[1]];
      }
      if (q.u) {
        return this._uniqueNext(
          tx,
          q.s,
          index,
          q.r,
          reverse,
          start,
          open,
          values,
        );
      }
      return this.entries(
        tx,
        q.s,
        index,
        q.r,
        reverse,
        start,
        open,
        1,
        values,
      )[0];
    };
    // a store's position is its key alone
    let at: [string, string] | undefined =
      q.at && (index === undefined ? [q.at[0], ''] : q.at);
    let found: HtmlIdbEntry | undefined;
    for (let n = 0; n < Math.max(1, q.n); n += 1) {
      found = land(at, n === 0 ? q.to : undefined, n === 0 ? q.top : undefined);
      if (!found) return out;
      at = [found[0], index === undefined ? '' : found[1]];
    }
    const push = (e: HtmlIdbEntry): void => {
      out.push(e[0], e[1]);
      if (values) out.push(e[2] ?? '');
    };
    push(found!);
    let chars = 0;
    for (let k = 0; k < q.ahead && chars < AHEAD_CHARS; k += 1) {
      const next = land(at, undefined, undefined);
      if (!next) break;
      push(next);
      chars += next[2]?.length ?? 0;
      at = [next[0], index === undefined ? '' : next[1]];
    }
    return out;
  }

  /** A record written, after its checks: '' where it went in, else what
   *  stopped it — `exists` for an `add` of a key there is, `unique` for an
   *  index key another record has. */
  put(tx: number, q: IdbPut, value: string): string {
    const o = this._writing(tx);
    const t = this._tx(tx);
    const ch = o.stores.get(q.s);
    if (q.a) {
      const written = ch?.records.get(q.k);
      const there =
        written !== undefined
          ? written !== null
          : !IdbEngine._hidden(ch, q.k) &&
            this.store.get(this._origin(), t.name, q.s, q.k) !== undefined;
      if (there) return 'exists';
    }
    for (const [i, keys] of q.e) {
      if (!q.u.includes(i)) continue;
      for (const key of keys) {
        const taken = this.entries(
          tx,
          q.s,
          i,
          { lower: key, upper: key },
          false,
          undefined,
          false,
          2,
          false,
        );
        if (taken.some((e) => e[1] !== q.k)) return 'unique';
      }
    }
    const changes = this._storeChanges(o, q.s);
    this._dropEntries(o, q.s, q.k);
    const entries: [number, string][] = [];
    for (const [i, keys] of q.e) {
      if (!keys.length) continue;
      const ix = this._indexChanges(o, q.s, i);
      const composites = keys.map((key) => key + q.k);
      for (const composite of composites) ix.entries.set(composite, q.k);
      ix.own.set(q.k, composites);
      for (const key of keys) entries.push([i, key]);
    }
    changes.records.set(q.k, {
      value,
      entries,
      ...(q.b?.length && { blobs: q.b }),
    });
    return '';
  }

  /** A record's entries the transaction made, gone with it. */
  private _dropEntries(o: Overlay, s: number, key: string): void {
    const byIndex = o.indexes.get(s);
    if (!byIndex) return;
    for (const ix of byIndex.values()) {
      for (const map of [ix.own, ix.populated]) {
        const composites = map.get(key);
        if (!composites) continue;
        for (const composite of composites) ix.entries.delete(composite);
        map.delete(key);
      }
    }
  }

  /** Records deleted: one key's, or a range's. */
  remove(tx: number, s: number, range: HtmlIdbRange): void {
    const o = this._writing(tx);
    const ch = this._storeChanges(o, s);
    if (
      range.lower !== undefined &&
      range.lower === range.upper &&
      !range.lowerOpen &&
      !range.upperOpen
    ) {
      this._dropEntries(o, s, range.lower);
      ch.records.set(range.lower, null);
      return;
    }
    for (const key of ch.records.keysBetween(
      range.lower,
      !!range.lowerOpen,
      range.upper,
      !!range.upperOpen,
    )) {
      this._dropEntries(o, s, key);
      ch.records.delete(key);
    }
    // what a new index has of the store's records in the range
    for (const ix of o.indexes.get(s)?.values() ?? []) {
      for (const [key, composites] of [...ix.populated]) {
        if (!inIdbRange(range, key)) continue;
        for (const composite of composites) ix.entries.delete(composite);
        ix.populated.delete(key);
      }
    }
    ch.cleared.push(
      range.lower === undefined && range.upper === undefined
        ? wholeRange
        : { ...range },
    );
  }

  dropStore(tx: number, s: number): void {
    const o = this._writing(tx);
    o.stores.delete(s);
    o.indexes.delete(s);
    o.dropStores.push(s);
  }

  dropIndex(tx: number, s: number, i: number): void {
    const o = this._writing(tx);
    o.indexes.get(s)?.delete(i);
    o.dropIndexes.push([s, i]);
  }

  /** A new index's entries for records there were before it: each record
   *  key with its index keys. */
  populate(tx: number, s: number, i: number, list: [string, string[]][]): void {
    const o = this._writing(tx);
    const ch = o.stores.get(s);
    const ix = this._indexChanges(o, s, i);
    for (const [primary, keys] of list) {
      if (!keys.length) continue;
      const written = ch?.records.get(primary);
      // a record written since the index was made has its entries in it
      // already
      if (written?.entries.some(([index]) => index === i)) continue;
      if (ix.populated.has(primary)) continue;
      const composites = keys.map((key) => key + primary);
      for (const composite of composites) ix.entries.set(composite, primary);
      if (written) {
        for (const key of keys) written.entries.push([i, key]);
        ix.own.set(primary, [...(ix.own.get(primary) ?? []), ...composites]);
      } else {
        ix.populated.set(primary, [
          ...(ix.populated.get(primary) ?? []),
          ...composites,
        ]);
      }
    }
  }

  /** Whether two of an index's entries share a key. */
  duplicates(tx: number, s: number, i: number): boolean {
    let last: string | undefined;
    let start: [string, string] | undefined;
    for (;;) {
      const page = this.entries(
        tx,
        s,
        i,
        wholeRange,
        false,
        start,
        true,
        PAGE * 4,
        false,
      );
      for (const [key] of page) {
        if (key === last) return true;
        last = key;
      }
      if (page.length < PAGE * 4) return false;
      const end = page[page.length - 1];
      start = [end[0], end[1]];
    }
  }
}
