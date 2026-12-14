# A worker its page no longer reaches

Design, not built. Every dedicated worker a page makes runs until the page
ends it or goes. This is what it would take to end one the page can no longer
reach, and why it is worth doing here when Chrome does not do it.

## Why

A worker here is a `worker_threads` thread with an engine of its own, and a
thread costs what a browser's worker does not. In December 2026, after #3462
cut the young space and the renderer out of it, a thread was still some
120 MB of peak footprint, most of it the source of every module it loads,
which V8 keeps for each thread: the 2.7 MB facade, the CSS engine the script
host uses, `react-x11`'s main entry. A browser's worker is a few megabytes.

So a page that makes workers and ends none holds every one of them. WPT's
`webrtc/transfer-datachannel.html` makes about 45, one per shim, and keeps a
reference to none past the subtest that made it:

|                                                | peak footprint (macOS) |
| ---------------------------------------------- | ---------------------- |
| master before #3462                            | 9.4 GB                 |
| with #3462                                     | 7.3 GB                 |
| 45 plain workers, no data channels, with #3462 | 6.0 GB                 |

The interop run ends a test past 4 GB, so the test fails there though every
subtest passes. Making a thread cheaper has a floor (the engine is most of
it). Not keeping threads nobody can use has none.

## What the spec allows

HTML 10.2.3, "The worker's lifetime", in short:

- A worker is **actively needed** while an owner is a fully active document,
  or an actively needed worker. A dedicated worker's owner is the document or
  worker that made it.
- It is **protected** while it is actively needed and it has outstanding
  timers, database transactions or network connections, or its **ports
  list** is not empty: every `MessagePort` it holds one end of, entangled
  with a port elsewhere. For a dedicated worker that list includes the
  implicit port to its `Worker` object.
- Once it stops being protected its closing flag is set (no later than when
  it stops being permissible), and a closed worker that is no longer actively
  needed may be terminated.

The spec's own example is the case this design is about: a dedicated worker
whose `Worker` object has been collected has an empty ports list, so with no
timers, transactions or connections it is not protected, and may be closed.

The invariant that makes it safe: **a worker that is not protected can run
no task except one its `Worker` object's `postMessage` queues.** Nothing else
can reach it: no timer will fire, no connection will deliver, no port will
carry a message. So once that object is gone too, nothing it could do is
observable, and ending it changes nothing a page or a server can see.

## What the browsers do

- **Chrome never collects a running dedicated worker.**
  `DedicatedWorker::HasPendingActivity()` returns
  `DedicatedWorkerMessagingProxy::HasPendingActivity()`, which is
  `!AskedToTerminate()`: the object is kept until something asks the thread
  to end, and only `terminate()`, the thread closing itself or its context
  going ends it. Its threads are cheap, so this costs it little.
- **Firefox ends one.** A worker whose status is past `Running` stays only
  while `HasActiveWorkerRefs()` holds: child workers, timeouts, or worker refs,
  the refs being what fetches, sockets, ports and the like hold.

So this follows the spec and Firefox, and is deliberately more eager than
Chrome. A page that relies on Chrome keeping an unreferenced, idle worker
alive cannot tell the difference, by the invariant above.

## The design

Three parts, one decision.

### 1. The facade lets go of a `Worker` it is not holding for a reason

Today the facade keeps every `Worker` object, strongly, in `workers`, by its
thread's number (`dom.ts`, `class Worker`), which is how a message from the
thread finds its object. So none is ever collected.

- `workers` holds each object strongly while the thread **may still tell it
  something**: until the thread is up (Chrome's reason: a worker still
  loading has events to deliver), and while the thread reports itself busy
  (below). Otherwise it holds a `WeakRef`.
- A `FinalizationRegistry` in the realm, the facade's own, registers each
  `Worker` with its number. Its callback calls the bridge once,
  `workerUnreachable(id)`. A probe in December 2026 found that a registry in
  a `node:vm` context with `microtaskMode: 'afterEvaluate'` fires, as a host
  task outside any entry, so no page code runs in it, only the facade's
  callback.
- A message that arrives for a number whose object has gone is dropped: its
  object is unreachable, so no listener of the page's can hear it.

This is the same at every level: a worker's own `Worker` objects are its
realm's facade's, and its `PageWorkers` is the nested one.

### 2. The thread says whether it is protected, after each task

After each task the thread works out its own half of "protected" and tells
the page process only when the answer changes, with a count, `{ kind: 'idle',
seen }` or `{ kind: 'busy' }`, where `seen` is how many of the page's
messages it has taken. Its half is what only the realm knows:

| protects                                                                  | where it is known                                                                            |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| a page timer armed (`setTimer` with `page`)                               | the facade's `timers`, told to the host by the `timer` op, which would carry the `page` flag |
| a port or a wire entangled with another realm or thread                   | the facade (`wirePort`, `wireEnd`)                                                           |
| an IndexedDB transaction not finished                                     | the realm's IndexedDB engine, which knows its live transactions                              |
| an answer the host owes the realm (`crypto.subtle`, a codec, a file read) | not tracked in one place today: each such op would count itself in and out                   |
| a `BroadcastChannel` with a listener                                      | the facade                                                                                   |
| a message from the page not yet taken                                     | the count above                                                                              |

`BroadcastChannel` is not in the spec's list. It is here because a message on
one starts a task, and the invariant below the spec's definitions needs every
source of a task to count. The same goes for an owed answer, which settles a
promise in a task of its own.

### 3. The page process decides

`PageWorkers` holds the other half already, in `Running`, for the back-forward
cache and for `end`: its fetches, WebTransport sessions, WebSockets,
`BroadcastChannel` ends, notifications showing, pressure observers, the locks
its clients hold or wait for, its data channels (`PagePeers`'s per-worker
channels), and its own workers (`nested`).

It ends a thread when all of these hold at once, checked as each one changes:

- the facade said `workerUnreachable(id)`;
- the thread's last report is `idle`, and its `seen` equals the messages the
  page has posted to it, so nothing posted before the object went is lost;
- nothing in `Running` protects it, a live nested worker included (Firefox's
  `mChildWorkers`).

Ending is `end(id, true)`, as `close()` ends one: the thread's closing flag,
then `terminate()` once it is up, so the Node 24.14–26.3 abort on a thread
terminated in its CommonJS lexer stays avoided.

The races, each closed by the rule above:

- **The page posts, then drops the object.** `seen` is behind the count, so
  the thread is not ended until it has taken the message, and the task it
  runs may make it busy again.
- **The thread turns busy as the object is collected.** The decision waits
  for `idle`. While it is busy it is protected, and runs on; its messages to
  the page are dropped (part 1), which is what the spec gives an unreachable
  object.
- **A shared worker, a service worker.** Out of scope: a shared worker is
  already ended when its last connection goes (`_disconnect`), and a service
  worker's lifetime is the registry's.

## What it would buy, and what it costs

In `transfer-datachannel` each subtest's shim is unreachable once the subtest
ends, and `pc.close()` in its cleanup closes its channel, so its thread goes
idle and unprotected. What stays is the workers of the subtest running and of
the last one, whose 18 pairs make some 20 workers alive at once: about
2.4 GB of threads, plus the page. That is the estimate to check, not a
measurement.

The cost: a `WeakRef` and a registration per worker, one more message per
change of a thread's state, and a check per change of what `Running` holds.

## Risks and open questions

1. **When the main isolate collects.** A registry fires after the page
   process's GC collects the object, and V8 does not count the threads'
   memory, which is where the cost is. In the probe, light allocation on the
   main heap collected nothing in three seconds, and heavy allocation
   collected everything. A page that makes workers and allocates little might
   never see one collected. That is today's behaviour, so not a regression,
   but it bounds what this buys. Node has no API to ask for a GC without
   `--expose-gc`, and the `v8.setFlagsFromString('--expose-gc')` trick is not
   something to ship. A prototype should measure what `transfer-datachannel`
   actually gets before anything else is built.
2. **The list in part 2 has to be complete.** Anything that can start a task
   in a worker and is not on it is a worker ended with work to do. A wrong
   omission is silent, so the list wants a test per entry, and anything new
   that can wake a worker joins it, as anything new that holds a connection
   joins `connected` today.
3. **Bun.** Its `vm` and its `FinalizationRegistry` timing are untested here.
   Where the registry never fires nothing changes, so Bun degrades to today.

## Tests it would need

In `test/html/`, beside the worker tests in `scripts.test.ts`, with a GC the
test asks for:

- an idle worker whose object is dropped is ended;
- one with a `setInterval`, an open port, an open WebSocket, a pending fetch
  or a live nested worker is not, and is ended once that goes;
- a message posted just before the object is dropped is taken first, shown
  by what its task does (a `BroadcastChannel` message, or a fetch the test's
  server sees);
- a worker's own nested worker goes the same way.

And `transfer-datachannel` run alone, its peak footprint measured against
the 4 GB the interop run allows.

## Order of work

1. Prototype parts 1 and 3 with the thread treated as always idle, in a
   scratch branch, and measure what `transfer-datachannel` gets. If the main
   isolate never collects the objects in time, stop here: the rest is not
   worth building.
2. Part 2, a row of the table at a time, each with its test.
3. The `page` flag on the `timer` op, and `seen` on the thread's messages.
