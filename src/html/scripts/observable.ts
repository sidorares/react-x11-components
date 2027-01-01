// The Observable API (WICG, `observable`): `Observable`, `Subscriber` and
// what `EventTarget.when()` answers.
//
// **This function is source text**, as `installDom` is (`dom.ts`), and runs
// only once a page touches one of the three: none of it is asked of the host.
//
// An observable is a function that is run as it is first subscribed to, with
// the subscriber it tells values to. While that subscriber is active, every
// other subscription joins it, and it is closed as the last of them leaves. So
// an observable keeps its subscriber weakly, and a subscriber its observers:
// what the specification calls internal observers, which a page's callbacks
// and the operators here both are.

export interface ObservableDeps {
  /** The realm's own, whatever a page has put in its place since. */
  Promise: unknown;
  /** The document of the window whose `Observable` is being constructed or
   *  subscribed to. */
  owner(): unknown;
  /** Whether a document is fully active. */
  runs(doc: unknown): boolean;
  isSignal(value: unknown): boolean;
  /** A new signal of the realm's, and one that follows others. */
  signal(): unknown;
  following(signals: unknown[]): unknown;
  abort(signal: unknown, reason: unknown): void;
  /** What a callback threw, reported in the realm the callback is of. */
  reportFor(callback: unknown, error: unknown): void;
  /** An error nobody observes, reported at a document's window. */
  report(error: unknown, doc: unknown): void;
  /** `EventTarget.addEventListener`, as it was before any page code ran. */
  listen(target: unknown, type: unknown, callback: unknown, how: unknown): void;
  /** An interface's members as Web IDL has them. */
  attributes(Interface: unknown): void;
  operations(
    Interface: unknown,
    required: Record<string, number>,
    promised: readonly string[],
  ): void;
}

export interface ObservableInternals {
  classes: Record<string, unknown>;
  /** `EventTarget.when()`: an observable of a target's events, of a
   *  document, and of a window's own `Observable` where that is another. */
  when(
    target: unknown,
    type: unknown,
    options: unknown,
    doc: unknown,
    proto?: () => unknown,
  ): unknown;
}

export function installObservable(deps: ObservableDeps): ObservableInternals {
  'use strict';
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const D: Any = deps;
  const Promise: Any = D.Promise;
  const then = Promise.prototype.then;
  const apply = Reflect.apply as Any;

  /** An internal observer: no step of one throws. */
  interface Observer {
    next(value: Any): void;
    error(error: Any): void;
    complete(): void;
  }
  interface Subscription {
    active: boolean;
    signal: Any;
    teardowns: Any[];
    observers: Observer[];
    doc: Any;
  }
  interface Source {
    /** A page's callback, or steps of this file's. */
    callback: Any;
    native: boolean;
    subscriber: WeakRef<object> | null;
    doc: Any;
  }
  const SUBSCRIPTIONS = new WeakMap<object, Subscription>();
  const SOURCES = new WeakMap<object, Source>();
  const MADE = Symbol('made');

  // --- a page's arguments (Web IDL 3.2) ---------------------------------------

  const isObject = (value: Any): boolean =>
    (typeof value === 'object' && value !== null) ||
    typeof value === 'function';
  const callable = (value: Any, what: string): Any => {
    if (typeof value === 'function') return value;
    throw new TypeError(`${what} is not a function.`);
  };
  const dictionary = (value: Any, what: string): Any => {
    if (value === undefined || value === null || isObject(value)) return value;
    throw new TypeError(`The provided value is not of type '${what}'.`);
  };
  /** A dictionary's callbacks, read in the order of their names. */
  const callbacks = (value: Any, type: string, names: string[]): Any => {
    const from = dictionary(value, type);
    const out: Record<string, Any> = {};
    for (const name of names) {
      const given = from?.[name];
      if (given !== undefined) {
        out[name] = callable(given, `Member '${name}' of ${type}`);
      }
    }
    return out;
  };
  /** `SubscribeOptions`' signal, or null. */
  const signalOf = (options: Any): Any => {
    const signal = dictionary(options, 'SubscribeOptions')?.signal;
    if (signal === undefined) return null;
    if (!D.isSignal(signal)) {
      throw new TypeError(
        "Failed to read the 'signal' property from 'SubscribeOptions': Failed to convert value to 'AbortSignal'.",
      );
    }
    return signal;
  };
  /** An `unsigned long long`. */
  const count = (value: Any): number => {
    const n = Math.trunc(+value);
    if (!Number.isFinite(n)) return 0;
    const size = 2 ** 64;
    return n < 0 ? (n % size) + size : n % size;
  };

  // --- a subscription ---------------------------------------------------------

  const close = (s: Subscription, reason?: Any): void => {
    if (!s.active) return;
    s.active = false;
    D.abort(s.signal, reason);
    for (let i = s.teardowns.length - 1; i >= 0; i -= 1) {
      // each may be what has the document go
      if (!D.runs(s.doc)) return;
      tell(s.teardowns[i]);
    }
  };
  /** A page's callback run, with what it throws reported. */
  const tell = (callback: Any, ...args: Any[]): void => {
    try {
      apply(callback, undefined, args);
    } catch (error) {
      D.reportFor(callback, error);
    }
  };
  const next = (s: Subscription, value: Any): void => {
    if (!s.active || !D.runs(s.doc)) return;
    for (const observer of s.observers.slice()) observer.next(value);
  };
  const fail = (s: Subscription, error: Any): void => {
    if (!s.active) {
      D.report(error, s.doc);
      return;
    }
    if (!D.runs(s.doc)) return;
    close(s, error);
    for (const observer of s.observers.slice()) observer.error(error);
  };
  const complete = (s: Subscription): void => {
    if (!s.active || !D.runs(s.doc)) return;
    close(s);
    for (const observer of s.observers.slice()) observer.complete();
  };
  const addTeardown = (s: Subscription, teardown: Any): void => {
    if (!D.runs(s.doc)) return;
    if (s.active) s.teardowns.push(teardown);
    else tell(teardown);
  };
  /** An algorithm run as a signal aborts, and what takes it back. */
  const onAbort = (signal: Any, algorithm: () => void): (() => void) => {
    signal._algorithms.push(algorithm);
    return () => {
      const at = signal._algorithms.indexOf(algorithm);
      if (at >= 0) signal._algorithms.splice(at, 1);
    };
  };

  const subscribed = (of: Any): Subscription => {
    const s = SUBSCRIPTIONS.get(of);
    if (!s) throw new TypeError('Illegal invocation');
    return s;
  };
  class Subscriber {
    constructor(made?: Any) {
      if (made !== MADE) throw new TypeError('Illegal constructor');
    }
    next(value: Any): void {
      next(subscribed(this), value);
    }
    error(error: Any): void {
      fail(subscribed(this), error);
    }
    complete(): void {
      complete(subscribed(this));
    }
    addTeardown(teardown: Any): void {
      addTeardown(
        subscribed(this),
        callable(
          teardown,
          "Failed to execute 'addTeardown' on 'Subscriber': parameter 1",
        ),
      );
    }
    get active(): boolean {
      return subscribed(this).active;
    }
    get signal(): Any {
      return subscribed(this).signal;
    }
  }

  /** "Subscribe to an Observable". */
  const subscribe = (source: Any, observer: Observer, signal: Any): void => {
    const from = SOURCES.get(source)!;
    if (!D.runs(from.doc)) return;
    const joined = (s: Subscription): boolean => {
      s.observers.push(observer);
      if (!signal) return true;
      if (signal.aborted) return false;
      onAbort(signal, () => {
        if (!s.active) return;
        s.observers.splice(s.observers.indexOf(observer), 1);
        if (!s.observers.length) close(s, signal.reason);
      });
      return true;
    };
    const held = from.subscriber?.deref();
    const running = held && SUBSCRIPTIONS.get(held)!;
    if (running?.active) {
      if (!joined(running)) running.observers.pop();
      return;
    }
    const subscriber = new (Subscriber as Any)(MADE);
    const s: Subscription = {
      active: true,
      signal: D.signal(),
      teardowns: [],
      observers: [],
      doc: from.doc,
    };
    SUBSCRIPTIONS.set(subscriber, s);
    from.subscriber = new WeakRef(subscriber);
    if (!joined(s)) close(s, signal.reason);
    if (from.native) {
      // a native source is handed the subscription, and the subscriber to
      // keep for as long as it may tell it anything
      from.callback(s, subscriber);
      return;
    }
    try {
      apply(from.callback, undefined, [subscriber]);
    } catch (error) {
      fail(s, error);
    }
  };

  const sourceOf = (of: Any): Source => {
    const source = SOURCES.get(of);
    if (!source) throw new TypeError('Illegal invocation');
    return source;
  };
  /** An observable whose subscribe callback is steps of this file's. */
  const made = (
    callback: (s: Subscription, subscriber: object) => void,
    doc: Any = D.owner(),
    proto: Any = Observable.prototype,
  ): Any => {
    const observable = Object.create(proto);
    SOURCES.set(observable, { callback, native: true, subscriber: null, doc });
    return observable;
  };
  /** An operator's: what observes the source passes on to its subscriber all
   *  it does not take up itself. The source's events keep that subscriber. */
  const operator = (
    source: Any,
    observe: (s: Subscription) => Partial<Observer> | null,
  ): Any =>
    made((s, subscriber) => {
      const own = observe(s);
      if (own) subscribe(source, passing(s, own, subscriber), s.signal);
    }, sourceOf(source).doc);
  const passing = (
    s: Subscription,
    own: Partial<Observer>,
    subscriber: object,
  ): Observer & { subscriber: object } => ({
    next: (value) => next(s, value),
    error: (error) => fail(s, error),
    complete: () => complete(s),
    ...own,
    subscriber,
  });
  /** What a page's callback answers, or the subscription failed with what it
   *  threw and FAILED. */
  const FAILED = Symbol('failed');
  const attempt = (s: Subscription, run: () => Any): Any => {
    try {
      return run();
    } catch (error) {
      fail(s, error);
      return FAILED;
    }
  };

  // --- `from()` ------------------------------------------------------------------

  const methodOf = (value: Any, key: symbol): Any => {
    const method = value[key];
    if (method === undefined || method === null) return undefined;
    return callable(method, `The value's ${String(key.description)}`);
  };
  /** An iterator record (ECMA-262, 7.4), done once it has said so or has
   *  thrown. */
  interface Iteration {
    iterator: Any;
    next: Any;
    done: boolean;
  }
  const iterate = (value: Any, method: Any): Iteration => {
    const iterator = apply(method, value, []);
    if (!isObject(iterator)) {
      throw new TypeError('Result of the iterator method is not an object');
    }
    return { iterator, next: undefined, done: false };
  };
  const resultOf = (result: Any, of = 'next()'): Any => {
    if (isObject(result)) return result;
    throw new TypeError(`What the iterator's ${of} answered is not an Object`);
  };
  /** An iteration's `return()`, called where it is not over: what it
   *  answered, or an object where it has none. */
  const ended = (at: Iteration, ...args: Any[]): Any => {
    if (at.done) return {};
    at.done = true;
    const method = at.iterator.return;
    if (method === undefined || method === null) return {};
    return apply(
      callable(method, "The iterator's return()"),
      at.iterator,
      args,
    );
  };
  const react = (promise: Any, fulfilled: Any, rejected: Any): void => {
    apply(then, promise, [fulfilled, rejected]);
  };

  const fromAsyncIterable = (value: Any): Any =>
    made((s, subscriber) => {
      if (s.signal.aborted) return;
      let at: Iteration;
      let sync = false;
      try {
        let method = methodOf(value, Symbol.asyncIterator);
        if (!method) {
          // `GetIterator(value, async)` of what has it no more
          sync = true;
          method = callable(
            methodOf(value, Symbol.iterator),
            "The value's iterator method",
          );
        }
        at = iterate(value, method);
      } catch (error) {
        fail(s, error);
        return;
      }
      if (s.signal.aborted) return;
      onAbort(s.signal, () => {
        // what goes wrong is a rejection nobody here handles, which the
        // page's `unhandledrejection` hears
        let last: Any;
        try {
          last = Promise.resolve(ended(at, s.signal.reason));
        } catch (error) {
          last = Promise.reject(error);
        }
        apply(then, last, [(result: Any) => void resultOf(result, 'return()')]);
      });
      // what reading it throws is the first step's, a microtask later
      let broken: { error: Any } | null = null;
      try {
        at.next = at.iterator.next;
      } catch (error) {
        broken = { error };
      }
      const step = (): void => {
        // the subscriber is kept for as long as this waits
        void subscriber;
        if (s.signal.aborted) return;
        let promise: Any;
        try {
          if (broken) throw broken.error;
          const result = apply(at.next, at.iterator, []);
          promise = Promise.resolve(
            sync
              ? { value: resultOf(result).value, done: result.done }
              : result,
          );
        } catch (error) {
          at.done = true;
          promise = Promise.reject(error);
        }
        react(
          promise,
          (result: Any) => {
            let item: Any;
            try {
              if (resultOf(result).done) {
                at.done = true;
                complete(s);
                return;
              }
              item = result.value;
            } catch (error) {
              at.done = true;
              fail(s, error);
              return;
            }
            next(s, item);
            step();
          },
          (error: Any) => {
            at.done = true;
            fail(s, error);
          },
        );
      };
      step();
    });
  const fromIterable = (value: Any): Any =>
    made((s) => {
      if (s.signal.aborted) return;
      let at: Iteration;
      try {
        at = iterate(
          value,
          callable(methodOf(value, Symbol.iterator), 'The iterator method'),
        );
        at.next = at.iterator.next;
      } catch (error) {
        fail(s, error);
        return;
      }
      if (s.signal.aborted) return;
      onAbort(s.signal, () => {
        try {
          resultOf(ended(at), 'return()');
        } catch (error) {
          fail(s, error);
        }
      });
      while (!s.signal.aborted) {
        let item: Any;
        try {
          const result = resultOf(apply(at.next, at.iterator, []));
          if (result.done) {
            at.done = true;
            complete(s);
            return;
          }
          item = result.value;
        } catch (error) {
          at.done = true;
          fail(s, error);
          return;
        }
        next(s, item);
      }
    });
  const isPromise = (value: Any): boolean => {
    try {
      return (
        value instanceof Promise ||
        Object.prototype.toString.call(value) === '[object Promise]'
      );
    } catch {
      return false;
    }
  };
  /** "Convert to an Observable". */
  const convert = (value: Any): Any => {
    if (!isObject(value)) {
      throw new TypeError(
        "Failed to execute 'from' on 'Observable': Cannot convert value to an Observable. Input value must be an object.",
      );
    }
    if (SOURCES.has(value)) return value;
    if (methodOf(value, Symbol.asyncIterator)) return fromAsyncIterable(value);
    if (methodOf(value, Symbol.iterator)) return fromIterable(value);
    if (isPromise(value)) {
      return made((s, subscriber) =>
        react(
          value,
          (result: Any) => {
            void subscriber;
            next(s, result);
            complete(s);
          },
          (error: Any) => fail(s, error),
        ),
      );
    }
    throw new TypeError(
      "Failed to execute 'from' on 'Observable': Cannot convert value to an Observable. Input value must be an Observable, async iterable, iterable, or Promise.",
    );
  };

  // --- the operators that return a promise -------------------------------------

  interface Outcome {
    resolve(value?: Any): void;
    reject(error: Any): void;
    /** Its subscription ended, as it has its answer. */
    stop(reason?: Any): void;
  }
  /** A promise of what an observer comes to, rejected as the page's signal
   *  aborts. */
  const promised = (
    source: Any,
    options: Any,
    observe: (out: Outcome) => Partial<Observer>,
    /** Whether it may have its answer before the source is done, and so
     *  a signal of its own beside the page's, which the page's tells only
     *  after its own listeners. */
    stops = true,
  ): Any => {
    sourceOf(source);
    const given = signalOf(options);
    const own = stops ? D.signal() : null;
    const signal = stops ? D.following(given ? [own, given] : [own]) : given;
    return new Promise((resolve: Any, reject: Any) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      if (signal) onAbort(signal, () => reject(signal.reason));
      subscribe(
        source,
        {
          next: () => {},
          error: reject,
          complete: () => resolve(undefined),
          ...observe({
            resolve,
            reject,
            stop: (reason) => D.abort(own, reason),
          }),
        },
        signal,
      );
    });
  };
  /** Each value told to a page's callback with its place, until it throws,
   *  which the promise is rejected with. */
  const visiting = (
    out: Outcome,
    callback: Any,
    answered: (answer: Any, value: Any) => void,
  ): ((value: Any) => void) => {
    let index = 0;
    return (value) => {
      let answer: Any;
      try {
        answer = apply(callback, undefined, [value, index]);
      } catch (error) {
        out.reject(error);
        out.stop(error);
        return;
      }
      index += 1;
      answered(answer, value);
    };
  };

  class Observable {
    constructor(callback: Any) {
      if (!arguments.length) {
        throw new TypeError(
          "Failed to construct 'Observable': 1 argument required, but only 0 present.",
        );
      }
      SOURCES.set(this, {
        callback: callable(
          callback,
          "Failed to construct 'Observable': parameter 1",
        ),
        native: false,
        subscriber: null,
        doc: D.owner(),
      });
    }
    subscribe(observer: Any = {}, options: Any = {}): void {
      const own =
        typeof observer === 'function'
          ? { next: observer }
          : callbacks(observer, 'SubscriptionObserver', [
              'complete',
              'error',
              'next',
            ]);
      const signal = signalOf(options);
      const { doc } = sourceOf(this);
      subscribe(
        this,
        {
          next: (value) => own.next && tell(own.next, value),
          error: (error) =>
            own.error ? tell(own.error, error) : D.report(error, doc),
          complete: () => own.complete && tell(own.complete),
        },
        signal,
      );
    }
    static from(value: Any): Any {
      if (!arguments.length) {
        throw new TypeError(
          "Failed to execute 'from' on 'Observable': 1 argument required, but only 0 present.",
        );
      }
      return convert(value);
    }

    takeUntil(value: Any): Any {
      const notifier = convert(value);
      return operator(this, (s) => {
        subscribe(
          notifier,
          {
            next: () => complete(s),
            error: () => complete(s),
            complete: () => {},
          },
          s.signal,
        );
        return s.active ? {} : null;
      });
    }
    map(mapper: Any): Any {
      callable(mapper, "Failed to execute 'map' on 'Observable': parameter 1");
      return operator(this, (s) => {
        let index = 0;
        return {
          next: (value) => {
            const mapped = attempt(s, () =>
              apply(mapper, undefined, [value, index]),
            );
            if (mapped === FAILED) return;
            index += 1;
            next(s, mapped);
          },
        };
      });
    }
    filter(predicate: Any): Any {
      callable(
        predicate,
        "Failed to execute 'filter' on 'Observable': parameter 1",
      );
      return operator(this, (s) => {
        let index = 0;
        return {
          next: (value) => {
            const kept = attempt(s, () =>
              apply(predicate, undefined, [value, index]),
            );
            if (kept === FAILED) return;
            index += 1;
            if (kept) next(s, value);
          },
        };
      });
    }
    take(amount: Any): Any {
      const most = count(amount);
      return operator(this, (s) => {
        let left = most;
        if (!left) {
          complete(s);
          return null;
        }
        return {
          next: (value) => {
            left -= 1;
            next(s, value);
            if (!left) complete(s);
          },
        };
      });
    }
    drop(amount: Any): Any {
      const first = count(amount);
      return operator(this, (s) => {
        let left = first;
        return {
          next: (value) => {
            if (left > 0) left -= 1;
            else next(s, value);
          },
        };
      });
    }
    flatMap(mapper: Any): Any {
      callable(
        mapper,
        "Failed to execute 'flatMap' on 'Observable': parameter 1",
      );
      return operator(this, (s) => {
        let index = 0;
        let outerDone = false;
        let busy = false;
        const queue: Any[] = [];
        // one at a time: the next is taken up as the last completes, and in
        // a loop, since one that completes as it is subscribed to would
        // otherwise nest as deep as the queue is long
        let looping = false;
        const run = (): void => {
          if (looping) return;
          looping = true;
          while (!busy && queue.length && s.active) {
            busy = true;
            const value = queue.shift();
            const inner = attempt(s, () =>
              convert(apply(mapper, undefined, [value, index])),
            );
            if (inner === FAILED) break;
            index += 1;
            subscribe(
              inner,
              {
                next: (item) => next(s, item),
                error: (error) => fail(s, error),
                complete: () => {
                  busy = false;
                  if (queue.length) run();
                  else if (outerDone) complete(s);
                },
              },
              s.signal,
            );
          }
          looping = false;
        };
        return {
          next: (value) => {
            queue.push(value);
            run();
          },
          complete: () => {
            outerDone = true;
            if (!busy && !queue.length) complete(s);
          },
        };
      });
    }
    switchMap(mapper: Any): Any {
      callable(
        mapper,
        "Failed to execute 'switchMap' on 'Observable': parameter 1",
      );
      return operator(this, (s) => {
        let index = 0;
        let outerDone = false;
        let active: Any = null;
        return {
          next: (value) => {
            if (active) D.abort(active, undefined);
            const own = D.signal();
            active = own;
            const inner = attempt(s, () =>
              convert(apply(mapper, undefined, [value, index])),
            );
            if (inner === FAILED) return;
            index += 1;
            subscribe(
              inner,
              {
                next: (item) => next(s, item),
                error: (error) => fail(s, error),
                complete: () => {
                  if (outerDone) complete(s);
                  else active = null;
                },
              },
              D.following([own, s.signal]),
            );
          },
          complete: () => {
            outerDone = true;
            if (!active) complete(s);
          },
        };
      });
    }
    inspect(inspector: Any = {}): Any {
      const own =
        typeof inspector === 'function'
          ? { next: inspector }
          : callbacks(inspector, 'ObservableInspector', [
              'abort',
              'complete',
              'error',
              'next',
              'subscribe',
            ]);
      return operator(this, (s) => {
        if (
          own.subscribe &&
          attempt(s, () => apply(own.subscribe, undefined, [])) === FAILED
        ) {
          return null;
        }
        // the consumer's leaving alone is an abort, and not the source's end
        const over = own.abort
          ? onAbort(s.signal, () => tell(own.abort, s.signal.reason))
          : () => {};
        /** A callback of the inspector's run; false where it threw. */
        const seen = (callback: Any, ...args: Any[]): boolean => {
          if (!callback) return true;
          try {
            apply(callback, undefined, args);
            return true;
          } catch (error) {
            over();
            fail(s, error);
            return false;
          }
        };
        return {
          next: (value) => {
            if (seen(own.next, value)) next(s, value);
          },
          error: (error) => {
            over();
            if (seen(own.error, error)) fail(s, error);
          },
          complete: () => {
            over();
            if (seen(own.complete)) complete(s);
          },
        };
      });
    }
    catch(callback: Any): Any {
      callable(
        callback,
        "Failed to execute 'catch' on 'Observable': parameter 1",
      );
      return operator(this, (s) => ({
        error: (error) => {
          const inner = attempt(s, () =>
            convert(apply(callback, undefined, [error])),
          );
          if (inner === FAILED) return;
          subscribe(inner, passing(s, {}, inner), s.signal);
        },
      }));
    }
    finally(callback: Any): Any {
      callable(
        callback,
        "Failed to execute 'finally' on 'Observable': parameter 1",
      );
      return operator(this, (s) => {
        addTeardown(s, callback);
        return {};
      });
    }

    toArray(options: Any = {}): Any {
      return promised(
        this,
        options,
        (out) => {
          const values: Any[] = [];
          return {
            next: (value) => void values.push(value),
            complete: () => out.resolve(values),
          };
        },
        false,
      );
    }
    forEach(callback: Any, options: Any = {}): Any {
      callable(
        callback,
        "Failed to execute 'forEach' on 'Observable': parameter 1",
      );
      return promised(this, options, (out) => ({
        next: visiting(out, callback, () => {}),
      }));
    }
    every(predicate: Any, options: Any = {}): Any {
      callable(
        predicate,
        "Failed to execute 'every' on 'Observable': parameter 1",
      );
      return promised(this, options, (out) => ({
        next: visiting(out, predicate, (passed) => {
          if (passed) return;
          out.resolve(false);
          out.stop();
        }),
        complete: () => out.resolve(true),
      }));
    }
    first(options: Any = {}): Any {
      return promised(this, options, (out) => ({
        next: (value) => {
          out.resolve(value);
          out.stop();
        },
        complete: () => out.reject(new RangeError('No values in Observable')),
      }));
    }
    last(options: Any = {}): Any {
      return promised(
        this,
        options,
        (out) => {
          let any = false;
          let last: Any;
          return {
            next: (value) => {
              any = true;
              last = value;
            },
            complete: () =>
              any
                ? out.resolve(last)
                : out.reject(new RangeError('No values in Observable')),
          };
        },
        false,
      );
    }
    find(predicate: Any, options: Any = {}): Any {
      callable(
        predicate,
        "Failed to execute 'find' on 'Observable': parameter 1",
      );
      return promised(this, options, (out) => ({
        next: visiting(out, predicate, (passed, value) => {
          if (!passed) return;
          out.resolve(value);
          out.stop();
        }),
      }));
    }
    some(predicate: Any, options: Any = {}): Any {
      callable(
        predicate,
        "Failed to execute 'some' on 'Observable': parameter 1",
      );
      return promised(this, options, (out) => ({
        next: visiting(out, predicate, (passed) => {
          if (!passed) return;
          out.resolve(true);
          out.stop();
        }),
        complete: () => out.resolve(false),
      }));
    }
    reduce(reducer: Any, ...rest: Any[]): Any {
      callable(
        reducer,
        "Failed to execute 'reduce' on 'Observable': parameter 1",
      );
      let started = rest.length > 0;
      let total = rest[0];
      return promised(this, rest[1], (out) => {
        let index = 0;
        return {
          next: (value) => {
            if (!started) {
              started = true;
              total = value;
              index += 1;
              return;
            }
            try {
              total = apply(reducer, undefined, [total, value, index]);
            } catch (error) {
              out.reject(error);
              out.stop(error);
              return;
            }
            index += 1;
          },
          complete: () =>
            started
              ? out.resolve(total)
              : out.reject(
                  new TypeError(
                    'Reduce of an Observable with no values and no initial value',
                  ),
                ),
        };
      });
    }
  }

  D.attributes(Subscriber);
  D.operations(Subscriber, { next: 1, error: 1, addTeardown: 1 }, []);
  D.operations(
    Observable,
    {
      subscribe: 0,
      takeUntil: 1,
      map: 1,
      filter: 1,
      take: 1,
      drop: 1,
      flatMap: 1,
      switchMap: 1,
      inspect: 0,
      catch: 1,
      finally: 1,
      toArray: 0,
      forEach: 1,
      every: 1,
      first: 0,
      last: 0,
      find: 1,
      some: 1,
      reduce: 1,
    },
    ['toArray', 'forEach', 'every', 'first', 'last', 'find', 'some', 'reduce'],
  );
  Object.defineProperty(Observable, 'from', { enumerable: true });
  for (const Interface of [Observable, Subscriber]) {
    Object.defineProperty(Interface.prototype, Symbol.toStringTag, {
      value: Interface.name,
      configurable: true,
    });
  }
  Object.defineProperty(Subscriber, 'length', { value: 0 });

  return {
    classes: { Observable, Subscriber },
    when(target, type, options, doc, proto) {
      const name = `${type as string}`;
      const how = dictionary(options, 'ObservableEventListenerOptions');
      const of = proto?.();
      const capture = !!how?.capture;
      const given = how?.passive;
      const passive = given === undefined ? undefined : !!given;
      return made(
        (s) => {
          if (s.signal.aborted) return;
          D.listen(target, name, (event: Any) => next(s, event), {
            capture,
            passive,
            signal: s.signal,
          });
        },
        doc,
        of,
      );
    },
  };
}
