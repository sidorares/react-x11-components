# Waiting on upstream

Workarounds and known limitations here that wait for a release somewhere
else: a runtime, a library, react-x11 core or one of its bridges. Each entry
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

### appkit: a click in letter-spaced text lands half a gap off

Not filed yet. Noted in
[windowkit/appkit#154](https://github.com/windowkit/appkit/issues/154), whose
fix covered the caret alone.

**What we see.** On macOS, `layoutIndexAt` uses
`CTLineGetStringIndexForPosition`, and in text with `letter-spacing` the
boundary between two letters is off by up to the spacing. A click near a
letter's edge puts the caret on the wrong side of it.

**Workaround: none.**

**Next step.** File it on windowkit/appkit, with a test beside #154's.

## Released upstream, our move is owed

### appkit's four CoreText text fixes: move the react-x11 floor to `^3.12.0`

Four differences between CoreText's text and ntk's were filed and fixed on
windowkit/appkit, and all of them ship in appkit 0.37.1:

| Behaviour                                                                                   | Issue                                                  | Fix                                                                | WPT it affects                                                                                                                                                      |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Font smoothing on in `drawLayout` and `ctxDrawGlyphs` dilated every glyph past its edges    | [#151](https://github.com/windowkit/appkit/issues/151) | #155, and #160 for the whole-pixel snapping #155 brought in 0.37.0 | css-view-transitions `massive-element-*`, `*-is-inline`, `inline-element-size`, `content-with-inline-child`; css-anchor-position `position-area-*-inline-container` |
| A right- or centre-aligned line ending in a no-break space was set past its width           | [#152](https://github.com/windowkit/appkit/issues/152) | #156                                                               | css-view-transitions/inline-with-offset-from-containing-block                                                                                                       |
| A word wider than the line was cut mid-word: `createLayout` had no `overflowWrap: 'normal'` | [#153](https://github.com/windowkit/appkit/issues/153) | #157                                                               | css-anchor-position/position-anchor-001                                                                                                                             |
| A caret in letter-spaced text sat in the middle of the gap                                  | [#154](https://github.com/windowkit/appkit/issues/154) | #158                                                               | css-highlight-api/highlight-text                                                                                                                                    |

react-x11 3.12.0 requires appkit `^0.37.1` and hands ntk's `overflowWrap`
option on to it
([sidorares/react-x11#1117](https://github.com/sidorares/react-x11/pull/1117)).
`<Html>` already passes `overflowWrap` to `fonts.layout`, so nothing in
`src/` changes.

**What is owed.** Move both react-x11 specs in `package.json` to `^3.12.0`,
add the floor bullet in AGENTS.md ("Current status: core is released"), and
run those WPT tests on macOS.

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
- **ntk**: the `<foreignObject>` hook in `SvgView` is asked for at run time,
  and the tests stand in for it (`withForeignObjects`) until the floor's ntk
  carries it. See "What a `<foreignObject>` holds".
- **react-x11 core**: a `<Frame>` pane on a Mac has no drop transport and no
  `beginDrag`, so `<Html>` answers drags itself (`droppable`). It goes when
  core gives a pane both. See "A document's drag is a layer over core's".
