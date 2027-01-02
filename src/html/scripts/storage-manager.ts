// `navigator.storage` and the origin private file system, as a page's scripts
// see them: the Storage Standard's `StorageManager`, and the File System
// Standard's `FileSystemHandle`, `FileSystemFileHandle`,
// `FileSystemDirectoryHandle`, `FileSystemWritableFileStream` and, in a
// dedicated worker, `FileSystemSyncAccessHandle`.
//
// **This function is source text**, as `installDom` is (`dom.ts`): the
// engine hands it to the context through `Function.prototype.toString()`,
// so it closes over nothing.
//
// The tree is the host's (`opfs.ts`, the `opfs` op): a handle here is a kind
// and a path from the root, and every op names one. What only a page can say
// wrong — a name with a separator in it, a dictionary with no `type` — is a
// `TypeError` here before the host is asked; what the host finds is a
// `DOMException` the bridge throws. The members and errors are Chrome's,
// `remove()`, `move()` and `getUniqueId()` and the lock modes among them.

/** What `installDom` hands this. */
export interface StorageManagerDeps {
  DOMException: unknown;
  /** The host's op, which throws its error as a `DOMException`. */
  call(op: string, a?: unknown, b?: unknown, c?: unknown, d?: unknown): unknown;
  /** A `File` whose bytes are read the first time something asks. */
  lazyFile(
    name: string,
    lastModified: number,
    size: number,
    read: () => Uint8Array,
  ): unknown;
  /** A blob's bytes, which a lazy one reads as they are asked for. */
  blobBytes(blob: unknown): Uint8Array;
  isBlob(value: unknown): boolean;
  utf8(text: string): Uint8Array;
  base64OfBytes(bytes: Uint8Array): string;
  bytesOfBase64(text: string): Uint8Array;
  streams: {
    INTERNAL: object;
    writable(
      start: () => unknown,
      write: (chunk: unknown) => Promise<unknown>,
      close: () => Promise<unknown>,
      abort: (reason: unknown) => Promise<unknown>,
      highWaterMark?: number,
      size?: (chunk: unknown) => number,
      into?: unknown,
    ): unknown;
  };
  WritableStream: unknown;
  WritableStreamDefaultWriter: unknown;
  /** What a handle to something the user picked asks of the host, and a file
   *  it answered with (`picked-files.ts`). */
  picked(what: string, given: unknown): Promise<unknown>;
  hostFile(told: unknown): unknown;
  /** What else this storage key keeps, for `estimate()`: IndexedDB's bytes,
   *  and the Cache API's and the service worker registrations', which a
   *  worker's page process holds. */
  idbUsage(first: boolean | string): number;
  cacheUsage(first: boolean | string): Promise<{
    caches: number;
    serviceWorkerRegistrations?: number;
  }>;
  /** The stores of the storage bucket `mark` names, and `gone`'s error where
   *  it was deleted; and a navigator's document, and whether one is fully
   *  active. */
  bucketStores(
    mark: string,
    gone: () => unknown,
  ): { indexedDB: unknown; caches: unknown; locks: unknown };
  docOf(navigator: object): unknown;
  active(document: unknown): boolean;
  /** What a callback of the page's threw, reported. */
  report(fn: unknown, error: unknown): void;
  /** `fn` in a task the user agent queues, which is no timer's. */
  task(fn: () => void): void;
}

export function installStorageManager(D: StorageManagerDeps): {
  interfaces: Record<string, unknown>;
  /** The navigator's `storage`, made the first time it is asked for. */
  storage(): unknown;
  /** And its `storageBuckets`, one a navigator. */
  buckets(navigator: object): unknown;
  /** What only a dedicated worker has: the sync access handle. */
  dedicatedWorker(): Record<string, unknown>;
  /** What only a window has: `persist()`. */
  worker(): void;
  /** A storage access handle's `getDirectory()` and `estimate()`. */
  firstDirectory(): Promise<unknown>;
  firstEstimate(): Promise<unknown>;
  /** What this realm observes changed, as `opfs.ts` tells it. */
  changed(changes: string): void;
  /** A handle as a clone carries it, and made again from one. */
  handles: {
    is(value: unknown): boolean;
    data(value: unknown): { k: string; p: string[]; o: string };
    from(data: { k: string; p: string[]; o: string }): unknown;
    /** A handle to what the user picked, from the host's word of it, and
     *  what the host knows a handle by, null for what is none. */
    picked(told: { r: number; k: string; n: string }): unknown;
    place(value: unknown): { r?: number; p: string[] } | null;
  };
} {
  type Any = any;
  const DOMException: Any = D.DOMException;
  const call = D.call;
  const S = D.streams;
  const WritableStream: Any = D.WritableStream;
  const Writer: Any = D.WritableStreamDefaultWriter;
  const defineProperty = Object.defineProperty;
  // the realm's own, taken before a page can replace them
  const getWriter = WritableStream.prototype.getWriter;
  const writerWrite = Writer.prototype.write;
  const writerRelease = Writer.prototype.releaseLock;
  const reflectApply = Reflect.apply;
  const JSONparse = JSON.parse;
  const JSONstringify = JSON.stringify;
  const isView = ArrayBuffer.isView;
  const Promise_: PromiseConstructor = Promise;

  const TOKEN = Object.freeze(Object.create(null));
  const illegal = (): Any => new TypeError('Illegal constructor');
  const typeError = (message: string): Any => new TypeError(message);
  const dom = (name: string, message: string): Any =>
    new DOMException(message, name);
  const rejected = (error: Any): Promise<Any> => Promise_.reject(error);
  /** What an op answers, or the error it threw, as a promise settled in a
   *  task (the file system queue's steps queue a storage task to settle
   *  it): the work is done as the method is called, so that two calls in a
   *  row take their locks in the order they were made. Settled at once, a
   *  head script's `getDirectory()` and what it chained ran before the
   *  parser had made the `<body>` the next step put a frame in. */
  const settle = <T>(fn: () => T | PromiseLike<T>): Promise<T> => {
    let value: Any;
    let failed = false;
    try {
      value = fn();
    } catch (error) {
      value = error;
      failed = true;
    }
    return new Promise_((resolve, reject) => {
      const later = (fn: (v: Any) => void, v: Any) => D.task(() => fn(v));
      // a promise an op answers is followed at once, or its rejection is
      // nobody's until the task comes, and the page is told of it
      if (!failed && value && typeof value.then === 'function') {
        Promise_.resolve(value).then(
          (v) => later(resolve, v),
          (e) => later(reject, e),
        );
      } else later(failed ? reject : resolve, value);
    });
  };
  /** The host's op on the tree, its arguments strings, as the host reads
   *  them. */
  const opfs = (op: string, a?: Any, b?: Any, c?: Any): Any =>
    call(
      'opfs',
      op,
      a === undefined ? undefined : `${a}`,
      b === undefined ? undefined : `${b}`,
      c === undefined ? undefined : `${c}`,
    );

  const failedToExecute = (method: string, iface: string, why: string): Any =>
    typeError(`Failed to execute '${method}' on '${iface}': ${why}`);
  const argumentsRequired = (
    method: string,
    iface: string,
    want: number,
    got: number,
  ): Any =>
    failedToExecute(
      method,
      iface,
      `${want} argument${want === 1 ? '' : 's'} required, but only ${got} present.`,
    );
  /** A name an entry may have (File System, "valid file name"), as Chrome
   *  holds it: no separator, of either platform's. */
  const checkName = (name: string, method: string, iface: string): void => {
    if (
      name === '' ||
      name === '.' ||
      name === '..' ||
      name.includes('/') ||
      name.includes('\\')
    ) {
      throw failedToExecute(method, iface, 'Name is not allowed.');
    }
  };
  /** A USVString: lone surrogates as U+FFFD. */
  const usv = (value: Any): string => {
    const s: Any = `${value}`;
    return typeof s.toWellFormed === 'function' ? s.toWellFormed() : s;
  };
  /** A dictionary member as Web IDL reads it: from anything but null and
   *  undefined, which are the empty dictionary, and a primitive, which is a
   *  `TypeError`. */
  const dictionary = (value: Any, method: string, iface: string): Any => {
    if (value === undefined || value === null) return {};
    if (typeof value !== 'object' && typeof value !== 'function') {
      throw failedToExecute(
        method,
        iface,
        "The provided value is not of type 'dictionary'.",
      );
    }
    return value;
  };
  const enumOf = (
    value: Any,
    allowed: string[],
    fallback: string,
    type: string,
    method: string,
    iface: string,
  ): string => {
    if (value === undefined) return fallback;
    const s = `${value}`;
    if (!allowed.includes(s)) {
      throw failedToExecute(
        method,
        iface,
        `Failed to read the 'mode' property from 'options': The provided value '${s}' is not a valid enum value of type ${type}.`,
      );
    }
    return s;
  };
  /** `[EnforceRange] unsigned long long` (Web IDL 3.2.4.10). */
  const enforceRange = (value: Any, method: string, iface: string): number => {
    const n = Number(value);
    if (!Number.isFinite(n)) {
      throw failedToExecute(
        method,
        iface,
        "Value is not of type 'unsigned long long'.",
      );
    }
    const t = Math.trunc(n);
    if (t < 0 || t > Number.MAX_SAFE_INTEGER) {
      throw failedToExecute(
        method,
        iface,
        `Value is outside the 'unsigned long long' value range.`,
      );
    }
    return t;
  };
  /** `unsigned long long` without `[EnforceRange]`: modulo 2^64, as a
   *  number holds it. */
  const unsignedLongLong = (value: Any): number => {
    const n = Math.trunc(Number(value));
    if (!Number.isFinite(n)) return 0;
    return n < 0 ? Math.max(0, 2 ** 64 + n) : n;
  };

  // --- handles ----------------------------------------------------------------------

  interface HandleSlot {
    kind: 'file' | 'directory';
    /** The names from the root to the entry, the root's empty. */
    path: string[];
    /** For what the user picked, or what is in it, the host's number for it,
     *  which the path is from, and what it is called. */
    root?: number;
    name?: string;
  }
  const SLOTS = new WeakMap<object, HandleSlot>();
  const slotOf = (self: Any, iface: string, method: string): HandleSlot => {
    const slot = SLOTS.get(self);
    const want = iface === 'FileSystemHandle' ? null : iface;
    if (
      !slot ||
      (want === 'FileSystemFileHandle' && slot.kind !== 'file') ||
      (want === 'FileSystemDirectoryHandle' && slot.kind !== 'directory')
    ) {
      throw failedToExecute(method, iface, 'Illegal invocation');
    }
    return slot;
  };
  const nameOf = (slot: HandleSlot): string =>
    nameAt(slot.path) || (slot.name ?? '');
  const placeOf = (slot: HandleSlot): Any => ({ r: slot.root, p: slot.path });
  /** A handle to a path, in the file system `of` is in. */
  const handleOf = (
    kind: 'file' | 'directory',
    path: string[],
    of?: HandleSlot,
  ): Any => {
    const obj =
      kind === 'file'
        ? new FileSystemFileHandle(TOKEN)
        : new FileSystemDirectoryHandle(TOKEN);
    SLOTS.set(obj, {
      kind,
      path: path.slice(),
      root: of?.root,
      name: of?.name,
    });
    defineProperty(obj, BRAND, { value: () => slotData(obj) });
    return obj;
  };
  /** How a same-origin realm's clone tells one of this realm's handles,
   *  which its own table does not hold: what it reads is a kind and a path,
   *  which name nothing outside the reading realm's own origin's tree, so a
   *  page that forges one forges nothing it could not have. */
  const BRAND = Symbol.for('react-x11 FileSystemHandle');
  const slotData = (obj: object): { k: string; p: string[] } | null => {
    const slot = SLOTS.get(obj);
    if (slot?.root !== undefined) return { k: 'picked', p: [] };
    return slot ? { k: slot.kind, p: slot.path.slice() } : null;
  };
  const foreignData = (value: Any): { k: string; p: string[] } | null => {
    if (value === null || typeof value !== 'object') return null;
    try {
      const read = value[BRAND];
      const data = typeof read === 'function' ? read() : null;
      return data && typeof data.k === 'string' && Array.isArray(data.p)
        ? { k: String(data.k), p: [...data.p].map(String) }
        : null;
    } catch {
      return null;
    }
  };
  const pathText = (path: string[]): string => JSONstringify(path);
  /** What a path of a storage access handle's root starts with, which no
   *  entry is named: it is of its origin's own tree, which the host reads it
   *  by. */
  const FIRST = '/';
  /** An entry's name, which a root's path has none of. */
  const nameAt = (path: string[]): string => {
    const name = path[path.length - 1] ?? '';
    return name[0] === FIRST ? '' : name;
  };
  /** A UUID made from a kind and a path, as Chrome's `getUniqueId()` is the
   *  same for every handle to one entry and another for another kind. */
  const uuidOf = (text: string): string => {
    let h1 = 1779033703,
      h2 = 3144134277,
      h3 = 1013904242,
      h4 = 2773480762;
    for (let i = 0; i < text.length; i++) {
      const k = text.charCodeAt(i);
      h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
      h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
      h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
      h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
    }
    h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
    h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
    h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
    h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
    const hex = [h1 ^ h2 ^ h3 ^ h4, h2 ^ h1, h3 ^ h1, h4 ^ h1]
      .map((n) => (n >>> 0).toString(16).padStart(8, '0'))
      .join('');
    const variant = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  };

  /** The paths a `move()` or a `remove()` under way holds, as Chrome's do
   *  until they are done: what asks for a lock on one, or on what is in or
   *  around one, in the same task is `NoModificationAllowedError`. A realm's
   *  own, since an op is done before another realm could ask. */
  const ONGOING: string[][] = [];
  const overlaps = (a: string[], b: string[]): boolean => {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false;
    return true;
  };
  const checkIdle = (path: string[]): void => {
    if (ONGOING.some((p) => overlaps(p, path))) {
      throw dom(
        'NoModificationAllowedError',
        'An attempt was made to modify an object where modifications are not allowed.',
      );
    }
  };
  /** An op that holds its paths until it is done, a microtask later. */
  const ongoing = <T>(paths: string[][], fn: () => T): Promise<T> => {
    for (const path of paths) checkIdle(path);
    ONGOING.push(...paths);
    return Promise_.resolve().then(() => {
      try {
        return fn();
      } finally {
        for (const path of paths) ONGOING.splice(ONGOING.indexOf(path), 1);
      }
    });
  };

  /** Whether a handle may be read or changed (File System Access, 2.3): the
   *  private file system's always may. */
  const permission = (
    self: Any,
    method: string,
    descriptor: Any,
    ask: boolean,
  ): Promise<string> =>
    settle(() => {
      const slot = slotOf(self, 'FileSystemHandle', method);
      const mode = enumOf(
        dictionary(descriptor, method, 'FileSystemHandle').mode,
        ['read', 'readwrite'],
        'read',
        'FileSystemPermissionMode',
        method,
        'FileSystemHandle',
      );
      return slot.root === undefined
        ? 'granted'
        : (D.picked('permission', { ...placeOf(slot), mode, ask }) as Any);
    });
  /** What the host does not do for a handle the user picked. */
  const ownOnly = (slot: HandleSlot, method: string): void => {
    if (slot.root !== undefined) {
      throw dom('NotSupportedError', `${method}() is not supported here.`);
    }
  };

  class FileSystemHandle {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw illegal();
    }
    get kind(): string {
      return slotOf(this, 'FileSystemHandle', 'kind').kind;
    }
    get name(): string {
      return nameOf(slotOf(this, 'FileSystemHandle', 'name'));
    }
    isSameEntry(other: Any = undefined): Promise<boolean> {
      let me: HandleSlot;
      try {
        me = slotOf(this, 'FileSystemHandle', 'isSameEntry');
      } catch (error) {
        return rejected(error);
      }
      if (arguments.length < 1) {
        return rejected(
          argumentsRequired('isSameEntry', 'FileSystemHandle', 1, 0),
        );
      }
      const them = SLOTS.get(other);
      if (!them) {
        return rejected(
          failedToExecute(
            'isSameEntry',
            'FileSystemHandle',
            "parameter 1 is not of type 'FileSystemHandle'.",
          ),
        );
      }
      return settle(
        () =>
          me.kind === them.kind &&
          me.root === them.root &&
          pathText(me.path) === pathText(them.path),
      );
    }
    getUniqueId(): Promise<string> {
      return settle(() => {
        const slot = slotOf(this, 'FileSystemHandle', 'getUniqueId');
        const { kind, path, root } = slot;
        const where = root === undefined ? '' : `\u0000${root}`;
        return uuidOf(`${kind}\u0000${pathText(path)}${where}`);
      });
    }
    queryPermission(): Promise<string> {
      return permission(this, 'queryPermission', arguments[0], false);
    }
    requestPermission(): Promise<string> {
      return permission(this, 'requestPermission', arguments[0], true);
    }
    /** The entry removed (Chrome's, File System Access): a directory with
     *  all it holds where `recursive` says so; the root left empty, a fresh
     *  file system. */
    remove(options: Any = undefined): Promise<undefined> {
      return settle(() => {
        const slot = slotOf(this, 'FileSystemHandle', 'remove');
        const { recursive } = dictionary(options, 'remove', 'FileSystemHandle');
        ownOnly(slot, 'remove');
        const name = nameAt(slot.path);
        const parent = name ? slot.path.slice(0, -1) : slot.path;
        const path = slot.path.slice();
        return ongoing([path], () => {
          opfs(
            'remove',
            pathText(parent),
            name,
            `${recursive ? 'recursive' : ''},${slot.kind}`,
          );
          return undefined;
        });
      });
    }
    /** The entry renamed, moved into a directory, or both (Chrome's): the
     *  handle names where it went. */
    move(
      destination: Any = undefined,
      newName: Any = undefined,
    ): Promise<undefined> {
      return settle(() => {
        const slot = slotOf(this, 'FileSystemHandle', 'move');
        if (arguments.length < 1) {
          throw argumentsRequired('move', 'FileSystemHandle', 1, 0);
        }
        ownOnly(slot, 'move');
        let dir: string[];
        let name: string;
        const target = SLOTS.get(destination);
        if (target) {
          ownOnly(target, 'move');
          if (target.kind !== 'directory') {
            throw failedToExecute(
              'move',
              'FileSystemHandle',
              "parameter 1 is not of type 'FileSystemDirectoryHandle'.",
            );
          }
          dir = target.path;
          name =
            arguments.length > 1 && newName !== undefined
              ? usv(newName)
              : nameAt(slot.path);
        } else {
          dir = slot.path.slice(0, -1);
          name = usv(destination);
        }
        checkName(name, 'move', 'FileSystemHandle');
        if (!nameAt(slot.path)) {
          throw dom(
            'InvalidModificationError',
            'The root of a file system cannot be moved.',
          );
        }
        const from = slot.path.slice();
        const to = [...dir, name];
        return ongoing(
          from.join('/') === to.join('/') ? [from] : [from, to],
          () => {
            opfs('move', pathText(from), pathText(dir), name);
            slot.path = to;
            return undefined;
          },
        );
      });
    }
  }

  class FileSystemFileHandle extends FileSystemHandle {
    getFile(): Promise<Any> {
      return settle(() => {
        const slot = slotOf(this, 'FileSystemFileHandle', 'getFile');
        if (slot.root !== undefined) {
          return D.picked('file', placeOf(slot)).then(D.hostFile);
        }
        const path = pathText(slot.path);
        const told = JSONparse(String(opfs('file', path)));
        const stamp = told.stamp;
        return D.lazyFile(nameAt(slot.path), told.modified, told.size, () =>
          D.bytesOfBase64(String(opfs('bytes', path, String(stamp)))),
        );
      });
    }
    createWritable(options: Any = undefined): Promise<Any> {
      return settle(() => {
        const slot = slotOf(this, 'FileSystemFileHandle', 'createWritable');
        const o = dictionary(options, 'createWritable', 'FileSystemFileHandle');
        const keep = !!o.keepExistingData;
        const mode = enumOf(
          o.mode,
          ['siloed', 'exclusive'],
          'siloed',
          'FileSystemWritableFileStreamMode',
          'createWritable',
          'FileSystemFileHandle',
        );
        if (slot.root !== undefined) {
          const option = keep ? 'keep' : '';
          return D.picked('open', { ...placeOf(slot), option }).then((t) =>
            makeWritable(String(t), mode, () => D.picked('close', { t })),
          );
        }
        checkIdle(slot.path);
        const token = String(
          opfs('wopen', pathText(slot.path), mode, keep ? 'keep' : ''),
        );
        return makeWritable(token, mode);
      });
    }
  }
  /** `createSyncAccessHandle()`, a dedicated worker's alone
   *  (`[Exposed=DedicatedWorker]`). */
  function createSyncAccessHandle(
    this: Any,
    options: Any = undefined,
  ): Promise<Any> {
    return settle(() => {
      const slot = slotOf(
        this,
        'FileSystemFileHandle',
        'createSyncAccessHandle',
      );
      const o = dictionary(
        options,
        'createSyncAccessHandle',
        'FileSystemFileHandle',
      );
      const mode = enumOf(
        o.mode,
        ['readwrite', 'read-only', 'readwrite-unsafe'],
        'readwrite',
        'FileSystemSyncAccessHandleMode',
        'createSyncAccessHandle',
        'FileSystemFileHandle',
      );
      checkIdle(slot.path);
      const token = String(opfs('sopen', pathText(slot.path), mode));
      return makeAccessHandle(token, mode);
    });
  }

  // an async iterable's iterator (Web IDL 3.7.10.1), over what the directory
  // holds as each `next()` asks: an entry added after the iteration began is
  // met if it is not passed already, and one removed is not
  const AsyncIteratorPrototype = Object.getPrototypeOf(
    Object.getPrototypeOf(async function* () {}).prototype,
  );
  const ITERATORS = new WeakMap<object, Any>();
  const DirectoryIteratorPrototype = Object.create(AsyncIteratorPrototype);
  const nextOf = (it: Any): Promise<Any> => {
    if (it.done) return Promise_.resolve({ value: undefined, done: true });
    const step = (listed: [string, 'file' | 'directory'][]): Any => {
      for (const [name, kind] of listed) {
        if (it.seen.has(name)) continue;
        it.seen.add(name);
        const handle = handleOf(kind, [...it.path, name], it.slot);
        const value =
          it.kind === 'keys'
            ? name
            : it.kind === 'values'
              ? handle
              : [name, handle];
        return { value, done: false };
      }
      it.done = true;
      return { value: undefined, done: true };
    };
    return settle(() =>
      it.slot.root === undefined
        ? step(JSONparse(String(opfs('list', pathText(it.path)))))
        : D.picked('list', placeOf(it.slot)).then((l) => step(l as Any)),
    ).catch((error: Any) => {
      it.done = true;
      throw error;
    });
  };
  defineProperty(DirectoryIteratorPrototype, 'next', {
    value: function next(this: Any): Promise<Any> {
      const it = ITERATORS.get(this);
      if (!it) {
        return rejected(
          typeError(
            "Failed to execute 'next' on 'FileSystemDirectoryHandle AsyncIterator': Illegal invocation",
          ),
        );
      }
      // one at a time, each after the last settled (3.7.10.2)
      const ongoing = it.ongoing
        ? it.ongoing.then(
            () => nextOf(it),
            () => nextOf(it),
          )
        : nextOf(it);
      it.ongoing = ongoing;
      return ongoing;
    },
    writable: true,
    enumerable: true,
    configurable: true,
  });
  defineProperty(DirectoryIteratorPrototype, 'return', {
    value: function (this: Any, value: Any = undefined): Promise<Any> {
      const it = ITERATORS.get(this);
      if (it) it.done = true;
      return Promise_.resolve({ value, done: true });
    },
    writable: true,
    enumerable: true,
    configurable: true,
  });
  defineProperty(DirectoryIteratorPrototype.return, 'name', {
    value: 'return',
  });
  defineProperty(DirectoryIteratorPrototype, Symbol.toStringTag, {
    value: 'FileSystemDirectoryHandle AsyncIterator',
    configurable: true,
  });
  const iterate = (self: Any, kind: string, method: string): Any => {
    const slot = slotOf(self, 'FileSystemDirectoryHandle', method);
    const it = Object.create(DirectoryIteratorPrototype);
    ITERATORS.set(it, {
      path: slot.path.slice(),
      slot,
      kind,
      seen: new Set<string>(),
      done: false,
      ongoing: null,
    });
    return it;
  };

  const getEntry = (
    self: Any,
    count: number,
    name: Any,
    options: Any,
    kind: 'file' | 'directory',
    method: string,
  ): Promise<Any> =>
    settle(() => {
      const slot = slotOf(self, 'FileSystemDirectoryHandle', method);
      if (count < 1) {
        throw argumentsRequired(method, 'FileSystemDirectoryHandle', 1, 0);
      }
      const n = usv(name);
      const o = dictionary(options, method, 'FileSystemDirectoryHandle');
      checkName(n, method, 'FileSystemDirectoryHandle');
      const option = o.create ? `${kind}+` : kind;
      const made = () => handleOf(kind, [...slot.path, n], slot);
      if (slot.root !== undefined) {
        return D.picked('get', { ...placeOf(slot), name: n, option }).then(
          made,
        );
      }
      opfs('get', pathText(slot.path), n, option);
      return made();
    });

  class FileSystemDirectoryHandle extends FileSystemHandle {
    entries(): Any {
      return iterate(this, 'entries', 'entries');
    }
    keys(): Any {
      return iterate(this, 'keys', 'keys');
    }
    values(): Any {
      return iterate(this, 'values', 'values');
    }
    getFileHandle(
      name: Any = undefined,
      options: Any = undefined,
    ): Promise<Any> {
      return getEntry(
        this,
        arguments.length,
        name,
        options,
        'file',
        'getFileHandle',
      );
    }
    getDirectoryHandle(
      name: Any = undefined,
      options: Any = undefined,
    ): Promise<Any> {
      return getEntry(
        this,
        arguments.length,
        name,
        options,
        'directory',
        'getDirectoryHandle',
      );
    }
    removeEntry(
      name: Any = undefined,
      options: Any = undefined,
    ): Promise<undefined> {
      return settle(() => {
        const slot = slotOf(this, 'FileSystemDirectoryHandle', 'removeEntry');
        if (arguments.length < 1) {
          throw argumentsRequired(
            'removeEntry',
            'FileSystemDirectoryHandle',
            1,
            0,
          );
        }
        const n = usv(name);
        const o = dictionary(
          options,
          'removeEntry',
          'FileSystemDirectoryHandle',
        );
        checkName(n, 'removeEntry', 'FileSystemDirectoryHandle');
        if (slot.root !== undefined) {
          const option = o.recursive ? 'recursive' : '';
          return D.picked('remove', {
            ...placeOf(slot),
            name: n,
            option,
          }).then(() => undefined);
        }
        opfs(
          'remove',
          pathText(slot.path),
          n,
          o.recursive ? 'recursive,' : ',',
        );
        return undefined;
      });
    }
    resolve(possibleDescendant: Any = undefined): Promise<Any> {
      return settle(() => {
        const slot = slotOf(this, 'FileSystemDirectoryHandle', 'resolve');
        if (arguments.length < 1) {
          throw argumentsRequired('resolve', 'FileSystemDirectoryHandle', 1, 0);
        }
        const them = SLOTS.get(possibleDescendant);
        if (!them) {
          throw failedToExecute(
            'resolve',
            'FileSystemDirectoryHandle',
            "parameter 1 is not of type 'FileSystemHandle'.",
          );
        }
        const mine = slot.path;
        if (them.root !== slot.root) return null;
        if (them.path.length < mine.length) return null;
        for (let i = 0; i < mine.length; i++) {
          if (them.path[i] !== mine[i]) return null;
        }
        if (them.path.length === mine.length && them.kind !== 'directory') {
          return null;
        }
        return them.path.slice(mine.length);
      });
    }
  }
  defineProperty(FileSystemDirectoryHandle.prototype, Symbol.asyncIterator, {
    value: FileSystemDirectoryHandle.prototype.entries,
    writable: true,
    configurable: true,
  });

  // --- `FileSystemObserver` ------------------------------------------------------

  /** An observation by its number: whose it is and the entry it is of. */
  const WATCHED = new Map<
    number,
    { observer: Any; kind: HandleSlot['kind']; path: string[] }
  >();
  let watches = 0;
  const OBSERVERS = new WeakMap<object, Any>();
  const callbackOf = (self: Any, method: string): Any => {
    const callback = OBSERVERS.get(self);
    if (!callback) {
      throw failedToExecute(method, 'FileSystemObserver', 'Illegal invocation');
    }
    return callback;
  };
  const unwatch = (ours: (watch: Any) => boolean): void => {
    for (const [id, watch] of [...WATCHED]) {
      if (!ours(watch)) continue;
      WATCHED.delete(id);
      opfs('unwatch', id);
    }
  };
  const handleArgument = (value: Any, method: string): HandleSlot => {
    const slot = SLOTS.get(value);
    if (slot) return slot;
    throw failedToExecute(
      method,
      'FileSystemObserver',
      "parameter 1 is not of type 'FileSystemHandle'.",
    );
  };
  /** Chrome's, in no standard yet: what changes in the file system under an
   *  entry, whoever changes it, told a moment after as a list of records. */
  class FileSystemObserver {
    constructor(callback: Any = undefined) {
      if (typeof callback !== 'function') {
        throw typeError(
          "Failed to construct 'FileSystemObserver': parameter 1 is not of type 'Function'.",
        );
      }
      OBSERVERS.set(this, callback);
    }
    observe(handle: Any = undefined, options: Any = undefined): Promise<Any> {
      return settle(() => {
        callbackOf(this, 'observe');
        const slot = handleArgument(handle, 'observe');
        // its path is from the pick, and another entry's in this file system
        ownOnly(slot, 'observe');
        const { kind, path } = slot;
        const o = dictionary(options, 'observe', 'FileSystemObserver');
        const id = ++watches;
        opfs('watch', pathText(path), kind, `${id}${o.recursive ? '+' : ''}`);
        // one of the same entry takes the place of the last
        reflectApply(unobserve, this, [handle]);
        WATCHED.set(id, { observer: this, kind, path: path.slice() });
        return undefined;
      });
    }
    unobserve(handle: Any = undefined): void {
      callbackOf(this, 'unobserve');
      const { kind, path, root } = handleArgument(handle, 'unobserve');
      if (root !== undefined) return;
      const at = pathText(path);
      unwatch(
        (watch) =>
          watch.observer === this &&
          watch.kind === kind &&
          pathText(watch.path) === at,
      );
    }
    disconnect(): void {
      callbackOf(this, 'disconnect');
      unwatch((watch) => watch.observer === this);
    }
  }
  const unobserve = FileSystemObserver.prototype.unobserve;
  const changed = (changes: string): void => {
    const told = new Map<Any, Any[]>();
    for (const [id, type, kind, path, from] of JSONparse(changes)) {
      const watch = WATCHED.get(id);
      if (!watch) continue;
      let records = told.get(watch.observer);
      if (!records) told.set(watch.observer, (records = []));
      records[records.length] = {
        root: handleOf(watch.kind, watch.path),
        // what is gone has no handle
        changedHandle:
          type === 'disappeared'
            ? null
            : handleOf(kind, [...watch.path, ...path]),
        relativePathComponents: Object.freeze(path),
        type,
        relativePathMovedFrom: from ? Object.freeze(from) : null,
      };
    }
    for (const [observer, records] of told) {
      const callback = OBSERVERS.get(observer);
      try {
        reflectApply(callback, observer, [records, observer]);
      } catch (error) {
        D.report(callback, error);
      }
    }
  };

  // --- the writable stream -------------------------------------------------------

  const WRITABLES = new WeakMap<object, Any>();
  class FileSystemWritableFileStream extends WritableStream {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw illegal();
      super(S.INTERNAL);
    }
    /** The lock it holds, as it was asked for (Chrome's). */
    get mode(): string {
      const state = WRITABLES.get(this);
      if (!state) {
        throw failedToExecute(
          'mode',
          'FileSystemWritableFileStream',
          'Illegal invocation',
        );
      }
      return state.mode;
    }
    write(data: Any = undefined): Promise<undefined> {
      if (!WRITABLES.has(this)) {
        return rejected(
          failedToExecute(
            'write',
            'FileSystemWritableFileStream',
            'Illegal invocation',
          ),
        );
      }
      if (arguments.length < 1) {
        return rejected(
          argumentsRequired('write', 'FileSystemWritableFileStream', 1, 0),
        );
      }
      return throughWriter(this, data);
    }
    seek(position: Any = undefined): Promise<undefined> {
      if (!WRITABLES.has(this)) {
        return rejected(
          failedToExecute(
            'seek',
            'FileSystemWritableFileStream',
            'Illegal invocation',
          ),
        );
      }
      if (arguments.length < 1) {
        return rejected(
          argumentsRequired('seek', 'FileSystemWritableFileStream', 1, 0),
        );
      }
      return throughWriter(this, {
        type: 'seek',
        position: unsignedLongLong(position),
      });
    }
    truncate(size: Any = undefined): Promise<undefined> {
      if (!WRITABLES.has(this)) {
        return rejected(
          failedToExecute(
            'truncate',
            'FileSystemWritableFileStream',
            'Illegal invocation',
          ),
        );
      }
      if (arguments.length < 1) {
        return rejected(
          argumentsRequired('truncate', 'FileSystemWritableFileStream', 1, 0),
        );
      }
      return throughWriter(this, {
        type: 'truncate',
        size: unsignedLongLong(size),
      });
    }
  }
  /** A chunk written through a writer of the stream's own, let go at once,
   *  as the stream's `write()` has it (File System, 2.5.2). */
  const throughWriter = (stream: Any, chunk: Any): Promise<Any> => {
    let writer: Any;
    try {
      writer = reflectApply(getWriter, stream, []);
    } catch (error) {
      return rejected(error);
    }
    const result = reflectApply(writerWrite, writer, [chunk]) as Promise<Any>;
    reflectApply(writerRelease, writer, []);
    return result;
  };

  /** Whether a value is a `SharedArrayBuffer`, by its tag: the constructor
   *  is not a global where the realm is not cross-origin isolated, and a
   *  shared WebAssembly memory's buffer is one all the same. */
  const isShared = (v: Any): boolean =>
    Object.prototype.toString.call(v) === '[object SharedArrayBuffer]';
  /** A chunk's bytes: a string as UTF-8, a buffer's copied, a blob's read. */
  const chunkBytes = (data: Any): Uint8Array => {
    if (D.isBlob(data)) return D.blobBytes(data).slice();
    if (data instanceof ArrayBuffer) return new Uint8Array(data.slice(0));
    if (isShared(data)) {
      return new Uint8Array(data).slice();
    }
    if (isView(data)) {
      return new Uint8Array(
        data.buffer,
        data.byteOffset,
        data.byteLength,
      ).slice();
    }
    return D.utf8(usv(data));
  };
  const isBufferOrBlob = (data: Any): boolean =>
    D.isBlob(data) ||
    data instanceof ArrayBuffer ||
    isShared(data) ||
    isView(data);

  const makeWritable = (
    token: string,
    mode: string,
    commit?: () => Promise<unknown>,
  ): Any => {
    const stream = new FileSystemWritableFileStream(TOKEN);
    const state = { token, mode, offset: 0, open: true };
    WRITABLES.set(stream, state);
    const letGo = (): void => {
      if (!state.open) return;
      state.open = false;
      try {
        opfs('wabort', token);
      } catch {}
    };
    /** One chunk, as "write a chunk" has it (File System, 2.5.1). */
    const writeChunk = (chunk: Any): void => {
      const isParams =
        !isBufferOrBlob(chunk) &&
        (chunk === null ||
          chunk === undefined ||
          typeof chunk === 'object' ||
          typeof chunk === 'function');
      if (!isParams) {
        const bytes = chunkBytes(chunk);
        opfs('wwrite', token, state.offset, D.base64OfBytes(bytes));
        state.offset += bytes.length;
        return;
      }
      // a `WriteParams` dictionary, `type` required
      const p = chunk ?? {};
      const typeValue = p.type;
      if (typeValue === undefined) {
        throw typeError(
          "Failed to execute 'write' on 'UnderlyingSinkBase': Failed to read the 'type' property from 'WriteParams': Required member is undefined.",
        );
      }
      const type = `${typeValue}`;
      if (!['write', 'seek', 'truncate'].includes(type)) {
        throw typeError(
          `Failed to execute 'write' on 'UnderlyingSinkBase': Failed to read the 'type' property from 'WriteParams': The provided value '${type}' is not a valid enum value of type WriteCommandType.`,
        );
      }
      if (type === 'write') {
        const data = p.data;
        if (data === undefined) {
          throw dom('SyntaxError', 'write requires a data argument');
        }
        if (data === null) {
          throw typeError(
            "Failed to execute 'write' on 'UnderlyingSinkBase': Cannot write null data.",
          );
        }
        if (p.position !== undefined && p.position !== null) {
          state.offset = unsignedLongLong(p.position);
        }
        const bytes = chunkBytes(data);
        opfs('wwrite', token, state.offset, D.base64OfBytes(bytes));
        state.offset += bytes.length;
      } else if (type === 'seek') {
        if (p.position === undefined || p.position === null) {
          throw dom('SyntaxError', 'seek requires a position argument');
        }
        state.offset = unsignedLongLong(p.position);
      } else {
        if (p.size === undefined || p.size === null) {
          throw dom('SyntaxError', 'truncate requires a size argument');
        }
        const size = unsignedLongLong(p.size);
        opfs('wtruncate', token, size);
        if (state.offset > size) state.offset = size;
      }
    };
    S.writable(
      () => undefined,
      (chunk: Any) => {
        try {
          writeChunk(chunk);
          return Promise_.resolve(undefined);
        } catch (error) {
          // an errored stream keeps nothing and holds no lock
          letGo();
          return Promise_.reject(error);
        }
      },
      () => {
        if (!state.open) return Promise_.resolve(undefined);
        state.open = false;
        return settle(() => {
          if (commit) return commit().then(() => undefined);
          opfs('wclose', token);
          return undefined;
        });
      },
      () => {
        letGo();
        return Promise_.resolve(undefined);
      },
      1,
      () => 1,
      stream,
    );
    return stream;
  };

  // --- the sync access handle ---------------------------------------------------

  const ACCESS = new WeakMap<object, Any>();
  /** A buffer's bytes in place, which a read writes into. */
  const viewOf = (buffer: Any, method: string): Uint8Array => {
    if (buffer instanceof ArrayBuffer) return new Uint8Array(buffer);
    if (isShared(buffer)) {
      return new Uint8Array(buffer);
    }
    if (isView(buffer)) {
      return new Uint8Array(
        buffer.buffer,
        buffer.byteOffset,
        buffer.byteLength,
      );
    }
    throw failedToExecute(
      method,
      'FileSystemSyncAccessHandle',
      "parameter 1 is not of type '(ArrayBuffer or ArrayBufferView or SharedArrayBuffer)'.",
    );
  };
  const accessOf = (self: Any, method: string): Any => {
    const a = ACCESS.get(self);
    if (!a) {
      throw failedToExecute(
        method,
        'FileSystemSyncAccessHandle',
        'Illegal invocation',
      );
    }
    return a;
  };
  const openOf = (a: Any): void => {
    if (a.closed) {
      throw dom('InvalidStateError', 'The access handle was already closed');
    }
  };
  const writableOf = (a: Any): void => {
    if (a.mode === 'read-only') {
      throw dom(
        'NoModificationAllowedError',
        'Cannot write to access handle in read-only mode',
      );
    }
  };
  const atOf = (options: Any, method: string): number | undefined => {
    const o = dictionary(options, method, 'FileSystemSyncAccessHandle');
    return o.at === undefined
      ? undefined
      : enforceRange(o.at, method, 'FileSystemSyncAccessHandle');
  };
  class FileSystemSyncAccessHandle {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw illegal();
    }
    get mode(): string {
      return accessOf(this, 'mode').mode;
    }
    read(buffer: Any = undefined, options: Any = undefined): number {
      const a = accessOf(this, 'read');
      if (arguments.length < 1) {
        throw argumentsRequired('read', 'FileSystemSyncAccessHandle', 1, 0);
      }
      const view = viewOf(buffer, 'read');
      const at = atOf(options, 'read');
      openOf(a);
      const start = at ?? a.cursor;
      const bytes = D.bytesOfBase64(
        String(opfs('sread', a.token, start, view.length)),
      );
      view.set(bytes);
      a.cursor = start + bytes.length;
      return bytes.length;
    }
    write(buffer: Any = undefined, options: Any = undefined): number {
      const a = accessOf(this, 'write');
      if (arguments.length < 1) {
        throw argumentsRequired('write', 'FileSystemSyncAccessHandle', 1, 0);
      }
      const view = viewOf(buffer, 'write');
      const at = atOf(options, 'write');
      openOf(a);
      writableOf(a);
      const start = at ?? a.cursor;
      const written = Number(
        opfs('swrite', a.token, start, D.base64OfBytes(view)),
      );
      a.cursor = start + written;
      return written;
    }
    truncate(newSize: Any = undefined): undefined {
      const a = accessOf(this, 'truncate');
      if (arguments.length < 1) {
        throw argumentsRequired('truncate', 'FileSystemSyncAccessHandle', 1, 0);
      }
      const size = enforceRange(
        newSize,
        'truncate',
        'FileSystemSyncAccessHandle',
      );
      openOf(a);
      writableOf(a);
      opfs('struncate', a.token, size);
      if (a.cursor > size) a.cursor = size;
      return undefined;
    }
    getSize(): number {
      const a = accessOf(this, 'getSize');
      openOf(a);
      return Number(opfs('ssize', a.token));
    }
    flush(): undefined {
      const a = accessOf(this, 'flush');
      openOf(a);
      writableOf(a);
      return undefined;
    }
    close(): undefined {
      const a = accessOf(this, 'close');
      if (a.closed) return undefined;
      a.closed = true;
      opfs('sclose', a.token);
      return undefined;
    }
  }
  const makeAccessHandle = (token: string, mode: string): Any => {
    const handle = new FileSystemSyncAccessHandle(TOKEN);
    ACCESS.set(handle, { token, mode, cursor: 0, closed: false });
    return handle;
  };

  // --- StorageManager ---------------------------------------------------------------

  /** Whether the origin is opaque, which has no storage at all. */
  const opaque = (): boolean => opfs('opaque') === true;
  const QUOTA = 10 * 1024 ** 3;
  /** What this storage key keeps, its origin's own key (`first`), or the
   *  storage bucket `first` marks. */
  const estimated = (
    first: boolean | string,
    quota: number = QUOTA,
  ): Promise<Any> => {
    const root = typeof first === 'string' ? FIRST + first : FIRST;
    const fileSystem =
      Number(opfs('usage', first ? pathText([root]) : undefined)) || 0;
    const indexedDB = D.idbUsage(first);
    return D.cacheUsage(first).then((kept) => {
      const caches = kept.caches || 0;
      const workers = kept.serviceWorkerRegistrations || 0;
      const usageDetails: Any = {};
      if (fileSystem) usageDetails.fileSystem = fileSystem;
      if (indexedDB) usageDetails.indexedDB = indexedDB;
      if (caches) usageDetails.caches = caches;
      if (workers) usageDetails.serviceWorkerRegistrations = workers;
      return {
        quota,
        usage: fileSystem + indexedDB + caches + workers,
        usageDetails,
      };
    });
  };
  class StorageManager {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw illegal();
    }
    persisted(): Promise<boolean> {
      return settle(() => {
        checkManager(this, 'persisted');
        return false;
      });
    }
    persist(): Promise<boolean> {
      return settle(() => {
        checkManager(this, 'persist');
        return false;
      });
    }
    estimate(): Promise<Any> {
      return settle(() => {
        checkManager(this, 'estimate');
        return estimated(false);
      });
    }
    getDirectory(): Promise<Any> {
      return settle(() => {
        if (!MANAGERS.has(this)) {
          throw failedToExecute(
            'getDirectory',
            'StorageManager',
            'Illegal invocation',
          );
        }
        if (opaque()) {
          throw dom('SecurityError', 'Storage directory access is denied.');
        }
        return handleOf('directory', []);
      });
    }
  }
  const MANAGERS = new WeakSet<object>();
  const checkManager = (self: Any, method: string): void => {
    if (!MANAGERS.has(self)) {
      throw failedToExecute(method, 'StorageManager', 'Illegal invocation');
    }
    // an opaque origin has no storage key, and every method rejects
    // (Storage, 6: "obtain a storage key" fails)
    if (opaque()) {
      throw typeError(
        `Failed to execute '${method}' on 'StorageManager': Access is denied.`,
      );
    }
  };
  let manager: Any = null;

  // --- storage buckets (Storage Buckets API) -----------------------------------------

  /** A bucket's number at the host, which its stores are marked by. */
  const BUCKETS = new WeakMap<object, { name: string; id: string; on: Any }>();
  /** Each `storageBuckets`' navigator, and each navigator's. */
  const BUCKET_MANAGERS = new WeakMap<object, object>();
  const NAV_BUCKETS = new WeakMap<object, Any>();
  const bucketOf = (self: Any): { name: string; id: string; on: Any } => {
    const bucket = BUCKETS.get(self);
    if (!bucket) throw typeError('Illegal invocation');
    return bucket;
  };
  /** What a bucket is now; throws where it was deleted. */
  const bucketNow = (self: Any): Any =>
    JSONparse(opfs('bucket', 'info', bucketOf(self).id));
  const time = (value: Any): number => {
    const ms = Number(value);
    if (ms - ms !== 0) throw typeError('The expiration is not finite.');
    return ms;
  };
  const shelf = (self: Any, name?: Any): string => {
    const nav = BUCKET_MANAGERS.get(self);
    if (!nav) throw typeError('Illegal invocation');
    const on = D.docOf(nav);
    if (on && !D.active(on)) throw typeError('The document is not active.');
    if (opaque()) throw dom('SecurityError', 'Access to storage is denied.');
    const text = `${name}`;
    if (name !== undefined && !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(text)) {
      throw typeError(`The bucket name '${text}' is not a valid name.`);
    }
    return text;
  };
  class StorageBucketManager {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw illegal();
    }
    open(name: Any, options: Any = {}): Promise<Any> {
      return settle(() => {
        if (!arguments.length) {
          throw argumentsRequired('open', 'StorageBucketManager', 1, 0);
        }
        const named = shelf(this, `${name}`);
        const asked: Any = {};
        const given = options ?? {};
        const { durability, expires, quota } = given;
        if (durability !== undefined) {
          const how = `${durability}`;
          if (how !== 'strict' && how !== 'relaxed') {
            throw typeError(`'${how}' is not a valid StorageBucketDurability.`);
          }
          asked.strict = how === 'strict';
        }
        if (expires !== undefined) {
          asked.expires = time(expires);
          if (asked.expires < Date.now()) {
            throw typeError('The expiration is in the past.');
          }
        }
        if (quota !== undefined) {
          asked.quota = Math.trunc(Number(quota));
          if (!(asked.quota > 0 && asked.quota <= Number.MAX_SAFE_INTEGER)) {
            throw typeError('The quota is out of range.');
          }
        }
        const id = opfs('bucket', 'open', named, JSONstringify(asked));
        const bucket = new StorageBucket(TOKEN);
        const gone = (): Any => {
          try {
            bucketNow(bucket);
            return null;
          } catch (error) {
            return error;
          }
        };
        const on = D.bucketStores(`b${id}`, gone);
        BUCKETS.set(bucket, { name: named, id: `${id}`, on });
        return bucket;
      });
    }
    keys(): Promise<Any> {
      return settle(() => {
        shelf(this);
        return JSONparse(opfs('bucket', 'keys'));
      });
    }
    delete(name: Any): Promise<void> {
      return settle(() => {
        if (!arguments.length) {
          throw argumentsRequired('delete', 'StorageBucketManager', 1, 0);
        }
        opfs('bucket', 'delete', shelf(this, `${name}`));
      });
    }
  }
  class StorageBucket {
    constructor(token: Any = undefined) {
      if (token !== TOKEN) throw illegal();
    }
    get name(): string {
      return bucketOf(this).name;
    }
    get indexedDB(): Any {
      return bucketOf(this).on.indexedDB;
    }
    get caches(): Any {
      return bucketOf(this).on.caches;
    }
    get locks(): Any {
      return bucketOf(this).on.locks;
    }
    // no origin's storage is kept from eviction here, as `persist()` of the
    // default bucket says
    persist(): Promise<boolean> {
      return settle(() => !bucketNow(this));
    }
    persisted(): Promise<boolean> {
      return settle(() => !bucketNow(this));
    }
    estimate(): Promise<Any> {
      return settle(() => {
        const { quota } = bucketNow(this);
        return estimated(
          `b${bucketOf(this).id}`,
          quota === null ? QUOTA : Math.min(quota, QUOTA),
        );
      });
    }
    durability(): Promise<string> {
      return settle(() => (bucketNow(this).strict ? 'strict' : 'relaxed'));
    }
    setExpires(expires: Any): Promise<void> {
      return settle(() => {
        if (!arguments.length) {
          throw argumentsRequired('setExpires', 'StorageBucket', 1, 0);
        }
        opfs('bucket', 'expire', bucketOf(this).id, time(expires));
      });
    }
    expires(): Promise<number | null> {
      return settle(() => bucketNow(this).expires);
    }
    getDirectory(): Promise<Any> {
      return settle(() => {
        const root = [`${FIRST}b${bucketOf(this).id}`];
        // rejects where the bucket was deleted
        opfs('usage', pathText(root));
        return handleOf('directory', root);
      });
    }
  }

  // Web IDL's shape: an attribute an accessor, every member enumerable, and
  // the interfaces' names and lengths as their bindings have them
  const webIdl = (Kind: Any): void => {
    const proto = Kind.prototype;
    for (const key of Object.getOwnPropertyNames(proto)) {
      if (key === 'constructor' || key.startsWith('_')) continue;
      const d = Object.getOwnPropertyDescriptor(proto, key)!;
      defineProperty(proto, key, { ...d, enumerable: true });
    }
    defineProperty(proto, Symbol.toStringTag, {
      value: Kind.name,
      configurable: true,
    });
    defineProperty(Kind, 'length', { value: 0 });
  };
  const lengths: [Any, string, number][] = [
    [FileSystemHandle, 'isSameEntry', 1],
    [FileSystemHandle, 'move', 1],
    [FileSystemDirectoryHandle, 'getFileHandle', 1],
    [FileSystemDirectoryHandle, 'getDirectoryHandle', 1],
    [FileSystemDirectoryHandle, 'removeEntry', 1],
    [FileSystemDirectoryHandle, 'resolve', 1],
    [FileSystemObserver, 'observe', 1],
    [FileSystemObserver, 'unobserve', 1],
    [FileSystemWritableFileStream, 'write', 1],
    [FileSystemWritableFileStream, 'seek', 1],
    [FileSystemWritableFileStream, 'truncate', 1],
    [FileSystemSyncAccessHandle, 'read', 1],
    [FileSystemSyncAccessHandle, 'write', 1],
    [FileSystemSyncAccessHandle, 'truncate', 1],
    [StorageBucketManager, 'open', 1],
    [StorageBucketManager, 'delete', 1],
    [StorageBucket, 'setExpires', 1],
  ];
  for (const [Kind, key, length] of lengths) {
    defineProperty(Kind.prototype[key], 'length', { value: length });
  }
  for (const Kind of [
    FileSystemHandle,
    FileSystemFileHandle,
    FileSystemDirectoryHandle,
    FileSystemWritableFileStream,
    FileSystemSyncAccessHandle,
    FileSystemObserver,
    StorageManager,
    StorageBucketManager,
    StorageBucket,
  ]) {
    webIdl(Kind);
  }
  defineProperty(FileSystemObserver, 'length', { value: 1 });

  return {
    interfaces: {
      StorageManager,
      StorageBucketManager,
      StorageBucket,
      FileSystemHandle,
      FileSystemFileHandle,
      FileSystemDirectoryHandle,
      FileSystemWritableFileStream,
      FileSystemObserver,
    },
    buckets(nav: object) {
      let made = NAV_BUCKETS.get(nav);
      if (!made) {
        NAV_BUCKETS.set(nav, (made = new StorageBucketManager(TOKEN)));
        BUCKET_MANAGERS.set(made, nav);
      }
      return made;
    },
    changed,
    storage() {
      if (!manager) {
        manager = new StorageManager(TOKEN);
        MANAGERS.add(manager);
      }
      return manager;
    },
    /** A storage access handle's `getDirectory()` and `estimate()`: its
     *  origin's own. */
    firstDirectory: () => settle(() => handleOf('directory', [FIRST])),
    firstEstimate: () => settle(() => estimated(true)),
    dedicatedWorker() {
      defineProperty(FileSystemFileHandle.prototype, 'createSyncAccessHandle', {
        value: createSyncAccessHandle,
        writable: true,
        enumerable: true,
        configurable: true,
      });
      return { FileSystemSyncAccessHandle };
    },
    worker() {
      delete (StorageManager.prototype as Any).persist;
      delete (StorageBucket.prototype as Any).persist;
    },
    handles: {
      picked: ({ r, k, n }) =>
        handleOf(k === 'file' ? 'file' : 'directory', [], {
          kind: 'directory',
          path: [],
          root: r,
          name: n,
        }),
      place: (value) => {
        const slot = SLOTS.get(value as object);
        return slot ? placeOf(slot) : null;
      },
      is: (value) => SLOTS.has(value as object) || foreignData(value) !== null,
      // a handle names its origin's file system, and no other origin's
      // realm can make one of it (File System, 2.2: a handle's storage key)
      data: (value) => {
        const d = slotData(value as object) ?? foreignData(value)!;
        // the host knows what was picked by this document's number for it
        if (d.k === 'picked') {
          throw dom(
            'DataCloneError',
            'A handle to what the user picked cannot be cloned.',
          );
        }
        return { ...d, o: String(opfs('origin', pathText(d.p))) };
      },
      from: (data) => {
        const here = String(opfs('origin', pathText(data.p.map(String))));
        if (here === 'null' || data.o !== here) {
          throw dom(
            'DataCloneError',
            'A FileSystemHandle cannot be received outside its origin.',
          );
        }
        return handleOf(
          data.k === 'file' ? 'file' : 'directory',
          data.p.map(String),
        );
      },
    },
  };
}
