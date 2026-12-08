// A map kept in key order, for IndexedDB's records and index entries in
// memory (`idb-memory.ts`) and a transaction's own writes (`idb-engine.ts`).
// Keys are key encodings (`idb-codec.ts`), which sort as strings.
//
// Runs of up to `CHUNK` keys, each run sorted and every key of a run below
// every key of the next: finding a key is two binary searches, and putting
// one in moves no more than a run, where one sorted array moved half the
// store at every write.

const CHUNK = 256;

interface Run<V> {
  keys: string[];
  values: V[];
}

/** Where a key is or would go: a run and a place in it. */
interface Place {
  run: number;
  at: number;
}

export class SortedMap<V> {
  private _runs: Run<V>[] = [];
  private _size = 0;

  get size(): number {
    return this._size;
  }

  /** The run a key belongs in: the first whose last key is at or past it,
   *  else the last. */
  private _runFor(key: string): number {
    const runs = this._runs;
    let lo = 0;
    let hi = runs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const keys = runs[mid].keys;
      if (keys[keys.length - 1] < key) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** The first place whose key is at `key` or past it (`past` false), or
   *  past it (`past` true); `run` is the number of runs where none is. */
  private _seek(key: string, past: boolean): Place {
    const runs = this._runs;
    if (!runs.length) return { run: 0, at: 0 };
    let run = this._runFor(key);
    const keys = runs[run].keys;
    let lo = 0;
    let hi = keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (past ? keys[mid] <= key : keys[mid] < key) lo = mid + 1;
      else hi = mid;
    }
    if (lo === keys.length) {
      run += 1;
      lo = 0;
    }
    return { run, at: lo };
  }

  get(key: string): V | undefined {
    if (!this._runs.length) return undefined;
    const { run, at } = this._seek(key, false);
    const r = this._runs[run];
    return r && r.keys[at] === key ? r.values[at] : undefined;
  }

  has(key: string): boolean {
    if (!this._runs.length) return false;
    const { run, at } = this._seek(key, false);
    const r = this._runs[run];
    return !!r && r.keys[at] === key;
  }

  set(key: string, value: V): void {
    const runs = this._runs;
    if (!runs.length) {
      runs.push({ keys: [key], values: [value] });
      this._size = 1;
      return;
    }
    const run = this._runFor(key);
    const r = runs[run];
    const keys = r.keys;
    let lo = 0;
    let hi = keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (keys[mid] < key) lo = mid + 1;
      else hi = mid;
    }
    if (keys[lo] === key) {
      r.values[lo] = value;
      return;
    }
    keys.splice(lo, 0, key);
    r.values.splice(lo, 0, value);
    this._size += 1;
    if (keys.length > CHUNK * 2) {
      const half = keys.length >> 1;
      runs.splice(run + 1, 0, {
        keys: keys.splice(half),
        values: r.values.splice(half),
      });
    }
  }

  delete(key: string): boolean {
    if (!this._runs.length) return false;
    const { run, at } = this._seek(key, false);
    const r = this._runs[run];
    if (!r || r.keys[at] !== key) return false;
    r.keys.splice(at, 1);
    r.values.splice(at, 1);
    this._size -= 1;
    if (!r.keys.length) this._runs.splice(run, 1);
    else if (r.keys.length < CHUNK / 4 && run + 1 < this._runs.length) {
      // a run that has thinned out takes the next one in, while the two
      // stay a run's length
      const next = this._runs[run + 1];
      if (r.keys.length + next.keys.length <= CHUNK * 2) {
        r.keys.push(...next.keys);
        r.values.push(...next.values);
        this._runs.splice(run + 1, 1);
      }
    }
    return true;
  }

  clear(): void {
    this._runs = [];
    this._size = 0;
  }

  /**
   * The entry next from `from` in the direction: forward, the first key at
   * or past it (past it where `open`); in reverse, the last at or before it.
   * With no `from`, the first key, or the last.
   */
  next(
    from: string | undefined,
    open: boolean,
    reverse: boolean,
  ): [string, V] | undefined {
    const runs = this._runs;
    if (!runs.length) return undefined;
    if (!reverse) {
      let place: Place;
      if (from === undefined) place = { run: 0, at: 0 };
      else place = this._seek(from, open);
      const r = runs[place.run];
      return r ? [r.keys[place.at], r.values[place.at]] : undefined;
    }
    let run: number;
    let at: number;
    if (from === undefined) {
      run = runs.length - 1;
      at = runs[run].keys.length - 1;
    } else {
      // the place before the first key past `from` (or at it, where open)
      const place = this._seek(from, !open);
      run = place.run;
      at = place.at - 1;
      if (at < 0) {
        run -= 1;
        if (run < 0) return undefined;
        at = runs[run].keys.length - 1;
      }
    }
    const r = runs[run];
    return [r.keys[at], r.values[at]];
  }

  /** How many keys are between the bounds. */
  count(
    lower: string | undefined,
    lowerOpen: boolean,
    upper: string | undefined,
    upperOpen: boolean,
  ): number {
    if (lower === undefined && upper === undefined) return this._size;
    const start =
      lower === undefined ? { run: 0, at: 0 } : this._seek(lower, lowerOpen);
    const end =
      upper === undefined
        ? { run: this._runs.length, at: 0 }
        : this._seek(upper, !upperOpen);
    if (start.run > end.run || (start.run === end.run && start.at >= end.at)) {
      return 0;
    }
    if (start.run === end.run) return end.at - start.at;
    let n = this._runs[start.run].keys.length - start.at;
    for (let r = start.run + 1; r < end.run; r += 1) {
      n += this._runs[r].keys.length;
    }
    return n + end.at;
  }

  /** Every key between the bounds, in order. */
  keysBetween(
    lower: string | undefined,
    lowerOpen: boolean,
    upper: string | undefined,
    upperOpen: boolean,
  ): string[] {
    const out: string[] = [];
    let entry = this.next(lower, lowerOpen, false);
    while (entry) {
      const key = entry[0];
      if (upper !== undefined && (upperOpen ? key >= upper : key > upper)) {
        break;
      }
      out.push(key);
      entry = this.next(key, true, false);
    }
    return out;
  }
}
