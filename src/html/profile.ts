// A browser profile on disk: the cookies, `localStorage`, `sessionStorage`
// and IndexedDB a host keeps past a restart, in one SQLite database that
// every process of the browser opens (docs/prd-browser-profile.md).
//
// The example browser runs each tab's page in a process of its own, and a
// cookie one tab's login set has to be on the next request another tab
// makes. Nothing carries a request's answer back to the browser's process
// in time for that, so the processes share the file instead, which is what
// SQLite in write-ahead-log mode is for: a writer at a time, any number of
// readers, each commit whole or not at all. A process reads a table again
// only where `PRAGMA data_version` says another connection committed since
// it last looked, which costs no read of the file.
//
// The format is this package's own, versioned by `PRAGMA user_version`, and
// not Chrome's — the PRD has why. The cookie table borrows the column names
// of Chrome's where a column means what Chrome's does, so a reader who
// knows one is not misled by the other, and keeps the values in the clear,
// as Firefox's `cookies.sqlite` does: the file is the user's, in a
// directory only they can read.
//
// SQLite is the runtime's: `node:sqlite` (Node 22.13 and later, and Bun),
// or `bun:sqlite`, reached by a dynamic `import()` whose specifier the
// compiler cannot see, their types written out here. A runtime with
// neither — Node 20 — has no profile: `HtmlProfile.open` answers null and a
// host keeps memory. Nothing happens as this module is imported.
//
// The bytes of the blobs IndexedDB records hold are another,
// `indexeddb-blobs.sqlite` (`ProfileIdbBlobs`): a page that keeps a
// game's two gigabytes of content as blobs would otherwise have them all
// in its records, read back as text whenever it opens the database.
//
// The HTTP cache is a second file beside it, `cache.sqlite`
// (`profile.httpCache`): its rows are bodies of up to megabytes, which would
// grow the profile's write-ahead log, and every write to it would move the
// `data_version` that makes every other process read its cookies again.
import type { HtmlCookie, HtmlCookieStore } from './cookies.js';
import type {
  HtmlCachedHead,
  HtmlCachedResponse,
  HtmlHttpCacheStore,
} from './http-cache.js';
import { MemoryStorageArea } from './storage.js';
import type {
  HtmlIdbBlobs,
  HtmlIdbCommit,
  HtmlIdbEntry,
  HtmlIdbMeta,
  HtmlIdbRange,
  HtmlIdbRecord,
  HtmlIdbStoreSchema,
  HtmlIndexedDB,
  HtmlStorage,
  HtmlStorageArea,
  HtmlStorageChange,
} from './storage.js';
import type { HtmlPermissionState } from './permissions.js';
import { cacheUrlKey, countedSize } from './cache-storage.js';
import type {
  HtmlCacheAddition,
  HtmlCacheEntry,
  HtmlCacheResponse,
  HtmlCacheStore,
} from './cache-storage.js';
import type {
  HtmlServiceWorkerRecord,
  HtmlServiceWorkerScript,
  HtmlServiceWorkerStore,
  HtmlServiceWorkerVersion,
} from './service-workers.js';
import { installIdbKeys } from './scripts/idb-codec.js';
import { nodeModule } from './scripts/platform.js';
import type { ClearTimeout, SetTimeout } from './scripts/platform.js';

declare const setInterval: SetTimeout;
declare const clearInterval: ClearTimeout;
declare const crypto: { getRandomValues(array: Uint8Array): Uint8Array };
declare const Buffer: {
  from(text: string, encoding: 'base64'): Uint8Array;
};

/** The schema this module writes and reads. A file of a later one is not
 *  opened; an earlier one is brought up to this. */
export const PROFILE_VERSION = 5;

/** The file in a profile's directory. */
export const PROFILE_FILE = 'profile.sqlite';

/** The HTTP cache's file beside it, and the schema it is in. */
export const CACHE_FILE = 'cache.sqlite';
const CACHE_VERSION = 1;

/** What a page's workers and its `caches` keep, a third file beside them,
 *  and the schema it is in. */
export const WORKERS_FILE = 'workers.sqlite';
const WORKERS_VERSION = 2;

/** The bytes of the blobs IndexedDB records hold, a fourth file, and the
 *  schema it is in. */
export const IDB_BLOBS_FILE = 'indexeddb-blobs.sqlite';
const IDB_BLOBS_VERSION = 1;

/** IndexedDB's databases, a fifth file, and the schema it is in. */
export const IDB_FILE = 'indexeddb.sqlite';
const IDB_VERSION = 1;
/** How many of a blob's bytes are a row: a read of a range reads the rows
 *  it meets, and no more. */
const BLOB_PART = 1 << 20;

/** A prepared statement: the slice `node:sqlite` and `bun:sqlite` share,
 *  with positional parameters alone. */
interface Statement {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): Record<string, unknown> | undefined | null;
  all(...params: unknown[]): Record<string, unknown>[];
}
interface Database {
  exec(sql: string): void;
  prepare(sql: string): Statement;
  close(): void;
}
type DatabaseClass = new (path: string) => Database;

interface FsModule {
  mkdirSync(path: string, options: { recursive: true; mode: number }): void;
  chmodSync(path: string, mode: number): void;
}

/** The runtime's SQLite, or null. */
async function sqlite(): Promise<DatabaseClass | null> {
  try {
    const m = await nodeModule<{ DatabaseSync?: DatabaseClass }>('sqlite');
    if (m.DatabaseSync) return m.DatabaseSync;
  } catch {
    // not this runtime's, or not without a flag
  }
  try {
    const specifier = 'bun:sqlite';
    const m = (await import(/* @vite-ignore */ specifier)) as {
      Database: DatabaseClass;
    };
    return m.Database;
  } catch {
    return null;
  }
}

/** What `HtmlProfile.open` is told. */
export interface HtmlProfileOptions {
  /**
   * The tab whose `sessionStorage` this process keeps, by a key the host
   * gives it and keeps across a restart: a tab restored with its key finds
   * its session's items. Absent, `sessionStorage` is memory, gone with the
   * process.
   */
  tab?: string;
  /**
   * How many bytes of responses the HTTP cache keeps (`httpCache`) before
   * it forgets those used longest ago. Default 512 MB; 0 keeps no cache.
   */
  cacheBytes?: number;
  /**
   * How many bytes of bodies an origin may keep in `caches`. A page past it
   * is told `QuotaExceededError`, since what it keeps is its own to give up.
   * Default 2 GB.
   */
  cacheStorageBytes?: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS permissions (
  origin TEXT NOT NULL,
  name TEXT NOT NULL,
  state TEXT NOT NULL,
  PRIMARY KEY (origin, name)
);
CREATE TABLE IF NOT EXISTS cookies (
  host_key TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  value TEXT NOT NULL,
  expires_utc INTEGER,
  is_secure INTEGER NOT NULL,
  is_httponly INTEGER NOT NULL,
  samesite TEXT NOT NULL,
  creation_utc REAL NOT NULL,
  last_access_utc REAL NOT NULL,
  PRIMARY KEY (host_key, path, name)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS partitioned_cookies (
  top_frame_site_key TEXT NOT NULL,
  host_key TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  value TEXT NOT NULL,
  expires_utc INTEGER,
  is_secure INTEGER NOT NULL,
  is_httponly INTEGER NOT NULL,
  samesite TEXT NOT NULL,
  creation_utc REAL NOT NULL,
  last_access_utc REAL NOT NULL,
  PRIMARY KEY (host_key, path, name, top_frame_site_key)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS local_storage (
  origin TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (origin, key)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS session_storage (
  tab TEXT NOT NULL,
  origin TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (tab, origin, key)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS storage_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  origin TEXT NOT NULL,
  key TEXT,
  old_value TEXT,
  new_value TEXT,
  url TEXT NOT NULL,
  source TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS key_secret (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  secret TEXT NOT NULL
);
`;

/** How long a change stays in `storage_events` for another process to
 *  hear: its poll comes far sooner. */
const EVENT_TTL_MS = 10_000;
/** How often a process that has listeners asks whether another wrote. */
const WATCH_MS = 250;

/**
 * A profile: one SQLite database in a directory, shared by every process
 * that opens it. `cookies` is a jar's store (`CookieJar`'s `store`),
 * `storage` a document's (`HtmlScripts.storage`), its IndexedDB among it.
 */
export class HtmlProfile {
  readonly cookies: HtmlCookieStore;
  readonly storage: HtmlStorage;
  /** What the user said to each origin's questions. */
  readonly permissions: HtmlProfilePermissions;
  /**
   * The HTTP cache's store (`HtmlNetworkOptions.httpCache`), which every
   * process that opens the profile shares; null where it was asked for no
   * bytes, or its file could not be opened.
   */
  readonly httpCache: HtmlProfileHttpCache | null;
  /**
   * What keeps a page's service workers (`HtmlServiceWorkers`' `store`) past
   * a restart, which every process that opens the profile shares; null where
   * its file could not be opened, and they live in memory.
   */
  readonly serviceWorkers: HtmlServiceWorkerStore | null;
  private _cache: ProfileHttpCache | null;
  private _workers: ProfileWorkers | null;
  private _blobs: ProfileIdbBlobs | null = null;
  private _idb: ProfileIndexedDB | null = null;
  private _db: Database;
  private _dataVersion: Statement;
  private _lastData = -1;
  /** Counts the times another connection was found to have committed. */
  private _generation = 0;
  private _closed = false;

  /**
   * The profile in `dir`, made where there is none — the directory, then
   * the file, both the user's alone — or null where the runtime has no
   * SQLite, or the file is of a later schema than this reads.
   */
  static async open(
    dir: string,
    options: HtmlProfileOptions = {},
  ): Promise<HtmlProfile | null> {
    const Database = await sqlite();
    if (!Database) return null;
    const fs = await nodeModule<FsModule>('fs');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const path = `${dir.replace(/[\\/]+$/, '')}/${PROFILE_FILE}`;
    const db = new Database(path);
    try {
      fs.chmodSync(path, 0o600);
    } catch {
      // a file system with no modes
    }
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
    const version = Number(
      db.prepare('PRAGMA user_version').get()?.user_version ?? 0,
    );
    if (version > PROFILE_VERSION) {
      db.close();
      return null;
    }
    let blobs: ProfileIdbBlobs | null = null;
    try {
      blobs = ProfileIdbBlobs.open(Database, fs, dir);
    } catch {
      // a store that cannot be opened keeps each blob in its record, as
      // a profile did before it had one
    }
    let idb: ProfileIndexedDB | null = null;
    try {
      idb = ProfileIndexedDB.open(Database, fs, dir, db, blobs);
    } catch {
      // a store that cannot be opened is memory: a document's databases
      // last as long as it does
    }
    if (version < PROFILE_VERSION) {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec(SCHEMA);
        // asked again inside the transaction: another process may have
        // just brought the file up
        const now = Number(
          db.prepare('PRAGMA user_version').get()?.user_version ?? 0,
        );
        if (now < 5 && oldIndexedDB(db)) {
          if (now < 4 && blobs) blobsOutOfRecords(db, blobs);
          // what IndexedDB kept moves to its own file, where there is one
          if (idb) {
            moveOldIndexedDB(db, idb.database);
            db.exec(
              'DROP TABLE IF EXISTS idb_records; DROP TABLE IF EXISTS idb_blob_refs; DROP TABLE IF EXISTS idb_databases;',
            );
          }
        }
        db.exec(`PRAGMA user_version = ${PROFILE_VERSION}`);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    const bytes = options.cacheBytes ?? 512 * 1024 * 1024;
    let cache: ProfileHttpCache | null = null;
    if (bytes > 0) {
      try {
        cache = ProfileHttpCache.open(Database, fs, dir, bytes);
      } catch {
        // a cache that cannot be opened is a profile with none: what it
        // would have kept is asked for again
      }
    }
    let workers: ProfileWorkers | null = null;
    try {
      workers = ProfileWorkers.open(
        Database,
        fs,
        dir,
        options.cacheStorageBytes ?? 2 * 1024 * 1024 * 1024,
      );
    } catch {
      // a store that cannot be opened is memory: a page's `caches` still
      // work, for as long as the process
    }
    return new HtmlProfile(db, options, cache, workers, blobs, idb);
  }

  private constructor(
    db: Database,
    options: HtmlProfileOptions,
    cache: ProfileHttpCache | null,
    workers: ProfileWorkers | null,
    blobs: ProfileIdbBlobs | null,
    idb: ProfileIndexedDB | null,
  ) {
    this._db = db;
    this._dataVersion = db.prepare('PRAGMA data_version');
    this.cookies = new ProfileCookies(this, db);
    this.storage = new ProfileStorage(this, db, options.tab ?? null, idb);
    this._blobs = blobs;
    this._idb = idb;
    this.permissions = new ProfilePermissions(db);
    this._cache = cache;
    this.httpCache = cache;
    this._workers = workers;
    this.serviceWorkers = workers;
    if (workers) (this.storage as ProfileStorage).caches = workers;
  }

  /**
   * The tab whose `sessionStorage` this process keeps from here on, where
   * it was not known as the profile was opened: a host that starts a
   * tab's process before it knows which tab the process is for (a spare,
   * started ahead of the next new tab) says so as the tab arrives. An area
   * a document already took stays the one it took, so say it before any
   * document runs. `null` keeps `sessionStorage` in memory.
   */
  forTab(tab: string | null): void {
    (this.storage as ProfileStorage).forTab(tab);
  }

  /** How many times another connection was found to have committed: a
   *  reader whose last look was at an earlier one reads again. */
  generation(): number {
    if (this._closed) return this._generation;
    const now = Number(this._dataVersion.get()?.data_version ?? 0);
    if (now !== this._lastData) {
      this._lastData = now;
      this._generation += 1;
    }
    return this._generation;
  }

  /**
   * The session ends: what lives only as long as one goes — the session
   * cookies, and the `sessionStorage` of every tab but those in `keepTabs`
   * — and every cookie that expired. A browser calls it as it starts,
   * before any of its documents runs. One that restores its last session
   * keeps its session cookies (`keepSessionCookies`), as a browser that
   * continues where it left off does.
   */
  endSession(
    options: {
      keepTabs?: readonly string[];
      keepSessionCookies?: boolean;
    } = {},
  ): void {
    const keep = options.keepTabs ?? [];
    this.transaction(() => {
      for (const table of ['cookies', 'partitioned_cookies']) {
        if (!options.keepSessionCookies) {
          this._db
            .prepare(`DELETE FROM ${table} WHERE expires_utc IS NULL`)
            .run();
        }
        this._db
          .prepare(`DELETE FROM ${table} WHERE expires_utc <= ?`)
          .run(Date.now());
      }
      if (keep.length) {
        this._db
          .prepare(
            `DELETE FROM session_storage WHERE tab NOT IN (${keep.map(() => '?').join(',')})`,
          )
          .run(...keep);
      } else this._db.prepare('DELETE FROM session_storage').run();
      this._db.prepare('DELETE FROM storage_events').run();
    });
    // the blobs no record names: no document of the last session can
    // still hold one, and none of this one has read one yet
    if (this._blobs && this._idb) this._blobs.keepOnly(this._idb.blobIds());
  }

  /** Drop what a closed tab kept of its session. */
  forgetTab(tab: string): void {
    this._db.prepare('DELETE FROM session_storage WHERE tab = ?').run(tab);
  }

  /** Let the file go. The profile answers nothing after. */
  close(): void {
    if (this._closed) return;
    this._closed = true;
    (this.storage as ProfileStorage).stop();
    this._db.close();
    this._cache?.close();
    this._workers?.close();
    this._blobs?.close();
    this._idb?.close();
  }

  /** A function run in one transaction, which a throw rolls back. */
  transaction<T>(run: () => T): T {
    this._db.exec('BEGIN IMMEDIATE');
    try {
      const out = run();
      this._db.exec('COMMIT');
      return out;
    } catch (error) {
      this._db.exec('ROLLBACK');
      throw error;
    }
  }
}

// --- the HTTP cache -------------------------------------------------------------

/** The profile's HTTP cache: a store that answers at once, and can be
 *  cleared. */
export interface HtmlProfileHttpCache extends HtmlHttpCacheStore {
  get(key: string): HtmlCachedResponse | null;
  put(key: string, response: HtmlCachedResponse): void;
  refresh(key: string, head: HtmlCachedHead): void;
  delete(key: string): void;
  clear(): void;
}

const CACHE_SCHEMA = `
CREATE TABLE IF NOT EXISTS responses (
  key TEXT NOT NULL UNIQUE,
  head TEXT NOT NULL,
  body BLOB NOT NULL,
  size INTEGER NOT NULL,
  last_used INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS responses_used ON responses (last_used, size);
`;

/** How stale a response's `last_used` may be before a use writes it again:
 *  the order it is forgotten in needs no finer clock, and a page of a
 *  hundred images read from the cache is not a hundred writes. */
const TOUCH_MS = 60 * 60 * 1000;

/**
 * The HTTP cache on disk (`HtmlProfile.httpCache`): a response a row, its
 * head as JSON and its body as a blob, read straight from the file at each
 * `get` — so a response one tab's process kept is there for the next
 * another makes — and forgotten, used longest ago first, once the rows come
 * to more than `limit` bytes. A rowid table, as SQLite has rows this large
 * kept best.
 */
class ProfileHttpCache implements HtmlProfileHttpCache {
  private _get: Statement;
  private _put: Statement;
  private _refresh: Statement;
  private _touch: Statement;
  private _delete: Statement;
  private _total: Statement;
  private _oldest: Statement;

  static open(
    Database: DatabaseClass,
    fs: FsModule,
    dir: string,
    limit: number,
  ): ProfileHttpCache {
    const path = `${dir.replace(/[\\/]+$/, '')}/${CACHE_FILE}`;
    const db = new Database(path);
    try {
      try {
        fs.chmodSync(path, 0o600);
      } catch {
        // a file system with no modes
      }
      // shorter than the profile's: a cache that is busy is a cache that
      // kept nothing this time, where a cookie that waits is one that is
      // not lost
      db.exec('PRAGMA busy_timeout = 1000');
      db.exec('PRAGMA journal_mode = WAL');
      db.exec('PRAGMA synchronous = NORMAL');
      const version = (): number =>
        Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
      if (version() !== CACHE_VERSION) {
        // a cache is what can be asked for again: one of another schema
        // is started over rather than read — asked again inside the
        // transaction, since another process may have just made it
        db.exec('BEGIN IMMEDIATE');
        if (version() !== CACHE_VERSION) {
          db.exec('DROP TABLE IF EXISTS responses');
          db.exec(CACHE_SCHEMA);
          db.exec(`PRAGMA user_version = ${CACHE_VERSION}`);
        }
        db.exec('COMMIT');
      }
      return new ProfileHttpCache(db, limit);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  private constructor(
    private readonly _db: Database,
    private readonly _limit: number,
  ) {
    this._get = _db.prepare(
      'SELECT head, body, last_used FROM responses WHERE key = ?',
    );
    this._put = _db.prepare(
      `INSERT OR REPLACE INTO responses (key, head, body, size, last_used)
         VALUES (?, ?, ?, ?, ?)`,
    );
    this._refresh = _db.prepare(
      'UPDATE responses SET head = ?, last_used = ? WHERE key = ?',
    );
    this._touch = _db.prepare(
      'UPDATE responses SET last_used = ? WHERE key = ?',
    );
    this._delete = _db.prepare('DELETE FROM responses WHERE key = ?');
    this._total = _db.prepare('SELECT total(size) AS total FROM responses');
    this._oldest = _db.prepare(
      'SELECT key, size FROM responses WHERE key != ? ORDER BY last_used LIMIT 64',
    );
  }

  get(key: string): HtmlCachedResponse | null {
    const row = this._get.get(key);
    if (!row) return null;
    let head: HtmlCachedHead;
    try {
      head = JSON.parse(String(row.head)) as HtmlCachedHead;
    } catch {
      this._delete.run(key);
      return null;
    }
    const now = Date.now();
    if (Number(row.last_used) < now - TOUCH_MS) this._touch.run(now, key);
    const body = row.body as Uint8Array;
    return {
      ...head,
      bytes: body instanceof Uint8Array ? body : new Uint8Array(body),
    };
  }

  put(key: string, response: HtmlCachedResponse): void {
    const { bytes, ...head } = response;
    const text = JSON.stringify(head);
    const size = bytes.length + text.length;
    if (size > this._limit) return;
    this._transaction(() => {
      this._put.run(key, text, bytes, size, Date.now());
      let over = Number(this._total.get()?.total ?? 0) - this._limit;
      while (over > 0) {
        const rows = this._oldest.all(key);
        if (!rows.length) break;
        for (const row of rows) {
          if (over <= 0) break;
          this._delete.run(String(row.key));
          over -= Number(row.size);
        }
      }
    });
  }

  refresh(key: string, head: HtmlCachedHead): void {
    this._refresh.run(JSON.stringify(head), Date.now(), key);
  }

  delete(key: string): void {
    this._delete.run(key);
  }

  clear(): void {
    this._db.exec('DELETE FROM responses');
  }

  close(): void {
    this._db.close();
  }

  private _transaction(run: () => void): void {
    this._db.exec('BEGIN IMMEDIATE');
    try {
      run();
      this._db.exec('COMMIT');
    } catch (error) {
      this._db.exec('ROLLBACK');
      throw error;
    }
  }
}

// --- service workers and `caches` -----------------------------------------------

const WORKERS_SCHEMA = `
CREATE TABLE IF NOT EXISTS registrations (
  scope TEXT PRIMARY KEY,
  origin TEXT NOT NULL,
  active TEXT,
  record TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS registrations_origin ON registrations (origin);
CREATE TABLE IF NOT EXISTS scripts (
  scope TEXT NOT NULL,
  version TEXT NOT NULL,
  url TEXT NOT NULL,
  type TEXT NOT NULL,
  body BLOB NOT NULL,
  PRIMARY KEY (scope, version, url)
);
CREATE TABLE IF NOT EXISTS caches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  origin TEXT NOT NULL,
  name TEXT NOT NULL,
  UNIQUE (origin, name)
);
CREATE TABLE IF NOT EXISTS cache_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cache INTEGER NOT NULL,
  key TEXT NOT NULL,
  request TEXT NOT NULL,
  response TEXT NOT NULL,
  body BLOB NOT NULL,
  size INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cache_entries_key ON cache_entries (cache, key);
`;

/** Each opaque response's `size` made what it counts for. */
function countOpaque(db: Database): void {
  const set = db.prepare('UPDATE cache_entries SET size = ? WHERE id = ?');
  const rows = db
    .prepare(
      `SELECT id, response, size FROM cache_entries
         WHERE response LIKE '%"opaque%'`,
    )
    .all();
  for (const row of rows) {
    const response = JSON.parse(String(row.response)) as HtmlCacheResponse;
    set.run(countedSize(response, Number(row.size)), row.id as number);
  }
}

/** A record's worker as a row keeps it: its scripts are rows of their own. */
type KeptVersion = Omit<HtmlServiceWorkerVersion, 'scripts'>;
type KeptRecord = Omit<HtmlServiceWorkerRecord, 'active' | 'waiting'> & {
  active: KeptVersion | null;
  waiting: KeptVersion | null;
};

/**
 * What a page's service workers and its `caches` keep on disk, a file of their
 * own for the reasons the HTTP cache has one: a body is up to megabytes, which
 * would grow the log every cookie write goes through, and every write here
 * would move the `data_version` that makes every other process read its
 * cookies again. It is read straight from the file at each call, so what one
 * tab's process kept is there for the next request another makes. Unlike a
 * cache of the network it is what a page was told is kept, so nothing here is
 * forgotten behind its back, and a file of a later schema is left alone.
 */
class ProfileWorkers implements HtmlServiceWorkerStore, HtmlCacheStore {
  private _scopes: Statement;
  private _record: Statement;
  private _scripts: Statement;
  private _saveRecord: Statement;
  private _saveScript: Statement;
  private _dropRecord: Statement;
  private _dropScripts: Statement;
  private _staleScripts: Statement;
  private _cacheId: Statement;
  private _cacheNames: Statement;
  private _makeCache: Statement;
  private _dropCache: Statement;
  private _dropEntries: Statement;
  private _entriesOf: Statement;
  private _entriesAt: Statement;
  private _body: Statement;
  private _dropEntry: Statement;
  private _addEntry: Statement;
  private _used: Statement;

  static open(
    Database: DatabaseClass,
    fs: FsModule,
    dir: string,
    quota: number,
  ): ProfileWorkers | null {
    const path = `${dir.replace(/[\\/]+$/, '')}/${WORKERS_FILE}`;
    const db = new Database(path);
    try {
      try {
        fs.chmodSync(path, 0o600);
      } catch {
        // a file system with no modes
      }
      db.exec('PRAGMA busy_timeout = 5000');
      db.exec('PRAGMA journal_mode = WAL');
      db.exec('PRAGMA synchronous = NORMAL');
      const version = Number(
        db.prepare('PRAGMA user_version').get()?.user_version ?? 0,
      );
      if (version > WORKERS_VERSION) {
        db.close();
        return null;
      }
      if (version < WORKERS_VERSION) {
        db.exec('BEGIN IMMEDIATE');
        db.exec(WORKERS_SCHEMA);
        // version 1 kept an opaque response's true size
        if (version === 1) countOpaque(db);
        db.exec(`PRAGMA user_version = ${WORKERS_VERSION}`);
        db.exec('COMMIT');
      }
      return new ProfileWorkers(db, quota);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  private constructor(
    private readonly _db: Database,
    private readonly _quota: number,
  ) {
    this._scopes = _db.prepare(
      'SELECT scope, active FROM registrations WHERE origin = ?',
    );
    this._record = _db.prepare(
      'SELECT record FROM registrations WHERE scope = ?',
    );
    this._scripts = _db.prepare(
      'SELECT url, type, body FROM scripts WHERE scope = ? AND version = ?',
    );
    this._saveRecord = _db.prepare(
      'INSERT OR REPLACE INTO registrations (scope, origin, active, record) VALUES (?, ?, ?, ?)',
    );
    this._saveScript = _db.prepare(
      'INSERT OR IGNORE INTO scripts (scope, version, url, type, body) VALUES (?, ?, ?, ?, ?)',
    );
    this._dropRecord = _db.prepare('DELETE FROM registrations WHERE scope = ?');
    this._dropScripts = _db.prepare('DELETE FROM scripts WHERE scope = ?');
    this._staleScripts = _db.prepare(
      'DELETE FROM scripts WHERE scope = ? AND version != ? AND version != ?',
    );
    this._cacheId = _db.prepare(
      'SELECT id FROM caches WHERE origin = ? AND name = ?',
    );
    this._cacheNames = _db.prepare(
      'SELECT name FROM caches WHERE origin = ? ORDER BY id',
    );
    this._makeCache = _db.prepare(
      'INSERT OR IGNORE INTO caches (origin, name) VALUES (?, ?)',
    );
    this._dropCache = _db.prepare('DELETE FROM caches WHERE id = ?');
    this._dropEntries = _db.prepare(
      'DELETE FROM cache_entries WHERE cache = ?',
    );
    this._entriesOf = _db.prepare(
      'SELECT id, request, response FROM cache_entries WHERE cache = ? ORDER BY id',
    );
    this._entriesAt = _db.prepare(
      'SELECT id, request, response FROM cache_entries WHERE cache = ? AND key = ? ORDER BY id',
    );
    this._body = _db.prepare(
      'SELECT body FROM cache_entries WHERE id = ? AND cache = ?',
    );
    this._dropEntry = _db.prepare(
      'DELETE FROM cache_entries WHERE id = ? AND cache = ?',
    );
    this._addEntry = _db.prepare(
      'INSERT INTO cache_entries (cache, key, request, response, body, size) VALUES (?, ?, ?, ?, ?, ?)',
    );
    this._used = _db.prepare(
      `SELECT total(size) AS used FROM cache_entries
         WHERE cache IN (SELECT id FROM caches WHERE origin = ?)`,
    );
  }

  // registrations

  scopes(origin: string): { scope: string; active: string | null }[] {
    return this._scopes.all(origin).map((row) => ({
      scope: String(row.scope),
      active: row.active === null ? null : String(row.active),
    }));
  }

  load(scope: string): HtmlServiceWorkerRecord | null {
    const row = this._record.get(scope);
    if (!row) return null;
    let kept: KeptRecord;
    try {
      kept = JSON.parse(String(row.record)) as KeptRecord;
    } catch {
      return null;
    }
    const version = (v: KeptVersion | null): HtmlServiceWorkerVersion | null =>
      v && {
        ...v,
        scripts: this._scripts
          .all(scope, v.id)
          .map((script): HtmlServiceWorkerScript => ({
            url: String(script.url),
            type: String(script.type),
            body: bytesOf(script.body),
          })),
      };
    return {
      ...kept,
      active: version(kept.active),
      waiting: version(kept.waiting),
    };
  }

  save(record: HtmlServiceWorkerRecord): void {
    const bare = (v: HtmlServiceWorkerVersion | null): KeptVersion | null => {
      if (!v) return null;
      const { scripts: _left, ...rest } = v;
      return rest;
    };
    const kept: KeptRecord = {
      ...record,
      active: bare(record.active),
      waiting: bare(record.waiting),
    };
    this._transaction(() => {
      this._saveRecord.run(
        record.scope,
        record.origin,
        record.active?.id ?? null,
        JSON.stringify(kept),
      );
      for (const version of [record.active, record.waiting]) {
        for (const script of version?.scripts ?? []) {
          this._saveScript.run(
            record.scope,
            version!.id,
            script.url,
            script.type,
            script.body,
          );
        }
      }
      this._staleScripts.run(
        record.scope,
        record.active?.id ?? '',
        record.waiting?.id ?? '',
      );
    });
  }

  delete(scope: string): void {
    this._transaction(() => {
      this._dropRecord.run(scope);
      this._dropScripts.run(scope);
    });
  }

  // `caches`

  get caches(): HtmlCacheStore {
    return this;
  }

  private _id(origin: string, name: string): number | null {
    const row = this._cacheId.get(origin, name);
    return row ? Number(row.id) : null;
  }

  names(origin: string): string[] {
    return this._cacheNames.all(origin).map((row) => String(row.name));
  }

  usage(origin: string): number {
    return Number(this._used.get(origin)?.used ?? 0);
  }

  has(origin: string, name: string): boolean {
    return this._id(origin, name) !== null;
  }

  create(origin: string, name: string): void {
    this._makeCache.run(origin, name);
  }

  remove(origin: string, name: string): boolean {
    const id = this._id(origin, name);
    if (id === null) return false;
    this._transaction(() => {
      this._dropEntries.run(id);
      this._dropCache.run(id);
    });
    return true;
  }

  entries(origin: string, name: string, key?: string): HtmlCacheEntry[] {
    const id = this._id(origin, name);
    if (id === null) return [];
    const rows =
      key === undefined
        ? this._entriesOf.all(id)
        : this._entriesAt.all(id, key);
    return rows.map((row) => ({
      id: Number(row.id),
      request: JSON.parse(String(row.request)),
      response: JSON.parse(String(row.response)),
    }));
  }

  body(origin: string, name: string, entry: number): Uint8Array | null {
    const id = this._id(origin, name);
    if (id === null) return null;
    const row = this._body.get(entry, id);
    return row ? bytesOf(row.body) : null;
  }

  commit(
    origin: string,
    name: string,
    remove: readonly number[],
    add: readonly HtmlCacheAddition[],
  ): boolean {
    const id = this._id(origin, name);
    if (id === null) return false;
    let fits = true;
    this._transaction(() => {
      for (const entry of remove) this._dropEntry.run(entry, id);
      let size = 0;
      for (const item of add) {
        const counted = countedSize(item.response, item.bytes.length);
        size += counted;
        this._addEntry.run(
          id,
          cacheUrlKey(item.request.url),
          JSON.stringify(item.request),
          JSON.stringify(item.response),
          item.bytes,
          counted,
        );
      }
      if (size > 0 && Number(this._used.get(origin)?.used ?? 0) > this._quota) {
        fits = false;
        throw new Error('quota');
      }
    });
    return fits;
  }

  close(): void {
    this._db.close();
  }

  private _transaction(run: () => void): void {
    this._db.exec('BEGIN IMMEDIATE');
    try {
      run();
      this._db.exec('COMMIT');
    } catch (error) {
      this._db.exec('ROLLBACK');
      if ((error as Error).message !== 'quota') throw error;
    }
  }
}

function bytesOf(body: unknown): Uint8Array {
  return body instanceof Uint8Array
    ? body
    : new Uint8Array(body as ArrayBuffer);
}

// --- cookies --------------------------------------------------------------------

/** `host_key` as Chrome writes it: a domain cookie's with a leading dot. */
/** What a browser keeps of a user's answers: read as often as a page asks,
 *  from whichever process the page is in. */
export interface HtmlProfilePermissions {
  /** What the user said, or null where they have not been asked. */
  get(origin: string, name: string): HtmlPermissionState | null;
  /** Keep what they said. */
  set(origin: string, name: string, state: HtmlPermissionState): void;
  /** Let an origin ask again. Says which names it had answers for. */
  forget(origin: string): string[];
}

class ProfilePermissions implements HtmlProfilePermissions {
  constructor(private readonly _db: Database) {}
  get(origin: string, name: string): HtmlPermissionState | null {
    const row = this._db
      .prepare('SELECT state FROM permissions WHERE origin = ? AND name = ?')
      .get(origin, name);
    return (row?.state as HtmlPermissionState | undefined) ?? null;
  }
  set(origin: string, name: string, state: HtmlPermissionState): void {
    this._db
      .prepare(
        'INSERT OR REPLACE INTO permissions (origin, name, state) VALUES (?, ?, ?)',
      )
      .run(origin, name, state);
  }
  forget(origin: string): string[] {
    const names = this._db
      .prepare('SELECT name FROM permissions WHERE origin = ?')
      .all(origin)
      .map((row) => String(row.name));
    this._db.prepare('DELETE FROM permissions WHERE origin = ?').run(origin);
    return names;
  }
}

const hostKey = (c: { domain: string; hostOnly: boolean }) =>
  c.hostOnly ? c.domain : `.${c.domain}`;

class ProfileCookies implements HtmlCookieStore {
  private _seen = -1;
  private _put: Statement;
  private _delete: Statement;
  private _all: Statement;
  /** A `Partitioned` cookie's, which a table of its own keeps, since a
   *  profile's first one names a cookie by its host, path and name. */
  private _putApart: Statement;
  private _deleteApart: Statement;
  constructor(
    private readonly _profile: HtmlProfile,
    db: Database,
  ) {
    this._putApart = db.prepare(
      `INSERT OR REPLACE INTO partitioned_cookies (host_key, name, path, value,
         expires_utc, is_secure, is_httponly, samesite, creation_utc,
         last_access_utc, top_frame_site_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this._deleteApart = db.prepare(
      `DELETE FROM partitioned_cookies WHERE host_key = ? AND path = ?
         AND name = ? AND top_frame_site_key = ?`,
    );
    this._put = db.prepare(
      `INSERT OR REPLACE INTO cookies (host_key, name, path, value,
         expires_utc, is_secure, is_httponly, samesite, creation_utc,
         last_access_utc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this._delete = db.prepare(
      'DELETE FROM cookies WHERE host_key = ? AND path = ? AND name = ?',
    );
    const columns = `host_key, name, path, value, expires_utc, is_secure,
      is_httponly, samesite, creation_utc, last_access_utc`;
    this._all = db.prepare(
      `SELECT ${columns}, NULL AS top_frame_site_key FROM cookies UNION ALL
       SELECT ${columns}, top_frame_site_key FROM partitioned_cookies`,
    );
  }
  load(): HtmlCookie[] {
    this._seen = this._profile.generation();
    return this._all.all().map((row) => {
      const key = String(row.host_key);
      const sameSite = String(row.samesite);
      return {
        name: String(row.name),
        value: String(row.value),
        domain: key.replace(/^\./, ''),
        hostOnly: !key.startsWith('.'),
        path: String(row.path),
        expires: row.expires_utc === null ? null : Number(row.expires_utc),
        secure: !!row.is_secure,
        httpOnly: !!row.is_httponly,
        sameSite:
          sameSite === 'strict' || sameSite === 'lax' || sameSite === 'none'
            ? sameSite
            : 'default',
        created: Number(row.creation_utc),
        lastAccess: Number(row.last_access_utc),
        ...(row.top_frame_site_key !== null && {
          partition: String(row.top_frame_site_key),
        }),
      };
    });
  }
  changed(): boolean {
    return this._profile.generation() !== this._seen;
  }
  put(c: HtmlCookie): void {
    const row = [
      hostKey(c),
      c.name,
      c.path,
      c.value,
      c.expires,
      c.secure ? 1 : 0,
      c.httpOnly ? 1 : 0,
      c.sameSite,
      c.created,
      c.lastAccess,
    ];
    if (c.partition) this._putApart.run(...row, c.partition);
    else this._put.run(...row);
  }
  delete(c: HtmlCookie): void {
    const row = [hostKey(c), c.path, c.name];
    if (c.partition) this._deleteApart.run(...row, c.partition);
    else this._delete.run(...row);
  }
}

// --- localStorage and sessionStorage --------------------------------------------

/**
 * An origin's `localStorage`: the table's rows, read once and kept, and read
 * again where another process wrote since. A write goes to the table at
 * once, a statement each.
 */
class ProfileArea implements HtmlStorageArea {
  private _items: MemoryStorageArea | null = null;
  private _seen = -1;
  constructor(
    private readonly _profile: HtmlProfile,
    private readonly _statements: AreaStatements,
    private readonly _scope: unknown[],
  ) {}
  private _fresh(): MemoryStorageArea {
    const generation = this._profile.generation();
    if (!this._items || generation !== this._seen) {
      this._seen = generation;
      this._items = new MemoryStorageArea(
        this._statements.all
          .all(...this._scope)
          .map((r) => [String(r.key), String(r.value)] as [string, string]),
      );
    }
    return this._items;
  }
  get(key: string): string | null {
    return this._fresh().get(key);
  }
  set(key: string, value: string): boolean {
    if (!this._fresh().set(key, value)) return false;
    this._statements.put.run(...this._scope, key, value);
    return true;
  }
  remove(key: string): void {
    this._fresh().remove(key);
    this._statements.remove.run(...this._scope, key);
  }
  clear(): void {
    this._fresh().clear();
    this._statements.clear.run(...this._scope);
  }
  keys(): string[] {
    return this._fresh().keys();
  }
}

interface AreaStatements {
  all: Statement;
  put: Statement;
  remove: Statement;
  clear: Statement;
}

/** What a tab's `sessionStorage` reads and writes with. */
function sessionStatements(db: Database): AreaStatements {
  return {
    all: db.prepare(
      'SELECT key, value FROM session_storage WHERE tab = ? AND origin = ?',
    ),
    put: db.prepare(
      'INSERT OR REPLACE INTO session_storage (tab, origin, key, value) VALUES (?, ?, ?, ?)',
    ),
    remove: db.prepare(
      'DELETE FROM session_storage WHERE tab = ? AND origin = ? AND key = ?',
    ),
    clear: db.prepare(
      'DELETE FROM session_storage WHERE tab = ? AND origin = ?',
    ),
  };
}

class ProfileStorage implements HtmlStorage {
  readonly indexedDB?: HtmlIndexedDB;
  /** What a page's `caches` keep, where the profile has its file. */
  caches?: HtmlCacheStore;
  private _local = new Map<string, HtmlStorageArea>();
  private _session = new Map<string, HtmlStorageArea>();
  private _localStatements: AreaStatements;
  private _sessionStatements: AreaStatements | null;
  private readonly _db: Database;
  private _listeners = new Set<(change: HtmlStorageChange) => void>();
  private _logEvent: Statement;
  private _prune: Statement;
  private _since: Statement;
  private _lastEvent: Statement;
  private _seq = 0;
  private _seen = -1;
  private _timer: unknown = null;
  private _told = 0;
  /** This connection's token, which its own changes carry in
   *  `storage_events`: its listeners heard them as they were told. */
  private readonly _writer = Math.random().toString(36).slice(2, 10);
  constructor(
    private readonly _profile: HtmlProfile,
    db: Database,
    private _tab: string | null,
    idb: ProfileIndexedDB | null = null,
  ) {
    this._db = db;
    this._localStatements = {
      all: db.prepare('SELECT key, value FROM local_storage WHERE origin = ?'),
      put: db.prepare(
        'INSERT OR REPLACE INTO local_storage (origin, key, value) VALUES (?, ?, ?)',
      ),
      remove: db.prepare(
        'DELETE FROM local_storage WHERE origin = ? AND key = ?',
      ),
      clear: db.prepare('DELETE FROM local_storage WHERE origin = ?'),
    };
    this._sessionStatements = _tab ? sessionStatements(db) : null;
    this._logEvent = db.prepare(
      `INSERT INTO storage_events (origin, key, old_value, new_value, url,
         source, at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    this._prune = db.prepare('DELETE FROM storage_events WHERE at < ?');
    this._since = db.prepare(
      'SELECT * FROM storage_events WHERE seq > ? ORDER BY seq',
    );
    this._lastEvent = db.prepare('SELECT MAX(seq) AS seq FROM storage_events');
    if (idb) this.indexedDB = idb;
  }
  local(origin: string): HtmlStorageArea {
    let area = this._local.get(origin);
    if (!area) {
      area = new ProfileArea(this._profile, this._localStatements, [origin]);
      this._local.set(origin, area);
    }
    return area;
  }
  forTab(tab: string | null): void {
    if (tab === this._tab) return;
    this._tab = tab;
    this._sessionStatements = tab
      ? (this._sessionStatements ?? sessionStatements(this._db))
      : null;
    this._session.clear();
  }
  session(origin: string): HtmlStorageArea {
    let area = this._session.get(origin);
    if (!area) {
      area = this._sessionStatements
        ? new ProfileSessionArea(this._sessionStatements, [this._tab, origin])
        : new MemoryStorageArea();
      this._session.set(origin, area);
    }
    return area;
  }
  tell(change: HtmlStorageChange): void {
    for (const listener of [...this._listeners]) listener(change);
    // a session's items are one tab's, and so one process's
    if (change.kind !== 'local') return;
    const now = Date.now();
    this._logEvent.run(
      change.origin,
      change.key,
      change.oldValue,
      change.newValue,
      change.url,
      `${this._writer} ${change.source}`,
      now,
    );
    if (++this._told % 64 === 0) this._prune.run(now - EVENT_TTL_MS);
  }
  watch(listener: (change: HtmlStorageChange) => void): () => void {
    this._listeners.add(listener);
    if (!this._timer) {
      this._seq = Number(this._lastEvent.get()?.seq ?? 0);
      this._seen = this._profile.generation();
      const timer = setInterval(() => this._poll(), WATCH_MS) as {
        unref?(): void;
      };
      // a process is not kept alive to hear of another's writes
      timer.unref?.();
      this._timer = timer;
    }
    return () => {
      this._listeners.delete(listener);
      if (!this._listeners.size) this.stop();
    };
  }
  stop(): void {
    if (this._timer) clearInterval(this._timer as never);
    this._timer = null;
  }
  /** The changes other processes logged since the last look. */
  private _poll(): void {
    const generation = this._profile.generation();
    if (generation === this._seen) return;
    this._seen = generation;
    for (const row of this._since.all(this._seq)) {
      this._seq = Number(row.seq);
      const source = String(row.source);
      if (source.startsWith(`${this._writer} `)) continue;
      const change: HtmlStorageChange = {
        kind: 'local',
        origin: String(row.origin),
        key: row.key === null ? null : String(row.key),
        oldValue: row.old_value === null ? null : String(row.old_value),
        newValue: row.new_value === null ? null : String(row.new_value),
        url: String(row.url),
        source,
      };
      for (const listener of [...this._listeners]) listener(change);
    }
  }
}

/** A tab's `sessionStorage` for an origin: one process's alone, so held in
 *  memory and written through, for the tab restored after a restart. */
class ProfileSessionArea implements HtmlStorageArea {
  private _items: MemoryStorageArea;
  constructor(
    private readonly _statements: AreaStatements,
    private readonly _scope: unknown[],
  ) {
    this._items = new MemoryStorageArea(
      _statements.all
        .all(..._scope)
        .map((r) => [String(r.key), String(r.value)] as [string, string]),
    );
  }
  get(key: string): string | null {
    return this._items.get(key);
  }
  set(key: string, value: string): boolean {
    if (!this._items.set(key, value)) return false;
    this._statements.put.run(...this._scope, key, value);
    return true;
  }
  remove(key: string): void {
    this._items.remove(key);
    this._statements.remove.run(...this._scope, key);
  }
  clear(): void {
    this._items.clear();
    this._statements.clear.run(...this._scope);
  }
  keys(): string[] {
    return this._items.keys();
  }
}

// --- IndexedDB -------------------------------------------------------------------

const IDB_BLOBS_SCHEMA = `
CREATE TABLE IF NOT EXISTS blobs (
  id TEXT PRIMARY KEY,
  origin TEXT NOT NULL,
  size INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS parts (
  id TEXT NOT NULL,
  n INTEGER NOT NULL,
  bytes BLOB NOT NULL,
  PRIMARY KEY (id, n)
) WITHOUT ROWID;
`;

/**
 * The bytes of the blobs IndexedDB records hold (`HtmlIndexedDB.blobs`),
 * in `IDB_BLOBS_FILE`, a `BLOB_PART` of them a row. A file of its own, as
 * the HTTP cache is: two gigabytes of a page's content written to the
 * profile's would go through the log every cookie write does, and move the
 * `data_version` every reader of a cookie watches.
 *
 * A blob is written before the record that names it is committed, in the
 * profile's file, so the two files can disagree only by a blob no record
 * names, which `keepOnly` lets go of.
 */
class ProfileIdbBlobs implements HtmlIdbBlobs {
  private _made: Statement;
  private _owner: Statement;
  private _part: Statement;
  private _put: Statement;
  private _parts: Statement;
  private _ids: Statement;
  private _dropBlob: Statement;
  private _dropParts: Statement;
  /** Whose each blob asked about is, by its id. */
  private _origins = new Map<string, string>();

  static open(
    Database: DatabaseClass,
    fs: FsModule,
    dir: string,
  ): ProfileIdbBlobs {
    const path = `${dir.replace(/[\\/]+$/, '')}/${IDB_BLOBS_FILE}`;
    const db = new Database(path);
    try {
      try {
        fs.chmodSync(path, 0o600);
      } catch {
        // a file system with no modes
      }
      db.exec('PRAGMA busy_timeout = 5000');
      db.exec('PRAGMA journal_mode = WAL');
      db.exec('PRAGMA synchronous = NORMAL');
      const version = (): number =>
        Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
      if (version() > IDB_BLOBS_VERSION) {
        throw new Error('a later schema');
      }
      if (version() < IDB_BLOBS_VERSION) {
        db.exec('BEGIN IMMEDIATE');
        db.exec(IDB_BLOBS_SCHEMA);
        db.exec(`PRAGMA user_version = ${IDB_BLOBS_VERSION}`);
        db.exec('COMMIT');
      }
      return new ProfileIdbBlobs(db);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  private constructor(private readonly _db: Database) {
    this._made = _db.prepare(
      'INSERT INTO blobs (id, origin, size) VALUES (?, ?, ?)',
    );
    this._owner = _db.prepare('SELECT origin FROM blobs WHERE id = ?');
    this._part = _db.prepare('SELECT bytes FROM parts WHERE id = ? AND n = ?');
    this._put = _db.prepare(
      'INSERT OR REPLACE INTO parts (id, n, bytes) VALUES (?, ?, ?)',
    );
    this._parts = _db.prepare(
      'SELECT n, bytes FROM parts WHERE id = ? AND n >= ? AND n <= ? ORDER BY n',
    );
    this._ids = _db.prepare('SELECT id FROM blobs');
    this._dropBlob = _db.prepare('DELETE FROM blobs WHERE id = ?');
    this._dropParts = _db.prepare('DELETE FROM parts WHERE id = ?');
  }

  create(origin: string, size: number): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const id = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    this._made.run(id, origin, Math.max(0, Math.floor(size)));
    this._origins.set(id, origin);
    return id;
  }

  private _isOf(origin: string, id: string): boolean {
    let owner = this._origins.get(id);
    if (owner === undefined) {
      const row = this._owner.get(id);
      if (!row) return false;
      owner = String(row.origin);
      this._origins.set(id, owner);
    }
    return owner === origin;
  }

  write(origin: string, id: string, at: number, bytes: Uint8Array): void {
    if (!this._isOf(origin, id) || !bytes.length) return;
    this._db.exec('BEGIN IMMEDIATE');
    try {
      for (let done = 0; done < bytes.length;) {
        const offset = at + done;
        const n = Math.floor(offset / BLOB_PART);
        const into = offset - n * BLOB_PART;
        const take = Math.min(BLOB_PART - into, bytes.length - done);
        const piece = bytes.subarray(done, done + take);
        let row: Uint8Array = piece;
        if (into > 0 || take < BLOB_PART) {
          // a part written a piece at a time keeps what it had around it
          const had = this._part.get(id, n)?.bytes as Uint8Array | undefined;
          const length = Math.max(had?.length ?? 0, into + take);
          row = new Uint8Array(length);
          if (had) row.set(had);
          row.set(piece, into);
        }
        this._put.run(id, n, row);
        done += take;
      }
      this._db.exec('COMMIT');
    } catch (error) {
      this._db.exec('ROLLBACK');
      throw error;
    }
  }

  read(origin: string, id: string, at: number, length: number): Uint8Array {
    if (!this._isOf(origin, id) || length <= 0 || at < 0) {
      return new Uint8Array(0);
    }
    const first = Math.floor(at / BLOB_PART);
    const last = Math.floor((at + length - 1) / BLOB_PART);
    const out = new Uint8Array(length);
    let filled = 0;
    for (const row of this._parts.all(id, first, last)) {
      const n = Number(row.n);
      const bytes = row.bytes as Uint8Array;
      const start = n * BLOB_PART;
      const from = Math.max(at, start) - start;
      const to = Math.min(at + length, start + bytes.length) - start;
      if (to <= from) continue;
      out.set(bytes.subarray(from, to), start + from - at);
      filled = Math.max(filled, start + to - at);
    }
    return filled === length ? out : out.subarray(0, filled);
  }

  /** Let go of every blob but those `named`. */
  keepOnly(named: ReadonlySet<string>): void {
    const gone = this._ids
      .all()
      .map((row) => String(row.id))
      .filter((id) => !named.has(id));
    if (!gone.length) return;
    this._db.exec('BEGIN IMMEDIATE');
    try {
      for (const id of gone) {
        this._dropParts.run(id);
        this._dropBlob.run(id);
        this._origins.delete(id);
      }
      this._db.exec('COMMIT');
    } catch (error) {
      this._db.exec('ROLLBACK');
      throw error;
    }
  }

  close(): void {
    this._db.close();
  }
}

/** How long a record has to be before it may hold a blob written into it,
 *  as a profile before `IDB_BLOBS_FILE` kept each: a blob of a few bytes
 *  in a short record is left where it is. */
const INLINE_BLOB_LENGTH = 64 * 1024;

/**
 * A profile of before `IDB_BLOBS_FILE` brought up to it, in its upgrade's
 * transaction: each blob a long record holds written to `blobs`, and named
 * in the record in its place. A database with gigabytes in it could not be
 * opened, since it was read back as one string, so this is what lets a page
 * that kept one use it again. A record at a time, so no more than one is
 * read at once.
 */
function blobsOutOfRecords(db: Database, blobs: ProfileIdbBlobs): void {
  const long = db
    .prepare(
      'SELECT origin, db, store, key FROM idb_records WHERE length(value) > ?',
    )
    .all(INLINE_BLOB_LENGTH);
  if (!long.length) return;
  const read = db.prepare(
    'SELECT value FROM idb_records WHERE origin = ? AND db = ? AND store = ? AND key = ?',
  );
  const write = db.prepare(
    'UPDATE idb_records SET value = ? WHERE origin = ? AND db = ? AND store = ? AND key = ?',
  );
  const ref = db.prepare(
    'INSERT OR IGNORE INTO idb_blob_refs (origin, db, store, key, id) VALUES (?, ?, ?, ?, ?)',
  );
  for (const row of long) {
    const where = [row.origin, row.db, row.store, row.key].map(String);
    const origin = where[0];
    const value = read.get(...where)?.value;
    if (typeof value !== 'string') continue;
    let tree: unknown;
    try {
      tree = JSON.parse(value);
    } catch {
      continue;
    }
    const ids: string[] = [];
    // a blob of the realm's encoding: `{ t: 'L', b: <base64>, … }`, which no
    // value of a page's can be, since an object of the page's is `t: 'O'`
    const walk = (node: unknown): void => {
      if (node === null || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }
      const blob = node as Record<string, unknown>;
      if (blob.t === 'L' && typeof blob.b === 'string') {
        const bytes = Buffer.from(blob.b, 'base64');
        const id = blobs.create(origin, bytes.length);
        for (let at = 0; at < bytes.length; at += BLOB_PART) {
          blobs.write(origin, id, at, bytes.subarray(at, at + BLOB_PART));
        }
        delete blob.b;
        blob.h = id;
        blob.s = bytes.length;
        ids.push(id);
        return;
      }
      for (const key of Object.keys(blob)) walk(blob[key]);
    };
    walk(tree);
    if (!ids.length) continue;
    write.run(JSON.stringify(tree), ...where);
    for (const id of ids) ref.run(...where, id);
  }
}

const IDB_SCHEMA = `
CREATE TABLE IF NOT EXISTS databases (
  id INTEGER PRIMARY KEY,
  origin TEXT NOT NULL,
  name TEXT NOT NULL,
  version INTEGER NOT NULL,
  schema TEXT NOT NULL,
  stamp INTEGER NOT NULL,
  UNIQUE (origin, name)
);
CREATE TABLE IF NOT EXISTS records (
  db INTEGER NOT NULL,
  store INTEGER NOT NULL,
  key BLOB NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (db, store, key)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS entries (
  db INTEGER NOT NULL,
  store INTEGER NOT NULL,
  idx INTEGER NOT NULL,
  key BLOB NOT NULL,
  pkey BLOB NOT NULL,
  PRIMARY KEY (db, store, idx, key, pkey)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS entries_by_record ON entries (db, store, pkey);
CREATE TABLE IF NOT EXISTS blob_refs (
  db INTEGER NOT NULL,
  store INTEGER NOT NULL,
  key BLOB NOT NULL,
  id TEXT NOT NULL,
  PRIMARY KEY (db, store, key, id)
) WITHOUT ROWID;
`;

/** A key's encoding as SQLite keeps it, a byte a code unit (`idb-codec.ts`
 *  has none past 255), so a `BLOB`'s `memcmp` is the keys' order. */
function blobOf(key: string): Uint8Array {
  const out = new Uint8Array(key.length);
  for (let i = 0; i < key.length; i += 1) out[i] = key.charCodeAt(i);
  return out;
}
function keyOfBlob(value: unknown): string {
  const bytes = value as Uint8Array;
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    out += String.fromCharCode.apply(
      null,
      bytes.subarray(i, i + 8192) as unknown as number[],
    );
  }
  return out;
}

/** What a database row's `schema` holds. */
interface StoredSchema {
  stores: HtmlIdbStoreSchema[];
  next: number;
  rebuild?: [number, number][];
}

/**
 * IndexedDB's store of record in the profile (`HtmlIndexedDB`), in
 * `IDB_FILE`: records by database, store and key's encoding, and index
 * entries by index, index key and record key, so a page's request is a
 * query, and what a page keeps is on disk and not in its heap. A file of
 * its own, as the HTTP cache is: a page that writes all the time goes
 * through this file's log, and moves no `data_version` a reader of a
 * cookie watches.
 */
class ProfileIndexedDB implements HtmlIndexedDB {
  readonly blobs?: HtmlIdbBlobs;
  /** Its file's connection, which the profile's upgrade moves what an
   *  older profile kept into. */
  readonly database: Database;
  private _secret: Uint8Array | null = null;
  private _statements = new Map<string, Statement>();
  /** Database ids, by origin and name, while no other connection wrote. */
  private _ids = new Map<string, number | null>();
  private _stamps = new Map<string, number>();
  private _dataVersion: Statement;
  private _lastData = -1;

  static open(
    Database: DatabaseClass,
    fs: FsModule,
    dir: string,
    profile: Database,
    blobs: ProfileIdbBlobs | null,
  ): ProfileIndexedDB {
    const path = `${dir.replace(/[\\/]+$/, '')}/${IDB_FILE}`;
    const db = new Database(path);
    try {
      try {
        fs.chmodSync(path, 0o600);
      } catch {
        // a file system with no modes
      }
      db.exec('PRAGMA busy_timeout = 5000');
      db.exec('PRAGMA journal_mode = WAL');
      db.exec('PRAGMA synchronous = NORMAL');
      const version = (): number =>
        Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
      if (version() > IDB_VERSION) throw new Error('a later schema');
      if (version() < IDB_VERSION) {
        db.exec('BEGIN IMMEDIATE');
        db.exec(IDB_SCHEMA);
        db.exec(`PRAGMA user_version = ${IDB_VERSION}`);
        db.exec('COMMIT');
      }
      return new ProfileIndexedDB(db, profile, blobs);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  private constructor(
    private readonly _db: Database,
    private readonly _profile: Database,
    blobs: ProfileIdbBlobs | null,
  ) {
    if (blobs) this.blobs = blobs;
    this.database = _db;
    this._dataVersion = _db.prepare('PRAGMA data_version');
  }

  private _sql(sql: string): Statement {
    let statement = this._statements.get(sql);
    if (!statement)
      this._statements.set(sql, (statement = this._db.prepare(sql)));
    return statement;
  }

  /** Whether another connection wrote since the last look: what is kept of
   *  ids and stamps is let go of where one did. */
  private _fresh(): void {
    const now = Number(this._dataVersion.get()?.data_version ?? 0);
    if (now !== this._lastData) {
      this._lastData = now;
      this._ids.clear();
      this._stamps.clear();
    }
  }

  private _id(origin: string, name: string): number | null {
    this._fresh();
    const key = `${origin}\u0000${name}`;
    let id = this._ids.get(key);
    if (id === undefined) {
      const row = this._sql(
        'SELECT id FROM databases WHERE origin = ? AND name = ?',
      ).get(origin, name);
      id = row ? Number(row.id) : null;
      this._ids.set(key, id);
    }
    return id;
  }

  list(origin: string): { name: string; version: number }[] {
    return this._sql('SELECT name, version FROM databases WHERE origin = ?')
      .all(origin)
      .map((row) => ({ name: String(row.name), version: Number(row.version) }));
  }

  meta(origin: string, name: string): HtmlIdbMeta | null {
    const row = this._sql(
      'SELECT version, schema, stamp FROM databases WHERE origin = ? AND name = ?',
    ).get(origin, name);
    if (!row) return null;
    const schema = JSON.parse(String(row.schema)) as StoredSchema;
    return {
      version: Number(row.version),
      stamp: Number(row.stamp),
      stores: schema.stores,
      next: schema.next,
      ...(schema.rebuild?.length && { rebuild: schema.rebuild }),
    };
  }

  stamp(origin: string, name: string): number {
    this._fresh();
    const key = `${origin}\u0000${name}`;
    const kept = this._stamps.get(key);
    if (kept !== undefined) return kept;
    const stamp = Number(
      this._sql(
        'SELECT stamp FROM databases WHERE origin = ? AND name = ?',
      ).get(origin, name)?.stamp ?? 0,
    );
    this._stamps.set(key, stamp);
    return stamp;
  }

  get(
    origin: string,
    name: string,
    store: number,
    key: string,
  ): string | undefined {
    const id = this._id(origin, name);
    if (id === null) return undefined;
    const row = this._sql(
      'SELECT value FROM records WHERE db = ? AND store = ? AND key = ?',
    ).get(id, store, blobOf(key));
    return row ? String(row.value) : undefined;
  }

  /** A range's and a start's conditions on a column, and their values. */
  private static _bounds(
    column: string,
    range: HtmlIdbRange,
    params: unknown[],
  ): string {
    let sql = '';
    if (range.lower !== undefined) {
      sql += ` AND ${column} ${range.lowerOpen ? '>' : '>='} ?`;
      params.push(blobOf(range.lower));
    }
    if (range.upper !== undefined) {
      sql += ` AND ${column} ${range.upperOpen ? '<' : '<='} ?`;
      params.push(blobOf(range.upper));
    }
    return sql;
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
    const id = this._id(origin, name);
    if (id === null || limit <= 0) return [];
    const params: unknown[] = [id, store];
    let sql = `SELECT key${values ? ', value' : ''} FROM records WHERE db = ? AND store = ?`;
    sql += ProfileIndexedDB._bounds('key', range, params);
    if (start !== undefined) {
      sql += ` AND key ${reverse ? (open ? '<' : '<=') : open ? '>' : '>='} ?`;
      params.push(blobOf(start));
    }
    sql += ` ORDER BY key${reverse ? ' DESC' : ''} LIMIT ?`;
    params.push(Number.isFinite(limit) ? limit : -1);
    return this._sql(sql)
      .all(...params)
      .map((row) =>
        values ? [keyOfBlob(row.key), String(row.value)] : [keyOfBlob(row.key)],
      );
  }

  count(
    origin: string,
    name: string,
    store: number,
    range: HtmlIdbRange,
  ): number {
    const id = this._id(origin, name);
    if (id === null) return 0;
    const params: unknown[] = [id, store];
    const sql =
      'SELECT count(*) AS n FROM records WHERE db = ? AND store = ?' +
      ProfileIndexedDB._bounds('key', range, params);
    return Number(this._sql(sql).get(...params)?.n ?? 0);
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
    const id = this._id(origin, name);
    if (id === null || limit <= 0) return [];
    const params: unknown[] = [id, store, index];
    let sql = values
      ? 'SELECT e.key, e.pkey, r.value FROM entries e LEFT JOIN records r ON r.db = e.db AND r.store = e.store AND r.key = e.pkey'
      : 'SELECT e.key, e.pkey FROM entries e';
    sql += ' WHERE e.db = ? AND e.store = ? AND e.idx = ?';
    sql += ProfileIndexedDB._bounds('e.key', range, params);
    if (start) {
      sql += ` AND (e.key, e.pkey) ${reverse ? (open ? '<' : '<=') : open ? '>' : '>='} (?, ?)`;
      params.push(blobOf(start[0]), blobOf(start[1]));
    }
    const order = reverse ? ' DESC' : '';
    sql += ` ORDER BY e.key${order}, e.pkey${order} LIMIT ?`;
    params.push(Number.isFinite(limit) ? limit : -1);
    return this._sql(sql)
      .all(...params)
      .map((row) =>
        values
          ? [
              keyOfBlob(row.key),
              keyOfBlob(row.pkey),
              row.value === null || row.value === undefined
                ? undefined
                : String(row.value),
            ]
          : [keyOfBlob(row.key), keyOfBlob(row.pkey)],
      );
  }

  countEntries(
    origin: string,
    name: string,
    store: number,
    index: number,
    range: HtmlIdbRange,
  ): number {
    const id = this._id(origin, name);
    if (id === null) return 0;
    const params: unknown[] = [id, store, index];
    const sql =
      'SELECT count(*) AS n FROM entries WHERE db = ? AND store = ? AND idx = ?' +
      ProfileIndexedDB._bounds('key', range, params);
    return Number(this._sql(sql).get(...params)?.n ?? 0);
  }

  commit(origin: string, name: string, commit: HtmlIdbCommit): number {
    this._db.exec('BEGIN IMMEDIATE');
    try {
      const stamp = this._commit(origin, name, commit);
      this._db.exec('COMMIT');
      // this connection's own write moves its `data_version` not at all
      this._stamps.set(`${origin}\u0000${name}`, stamp);
      return stamp;
    } catch (error) {
      this._db.exec('ROLLBACK');
      this._ids.clear();
      this._stamps.clear();
      throw error;
    }
  }

  private _commit(origin: string, name: string, commit: HtmlIdbCommit): number {
    const row = this._sql(
      'SELECT id, schema, stamp FROM databases WHERE origin = ? AND name = ?',
    ).get(origin, name);
    let id: number;
    let stamp: number;
    let was: StoredSchema | null = null;
    if (row) {
      id = Number(row.id);
      stamp = Number(row.stamp) + 1;
      was = JSON.parse(String(row.schema)) as StoredSchema;
    } else {
      this._sql(
        "INSERT INTO databases (origin, name, version, schema, stamp) VALUES (?, ?, 0, '{}', 0)",
      ).run(origin, name);
      id = Number(
        this._sql('SELECT id FROM databases WHERE origin = ? AND name = ?').get(
          origin,
          name,
        )!.id,
      );
      stamp = 1;
    }
    this._ids.set(`${origin}\u0000${name}`, id);
    for (const store of commit.dropStores) {
      for (const table of ['records', 'entries', 'blob_refs']) {
        this._sql(`DELETE FROM ${table} WHERE db = ? AND store = ?`).run(
          id,
          store,
        );
      }
    }
    for (const [store, index] of commit.dropIndexes) {
      this._sql(
        'DELETE FROM entries WHERE db = ? AND store = ? AND idx = ?',
      ).run(id, store, index);
    }
    for (const [store, range] of commit.clear) {
      for (const [table, column] of [
        ['entries', 'pkey'],
        ['blob_refs', 'key'],
        ['records', 'key'],
      ]) {
        const params: unknown[] = [id, store];
        const sql =
          `DELETE FROM ${table} WHERE db = ? AND store = ?` +
          ProfileIndexedDB._bounds(column, range, params);
        this._sql(sql).run(...params);
      }
    }
    const removeEntries = this._sql(
      'DELETE FROM entries WHERE db = ? AND store = ? AND pkey = ?',
    );
    const removeRefs = this._sql(
      'DELETE FROM blob_refs WHERE db = ? AND store = ? AND key = ?',
    );
    const removeRecord = this._sql(
      'DELETE FROM records WHERE db = ? AND store = ? AND key = ?',
    );
    for (const [store, key] of commit.delete) {
      const k = blobOf(key);
      removeEntries.run(id, store, k);
      removeRefs.run(id, store, k);
      removeRecord.run(id, store, k);
    }
    const putRecord = this._sql(
      'INSERT OR REPLACE INTO records (db, store, key, value) VALUES (?, ?, ?, ?)',
    );
    const putEntry = this._sql(
      'INSERT OR IGNORE INTO entries (db, store, idx, key, pkey) VALUES (?, ?, ?, ?, ?)',
    );
    const putRef = this._sql(
      'INSERT OR IGNORE INTO blob_refs (db, store, key, id) VALUES (?, ?, ?, ?)',
    );
    for (const [store, key, value, entries, blobs] of commit.put) {
      const k = blobOf(key);
      removeEntries.run(id, store, k);
      removeRefs.run(id, store, k);
      putRecord.run(id, store, k, value);
      for (const [index, ikey] of entries) {
        putEntry.run(id, store, index, blobOf(ikey), k);
      }
      for (const blob of blobs ?? []) putRef.run(id, store, k, blob);
    }
    for (const [store, index, ikey, primary] of commit.entries) {
      putEntry.run(id, store, index, blobOf(ikey), blobOf(primary));
    }
    // a key generator goes no lower than another document took it since
    const currents = new Map(was?.stores?.map((s) => [s.id, s.current]) ?? []);
    const rebuilt = new Set(
      (commit.rebuilt ?? []).map(([store, index]) => `${store}:${index}`),
    );
    const schema: StoredSchema = {
      stores: commit.stores.map((s) => ({
        ...s,
        current: Math.max(s.current, currents.get(s.id) ?? 0),
      })),
      next: Math.max(commit.next, was?.next ?? 1),
    };
    const rebuild = (was?.rebuild ?? []).filter(
      ([store, index]) =>
        !rebuilt.has(`${store}:${index}`) &&
        commit.stores.some(
          (s) => s.id === store && s.indexes.some((i) => i.id === index),
        ),
    );
    if (rebuild.length) schema.rebuild = rebuild;
    this._sql(
      'UPDATE databases SET version = ?, schema = ?, stamp = ? WHERE id = ?',
    ).run(commit.version, JSON.stringify(schema), stamp, id);
    return stamp;
  }

  delete(origin: string, name: string): void {
    this._db.exec('BEGIN IMMEDIATE');
    try {
      const row = this._sql(
        'SELECT id FROM databases WHERE origin = ? AND name = ?',
      ).get(origin, name);
      if (row) {
        const id = Number(row.id);
        for (const table of ['records', 'entries', 'blob_refs']) {
          this._sql(`DELETE FROM ${table} WHERE db = ?`).run(id);
        }
        this._sql('DELETE FROM databases WHERE id = ?').run(id);
      }
      this._db.exec('COMMIT');
    } catch (error) {
      this._db.exec('ROLLBACK');
      throw error;
    } finally {
      this._ids.delete(`${origin}\u0000${name}`);
      this._stamps.delete(`${origin}\u0000${name}`);
    }
  }

  usage(origin: string): number {
    const row = this._sql(
      `SELECT count(DISTINCT d.id) AS dbs, coalesce(sum(length(r.key) + length(r.value) * 2), 0) AS bytes
         FROM databases d LEFT JOIN records r ON r.db = d.id WHERE d.origin = ?`,
    ).get(origin);
    return Number(row?.bytes ?? 0) + Number(row?.dbs ?? 0) * 4096;
  }

  /** The blobs some record names. */
  blobIds(): Set<string> {
    return new Set(
      this._sql('SELECT DISTINCT id FROM blob_refs')
        .all()
        .map((row) => String(row.id)),
    );
  }

  /** The profile's own: a key is as safe here as a cookie is, as a
   *  browser's profile has it. The first process to ask makes it, and the
   *  rest read what that made. */
  keySecret(): Uint8Array {
    if (this._secret) return this._secret;
    const read = (): unknown =>
      this._profile.prepare('SELECT secret FROM key_secret WHERE id = 1').get()
        ?.secret;
    let kept = read();
    if (typeof kept !== 'string') {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      this._profile
        .prepare('INSERT OR IGNORE INTO key_secret (id, secret) VALUES (1, ?)')
        .run([...bytes].map((b) => b.toString(16).padStart(2, '0')).join(''));
      kept = read();
    }
    const hex = String(kept);
    this._secret = Uint8Array.from({ length: hex.length / 2 }, (_, i) =>
      parseInt(hex.slice(i * 2, i * 2 + 2), 16),
    );
    return this._secret;
  }

  close(): void {
    this._db.close();
  }
}

/** A key as a profile before `IDB_FILE` kept it (`['n', 1]`, `['s', …]`,
 *  `['b', <base64>]`), made a key again. */
function keyOfForm(form: unknown): unknown {
  const [kind, value] = form as [string, unknown];
  switch (kind) {
    case 'n':
      return typeof value === 'string' ? Number(value) : value;
    case 'd':
      return new Date(value as number);
    case 's':
      return value;
    case 'a':
      return (value as unknown[]).map(keyOfForm);
    default:
      return Buffer.from(String(value), 'base64');
  }
}

/**
 * A profile's IndexedDB from before `IDB_FILE`, in `idb_databases` and
 * `idb_records` of its own file, moved there: each database's records under
 * their keys' encodings, its stores and indexes numbered, and each index to
 * be made again from its records, since no entry was kept, which the first
 * document to open it does (`HtmlIdbMeta.rebuild`). In the profile's
 * upgrade, so once.
 */
/** Whether a profile has IndexedDB's tables from before `IDB_FILE`. */
function oldIndexedDB(profile: Database): boolean {
  return !!profile
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get('idb_records');
}

function moveOldIndexedDB(profile: Database, into: Database): void {
  const exists = (table: string): boolean =>
    !!profile
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      )
      .get(table);
  if (!exists('idb_databases')) return;
  const codec = installIdbKeys();
  const databases = profile
    .prepare('SELECT origin, name, version, schema FROM idb_databases')
    .all();
  into.exec('BEGIN IMMEDIATE');
  try {
    for (const row of databases) {
      const origin = String(row.origin);
      const name = String(row.name);
      if (
        into
          .prepare('SELECT id FROM databases WHERE origin = ? AND name = ?')
          .get(origin, name)
      ) {
        continue;
      }
      type Old = Omit<HtmlIdbStoreSchema, 'id' | 'indexes'> & {
        indexes: Omit<HtmlIdbStoreSchema['indexes'][number], 'id'>[];
      };
      const old = JSON.parse(String(row.schema)) as Old[];
      let next = 1;
      const rebuild: [number, number][] = [];
      const stores: HtmlIdbStoreSchema[] = old.map((store) => {
        const id = next++;
        return {
          ...store,
          id,
          indexes: store.indexes.map((index) => {
            const indexId = next++;
            rebuild.push([id, indexId]);
            return { ...index, id: indexId };
          }),
        };
      });
      const schema: StoredSchema = { stores, next };
      if (rebuild.length) schema.rebuild = rebuild;
      into
        .prepare(
          'INSERT INTO databases (origin, name, version, schema, stamp) VALUES (?, ?, ?, ?, 1)',
        )
        .run(origin, name, Number(row.version), JSON.stringify(schema));
      const id = Number(
        into
          .prepare('SELECT id FROM databases WHERE origin = ? AND name = ?')
          .get(origin, name)!.id,
      );
      const storeIds = new Map(stores.map((s) => [s.name, s.id]));
      const put = into.prepare(
        'INSERT OR REPLACE INTO records (db, store, key, value) VALUES (?, ?, ?, ?)',
      );
      for (const record of profile
        .prepare(
          'SELECT store, key, value FROM idb_records WHERE origin = ? AND db = ?',
        )
        .all(origin, name)) {
        const store = storeIds.get(String(record.store));
        if (store === undefined) continue;
        try {
          const key = codec.encode(keyOfForm(JSON.parse(String(record.key))));
          put.run(id, store, blobOf(key), String(record.value));
        } catch {
          // a key this cannot read is left behind
        }
      }
      if (exists('idb_blob_refs')) {
        const ref = into.prepare(
          'INSERT OR IGNORE INTO blob_refs (db, store, key, id) VALUES (?, ?, ?, ?)',
        );
        for (const r of profile
          .prepare(
            'SELECT store, key, id FROM idb_blob_refs WHERE origin = ? AND db = ?',
          )
          .all(origin, name)) {
          const store = storeIds.get(String(r.store));
          if (store === undefined) continue;
          try {
            const key = codec.encode(keyOfForm(JSON.parse(String(r.key))));
            ref.run(id, store, blobOf(key), String(r.id));
          } catch {
            // as a record
          }
        }
      }
    }
    into.exec('COMMIT');
  } catch (error) {
    into.exec('ROLLBACK');
    throw error;
  }
}
