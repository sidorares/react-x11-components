# Waiting on upstream

Workarounds and known limitations here that wait for a release of an
external runtime or library. Our own stack — react-x11, ntk, node-x11,
x11-dri, @windowkit — is not listed: what waits on it is fixed there and
recorded with the floor that brings it (AGENTS.md). Each entry
says what we see, what was filed, what we do in the meantime, and what to
check, and what to change, once the fix ships.

Go through this list when you bump a dependency or a runtime, and take an
entry out in the PR that acts on its release.

## Open

### Bun: a vm context's global properties are slow to read by name

Filed as [oven-sh/bun#50292](https://github.com/oven-sh/bun/issues/50292)
(Bun 1.4.5, December 2026).

**What we see.** `<Html scripts>` runs a page's scripts in a `node:vm`
context. Under Bun, every bare-name read of a property of that context's
global object costs about 8 ns and is not cached. That covers the built-ins
(`Math`, `Array`, `Date`) and anything set as `globalThis.x = …`, which
includes every DOM global the facade installs (`document`, `window`, the
interfaces). A page's own top-level `var`s and its locals are unaffected,
and Node has no such cost.

It shows in any page whose hot loop names a built-in. Kraken 1.1 in the
example browser, total for one run:

|                       | Bun     | Chrome |
| --------------------- | ------- | ------ |
| total                 | 1765 ms | 273 ms |
| imaging-gaussian-blur | 1382 ms | 46 ms  |
| audio-oscillator      | 92 ms   | 14 ms  |

Under Node, gaussian-blur in `<Html scripts>` takes 42 ms, the same in a
frame as at the top.

**Workaround: none in the tree.** One was measured and not built. A global
lexical binding is fast in Bun's vm context, so declaring `let Math =
globalThis.Math` for each built-in when the context is set up, with the
global property redefined as an accessor over the binding so that `window.Math
= x` still reaches it, took gaussian-blur from 1385 ms to 26 ms and
oscillator from 88 ms to 12 ms. The cost is that those globals read back as
accessors where Web IDL has data properties, which WPT's IDL tests check, and
`delete window.X` needs care. Build it only if the fix is far off and Bun is
where it matters.

**Once fixed.** Run the repro from the issue under the new Bun: the
`DONT_CONTEXTIFY` column should match the main realm. Then run Kraken in
the example browser under Bun (`bun examples/browser/browser`, then
`https://mozilla.github.io/krakenbenchmark.mozilla.org/kraken-1.1/driver.html`):
imaging should be near Chrome's. Nothing in the tree has to be undone.

### werift: an answer from another peer makes no new DTLS association

Filed as [shinyoshiaki/werift-webrtc#927](https://github.com/shinyoshiaki/werift-webrtc/issues/927)
(werift 0.29.3, December 2026). werift's maintainer planned the fix in
[#929](https://github.com/shinyoshiaki/werift-webrtc/issues/929).

**What we see.** A page renegotiates, and the answer comes from another
peer, with its own ICE credentials and certificate. RFC 8842 (3.1, 5.4) has
that make a new DTLS association, and an SCTP association over it. werift
refuses the answer: "Changing the fingerprint of a connected DTLS
association is unsupported". WPT's `webrtc/protocol/handover-datachannel`
fails on it, as it does in Chrome and Edge.

**Workaround: none.** The adapter gives each connection a certificate of its
own, as a browser does (`certificateScope: "standard"`, in `configOf`), so
the new peer's answer has a fingerprint of its own. With werift's default,
one certificate for the process, the fingerprint never changed. werift then
took the answer, restarted ICE toward the new peer, and kept the old DTLS
association, which never connected to it. A fix that goes by the
fingerprint needs both.

**Once fixed.** Run `handover-datachannel.html`: the second answerer's
channel should reach the offerer and carry a message. Take the row for it
out of the werift table in `docs/prd-webrtc.md`.

## Recorded in AGENTS.md

These waits are described where the code they shape is described. They're
listed here so this page is the one index.

- **css-select** fb55/css-select#1928, #1930, #1931: a release that fixes
  #1928 deletes `insideHas`, and one that fixes #1930 and #1931 deletes
  `compileHoisted`. See "What a `:has()` holds that compiles a selector of
  its own".
- **Node** nodejs/node#63323: a worker thread terminated during the
  CommonJS lexer aborts the process, so a worker is terminated only once it
  says its modules are in. Go back to terminating at once when `engines`
  leaves out 24.14–24.18, 25.7–25.9 and 26.0–26.3. See "A worker is a
  thread".
- **typescript-eslint**: no release supports TypeScript 7, so eslint covers
  the JavaScript alone. Add it back when one does. See "Linting".
- **werift**: `recycleAnyKind`, `dataFirst` and `restartsWithIceChars` reach
  into werift with no issue filed yet. File each and name it there. See
  "Talking to the desktop, and optional dependencies".
