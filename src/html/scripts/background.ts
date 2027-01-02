// What a service worker's registration does with no page in front of it: Web
// Background Synchronization (`registration.sync`), Periodic Background
// Synchronization (`periodicSync`) and Background Fetch (`backgroundFetch`).
//
// **This function is source text**, as `installDom` is (`dom.ts`).
//
// A one-off sync is the registry's: it is asked for while the application
// runs and has a network, so its `sync` event is told at once, and again
// later where what it waited on failed (`sw-registry.ts`). The other two end
// in the refusal a browser gives a site its user has not installed: a
// periodic sync and a background fetch are both `NotAllowedError`, once what
// was asked for is found to be well formed, and there is none to list.
//
// And Content Index (`index`), what of a site a reader has with no network:
// the registry keeps each description with its registration, for the page to
// list, and an application shows it nowhere, so no `contentdelete` is told.

/** What `installServiceWorkers` hands this. */
export interface BackgroundDeps {
  /** The key an interface no script constructs is made with. */
  KEY: unknown;
  EventTarget: unknown;
  ExtendableEvent: unknown;
  DOMException: unknown;
  Request: unknown;
  URL: unknown;
  /** What a relative URL of the page's is resolved against. */
  base(): string;
  ask(request: Record<string, unknown>): unknown;
  handlerProperty(proto: unknown, type: string): void;
  idlAttributes(target: unknown): void;
  idlOperations(
    target: unknown,
    required?: Record<string, number>,
    promised?: readonly string[],
  ): void;
}

/** What `installServiceWorkers` has of this. */
export interface BackgroundInternals {
  /** The interfaces a window and every worker have. */
  interfaces: Record<string, unknown>;
  /** Those of a service worker alone: its events. */
  events: Record<string, unknown>;
  /** The types of those events, each an `on…` of the worker's global. */
  types: readonly string[];
  /** A registration's attributes for these, put on its interface. */
  attach(Registration: unknown): void;
  /** The `sync` event the registry tells a worker. */
  sync(tag: string, lastChance: boolean): unknown;
}

export function installBackgroundApis(
  deps: BackgroundDeps,
): BackgroundInternals {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const KEY: Any = D.KEY;
  const DOMException: Any = D.DOMException;
  const ExtendableEvent: Any = D.ExtendableEvent;
  const EventTarget: Any = D.EventTarget;
  const P: Any = Promise;
  const refused = (what: string, why: string, name: string): Any =>
    P.reject(new DOMException(`Failed to execute ${what}: ${why}`, name));
  /** Each manager's registration, which a page has no field to read. */
  const owners = new WeakMap<object, Any>();
  const own = (it: Any, args: Any[]): void => {
    if (args[0] !== KEY) throw new TypeError('Illegal constructor');
    owners.set(it, args[1]);
  };

  // arguments as a rest, so that each interface's length is 0 (Web IDL)
  class SyncManager {
    constructor(...args: Any[]) {
      own(this, args);
    }
    register(tag: Any): Any {
      const registration = owners.get(this);
      return D.ask({
        op: 'sync',
        registration: registration._id,
        what: 'register',
        tag: `${tag}`,
      }).then(() => undefined);
    }
    getTags(): Any {
      return D.ask({
        op: 'sync',
        registration: owners.get(this)._id,
        what: 'tags',
        tag: '',
      }).then((answer: Any) => answer.tags);
    }
  }
  D.idlOperations(SyncManager, { register: 1 }, ['register', 'getTags']);

  class PeriodicSyncManager {
    constructor(...args: Any[]) {
      own(this, args);
    }
    register(...args: Any[]): Any {
      const what = "'register' on 'PeriodicSyncManager'";
      void `${args[0]}`;
      const options = args[1];
      if (
        options !== undefined &&
        options !== null &&
        typeof options !== 'object' &&
        typeof options !== 'function'
      ) {
        throw new TypeError(
          `Failed to execute ${what}: The provided value is not of type 'BackgroundSyncOptions'.`,
        );
      }
      const interval = options?.minInterval;
      // an `[EnforceRange] unsigned long long`
      const n = interval === undefined ? 0 : Math.trunc(Number(interval));
      if (!(n >= 0 && n <= Number.MAX_SAFE_INTEGER)) {
        throw new TypeError(
          `Failed to execute ${what}: Value is outside the 'unsigned long long' value range.`,
        );
      }
      if (!owners.get(this)._active) {
        return refused(
          what,
          'Registration failed - no active Service Worker',
          'InvalidStateError',
        );
      }
      return refused(what, 'Permission denied.', 'NotAllowedError');
    }
    getTags(): Any {
      return P.resolve([]);
    }
    unregister(tag: Any): Any {
      void `${tag}`;
      return P.resolve();
    }
  }
  D.idlOperations(PeriodicSyncManager, { register: 1, unregister: 1 }, [
    'register',
    'getTags',
    'unregister',
  ]);

  const CATEGORIES = ['', 'homepage', 'article', 'video', 'audio'];
  /** A dictionary's members as Web IDL reads them, in the order given. */
  const read = (given: Any, names: string[], needs: string[], of: Any): Any => {
    if (
      given != null &&
      typeof given !== 'object' &&
      typeof given !== 'function'
    )
      throw new TypeError(`The provided value is not of type '${of}'.`);
    const out: Any = {};
    for (const name of names) {
      const v = given?.[name];
      if (v !== undefined) out[name] = name === 'icons' ? v : `${v}`;
      else if (needs.includes(name)) {
        throw new TypeError(
          `Failed to read the '${name}' property from '${of}': Required member is undefined.`,
        );
      }
    }
    return out;
  };
  /** What `add()` is handed, or a `TypeError`: an entry with a URL of the
   *  registration's scope, and icons a network could bring. */
  const described = (given: Any, scope: string): Any => {
    const needs = ['id', 'title', 'description', 'url'];
    const d = read(
      given,
      ['category', 'description', 'icons', 'id', 'title', 'url'],
      needs,
      'ContentDescription',
    );
    d.category ??= '';
    if (!CATEGORIES.includes(d.category)) {
      throw new TypeError(
        `The provided value '${d.category}' is not a valid enum value of type ContentCategory.`,
      );
    }
    d.icons = [...(d.icons ?? [])].map((icon: Any) =>
      read(icon, ['label', 'sizes', 'src', 'type'], ['src'], 'ImageResource'),
    );
    for (const name of needs) {
      if (!d[name]) throw new TypeError(`The ${name} is empty.`);
    }
    for (const icon of d.icons) {
      if (!/^https?:$/.test(new D.URL(icon.src, D.base()).protocol)) {
        throw new TypeError('An icon URL is not an HTTP one.');
      }
    }
    if (!new D.URL(d.url, D.base()).href.startsWith(scope)) {
      throw new TypeError("The URL is not in the service worker's scope.");
    }
    return d;
  };
  class ContentIndex {
    constructor(...args: Any[]) {
      own(this, args);
    }
    add(description: Any): Any {
      const registration = owners.get(this);
      const entry = described(description, registration._scope);
      if (!registration._active) {
        throw new TypeError(
          'No active registration available on the ServiceWorkerRegistration.',
        );
      }
      return D.ask({
        op: 'contentIndex',
        registration: registration._id,
        what: 'add',
        id: entry.id,
        entry: JSON.stringify(entry),
      }).then(() => undefined);
    }
    delete(id: Any): Any {
      return D.ask({
        op: 'contentIndex',
        registration: owners.get(this)._id,
        what: 'delete',
        id: `${id}`,
      }).then(() => undefined);
    }
    getAll(): Any {
      return D.ask({
        op: 'contentIndex',
        registration: owners.get(this)._id,
        what: 'get',
        id: '',
      }).then((answer: Any) =>
        answer.list.map((entry: string) => JSON.parse(entry)),
      );
    }
  }
  D.idlOperations(ContentIndex, { add: 1, delete: 1 }, [
    'add',
    'delete',
    'getAll',
  ]);

  class BackgroundFetchManager {
    constructor(...args: Any[]) {
      own(this, args);
    }
    fetch(id: Any, requests: Any): Any {
      const what = "'fetch' on 'BackgroundFetchManager'";
      void `${id}`;
      const list =
        requests !== null &&
        typeof requests === 'object' &&
        !(requests instanceof D.Request) &&
        typeof requests[Symbol.iterator] === 'function'
          ? [...requests]
          : [requests];
      if (!list.length) {
        throw new TypeError(
          `Failed to execute ${what}: At least one request must be given.`,
        );
      }
      for (const each of list) {
        if (new D.Request(each).mode === 'no-cors') {
          throw new TypeError(
            `Failed to execute ${what}: Requests must not be in no-cors mode.`,
          );
        }
      }
      if (!owners.get(this)._active) {
        throw new TypeError(
          `Failed to execute ${what}: No active registration available on the ServiceWorkerRegistration.`,
        );
      }
      return refused(
        what,
        'This origin does not have permission to start a fetch.',
        'NotAllowedError',
      );
    }
    get(id: Any): Any {
      if (`${id}` === '') {
        throw new TypeError(
          "Failed to execute 'get' on 'BackgroundFetchManager': The provided id is invalid.",
        );
      }
      return P.resolve(undefined);
    }
    getIds(): Any {
      return P.resolve([]);
    }
  }
  D.idlOperations(BackgroundFetchManager, { fetch: 2, get: 1 }, [
    'fetch',
    'get',
    'getIds',
  ]);

  // no fetch is ever started, so nothing is one of these: its attributes and
  // operations are there to be found, and called on nothing they take
  const nothing = (): never => {
    throw new TypeError('Illegal invocation');
  };
  class BackgroundFetchRegistration extends EventTarget {
    constructor(...args: Any[]) {
      if (args[0] !== KEY) throw new TypeError('Illegal constructor');
      super();
    }
    abort(): Any {
      nothing();
    }
    match(): Any {
      nothing();
    }
    matchAll(): Any {
      nothing();
    }
  }
  class BackgroundFetchRecord {
    constructor(...args: Any[]) {
      if (args[0] !== KEY) throw new TypeError('Illegal constructor');
    }
  }
  const readOnly = (Interface: Any, names: string[]): void => {
    for (const name of names) {
      Object.defineProperty(Interface.prototype, name, {
        get: nothing,
        enumerable: true,
        configurable: true,
      });
    }
    D.idlAttributes(Interface);
  };
  D.handlerProperty(BackgroundFetchRegistration.prototype, 'progress');
  readOnly(BackgroundFetchRegistration, [
    'id',
    'uploadTotal',
    'uploaded',
    'downloadTotal',
    'downloaded',
    'result',
    'failureReason',
    'recordsAvailable',
  ]);
  D.idlOperations(BackgroundFetchRegistration, { match: 1 }, [
    'abort',
    'match',
    'matchAll',
  ]);
  readOnly(BackgroundFetchRecord, ['request', 'responseReady']);
  // an attribute that is a promise is a rejection read off anything else
  const ready = {
    get responseReady(): Any {
      return P.reject(new TypeError('Illegal invocation'));
    },
  };
  Object.defineProperty(
    BackgroundFetchRecord.prototype,
    'responseReady',
    Object.getOwnPropertyDescriptor(ready, 'responseReady')!,
  );

  // --- a service worker's events -------------------------------------------------

  /** An event's init dictionary, whose `member` is required. */
  const required = (
    kind: string,
    count: number,
    init: Any,
    member: string,
  ): Any => {
    if (count < 2) {
      throw new TypeError(
        `Failed to construct '${kind}': 2 arguments required, but only ${count} present.`,
      );
    }
    const value =
      init !== null && typeof init === 'object' ? init[member] : undefined;
    if (value === undefined) {
      throw new TypeError(
        `Failed to construct '${kind}': Failed to read the '${member}' property from '${kind}Init': Required member is undefined.`,
      );
    }
    return value;
  };
  class SyncEvent extends ExtendableEvent {
    _tag: string;
    _last: boolean;
    constructor(type: Any, init: Any) {
      const tag = required('SyncEvent', arguments.length, init, 'tag');
      super(type, init);
      this._tag = `${tag}`;
      this._last = !!init.lastChance;
    }
    get tag(): string {
      return this._tag;
    }
    get lastChance(): boolean {
      return this._last;
    }
  }
  class PeriodicSyncEvent extends ExtendableEvent {
    _tag: string;
    constructor(type: Any, init: Any) {
      const tag = required('PeriodicSyncEvent', arguments.length, init, 'tag');
      super(type, init);
      this._tag = `${tag}`;
    }
    get tag(): string {
      return this._tag;
    }
  }
  class ContentIndexEvent extends ExtendableEvent {
    _entry: string;
    constructor(type: Any, init: Any) {
      const id = required('ContentIndexEvent', arguments.length, init, 'id');
      super(type, init);
      this._entry = `${id}`;
    }
    get id(): string {
      return this._entry;
    }
  }
  const fetchRegistration = (kind: string, count: number, init: Any): Any => {
    const given = required(kind, count, init, 'registration');
    if (!(given instanceof BackgroundFetchRegistration)) {
      throw new TypeError(
        `Failed to construct '${kind}': Failed to read the 'registration' property from 'BackgroundFetchEventInit': Failed to convert value to 'BackgroundFetchRegistration'.`,
      );
    }
    return given;
  };
  class BackgroundFetchEvent extends ExtendableEvent {
    _registration: Any;
    constructor(type: Any, init: Any) {
      const given = fetchRegistration(
        'BackgroundFetchEvent',
        arguments.length,
        init,
      );
      super(type, init);
      this._registration = given;
    }
    get registration(): Any {
      return this._registration;
    }
  }
  class BackgroundFetchUpdateUIEvent extends BackgroundFetchEvent {
    constructor(type: Any, init: Any) {
      super(type, init);
    }
    updateUI(): Any {
      return refused(
        "'updateUI' on 'BackgroundFetchUpdateUIEvent'",
        'The event is not trusted.',
        'InvalidStateError',
      );
    }
  }
  for (const Kind of [
    SyncEvent,
    PeriodicSyncEvent,
    BackgroundFetchEvent,
    ContentIndexEvent,
  ]) {
    D.idlAttributes(Kind);
  }
  D.idlOperations(BackgroundFetchUpdateUIEvent, {}, ['updateUI']);
  const events: Record<string, Any> = {
    SyncEvent,
    PeriodicSyncEvent,
    BackgroundFetchEvent,
    BackgroundFetchUpdateUIEvent,
    ContentIndexEvent,
  };
  for (const name of Object.keys(events)) {
    Object.defineProperty(events[name].prototype, Symbol.toStringTag, {
      value: name,
      configurable: true,
    });
  }

  return {
    interfaces: {
      SyncManager,
      PeriodicSyncManager,
      BackgroundFetchManager,
      BackgroundFetchRegistration,
      BackgroundFetchRecord,
      ContentIndex,
    },
    events,
    types: [
      'sync',
      'periodicsync',
      'backgroundfetchsuccess',
      'backgroundfetchfail',
      'backgroundfetchabort',
      'backgroundfetchclick',
      'contentdelete',
    ],
    attach(Registration: Any): void {
      const made = new WeakMap<object, Record<string, Any>>();
      const attribute = (name: string, Kind: Any): void => {
        const accessor = {
          get [name](): Any {
            let has = made.get(this);
            if (!has) made.set(this, (has = {}));
            return (has[name] ??= new Kind(KEY, this));
          },
        };
        Object.defineProperty(
          Registration.prototype,
          name,
          Object.getOwnPropertyDescriptor(accessor, name)!,
        );
      };
      attribute('sync', SyncManager);
      attribute('periodicSync', PeriodicSyncManager);
      attribute('backgroundFetch', BackgroundFetchManager);
      attribute('index', ContentIndex);
    },
    sync: (tag: string, lastChance: boolean) =>
      new SyncEvent('sync', { tag, lastChance }),
  };
}
