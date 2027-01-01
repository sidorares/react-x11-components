# Waiting on upstream

Workarounds and known limitations here that wait for a release of an
external runtime or library. Our own stack — react-x11, ntk, node-x11,
x11-dri, @windowkit — is not listed: what waits on it is fixed there and
recorded with the floor that brings it (AGENTS.md). Only what is left of a
workaround after such a fix has shipped is, under "Shipped, and still worked
around". Each entry
says what we see, what was filed, what we do in the meantime, and what to
check, and what to change, once the fix ships.

Go through this list when you bump a dependency or a runtime, and take an
entry out in the PR that acts on its release.

## Open

### fontkit: the windowkit fork, until upstream has what ntk needs

ntk carries a build of [windowkit/fontkit](https://github.com/windowkit/fontkit),
our fork of [foliojs/fontkit](https://github.com/foliojs/fontkit) (December
2026). The fork was made for a fix upstream has since taken. The goal is to
drop it and depend on `fontkit` from npm once upstream releases what is left.

**Submitted, waiting for a merge and a release.** Tick each as it ships.

- [ ] [foliojs/fontkit#486](https://github.com/foliojs/fontkit/pull/486): a
      contextual rule's record for a glyph a nested lookup removed throws.
- [ ] [foliojs/fontkit#487](https://github.com/foliojs/fontkit/pull/487):
      reverse chaining behind an extension lookup runs forwards.
- [ ] [foliojs/fontkit#488](https://github.com/foliojs/fontkit/pull/488): a
      cursive join without the right-to-left flag moves the wrong glyph.
- [ ] [foliojs/fontkit#489](https://github.com/foliojs/fontkit/pull/489):
      decoding structs without `Object.defineProperties`, the fork's speed
      patch. Not needed for correctness: if it is turned down, decide whether
      the speed is worth the fork (or send it to foliojs/restructure).

The first three are what moonotype.jross.dev, a font that runs programs,
needs from upstream. The fork has them in windowkit/fontkit#10.

**Already upstream** (3.1.1 or before): variations of WOFF and WOFF2 fonts,
features a caller asks for applying to every glyph, a CFF font with
`FDSelect` before `CharStrings`, and native Brotli in the Node build.

**Not needed once the fork goes:** `setBrotliDecompressor` (Node resolves the
build that uses zlib), the single-file browser build (it exists for ntk to
carry), and the release tarball workflow.

**Once released.** In ntk:

1. Depend on `fontkit` from npm, and delete `lib/vendor/fontkit.js` and
   `scripts/vendor-fontkit.mjs`.
2. Remove the `setBrotliDecompressor` call (`lib/text/woff2.js`), keeping
   the check that reports a damaged file.
3. Give the stand-in lookup in `lib/text/marks.js` a `flags: { flags: {} }`:
   upstream reads `lookup.flags.flags.useMarkFilteringSet`, and `flags: {}`
   throws.
4. Settle the Node floor. Upstream builds for Node 22 and later, ntk says
   18.19. A simple layout ran on 18.12 and 20.20, which is no support.
5. Run ntk's suite. None of this has been tried yet.

Then here: the floor that brings that ntk, and the `vhea` entry below.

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

### x11-dri: whether a context bounds its own draws

x11-dri is our own, and is listed because what waits on it is a check of ours.
A page's draw that goes past the end of a buffer is turned down before a driver
hears of it (`src/html/gl-draws.ts`), at under a microsecond a draw and a
scan of any indices written since the last.

[sidorares/node-x11-dri#41](https://github.com/sidorares/node-x11-dri/pull/41)
asks EGL for robust buffer access and says in `gpu.robustAccess` whether it was
granted. **Once released**, the check may be skipped on Linux where it says so.
macOS has nothing to ask for, and keeps it.

### usb: no isochronous transfers, a stall thrown, a timeout on control

`usb` 3.3.1, the Rust rewrite over nusb (`nodeUsb()`, `src/html/node-usb.ts`).
Not filed yet.

**What we see.** `isochronousTransferIn` and `Out` are "method not
implemented". A stalled transfer rejects (`transferIn error: Stall`,
`controlTransferIn error: endpoint stalled`), where its own wrapper expects a
null and would report `stall`. A control transfer takes a timeout in
milliseconds, and `close()` does not cancel one under way.

**Meanwhile.** A connection has no isochronous methods, so a page is told
`NotSupportedError`. A message with "stall" in it is a `stall` status. A
control transfer is given 30 seconds.

**Once fixed.** Add the two isochronous methods; drop the stall match where the
package returns a result; drop the timeout where 0 means none.

## Shipped, and still worked around

A fix in our own stack that is out, where the code around it stays until an
older release can no longer be installed.

- **ntk 8.32.0** ends a path's data at what follows a close and is no command
  (sidorares/ntk#591), where it ran out of heap. react-x11's range starts at
  an older ntk, so `<Html>` still copies a drawing with such a path to cut
  it. Once the range starts at 8.32, drop `pathsToCut` (`svg.ts`) and keep
  the cut. See "A path's data reaches ntk cut at its first error".
- **ntk 8.32.1** draws `vector-effect: non-scaling-stroke` itself
  (sidorares/ntk#608). `<Html>` works such a stroke out in the drawing's copy
  and takes the property off it, so ntk never does it a second time. Once the
  range starts at 8.32.1, see whether ntk's comes to the same as
  `nonScalingStroke` (`svg-strokes.ts`): the stroke tests in
  `test/html/replaced.test.ts`, and WPT's `svg/painting/reftests` files named
  `non-scaling-stroke`. If it does, drop that function, `workedOut` and
  `strokesUnscaled`, and a drawing's copy is no longer kept
  by the size it is drawn at for its strokes. See "A stroke that does not
  scale is worked out by the matrix the copy is in".

## Recorded in AGENTS.md

These waits are described where the code they shape is described. They're
listed here so this page is the one index.

- **css-select** fb55/css-select#1928, #1930, #1931: a release that fixes
  #1928 deletes `insideHas`, and one that fixes #1930 and #1931 deletes
  `compileHoisted`. See "What a `:has()` holds that compiles a selector of
  its own".
- **css-select** fb55/css-select#1929: a descendant combinator after an
  `:is()` or a `:not()` with a combinator in it kept the answers it found
  above an element for as long as the matcher lived. Fixed on css-select's
  master in December 2026, and in no release yet (7.0.0 is the latest).
  `compileSelector` and `_query` pass `cacheResults: false` to every matcher
  that outlives a change, and that stays after the release: it is what
  css-select's README asks of a document that changes between queries, and
  the cache is not narrowed away. When the release ships, move the
  `css-select` range to it and keep the option. See "A matcher that
  outlives a change is told to keep no answers".
- **fontkit** windowkit/fontkit#9: a CFF font whose `FDSelect` comes before
  its `CharStrings`, as in a small CJK subset fontTools writes, threw at the
  first letter drawn. Released in v2.0.4-windowkit.6, which ntk vendors from
  8.32.1, so such a font is used where it was passed over. The check that
  passed it over (`outlinesUnread`) stays: a font with any other outlines
  fontkit cannot read still has to be. See "A face is asked for an instance
  before it is registered".
- **fontkit** foliojs/fontkit#419: fontkit reads `vhea`'s version as 16
  bits where it is a Fixed, so every vertical advance it answers is 0.
  windowkit/fontkit's master has the fix, and its v2.0.4-windowkit.6, the
  release ntk vendors, does not, so `verticalAdvanceOf` (`font-tables.ts`)
  reads `vhea` and `vmtx` from their bytes. Once ntk vendors a fontkit
  release with it, read `advanceHeight` and drop the reach. See "What a
  vertical line sets upright".
- **Node** nodejs/node#63323: a worker thread terminated during the
  CommonJS lexer aborts the process, so a worker is terminated only once it
  says its modules are in. Go back to terminating at once when `engines`
  leaves out 24.14–24.18, 25.7–25.9 and 26.0–26.3. See "A worker is a
  thread".
- **Node** (not filed): a worker thread stopped, by `terminate()` or as the
  process exits, while a module runs that waited for one with a top-level
  `await` fails a check in V8's `SourceTextModule::ExecuteAsyncModule` or
  `AsyncModuleExecutionFulfilled`, which ends the process with a SIGTRAP.
  Seen on 22, 24 and 26, and not on 20. So no module a thread's entry imports
  has a top-level `await` (`builtinModule`). See "The engine's Node is written
  out".
- **undici** nodejs/undici#5169, #5751, #5873: before 8.3.0 undici's
  `fetch` over HTTP/2 never ended a request whose body it knew was empty,
  and before 8.11.2 a WebSocket over HTTP/2 that the server refused hung
  rather than failing. Both are released, and the guards stay because npm
  only warns of a peer out of range: `fixedVersion` keeps the network on
  HTTP/1.1 under an undici older than 8.3.0, and `socketsVersion` keeps a
  page's `wss:` sockets on the runtime's under one older than 8.11.2
  (`undici.ts`). When the peer range's floor reaches 8.11.2, the two can be
  one check; neither goes while an older undici can be installed. See
  "`src/html/undici.ts` is the fifth" and "A page's WebSocket".
- **undici** nodejs/undici#6502: its `WebSocket` answers a server's close
  frame with the code and not the reason, for which WPT's
  opening-handshake/005 server waits for good. Nothing to take out here.
- **undici** nodejs/undici#6503: its `WebSocket` has no way to hold back what
  it receives. Its `WebSocketStream` does (nodejs/undici#5503), but takes no
  headers and no dispatcher, so a handshake over it would have no `Origin`
  and no cookies. That leaves WPT's stream/tentative/backpressure-receive
  failing. When it takes both, a page's `WebSocketStream` goes over it.
- **undici** nodejs/undici#6501: its `WebSocket` tells a close as clean where
  the connection went with its close reply unwritten. nodejs/undici#6507
  fixes that, and nothing here works around it. **`cut`, in `network.ts`, is
  not for this and stays when that lands.** undici writes out all that waits
  before its close reply, which is a clean close by the specification, where
  Chrome drops what is unsent as the server closes and says the close was not
  clean. `cut` is what matches Chrome.
- **undici**, its `WebSocket`, no issue filed: it compresses nothing it sends.
  A connection that goes after the page's own close and before the server's
  close frame is an `error` as well as a close, in 41 of 60 tries against a
  server that closes at the same time, where no connection was failed:
  `runtimeSocket` tells it as a close of 1006 alone (`closed && opened`).
- **typescript-eslint**: no release supports TypeScript 7, so eslint covers
  the JavaScript alone. Add it back when one does. See "Linting".
- **werift**: `recycleAnyKind`, `dataFirst` and `restartsWithIceChars` reach
  into werift with no issue filed yet. File each and name it there. See
  "Talking to the desktop, and optional dependencies".
