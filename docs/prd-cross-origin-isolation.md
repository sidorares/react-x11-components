# Cross-origin isolation: when `crossOriginIsolated` can be true

undroid.dev runs Android in a tab: a Linux kernel compiled to WebAssembly,
with a worker per virtual CPU. Its first line of script checks
`crossOriginIsolated`, which here is always false, and stops. Faked true in
a probe, the page gets as far as its kernel. Then it hits two more walls:
the worker watchdog, and shared memory that cannot reach a worker. This is
the design for the first wall. It also covers the third, because that one
is the same decision in another place.

## What isolation buys a page, and why it is gated

HTML gives a page three things only when it is cross-origin isolated:
`SharedArrayBuffer` that it can post to a worker, a shared
`WebAssembly.Memory` that it can post to a worker, and finer timers.

Shared memory between two threads is the dangerous part. One thread counts
in a loop while the other reads the count, and that is a clock good to a
few nanoseconds, whatever `performance.now()` is rounded to. A clock that
fine is what a Spectre gadget needs to read memory the page was never
handed: anything in the same address space as its code.

Browsers grant isolation only where nothing in that address space is
anyone else's. The rule they agree on is:

- The top-level document sends `Cross-Origin-Opener-Policy: same-origin`
  and `Cross-Origin-Embedder-Policy: require-corp` (or `credentialless`),
  over a secure context.
- COOP keeps windows of other origins out of the browsing context group:
  no opener, no `window` handles, and a process of its own after a swap.
- COEP keeps everything the page embeds consenting. A cross-origin
  subresource loads only with CORS or `Cross-Origin-Resource-Policy`. A
  frame loads only if it sends COEP itself and its CORP allows it. Under
  `credentialless`, a no-cors request carries no cookies instead.
- The browser puts the group in a process that holds nothing else. On
  desktop Chrome that is site isolation; Firefox has a separate process
  type for it; Android Chrome gives an isolated group its own process even
  without full site isolation. Cookies, the HTTP cache and other sites'
  storage are in the network and browser processes, so they are never in
  the page's address space at all.
- Permissions Policy's `cross-origin-isolated` feature decides whether a
  frame inside such a page is isolated as well. Its default allowlist is
  `self`.

## What this engine does today

`src/html/scripts/agent-cluster.ts` and `coop.ts` already implement the
first half of this, which HTML calls the "logical" mode:

- A top-level document with COOP `same-origin` and COEP over a secure
  context puts its group in the logical mode (`markIsolated`, in
  `runner.ts`).
- In logical mode the realm keeps its `SharedArrayBuffer` constructor; in
  `none` mode the facade deletes it. Every origin gets an agent cluster of
  its own.
- `crossOriginIsolated` is false either way (`dom.ts`). A
  `SharedArrayBuffer` is no message's (`transfersOf` and `serializeClone`
  both refuse it), and nor is a shared `WebAssembly.Memory`.

That last refusal is what actually keeps a page from building the clock.
A `SharedArrayBuffer` that stays on one thread times nothing. So **the
`crossOriginIsolated` boolean and letting shared memory cross threads are
one decision**. Making the boolean true alone would only change what a
page's feature check says. Undroid would get past its first `if` and then
stop at the third wall, as the probe showed.

`performance.now()` is rounded to 5 µs for every page today (`dom.ts`, the
`now` helper). That is what browsers give an isolated page, while a page
that is not isolated gets 100 µs in Chrome. That is worth fixing
separately. It does not change this design: the clock that matters is the
one shared memory builds.

## Why the engine's processes do not qualify yet

The example browser runs each tab in a process of its own, a `<Frame>`
pane. That sounds like site isolation, and it is not, for five reasons:

1. **A tab keeps its process for its whole life.** The pane is started once
   and every navigation in that tab loads into it. A tab that visited a bank
   and then an isolated page still has whatever the bank's documents left
   in that heap.
2. **Every tab's process loads the whole cookie jar.** `CookieJar` reads the
   profile's cookie table into memory (`_reload`, in `src/html/cookies.ts`),
   for every site, `HttpOnly` cookies included. That is the profile design's
   deliberate trade: `<Frame>` props are fire-and-forget, so nothing can ask
   the browser's process for a `Cookie` header and wait for the answer
   (docs/prd-browser-profile.md). A process that can run a Spectre gadget
   has every session cookie the user holds.
3. **A window that leaves its group stays in the process.** COOP is
   honoured by making the window a new group (`WindowSlot.arrives`), but in
   the same process. An isolated page's popup that navigates to another
   origin ends up beside it.
4. **COEP is not enforced.** It is read only to decide the logical mode
   (`embedderIsolates`). A cross-origin image or script without CORP still
   loads into an isolated page. A frame that sends no COEP still loads. And
   `<Html>`'s own loads are not held to CORP at all, as AGENTS.md notes for
   `corpBlocked`. So what is in the heap has not consented to be read.
5. **The inline mode has one process for every tab.** `BROWSER_INLINE=1`
   runs every page in the browser's own process, beside the profile's key
   secret (docs/prd-webcrypto.md) and everything else.

None of this is a bug while `crossOriginIsolated` is false. Each one becomes
a hole the moment a page can build the clock.

## The design: an isolated tab is a fresh process with nothing else in it

Isolation is given to a tab whose process is known to hold one isolated
group and nothing else. The host decides this, never the page. It reaches
the page through the seam that already exists:
`HostSeams.crossOriginIsolation`, which grows a third value, `'concrete'`.

### 1. A navigation into an isolated group gets a new process

When a top-level response asks for isolation (COOP `same-origin` with COEP
`require-corp` or `credentialless`, secure), the browser does not load it
into the tab's current pane. It does what Chrome's process swap does:

- start a new pane for the response;
- carry over what is the tab's — its history and its `tabKey`;
- end the old pane.

Leaving the isolated group swaps processes again, so the next site does not
inherit the isolated page's heap either. The spare pane (`spare-pane.ts`)
works here as it does for a new tab: what it has loaded is code, and no
site's data.

The response has to reach the new pane without being fetched twice. The
old pane already holds it when it reads the headers. It hands the bytes to
the browser's process, which hands them to the new pane at start, as a
restored tab's history is handed over today.

### 2. Nothing in that process that is not the group's

- **Cookies.** In an isolated pane the jar loads the page's own site, and
  each other site only when a credentialed request to that site is
  actually sent. Under `credentialless` a cross-origin no-cors request
  carries no cookies, so no other site's cookies ever load. Under
  `require-corp` the page can make a credentialed no-cors request, such as
  an `<img>` of another site, and the browser sends that site's cookies
  before the response is checked. Chrome sends them too, but from the
  network process, so they never enter the renderer. Here they would enter
  this heap. That leaves two choices:
  - (a) Treat `require-corp` as `credentialless` for an isolated pane's
    cross-origin no-cors requests. This departs from the standard in a way
    a page can see only by missing a cookie, and is the only option that
    needs no new channel.
  - (b) Proxy credentialed requests through the browser's process over a
    request–response channel per pane. That is the private channel the
    profile design turned down, and the right long-term answer.

  Recommendation: (a) now, documented as a departure; (b) when the profile
  grows that channel for its own reasons.

- **The profile's key secret** is read only where a key is unsealed. An
  isolated pane must not hold it. Its keys can be sealed by a secret made
  for the pane and never written, so they do not survive a restart. That
  is visible: an isolated page's stored `CryptoKey`s are gone after a
  restart. It is the honest trade.
- **The HTTP cache** is a shared SQLite file. An isolated pane uses an
  in-memory cache of its own, as `HtmlNetwork` does when it is given no
  store.
- **Other origins' storage** is already read one origin at a time
  (`localStorage` rows, IndexedDB by origin), so nothing changes there.

### 3. Nothing leaves the group in place

In an isolated pane, a window that COOP moves out of the group is not made
a new group in the same process (`WindowSlot.arrives`). It opens as a tab
instead, with no opener, which is what a COOP `same-origin` page's
cross-origin popup is in every browser anyway. `opensNoOpener` already has
that shape for sandboxed frames.

### 4. COEP is enforced in that pane

This is what makes the heap's contents consenting:

- Every no-cors cross-origin response, `<Html>`'s own loads included
  (`<img>`, `<script>`, CSS images, fonts), is checked by `corpBlocked`
  read under COEP. Under `require-corp`, no CORP header means blocked.
- Every frame is held to it: a nested document needs COEP itself.
- Every worker's script is held to it, under the worker's own COEP.
- A `Cross-Origin-Embedder-Policy-Report-Only` header reports and blocks
  nothing.

This needs a fetch-side seam that the network does not have yet: the
embedder policy a request is made under, beside `FetchMetadata`. WPT's
`html/cross-origin-embedder-policy/` is the yardstick.

### 5. Then, and only then, the realm is `'concrete'`

The pane tells `<Html scripts>` that its process qualifies. That has to be
a host statement: nothing inside a page can know what else is in the
process. `isolationModeOf` answers `'concrete'` for an isolated group in
such a pane, and three things follow:

- `crossOriginIsolated` is true for the top-level document, and for each
  frame whose Permissions Policy allows `cross-origin-isolated`. A frame
  without it stays `'logical'`.
- **A `SharedArrayBuffer` and a shared `WebAssembly.Memory` may cross a
  thread.** Messages to a worker are JSON strings today. Node's own
  `worker_threads` messaging carries both kinds natively, so they travel in
  a side list beside the string, by index, and the receiving realm gets
  them back with its own prototypes. Nested workers pass through the page
  process the same way. Nothing else changes, and only `'concrete'` turns
  this on. **This is the fix for the third wall**, and it is safe exactly
  where this section's conditions hold.
- An agent cluster is per origin, as it already is.

Same-thread SharedArrayBuffer, the `'logical'` mode, stays as it is
everywhere else.

### Where it never applies

- **Inline mode**, and any host that is not the example browser's
  pane-per-tab. A host embedding `<Html scripts>` in its own process has
  that process's secrets in the heap. So the seam defaults to the logical
  mode, and only a host that can say otherwise sets `'concrete'`.
- **Bun.** Its worker messaging is a different implementation; check it
  carries shared memory before turning `'concrete'` on there.

## The cheaper alternative, and why it is not the plan

A per-site permission, such as "Let this site use shared memory", would set
`'concrete'` for one tab with none of the work above. It would make undroid
run this week.

It asks the user a question nobody can answer: the risk is to every other
site whose cookies are in that process. And it trains people to say yes.
Chrome offered unisolated shared memory only as an enterprise policy, a
migration aid, never as a prompt. If it is built, it belongs behind a flag in the example
browser for development, off by default, never as a prompt.

## The other two walls

- **The worker watchdog.** A dedicated worker's task may run for 30 s
  (`WORKER_TIMEOUT_MS`), with a ceiling of 60 s. A kernel's CPU loop never
  returns, and a browser puts no limit on a worker. The watchdog exists to
  stop a page's runaway script from holding the process. A worker is its
  own thread, and the page's thread keeps running, so the limit can be
  lifted for dedicated and shared workers. Ending the worker with its page
  — which `PageWorkers.end` already does — is the bound. This is
  independent of isolation and can land first.
- **Shared memory across threads**: covered in step 5.

## Order of work

1. Lift the dedicated and shared worker watchdog. Independent and small.
2. Enforce COEP: CORP on every cross-origin no-cors load, frames, workers.
   WPT measures it, and it is right whether or not isolation follows.
3. Swap processes on isolated navigations in the example browser, and
   handle windows that leave the group.
4. Narrow what an isolated pane loads: cookies (option a), a pane-only key
   secret, its own HTTP cache.
5. `'concrete'`: `crossOriginIsolated`, then shared memory and shared
   `WebAssembly.Memory` across `worker_threads`.
6. Then undroid again. What it needs past here is not known: the probe
   never got its kernel to print a line. WebGL 2 presentation by readback
   at 540 × 960 is the likely next cost.
