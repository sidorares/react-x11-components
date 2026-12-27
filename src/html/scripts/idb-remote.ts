// IndexedDB's records for a worker's realm, whose thread is not where they
// are kept: the page process holds the store a window's databases are in
// (`idb-engine.ts`), and a worker's are the same ones, as an origin's
// databases are in a browser. Each ask is made of that process on the
// worker's synchronous port (`worker-thread.ts`) and slept on, since a
// store answers at once.
//
// What a transaction wrote and has not committed is the thread's own
// (`IdbEngine`'s overlay), so it crosses once, whole, as it commits.

import type { HtmlIndexedDB } from '../storage.js';

/** A method of the store, and what it is asked after the origin, which is
 *  the page process's to say (`answerDatabases`). */
export type DatabasesAsk = [method: string, ...args: unknown[]];

/** The methods a thread may ask of the store. */
const ASKED: ReadonlySet<string> = new Set([
  'list',
  'meta',
  'stamp',
  'get',
  'records',
  'count',
  'entries',
  'countEntries',
  'commit',
  'delete',
  'usage',
]);
const BLOBS: ReadonlySet<string> = new Set(['create', 'write', 'read']);

/** The page process's store as a worker's thread has it: `ask` sends one
 *  and sleeps on the answer, and `blobs` is whether the store keeps blobs
 *  apart from their records. */
export function remoteDatabases(
  ask: (ask: DatabasesAsk) => unknown,
  blobs: boolean,
): HtmlIndexedDB {
  const through =
    (method: string) =>
    (_origin: string, ...args: unknown[]): never =>
      ask([method, ...args]) as never;
  const store = Object.fromEntries(
    [...ASKED].map((method) => [method, through(method)]),
  ) as unknown as HtmlIndexedDB;
  if (blobs) {
    store.blobs = {
      create: through('blobs.create'),
      write: through('blobs.write'),
      read: through('blobs.read'),
    };
  }
  return store;
}

/** What `store` answers a worker whose storage key is `key`. The key is
 *  never the thread's to name, or a page that got the better of its realm
 *  there would read another origin's records. */
export function answerDatabases(
  store: HtmlIndexedDB,
  key: string,
  [method, ...args]: DatabasesAsk,
): unknown {
  const asked = /^blobs\./.test(method)
    ? BLOBS.has(method.slice(6)) && {
        on: store.blobs,
        name: method.slice(6),
      }
    : ASKED.has(method) && { on: store, name: method };
  const on = (asked ? asked.on : undefined) as
    Record<string, ((...args: unknown[]) => unknown) | undefined> | undefined;
  return asked ? on?.[asked.name]?.call(on, key, ...args) : undefined;
}
