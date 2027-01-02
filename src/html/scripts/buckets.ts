// Storage buckets (Storage Buckets API): a storage key's stores beside its
// own, each of which a page names, holds to a quota and deletes whole.
//
// A bucket is a storage key of its own here, made of its owner's and a number
// (`bucketKey`), so locks and the file system keep it apart knowing nothing of
// it, and what it holds of IndexedDB and `caches` is in its own two stores. A
// bucket made again under a deleted one's name has another number, and what
// was open on the old one finds nothing. Buckets are the process's, as the
// file system is (`opfs.ts`), which workers' ops come to as well.

import type {
  HtmlCacheAnswer,
  HtmlCacheAsk,
  HtmlCacheStore,
} from '../cache-storage.js';
import { askCaches, memoryCaches } from '../cache-storage.js';
import type { HtmlIdbCommit, HtmlIndexedDB } from '../storage.js';
import { MemoryIndexedDB } from './idb-memory.js';
import { FsError, fileSystemUsage, forgetFileSystem } from './opfs.js';

interface Bucket {
  key: string;
  quota: number | null;
  expires: number | null;
  strict: boolean;
  caches: HtmlCacheStore;
  databases: BucketDatabases;
}

/** By the storage key they are of, and name. */
const SHELVES = new Map<string, Map<string, Bucket>>();
const BY_KEY = new Map<string, Bucket>();
let nextId = 1;

const MARK = '^bucket=';
export const bucketKey = (owner: string, id: number): string =>
  `${owner}${MARK}${id}`;
const GONE = 'The storage bucket was deleted.';
const FULL = 'The storage bucket is full.';

/** A bucket's databases, held to its quota as a transaction commits. */
class BucketDatabases extends MemoryIndexedDB {
  override commit(origin: string, name: string, commit: HtmlIdbCommit): number {
    if (!BY_KEY.has(origin)) throw new FsError('UnknownError', GONE);
    let size = 0;
    for (const [, key, value] of commit.put) size += key.length + value.length;
    holdToQuota(origin, size);
    return super.commit(origin, name, commit);
  }
}
const NO_DATABASES = new BucketDatabases();

const usageOf = ({ key, caches, databases }: Bucket): number =>
  fileSystemUsage(key) + (caches.usage?.(key) ?? 0) + databases.usage(key);

/** Throws where `key` is a bucket's that has no room for `more` bytes. */
export function holdToQuota(key: string, more: number): void {
  const bucket = BY_KEY.get(key);
  if (!bucket?.quota || more <= 0) return;
  if (usageOf(bucket) + more > bucket.quota) {
    throw new FsError('QuotaExceededError', FULL);
  }
}

/** Throws where `key` is a deleted bucket's. */
export function bucketStands(key: string): void {
  if (key.includes(MARK) && !BY_KEY.has(key)) {
    throw new FsError('InvalidStateError', GONE);
  }
}

function remove(shelf: Map<string, Bucket>, name: string): void {
  const bucket = shelf.get(name);
  if (!bucket) return;
  shelf.delete(name);
  BY_KEY.delete(bucket.key);
  forgetFileSystem(bucket.key);
  for (const db of bucket.databases.list(bucket.key)) {
    bucket.databases.delete(bucket.key, db.name);
  }
}

/** What a page asks of its buckets, `a` the name or the bucket's number. */
export function bucketOp(
  owner: string,
  what: string,
  a: string,
  b: string,
): string | null {
  let shelf = SHELVES.get(owner);
  if (!shelf) SHELVES.set(owner, (shelf = new Map()));
  const now = Date.now();
  for (const [name, { expires }] of [...shelf]) {
    if (expires !== null && expires < now) remove(shelf, name);
  }
  if (what === 'keys') return JSON.stringify([...shelf.keys()].sort());
  if (what === 'delete') {
    remove(shelf, a);
    return null;
  }
  if (what === 'open') {
    const asked = JSON.parse(b) as {
      quota?: number;
      expires?: number;
      strict?: boolean;
    };
    let bucket = shelf.get(a);
    if (!bucket) {
      bucket = {
        key: bucketKey(owner, nextId++),
        quota: asked.quota ?? null,
        expires: null,
        strict: !!asked.strict,
        caches: memoryCaches(),
        databases: new BucketDatabases(),
      };
      shelf.set(a, bucket);
      BY_KEY.set(bucket.key, bucket);
    }
    if (asked.expires !== undefined) bucket.expires = asked.expires;
    return bucket.key.slice(owner.length + MARK.length);
  }
  const bucket = BY_KEY.get(bucketKey(owner, Number(a)));
  if (!bucket) throw new FsError('UnknownError', GONE);
  if (what === 'expire') bucket.expires = Number(b);
  const { quota, expires, strict } = bucket;
  return JSON.stringify({ quota, expires, strict });
}

/** The databases of a bucket, and of a deleted one none. */
export const bucketDatabases = (key: string): HtmlIndexedDB =>
  BY_KEY.get(key)?.databases ?? NO_DATABASES;

/** What a page asks of `caches`, in its bucket's where `key` is one's. */
export function askCachesOf(
  key: string,
  ask: HtmlCacheAsk,
  store: () => HtmlCacheStore,
): HtmlCacheAnswer & { message?: string } {
  if (!key.includes(MARK)) return askCaches(store(), key, ask);
  const bucket = BY_KEY.get(key);
  if (!bucket) return { error: 'UnknownError', message: GONE };
  if (ask.op === 'batch') {
    let more = 0;
    for (const step of ask.operations) {
      if ('bytes' in step) more += step.bytes.length;
    }
    try {
      holdToQuota(key, more);
    } catch {
      return { error: 'QuotaExceededError', message: FULL };
    }
  }
  return askCaches(bucket.caches, key, ask);
}
