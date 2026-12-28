// Where the browser has been: what the address bar completes from and the
// history page lists.
//
// The browser's process alone keeps it, from the history each tab's page
// tells it of, so no page's process can read where the others went. It is a
// SQLite database of its own in the profile (`history.sqlite`), all of it
// read into memory as the browser starts, since a suggestion list is worked
// out at every keystroke and a scan of a few tens of thousands of pages is
// a few milliseconds. With no profile, or a runtime with no SQLite, it is
// memory, gone with the browser.
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

import type { TabIcon } from './favicon.js';
import { searchPages } from './history-match.js';
import type { HistoryPage, Match } from './history-match.js';

/** One time a page was gone to. */
export interface Visit {
  id: number;
  url: string;
  time: number;
}

interface Statement {
  run(...params: unknown[]): { lastInsertRowid?: number | bigint } | unknown;
  all(...params: unknown[]): Record<string, unknown>[];
}
interface Database {
  exec(sql: string): void;
  prepare(sql: string): Statement;
  close(): void;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS pages (
  url TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  visits INTEGER NOT NULL,
  typed INTEGER NOT NULL,
  last_visit INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS visits (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL,
  time INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS icons (
  site TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  data BLOB NOT NULL,
  width INTEGER,
  height INTEGER
);
`;

/** How long a visit is kept. */
const KEEP_MS = 365 * 24 * 60 * 60 * 1000;

/** Whether a URL is one to remember: a page from the web or a file. */
export function remembered(url: string): boolean {
  return /^(https?|file):/i.test(url);
}

/** What an icon is kept by: a site's, since its pages share one. */
function siteOf(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'file:' ? url : parsed.host;
  } catch {
    return url;
  }
}

export class BrowsingHistory {
  private _pages = new Map<string, HistoryPage>();
  private _visits: Visit[] = [];
  private _icons = new Map<string, TabIcon>();
  private _listeners = new Set<() => void>();
  private _nextId = 1;
  private _db: Database | null;
  private _now: () => number;

  constructor(db: Database | null = null, now: () => number = Date.now) {
    this._db = db;
    this._now = now;
    if (db) this._load(db);
  }

  /** The history in the profile at `dir`, or one in memory where `dir` is
   *  '' or it cannot be opened. */
  static async open(dir: string): Promise<BrowsingHistory> {
    if (!dir) return new BrowsingHistory();
    try {
      const Database = await sqlite();
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const path = join(dir, 'history.sqlite');
      const db = new Database(path);
      chmodSync(path, 0o600);
      db.exec('PRAGMA busy_timeout = 1000');
      db.exec('PRAGMA journal_mode = WAL');
      db.exec('PRAGMA synchronous = NORMAL');
      db.exec(SCHEMA);
      return new BrowsingHistory(db);
    } catch (error) {
      console.error(
        '[browser] history is kept in memory for this run:',
        error instanceof Error ? error.message : error,
      );
      return new BrowsingHistory();
    }
  }

  private _load(db: Database): void {
    db.prepare('DELETE FROM visits WHERE time < ?').run(this._now() - KEEP_MS);
    db.prepare('DELETE FROM pages WHERE last_visit < ?').run(
      this._now() - KEEP_MS,
    );
    for (const row of db.prepare('SELECT * FROM pages').all()) {
      this._pages.set(row.url as string, {
        url: row.url as string,
        title: row.title as string,
        visits: Number(row.visits),
        typed: Number(row.typed),
        lastVisit: Number(row.last_visit),
      });
    }
    for (const row of db.prepare('SELECT * FROM visits ORDER BY id').all()) {
      const id = Number(row.id);
      this._visits.push({
        id,
        url: row.url as string,
        time: Number(row.time),
      });
      this._nextId = id + 1;
    }
    for (const row of db.prepare('SELECT * FROM icons').all()) {
      const key = row.key as string;
      const data = row.data as Uint8Array;
      this._icons.set(
        row.site as string,
        row.kind === 'svg'
          ? { kind: 'svg', key, source: new TextDecoder().decode(data) }
          : {
              kind: 'image',
              key,
              src: row.width
                ? {
                    width: Number(row.width),
                    height: Number(row.height),
                    data,
                  }
                : data,
            },
      );
    }
  }

  /** `url` was gone to; `typed` where its address was typed to get there. */
  visit(url: string, typed = false): void {
    if (!remembered(url)) return;
    const time = this._now();
    const was = this._pages.get(url);
    const page: HistoryPage = {
      url,
      title: was?.title ?? '',
      visits: (was?.visits ?? 0) + 1,
      typed: (was?.typed ?? 0) + (typed ? 1 : 0),
      lastVisit: time,
    };
    this._pages.set(url, page);
    const visit = { id: this._nextId++, url, time };
    this._visits.push(visit);
    this._save(page);
    this._db
      ?.prepare('INSERT INTO visits (id, url, time) VALUES (?, ?, ?)')
      .run(visit.id, url, time);
    this._changed();
  }

  /** A visited page's title, as it says it. */
  title(url: string, title: string): void {
    const page = this._pages.get(url);
    if (!page || !title || page.title === title) return;
    const next = { ...page, title };
    this._pages.set(url, next);
    this._save(next);
    this._changed();
  }

  /** A visited page's icon, kept for its site. */
  icon(url: string, icon: TabIcon): void {
    if (!this._pages.has(url)) return;
    const site = siteOf(url);
    if (this._icons.get(site)?.key === icon.key) return;
    this._icons.set(site, icon);
    const raw =
      icon.kind === 'image' && !ArrayBuffer.isView(icon.src) ? icon.src : null;
    const data =
      icon.kind === 'svg'
        ? new TextEncoder().encode(icon.source)
        : (raw?.data ?? (icon.src as Uint8Array));
    this._db
      ?.prepare('INSERT OR REPLACE INTO icons VALUES (?, ?, ?, ?, ?, ?)')
      .run(
        site,
        icon.kind,
        icon.key,
        data,
        raw?.width ?? null,
        raw?.height ?? null,
      );
    this._changed();
  }

  iconFor(url: string): TabIcon | null {
    return this._icons.get(siteOf(url)) ?? null;
  }

  page(url: string): HistoryPage | null {
    return this._pages.get(url) ?? null;
  }

  search(query: string, limit: number): Match[] {
    return searchPages(this._pages.values(), query, limit, this._now());
  }

  /** The visits, newest first. */
  *visits(): IterableIterator<Visit> {
    for (let i = this._visits.length - 1; i >= 0; i -= 1) yield this._visits[i];
  }

  /** Forget a page, and every visit to it. */
  remove(url: string): void {
    if (!this._pages.delete(url)) return;
    this._visits = this._visits.filter((v) => v.url !== url);
    this._db?.prepare('DELETE FROM pages WHERE url = ?').run(url);
    this._db?.prepare('DELETE FROM visits WHERE url = ?').run(url);
    const site = siteOf(url);
    // the site's icon goes with its last page, or it says it was visited
    if (![...this._pages.keys()].some((other) => siteOf(other) === site)) {
      this._icons.delete(site);
      this._db?.prepare('DELETE FROM icons WHERE site = ?').run(site);
    }
    this._changed();
  }

  clear(): void {
    this._pages.clear();
    this._visits = [];
    this._icons.clear();
    this._db?.exec('DELETE FROM pages; DELETE FROM visits; DELETE FROM icons');
    this._changed();
  }

  /** Told of every change. Answers the call that stops it. */
  subscribe(listener: () => void): () => void {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  close(): void {
    this._db?.close();
    this._db = null;
  }

  private _save(page: HistoryPage): void {
    this._db
      ?.prepare('INSERT OR REPLACE INTO pages VALUES (?, ?, ?, ?, ?)')
      .run(page.url, page.title, page.visits, page.typed, page.lastVisit);
  }

  private _changed(): void {
    for (const listener of this._listeners) listener();
  }
}

type DatabaseClass = new (path: string) => Database;

/** The runtime's SQLite: Node's, or Bun's. */
async function sqlite(): Promise<DatabaseClass> {
  try {
    const specifier = 'node:sqlite';
    const m = (await import(specifier)) as { DatabaseSync?: DatabaseClass };
    if (m.DatabaseSync) return m.DatabaseSync;
  } catch {
    // not this runtime's
  }
  const specifier = 'bun:sqlite';
  const m = (await import(specifier)) as { Database: DatabaseClass };
  return m.Database;
}
